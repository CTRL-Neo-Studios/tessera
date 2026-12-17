import { and, eq, gt, isNull, lte, or, sql } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { useRuntimeConfig } from 'nuxt/server'
import { requireActivation } from './activation'
import type { cleanup } from './cleanup'
import { reject } from './console'
import { accountingIssues } from './integrity'
import { boundParent } from './namespace'

const { storageActivation: state, storageAudit, object, objectRevision: revision } = schema
type Config = Parameters<typeof boundParent>[0]

export async function reconcile(config: Config) {
	const parent = await boundParent(config)
	const [report] = await db.execute<{ total: number, detail: string | null }>(sql`
		select count(*)::int as total, min(issue || ' · ' || resource) as detail from (${sql.raw(accountingIssues)}) issues
	`)
	let issues = report!.total
	let detail = report!.detail
	const [cursor] = await db.select({ id: state.lastRevision }).from(state)
	const page = await db.select({ id: revision.id, bucketId: revision.bucketId, size: revision.size, etag: revision.etag })
		.from(revision).innerJoin(object, eq(object.revisionId, revision.id))
		.where(cursor?.id ? gt(revision.id, cursor.id) : undefined).orderBy(revision.id).limit(101)
	const next = page.length > 100 ? page[99]!.id : null
	if (next) page.pop()
	for (const row of page) {
		try {
			const head = await parent.driver.head(parent.path(row.bucketId, row.id))
			if (head && head.size === row.size && head.httpEtag === row.etag) continue
		} catch {
			// Never persist provider diagnostics, signed requests or object names.
		}
		issues++
		detail ??= `Check parent access and restore revision ${row.id} in bucket ${row.bucketId}`
	}
	// Only advance the cursor we started with. Concurrent passes cannot rewind a later page.
	await db.update(state).set({ lastRevision: next }).where(cursor?.id ? eq(state.lastRevision, cursor.id) : isNull(state.lastRevision))
	return { checked: page.length, issues, detail: detail ?? 'Accounting and sampled parent metadata match.' }
}

type Result = Awaited<ReturnType<typeof cleanup | typeof reconcile>>

export async function maintain<T extends Result>(action: 'storage:cleanup' | 'storage:reconcile', payload: Record<string, unknown>, run: (config: Config) => Promise<T>) {
	const { storage } = useRuntimeConfig()
	const actorId = typeof payload.actorId === 'string' ? payload.actorId : null
	if (!actorId && storage.scheduled !== true) return { result: null }
	await requireActivation()
	if (!actorId) {
		// Nitro coalesces workers in one process only. Claim this tick across replicas in PostgreSQL.
		const cleaning = action === 'storage:cleanup'
		const due = cleaning ? state.nextCleanup : state.nextReconcile
		const [claimed] = await db.update(state).set(cleaning
			? { nextCleanup: sql`now() + interval '9 minutes'` }
			: { nextReconcile: sql`now() + interval '59 minutes'` })
			.where(and(or(isNull(due), lte(due, sql`now()`)), sql`exists (select from storage_instance where "parentIdentity" is not null)`))
			.returning({ id: state.id })
		if (!claimed) return { result: null }
	}
	let result: T
	try {
		result = await run(storage)
	} catch {
		const resource = 'Check database, parent credentials, location and instance marker.'
		await db.insert(storageAudit).values({ actorId, action, resource, outcome: 'failed' })
		reject(503, resource)
	}
	const warning = 'issues' in result ? result.issues : result.failed
	const resource = 'issues' in result ? `${result.checked} checked · ${result.issues} issues · ${result.detail}`
		: `${result.expired} expired · ${result.cleaned} reclaimed · ${result.failed} failed`
	await db.insert(storageAudit).values({ actorId, action, resource, outcome: warning ? 'warning' : 'ok' })
	return { result }
}
