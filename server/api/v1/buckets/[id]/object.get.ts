import { defineEventHandler, setResponseStatus, useRuntimeConfig } from 'nuxt/server'
import { keySchema, query } from '../../../../storage/access'
import { bucketId, consoleSession, reject } from '../../../../storage/console'
import { readObject } from '../../../../storage/reads'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const key = keySchema.safeParse(query(event).key)
	if (!key.success) reject(400, 'Invalid object key')
	const scope = { bucketId: bucketId(event), actorId: user.id }
	const result = await readObject(useRuntimeConfig().storage, scope, key.data, event.req.headers.get('range'), event.req.signal)
	if (!result.body) {
		return new Response(null, {
			status: 416,
			headers: { 'Content-Range': result.contentRange, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' },
		})
	}
	const { headers } = event.res
	headers.set('Accept-Ranges', 'bytes')
	if (result.contentRange) headers.set('Content-Range', result.contentRange)

	const name = key.data.slice(key.data.lastIndexOf('/') + 1) || 'download'
	const encoded = encodeURIComponent(name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16)}`)
	if (result.contentRange) setResponseStatus(event, 206)
	headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encoded}`)
	headers.set('Content-Type', 'application/octet-stream')
	headers.set('X-Content-Type-Options', 'nosniff')
	headers.set('Content-Length', String(result.length))
	headers.set('ETag', result.etag)
	return result.body
})
