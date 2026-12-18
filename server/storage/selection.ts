import { inArray, or, sql } from 'drizzle-orm'
import type { schema } from 'hub:db'
import { z } from 'zod'
import { keySchema } from './access'
import { reject } from './console'

export const folderPrefix = keySchema.refine(prefix => prefix.endsWith('/'))
export const selection = z.strictObject({
	files: z.array(z.strictObject({ key: keySchema, etag: z.string().min(1).max(258) })).max(50),
	folders: z.array(folderPrefix).max(50),
}).refine(({ files, folders }) => files.length + folders.length > 0 && files.length + folders.length <= 50)
export type Selection = z.infer<typeof selection>

export function matchesSelection(column: typeof schema.object.key | typeof schema.upload.key, { files, folders }: Selection) {
	return or(inArray(column, files.map(file => file.key)), ...folders.map(prefix => sql`starts_with(${column}, ${prefix})`))
}

export function checkSelection(files: Selection['files'], current: Selection['files']) {
	if (files.some(file => !current.some(row => row.key === file.key && row.etag === file.etag))) {
		reject(412, 'A selected file changed or was removed. Refresh and select again.')
	}
}
