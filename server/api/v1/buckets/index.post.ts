import { defineEventHandler } from 'nuxt/server'
import { provision } from '../../../storage/allocations'
import { addBucket, bucketFields } from '../../../storage/buckets'
import { consoleSession, createBucket, input } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const session = await consoleSession(event)
	await requireAccess(event, createBucket, session)
	const values = await input(event, bucketFields)
	return provision(session.user.id, tx => addBucket(tx, session.user.id, values))
})
