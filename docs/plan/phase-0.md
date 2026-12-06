# crate-planner – Phase 0 plan

Status: **approved 2026-12-06** with the defaults (see §6). This document, together with the contract files below, is
what implementation subagents build against.

| Contract | File |
|---|---|
| Domain types | [`packages/domain/src/types.ts`](../../packages/domain/src/types.ts) |
| Domain function signatures | [`packages/domain/src/api.ts`](../../packages/domain/src/api.ts) |
| DB schema (Drizzle) | [`apps/server/src/db/schema.ts`](../../apps/server/src/db/schema.ts) |
| MCP tools (names, descriptions, annotations, zod in/out) | [`apps/server/src/mcp/contract.ts`](../../apps/server/src/mcp/contract.ts) |
| REST API, OAuth endpoints, error codes, internal interfaces | [`api-contract.md`](api-contract.md) |
| i18n conventions | [`i18n.md`](i18n.md) |
| Implementer agent (Sonnet) | [`.claude/agents/implementer.md`](../../.claude/agents/implementer.md) |

The contract files typecheck (TypeScript 6.0, zod 4.6, drizzle-orm 0.45), and every MCP input/output schema converts to
JSON Schema.

---

## 1. Verified external facts (checked 2026-12-05)

| Topic | Finding | Consequence |
|---|---|---|
| MCP spec | Latest revision **2026-07-28**: stateless, no `initialize`, no `Mcp-Session-Id`, GET stream removed; 2025-11-25 and older are "legacy". DCR is **deprecated** in favour of Client ID Metadata Documents (CIMD), still allowed. PRM (RFC 9728) MUST, `resource` param (RFC 8707) MUST, audience check MUST, PKCE S256, rotating refresh tokens for public clients, `Origin` validation MUST. | Serve both eras. Support **CIMD and DCR**. Bind tokens to `${PUBLIC_URL}/mcp`. |
| MCP TS SDK | **v2.4.0** (`@modelcontextprotocol/server`, `@modelcontextprotocol/node`), zod ^4.2. `createMcpHandler(factory)` serves 2026-07-28 clients and, by default (`legacy: 'stateless'`), 2025-era clients without sessions. Fastify: `toNodeHandler(handler)(request.raw, reply.raw, request.body)`, auth via `request.raw.auth` → `ctx.http.authInfo`. The SDK **does not issue tokens**: AS helpers are frozen in `server-legacy` and not recommended. | Mount `/mcp` in the existing Fastify app. Build our own small OAuth 2.1 AS in the server (no external IdP: it has to be one container next to draw-and-play). Per-request factory builds an `McpServer` with only the tools the token's effective scopes allow. |
| Claude custom connectors | Streamable HTTP (SSE deprecated). Auth spec versions 2025-03-26/06-18/11-25; DCR and CIMD supported by default; callback `https://claude.ai/api/mcp/auth_callback`; Claude Code uses `http://localhost:<port>/callback` (port-agnostic loopback). Token endpoint must take form-urlencoded; refresh is supported (reactive on 401 and proactive). **Public HTTPS on port 443**, traffic from `160.79.104.0/21`. Tools must declare `title`, `readOnlyHint`, `destructiveHint`. Result limit ~150k chars, 240 s per call. Available on Free (1 connector), Pro, Max, Team, Enterprise, incl. mobile apps. **Custom connectors cannot use MCP file transfers.** | PDF is delivered as a **short-lived signed link in the tool result text**. Every tool has the annotations. |
| Gotenberg | **v9** (`gotenberg/gotenberg:9`, `-chromium` variant without LibreOffice), port 3000, `POST /forms/chromium/convert/html` with `files` (index.html + assets by bare name), `paperWidth/paperHeight` (`210mm`/`297mm`), margins, `printBackground`, `preferCssPageSize`; `GET /health`. Hardening: `--chromium-disable-javascript`, `--chromium-deny-private-ips`, `API_DISABLE_DOWNLOAD_FROM`, `WEBHOOK_DISABLE`, short `--api-timeout`; runs as uid 1001, ≥512 MiB. | Gotenberg on the internal network only, chromium variant, JS disabled, logo passed as a file. |

---

## 2. Architecture and key decisions

