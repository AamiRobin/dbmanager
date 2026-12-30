<a id="top"></a>

<div align="center">

<img src="docs/logo.svg" alt="DB Manager logo" width="84" height="84" />

<h1>DB Manager</h1>

<p>
  <strong>The lightweight, security-hardened multi-database control panel built for <a href="https://dokploy.com">Dokploy</a>.</strong><br />
  Manage PostgreSQL, MariaDB, MySQL, MongoDB, Redis, and SQLite / libSQL from one cohesive workspace —<br />
  with one-click project provisioning, encrypted credential vaults, visual ER maps, and automated S3/R2 backups.
</p>

<p>
  <a href="https://github.com/AamiRobin/dbmanager/actions/workflows/ci.yml"><img src="https://github.com/AamiRobin/dbmanager/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4" />
  <img src="https://img.shields.io/badge/Docker-Node_22_Alpine-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker Node 22 Alpine" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL" />
  <img src="https://img.shields.io/badge/MariaDB-003545?style=flat-square&logo=mariadb&logoColor=white" alt="MariaDB" />
  <img src="https://img.shields.io/badge/MySQL-4479A1?style=flat-square&logo=mysql&logoColor=white" alt="MySQL" />
  <img src="https://img.shields.io/badge/MongoDB-47A248?style=flat-square&logo=mongodb&logoColor=white" alt="MongoDB" />
  <img src="https://img.shields.io/badge/Redis-DC382D?style=flat-square&logo=redis&logoColor=white" alt="Redis" />
  <img src="https://img.shields.io/badge/SQLite_%2F_libSQL-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite / libSQL" />
</p>

<p>
  <a href="#features"><strong>Features</strong></a> ·
  <a href="#screenshots"><strong>Screenshots</strong></a> ·
  <a href="#architecture"><strong>Architecture</strong></a> ·
  <a href="#deploying-on-dokploy"><strong>Deploy on Dokploy</strong></a> ·
  <a href="#automated-backups--cron"><strong>Backups</strong></a> ·
  <a href="#security-architecture"><strong>Security</strong></a> ·
  <a href="#credits--acknowledgments"><strong>Credits</strong></a> ·
  <a href="#license"><strong>License</strong></a>
</p>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/dashboard-light.png" />
  <img alt="DB Manager Dashboard — Live health probes and one-click project provisioning" src="docs/screenshots/dashboard-dark.png" width="100%" />
</picture>

<sub><em>Automatic light / dark preview — switches with your GitHub theme.</em></sub>

</div>

<br />

---

## Why DB Manager?

Self-hosting databases on **Dokploy** shouldn't mean juggling pgAdmin, Adminer, Compass, RedisInsight, and ad-hoc SSH tunnels just to spin up a database for a new side project. **DB Manager** replaces that sprawl with a single container running privately inside `dokploy-network` — **zero external database to boot**, **zero public database ports exposed**.

| | What You Get |
| :--- | :--- |
| **Six Engines, One UI** | Capability-driven `DatabaseAdapter` layer for **PostgreSQL**, **MariaDB**, **MySQL**, **MongoDB**, **Redis** (cursor-based `SCAN`, never `KEYS *`), and **SQLite / libSQL**. |
| **Neon-Style Project Provisioning** | Group isolated databases by **Project** & **Environment** (`production`, `staging`, `development`). Generate least-privilege users, rotate passwords, and copy `.env` / Prisma / Drizzle / CLI snippets in one click. |
| **Full Table Studio & ER Map** | Paginated TanStack Table browser, inline CRUD drawers, quick filtering, CSV/JSON import & export, visual Table/Column DDL builder, and a draggable SVG **ER Schema Map**. |
| **Multi-Tab Query Runner** | CodeMirror editor with syntax highlighting, `Cmd/Ctrl + Enter` execution, `EXPLAIN` plans, diagnostic templates, pre-flight destructive-query linter, saved snippets, and redacted history. |
| **Automated Backups & S3 / R2** | On-demand and UTC cron snapshots to your persistent `/app/data/backups` volume or any **S3-compatible / Cloudflare R2** bucket using a zero-dependency Node SigV4 client with retention pruning. |
| **Hardened by Default** | Single-admin `scrypt`/`bcrypt` auth, signed `HttpOnly` JWT sessions, AES-256-GCM secret vault, Read-Only Safe Mode, CSRF/CSP/HSTS headers, rate limiting, and an immutable audit log. |

