<script setup lang="ts">
async function checkStorage(probe = false) {
	if (probe) return $fetch('/api/v1/storage/health', { method: 'POST', body: {} })
	return $fetch('/api/v1/storage/health', { retry: false })
}

const { state: health, isLoading, error, execute } = useAsyncState(checkStorage, null, { resetOnExecute: false })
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
		</div>
	</section>
</template>
