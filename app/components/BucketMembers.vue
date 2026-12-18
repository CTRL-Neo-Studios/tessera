<script setup lang="ts">
import type { ContextMenuItem } from '@nuxt/ui'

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
type Member = NonNullable<typeof members.value>[number]
const editing = shallowRef<Member>()
const removing = shallowRef<Member>()
const copyAction = useCopyAction()
const rows = computed(() => members.value?.map(member => ({ member, actions: memberMenu(member) })))

function edit(member: Member) {
	role.value = member.role
	editing.value = member
}

function memberMenu(member: Member): ContextMenuItem[] {
	const items: ContextMenuItem[] = [copyAction('email', member.email)]
	if (member.userId !== props.self) {
		if (!member.suspended) items.push({ label: 'Edit role', icon: 'i-lucide-pencil', onSelect: () => edit(member) })
		items.push({ label: 'Remove member', icon: 'i-lucide-user-minus', color: 'error', onSelect: () => { removing.value = member } })
	}
	return items
}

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
	<section class="space-y-4 text-sm" aria-labelledby="sharing-heading">
		<div class="flex flex-wrap items-end justify-between gap-3">
			<div class="max-w-prose">
				<h2 id="sharing-heading" class="font-semibold text-highlighted">Sharing</h2>
				<p class="text-muted">Viewers can list and read files. Contributors can also write. Managers can also delete files and manage members.</p>
			</div>
			<StorageDialog
				v-if="members" title="Add member" description="Enter a verified account email. If this person already has access, this replaces their role." submit="Save access" success="Access saved"
				:key-impact="demotion(existing)" :save="() => share(email)" @open="email = ''; role = 'viewer'" @saved="saved"
			>
				<template #trigger><UButton class="action" label="Add member" icon="i-lucide-user-plus" /></template>
				<UFormField label="Member email" name="email">
					<MemberEmailInput v-model="email" :bucket-id="bucketId" />
				</UFormField>
				<UFormField label="Role" name="role">
					<USelect v-model="role" :items="roles" class="w-full" size="lg" />
				</UFormField>
			</StorageDialog>
		</div>
		<p v-if="error" role="alert">Could not load members. <UButton label="Retry" variant="link" @click="load()" /></p>
		<p v-else-if="isLoading" role="status">Loading members…</p>
		<div v-else-if="members" class="sheet @container">
			<div class="member-row list-heading hidden py-2 @xl:grid" aria-hidden="true">
				<span>Member</span><span>Role</span><span class="text-end">Actions</span>
			</div>
			<p v-if="!members.length" class="px-5 py-8 text-center text-muted">Only you have access. Add a member to share this bucket.</p>
			<ul v-else aria-label="Members">
				<UContextMenu v-for="{ member, actions } in rows" :key="member.userId" :items="actions">
					<li class="member-row grid border-t py-3 first:border-t-0 @xl:first:border-t" tabindex="0">
						<p class="min-w-0 font-medium text-highlighted wrap-anywhere">{{ member.email }} <span v-if="member.userId === self" class="caption">You</span></p>
						<p class="flex flex-wrap items-center gap-2">
							<UBadge :label="member.role" color="neutral" variant="outline" class="capitalize" />
							<UBadge v-if="member.suspended" label="Suspended" color="error" variant="soft" />
						</p>
						<div>
							<UDropdownMenu :items="actions" :content="{ align: 'end' }">
								<UButton icon="i-lucide-ellipsis" color="neutral" variant="ghost" square :aria-label="`Actions for ${member.email}`" />
							</UDropdownMenu>
						</div>
					</li>
				</UContextMenu>
			</ul>
		</div>
		<StorageDialog
			v-if="editing" title="Edit role" :description="editing.email" submit="Save role" success="Role saved"
			:key-impact="demotion(editing)" :save="() => share(editing!.email)" @saved="saved" @close="editing = undefined"
		>
			<UFormField label="Role" name="role">
				<USelect v-model="role" :items="roles" class="w-full" size="lg" />
			</UFormField>
		</StorageDialog>
		<StorageDialog
			v-if="removing" title="Remove member?" :description="`${removing.email} will lose access to this bucket immediately.`" submit="Remove member" success="Member removed"
			:key-impact="{ bucketId, userId: removing.userId }" :save="() => remove(removing!.userId)" @saved="saved" @close="removing = undefined"
		/>
	</section>
</template>

<style scoped>
.member-row {
	grid-template-columns: minmax(0, 1fr) auto;
	align-items: center;
	gap: .5rem .75rem;
	padding-inline: clamp(1rem, 4cqw, 1.5rem);
}
.member-row > :last-child { grid-column: 2; grid-row: 1 / span 2; justify-self: end; }
@container (min-width: 36rem) {
	.member-row { grid-template-columns: minmax(0, 1fr) 9rem 4rem; }
	.member-row > :last-child { grid-column: auto; grid-row: auto; }
}
</style>
