import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { and, eq, gt, isNotNull, isNull, not, or, sql, type SQL } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { useRuntimeConfig } from 'nuxt/server'
import { z } from 'zod'
import { suspended, type Transaction } from './allocations'
import { reject } from './console'

const { accessKey: key, bucket, bucketMember: member, user } = schema
type Bucket = typeof bucket.$inferSelect
type Credential = Pick<typeof key.$inferSelect, 'id' | 'actorId' | 'bucketId' | 'operations' | 'prefix' | 'expiresAt'>
type Issuance = Pick<Credential, 'operations' | 'prefix'> & { label: string, expiresAt?: Date | null, replaceId?: string }
const now = sql`clock_timestamp()`
export const credentialId = z.string().regex(/^TESS[A-F0-9]{20}$/)

let ring: Map<string, Buffer> | undefined
function encryptionKeys() {
	if (ring) return ring
	const { s3: { encryptionKeys, origin, region }, public: { siteUrl } } = useRuntimeConfig()
	if (typeof encryptionKeys !== 'string' || !/^[a-z0-9-]{1,63}$/.test(region)) return
	if (origin) {
		const url = URL.parse(origin)
		if (!url || url.origin !== origin.replace(/\/$/, '') || url.host === URL.parse(siteUrl)?.host
			|| (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))) return
	}
	const versions = new Map<string, Buffer>()
	for (const entry of encryptionKeys.split(',')) {
		const match = /^([\w.-]{1,64}):([\da-f]{64})$/i.exec(entry.trim())
		if (!match || versions.has(match[1]!)) return
		versions.set(match[1]!, Buffer.from(match[2]!, 'hex'))
	}
	ring = versions
	return ring
}

// Authenticate the immutable grant too, so swapping ciphertext or widening scope breaks verification.
function context(version: string, grant: Credential) {
	const { id, bucketId, actorId, operations, prefix, expiresAt } = grant
	return Buffer.from(JSON.stringify([version, id, bucketId, actorId, operations, prefix, expiresAt]))
}

export async function issueKey(tx: Transaction, bucketId: string, actorId: string, values: Issuance) {
	const active = encryptionKeys()?.entries().next().value
	if (!active) reject(503, 'S3 key encryption is not configured')
	const [version, encryptionKey] = active
	const { label, operations, prefix, expiresAt = null, replaceId } = values
	if (expiresAt && !(expiresAt.getTime() > Date.now())) reject(400, 'Choose a future expiry')
	if (replaceId) {
		const [rotated] = await tx.update(key).set({ revokedAt: now, reason: 'Rotated' })
			.where(and(eq(key.id, replaceId), eq(key.bucketId, bucketId), eq(key.actorId, actorId), isNull(key.revokedAt)))
			.returning({ id: key.id })
		if (!rotated) reject(404, 'Key not found or already revoked')
	}
	const id = `TESS${randomBytes(10).toString('hex').toUpperCase()}`
	const grant = { id, bucketId, actorId, operations, prefix, expiresAt }
	const secretAccessKey = randomBytes(30).toString('base64')
	const nonce = randomBytes(12)
	const cipher = createCipheriv('aes-256-gcm', encryptionKey, nonce)
	cipher.setAAD(context(version, grant))
	const envelope = Buffer.concat([nonce, cipher.update(secretAccessKey), cipher.final(), cipher.getAuthTag()])
	await tx.insert(key).values({ ...grant, label, encryptedSecret: `${version}:${envelope.toString('base64')}` })
	return { accessKeyId: id, secretAccessKey }
}

function valid(id: string) {
	return and(eq(key.id, id), isNull(key.revokedAt), or(isNull(key.expiresAt), gt(key.expiresAt, now)))
}

