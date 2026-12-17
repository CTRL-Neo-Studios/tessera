<script setup lang="ts">
defineProps<{ title: string, total: number, allocated: number }>()
</script>

<template>
	<header class="grid items-end gap-6 border-b pb-8 sm:grid-cols-[1fr_2fr]">
		<h1>{{ title }}</h1>
		<div class="min-w-0 space-y-3 text-sm wrap-anywhere">
			<p aria-live="polite" class="text-lg text-highlighted">
				<strong class="font-mono">{{ storageSize(total - allocated) }}</strong> available
			</p>
			<UProgress v-if="total" :model-value="allocated" :max="total" aria-label="Allocated storage" size="sm" />
			<div class="flex flex-wrap justify-between gap-x-4 gap-y-1 text-muted">
				<p>{{ storageSize(allocated) }} of {{ storageSize(total) }} allocated</p>
				<slot />
			</div>
		</div>
	</header>
</template>
