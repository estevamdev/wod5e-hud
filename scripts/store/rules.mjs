import { getSetting, localize } from '../core/utils.mjs'
import { STORE_UPDATE } from '../core/constants.mjs'

export const COSTS = {
  attribute: 5,
  skill: 3,
  specialty: 3,
  clanDiscipline: 5,
  otherDiscipline: 7,
  caitiffDiscipline: 6,
  ritual: 3, // per level
  ceremony: 3, // per level
  advantage: 3,
  bloodPotency: 10
}

export const MAX_TRAIT = 5

const WINDOW_UNITS = {
  minutes: 60 * 1000,
  hours: 60 * 60 * 1000,
  days: 24 * 60 * 60 * 1000
}

// Fallback used when the clan item has no readable discipline list.
const CLAN_DISCIPLINES = {
  banuhaqim: ['sorcery', 'celerity', 'obfuscate'],
  assamite: ['sorcery', 'celerity', 'obfuscate'],
  brujah: ['celerity', 'potence', 'presence'],
  gangrel: ['animalism', 'fortitude', 'protean'],
  hecata: ['auspex', 'fortitude', 'oblivion'],
  giovanni: ['auspex', 'fortitude', 'oblivion'],
  lasombra: ['dominate', 'oblivion', 'potence'],
  malkavian: ['auspex', 'dominate', 'obfuscate'],
  ministry: ['obfuscate', 'presence', 'protean'],
  setite: ['obfuscate', 'presence', 'protean'],
  nosferatu: ['animalism', 'obfuscate', 'potence'],
  ravnos: ['animalism', 'obfuscate', 'presence'],
  salubri: ['auspex', 'dominate', 'fortitude'],
  toreador: ['auspex', 'celerity', 'presence'],
  tremere: ['auspex', 'sorcery', 'dominate'],
  tzimisce: ['animalism', 'dominate', 'protean'],
  ventrue: ['dominate', 'fortitude', 'presence']
}

function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

function actorClanItem(actor) {
  return actor?.items?.find?.((item) => item.type === 'clan') ?? null
}

export function actorIsThinBlood(actor) {
  const name = normalize(actorClanItem(actor)?.name)
  return (
    name.includes('sanguefraco') || name.includes('sangueralo') || name.includes('thinblood')
  )
}

function actorIsCaitiff(actor) {
  const name = normalize(actorClanItem(actor)?.name)
  return name.includes('caitiff') || name.includes('caitife') || actorIsThinBlood(actor)
}

export function actorResources(actor) {
  let level = 0
  for (const item of actor?.items ?? []) {
    if (item.type !== 'feature' || item.system?.featuretype !== 'background') continue
    const name = normalize(item.name)
    if (!name.includes('recurso') && !name.includes('resource')) continue
    level = Math.max(level, Number(item.system?.points) || 0)
  }
  return level
}

export function remainingXP(actor) {
  const derived = actor?.system?.derivedXP
  const legacy = actor?.system?.exp
  return Number(derived?.remainingXP ?? legacy?.value ?? 0)
}

export function canUseStore(actor) {
  return Boolean(actor && actor.type === 'vampire' && getSetting('storeEnabled', true))
}

export function canEditActor(actor) {
  return Boolean(actor?.isOwner || game.user?.isGM)
}

export function advantageCost(points = 1) {
  return COSTS.advantage * points
}

export function bloodPotencyCost(from, to) {
  const start = Math.max(0, Number(from) || 0)
  const end = Math.max(start, Number(to) || 0)
  let total = 0
  for (let level = start + 1; level <= end; level += 1) {
    total += level * COSTS.bloodPotency
  }
  return total
}

export function bloodPotencyMax(actor) {
  const raw =
    actor?.system?.headers?.generation ??
    actor?.system?.blood?.generation ??
    actor?.system?.generation ??
    ''
  const match = String(raw).match(/\d+/)
  const generation = match ? Number(match[0]) : 0

  if (!generation) return 5

  // Corrected table from the V5 Companion / Players Guide (p. 248).
  if (generation >= 14) return 0
  if (generation >= 12) return 3
  if (generation >= 10) return 4
  if (generation === 9) return 5
  if (generation === 8) return 6
  if (generation === 7) return 7
  if (generation === 6) return 8
  if (generation === 5) return 9
  return 10
}

