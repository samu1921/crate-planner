# Architecture

**English** · [Deutsch](architecture.de.md)

How crate-planner is built and why. For the individual endpoints see the [HTTP API](api.md), for running it see the [deployment guide](deploy.md), for what it must do see the [requirements](requirements.md).

## 1. Repository and stack

```mermaid
flowchart LR
  subgraph clients [Clients]
    B[Browser: Vue SPA]
    C[Claude: custom connector]
  end
  subgraph edge [Docker network edge]
    P[Caddy: HTTPS, host routing]
  end
  subgraph stack [crate-planner compose project, network internal]
    A[app: Fastify server<br/>REST, OAuth, MCP, static SPA]
    G[gotenberg: Chromium to PDF]
    D[(PostgreSQL 18)]
    K[backup: pg_dump loop]
  end
  B -- HTTPS --> P
  C -- "HTTPS /mcp, /oauth" --> P
  P -- "crate-planner:3000" --> A
  A --> D
  A -- "HTML + logo as files" --> G
  K --> D
```

| Path | Contents |
|---|---|
| `packages/domain` | The pure business logic: types, forecast engine, forecast explanation, order history, invoice parsing, validation, matching and aggregation, order number and package label formatting. No I/O, no Node APIs, no clock. Consumed as TypeScript source. |
| `packages/i18n` | The message catalogs (`locales/de/<namespace>.json`, `locales/en/<namespace>.json`), a small formatter compatible with the vue-i18n syntax subset, `translator(locale)` for the server, and the CI check script. |
| `apps/server` | Fastify 5 server: REST routes, services, Drizzle ORM schema and migrations, sessions, OAuth 2.1 authorization server, MCP endpoint, PDF rendering, seed importer. Also serves the built web app. |
| `apps/web` | Vue 3 + Vite + Pinia + vue-router + vue-i18n single-page app. |
| `docker/` | Local Caddyfile, backup script, and an example shared edge proxy (`docker/edge/`). |
| `e2e/` | Playwright walkthrough of the whole workflow. |
| `scripts/` | The release script. |

Stack: Node 22, TypeScript 6 (strict, ESM), Vitest, npm workspaces, Fastify 5, Drizzle ORM, PostgreSQL 18, zod 4, Vue 3, the MCP TypeScript SDK v2, Gotenberg 9, Caddy 2. Every workspace package is `@crate-planner/<name>`.

**One image.** The `Dockerfile` builds the web app and the server (`tsup`; the workspace packages are bundled in) and ships `dist/index.js` (server), `dist/seed.js` (seed CLI), the Drizzle migrations and the built web app in one `node:22-alpine` image. Migrations run on every start.

**Language-neutral core.** The domain library and the API answer with stable codes (`versionConflict`, `invoiceUnmatched` …), never prose. The web app translates them; the MCP error texts are English sentences addressed to the model.

## 2. Domain purity

`packages/domain` is deliberately free of I/O: no database, no `fetch`, no `Date.now()`, no randomness. Dates and the current time come in as arguments, results are plain data. That is what makes the forecast and the invoice pipeline testable with plain fixtures, reproducible, and reusable (the server runs them, the web app only displays their results).

| Module | Purpose |
|---|---|
| `types.ts` | All domain types and the defaults (`DEFAULT_FORECAST_PARAMS`). A contract file: other workspaces build against it. |
| `forecast.ts`, `forecast/stats.ts` | The three-level forecast (category litres, variety shares, packages) and its statistics helpers. |
| `describe.ts` | Renders the structured forecast trace as sentences with message keys from the catalogs, numbers via `Intl`. |
| `history.ts` | Turns settled editions into forecast observations, builds the per-event history table, the sold-out rule. |
| `invoice/parse.ts`, `hint.ts` | Package text ("20 x 0,50 l") to units and volume, name normalisation, deposit detection, decimal amounts to cents. |
| `invoice/match.ts` | Alias, article number and fuzzy matching. |
| `invoice/validate.ts` | Arithmetic and plausibility checks. |
| `invoice/aggregate.ts` | Matched lines to bottles per article. |
| `format.ts` | Package labels, order numbers. |
| `api.ts` | The function signatures that the rest of the code builds against. |

