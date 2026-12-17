import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { RequestEvent } from 'nuxt/server'
import { lookupKey, touchKey } from '../storage/keys'
import { fail } from './error'

const algorithm = 'AWS4-HMAC-SHA256'
const clockSkew = 15 * 60_000
const headerName = /^[!#$%&'*+.^_`|~a-z0-9-]+$/
const authParam = /^X-Amz-(?:Algorithm|Credential|Date|Expires|SignedHeaders|Signature)$/

export function encode(value: string) {
	return encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

function decode(value: string) {
	try {
		return decodeURIComponent(value)
	} catch {
		fail(400, 'InvalidURI')
	}
}

function requestTarget(target: string, original: Headers, presigned: boolean) {
	if (!target.startsWith('/') || /[\s#]/.test(target)) fail(400, 'InvalidURI')
	const mark = target.indexOf('?')
	// S3 signs the original escaped path, including the mount, dot segments and repeated slashes.
	const path = mark < 0 ? target : target.slice(0, mark)
	const raw = mark < 0 ? '' : target.slice(mark + 1)
	const query = new URLSearchParams()
	const seen = new Set<string>()
	const pairs: [string, string][] = []
	let headers = original
	// Parse once for both signing and dispatch. Unlike form data, '+' means a literal plus.
	for (const field of raw ? raw.split('&') : []) {
		const equal = field.indexOf('=')
		const name = decode(equal < 0 ? field : field.slice(0, equal))
		const value = equal < 0 ? '' : decode(field.slice(equal + 1))
		const lower = name.toLowerCase()
		if (!name || seen.has(lower)) fail(400, 'InvalidRequest', 'Invalid or duplicate query parameter')
		seen.add(lower)
		query.append(name, value)
		if (lower.startsWith('x-amz-')) {
			if (!presigned || !headerName.test(lower) || original.has(lower)) fail(400, 'InvalidRequest')
			if (!authParam.test(name)) {
				if (/[^\t\x20-\x7e]/.test(value)) fail(400, 'InvalidArgument')
				if (headers === original) headers = new Headers(original)
				headers.set(lower, value)
			}
		}
		if (name !== 'X-Amz-Signature') pairs.push([encode(name), encode(value)])
	}
	pairs.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
	const canonicalQuery = pairs.map(([name, value]) => `${name}=${value}`).join('&')
	return { path, query, canonicalQuery, headers }
}

function canonicalHeaders(original: Headers, signed: string) {
	const names = signed.split(';')
	const included = new Set(names)
	const host = original.get('host')
	if (!included.has('host') || !host || /[\s,]/.test(host)) fail(400, 'InvalidRequest')
	for (const name of original.keys()) {
		// The final canonical line already signs x-amz-content-sha256.
		if (name === 'x-amz-content-sha256' || name === 'x-amz-user-agent') continue
		if ((name.startsWith('x-amz-') || name === 'content-md5') && !included.has(name)) {
			fail(403, 'AccessDenied', 'A required header was not signed')
		}
	}
	return names.map((name, index) => {
		if (!headerName.test(name) || (index && names[index - 1]! >= name)) fail(400, 'InvalidRequest')
		const value = original.get(name)
		if (value === null) fail(403, 'SignatureDoesNotMatch')
		return `${name}:${value.trim().replace(/[ \t]+/g, ' ')}\n`
	}).join('')
}

function checkTime(timestamp: string, expires: string | null, malformed: string) {
	if (!/^\d{8}T\d{6}Z$/.test(timestamp)) fail(400, malformed)
	const iso = `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 11)}:${timestamp.slice(11, 13)}:${timestamp.slice(13, 15)}.000Z`
	const time = Date.parse(iso)
	if (!Number.isFinite(time) || new Date(time).toISOString() !== iso) fail(400, malformed)
	const age = Date.now() - time
	if (age < -clockSkew || (expires === null && age > clockSkew)) fail(403, 'RequestTimeTooSkewed')
	if (expires !== null) {
		if (!/^[1-9]\d{0,5}$/.test(expires) || Number(expires) > 604800) fail(400, malformed)
		if (age >= Number(expires) * 1000) fail(403, 'AccessDenied', 'Request has expired')
	}
}

export async function authenticate(event: RequestEvent, target: string, region: string) {
	const original = event.req.headers
	const authorization = original.get('authorization')
	const presigned = authorization === null
	const { path, query, canonicalQuery, headers } = requestTarget(target, original, presigned)
	const malformed = presigned ? 'AuthorizationQueryParametersError' : 'AuthorizationHeaderMalformed'
	if (headers.has('x-amz-security-token')) fail(403, 'InvalidToken')
	let credential: string, signed: string, signature: string, timestamp: string
	if (presigned) {
		if (query.get('X-Amz-Algorithm') !== algorithm) fail(403, 'AccessDenied')
		credential = query.get('X-Amz-Credential') ?? ''
		signed = query.get('X-Amz-SignedHeaders') ?? ''
		signature = query.get('X-Amz-Signature') ?? ''
		timestamp = query.get('X-Amz-Date') ?? ''
	} else {
		const match = /^AWS4-HMAC-SHA256 Credential=([^, ]+),\s*SignedHeaders=([^, ]+),\s*Signature=(\S+)$/.exec(authorization)
		if (!match) fail(400, malformed)
		credential = match[1]!
		signed = match[2]!
		signature = match[3]!
		timestamp = original.get('x-amz-date') ?? ''
	}
	if (!/^[a-f0-9]{64}$/.test(signature)) fail(403, 'SignatureDoesNotMatch')
	checkTime(timestamp, presigned ? query.get('X-Amz-Expires') ?? '' : null, malformed)
	const id = credential.split('/', 1)[0]!
	const scope = `${timestamp.slice(0, 8)}/${region}/s3/aws4_request`
	if (!/^[A-Za-z0-9_-]+$/.test(id) || credential !== `${id}/${scope}`) fail(400, malformed)
	const payloadHash = headers.get('x-amz-content-sha256') ?? (presigned ? 'UNSIGNED-PAYLOAD' : '')
	if (!payloadHash) fail(400, 'InvalidRequest', 'Missing x-amz-content-sha256')
	const canonical = [event.req.method, path, canonicalQuery, canonicalHeaders(original, signed), signed, payloadHash].join('\n')
	const hash = createHash('sha256').update(canonical).digest('hex')
	const found = await lookupKey(id)
	if (!found) fail(403, 'InvalidAccessKeyId')
	const { secretAccessKey, ...key } = found
	let signingKey: string | Buffer = `AWS4${secretAccessKey}`
	for (const part of scope.split('/')) signingKey = createHmac('sha256', signingKey).update(part).digest()
	const expected = createHmac('sha256', signingKey).update([algorithm, timestamp, scope, hash].join('\n')).digest()
	if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) fail(403, 'SignatureDoesNotMatch')
	await touchKey(id)
	return { key, path, query, payloadHash, headers }
}