function undoWindowMs() {
  const value = Math.max(0, Number(getSetting('undoWindowValue', 24)) || 0)
  const unit = getSetting('undoWindowUnit', 'hours')
  const multiplier = WINDOW_UNITS[unit] ?? WINDOW_UNITS.hours
  return value * multiplier
}

function isWithinUndoWindow(transaction) {
  if (!transaction?.timestamp) return false
  return Date.now() - Number(transaction.timestamp) <= undoWindowMs()
}

export function getTransactions(actor) {
  const list = actor?.flags?.['wod5e-hud']?.transactions
  return Array.isArray(list) ? list : []
}

function historyTransactions(actor, type, key) {
  return getTransactions(actor).filter(
    (transaction) =>
      !transaction.external &&
      transaction.type === type &&
      String(transaction.key) === String(key)
  )
}

function activeTransactions(actor, type, key) {
  return historyTransactions(actor, type, key).filter((transaction) => !transaction.refunded)
}

const LIFO_TYPES = new Set(['attribute', 'skill', 'discipline', 'bloodPotency', 'humanity'])

const FEATURE_DELTA_TYPES = new Set(['advantage', 'flaw'])

const INDEPENDENT_TYPES = new Set([
  'ritual',
  'ceremony',
  'formula',
  'specialty',
  'weapon',
  'armor',
  'gear',
  'power'
])

function traitPath(transaction) {
  const key = transaction?.key
  switch (transaction?.type) {
    case 'attribute':
      return `system.attributes.${key}.value`
    case 'skill':
      return `system.skills.${key}.value`
    case 'discipline':
      return `system.disciplines.${key}.value`
    case 'bloodPotency':
      return 'system.blood.potency'
    case 'humanity':
      return 'system.humanity.value'
    default:
      return null
  }
}

function traitValue(actor, transaction) {
  const path = traitPath(transaction)
  if (!path) return 0
  return (
    String(path)
      .split('.')
      .reduce((value, key) => value?.[key], actor) ?? 0
  )
}

export function transactionDelta(transaction) {
  const explicit = Number(transaction?.delta)
  if (Number.isFinite(explicit) && explicit !== 0) return explicit
  const diff = (Number(transaction?.to) || 0) - (Number(transaction?.from) || 0)
  return diff || 1
}

function featureDelta(transaction) {
  const explicit = Number(transaction?.delta)
  if (Number.isFinite(explicit) && explicit !== 0) return explicit
  return (Number(transaction?.toPoints) || 0) - (Number(transaction?.fromPoints) || 0) || 1
}

function traitLedger(actor, transaction) {
  const history = historyTransactions(actor, transaction.type, transaction.key)
  const list = history.filter((entry) => !entry.refunded)
  const first = history[0]
  const base = Number(first?.from) || 0
  const purchases = list.reduce((sum, entry) => sum + transactionDelta(entry), 0)
  const externalEntry =
    getTransactions(actor)
      .filter(
        (entry) =>
          !entry.refunded &&
          entry.external &&
          entry.type === transaction.type &&
          String(entry.key) === String(transaction.key)
      )
      .at(-1) ?? null
  const current = Number(traitValue(actor, transaction)) || 0
  const expected = base + purchases

  return {
    current,
    expected,
    externalDelta: current - expected,
    externalEntry,
    latest: list.at(-1) ?? null
  }
}

function featureLedger(actor, transaction) {
  const history = historyTransactions(actor, transaction.type, transaction.key)
  const list = history.filter((entry) => !entry.refunded)
  const first = history[0]
  const base = Number(first?.fromPoints) || 0
  const purchases = list.reduce((sum, entry) => sum + featureDelta(entry), 0)
  const externalEntry =
    getTransactions(actor)
      .filter(
        (entry) =>
          !entry.refunded &&
          entry.external &&
          entry.type === transaction.type &&
          String(entry.key) === String(transaction.key)
      )
      .at(-1) ?? null
  const item = actor?.items?.get?.(transaction.itemId)
  const current = Math.max(0, Number(item?.system?.points) || 0)
  const expected = base + purchases

  return {
    current,
    expected,
    externalDelta: current - expected,
    externalEntry
  }
}

