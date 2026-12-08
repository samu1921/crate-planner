// End-to-end walkthrough of the web UI, with screenshots: `npm run e2e` (needs the Docker stack running and seeded
// with data/seed.example.json). Runs inside the Playwright Docker image, so no browser has to be installed locally.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

if (!process.env.ADMIN_PASSWORD && existsSync('.env')) process.loadEnvFile('.env');
const BASE = process.env.BASE ?? 'http://localhost:3100';
const OUT = process.env.OUT ?? 'e2e/screenshots/';
const username = process.env.ADMIN_USERNAME ?? 'admin';
const password = process.env.ADMIN_PASSWORD;
if (!password) throw new Error('ADMIN_PASSWORD is not set (see .env.example).');
mkdirSync(OUT, { recursive: true });

const errors = [];
const browser = await chromium.launch();
const step = (text) => console.log(`• ${text}`);
const check = (condition, message) => {
  if (!condition) errors.push(message);
};

const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 1360, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
/** The login page asks who is signed in before anyone is: that 401 is expected there */
let signedOut = true;
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  if (signedOut && /status of 401/.test(m.text())) return;
  // The invoice page asks for the invoice of an edition and treats "none yet" (404) as an empty state
  if (/status of 404/.test(m.text()) && /\/api\/editions\/[0-9a-f-]+\/invoice$/.test(m.location().url)) return;
  errors.push(`console: ${m.text()}`);
});
const shot = (name, fullPage = true) => page.screenshot({ path: `${OUT}${name}.png`, fullPage });
const heading = (name) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
const nav = (name) => page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('link', { name, exact: true }).click();
const toast = (text) => page.getByRole('status').filter({ hasText: text }).first().waitFor();
const api = async (path) => (await page.request.get(`${BASE}/api${path}`)).json();

// A failed step rejects the top-level await, which Node reports as an uncaught exception
const fail = async (error) => {
  console.error('FAILED:', String(error?.message ?? error).split('\n')[0]);
  for (const [i, p] of context.pages().entries()) await p.screenshot({ path: `${OUT}failure-${i}.png`, fullPage: true }).catch(() => {});
  console.log(JSON.stringify({ errors }, null, 2));
  process.exit(1);
};
process.on('unhandledRejection', fail);
process.on('uncaughtException', fail);

/** The language switch in the user menu (it is saved to the account, so every run puts it back to German) */
async function setLanguage(code) {
  await page.locator('summary.link-button').click();
  await page.locator('.user-menu-panel select').selectOption(code);
  // The menu closes with the route change only; close it for the screenshot
  await page.keyboard.press('Escape');
}

// --- 1. Login and dashboard ---
step('login');
await page.goto(`${BASE}/login`);
await page.getByLabel('Benutzername').fill(username);
await page.getByLabel('Passwort').fill(password);
await shot('01-login');
await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
await heading('Übersicht');
signedOut = false;
if ((await page.locator('.user-menu-panel select').inputValue()) !== 'de') await setLanguage('de');
await page.getByRole('heading', { name: 'Offene Termine' }).waitFor();
await page.locator('details.settled summary').click();
await shot('02-dashboard');

// --- 2. The event and its settled editions ---
step('event and settled editions');
await nav('Veranstaltungen');
await heading('Veranstaltungen');
await shot('03-events');
await page.getByRole('link', { name: 'Weihnachtsfeier', exact: true }).click();
await heading('Weihnachtsfeier');
await page.getByRole('link', { name: '2025', exact: true }).waitFor();
await shot('04-event');
await page.getByRole('link', { name: '2025', exact: true }).click();
await heading('Weihnachtsfeier 2025');
await page.getByText('Verbrauch').first().waitFor();
await shot('05-edition-settled');

// --- 7a. Invoice of a settled edition ---
step('invoice of a settled edition');
await page.getByRole('link', { name: 'Rechnung prüfen' }).click();
await heading('Rechnung Weihnachtsfeier 2025');
await page.getByRole('heading', { name: 'Erfasste Rechnung' }).waitFor();
await shot('06-invoice-settled');

// --- 3. New edition (first free year from 2026, so a re-run does not collide) ---
step('create edition');
const { events } = await api('/events');
const event = events.find((e) => e.name === 'Weihnachtsfeier');
const taken = new Set(event.editions.map((e) => e.year));
let year = 2026;
while (taken.has(year)) year++;
await nav('Übersicht');
await page.getByRole('button', { name: 'Neuer Termin' }).click();
const dialog = page.getByRole('dialog', { name: 'Neuer Termin' });
await dialog.getByLabel('Veranstaltung').selectOption({ label: 'Weihnachtsfeier' });
await dialog.getByLabel(/^Jahr/).fill(String(year));
await shot('07-new-edition-dialog', false);
await dialog.getByRole('button', { name: 'Termin anlegen' }).click();
await heading(`Weihnachtsfeier ${year}`);
const editionId = page.url().split('/').pop();
await page.getByText('Noch keine Bestellpositionen').waitFor();
await shot('08-edition-draft');

