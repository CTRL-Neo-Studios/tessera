import { db } from 'hub:db'
import { defineEventHandler } from 'nuxt/server'
import { authorize } from '../../../../storage/access'
import { bucketId, consoleSession } from '../../../../storage/console'
import { bucketKeys } from '../../../../storage/keys'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const id = bucketId(event)
	return db.transaction(async (tx) => {
		const current = await authorize(tx, id, user.id, 'read')
		return bucketKeys(tx, current, user.id)
	}, { isolationLevel: 'repeatable read', accessMode: 'read only' })
})
