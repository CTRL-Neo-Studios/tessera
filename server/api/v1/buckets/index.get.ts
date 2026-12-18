import { defineEventHandler } from 'nuxt/server'
import { listBuckets } from '../../../storage/buckets'
import { consoleSession, createBucket } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const session = await consoleSession(event)
	const canCreate = await checkAccess(event, createBucket, session) === 'granted'
	return { operator: session.operator, canCreate, ...await listBuckets(session.user.id) }
})
