import { defineEventHandler } from 'nuxt/server'
import { overview } from '../../../storage/allocations'
import { allocate, consoleSession } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const session = await consoleSession(event)
	// A denied request discards the overview.
	const [, result] = await Promise.all([requireAccess(event, allocate, session), overview(session.operator)])
	return result
})
