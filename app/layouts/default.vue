<script setup lang="ts">
const { loggedIn, signOut, user } = useUserSession()
const route = useRoute()
const { sections } = useInstanceSettings()
const { data: directory } = useBucketDirectory()
const open = ref(false)
const inSettings = computed(() => route.path.startsWith('/settings'))
const pages = computed(() => [
	{ label: 'Buckets', icon: 'i-lucide-layers', to: '/buckets', active: ['/', '/buckets'].includes(route.path) },
	...(sections.value.length ? [{
		label: 'Settings', icon: 'i-lucide-settings', value: 'settings', active: inSettings.value,
		children: sections.value.map(({ label, icon, to }) => ({ label, icon, to })),
	}] : []),
])
const buckets = computed(() => directory.value?.buckets.map(bucket => ({
	label: bucket.name, to: `/files/${bucket.id}`, icon: 'i-lucide-database',
	badge: bucket.invalidKeyCount ? { label: `${bucket.invalidKeyCount} invalid`, color: 'error' as const, variant: 'soft' as const } : undefined,
})) ?? [])
// Controlled so arriving on a settings page reveals its section even after the menu was collapsed.
const expanded = ref<string[]>([])
watch(inSettings, (active) => {
	if (active && !expanded.value.includes('settings')) expanded.value = [...expanded.value, 'settings']
}, { immediate: true })
const groups = computed(() => [
	// Settings sections already have their own group, so the palette keeps the overview link flat.
	{ id: 'pages', label: 'Go to', items: [...pages.value.map(({ label, icon, to = '/settings' }) => ({ label, icon, to })), { label: 'Account', icon: 'i-lucide-user', to: '/account' }] },
	{ id: 'settings', label: 'Instance settings', items: sections.value },
	{ id: 'buckets', label: 'Open bucket', items: buckets.value },
])
// A bucket's pages show a breadcrumb instead; the page supplies its own heading.
// Settings sections have no tabs, so the navbar names the open one.
const title = computed(() => route.params.id ? undefined : inSettings.value ? sections.value.find(item => item.to === route.path)?.label ?? 'Settings' : route.path === '/account' ? 'Account' : 'Buckets')
watch(() => route.path, () => { open.value = false })
const toast = useToast()
const pending = ref(false)

watch(loggedIn, (active) => {
	if (!active) toast.clear()
})

async function logout() {
	pending.value = true
	try {
		await signOut()
	} catch {
		toast.add({ title: 'Could not sign out. Try again.', color: 'error' })
	} finally {
		pending.value = false
	}
}
</script>

<template>
	<UDashboardGroup unit="rem" storage-key="tessera">
		<UDashboardSidebar
			id="workspace" v-model:open="open" collapsible resizable :default-size="16" :min-size="13" :max-size="22" :collapsed-size="4.5"
			class="bg-muted dark:bg-default" :ui="{ root: 'border-e-0', content: 'bg-muted dark:bg-default', header: 'px-3', body: 'px-3', footer: 'p-3 flex-wrap' }"
		>
			<template #header="{ collapsed }">
				<NuxtLink to="/buckets" class="flex min-w-0" :class="{ 'mx-auto': collapsed }" @click="open = false">
					<TesseraLogo :collapsed="collapsed" />
				</NuxtLink>
			</template>
			<template #default="{ collapsed }">
				<UDashboardSearchButton :collapsed="collapsed" label="Quick search" class="justify-start" />
				<UNavigationMenu v-model="expanded" :items="pages" :collapsed="collapsed" orientation="vertical" tooltip popover aria-label="Workspace" class="nav">
					<template v-if="collapsed" #item-leading="{ item }">
						<UIcon :name="item.icon" class="size-5" />
						<span class="sr-only">{{ item.label }}</span>
					</template>
				</UNavigationMenu>
				<div v-if="buckets.length && !collapsed" class="min-w-0 pt-2">
					<p class="caption mb-2 flex items-center gap-2 px-2"><i class="dia" />Open bucket</p>
					<UNavigationMenu :items="buckets" orientation="vertical" aria-label="Open bucket" color="neutral" class="nav" />
				</div>
			</template>
			<template #footer="{ collapsed }">
				<UButton
					to="/account" color="neutral" variant="ghost" aria-label="Account" :title="user?.email"
					:active="route.path === '/account'" class="min-w-0 flex-1" :class="{ 'justify-center': collapsed }"
				>
					<UAvatar :alt="user?.name" size="sm" />
					<span v-if="!collapsed" class="min-w-0 text-start">
						<span class="block truncate">{{ user?.name }}</span>
						<span class="block text-xs font-normal text-muted">Account</span>
					</span>
				</UButton>
				<UButton color="neutral" variant="ghost" icon="i-lucide-log-out" class="mx-auto" aria-label="Sign out" title="Sign out" :loading="pending" @click="logout" />
			</template>
		</UDashboardSidebar>
		<UDashboardSearch :groups="groups" :search-delay="0" placeholder="Find a bucket or page…" />
		<UDashboardPanel class="not-dark:[--canvas:var(--ui-bg)]">
			<UDashboardNavbar class="navbar" :title="title" :ui="{ title: 'text-lg tracking-tight' }">
				<template #leading><UDashboardSidebarCollapse /></template>
				<template v-if="route.params.id" #trailing><BucketCrumbs /></template>
				<template #right>
					<UDashboardSearchButton collapsed variant="ghost" class="lg:hidden" aria-label="Quick search" />
					<UColorModeButton size="lg" />
				</template>
			</UDashboardNavbar>
			<slot />
		</UDashboardPanel>
	</UDashboardGroup>
</template>
