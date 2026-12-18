<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

useHead({ title: 'Storage allocations' })
const { user } = useUserSession()
const { data, error, refetch: refresh, editing, allocationSaved } = useInstanceAllocations()
const filter = ref('')
const members = computed(() => {
	const query = filter.value.toLowerCase()
	return query ? data.value?.members.filter(member => member.email.toLowerCase().includes(query)) : data.value?.members
})
const capacity = ref('')
const recipient = ref('')
const emails = computed(() => new Map(data.value?.members.map(member => [member.userId, member.email])))
const copyAction = useCopyAction()

function budgetMenu(member: NonNullable<typeof editing.value>): DropdownMenuItem[] {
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
				<div class="sheet mt-3 divide-y">
					<div class="budget-row list-heading hidden @3xl:grid" aria-hidden="true">
						<span>User</span><span>Storage budget</span><span>In bucket quotas</span><span>Slots used</span>
					</div>
					<p v-if="!members?.length" class="p-5 text-muted">No matching users.</p>
					<article v-for="member in members" :key="member.userId" class="budget-row grid wrap-anywhere">
						<div class="min-w-0">
							<h3 class="font-medium text-highlighted">{{ member.email }} <span v-if="member.userId === user?.id" class="caption">You</span></h3>
							<p v-if="member.suspended" class="text-error">Suspended</p>
							<p v-else-if="!member.canCreate" class="text-muted">Cannot create buckets</p>
						</div>
						<p><span class="text-muted @3xl:sr-only">Storage budget: </span>{{ storageSize(member.budgetBytes) }}</p>
						<p><span class="text-muted @3xl:sr-only">In bucket quotas: </span>{{ storageSize(member.allocatedBytes) }}</p>
						<p><span class="text-muted @3xl:sr-only">Slots used: </span>{{ member.bucketCount }} / {{ member.bucketLimit }}</p>
						<UDropdownMenu v-if="data.operator || member.userId !== user?.id" :items="budgetMenu(member)" :content="{ align: 'end' }">
							<UButton color="neutral" variant="ghost" icon="i-lucide-ellipsis" :aria-label="`Allocation actions for ${member.email}`" class="col-start-2 row-start-1 justify-self-end @3xl:col-auto @3xl:row-auto" />
						</UDropdownMenu>
					</article>
				</div>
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

<style scoped>
.budget-row {
	align-items: center;
	gap: .35rem 1rem;
	padding: .8rem 1rem;
}
@container (width < 48rem) {
	.budget-row { grid-template-columns: minmax(0, 1fr) auto; }
	.budget-row > p { grid-column: 1; }
}
@container (min-width: 48rem) {
	.budget-row { grid-template-columns: minmax(0, 2fr) 1.25fr 1.25fr .9fr 2.5rem; }
}
</style>
