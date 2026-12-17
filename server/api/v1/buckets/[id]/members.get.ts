import { defineEventHandler } from 'nuxt/server'
import { listMembers } from '../../../../storage/buckets'
import { bucketId, consoleSession } from '../../../../storage/console'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	return listMembers(bucketId(event), user.id)
})
