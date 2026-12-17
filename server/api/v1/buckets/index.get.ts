import { defineEventHandler } from 'nuxt/server'
import { listBuckets } from '../../../storage/buckets'
import { consoleSession, createBucket } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const canCreate = await checkAccess(event, createBucket, null) === 'granted'
	return { canCreate, ...await listBuckets(user.id) }
})
