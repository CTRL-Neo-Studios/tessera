import { defineEventHandler, useRuntimeConfig } from 'nuxt/server'
import { bucketId, consoleSession, input } from '../../../../../../storage/console'
import { completeUpload, manifest, uploadId } from '../../../../../../storage/multipart'
import { boundParent } from '../../../../../../storage/namespace'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const scope = { bucketId: bucketId(event), actorId: user.id }
	const id = uploadId(event)
	const { parts } = await input(event, manifest)
	return completeUpload(await boundParent(useRuntimeConfig().storage), scope, id, parts)
})
