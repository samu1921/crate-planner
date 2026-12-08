# apps/web: developer guide

Vue 3 + Pinia + vue-router + vue-i18n, built with Vite. This is what you need to build a screen without touching shared files.

## Layout

```
src/
  main.ts, App.vue          bootstrap and app shell (header, nav, toasts, confirm dialog, error boundary)
  router.ts                 all routes (lazy), guards, ASSORTMENT_TABS
  i18n.ts                   vue-i18n instance, setLocale()
  style.css                 design tokens (CSS variables) + utility classes
  views/                    one file per route; large screens get a folder of parts next to them (views/edition/…)
  components/ui/            the UI kit (below); screen-specific components go in components/<area>/
  composables/              useAsync, useConfirm, useFormat, useDirtyGuard, useTitle, useNotify, useServerError
  stores/                   auth, club, assortment, toasts
  lib/api/                  typed REST client, one module per area, types.ts
  lib/http.ts               fetch core: api(), apiBlob(), ApiError, withQuery()
  lib/errors.ts             errorMessage(error, t)
  lib/api.ts                old import path: re-exports api, ApiError, errorText (keep for existing code)
test/                       vitest; helpers.ts has mountWithApp() and stubFetch(); setup.ts fails any test that sends an unstubbed request
```

Shared files (`router.ts`, `App.vue`, `style.css`, `components/ui/*`, `lib/*`, `stores/*`, `composables/*`, the catalogs `common/nav/errors/enums/units`) belong to the shell. If you need a change there, ask; do not edit them from a screen workstream. Relative imports use the `.js` suffix (`../lib/api/index.js`).

## Running two instances

`vite.config.ts` reads `VITE_API_TARGET` (server to proxy `/api`, `/oauth`, `/.well-known`, `/mcp` to, default `http://localhost:3000`) and `VITE_DEV_PORT` (default `5173`) from the environment or an `.env` file next to it:

```
VITE_API_TARGET=http://localhost:3100 VITE_DEV_PORT=5273 npm run dev --workspace=@crate-planner/web
```

## Calling the API

```ts
import { assortment, editions, type EditionDetail } from '../lib/api/index.js';

const edition = await editions.getEdition(id);                       // EditionDetail
await editions.updateEdition(id, { expectedVersion: edition.version, status: 'ordered' });
await editions.downloadEditionPdf(id, locale.value);                 // saves the file with the server's name
```

- One module per area: `auth users club assortment events editions forecasts invoices oauth audit health`, each function = one endpoint of `docs/plan/api-contract.md`. Types are in `lib/api/types.ts` and follow the server responses exactly (ids, names, `version`, club-local `YYYY-MM-DDTHH:mm`, invoice amounts in decimal euros, everything else in cents/millilitres).
- Every call returns the parsed body (`undefined` for 204) or throws `ApiError { status, code, details }`. Offline/timeouts are `code: 'offline'`.
- A 401 `notLoggedIn` from any call sends the user to the login page (the shell does this), so screens need no special handling.
- Request bodies use ids (`eventId`, `supplierId`, `articleId`, `varietyId` …) where the server accepts both ids and names.

### Showing errors

```ts
const notify = useNotify();
try { await editions.setOrderLines(id, body); notify.success('edition.saved'); }
catch (e) { notify.error(e); }            // toasts take i18n keys / errors and are translated when shown (they follow a language switch); notify.message(e) gives the text for inline display
```

`errorMessage(error, t)` maps `errors.<code>` and uses richer variants when the server sent details (`validationField` with `fields: { path: label }`, `forbiddenRole`, `ambiguousRefCandidates`, `unknownRefNamed`). Unknown codes show `errors.unknown`. Handle `versionConflict` yourself where you can offer "reload"; the message already says so.

## Stores

