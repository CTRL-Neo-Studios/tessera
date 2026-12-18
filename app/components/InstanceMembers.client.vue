<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'

const props = defineProps<{ self: string }>()
const client = useAuthClient()!
const { data: allocations, error, refetch, editing, allocationSaved } = useInstanceAllocations()
const limit = 20
const page = ref(1)
// Sorted and paged by the auth server, so only account fields are sortable; budgets sort under Allocations.
const sorting = ref([{ id: 'createdAt', desc: true }])
watch(sorting, () => { page.value = 1 })
const { data, status, refresh } = await useAsyncData('members', async () => {
	const [sort = { id: 'createdAt', desc: true }] = sorting.value
	const result = await client.admin.listUsers({ query: {
		limit, offset: (page.value - 1) * limit, sortBy: sort.id, sortDirection: sort.desc ? 'desc' : 'asc',
	} })
	if (result.error) throw createError({ statusCode: result.error.status })
	return result.data
}, { watch: [page, sorting], server: false })
const byId = computed(() => new Map(allocations.value?.members.map(member => [member.userId, member])))
const rows = computed(() => data.value?.users.map(user => ({ ...user, member: byId.value.get(user.id) })) ?? [])
type Row = typeof rows.value[number]
const columns: TableColumn<Row>[] = [
	{ accessorKey: 'name', ...sortable<Row>('Name') },
	{ accessorKey: 'email', ...sortable<Row>('Email'), meta: { class: { td: 'min-w-52 whitespace-normal wrap-anywhere' } } },
	{ id: 'status', header: 'Status' },
	{ id: 'budget', header: 'Budget' },
	{ accessorKey: 'createdAt', ...sortable<Row>('Joined') },
	{ id: 'actions', meta: { class: { td: 'text-end' } } },
]
const grants = [
	{ field: 'canCreate', permission: 'buckets.create', label: 'Create buckets', detail: 'Creation also requires a budget and a free bucket slot. Revoking permission leaves existing buckets in place.' },
	{ field: 'canAllocate', permission: 'allocations.manage', label: 'Manage allocations', detail: 'This lets the user see all budgets and set limits for other accounts. It does not grant access to bucket contents.' },
] as const
type Member = NonNullable<typeof editing.value>
type Grant = typeof grants[number]
const permissionChange = shallowRef<{ member: Member, grant: Grant, enabled: boolean }>()
const accessChange = shallowRef<Member>()

function userMenu(member: Member): DropdownMenuItem[] {
	const items: DropdownMenuItem[] = [
		{ label: 'Edit allocation', icon: 'i-lucide-chart-pie', onSelect: () => { editing.value = member } },
	]
	if (member.operator || member.userId === props.self) return items
	items.push({ type: 'separator' })
	for (const grant of grants) {
		const enabled = !member[grant.field]
		items.push({
			label: `${enabled ? 'Grant' : 'Revoke'}: ${grant.label}`, icon: enabled ? 'i-lucide-plus' : 'i-lucide-minus',
			onSelect: () => { permissionChange.value = { member, grant, enabled } },
		})
	}
	items.push({ type: 'separator' }, {
		label: member.suspended ? 'Restore account' : 'Suspend account', icon: member.suspended ? 'i-lucide-user-check' : 'i-lucide-ban',
		color: member.suspended ? 'neutral' : 'error', onSelect: () => { accessChange.value = member },
	})
	return items
}

function setGrant() {
	const { member, grant, enabled } = permissionChange.value!
	return $fetch('/api/isometry/user-permissions', {
		method: enabled ? 'POST' : 'DELETE', body: { userId: member.userId, permission: grant.permission },
	})
}

async function setSuspended() {
	const { userId, suspended } = accessChange.value!
	const result = suspended ? await client.admin.unbanUser({ userId }) : await client.admin.banUser({ userId })
	if (result.error) throw createError({ statusMessage: 'Access change denied. Operators cannot be suspended.' })
}
</script>

