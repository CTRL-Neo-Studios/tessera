import { defineEventHandler } from 'nuxt/server'
import { bucketId, consoleSession, input } from '../../../../storage/console'
import { deleteSelection } from '../../../../storage/objects'
import { selection } from '../../../../storage/selection'

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	return deleteSelection({ bucketId: bucketId(event), actorId: user.id }, await input(event, selection))
})
