// After build + migrations: TESSERA_TEST_GATEWAY=1 TESSERA_TEST_DATABASE_URL=postgres://... NODE_PATH="$tools/node_modules" node --test test/gateway.test.mjs
// PATH: AWS CLI v2 and OpenSSL 1.1.1+. npm install --prefix "$tools" @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
import assert from 'node:assert/strict'
import test from 'node:test'
import { crc32 } from 'node:zlib'
import { browserOrigin, gateway } from './gateway-clients.mjs'
import { integration } from './instance.mjs'

const skip = integration.skip || (process.env.TESSERA_TEST_GATEWAY !== '1' && 'Set TESSERA_TEST_GATEWAY=1 for external S3 clients')
const buckets = '/api/v1/buckets'
const Bucket = 'client-bucket'
const other = 'other-bucket'
const operations = ['list', 'read', 'write', 'delete']
const shared = { Bucket, Key: 'shared/item' }

async function denied(request, ...statuses) {
	await assert.rejects(request, (error) => {
		const { httpStatusCode, requestId } = error.$metadata ?? {}
		assert.ok(statuses.includes(httpStatusCode), `Expected ${statuses.join('/')} but received ${httpStatusCode} (${error.name})`)
		assert.ok(requestId, 'Missing S3 request ID')
		return true
	})
}

function xmlError(response, status, code) {
	assert.equal(response.status, status)
	assert.match(response.headers['content-type'], /xml/i)
	const xml = response.body.toString()
	const id = response.headers['x-amz-request-id']
	assert.ok(id && xml.includes(`<RequestId>${id}</RequestId>`))
	assert.ok(code ? xml.includes(`<Code>${code}</Code>`) : /<Code>\w+<\/Code>/.test(xml))
	assert.ok(!/private-provider-detail|test-secret|test-key|upstream-|X-Amz-Signature/i.test(xml))
}

async function read(client, input) {
	const result = await client.getObject(input)
	return Buffer.from(await result.Body.transformToByteArray())
}

