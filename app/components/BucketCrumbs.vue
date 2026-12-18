<script setup lang="ts">
import type { BreadcrumbItem, DropdownMenuItem } from '@nuxt/ui'

const route = useRoute()
const toast = useToast()
const { copy } = useClipboard({ legacy: true })
const { data: directory } = useBucketDirectory()
const id = computed(() => String(route.params.id))
const bucket = computed(() => directory.value?.buckets.find(item => item.id === id.value))
const manager = computed(() => bucket.value?.role === 'owner' || bucket.value?.role === 'manager')
const switching = ref(false)
// Opens the files page's upload dialog.
const uploading = useState('bucket-upload', () => false)

const crumbs = computed<BreadcrumbItem[]>(() => [
	{ label: 'Buckets', icon: 'i-lucide-layers', to: '/buckets', class: 'max-sm:[&>[data-slot=linkLabel]]:sr-only' },
	{ slot: 'bucket' as const },
])
const groups = computed(() => [{
	id: 'buckets', label: 'Your buckets',
	items: directory.value?.buckets.map(item => ({
		label: item.name, suffix: item.role, icon: item.id === id.value ? 'i-lucide-check' : 'i-lucide-database',
		onSelect: () => {
			switching.value = false
			if (item.id !== id.value) navigateTo(`/files/${item.id}`)
		},
	})) ?? [],
}])

function tab(value?: string) {
	return {
		to: { path: route.path, query: { ...route.query, file: undefined, tab: value } },
		active: (route.query.tab || undefined) === value,
	}
}

const actions = computed<DropdownMenuItem[][]>(() => [
	bucket.value?.role === 'viewer' ? [] : [{ label: 'Upload file', icon: 'i-lucide-upload', onSelect: () => { uploading.value = true } }],
	[
		{ label: 'Files', icon: 'i-lucide-folder', ...tab() },
		...(manager.value ? [{ label: 'Sharing', icon: 'i-lucide-users', ...tab('sharing') }] : []),
		{ label: 'Access keys', icon: 'i-lucide-key-round', ...tab('keys') },
	],
	[{
		label: 'Copy bucket name', icon: 'i-lucide-copy', onSelect: async () => {
			try {
				await copy(bucket.value!.name)
				toast.add({ title: 'Bucket name copied', duration: 2000 })
			} catch {
				toast.add({ title: 'Clipboard unavailable', color: 'error' })
			}
		},
	}],
])
</script>

<template>
	<UBreadcrumb :items="crumbs" class="min-w-0" :ui="{ list: 'flex-nowrap', item: 'min-w-0 last:min-w-0' }">
		<template #bucket>
			<span v-if="bucket" class="flex min-w-0 items-center">
				<UPopover v-model:open="switching" :content="{ align: 'start' }">
					<UButton
						:label="bucket.name" color="neutral" variant="ghost" size="lg"
						class="min-w-0 font-semibold text-highlighted" :aria-label="`${bucket.name}, switch bucket`" :title="bucket.name"
					/>
					<template #content>
						<UCommandPalette :groups="groups" placeholder="Find a bucket…" class="h-80 w-80 max-w-[calc(100vw-2rem)]" />
					</template>
				</UPopover>
				<UDropdownMenu :items="actions" :content="{ align: 'end' }">
					<UButton icon="i-lucide-chevron-down" color="neutral" variant="ghost" size="lg" square aria-label="Bucket actions" />
				</UDropdownMenu>
			</span>
			<span v-else class="text-muted">Bucket</span>
		</template>
	</UBreadcrumb>
</template>
