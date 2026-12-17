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
const panel = ref<'keys' | 'members'>()
const controls = useTemplateRef('controls')
const rows = useTemplateRef('rows')
const heading = useTemplateRef('heading')
const request = computed(() => new URLSearchParams({
	prefix: prefix.value + search.value, after: after.value, limit: '50', ...(!search.value && { delimiter: '/' }),
}).toString())

// Keep literal object keys out of route paths. Use the original escaped query even for '+' and '%2F'.
const { data, error, status, refresh } = useLazyAsyncData(`files:${id}`, async (_, { signal }) => {
	const params = request.value
	const [account, page] = await Promise.all([
		$fetch('/api/v1/buckets', { signal, retry: false }),
		$fetch(`/api/v1/buckets/${id}/objects?${params}`, { signal, retry: false }),
	])
	const bucket = account.buckets.find(item => item.id === id)
	if (!bucket) throw createError({ statusCode: 404 })
	return { bucket, self: account.userId, page, params }
}, { server: false, watch: [request] })
const bucket = computed(() => data.value?.bucket)
const page = computed(() => data.value?.params === request.value ? data.value.page : undefined)
const manager = computed(() => bucket.value?.role === 'owner' || bucket.value?.role === 'manager')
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
	rows.value?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus()
	return navigateTo(location(prefix.value, search.value, after.value), { replace: true })
}
async function changed() {
	await closeFile()
	await refresh()
	heading.value?.focus({ preventScroll: true })
}
async function showKeys() {
	panel.value = 'keys'
	await nextTick()
	controls.value?.focus()
}
function recheck() {
	if (document.visibilityState === 'visible' && status.value === 'success') refresh()
}
useEventListener('focus', recheck)
useEventListener('pageshow', event => { if (event.persisted) recheck() })
useIntervalFn(recheck, 60_000)
watch(() => bucket.value?.role, () => { panel.value = undefined })
</script>

