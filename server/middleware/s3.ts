import { randomUUID } from 'node:crypto'
import { defineEventHandler, useRuntimeConfig, type NuxtRequestEvent } from 'nuxt/server'
import { fail, protocolError } from '../s3/error'
import { dispatch } from '../s3/operations'
import { authenticate } from '../s3/signature'
import { escape, xml } from '../s3/xml'

const mount = '/api/v1/s3'
const browserMethods = ['GET', 'HEAD', 'PUT']

// Intercept only the S3 namespace before console middleware can parse or limit a signed body.
export default defineEventHandler(async (event) => {
	const { s3, public: { siteUrl } } = useRuntimeConfig()
	const { req } = event
	const host = req.headers.get('host')?.toLowerCase()
	const dedicated = s3.origin && URL.parse(s3.origin)?.host === host && URL.parse(siteUrl)?.host !== host
	// Nitro's parsed URL changes escape sequences. Verify the original target, including its mount.
	const target = (event as NuxtRequestEvent).req.runtime?.node?.req.url
	if (!target) return
	if (!dedicated && target !== mount && !target.startsWith(`${mount}/`) && !target.startsWith(`${mount}?`)) return

	const requestId = randomUUID()
	const origin = req.headers.get('origin')
	const allowed = origin && origin !== 'null' && (origin === siteUrl || s3.corsOrigins.split(',').some(item => item.trim() === origin))
	let response: Response
	try {
		if (origin && !allowed) fail(403, 'AccessDenied')
		if (req.method === 'OPTIONS') {
			if (!allowed || !browserMethods.includes(req.headers.get('access-control-request-method') ?? '')) fail(403, 'AccessDenied')
			response = new Response(null, { status: 204, headers: {
				'Access-Control-Allow-Methods': browserMethods.join(', '),
				'Access-Control-Allow-Headers': req.headers.get('access-control-request-headers') ?? 'content-type',
			} })
		} else {
			const auth = await authenticate(event, target, s3.region)
			response = await dispatch(event, auth, dedicated ? auth.path : auth.path.slice(mount.length))
		}
	} catch (error) {
		const { status, code, message } = protocolError(error)
		response = xml('Error', `<Code>${escape(code)}</Code><Message>${escape(message)}</Message><RequestId>${requestId}</RequestId>`, status)
	}
	const { headers } = response
	headers.set('x-amz-request-id', requestId)
	headers.set('x-amz-bucket-region', s3.region)
	headers.set('Cache-Control', 'private, no-store')
	headers.set('Vary', 'Origin')
	headers.set('X-Content-Type-Options', 'nosniff')
	headers.set('Content-Security-Policy', "default-src 'none'; sandbox")
	if (allowed) {
		headers.set('Access-Control-Allow-Origin', origin)
		headers.set('Access-Control-Expose-Headers', 'ETag, Content-Range, x-amz-request-id, x-amz-bucket-region, x-amz-checksum-sha256')
	}
	return response
})
