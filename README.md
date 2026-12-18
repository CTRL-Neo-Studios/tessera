# CTRL Tessera

Tessera uses Isometry for verified email/password accounts, database sessions and instance operators. Passkeys extend the same Better Auth account. Operators connect a private S3 parent and distribute storage. Members provision and share virtual buckets and transfer objects via the file browser, session API or scoped S3 credentials.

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

On **Settings → Parent storage**, operators see a read-only prefix check. **Test connection** writes a random value under `<prefix>probes/`, reads it back and deletes it, even after a failed read. The check never initializes a namespace or imports files. Grant `s3:ListBucket` on the bucket restricted to the configured prefix and `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on the probe keys. A cleanup warning identifies the exact key to inspect. On versioned parents, deletion may retain old versions.

Before transferring objects, choose **Bind or verify**. Only bind a dedicated empty prefix with no external writers. Tessera writes `<prefix>.tessera` with a conditional PUT and records the location in PostgreSQL. Preserve this marker with the database. Changing the endpoint, region, bucket or prefix, or losing the marker, blocks transfers. Credentials can rotate. Grant list, read, write and delete under the prefix, `s3:AbortMultipartUpload` and `s3:ListBucketMultipartUploads` for interrupted uploads.

**Run cleanup** releases expired writes and retries abandoned uploads and retired objects in batches of up to 100 each. Failed jobs become eligible again after ten minutes. Replacements and deletes release logical space immediately; old bytes remain protected for seven days. This is not a backup. [Verify recovery](#backups-and-recovery) before enabling scheduled deletion.

For transfer verification use a disposable test parent, not a production bucket. Export the same six settings, grant read/write/delete under the test prefix plus `s3:AbortMultipartUpload`, and run `node --expose-gc scripts/transfer.mjs` with Node 24. The test uploads 8, 32 and 96 MiB objects, copies the largest, checks ranges and cancellation, and removes its own keys. See [the storage plan](plans/tessera-storage.md) for scope and limits.

## Onboard members

1. Set `NUXT_ISOMETRY_SMTP_HOST` to the relay hostname, `NUXT_ISOMETRY_SMTP_PORT` to its port and `NUXT_ISOMETRY_MAIL_FROM` to the verified sender. Set `NUXT_ISOMETRY_SMTP_SECURE=false` for STARTTLS (587) or `true` for implicit TLS (465). Supply `NUXT_ISOMETRY_SMTP_USER` and `NUXT_ISOMETRY_SMTP_PASSWORD` without URL encoding. For local Mailpit use `127.0.0.1`, port `1025`, `false` and leave both credentials blank.
2. Registration is closed by default. Restrict access to the onboarding group before setting `NUXT_ISOMETRY_ALLOW_SIGN_UP=true` and restarting. **Anyone who can reach the instance can register while open.**
3. Create an account at `/signin`, follow the verification email, then sign in. Add a named passkey from Account. A device PIN or biometric check is required. Keep password access for recovery.
4. Copy the local account ID from Account. Set `NUXT_ISOMETRY_ADMIN_USER_IDS='["the-local-id"]'` in the server environment. No account becomes an operator automatically. Set `NUXT_ISOMETRY_ALLOW_SIGN_UP=false` and restart. Keep SMTP configured for verification resends and password recovery.
5. Operators can list, suspend and restore accounts on **Settings → Users**. Suspension revokes sessions; operators cannot be suspended. Operator status allows bucket creation but does not assign storage or give access to other members’ buckets.

Sign-in opens **Buckets**. Use the sidebar or **Quick search** to switch buckets. **Account** is at the bottom of the sidebar. On narrow screens, use the menu button to open the sidebar. Closing file details returns to the same listing and search.

## Provision storage

1. From **Settings → Allocations**, an operator sets distributable capacity. It starts at zero. Leave headroom below the physical limit for replacements, pending deletions and multipart uploads. This is a manual ceiling, not a reading from the provider.
2. Use the menu on a member’s row to edit their allocation. Set a storage budget and a bucket limit of at least one. Operators already have permission to create buckets. For other members, grant **Create buckets** separately under **Settings → Users**. Delegating `allocations.manage` lets someone view the member directory and adjust other members’ budgets, not their own, grant permissions or recover buckets.
3. On **Buckets**, create a bucket with a unique S3 name. Its entire quota and one slot count against the owner, even when empty. Reducing a quota cannot displace stored or reserved bytes. Renaming changes the client-facing name, not the bucket ID. Only empty buckets can be deleted.
4. Share by verified account email. Viewers have read access, contributors add write access and managers can also delete objects and manage membership. Only owners can rename, resize, transfer or delete a bucket. Sharing never consumes the recipient’s allocation.
5. A transfer needs an active recipient with creation permission and enough free allocation. The former owner loses access. For a suspended owner, an operator can recover the bucket to another eligible account, moving its full quota and one slot from the suspended owner's allocation, even when all capacity is assigned. Restoring the account does not undo recovery.

Provisioning changes PostgreSQL metadata only. It does not create provider buckets, import files or claim a parent prefix.

## Browse files

Open **Buckets → Files**. Folders are slash-delimited prefixes, not separate resources. Search matches the start of the key relative to the current folder, including deeper folders. It is case-sensitive. Use **Next page** for more entries, or your browser’s Back button to return. Select a file for details, download or deletion. The console previews up to 32 KB of UTF-8 plain text and a still frame of small JPEG, PNG, GIF and WebP images. Other types download as attachments.

- **Upload** uses your session, not an S3 credential. Edit the key to include a new folder, e.g. `design/cover.png`. An existing key requires explicit replacement. Keep the page open until publication finishes. If disconnected, refresh to check the result before retrying. An abandoned write can hold the name and space until cleanup.
- Use checkboxes or Ctrl/Cmd-click to select files and folders together. Shift-click selects a range. The header checkbox selects the current page only. Use the selection toolbar or right-click the selection to copy paths, download a ZIP or delete. Changing folder, search, page or tab clears the selection.
- Folder actions include all descendants. ZIP downloads preserve bucket-relative paths, escaping unsafe path components, and support up to 10,000 files. Only owners and managers can delete. If a selected file changed or an upload is in progress in the selection, nothing is deleted.
- **Sharing** grants a member access to the entire bucket. Type two or more characters for email suggestions. Operators and allocation managers can search the member directory. Other owners and managers see members of buckets they manage; you can still enter a full verified email. Use **Access keys** to manage client credentials.
- **Share link** creates a download link using one of your active read keys. Anyone holding it can download the selected content for up to 15 minutes, or until the key expires or is revoked. It will not serve different bytes if the file is replaced. Keep the URL private. Browser URLs cannot preserve `.` or `..` path segments; use a signed-in download for those keys.

## Connect S3 clients

1. Generate a **separate** encryption key with `openssl rand -hex 32`. Set `NUXT_S3_ENCRYPTION_KEYS=v1:<the 64 hex digits>` at server startup. Protect and back up this setting separately from PostgreSQL. To rotate, prepend a new version and retain the previous entries, e.g. `v2:<new>,v1:<old>`. Removing an entry disables verification of all credentials encrypted with it. Rotate those credentials first.
2. Use `https://your-console.example/api/v1/s3` or set `NUXT_S3_ORIGIN=https://s3.example.com` for a separate hostname serving S3 at `/` in the same process. The mounted endpoint stays available on the console. Terminate TLS at a trusted proxy; preserve **Host including port, request path, query, signed headers and body**. Do not rewrite, redirect, normalize repeated slashes, decompress or buffer uploads. Disable access logging of signed URLs and authorization headers. Apply connection, timeout and rate limits at the proxy. Keep the Node listener private.
3. Open **Buckets → Access keys → Create key**. Select only the required operations and optionally a literal prefix and expiry. A prefix of `images/` does not grant access to `images-private/`; supply `Prefix: 'images/'` when listing. Save the secret immediately. There is no recovery or redisplay. Never supply parent credentials to members.
4. Copy the SDK or CLI settings from that panel. Use path-style addressing, SigV4 and `NUXT_S3_REGION` (default `us-east-1`, independent of the parent). For example, after configuring the profile, run `aws --profile tessera s3api list-objects-v2 --bucket my-bucket --prefix images/`. Keys are bound to one member and bucket. A rename changes the name to use in client settings.
5. For browsers, generate short-lived presigned GET/PUT URLs on a trusted server. Only list trusted, exact browser origins in `NUXT_S3_CORS_ORIGINS` (comma-separated); use `credentials: 'omit'`. Send the signed headers and exact bytes, including any checksum bound by the presigner. URLs are bearer credentials until expiry or revocation. Object responses download as attachments.

