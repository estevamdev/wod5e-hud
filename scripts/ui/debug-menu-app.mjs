import { localize, getSetting } from '../core/utils.mjs'
import {
  buildDiagnostics,
  copyText,
  diagnosticsText,
  environmentInfo
} from '../core/diagnostics.mjs'
import { checkForModuleUpdate, notifyUpdateAvailable } from '../core/update-check.mjs'
import { invalidateCatalogCache } from '../store/catalog.mjs'
import {
  clearTestStoreRequests,
  createTestStoreRequest,
  isGMOnline,
  pendingStoreRequests
} from '../store/requests.mjs'

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api
const DEBUG_COMMANDS = ['/hud-debug', '/wod5e-hud-debug', '/wod5e-hud debug']

const DEBUG_SECTIONS = [
  {
    id: 'notifications',
    label: 'WOD5E_HUD.Debug.SectionNotifications',
    hint: 'WOD5E_HUD.Debug.SectionNotificationsHint',
    showVersion: true
  },
  {
    id: 'interface',
    label: 'WOD5E_HUD.Debug.SectionInterface',
    hint: 'WOD5E_HUD.Debug.SectionInterfaceHint'
  },
  {
    id: 'data',
    label: 'WOD5E_HUD.Debug.SectionData',
    hint: 'WOD5E_HUD.Debug.SectionDataHint'
  }
]

const actions = new Map()

export function registerDebugAction(action) {
  if (!action?.id || typeof action.run !== 'function') {
    throw new Error('Debug actions require an id and a run function')
  }
  actions.set(action.id, action)
  return action
}

export function listDebugActions() {
  return [...actions.values()]
}

function testResult(result, fallback) {
  if (typeof result === 'string') return { tone: 'success', text: result }
  if (result?.text) return { tone: result.tone ?? 'success', text: result.text }
  return { tone: 'success', text: fallback }
}

registerDebugAction({
  id: 'simulate-update',
  section: 'notifications',
  label: 'WOD5E_HUD.Debug.SimulateUpdate',
  hint: 'WOD5E_HUD.Debug.SimulateUpdateHint',
  icon: 'fa-solid fa-arrow-up-right-dots',
  run: async ({ version }) => {
    const remoteVersion = String(version ?? '').trim()
    if (!remoteVersion) {
      throw new Error(localize('WOD5E_HUD.Debug.VersionRequired', 'Enter a simulated version.'))
    }
    await notifyUpdateAvailable({ remoteVersion, simulated: true })
    return localize(
      'WOD5E_HUD.Debug.SimulateUpdateDone',
      'Simulated update {version} in the notification panel.'
    ).replace('{version}', remoteVersion)
  }
})

registerDebugAction({
  id: 'check-update',
  section: 'notifications',
  label: 'WOD5E_HUD.Debug.CheckUpdate',
  hint: 'WOD5E_HUD.Debug.CheckUpdateHint',
  icon: 'fa-solid fa-arrows-rotate',
  run: async () => {
    const result = await checkForModuleUpdate({ notify: true })
    if (result?.available) {
      return localize(
        'WOD5E_HUD.Debug.CheckUpdateAvailable',
        'Version {version} is available.'
      ).replace('{version}', result.remoteVersion)
    }
    if (result?.error) throw new Error(result.error)
    if (result?.reason) {
      throw new Error(
        localize(
          'WOD5E_HUD.Debug.CheckUpdateBlocked',
          'Update check unavailable: {reason}'
        ).replace('{reason}', result.reason)
      )
    }
    return localize('WOD5E_HUD.Debug.CheckUpdateCurrent', 'Module is up to date.')
  }
})

registerDebugAction({
  id: 'test-request',
  section: 'notifications',
  label: 'WOD5E_HUD.Debug.TestRequest',
  hint: 'WOD5E_HUD.Debug.TestRequestHint',
  icon: 'fa-solid fa-hourglass-half',
  gmOnly: true,
  run: async () => {
    const request = await createTestStoreRequest()
    return localize(
      'WOD5E_HUD.Debug.TestRequestCreated',
      'Test request created for {actor}.'
    ).replace('{actor}', request.actorName)
  }
})

registerDebugAction({
  id: 'clear-test-requests',
  section: 'notifications',
  label: 'WOD5E_HUD.Debug.ClearTestRequests',
  hint: 'WOD5E_HUD.Debug.ClearTestRequestsHint',
  icon: 'fa-solid fa-broom',
  gmOnly: true,
  run: async () => {
    const count = await clearTestStoreRequests()
    return localize(
      'WOD5E_HUD.Debug.TestRequestsCleared',
      '{count} test request(s) removed.'
    ).replace('{count}', count)
  }
})

registerDebugAction({
  id: 'refresh-hud',
  section: 'interface',
  label: 'WOD5E_HUD.Debug.RefreshHud',
  hint: 'WOD5E_HUD.Debug.RefreshHudHint',
  icon: 'fa-solid fa-rotate',
  run: async () => {
    const hud = game.wod5eHud?.hud
    if (!hud?.refresh)
      throw new Error(localize('WOD5E_HUD.Debug.NotReady', 'HUD is not ready.'))
    hud.refresh({ animate: true })
    return localize('WOD5E_HUD.Debug.HudRefreshed', 'HUD refreshed.')
  }
})

