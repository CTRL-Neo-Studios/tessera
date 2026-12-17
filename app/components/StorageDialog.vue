<script setup lang="ts">
const props = defineProps<{
	title: string
	description: string
	submit: string
	success: string
	save: () => Promise<unknown>
}>()
const emit = defineEmits<{ open: [], saved: [] }>()
const open = ref(false)
const pending = ref(false)
const error = ref('')
const toast = useToast()

function toggle(value: boolean) {
	if (pending.value) return
	if (value) {
		error.value = ''
		emit('open')
	}
	open.value = value
}

async function save() {
	if (pending.value) return
	pending.value = true
	error.value = ''
	try {
		await props.save()
		open.value = false
		toast.add({ id: 'storage-change', title: props.success, duration: 2500 })
		emit('saved')
	} catch (cause) {
		const failure = cause as { data?: { statusMessage?: string }, statusMessage?: string, statusCode?: number }
		error.value = failure.statusCode === 429 ? 'Too many requests. Wait a minute and try again.'
			: failure.data?.statusMessage || failure.statusMessage || 'Could not confirm this change. Reload to check before trying again.'
	} finally {
		pending.value = false
	}
}
</script>

<template>
	<UModal
		:open="open" :title="title" :description="description" :dismissible="!pending" :close="false"
		scrollable :ui="{ wrapper: 'min-w-0 wrap-anywhere' }" @update:open="toggle"
	>
		<slot name="trigger" />
		<template #body>
			<form class="space-y-5 text-sm wrap-anywhere" :aria-busy="pending" @submit.prevent="save">
				<fieldset v-if="$slots.default" :disabled="pending" class="min-w-0 space-y-4">
					<slot />
				</fieldset>
				<p v-if="error" role="alert" class="text-primary">{{ error }}</p>
				<div class="flex flex-wrap justify-end gap-3">
					<UButton color="neutral" variant="outline" label="Cancel" size="lg" :disabled="pending" @click="toggle(false)" />
					<UButton class="action" type="submit" size="lg" :label="submit" :loading="pending" />
				</div>
			</form>
		</template>
	</UModal>
</template>