The server turns database rows into domain inputs (for example `toHistoryEdition`) and domain outputs back into rows; the engine never sees the database.

## 3. Service layer shared by REST and MCP

Business rules live in exactly two places: the domain library and the services in `apps/server/src/services/`. REST routes and MCP tools are thin adapters:

```mermaid
flowchart LR
  W[Web app] --> R[REST routes<br/>session cookie]
  CL[Claude] --> M[MCP tools<br/>OAuth access token]
  R --> S[Services<br/>authorise, validate, transact, audit]
  M --> S
  S --> DOM[packages/domain]
  S --> DB[(PostgreSQL)]
  S --> PDF[PDF renderer]
```

- **One input vocabulary.** The REST bodies are the tool input schemas from `apps/server/src/mcp/contract.ts` (zod); the routes only translate `eventId`/`supplierId`/`articleId` to the tools' `event`/`supplier`/`article` references. A reference accepts the uuid or the exact name (case-insensitive); an unknown or ambiguous name is `unknownRef` or `ambiguousRef` with the candidates.
- **Every write takes an `Actor`** (user, club, role, language, channel `web` or `mcp`, OAuth client) and checks the role itself (`assertRole`), so a service is safe no matter who calls it.
- **Every write is one transaction** that also writes the `audit_log` row, so a rolled-back change leaves no entry.
- **Views are shared:** the edition, invoice and forecast views the services return are the tools' output schemas plus ids and sort keys the UI needs.
- The REST error handler and the MCP error mapper turn `ApiError(status, code, details)` into a JSON error or into an `isError` tool result with an actionable sentence ("versionConflict: The edition changed (now version 5). Call get_edition and retry with expectedVersion 5.").

## 4. Data model

Money is stored in integer cents, volumes in integer millilitres, timestamps with time zone, calendar dates as `date`. Every club-owned table has a `club_id` and every query filters by it. Master data that is referenced cannot be deleted (`restrict`), which surfaces as `inUse`.

```mermaid
erDiagram
  clubs ||--o{ users : has
  users ||--o{ sessions : has
  clubs ||--o{ suppliers : has
  clubs ||--o{ categories : has
  categories ||--o{ varieties : contains
  varieties ||--o{ varieties : "substitute"
  suppliers ||--o{ articles : sells
  varieties ||--o{ articles : "is sold as"
  suppliers ||--o{ article_aliases : learned
  articles ||--o{ article_aliases : "resolves to"
  clubs ||--o{ events : has
  events ||--o{ events : "reference"
  events ||--o{ editions : "one per year"
  suppliers ||--o{ editions : "orders from"
  editions ||--o{ order_lines : has
  articles ||--o{ order_lines : "ordered as"
  editions ||--o| invoices : "one invoice"
  editions ||--o{ forecasts : "stored runs"
  editions ||--o{ rendered_documents : "PDF links"
  clubs ||--o{ audit_log : records
  oauth_clients ||--o{ oauth_grants : ""
  oauth_clients ||--o{ oauth_tokens : ""
  users ||--o{ oauth_grants : consents
```

| Table | Notes |
|---|---|
| `clubs` | Name, short name, legal name, logo, default orderer, order number prefix (default `AB`), standard note, time zone (default `Europe/Berlin`), default language. |
| `users`, `sessions` | Username is globally unique, so login needs no club selection. Role `admin`, `editor` or `viewer`. Sessions are keyed by the SHA-256 of the cookie token. |
| `suppliers`, `categories`, `varieties`, `articles` | The assortment. Category: buffer percent 0 to 500. Variety: optional substitute and factor 0 to 5. Article: supplier article number (unique per supplier), `volume_ml` 1 to 100000, `units_per_package` 1 to 1000, optional custom package label, active flag. |
| `article_aliases` | Learned invoice mappings: supplier plus article number, or supplier plus normalised name, to an article. |
| `events`, `editions` | An event has defaults, an optional reference event and an active flag. An edition is unique per event and year (2000 to 2100), carries the key facts, the status, the order number and date, `order_assumed`, and a `version` for optimistic locking. |
| `order_lines` | Per edition and article: `suggested_packages`, `ordered_packages`, `consumed_units` (null until an invoice is applied), `sold_out`, `sold_out_manual`, `manual_override`, `origin` (`suggestion`, `manual`, `invoice` or `assumed`), a note. |
| `invoices` | One per edition. The lines as received (JSON), total in cents, the validation result, the match per line, status `pending_review` or `applied`, `forced`, who applied it. |
| `forecasts` | Stored runs: parameters, the inputs used (including the edition version and a fingerprint), the full result, when it was applied. |
| `rendered_documents` | The PDF bytes behind a random bearer link; keyed by the SHA-256 of the link token, with an expiry. |
| `audit_log` | Who (user), channel, OAuth client, action such as `edition.update`, entity id, details. |
| `oauth_clients`, `oauth_requests`, `oauth_codes`, `oauth_tokens`, `oauth_grants` | The authorization server: clients (registered or fetched), pending authorization requests, one-time codes, access and refresh tokens (hashes only, grouped in families), and the per-user, per-client grants. |

