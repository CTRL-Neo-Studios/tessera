<script setup lang="ts">
const props = defineProps<{
	member: { userId: string, email: string, budgetBytes: number, allocatedBytes: number, bucketLimit: number, bucketCount: number }
	available: number
}>()
defineEmits<{ close: [], saved: [] }>()
const budget = ref(storageSize(props.member.budgetBytes))
const limit = ref(props.member.bucketLimit)

function allocate() {
	return $fetch('/api/v1/storage/allocations', {
		method: 'PUT', body: { userId: props.member.userId, budgetBytes: storageBytes(budget.value), bucketLimit: limit.value },
	})
}
</script>

<template>
	<StorageDialog
		title="Edit allocation" submit="Save allocation" success="Allocation saved"
		:description="`${member.email} can have up to ${storageSize(available + member.budgetBytes)}. The budget and bucket limit must cover all existing buckets.`"
		:save="allocate" @saved="$emit('saved')" @close="$emit('close')"
	>
		<p class="text-muted">Already assigned: {{ storageSize(member.allocatedBytes) }} across {{ member.bucketCount }} {{ member.bucketCount === 1 ? 'bucket' : 'buckets' }}.</p>
		<StorageAmount v-model="budget" label="Storage budget" />
		<UFormField label="Bucket limit" name="bucketLimit">
			<UInput v-model.number="limit" type="number" required :min="member.bucketCount" max="2147483647" step="1" class="w-full" size="lg" />
		</UFormField>
	</StorageDialog>
</template>
