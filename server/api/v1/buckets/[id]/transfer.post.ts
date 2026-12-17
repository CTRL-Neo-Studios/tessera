import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { provision } from '../../../../storage/allocations'
import { transfer } from '../../../../storage/buckets'
import { bucketId, consoleSession, email, input } from '../../../../storage/console'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const id = bucketId(event)
	const target = await input(event, z.strictObject({ email }))
	await provision(user.id, tx => transfer(tx, id, user.id, target.email, false))
	return { id }
})
