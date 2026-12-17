// Node 24: node --expose-gc scripts/transfer.mjs with NUXT_STORAGE_* set for a test parent.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { createParent } from '../server/storage/parent.ts'

assert(globalThis.gc, 'Run with node --expose-gc scripts/transfer.mjs')
function required(name) {
	const key = `NUXT_STORAGE_${name}`
	assert(process.env[key], `Set ${key} for the test parent`)
	return process.env[key]
}

const config = {
	endpoint: required('ENDPOINT'),
	region: required('REGION'),
	bucket: required('BUCKET'),
	prefix: required('PREFIX'),
	accessKeyId: required('ACCESS_KEY_ID'),
	secretAccessKey: required('SECRET_ACCESS_KEY'),
}
const run = `transfer-${randomUUID()}`
const root = `${config.prefix.replace(/\/+$/, '')}/${run}`
const MiB = 1024 * 1024
const part = Buffer.alloc(5 * MiB)
let stage = 'parent configuration'

async function uploadObject(blob, path, size) {
	const hash = createHash('sha256')
	const parts = []
	let upload = await blob.createMultipartUpload(path)
	try {
		for (let offset = 0; offset < size; offset += part.length) {
			if (parts.length === 1) upload = await blob.resumeMultipartUpload(path, upload.uploadId)
			const number = parts.length + 1
			const bytes = part.subarray(0, size - offset).fill(number)
			hash.update(bytes)
			parts.push(await upload.uploadPart(number, bytes))
		}
		await upload.complete(parts)
	} catch (error) {
		await upload.abort()
		throw error
	}
	return hash.digest('hex')
}

async function download(driver, path, size, checksum, mode = 'full') {
	stage = `${size / MiB} MiB ${mode} download`
	const interrupt = mode === 'interrupted'
	const controller = new AbortController()
	const hash = createHash('sha256')
	let received = 0
	let nextGC = 4 * MiB
	// Let upload buffers go; V8's external counter can lag by one collection.
	await setImmediate()
	globalThis.gc()
	globalThis.gc()
	const baseline = process.memoryUsage()
	const peak = { rss: 0, arrayBuffers: 0, external: 0 }
	function sample() {
		const usage = process.memoryUsage()
		for (const key in peak) peak[key] = Math.max(peak[key], usage[key] - baseline[key])
	}

	const response = await driver.getStream(path, { signal: controller.signal })
	sample()
	assert.equal(response.status, 200)
	async function consume() {
		for await (const chunk of response.body) {
			received += chunk.byteLength
			hash.update(chunk)
			sample()
			if (interrupt && received >= MiB) controller.abort()
			// Sample before collection so short-lived HTTP buffers count towards the peak.
			if (received >= nextGC) {
				globalThis.gc()
				nextGC += 4 * MiB
			}
		}
	}
	if (interrupt) {
		await assert.rejects(consume(), { name: 'AbortError' })
		assert(received >= MiB && received < size)
	} else {
		await consume()
		assert.equal(received, size)
		assert.equal(hash.digest('hex'), checksum)
	}
	console.log(`${stage}: ${received} bytes, peak growth (bytes)`, peak)
	// RSS includes allocator retention. Gate on buffers, with a fixed budget independent of object size.
	assert(peak.arrayBuffers < 32 * MiB && peak.external < 32 * MiB)
}

async function prove({ blob, driver }) {
	const aborted = `${root}/aborted`
	const keys = [aborted]
	try {
		stage = 'multipart abort'
		const upload = await blob.createMultipartUpload(aborted)
		try {
			await upload.uploadPart(1, part)
		} finally {
			await upload.abort()
		}
		await assert.rejects(upload.uploadPart(2, 'x'), /NoSuchUpload|failed: 404/)
		assert.equal(await driver.head(aborted), null)

		for (const mib of [8, 32, 96]) {
			const size = mib * MiB
			const path = `${root}/${mib}`
			keys.push(path)
			stage = `${mib} MiB multipart upload and resume`
			const checksum = await uploadObject(blob, path, size)
			stage = `${mib} MiB range across part boundary`
			const start = part.length - 2
			const end = part.length + 2
			const range = await driver.getStream(path, { start, end })
			assert.equal(range.status, 206)
			assert.equal(range.headers.get('content-range'), `bytes ${start}-${end}/${size}`)
			assert.deepEqual(await range.bytes(), Uint8Array.of(1, 1, 2, 2, 2))
			await download(driver, path, size, checksum, 'interrupted')
			await download(driver, path, size, checksum)
			if (mib === 96) {
				stage = 'copy'
				const copy = `${root}/copy`
				keys.push(copy)
				await driver.copy(path, copy)
				await download(driver, copy, size, checksum, 'copy')
			}
		}
	} finally {
		const results = await Promise.allSettled(keys.map(key => blob.del(key)))
		if (results.some(result => result.status === 'rejected')) {
			console.error(`Cleanup failed; inspect ${run} under the test prefix`)
			process.exitCode = 1
		}
	}
}

try {
	await prove(createParent(config))
	if (!process.exitCode) console.log('Multipart, resume, abort, streaming, ranges, copy and cleanup passed')
} catch {
	// Provider errors can include signed request details or credentials.
	console.error(`Transfer proof failed during ${stage} (${run})`)
	process.exitCode = 1
}
