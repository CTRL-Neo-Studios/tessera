import { defineEventHandler, useRuntimeConfig } from 'nuxt/server'
import { query } from '../../../../../../storage/access'
import { reject } from '../../../../../../storage/console'
import { putPart, uploadId } from '../../../../../../storage/multipart'
import { boundParent } from '../../../../../../storage/namespace'
import { binaryRequest, partNumber } from '../../../../../../storage/writes'

export default defineEventHandler(async (event) => {
	const { scope, payload } = await binaryRequest(event)
	const id = uploadId(event)
	const value = query(event).partNumber
	const number = partNumber.safeParse(Number(value))
	if (!number.success || String(number.data) !== value) reject(400, 'Invalid part number')
	return putPart(await boundParent(useRuntimeConfig().storage), scope, id, number.data, payload)
})
