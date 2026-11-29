import { getSetting, localize } from '../core/utils.mjs'
import { buildCatalog, invalidateCatalogCache } from '../store/catalog.mjs'
import { auditCatalog } from '../store/audit.mjs'
import { STORE_TYPE_KEYS, storeTypeLabel } from '../store/labels.mjs'
import {
  approveStoreRequest,
  isGMOnline,
  pendingStoreRequests,
  rejectStoreRequest,
  requestStorePurchase,
  storeRequestKey
} from '../store/requests.mjs'
import {
  COSTS,
  dependentTransactions,
  formatUndoWindow,
  getTransactions,
  manualExperienceRevertInfo,
  refundInfo,
  remainingXP,
  revertInfo
} from '../store/rules.mjs'
import {
  cascadeRefund,
  clearTransactions,
  purchase,
  purchasePower,
  purchaseSpecialty,
  refund,
  revertExternalChange,
  revertManualExperience
} from '../store/transactions.mjs'

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api

const NAVIGATION = [
  {
    id: 'traits',
    label: 'WOD5E_HUD.Store.Nav.Traits',
    icon: 'fa-solid fa-hand-fist'
  },
  {
    id: 'powers',
    label: 'WOD5E_HUD.Store.Nav.Powers',
    icon: 'fa-solid fa-droplet',
    tabs: [
      {
        id: 'disciplines',
        label: 'WOD5E_HUD.Store.Nav.Disciplines',
        icon: 'fa-solid fa-book'
      },
      { id: 'rituals', label: 'WOD5E_HUD.Store.Nav.Rituals', icon: 'fa-solid fa-scroll' },
      { id: 'ceremonies', label: 'WOD5E_HUD.Store.Nav.Ceremonies', icon: 'fa-solid fa-skull' }
    ]
  },
  {
    id: 'advantages',
    label: 'WOD5E_HUD.Store.Nav.Features',
    icon: 'fa-solid fa-gem'
  },
  {
    id: 'flaws',
    label: 'WOD5E_HUD.Store.Nav.Flaws',
    icon: 'fa-solid fa-heart-crack'
  },
  {
    id: 'items',
    label: 'WOD5E_HUD.Store.Nav.Items',
    icon: 'fa-solid fa-box-open'
  },
  {
    id: 'transactions',
    label: 'WOD5E_HUD.Store.Nav.Transactions',
    icon: 'fa-solid fa-clock-rotate-left'
  }
]

const EQUIPMENT_TYPE_OPTIONS = [
  { id: 'weapon', label: 'WOD5E_HUD.Store.Nav.Weapons' },
  { id: 'armor', label: 'WOD5E_HUD.Store.Nav.Armor' },
  { id: 'gear', label: 'WOD5E_HUD.Store.Nav.Gear' }
]

const PENDING_NAV = {
  id: 'pending',
  label: 'WOD5E_HUD.Store.Nav.Pending',
  icon: 'fa-solid fa-hourglass-half',
  gmOnly: true
}

const INCONSISTENCIES_NAV = {
  id: 'inconsistencies',
  label: 'WOD5E_HUD.Store.Nav.Inconsistencies',
  icon: 'fa-solid fa-triangle-exclamation',
  gmOnly: true
}

const STORE_DIALOG_CLASSES = ['wod5e', 'wod-store-dialog']

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ESCAPES[char])
}

function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

function formatDate(timestamp) {
  try {
    return new Date(Number(timestamp)).toLocaleString(game.i18n.lang)
  } catch {
    return ''
  }
}

function transactionLevelLabel(actor, transaction) {
  const level = (value) => `${localize('WOD5E_HUD.Store.Level', 'Level')} ${value}`
  const progress = (from, to) => (from != null && to != null ? `${level(from)} → ${to}` : '')

  if (
    ['attribute', 'skill', 'discipline', 'bloodPotency', 'humanity'].includes(transaction.type)
  ) {
    return progress(transaction.from, transaction.to)
  }
  if (transaction.type === 'advantage' || transaction.type === 'flaw') {
    return progress(transaction.fromPoints, transaction.toPoints)
  }
  if (
    ['ritual', 'ceremony', 'formula', 'weapon', 'armor', 'gear', 'power'].includes(
      transaction.type
    )
  ) {
    const item = actor.items?.get?.(transaction.itemId ?? transaction.powerItemId) ?? null
    const rating = item?.name?.match(/^\s*[●○◐◑◒◓•·]+/)?.[0] ?? ''
    const dots = (rating.match(/[●◐◑◒◓•]/g) ?? []).length
    const value = Number(
      transaction.level ?? item?.system?.level ?? transaction.resourceLevel ?? dots
    )
    if (!Number.isFinite(value) || value <= 0) return ''
    return level(value)
  }
  return ''
}

function manualXPTransactions(actor, linkedIds) {
  const experiences = Array.isArray(actor.system?.experiences) ? actor.system.experiences : []
  const manualLabel = localize('WOD5E_HUD.Store.ManualEntry', 'Manual entry')
  const storePrefix = localize('WOD5E_HUD.Store.PurchaseEntry', 'Store: {label}')
    .replace('{label}', '')
    .trim()
  return experiences
    .filter(
      (entry) =>
        entry?.id &&
        Number(entry.value) < 0 &&
        entry.source !== 'wod5e-hud' &&
        !String(entry.name ?? '')
          .trim()
          .startsWith(storePrefix) &&
        !linkedIds.has(entry.id)
    )
    .map((entry) => ({
      id: `manual:${entry.id}`,
      manual: true,
      manualEntryId: entry.id,
      type: 'manual',
      key: entry.id,
      label: String(entry.name ?? '').trim() || manualLabel,
      cost: Math.abs(Number(entry.value) || 0),
      payment: 'xp',
      userName: manualLabel,
      timestamp: Number(entry.timestamp) || 0,
      refunded: false
    }))
}

const CONFIRM_ICONS = {
  attribute: 'fa-hand-fist',
  skill: 'fa-dice-d20',
  discipline: 'fa-droplet',
  disciplinePower: 'fa-wand-sparkles',
  advantage: 'fa-gem',
  flaw: 'fa-heart-crack',
  ritual: 'fa-scroll',
  ceremony: 'fa-skull',
  weapon: 'fa-gun',
  armor: 'fa-shield-halved',
  gear: 'fa-box-open',
  bloodPotency: 'fa-droplet',
  humanity: 'fa-heart-pulse',
  manual: 'fa-pen'
}

function confirmIconHtml(option) {
  if (option.img) {
    return `<img class="wod-store-confirm-icon-img" src="${escapeHtml(option.img)}" alt="" />`
  }
  const icon = CONFIRM_ICONS[option.type] ?? 'fa-bag-shopping'
  return `<i class="fa-solid ${icon}"></i>`
}

function confirmLevelParts(option, discipline = null) {
  const parts = []
  const isFeature = ['advantage', 'flaw'].includes(option.type)
  const current = discipline
    ? discipline.current
    : isFeature
      ? (option.fromPoints ?? option.current)
      : option.current
  const target = discipline
    ? discipline.next
    : isFeature
      ? (option.toPoints ?? option.next)
      : option.next
  const level = option.level

  if (current != null && target != null && Number(current) !== Number(target)) {
    parts.push({
      label: localize('WOD5E_HUD.Store.CurrentLevel', 'Current level'),
      value: current
    })
    parts.push({
      label: localize('WOD5E_HUD.Store.NewLevel', 'New level'),
      value: target
    })
  } else if (target != null) {
    parts.push({ label: localize('WOD5E_HUD.Store.Level', 'Level'), value: target })
  } else if (level != null) {
    parts.push({ label: localize('WOD5E_HUD.Store.Level', 'Level'), value: level })
  }

  if (discipline && level != null) {
    parts.push({
      label: localize('WOD5E_HUD.Store.PowerLevel', 'Power level'),
      value: level
    })
  }
  return parts
}

function confirmCostLabel(option) {
  if (option.payment === 'resources') {
    return `${localize('WOD5E_HUD.Store.Resources', 'Resources')} ${option.resourceLevel ?? 0}`
  }
  if (option.free) return localize('WOD5E_HUD.Store.Free', 'Free')
  return `${Number(option.cost) || 0} XP`
}

