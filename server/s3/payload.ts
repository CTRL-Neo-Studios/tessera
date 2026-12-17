import { createHash } from 'node:crypto'
import { Crc32, Crc32c, Crc64Nvme } from '@aws-sdk/checksums/crc'
import type { RequestEvent } from 'nuxt/server'
import type { Payload } from '../storage/writes'
import type { authenticate } from './signature'
import { fail } from './error.ts'

const checksumPrefix = 'x-amz-checksum-'
const algorithms = {
	crc32: () => new Crc32(),
	crc32c: () => new Crc32c(),
	crc64nvme: () => new Crc64Nvme(),
	sha1: () => createHash('sha1'),
	sha256: () => createHash('sha256'),
}
type Algorithm = keyof typeof algorithms

function algorithm(name: string): Algorithm {
	if (!Object.hasOwn(algorithms, name)) fail(400, 'InvalidRequest', 'Unsupported checksum')
	return name as Algorithm
}

export function checksum(name: string) {
	return algorithms[algorithm(name.toLowerCase())]()
}

function invalidChunk(): never {
	fail(400, 'InvalidRequest', 'Malformed aws-chunked body')
}

// Keep only the current network buffer and one short framing line, never a whole AWS chunk.
async function* decoded(reader: ReadableStreamDefaultReader<Uint8Array>, remaining: number, trailer: string | null) {
	let state: 'size' | 'separator' | 'trailer' | 'end' | 'done' = 'size'
	let line = ''
	let chunk = 0
	let checksum: string | null = null
	while (true) {
		const { done, value } = await reader.read().catch(() => fail(400, 'IncompleteBody'))
		if (done) break
		if (!trailer) {
			remaining -= value.length
			if (remaining < 0) fail(400, 'IncompleteBody')
			yield value
			continue
		}
		let pos = 0
		while (pos < value.length) {
			if (chunk) {
				const length = Math.min(chunk, value.length - pos)
				chunk -= length
				yield value.subarray(pos, pos + length)
				pos += length
				continue
			}
			if (state === 'done' || line.length >= 128) invalidChunk()
			line += String.fromCharCode(value[pos++]!)
			if (!line.endsWith('\r\n')) continue
			line = line.slice(0, -2)
			if (state === 'size') {
				if (!/^[\da-f]{1,16}$/i.test(line)) invalidChunk()
				chunk = Number.parseInt(line, 16)
				if (chunk > remaining) fail(400, 'IncompleteBody')
				remaining -= chunk
				state = chunk ? 'separator' : 'trailer'
			} else if (state === 'trailer') {
				if (!line.startsWith(`${trailer}:`)) invalidChunk()
				checksum = line.slice(trailer.length + 1)
				state = 'end'
			} else {
				if (line) invalidChunk()
				state = state === 'separator' ? 'size' : 'done'
			}
			line = ''
		}
	}
	if (remaining || chunk || (trailer && state !== 'done')) fail(400, 'IncompleteBody')
	return checksum
}

