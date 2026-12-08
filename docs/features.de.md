# Funktionen

Deutsch | [English](features.md)

Ein Rundgang für alle, die crate-planner benutzen: zuerst die Weboberfläche, dann typische Gespräche mit Claude. Die technischen Hintergründe stehen in der [Architektur](architecture.de.md), die genauen Schnittstellen in der [API-Referenz](api.de.md).

## Weboberfläche

Die Oberfläche gibt es auf Deutsch und Englisch; die Sprache folgt der Einstellung unter **Konto**. Welche Seiten du siehst, hängt von deiner Rolle ab (Betrachter, Bearbeiter, Admin; siehe [Anforderungen](requirements.de.md)).

| Seite | Pfad | Wofür |
|---|---|---|
| Übersicht | `/` | Offene Ausgaben auf einen Blick und die nächsten Schritte. |
| Veranstaltung | `/events/:id` | Eine wiederkehrende Veranstaltung mit ihren Ausgaben pro Jahr und ihren Vorgaben (Ort, Kontakt, Lieferant, Referenzveranstaltung). |
| Veranstaltungen | `/events` | Alle Veranstaltungen des Vereins. |
| Ausgabe | `/editions/:id` | Die zentrale Seite: Eckdaten, Personenzahl, Prognose, Bestellzeilen, Status, Bestell-PDF. |
| Rechnung | `/editions/:id/invoice` | Lieferantenrechnung erfassen, prüfen, offene Zeilen zuordnen, anwenden. |
| Sortiment | `/assortment/:tab?` | Kategorien, Sorten, Artikel und Lieferanten. |
| Benutzer | `/users` | Konten und Rollen (nur Admin). |
| Verein | `/club` | Vereinsdaten und Einstellungen (nur Admin). |
| Konto | `/account` | Eigenes Passwort, Sprache, verbundene Apps. |

### Eine Ausgabe planen

1. Lege auf der Veranstaltungsseite die Ausgabe für das neue Jahr an. Sie wird mit den Vorgaben der Veranstaltung vorbelegt.
2. Öffne auf der Ausgabenseite die Prognose. Der Vorschlag wird aus dem Verbrauch früherer abgerechneter Ausgaben berechnet. An der Bestellung ändert sich nichts, bis du ihn übernimmst.
3. Passe bei Bedarf die Optionen an: Personenzahl, Veränderung der Nachfrage in Prozent (zum Beispiel +10 für etwa zehn Prozent mehr), wie viele Ausgaben berücksichtigt werden, Sorten weglassen, Sorten hinzufügen oder einen anderen Artikel für eine Sorte wählen.
4. Eine Sorte ohne Verlauf braucht einen Anteil ihrer Kategorie oder eine feste Menge. Dann fragt der Vorschlag danach (Status `needsInput`), statt zu raten.
5. Übernimm den Vorschlag. Er wird in die Bestellzeilen geschrieben; von Hand gesetzte Zeilen bleiben, außer du wählst das Überschreiben.
6. Ändern sich Bestellzeilen, Personenzahl oder Lieferant nach der Berechnung, gilt der Vorschlag als veraltet und lässt sich nicht mehr übernehmen. Rechne dann neu.
7. Lade das Bestell-PDF herunter und schicke es dem Lieferanten. Setze den Status auf bestellt, später auf geliefert.

### Mit der Rechnung abrechnen

