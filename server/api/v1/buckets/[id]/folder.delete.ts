import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { keySchema } from '../../../../storage/access'
import { bucketId, consoleSession, input } from '../../../../storage/console'
import { deleteObjects } from '../../../../storage/objects'
import { listObjects } from '../../../../storage/reads'

const folder = z.strictObject({ prefix: keySchema.refine(prefix => prefix.endsWith('/')) })

// Deletes every file under the prefix, one page per transaction. The cursor only moves forward, so files
// written behind it during the run survive, and files with an upload in progress are kept and counted.
export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const { prefix } = await input(event, folder)
	const scope = { bucketId: bucketId(event), actorId: user.id }
	let after = ''
	let deleted = 0
	let busy = 0
	for (;;) {
		const page = await listObjects(scope, { prefix, after, limit: 1000 })
		const keys = page.objects.map(file => file.key)
		if (keys.length) {
			const kept = (await deleteObjects(scope, keys)).size
			deleted += keys.length - kept
			busy += kept
		}
		if (!page.next) return { deleted, busy }
		after = page.next
	}
})
