# REST API contract (Phase 0)

JSON over HTTP under `/api`, session cookie `cp_session` (HttpOnly, SameSite=Lax, Secure over HTTPS), conventions as in
draw-and-play: state-changing requests must be `application/json` (CSRF guard, `415 jsonRequired`), except the logo
upload (`image/png|jpeg|webp|svg+xml`). Errors: `{ "error": "<code>", "details"?: … }`, codes stable and translated
in the UI under `errors.<code>`.

REST and MCP share one **service layer** (`apps/server/src/services/*`): routes and tool handlers are thin adapters
(parse → authorise → call service → map view). Business rules live only in services and `packages/domain`.

All entities are scoped to the caller's club; ids of other clubs answer `404 notFound`.

## Access

| Role | May |
|---|---|
| `viewer` | read everything, download PDFs |
| `editor` | + change assortment, events, editions, orders, invoices |
| `admin` | + users, club settings, delete master data, audit log |

`requireRole('viewer' | 'editor' | 'admin')` preHandler; 401 `notLoggedIn`, 403 `forbidden` (details: `{ required }`).

## Endpoints

| Method | Path | Role | Body → Result |
|---|---|---|---|
| GET | `/api/health` | – | `{ status, db, pdf }` (pdf = Gotenberg `/health`; 503 only if db is down) |
| POST | `/api/auth/login` | – | `{ username, password }` → `{ user }` (rate limit 10 / 15 min) |
| POST | `/api/auth/logout` | – | 204 |
| GET | `/api/auth/me` | – | `{ user: { id, username, role, locale, club: { id, shortName } } \| null }` |
| PATCH | `/api/auth/me` | viewer | `{ locale }` → `{ user }` |
| POST | `/api/auth/password` | viewer | `{ current, next }` → 204, other sessions signed out |
| GET | `/api/users` | admin | `{ users }` |
| POST | `/api/users` | admin | `{ username, password, role, locale? }` → 201 `{ user }` |
| PATCH | `/api/users/:id` | admin | `{ role?, password?, locale? }` → `{ user }` (`lastAdmin` guard) |
| DELETE | `/api/users/:id` | admin | 204 (`cannotDeleteSelf`, `lastAdmin`) |
| GET | `/api/club` | viewer | `{ club }` |
| PATCH | `/api/club` | admin | name, shortName, legalName, orderer*, orderNumberPrefix, standardNote, timezone, defaultLocale |
| PUT | `/api/club/logo` | admin | image body → `{ club }` (max 1 MB) ; DELETE → 204 |
| GET | `/api/assets/:id` | viewer | image bytes |
| GET | `/api/assortment` | viewer | same tree as MCP `list_assortment` (ids included) |
| GET/POST | `/api/suppliers` | viewer/editor | list / create |
| PATCH/DELETE | `/api/suppliers/:id` | editor/admin | update / delete (`inUse` when referenced) |
| GET/POST | `/api/categories` | viewer/editor | |
| PATCH/DELETE | `/api/categories/:id` | editor/admin | |
| GET/POST | `/api/varieties` | viewer/editor | |
| PATCH/DELETE | `/api/varieties/:id` | editor/admin | (`substituteCycle` if A→B→A); body may carry `sortOrder` (ascending within the category) |
| GET/POST | `/api/articles` | viewer/editor | `?supplierId=&varietyId=&includeInactive=`; views carry `packageLabel` (rendered) and `customPackageLabel` (stored raw label or null, also in the `/api/assortment` tree) |
| PATCH/DELETE | `/api/articles/:id` | editor/admin | |
| GET/POST | `/api/events` | viewer/editor | |
| GET/PATCH/DELETE | `/api/events/:id` | viewer/editor/admin | (`referenceCycle`) |
| GET | `/api/events/:id/history` | viewer | `EventHistory` + names (`?maxEditions=5`) |
| GET | `/api/editions` | viewer | `?status=&eventId=&upcoming=true` → summaries incl. event name, `eventId`, `supplierId`, `handover`, `handoverAt` (club-local), line count, invoice status |
| POST | `/api/editions` | editor | `{ eventId, year, …facts }` → 201 edition (prefill as MCP `create_edition`; `editionExists`) |
| GET | `/api/editions/:id` | viewer | edition (incl. `eventId`) + lines (incl. `note`) + latest forecast + invoice status. `latestForecast.stale` is true only when the order lines (article, ordered packages, manual flag), headcount or supplier changed since the forecast; notes, dates and contacts do not. Forecasts stored before the fingerprint existed fall back to "the edition version moved" |
| PATCH | `/api/editions/:id` | editor | `{ expectedVersion, …facts, status? }` (`versionConflict`, `invalidStatusTransition`) |
| DELETE | `/api/editions/:id` | admin | only `draft` (`editionNotDraft`) |
| PUT | `/api/editions/:id/lines` | editor | `{ mode: 'merge'\|'replace', lines: [{ articleId, packages, note? }] }` |
| PATCH | `/api/editions/:id/lines/:lineId` | editor | `{ orderedPackages?, consumedUnits?, soldOut?, note? }` (soldOut sets `soldOutManual`) |
| POST | `/api/editions/:id/forecast` | viewer | body as MCP `suggest_order` with ids → stored forecast + rendered explanations (`?locale=`) |
| POST | `/api/forecasts/:id/apply` | editor | `{ overwriteManual, keepOthers, adjustments }` → edition |
| GET | `/api/editions/:id/pdf` | viewer | `?locale=de\|en` → `application/pdf` (rendered on the fly) |
| GET | `/api/documents/:token` | – | stored PDF behind the signed link (`404 linkExpired`) |
| GET | `/api/editions/:id/invoice` | viewer | invoice view (as MCP `invoiceOut`) or 404 |
| PUT | `/api/editions/:id/invoice` | editor | `InvoiceInput` (+ `apply?`) → invoice view |
| POST | `/api/invoices/:id/mapping` | editor | `{ mappings, rememberAlias }` → invoice view |
| POST | `/api/invoices/:id/apply` | editor | `{ force }` → invoice view + edition |
| GET | `/api/audit` | admin | `?limit=100&before=` → entries |
| GET | `/api/oauth/requests/:id` | viewer | consent screen data `{ client: { name, uri, redirectHost }, scopes, grantable }` |
| POST | `/api/oauth/requests/:id` | viewer | `{ approve: boolean }` → `{ redirectTo }` |
| GET | `/api/oauth/grants` | viewer | own connected apps |
| DELETE | `/api/oauth/grants/:id` | viewer | revoke grant + all its tokens |

