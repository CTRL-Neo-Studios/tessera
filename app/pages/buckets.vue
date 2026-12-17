<script setup lang="ts">
definePageMeta({ auth: 'user' })
useHead({ title: 'Buckets' })
const { data, error, refresh } = await useFetch('/api/v1/buckets')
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
	<main class="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
		<UButton to="/" class="-ms-2.5 mb-5" icon="i-lucide-arrow-left" label="Account" color="neutral" variant="link" />
		<p v-if="error" role="alert">Could not load buckets. <UButton label="Retry" variant="link" @click="refresh()" /></p>
		<template v-else-if="data && allocation">
			<StorageSummary title="Buckets" :total="allocation.budgetBytes" :allocated="allocation.allocatedBytes">
				<p>{{ allocation.bucketCount }} of {{ allocation.bucketLimit }} bucket slots used</p>
			</StorageSummary>
			<section class="grid gap-4 border-b py-6 sm:grid-cols-[1fr_2fr] sm:items-center sm:gap-6">
				<h2>Your storage</h2>
				<div class="flex flex-wrap items-center gap-4 text-sm">
					<BucketSettings v-if="data.canCreate && available && allocation.bucketCount < allocation.bucketLimit" :available="available" @saved="refresh()" />
					<p v-else-if="!data.canCreate">Ask an operator for permission to create buckets.</p>
					<p v-else-if="!available">Your budget is fully allocated. Reduce a quota or ask for more storage.</p>
					<p v-else>All bucket slots are in use. Ask for a higher limit to create another.</p>
					<p class="text-muted">Only buckets you own count against your budget.</p>
				</div>
			</section>
			<p v-if="!data.buckets.length" class="py-8 text-sm text-muted">You don’t own any buckets and none have been shared with you.</p>
			<section v-for="bucket in data.buckets" :key="bucket.id" class="border-b py-6">
				<div class="grid gap-3 sm:grid-cols-[1fr_2fr] sm:items-center sm:gap-6">
					<div class="min-w-0">
						<h2 class="font-mono text-base wrap-anywhere">
							<NuxtLink :to="`/files/${bucket.id}`" class="hover:underline">{{ bucket.name }}</NuxtLink>
						</h2>
						<p class="caption mt-1">{{ bucket.role }}</p>
					</div>
					<div class="flex min-w-0 flex-wrap items-center justify-between gap-3 text-sm">
						<div class="min-w-0 wrap-anywhere">
							<p>{{ storageSize(bucket.usedBytes) }} of {{ storageSize(bucket.quotaBytes) }} used</p>
							<p class="text-muted">{{ storageSize(bucket.reservedBytes) }} reserved · {{ storageSize(bucket.quotaBytes - bucket.usedBytes - bucket.reservedBytes) }} free</p>
						</div>
						<div class="flex flex-wrap items-center gap-2">
							<UButton :to="`/files/${bucket.id}`" label="Files" icon="i-lucide-folder" class="action" />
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
				</div>
				<p v-if="bucket.invalidKeyCount" class="mt-4 border-s-2 border-primary ps-3 text-sm">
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
		</template>
	</main>
</template>
