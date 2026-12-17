// Check the encoded dimensions before asking the browser to decompress untrusted bytes.
function rasterSize(type: string, bytes: Uint8Array<ArrayBuffer>) {
	const view = new DataView(bytes.buffer)
	const header = String.fromCharCode(...bytes.subarray(0, 16))
	if (type === 'image/png' && header === '\x89PNG\r\n\x1a\n\0\0\0\rIHDR') {
		return [view.getUint32(16), view.getUint32(20)] as const
	}
	if (type === 'image/gif' && /^GIF8[79]a/.test(header)) {
		return [view.getUint16(6, true), view.getUint16(8, true)] as const
	}
	if (type === 'image/webp' && header.startsWith('RIFF') && header.slice(8, 15) === 'WEBPVP8') {
		switch (header[15]) {
			case ' ': return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff] as const
			case 'L': {
				const bits = view.getUint32(21, true)
				return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1] as const
			}
			case 'X': return [(view.getUint32(24, true) & 0xffffff) + 1, (view.getUint32(26, true) >>> 8) + 1] as const
		}
	}
	if (type === 'image/jpeg' && view.getUint16(0) === 0xffd8) {
		// Skip variable-length JPEG segments up to the first frame header.
		let pos = 2
		while (bytes[pos] === 0xff) {
			while (bytes[pos] === 0xff) pos++
			const marker = view.getUint8(pos++)
			if (marker >= 0xc0 && marker <= 0xc2) return [view.getUint16(pos + 5), view.getUint16(pos + 3)] as const
			const length = view.getUint16(pos)
			if (length < 2 || marker === 0xda || marker === 0xd9) break
			pos += length
		}
	}
	throw new Error('Invalid image header')
}

export async function drawFilePreview(canvas: HTMLCanvasElement, type: string, bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
	const [width, height] = rasterSize(type, bytes)
	if (!width || !height || width > 8192 || height > 8192 || width * height > 16_000_000) {
		throw new Error('Image dimensions exceed preview limits')
	}
	// Render one still frame without exposing the original bytes at a navigable blob URL.
	const image = await createImageBitmap(new Blob([bytes], { type }))
	try {
		signal.throwIfAborted()
		const scale = Math.min(1, 1200 / image.width, 800 / image.height)
		canvas.width = Math.ceil(image.width * scale)
		canvas.height = Math.ceil(image.height * scale)
		const context = canvas.getContext('2d')
		if (!context) throw new Error('Canvas unavailable')
		context.drawImage(image, 0, 0, canvas.width, canvas.height)
	} finally {
		image.close()
	}
}
