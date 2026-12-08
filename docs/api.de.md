# HTTP-API

[English](api.md) · **Deutsch**

Alles, was der Server anbietet: die REST-API unter `/api` (von der Web-App genutzt), die OAuth-2.1-Endpunkte und Discovery-Dokumente sowie der MCP-Endpunkt mit seinen Werkzeugen (von Claude genutzt). REST und MCP teilen sich eine Service-Schicht, für beide gelten also dieselben Regeln, Prüfungen und Fehlercodes; siehe [Architektur](architecture.de.md#3-service-schicht-für-rest-und-mcp).

Die Web-App ist ein Client dieser API und hat keine privaten Endpunkte.

## Konventionen

- JSON über HTTP. Die Authentifizierung läuft über das Sitzungs-Cookie `cp_session` (gesetzt von `POST /api/auth/login`; `HttpOnly`, `SameSite=Lax`, `Secure`, wenn `PUBLIC_URL` mit `https://` beginnt).
- **Ändernde Anfragen** (`POST`, `PUT`, `PATCH`, `DELETE` unter `/api`) müssen als `application/json` gesendet werden (oder ohne Body). Alles andere wird mit `415 jsonRequired` abgelehnt, als CSRF-Schutz zusätzlich zu `SameSite` des Cookies. Einzige Ausnahme ist der Logo-Upload, der einen Bild-Body annimmt (`image/png`, `image/jpeg`, `image/webp`, `image/svg+xml`).
- **Referenzen.** Wo ein Body ein Objekt nennt, nimmt die REST-API Ids (`eventId`, `supplierId`, `articleId` …); das Vokabular der Werkzeuge (`event`, `supplier`, `article`) wird ebenfalls akzeptiert und nimmt die uuid *oder* den genauen Namen (ohne Beachtung der Groß-/Kleinschreibung).
- **Mandanten.** Jedes Objekt gehört zum Verein des Aufrufers. Ids anderer Vereine und Ids, die keine gültige uuid sind, ergeben `404 notFound`.
- **Hüllen.** Listen antworten `{ "<Plural>": [...] }` (`{ "suppliers": [...] }`), einzelne Objekte des Sortiments und der Veranstaltungen `{ "<Singular>": {...} }` (`{ "supplier": {...} }`), Anlegen antwortet `201`, Löschen `204`. Termine, Prognosen und Rechnungen antworten mit den Sichten der MCP-Ausgabeschemas aus [`apps/server/src/mcp/contract.ts`](../apps/server/src/mcp/contract.ts), ergänzt um Ids und einige Felder für die Oberfläche.
- **Einheiten.** Volumen sind ganze Milliliter (`volumeMl`), Geld in den Rechnungs-Endpunkten sind Dezimal-Euro wie auf dem Beleg gedruckt, Daten sind `JJJJ-MM-TT`, Zeiten (`handoverAt`, `returnAt`) gelten in der Zeitzone des Vereins (`"2026-12-11T16:00"`).

## Fehler

Fehler tragen einen stabilen, sprachneutralen Code, den die Web-App übersetzt (`errors.<code>`):

```json
{ "error": "versionConflict", "details": { "currentVersion": 5 } }
```

| Status | Codes |
|---|---|
| 400 | `validation` (details: Liste von `{ path, code, message }`), `invalidStatusTransition` (details: `from`, `to`), `substituteCycle`, `referenceCycle`, `ambiguousRef` (details: `entity`, `ref`, `candidates`), `unknownRef` (details: `entity`, `ref`), `imageTooLarge` |
| 401 | `notLoggedIn`, `invalidCredentials` |
| 403 | `forbidden` (details: `required`, die Mindestrolle) |
| 404 | `notFound` (details: `entity`), `linkExpired` (PDF-Link) |
| 405 | `methodNotAllowed` (nur `/mcp`) |
| 409 | `versionConflict` (details: `currentVersion`), `editionExists` (details: `editionId`), `editionNotDraft`, `editionSettled`, `inUse`, `nameTaken` (details: `field`), `usernameTaken`, `lastAdmin`, `cannotDeleteSelf`, `invoiceUnmatched` (details: `lineIndexes`), `invoiceDiscrepancies` (details: `discrepancies`), `forecastStale` (details: `currentVersion`, `forecastVersion`) |
| 415 | `jsonRequired` |
| 429 | `tooManyRequests` |
| 500 | `internal` (wird protokolliert; es werden keine Details zurückgegeben) |
| 502 | `pdfRendererUnavailable` |

Die OAuth-Endpunkte `/oauth/*` sind die Ausnahme: Sie antworten mit Fehlern nach RFC 6749, `{ "error": "invalid_grant", "error_description": "…" }`.

## Rollen

| Rolle | Darf |
|---|---|
| `viewer` | alles lesen, eine Prognose berechnen (sie wird gespeichert, ändert aber keine Bestellung), das PDF herunterladen |
| `editor` | + Sortiment, Veranstaltungen, Termine, Bestellzeilen, Rechnungen ändern |
| `admin` | + Benutzer, Vereinseinstellungen und Logo, Änderungsprotokoll, Stammdaten, Veranstaltungen und Termine im Entwurf löschen |

Eine Route, die mehr verlangt, als der Aufrufer hat, antwortet `403 forbidden` mit `details.required`.

## Health

| Methode | Pfad | Rolle | Ergebnis |
|---|---|---|---|
| GET | `/api/health` | keine | `{ "status": "ok" \| "degraded", "db": "ok" \| "unreachable", "pdf": "ok" \| "unavailable" }`. `503` nur, wenn die Datenbank nicht erreichbar ist; ein nicht erreichbarer PDF-Renderer erscheint als `pdf: "unavailable"` bei Status `200`. Wird vom Container-Health-Check genutzt. |

## Anmeldung und Konto

| Methode | Pfad | Rolle | Body → Ergebnis |
|---|---|---|---|
| POST | `/api/auth/login` | keine | `{ username, password }` → `{ user }`; setzt das Cookie. Begrenzung 10 je 15 Minuten und Client-IP. `401 invalidCredentials`. |
| POST | `/api/auth/logout` | keine | → 204; löscht das Cookie |
| GET | `/api/auth/me` | keine | → `{ user: { id, username, role, locale, club: { id, shortName } } }` oder `{ user: null }`, wenn abgemeldet |
| PATCH | `/api/auth/me` | viewer | `{ locale: "de" \| "en" }` → `{ user }` |
| POST | `/api/auth/password` | viewer | `{ current, next }` (next: 12 bis 500 Zeichen) → 204; meldet die anderen Sitzungen des Benutzers ab. Dieselbe Begrenzung wie beim Login. |

## Benutzer

| Methode | Pfad | Rolle | Body → Ergebnis |
|---|---|---|---|
| GET | `/api/users` | admin | → `{ users: [{ id, username, role, locale, createdAt }] }` |
| POST | `/api/users` | admin | `{ username, password, role, locale? }` → 201 `{ user }`. Benutzername 2 bis 100 Zeichen: Buchstaben, Ziffern und `. _ @ -`. `locale` ist standardmäßig die Standardsprache des Vereins. `409 usernameTaken`. |
| PATCH | `/api/users/:id` | admin | `{ role?, password?, locale? }` → `{ user }`. Ein Zurücksetzen des Passworts meldet den Benutzer überall ab. `409 lastAdmin`, wenn der letzte Administrator die Rolle verlöre. |
| DELETE | `/api/users/:id` | admin | → 204. `409 cannotDeleteSelf`, `409 lastAdmin`. |

## Verein

| Methode | Pfad | Rolle | Body → Ergebnis |
|---|---|---|---|
| GET | `/api/club` | viewer | → `{ club }` |
| PATCH | `/api/club` | admin | beliebige von `name`, `shortName`, `legalName`, `ordererName`, `ordererPhone`, `ordererEmail`, `orderNumberPrefix` (1 bis 10 Zeichen), `standardNote`, `timezone` (eine IANA-Zone), `defaultLocale` → `{ club }`. Leerer Text oder `null` leert die optionalen Felder. |
| PUT | `/api/club/logo` | admin | Bild-Body, höchstens 1 MB → `{ club }`. Content-Type `image/png`, `image/jpeg`, `image/webp` oder `image/svg+xml`; `400 imageTooLarge`. |
| DELETE | `/api/club/logo` | admin | → 204 |
| GET | `/api/assets/:id` | viewer | Bild-Bytes eines hochgeladenen Objekts (des Logos) |
| GET | `/api/audit` | admin | `?limit=100` (1 bis 200) `&before=<Eintrags-Id>` → `{ entries: [{ id, createdAt, userId, username, channel, clientId, action, entityId, details }], next }`, neueste zuerst; `next` ist der `before`-Wert für die nächste Seite oder `null` |

Aktionen im Protokoll: `user.create|update|delete`, `club.update`, `club.logo.set|delete`, `category|variety|article|supplier|event.create|update|delete`, `edition.create|update|delete`, `orderLines.set`, `orderLine.update`, `forecast.create|apply`, `invoice.record|mapping|apply`, `pdf.link`, `oauth.grant|revoke`. `channel` ist `web` oder `mcp`; bei `mcp` nennt `clientId` den OAuth-Client.

## Sortiment

| Methode | Pfad | Rolle | Hinweise |
|---|---|---|---|
| GET | `/api/assortment` | viewer | Der ganze Baum wie ihn MCP `list_assortment` liefert (Lieferanten; Kategorien mit Sorten und Artikeln). `?includeInactive=true&supplier=<ref>` |
| GET, POST | `/api/suppliers` | viewer, editor | Liste / Anlegen: `{ name, contactPerson?, phone?, email?, address? }` |
| PATCH, DELETE | `/api/suppliers/:id` | editor, admin | Ändern (beliebige Felder) / Löschen (`409 inUse`, solange darauf verwiesen wird) |
| GET, POST | `/api/categories` | viewer, editor | Anlegen: `{ name, bufferPercent?, sortOrder? }` (Puffer 0 bis 500, Vorgabe 25) |
| PATCH, DELETE | `/api/categories/:id` | editor, admin | |
| GET, POST | `/api/varieties` | viewer, editor | Anlegen: `{ name, categoryId, substituteVarietyId?, substituteFactor?, active?, sortOrder? }` |
| PATCH, DELETE | `/api/varieties/:id` | editor, admin | `400 substituteCycle` bei A nach B nach A; `sortOrder` ordnet innerhalb der Kategorie |
| GET, POST | `/api/articles` | viewer, editor | Liste: `?supplierId=&varietyId=&includeInactive=`. Anlegen: `{ supplierId, varietyId, name, volumeMl, unitsPerPackage, supplierArticleNo?, packageLabel?, active? }`. Die Sichten enthalten `packageLabel` (erzeugt) und `customPackageLabel` (gespeicherte eigene Bezeichnung oder `null`). |
| PATCH, DELETE | `/api/articles/:id` | editor, admin | |

Namen sind je Verein eindeutig (bei Artikeln die Artikelnummer je Lieferant); ein Duplikat ergibt `409 nameTaken`.

## Veranstaltungen und Verlauf

| Methode | Pfad | Rolle | Hinweise |
|---|---|---|---|
| GET | `/api/events` | viewer | → `{ events: [{ id, name, active, referenceEvent, editions: [Kurzfassung] }] }`; `?includeInactive=true` |
| POST | `/api/events` | editor | `{ name, defaultLocation?, defaultInvoiceRecipient?, defaultContactName?, defaultContactPhone?, defaultHandover?, defaultSupplierId?, referenceEventId?, active? }` → 201 `{ event }` |
| GET | `/api/events/:id` | viewer | → `{ event }` mit seinen Terminen |
| PATCH | `/api/events/:id` | editor | beliebige der Anlegen-Felder → `{ event }`; `400 referenceCycle` |
| DELETE | `/api/events/:id` | admin | → 204; `409 inUse`, solange es Termine gibt |
| GET | `/api/events/:id/history` | viewer | `?maxEditions=5` (1 bis 20) → bestellt gegenüber verbraucht je Kategorie und Sorte für jeden vergangenen Termin, in Flaschen und Litern, mit Ausverkauft-Kennzeichen |

## Termine und Bestellzeilen

| Methode | Pfad | Rolle | Body → Ergebnis |
|---|---|---|---|
| GET | `/api/editions` | viewer | `?status=&eventId=&upcoming=true` → `{ editions: [...] }`: Kurzfassung (`editionId`, `event`, `year`, `eventDate`, `status`, `orderNumber`, `version`) plus `eventId`, `supplierId`, `headcount`, `handover`, `handoverAt`, `location`, `orderDate`, Zeilenzahl und Rechnungsstatus. `upcoming` listet Termine mit Datum ab heute, den nächsten zuerst. |
| POST | `/api/editions` | editor | `{ eventId, year, ...Eckdaten }` → 201 Termin. Vorbelegt aus dem vorigen Termin, sonst der Veranstaltung, sonst dem Verein. `409 editionExists`. Ein neuer Termin braucht einen Lieferanten: den des vorigen Termins, sonst den Standardlieferanten der Veranstaltung, sonst `supplierId`. |
| GET | `/api/editions/:id` | viewer | → der Termin mit Eckdaten, `lines`, Rechnungsstatus und `latestForecast`. `latestForecast.stale` ist nur wahr, wenn sich Bestellzeilen (Artikel, bestellte Gebinde, Handänderungs-Kennzeichen), Personenzahl oder Lieferant seit der Prognose geändert haben; Notizen, Termine und Kontakte zählen nicht. |
| PATCH | `/api/editions/:id` | editor | `{ expectedVersion?, status?, orderNumber?, orderDate?, ...Eckdaten }` → Termin. `status` ist `draft`, `ordered` oder `delivered`; `ordered` setzt das Bestelldatum (heute in der Zeitzone des Vereins) und, falls leer, die Bestellnummer. Der Status eines abgerechneten Termins lässt sich nicht ändern (`400 invalidStatusTransition`). `409 versionConflict`, wenn `expectedVersion` veraltet ist. |
| DELETE | `/api/editions/:id` | admin | → 204; nur Entwürfe (`409 editionNotDraft`) |
| PUT | `/api/editions/:id/lines` | editor | `{ mode: "merge" \| "replace", lines: [{ articleId, packages, note? }] }` → Termin. `merge` ändert nur die genannten Artikel (`packages: 0` entfernt die Zeile), `replace` macht die Liste zur gesamten Bestellung; geänderte Zeilen gelten als von Hand geändert. `409 editionSettled`. |
| PATCH | `/api/editions/:id/lines/:lineId` | editor | `{ orderedPackages?, consumedUnits?, soldOut?, note? }` → Termin. `soldOut` setzt das Kennzeichen von Hand fest. Ein abgerechneter Termin nimmt Korrekturen von Verbrauch, Ausverkauft und Notiz an, nicht aber von `orderedPackages`. |

Eckdaten (alle optional, `null` leert): `eventDate`, `handover` (`delivery` oder `pickup`), `handoverAt`, `returnAt`, `location`, `invoiceRecipient`, `contactName`, `contactPhone`, `ordererName`, `ordererPhone`, `ordererEmail`, `headcount` (positive ganze Zahl), `notes`, `supplierId` (nur solange alle Zeilen zu diesem Lieferanten gehören).

Der Status eines Termins wird nicht als strenge Kette erzwungen, bis auf eine Regel: **settled** (abgerechnet) wird nur durch Übernehmen einer Rechnung erreicht und lässt sich per Statuswechsel nie verlassen. Die übrigen Wechsel (auch einen Schritt überspringen oder zurückgehen) werden akzeptiert.

## Prognose

| Methode | Pfad | Rolle | Body → Ergebnis |
|---|---|---|---|
| POST | `/api/editions/:id/forecast` | viewer | Body wie MCP `suggest_order` ohne `edition`; `?locale=de\|en` → die gespeicherte Prognose mit erzeugten Erklärungen: `forecastId`, `status` (`ok` oder `needsInput`), `basis`, `categories`, `lines`, `removed`, `missing`. Betrachter dürfen sie ausführen: Sie wird gespeichert und protokolliert, ändert aber keine Bestellzeile. |
| POST | `/api/forecasts/:id/apply` | editor | `{ overwriteManual?, keepOthers?, adjustments?: [{ articleId, packages }] }` → Termin. `409 forecastStale`, `409 editionNotDraft`, `409 editionSettled`; `400 validation`, wenn die Prognose `needsInput` ist. |

## Bestell-PDF

| Methode | Pfad | Rolle | Ergebnis |
|---|---|---|---|
| GET | `/api/editions/:id/pdf` | viewer | `?locale=de\|en` (Vorgabe: Sprache des Benutzers) → `application/pdf`, auf Abruf erzeugt, `Cache-Control: no-store`. `502 pdfRendererUnavailable`. |
| GET | `/api/documents/:token` | keine | Das gespeicherte PDF hinter einem Link, den MCP `render_order_pdf` erzeugt hat. Das Token ist das Zugangsmittel. `404 linkExpired`, wenn unbekannt oder abgelaufen. |

## Rechnungen

| Methode | Pfad | Rolle | Body → Ergebnis |
|---|---|---|---|
| GET | `/api/editions/:id/invoice` | viewer | → Rechnungssicht oder `404 notFound` |
| PUT | `/api/editions/:id/invoice` | editor | `{ supplierId?, invoiceNo?, invoiceDate?, lines: [...1 bis 200], total, apply? }` → Rechnungssicht. Ersetzt die Rechnung des Termins. Jede Zeile: `{ supplierArticleNo?, description, quantity, packageHint?, unitPrice, lineTotal }`. |
| POST | `/api/invoices/:id/mapping` | editor | `{ mappings: [{ lineIndex, articleId \| newArticle }], rememberAlias? }` → Rechnungssicht. `newArticle`: `{ variety, name, supplierArticleNo?, volumeMl, unitsPerPackage, packageLabel? }`. |
| POST | `/api/invoices/:id/apply` | editor | `{ force? }` → Rechnungssicht plus `edition`. `409 invoiceUnmatched`, `409 invoiceDiscrepancies`. |

Die Rechnungssicht: `invoiceId`, `edition` (Kurzfassung), `status` (`pending_review` oder `applied`), `invoiceNo`, `invoiceDate`, `forced`, `appliedAt`, `validation` (`ok`, `discrepancies: [{ kind, lineIndex, message }]`, `linesTotal`, `invoiceTotal`), `lines` (je Zeile: `status` `matched`, `unmatched` oder `deposit`, `via` `alias`, `articleNo`, `fuzzy` oder `confirmed`, der Artikel, `units`, `candidates`, `candidateVarieties`), `unmatchedCount`, `canApply`, `consumptionPreview`. Arten von Abweichungen: `lineTotal`, `invoiceTotal`, `nonPositiveQuantity`, `fractionalQuantity`, `packageMismatch`, `volumeMismatch`.

## OAuth-2.1-Autorisierungsserver

`PUBLIC_URL` (zum Beispiel `https://getraenke.example.org`) ist der Issuer; die MCP-Ressource ist `${PUBLIC_URL}/mcp`. Die Discovery-Dokumente sind öffentlich, CORS-fähig und fünf Minuten zwischenspeicherbar.

| Methode | Pfad | Hinweise |
|---|---|---|
| GET | `/.well-known/oauth-protected-resource/mcp` und `/.well-known/oauth-protected-resource` | RFC 9728: `resource`, `authorization_servers: [PUBLIC_URL]`, `scopes_supported: ["club:read", "club:write"]`, `bearer_methods_supported: ["header"]`, `resource_name` |
| GET | `/.well-known/oauth-authorization-server` und `/.well-known/openid-configuration` | RFC 8414 (nur OAuth-Felder): `issuer`, `authorization_endpoint`, `token_endpoint`, `registration_endpoint`, `revocation_endpoint`, `scopes_supported`, `response_types_supported: ["code"]`, `grant_types_supported: ["authorization_code", "refresh_token"]`, `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"]`, `client_id_metadata_document_supported: true`, `authorization_response_iss_parameter_supported: true` |
| POST | `/oauth/register` | Dynamische Client-Registrierung nach RFC 7591; offen (die Zustimmung braucht weiterhin einen Vereins-Login); 20 je Stunde und IP; bis zu 10 Redirect-URIs (`https` oder `http` auf einem Loopback-Host) → 201 |
| GET | `/oauth/authorize` | Prüft den Client (registrierte Id oder eine `https`-URL, die als Client ID Metadata Document mit SSRF-Schutz abgerufen wird), die Redirect-URI (exakt; Loopback darf den Port ändern), PKCE S256 und `resource` (muss die MCP-URL sein). Speichert die Anfrage 10 Minuten und leitet auf `/connect/:requestId` in der Web-App weiter. Ein nicht vertrauenswürdiger Client oder eine solche Redirect-URI führt zu einer Fehlerseite, nie zu einer Weiterleitung. 60 je Minute und IP. |
| POST | `/oauth/token` | `application/x-www-form-urlencoded` (JSON wird ebenfalls angenommen). `authorization_code` (PKCE-Verifier, `redirect_uri`, optional `resource`; einmalig verwendbar) und `refresh_token` (Rotation; die Wiederverwendung eines bereits rotierten Refresh-Tokens widerruft nach einer Schonfrist von 30 s die ganze Familie; `scope` darf nur einschränken). Access-Token 1 Stunde, Refresh-Token 60 Tage. 120 je Minute und IP. |
| POST | `/oauth/revoke` | RFC 7009; widerruft die ganze Autorisierung. Antwortet immer 200. 60 je Minute und IP. |

Scopes: `club:read` (Veranstaltungen, Sortiment, Bestellungen und Rechnungen ansehen; Prognosen und PDF-Links) und `club:write` (Bestellungen, Rechnungen und Stammdaten ändern). Erteilt werden die angeforderten Scopes geschnitten mit der Rolle des Benutzers (ein Betrachter bekommt nie `club:write`); bei jeder Anfrage sind die wirksamen Scopes die des Tokens geschnitten mit der *aktuellen* Rolle des Benutzers. Unbekannte Scopes in einer Anfrage werden ignoriert.

Die Zustimmungsseite liegt in der Web-App und nutzt diese Endpunkte, die den normalen Login brauchen:

| Methode | Pfad | Rolle | Body → Ergebnis |
|---|---|---|---|
| GET | `/api/oauth/requests/:id` | viewer | → `{ client: { name, uri, redirectHost }, scopes, grantable, previouslyGranted, user, expiresAt }`: was die App verlangt und was dieser Benutzer erteilen darf |
| POST | `/api/oauth/requests/:id` | viewer | `{ approve: boolean }` → `{ redirectTo }`: die Redirect-URI des Clients mit `code` (oder `error=access_denied`), `state` und `iss` |
| GET | `/api/oauth/grants` | viewer | → `{ grants: [{ id, client: { name, uri }, scopes, createdAt, lastUsedAt }] }`, die eigenen verbundenen Apps des Benutzers |
| DELETE | `/api/oauth/grants/:id` | viewer | → 204; widerruft die Freigabe und alle ihre Tokens |

## MCP-Endpunkt

`POST /mcp`: Model Context Protocol über Streamable HTTP, zustandslos (siehe [Architektur](architecture.de.md#10-mcp-transport)). `GET`, `DELETE`, `PUT` und `PATCH` antworten `405`. Body-Limit 2 MB.

- **Authentifizierung:** `Authorization: Bearer <Access-Token>`, vom OAuth-Server oben für die Ressource `${PUBLIC_URL}/mcp` ausgestellt. Ohne gültiges Token: `401` mit `WWW-Authenticate: Bearer resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp", scope="club:read club:write"` (dazu `error="invalid_token"`, wenn ein Token gesendet wurde).
- **Origin:** Eine Anfrage mit `Origin`-Header wird nur von der Origin der `PUBLIC_URL`, von `https://claude.ai`, `https://claude.com` und den Origins in `MCP_ALLOWED_ORIGINS` angenommen; sonst `403`.
- **Ergebnisse:** `structuredContent` passend zum Ausgabeschema des Werkzeugs; Textblöcke mit kurzer Zusammenfassung in der Sprache des Benutzers und das JSON. Fehler sind Ergebnisse mit `isError: true` und einem Satz `"<code>: <was schiefging>. <was zu tun ist>"` mit denselben Codes wie in der REST-API (die Sätze sind englisch, sie richten sich an das Modell).
- **Sichtbarkeit:** `tools/list` zeigt nur die Werkzeuge, deren Scope in den wirksamen Scopes des Tokens enthalten ist. Der Aufruf eines Schreibwerkzeugs ohne den Scope liefert `forbidden` (Betrachter) oder eine `insufficient_scope`-Aufforderung (Bearbeiter, dessen Token `club:write` fehlt).
- Jedes Werkzeug deklariert `title`, `readOnlyHint` und `destructiveHint`; `destructiveHint: true` gilt für `set_order_lines` und `record_invoice` (sie können Bestellzeilen entfernen oder eine gespeicherte Rechnung ersetzen, daher fragt Claude vorher nach) bei allen anderen ist er `false`. Es gibt kein Lösch-Werkzeug.

Eingaben, die ein Objekt referenzieren, nehmen eine **Ref**: die uuid oder den genauen Namen (ohne Beachtung der Groß-/Kleinschreibung). Ein **Termin** ist `{ "editionId": "…" }` oder `{ "event": "Weihnachtsfeier", "year": 2026 }`. Zeiten gelten in der Zeitzone des Vereins (`"2026-12-11T16:00"`).

### Werkzeuge

Der Scope `club:read` steht jeder Rolle offen; `club:write` nur Bearbeitern und Administratoren, deren Token ihn trägt. *read-only* bedeutet: ändert keine fachlichen Daten; beachten Sie, dass `suggest_order` den Prognoselauf und `render_order_pdf` das erzeugte PDF speichert, jeweils mit Protokolleintrag. Als *idempotent* markierte Werkzeuge ergeben bei Wiederholung denselben Zustand; als *destructive* markierte können Daten überschreiben oder entfernen (`destructiveHint: true`).

| Werkzeug | Scope | Argumente | Zweck |
|---|---|---|---|
| `list_events` | read | `includeInactive` (Vorgabe false) | Die Veranstaltungen des Vereins mit ihren Terminen je Jahr und Status. Der Einstieg. |
| `get_event_history` | read | `event`, `maxEditions` (1 bis 20, Vorgabe 5) | Bestellt gegenüber verbraucht je Kategorie und Sorte für vergangene Termine, in Litern und Flaschen, mit Ausverkauft-Kennzeichen und `assumed`-Markierung. |
| `get_edition` | read | `edition` | Eckdaten, Bestellzeilen (vorgeschlagen, bestellt, verbraucht), Rechnungsstatus eines Termins. |
| `list_assortment` | read | `includeInactive`, `supplier` | Kategorien (mit Puffer), Sorten (mit Ersatzsorte), Artikel und Lieferanten. |
| `suggest_order` | read | `edition`; `headcount`; `demandFactor` (0,1 bis 5); `remove` (Sorten); `add` (`variety`, `article?`, `initialSharePercent?`, `manualPackages?`); `swap` (`variety`, `article`); `bufferPercent` (je Kategorie); `historyCount` (1 bis 10); `basedOnEvent` | Berechnet die Prognose und speichert sie; ändert keine Bestellung. Liefert `forecastId`, `status` (`ok` oder `needsInput` mit Fragen in `missing`), `basis`, Ziele und Erklärungen je Kategorie, Vorschläge und Erklärungen je Zeile, `removed`. |
| `render_order_pdf` | read | `edition`, `locale?` | Erzeugt das Bestell-PDF und liefert `url`, `filename`, `expiresAt`, `locale`. Der Link gilt `PDF_LINK_TTL_MINUTES` Minuten (Vorgabe 60). |
| `create_edition` | write | `event`, `year`, optionale Eckdaten (`eventDate`, `handover`, `handoverAt`, `returnAt`, `location`, `invoiceRecipient`, `contactName`, `contactPhone`, `ordererName`, `ordererPhone`, `ordererEmail`, `headcount`, `notes`, `supplier`) | Neuer Termin im Entwurf, vorbelegt. Noch keine Bestellzeilen. Nicht idempotent: `editionExists`, wenn das Jahr existiert. |
| `update_edition` | write, idempotent | `edition`, `expectedVersion?`, `status?` (`draft`, `ordered`, `delivered`), `orderNumber?`, `orderDate?`, Eckdaten | Ändert Eckdaten oder Status; `null` leert ein Feld. |
| `apply_suggestion` | write, idempotent | `forecastId`, `overwriteManual` (false), `keepOthers` (false), `adjustments` (`article`, `packages`) | Schreibt eine Prognose in die Bestellzeilen eines Termins im Entwurf. |
| `set_order_lines` | write, idempotent, destructive | `edition`, `mode` (`merge` oder `replace`), `lines` (`article`, `packages`, `note?`; mindestens eine) | Setzt bestellte Gebinde von Hand; Wein und andere Einzelflaschen-Artikel zählen Flaschen. |
| `record_invoice` | write, idempotent, destructive | `edition`, `supplier?`, `invoiceNo?`, `invoiceDate?`, `lines` (1 bis 200: `supplierArticleNo?`, `description`, `quantity`, `packageHint?`, `unitPrice`, `lineTotal`), `total`, `apply` (false) | Erfasst und prüft die Rechnung, ordnet die Zeilen zu, liefert Abweichungen und nicht zugeordnete Zeilen mit Kandidaten. Mit `apply=true` wird sofort übernommen, wenn alles sauber ist. |
| `confirm_invoice_mapping` | write, idempotent | `invoiceId`, `mappings` (`lineIndex` und `article` oder `newArticle`), `rememberAlias` (true) | Ordnet Zeilen Artikeln zu (oder legt das ersetzte Produkt an) und lernt die Zuordnung. |
| `apply_invoice` | write, idempotent | `invoiceId`, `force` (false) | Schreibt den Verbrauch, Ausverkauft und den Status abgerechnet. `invoiceUnmatched`, `invoiceDiscrepancies`, außer mit force. |
| `upsert_category` | write, idempotent | `id?`, `name`, `bufferPercent?` (0 bis 500), `sortOrder?` | Anlegen oder ändern, zugeordnet über die Id, sonst den Namen. |
| `upsert_variety` | write, idempotent | `id?`, `name`, `category?`, `substitute?`, `substituteFactor?` (0 bis 5), `active?`, `sortOrder?` | Anlegen (Kategorie nötig) oder ändern. |
| `upsert_article` | write, idempotent | `id?`, `supplier?`, `variety?`, `name`, `supplierArticleNo?`, `volumeMl?`, `unitsPerPackage?`, `packageLabel?`, `active?` | Zugeordnet über die Id, sonst Lieferant plus Artikelnummer, sonst Lieferant plus Name. Beim Anlegen sind Lieferant, Sorte, Volumen und Gebindegröße nötig. |
| `upsert_supplier` | write, idempotent | `id?`, `name`, `contactPerson?`, `phone?`, `email?`, `address?` | Anlegen oder ändern. |
| `upsert_event` | write, idempotent | `id?`, `name`, `defaultLocation?`, `defaultInvoiceRecipient?`, `defaultContactName?`, `defaultContactPhone?`, `defaultHandover?`, `defaultSupplier?`, `referenceEvent?`, `active?` | Anlegen oder ändern; eine neue Veranstaltung ohne Verlauf sollte eine `referenceEvent` nennen. |

Es gibt bewusst kein Werkzeug, das Objekte löscht (`set_order_lines` kann Zeilen mit `packages: 0` oder `mode: "replace"` entfernen, und `record_invoice` ersetzt eine gespeicherte Rechnung, daher ihr Destructive-Hinweis), und keines, das eine einzelne Rechnung liest (die Rechnungssicht kommt von `record_invoice`, `confirm_invoice_mapping` und `apply_invoice` zurück).
