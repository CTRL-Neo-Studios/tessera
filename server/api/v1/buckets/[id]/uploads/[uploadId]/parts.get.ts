import { defineEventHandler } from 'nuxt/server'
import { bucketId, consoleSession } from '../../../../../../storage/console'
import { listParts, uploadId } from '../../../../../../storage/multipart'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const parts = await listParts({ bucketId: bucketId(event), actorId: user.id }, uploadId(event))
	return parts.map(({ partNumber, size, etag }) => ({ partNumber, size, etag }))
})
