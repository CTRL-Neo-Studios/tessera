<script setup lang="ts">
import type { ContextMenuItem } from '@nuxt/ui'

const props = defineProps<{ bucket: { id: string, name: string, role: string }, self: string }>()
const emit = defineEmits<{ saved: [] }>()
const path = `/api/v1/buckets/${props.bucket.id}/keys` as const
const { state: data, error, execute: load } = useAsyncState(() => $fetch(path), null)
type Key = NonNullable<typeof data.value>['keys'][number]

const allowed = computed(() => keyOperations(props.bucket.role))
const open = ref(false)
const pending = ref(false)
const failure = ref('')
const source = shallowRef<Key>()
const rotating = computed(() => source.value?.userId === props.self && !source.value.reason)
const action = computed(() => rotating.value ? 'Rotate key' : source.value?.reason ? 'Create replacement' : 'Create key')
const label = ref('')
const operations = ref<string[]>([])
const prefix = ref('')
const expiry = ref('')
const credential = shallowRef<Awaited<ReturnType<typeof issue>>>()
const notice = useTemplateRef('notice')
const revoking = shallowRef<Key>()
const copyAction = useCopyAction()

function issueLabel(key: Key) {
	if (!data.value?.configured || key.reason === 'Rotated') return
	if (key.reason) return 'Replace'
	return key.userId === props.self ? 'Rotate' : 'Create similar'
}

function keyMenu(key: Key): ContextMenuItem[] {
	const items: ContextMenuItem[] = [copyAction('access key ID', key.accessKeyId)]
	if (key.prefix) items.push(copyAction('prefix', key.prefix))
	const label = issueLabel(key)
	if (label) items.push({ label, icon: 'i-lucide-key-round', onSelect: () => start(key) })
	if (!key.reason) items.push({ label: 'Revoke key', icon: 'i-lucide-ban', color: 'error', onSelect: () => { revoking.value = key } })
	return items
}

function start(key?: Key) {
	if (pending.value) return
	source.value = key
	label.value = key?.label ?? ''
	operations.value = key ? key.operations.filter(op => allowed.value.includes(op)) : ['list', 'read']
	prefix.value = key?.prefix ?? ''
	expiry.value = key?.expiresAt ? new Date(key.expiresAt).toISOString().slice(0, -1) : ''
	failure.value = ''
	open.value = true
}

function issue() {
	return $fetch(path, {
		method: 'POST', body: {
			label: label.value, prefix: prefix.value, operations: operations.value,
			expiresAt: expiry.value ? new Date(`${expiry.value}Z`).toISOString() : null,
			replaceId: rotating.value ? source.value?.accessKeyId : undefined,
		},
	})
}

async function save() {
	if (pending.value) return
	if (!operations.value.length) {
		failure.value = 'Select at least one operation.'
		return
	}
	if (expiry.value && Date.parse(`${expiry.value}Z`) <= Date.now()) {
		failure.value = 'Choose a future expiry or clear it for no expiry.'
		return
	}
	pending.value = true
	failure.value = ''
	try {
		const result = await issue()
		if (!open.value) return
		credential.value = result
		await nextTick()
		notice.value?.focus()
	} catch (cause) {
		failure.value = storageError(cause)
	} finally {
		pending.value = false
	}
}

function revoke(accessKeyId: string) {
	return $fetch(path, { method: 'DELETE', body: { accessKeyId } })
}

function reload() {
	emit('saved')
	load()
}

function clear() {
	credential.value = undefined
	open.value = false
}

useEventListener('pagehide', clear)
useEventListener('pageshow', (event) => {
	if (event.persisted) reload()
})
onScopeDispose(clear)
</script>

