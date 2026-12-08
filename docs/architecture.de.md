# Architektur

[English](architecture.md) · **Deutsch**

Wie crate-planner aufgebaut ist und warum. Die einzelnen Endpunkte stehen in der [HTTP-API](api.de.md), der Betrieb in der [Betriebsanleitung](deploy.de.md), das Soll in den [Anforderungen](requirements.de.md).

## 1. Repository und Stack

```mermaid
flowchart LR
  subgraph clients [Clients]
    B[Browser: Vue-SPA]
    C[Claude: eigener Connector]
  end
  subgraph edge [Docker-Netzwerk edge]
    P[Caddy: HTTPS, Routing nach Host]
  end
  subgraph stack [Compose-Projekt crate-planner, Netzwerk internal]
    A[app: Fastify-Server<br/>REST, OAuth, MCP, statische SPA]
    G[gotenberg: Chromium zu PDF]
    D[(PostgreSQL 18)]
    K[backup: pg_dump-Schleife]
  end
  B -- HTTPS --> P
  C -- "HTTPS /mcp, /oauth" --> P
  P -- "crate-planner:3000" --> A
  A --> D
  A -- "HTML + Logo als Dateien" --> G
  K --> D
```

| Pfad | Inhalt |
|---|---|
| `packages/domain` | Die reine Fachlogik: Typen, Prognose, Prognose-Erklärung, Bestellverlauf, Rechnungs-Parsing, -Prüfung, -Zuordnung und -Aggregation, Format von Bestellnummer und Gebindebezeichnung. Kein I/O, keine Node-APIs, keine Uhr. Wird als TypeScript-Quelltext eingebunden. |
| `packages/i18n` | Die Textkataloge (`locales/de/<Namespace>.json`, `locales/en/<Namespace>.json`), ein kleiner Formatter im Syntax-Teilsatz von vue-i18n, `translator(locale)` für den Server und das Prüfskript der CI. |
| `apps/server` | Fastify-5-Server: REST-Routen, Services, Drizzle-ORM-Schema und -Migrationen, Sitzungen, OAuth-2.1-Autorisierungsserver, MCP-Endpunkt, PDF-Erzeugung, Seed-Import. Liefert auch die gebaute Web-App aus. |
| `apps/web` | Single-Page-App mit Vue 3, Vite, Pinia, vue-router und vue-i18n. |
| `docker/` | Lokale Caddyfile, Backup-Skript und ein Beispiel für einen gemeinsamen Edge-Proxy (`docker/edge/`). |
| `e2e/` | Playwright-Durchlauf des gesamten Ablaufs. |
| `scripts/` | Das Release-Skript. |

Stack: Node 22, TypeScript 6 (strict, ESM), Vitest, npm-Workspaces, Fastify 5, Drizzle ORM, PostgreSQL 18, zod 4, Vue 3, MCP-TypeScript-SDK v2, Gotenberg 9, Caddy 2. Jedes Workspace-Paket heißt `@crate-planner/<name>`.

**Ein Image.** Das `Dockerfile` baut Web-App und Server (`tsup`, die Workspace-Pakete werden eingebunden) und liefert `dist/index.js` (Server), `dist/seed.js` (Seed-CLI), die Drizzle-Migrationen und die gebaute Web-App in einem `node:22-alpine`-Image. Migrationen laufen bei jedem Start.

**Sprachneutraler Kern.** Domain-Bibliothek und API antworten mit stabilen Codes (`versionConflict`, `invoiceUnmatched` …), nie mit Fließtext. Die Web-App übersetzt sie; die MCP-Fehlertexte sind englische Sätze, die sich an das Modell richten.

## 2. Reine Domain

`packages/domain` ist bewusst frei von I/O: keine Datenbank, kein `fetch`, kein `Date.now()`, kein Zufall. Datum und aktuelle Zeit kommen als Argumente herein, Ergebnisse sind einfache Daten. Dadurch sind Prognose und Rechnungs-Pipeline mit schlichten Fixtures testbar, reproduzierbar und wiederverwendbar (der Server führt sie aus, die Web-App zeigt nur ihre Ergebnisse).

| Modul | Zweck |
|---|---|
| `types.ts` | Alle Domain-Typen und die Vorgabewerte (`DEFAULT_FORECAST_PARAMS`). Eine Vertragsdatei: Andere Workspaces bauen darauf auf. |
| `forecast.ts`, `forecast/stats.ts` | Die dreistufige Prognose (Kategorie-Liter, Sortenanteile, Gebinde) und ihre Statistik-Helfer. |
| `describe.ts` | Macht aus dem strukturierten Prognose-Protokoll Sätze mit Schlüsseln aus den Katalogen, Zahlen über `Intl`. |
| `history.ts` | Wandelt abgerechnete Termine in Beobachtungen für die Prognose um, baut die Verlaufstabelle je Veranstaltung, enthält die Ausverkauft-Regel. |
| `invoice/parse.ts`, `hint.ts` | Gebindetext („20 x 0,50 l“) zu Stückzahl und Volumen, Namensnormalisierung, Pfanderkennung, Dezimalbeträge zu Cent. |
| `invoice/match.ts` | Zuordnung über Alias, Artikelnummer und unscharfen Namensvergleich. |
| `invoice/validate.ts` | Rechen- und Plausibilitätsprüfung. |
| `invoice/aggregate.ts` | Zugeordnete Zeilen zu Flaschen je Artikel. |
| `format.ts` | Gebindebezeichnungen, Bestellnummern. |
| `api.ts` | Die Funktionssignaturen, auf die der restliche Code aufbaut. |

