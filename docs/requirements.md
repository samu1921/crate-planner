# Requirements

**English** · [Deutsch](requirements.de.md)

This document records what crate-planner was built for: the starting point, the goals, the scenario it was designed against and the requirements derived from it, including what is deliberately not part of it. Each functional requirement links to the [feature description](features.md) and to the part of the [architecture](architecture.md) that implements it.

Status: **Done** (implemented in v0.1) · **Out of scope** (deliberately not built, see [section 7](#7-out-of-scope)) · **Idea** (see the [roadmap](roadmap.md))

## 1. Starting point

A club (the reference case is a music society) holds a few recurring events every year: a Christmas party, an autumn concert, a summer party. For each of them somebody orders drinks from the local store: so and so many crates of beer, cola, lemonade, water, plus wine by the bottle. The order was a spreadsheet and a guess based on last year's invoice. Three things make this error-prone:

- **The invoice is the only record of what was drunk**, and it lists what the store billed, not what was ordered. Crates that were not opened go back; items that sold out hide real demand.
- **Brands and crate sizes change** between years (a cola in 0.33 l glass bottles becomes 0.5 l PET), so a table by article number breaks.
- **The order has to reach the store** as a document with dates, contacts and quantities, and the invoice has to be checked against it afterwards.

crate-planner keeps the assortment, the orders and the invoices of every event and year in one place, derives the next order from the billed history, produces the order sheet and settles the invoice. A conversation with Claude can do all of it as well.

## 2. Goals

| # | Goal | Status |
|---|---|---|
| G1 | **Forecast the order** of an upcoming event from the billed consumption of earlier editions, and make every number explainable. | Done |
| G2 | **Brand- and size-independent history:** the history is kept per *variety* in millilitres, so a change of article does not break it. | Done |
| G3 | **Produce the order sheet** (one A4 page, German or English) for the store. | Done |
| G4 | **Settle the invoice:** check it, match its lines to articles (and learn the matches), write the consumption back, so the next forecast improves. | Done |
| G5 | **Operate it from Claude** as a custom connector, with the user's own rights and without any AI key on the server. | Done |
| G6 | **Run on a small server next to other apps:** one image, PostgreSQL, no ports 80/443 of its own, backups included. | Done |
| G7 | **German and English** everywhere a user sees text. | Done |

## 3. Reference scenario

The first real use is the drink order of a music society. It served as the test case for every requirement; the anonymised sample data in `data/seed.example.json` follows it.

- Two events: **Weihnachtsfeier** (Christmas party, order picked up at the store) and **Herbstkonzert** (autumn concert, delivery to the hall). Both are ordered from the same supplier.
- Seven categories with a 25 % buffer each: beer, cola and mixes, lemonade and spritzer, sparkling water, still water, wine, juice.
- Varieties without brand or size ("Export", "Pils", "Cola Zero", "Wein rot") and articles with the store's article number, bottle size and bottles per crate (20 × 0.5 l, 24 × 0.33 l, 12 × 1.0 l); wine is ordered by the bottle (1 per package).
- Editions of past years are settled from the store's invoices. A year's order that is not known any more can be flagged as *assumed* (imported through the seed file, see F13).
- A new event without history (a summer party) borrows the history of a reference event, scaled by headcount.
- Typical requests: "like last year, but 10 % more people", "no rosé this time", "add orange juice", "the store substituted our cola with another brand".

## 4. Roles

| Role | May | Status |
|---|---|---|
| Viewer | read everything (events, editions, assortment, history), run a forecast without applying it, download the order PDF, connect Claude with read access | Done |
| Editor | everything a viewer may, plus change assortment, events, editions, order lines and invoices; connect Claude with write access | Done |
| Admin | everything an editor may, plus manage users, club settings and the logo, read the audit log, delete master data, events and draft editions | Done |

The role is checked on every request. For Claude the effective rights are the intersection of what was granted at consent and the user's *current* role, so a demoted user loses write tools at once.

## 5. Functional requirements

Detailed descriptions are in the [feature tour](features.md); the endpoints are in the [HTTP API](api.md).

| # | Requirement | Status |
|---|---|---|
| **Events** | | |
| F1 | Recurring **events** with defaults that are copied into each new edition: location, invoice recipient, contact person, handover type (delivery or pickup), default supplier. An event can be inactive. | Done |
| F2 | An event may name a **reference event**, whose history is used while the event has none of its own. Reference chains must not be circular. | Done |
| **Editions** | | |
| F3 | An **edition** is one occurrence of an event in a year, **one per event and year**, with key facts: event date, handover type and date, return of empties, location, invoice recipient, contact on site, orderer, headcount, notes (printed on the PDF), one supplier. A new edition is prefilled from the previous one, else from the event, else from the club. | Done |
| F4 | Status flow **draft → ordered → delivered → settled**. *Ordered* sets the order date and generates the order number (`<prefix>-<YYYYMMDD>`, with `-2`, `-3` … on a collision); *settled* is reached only by applying an invoice and is not left again through a status change. | Done |
| F5 | **Concurrent edits** from the web app and from Claude must not overwrite each other: editions carry a version, a write with a stale version is refused (`versionConflict`). | Done |
| F6 | Only **draft** editions can be deleted, and only by an admin. | Done |
| **Assortment** | | |
| F7 | **Categories** (demand pools such as beer or juice) with a buffer in percent (0 to 500) and a sort order. | Done |
| F8 | **Varieties** (what people drink, without brand and size) in a category, with an optional **substitute variety** and a factor: if the variety is dropped from an order, its demand goes to the substitute. | Done |
| F9 | **Articles** (what is ordered and invoiced): supplier, article number, name, bottle volume in ml, bottles per package, optional own package label, active flag. An article number is unique per supplier. | Done |
| F10 | **Suppliers** with contact data. Master data in use cannot be deleted (`inUse`). | Done |
| **Order** | | |
| F11 | **Order lines** per edition and article carry the last suggested quantity next to the ordered quantity, so the app shows suggestion versus final value. Lines changed by hand survive a new suggestion unless overwriting is requested. Lines can have an internal note. | Done |
| F12 | **Consumption** (bottles billed) is written to the lines when an invoice is applied. A line is **sold out** automatically when everything ordered was consumed, unless an editor set the flag by hand. | Done |
| F13 | An order that is not known any more can be marked **assumed** (`orderAssumed`); the flag is shown in the history. Assumed orders can only be imported through the seed file (`origin` `assumed` on the line); there is no REST, MCP or UI path to set them. | Done |
| **Forecast** | | |
| F14 | **Forecast** per edition from the settled editions of the event (newest first, default last three, weights 3/2/1), sold-out items raised by 25 %, scaled by headcount when all editions and the target have one, otherwise by an optional demand factor, plus the category buffer, rounded up to whole packages, at least one per selected article. | Done |
| F15 | Options per run: headcount, demand factor, number of editions, buffer per category, **remove** varieties, **add** varieties (with initial share or fixed quantity), **swap** the article of a variety, base the forecast on another event. | Done |
| F16 | The engine **never guesses**: if data is missing (a new variety without share, a new category, no history) the result is `needsInput` with the questions to ask. | Done |
| F17 | A forecast is **explained**: per category and per line, in the user's language. | Done |
| F18 | A forecast is **stored**; applying it is a separate step that is refused when the order changed since (`forecastStale`). Viewers may calculate a forecast, only editors may apply it. | Done |
| F19 | A **history view** per event: ordered versus consumed per variety and edition, in bottles and litres, with sold-out and assumed markers. | Done |
| **Order PDF** | | |
| F20 | A one-page **order PDF** (A4) with club header and logo, order number and date, key facts, a table of articles with package and quantity, notes and a standard note ("Unopened crates will be returned." by default), in German or English. Rendered on demand for logged-in users; for Claude as a short-lived link (a random 32-byte bearer link of which only the SHA-256 is stored; default 60 minutes, `PDF_LINK_TTL_MINUTES`). | Done |
| **Invoice** | | |
| F21 | **Record the invoice** of an edition from structured lines (article number, text, quantity, package text, unit price, line total, total). Entry in the web app by form or by pasting a table; Claude reads a photo or PDF and sends the lines. One invoice per edition; recording again replaces it. | Done |
| F22 | **Validate** arithmetic (quantity × unit price = line total, lines add up to the total, tolerance one cent), whole positive quantities, and package and volume against the matched article. Deposit lines (Pfand) count towards totals but not towards consumption. | Done |
| F23 | **Match** lines to articles: learned alias, then article number, then fuzzy name. Unmatched lines come with candidates. | Done |
| F24 | **Confirm** a match, optionally creating a new article for a substitute product, and **remember** it for the next invoice. | Done |
| F25 | **Apply** the invoice: write the consumption, set sold-out, settle the edition. Refused while lines are unmatched or discrepancies exist, unless forced (never for non-whole quantities). Applying again replaces, never adds. | Done |
| **Users and access** | | |
| F26 | **Users** with username, password (at least 12 characters), role and language; created by an admin, no self-signup. The last admin cannot be demoted or deleted; nobody can delete themselves. | Done |
| F27 | **Sessions** with a cookie, sliding lifetime (30 days by default); a password change signs out the other sessions, a password reset by an admin signs the user out everywhere. | Done |
| F28 | **Club settings:** name, short name, legal name, orderer, order number prefix, standard note, time zone, default language, logo (PNG, JPEG, WebP or SVG up to 1 MB). | Done |
| F29 | **Audit log:** every data change records who (user), through which channel (web or Claude with the OAuth client) and what; readable by admins. Logins, password changes and a user's own language change are not logged. | Done |
| **Claude** | | |
| F30 | An **OAuth 2.1 authorization server** in the app (dynamic client registration and Client ID Metadata Documents, PKCE, refresh tokens with rotation) and an **MCP server** at `/mcp` with 18 tools (read, forecast, write, PDF, invoice, master data). Scopes `club:read` and `club:write`; a viewer can only grant read. | Done |
| F31 | A **consent page** in the web app behind the normal login; remembered per user and client; **Account → Connected apps** lists and revokes connections. | Done |
| **Operation** | | |
| F32 | **Seed import** from a JSON file (idempotent), so master data and past editions with invoices can be loaded in one step. | Done |
| F33 | **German and English** web app, PDF, Claude summaries and forecast explanations; the language is set per user. | Done |

## 6. Non-functional requirements

| # | Requirement | Status |
|---|---|---|
| N1 | **Correctness of quantities:** volumes in integer millilitres, money in integer cents, rounding up with a tolerance of 1e-9 so floating-point noise never costs an extra package. | Done |
| N2 | **Deterministic domain logic:** the forecast and invoice functions are pure (no I/O, no clock, no randomness) and unit-tested, including a sanity check against the sample history. | Done |
| N3 | **Security:** Argon2id password hashes; only hashes of session cookies, OAuth tokens, codes and PDF links in the database; `HttpOnly`, `SameSite=Lax` cookies (`Secure` over HTTPS); JSON-only state changes as CSRF guard; rate limits on login and OAuth; audience-bound tokens; SSRF guard for client metadata documents; `Origin` check on `/mcp`. | Done |
| N4 | **Tenant isolation:** every club-owned table has a `club_id` and every query filters by the caller's club; ids of other clubs answer `404 notFound`. | Done |
| N5 | **Stable error codes** instead of prose; the web app translates them. | Done |
| N6 | **No hardcoded UI text:** every visible string comes from the catalogs, checked in CI. | Done |
| N7 | **Simple operation:** one image for server and web app, migrations on startup, a health endpoint, periodic database dumps, container logs on stdout. | Done |
| N8 | **Coexistence:** the stack never binds ports 80/443; it joins a shared proxy network, so several apps can share one server and one certificate setup. | Done |
| N9 | **Claude connector limits respected:** public HTTPS endpoint, streamable HTTP transport, every tool declares its title and read-only/destructive hints, results stay well below the size limit, PDFs are delivered as links (connectors cannot transfer files). | Done |
| N10 | **Tests** for behaviour at every layer: domain unit tests, server integration tests against PostgreSQL (REST, OAuth, MCP over HTTP with the SDK client, PDF with a mocked renderer), web component tests, and an end-to-end walkthrough in a browser. | Done |
| N11 | **License:** AGPL-3.0-or-later. | Done |

## 7. Out of scope

These are decisions, not gaps. Some of them appear as ideas on the [roadmap](roadmap.md).

| Not in v1 | Why |
|---|---|
| **IMAP or email import** of invoices | Invoices arrive as photos or PDFs and are read by Claude in a conversation; a mailbox integration would need credentials and a parser on the server. |
| **Sending email** (orders to the store, notifications) | The order sheet is downloaded and sent by a person. The server has no mail configuration. |
| **Server-side AI calls**, no Anthropic API key on the server | Claude does the reading and the conversation on the user's side and calls the tools. The server stays deterministic and free of third-party AI credentials. |
| **Deleting through MCP** | No tool deletes anything. Tools that can overwrite data (`set_order_lines`, `record_invoice`) declare `destructiveHint: true`, so Claude asks first; all others declare `false`. Deleting is done in the web app by an admin. |
| **Self-signup** | An admin creates the accounts. |
| **Several clubs in one installation** | The data model is multi-tenant and every query is scoped to the user's club, but nothing creates a second club: the startup bootstrap creates one, and there is no screen for more. |
| **Prices and budgets** | Invoice amounts are only checked for consistency. The order sheet shows no prices, and nothing is reported by cost. |