export async function lookupKey(id: string) {
	if (!credentialId.safeParse(id).success) return
	const versions = encryptionKeys()
	if (!versions) return
	const [row] = await db.select({ key, bucketName: bucket.name }).from(key)
		.innerJoin(bucket, eq(bucket.id, key.bucketId)).innerJoin(user, eq(user.id, key.actorId))
		.leftJoin(member, and(eq(member.bucketId, key.bucketId), eq(member.userId, key.actorId)))
		.where(and(valid(id), eq(user.emailVerified, true), not(suspended), or(eq(bucket.ownerId, key.actorId), isNotNull(member.userId))))
	if (!row) return
	const { encryptedSecret, actorId, bucketId, operations, prefix } = row.key
	const [version, payload] = encryptedSecret.split(':')
	const encryptionKey = version && versions.get(version)
	if (!version || !encryptionKey || !payload) return
	const envelope = Buffer.from(payload, 'base64')
	if (envelope.length !== 12 + 40 + 16) return
	const decipher = createDecipheriv('aes-256-gcm', encryptionKey, envelope.subarray(0, 12))
	decipher.setAAD(context(version, row.key))
	decipher.setAuthTag(envelope.subarray(-16))
	try {
		const secretAccessKey = decipher.update(envelope.subarray(12, -16), undefined, 'utf8') + decipher.final('utf8')
		return { accessKeyId: id, actorId, bucketId, bucketName: row.bucketName, operations, prefix, secretAccessKey, expiresAt: row.key.expiresAt }
	} catch {
		// A missing or incorrect decryption key must be indistinguishable from an unknown credential.
		return undefined
	}
}

export async function checkKey(tx: Transaction, id: string, bucketId: string, actorId: string, lock: boolean) {
	const query = tx.select({ id: key.id }).from(key).where(and(valid(id), eq(key.bucketId, bucketId), eq(key.actorId, actorId)))
	const [current] = await (lock ? query.for('share') : query)
	if (!current) reject(403, 'Invalid or expired access key')
}

export async function touchKey(id: string) {
	await db.update(key).set({ lastUsedAt: now }).where(valid(id))
}

function visible(current: Bucket, actorId: string) {
	return and(eq(key.bucketId, current.id), current.ownerId === actorId ? undefined : or(eq(key.actorId, actorId),
		sql`exists(select from ${member} where ${member.bucketId} = ${current.id} and ${member.userId} = ${actorId} and ${member.role} = 'manager')`))
}

function keyInfo(tx: Pick<Transaction, 'select'>, filter: SQL) {
	return tx.select({
		accessKeyId: key.id, label: key.label, userId: key.actorId, bucketId: key.bucketId, bucketName: bucket.name,
		operations: key.operations, prefix: key.prefix, expiresAt: key.expiresAt, lastUsedAt: key.lastUsedAt, revokedAt: key.revokedAt,
		reason: sql<string | null>`coalesce(${key.reason}, case when ${key.expiresAt} <= now() then 'Expired' end)`,
	}).from(key).innerJoin(bucket, eq(bucket.id, key.bucketId)).where(filter).orderBy(bucket.name, key.label, key.id)
}

export function s3Settings() {
	const { s3, public: { siteUrl } } = useRuntimeConfig()
	const endpoint = s3.origin ? URL.parse(s3.origin)?.origin ?? '' : `${siteUrl.replace(/\/+$/, '')}/api/v1/s3`
	return { endpoint, region: s3.region, configured: !!encryptionKeys() }
}

export async function bucketKeys(tx: Transaction, current: Bucket, actorId: string) {
	return { keys: await keyInfo(tx, visible(current, actorId)!), ...s3Settings() }
}

export async function userKeys(actorId: string) {
	return { keys: await keyInfo(db, eq(key.actorId, actorId)) }
}

export async function revokeKey(tx: Transaction, current: Bucket, actorId: string, id: string) {
	const [revoked] = await tx.update(key).set({ revokedAt: now, reason: 'Revoked' })
		.where(and(visible(current, actorId), eq(key.id, id), isNull(key.revokedAt))).returning({ accessKeyId: key.id })
	if (!revoked) reject(404, 'Key not found or already revoked')
	return revoked
}