1. Öffne nach der Veranstaltung die Rechnungsseite der Ausgabe und füge die Zeilen ein: eine Zeile pro Position, Spalten durch Tabulatoren oder Semikolons getrennt (Artikelnummer, Bezeichnung, Menge, Gebinde, Einzelpreis, Zeilensumme). Artikelnummer und Gebinde dürfen fehlen, daher werden Zeilen mit 6, 5 (ohne Gebinde) oder 4 Spalten (ohne beides) angenommen.
2. Die Zeilen werden über gelernte Aliase, über die Artikelnummer und zuletzt über ähnliche Namen deinen Artikeln zugeordnet. Die Rechnung wird rechnerisch geprüft.
3. Ordne offene Zeilen einem Artikel zu oder lege das ersatzweise gelieferte Produkt an. Die Zuordnung wird für die nächste Rechnung gemerkt.
4. Wende die Rechnung an. Der Verbrauch wird genau wie berechnet geschrieben, ausverkaufte Sorten werden markiert und die Ausgabe gilt als abgerechnet. Zweimal anwenden ändert nichts. Mit **Erzwingen** werden auch Zeilen mit Abweichungen geschrieben; nutze das nur, wenn du sicher bist, dass die Rechnung selbst stimmt.

Die abgerechneten Ausgaben sind der Verlauf, aus dem die nächste Prognose lernt.

## Claude

Claude kann dieselbe Arbeit in einem Gespräch erledigen. Füge den Connector einmal hinzu (siehe [Claude verbinden](deploy.de.md#7-claude-verbinden)); die URL lautet `https://getraenke.example.org/mcp`. Nach der Anmeldung und der Bestätigung auf der Zustimmungsseite sieht Claude die Werkzeuge, die deine Rolle und der gewährte Umfang erlauben. Betrachter und reine Leserechte können ansehen und rechnen; nur Bearbeiter und Admins mit Schreibzugriff können Daten ändern. Claude hat keine Werkzeuge, die etwas löschen; die Werkzeuge, die Daten überschreiben können (`set_order_lines`, `record_invoice`), sind als destruktiv markiert, daher fragt Claude vorher nach.

Claude zeigt dir die Zahlen, bevor es sie schreibt, so behältst du die Kontrolle. Typische Gespräche:

| Du sagst (de) | Du sagst (en) | Was passiert |
|---|---|---|
| Erstelle die Bestellung für die Weihnachtsfeier 2026, 10 % mehr Leute | Create the order for the Christmas party 2026, 10 percent more people | Bei Bedarf `create_edition`, dann `suggest_order` mit `demandFactor` 1.1. Claude erklärt das Ergebnis und fragt, bevor es `apply_suggestion` aufruft. |
| Was haben wir letztes Jahr bei der Weihnachtsfeier getrunken? | What did we drink at last year's Christmas party? | `get_event_history`: bestellt gegenüber verbraucht je Kategorie und Sorte. |
| Lass den Gin weg und nimm statt Cola die Cola Zero | Leave out the gin and use Cola Zero instead of Cola | `suggest_order` mit `remove` und `swap`. |
| Wir erwarten 180 Leute, mach mir das PDF | We expect 180 people, give me the PDF | `suggest_order` mit `headcount` 180, `apply_suggestion`, dann `render_order_pdf`. Du bekommst einen Link, der standardmäßig nach einer Stunde abläuft. |
| Hier ist die Rechnung der Lieferung (Text eingefügt) | Here is the delivery invoice (text pasted) | `record_invoice`. Offene Zeilen kommen mit Kandidaten zurück; nach deiner Antwort `confirm_invoice_mapping`, dann `apply_invoice`. |
| Lege eine neue Sorte Ginger Beer an, 24 Flaschen à 0,33 l, beim Getränkehändler | Add a new variety Ginger Beer, 24 bottles of 0.33 l, at the beverage supplier | `upsert_variety` und `upsert_article`. |

Gut zu wissen:

- Claude bezeichnet Veranstaltungen, Sorten und Artikel mit ihrem Namen; Ids braucht es nicht.
- `suggest_order` und `render_order_pdf` zählen als Lesezugriff, speichern aber die berechnete Prognose und das erzeugte PDF, jeweils mit Audit-Eintrag.
- Jede Änderung über Claude erscheint im Audit-Protokoll unter dem Namen des Benutzers, der die Verbindung hergestellt hat. Verbundene Apps lassen sich auf der Seite **Konto** widerrufen.
- Hat eine Sorte keinen Verlauf, fragt Claude nach einem Anteil oder einer Menge, statt etwas zu erfinden.
