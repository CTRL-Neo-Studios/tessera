import { defineEventHandler, useRuntimeConfig } from 'nuxt/server'
import { z } from 'zod'
import { consoleSession, input, reject } from '../../../storage/console'
import { boundParent } from '../../../storage/namespace'

export default defineEventHandler(async (event) => {
	const { operator, user } = await consoleSession(event)
	if (!operator) reject(403, 'Only operators may bind parent storage')
	await input(event, z.strictObject({}))
	await boundParent(useRuntimeConfig().storage, user.id)
	return { bound: true }
})
