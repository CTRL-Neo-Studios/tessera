export function useInstanceAllocations() {
	const { user } = useUserSession()
	const { refetch: refreshBuckets } = useBucketDirectory()
	const request = useRequestFetch()
	const { data, error, refetch } = useQuery({
		key: () => ['allocations', user.value?.id ?? ''],
		query: () => request('/api/v1/storage/allocations'),
	})
	const editing = shallowRef<NonNullable<typeof data.value>['members'][number]>()

	function allocationSaved() {
		refetch()
		if (editing.value?.userId === user.value?.id) refreshBuckets()
	}

	return { data, error, refetch, editing, allocationSaved }
}
