<script setup lang="ts">
definePageMeta({ auth: 'user' })
useHead({ title: 'Members' })
const { data: member, error } = await useFetch('/api/v1/users/me')
if (error.value) throw createError(error.value)
</script>

<template>
	<main class="workspace">
		<InstanceMembers v-if="member?.operator" :self="member.id" />
		<p v-else role="alert">Only operators can manage members.</p>
	</main>
</template>
