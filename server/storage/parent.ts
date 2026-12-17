import { createBlobStorage } from '@nuxthub/core/blob'
import { createDriver } from '@nuxthub/core/blob/drivers/s3'
import { z } from 'zod'

const settings = z.object({
	endpoint: z.string().refine((value) => {
		if (!URL.canParse(value)) return false
		const url = new URL(value)
		if (value !== url.origin && value !== `${url.origin}/`) return false
		return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
	}).transform(value => new URL(value).origin),
	region: z.string().regex(/^[a-z0-9-]+$/),
	bucket: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/).refine(value => !value.includes('..')),
	prefix: z.string().max(512).regex(/^(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*\/)+$/),
	accessKeyId: z.string().regex(/^\S+$/),
	secretAccessKey: z.string().regex(/^\S+$/),
})

export class ParentConfigError extends Error {}

export function createParent(config: z.input<typeof settings>, requestTimeoutMs?: number) {
	const parsed = settings.safeParse(config)
	if (!parsed.success) {
		const fields = new Set(parsed.error.issues.map(issue => issue.path[0]))
		throw new ParentConfigError(`Check parent storage settings: ${[...fields].join(', ')}.`)
	}
	const { prefix, ...options } = parsed.data
	const driver = createDriver({ ...options, requestTimeoutMs })
	const { endpoint, region, bucket } = options
	return { blob: createBlobStorage(driver), driver, location: { endpoint, region, bucket, prefix } }
}
