import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { keySchema } from '../../../../storage/access'
import { bucketId, consoleSession, input } from '../../../../storage/console'
import { deleteFolder } from '../../../../storage/objects'

const folder = z.strictObject({ prefix: keySchema.refine(prefix => prefix.endsWith('/')) })

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const { prefix } = await input(event, folder)
	return deleteFolder({ bucketId: bucketId(event), actorId: user.id }, prefix)
})
