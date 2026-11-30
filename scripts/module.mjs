import { MODULE_ID, MODULE_TITLE } from './core/constants.mjs'
import { migrateResourceLockSetting, registerSettings } from './core/settings.mjs'
import { checkForModuleUpdate, notifyUpdateAvailable } from './core/update-check.mjs'
import { Wod5eHud } from './ui/hud.mjs'
import { registerStoreRequests } from './store/requests.mjs'
import { invalidateCatalogCache } from './store/catalog.mjs'
import { registerExternalChangeWatcher } from './store/external-watch.mjs'
import { registerStoreRequestNotifier } from './ui/store-request-notifier.mjs'
import { registerSheetLocks } from './store/sheet-lock.mjs'
import { isActorSheet, registerSheetStoreButton } from './store/sheet-store-button.mjs'
import { openDebugMenu, registerDebugCommands } from './ui/debug-menu-app.mjs'

let activeHud = null
let api = null

function registerKeybindings() {
  game.keybindings.register(MODULE_ID, 'openSearch', {
    name: 'WOD5E_HUD.Search.Title',
    editable: [{ key: 'KeyF', modifiers: ['Alt'] }],
    onDown: () => {
      api?.openSearch()
      return true
    }
  })

  game.keybindings.register(MODULE_ID, 'openSettings', {
    name: 'WOD5E_HUD.Settings.Title',
    editable: [{ key: 'KeyS', modifiers: ['Alt'] }],
    onDown: () => {
      api?.openSettings()
      return true
    }
  })

  game.keybindings.register(MODULE_ID, 'toggleCombatHud', {
    name: 'WOD5E_HUD.Combat',
    editable: [{ key: 'KeyC', modifiers: ['Alt'] }],
    onDown: () => {
      api?.toggleCombat()
      return true
    }
  })

  game.keybindings.register(MODULE_ID, 'openDebugMenu', {
    name: 'WOD5E_HUD.Debug.Title',
    editable: [{ key: 'KeyD', modifiers: ['Alt', 'Shift'] }],
    onDown: () => {
      api?.openDebugMenu()
      return true
    }
  })
}

Hooks.once('init', () => {
  registerSettings()
  registerKeybindings()
  registerDebugCommands()
  console.log(`${MODULE_TITLE} | initializing`)
})

Hooks.once('ready', async () => {
  if (game.system?.id !== 'wod5e') {
    console.warn(`${MODULE_TITLE} | the wod5e system is not active, HUD will stay idle.`)
    return
  }

  try {
    await migrateResourceLockSetting()
    const hud = new Wod5eHud()
    activeHud = hud
    registerStoreRequests()
    registerStoreRequestNotifier()
    registerExternalChangeWatcher()
    registerSheetLocks()
    registerSheetStoreButton()
    await hud.init()
    for (const delay of [250, 750, 1500]) {
      setTimeout(() => hud.positionCombat(), delay)
    }

    api = {
      hud,
      toggleCombat: (force) => hud.toggleCombatHud(force),
      refresh: () => hud.refresh({ animate: true }),
      openSearch: () => hud.openSearch(),
      openSettings: () => hud.openSettings(),
      openDebugMenu: () => openDebugMenu(),
      getActiveActor: () => hud.actor,
      getActiveToken: () => hud.token,
      checkForUpdate: (options) => checkForModuleUpdate(options),
      simulateUpdateAvailable: (version) => notifyUpdateAvailable({ remoteVersion: version })
    }

    const module = game.modules.get(MODULE_ID)
    if (module) module.api = api
    game.wod5eHud = api

    if (game.user?.isGM) {
      setTimeout(() => {
        checkForModuleUpdate({ notify: true }).catch((error) => {
          console.warn(`${MODULE_TITLE} | update check failed`, error)
        })
      }, 1500)
    }

    Hooks.on('controlToken', () => hud.refresh({ animate: true }))
    Hooks.on('userConnected', () => hud.refreshStoreApp())
    Hooks.on('userDisconnected', () => hud.refreshStoreApp())

    Hooks.on('updateActor', (actor) => {
      if (hud.isActiveActor(actor)) hud.scheduleStatusUpdate()
    })

    const refreshStoreForItem = (item) => {
      if (!item?.parent) return
      invalidateCatalogCache('world')
      hud.refreshStoreApp({ resetVerification: true })
    }
    Hooks.on('createItem', refreshStoreForItem)
    Hooks.on('updateItem', refreshStoreForItem)
    Hooks.on('deleteItem', refreshStoreForItem)

    const refreshStoreForFolder = (folder) => {
      if (folder?.type !== 'Item') return
      invalidateCatalogCache('world')
      hud.refreshStoreApp({ resetVerification: true })
    }
    Hooks.on('createFolder', refreshStoreForFolder)
    Hooks.on('updateFolder', refreshStoreForFolder)
    Hooks.on('deleteFolder', refreshStoreForFolder)

    Hooks.on('updateToken', (document, changes) => {
      if (!hud.isActiveToken(document)) return
      if (
        changes.name !== undefined ||
        changes.texture !== undefined ||
        changes.actorId !== undefined ||
        changes.hidden !== undefined ||
        changes.actorLink !== undefined
      ) {
        hud.refresh({ animate: true })
      }
    })

    Hooks.on('deleteToken', (document) => {
      if (hud.isActiveToken(document)) hud.refresh({ animate: true })
    })

    Hooks.on('canvasReady', () => {
      hud.refresh()
      hud.positionCombat()
    })
    Hooks.on('renderHotbar', () => hud.positionCombat())
    Hooks.on('updateUser', (user) => {
      if (user?.id === game.user?.id) hud.refresh()
    })
    Hooks.on('updateSetting', (setting) => {
      if (!setting?.key?.startsWith(`${MODULE_ID}.`)) return
      const key = setting.key.slice(MODULE_ID.length + 1)
      const keys = [
        'combatHud',
        'hideHotbar',
        'minimalActions',
        'allowPlayerCombatToggle',
        'disablePlayerCombatForAll',
        'storeEnabled',
        'undoWindowValue',
        'undoWindowUnit',
        'storeCompendium',
        'lockPlayerSheet',
        'allowPlayerResources'
      ]
      if (!keys.includes(key)) return

      hud.applyPreferences()
      if (hud.actor) hud.refresh()

      if (['allowPlayerCombatToggle', 'disablePlayerCombatForAll'].includes(key)) {
        hud.refreshSettingsApp()
      }

      if (
        ['storeEnabled', 'undoWindowValue', 'undoWindowUnit', 'storeCompendium'].includes(key)
      ) {
        hud.refreshStoreApp({ resetVerification: true })
      }

      if (['lockPlayerSheet', 'allowPlayerResources', 'storeEnabled'].includes(key)) {
        const apps = new Set(Object.values(ui.windows ?? {}))
        const instances = foundry.applications?.instances
        if (instances instanceof Map || typeof instances?.values === 'function') {
          for (const app of instances.values()) apps.add(app)
        } else if (instances && typeof instances === 'object') {
          for (const app of Object.values(instances)) apps.add(app)
        }
        for (const app of apps) {
          if (isActorSheet(app) && typeof app.render === 'function') app.render(true)
        }
      }
    })

    console.log(`${MODULE_TITLE} | ready`)
  } catch (error) {
    console.error(`${MODULE_TITLE} | failed to initialize`, error)
  }
})
