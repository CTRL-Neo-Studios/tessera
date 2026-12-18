const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']

// Move the decimal point as text so editing even the largest budget never rounds a byte.
export function storageSize(bytes: number, display?: 'compact') {
	const digits = String(bytes)
	const unit = Math.floor((digits.length - 1) / 3)
	const split = digits.length - unit * 3
	const fraction = digits.slice(split).replace(/0+$/, '')
	if (display === 'compact' && fraction.length > 2) {
		return `≈${Number((bytes / 1000 ** unit).toFixed(2))} ${units[unit]}`
	}
	return `${digits.slice(0, split)}${fraction ? `.${fraction}` : ''} ${units[unit]}`
}

export function storageBytes(size: string) {
	const match = /^(\d+)(?:\.(\d+))?\s*([KMGTP]?B)?$/i.exec(size.trim())
	if (match) {
		const places = units.indexOf(match[3]?.toUpperCase() ?? 'B') * 3
		const fraction = (match[2] ?? '').replace(/0+$/, '')
		const bytes = Number(match[1] + fraction.padEnd(places, '0'))
		if (fraction.length <= places && Number.isSafeInteger(bytes)) return bytes
	}
	throw createError({ statusMessage: 'Enter a size in whole bytes, up to 9,007,199,254,740,991 B. For example: 1.5 GB.' })
}