Migrations are generated by `drizzle-kit` from `apps/server/src/db/schema.ts` into `apps/server/drizzle/` and applied on startup.

## 5. The forecast algorithm

Implemented in `packages/domain/src/forecast.ts` and `forecast/stats.ts`; the service `apps/server/src/services/forecasts.ts` prepares its input and stores the result. The engine is a pure function of the request, deterministic, and only throws on contract violations (an unknown id, an impossible parameter). Missing data is reported as `needsInput`.

Defaults (`DEFAULT_FORECAST_PARAMS`): `historyCount` 3, `weights` [3, 2, 1], `floorAtLatest` true, `soldOutBumpPercent` 25, `demandFactor` 1, no buffer overrides.

**Step 0: the target selection (service).** The forecast works on *one article per variety*. The starting assortment is the edition's current order lines with a quantity above zero; if there are none, the lines of the newest settled edition of the event (else of its reference event). Then the request's `remove` is applied (varieties dropped), `swap` (a different article for a variety), and `add` (a variety with an article, by default the variety's active article of the edition's supplier, optionally with `initialSharePercent` or `manualPackages`).

**Step 1: the basis.** The basis is the newest `historyCount` *settled* editions of the event, excluding the target edition, ordered by year (then event date). If the event has none, the basis is taken from its **reference event** instead (`source = reference`). With no basis at all the result is `needsInput` (`noHistory`), unless every selected variety has a fixed `manualPackages`.

**Step 2: litres per variety and edition.** For each edition in the basis the consumption of a variety is the sum of `consumed units × bottle volume` over its articles. A variety that was **sold out** in that edition is raised by `soldOutBumpPercent` (25 %), because the billed quantity is then only a lower bound of the demand. A category's litres for an edition is the sum of its varieties.

**Step 3: weights.** The edition at position *i* of the newest-first basis gets `weights[i]` (the last weight when there are fewer weights than editions: 3, 2, 1). Editions without any consumption in a category are skipped for that category, and the remaining weights are renormalised to sum to 1, so a gap does not shift the others.

**Step 4: category demand.** Per category, the base is the weighted mean of the editions' litres. With `floorAtLatest` the base is never below the newest edition's value, because last year's demand is the best evidence that the club can sell at least that much.

**Step 5: scaling.**
- *Headcount:* if the target has a headcount and **every** used edition has one too, values are compared per head and scaled to the target headcount. Otherwise absolute litres are used. With a reference-event basis the same scaling applies and is explained as such.
- *Demand factor:* multiplied on top, for example `1.1` for "about 10 % more people" when no headcounts exist.

**Step 6: buffer.** The target litres of the category is the scaled value times `1 + buffer / 100`, where the buffer is the category's `bufferPercent` unless overridden for this run.

**Step 7: variety shares.** The share of a variety is its weighted litres divided by the weighted category litres over the same editions.
- *Removed variety* (had a share in the history, is not selected now): its share goes to its **substitute** if that is selected, multiplied by the substitute factor (a factor below 1 drops the rest of the share). Without a selected substitute it is spread over the remaining varieties in proportion to their own shares.
- *Added variety* (no share in the history): its share comes from the explicit `initialSharePercent`, else from the **reference event's** history (only when the basis is the event's own history), else the result is `needsInput` (`initialShareRequired`). The engine never guesses. The other varieties' shares shrink by the added share.
- *A category without any history* (juice at the Christmas party, for example) has no demand estimate: `needsInput` (`categoryDemandUnknown`), solved by `manualPackages`.
- Varieties with `manualPackages` skip the forecast and are taken as given.

