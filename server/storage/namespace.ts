import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { auditActor } from './audit'
import { reject } from './console'
import { createParent, ParentConfigError } from './parent'

export async function provider<T>(operation: () => Promise<T>): Promise<T> {
	try {
		return await operation()
	} catch {
		// Provider exceptions can contain signed URLs and raw error responses.
		reject(502, 'Parent storage request failed')
	}
}

export async function boundParent(config: Parameters<typeof createParent>[0], bindActor?: string) {
	const instance = schema.storageInstance
	const [settings] = await db.select().from(instance)
	if (!settings) reject(503, 'Storage is not initialized')
	const { instanceId, parentIdentity } = settings
	if (!parentIdentity && !bindActor) reject(409, 'Parent storage is not bound')

	let parent
	try {
		parent = createParent(config, 60_000)
	} catch (error) {
		if (error instanceof ParentConfigError) reject(503, 'Parent storage is not configured')
		reject(502, 'Could not initialize parent storage')
	}
	const { blob, driver, location } = parent
	const identity = JSON.stringify(location)
	if (parentIdentity !== null && parentIdentity !== identity) reject(409, 'Parent storage location changed')
	const marker = `${location.prefix}.tessera`
	if (parentIdentity === null) {
		// Only a previous interrupted bind may have left our marker behind.
		const { blobs, hasMore } = await provider(() => blob.list({ prefix: location.prefix, limit: 2 }))
		if (hasMore || blobs.length > 1 || (blobs.length && blobs[0]!.pathname !== marker)) {
			reject(409, 'Parent storage prefix is not empty')
		}
		if (!blobs.length) await provider(() => driver.putIfAbsent(marker, instanceId))
	}
	if (!await provider(() => driver.matches(marker, instanceId))) reject(409, 'Missing or conflicting parent storage marker')
	if (parentIdentity === null) {
		// Another operator may have bound a different location during the network calls.
		await db.transaction(async (tx) => {
			await tx.execute(sql`select ${auditActor(bindActor!)}`)
			const [bound] = await tx.update(instance).set({ parentIdentity: identity }).where(and(
				eq(instance.instanceId, instanceId), or(isNull(instance.parentIdentity), eq(instance.parentIdentity, identity)),
			)).returning({ id: instance.id })
			if (!bound) reject(409, 'Parent storage binding changed')
		})
	}
	return { blob, driver, path: (bucketId: string, id: string) => `${location.prefix}objects/${bucketId}/${id}` }
}

export type Parent = Awaited<ReturnType<typeof boundParent>>
