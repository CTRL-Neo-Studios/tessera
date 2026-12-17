import { defineEventHandler } from 'nuxt/server'
import { z } from 'zod'
import { provision, setCapacity } from '../../../storage/allocations'
import { bytes, consoleSession, input, reject } from '../../../storage/console'

export default defineEventHandler(async (event) => {
	const { user, operator } = await consoleSession(event)
	if (!operator) reject(403, 'Only operators may set distributable capacity')
	const values = await input(event, z.strictObject({ capacityBytes: bytes }))
	await provision(user.id, tx => setCapacity(tx, values.capacityBytes))
	return values
})
