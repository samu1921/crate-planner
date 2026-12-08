# Roadmap

**English** · [Deutsch](roadmap.de.md)

Where crate-planner stands and what could come next. The numbers (F…, N…) refer to the [requirements](requirements.md).

## Status

Version 0.1 covers the whole club workflow of the [reference scenario](requirements.md#3-reference-scenario): plan the order from the history, print it, settle the invoice, do all of it from Claude.

## What v1 has

| Area | Contents |
|---|---|
| Foundation | npm workspaces, Fastify server, PostgreSQL with Drizzle migrations, users and roles (viewer, editor, admin), sessions, club settings with logo, German and English web app shell, seed importer (F26 to F28, F32, F33) |
| Domain library | forecast engine with explanation, order history, invoice parsing, validation, matching and aggregation, all pure and test-driven (F14 to F19, F21 to F25) |
| Service layer, REST API, PDF | assortment, events, editions, order lines, forecasts, invoices behind one service layer; order PDF through Gotenberg; audit log (F1 to F13, F20, F29) |
| OAuth and MCP | OAuth 2.1 authorization server (dynamic registration, client metadata documents, PKCE, rotating refresh tokens), consent page, connected apps, MCP endpoint with 18 tools (F30, F31) |
| Web app | overview, edition page (key facts, suggestion next to the order, explanation, consumption, PDF, history), invoice review with mapping, assortment, events, users, club, account |
| Operations | one image, compose stack with PostgreSQL, Gotenberg and a backup service, shared edge Caddy, local standalone override, CI, release workflow with multi-architecture images (N7, N8, N11) |
| Quality | tests at every layer, an end-to-end walkthrough in a browser with screenshots, catalog checks for translations (N6, N10) |

## Left out on purpose

These are decisions for v1, not gaps (see [out of scope](requirements.md#7-out-of-scope)):

- Import of invoices from a mailbox (IMAP or email).
- Sending email, whether orders to the store or notifications.
- AI calls from the server; no Anthropic API key is ever needed on the server.
- Deleting anything through MCP; deleting is a web-app action for admins.
- Self-signup; an admin creates accounts.
- Several clubs in one installation (the data model is ready, the app serves one club).
- Prices and budgets; invoice amounts are only checked for consistency.

## Ideas

Ideas, not commitments. They are listed because they came up while building, and each one touches a decision above.

- **Deleting through MCP, with confirmation.** Tools that delete (an unused article, a draft edition) with `destructiveHint: true`, so that Claude asks the user before each call, and admin-only.
- **Email import of invoices.** Read invoices from a dedicated mailbox, hand them to the same record, match and review flow. Needs credentials and a decision where the document is read (Claude, not the server).
- **Sending the order by email** from the edition page, with the PDF attached and a copy for the club.
- **Several clubs.** A club switcher, club creation and per-club defaults, on top of the existing `club_id` scoping and per-club roles.
- **Minimum extra bottles per category.** The forecast for wine comes out lower than a hand estimate when the club likes to have spare bottles that go back unopened. An optional minimum per article or category would encode that rule instead of the percentage buffer.
- **Prices and cost per event.** Keep the invoice amounts per article and year, show the cost of an edition and of a forecast, compare years.
- **A tool to read a recorded invoice**, so Claude can pick up a half-finished review in a later conversation without recording again.
- **Reminders** (order deadline, collection date, invoice still open) shown on the overview or sent by email.
- **Return of empties and deposit.** Track crates and deposit per edition instead of treating deposit lines only as non-consumption.
- **Export** of history and orders as CSV or spreadsheet.
- **Two-factor authentication** for admins and editors.
- **More languages** besides German and English (the catalogs and the check script already make this a matter of adding files).
- **Invitation links** instead of admin-created passwords.
