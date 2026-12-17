import { createError, defineEventHandler, useRuntimeConfig } from 'nuxt/server'
import { consoleSession } from '../../../storage/console'
import { checkParent } from '../../../storage/health'

export default defineEventHandler(async (event) => {
	const { method } = event.req
	if (method !== 'POST' && method !== 'GET') throw createError({ status: 405 })
	const { operator } = await consoleSession(event)
	if (!operator) throw createError({ status: 403 })
	const config = useRuntimeConfig()

	const result = await checkParent(config.storage, method === 'POST')
	return { ...result, checkedAt: new Date().toISOString() }
})
