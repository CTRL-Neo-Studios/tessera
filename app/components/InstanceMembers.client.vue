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
	<section aria-labelledby="instance-members">
		<header class="flex flex-wrap items-center gap-x-4 gap-y-3">
			<div class="caption flex min-w-56 flex-1 items-center gap-3">
				<i class="dia" /><h2 id="instance-members" class="caption">Instance members</h2><i class="dots" /><span v-if="data" class="text-highlighted">{{ data.total }}</span>
			</div>
			<UButton to="/allocations" label="Manage allocations" trailing-icon="i-lucide-arrow-right" color="neutral" variant="ghost" />
		</header>
		<div class="sheet mt-3 min-w-0 divide-y px-4 text-sm">
			<p v-if="status === 'pending'" role="status">Loading members…</p>
			<p v-else-if="status === 'error'" role="alert">Could not load members. <UButton variant="link" label="Retry" @click="refresh()" /></p>
			<div v-for="member in data?.users" :key="member.id" class="flex items-center justify-between gap-3 py-3">
				<div class="grid min-w-0 grow gap-1 wrap-anywhere sm:grid-cols-[1fr_12rem] sm:items-center">
					<div>
						<p class="font-medium text-highlighted">{{ member.name }}</p>
						<p class="text-muted">{{ member.email }}</p>
					</div>
					<span class="flex items-center gap-1.5 text-muted">
						<UIcon :name="member.banned ? 'i-lucide-ban' : member.emailVerified ? 'i-lucide-circle-check' : 'i-lucide-clock'" class="shrink-0" />
						{{ member.banned ? 'Suspended' : member.emailVerified ? 'Verified' : 'Awaiting verification' }}
					</span>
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
			<UPagination v-if="data && data.total > limit" v-model:page="page" :items-per-page="limit" :total="data.total" class="overflow-x-auto py-4" />
		</div>
	</section>
</template>
