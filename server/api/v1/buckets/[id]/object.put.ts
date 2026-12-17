import { defineEventHandler, getRequestHeader, useRuntimeConfig } from 'nuxt/server'
import { attributes, query } from '../../../../storage/access'
import { reject } from '../../../../storage/console'
import { boundParent } from '../../../../storage/namespace'
import { binaryRequest, putObject } from '../../../../storage/writes'

export default defineEventHandler(async (event) => {
	const { scope, payload } = await binaryRequest(event)
	const fields = attributes.safeParse({ key: query(event).key, contentType: getRequestHeader(event, 'x-tessera-content-type') })
	if (!fields.success) reject(400, 'Invalid key or content type')
	return putObject(await boundParent(useRuntimeConfig().storage), scope, fields.data, payload, getRequestHeader(event, 'if-none-match'))
})