Der Server macht aus Datenbankzeilen Domain-Eingaben (zum Beispiel `toHistoryEdition`) und aus Domain-Ausgaben wieder Zeilen; die Berechnung sieht die Datenbank nie.

## 3. Service-Schicht für REST und MCP

Fachregeln leben an genau zwei Stellen: in der Domain-Bibliothek und in den Services unter `apps/server/src/services/`. REST-Routen und MCP-Werkzeuge sind dünne Adapter:

```mermaid
flowchart LR
  W[Web-App] --> R[REST-Routen<br/>Sitzungs-Cookie]
  CL[Claude] --> M[MCP-Werkzeuge<br/>OAuth-Access-Token]
  R --> S[Services<br/>berechtigen, prüfen, Transaktion, Protokoll]
  M --> S
  S --> DOM[packages/domain]
  S --> DB[(PostgreSQL)]
  S --> PDF[PDF-Renderer]
```

- **Ein Eingabe-Vokabular.** Die REST-Bodys sind die Eingabeschemas der Werkzeuge aus `apps/server/src/mcp/contract.ts` (zod); die Routen übersetzen nur `eventId`/`supplierId`/`articleId` in die Referenzen `event`/`supplier`/`article` der Werkzeuge. Eine Referenz nimmt die uuid oder den genauen Namen (ohne Beachtung der Groß-/Kleinschreibung); ein unbekannter oder mehrdeutiger Name ergibt `unknownRef` bzw. `ambiguousRef` mit den Kandidaten.
- **Jeder Schreibzugriff bekommt einen `Actor`** (Benutzer, Verein, Rolle, Sprache, Kanal `web` oder `mcp`, OAuth-Client) und prüft die Rolle selbst (`assertRole`); ein Service ist daher sicher, egal wer ihn aufruft.
- **Jeder Schreibzugriff ist eine Transaktion**, die auch den Eintrag im `audit_log` schreibt; eine zurückgerollte Änderung hinterlässt also keinen Eintrag.
- **Gemeinsame Sichten:** Die Termin-, Rechnungs- und Prognose-Sichten der Services entsprechen den Ausgabeschemas der Werkzeuge, ergänzt um Ids und Sortierschlüssel, die die Oberfläche braucht.
- Der REST-Fehlerhandler und die MCP-Fehlerabbildung machen aus `ApiError(status, code, details)` eine JSON-Fehlerantwort oder ein `isError`-Werkzeugergebnis mit einem handlungsleitenden Satz („versionConflict: The edition changed (now version 5). Call get_edition and retry with expectedVersion 5.“).

## 4. Datenmodell

Geld liegt in ganzen Cent, Volumen in ganzen Millilitern, Zeitstempel mit Zeitzone, Kalenderdaten als `date`. Jede Tabelle mit Vereinsdaten hat eine `club_id`, jede Abfrage filtert danach. Stammdaten, auf die verwiesen wird, lassen sich nicht löschen (`restrict`); das zeigt sich als `inUse`.

```mermaid
erDiagram
  clubs ||--o{ users : hat
  users ||--o{ sessions : hat
  clubs ||--o{ suppliers : hat
  clubs ||--o{ categories : hat
  categories ||--o{ varieties : enthaelt
  varieties ||--o{ varieties : "Ersatzsorte"
  suppliers ||--o{ articles : verkauft
  varieties ||--o{ articles : "wird verkauft als"
  suppliers ||--o{ article_aliases : gelernt
  articles ||--o{ article_aliases : "loest auf zu"
  clubs ||--o{ events : hat
  events ||--o{ events : "Referenz"
  events ||--o{ editions : "eines je Jahr"
  suppliers ||--o{ editions : "bestellt bei"
  editions ||--o{ order_lines : hat
  articles ||--o{ order_lines : "bestellt als"
  editions ||--o| invoices : "eine Rechnung"
  editions ||--o{ forecasts : "gespeicherte Laeufe"
  editions ||--o{ rendered_documents : "PDF-Links"
  clubs ||--o{ audit_log : protokolliert
  oauth_clients ||--o{ oauth_grants : ""
  oauth_clients ||--o{ oauth_tokens : ""
  users ||--o{ oauth_grants : stimmt_zu
```

