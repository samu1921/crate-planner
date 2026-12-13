# Running crate-planner on a server

**English** · [Deutsch](deploy.de.md)

This guide puts crate-planner on a small server next to other apps, with its own host name, HTTPS, backups and the Claude connector. The example host name is `getraenke.example.org`; use your own everywhere.

## 1. Production layout

crate-planner never binds ports 80 or 443. One shared **edge proxy** (Caddy) owns them, fetches the certificates and routes by host name to the apps over a Docker network called `edge`.

```mermaid
flowchart LR
  I((Internet)) -- "80, 443" --> E
  subgraph edgenet [Docker network edge]
    E[Caddy<br/>stack edge]
    CP[app<br/>alias crate-planner:3000]
    DP[app<br/>alias draw-and-play:3000]
  end
  E -- "getraenke.example.org" --> CP
  E -- "turnier.example.org" --> DP
  subgraph cpint [crate-planner, network internal]
    CP --> DB1[(db)]
    CP --> GO[gotenberg]
    BK1[backup] --> DB1
  end
  subgraph dpint [draw-and-play, own network]
    DP --> DB2[(db)]
  end
```

- The `app` service joins two networks: `internal` (shared with `db`, `gotenberg`, `backup`) and the external `edge`, on which it carries the alias **`crate-planner`**. The proxy addresses it as `crate-planner:3000`; the plain service name `app` would collide with other stacks on the same network.
- `db` and `gotenberg` are only on `internal`. Gotenberg publishes no port at all.
- Two ports are published, both on the loopback interface only: `127.0.0.1:3100` (the app, `APP_PORT`) and `127.0.0.1:5433` (the database, `DB_PORT`; 5433 so that draw-and-play can keep 5432). They are for a proxy on the host, backups and development, never reachable from outside.
- On the server, three folders, each its own Compose project: `/opt/edge`, `/opt/crate-planner`, `/opt/draw-and-play`.

## 2. What you need

