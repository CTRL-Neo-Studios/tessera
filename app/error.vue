<script setup lang="ts">
import type { NuxtError } from '#app'

defineProps<{ error: NuxtError }>()
</script>

<template>
	<UError :error="error" :ui="{ statusMessage: 'font-display', statusCode: 'font-mono text-2xl text-muted' }" />
</template>
