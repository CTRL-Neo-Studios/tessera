export function storageError(cause: unknown) {
	const failure = cause as { data?: { statusMessage?: string, statusText?: string }, statusMessage?: string, statusCode?: number }
	if (failure.statusCode === 429) return 'Too many requests. Wait a minute and try again.'
	return failure.data?.statusMessage || failure.data?.statusText || failure.statusMessage || 'Could not confirm this change. Reload to check before trying again.'
}
