import { defineEventHandler, getRouterParam } from 'nuxt/server'
import { consoleSession, reject, userId } from '../../../../storage/console'
import { userKeys } from '../../../../storage/keys'

export default defineEventHandler(async (event) => {
	const { operator } = await consoleSession(event)
	if (!operator) reject(403, 'Only operators may review account keys')
	const id = userId.safeParse(getRouterParam(event, 'id'))
	if (!id.success) reject(400, 'Invalid member ID')
	return userKeys(id.data)
})
