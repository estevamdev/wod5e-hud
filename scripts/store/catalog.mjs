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
  getTransactions,
  remainingXP,
  storeClanInfo
} from './rules.mjs'

const DEFAULT_PACK = 'coteries-of-new-orleans-items.coteries-items'
const packCache = new Map()

const WEAPON_TYPE_KEYS = {
  melee: 'WOD5E.EquipmentList.Melee',
  ranged: 'WOD5E.EquipmentList.Ranged',
  supernatural: 'WOD5E.EquipmentList.Supernatural'
}

const EQUIPMENT_TYPE_KEYS = {
  weapon: 'WOD5E_HUD.Store.Types.weapon',
  armor: 'WOD5E_HUD.Store.Types.armor',
  gear: 'WOD5E_HUD.Store.Types.gear'
}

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

function ratingDots(name) {
  const match = String(name ?? '').match(/^\s*([●○◐◑◒◓•·]+)/)
  if (!match) return 0
  return (match[1].match(/[●◐◑◒◓•]/g) ?? []).length
}

function makeDots(value, max = MAX_TRAIT) {
  const current = Math.max(0, Number(value) || 0)
  return Array.from({ length: max }, (_, index) => index < current)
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

function folderPath(pack, folderId) {
  const names = []
  const folderList = pack?.folders ? [...pack.folders] : []
  const folderMap = new Map(folderList.map((folder) => [folder.id, folder]))
  let current = folderId
  while (current) {
    const folder = folderMap.get(current)
    if (!folder) break
    names.unshift(folder.name)
    current = folder.folder
  }
  return names
}

function folderSplat(pack, folderId) {
  return folderPath(pack, folderId).join(' > ')
}

function cleanFolderName(name) {
  return String(name ?? '')
    .replace(/^\d+(?:\.\d+)*\s*[-–—]\s*/, '')
    .trim()
}

function folderLabel(pack, folderId, fallback = '') {
  const names = folderPath(pack, folderId)
  return cleanFolderName(names.at(-1)) || fallback
}

function weaponTypeFor(pack, item) {
  const path = normalizeName(folderSplat(pack, item.folder))
  if (
    path.includes('armasdefogo') ||
    path.includes('artilharia') ||
    path.includes('explosivos')
  ) {
    return 'ranged'
  }
  if (path.includes('armasbrancas')) return 'melee'
  if (path.includes('reliquias') || path.includes('sobrenatural')) return 'supernatural'

  const raw = String(item.system?.weaponType ?? '')
  return ['melee', 'ranged', 'supernatural'].includes(raw) ? raw : 'melee'
}

function disciplineLastCost(actor, key, perLevel) {
  const transaction = getTransactions(actor)
    .filter(
      (entry) =>
        !entry.refunded && entry.type === 'discipline' && String(entry.key) === String(key)
    )
    .at(-1)
  return Number(transaction?.cost) || MAX_TRAIT * perLevel
}

function itemSplat(pack, item) {
  const text = normalizeName(folderSplat(pack, item.folder))
  if (text.includes('vampiro') || text.includes('vampire')) return 'vampire'
  if (text.includes('lobisomem') || text.includes('werewolf') || text.includes('garou')) {
    return 'werewolf'
  }
  if (text.includes('cacador') || text.includes('hunter')) return 'hunter'

  const type = item.type
  if (['gift', 'talisman', 'tribe', 'auspice', 'guidingspirit'].includes(type)) {
    return 'werewolf'
  }
  if (['perk', 'edgepool', 'creed', 'drive'].includes(type)) return 'hunter'
  if (['power', 'clan', 'predatorType', 'resonance', 'boon'].includes(type)) {
    return 'vampire'
  }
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
    const boons = []
    const equipment = { weapon: [], armor: [], gear: [] }

    for (const item of documents) {
      const splat = itemSplat(pack, item)
      if (!usableForVampire(splat)) continue

      const system = item.system ?? {}
      if (item.type === 'feature' && ['merit', 'background'].includes(system.featuretype)) {
        const base = stripRatingPrefix(item.name)
        if (!base) continue
        const points = Number(system.points) || 0
        if (points <= 0) continue

        const groupKey = `${system.featuretype}:${normalizeName(base)}`
        if (!advantages.has(groupKey)) {
          advantages.set(groupKey, {
            key: normalizeName(base),
            base,
            featuretype: system.featuretype,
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

      if (item.type === 'boon') boons.push(item)

      if (['weapon', 'armor', 'gear'].includes(item.type)) {
        equipment[item.type].push(item)
      }
    }

    return { pack, advantages, rituals, formulas, powers, boons, equipment }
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
  if (Number(cost) > 0 && xp < Number(cost)) {
    return localize('WOD5E_HUD.Store.InsufficientXP', 'Not enough XP.')
  }
  return ''
}

function traitOption({ owner, xp, type, key, label, current, max, cost, path, category }) {
  const maxed = current >= max
  const next = maxed ? current : current + 1
  const reason = reasonFor({ owner, xp, cost, maxed })
  return {
    id: `${type}:${key}`,
    type,
    key,
    label,
    current,
    next,
    max,
    maxed,
    progressLabel: maxed ? localize('WOD5E_HUD.Store.MaxShort', 'Max.') : `→ ${next}`,
    cost,
    free: Number(cost) === 0,
    path,
    dots: makeDots(current, max),
    filterType: type,
    filterCategory: category,
    searchText: normalizeName(label),
    preview: false,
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
      path: `system.attributes.${key}.value`,
      category: definition.type ?? 'physical'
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
      path: `system.skills.${key}.value`,
      category: definition.type ?? 'physical'
    })
    const group = groups[definition.type] ?? groups.physical
    group.options.push(option)
  }

  return Object.values(groups).filter((group) => group.options.length)
}

function disciplinePowers(packData, discipline) {
  if (!packData) return []
  const items = []
  for (const [key, list] of packData.powers.entries()) {
    if (!key.startsWith(`${discipline}:`)) continue
    for (const item of list) {
      const data = cleanItemData(item)
      const label = stripRatingPrefix(item.name)
      data.name = label
      items.push({
        id: item.id,
        name: label,
        level: Number(item.system?.level) || 0,
        img: item.img,
        description: item.system?.description ?? '',
        data
      })
    }
  }
  return items.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
}

function disciplinesCatalog(actor, context, clanKeys, packData) {
  const definitions = globalThis.WOD5E?.Disciplines?.getList?.({}) ?? {}
  const values = actor.system?.disciplines ?? {}
  const options = []
  const ownedPowers = new Set(
    [...(actor.items ?? [])]
      .filter((item) => item.type === 'power')
      .map((item) => normalizeName(stripRatingPrefix(item.name)))
  )

  const thinBlood = actorIsThinBlood(actor)
  for (const [key, definition] of Object.entries(definitions)) {
    if (['rituals', 'ceremonies'].includes(key)) continue
    const current = Number(values[key]?.value) || 0
    if (key === 'alchemy' && !thinBlood && current === 0) continue
    const perLevel = disciplineCost(actor, key)
    const next = Math.min(current + 1, MAX_TRAIT)
    const cost = next * perLevel
    const option = traitOption({
      ...context,
      type: 'discipline',
      key,
      label: definition.displayName ?? localize(definition.label, key),
      current,
      max: MAX_TRAIT,
      cost,
      path: `system.disciplines.${key}.value`,
      category: null
    })
    option.clan = clanKeys.includes(key)
    option.costPerLevel = perLevel
    option.subtitle = option.clan
      ? localize('WOD5E_HUD.Store.ClanDiscipline', 'Clan')
      : localize('WOD5E_HUD.Store.OtherDisciplines', 'Other')
    option.filterType = option.clan ? 'clan' : 'other'
    option.searchText = normalizeName(option.label)
    option.preview = false

    const maxed = option.maxed
    const lastCost = maxed ? disciplineLastCost(actor, key, perLevel) : 0
    const powers = disciplinePowers(packData, key).map((power) => {
      const owned = ownedPowers.has(normalizeName(power.name))
      let reason = ''
      if (owned) reason = localize('WOD5E_HUD.Store.Owned', 'Already owned.')
      else if (!maxed) {
        reason = localize(
          'WOD5E_HUD.Store.RequiresRaise',
          'Raise the discipline to learn this power.'
        )
      } else if (!context.owner) {
        reason = localize('WOD5E_HUD.Store.NotOwner', 'Only the actor owner can buy.')
      } else if (context.xp < lastCost) {
        reason = localize('WOD5E_HUD.Store.InsufficientXP', 'Not enough XP.')
      }

      const levelLabel = `${localize('WOD5E_HUD.Store.Level', 'Level')} ${power.level}`
      let suffix = `${lastCost} XP`
      if (owned) suffix = localize('WOD5E_HUD.Store.Owned', 'Already owned.')
      else if (!maxed) {
        suffix = localize('WOD5E_HUD.Store.RequiresRaiseShort', 'Raise the discipline')
      } else if (context.xp < lastCost) {
        suffix = localize('WOD5E_HUD.Store.InsufficientXP', 'Not enough XP.')
      }

      return {
        id: `power:${key}:${power.id}`,
        type: 'disciplinePower',
        key,
        disciplineKey: key,
        disciplineLabel: option.label,
        label: power.name,
        level: power.level,
        img: power.img,
        itemData: power.data,
        cost: lastCost,
        free: false,
        dots: null,
        maxed: false,
        owned,
        filterType: option.filterType,
        filterCategory: null,
        searchText: normalizeName(`${option.label} ${power.name} ${power.level}`),
        rowMeta: `${levelLabel} · ${suffix}`,
        preview: true,
        previewKind: 'item',
        previewCost: maxed
          ? `${lastCost} XP`
          : localize('WOD5E_HUD.Store.RequiresRaiseShort', 'Raise the discipline'),
        previewDescription: power.description,
        previewMeta: [
          levelLabel,
          option.label,
          owned ? localize('WOD5E_HUD.Store.Owned', 'Already owned.') : ''
        ].filter(Boolean),
        available: maxed && !owned && Boolean(context.owner) && context.xp >= lastCost,
        reason
      }
    })

    option.powers = powers
    option.buyable = option.available || powers.some((power) => power.available)
    options.push(option)
  }

  return options.sort((a, b) => a.label.localeCompare(b.label))
}

function advantageGroups(actor, packData, context) {
  const groups = {
    merit: {
      id: 'merit',
      label: localize('WOD5E_HUD.Store.Merit', 'Merit'),
      options: []
    },
    background: {
      id: 'background',
      label: localize('WOD5E_HUD.Store.Background', 'Background'),
      options: []
    }
  }
  if (!packData) return Object.values(groups)

  const actorAdvantages = [...(actor.items ?? [])].filter(
    (item) =>
      item.type === 'feature' && ['merit', 'background'].includes(item.system?.featuretype)
  )

  for (const group of packData.advantages.values()) {
    const existing = actorAdvantages.find(
      (item) => normalizeName(stripRatingPrefix(item.name)) === normalizeName(group.base)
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
    const subtitle = localize(
      group.featuretype === 'background'
        ? 'WOD5E_HUD.Store.Background'
        : 'WOD5E_HUD.Store.Merit',
      group.featuretype
    )

    const option = {
      id: `advantage:${group.featuretype}:${group.key}`,
      type: 'advantage',
      key: group.key,
      label: group.base,
      subtitle,
      img: targetDoc.img,
      current,
      next: target,
      max: MAX_TRAIT,
      maxed,
      progressLabel: maxed ? localize('WOD5E_HUD.Store.MaxShort', 'Max.') : `→ ${target}`,
      cost,
      free: false,
      dots: makeDots(current, MAX_TRAIT),
      fromPoints: current,
      toPoints: target,
      existingItemId: existing?.id ?? null,
      itemData: data,
      filterType: group.featuretype,
      filterCategory: null,
      searchText: normalizeName(`${group.base} ${subtitle}`),
      preview: true,
      previewKind: 'item',
      previewDescription: targetDoc.system?.description ?? '',
      previewMeta: [
        subtitle,
        `${localize('WOD5E_HUD.Store.Target', 'Target')}: ${target}`,
        targetDoc.system?.source?.book
          ? `${targetDoc.system.source.book} ${targetDoc.system.source.page ?? ''}`.trim()
          : ''
      ].filter(Boolean),
      available: !reason,
      reason
    }
    groups[group.featuretype]?.options.push(option)
  }

  for (const group of Object.values(groups)) {
    group.options.sort((a, b) => a.label.localeCompare(b.label))
  }
  return Object.values(groups).filter((group) => group.options.length)
}

function uniqueItems(items, nameFor = (item) => stripRatingPrefix(item.name)) {
  const seen = new Set()
  const unique = []
  for (const item of items) {
    const label = nameFor(item)
    const key = normalizeName(label)
    if (!key || seen.has(key)) continue
    seen.add(key)
    unique.push({ item, label })
  }
  return unique
}

function powerItemOption({ actor, context, item, label, type, free = false }) {
  const level = Number(item.system?.level) || 0
  const cost = free ? 0 : level * (type === 'ritual' ? COSTS.ritual : COSTS.formula)
  const owned = [...(actor.items ?? [])].some(
    (ownedItem) =>
      ownedItem.type === 'power' &&
      normalizeName(stripRatingPrefix(ownedItem.name)) === normalizeName(label)
  )
  const reason = reasonFor({ ...context, cost, owned })
  const itemData = cleanItemData(item)
  itemData.name = label
  const typeLabel = localize(
    type === 'ritual' ? 'WOD5E_HUD.Store.Ritual' : 'WOD5E_HUD.Store.Formula',
    type
  )

  return {
    id: `${type}:${item.id}`,
    type,
    key: item.id,
    label,
    subtitle: typeLabel,
    img: item.img,
    level,
    cost,
    free,
    maxed: false,
    filterType: `level:${level}`,
    filterCategory: null,
    searchText: normalizeName(`${label} ${typeLabel}`),
    preview: true,
    previewKind: 'item',
    previewDescription: item.system?.description ?? '',
    previewMeta: [
      typeLabel,
      `${localize('WOD5E_HUD.Store.Level', 'Level')} ${level}`,
      item.system?.source?.book
        ? `${item.system.source.book} ${item.system.source.page ?? ''}`.trim()
        : ''
    ].filter(Boolean),
    itemData,
    available: !reason,
    reason
  }
}

function groupByLevel(options) {
  const groups = new Map()
  for (const option of options) {
    const level = Number(option.level) || 0
    if (!groups.has(level)) {
      groups.set(level, {
        id: `level:${level}`,
        label: `${localize('WOD5E_HUD.Store.Level', 'Level')} ${level}`,
        options: []
      })
    }
    groups.get(level).options.push(option)
  }
  return [...groups.values()]
    .sort((a, b) => Number(a.id.slice(6)) - Number(b.id.slice(6)))
    .map((group) => ({
      ...group,
      options: group.options.sort((a, b) => a.label.localeCompare(b.label))
    }))
}

function ritualsGroups(actor, packData, context) {
  if (!packData) return []
  const options = uniqueItems(packData.rituals).map(({ item, label }) =>
    powerItemOption({ actor, context, item, label, type: 'ritual' })
  )
  return groupByLevel(options)
}

function formulasGroups(actor, packData, context) {
  if (!packData) return []
  const options = uniqueItems(packData.formulas).map(({ item, label }) =>
    powerItemOption({ actor, context, item, label, type: 'formula' })
  )
  return groupByLevel(options)
}

function boonsGroups(actor, packData, context) {
  if (!packData) return []
  const options = uniqueItems(packData.boons).map(({ item, label }) => {
    const itemData = cleanItemData(item)
    itemData.name = label
    const reason = reasonFor({ ...context, cost: 0 })
    return {
      id: `boon:${item.id}`,
      type: 'boon',
      key: item.id,
      label,
      subtitle: localize('WOD5E_HUD.Store.Boon', 'Boon'),
      img: item.img,
      cost: 0,
      free: true,
      maxed: false,
      filterType: 'boon',
      filterCategory: null,
      searchText: normalizeName(`${label} ${localize('WOD5E_HUD.Store.Boon', 'Boon')}`),
      preview: true,
      previewKind: 'item',
      previewDescription: item.system?.description ?? '',
      previewMeta: [
        localize('WOD5E_HUD.Store.Free', 'Free'),
        item.system?.source?.book
          ? `${item.system.source.book} ${item.system.source.page ?? ''}`.trim()
          : ''
      ].filter(Boolean),
      itemData,
      available: !reason,
      reason
    }
  })
  return [
    {
      id: 'boons',
      label: localize('WOD5E_HUD.Store.Boons', 'Boons'),
      options: options.sort((a, b) => a.label.localeCompare(b.label))
    }
  ].filter((group) => group.options.length)
}

function equipmentGroups(actor, packData, context, type) {
  if (!packData) return []
  const typeLabel = localize(EQUIPMENT_TYPE_KEYS[type] ?? type, type)
  const options = uniqueItems(packData.equipment[type] ?? []).map(({ item, label }) => {
    const dots = ratingDots(item.name)
    const cost = dots * COSTS.equipmentPoint
    const free = cost === 0
    const itemData = cleanItemData(item)
    itemData.name = label
    const folder = folderLabel(packData.pack, item.folder, typeLabel)
    const weaponType = type === 'weapon' ? weaponTypeFor(packData.pack, item) : ''
    const weaponTypeLabel = weaponType
      ? localize(WEAPON_TYPE_KEYS[weaponType] ?? weaponType, weaponType)
      : ''
    const armorValue =
      type === 'armor' && Number(item.system?.armorvalue) > 0
        ? `${localize('WOD5E_HUD.Store.ArmorValue', 'Armor')} ${item.system.armorvalue}`
        : ''
    const filterType = type === 'weapon' ? weaponType : normalizeName(folder) || type
    const groupLabel = type === 'weapon' ? weaponTypeLabel || typeLabel : folder || typeLabel
    const subtitle =
      type === 'weapon'
        ? folder || weaponTypeLabel
        : [weaponTypeLabel, armorValue].filter(Boolean).join(' · ')
    const meta = [
      typeLabel,
      weaponTypeLabel,
      armorValue,
      folder,
      item.system?.source?.book
        ? `${item.system.source.book} ${item.system.source.page ?? ''}`.trim()
        : ''
    ].filter(Boolean)

    return {
      id: `${type}:${item.id}`,
      type,
      key: item.id,
      label,
      subtitle,
      img: item.img,
      cost,
      free,
      maxed: false,
      filterType,
      filterCategory: null,
      groupLabel,
      searchText: normalizeName(`${label} ${folder} ${weaponTypeLabel} ${armorValue}`),
      preview: true,
      previewKind: 'item',
      previewDescription: item.system?.description ?? '',
      previewMeta: meta,
      itemData,
      available: !reasonFor({ ...context, cost }),
      reason: reasonFor({ ...context, cost })
    }
  })

  const groups = new Map()
  for (const option of options) {
    const groupKey = option.filterType
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        id: groupKey,
        label: option.groupLabel || typeLabel,
        options: []
      })
    }
    groups.get(groupKey).options.push(option)
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      options: group.options.sort((a, b) => a.label.localeCompare(b.label))
    }))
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
    maxed: potency >= potencyMax,
    progressLabel: `${potency} → ${potencyNext} / ${potencyMax}`,
    cost: potencyCost,
    free: false,
    path: 'system.blood.potency',
    filterType: 'bloodPotency',
    filterCategory: null,
    searchText: normalizeName(localize('WOD5E_HUD.Store.BloodPotency', 'Blood Potency')),
    preview: false,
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
    maxed: humanity >= MAX_HUMANITY,
    progressLabel: `${humanity} → ${humanityNext} / ${MAX_HUMANITY}`,
    cost: humanityCost,
    free: false,
    path: 'system.humanity.value',
    filterType: 'humanity',
    filterCategory: null,
    searchText: normalizeName(localize('WOD5E_HUD.Store.Humanity', 'Humanity')),
    preview: false,
    available: !humanityReason,
    reason: humanityReason
  })

  return options
}

