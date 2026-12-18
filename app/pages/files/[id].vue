<script setup lang="ts">
definePageMeta({ auth: 'user', validate: route => /^[\da-f-]{36}$/i.test(String(route.params.id)) })
const route = useRoute()
const id = String(route.params.id)
const query = (key: string) => typeof route.query[key] === 'string' ? route.query[key] : ''
const prefix = computed(() => query('prefix'))
const search = computed(() => query('q'))
const after = computed(() => query('after'))
const selected = computed(() => query('file'))
const draft = ref(search.value)
watch([prefix, search], () => { draft.value = search.value })
const uploading = useState('bucket-upload', () => false)
onBeforeRouteLeave(() => { uploading.value = false })
const inspector = useTemplateRef('inspector')
const { data: directory, error: directoryError, refetch: loadDirectory } = useBucketDirectory()
const rows = useTemplateRef('rows')
const heading = useTemplateRef('heading')
const request = computed(() => new URLSearchParams({
	prefix: prefix.value + search.value, after: after.value, limit: '50', ...(!search.value && { delimiter: '/' }),
}).toString())

// Keep literal object keys out of route paths. Use the original escaped query even for '+' and '%2F'.
const fetchObjects = useRequestFetch()
const listing = useQuery({
	key: () => ['objects', id, request.value],
	query: ({ signal }) => fetchObjects(`/api/v1/buckets/${id}/objects?${request.value}`, { signal, retry: false }),
})
const bucket = computed(() => directory.value?.buckets.find(item => item.id === id))
const data = computed(() => bucket.value && directory.value && { bucket: bucket.value, self: directory.value.userId })
const page = listing.data
const error = computed(() => listing.error.value ?? directoryError.value
	?? (directory.value && !bucket.value ? { statusCode: 404 } : null))
const status = computed(() => listing.asyncStatus.value === 'loading' ? 'pending' : listing.status.value)
// Uploads and deletions also change bucket usage in the directory.
function refresh() {
	return Promise.all([listing.refetch(), loadDirectory()])
}
const detail = computed(() => page.value?.objects.find(file => file.key === selected.value))
watch(() => detail.value?.key, (key, previous) => {
	if (key) {
		inspector.value?.scrollTo(0, 0)
		inspector.value?.focus({ preventScroll: true })
	} else if (previous && !selected.value) {
		rows.value?.querySelectorAll('button').forEach((button) => {
			if (button.title === previous) button.focus({ preventScroll: true })
		})
	}
}, { flush: 'post' })
const manager = computed(() => bucket.value?.role === 'owner' || bucket.value?.role === 'manager')
const tabs = computed(() => [
	{ label: 'Files', icon: 'i-lucide-folder', value: 'files' },
	...(manager.value ? [{ label: 'Sharing', icon: 'i-lucide-users', value: 'sharing' }] : []),
	{
		label: 'Access keys', icon: 'i-lucide-key-round', value: 'keys',
		badge: bucket.value?.invalidKeyCount ? { label: `${bucket.value.invalidKeyCount} invalid`, color: 'error' as const, variant: 'soft' as const } : undefined,
	},
])
// The tab lives in the URL so the breadcrumb's quick actions and links can open it.
const tab = computed({
	get: () => tabs.value.some(item => item.value === query('tab')) ? query('tab') : 'files',
	set: value => navigateTo({ path: route.path, query: { ...route.query, file: undefined, tab: value === 'files' ? undefined : value } }, { replace: true }),
})
const count = computed(() => page.value ? page.value.objects.length + page.value.prefixes.length : 0)
const crumbs = computed(() => {
	let path = prefix.value
	const parts = []
	while (path && parts.length < 3) {
		const start = path.length === 1 ? 0 : path.lastIndexOf('/', path.length - 2) + 1
		parts.unshift({ path, name: path.slice(start, -1) || '/' })
		path = path.slice(0, start)
	}
	return parts
})
useHead({ title: () => bucket.value ? `${bucket.value.name} · Files` : 'Files' })

function location(folder = '', q = '', cursor = '', file = '') {
	return { path: route.path, query: { prefix: folder || undefined, q: q || undefined, after: cursor || undefined, file: file || undefined } }
}
function select(file = '') {
	return navigateTo(location(prefix.value, search.value, after.value, file))
}
function closeFile() {
	return navigateTo(location(prefix.value, search.value, after.value), { replace: true })
}
const toast = useToast()
async function removeFolder() {
	const result = await $fetch(`/api/v1/buckets/${id}/folder`, { method: 'DELETE', body: { prefix: prefix.value } })
	if (result.busy) toast.add({ title: `${result.busy} ${result.busy === 1 ? 'file is' : 'files are'} still uploading and ${result.busy === 1 ? 'was' : 'were'} kept`, color: 'warning' })
}
function folderDeleted() {
	const path = prefix.value
	navigateTo(location(path.slice(0, path.lastIndexOf('/', path.length - 2) + 1)))
	refresh()
}

