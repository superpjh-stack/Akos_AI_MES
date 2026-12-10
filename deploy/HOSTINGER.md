# AKOS Hostinger deployment

- VPS: `srv1934103.hstgr.cloud` (Hostinger ID `1934103`).
- Compose project: `akos-ai-mes`; directory: `/docker/akos-ai-mes`.
- Application release: `77af10e` on `codex/akos-branding-workspace`.
- Live HTTPS URL: `https://akos.187.52.127.215.sslip.io`.
- Gateway: existing `rodem-mes-caddy-1`, using `rodem-mes_mesnet`.
- Database volume: external `akos_ai_mes_dbdata`.
- Documents and models: `/docker/akos-ai-mes/data`.
- Database password: server-only `.env`, mode 0600. Never commit it.

The application and database publish no host ports. The HTTPS gateway routes
to `akos-ai-mes-web:8511`. Port 8511 on the host belongs to a different app.
The database is attached only to the AKOS project network. Only the web service
joins the gateway network. Certificate issuance uses TLS-ALPN on port 443,
because another gateway owns port 80.

## Operation

```sh
cd /docker/akos-ai-mes
docker compose ps
docker compose logs --tail 100 web worker
docker compose exec -T web curl -fsS http://127.0.0.1:8511/api/status
```

Build a new image from a committed release, then change `AKOS_IMAGE_TAG` in
the server `.env` and run `docker compose up -d`. Back up the database and
document/model directories before applying migrations. Existing image tags
and release directories are retained. Do not remove the database volume.

Initial local data migration is a separate step: restore into the empty AKOS
database with `pg_restore --no-owner --no-acl --single-transaction`, copy the
matching document/model snapshot, and compare all table counts and file
SHA-256 hashes with the backup manifest before starting web and worker.
Any model artifact paths pointing at the original Mac must be mapped to
the corresponding `/app/data/models` files in the destination database.

An empty database requires creating the first administrator locally within
the web container; the application deliberately rejects remote bootstrap.

`hostinger.Caddyfile` is a snippet for the existing gateway, not a replacement
for its configuration. Back up the existing file, append the site once,
validate with `caddy validate`, then reload without restarting other apps.

## Verified deployment — 2026-12-10

The existing local accounts, business data, documents and models were migrated
from snapshot `20261210T122828.500351Z`. The destination was empty before restore.
All 50 table row counts (30,082 rows) and 297 backup file hashes matched before
startup. Two trained-model artifact paths were relocated to `/app/data/models`.
The migration snapshot and verification report remain in the server's private
`backups` directory. The local development server was restarted after capture;
later local changes are not synchronized with the VPS automatically.

Validation passed:

- Public HTTPS certificate, AKOS page title, JS/CSS and three deep links.
- Web and database health checks; separate document worker running.
- Existing-account bootstrap closed (`setup_required: false`).
- Authenticated account, health, overview, project and user API reads: HTTP 200.
- Unauthenticated project API read: HTTP 401.
- All 261 document versions verified against their stored sizes and hashes.
- Both trained models load on Linux; semantic encoder produces 384 dimensions.

Authenticated smoke checks used a temporary session for an existing administrator;
the session was removed afterward. Existing account passwords were preserved;
no password reset or new administrator was created.

## Menu relationship update — 2026-12-11 (KST)

Application image `akos-ai-mes:77af10e` is running. Only web and worker were
recreated; existing database, documents, models, accounts and gateway routing
were retained. A PostgreSQL backup and prior server environment were saved in
`/docker/akos-ai-mes/backups/before-menu-links-20261210T160912Z` before switching.
The prior application image `ac45f89` remains available for rollback.

All 45 menu routes return HTTP 200 over HTTPS. Deployed JS/CSS hashes match the
locally verified production build. Authenticated account/health/overview/project/
user API reads returned 200, an unauthenticated project read returned 401, and
one scoped order had identical business data in the order and risk endpoints.
Temporary smoke-test authentication was removed after verification.