function flatOptions(groups) {
  return groups.flatMap((group) => group.options)
}

export async function buildCatalog(actor) {
  const xp = remainingXP(actor)
  const owner = canEditActor(actor)
  const clanInfo = storeClanInfo(actor)
  const context = { owner, xp }
  const packData = await loadPackData(selectPack())

  const powers = new Map()
  if (packData) {
    for (const [key, items] of packData.powers.entries()) {
      powers.set(
        key,
        items.map((item) => {
          const label = stripRatingPrefix(item.name)
          const data = cleanItemData(item)
          data.name = label
          return { id: item.id, name: label, img: item.img, data }
        })
      )
    }
  }

  const attributes = attributesCatalog(actor, context)
  const skills = skillsCatalog(actor, context)
  const disciplines = disciplinesCatalog(actor, context, clanInfo.keys, packData)
  const features = advantageGroups(actor, packData, context)
  const rituals = ritualsGroups(actor, packData, context)
  const formulas = formulasGroups(actor, packData, context)
  const boons = boonsGroups(actor, packData, context)
  const weapons = equipmentGroups(actor, packData, context, 'weapon')
  const armor = equipmentGroups(actor, packData, context, 'armor')
  const gear = equipmentGroups(actor, packData, context, 'gear')
  const others = othersCatalog(actor, context)

  return {
    xp,
    owner,
    clan: clanInfo,
    pack: packData?.pack ?? null,
    traits: { attributes, skills },
    disciplines,
    features,
    rituals,
    formulas,
    boons,
    weapons,
    armor,
    gear,
    others,
    powers,
    options: [
      ...flatOptions(attributes),
      ...flatOptions(skills),
      ...disciplines,
      ...disciplines.flatMap((discipline) => discipline.powers ?? []),
      ...flatOptions(features),
      ...flatOptions(rituals),
      ...flatOptions(formulas),
      ...flatOptions(boons),
      ...flatOptions(weapons),
      ...flatOptions(armor),
      ...flatOptions(gear),
      ...others
    ]
  }
}

export function powersFor(catalog, discipline, level) {
  return catalog?.powers?.get(`${discipline}:${level}`) ?? []
}

export function invalidateCatalogCache() {
  packCache.clear()
}
