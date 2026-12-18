declare module '@pinia/colada' {
	interface TypesConfig {
		// $fetch rejects with a FetchError and queries may throw createError(); both carry the status.
		defaultError: Error & { statusCode?: number }
	}
}

// The sidebar and pages share these entries: navigation renders from cache while stale data revalidates.
export function useBucketDirectory() {
	const { user } = useUserSession()
	const request = useRequestFetch()
	return useQuery({ key: () => ['buckets', user.value?.id ?? ''], query: () => request('/api/v1/buckets') })
}

export function useMember() {
	const { user } = useUserSession()
	const request = useRequestFetch()
	return useQuery({ key: () => ['me', user.value?.id ?? ''], query: () => request('/api/v1/users/me') })
}
