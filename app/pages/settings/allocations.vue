<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import { getPaginationRowModel } from '@tanstack/vue-table'

useHead({ title: 'Storage allocations' })
const { user } = useUserSession()
const { data, error, refetch: refresh, editing, allocationSaved } = useInstanceAllocations()
const filter = ref('')
const members = computed(() => {
	const query = filter.value.toLowerCase()
	return query ? data.value?.members.filter(member => member.email.toLowerCase().includes(query)) : data.value?.members
})
type Member = NonNullable<typeof data.value>['members'][number]
const columns: TableColumn<Member>[] = [
	{ accessorKey: 'email', ...sortable<Member>('User'), meta: { class: { td: 'min-w-52 whitespace-normal wrap-anywhere' } } },
	{ accessorKey: 'budgetBytes', ...sortable<Member>('Storage budget') },
	{ accessorKey: 'allocatedBytes', ...sortable<Member>('In bucket quotas') },
	{ accessorKey: 'bucketCount', ...sortable<Member>('Slots used') },
	{ id: 'actions', meta: { class: { td: 'text-end' } } },
]
const sorting = ref([{ id: 'email', desc: false }])
const pagination = ref({ pageIndex: 0, pageSize: 20 })
const capacity = ref('')
const recipient = ref('')
const emails = computed(() => new Map(data.value?.members.map(member => [member.userId, member.email])))
const copyAction = useCopyAction()

function budgetMenu(member: Member): DropdownMenuItem[] {
	return [
		{ label: 'Edit allocation', icon: 'i-lucide-pencil', onSelect: () => { editing.value = member } },
		copyAction('email', member.email),
	]
}

function setCapacity() {
	return $fetch('/api/v1/storage/capacity', { method: 'PUT', body: { capacityBytes: storageBytes(capacity.value) } })
}

function recover(id: string) {
	return $fetch(`/api/v1/buckets/${id}/recover`, { method: 'POST', body: { email: recipient.value } })
}
</script>