## OAuth 2.1 authorization server + MCP resource (not under `/api`)

`PUBLIC_URL` (e.g. `https://getraenke.example.org`) is the issuer; the MCP resource is `${PUBLIC_URL}/mcp`.

| Method | Path | Notes |
|---|---|---|
| GET | `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-protected-resource` | RFC 9728: `resource`, `authorization_servers: [PUBLIC_URL]`, `scopes_supported: [club:read, club:write]`, `bearer_methods_supported: [header]` |
| GET | `/.well-known/oauth-authorization-server` (also served at `/.well-known/openid-configuration`, OAuth fields only) | RFC 8414: endpoints below, `response_types_supported: [code]`, `grant_types_supported: [authorization_code, refresh_token]`, `code_challenge_methods_supported: [S256]`, `token_endpoint_auth_methods_supported: [none, client_secret_post, client_secret_basic]`, `client_id_metadata_document_supported: true`, `authorization_response_iss_parameter_supported: true` |
| POST | `/oauth/register` | RFC 7591 DCR (rate-limited, open: consent still needs a club login) |
| GET | `/oauth/authorize` | validates client (DCR id or CIMD URL fetched with SSRF guard), redirect URI (exact; loopback port-agnostic), PKCE S256, `resource` = MCP URL → stores `oauth_requests` → redirects to SPA `/connect/:requestId` (login first if needed) |
| POST | `/oauth/token` | `application/x-www-form-urlencoded`; `authorization_code` (PKCE, redirect + resource match, single use) and `refresh_token` (rotation, reuse → family revoked); access 1 h, refresh 60 d; errors per RFC 6749 (`invalid_grant` …) |
| POST | `/oauth/revoke` | RFC 7009 |
| POST | `/mcp` | Streamable HTTP via MCP SDK v2 (`createMcpHandler`, default `legacy: 'stateless'`, so 2025-era clients work too); `GET`/`DELETE` → 405. Without/invalid token: `401` + `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/mcp", scope="club:read club:write"`. Origin header, when present, must be `PUBLIC_URL`, `https://claude.ai`, `https://claude.com` or in `MCP_ALLOWED_ORIGINS` (else 403). |

Scopes granted = requested ∩ role (viewer never gets `club:write`). Effective scopes per request = token scopes ∩
current role, so a demoted user loses write tools immediately.

## Error codes

| Status | Codes |
|---|---|
| 400 | `validation` (zod issues), `invalidStatusTransition`, `substituteCycle`, `referenceCycle`, `ambiguousRef` (details: `candidates`), `unknownRef`, `imageTooLarge` |
| 401 | `notLoggedIn`, `invalidCredentials` |
| 403 | `forbidden` |
| 404 | `notFound` (details: `entity`), `linkExpired` |
| 409 | `versionConflict`, `editionExists`, `editionNotDraft`, `editionSettled`, `inUse`, `usernameTaken`, `lastAdmin`, `cannotDeleteSelf`, `invoiceUnmatched`, `invoiceDiscrepancies`, `forecastStale` (edition changed since the forecast), `nameTaken` |
| 415 | `jsonRequired` |
| 429 | `tooManyRequests` |
| 502 | `pdfRendererUnavailable` |

## Server-internal interfaces fixed now (parallel work in Phases 3/4)

```ts
// apps/server/src/auth/context.ts — who is acting, for services and audit
export interface Actor { userId: string; clubId: string; role: Role; locale: Locale; channel: 'web' | 'mcp'; clientId?: string }

// apps/server/src/oauth/verify.ts — used by the MCP route
export interface McpAuth extends Actor { channel: 'mcp'; clientId: string; scopes: Scope[] }
export function verifyAccessToken(db: Db, token: string, expectedResource: string): Promise<McpAuth | null>;

// apps/server/src/pdf/render.ts — used by REST and MCP
export function renderOrderPdf(deps: { db: Db; gotenbergUrl: string }, actor: Actor, editionId: string, locale: Locale): Promise<{ pdf: Buffer; filename: string }>;
export function storeDocumentLink(deps: { db: Db; publicUrl: string }, actor: Actor, editionId: string, locale: Locale, rendered: { pdf: Buffer; filename: string }, ttlMinutes: number): Promise<{ url: string; expiresAt: Date }>;
export function purgeExpiredDocuments(db: Db, now?: Date): Promise<number>;

// apps/server/src/i18n.ts — server-side catalog access (PDF, MCP summaries, trace sentences)
export function translator(locale: Locale): Translate;
```
