<script setup lang="ts">
// A bucket's invalid access keys, as a warning button beside its actions. The explanation waits in a popover.
const props = defineProps<{ count: number }>()
const emit = defineEmits<{ review: [] }>()
const open = ref(false)
const title = computed(() => `${props.count} invalid access ${props.count === 1 ? 'key' : 'keys'}`)
</script>

<template>
	<UPopover v-model:open="open" :ui="{ content: 'max-w-72 space-y-2 p-4 text-sm' }">
		<UButton color="error" variant="soft" icon="i-lucide-triangle-alert" :label="String(count)" :aria-label="title" :title="title" />
		<template #content>
			<p class="font-semibold text-highlighted">{{ title }}</p>
			<p class="text-muted">Review why, create replacements and update affected applications.</p>
			<UButton label="Review keys" variant="link" trailing-icon="i-lucide-arrow-right" class="px-0" @click="open = false; emit('review')" />
		</template>
	</UPopover>
</template>
