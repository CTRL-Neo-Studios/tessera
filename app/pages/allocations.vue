<script setup lang="ts">
definePageMeta({ auth: 'user' })
useHead({ title: 'Storage allocations' })
const { user } = useUserSession()
const { refetch: refreshBuckets } = useBucketDirectory()
const request = useRequestFetch()
const { data, error, refetch: refresh } = useQuery({
	key: () => ['allocations', user.value?.id ?? ''],
	query: () => request('/api/v1/storage/allocations'),
})

const expanded = ref('')
const filter = ref('')
const members = computed(() => data.value?.members.filter(member => member.email.toLowerCase().includes(filter.value.toLowerCase())))
const capacity = ref('')
const budget = ref('')
const limit = ref(0)
const recipient = ref('')
const emails = computed(() => new Map(data.value?.members.map(member => [member.userId, member.email])))
// the member under the pointer or focus; their share lights on the capacity map
const hot = ref('')
const shares = computed(() => data.value?.members.filter(member => member.budgetBytes)
	.map(member => ({ id: member.userId, label: member.email, size: member.budgetBytes, used: member.allocatedBytes })) ?? [])
const grants = [
	{ field: 'canCreate', permission: 'buckets.create', label: 'Create buckets', detail: 'Creation also requires a budget and a free bucket slot. Revoking permission leaves existing buckets in place.' },
	{ field: 'canAllocate', permission: 'allocations.manage', label: 'Manage allocations', detail: 'This lets the member see all member budgets and set limits for other accounts. It does not grant access to bucket contents.' },
] as const

function setCapacity() {
	return $fetch('/api/v1/storage/capacity', { method: 'PUT', body: { capacityBytes: storageBytes(capacity.value) } })
}

function allocate(userId: string) {
	return $fetch('/api/v1/storage/allocations', {
		method: 'PUT', body: { userId, budgetBytes: storageBytes(budget.value), bucketLimit: limit.value },
	})
}

function allocationSaved(userId: string) {
	refresh()
	if (userId === user.value?.id) refreshBuckets()
}

function setGrant(userId: string, permission: typeof grants[number]['permission'], enabled: boolean) {
	return $fetch('/api/isometry/user-permissions', { method: enabled ? 'POST' : 'DELETE', body: { userId, permission } })
}

function recover(id: string) {
	return $fetch(`/api/v1/buckets/${id}/recover`, { method: 'POST', body: { email: recipient.value } })
}
</script>

