import { MODULE_ID, MODULE_TITLE } from './constants.mjs'
import { localize } from './utils.mjs'

const FALLBACK_REPO = 'https://github.com/estevamdev/wod5e-hud'
const UPDATE_HOOK = 'wod5e-hud.updateNotice'

function versionParts(version) {
  return String(version ?? '')
    .replace(/^v/i, '')
    .split(/[.-]/)
    .slice(0, 3)
    .map((part) => Number.parseInt(part, 10) || 0)
}

function isNewerVersion(remoteVersion, localVersion) {
  const remote = versionParts(remoteVersion)
  const local = versionParts(localVersion)
  for (let index = 0; index < 3; index += 1) {
    if (remote[index] > local[index]) return true
    if (remote[index] < local[index]) return false
  }
  return false
}

function moduleRepository() {
  const module = globalThis.game?.modules?.get?.(MODULE_ID)
  const url = String(module?.url ?? FALLBACK_REPO)
  const match = url.match(/github\.com\/([^/]+)\/([^/?#]+)/i)
  return match ? { owner: match[1], repo: match[2] } : null
}

function updateNotificationText({ remoteVersion, localVersion, simulated = false }) {
  const key = simulated ? 'WOD5E_HUD.Update.SimulatedNotice' : 'WOD5E_HUD.Update.Notice'
  const fallback = simulated
    ? 'Update simulation for {module}: {installed} → {available}.'
    : 'Update available for {module}: {installed} → {available}.'
  return localize(key, fallback)
    .replace('{module}', MODULE_TITLE)
    .replace('{installed}', localVersion)
    .replace('{available}', remoteVersion)
}

function emitUpdateNotice(notice) {
  if (!globalThis.game?.user?.isGM) {
    globalThis.ui?.notifications?.warn?.(
      localize('WOD5E_HUD.Update.GMOnly', 'Only the GM can receive module update notices.')
    )
    return null
  }

  Hooks.callAll(UPDATE_HOOK, notice)
  return notice
}

function updateAvailableNotice({ remoteVersion, localVersion, simulated = false, releaseUrl }) {
  return {
    kind: 'available',
    message: updateNotificationText({ remoteVersion, localVersion, simulated }),
    remoteVersion,
    localVersion,
    simulated,
    releaseUrl
  }
}

export async function checkForModuleUpdate({ notify = true } = {}) {
  if (!globalThis.game?.user?.isGM) return { available: false, reason: 'not-gm' }

  const module = globalThis.game?.modules?.get?.(MODULE_ID)
  const localVersion = String(module?.version ?? '0.0.0')
  const repo = moduleRepository()
  if (!repo) return { available: false, localVersion, reason: 'no-repository' }

  try {
    const response = await fetch(
      `https://api.github.com/repos/${repo.owner}/${repo.repo}/releases/latest`,
      {
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json' }
      }
    )
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`)
    const release = await response.json()
    const remoteVersion = String(release?.tag_name ?? '').replace(/^v/i, '')
    if (!remoteVersion || !isNewerVersion(remoteVersion, localVersion)) {
      if (notify) {
        emitUpdateNotice({
          kind: 'current',
          message: localize(
            'WOD5E_HUD.Update.UpToDate',
            'WOD5E HUD {version} is up to date.'
          ).replace('{version}', localVersion),
          localVersion,
          remoteVersion
        })
      }
      return { available: false, localVersion, remoteVersion }
    }

    if (notify) {
      emitUpdateNotice(
        updateAvailableNotice({
          remoteVersion,
          localVersion,
          simulated: false,
          releaseUrl: release?.html_url
        })
      )
    }
    return {
      available: true,
      localVersion,
      remoteVersion,
      releaseUrl: release?.html_url
    }
  } catch (error) {
    console.warn('WOD5E HUD | update check failed', error)
    if (notify) {
      emitUpdateNotice({
        kind: 'error',
        message: localize(
          'WOD5E_HUD.Update.CheckFailed',
          'Could not check for WOD5E HUD updates.'
        ),
        localVersion
      })
    }
    return { available: false, localVersion, error: error.message }
  }
}

export async function notifyUpdateAvailable({
  remoteVersion = '999.0.0',
  localVersion = null,
  simulated = true
} = {}) {
  const module = globalThis.game?.modules?.get?.(MODULE_ID)
  return emitUpdateNotice(
    updateAvailableNotice({
      remoteVersion,
      localVersion: localVersion ?? String(module?.version ?? '0.0.0'),
      simulated
    })
  )
}
