# Anforderungen

[English](requirements.md) · **Deutsch**

Dieses Dokument hält fest, wofür crate-planner gebaut wurde: Ausgangslage, Ziele, das Szenario, an dem sich alles orientiert, und die daraus abgeleiteten Anforderungen, einschließlich dessen, was bewusst nicht dazugehört. Zu jeder funktionalen Anforderung gibt es einen Verweis auf die [Funktionsbeschreibung](features.de.md) und auf den Teil der [Architektur](architecture.de.md), der sie umsetzt.

Stand: **Umgesetzt** (in v0.1 vorhanden) · **Nicht vorgesehen** (bewusst nicht gebaut, siehe [Abschnitt 7](#7-nicht-vorgesehen)) · **Idee** (siehe [Roadmap](roadmap.de.md))

## 1. Ausgangslage

Ein Verein (der Referenzfall ist ein Musikverein) veranstaltet jedes Jahr einige wiederkehrende Feste: Weihnachtsfeier, Herbstkonzert, Sommerfest. Für jedes davon bestellt jemand die Getränke beim Händler vor Ort: so und so viele Kisten Bier, Cola, Limonade, Wasser, dazu Wein in Flaschen. Die Bestellung war eine Tabelle und eine Schätzung nach der Rechnung vom Vorjahr. Drei Dinge machen das fehleranfällig:

- **Die Rechnung ist der einzige Beleg dafür, was getrunken wurde**, und sie zeigt, was der Händler berechnet hat, nicht was bestellt war. Ungeöffnete Kisten gehen zurück, ausverkaufte Artikel verdecken den wirklichen Bedarf.
- **Marken und Kistengrößen wechseln** von Jahr zu Jahr (eine Cola in 0,33-l-Glasflaschen wird zur 0,5-l-PET-Flasche), eine Tabelle nach Artikelnummern bricht dadurch.
- **Die Bestellung muss beim Händler ankommen**, als Dokument mit Terminen, Ansprechpartnern und Mengen, und die Rechnung muss hinterher dagegen geprüft werden.

crate-planner hält Sortiment, Bestellungen und Rechnungen aller Veranstaltungen und Jahre an einem Ort, leitet die nächste Bestellung aus dem abgerechneten Verlauf ab, erzeugt die Bestellung als Dokument und rechnet die Rechnung ab. Ein Gespräch mit Claude kann das alles ebenfalls erledigen.

## 2. Ziele

| # | Ziel | Stand |
|---|---|---|
| G1 | Die Bestellung einer anstehenden Veranstaltung **aus dem abgerechneten Verbrauch früherer Termine prognostizieren** und jede Zahl erklärbar machen. | Umgesetzt |
| G2 | **Verlauf unabhängig von Marke und Größe:** Der Verlauf wird je *Sorte* in Millilitern geführt, ein Artikelwechsel zerstört ihn nicht. | Umgesetzt |
| G3 | Die **Bestellung als Dokument** (eine A4-Seite, Deutsch oder Englisch) für den Händler erzeugen. | Umgesetzt |
| G4 | Die **Rechnung abrechnen:** prüfen, die Zeilen Artikeln zuordnen (und die Zuordnung lernen), den Verbrauch zurückschreiben, damit die nächste Prognose besser wird. | Umgesetzt |
| G5 | Das Ganze **aus Claude bedienen** als eigener Connector, mit den Rechten des Benutzers und ohne KI-Schlüssel auf dem Server. | Umgesetzt |
| G6 | **Auf einem kleinen Server neben anderen Anwendungen laufen:** ein Image, PostgreSQL, keine eigenen Ports 80/443, Backups inklusive. | Umgesetzt |
| G7 | **Deutsch und Englisch** überall, wo ein Benutzer Text sieht. | Umgesetzt |

## 3. Referenzszenario

Der erste echte Einsatz ist die Getränkebestellung eines Musikvereins. Er diente als Testfall für jede Anforderung; die anonymisierten Beispieldaten in `data/seed.example.json` folgen ihm.

- Zwei Veranstaltungen: die **Weihnachtsfeier** (Bestellung wird beim Händler abgeholt) und das **Herbstkonzert** (Lieferung in die Halle). Beide bestellen beim selben Lieferanten.
- Sieben Kategorien mit je 25 % Puffer: Bier, Cola und Mix, Limonade und Schorle, Wasser sprudelnd, Wasser still, Wein, Saft.
- Sorten ohne Marke und Größe („Export“, „Pils“, „Cola Zero“, „Wein rot“) und Artikel mit Artikelnummer des Händlers, Flaschengröße und Flaschen pro Kiste (20 × 0,5 l, 24 × 0,33 l, 12 × 1,0 l); Wein wird flaschenweise bestellt (1 je Gebinde).
- Die Termine vergangener Jahre sind über die Rechnungen des Händlers abgerechnet. Eine Bestellung, die nicht mehr bekannt ist, kann als *angenommen* gekennzeichnet sein (Import über die Seed-Datei, siehe F13).
- Eine neue Veranstaltung ohne Verlauf (ein Sommerfest) leiht sich den Verlauf einer Referenzveranstaltung, skaliert nach Personenzahl.
- Typische Wünsche: „wie letztes Jahr, aber 10 % mehr Leute“, „diesmal ohne Rosé“, „Orangensaft dazu“, „der Händler hat unsere Cola durch eine andere Marke ersetzt“.

## 4. Rollen

| Rolle | Darf | Stand |
|---|---|---|
| Betrachter | alles lesen (Veranstaltungen, Termine, Sortiment, Verlauf), eine Prognose berechnen ohne sie zu übernehmen, das Bestell-PDF herunterladen, Claude mit Lesezugriff verbinden | Umgesetzt |
| Bearbeiter | alles, was ein Betrachter darf, dazu Sortiment, Veranstaltungen, Termine, Bestellzeilen und Rechnungen ändern; Claude mit Schreibzugriff verbinden | Umgesetzt |
| Administrator | alles, was ein Bearbeiter darf, dazu Benutzer, Vereinseinstellungen und Logo verwalten, das Änderungsprotokoll lesen, Stammdaten, Veranstaltungen und Termine im Entwurf löschen | Umgesetzt |

Die Rolle wird bei jeder Anfrage geprüft. Für Claude gelten als wirksame Rechte die Schnittmenge aus dem, was bei der Zustimmung erteilt wurde, und der *aktuellen* Rolle des Benutzers; wer herabgestuft wird, verliert die Schreibwerkzeuge sofort.

## 5. Funktionale Anforderungen

Ausführliche Beschreibungen stehen im [Funktionsrundgang](features.de.md), die Endpunkte in der [HTTP-API](api.de.md).

| # | Anforderung | Stand |
|---|---|---|
| **Veranstaltungen** | | |
| F1 | Wiederkehrende **Veranstaltungen** mit Vorgaben, die in jeden neuen Termin kopiert werden: Ort, Rechnungsempfänger, Ansprechpartner, Übergabeart (Lieferung oder Abholung), Standardlieferant. Eine Veranstaltung kann inaktiv sein. | Umgesetzt |
| F2 | Eine Veranstaltung kann eine **Referenzveranstaltung** nennen, deren Verlauf gilt, solange sie keinen eigenen hat. Referenzketten dürfen nicht im Kreis laufen. | Umgesetzt |
| **Termine** | | |
| F3 | Ein **Termin** (englisch *edition*) ist eine Durchführung einer Veranstaltung in einem Jahr, **einer pro Veranstaltung und Jahr**, mit Eckdaten: Veranstaltungsdatum, Übergabeart und -zeitpunkt, Rückgabe des Leerguts, Ort, Rechnungsempfänger, Ansprechpartner vor Ort, Besteller, Personenzahl, Hinweise (stehen im PDF), ein Lieferant. Ein neuer Termin wird aus dem vorigen vorbelegt, sonst aus der Veranstaltung, sonst aus dem Verein. | Umgesetzt |
| F4 | Statusfolge **Entwurf → Bestellt → Geliefert → Abgerechnet**. *Bestellt* setzt das Bestelldatum und erzeugt die Bestellnummer (`<Präfix>-<JJJJMMTT>`, bei Kollision `-2`, `-3` …); *Abgerechnet* wird nur durch Übernehmen einer Rechnung erreicht und lässt sich nicht mehr per Statuswechsel verlassen. | Umgesetzt |
| F5 | **Gleichzeitiges Bearbeiten** in der Web-App und durch Claude darf sich nicht überschreiben: Termine tragen eine Version, ein Schreibzugriff mit veralteter Version wird abgelehnt (`versionConflict`). | Umgesetzt |
| F6 | Nur Termine im **Entwurf** lassen sich löschen, und nur durch einen Administrator. | Umgesetzt |
| **Sortiment** | | |
| F7 | **Kategorien** (Bedarfsgruppen wie Bier oder Saft) mit Puffer in Prozent (0 bis 500) und Sortierung. | Umgesetzt |
| F8 | **Sorten** (was die Leute trinken, ohne Marke und Größe) in einer Kategorie, mit optionaler **Ersatzsorte** und Faktor: Fällt die Sorte aus einer Bestellung weg, geht ihr Bedarf auf die Ersatzsorte über. | Umgesetzt |
| F9 | **Artikel** (was bestellt und berechnet wird): Lieferant, Artikelnummer, Name, Flaschenvolumen in ml, Flaschen je Gebinde, optionale eigene Gebindebezeichnung, Aktiv-Kennzeichen. Eine Artikelnummer ist je Lieferant eindeutig. | Umgesetzt |
| F10 | **Lieferanten** mit Kontaktdaten. Stammdaten, die verwendet werden, lassen sich nicht löschen (`inUse`). | Umgesetzt |
| **Bestellung** | | |
| F11 | **Bestellzeilen** je Termin und Artikel tragen die zuletzt vorgeschlagene Menge neben der bestellten, damit die App Vorschlag und Endwert zeigt. Von Hand geänderte Zeilen überstehen einen neuen Vorschlag, sofern nicht ausdrücklich überschrieben wird. Zeilen können eine interne Notiz haben. | Umgesetzt |
| F12 | Der **Verbrauch** (berechnete Flaschen) wird beim Übernehmen einer Rechnung in die Zeilen geschrieben. Eine Zeile gilt automatisch als **ausverkauft**, wenn alles Bestellte verbraucht wurde, es sei denn, ein Bearbeiter hat das Kennzeichen von Hand gesetzt. | Umgesetzt |
| F13 | Eine nicht mehr bekannte Bestellung lässt sich als **angenommen** markieren (`orderAssumed`); das Kennzeichen erscheint im Verlauf. Angenommene Bestellungen lassen sich nur über die Seed-Datei importieren (Herkunft `origin` `assumed` an der Zeile); einen Weg über REST, MCP oder Oberfläche, sie zu setzen, gibt es nicht. | Umgesetzt |
| **Prognose** | | |
| F14 | **Prognose** je Termin aus den abgerechneten Terminen der Veranstaltung (neueste zuerst, standardmäßig die letzten drei, Gewichte 3/2/1), ausverkaufte Artikel um 25 % angehoben, nach Personenzahl skaliert, wenn alle Termine und das Ziel eine haben, sonst über einen optionalen Bedarfsfaktor, dazu der Kategoriepuffer, auf ganze Gebinde aufgerundet, mindestens eines je gewähltem Artikel. | Umgesetzt |
| F15 | Optionen je Lauf: Personenzahl, Bedarfsfaktor, Anzahl der Termine, Puffer je Kategorie, Sorten **weglassen**, Sorten **hinzufügen** (mit Anfangsanteil oder fester Menge), den Artikel einer Sorte **tauschen**, die Prognose auf eine andere Veranstaltung stützen. | Umgesetzt |
| F16 | Die Berechnung **rät nie**: Fehlen Daten (eine neue Sorte ohne Anteil, eine neue Kategorie, kein Verlauf), lautet das Ergebnis `needsInput` mit den Fragen, die zu stellen sind. | Umgesetzt |
| F17 | Eine Prognose wird **erklärt**: je Kategorie und je Zeile, in der Sprache des Benutzers. | Umgesetzt |
| F18 | Eine Prognose wird **gespeichert**; das Übernehmen ist ein eigener Schritt und wird abgelehnt, wenn sich die Bestellung seither geändert hat (`forecastStale`). Betrachter dürfen eine Prognose berechnen, nur Bearbeiter dürfen sie übernehmen. | Umgesetzt |
| F19 | Ein **Verlauf** je Veranstaltung: bestellt gegenüber verbraucht je Sorte und Termin, in Flaschen und Litern, mit Markierungen für ausverkauft und angenommen. | Umgesetzt |
| **Bestell-PDF** | | |
| F20 | Ein einseitiges **Bestell-PDF** (A4) mit Vereinskopf und Logo, Bestellnummer und -datum, Eckdaten, einer Artikeltabelle mit Gebinde und Menge, Hinweisen und einem Standardhinweis („Ungeöffnete Kisten werden zurückgegeben.“ als Vorgabe), auf Deutsch oder Englisch. Auf Abruf für angemeldete Benutzer erzeugt; für Claude als kurzlebiger Link (ein zufälliger 32-Byte-Inhaber-Link, von dem nur der SHA-256 gespeichert wird; standardmäßig 60 Minuten, `PDF_LINK_TTL_MINUTES`). | Umgesetzt |
| **Rechnung** | | |
| F21 | Die **Rechnung** eines Termins aus strukturierten Zeilen **erfassen** (Artikelnummer, Text, Menge, Gebindetext, Einzelpreis, Zeilensumme, Gesamtsumme). In der Web-App per Formular oder durch Einfügen einer Tabelle; Claude liest ein Foto oder PDF und sendet die Zeilen. Eine Rechnung je Termin; erneutes Erfassen ersetzt sie. | Umgesetzt |
| F22 | **Prüfen** der Rechnung: Rechenweg (Menge × Einzelpreis = Zeilensumme, Zeilen ergeben die Gesamtsumme, Toleranz ein Cent), ganze positive Mengen sowie Gebinde und Volumen gegen den zugeordneten Artikel. Pfandzeilen zählen zu den Summen, nicht zum Verbrauch. | Umgesetzt |
| F23 | Zeilen Artikeln **zuordnen**: gelernter Alias, dann Artikelnummer, dann unscharfer Namensvergleich. Nicht zugeordnete Zeilen kommen mit Kandidaten. | Umgesetzt |
| F24 | Eine Zuordnung **bestätigen**, bei Bedarf mit einem neuen Artikel für ein Ersatzprodukt, und sie **für die nächste Rechnung merken**. | Umgesetzt |
| F25 | Die Rechnung **übernehmen**: Verbrauch schreiben, ausverkauft setzen, den Termin abrechnen. Abgelehnt, solange Zeilen nicht zugeordnet sind oder Abweichungen bestehen, außer mit Erzwingen (nie bei nicht ganzzahligen Mengen). Erneutes Übernehmen ersetzt, es addiert nie. | Umgesetzt |
| **Benutzer und Zugriff** | | |
| F26 | **Benutzer** mit Benutzername, Passwort (mindestens 12 Zeichen), Rolle und Sprache; von einem Administrator angelegt, keine Selbstregistrierung. Der letzte Administrator lässt sich weder herabstufen noch löschen; niemand kann sich selbst löschen. | Umgesetzt |
| F27 | **Sitzungen** per Cookie mit gleitender Laufzeit (standardmäßig 30 Tage); eine Passwortänderung meldet die anderen Sitzungen ab, ein Zurücksetzen durch einen Administrator meldet den Benutzer überall ab. | Umgesetzt |
| F28 | **Vereinseinstellungen:** Name, Kurzname, rechtlicher Name, Besteller, Präfix der Bestellnummer, Standardhinweis, Zeitzone, Standardsprache, Logo (PNG, JPEG, WebP oder SVG bis 1 MB). | Umgesetzt |
| F29 | **Änderungsprotokoll:** Jede Datenänderung hält fest, wer (Benutzer), über welchen Kanal (Web oder Claude mit dem OAuth-Client) und was; für Administratoren lesbar. Anmeldungen, Passwortänderungen und die eigene Sprachänderung werden nicht protokolliert. | Umgesetzt |
| **Claude** | | |
| F30 | Ein **OAuth-2.1-Autorisierungsserver** in der App (dynamische Client-Registrierung und Client ID Metadata Documents, PKCE, Refresh-Tokens mit Rotation) und ein **MCP-Server** unter `/mcp` mit 18 Werkzeugen (Lesen, Prognose, Schreiben, PDF, Rechnung, Stammdaten). Berechtigungen `club:read` und `club:write`; ein Betrachter kann nur Lesen erteilen. | Umgesetzt |
| F31 | Eine **Zustimmungsseite** in der Web-App hinter dem normalen Login; je Benutzer und Client gemerkt; unter **Konto → Verbundene Apps** werden Verbindungen aufgelistet und widerrufen. | Umgesetzt |
| **Betrieb** | | |
| F32 | **Seed-Import** aus einer JSON-Datei (idempotent), damit Stammdaten und vergangene Termine mit Rechnungen in einem Schritt geladen werden. | Umgesetzt |
| F33 | **Deutsche und englische** Web-App, PDF, Claude-Zusammenfassungen und Prognose-Erklärungen; die Sprache gilt je Benutzer. | Umgesetzt |

## 6. Nicht-funktionale Anforderungen

| # | Anforderung | Stand |
|---|---|---|
| N1 | **Korrekte Mengen:** Volumen in ganzen Millilitern, Geld in ganzen Cent, Aufrunden mit einer Toleranz von 1e-9, damit Gleitkomma-Rauschen nie ein Gebinde zu viel kostet. | Umgesetzt |
| N2 | **Deterministische Fachlogik:** Prognose und Rechnungsfunktionen sind rein (kein I/O, keine Uhr, kein Zufall) und per Unit-Test abgedeckt, einschließlich eines Plausibilitätstests gegen den Beispielverlauf. | Umgesetzt |
| N3 | **Sicherheit:** Argon2id-Passwort-Hashes; in der Datenbank nur Hashes von Sitzungs-Cookies, OAuth-Tokens, Codes und PDF-Links; `HttpOnly`-Cookies mit `SameSite=Lax` (`Secure` über HTTPS); Änderungen nur als JSON (CSRF-Schutz); Ratenbegrenzung bei Login und OAuth; an die Ressource gebundene Tokens; SSRF-Schutz für Client-Metadaten; `Origin`-Prüfung auf `/mcp`. | Umgesetzt |
| N4 | **Mandantentrennung:** Jede Tabelle mit Vereinsdaten hat eine `club_id`, jede Abfrage filtert nach dem Verein des Aufrufers; Ids anderer Vereine antworten mit `404 notFound`. | Umgesetzt |
| N5 | **Stabile Fehlercodes** statt Fließtext; die Web-App übersetzt sie. | Umgesetzt |
| N6 | **Kein fest eingebauter Oberflächentext:** Jeder sichtbare Text stammt aus den Katalogen, in der CI geprüft. | Umgesetzt |
| N7 | **Einfacher Betrieb:** ein Image für Server und Web-App, Migrationen beim Start, ein Health-Endpunkt, regelmäßige Datenbank-Dumps, Container-Logs auf stdout. | Umgesetzt |
| N8 | **Koexistenz:** Der Stack bindet nie die Ports 80/443; er hängt an einem gemeinsamen Proxy-Netzwerk, sodass mehrere Anwendungen einen Server und ein Zertifikats-Setup teilen. | Umgesetzt |
| N9 | **Grenzen des Claude-Connectors eingehalten:** öffentlicher HTTPS-Endpunkt, Streamable-HTTP-Transport, jedes Werkzeug deklariert Titel sowie Read-only- und Destructive-Hinweise, Ergebnisse bleiben weit unter der Größengrenze, PDFs werden als Links geliefert (Connectors können keine Dateien übertragen). | Umgesetzt |
| N10 | **Tests** für das Verhalten auf jeder Ebene: Domain-Unit-Tests, Server-Integrationstests gegen PostgreSQL (REST, OAuth, MCP über HTTP mit dem SDK-Client, PDF mit gemocktem Renderer), Komponententests der Web-App und ein Ende-zu-Ende-Durchlauf im Browser. | Umgesetzt |
| N11 | **Lizenz:** AGPL-3.0-or-later. | Umgesetzt |

## 7. Nicht vorgesehen

Das sind Entscheidungen, keine Lücken. Einige davon tauchen als Ideen in der [Roadmap](roadmap.de.md) auf.

| Nicht in v1 | Warum |
|---|---|
| **IMAP- oder E-Mail-Import** von Rechnungen | Rechnungen kommen als Foto oder PDF und werden im Gespräch von Claude gelesen; eine Postfach-Anbindung bräuchte Zugangsdaten und einen Parser auf dem Server. |
| **E-Mail-Versand** (Bestellung an den Händler, Benachrichtigungen) | Das Bestell-PDF wird heruntergeladen und von einem Menschen verschickt. Der Server hat keine Mail-Konfiguration. |
| **KI-Aufrufe vom Server**, kein Anthropic-API-Schlüssel auf dem Server | Claude liest und führt das Gespräch auf der Seite des Benutzers und ruft die Werkzeuge auf. Der Server bleibt deterministisch und frei von KI-Zugangsdaten Dritter. |
| **Löschen über MCP** | Kein Werkzeug löscht etwas. Werkzeuge, die Daten überschreiben können (`set_order_lines`, `record_invoice`), deklarieren `destructiveHint: true`, daher fragt Claude vorher nach; alle anderen deklarieren `false`. Gelöscht wird in der Web-App durch einen Administrator. |
| **Selbstregistrierung** | Ein Administrator legt die Konten an. |
| **Mehrere Vereine in einer Installation** | Das Datenmodell ist mandantenfähig und jede Abfrage ist auf den Verein des Benutzers begrenzt, aber nichts legt einen zweiten Verein an: Der Start legt einen an, eine Oberfläche für weitere gibt es nicht. |
| **Preise und Budgets** | Rechnungsbeträge werden nur auf Stimmigkeit geprüft. Das Bestell-PDF zeigt keine Preise, und nichts wird nach Kosten ausgewertet. |
