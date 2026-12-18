<script setup lang="ts">
import type { KeyImpact } from '~/utils/storageKeys'

const props = defineProps<{
	keyImpact?: KeyImpact
	title: string
	description: string
	submit: string
	success: string
	save: () => Promise<unknown>
}>()
const emit = defineEmits<{ open: [], saved: [], close: [] }>()
const open = ref(!useSlots().trigger)
const pending = ref(false)
const error = ref('')
const toast = useToast()
const affected = useTemplateRef('affected')
const checkingKeys = computed(() => !!props.keyImpact && !affected.value?.isReady)

function toggle(value: boolean) {
	if (pending.value) return
	if (value) {
		error.value = ''
		emit('open')
	}
	open.value = value
}

async function submitDialog() {
	if (!open.value || pending.value || checkingKeys.value) return
	pending.value = true
	error.value = ''
	try {
		await props.save()
		open.value = false
		toast.add({ id: 'storage-change', title: props.success, duration: 2500 })
		emit('saved')
	} catch (cause) {
		error.value = storageError(cause)
	} finally {
		pending.value = false
	}
}
</script>

<template>
	<UModal
		:open="open" :title="title" :description="description" :dismissible="!pending" :close="false"
		scrollable :ui="{ wrapper: 'min-w-0 wrap-anywhere' }" @update:open="toggle" @after:leave="emit('close')"
	>
		<template v-if="$slots.trigger" #default><slot name="trigger" /></template>
		<template #body>
			<form class="space-y-5 text-sm wrap-anywhere" :aria-busy="pending" @submit.prevent="submitDialog">
				<fieldset v-if="$slots.default || keyImpact" :disabled="pending" class="min-w-0 space-y-4">
					<slot />
					<AffectedKeys v-if="open && keyImpact" :key="keyImpact.userId" ref="affected" :impact="keyImpact" />
				</fieldset>
				<p v-if="error" role="alert" class="text-primary">{{ error }}</p>
				<div class="flex flex-wrap justify-end gap-3">
					<UButton color="neutral" variant="outline" label="Cancel" size="lg" :disabled="pending" @click="toggle(false)" />
					<UButton class="action" type="submit" size="lg" :label="submit" :loading="pending" :disabled="checkingKeys" />
				</div>
			</form>
		</template>
	</UModal>
</template>
