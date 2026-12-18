import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { bucketId, consoleSession, input } from '../../../../storage/console'
import { deleteSelection } from '../../../../storage/objects'
import { folderPrefix } from '../../../../storage/selection'

const folder = z.strictObject({ prefix: folderPrefix })

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const { prefix } = await input(event, folder)
	return deleteSelection({ bucketId: bucketId(event), actorId: user.id }, { files: [], folders: [prefix] })
})
