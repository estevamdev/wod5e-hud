import { COMBAT_ID, SEARCH_ID } from '../core/constants.mjs'
import {
  buildActionsDrawer,
  buildAttributesDrawer,
  buildPowersDrawer,
  buildSearchResults,
  buildSkillsDrawer,
  buildStatus
} from '../core/actor-adapter.mjs'
import { clampToViewport, enableDrag } from '../core/dragging.mjs'
import {
  clamp,
  debounce,
  getSetting,
  localize,
  resolveActor,
  setSetting
} from '../core/utils.mjs'
import { rollAttribute, rollItem, rollSkill, useItem } from '../core/roll-helpers.mjs'

const TEMPLATES = {
  combatHud: 'modules/wod5e-hud/templates/combat-hud.hbs',
  attributes: 'modules/wod5e-hud/templates/drawer-attributes.hbs',
  skills: 'modules/wod5e-hud/templates/drawer-skills.hbs',
  powers: 'modules/wod5e-hud/templates/drawer-powers.hbs',
  actions: 'modules/wod5e-hud/templates/drawer-actions.hbs',
  search: 'modules/wod5e-hud/templates/search.hbs',
  searchResults: 'modules/wod5e-hud/templates/search-results.hbs'
}

async function render(template, context) {
  const renderer = foundry.applications.handlebars?.renderTemplate ?? globalThis.renderTemplate
  return renderer(template, context)
}

export class Wod5eHud {
  constructor() {
    this.combatRoot = null
    this.searchRoot = null
    this.actor = null
    this.token = null
    this.context = null
    this.combatDrawer = null
    this.searchState = { query: '', results: null, selected: 0 }
    this.dragCleanup = null
    this._renderToken = null
    this._statusRefresh = debounce(() => this.updateStatus(), 80)
    this._animateTimer = null
    this.combatVisible = null
    this.skillsFilter = null
    this.settingsApp = null
    this.storeApp = null
    this._hotbarEl = null
    this._hotbarObserver = null
    this._hotbarMetrics = null
  }

  async init() {
    document.getElementById(COMBAT_ID)?.remove()
    document.getElementById(SEARCH_ID)?.remove()

    this.initCombat()
    this.#applyHotbarVisibility()
    this.#applyUiScale()
    this.#applyMinimalActions()
    document.addEventListener('pointerdown', this.#onDocumentPointerDown, true)
    document.addEventListener('keydown', this.#onGlobalKeyDown, true)
    window.addEventListener('resize', this.#onResize)

    await this.refresh()
    this.positionCombat()
  }

  initCombat() {
    const root = document.createElement('div')
    root.id = COMBAT_ID
    document.body.append(root)
    this.combatRoot = root
  }

  async refresh({ animate = false } = {}) {
    const resolved = resolveActor()
    if (!resolved?.actor) {
      this.hide()
      return
    }

    const { actor, token } = resolved
    const tokenId = token?.id ?? null
    if (this._renderToken?.actorId !== actor.id || this._renderToken?.tokenId !== tokenId) {
      this.combatDrawer = null
      this.closeSearch()
    }

    this._renderToken = { actorId: actor.id, tokenId }
    this.actor = actor
    this.token = token

    const context = buildStatus(actor, token)
    this.context = context
    if (this.combatVisible === null) {
      this.combatVisible = getSetting('combatHud', true)
    }

    this.combatRoot.style.setProperty('--wod-accent', context.accent)

    await this.renderCombat()
    this.positionCombat()
    if (animate) this.#animate()
  }

  #canToggleCombat() {
    return Boolean(game.user?.isGM) || Boolean(getSetting('allowPlayerCombatToggle', true))
  }

  #worldCombatDisabled() {
    return Boolean(getSetting('disablePlayerCombatForAll', false))
  }

  #combatEnabled() {
    if (this.#worldCombatDisabled()) return false
    // With the global HUD on, players who cannot toggle keep it forced on.
    if (!this.#canToggleCombat()) return true
    return this.combatVisible ?? getSetting('combatHud', true)
  }

  async renderCombat() {
    if (!this.combatRoot) return
    if (!this.#combatEnabled() || !this.actor) {
      this.hideCombat()
      return
    }

    this.combatRoot.style.display = ''
    this.combatRoot.style.setProperty('--wod-accent', this.context?.accent ?? '#8a0303')
    this.combatRoot.innerHTML = await render(TEMPLATES.combatHud, {
      ...this.context,
      xp: this.context?.xp ?? { show: false, remaining: 0 }
    })
    this.#bindActions(this.combatRoot)
    this.#bindCombatDrag()
    this.positionCombat()
    requestAnimationFrame(() => this.positionCombat())

    if (this.combatDrawer) await this.openDrawer(this.combatDrawer, { force: true })
  }

  #hotbarElement() {
    const uiHotbar = globalThis.ui?.hotbar?.element
    const element = uiHotbar?.[0] ?? uiHotbar
    if (element instanceof HTMLElement) return element

    return (
      document.querySelector('#hotbar:not(template)') ??
      document.querySelector('#action-bar')?.closest('#hotbar') ??
      document.querySelector('.hotbar')
    )
  }

  #observeHotbar() {
    const element = this.#hotbarElement()
    if (!element || element === this._hotbarEl) return
    this._hotbarObserver?.disconnect()
    this._hotbarEl = element
    if (typeof ResizeObserver === 'function') {
      this._hotbarObserver = new ResizeObserver(() => this.positionCombat())
      this._hotbarObserver.observe(element)
    }
  }

