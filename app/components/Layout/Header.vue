<script setup lang="ts">
const { loggedIn, signOut } = useUserSession()
const toast = useToast()
const pending = ref(false)

watch(loggedIn, (active) => {
	if (!active) toast.clear()
})

async function logout() {
	pending.value = true
	try {
		await signOut()
	} catch {
		toast.add({ title: 'Could not sign out. Try again.', color: 'error' })
	} finally {
		pending.value = false
	}
}
</script>

<template>
	<header class="border-b">
		<div class="mx-auto flex h-16 max-w-5xl items-center gap-3 px-5 sm:px-8">
			<Logo class="me-auto" />
			<UColorModeButton size="lg" />
			<UButton v-if="loggedIn" color="neutral" variant="link" :loading="pending" label="Sign out" @click="logout" />
		</div>
	</header>
</template>