- A small VPS (for example 2 vCPU and 2 to 4 GB RAM; Gotenberg's Chromium is limited to 1 GB), Ubuntu 24.04 LTS or similar, on amd64 or arm64 (the image is published for both).
- A domain or subdomain whose DNS you can change.
- An SSH key on your computer.
- Docker with **Docker Compose 2.24 or newer** (the `docker-compose.local.yml` override uses `!override`; the official install script gives you a current version).

### DNS and host name

Create an **A record** (and an **AAAA record**, if the server has IPv6) for each host name, pointing to the server's IP. Caddy can only fetch a certificate once the name resolves to this server. Check on the server:

```bash
curl -4 -s https://ifconfig.me; echo                       # the server's own IPv4
getent ahostsv4 getraenke.example.org | head -1            # what the name resolves to
```

Watch out for a wildcard record (`*.example.org`), which many club domains have for their website: until your own record is active, the name still resolves, just to the wrong server. Start the proxy only once both addresses match, otherwise Caddy keeps failing and runs into the Let's Encrypt rate limits.

`PUBLIC_URL` must be the **public https origin**, exactly as users and Claude type it: `https://getraenke.example.org`, without a trailing slash, path, query or fragment. It is the OAuth issuer, the audience of the Claude tokens (`${PUBLIC_URL}/mcp`), the base of the PDF links, and it decides whether cookies get the `Secure` flag (only for `https://`). A wrong `PUBLIC_URL` breaks the Claude connection, not the web app.

## 3. Prepare the server

```bash
ssh root@<server-ip>
apt update && apt upgrade -y
apt install -y ufw unattended-upgrades git
# Only SSH, HTTP and HTTPS (HTTP/3 uses UDP 443)
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp && ufw enable
dpkg-reconfigure -plow unattended-upgrades
# Docker (official script)
curl -fsSL https://get.docker.com | sh
# Rotate container logs so they cannot fill the disk
printf '{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "5" } }\n' > /etc/docker/daemon.json
systemctl restart docker
```

**Docker bypasses ufw.** A port published by a container is reachable from the internet whatever ufw says. That is why the database and the app are published on `127.0.0.1` only, and why the only containers allowed to publish `0.0.0.0` ports are the edge Caddy's 80 and 443. If your provider has a firewall in its control panel, open 22/tcp, 80/tcp, 443/tcp and 443/udp there as well. If you restrict inbound traffic by source address, Claude's connector calls come from `160.79.104.0/21`.

Use your own user with sudo rights instead of root, and switch off SSH password logins. Membership of the `docker` group amounts to root access, so give it only to the account that runs the stacks, for example a system user without password:

```bash
useradd --system --create-home --home-dir /var/lib/crateplanner --shell /bin/bash crateplanner
usermod -aG docker crateplanner
mkdir -p /opt/crate-planner /opt/edge
chown crateplanner:crateplanner /opt/crate-planner /opt/edge
chmod 750 /opt/crate-planner /opt/edge
```

From here on, commands run as that user in the respective folder (`sudo -iu crateplanner`).

## 4. Install crate-planner

```bash
docker network create edge                   # once per server, shared by all stacks
git clone --branch v0.1.0 https://github.com/samu1921/crate-planner.git /opt/crate-planner   # the latest release, once one is published
cd /opt/crate-planner
cp .env.example .env
chmod 600 .env
openssl rand -hex 24                         # a strong database password (hex: it becomes part of a URL, so no / or +)
nano .env
```

Set at least these in `.env`:

| Variable | Value |
|---|---|
| `POSTGRES_PASSWORD` | strong random password |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | the first admin. The password (at least 12 characters) is needed only to create that account, so set it before the first start; afterwards you may remove it, the username can stay. |
| `PUBLIC_URL` | `https://getraenke.example.org` |
| `CLUB_NAME`, `CLUB_SHORT_NAME` | name and short name of the club (used only if the database has no club yet; change them later under **Club**) |
| `APP_IMAGE` | `ghcr.io/samu1921/crate-planner:0.1.0`, the released image that matches the checked-out version (leave empty to build on the server) |

`git clone --branch v0.1.0` and `APP_IMAGE=ghcr.io/…:0.1.0` need a published release. Until the first release exists, clone the default branch, leave `APP_IMAGE` empty and build from the checkout with `docker compose up -d --build`.

Start it:

```bash
docker compose pull --ignore-buildable       # with APP_IMAGE; without it skip this and use `docker compose up -d --build`
docker compose up -d
docker compose ps                            # four services running, app healthy
curl -s http://127.0.0.1:3100/api/health     # {"status":"ok","db":"ok","pdf":"ok"}
```

The app is now running but not yet reachable from outside: continue with the proxy (section 5). Sign in at `https://<host>/login` with the admin from `.env`. `ADMIN_PASSWORD` is only needed to create the first admin, so you can remove it from `.env` afterwards. If the admin does not exist and no password is set, the app logs a warning and starts without creating it.

If the app does not start, `docker compose logs app` lists **every** misconfigured variable at once ("Invalid configuration: …").

### Environment variables

Read by the server (`apps/server/src/config.ts`). In the compose file all of them except `HOST`, `PORT`, `WEB_DIST` and `MIGRATIONS_DIR` are passed from `.env`; the Dockerfile sets those four.

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | none (required) | PostgreSQL connection. Compose builds it from the `POSTGRES_*` variables; you set it yourself only for `npm run dev`. |
| `HOST`, `PORT` | `0.0.0.0`, `3000` | Listen address inside the container. |
| `LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. |
| `PUBLIC_URL` | `http://localhost:3000` in the code, `http://localhost:3100` in compose and `.env.example` (with `docker-compose.local.yml` use `http://localhost:${HTTP_PORT}`, 8081 by default) | The public origin, see above; in production the public https origin. `http` or `https`, no trailing slash, query or fragment. Cookies get the `Secure` flag when it starts with `https://`. |
| `TRUST_PROXY` | `false` in the code, **`true` in compose** | Take the client IP and protocol from the proxy's forwarding headers (rate limits). It has no effect on the `Secure` cookie flag, which follows `PUBLIC_URL`. Leave `true` behind Caddy, and never expose the app port to the internet directly. |
| `WEB_DIST`, `MIGRATIONS_DIR` | `/app/web`, `/app/drizzle` in the image | Built web app and migrations. |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | empty | First admin, created on startup if the user does not exist; an existing user is never changed. The password (at least 12 characters) is needed only for that creation and may be removed afterwards; the username can stay. Without a password and without the user, the app logs a warning and starts without creating it. A password without a username is rejected. |
| `CLUB_NAME`, `CLUB_SHORT_NAME` | `Mein Verein`, `Verein` | The club that is created on startup if the database has none. The admin belongs to it. |
| `SESSION_TTL_HOURS` | `720` | Login session lifetime in hours, sliding (30 days). |
| `GOTENBERG_URL` | `http://gotenberg:3000` | The PDF renderer. Change it only for an external instance. |
| `PDF_LINK_TTL_MINUTES` | `60` | Lifetime of the PDF links handed to Claude (random bearer links, see the checklist). |
| `MCP_ALLOWED_ORIGINS` | empty | Extra allowed `Origin` values for `/mcp`, comma-separated (usually empty; `PUBLIC_URL`, `https://claude.ai` and `https://claude.com` are always allowed). |

Read by Compose only (`.env.example`):

| Variable | Default | Meaning |
|---|---|---|
| `POSTGRES_DB`, `POSTGRES_USER` | `crateplanner` | Database name and user. |
| `POSTGRES_PASSWORD` | none (required) | Database password; compose refuses to start without it. |
| `DB_PORT` | `5433` | Host port of the database, bound to `127.0.0.1`. |
| `APP_PORT` | `3100` | Host port of the app, bound to `127.0.0.1`. |
| `APP_IMAGE` | empty (build from the folder) | Image of the app, for example `ghcr.io/samu1921/crate-planner:0.1.0`. |
| `EDGE_NETWORK` | `edge` | Name of the external proxy network. Ignored by the local override. |
| `BACKUP_INTERVAL_MINUTES` | `60` | Minutes between database dumps. |
| `BACKUP_KEEP_DAYS` | `14` | Dumps older than this are deleted. |
| `BACKUP_DIR` | `./backups` | Host folder for the dumps. |

Only with `docker-compose.local.yml` (own Caddy): `SITE_ADDRESS` (`:80`; a domain makes that Caddy fetch a certificate), `HTTP_PORT` (`8081`), `HTTPS_PORT` (`8444`).

For the edge stack in `docker/edge/` (its own `edge.env`): `CRATE_PLANNER_SITE`, `DRAW_AND_PLAY_SITE`, `EDGE_NETWORK`.

## 5. The shared edge proxy

`docker/edge/` in this repository is a ready example of one Caddy that serves several apps. Copy it to its own folder, so that updating crate-planner never touches the proxy:

```bash
cp -r /opt/crate-planner/docker/edge/. /opt/edge/
cd /opt/edge
printf 'CRATE_PLANNER_SITE=getraenke.example.org\nDRAW_AND_PLAY_SITE=turnier.example.org\n' > edge.env
docker compose --env-file edge.env up -d
docker compose logs -f caddy                 # certificates are fetched on the first request
```

(`edge.env` is in `.gitignore`.) Both variables are required by the compose file. If crate-planner is the only app, delete the `DRAW_AND_PLAY_SITE` lines in `docker-compose.yml` and the second site block in the `Caddyfile`.

What the Caddyfile does for crate-planner:

```caddyfile
{$CRATE_PLANNER_SITE} {
	encode zstd gzip
	header {
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
	# Streaming responses (MCP) must not be buffered.
	reverse_proxy crate-planner:3000 {
		flush_interval -1
	}
}
```

- One site block per app; the upstream names are the aliases on the `edge` network (`crate-planner`, `draw-and-play`).
- The edge stack is a separate Compose project (`edge`), so it has its own volumes `edge_caddy-data` and `edge_caddy-config`. The certificates live in `edge_caddy-data`: keep that volume.
- After editing the `Caddyfile`, reload without downtime: `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`. The file is mounted as a single file; if an editor replaced it instead of rewriting it, the container still sees the old one and `docker compose up -d --force-recreate caddy` is needed.
- The apps must not publish 80/443 themselves; otherwise the proxy cannot start.

Check from outside:

```bash
curl -s https://getraenke.example.org/api/health
curl -si -X POST https://getraenke.example.org/mcp | head -5     # 401 with WWW-Authenticate: Bearer resource_metadata=…
curl -s https://getraenke.example.org/.well-known/oauth-authorization-server
```

### Standalone without a shared proxy

For a server that hosts only crate-planner, the local override brings its own Caddy:

```bash
cd /opt/crate-planner
# in .env: SITE_ADDRESS=getraenke.example.org  HTTP_PORT=80  HTTPS_PORT=443
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d
```

It replaces the external `edge` network by a project-local one and serves `app:3000` with the same security headers. `HTTP_PORT`/`HTTPS_PORT` must be `80`/`443` on a server; the local defaults `8081`/`8444` would be reachable by everybody as well (Docker bypasses ufw). Use either this or the shared proxy, not both.

## 6. Migrating draw-and-play to the shared proxy

[draw-and-play](https://github.com/samu1921/draw-and-play) currently brings its own `proxy` service (Caddy) that binds ports 80 and 443 (`HTTP_PORT`/`HTTPS_PORT` in its `.env`). Both apps cannot do that on one server. The steps below move draw-and-play behind the shared proxy with a downtime of seconds. Do it outside a tournament day, and take a backup first.

What changes in draw-and-play's `docker-compose.yml`:

1. **Remove the `proxy` service**, and with it its `ports`. Its `caddy-data` and `caddy-config` volumes are no longer needed (keep them until the migration has worked).
2. **Join the `edge` network** with an alias, and stay on the default network for the database:

   ```yaml
   services:
     app:
       networks:
         default:
         edge:
           aliases:
             - draw-and-play        # the name used in the edge Caddyfile

   networks:
     edge:
       external: true
       name: edge
   ```

3. In its `.env`, `SITE_ADDRESS`, `HTTP_PORT` and `HTTPS_PORT` become unused; remove them afterwards.

What changes in the edge Caddyfile: the site block for draw-and-play already exists in `docker/edge/Caddyfile` and forwards to `draw-and-play:3000`. draw-and-play's own `docker/Caddyfile` sets security headers (a strict Content Security Policy, `X-Robots-Tag`, framing and permission policies) that its bundled proxy sent; **copy them into the edge block**, or the app loses that protection:

```caddyfile
{$DRAW_AND_PLAY_SITE} {
	encode zstd gzip

	header {
		X-Robots-Tag "noindex, nofollow"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"
		X-Frame-Options "SAMEORIGIN"
		Cross-Origin-Opener-Policy "same-origin"
		Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
		Strict-Transport-Security "max-age=31536000"
		-Server
	}

	reverse_proxy draw-and-play:3000
}
```

(Take the values from the current `docker/Caddyfile` of draw-and-play if it has changed since. Caddy flushes `text/event-stream` responses immediately by default, so draw-and-play's live updates need no extra setting; if they arrive late, add `flush_interval -1` as for crate-planner.)

**Order of operations** (minimal downtime):

```bash
# 0. Once: the shared network (skip if it exists) and crate-planner, which needs no ports
docker network create edge
cd /opt/crate-planner && docker compose up -d && curl -s http://127.0.0.1:3100/api/health

# 1. Prepare the edge stack without starting it (creates its network and volumes)
cd /opt/edge        # files from docker/edge/, edge.env with both host names, Caddyfile with the block above
docker compose --env-file edge.env up --no-start

# 2. Back up draw-and-play
cd /opt/draw-and-play && docker compose exec backup sh /usr/local/bin/backup.sh once

# 3. Optional: take the certificates along, so Caddy does not have to fetch them again
docker run --rm -v draw-and-play_caddy-data:/from:ro -v edge_caddy-data:/to alpine sh -c 'cp -a /from/. /to/'

# 4. Edit draw-and-play's docker-compose.yml as described above, then switch over in one go:
(cd /opt/draw-and-play && docker compose up -d --remove-orphans) && (cd /opt/edge && docker compose --env-file edge.env up -d)

# 5. Check
curl -sI https://turnier.example.org/api/health | head -1
curl -sI https://getraenke.example.org/api/health | head -1
cd /opt/edge && docker compose logs --tail 50 caddy
```

Step 4 is the only moment with downtime: `up -d --remove-orphans` stops and deletes the old `proxy` (freeing 80/443) and restarts `app` with the new network; the edge Caddy then binds the ports. Without step 3 add the time Caddy needs to obtain new certificates (usually seconds), and mind the Let's Encrypt rate limits when you repeat it. `docker volume ls` shows the exact volume names if your Compose project name differs.

**Rollback:** `cd /opt/edge && docker compose stop caddy`, restore the old `docker-compose.yml` of draw-and-play (`git checkout`) and `docker compose up -d` there: its own proxy comes back with its old certificates.

**Afterwards:** remove the unused `draw-and-play_caddy-data` and `draw-and-play_caddy-config` volumes after a week (`docker volume rm`), and update draw-and-play's own deployment guide, which still describes the bundled proxy.

## 7. Connecting Claude

Requirements: the app answers on public https, port 443 (section 5), `PUBLIC_URL` is that origin, and the club account that connects has a role (a viewer can connect, but only for reading).

1. In Claude open **Settings → Connectors → Add custom connector**.
2. Enter the URL `https://getraenke.example.org/mcp` (your host, with `/mcp`) and a name, and add it.
3. Claude opens the app's consent page (`/connect/…`). Sign in with your club account if asked, check the app name and the permissions (view; change orders, invoices and master data) and click **Allow access**. A viewer only gets the read permission; editors and administrators can allow changes.
4. Back in Claude, enable the connector in the conversation and ask, for example, "Which events do we have, and what did we order last year?"

To end the access: **Account → Connected apps → Disconnect** in the crate-planner web app. The app is signed out at once and has to be approved again. Deleting a user removes their connections as well. Role changes take effect immediately: a demoted user loses the write tools on the next call. If a connection fails, see the troubleshooting list below. Availability of custom connectors depends on your Claude plan.

## 8. Backups and restore

The `backup` service writes a `pg_dump` (custom format) named `crateplanner-<UTC timestamp>.dump` into `BACKUP_DIR` (default `./backups` next to the compose file) every `BACKUP_INTERVAL_MINUTES` and deletes dumps older than `BACKUP_KEEP_DAYS` days. A dump is written under a temporary name first, so a half-written file never looks like a backup. A dump right now, for example before an update or before the event's order goes out:

```bash
docker compose exec backup sh /usr/local/bin/backup.sh once
```

The files are written by the backup container, so they are usually owned by root; read them with `sudo` or adjust the permissions.

Restore a dump (replaces the whole database):

```bash
docker compose stop app backup
docker compose exec -T db sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < backups/crateplanner-<timestamp>.dump
docker compose start app backup
```

On a fresh server: bring up only the database (`docker compose up -d db`), restore as above, then start the rest.

- The dumps lie on the same server as the database. **Copy them to another place regularly**, for example `rsync -av <user>@<server>:/opt/crate-planner/backups/ ./cp-backups/`.
- They contain everything: users with password hashes, hashes of tokens, rendered PDFs, the logo and all orders. Protect them like the database.
- Try a restore on a spare machine once, before you need it.
- `docker compose down -v` deletes the database volume. Never use `-v` on the production stack.

## 9. Updates and releases

Versions follow Semantic Versioning. A release is a git tag `vX.Y.Z` that the release workflow (`.github/workflows/release.yml`) turns into

- a Docker image `ghcr.io/samu1921/crate-planner` for amd64 and arm64, tagged `X.Y.Z` and `X.Y` (and `latest` for stable releases; versions with a suffix such as `0.2.0-rc.1` only get their own tag), and
- a GitHub release with notes generated from the commit messages (the [CHANGELOG](../CHANGELOG.md) lists the same).

The workflow only runs after the tag matches the version in `package.json` and the whole CI is green. Maintainers publish with `npm run release -- X.Y.Z` (opens a release pull request) and `npm run release:publish` (tags the merged commit); see the README.

Update the server:

```bash
cd /opt/crate-planner
docker compose exec backup sh /usr/local/bin/backup.sh once     # back up first
git fetch --tags && git checkout vX.Y.Z                          # the new release: compose file and image belong together
nano .env                                                        # APP_IMAGE=ghcr.io/samu1921/crate-planner:X.Y.Z
docker compose pull --ignore-buildable && docker compose up -d   # migrations run on startup
curl -s http://127.0.0.1:3100/api/health
```

Without `APP_IMAGE`, use `docker compose up -d --build` instead of pulling. If the image is private, sign in once with `docker login ghcr.io` (a token with the `read:packages` scope). Always pin the exact version in `APP_IMAGE`; `latest` would update unnoticed on the next pull.

- **Migrations only move forward.** To go back to an older version after an update that changed the schema, restore the backup you took before the update, then start the older image.
- The `edge` proxy is updated separately (`docker compose pull && docker compose up -d` in `/opt/edge`); after a change of its Caddyfile, reload it.
- Automatic security updates cover the operating system, not the PostgreSQL, Gotenberg and Caddy images. Refresh them about once a month: `docker compose pull --ignore-buildable && docker compose up -d && docker image prune -f`. `postgres:18-alpine` follows minor releases only; a new PostgreSQL major version means dump and restore.

## 10. Health check and logs

```bash
curl -s https://getraenke.example.org/api/health   # {"status":"ok","db":"ok","pdf":"ok"}
docker compose ps                                  # app: healthy
docker compose logs -f app                         # application
docker compose logs gotenberg                      # PDF renderer
docker compose logs backup                         # backups
cd /opt/edge && docker compose logs -f caddy       # certificates, HTTPS
```

`/api/health` answers `503` only when the database is down. When `pdf` is `unavailable`, only the PDF is affected (the buttons and Claude's `render_order_pdf` answer `502 pdfRendererUnavailable`); the rest keeps working. The container health check polls this endpoint (it is kept out of the info log).

Troubleshooting:

- **The app does not start:** read `docker compose logs app`; configuration errors are listed all at once. Typical: `ADMIN_PASSWORD` shorter than 12 characters or set without `ADMIN_USERNAME`, `PUBLIC_URL` with a trailing path or query, `TRUST_PROXY` not `true`/`false`.
- **`network edge declared as external, but could not be found`:** `docker network create edge`.
- **No certificate:** does the DNS record point to this server, and are ports 80 and 443 open? Caddy retries by itself.
- **The PDF fails:** `docker compose logs gotenberg`; the service needs about 1 GB of memory.
- **Claude cannot connect:** is `PUBLIC_URL` the exact public https origin? Does `curl -si -X POST https://<host>/mcp` answer `401` with a `WWW-Authenticate` header? A `403` with `reason: origin` means the request came from an origin that is not allowed (`MCP_ALLOWED_ORIGINS`). Consent errors such as "This request has expired" mean the 10 minutes ran out: start the connection in Claude again.
- **Login works but the session is lost on reload:** the site is served over `http` while `PUBLIC_URL` says `https`, or the reverse; the `Secure` cookie flag follows `PUBLIC_URL`.

## 11. Security checklist

- [ ] Only SSH, 80/tcp, 443/tcp and 443/udp are reachable from outside; `DB_PORT` and `APP_PORT` stay bound to `127.0.0.1`; Gotenberg has no `ports:` entry.
- [ ] Remember that Docker bypasses ufw: no other stack publishes `0.0.0.0` ports you did not intend.
- [ ] `POSTGRES_PASSWORD` is long and random; `.env` has mode `600` and is not in git.
- [ ] `PUBLIC_URL` is the public `https` origin; Caddy sends HSTS.
- [ ] `ADMIN_PASSWORD` was at least 12 characters and is removed from `.env` after the first start (`ADMIN_USERNAME` may stay); the admin's own password is changed under **Account**.
- [ ] `TRUST_PROXY=true` only because the app is reachable only through the proxy. If the app port were exposed directly, clients could forge their address and dodge the rate limits.
- [ ] Each person has their own account with the lowest role that works (viewer, editor, admin); leavers are deleted.
- [ ] **Account → Connected apps** is reviewed now and then; connections of people who left are gone with their accounts.
- [ ] `MCP_ALLOWED_ORIGINS` is empty unless a browser-based client needs it.
- [ ] PDF links are random 32-byte bearer links (only their SHA-256 is stored): anyone who has one can download that PDF until it expires (`PDF_LINK_TTL_MINUTES`, default 60). Keep the lifetime short.
- [ ] Backups run, are copied off the server, contain sensitive data and are protected accordingly; a restore has been tested.
- [ ] Images (PostgreSQL, Gotenberg, Caddy, crate-planner) are refreshed monthly; the operating system updates itself.
- [ ] Container logs rotate (`daemon.json` above); SSH accepts keys only.