**Rotation and offboarding:** Rotate replaces the key immediately. For a rolling change, issue another key first, switch clients, then revoke the old key. Before removing or suspending a member, review the named keys and last use. Suspension, membership loss, transfer away or losing a required permission permanently invalidates affected keys and signed links. Restoration does not reactivate them. A remaining member should create replacements and update applications. Unfinished multipart uploads cannot move to replacement credentials; run cleanup after expiry.

Supported: scoped ListBuckets, HeadBucket, ListObjectsV2, HeadObject, single-range GetObject, PutObject, same-bucket CopyObject, DeleteObject(s), CreateMultipartUpload, UploadPart, ListParts, CompleteMultipartUpload and AbortMultipartUpload. Use the same key and object path throughout a multipart upload. The same quotas, 16 MiB part cap, parent copy limits and deadlines as the session API apply. Supply a content length or `aws-chunked` decoded length. No bucket provisioning through S3, virtual-host addressing, IAM, ACLs, versioning or public access.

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
| `/api/v1/buckets/:id/keys` | `GET` settings and visible keys; `POST` `{ label, operations, prefix?, expiresAt?, replaceId? }` returns the secret once; `DELETE` `{ accessKeyId }` |
| `/api/v1/users/:id/keys` | `GET` operator review before suspension |
| `/api/v1/users/recipients` | `POST` `{ prefix, bucketId? }` returns up to eight visible, active and verified email addresses |