**Step 8: packages.** `litres of the line = category target × share`; `exact packages = litres ÷ (bottle volume × bottles per package)`; the result is `ceil(exact − 1e-9)`, **at least 1** per selected article. The tolerance keeps float noise (6.000000001) from costing an extra crate. Articles with one bottle per package (wine) are therefore counted in bottles.

**Step 9: trace and explanation.** The result carries a structured trace per category (source, years with weights and sold-out flags, weighted mean, floor, scaling steps, buffer, target) and per line (share and its source, packages exact and rounded, whether the minimum applied). `describe.ts` renders it with the catalog sentences in the user's language: "Bier: 36,1 l Basis (2025/2024) → 45,1 l …".

**Step 10: store and apply (service).** The run is stored with the edition's version and a **fingerprint** of what the forecast depends on: the order lines (article, ordered packages, manual flag), the headcount and the supplier. Applying a forecast is refused with `forecastStale` when the fingerprint changed, with `editionNotDraft` unless the edition is a draft, and with `editionSettled` once settled. Applying writes `suggested_packages` and `ordered_packages` (origin `suggestion`), keeps lines changed by hand unless `overwriteManual`, removes lines that are not in the forecast unless `keepOthers`, and lets `adjustments` override single articles (those become manual).

## 6. The invoice pipeline

The server does not read documents. A person types or pastes the lines in the web app, or Claude reads a photo or PDF and calls `record_invoice` with structured lines "as printed". From there the same code runs for both.

```mermaid
flowchart TD
  IN[Lines as printed<br/>web form, pasted table or Claude] --> REC[record: normalise and store]
  REC --> MATCH[match each line]
  MATCH --> VAL[validate]
  VAL --> REV{unmatched lines<br/>or discrepancies?}
  REV -- yes --> CONF[confirm_invoice_mapping<br/>learn alias, re-match]
  CONF --> MATCH
  REV -- no --> APP[apply: one transaction]
  REV -- "discrepancies only, force=true" --> APP
  APP --> OUT[consumption written, sold-out set,<br/>edition settled]
```

1. **Parse.** `parsePackageHint` reads "20 x 0,50 l", "Pet 12 x 1,00 l" or "0,5 l" into a package (units and volume), a single bottle or unknown; a number without unit from 20 up is read as millilitres, a smaller one as litres. If the line's package text gives nothing, the description is parsed. Amounts become integer cents (half up, no float drift). A line whose description contains *pfand*, *leergut* or *deposit* is a **deposit line**: it counts towards the totals but is never matched and never consumed.
2. **Match**, per line, in this order:
   1. a **learned alias** (article number, else the normalised name) of the invoice's supplier;
   2. the **supplier article number**, if exactly one article of the supplier has it (an ambiguous number falls through);
   3. a **fuzzy name match**: Sørensen–Dice over word-padded trigrams of the normalised names, among the active articles of the supplier whose bottle volume agrees with the line's package text. It is accepted automatically only with a score of at least 0.85 and a lead of at least 0.10 over the runner-up.
   Anything else is `unmatched`, with up to five candidate articles (score at least 0.25) and the varieties of those candidates (plus varieties with the same bottle volume), which is what Claude or the review screen shows.
