import { gate } from '@type32/nuxt-cs-utils/runtime'
import { createError, getRequestHeader, getRouterParam, readBody, useRuntimeConfig, type NuxtRequestEvent, type RequestEvent } from 'nuxt/server'
import { z } from 'zod'

export function reject(status: number, statusText: string): never {
	throw createError({ status, statusText })
}

export async function consoleSession(event: RequestEvent, contentType = 'application/json') {
	event.res.headers.set('Cache-Control', 'private, no-store')
	// Isometry and Better Auth still expect the configured builder's event.
	const authEvent = event as NuxtRequestEvent
	const { user } = await requireUserSession(authEvent)
	const { isometry, public: { siteUrl } } = useRuntimeConfig()
	if (event.req.method !== 'GET') {
		if (!siteUrl || getRequestHeader(event, 'origin') !== new URL(siteUrl).origin) reject(403, 'Invalid origin')
		if (getRequestHeader(event, 'content-type')?.split(';')[0]?.trim() !== contentType) reject(415, `Expected ${contentType}`)
	}
	const operator = Array.isArray(isometry.adminUserIds) && isometry.adminUserIds.includes(user.id)
	return { user, operator, authEvent }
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

export function bucketId(event: RequestEvent) {
	const result = z.uuid().safeParse(getRouterParam(event, 'id'))
	if (!result.success) reject(400, 'Invalid bucket ID')
	return result.data
}

export async function input<T>(event: RequestEvent, validator: z.ZodType<T>) {
	const result = validator.safeParse(await readBody(event))
	if (!result.success) reject(400, 'Check the supplied fields and try again')
	return result.data
}
