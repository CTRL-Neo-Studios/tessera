import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { instance, integration } from './instance.mjs'
import { s3 } from './s3.mjs'

const buckets = '/api/v1/buckets'
const storage = '/api/v1/storage'
const path = id => `${buckets}/${id}`
const object = (id, key) => `${path(id)}/object?${new URLSearchParams({ key })}`
const digest = bytes => createHash('sha256').update(bytes).digest()
const firstPart = 5 * 1024 * 1024

test('object storage', integration, async (t) => {
	const parent = await s3(t)
	const { api, request, sql, users, origin, stop, start } = await instance(t, ['operator', 'owner', 'member'], parent.env)
	const [operator, owner, member] = users
	const budgetBytes = 4 * firstPart
	await api(operator, 'PUT', `${storage}/capacity`, { capacityBytes: budgetBytes })
	await api(operator, 'PUT', `${storage}/allocations`, { userId: owner.id, budgetBytes, bucketLimit: 20 })
	await api(operator, 'POST', '/api/isometry/user-permissions', { userId: owner.id, permission: 'buckets.create' })
	const bucket = async (name, quotaBytes = 64) => (await api(owner, 'POST', buckets, { name, quotaBytes })).id
	const share = (id, role) => api(owner, 'PUT', `${path(id)}/members`, { email: member.email, role })
	const put = (id, key, value, status, headers) => api(owner, 'PUT', object(id, key), Buffer.from(value), status, headers)
	const remove = (id, key) => api(owner, 'DELETE', `${path(id)}/object`, { key })
	const list = (id, query) => api(owner, 'GET', `${path(id)}/objects?${new URLSearchParams(query)}`)
	const cleanup = () => api(operator, 'POST', `${storage}/cleanup`, {})
	async function read(id, key, as = owner) {
		const response = await request(as, 'GET', object(id, key))
		assert.equal(response.status, 200)
		assert.match(response.headers.get('content-disposition'), /^attachment/i)
		assert.match(response.headers.get('cache-control'), /no-store/)
		return Buffer.from(await response.arrayBuffer())
	}
	async function usage(id, used, reserved = 0, count = 1) {
		const [row] = await sql`select "usedBytes"::int as used, "reservedBytes"::int as reserved, "objectCount"::int as count from bucket where id = ${id}`
		assert.deepEqual(row, { used, reserved, count })
	}

	await t.test('only the operator can bind an empty namespace; never replace an unexpected marker', async () => {
		const id = await bucket('unbound')
		const bind = `${storage}/bind`
		await api(owner, 'POST', bind, {}, 403)
		await api(owner, 'POST', `${storage}/cleanup`, {}, 403)
		await put(id, 'test', 'bytes', 409)
		assert.equal(parent.objects.size, 0)
		const unexpected = `${parent.prefix}existing`
		parent.objects.set(unexpected, Buffer.from('unknown'))
		await api(operator, 'POST', bind, {}, 409)
		assert.deepEqual([...parent.objects.keys()], [unexpected])
		parent.objects.delete(unexpected)
		const marker = `${parent.prefix}.tessera`
		const foreign = Buffer.from(randomUUID())
		parent.objects.set(marker, foreign)
		await api(operator, 'POST', bind, {}, 409)
		assert.deepEqual(parent.objects.get(marker), foreign)
		parent.objects.delete(marker)
		await api(operator, 'POST', bind, {})
		const [{ instanceId }] = await sql`select "instanceId" from storage_instance`
		assert.equal(parent.objects.get(marker).toString(), instanceId)
		parent.objects.set(marker, foreign)
		await put(id, 'test', 'bytes', 409)
		await api(operator, 'POST', bind, {}, 409)
		assert.deepEqual(parent.objects.get(marker), foreign)
		parent.objects.set(marker, Buffer.from(instanceId))
		await api(operator, 'POST', bind, {})
		await usage(id, 0, 0, 0)
	})

	await t.test('one overwrite gets the old size credit; network IO holds no bucket lock', async () => {
		const id = await bucket('overwrite', 8)
		const key = 'same'
		await put(id, key, 'old')
		const oldPath = [...parent.objects.keys()].find(k => k.includes(id))
		await parent.pause('PUT', () => put(id, key, 'updated'), async (physical) => {
			assert.notEqual(physical, oldPath)
			await usage(id, 3, 4)
			await put(id, key, 'racing', 409)
			await put(id, 'other', 'xx', 409)
			await api(owner, 'PATCH', path(id), { quotaBytes: 6 }, 409)
			await api(owner, 'PATCH', path(id), { quotaBytes: 7 })
			assert.equal((await read(id, key)).toString(), 'old')
			await cleanup()
			await usage(id, 3, 4)
		})
		await usage(id, 7)
		assert.equal((await read(id, key)).toString(), 'updated')
		await cleanup()
		assert.equal(parent.objects.get(oldPath).toString(), 'old')
		await sql`update object_revision set "retiredAt" = now() - interval '8 days' where "bucketId" = ${id} and "retiredAt" is not null`
		await sql`update storage_cleanup set "runAfter" = now() where "bucketId" = ${id}`
		await cleanup()
		assert.equal(parent.objects.has(oldPath), false)
		assert.equal((await read(id, key)).toString(), 'updated')
		await usage(id, 7)
	})

	await t.test('failed PUT, verification and GET surface safe provider errors and preserve existing data', async () => {
		const id = await bucket('provider-error')
		await put(id, 'key', 'old')
		for (const method of ['PUT', 'HEAD']) {
			parent.fail(method)
			await put(id, 'key', 'replacement', 502)
			await usage(id, 3)
			assert.equal((await read(id, 'key')).toString(), 'old')
		}
		parent.fail('GET')
		await api(owner, 'GET', object(id, 'key'), undefined, 502)
		await cleanup()
		assert.equal([...parent.objects.keys()].filter(k => k.includes(id)).length, 1)
		assert.equal((await read(id, 'key')).toString(), 'old')
	})

	await t.test('SIGKILL after PUT: expiry releases growth once, retries a failed delete and never loses the live revision', async () => {
		const id = await bucket('crashed', 9)
		await put(id, 'key', 'old')
		let orphan
		await assert.rejects(parent.pause('HEAD', () => request(owner, 'PUT', object(id, 'key'), Buffer.from('abandoned')), async (physical) => {
			orphan = physical
			assert.equal(parent.objects.get(orphan).toString(), 'abandoned')
			await usage(id, 3, 6)
			await stop()
		}), /fetch failed/)
		await start()
		assert.equal((await read(id, 'key')).toString(), 'old')
		await cleanup()
		assert.ok(parent.objects.has(orphan))
		await usage(id, 3, 6)
		await put(id, 'other', 'x', 409)
		await sql`update upload set "expiresAt" = now() - interval '1 minute' where "bucketId" = ${id}`
		parent.fail('DELETE')
		const result = await cleanup()
		assert.equal(result.expired, 1)
		assert.equal(result.failed, 1)
		assert.ok(parent.objects.has(orphan))
		await usage(id, 3)
		await put(id, 'other', '123456')
		const [job] = await sql`select attempts, "runAfter" > now() as deferred from storage_cleanup where "bucketId" = ${id}`
		assert.deepEqual(job, { attempts: 1, deferred: true })
		await sql`update storage_cleanup set "runAfter" = now() where "bucketId" = ${id}`
		const [a, b] = await Promise.all([cleanup(), cleanup()])
		// Nitro may share the same task result between simultaneous callers.
		assert.equal(Math.max(a.cleaned, b.cleaned), 1)
		assert.deepEqual(parent.deletes.filter(key => key === orphan), [orphan])
		assert.equal(a.expired + b.expired, 0)
		assert.equal(parent.objects.has(orphan), false)
		assert.equal((await read(id, 'key')).toString(), 'old')
		assert.equal((await read(id, 'other')).toString(), '123456')
		await usage(id, 9, 0, 2)
	})

	await t.test('chunked body lengths and a disconnected client cannot publish or strand quota', async () => {
		const id = await bucket('disconnect', 12)
		const url = object(id, 'key')
		await put(id, 'key', 'old')
		await put(id, 'key', 'no', 403, { origin: 'https://other.example' })
		await put(id, 'key', 'no', 415, { 'content-type': 'text/plain' })
		async function * chunks() {
			yield Buffer.from('ab')
			yield Buffer.from('cd')
		}
		for (const size of [3, 5]) {
			await api(owner, 'PUT', url, chunks(), 400, { 'x-tessera-size': String(size) })
			await usage(id, 3)
		}
		const client = httpRequest(origin + url, {
			method: 'PUT', headers: { ...owner.headers, origin, 'content-type': 'application/octet-stream', 'content-length': 12 },
		})
		client.on('error', error => assert.equal(error.code, 'ECONNRESET'))
		async function waitForReservation(bytes) {
			const signal = AbortSignal.timeout(5000)
			while (!(await sql`select 1 from bucket where id = ${id} and "reservedBytes" = ${bytes}`).length) await delay(20, undefined, { signal })
		}
		try {
			client.write('x')
			await waitForReservation(9)
		} finally {
			client.destroy()
		}
		await waitForReservation(0)
		assert.equal((await read(id, 'key')).toString(), 'old')
		await api(owner, 'PUT', url, chunks(), undefined, { 'x-tessera-size': '4' })
		assert.equal((await read(id, 'key')).toString(), 'abcd')
		await usage(id, 4)
	})

	await t.test('listing uses literal keys and prefixes, not paths, SQL patterns or the parent namespace', async () => {
		const id = await bucket('literal')
		const prefix = 'A%_+/'
		const keys = ['/a', '/b', 'Z', 'e\u0301', 'é'].map(suffix => prefix + suffix)
		for (const key of [...keys, 'AXY+/Z', 'a%_+/Z']) await put(id, key, 'x')
		const seen = []
		let after
		do {
			const page = await list(id, { prefix, limit: 2, ...(after && { after }) })
			assert.ok(page.objects.length <= 2)
			seen.push(...page.objects.map(o => o.key))
			assert.ok(seen.length <= keys.length)
			assert.notEqual(page.next, after)
			after = page.next
		} while (after)
		assert.deepEqual(seen, keys)
		const folded = await list(id, { prefix, delimiter: '/' })
		assert.deepEqual(folded.prefixes, [`${prefix}/`])
		assert.deepEqual(folded.objects.map(o => o.key), keys.slice(2))
		for (const key of keys) assert.equal((await read(id, key)).toString(), 'x')
		for (const physical of parent.objects.keys()) {
			if (physical.includes(id)) assert.match(physical, new RegExp(`^${parent.prefix}objects/${id}/[0-9a-f-]{36}$`))
		}
	})

	await t.test('copy checks both buckets; writes recheck membership at commit and deletes are logical', async () => {
		const source = await bucket('source')
		const dest = await bucket('destination', 6)
		const key = 'same'
		const copy = (as, status) => api(as, 'POST', `${path(dest)}/copy`, { sourceBucketId: source, sourceKey: key, key }, status)
		const original = await put(source, key, 'source', undefined, { 'x-tessera-content-type': 'text/plain' })
		assert.equal(original.checksum, digest('source').toString('hex'))
		await put(dest, key, 'old')
		await api(operator, 'GET', object(source, key), undefined, 404)
		await api(member, 'GET', `${path(source)}/objects`, undefined, 404)
		await share(dest, 'contributor')
		await copy(member, 404)
		await share(source, 'viewer')
		await api(member, 'PUT', object(source, key), Buffer.from('x'), 403)
		await share(dest, 'viewer')
		await copy(member, 403)
		await share(dest, 'contributor')
		parent.fail('PUT', 200)
		await copy(member, 502)
		assert.equal((await read(dest, key)).toString(), 'old')
		await parent.pause('PUT', () => api(member, 'PUT', object(dest, key), Buffer.from('new'), 403), () => share(dest, 'viewer'))
		assert.equal((await read(dest, key)).toString(), 'old')
		await usage(dest, 3)
		await share(dest, 'contributor')
		await copy(member)
		const [copied] = (await list(dest)).objects
		assert.equal(copied.checksum, original.checksum)
		assert.equal(copied.contentType, 'text/plain')
		await usage(dest, 6)
		assert.equal((await read(dest, key, member)).toString(), 'source')
		await api(member, 'DELETE', `${path(dest)}/object`, { key }, 403)
		await share(dest, 'manager')
		await api(member, 'DELETE', `${path(dest)}/object`, { key })
		await remove(dest, key)
		await usage(dest, 0, 0, 0)
		await api(owner, 'GET', object(dest, key), undefined, 404)
		assert.deepEqual((await list(dest)).objects, [])
		await cleanup()
		assert.ok([...parent.objects].some(([physical, bytes]) => physical.includes(dest) && bytes.toString() === 'source'))
		assert.equal((await read(source, key)).toString(), 'source')
		await usage(source, 6)
	})

	await t.test('streamed single PUT preserves the full checksum and supports ranges across provider parts', async () => {
		const boundary = 8 * 1024 * 1024
		const bytes = Buffer.alloc(boundary + 3, 42)
		bytes.write('end', boundary)
		const id = await bucket('streamed', bytes.length)
		const key = 'large'
		const result = await api(owner, 'PUT', object(id, key), bytes)
		assert.equal(result.checksum, digest(bytes).toString('hex'))
		await usage(id, bytes.length)
		const range = await request(owner, 'GET', object(id, key), undefined, { range: 'bytes=-4' })
		assert.equal(range.status, 206)
		assert.equal(range.headers.get('content-range'), `bytes ${boundary - 1}-${boundary + 2}/${bytes.length}`)
		assert.equal(await range.text(), '*end')
		const invalid = await request(owner, 'GET', object(id, key), undefined, { range: `bytes=${bytes.length}-` })
		assert.equal(invalid.status, 416)
		assert.equal(invalid.headers.get('content-range'), `bytes */${bytes.length}`)
		await invalid.body?.cancel()
	})

	await t.test('duplicate and replaced multipart parts reserve once, with an ordered manifest and verified contents', async () => {
		const id = await bucket('multipart', firstPart + 4)
		const key = 'video'
		await put(id, key, 'old')
		const metadata = { label: 'recording' }
		const uploads = `${path(id)}/uploads`
		const created = await api(owner, 'POST', uploads, { key, metadata, contentType: 'video/mp4' })
		assert.equal(parent.uploads.has(created.id), false)
		const upload = `${uploads}/${created.id}`
		await share(id, 'contributor')
		await api(member, 'GET', `${upload}/parts`, undefined, 404)
		const part = (n, data, status) => api(owner, 'PUT', `${upload}/parts?partNumber=${n}`, data, status)
		const complete = (parts, status) => api(owner, 'POST', `${upload}/complete`, { parts: parts.map(({ partNumber, etag }) => ({ partNumber, etag })) }, status)
		const head = Buffer.alloc(firstPart, 123)
		const tail = Buffer.from('end')
		let stale
		const one = await parent.pause('PUT', () => part(1, head), async () => {
			await usage(id, 3, firstPart - 3)
			await part(1, Buffer.from('racing'), 409)
			stale = await part(2, Buffer.from('last'))
			await usage(id, 3, firstPart + 1)
		})
		assert.deepEqual(await part(2, Buffer.from('last')), stale)
		await usage(id, 3, firstPart + 1)
		await part(2, Buffer.from('longer'), 409)
		const two = await part(2, tail)
		await usage(id, 3, firstPart)
		assert.deepEqual(await api(owner, 'GET', `${upload}/parts`), [one, two])
		for (const parts of [[one], [one, one], [two, one], [one, stale]]) await complete(parts, 400)
		assert.equal((await read(id, key)).toString(), 'old')
		const result = await complete([one, two])
		assert.equal(result.checksum, `${digest(Buffer.concat([digest(head), digest(tail)])).toString('hex')}-2`)
		assert.equal(parent.uploads.size, 0)
		await usage(id, firstPart + tail.length)
		const [item] = (await list(id)).objects
		assert.equal(item.contentType, 'video/mp4')
		assert.deepEqual(item.metadata, metadata)
		assert.equal(item.etag, result.etag)
		assert.equal(item.size, firstPart + tail.length)
		const bytes = await read(id, key)
		assert.ok(bytes.subarray(0, firstPart).equals(head))
		assert.ok(bytes.subarray(firstPart).equals(tail))
	})

	await t.test('a provider error inside HTTP 200 completion preserves the old object and releases the upload', async () => {
		const id = await bucket('completion-error')
		await put(id, 'key', 'old')
		const uploads = `${path(id)}/uploads`
		const upload = `${uploads}/${(await api(owner, 'POST', uploads, { key: 'key' })).id}`
		const { partNumber, etag } = await api(owner, 'PUT', `${upload}/parts?partNumber=1`, Buffer.from('replacement'))
		parent.fail('POST', 200)
		await api(owner, 'POST', `${upload}/complete`, { parts: [{ partNumber, etag }] }, 502)
		await usage(id, 3)
		await cleanup()
		assert.equal(parent.uploads.size, 0)
		assert.equal((await read(id, 'key')).toString(), 'old')
	})

	await t.test('a lost initiation response can be reconciled without aborting another upload', async () => {
		const id = await bucket('lost-response')
		const uploads = `${path(id)}/uploads`
		const active = await api(owner, 'POST', uploads, { key: 'active' })
		const [remote] = parent.uploads.keys()
		parent.dropInitiationResponse()
		await api(owner, 'POST', uploads, { key: 'lost' }, 502)
		assert.equal(parent.uploads.size, 2)
		await cleanup()
		assert.deepEqual([...parent.uploads.keys()], [remote])
		await api(owner, 'DELETE', `${uploads}/${active.id}`, {})
		await cleanup()
		assert.equal(parent.uploads.size, 0)
	})

	await t.test('create-only writes reserve the key atomically and never replace an existing object', async () => {
		const id = await bucket('create-only')
		const key = 'folder/one'
		const uploads = `${path(id)}/uploads`
		const headers = { 'if-none-match': '*' }
		const { id: pending } = await api(owner, 'POST', uploads, { key }, 200, headers)
		await put(id, key, '', 409, headers)
		const upload = `${uploads}/${pending}`
		const { partNumber, etag } = await api(owner, 'PUT', `${upload}/parts?partNumber=1`, Buffer.from('first'))
		await api(owner, 'POST', `${upload}/complete`, { parts: [{ partNumber, etag }] })
		await put(id, key, '', 412, headers)
		await api(owner, 'POST', uploads, { key }, 412, headers)
		await put(id, key, 'unexpected', 400, { 'if-none-match': '"unsupported"' })
		assert.equal((await read(id, key)).toString(), 'first')
		await put(id, 'empty', '', 200, headers)
		await api(owner, 'POST', uploads, { key: 'empty' }, 412, headers)
		await usage(id, 5, 0, 2)
		await put(id, key, 'replaced')
		assert.equal((await read(id, key)).toString(), 'replaced')
	})

	await t.test('disconnect during multipart initiation releases the key without waiting for idle expiry', async () => {
		const id = await bucket('cancel-start')
		const key = 'cancelled'
		const controller = new AbortController()
		await parent.pause('POST', () => assert.rejects(fetch(`${origin}${path(id)}/uploads`, {
			method: 'POST', signal: controller.signal, body: JSON.stringify({ key }),
			headers: { ...owner.headers, origin, 'content-type': 'application/json' },
		}), { name: 'AbortError' }), async () => {
			controller.abort()
			await put(id, key, 'racing', 409)
		})
		const signal = AbortSignal.timeout(5000)
		while ((await sql`select 1 from upload where "bucketId" = ${id}`).length) await delay(20, undefined, { signal })
		await cleanup()
		assert.equal(parent.uploads.size, 0)
		await put(id, key, 'retry')
		assert.equal((await read(id, key)).toString(), 'retry')
	})

	await t.test('empty objects and active uploads block bucket deletion; abort releases reserved bytes', async () => {
		const id = await bucket('abort-test', 10)
		const key = 'empty'
		await put(id, key, '')
		await usage(id, 0)
		await api(owner, 'DELETE', path(id), {}, 409)
		await remove(id, key)
		const uploads = `${path(id)}/uploads`
		const upload = `${uploads}/${(await api(owner, 'POST', uploads, { key })).id}`
		await api(owner, 'DELETE', path(id), {}, 409)
		await api(owner, 'PUT', `${upload}/parts?partNumber=1`, Buffer.from('part'))
		await usage(id, 0, 4, 0)
		await api(owner, 'DELETE', path(id), {}, 409)
		await api(owner, 'DELETE', upload, {})
		await usage(id, 0, 0, 0)
		await cleanup()
		await cleanup()
		assert.equal(parent.uploads.size, 0)
		await usage(id, 0, 0, 0)
		await put(id, key, '0123456789')
		await usage(id, 10)
	})
})
