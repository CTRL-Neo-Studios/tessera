<script setup lang="ts">
async function checkStorage(probe = false) {
	if (probe) return $fetch('/api/v1/storage/health', { method: 'POST', body: {} })
	return $fetch('/api/v1/storage/health', { retry: false })
}

const { state: health, isLoading, error, execute } = useAsyncState(checkStorage, null, { resetOnExecute: false })
const report = ref('')

async function bind() {
	await $fetch('/api/v1/storage/bind', { method: 'POST', body: {} })
	report.value = 'The parent marker matches this instance.'
}

async function cleanup() {
	const result = await $fetch('/api/v1/storage/cleanup', { method: 'POST', body: {} })
	report.value = `${result.expired} uploads expired · ${result.cleaned} revisions reclaimed · ${result.failed} failed.`
	if (result.failed) report.value += ' Check parent access and retry after 10 minutes.'
}
</script>

<template>
	<section class="grid gap-6 border-b py-8 sm:grid-cols-[1fr_2fr]">
		<h2>Parent storage</h2>
		<div class="min-w-0 space-y-3 text-sm">
			<div v-if="health?.location" class="wrap-anywhere">
				<p class="font-mono">{{ health.location.bucket }}/{{ health.location.prefix }}</p>
				<p class="text-muted">{{ health.location.endpoint }} · {{ health.location.region }}</p>
			</div>
			<p v-if="isLoading" role="status">Checking parent storage…</p>
			<p v-else-if="error" role="alert">Storage check unavailable. Check your connection and operator access.</p>
			<div v-else-if="health" :role="health.ok ? 'status' : 'alert'" class="wrap-anywhere">
				<p :class="{ 'text-primary': !health.ok }">{{ health.message }}</p>
				<time :datetime="health.checkedAt" class="text-xs text-muted">Checked {{ new Date(health.checkedAt).toLocaleString() }}</time>
			</div>
			<div class="flex flex-wrap items-center gap-3">
				<UButton v-if="health?.location" label="Test connection" color="neutral" variant="outline" :loading="isLoading" @click="execute(0, true)" />
				<UButton v-else-if="error" label="Retry" color="neutral" variant="outline" :loading="isLoading" @click="execute()" />
				<span v-if="health?.location" class="text-xs text-muted">Writes, reads and deletes a temporary object.</span>
			</div>
			<div v-if="health?.location" class="flex flex-wrap gap-3">
				<StorageDialog
					title="Bind parent storage?" submit="Bind or verify" success="Parent verified"
					description="On first use, this writes an instance marker to the empty prefix shown above. Use this prefix only with this database. If already bound, this verifies the marker."
					:save="bind" @open="report = ''"
				>
					<template #trigger><UButton label="Bind or verify" color="neutral" variant="outline" :disabled="isLoading" /></template>
				</StorageDialog>
				<StorageDialog
					title="Run storage cleanup?" submit="Run cleanup" success="Cleanup pass finished"
					description="Release expired reservations and remove abandoned uploads and revisions retired at least seven days ago. This permanently removes eligible bytes."
					:save="cleanup" @open="report = ''"
				>
					<template #trigger><UButton label="Run cleanup" color="neutral" variant="outline" :disabled="isLoading" /></template>
				</StorageDialog>
			</div>
			<p v-if="report" role="status">{{ report }}</p>
		</div>
	</section>
</template>
