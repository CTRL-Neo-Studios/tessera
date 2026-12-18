import assert from 'node:assert/strict'
import test from 'node:test'
import { mosaicTiles } from '../app/utils/mosaic.ts'

const count = (tiles, match) => tiles.filter(tile => Object.entries(match).every(([key, value]) => tile[key] === value)).length

test('tiles follow each segment\'s share and always add up', () => {
	const tiles = mosaicTiles(500, [
		{ id: 'a', label: 'a', size: 120, used: 60, reserved: 12 },
		{ id: 'b', label: 'b', size: 100, used: 0 },
		{ id: 'c', label: 'c', size: 152, used: 152 },
	], 100)
	assert.equal(tiles.length, 100)
	assert.equal(count(tiles, { id: 'a' }), 24)
	assert.deepEqual([count(tiles, { id: 'a', state: 'used' }), count(tiles, { id: 'a', state: 'reserved' })], [12, 3])
	assert.equal(count(tiles, { id: 'b', state: 'held' }), 20)
	assert.equal(count(tiles, { id: 'c', state: 'used' }), 30)
	assert.equal(count(tiles, { state: 'free' }), 26)
})

test('no budget, rounding and overcommitted totals never overflow', () => {
	assert.equal(count(mosaicTiles(0, [{ id: 'a', label: 'a', size: 5, used: 5 }], 12), { state: 'free' }), 12)
	const thirds = mosaicTiles(3, ['a', 'b', 'c'].map(id => ({ id, label: id, size: 1, used: 1 })), 10)
	assert.deepEqual(['a', 'b', 'c'].map(id => count(thirds, { id })), [3, 4, 3])
	assert.equal(mosaicTiles(10, [{ id: 'a', label: 'a', size: 40, used: 1 }], 8).length, 8)
	// a trace of use still shows; an untouched bucket shows none
	assert.equal(count(mosaicTiles(100, [{ id: 'a', label: 'a', size: 50, used: 1 }], 10), { state: 'used' }), 1)
})
