import { defineEventHandler } from 'nuxt/server'
import { allocate, consoleSession } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const { user, operator, authEvent } = await consoleSession(event)
	return {
		id: user.id,
		name: user.name,
		email: user.email,
		operator,
		canAllocate: await checkAccess(authEvent, allocate, { operator }) === 'granted',
	}
})
