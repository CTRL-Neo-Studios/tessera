import { bigint, boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { user } from '#auth/schema'

const bytes = () => bigint({ mode: 'number' }).notNull()

export const storageInstance = pgTable('storage_instance', {
	id: integer().primaryKey().default(1),
	instanceId: uuid().defaultRandom().notNull(),
	parentIdentity: text(),
	capacityBytes: bytes().default(0),
}, t => [
	check('singleton', sql`${t.id} = 1`),
	check('valid_capacity', sql`${t.capacityBytes} between 0 and 9007199254740991`),
])

export const storageAllocation = pgTable('storage_allocation', {
	userId: text().primaryKey().references(() => user.id, { onDelete: 'cascade' }),
	budgetBytes: bytes(),
	bucketLimit: integer().notNull(),
}, t => [
	check('valid_allocation', sql`${t.budgetBytes} between 0 and 9007199254740991 and ${t.bucketLimit} >= 0`),
])

export const bucket = pgTable('bucket', {
	id: uuid().primaryKey().defaultRandom(),
	name: text().notNull().unique(),
	ownerId: text().notNull().references(() => storageAllocation.userId, { onDelete: 'restrict' }),
	quotaBytes: bytes(),
	usedBytes: bytes().default(0),
	reservedBytes: bytes().default(0),
	objectCount: bigint({ mode: 'number' }).notNull().default(0),
}, t => [
	index('bucket_owner_idx').on(t.ownerId),
	check('valid_quota', sql`${t.quotaBytes} between 1 and 9007199254740991`),
	check('valid_usage', sql`${t.objectCount} >= 0 and ${t.usedBytes} >= 0 and ${t.reservedBytes} >= 0 and ${t.usedBytes} + ${t.reservedBytes} <= ${t.quotaBytes}`),
])

export const bucketMember = pgTable('bucket_member', {
	bucketId: uuid().notNull().references(() => bucket.id, { onDelete: 'cascade' }),
	userId: text().notNull().references(() => user.id, { onDelete: 'cascade' }),
	role: text({ enum: ['viewer', 'contributor', 'manager'] }).notNull(),
}, t => [
	primaryKey({ columns: [t.bucketId, t.userId] }),
	index('bucket_member_user_idx').on(t.userId),
	check('valid_role', sql`${t.role} in ('viewer', 'contributor', 'manager')`),
])

const attributes = {
	contentType: text().notNull(),
	metadata: jsonb().$type<Record<string, string>>().notNull(),
}
const instant = () => timestamp({ withTimezone: true })

// Revisions and cleanup survive logical bucket deletion for the recovery window.
export const objectRevision = pgTable('object_revision', {
	id: uuid().primaryKey(),
	bucketId: uuid().notNull(),
	key: text().notNull(),
	size: bytes(),
	etag: text().notNull(),
	checksum: text().notNull(),
	partSizes: integer().array(),
	...attributes,
	createdAt: instant().defaultNow().notNull(),
	retiredAt: instant(),
})

export const object = pgTable('object', {
	bucketId: uuid().notNull().references(() => bucket.id),
	key: text().notNull(),
	revisionId: uuid().notNull().unique().references(() => objectRevision.id),
}, t => [primaryKey({ columns: [t.bucketId, t.key] })])

// Keep issuer IDs for warnings and pending upload cleanup after an account is deleted.
export const accessKey = pgTable('access_key', {
	id: text().primaryKey(),
	bucketId: uuid().notNull().references(() => bucket.id, { onDelete: 'cascade' }),
	actorId: text().notNull(),
	label: text().notNull(),
	encryptedSecret: text().notNull(),
	operations: text({ enum: ['list', 'read', 'write', 'delete'] }).array().notNull(),
	prefix: text().notNull(),
	expiresAt: instant(),
	lastUsedAt: instant(),
	revokedAt: instant(),
	reason: text(),
}, t => [
	index('access_key_bucket_idx').on(t.bucketId),
	index('access_key_actor_idx').on(t.actorId),
	check('valid_operations', sql`cardinality(${t.operations}) > 0 and ${t.operations} <@ array['list','read','write','delete']`),
	check('valid_revocation', sql`(${t.revokedAt} is null) = (${t.reason} is null)`),
])

export const upload = pgTable('upload', {
	id: uuid().primaryKey().defaultRandom(),
	bucketId: uuid().notNull().references(() => bucket.id),
	key: text().notNull(),
	actorId: text().notNull(),
	accessKeyId: text().references(() => accessKey.id),
	baseRevisionId: uuid(),
	baseSize: bytes(),
	size: bytes(),
	reservedBytes: bytes(),
	...attributes,
	upstreamId: text(),
	initiating: boolean().notNull().default(false),
	busy: boolean().notNull().default(true),
	expiresAt: instant().notNull(),
}, t => [
	unique('one_writer_per_key').on(t.bucketId, t.key),
	index('upload_expiry_idx').on(t.expiresAt),
	check('valid_reservation', sql`${t.size} >= 0 and ${t.reservedBytes} = greatest(0, ${t.size} - ${t.baseSize})`),
])

export const uploadPart = pgTable('upload_part', {
	uploadId: uuid().notNull().references(() => upload.id, { onDelete: 'cascade' }),
	partNumber: integer().notNull(),
	size: bytes(),
	etag: text(),
	checksum: text(),
	checksums: jsonb().$type<Record<string, string>>().notNull().default({}),
	pendingUntil: instant(),
}, t => [primaryKey({ columns: [t.uploadId, t.partNumber] })])

export const storageCleanup = pgTable('storage_cleanup', {
	id: uuid().primaryKey(),
	bucketId: uuid().notNull(),
	upstreamId: text(),
	initiating: boolean().notNull(),
	runAfter: instant().notNull(),
	attempts: integer().notNull().default(0),
}, t => [index('storage_cleanup_due_idx').on(t.runAfter)])

// Local to a running installation. Never include its row in a portable backup.
export const storageActivation = pgTable('storage_activation', {
	id: integer().primaryKey().default(1),
	database: text().notNull().default(sql`current_database()`),
	relation: text().notNull().default(sql`to_regclass('public.storage_activation')::oid::text`),
	lastRevision: uuid(),
	nextCleanup: instant(),
	nextReconcile: instant(),
}, t => [check('singleton', sql`${t.id} = 1`)])

export const storageAudit = pgTable('storage_audit', {
	id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
	at: instant().notNull().defaultNow(),
	actorId: text(),
	action: text().notNull(),
	resource: text(),
	outcome: text().notNull(),
}, t => [index('storage_audit_action_idx').on(t.action, t.at)])