function confirmContentHtml(option, { discipline = null, subtitle = null } = {}) {
  const description =
    option.previewDescription ||
    option.description ||
    option.itemData?.system?.description ||
    ''
  const levels = confirmLevelParts(option, discipline)
  const subtitleText = subtitle ?? option.subtitle ?? ''

  return `
    <div class="wod-store-confirm">
      <div class="wod-store-confirm-head">
        <span class="wod-store-confirm-icon">${confirmIconHtml(option)}</span>
        <div class="wod-store-confirm-title">
          <strong>${escapeHtml(option.label)}</strong>
          ${subtitleText ? `<small>${escapeHtml(subtitleText)}</small>` : ''}
        </div>
      </div>
      ${
        levels.length
          ? `<div class="wod-store-confirm-levels">${levels
              .map(
                (entry) =>
                  `<span><small>${escapeHtml(entry.label)}</small><strong>${escapeHtml(
                    entry.value
                  )}</strong></span>`
              )
              .join('')}</div>`
          : ''
      }
      ${description ? `<div class="wod-store-confirm-description">${description}</div>` : ''}
      <div class="wod-store-confirm-cost">
        <span>${localize('WOD5E_HUD.Store.Cost', 'Cost')}</span>
        <strong>${escapeHtml(confirmCostLabel(option))}</strong>
      </div>
    </div>`
}

function navEntry(id) {
  return NAVIGATION.find((entry) => entry.id === id) ?? NAVIGATION[0]
}

function navTabs(id) {
  return navEntry(id).tabs ?? []
}

function emptyCatalog(actor) {
  return {
    xp: remainingXP(actor),
    resources: 0,
    owner: false,
    clan: { clan: '', keys: [], caitiff: false },
    pack: null,
    traits: { attributes: [], skills: [] },
    bloodPotency: null,
    disciplines: [],
    features: [],
    flaws: [],
    rituals: [],
    ceremonies: [],
    weapons: [],
    armor: [],
    gear: [],
    powers: new Map(),
    options: []
  }
}

