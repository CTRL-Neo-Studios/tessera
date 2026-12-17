import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { verifyBytes } from '../server/storage/integrity.ts'

const digest = bytes => createHash('sha256').update(bytes).digest()
const etag = '"unchanged"'

function multipart(...parts) {
	return {
		size: parts.reduce((sum, part) => sum + part.length, 0), etag,
		checksum: `${digest(Buffer.concat(parts.map(digest))).toString('hex')}-${parts.length}`,
		partSizes: parts.map(part => part.length),
	}
}

function verify(row, ...chunks) {
	return verifyBytes({
		async getStream() {
			const body = new ReadableStream({
				pull(controller) {
					if (chunks.length) controller.enqueue(chunks.shift())
					else controller.close()
				},
			})
			return new Response(body, { headers: { etag, 'content-length': String(row.size) } })
		},
	}, 'object', row)
}

test('a matching ETag and declared length cannot hide changed, missing or extra bytes', async () => {
	const data = Buffer.from('value')
	const row = { size: data.length, checksum: digest(data).toString('hex'), partSizes: null, etag }
	await verify(row, data.subarray(0, 1), data.subarray(1))
	await assert.rejects(verify(row, Buffer.from('other')), /checksum/)
	await assert.rejects(verify(row, data.subarray(1)), /length/)
	await assert.rejects(verify(row, data, data), /length/)
	await assert.rejects(verify({ ...row, etag: '"different"' }, data), /ETag/)
})

test('composite digests follow saved boundaries across chunks, including an empty final part', async () => {
	const row = multipart(Buffer.from('abc'), Buffer.from('de'), Buffer.from('fghi'), Buffer.alloc(0))
	await verify(row, Buffer.from('a'), Buffer.from('bcdef'), Buffer.from('ghi'))
	await assert.rejects(verify({ ...row, partSizes: [2, 3, 4, 0] }, Buffer.from('abcdefghi')), /checksum/)
	await assert.rejects(verify({ ...row, partSizes: [3, 2, 4, 1] }, Buffer.from('abcdefghi')), /length/)
	await assert.rejects(verify({ ...row, partSizes: null }, Buffer.from('abcdefghi')), /Restore the original part lengths/)
})

test('legacy verification accepts one empty part and tries all matching standard partitions', async () => {
	await verify({ ...multipart(Buffer.alloc(0)), partSizes: null })
	const mib = 1024 * 1024
	const bytes = Buffer.alloc(9 * mib, 23)
	const row = multipart(bytes.subarray(0, 5 * mib), bytes.subarray(5 * mib))
	await verify({ ...row, partSizes: null }, bytes)
	bytes[0]++
	await assert.rejects(verify({ ...row, partSizes: null }, bytes), /Restore the original part lengths/)
})

test('provider failures never expose signed request details', async () => {
	const row = multipart(Buffer.from('a'))
	const error = new Error('private provider detail')
	await assert.rejects(verifyBytes({ async getStream() { throw error } }, 'object', row), { message: 'Unable to read parent object' })
	const body = new ReadableStream({ start(controller) { controller.error(error) } })
	const getStream = async () => new Response(body, { headers: { etag, 'content-length': '1' } })
	await assert.rejects(verifyBytes({ getStream }, 'object', row), { message: 'Parent object stream interrupted' })
})