- **Monorepo as draw-and-play**: `packages/domain` (pure logic), `packages/i18n` (catalogs + formatter, new),
  `apps/server` (Fastify 5, Drizzle, PostgreSQL 18, zod 4, argon2, cookie sessions, rate limit, MCP, OAuth, PDF),
  `apps/web` (Vue 3, Vite, Pinia, vue-router, vue-i18n, lucide). npm scope `@crate-planner/*`. Same tooling
  (TypeScript 6.0, Vitest, tsup, drizzle-kit, Playwright image for e2e, git-cliff releases, Dependabot).
- **One service layer** for REST and MCP; routes and tools are thin adapters. Every write goes through a service that
  takes an `Actor` (user, club, role, channel) and writes an `audit_log` row (web vs. MCP, OAuth client).
- **Units**: volumes in millilitres, money in cents, everywhere internally (spec said `volume_l`; integers avoid float
  drift such as 6.000000001 l → 7 bottles). The API/MCP expose `volumeMl` and computed litres for display.
- **Order lines** carry `suggested_packages` (last applied forecast) next to `ordered_packages`, so the UI shows
  suggestion vs. final value; `manual_override` lines survive re-applying a suggestion; `origin` records
  suggestion/manual/invoice/assumed. Sold-out is automatic (`consumed ≥ ordered × units/package`, only when
  ordered > 0) unless set by hand (`sold_out_manual`).
- **One article per variety per edition** in the forecast (e.g. Cola Zero either 24 × 0.33 or 12 × 0.5, not both).
  Manual order lines may still list more than one.
- **Varieties without bottle size** in their names ("Export", "Cola Zero"), because sizes change between years
  (Cola Zero 0.33 → 0.5 PET) and that must not break the history. Size lives on the article.
- **Editions** get `handover` (`delivery`|`pickup`), `handover_at`, `return_at`, a `version` for optimistic locking
  (web and Claude editing at the same time), `order_assumed` (history quality flag), and one supplier per edition.
  One edition per event and year.
- **Order number** `${prefix}-${YYYYMMDD of order date}` (prefix per club, default `AB`), `-2` … on collision; set when
  the status moves to `ordered`, editable.
- **PDF**: HTML/CSS template rendered server-side with the shared catalogs, sent to Gotenberg with the logo as a file.
  Web: `GET /api/editions/:id/pdf` renders on demand. MCP: `render_order_pdf` renders, stores the bytes in
  `rendered_documents` and returns `${PUBLIC_URL}/api/documents/<random token>` (token hashed in DB, default TTL
  **60 min**, `PDF_LINK_TTL_MINUTES`). Expired rows are purged on access and hourly.
- **OAuth**: own AS inside the app (tables `oauth_*`), opaque tokens (hash stored, like sessions), access 1 h, refresh
  60 days with rotation and reuse detection; consent screen is a SPA page `/connect/:requestId` behind the normal
  login; consent remembered per user and client, revocable under Account → Connected apps. Scopes `club:read`,
  `club:write`; viewers can only ever get `club:read`. CIMD documents are fetched with an SSRF guard (https only,
  public IPs only, 5 s, 10 kB, cached ≤ 24 h).
- **Locale**: UI default `de`; per user; PDF per render; MCP summaries and trace sentences in the user's locale; tool
  descriptions English.
- **Deployment**: no host ports 80/443. `app` joins `internal` (db, gotenberg) and the external `edge` network
  (`EDGE_NETWORK`, default `edge`); optional `127.0.0.1:${APP_PORT}` binding. `docker-compose.local.yml` adds its own
  Caddy for standalone/local use. `docs/deploy.md` documents a shared `edge` Caddy stack serving both apps, with the
  migration of draw-and-play (whose compose currently binds 80/443 with its own `proxy`).

### Forecast algorithm, as it will be implemented

1. Per settled edition: litres per variety = Σ consumed units × volume. Sold-out varieties are raised by
   `soldOutBumpPercent` (lower bound). Basis = own event's last N settled editions; none → reference event.
2. Category litres: weighted mean (newest first, weights 3/2/1 renormalised to the editions available), floored at the
   newest value (`floorAtLatest`).