<template>
	<main class="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12">
		<UButton to="/buckets" class="-ms-2.5 mb-4" icon="i-lucide-arrow-left" label="Buckets" color="neutral" variant="link" />
		<p v-if="error" role="alert">
			{{ [401, 403, 404].includes(error.statusCode ?? 0) ? 'This bucket is no longer available to you. Check your account or ask the owner for access.' : 'Could not load files. Check the prefix and your connection.' }}
			<UButton label="Retry" variant="link" @click="refresh()" />
			<UButton v-if="prefix || search || after" :to="location()" label="Bucket root" variant="link" />
		</p>
		<p v-else-if="!bucket || !data" role="status">Loading files…</p>
		<template v-else>
			<header class="flex flex-wrap items-end justify-between gap-5 border-b pb-6">
				<div class="min-w-0">
					<h1 ref="heading" tabindex="-1">Files</h1>
					<p class="mt-3 text-sm text-muted wrap-anywhere">
						<span class="font-mono text-highlighted">{{ storageSize(bucket.quotaBytes - bucket.usedBytes - bucket.reservedBytes) }}</span> free of {{ storageSize(bucket.quotaBytes) }} · {{ bucket.role }}
					</p>
				</div>
				<div class="flex flex-wrap items-center gap-2">
					<UButton v-if="manager" label="Sharing" icon="i-lucide-users" color="neutral" variant="outline" :aria-expanded="panel === 'members'" @click="panel = panel === 'members' ? undefined : 'members'" />
					<UButton label="Access keys" icon="i-lucide-key-round" color="neutral" variant="outline" :aria-expanded="panel === 'keys'" @click="panel = panel === 'keys' ? undefined : 'keys'" />
					<FileTransfer v-if="bucket.role !== 'viewer'" :bucket-id="id" :prefix="prefix" @changed="refresh()" />
				</div>
			</header>
			<p v-if="bucket.invalidKeyCount" class="mt-4 border-s-2 border-primary ps-3 text-sm">Review {{ bucket.invalidKeyCount }} invalid {{ bucket.invalidKeyCount === 1 ? 'key' : 'keys' }} under Access keys.</p>
			<div v-if="panel" ref="controls" tabindex="-1">
				<BucketKeys v-if="panel === 'keys'" :bucket="bucket" :self="data.self" @saved="refresh()" />
				<BucketMembers v-else-if="manager" class="mt-5 border-s-2 border-primary bg-muted p-4" :bucket-id="id" :self="data.self" @saved="refresh()" />
			</div>
			<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 py-5">
				<nav aria-label="File location" class="flex min-w-0 flex-wrap items-center gap-2 font-mono text-sm wrap-anywhere">
					<NuxtLink :to="location()" class="flex min-w-0 items-center gap-2 py-2 font-semibold text-highlighted hover:underline"><UIcon name="i-lucide-database" class="shrink-0" />{{ bucket.name }}</NuxtLink>
					<span v-if="crumbs[0] && crumbs[0].path.indexOf('/') < crumbs[0].path.length - 1">…</span>
					<template v-for="folder in crumbs" :key="folder.path">
						<UIcon name="i-lucide-chevron-right" class="shrink-0 text-muted" />
						<NuxtLink :to="location(folder.path)" class="min-w-0 py-2 whitespace-pre-wrap hover:underline" :title="folder.path">{{ folder.name }}</NuxtLink>
					</template>
				</nav>
				<form role="search" class="flex w-full items-center gap-2 sm:w-auto" @submit.prevent="navigateTo(location(prefix, draft))">
					<UFormField label="Search by prefix" name="q" class="min-w-0 grow" :ui="{ label: 'sr-only' }">
						<UInput v-model="draft" type="search" placeholder="Starts with…" size="lg" class="w-full" />
					</UFormField>
					<UButton type="submit" label="Search" color="neutral" variant="outline" size="lg" />
					<UButton icon="i-lucide-refresh-cw" aria-label="Refresh files" color="neutral" variant="ghost" size="lg" :disabled="status === 'pending'" @click="refresh()" />
				</form>
			</div>
			<p v-if="search" class="mb-3 text-sm wrap-anywhere">Keys starting with <code class="whitespace-pre-wrap">{{ prefix + search }}</code> <UButton :to="location(prefix)" variant="link" label="Clear search" /></p>
			<p v-if="!page" role="status">Loading files…</p>
			<section v-else ref="rows" aria-label="Bucket contents" :aria-busy="status === 'pending'" class="border-b">
				<div class="file-row caption bg-muted py-2" aria-hidden="true">
					<span>Name</span><span class="hidden sm:block">Modified · UTC</span><span class="text-end">Size</span>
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
						<time :datetime="file.createdAt" class="hidden font-mono text-xs text-muted sm:block">{{ file.createdAt.slice(0, 16).replace('T', ' ') }}</time>
						<span class="text-end font-mono text-xs wrap-anywhere">{{ storageSize(file.size) }}</span>
					</button>
					<FileDetails v-if="selected === file.key" :key="file.etag" :bucket-id="id" :file="file" :can-delete="manager" @close="closeFile" @changed="changed">
						<FileShare :bucket-id="id" :self="data.self" :file="file" @keys="showKeys" @changed="refresh()" />
					</FileDetails>
				</div>
				<p v-if="!count" class="py-10 text-center text-sm text-muted">{{ after ? 'No more entries.' : search ? 'No matching keys.' : bucket.role === 'viewer' ? 'No files here.' : 'No files here. Upload a file to get started.' }}</p>
			</section>
			<footer v-if="page" class="mt-4 flex flex-wrap items-center gap-3 text-sm text-muted">
				<p role="status" class="me-auto">{{ status === 'pending' ? 'Refreshing…' : `${count} ${count === 1 ? 'entry' : 'entries'} shown` }}</p>
				<UButton v-if="after" :to="location(prefix, search)" label="First page" color="neutral" variant="link" />
				<UButton v-if="page.next" :to="location(prefix, search, page.next)" label="Next page" trailing-icon="i-lucide-arrow-right" color="neutral" variant="outline" />
			</footer>
		</template>
	</main>
</template>

<style scoped>
.file-row {
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(5rem, 30%);
	align-items: center;
	gap: 0.75rem;
	padding-inline: 0.75rem;
}
@media (min-width: 40rem) {
	.file-row { grid-template-columns: minmax(0, 1fr) 10rem 10rem; }
}
.entry {
	width: 100%;
	padding-block: 0.8rem;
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
