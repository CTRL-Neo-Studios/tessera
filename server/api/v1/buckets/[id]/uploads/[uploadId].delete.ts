import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { bucketId, consoleSession, input } from '../../../../../storage/console'
import { abortUpload, uploadId } from '../../../../../storage/multipart'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	await input(event, z.strictObject({}))
	return abortUpload({ bucketId: bucketId(event), actorId: user.id }, uploadId(event))
})
