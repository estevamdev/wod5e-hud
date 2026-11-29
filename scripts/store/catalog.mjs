import { getSetting, localize } from '../core/utils.mjs'
import {
  COSTS,
  MAX_TRAIT,
  actorIsThinBlood,
  actorResources,
  advantageCost,
  bloodPotencyCost,
  bloodPotencyMax,
  canEditActor,
  disciplineCost,
  getTransactions,
  remainingXP,
  storeClanInfo
} from './rules.mjs'

// Catalog sources are expensive to parse, so both world items and compendium
// documents are cached until their source changes or the GM presses Refresh.
const sourceCache = new Map()

const ATTRIBUTE_ORDER = {
  strength: 0,
  dexterity: 1,
  stamina: 2,
  charisma: 3,
  manipulation: 4,
  composure: 5,
  intelligence: 6,
  wits: 7,
  resolve: 8
}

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

function traitDescription(group, key) {
  return localize(`WOD5E_HUD.Store.Descriptions.${group}.${key}`, '')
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

function folderList(folders) {
  return folders ? [...folders] : []
}

function folderPath(folders, folderId) {
  const names = []
  const folderMap = new Map(folderList(folders).map((folder) => [folder.id, folder]))
  let current = folderId?.id ?? folderId
  while (current) {
    const folder = folderMap.get(current)
    if (!folder) break
    names.unshift(folder.name)
    current = folder.folder?.id ?? folder.folder
  }
  return names
}

function folderSplat(folders, folderId) {
  return folderPath(folders, folderId).join(' > ')
}

function cleanFolderName(name) {
  return String(name ?? '')
    .replace(/^\d+(?:\.\d+)*\s*[-–—]\s*/, '')
    .trim()
}

function folderLabel(folders, folderId, fallback = '') {
  const names = folderPath(folders, folderId)
  return cleanFolderName(names.at(-1)) || fallback
}

function equipmentCategory(folders, folderId, fallback) {
  const names = folderPath(folders, folderId).map(cleanFolderName)
  return names.at(-1) ?? fallback
}

function weaponTypeFor(folders, item) {
  const raw = String(item.system?.weaponType ?? '')
  if (['melee', 'ranged', 'supernatural'].includes(raw)) return raw

  const path = normalizeName(folderSplat(folders, item.folder))
  if (
    path.includes('armasdefogo') ||
    path.includes('artilharia') ||
    path.includes('explosivos')
  ) {
    return 'ranged'
  }
  if (path.includes('armasbrancas')) return 'melee'
  if (path.includes('reliquias') || path.includes('sobrenatural')) return 'supernatural'
  return 'melee'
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

function itemSplat(folders, item) {
  const text = normalizeName(folderSplat(folders, item.folder))
  if (text.includes('vampiro') || text.includes('vampire')) return 'vampire'
  if (text.includes('lobisomem') || text.includes('werewolf') || text.includes('garou')) {
    return 'werewolf'
  }
  if (text.includes('cacador') || text.includes('hunter')) return 'hunter'

  const type = item.type
  if (['gift', 'talisman', 'tribe', 'auspice', 'guidingspirit'].includes(type)) {
    return 'werewolf'
  }
  // `drive` is used both by hunters (Drive) and by vehicles in equipment
  // compendiums, so only the folder can disambiguate it.
  if (['perk', 'edgepool', 'creed'].includes(type)) return 'hunter'
  if (['power', 'clan', 'predatorType', 'resonance', 'boon'].includes(type)) {
    return 'vampire'
  }
  return 'generic'
}

function usableForVampire(splat) {
  return splat === 'vampire' || splat === 'generic'
}

function selectSource() {
  const configured = getSetting('storeCompendium', '')
  if (configured) {
    const pack = globalThis.game?.packs?.get?.(configured)
    if (pack?.documentName === 'Item') {
      return { kind: 'pack', pack, folders: pack.folders, items: null }
    }
  }

  return {
    kind: 'world',
    pack: null,
    folders: globalThis.game?.folders ?? [],
    items: [...(globalThis.game?.items ?? [])]
  }
}

export function storePackOptions() {
  const packs = [...(globalThis.game?.packs ?? [])]
    .filter((pack) => pack.documentName === 'Item')
    .map((pack) => {
      const label = pack.metadata?.label ?? pack.collection
      const owner = pack.metadata?.packageName ?? pack.collection.split('.')[0]
      return { id: pack.collection, label: `${label} — ${owner}` }
    })
    .sort((a, b) => a.label.localeCompare(b.label))

  return [
    {
      id: '',
      label: localize('WOD5E_HUD.Store.PackImported', 'Imported items')
    },
    ...packs
  ]
}

function buildSourceData(source, documents) {
  const advantages = new Map()
  const rituals = []
  const ceremonies = []
  const powers = new Map()
  const equipment = { weapon: [], armor: [], gear: [] }
  const storeDocuments = []

  for (const item of documents) {
    const splat = itemSplat(source.folders, item)
    if (!usableForVampire(splat)) continue

    const system = item.system ?? {}
    const storeItem =
      (item.type === 'feature' &&
        ['merit', 'flaw'].includes(system.featuretype) &&
        Number(system.points) > 0) ||
      (item.type === 'power' && system.discipline) ||
      ['weapon', 'armor', 'gear', 'drive'].includes(item.type)
    if (storeItem) storeDocuments.push(item)
    if (item.type === 'feature' && ['merit', 'flaw'].includes(system.featuretype)) {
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

    if (item.type === 'power' && system.discipline === 'ceremonies') {
      ceremonies.push(item)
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

    if (['weapon', 'armor', 'gear'].includes(item.type)) {
      equipment[item.type].push(item)
    } else if (item.type === 'drive') {
      // Vehicles are equipment, not hunter Drives.
      equipment.gear.push(item)
    }
  }

  return {
    ...source,
    advantages,
    rituals,
    ceremonies,
    powers,
    equipment,
    documents: storeDocuments
  }
}

async function loadSourceData(source) {
  if (!source) return null

  const key = source.kind === 'world' ? 'world' : source.pack.collection
  if (sourceCache.has(key)) return sourceCache.get(key)

  const promise =
    source.kind === 'world'
      ? Promise.resolve().then(() => buildSourceData(source, source.items ?? []))
      : source.pack.getDocuments().then((documents) => buildSourceData(source, documents))

  sourceCache.set(key, promise)
  promise.catch(() => {
    if (sourceCache.get(key) === promise) sourceCache.delete(key)
  })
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

function traitGroups() {
  return {
    physical: {
      id: 'physical',
      label: localize('WOD5E_HUD.Store.Physical', 'Physical'),
      options: []
    },
    social: { id: 'social', label: localize('WOD5E_HUD.Store.Social', 'Social'), options: [] },
    mental: { id: 'mental', label: localize('WOD5E_HUD.Store.Mental', 'Mental'), options: [] }
  }
}

function attributesCatalog(actor, context) {
  const definitions = globalThis.WOD5E?.Attributes?.getList?.({}) ?? {}
  const values = actor.system?.attributes ?? {}
  const groups = traitGroups()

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
    option.description = traitDescription('Attributes', key)
    const group = groups[definition.type] ?? groups.physical
    group.options.push(option)
  }

  for (const group of Object.values(groups)) {
    group.options.sort(
      (a, b) => (ATTRIBUTE_ORDER[a.key] ?? 99) - (ATTRIBUTE_ORDER[b.key] ?? 99)
    )
  }
  return Object.values(groups).filter((group) => group.options.length)
}

function skillsCatalog(actor, context) {
  const definitions = globalThis.WOD5E?.Skills?.getList?.({}) ?? {}
  const values = actor.system?.skills ?? {}
  const groups = traitGroups()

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
    option.description = traitDescription('Skills', key)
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
    const raiseCost = next * perLevel
    const option = traitOption({
      ...context,
      type: 'discipline',
      key,
      label: definition.displayName ?? localize(definition.label, key),
      current,
      max: MAX_TRAIT,
      cost: raiseCost,
      path: `system.disciplines.${key}.value`,
      category: null
    })
    const isClan = clanKeys.includes(key)
    option.subtitle = isClan
      ? localize('WOD5E_HUD.Store.ClanDiscipline', 'Clan')
      : localize('WOD5E_HUD.Store.OtherDisciplines', 'Other')
    option.filterType = isClan ? 'clan' : 'other'
    option.searchText = normalizeName(option.label)
    option.preview = false

    const maxed = option.maxed
    const lastCost = maxed ? disciplineLastCost(actor, key, perLevel) : raiseCost
    option.hint = maxed
      ? `${localize('WOD5E_HUD.Store.MaxPowersHint', 'Additional powers cost')} ${lastCost} XP.`
      : `${localize(
          'WOD5E_HUD.Store.ChoosePowerToRaise',
          'Choose a power to raise the discipline to level'
        )} ${next}.`

    const powers = disciplinePowers(packData, key).map((power) => {
      const owned = ownedPowers.has(normalizeName(power.name))
      const canRaisePower = !maxed && power.level <= next
      const powerCost = maxed ? lastCost : raiseCost
      const reason = owned
        ? localize('WOD5E_HUD.Store.Owned', 'Already owned.')
        : !context.owner
          ? localize('WOD5E_HUD.Store.NotOwner', 'Only the actor owner can buy.')
          : !maxed && power.level > next
            ? `${localize(
                'WOD5E_HUD.Store.RequiresDisciplineLevel',
                'Requires discipline level'
              )} ${power.level}.`
            : context.xp < powerCost
              ? localize('WOD5E_HUD.Store.InsufficientXP', 'Not enough XP.')
              : ''

      const levelLabel = `${localize('WOD5E_HUD.Store.Level', 'Level')} ${power.level}`
      let suffix = `${powerCost} XP`
      if (owned) suffix = localize('WOD5E_HUD.Store.Owned', 'Already owned.')
      else if (!maxed && power.level > next) {
        suffix = `${localize(
          'WOD5E_HUD.Store.RequiresDisciplineLevel',
          'Requires discipline level'
        )} ${power.level}`
      } else if (context.xp < powerCost) {
        suffix = localize('WOD5E_HUD.Store.InsufficientXP', 'Not enough XP.')
      }

      return {
        id: `power:${key}:${power.id}`,
        type: 'disciplinePower',
        key,
        disciplineKey: key,
        disciplineOptionId: option.id,
        disciplineNext: next,
        raisesDiscipline: !maxed,
        label: power.name,
        level: power.level,
        img: power.img,
        sourceId: power.id,
        itemData: power.data,
        cost: powerCost,
        free: false,
        owned,
        dots: makeDots(power.level),
        maxed: false,
        filterType: option.filterType,
        filterCategory: null,
        searchText: normalizeName(`${option.label} ${power.name} ${power.level}`),
        rowMeta: `${levelLabel} · ${suffix}`,
        preview: true,
        previewCost: maxed
          ? `${lastCost} XP`
          : canRaisePower
            ? `${raiseCost} XP`
            : `${localize(
                'WOD5E_HUD.Store.RequiresDisciplineLevel',
                'Requires discipline level'
              )} ${power.level}`,
        previewDescription: power.description,
        previewMeta: [
          levelLabel,
          option.label,
          !maxed && canRaisePower
            ? `${localize('WOD5E_HUD.Store.RaisesTo', 'Raises the discipline to')} ${next}`
            : '',
          owned ? localize('WOD5E_HUD.Store.Owned', 'Already owned.') : ''
        ].filter(Boolean),
        available: !reason && !owned && (maxed || canRaisePower),
        reason
      }
    })

    option.powers = powers
    const levelLabel = localize('WOD5E_HUD.Store.Level', 'Level')
    option.powerGroups = Array.from({ length: MAX_TRAIT }, (_, index) => {
      const level = index + 1
      return {
        id: `level-${level}`,
        label: `${levelLabel} ${level}`,
        powers: powers.filter((power) => power.level === level)
      }
    }).filter((group) => group.powers.length)
    options.push(option)
  }

  return options.sort((a, b) => a.label.localeCompare(b.label))
}

function featureGroups(actor, packData, context) {
  const groups = {
    merit: {
      id: 'merit',
      label: localize('WOD5E_HUD.Store.Merit', 'Merit'),
      options: []
    },
    flaw: {
      id: 'flaw',
      label: localize('WOD5E_HUD.Store.Flaws', 'Flaws'),
      options: []
    }
  }
  if (!packData) return Object.values(groups)

  const actorFeatures = [...(actor.items ?? [])].filter(
    (item) => item.type === 'feature' && ['merit', 'flaw'].includes(item.system?.featuretype)
  )

  for (const group of packData.advantages.values()) {
    const existing = actorFeatures.find(
      (item) =>
        item.system?.featuretype === group.featuretype &&
        normalizeName(stripRatingPrefix(item.name)) === normalizeName(group.base)
    )
    const current = Math.max(0, Number(existing?.system?.points) || 0)
    const docKeys = [...group.docs.keys()].sort((a, b) => a - b)
    const targetLevels = docKeys.filter((level) => level > current)
    const isFlaw = group.featuretype === 'flaw'
    const subtitle = localize(
      group.featuretype === 'flaw' ? 'WOD5E_HUD.Store.Flaw' : 'WOD5E_HUD.Store.Merit',
      group.featuretype
    )

    const levels = targetLevels.map((level) => {
      const doc = group.docs.get(level)
      const data = cleanItemData(doc)
      data.name = group.base
      data.system = { ...(data.system ?? {}), points: level }
      const cost = isFlaw ? 0 : advantageCost(level - current)
      return {
        level,
        cost,
        free: cost === 0,
        data,
        description: doc.system?.description ?? '',
        selected: false
      }
    })
    if (levels[0]) levels[0].selected = true

    const fallbackDoc =
      group.docs.get(current) ?? group.docs.get(docKeys.at(-1) ?? current) ?? null
    const first = levels[0] ?? null
    const referenceDoc = first ? group.docs.get(first.level) : fallbackDoc
    if (!referenceDoc) continue

    const maxed = levels.length === 0
    const cost = first?.cost ?? 0
    const reason = reasonFor({ ...context, cost, maxed })
    const selectedLevel = levels.find((entry) => entry.selected)
    const selectedLevelValue = selectedLevel?.level ?? null
    const minimumLevel = levels[0]?.level ?? null
    const track = Array.from({ length: MAX_TRAIT }, (_, index) => {
      const level = index + 1
      const levelData = levels.find((entry) => entry.level === level)
      const owned = level <= current
      const locked = !owned && minimumLevel != null && level < minimumLevel
      const levelLabel = `${localize('WOD5E_HUD.Store.Level', 'Level')} ${level}`
      return {
        level,
        owned,
        available: Boolean(levelData),
        locked,
        pending: !owned && selectedLevelValue != null && level <= selectedLevelValue,
        selected: level === selectedLevelValue,
        cost: levelData?.cost ?? 0,
        free: Boolean(levelData?.free),
        label: locked
          ? `${levelLabel} · ${localize('WOD5E_HUD.Store.Locked', 'Locked')}`
          : `${levelLabel}${
              levelData
                ? ` · ${
                    levelData.free
                      ? localize('WOD5E_HUD.Store.Free', 'Free')
                      : `${levelData.cost} XP`
                  }`
                : ''
            }`
      }
    })
    const selectedCostLabel = selectedLevel
      ? selectedLevel.free
        ? localize('WOD5E_HUD.Store.Free', 'Free')
        : `${selectedLevel.cost} XP`
      : ''
    const data = first?.data ?? cleanItemData(referenceDoc)
    if (!first) {
      data.name = group.base
      data.system = { ...(data.system ?? {}), points: current }
    }

    const option = {
      id: `${isFlaw ? 'flaw' : 'advantage'}:${group.featuretype}:${group.key}`,
      type: isFlaw ? 'flaw' : 'advantage',
      key: group.key,
      label: group.base,
      subtitle,
      img: referenceDoc.img,
      current,
      next: first?.level ?? current,
      max: MAX_TRAIT,
      maxed,
      levels,
      track,
      selectedCostLabel,
      cost,
      free: isFlaw,
      fromPoints: current,
      toPoints: first?.level ?? current,
      existingItemId: existing?.id ?? null,
      sourceId: referenceDoc.id,
      sourceIds: [...group.docs.values()].map((doc) => doc.id),
      itemData: data,
      filterType: group.featuretype,
      filterCategory: null,
      searchText: normalizeName(`${group.base} ${subtitle}`),
      rowMeta: maxed
        ? `${subtitle} · ${localize('WOD5E_HUD.Store.MaxShort', 'Max.')}`
        : subtitle,
      preview: true,
      previewDescription: first?.description ?? referenceDoc.system?.description ?? '',
      source: referenceDoc.system?.source?.book
        ? `${referenceDoc.system.source.book} ${referenceDoc.system.source.page ?? ''}`.trim()
        : '',
      previewMeta: [
        subtitle,
        `${localize('WOD5E_HUD.Store.Target', 'Target')}: ${first?.level ?? current}`,
        referenceDoc.system?.source?.book
          ? `${referenceDoc.system.source.book} ${referenceDoc.system.source.page ?? ''}`.trim()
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

function powerItemOption({ actor, context, item, label, type }) {
  const level = Number(item.system?.level) || 0
  const cost = type === 'ritual' ? COSTS.ritual : COSTS.ceremony
  const owned = [...(actor.items ?? [])].some(
    (ownedItem) =>
      ownedItem.type === 'power' &&
      normalizeName(stripRatingPrefix(ownedItem.name)) === normalizeName(label)
  )
  const requiredDiscipline = type === 'ritual' ? 'sorcery' : 'oblivion'
  const requiredLevel = level
  const requiredValue = Number(actor.system?.disciplines?.[requiredDiscipline]?.value) || 0
  const requiredLabel = localize(
    type === 'ritual' ? 'WOD5E.VTM.BloodSorcery' : 'WOD5E.VTM.Oblivion',
    requiredDiscipline
  )
  const prerequisiteMet = requiredValue >= requiredLevel
  const reason =
    reasonFor({ ...context, cost, owned }) ||
    (!prerequisiteMet
      ? `${localize(
          'WOD5E_HUD.Store.RequiresDisciplineLevel',
          'Requires discipline level'
        )} ${requiredLabel} ${requiredLevel}.`
      : '')
  const itemData = cleanItemData(item)
  itemData.name = label
  const typeLabel = localize(
    type === 'ritual' ? 'WOD5E_HUD.Store.Ritual' : 'WOD5E_HUD.Store.Ceremony',
    type
  )

  return {
    id: `${type}:${item.id}`,
    type,
    key: item.id,
    sourceId: item.id,
    label,
    subtitle: typeLabel,
    img: item.img,
    level,
    dots: level > 0 ? makeDots(level) : null,
    cost,
    free: false,
    maxed: false,
    filterType: `level:${level}`,
    filterCategory: null,
    searchText: normalizeName(`${label} ${typeLabel}`),
    rowMeta: `${typeLabel} · ${cost} XP`,
    preview: true,
    previewDescription: item.system?.description ?? '',
    previewMeta: [
      typeLabel,
      `${localize('WOD5E_HUD.Store.Level', 'Level')} ${level}`,
      `${localize('WOD5E_HUD.Store.Requires', 'Requires')} ${requiredLabel} ${requiredLevel}`,
      item.system?.source?.book
        ? `${item.system.source.book} ${item.system.source.page ?? ''}`.trim()
        : ''
    ].filter(Boolean),
    itemData,
    available: !reason,
    reason
  }
}

function groupByLevel(options, type) {
  const groups = new Map()
  const perLevel = type === 'ritual' ? COSTS.ritual : COSTS.ceremony
  const countLabel = localize(
    type === 'ritual' ? 'WOD5E_HUD.Store.Rituals' : 'WOD5E_HUD.Store.Ceremonies',
    type
  )
  const requiredLabel = localize(
    type === 'ritual' ? 'WOD5E.VTM.BloodSorcery' : 'WOD5E.VTM.Oblivion',
    type
  )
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
    .map((group) => {
      const level = Number(group.id.slice(6))
      return {
        ...group,
        meta: `${group.options.length} ${countLabel} · ${perLevel} XP · ${localize(
          'WOD5E_HUD.Store.Requires',
          'Requires'
        )} ${requiredLabel} ${level}`,
        options: group.options.sort((a, b) => a.label.localeCompare(b.label))
      }
    })
}

function ritualsGroups(actor, packData, context) {
  if (!packData) return []
  const options = uniqueItems(packData.rituals).map(({ item, label }) =>
    powerItemOption({ actor, context, item, label, type: 'ritual' })
  )
  return groupByLevel(options, 'ritual')
}

function ceremoniesGroups(actor, packData, context) {
  if (!packData) return []
  const options = uniqueItems(packData.ceremonies).map(({ item, label }) =>
    powerItemOption({ actor, context, item, label, type: 'ceremony' })
  )
  return groupByLevel(options, 'ceremony')
}

function equipmentGroups(actor, packData, context, type) {
  if (!packData) return []
  const typeLabel = localize(EQUIPMENT_TYPE_KEYS[type] ?? type, type)
  const options = uniqueItems(packData.equipment[type] ?? []).map(({ item, label }) => {
    const dots = ratingDots(item.name)
    const cost = 0
    const free = true
    const resourceLevel = dots
    const itemData = cleanItemData(item)
    itemData.name = label
    const folder = folderLabel(packData.folders, item.folder, typeLabel)
    const category =
      type === 'weapon'
        ? equipmentCategory(packData.folders, item.folder, typeLabel)
        : folder || typeLabel
    const weaponType = type === 'weapon' ? weaponTypeFor(packData.folders, item) : ''
    const weaponTypeLabel = weaponType
      ? localize(WEAPON_TYPE_KEYS[weaponType] ?? weaponType, weaponType)
      : ''
    const armorValue =
      type === 'armor' && Number(item.system?.armorvalue) > 0
        ? `${localize('WOD5E_HUD.Store.ArmorValue', 'Armor')} ${item.system.armorvalue}`
        : ''
    const filterType = type
    const filterCategory = type === 'weapon' ? weaponType : normalizeName(folder) || type
    const groupKey = type === 'weapon' ? normalizeName(category) || typeLabel : filterCategory
    const groupLabel = type === 'weapon' ? category : folder || typeLabel
    const subtitle =
      type === 'weapon'
        ? folder || category
        : [weaponTypeLabel, armorValue].filter(Boolean).join(' · ')
    const level = type === 'weapon' || type === 'armor' ? dots : null
    const resourceLabel = `${localize(
      'WOD5E_HUD.Store.Resources',
      'Resources'
    )} ${resourceLevel}`
    const levelLabel = dots ? `${localize('WOD5E_HUD.Store.Level', 'Level')} ${dots}` : ''
    const rowMeta = [subtitle, levelLabel, resourceLabel].filter(Boolean).join(' · ')
    const reason = !context.owner
      ? localize('WOD5E_HUD.Store.NotOwner', 'Only the actor owner can buy.')
      : Number(context.resources) < resourceLevel
        ? `${localize(
            'WOD5E_HUD.Store.RequiresResources',
            'Requires Resources'
          )} ${resourceLevel}.`
        : ''
    const meta = [
      typeLabel,
      weaponTypeLabel,
      armorValue,
      category,
      folder,
      resourceLabel,
      item.system?.source?.book
        ? `${item.system.source.book} ${item.system.source.page ?? ''}`.trim()
        : ''
    ].filter(Boolean)

    return {
      id: `${type}:${item.id}`,
      type,
      key: item.id,
      sourceId: item.id,
      label,
      subtitle,
      img: item.img,
      level,
      dots: dots > 0 ? makeDots(dots) : null,
      cost,
      free,
      payment: 'resources',
      resourceLevel,
      maxed: false,
      filterType,
      filterCategory,
      groupKey,
      groupLabel,
      rowMeta,
      searchText: normalizeName(
        `${label} ${category} ${folder} ${weaponTypeLabel} ${armorValue}`
      ),
      preview: true,
      previewCost: resourceLabel,
      previewDescription: item.system?.description ?? '',
      previewMeta: meta,
      itemData,
      available: !reason,
      reason
    }
  })

  const groups = new Map()
  for (const option of options) {
    const groupKey = option.groupKey || option.filterType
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

function bloodPotencyOption(actor, context) {
  const potency = Math.max(0, Number(actor.system?.blood?.potency) || 0)
  const potencyMax = Math.max(0, bloodPotencyMax(actor))
  const canBuy = potency < potencyMax
  const selectedTarget = canBuy ? Math.min(potency + 1, potencyMax) : potency
  const selectedCost = bloodPotencyCost(potency, selectedTarget)
  const reason = reasonFor({ ...context, cost: selectedCost, maxed: !canBuy })

  const levels = []
  for (let level = potency + 1; level <= potencyMax; level += 1) {
    levels.push({
      level,
      cost: bloodPotencyCost(potency, level),
      free: false,
      data: null
    })
  }

  const trackMax = Math.max(potencyMax, potency)
  const levelLabel = (level) => `${localize('WOD5E_HUD.Store.Level', 'Level')} ${level}`
  const track = Array.from({ length: trackMax }, (_, index) => {
    const level = index + 1
    const owned = level <= potency
    const available = !owned && level <= potencyMax
    const levelCost = bloodPotencyCost(potency, level)
    return {
      level,
      owned,
      available,
      locked: false,
      pending: !owned && canBuy && level <= selectedTarget,
      selected: !owned && level === selectedTarget,
      cost: levelCost,
      free: false,
      label: owned
        ? `${levelLabel(level)} · ${localize('WOD5E_HUD.Store.Owned', 'Already owned.')}`
        : available
          ? `${levelLabel(level)} · ${levelCost} XP`
          : levelLabel(level)
    }
  })

  const selectedLevel = levels.find((entry) => entry.level === selectedTarget)
  return {
    id: 'bloodPotency',
    type: 'bloodPotency',
    key: 'bloodPotency',
    label: localize('WOD5E_HUD.Store.BloodPotency', 'Blood Potency'),
    current: potency,
    next: selectedTarget,
    max: potencyMax,
    maxed: !canBuy,
    levels,
    track,
    selectedCostLabel: selectedLevel ? `${selectedLevel.cost} XP` : '',
    progressLabel: canBuy
      ? `${potency} → ${selectedTarget} / ${potencyMax}`
      : `${localize('WOD5E_HUD.Store.MaxShort', 'Max.')} ${potency}/${potencyMax}`,
    cost: selectedCost,
    free: false,
    path: 'system.blood.potency',
    filterType: 'bloodPotency',
    filterCategory: null,
    searchText: normalizeName(localize('WOD5E_HUD.Store.BloodPotency', 'Blood Potency')),
    preview: false,
    available: !reason,
    reason
  }
}

function flatOptions(groups) {
  return groups.flatMap((group) => group.options)
}

export async function buildCatalog(actor) {
  const xp = remainingXP(actor)
  const owner = canEditActor(actor)
  const clanInfo = storeClanInfo(actor)
  const context = { owner, xp, resources: actorResources(actor) }
  const packData = await loadSourceData(selectSource())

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
  const allFeatures = featureGroups(actor, packData, context)
  const features = allFeatures.filter((group) => group.id !== 'flaw')
  const flaws = allFeatures.filter((group) => group.id === 'flaw')
  const rituals = ritualsGroups(actor, packData, context)
  const ceremonies = ceremoniesGroups(actor, packData, context)
  const weapons = equipmentGroups(actor, packData, context, 'weapon')
  const armor = equipmentGroups(actor, packData, context, 'armor')
  const gear = equipmentGroups(actor, packData, context, 'gear')
  const bloodPotency = bloodPotencyOption(actor, context)

  return {
    xp,
    resources: context.resources,
    owner,
    clan: clanInfo,
    pack: packData?.pack ?? null,
    sourceKind: packData?.kind ?? 'world',
    sourceItems: packData?.documents ?? [],
    sourceFolders: packData?.folders ?? [],
    traits: { attributes, skills },
    bloodPotency,
    disciplines,
    features,
    flaws,
    rituals,
    ceremonies,
    weapons,
    armor,
    gear,
    powers,
    options: [
      ...flatOptions(attributes),
      ...flatOptions(skills),
      bloodPotency,
      ...disciplines,
      ...disciplines.flatMap((discipline) => discipline.powers ?? []),
      ...flatOptions(features),
      ...flatOptions(flaws),
      ...flatOptions(rituals),
      ...flatOptions(ceremonies),
      ...flatOptions(weapons),
      ...flatOptions(armor),
      ...flatOptions(gear)
    ]
  }
}

export function invalidateCatalogCache(scope = 'all') {
  if (scope === 'world') {
    sourceCache.delete('world')
    return
  }
  sourceCache.clear()
}
