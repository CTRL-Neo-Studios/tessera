import { consoleSession } from '../../../storage/console'
import { checkParent } from '../../../storage/health'

export default defineEventHandler(async (event) => {
	if (event.method !== 'POST' && event.method !== 'GET') throw createError({ statusCode: 405 })
	const { operator } = await consoleSession(event)
	if (!operator) throw createError({ statusCode: 403 })
	const config = useRuntimeConfig(event)

	const result = await checkParent(config.storage, event.method === 'POST')
	return { ...result, checkedAt: new Date().toISOString() }
})
