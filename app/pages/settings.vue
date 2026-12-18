<script setup lang="ts">
definePageMeta({ auth: 'user' })
useHead({ title: 'Instance settings' })
const route = useRoute()
const { member, error, refetch, sections } = useInstanceSettings()
</script>

<template>
	<main class="workspace">
		<p v-if="error" role="alert">Could not load your account. <UButton label="Retry" variant="link" @click="refetch()" /></p>
		<p v-else-if="!member" role="status">Loading settings…</p>
		<p v-else-if="!sections.length" role="alert">Only operators and allocation managers can access instance settings.</p>
		<template v-else>
			<section v-if="route.name === 'settings'" aria-labelledby="instance-settings">
				<h2 id="instance-settings" class="caption mb-3 flex items-center gap-3"><i class="dia" />Instance settings<i class="dots" /></h2>
				<div class="sheet divide-y">
					<NuxtLink v-for="item in sections" :key="item.to" :to="item.to" class="flex items-center gap-4 p-5 hover:bg-muted/60 focus-visible:-outline-offset-4">
						<UIcon :name="item.icon" class="size-5 shrink-0 text-primary" />
						<div class="grow">
							<h3 class="font-semibold text-highlighted">{{ item.label }}</h3>
							<p class="text-muted">{{ item.description }}</p>
						</div>
						<UIcon name="i-lucide-arrow-right" class="size-4 shrink-0" />
					</NuxtLink>
				</div>
			</section>
			<NuxtPage v-else />
		</template>
	</main>
</template>
