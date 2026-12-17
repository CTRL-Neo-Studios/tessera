# CTRL Tessera

Tessera uses Isometry for verified email/password accounts, database sessions and instance operators. Passkeys extend the same Better Auth account. The storage API is not implemented yet.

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

## Onboard members

1. Set `NUXT_ISOMETRY_SMTP_URL` and `NUXT_ISOMETRY_MAIL_FROM`. Use `smtp://127.0.0.1:1025` with Mailpit locally, or a TLS relay such as `smtps://user:password@mail.example.com:465`. URL-encode credentials.
2. Registration is closed by default. Restrict access to the onboarding group before setting `NUXT_ISOMETRY_ALLOW_SIGN_UP=true` and restarting. **Anyone who can reach the instance can register while open.**
3. Create an account at `/signin`, follow the verification email, then sign in. Add a named passkey from Account. A device PIN or biometric check is required. Keep password access for recovery.
4. Copy the local account ID from Account. Set `NUXT_ISOMETRY_ADMIN_USER_IDS='["the-local-id"]'` in the server environment. No account becomes an operator automatically. Set `NUXT_ISOMETRY_ALLOW_SIGN_UP=false` and restart. Keep SMTP configured for verification resends and password recovery.
5. Operators can list, suspend and restore members. Suspension revokes sessions; operators cannot be suspended. Operator status is not a storage grant.

For production, run `bun run build`, apply the migration separately and supply the environment to `node .output/server/index.mjs`. Do not rely on `.env` being loaded by the built server. Preserve the public origin through the reverse proxy and never cache authenticated pages or `/api/auth/**`.

Rate limits share a bucket per endpoint unless a client IP is available. Only set `NUXT_ISOMETRY_TRUSTED_IP_HEADER` if the server is reachable exclusively through a trusted proxy that overwrites that header with the client IP.
