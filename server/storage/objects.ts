import { and, eq, gt, inArray, sql, type SQL } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import type { z } from 'zod'
import { authorize, type attributes } from './access'
import type { Transaction } from './allocations'
import { discard, retire } from './cleanup'
import { reject } from './console'
import { checkKey } from './keys'
import { provider, type Parent } from './namespace'
import { checkSelection, matchesSelection, type Selection } from './selection'

const { bucket, object, objectRevision: revision, upload } = schema
export type Upload = typeof upload.$inferSelect
export type Attributes = z.infer<typeof attributes>
export type Scope = { bucketId: string, actorId: string, accessKeyId?: string | null, key?: string }
export const lease = sql`clock_timestamp() + interval '15 minutes'`
export const idle = sql`clock_timestamp() + interval '24 hours'`

// Lock in the same order as key management: bucket, identity, credential.
export async function authorizeScope(tx: Transaction, scope: Scope, access: 'read' | 'write' | 'delete', lock = false) {
	const { bucketId, actorId, accessKeyId } = scope
	if (lock) {
		const target = await authorize(tx, bucketId, actorId, access, lock)
		if (accessKeyId) await checkKey(tx, accessKeyId, bucketId, actorId, lock)
		return target
	}
	const [target] = await Promise.all([authorize(tx, bucketId, actorId, access), accessKeyId && checkKey(tx, accessKeyId, bucketId, actorId, lock)])
	return target
}

function location(bucketId: string, key: string) {
	return and(eq(object.bucketId, bucketId), eq(object.key, key))
}

export async function current(tx: Transaction, bucketId: string, key: string) {
	const [row] = await tx.select({ revision }).from(object).innerJoin(revision, eq(revision.id, object.revisionId))
		.where(location(bucketId, key))
	return row?.revision
}

async function requireIdle(tx: Transaction, bucketId: string, key: string) {
	const [active] = await tx.select({ id: upload.id }).from(upload).where(and(eq(upload.bucketId, bucketId), eq(upload.key, key)))
	if (active) reject(409, 'Another write is in progress for this key')
}

export async function reserve(tx: Transaction, target: typeof bucket.$inferSelect, delta: number) {
	if (delta > target.quotaBytes - target.usedBytes - target.reservedBytes) reject(409, 'Bucket quota exceeded')
	if (delta) await tx.update(bucket).set({ reservedBytes: target.reservedBytes + delta }).where(eq(bucket.id, target.id))
}

export function begin(scope: Scope, fields: Attributes, size: number, initiating: boolean, ifNoneMatch?: string) {
	if (ifNoneMatch !== undefined && ifNoneMatch !== '*') reject(400, 'Only If-None-Match: * is supported')
	return db.transaction(async (tx) => {
		const target = await authorizeScope(tx, scope, 'write', true)
		await requireIdle(tx, target.id, fields.key)
		const old = await current(tx, target.id, fields.key)
		if (ifNoneMatch && old) reject(412, 'An object already exists at this key')
		const baseSize = old?.size ?? 0
		const reservedBytes = Math.max(0, size - baseSize)
		await reserve(tx, target, reservedBytes)
		const [row] = await tx.insert(upload).values({
			...scope, ...fields, size, baseSize, baseRevisionId: old?.id, reservedBytes, initiating, expiresAt: lease,
		}).returning()
		return row!
	})
}

export async function activeUpload(tx: Transaction, scope: Scope, id: string) {
	const [row] = await tx.select().from(upload).where(and(eq(upload.id, id), eq(upload.bucketId, scope.bucketId),
		eq(upload.actorId, scope.actorId), gt(upload.expiresAt, sql`clock_timestamp()`)))
	if (!row || row.accessKeyId !== (scope.accessKeyId ?? null) || (scope.key !== undefined && row.key !== scope.key)) {
		reject(404, 'Upload not found or expired')
	}
	return row
}

// A lost commit acknowledgement is safe: discard can only claim a still-unpublished upload.
export async function attempt<T>(row: Upload, operation: () => Promise<T>) {
	try {
		return await operation()
	} catch (error) {
		await discard(row.bucketId, row.id)
		throw error
	}
}