registerDebugAction({
  id: 'open-settings',
  section: 'interface',
  label: 'WOD5E_HUD.Debug.OpenSettings',
  hint: 'WOD5E_HUD.Debug.OpenSettingsHint',
  icon: 'fa-solid fa-gear',
  run: async () => {
    if (!game.wod5eHud?.openSettings) {
      throw new Error(localize('WOD5E_HUD.Debug.NotReady', 'HUD is not ready.'))
    }
    await game.wod5eHud.openSettings()
    return localize('WOD5E_HUD.Debug.SettingsOpened', 'Settings window opened.')
  }
})

registerDebugAction({
  id: 'open-store',
  section: 'interface',
  label: 'WOD5E_HUD.Debug.OpenStore',
  hint: 'WOD5E_HUD.Debug.OpenStoreHint',
  icon: 'fa-solid fa-store',
  run: async () => {
    const hud = game.wod5eHud?.hud
    if (!hud?.openStore)
      throw new Error(localize('WOD5E_HUD.Debug.NotReady', 'HUD is not ready.'))
    await hud.openStore()
    if (!hud.storeApp) {
      return {
        tone: 'info',
        text: localize(
          'WOD5E_HUD.Debug.StoreNotOpened',
          'The store did not open. Check the active actor and the catalog.'
        )
      }
    }
    return localize('WOD5E_HUD.Debug.StoreOpened', 'Store window opened.')
  }
})

registerDebugAction({
  id: 'clear-cache',
  section: 'data',
  label: 'WOD5E_HUD.Debug.ClearCache',
  hint: 'WOD5E_HUD.Debug.ClearCacheHint',
  icon: 'fa-solid fa-broom',
  gmOnly: true,
  run: async () => {
    invalidateCatalogCache()
    return localize('WOD5E_HUD.Debug.CacheCleared', 'Catalog cache cleared.')
  }
})

registerDebugAction({
  id: 'copy-diagnostics',
  section: 'data',
  label: 'WOD5E_HUD.Debug.CopyDiagnostics',
  hint: 'WOD5E_HUD.Debug.CopyDiagnosticsHint',
  icon: 'fa-solid fa-copy',
  run: async ({ app }) => {
    await copyText(app.getDiagnosticsText())
    return localize('WOD5E_HUD.Debug.DiagnosticsCopied', 'Diagnostics copied.')
  }
})

registerDebugAction({
  id: 'reload-client',
  section: 'data',
  label: 'WOD5E_HUD.Debug.ReloadClient',
  hint: 'WOD5E_HUD.Debug.ReloadClientHint',
  icon: 'fa-solid fa-rotate-right',
  danger: true,
  confirm: {
    title: 'WOD5E_HUD.Debug.ReloadClient',
    message: 'WOD5E_HUD.Debug.ReloadPrompt'
  },
  run: async () => {
    setTimeout(() => globalThis.location?.reload?.(), 250)
    return localize('WOD5E_HUD.Debug.Reloading', 'Reloading the client...')
  }
})

