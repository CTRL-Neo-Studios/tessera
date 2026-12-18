<script setup lang="ts">
// One row of tiles for a single quota: solid is stored, hatched is reserved by uploads in progress, outlined is free.
const props = defineProps<{ size: number, used: number, reserved?: number, label: string }>()
const tiles = computed(() => mosaicTiles(props.size, [{ ...props, id: '' }], 24))
</script>

<template>
	<div class="meter" role="meter" :aria-label="label" aria-valuemin="0" :aria-valuemax="size" :aria-valuenow="used + (reserved ?? 0)">
		<i v-for="(tile, i) in tiles" :key="i" :class="tile.state" />
	</div>
</template>

<style scoped>
.meter { display: grid; grid-template-columns: repeat(24, 1fr); gap: 2px; height: 6px; }
i { box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 40%, transparent); transition: background-color .3s; }
.used { background: currentColor; box-shadow: none; }
.reserved { background: repeating-linear-gradient(135deg, currentColor 0 1px, transparent 1px 3px); }
</style>
