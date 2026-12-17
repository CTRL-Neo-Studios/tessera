import { defineEventHandler } from 'nuxt/server'
import { listBuckets } from '../../../storage/buckets'
import { consoleSession, createBucket } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const { user, authEvent } = await consoleSession(event)
	const canCreate = await checkAccess(authEvent, createBucket, null) === 'granted'
	return { canCreate, ...await listBuckets(user.id) }
})
