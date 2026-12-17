import { createHash } from 'node:crypto'
import { and, eq, gt, isNotNull, sql } from 'drizzle-orm'
import { getRouterParam, type RequestEvent } from 'nuxt/server'
import { db, schema } from 'hub:db'
import { z } from 'zod'
import type { Transaction } from './allocations'
import { release } from './cleanup'
import { reject } from './console'
import { provider, type Parent } from './namespace'
import { activeUpload, attempt, authorizeScope, idle, lease, publish, quotedEtag, reserve, type Scope, type Upload } from './objects'
import { blocks, partNumber, type Payload } from './writes'

const { bucket, upload, uploadPart: part } = schema
const maxPart = 16 * 1024 * 1024
export const manifest = z.strictObject({
	parts: z.array(z.strictObject({ partNumber, etag: z.string().min(1).max(258) })).min(1).max(10_000),
})

export function uploadId(event: RequestEvent) {
	const id = z.uuid().safeParse(getRouterParam(event, 'uploadId'))
	if (!id.success) reject(400, 'Invalid upload ID')
	return id.data
}

async function openUpload(tx: Transaction, scope: Scope, id: string) {
	const row = await activeUpload(tx, scope, id)
	if (row.busy || !row.upstreamId) reject(409, 'Upload is busy')
	return row
}

export function listParts(scope: Scope, id: string) {
	return db.transaction(async (tx) => {
		await authorizeScope(tx, scope, 'write')
		await openUpload(tx, scope, id)
		return tx.select({ partNumber: part.partNumber, size: part.size, etag: part.etag, checksums: part.checksums }).from(part)
			.where(and(eq(part.uploadId, id), isNotNull(part.etag))).orderBy(part.partNumber)
	}, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}

async function resize(tx: Transaction, target: typeof bucket.$inferSelect, row: Upload, size: number) {
	const reservedBytes = Math.max(0, size - row.baseSize)
	await reserve(tx, target, reservedBytes - row.reservedBytes)
	await tx.update(upload).set({ size, reservedBytes, expiresAt: idle }).where(eq(upload.id, row.id))
}

export async function putPart(parent: Parent, scope: Scope, id: string, number: number, payload: Payload) {
	if (payload.size > maxPart) reject(413, 'Parts may not exceed 16 MiB')
	const slot = and(eq(part.uploadId, id), eq(part.partNumber, number))
	const { upstreamId, pendingUntil } = await db.transaction(async (tx) => {
		const target = await authorizeScope(tx, scope, 'write', true)
		const row = await openUpload(tx, scope, id)
		const [previous] = await tx.select({ size: part.size, busy: sql<boolean>`${part.pendingUntil} > clock_timestamp()` }).from(part).where(slot)
		if (previous?.busy) reject(409, 'Part is being replaced')
		await resize(tx, target, row, row.size - (previous?.size ?? 0) + payload.size)
		// Only this slot is busy. A replacement cannot publish the previous ETag after a failed PUT.
		const fields = { size: payload.size, pendingUntil: sql`date_trunc('milliseconds', ${lease})`, etag: null, checksum: null }
		const [claim] = await tx.insert(part).values({ uploadId: id, partNumber: number, ...fields })
			.onConflictDoUpdate({ target: [part.uploadId, part.partNumber], set: fields }).returning({ until: part.pendingUntil })
		return { upstreamId: row.upstreamId!, pendingUntil: claim!.until! }
	})
	const claimed = and(slot, eq(part.pendingUntil, pendingUntil))
	try {
		for await (const chunk of blocks(payload, maxPart)) {
			const checksum = createHash('sha256').update(chunk).digest('hex')
			const result = await provider(async () => {
				const remote = await parent.blob.resumeMultipartUpload(parent.path(scope.bucketId, id), upstreamId)
				return remote.uploadPart(number, chunk)
			})
			const etag = quotedEtag(result.etag)
			if (payload.signal.aborted) reject(400, 'Upload interrupted')
			await db.transaction(async (tx) => {
				await authorizeScope(tx, scope, 'write', true)
				await openUpload(tx, scope, id)
				const [saved] = await tx.update(part).set({ pendingUntil: null, etag, checksum, checksums: payload.checksums ?? {} })
					.where(and(claimed, gt(part.pendingUntil, sql`clock_timestamp()`))).returning({ number: part.partNumber })
				if (!saved) reject(409, 'Part reservation expired')
			})
			return { partNumber: number, size: payload.size, etag }
		}
	} catch (error) {
		await db.transaction(async (tx) => {
			const [target] = await tx.select().from(bucket).where(eq(bucket.id, scope.bucketId)).for('update')
			const [removed] = await tx.delete(part).where(claimed).returning({ size: part.size })
			if (!removed) return
			const [row] = await tx.select().from(upload).where(eq(upload.id, id))
			await resize(tx, target!, row!, row!.size - removed.size)
		})
		throw error
	}
}

type Part = z.infer<typeof manifest>['parts'][number] & { checksums?: Record<string, string> }

export async function completeUpload(parent: Parent, scope: Scope, id: string, parts: Part[],
	verify?: (saved: (typeof part.$inferSelect)[]) => Promise<void>) {
	const { row, checksum, partSizes } = await db.transaction(async (tx) => {
		await authorizeScope(tx, scope, 'write', true)
		const row = await openUpload(tx, scope, id)
		const saved = await tx.select().from(part).where(eq(part.uploadId, id)).orderBy(part.partNumber)
		if (saved.length !== parts.length) reject(400, 'Include all uploaded parts')
		const hash = createHash('sha256')
		for (const [index, p] of saved.entries()) {
			if (!p.checksum || p.etag !== parts[index]!.etag || p.partNumber !== parts[index]!.partNumber) reject(400, 'Parts are incomplete, changed or out of order')
			for (const [header, value] of Object.entries(parts[index]!.checksums ?? {})) {
				if (p.checksums[header] !== value) reject(400, 'Part checksum mismatch')
			}
			if (index < saved.length - 1 && p.size < 5 * 1024 * 1024) reject(400, 'Non-final parts must be at least 5 MiB')
			hash.update(Buffer.from(p.checksum, 'hex'))
		}
		if (verify) await verify(saved)
		await tx.update(upload).set({ busy: true, expiresAt: lease }).where(eq(upload.id, id))
		return { row, checksum: `${hash.digest('hex')}-${saved.length}`, partSizes: saved.map(p => p.size) }
	})
	return attempt(row, async () => {
		const result = await provider(async () => {
			const remote = await parent.blob.resumeMultipartUpload(parent.path(scope.bucketId, id), row.upstreamId!)
			return remote.complete(parts)
		})
		return publish(parent, row, result.httpEtag, checksum, partSizes)
	})
}

export function abortUpload(scope: Scope, id: string) {
	return db.transaction(async (tx) => {
		await authorizeScope(tx, scope, 'write', true)
		await openUpload(tx, scope, id)
		const [active] = await tx.select({ number: part.partNumber }).from(part)
			.where(and(eq(part.uploadId, id), gt(part.pendingUntil, sql`clock_timestamp()`))).limit(1)
		if (active) reject(409, 'Wait for active part transfers to finish')
		await release(tx, id)
		return { id }
	})
}
