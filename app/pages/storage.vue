<script setup lang="ts">
definePageMeta({ auth: 'user' })
useHead({ title: 'Parent storage' })
const { data: member, error, refetch } = useMember()
</script>

<template>
	<main class="workspace">
		<ParentStorage v-if="member?.operator" />
		<p v-else-if="member" role="alert">Only operators can manage parent storage.</p>
		<p v-else-if="error" role="alert">Could not load your account. <UButton label="Retry" variant="link" @click="refetch()" /></p>
		<p v-else role="status">Loading…</p>
	</main>
</template>
