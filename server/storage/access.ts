import { and, eq } from 'drizzle-orm'
import type { NuxtRequestEvent, RequestEvent } from 'nuxt/server'
import { schema } from 'hub:db'
import { z } from 'zod'
import { suspended, type Transaction } from './allocations'
import { auditActor } from './audit'
import { reject } from './console'

export const keySchema = z.string().min(1).refine(key => !key.includes('\0') && Buffer.byteLength(key) <= 1024 && Buffer.from(key).toString() === key)
export const attributes = z.strictObject({
	key: keySchema,
	contentType: z.string().regex(/^[\x20-\x7e]{1,255}$/).default('application/octet-stream'),
	metadata: z.record(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,127}$/), z.string().regex(/^[\x20-\x7e]*$/))
		.refine(value => Buffer.byteLength(JSON.stringify(value)) <= 2048).default({}),
})

export function query(event: RequestEvent): Record<string, string> {
	// Nitro normalizes encoded plus signs; decode the original request target exactly once.
	const target = (event as NuxtRequestEvent).req.runtime?.node?.req.url ?? event.req.url
	const result: Record<string, string> = Object.create(null)
	const start = target.indexOf('?')
	if (start < 0) return result
	const raw = target.slice(start + 1)
	try {
		decodeURIComponent(raw)
	} catch {
		reject(400, 'Malformed query encoding')
	}
	for (const [key, value] of new URLSearchParams(raw)) {
		if (key in result) reject(400, 'Duplicate query parameter')
		result[key] = value
	}
	return result
}

const { bucket, user, bucketMember: member } = schema

export async function authorize(tx: Transaction, bucketId: string, actorId: string, access: 'read' | 'write' | 'delete', lock = false) {
	// Membership edits also lock the bucket. Read the grants after acquiring it, not in the waiting query's snapshot.
	const buckets = tx.select().from(bucket).where(eq(bucket.id, bucketId))
	const actors = tx.select({ id: lock ? auditActor(user.id) : user.id, suspended, verified: user.emailVerified, role: member.role }).from(user)
		.leftJoin(member, and(eq(member.bucketId, bucketId), eq(member.userId, user.id))).where(eq(user.id, actorId))
	// Unlocked reads don't depend on each other, so both queries are pipelined.
	const [[current], [actor]] = lock
		? [await buckets.for('update'), await actors.for('share', { of: user })]
		: await Promise.all([buckets, actors])
	if (!current) reject(404, 'Bucket not found')
	if (!actor?.verified || actor.suspended) reject(403, 'An active verified account is required')
	if (current.ownerId === actorId) return current
	if (!actor.role) reject(404, 'Bucket not found')
	if (access === 'read' || actor.role === 'manager' || (access === 'write' && actor.role === 'contributor')) return current
	reject(403, 'Insufficient bucket access')
}