<template>
	<section class="space-y-4 text-sm wrap-anywhere" aria-labelledby="keys-heading">
		<p v-if="error" role="alert">Could not load access keys. <UButton label="Retry" variant="link" @click="load()" /></p>
		<p v-else-if="!data" role="status">Loading access keys…</p>
		<template v-else>
			<div class="flex flex-wrap items-end justify-between gap-3">
				<div>
					<h2 id="keys-heading" class="font-semibold text-highlighted">Access keys</h2>
					<p class="text-muted">{{ bucket.role === 'owner' || bucket.role === 'manager' ? 'All members’ keys' : 'Your keys' }} · {{ bucket.name }}</p>
				</div>
				<UButton v-if="data.configured" class="action" icon="i-lucide-plus" label="Create key" :disabled="pending" @click="start()" />
			</div>
			<p v-if="!data.configured" class="text-primary">Key issuance is unavailable. Ask an operator to configure S3 signing.</p>
			<S3Settings :bucket="bucket.name" :endpoint="data.endpoint" :region="data.region" />
			<div class="sheet @container">
				<div class="key-row list-heading hidden py-2 @3xl:grid" aria-hidden="true">
					<span>Key</span><span>Scope</span><span>Activity</span><span class="text-end">Actions</span>
				</div>
				<p v-if="!data.keys.length" class="px-5 py-8 text-center text-muted">No access keys yet.</p>
				<ul v-else aria-label="Access keys">
					<UContextMenu v-for="key in data.keys" :key="key.accessKeyId" :items="keyMenu(key)">
						<li class="key-row grid border-t py-3 first:border-t-0 @3xl:first:border-t" tabindex="0" :class="{ 'opacity-70': key.reason === 'Rotated' }">
							<div class="min-w-0 space-y-1">
								<p class="flex flex-wrap items-center gap-2">
									<bdi class="font-medium text-highlighted">{{ key.label }}</bdi>
									<UBadge :label="key.reason || 'Active'" :color="key.reason && key.reason !== 'Rotated' ? 'error' : 'neutral'" variant="soft" />
								</p>
								<p class="font-mono text-xs text-muted"><span class="select-all">{{ key.accessKeyId }}</span> · {{ key.userId === self ? 'You' : key.userId }}</p>
							</div>
							<div class="min-w-0 space-y-1 text-xs">
								<p>{{ key.operations.join(', ') }}</p>
								<p class="text-muted"><code v-if="key.prefix" class="whitespace-pre-wrap select-all">{{ key.prefix }}</code><span v-else>Entire bucket</span></p>
							</div>
							<div class="min-w-0 space-y-1 text-xs text-muted">
								<p>Last used: {{ keyDate(key.lastUsedAt) }}</p>
								<p v-if="key.revokedAt">Revoked: {{ keyDate(key.revokedAt) }}</p>
								<p v-else>Expires: {{ keyDate(key.expiresAt) }}</p>
							</div>
							<div class="flex flex-wrap gap-1 @3xl:justify-end">
								<UButton v-if="issueLabel(key)" :label="issueLabel(key)" color="neutral" variant="ghost" @click="start(key)" />
								<UButton v-if="!key.reason" label="Revoke" color="error" variant="ghost" @click="revoking = key" />
							</div>
							<p v-if="key.reason && key.reason !== 'Rotated'" class="col-span-full text-xs text-muted">Create a replacement under your account, update the application’s credentials and reissue signed links.</p>
						</li>
					</UContextMenu>
				</ul>
			</div>
			<StorageDialog
				v-if="revoking" title="Revoke access key?" submit="Revoke key" success="Access key revoked"
				:description="`${bucket.name} · ${revoking.label} (${revoking.accessKeyId}) · Last used: ${keyDate(revoking.lastUsedAt)}`"
				:save="() => revoke(revoking!.accessKeyId)" @saved="reload" @close="revoking = undefined"
			>
				<p>This key and its signed links will stop working permanently. To avoid downtime, create a new key and update clients first.</p>
			</StorageDialog>
			<UModal
				:open="open" :title="credential ? 'Save your access key' : action" :description="`${bucket.name} · ${bucket.role}`"
				:dismissible="!pending && !credential" :close="false" scrollable :ui="{ wrapper: 'min-w-0 wrap-anywhere' }" @update:open="clear"
			>
				<template #body>
					<div v-if="credential" class="space-y-4 text-sm">
						<p ref="notice" tabindex="-1" class="callout">Save the secret in a password or secret manager now. You cannot see it again after closing. Clear your clipboard after use.</p>
						<CopySetting label="Access key ID" :value="credential.accessKeyId" />
						<CopySetting label="Secret access key" :value="credential.secretAccessKey" secret />
						<S3Settings :bucket="bucket.name" :endpoint="data.endpoint" :region="data.region" />
						<div class="flex justify-end"><UButton class="action" label="I’ve saved the key" size="lg" @click="clear(); reload()" /></div>
					</div>
					<form v-else class="space-y-5 text-sm wrap-anywhere" :aria-busy="pending" @submit.prevent="save">
						<fieldset :disabled="pending" class="min-w-0 space-y-4">
							<p v-if="rotating && source" class="callout">Rotating <bdi>{{ source.label }}</bdi> ({{ source.accessKeyId }}, last used: {{ keyDate(source.lastUsedAt) }}) immediately revokes the old key and its signed links. For uninterrupted access, cancel, create a separate key and update clients before revoking.</p>
							<p v-else>Only you will own this key. It stops working if you lose access to this bucket. The secret is shown once.</p>
							<UFormField label="Key name" name="label">
								<UInput v-model.trim="label" required pattern=".*\S.*" maxlength="100" placeholder="Backup service" class="w-full" size="lg" />
							</UFormField>
							<UCheckboxGroup v-model="operations" :items="allowed" legend="Allowed operations" />
							<UFormField label="Object prefix" name="prefix" help="Exact, case-sensitive text. End with / to limit access to a folder. Leave empty for the entire bucket.">
								<UInput v-model="prefix" placeholder="backups/" class="w-full font-mono" autocapitalize="none" :spellcheck="false" size="lg" />
							</UFormField>
							<UFormField label="Expires at (UTC)" name="expiry" help="Leave empty for no expiry.">
								<UInput v-model="expiry" type="datetime-local" step="any" class="w-full" size="lg" />
							</UFormField>
						</fieldset>
						<p v-if="failure" role="alert" class="text-primary">{{ failure }}</p>
						<div class="flex flex-wrap justify-end gap-3">
							<UButton color="neutral" variant="outline" label="Cancel" size="lg" :disabled="pending" @click="clear" />
							<UButton class="action" type="submit" size="lg" :label="action" :loading="pending" />
						</div>
					</form>
				</template>
			</UModal>
		</template>
	</section>
</template>

<style scoped>
.key-row {
	grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
	align-items: center;
	gap: .5rem 1rem;
	padding-inline: clamp(1rem, 4cqw, 1.5rem);
}
.key-row > :first-child, .key-row > :nth-child(4) { grid-column: 1 / -1; }
@container (min-width: 48rem) {
	.key-row { grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) 11rem 13rem; }
	.key-row > :first-child, .key-row > :nth-child(4) { grid-column: auto; }
}
</style>
