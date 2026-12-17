<script setup lang="ts">
definePageMeta({ auth: 'user' })
useHead({ title: 'Account' })
const { data: member, error } = await useFetch('/api/v1/users/me')
if (error.value) throw createError(error.value)
</script>

<template>
	<main v-if="member" class="mx-auto max-w-5xl px-5 py-12 sm:px-8 sm:py-20">
		<div class="grid gap-6 border-b pb-8 sm:grid-cols-[1fr_2fr] sm:items-end">
			<h1>Account</h1>
			<div class="min-w-0 wrap-anywhere">
				<h2>{{ member.name }}</h2>
				<p>{{ member.email }}</p>
				<p class="mt-2 text-xs text-muted"><span class="caption">Account ID </span><code class="select-all">{{ member.id }}</code></p>
			</div>
		</div>
		<AccountSecurity />
		<InstanceMembers v-if="member.operator" :self="member.id" />
	</main>
</template>
