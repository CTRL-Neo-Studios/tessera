import { runTask } from 'nitro/task'
import { defineEventHandler } from 'nuxt/server'
import type { cleanup } from '../../../storage/cleanup'
import { z } from 'zod'
import { consoleSession, input, reject } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const { operator, user } = await consoleSession(event)
	if (!operator) reject(403, 'Only operators may run cleanup')
	await input(event, z.strictObject({}))
	const { result } = await runTask<Awaited<ReturnType<typeof cleanup>>>('storage:cleanup', { payload: { actorId: user.id } })
	if (!result) reject(409, 'Cleanup unavailable. Check activation and parent binding.')
	return result
})