3. Headcount: if every used edition and the target have a headcount, per-head values are averaged and scaled;
   otherwise absolute. Reference event basis: scaled by headcount ratio. Then `demandFactor` (e.g. 1.1).
4. Variety shares per category: weighted litres share over the same editions. Removed variety → substitute × factor
   (rest of the share is dropped if factor < 1), else proportionally to the remaining varieties. Added variety →
   reference-event share, else `initialSharePercent`, else **`needsInput`** (the engine never guesses); others scaled
   down. A whole new category (juice at Weihnachtsfeier) → `categoryDemandUnknown`, needs `manualPackages`.
5. + category buffer → litres per article → ceil(packages) with a 1e-9 tolerance, at least 1 per selected article
   (articles with 1 bottle per package are therefore rounded to bottles).
6. Structured trace per category and line; `describe*` renders it in the user's locale.

### Sanity check against the seed data (simulated with this algorithm)

Weihnachtsfeier 2026, same headcount, 25 % buffer, basis 2025 (weight 3) and 2024 (weight 2). Sold out:
Cola Zero 2025 (12 of 12) and red wine 2024 (6 of 6); both are detected automatically from order vs. invoice.

| Category | Base l | Target l | Article → packages (expected) |
|---|---|---|---|
| Bier | 36.1 | 45.1 | Export 81 % → **4** (4) · Pils 19 % → **2** (2) |
| Cola & Mix | 35.4 (latest, incl. sold-out bump) | 44.3 | Coca-Cola → **2** (2) · Cola Zero 12 × 0.5 → **2** (2) · Cola Mix → **3** (3) |
| Limonade & Schorle | 17.4 (latest) | 21.8 | Fanta → **1** (1) · Zitronenlimonade → **1** (1) · Apfelschorle → **2** (2) |
| Wasser sprudelnd | 21.5 (latest) | 26.9 | **3** (3) |
| Wasser still | 11.1 | 13.9 | Krumbach Naturelle 20 × 0.5 → **2** (2) |
| Wein | 9.4 | 11.8 | rot → **6** (~6) · weiß → **4** (~6) · rosé → **3** (~4) |

All crate items match exactly. **Wine comes out lower than your estimate** (white 4 vs. ~6, rosé 3 vs. ~4); see open
question Q1. The test will assert the crate items exactly and wine within tolerances.

---

## 3. Seed data plan

- `data/seed.local.json` (gitignored) holds the real club data; `data/seed.example.json` (committed) has the same
  structure with anonymised names. `npm run seed:local [-- path]` imports idempotently (upsert by name/article no.
  within the club). Invoices in the seed go through the real invoice service (record → match → apply), so the import
  exercises the pipeline. Test fixtures in `packages/domain` use the same quantities with anonymised club/supplier/person
  names (drink brands stay).
- Categories (buffer 25 %): Bier · Cola & Mix · Limonade & Schorle · Wasser sprudelnd · Wasser still · Wein · Saft.
- Articles derived from the invoices (supplier Getränke Muster). *Assumed* = package size not printed on any invoice:

| Art. no. | Article | Variety | Size | Per package |
|---|---|---|---|---|
| 620 | Wasseralfinger Spezial | Export | 0.5 | 20 |
| 536 | Kaiser Export | Export | 0.5 | 20 |
| 1883 | Kaiser Kellerpils | Pils | 0.33 | 20 |
| 639 | Wasseralfinger Pils | Pils | 0.33 | 20 *assumed* |
| 538 | Glorietta Cola Mix | Cola Mix | 0.5 | 20 |
| 732 | Frucade Cola Mix | Cola Mix | 0.5 | 20 |
| 7020 | Coca-Cola | Cola | 0.33 | 24 |
| 745 | Coca-Cola Zero Zucker PET | Cola Zero | 0.5 | 12 |
| – | Coca-Cola Zero 0,33 | Cola Zero | 0.33 | 24 *assumed* (only for the Herbstkonzert 2026 order) |
| 7022 | Fanta Orange | Fanta | 0.33 | 24 (you) |
| 540 | Glorietta Apfelschorle | Apfelschorle | 0.5 | 20 |
| 68005 | Eisvogel Apfelschorle Glas | Apfelschorle | 0.5 | 20 *assumed* |
| 67005 | Eisvogel Zitronenlimonade Glas | Zitronenlimonade | 0.5 | 20 *assumed* |
| 33105 | Wildbadquelle Classic | Mineralwasser | 0.5 | 20 |
| 7605 | Krumbach Classic PET | Mineralwasser | 0.5 | 20 |
| 177 | Naturparkquelle Naturelle PET | Stilles Wasser | 1.0 | 12 |
| 7405 | Krumbach Naturelle PET | Stilles Wasser | 0.5 | 20 |
| 10126 | Willy Schwarzriesling Samtrot Nordheim | Wein rot | 1.0 | 1 |
| 10116 | Willy Schwarzriesling Weißherbst Nordheim | Wein rosé | 1.0 | 1 |
| 1021 | Stettener Heuchelberg Riesling (Gefako) | Wein weiß | 1.0 | 1 |
| 10111 | Willy Riesling Nordheim Sonntagsberg | Wein weiß | 1.0 | 1 |
| – | Orangensaft 1,0 l | Orangensaft (Saft) | 1.0 | 6 *assumed* |

