<img src="apps/web/public/favicon.svg" alt="" width="64" height="64">

# crate-planner

[![CI](https://github.com/samu1921/crate-planner/actions/workflows/ci.yml/badge.svg)](https://github.com/samu1921/crate-planner/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/samu1921/crate-planner?include_prereleases)](https://github.com/samu1921/crate-planner/releases)

**English** · [Deutsch](README.de.md)

Drink ordering for the recurring events of a club: how many crates of what do we order for this year's Christmas party? crate-planner forecasts the quantities from what earlier editions really consumed (taken from the store's invoices), prints a one-page order sheet for the store, settles the invoice afterwards, and can be operated in a conversation with Claude.

What sets it apart:

- **A forecast that explains itself.** Quantities come from the billed consumption of past editions, not from gut feeling: newest editions weigh most, sold-out items are raised, the headcount and a buffer per category are applied, and the result is rounded up to whole crates. Every line shows the calculation behind it.
- **Brand- and size-independent history.** The assortment separates *what people drink* (variety, such as "Export" or "Cola Zero") from *what the store sells* (article with number, bottle size and crate size). When the store changes the brand or the crate size, the history stays valid.
- **Invoice settlement that learns.** The store's invoice is recorded line by line, checked (line totals, invoice total, package sizes), matched to articles and written back as consumption. A confirmed match is remembered for the next invoice.
- **A Claude connector.** Claude can plan the order, change quantities and settle invoices from a photographed invoice, using 18 tools over the Model Context Protocol (MCP) and your own login (OAuth 2.1). The server calls no AI API and holds no Anthropic key.
- **Made for a small club.** One container image plus PostgreSQL and a PDF renderer, three roles (viewer, editor, admin), an audit log of every data change (web or Claude; logins, password changes and the own language setting are not logged), German and English throughout.

> **Status:** version 0.1, feature complete for the club workflow described in the [requirements](docs/requirements.md). What is deliberately left out is listed in the [roadmap](docs/roadmap.md).

## Documentation

| Document | For whom | Contents |
|---|---|---|
| [Requirements](docs/requirements.md) | everybody | goals, functional and non-functional requirements, explicit non-goals |
| [Features](docs/features.md) | club members | a tour of the web app and of typical conversations with Claude |
| [Architecture](docs/architecture.md) | developers | repository layout, domain library, forecast algorithm, invoice pipeline, auth, OAuth, MCP, data model |
| [HTTP API](docs/api.md) | developers | REST endpoints, OAuth endpoints, MCP tools, error codes |
| [Deployment](docs/deploy.md) | operators | server layout with a shared Caddy, environment variables, backups, updates, connecting Claude, security checklist |
| [Roadmap](docs/roadmap.md) | everybody | what v1 contains, what is left out, ideas |

Every document exists in English and German.

## Quick start

You need Docker with **Docker Compose 2.24 or newer** (the local override uses `!override`, which older versions do not know). The app joins an external Docker network called `edge`, which a reverse proxy uses to reach it. Create it once per machine:

```bash
docker network create edge
cp .env.example .env     # then set POSTGRES_PASSWORD and ADMIN_PASSWORD (at least 12 characters) before the first start
docker compose up -d
```

The first start builds the image, which takes a few minutes. Then open <http://localhost:3100> (the app listens on the loopback interface only) and sign in with `ADMIN_USERNAME` / `ADMIN_PASSWORD` from `.env`. Health check: <http://localhost:3100/api/health>. `ADMIN_PASSWORD` is only needed to create the first admin, so set it before the first start; you can remove it from `.env` afterwards, and `ADMIN_USERNAME` may stay. If the admin does not exist yet and no password is set, the app logs a warning (`docker compose logs app`) and starts without creating it. A password without a username is rejected.

Four services run: `db` (PostgreSQL 18), `app` (server and web UI), `gotenberg` (renders the PDF, internal network only) and `backup` (periodic `pg_dump`).

### Standalone or local use (own Caddy)

Without a shared reverse proxy, add the local override. It replaces the external network with a private one and starts a Caddy next to the app:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d
```

The app is then on <http://localhost:8081> (`HTTP_PORT`); set `PUBLIC_URL` to `http://localhost:${HTTP_PORT}` (8081 by default) so that links and OAuth use that address. Set `SITE_ADDRESS` to a domain and `HTTP_PORT`/`HTTPS_PORT` to `80`/`443` to let that Caddy fetch a certificate. For a server that hosts several apps, use the shared edge proxy described in the [deployment guide](docs/deploy.md) instead.

### Example data

The repository ships an anonymised sample club (suppliers, assortment, two events, three editions with invoices) to try the app. The importer is idempotent. The primary way is to pipe the file into the running container, which needs no database URL on the host:

```bash
docker compose exec -T app node dist/seed.js - < data/seed.example.json
docker compose exec -T app node dist/seed.js - < data/seed.local.json   # your own data, listed in .gitignore, never committed
```

The import writes into the existing club and overwrites the club settings (name, orderer, order number prefix …) with the ones from the file. It creates no users.

From a checkout, `npm run seed:example` and `npm run seed:local` do the same from the host (after `npm install`). They, like `npm run dev`, read `DATABASE_URL` from `.env`, which points to the compose database on `127.0.0.1:5433`; the password in it must match `POSTGRES_PASSWORD`.

## Connect Claude

Claude reaches the app over the public internet, so the app needs a public HTTPS address (see the [deployment guide](docs/deploy.md)). In Claude open **Settings → Connectors → Add custom connector** and enter

```
https://getraenke.example.org/mcp
```

(replace the host with your own). Claude opens the consent page of the app, you sign in with your club account and click **Allow access**. A viewer can only ever grant read access; editors and admins can also let Claude change data. You can end the access any time under **Account → Connected apps**. Example conversations are in the [feature tour](docs/features.md#claude).

## Development

```bash
npm install
docker compose up -d db   # database only, on 127.0.0.1:5433
npm run dev               # server (tsx watch, :3000) + Vite (:5173, proxies /api, /oauth, /.well-known and /mcp to :3000)
```

The web UI is on <http://localhost:5173>. The server reads `.env` in the repository root; the password in its `DATABASE_URL` must match `POSTGRES_PASSWORD`. The compose `gotenberg` service publishes no port, so the PDF button needs a renderer you can reach: for example `docker run --rm -p 3001:3000 gotenberg/gotenberg:9.12.0-chromium` and `GOTENBERG_URL=http://localhost:3001 npm run dev` (pass it in the shell rather than in `.env`, which compose reads as well).

The code is organised as npm workspaces: `packages/domain` (pure logic), `packages/i18n` (message catalogs), `apps/server` (Fastify API, OAuth, MCP, PDF), `apps/web` (Vue app); details in the [architecture](docs/architecture.md#1-repository-and-stack).

| Command | Purpose |
|---|---|
| `npm run dev` | Server and Vite dev server |
| `npm test` | All tests (Vitest). The server tests need PostgreSQL and are skipped with a warning without it: set `TEST_DATABASE_URL`, or start the compose `db` (the tests then use a database named like `DATABASE_URL` plus `_test`) |
| `npm run typecheck` | Type-check all workspaces |
| `npm run build` | Build the web app and the server |
| `npm run e2e` | Click through the whole workflow in a real browser (Playwright in the official Docker image). Needs the stack running and seeded with `data/seed.example.json`, and `ADMIN_PASSWORD` in the environment or in `.env`; the base URL is `BASE` (default `http://localhost:3100`). Screenshots go to `e2e/screenshots/` |
| `npm run seed:example` | Import the anonymised sample club |
| `npm run seed:local` | Import `data/seed.local.json` |
| `npm run db:generate -w @crate-planner/server` | Generate a migration from the Drizzle schema |
| `npm run release -- 0.2.0` | Prepare a release as a pull request (see below) |
| `npm run release:publish` | Tag and publish after that pull request is merged |

Every push and pull request runs the [CI](.github/workflows/ci.yml): type check, all tests against PostgreSQL, build, a Docker image build, validation of both compose setups and the browser walkthrough (`npm run e2e`). The release workflow reuses the same CI.

### Releases

Versions follow [Semantic Versioning](https://semver.org/). A release reaches `main` through a pull request like every change:

1. `npm run release -- 0.2.0` on an up-to-date `main` runs type check and tests, sets the version in every package, writes the [CHANGELOG](CHANGELOG.md) from the commit messages, commits `chore(release): v0.2.0` on the branch `release/v0.2.0` and pushes it.
2. Open the pull request from the link it prints, check the changelog and merge once CI is green.
3. `npm run release:publish` tags the merged release commit and pushes the tag. The [release workflow](.github/workflows/release.yml) then runs the CI again, publishes the Docker image `ghcr.io/samu1921/crate-planner` (amd64 and arm64; tags `0.2.0` and `0.2`) and creates the GitHub release.

Versions with a suffix such as `0.2.0-rc.1` become pre-releases and get only their own tag.

## Contributing

- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), for example `feat(domain): add substitute factor`. The changelog is generated from them.
- Code, comments and documentation are in English. Every visible string of the web app and the PDF goes into the catalogs under `packages/i18n/locales/de/` and `packages/i18n/locales/en/` (`npm test` fails if keys, placeholders or plural forms differ, or if a `.vue` file contains a hardcoded string).
- Business rules belong in `packages/domain` (pure, no I/O, tested) or in the services of the server, never in routes, tools or components.
- API changes go into [docs/api.md](docs/api.md), user-visible changes into the [features](docs/features.md), always in both languages.

## License

[GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0-or-later). You may use, modify and host crate-planner, also commercially. If you distribute a modified version or offer it to others over a network, you must publish its source code under the same license.
