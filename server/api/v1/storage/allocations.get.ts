import { defineEventHandler } from 'nuxt/server'
import { overview } from '../../../storage/allocations'
import { allocate, consoleSession } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const session = await consoleSession(event)
	await requireAccess(event, allocate, session)
	return overview(session.operator)
})
