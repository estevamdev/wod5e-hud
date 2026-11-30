import { MODULE_ID, MODULE_TITLE } from './constants.mjs'
import { localize } from './utils.mjs'

export function environmentInfo() {
  const module = globalThis.game?.modules?.get?.(MODULE_ID)
  return {
    moduleVersion: String(module?.version ?? '0.0.0'),
    foundryVersion: String(
      globalThis.game?.release?.version ?? globalThis.game?.version ?? '—'
    ),
    systemLabel: `${globalThis.game?.system?.id ?? '—'} ${
      globalThis.game?.system?.version ?? ''
    }`.trim()
  }
}

export function buildDiagnostics({
  gmOnline = false,
  pendingCount = 0,
  storeEnabled = false,
  sheetLocked = false,
  catalogLabel = '',
  updateLabel = ''
} = {}) {
  const environment = environmentInfo()
  return [
    {
      label: localize('WOD5E_HUD.Settings.DiagnosticsModule', 'Module'),
      value: `${MODULE_TITLE} ${environment.moduleVersion}`
    },
    {
      label: localize('WOD5E_HUD.Settings.DiagnosticsFoundry', 'Foundry VTT'),
      value: environment.foundryVersion
    },
    {
      label: localize('WOD5E_HUD.Settings.DiagnosticsSystem', 'Game system'),
      value: environment.systemLabel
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
      value: catalogLabel || localize('WOD5E_HUD.Settings.Automatic', 'Automatic')
    },
    {
      label: localize('WOD5E_HUD.Settings.DiagnosticsLock', 'Sheet lock'),
      value: sheetLocked
        ? localize('WOD5E_HUD.Settings.StateLocked', 'Locked')
        : localize('WOD5E_HUD.Settings.StateUnlocked', 'Unlocked')
    },
    {
      label: localize('WOD5E_HUD.Settings.DiagnosticsUpdate', 'Update check'),
      value: updateLabel
    }
  ]
}

export function diagnosticsText(rows = []) {
  return [
    `${MODULE_TITLE} — diagnostics`,
    ...rows.map((row) => `${row.label}: ${row.value}`)
  ].join('\n')
}

export async function copyText(text) {
  if (globalThis.game?.clipboard?.copyPlainText) {
    await globalThis.game.clipboard.copyPlainText(text)
    return true
  }
  if (globalThis.navigator?.clipboard?.writeText) {
    await globalThis.navigator.clipboard.writeText(text)
    return true
  }

  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.append(area)
  area.select()
  const copied = document.execCommand('copy')
  area.remove()
  if (!copied) throw new Error('Clipboard copy failed')
  return true
}
