export function useBucketDirectory() {
	const { user } = useUserSession()
	return useFetch('/api/v1/buckets', { key: `buckets:${user.value?.id}`, lazy: true })
}
