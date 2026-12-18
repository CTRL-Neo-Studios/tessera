<script setup lang="ts">
definePageMeta({ auth: 'user', alias: '/' })
useHead({ title: 'Buckets' })
const { data, error, refresh } = await useBucketDirectory()
const filter = ref('')
const buckets = computed(() => data.value?.buckets.filter(bucket => bucket.name.includes(filter.value.toLowerCase())))
const allocation = computed(() => data.value?.allocation)
const available = computed(() => allocation.value ? allocation.value.budgetBytes - allocation.value.allocatedBytes : 0)
const expanded = ref('')
const recipient = ref('')

function transfer(id: string) {
	return $fetch(`/api/v1/buckets/${id}/transfer`, { method: 'POST', body: { email: recipient.value } })
}

function remove(id: string) {
	return $fetch(`/api/v1/buckets/${id}`, { method: 'DELETE', body: {} })
}
</script>

<template>
	<main class="workspace space-y-4">
		<p v-if="error" role="alert">Could not load buckets. <UButton label="Retry" variant="link" @click="refresh()" /></p>
		<p v-else-if="!data || !allocation" role="status">Loading buckets…</p>
		<template v-else>
			<StorageSummary title="Your storage budget" :total="allocation.budgetBytes" :allocated="allocation.allocatedBytes">
				<p>{{ allocation.bucketCount }} of {{ allocation.bucketLimit }} bucket slots used</p>
				<template #actions>
					<BucketSettings v-if="data.canCreate && available && allocation.bucketCount < allocation.bucketLimit" :available="available" @saved="refresh()" />
				</template>
			</StorageSummary>
			<p v-if="!data.canCreate" class="text-muted">You can open shared buckets. Ask an operator for permission to create your own.</p>
			<p v-else-if="!available" class="text-muted">Your budget is fully allocated. Reduce a quota or ask for more storage.</p>
			<p v-else-if="allocation.bucketCount >= allocation.bucketLimit" class="text-muted">All bucket slots are in use. Ask for a higher limit to create another.</p>
			<div class="sheet @container">
				<header class="flex flex-wrap items-center justify-between gap-3 p-4">
					<div>
						<h2>All buckets <span class="text-muted">({{ data.buckets.length }})</span></h2>
						<p class="text-muted">Only buckets you own count against your budget.</p>
					</div>
					<div class="flex max-w-full items-center gap-2">
						<UInput v-model.trim="filter" type="search" icon="i-lucide-search" placeholder="Filter buckets" aria-label="Filter buckets" class="min-w-0" />
						<UButton icon="i-lucide-refresh-cw" color="neutral" variant="ghost" aria-label="Refresh buckets" @click="refresh()" />
					</div>
				</header>
				<div class="bucket-row list-heading hidden border-t @4xl:grid" aria-hidden="true">
					<span>Bucket name</span><span>Role</span><span>Storage used / quota</span><span class="text-end">Actions</span>
				</div>
				<div v-if="!buckets?.length" class="space-y-2 border-t px-5 py-12 text-center text-muted" role="status">
					<UIcon name="i-lucide-database" class="size-8" />
					<h3 class="font-semibold text-highlighted">{{ filter ? 'No matching buckets' : 'No buckets yet' }}</h3>
					<UButton v-if="filter" label="Clear filter" variant="link" @click="filter = ''" />
					<p v-else>New buckets and buckets shared with you will appear here.</p>
				</div>
				<section v-for="bucket in buckets" :key="bucket.id" class="border-t" :class="{ 'bg-muted/50': expanded === bucket.id || expanded === `keys:${bucket.id}` }">
					<div class="bucket-row grid">
						<NuxtLink :to="`/files/${bucket.id}`" class="flex min-w-0 items-center gap-2 font-medium text-highlighted hover:text-primary hover:underline">
							<UIcon name="i-lucide-database" class="size-4 shrink-0 text-muted" /><bdi class="wrap-anywhere">{{ bucket.name }}</bdi>
						</NuxtLink>
						<span class="text-muted capitalize">{{ bucket.role }}</span>
						<div class="min-w-0 space-y-1.5 wrap-anywhere">
							<p :title="storageSize(bucket.usedBytes)">{{ storageSize(bucket.usedBytes, 'compact') }} / {{ storageSize(bucket.quotaBytes) }}</p>
							<UProgress :model-value="bucket.usedBytes + bucket.reservedBytes" :max="bucket.quotaBytes" color="neutral" size="xs" aria-label="Used and reserved storage" />
							<p class="text-xs text-muted" :title="storageSize(bucket.quotaBytes - bucket.usedBytes - bucket.reservedBytes)"><template v-if="bucket.reservedBytes">{{ storageSize(bucket.reservedBytes) }} reserved · </template>{{ storageSize(bucket.quotaBytes - bucket.usedBytes - bucket.reservedBytes, 'compact') }} free</p>
						</div>
						<div class="flex flex-wrap items-center gap-2 @4xl:justify-end">
							<UButton :to="`/files/${bucket.id}`" label="Files" icon="i-lucide-folder" color="neutral" variant="ghost" />
							<UButton
								label="Access keys" icon="i-lucide-key-round" color="neutral" variant="outline"
								:aria-expanded="expanded === `keys:${bucket.id}`" @click="expanded = expanded === `keys:${bucket.id}` ? '' : `keys:${bucket.id}`"
							/>
							<UButton
								v-if="bucket.role === 'owner' || bucket.role === 'manager'"
								color="neutral" variant="outline" :label="bucket.role === 'owner' ? 'Manage' : 'Sharing'"
								:aria-expanded="expanded === bucket.id" :trailing-icon="expanded === bucket.id ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
								@click="expanded = expanded === bucket.id ? '' : bucket.id"
							/>
							<p v-else class="text-muted">{{ bucket.role === 'viewer' ? 'Read only' : 'Read and write' }}</p>
						</div>
					</div>
					<p v-if="bucket.invalidKeyCount" class="mx-4 mb-3 border-s-2 border-error ps-3 text-sm">
						<strong class="text-primary">{{ bucket.invalidKeyCount }} invalid access {{ bucket.invalidKeyCount === 1 ? 'key' : 'keys' }}.</strong>
						Open Access keys to review why, create replacements and update affected applications.
					</p>
					<BucketKeys v-if="expanded === `keys:${bucket.id}`" :bucket="bucket" :self="data.userId" @saved="refresh()" />
					<div v-if="expanded === bucket.id && (bucket.role === 'owner' || bucket.role === 'manager')" class="mt-5 grid gap-6 border-s-2 border-primary bg-muted p-5 sm:grid-cols-[1fr_2fr]">
						<div v-if="bucket.role === 'owner'" class="flex flex-wrap items-start gap-3 sm:flex-col">
							<BucketSettings :bucket="bucket" :available="available" @saved="refresh()" />
							<StorageDialog
							title="Transfer ownership?" submit="Transfer ownership" success="Ownership transferred"
							:description="`You will lose all access to ${bucket.name} immediately. You cannot undo this.`"
							:key-impact="{ bucketId: bucket.id, userId: data.userId }" :save="() => transfer(bucket.id)" @open="recipient = ''" @saved="refresh()"
							>
								<template #trigger><UButton label="Transfer ownership" color="neutral" variant="outline" /></template>
								<UFormField label="New owner email" name="email" :help="`Choose a verified member who can create buckets and has a free slot and ${storageSize(bucket.quotaBytes)} available.`">
									<UInput v-model.trim="recipient" type="email" required class="w-full" size="lg" />
								</UFormField>
								<UCheckbox required label="I understand I will lose access." />
							</StorageDialog>
							<StorageDialog
							title="Delete bucket?" submit="Delete bucket" success="Bucket deleted"
							:description="`Permanently delete ${bucket.name} for everyone? Only empty buckets can be deleted. This cannot be undone.`"
							:key-impact="{ bucketId: bucket.id }" :save="() => remove(bucket.id)" @saved="refresh()"
							>
								<template #trigger><UButton label="Delete bucket" variant="link" :disabled="!!(bucket.objectCount || bucket.usedBytes || bucket.reservedBytes)" /></template>
							</StorageDialog>
						</div>
						<BucketMembers :bucket-id="bucket.id" :self="data.userId" class="min-w-0 sm:col-start-2" @saved="refresh()" />
					</div>
				</section>
			</div>
		</template>
	</main>
</template>

<style scoped>
.bucket-row {
	align-items: center;
	gap: .6rem 1rem;
	padding: .875rem 1rem;
}
@container (max-width: 55.999rem) {
	.bucket-row { grid-template-columns: minmax(0, 1fr) auto; }
	.bucket-row > div { grid-column: 1 / -1; }
}
@container (min-width: 56rem) {
	.bucket-row { grid-template-columns: minmax(0, 1fr) 6rem minmax(10rem, .85fr) 21rem; }
}
</style>
