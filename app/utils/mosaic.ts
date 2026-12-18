export type MosaicSegment = { id: string, label: string, size: number, used: number, reserved?: number }
export type MosaicTile = { id?: string, state: 'used' | 'reserved' | 'held' | 'free' }

// Every tile is an equal share of the total. Segment boundaries round the running sum, so the counts always
// add up to n and no segment is off by more than one tile. Within a segment, any use at all shows one tile.
export function mosaicTiles(total: number, segments: MosaicSegment[], n: number) {
	const tiles: MosaicTile[] = []
	let sum = 0
	for (const { id, size, used, reserved = 0 } of total > 0 ? segments : []) {
		sum += size
		const count = Math.min(n, Math.round(sum / total * n)) - tiles.length
		const filled = size ? Math.min(count, Math.ceil(used / size * count)) : 0
		const pending = size ? Math.min(count - filled, Math.ceil(reserved / size * count)) : 0
		for (let i = 0; i < count; i++) tiles.push({ id, state: i < filled ? 'used' : i < filled + pending ? 'reserved' : 'held' })
	}
	while (tiles.length < n) tiles.push({ state: 'free' })
	return tiles
}
