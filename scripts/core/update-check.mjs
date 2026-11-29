import { MODULE_ID, MODULE_TITLE } from './constants.mjs'
import { localize } from './utils.mjs'

const FALLBACK_REPO = 'https://github.com/estevamdev/wod5e-hud'

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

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

function releaseUrl(fallback = null) {
  if (fallback) return fallback
  const module = globalThis.game?.modules?.get?.(MODULE_ID)
  const url = String(module?.url ?? FALLBACK_REPO).replace(/\/+$/, '')
  return `${url}/releases/latest`
}

function updateMessage(
  remoteVersion,
  localVersion,
  simulated = false,
  customReleaseUrl = null
) {
  const message = localize(
    'WOD5E_HUD.Update.Message',
    'A new version of {module} is available.'
  ).replace('{module}', MODULE_TITLE)
  return `
    <div class="wod-update-notice">
      <header class="wod-update-notice-head">
        <i class="fa-solid fa-arrow-up-from-bracket"></i>
        <strong>${escapeHtml(localize('WOD5E_HUD.Update.Title', 'Update available'))}</strong>
        ${
          simulated
            ? `<span class="wod-update-notice-tag">${escapeHtml(
                localize('WOD5E_HUD.Update.Simulated', 'Test simulation')
              )}</span>`
            : ''
        }
      </header>
      <p>${escapeHtml(message)}</p>
      <div class="wod-update-notice-versions">
        <span>${escapeHtml(
          localize('WOD5E_HUD.Update.Installed', 'Installed version')
        )}<strong>${escapeHtml(localVersion)}</strong></span>
        <span>${escapeHtml(
          localize('WOD5E_HUD.Update.Available', 'New version')
        )}<strong>${escapeHtml(remoteVersion)}</strong></span>
      </div>
      <a class="wod-update-notice-link" href="${escapeHtml(
        releaseUrl(customReleaseUrl)
      )}" target="_blank" rel="noopener">
        ${escapeHtml(localize('WOD5E_HUD.Update.OpenRelease', 'Open release'))}
      </a>
    </div>`
}

async function sendUpdateNotice({
  remoteVersion,
  localVersion,
  simulated = false,
  releaseUrl: customReleaseUrl = null
}) {
  if (!globalThis.game?.user?.isGM) {
    globalThis.ui?.notifications?.warn?.(
      localize('WOD5E_HUD.Update.GMOnly', 'Only the GM can receive module update notices.')
    )
    return null
  }

  const ChatClass =
    globalThis.ChatMessage ?? globalThis.foundry?.documents?.ChatMessage?.implementation
  if (typeof ChatClass?.create !== 'function') return null

  return ChatClass.create({
    content: updateMessage(remoteVersion, localVersion, simulated, customReleaseUrl),
    speaker: { alias: MODULE_TITLE },
    whisper: [globalThis.game.user.id],
    flags: {
      [MODULE_ID]: {
        updateNotice: true,
        remoteVersion,
        localVersion,
        simulated
      }
    }
  })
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
      return { available: false, localVersion, remoteVersion }
    }

    if (notify) {
      await sendUpdateNotice({
        remoteVersion,
        localVersion,
        releaseUrl: release?.html_url,
        simulated: false
      })
    }
    return { available: true, localVersion, remoteVersion, releaseUrl: release?.html_url }
  } catch (error) {
    console.warn('WOD5E HUD | update check failed', error)
    return { available: false, localVersion, error: error.message }
  }
}

export async function notifyUpdateAvailable({
  remoteVersion = '999.0.0',
  localVersion = null,
  releaseUrl: customReleaseUrl = null,
  simulated = true
} = {}) {
  if (!globalThis.game?.user?.isGM) {
    globalThis.ui?.notifications?.warn?.(
      localize('WOD5E_HUD.Update.GMOnly', 'Only the GM can receive module update notices.')
    )
    return null
  }

  const module = globalThis.game?.modules?.get?.(MODULE_ID)
  return sendUpdateNotice({
    remoteVersion,
    localVersion: localVersion ?? String(module?.version ?? '0.0.0'),
    releaseUrl: customReleaseUrl,
    simulated
  })
}