| Tabelle | Hinweise |
|---|---|
| `clubs` | Name, Kurzname, rechtlicher Name, Logo, Standard-Besteller, Präfix der Bestellnummer (Vorgabe `AB`), Standardhinweis, Zeitzone (Vorgabe `Europe/Berlin`), Standardsprache. |
| `users`, `sessions` | Der Benutzername ist global eindeutig, der Login braucht also keine Vereinsauswahl. Rolle `admin`, `editor` oder `viewer`. Sitzungen werden über den SHA-256 des Cookie-Tokens geführt. |
| `suppliers`, `categories`, `varieties`, `articles` | Das Sortiment. Kategorie: Puffer 0 bis 500 Prozent. Sorte: optionale Ersatzsorte und Faktor 0 bis 5. Artikel: Artikelnummer des Lieferanten (je Lieferant eindeutig), `volume_ml` 1 bis 100000, `units_per_package` 1 bis 1000, optionale eigene Gebindebezeichnung, Aktiv-Kennzeichen. |
| `article_aliases` | Gelernte Rechnungszuordnungen: Lieferant plus Artikelnummer oder Lieferant plus normalisierter Name auf einen Artikel. |
| `events`, `editions` | Eine Veranstaltung hat Vorgaben, eine optionale Referenzveranstaltung und ein Aktiv-Kennzeichen. Ein Termin ist je Veranstaltung und Jahr eindeutig (2000 bis 2100), trägt Eckdaten, Status, Bestellnummer und -datum, `order_assumed` und eine `version` für optimistisches Sperren. |
| `order_lines` | Je Termin und Artikel: `suggested_packages`, `ordered_packages`, `consumed_units` (leer, bis eine Rechnung übernommen wird), `sold_out`, `sold_out_manual`, `manual_override`, `origin` (`suggestion`, `manual`, `invoice` oder `assumed`), eine Notiz. |
| `invoices` | Eine je Termin. Die Zeilen wie empfangen (JSON), Summe in Cent, das Prüfergebnis, die Zuordnung je Zeile, Status `pending_review` oder `applied`, `forced`, wer sie übernommen hat. |
| `forecasts` | Gespeicherte Läufe: Parameter, die verwendeten Eingaben (mit Version des Termins und einem Fingerabdruck), das vollständige Ergebnis, Zeitpunkt der Übernahme. |
| `rendered_documents` | Die PDF-Bytes hinter einem zufälligen Inhaber-Link; Schlüssel ist der SHA-256 des Link-Tokens, dazu ein Ablaufzeitpunkt. |
| `audit_log` | Wer (Benutzer), Kanal, OAuth-Client, Aktion wie `edition.update`, Id des Objekts, Details. |
| `oauth_clients`, `oauth_requests`, `oauth_codes`, `oauth_tokens`, `oauth_grants` | Der Autorisierungsserver: Clients (registriert oder abgerufen), offene Autorisierungsanfragen, einmalige Codes, Access- und Refresh-Tokens (nur Hashes, in Familien gruppiert) und die Freigaben je Benutzer und Client. |

Migrationen erzeugt `drizzle-kit` aus `apps/server/src/db/schema.ts` nach `apps/server/drizzle/`; sie werden beim Start angewendet.

## 5. Der Prognose-Algorithmus

Umgesetzt in `packages/domain/src/forecast.ts` und `forecast/stats.ts`; der Service `apps/server/src/services/forecasts.ts` bereitet die Eingabe vor und speichert das Ergebnis. Die Berechnung ist eine reine, deterministische Funktion der Anfrage und wirft nur bei Vertragsverletzungen (unbekannte Id, unmögliche Parameter). Fehlende Daten werden als `needsInput` gemeldet.

Vorgaben (`DEFAULT_FORECAST_PARAMS`): `historyCount` 3, `weights` [3, 2, 1], `floorAtLatest` ein, `soldOutBumpPercent` 25, `demandFactor` 1, keine Puffer-Überschreibungen.

**Schritt 0: die Zielauswahl (Service).** Die Prognose rechnet mit *einem Artikel je Sorte*. Ausgangspunkt sind die aktuellen Bestellzeilen des Termins mit einer Menge über null; gibt es keine, die Zeilen des neuesten abgerechneten Termins der Veranstaltung (sonst ihrer Referenzveranstaltung). Danach wirkt `remove` der Anfrage (Sorten weglassen), `swap` (anderer Artikel für eine Sorte) und `add` (eine Sorte mit Artikel, standardmäßig dem aktiven Artikel der Sorte beim Lieferanten des Termins, optional mit `initialSharePercent` oder `manualPackages`).

**Schritt 1: die Basis.** Basis sind die neuesten `historyCount` *abgerechneten* Termine der Veranstaltung ohne den Zieltermin, sortiert nach Jahr (dann Veranstaltungsdatum). Hat die Veranstaltung keine, kommt die Basis stattdessen von ihrer **Referenzveranstaltung** (`source = reference`). Ganz ohne Basis lautet das Ergebnis `needsInput` (`noHistory`), außer jede gewählte Sorte hat eine feste `manualPackages`.

**Schritt 2: Liter je Sorte und Termin.** Für jeden Termin der Basis ist der Verbrauch einer Sorte die Summe aus `verbrauchte Flaschen × Flaschenvolumen` über ihre Artikel. Eine Sorte, die in diesem Termin **ausverkauft** war, wird um `soldOutBumpPercent` (25 %) angehoben, weil die berechnete Menge dann nur eine Untergrenze des Bedarfs ist. Die Liter einer Kategorie in einem Termin sind die Summe ihrer Sorten.

**Schritt 3: Gewichte.** Der Termin an Position *i* der Basis (neueste zuerst) bekommt `weights[i]` (das letzte Gewicht, wenn es weniger Gewichte als Termine gibt: 3, 2, 1). Termine ohne Verbrauch in einer Kategorie werden für diese Kategorie übersprungen, die übrigen Gewichte werden auf die Summe 1 normiert; eine Lücke verschiebt die anderen also nicht.

**Schritt 4: Kategoriebedarf.** Je Kategorie ist der Ausgangswert der gewichtete Mittelwert der Liter. Mit `floorAtLatest` liegt er nie unter dem Wert des neuesten Termins, denn der Bedarf des letzten Jahres ist der beste Beleg, dass der Verein mindestens so viel absetzt.

