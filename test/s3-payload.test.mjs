import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { payload } from '../server/s3/payload.ts'

const text = '123456789'
const hash = (name, data, encoding = 'base64') => createHash(name).update(data).digest(encoding)
const base64 = hex => Buffer.from(hex, 'hex').toString('base64')
const vectors = {
	crc32: base64('cbf43926'), crc32c: base64('e3069283'), crc64nvme: base64('ae8b14860a799888'),
	sha1: hash('sha1', text), sha256: hash('sha256', text),
}

function request(body, headers, payloadHash = 'UNSIGNED-PAYLOAD', method = 'PUT', query = '', signal = new AbortController().signal) {
	const req = { method, signal, body: typeof body === 'string' ? new Response(body).body : body }
	return payload({ req }, { headers: new Headers(headers), payloadHash, query: new URLSearchParams(query) })
}

function streaming(body, name = 'crc32') {
	return request(body, {
		'content-encoding': 'aws-chunked', 'x-amz-decoded-content-length': '9',
		'x-amz-trailer': `x-amz-checksum-${name}`, 'x-amz-sdk-checksum-algorithm': name.toUpperCase(),
	}, 'STREAMING-UNSIGNED-PAYLOAD-TRAILER')
}

async function consume({ body }) {
	const buffers = []
	for await (const part of body) buffers.push(part)
	return Buffer.concat(buffers).toString()
}

test('AWS chunks may be split at every byte including the terminal checksum and CRLFs', async () => {
	for (const [name, digest] of Object.entries(vectors)) {
		const header = `x-amz-checksum-${name}`
		const encoded = `3\r\n123\r\n6\r\n456789\r\n0\r\n${header}:${digest}\r\n\r\n`
		let offset = 0
		const input = new ReadableStream({
			pull(controller) {
				if (offset === encoded.length) controller.close()
				else controller.enqueue(Buffer.from(encoded[offset++]))
			},
		}, { highWaterMark: 0 })
		const upload = streaming(input, name)
		await Promise.resolve()
		assert.equal(input.locked, false)
		assert.equal(offset, 0)
		assert.deepEqual(upload.checksums, {})
		assert.equal(await consume(upload), text)
		assert.deepEqual(upload.checksums, { [header]: digest })
	}
})

test('bad trailer, malformed framing and extra or missing bytes fail before EOF', async () => {
	const wire = `9\r\n${text}\r\n0\r\nx-amz-checksum-crc32:${vectors.crc32}\r\n\r\n`
	await assert.rejects(consume(streaming(wire.replace(text, '123456780'))), { code: 'BadDigest' })
	await assert.rejects(consume(streaming(wire.slice(0, -1))), { code: 'IncompleteBody' })
	await assert.rejects(consume(streaming(wire + 'x')), { code: 'InvalidRequest' })
	await assert.rejects(consume(streaming(wire.replace('9\r', 'a\r'))), { code: 'IncompleteBody' })
	await assert.rejects(consume(streaming(wire.replace('crc32:', 'sha256:'))), { code: 'InvalidRequest' })
	await assert.rejects(consume(streaming('f'.repeat(512))), { code: 'InvalidRequest' })
})

test('fixed-length bodies verify the signed hash, Content-MD5 and SDK checksum independently', async () => {
	const headers = { 'content-length': '9', 'content-md5': hash('md5', text), 'x-amz-checksum-sha256': vectors.sha256 }
	const sha = hash('sha256', text, 'hex')
	const valid = request(text, headers, sha)
	assert.equal(await consume(valid), text)
	assert.deepEqual(valid.checksums, { 'x-amz-checksum-sha256': vectors.sha256 })
	await assert.rejects(consume(request(text, headers, '0'.repeat(64))), { code: 'XAmzContentSHA256Mismatch' })
	for (const name of ['content-md5', 'x-amz-checksum-sha256']) {
		await assert.rejects(consume(request(text, { ...headers, [name]: 'wrong' }, sha)), { code: 'BadDigest' })
	}
	const completion = request(text, { ...headers, 'x-amz-checksum-sha256': 'object-checksum' }, sha, 'POST', 'uploadId=test')
	assert.equal(await consume(completion), text)
	assert.deepEqual(completion.checksums, {})
})

test('empty requests validate their digest without a stream, unknown lengths and mismatches fail closed', async () => {
	const empty = request(null, {}, hash('sha256', '', 'hex'), 'GET')
	assert.equal(empty.body, null)
	assert.equal(empty.size, 0)
	assert.throws(() => request(null, {}, '0'.repeat(64), 'GET'), { code: 'XAmzContentSHA256Mismatch' })
	assert.throws(() => request(null, { 'x-amz-checksum-crc32': vectors.crc32 }), { code: 'BadDigest' })
	assert.throws(() => request(text, {}), { status: 411 })
	for (const length of ['8', '10']) {
		await assert.rejects(consume(request(text, { 'content-length': length })), { code: 'IncompleteBody' })
	}
})

test('aborting a pending read cancels the source and does not report a successful upload', async () => {
	const abort = new AbortController()
	let cancelled = false
	const source = new ReadableStream({ cancel() { cancelled = true } })
	const upload = request(source, { 'content-length': '9' }, 'UNSIGNED-PAYLOAD', 'PUT', '', abort.signal)
	const read = consume(upload)
	abort.abort()
	await assert.rejects(read, { code: 'IncompleteBody' })
	assert.equal(cancelled, true)
})