- Order lines are mapped to the article the store actually invoiced for that variety in the same year (2024 order
  "Stilles Mineralwasser 0.5 l × 2" → Naturparkquelle 12 × 1.0, "Cola Zero 0.33 × 1" → 745; Zitronenlimonade 2024 was not
  invoiced → 67005). **Weihnachtsfeier 2025** order = 2024 quantities on the 2025 articles, `order_assumed = true`,
  `origin = assumed`. Both Weihnachtsfeier editions: `settled`, headcount empty, 2024 handover `pickup`.
- **Herbstkonzert 2026**: event 2026-11-14, Gemeindehalle Beispielstadt, order AB-20261101 of 2026-11-01, status
  `delivered` (event is past, invoice pending); articles as in the latest invoices.
- Known data bias, documented, not corrected: 2024 billed beer/water only in full crates, so 2024 beer/water consumption
  is an upper bound (it carries the lower weight).

---

## 4. Phases and workstreams

Each workstream runs as the `implementer` agent (Sonnet). Parallel agents own disjoint paths. **Dependencies are
installed by me before a phase starts** (agents must not touch `package.json`/lockfile; they report missing deps).
Parallel agents that run server integration tests each get their own database (`TEST_DATABASE_URL=…_test_<agent>`).
After every agent: I review the diff (contracts, no hardcoded strings, meaningful tests), fix or send back; at the end
of each phase: `npm run typecheck`, `npm test`, `npm run build`, `docker compose up` smoke test, one commit per phase.

