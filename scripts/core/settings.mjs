import { MODULE_ID } from './constants.mjs'

const ObjectField = foundry?.data?.fields?.ObjectField

const defaultFreePosition = () => ({ x: null, y: null })

export const CLIENT_DEFAULTS = {
  combatHud: true,
  hideHotbar: false,
  minimalActions: false,
  uiScale: 'default',
  freePosition: defaultFreePosition,
  skillsFilter: 'trained'
}

export const WORLD_DEFAULTS = {
  disablePlayerCombatForAll: false,
  allowPlayerCombatToggle: true,
  storeEnabled: false,
  undoWindowValue: 24,
  undoWindowUnit: 'hours',
  storeCompendium: '',
  lockPlayerSheet: false,
  lockPlayerResources: false,
  allowPlayerResources: false
}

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
    default: CLIENT_DEFAULTS.combatHud
  })

  game.settings.register(MODULE_ID, 'hideHotbar', {
    name: 'WOD5E_HUD.Settings.HideHotbar',
    hint: 'WOD5E_HUD.Settings.HideHotbarHint',
    scope: 'client',
    config: false,
    type: Boolean,
    default: CLIENT_DEFAULTS.hideHotbar
  })

  game.settings.register(MODULE_ID, 'disablePlayerCombatForAll', {
    name: 'WOD5E_HUD.Settings.CombatForAll',
    hint: 'WOD5E_HUD.Settings.CombatForAllHint',
    scope: 'world',
    config: false,
    type: Boolean,
    default: WORLD_DEFAULTS.disablePlayerCombatForAll
  })

  game.settings.register(MODULE_ID, 'allowPlayerCombatToggle', {
    name: 'WOD5E_HUD.Settings.AllowCombatToggle',
    hint: 'WOD5E_HUD.Settings.AllowCombatToggleHint',
    scope: 'world',
    config: false,
    type: Boolean,
    default: WORLD_DEFAULTS.allowPlayerCombatToggle
  })

  game.settings.register(MODULE_ID, 'minimalActions', {
    name: 'WOD5E_HUD.Settings.MinimalActions',
    hint: 'WOD5E_HUD.Settings.MinimalActionsHint',
    scope: 'client',
    config: false,
    type: Boolean,
    default: CLIENT_DEFAULTS.minimalActions
  })

  game.settings.register(MODULE_ID, 'storeEnabled', {
    name: 'WOD5E_HUD.Store.Title',
    scope: 'world',
    config: false,
    type: Boolean,
    default: WORLD_DEFAULTS.storeEnabled
  })

  game.settings.register(MODULE_ID, 'undoWindowValue', {
    name: 'WOD5E_HUD.Store.UndoWindow',
    scope: 'world',
    config: false,
    type: Number,
    default: WORLD_DEFAULTS.undoWindowValue
  })

  game.settings.register(MODULE_ID, 'undoWindowUnit', {
    name: 'WOD5E_HUD.Store.UndoWindow',
    scope: 'world',
    config: false,
    type: String,
    default: WORLD_DEFAULTS.undoWindowUnit
  })

  game.settings.register(MODULE_ID, 'storeCompendium', {
    name: 'WOD5E_HUD.Store.Compendium',
    scope: 'world',
    config: false,
    type: String,
    default: WORLD_DEFAULTS.storeCompendium
  })

  game.settings.register(MODULE_ID, 'lockPlayerSheet', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: WORLD_DEFAULTS.lockPlayerSheet
  })

  // Legacy setting. Kept registered so the inverse allow setting can be
  // migrated once from existing worlds.
  game.settings.register(MODULE_ID, 'lockPlayerResources', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: WORLD_DEFAULTS.lockPlayerResources
  })

  game.settings.register(MODULE_ID, 'allowPlayerResources', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: WORLD_DEFAULTS.allowPlayerResources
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
    default: CLIENT_DEFAULTS.uiScale
  })

  game.settings.register(MODULE_ID, 'freePosition', {
    scope: 'client',
    config: false,
    type: freePositionType(),
    default: defaultFreePosition()
  })

  game.settings.register(MODULE_ID, 'skillsFilter', {
    scope: 'client',
    config: false,
    type: String,
    default: CLIENT_DEFAULTS.skillsFilter
  })
}

export async function resetModuleSettings(scope = 'client') {
  if (scope === 'world' && !game.user?.isGM) return false
  const defaults = scope === 'world' ? WORLD_DEFAULTS : CLIENT_DEFAULTS
  for (const [key, value] of Object.entries(defaults)) {
    const next = typeof value === 'function' ? value() : value
    const current = game.settings.get(MODULE_ID, key)
    const same =
      next && typeof next === 'object'
        ? JSON.stringify(current) === JSON.stringify(next)
        : current === next
    if (!same) await game.settings.set(MODULE_ID, key, next)
  }
  if (scope === 'world') {
    await game.settings.set(MODULE_ID, 'resourceLockMigrated', true)
  }
  return true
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
