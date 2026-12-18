<script setup lang="ts">
useHead({ title: 'Users' })
const { data: member } = useMember()
</script>

<template>
	<InstanceMembers v-if="member?.operator" :self="member.id" />
	<p v-else role="alert">Only operators can manage users.</p>
</template>
