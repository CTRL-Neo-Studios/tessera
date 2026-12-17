import { db } from 'hub:db'
import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { authorize, keySchema } from '../../../../storage/access'
import { bucketId, consoleSession, input } from '../../../../storage/console'
import { credentialId, issueKey } from '../../../../storage/keys'

const issuance = z.strictObject({
	label: z.string().trim().min(1).max(100).regex(/^[^\0]+$/),
	operations: z.array(z.enum(['list', 'read', 'write', 'delete'])).min(1).max(4).refine(ops => new Set(ops).size === ops.length),
	prefix: z.union([z.literal(''), keySchema]).default(''),
	expiresAt: z.iso.datetime({ offset: true }).transform(value => new Date(value)).nullish(),
	replaceId: credentialId.optional(),
})

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const id = bucketId(event)
	const values = await input(event, issuance)
	const access = values.operations.includes('delete') ? 'delete' : values.operations.includes('write') ? 'write' : 'read'
	return db.transaction(async (tx) => {
		const current = await authorize(tx, id, user.id, access, true)
		return issueKey(tx, current.id, user.id, values)
	})
})
