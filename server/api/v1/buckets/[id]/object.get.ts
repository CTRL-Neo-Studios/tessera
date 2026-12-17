import { keySchema, query } from '../../../../storage/access'
import { bucketId, consoleSession, reject } from '../../../../storage/console'
import { readObject } from '../../../../storage/reads'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const key = keySchema.safeParse(query(event).key)
	if (!key.success) reject(400, 'Invalid object key')
	const scope = { bucketId: bucketId(event), actorId: user.id }
	const result = await readObject(useRuntimeConfig(event).storage, scope, key.data, event.req.headers.get('range'), event.req.signal)
	setResponseHeader(event, 'Accept-Ranges', 'bytes')
	if (result.contentRange) setResponseHeader(event, 'Content-Range', result.contentRange)
	if (!result.body) return new Response(null, { status: 416 })

	const name = key.data.slice(key.data.lastIndexOf('/') + 1) || 'download'
	const encoded = encodeURIComponent(name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16)}`)
	if (result.contentRange) setResponseStatus(event, 206)
	setResponseHeaders(event, {
		'Content-Disposition': `attachment; filename*=UTF-8''${encoded}`,
		'Content-Type': 'application/octet-stream',
		'X-Content-Type-Options': 'nosniff',
		'Content-Length': String(result.length),
		'ETag': result.etag,
	})
	return result.body
})
