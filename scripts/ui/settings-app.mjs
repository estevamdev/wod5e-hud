import { MODULE_ID, MODULE_TITLE } from '../core/constants.mjs'
import { getSetting, localize, setSetting } from '../core/utils.mjs'
import { resetModuleSettings } from '../core/settings.mjs'
import { checkForModuleUpdate } from '../core/update-check.mjs'
import { invalidateCatalogCache, storePackOptions } from '../store/catalog.mjs'
import { isGMOnline, pendingStoreRequests } from '../store/requests.mjs'

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api
const SETTINGS_DIALOG_CLASSES = ['wod5e', 'wod-store-dialog']
const GM_TABS = new Set(['locks', 'system'])

/**
 * Player-facing settings window for the HUD.
 * Player options are only editable when the GM allows them; the GM permissions
 * live in their own tabs.
 */
export class Wod5eSettingsApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    tag: 'form',
    id: 'wod5e-hud-settings',
    classes: ['wod-settings-app'],
    window: {
      icon: 'fa-solid fa-gear',
      title: 'WOD5E_HUD.Settings.Title',
      resizable: true
    },
    position: {
      width: 780,
      height: 620
    }
  }

  static PARTS = {
    main: {
      template: 'modules/wod5e-hud/templates/settings.hbs'
    }
  }

  activeTab = 'overview'
  updateState = 'idle'
  remoteVersion = ''
  _checkingUpdate = false
  _diagnosticsRows = []

  constructor({ onChange, onResetPosition, onOpenStore, ...options } = {}) {
    super(options)
    this.onChange = onChange ?? (() => {})
    this.onResetPosition = onResetPosition ?? (() => {})
    this.onOpenStore = onOpenStore ?? (() => {})
  }

  async _prepareContext() {
    const data = await super._prepareContext()
    const isGM = Boolean(game.user?.isGM)
    const uiScale = getSetting('uiScale', 'default')
    const worldCombatDisabled = Boolean(getSetting('disablePlayerCombatForAll', false))
    const allowCombatToggle = Boolean(getSetting('allowPlayerCombatToggle', true))
    const rawUndoWindow = Number(getSetting('undoWindowValue', 24))
    const undoWindowValue = Number.isFinite(rawUndoWindow) ? Math.max(0, rawUndoWindow) : 24
    const undoWindowUnit = getSetting('undoWindowUnit', 'hours')
    const unitOptions = [
      { id: 'minutes', label: 'WOD5E_HUD.Store.Minutes' },
      { id: 'hours', label: 'WOD5E_HUD.Store.Hours' },
      { id: 'days', label: 'WOD5E_HUD.Store.Days' }
    ]
    for (const option of unitOptions) option.selected = option.id === undoWindowUnit
    const packOptions = storePackOptions()
    const selectedPack = getSetting('storeCompendium', '')
    for (const option of packOptions) option.selected = option.id === selectedPack
    const lockPlayerSheet = Boolean(getSetting('lockPlayerSheet', false))
    const allowPlayerResources =
      lockPlayerSheet && Boolean(getSetting('allowPlayerResources', false))
    const storeEnabled = Boolean(getSetting('storeEnabled', true))

    const gmOnline = isGM || isGMOnline()
    const pending = pendingStoreRequests()
    const pendingCount = isGM
      ? pending.length
      : pending.filter((request) => request.userId === game.user?.id).length

    const moduleVersion = String(game.modules?.get?.(MODULE_ID)?.version ?? '0.0.0')
    const foundryVersion = String(game.release?.version ?? game.version ?? '—')
    const systemLabel = `${game.system?.id ?? '—'} ${game.system?.version ?? ''}`.trim()
    const updateStatusLabel = this.#updateStatusLabel()
    const updateTone = this.#updateTone()
    const updateAvailable = this.updateState === 'available'

    const tabs = [
      {
        id: 'overview',
        label: localize('WOD5E_HUD.Settings.TabOverview', 'Overview'),
        hint: localize('WOD5E_HUD.Settings.TabOverviewHint', 'Status of every HUD system'),
        icon: 'fa-solid fa-compass',
        badge: ''
      },
      {
        id: 'hud',
        label: localize('WOD5E_HUD.Settings.TabHud', 'HUD'),
        hint: localize('WOD5E_HUD.Settings.TabHudHint', 'Interface and scale'),
        icon: 'fa-solid fa-sliders',
        badge: ''
      },
      {
        id: 'combat',
        label: localize('WOD5E_HUD.Settings.TabCombat', 'Combat'),
        hint: localize('WOD5E_HUD.Settings.TabCombatHint', 'Combat bar and permissions'),
        icon: 'fa-solid fa-dice-d20',
        badge: ''
      },
      {
        id: 'store',
        label: localize('WOD5E_HUD.Settings.TabStore', 'Store'),
        hint: localize('WOD5E_HUD.Settings.TabStoreHint', 'Catalog, XP and approvals'),
        icon: 'fa-solid fa-store',
        badge: pendingCount ? String(pendingCount) : ''
      }
    ]

    if (isGM) {
      tabs.push(
        {
          id: 'locks',
          label: localize('WOD5E_HUD.Settings.TabLocks', 'Locks'),
          hint: localize('WOD5E_HUD.Settings.TabLocksHint', 'Sheet editing rules'),
          icon: 'fa-solid fa-lock',
          badge: lockPlayerSheet ? '●' : ''
        },
        {
          id: 'system',
          label: localize('WOD5E_HUD.Settings.TabSystem', 'System'),
          hint: localize('WOD5E_HUD.Settings.TabSystemHint', 'Versions and maintenance'),
          icon: 'fa-solid fa-microchip',
          badge: updateAvailable ? '!' : ''
        }
      )
    }

    const overviewCards = [
      {
        id: 'hud',
        label: localize('WOD5E_HUD.Settings.CardHud', 'Interface'),
        hint: localize(
          'WOD5E_HUD.Settings.CardHudHint',
          'Hotbar visibility, scale and action bar.'
        ),
        icon: 'fa-solid fa-bars-staggered',
        tone: 'on',
        status: localize('WOD5E_HUD.Settings.StateActive', 'Active'),
        tab: 'hud'
      },
      {
        id: 'combat',
        label: localize('WOD5E_HUD.Settings.CardCombat', 'Combat HUD'),
        hint: localize(
          'WOD5E_HUD.Settings.CardCombatHint',
          'Combat bar state and player permissions.'
        ),
        icon: 'fa-solid fa-dice-d20',
        tone: worldCombatDisabled ? 'off' : 'on',
        status: worldCombatDisabled
          ? localize('WOD5E_HUD.Settings.StateOff', 'Off')
          : localize('WOD5E_HUD.Settings.StateOn', 'On'),
        tab: 'combat'
      },
      {
        id: 'store',
        label: localize('WOD5E_HUD.Store.Title', 'Store'),
        hint: pendingCount
          ? localize(
              'WOD5E_HUD.Settings.CardStorePending',
              '{count} pending request(s).'
            ).replace('{count}', pendingCount)
          : localize('WOD5E_HUD.Settings.CardStoreHint', 'Catalog, XP purchases and refunds.'),
        icon: 'fa-solid fa-store',
        tone: storeEnabled ? 'on' : 'off',
        status: storeEnabled
          ? localize('WOD5E_HUD.Settings.StateEnabled', 'Enabled')
          : localize('WOD5E_HUD.Settings.StateDisabled', 'Disabled'),
        tab: 'store'
      }
    ]

    if (isGM) {
      overviewCards.push(
        {
          id: 'locks',
          label: localize('WOD5E_HUD.Settings.CardLocks', 'Sheet locks'),
          hint: localize('WOD5E_HUD.Settings.CardLocksHint', 'Fields players can edit.'),
          icon: 'fa-solid fa-lock',
          tone: lockPlayerSheet ? 'on' : 'neutral',
          status: lockPlayerSheet
            ? localize('WOD5E_HUD.Settings.StateLocked', 'Locked')
            : localize('WOD5E_HUD.Settings.StateUnlocked', 'Unlocked'),
          tab: 'locks'
        },
        {
          id: 'system',
          label: localize('WOD5E_HUD.Settings.CardSystem', 'System'),
          hint: localize('WOD5E_HUD.Settings.CardSystemHint', 'Versions, updates and cache.'),
          icon: 'fa-solid fa-microchip',
          tone: updateTone,
          status: updateStatusLabel,
          tab: 'system'
        }
      )
    }

    const alerts = []
    if (!gmOnline) {
      alerts.push({
        tone: 'warn',
        icon: 'fa-solid fa-user-slash',
        title: localize('WOD5E_HUD.Settings.GMOfflineTitle', 'No GM online'),
        text: localize(
          'WOD5E_HUD.Settings.GMOfflineAlert',
          'Resource purchases wait until a GM connects.'
        )
      })
    }
    if (isGM && pendingCount) {
      alerts.push({
        tone: 'info',
        icon: 'fa-solid fa-hourglass-half',
        title: localize('WOD5E_HUD.Settings.PendingTitle', 'Pending requests'),
        text: localize(
          'WOD5E_HUD.Settings.PendingAlert',
          '{count} purchase request(s) waiting for approval.'
        ).replace('{count}', pendingCount)
      })
    }

    const packLabel = selectedPack || localize('WOD5E_HUD.Settings.Automatic', 'Automatic')
    const diagnosticsRows = [
      {
        label: localize('WOD5E_HUD.Settings.DiagnosticsModule', 'Module'),
        value: `${MODULE_TITLE} ${moduleVersion}`
      },
      {
        label: localize('WOD5E_HUD.Settings.DiagnosticsFoundry', 'Foundry VTT'),
        value: foundryVersion
      },
      {
        label: localize('WOD5E_HUD.Settings.DiagnosticsSystem', 'Game system'),
        value: systemLabel
      },
      {
        label: localize('WOD5E_HUD.Settings.DiagnosticsGM', 'GM online'),
        value: gmOnline
          ? localize('WOD5E_HUD.Settings.Yes', 'Yes')
          : localize('WOD5E_HUD.Settings.No', 'No')
      },
      {
        label: localize('WOD5E_HUD.Settings.DiagnosticsPending', 'Pending store requests'),
        value: String(pendingCount)
      },
      {
        label: localize('WOD5E_HUD.Settings.DiagnosticsStore', 'Store'),
        value: storeEnabled
          ? localize('WOD5E_HUD.Settings.StateEnabled', 'Enabled')
          : localize('WOD5E_HUD.Settings.StateDisabled', 'Disabled')
      },
      {
        label: localize('WOD5E_HUD.Settings.DiagnosticsCatalog', 'Store catalog'),
        value: packLabel
      },
      {
        label: localize('WOD5E_HUD.Settings.DiagnosticsLock', 'Sheet lock'),
        value: lockPlayerSheet
          ? localize('WOD5E_HUD.Settings.StateLocked', 'Locked')
          : localize('WOD5E_HUD.Settings.StateUnlocked', 'Unlocked')
      },
      {
        label: localize('WOD5E_HUD.Settings.DiagnosticsUpdate', 'Update check'),
        value: updateStatusLabel
      }
    ]
    this._diagnosticsRows = diagnosticsRows

    return {
      ...data,
      isGM,
      tabs,
      activeTab: this.activeTab,
      moduleVersion,
      foundryVersion,
      systemLabel,
      gmOnline,
      pendingCount,
      overviewCards,
      alerts,
      diagnosticsRows,
      updateState: this.updateState,
      updateStatusLabel,
      updateTone,
      updateAvailable,
      updateRemoteVersion: this.remoteVersion,
      checkingUpdate: this._checkingUpdate,
      combatHud: worldCombatDisabled
        ? false
        : !isGM && !allowCombatToggle
          ? true
          : Boolean(getSetting('combatHud', true)),
      hideHotbar: Boolean(getSetting('hideHotbar', false)),
      minimalActions: Boolean(getSetting('minimalActions', false)),
      scaleOptions: [
        {
          id: 'default',
          label: 'WOD5E_HUD.Settings.ScaleDefault',
          active: uiScale === 'default'
        },
        { id: 'medium', label: 'WOD5E_HUD.Settings.ScaleMedium', active: uiScale === 'medium' },
        { id: 'large', label: 'WOD5E_HUD.Settings.ScaleLarge', active: uiScale === 'large' }
      ],
      allowCombatToggle,
      storeEnabled,
      lockPlayerSheet,
      allowPlayerResources,
      allowResourcesAvailable: lockPlayerSheet,
      undoWindowValue,
      undoWindowUnit,
      unitOptions,
      packOptions,
      combatModeOptions: [
        {
          id: 'enabled',
          label: 'WOD5E_HUD.Settings.StateOn',
          active: !worldCombatDisabled
        },
        {
          id: 'disabled',
          label: 'WOD5E_HUD.Settings.StateOff',
          active: worldCombatDisabled
        }
      ],
      canToggleCombat: !worldCombatDisabled && (isGM || allowCombatToggle),
      combatLockedByForce: worldCombatDisabled,
      combatLockedByPermission: !worldCombatDisabled && !isGM && !allowCombatToggle
    }
  }

  async _onRender() {
    await super._onRender()
    const element = this.element
    if (!element) return

    element.querySelectorAll('[data-tab]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault()
        this.activateTab(button.dataset.tab)
      })
    })

    element.querySelectorAll('[data-tab-jump]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault()
        this.activateTab(button.dataset.tabJump)
      })
    })

    element.querySelectorAll('[data-setting-value]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        if (button.disabled) return
        const key = button.dataset.settingValue

        if (key === 'combatHud') {
          if (getSetting('disablePlayerCombatForAll', false)) {
            ui.notifications?.warn?.(
              localize(
                'WOD5E_HUD.Settings.CombatDisabledByGM',
                'The GM disabled the HUD for everyone.'
              )
            )
            this.render(true)
            return
          }
          if (!game.user?.isGM && !getSetting('allowPlayerCombatToggle', true)) {
            ui.notifications?.warn?.(
              localize(
                'WOD5E_HUD.Settings.CombatControlledByGM',
                'The GM controls this option.'
              )
            )
            this.render(true)
            return
          }
        }

        await setSetting(key, button.dataset.value === 'true')
        await this.onChange()
        this.render(true)
      })
    })

    element.querySelectorAll('[data-combat-mode]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        if (!game.user?.isGM) return
        const mode = button.dataset.combatMode
        await setSetting('disablePlayerCombatForAll', mode === 'disabled')
        this.render(true)
      })
    })

    element.querySelectorAll('[data-world-setting-value]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        if (!game.user?.isGM || button.disabled) return
        const key = button.dataset.worldSettingValue
        const value = button.dataset.value === 'true'
        await setSetting(key, value)
        await this.onChange()
        this.render(true)
      })
    })

    element.querySelectorAll('[data-world-input]').forEach((input) => {
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        input.blur()
      })
      input.addEventListener('change', async () => {
        if (!game.user?.isGM) return
        const key = input.dataset.worldInput
        let value = input.value
        if (key === 'undoWindowValue') value = Math.max(0, Number(value) || 0)
        if (key === 'storeCompendium') invalidateCatalogCache()
        await setSetting(key, value)
        await this.onChange()
        this.render(true)
      })
    })

    element.querySelectorAll('[data-scale]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        await setSetting('uiScale', button.dataset.scale)
        await this.onChange()
        this.render(true)
      })
    })

    element
      .querySelector('[data-action="reset-position"]')
      ?.addEventListener('click', async (event) => {
        event.preventDefault()
        await this.onResetPosition()
      })

    element
      .querySelector('[data-action="reset-player-settings"]')
      ?.addEventListener('click', (event) => {
        event.preventDefault()
        this.#resetSettings('client')
      })

    element
      .querySelector('[data-action="reset-gm-settings"]')
      ?.addEventListener('click', (event) => {
        event.preventDefault()
        this.#resetSettings('world')
      })

    element
      .querySelector('[data-action="open-store"]')
      ?.addEventListener('click', async (event) => {
        event.preventDefault()
        this.close()
        await this.onOpenStore()
      })

    element
      .querySelector('[data-action="check-update"]')
      ?.addEventListener('click', (event) => {
        event.preventDefault()
        this.#checkUpdate()
      })

    element.querySelector('[data-action="clear-cache"]')?.addEventListener('click', (event) => {
      event.preventDefault()
      this.#clearCache()
    })

    element
      .querySelector('[data-action="copy-diagnostics"]')
      ?.addEventListener('click', (event) => {
        event.preventDefault()
        this.#copyDiagnostics()
      })

    this.activateTab(this.activeTab)
  }

  #updateStatusLabel() {
    if (this.updateState === 'checking') {
      return localize('WOD5E_HUD.Settings.UpdateChecking', 'Checking for updates...')
    }
    if (this.updateState === 'current') {
      return localize('WOD5E_HUD.Settings.UpdateCurrent', 'Module is up to date.')
    }
    if (this.updateState === 'available') {
      return localize(
        'WOD5E_HUD.Settings.UpdateAvailableVersion',
        'Version {version} is available.'
      ).replace('{version}', this.remoteVersion)
    }
    if (this.updateState === 'error') {
      return localize('WOD5E_HUD.Settings.UpdateFailed', 'Could not check for updates.')
    }
    return localize('WOD5E_HUD.Settings.UpdateIdle', 'Not checked yet.')
  }

  #updateTone() {
    if (this.updateState === 'available') return 'warn'
    if (this.updateState === 'error') return 'warn'
    if (this.updateState === 'current') return 'on'
    return 'neutral'
  }

  async #checkUpdate() {
    if (this._checkingUpdate || !game.user?.isGM) return
    this._checkingUpdate = true
    this.updateState = 'checking'
    this.render(true)
    try {
      const result = await checkForModuleUpdate({ notify: true })
      if (result?.available) {
        this.updateState = 'available'
        this.remoteVersion = String(result.remoteVersion ?? '')
      } else if (result?.error || result?.reason === 'no-repository') {
        this.updateState = 'error'
      } else {
        this.updateState = 'current'
      }
    } catch (error) {
      console.warn('WOD5E HUD | update check failed', error)
      this.updateState = 'error'
    } finally {
      this._checkingUpdate = false
      this.render(true)
    }
  }

  #clearCache() {
    invalidateCatalogCache()
    ui.notifications?.info?.(
      localize('WOD5E_HUD.Settings.CacheCleared', 'Store catalog cache cleared.')
    )
  }

  #diagnosticsText() {
    const rows = this._diagnosticsRows ?? []
    return [
      `${MODULE_TITLE} — diagnostics`,
      ...rows.map((row) => `${row.label}: ${row.value}`)
    ].join('\n')
  }

  async #copyDiagnostics() {
    const text = this.#diagnosticsText()
    try {
      if (game.clipboard?.copyPlainText) {
        await game.clipboard.copyPlainText(text)
      } else {
        await navigator.clipboard.writeText(text)
      }
      ui.notifications?.info?.(
        localize('WOD5E_HUD.Settings.DiagnosticsCopied', 'Diagnostics copied to the clipboard.')
      )
    } catch (error) {
      console.warn('WOD5E HUD | could not copy diagnostics', error)
      ui.notifications?.warn?.(
        localize('WOD5E_HUD.Settings.DiagnosticsCopyFailed', 'Could not copy diagnostics.')
      )
    }
  }

  async #resetSettings(scope) {
    const isWorld = scope === 'world'
    if (isWorld && !game.user?.isGM) return

    const DialogV2 = foundry.applications?.api?.DialogV2
    if (DialogV2?.confirm) {
      const confirmed = await DialogV2.confirm({
        classes: SETTINGS_DIALOG_CLASSES,
        window: {
          title: localize(
            isWorld
              ? 'WOD5E_HUD.Settings.ResetGMSettingsTitle'
              : 'WOD5E_HUD.Settings.ResetPlayerSettingsTitle',
            isWorld ? 'Reset GM settings' : 'Reset player settings'
          )
        },
        content: `<p>${localize(
          isWorld
            ? 'WOD5E_HUD.Settings.ResetGMSettingsPrompt'
            : 'WOD5E_HUD.Settings.ResetPlayerSettingsPrompt',
          isWorld
            ? 'Restore the module settings for this world? This affects every player and turns the store off. Pending requests are kept.'
            : 'Restore this player settings to the defaults? This affects only this client.'
        )}</p>`,
        yes: {
          label: localize('WOD5E_HUD.Settings.ResetConfirm', 'Restore defaults'),
          default: true
        },
        no: { label: localize('WOD5E_HUD.Cancel', 'Cancel') }
      })
      if (!confirmed) return
    }

    await resetModuleSettings(scope)
    if (!isWorld) await this.onResetPosition()
    if (isWorld) invalidateCatalogCache()
    await this.onChange()
    await this.render(true)
    ui.notifications?.info?.(
      localize(
        isWorld
          ? 'WOD5E_HUD.Settings.ResetGMSettingsSuccess'
          : 'WOD5E_HUD.Settings.ResetPlayerSettingsSuccess',
        isWorld ? 'GM settings restored.' : 'Player settings restored.'
      )
    )
  }

  activateTab(tab = 'overview') {
    this.activeTab = !game.user?.isGM && GM_TABS.has(tab) ? 'overview' : tab
    const element = this.element
    if (!element) return

    element.querySelectorAll('[data-tab]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.tab === this.activeTab)
    })
    element.querySelectorAll('[data-tab-panel]').forEach((panel) => {
      panel.classList.toggle('is-active', panel.dataset.tabPanel === this.activeTab)
    })
  }
}
