import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { lockGrant, provision, setAllocation } from '../../../storage/allocations'
import { allocate, bytes, consoleSession, input, reject, userId } from '../../../storage/console'

const allocation = z.strictObject({ userId, budgetBytes: bytes, bucketLimit: z.int32().nonnegative() })

export default defineEventHandler(async (event) => {
	const session = await consoleSession(event)
	await requireAccess(session.authEvent, allocate, session)
	const values = await input(event, allocation)
	if (values.userId === session.user.id) reject(403, 'Another allocator must change your allocation')
	await provision(session.user.id, async (tx, capacity) => {
		if (!session.operator) await lockGrant(tx, session.user.id, 'allocations.manage')
		await setAllocation(tx, capacity, values)
	})
	return values
})
