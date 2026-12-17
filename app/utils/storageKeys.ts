export type KeyImpact = { bucketId: string, userId?: string, role?: string } | { userId: string, bucketId?: never, role?: never }

export function keyOperations(role: string) {
	if (role === 'owner' || role === 'manager') return ['list', 'read', 'write', 'delete']
	if (role === 'contributor') return ['list', 'read', 'write']
	return ['list', 'read']
}

export function keyDate(value: string | null) {
	return value ? new Date(value).toLocaleString() : 'Never'
}
