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
				<nav aria-label="Storage" class="mt-5 flex flex-wrap gap-3">
					<UButton to="/buckets" class="action" label="Buckets" trailing-icon="i-lucide-arrow-right" size="lg" />
					<UButton v-if="member.canAllocate" to="/allocations" color="neutral" variant="outline" label="Storage allocations" size="lg" />
				</nav>
			</div>
		</div>
		<AccountSecurity />
		<template v-if="member.operator">
			<ParentStorage />
			<InstanceMembers :self="member.id" />
		</template>
	</main>
</template>