**Schritt 5: Skalierung.**
- *Personenzahl:* Hat das Ziel eine Personenzahl und **jeder** verwendete Termin ebenfalls, werden die Werte je Kopf verglichen und auf die Zielzahl hochgerechnet. Sonst gelten absolute Liter. Bei einer Basis aus der Referenzveranstaltung gilt dieselbe Skalierung und wird entsprechend erklärt.
- *Bedarfsfaktor:* wird obendrauf multipliziert, zum Beispiel `1.1` für „etwa 10 % mehr Leute“, wenn es keine Personenzahlen gibt.

**Schritt 6: Puffer.** Die Ziel-Liter der Kategorie sind der skalierte Wert mal `1 + Puffer / 100`; der Puffer ist der `bufferPercent` der Kategorie, sofern er für diesen Lauf nicht überschrieben wird.

**Schritt 7: Sortenanteile.** Der Anteil einer Sorte ist ihre gewichtete Literzahl geteilt durch die gewichteten Kategorie-Liter über dieselben Termine.
- *Weggelassene Sorte* (hatte einen Anteil im Verlauf, ist jetzt nicht gewählt): Ihr Anteil geht an ihre **Ersatzsorte**, wenn diese gewählt ist, multipliziert mit dem Ersatzfaktor (ein Faktor unter 1 lässt den Rest des Anteils entfallen). Ohne gewählte Ersatzsorte wird er im Verhältnis ihrer eigenen Anteile auf die übrigen Sorten verteilt.
- *Hinzugefügte Sorte* (kein Anteil im Verlauf): Ihr Anteil kommt aus dem ausdrücklichen `initialSharePercent`, sonst aus dem Verlauf der **Referenzveranstaltung** (nur wenn die Basis der eigene Verlauf der Veranstaltung ist), sonst lautet das Ergebnis `needsInput` (`initialShareRequired`). Die Berechnung rät nie. Die Anteile der anderen Sorten schrumpfen um den hinzugefügten Anteil.
- *Eine Kategorie ganz ohne Verlauf* (zum Beispiel Saft bei der Weihnachtsfeier) hat keine Bedarfsschätzung: `needsInput` (`categoryDemandUnknown`), gelöst über `manualPackages`.
- Sorten mit `manualPackages` überspringen die Prognose und werden unverändert übernommen.

**Schritt 8: Gebinde.** `Liter der Zeile = Kategorie-Ziel × Anteil`; `genaue Gebinde = Liter ÷ (Flaschenvolumen × Flaschen je Gebinde)`; das Ergebnis ist `ceil(genau − 1e-9)`, **mindestens 1** je gewähltem Artikel. Die Toleranz verhindert, dass Gleitkomma-Rauschen (6,000000001) eine Kiste zu viel kostet. Artikel mit einer Flasche je Gebinde (Wein) werden dadurch in Flaschen gezählt.

**Schritt 9: Protokoll und Erklärung.** Das Ergebnis enthält ein strukturiertes Protokoll je Kategorie (Quelle, Jahre mit Gewicht und Ausverkauft-Kennzeichen, gewichteter Mittelwert, Untergrenze, Skalierungsschritte, Puffer, Ziel) und je Zeile (Anteil und seine Quelle, Gebinde genau und gerundet, ob das Minimum gegriffen hat). `describe.ts` macht daraus mit den Sätzen aus den Katalogen Text in der Sprache des Benutzers: „Bier: 36,1 l Basis (2025/2024) → 45,1 l …“.

**Schritt 10: Speichern und Übernehmen (Service).** Der Lauf wird mit der Version des Termins und einem **Fingerabdruck** dessen gespeichert, wovon die Prognose abhängt: Bestellzeilen (Artikel, bestellte Gebinde, Handänderungs-Kennzeichen), Personenzahl und Lieferant. Das Übernehmen wird mit `forecastStale` abgelehnt, wenn sich der Fingerabdruck geändert hat, mit `editionNotDraft`, wenn der Termin kein Entwurf ist, und mit `editionSettled`, sobald er abgerechnet ist. Es schreibt `suggested_packages` und `ordered_packages` (Herkunft `suggestion`), behält von Hand geänderte Zeilen außer bei `overwriteManual`, entfernt Zeilen, die nicht in der Prognose vorkommen, außer bei `keepOthers`, und lässt `adjustments` einzelne Artikel überschreiben (diese werden zu Handwerten).

## 6. Die Rechnungs-Pipeline

Der Server liest keine Dokumente. Ein Mensch tippt oder fügt die Zeilen in der Web-App ein, oder Claude liest ein Foto oder PDF und ruft `record_invoice` mit strukturierten Zeilen „wie gedruckt“ auf. Ab da läuft für beide derselbe Code.

```mermaid
flowchart TD
  IN[Zeilen wie gedruckt<br/>Web-Formular, eingefügte Tabelle oder Claude] --> REC[erfassen: normalisieren und speichern]
  REC --> MATCH[jede Zeile zuordnen]
  MATCH --> VAL[prüfen]
  VAL --> REV{nicht zugeordnete Zeilen<br/>oder Abweichungen?}
  REV -- ja --> CONF[confirm_invoice_mapping<br/>Alias lernen, neu zuordnen]
  CONF --> MATCH
  REV -- nein --> APP[übernehmen: eine Transaktion]
  REV -- "nur Abweichungen, force=true" --> APP
  APP --> OUT[Verbrauch geschrieben, ausverkauft gesetzt,<br/>Termin abgerechnet]
```

