// From Tessera: node_modules/.bin/nuxt build scripts/proxy && NODE_PATH="$tools/node_modules" node scripts/proxy/probe.mjs
// PATH: Caddy 2, OpenSSL 1.1.1+, AWS CLI v2. npm install --prefix "$tools" @aws-sdk/client-s3@3.1192.0 @aws-sdk/checksums@3.1002.11
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import { once } from 'node:events'
import { createReadStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { Agent } from 'node:https'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { middleware } from './.output/server/index.mjs'

const require = createRequire(import.meta.url)
const { S3Client, PutObjectCommand, UploadPartCommand } = require('@aws-sdk/client-s3')
const { Crc32, Crc64Nvme } = require('@aws-sdk/checksums/crc')
const credentials = { accessKeyId: 'PROBE', secretAccessKey: 'loopback-only' }
const region = 'us-east-1'
const Bucket = 'tessera-proof'
const Key = 'café //雪/+ ?#%2F%'
const UploadId = 'part+/= %25'
const payload = randomBytes(9 * 1024 * 1024)

// Reconstruct the clients' canonical PUT from what H3 actually received.
function checkSignature(headers, path, query) {
	const match = /^AWS4-HMAC-SHA256 Credential=PROBE\/(\d{8}\/us-east-1\/s3\/aws4_request), SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(headers.authorization)
	assert.ok(match, 'expected a signed SigV4 PUT')
	const [, scope, signed, signature] = match
	const names = signed.split(';')
	assert.ok(names.includes('host'))
	const fields = names.map(name => `${name}:${headers[name].trim().replace(/\s+/g, ' ')}\n`).join('')
	const canonical = ['PUT', path, query.split('&').sort().join('&'), fields, signed, headers['x-amz-content-sha256']].join('\n')
	const hash = createHash('sha256').update(canonical).digest('hex')
	const message = ['AWS4-HMAC-SHA256', headers['x-amz-date'], scope, hash].join('\n')
	let key = `AWS4${credentials.secretAccessKey}`
	for (const part of scope.split('/')) key = createHmac('sha256', key).update(part).digest()
	assert.equal(createHmac('sha256', key).update(message).digest('hex'), signature)
}

async function checksum(Algorithm) {
	const crc = new Algorithm()
	crc.update(payload)
	return Buffer.from(await crc.digest()).toString('base64')
}
const checksums = { 'x-amz-checksum-crc32': await checksum(Crc32), 'x-amz-checksum-crc64nvme': await checksum(Crc64Nvme) }

function checkChunks(body, headers) {
	assert.equal(headers['content-encoding'], 'aws-chunked')
	assert.equal(headers['x-amz-content-sha256'], 'STREAMING-UNSIGNED-PAYLOAD-TRAILER')
	assert.equal(headers['x-amz-decoded-content-length'], String(payload.length))
	const trailer = headers['x-amz-trailer']
	assert.ok(Object.hasOwn(checksums, trailer), `unexpected trailer: ${trailer}`)
	let pos = 0
	let decoded = 0
	while (true) {
		const end = body.indexOf('\r\n', pos)
		assert.ok(end > pos)
		const size = Number.parseInt(body.toString('ascii', pos, end), 16)
		pos = end + 2
		if (size === 0) break
		assert.ok(size > 0 && body.subarray(pos, pos + size).equals(payload.subarray(decoded, decoded + size)))
		decoded += size
		pos += size
		assert.equal(body.toString('ascii', pos, pos + 2), '\r\n')
		pos += 2
	}
	assert.equal(decoded, payload.length)
	assert.equal(body.toString('ascii', pos), `${trailer}:${checksums[trailer]}\r\n\r\n`)
}

const incoming = []
const requests = []
channel('tessera:proxy').subscribe(request => requests.push(request))
function check(endpoint, client, streaming) {
	assert.equal(requests.length, 1)
	const { raw, target, headers, body } = requests.pop()
	const { host, pathname } = new URL(endpoint)
	const [path, query] = raw.split('?')
	assert.equal(headers.host, host)
	// Nitro decodes some reserved characters in event.url. Verify against the original request target.
	assert.equal(raw, incoming.shift())
	if (target !== raw) console.log('Parsed URL differs; use the raw Node request target for SigV4.')
	assert.equal(path, `${pathname.replace(/\/$/, '')}/${Bucket}/caf%C3%A9%20//%E9%9B%AA/%2B%20%3F%23%252F%25`)
	const parts = 'partNumber=7&uploadId=part%2B%2F%3D%20%2525'
	assert.equal(query, streaming ? parts + (client === 'SDK' ? '&x-id=UploadPart' : '') : 'x-id=PutObject')
	checkSignature(headers, path, query)
	if (streaming) checkChunks(body, headers)
	else {
		assert.equal(headers['content-length'], String(payload.length))
		assert.equal(headers['x-amz-checksum-crc32'], checksums['x-amz-checksum-crc32'])
		assert.ok(body.equals(payload))
	}
	console.log(`${client} ${endpoint}: SigV4, ${payload.length} bytes, ${headers['x-amz-trailer'] ?? 'fixed length'}`)
}

const dir = mkdtempSync(join(tmpdir(), 'tessera-proxy-'))
const file = join(dir, 'payload')
const server = createServer((req, res) => {
	if (req.url !== '/control') incoming.push(req.url)
	middleware(req, res)
})
let caddy
try {
	assert.match(execFileSync('aws', ['--version'], { encoding: 'utf8' }), /aws-cli\/2\./)
	writeFileSync(file, payload)
	writeFileSync(join(dir, 'config'), '[default]\ns3 =\n    addressing_style = path\n')
	execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
		'-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', 'key.pem', '-out', 'cert.pem'], { cwd: dir, stdio: 'pipe' })
	const cert = join(dir, 'cert.pem')
	server.listen(0, '127.0.0.1')
	await once(server, 'listening')
	const port = server.address().port
	const control = await fetch(`http://127.0.0.1:${port}/control`, { method: 'PUT', body: payload.subarray(0, 2_000_001) })
	assert.equal(control.status, 413, 'nuxt-security must still limit ordinary routes')

	caddy = spawn('caddy', ['run', '--config', join(import.meta.dirname, 'Caddyfile')], {
		cwd: dir, env: { ...process.env, NITRO_PORT: String(port) },
	})
	await once(caddy, 'spawn')
	const lines = createInterface({ input: caddy.stderr })
	for await (const line of lines) {
		if (line.includes('serving initial configuration')) break
		console.error(line)
	}
	assert.equal(caddy.exitCode, null, 'Caddy did not start')

	for (const endpoint of ['https://localhost:19443/api/v1/s3', 'https://127.0.0.1:19443']) {
		const sdk = new S3Client({ endpoint, credentials, region, forcePathStyle: true, maxAttempts: 1,
			requestHandler: { httpsAgent: new Agent({ ca: readFileSync(cert) }), requestTimeout: 15000 },
		})
		try {
			await sdk.send(new PutObjectCommand({ Bucket, Key, Body: payload }))
			check(endpoint, 'SDK', false)
			await sdk.send(new UploadPartCommand({ Bucket, Key, UploadId, PartNumber: 7, Body: createReadStream(file) }))
			check(endpoint, 'SDK', true)
		} finally {
			sdk.destroy()
		}
		await promisify(execFile)('aws', ['s3api', 'upload-part', '--bucket', Bucket, '--key', Key, '--upload-id', UploadId,
			'--part-number', '7', '--body', file, '--endpoint-url', endpoint, '--ca-bundle', cert], {
			timeout: 20000,
			env: { PATH: process.env.PATH, HOME: dir, AWS_CONFIG_FILE: join(dir, 'config'), AWS_PAGER: '', AWS_MAX_ATTEMPTS: '1',
				AWS_REGION: region, AWS_ACCESS_KEY_ID: credentials.accessKeyId, AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey },
		})
		check(endpoint, 'CLI', true)
	}
} finally {
	caddy?.kill()
	server.close()
	server.closeAllConnections()
	rmSync(dir, { recursive: true, force: true })
}
