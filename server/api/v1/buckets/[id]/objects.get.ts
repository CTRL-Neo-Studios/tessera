import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { keySchema, query } from '../../../../storage/access'
import { bucketId, consoleSession, reject } from '../../../../storage/console'
import { listObjects } from '../../../../storage/reads'

const fragment = keySchema.or(z.literal('')).optional()
const options = z.strictObject({
	prefix: fragment,
	after: fragment,
	delimiter: z.literal('/').optional(),
	limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(1).max(1000)).optional(),
})

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const listing = options.safeParse(query(event))
	if (!listing.success) reject(400, 'Invalid listing parameters')
	return listObjects({ bucketId: bucketId(event), actorId: user.id }, listing.data)
})