### Object API

Routes below are relative to `/api/v1/buckets/:id`. Use the same session and origin. Encode query parameters with `URLSearchParams`; keys are literal UTF-8 strings of 1–1,024 bytes excluding NUL.

- `GET /objects` accepts `prefix`, `delimiter=/`, `limit` (1–1,000) and `after`. Pass `next` as `after` for another page. `GET /object?key=…` downloads an attachment with optional single `Range`.
- `PUT /object?key=…` sends raw `application/octet-stream` with `Content-Length`, or `X-Tessera-Size` on chunked transfers. Optional `X-Tessera-Content-Type` sets the stored type. Requests have a ten-minute body deadline. A single PUT uses up to 10,000 parts of 8 MiB; use explicit multipart for resumable transfers.
- `POST /copy` takes `{ sourceBucketId, sourceKey, key }` and uses the provider’s single-copy operation. Provider size limits apply. `DELETE /object` takes `{ key }` with a JSON content length.
- `DELETE /folder` takes `{ prefix }` ending in `/`. `DELETE /selection` takes `{ files: [{ key, etag }], folders: [prefix] }` with 1–50 entries total. `POST /archive` accepts the same selection serialized as JSON in the `selection` field of an `application/x-www-form-urlencoded` form and returns a ZIP attachment.
- `POST /uploads` takes `{ key, contentType?, metadata? }` and returns a local `id`. Under `/uploads/:uploadId`, `PUT /parts?partNumber=1` accepts the same binary format, up to 16 MiB per part. Number parts 1–10,000. Resending a number replaces that part. `GET /parts` lists acknowledged parts. `POST /complete` takes `{ parts: [{ partNumber, etag }] }` in ascending order, all parts included, minimum 5 MiB except the last. `DELETE /uploads/:uploadId` takes `{}` to abort.
- Use `If-None-Match: *` on `PUT /object` or `POST /uploads` for create-only writes. Use `If-Match` with the listed ETag on `DELETE /object` for conditional deletion. Failed conditions return 412.
- `POST /share` takes `{ key, checksum, accessKeyId }` using the listed checksum and your own read key. Returns `{ url, expiresAt }`. Treat the signed URL as a secret.
- A pending write holds its key. Competing writes or deletes return 409. Interrupted single writes expire after 15 minutes, idle multipart uploads after 24 hours. Resume with the same account. Checksums are hex SHA-256 for single writes, or SHA-256 of concatenated binary part digests followed by `-<part count>` for explicit multipart.

Operators can `POST {}` to `/api/v1/storage/bind`, `/api/v1/storage/cleanup` or `/api/v1/storage/reconcile`, and `GET /api/v1/storage/status`. For integration tests use a disposable, migrated, unbound PostgreSQL database with no accounts. After building, run `TESSERA_TEST_DATABASE_URL="$DATABASE_URL" node --test --test-concurrency=1 test/*.test.mjs`.

## Deployment

For production, run `bun run build` without secrets. Supply `DATABASE_URL` when migrating and when starting `node .output/server/index.mjs`. Tessera uses prepared statements, so each query costs one database round trip instead of two. Behind a transaction-mode pooler without prepared statement support, build with `TESSERA_DATABASE_PREPARE=false`. Keep the database close to the server: every request waits on a few sequential round trips. Do not rely on `.env` being loaded by the built server. Preserve the public origin through the reverse proxy and never cache authenticated pages or `/api/auth/**`.

Rate limits share a bucket per endpoint unless a client IP is available. Only set `NUXT_ISOMETRY_TRUSTED_IP_HEADER` if the server is reachable exclusively through a trusted proxy that overwrites that header with the client IP.

