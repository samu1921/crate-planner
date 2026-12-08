# Features

[Deutsch](features.de.md) | English

A tour for the people who use crate-planer: first the web UI, then typical conversations with Claude. The technical background is in the [architecture](architecture.md), the exact interfaces in the [API reference](api.md).

## Web UI

The UI is available in German and English; the language follows the user's setting in **Account**. Which pages you see depends on your role (viewer, editor, admin; see [requirements](requirements.md)).

| Page | Path | What it is for |
|---|---|---|
| Dashboard | `/` | Open editions at a glance and the next steps. |
| Event | `/events/:id` | One recurring event with its editions per year and its defaults (location, contact, supplier, reference event). |
| Events | `/events` | All events of the club. |
| Edition | `/editions/:id` | The core page: key facts, headcount, forecast, order lines, status, order PDF. |
| Invoice | `/editions/:id/invoice` | Enter the supplier invoice, check it, map unmatched lines, apply it. |
| Assortment | `/assortment/:tab?` | Categories, varieties, articles and suppliers. |
| Users | `/users` | Accounts and roles (admin only). |
| Club | `/club` | Club data and settings (admin only). |
| Account | `/account` | Own password, language, connected apps. |

### Planning an edition

1. Create the edition for the new year on the event page. It is prefilled from the event's defaults.
2. On the edition page, open the forecast. The suggestion is calculated from the consumption of earlier settled editions. Nothing changes in the order until you apply it.
3. Adjust the options if needed: headcount, change in demand in percent (for example +10 for about ten percent more), how many editions to consider, varieties to leave out, varieties to add, or a different article for a variety.
4. A variety without history needs a share of its category or a fixed quantity. In that case the suggestion asks for it (status `needsInput`) instead of guessing.
5. Apply the suggestion. It is written into the order lines; manual lines stay unless you choose to overwrite them.
6. If the order lines, the headcount or the supplier change after the calculation, the suggestion is marked stale and can no longer be applied. Run it again.
7. Download the order PDF and send it to the supplier. Set the status to ordered, later to delivered.

### Settling with the invoice

1. After the event, open the invoice page of the edition and paste the lines: one row per line, columns separated by tabs or semicolons (article number, description, quantity, package, unit price, line total). Article number and package may be missing, so rows with 6, 5 (no package) or 4 columns (neither) are accepted.
2. The lines are matched to your articles by learned alias, by article number and finally by similar names. The invoice is checked arithmetically.
3. Map unmatched lines to an article, or create the substituted product. The mapping is remembered for the next invoice.
4. Apply the invoice. The consumption is written exactly as invoiced, sold-out varieties are flagged and the edition becomes settled. Applying twice changes nothing. With **force** the lines with discrepancies are written as well; use it only when you know the invoice itself is right.

The settled editions are the history that the next forecast learns from.

## Claude

Claude can do the same work in a conversation. Add the connector once (see [Connecting Claude](deploy.md#7-connecting-claude)); the URL is `https://getraenke.example.org/mcp`. After signing in and confirming the consent page, Claude sees the tools that your role and the granted scope allow. Viewers and read-only grants can look and calculate; only editors and admins with write access can change data. Claude has no tools that delete anything; the tools that can overwrite data (`set_order_lines`, `record_invoice`) are marked destructive, so Claude asks you first.

Claude shows the numbers before it writes them, so you stay in control. Typical conversations:

| You say (de) | You say (en) | What happens |
|---|---|---|
| Erstelle die Bestellung für die Weihnachtsfeier 2026, 10 % mehr Leute | Create the order for the Christmas party 2026, 10 percent more people | `create_edition` if needed, then `suggest_order` with `demandFactor` 1.1. Claude explains the result and asks before it calls `apply_suggestion`. |
| Was haben wir letztes Jahr bei der Weihnachtsfeier getrunken? | What did we drink at last year's Christmas party? | `get_event_history`: ordered versus consumed per category and variety. |
| Lass den Gin weg und nimm statt Cola die Cola Zero | Leave out the gin and use Cola Zero instead of Cola | `suggest_order` with `remove` and `swap`. |
| Wir erwarten 180 Leute, mach mir das PDF | We expect 180 people, give me the PDF | `suggest_order` with `headcount` 180, `apply_suggestion`, then `render_order_pdf`. You get a link that expires after an hour by default. |
| Hier ist die Rechnung der Lieferung (Text eingefügt) | Here is the delivery invoice (text pasted) | `record_invoice`. Unmatched lines come back with candidates; after your answer `confirm_invoice_mapping`, then `apply_invoice`. |
| Lege eine neue Sorte Ginger Beer an, 24 Flaschen à 0,33 l, beim Getränkehändler | Add a new variety Ginger Beer, 24 bottles of 0.33 l, at the beverage supplier | `upsert_variety` and `upsert_article`. |

Things worth knowing:

- Claude refers to events, varieties and articles by name; it does not need ids.
- `suggest_order` and `render_order_pdf` count as read access, but they store the calculated forecast and the rendered PDF, each with an audit entry.
- Every change made through Claude appears in the audit log under the name of the user who connected it. Connected apps can be revoked on the **Account** page.
- If a variety has no history, Claude will ask you for a share or a quantity instead of inventing one.
