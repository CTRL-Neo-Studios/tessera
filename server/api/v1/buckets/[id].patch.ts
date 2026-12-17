import { defineEventHandler } from 'nuxt/server'
import { provision } from '../../../storage/allocations'
import { bucketFields, editBucket } from '../../../storage/buckets'
import { bucketId, consoleSession, input } from '../../../storage/console'

const patch = bucketFields.partial().refine(values => values.name !== undefined || values.quotaBytes !== undefined)

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const id = bucketId(event)
	const values = await input(event, patch)
	await provision(user.id, tx => editBucket(tx, id, user.id, values))
	return { id }
})
