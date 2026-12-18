import { and, count, eq, ne, sql } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { auditActor } from './audit'
import { isOperator, reject } from './console'

const { storageInstance: instance, storageAllocation: allocation, bucket, user, isometryUserPermission: grant } = schema
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Allocation = typeof allocation.$inferInsert

export const suspended = sql<boolean>`(${user.banned} is true and (${user.banExpires} is null or ${user.banExpires} > (now() at time zone 'UTC')))`

// Serialize infrequent provisioning changes, not object transfers. Read totals only after the lock.
export function provision<T>(actorId: string, change: (tx: Transaction, capacity: number) => Promise<T>) {
	return db.transaction(async (tx) => {
		const [settings] = await tx.select().from(instance).for('update')
		if (!settings) reject(503, 'Storage is not initialized')
		const [actor] = await tx.select({ id: auditActor(user.id), suspended, verified: user.emailVerified })
			.from(user).where(eq(user.id, actorId)).for('share')
		if (!actor?.verified || actor.suspended) reject(403, 'An active verified account is required')
		return change(tx, settings.capacityBytes)
	})
}

// Operators inherit both capabilities from config. Pin everyone else's direct grant through commit.
export async function lockGrant(tx: Transaction, id: string, permission: 'buckets.create' | 'allocations.manage') {
	if (isOperator(id)) return
	const [row] = await tx.select().from(grant).where(and(eq(grant.userId, id), eq(grant.permission, permission))).for('share')
	if (!row) reject(403, 'The required storage permission is missing')
}

const limits = {
	budgetBytes: sql<number>`coalesce(${allocation.budgetBytes}, 0)`.mapWith(Number),
	bucketLimit: sql<number>`coalesce(${allocation.bucketLimit}, 0)`.mapWith(Number),
}
const usage = {
	allocatedBytes: sql<number>`coalesce(sum(${bucket.quotaBytes}), 0)`.mapWith(Number),
	bucketCount: count(bucket.id),
}

export async function memberAllocation(tx: Transaction, id: string) {
	const [row] = await tx.select({ ...limits, ...usage }).from(user)
		.leftJoin(allocation, eq(allocation.userId, user.id))
		.leftJoin(bucket, eq(bucket.ownerId, user.id))
		.where(eq(user.id, id)).groupBy(user.id, allocation.userId)
	if (!row) reject(404, 'Member not found')
	return row
}

export async function requireRoom(tx: Transaction, id: string, bytes: number, slots: number) {
	const current = await memberAllocation(tx, id)
	if (slots > current.bucketLimit - current.bucketCount) reject(409, 'No bucket slots available')
	if (bytes > current.budgetBytes - current.allocatedBytes) reject(409, 'Not enough unallocated storage')
}

export async function overview(operator: boolean) {
	return db.transaction(async (tx) => {
		const [settings] = await tx.select().from(instance)
		if (!settings) reject(503, 'Storage is not initialized')
		const rows = await tx.select({
			userId: user.id, email: user.email, suspended, ...limits, ...usage,
			canCreate: sql<boolean>`exists(select 1 from ${grant} where ${grant.userId} = ${user.id} and ${grant.permission} = 'buckets.create')`,
			canAllocate: sql<boolean>`exists(select 1 from ${grant} where ${grant.userId} = ${user.id} and ${grant.permission} = 'allocations.manage')`,
		}).from(user).leftJoin(allocation, eq(allocation.userId, user.id))
			.leftJoin(bucket, eq(bucket.ownerId, user.id)).groupBy(user.id, allocation.userId).orderBy(user.email)
		const recovery = operator ? await tx.select({
			id: bucket.id, name: bucket.name, quotaBytes: bucket.quotaBytes, ownerId: bucket.ownerId,
		}).from(bucket).innerJoin(user, eq(user.id, bucket.ownerId)).where(suspended).orderBy(bucket.name) : []
		let allocatedBytes = 0
		const members = rows.map((member) => {
			allocatedBytes += member.budgetBytes
			const inherited = isOperator(member.userId)
			return {
				...member,
				operator: operator && inherited,
				canCreate: inherited || member.canCreate,
				canAllocate: inherited || member.canAllocate,
			}
		})
		return { operator, capacityBytes: settings.capacityBytes, allocatedBytes, members, recovery }
	}, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}

async function checkCapacity(tx: Transaction, available: number, except?: string) {
	const [row] = await tx.select({ total: sql<number>`coalesce(sum(${allocation.budgetBytes}), 0)`.mapWith(Number) })
		.from(allocation).where(except ? ne(allocation.userId, except) : undefined)
	if (row!.total > available) reject(409, 'Member budgets exceed distributable capacity')
}

export async function setCapacity(tx: Transaction, capacityBytes: number) {
	await checkCapacity(tx, capacityBytes)
	await tx.update(instance).set({ capacityBytes }).where(eq(instance.id, 1))
}

export async function saveAllocation(tx: Transaction, values: Allocation) {
	await tx.insert(allocation).values(values).onConflictDoUpdate({ target: allocation.userId, set: values })
}

export async function setAllocation(tx: Transaction, capacity: number, values: Allocation) {
	const [member] = await tx.select({ id: user.id }).from(user).where(eq(user.id, values.userId)).for('share')
	if (!member) reject(404, 'Member not found')
	const current = await memberAllocation(tx, values.userId)
	if (values.budgetBytes < current.allocatedBytes || values.bucketLimit < current.bucketCount) {
		reject(409, 'The allocation must cover all owned buckets and their quotas')
	}
	await checkCapacity(tx, capacity - values.budgetBytes, values.userId)
	await saveAllocation(tx, values)
}
