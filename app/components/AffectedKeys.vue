<script setup lang="ts">
import type { KeyImpact } from '~/utils/storageKeys'

const props = defineProps<{ impact: KeyImpact }>()
const { state, isReady, error, execute } = useAsyncState(async () => {
	const target = props.impact
	const result = target.bucketId === undefined
		? await $fetch(`/api/v1/users/${encodeURIComponent(target.userId)}/keys`)
		: await $fetch(`/api/v1/buckets/${target.bucketId}/keys`)
	return result.keys
}, null)
const affected = computed(() => {
	const { userId, role } = props.impact
	const allowed = role && keyOperations(role)
	return state.value?.filter(key => !key.reason && (!userId || key.userId === userId)
		&& (!allowed || key.operations.some(operation => !allowed.includes(operation))))
})

defineExpose({ isReady })
</script>

<template>
	<p v-if="error" role="alert">Could not check affected keys. <UButton variant="link" label="Retry" @click="execute()" /></p>
	<p v-else-if="!isReady" role="status">Checking affected keys…</p>
	<div v-else-if="affected?.length" class="space-y-3 border-s-2 border-primary ps-3">
		<p class="font-semibold text-primary" role="alert">These access keys will stop working permanently</p>
		<ul class="space-y-2">
			<li v-for="key in affected" :key="key.accessKeyId">
				<p><code>{{ key.bucketName }}</code> · <bdi>{{ key.label }}</bdi></p>
				<p class="text-xs text-muted"><code>{{ key.accessKeyId }}</code> · Last used: {{ keyDate(key.lastUsedAt) }}</p>
			</li>
		</ul>
		<p>Applications using these keys and their signed links will fail. To avoid downtime, cancel and {{ impact.userId ? 'have a remaining member create replacements under Buckets → Access keys' : 'move clients to another bucket with new access keys' }}. Update clients and links before continuing.</p>
		<UCheckbox :key="impact.role" required label="I understand these keys cannot be restored." />
	</div>
</template>