test('signed S3 clients', { skip }, async (t) => {
	const { api, sql, users, parent, dedicated, mounted, sdk, cliPut, presign, visit, wire, payload, stream } = await gateway(t)
	const [operator, owner, member] = users
	const quotaBytes = 32 * 1024 * 1024
	const budgetBytes = quotaBytes + 1024
	await api(operator, 'PUT', '/api/v1/storage/capacity', { capacityBytes: budgetBytes })
	await api(operator, 'PUT', '/api/v1/storage/allocations', { userId: owner.id, budgetBytes, bucketLimit: 2 })
	await api(operator, 'POST', '/api/isometry/user-permissions', { userId: owner.id, permission: 'buckets.create' })
	await api(operator, 'POST', '/api/v1/storage/bind', {})
	const { id } = await api(owner, 'POST', buckets, { name: Bucket, quotaBytes })
	const second = await api(owner, 'POST', buckets, { name: other, quotaBytes: 1024 })
	await api(owner, 'PUT', `${buckets}/${second.id}/object?key=shared%2Fitem`, Buffer.from('private'))
	const keys = `${buckets}/${id}/keys`
	const members = `${buckets}/${id}/members`
	const share = role => api(owner, 'PUT', members, { email: member.email, role })
	const issue = (as, label, scope, status) => api(as, 'POST', keys, { label, operations, ...scope }, status)
	const info = as => api(as, 'GET', keys)
	const credentials = await issue(owner, 'Clients')
	const client = sdk(credentials)
	await client.putObject({ ...shared, Body: 'original' })

	await t.test('one-time credentials, encrypted storage, scoped discovery and no cookie fallback', async () => {
		assert.ok(credentials.accessKeyId && credentials.secretAccessKey)
		const [{ row }] = await sql`select to_jsonb(k)::text as row from access_key k where id = ${credentials.accessKeyId}`
		assert.ok(!row.includes(credentials.secretAccessKey))
		const result = await info(owner)
		assert.equal(result.endpoint, dedicated)
		assert.equal(result.region, 'us-east-1')
		assert.equal(result.configured, true)
		assert.ok(!JSON.stringify(result).includes(credentials.secretAccessKey))
		assert.equal(result.keys[0].accessKeyId, credentials.accessKeyId)
		assert.ok(result.keys[0].lastUsedAt)
		assert.deepEqual((await client.listBuckets({})).Buckets.map(b => b.Name), [Bucket])
		await denied(client.getObject({ ...shared, Bucket: other }), 403, 404)
		await denied(client.putObject({ ...shared, Bucket: other, Body: 'denied' }), 403, 404)
		await denied(client.copyObject({ Bucket, Key: 'stolen', CopySource: `${other}/${shared.Key}` }), 403, 404)
		await denied(client.getBucketVersioning({ Bucket }), 400, 501)
		xmlError(await visit(`${mounted}/${Bucket}/${shared.Key}`, 'GET', undefined, owner.headers), 403)
	})

	for (const [name, endpoint] of Object.entries({ mounted, dedicated })) {
		const s3 = sdk(credentials, endpoint)
		const Prefix = `${name}/`
		const target = { Bucket, Key: `${Prefix}café //雪/+ ?#%2F%&` }
		await t.test(`${name}: SDK metadata, ranges, encoded copy, pagination and batch deletion`, async () => {
			await s3.headBucket({ Bucket })
			const { ETag } = await s3.putObject({ ...target, Body: 'abcdef', Metadata: { note: 'sample' }, ContentType: 'text/plain' })
			assert.ok(wire.checksum, 'Expected default SDK CRC32 header')
			const head = await s3.headObject(target)
			assert.equal(head.ContentLength, 6)
			assert.equal(head.ContentType, 'text/plain')
			assert.equal(head.Metadata.note, 'sample')
			assert.ok(ETag && head.ETag === ETag)
			const range = await s3.getObject({ ...target, Range: 'bytes=2-4' })
			assert.equal(range.$metadata.httpStatusCode, 206)
			assert.equal(range.ContentRange, 'bytes 2-4/6')
			assert.equal(await range.Body.transformToString(), 'cde')
			await denied(s3.getObject({ ...target, Range: 'bytes=10-' }), 416)
			const copy = { Bucket, Key: `${Prefix}z&copy` }
			const CopySource = `${Bucket}/${target.Key.split('/').map(encodeURIComponent).join('/')}`
			await s3.copyObject({ ...copy, CopySource })
			assert.equal((await read(s3, copy)).toString(), 'abcdef')
			const query = { Bucket, Prefix, Delimiter: '/', MaxKeys: 1 }
			const page = await s3.listObjectsV2(query)
			assert.deepEqual(page.CommonPrefixes, [{ Prefix: `${Prefix}café /` }])
			assert.ok(page.IsTruncated && page.NextContinuationToken)
			const next = await s3.listObjectsV2({ ...query, ContinuationToken: page.NextContinuationToken })
			assert.deepEqual(next.Contents.map(o => o.Key), [copy.Key])
			assert.equal(next.IsTruncated, false)
			const Objects = [{ Key: copy.Key }, { Key: target.Key }]
			const deleted = await s3.deleteObjects({ Bucket, Delete: { Objects } })
			assert.deepEqual(deleted.Deleted.map(o => o.Key).sort(), Objects.map(o => o.Key).sort())
			await denied(s3.getObject(target), 404)
			await denied(s3.getObject(copy), 404)
		})

		await t.test(`${name}: CLI v2 and SDK default streaming trailers, completion, abort and integrity`, async () => {
			await cliPut(credentials, endpoint, target)
			assert.match(wire.trailer, /^x-amz-checksum-(crc32|crc64nvme)$/)
			assert.ok(payload.equals(await read(s3, target)))
			wire.corrupt = true
			await denied(s3.putObject({ ...target, Body: stream() }), 400)
			assert.equal(wire.corrupt, false)
			assert.ok(payload.equals(await read(s3, target)))
			await s3.deleteObject(target)
			await denied(s3.getObject(target), 404)

			const { UploadId } = await s3.createMultipartUpload(target)
			assert.ok(UploadId && !UploadId.includes('upstream-'))
			const upload = { ...target, UploadId }
			const first = await s3.uploadPart({ ...upload, PartNumber: 1, Body: stream() })
			assert.equal(wire.trailer, 'x-amz-checksum-crc32')
			const last = await s3.uploadPart({ ...upload, PartNumber: 2, Body: 'tail' })
			const parts = await s3.listParts(upload)
			assert.deepEqual(parts.Parts.map(p => [p.PartNumber, p.Size, p.ETag]), [[1, payload.length, first.ETag], [2, 4, last.ETag]])
			const Parts = [first, last].map(({ ETag, ChecksumCRC32 }, i) => ({ PartNumber: i + 1, ETag, ChecksumCRC32 }))
			const completion = { ...upload, MultipartUpload: { Parts } }
			if (endpoint === mounted) {
				const digest = Buffer.alloc(4)
				digest.writeUInt32BE(crc32('tail', crc32(payload)))
				await denied(s3.completeMultipartUpload({ ...completion, ChecksumType: 'FULL_OBJECT', ChecksumCRC32: 'AAAAAA==' }), 400)
				await s3.completeMultipartUpload({ ...completion, ChecksumType: 'FULL_OBJECT', ChecksumCRC32: digest.toString('base64') })
			} else {
				await s3.completeMultipartUpload(completion)
			}
			assert.equal((await read(s3, { ...target, Range: `bytes=${payload.length - 1}-` })).toString(), 'ptail')
			const aborted = { ...target, UploadId: (await s3.createMultipartUpload(target)).UploadId }
			await s3.abortMultipartUpload(aborted)
			await denied(s3.listParts(aborted), 404)
			assert.equal((await s3.headObject(target)).ContentLength, payload.length + 4)
			await s3.deleteObject(target)
		})

		await t.test(`${name}: presigned browser PUT/GET, CORS, checksum, expiry and signature binding`, async () => {
			const Body = Buffer.from('browser')
			const put = await presign(s3, { ...target, Body })
			const get = await presign(s3, target)
			assert.ok(put.startsWith(`${endpoint}/${Bucket}/`) && get.startsWith(`${endpoint}/${Bucket}/`))
			const preflight = { 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type' }
			const options = await visit(put, 'OPTIONS', undefined, preflight)
			assert.ok([200, 204].includes(options.status))
			assert.equal(options.headers['access-control-allow-origin'], browserOrigin)
			assert.match(options.headers['access-control-allow-methods'], /PUT/)
			assert.match(options.headers['access-control-allow-headers'], /content-type/i)
			const blocked = await visit(put, 'OPTIONS', undefined, { ...preflight, origin: 'https://untrusted.example' })
			assert.equal(blocked.headers['access-control-allow-origin'], undefined)
			const headers = { 'content-type': 'application/octet-stream' }
			const saved = await visit(put, 'PUT', Body, headers)
			assert.equal(saved.status, 200)
			assert.equal(saved.headers['access-control-allow-origin'], browserOrigin)
			xmlError(await visit(put, 'PUT', Buffer.from('changed'), headers), 400)
			const signed = await presign(s3, { ...target, Body, Metadata: { note: 'signed' } }, {
				unhoistableHeaders: new Set(['x-amz-meta-note']),
			})
			xmlError(await visit(signed, 'PUT', Body, { ...headers, 'x-amz-meta-note': 'changed' }), 403, 'SignatureDoesNotMatch')
			const result = await visit(get)
			assert.equal(result.status, 200)
			assert.equal(result.headers['access-control-allow-origin'], browserOrigin)
			assert.ok(Body.equals(result.body))
			if (endpoint === mounted) assert.match(result.headers['content-disposition'], /^attachment/i)
			xmlError(await visit(get.replace('%2B', '%2C')), 403, 'SignatureDoesNotMatch')
			xmlError(await visit(get.replace('X-Amz-Expires=300', 'X-Amz-Expires=301')), 403, 'SignatureDoesNotMatch')
			xmlError(await visit(get.replace(endpoint, endpoint === mounted ? dedicated : mounted)), 403, 'SignatureDoesNotMatch')
			const expired = await presign(s3, target, { signingDate: new Date(Date.now() - 600_000), expiresIn: 1 })
			xmlError(await visit(expired), 403)
			await s3.deleteObject(target)
		})
	}

	await t.test('literal prefixes apply to lists, reads, writes, batch deletion and both sides of copies', async () => {
		const outside = { Bucket, Key: 'shared-other/item' }
		await client.putObject({ ...outside, Body: 'outside' })
		const scoped = sdk(await issue(owner, 'Scoped', { prefix: 'shared/' }))
		const page = await scoped.listObjectsV2({ Bucket, Prefix: 'shared/' })
		assert.deepEqual(page.Contents.map(o => o.Key), [shared.Key])
		await denied(scoped.listObjectsV2({ Bucket, Prefix: 'shared' }), 403)
		await denied(scoped.getObject(outside), 403)
		await denied(scoped.putObject({ ...outside, Body: 'denied' }), 403)
		await denied(scoped.copyObject({ ...outside, CopySource: `${Bucket}/${shared.Key}` }), 403)
		await denied(scoped.copyObject({ ...shared, CopySource: `${Bucket}/${outside.Key}` }), 403)
		await denied(scoped.deleteObjects({ Bucket, Delete: { Objects: [{ Key: outside.Key }] } }), 403)
		const pending = { Bucket, Key: 'shared/pending' }
		const upload = { ...pending, UploadId: (await scoped.createMultipartUpload(pending)).UploadId }
		await denied(client.listParts(upload), 403, 404)
		await denied(scoped.abortMultipartUpload({ ...upload, Key: shared.Key }), 403, 404)
		await scoped.abortMultipartUpload(upload)
		assert.equal((await read(client, outside)).toString(), 'outside')
		assert.equal((await read(client, shared)).toString(), 'original')
	})

	await t.test('rotation replaces credentials atomically and expired keys stop signing', async () => {
		const old = await issue(owner, 'Read only', { operations: ['read'] })
		const before = sdk(old)
		const url = await presign(before, shared)
		assert.equal((await visit(url)).status, 200)
		await denied(before.putObject({ ...shared, Body: 'denied' }), 403)
		const next = await issue(owner, 'Replacement', { operations: ['read'], replaceId: old.accessKeyId, expiresAt: new Date(Date.now() + 60_000).toISOString() })
		assert.ok(next.accessKeyId !== old.accessKeyId && next.secretAccessKey !== old.secretAccessKey)
		await denied(before.getObject(shared), 403)
		xmlError(await visit(url), 403)
		const after = sdk(next)
		assert.equal((await read(after, shared)).toString(), 'original')
		await sql`update access_key set "expiresAt" = now() - interval '1 second' where id = ${next.accessKeyId}`
		await denied(after.getObject(shared), 403)
	})

	await t.test('owner revocation between parent verification and publication preserves the old revision', async () => {
		await share('viewer')
		await issue(member, 'Overreach', {}, 403)
		await share('contributor')
		const writer = await issue(member, 'Writer', { operations: ['write'] })
		const Body = Buffer.from('uncommitted replacement')
		const url = await presign(sdk(writer), { ...shared, Body })
		const response = await parent.pause('HEAD', () => visit(url, 'PUT', Body), async () => {
			await api(owner, 'DELETE', keys, { accessKeyId: writer.accessKeyId })
		})
		xmlError(response, 403)
		assert.equal((await read(client, shared)).toString(), 'original')
		const [{ reserved }] = await sql`select "reservedBytes"::int as reserved from bucket where id = ${id}`
		assert.equal(reserved, 0)
	})

	for (const reason of ['Membership removed', 'Account suspended']) {
		await t.test(`${reason}: immediate reinstatement never revives a signed request or presigned link`, async () => {
			await share('viewer')
			const key = await issue(member, reason, { operations: ['read'] })
			const reader = sdk(key)
			const url = await presign(reader, shared)
			assert.equal((await visit(url)).status, 200)
			assert.ok((await info(member)).keys.every(k => k.userId === member.id))
			const risk = await api(operator, 'GET', `/api/v1/users/${member.id}/keys`)
			const affected = risk.keys.find(k => k.accessKeyId === key.accessKeyId)
			assert.equal(affected.bucketName, Bucket)
			assert.ok(affected.lastUsedAt)
			if (reason === 'Membership removed') {
				await api(owner, 'DELETE', members, { userId: member.id })
				await share('viewer')
			} else {
				await api(operator, 'POST', '/api/auth/admin/ban-user', { userId: member.id })
				await api(operator, 'POST', '/api/auth/admin/unban-user', { userId: member.id })
			}
			await denied(reader.getObject(shared), 403)
			xmlError(await visit(url), 403)
			const invalid = (await info(owner)).keys.find(k => k.accessKeyId === key.accessKeyId)
			assert.ok(invalid.revokedAt)
			assert.equal(invalid.reason, reason)
			assert.ok((await api(owner, 'GET', buckets)).buckets.find(b => b.id === id).invalidKeyCount > 0)
			assert.equal((await read(client, shared)).toString(), 'original')
		})
	}
})