<template>
	<main class="workspace">
		<p v-if="error?.statusCode === 403" role="alert">Only operators and allocation managers can view allocations.</p>
		<p v-else-if="error" role="alert">Could not load allocations. <UButton label="Retry" variant="link" @click="refresh()" /></p>
		<template v-else-if="data">
			<StorageSummary v-model:hot="hot" title="Instance capacity" unit="member" :total="data.capacityBytes" :allocated="data.allocatedBytes" :segments="shares">
				<template v-if="data.operator && !data.capacityBytes" #note>
					<p class="text-muted">Set the capacity available to Tessera, then assign a budget and bucket limit to your account below.</p>
				</template>
				<template v-if="data.operator" #actions>
					<StorageDialog
						title="Set capacity" submit="Save capacity" success="Capacity saved"
						:description="`Member budgets already account for ${storageSize(data.allocatedBytes)}. You can’t set capacity below this amount.`"
						:save="setCapacity" @open="capacity = storageSize(data.capacityBytes)" @saved="refresh()"
					>
						<template #trigger><UButton class="action" label="Set capacity" size="lg" /></template>
						<p>Leave room on the parent for uploads, replacements and pending deletions.</p>
						<StorageAmount v-model="capacity" label="Distributable capacity" />
					</StorageDialog>
				</template>
			</StorageSummary>
			<section class="@container mt-8 sm:mt-10" aria-labelledby="member-budgets">
				<header class="flex flex-wrap items-center gap-x-4 gap-y-3">
					<div class="caption flex min-w-56 flex-1 items-center gap-3">
						<i class="dia" /><h2 id="member-budgets" class="caption">Member budgets</h2><i class="dots" /><span class="text-highlighted">{{ data.members.length }}</span>
					</div>
					<UInput v-model.trim="filter" type="search" icon="i-lucide-search" placeholder="Filter by email" aria-label="Filter by email" />
				</header>
				<div class="sheet mt-3 min-w-0 divide-y">
					<div class="budget-row list-heading hidden @3xl:grid" aria-hidden="true">
						<span>Member</span><span>Allocated / budget</span><span>Slots used</span><span>Permissions</span>
					</div>
					<p v-if="!members?.length" class="p-5 text-muted">No matching members.</p>
					<article v-for="member in members" :key="member.userId" :class="{ 'bg-muted/60': hot === member.userId }" @pointerenter="hot = member.userId" @pointerleave="hot = ''" @focusin="hot = member.userId" @focusout="hot = ''">
						<div class="budget-row grid wrap-anywhere" :class="{ 'bg-muted': expanded === member.userId }">
							<h3 class="font-medium text-highlighted">{{ member.email }} <span v-if="member.userId === user?.id" class="caption">You</span> <span v-if="member.suspended" class="text-error">Suspended</span></h3>
							<p>{{ storageSize(member.allocatedBytes) }} / {{ storageSize(member.budgetBytes) }}<span class="@3xl:sr-only"> allocated</span></p>
							<p>{{ member.bucketCount }} / {{ member.bucketLimit }}<span class="@3xl:sr-only"> slots used</span></p>
							<p class="text-muted">{{ member.canCreate ? 'Can create buckets' : 'Cannot create buckets' }}{{ member.canAllocate ? ' · Manages allocations' : '' }}</p>
							<UButton
								v-if="data.operator || member.userId !== user?.id" color="neutral" variant="ghost" label="Manage" :aria-expanded="expanded === member.userId"
								:trailing-icon="expanded === member.userId ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
								@click="expanded = expanded === member.userId ? '' : member.userId"
							/>
						</div>
						<div v-if="expanded === member.userId" class="space-y-4 bg-muted p-4">
							<StorageDialog
								title="Edit allocation" submit="Save allocation" success="Allocation saved"
								:description="`${member.email} can have up to ${storageSize(data.capacityBytes - data.allocatedBytes + member.budgetBytes)}. The budget and slot limit must cover all existing buckets.`"
								:save="() => allocate(member.userId)" @open="budget = storageSize(member.budgetBytes); limit = member.bucketLimit"
								@saved="allocationSaved(member.userId)"
							>
								<template #trigger><UButton label="Edit allocation" color="neutral" variant="outline" /></template>
								<StorageAmount v-model="budget" label="Storage budget" />
								<UFormField label="Bucket limit" name="bucketLimit">
									<UInput v-model.number="limit" type="number" required min="0" max="2147483647" step="1" class="w-full" size="lg" />
								</UFormField>
							</StorageDialog>
							<p v-if="member.operator" class="text-muted">Operators can create buckets and manage allocations without separate grants.</p>
							<template v-else-if="data.operator">
								<div v-for="grant in grants" :key="grant.permission" class="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
									<p>{{ grant.label }}</p>
									<StorageDialog
										:title="`${member[grant.field] ? 'Revoke' : 'Grant'} permission?`"
										:description="`${grant.label} · ${member.email}. ${grant.detail}`"
										:submit="member[grant.field] ? 'Revoke permission' : 'Grant permission'" success="Permissions updated"
										:save="() => setGrant(member.userId, grant.permission, !member[grant.field])" @saved="refresh()"
									>
										<template #trigger>
											<UButton :label="member[grant.field] ? 'Revoke' : 'Grant'" :aria-label="`${member[grant.field] ? 'Revoke' : 'Grant'}: ${grant.label}`" color="neutral" variant="outline" />
										</template>
									</StorageDialog>
								</div>
							</template>
						</div>
					</article>
				</div>
			</section>
			<section v-if="data.operator && data.recovery.length" class="sheet mt-4 grid gap-4 p-5 sm:grid-cols-[1fr_2fr] sm:gap-6">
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
								<UInput v-model.trim="recipient" type="email" required class="w-full" size="lg" />
							</UFormField>
							<UCheckbox required label="I understand this changes ownership permanently." />
						</StorageDialog>
					</div>
				</div>
			</section>
		</template>
	</main>
</template>

<style scoped>
.budget-row {
	align-items: center;
	justify-items: start;
	gap: .35rem 1rem;
	padding: .8rem 1rem;
}
@container (min-width: 48rem) {
	.budget-row { grid-template-columns: minmax(0, 2fr) 1.3fr .8fr 1.4fr 6.5rem; }
}
</style>