export function payload(event: RequestEvent, auth: Awaited<ReturnType<typeof authenticate>>): Payload & { checksums: Record<string, string> } {
	const { headers, payloadHash, query } = auth
	const { signal } = event.req
	if (signal.aborted) fail(400, 'IncompleteBody')
	const streaming = payloadHash === 'STREAMING-UNSIGNED-PAYLOAD-TRAILER'
	const signed = /^[a-f0-9]{64}$/.test(payloadHash)
	if (!streaming && !signed && payloadHash !== 'UNSIGNED-PAYLOAD') fail(400, 'InvalidArgument', 'Unsupported payload hash')
	const trailer = headers.get('x-amz-trailer')
	const encoding = headers.get('content-encoding')?.toLowerCase()
	if (streaming) {
		if (!trailer?.startsWith(checksumPrefix) || encoding !== 'aws-chunked') fail(400, 'InvalidRequest', 'Invalid aws-chunked headers')
	} else if (trailer !== null || headers.has('x-amz-decoded-content-length') || encoding?.includes('aws-chunked')) {
		fail(400, 'InvalidRequest', 'Unexpected aws-chunked headers')
	}
	const length = headers.get(streaming ? 'x-amz-decoded-content-length' : 'content-length')
	// srvx exposes a stream even on HTTP/1 bodyless POST and DELETE requests.
	if (length === null) {
		const { runtime } = event.req as Request & { runtime?: { node?: { req: { httpVersionMajor: number } } } }
		if (streaming || headers.has('transfer-encoding') || (runtime?.node?.req.httpVersionMajor !== 1 && event.req.body)) fail(411, 'MissingContentLength')
	}
	const size = Number(length)
	if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(size))) fail(400, 'InvalidArgument', 'Invalid content length')

	const checksums: Record<string, string> = {}
	const required = new Set<Algorithm | 'md5'>()
	if (signed) required.add('sha256')
	if (headers.has('content-md5')) required.add('md5')
	// CompleteMultipartUpload checksum headers describe the assembled object, not the XML.
	const completing = event.req.method === 'POST' && query.has('uploadId')
	if (!completing) {
		for (const name of headers.keys()) {
			if (!name.startsWith(checksumPrefix) || name === 'x-amz-checksum-mode' || name === 'x-amz-checksum-algorithm' || name === 'x-amz-checksum-type') continue
			required.add(algorithm(name.slice(checksumPrefix.length)))
		}
		const sdk = headers.get('x-amz-sdk-checksum-algorithm')
		if (sdk !== null) {
			const header = checksumPrefix + algorithm(sdk.toLowerCase())
			if (!headers.has(header) && trailer !== header) fail(400, 'InvalidRequest', 'Missing SDK checksum')
		}
	}
	if (trailer) {
		required.add(algorithm(trailer.slice(checksumPrefix.length)))
		if (headers.has(trailer)) fail(400, 'InvalidRequest')
	}

	function verify(name: Algorithm | 'md5', digest: Buffer, trailing: string | null) {
		if (name === 'sha256' && signed && digest.toString('hex') !== payloadHash) fail(400, 'XAmzContentSHA256Mismatch')
		const header = name === 'md5' ? 'content-md5' : checksumPrefix + name
		const expected = header === trailer ? trailing : name === 'md5' || !completing ? headers.get(header) : null
		if (expected === null) return
		if (digest.toString('base64') !== expected) fail(400, 'BadDigest')
		if (name !== 'md5') checksums[header] = expected
	}

	if (!size && !streaming) {
		for (const name of required) {
			// Empty CRCs are zero; no async digest or body read on bodyless requests.
			const digest = name.startsWith('crc') ? Buffer.alloc(name === 'crc64nvme' ? 8 : 4) : createHash(name).digest()
			verify(name, digest, null)
		}
		return { size, signal, body: null, checksums }
	}

	const source = event.req.body
	if (!source) fail(400, 'IncompleteBody')
	let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
	let chunks: AsyncGenerator<Uint8Array, string | null>
	const hashes = Array.from(required, name => ({ name, hash: name === 'md5' ? createHash('md5') : algorithms[name]() }))
	const cancel = () => {
		signal.removeEventListener('abort', cancel)
		void (reader ?? source).cancel().catch(() => {})
		reader?.releaseLock()
	}
	const body = new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				if (!reader) {
					if (signal.aborted) fail(400, 'IncompleteBody')
					reader = source.getReader()
					chunks = decoded(reader, size, trailer)
					signal.addEventListener('abort', cancel, { once: true })
				}
				const part = await chunks.next()
				if (signal.aborted) fail(400, 'IncompleteBody')
				if (!part.done) {
					for (const { hash } of hashes) hash.update(part.value)
					controller.enqueue(part.value)
					return
				}
				for (const { name, hash } of hashes) {
					const data = await hash.digest()
					verify(name, Buffer.from(data.buffer, data.byteOffset, data.byteLength), part.value)
				}
				signal.removeEventListener('abort', cancel)
				reader.releaseLock()
				controller.close()
			} catch (error) {
				cancel()
				throw error
			}
		},
		cancel,
	}, { highWaterMark: 0 })
	return { size, signal, body, checksums }
}
