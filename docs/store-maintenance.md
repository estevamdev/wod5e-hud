# Store maintenance

## Settings window

The GM settings are split into top-level tabs:

- **Table** — combat HUD availability and player toggle permission.
- **Store** — store enablement, undo window, item source and the store shortcut.
- **Locks** — player sheet lock and Health/Hunger/Willpower lock.

Add new GM options to the smallest matching panel in `templates/settings.hbs`
and declare the tab in `scripts/ui/settings-app.mjs`.

## Resource purchase requests

Only purchases paid with **Resources** create a request. The GM receives a
module-styled notification panel with **Approve** and **Reject** buttons. The
panel listens to the `storeRequests` world setting, so it also refreshes when a
request is approved or rejected from the store.

Files:

- `scripts/ui/store-request-notifier.mjs` — panel lifecycle and actions.
- `templates/store-request-notifier.hbs` — panel markup.
- `scripts/store/requests.mjs` — request persistence, socket messages and
  approval logic.

## External sheet changes

The store ledger uses the transaction history, not only the current sheet
value. If the GM changes an attribute, skill, discipline or feature outside the
store, the next refund records an **External change** transaction with cost `0`.
The refund removes only the purchased delta and preserves the external change.

- `scripts/store/rules.mjs` builds the trait/feature ledger and marks the
  external delta.
- `scripts/store/transactions.mjs` writes the zero-cost adjustment and refunds
  the purchased delta.
- External entries are excluded from cascade refunds and cannot be refunded.

## Filters and feature rows

Discipline filters evaluate the card first only for the clan facet. All other
facets apply to each power row, so **Available** and **Owned** do not hide every
discipline card.

Advantages and flaws are rendered as discipline-like cards. Each catalog level
is its own row with static dots, so there is no level selector. The filter set
includes type, category/source, level, availability and ownership.
