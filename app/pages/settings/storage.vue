<script setup lang="ts">
useHead({ title: 'Parent storage' })
const { data: member } = useMember()
</script>

<template>
	<ParentStorage v-if="member?.operator" />
	<p v-else role="alert">Only operators can manage parent storage.</p>
</template>
