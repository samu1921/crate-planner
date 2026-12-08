# HTTP API

**English** · [Deutsch](api.de.md)

Everything the server offers: the REST API under `/api` (used by the web app), the OAuth 2.1 endpoints and discovery documents, and the MCP endpoint with its tools (used by Claude). REST and MCP share one service layer, so the same rules, validation and error codes apply to both; see the [architecture](architecture.md#3-service-layer-shared-by-rest-and-mcp).

The web app is a client of this API and has no private endpoints.

## Conventions

- JSON over HTTP. Authentication is the session cookie `cp_session` (set by `POST /api/auth/login`; `HttpOnly`, `SameSite=Lax`, `Secure` when `PUBLIC_URL` is `https://`).
- **State-changing requests** (`POST`, `PUT`, `PATCH`, `DELETE` under `/api`) must be sent as `application/json` (or without a body). Anything else is rejected with `415 jsonRequired`, as CSRF protection on top of the cookie's `SameSite`. The only exception is the logo upload, which takes an image body (`image/png`, `image/jpeg`, `image/webp`, `image/svg+xml`).
- **References.** Where a body names an entity, the REST API takes ids (`eventId`, `supplierId`, `articleId` …); the tool vocabulary (`event`, `supplier`, `article`) is accepted as well and takes the uuid *or* the exact name (case-insensitive).
- **Scoping.** Every entity belongs to the caller's club. Ids of other clubs, and ids that are not valid uuids, answer `404 notFound`.
- **Envelopes.** Lists answer `{ "<plural>": [...] }` (`{ "suppliers": [...] }`), single entities of the assortment and events answer `{ "<singular>": {...} }` (`{ "supplier": {...} }`), creates answer `201`, deletes `204`. Editions, forecasts and invoices answer the views described by the MCP output schemas in [`apps/server/src/mcp/contract.ts`](../apps/server/src/mcp/contract.ts), plus ids and a few UI fields.
- **Units.** Volumes are integer millilitres (`volumeMl`), money in the invoice endpoints is decimal euros as printed on the document, dates are `YYYY-MM-DD`, times (`handoverAt`, `returnAt`) are local to the club's time zone (`"2026-12-11T16:00"`).

## Errors

Errors carry a stable, language-neutral code that the web app translates (`errors.<code>`):

```json
{ "error": "versionConflict", "details": { "currentVersion": 5 } }
```

| Status | Codes |
|---|---|
| 400 | `validation` (details: list of `{ path, code, message }`), `invalidStatusTransition` (details: `from`, `to`), `substituteCycle`, `referenceCycle`, `ambiguousRef` (details: `entity`, `ref`, `candidates`), `unknownRef` (details: `entity`, `ref`), `imageTooLarge` |
| 401 | `notLoggedIn`, `invalidCredentials` |
| 403 | `forbidden` (details: `required`, the minimum role) |
| 404 | `notFound` (details: `entity`), `linkExpired` (PDF link) |
| 405 | `methodNotAllowed` (only `/mcp`) |
| 409 | `versionConflict` (details: `currentVersion`), `editionExists` (details: `editionId`), `editionNotDraft`, `editionSettled`, `inUse`, `nameTaken` (details: `field`), `usernameTaken`, `lastAdmin`, `cannotDeleteSelf`, `invoiceUnmatched` (details: `lineIndexes`), `invoiceDiscrepancies` (details: `discrepancies`), `forecastStale` (details: `currentVersion`, `forecastVersion`) |
| 415 | `jsonRequired` |
| 429 | `tooManyRequests` |
| 500 | `internal` (logged; no details are returned) |
| 502 | `pdfRendererUnavailable` |

The OAuth endpoints `/oauth/*` are the exception: they answer with RFC 6749 errors, `{ "error": "invalid_grant", "error_description": "…" }`.

## Roles

| Role | May |
|---|---|
| `viewer` | read everything, run a forecast (it is stored but changes no order), download the PDF |
| `editor` | + change assortment, events, editions, order lines, invoices |
| `admin` | + users, club settings and logo, audit log, delete master data, events and draft editions |

A route that needs more than the caller has answers `403 forbidden` with `details.required`.

## Health

| Method | Path | Role | Result |
|---|---|---|---|
| GET | `/api/health` | none | `{ "status": "ok" \| "degraded", "db": "ok" \| "unreachable", "pdf": "ok" \| "unavailable" }`. `503` only when the database is down; an unreachable PDF renderer shows as `pdf: "unavailable"` with status `200`. Used by the container health check. |

## Authentication and account

| Method | Path | Role | Body → result |
|---|---|---|---|
| POST | `/api/auth/login` | none | `{ username, password }` → `{ user }`; sets the cookie. Rate limit 10 per 15 minutes per client IP. `401 invalidCredentials`. |
| POST | `/api/auth/logout` | none | → 204; clears the cookie |
| GET | `/api/auth/me` | none | → `{ user: { id, username, role, locale, club: { id, shortName } } }`, or `{ user: null }` when signed out |
| PATCH | `/api/auth/me` | viewer | `{ locale: "de" \| "en" }` → `{ user }` |
| POST | `/api/auth/password` | viewer | `{ current, next }` (next: 12 to 500 characters) → 204; signs out the user's other sessions. Same rate limit as login. |

## Users

| Method | Path | Role | Body → result |
|---|---|---|---|
| GET | `/api/users` | admin | → `{ users: [{ id, username, role, locale, createdAt }] }` |
| POST | `/api/users` | admin | `{ username, password, role, locale? }` → 201 `{ user }`. Username 2 to 100 characters: letters, digits and `. _ @ -`. `locale` defaults to the club's default language. `409 usernameTaken`. |
| PATCH | `/api/users/:id` | admin | `{ role?, password?, locale? }` → `{ user }`. A password reset signs that user out everywhere. `409 lastAdmin` when the last admin would lose the role. |
| DELETE | `/api/users/:id` | admin | → 204. `409 cannotDeleteSelf`, `409 lastAdmin`. |

## Club

| Method | Path | Role | Body → result |
|---|---|---|---|
| GET | `/api/club` | viewer | → `{ club }` |
| PATCH | `/api/club` | admin | any of `name`, `shortName`, `legalName`, `ordererName`, `ordererPhone`, `ordererEmail`, `orderNumberPrefix` (1 to 10 characters), `standardNote`, `timezone` (an IANA zone), `defaultLocale` → `{ club }`. Empty text or `null` clears the optional fields. |
| PUT | `/api/club/logo` | admin | image body, at most 1 MB → `{ club }`. Content type `image/png`, `image/jpeg`, `image/webp` or `image/svg+xml`; `400 imageTooLarge`. |
| DELETE | `/api/club/logo` | admin | → 204 |
| GET | `/api/assets/:id` | viewer | image bytes of an uploaded asset (the logo) |
| GET | `/api/audit` | admin | `?limit=100` (1 to 200) `&before=<entry id>` → `{ entries: [{ id, createdAt, userId, username, channel, clientId, action, entityId, details }], next }`, newest first; `next` is the `before` value for the next page or `null` |

Audit actions: `user.create|update|delete`, `club.update`, `club.logo.set|delete`, `category|variety|article|supplier|event.create|update|delete`, `edition.create|update|delete`, `orderLines.set`, `orderLine.update`, `forecast.create|apply`, `invoice.record|mapping|apply`, `pdf.link`, `oauth.grant|revoke`. `channel` is `web` or `mcp`; for `mcp`, `clientId` names the OAuth client.

## Assortment

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/api/assortment` | viewer | The whole tree as MCP `list_assortment` returns it (suppliers; categories with varieties and articles). `?includeInactive=true&supplier=<ref>` |
| GET, POST | `/api/suppliers` | viewer, editor | list / create: `{ name, contactPerson?, phone?, email?, address? }` |
| PATCH, DELETE | `/api/suppliers/:id` | editor, admin | update (any field) / delete (`409 inUse` while referenced) |
| GET, POST | `/api/categories` | viewer, editor | create: `{ name, bufferPercent?, sortOrder? }` (buffer 0 to 500, default 25) |
| PATCH, DELETE | `/api/categories/:id` | editor, admin | |
| GET, POST | `/api/varieties` | viewer, editor | create: `{ name, categoryId, substituteVarietyId?, substituteFactor?, active?, sortOrder? }` |
| PATCH, DELETE | `/api/varieties/:id` | editor, admin | `400 substituteCycle` for A to B to A; `sortOrder` orders within the category |
| GET, POST | `/api/articles` | viewer, editor | list: `?supplierId=&varietyId=&includeInactive=`. Create: `{ supplierId, varietyId, name, volumeMl, unitsPerPackage, supplierArticleNo?, packageLabel?, active? }`. Views carry `packageLabel` (rendered) and `customPackageLabel` (stored raw label or `null`). |
| PATCH, DELETE | `/api/articles/:id` | editor, admin | |

Names are unique per club (articles: the article number per supplier); a duplicate answers `409 nameTaken`.

## Events and history

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/api/events` | viewer | → `{ events: [{ id, name, active, referenceEvent, editions: [summary] }] }`; `?includeInactive=true` |
| POST | `/api/events` | editor | `{ name, defaultLocation?, defaultInvoiceRecipient?, defaultContactName?, defaultContactPhone?, defaultHandover?, defaultSupplierId?, referenceEventId?, active? }` → 201 `{ event }` |
| GET | `/api/events/:id` | viewer | → `{ event }` with its editions |
| PATCH | `/api/events/:id` | editor | any of the create fields → `{ event }`; `400 referenceCycle` |
| DELETE | `/api/events/:id` | admin | → 204; `409 inUse` while it has editions |
| GET | `/api/events/:id/history` | viewer | `?maxEditions=5` (1 to 20) → ordered versus consumed per category and variety for each past edition, in bottles and litres, with sold-out flags |

## Editions and order lines

| Method | Path | Role | Body → result |
|---|---|---|---|
| GET | `/api/editions` | viewer | `?status=&eventId=&upcoming=true` → `{ editions: [...] }`: summary (`editionId`, `event`, `year`, `eventDate`, `status`, `orderNumber`, `version`) plus `eventId`, `supplierId`, `headcount`, `handover`, `handoverAt`, `location`, `orderDate`, line count and invoice status. `upcoming` lists editions with a date today or later, soonest first. |
| POST | `/api/editions` | editor | `{ eventId, year, ...facts }` → 201 edition. Prefilled from the previous edition, else the event, else the club. `409 editionExists`. A new edition needs a supplier: the previous edition's, else the event's default, else `supplierId`. |
| GET | `/api/editions/:id` | viewer | → the edition with facts, `lines`, the invoice status and `latestForecast`. `latestForecast.stale` is true only when order lines (article, ordered packages, manual flag), headcount or supplier changed since the forecast; notes, dates and contacts do not count. |
| PATCH | `/api/editions/:id` | editor | `{ expectedVersion?, status?, orderNumber?, orderDate?, ...facts }` → edition. `status` is `draft`, `ordered` or `delivered`; `ordered` sets the order date (today in the club's time zone) and the order number if missing. A settled edition's status cannot be changed (`400 invalidStatusTransition`). `409 versionConflict` when `expectedVersion` is stale. |
| DELETE | `/api/editions/:id` | admin | → 204; only drafts (`409 editionNotDraft`) |
| PUT | `/api/editions/:id/lines` | editor | `{ mode: "merge" \| "replace", lines: [{ articleId, packages, note? }] }` → edition. `merge` changes only the listed articles (`packages: 0` removes the line), `replace` makes the list the whole order; changed lines become manual. `409 editionSettled`. |
| PATCH | `/api/editions/:id/lines/:lineId` | editor | `{ orderedPackages?, consumedUnits?, soldOut?, note? }` → edition. `soldOut` pins the flag by hand. A settled edition accepts corrections of consumption, sold-out and note, but not of `orderedPackages`. |

Facts (all optional, `null` clears): `eventDate`, `handover` (`delivery` or `pickup`), `handoverAt`, `returnAt`, `location`, `invoiceRecipient`, `contactName`, `contactPhone`, `ordererName`, `ordererPhone`, `ordererEmail`, `headcount` (positive integer), `notes`, `supplierId` (only while all lines belong to that supplier).

The status of an edition is not enforced as a strict chain beyond one rule: **settled** is reached only by applying an invoice and is never left again by a status change. The other moves (including skipping a step or going back) are accepted.

## Forecast

| Method | Path | Role | Body → result |
|---|---|---|---|
| POST | `/api/editions/:id/forecast` | viewer | Body as MCP `suggest_order` without `edition`; `?locale=de\|en` → the stored forecast with rendered explanations: `forecastId`, `status` (`ok` or `needsInput`), `basis`, `categories`, `lines`, `removed`, `missing`. Viewers may run it: it is stored and audited but changes no order line. |
| POST | `/api/forecasts/:id/apply` | editor | `{ overwriteManual?, keepOthers?, adjustments?: [{ articleId, packages }] }` → edition. `409 forecastStale`, `409 editionNotDraft`, `409 editionSettled`; `400 validation` when the forecast is `needsInput`. |

## Order PDF

| Method | Path | Role | Result |
|---|---|---|---|
| GET | `/api/editions/:id/pdf` | viewer | `?locale=de\|en` (default: the user's language) → `application/pdf`, rendered on demand, `Cache-Control: no-store`. `502 pdfRendererUnavailable`. |
| GET | `/api/documents/:token` | none | The stored PDF behind a link created by MCP `render_order_pdf`. The token is the credential. `404 linkExpired` when unknown or expired. |

## Invoices

| Method | Path | Role | Body → result |
|---|---|---|---|
| GET | `/api/editions/:id/invoice` | viewer | → invoice view, or `404 notFound` |
| PUT | `/api/editions/:id/invoice` | editor | `{ supplierId?, invoiceNo?, invoiceDate?, lines: [...1 to 200], total, apply? }` → invoice view. Replaces the edition's invoice. Each line: `{ supplierArticleNo?, description, quantity, packageHint?, unitPrice, lineTotal }`. |
| POST | `/api/invoices/:id/mapping` | editor | `{ mappings: [{ lineIndex, articleId \| newArticle }], rememberAlias? }` → invoice view. `newArticle`: `{ variety, name, supplierArticleNo?, volumeMl, unitsPerPackage, packageLabel? }`. |
| POST | `/api/invoices/:id/apply` | editor | `{ force? }` → invoice view plus `edition`. `409 invoiceUnmatched`, `409 invoiceDiscrepancies`. |

The invoice view: `invoiceId`, `edition` (summary), `status` (`pending_review` or `applied`), `invoiceNo`, `invoiceDate`, `forced`, `appliedAt`, `validation` (`ok`, `discrepancies: [{ kind, lineIndex, message }]`, `linesTotal`, `invoiceTotal`), `lines` (per line: `status` `matched`, `unmatched` or `deposit`, `via` `alias`, `articleNo`, `fuzzy` or `confirmed`, the article, `units`, `candidates`, `candidateVarieties`), `unmatchedCount`, `canApply`, `consumptionPreview`. Discrepancy kinds: `lineTotal`, `invoiceTotal`, `nonPositiveQuantity`, `fractionalQuantity`, `packageMismatch`, `volumeMismatch`.

## OAuth 2.1 authorization server

`PUBLIC_URL` (for example `https://getraenke.example.org`) is the issuer; the MCP resource is `${PUBLIC_URL}/mcp`. Discovery documents are public, CORS-enabled and cacheable for five minutes.

| Method | Path | Notes |
|---|---|---|
| GET | `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-protected-resource` | RFC 9728: `resource`, `authorization_servers: [PUBLIC_URL]`, `scopes_supported: ["club:read", "club:write"]`, `bearer_methods_supported: ["header"]`, `resource_name` |
| GET | `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration` | RFC 8414 (OAuth fields only): `issuer`, `authorization_endpoint`, `token_endpoint`, `registration_endpoint`, `revocation_endpoint`, `scopes_supported`, `response_types_supported: ["code"]`, `grant_types_supported: ["authorization_code", "refresh_token"]`, `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"]`, `client_id_metadata_document_supported: true`, `authorization_response_iss_parameter_supported: true` |
| POST | `/oauth/register` | RFC 7591 dynamic client registration; open (consent still needs a club login); 20 per hour per IP; up to 10 redirect URIs (`https`, or `http` on a loopback host) → 201 |
| GET | `/oauth/authorize` | Validates the client (registered id, or an `https` URL fetched as a Client ID Metadata Document with an SSRF guard), the redirect URI (exact; loopback may vary the port), PKCE S256 and `resource` (must be the MCP URL). Stores the request for 10 minutes and redirects to `/connect/:requestId` in the web app. An untrusted client or redirect URI gets an error page, never a redirect. 60 per minute per IP. |
| POST | `/oauth/token` | `application/x-www-form-urlencoded` (JSON is accepted too). `authorization_code` (PKCE verifier, `redirect_uri`, optional `resource`; single use) and `refresh_token` (rotation; reusing an already rotated refresh token revokes the whole family after a 30 s grace window; `scope` may only narrow). Access token 1 hour, refresh token 60 days. 120 per minute per IP. |
| POST | `/oauth/revoke` | RFC 7009; revokes the whole authorization. Always answers 200. 60 per minute per IP. |

Scopes: `club:read` (view events, assortment, orders and invoices; forecasts and PDF links) and `club:write` (change orders, invoices and master data). The granted scopes are the requested ones intersected with the user's role (a viewer never gets `club:write`); on every request the effective scopes are the token's scopes intersected with the user's *current* role. Unknown scopes in a request are ignored.

The consent page lives in the web app and uses these endpoints, which need the normal login:

| Method | Path | Role | Body → result |
|---|---|---|---|
| GET | `/api/oauth/requests/:id` | viewer | → `{ client: { name, uri, redirectHost }, scopes, grantable, previouslyGranted, user, expiresAt }`: what the app asks for and what this user may grant |
| POST | `/api/oauth/requests/:id` | viewer | `{ approve: boolean }` → `{ redirectTo }`: the client's redirect URI with `code` (or `error=access_denied`), `state` and `iss` |
| GET | `/api/oauth/grants` | viewer | → `{ grants: [{ id, client: { name, uri }, scopes, createdAt, lastUsedAt }] }`, the user's own connected apps |
| DELETE | `/api/oauth/grants/:id` | viewer | → 204; revokes the grant and all its tokens |

## MCP endpoint

`POST /mcp`: Model Context Protocol over Streamable HTTP, stateless (see the [architecture](architecture.md#10-mcp-transport)). `GET`, `DELETE`, `PUT` and `PATCH` answer `405`. Body limit 2 MB.

- **Authentication:** `Authorization: Bearer <access token>` issued by the OAuth server above for the resource `${PUBLIC_URL}/mcp`. Without a valid token: `401` with `WWW-Authenticate: Bearer resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp", scope="club:read club:write"` (plus `error="invalid_token"` when a token was sent).
- **Origin:** a request with an `Origin` header is accepted only from `PUBLIC_URL`'s origin, `https://claude.ai`, `https://claude.com` and the origins in `MCP_ALLOWED_ORIGINS`; otherwise `403`.
- **Results:** `structuredContent` that matches the tool's output schema; text blocks with a short summary in the user's language and the JSON. Errors are results with `isError: true` and one sentence `"<code>: <what went wrong>. <what to do next>"` with the same codes as the REST API.
- **Visibility:** `tools/list` shows only the tools whose scope the token's effective scopes include. Calling a write tool without the scope returns `forbidden` (viewer) or an `insufficient_scope` challenge (editor whose token lacks `club:write`).
- Every tool declares `title`, `readOnlyHint` and `destructiveHint`; `destructiveHint: true` applies to `set_order_lines` and `record_invoice` (they can remove order lines or replace a stored invoice, so Claude asks for confirmation first) all others are `false`. There is no delete tool.

Inputs that reference an entity take a **ref**: the uuid or the exact name (case-insensitive). An **edition** is `{ "editionId": "…" }` or `{ "event": "Weihnachtsfeier", "year": 2026 }`. Times are local to the club (`"2026-12-11T16:00"`).

### Tools

Scope `club:read` is available to every role; `club:write` only to editors and admins whose token carries it. `read-only` tools never change business data; note that `suggest_order` stores the forecast run and `render_order_pdf` stores the rendered PDF, both with an audit entry. Tools marked *idempotent* give the same state when repeated; tools marked *destructive* can overwrite or remove data (`destructiveHint: true`).

| Tool | Scope | Arguments | Purpose |
|---|---|---|---|
| `list_events` | read | `includeInactive` (default false) | The club's events with their editions per year and status. The place to start. |
| `get_event_history` | read | `event`, `maxEditions` (1 to 20, default 5) | Ordered versus consumed per category and variety for past editions, in litres and bottles, with sold-out flags and `assumed` markers. |
| `get_edition` | read | `edition` | Key facts, order lines (suggested, ordered, consumed), invoice status of one edition. |
| `list_assortment` | read | `includeInactive`, `supplier` | Categories (with buffer), varieties (with substitute), articles and suppliers. |
| `suggest_order` | read | `edition`; `headcount`; `demandFactor` (0.1 to 5); `remove` (varieties); `add` (`variety`, `article?`, `initialSharePercent?`, `manualPackages?`); `swap` (`variety`, `article`); `bufferPercent` (per category); `historyCount` (1 to 10); `basedOnEvent` | Calculates the forecast and stores it; changes no order. Returns `forecastId`, `status` (`ok` or `needsInput` with questions in `missing`), `basis`, per-category targets and explanations, per-line suggestions and explanations, `removed`. |
| `render_order_pdf` | read | `edition`, `locale?` | Renders the order PDF and returns `url`, `filename`, `expiresAt`, `locale`. The link is valid for `PDF_LINK_TTL_MINUTES` (default 60). |
| `create_edition` | write | `event`, `year`, optional facts (`eventDate`, `handover`, `handoverAt`, `returnAt`, `location`, `invoiceRecipient`, `contactName`, `contactPhone`, `ordererName`, `ordererPhone`, `ordererEmail`, `headcount`, `notes`, `supplier`) | New draft edition, prefilled. No order lines yet. Not idempotent: `editionExists` if the year exists. |
| `update_edition` | write, idempotent | `edition`, `expectedVersion?`, `status?` (`draft`, `ordered`, `delivered`), `orderNumber?`, `orderDate?`, facts | Changes facts or status; `null` clears a field. |
| `apply_suggestion` | write, idempotent | `forecastId`, `overwriteManual` (false), `keepOthers` (false), `adjustments` (`article`, `packages`) | Writes a forecast into the order lines of a draft edition. |
| `set_order_lines` | write, idempotent, destructive | `edition`, `mode` (`merge` or `replace`), `lines` (`article`, `packages`, `note?`; at least one) | Sets ordered packages by hand; wine and other single-bottle articles count bottles. |
| `record_invoice` | write, idempotent, destructive | `edition`, `supplier?`, `invoiceNo?`, `invoiceDate?`, `lines` (1 to 200: `supplierArticleNo?`, `description`, `quantity`, `packageHint?`, `unitPrice`, `lineTotal`), `total`, `apply` (false) | Records and checks the invoice, matches the lines, returns discrepancies and unmatched lines with candidates. With `apply=true` it applies at once when everything is clean. |
| `confirm_invoice_mapping` | write, idempotent | `invoiceId`, `mappings` (`lineIndex` and `article` or `newArticle`), `rememberAlias` (true) | Maps lines to articles (or creates the substituted product) and learns the mapping. |
| `apply_invoice` | write, idempotent | `invoiceId`, `force` (false) | Writes the consumption, sold-out and the settled status. `invoiceUnmatched`, `invoiceDiscrepancies` unless forced. |
| `upsert_category` | write, idempotent | `id?`, `name`, `bufferPercent?` (0 to 500), `sortOrder?` | Create or update, matched by id, else by name. |
| `upsert_variety` | write, idempotent | `id?`, `name`, `category?`, `substitute?`, `substituteFactor?` (0 to 5), `active?`, `sortOrder?` | Create (category required) or update. |
| `upsert_article` | write, idempotent | `id?`, `supplier?`, `variety?`, `name`, `supplierArticleNo?`, `volumeMl?`, `unitsPerPackage?`, `packageLabel?`, `active?` | Matched by id, else supplier plus article number, else supplier plus name. Supplier, variety, volume and package size are required when creating. |
| `upsert_supplier` | write, idempotent | `id?`, `name`, `contactPerson?`, `phone?`, `email?`, `address?` | Create or update. |
| `upsert_event` | write, idempotent | `id?`, `name`, `defaultLocation?`, `defaultInvoiceRecipient?`, `defaultContactName?`, `defaultContactPhone?`, `defaultHandover?`, `defaultSupplier?`, `referenceEvent?`, `active?` | Create or update; a new event without history should name a `referenceEvent`. |

There is deliberately no tool that deletes entities (`set_order_lines` can remove lines with `packages: 0` or `mode: "replace"`, and `record_invoice` replaces a stored invoice, hence their destructive hint), and none that reads a single invoice (the invoice view comes back from `record_invoice`, `confirm_invoice_mapping` and `apply_invoice`).
