<script setup lang="ts">
definePageMeta({ auth: 'user' })
useHead({ title: 'Members' })
const { data: member, error, refetch } = useMember()
</script>

<template>
	<main class="workspace">
		<InstanceMembers v-if="member?.operator" :self="member.id" />
		<p v-else-if="member" role="alert">Only operators can manage members.</p>
		<p v-else-if="error" role="alert">Could not load your account. <UButton label="Retry" variant="link" @click="refetch()" /></p>
		<p v-else role="status">Loading…</p>
	</main>
</template>
