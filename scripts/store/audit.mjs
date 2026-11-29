import { localize } from '../core/utils.mjs'

const OBSERVER = 2
const POWER_LEVEL_MAX = 5
const FEATURE_LEVEL_MAX = 5

const DISCIPLINE_FOLDERS = [
  ['animalism', ['animalismo', 'animalism']],
  ['auspex', ['auspicio', 'auspex']],
  ['celerity', ['celeridade', 'celerity']],
  ['dominate', ['dominacao', 'dominate']],
  ['fortitude', ['fortitude']],
  ['obfuscate', ['ofuscacao', 'obfuscate']],
  ['oblivion', ['oblivio', 'oblivion']],
  ['potence', ['potencia', 'potence']],
  ['presence', ['presenca', 'presence']],
  ['protean', ['proteanismo', 'protean']],
  ['sorcery', ['feiticariadesangue', 'bloodsorcery', 'sorcery']],
  ['alchemy', ['alguimia', 'alchemy', 'thinbloodalchemy']],
  ['rituals', ['rituais', 'rituals']],
  ['ceremonies', ['cerimonias', 'ceremonies']]
]

const EQUIPMENT_TYPES = new Set(['weapon', 'armor', 'gear', 'drive'])
const POWER_DISCIPLINES = new Set([
  'alchemy',
  'animalism',
  'auspex',
  'celerity',
  'ceremonies',
  'dominate',
  'fortitude',
  'oblivion',
  'obfuscate',
  'potence',
  'presence',
  'protean',
  'rituals',
  'sorcery'
])

function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

function ratingDots(name) {
  const match = String(name ?? '').match(/^\s*([●○◐◑◒◓•·]+)/)
  if (!match) return 0
  return (match[1].match(/[●◐◑◒◓•]/g) ?? []).length
}

function text(key, fallback, values = {}) {
  let message = localize(key, fallback)
  for (const [name, value] of Object.entries(values)) {
    message = message.replaceAll(`{${name}}`, String(value))
  }
  return message
}

function isVisibleToPlayers(item) {
  const ownership = item.ownership ?? {}
  const defaultLevel = Number(ownership.default ?? 0)
  if (defaultLevel >= OBSERVER) return true
  return Object.entries(ownership).some(
    ([key, value]) => key !== 'default' && Number(value) >= OBSERVER
  )
}

function folderPath(folders, folderId) {
  const names = []
  const folderMap = new Map((folders ? [...folders] : []).map((folder) => [folder.id, folder]))
  let current = folderId?.id ?? folderId
  while (current) {
    const folder = folderMap.get(current)
    if (!folder) break
    names.unshift(folder.name)
    current = folder.folder?.id ?? folder.folder
  }
  return names
}

function disciplineFromFolder(folders, item) {
  const text = normalize(folderPath(folders, item.folder).join(' '))
  for (const [key, names] of DISCIPLINE_FOLDERS) {
    if (names.some((name) => text.includes(name))) return key
  }
  return ''
}

function issue(item, code, severity, message) {
  return {
    code,
    codeLabel: localize(`WOD5E_HUD.Store.IssueCode.${code}`, code),
    severity,
    message,
    itemId: item._id ?? item.id ?? '',
    itemName: item.name ?? '',
    itemType: item.type ?? '',
    img: item.img ?? '',
    folder: item.folder?.id ?? item.folder ?? ''
  }
}

