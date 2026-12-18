<script setup lang="ts">
import type { ContextMenuItem } from '@nuxt/ui'

definePageMeta({ auth: 'user', alias: '/' })
useHead({ title: 'Buckets' })
const { data, error, refetch: refresh } = useBucketDirectory()
const filter = ref('')
const buckets = computed(() => data.value?.buckets.filter(bucket => bucket.name.includes(filter.value.toLowerCase())))
const allocation = computed(() => data.value?.allocation)
const available = computed(() => allocation.value ? allocation.value.budgetBytes - allocation.value.allocatedBytes : 0)
const expanded = ref('')
const recipient = ref('')
const copyAction = useCopyAction()

function bucketMenu(bucket: NonNullable<typeof buckets.value>[number]): ContextMenuItem[] {
	const path = `/files/${bucket.id}`
	const items: ContextMenuItem[] = [
		{ label: 'Open bucket', icon: 'i-lucide-folder-open', to: path },
		{ label: 'Open in new tab', icon: 'i-lucide-panels-top-left', to: path, target: '_blank' },
		copyAction('bucket name', bucket.name),
		{ type: 'separator' },
		{ label: 'Access keys', icon: 'i-lucide-key-round', to: `${path}?tab=keys` },
	]
	if (bucket.role === 'owner' || bucket.role === 'manager') {
		items.push({ label: 'Sharing', icon: 'i-lucide-users', to: `${path}?tab=sharing` })
	}
	if (bucket.role === 'owner') {
		items.push({ label: 'Manage bucket', icon: 'i-lucide-settings', onSelect: () => { expanded.value = bucket.id } })
	}
	return items
}

// the bucket under the pointer or focus; its tiles light on the budget map, and tiles light their row
const hot = ref('')
// only owned buckets draw on the budget
const owned = computed(() => data.value?.buckets.filter(bucket => bucket.role === 'owner')
	.map(bucket => ({ id: bucket.id, label: bucket.name, size: bucket.quotaBytes, used: bucket.usedBytes, reserved: bucket.reservedBytes })) ?? [])

function transfer(id: string) {
	return $fetch(`/api/v1/buckets/${id}/transfer`, { method: 'POST', body: { email: recipient.value } })
}

function remove(id: string) {
	return $fetch(`/api/v1/buckets/${id}`, { method: 'DELETE', body: {} })
}
</script>