// --- 4. Suggestion ---
step('suggest order');
const expected = {
  Export: 4, Pils: 2, Apfelschorle: 2, 'Cola Mix': 3, Zitronenlimonade: 1, Mineralwasser: 3, 'Stilles Wasser': 2, Fanta: 1, Cola: 2, 'Cola Zero': 2,
  'Wein rot': 6, 'Wein weiß': 4, 'Wein rosé': 3,
};
const perVariety = (lines, key) => {
  const sums = {};
  for (const line of lines) sums[line.variety.name ?? line.variety] = (sums[line.variety.name ?? line.variety] ?? 0) + line[key];
  return sums;
};
const [suggestion] = await Promise.all([
  page.waitForResponse((r) => r.url().includes(`/api/editions/${editionId}/forecast`) && r.request().method() === 'POST'),
  page.getByRole('button', { name: 'Mengen vorschlagen' }).click(),
]);
const forecast = await suggestion.json();
check(forecast.status === 'ok', `forecast status ${forecast.status}`);
const suggested = perVariety(forecast.lines, 'suggestedPackages');
check(JSON.stringify(suggested, Object.keys(expected).sort()) === JSON.stringify(expected, Object.keys(expected).sort()), `suggested quantities differ: ${JSON.stringify(suggested)}`);
await page.getByRole('heading', { name: 'In die Bestellung übernehmen' }).waitFor();
await page.getByRole('heading', { name: 'In die Bestellung übernehmen' }).scrollIntoViewIfNeeded();
await shot('09-suggestion-trace');
await page.getByRole('button', { name: 'Vorschlag übernehmen' }).click();
await toast('Vorschlag übernommen.');
await page.getByText('Dieser Vorschlag wurde in die Bestellung übernommen.').waitFor();
const applied = await api(`/editions/${editionId}`);
check(applied.lines.length === Object.keys(expected).length, `order has ${applied.lines.length} lines`);
const ordered = perVariety(applied.lines, 'orderedPackages');
check(JSON.stringify(ordered, Object.keys(expected).sort()) === JSON.stringify(expected, Object.keys(expected).sort()), `ordered quantities differ: ${JSON.stringify(ordered)}`);
await page.getByRole('heading', { name: 'Bestellung', exact: true }).scrollIntoViewIfNeeded();
await shot('10-suggestion-applied');

// --- 5. Edit a line, dirty guard, save ---
step('edit a line');
const stepper = page.getByLabel('Bestellte Kisten für Kaiser Export');
check((await stepper.inputValue()) === '4', 'Kaiser Export starts at 4 crates');
await page.getByRole('button', { name: 'Mehr' }).first().click();
check((await stepper.inputValue()) === '5', 'Kaiser Export is 5 crates after +1');
await page.getByRole('region', { name: /ungespeicherte Änderung/ }).waitFor();
await shot('11-line-edited');
// Leaving with unsaved changes asks first; staying keeps the edit
await nav('Veranstaltungen');
const guard = page.getByRole('dialog', { name: 'Änderungen verwerfen?' });
await guard.waitFor();
await shot('12-dirty-guard', false);
await guard.getByRole('button', { name: 'Weiter bearbeiten' }).click();
await guard.waitFor({ state: 'hidden' });
check(page.url().endsWith(`/editions/${editionId}`), 'staying left the edition page');
check((await stepper.inputValue()) === '5', 'the edit survived staying on the page');
await page.getByRole('button', { name: 'Bestellung speichern' }).click();
await toast('Bestellung gespeichert.');
await page.getByRole('region', { name: /ungespeicherte Änderung/ }).waitFor({ state: 'detached' });
const saved = await api(`/editions/${editionId}`);
check(saved.lines.find((l) => l.article.name === 'Kaiser Export')?.orderedPackages === 5, 'saved quantity is 5');
await shot('13-line-saved');

// --- 6. Order PDF in both languages ---
step('order PDF');
for (const lang of ['de', 'en']) {
  await page.getByLabel('Sprache des PDFs').selectOption(lang);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Bestell-PDF' }).click()]);
  const bytes = readFileSync(await download.path());
  check(bytes.subarray(0, 5).toString('latin1') === '%PDF-', `${lang} PDF does not start with %PDF-`);
  check(bytes.length > 5_000, `${lang} PDF is only ${bytes.length} bytes`);
  writeFileSync(`${OUT}order-${lang}.pdf`, bytes);
  console.log(`  ${download.suggestedFilename()} (${bytes.length} bytes)`);
}

