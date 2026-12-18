<script setup lang="ts">
defineProps<{ collapsed?: boolean }>()
</script>

<template>
	<span class="inline-flex min-w-0 items-center gap-1.5 text-lg font-semibold tracking-tight text-highlighted">
		<UColorModeImage
			light="/v2-ctrl-neo-light-nobg.png"
			dark="/v2-ctrl-neo-dark-nobg.png"
			alt=""
			class="size-9 shrink-0"
		/>
		<span :class="collapsed ? 'sr-only' : 'truncate'">{{ $config.public.siteName }}</span>
	</span>
</template>
