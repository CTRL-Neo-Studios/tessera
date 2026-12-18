<script setup lang="ts">
defineProps<{ title: string, total: number, allocated: number }>()
</script>

<template>
	<header class="sheet flex flex-wrap items-center gap-x-8 gap-y-4 p-4 sm:p-5">
		<div class="min-w-0 grow basis-64 space-y-2.5 wrap-anywhere">
			<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
				<h2>{{ title }}</h2>
				<p aria-live="polite"><strong class="text-highlighted">{{ storageSize(total - allocated) }}</strong> available</p>
			</div>
			<UProgress v-if="total" :model-value="allocated" :max="total" aria-label="Allocated storage" size="sm" />
			<div class="flex flex-wrap justify-between gap-x-4 gap-y-1 text-muted">
				<p>{{ storageSize(allocated) }} of {{ storageSize(total) }} allocated</p>
				<slot />
			</div>
		</div>
		<slot name="actions" />
	</header>
</template>
