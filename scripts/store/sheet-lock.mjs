import { getSetting, localize } from '../core/utils.mjs'
import { STORE_UPDATE } from '../core/constants.mjs'

const SHEET_FIELDS = new Set([
  'system.headers.concept',
  'system.headers.chronicle',
  'system.headers.ambition',
  'system.headers.desire',
  'system.headers.tenets',
  'system.headers.touchstones',
  'system.headers.sire',
  'system.headers.generation',
  'system.equipment',
  'system.bio.age.trueage',
  'system.bio.age.apparent',
  'system.bio.dateof.birth',
  'system.bio.dateof.death',
  'system.biography',
  'system.appearance',
  'system.notes',
  'system.privatenotes'
])

const RESOURCE_PATHS = [
  'system.health',
  'system.crinosHealth',
  'system.willpower',
  'system.hunger',
  'system.humanity'
]
const RESOURCE_KEYS = new Set(['health', 'crinosHealth', 'willpower', 'hunger', 'humanity'])

// These paths are updated by the system's own rolls. Keep them allowed so
// Hunger, Health and Willpower rolls continue to work while the sheet is locked.
const SYSTEM_RESOURCE_PATHS = [
  'system.health',
  'system.crinosHealth',
  'system.willpower',
  'system.hunger',
  'system.humanity',
  'system.rage',
  'system.balance',
  'system.desperation'
]

const SYSTEM_ROLL_STACKS = [
  'systems/wod5e/',
  'wod5e/system/',
  'increase-hunger.js',
  '_increaseHunger',
  'willpower-damage.js',
  '_damageWillpower',
  'apply-oblivion-stains.js',
  '_applyOblivionStains',
  'decrease-rage.js',
  '_decreaseRage',
  'rouse.js',
  '_onRouseCheck'
]

const SHEET_EDIT_STACKS = ['onSubmitActorForm', '_onDotCounterChange', '_onDotCounterEmpty']

const EDIT_ACTIONS = [
  'createItem',
  'deleteItem',
  'editItem',
  'sortItem',
  'editImage',
  'toggleLock',
  'dotCounterChange',
  'dotCounterEmpty',
  'squareCounterChange',
  'editSkill',
  'addExperience',
  'removeExperience',
  'editExperience',
  'toggleConditionSuppression',
  'addDiscipline',
  'removeDiscipline'
]

let lastWarning = 0

function warn(message) {
  const now = Date.now()
  if (now - lastWarning < 1500) return
  lastWarning = now
  globalThis.ui?.notifications?.warn?.(message)
}

function refreshOpenSheet(actor) {
  const sheet = actor?.sheet
  if (!sheet?.rendered) return
  sheet.render(true)
}

function isAllowedSheetField(path) {
  if (SHEET_FIELDS.has(path)) return true
  return path.startsWith('system.settings.') || path === 'system.bio.history'
}

function isResourcePath(path) {
  return RESOURCE_PATHS.some((entry) => path === entry || path.startsWith(`${entry}.`))
}

function isSystemResourcePath(path) {
  return SYSTEM_RESOURCE_PATHS.some((entry) => path === entry || path.startsWith(`${entry}.`))
}

function getPath(object, path) {
  return String(path)
    .split('.')
    .reduce((value, key) => value?.[key], object)
}

function hasResourceChange(actor, changes) {
  for (const [path, value] of flatten(changes)) {
    if (!isResourcePath(path)) continue
    if (String(getPath(actor, path)) !== String(value)) return true
  }
  return false
}

function isSystemRollUpdate(changes) {
  const stack = String(new Error().stack ?? '')
  const entries = [...flatten(changes).keys()].filter(
    (path) => path !== '_id' && path !== 'type'
  )
  if (entries.length === 0 || !entries.every((path) => isSystemResourcePath(path))) {
    return false
  }

  if (SYSTEM_ROLL_STACKS.some((entry) => stack.includes(entry))) return true

  // Fallback for environments where the system source path is not present in
  // the stack. Resource-only updates are treated as runtime changes, while
  // direct sheet form edits and dot-counter clicks stay blocked.
  return !SHEET_EDIT_STACKS.some((entry) => stack.includes(entry))
}

function flatten(value, prefix = '', output = new Map()) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, entry] of Object.entries(value)) {
      flatten(entry, prefix ? `${prefix}.${key}` : key, output)
    }
    return output
  }
  if (prefix) output.set(prefix, value)
  return output
}

function setPath(target, path, value) {
  const parts = path.split('.')
  let current = target
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index]
    if (!current[part] || typeof current[part] !== 'object') current[part] = {}
    current = current[part]
  }
  current[parts.at(-1)] = value
}

function filterActorChanges(changes, lockSheet, lockResources, allowSystemResources = false) {
  const entries = flatten(changes)
  const allowed = {}
  for (const [path, value] of entries) {
    if (allowSystemResources && isSystemResourcePath(path)) {
      setPath(allowed, path, value)
      continue
    }
    if (lockSheet) {
      if (!isAllowedSheetField(path)) {
        if (isResourcePath(path) && !lockResources) {
          setPath(allowed, path, value)
        }
        continue
      }
    } else if (lockResources && isResourcePath(path)) {
      continue
    }
    setPath(allowed, path, value)
  }

  for (const key of Object.keys(changes)) delete changes[key]
  Object.assign(changes, allowed)
  return Object.keys(allowed).length > 0
}

