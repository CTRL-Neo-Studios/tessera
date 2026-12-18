<script setup lang="ts">
async function checkStorage(probe = false) {
	if (probe) return $fetch('/api/v1/storage/health', { method: 'POST', body: {} })
	return $fetch('/api/v1/storage/health', { retry: false })
}

const { state: health, isLoading, error, execute } = useAsyncState(checkStorage, null, { resetOnExecute: false })
const { state: status, isLoading: refreshing, error: statusError, execute: refresh } = useAsyncState(
	() => $fetch('/api/v1/storage/status', { retry: false }), null, { resetOnExecute: false },
)
const report = ref('')

async function bind() {
	await $fetch('/api/v1/storage/bind', { method: 'POST', body: {} })
	report.value = 'The parent marker matches this instance.'
}

async function run(task: 'cleanup' | 'reconcile') {
	try {
		if (task === 'cleanup') {
			const result = await $fetch('/api/v1/storage/cleanup', { method: 'POST', body: {} })
			report.value = `${result.expired} uploads expired · ${result.cleaned} revisions reclaimed · ${result.failed} failed.`
			if (result.failed) report.value += ' Check parent access and retry after 10 minutes.'
		} else {
			const result = await $fetch('/api/v1/storage/reconcile', { method: 'POST', body: {} })
			report.value = `${result.checked} checked · ${result.issues} issues. ${result.detail}`
		}
	} finally {
		void refresh()
	}
}
</script>

<template>
	<section class="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
		<div class="sheet space-y-4 p-5">
			<h2 class="flex items-center gap-2"><UIcon name="i-lucide-hard-drive" /> Connection</h2>
			<div v-if="health?.location" class="wrap-anywhere">
				<p class="font-mono">{{ health.location.bucket }}/{{ health.location.prefix }}</p>
				<p class="text-muted">{{ health.location.endpoint }} · {{ health.location.region }}</p>
			</div>
			<p v-if="isLoading" role="status">Checking parent storage…</p>
			<p v-else-if="error" role="alert">Storage check unavailable. Check your connection and operator access.</p>
			<div v-else-if="health" :role="health.ok ? 'status' : 'alert'" class="wrap-anywhere">
				<p class="flex items-start gap-2"><UIcon :name="health.ok ? 'i-lucide-circle-check' : 'i-lucide-triangle-alert'" class="mt-0.5 size-4 shrink-0" />{{ health.message }}</p>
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
					:save="bind" @open="report = ''" @saved="refresh()"
				>
					<template #trigger><UButton label="Bind or verify" color="neutral" variant="outline" :disabled="isLoading" /></template>
				</StorageDialog>
			</div>
			<p v-if="report" role="status" class="wrap-anywhere">{{ report }}</p>
		</div>
		<div class="sheet space-y-4 p-5">
			<div class="flex flex-wrap items-center justify-between gap-3">
				<h2>Maintenance</h2>
				<UButton label="Refresh status" icon="i-lucide-refresh-cw" color="neutral" variant="ghost" :loading="refreshing" @click="refresh()" />
			</div>
			<div v-if="health?.location" class="flex flex-wrap gap-3">
				<StorageDialog
					title="Run storage cleanup?" submit="Run cleanup" success="Cleanup pass finished"
					description="Release expired reservations and remove abandoned uploads and revisions retired at least seven days ago. This permanently removes eligible bytes."
					:save="() => run('cleanup')" @open="report = ''"
				>
					<template #trigger><UButton label="Run cleanup" color="neutral" variant="outline" :disabled="isLoading" /></template>
				</StorageDialog>
				<StorageDialog
					title="Run reconciliation?" submit="Run reconciliation" success="Reconciliation pass finished"
					description="Check storage records against parent storage and report discrepancies."
					:save="() => run('reconcile')" @open="report = ''"
				>
					<template #trigger><UButton label="Run reconciliation" color="neutral" variant="outline" :disabled="isLoading" /></template>
				</StorageDialog>
			</div>
			<p v-if="statusError" role="alert">Could not load storage status. Check your connection and operator access.</p>
			<p v-else-if="!status" role="status">Loading storage status…</p>
			<template v-else>
				<p class="text-muted">
					{{ status.scheduled ? 'Cleanup every 10 minutes · Reconciliation hourly' : 'Scheduling off · Run maintenance manually.' }}
				</p>
				<div>
					<p>{{ status.queue.expired }} expired uploads · {{ status.queue.pending }} pending cleanup jobs · {{ status.queue.due }} due now</p>
					<p v-if="status.queue.expired || status.queue.due" class="text-muted">Run cleanup to release expired reservations and reclaim eligible bytes.</p>
					<p v-if="status.queue.retry" role="alert" class="text-primary">
						{{ status.queue.retry }} in progress or waiting for retry. If this persists, test the connection and retry cleanup after 10 minutes.
					</p>
				</div>
				<div v-for="task in status.maintenance" :key="task.action" class="wrap-anywhere">
					<p>
						{{ task.action === 'storage:cleanup' ? 'Cleanup' : 'Reconciliation' }} ·
						<template v-if="task.last">
							{{ task.last.outcome }} · <time :datetime="task.last.at">{{ new Date(task.last.at).toLocaleString() }}</time>
						</template>
						<template v-else>No run recorded</template>
					</p>
					<p v-if="task.last?.resource" class="text-muted">{{ task.last.resource }}</p>
					<p v-if="task.last?.outcome === 'failed'" role="alert" class="text-primary">Test the connection, verify the parent binding and retry.</p>
					<p v-else-if="task.last?.outcome === 'warning'" role="alert" class="text-primary">Review the reported issues before running maintenance again.</p>
					<p v-if="task.stale" role="alert" class="text-primary">No recent scheduled run. Check the scheduler and run manually.</p>
				</div>
				<details class="border-t pt-3">
					<summary class="cursor-pointer">Recent audit events ({{ status.recent.length }})</summary>
					<p v-if="!status.recent.length" class="pt-2 text-muted">No storage events recorded.</p>
					<ol class="divide-y">
						<li v-for="event in status.recent" :key="event.id" class="py-2 wrap-anywhere">
							<p>{{ event.action }} · {{ event.outcome }} · <time :datetime="event.at">{{ new Date(event.at).toLocaleString() }}</time></p>
							<p class="text-xs text-muted">Actor: {{ event.actorId ?? 'Not recorded' }}</p>
							<p v-if="event.resource" class="text-xs text-muted">{{ event.resource }}</p>
						</li>
					</ol>
				</details>
			</template>
		</div>
	</section>
</template>
