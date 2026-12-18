import { sql } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { reject } from './console'

// Activation only moves from locked to active while running. Losing it requires a restored database, which means a restart.
let active = false

export async function requireActivation() {
	if (active) return
	const table = schema.storageActivation
	const [row] = await db.select({ id: table.id }).from(table).where(sql`
		${table.database} = current_database() and ${table.relation} = tableoid::text
	`)
	if (!row) reject(503, 'Storage locked. Complete offline recovery before serving requests.')
	active = true
}