function applySheetLocks(app, html) {
  const actor = app?.actor ?? app?.document
  if (globalThis.game?.user?.isGM || actor?.documentName !== 'Actor') return
  const lockSheet = Boolean(getSetting('lockPlayerSheet', false))
  const lockResources = lockSheet && Boolean(getSetting('lockPlayerResources', false))
  if (!lockSheet && !lockResources) return

  const root = html instanceof HTMLElement ? html : (html?.[0] ?? app.element)
  if (!root) return

  root.classList.toggle('wod-sheet-locked', lockSheet)
  root.classList.toggle('wod-sheet-resources-locked', lockResources)

  const lockField = (element) => {
    element.classList.add('wod-sheet-field-locked')
    if ('disabled' in element) element.disabled = true
  }

  if (lockSheet) {
    for (const element of root.querySelectorAll('input, select, textarea')) {
      const name = element.getAttribute('name')
      if (!name || isAllowedSheetField(name)) continue
      if (isResourcePath(name) && !lockResources) continue
      lockField(element)
    }

    for (const element of root.querySelectorAll('prose-mirror[name]')) {
      const name = element.getAttribute('name')
      if (name && isAllowedSheetField(name)) continue
      element.setAttribute('disabled', '')
      element.classList.add('wod-sheet-field-locked')
      element.style.pointerEvents = 'none'
      for (const editable of element.querySelectorAll('[contenteditable]')) {
        editable.setAttribute('contenteditable', 'false')
      }
    }

    const actionSelectors = EDIT_ACTIONS.map((action) => `[data-action="${action}"]`)
    const itemActions = root.querySelectorAll(
      [
        ...actionSelectors,
        '.item-control.item-create',
        '.item-control.item-delete',
        '.item-control.item-edit',
        '.lock-btn'
      ].join(', ')
    )
    for (const element of itemActions) {
      element.classList.add('wod-sheet-field-locked')
      element.style.pointerEvents = 'none'
      if ('disabled' in element) element.disabled = true
    }

    for (const element of root.querySelectorAll('.item-list .item[draggable="true"]')) {
      element.setAttribute('draggable', 'false')
    }

    for (const editable of root.querySelectorAll('[contenteditable="true"]')) {
      const host = editable.closest('prose-mirror[name]')
      if (host && isAllowedSheetField(host.getAttribute('name') ?? '')) continue
      editable.setAttribute('contenteditable', 'false')
    }
  }

  if (lockResources) {
    for (const element of root.querySelectorAll('input, select, textarea')) {
      const name = element.getAttribute('name')
      if (name && isResourcePath(name)) lockField(element)
    }
    for (const element of root.querySelectorAll('[data-resource]')) {
      if (!RESOURCE_KEYS.has(String(element.dataset.resource ?? ''))) continue
      element.classList.add('wod-sheet-field-locked')
      element.style.pointerEvents = 'none'
      if ('disabled' in element) element.disabled = true
    }
    for (const element of root.querySelectorAll(
      '.resource-counter[data-name], .resource-value[data-name]'
    )) {
      if (!isResourcePath(element.dataset.name ?? '')) continue
      element.classList.add('wod-sheet-field-locked')
      element.style.pointerEvents = 'none'
    }
  }
}

function guardActorUpdate(actor, changes, options) {
  if (globalThis.game?.user?.isGM || options?.[STORE_UPDATE]) return
  const lockSheet = Boolean(getSetting('lockPlayerSheet', false))
  const lockResources = lockSheet && Boolean(getSetting('lockPlayerResources', false))
  if (!lockSheet && !lockResources) return

  const systemRoll = isSystemRollUpdate(changes)
  if (!systemRoll && lockResources && hasResourceChange(actor, changes)) {
    warn(
      localize(
        lockSheet ? 'WOD5E_HUD.Store.SheetLocked' : 'WOD5E_HUD.Store.ResourceLocked',
        lockSheet
          ? 'Sheet changes are locked by the GM.'
          : 'Health, Hunger and Willpower are locked by the GM.'
      )
    )
    setTimeout(() => refreshOpenSheet(actor), 0)
    return false
  }

  const allowed = filterActorChanges(changes, lockSheet, lockResources, systemRoll)
  if (allowed) return

  warn(
    localize(
      lockSheet ? 'WOD5E_HUD.Store.SheetLocked' : 'WOD5E_HUD.Store.ResourceLocked',
      lockSheet
        ? 'Sheet changes are locked by the GM.'
        : 'Health, Hunger and Willpower are locked by the GM.'
    )
  )
  setTimeout(() => refreshOpenSheet(actor), 0)
  return false
}

export function registerSheetLocks() {
  Hooks.on('preUpdateActor', (actor, changes, options) =>
    guardActorUpdate(actor, changes, options)
  )
  Hooks.on('preUpdateActorDelta', (delta, changes, options) => {
    const actor = delta?.parent?.actor ?? delta?.parent?.baseActor ?? delta?.parent ?? null
    return guardActorUpdate(actor, changes, options)
  })

  const blockItem = (item, options) => {
    if (globalThis.game?.user?.isGM || options?.[STORE_UPDATE]) return
    if (!getSetting('lockPlayerSheet', false)) return
    if (item?.parent?.documentName !== 'Actor') return
    if (item?.type === 'predatorType') return
    warn(
      localize(
        'WOD5E_HUD.Store.SheetItemsLocked',
        'Players cannot add, edit or remove sheet items.'
      )
    )
    return false
  }

  Hooks.on('preCreateItem', (item, data, options) => blockItem(item, options))
  Hooks.on('preUpdateItem', (item, changes, options) => blockItem(item, options))
  Hooks.on('preDeleteItem', (item, options) => blockItem(item, options))

  Hooks.on('renderActorSheet', applySheetLocks)
  Hooks.on('renderActorSheetV2', applySheetLocks)
  Hooks.on('renderApplication', applySheetLocks)
  Hooks.on('renderApplicationV2', applySheetLocks)
}
