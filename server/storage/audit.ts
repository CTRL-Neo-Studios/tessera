import { count, desc, eq, lte, sql } from 'drizzle-orm'
import { db, schema } from 'hub:db'

const { storageAudit: audit, storageCleanup: job, upload } = schema

// Project this in the existing identity check. The setting ends with the transaction, not the pooled connection.
export function auditActor(id: string | typeof schema.user.id) {
	return sql<string>`set_config('tessera.actor_id', ${id}, true)`
}

export async function storageStatus(scheduled: boolean) {
	async function maintenance(action: string, minutes: number) {
		// Manual runs should not mask a stopped scheduler. Allow one missed interval.
		const [entry] = await db.select({
			last: audit,
			stale: scheduled ? sql<boolean>`not exists (select from ${audit} where ${audit.action} = ${action}
				and ${audit.actorId} is null and ${audit.at} >= now() - ${minutes * 2} * interval '1 minute')` : sql<boolean>`false`,
		}).from(audit).where(eq(audit.action, action)).orderBy(desc(audit.at), desc(audit.id)).limit(1)
		return { action, last: entry?.last ?? null, stale: entry?.stale ?? scheduled }
	}

	const [[queue], cleanup, reconcile, recent] = await Promise.all([
		db.select({
			expired: db.$count(upload, lte(upload.expiresAt, sql`now()`)),
			pending: count(),
			due: sql<number>`count(*) filter (where ${job.runAfter} <= now())`.mapWith(Number),
			retry: sql<number>`count(*) filter (where ${job.attempts} > 0)`.mapWith(Number),
		}).from(job),
		maintenance('storage:cleanup', 10),
		maintenance('storage:reconcile', 60),
		db.select().from(audit).orderBy(desc(audit.id)).limit(20),
	])
	return { scheduled, queue: queue!, maintenance: [cleanup, reconcile], recent }
}
