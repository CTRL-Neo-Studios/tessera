<script setup lang="ts">
definePageMeta({ auth: 'user' })
useHead({ title: 'Parent storage' })
const { data: member, error } = await useFetch('/api/v1/users/me')
if (error.value) throw createError(error.value)
</script>

<template>
	<main class="workspace">
		<ParentStorage v-if="member?.operator" />
		<p v-else role="alert">Only operators can manage parent storage.</p>
	</main>
</template>