1. **Parsen.** `parsePackageHint` liest „20 x 0,50 l“, „Pet 12 x 1,00 l“ oder „0,5 l“ als Gebinde (Stückzahl und Volumen), Einzelflasche oder unbekannt; eine Zahl ohne Einheit ab 20 gilt als Milliliter, eine kleinere als Liter. Liefert der Gebindetext der Zeile nichts, wird die Beschreibung geparst. Beträge werden zu ganzen Cent (kaufmännisch gerundet, ohne Gleitkomma-Drift). Eine Zeile, deren Beschreibung *pfand*, *leergut* oder *deposit* enthält, ist eine **Pfandzeile**: Sie zählt zu den Summen, wird aber nie zugeordnet und nie als Verbrauch gewertet.
2. **Zuordnen**, je Zeile, in dieser Reihenfolge:
   1. ein **gelernter Alias** (Artikelnummer, sonst normalisierter Name) des Lieferanten der Rechnung;
   2. die **Artikelnummer des Lieferanten**, wenn genau ein Artikel des Lieferanten sie trägt (eine mehrdeutige Nummer fällt durch);
   3. ein **unscharfer Namensvergleich**: Sørensen-Dice über wortweise aufgefüllte Trigramme der normalisierten Namen, unter den aktiven Artikeln des Lieferanten, deren Flaschenvolumen zum Gebindetext der Zeile passt. Automatisch angenommen wird er nur bei einem Wert von mindestens 0,85 und einem Vorsprung von mindestens 0,10 vor dem Zweitplatzierten.
   Alles andere ist `unmatched`, mit bis zu fünf Kandidaten (Wert mindestens 0,25) und den Sorten dieser Kandidaten (dazu Sorten mit gleichem Flaschenvolumen); das zeigen Claude oder die Prüfansicht an.
3. **Prüfen** (`validateInvoice`): Menge × Einzelpreis entspricht der Zeilensumme und die Zeilen ergeben die Rechnungssumme, jeweils auf einen Cent genau; Mengen sind positiv und ganzzahlig; bei zugeordneten Zeilen stimmt der Gebindetext mit den Flaschen je Gebinde (`packageMismatch`) und dem Volumen (`volumeMismatch`) des Artikels überein. Abweichungen sind Daten, keine Fehler: Die Rechnung wird mit ihnen gespeichert.
4. **Aggregieren** (`aggregateConsumption`): Eine Zeile mit Gebindetext zählt `Menge × Flaschen je Gebinde`, sonst ist `Menge` die Flaschenzahl. Mehrere Zeilen eines Artikels (Kisten und Einzelflaschen) werden summiert.
5. **Übernehmen** (eine Transaktion, Terminzeile gesperrt): Abgelehnt mit `invoiceUnmatched`, solange eine Zeile nicht zugeordnet ist, und mit `invoiceDiscrepancies`, solange Prüfungen fehlschlagen, außer mit `force` (eine nicht positive oder gebrochene Menge lässt sich nie erzwingen). Dann wird `consumed_units` an jeder Bestellzeile **gesetzt**, nicht addiert (0 für bestellte Artikel, die nicht berechnet wurden), für berechnete, aber nicht bestellte Artikel entstehen Zeilen (bestellt 0, Herkunft `invoice`), ausverkauft wird automatisch gesetzt (`verbraucht ≥ bestellt × Flaschen je Gebinde`, nur wenn etwas bestellt war), außer es wurde von Hand gesetzt, und der Termin wird `settled`. Erneutes Übernehmen **ersetzt** daher den Verbrauch und ist **idempotent**.
6. **Lernen.** `confirm_invoice_mapping` ordnet Zeilen einem vorhandenen Artikel zu oder legt für ein vom Händler ersetztes Produkt einen neuen Artikel an (standardmäßig mit der Nummer des Händlers aus der Zeile) und speichert mit `rememberAlias` einen Alias: über die Artikelnummer, wenn die Zeile eine hat, sonst über den normalisierten Namen. Weitere noch offene Zeilen werden mit dem neuen Wissen erneut zugeordnet. Eine geänderte Zuordnung setzt die Rechnung auf `pending_review` zurück, der Verbrauch muss also erneut übernommen werden. Eine Rechnung erneut zu erfassen ersetzt die gespeicherte (bestätigte Zuordnungen gehen verloren, gelernte Aliase bleiben).

## 7. Bestell-PDF über Gotenberg

`apps/server/src/pdf/` baut eine eigenständige HTML-Seite (`template.ts`, Texte aus den Katalogen `pdf.*` in der gewünschten Sprache, Datum und Zahlen über `Intl` in der Zeitzone des Vereins) und schickt sie an die Chromium-Route `/forms/chromium/convert/html` von Gotenberg als `index.html`, dazu das Vereinslogo als Datei, auf die mit ihrem einfachen Namen verwiesen wird. Das Papier ist A4 ohne Rand; die Vorlage rückt die Seite selbst ein.

