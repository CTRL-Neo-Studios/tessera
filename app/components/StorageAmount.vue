<script setup lang="ts">
defineProps<{ label: string }>()
const size = defineModel<string>({ required: true })
</script>

<template>
	<UFormField :label="label" name="size" help="Use B, KB, MB, GB, TB or PB. A number alone means bytes.">
		<UInput v-model="size" required maxlength="40" placeholder="1.5 GB" class="w-full font-mono" size="lg" />
	</UFormField>
</template>
