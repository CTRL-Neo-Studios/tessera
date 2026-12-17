import { createHash } from 'node:crypto'
import { and, eq, gt, sql } from 'drizzle-orm'
import { getRequestHeader, type RequestEvent } from 'nuxt/server'
import { db, schema } from 'hub:db'
import { z } from 'zod'
import { S3Error } from '../s3/error'
import { consoleSession, bucketId, reject } from './console'
import { provider, type Parent } from './namespace'
import { attempt, begin, idle, lease, publish, type Attributes, type Scope, type Upload } from './objects'

const block = 8 * 1024 * 1024
const { upload } = schema
export type Payload = { size: number, body: ReadableStream<Uint8Array> | null, signal: AbortSignal, checksums?: Record<string, string> }

export async function binaryRequest(event: RequestEvent) {
	const { user } = await consoleSession(event, 'application/octet-stream')
	const length = getRequestHeader(event, 'content-length')
	const declared = getRequestHeader(event, 'x-tessera-size') ?? length
	if (!declared) reject(411, 'Specify Content-Length or X-Tessera-Size')
	if (!/^\d+$/.test(declared) || !Number.isSafeInteger(Number(declared)) || (length && Number(length) !== Number(declared))) {
		reject(400, 'Invalid object length')
	}
	return {
		scope: { bucketId: bucketId(event), actorId: user.id },
		payload: { size: Number(declared), body: event.req.body, signal: event.req.signal },
	}
}

// Backpressure: consume at most one provider part before waiting for its acknowledgement.
export async function* blocks({ body, size, signal }: Payload, limit: number) {
	const reader = body?.getReader()
	const deadline = AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)])
	const cancel = () => { void reader?.cancel().catch(() => {}) }
	deadline.addEventListener('abort', cancel, { once: true })
	let remaining = size
	let buffer = new Uint8Array(Math.min(remaining, limit))
	let offset = 0
	let done = false
	try {
		while (reader && !deadline.aborted) {
			const next = await reader.read().catch((error) => {
				if (error instanceof S3Error) throw error
				reject(400, 'Upload interrupted')
			})
			if (next.done) break
			const chunk = next.value
			if (chunk.byteLength > remaining) reject(400, 'Upload exceeds declared length')
			let cursor = 0
			while (cursor < chunk.byteLength) {
				const length = Math.min(chunk.byteLength - cursor, buffer.length - offset)
				buffer.set(chunk.subarray(cursor, cursor + length), offset)
				offset += length
				cursor += length
				remaining -= length
				if (offset === buffer.length && remaining) {
					yield buffer
					buffer = new Uint8Array(Math.min(remaining, limit))
					offset = 0
				}
			}
		}
		if (deadline.aborted || remaining) reject(400, 'Upload interrupted or shorter than declared')
		done = true
		yield buffer
	} finally {
		deadline.removeEventListener('abort', cancel)
		if (!done) cancel()
		reader?.releaseLock()
	}
}

async function initiate(parent: Parent, row: Upload, resumable: boolean) {
	const remote = await provider(() => parent.blob.createMultipartUpload(parent.path(row.bucketId, row.id), { contentType: row.contentType }))
	const [saved] = await db.update(upload).set({
		upstreamId: remote.uploadId, initiating: false, busy: !resumable, expiresAt: resumable ? idle : lease,
	}).where(and(eq(upload.id, row.id), gt(upload.expiresAt, sql`clock_timestamp()`))).returning({ id: upload.id })
	if (!saved) reject(409, 'Upload expired')
	return remote
}

export async function startUpload(parent: Parent, scope: Scope, fields: Attributes, ifNoneMatch?: string, signal?: AbortSignal) {
	const row = await begin(scope, fields, 0, true, ifNoneMatch)
	return attempt(row, async () => {
		await initiate(parent, row, true)
		if (signal?.aborted) reject(400, 'Upload interrupted')
		return { id: row.id }
	})
}

export async function putObject(parent: Parent, scope: Scope, fields: Attributes, payload: Payload, ifNoneMatch?: string) {
	if (payload.size > block * 10_000) reject(413, 'Use a multipart upload for this object')
	const row = await begin(scope, fields, payload.size, payload.size > block, ifNoneMatch)
	return attempt(row, async () => {
		const sha = createHash('sha256')
		const remote = row.initiating ? await initiate(parent, row, false) : null
		const parts: { partNumber: number, etag: string }[] = []
		let etag: string | undefined
		for await (const chunk of blocks(payload, block)) {
			sha.update(chunk)
			if (remote) {
				parts.push(await provider(() => remote.uploadPart(parts.length + 1, chunk)))
			} else {
				const result = await provider(() => parent.blob.put(parent.path(row.bucketId, row.id), chunk, {
					access: 'private', contentType: fields.contentType,
				}))
				etag = result.httpEtag
			}
		}
		if (remote) etag = (await provider(() => remote.complete(parts))).httpEtag
		if (payload.signal.aborted) reject(400, 'Upload interrupted')
		return publish(parent, row, etag, sha.digest('hex'))
	})
}

export const partNumber = z.int().min(1).max(10_000)
