import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { checkParent } from '../server/storage/health.ts'

const config = {
	endpoint: 'https://storage.example.org', region: 'us-east-1', bucket: 'parent', prefix: 'site/private/',
	accessKeyId: 'test-key-id', secretAccessKey: 'test-secret-key',
}

test('unsafe or incomplete settings fail before contacting a provider', async () => {
	for (const invalid of [
		{ endpoint: 'https://name:secret@storage.example.org' }, { endpoint: 'http://storage.example.org' },
		{ endpoint: 'https://storage.example.org/?secret=secret' }, { bucket: '../wrong' },
		{ prefix: '' }, { prefix: 'other/../private/' }, { prefix: '%2e%2e/' }, { prefix: 'site' }, { accessKeyId: '' },
	]) {
		const health = await checkParent({ ...config, ...invalid }, true)
		assert.equal(health.ok, false)
		assert.equal(health.location, null)
		assert.doesNotMatch(JSON.stringify(health), /test-key-id|secret/)
	}
})

test('prefix checks never disclose provider errors and clean up after a failed read', async (t) => {
	const requests = []
	let denyDelete = false
	const server = createServer((req, res) => {
		const url = new URL(req.url, 'http://localhost')
		requests.push([req.method, url])
		req.resume()
		if (url.searchParams.has('list-type')) return res.end('<ListBucketResult></ListBucketResult>')
		if (req.method === 'GET' || (denyDelete && req.method === 'DELETE')) {
			res.writeHead(403, 'sensitive details')
			return res.end(`<Error>${config.secretAccessKey}</Error>`)
		}
		res.end()
	})
	server.listen(0, '127.0.0.1')
	await once(server, 'listening')
	t.after(() => server.close())
	const parent = { ...config, endpoint: `http://127.0.0.1:${server.address().port}` }
	assert.equal((await checkParent(parent, false)).ok, true)
	assert.equal(requests[0][1].searchParams.get('prefix'), config.prefix)
	const failed = await checkParent(parent, true)
	assert.equal(failed.ok, false)
	assert.match(failed.message, /s3:GetObject/)
	assert.deepEqual(requests.map(([method]) => method), ['GET', 'GET', 'PUT', 'GET', 'DELETE'])
	const path = requests[2][1].pathname
	assert.match(path, /^\/parent\/site\/private\/probes\/[a-f0-9-]+$/)
	assert.equal(requests[3][1].pathname, path)
	assert.equal(requests[4][1].pathname, path)
	denyDelete = true
	const leftover = await checkParent(parent, true)
	assert.match(leftover.message, /s3:DeleteObject/)
	assert.notEqual(requests.at(-1)[1].pathname, path)
	assert(leftover.message.includes(requests.at(-1)[1].pathname.slice('/parent/'.length)))
	assert.doesNotMatch(JSON.stringify([failed, leftover]), /sensitive details|test-key-id|test-secret-key/)
})