| Phase | Workstream (agent) | Owns | Depends on |
|---|---|---|---|
| **1 Foundation** | **1A** scaffold + server core: workspaces, tsconfig, `packages/domain` + `packages/i18n` skeletons (formatter + check script), server config/app/errors/db client/migration from `schema.ts`, auth (login, sessions, password), users + roles, club settings, health, test setup, minimal Vue shell (login, layout, language switch), seed importer (master data + orders) | root config, `packages/*`, `apps/server`, `apps/web`, `data/seed.example.json` | contracts |
| | **1B** ops (parallel): Dockerfile, `docker-compose.yml` (db, app, gotenberg, backup; `internal` + external `edge`), `docker-compose.local.yml` (Caddy), `docker/`, `.env.example`, CI, release workflow, Dependabot, release script, cliff | `Dockerfile`, compose files, `docker/`, `.github/`, `scripts/`, `.env.example`, `cliff.toml`, ignore files | script names fixed in brief |
| | me: `data/seed.local.json`, review, smoke test | | 1A, 1B |
| **2 Domain** | **2A** forecast + history + describe + format, incl. sanity test | `packages/domain/src/{forecast,history,describe,format}*`, fixtures | `types.ts`, `api.ts` |
| | **2B** invoice parse/validate/match/aggregate, tests with both real invoices | `packages/domain/src/invoice/**` | same |
| **3 API + PDF** | **3A** services + REST routes + integration tests; seed import of invoices via the service | `apps/server/src/{services,routes}/**` (not `routes/pdf.ts`), `apps/server/test/**` | Phase 2 |
| | **3B** PDF template, Gotenberg client, document links, `routes/pdf.ts`, `pdf.*` catalogs; test with mocked and (if reachable) real Gotenberg; PNG previews de/en for my review | `apps/server/src/pdf/**`, `routes/pdf.ts`, `packages/i18n/locales/*/pdf.json` | schema |
| **4 MCP + OAuth** | **4A** OAuth AS, PRM, consent API + consent page + Account → Connected apps; tests for PKCE, DCR, CIMD (mocked fetch), refresh rotation/reuse, audience, role downgrade | `apps/server/src/oauth/**`, `routes/oauth.ts`, `apps/web/src/views/ConnectView.vue`, `connect.json` catalogs | Phase 1 |
| | **4B** MCP server on SDK v2: per-request factory filtered by scope, handlers on services, summaries via i18n, errors; e2e integration test over HTTP with the SDK client: create edition → suggest → apply → render PDF → record invoice → confirm mapping → apply | `apps/server/src/mcp/**` (not `contract.ts`), `mcp.json` catalogs | Phase 3, `verifyAccessToken` signature |
| | me: manual test with Claude (connector against a tunnel/staging URL) | | 4A, 4B |
| **5 Web UI** | **5A** app shell, router, stores, API client, shared components (first, alone) | `apps/web/src/{App.vue,router.ts,stores,lib,components/ui}` | Phase 3 |
| | **5B** dashboard, edition page (facts, lines suggestion vs. final + explanation, consumption, PDF, history), invoice review | edition/invoice views + their catalogs | 5A |
| | **5C** assortment admin, events, users, club settings, account | admin views + their catalogs | 5A |
| **6 Hardening** | **6A** Playwright e2e walkthrough with screenshots | `e2e/**` | Phase 5 |
| | **6B** docs EN + DE (README, requirements, architecture, api, deploy incl. shared Caddy, roadmap) | `docs/**` (not `docs/plan`), `README*` | Phase 5 |
| | **6C** final review by a fresh Sonnet agent that has not seen the implementation (docs vs. behaviour, tests vs. requirements) → I fix findings | read-only | 6A, 6B |

---

## 5. Open questions

**Q1 – Wine in the sanity check.** With the algorithm as specified, Weihnachtsfeier 2026 wine comes out as red 6 /
white 4 / rosé 3 bottles, versus your estimate ~6 / ~6 / ~4. (Every crate item matches exactly.) Options:
  a) *(recommended)* keep the algorithm; the test allows white 4–6 and rosé 3–4. Unopened bottles go back anyway, and
     you can edit the lines by hand (a higher wine buffer doesn't fit either: 50 % gives 8 / 4 / 3);
  b) add an optional per-category **minimum extra bottles per article** (e.g. wine +2 → 8 / 6 / 5);
  c) you tell me the rule behind your estimate and I encode that.

**Q2 – Herbstkonzert 2026 wine "1 / 2 / 1".** Cartons of 6 bottles (6 / 12 / 6 bottles), or single bottles?
*Assumption if you don't answer: cartons of 6 × 1.0 l, stored as 6 / 12 / 6 bottles of the bottle articles.*

**Q3 – Edge network vs. "`docker compose up` on a clean machine".** An `external: true` network must exist before
`up` (I checked: Compose refuses a same-named network it did not create unless it is declared external). Recommended:
the default compose uses the external `edge` network and the README starts with `docker network create edge`. The
standalone command is `docker compose -f docker-compose.yml -f docker-compose.local.yml up`, where the override
creates its own network and Caddy. Is that one extra command acceptable for the DoD?

**Q4 – Public hostname for the connector.** Claude needs the MCP endpoint on public HTTPS port 443. Which subdomain
(e.g. `getraenke.<club-domain>`), and can I assume draw-and-play's server has DNS for it? (Only needed for `docs/deploy.md`
examples and the Phase 4 manual test; the code takes `PUBLIC_URL`.)

**Q5 – Headcounts.** Do you know the Weihnachtsfeier 2024/2025 headcount? With a number, "10 % more people" becomes a
headcount (per-head scaling). Without one, Claude passes `demandFactor: 1.1`; both work.

