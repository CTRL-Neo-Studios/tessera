import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import postgres from 'postgres'
import { instance, integration } from './instance.mjs'
import { s3 } from './s3.mjs'

const exec = promisify(execFile)
const random = () => randomBytes(32).toString('hex')
const storage = '/api/v1/storage'
const buckets = '/api/v1/buckets'

test('operator maintenance and recovery', integration, async t => {
	const parent = await s3(t)
	const keys = `v1:${random()}`
	const { users, api, request, sql, start, stop } = await instance(t, ['operator', 'owner', 'member'], {
		...parent.env, NUXT_S3_ENCRYPTION_KEYS: keys,
	})
	const [operator, owner, member] = users
	const quotaBytes = 10000000
	await api(operator, 'PUT', `${storage}/capacity`, { capacityBytes: quotaBytes })
	await api(operator, 'PUT', `${storage}/allocations`, { userId: owner.id, budgetBytes: quotaBytes, bucketLimit: 1 })
	await api(operator, 'POST', '/api/isometry/user-permissions', { userId: owner.id, permission: 'buckets.create' })
	await api(operator, 'POST', `${storage}/bind`, {})
	const { id } = await api(owner, 'POST', buckets, { name: 'restore-bucket', quotaBytes })
	const base = `${buckets}/${id}`
	const key = 'private-name.txt'
	await api(owner, 'PUT', `${base}/members`, { role: 'contributor', email: member.email })
	const credential = await api(member, 'POST', `${base}/keys`, { label: 'private-label', operations: ['read'] })
	const value = Buffer.from('verified contents')
	const file = await api(member, 'PUT', `${base}/object?key=${key}`, value)
	const link = await api(member, 'POST', `${base}/share`, { key, checksum: file.checksum, accessKeyId: credential.accessKeyId })
	const live = [...parent.objects.keys()].find(name => name.startsWith(`${parent.prefix}objects/`))
	const status = () => api(operator, 'GET', `${storage}/status`)
	const reconcile = () => api(operator, 'POST', `${storage}/reconcile`, {})
	await t.test('only operators see audit and can run maintenance, with safe IDs and no secrets', async () => {
		await api(owner, 'GET', `${storage}/status`, undefined, 403)
		await api(owner, 'POST', `${storage}/reconcile`, {}, 403)
		await sql.begin(async tx => {
			await tx`savepoint rollback_test`
			await tx`update bucket set name = 'not-committed' where id = ${id}`
			await tx`rollback to rollback_test`
		})
		const report = await status()
		assert.equal(report.scheduled, false)
		const entries = report.recent.filter(event => event.resource?.includes(id) || event.resource === credential.accessKeyId)
		assert.deepEqual(entries.map(({ action, actorId }) => [action, actorId]), [
			['object:create', member.id], ['key:issue', member.id], ['member:set', owner.id], ['bucket:create', owner.id],
		])
		assert.doesNotMatch(JSON.stringify(report), /private-name|private-label|test-secret|X-Amz-|upstream-/)
		assert.ok(!JSON.stringify(report).includes(credential.secretAccessKey))
	})
	await t.test('report drift without rewriting usage, deleting objects or leaking provider errors', async () => {
		assert.equal((await reconcile()).issues, 0)
		await sql`update bucket set "usedBytes" = 0 where id = ${id}`
		const drift = await reconcile()
		assert.equal(drift.issues, 1)
		assert.ok(drift.detail.includes(id))
		await sql`update bucket set "usedBytes" = ${value.length} where id = ${id}`
		parent.fail('HEAD')
		assert.equal((await reconcile()).issues, 1)
		const report = await status()
		assert.equal(report.recent[0].outcome, 'warning')
		assert.doesNotMatch(JSON.stringify(report), /private-provider-detail/)
		assert.deepEqual(parent.objects.get(live), value)
		const marker = `${parent.prefix}.tessera`
		const saved = parent.objects.get(marker)
		parent.objects.delete(marker)
		await api(operator, 'POST', `${storage}/cleanup`, {}, 503)
		assert.equal((await status()).recent[0].outcome, 'failed')
		parent.objects.set(marker, saved)
	})
	await t.test('portable dump is locked until bytes, keys and accounting pass and old access is revoked', {
		skip: process.env.TESSERA_TEST_RECOVERY !== '1' && 'Set TESSERA_TEST_RECOVERY=1 with pg_dump, pg_restore and CREATEDB',
	}, async t => {
		const parts = [Buffer.alloc(6 * 1024 * 1024, 1), Buffer.from('last')]
		const { id: upload } = await api(owner, 'POST', `${base}/uploads`, { key: 'multipart' })
		const manifest = []
		for (const [index, bytes] of parts.entries()) {
			const partNumber = index + 1
			const { etag } = await api(owner, 'PUT', `${base}/uploads/${upload}/parts?partNumber=${partNumber}`, bytes)
			manifest.push({ partNumber, etag })
		}
		await api(owner, 'POST', `${base}/uploads/${upload}/complete`, { parts: manifest })
		await api(owner, 'POST', `${base}/uploads`, { key: 'pending' })
		const db = new URL(process.env.TESSERA_TEST_DATABASE_URL)
		const clone = `restore_${randomBytes(10).toString('hex')}`
		const dir = await mkdtemp(join(tmpdir(), 'tessera-restore-'))
		const dump = join(dir, 'snapshot')
		const env = { PATH: process.env.PATH, PGHOST: db.hostname, PGPORT: db.port, PGUSER: decodeURIComponent(db.username), PGPASSWORD: decodeURIComponent(db.password) }
		t.after(() => rm(dir, { recursive: true, force: true }))
		await exec('pg_dump', ['-Fc', '--exclude-table-data=public.storage_activation', '-f', dump, db.pathname.slice(1)], { env })
		const restored = await s3(t)
		for (const [name, bytes] of parent.objects) restored.objects.set(name, Buffer.from(bytes))
		await sql`update "user" set banned = true where id = ${member.id}`
		const event = (await status()).recent[0]
		assert.equal(event.action, 'key:revoke')
		assert.equal(event.actorId, null)
		assert.equal((await fetch(link.url)).status, 403)
		await sql`create database ${sql(clone)}`
		db.pathname = `/${clone}`
		const replica = postgres(db.href)
		t.after(async () => {
			await stop()
			await replica.end()
			await sql`drop database ${sql(clone)} with (force)`
		})
		await exec('pg_restore', ['--exit-on-error', '--no-owner', '--no-acl', '-d', clone, dump], { env })
		const target = { ...restored.env, DATABASE_URL: db.href, NUXT_S3_ENCRYPTION_KEYS: keys, NUXT_STORAGE_SCHEDULED: 'true' }
		await stop()
		await start(target, 503)
		await api(operator, 'POST', `${storage}/cleanup`, {}, 503)
		await api(owner, 'PUT', `${base}/object?key=blocked`, Buffer.from('blocked'), 503)
		assert.equal((await fetch(link.url)).status, 503)
		await stop()
		const [{ instanceId }] = await replica`select "instanceId" from storage_instance`
		const email = 'recovery@example.test', password = random()
		const recover = (args = [], extra = {}) => exec(process.execPath, ['scripts/recover.mjs', ...args], {
			env: { ...target, TESSERA_RECOVERY_EMAIL: email, TESSERA_RECOVERY_PASSWORD: password, ...extra },
		})
		const activate = ['--activate', instanceId]
		await assert.rejects(recover(activate, parent.env), /non-overlapping/)
		await assert.rejects(recover(activate, { NUXT_S3_ENCRYPTION_KEYS: `v1:${random()}` }), /encryption keys/)
		await replica`update bucket set "usedBytes" = 0 where id = ${id}`
		await assert.rejects(recover(activate), /Accounting mismatch/)
		const used = parts[0].length + parts[1].length + value.length
		await replica`update bucket set "usedBytes" = ${used} where id = ${id}`
		restored.objects.get(live)[0] ^= 1
		await assert.rejects(recover(activate), /Cannot verify revision/)
		restored.objects.set(live, value)
		assert.match((await recover()).stdout, /2 objects.*1 active key envelopes.*Still locked/s)
		assert.equal((await replica`select * from storage_activation`).length, 0)
		const { stdout } = await recover(activate)
		assert.match(stdout, /Old access revoked/)
		await assert.rejects(recover(activate), /active database/)
		const [admin] = await replica`select id from "user" where banned is not true`
		assert.ok(stdout.includes(admin.id))
		assert.equal((await replica`select * from upload`).length, 0)
		await start({ ...target, NUXT_ISOMETRY_ADMIN_USER_IDS: JSON.stringify([admin.id]) })
		await api(operator, 'GET', `${storage}/status`, undefined, 401)
		const login = await request(null, 'POST', '/api/auth/sign-in/email', { email, password })
		assert.equal(login.status, 200)
		const recovery = { headers: { cookie: login.headers.getSetCookie().map(s => s.split(';')[0]).join('; ') } }
		const health = await api(recovery, 'GET', `${storage}/status`)
		assert.equal(health.scheduled, true)
		assert.ok(health.maintenance.every(task => task.stale))
		assert.equal(health.recent[0].action, 'storage:restore')
		assert.equal((await api(recovery, 'POST', `${storage}/reconcile`, {})).issues, 0)
		assert.equal((await fetch(link.url)).status, 403)
		assert.equal((await replica`select reason from access_key where id = ${credential.accessKeyId}`)[0].reason, 'Backup restored')
		assert.equal(Number((await replica`select "usedBytes" from bucket where id = ${id}`)[0].usedBytes), used)
		assert.deepEqual(restored.objects.get(live), value)
	})
})