export function auditCatalog(catalog) {
  const items = catalog?.sourceItems ?? []
  const issues = []
  const duplicates = new Map()

  const add = (item, code, severity, message) => {
    issues.push(issue(item, code, severity, message))
  }

  for (const item of items) {
    const system = item.system ?? {}
    const name = String(item.name ?? '').trim()
    const dots = ratingDots(name)
    const type = item.type ?? ''

    if (!name) {
      add(
        item,
        'missing-name',
        'error',
        text('WOD5E_HUD.Store.Issue.MissingName', 'Item has no name.')
      )
    }

    if (!item.img) {
      add(
        item,
        'missing-image',
        'warning',
        text('WOD5E_HUD.Store.Issue.MissingImage', 'Item has no image.')
      )
    }

    if (!item.folder) {
      add(
        item,
        'missing-folder',
        'info',
        text('WOD5E_HUD.Store.Issue.MissingFolder', 'Item is not in a folder.')
      )
    }

    if (catalog.sourceKind === 'world' && !isVisibleToPlayers(item)) {
      add(
        item,
        'hidden-from-players',
        'warning',
        text(
          'WOD5E_HUD.Store.Issue.HiddenFromPlayers',
          'Item is hidden from players and will not appear in their store.'
        )
      )
    }

    if (type === 'feature') {
      const featuretype = system.featuretype
      if (!['merit', 'flaw'].includes(featuretype)) {
        add(
          item,
          'feature-type',
          'error',
          text(
            'WOD5E_HUD.Store.Issue.FeatureType',
            'Feature has an invalid feature type ({type}).',
            { type: featuretype ?? '—' }
          )
        )
      }
      const points = Number(system.points) || 0
      if (points <= 0 || points > FEATURE_LEVEL_MAX) {
        add(
          item,
          'feature-points',
          'error',
          text(
            'WOD5E_HUD.Store.Issue.FeaturePoints',
            'Feature has invalid points ({points}).',
            { points: points || '—' }
          )
        )
      } else if (dots && dots !== points) {
        add(
          item,
          'feature-dots',
          'warning',
          text(
            'WOD5E_HUD.Store.Issue.FeatureDots',
            'Name dots ({dots}) do not match points ({points}).',
            { dots, points }
          )
        )
      }
    }

    if (type === 'power') {
      const discipline = system.discipline
      const expected = disciplineFromFolder(catalog.sourceFolders, item)
      if (expected && discipline && expected !== discipline) {
        add(
          item,
          'power-folder',
          'warning',
          text(
            'WOD5E_HUD.Store.Issue.PowerFolder',
            'The folder indicates {expected}, but the power is set to {discipline}.',
            { expected, discipline }
          )
        )
      }
      if (!POWER_DISCIPLINES.has(discipline)) {
        add(
          item,
          'power-discipline',
          'error',
          text(
            'WOD5E_HUD.Store.Issue.PowerDiscipline',
            'Power has an invalid discipline ({discipline}).',
            { discipline: discipline ?? '—' }
          )
        )
      }
      const level = Number(system.level) || 0
      const isRitual = discipline === 'rituals' || discipline === 'ceremonies'
      if ((!level && !isRitual) || level > POWER_LEVEL_MAX) {
        add(
          item,
          'power-level',
          'error',
          text('WOD5E_HUD.Store.Issue.PowerLevel', 'Power has an invalid level ({level}).', {
            level: level || '—'
          })
        )
      } else if (dots && level && dots !== level) {
        add(
          item,
          'power-dots',
          'warning',
          text(
            'WOD5E_HUD.Store.Issue.PowerDots',
            'Name dots ({dots}) do not match level ({level}).',
            { dots, level }
          )
        )
      }
    }

    if (EQUIPMENT_TYPES.has(type)) {
      if (
        type === 'weapon' &&
        !['melee', 'ranged', 'supernatural'].includes(system.weaponType)
      ) {
        add(
          item,
          'weapon-type',
          'info',
          text(
            'WOD5E_HUD.Store.Issue.WeaponType',
            'Weapon has no valid weapon type; the store will treat it as melee.'
          )
        )
      }
      if (type === 'armor' && !(Number(system.armorvalue) > 0)) {
        add(
          item,
          'armor-value',
          'info',
          text('WOD5E_HUD.Store.Issue.ArmorValue', 'Armor has no protection value.')
        )
      }
    }

    const key = [
      type,
      normalize(name),
      system.discipline ?? '',
      system.level ?? system.points ?? ''
    ].join(':')
    if (!duplicates.has(key)) duplicates.set(key, [])
    duplicates.get(key).push(item)
  }

  for (const group of duplicates.values()) {
    if (group.length < 2) continue
    for (const item of group) {
      add(
        item,
        'duplicate',
        'warning',
        text(
          'WOD5E_HUD.Store.Issue.Duplicate',
          'Item appears more than once in the store catalog.'
        )
      )
    }
  }

  return issues.sort(
    (a, b) =>
      a.itemName.localeCompare(b.itemName) ||
      a.severity.localeCompare(b.severity) ||
      a.code.localeCompare(b.code)
  )
}
