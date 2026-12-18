<script setup lang="ts">
definePageMeta({ auth: 'user' })
useHead({ title: 'Account' })
const { data: member, error } = await useFetch('/api/v1/users/me')
if (error.value) throw createError(error.value)
</script>

<template>
	<main v-if="member" class="workspace">
		<div class="grid max-w-4xl gap-0.5">
			<section class="sheet flex flex-wrap items-start gap-4 p-5 sm:p-6">
				<UAvatar :alt="member.name" size="2xl" />
				<div class="min-w-0 flex-1 wrap-anywhere">
					<h2>{{ member.name }}</h2>
					<p class="text-muted">{{ member.email }}</p>
					<div class="mt-4 max-w-lg"><CopySetting label="Account ID" :value="member.id" /></div>
				</div>
				<UBadge v-if="member.operator" color="neutral" variant="soft" label="Operator" />
			</section>
			<AccountSecurity />
		</div>
	</main>
</template>
