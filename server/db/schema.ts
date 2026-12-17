import { bigint, check, index, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { user } from '#auth/schema'

const bytes = () => bigint({ mode: 'number' }).notNull()

export const storageInstance = pgTable('storage_instance', {
	id: integer().primaryKey().default(1),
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
