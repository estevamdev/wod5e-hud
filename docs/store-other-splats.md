# XP Store — other actor types

The store currently supports **vampire** characters only. This document records
what must change when werewolves, hunters and other splats are enabled.

## 1. Splat detection

The catalog reads the top-level folder of each catalog item, whether it comes
from the world Items tab (the default source) or from a compendium selected by
the GM:

- `1.0 - Vampiro` → `vampire`
- `3.0 - Lobisomem` → `werewolf`
- `2.0 - Caçador` → `hunter`
- generic folders → `generic`

`scripts/store/catalog.mjs` also maps item types as a fallback:

- `gift`, `talisman`, `tribe`, `auspice` → werewolf
- `perk`, `edgepool`, `creed`, `drive` → hunter
- `power`, `clan`, `predatorType`, `resonance`, `boon` → vampire

## 2. Store access

`canUseStore(actor)` in `scripts/store/rules.mjs` currently requires
`actor.type === 'vampire'`. Extend it with a per-type allow list, for example:

```js
const STORE_ACTORS = new Set(['vampire', 'werewolf', 'hunter', 'mortal'])
```

The Store button visibility in `buildStore` (`scripts/core/actor-adapter.mjs`)
must use the same rule.

## 3. Navigation

The left menu and its sub-tabs are declared in `NAVIGATION`
(`scripts/ui/store-app.mjs`). The current structure is:

| Left menu       | Sub-tabs                                |
| --------------- | --------------------------------------- |
| Basic           | none                                    |
| Disciplines     | Disciplines / Rituals / Ceremonies      |
| Advantages      | none — levels shown as rows             |
| Flaws           | none — levels shown as rows             |
| Items           | none — filter by Weapons / Armor / Gear |
| Transactions    | none                                    |
| Pending         | none — GM approval queue                |
| Inconsistencies | none — GM audit list                    |

For other splats, change the **Disciplines** sub-tabs:

| Actor    | Discipline tabs                            |
| -------- | ------------------------------------------ |
| vampire  | Disciplines / Rituals / Thin-Blood Alchemy |
| werewolf | Gifts (Dons) / Rites                       |
| hunter   | Edges (Trunfos) / Perks                    |
| mortal   | hidden                                     |

Blood Potency lives in **Basic**; Humanity is not sold. The **Others** menu was
removed.

## 4. XP costs

Vampire discipline powers are bought individually; the purchase raises the
discipline by one level and uses the next dot cost. At maximum level, extra
powers use the last dot price. Rituals require Blood Sorcery at the ritual
level; ceremonies require Oblivion at the ceremony level; both cost
level × 3 XP. Apply the same rule to other splats if their power lists work the same
way.

The vampire costs live in `scripts/store/rules.mjs` (`COSTS`). Add the tables
from the Werewolf and Hunter books before enabling purchases for those splats:

- Werewolf: gifts, rites, renown and traits.
- Hunter: edges, perks and traits.

Do not reuse the vampire discipline table for other splats.

## 5. Purchases

`scripts/store/transactions.mjs` handles `attribute`, `skill`, `specialty`,
`discipline`, `advantage`, `flaw`, `ritual`, `ceremony`, `weapon`, `armor`,
`gear` and `bloodPotency`. Weapons, armor and gear use the actor's Resources
level instead of XP; do not deduct Resources automatically. Legacy `boon` and
`humanity` transactions remain readable for history. New item types need:

1. a catalog option builder;
2. a purchase branch that creates the item;
3. a refund branch that removes it;
4. a transaction type label in the language files.

## 6. Transactions

The actor flag ledger is splat agnostic:

```js
actor.flags['wod5e-hud'].transactions
```

No changes are needed for new splats. The undo window is global and applies to
all transactions.

## 7. Clan data

`clanDisciplineKeys` and the clan fallback table are vampire-only. Werewolves
should use tribe/auspice data and hunters their creed. Keep this isolated so it
does not affect the vampire path.

## 8. Checklist

- [ ] Extend `canUseStore` and the Store button rule.
- [ ] Add the new power sub-tabs and item types.
- [ ] Add the official XP cost table for the splat.
- [ ] Add purchase and refund branches for the new item types.
- [ ] Add the localized tab, type and item labels in en, pt-BR and es.
- [ ] Test the store with a fresh actor of the new type.

## 9. Maintenance notes

When adding store copy or purchase messages, avoid semicolons in user-facing
text. Use commas so labels read naturally in every language and render cleanly
inside templates.

Catalog sources are cached in `scripts/store/catalog.mjs`. World items and the
selected compendium each have one cache entry. `scripts/module.mjs` clears the
world entry when a world Item or Item folder changes, and the settings app
clears the full cache when the source compendium changes. The store **Refresh**
button also clears all entries. Reuse `invalidateCatalogCache('world')` for
world-only changes and `invalidateCatalogCache()` when the source can change,
instead of rebuilding the catalog or reading a compendium on every render.
