// After build + migrations: TESSERA_TEST_DATABASE_URL=postgres://... node --test test/buckets.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { storageBytes, storageSize } from '../app/utils/storageSize.ts'
import { instance, integration } from './instance.mjs'

const buckets = '/api/v1/buckets'
const allocations = '/api/v1/storage/allocations'
const capacity = '/api/v1/storage/capacity'
const permissions = '/api/isometry/user-permissions'

test('editing a displayed quota preserves every byte', () => {
	assert.equal(storageBytes('1.5 GB'), 1_500_000_000)
	assert.equal(storageBytes('0.000000000000001 PB'), 1)
	assert.equal(storageSize(19_999_997_536, 'compact'), '≈20 GB')
	assert.equal(storageSize(19_999_997_536), '19.999997536 GB')
	for (const bytes of [0, 999, 1000, 1_000_000_001, Number.MAX_SAFE_INTEGER]) {
		assert.equal(storageBytes(storageSize(bytes)), bytes)
	}
})

async function race(...requests) {
	const responses = await Promise.all(requests)
	for (const response of responses) await response.body?.cancel()
	assert.deepEqual(responses.map(r => r.ok ? 'ok' : r.status).sort(), [409, 'ok'])
}

test('recipient suggestions are limited to active, verified members visible to the caller', integration, async (t) => {
	const { api, users } = await instance(t, ['operator', 'allocator', 'owner', 'target', 'member', 'pending'])
	const [operator, allocator, owner, target, member] = users
	const suggest = (as, prefix, bucketId, status) => api(as, 'POST', '/api/v1/users/recipients', { prefix, bucketId }, status)
	await api(operator, 'POST', permissions, { userId: allocator.id, permission: 'allocations.manage' })
	await suggest(null, 'ta', undefined, 401)
	await suggest(owner, 'ta', undefined, 403)
	assert.deepEqual(await suggest(operator, 'TA'), [target.email])
	assert.deepEqual(await suggest(allocator, 'ta'), [target.email])
	for (const prefix of ['op', 'pe', 't_', 't%']) assert.deepEqual(await suggest(operator, prefix), [])

	await api(operator, 'PUT', capacity, { capacityBytes: 20 })
	await api(operator, 'POST', permissions, { userId: owner.id, permission: 'buckets.create' })
	await api(allocator, 'PUT', allocations, { userId: owner.id, budgetBytes: 20, bucketLimit: 2 })
	const first = await api(owner, 'POST', buckets, { name: 'first', quotaBytes: 10 })
	const second = await api(owner, 'POST', buckets, { name: 'second', quotaBytes: 10 })
	const share = (id, user, role) => api(owner, 'PUT', `${buckets}/${id}/members`, { email: user.email, role })
	await share(first.id, member, 'manager')
	await share(second.id, member, 'viewer')
	await share(second.id, target, 'viewer')
	assert.deepEqual(await suggest(owner, 'ta', first.id), [target.email])
	assert.deepEqual(await suggest(owner, 'al', first.id), [])
	assert.deepEqual(await suggest(member, 'ta', first.id), [])
	await suggest(member, 'ta', second.id, 403)
	await share(second.id, member, 'manager')
	assert.deepEqual(await suggest(member, 'ta', first.id), [target.email])
	assert.deepEqual(await suggest(member, 'me', first.id), [])
	assert.deepEqual(await suggest(member, 'ow', first.id), [])
	await api(operator, 'POST', '/api/auth/admin/ban-user', { userId: target.id })
	assert.deepEqual(await suggest(operator, 'ta'), [])
})

test('virtual buckets', integration, async (t) => {
	const { api, request, users, ids, sql } = await instance(t, ['operator', 'allocator', 'owner', 'target', 'member', 'pending'])
	const [operator, allocator, owner, target, member, pending] = users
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

	await t.test('operators can provision themselves and create within their budget without a direct grant', async () => {
		const self = (bytes, slots, status) => api(operator, 'PUT', allocations, budget(operator, bytes, slots), status)
		const initial = await list(operator)
		assert.equal(initial.operator, true)
		assert.equal(initial.canCreate, true)
		await create(operator, 'no-allocation', 1, 409)
		await self(101, 1, 409)
		await self(50, 1)
		const state = await api(operator, 'GET', allocations)
		assert.equal(state.members.find(m => m.userId === operator.id).canCreate, true)
		await create(operator, 'too-large', 51, 409)
		await create(operator, 'admin-bucket', 40)
		await create(operator, 'no-slot', 1, 409)
		await self(39, 1, 409)
		await self(50, 0, 409)
		await allocate(owner, 50, 1)
		const { id } = await create(owner, 'incoming', 10)
		await self(50, 2)
		await api(owner, 'POST', `${buckets}/${id}/transfer`, { email: operator.email })
		assert.deepEqual((await list(operator)).allocation, { budgetBytes: 50, bucketLimit: 2, allocatedBytes: 50, bucketCount: 2 })
	})

	await t.test('no self-grants or delegated self-allocation; competing budgets cannot exceed instance capacity', async () => {
		await api(null, 'GET', buckets, undefined, 401)
		await api(owner, 'GET', allocations, undefined, 403)
		await api(operator, 'POST', permissions, grant(operator), 403)
		await api(allocator, 'POST', permissions, grant(member), 403)
		await create(allocator, 'allocator-only', 1, 403)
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