  #applyHotbarVisibility() {
    const hidden = Boolean(getSetting('hideHotbar', false))
    document.body?.classList.toggle('wod-hide-hotbar', hidden)
    this.#syncHotbarVisibility(hidden)
  }

  /**
   * Hides or restores the macro hotbar directly on the element, so the option
   * works even if the stylesheet is cached. While hiding, it records the bar's
   * real bottom margin and center so the combat HUD can take its exact place.
   */
  #syncHotbarVisibility(hidden) {
    const element = this.#hotbarElement()
    if (!element) return

    if (hidden) {
      const rect = element.getBoundingClientRect()
      if (rect.height > 0) {
        this._hotbarMetrics = {
          bottom: Math.max(0, Math.round(window.innerHeight - rect.bottom)),
          center: Math.round(rect.left + rect.width / 2)
        }
      }
      element.style.display = 'none'
      element.classList.add('wod-hotbar-hidden')
      return
    }

    element.style.display = ''
    element.classList.remove('wod-hotbar-hidden')
    this._hotbarMetrics = null
  }

  positionCombat() {
    if (!this.combatRoot) return

    // Do not fight the pointer while the player is dragging.
    if (this.combatRoot.querySelector('.wod-combat-bar')?.classList.contains('wod-dragging')) {
      return
    }

    const hotbarHidden = Boolean(getSetting('hideHotbar', false))
    document.body?.classList.toggle('wod-hide-hotbar', hotbarHidden)
    this.#syncHotbarVisibility(hotbarHidden)

    // A player-moved HUD keeps its saved position, clamped to the viewport.
    const free = getSetting('freePosition', null)
    const freeX = Number(free?.x)
    const freeY = Number(free?.y)
    if (
      free?.x != null &&
      free?.y != null &&
      Number.isFinite(freeX) &&
      Number.isFinite(freeY)
    ) {
      const rect = this.combatRoot.getBoundingClientRect()
      const next = clampToViewport(
        freeX,
        freeY,
        rect.width || this.combatRoot.offsetWidth,
        rect.height || this.combatRoot.offsetHeight
      )
      this.#applyFreePosition(next.x, next.y)
      return
    }

    this.#clearFreePosition()

    // When the hotbar is hidden the combat bar takes its exact place.
    if (hotbarHidden) {
      const metrics = this._hotbarMetrics
      const bottom = Math.max(metrics?.bottom ?? 16, 16)
      this.combatRoot.style.left = metrics ? `${metrics.center}px` : '50%'
      this.combatRoot.style.bottom = `${bottom}px`
      this.combatRoot.style.setProperty('--wod-hotbar-height', '0px')
      return
    }

    this.#observeHotbar()

    const element = this._hotbarEl ?? this.#hotbarElement()
    if (!element) {
      this.combatRoot.style.left = '50%'
      this.combatRoot.style.bottom = '88px'
      return
    }

    const rect = element.getBoundingClientRect()
    if (!rect.height || rect.top >= window.innerHeight) {
      this.combatRoot.style.left = '50%'
      this.combatRoot.style.bottom = '88px'
      return
    }

    // Anchors the combat bar above the macro hotbar, centered on it, leaving
    // room for the portrait to overflow downwards without covering the hotbar.
    this.combatRoot.style.left = `${Math.round(rect.left + rect.width / 2)}px`
    this.combatRoot.style.bottom = `${Math.max(
      0,
      Math.round(window.innerHeight - rect.top + 5)
    )}px`
    this.combatRoot.style.setProperty('--wod-hotbar-height', `${Math.round(rect.height)}px`)
  }

  #bindCombatDrag() {
    this.dragCleanup?.()
    this.dragCleanup = null

    const bar = this.combatRoot?.querySelector('.wod-combat-bar')
    if (!bar) return

    this.dragCleanup = enableDrag(bar, {
      ignore: 'button, input, select, textarea, a',
      onDrag: ({ x, y }) => this.#applyFreePosition(x, y),
      onEnd: ({ x, y }) => {
        this.#applyFreePosition(x, y)
        void setSetting('freePosition', { x, y })
      }
    })
  }

  #applyFreePosition(x, y) {
    const root = this.combatRoot
    if (!root) return
    root.style.left = `${Math.round(x)}px`
    root.style.top = `${Math.round(y)}px`
    root.style.bottom = 'auto'
    root.style.transform = 'none'
  }

  #clearFreePosition() {
    const root = this.combatRoot
    if (!root) return
    root.style.top = ''
    root.style.transform = ''
  }

  async resetPosition() {
    await setSetting('freePosition', { x: null, y: null })
    this.#clearFreePosition()
    this.positionCombat()
  }

  hideCombat() {
    if (this.combatRoot) this.combatRoot.style.display = 'none'
    this.closeDrawer()
  }

  async updateStatus() {
    if (!this.actor) return

    const status = buildStatus(this.actor, this.token)
    this.context = { ...(this.context ?? {}), ...status }
    this.#renderStatus()
  }

  #renderStatus() {
    const root = this.combatRoot
    const context = this.context
    if (!root || !context) return

    root.style.setProperty('--wod-accent', context.accent)

    const portrait = root.querySelector('.wod-portrait')
    if (portrait) {
      if (portrait.getAttribute('src') !== context.portrait) portrait.src = context.portrait
      portrait.alt = context.name
    }

    const resource = root.querySelector('.wod-combat-resource')
    if (Boolean(context.resource) !== Boolean(resource)) {
      this.renderCombat().catch((error) =>
        console.error('[WOD5E HUD] combat re-render failed', error)
      )
      return
    }

    if (resource && context.resource) {
      resource.style.setProperty('--wod-fill', `${context.resource.fill}%`)
      const gauge = resource.querySelector('.wod-gauge')
      if (gauge) {
        gauge.classList.toggle('is-pulsing', Boolean(context.resource.pulse))
        gauge.dataset.tooltip = context.resource.tooltip
      }
      const count = resource.querySelector('.wod-resource-count')
      if (count) count.textContent = String(context.resource.remaining)
    }

    const xp = context.xp ?? { show: false, remaining: 0 }
    const xpButton = root.querySelector('.wod-combat-xp')
    if (xp.show) {
      if (!xpButton) {
        this.renderCombat().catch((error) =>
          console.error('[WOD5E HUD] combat re-render failed', error)
        )
        return
      }
      const remaining = xp.remaining ?? 0
      const value = xpButton.querySelector('.wod-combat-xp-text')
      if (value) value.textContent = `${remaining} XP`
      else xpButton.textContent = `${remaining} XP`
      xpButton.title = `${localize('WOD5E_HUD.XPShort', 'XP')}: ${remaining}`
    } else if (xpButton) {
      xpButton.remove()
    }
  }

  hide() {
    this.hideCombat()
    this.closeSearch()
    this.actor = null
    this.token = null
    this.context = null
    this._renderToken = null
  }

  toggleCombatHud(force) {
    if (this.#worldCombatDisabled() && typeof force !== 'boolean') {
      ui.notifications?.info?.(
        localize(
          'WOD5E_HUD.Settings.CombatDisabledByGM',
          'The GM disabled the HUD for everyone.'
        )
      )
      return false
    }

    if (typeof force !== 'boolean' && !this.#canToggleCombat()) {
      ui.notifications?.warn?.(
        localize('WOD5E_HUD.Settings.CombatControlledByGM', 'The GM controls this option.')
      )
      return this.#combatEnabled()
    }

    const next = typeof force === 'boolean' ? force : !this.#combatEnabled()
    this.combatVisible = next
    if (next) {
      this.renderCombat().catch((error) =>
        console.error('[WOD5E HUD] combat render failed', error)
      )
    } else {
      this.hideCombat()
    }
    void setSetting('combatHud', next)
    return next
  }

  async applyPreferences() {
    this.combatVisible = Boolean(getSetting('combatHud', true))
    this.#applyHotbarVisibility()
    this.#applyUiScale()
    this.#applyMinimalActions()
    await this.refresh({ animate: true })
  }

  #applyMinimalActions() {
    const minimal = Boolean(getSetting('minimalActions', false))
    this.combatRoot?.classList.toggle('wod-minimal-actions', minimal)
  }

  #applyUiScale() {
    const value = getSetting('uiScale', 'default')
    const scale = value === 'large' ? 1.3 : value === 'medium' ? 1.15 : 1
    document.documentElement.style.setProperty('--wod5e-hud-scale', String(scale))
  }

  refreshSettingsApp() {
    this.settingsApp?.render?.(true)
  }

  refreshStoreApp({ resetVerification = false } = {}) {
    if (!this.storeApp?.rendered) return
    if (resetVerification) this.storeApp.invalidateVerification?.()
    this.storeApp.render(true)
  }

  async openStore() {
    const fallback = game.user?.isGM
      ? game.user?.character?.type === 'vampire'
        ? game.user.character
        : [...(game.actors ?? [])].find((entry) => entry.type === 'vampire')
      : null
    const actor =
      this.actor?.type === 'vampire'
        ? this.actor
        : fallback?.type === 'vampire'
          ? fallback
          : null

    if (!actor) {
      const key =
        this.actor && this.actor.type !== 'vampire'
          ? 'WOD5E_HUD.Store.VampireOnly'
          : 'WOD5E_HUD.Store.NoActor'
      const message =
        key === 'WOD5E_HUD.Store.VampireOnly'
          ? 'The store is available for vampires.'
          : 'Select a vampire character first.'
      ui.notifications?.warn?.(localize(key, message))
      return
    }

    if (!getSetting('storeEnabled', true) && !game.user?.isGM) {
      ui.notifications?.warn?.(
        localize('WOD5E_HUD.Store.Disabled', 'The store is disabled by the GM.')
      )
      return
    }

    const configuredSource = getSetting('storeCompendium', '')
    const sourcePack = configuredSource ? game.packs?.get?.(configuredSource) : null
    if (!sourcePack && (game.items?.size ?? 0) === 0) {
      ui.notifications?.warn?.(
        localize(
          'WOD5E_HUD.Store.NoItems',
          'No items imported. Import items from a compendium into the Items tab.'
        )
      )
      return
    }

    try {
      if (this.storeApp && this.storeApp.actor?.id !== actor.id) {
        this.storeApp.close?.()
        this.storeApp = null
      }

      if (!this.storeApp) {
        const { Wod5eStoreApp } = await import('./store-app.mjs')
        this.storeApp = new Wod5eStoreApp({
          actor,
          onChange: () => this.updateStatus()
        })
      }

      this.storeApp.render(true)
    } catch (error) {
      console.error('[WOD5E HUD] failed to open the store', error)
      ui.notifications?.error?.(
        localize('WOD5E_HUD.Store.Unavailable', 'The store is unavailable.')
      )
    }
  }

  async openSettings() {
    if (!this.settingsApp) {
      try {
        const { Wod5eSettingsApp } = await import('./settings-app.mjs')
        this.settingsApp = new Wod5eSettingsApp({
          onChange: () => this.applyPreferences(),
          onResetPosition: () => this.resetPosition(),
          onOpenStore: () => this.openStore()
        })
      } catch (error) {
        console.error('[WOD5E HUD] failed to open settings', error)
        ui.notifications?.error?.(
          localize('WOD5E_HUD.Settings.Unavailable', 'Settings are unavailable.')
        )
        return
      }
    }

    this.settingsApp.render(true)
  }

  #animate() {
    const root = this.combatRoot
    if (!root) return
    if (this._animateTimer) clearTimeout(this._animateTimer)
    root.classList.remove('wod-animating')
    void root.offsetWidth
    root.classList.add('wod-animating')
    this._animateTimer = setTimeout(() => {
      root.classList.remove('wod-animating')
      this._animateTimer = null
    }, 260)
  }

  async #dispatchAction(action, element) {
    switch (action) {
      case 'settings':
        await this.openSettings()
        break
      case 'search':
        await this.openSearch()
        break
      case 'close-search':
        this.closeSearch()
        break
      case 'search-result':
        this.#executeSearchResult(Number(element.dataset.index))
        break
      case 'drawer':
        await this.openDrawer(element.dataset.drawer)
        break
      case 'close-drawer':
        this.closeDrawer()
        break
      case 'xp':
        await this.openStore()
        break
      case 'roll-attribute':
        rollAttribute(this.actor, element.dataset.key)
        break
      case 'roll-skill':
        rollSkill(this.actor, element.dataset.key)
        break
      case 'toggle-skills-filter':
        await this.toggleSkillsFilter()
        break
      case 'toggle-power-group':
        element.closest('.wod-power-group')?.classList.toggle('is-open')
        break
      case 'quick-action':
        await this.#runQuickAction(element.dataset.quick)
        break
      case 'use-item': {
        const item = this.actor?.items?.get?.(element.dataset.itemId)
        if (item) await useItem(this.actor, item)
        break
      }
      default:
        break
    }
  }

  #systemModule(path) {
    const systemId = game.system?.id ?? 'wod5e'
    return import(`/systems/${systemId}/system/${path}`)
  }

  async #runQuickAction(id) {
    const actor = this.actor
    if (!actor || !id) return

    const event = { preventDefault() {}, stopPropagation() {} }

    try {
      switch (id) {
        case 'rouse': {
          // Same dataset as the sheet's Rouse Check button.
          const rollFromDataset = globalThis.WOD5E?.api?.RollFromDataset
          if (typeof rollFromDataset !== 'function') {
            ui.notifications?.error?.(
              localize('WOD5E_HUD.Actions.Failed', 'The action could not be performed.')
            )
            return
          }
          await rollFromDataset({
            dataset: {
              label: localize('WOD5E.VTM.RousingBlood', 'Rousing Blood'),
              disableBasicDice: true,
              useAbsoluteValue: true,
              absoluteValue: 1,
              increaseHunger: true,
              difficulty: 1
            },
            actor
          })
          break
        }
        case 'feeding': {
          const predator = actor.items?.find?.((item) => item.type === 'predatorType')
          if (!predator) {
            ui.notifications?.warn?.(
              localize('WOD5E_HUD.Actions.NoPredator', 'No predator type found for this actor.')
            )
            return
          }
          await rollItem(actor, predator)
          break
        }
        case 'frenzy': {
          const { _onFrenzyRoll } = await this.#systemModule('actor/vtm/scripts/frenzy-roll.js')
          await _onFrenzyRoll.call({ actor }, event)
          break
        }
        case 'willpower': {
          const { _onWillpowerRoll } = await this.#systemModule(
            'actor/scripts/on-willpower-roll.js'
          )
          await _onWillpowerRoll.call({ actor }, event)
          break
        }
        case 'remorse': {
          const { _onRemorseRoll } = await this.#systemModule(
            'actor/vtm/scripts/roll-remorse.js'
          )
          await _onRemorseRoll.call({ actor }, event)
          break
        }
        default:
          return
      }
    } catch (error) {
      console.error(`[WOD5E HUD] quick action "${id}" failed`, error)
      ui.notifications?.error?.(
        localize('WOD5E_HUD.Actions.Failed', 'The action could not be performed.')
      )
    }

    await this.updateStatus()
  }

  #onResize = () => {
    this.positionCombat()
  }

  #bindActions(container) {
    if (!container) return
    container.querySelectorAll('[data-action]').forEach((element) => {
      if (element.dataset.wodBound === '1') return
      element.dataset.wodBound = '1'
      element.addEventListener('click', this.#onActionClick)
      if (element.dataset.action === 'open-sheet') {
        element.addEventListener('dblclick', this.#onSheetDoubleClick)
      }
      if (element.dataset.action === 'blood-check') {
        element.addEventListener('dblclick', this.#onBloodCheckDoubleClick)
      }
    })
  }

  #onActionClick = async (event) => {
    const element = event.currentTarget
    if (!element) return
    const action = element.dataset.action

    event.preventDefault()
    event.stopPropagation()

    if (action === 'open-sheet' || action === 'blood-check') this.#pulseTarget(element)

    if (!['search', 'close-search', 'search-result'].includes(action)) {
      this.#closeSearchIf(action)
    }

    try {
      await this.#dispatchAction(action, element)
    } catch (error) {
      console.error(`[WOD5E HUD] action "${action}" failed`, error)
    }
  }

  #onSheetDoubleClick = (event) => {
    event.preventDefault()
    event.stopPropagation()
    this.actor?.sheet?.render(true)
  }

  #onBloodCheckDoubleClick = (event) => {
    event.preventDefault()
    event.stopPropagation()
    this.#runQuickAction('rouse').catch((error) =>
      console.error('[WOD5E HUD] blood check failed', error)
    )
  }

  #pulseTarget(element) {
    element.classList.remove('wod-clicked')
    void element.offsetWidth
    element.classList.add('wod-clicked')
    setTimeout(() => element.classList.remove('wod-clicked'), 420)
  }

  #onGlobalKeyDown = (event) => {
    if (event.key === 'Escape' && this.searchRoot) {
      event.preventDefault()
      this.closeSearch()
    }
  }

  #onDocumentPointerDown = (event) => {
    if (!this.combatDrawer) return
    if (this.combatRoot?.contains(event.target)) return
    this.closeDrawer()
  }

  async openDrawer(type, { force = false } = {}) {
    if (!this.actor || !this.combatRoot) return
    if (!['attributes', 'skills', 'powers', 'actions'].includes(type)) return

    if (this.combatDrawer === type && !force) {
      this.closeDrawer()
      return
    }

    this.combatDrawer = type
    const slot = this.combatRoot.querySelector('.wod-drawer-slot')
    if (!slot) return

    let context
    let template
    if (type === 'attributes') {
      context = buildAttributesDrawer(this.actor)
      template = TEMPLATES.attributes
    } else if (type === 'skills') {
      context = buildSkillsDrawer(this.actor, this.#skillsFilter())
      template = TEMPLATES.skills
    } else if (type === 'actions') {
      context = buildActionsDrawer(this.actor)
      template = TEMPLATES.actions
    } else {
      context = buildPowersDrawer(this.actor)
      template = TEMPLATES.powers
    }

    slot.innerHTML = await render(template, context)
    this.#bindActions(this.combatRoot)
    const drawer = slot.querySelector('.wod-drawer')
    if (drawer) {
      drawer.dataset.side = 'up'
      requestAnimationFrame(() => drawer.classList.add('is-open'))
    }

    this.combatRoot.querySelectorAll('[data-action="drawer"]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.drawer === type)
    })
  }

  closeDrawer() {
    this.combatDrawer = null
    const slot = this.combatRoot?.querySelector('.wod-drawer-slot')
    if (slot) slot.innerHTML = ''
    this.combatRoot?.querySelectorAll('[data-action="drawer"]').forEach((button) => {
      button.classList.remove('is-active')
    })
  }

  #skillsFilter() {
    return this.skillsFilter ?? getSetting('skillsFilter', 'trained')
  }

  toggleSkillsFilter() {
    const next = this.#skillsFilter() === 'trained' ? 'all' : 'trained'
    this.skillsFilter = next
    void setSetting('skillsFilter', next)
    if (this.combatDrawer === 'skills') {
      this.openDrawer('skills', { force: true }).catch((error) =>
        console.error('[WOD5E HUD] skills drawer failed', error)
      )
    }
  }

  async openSearch() {
    if (!this.actor) return
    if (this.searchRoot) {
      this.searchRoot.querySelector('.wod-search-input')?.focus()
      return
    }

    this.closeDrawer()

    const root = document.createElement('div')
    root.id = SEARCH_ID
    root.style.setProperty('--wod-accent', this.context?.accent ?? '#8a0303')
    document.body.append(root)
    this.searchRoot = root

    root.addEventListener('input', this.#onSearchInput)
    root.addEventListener('keydown', this.#onSearchKeyDown)

    let html
    try {
      html = await render(TEMPLATES.search, {
        title: localize('WOD5E_HUD.Search.Title', 'Search'),
        placeholder: localize(
          'WOD5E_HUD.Search.Placeholder',
          'Search attributes, skills, disciplines...'
        ),
        hint: localize('WOD5E_HUD.Search.Hint', 'Type to filter. Enter to roll or open.')
      })
    } catch (error) {
      console.error('WOD5E HUD | failed to render search', error)
      this.closeSearch()
      return
    }

    root.innerHTML = html
    this.#bindActions(root)

    this.searchState = {
      query: '',
      results: buildSearchResults(this.actor, ''),
      selected: 0
    }
    await this.#renderSearchResults()
    root.querySelector('.wod-search-input')?.focus()
  }

  closeSearch() {
    this.searchRoot?.remove()
    this.searchRoot = null
    this.searchState = { query: '', results: null, selected: 0 }
  }

  #closeSearchIf(action) {
    if (this.searchRoot && action !== 'search') this.closeSearch()
  }

  #onSearchInput = (event) => {
    if (!event.target.closest('.wod-search-input')) return
    this.searchState.query = event.target.value
    this.searchState.results = buildSearchResults(this.actor, event.target.value)
    this.searchState.selected = 0
    this.#renderSearchResults()
  }

  #onSearchKeyDown = (event) => {
    if (!this.searchRoot) return
    const results = this.searchState.results
    const total = results?.flat?.length ?? 0

    if (event.key === 'Escape') {
      event.preventDefault()
      this.closeSearch()
      return
    }

    if (event.key === 'ArrowDown' && total > 0) {
      event.preventDefault()
      this.searchState.selected = clamp(this.searchState.selected + 1, 0, total - 1)
      this.#renderSearchResults()
      return
    }

    if (event.key === 'ArrowUp' && total > 0) {
      event.preventDefault()
      this.searchState.selected = clamp(this.searchState.selected - 1, 0, total - 1)
      this.#renderSearchResults()
      return
    }

    if (event.key === 'Enter' && total > 0) {
      event.preventDefault()
      this.#executeSearchResult(this.searchState.selected)
    }
  }

  async #renderSearchResults() {
    if (!this.searchRoot) return
    const results = this.searchState.results ?? { groups: [], empty: true }
    const groups = results.groups.map((group) => ({
      ...group,
      items: group.items.map((item) => ({
        ...item,
        selected: item.index === this.searchState.selected
      }))
    }))

    const html = await render(TEMPLATES.searchResults, {
      groups,
      empty: results.empty ?? groups.length === 0
    })

    const container = this.searchRoot.querySelector('.wod-search-results')
    if (container) container.innerHTML = html
    this.#bindActions(this.searchRoot)
    container?.querySelector('.wod-search-result.is-selected')?.scrollIntoView({
      block: 'nearest'
    })
  }

  #executeSearchResult(index) {
    const result = this.searchState.results?.flat?.[index]
    if (!result) return
    this.closeSearch()

    if (result.kind === 'action') {
      this.#runQuickAction(result.actionId).catch((error) =>
        console.error('[WOD5E HUD] quick action failed', error)
      )
      return
    }
    if (result.kind === 'attribute') {
      rollAttribute(this.actor, result.key)
      return
    }
    if (result.kind === 'skill') {
      rollSkill(this.actor, result.key)
      return
    }
    if (result.kind === 'drawer') {
      this.openDrawer('powers')
      return
    }
    if (result.kind === 'item') {
      const item = this.actor?.items?.get?.(result.itemId)
      if (item) useItem(this.actor, item)
    }
  }

  isActiveActor(actor) {
    return Boolean(actor && this.actor && actor.id === this.actor.id)
  }

  isActiveToken(tokenDocument) {
    if (!tokenDocument) return false
    if (this.token && tokenDocument.id === this.token.id) return true
    return this.isActiveActor(tokenDocument.actor)
  }

  scheduleStatusUpdate() {
    this._statusRefresh()
  }

  destroy() {
    this.dragCleanup?.()
    this.dragCleanup = null
    this.closeSearch()
    this.closeDrawer()
    this.settingsApp?.close?.()
    this.settingsApp = null
    this.storeApp?.close?.()
    this.storeApp = null
    this._hotbarObserver?.disconnect()
    this._hotbarObserver = null
    this._hotbarEl = null
    this.#syncHotbarVisibility(false)
    document.body?.classList.remove('wod-hide-hotbar')
    document.removeEventListener('pointerdown', this.#onDocumentPointerDown, true)
    document.removeEventListener('keydown', this.#onGlobalKeyDown, true)
    window.removeEventListener('resize', this.#onResize)
    this.combatRoot?.remove()
    this.combatRoot = null
    this.actor = null
    this.token = null
    this.context = null
    if (this._animateTimer) clearTimeout(this._animateTimer)
  }
}
