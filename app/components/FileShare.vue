<script setup lang="ts">
const props = defineProps<{ bucketId: string, self: string, file: { key: string, checksum: string } }>()
const emit = defineEmits<{ keys: [], changed: [] }>()
const open = ref(false)
const selected = ref('')
const pending = ref(false)
const failure = ref('')
const result = shallowRef<{ url: string, expiresAt: string }>()
const { state, error, execute } = useAsyncState(() => $fetch(`/api/v1/buckets/${props.bucketId}/keys`), null, { immediate: false })
const choices = computed(() => state.value?.keys.filter(item => item.userId === props.self && !item.reason
	&& item.operations.includes('read') && props.file.key.startsWith(item.prefix))
	.map(item => ({ value: item.accessKeyId, label: `${item.label} · ${item.accessKeyId.slice(-6)}` })) ?? [])

watch(open, async (value) => {
	result.value = undefined
	failure.value = selected.value = ''
	if (value) await execute()
})
watch(choices, items => { selected.value = items[0]?.value ?? '' })
useEventListener('pagehide', () => { open.value = false })

async function create() {
	if (pending.value || !selected.value) return
	pending.value = true
	failure.value = ''
	try {
		const { key, checksum } = props.file
		result.value = await $fetch(`/api/v1/buckets/${props.bucketId}/share`, {
			method: 'POST', body: { accessKeyId: selected.value, key, checksum },
		})
	} catch (cause) {
		failure.value = storageError(cause)
		emit('changed')
	} finally {
		pending.value = false
	}
}
</script>

<template>
	<UModal v-model:open="open" title="Share download" description="Anyone with the link can download this file for up to 15 minutes, without signing in." :dismissible="!pending" :close="!pending">
		<UButton label="Share link" icon="i-lucide-link" color="neutral" variant="outline" />
		<template #body>
			<div class="space-y-4 text-sm">
				<code class="block wrap-anywhere whitespace-pre-wrap">{{ file.key }}</code>
				<template v-if="result">
					<p role="status">Link ready. Expires {{ new Date(result.expiresAt).toLocaleString() }}.</p>
					<CopySetting label="Download link" :value="result.url" secret />
				</template>
				<p v-else-if="error" role="alert">Could not check your keys. <UButton label="Retry" variant="link" @click="execute()" /></p>
				<p v-else-if="!state" role="status">Checking your keys…</p>
				<p v-else-if="!state.configured">Ask an operator to configure S3 key encryption to enable download links.</p>
				<template v-else-if="!choices.length">
					<p>You need a personal read key covering this file. You can limit its prefix to this object key.</p>
					<UButton label="Manage access keys" @click="open = false; emit('keys')" />
				</template>
				<form v-else class="space-y-4" @submit.prevent="create">
					<UFormField label="Your read key" name="key" help="Revoking or rotating this key also disables its links.">
						<USelect v-model="selected" class="w-full" :items="choices" :disabled="pending" />
					</UFormField>
					<p v-if="failure" role="alert">{{ failure }}</p>
					<UButton type="submit" class="action" label="Create download link" :loading="pending" :disabled="!selected" />
				</form>
			</div>
		</template>
	</UModal>
</template>
