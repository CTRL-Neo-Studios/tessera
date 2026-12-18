import { and, eq, gt, sql } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import type { Transaction } from './allocations'
import { reject } from './console'
import { boundParent, provider } from './namespace'
import { authorizeScope, current, quotedEtag, type Scope } from './objects'

const { object, objectRevision: revision } = schema

function authorizedRead<T>(scope: Scope, operation: (tx: Transaction) => Promise<T>) {
	// Pipelined on one connection. A denied read discards the operation's result. Isolation options would cost
	// another round trip, and each read is a single statement.
	return db.transaction(async (tx) => {
		const [, result] = await Promise.all([authorizeScope(tx, scope, 'read'), operation(tx)])
		return result
	})
}

type Listing = { prefix?: string, after?: string, delimiter?: string, limit?: number }

export function listObjects(scope: Scope, { prefix = '', after = '', delimiter, limit = 1000 }: Listing) {
	return authorizedRead(scope, async (tx) => {
		// Fold before applying the cursor and limit: all descendants occupy one page slot.
		const offset = sql`length(${prefix}::text)`
		const folder = delimiter
			? sql`left(${object.key}, ${offset} + nullif(strpos(substr(${object.key}, ${offset} + 1), ${delimiter}), 0) + length(${delimiter}::text) - 1)`
			: sql`null`
		const entries = tx.select({
			name: sql<string>`coalesce(${folder}, ${object.key}) collate "C"`.as('entry_name'),
			ref: sql<string | null>`case when ${folder} is null then ${object.revisionId} end`.as('entry_ref'),
		}).from(object).where(and(eq(object.bucketId, scope.bucketId), prefix ? sql`starts_with(${object.key}, ${prefix})` : undefined)).as('entries')
		const page = (delimiter ? tx.selectDistinct() : tx.select()).from(entries)
			.where(gt(entries.name, after)).orderBy(entries.name).limit(limit + 1).as('page')
		const rows = await tx.select({
			name: page.name,
			item: {
				key: revision.key, size: revision.size, etag: revision.etag, checksum: revision.checksum,
				contentType: revision.contentType, metadata: revision.metadata, createdAt: revision.createdAt,
			},
		}).from(page).leftJoin(revision, eq(revision.id, page.ref)).orderBy(page.name)

		const next = rows.length > limit ? rows[limit - 1]!.name : null
		if (next !== null) rows.pop()
		const prefixes: string[] = []
		const objects = []
		for (const { name, item } of rows) {
			if (item) objects.push(item)
			else prefixes.push(name)
		}
		return { objects, prefixes, next }
	})
}

function byteRange(header: string | null, size: number) {
	if (header === null) return
	const match = /^bytes=(\d*)-(\d*)$/i.exec(header)
	if (!match || !size) return null
	const [, from, to] = match
	const start = from ? Number(from) : Math.max(0, size - Number(to))
	const end = from && to ? Math.min(size - 1, Number(to)) : size - 1
	return start <= end ? { start, end } : null
}

export async function headObject(scope: Scope, key: string) {
	const row = await authorizedRead(scope, tx => current(tx, scope.bucketId, key))
	if (!row) reject(404, 'Object not found')
	return row
}

export async function readObject(config: Parameters<typeof boundParent>[0], scope: Scope, key: string, rangeHeader: string | null, signal: AbortSignal, checksum?: string | null) {
	const row = await headObject(scope, key)
	// A console share must never start serving replacement bytes under the same name.
	if (checksum != null && checksum !== row.checksum) reject(404, 'Object not found')
	const range = byteRange(rangeHeader, row.size)
	if (range === null) return { body: null, contentRange: `bytes */${row.size}` }

	const parent = await boundParent(config)
	const length = range ? range.end - range.start + 1 : row.size
	const contentRange = range ? `bytes ${range.start}-${range.end}/${row.size}` : null
	const body = await provider(async () => {
		const { body, headers } = await parent.driver.getStream(parent.path(row.bucketId, row.id), { ...range, signal })
		try {
			if (!body || headers.get('content-length') !== String(length) || headers.get('content-range') !== contentRange
				|| headers.has('content-encoding') || quotedEtag(headers.get('etag') ?? undefined) !== row.etag) {
				throw new Error('Parent object verification failed')
			}
			return body
		} catch (error) {
			await body?.cancel()
			throw error
		}
	})
	return { body, length, contentRange, etag: row.etag, contentType: row.contentType, metadata: row.metadata, createdAt: row.createdAt, checksum: row.checksum }
}
