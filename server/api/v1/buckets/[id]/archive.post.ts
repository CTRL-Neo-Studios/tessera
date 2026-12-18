import { makeZip, predictLength } from 'client-zip'
import { and, eq } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { defineEventHandler, readBody, useRuntimeConfig } from 'nuxt/server'
import { bucketId, consoleSession, reject } from '../../../../storage/console'
import { authorizeScope } from '../../../../storage/objects'
import { readObject } from '../../../../storage/reads'
import { checkSelection, matchesSelection, selection } from '../../../../storage/selection'

const { object, objectRevision: revision } = schema

// Object keys are literal. Escape non-portable segments rather than interpreting them as paths.
function archivePath(key: string) {
	return key.split('/').map(part => !part || /^~|[. ]$|[\\:*?"<>|]|\p{Cc}/u.test(part)
		? `~${Buffer.from(part).toString('hex')}` : part).join('/')
}

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event, 'application/x-www-form-urlencoded')
	const scope = { bucketId: bucketId(event), actorId: user.id }
	const form = await readBody<{ selection?: unknown }>(event)
	if (typeof form?.selection !== 'string') reject(400, 'Invalid selection')
	let payload: unknown
	try {
		payload = JSON.parse(form.selection)
	} catch {
		reject(400, 'Invalid selection')
	}
	const parsed = selection.safeParse(payload)
	if (!parsed.success) reject(400, 'Invalid selection')
	const files = await db.transaction(async (tx) => {
		await authorizeScope(tx, scope, 'read')
		return tx.select({ key: object.key, etag: revision.etag, size: revision.size, checksum: revision.checksum, lastModified: revision.createdAt })
			.from(object).innerJoin(revision, eq(object.revisionId, revision.id))
			.where(and(eq(object.bucketId, scope.bucketId), matchesSelection(object.key, parsed.data))).orderBy(object.key).limit(10001)
	})
	if (files.length > 10000) reject(413, 'Select fewer than 10,001 files per archive')
	checkSelection(parsed.data.files, files)
	if (!files.length) reject(404, 'No files remain in the selected folders')
	const storage = useRuntimeConfig().storage
	const entries = files.map(file => ({ ...file, name: archivePath(file.key) }))
	async function* contents() {
		for (const entry of entries) {
			const { body } = await readObject(storage, scope, entry.key, null, event.req.signal, entry.checksum)
			if (!body) reject(502, 'File unavailable')
			yield { ...entry, input: body }
		}
	}
	const { headers } = event.res
	headers.set('Content-Disposition', 'attachment; filename="tessera-files.zip"')
	headers.set('Content-Type', 'application/zip')
	headers.set('Content-Length', String(predictLength(entries)))
	headers.set('X-Content-Type-Options', 'nosniff')
	return makeZip(contents())
})
