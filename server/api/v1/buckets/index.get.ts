import { defineEventHandler } from 'nuxt/server'
import { listBuckets } from '../../../storage/buckets'
import { consoleSession, createBucket } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const session = await consoleSession(event)
	const [access, listing] = await Promise.all([checkAccess(event, createBucket, session), listBuckets(session.user.id)])
	return { operator: session.operator, canCreate: access === 'granted', ...listing }
})