<template>
	<div class="space-y-6">
		<p v-if="error?.statusCode === 403" role="alert">Only operators and allocation managers can view allocations.</p>
		<p v-else-if="error" role="alert">Could not load allocations. <UButton label="Retry" variant="link" @click="refresh()" /></p>
		<p v-else-if="!data" role="status">Loading allocations…</p>
		<template v-else>
			<section class="sheet space-y-4 p-5" aria-labelledby="instance-capacity">
				<header class="flex flex-wrap items-center justify-between gap-3">
					<div>
						<h2 id="instance-capacity">Instance capacity</h2>
						<p class="text-muted">Divide storage among users. Each user sets quotas for their own buckets.</p>
					</div>
					<StorageDialog
						v-if="data.operator" title="Set capacity" submit="Save capacity" success="Capacity saved"
						:description="`User budgets already account for ${storageSize(data.allocatedBytes)}. You can’t set capacity below this amount.`"
						:save="setCapacity" @open="capacity = storageSize(data.capacityBytes)" @saved="refresh()"
					>
						<template #trigger><UButton class="action" label="Set capacity" /></template>
						<p>Leave room on the parent for uploads, replacements and pending deletions.</p>
						<StorageAmount v-model="capacity" label="Distributable capacity" />
					</StorageDialog>
				</header>
				<dl class="grid gap-3 wrap-anywhere sm:grid-cols-3">
					<div><dt class="caption">Total capacity</dt><dd class="text-lg font-semibold">{{ storageSize(data.capacityBytes) }}</dd></div>
					<div><dt class="caption">Assigned to users</dt><dd class="text-lg font-semibold">{{ storageSize(data.allocatedBytes) }}</dd></div>
					<div><dt class="caption">Available to assign</dt><dd class="text-lg font-semibold text-primary">{{ storageSize(data.capacityBytes - data.allocatedBytes) }}</dd></div>
				</dl>
				<UProgress v-if="data.capacityBytes" :model-value="data.allocatedBytes" :max="data.capacityBytes" aria-label="Capacity assigned to users" />
				<p v-else-if="data.operator" class="text-muted">Set capacity first, then assign a budget and bucket limit to your account below.</p>
				<p v-if="!data.operator" class="text-muted">Another allocation manager must change your own budget or bucket limit.</p>
			</section>
			<section class="@container" aria-labelledby="user-budgets">
				<header class="flex flex-wrap items-center gap-x-4 gap-y-3">
					<div class="caption flex min-w-56 flex-1 items-center gap-3">
						<i class="dia" /><h2 id="user-budgets" class="caption">User budgets</h2><i class="dots" /><span class="text-highlighted">{{ data.members.length }}</span>
					</div>
					<UInput v-model.trim="filter" type="search" icon="i-lucide-search" placeholder="Filter by email" aria-label="Filter by email" />
				</header>
				<UTable
					v-model:sorting="sorting" v-model:pagination="pagination" :data="members ?? []" :columns="columns"
					:pagination-options="{ getPaginationRowModel: getPaginationRowModel() }" empty="No matching users." class="sheet mt-3"
				>
					<template #email-cell="{ row: { original: member } }">
						<p class="font-medium text-highlighted">{{ member.email }} <span v-if="member.userId === user?.id" class="caption">You</span></p>
						<p v-if="member.suspended" class="text-error">Suspended</p>
						<p v-else-if="!member.canCreate" class="text-muted">Cannot create buckets</p>
					</template>
					<template #budgetBytes-cell="{ row }">{{ storageSize(row.original.budgetBytes) }}</template>
					<template #allocatedBytes-cell="{ row }">{{ storageSize(row.original.allocatedBytes) }}</template>
					<template #bucketCount-cell="{ row }">{{ row.original.bucketCount }} / {{ row.original.bucketLimit }}</template>
					<template #actions-cell="{ row: { original: member } }">
						<UDropdownMenu v-if="data.operator || member.userId !== user?.id" :items="budgetMenu(member)" :content="{ align: 'end' }">
							<UButton color="neutral" variant="ghost" icon="i-lucide-ellipsis" :aria-label="`Allocation actions for ${member.email}`" />
						</UDropdownMenu>
					</template>
				</UTable>
				<UPagination
					v-if="(members?.length ?? 0) > pagination.pageSize" :page="pagination.pageIndex + 1" :items-per-page="pagination.pageSize"
					:total="members?.length" class="mt-4 flex justify-end" @update:page="page => pagination = { ...pagination, pageIndex: page - 1 }"
				/>
			</section>
			<SettingsAllocationDialog
				v-if="editing" :member="editing" :available="data.capacityBytes - data.allocatedBytes"
				@saved="allocationSaved" @close="editing = undefined"
			/>
			<section v-if="data.operator && data.recovery.length" class="sheet grid gap-4 p-5 sm:grid-cols-[1fr_2fr] sm:gap-6">
				<h2>Suspended owners</h2>
				<div class="min-w-0 divide-y text-sm">
					<div v-for="bucket in data.recovery" :key="bucket.id" class="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
						<div class="min-w-0 wrap-anywhere">
							<h3 class="font-mono font-semibold">{{ bucket.name }}</h3>
							<p class="text-muted">{{ emails.get(bucket.ownerId) }} · {{ storageSize(bucket.quotaBytes) }}</p>
						</div>
						<StorageDialog
							title="Recover bucket?" submit="Recover bucket" success="Bucket recovered"
							:description="`The suspended owner will lose ${bucket.name} permanently. Move the bucket, ${storageSize(bucket.quotaBytes)} of budget and one slot to the new owner. No extra capacity is needed.`"
							:save="() => recover(bucket.id)" @open="recipient = ''" @saved="refresh()"
						>
							<template #trigger><UButton label="Recover" color="neutral" variant="outline" /></template>
							<UFormField label="New owner email" name="email" help="Choose another active, verified member with permission to create buckets. You cannot choose yourself.">
								<MemberEmailInput v-model="recipient" />
							</UFormField>
							<UCheckbox name="confirmRecovery" required label="I understand this changes ownership permanently." />
						</StorageDialog>
					</div>
				</div>
			</section>
		</template>
	</div>
</template>

