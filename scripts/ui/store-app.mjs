import { getSetting, localize } from '../core/utils.mjs'
import { buildCatalog, invalidateCatalogCache } from '../store/catalog.mjs'
import {
  COSTS,
  dependentTransactions,
  formatUndoWindow,
  getTransactions,
  refundInfo,
  remainingXP
} from '../store/rules.mjs'
import {
  cascadeRefund,
  clearTransactions,
  purchase,
  purchasePower,
  purchaseSpecialty,
  refund
} from '../store/transactions.mjs'

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api

const TYPE_KEYS = {
  attribute: 'WOD5E_HUD.Store.Type.Attribute',
  skill: 'WOD5E_HUD.Store.Type.Skill',
  specialty: 'WOD5E_HUD.Store.Type.Specialty',
  discipline: 'WOD5E_HUD.Store.Type.Discipline',
  power: 'WOD5E_HUD.Store.Type.Power',
  advantage: 'WOD5E_HUD.Store.Type.Advantage',
  flaw: 'WOD5E_HUD.Store.Type.Flaw',
  ritual: 'WOD5E_HUD.Store.Type.Ritual',
  formula: 'WOD5E_HUD.Store.Type.Formula',
  ceremony: 'WOD5E_HUD.Store.Type.Ceremony',
  boon: 'WOD5E_HUD.Store.Type.Boon',
  weapon: 'WOD5E_HUD.Store.Type.Weapon',
  armor: 'WOD5E_HUD.Store.Type.Armor',
  gear: 'WOD5E_HUD.Store.Type.Gear',
  bloodPotency: 'WOD5E_HUD.Store.Type.BloodPotency',
  humanity: 'WOD5E_HUD.Store.Type.Humanity'
}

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
    id: 'items',
    label: 'WOD5E_HUD.Store.Nav.Items',
    icon: 'fa-solid fa-box-open',
    tabs: [
      { id: 'features', label: 'WOD5E_HUD.Store.Nav.Features', icon: 'fa-solid fa-gem' },
      { id: 'flaws', label: 'WOD5E_HUD.Store.Nav.Flaws', icon: 'fa-solid fa-heart-crack' },
      { id: 'weapons', label: 'WOD5E_HUD.Store.Nav.Weapons', icon: 'fa-solid fa-gun' },
      { id: 'armor', label: 'WOD5E_HUD.Store.Nav.Armor', icon: 'fa-solid fa-shield' },
      { id: 'gear', label: 'WOD5E_HUD.Store.Nav.Gear', icon: 'fa-solid fa-toolbox' }
    ]
  },
  {
    id: 'transactions',
    label: 'WOD5E_HUD.Store.Nav.Transactions',
    icon: 'fa-solid fa-clock-rotate-left'
  }
]

const WEAPON_TYPE_OPTIONS = [
  { id: 'melee', label: 'WOD5E.EquipmentList.Melee' },
  { id: 'ranged', label: 'WOD5E.EquipmentList.Ranged' },
  { id: 'supernatural', label: 'WOD5E.EquipmentList.Supernatural' }
]

