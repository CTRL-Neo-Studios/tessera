import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { instance, integration } from './instance.mjs'
import { s3 } from './s3.mjs'

test('file browser links and stale selections', integration, async (t) => {
	const parent = await s3(t)
	const { api, users, origin } = await instance(t, ['operator', 'owner', 'viewer'], {
		...parent.env, NUXT_S3_ENCRYPTION_KEYS: `v1:${randomBytes(32).toString('hex')}`,
	})
	const [operator, owner, viewer] = users
	await api(operator, 'PUT', '/api/v1/storage/capacity', { capacityBytes: 1024 })
	await api(operator, 'PUT', '/api/v1/storage/allocations', { userId: owner.id, budgetBytes: 1024, bucketLimit: 1 })
	await api(operator, 'POST', '/api/isometry/user-permissions', { userId: owner.id, permission: 'buckets.create' })
	await api(operator, 'POST', '/api/v1/storage/bind', {})
	const { id } = await api(owner, 'POST', '/api/v1/buckets', { name: 'browser', quotaBytes: 1024 })
	const base = `/api/v1/buckets/${id}`
	await api(owner, 'PUT', `${base}/members`, { email: viewer.email, role: 'viewer' })
	const key = "design/雪 //+?#%2F'!()*"
	const put = value => api(owner, 'PUT', `${base}/object?${new URLSearchParams({ key })}`, Buffer.from(value))
	const list = async () => (await api(viewer, 'GET', `${base}/objects`)).objects[0]
	const issue = (prefix, operations = ['read'], as = viewer) => api(as, 'POST', `${base}/keys`, { label: 'Share', prefix, operations })
	const sign = ({ accessKeyId }, { checksum }, status, as = viewer, name = key) => api(as, 'POST', `${base}/share`, { accessKeyId, key: name, checksum }, status)
	const remove = tag => api(owner, 'DELETE', `${base}/object`, { key }, undefined, { 'If-Match': tag })
	await put('selected')
	const first = await list()
	const credential = await issue('design/')
	await sign(credential, first, 403, owner)
	await sign(await issue('design-private/'), first, 403)
	await sign(await issue('', ['list']), first, 403)
	await api(owner, 'PUT', `${base}/object?key=design%2F..%2Fsecret`, Buffer.from('selected'))
	await sign(credential, first, 400, viewer, 'design/../secret')
	const link = await sign(credential, first)
	assert.equal(new URL(link.url).origin, origin)
	assert.ok(!JSON.stringify(link).includes(credential.secretAccessKey))
	assert.equal(new URL(link.url).searchParams.get('X-Amz-Expires'), '900')
	const response = await fetch(link.url)
	assert.equal(response.status, 200)
	assert.match(response.headers.get('content-disposition'), /^attachment/)
	assert.equal(await response.text(), 'selected')
	await put('private replacement')
	await sign(credential, first, 412)
	assert.equal((await fetch(link.url)).status, 404)
	await api(owner, 'DELETE', `${base}/object`, { key }, 412, { 'If-Match': first.etag })
	const current = (await api(owner, 'GET', `${base}/objects`)).objects.find(file => file.key === key)
	const second = await sign(credential, current)
	assert.equal(await (await fetch(second.url)).text(), 'private replacement')
	await api(viewer, 'DELETE', `${base}/folder`, { prefix: 'empty/' }, 403)
	const selected = { files: [{ key, etag: current.etag }], folders: ['design/'] }
	await api(viewer, 'DELETE', `${base}/selection`, selected, 403)
	const archive = await fetch(`${origin}${base}/archive`, {
		method: 'POST', headers: { ...viewer.headers, origin }, body: new URLSearchParams({ selection: JSON.stringify(selected) }),
	})
	assert.equal(archive.status, 200)
	assert.equal(archive.headers.get('content-type'), 'application/zip')
	const zip = Buffer.from(await archive.arrayBuffer())
	assert.equal(zip.length, Number(archive.headers.get('content-length')))
	assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50)
	assert.equal(zip.readUInt16LE(zip.length - 12), 2)
	assert.ok(zip.includes('private replacement') && zip.includes('design/~2e2e/secret'))
	assert.ok(!zip.includes('design/../secret'))
	await api(owner, 'DELETE', `${base}/members`, { userId: viewer.id })
	assert.equal((await fetch(second.url)).status, 403)
	await sign(credential, current, 403)
	await remove(current.etag)
	await api(owner, 'GET', `${base}/object?${new URLSearchParams({ key })}`, undefined, 404)

	// A folder delete takes every file under the prefix and nothing that merely shares its text.
	for (const name of ['photos/a', 'photos/2024/b', 'photos-old/c']) {
		await api(owner, 'PUT', `${base}/object?${new URLSearchParams({ key: name })}`, Buffer.from('x'))
	}
	await api(owner, 'DELETE', `${base}/folder`, { prefix: 'photos' }, 400)
	await api(owner, 'DELETE', `${base}/folder`, { prefix: '' }, 400)
	const pending = await api(owner, 'POST', `${base}/uploads`, { key: 'photos/2024/new' })
	await api(owner, 'DELETE', `${base}/folder`, { prefix: 'photos/' }, 409)
	await api(owner, 'DELETE', `${base}/uploads/${pending.id}`, {})
	assert.deepEqual(await api(owner, 'DELETE', `${base}/folder`, { prefix: 'photos/' }), { deleted: 2 })
	assert.deepEqual((await api(owner, 'GET', `${base}/objects`)).objects.map(file => file.key), ['design/../secret', 'photos-old/c'])
	const usage = (await api(owner, 'GET', '/api/v1/buckets')).buckets.find(bucket => bucket.id === id)
	assert.deepEqual([usage.usedBytes, usage.objectCount], [9, 2])

	const bulk = `${base}/selection`
	const remaining = (await api(owner, 'GET', `${base}/objects`)).objects[0]
	const mixed = { files: [{ key: remaining.key, etag: remaining.etag }], folders: ['photos-old/'] }
	await api(owner, 'DELETE', bulk, { files: [], folders: [] }, 400)
	await api(owner, 'DELETE', bulk, { files: [], folders: [''] }, 400)
	await api(owner, 'DELETE', bulk, { ...mixed, files: [{ key: remaining.key, etag: 'old' }] }, 412)
	const active = await api(owner, 'POST', `${base}/uploads`, { key: 'photos-old/new' })
	await api(owner, 'DELETE', bulk, mixed, 409)
	await api(owner, 'DELETE', `${base}/uploads/${active.id}`, {})
	assert.deepEqual(await api(owner, 'DELETE', bulk, mixed), { deleted: 2 })
	const empty = (await api(owner, 'GET', '/api/v1/buckets')).buckets.find(bucket => bucket.id === id)
	assert.deepEqual([empty.usedBytes, empty.objectCount], [0, 0])
})
