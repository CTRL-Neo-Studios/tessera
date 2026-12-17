// Run offline against a new database restored without storage_activation data.
import { randomUUID } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import postgres from 'postgres'
import { z } from 'zod'
import { decryptKey, parseKeyRing } from '../server/storage/envelope.ts'
import { accountingIssues, verifyBytes } from '../server/storage/integrity.ts'
import { createParent } from '../server/storage/parent.ts'

const env = process.env
const [, , action, confirmation] = process.argv
let stage = 'Check DATABASE_URL and the private parent configuration.'
let sql

function requireThat(condition, message) {
	if (!condition) {
		stage = message
		throw new Error(message)
	}
}

async function checkUsage(tx) {
	stage = 'Check accounting and database migrations.'
	const [issue] = await tx.unsafe(`select * from (${accountingIssues}) issues limit 1`)
	if (issue) requireThat(false, `Accounting mismatch: ${issue.issue} (${issue.resource}).`)
}

async function quarantine(tx, location) {
	stage = 'Use a new recovery email and a 24–128 character recovery password.'
	const email = z.email().parse(env.TESSERA_RECOVERY_EMAIL).toLowerCase()
	const password = await hashPassword(z.string().min(24).max(128).parse(env.TESSERA_RECOVERY_PASSWORD))
	const operator = randomUUID()
	stage = 'Could not quarantine old identities or bootstrap the new operator. Check that the recovery email is unused.'
	// A backup cannot know who was offboarded later. No restored principal is trusted.
	await tx`update access_key set "revokedAt" = now(), reason = 'Backup restored' where "revokedAt" is null`
	await tx`delete from session`
	await tx`delete from verification`
	await tx`delete from passkey`
	await tx`delete from account`
	await tx`delete from isometry_user_permission`
	await tx`delete from bucket_member`
	await tx`update "user" set banned = true, "banExpires" = null, "banReason" = 'Backup restored', role = 'user'`
	await tx`insert into "user" (id, name, email, "emailVerified", role, "updatedAt")
		values (${operator}, 'Recovery operator', ${email}, true, 'user', now())`
	await tx`insert into account (id, "accountId", "providerId", "userId", password, "updatedAt")
		values (${randomUUID()}, ${operator}, 'credential', ${operator}, ${password}, now())`

	// Only committed objects are copied. Upload handles belong to the old parent, never the clone.
	await tx`delete from upload`
	await tx`update bucket set "reservedBytes" = 0 where "reservedBytes" <> 0`
	await tx`delete from storage_cleanup j where not exists (select from object_revision r where r.id = j.id)`
	await tx`update storage_cleanup set "runAfter" = greatest("runAfter", now() + interval '7 days'), attempts = 0`
	await tx`update storage_instance set "parentIdentity" = ${JSON.stringify(location)}`
	await checkUsage(tx)
	const [unsafe] = await tx`select 1 from access_key where "revokedAt" is null
		union all select 1 from "user" where id <> ${operator} and (banned is not true or "banExpires" is not null)
		union all select 1 from session union all select 1 from bucket_member union all select 1 from isometry_user_permission
		union all select 1 from verification union all select 1 from passkey union all select 1 from account where "userId" <> ${operator}`
	requireThat(!unsafe, 'Restored access was not fully revoked.')
	stage = 'Could not commit activation.'
	await tx`insert into storage_audit (action, resource, outcome) values ('storage:restore', ${operator}, 'ok')`
	await tx`insert into storage_activation default values`
	return operator
}

try {
	requireThat(!action || (action === '--activate' && confirmation && process.argv.length === 4), 'Usage: node scripts/recover.mjs [--activate INSTANCE_ID]')
	requireThat(env.DATABASE_URL, stage)
	const { driver, location } = createParent({
		endpoint: env.NUXT_STORAGE_ENDPOINT, region: env.NUXT_STORAGE_REGION, bucket: env.NUXT_STORAGE_BUCKET,
		prefix: env.NUXT_STORAGE_PREFIX, accessKeyId: env.NUXT_STORAGE_ACCESS_KEY_ID, secretAccessKey: env.NUXT_STORAGE_SECRET_ACCESS_KEY,
	}, 60_000)
	sql = postgres(env.DATABASE_URL, { max: 1, onnotice: () => {} })
	const operator = await sql.begin('isolation level repeatable read', async (tx) => {
		stage = 'Check the isolated database and recovery migration.'
		await tx`lock table storage_activation in share row exclusive mode`
		const [active] = await tx`select id from storage_activation`
		requireThat(!active, 'Refusing an active database. Restore a backup excluding storage_activation data.')
		const [settings] = await tx`select * from storage_instance where id = 1`
		requireThat(settings?.parentIdentity, 'The backup must have a bound parent.')
		const prior = JSON.parse(settings.parentIdentity)
		requireThat(location.endpoint !== prior.endpoint || location.bucket !== prior.bucket ||
			(!location.prefix.startsWith(prior.prefix) && !prior.prefix.startsWith(location.prefix)), 'Use a separate, non-overlapping parent namespace.')
		const id = settings.instanceId
		requireThat(!action || confirmation === id, 'Instance ID confirmation does not match.')
		stage = 'Missing or conflicting instance marker. Check the restored parent and credentials.'
		requireThat(await driver.matches(`${location.prefix}.tessera`, id), stage)
		await checkUsage(tx)
		const ring = parseKeyRing(env.NUXT_S3_ENCRYPTION_KEYS ?? '')
		let keys = 0, files = 0, bytes = 0n
		stage = 'Check the backed-up S3 encryption keys and credential integrity.'
		for await (const batch of tx`select * from access_key where "revokedAt" is null and ("expiresAt" is null or "expiresAt" > now())`.cursor(100)) {
			for (const grant of batch) {
				requireThat(ring && decryptKey(ring, grant), stage)
				keys++
			}
		}
		for await (const batch of tx`select r.id, r."bucketId", r.size, r.etag, r.checksum, r."partSizes"
			from object_revision r join object o on o."revisionId" = r.id`.cursor(32)) {
			for (const row of batch) {
				stage = `Cannot verify revision ${row.id}. Check bytes, ETag, checksum and multipart boundaries.`
				await verifyBytes(driver, `${location.prefix}objects/${row.bucketId}/${row.id}`, { ...row, size: Number(row.size) })
				files++
				bytes += BigInt(row.size)
			}
		}
		console.log(`Verified instance ${id}: ${files} objects, ${bytes} bytes, ${keys} active key envelopes; accounting matches.`)
		if (action) return quarantine(tx, location)
	})
	console.log(operator ? `Activated. Old access revoked. Set NUXT_ISOMETRY_ADMIN_USER_IDS='["${operator}"]'` : 'Still locked. Activation will revoke all prior access and discard pending uploads.')
} catch {
	console.error(`Recovery stopped. ${stage}`)
	process.exitCode = 1
} finally {
	await sql?.end()
}
