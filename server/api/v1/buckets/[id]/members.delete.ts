import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { provision } from '../../../../storage/allocations'
import { changeMember } from '../../../../storage/buckets'
import { bucketId, consoleSession, input, userId } from '../../../../storage/console'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const id = bucketId(event)
	const values = await input(event, z.strictObject({ userId }))
	await provision(user.id, tx => changeMember(tx, id, user.id, values))
	return { id }
})