---

## Screenshots

<div align="center">

### Table Studio & Developer Workspace

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/workspace-data.png" alt="Table Studio Data Browser" />
      <br />
      <strong>Data Browser</strong><br />
      <sub>Paginated TanStack Table with quick filter, sorting, inline edit/delete &amp; CSV/JSON import/export</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/workspace-query.png" alt="SQL Query Runner" />
      <br />
      <strong>SQL Query Runner</strong><br />
      <sub>Multi-tab CodeMirror scratchpad, <code>EXPLAIN</code>, templates, safety linter &amp; timing badges</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/workspace-schema-map.png" alt="Interactive ER Schema Map" />
      <br />
      <strong>Interactive ER Schema Map</strong><br />
      <sub>Auto-detected foreign keys with draggable table cards, pan/zoom &amp; SVG export</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/workspace-users-dark.png" alt="Database Users and Passwords" />
      <br />
      <strong>Users &amp; Passwords</strong><br />
      <sub>Live role management, safe drops, custom/generated resets &amp; Project Vault sync</sub>
    </td>
  </tr>
</table>

### Projects, Connections, Backups & Security

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/projects.png" alt="Project Detail and Credential Vault" />
      <br />
      <strong>Project Detail &amp; Vault</strong><br />
      <sub>Isolated DBs, encrypted snippets, password reset, SQL backup &amp; restore</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/servers.png" alt="Server Connections" />
      <br />
      <strong>Server Connections</strong><br />
      <sub>Internal Dokploy hostnames or URIs with live connection &amp; latency probes</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/backups.png" alt="Backups and Snapshots" />
      <br />
      <strong>Backups &amp; Snapshots</strong><br />
      <sub>Local volume &amp; S3 / Cloudflare R2 destinations, cron schedules &amp; downloads</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/audit-log.png" alt="Immutable Audit Log" />
      <br />
      <strong>Immutable Audit Log</strong><br />
      <sub>Full trail of logins, provisioning, rotations, DDL &amp; safe-mode blocks</sub>
    </td>
  </tr>
</table>

</div>

<details>
<summary><strong>Preview Light Mode Dashboard &amp; Sign-In Screen (<code>login-05</code>)</strong></summary>

<br />

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/dashboard-light.png" alt="Dashboard Light Mode" />
      <br />
      <strong>Dashboard (Light Mode)</strong>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/login.png" alt="Admin Login Screen" />
      <br />
      <strong>Admin Login (<code>login-05</code>)</strong>
    </td>
  </tr>
</table>

</details>

---

## Architecture

DB Manager sits cleanly inside `dokploy-network` behind Traefik. All server passwords, connection URIs, S3 credentials, and provisioned project secrets are encrypted at rest inside an embedded SQLite metadata store — no external Redis or Postgres is required just to run the panel.

```mermaid
flowchart LR
  Admin["Admin Browser"] -->|HTTPS| Traefik["Dokploy Traefik\n(TLS + Proxy Headers)"]
  Traefik -->|":3000"| App["DB Manager\nNext.js 16 Standalone\n(non-root UID 1001)"]

  subgraph DokployNet["dokploy-network (zero public DB ports)"]
    App --> PG["PostgreSQL"]
    App --> Maria["MariaDB / MySQL"]
    App --> Mongo["MongoDB"]
    App --> Redis["Redis"]
  end

  App --> Vol["/app/data Volume\napp.db (AES-256-GCM Vault)\n+ backups/"]
  App -.->|SigV4 HTTPS| S3["S3 / Cloudflare R2\n(Optional Offsite Backups)"]
  App -.->|Local File / libSQL| SQLite["SQLite / libSQL"]
```

---

## Features

### Engine Capability Matrix

