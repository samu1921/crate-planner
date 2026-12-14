<img src="apps/web/public/favicon.svg" alt="" width="64" height="64">

# crate-planner

[![CI](https://github.com/samu1921/crate-planner/actions/workflows/ci.yml/badge.svg)](https://github.com/samu1921/crate-planner/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/samu1921/crate-planner?include_prereleases)](https://github.com/samu1921/crate-planner/releases)

[English](README.md) · **Deutsch**

Getränkebestellung für die wiederkehrenden Veranstaltungen eines Vereins: Wie viele Kisten von was bestellen wir für die Weihnachtsfeier dieses Jahres? crate-planner berechnet die Mengen aus dem, was frühere Termine tatsächlich verbraucht haben (belegt durch die Rechnungen des Getränkehändlers), druckt eine einseitige Bestellung für den Händler, rechnet die Rechnung hinterher ab und lässt sich im Gespräch mit Claude bedienen.

Was es auszeichnet:

- **Eine Prognose, die sich erklärt.** Die Mengen entstehen aus dem abgerechneten Verbrauch früherer Termine, nicht aus dem Bauchgefühl: Die neuesten Termine zählen am meisten, ausverkaufte Artikel werden angehoben, Personenzahl und ein Puffer je Kategorie fließen ein, am Ende wird auf ganze Kisten aufgerundet. Jede Zeile zeigt die Rechnung dahinter.
- **Verlauf unabhängig von Marke und Gebindegröße.** Das Sortiment trennt, *was die Leute trinken* (Sorte, etwa „Export“ oder „Cola Zero“), von dem, *was der Händler verkauft* (Artikel mit Nummer, Flaschengröße und Kistengröße). Wechselt der Händler Marke oder Kiste, bleibt der Verlauf gültig.
- **Rechnungsabrechnung, die dazulernt.** Die Rechnung des Händlers wird Zeile für Zeile erfasst, geprüft (Zeilensummen, Rechnungssumme, Gebindegrößen), Artikeln zugeordnet und als Verbrauch zurückgeschrieben. Eine bestätigte Zuordnung merkt sich die App für die nächste Rechnung.
- **Ein Claude-Connector.** Claude kann die Bestellung planen, Mengen ändern und anhand eines fotografierten Belegs die Rechnung abrechnen, mit 18 Werkzeugen über das Model Context Protocol (MCP) und mit dem eigenen Login (OAuth 2.1). Der Server ruft keine KI-Schnittstelle auf und besitzt keinen Anthropic-Schlüssel.
- **Gemacht für einen kleinen Verein.** Ein Container-Image, dazu PostgreSQL und ein PDF-Renderer, drei Rollen (Betrachter, Bearbeiter, Administrator), ein Änderungsprotokoll für jede Datenänderung (Web oder Claude; Anmeldungen, Passwortänderungen und die eigene Spracheinstellung werden nicht protokolliert), durchgehend Deutsch und Englisch.

> **Stand:** Version 0.1, funktional vollständig für den in den [Anforderungen](docs/requirements.de.md) beschriebenen Vereinsablauf. Was bewusst fehlt, steht in der [Roadmap](docs/roadmap.de.md).

## Dokumentation

| Dokument | Für wen | Inhalt |
|---|---|---|
| [Anforderungen](docs/requirements.de.md) | alle | Ziele, funktionale und nicht-funktionale Anforderungen, ausdrückliche Nicht-Ziele |
| [Funktionen](docs/features.de.md) | Vereinsmitglieder | Rundgang durch die Web-App und typische Gespräche mit Claude |
| [Architektur](docs/architecture.de.md) | Entwickler | Repository-Aufbau, Domain-Bibliothek, Prognose-Algorithmus, Rechnungs-Pipeline, Auth, OAuth, MCP, Datenmodell |
| [HTTP-API](docs/api.de.md) | Entwickler | REST-Endpunkte, OAuth-Endpunkte, MCP-Werkzeuge, Fehlercodes |
| [Betrieb](docs/deploy.de.md) | Betreiber | Server-Aufbau mit gemeinsamem Caddy, Umgebungsvariablen, Backups, Updates, Claude verbinden, Sicherheits-Checkliste |
| [Roadmap](docs/roadmap.de.md) | alle | Was v1 enthält, was fehlt, Ideen |

Jedes Dokument gibt es auf Deutsch und Englisch.

## Schnellstart

Sie brauchen Docker mit **Docker Compose 2.24 oder neuer** (die lokale Ergänzung nutzt `!override`, das ältere Versionen nicht kennen). Die App hängt an einem externen Docker-Netzwerk namens `edge`, über das ein Reverse-Proxy sie erreicht. Es wird einmal pro Rechner angelegt:

```bash
docker network create edge
cp .env.example .env     # dann vor dem ersten Start POSTGRES_PASSWORD und ADMIN_PASSWORD setzen (mindestens 12 Zeichen)
docker compose up -d
```

Beim ersten Start wird das Image gebaut, das dauert einige Minuten. Danach <http://localhost:3100> öffnen (die App lauscht nur auf der Loopback-Schnittstelle) und mit `ADMIN_USERNAME` / `ADMIN_PASSWORD` aus der `.env` anmelden. Health-Check: <http://localhost:3100/api/health>. `ADMIN_PASSWORD` wird nur gebraucht, um den ersten Administrator anzulegen; setzen Sie es daher vor dem ersten Start. Danach kann es aus der `.env` entfernt werden, `ADMIN_USERNAME` darf stehen bleiben. Existiert der Administrator noch nicht und ist kein Passwort gesetzt, schreibt die App eine Warnung (`docker compose logs app`) und startet, ohne ihn anzulegen. Ein Passwort ohne Benutzernamen wird abgelehnt.

Es laufen vier Dienste: `db` (PostgreSQL 18), `app` (Server und Web-Oberfläche), `gotenberg` (erzeugt das PDF, nur im internen Netzwerk) und `backup` (regelmäßiger `pg_dump`).

### Eigenständig oder lokal (eigener Caddy)

Ohne gemeinsamen Reverse-Proxy kommt die lokale Ergänzung dazu. Sie ersetzt das externe Netzwerk durch ein eigenes und startet neben der App einen Caddy:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d
```

Die App erreichen Sie dann unter <http://localhost:8081> (`HTTP_PORT`); setzen Sie `PUBLIC_URL` auf `http://localhost:${HTTP_PORT}` (standardmäßig 8081), damit Links und OAuth diese Adresse verwenden. Setzen Sie `SITE_ADDRESS` auf eine Domain und `HTTP_PORT`/`HTTPS_PORT` auf `80`/`443`, damit dieser Caddy ein Zertifikat holt. Für einen Server mit mehreren Anwendungen nehmen Sie stattdessen den gemeinsamen Edge-Proxy aus der [Betriebsanleitung](docs/deploy.de.md).

### Beispieldaten

Das Repository enthält einen anonymisierten Beispielverein (Lieferant, Sortiment, zwei Veranstaltungen, drei Termine mit Rechnungen) zum Ausprobieren. Der Import ist idempotent. Der Hauptweg: die Datei in den laufenden Container leiten, dafür braucht der Rechner keine Datenbank-URL:

```bash
docker compose exec -T app node dist/seed.js - < data/seed.example.json
docker compose exec -T app node dist/seed.js - < data/seed.local.json   # die eigenen Daten, in .gitignore eingetragen, nie im Repository
```

Der Import schreibt in den vorhandenen Verein und überschreibt dessen Einstellungen (Name, Besteller, Präfix der Bestellnummer …) mit denen aus der Datei. Benutzer legt er nicht an.

Aus einem Checkout erledigen `npm run seed:example` und `npm run seed:local` dasselbe vom Rechner aus (nach `npm install`). Sie lesen wie `npm run dev` die `DATABASE_URL` aus der `.env`, die auf die Compose-Datenbank auf `127.0.0.1:5433` zeigt; das Passwort darin muss zu `POSTGRES_PASSWORD` passen.

## Claude verbinden

Claude erreicht die App über das Internet, die App braucht also eine öffentliche HTTPS-Adresse (siehe [Betriebsanleitung](docs/deploy.de.md)). In Claude **Einstellungen → Connectors → Eigenen Connector hinzufügen** öffnen (englisch: *Settings → Connectors → Add custom connector*) und eintragen:

```
https://getraenke.example.org/mcp
```

(den Host durch den eigenen ersetzen). Claude öffnet die Zustimmungsseite der App, Sie melden sich mit Ihrem Vereinskonto an und klicken **Zugriff erlauben**. Ein Betrachter kann nur Lesezugriff erteilen; Bearbeiter und Administratoren können Claude auch Änderungen erlauben. Den Zugriff beenden Sie jederzeit unter **Konto → Verbundene Apps**. Beispielgespräche stehen im [Funktionsrundgang](docs/features.de.md#claude).

## Entwicklung

```bash
npm install
docker compose up -d db   # nur die Datenbank, auf 127.0.0.1:5433
npm run dev               # Server (tsx watch, :3000) + Vite (:5173, leitet /api, /oauth, /.well-known und /mcp an :3000 weiter)
```

Die Web-Oberfläche läuft auf <http://localhost:5173>. Der Server liest die `.env` im Repository-Wurzelverzeichnis; das Passwort in deren `DATABASE_URL` muss zu `POSTGRES_PASSWORD` passen. Der Compose-Dienst `gotenberg` veröffentlicht keinen Port, für den PDF-Button braucht es daher einen erreichbaren Renderer: zum Beispiel `docker run --rm -p 3001:3000 gotenberg/gotenberg:9.12.0-chromium` und `GOTENBERG_URL=http://localhost:3001 npm run dev` (in der Shell übergeben, nicht in der `.env`, die auch Compose liest).

Der Code ist als npm-Workspaces organisiert: `packages/domain` (reine Logik), `packages/i18n` (Textkataloge), `apps/server` (Fastify-API, OAuth, MCP, PDF), `apps/web` (Vue-App); Details in der [Architektur](docs/architecture.de.md#1-repository-und-stack).

| Befehl | Zweck |
|---|---|
| `npm run dev` | Server und Vite-Entwicklungsserver |
| `npm test` | Alle Tests (Vitest). Die Server-Tests brauchen PostgreSQL und werden ohne mit einer Warnung übersprungen: `TEST_DATABASE_URL` setzen oder die Compose-`db` starten (die Tests nutzen dann eine Datenbank, die wie in `DATABASE_URL` heißt, plus `_test`) |
| `npm run typecheck` | Typprüfung aller Workspaces |
| `npm run build` | Web-App und Server bauen |
| `npm run e2e` | Den ganzen Ablauf in einem echten Browser durchklicken (Playwright im offiziellen Docker-Image). Der Stack muss laufen und mit `data/seed.example.json` befüllt sein, und `ADMIN_PASSWORD` muss in der Umgebung oder in der `.env` stehen; die Basis-URL ist `BASE` (Standard `http://localhost:3100`). Screenshots landen in `e2e/screenshots/` |
| `npm run seed:example` | Anonymisierten Beispielverein importieren |
| `npm run seed:local` | `data/seed.local.json` importieren |
| `npm run db:generate -w @crate-planner/server` | Migration aus dem Drizzle-Schema erzeugen |
| `npm run release -- 0.2.0` | Release als Pull Request vorbereiten (siehe unten) |
| `npm run release:publish` | Nach dem Merge dieses Pull Requests taggen und veröffentlichen |

Jeder Push und jeder Pull Request startet die [CI](.github/workflows/ci.yml): Typprüfung, alle Tests gegen PostgreSQL, Build, ein Docker-Image-Build, die Prüfung beider Compose-Varianten und der Browser-Durchlauf (`npm run e2e`). Der Release-Workflow verwendet dieselbe CI wieder.

### Releases

Versionen folgen [Semantic Versioning](https://semver.org/lang/de/). Ein Release gelangt wie jede Änderung über einen Pull Request nach `main`:

1. `npm run release -- 0.2.0` auf einem aktuellen `main` führt Typprüfung und Tests aus, setzt die Version in allen Paketen, schreibt das [CHANGELOG](CHANGELOG.md) aus den Commit-Nachrichten, committet `chore(release): v0.2.0` auf dem Branch `release/v0.2.0` und pusht ihn.
2. Den Pull Request über den ausgegebenen Link öffnen, das Changelog prüfen und mergen, sobald die CI grün ist.
3. `npm run release:publish` taggt den gemergten Release-Commit und pusht den Tag. Der [Release-Workflow](.github/workflows/release.yml) führt dann die CI erneut aus, veröffentlicht das Docker-Image `ghcr.io/samu1921/crate-planner` (amd64 und arm64; Tags `0.2.0` und `0.2`) und erstellt das GitHub-Release.

Versionen mit Suffix wie `0.2.0-rc.1` werden zu Vorabversionen und bekommen nur ihren eigenen Tag.

## Mitarbeit

- Commit-Nachrichten folgen den [Conventional Commits](https://www.conventionalcommits.org/de/v1.0.0/), zum Beispiel `feat(domain): add substitute factor`. Das Changelog wird daraus erzeugt.
- Code, Kommentare und Commit-Nachrichten sind englisch; die Dokumentation gibt es auf Englisch und Deutsch. Jeder sichtbare Text der Web-App und des PDFs gehört in die Kataloge unter `packages/i18n/locales/de/` und `packages/i18n/locales/en/` (`npm test` schlägt fehl, wenn Schlüssel, Platzhalter oder Pluralformen auseinanderlaufen oder eine `.vue`-Datei einen festen Text enthält).
- Fachregeln gehören in `packages/domain` (rein, ohne I/O, getestet) oder in die Services des Servers, nie in Routen, Werkzeuge oder Komponenten.
- API-Änderungen gehören in [docs/api.de.md](docs/api.de.md), sichtbare Änderungen in die [Funktionen](docs/features.de.md), immer in beiden Sprachen.

## Lizenz

[GNU Affero General Public License v3.0 oder später](LICENSE) (AGPL-3.0-or-later). Sie dürfen crate-planner nutzen, verändern und hosten, auch kommerziell. Wer eine veränderte Version weitergibt oder anderen über ein Netzwerk anbietet, muss deren Quellcode unter derselben Lizenz veröffentlichen.
