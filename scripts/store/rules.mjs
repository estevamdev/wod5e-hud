import { getSetting, localize } from '../core/utils.mjs'

export const COSTS = {
  attribute: 5,
  skill: 3,
  specialty: 3,
  clanDiscipline: 5,
  otherDiscipline: 7,
  caitiffDiscipline: 6,
  ritual: 3,
  formula: 3,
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

export function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

export function actorClanItem(actor) {
  return actor?.items?.find?.((item) => item.type === 'clan') ?? null
}

export function actorIsThinBlood(actor) {
  const name = normalize(actorClanItem(actor)?.name)
  return (
    name.includes('sanguefraco') || name.includes('sangueralo') || name.includes('thinblood')
  )
}

export function actorIsCaitiff(actor) {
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

export function undoWindowMs() {
  const value = Math.max(0, Number(getSetting('undoWindowValue', 24)) || 0)
  const unit = getSetting('undoWindowUnit', 'hours')
  const multiplier = WINDOW_UNITS[unit] ?? WINDOW_UNITS.hours
  return value * multiplier
}

export function isWithinUndoWindow(transaction) {
  if (!transaction?.timestamp) return false
  return Date.now() - Number(transaction.timestamp) <= undoWindowMs()
}

export function getTransactions(actor) {
  const list = actor?.flags?.['wod5e-hud']?.transactions
  return Array.isArray(list) ? list : []
}

export function latestActiveTransaction(actor, type, key) {
  return (
    getTransactions(actor)
      .filter(
        (transaction) =>
          !transaction.refunded &&
          transaction.type === type &&
          String(transaction.key) === String(key)
      )
      .at(-1) ?? null
  )
}

export function canUndoTransaction(actor, transaction) {
  if (!transaction || transaction.refunded) return false
  if (game.user?.isGM) return true
  if (!canEditActor(actor)) return false
  if (transaction.userId !== game.user?.id) return false
  if (!isWithinUndoWindow(transaction)) return false

  // A player can only undo the latest active purchase of the same trait.
  if (
    ['attribute', 'skill', 'discipline', 'advantage', 'flaw', 'bloodPotency'].includes(
      transaction.type
    )
  ) {
    const latest = latestActiveTransaction(actor, transaction.type, transaction.key)
    if (latest && latest.id !== transaction.id) return false
  }

  return true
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

export function clanDisciplineKeys(actor) {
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
      .update({ 'flags.wod5e-hud.clanDisciplines': info }, { render: false })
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