The UI adapts automatically to each engine's adapter flags ([`src/lib/adapters/types.ts`](src/lib/adapters/types.ts)) — no brittle engine hacks scattered across components.

| Feature | PostgreSQL | MariaDB | MySQL | MongoDB | Redis | SQLite / libSQL |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Browse Databases / Keyspaces | ✅ | ✅ | ✅ | ✅ | ✅ `0–15` | Single file / URL |
| Multiple Schemas | ✅ | — | — | — | — | — |
| 1-Click Project DB Provisioning | ✅ | ✅ | ✅ | ✅ | — | — |
| Structure & Visual DDL Builder | ✅ | ✅ | ✅ | — | — | ✅ |
| Interactive ER Schema Map | ✅ | ✅ | ✅ | — | — | ✅ |
| Query / Command Language | SQL | SQL | SQL | JSON | Redis | SQL |
| Row / Document / Key CRUD | ✅ | ✅ | ✅ | ✅ | ✅ `SCAN` | ✅ |
| User List / Password Reset / Drop | ✅ | ✅ | ✅ | ✅ | — | — |
| Read-Only Safe Mode | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Full Backup Export | `.sql` / `.json` | `.sql` / `.json` | `.sql` / `.json` | `.json` | — | `.sql` / `.json` |

> **Least-Privilege Provisioning:**
> - **PostgreSQL** — creates database + dedicated role with `OWNER` and `REVOKE ALL FROM PUBLIC`
> - **MariaDB / MySQL** — creates database + `'user'@'%'` with wildcard-escaped (`\_`, `\%`) `GRANT ALL PRIVILEGES ON \`db\`.*`
> - **MongoDB** — creates database + scoped `readWrite` user

---

## Deploying on Dokploy

Deploying inside your Dokploy **`shared-infra`** project lets DB Manager reach every internal database container over **`dokploy-network`** with **no public database ports exposed**.

### Prerequisites

- A running **Dokploy** server with Docker & Traefik
- Git repository access from Dokploy (or a pre-built Docker image)
- A domain or subdomain pointing to your Dokploy server (with HTTPS enabled)
- One or more database services attached to `dokploy-network`

---

### 1. Generate Secrets

Run these locally (requires Node.js & OpenSSL):

```bash
# 1. Admin password hash — '$'-free scrypt format (RECOMMENDED for Dokploy & Compose)
node -e "const c=require('crypto'),s=c.randomBytes(16).toString('hex');console.log('scrypt:'+s+':'+c.scryptSync('YOUR_STRONG_PASSWORD',s,64).toString('hex'))"

#    Optional bcrypt alternative (escape every '$' as '$$' in Docker Compose):
# node -e "console.log(require('bcryptjs').hashSync('YOUR_STRONG_PASSWORD', 12))"

# 2. SESSION_SECRET (64-char hex / 32 bytes for JWT signing)
openssl rand -hex 32

# 3. ENCRYPTION_KEY (64-char hex / 32 bytes for AES-256-GCM vault)
openssl rand -hex 32

# 4. (Optional) CRON_SECRET (>=16 chars) for external backup cron triggers
openssl rand -hex 24
```

> [!IMPORTANT]
> - **Prefer `scrypt:<salt>:<hash>`** in Dokploy / Docker Compose UIs. Bcrypt hashes (`$2b$12$...`) contain `$`, which Docker Compose tries to interpolate unless every `$` is doubled (`$$`).
> - **Back up `ENCRYPTION_KEY` separately.** Losing or changing it prevents decrypting existing saved server passwords and Project Vault secrets inside `app.db`.

---

### 2. Option A — Dokploy Application (Dockerfile)

1. Open your **`shared-infra`** project in Dokploy → **Create Service → Application**.
2. Fill in these settings:

