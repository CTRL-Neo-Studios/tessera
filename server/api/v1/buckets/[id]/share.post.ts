import { AwsV4Signer } from 'aws4fetch'
import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { encode } from '../../../../s3/signature'
import { keySchema } from '../../../../storage/access'
import { bucketId, consoleSession, input, reject } from '../../../../storage/console'
import { credentialId, lookupKey, s3Settings } from '../../../../storage/keys'
import { headObject } from '../../../../storage/reads'

const share = z.strictObject({ key: keySchema, accessKeyId: credentialId, checksum: z.string().min(1).max(80) })

export default defineEventHandler(async (event) => {
	const { user } = await consoleSession(event)
	const id = bucketId(event)
	const { key, accessKeyId, checksum } = await input(event, share)
	const grant = await lookupKey(accessKeyId)
	if (!grant || grant.bucketId !== id || grant.actorId !== user.id || !grant.operations.includes('read') || !key.startsWith(grant.prefix)) {
		reject(403, 'Choose an active read key of your own covering this file')
	}
	const file = await headObject({ bucketId: id, actorId: user.id, accessKeyId }, key)
	if (file.checksum !== checksum) reject(412, 'File changed. Refresh before sharing.')
	const { endpoint, region } = s3Settings()
	const path = key.split('/').map(encode).join('/')
	const target = `${endpoint}/${grant.bucketName}/${path}`
	// Browsers remove dot segments. Never sign a different object after URL normalization.
	if (new URL(target).href !== target) reject(400, 'This key cannot be shared as a browser URL')
	const now = Math.floor(Date.now() / 1000)
	const expires = grant.expiresAt ? Math.min(900, Math.floor(grant.expiresAt.getTime() / 1000) - now) : 900
	if (expires < 1) reject(403, 'Choose a key with a later expiry')
	const signer = new AwsV4Signer({
		url: `${target}?X-Amz-Expires=${expires}&tessera-checksum=${checksum}`,
		method: 'GET', signQuery: true, service: 's3', region, accessKeyId, secretAccessKey: grant.secretAccessKey,
		datetime: new Date(now * 1000).toISOString().replace(/[:-]|\.000/g, ''),
	})
	const { url } = await signer.sign()
	return { url: url.href, expiresAt: new Date((now + expires) * 1000) }
})
