import { getSetting, localize, setSetting } from '../core/utils.mjs'
import {
  buildCatalog,
  invalidateCatalogCache,
  powersFor,
  storePackOptions
} from '../store/catalog.mjs'
import {
  COSTS,
  canUndoTransaction,
  formatUndoWindow,
  getTransactions,
  remainingXP
} from '../store/rules.mjs'
import { purchase, purchaseSpecialty, refund } from '../store/transactions.mjs'

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api

const TYPE_KEYS = {
  attribute: 'WOD5E_HUD.Store.Type.Attribute',
  skill: 'WOD5E_HUD.Store.Type.Skill',
  specialty: 'WOD5E_HUD.Store.Type.Specialty',
  discipline: 'WOD5E_HUD.Store.Type.Discipline',
  advantage: 'WOD5E_HUD.Store.Type.Advantage',
  ritual: 'WOD5E_HUD.Store.Type.Ritual',
  formula: 'WOD5E_HUD.Store.Type.Formula',
  bloodPotency: 'WOD5E_HUD.Store.Type.BloodPotency',
  humanity: 'WOD5E_HUD.Store.Type.Humanity'
}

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

function formatDate(timestamp) {
  try {
    return new Date(Number(timestamp)).toLocaleString(game.i18n.lang)
  } catch {
    return ''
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
      width: 960,
      height: 680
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
    this.activeTab = 'attributes'
    this._catalog = null
    this._options = new Map()
    this._busy = false
  }

  async _prepareContext() {
    const data = await super._prepareContext()
    const actor = this.actor

    if (!actor) return { ...data, empty: true }

    let catalog
    try {
      catalog = await buildCatalog(actor)
    } catch (error) {
      console.error('WOD5E HUD | failed to build store catalog', error)
      ui.notifications?.error?.(
        localize('WOD5E_HUD.Store.CatalogError', 'Could not load the store catalog.')
      )
      catalog = {
        xp: remainingXP(actor),
        owner: false,
        attributes: [],
        skills: [],
        disciplines: [],
        advantages: [],
        rituals: [],
        formulas: [],
        others: [],
        powers: new Map(),
        clan: { clan: '', keys: [], caitiff: false }
      }
    }

    this._catalog = catalog
    this._options.clear()
    for (const group of catalog.attributes) {
      for (const option of group.options) this._options.set(option.id, option)
    }
    for (const group of catalog.skills) {
      for (const option of group.options) this._options.set(option.id, option)
    }
    for (const option of catalog.disciplines) this._options.set(option.id, option)
    for (const option of catalog.advantages) this._options.set(option.id, option)
    for (const option of catalog.rituals) this._options.set(option.id, option)
    for (const option of catalog.formulas) this._options.set(option.id, option)
    for (const option of catalog.others) this._options.set(option.id, option)

    const isGM = Boolean(game.user?.isGM)
    const storeEnabled = Boolean(getSetting('storeEnabled', true))

    if (!storeEnabled) {
      const disabledOptions = [
        ...catalog.attributes.flatMap((group) => group.options),
        ...catalog.skills.flatMap((group) => group.options),
        ...catalog.disciplines,
        ...catalog.advantages,
        ...catalog.rituals,
        ...catalog.formulas,
        ...catalog.others
      ]
      for (const option of disabledOptions) {
        option.available = false
        option.reason = localize('WOD5E_HUD.Store.Disabled', 'The store is disabled by the GM.')
      }
    }

    const transactions = getTransactions(actor).map((transaction) => ({
      ...transaction,
      date: formatDate(transaction.timestamp),
      statusLabel: transaction.refunded
        ? localize('WOD5E_HUD.Store.Refunded', 'Refunded')
        : localize('WOD5E_HUD.Store.Active', 'Active'),
      typeLabel: localize(TYPE_KEYS[transaction.type] ?? TYPE_KEYS.attribute, transaction.type),
      canUndo: canUndoTransaction(actor, transaction)
    }))

    const actorOptions = isGM
      ? [...(game.actors ?? [])]
          .filter((entry) => entry.type === 'vampire')
          .map((entry) => ({
            id: entry.id,
            name: entry.name,
            selected: entry.id === actor.id
          }))
          .sort((a, b) => a.name.localeCompare(b.name))
      : []

    const tabs = [
      {
        id: 'attributes',
        label: 'WOD5E_HUD.Store.Tabs.Attributes',
        icon: 'fa-solid fa-hand-fist'
      },
      { id: 'skills', label: 'WOD5E_HUD.Store.Tabs.Skills', icon: 'fa-solid fa-dice-d20' },
      {
        id: 'disciplines',
        label: 'WOD5E_HUD.Store.Tabs.Disciplines',
        icon: 'fa-solid fa-droplet'
      },
      { id: 'items', label: 'WOD5E_HUD.Store.Tabs.Items', icon: 'fa-solid fa-box-open' },
      { id: 'others', label: 'WOD5E_HUD.Store.Tabs.Others', icon: 'fa-solid fa-star' },
      {
        id: 'transactions',
        label: 'WOD5E_HUD.Store.Tabs.Transactions',
        icon: 'fa-solid fa-clock-rotate-left'
      }
    ]
    if (isGM) {
      tabs.push({ id: 'gm', label: 'WOD5E_HUD.Store.Tabs.GM', icon: 'fa-solid fa-crown' })
    }
    if (!tabs.some((tab) => tab.id === this.activeTab)) this.activeTab = 'attributes'
    for (const tab of tabs) tab.active = tab.id === this.activeTab

    const unitOptions = [
      { id: 'minutes', label: 'WOD5E_HUD.Store.Minutes', selected: false },
      { id: 'hours', label: 'WOD5E_HUD.Store.Hours', selected: false },
      { id: 'days', label: 'WOD5E_HUD.Store.Days', selected: false }
    ]
    const undoUnit = getSetting('undoWindowUnit', 'hours')
    for (const option of unitOptions) option.selected = option.id === undoUnit

    const packOptions = storePackOptions()
    const selectedPack = getSetting('storeCompendium', '')
    for (const option of packOptions) option.selected = option.id === selectedPack

    const rawWindow = Number(getSetting('undoWindowValue', 24))
    const undoWindowValue = Number.isFinite(rawWindow) ? Math.max(0, rawWindow) : 24

    return {
      ...data,
      empty: false,
      actor: {
        id: actor.id,
        name: actor.name,
        img: actor.img,
        clan: catalog.clan?.clan ?? ''
      },
      xp: catalog.xp,
      canBuySpecialty: Boolean(catalog.owner && storeEnabled && catalog.xp >= COSTS.specialty),
      specialtyCost: COSTS.specialty,
      storeEnabled,
      undoWindow: formatUndoWindow(),
      undoWindowValue,
      undoWindowUnit: undoUnit,
      unitOptions,
      packOptions,
      tabs,
      activeTab: this.activeTab,
      activeAttributes: this.activeTab === 'attributes',
      activeSkills: this.activeTab === 'skills',
      activeDisciplines: this.activeTab === 'disciplines',
      activeItems: this.activeTab === 'items',
      activeOthers: this.activeTab === 'others',
      activeTransactions: this.activeTab === 'transactions',
      activeGM: this.activeTab === 'gm',
      isGM,
      attributes: catalog.attributes,
      skills: catalog.skills,
      disciplines: catalog.disciplines,
      hasDisciplines: catalog.disciplines.length > 0,
      advantages: catalog.advantages,
      rituals: catalog.rituals,
      formulas: catalog.formulas,
      hasItems:
        catalog.advantages.length + catalog.rituals.length + catalog.formulas.length > 0,
      hasPack: Boolean(catalog.pack),
      others: catalog.others,
      transactions,
      actorOptions
    }
  }

  activateTab(tab) {
    this.activeTab = tab
    const element = this.element
    if (!element) return
    element.querySelectorAll('[data-store-tab]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.storeTab === tab)
    })
    element.querySelectorAll('[data-store-panel]').forEach((panel) => {
      panel.classList.toggle('is-active', panel.dataset.storePanel === tab)
    })
  }

  async _onRender() {
    await super._onRender()
    const element = this.element
    if (!element) return

    element.querySelectorAll('[data-store-tab]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault()
        this.activateTab(button.dataset.storeTab)
      })
    })

    element.querySelectorAll('[data-store-action]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        if (button.disabled) return
        const action = button.dataset.storeAction
        if (action === 'buy') await this.#buy(button.dataset.optionId)
        if (action === 'specialty') await this.#buySpecialty()
        if (action === 'refund') await this.#refund(button.dataset.transactionId)
        if (action === 'refresh') {
          invalidateCatalogCache()
          await this.render(true)
        }
      })
    })

    element.querySelectorAll('[data-store-setting]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        if (!game.user?.isGM) return
        const key = button.dataset.storeSetting
        await setSetting(key, button.dataset.value === 'true')
        await this.onChange()
        await this.render(true)
      })
    })

    element.querySelectorAll('[data-store-input]').forEach((input) => {
      input.addEventListener('change', async () => {
        if (!game.user?.isGM) return
        const key = input.dataset.storeInput
        let value = input.value
        if (key === 'undoWindowValue') value = Math.max(0, Number(value) || 0)
        if (key === 'storeCompendium') invalidateCatalogCache()
        await setSetting(key, value)
        await this.onChange()
        await this.render(true)
      })
    })

    element.querySelectorAll('[data-store-actor]').forEach((select) => {
      select.addEventListener('change', async () => {
        if (!game.user?.isGM) return
        const selected = game.actors?.get?.(select.value)
        if (!selected) return
        this.actor = selected
        this.activeTab = 'transactions'
        await this.render(true)
      })
    })

    this.activateTab(this.activeTab)
  }

  #option(id) {
    return this._options.get(id)
  }

  async #confirmPurchase(option) {
    const DialogV2 = foundry.applications?.api?.DialogV2
    if (!DialogV2?.confirm) return true

    const label = escapeHtml(option.label)
    const current = option.current != null ? escapeHtml(option.current) : ''
    const next = option.next != null ? ` → ${escapeHtml(option.next)}` : ''
    const content = `
      <div class="wod-store-confirm">
        <p><strong>${label}</strong></p>
        <p>${current}${next}</p>
        <p>${localize('WOD5E_HUD.Store.Cost', 'Cost')}: <strong>${option.cost} XP</strong></p>
      </div>`

    return Boolean(
      await DialogV2.confirm({
        window: { title: localize('WOD5E_HUD.Store.ConfirmTitle', 'Confirm purchase') },
        modal: true,
        rejectClose: false,
        content,
        yes: { label: localize('WOD5E_HUD.Store.Buy', 'Buy'), default: true },
        no: { label: localize('WOD5E_HUD.Cancel', 'Cancel') }
      })
    )
  }

  async #pickPower(option) {
    const powers = powersFor(this._catalog, option.key, option.next)
    if (powers.length === 0) return null

    const DialogV2 = foundry.applications?.api?.DialogV2
    if (!DialogV2?.input) return null

    const options = powers
      .map(
        (power) => `<option value="${escapeHtml(power.id)}">${escapeHtml(power.name)}</option>`
      )
      .join('')
    const content = `
      <div class="form-group">
        <label>${localize('WOD5E_HUD.Store.Power', 'Power')}</label>
        <select name="power" id="power">${options}</select>
      </div>`

    const result = await DialogV2.input({
      window: { title: localize('WOD5E_HUD.Store.PickPower', 'Choose a power') },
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

    if (result === 'cancel' || !result?.power) return null
    return powers.find((power) => power.id === result.power) ?? null
  }

  async #buy(optionId) {
    if (this._busy) return
    const option = this.#option(optionId)
    if (!option) return
    if (!getSetting('storeEnabled', true)) {
      ui.notifications?.warn?.(
        localize('WOD5E_HUD.Store.Disabled', 'The store is disabled by the GM.')
      )
      return
    }

    this._busy = true
    try {
      const confirmed = await this.#confirmPurchase(option)
      if (!confirmed) return

      let power = null
      if (option.type === 'discipline') {
        power = await this.#pickPower(option)
        if (
          option.next > 0 &&
          powersFor(this._catalog, option.key, option.next).length > 0 &&
          !power
        ) {
          return
        }
      }

      await purchase(this.actor, option, { power })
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

  async #buySpecialty() {
    if (this._busy) return
    const DialogV2 = foundry.applications?.api?.DialogV2
    if (!DialogV2?.input) return

    const skills = globalThis.WOD5E?.Skills?.getList?.({}) ?? {}
    const options = Object.entries(skills)
      .map(([key, definition]) => {
        const label = definition.displayName ?? localize(definition.label, key)
        return `<option value="${escapeHtml(key)}">${escapeHtml(label)}</option>`
      })
      .join('')

    const content = `
      <div class="form-group">
        <label>${localize('WOD5E_HUD.Store.Skill', 'Skill')}</label>
        <select name="skill" id="skill">${options}</select>
      </div>
      <div class="form-group">
        <label>${localize('WOD5E_HUD.Store.SpecialtyName', 'Specialty name')}</label>
        <input name="name" id="name" type="text" />
      </div>`

    const result = await DialogV2.input({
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

    if (result === 'cancel' || !result?.skill || !result?.name?.trim()) return

    this._busy = true
    try {
      await purchaseSpecialty(this.actor, result.skill, result.name.trim())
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
    const isGM = Boolean(game.user?.isGM)
    const storeEnabled = Boolean(getSetting('storeEnabled', true))

    if (!storeEnabled) {
      const disabledOptions = [
        ...catalog.attributes.flatMap((group) => group.options),
        ...catalog.skills.flatMap((group) => group.options),
        ...catalog.disciplines,
        ...catalog.advantages,
        ...catalog.rituals,
        ...catalog.formulas,
        ...catalog.others
      ]
      for (const option of disabledOptions) {
        option.available = false
        option.reason = localize('WOD5E_HUD.Store.Disabled', 'The store is disabled by the GM.')
      }
    }

    const transaction = getTransactions(this.actor).find((entry) => entry.id === transactionId)
    if (!transaction) return

    const DialogV2 = foundry.applications?.api?.DialogV2
    if (DialogV2?.confirm) {
      const confirmed = await DialogV2.confirm({
        window: { title: localize('WOD5E_HUD.Store.Refund', 'Undo purchase') },
        content: `<p>${localize('WOD5E_HUD.Store.RefundConfirm', 'Undo this purchase and return the XP?')}</p><p><strong>${escapeHtml(transaction.label)}</strong> · ${escapeHtml(transaction.cost)} XP</p>`,
        yes: { label: localize('WOD5E_HUD.Store.Refund', 'Undo purchase'), default: true },
        no: { label: localize('WOD5E_HUD.Cancel', 'Cancel') }
      })
      if (!confirmed) return
    }

    this._busy = true
    try {
      await refund(this.actor, transaction, { force: isGM })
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
