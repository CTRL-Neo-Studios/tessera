<script setup lang="ts">
const props = defineProps<{ label: string, value: string, secret?: boolean }>()
const visible = ref(!props.secret)
const toast = useToast()
const copied = ref(false)
let timer: ReturnType<typeof setTimeout>
onScopeDispose(() => clearTimeout(timer))

async function copy() {
	try {
		// Avoid retaining a second reactive copy of the secret in clipboard state.
		await navigator.clipboard.writeText(props.value)
		copied.value = true
		clearTimeout(timer)
		timer = setTimeout(() => { copied.value = false }, 2000)
	} catch {
		toast.add({ title: 'Clipboard unavailable. Select and copy the value manually.', color: 'error' })
	}
}
</script>

<template>
	<div class="min-w-0">
		<div class="mb-1 flex flex-wrap items-center gap-2">
			<p class="me-auto font-medium text-highlighted">{{ label }}</p>
			<UButton v-if="secret" :label="visible ? 'Hide' : 'Show'" color="neutral" variant="link" size="sm" @click="visible = !visible" />
			<UButton :label="copied ? 'Copied' : 'Copy'" :aria-label="`Copy ${label}`" :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'" class="w-20 justify-center" color="neutral" variant="outline" size="sm" @click="copy" />
			<span role="status" class="sr-only">{{ copied ? `${label} copied` : '' }}</span>
		</div>
		<code v-if="visible" class="block border bg-muted p-3 text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap select-all">{{ value }}</code>
		<p v-else class="border bg-muted p-3 text-xs text-muted">Hidden · Copy directly or show to select</p>
	</div>
</template>
