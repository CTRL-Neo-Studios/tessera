import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { hashPassword } from 'better-auth/crypto'
import postgres from 'postgres'

const database = process.env.TESSERA_TEST_DATABASE_URL
export const integration = { skip: !database && 'Set TESSERA_TEST_DATABASE_URL to a disposable migrated PostgreSQL database' }

export async function instance(t, names, env) {
	assert.match(database, /^postgres(?:ql)?:\/\//)
	assert.ok(new URL(database).pathname.length > 1, 'Specify the test database name')
	const sql = postgres(database)
	const users = names.map(name => ({
		id: randomUUID(), name, email: `${name}-${randomUUID()}@example.test`, emailVerified: name !== 'pending',
		role: 'user', updatedAt: new Date(),
	}))
	const ids = users.map(user => user.id)
	let child, initial
	async function stop() {
		// Nitro can leave the PostgreSQL pool open after closing its HTTP listener.
		if (child?.kill('SIGKILL')) await once(child, 'exit')
		child = undefined
	}
	t.after(async () => {
		try {
			await stop()
			if (initial) await sql.begin(async (tx) => {
				const owned = tx`select id from bucket where "ownerId" in ${tx(ids)}`
				await tx`delete from storage_cleanup where "bucketId" in (${owned})`
				await tx`delete from upload where "bucketId" in (${owned})`
				await tx`delete from object where "bucketId" in (${owned})`
				await tx`delete from object_revision where "bucketId" in (${owned})`
				await tx`delete from bucket where "ownerId" in ${tx(ids)}`
				await tx`delete from "user" where id in ${tx(ids)}`
				await tx`update storage_instance set "capacityBytes" = ${initial.capacityBytes}, "parentIdentity" = null where id = 1`
			})
		} finally {
			await sql.end()
		}
	})
	assert.equal((await sql`select 1 from "user" limit 1`).length, 0, 'Refusing to run against an existing instance')
	assert.equal((await sql`select 1 from storage_cleanup limit 1`).length, 0, 'Refusing to touch pending cleanup')
	;[initial] = await sql`select "capacityBytes" from storage_instance where id = 1 and "parentIdentity" is null`
	assert.ok(initial, 'Use a fresh, migrated, unbound test database')
	await sql`insert into "user" ${sql(users)}`
	const password = randomBytes(24).toString('hex')
	const hash = await hashPassword(password)
	await sql`insert into account ${sql(users.map(({ id }) => ({
		id: randomUUID(), accountId: id, userId: id, providerId: 'credential', password: hash, updatedAt: new Date(),
	})))}`
	const socket = createServer().listen(0, '127.0.0.1')
	await once(socket, 'listening')
	const { port } = socket.address()
	const origin = `http://127.0.0.1:${port}`
	socket.close()
	await once(socket, 'close')
	const secret = randomBytes(32).toString('hex')
	async function start(overrides = {}, expected = 200) {
		child = spawn(process.execPath, ['.output/server/index.mjs'], {
			cwd: new URL('../', import.meta.url), stdio: 'inherit',
			env: {
				NODE_ENV: 'production', NITRO_HOST: '127.0.0.1', NITRO_PORT: String(port), DATABASE_URL: database,
				NUXT_APP_SECRET: secret, NUXT_PUBLIC_SITE_URL: origin,
				NUXT_ISOMETRY_ADMIN_USER_IDS: JSON.stringify([users[0].id]), NUXT_ISOMETRY_TRUSTED_IP_HEADER: 'x-test-ip',
				...env,
				...overrides,
			},
		})
		const signal = AbortSignal.timeout(10_000)
		while (child.exitCode === null && !child.signalCode) {
			try {
				const ready = await fetch(`${origin}/api/v1/auth/options`, { signal })
				assert.equal(ready.status, expected)
				await ready.body.cancel()
				return
			} catch (error) {
				if (error.cause?.code !== 'ECONNREFUSED') throw error
				await delay(50, undefined, { signal })
			}
		}
		assert.fail('Tessera exited before it was ready')
	}
	await start()
	function request(as, method, path, body, headers) {
		const raw = Buffer.isBuffer(body) || body?.[Symbol.asyncIterator]
		return fetch(origin + path, {
			method, body: raw ? body : JSON.stringify(body), duplex: 'half', redirect: 'error', signal: AbortSignal.timeout(10_000),
			headers: { origin, 'content-type': raw ? 'application/octet-stream' : 'application/json', ...as?.headers, ...headers },
		})
	}
	async function api(as, method, path, body, expected, headers) {
		const response = await request(as, method, path, body, headers)
		const text = await response.text()
		const context = `${as?.name || 'guest'} ${method} ${path}: ${response.status} ${response.statusText}`
		if (expected) assert.equal(response.status, expected, context)
		else assert.ok(response.ok, context)
		if (response.ok && text) return JSON.parse(text)
		assert.doesNotMatch(text + response.statusText, /private-provider-detail|test-secret|test-key|upstream-/)
	}
	for (const user of users.filter(user => user.emailVerified)) {
		// Each client gets its own Isometry sign-in rate limit, including across rapid reruns.
		user.headers = { 'x-test-ip': `127.${randomBytes(3).join('.')}` }
		const login = await request(user, 'POST', '/api/auth/sign-in/email', { email: user.email, password })
		assert.equal(login.status, 200, `${user.name} sign-in: ${login.statusText}`)
		await login.body.cancel()
		user.headers.cookie = login.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
		assert.equal((await api(user, 'GET', '/api/v1/users/me')).id, user.id)
	}
	return { api, request, sql, users, ids, origin, start, stop }
}