const STORE_DIALOG_CLASSES = ['wod5e', 'wod-store-dialog']
const PREVIEW_DIALOG_CLASSES = [...STORE_DIALOG_CLASSES, 'wod-store-preview-dialog']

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
    this.activeFilter = 'all'
    this.activeLevelFilter = 'all'
    this.searchText = ''
    this._catalog = null
    this._options = new Map()
    this._busy = false
    this._filterTimer = null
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
    if (nav === 'items') {
      const groups = {
        features: catalog.features,
        flaws: catalog.flaws,
        weapons: catalog.weapons,
        armor: catalog.armor,
        gear: catalog.gear
      }[sub]
      return { kind: 'rows', groups: groups ?? [] }
    }
    return { kind: 'transactions' }
  }

  #filterOptions(panel) {
    const all = {
      id: 'all',
      label: localize('WOD5E_HUD.Store.FilterAll', 'All')
    }
    if (panel.kind === 'transactions') return [all]
    if (this.activeNav === 'traits') {
      return [
        all,
        {
          id: 'attribute',
          label: localize('WOD5E_HUD.Store.Nav.Attributes', 'Attributes')
        },
        {
          id: 'skill',
          label: localize('WOD5E_HUD.Store.Nav.Skills', 'Skills')
        },
        {
          id: 'physical',
          label: localize('WOD5E_HUD.Store.Physical', 'Physical')
        },
        {
          id: 'social',
          label: localize('WOD5E_HUD.Store.Social', 'Social')
        },
        {
          id: 'mental',
          label: localize('WOD5E_HUD.Store.Mental', 'Mental')
        },
        {
          id: 'bloodPotency',
          label: localize('WOD5E_HUD.Store.BloodPotency', 'Blood Potency')
        }
      ]
    }
    if (this.activeNav === 'powers' && this.activeSub === 'disciplines') {
      return [
        all,
        {
          id: 'clan',
          label: localize('WOD5E_HUD.Store.Clan', 'Clan')
        },
        {
          id: 'other',
          label: localize('WOD5E_HUD.Store.OtherDisciplines', 'Other')
        },
        {
          id: 'buyable',
          label: localize('WOD5E_HUD.Store.BuyableOnly', 'Only buyable')
        }
      ]
    }
    if (this.activeNav === 'items' && this.activeSub === 'weapons') {
      const present = new Set(
        (this._catalog?.options ?? [])
          .filter((option) => option.type === 'weapon')
          .map((option) => option.filterType)
      )
      return [
        all,
        ...WEAPON_TYPE_OPTIONS.filter((type) => present.has(type.id)).map((type) => ({
          id: type.id,
          label: localize(type.label, type.id)
        }))
      ]
    }
    if ((panel.kind === 'rows' || panel.kind === 'cardGroups') && panel.groups.length > 1) {
      return [all, ...panel.groups.map((group) => ({ id: group.id, label: group.label }))]
    }
    return [all]
  }

  async _prepareContext() {
    const data = await super._prepareContext()
    const actor = this.actor
    if (!actor) return { ...data, empty: true }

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
      this._options.set(option.id, option)
    }

    const isGM = Boolean(game.user?.isGM)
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
    for (const group of catalog.traits.skills) {
      for (const option of group.options) {
        option.specialty = true
        option.specialtyAvailable = canBuySpecialty
        option.specialtyTooltip = `${localize(
          'WOD5E_HUD.Store.AddSpecialty',
          'Add specialty'
        )} · ${COSTS.specialty} XP`
      }
    }

    if (!navTabs(this.activeNav).some((tab) => tab.id === this.activeSub)) {
      this.activeSub = navTabs(this.activeNav)[0]?.id ?? null
    }
    const tabs = this.#currentTabs().map((tab) => ({
      ...tab,
      active: tab.id === this.activeSub
    }))
    const navigation = NAVIGATION.map((entry) => ({
      ...entry,
      active: entry.id === this.activeNav
    }))

    const panel = this.#panelFor(catalog)
    const filterOptions = this.#filterOptions(panel)
    if (!filterOptions.some((option) => option.id === this.activeFilter)) {
      this.activeFilter = 'all'
    }
    for (const option of filterOptions) option.selected = option.id === this.activeFilter

    const transactions = getTransactions(actor).map((transaction) => {
      const cost = Number(transaction.cost) || 0
      const info = refundInfo(actor, transaction)
      return {
        ...transaction,
        date: formatDate(transaction.timestamp),
        refundDate: transaction.refundedAt ? formatDate(transaction.refundedAt) : '',
        typeLabel: localize(
          TYPE_KEYS[transaction.type] ?? TYPE_KEYS.attribute,
          transaction.type
        ),
        statusLabel: transaction.refunded
          ? localize('WOD5E_HUD.Store.Refunded', 'Refunded')
          : localize('WOD5E_HUD.Store.Active', 'Active'),
        costLabel:
          transaction.payment === 'resources'
            ? `${localize('WOD5E_HUD.Store.Resources', 'Resources')} ${
                transaction.resourceLevel ?? 0
              }`
            : transaction.free || cost <= 0
              ? localize('WOD5E_HUD.Store.Free', 'Free')
              : `${cost} XP`,
        canUndo: info.allowed,
        canCascade: info.canCascade,
        levelLabel: transactionLevelLabel(actor, transaction),
        refundReason: transaction.refunded
          ? ''
          : info.canCascade
            ? localize(
                'WOD5E_HUD.Store.CascadeHint',
                'Refund this purchase and all later purchases of the same trait.'
              )
            : info.reason
      }
    })

    let levelOptions = [
      {
        id: 'all',
        label: localize('WOD5E_HUD.Store.AllLevels', 'All levels'),
        selected: this.activeLevelFilter === 'all'
      }
    ]
    const showLevelFilter = this.activeNav === 'items' && this.activeSub === 'weapons'
    if (showLevelFilter) {
      const levels = [
        ...new Set(
          (catalog.options ?? [])
            .filter((option) => option.type === 'weapon')
            .map((option) => Number(option.level) || 0)
        )
      ].sort((a, b) => a - b)
      for (const level of levels) {
        levelOptions.push({
          id: String(level),
          label: `${localize('WOD5E_HUD.Store.Level', 'Level')} ${level}`,
          selected: this.activeLevelFilter === String(level)
        })
      }
      if (!levelOptions.some((option) => option.selected)) {
        this.activeLevelFilter = 'all'
        levelOptions[0].selected = true
      }
    }

    const generation =
      actor.system?.headers?.generation ?? actor.system?.blood?.generation ?? ''
    const potency = Number(actor.system?.blood?.potency) || 0
    const humanity = Number(actor.system?.humanity?.value) || 0
    const showSheet = panel.kind === 'sheet'
    const showDisciplines = panel.kind === 'disciplines'
    const showGroups = panel.kind === 'rows'
    const showCardGroups = panel.kind === 'cardGroups'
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
      showTransactions,
      disciplines: catalog.disciplines,
      showSearch: !showTransactions,
      showFilter: filterOptions.length > 1,
      filterOptions,
      activeFilter: this.activeFilter,
      showLevelFilter,
      levelOptions,
      activeLevelFilter: this.activeLevelFilter,
      searchText: this.searchText,
      traits: catalog.traits,
      bloodPotency: catalog.bloodPotency,
      currentGroups: panel.kind === 'rows' || panel.kind === 'cardGroups' ? panel.groups : [],
      transactions,
      undoWindow: formatUndoWindow(),
      hasPack: Boolean(catalog.pack),
      showPackNotice: !catalog.pack && ['powers', 'items'].includes(this.activeNav)
    }
  }

  async _onRender() {
    await super._onRender()
    const element = this.element
    if (!element) return

    element.querySelectorAll('[data-store-nav]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        const id = button.dataset.storeNav
        if (id === this.activeNav) return
        this.activeNav = id
        this.activeSub = navTabs(id)[0]?.id ?? null
        this.activeFilter = 'all'
        this.activeLevelFilter = 'all'
        this.searchText = ''
        await this.render(true)
      })
    })

    element.querySelectorAll('[data-store-subtab]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        const id = button.dataset.storeSubtab
        if (id === this.activeSub) return
        this.activeSub = id
        this.activeFilter = 'all'
        this.activeLevelFilter = 'all'
        this.searchText = ''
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
        if (action === 'preview') await this.#preview(button.dataset.optionId)
        if (action === 'refund') await this.#refund(button.dataset.transactionId)
        if (action === 'cascade-refund') {
          await this.#cascadeRefund(button.dataset.transactionId)
        }
        if (action === 'clear-transactions') await this.#clearTransactions()
        if (action === 'refresh') {
          invalidateCatalogCache()
          await this.render(true)
        }
      })
    })

    element.querySelectorAll('[data-store-level-dot]').forEach((dot) => {
      dot.addEventListener('click', (event) => {
        event.preventDefault()
        if (dot.disabled) return
        this.#updateOptionLevel(dot)
      })
    })

    const search = element.querySelector('[data-store-search]')
    search?.addEventListener('input', () => {
      this.searchText = search.value
      clearTimeout(this._filterTimer)
      this._filterTimer = setTimeout(() => this.#applyListFilter(), 80)
    })

    const filter = element.querySelector('[data-store-filter]')
    filter?.addEventListener('change', () => {
      this.activeFilter = filter.value
      this.#applyListFilter()
    })

    const levelFilter = element.querySelector('[data-store-level-filter]')
    levelFilter?.addEventListener('change', () => {
      this.activeLevelFilter = levelFilter.value
      this.#applyListFilter()
    })

    this.#applyListFilter()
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
    option.itemData = levelData.data
    option.selectedCostLabel = levelData.free
      ? localize('WOD5E_HUD.Store.Free', 'Free')
      : `${levelData.cost} XP`
    option.previewDescription = levelData.description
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

  #applyListFilter() {
    if (!this.element?.querySelector('[data-store-search]')) return
    const body = this.element.querySelector('[data-store-panel-body]')
    if (!body) return

    const text = normalizeText(this.searchText)
    const filter = this.activeFilter || 'all'
    const cards = [...body.querySelectorAll('[data-discipline-card]')]
    if (cards.length > 0) {
      this.#applyDisciplineFilter(body, cards, text, filter)
      return
    }

    const rows = [...body.querySelectorAll('[data-store-row]')]
    const levelFilter = this.activeLevelFilter || 'all'
    let visible = 0

    for (const row of rows) {
      const matchesText = !text || (row.dataset.search ?? '').includes(text)
      const matchesFilter =
        filter === 'all' ||
        row.dataset.filterType === filter ||
        row.dataset.filterCategory === filter
      const matchesLevel =
        levelFilter === 'all' || String(row.dataset.level ?? '') === levelFilter
      const show = matchesText && matchesFilter && matchesLevel
      row.classList.toggle('is-hidden', !show)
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

    const empty = body.querySelector('[data-store-no-results]')
    if (empty) empty.classList.toggle('is-hidden', visible > 0)
  }

  #applyDisciplineFilter(body, cards, text, filter) {
    let visible = 0

    for (const card of cards) {
      const head = card.querySelector('[data-discipline-head]')
      const powers = [...card.querySelectorAll('[data-store-row]')]
      if (!head) continue

      const headSearch = head.dataset.search ?? ''
      const headFilter = head.dataset.filterType ?? ''
      const headMatchesText = !text || headSearch.includes(text)
      const headMatchesFilter =
        filter === 'all' || filter === 'buyable' || headFilter === filter

      if (filter === 'buyable') {
        const buyablePowers = powers.filter(
          (power) =>
            power.dataset.buyable === 'true' &&
            (!text || (power.dataset.search ?? '').includes(text))
        )
        if (buyablePowers.length === 0) {
          card.classList.add('is-hidden')
          continue
        }

        card.classList.remove('is-hidden')
        head.classList.remove('is-hidden')
        for (const power of powers) {
          power.classList.toggle('is-hidden', !buyablePowers.includes(power))
        }
        visible += 1
        continue
      }

      if (!headMatchesFilter) {
        card.classList.add('is-hidden')
        continue
      }

      let visiblePowers = 0
      for (const power of powers) {
        const matches = headMatchesText || !text || (power.dataset.search ?? '').includes(text)
        power.classList.toggle('is-hidden', !matches)
        if (matches) visiblePowers += 1
      }

      if (!headMatchesText && visiblePowers === 0) {
        card.classList.add('is-hidden')
        continue
      }

      card.classList.remove('is-hidden')
      head.classList.remove('is-hidden')
      visible += 1
    }

    const empty = body.querySelector('[data-store-no-results]')
    if (empty) empty.classList.toggle('is-hidden', visible > 0)
  }

  async #enrich(html) {
    if (!html) return ''
    try {
      const editor = foundry.applications?.ux?.TextEditor?.implementation
      if (editor?.enrichHTML) {
        return await editor.enrichHTML(html, { async: true })
      }
    } catch {
      // Use the original HTML when enrichment is unavailable.
    }
    return html
  }

  async #preview(optionId) {
    const option = this._options.get(optionId)
    if (!option) return

    const DialogV2 = foundry.applications?.api?.DialogV2
    if (!DialogV2?.wait) return

    const description = await this.#enrich(
      option.previewDescription ||
        `<p>${localize('WOD5E_HUD.Store.NoDescription', 'No description available.')}</p>`
    )
    const meta = (option.previewMeta ?? []).filter(Boolean)
    const content = `
      <div class="wod-store-preview">
        <header class="wod-store-preview-head">
          ${option.img ? `<img src="${escapeHtml(option.img)}" alt="" />` : ''}
          <div>
            <h3>${escapeHtml(option.label)}</h3>
            ${option.subtitle ? `<p>${escapeHtml(option.subtitle)}</p>` : ''}
          </div>
          <span class="wod-store-preview-cost">${
            option.previewCost ??
            (option.free ? localize('WOD5E_HUD.Store.Free', 'Free') : `${option.cost ?? 0} XP`)
          }</span>
        </header>
        ${
          meta.length
            ? `<ul class="wod-store-preview-meta">${meta
                .map((entry) => `<li>${escapeHtml(entry)}</li>`)
                .join('')}</ul>`
            : ''
        }
        <div class="wod-store-preview-description">${description}</div>
      </div>`

    await DialogV2.wait({
      window: { title: option.label, resizable: true },
      position: { width: 640 },
      classes: PREVIEW_DIALOG_CLASSES,
      content,
      buttons: [
        {
          action: 'close',
          label: localize('WOD5E_HUD.Store.Close', 'Close'),
          default: true
        }
      ]
    })
  }

  #option(id) {
    return this._options.get(id)
  }

  async #confirmPurchase(option) {
    const DialogV2 = foundry.applications?.api?.DialogV2
    if (!DialogV2?.confirm) return true

    const label = escapeHtml(option.label)
    const progress =
      option.current != null && option.next != null
        ? `<p>${escapeHtml(option.current)} → ${escapeHtml(option.next)}</p>`
        : option.level
          ? `<p>${localize('WOD5E_HUD.Store.Level', 'Level')} ${escapeHtml(option.level)}</p>`
          : ''
    const cost =
      option.payment === 'resources'
        ? `${localize('WOD5E_HUD.Store.Resources', 'Resources')} ${option.resourceLevel ?? 0}`
        : option.free
          ? localize('WOD5E_HUD.Store.Free', 'Free')
          : `${option.cost} XP`
    const content = `
      <div class="wod-store-confirm">
        <p><strong>${label}</strong></p>
        ${progress}
        <p>${localize('WOD5E_HUD.Store.Cost', 'Cost')}: <strong>${cost}</strong></p>
      </div>`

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

    const content = `
      <div class="wod-store-confirm">
        <p><strong>${escapeHtml(power.label)}</strong></p>
        <p>${escapeHtml(discipline.label)}: ${discipline.current} → ${discipline.next}</p>
        <p>${localize('WOD5E_HUD.Store.Cost', 'Cost')}: <strong>${power.cost} XP</strong></p>
      </div>`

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

  async #buy(optionId) {
    if (this._busy) return
    const option = this.#option(optionId)
    if (!option) return
    if (option.type === 'discipline') return
    if (!getSetting('storeEnabled', true)) {
      ui.notifications?.warn?.(
        localize('WOD5E_HUD.Store.Disabled', 'The store is disabled by the GM.')
      )
      return
    }

    this._busy = true
    try {
      if (option.type === 'disciplinePower') {
        if (option.raisesDiscipline) {
          const discipline = this._options.get(option.disciplineOptionId)
          if (!discipline) return
          const confirmed = await this.#confirmPowerRaise(option, discipline)
          if (!confirmed) return
          await purchase(this.actor, discipline, { power: option })
        } else {
          const confirmed = await this.#confirmPurchase(option)
          if (!confirmed) return
          await purchasePower(this.actor, option)
        }
      } else {
        const confirmed = await this.#confirmPurchase(option)
        if (!confirmed) return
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

  async #cascadeRefund(transactionId) {
    if (!game.user?.isGM || this._busy) return
    const transaction = getTransactions(this.actor).find((entry) => entry.id === transactionId)
    if (!transaction) return

    const dependents = dependentTransactions(this.actor, transaction)
    if (dependents.length === 0) return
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
            'Only the history is removed; purchases, items and XP are kept. Removing everything cannot be undone.'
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

    this._busy = true
    try {
      await purchaseSpecialty(this.actor, skillKey, result.name.trim())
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

  async #refund(transactionId) {
    if (this._busy) return
    const transaction = getTransactions(this.actor).find((entry) => entry.id === transactionId)
    if (!transaction) return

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
        }</p>`,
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
      await refund(this.actor, transaction)
      ui.notifications?.info?.(localize('WOD5E_HUD.Store.RefundSuccess', 'Purchase refunded.'))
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
