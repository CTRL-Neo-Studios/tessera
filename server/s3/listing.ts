import { keySchema } from '../storage/access'
import { listParts } from '../storage/multipart'
import type { Scope } from '../storage/objects'
import { listObjects } from '../storage/reads'
import { fail } from './error'
import { algorithms, checksumHeader, escape, xml } from './xml'

export function integer(value: string, maximum: number) {
	if (!/^\d+$/.test(value) || Number(value) > maximum) fail(400, 'InvalidArgument')
	return Number(value)
}

function cursor(token: string) {
	const data = Buffer.from(token, 'base64url')
	const name = data.toString()
	if (data.toString('base64url') !== token || !Buffer.from(name).equals(data) || !keySchema.safeParse(name).success) fail(400, 'InvalidToken')
	return name
}

export async function listing(scope: Scope, bucket: string, query: URLSearchParams, prefix: string) {
	const token = query.get('continuation-token')
	const start = query.get('start-after')
	const after = token === null ? start ?? '' : cursor(token)
	const delimiter = query.get('delimiter') ?? ''
	const limit = integer(query.get('max-keys') ?? '1000', 1000)
	const encoding = query.get('encoding-type')
	if (encoding !== null && encoding !== 'url') fail(400, 'InvalidArgument')
	for (const value of [prefix, delimiter, after]) {
		if (value && !keySchema.safeParse(value).success) fail(400, 'InvalidArgument')
	}
	const encode = encoding ? encodeURIComponent : escape
	const { objects, prefixes, next } = await listObjects(scope, { prefix, after, delimiter, limit: limit || 1 })
	const more = limit > 0 && next !== null
	let body = `<Name>${bucket}</Name><Prefix>${encode(prefix)}</Prefix><KeyCount>${limit && objects.length + prefixes.length}</KeyCount><MaxKeys>${limit}</MaxKeys><IsTruncated>${more}</IsTruncated>`
	if (encoding) body += '<EncodingType>url</EncodingType>'
	if (delimiter) body += `<Delimiter>${encode(delimiter)}</Delimiter>`
	if (start !== null) body += `<StartAfter>${encode(start)}</StartAfter>`
	if (token !== null) body += `<ContinuationToken>${token}</ContinuationToken>`
	if (more) body += `<NextContinuationToken>${Buffer.from(next).toString('base64url')}</NextContinuationToken>`
	if (limit) {
		for (const item of objects) {
			body += `<Contents><Key>${encode(item.key)}</Key><LastModified>${item.createdAt.toISOString()}</LastModified><ETag>${escape(item.etag)}</ETag><Size>${item.size}</Size><StorageClass>STANDARD</StorageClass></Contents>`
		}
		for (const name of prefixes) body += `<CommonPrefixes><Prefix>${encode(name)}</Prefix></CommonPrefixes>`
	}
	return xml('ListBucketResult', body)
}

export async function partListing(scope: Scope, bucket: string, key: string, id: string, query: URLSearchParams) {
	const marker = integer(query.get('part-number-marker') ?? '0', 10000)
	const limit = integer(query.get('max-parts') ?? '1000', 1000)
	const parts = await listParts(scope, id)
	let count = 0
	let last = marker
	let body = `<Bucket>${bucket}</Bucket><Key>${escape(key)}</Key><UploadId>${id}</UploadId><PartNumberMarker>${marker}</PartNumberMarker><MaxParts>${limit}</MaxParts>`
	for (const part of parts) {
		if (part.partNumber <= marker) continue
		if (++count > limit) break
		last = part.partNumber
		body += `<Part><PartNumber>${last}</PartNumber><ETag>${escape(part.etag!)}</ETag><Size>${part.size}</Size>`
		for (const algorithm of algorithms) {
			const value = part.checksums[checksumHeader(algorithm)]
			if (value) body += `<Checksum${algorithm}>${escape(value)}</Checksum${algorithm}>`
		}
		body += '</Part>'
	}
	if (count > limit) body += `<NextPartNumberMarker>${last}</NextPartNumberMarker>`
	return xml('ListPartsResult', body + `<IsTruncated>${count > limit}</IsTruncated>`)
}
