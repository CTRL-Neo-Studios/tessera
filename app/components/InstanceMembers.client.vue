<script setup lang="ts">
defineProps<{ self: string }>()
const client = useAuthClient()!
const limit = 20
const page = ref(1)
const { data, status, refresh } = await useAsyncData('members', async () => {
	const result = await client.admin.listUsers({ query: {
		limit, offset: (page.value - 1) * limit, sortBy: 'createdAt', sortDirection: 'desc',
	} })
	if (result.error) throw createError({ statusCode: result.error.status })
	return result.data
}, { watch: [page], server: false })

async function setSuspended(userId: string, suspend: boolean) {
	const result = suspend ? await client.admin.banUser({ userId }) : await client.admin.unbanUser({ userId })
	if (result.error) throw createError({ statusMessage: 'Access change denied. Operators cannot be suspended.' })
}
</script>

<template>
	<section class="grid gap-6 border-b py-8 sm:grid-cols-[1fr_2fr]">
		<h2>Instance members</h2>
		<div class="min-w-0 divide-y text-sm">
			<p v-if="status === 'pending'" role="status">Loading members…</p>
			<p v-else-if="status === 'error'" role="alert">Could not load members. <UButton variant="link" label="Retry" @click="refresh()" /></p>
			<div v-for="member in data?.users" :key="member.id" class="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
				<div class="wrap-anywhere">
					<p>{{ member.email }}</p>
					<span class="text-muted">{{ member.banned ? 'Suspended' : member.emailVerified ? 'Verified' : 'Awaiting verification' }}</span>
				</div>
				<span v-if="member.id === self" class="caption">You</span>
				<StorageDialog
					v-else-if="member.banned" title="Restore account?" submit="Restore" success="Access restored"
					:description="`${member.email} will be able to sign in again. Revoked access keys will not work again.`"
					:save="() => setSuspended(member.id, false)" @saved="refresh()"
				>
					<template #trigger><UButton color="neutral" variant="outline" label="Restore" /></template>
				</StorageDialog>
				<StorageDialog
					v-else title="Suspend account?" submit="Suspend account" success="Account suspended"
					:description="`Revoke all sessions and permanently invalidate all access keys for ${member.email}.`"
					:key-impact="{ userId: member.id }" :save="() => setSuspended(member.id, true)" @saved="refresh()"
				>
					<template #trigger><UButton color="neutral" variant="outline" label="Suspend" /></template>
				</StorageDialog>
			</div>
			<UPagination v-if="data && data.total > limit" v-model:page="page" :items-per-page="limit" :total="data.total" class="pt-4" />
		</div>
	</section>
</template>
