import { defineEventHandler, useRuntimeConfig } from 'nuxt/server'
import { z } from 'zod'
import { keySchema } from '../../../../storage/access'
import { bucketId, consoleSession, input } from '../../../../storage/console'
import { boundParent } from '../../../../storage/namespace'
import { copyObject } from '../../../../storage/objects'

const copy = z.strictObject({ sourceBucketId: z.uuid(), sourceKey: keySchema, key: keySchema })

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const scope = { bucketId: bucketId(event), actorId: user.id }
	const { sourceBucketId, sourceKey, key } = await input(event, copy)
	return copyObject(await boundParent(useRuntimeConfig().storage), scope, sourceBucketId, sourceKey, key)
})