3. **Validate** (`validateInvoice`): quantity × unit price equals the line total and the lines add up to the invoice total, each within one cent; quantities are positive and whole; for matched lines the package text agrees with the article's bottles per package (`packageMismatch`) and volume (`volumeMismatch`). Discrepancies are data, not errors: the invoice is stored with them.
4. **Aggregate** (`aggregateConsumption`): a line with a package hint counts `quantity × bottles per package`, otherwise `quantity` is bottles. Several lines of one article (crates and single bottles) are summed.
5. **Apply** (one transaction, edition row locked): refused with `invoiceUnmatched` while a line is unmatched, with `invoiceDiscrepancies` while checks fail unless `force` (a non-positive or fractional quantity can never be forced); then `consumed_units` is **set**, not added, on every order line (0 for ordered articles that were not invoiced), lines are created for invoiced articles that were not ordered (ordered 0, origin `invoice`), sold-out is set automatically (`consumed ≥ ordered × bottles per package`, only when something was ordered) unless set by hand, and the edition becomes `settled`. Applying again therefore **replaces** the consumption, and is **idempotent**.
6. **Learn.** `confirm_invoice_mapping` maps lines to an existing article, or creates a new article for a product the store substituted (by default with the store's number from the line), and with `rememberAlias` stores an alias: by article number when the line has one, otherwise by normalised name. Other still unmatched lines are matched again with the new knowledge. A changed mapping resets the invoice to `pending_review`, so the consumption has to be applied again. Recording an invoice again replaces the stored one (confirmed mappings are lost, learned aliases stay).

## 7. Order PDF through Gotenberg

`apps/server/src/pdf/` builds one self-contained HTML page (`template.ts`, text from the `pdf.*` catalogs in the requested language, dates and numbers via `Intl` in the club's time zone) and posts it to Gotenberg's Chromium route `/forms/chromium/convert/html` as `index.html`, plus the club logo as a file referenced by bare name. Paper is A4 without margins; the template pads the page itself.

- **Hardening.** Gotenberg runs on the internal network only, without published ports, with JavaScript disabled, private IPs denied, download-from and webhooks disabled and a 30 second API timeout. The app sends everything as files, so Chromium needs no outbound access.
- **Web:** `GET /api/editions/:id/pdf?locale=` renders on the fly for any logged-in user, language by default the user's.
- **Claude:** `render_order_pdf` renders, stores the bytes in `rendered_documents` and returns `${PUBLIC_URL}/api/documents/<token>`. The token is 32 random bytes; only its SHA-256 is stored; the default lifetime is 60 minutes (`PDF_LINK_TTL_MINUTES`); expired rows are deleted on access and hourly. The link needs no login because the link is the credential, and connectors cannot transfer files.
- If Gotenberg is unreachable or answers with an error, the answer is `502 pdfRendererUnavailable`; everything else keeps working, and `/api/health` reports `pdf: unavailable`.

## 8. Authentication and authorisation

| Topic | Implementation |
|---|---|
| Passwords | Argon2id (`@node-rs/argon2`, library defaults), at least 12 characters. Login against an unknown user still verifies against a dummy hash, so timing does not reveal usernames. |
| Sessions | A random 32-byte token in the cookie `cp_session` (`HttpOnly`, `SameSite=Lax`, `Secure` when `PUBLIC_URL` is `https://`); the database stores only its SHA-256. The lifetime slides (`SESSION_TTL_HOURS`, default 720, the expiry is extended at most once a minute). Expired sessions are purged hourly. |
| Roles | `viewer` < `editor` < `admin`, checked per route (`requireRole`) and again in every service. 401 `notLoggedIn`, 403 `forbidden` with the required role. |
| Password change | Needs the current password; signs out all other sessions of the user. An admin's reset signs the user out everywhere. |
| First admin | Created at startup from `ADMIN_USERNAME`/`ADMIN_PASSWORD` if the user does not exist; an existing user is never changed. The club is created from `CLUB_NAME`/`CLUB_SHORT_NAME` only when the database has none. |
| CSRF | State-changing `/api` requests must be `application/json` (`415 jsonRequired`), except the logo upload (image types). On top of `SameSite=Lax`. |
| Rate limits | Login and password change: 10 attempts per 15 minutes per client IP (`TRUST_PROXY=true` makes that the real client behind Caddy). OAuth endpoints have their own limits, see the [API](api.md#oauth-21-authorization-server). |
| Headers | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `frame-ancestors 'none'` on every response, so the consent click cannot be framed. Uploaded logos are served with a sandboxing CSP. |
| Tenancy | Every service query filters by the actor's club; foreign ids answer `404 notFound`. |

## 9. OAuth 2.1 authorization server

The app is its own authorization server (no external identity provider), because it has to be a single container next to other apps. It lives in `apps/server/src/oauth/` and `routes/oauth.ts`. Tokens are opaque; only SHA-256 hashes are stored.

```mermaid
sequenceDiagram
  participant C as Claude
  participant S as crate-planner
  participant U as User in the browser
  C->>S: POST /mcp (no token)
  S-->>C: 401 + WWW-Authenticate resource_metadata
  C->>S: GET /.well-known/oauth-protected-resource/mcp
  C->>S: GET /.well-known/oauth-authorization-server
  C->>S: POST /oauth/register (DCR) or client_id = metadata URL (CIMD)
  C->>U: open /oauth/authorize (PKCE S256, resource = PUBLIC_URL/mcp)
  U->>S: GET /oauth/authorize
  S-->>U: redirect to /connect/:requestId
  U->>S: sign in, GET/POST /api/oauth/requests/:id (Allow access)
  S-->>U: redirect to the client with code and iss
  C->>S: POST /oauth/token (code, code_verifier, redirect_uri)
  S-->>C: access token (1 h) and refresh token (60 d)
  C->>S: POST /mcp with Authorization: Bearer
```

- **Clients:** open **dynamic client registration** (RFC 7591) and **Client ID Metadata Documents**: a `client_id` that is an `https` URL with a path is fetched with an SSRF guard (https only, public IP addresses only with the connection pinned to the checked address, 5 seconds, 10 kB, no redirects, cached up to 24 hours). Consent always needs a club login, so open registration grants nothing by itself. Unused registered clients are purged after 14 days.
- **Redirect URIs** must match exactly; plain `http` is accepted only for loopback hosts, where the port may differ (native apps).
- **Authorization request:** PKCE with S256 is mandatory; `resource` must be the MCP URL (`${PUBLIC_URL}/mcp`). Unknown scopes are ignored. The request is stored for 10 minutes and the browser is sent to the SPA page `/connect/:requestId`, behind the normal login.
- **Consent:** the page always asks, also for an app that was approved before. Granted scopes are the requested ones intersected with the user's role (`viewer` never gets `club:write`). Approving writes a one-time code (10 minutes) and a grant row, which is what **Account → Connected apps** lists.
- **Tokens:** `authorization_code` (single use, PKCE, redirect URI and resource must match; replay revokes what the code produced) and `refresh_token` (rotating; reuse of a rotated token after a short grace window revokes the whole family; the scope may be narrowed, never widened). Access tokens last 1 hour, refresh tokens 60 days.
- **Role changes** apply at once: the effective scopes on each request are the token's scopes intersected with the user's *current* role, while the refresh token keeps what was granted, so a promoted user regains write access without reconnecting.
- **Revocation:** Disconnect under Account → Connected apps deletes the grant and revokes all its tokens; `POST /oauth/revoke` (RFC 7009) revokes a whole authorization.
- Expired codes and tokens are kept for seven days (so a late replay is recognised) and then purged hourly.

## 10. MCP transport

`POST /mcp` serves the Model Context Protocol over Streamable HTTP, **stateless**: no session id, no server-initiated stream, so `GET`, `DELETE` and the other methods answer `405`. It is mounted in the same Fastify app with `createMcpHandler` from the MCP SDK v2, which serves clients of the 2026-07-28 revision natively and, in its default stateless legacy mode, 2025-era clients too.

- **Auth:** the opaque access token is checked against the database and its **audience** (RFC 8707: the token must have been issued for `${PUBLIC_URL}/mcp`). Without a valid token the answer is `401` with `WWW-Authenticate: Bearer resource_metadata="…", scope="club:read club:write"`, which starts Claude's OAuth flow. A request with an `Origin` header must come from `PUBLIC_URL`, `https://claude.ai`, `https://claude.com` or `MCP_ALLOWED_ORIGINS`, else `403`.
- **A server per request.** A factory builds an `McpServer` for each request from the verified token: only the tools whose scope the token's effective scopes include are listed. A `tools/call` for a write tool without the scope is still registered, so the call gets an explanation instead of "tool not found": for a viewer an in-band `forbidden` result, for an editor whose token lacks `club:write` an `insufficient_scope` challenge that makes Claude ask for the permission again.
- **Tool table:** names, titles, descriptions, annotations, scope and zod input and output schemas are fixed in `apps/server/src/mcp/contract.ts`; handlers in `mcp/tools.ts` map them to services. Every tool declares `readOnlyHint` and `destructiveHint` (`true` only for `set_order_lines` and `record_invoice`, which can remove lines or replace an invoice; no tool deletes entities).
- **Results:** `structuredContent` that conforms to the output schema, a text block with a short summary in the user's language, and the JSON as a second text block (omitted above 90,000 characters, to stay below the client limit). Errors are `isError` results with one actionable English sentence; unexpected errors are logged and answered generically, without a stack trace.
- Body limit 2 MB. Tool descriptions are English; the summaries and forecast explanations follow the user's language setting.

## 11. Internationalisation

- One package, `packages/i18n`, feeds the web app (vue-i18n), the PDF template and the server-side texts (MCP summaries, forecast explanations, invoice discrepancy messages, the OAuth error page).
- Catalogs are split per namespace (`common`, `nav`, `auth`, `account`, `dashboard`, `edition`, `orderLines`, `forecast`, `history`, `invoice`, `assortment`, `events`, `users`, `club`, `connect`, `pdf`, `mcp`, `units`, `enums`, `errors`), merged per language. Keys are English camelCase; API error codes map to `errors.<code>`; enum values to `enums.<name>.<value>`; user data is never translated.
- The message syntax is a shared subset: named placeholders and `|` plurals. Numbers, dates and money are never pre-formatted in messages; they come from `Intl` (web: vue-i18n number and date formats).
- `npm test` in `packages/i18n` runs `scripts/check.mjs`, which fails when a key exists in only one language, the placeholders or plural forms differ, a value is empty, a `.vue` file contains hardcoded text (template text nodes, static `title`, `placeholder`, `aria-label`, `alt`, `label`), or a literal `t('a.b')` key does not exist.
- Language choice: the signed-in user's `locale` (changed in the header or under Account; `PATCH /api/auth/me`); signed out, the browser's choice from `localStorage`, then the browser language if German or English, else German. The PDF takes an explicit `locale` (default: the user's). Club default language applies to new users and the club's order sheets.

## 12. Consistency

- **Optimistic locking:** editions carry a `version`. `update_edition` and the web form send `expectedVersion`; a mismatch answers `409 versionConflict` with `currentVersion`, and the web app offers to reload while keeping the input.
- **Row locks:** writes that change an edition lock its row (`lockEdition`) inside the transaction, so recording or applying an invoice and applying a forecast cannot interleave. Unique indexes are the authority for names and for one edition per event and year; a violation maps to `nameTaken` or `editionExists`.
- **Stale suggestions:** see step 10 of the forecast; the fingerprint ignores notes, dates and contacts.
- **Idempotent writes:** upserts are matched by id, else by name (or supplier plus article number); applying an invoice or a forecast twice leads to the same state.
- **Housekeeping:** once an hour the server deletes expired sessions, PDF links and OAuth artefacts.

## 13. Design decisions

| Decision | Why |
|---|---|
| Volumes in ml and money in cents, as integers | No float drift (6.000000001 litres must not become 7 bottles); the API exposes `volumeMl` and computed litres for display. |
| Varieties without bottle size, size on the article | Sizes change between years; the history is kept per variety in ml, so a change does not break it. |
| One article per variety in the forecast | Cola Zero is either 24 × 0.33 or 12 × 0.5 in an order, not both. Manual order lines may still list several. |
| Suggestion next to ordered quantity on each line | The UI can show the difference, and a manual change survives a new suggestion. |
| The engine reports `needsInput` instead of guessing | Shares of new varieties or demand of new categories are the club's decisions; Claude asks the user. |
| Own OAuth server, stateless MCP | One container next to other apps, no external identity provider, no session state to lose. |
| PDF as a bearer link | Custom connectors cannot transfer files. |
| No AI calls from the server | Reading invoices and talking is Claude's job on the user's side; the server stays deterministic. |
| Seed invoices go through the real invoice service | Record, confirm mappings and apply: the sample data exercises the same validation, matching and apply code as production use. |