<template>
	<section class="@container" aria-labelledby="instance-members">
		<header class="caption mb-3 flex items-center gap-3">
			<i class="dia" /><h2 id="instance-members" class="caption">Instance users</h2><i class="dots" /><span v-if="data" class="text-highlighted">{{ data.total }}</span>
		</header>
		<div class="text-sm">
			<p v-if="status === 'error'" role="alert">Could not load users. <UButton variant="link" label="Retry" @click="refresh()" /></p>
			<p v-else-if="error" role="alert">Could not load user permissions. <UButton variant="link" label="Retry" @click="refetch()" /></p>
			<p v-else-if="!allocations" role="status">Loading users…</p>
			<p v-else-if="!allocations.operator" role="alert">Only operators can manage users.</p>
			<template v-else>
				<UTable
					v-model:sorting="sorting" :data="rows" :columns="columns" :sorting-options="{ manualSorting: true }"
					:loading="status === 'pending'" empty="No users." class="sheet"
				>
					<template #name-cell="{ row }">
						<span class="font-medium text-highlighted">{{ row.original.name }}</span> <span v-if="row.original.id === self" class="caption">You</span>
					</template>
					<template #status-cell="{ row: { original: user } }">
						<template v-if="user.member">
							<p class="flex items-center gap-1.5" :class="{ 'text-error': user.member.suspended }">
								<UIcon :name="user.member.suspended ? 'i-lucide-ban' : user.emailVerified ? 'i-lucide-circle-check' : 'i-lucide-clock'" class="shrink-0" />
								{{ user.member.suspended ? 'Suspended' : user.emailVerified ? 'Verified' : 'Awaiting verification' }}
							</p>
							<p v-if="user.member.operator" class="text-muted">Operator</p>
							<p v-else class="text-muted">{{ user.member.canCreate ? 'Can create buckets' : 'Cannot create buckets' }}{{ user.member.canAllocate ? ' · Manages allocations' : '' }}</p>
						</template>
					</template>
					<template #budget-cell="{ row: { original: user } }">
						<template v-if="user.member">
							{{ storageSize(user.member.budgetBytes) }}
							<span class="block text-muted">{{ user.member.bucketCount }} / {{ user.member.bucketLimit }} slots used</span>
						</template>
					</template>
					<template #createdAt-cell="{ row }">
						<time :datetime="new Date(row.original.createdAt).toISOString()">{{ new Date(row.original.createdAt).toLocaleDateString() }}</time>
					</template>
					<template #actions-cell="{ row: { original: user } }">
						<UDropdownMenu v-if="user.member" :items="userMenu(user.member)" :content="{ align: 'end' }">
							<UButton icon="i-lucide-ellipsis" color="neutral" variant="ghost" :aria-label="`User actions for ${user.email}`" />
						</UDropdownMenu>
						<UButton v-else label="Refresh permissions" variant="link" @click="refetch()" />
					</template>
				</UTable>
				<UPagination v-if="data && data.total > limit" v-model:page="page" :items-per-page="limit" :total="data.total" class="mt-4 flex justify-end" />
				<SettingsAllocationDialog
					v-if="editing" :member="editing" :available="allocations.capacityBytes - allocations.allocatedBytes"
					@saved="allocationSaved" @close="editing = undefined"
				/>
				<StorageDialog
					v-if="permissionChange" :title="permissionChange.enabled ? 'Grant permission?' : 'Revoke permission?'"
					:description="`${permissionChange.grant.label} · ${permissionChange.member.email}. ${permissionChange.grant.detail}`"
					:submit="permissionChange.enabled ? 'Grant permission' : 'Revoke permission'" success="Permissions updated"
					:save="setGrant" @saved="refetch()" @close="permissionChange = undefined"
				/>
				<StorageDialog
					v-if="accessChange" :title="accessChange.suspended ? 'Restore account?' : 'Suspend account?'"
					:description="accessChange.suspended
						? `${accessChange.email} will be able to sign in again. Revoked access keys will not work again.`
						: `Revoke all sessions and permanently invalidate all access keys for ${accessChange.email}.`"
					:submit="accessChange.suspended ? 'Restore' : 'Suspend account'" :success="accessChange.suspended ? 'Access restored' : 'Account suspended'"
					:key-impact="accessChange.suspended ? undefined : { userId: accessChange.userId }" :save="setSuspended"
					@saved="refetch()" @close="accessChange = undefined"
				/>
			</template>
		</div>
	</section>
</template>
