import { defineEventHandler } from 'nuxt/server'
import { provision } from '../../../storage/allocations'
import { addBucket, bucketFields } from '../../../storage/buckets'
import { consoleSession, input } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const { user, authEvent } = await consoleSession(event)
	await requirePermission(authEvent, 'buckets.create')
	const values = await input(event, bucketFields)
	return provision(user.id, tx => addBucket(tx, user.id, values))
})