| Store | Use |
|---|---|
| `useAuthStore()` | `user`, `can('editor')`, `canEdit`, `isAdmin`, `changeLocale()`, `logout()` |
| `useClubStore()` | `club` (loaded after login), `timezone`, `logoUrl`, `ensure()`, `update(patch)`, `uploadLogo(file)`, `removeLogo()` |
| `useAssortmentStore()` | flat lists with ids (`categories`, `varieties`, `articles`, `suppliers`, inactive included), maps `articleById` …, `activeArticles`, `varietiesOf(categoryId)`, `articlesOf(varietyId)`. Call `await store.ensure()` before use. Mutate with `await store.run(() => assortmentApi.createArticle(…))`: the lists reload afterwards, also when the change failed |
| `useToastsStore()` | usually through `useNotify()` |

## Composables

- `useAsync(fn)` returns `{ data, error, loading, loaded, run, retry }`. Runs on mount when `fn` takes no arguments; only the latest run counts. Pair with `<UiLoadState :loading :error :ready="loaded" @retry="retry">`.
- `useConfirm().confirm({ title, message?, confirmLabel?, danger? })` resolves to a boolean. The dialog is mounted by the shell.
- `useFormat()`: `litres(ml)`, `litresValue(l)`, `money(cents)`, `euros(decimal)`, `date('YYYY-MM-DD')`, `localDateTime('YYYY-MM-DDTHH:mm')`, `dateTime(instant)`, `instantDate(instant)` (the calendar day of an instant in the club's zone), `integer(n)`, `percent(n)`, `packages(count, unitsPerPackage)` ("4 Kisten"/"6 Flaschen"), `packageLabel(article)`.
- `useServerError(fieldCodes, labels?)`: keeps the last error of a form submit; `field(name)` is the message for codes that belong to one field (`usernameTaken` → `username`), `general()` the rest for the dialog's alert, `clear()` resets.
- `useDirtyGuard(() => form.dirty)`: confirm before leaving the page or closing the tab with unsaved changes. Only works in a component rendered by the router.
- `useTitle(() => 'Weihnachtsfeier 2026')`: browser tab title of the page.

## Formatting rules

Never format numbers, money, volumes or dates by hand and never put them into catalog strings pre-formatted by yourself; use `useFormat()` (or vue-i18n `n()`/`d()`). Volumes are integer millilitres, money integer cents (invoice endpoints: decimal euros), calendar days `YYYY-MM-DD`, local times `YYYY-MM-DDTHH:mm` in the club's zone. Counts of packages go through `packages()` so plurals and the bottle/crate wording are right.

## UI kit (`components/ui/`)

Import each component directly (`import UiButton from '../components/ui/UiButton.vue'`). All are keyboard-usable and follow light/dark through CSS variables. Props marked * are required.

| Component | Props / slots |
|---|---|
| `UiButton` | `variant` primary\|secondary\|danger\|ghost, `size` md\|sm, `loading`, `disabled`, `type` (default `button`), `to` (renders a link); slots default, `icon` |
| `UiIconButton` | `label`* (accessible name + tooltip), `variant` ghost\|secondary\|danger, `pressed`, `disabled`; default slot = icon |
| `UiField` | `label`*, `hint`, `error` (translated text), `required`; wraps one control and wires id/aria/required to it |
| `UiInput` | `v-model` string (number or null for `type="number"`), `type`; other attrs go to `<input>` and win over its defaults (`type="number"` sets `inputmode="decimal"`; pass `inputmode="numeric"` or `"decimal"` for a text field that holds a number) |
| `UiPicker` | searchable single choice for long lists: `v-model` id (`''` = nothing), `options` `{id,label,hint?}[]`, `placeholder`, `disabled`, `emptyText` (default `common.noMatches`); emits `pick`; works inside `UiField` |
| `UiTextarea` | `v-model` string\|null, `rows` |
| `UiSelect` | `v-model` string, `options` `{value,label,disabled?}[]` or own `<option>`s, `placeholder` |
| `UiCheckbox` | `v-model` boolean, `label`*, `hint` |
| `UiNumberStepper` | `v-model` number, `min` (0), `max`, `step`; −/+ buttons, arrow keys, clamps on blur |
| `UiDateInput` | `v-model` `YYYY-MM-DD` \| null |
| `UiDateTimeInput` | `v-model` `YYYY-MM-DDTHH:mm` \| null |
| `UiFormDialog` | a `UiDialog` around one form: `v-model:open`, `title`*, `description`, `size`, `dirty`* (closing asks before discarding), `busy`, `error` (translated text for errors no field shows), `submitLabel`, `submitVariant`; default slot = fields; emits `submit`. Pair with `useServerError` |
| `UiDialog` | `v-model:open`, `title`*, `description`, `size` sm\|md\|lg, `dismissable`; slots default, `footer`; focus trap, Esc, restores focus |
| `UiTable` | `columns` `{key,label,align?,rowHeader?,labelHidden?}[]`*, `rows`*, `rowKey`*, `caption`*, `stack` auto\|never; cell slots `cell-<key>` (`row`, `value`), `empty`; stacks to cards when its container is narrower than 38rem |
| `UiBadge` | `tone` neutral\|accent\|info\|success\|warning\|danger |
| `EditionStatusBadge` | `status`* |
| `UiTabs` | `tabs` `{key,label,to?,count?}[]`*, `label`*, `v-model` active key. With `to`: links (router), else `role="tab"` buttons (panel id `tab-panel-<key>`) |
| `UiEmptyState` | `title`*, `description`; slots `icon`, `actions` |
| `UiSpinner`, `UiSkeleton` | `size` / `lines`, `height` |
| `UiAlert` | `variant` info\|success\|warning\|error, `title`; slots default, `actions` |
| `UiLoadState` | `loading`, `error`, `ready`; slots default, `skeleton`; emits `retry` |
| `PageHeader` | `title`*, `subtitle`, `back` (route location), `backLabel`; slots `meta`, `actions` |
| `UiCard` / `UiSection` | `flush` / `title`*, `description`; `UiSection` slot `actions` |

Layout helpers in `style.css`: `.page`, `.stack`, `.stack-sm`, `.stack-lg`, `.cluster` (`.end`, `.between`), `.grid-2`, `.grid-3` (one column on phones), `.span-all`, `.num`, `.nowrap`, `.muted`, `.small`, `.visually-hidden`, `.no-print`. Colours, spacing, radii come from the `--…` variables at the top of `style.css`; do not use raw colours.

## i18n rules

- Every visible string comes from the catalogs in `packages/i18n/locales/{de,en}/<namespace>.json`; keep both files in step. Your namespaces: 5B `dashboard edition orderLines forecast history invoice`, 5C `assortment events users club account`. `common nav errors enums units` are the shell's: reuse them (`common.save`, `common.cancel`, `common.delete`, `common.edit`, `common.create`, `common.back`, `common.retry`, `enums.editionStatus.*` …). If a generic word is missing, ask for it rather than duplicating it.
- The check (`npm test` in `packages/i18n`) rejects text nodes and static `title`/`placeholder`/`aria-label`/`alt`/`label` attributes in `.vue` templates and unknown literal `t('a.b')` keys, comments included. Use bound attributes (`:aria-label="t('…')"`). Component props named `label`/`title` are fine when bound (`:label="t('…')"`).
- Enum values: ``t(`enums.editionStatus.${status}`)``. User data (names, notes) is never translated.

## Testing

Vitest + `@vue/test-utils` + happy-dom (`npm test --workspace=@crate-planner/web`).

```ts
import { mountWithApp, stubFetch } from './helpers.js';

stubFetch({ 'GET /api/editions': { editions: [] } });          // or a function (url, init) => body | Response
const { wrapper, router, auth } = await mountWithApp(DashboardView, { user: { role: 'viewer' }, locale: 'en', route: '/' });
expect(wrapper.text()).toContain('…');
```

`mountWithApp(component, { user, locale, route, props, slots, attach })` builds a fresh Pinia, the real i18n instance and the real routes on an in-memory history, with the auth store already filled (`user: null` = signed out). `attach: true` for focus tests and dialogs (they teleport to `document.body`). Call `vi.unstubAllGlobals()` in `afterEach`. Every request must be stubbed: `test/setup.ts` makes a request nobody stubbed throw and fails the test naming it (routes behind the router, such as the dashboard, count too). Test behaviour (what the user sees and what is sent), not markup details.
