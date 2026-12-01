# WOD5E HUD

A compact HUD for **World of Darkness 5e** on Foundry VTT. It keeps the
selected character's essentials on screen, so hunger and the most used rolls
are always within reach.

> **Status: in development and functional for vampire play.** This module is
> made for the **wod5e** system (**VTM5e**) and is being tested with vampire
> characters. Support for other creature types is partial and still being
> expanded.

## What it is for

- Follows the selected token and adapts to the creature type.
- Shows portrait and hunger at a glance.
- Gives quick access to the rolls used most during a session.
- Keeps the actor sheet for reference instead of routine actions.

## Features

### Character bar

- Portrait with a red border. Double-click it to open the sheet.
- Hunger indicator for vampires, at the end of the bar. The count shows how
  many points remain until extreme hunger.
- Menu buttons for Actions, Attributes, Skills and Powers.
- Search palette for attributes, skills, disciplines, gifts, edges and features.
- Hover hints on the menu buttons and on every menu entry.

### Quick actions

| Category      | Actions                                                      |
| ------------- | ------------------------------------------------------------ |
| **Vitae**     | Blood Check (Rouse Check), Feeding (predator), Resist Frenzy |
| **Willpower** | Willpower test                                               |
| **Humanity**  | Remorse test                                                 |

All quick actions use the native **wod5e** rolls and dialogs, exactly like their
sheet buttons. Blood Check opens the system roll dialog and Resist Frenzy opens
the system Resist/Give in dialog.

### Menus

- **Attributes** and **Skills** with their dot ratings. Skills can show all
  entries or only the trained ones.
- **Disciplines**, **Gifts**, **Edges** and **Features**, with their costs.
- **Actions** grouped by Vitae, Willpower and Humanity.

### Module updates

When a GM logs in, the module checks the latest GitHub release. Only the GM
client performs this check, because the GM is responsible for updating the
module. The result appears in the module notification panel, the same panel used
for pending purchase requests. A newer version shows the update notice with
installed and available versions. If the module is already current, no
notification is shown. A failed check is reported.

For development, open the **DEBUG MENU** with `/hud-debug`, `Alt+Shift+D`, or
`game.wod5eHud.openDebugMenu()`. The menu runs the update simulation, the real
update check, test purchase requests and client checks without console commands.
Update tests run on the client that starts them, so only that user sees the
notice. See `docs/debug-menu.md` for the current actions.

### XP Store

- The **Store** button in the combat bar opens the store (vampires only).
- When the store is enabled, vampire sheets also show a shopping-cart button next
  to the three-dot menu that opens the store for that character.
- Left menu: **Basic**, **Disciplines**, **Advantages**, **Flaws**, **Items**,
  **Transactions** and, for the GM, **Pending** and **Inconsistencies**.
- The store reads the items imported into the world's **Items** tab by default.
  The GM can select a compendium as the source in Settings. If there are no
  imported items and no compendium is selected, the store warns and does not
  open.
- Sub-tabs: **Disciplines / Rituals / Ceremonies** under Disciplines. Advantages,
  Flaws and Items are top-level menu entries without sub-tabs.
- Attributes and Skills use the sheet layout: Physical, Social and Mental in
  three columns, with the current dots, the next level and the cost. **Blood
  Potency** lives in Basic with a track up to the generation limit; selecting a
  later dot buys all intermediate levels at the V5 cost. Humanity is not
  purchasable.
- Attributes follow the sheet order: Strength, Dexterity, Stamina; Charisma,
  Manipulation, Composure; Intelligence, Wits, Resolve.
- Long titles use the full row width and scroll as a marquee after a short
  hover delay. Double-clicking a row opens the purchase confirmation.
- The “GM must be online” notice appears only in **Items**, where purchases are
  paid with Resources.
- Item lists use compact three-column rows. Weapons, armor, gear and vehicles
  share the **Items** list, filtered by **Weapons / Armor / Gear**. Rituals and
  ceremonies are grouped by level in cards, like the discipline cards.
- Disciplines are shown one per row, with each power level in its own group;
  the powers inside each group use three columns.
- Attributes and skills have an info button that opens a description popover on
  hover or keyboard focus.
- Every section has a real-time filter panel: search, multiple selectable
  facets, active-filter chips, clear-all and a live result count. Facet options
  come from the current catalog, so they adapt to the server's items.
- Every catalog item has an eye button that opens the source item sheet, both
  for world items and for items read from a compendium.
- Purchases keep the original catalog item name, including rating dots, while the
  store list uses a clean label.
- The purchase confirmation shows the item icon, title, description, current and
  new levels when relevant, and the final cost.
- Level-bearing rows use the same dot language: items, powers, rituals,
  ceremonies, traits and disciplines show their level with dots.
- Costs follow the V5 experience table: attributes 5 × new level, skills 3 × new
  level, specialties 3, clan disciplines 5 × new level, other disciplines 7 ×
  new level, Caitiff disciplines 6 × new level, advantages 3 per point and Blood
  Potency 10 × new level.
- Rituals and ceremonies cost **level × 3 XP**. A ritual of level N requires
  Blood Sorcery N; a ceremony of level N requires Oblivion N.
- Advantages and flaws are grouped by level. Each level group occupies one row
  and lists its features with static dots, without a level selector. Advantages
  are bought directly when they exist in the catalog. **Flaws are added without
  spending XP.** Backgrounds are not sold in Advantages.
- Weapons are grouped by their compendium folders (melee weapons, firearms,
  artillery, explosives and so on).
- Weapons, armor and gear are acquired with **Resources**, not XP: the actor's
  Resources level must be at least the item's level. Resources is shown in the
  header and is **not reduced automatically**.
