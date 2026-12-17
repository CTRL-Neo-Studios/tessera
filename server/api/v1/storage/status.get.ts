import { defineEventHandler, useRuntimeConfig } from 'nuxt/server'
import { storageStatus } from '../../../storage/audit'
import { consoleSession, reject } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const { operator } = await consoleSession(event)
	if (!operator) reject(403, 'Only operators may view storage status')
	return storageStatus(useRuntimeConfig().storage.scheduled === true).catch(() => reject(503, 'Storage status unavailable'))
})
