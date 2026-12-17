// After build + migrations: TESSERA_TEST_DATABASE_URL=postgres://... node --test test/buckets.test.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { hashPassword } from 'better-auth/crypto'
import postgres from 'postgres'
import { storageBytes, storageSize } from '../app/utils/storageSize.ts'

const database = process.env.TESSERA_TEST_DATABASE_URL
const buckets = '/api/v1/buckets'
const allocations = '/api/v1/storage/allocations'
const capacity = '/api/v1/storage/capacity'
const permissions = '/api/isometry/user-permissions'

test('editing a displayed quota preserves every byte', () => {
	assert.equal(storageBytes('1.5 GB'), 1_500_000_000)
	assert.equal(storageBytes('0.000000000000001 PB'), 1)
	for (const bytes of [0, 999, 1000, 1_000_000_001, Number.MAX_SAFE_INTEGER]) {
		assert.equal(storageBytes(storageSize(bytes)), bytes)
	}
})

async function startServer(t, operator) {
	const socket = createServer().listen(0, '127.0.0.1')
	await once(socket, 'listening')
	const { port } = socket.address()
	const origin = `http://127.0.0.1:${port}`
	socket.close()
	await once(socket, 'close')
	const child = spawn(process.execPath, ['.output/server/index.mjs'], {
		cwd: new URL('../', import.meta.url), stdio: 'inherit',
		env: {
			NODE_ENV: 'production', NITRO_HOST: '127.0.0.1', NITRO_PORT: String(port), DATABASE_URL: database,
			NUXT_APP_SECRET: randomBytes(32).toString('hex'), NUXT_PUBLIC_SITE_URL: origin,
			NUXT_ISOMETRY_ADMIN_USER_IDS: JSON.stringify([operator.id]), NUXT_ISOMETRY_TRUSTED_IP_HEADER: 'x-test-ip',
		},
	})
	t.after(async () => {
		// Nitro can leave the PostgreSQL pool open after closing its HTTP listener.
		if (child.kill('SIGKILL')) await once(child, 'exit')
	})
	const signal = AbortSignal.timeout(10_000)
	while (child.exitCode === null && !child.signalCode) {
		try {
			const ready = await fetch(`${origin}/api/v1/auth/options`, { signal })
			assert.equal(ready.status, 200)
			await ready.body.cancel()
			return origin
		} catch (error) {
			if (error.cause?.code !== 'ECONNREFUSED') throw error
			await delay(50, undefined, { signal })
		}
	}
	assert.fail('Tessera exited before it was ready')
}

async function race(...requests) {
	const responses = await Promise.all(requests)
	for (const response of responses) await response.body?.cancel()
	assert.deepEqual(responses.map(r => r.ok ? 'ok' : r.status).sort(), [409, 'ok'])
}

