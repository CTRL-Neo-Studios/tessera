import { randomUUID } from 'node:crypto'
import { createParent, ParentConfigError } from './parent.ts'

const permissions = {
	list: 's3:ListBucket',
	write: 's3:PutObject',
	read: 's3:GetObject',
	delete: 's3:DeleteObject',
}

function failure(step: keyof typeof permissions, error: unknown) {
	// Driver errors may contain the provider's entire XML response. Never relay it.
	const status = error instanceof Error && /^S3 \w+ failed: (\d{3})\b/.exec(error.message)?.[1]
	if (status === '401' || status === '403') return `Access denied during ${step}. Check credentials, region and ${permissions[step]}.`
	if (status === '404') return `Not found during ${step}. Check the bucket and prefix.`
	return `Could not ${step}. Check endpoint, region and provider availability.`
}

export async function checkParent(config: Parameters<typeof createParent>[0], probe: boolean) {
	let parent
	try {
		parent = createParent(config, 10_000)
	} catch (error) {
		return { ok: false, location: null, message: error instanceof ParentConfigError ? error.message : 'Unable to initialize parent storage.' }
	}
	const { blob, location } = parent
	const { prefix } = location
	try {
		await blob.list({ prefix, limit: 1 })
	} catch (error) {
		return { ok: false, location, message: failure('list', error) }
	}
	if (!probe) return { ok: true, location, message: 'Prefix accessible. Write access not tested.' }

	const path = `${prefix}probes/${randomUUID()}`
	const value = randomUUID()
	let step: 'write' | 'read' = 'write'
	let message = ''
	try {
		await blob.put(path, value, { access: 'private', contentType: 'text/plain' })
		step = 'read'
		const result = await blob.get(path)
		if (await result?.text() !== value) message = 'The test object did not match the uploaded content.'
	} catch (error) {
		message = failure(step, error)
	} finally {
		// A timed-out PUT may have reached the provider.
		try {
			await blob.del(path)
		} catch (error) {
			message = `${message} ${failure('delete', error)} Check for a leftover object at ${path}.`.trim()
		}
	}
	return { ok: !message, location, message: message || 'List, write, read and delete checks passed.' }
}
