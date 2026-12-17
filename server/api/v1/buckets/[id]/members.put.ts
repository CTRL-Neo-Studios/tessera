import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { provision } from '../../../../storage/allocations'
import { changeMember } from '../../../../storage/buckets'
import { bucketId, consoleSession, email, input } from '../../../../storage/console'

const assignment = z.strictObject({ email, role: z.enum(['viewer', 'contributor', 'manager']) })

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const id = bucketId(event)
	const values = await input(event, assignment)
	await provision(user.id, tx => changeMember(tx, id, user.id, values))
	return { id }
})
