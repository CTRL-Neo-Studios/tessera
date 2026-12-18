# CTRL Tessera — storage architecture and first release plan

**Status:** Phases 0–6 complete with local S3 and PostgreSQL · **Deployment:** one self-hosted Nuxt/Nitro Node application, PostgreSQL and one private S3 parent bucket

An operator connects MEGA S4 or another S3-compatible provider once. A member with an allocation creates a virtual bucket, issues a scoped key and copies working client settings. No member needs a provider account, the parent credentials or an IAM policy document.

## Architecture decisions

- **One parent per instance.** Tessera exclusively controls a dedicated prefix. No external writers, discovery of existing files, pooling or automatic movement between storage tiers. Keep the parent private.
- **PostgreSQL owns the namespace.** It maps bucket names and logical object keys to immutable physical revisions. The parent stores bytes, not user identity, access policy or the authoritative file listing.
- **One application, two entry points.** The console uses Isometry sessions and management routes. S3 clients use signed requests. Both call the same storage operations and authorization rules; the console never needs a permanent S3 key.
- **All transfers pass through Tessera.** Presigned URLs point to Tessera, not the parent. This preserves quota enforcement and revocation, but puts Tessera on the bandwidth path. Deploy near the upstream endpoint.
- **Member-owned credentials.** A key is tied to one member and one bucket. Losing membership or being suspended permanently invalidates affected keys. Reinstatement never revives them.

```mermaid
flowchart TD
    Console[Nuxt UI console] --> API[Management API · Isometry session]
    Clients[AWS SDK, CLI and presigned browser requests] --> Gateway[S3 gateway · SigV4]
    API --> Storage[Shared bucket policy, quotas and object operations]
    Gateway --> Storage
    Tasks[Nitro maintenance tasks] --> Storage
    Storage --> DB[NuxtHub Database · Drizzle]
    Storage --> Blob[NuxtHub Blob · S3 driver]
    DB --> PG[(PostgreSQL)]
    Blob --> Parent[(Private parent bucket)]
```

## Reuse before building

Check Nuxt, Nitro, NuxtHub, Isometry and the studio modules before adding a dependency or abstraction. Tessera owns virtualization and the incoming S3 protocol, not another storage client, identity system or job runner.

| Need | First choice | Boundary |
| --- | --- | --- |
| Parent storage | NuxtHub Blob S3 driver, including its `aws4fetch` dependency | No direct S3 client or parallel provider implementation. Use the filesystem driver only for explicit local development. |
| Metadata and coordination | NuxtHub Database, Drizzle migrations, PostgreSQL transactions and constraints | Keep reservations, revocations and outstanding cleanup durable. No separate Nitro database. |
| Identity and grants | Isometry sessions, optional permissions and resource policies; `nuxt-cs-utils` evaluator | Tessera supplies bucket membership and allocation data. S3 verification resolves a member without inventing a browser session. |
| Console uploads | NuxtHub `useMultipartUpload()` and Blob multipart primitives | Validate compatibility with Tessera-owned endpoints. Never let the client choose a physical path or upstream upload ID. |
| HTTP | Nitro routing, H3 request limits, Web Streams, CORS helpers and existing `nuxt-security` | Preserve the signed request and avoid middleware buffering. Keep console protections intact. |
| Maintenance | Nitro `defineTask`, `scheduledTasks` and operator-authorized `runTask` | The scheduler is experimental and process-local. Persist work in PostgreSQL, claim it safely and make retries idempotent. |
| Optional optimizations | Nitro cache for provider health or expensive summaries; NuxtHub KV only for disposable state | No caching of authorization decisions, private responses or authoritative quota counters. No Redis requirement. |

### Parent configuration and NuxtHub constraints

Supply endpoint, signing region, bucket, prefix and provider credentials through private runtime configuration. Use a separate versioned encryption key for Tessera-issued secrets. Neither the console nor the built image should contain provider secrets. The public S3 endpoint and signing region are independent of the parent's.

Two constraints in `@nuxthub/core` 0.10.16 determine the transfer path:

1. **Runtime configuration.** `setupBlob` serializes driver options into generated code. Disable that build-time initialization and construct NuxtHub Blob with its public `createBlobStorage` and S3 `createDriver` factories at runtime. Missing configuration disables parent operations, never falls back to disk and does not block sign-in.
2. **Bounded memory.** Standard `get()`, `serve()` and stream `put()` buffer whole objects. Use Blob multipart writes and the pinned Bun patch in `patches/` for `getStream` (including ranges and abort signals) and provider-side `copy`. The extension uses the driver's existing signer and path validation. Re-run both proofs when upgrading NuxtHub; retire the patch when equivalent native APIs are available.

