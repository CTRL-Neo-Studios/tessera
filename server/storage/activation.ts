import { sql } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { reject } from './console'

export async function requireActivation() {
	const table = schema.storageActivation
	const [active] = await db.select({ id: table.id }).from(table).where(sql`
		${table.database} = current_database() and ${table.relation} = tableoid::text
	`)
	if (!active) reject(503, 'Storage locked. Complete offline recovery before serving requests.')
}
