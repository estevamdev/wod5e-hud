import { getSetting, localize } from '../core/utils.mjs'

const SHEET_FIELDS = new Set([
  'system.headers.concept',
  'system.headers.chronicle',
  'system.headers.ambition',
  'system.headers.desire',
  'system.headers.tenets',
  'system.headers.touchstones',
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
  'system.hunger'
]
const RESOURCE_KEYS = new Set(['health', 'crinosHealth', 'willpower', 'hunger'])

let lastWarning = 0

function warn(message) {
  const now = Date.now()
  if (now - lastWarning < 1500) return
  lastWarning = now
  globalThis.ui?.notifications?.warn?.(message)
}

function isAllowedSheetField(path) {
  return SHEET_FIELDS.has(path)
}

function isResourcePath(path) {
  return RESOURCE_PATHS.some((entry) => path === entry || path.startsWith(`${entry}.`))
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

function filterActorChanges(changes, lockSheet, lockResources) {
  const entries = flatten(changes)
  const allowed = {}
  for (const [path, value] of entries) {
    if (lockSheet) {
      if (!isAllowedSheetField(path)) continue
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
  if (globalThis.game?.user?.isGM) return
  const lockSheet = Boolean(getSetting('lockPlayerSheet', false))
  const lockResources = Boolean(getSetting('lockPlayerResources', false))
  if (!lockSheet && !lockResources) return

  const root = html instanceof HTMLElement ? html : html?.[0]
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
      if (name && !isAllowedSheetField(name)) lockField(element)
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

    const itemActions = root.querySelectorAll(
      '[data-action="createItem"], [data-action="deleteItem"], [data-action="editItem"], [data-action="sortItem"], [data-action="editImage"], [data-action="toggleLimited"], [data-action="toggleLock"], .item-control.item-create, .item-control.item-delete, .item-control.item-edit, .lock-btn'
    )
    for (const element of itemActions) {
      element.classList.add('wod-sheet-field-locked')
      element.style.pointerEvents = 'none'
      if ('disabled' in element) element.disabled = true
    }

    for (const element of root.querySelectorAll('.item-list .item[draggable="true"]')) {
      element.setAttribute('draggable', 'false')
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

export function registerSheetLocks() {
  Hooks.on('preUpdateActor', (actor, changes, options, userId) => {
    if (globalThis.game?.user?.isGM || options?.wod5eHudStore) return
    const lockSheet = Boolean(getSetting('lockPlayerSheet', false))
    const lockResources = Boolean(getSetting('lockPlayerResources', false))
    if (!lockSheet && !lockResources) return

    const allowed = filterActorChanges(changes, lockSheet, lockResources)
    if (allowed) return

    warn(
      localize(
        lockSheet ? 'WOD5E_HUD.Store.SheetLocked' : 'WOD5E_HUD.Store.ResourceLocked',
        lockSheet
          ? 'Sheet changes are locked by the GM.'
          : 'Health, Hunger and Willpower are locked by the GM.'
      )
    )
    return false
  })

  const blockItem = (item, options) => {
    if (globalThis.game?.user?.isGM || options?.wod5eHudStore) return
    if (!getSetting('lockPlayerSheet', false)) return
    if (item?.parent?.documentName !== 'Actor') return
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
}
