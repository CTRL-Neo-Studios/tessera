<script setup lang="ts">
definePageMeta({ auth: 'guest', layout: false })

const route = useRoute()
const client = useAuthClient()
const { fetchSession, loggedIn } = useUserSession()
const { data: options, error: loadError } = await useFetch('/api/v1/auth/options')
const labels = {
	login: 'Sign in', register: 'Create account', recover: 'Send reset link',
	reset: 'Set new password', resend: 'Resend verification',
}
const mode = computed(() => {
	const action = route.query.action
	if (typeof route.query.token === 'string' && route.query.token) return 'reset'
	if (action === 'register' && options.value?.registration) return 'register'
	if ((action === 'recover' || action === 'resend') && options.value?.mail) return action
	return 'login'
})
useHead({ title: () => labels[mode.value] })

const name = ref('')
const email = ref('')
const password = ref('')
const pending = ref('')
const error = ref('')
const notice = ref('')
const mounted = useMounted()
const passkeys = computed(() => mounted.value && Boolean(window.PublicKeyCredential))
watch(() => route.fullPath, () => {
	password.value = ''
	error.value = route.query.error ? 'This link is invalid or expired. Request a new one.' : ''
	notice.value = ''
}, { immediate: true })

async function submit(action: keyof typeof labels | 'passkey') {
	if (!client || pending.value) return
	pending.value = action
	error.value = notice.value = ''
	try {
		const callbackURL = `${location.origin}/signin`
		const credentials = { email: email.value, password: password.value }
		const requests = {
			login: () => client.signIn.email(credentials),
			passkey: () => client.signIn.passkey(),
			register: () => client.signUp.email({ ...credentials, name: name.value, callbackURL }),
			resend: () => client.sendVerificationEmail({ email: email.value, callbackURL }),
			recover: () => client.requestPasswordReset({ email: email.value, redirectTo: callbackURL }),
			reset: () => client.resetPassword({ token: String(route.query.token), newPassword: password.value }),
		}
		const result = await requests[action]()
		if (result.error) {
			error.value = result.error.status === 429 ? 'Too many requests. Wait a minute and try again.'
				: result.error.message || 'Could not complete this request. Try again.'
			return
		}
		if (action === 'login' || action === 'passkey') {
			await fetchSession({ force: true })
			if (!loggedIn.value) {
				error.value = 'Session unavailable. Check that cookies are enabled and try again.'
				return
			}
			await navigateTo('/buckets', { replace: true })
			return
		}
		await navigateTo('/signin', { replace: true })
		notice.value = action === 'reset' ? 'Password changed. Sign in with your new password.'
			: action === 'recover' ? 'If the address is registered, check your inbox for a reset link.'
				: 'Check your inbox for a verification link before signing in. Already verified? Sign in below.'
	} catch {
		error.value = 'Could not reach the account service. Try again.'
	} finally {
		pending.value = ''
	}
}
</script>

<template>
	<main class="grid min-h-svh grid-rows-[auto_1fr] bg-default lg:grid-cols-[minmax(0,1fr)_minmax(32rem,46%)]">
		<header class="z-10 col-span-full flex items-center justify-between px-5 py-4 sm:px-8 lg:row-start-1 lg:py-6">
			<TesseraLogo />
			<UColorModeButton size="lg" />
		</header>
		<div class="layers hidden border-e bg-(--canvas) lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:grid lg:place-items-center">
			<StorageLayers class="w-4/5 max-w-xl" />
		</div>
		<section class="mx-auto w-full max-w-[27rem] self-center px-6 pt-8 pb-24 lg:col-start-2">
			<h1 class="mb-7 text-3xl">{{ labels[mode] }}</h1>
			<p v-if="loadError" role="alert" class="mb-5 text-sm">Account options could not load. Reload to try again.</p>
			<p v-if="notice" role="status" class="mb-5 border-s-2 border-primary ps-3 text-sm">{{ notice }}</p>
			<form method="post" class="space-y-5" :aria-busy="!!pending" @submit.prevent="submit(mode)">
				<UFormField v-if="mode === 'register'" label="Name" name="name">
					<UInput v-model.trim="name" required autocomplete="name" maxlength="100" class="w-full" size="xl" />
				</UFormField>
				<UFormField v-if="mode !== 'reset'" label="Email" name="email">
					<UInput v-model.trim="email" required type="email" autocomplete="username" icon="i-lucide-mail" class="w-full" size="xl" />
				</UFormField>
				<UFormField v-if="mode !== 'recover' && mode !== 'resend'" :label="mode === 'reset' ? 'New password' : 'Password'" name="password" :help="mode === 'login' ? undefined : 'Use 8 to 128 characters.'">
					<template v-if="mode === 'login' && options?.mail" #hint>
						<ULink exact-query to="/signin?action=recover" class="text-sm">Forgot password?</ULink>
					</template>
					<UInput v-model="password" required type="password" :autocomplete="mode === 'login' ? 'current-password' : 'new-password'" :minlength="mode === 'login' ? undefined : 8" maxlength="128" class="w-full" size="xl" />
				</UFormField>
				<p v-if="error" role="alert" class="text-sm text-primary">{{ error }}</p>
				<UButton class="action" block size="xl" type="submit" :label="labels[mode]" trailing-icon="i-lucide-arrow-right" :loading="pending === mode" :disabled="!mounted || !!pending" />
			</form>
			<template v-if="mode === 'login'">
				<UButton v-if="passkeys" block class="mt-3" color="neutral" variant="outline" icon="i-lucide-fingerprint" size="xl" label="Sign in with a passkey" :loading="pending === 'passkey'" :disabled="!!pending" @click="submit('passkey')" />
				<div class="mt-6 flex flex-wrap justify-between gap-3 text-sm">
					<ULink v-if="options?.registration" exact-query to="/signin?action=register">Create account</ULink>
					<span v-else class="text-muted">Registration is closed.</span>
					<ULink v-if="options?.mail" exact-query to="/signin?action=resend">Resend verification</ULink>
				</div>
			</template>
			<ULink v-else exact-query to="/signin" class="mt-6 inline-flex items-center gap-2 text-sm"><UIcon name="i-lucide-arrow-left" />Back to sign in</ULink>
		</section>
	</main>
</template>

<style scoped>
.layers {
	background-image: radial-gradient(var(--ui-border) .7px, transparent .8px);
	background-size: 18px 18px;
}
</style>
