export function useInstanceSettings() {
	const { data: member, error, refetch } = useMember()
	const sections = computed(() => [
		...(member.value?.operator ? [{
			label: 'Users', icon: 'i-lucide-users', to: '/settings/users',
			description: 'Manage account access, permissions and individual storage budgets.',
		}] : []),
		...(member.value?.canAllocate ? [{
			label: 'Allocations', icon: 'i-lucide-chart-pie', to: '/settings/allocations',
			description: 'Review instance capacity and assign storage budgets and bucket limits to users.',
		}] : []),
		...(member.value?.operator ? [{
			label: 'Parent storage', icon: 'i-lucide-hard-drive', to: '/settings/storage',
			description: 'Check the storage connection, run maintenance and review audit events.',
		}] : []),
	])
	return { member, error, refetch, sections }
}
