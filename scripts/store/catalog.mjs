import { getSetting, localize } from '../core/utils.mjs'
import {
  COSTS,
  MAX_HUMANITY,
  MAX_TRAIT,
  actorIsThinBlood,
  advantageCost,
  bloodPotencyMax,
  canEditActor,
  disciplineCost,
  remainingXP,
  storeClanInfo
} from './rules.mjs'

const DEFAULT_PACK = 'coteries-of-new-orleans-items.coteries-items'
const packCache = new Map()

function normalizeName(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

function stripRatingPrefix(name) {
  return String(name ?? '')
    .replace(/^\s*[●○◐◑◒◓•·]+\s*[-–—]?\s*/, '')
    .trim()
}

function baseAdvantageName(name) {
  return stripRatingPrefix(name)
}

function cleanItemData(item) {
  const data = structuredClone(item.toObject ? item.toObject() : item)
  delete data._id
  delete data.folder
  delete data.sort
  delete data.ownership
  delete data._stats
  return data
}

function folderSplat(pack, folderId) {
  const names = []
  const folderList = pack.folders ? [...pack.folders] : []
  const folderMap = new Map(folderList.map((folder) => [folder.id, folder]))
  let current = folderId
  while (current) {
    const folder = folderMap.get(current)
    if (!folder) break
    names.unshift(folder.name)
    current = folder.folder
  }
  return names.join(' > ')
}

function itemSplat(pack, item) {
  const text = normalizeName(folderSplat(pack, item.folder))
  if (text.includes('vampiro') || text.includes('vampire')) return 'vampire'
  if (text.includes('lobisomem') || text.includes('werewolf') || text.includes('garou'))
    return 'werewolf'
  if (text.includes('cacador') || text.includes('hunter')) return 'hunter'

  const type = item.type
  if (['gift', 'talisman', 'tribe', 'auspice'].includes(type)) return 'werewolf'
  if (['perk', 'edgepool', 'creed', 'drive'].includes(type)) return 'hunter'
  if (['power', 'clan', 'predatorType', 'resonance', 'boon'].includes(type)) return 'vampire'
  return 'generic'
}

function usableForVampire(splat) {
  return splat === 'vampire' || splat === 'generic'
}

function selectPack() {
  const configured = getSetting('storeCompendium', '')
  if (configured) {
    const pack = globalThis.game?.packs?.get?.(configured)
    if (pack) return pack
  }

  const preferred = globalThis.game?.packs?.get?.(DEFAULT_PACK)
  if (preferred) return preferred

  return (
    [...(globalThis.game?.packs ?? [])].find(
      (pack) => pack.documentName === 'Item' && pack.metadata?.system === 'wod5e'
    ) ?? null
  )
}

export function storePackOptions() {
  const packs = [...(globalThis.game?.packs ?? [])]
    .filter((pack) => pack.documentName === 'Item' && pack.metadata?.system === 'wod5e')
    .map((pack) => ({
      id: pack.collection,
      label: pack.metadata?.label ?? pack.collection
    }))
    .sort((a, b) => a.label.localeCompare(b.label))

  return [{ id: '', label: localize('WOD5E_HUD.Store.PackAuto', 'Automatic') }, ...packs]
}

async function loadPackData(pack) {
  if (!pack) return null

  const key = pack.collection
  if (packCache.has(key)) return packCache.get(key)

  const promise = (async () => {
    const documents = await pack.getDocuments()
    const advantages = new Map()
    const rituals = []
    const formulas = []
    const powers = new Map()

    for (const item of documents) {
      const splat = itemSplat(pack, item)
      if (!usableForVampire(splat)) continue

      const system = item.system ?? {}
      if (item.type === 'feature' && ['merit', 'background'].includes(system.featuretype)) {
        const base = baseAdvantageName(item.name)
        if (!base) continue
        const points = Number(system.points) || 0
        if (points <= 0) continue

        const groupKey = normalizeName(base)
        if (!advantages.has(groupKey)) {
          advantages.set(groupKey, {
            key: groupKey,
            base,
            docs: new Map()
          })
        }
        advantages.get(groupKey).docs.set(points, item)
      }

      if (item.type === 'power' && system.discipline === 'rituals') {
        rituals.push(item)
      }

      if (item.type === 'power' && system.discipline === 'alchemy') {
        formulas.push(item)
      }

      if (
        item.type === 'power' &&
        system.discipline &&
        !['rituals', 'alchemy', 'ceremonies'].includes(system.discipline)
      ) {
        const level = Number(system.level) || 0
        if (level > 0) {
          const powerKey = `${system.discipline}:${level}`
          if (!powers.has(powerKey)) powers.set(powerKey, [])
          powers.get(powerKey).push(item)
        }
      }
    }

    return { pack, advantages, rituals, formulas, powers }
  })().catch((error) => {
    packCache.delete(key)
    throw error
  })

  packCache.set(key, promise)
  return promise
}

function reasonFor({ owner, xp, cost, maxed = false, owned = false }) {
  if (!owner) return localize('WOD5E_HUD.Store.NotOwner', 'Only the actor owner can buy.')
  if (maxed) return localize('WOD5E_HUD.Store.MaxLevel', 'Maximum level reached.')
  if (owned) return localize('WOD5E_HUD.Store.Owned', 'Already owned.')
  if (xp < cost) return localize('WOD5E_HUD.Store.InsufficientXP', 'Not enough XP.')
  return ''
}

function traitOption({ owner, xp, type, key, label, current, max, cost, path }) {
  const next = current + 1
  const maxed = current >= max
  const reason = reasonFor({ owner, xp, cost, maxed })
  return {
    id: `${type}:${key}`,
    type,
    key,
    label,
    current,
    next: maxed ? current : next,
    max,
    cost,
    path,
    available: !reason,
    reason
  }
}

function attributesCatalog(actor, context) {
  const definitions = globalThis.WOD5E?.Attributes?.getList?.({}) ?? {}
  const values = actor.system?.attributes ?? {}
  const groups = {
    physical: {
      id: 'physical',
      label: localize('WOD5E_HUD.Store.Physical', 'Physical'),
      options: []
    },
    social: { id: 'social', label: localize('WOD5E_HUD.Store.Social', 'Social'), options: [] },
    mental: { id: 'mental', label: localize('WOD5E_HUD.Store.Mental', 'Mental'), options: [] }
  }

  for (const [key, definition] of Object.entries(definitions)) {
    const current = Number(values[key]?.value) || 0
    const next = Math.min(current + 1, MAX_TRAIT)
    const option = traitOption({
      ...context,
      type: 'attribute',
      key,
      label: definition.displayName ?? localize(definition.label, key),
      current,
      max: MAX_TRAIT,
      cost: next * COSTS.attribute,
      path: `system.attributes.${key}.value`
    })
    const group = groups[definition.type] ?? groups.physical
    group.options.push(option)
  }

  return Object.values(groups).filter((group) => group.options.length)
}

function skillsCatalog(actor, context) {
  const definitions = globalThis.WOD5E?.Skills?.getList?.({}) ?? {}
  const values = actor.system?.skills ?? {}
  const groups = {
    physical: {
      id: 'physical',
      label: localize('WOD5E_HUD.Store.Physical', 'Physical'),
      options: []
    },
    social: { id: 'social', label: localize('WOD5E_HUD.Store.Social', 'Social'), options: [] },
    mental: { id: 'mental', label: localize('WOD5E_HUD.Store.Mental', 'Mental'), options: [] }
  }

  for (const [key, definition] of Object.entries(definitions)) {
    const current = Number(values[key]?.value) || 0
    const next = Math.min(current + 1, MAX_TRAIT)
    const option = traitOption({
      ...context,
      type: 'skill',
      key,
      label: definition.displayName ?? localize(definition.label, key),
      current,
      max: MAX_TRAIT,
      cost: next * COSTS.skill,
      path: `system.skills.${key}.value`
    })
    const group = groups[definition.type] ?? groups.physical
    group.options.push(option)
  }

  return Object.values(groups).filter((group) => group.options.length)
}

function disciplinesCatalog(actor, context, clanKeys) {
  const definitions = globalThis.WOD5E?.Disciplines?.getList?.({}) ?? {}
  const values = actor.system?.disciplines ?? {}
  const options = []

  const thinBlood = actorIsThinBlood(actor)
  for (const [key, definition] of Object.entries(definitions)) {
    if (['rituals', 'ceremonies'].includes(key)) continue
    const current = Number(values[key]?.value) || 0
    if (key === 'alchemy' && !thinBlood && current === 0) continue
    const next = Math.min(current + 1, MAX_TRAIT)
    const cost = next * disciplineCost(actor, key)
    const option = traitOption({
      ...context,
      type: 'discipline',
      key,
      label: definition.displayName ?? localize(definition.label, key),
      current,
      max: MAX_TRAIT,
      cost,
      path: `system.disciplines.${key}.value`
    })
    option.clan = clanKeys.includes(key)
    option.costPerLevel = disciplineCost(actor, key)
    options.push(option)
  }

  return options.sort((a, b) => a.label.localeCompare(b.label))
}

function advantageOptions(actor, packData, context) {
  if (!packData) return []
  const actorAdvantages = [...(actor.items ?? [])].filter(
    (item) =>
      item.type === 'feature' && ['merit', 'background'].includes(item.system?.featuretype)
  )

  const options = []
  for (const group of packData.advantages.values()) {
    const existing = actorAdvantages.find(
      (item) => normalizeName(baseAdvantageName(item.name)) === normalizeName(group.base)
    )
    const current = Math.max(0, Number(existing?.system?.points) || 0)
    const target = Math.min(current + 1, MAX_TRAIT)
    const docKeys = [...group.docs.keys()].sort((a, b) => a - b)
    const docKey = docKeys.find((key) => key >= target) ?? docKeys.at(-1)
    const targetDoc = group.docs.get(docKey)
    if (!targetDoc) continue

    const maxed = current >= MAX_TRAIT
    const cost = advantageCost(1)
    const reason = reasonFor({ ...context, cost, maxed })
    const data = cleanItemData(targetDoc)
    data.name = group.base
    data.system = { ...(data.system ?? {}), points: target }

    options.push({
      id: `advantage:${group.key}`,
      type: 'advantage',
      key: group.key,
      label: group.base,
      subtitle: localize(
        targetDoc.system?.featuretype === 'background'
          ? 'WOD5E_HUD.Store.Background'
          : 'WOD5E_HUD.Store.Merit',
        targetDoc.system?.featuretype
      ),
      img: targetDoc.img,
      current,
      next: target,
      max: MAX_TRAIT,
      fromPoints: current,
      toPoints: target,
      existingItemId: existing?.id ?? null,
      itemData: data,
      cost,
      available: !reason,
      reason
    })
  }

  return options.sort((a, b) => a.label.localeCompare(b.label))
}

function singleItemOptions(actor, items, context, type) {
  const owned = new Set(
    [...(actor.items ?? [])]
      .filter((item) => item.type === 'power')
      .map((item) => normalizeName(stripRatingPrefix(item.name)))
  )

  const seen = new Set()
  const unique = []
  for (const item of items) {
    const label = stripRatingPrefix(item.name)
    const key = normalizeName(label)
    if (!label || seen.has(key)) continue
    seen.add(key)
    unique.push({ item, label })
  }

  return unique
    .map(({ item, label }) => {
      const level = Number(item.system?.level) || 0
      const cost = level * (type === 'ritual' ? COSTS.ritual : COSTS.formula)
      const isOwned = owned.has(normalizeName(label))
      const reason = reasonFor({ ...context, cost, owned: isOwned })
      const itemData = cleanItemData(item)
      itemData.name = label
      return {
        id: `${type}:${item.id}`,
        type,
        key: item.id,
        label,
        subtitle: localize(
          type === 'ritual' ? 'WOD5E_HUD.Store.Ritual' : 'WOD5E_HUD.Store.Formula',
          type
        ),
        img: item.img,
        level,
        cost,
        itemData,
        available: !reason,
        reason
      }
    })
    .sort((a, b) => a.label.localeCompare(b.label))
}

function othersCatalog(actor, context) {
  const options = []
  const potency = Number(actor.system?.blood?.potency) || 0
  const potencyMax = bloodPotencyMax(actor)
  const potencyNext = Math.min(potency + 1, potencyMax)
  const potencyCost = potencyNext * COSTS.bloodPotency
  const potencyReason = reasonFor({
    ...context,
    cost: potencyCost,
    maxed: potency >= potencyMax
  })
  options.push({
    id: 'bloodPotency',
    type: 'bloodPotency',
    key: 'bloodPotency',
    label: localize('WOD5E_HUD.Store.BloodPotency', 'Blood Potency'),
    current: potency,
    next: potencyNext,
    max: potencyMax,
    cost: potencyCost,
    path: 'system.blood.potency',
    available: !potencyReason,
    reason: potencyReason
  })

  const humanity = Number(actor.system?.humanity?.value) || 0
  const humanityNext = Math.min(humanity + 1, MAX_HUMANITY)
  const humanityCost = humanityNext * COSTS.humanity
  const humanityReason = reasonFor({
    ...context,
    cost: humanityCost,
    maxed: humanity >= MAX_HUMANITY
  })
  options.push({
    id: 'humanity',
    type: 'humanity',
    key: 'humanity',
    label: localize('WOD5E_HUD.Store.Humanity', 'Humanity'),
    current: humanity,
    next: humanityNext,
    max: MAX_HUMANITY,
    cost: humanityCost,
    path: 'system.humanity.value',
    available: !humanityReason,
    reason: humanityReason
  })

  return options
}

export async function buildCatalog(actor) {
  const xp = remainingXP(actor)
  const owner = canEditActor(actor)
  const clanInfo = storeClanInfo(actor)
  const context = { owner, xp }
  const packData = await loadPackData(selectPack())

  const powers = new Map()
  if (packData) {
    const powersByKey = new Map()
    for (const [key, items] of packData.powers.entries()) {
      powersByKey.set(
        key,
        items.map((item) => {
          const label = stripRatingPrefix(item.name)
          const data = cleanItemData(item)
          data.name = label
          return { id: item.id, name: label, img: item.img, data }
        })
      )
    }
    for (const [key, items] of powersByKey.entries()) powers.set(key, items)
  }

  return {
    xp,
    owner,
    clan: clanInfo,
    attributes: attributesCatalog(actor, context),
    skills: skillsCatalog(actor, context),
    disciplines: disciplinesCatalog(actor, context, clanInfo.keys),
    advantages: advantageOptions(actor, packData, context),
    rituals: packData ? singleItemOptions(actor, packData.rituals, context, 'ritual') : [],
    formulas: packData ? singleItemOptions(actor, packData.formulas, context, 'formula') : [],
    others: othersCatalog(actor, context),
    powers,
    pack: packData?.pack ?? null
  }
}

export function powersFor(catalog, discipline, level) {
  return catalog?.powers?.get(`${discipline}:${level}`) ?? []
}

export function invalidateCatalogCache() {
  packCache.clear()
}
