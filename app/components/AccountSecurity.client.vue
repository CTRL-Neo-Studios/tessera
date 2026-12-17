<script setup lang="ts">
const client = useAuthClient()!
const { session } = useUserSession()
const toast = useToast()
const supported = Boolean(window.PublicKeyCredential)
const name = ref('')
const busy = ref('')
// Keep credential lists and session revocation tokens local to the mounted account.
const { state: passkeys, error: keyError, execute: loadKeys } = useAsyncState(async () => {
	const { data, error } = await client.passkey.listUserPasskeys()
	if (error) throw error
	return data
}, null)
const { state: sessions, error: listError, execute: loadSessions } = useAsyncState(async () => {
	const { data, error } = await client.listSessions()
	if (error) throw error
	return data
}, null)

async function change(action: 'add' | 'remove' | 'revoke', id = '', token = '') {
	if (busy.value) return
	busy.value = id || action
	try {
		const result = action === 'add' ? await client.passkey.addPasskey({ name: name.value })
			: action === 'remove' ? await client.passkey.deletePasskey({ id })
				: await client.revokeSession({ token })
		if (result.error) {
			toast.add({ title: result.error.message || 'Sign in again and retry.', color: 'error' })
			return
		}
		if (action === 'revoke') await loadSessions()
		else await loadKeys()
		if (action === 'add') name.value = ''
		toast.add({ title: { add: 'Passkey added', remove: 'Passkey removed', revoke: 'Session revoked' }[action] })
	} catch {
		toast.add({ title: 'Could not reach the account service. Try again.', color: 'error' })
	} finally {
		busy.value = ''
	}
}
</script>

<template>
	<section class="grid gap-6 border-b py-8 sm:grid-cols-[1fr_2fr]">
		<h2>Passkeys</h2>
		<div class="min-w-0">
			<p class="mb-4 text-sm text-muted">Sign in with your fingerprint, face, device PIN or security key.</p>
			<form v-if="supported" class="flex flex-wrap items-end gap-3" @submit.prevent="change('add')">
				<UFormField label="Passkey name" name="passkey" class="grow">
					<UInput v-model.trim="name" required maxlength="64" pattern=".*\S.*" placeholder="Work laptop" class="w-full" size="lg" />
				</UFormField>
				<UButton type="submit" class="action" label="Add passkey" icon="i-lucide-plus" size="lg" :disabled="!!busy" :loading="busy === 'add'" />
			</form>
			<p v-else class="text-sm">To add a passkey, open this site over HTTPS in a compatible browser.</p>
			<p v-if="keyError" role="alert" class="mt-3 text-sm">Could not load passkeys. <UButton variant="link" label="Retry" @click="loadKeys()" /></p>
			<p v-else-if="!passkeys" role="status" class="mt-3 text-sm">Loading passkeys…</p>
			<div v-for="key in passkeys" :key="key.id" class="mt-4 flex items-center justify-between gap-3 border-t pt-4 text-sm">
				<span class="wrap-anywhere">{{ key.name || 'Passkey' }} · {{ new Date(key.createdAt).toLocaleDateString() }}</span>
				<UButton color="neutral" variant="outline" label="Remove" :disabled="!!busy" :loading="busy === key.id" @click="change('remove', key.id)" />
			</div>
		</div>
	</section>
	<section class="grid gap-6 border-b py-8 sm:grid-cols-[1fr_2fr]">
		<h2>Active sessions</h2>
		<div class="divide-y text-sm">
			<p v-if="listError" role="alert">Could not load sessions. <UButton variant="link" label="Retry" @click="loadSessions()" /></p>
			<p v-else-if="!sessions" role="status">Loading sessions…</p>
			<div v-for="item in sessions" :key="item.id" class="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
				<span>Started {{ new Date(item.createdAt).toLocaleString() }}</span>
				<span v-if="item.id === session?.id" class="caption">Current</span>
				<UButton v-else color="neutral" variant="outline" label="Revoke" :disabled="!!busy" :loading="busy === item.id" @click="change('revoke', item.id, item.token)" />
			</div>
		</div>
	</section>
</template>
