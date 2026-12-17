import { createDecipheriv } from 'node:crypto'

type Grant = {
	id: string, bucketId: string, actorId: string, operations: string[], prefix: string, expiresAt: Date | null,
}

export function parseKeyRing(value: string) {
	const versions = new Map<string, Buffer>()
	for (const entry of value.split(',')) {
		const match = /^([\w.-]{1,64}):([\da-f]{64})$/i.exec(entry.trim())
		if (!match || versions.has(match[1]!)) return
		versions.set(match[1]!, Buffer.from(match[2]!, 'hex'))
	}
	return versions
}

// The grant is authenticated too: widening scope or swapping ciphertext breaks verification.
export function context(version: string, grant: Grant) {
	const { id, bucketId, actorId, operations, prefix, expiresAt } = grant
	return Buffer.from(JSON.stringify([version, id, bucketId, actorId, operations, prefix, expiresAt]))
}

export function decryptKey(versions: Map<string, Buffer>, row: Grant & { encryptedSecret: string }) {
	const [version, payload] = row.encryptedSecret.split(':')
	const encryptionKey = version && versions.get(version)
	if (!version || !encryptionKey || !payload) return
	const envelope = Buffer.from(payload, 'base64')
	if (envelope.length !== 12 + 40 + 16) return
	const decipher = createDecipheriv('aes-256-gcm', encryptionKey, envelope.subarray(0, 12))
	decipher.setAAD(context(version, row))
	decipher.setAuthTag(envelope.subarray(-16))
	try {
		return decipher.update(envelope.subarray(12, -16), undefined, 'utf8') + decipher.final('utf8')
	} catch {
		return undefined
	}
}