// --- 9. English UI ---
step('english UI');
await setLanguage('en');
await page.getByRole('heading', { level: 1, name: `Weihnachtsfeier ${year}` }).waitFor();
await page.getByRole('heading', { name: 'Order', exact: true }).waitFor();
await shot('14-edition-en');
await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Overview', exact: true }).click();
await page.getByRole('heading', { level: 1, name: 'Overview', exact: true }).waitFor();
await shot('15-dashboard-en');
await setLanguage('de');
await heading('Übersicht');

// --- 7b. Pasting invoice lines (not submitted: the edition is still a draft) ---
step('invoice paste');
await page.getByRole('link', { name: `Weihnachtsfeier ${year}` }).click();
await heading(`Weihnachtsfeier ${year}`);
await page.goto(`${BASE}/editions/${editionId}/invoice`);
await heading(`Rechnung Weihnachtsfeier ${year}`);
await page.getByLabel('Rechnungsnummer').fill('R-E2E-1');
await page.locator('details.paste summary').click();
await page.getByLabel('Tabellentext').fill(
  ['620\tWasseralfinger Spezial\t6\t20 x 0,50 l\t12,50\t75,00', '1883\tKaiser Kellerpils\t4\t20 x 0,33 l\t11,00\t44,00', 'Artikel ohne Nummer\t2\t5,00\t10,00'].join('\n'),
);
await page.getByRole('button', { name: 'Eingefügte Zeilen übernehmen' }).click();
await page.getByText('3 Zeilen hinzugefügt.').waitFor();
await shot('16-invoice-paste');
// The pasted lines are unsaved work: leaving asks first
await page.getByRole('link', { name: 'Zurück zum Termin' }).click();
await page.getByRole('dialog', { name: 'Änderungen verwerfen?' }).getByRole('button', { name: 'Verwerfen und verlassen' }).click();
await heading(`Weihnachtsfeier ${year}`);

// --- 8. Assortment, events, users, club, account ---
step('assortment');
await nav('Sortiment');
await heading('Sortiment');
const tabs = page.getByRole('navigation', { name: 'Bereiche des Sortiments' });
// A tab's name carries its row count ("Kategorien7"), so match the start only
for (const tab of ['Kategorien', 'Sorten', 'Artikel', 'Lieferanten']) {
  await tabs.getByRole('link', { name: new RegExp(`^${tab}`) }).click();
  await tabs.locator('[aria-current=page]', { hasText: tab }).waitFor();
  await page.locator('table').first().waitFor();
  await shot(`17-assortment-${tab.toLowerCase()}`);
}

step('users, club, account');
await nav('Benutzer');
await heading('Benutzer');
await page.getByRole('row', { name: new RegExp(`^${username}`) }).waitFor();
await shot('18-users');
await nav('Verein');
await heading('Verein');
await page.getByLabel('Name des Vereins').waitFor();
check((await page.getByLabel('Name des Vereins').inputValue()) === 'Musikverein Beispielstadt e.V.', 'club name from the seed');
await shot('19-club');
await page.locator('summary.link-button').click();
await page.locator('.user-menu-panel').getByRole('link', { name: 'Konto' }).click();
await heading('Konto');
await page.getByRole('heading', { name: 'Verbundene Apps' }).waitFor();
await shot('20-account');

// --- Clean up: the created draft goes again, so the stack is as it was ---
step('delete the new edition');
await page.goto(`${BASE}/editions/${editionId}`);
await heading(`Weihnachtsfeier ${year}`);
await page.getByRole('button', { name: 'Löschen', exact: true }).click();
await page.getByRole('dialog', { name: 'Termin löschen?' }).getByRole('button', { name: 'Löschen', exact: true }).click();
await heading('Übersicht');
check(!(await api('/editions')).editions.some((e) => e.editionId === editionId), 'the new edition is gone');

// --- 10. Logout ---
step('logout');
await page.locator('summary.link-button').click();
await page.locator('.user-menu-panel').getByRole('button', { name: 'Abmelden' }).click();
await heading('Anmelden');
signedOut = true;
check(page.url().endsWith('/login'), 'logout leads to the login page');
await shot('21-logged-out', false);

await browser.close();
if (errors.length > 0) {
  console.error(JSON.stringify({ errors }, null, 2));
  process.exit(1);
}
console.log('OK');
