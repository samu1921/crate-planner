# Roadmap

[English](roadmap.md) · **Deutsch**

Wo crate-planner steht und was als Nächstes kommen könnte. Die Nummern (F…, N…) verweisen auf die [Anforderungen](requirements.de.md).

## Stand

Version 0.1 deckt den gesamten Vereinsablauf des [Referenzszenarios](requirements.de.md#3-referenzszenario) ab: Die Bestellung aus dem Verlauf planen, ausdrucken, die Rechnung abrechnen und das alles auch aus Claude heraus erledigen.

## Was v1 hat

| Bereich | Inhalt |
|---|---|
| Grundlage | npm-Workspaces, Fastify-Server, PostgreSQL mit Drizzle-Migrationen, Benutzer und Rollen (Betrachter, Bearbeiter, Administrator), Sitzungen, Vereinseinstellungen mit Logo, deutsche und englische Web-App-Hülle, Seed-Import (F26 bis F28, F32, F33) |
| Domain-Bibliothek | Prognose mit Erklärung, Bestellverlauf, Rechnungs-Parsing, -Prüfung, -Zuordnung und -Aggregation, alles rein und testgetrieben (F14 bis F19, F21 bis F25) |
| Service-Schicht, REST-API, PDF | Sortiment, Veranstaltungen, Termine, Bestellzeilen, Prognosen und Rechnungen hinter einer Service-Schicht; Bestell-PDF über Gotenberg; Änderungsprotokoll (F1 bis F13, F20, F29) |
| OAuth und MCP | OAuth-2.1-Autorisierungsserver (dynamische Registrierung, Client Metadata Documents, PKCE, rotierende Refresh-Tokens), Zustimmungsseite, verbundene Apps, MCP-Endpunkt mit 18 Werkzeugen (F30, F31) |
| Web-App | Übersicht, Terminseite (Eckdaten, Vorschlag neben der Bestellung, Erklärung, Verbrauch, PDF, Verlauf), Rechnungsprüfung mit Zuordnung, Sortiment, Veranstaltungen, Benutzer, Verein, Konto |
| Betrieb | ein Image, Compose-Stack mit PostgreSQL, Gotenberg und Backup-Dienst, gemeinsamer Edge-Caddy, lokale eigenständige Ergänzung, CI, Release-Workflow mit Images für mehrere Architekturen (N7, N8, N11) |
| Qualität | Tests auf jeder Ebene, ein Ende-zu-Ende-Durchlauf im Browser mit Screenshots, Katalogprüfung für die Übersetzungen (N6, N10) |

## Bewusst weggelassen

Das sind Entscheidungen für v1, keine Lücken (siehe [nicht vorgesehen](requirements.de.md#7-nicht-vorgesehen)):

- Import von Rechnungen aus einem Postfach (IMAP oder E-Mail).
- E-Mail-Versand, sei es von Bestellungen an den Händler oder von Benachrichtigungen.
- KI-Aufrufe vom Server; auf dem Server wird nie ein Anthropic-API-Schlüssel gebraucht.
- Löschen über MCP; Löschen ist eine Aktion der Web-App für Administratoren.
- Selbstregistrierung; ein Administrator legt Konten an.
- Mehrere Vereine in einer Installation (das Datenmodell ist bereit, die App bedient einen Verein).
- Preise und Budgets; Rechnungsbeträge werden nur auf Stimmigkeit geprüft.

## Ideen

Ideen, keine Zusagen. Sie stehen hier, weil sie beim Bauen aufkamen, und jede berührt eine der Entscheidungen oben.

- **Löschen über MCP, mit Rückfrage.** Werkzeuge, die löschen (ein unbenutzter Artikel, ein Termin im Entwurf), mit `destructiveHint: true`, damit Claude vor jedem Aufruf den Benutzer fragt, und nur für Administratoren.
- **E-Mail-Import von Rechnungen.** Rechnungen aus einem eigenen Postfach lesen und in denselben Ablauf aus Erfassen, Zuordnen und Prüfen geben. Braucht Zugangsdaten und eine Entscheidung, wo das Dokument gelesen wird (durch Claude, nicht durch den Server).
- **Die Bestellung per E-Mail verschicken**, von der Terminseite aus, mit dem PDF im Anhang und einer Kopie für den Verein.
- **Mehrere Vereine.** Eine Vereinsauswahl, Anlegen von Vereinen und Vorgaben je Verein, aufbauend auf der vorhandenen Trennung über `club_id` und Rollen je Verein.
- **Mindestzahl zusätzlicher Flaschen je Kategorie.** Die Prognose für Wein fällt niedriger aus als eine Schätzung von Hand, wenn der Verein gern Reserveflaschen hat, die ungeöffnet zurückgehen. Ein optionales Minimum je Artikel oder Kategorie würde diese Regel abbilden statt des prozentualen Puffers.
- **Preise und Kosten je Veranstaltung.** Die Rechnungsbeträge je Artikel und Jahr behalten, die Kosten eines Termins und einer Prognose zeigen, Jahre vergleichen.
- **Ein Werkzeug, das eine erfasste Rechnung liest**, damit Claude eine halb fertige Prüfung in einem späteren Gespräch fortsetzen kann, ohne neu zu erfassen.
- **Erinnerungen** (Bestellschluss, Abholtermin, Rechnung noch offen), auf der Übersicht angezeigt oder per E-Mail verschickt.
- **Leergut und Pfand.** Kisten und Pfand je Termin verfolgen, statt Pfandzeilen nur als Nicht-Verbrauch zu behandeln.
- **Export** von Verlauf und Bestellungen als CSV oder Tabelle.
- **Zwei-Faktor-Authentifizierung** für Administratoren und Bearbeiter.
- **Weitere Sprachen** neben Deutsch und Englisch (Kataloge und Prüfskript machen das schon jetzt zu einer Frage neuer Dateien).
- **Einladungslinks** statt von Administratoren vergebener Passwörter.
