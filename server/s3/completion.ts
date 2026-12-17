import { fail } from './error'
import { checksum } from './payload'
import { algorithms, checksumHeader } from './xml'

const polynomials = { CRC32: 0xedb88320n, CRC32C: 0x82f63b78n, CRC64NVME: 0x9a6c9329ac4bc9b5n }
type SavedPart = { size: number, checksums: Record<string, string> }

// Combine finalized CRCs without downloading the object. Each matrix advances a CRC
// by a power of two zero bits, as in zlib's crc32_combine.
function combine(polynomial: bigint, width: number) {
	const powers = [Array.from({ length: width }, (_, i) => i ? 1n << BigInt(i - 1) : polynomial)]
	function apply(matrix: bigint[], value: bigint) {
		let result = 0n
		for (let i = 0; value; i++, value >>= 1n) if (value & 1n) result ^= matrix[i]!
		return result
	}
	return (crc: bigint, bytes: number) => {
		for (let i = 0; bytes; i++) {
			if (!powers[i]) {
				const previous = powers[i - 1]!
				powers.push(previous.map(value => apply(previous, value)))
			}
			if (i < 3) continue
			if (bytes & 1) crc = apply(powers[i]!, crc)
			bytes >>>= 1
		}
		return crc
	}
}

export async function verifyCompletion(headers: Headers, parts: SavedPart[]) {
	const size = headers.get('x-amz-mp-object-size')
	if (size !== null && String(parts.reduce((sum, p) => sum + p.size, 0)) !== size) fail(400, 'InvalidRequest')
	for (const name of algorithms) {
		const header = checksumHeader(name)
		const expected = headers.get(header)
		if (expected === null) continue
		const type = headers.get('x-amz-checksum-type') ?? (name === 'CRC64NVME' ? 'FULL_OBJECT' : 'COMPOSITE')
		const read = (part: SavedPart) => {
			const digest = part.checksums[header]
			if (!digest) fail(400, 'InvalidPart')
			return Buffer.from(digest, 'base64')
		}
		if (type === 'FULL_OBJECT' && name !== 'SHA1' && name !== 'SHA256') {
			const width = name === 'CRC64NVME' ? 64 : 32
			const shift = combine(polynomials[name], width)
			let crc = 0n
			for (const part of parts) crc = shift(crc, part.size) ^ BigInt(`0x${read(part).toString('hex')}`)
			const sum = Buffer.from(crc.toString(16).padStart(width / 4, '0'), 'hex')
			if (sum.toString('base64') !== expected) fail(400, 'BadDigest')
		} else if (type === 'COMPOSITE' && name !== 'CRC64NVME') {
			const hash = checksum(name)
			for (const part of parts) hash.update(read(part))
			const sum = Buffer.from(await hash.digest()).toString('base64')
			if (expected !== sum && expected !== `${sum}-${parts.length}`) fail(400, 'BadDigest')
		} else fail(400, 'InvalidArgument')
	}
}
