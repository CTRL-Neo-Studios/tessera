import { db } from 'hub:db'
import { useRuntimeConfig, type RequestEvent } from 'nuxt/server'
import { z } from 'zod'
import { attributes, keySchema } from '../storage/access'
import { abortUpload, completeUpload, putPart } from '../storage/multipart'
import { boundParent } from '../storage/namespace'
import { authorizeScope, copyObject, deleteObject, deleteObjects, type Scope } from '../storage/objects'
import { headObject, readObject } from '../storage/reads'
import { blocks, putObject, startUpload } from '../storage/writes'
import { verifyCompletion } from './completion'
import { fail } from './error'
import { integer, listing, partListing } from './listing'
import { payload } from './payload'
import type { authenticate } from './signature'
import { algorithms, checksumHeader, escape, parseManifest, xml } from './xml'

type Auth = Awaited<ReturnType<typeof authenticate>>

function decode(value: string) {
	try {
		return decodeURIComponent(value)
	} catch {
		fail(400, 'InvalidURI')
	}
}

function requireAccess(auth: Auth, operation: 'list' | 'read' | 'write' | 'delete', key?: string) {
	if (!auth.key.operations.includes(operation) || (key !== undefined && !key.startsWith(auth.key.prefix))) fail(403, 'AccessDenied')
}

function parameters(query: URLSearchParams, ...allowed: string[]) {
	for (const name of query.keys()) {
		if (name !== 'x-id' && !name.toLowerCase().startsWith('x-amz-') && !allowed.includes(name)) fail(501, 'NotImplemented')
	}
}

function fields(headers: Headers, key: string) {
	const metadata: Record<string, string> = Object.create(null)
	for (const [name, value] of headers) {
		if (name.startsWith('x-amz-meta-')) metadata[name.slice(11)] = value
	}
	const result = attributes.safeParse({ key, contentType: headers.get('content-type') ?? undefined, metadata })
	if (!result.success) fail(400, 'InvalidArgument')
	return result.data
}

async function download(event: RequestEvent, scope: Scope, key: string, checksum: string | null) {
	const { req } = event
	const head = req.method === 'HEAD'
	const item = head ? await headObject(scope, key) : await readObject(useRuntimeConfig().storage, scope, key, req.headers.get('range'), req.signal, checksum)
	if ('body' in item && !item.body) {
		event.res.headers.set('Content-Range', item.contentRange)
		fail(416, 'InvalidRange')
	}
	const range = 'contentRange' in item && item.contentRange
	const headers = new Headers({
		'Accept-Ranges': 'bytes', 'Content-Type': item.contentType, 'Content-Disposition': 'attachment',
		'Content-Length': String('length' in item ? item.length : item.size),
		'Last-Modified': item.createdAt.toUTCString(), 'ETag': item.etag,
	})
	for (const [name, value] of Object.entries(item.metadata)) headers.set(`x-amz-meta-${name}`, value)
	if (range) headers.set('Content-Range', range)
	else if (req.headers.get('x-amz-checksum-mode') === 'ENABLED' && !item.checksum.includes('-')) {
		headers.set('x-amz-checksum-sha256', Buffer.from(item.checksum, 'hex').toString('base64'))
	}
	return new Response('body' in item ? item.body : null, { headers, status: range ? 206 : 200 })
}

async function removeMany(auth: Auth, scope: Scope, data: ReturnType<typeof payload>) {
	const { rows, quiet } = await parseManifest(data, 'Delete')
	if (auth.payloadHash === 'UNSIGNED-PAYLOAD' && !auth.headers.has('content-md5') && !Object.keys(data.checksums).length) fail(400, 'MissingContentMD5')
	const keys = rows.map(({ Key }) => {
		if (!Key || !keySchema.safeParse(Key).success) fail(400, 'MalformedXML')
		requireAccess(auth, 'delete', Key)
		return Key
	})
	const busy = await deleteObjects(scope, keys)
	let body = ''
	for (const key of keys) {
		if (busy.has(key)) body += `<Error><Key>${escape(key)}</Key><Code>OperationAborted</Code></Error>`
		else if (!quiet) body += `<Deleted><Key>${escape(key)}</Key></Deleted>`
	}
	return xml('DeleteResult', body)
}

async function multipart(event: RequestEvent, auth: Auth, scope: Scope, key: string, data: ReturnType<typeof payload>) {
	const { query, key: { bucketName } } = auth
	const { method } = event.req
	const config = useRuntimeConfig().storage
	const destination = `<Bucket>${bucketName}</Bucket><Key>${escape(key)}</Key>`
	if (method === 'POST' && query.has('uploads')) {
		parameters(query, 'uploads')
		const { id } = await startUpload(await boundParent(config), scope, fields(auth.headers, key))
		return xml('InitiateMultipartUploadResult', `${destination}<UploadId>${id}</UploadId>`)
	}
	const id = query.get('uploadId')
	if (!id || !z.uuid().safeParse(id).success) fail(404, 'NoSuchUpload')
	if (method === 'GET') {
		parameters(query, 'uploadId', 'part-number-marker', 'max-parts')
		return partListing(scope, bucketName, key, id, query)
	}
	if (method === 'PUT') {
		parameters(query, 'uploadId', 'partNumber')
		const number = integer(query.get('partNumber') ?? '', 10000)
		if (!number) fail(400, 'InvalidPart')
		const part = await putPart(await boundParent(config), scope, id, number, data)
		if (!part) fail(400, 'InvalidPart')
		return new Response(null, { headers: { ETag: part.etag, ...data.checksums } })
	}
	parameters(query, 'uploadId')
	if (method === 'DELETE') {
		await abortUpload(scope, id)
		return new Response(null, { status: 204 })
	}
	if (method !== 'POST') fail(501, 'NotImplemented')
	const { rows } = await parseManifest(data, 'CompleteMultipartUpload')
	const parts = rows.map((row) => {
		const partNumber = integer(row.PartNumber ?? '', 10000)
		if (!row.ETag || !partNumber) fail(400, 'InvalidPart')
		const checksums: Record<string, string> = {}
		for (const algorithm of algorithms) {
			const value = row[`Checksum${algorithm}`]
			if (value !== undefined) checksums[checksumHeader(algorithm)] = value
		}
		return { partNumber, etag: row.ETag, checksums }
	})
	const result = await completeUpload(await boundParent(config), scope, id, parts, saved => verifyCompletion(auth.headers, saved))
	return xml('CompleteMultipartUploadResult', `${destination}<ETag>${escape(result.etag)}</ETag>`)
}