| Setting | Recommended Value |
| :--- | :--- |
| **Source** | Your Git repo URL, branch `main`, build path `/` |
| **Build Type** | `Dockerfile` (multi-stage `node:22-alpine`, non-root UID `1001`) |
| **Container Port** | `3000` |
| **Environment** | Required variables from [Environment Variables](#4-environment-variables) |
| **Volume Mount** | **Named Volume** → Mount Path: `/app/data` |
| **Docker Network** | `dokploy-network` (default for Dokploy services) |
| **Health Check** | Built in (`GET http://127.0.0.1:3000/api/health` → `200` / `503`) |
| **Domain** | e.g. `db.yourdomain.com`, port `3000`, **HTTPS** via Let's Encrypt |

3. Click **Deploy** and watch the logs for `Ready`.

---

### 3. Option B — Dokploy Compose Stack

Prefer **Create Service → Compose**? Paste this production stack (attaches to the existing external `dokploy-network` and keeps port `3000` off the public host):

```yaml
services:
  dbmanager:
    build:
      context: .
      dockerfile: Dockerfile
    expose:
      - "3000"
    environment:
      ADMIN_USERNAME: ${ADMIN_USERNAME:-admin}
      # Prefer '$'-free scrypt:<salt>:<hash>. For bcrypt ($2b$...), escape '$' as '$$'.
      ADMIN_PASSWORD_HASH: ${ADMIN_PASSWORD_HASH:?Set ADMIN_PASSWORD_HASH}
      SESSION_SECRET: ${SESSION_SECRET:?Set SESSION_SECRET (64-char hex)}
      ENCRYPTION_KEY: ${ENCRYPTION_KEY:?Set ENCRYPTION_KEY (64-char hex)}
      DATA_DIR: /app/data
      COOKIE_SECURE: "true"
      TRUST_PROXY: "true"
      TRUST_PROXY_HOPS: "1" # Set "2" behind Cloudflare -> Traefik
      # Optional:
      # CRON_SECRET: ${CRON_SECRET:-}
      # DISABLE_BACKUP_SCHEDULER: "false"
      # SQLITE_ALLOWED_ROOTS: /app/data/sqlite
    volumes:
      - dbmanager_data:/app/data
    networks:
      - dokploy-network
    restart: unless-stopped
    healthcheck:
      test:
        [
          "CMD",
          "node",
          "-e",
          "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))",
        ]
      interval: 30s
      timeout: 5s
      start_period: 15s
      retries: 3

volumes:
  dbmanager_data:

networks:
  dokploy-network:
    external: true
```

In Dokploy's **Domains** tab, route your HTTPS domain to service **`dbmanager`**, container port **`3000`**.

---

### 4. Environment Variables

| Variable | Required | Default | Description |
| :--- | :---: | :---: | :--- |
| `ADMIN_USERNAME` | **Yes** | — | Single-admin login username (constant-time comparison) |
| `ADMIN_PASSWORD_HASH` | **Yes** | — | `scrypt:<salt>:<hash>` (recommended) or `$2a$/$2b$/$2y$` bcrypt hash |
| `SESSION_SECRET` | **Yes** | — | `>=32` chars (64-char hex recommended) for signing `HS256` JWT cookies (`jose`) |
| `ENCRYPTION_KEY` | **Yes** | — | Exact 64-char hex string (32 bytes) for AES-256-GCM encryption at rest |
| `DATA_DIR` | No | `/app/data` (prod) / `.data` (dev) | Storage path for `app.db`, WAL files, and local snapshots |
| `COOKIE_SECURE` | No | `true` (prod) / `false` (dev) | Sets `Secure` cookies & HSTS. Set `false` **only** for local plain-HTTP dev |
| `CRON_SECRET` | No | — | Optional secret (`>=16` chars) authorizing external `POST /api/backups/cron` requests |
| `DISABLE_BACKUP_SCHEDULER` | No | `false` | Set `true` for external cron or multi-replica deployments |
| `TRUST_PROXY` | No | `true` | Trusts `X-Forwarded-For`, `X-Real-IP`, and `X-Forwarded-Host` from reverse proxy |
| `TRUST_PROXY_HOPS` | No | `1` | Rightmost proxy hop count (`1` = Traefik only, `2` = Cloudflare + Traefik) |
| `SQLITE_ALLOWED_ROOTS` | No | — | Comma-separated directories restricting local SQLite files (`app.db` is always blocked) |
| `ALLOW_LOOPBACK_S3` | No | `false` | Set `true` **only** when testing S3 backups against local loopback MinIO |

---

### 5. Persistent Storage & Permissions

The Docker image runs as unprivileged **`nextjs:nodejs` (UID `1001`, GID `1001`)**.

Inside `/app/data`:
- `app.db`, `app.db-wal`, `app.db-shm` — encrypted vault, projects, snippets, query history, backup schedules/runs, and audit log
- `backups/` — local SQL/JSON database snapshots

**Named Docker Volume (Recommended):** Dokploy copies pre-owned `1001:1001` directories automatically — zero extra setup.

**Host Bind Mount (Alternative):** Ensure ownership before first deploy:

```bash
mkdir -p /opt/dbmanager-data/backups
chown -R 1001:1001 /opt/dbmanager-data
```

---

### 6. Connect Internal Dokploy Databases

Open **Servers → Add Server** and paste the **internal hostname** from each database service's Dokploy panel:

| Engine | Example Dokploy Hostname | Port | Notes |
| :--- | :--- | :---: | :--- |
| **PostgreSQL** | `shared-postgres-xxxx` | `5432` | Enable **Dokploy Internal**; leave SSL off on private bridge unless required |
| **MariaDB / MySQL** | `shared-mariadb-xxxx` / `shared-mysql-xxxx` | `3306` | Host/port/credentials or full connection URI supported |
| **MongoDB** | `shared-mongo-xxxx` | `27017` | Supports `mongodb://` & `mongodb+srv://`; provisioning needs `userAdminAnyDatabase` |
| **Redis** | `shared-redis-xxxx` | `6379` | DB indexes `0–15`, cursor `SCAN`, TTL badges & safe value editor |
| **SQLite / libSQL** | `/app/data/sqlite/app.db` or `libsql://...` | — | Local file (optionally confined via `SQLITE_ALLOWED_ROOTS`) or remote libSQL/Turso |

> [!TIP]
> Mark sensitive production connections as **Read-Only Safe Mode** to block row mutations, DDL, drops, provisioning, and write queries both in the UI and server-side (`403 Forbidden`).

---

### 7. Domain, HTTPS & Reverse Proxy

- **Traefik (Dokploy default)**: Enable Let's Encrypt HTTPS and keep `COOKIE_SECURE=true`, `TRUST_PROXY=true`, `TRUST_PROXY_HOPS=1`.
- **Cloudflare + Traefik**: Set `TRUST_PROXY_HOPS=2` so login rate limiting tracks the real visitor IP instead of Cloudflare's edge IP.
- **Private HTTP / Tailscale only**: Set `COOKIE_SECURE=false` so browsers accept the cookie over plain HTTP. Copy buttons include an HTTP-safe clipboard fallback automatically.
- **Extra Perimeter Security**: Consider layering **Cloudflare Access**, **Tailscale**, or Traefik IP allowlisting in front of this single-admin panel.

---

### 8. Verify the Deployment

```bash
# 1. Dynamic health check + security headers (expect HTTP 200)
curl -i https://db.yourdomain.com/api/health

# 2. Protected cron endpoint without token (expect HTTP 401)
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://db.yourdomain.com/api/backups/cron
```

Then sign in at `https://db.yourdomain.com`, add one database with **Test Connection**, check `/audit`, and trigger one **Redeploy** in Dokploy to confirm `/app/data` persists cleanly.

---

## Automated Backups & Cron

Open **Backups** (`/backups`) to configure storage destinations, UTC schedules, and instant downloads:

- **Local Volume**: Atomic snapshot writes inside `${DATA_DIR}/backups`.
- **S3 / Cloudflare R2 / MinIO**: Pure-Node SigV4 client with encrypted keys, custom endpoints/prefixes, SSRF protection (metadata/link-local/loopback blocked), and a `50 MB` streaming download cap.
- **Dump Safety Caps**: Up to **200 tables** and **10,000 rows per table**, with FK topological ordering, native DDL generation (`SHOW CREATE TABLE` / `sqlite_master` / Postgres catalog mapping), proper `Date`/`Buffer`/`BigInt` serialization, and explicit truncation notices when a cap is hit.
- **Built-in UTC Scheduler**: Zero-dependency 5-field cron runner (`minute hour dom month dow`, `0`/`7` = Sunday) started via `src/instrumentation.ts` with overlap and per-minute dedup guards.
- **External Cron / Multi-Replica Mode**: Set `DISABLE_BACKUP_SCHEDULER=true` and `CRON_SECRET`, then call:
  ```bash
  curl -fsS -X POST https://db.yourdomain.com/api/backups/cron \
    -H "Authorization: Bearer $CRON_SECRET"
  ```

---

## Password Rotation & Credential Vault

| Target | Location | What Happens |
| :--- | :--- | :--- |
| **Any DB User / Role** | **Servers → `[server]` → `Users`** | Auto-generate or enter a custom password (min 8 chars); updates the remote DB and **auto-syncs** linked Project Vault records & `DATABASE_URL` snippets. |
| **Project DB Password** | **Projects → `[project]` → `Reset Password`** | Warns about live apps, supports generated or custom passwords, updates DB + AES-256-GCM vault, and shows fresh `.env` / Prisma / Drizzle / CLI snippets. |
| **Server Admin Password** | **Servers → `···` → `Edit Connection & Password`** | Updates the encrypted credentials DB Manager uses to manage that server. |
| **Panel Admin Login** | **Sidebar `admin` menu → `Security & Admin Password`** | Gives a copyable hash generator command — update `ADMIN_PASSWORD_HASH` in Dokploy and redeploy. |

---

## Security Architecture

- **Authentication**: Constant-time verification (`scrypt:<salt>:<hash>` or `bcryptjs`), `HttpOnly` / `Secure` / `SameSite=Lax` `HS256` JWT cookies via `jose` (`iss`, `aud`, `jti`, 24h TTL).
- **Defense in Depth**: Next.js `src/proxy.ts` **plus** `requireSession()` at the top of every API route and Server Component.
- **Encryption at Rest**: AES-256-GCM (`v1:<iv>:<authTag>:<ciphertext>`) keyed by `ENCRYPTION_KEY`. Decrypted secrets are never sent to the browser outside explicit reveal/provision/rotation flows.
- **CSRF & Headers**: Same-origin enforcement (`Origin`, `Referer`, `Sec-Fetch-Site`) on mutations plus `CSP`, `HSTS` (prod HTTPS), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `COOP`, `CORP`, `Referrer-Policy`, `Permissions-Policy`, and `Cache-Control: no-store` on `/api/*`.
- **Rate Limiting**: Proxy-aware sliding-window limiter (**5 failures / 15 min**) keyed by client IP and username.
- **Read-Only Safe Mode**: Engine-aware SQL lexing (comments, dollar-quoting, `E'...'` escape strings, MySQL executable comments, write `PRAGMA`s, side-effecting PG functions) backed by DB-layer read-only transactions (`SET TRANSACTION READ ONLY`, `START TRANSACTION READ ONLY`, SQLite `{ readonly: true }` + `PRAGMA query_only = ON`).
- **DDL & Resource Guardrails**: Identifiers validated against `/^[a-z][a-z0-9_]{1,40}$/` with per-engine quoting; parameterized data values; `15s` default / `60s` max timeout; `100` default / `1,000` max rows; typed-name confirmation on destructive drops/deletes.
- **Leak & Injection Prevention**: Credential scrubbing in error messages and `query_history`; CSV formula neutralization; permanent block on opening internal `app.db` (including symlinks & `-wal`/`-shm` files) via the SQLite adapter.

---

## Troubleshooting

<details>
<summary><strong>Expand common Dokploy &amp; Docker issues</strong></summary>

<br />

| Symptom | Fix |
| :--- | :--- |
| **Redirect loop back to `/login` after valid sign-in** | `COOKIE_SECURE=true` over plain HTTP. Use HTTPS via Traefik, or set `COOKIE_SECURE=false` **only** for local HTTP dev. |
| **Correct password rejected in Compose / Dokploy** | `$` characters in bcrypt hashes were interpolated by Compose. Use `$`-free `scrypt:<salt>:<hash>` or double every `$` (`$$`). |
| **`EACCES` writing `/app/data/app.db` or `/app/data/backups`** | Use a named Docker volume, or run `chown -R 1001:1001 /path/on/host` for bind mounts. |
| **`ECONNREFUSED` / `ENOTFOUND` reaching a database** | Ensure both DB Manager and the target DB share `dokploy-network`, and use the internal Dokploy hostname + container port. |
| **Healthcheck returns `503 unhealthy`** | `${DATA_DIR}` is missing/read-only or `app.db` failed `SELECT 1`. Check volume mount & permissions. |
| **All users hit rate limit together behind Cloudflare** | Set `TRUST_PROXY=true` and `TRUST_PROXY_HOPS=2`. |
| **Saved credentials fail to decrypt after redeploy** | `ENCRYPTION_KEY` changed. Restore the original 64-char hex key. |
| **S3 rejects `http://127.0.0.1:9000` / `localhost`** | Use the container hostname (e.g. `http://minio:9000`), or set `ALLOW_LOOPBACK_S3=true` for local testing only. |
| **SQLite file rejected as blocked / outside roots** | Internal `app.db` is always blocked. Place external SQLite files inside `SQLITE_ALLOWED_ROOTS` if configured. |

</details>

---

## Backing Up & Upgrading DB Manager

Always back up **both** the `/app/data` volume and your **`ENCRYPTION_KEY`** (stored separately in a secrets manager):

```bash
docker run --rm \
  -v dbmanager_data:/data:ro \
  -v "$(pwd)":/backup \
  alpine tar czf /backup/dbmanager-data-$(date +%F).tar.gz -C /data .
```

On shutdown (`SIGTERM`/`SIGINT`), DB Manager stops the backup scheduler and runs a synchronous SQLite `PRAGMA wal_checkpoint(TRUNCATE)`. To upgrade in Dokploy, pull the latest commit and click **Redeploy** while keeping the same `/app/data` volume and `ENCRYPTION_KEY`.

---

## Local Development

```bash
npm install
cp .env.example .env.local
# Fill in ADMIN_PASSWORD_HASH, SESSION_SECRET, ENCRYPTION_KEY
# Set COOKIE_SECURE=false and DATA_DIR=.data for http://localhost:3000
npm run dev
```

Spin up local PostgreSQL, MariaDB, MongoDB, and Redis containers alongside the app:

```bash
docker compose --profile databases up --build
```

```bash
npm run typecheck   # TypeScript (tsc --noEmit)
npm run lint        # ESLint
npm test            # Vitest (11 files, 162 tests)
npm run build       # Production Next.js standalone build
```

<details>
<summary><strong>Project Structure</strong></summary>

```text
.
├── Dockerfile                   # Multi-stage node:22-alpine standalone image (non-root UID 1001)
├── docker-compose.yml           # Local/Dokploy Compose with optional --profile databases
├── .env.example                 # Complete environment variable template
├── docs/
│   ├── logo.svg                 # Vector app emblem
│   └── screenshots/             # README UI screenshots (light & dark themes)
└── src/
    ├── instrumentation.ts       # Starts UTC backup scheduler & graceful WAL checkpoint shutdown
    ├── proxy.ts                 # Auth redirect guard, CSRF origin checks & security headers
    ├── app/
    │   ├── login/               # shadcn login-05 inspired sign-in page
    │   ├── page.tsx             # Server Dashboard with live health & latency probes
    │   ├── projects/            # Projects registry & detail view (vault, snippets, reset, restore)
    │   ├── servers/             # Connection registry & split-pane DB workspace (/servers/[id])
    │   ├── backups/             # Local & S3/R2 destinations, cron schedules, backup history
    │   ├── audit/               # Immutable security & operations audit log
    │   └── api/                 # 35 guarded Route Handlers
    ├── components/
    │   ├── login-form.tsx       # Adapted login-05 auth form wired to /api/auth/login
    │   ├── ui/                  # shadcn/ui primitives (incl. Field primitives)
    │   └── workspace/           # Sidebar tree, TanStack grid, CodeMirror runner, ER map & DDL
    └── lib/
        ├── adapters/            # DatabaseAdapter + PG, MariaDB/MySQL, Mongo, Redis, SQLite
        ├── db/                  # Drizzle ORM schema & WAL-mode SQLite metadata client
        ├── auth.ts              # scrypt/bcrypt verification, jose JWT sessions, requireSession()
        ├── crypto.ts            # AES-256-GCM encryption/decryption (v1:iv:tag:ciphertext)
        ├── security.ts          # Read-only SQL lexer, error/query scrubbing, CSRF & headers
        ├── rate-limit.ts        # Proxy-aware sliding-window login rate limiter
        ├── validators.ts        # Zod schemas, DDL identifier regex, timeouts & row caps
        ├── ddl.ts               # Safe SQL DDL builder
        ├── query-linter.ts      # Pre-flight destructive-query linter
        ├── backups.ts           # Full-DB SQL/JSON dump & restore engine with FK topo ordering
        ├── s3.ts                # Pure-Node S3 / Cloudflare R2 SigV4 client with SSRF guards
        ├── scheduler.ts         # Zero-dependency 5-field UTC cron scheduler
        ├── snippets.ts          # .env, Prisma, Drizzle & CLI connection snippets
        ├── clipboard.ts         # HTTP-safe clipboard helper
        └── audit.ts             # Audit log writer
```

</details>

---

## Credits & Acknowledgments

DB Manager is created and maintained by **[AamiRobin](https://github.com/AamiRobin)** and stands on the shoulders of awesome open-source projects and maintainers:

- **Ecosystem & Deployment**: [Dokploy](https://dokploy.com) & the self-hosting community for making private server orchestration effortless
- **Framework & UI**: [Next.js](https://nextjs.org), [React](https://react.dev), [Tailwind CSS](https://tailwindcss.com), [shadcn/ui](https://ui.shadcn.com) (including the `login-05` layout), [Radix UI](https://www.radix-ui.com), [Lucide](https://lucide.dev), and [Sonner](https://sonner.emilkowal.ski)
- **Data Grid & Editor**: [TanStack Table](https://tanstack.com/table), [CodeMirror](https://codemirror.net) / [`@uiw/react-codemirror`](https://github.com/uiwjs/react-codemirror), and [`react-resizable-panels`](https://github.com/bvaughn/react-resizable-panels)
- **Storage, Validation & Security**: [Drizzle ORM](https://orm.drizzle.team), [`better-sqlite3`](https://github.com/WiseLibs/better-sqlite3), [`jose`](https://github.com/panva/jose), [`bcryptjs`](https://github.com/dcodeIO/bcrypt.js), [Zod](https://zod.dev), and [Vitest](https://vitest.dev)
- **Database Drivers**: [`pg`](https://node-postgres.com), [`mysql2`](https://sidorares.github.io/node-mysql2), [`mongodb`](https://www.mongodb.com/docs/drivers/node), [`ioredis`](https://github.com/redis/ioredis), and [`@libsql/client`](https://github.com/tursodatabase/libsql-client-ts)

### Contributing

Found a bug, security edge case, or Dokploy quirk? Contributions, issues, and pull requests are welcome — read [CONTRIBUTING.md](CONTRIBUTING.md), [open an issue](https://github.com/AamiRobin/dbmanager/issues), or [submit a PR](https://github.com/AamiRobin/dbmanager/pulls). For security issues, please report them privately via [SECURITY.md](SECURITY.md). A big thank you to everyone who tests, reports bugs, and shares feedback to make this tool better.

## License

Released under the [MIT License](LICENSE) © 2026 [AamiRobin](https://github.com/AamiRobin).

---

<div align="center">

<p>
  <strong>Built with ❤️ for self-hosters &amp; the <a href="https://dokploy.com">Dokploy</a> community by <a href="https://github.com/AamiRobin">AamiRobin</a>.</strong>
</p>

<p>
  <sub>If this project saved you time, consider giving it a ⭐ on <a href="https://github.com/AamiRobin/dbmanager">GitHub</a>.</sub>
</p>

<p>
  <sub><a href="#top">↑ Back to top</a></sub>
</p>

</div>
