import { MODULE_ID } from './constants.mjs'

const ObjectField = foundry?.data?.fields?.ObjectField

function freePositionType() {
  if (ObjectField) return new ObjectField({ initial: { x: null, y: null } })
  return Object
}

export function registerSettings() {
  game.settings.register(MODULE_ID, 'combatHud', {
    name: 'WOD5E_HUD.Settings.CombatHud',
    hint: 'WOD5E_HUD.Settings.CombatHudHint',
    scope: 'client',
    config: false,
    type: Boolean,
    default: true
  })

  game.settings.register(MODULE_ID, 'hideHotbar', {
    name: 'WOD5E_HUD.Settings.HideHotbar',
    hint: 'WOD5E_HUD.Settings.HideHotbarHint',
    scope: 'client',
    config: false,
    type: Boolean,
    default: false
  })

  game.settings.register(MODULE_ID, 'disablePlayerCombatForAll', {
    name: 'WOD5E_HUD.Settings.CombatForAll',
    hint: 'WOD5E_HUD.Settings.CombatForAllHint',
    scope: 'world',
    config: false,
    type: Boolean,
    default: false
  })

  game.settings.register(MODULE_ID, 'allowPlayerCombatToggle', {
    name: 'WOD5E_HUD.Settings.AllowCombatToggle',
    hint: 'WOD5E_HUD.Settings.AllowCombatToggleHint',
    scope: 'world',
    config: false,
    type: Boolean,
    default: true
  })

  game.settings.register(MODULE_ID, 'minimalActions', {
    name: 'WOD5E_HUD.Settings.MinimalActions',
    hint: 'WOD5E_HUD.Settings.MinimalActionsHint',
    scope: 'client',
    config: false,
    type: Boolean,
    default: false
  })

  game.settings.register(MODULE_ID, 'storeEnabled', {
    name: 'WOD5E_HUD.Store.Title',
    scope: 'world',
    config: false,
    type: Boolean,
    default: true
  })

  game.settings.register(MODULE_ID, 'undoWindowValue', {
    name: 'WOD5E_HUD.Store.UndoWindow',
    scope: 'world',
    config: false,
    type: Number,
    default: 24
  })

  game.settings.register(MODULE_ID, 'undoWindowUnit', {
    name: 'WOD5E_HUD.Store.UndoWindow',
    scope: 'world',
    config: false,
    type: String,
    default: 'hours'
  })

  game.settings.register(MODULE_ID, 'storeCompendium', {
    name: 'WOD5E_HUD.Store.Compendium',
    scope: 'world',
    config: false,
    type: String,
    default: ''
  })

  game.settings.register(MODULE_ID, 'lockPlayerSheet', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false
  })

  // Legacy setting. Kept registered so the inverse allow setting can be
  // migrated once from existing worlds.
  game.settings.register(MODULE_ID, 'lockPlayerResources', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false
  })

  game.settings.register(MODULE_ID, 'allowPlayerResources', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false
  })

  game.settings.register(MODULE_ID, 'resourceLockMigrated', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false
  })

  game.settings.register(MODULE_ID, 'storeRequests', {
    scope: 'world',
    config: false,
    type: Object,
    default: { requests: [] }
  })

  game.settings.register(MODULE_ID, 'uiScale', {
    scope: 'client',
    config: false,
    type: String,
    default: 'default'
  })

  game.settings.register(MODULE_ID, 'freePosition', {
    scope: 'client',
    config: false,
    type: freePositionType(),
    default: { x: null, y: null }
  })

  game.settings.register(MODULE_ID, 'skillsFilter', {
    scope: 'client',
    config: false,
    type: String,
    default: 'trained'
  })
}

export async function migrateResourceLockSetting() {
  try {
    if (game.settings.get(MODULE_ID, 'resourceLockMigrated')) return
    const legacyLocked = Boolean(game.settings.get(MODULE_ID, 'lockPlayerResources'))
    await game.settings.set(MODULE_ID, 'allowPlayerResources', !legacyLocked)
    await game.settings.set(MODULE_ID, 'resourceLockMigrated', true)
  } catch (error) {
    console.warn('WOD5E HUD | failed to migrate resource lock setting', error)
  }
}