function externalChange(ledger) {
  if (!ledger) return null
  if (!ledger.externalDelta && !ledger.externalEntry) return null
  return {
    delta: ledger.externalDelta || Number(ledger.externalEntry?.delta) || 0,
    from: ledger.expected,
    to: ledger.current
  }
}

function externalHint(external) {
  if (!external) return ''
  return localize(
    'WOD5E_HUD.Store.ExternalChangeRefundHint',
    'The sheet changed outside the store. The refund keeps that change and records it as a zero-cost entry.'
  )
}

function externalKey(transaction) {
  return `${transaction.type}:${transaction.key}`
}

function externalTransactionId() {
  return globalThis.foundry?.utils?.randomID?.(16) ?? `${Date.now()}${Math.random()}`
}

function externalEntry({ ledger, transaction, previous }) {
  const isFeature = FEATURE_DELTA_TYPES.has(transaction.type)
  const deltaChanged = !previous || Number(previous.delta) !== ledger.externalDelta
  const now = Date.now()
  const timestamp = deltaChanged ? now : (previous?.timestamp ?? now)
  return {
    id: previous?.id ?? externalTransactionId(),
    type: transaction.type,
    key: transaction.key,
    label:
      previous?.label ??
      `${localize('WOD5E_HUD.Store.ExternalChange', 'External change')}: ${
        ledger.latest?.label ?? transaction.label
      }`,
    cost: 0,
    free: true,
    payment: 'external',
    external: true,
    delta: ledger.externalDelta,
    from: isFeature ? null : ledger.expected,
    to: isFeature ? null : ledger.current,
    fromPoints: isFeature ? ledger.expected : null,
    toPoints: isFeature ? ledger.current : null,
    itemId: transaction.itemId ?? null,
    userId: globalThis.game?.user?.id ?? null,
    userName: globalThis.game?.user?.name ?? '',
    timestamp,
    externalAt: deltaChanged ? now : (previous?.externalAt ?? timestamp),
    refunded: false
  }
}

function sameExternalEntry(previous, next) {
  if (!previous) return false
  return [
    'type',
    'key',
    'label',
    'delta',
    'from',
    'to',
    'fromPoints',
    'toPoints',
    'itemId'
  ].every((key) => previous[key] === next[key])
}

export async function reconcileExternalChanges(actor) {
  const all = getTransactions(actor)
  if (all.length === 0) return false

  const groups = new Map()
  for (const transaction of all) {
    if (!LIFO_TYPES.has(transaction.type) && !FEATURE_DELTA_TYPES.has(transaction.type)) {
      continue
    }
    const key = externalKey(transaction)
    if (!groups.has(key)) groups.set(key, transaction)
  }

  let transactions = [...all]
  let changed = false

  for (const [key, transaction] of groups) {
    const ledger = LIFO_TYPES.has(transaction.type)
      ? traitLedger(actor, transaction)
      : featureLedger(actor, transaction)
    if (!ledger) continue

    const existing = transactions.filter(
      (entry) => entry.external && !entry.refunded && externalKey(entry) === key
    )

    if (!ledger.externalDelta) {
      if (existing.length) {
        transactions = transactions.filter(
          (entry) => !(entry.external && externalKey(entry) === key)
        )
        changed = true
      }
      continue
    }

    const next = externalEntry({
      ledger,
      transaction,
      previous: existing.at(-1) ?? null
    })
    const unchanged = existing.length === 1 && sameExternalEntry(existing[0], next)
    if (unchanged) continue

    const output = []
    let inserted = false
    for (const entry of transactions) {
      if (entry.external && externalKey(entry) === key) {
        if (!inserted) {
          output.push(next)
          inserted = true
        }
        continue
      }
      output.push(entry)
    }
    if (!inserted) output.push(next)
    transactions = output
    changed = true
  }

  if (!changed) return false
  try {
    await actor.update(
      { 'flags.wod5e-hud.transactions': transactions },
      { [STORE_UPDATE]: true }
    )
  } catch (error) {
    console.warn('WOD5E HUD | failed to reconcile external changes', error)
    return false
  }
  return true
}