## Storage and access rules

### Namespace and data model

Use an instance marker under the configured prefix to bind it to the database. Refuse to adopt a conflicting marker or silently initialize an unexpected nonempty prefix. Never derive physical paths from user-supplied keys.

Example: `prism-production/images/hero.webp` resolves through PostgreSQL to `tessera/objects/<bucket-id>/<revision-id>`. Renaming a bucket or logical key changes metadata, not the bytes. Keep bucket IDs immutable and names unique within the instance. Preserve object key case, Unicode and repeated slashes; folders are listing prefixes.

Evolve `server/db/schema.ts` through new explicit migrations. Reuse Isometry's `user` table. Replace the starter `file` model without discarding existing rows; require an explicit migration decision if it contains data. Introduce each set of records with the feature that needs it:

| Records | Authoritative state |
| --- | --- |
| `storage_allocation`, `bucket`, `bucket_member` | Member budget and bucket count, ownership, quota, usage, reservations and resource grants |
| `object`, `object_revision` | Unique `(bucketId, key)`, current revision, physical ID, size, ETag, checksum, content type, metadata and retirement state |
| `upload`, `upload_part` | Initiator, bucket, key, reserved bytes, expiry, upstream multipart reference, part numbers, sizes and ETags |
| `access_key` | Member, bucket, label, key ID, encrypted secret, allowed operations, optional prefix and expiry, last use and revocation reason |
| Cleanup and audit records | Retryable work, actor, action, resource, outcome and time; no secrets, authorization headers or signed URLs |

### Capacity and consistency

- An operator sets distributable capacity below physical capacity, leaving headroom for replacements, pending deletions and multipart data. Do not assume a generic S3 provider exposes remaining space.
- Member budgets must fit the instance budget. Each owned bucket consumes a bucket slot and **its full configured quota**, even when empty. A shared upload counts against the bucket owner, not the uploader. Creating a bucket requires both permission and available allocation.
- Enforce allocation, resize, transfer and upload limits transactionally. Never shrink below committed usage plus outstanding reservations. Serialize competing reservations; don't hold database locks during network transfers.
- Reserve growth before accepting bytes. For overwrites, credit the old revision at most once and recheck the current revision at commit. For multipart uploads, charge each part once, adjust replacements and release abandoned reservations. Enforce byte limits while reading, not just from declared lengths.
- Upload to a new immutable physical ID. Verify the result, recheck write authority, then atomically publish the mapping, settle usage and record cleanup for the old revision. A failed overwrite must leave the old object readable. Track unfinished writes so crashes between PostgreSQL and S3 can be reconciled.
- Delete logically before reclaiming bytes. Cleanup must not remove live, in-flight or recovery-protected revisions. Retain enough history to restore the database and referenced bytes together. Internal revisions are not a promise of S3 versioning.

### Permissions and credential lifecycle

Isometry grants instance capabilities such as bucket creation and allocation management. Operator status alone does not confer access to object contents. Start with bucket presets backed by explicit capabilities: **Viewer** lists and reads; **Contributor** also writes; **Manager** also deletes objects and manages membership; **Owner** controls quota, ownership transfer and bucket deletion. Prevent self-escalation and ownerless buckets. Require a transfer or operator recovery path before removing an owner; suspension must still take effect immediately.

A member can issue a key only within their current authority. Check the active identity, live bucket membership, key scope, expiry and requested operation on every signed request. Apply prefix restrictions to listings and both sides of a copy. Access keys do not provision buckets. Show the generated secret once, encrypt it at rest for signature verification and rotate by issuing a replacement, not by revealing the original.

**Invalid-key warnings are part of offboarding:**

- Before suspension or removal, show the affected buckets, key names and last use to authorized managers. Explain which applications may stop working and allow planned replacement first.
- Invalidate keys at the server-side identity or membership change, including direct Isometry administration calls. Enforce this atomically with the change so a rapid suspend/restore cannot revive an old key. Reject subsequent requests and presigned links; prevent pending uploads from committing under revoked authority.
- Keep a persistent warning on affected buckets showing the invalidation reason and replacement steps. A replacement belongs to its new issuer. Never show old secrets or silently reassign credentials.

## S3 compatibility target

Support path-style requests on `https://tessera.example.com/api/v1/s3/<bucket>/<key>` and optionally `https://s3.example.com/<bucket>/<key>` in the same process. Prefer the dedicated origin for untrusted content. Force safe downloads on the console origin, restrict browser CORS to approved origins and never accept console cookies as S3 authentication.

