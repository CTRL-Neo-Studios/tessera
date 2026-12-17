import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { buffer } from 'node:stream/consumers'

function etag(bytes) {
	return `"${createHash('md5').update(bytes).digest('hex')}"`
}

function error(res, status, code) {
	res.writeHead(status, { 'content-type': 'application/xml' })
	res.end(`<Error><Code>${code}</Code><Message>private-provider-detail</Message></Error>`)
}

// Only the S3 operations exercised by the real NuxtHub driver. Keep state across Nitro restarts.
export async function s3(t) {
	const objects = new Map()
	const deletes = []
	const uploads = new Map()
	const prefix = 'site/private/'
	const root = '/parent/'
	let intercept
	const server = createServer(async (req, res) => {
		const { pathname, searchParams: query } = new URL(req.url, 'http://localhost')
		const body = await buffer(req)
		if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=test-key/')) return error(res, 403, 'AccessDenied')
		if (req.method === 'GET' && pathname === '/parent') {
			const filter = query.get('prefix')
			if (!filter?.startsWith(prefix)) return error(res, 403, 'AccessDenied')
			if (query.has('uploads')) {
				const items = [...uploads].filter(([, u]) => u.key.startsWith(filter))
					.map(([id, u]) => `<Upload><Key>${u.key}</Key><UploadId>${id}</UploadId></Upload>`)
				return res.end(`<ListMultipartUploadsResult><IsTruncated>false</IsTruncated>${items.join('')}</ListMultipartUploadsResult>`)
			}
			if (query.get('list-type') !== '2') return error(res, 400, 'InvalidRequest')
			const keys = [...objects.keys()].filter(key => key.startsWith(filter)).sort()
			const items = keys.slice(0, Number(query.get('max-keys'))).map(key => `<Contents><Key>${key}</Key><Size>${objects.get(key).length}</Size></Contents>`)
			return res.end(`<ListBucketResult><IsTruncated>${keys.length > items.length}</IsTruncated><KeyCount>${items.length}</KeyCount>${items.join('')}</ListBucketResult>`)
		}
		if (!pathname.startsWith(root + prefix)) return error(res, 403, 'AccessDenied')
		const key = pathname.slice(root.length)
		const id = query.get('uploadId')
		// Initiation can succeed at S3 even if Tessera never receives the upload ID.
		const created = req.method === 'POST' && query.has('uploads') ? `upstream-${randomUUID()}` : null
		if (created) uploads.set(created, { key, parts: new Map() })
		if (key.startsWith(`${prefix}objects/`) && intercept?.method === req.method) {
			const { handle } = intercept
			intercept = undefined
			await handle(key, res)
			if (res.writableEnded || res.destroyed) return
		}
		if (created) return res.end(`<InitiateMultipartUploadResult><UploadId>${created}</UploadId></InitiateMultipartUploadResult>`)
		if (id) {
			const upload = uploads.get(id)
			if (upload?.key !== key) return error(res, 404, 'NoSuchUpload')
			if (req.method === 'PUT') {
				upload.parts.set(query.get('partNumber'), body)
				res.setHeader('etag', etag(body))
				return res.end()
			}
			if (req.method === 'POST') {
				const parts = []
				for (const [, number, tag] of body.toString().matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>([^<]+)<\/ETag>/g)) {
					const part = upload.parts.get(number)
					if (!part || etag(part) !== tag.replaceAll('&quot;', '"')) return error(res, 400, 'InvalidPart')
					parts.push(part)
				}
				if (!parts.length) return error(res, 400, 'InvalidRequest')
				const bytes = Buffer.concat(parts)
				objects.set(key, bytes)
				uploads.delete(id)
				return res.end(`<CompleteMultipartUploadResult><ETag>${etag(bytes)}</ETag></CompleteMultipartUploadResult>`)
			}
			if (req.method !== 'DELETE') return error(res, 400, 'InvalidRequest')
			uploads.delete(id)
			res.writeHead(204)
			return res.end()
		}
		if (req.method === 'PUT') {
			if (req.headers['if-none-match'] === '*' && objects.has(key)) return error(res, 412, 'PreconditionFailed')
			const source = req.headers['x-amz-copy-source']
			if (source) {
				const bytes = objects.get(source.slice(root.length))
				if (!source.startsWith(root) || !bytes) return error(res, 404, 'NoSuchKey')
				objects.set(key, bytes)
				return res.end(`<CopyObjectResult><ETag>${etag(bytes)}</ETag></CopyObjectResult>`)
			}
			objects.set(key, body)
			res.setHeader('etag', etag(body))
			return res.end()
		}
		if (req.method === 'DELETE') {
			deletes.push(key)
			objects.delete(key)
			res.writeHead(204)
			return res.end()
		}
		if (req.method !== 'HEAD' && req.method !== 'GET') return error(res, 400, 'InvalidRequest')
		const bytes = objects.get(key)
		if (!bytes) return error(res, 404, 'NoSuchKey')
		if (req.headers.range) {
			const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range)
			if (!range || Number(range[2]) >= bytes.length) return error(res, 416, 'InvalidRange')
			const part = bytes.subarray(Number(range[1]), Number(range[2]) + 1)
			res.writeHead(206, {
				'content-length': part.length, 'content-range': `bytes ${range[1]}-${range[2]}/${bytes.length}`, etag: etag(bytes),
			})
			return res.end(part)
		}
		res.writeHead(200, { 'content-length': bytes.length, etag: etag(bytes) })
		res.end(req.method === 'GET' ? bytes : undefined)
	})
	server.listen(0, '127.0.0.1')
	await once(server, 'listening')
	t.after(() => {
		server.closeAllConnections()
		server.close()
	})
	return {
		objects, uploads, prefix, deletes,
		env: {
			NUXT_STORAGE_ENDPOINT: `http://127.0.0.1:${server.address().port}`,
			NUXT_STORAGE_REGION: 'us-east-1', NUXT_STORAGE_BUCKET: 'parent', NUXT_STORAGE_PREFIX: prefix,
			NUXT_STORAGE_ACCESS_KEY_ID: 'test-key', NUXT_STORAGE_SECRET_ACCESS_KEY: 'test-secret',
		},
		fail(method, status = 403) {
			intercept = { method, handle: (_, res) => error(res, status, status === 200 ? 'InternalError' : 'AccessDenied') }
		},
		dropInitiationResponse() {
			intercept = { method: 'POST', handle: (_, res) => res.destroy() }
		},
		async pause(method, start, during) {
			const entered = Promise.withResolvers()
			const release = Promise.withResolvers()
			intercept = { method, handle(key) {
				entered.resolve(key)
				return release.promise
			} }
			const pending = start()
			try {
				const key = await Promise.race([entered.promise, pending.then(() => assert.fail(`Expected upstream ${method}`))])
				await during(key)
			} finally {
				intercept = undefined
				release.resolve()
			}
			return pending
		},
	}
}