export class Wod5eDebugApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    tag: 'form',
    id: 'wod5e-hud-debug',
    classes: ['wod-debug-app'],
    window: {
      icon: 'fa-solid fa-bug',
      title: 'WOD5E_HUD.Debug.Title',
      resizable: true
    },
    position: {
      width: 760,
      height: 600
    }
  }

  static PARTS = {
    main: {
      template: 'modules/wod5e-hud/templates/debug-menu.hbs'
    }
  }

  version = '99.0.0'
  lastResult = null
  pendingConfirm = null
  _busy = false
  _diagnosticsRows = []

  async _prepareContext() {
    const data = await super._prepareContext()
    const isGM = Boolean(game.user?.isGM)
    const gmOnline = isGM || isGMOnline()
    const pending = pendingStoreRequests()
    const pendingCount = isGM
      ? pending.length
      : pending.filter((request) => request.userId === game.user?.id).length
    const storeEnabled = Boolean(getSetting('storeEnabled', true))
    const sheetLocked = Boolean(getSetting('lockPlayerSheet', false))
    const catalogLabel = getSetting('storeCompendium', '')
    const updateLabel = localize('WOD5E_HUD.Debug.UpdateManual', 'Run the check action')
    const environment = environmentInfo()
    const diagnosticsRows = buildDiagnostics({
      gmOnline,
      pendingCount,
      storeEnabled,
      sheetLocked,
      catalogLabel,
      updateLabel
    })
    this._diagnosticsRows = diagnosticsRows

    const sections = DEBUG_SECTIONS.map((section) => ({
      id: section.id,
      label: localize(section.label),
      hint: localize(section.hint),
      showVersion: Boolean(section.showVersion),
      actions: listDebugActions()
        .filter((action) => action.section === section.id)
        .map((action) => {
          const gmBlocked = Boolean(action.gmOnly && !isGM)
          return {
            id: action.id,
            label: localize(action.label),
            hint: localize(action.hint),
            icon: action.icon,
            danger: Boolean(action.danger),
            gmOnly: Boolean(action.gmOnly),
            disabled: this._busy || gmBlocked,
            disabledReason: gmBlocked
              ? localize('WOD5E_HUD.Debug.GMOnly', 'Only the GM can run this test.')
              : ''
          }
        })
    })).filter((section) => section.actions.length)

    return {
      ...data,
      isGM,
      version: this.version,
      sections,
      lastResult: this.lastResult,
      pendingConfirm: this.pendingConfirm,
      diagnosticsRows,
      environment,
      commandHint: localize(
        'WOD5E_HUD.Debug.CommandHint',
        'Open with /hud-debug or Alt+Shift+D.'
      )
    }
  }

  async _onRender() {
    await super._onRender()
    const element = this.element
    if (!element) return

    element.addEventListener('submit', (event) => event.preventDefault())

    element.querySelectorAll('[data-debug-action]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        if (button.disabled) return
        await this.#run(button.dataset.debugAction)
      })
    })

    element.querySelectorAll('[data-debug-confirm]').forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault()
        if (button.disabled) return
        if (button.dataset.debugConfirm === 'accept') {
          const pending = this.pendingConfirm
          if (!pending) return
          const action = listDebugActions().find((entry) => entry.id === pending.id)
          if (!action) return
          this.pendingConfirm = null
          await this.#executeAction(action)
          return
        }
        this.pendingConfirm = null
        this.lastResult = {
          tone: 'info',
          icon: 'fa-solid fa-circle-info',
          text: localize('WOD5E_HUD.Debug.Cancelled', 'Cancelled.')
        }
        this.render(true)
      })
    })

    element.querySelectorAll('[data-action="close"]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault()
        this.close()
      })
    })

    element.querySelector('[data-debug-version]')?.addEventListener('input', (event) => {
      this.version = event.target.value
    })
  }

  getDiagnosticsText() {
    return diagnosticsText(this._diagnosticsRows)
  }

  async #run(actionId) {
    if (this._busy) return
    const action = listDebugActions().find((entry) => entry.id === actionId)
    if (!action) return
    if (action.gmOnly && !game.user?.isGM) return

    if (action.confirm) {
      this.pendingConfirm = {
        id: action.id,
        title: localize(action.confirm.title ?? action.label, 'Confirm action'),
        message: localize(action.confirm.message, 'Run this test?'),
        acceptLabel: localize(
          action.confirm.acceptLabel ?? 'WOD5E_HUD.Debug.ReloadConfirm',
          'Confirm'
        ),
        cancelLabel: localize(action.confirm.cancelLabel ?? 'WOD5E_HUD.Cancel', 'Cancel')
      }
      this.lastResult = null
      this.render(true)
      return
    }

    await this.#executeAction(action)
  }

  async #executeAction(action) {
    if (!action || this._busy) return
    if (action.gmOnly && !game.user?.isGM) return

    this.pendingConfirm = null
    this._busy = true
    this.lastResult = {
      tone: 'info',
      icon: 'fa-solid fa-spinner fa-spin',
      text: localize('WOD5E_HUD.Debug.Running', 'Running...')
    }
    this.render(true)

    try {
      const result = await action.run({ app: this, version: this.version })
      const outcome = testResult(result, localize('WOD5E_HUD.Debug.Done', 'Done.'))
      this.lastResult = { ...outcome, icon: this.#resultIcon(outcome.tone) }
    } catch (error) {
      console.error(`WOD5E HUD | debug action ${action.id} failed`, error)
      this.lastResult = {
        tone: 'error',
        icon: 'fa-solid fa-circle-xmark',
        text: error?.message || localize('WOD5E_HUD.Debug.Failed', 'Test failed.')
      }
    } finally {
      this._busy = false
      this.render(true)
    }
  }

  #resultIcon(tone) {
    if (tone === 'error') return 'fa-solid fa-circle-xmark'
    if (tone === 'info') return 'fa-solid fa-circle-info'
    return 'fa-solid fa-circle-check'
  }
}

let debugApp = null

export function openDebugMenu() {
  if (!debugApp) debugApp = new Wod5eDebugApp()
  debugApp.render(true)
  return debugApp
}

function isDebugCommand(text) {
  const normalized = String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
  return DEBUG_COMMANDS.some((command) => normalized === command)
}

export function registerDebugCommands() {
  const ChatLog = foundry.applications?.sidebar?.tabs?.ChatLog
  if (ChatLog?.CHAT_COMMANDS) {
    ChatLog.CHAT_COMMANDS['hud-debug'] = {
      rgx: /^(?:\/hud-debug|\/wod5e-hud-debug|\/wod5e-hud debug)(?:\s|$)/i,
      fn: () => {
        openDebugMenu()
        return false
      }
    }
    return
  }

  // Foundry v13 and older have no CHAT_COMMANDS registry.
  Hooks.on('chatMessage', (chatLog, message) => {
    if (!isDebugCommand(message)) return
    openDebugMenu()
    return false
  })
}