- **Clients:** AWS SDK for JavaScript v3, AWS CLI v2 and browser presigned GET/PUT. Test current defaults, not only compatibility flags.
- **Protocol:** SigV4 header and query authentication, expiry, payload integrity, checksum trailers, S3 XML errors and request IDs. Verify the original signed host, path including any mount prefix, query and headers before internal mapping. Do not normalize keys or redirect signed requests between hosts.
- **Operations:** scoped `ListBuckets`, `HeadBucket`, `ListObjectsV2` with prefix/delimiter/pagination, `HeadObject`, `GetObject` with ranges, `PutObject`, `CopyObject`, single/batch delete and multipart initiation, part upload, listing, completion and abort.
- **Outside the first release:** AWS IAM documents, virtual-hosted bucket addressing, public buckets, S3 versioning and lifecycle APIs, multi-parent pooling and a separate gateway service. Return explicit S3 errors for unsupported operations.

## Implementation order and acceptance criteria

### 0. Identity — complete

- [x] Integrate Isometry, verified email/password, passkeys, session revocation, operator administration and closed-by-default registration.

### 1. Prove the storage and HTTP paths — complete

- [x] Configure NuxtHub Blob at runtime. Operator-only `GET /api/v1/storage/health` checks listing; same-origin JSON `POST` tests write, read and cleanup. The same production build ran with no parent, two different prefixes and invalid credentials. Neither operation adopts a namespace or creates its instance marker.
- [x] Verify multipart initiation, resume, abort, full download, byte ranges across parts, server-side copy and interrupted reads against a disposable rclone 1.76.1 S3 parent with SigV4 authentication.
- [x] Verify signed requests through Caddy to both endpoint shapes using the Nuxt security middleware and a test-only Nitro handler. No diagnostic routes or test credentials ship in the console.

**Transfer measurements.** `node --expose-gc scripts/transfer.mjs` on Node 24.21.0, one local transfer at a time, 5 MiB parts. Peak growth over the pre-read baseline, sampled per chunk with explicit GC every 4 MiB. The buffer assertion is below 32 MiB for both array buffers and external memory. These are controlled measurements, not a production RSS limit.

| Object (MiB) | Full read peak array buffers (MiB) | Full read peak RSS (MiB) | Cancelled read peak array buffers (MiB) |
| ---: | ---: | ---: | ---: |
| 8 | 8.03 | 6.33 | 2.00 |
| 32 | 8.03 | 0.77 | 2.00 |
| 96 | 8.03 | 1.45 | 2.00 |

Reads cancelled just past 1 MiB stopped with `AbortError`. Full reads and the 96 MiB copy matched SHA-256. The test did not measure concurrent transfers, MEGA S4 throttling or provider-specific copy limits. Check those on a disposable target before production use. A large object beyond single-copy limits will need a multipart copy strategy.

**HTTP findings.** Preserve `Host`, raw path, mount prefix, query and body through the proxy. Do not strip `/api/v1/s3` or redirect between endpoints. Nitro's parsed `event.url` changed `%2B` to `+`. The original Node `req.url` at ingress matched `event.req.runtime.node.req.url` in the handler; use that raw target for signature verification before decoding keys. No separate gateway process was needed for these inputs.

The TLS fixture uses `scripts/proxy/Caddyfile` on loopback port 19443, with no rewrite. It exempts only the fixture's S3 paths from the generic body size cap; an ordinary route still returns 413 at 2,000,001 bytes. In production, replace that cap **only** for the authenticated data path with streaming limits and quota reservations. Do not exempt an entire console host. The test captures 9 MiB bodies to compare bytes; this is not the production transfer handler.

Six signed PUT requests passed: AWS SDK v3 fixed-length and streaming, and AWS CLI v2 streaming, on both the mounted path and root origin. Coverage includes Unicode, spaces, repeated slashes, literal percent sequences, encoded queries, `aws-chunked` and CRC32/CRC64NVME trailers. Presigned URLs and full gateway verification remain Phase 4.

