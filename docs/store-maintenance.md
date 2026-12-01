# Store maintenance

## Settings window

The settings window uses a sidebar with one entry per HUD system:

- **Overview** — status cards for interface, combat, store, locks and system,
  plus alerts for offline GMs and pending requests.
- **HUD** — scale, hotbar, minimal action bar and the position reset.
- **Combat** — local combat HUD toggle; GMs also control the world-wide mode
  and the player toggle permission.
- **Store** — store enablement, undo window, catalog source, pending requests
  and the store shortcut.
- **Locks** (GM) — sheet lock, resource edit permission and the protection
  summary.
- **System** (GM) — versions, GM status, pending requests, update check,
  catalog cache clearing and diagnostics copy.

Players only see Overview, HUD, Combat and Store, and disabled systems are
hidden: the Combat tab appears only when the player can toggle it, and the Store
tab appears only when the store is enabled. The player Store tab only shows the
shortcut, without GM-only status or pending-request rows. Add new GM options to
the smallest matching group in `templates/settings.hbs` and declare the tab in
`scripts/ui/settings-app.mjs`. Diagnostics values are prepared in
`_prepareContext` and reused by the system panel and the copy action.

## Sheet store button

When the store is enabled, actor sheets receive a shopping-cart header control
next to the three-dot menu. It opens the store for the sheet actor, not for the
currently selected HUD actor. The button is injected by
`scripts/store/sheet-store-button.mjs` and is removed again when the store is
disabled or the user cannot edit the actor.

## Resource purchase requests

Only purchases paid with **Resources** create a request. The GM receives a
module-styled notification panel with **Approve** and **Reject** buttons. The
panel listens to the `storeRequests` world setting, so it also refreshes when a
request is approved or rejected from the store.

For testing, open the **DEBUG MENU** (`/hud-debug` or Settings → System) and use
**Create test purchase request**. Test requests can be approved or rejected
without changing an actor, and **Clear test requests** removes only those
entries.

Files:

- `scripts/ui/store-request-notifier.mjs` — panel lifecycle and actions.
- `templates/store-request-notifier.hbs` — panel markup.
- `scripts/store/requests.mjs` — request persistence, socket messages and
  approval logic.

## External sheet changes

The store ledger uses the transaction history, not only the current sheet
value. If an attribute, skill, discipline or feature changes outside the store,
`updateActor` reconciles the ledger immediately and writes an **External
change** transaction with cost `0`. If the sheet returns to the value expected
by the history, the external entry is removed. External entries have a
**Revert** action that restores the expected value and removes the entry, with
no XP movement. The refund removes only the purchased delta and preserves any
external change.

- `scripts/store/external-watch.mjs` listens to non-store actor updates.
- `scripts/store/rules.mjs` builds the trait/feature ledger, records the external
  delta and removes reverted entries.
- `scripts/store/transactions.mjs` reconciles before and after refunds and
  refunds only the purchased delta.
- External entries are excluded from cascade refunds and use **Revert** instead
  of refund.

## Manual XP expenses

Negative entries in the actor's `system.experiences` array that are not linked
to a store transaction are shown in the transaction history as **Manual entry**.
Reverting one removes that entry from the sheet XP record. With the sheet lock
enabled, only the GM can revert manual entries.

## Purchase confirmation

`confirmContentHtml` in `scripts/ui/store-app.mjs` renders the purchase dialog
from the option data. It shows the icon or a type fallback, title, subtitle,
description, current and target levels when applicable, and the final XP or
Resources cost.

## Filters and feature rows

Discipline filters evaluate the card first only for the clan facet. All other
facets apply to each power row, so **Available** and **Owned** do not hide every
discipline card.

Advantages and flaws are grouped by level and rendered as discipline-like
cards. Each level group occupies a full row and lists its features in columns
with static dots, so there is no level selector. The filter set includes type,
category/source, level, availability and ownership.

## Sheet lock

`lockPlayerSheet` blocks every actor update that is not in the narrative
whitelist in `scripts/store/sheet-lock.mjs`. The whitelist covers concept,
chronicle, ambition, desire, tenets, touchstones, sire, generation, equipment
notes, age and biographical dates, biography history, appearance, public notes
and private notes. Predator Type items can be dragged onto a locked sheet. Display-only `system.settings` fields stay editable.

The resource permission is available only while the full sheet lock is enabled.
With the full lock on and the permission off, players cannot edit Health, Hunger,
Willpower or Humanity. With the permission on, those four resources stay
editable while the rest of the sheet remains locked. The visual lock disables native fields, prose
mirrors, dot counters, item editing and image editing. The `preUpdateActor` and `preUpdateActorDelta`
hooks enforce the same rule, so changing a field through the console or another
form is still rejected. Runtime resource-only updates from system rolls are
accepted for Health, Hunger, Willpower, Humanity, Rage, Balance and Desperation.
Direct sheet form edits and dot-counter clicks remain blocked. Store purchases
use their own bypass option.
