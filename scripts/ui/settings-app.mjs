import { getSetting, localize, setSetting } from '../core/utils.mjs'
import { resetModuleSettings } from '../core/settings.mjs'
import { invalidateCatalogCache, storePackOptions } from '../store/catalog.mjs'

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api
const SETTINGS_DIALOG_CLASSES = ['wod5e', 'wod-store-dialog']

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
      resizable: false
    },
    position: {
      width: 430
    }
  }

  static PARTS = {
    main: {
      template: 'modules/wod5e-hud/templates/settings.hbs'
    }
  }

  activeTab = 'player'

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
    const tabs = [
      {
        id: 'player',
        label: 'WOD5E_HUD.Settings.TabPlayer',
        icon: 'fa-solid fa-user'
      }
    ]

    if (isGM) {
      tabs.push(
        {
          id: 'gm-table',
          label: 'WOD5E_HUD.Settings.TabTable',
          icon: 'fa-solid fa-dice-d20'
        },
        {
          id: 'gm-store',
          label: 'WOD5E_HUD.Settings.TabStore',
          icon: 'fa-solid fa-store'
        },
        {
          id: 'gm-locks',
          label: 'WOD5E_HUD.Settings.TabLocks',
          icon: 'fa-solid fa-lock'
        }
      )
    }

    return {
      ...data,
      isGM,
      tabs,
      activeTab: this.activeTab,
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
      storeEnabled: Boolean(getSetting('storeEnabled', true)),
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

    this.activateTab(this.activeTab)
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

  activateTab(tab = 'player') {
    const gmTabs = new Set(['gm-table', 'gm-store', 'gm-locks'])
    this.activeTab = !game.user?.isGM && gmTabs.has(tab) ? 'player' : tab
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