Reproduce from Tessera with Caddy 2 (tested 2.11.9), AWS CLI v2 (tested 2.44.2) and OpenSSL 1.1.1+ on `PATH`. The SDK is a test client only:

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" @aws-sdk/client-s3@3.1192.0 @aws-sdk/checksums@3.1002.11
node_modules/.bin/nuxt build scripts/proxy
NODE_PATH="$tools/node_modules" node scripts/proxy/probe.mjs
```

**Exit:** One unchanged build connects using runtime secrets. Record the working NuxtHub transfer path, memory bounds, proxy settings and any unresolved provider differences before committing to the gateway design.

### 2. Provision virtual buckets — complete

- [x] Implement allocations, ownership, memberships and bucket creation, listing, resizing, renaming, transfer and empty-bucket deletion through the console and management API.
- [x] Prove simultaneous creates cannot over-allocate, shared access cannot cross bucket boundaries and suspended owners cannot block recovery.

**Provisioning boundary.** Capacity starts at zero. Operators set the ceiling and can assign budgets to themselves and others. Delegated holders of `allocations.manage` can assign budgets only to others. Operators have `buckets.create` implicitly. All creators need a free bucket slot and sufficient unallocated budget. Normal transfers use the recipient’s existing allocation. Operator recovery moves a suspended owner’s bucket quota and one slot with the bucket, so a full instance does not deadlock recovery. The operator cannot take the bucket themselves.

Use a fresh disposable PostgreSQL database, apply migrations, build, then run `TESSERA_TEST_DATABASE_URL="$DATABASE_URL" node --test test/buckets.test.mjs`. The test uses real signed-in sessions and refuses a database with existing users. Provisioning does not touch the parent. Bind and verify its instance marker before enabling object writes in Phase 3.

### 3. Store objects safely — complete

- [x] Implement shared reads, writes, listings, copies, deletes, multipart reservations and durable cleanup with NuxtHub primitives.
- [x] Test racing overwrites, duplicate parts, disconnects, quota exhaustion, provider failures and a restart between upload and commit. Verify old data survives and space is reclaimed exactly once.

The [session API](../README.md#object-api) uses one writer per key. Independent multipart parts can transfer in parallel. An operator binds the parent explicitly and runs the `storage:cleanup` Nitro task. Retired revisions have a seven-day recovery window.

### 4. Issue keys and serve S3 clients — complete

- [x] Deliver one-time credential display, copyable SDK/CLI settings, scoped keys, rotation, invalid-key warnings and both S3 endpoint forms.
- [x] Run the compatibility target end to end. Test tampered and expired requests, cross-bucket access, direct administrative suspension, reinstatement, revoked presigned URLs and replacement keys.

See [Connect S3 clients](../README.md#connect-s3-clients) for configuration and limits. To exercise both TLS endpoints with a fresh migrated test database, build Tessera and run with AWS CLI v2 and OpenSSL on `PATH`:

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" @aws-sdk/client-s3@3.1192.0 @aws-sdk/s3-request-presigner@3.1192.0
TESSERA_TEST_GATEWAY=1 TESSERA_TEST_DATABASE_URL="$DATABASE_URL" NODE_PATH="$tools/node_modules" node --test test/gateway.test.mjs
```

### 5. Build the file browser — complete

- [x] Add prefix navigation, search within the supported listing model, upload progress, cancellation, downloads, safe previews, sharing and key management. Follow the CTRL Neo visual identity and existing Nuxt UI conventions.
- [x] Exercise keyboard and emulated touch, narrow screens, both themes, interrupted uploads and permission changes during a session. Show completion only after publication succeeds.

See [Browse files](../README.md#browse-files) for prefix search, supported previews and the distinction between bucket membership and expiring downloads.

### 6. Prove production recovery — complete locally

- [x] Schedule cleanup and reconciliation, expose actionable health and audit information, and document private configuration, reverse proxy behavior, key rotation and backup retention.
- [x] Restore PostgreSQL, encryption keys and corresponding immutable bytes into an isolated instance. Verify object contents, usage and revocations before enabling writes or cleanup. Do not allow a database rollback to silently restore revoked access.

Use the [offline recovery procedure](../README.md#backups-and-recovery). Portable backups exclude activation. The clone must pass full byte verification and quarantine restored identities before serving. In-place database rewinds are unsupported. Repeat the drill on the deployment's actual provider and backup infrastructure before enabling scheduled cleanup.

**Release gate:** A member provisions an isolated bucket and uses it from the target clients without seeing provider credentials. Offboarding reliably invalidates their keys and warns managers. Failed writes, restarts and tested recovery preserve committed files and quota accounting.

## References

- [MEGA S4 regional endpoints](https://help.mega.io/megas4/setup-guides/mega-s4-endpoint-urls) and [multipart guidance](https://help.mega.io/megas4/setup-guides/rclone-setup-guide-for-mega-s4)
- [AWS SigV4 canonical requests](https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sig-v4-header-based-auth.html), [presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) and [SDK checksum defaults](https://docs.aws.amazon.com/sdkref/latest/guide/feature-dataintegrity.html)
