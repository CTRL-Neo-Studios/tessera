<script setup lang="ts">
import type { MosaicSegment } from '~/utils/mosaic'

// The budget as a slab with one large figure, beside a map of it: every tile is an equal share of the total.
// `hot` is the segment under the pointer, here or in the list below, so each lights the other.
const props = defineProps<{ title: string, total: number, allocated: number, segments: MosaicSegment[], unit: string }>()
const hot = defineModel<string>('hot', { default: '' })
const COLUMNS = 16
const tiles = computed(() => mosaicTiles(props.total, props.segments, COLUMNS * 6))
const available = computed(() => storageSize(props.total - props.allocated).split(' '))
const focus = computed(() => props.segments.find(segment => segment.id === hot.value))
const point = (event: Event) => { hot.value = (event.target as HTMLElement).dataset.id ?? '' }
</script>

<template>
	<header class="grid gap-0.5 lg:grid-cols-[minmax(0,1.7fr)_minmax(17rem,1fr)] lg:grid-rows-[1fr_auto]">
		<div class="slab notched flex min-w-0 flex-col gap-6 p-5 sm:p-6">
			<div class="caption flex flex-wrap items-center gap-x-3 gap-y-1">
				<i class="dia" /><h2 class="caption">{{ title }}</h2><i class="dots max-sm:hidden" /><span v-if="$slots.detail" class="max-sm:basis-full"><slot name="detail" /></span>
			</div>
			<p class="mt-auto flex flex-wrap items-baseline gap-x-3 wrap-anywhere" aria-live="polite">
				<span :key="available[0]" class="rise figure"><span>{{ available[0] }}</span></span>
				<span class="text-2xl font-semibold tracking-tight sm:text-3xl">{{ available[1] }}</span>
				<span class="caption">available</span>
			</p>
		</div>
		<div class="strip notched flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4 sm:px-6">
			<div class="min-w-0 space-y-1 wrap-anywhere">
				<p class="font-mono">{{ total ? `${storageSize(allocated)} of ${storageSize(total)} allocated` : 'Nothing assigned yet' }}</p>
				<slot name="note" />
			</div>
			<slot name="actions" />
		</div>
		<div class="plate notched grid min-h-40 place-items-center bg-default p-7 text-muted lg:col-start-2 lg:row-start-1">
			<div
				class="mosaic w-full max-w-md text-highlighted" :class="{ pointed: focus }" :style="{ '--columns': COLUMNS }"
				role="img" :aria-label="`Map of ${title.toLowerCase()}: ${storageSize(allocated)} of ${storageSize(total)} allocated across ${segments.length} ${unit}${segments.length === 1 ? '' : 's'}`"
				@pointerover="point" @pointerleave="hot = ''"
			>
				<i v-for="(tile, i) in tiles" :key="i" :class="[tile.state, { hot: hot && tile.id === hot }]" :data-id="tile.id" :style="{ '--i': i }" />
			</div>
		</div>
		<p class="caption notched flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 bg-default px-5 py-3 sm:px-6 lg:col-start-2 lg:row-start-2" aria-hidden="true">
			<template v-if="focus">
				<span class="text-primary">{{ focus.label }}</span><i class="dots" />
				<span>{{ storageSize(focus.used, 'compact') }} / {{ storageSize(focus.size) }}</span>
			</template>
			<template v-else-if="total">
				<span class="key used">In use</span><span class="key reserved">Reserved</span><span class="key held">Allocated</span><span class="key free">Free</span>
			</template>
			<template v-else>Nothing to map yet</template>
		</p>
	</header>
</template>

<style scoped>
.slab { background: var(--slab); color: var(--slab-ink); min-height: 12rem; }
.slab :is(h2, .caption) { color: inherit; }
.figure { font-size: clamp(3.5rem, 9cqw, 7rem); font-weight: 600; line-height: .9; letter-spacing: -.055em; }
header { container-type: inline-size; }
.strip {
	background: var(--slab-deep); color: var(--color-carbon-50);
	--ui-text-muted: color-mix(in srgb, var(--color-carbon-50) 82%, transparent);
}
/* on the strip, the action is paper and the sweep is ink */
.strip :deep(.action) { --a-bg: var(--color-carbon-50); --a-ink: var(--color-carbon-950); --a-sweep: var(--color-carbon-950); --a-sweep-ink: var(--color-carbon-50); }

.mosaic { display: grid; grid-template-columns: repeat(var(--columns), 1fr); gap: 3px; }
.mosaic i {
	aspect-ratio: 1;
	transition: color .25s, opacity .25s, scale .5s var(--ease-overshoot) calc(mod(var(--i), var(--columns)) * 12ms);
	animation: tile .6s var(--ease-settle) calc(var(--i) * 5ms) backwards;
}
@keyframes tile { from { opacity: 0; scale: .2; } }
.mosaic .free { background: radial-gradient(circle, color-mix(in srgb, currentColor 45%, transparent) 1px, transparent 1.4px); }
.mosaic :is(.held, .reserved) { box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 55%, transparent); }
.mosaic .reserved { background: repeating-linear-gradient(135deg, currentColor 0 1px, transparent 1px 4px); }
.mosaic .used { background: currentColor; }
/* one segment in crimson, the rest step back */
.pointed i:not(.hot, .free) { opacity: .3; }
.mosaic .hot { color: var(--ui-primary); scale: 1.08; }
:global(.dark) .mosaic .hot.used { filter: drop-shadow(0 0 5px color-mix(in srgb, var(--ui-primary) 70%, transparent)); }

.key { display: inline-flex; align-items: center; gap: .45rem; }
.key::before { content: ''; width: .6rem; height: .6rem; color: var(--ui-text-highlighted); }
.key.used::before { background: currentColor; }
.key.held::before, .key.reserved::before { box-shadow: inset 0 0 0 1px currentColor; }
.key.reserved::before { background: repeating-linear-gradient(135deg, currentColor 0 1px, transparent 1px 3px); }
.key.free::before { background: radial-gradient(circle, currentColor 1px, transparent 1.4px); }
</style>