<template>
	<main class="workspace">
		<p v-if="error" role="alert">Could not load buckets. <UButton label="Retry" variant="link" @click="refresh()" /></p>
		<p v-else-if="!data || !allocation" role="status">Loading buckets…</p>
		<template v-else>
			<StorageSummary v-model:hot="hot" title="Your storage budget" unit="bucket" :total="allocation.budgetBytes" :allocated="allocation.allocatedBytes" :segments="owned">
				<template #detail>{{ allocation.bucketCount }} of {{ allocation.bucketLimit }} bucket slots used</template>
				<template #note>
					<p v-if="!data.canCreate" class="text-muted">You can open shared buckets. Ask an operator for permission to create your own.</p>
					<p v-else-if="data.operator && (!available || allocation.bucketCount >= allocation.bucketLimit)" class="text-muted">
						To create a bucket, assign yourself a storage budget and a free bucket slot in Settings → Allocations.
					</p>
					<p v-else-if="!available" class="text-muted">Your budget is fully allocated. Reduce a quota or ask for more storage.</p>
					<p v-else-if="allocation.bucketCount >= allocation.bucketLimit" class="text-muted">All bucket slots are in use. Ask for a higher limit to create another.</p>
				</template>
				<template #actions>
					<BucketSettings v-if="data.canCreate && available && allocation.bucketCount < allocation.bucketLimit" :available="available" @saved="refresh()" />
					<UButton v-else-if="data.operator" to="/settings/allocations" class="action" label="Manage allocations" trailing-icon="i-lucide-arrow-right" size="lg" />
				</template>
			</StorageSummary>
			<section class="@container mt-8 sm:mt-10" aria-labelledby="all-buckets">
				<header class="flex flex-wrap items-center gap-x-4 gap-y-3">
					<div class="caption flex min-w-56 flex-1 items-center gap-3">
						<i class="dia" /><h2 id="all-buckets" class="caption">All buckets</h2><i class="dots" /><span class="text-highlighted">{{ data.buckets.length }}</span>
					</div>
					<div v-if="data.buckets.length" class="flex max-w-full items-center gap-2">
						<UInput v-model.trim="filter" type="search" icon="i-lucide-search" placeholder="Filter buckets" aria-label="Filter buckets" class="min-w-0" />
						<UButton icon="i-lucide-refresh-cw" color="neutral" variant="ghost" aria-label="Refresh buckets" class="spin" @click="refresh()" />
					</div>
				</header>
				<!-- nothing to list yet: the drawing gets the room instead of an empty table -->
				<div v-if="!data.buckets.length" class="mt-0.5 grid gap-0.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" role="status">
					<div class="plate notched grid place-items-center bg-default p-8 text-muted"><StorageLayers class="w-full max-w-xs" /></div>
					<div class="notched flex flex-col justify-end gap-3 bg-default p-6 sm:p-8">
						<h3 class="text-4xl font-semibold tracking-[-0.045em] text-highlighted sm:text-5xl"><span class="rise"><span>No buckets yet.</span></span></h3>
						<p class="max-w-md text-base text-muted text-pretty">New buckets and buckets shared with you will appear here.</p>
					</div>
				</div>
				<template v-else>
					<p class="mt-3 text-muted">Only buckets you own count against your budget.</p>
					<div class="sheet mt-3">
						<div class="bucket-row list-heading hidden @4xl:grid" aria-hidden="true">
							<span>Bucket name</span><span>Role</span><span>Storage used / quota</span><span class="text-end">Actions</span>
						</div>
						<div v-if="!buckets?.length" class="flex flex-wrap items-center gap-3 border-t px-5 py-8 text-muted" role="status">
							<h3 class="font-semibold text-highlighted">No matching buckets</h3>
							<UButton label="Clear filter" variant="link" @click="filter = ''" />
						</div>
						<section
					v-for="(bucket, i) in buckets" :key="bucket.id" class="row border-t first:border-t-0" :style="{ '--i': i }"
					:class="{ 'bg-muted/50': expanded === bucket.id, hot: hot === bucket.id }"
					@pointerenter="hot = bucket.id" @pointerleave="hot = ''" @focusin="hot = bucket.id" @focusout="hot = ''"
						>
							<UContextMenu :items="bucketMenu(bucket)">
								<div class="bucket-row grid">
									<NuxtLink :to="`/files/${bucket.id}`" class="name flex min-w-0 items-center gap-3 font-medium text-highlighted">
										<i class="chip" /><bdi class="wrap-anywhere">{{ bucket.name }}</bdi>
									</NuxtLink>
									<!-- stacked layout: the warning rides beside the role so the actions keep to one line -->
									<span class="flex items-center gap-2">
										<span v-if="bucket.invalidKeyCount" class="@4xl:hidden"><InvalidKeys :count="bucket.invalidKeyCount" @review="navigateTo(`/files/${bucket.id}?tab=keys`)" /></span>
										<span class="caption">{{ bucket.role }}</span>
									</span>
									<div class="min-w-0 space-y-1.5 wrap-anywhere">
										<p class="font-mono text-[.8rem]" :title="storageSize(bucket.usedBytes)">{{ storageSize(bucket.usedBytes, 'compact') }} / {{ storageSize(bucket.quotaBytes) }}</p>
										<TileMeter :size="bucket.quotaBytes" :used="bucket.usedBytes" :reserved="bucket.reservedBytes" label="Used and reserved storage" class="text-highlighted" />
										<p class="text-xs text-muted" :title="storageSize(bucket.quotaBytes - bucket.usedBytes - bucket.reservedBytes)"><template v-if="bucket.reservedBytes">{{ storageSize(bucket.reservedBytes) }} reserved · </template>{{ storageSize(bucket.quotaBytes - bucket.usedBytes - bucket.reservedBytes, 'compact') }} free</p>
									</div>
									<div class="flex flex-wrap items-center gap-1 @4xl:justify-end">
										<span v-if="bucket.invalidKeyCount" class="hidden @4xl:inline-flex"><InvalidKeys :count="bucket.invalidKeyCount" @review="navigateTo(`/files/${bucket.id}?tab=keys`)" /></span>
										<UButton :to="`/files/${bucket.id}`" label="Files" icon="i-lucide-folder" color="neutral" variant="ghost" />
										<UButton :to="`/files/${bucket.id}?tab=keys`" label="Access keys" icon="i-lucide-key-round" color="neutral" variant="ghost" />
										<UButton v-if="bucket.role === 'manager'" :to="`/files/${bucket.id}?tab=sharing`" label="Sharing" icon="i-lucide-users" color="neutral" variant="ghost" />
										<UButton
								v-else-if="bucket.role === 'owner'" color="neutral" variant="ghost" label="Manage"
								:aria-expanded="expanded === bucket.id" :trailing-icon="expanded === bucket.id ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
								@click="expanded = expanded === bucket.id ? '' : bucket.id"
										/>
										<p v-else class="text-muted">{{ bucket.role === 'viewer' ? 'Read only' : 'Read and write' }}</p>
									</div>
								</div>
							</UContextMenu>
							<div v-if="expanded === bucket.id && bucket.role === 'owner'" class="flex flex-wrap items-start gap-3 bg-muted p-5">
								<BucketSettings :bucket="bucket" :available="available" @saved="refresh()" />
								<StorageDialog
							title="Transfer ownership?" submit="Transfer ownership" success="Ownership transferred"
							:description="`You will lose all access to ${bucket.name} immediately. You cannot undo this.`"
							:key-impact="{ bucketId: bucket.id, userId: data.userId }" :save="() => transfer(bucket.id)" @open="recipient = ''" @saved="refresh()"
								>
									<template #trigger><UButton label="Transfer ownership" color="neutral" variant="outline" /></template>
									<UFormField label="New owner email" name="email" :help="`Choose a verified member who can create buckets and has a free slot and ${storageSize(bucket.quotaBytes)} available.`">
										<MemberEmailInput v-model="recipient" :bucket-id="bucket.id" />
									</UFormField>
									<UCheckbox name="confirmTransfer" required label="I understand I will lose access." />
								</StorageDialog>
								<StorageDialog
							title="Delete bucket?" submit="Delete bucket" success="Bucket deleted"
							:description="`Permanently delete ${bucket.name} for everyone? Only empty buckets can be deleted. This cannot be undone.`"
							:key-impact="{ bucketId: bucket.id }" :save="() => remove(bucket.id)" @saved="refresh()"
								>
									<template #trigger><UButton label="Delete bucket" variant="link" :disabled="!!(bucket.objectCount || bucket.usedBytes || bucket.reservedBytes)" /></template>
								</StorageDialog>
								<UButton :to="`/files/${bucket.id}?tab=sharing`" label="Sharing" icon="i-lucide-users" color="neutral" variant="outline" class="ms-auto" />
							</div>
						</section>
					</div>
				</template>
			</section>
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
	.bucket-row { grid-template-columns: minmax(0, 1fr) 6rem minmax(10rem, .85fr) 23.5rem; }
}

