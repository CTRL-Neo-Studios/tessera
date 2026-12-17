import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { provision } from '../../../../storage/allocations'
import { transfer } from '../../../../storage/buckets'
import { bucketId, consoleSession, email, input, reject } from '../../../../storage/console'

export default defineEventHandler(async (event) => {
	const { user, operator } = await consoleSession(event)
	if (!operator) reject(403, 'Only operators may recover a bucket')
	const id = bucketId(event)
	const target = await input(event, z.strictObject({ email }))
	await provision(user.id, tx => transfer(tx, id, user.id, target.email, true))
	return { id }
})