test('virtual buckets', { skip: !database && 'Set TESSERA_TEST_DATABASE_URL to a disposable migrated PostgreSQL database' }, async (t) => {
	assert.match(database, /^postgres(?:ql)?:\/\//)
	assert.ok(new URL(database).pathname.length > 1, 'Specify the test database name')
	const sql = postgres(database)
	const users = ['operator', 'allocator', 'owner', 'target', 'member', 'pending'].map(name => ({
		id: randomUUID(), name, email: `${name}-${randomUUID()}@example.test`, emailVerified: name !== 'pending',
		role: 'user', updatedAt: new Date(),
	}))
	const [operator, allocator, owner, target, member, pending] = users
	const ids = users.map(user => user.id)
	let initial
	t.after(async () => {
		try {
			if (initial) {
				await sql`delete from "user" where id in ${sql(ids)}`
				await sql`update storage_instance set "capacityBytes" = ${initial.capacityBytes} where id = 1`
			}
		} finally {
			await sql.end()
		}
	})
	assert.equal((await sql`select 1 from "user" limit 1`).length, 0, 'Refusing to run against an existing instance')
	;[initial] = await sql`select "capacityBytes" from storage_instance where id = 1`
	assert.ok(initial, 'Apply migrations first')
	await sql`insert into "user" ${sql(users)}`
	const password = randomBytes(24).toString('hex')
	const hash = await hashPassword(password)
	await sql`insert into account ${sql(users.map(({ id }) => ({
		id: randomUUID(), accountId: id, userId: id, providerId: 'credential', password: hash, updatedAt: new Date(),
	})))}`
	const origin = await startServer(t, operator)
	function request(as, method, path, body, headers) {
		return fetch(origin + path, {
			method, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10_000),
			headers: { origin, 'content-type': 'application/json', ...as?.headers, ...headers },
		})
	}
	async function api(as, method, path, body, expected, headers) {
		const response = await request(as, method, path, body, headers)
		const text = await response.text()
		const context = `${as?.name || 'guest'} ${method} ${path}: ${response.status} ${response.statusText}`
		if (expected) assert.equal(response.status, expected, context)
		else assert.ok(response.ok, context)
		if (response.ok && text) return JSON.parse(text)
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
	const list = as => api(as, 'GET', buckets)
	const budget = (user, budgetBytes, bucketLimit) => ({ userId: user.id, budgetBytes, bucketLimit })
	const allocate = (user, bytes, slots, status) => api(allocator, 'PUT', allocations, budget(user, bytes, slots), status)
	const create = (as, name, quotaBytes, status) => api(as, 'POST', buckets, { name, quotaBytes }, status)
	const grant = (user, permission = 'buckets.create') => ({ userId: user.id, permission })
	await api(operator, 'PUT', capacity, { capacityBytes: 100 })
	await api(operator, 'POST', permissions, grant(allocator, 'allocations.manage'))
	for (const user of [owner, target]) await api(operator, 'POST', permissions, grant(user))
	t.afterEach(async () => {
		await sql`delete from bucket where "ownerId" in ${sql(ids)}`
		await sql`delete from storage_allocation where "userId" in ${sql(ids)}`
	})

	await t.test('no self-grants or self-allocation; competing budgets cannot exceed instance capacity', async () => {
		await api(null, 'GET', buckets, undefined, 401)
		await api(owner, 'GET', allocations, undefined, 403)
		await api(operator, 'POST', permissions, grant(operator), 403)
		await api(allocator, 'POST', permissions, grant(member), 403)
		await api(operator, 'PUT', allocations, budget(operator, 1, 1), 403)
		await allocate(allocator, 1, 1, 403)
		await api(allocator, 'PUT', capacity, { capacityBytes: 200 }, 403)
		await api(operator, 'PUT', capacity, { capacityBytes: Number.MAX_SAFE_INTEGER + 1 }, 400)
		await allocate(owner, 1, 2147483648, 400)
		await race(request(operator, 'PUT', allocations, budget(owner, 60, 2)), request(allocator, 'PUT', allocations, budget(target, 60, 2)))
		const state = await api(allocator, 'GET', allocations)
		assert.equal(state.allocatedBytes, 60)
		assert.equal(state.members.filter(m => m.budgetBytes === 60).length, 1)
		await api(operator, 'PUT', capacity, { capacityBytes: 59 }, 409)
	})

	await t.test('both a live grant and room are required; byte and slot races charge exactly one winner', async () => {
		await allocate(member, 10, 1)
		await create(member, 'no-grant', 1, 403)
		await api(operator, 'POST', permissions, grant(member))
		assert.equal((await list(member)).canCreate, true)
		await api(operator, 'DELETE', permissions, grant(member))
		await create(member, 'revoked', 1, 403)
		await create(owner, 'no-budget', 1, 409)
		for (const [slots, quotaBytes] of [[2, 50], [1, 10]]) {
			await allocate(owner, 90, slots)
			await race(...['first', 'second'].map(name => request(owner, 'POST', buckets, { name, quotaBytes })))
			const state = await list(owner)
			assert.equal(state.buckets.length, 1)
			assert.deepEqual(state.allocation, { budgetBytes: 90, bucketLimit: slots, allocatedBytes: quotaBytes, bucketCount: 1 })
			await allocate(owner, quotaBytes - 1, slots, 409)
			await allocate(owner, 90, 0, 409)
			await api(owner, 'DELETE', `${buckets}/${state.buckets[0].id}`, {})
			assert.equal((await list(owner)).allocation.allocatedBytes, 0)
		}
	})

	await t.test('same-origin JSON, valid names and quotas, atomic resize and empty-only deletion', async () => {
		await allocate(owner, 100, 2)
		const body = { name: 'valid-name', quotaBytes: 50 }
		await api(owner, 'POST', buckets, body, 403, { origin: 'https://other.example' })
		await api(owner, 'POST', buckets, body, 415, { 'content-type': 'text/plain' })
		for (const name of ['ab', 'Bad_Name', '127.0.0.1', 'bad..name', 'xn--name', 'a'.repeat(64)]) await create(owner, name, 1, 400)
		for (const quota of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) await create(owner, 'invalid-quota', quota, 400)
		const { id } = await create(owner, 'original', 70)
		const path = `${buckets}/${id}`
		await create(owner, 'original', 10, 409)
		await create(owner, 'taken', 20)
		await api(owner, 'PATCH', path, {}, 400)
		await api(owner, 'PATCH', path, { name: 'taken' }, 409)
		await api(owner, 'PATCH', path, { name: 'partial', quotaBytes: 81 }, 409)
		assert.equal((await list(owner)).buckets.find(b => b.id === id).name, 'original')
		await api(owner, 'PATCH', path, { name: 'renamed.bucket', quotaBytes: 80 })
		assert.equal((await list(owner)).buckets.find(b => b.name === 'renamed.bucket').id, id)
		await api(owner, 'DELETE', path, {}, 403, { origin: '' })
		await api(owner, 'DELETE', path, {}, 415, { 'content-type': 'text/plain' })
		// Seed counters until Phase 3 provides uploads, including an object with no bytes.
		await sql`update bucket set "usedBytes" = 30, "objectCount" = 1, "reservedBytes" = 20 where id = ${id}`
		await api(owner, 'PATCH', path, { quotaBytes: 49 }, 409)
		await api(owner, 'PATCH', path, { quotaBytes: 50 })
		await sql`update bucket set "usedBytes" = 0, "reservedBytes" = 0 where id = ${id}`
		await api(owner, 'DELETE', path, {}, 409)
		await sql`update bucket set "objectCount" = 0, "reservedBytes" = 20 where id = ${id}`
		await api(owner, 'DELETE', path, {}, 409)
		await sql`update bucket set "reservedBytes" = 0 where id = ${id}`
		await api(owner, 'DELETE', path, {})
		assert.equal((await list(owner)).allocation.allocatedBytes, 20)
	})

	await t.test('roles stay local to one bucket; transfer replaces membership and releases the former owner', async () => {
		await allocate(owner, 60, 2)
		await allocate(target, 30, 1)
		const { id } = await create(owner, 'shared', 40)
		const privateBucket = await create(owner, 'private', 20)
		const path = `${buckets}/${id}`
		const members = `${path}/members`
		const share = (user, role) => ({ email: user.email, role })
		const transfer = (as, to, status) => api(as, 'POST', `${path}/transfer`, { email: to.email }, status)
		assert.deepEqual((await list(operator)).buckets, [])
		await api(operator, 'GET', members, undefined, 404)
		await api(owner, 'PUT', members, share(pending, 'viewer'), 404)
		await api(owner, 'PUT', members, share(member, 'owner'), 400)
		await api(owner, 'PUT', members, share(member, 'manager'))
		assert.deepEqual((await api(member, 'GET', members)).map(m => m.userId), [member.id])
		await api(member, 'GET', `${buckets}/${privateBucket.id}/members`, undefined, 404)
		await api(member, 'PUT', `${buckets}/${privateBucket.id}/members`, share(target, 'viewer'), 404)
		await api(member, 'PATCH', path, { quotaBytes: 1 }, 403)
		await api(member, 'DELETE', path, {}, 403)
		await transfer(member, target, 403)
		for (const protectedUser of [owner, member]) {
			await api(member, 'PUT', members, share(protectedUser, 'viewer'), 403)
			await api(member, 'DELETE', members, { userId: protectedUser.id }, 403)
		}
		for (const role of ['viewer', 'contributor']) {
			await api(member, 'PUT', members, share(target, role))
			const state = await list(target)
			assert.deepEqual(state.buckets.map(b => [b.id, b.role]), [[id, role]])
			assert.equal(state.allocation.allocatedBytes, 0)
			await api(target, 'GET', members, undefined, 403)
			await api(target, 'PUT', members, share(target, 'manager'), 403)
			await api(target, 'PUT', members, share(allocator, 'manager'), 403)
		}
		await api(member, 'DELETE', members, { userId: target.id })
		assert.deepEqual((await list(target)).buckets, [])
		await api(member, 'PUT', members, share(target, 'viewer'))
		await transfer(owner, owner, 403)
		await transfer(owner, pending, 404)
		await transfer(owner, member, 403)
		await transfer(owner, target, 409)
		await allocate(target, 40, 1)
		await transfer(owner, target)
		await api(owner, 'GET', members, undefined, 404)
		assert.equal((await list(owner)).allocation.allocatedBytes, 20)
		const state = await list(target)
		assert.deepEqual(state.buckets.map(b => [b.id, b.role, b.ownerId]), [[id, 'owner', target.id]])
		assert.equal(state.allocation.allocatedBytes, 40)
		assert.deepEqual((await api(target, 'GET', members)).map(m => m.userId), [member.id])
	})

	await t.test('native suspension revokes live access; only the operator can recover at full capacity', async () => {
		await allocate(owner, 75, 2)
		await allocate(target, 25, 1)
		const { id } = await create(owner, 'recoverable', 75)
		await create(target, 'already-full', 25)
		const recover = (as, to, status) => api(as, 'POST', `${buckets}/${id}/recover`, { email: to.email }, status)
		await recover(operator, target, 409)
		await api(operator, 'POST', '/api/auth/admin/ban-user', { userId: owner.id })
		await api(owner, 'GET', buckets, undefined, 401)
		await assert.rejects(sql`delete from "user" where id = ${owner.id}`, { code: '23503' })
		assert.deepEqual((await api(allocator, 'GET', allocations)).recovery, [])
		assert.deepEqual((await api(operator, 'GET', allocations)).recovery.map(b => b.id), [id])
		await recover(allocator, target, 403)
		await recover(operator, operator, 403)
		await recover(operator, member, 403)
		await recover(operator, target)
		const state = await api(operator, 'GET', allocations)
		assert.deepEqual(state.recovery, [])
		assert.equal(state.allocatedBytes, 100)
		const previous = state.members.find(m => m.userId === owner.id)
		assert.deepEqual([previous.budgetBytes, previous.bucketLimit, previous.bucketCount], [0, 1, 0])
		const next = await list(target)
		assert.deepEqual(next.allocation, { budgetBytes: 100, bucketLimit: 2, allocatedBytes: 100, bucketCount: 2 })
		assert.equal(next.buckets.find(b => b.id === id).role, 'owner')
		await api(operator, 'POST', '/api/auth/admin/unban-user', { userId: owner.id })
		await api(owner, 'GET', buckets, undefined, 401)
	})
})
