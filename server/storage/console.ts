import { gate } from '@type32/nuxt-cs-utils/runtime'
import type { H3Event } from 'h3'
import { z } from 'zod'

export function reject(statusCode: number, statusMessage: string): never {
	throw createError({ statusCode, statusMessage })
}

export async function consoleSession(event: H3Event, contentType = 'application/json') {
	setResponseHeader(event, 'Cache-Control', 'private, no-store')
	const { user } = await requireUserSession(event)
	const { isometry, public: { siteUrl } } = useRuntimeConfig(event)
	if (event.method !== 'GET') {
		if (!siteUrl || getHeader(event, 'origin') !== new URL(siteUrl).origin) reject(403, 'Invalid origin')
		if (getHeader(event, 'content-type')?.split(';')[0]?.trim() !== contentType) reject(415, `Expected ${contentType}`)
	}
	const operator = Array.isArray(isometry.adminUserIds) && isometry.adminUserIds.includes(user.id)
	return { user, operator }
}

export const allocate = defineAccessPolicy<{ operator: boolean }>('allocations.manage', [
	gate('operator or allocator', ({ actor, resource }) => resource.operator || actor.hasPermission('allocations.manage')),
])

export const createBucket = defineAccessPolicy<null>('buckets.create', [
	gate('creator', ({ actor }) => actor.hasPermission('buckets.create')),
])

export const userId = z.string().min(1).max(255).regex(/^[^\0]+$/)
export const email = z.email().toLowerCase()
export const bytes = z.int().nonnegative()

export function bucketId(event: H3Event) {
	const result = z.uuid().safeParse(getRouterParam(event, 'id'))
	if (!result.success) reject(400, 'Invalid bucket ID')
	return result.data
}

export async function input<T>(event: H3Event, validator: z.ZodType<T>) {
	const result = validator.safeParse(await readBody(event))
	if (!result.success) reject(400, 'Check the supplied fields and try again')
	return result.data
}
