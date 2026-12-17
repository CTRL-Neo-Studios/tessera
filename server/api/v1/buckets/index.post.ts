import { defineEventHandler } from 'nuxt/server'
import { provision } from '../../../storage/allocations'
import { addBucket, bucketFields } from '../../../storage/buckets'
import { consoleSession, input } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	await requirePermission(event, 'buckets.create')
	const values = await input(event, bucketFields)
	return provision(user.id, tx => addBucket(tx, user.id, values))
})
