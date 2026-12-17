import { defineEventHandler, getRequestHeader } from 'nuxt/server'
import { z } from 'zod'
import { keySchema } from '../../../../storage/access'
import { bucketId, consoleSession, input, reject } from '../../../../storage/console'
import { deleteObject } from '../../../../storage/objects'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	// This URL also serves binary PUTs, so the generic JSON body limit does not apply.
	const size = Number(getRequestHeader(event, 'content-length'))
	if (!Number.isSafeInteger(size) || size > 8192) reject(413, 'Expected a bounded JSON body')
	const { key } = await input(event, z.strictObject({ key: keySchema }))
	await deleteObject({ bucketId: bucketId(event), actorId: user.id }, key, getRequestHeader(event, 'if-match'))
	return { key }
})
