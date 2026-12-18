import { and, eq, inArray, ne, not, sql } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { authorize } from '../../../storage/access'
import { suspended, type Transaction } from '../../../storage/allocations'
import { allocate, consoleSession, input, reject } from '../../../storage/console'

const { bucket, bucketMember: member, user } = schema
const search = z.strictObject({
	prefix: z.string().trim().min(2).max(254).regex(/^[^\0]+$/).toLowerCase(),
	bucketId: z.uuid().optional(),
})

function visibleMembers(tx: Transaction, actor: string) {
	// Only shared members appear in the membership list, not the bucket owner.
	const managed = tx.select({ id: bucket.id }).from(bucket).where(eq(bucket.ownerId, actor))
		.unionAll(tx.select({ id: member.bucketId }).from(member).where(and(eq(member.userId, actor), eq(member.role, 'manager'))))
	return inArray(user.id, tx.select({ id: member.userId }).from(member).where(inArray(member.bucketId, managed)))
}

export default defineEventHandler(async (event) => {
	const session = await consoleSession(event)
	const { prefix, bucketId } = await input(event, search)
	const directory = await checkAccess(event, allocate, session) === 'granted'
	if (!bucketId && !directory) reject(403, 'Insufficient directory access')
	const actor = session.user.id
	return db.transaction(async (tx) => {
		const current = bucketId ? await authorize(tx, bucketId, actor, 'delete') : null
		const rows = await tx.select({ email: user.email }).from(user).where(and(
			sql`starts_with(${user.email}, ${prefix})`, eq(user.emailVerified, true), not(suspended), ne(user.id, actor),
			current ? ne(user.id, current.ownerId) : undefined,
			directory ? undefined : visibleMembers(tx, actor),
		)).orderBy(user.email).limit(8)
		return rows.map(row => row.email)
	}, { isolationLevel: 'repeatable read', accessMode: 'read only' })
})