export async function dispatch(event: RequestEvent, auth: Auth, path: string) {
	const { key: credential, headers, query } = auth
	const { bucketName, bucketId, actorId, accessKeyId } = credential
	const { method } = event.req
	const slash = path.indexOf('/', 1)
	const bucket = decode(path.slice(1, slash < 0 ? undefined : slash))
	if (bucket !== bucketName && path !== '' && path !== '/') fail(403, 'AccessDenied')
	const key = slash < 0 ? '' : decode(path.slice(slash + 1))
	const scope = { bucketId, actorId, accessKeyId, key }
	const source = headers.get('x-amz-copy-source')
	if (source !== null && (method !== 'PUT' || !key || query.has('uploadId'))) fail(501, 'NotImplemented')
	for (const name of headers.keys()) {
		if (/^(?:if-|x-amz-(?:acl|grant-|tagging|server-side-encryption|object-lock|copy-source-|expected-bucket-owner))/.test(name)) fail(501, 'NotImplemented')
	}
	const data = payload(event, auth)
	const hasBody = (method === 'PUT' && source === null) || (method === 'POST' && (query.has('delete') || query.has('uploadId')))
	if (!hasBody) {
		if (data.size) fail(400, 'UnexpectedContent')
		if (data.body) for await (const _ of blocks(data, 0)) { /* verify empty stream framing */ }
	}
	if (!bucket || (!key && method === 'HEAD')) {
		parameters(query, 'prefix', 'max-buckets')
		if (!bucket && method !== 'GET') fail(501, 'NotImplemented')
		requireAccess(auth, 'list')
		await db.transaction(tx => authorizeScope(tx, scope, 'read'))
		if (bucket) return new Response(null)
		const match = bucketName.startsWith(query.get('prefix') ?? '')
		return xml('ListAllMyBucketsResult', `<Buckets>${match ? `<Bucket><Name>${bucketName}</Name></Bucket>` : ''}</Buckets>`)
	}
	if (!key) {
		if (method === 'GET' && query.get('list-type') === '2') {
			parameters(query, 'list-type', 'prefix', 'delimiter', 'continuation-token', 'start-after', 'encoding-type', 'max-keys')
			const prefix = query.get('prefix') ?? ''
			requireAccess(auth, 'list', prefix)
			return listing(scope, bucketName, query, prefix)
		}
		if (method === 'POST' && query.has('delete')) {
			parameters(query, 'delete')
			requireAccess(auth, 'delete')
			return removeMany(auth, scope, data)
		}
		fail(501, 'NotImplemented')
	}
	if (!keySchema.safeParse(key).success) fail(400, 'InvalidArgument')
	if (query.has('uploadId') || query.has('uploads')) {
		requireAccess(auth, 'write', key)
		return multipart(event, auth, scope, key, data)
	}
	if (method === 'GET') parameters(query, 'tessera-checksum')
	else parameters(query)
	if (method === 'GET' || method === 'HEAD') {
		requireAccess(auth, 'read', key)
		return download(event, scope, key, query.get('tessera-checksum'))
	}
	if (method === 'DELETE') {
		requireAccess(auth, 'delete', key)
		await deleteObject(scope, key)
		return new Response(null, { status: 204 })
	}
	if (method !== 'PUT') fail(501, 'NotImplemented')
	requireAccess(auth, 'write', key)
	const config = useRuntimeConfig().storage
	if (source !== null) {
		if (source.includes('?') || (headers.get('x-amz-metadata-directive') ?? 'COPY') !== 'COPY') fail(501, 'NotImplemented')
		const from = decode(source).replace(/^\//, '')
		if (!from.startsWith(`${bucket}/`)) fail(403, 'AccessDenied')
		const sourceKey = from.slice(bucket.length + 1)
		if (!keySchema.safeParse(sourceKey).success) fail(400, 'InvalidArgument')
		requireAccess(auth, 'read', sourceKey)
		const copied = await copyObject(await boundParent(config), scope, bucketId, sourceKey, key)
		return xml('CopyObjectResult', `<ETag>${escape(copied.etag)}</ETag><LastModified>${copied.createdAt.toISOString()}</LastModified>`)
	}
	const result = await putObject(await boundParent(config), scope, fields(headers, key), data)
	return new Response(null, { headers: { ETag: result.etag, ...data.checksums } })
}
