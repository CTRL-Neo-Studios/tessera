<script setup lang="ts">
definePageMeta({ auth: 'user' })
useHead({ title: 'Storage allocations' })
const { user } = useUserSession()
const { data, error, refresh } = await useFetch('/api/v1/storage/allocations')
if (error.value?.statusCode === 403) throw createError(error.value)

const expanded = ref('')
const capacity = ref('')
const budget = ref('')
const limit = ref(0)
const recipient = ref('')
const emails = computed(() => new Map(data.value?.members.map(member => [member.userId, member.email])))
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

function setGrant(userId: string, permission: typeof grants[number]['permission'], enabled: boolean) {
	return $fetch('/api/isometry/user-permissions', { method: enabled ? 'POST' : 'DELETE', body: { userId, permission } })
}

function recover(id: string) {
	return $fetch(`/api/v1/buckets/${id}/recover`, { method: 'POST', body: { email: recipient.value } })
}
</script>

<template>
	<main class="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
		<UButton to="/" class="-ms-2.5 mb-5" icon="i-lucide-arrow-left" label="Account" color="neutral" variant="link" />
		<p v-if="error" role="alert">Could not load allocations. <UButton label="Retry" variant="link" @click="refresh()" /></p>
		<template v-else-if="data">
			<StorageSummary title="Allocations" :total="data.capacityBytes" :allocated="data.allocatedBytes" />
			<section v-if="data.operator" class="grid gap-4 border-b py-6 sm:grid-cols-[1fr_2fr] sm:gap-6">
				<h2>Instance capacity</h2>
				<div class="space-y-4 text-sm">
					<p>Set how much storage members can share between their budgets. Leave room on the parent for uploads, replacements and pending deletions.</p>
					<StorageDialog
						title="Set capacity" submit="Save capacity" success="Capacity saved"
						:description="`Member budgets already account for ${storageSize(data.allocatedBytes)}. You can’t set capacity below this amount.`"
						:save="setCapacity" @open="capacity = storageSize(data.capacityBytes)" @saved="refresh()"
					>
						<template #trigger><UButton class="action" label="Set capacity" size="lg" /></template>
						<StorageAmount v-model="capacity" label="Distributable capacity" />
					</StorageDialog>
				</div>
			</section>
			<section class="grid gap-4 border-b py-8 sm:grid-cols-[1fr_2fr] sm:gap-6">
				<h2>Member budgets</h2>
				<div class="min-w-0 divide-y text-sm">
					<p class="pb-5 text-muted">Creating a bucket requires permission, a storage budget and a free slot. You can’t change your own allocation or permissions.</p>
					<article v-for="member in data.members" :key="member.userId" class="space-y-4 py-5 last:pb-0">
						<div class="flex flex-wrap items-center justify-between gap-3">
							<div class="min-w-0 space-y-1 wrap-anywhere">
								<h3 class="font-semibold text-highlighted">{{ member.email }} <span v-if="member.suspended" class="caption">Suspended</span></h3>
								<p>{{ storageSize(member.allocatedBytes) }} of {{ storageSize(member.budgetBytes) }} allocated · {{ member.bucketCount }} of {{ member.bucketLimit }} slots used</p>
								<p class="text-muted">{{ member.canCreate ? 'Can create buckets' : 'Cannot create buckets' }}{{ member.canAllocate ? ' · Manages allocations' : '' }}</p>
							</div>
							<span v-if="member.userId === user?.id" class="caption">You</span>
							<UButton
								v-else color="neutral" variant="outline" label="Manage" :aria-expanded="expanded === member.userId"
								:trailing-icon="expanded === member.userId ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
								@click="expanded = expanded === member.userId ? '' : member.userId"
							/>
						</div>
						<div v-if="expanded === member.userId" class="space-y-4 border-s-2 border-primary bg-muted p-4">
							<StorageDialog
								title="Edit allocation" submit="Save allocation" success="Allocation saved"
								:description="`${member.email} can have up to ${storageSize(data.capacityBytes - data.allocatedBytes + member.budgetBytes)}. The budget and slot limit must cover all existing buckets.`"
								:save="() => allocate(member.userId)" @open="budget = storageSize(member.budgetBytes); limit = member.bucketLimit" @saved="refresh()"
							>
								<template #trigger><UButton label="Edit allocation" color="neutral" variant="outline" /></template>
								<StorageAmount v-model="budget" label="Storage budget" />
								<UFormField label="Bucket limit" name="bucketLimit">
									<UInput v-model.number="limit" type="number" required min="0" max="2147483647" step="1" class="w-full" size="lg" />
								</UFormField>
							</StorageDialog>
							<template v-if="data.operator">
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
			<section v-if="data.operator && data.recovery.length" class="grid gap-4 border-b py-8 sm:grid-cols-[1fr_2fr] sm:gap-6">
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