async function changed() {
	await closeFile()
	await refresh()
	heading.value?.focus({ preventScroll: true })
}
function recheck() {
	if (document.visibilityState === 'visible' && status.value === 'success') refresh()
}
useEventListener('pageshow', event => { if (event.persisted) recheck() })
useIntervalFn(recheck, 60_000)
</script>

<template>
	<main class="relative flex min-h-0 flex-1 bg-(--canvas) text-sm tabular-nums">
		<div class="flex min-w-0 flex-1 flex-col overflow-auto pt-(--ui-header-height)" :class="{ 'max-xl:invisible': tab === 'files' && detail }">
			<p v-if="error" role="alert" class="p-5">
				<UButton to="/buckets" icon="i-lucide-arrow-left" label="Buckets" color="neutral" variant="link" />
				{{ [401, 403, 404].includes(error.statusCode ?? 0) ? 'This bucket is no longer available to you. Check your account or ask the owner for access.' : 'Could not load files. Check the prefix and your connection.' }}
				<UButton label="Retry" variant="link" @click="refresh()" />
				<UButton v-if="prefix || search || after" :to="location()" label="Bucket root" variant="link" />
			</p>
			<p v-else-if="!bucket || !data" role="status" class="p-5">Loading files…</p>
			<template v-else>
				<h1 ref="heading" tabindex="-1" class="sr-only">{{ bucket.name }}</h1>
				<header class="mx-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b sm:mx-6">
					<UTabs v-model="tab" :items="tabs" :content="false" variant="link" size="lg" class="-mb-px min-w-0" :ui="{ list: 'border-0', leadingIcon: 'max-sm:hidden' }" />
					<div class="flex items-center gap-3 py-2">
						<p class="text-xs text-muted wrap-anywhere">
							<span class="text-highlighted" :title="storageSize(bucket.quotaBytes - bucket.usedBytes - bucket.reservedBytes)">{{ storageSize(bucket.quotaBytes - bucket.usedBytes - bucket.reservedBytes, 'compact') }}</span> free of {{ storageSize(bucket.quotaBytes) }} · {{ bucket.role }}
						</p>
						<FileTransfer v-if="bucket.role !== 'viewer'" v-model:open="uploading" :bucket-id="id" :prefix="prefix" @changed="refresh()" />
					</div>
				</header>
				<BucketMembers v-if="tab === 'sharing'" :bucket-id="id" :self="data.self" class="mx-4 py-5 sm:mx-6" @saved="refresh()" />
				<BucketKeys v-else-if="tab === 'keys'" :bucket="bucket" :self="data.self" class="mx-4 py-5 sm:mx-6" @saved="refresh()" />
				<template v-else>
					<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
						<div class="flex min-w-0 flex-wrap items-center gap-x-3">
							<nav aria-label="File location" class="flex min-w-0 flex-wrap items-center gap-2 font-mono text-sm wrap-anywhere">
								<NuxtLink :to="location()" class="flex items-center gap-2 py-2 font-sans font-medium text-highlighted hover:underline"><UIcon name="i-lucide-folder-open" />Root</NuxtLink>
								<span v-if="crumbs[0] && crumbs[0].path.indexOf('/') < crumbs[0].path.length - 1">…</span>
								<template v-for="folder in crumbs" :key="folder.path">
									<UIcon name="i-lucide-chevron-right" class="shrink-0 text-muted" />
									<NuxtLink :to="location(folder.path)" class="min-w-0 py-2 whitespace-pre-wrap hover:underline" :title="folder.path">{{ folder.name }}</NuxtLink>
								</template>
							</nav>
							<StorageDialog
							v-if="manager && prefix" title="Delete folder?" submit="Delete folder" success="Folder deleted"
							description="This permanently deletes every file in this folder and its subfolders, for everyone. You cannot undo this."
							:save="removeFolder" @saved="folderDeleted"
							>
								<template #trigger><UButton label="Delete folder" icon="i-lucide-folder-x" color="error" variant="ghost" /></template>
								<code class="block bg-muted p-3 wrap-anywhere whitespace-break-spaces"><bdi>{{ prefix }}</bdi></code>
								<UCheckbox required label="I understand these files cannot be recovered." />
							</StorageDialog>
						</div>
						<form role="search" class="flex w-full max-w-full items-center gap-2 sm:w-auto" @submit.prevent="navigateTo(location(prefix, draft))">
							<UFormField label="Search by prefix" name="q" class="min-w-0 grow" :ui="{ label: 'sr-only', container: 'mt-0' }">
								<UInput v-model="draft" type="search" placeholder="Starts with…" size="lg" class="w-full" />
							</UFormField>
							<UButton type="submit" label="Search" color="neutral" variant="outline" size="lg" />
							<UButton icon="i-lucide-refresh-cw" aria-label="Refresh files" color="neutral" variant="ghost" size="lg" :disabled="status === 'pending'" @click="refresh()" />
						</form>
					</div>
					<p v-if="search" class="mb-3 px-4 wrap-anywhere sm:px-6">Keys starting with <code class="whitespace-pre-wrap">{{ prefix + search }}</code> <UButton :to="location(prefix)" variant="link" label="Clear search" /></p>
					<p v-if="!page" role="status" class="p-4">Loading files…</p>
					<section v-else :key="request" ref="rows" aria-label="Bucket contents" :aria-busy="status === 'pending'" class="sheet @container mx-4 min-h-44 flex-1 overflow-auto sm:mx-6">
						<div class="file-row caption sticky top-0 z-10 bg-muted py-2" aria-hidden="true">
							<span>Name</span><span class="hidden @lg:block">Modified · UTC</span><span class="text-end">Size</span>
						</div>
						<NuxtLink v-for="folder in page.prefixes" :key="folder" :to="location(folder)" class="file-row entry" :title="folder">
							<span class="flex min-w-0 items-center gap-3"><UIcon name="i-lucide-folder" class="size-5 shrink-0" /><bdi class="wrap-anywhere whitespace-pre-wrap">{{ folder.slice(prefix.length) }}</bdi></span>
							<UIcon name="i-lucide-chevron-right" class="col-end-[-1] justify-self-end text-muted" />
						</NuxtLink>
						<div v-for="file in page.objects" :key="file.key">
							<button type="button" class="file-row entry" :aria-expanded="selected === file.key" :title="file.key" @click="selected === file.key ? closeFile() : select(file.key)">
								<span class="flex min-w-0 items-center gap-3">
									<UIcon :name="selected === file.key ? 'i-lucide-check' : 'i-lucide-file'" class="size-5 shrink-0" />
									<bdi class="wrap-anywhere whitespace-pre-wrap">{{ file.key.slice(prefix.length) || file.key }}</bdi>
								</span>
								<time :datetime="file.createdAt" class="hidden font-mono text-xs text-muted @lg:block">{{ file.createdAt.slice(0, 16).replace('T', ' ') }}</time>
								<span class="text-end font-mono text-xs wrap-anywhere" :title="storageSize(file.size)">{{ storageSize(file.size, 'compact') }}</span>
							</button>
						</div>
						<p v-if="!count" class="py-10 text-center text-sm text-muted">{{ after ? 'No more entries.' : search ? 'No matching keys.' : bucket.role === 'viewer' ? 'No files here.' : 'No files here. Upload a file to get started.' }}</p>
					</section>
					<footer v-if="page" class="flex flex-wrap items-center gap-3 px-4 py-3 text-sm text-muted sm:px-6">
						<p role="status" class="me-auto">{{ status === 'pending' ? 'Refreshing…' : `${count} ${count === 1 ? 'entry' : 'entries'} shown` }}</p>
						<UButton v-if="after" :to="location(prefix, search)" label="First page" color="neutral" variant="link" />
						<UButton v-if="page.next" :to="location(prefix, search, page.next)" label="Next page" trailing-icon="i-lucide-arrow-right" color="neutral" variant="outline" />
					</footer>
				</template>
			</template>
		</div>
		<aside v-if="tab === 'files' && detail && data && !error" ref="inspector" tabindex="-1" aria-label="Selected file" class="absolute inset-0 overflow-auto bg-(--canvas) pt-(--ui-header-height) outline-none xl:static xl:w-[23rem] xl:pt-0" @keydown.esc="closeFile">
			<FileDetails :key="detail.key + ':' + detail.etag" :bucket-id="id" :file="detail" :can-delete="manager" @close="closeFile" @changed="changed">
				<FileShare :bucket-id="id" :self="data.self" :file="detail" @keys="tab = 'keys'" @changed="refresh()" />
			</FileDetails>
		</aside>
	</main>
</template>

<style scoped>
.file-row {
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(5rem, 30%);
	align-items: center;
	gap: 0.75rem;
	padding-inline: clamp(1rem, 4cqw, 1.5rem);
}
@container (min-width: 32rem) {
	.file-row { grid-template-columns: minmax(0, 1fr) 9rem 7rem; }
}
.entry {
	width: 100%;
	padding-block: .65rem;
	scroll-margin-top: 2.25rem;
	border-top: 1px solid var(--ui-border);
	text-align: start;
	font-size: 0.875rem;
	color: var(--ui-text-highlighted);
}
.entry:hover, .entry:focus-visible { background: var(--ui-bg-muted); }
.entry:focus-visible { outline-offset: -2px; }
.entry[aria-expanded=true] {
	box-shadow: inset 3px 0 var(--ui-primary);
	background: var(--ui-bg-muted);
	color: var(--ui-primary);
}
</style>
