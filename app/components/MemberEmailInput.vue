<script setup lang="ts">
const props = defineProps<{ bucketId?: string }>()
const email = defineModel<string>({ required: true })
const open = ref(false)
const items = shallowRef<string[]>([])
const message = ref('')
const search = useDebounceFn((prefix: string, signal: AbortSignal) => $fetch('/api/v1/users/recipients', {
	method: 'POST', body: { prefix, bucketId: props.bucketId }, signal,
}), 250)

watch([open, email, () => props.bucketId], async ([show, prefix], _, onCleanup) => {
	items.value = []
	if (!show || prefix.length < 2) {
		message.value = 'Type at least two characters for suggestions.'
		return
	}
	message.value = 'Looking for members…'
	const controller = new AbortController()
	onCleanup(() => {
		search.cancel()
		controller.abort()
	})
	try {
		const matches = await search(prefix, controller.signal)
		if (controller.signal.aborted) return
		items.value = matches
		message.value = 'No suggestions. Enter the full email address.'
	} catch {
		if (!controller.signal.aborted) message.value = 'Suggestions unavailable. Enter the full email address.'
	}
})
</script>

<template>
	<UInputMenu
		v-model.trim="email" v-model:open="open" mode="autocomplete" type="email" required
		:items="items" ignore-filter :reset-search-term-on-blur="false" class="w-full" size="lg"
	>
		<template #empty><span role="status">{{ message }}</span></template>
	</UInputMenu>
</template>
