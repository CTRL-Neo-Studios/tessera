import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import type { Transaction } from './allocations'
import { boundParent, type Parent } from './namespace'

const { storageCleanup: job, objectRevision: revision, bucket, object, upload } = schema
const now = sql`clock_timestamp()`
const retention = sql`interval '7 days'`

export async function retire(tx: Transaction, bucketId: string, ids: string[]) {
	const rows = await tx.update(revision).set({ retiredAt: now }).where(inArray(revision.id, ids)).returning({ size: revision.size })
	await tx.insert(job).values(ids.map(id => ({ id, bucketId, initiating: false, runAfter: sql`${now} + ${retention}` })))
	return rows.reduce((total, row) => total + row.size, 0)
}

// Always lock the bucket first. Only the transaction that removes an upload releases its charge.
export async function release(tx: Transaction, id: string, expiredOnly = false) {
	const [row] = await tx.delete(upload).where(and(eq(upload.id, id), expiredOnly ? lte(upload.expiresAt, now) : undefined)).returning()
	if (!row) return false
	if (row.reservedBytes) {
		await tx.update(bucket).set({ reservedBytes: sql`${bucket.reservedBytes} - ${row.reservedBytes}` }).where(eq(bucket.id, row.bucketId))
	}
	const { bucketId, upstreamId, initiating } = row
	await tx.insert(job).values({ id, bucketId, upstreamId, initiating, runAfter: now })
	return true
}

export function discard(bucketId: string, id: string, expiredOnly = false) {
	return db.transaction(async (tx) => {
		await tx.select({ id: bucket.id }).from(bucket).where(eq(bucket.id, bucketId)).for('update')
		return release(tx, id, expiredOnly)
	})
}

async function claim() {
	return db.transaction(async (tx) => {
		const [due] = await tx.select({ id: job.id }).from(job)
			.leftJoin(revision, eq(job.id, revision.id)).leftJoin(object, eq(job.id, object.revisionId)).leftJoin(upload, eq(job.id, upload.id))
			.where(and(lte(job.runAfter, now), isNull(object.revisionId), isNull(upload.id),
				or(isNull(revision.id), lte(revision.retiredAt, sql`${now} - ${retention}`))))
			.orderBy(job.runAfter).limit(1).for('update', { of: job, skipLocked: true })
		if (!due) return
		const [claimed] = await tx.update(job).set({ attempts: sql`${job.attempts} + 1`, runAfter: sql`${now} + interval '10 minutes'` })
			.where(eq(job.id, due.id)).returning()
		return claimed
	})
}

async function reclaim(parent: Parent, item: typeof job.$inferSelect) {
	const path = parent.path(item.bucketId, item.id)
	// A crash can occur between CreateMultipartUpload and persisting the provider ID.
	const ids = item.initiating ? await parent.driver.listUploadIds(path) : item.upstreamId ? [item.upstreamId] : []
	for (const id of ids) {
		const pending = await parent.blob.resumeMultipartUpload(path, id)
		await pending.abort()
	}
	await parent.blob.del(path)
}

export async function cleanup(config: Parameters<typeof boundParent>[0]) {
	const results = { expired: 0, cleaned: 0, failed: 0 }
	const stale = await db.select({ id: upload.id, bucketId: upload.bucketId }).from(upload)
		.where(lte(upload.expiresAt, now)).orderBy(upload.expiresAt).limit(100)
	for (const row of stale) {
		if (await discard(row.bucketId, row.id, true)) results.expired++
	}
	const parent = await boundParent(config)
	for (let i = 0; i < 100; i++) {
		const item = await claim()
		if (!item) break
		try {
			await reclaim(parent, item)
		} catch {
			// Provider errors may contain credentials. Leave the claim to expire for retry.
			results.failed++
			continue
		}
		await db.transaction(async (tx) => {
			await tx.delete(revision).where(eq(revision.id, item.id))
			await tx.delete(job).where(eq(job.id, item.id))
		})
		results.cleaned++
	}
	return results
}
