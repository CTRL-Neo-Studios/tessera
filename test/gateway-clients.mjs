import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as forward } from 'node:http'
import { Agent, createServer, request } from 'node:https'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { promisify } from 'node:util'
import { instance } from './instance.mjs'
import { s3 } from './s3.mjs'

const require = createRequire(import.meta.url)
const region = 'us-east-1'
export const browserOrigin = 'https://client.example.test'

export async function gateway(t) {
	// Load external test clients only when this suite was explicitly enabled.
	const { S3, GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3')
	const { getSignedUrl } = require('@aws-sdk/s3-request-presigner')
	assert.match(execFileSync('aws', ['--version'], { encoding: 'utf8' }), /aws-cli\/2\./)
	const dir = mkdtempSync(join(tmpdir(), 'tessera-gateway-'))
	t.after(() => rmSync(dir, { recursive: true, force: true }))
	const cert = join(dir, 'cert.pem')
	const file = join(dir, 'payload')
	const payload = Buffer.alloc(5 * 1024 * 1024, 'p')
	writeFileSync(file, payload)
	writeFileSync(join(dir, 'config'), '[default]\ns3 =\n    addressing_style = path\n')
	execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
		'-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', 'key.pem', '-out', cert], { cwd: dir, stdio: 'pipe' })
	const ca = readFileSync(cert)
	const agent = new Agent({ ca })
	t.after(() => agent.destroy())

	// Forward the untouched request target and Host, not a parsed/re-encoded URL.
	const wire = {}
	const proxy = createServer({ cert: ca, key: readFileSync(join(dir, 'key.pem')) }, (req, res) => {
		if (req.method === 'PUT') {
			wire.checksum = req.headers['x-amz-checksum-crc32']
			wire.trailer = req.headers['x-amz-trailer']
			if (wire.corrupt) {
				// Alter one payload byte, leaving the aws-chunked framing and trailer intact.
				req.on('data', function corrupt(chunk) {
					const offset = chunk.indexOf('p')
					if (offset === -1) return
					chunk[offset] ^= 1
					wire.corrupt = false
					req.off('data', corrupt)
				})
			}
		}
		const upstream = forward(app.origin, {
			method: req.method, path: req.url, headers: { ...req.headers, 'x-forwarded-proto': 'https' },
		}, (response) => {
			res.writeHead(response.statusCode, response.rawHeaders)
			response.pipe(res)
		})
		upstream.on('error', () => res.destroy())
		res.on('close', () => upstream.destroy())
		req.pipe(upstream)
	})
	proxy.listen(0, '127.0.0.1')
	await once(proxy, 'listening')
	t.after(() => {
		proxy.closeAllConnections()
		proxy.close()
	})
	const { port } = proxy.address()
	const dedicated = `https://127.0.0.1:${port}`
	const mounted = `https://localhost:${port}/api/v1/s3`
	const parent = await s3(t)
	const app = await instance(t, ['operator', 'owner', 'member'], {
		...parent.env, NUXT_S3_ORIGIN: dedicated, NUXT_S3_CORS_ORIGINS: browserOrigin,
		NUXT_S3_REGION: region, NUXT_S3_ENCRYPTION_KEYS: `v1:${randomBytes(32).toString('hex')}`,
	})

	function sdk(credentials, endpoint = dedicated) {
		const client = new S3({ endpoint, credentials, region, forcePathStyle: true, maxAttempts: 1,
			requestHandler: { httpsAgent: agent, requestTimeout: 15000 },
		})
		t.after(() => client.destroy())
		return client
	}
	async function cliPut(credentials, endpoint, { Bucket, Key }) {
		try {
			await promisify(execFile)('aws', ['s3api', 'put-object', '--bucket', Bucket, '--key', Key,
				'--body', file, '--endpoint-url', endpoint, '--ca-bundle', cert], {
				timeout: 20000,
				env: { PATH: process.env.PATH, HOME: dir, AWS_CONFIG_FILE: join(dir, 'config'), AWS_PAGER: '', AWS_MAX_ATTEMPTS: '1',
					AWS_REGION: region, AWS_ACCESS_KEY_ID: credentials.accessKeyId, AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey },
			})
		} catch (error) {
			// Never include CLI diagnostics (which can contain a signed request) in test output.
			assert.fail(`aws s3api put-object failed: ${error.code}`)
		}
	}
	function presign(client, input, options) {
		const Command = input.Body === undefined ? GetObjectCommand : PutObjectCommand
		return getSignedUrl(client, new Command(input), { expiresIn: 300, ...options })
	}
	async function visit(url, method = 'GET', body, headers) {
		const req = request(url, { method, agent, signal: AbortSignal.timeout(15000), headers: { origin: browserOrigin, ...headers } })
		const pending = once(req, 'response')
		req.end(body)
		const [response] = await pending
		return { status: response.statusCode, headers: response.headers, body: await buffer(response) }
	}
	return { ...app, parent, dedicated, mounted, sdk, cliPut, presign, visit, wire, payload, stream: () => createReadStream(file) }
}
