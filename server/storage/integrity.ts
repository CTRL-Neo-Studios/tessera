import { createHash } from 'node:crypto'
import type { Parent } from './namespace'

type Revision = { size: number, checksum: string, partSizes: number[] | null, etag: string }

// Hash binary part digests, not their hexadecimal representation or the provider's ETag.
function composite(count: number, sizeAt: (index: number) => number) {
	const hash = createHash('sha256')
	let part = createHash('sha256')
	let index = 0
	let remaining = sizeAt(index)
	return {
		update(chunk: Uint8Array) {
			while (index < count - 1 && chunk.byteLength >= remaining) {
				hash.update(part.update(chunk.subarray(0, remaining)).digest())
				chunk = chunk.subarray(remaining)
				remaining = sizeAt(++index)
				part = createHash('sha256')
			}
			part.update(chunk)
			remaining -= chunk.byteLength
		},
		digest(encoding: 'hex') {
			return hash.update(part.digest()).digest(encoding)
		},
	}
}

function checksums(count: number, { size, partSizes }: Revision) {
	if (partSizes !== null) {
		if (!count || partSizes.length !== count || partSizes.some((n, i) => !Number.isSafeInteger(n) || n < (i === count - 1 ? 0 : 1))
			|| partSizes.reduce((sum, n) => sum + n, 0) !== size) throw new Error('Invalid multipart lengths')
		return [composite(count, i => partSizes[i]!)]
	}
	if (!count) return [createHash('sha256')]
	if (count === 1) return [composite(1, () => size)]
	// Legacy revisions have no manifest. Try every compatible partition in a single GET.
	return [16, 8, 5].map(mib => mib * 1024 * 1024)
		.filter(width => width * (count - 1) <= size && size <= width * count)
		.map(width => composite(count, () => width))
}

export async function verifyBytes(driver: Parent['driver'], path: string, row: Revision): Promise<void> {
	const match = /^([a-f0-9]{64})(?:-([1-9]\d{0,4}))?$/.exec(row.checksum)
	const count = Number(match?.[2] ?? 0)
	if (!match || count > 10_000 || !Number.isSafeInteger(row.size) || row.size < 0) throw new Error('Invalid revision size or checksum')
	const hashes = checksums(count, row)
	const mismatch = count > 1 && row.partSizes === null
		? 'Legacy multipart checksum unverifiable. Restore the original part lengths and verify again.'
		: 'Object checksum mismatch'
	if (!hashes.length) throw new Error(mismatch)

	let response: Response
	try {
		response = await driver.getStream(path)
	} catch {
		throw new Error('Unable to read parent object')
	}
	const { body, headers } = response
	if (!body || headers.get('etag') !== row.etag || headers.get('content-length') !== String(row.size)
		|| headers.has('content-range') || headers.has('content-encoding')) {
		await body?.cancel().catch(() => {})
		throw new Error('Parent object length, encoding or ETag mismatch')
	}
	let received = 0
	try {
		const reader = body.getReader()
		while (true) {
			const { done, value } = await reader.read()
			if (done) break
			received += value.byteLength
			if (received > row.size) {
				await reader.cancel()
				break
			}
			for (const hash of hashes) hash.update(value)
		}
	} catch {
		throw new Error('Parent object stream interrupted')
	}
	if (received !== row.size) throw new Error('Object length mismatch')
	if (!hashes.some(hash => hash.digest('hex') === match[1])) throw new Error(mismatch)
}

// One snapshot for both offline recovery and live reconciliation. A released upload
// can leave a cleanup job with neither a revision nor a surviving bucket.
export const accountingIssues = `
with revisions as (
	select coalesce(o."bucketId", r."bucketId") as id,
		count(o."revisionId") as objects, sum(r.size) filter (where o."revisionId" is not null) as bytes,
		bool_or(r.id is null or r.size < 0 or (r."retiredAt" is null and o."revisionId" is null)) as unmapped,
		bool_or((r."retiredAt" is not null) <> (c.id is not null)
			or c."bucketId" <> r."bucketId" or c.initiating or c."upstreamId" is not null) as bad_cleanup
	from object_revision r
	full join "object" o on o."revisionId" = r.id and o."bucketId" = r."bucketId" and o.key = r.key and r."retiredAt" is null
	left join storage_cleanup c on c.id = r.id
	group by 1
)
select 'instance' as resource, 'Missing instance or member budgets exceed capacity' as issue
where not exists (select from storage_instance where id = 1 and "capacityBytes" >= (select coalesce(sum("budgetBytes"), 0) from storage_allocation))
union all
select a."userId", 'Owned quotas or bucket count exceed allocation'
from storage_allocation a join bucket b on b."ownerId" = a."userId"
group by a."userId" having sum(b."quotaBytes") > a."budgetBytes" or count(*) > a."bucketLimit"
union all
select b.id::text, 'Committed bytes or object count disagree with live revisions'
from bucket b left join revisions r on r.id = b.id
where b."usedBytes" <> coalesce(r.bytes, 0) or b."objectCount" <> coalesce(r.objects, 0)
union all
select id::text, 'Missing, mismatched or unmapped live revision' from revisions where unmapped
union all
select id::text, 'Revision retirement and cleanup job disagree' from revisions where bad_cleanup
union all
select b.id::text, 'Reserved bytes disagree with pending uploads'
from bucket b left join upload u on u."bucketId" = b.id
group by b.id having b."reservedBytes" <> coalesce(sum(u."reservedBytes"), 0)
union all
select distinct u."bucketId"::text, 'Upload base differs from current revision'
from upload u left join "object" o on o."bucketId" = u."bucketId" and o.key = u.key
left join object_revision r on r.id = o."revisionId"
where u."baseRevisionId" is distinct from o."revisionId" or u."baseSize" <> coalesce(r.size, 0)
union all
select distinct u."bucketId"::text, 'Upload ID already published or queued for cleanup'
from upload u where exists (select from object_revision r where r.id = u.id) or exists (select from storage_cleanup c where c.id = u.id)
union all
select distinct c."bucketId"::text, 'Malformed cleanup job' from storage_cleanup c
where (c.initiating and c."upstreamId" is not null) or c.attempts < 0
`
