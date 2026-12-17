import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { provision } from '../../../storage/allocations'
import { deleteBucket } from '../../../storage/buckets'
import { bucketId, consoleSession, input } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const id = bucketId(event)
	await input(event, z.strictObject({}))
	await provision(user.id, tx => deleteBucket(tx, id, user.id))
	return { id }
})
