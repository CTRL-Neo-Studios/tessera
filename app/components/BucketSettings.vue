<script setup lang="ts">
const props = defineProps<{
	bucket?: { id: string, name: string, quotaBytes: number }
	available: number
}>()
const emit = defineEmits<{ saved: [] }>()
const name = ref('')
const quota = ref('')

function reset() {
	name.value = props.bucket?.name ?? ''
	quota.value = props.bucket ? storageSize(props.bucket.quotaBytes) : ''
}

async function save() {
	const quotaBytes = storageBytes(quota.value)
	if (!quotaBytes) throw createError({ statusMessage: 'The quota must be at least 1 B.' })
	const bucket = props.bucket
	if (!bucket) return $fetch('/api/v1/buckets', { method: 'POST', body: { name: name.value, quotaBytes } })
	const body: { name?: string, quotaBytes?: number } = {}
	if (name.value !== bucket.name) body.name = name.value
	if (quotaBytes !== bucket.quotaBytes) body.quotaBytes = quotaBytes
	if (!body.name && !body.quotaBytes) throw createError({ statusMessage: 'Change the name or quota before saving.' })
	return $fetch(`/api/v1/buckets/${bucket.id}`, { method: 'PATCH', body })
}
</script>

<template>
	<StorageDialog
		:title="bucket ? 'Bucket settings' : 'Create bucket'"
		:description="`You can allocate up to ${storageSize(available + (bucket?.quotaBytes ?? 0))}. The full quota counts against your budget, even when the bucket is empty.`"
		:submit="bucket ? 'Save settings' : 'Create bucket'"
		:success="bucket ? 'Bucket settings saved' : 'Bucket created'"
		:save="save" @open="reset" @saved="emit('saved')"
	>
		<template #trigger>
			<UButton v-if="bucket" color="neutral" variant="outline" label="Edit settings" />
			<UButton v-else class="action" size="lg" icon="i-lucide-plus" label="Create bucket" />
		</template>
		<UFormField label="Bucket name" name="name" help="3–63 lowercase letters, numbers, dots or hyphens. Start and end with a letter or number.">
			<UInput v-model.trim="name" required minlength="3" maxlength="63" autocapitalize="none" :spellcheck="false" class="w-full font-mono" size="lg" />
		</UFormField>
		<p v-if="bucket && name !== bucket.name" class="border-s-2 border-primary ps-3">Anyone using the old name will need the new one.</p>
		<StorageAmount v-model="quota" label="Bucket quota" />
	</StorageDialog>
</template>