- **Härtung.** Gotenberg läuft nur im internen Netzwerk, ohne veröffentlichte Ports, mit abgeschaltetem JavaScript, gesperrten privaten IP-Adressen, abgeschaltetem Download-von und Webhooks und 30 Sekunden API-Timeout. Die App schickt alles als Dateien, Chromium braucht also keinen Zugriff nach außen.
- **Web:** `GET /api/editions/:id/pdf?locale=` erzeugt das PDF auf Abruf für jeden angemeldeten Benutzer, Sprache standardmäßig die des Benutzers.
- **Claude:** `render_order_pdf` erzeugt das PDF, legt die Bytes in `rendered_documents` ab und liefert `${PUBLIC_URL}/api/documents/<Token>`. Das Token besteht aus 32 Zufallsbytes; gespeichert wird nur sein SHA-256; die Standardlaufzeit beträgt 60 Minuten (`PDF_LINK_TTL_MINUTES`); abgelaufene Zeilen werden beim Zugriff und stündlich gelöscht. Der Link braucht keinen Login, denn der Link ist das Zugangsmittel, und Connectors können keine Dateien übertragen.
- Ist Gotenberg nicht erreichbar oder antwortet mit einem Fehler, lautet die Antwort `502 pdfRendererUnavailable`; alles andere funktioniert weiter, und `/api/health` meldet `pdf: unavailable`.

## 8. Authentifizierung und Berechtigung