**Q6 – Smaller defaults (I'll proceed with these unless you object):** PDF link valid 60 min · order number prefix
`AB` · standard note "Ungeöffnete Kisten werden zurückgegeben." / "Unopened crates will be returned." · admin
creates users (no self-signup) · open dynamic client registration (consent still needs a club login) · name stays
`crate-planner` · license AGPL-3.0-or-later like draw-and-play.

---

## 6. Decisions (approved 2026-12-06, defaults accepted)

- **Q1:** algorithm unchanged; sanity test asserts crate items exactly, wine red 5–7, white 4–6, rosé 3–4.
- **Q2:** Herbstkonzert 2026 wine "1 / 2 / 1" = cartons of 6 × 1.0 l → 6 / 12 / 6 bottles of the bottle articles.
- **Q3:** default compose joins the external `edge` network; README starts with `docker network create edge`;
  standalone: `docker compose -f docker-compose.yml -f docker-compose.local.yml up`.
- **Q4:** no hostname yet; docs use `getraenke.example.org`, code reads `PUBLIC_URL`.
- **Q5:** no headcounts; seed leaves them empty, "10 % more" = `demandFactor: 1.1`.
- **Q6:** all defaults as listed.

---

## 7. Runtime contract (Phase 1, shared by server and ops)

**Environment variables read by the server** (`apps/server/src/config.ts`):

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | – (required) | Postgres connection |
| `HOST` / `PORT` | `0.0.0.0` / `3000` | listen address |
| `LOG_LEVEL` | `info` | pino level |
| `PUBLIC_URL` | `http://localhost:3000` | external base URL (OAuth issuer, MCP resource `${PUBLIC_URL}/mcp`, PDF links); no trailing slash |
| `TRUST_PROXY` | `false` | `true` behind Caddy (client IP for rate limits, `Secure` cookies) |
| `WEB_DIST` | empty | built SPA directory; empty = not served (dev) |
| `MIGRATIONS_DIR` | `../drizzle` next to `dist` | Drizzle migrations, applied on startup |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | empty | first admin, created on startup if missing (password ≥ 12 chars); never changed afterwards |
| `CLUB_NAME` / `CLUB_SHORT_NAME` | `Mein Verein` / `Verein` | club created on startup when the database has none (the admin belongs to it) |
| `SESSION_TTL_HOURS` | `720` | login session lifetime (30 days, sliding) |
| `GOTENBERG_URL` | `http://gotenberg:3000` | PDF renderer |
| `PDF_LINK_TTL_MINUTES` | `60` | lifetime of signed PDF links |
| `MCP_ALLOWED_ORIGINS` | empty | extra allowed `Origin` values for `/mcp`, comma-separated |

**Compose-only variables** (`.env.example`): `POSTGRES_DB/USER/PASSWORD` (default db/user `crateplanner`), `DB_PORT`
(default **5433**, bound to 127.0.0.1, because draw-and-play already uses 5432 on the same host), `APP_PORT` (default
**3100**, bound to 127.0.0.1), `EDGE_NETWORK` (default `edge`), `APP_IMAGE`, `BACKUP_INTERVAL_MINUTES`,
`BACKUP_KEEP_DAYS`, `BACKUP_DIR`; local override only: `SITE_ADDRESS`, `HTTP_PORT` (8081), `HTTPS_PORT` (8444).

**Services**: compose project `crate-planner`; `db` (postgres:18-alpine), `app`, `gotenberg`
(`gotenberg/gotenberg:9-chromium`, hardened flags from §1, internal only), `backup`. Networks: `internal` (all) and the
external `${EDGE_NETWORK}` (`app` only, with the network alias **`crate-planner`** so a shared Caddy can address it as
`crate-planner:3000` without colliding with draw-and-play's `app`).

**Server build outputs** (`tsup`): `dist/index.js` (server) and `dist/seed.js` (seed CLI: `node dist/seed.js <path|->`,
`-` = stdin). Migrations in `apps/server/drizzle/`, copied to `/app/drizzle` in the image. Health: `GET /api/health`.

**Root scripts**: `dev`, `build`, `test`, `typecheck`, `seed:local`, `seed:example`, `release`, `release:publish`
(+ `e2e` in Phase 6). CI runs `npm ci`, `npm run typecheck`, `npm test` (with a Postgres 18 service,
`TEST_DATABASE_URL`), `npm run build`, `docker build`.
