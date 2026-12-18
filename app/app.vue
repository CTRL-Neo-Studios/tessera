<script setup lang="ts">
const { siteName } = useRuntimeConfig().public
useHead({
	htmlAttrs: { lang: 'en' },
	titleTemplate: title => title ? `${title} · ${siteName}` : siteName,
	link: [{ rel: 'icon', href: '/v2-ctrl-neo-light-nobg.png' }],
})
</script>

<template>
	<UApp>
		<NuxtLoadingIndicator color="var(--ui-primary)" />
		<NuxtLayout>
			<NuxtPage />
		</NuxtLayout>
	</UApp>
</template>
