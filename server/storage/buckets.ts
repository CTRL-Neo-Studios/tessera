import { and, eq, getTableColumns, isNotNull, or, sql } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { z } from 'zod'
import { lockGrant, memberAllocation, requireRoom, saveAllocation, suspended, type Transaction } from './allocations'
import { bytes, reject } from './console'

const { bucket, bucketMember: member, user, storageAllocation: allocation, accessKey } = schema
type Role = typeof member.$inferSelect.role

export const bucketFields = z.strictObject({
	name: z.string().min(3).max(63).regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/)
		.refine(name => !name.includes('..') && !/^\d+\.\d+\.\d+\.\d+$/.test(name)
			&& !/^(xn--|sthree-|amzn-s3-demo-)|(-s3alias|--ol-s3|\.mrap|--x-s3|--table-s3)$/.test(name)),
	quotaBytes: bytes.positive(),
})

function membership(id: string) {
	return and(eq(member.bucketId, bucket.id), eq(member.userId, id))
}

// Two independent reads in parallel; a transaction would add three round trips to every page load.
export async function listBuckets(userId: string) {
	const [buckets, allocation] = await Promise.all([
		db.select({
			...getTableColumns(bucket),
			role: sql<Role | 'owner'>`case when ${bucket.ownerId} = ${userId} then 'owner' else ${member.role} end`,
			invalidKeyCount: sql<number>`(select count(*)::int from ${accessKey}
				where ${accessKey.bucketId} = ${bucket.id}
				and (${bucket.ownerId} = ${userId} or ${member.role} = 'manager' or ${accessKey.actorId} = ${userId})
				and ${accessKey.reason} is distinct from 'Rotated'
				and (${accessKey.revokedAt} is not null or ${accessKey.expiresAt} <= now()))`,
		}).from(bucket).leftJoin(member, membership(userId))
			.where(or(eq(bucket.ownerId, userId), isNotNull(member.userId))).orderBy(bucket.name),
		memberAllocation(db, userId),
	])
	return { userId, allocation, buckets }
}

export async function addBucket(tx: Transaction, ownerId: string, values: z.infer<typeof bucketFields>) {
	await lockGrant(tx, ownerId, 'buckets.create')
	await requireRoom(tx, ownerId, values.quotaBytes, 1)
	const [created] = await tx.insert(bucket).values({ ownerId, ...values }).onConflictDoNothing().returning({ id: bucket.id })
	if (!created) reject(409, 'Bucket name already in use')
	return created
}

async function managedBucket(tx: Transaction, id: string, actor: string, access: 'owner' | 'manager', lock = true) {
	const query = tx.select({ bucket, role: member.role }).from(bucket).leftJoin(member, membership(actor)).where(eq(bucket.id, id))
	const [row] = await (lock ? query.for('update', { of: bucket }) : query)
	if (row?.bucket.ownerId === actor) return row.bucket
	if (!row?.role) reject(404, 'Bucket not found')
	if (access !== 'manager' || row.role !== 'manager') reject(403, 'Insufficient bucket access')
	return row.bucket
}

export async function editBucket(tx: Transaction, id: string, actor: string, values: Partial<z.infer<typeof bucketFields>>) {
	const current = await managedBucket(tx, id, actor, 'owner')
	if (values.quotaBytes !== undefined) {
		if (values.quotaBytes < current.usedBytes + current.reservedBytes) reject(409, 'The quota must cover stored and reserved bytes')
		if (values.quotaBytes > current.quotaBytes) await requireRoom(tx, actor, values.quotaBytes - current.quotaBytes, 0)
	}
	if (values.name && values.name !== current.name) {
		const [taken] = await tx.select({ id: bucket.id }).from(bucket).where(eq(bucket.name, values.name))
		if (taken) reject(409, 'Bucket name already in use')
	}
	await tx.update(bucket).set(values).where(eq(bucket.id, id))
}

export async function deleteBucket(tx: Transaction, id: string, actor: string) {
	const current = await managedBucket(tx, id, actor, 'owner')
	if (current.objectCount || current.usedBytes || current.reservedBytes) reject(409, 'Empty the bucket and finish outstanding uploads first')
	const [active] = await tx.select({ id: schema.upload.id }).from(schema.upload).where(eq(schema.upload.bucketId, id)).limit(1)
	if (active) reject(409, 'Finish or abort outstanding uploads first')
	await tx.delete(bucket).where(eq(bucket.id, id))
}

export function listMembers(id: string, actor: string) {
	return db.transaction(async (tx) => {
		await managedBucket(tx, id, actor, 'manager', false)
		return tx.select({ userId: user.id, email: user.email, role: member.role, suspended })
			.from(member).innerJoin(user, eq(user.id, member.userId)).where(eq(member.bucketId, id)).orderBy(user.email)
	}, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}

async function recipient(tx: Transaction, email: string) {
	const [target] = await tx.select({ id: user.id, verified: user.emailVerified, suspended })
		.from(user).where(eq(user.email, email)).for('share')
	if (!target?.verified || target.suspended) reject(404, 'No active verified member with that email')
	return target.id
}

export async function changeMember(tx: Transaction, id: string, actor: string, change: { email: string, role: Role } | { userId: string }) {
	const current = await managedBucket(tx, id, actor, 'manager')
	const userId = 'userId' in change ? change.userId : await recipient(tx, change.email)
	if (userId === actor || userId === current.ownerId) reject(403, 'Cannot edit yourself or the owner')
	if ('role' in change) {
		await tx.insert(member).values({ bucketId: id, userId, role: change.role })
			.onConflictDoUpdate({ target: [member.bucketId, member.userId], set: { role: change.role } })
	} else {
		const [removed] = await tx.delete(member).where(and(eq(member.bucketId, id), eq(member.userId, userId))).returning()
		if (!removed) reject(404, 'Membership not found')
	}
}

async function recoverBudget(tx: Transaction, id: string, target: string) {
	const [row] = await tx.select({ bucket, suspended }).from(bucket).innerJoin(user, eq(user.id, bucket.ownerId))
		.where(eq(bucket.id, id)).for('update')
	if (!row) reject(404, 'Bucket not found')
	if (!row.suspended) reject(409, 'Only buckets with suspended owners can be recovered')
	const { ownerId, quotaBytes } = row.bucket
	const next = await memberAllocation(tx, target)
	if (next.bucketLimit === 2147483647) reject(409, 'Reduce the recipient bucket limit by one first')
	// Move the exact reserved capacity so recovery works even on a fully allocated instance.
	await tx.update(allocation).set({ budgetBytes: sql`${allocation.budgetBytes} - ${quotaBytes}`, bucketLimit: sql`${allocation.bucketLimit} - 1` })
		.where(eq(allocation.userId, ownerId))
	await saveAllocation(tx, { userId: target, budgetBytes: next.budgetBytes + quotaBytes, bucketLimit: next.bucketLimit + 1 })
}

export async function transfer(tx: Transaction, id: string, actor: string, email: string, recovery: boolean) {
	const current = recovery ? null : await managedBucket(tx, id, actor, 'owner')
	const target = await recipient(tx, email)
	if (target === actor) reject(403, 'Cannot transfer to yourself')
	await lockGrant(tx, target, 'buckets.create')
	if (current) await requireRoom(tx, target, current.quotaBytes, 1)
	else await recoverBudget(tx, id, target)
	// Promote first so deleting the redundant membership doesn't revoke the new owner's keys.
	await tx.update(bucket).set({ ownerId: target }).where(eq(bucket.id, id))
	await tx.delete(member).where(and(eq(member.bucketId, id), eq(member.userId, target)))
}