Keep database credentials, SMTP, parent settings, `NUXT_APP_SECRET` and `NUXT_S3_ENCRYPTION_KEYS` in a private runtime secret store, not in client configuration or images. Rotate the upstream credentials against the **same** location, verify the marker and probe before revoking the old pair. Rotate issued-key encryption separately as described in [Connect S3 clients](#connect-s3-clients). Keep old versions in secure backup escrow while any retained snapshot needs them.

Terminate HTTPS on the trusted proxy. Preserve `Origin` for console changes, stream uploads and range responses without rewriting the signed request, and allow time for parent verification. Apply streaming limits to the S3 paths and binary console `PUT` routes (`object`, `uploads/:uploadId/parts`), not to the whole API. Do not log cookies, authorization, request bodies or query strings. Never expose Nitro development or task endpoints.

### Maintenance

Apply `0004_recovery` with `bunx nuxt-db migrate` before starting the new image. Scheduling is **off by default**. After a restore drill, set `NUXT_STORAGE_SCHEDULED=true` and restart a continuously running Node instance. Nitro schedules cleanup every ten minutes and reconciliation at five past each hour. PostgreSQL coordinates replicas. No worker runs during downtime; check **Parent storage → Maintenance** after a restart. Manual controls work with scheduling off.

- Reconciliation checks the accounting totals and mappings, then checks size and ETag for up to 100 live revisions, continuing from the last batch. It reports drift, not full byte integrity. It never adopts unknown objects, rewrites counters or deletes discrepancies. On warnings, disable scheduling, isolate writers, check parent access and compare the reported IDs against trusted backups. Do not run cleanup to repair a mismatch.
- Monitor expired writes, retries, the last results and missing scheduled runs. The 20 most recent audit events show changes to storage, access and committed objects plus maintenance outcomes. IDs identify resources, not filenames. Direct database and identity changes can lack an actor. Keep the audit table private; export events off-host for longer-term evidence. The database log is not tamper-proof and rolls back with the database.

### Backups and recovery

Use PostgreSQL 16+ client tools matching the server, with credentials supplied privately through libpq. **Never roll back a serving database in place.** The supported restore uses a new empty database with no activation row. An arbitrary physical rewind of the same database can also rewind its activation and revocation records; no check inside that database can independently establish freshness. Keep such snapshots disconnected and export a logical backup as below.

1. Drain writes, stop all workers and pause provider lifecycle deletion. Save the database and **exclude the local activation row**:
   ```sh
   umask 077
   pg_dump -Fc --exclude-table-data=public.storage_activation -f tessera.dump
   ```
   Save the matching `.tessera` marker and immutable `objects/` tree including the original ETags with the snapshot. Keep independent encrypted, versioned copies for at least as long as the oldest database backup and test each rotation. Seven-day delayed deletion on the live parent is not sufficient. Retain the matching release and key ring separately.
2. In isolation, restore to an empty database using `pg_restore --exit-on-error --no-owner --no-acl -d "$PGDATABASE" tessera.dump`. Restore bytes to a **new non-overlapping namespace** preserving relative paths. Do not point at an alias of production. Use provider-native snapshots or an ETag-preserving copy. Do not bind an empty prefix or invent a new marker.
3. With all servers stopped, export the restored `DATABASE_URL`, six `NUXT_STORAGE_*` parent settings, `NUXT_STORAGE_SCHEDULED=false` and the backed-up `NUXT_S3_ENCRYPTION_KEYS`. Run `node scripts/recover.mjs` from the matching checkout. It checks the marker, budgets, usage, reservations, revision mappings and active key envelopes, then streams every live file to verify length, ETag and SHA-256. This incurs a full read. Older composite checksums without saved boundaries require the original part lengths if the common 5, 8 and 16 MiB layouts do not match. Recover those lengths from trusted records; never replace a failing checksum with a new one.
4. Review the reported instance ID and totals. Activation **permanently clears restored sessions, sign-in methods, verification tokens, grants, memberships and pending uploads in the clone**, revokes every restored S3 key and suspends all restored accounts. Bucket ownership and committed files remain. Supply a fresh, trusted `TESSERA_RECOVERY_EMAIL` and random `TESSERA_RECOVERY_PASSWORD` (24–128 characters) privately. Run `node scripts/recover.mjs --activate INSTANCE_ID` with the reported ID. It repeats verification, creates a new operator identity and checks revocations before unlocking in one transaction. A failed check leaves the clone locked.
5. Remove recovery secrets. Use **only** the new operator ID printed by the command in `NUXT_ISOMETRY_ADMIN_USER_IDS`, a new `NUXT_APP_SECRET`, new encryption key and closed registration. Start privately with scheduling off. Verify sign-in, audit, accounting and downloads. Check independent offboarding records before admitting anyone; use fresh verified accounts and operator bucket recovery for suspended owners. Reissue keys and links. Never bulk-restore identities. Take a new backup before reopening traffic and enabling cleanup.

Run the isolated drill with a **disposable** migrated test database, a role with `CREATEDB`, and `pg_dump`/`pg_restore` on `PATH` after building:

```sh
TESSERA_TEST_DATABASE_URL="$DATABASE_URL" TESSERA_TEST_RECOVERY=1 node --test test/recovery.test.mjs
```