export function refundInfo(actor, transaction) {
  const denied = (reason, canCascade = false) => ({
    allowed: false,
    canCascade,
    reason
  })
  if (!transaction || transaction.refunded) {
    return denied(localize('WOD5E_HUD.Store.CannotUndo', 'This purchase cannot be undone.'))
  }
  if (transaction.external) {
    return denied(
      localize(
        'WOD5E_HUD.Store.ExternalChangeHint',
        'This entry records a change made outside the store.'
      )
    )
  }

  const isGM = Boolean(globalThis.game?.user?.isGM)
  if (!isGM) {
    if (!canEditActor(actor)) {
      return denied(localize('WOD5E_HUD.Store.NotOwner', 'Only the actor owner can buy.'))
    }
    if (transaction.userId !== globalThis.game?.user?.id) {
      return denied(localize('WOD5E_HUD.Store.CannotUndo', 'This purchase cannot be undone.'))
    }
    if (!isWithinUndoWindow(transaction)) {
      return denied(localize('WOD5E_HUD.Store.CannotUndo', 'This purchase cannot be undone.'))
    }
  }

  if (LIFO_TYPES.has(transaction.type)) {
    const ledger = traitLedger(actor, transaction)
    const latest = ledger.latest
    if (!latest) {
      return denied(localize('WOD5E_HUD.Store.CannotUndo', 'This purchase cannot be undone.'))
    }
    const external = externalChange(ledger)
    const hint = externalHint(external)
    if (latest.id !== transaction.id) {
      return {
        ...denied(
          localize(
            'WOD5E_HUD.Store.UndoLaterFirst',
            'Undo the later purchases of this trait first.'
          ),
          isGM
        ),
        external,
        externalHint: hint
      }
    }
    return { allowed: true, canCascade: false, reason: hint, external, externalHint: hint }
  }

  if (FEATURE_DELTA_TYPES.has(transaction.type)) {
    const item = actor?.items?.get?.(transaction.itemId)
    if (!item) {
      return denied(
        localize('WOD5E_HUD.Store.ItemMissing', 'The item is no longer on the actor.')
      )
    }
    const ledger = featureLedger(actor, transaction)
    const external = externalChange(ledger)
    const hint = externalHint(external)
    return { allowed: true, canCascade: false, reason: hint, external, externalHint: hint }
  }

  if (INDEPENDENT_TYPES.has(transaction.type)) {
    return { allowed: true, canCascade: false, reason: '' }
  }

  return denied(localize('WOD5E_HUD.Store.CannotUndo', 'This purchase cannot be undone.'))
}

export function revertInfo(actor, transaction) {
  const denied = (reason) => ({ allowed: false, reason })
  if (!transaction?.external || transaction.refunded || transaction.reverted) {
    return denied(
      localize('WOD5E_HUD.Store.CannotRevert', 'This external change cannot be reverted.')
    )
  }
  if (!canEditActor(actor)) {
    return denied(localize('WOD5E_HUD.Store.NotOwner', 'Only the actor owner can buy.'))
  }

  const isGM = Boolean(globalThis.game?.user?.isGM)
  if (!isGM && transaction.userId && transaction.userId !== globalThis.game?.user?.id) {
    return denied(
      localize(
        'WOD5E_HUD.Store.OnlyGMExternalRevert',
        'Only the GM can revert this external change.'
      )
    )
  }

  if (LIFO_TYPES.has(transaction.type)) {
    return traitPath(transaction)
      ? { allowed: true, reason: '' }
      : denied(
          localize('WOD5E_HUD.Store.CannotRevert', 'This external change cannot be reverted.')
        )
  }

  if (FEATURE_DELTA_TYPES.has(transaction.type)) {
    const item = actor?.items?.get?.(transaction.itemId)
    return item
      ? { allowed: true, reason: '' }
      : denied(localize('WOD5E_HUD.Store.ItemMissing', 'The item is no longer on the actor.'))
  }

  return denied(
    localize('WOD5E_HUD.Store.CannotRevert', 'This external change cannot be reverted.')
  )
}