/* A row answers the pointer: a crimson edge grows from the middle, its tile fills, the name leans in. */
.row { position: relative; }
.row::before {
	content: ''; position: absolute; inset-block: 0; inset-inline-start: 0; width: 3px;
	background: var(--ui-primary); scale: 1 0; transition: scale .5s var(--ease-settle);
}
.row.hot::before { scale: 1; }
.chip {
	flex: none; width: .6rem; height: .6rem; box-shadow: inset 0 0 0 1px var(--ui-text-muted);
	transition: background-color .25s, box-shadow .25s, rotate .6s var(--ease-overshoot);
}
.hot .chip { background: var(--ui-primary); box-shadow: none; rotate: 90deg; }
.name bdi { display: inline-block; transition: translate .5s var(--ease-overshoot), color .25s; }
.hot .name bdi { translate: .25rem 0; }
.name:is(:hover, :focus-visible) bdi { color: var(--ui-primary); text-decoration: underline; text-underline-offset: 3px; }
.spin :deep([data-slot=leadingIcon]) { transition: rotate .7s var(--ease-overshoot); }
.spin:is(:hover, :focus-visible) :deep([data-slot=leadingIcon]) { rotate: 180deg; }
@media (prefers-reduced-motion: no-preference) {
	.row { animation: row .7s var(--ease-settle) calc(min(var(--i), 12) * 35ms) backwards; }
	@keyframes row { from { opacity: 0; translate: 0 .6rem; } }
}
</style>
