import { defineEventHandler, getRequestHeader, useRuntimeConfig } from 'nuxt/server'
import { attributes } from '../../../../../storage/access'
import { bucketId, consoleSession, input } from '../../../../../storage/console'
import { boundParent } from '../../../../../storage/namespace'
import { startUpload } from '../../../../../storage/writes'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const scope = { bucketId: bucketId(event), actorId: user.id }
	const fields = await input(event, attributes)
	return startUpload(await boundParent(useRuntimeConfig().storage), scope, fields, getRequestHeader(event, 'if-none-match'), event.req.signal)
})
