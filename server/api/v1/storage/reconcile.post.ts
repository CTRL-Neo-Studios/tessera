import { runTask } from 'nitro/task'
import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { consoleSession, input, reject } from '../../../storage/console'
import type { reconcile } from '../../../storage/maintenance'

export default defineEventHandler(async (event) => {
	const { operator, user } = await consoleSession(event)
	if (!operator) reject(403, 'Only operators may reconcile storage')
	await input(event, z.strictObject({}))
	const { result } = await runTask<Awaited<ReturnType<typeof reconcile>>>('storage:reconcile', { payload: { actorId: user.id } })
	if (!result) reject(409, 'Reconciliation unavailable. Check activation and parent binding.')
	return result
})
