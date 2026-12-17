<script setup lang="ts">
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
	<div class="mt-5 space-y-4 border-s-2 border-primary bg-muted p-4 text-sm wrap-anywhere sm:p-5">
		<p v-if="error" role="alert">Could not load access keys. <UButton label="Retry" variant="link" @click="load()" /></p>
		<p v-else-if="!data" role="status">Loading access keys…</p>
		<template v-else>
			<div class="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h3 class="font-semibold text-highlighted">Access keys</h3>
					<p class="text-muted">{{ bucket.role === 'owner' || bucket.role === 'manager' ? 'All members’ keys' : 'Your keys' }} · {{ bucket.name }}</p>
				</div>
				<UButton v-if="data.configured" class="action" icon="i-lucide-plus" label="Create key" :disabled="pending" @click="start()" />
			</div>
			<p v-if="!data.configured" class="text-primary">Key issuance is unavailable. Ask an operator to configure S3 signing.</p>
			<S3Settings :bucket="bucket.name" :endpoint="data.endpoint" :region="data.region" />
			<p v-if="!data.keys.length" class="text-muted">No access keys yet.</p>
			<article v-for="key in data.keys" :key="key.accessKeyId" class="space-y-3 border-b pb-4 last:border-0 last:pb-0">
				<div class="flex flex-wrap items-center justify-between gap-2">
					<h4 class="font-semibold text-highlighted"><bdi>{{ key.label }}</bdi></h4>
					<span :class="key.reason ? 'font-medium text-primary' : 'text-muted'">{{ key.reason || 'Active' }}</span>
				</div>
				<div class="grid gap-x-4 gap-y-1 sm:grid-cols-2">
					<p>Key ID: <code class="select-all">{{ key.accessKeyId }}</code></p>
					<p>Issued by: {{ key.userId === self ? 'You' : key.userId }}</p>
					<p>Operations: {{ key.operations.join(', ') }}</p>
					<p>Prefix: <code v-if="key.prefix" class="whitespace-pre-wrap select-all">{{ key.prefix }}</code><span v-else>Entire bucket</span></p>
					<p>Last used: {{ keyDate(key.lastUsedAt) }}</p>
					<p>Expires: {{ keyDate(key.expiresAt) }}</p>
					<p v-if="key.revokedAt">Revoked: {{ keyDate(key.revokedAt) }}</p>
				</div>
				<p v-if="key.reason && key.reason !== 'Rotated'" class="text-muted">Create a replacement under your account, update the application’s credentials and reissue signed links.</p>
				<div class="flex flex-wrap gap-2">
					<UButton v-if="data.configured && key.reason && key.reason !== 'Rotated'" label="Create replacement" color="neutral" variant="outline" @click="start(key)" />
					<template v-if="!key.reason">
						<UButton v-if="data.configured" :label="key.userId === self ? 'Rotate' : 'Create similar key'" color="neutral" variant="outline" @click="start(key)" />
						<StorageDialog
							title="Revoke access key?" submit="Revoke key" success="Access key revoked"
							:description="`${bucket.name} · ${key.label} (${key.accessKeyId}) · Last used: ${keyDate(key.lastUsedAt)}`"
							:save="() => revoke(key.accessKeyId)" @saved="reload"
						>
							<template #trigger><UButton label="Revoke" variant="link" /></template>
							<p>This key and its signed links will stop working permanently. To avoid downtime, create a new key and update clients first.</p>
						</StorageDialog>
					</template>
				</div>
			</article>
			<UModal
				:open="open" :title="credential ? 'Save your access key' : action" :description="`${bucket.name} · ${bucket.role}`"
				:dismissible="!pending && !credential" :close="false" scrollable :ui="{ wrapper: 'min-w-0 wrap-anywhere' }" @update:open="clear"
			>
				<template #body>
					<div v-if="credential" class="space-y-4 text-sm">
						<p ref="notice" tabindex="-1" class="border-s-2 border-primary ps-3">Save the secret in a password or secret manager now. You cannot see it again after closing. Clear your clipboard after use.</p>
						<CopySetting label="Access key ID" :value="credential.accessKeyId" />
						<CopySetting label="Secret access key" :value="credential.secretAccessKey" secret />
						<S3Settings :bucket="bucket.name" :endpoint="data.endpoint" :region="data.region" />
						<div class="flex justify-end"><UButton class="action" label="I’ve saved the key" size="lg" @click="clear(); reload()" /></div>
					</div>
					<form v-else class="space-y-5 text-sm wrap-anywhere" :aria-busy="pending" @submit.prevent="save">
						<fieldset :disabled="pending" class="min-w-0 space-y-4">
							<p v-if="rotating && source" class="border-s-2 border-primary ps-3">Rotating <bdi>{{ source.label }}</bdi> ({{ source.accessKeyId }}, last used: {{ keyDate(source.lastUsedAt) }}) immediately revokes the old key and its signed links. For uninterrupted access, cancel, create a separate key and update clients before revoking.</p>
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
	</div>
</template>