| Thema | Umsetzung |
|---|---|
| Passwörter | Argon2id (`@node-rs/argon2`, Standardwerte der Bibliothek), mindestens 12 Zeichen. Ein Login mit unbekanntem Benutzer prüft trotzdem gegen einen Platzhalter-Hash, damit die Laufzeit keine Benutzernamen verrät. |
| Sitzungen | Ein zufälliges 32-Byte-Token im Cookie `cp_session` (`HttpOnly`, `SameSite=Lax`, `Secure`, wenn `PUBLIC_URL` mit `https://` beginnt); die Datenbank speichert nur seinen SHA-256. Die Laufzeit gleitet (`SESSION_TTL_HOURS`, Vorgabe 720; das Ablaufdatum wird höchstens einmal pro Minute verlängert). Abgelaufene Sitzungen werden stündlich gelöscht. |
| Rollen | `viewer` < `editor` < `admin`, je Route geprüft (`requireRole`) und nochmals in jedem Service. 401 `notLoggedIn`, 403 `forbidden` mit der erforderlichen Rolle. |
| Passwortänderung | Braucht das aktuelle Passwort; meldet alle anderen Sitzungen des Benutzers ab. Das Zurücksetzen durch einen Administrator meldet den Benutzer überall ab. |
| Erster Administrator | Wird beim Start aus `ADMIN_USERNAME`/`ADMIN_PASSWORD` angelegt, wenn der Benutzer nicht existiert; ein vorhandener Benutzer wird nie geändert. Der Verein wird aus `CLUB_NAME`/`CLUB_SHORT_NAME` nur angelegt, wenn die Datenbank keinen hat. |
| CSRF | Ändernde `/api`-Anfragen müssen `application/json` sein (`415 jsonRequired`), ausgenommen der Logo-Upload (Bildtypen). Zusätzlich zu `SameSite=Lax`. |
| Ratenbegrenzung | Login und Passwortänderung: 10 Versuche je 15 Minuten und Client-IP (`TRUST_PROXY=true` macht das hinter Caddy zur echten Client-IP). Die OAuth-Endpunkte haben eigene Grenzen, siehe [API](api.de.md#oauth-21-autorisierungsserver). |
| Header | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` und `frame-ancestors 'none'` bei jeder Antwort, damit der Klick auf der Zustimmungsseite nicht eingerahmt werden kann. Hochgeladene Logos werden mit einer abschottenden CSP ausgeliefert. |
| Mandanten | Jede Service-Abfrage filtert nach dem Verein des Actors; fremde Ids ergeben `404 notFound`. |

## 9. OAuth-2.1-Autorisierungsserver

Die App ist ihr eigener Autorisierungsserver (kein externer Identity-Provider), weil sie ein einzelner Container neben anderen Anwendungen sein muss. Er liegt in `apps/server/src/oauth/` und `routes/oauth.ts`. Tokens sind undurchsichtig; gespeichert werden nur SHA-256-Hashes.

```mermaid
sequenceDiagram
  participant C as Claude
  participant S as crate-planner
  participant U as Benutzer im Browser
  C->>S: POST /mcp (ohne Token)
  S-->>C: 401 + WWW-Authenticate resource_metadata
  C->>S: GET /.well-known/oauth-protected-resource/mcp
  C->>S: GET /.well-known/oauth-authorization-server
  C->>S: POST /oauth/register (DCR) oder client_id = Metadaten-URL (CIMD)
  C->>U: /oauth/authorize öffnen (PKCE S256, resource = PUBLIC_URL/mcp)
  U->>S: GET /oauth/authorize
  S-->>U: Weiterleitung auf /connect/:requestId
  U->>S: anmelden, GET/POST /api/oauth/requests/:id (Zugriff erlauben)
  S-->>U: Weiterleitung zum Client mit code und iss
  C->>S: POST /oauth/token (code, code_verifier, redirect_uri)
  S-->>C: Access-Token (1 h) und Refresh-Token (60 d)
  C->>S: POST /mcp mit Authorization: Bearer
```

- **Clients:** offene **dynamische Client-Registrierung** (RFC 7591) und **Client ID Metadata Documents**: Eine `client_id`, die eine `https`-URL mit Pfad ist, wird mit SSRF-Schutz abgerufen (nur https, nur öffentliche IP-Adressen, wobei die Verbindung an die geprüfte Adresse gebunden ist, 5 Sekunden, 10 kB, keine Weiterleitungen, bis zu 24 Stunden zwischengespeichert). Die Zustimmung braucht immer einen Vereins-Login, die offene Registrierung erlaubt allein also nichts. Nie genutzte registrierte Clients werden nach 14 Tagen gelöscht.
- **Redirect-URIs** müssen exakt passen; einfaches `http` ist nur für Loopback-Hosts erlaubt, dort darf der Port abweichen (native Apps).
- **Autorisierungsanfrage:** PKCE mit S256 ist Pflicht; `resource` muss die MCP-URL sein (`${PUBLIC_URL}/mcp`). Unbekannte Scopes werden ignoriert. Die Anfrage wird 10 Minuten gespeichert und der Browser auf die SPA-Seite `/connect/:requestId` geleitet, hinter dem normalen Login.
- **Zustimmung:** Die Seite fragt immer, auch bei einer App, die schon einmal zugelassen wurde. Erteilt werden die angeforderten Scopes geschnitten mit der Rolle des Benutzers (`viewer` bekommt nie `club:write`). Das Zulassen schreibt einen einmaligen Code (10 Minuten) und eine Freigabe, die unter **Konto → Verbundene Apps** aufgelistet wird.
- **Tokens:** `authorization_code` (einmalig, PKCE, Redirect-URI und Ressource müssen passen; ein erneuter Einsatz widerruft, was der Code erzeugt hat) und `refresh_token` (rotierend; die Wiederverwendung eines rotierten Tokens nach einer kurzen Schonfrist widerruft die ganze Familie; der Scope darf eingeschränkt, nie erweitert werden). Access-Tokens gelten 1 Stunde, Refresh-Tokens 60 Tage.
- **Rollenänderungen** wirken sofort: Die wirksamen Scopes jeder Anfrage sind die Scopes des Tokens geschnitten mit der *aktuellen* Rolle des Benutzers, während das Refresh-Token behält, was erteilt wurde; wer wieder befördert wird, hat also ohne neue Verbindung wieder Schreibzugriff.
- **Widerruf:** „Trennen“ unter Konto → Verbundene Apps löscht die Freigabe und widerruft alle zugehörigen Tokens; `POST /oauth/revoke` (RFC 7009) widerruft eine ganze Autorisierung.
- Abgelaufene Codes und Tokens bleiben sieben Tage erhalten (damit ein später Wiederholungsversuch erkannt wird) und werden dann stündlich gelöscht.

## 10. MCP-Transport

`POST /mcp` bedient das Model Context Protocol über Streamable HTTP, **zustandslos**: keine Sitzungs-ID, kein vom Server ausgehender Stream, daher antworten `GET`, `DELETE` und die übrigen Methoden mit `405`. Der Endpunkt hängt in derselben Fastify-App und nutzt `createMcpHandler` aus dem MCP-SDK v2, das Clients der Revision 2026-07-28 direkt bedient und im zustandslosen Legacy-Modus (Standard) auch Clients aus dem Jahr 2025.

- **Auth:** Das undurchsichtige Access-Token wird gegen die Datenbank und seine **Zielgruppe** geprüft (RFC 8707: Das Token muss für `${PUBLIC_URL}/mcp` ausgestellt sein). Ohne gültiges Token lautet die Antwort `401` mit `WWW-Authenticate: Bearer resource_metadata="…", scope="club:read club:write"`, was Claudes OAuth-Ablauf startet. Eine Anfrage mit `Origin`-Header muss von `PUBLIC_URL`, `https://claude.ai`, `https://claude.com` oder aus `MCP_ALLOWED_ORIGINS` kommen, sonst `403`.
- **Ein Server pro Anfrage.** Eine Fabrik baut aus dem geprüften Token für jede Anfrage einen `McpServer`: Aufgelistet werden nur Werkzeuge, deren Scope in den wirksamen Scopes des Tokens enthalten ist. Ein `tools/call` auf ein Schreibwerkzeug ohne den Scope bleibt registriert, damit der Aufruf eine Erklärung statt „Werkzeug nicht gefunden“ bekommt: für einen Betrachter ein `forbidden`-Ergebnis im Text, für einen Bearbeiter, dessen Token `club:write` fehlt, eine `insufficient_scope`-Aufforderung, die Claude die Berechtigung neu anfragen lässt.
- **Werkzeugtabelle:** Namen, Titel, Beschreibungen, Annotationen, Scope und zod-Ein- und Ausgabeschemas stehen fest in `apps/server/src/mcp/contract.ts`; die Handler in `mcp/tools.ts` bilden sie auf Services ab. Jedes Werkzeug deklariert `readOnlyHint` und `destructiveHint` (`true` nur bei `set_order_lines` und `record_invoice`, die Zeilen entfernen oder eine Rechnung ersetzen können; kein Werkzeug löscht Objekte).
- **Ergebnisse:** `structuredContent` gemäß Ausgabeschema, ein Textblock mit kurzer Zusammenfassung in der Sprache des Benutzers und das JSON als zweiter Textblock (ab 90.000 Zeichen weggelassen, um unter der Client-Grenze zu bleiben). Fehler sind `isError`-Ergebnisse mit einem handlungsleitenden englischen Satz; unerwartete Fehler werden protokolliert und allgemein beantwortet, ohne Stacktrace.
- Body-Limit 2 MB. Werkzeugbeschreibungen sind englisch; Zusammenfassungen und Prognose-Erklärungen folgen der Spracheinstellung des Benutzers.

## 11. Internationalisierung

- Ein Paket, `packages/i18n`, versorgt die Web-App (vue-i18n), die PDF-Vorlage und die Texte auf dem Server (MCP-Zusammenfassungen, Prognose-Erklärungen, Rechnungs-Abweichungen, die OAuth-Fehlerseite).
- Die Kataloge sind nach Namespace getrennt (`common`, `nav`, `auth`, `account`, `dashboard`, `edition`, `orderLines`, `forecast`, `history`, `invoice`, `assortment`, `events`, `users`, `club`, `connect`, `pdf`, `mcp`, `units`, `enums`, `errors`) und je Sprache zusammengeführt. Schlüssel sind englisches camelCase; API-Fehlercodes entsprechen `errors.<code>`, Enum-Werte `enums.<name>.<value>`; Benutzerdaten werden nie übersetzt.
- Die Nachrichtensyntax ist ein gemeinsamer Teilsatz: benannte Platzhalter und `|`-Plurale. Zahlen, Datum und Geld werden nie in Nachrichten vorformatiert, sie kommen aus `Intl` (Web: Zahlen- und Datumsformate von vue-i18n).
- `npm test` in `packages/i18n` führt `scripts/check.mjs` aus; es schlägt fehl, wenn ein Schlüssel nur in einer Sprache existiert, Platzhalter oder Pluralformen abweichen, ein Wert leer ist, eine `.vue`-Datei festen Text enthält (Text-Knoten im Template, statische `title`, `placeholder`, `aria-label`, `alt`, `label`) oder ein wörtlicher `t('a.b')`-Schlüssel nicht existiert.
- Sprachwahl: das `locale` des angemeldeten Benutzers (im Kopfbereich oder unter Konto geändert; `PATCH /api/auth/me`); abgemeldet die Wahl des Browsers aus dem `localStorage`, dann die Browsersprache, wenn sie Deutsch oder Englisch ist, sonst Deutsch. Das PDF nimmt ein ausdrückliches `locale` (Vorgabe: das des Benutzers). Die Standardsprache des Vereins gilt für neue Benutzer und die Bestellungen des Vereins.

## 12. Konsistenz

- **Optimistisches Sperren:** Termine tragen eine `version`. `update_edition` und das Web-Formular senden `expectedVersion`; eine Abweichung ergibt `409 versionConflict` mit `currentVersion`, und die Web-App bietet an, neu zu laden, ohne die Eingabe zu verwerfen.
- **Zeilensperren:** Schreibzugriffe, die einen Termin ändern, sperren seine Zeile (`lockEdition`) innerhalb der Transaktion; Erfassen oder Übernehmen einer Rechnung und Übernehmen einer Prognose können sich daher nicht überschneiden. Eindeutige Indizes entscheiden über Namen und über einen Termin je Veranstaltung und Jahr; eine Verletzung wird zu `nameTaken` oder `editionExists`.
- **Veraltete Vorschläge:** siehe Schritt 10 der Prognose; der Fingerabdruck ignoriert Notizen, Termine und Kontakte.
- **Idempotente Schreibzugriffe:** Upserts werden über die Id zugeordnet, sonst über den Namen (oder Lieferant plus Artikelnummer); eine Rechnung oder Prognose zweimal zu übernehmen führt zum selben Zustand.
- **Aufräumen:** Einmal pro Stunde löscht der Server abgelaufene Sitzungen, PDF-Links und OAuth-Artefakte.

## 13. Entwurfsentscheidungen

| Entscheidung | Warum |
|---|---|
| Volumen in ml und Geld in Cent, als ganze Zahlen | Keine Gleitkomma-Drift (6,000000001 Liter dürfen nicht zu 7 Flaschen werden); die API liefert `volumeMl` und berechnete Liter zur Anzeige. |
| Sorten ohne Flaschengröße, Größe am Artikel | Größen wechseln von Jahr zu Jahr; der Verlauf wird je Sorte in ml geführt, ein Wechsel zerstört ihn nicht. |
| Ein Artikel je Sorte in der Prognose | Cola Zero ist in einer Bestellung entweder 24 × 0,33 oder 12 × 0,5, nicht beides. Manuelle Bestellzeilen dürfen weiterhin mehrere auflisten. |
| Vorschlag neben bestellter Menge in jeder Zeile | Die Oberfläche kann den Unterschied zeigen, und eine Handänderung übersteht einen neuen Vorschlag. |
| Die Berechnung meldet `needsInput`, statt zu raten | Anteile neuer Sorten oder der Bedarf neuer Kategorien sind Entscheidungen des Vereins; Claude fragt den Benutzer. |
| Eigener OAuth-Server, zustandsloses MCP | Ein Container neben anderen Anwendungen, kein externer Identity-Provider, kein Sitzungszustand, der verloren gehen kann. |
| PDF als Inhaber-Link | Eigene Connectors können keine Dateien übertragen. |
| Keine KI-Aufrufe vom Server | Rechnungen lesen und sprechen ist Claudes Aufgabe auf der Seite des Benutzers; der Server bleibt deterministisch. |
| Seed-Rechnungen laufen durch den echten Rechnungs-Service | Erfassen, Zuordnungen bestätigen, übernehmen: Die Beispieldaten nutzen dieselbe Prüf-, Zuordnungs- und Übernahme-Logik wie der echte Betrieb. |
