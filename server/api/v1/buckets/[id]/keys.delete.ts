import { db } from 'hub:db'
import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { authorize } from '../../../../storage/access'
import { bucketId, consoleSession, input } from '../../../../storage/console'
import { credentialId, revokeKey } from '../../../../storage/keys'

const revocation = z.strictObject({ accessKeyId: credentialId })

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const id = bucketId(event)
	const { accessKeyId } = await input(event, revocation)
	return db.transaction(async (tx) => {
		const current = await authorize(tx, id, user.id, 'read', true)
		return revokeKey(tx, current, user.id, accessKeyId)
	})
})
