# CTRL Tessera

Tessera uses Isometry for verified email/password accounts, database sessions and instance operators. Passkeys extend the same Better Auth account. Operators can test a private S3 parent and distribute storage. Members can provision and share virtual buckets. Object transfers and the public S3 gateway are not available yet.

## Run locally

Use Node 22.18+ or 24, Bun 1.4.5 and a new PostgreSQL database. Until the modules are published, check out `CTRL-Neo-Studios/client-server-utils` and `CTRL-Neo-Studios/isometry-nuxt-auth` beside `tessera`. Build them first:

```sh
(cd ../client-server-utils && bun install && bun run dev:prepare && bun run prepack)
(cd ../isometry-nuxt-auth && bun install && bun run dev:prepare && bun run prepack)
cp .env.example .env
```

Set `DATABASE_URL`, a persistent `NUXT_APP_SECRET` (`openssl rand -hex 32`), and `NUXT_PUBLIC_SITE_URL` to the exact browser origin. Use `http://localhost:3000` locally and HTTPS on a stable hostname in production. Passkeys are bound to that hostname.

```sh
bun install
bunx nuxt-db migrate
bun run dev
```

This is a new database baseline, **not an upgrade** for the Logto template. Never apply it to a populated template database. Migrations are explicit; neither dev nor build applies them.

Upgrading from the Isometry baseline? Back up PostgreSQL and run `bunx nuxt-db migrate` before starting the new build. `0001_buckets` replaces the unused starter `file` table only if it is empty. If it contains rows, the migration stops before making changes. Preserve the rows and referenced blobs and decide how to migrate them first.

## Connect parent storage

Set the private `NUXT_STORAGE_*` variables from `.env.example` when starting the server. Use a private S3 bucket and a dedicated prefix ending in `/` (for example `studio/tessera/`). Prefix segments use letters, digits, `_`, `-` and interior dots. Use an HTTPS origin without a bucket or path; HTTP is allowed only on loopback. The NuxtHub S3 driver uses path-style addressing with a custom endpoint. The same image can be restarted with different settings. Do not provide provider secrets during the build.

On **Account → Parent storage**, operators see a read-only prefix check. **Test connection** writes a random value under `<prefix>probes/`, reads it back and deletes it, even after a failed read. The check never initializes a namespace or imports files. Grant `s3:ListBucket` on the bucket restricted to the configured prefix and `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on the probe keys. A cleanup warning identifies the exact key to inspect. On versioned parents, deletion may retain old versions.

For transfer verification use a disposable test parent, not a production bucket. Export the same six settings, grant read/write/delete under the test prefix plus `s3:AbortMultipartUpload`, and run `node --expose-gc scripts/transfer.mjs` with Node 24. The test uploads 8, 32 and 96 MiB objects, copies the largest, checks ranges and cancellation, and removes its own keys. See [the storage plan](plans/tessera-storage.md) for scope and limits.

## Onboard members

1. Set `NUXT_ISOMETRY_SMTP_URL` and `NUXT_ISOMETRY_MAIL_FROM`. Use `smtp://127.0.0.1:1025` with Mailpit locally, or a TLS relay such as `smtps://user:password@mail.example.com:465`. URL-encode credentials.
2. Registration is closed by default. Restrict access to the onboarding group before setting `NUXT_ISOMETRY_ALLOW_SIGN_UP=true` and restarting. **Anyone who can reach the instance can register while open.**
3. Create an account at `/signin`, follow the verification email, then sign in. Add a named passkey from Account. A device PIN or biometric check is required. Keep password access for recovery.
4. Copy the local account ID from Account. Set `NUXT_ISOMETRY_ADMIN_USER_IDS='["the-local-id"]'` in the server environment. No account becomes an operator automatically. Set `NUXT_ISOMETRY_ALLOW_SIGN_UP=false` and restart. Keep SMTP configured for verification resends and password recovery.
5. Operators can list, suspend and restore members. Suspension revokes sessions; operators cannot be suspended. Operator status is not a storage grant.

## Provision storage

1. From **Account → Allocations**, an operator sets distributable capacity. It starts at zero. Leave headroom below the physical limit for replacements, pending deletions and multipart uploads. This is a manual ceiling, not a reading from the provider.
2. Assign a member a byte budget and a bucket limit. Grant **Create buckets** separately. Operators cannot grant themselves permissions or change their own allocation. For a single operator, provision a separate everyday account. Delegating `allocations.manage` lets someone view the member directory and adjust other members’ budgets, not grant permissions or recover buckets.
3. On **Buckets**, create a bucket with a unique S3 name. Its entire quota and one slot count against the owner, even when empty. Reducing a quota cannot displace stored or reserved bytes. Renaming changes the client-facing name, not the bucket ID. Only empty buckets can be deleted.
4. Share by verified account email. Viewers have read access, contributors add write access and managers can also delete objects and manage membership. Only owners can rename, resize, transfer or delete a bucket. Sharing never consumes the recipient’s allocation.
5. A transfer needs an active recipient with creation permission and enough free allocation. The former owner loses access. For a suspended owner, an operator can recover the bucket to another eligible account, moving its full quota and one slot from the suspended owner's allocation, even when all capacity is assigned. Restoring the account does not undo recovery.

Provisioning changes PostgreSQL metadata only. It does not create provider buckets, import files or claim a parent prefix.

### Management API

Use a signed-in session and send `Origin` matching `NUXT_PUBLIC_SITE_URL` and `Content-Type: application/json` for mutations. Sizes are integer bytes. Bucket routes use the immutable ID returned at creation.

| Route | Methods and JSON fields |
| --- | --- |
| `/api/v1/storage/capacity` | `PUT` `{ capacityBytes }` |
| `/api/v1/storage/allocations` | `GET` instance and member budgets; `PUT` `{ userId, budgetBytes, bucketLimit }` |
| `/api/isometry/user-permissions` | `POST` or `DELETE` `{ userId, permission }`, with `buckets.create` or `allocations.manage` |
| `/api/v1/buckets` | `GET` own and shared buckets; `POST` `{ name, quotaBytes }` |
| `/api/v1/buckets/:id` | `PATCH` `{ name?, quotaBytes? }`; `DELETE` `{}` |
| `/api/v1/buckets/:id/members` | `GET` shared access; `PUT` `{ email, role }` with `viewer`, `contributor` or `manager`; `DELETE` `{ userId }` |
| `/api/v1/buckets/:id/transfer` or `/recover` | `POST` `{ email }` |

## Deployment

For production, run `bun run build` without secrets. Supply `DATABASE_URL` when migrating and when starting `node .output/server/index.mjs`. Do not rely on `.env` being loaded by the built server. Preserve the public origin through the reverse proxy and never cache authenticated pages or `/api/auth/**`.

Rate limits share a bucket per endpoint unless a client IP is available. Only set `NUXT_ISOMETRY_TRUSTED_IP_HEADER` if the server is reachable exclusively through a trusted proxy that overwrites that header with the client IP.
