import { parser } from 'sax'
import { blocks, type Payload } from '../storage/writes'
import { fail } from './error'

export function escape(value: string) {
	return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;')
}

export function xml(root: string, contents: string, status = 200) {
	return new Response(`<?xml version="1.0" encoding="UTF-8"?><${root} xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${contents}</${root}>`, {
		status, headers: { 'Content-Type': 'application/xml' },
	})
}

export const algorithms = ['CRC32', 'CRC32C', 'CRC64NVME', 'SHA1', 'SHA256'] as const
export const checksumHeader = (name: string) => `x-amz-checksum-${name.toLowerCase()}`

function malformed(): never {
	fail(400, 'MalformedXML')
}

// These are bounded control documents, never object data. Accept only the two flat S3 schemas.
export async function parseManifest(payload: Payload, root: 'Delete' | 'CompleteMultipartUpload') {
	const deleting = root === 'Delete'
	const limit = deleting ? 1000 : 10000
	const entry = deleting ? 'Object' : 'Part'
	const allowed = deleting ? ['Key'] : ['ETag', 'PartNumber', ...algorithms.map(name => `Checksum${name}`)]
	const max = 4 * 1024 * 1024
	if (payload.size > max) fail(413, 'EntityTooLarge')
	const rows: Record<string, string>[] = []
	let quiet: boolean | undefined
	let field = ''
	let text = ''
	let depth = 0
	let seen = false
	const options = { position: false, strictEntities: true }
	const reader = parser(true, options)
	reader.ondoctype = reader.onsgmldeclaration = reader.onerror = malformed
	reader.onopentag = ({ name, attributes }) => {
		depth++
		if (Object.keys(attributes).some(key => depth !== 1 || key !== 'xmlns')) malformed()
		if (depth === 1) {
			if (seen || name !== root) malformed()
			seen = true
		} else if (depth === 2 && name === entry) {
			if (rows.length >= limit) malformed()
			rows.push(Object.create(null))
		} else if (depth === 2 && deleting && name === 'Quiet' && quiet === undefined) {
			field = name
		} else if (depth === 3 && !field && allowed.includes(name) && !(name in rows.at(-1)!)) {
			field = name
		} else malformed()
	}
	reader.ontext = reader.oncdata = (value) => {
		if (field) text += value
		else if (value.trim()) malformed()
	}
	reader.onclosetag = () => {
		if (field === 'Quiet') {
			if (text !== 'true' && text !== 'false') malformed()
			quiet = text === 'true'
		} else if (field) rows.at(-1)![field] = text
		field = text = ''
		depth--
	}
	for await (const bytes of blocks(payload, max)) {
		try {
			reader.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close()
		} catch {
			malformed()
		}
	}
	if (!rows.length || depth) malformed()
	return { rows, quiet }
}
