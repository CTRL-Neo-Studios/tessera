<script setup lang="ts">
const props = defineProps<{ bucketId: string, self: string }>()
const emit = defineEmits<{ saved: [] }>()
const path = `/api/v1/buckets/${props.bucketId}/members` as const
const { state: members, error, isLoading, execute: load } = useAsyncState(() => $fetch(path), null)
const roles = [
	{ label: 'Viewer', value: 'viewer' },
	{ label: 'Contributor', value: 'contributor' },
	{ label: 'Manager', value: 'manager' },
]
const email = ref('')
const role = ref('viewer')
const existing = computed(() => members.value?.find(member => member.email === email.value.toLowerCase()))

function demotion(member?: { userId: string, role: string }) {
	if (!member || role.value === member.role || member.role === 'viewer' || role.value === 'manager') return
	return { bucketId: props.bucketId, userId: member.userId, role: role.value }
}

function saved() {
	emit('saved')
	load()
}

function share(address: string) {
	return $fetch(path, { method: 'PUT', body: { email: address, role: role.value } })
}

function remove(userId: string) {
	return $fetch(path, { method: 'DELETE', body: { userId } })
}
</script>

<template>
	<div class="space-y-4 text-sm">
		<h3 class="font-semibold text-highlighted">Sharing</h3>
		<p>Viewers can list and read files. Contributors can also write. Managers can also delete files and manage members.</p>
		<p v-if="error" role="alert">Could not load members. <UButton label="Retry" variant="link" @click="load()" /></p>
		<p v-else-if="isLoading" role="status">Loading members…</p>
		<template v-else-if="members">
			<p v-if="!members.length" class="text-muted">Only you have access.</p>
			<div v-for="member in members" :key="member.userId" class="flex flex-wrap items-center gap-3 border-t pt-4">
				<div class="me-auto min-w-0 wrap-anywhere">
					<p>{{ member.email }} <span v-if="member.userId === self" class="caption">You</span></p>
					<p class="text-muted capitalize">{{ member.role }}{{ member.suspended ? ' · Suspended' : '' }}</p>
				</div>
				<template v-if="member.userId !== self">
					<StorageDialog
						v-if="!member.suspended" title="Edit role" :description="member.email" submit="Save role" success="Role saved"
						:key-impact="demotion(member)" :save="() => share(member.email)" @open="role = member.role" @saved="saved"
					>
						<template #trigger><UButton label="Edit role" color="neutral" variant="outline" /></template>
						<UFormField label="Role" name="role">
							<USelect v-model="role" :items="roles" class="w-full" size="lg" />
						</UFormField>
					</StorageDialog>
					<StorageDialog
						title="Remove member?" :description="`${member.email} will lose access to this bucket immediately.`" submit="Remove member" success="Member removed"
						:key-impact="{ bucketId, userId: member.userId }" :save="() => remove(member.userId)" @saved="saved"
					>
						<template #trigger><UButton label="Remove" color="neutral" variant="outline" /></template>
					</StorageDialog>
				</template>
			</div>
			<StorageDialog
				title="Add member" description="Enter a verified account email. If this person already has access, this replaces their role." submit="Save access" success="Access saved"
				:key-impact="demotion(existing)" :save="() => share(email)" @open="email = ''; role = 'viewer'" @saved="saved"
			>
				<template #trigger><UButton label="Add member" icon="i-lucide-user-plus" color="neutral" variant="outline" /></template>
				<UFormField label="Member email" name="email">
					<UInput v-model.trim="email" type="email" required class="w-full" size="lg" />
				</UFormField>
				<UFormField label="Role" name="role">
					<USelect v-model="role" :items="roles" class="w-full" size="lg" />
				</UFormField>
			</StorageDialog>
		</template>
	</div>
</template>