- Boons, backgrounds and Humanity are not sold.
- Discipline powers are the purchase buttons. Only powers allowed by the next
  discipline level are enabled; buying one raises the discipline by one level
  and costs the next dot. At maximum level, extra powers cost the last dot
  price.
- Refunds follow the purchase type:
  - advantages and flaws use point deltas, so older point purchases can be
    refunded;
  - attributes, skills, Blood Potency and disciplines use last-in, first-out:
    undo the later purchases first;
  - the GM can cascade an older cumulative purchase, refunding it and every
    later purchase of the same trait, with a confirmation;
  - independent items can be refunded freely.
- Transactions show the purchase date and, when refunded, the refund date.
- Purchases paid with **Resources** require a GM online. The request goes to
  the GM-only **Pending** menu, where the GM can approve or reject it. Approval
  applies the purchase and records the requesting player in the transaction.
  XP purchases are applied immediately. GM purchases are also immediate.
- The GM can clear the history, removing only refunded entries or everything.
- Manual negative XP entries from the sheet XP record also appear in the
  transaction history and can be reverted, removing them from the sheet.
- In **Settings → Locks**, the GM can lock player sheet editing.
  Players may still edit concept, chronicle, ambition, desire, tenets,
  touchstones/convictions, equipment notes, age, apparent age, birth/death dates,
  biography, appearance, public notes and private notes; item drag and item
  editing are blocked. The GM can always edit everything.
- A separate setting allows players to edit **Health**, **Hunger**,
  **Willpower** and **Humanity** while the sheet lock is enabled. It is
  available only while the full sheet lock is active. System rolls and store
  purchases still update the actor; manual edits do not.
- GM-only controls carry a standard **GM** crown badge. The GM-only
  **Inconsistencies** page audits the store catalog only when the GM presses
  **Verify**, then highlights inconsistent items in the normal lists, with an
  **Open item** action for each issue.
- Store settings live in **Settings → Store**: enable or disable the store,
  set the undo window, choose the item compendium and open the store. The store
  is disabled by default while it is in Alpha.
- New Resource purchase requests open a module-styled notification with
  **Approve** and **Reject** actions, without requiring the store to be open.
- If the store is disabled, the Store button is hidden. The GM can still open
  the store from the settings window.
- The settings footer has separate reset buttons for player defaults and GM
  defaults. Reset player defaults affects only the current client. Reset GM
  defaults affects the world and keeps pending purchase requests.
- When a sheet value changes outside the store, a zero-cost **External change**
  entry is recorded immediately. If the value returns to the expected history,
  that entry is removed. External entries have a **Revert** action, and refunds
  keep any external change that remains.
- Other splats are documented in
  [`docs/store-other-splats.md`](docs/store-other-splats.md). Store internals,
  filters, notifications and the external-change ledger are documented in
  [`docs/store-maintenance.md`](docs/store-maintenance.md).

### Options

- Show or hide the combat bar.
- Hide the macro hotbar, so the HUD uses that area instead.
- Choose the menu scale, default, medium or large, to resize the HUD drawers
  without changing the bar, the portrait or the hunger area.
- Enable a **minimalist action bar** to show only the menu icons, with the name
  on hover.
- Drag the bar to move it. The position is saved per player and **Reset
  position** returns it above the hotbar.
- Preferences are stored per player. The GM can enable or disable the combat
  HUD for everyone and allow players to turn it off locally.

### Search and localization

- Search palette (`Alt+F`). It lists quick actions, attributes, skills,
  disciplines, gifts, edges and features.
- Keyboard navigation with `ArrowUp`, `ArrowDown`, `Enter` and `Escape`.
- English, Portuguese (Brazil) and Spanish. The module follows Foundry's
  configured language, with English as fallback.

## Requirements

- Foundry VTT **v13 or newer**.
- The **wod5e** system.
- Best experience with **vampire** characters. Other creature types have partial
  support.

## Installation

1. In Foundry Setup, open **Add-on Modules → Install Module**.
2. Paste the manifest URL:

   ```text
   https://github.com/estevamdev/wod5e-hud/releases/latest/download/module.json
   ```

3. Install and enable **WOD5E HUD** in the world.

To install manually, copy the module folder to your Foundry `Data/modules`
directory and enable it in the world.

## Usage

| Shortcut | Action                   |
| -------- | ------------------------ |
| `Alt+C`  | Toggle the combat HUD    |
| `Alt+F`  | Open the search palette  |
| `Alt+S`  | Open the settings window |

- Double-click the portrait to open the actor sheet.
- Double-click the hunger area to roll a Blood Check, the same action as the
  menu button.
- Drag the bar background to move it. **Reset position** in the settings window
  returns it above the hotbar.
- Click the Store button to open the store (vampires only). In the minimalist
  action bar it collapses to an XP icon, keeping the current value in its
  tooltip.
- Click the gear to configure the HUD.
- Hover the menu buttons and their entries to read the full label.

## Notes and limitations

- The hunger indicator is shown only for vampires.
- The XP store is available for vampires. Other splats are documented in
  `docs/store-other-splats.md`.
- Creature types other than vampires are still being expanded.
- This module works only with the **wod5e** system. It is not compatible with
  other game systems.

## Development

- Node.js 20 or newer is required to build the CSS.
- Run `npm ci` and `npm run build` inside `build/`. The compiled stylesheet is
  committed and loaded by Foundry.
- Work happens on `dev`. The `main` branch holds the production module files.
- Releases are tags `vX.Y.Z` matching `module.json`. The release description
  comes from `RELEASE_NOTES.md`.
- Use the **DEBUG MENU** (`/hud-debug`, `Alt+Shift+D` or
  `game.wod5eHud.openDebugMenu()`) for in-game checks. See
  `docs/debug-menu.md` to add new tests.