export function quotedEtag(value: string | undefined) {
	const tag = value?.trim().replace(/&quot;|&#34;/g, '"').replace(/^"|"$/g, '')
	if (!tag || !/^[\x21\x23-\x7e]{1,256}$/.test(tag)) reject(502, 'Invalid parent ETag')
	return `"${tag}"`
}

export async function publish(parent: Parent, row: Upload, expected: string | undefined, checksum: string,
	partSizes: number[] | null = null, source?: typeof revision.$inferSelect) {
	const { id, bucketId, actorId, key, size, contentType, metadata } = row
	const head = await provider(() => parent.driver.head(parent.path(bucketId, id)))
	const etag = quotedEtag(expected)
	if (!head || head.size !== size || etag !== quotedEtag(head.httpEtag)) reject(502, 'Parent object verification failed')
	return db.transaction(async (tx) => {
		// Lock both sides in UUID order so opposite copies cannot deadlock.
		if (source && source.bucketId < bucketId) await authorize(tx, source.bucketId, actorId, 'read', true)
		const target = await authorizeScope(tx, row, 'write', true)
		if (source && source.bucketId > bucketId) await authorize(tx, source.bucketId, actorId, 'read', true)
		if (source && (await current(tx, source.bucketId, source.key))?.id !== source.id) reject(409, 'Copy source changed')
		const pending = await activeUpload(tx, row, id)
		const previous = await current(tx, bucketId, key)
		if ((previous?.id ?? null) !== pending.baseRevisionId) reject(409, 'Object changed during upload')
		const [saved] = await tx.insert(revision).values({ id, bucketId, key, size, etag, checksum, partSizes, contentType, metadata })
			.returning({ createdAt: revision.createdAt })
		await tx.insert(object).values({ bucketId, key, revisionId: id }).onConflictDoUpdate({
			target: [object.bucketId, object.key], set: { revisionId: id },
		})
		await tx.update(bucket).set({
			usedBytes: target.usedBytes - pending.baseSize + size,
			reservedBytes: target.reservedBytes - pending.reservedBytes,
			objectCount: target.objectCount + (previous ? 0 : 1),
		}).where(eq(bucket.id, bucketId))
		if (previous) await retire(tx, bucketId, [previous.id])
		await tx.delete(upload).where(eq(upload.id, id))
		return { key, size, etag, checksum, createdAt: saved!.createdAt }
	})
}

export async function copyObject(parent: Parent, scope: Scope, sourceBucketId: string, sourceKey: string, key: string) {
	const source = await db.transaction(async (tx) => {
		await authorizeScope(tx, { ...scope, bucketId: sourceBucketId }, 'read')
		return current(tx, sourceBucketId, sourceKey)
	}, { isolationLevel: 'repeatable read', accessMode: 'read only' })
	if (!source) reject(404, 'Copy source not found')
	const row = await begin(scope, { key, metadata: source.metadata, contentType: source.contentType }, source.size, false)
	return attempt(row, async () => {
		const etag = await provider(() => parent.driver.copy(parent.path(source.bucketId, source.id), parent.path(row.bucketId, row.id)))
		return publish(parent, row, etag, source.checksum, source.partSizes, source)
	})
}

async function removeMatching(tx: Transaction, bucketId: string, match: SQL) {
	const removed = await tx.delete(object).where(and(eq(object.bucketId, bucketId), match)).returning({ id: object.revisionId })
	if (!removed.length) return 0
	const freed = await retire(tx, bucketId, removed.map(row => row.id))
	await tx.update(bucket).set({
		usedBytes: sql`${bucket.usedBytes} - ${freed}`,
		objectCount: sql`${bucket.objectCount} - ${removed.length}`,
	}).where(eq(bucket.id, bucketId))
	return removed.length
}

export function deleteSelection(scope: Scope, selection: Selection) {
	const { bucketId } = scope
	return db.transaction(async (tx) => {
		await authorizeScope(tx, scope, 'delete', true)
		const [pending] = await tx.select({ id: upload.id }).from(upload)
			.where(and(eq(upload.bucketId, bucketId), matchesSelection(upload.key, selection))).limit(1)
		if (pending) reject(409, 'An upload is in progress. Nothing was deleted. Wait for it to finish before deleting.')
		if (selection.files.length) {
			const current = await tx.select({ key: object.key, etag: revision.etag }).from(object)
				.innerJoin(revision, eq(object.revisionId, revision.id))
				.where(and(eq(object.bucketId, bucketId), inArray(object.key, selection.files.map(file => file.key))))
			checkSelection(selection.files, current)
		}

		// Bound cleanup inserts without releasing the bucket lock between batches.
		const batch = tx.select({ key: object.key }).from(object)
			.where(and(eq(object.bucketId, bucketId), matchesSelection(object.key, selection))).limit(1000)
		let deleted = 0
		for (;;) {
			const count = await removeMatching(tx, bucketId, inArray(object.key, batch))
			deleted += count
			if (count < 1000) return { deleted }
		}
	})
}

export function deleteObjects(scope: Scope, keys: string[], ifMatch?: string) {
	const { bucketId } = scope
	return db.transaction(async (tx) => {
		await authorizeScope(tx, scope, 'delete', true)
		if (ifMatch !== undefined && (keys.length !== 1 || (await current(tx, bucketId, keys[0]!))?.etag !== ifMatch)) {
			reject(412, 'File changed or removed. Refresh before deleting.')
		}
		const pending = await tx.select({ key: upload.key }).from(upload).where(and(eq(upload.bucketId, bucketId), inArray(upload.key, keys)))
		const busy = new Set(pending.map(row => row.key))
		const idleKeys = busy.size ? keys.filter(key => !busy.has(key)) : keys
		if (idleKeys.length) await removeMatching(tx, bucketId, inArray(object.key, idleKeys))
		return busy
	})
}

export async function deleteObject(scope: Scope, key: string, ifMatch?: string) {
	if ((await deleteObjects(scope, [key], ifMatch)).size) reject(409, 'Another write is in progress for this key')
}