export function manualExperienceRevertInfo(actor) {
  if (!canEditActor(actor)) {
    return {
      allowed: false,
      reason: localize('WOD5E_HUD.Store.NotOwner', 'Only the actor owner can buy.')
    }
  }
  if (!globalThis.game?.user?.isGM && getSetting('lockPlayerSheet', false)) {
    return {
      allowed: false,
      reason: localize(
        'WOD5E_HUD.Store.ManualRevertLocked',
        'Only the GM can revert manual entries while the sheet is locked.'
      )
    }
  }
  return { allowed: true, reason: '' }
}

export function dependentTransactions(actor, transaction) {
  if (!transaction || !LIFO_TYPES.has(transaction.type)) return []
  const list = getTransactions(actor)
  const index = list.findIndex((entry) => entry.id === transaction.id)
  if (index < 0) return []
  return list
    .slice(index)
    .filter(
      (entry) =>
        !entry.refunded &&
        !entry.external &&
        entry.type === transaction.type &&
        String(entry.key) === String(transaction.key)
    )
}

export function formatUndoWindow() {
  const value = Math.max(0, Number(getSetting('undoWindowValue', 24)) || 0)
  const unit = getSetting('undoWindowUnit', 'hours')
  const labels = {
    minutes: localize('WOD5E_HUD.Store.Minutes', 'minutes'),
    hours: localize('WOD5E_HUD.Store.Hours', 'hours'),
    days: localize('WOD5E_HUD.Store.Days', 'days')
  }
  return `${value} ${labels[unit] ?? labels.hours}`
}

function clanDisciplineKeys(actor) {
  const clan = actorClanItem(actor)
  if (!clan) return []

  const text = String(clan.system?.description ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')

  const match = text.match(/(?:Disciplinas?|Disciplines?)\s*:\s*([^.<]+)/i)
  if (match) {
    const definitions = globalThis.WOD5E?.Disciplines?.getList?.({}) ?? {}
    const byLabel = new Map()
    for (const [key, definition] of Object.entries(definitions)) {
      byLabel.set(normalize(definition.displayName ?? localize(definition.label, key)), key)
    }

    const names = match[1]
      .split(/,|;|\s+e\s+|\s+and\s+/i)
      .map((name) => name.trim())
      .filter(Boolean)

    const keys = names
      .map((name) => byLabel.get(normalize(name)))
      .filter(Boolean)
      .filter((key) => !['rituals', 'ceremonies', 'alchemy'].includes(key))

    if (keys.length > 0) {
      const fallback = CLAN_DISCIPLINES[normalize(clan.name)] ?? []
      return [...new Set([...keys, ...fallback])]
    }
  }

  const fallback = CLAN_DISCIPLINES[normalize(clan.name)]
  return fallback ? [...fallback] : []
}

export function storeClanInfo(actor) {
  const clan = actorClanItem(actor)
  const keys = clanDisciplineKeys(actor)
  const info = {
    clan: clan?.name ?? '',
    keys,
    caitiff: actorIsCaitiff(actor)
  }

  const cached = actor?.flags?.['wod5e-hud']?.clanDisciplines
  const same =
    cached &&
    cached.clan === info.clan &&
    cached.caitiff === info.caitiff &&
    Array.isArray(cached.keys) &&
    cached.keys.length === info.keys.length &&
    cached.keys.every((key, index) => key === info.keys[index])

  if (!same && canEditActor(actor)) {
    actor
      .update(
        { 'flags.wod5e-hud.clanDisciplines': info },
        { render: false, [STORE_UPDATE]: true }
      )
      .catch((error) => {
        console.warn('WOD5E HUD | failed to cache clan disciplines', error)
      })
  }

  return info
}

export function disciplineCost(actor, key) {
  if (actorIsCaitiff(actor)) return COSTS.caitiffDiscipline
  return clanDisciplineKeys(actor).includes(key) ? COSTS.clanDiscipline : COSTS.otherDiscipline
}