export class Wod5eStoreApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    tag: 'div',
    id: 'wod5e-hud-store',
    classes: ['wod-store-app'],
    window: {
      icon: 'fa-solid fa-store',
      title: 'WOD5E_HUD.Store.Title',
      resizable: true
    },
    position: {
      width: 1000,
      height: 690
    }
  }

  static PARTS = {
    main: {
      template: 'modules/wod5e-hud/templates/store.hbs'
    }
  }

  constructor({ actor, onChange, ...options } = {}) {
    super(options)
    this.actor = actor
    this.onChange = onChange ?? (() => {})
    this.activeNav = 'traits'
    this.activeSub = null
    this.filterStates = new Map()
    this._catalog = null
    this._options = new Map()
    this._issues = []
    this._verificationDone = false
    this._verificationAt = 0
    this._busy = false
    this._filterTimer = null
    this._descriptionTimer = null
    this._descriptionPopover = null
  }

  #currentTabs() {
    return navTabs(this.activeNav)
  }

  #panelFor(catalog) {
    const nav = this.activeNav
    const sub = this.activeSub
    if (nav === 'traits') {
      return {
        kind: 'sheet',
        attributes: catalog.traits.attributes,
        skills: catalog.traits.skills,
        bloodPotency: catalog.bloodPotency
      }
    }
    if (nav === 'powers') {
      if (sub === 'disciplines') {
        return { kind: 'disciplines', disciplines: catalog.disciplines }
      }
      if (sub === 'rituals') return { kind: 'cardGroups', groups: catalog.rituals }
      return { kind: 'cardGroups', groups: catalog.ceremonies }
    }
    if (nav === 'advantages') return { kind: 'cardGroups', groups: catalog.features }
    if (nav === 'flaws') return { kind: 'cardGroups', groups: catalog.flaws }
    if (nav === 'items') {
      return {
        kind: 'rows',
        groups: [...catalog.weapons, ...catalog.armor, ...catalog.gear]
      }
    }
    if (nav === 'pending') return { kind: 'pending' }
    if (nav === 'inconsistencies') return { kind: 'inconsistencies' }
    return { kind: 'transactions' }
  }

  #filterKey() {
    return `${this.activeNav}:${this.activeSub ?? ''}`
  }

  #filterState() {
    const key = this.#filterKey()
    if (!this.filterStates.has(key)) {
      this.filterStates.set(key, { search: '', facets: {} })
    }
    return this.filterStates.get(key)
  }

  #panelOptions(panel) {
    if (panel.kind === 'inconsistencies' || panel.kind === 'pending') return []
    if (panel.kind === 'sheet') {
      return [
        ...panel.attributes.flatMap((group) => group.options),
        ...panel.skills.flatMap((group) => group.options),
        panel.bloodPotency
      ].filter(Boolean)
    }
    if (panel.kind === 'disciplines') {
      return panel.disciplines.flatMap((discipline) => discipline.powers ?? [])
    }
    if (panel.kind === 'rows' || panel.kind === 'cardGroups') {
      return panel.groups.flatMap((group) => group.options)
    }
    return []
  }

  #facetValue(option, facetId) {
    if (!option) return ''
    if (facetId === 'type') return option.type ?? ''
    if (facetId === 'category') return option.groupLabel || option.filterCategory || ''
    if (facetId === 'level') {
      return option.level ?? option.fromPoints ?? option.current ?? ''
    }
    if (facetId === 'resources') return option.resourceLevel ?? ''
    if (facetId === 'available') return option.available ? 'yes' : 'no'
    if (facetId === 'owned') {
      return option.owned ||
        Number(option.current) > 0 ||
        Number(option.fromPoints) > 0 ||
        option.maxed
        ? 'yes'
        : 'no'
    }
    if (facetId === 'clan') return option.filterType ?? ''
    return ''
  }

  #facetLabel(facetId, value, option) {
    if (facetId === 'type') return storeTypeLabel(value)
    if (facetId === 'category') {
      if (value === 'physical') return localize('WOD5E_HUD.Store.Physical', 'Physical')
      if (value === 'social') return localize('WOD5E_HUD.Store.Social', 'Social')
      if (value === 'mental') return localize('WOD5E_HUD.Store.Mental', 'Mental')
      return option?.groupLabel || option?.filterCategory || value
    }
    if (facetId === 'level') return `${localize('WOD5E_HUD.Store.Level', 'Level')} ${value}`
    if (facetId === 'resources') {
      return `${localize('WOD5E_HUD.Store.Resources', 'Resources')} ${value}`
    }
    if (facetId === 'available') {
      return value === 'yes'
        ? localize('WOD5E_HUD.Store.Available', 'Available')
        : localize('WOD5E_HUD.Store.NotAvailable', 'Unavailable')
    }
    if (facetId === 'owned') {
      return value === 'yes'
        ? localize('WOD5E_HUD.Store.OwnedYes', 'Owned')
        : localize('WOD5E_HUD.Store.NotOwned', 'Not owned')
    }
    if (facetId === 'clan') {
      return value === 'clan'
        ? localize('WOD5E_HUD.Store.ClanDiscipline', 'Clan')
        : localize('WOD5E_HUD.Store.OtherDisciplines', 'Other')
    }
    if (facetId === 'status') {
      return value === 'refunded'
        ? localize('WOD5E_HUD.Store.Refunded', 'Refunded')
        : localize('WOD5E_HUD.Store.Active', 'Active')
    }
    return String(value)
  }

  #buildFilterFacets(panel) {
    const state = this.#filterState()
    const facets = new Map()

    const add = (id, value, label) => {
      if (value === null || value === undefined || value === '') return
      const key = String(value)
      if (!facets.has(id)) facets.set(id, new Map())
      const options = facets.get(id)
      if (!options.has(key)) options.set(key, { value: key, label: String(label), count: 0 })
      options.get(key).count += 1
    }

    const ids =
      panel.kind === 'sheet'
        ? ['type', 'category', 'level', 'available', 'owned']
        : panel.kind === 'disciplines'
          ? ['level', 'available', 'owned']
          : panel.kind === 'rows'
            ? ['advantages', 'flaws'].includes(this.activeNav)
              ? ['available', 'owned']
              : ['type', 'category', 'level', 'resources', 'available', 'owned']
            : panel.kind === 'cardGroups'
              ? ['advantages', 'flaws'].includes(this.activeNav)
                ? ['type', 'category', 'level', 'available', 'owned']
                : ['level', 'available', 'owned']
              : []

    for (const option of this.#panelOptions(panel)) {
      for (const id of ids) {
        const value = this.#facetValue(option, id)
        add(id, value, this.#facetLabel(id, value, option))
      }
    }

    if (panel.kind === 'disciplines') {
      for (const discipline of panel.disciplines) {
        add(
          'clan',
          discipline.filterType,
          this.#facetLabel('clan', discipline.filterType, discipline)
        )
      }
    }

    if (panel.kind === 'inconsistencies') {
      for (const entry of this._issues ?? []) {
        add(
          'severity',
          entry.severity,
          localize(`WOD5E_HUD.Store.Severity.${entry.severity}`, entry.severity)
        )
        add('code', entry.code, entry.codeLabel ?? entry.code)
        add('type', entry.itemType, storeTypeLabel(entry.itemType))
      }
    }

    if (panel.kind === 'transactions') {
      for (const transaction of this._transactions ?? []) {
        add(
          'status',
          transaction.refunded ? 'refunded' : 'active',
          this.#facetLabel('status', transaction.refunded ? 'refunded' : 'active')
        )
        add('type', transaction.type, storeTypeLabel(transaction.type))
        add('user', transaction.userName, transaction.userName)
      }
    }

    for (const [id, selected] of Object.entries(state.facets)) {
      const facet = facets.get(id)
      if (!facet) {
        delete state.facets[id]
        continue
      }
      for (const value of [...selected]) {
        if (!facet.has(value)) selected.delete(value)
      }
      if (!selected.size) delete state.facets[id]
    }

    const labels = {
      type: 'WOD5E_HUD.Store.FilterType',
      category: 'WOD5E_HUD.Store.FilterCategory',
      level: 'WOD5E_HUD.Store.Level',
      resources: 'WOD5E_HUD.Store.Resources',
      available: 'WOD5E_HUD.Store.FilterAvailability',
      owned: 'WOD5E_HUD.Store.FilterOwned',
      clan: 'WOD5E_HUD.Store.FilterCategory',
      status: 'WOD5E_HUD.Store.FilterStatus',
      user: 'WOD5E_HUD.Store.FilterUser',
      severity: 'WOD5E_HUD.Store.FilterSeverity',
      code: 'WOD5E_HUD.Store.FilterIssue'
    }

    return [...facets.entries()]
      .map(([id, options]) => ({
        id,
        label: localize(labels[id] ?? id, id),
        options: [...options.values()]
          .sort((a, b) =>
            id === 'level' ? Number(a.value) - Number(b.value) : a.label.localeCompare(b.label)
          )
          .map((option) => ({
            ...option,
            checked: state.facets[id]?.has(option.value) ?? false
          }))
      }))
      .filter((facet) => facet.options.length > 1)
  }

  #matchesFacetValues(values, facets) {
    for (const [id, selected] of Object.entries(facets)) {
      if (!selected?.size) continue
      if (!selected.has(String(values[id] ?? ''))) return false
    }
    return true
  }

  #matchesOption(option, text, facets) {
    if (!option) return false
    if (text && !(option.searchText ?? '').includes(text)) return false
    return this.#matchesFacetValues(
      Object.fromEntries(
        ['type', 'category', 'level', 'available', 'owned', 'clan'].map((id) => [
          id,
          this.#facetValue(option, id)
        ])
      ),
      facets
    )
  }

  #panelResultCount(panel) {
    if (panel.kind === 'inconsistencies') return this._issues?.length ?? 0
    if (panel.kind === 'pending') return this._pendingDisplay?.length ?? 0
    if (panel.kind === 'disciplines') {
      return panel.disciplines.reduce(
        (total, discipline) => total + (discipline.powers?.length ?? 0),
        0
      )
    }
    if (panel.kind === 'transactions') return this._transactions?.length ?? 0
    return this.#panelOptions(panel).length
  }

  invalidateVerification() {
    this._issues = []
    this._verificationDone = false
    this._verificationAt = 0
  }

  async #verifyIssues() {
    if (!game.user?.isGM || this._busy) return
    this._busy = true
    try {
      this._issues = auditCatalog(this._catalog)
      this._verificationDone = true
      this._verificationAt = Date.now()
      await this.render(true)
    } catch (error) {
      console.error('WOD5E HUD | inconsistency audit failed', error)
      ui.notifications?.error?.(error.message)
    } finally {
      this._busy = false
    }
  }

  #optionRequestKey(option) {
    const key =
      option.type === 'disciplinePower' && option.raisesDiscipline
        ? `power:${option.id}`
        : `option:${option.id}`
    return storeRequestKey(this.actor?.id ?? '', key)
  }

  async _prepareContext() {
    const data = await super._prepareContext()
    const actor = this.actor
    if (!actor) return { ...data, empty: true }
    const isGM = Boolean(game.user?.isGM)
    const gmOnline = isGM || isGMOnline()
    const allPending = pendingStoreRequests()
    const actorPending = allPending.filter(
      (request) => request.actorId === actor.id && request.userId === game.user?.id
    )
    const pendingKeys = new Set(actorPending.map((request) => request.key))

    let catalog
    let catalogError = false
    try {
      catalog = await buildCatalog(actor)
    } catch (error) {
      console.error('WOD5E HUD | failed to build store catalog', error)
      catalogError = true
      catalog = emptyCatalog(actor)
    }

    this._catalog = catalog
    const issues = isGM ? (this._issues ?? []) : []
    const issuesByItem = new Map()
    for (const entry of issues) {
      if (!issuesByItem.has(entry.itemId)) issuesByItem.set(entry.itemId, [])
      issuesByItem.get(entry.itemId).push(entry)
    }
    this._options.clear()
    for (const option of catalog.options) {
      if (!option.rowMeta) {
        const meta = [option.subtitle]
        if (option.level) {
          meta.push(`${localize('WOD5E_HUD.Store.Level', 'Level')} ${option.level}`)
        }
        if (option.progressLabel) meta.push(option.progressLabel)
        if (option.free) meta.push(localize('WOD5E_HUD.Store.Free', 'Free'))
        else if (option.maxed) meta.push('—')
        else meta.push(`${option.cost} XP`)
        option.rowMeta = meta.filter(Boolean).join(' · ')
      }

      if (option.type === 'disciplinePower' && option.available) {
        option.buyTooltip = option.raisesDiscipline
          ? `${localize(
              'WOD5E_HUD.Store.RaiseDisciplineTo',
              'Raise discipline to'
            )} ${option.disciplineNext} · ${option.cost} XP`
          : `${localize('WOD5E_HUD.Store.Buy', 'Buy')} · ${option.cost} XP`
      } else {
        option.buyTooltip = option.maxed
          ? localize('WOD5E_HUD.Store.MaxLevel', 'Maximum level reached.')
          : option.available
            ? `${option.free ? localize('WOD5E_HUD.Store.Add', 'Add') : localize('WOD5E_HUD.Store.Buy', 'Buy')}${
                option.free ? '' : ` · ${option.cost} XP`
              }`
            : option.reason || localize('WOD5E_HUD.Store.Unavailable', 'Unavailable.')
      }
      const sourceIds = option.sourceIds ?? (option.sourceId ? [option.sourceId] : [])
      const itemIssues = sourceIds.flatMap((id) => issuesByItem.get(id) ?? [])
      if (itemIssues.length) {
        option.issueCount = itemIssues.length
        option.issueSeverity = itemIssues.some((entry) => entry.severity === 'error')
          ? 'error'
          : itemIssues.some((entry) => entry.severity === 'warning')
            ? 'warning'
            : 'info'
        option.issueTooltip = `${itemIssues.length} ${localize(
          'WOD5E_HUD.Store.Nav.Inconsistencies',
          'inconsistencies'
        )}`
      }
      this._options.set(option.id, option)
    }

    if (!isGM) {
      for (const option of catalog.options) {
        if (option.payment !== 'resources') continue
        if (!gmOnline) {
          option.available = false
          option.reason = localize('WOD5E_HUD.Store.GMOffline', 'No GM is online.')
          option.buyTooltip = option.reason
        } else if (pendingKeys.has(this.#optionRequestKey(option))) {
          option.pendingApproval = true
          option.available = false
          option.reason = localize(
            'WOD5E_HUD.Store.AwaitingApproval',
            'Waiting for GM approval.'
          )
          option.buyTooltip = option.reason
        }
      }
    }

    const storeEnabled = Boolean(getSetting('storeEnabled', true))
    if (!storeEnabled) {
      for (const option of catalog.options) {
        option.available = false
        option.reason = localize('WOD5E_HUD.Store.Disabled', 'The store is disabled by the GM.')
        option.buyTooltip = option.reason
      }
    }

    const canBuySpecialty = Boolean(
      catalog.owner && storeEnabled && catalog.xp >= COSTS.specialty
    )
    const specialtyLabel = localize('WOD5E_HUD.Store.AddSpecialty', 'Add specialty')
    const specialtyRequiresSkill = localize(
      'WOD5E_HUD.Store.SpecialtyRequiresSkill',
      'Requires at least one skill dot.'
    )
    for (const group of catalog.traits.skills) {
      for (const option of group.options) {
        const hasSkill = Number(option.current) > 0
        option.specialty = true
        option.specialtyAvailable = canBuySpecialty && hasSkill
        option.specialtyTooltip = hasSkill
          ? `${specialtyLabel} · ${COSTS.specialty} XP`
          : `${specialtyLabel} · ${specialtyRequiresSkill}`
      }
    }

    if (!navTabs(this.activeNav).some((tab) => tab.id === this.activeSub)) {
      this.activeSub = navTabs(this.activeNav)[0]?.id ?? null
    }
    const tabs = this.#currentTabs().map((tab) => ({
      ...tab,
      active: tab.id === this.activeSub
    }))
    const pendingDisplay = isGM
      ? allPending.map((request) => ({
          ...request,
          date: formatDate(request.createdAt),
          typeLabel: storeTypeLabel(request.type),
          costLabel:
            request.payment === 'resources'
              ? `${localize('WOD5E_HUD.Store.Resources', 'Resources')} ${
                  request.resourceLevel ?? 0
                }`
              : Number(request.cost) > 0
                ? `${Number(request.cost)} XP`
                : localize('WOD5E_HUD.Store.Free', 'Free')
        }))
      : []
    this._pendingDisplay = pendingDisplay
    const navigationEntries = isGM
      ? [...NAVIGATION, PENDING_NAV, INCONSISTENCIES_NAV]
      : NAVIGATION
    const navigation = navigationEntries.map((entry) => ({
      ...entry,
      active: entry.id === this.activeNav,
      count:
        entry.id === 'pending'
          ? pendingDisplay.length
          : entry.id === 'inconsistencies'
            ? issues.length
            : 0
    }))

    const issueGroups = []
    const issueGroupsMap = new Map()
    for (const entry of issues) {
      const key = entry.itemId || `${entry.itemName}:${entry.itemType}`
      if (!issueGroupsMap.has(key)) {
        issueGroupsMap.set(key, {
          itemId: entry.itemId,
          itemName: entry.itemName,
          itemType: entry.itemType,
          img: entry.img,
          typeLabel: storeTypeLabel(entry.itemType),
          severity: 'info',
          severityLabel: localize('WOD5E_HUD.Store.Severity.info', 'Info'),
          codes: new Set(),
          issues: []
        })
      }
      const group = issueGroupsMap.get(key)
      group.issues.push(entry)
      group.codes.add(entry.code)
      if (entry.severity === 'error') {
        group.severity = 'error'
        group.severityLabel = localize('WOD5E_HUD.Store.Severity.error', 'Error')
      } else if (entry.severity === 'warning' && group.severity !== 'error') {
        group.severity = 'warning'
        group.severityLabel = localize('WOD5E_HUD.Store.Severity.warning', 'Warning')
      }
    }
    for (const group of issueGroupsMap.values()) {
      group.codes = [...group.codes].join(' ')
      group.count = group.issues.length
      group.code = group.issues[0]?.code ?? ''
      issueGroups.push(group)
    }
    issueGroups.sort(
      (a, b) =>
        ({ error: 0, warning: 1, info: 2 })[a.severity] -
          { error: 0, warning: 1, info: 2 }[b.severity] || a.itemName.localeCompare(b.itemName)
    )

    const verificationDone = Boolean(isGM && this._verificationDone)
    const issueSummary = {
      error: issues.filter((entry) => entry.severity === 'error').length,
      warning: issues.filter((entry) => entry.severity === 'warning').length,
      info: issues.filter((entry) => entry.severity === 'info').length
    }

    const panel = this.#panelFor(catalog)

    const storeTransactions = getTransactions(actor)
    const linkedXPEntries = new Set(
      storeTransactions.map((transaction) => transaction.xpEntryId).filter(Boolean)
    )
    const manualRevert = manualExperienceRevertInfo(actor)
    const transactions = [...storeTransactions, ...manualXPTransactions(actor, linkedXPEntries)]
      .sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0))
      .map((transaction) => {
        const cost = Number(transaction.cost) || 0
        const manual = Boolean(transaction.manual)
        const external = Boolean(transaction.external)
        const info = manual
          ? { allowed: false, canCascade: false, reason: '', externalHint: '' }
          : refundInfo(actor, transaction)
        const revert = manual ? { allowed: false, reason: '' } : revertInfo(actor, transaction)
        return {
          ...transaction,
          manual,
          external,
          date: formatDate(transaction.timestamp),
          refundDate: transaction.refundedAt ? formatDate(transaction.refundedAt) : '',
          typeLabel: localize(
            STORE_TYPE_KEYS[transaction.type] ?? STORE_TYPE_KEYS.attribute,
            transaction.type
          ),
          statusLabel: external
            ? localize('WOD5E_HUD.Store.ExternalRecorded', 'Recorded')
            : transaction.refunded
              ? localize('WOD5E_HUD.Store.Refunded', 'Refunded')
              : localize('WOD5E_HUD.Store.Active', 'Active'),
          costLabel: external
            ? `${localize('WOD5E_HUD.Store.ExternalChange', 'External change')} · 0 XP`
            : transaction.payment === 'resources'
              ? `${localize('WOD5E_HUD.Store.Resources', 'Resources')} ${
                  transaction.resourceLevel ?? 0
                }`
              : transaction.free || cost <= 0
                ? localize('WOD5E_HUD.Store.Free', 'Free')
                : `${cost} XP`,
          canUndo: !manual && !external && info.allowed,
          canCascade: !manual && !external && info.canCascade,
          canRevert: external && revert.allowed,
          revertReason: external ? revert.reason : '',
          canRevertManual: manual && manualRevert.allowed,
          revertManualReason: manual ? manualRevert.reason : '',
          levelLabel: transactionLevelLabel(actor, transaction),
          externalHint: external
            ? localize(
                'WOD5E_HUD.Store.ExternalChangeHint',
                'This entry records a change made outside the store.'
              )
            : (info.externalHint ?? ''),
          refundReason:
            transaction.refunded || external || manual
              ? ''
              : info.canCascade
                ? localize(
                    'WOD5E_HUD.Store.CascadeHint',
                    'Refund this purchase and all later purchases of the same trait.'
                  )
                : info.allowed
                  ? ''
                  : info.reason
        }
      })

    this._transactions = transactions
    this._panel = panel
    this._panelKind = panel.kind
    const filterState = this.#filterState()
    const filterFacets = this.#buildFilterFacets(panel)
    this._facetDefinitions = filterFacets
    const activeFilterCount = Object.values(filterState.facets).reduce(
      (total, selected) => total + (selected?.size ?? 0),
      0
    )

    const generation =
      actor.system?.headers?.generation ?? actor.system?.blood?.generation ?? ''
    const potency = Number(actor.system?.blood?.potency) || 0
    const humanity = Number(actor.system?.humanity?.value) || 0
    const showSheet = panel.kind === 'sheet'
    const showDisciplines = panel.kind === 'disciplines'
    const showGroups = panel.kind === 'rows'
    const showCardGroups = panel.kind === 'cardGroups'
    const singleCardGroups =
      panel.kind === 'cardGroups' && ['advantages', 'flaws'].includes(this.activeNav)
    const showTransactions = panel.kind === 'transactions'

    return {
      ...data,
      empty: false,
      actor: {
        id: actor.id,
        name: actor.name,
        img: actor.img,
        clan: catalog.clan?.clan ?? '',
        generation: String(generation ?? ''),
        potency,
        humanity
      },
      xp: catalog.xp,
      resources: catalog.resources ?? 0,
      storeEnabled,
      isGM,
      catalogError,
      navigation,
      currentTabs: tabs,
      showSubtabs: tabs.length > 0,
      activeNav: this.activeNav,
      activeSub: this.activeSub,
      showSheet,
      showDisciplines,
      showGroups,
      showCardGroups,
      singleCardGroups,
      showTransactions,
      showPending: panel.kind === 'pending',
      pendingRequests: pendingDisplay,
      showInconsistencies: panel.kind === 'inconsistencies',
      issueGroups,
      issueCount: issues.length,
      verificationDone,
      verificationTime: this._verificationAt ? formatDate(this._verificationAt) : '',
      issueSummary,
      gmOnline,
      showGmOfflineNotice: !isGM && !gmOnline && this.activeNav === 'items',
      disciplines: catalog.disciplines,
      showSearch: true,
      showFilter: filterFacets.length > 0,
      filterFacets,
      activeFilterCount,
      resultCount: this.#panelResultCount(panel),
      searchText: filterState.search,
      traits: catalog.traits,
      bloodPotency: catalog.bloodPotency,
      currentGroups: panel.kind === 'rows' || panel.kind === 'cardGroups' ? panel.groups : [],
      transactions,
      undoWindow: formatUndoWindow()
    }
  }

  async _onRender() {
    await super._onRender()
    const element = this.element
    if (!element) return
    this.#hideDescription()

    element.querySelectorAll('[data-store-nav]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        const id = button.dataset.storeNav
        if (id === this.activeNav) return
        this.activeNav = id
        this.activeSub = navTabs(id)[0]?.id ?? null
        await this.render(true)
      })
    })

    element.querySelectorAll('[data-store-subtab]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        const id = button.dataset.storeSubtab
        if (id === this.activeSub) return
        this.activeSub = id
        await this.render(true)
      })
    })

    element.querySelectorAll('[data-store-action]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        if (button.disabled) return
        const action = button.dataset.storeAction
        if (action === 'buy') await this.#buy(button.dataset.optionId)
        if (action === 'specialty') await this.#buySpecialty(button.dataset.skillId)
        if (action === 'preview') await this.#openOptionItem(button.dataset.optionId)
        if (action === 'refund') await this.#refund(button.dataset.transactionId)
        if (action === 'cascade-refund') {
          await this.#cascadeRefund(button.dataset.transactionId)
        }
        if (action === 'revert-external') {
          await this.#revertExternal(button.dataset.transactionId)
        }
        if (action === 'revert-manual') {
          await this.#revertManual(button.dataset.transactionId)
        }
        if (action === 'clear-transactions') await this.#clearTransactions()
        if (action === 'approve-request') await this.#approveRequest(button.dataset.requestId)
        if (action === 'reject-request') await this.#rejectRequest(button.dataset.requestId)
        if (action === 'verify-issues') await this.#verifyIssues()
        if (action === 'open-item') await this.#openItem(button.dataset.itemId)
        if (action === 'refresh') {
          invalidateCatalogCache()
          this.invalidateVerification()
          await this.render(true)
        }
      })
    })

    element.querySelectorAll('[data-store-row]').forEach((row) => {
      row.addEventListener('dblclick', (event) => {
        if (
          event.target.closest('button, input, select, textarea, a, [data-store-level-dot]')
        ) {
          return
        }
        event.preventDefault()
        this.#buy(row.dataset.optionId)
      })
    })

    element.querySelectorAll('[data-store-level-dot]').forEach((dot) => {
      dot.addEventListener('click', (event) => {
        event.preventDefault()
        if (dot.disabled) return
        this.#updateOptionLevel(dot)
      })
    })

    const state = this.#filterState()
    const search = element.querySelector('[data-store-search]')
    if (search) {
      search.value = state.search
      search.addEventListener('input', () => {
        state.search = search.value
        clearTimeout(this._filterTimer)
        this._filterTimer = setTimeout(() => this.#applyFilters(), 40)
      })
    }

    const filterToggle = element.querySelector('[data-store-filter-toggle]')
    const filterPanel = element.querySelector('[data-store-filter-panel]')
    filterToggle?.addEventListener('click', (event) => {
      event.preventDefault()
      if (!filterPanel) return
      filterPanel.hidden = !filterPanel.hidden
      filterToggle.classList.toggle('is-open', !filterPanel.hidden)
    })

    element.querySelectorAll('[data-store-facet]').forEach((input) => {
      input.addEventListener('change', () => {
        const id = input.dataset.storeFacet
        const value = input.value
        const selected = state.facets[id] ?? new Set()
        if (input.checked) selected.add(value)
        else selected.delete(value)
        if (selected.size) state.facets[id] = selected
        else delete state.facets[id]
        this.#applyFilters()
      })
    })

    element.querySelector('[data-store-clear-filters]')?.addEventListener('click', (event) => {
      event.preventDefault()
      this.#clearFilters()
    })

    element.querySelector('[data-store-active-filters]')?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-store-remove-facet]')
      if (!button) return
      event.preventDefault()
      const id = button.dataset.storeRemoveFacet
      const value = button.dataset.value
      const selected = state.facets[id]
      if (selected) {
        selected.delete(value)
        if (!selected.size) delete state.facets[id]
      }
      const input = [...element.querySelectorAll('[data-store-facet]')].find(
        (candidate) => candidate.dataset.storeFacet === id && candidate.value === value
      )
      if (input) input.checked = false
      this.#applyFilters()
    })

    this.#cacheFilterData()
    this.#applyFilters()
    this.#setupTitleMarquees()
    this.#setupDescriptionPopovers()
    element
      .querySelector('[data-store-panel-body]')
      ?.addEventListener('scroll', () => this.#hideDescription(), { passive: true })
    element.addEventListener('mouseleave', () => this.#hideDescription())
  }

  #setupDescriptionPopovers() {
    const anchors = this.element?.querySelectorAll('[data-store-description-anchor]')
    if (!anchors) return

    for (const anchor of anchors) {
      if (anchor.dataset.descriptionReady) continue
      anchor.dataset.descriptionReady = 'true'

      const show = () => {
        this.#hideDescription()
        this._descriptionTimer = setTimeout(() => this.#showDescription(anchor), 350)
      }
      const hide = () => this.#hideDescription()

      anchor.addEventListener('mouseenter', show)
      anchor.addEventListener('mouseleave', hide)
      anchor.addEventListener('focus', show)
      anchor.addEventListener('blur', hide)
    }
  }

  #showDescription(anchor) {
    this.#hideDescription()
    const title = anchor.dataset.storeDescriptionTitle ?? ''
    const text = anchor.dataset.storeDescriptionText ?? ''
    if (!text) return

    const popover = document.createElement('div')
    popover.className = 'wod-store-description-popover'
    const heading = document.createElement('strong')
    heading.textContent = title
    const body = document.createElement('p')
    body.textContent = text
    popover.append(heading, body)
    document.body.append(popover)

    const rect = anchor.getBoundingClientRect()
    const margin = 10
    const width = Math.min(320, window.innerWidth - margin * 2)
    popover.style.width = `${width}px`
    const height = popover.offsetHeight
    const actualWidth = popover.offsetWidth
    const left = Math.min(Math.max(margin, rect.left), window.innerWidth - actualWidth - margin)
    let top = rect.bottom + 8
    if (top + height > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - height - 8)
    }
    popover.style.left = `${left}px`
    popover.style.top = `${top}px`
    this._descriptionPopover = popover
  }

  #hideDescription() {
    clearTimeout(this._descriptionTimer)
    this._descriptionTimer = null
    this._descriptionPopover?.remove()
    this._descriptionPopover = null
  }

  #setupTitleMarquees() {
    const titles = this.element?.querySelectorAll(
      '.wod-store-row-name > strong, .wod-store-issue-title > strong, .wod-store-request-body > strong, .wod-store-transaction-main > strong'
    )
    if (!titles) return

    for (const title of titles) {
      const host = title.parentElement
      if (!host || host.dataset.marqueeReady) continue
      host.dataset.marqueeReady = 'true'
      title.title = title.textContent.trim()
      let timer = null

      const stop = () => {
        clearTimeout(timer)
        timer = null
        title.classList.remove('is-marquee')
        title.style.removeProperty('--marquee-distance')
        title.style.removeProperty('--marquee-duration')
      }

      host.addEventListener('mouseenter', () => {
        stop()
        if (title.scrollWidth <= title.clientWidth) return
        timer = setTimeout(() => {
          const distance = title.scrollWidth - title.clientWidth
          title.style.setProperty('--marquee-distance', `-${distance}px`)
          title.style.setProperty('--marquee-duration', `${Math.max(2.5, distance / 35)}s`)
          title.classList.add('is-marquee')
        }, 700)
      })

      host.addEventListener('mouseleave', stop)
    }
  }

  #clearFilters() {
    const state = this.#filterState()
    state.search = ''
    state.facets = {}
    const search = this.element?.querySelector('[data-store-search]')
    if (search) search.value = ''
    this.element
      ?.querySelectorAll('[data-store-facet]')
      .forEach((input) => (input.checked = false))
    this.#applyFilters()
  }

  #cacheFilterData() {
    const body = this.element?.querySelector('[data-store-panel-body]')
    if (!body) return

    this._filterRows = [...body.querySelectorAll('[data-store-row]')].map((row) => ({
      el: row,
      option: this._options.get(row.dataset.optionId) ?? null,
      search: row.dataset.search ?? ''
    }))

    this._filterCards = [...body.querySelectorAll('[data-discipline-card]')].map((card) => ({
      el: card,
      option: this._options.get(card.dataset.optionId) ?? null,
      head: card.querySelector('[data-discipline-head]'),
      powers: [...card.querySelectorAll('[data-store-row]')].map((row) => ({
        el: row,
        option: this._options.get(row.dataset.optionId) ?? null,
        search: row.dataset.search ?? ''
      }))
    }))

    this._filterTransactions = [...body.querySelectorAll('.wod-store-transaction')].map(
      (transaction) => ({
        el: transaction,
        search: transaction.dataset.search ?? '',
        type: transaction.dataset.filterType ?? '',
        status: transaction.dataset.filterStatus ?? '',
        user: transaction.dataset.filterUser ?? ''
      })
    )

    this._filterIssues = [...body.querySelectorAll('[data-store-issue]')].map((entry) => ({
      el: entry,
      search: entry.dataset.search ?? '',
      severity: entry.dataset.severity ?? '',
      codes: (entry.dataset.code ?? '').split(/\s+/).filter(Boolean),
      type: entry.dataset.filterType ?? ''
    }))

    this._filterPending = [...body.querySelectorAll('[data-store-request]')].map((entry) => ({
      el: entry,
      search: entry.dataset.search ?? ''
    }))
  }

  #applyFilters() {
    const body = this.element?.querySelector('[data-store-panel-body]')
    if (!body) return

    const state = this.#filterState()
    const text = normalizeText(state.search)
    let visible = 0

    if (this._panelKind === 'disciplines') {
      for (const card of this._filterCards ?? []) {
        const cardFacets = state.facets.clan ? { clan: state.facets.clan } : {}
        const cardMatches =
          card.option && this.#matchesFacetValues({ clan: card.option.filterType }, cardFacets)
        const headText = normalizeText(card.option?.searchText ?? '')
        const headMatchesSearch = !text || headText.includes(text)
        let visiblePowers = 0

        for (const power of card.powers) {
          const show =
            cardMatches &&
            this.#matchesOption(power.option, headMatchesSearch ? '' : text, state.facets)
          power.el.classList.toggle('is-hidden', !show)
          if (show) visiblePowers += 1
        }

        const filtering =
          Boolean(text) || Object.values(state.facets).some((selected) => selected?.size)
        for (const group of card.el.querySelectorAll('[data-discipline-group]')) {
          const hasVisible = [...group.querySelectorAll('[data-store-row]')].some(
            (row) => !row.classList.contains('is-hidden')
          )
          group.classList.toggle('is-hidden', filtering && !hasVisible)
        }

        const showCard = Boolean(cardMatches && (headMatchesSearch || visiblePowers > 0))
        card.el.classList.toggle('is-hidden', !showCard)
        visible += visiblePowers
      }
    } else if (this._panelKind === 'pending') {
      for (const entry of this._filterPending ?? []) {
        const show = !text || normalizeText(entry.search).includes(text)
        entry.el.classList.toggle('is-hidden', !show)
        if (show) visible += 1
      }
    } else if (this._panelKind === 'inconsistencies') {
      for (const entry of this._filterIssues ?? []) {
        const matchesText = !text || normalizeText(entry.search).includes(text)
        const selectedCodes = state.facets.code
        const codeMatches =
          !selectedCodes?.size || entry.codes.some((code) => selectedCodes.has(code))
        const show =
          matchesText &&
          codeMatches &&
          this.#matchesFacetValues(
            {
              severity: entry.severity,
              type: entry.type
            },
            state.facets
          )
        entry.el.classList.toggle('is-hidden', !show)
        if (show) visible += 1
      }
    } else if (this._panelKind === 'transactions') {
      for (const transaction of this._filterTransactions ?? []) {
        const matchesText = !text || normalizeText(transaction.search).includes(text)
        const show =
          matchesText &&
          this.#matchesFacetValues(
            {
              status: transaction.status,
              type: transaction.type,
              user: transaction.user
            },
            state.facets
          )
        transaction.el.classList.toggle('is-hidden', !show)
        if (show) visible += 1
      }
    } else {
      for (const row of this._filterRows ?? []) {
        const show = this.#matchesOption(row.option, text, state.facets)
        row.el.classList.toggle('is-hidden', !show)
        if (show) visible += 1
      }

      for (const section of body.querySelectorAll('[data-store-section]')) {
        const hasVisible = [...section.querySelectorAll('[data-store-row]')].some(
          (row) => !row.classList.contains('is-hidden')
        )
        section.classList.toggle('is-hidden', !hasVisible)
      }

      for (const block of body.querySelectorAll('[data-store-block]')) {
        const hasVisible = [...block.querySelectorAll('[data-store-row]')].some(
          (row) => !row.classList.contains('is-hidden')
        )
        block.classList.toggle('is-hidden', !hasVisible)
      }
    }

    const empty = body.querySelector('[data-store-no-results]')
    if (empty) {
      empty.classList.toggle(
        'is-hidden',
        visible > 0 || this._panelKind === 'pending' || this._panelKind === 'inconsistencies'
      )
    }

    this.#updateFilterChrome(visible)
  }

  #updateFilterChrome(visible) {
    const state = this.#filterState()
    const count = this.element?.querySelector('[data-store-result-count]')
    if (count) count.textContent = String(visible)

    const toggle = this.element?.querySelector('[data-store-filter-toggle]')
    if (toggle) {
      const total = Object.values(state.facets).reduce(
        (sum, selected) => sum + (selected?.size ?? 0),
        0
      )
      let badge = toggle.querySelector('[data-store-filter-count]')
      if (total > 0) {
        if (!badge) {
          badge = document.createElement('strong')
          badge.dataset.storeFilterCount = ''
          toggle.append(badge)
        }
        badge.textContent = String(total)
      } else {
        badge?.remove()
      }
    }

    const chips = this.element?.querySelector('[data-store-active-filters]')
    if (!chips) return
    chips.replaceChildren()

    for (const facet of this._facetDefinitions ?? []) {
      const selected = state.facets[facet.id]
      if (!selected?.size) continue
      for (const value of selected) {
        const option = facet.options.find((entry) => entry.value === value)
        const chip = document.createElement('span')
        chip.className = 'wod-store-active-filter'
        const label = document.createElement('span')
        label.textContent = option?.label ?? value
        const remove = document.createElement('button')
        remove.type = 'button'
        remove.textContent = '×'
        remove.dataset.storeRemoveFacet = facet.id
        remove.dataset.value = value
        remove.setAttribute('aria-label', `Remove ${label.textContent}`)
        chip.append(label, remove)
        chips.append(chip)
      }
    }
  }

  #updateOptionLevel(control) {
    const option = this._options.get(control.dataset.optionId)
    if (!option) return
    const level = Number(control.dataset.level)
    const levelData = (option.levels ?? []).find((entry) => entry.level === level)
    if (!levelData) return

    option.next = level
    option.toPoints = level
    option.cost = levelData.cost
    option.free = levelData.free
    if (levelData.data) option.itemData = levelData.data
    option.selectedCostLabel = levelData.free
      ? localize('WOD5E_HUD.Store.Free', 'Free')
      : `${levelData.cost} XP`
    if (levelData.description !== undefined) {
      option.previewDescription = levelData.description
    }
    option.previewMeta = [
      option.subtitle,
      `${localize('WOD5E_HUD.Store.Target', 'Target')}: ${level}`,
      option.source ?? ''
    ].filter(Boolean)

    const enabled = Boolean(getSetting('storeEnabled', true))
    const owner = Boolean(this._catalog?.owner)
    let reason = ''
    if (!owner) reason = localize('WOD5E_HUD.Store.NotOwner', 'Only the actor owner can buy.')
    else if (!enabled) {
      reason = localize('WOD5E_HUD.Store.Disabled', 'The store is disabled by the GM.')
    } else if (this._catalog.xp < option.cost) {
      reason = localize('WOD5E_HUD.Store.InsufficientXP', 'Not enough XP.')
    }
    option.available = !reason
    option.reason = reason
    option.buyTooltip = option.available
      ? `${option.free ? localize('WOD5E_HUD.Store.Add', 'Add') : localize('WOD5E_HUD.Store.Buy', 'Buy')}${
          option.free ? '' : ` · ${option.cost} XP`
        }`
      : reason

    const row = control.closest('[data-store-row]')
    const buy = row?.querySelector('[data-store-action="buy"]')
    if (buy) {
      buy.disabled = !option.available
      buy.dataset.tooltip = option.buyTooltip
      buy.title = option.buyTooltip
      buy.setAttribute('aria-label', option.buyTooltip)
    }
    if (row) {
      row.dataset.buyable = String(option.available)
      const current = Number(option.current) || 0
      row.querySelectorAll('[data-store-level-dot]').forEach((dot) => {
        const dotLevel = Number(dot.dataset.level)
        dot.classList.toggle('is-pending', dotLevel > current && dotLevel <= level)
        dot.classList.toggle('is-selected', dotLevel === level)
      })
      const price = row.querySelector('[data-store-level-price]')
      if (price) price.textContent = option.selectedCostLabel
    }
  }

  async #openItem(itemId) {
    if (!itemId) return
    let item = game.items?.get?.(itemId) ?? null
    if (!item) {
      const pack = [...(game.packs ?? [])].find(
        (candidate) => candidate.documentName === 'Item' && candidate.index?.has(itemId)
      )
      item = pack ? await pack.getDocument(itemId) : null
    }
    item?.sheet?.render(true)
  }

  async #openOptionItem(optionId) {
    const option = this._options.get(optionId)
    if (!option?.sourceId) return
    await this.#openItem(option.sourceId)
  }

  #option(id) {
    return this._options.get(id)
  }

  async #confirmPurchase(option) {
    const DialogV2 = foundry.applications?.api?.DialogV2
    if (!DialogV2?.confirm) return true

    const content = confirmContentHtml(option)

    return Boolean(
      await DialogV2.confirm({
        classes: STORE_DIALOG_CLASSES,
        window: { title: localize('WOD5E_HUD.Store.ConfirmTitle', 'Confirm purchase') },
        modal: true,
        rejectClose: false,
        content,
        yes: {
          label: localize(
            option.free ? 'WOD5E_HUD.Store.Add' : 'WOD5E_HUD.Store.Buy',
            option.free ? 'Add' : 'Buy'
          ),
          default: true
        },
        no: { label: localize('WOD5E_HUD.Cancel', 'Cancel') }
      })
    )
  }

  async #confirmPowerRaise(power, discipline) {
    const DialogV2 = foundry.applications?.api?.DialogV2
    if (!DialogV2?.confirm) return true

    const content = confirmContentHtml(power, {
      discipline,
      subtitle: discipline.label
    })

    return Boolean(
      await DialogV2.confirm({
        classes: STORE_DIALOG_CLASSES,
        window: {
          title: localize('WOD5E_HUD.Store.RaiseDiscipline', 'Raise discipline')
        },
        modal: true,
        rejectClose: false,
        content,
        yes: { label: localize('WOD5E_HUD.Store.Buy', 'Buy'), default: true },
        no: { label: localize('WOD5E_HUD.Cancel', 'Cancel') }
      })
    )
  }

  #purchaseRequest(option) {
    if (option.type === 'disciplinePower') {
      if (option.raisesDiscipline) {
        const discipline = this._options.get(option.disciplineOptionId)
        return {
          payload: {
            kind: 'power-raise',
            disciplineId: discipline?.id ?? null,
            powerId: option.id
          },
          summary: {
            key: this.#optionRequestKey(option),
            label: `${discipline?.label ?? option.label} — ${option.label}`,
            type: 'power',
            cost: discipline?.cost ?? option.cost
          }
        }
      }
      return {
        payload: { kind: 'power', optionId: option.id },
        summary: {
          key: this.#optionRequestKey(option),
          label: option.label,
          type: 'power',
          cost: option.cost
        }
      }
    }

    const targetLevel = ['advantage', 'flaw'].includes(option.type)
      ? option.toPoints
      : ['attribute', 'skill', 'bloodPotency'].includes(option.type)
        ? option.next
        : null
    return {
      payload: { kind: 'purchase', optionId: option.id, targetLevel },
      summary: {
        key: this.#optionRequestKey(option),
        label:
          targetLevel != null
            ? `${option.label} — ${localize('WOD5E_HUD.Store.Level', 'Level')} ${targetLevel}`
            : option.label,
        type: option.type,
        cost: option.cost,
        payment: option.payment ?? 'xp',
        resourceLevel: option.resourceLevel ?? null
      }
    }
  }

  async #buy(optionId) {
    if (this._busy) return
    const option = this.#option(optionId)
    if (!option) return
    if (option.type === 'discipline') return
    if (!option.available) {
      if (option.reason) ui.notifications?.warn?.(option.reason)
      return
    }
    if (!getSetting('storeEnabled', true)) {
      ui.notifications?.warn?.(
        localize('WOD5E_HUD.Store.Disabled', 'The store is disabled by the GM.')
      )
      return
    }
    const isGM = Boolean(game.user?.isGM)
    const requiresApproval = !isGM && option.payment === 'resources'
    if (requiresApproval && !isGMOnline()) {
      ui.notifications?.warn?.(localize('WOD5E_HUD.Store.GMOffline', 'No GM is online.'))
      return
    }

    this._busy = true
    try {
      const request = this.#purchaseRequest(option)
      let confirmed = false
      if (option.type === 'disciplinePower' && option.raisesDiscipline) {
        const discipline = this._options.get(option.disciplineOptionId)
        if (!discipline) return
        confirmed = await this.#confirmPowerRaise(option, discipline)
      } else {
        confirmed = await this.#confirmPurchase(option)
      }
      if (!confirmed) return

      if (requiresApproval) {
        if (!request.payload?.optionId) return
        if (pendingStoreRequests().some((entry) => entry.key === request.summary.key)) {
          ui.notifications?.warn?.(
            localize('WOD5E_HUD.Store.AwaitingApproval', 'Waiting for GM approval.')
          )
          return
        }
        await requestStorePurchase(this.actor, request.payload, request.summary)
        ui.notifications?.info?.(
          localize(
            'WOD5E_HUD.Store.RequestSent',
            'Purchase request sent. Waiting for GM approval.'
          )
        )
        await this.render(true)
        return
      }

      if (option.type === 'disciplinePower') {
        if (option.raisesDiscipline) {
          const discipline = this._options.get(option.disciplineOptionId)
          if (!discipline) return
          await purchase(this.actor, discipline, { power: option })
        } else {
          await purchasePower(this.actor, option)
        }
      } else {
        await purchase(this.actor, option)
      }

      ui.notifications?.info?.(
        localize('WOD5E_HUD.Store.PurchaseSuccess', 'Purchase completed.')
      )
      await this.onChange()
      await this.render(true)
    } catch (error) {
      console.error('WOD5E HUD | store purchase failed', error)
      ui.notifications?.error?.(error.message)
    } finally {
      this._busy = false
    }
  }

  async #approveRequest(requestId) {
    if (!game.user?.isGM || this._busy) return
    this._busy = true
    try {
      await approveStoreRequest(requestId)
      ui.notifications?.info?.(
        localize('WOD5E_HUD.Store.RequestApproved', 'Purchase approved.')
      )
      await this.onChange()
      await this.render(true)
    } catch (error) {
      console.error('WOD5E HUD | request approval failed', error)
      ui.notifications?.error?.(error.message)
    } finally {
      this._busy = false
    }
  }

  async #rejectRequest(requestId) {
    if (!game.user?.isGM || this._busy) return
    this._busy = true
    try {
      await rejectStoreRequest(requestId)
      ui.notifications?.warn?.(
        localize('WOD5E_HUD.Store.RequestRejected', 'Purchase rejected.')
      )
      await this.render(true)
    } catch (error) {
      console.error('WOD5E HUD | request rejection failed', error)
      ui.notifications?.error?.(error.message)
    } finally {
      this._busy = false
    }
  }

  async #cascadeRefund(transactionId) {
    if (!game.user?.isGM || this._busy) return
    const transaction = getTransactions(this.actor).find((entry) => entry.id === transactionId)
    if (!transaction) return

    const dependents = dependentTransactions(this.actor, transaction)
    if (dependents.length === 0) return
    const info = refundInfo(this.actor, transaction)
    const total = dependents.reduce((sum, entry) => sum + (Number(entry.cost) || 0), 0)
    const items = dependents
      .map(
        (entry) =>
          `<li><span>${escapeHtml(entry.label)}</span><strong>${Number(entry.cost) || 0} XP</strong></li>`
      )
      .join('')

    const DialogV2 = foundry.applications?.api?.DialogV2
    if (!DialogV2?.confirm) return
    const confirmed = await DialogV2.confirm({
      classes: STORE_DIALOG_CLASSES,
      window: {
        title: localize('WOD5E_HUD.Store.CascadeTitle', 'Cascade refund')
      },
      modal: true,
      rejectClose: false,
      content: `
        <div class="wod-store-cascade">
          <p>${localize(
            'WOD5E_HUD.Store.CascadePrompt',
            'This will refund the selected purchase and every later purchase of the same trait.'
          )}</p>
          <ul>${items}</ul>
          <p><strong>${localize(
            'WOD5E_HUD.Store.CascadeTotal',
            'Total refunded'
          )}: ${total} XP</strong></p>
          ${
            info.externalHint
              ? `<p class="wod-store-external-warning">${escapeHtml(info.externalHint)}</p>`
              : ''
          }
        </div>`,
      yes: {
        label: localize('WOD5E_HUD.Store.CascadeConfirm', 'Refund all'),
        default: true
      },
      no: { label: localize('WOD5E_HUD.Cancel', 'Cancel') }
    })
    if (!confirmed) return

    this._busy = true
    try {
      const result = await cascadeRefund(this.actor, transaction)
      ui.notifications?.info?.(
        localize('WOD5E_HUD.Store.CascadeSuccess', 'Cascade refund completed.')
      )
      await this.onChange()
      await this.render(true)
      return result
    } catch (error) {
      console.error('WOD5E HUD | cascade refund failed', error)
      ui.notifications?.error?.(error.message)
    } finally {
      this._busy = false
    }
  }

  async #clearTransactions() {
    if (!game.user?.isGM || this._busy) return
    const DialogV2 = foundry.applications?.api?.DialogV2
    if (!DialogV2?.wait) return

    const action = await DialogV2.wait({
      classes: STORE_DIALOG_CLASSES,
      window: {
        title: localize('WOD5E_HUD.Store.ClearHistoryTitle', 'Clear transaction history')
      },
      content: `
        <div class="wod-store-clear">
          <p>${localize(
            'WOD5E_HUD.Store.ClearHistoryPrompt',
            'What do you want to remove from the history?'
          )}</p>
          <p class="wod-store-clear-warning">${localize(
            'WOD5E_HUD.Store.ClearWarning',
            'Only the history is removed, purchases, items and XP are kept. Removing everything cannot be undone.'
          )}</p>
        </div>`,
      buttons: [
        {
          action: 'refunded',
          label: localize('WOD5E_HUD.Store.ClearRefunded', 'Refunded')
        },
        {
          action: 'all',
          label: localize('WOD5E_HUD.Store.ClearAll', 'All')
        },
        {
          action: 'cancel',
          label: localize('WOD5E_HUD.Cancel', 'Cancel'),
          default: true
        }
      ]
    })

    if (!action || action === 'cancel') return

    this._busy = true
    try {
      await clearTransactions(this.actor, action)
      ui.notifications?.info?.(
        localize('WOD5E_HUD.Store.ClearHistorySuccess', 'Transaction history cleared.')
      )
      await this.onChange()
      await this.render(true)
    } catch (error) {
      console.error('WOD5E HUD | clear transactions failed', error)
      ui.notifications?.error?.(error.message)
    } finally {
      this._busy = false
    }
  }

  async #buySpecialty(skillKey) {
    if (!skillKey || this._busy) return
    const DialogV2 = foundry.applications?.api?.DialogV2
    if (!DialogV2?.input) return

    const skills = globalThis.WOD5E?.Skills?.getList?.({}) ?? {}
    const definition = skills[skillKey]
    if (!definition) return
    const skillLabel = definition.displayName ?? localize(definition.label, skillKey)

    const content = `
      <div class="form-group">
        <label>${localize('WOD5E_HUD.Store.Skill', 'Skill')}</label>
        <div class="wod-store-skill-name">${escapeHtml(skillLabel)}</div>
      </div>
      <div class="form-group">
        <label>${localize('WOD5E_HUD.Store.SpecialtyName', 'Specialty name')}</label>
        <input name="name" id="name" type="text" autofocus />
      </div>
      <p class="wod-store-dialog-cost">${localize(
        'WOD5E_HUD.Store.Cost',
        'Cost'
      )}: <strong>${COSTS.specialty} XP</strong></p>`

    const result = await DialogV2.input({
      classes: STORE_DIALOG_CLASSES,
      window: { title: localize('WOD5E_HUD.Store.NewSpecialty', 'New specialty') },
      content,
      ok: { label: localize('WOD5E_HUD.Store.Confirm', 'Confirm') },
      buttons: [
        {
          action: 'cancel',
          label: localize('WOD5E_HUD.Cancel', 'Cancel'),
          type: 'button'
        }
      ]
    })

    if (result === 'cancel' || !result?.name?.trim()) return

    const name = result.name.trim()
    this._busy = true
    try {
      await purchaseSpecialty(this.actor, skillKey, name)
      ui.notifications?.info?.(
        localize('WOD5E_HUD.Store.PurchaseSuccess', 'Purchase completed.')
      )
      await this.onChange()
      await this.render(true)
    } catch (error) {
      console.error('WOD5E HUD | specialty purchase failed', error)
      ui.notifications?.error?.(error.message)
    } finally {
      this._busy = false
    }
  }

  async #revertManual(transactionId) {
    if (this._busy) return
    const transaction = (this._transactions ?? []).find((entry) => entry.id === transactionId)
    if (!transaction?.manual || !transaction.manualEntryId) return
    const info = manualExperienceRevertInfo(this.actor)
    if (!info.allowed) {
      ui.notifications?.warn?.(info.reason)
      return
    }

    const DialogV2 = foundry.applications?.api?.DialogV2
    if (DialogV2?.confirm) {
      const confirmed = await DialogV2.confirm({
        classes: STORE_DIALOG_CLASSES,
        window: {
          title: localize('WOD5E_HUD.Store.ManualRevertTitle', 'Revert manual expense')
        },
        content: `<p>${localize(
          'WOD5E_HUD.Store.ManualRevertConfirm',
          'Remove this manual expense from the sheet XP record?'
        )}</p><p><strong>${escapeHtml(transaction.label)}</strong> · ${
          transaction.cost
        } XP</p>`,
        yes: {
          label: localize('WOD5E_HUD.Store.Revert', 'Revert'),
          default: true
        },
        no: { label: localize('WOD5E_HUD.Cancel', 'Cancel') }
      })
      if (!confirmed) return
    }

    this._busy = true
    try {
      await revertManualExperience(this.actor, transaction.manualEntryId)
      ui.notifications?.info?.(
        localize('WOD5E_HUD.Store.ManualRevertSuccess', 'Manual expense reverted.')
      )
      await this.onChange()
      await this.render(true)
    } catch (error) {
      console.error('WOD5E HUD | manual expense revert failed', error)
      ui.notifications?.error?.(error.message)
    } finally {
      this._busy = false
    }
  }

  async #revertExternal(transactionId) {
    if (this._busy) return
    const transaction = getTransactions(this.actor).find((entry) => entry.id === transactionId)
    if (!transaction?.external) return
    const info = revertInfo(this.actor, transaction)
    if (!info.allowed) {
      ui.notifications?.warn?.(info.reason)
      return
    }

    const DialogV2 = foundry.applications?.api?.DialogV2
    if (DialogV2?.confirm) {
      const confirmed = await DialogV2.confirm({
        classes: STORE_DIALOG_CLASSES,
        window: {
          title: localize('WOD5E_HUD.Store.RevertTitle', 'Revert external change')
        },
        content: `<p>${localize(
          'WOD5E_HUD.Store.RevertConfirm',
          'Revert this external change and restore the value expected by the history?'
        )}</p><p><strong>${escapeHtml(transaction.label)}</strong></p>`,
        yes: {
          label: localize('WOD5E_HUD.Store.Revert', 'Revert'),
          default: true
        },
        no: { label: localize('WOD5E_HUD.Cancel', 'Cancel') }
      })
      if (!confirmed) return
    }

    this._busy = true
    try {
      await revertExternalChange(this.actor, transaction)
      ui.notifications?.info?.(
        localize('WOD5E_HUD.Store.RevertSuccess', 'External change reverted.')
      )
      await this.onChange()
      await this.render(true)
    } catch (error) {
      console.error('WOD5E HUD | external revert failed', error)
      ui.notifications?.error?.(error.message)
    } finally {
      this._busy = false
    }
  }

  async #refund(transactionId) {
    if (this._busy) return
    const transaction = getTransactions(this.actor).find((entry) => entry.id === transactionId)
    if (!transaction) return
    const info = refundInfo(this.actor, transaction)

    const DialogV2 = foundry.applications?.api?.DialogV2
    if (DialogV2?.confirm) {
      const free = transaction.free || Number(transaction.cost) <= 0
      const confirmed = await DialogV2.confirm({
        classes: STORE_DIALOG_CLASSES,
        window: { title: localize('WOD5E_HUD.Store.Refund', 'Undo purchase') },
        content: `<p>${localize(
          'WOD5E_HUD.Store.RefundConfirm',
          'Undo this purchase and return the XP?'
        )}</p><p><strong>${escapeHtml(transaction.label)}</strong> · ${
          free ? localize('WOD5E_HUD.Store.Free', 'Free') : `${transaction.cost} XP`
        }</p>${
          info.externalHint
            ? `<p class="wod-store-external-warning">${escapeHtml(info.externalHint)}</p>`
            : ''
        }`,
        yes: {
          label: localize('WOD5E_HUD.Store.Refund', 'Undo purchase'),
          default: true
        },
        no: { label: localize('WOD5E_HUD.Cancel', 'Cancel') }
      })
      if (!confirmed) return
    }

    this._busy = true
    try {
      const result = await refund(this.actor, transaction)
      ui.notifications?.info?.(
        result?.external
          ? localize(
              'WOD5E_HUD.Store.RefundExternalSuccess',
              'Purchase refunded and the external change was recorded.'
            )
          : localize('WOD5E_HUD.Store.RefundSuccess', 'Purchase refunded.')
      )
      await this.onChange()
      await this.render(true)
    } catch (error) {
      console.error('WOD5E HUD | store refund failed', error)
      ui.notifications?.error?.(error.message)
    } finally {
      this._busy = false
    }
  }
}
