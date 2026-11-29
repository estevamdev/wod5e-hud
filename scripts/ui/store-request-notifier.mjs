import { localize } from '../core/utils.mjs'
import { storeTypeLabel } from '../store/labels.mjs'
import {
  approveStoreRequest,
  pendingStoreRequests,
  rejectStoreRequest
} from '../store/requests.mjs'

const TEMPLATE = 'modules/wod5e-hud/templates/store-request-notifier.hbs'
const UPDATE_HOOK = 'wod5e-hud.updateNotice'

function formatDate(timestamp) {
  if (!timestamp) return ''
  try {
    return new Date(Number(timestamp)).toLocaleString(globalThis.game?.i18n?.lang, {
      dateStyle: 'short',
      timeStyle: 'short'
    })
  } catch {
    return ''
  }
}

function costLabel(request) {
  if (request.payment === 'resources') {
    return `${localize('WOD5E_HUD.Store.Resources', 'Resources')} ${request.resourceLevel ?? 0}`
  }
  return `${Number(request.cost) || 0} XP`
}

function updateTitle(kind) {
  if (kind === 'current') {
    return localize('WOD5E_HUD.Update.UpToDateTitle', 'Module up to date')
  }
  if (kind === 'error') {
    return localize('WOD5E_HUD.Update.CheckFailedTitle', 'Update check failed')
  }
  return localize('WOD5E_HUD.Update.AvailableTitle', 'Update available')
}

class StoreRequestNotifier {
  element = null
  _known = new Set()
  _updates = []
  _busy = false

  ensure() {
    if (this.element?.isConnected) return this.element

    const element = document.createElement('aside')
    element.id = 'wod5e-hud-store-requests'
    element.className = 'wod-request-notifier'
    element.hidden = true
    element.addEventListener('click', (event) => this.#onClick(event))
    document.body.append(element)
    this.element = element
    return element
  }

  hide() {
    if (this.element) this.element.hidden = true
  }

  async addUpdate(notice) {
    if (!globalThis.game?.user?.isGM || !notice) return
    if (!notice.simulated) {
      this._updates = this._updates.filter(
        (entry) =>
          !(
            entry.kind === notice.kind &&
            entry.remoteVersion === notice.remoteVersion &&
            entry.localVersion === notice.localVersion
          )
      )
    }
    this._updates = [
      {
        ...notice,
        id: `${notice.kind}:${notice.remoteVersion ?? ''}:${
          notice.localVersion ?? ''
        }:${Date.now()}`
      },
      ...this._updates
    ].slice(0, 5)
    await this.render(pendingStoreRequests())
  }

  async refresh({ show = true } = {}) {
    if (!globalThis.game?.user?.isGM) return this.hide()

    const requests = pendingStoreRequests()
    const current = new Set(requests.map((request) => request.id))
    const hasNew = requests.some((request) => !this._known.has(request.id))
    this._known = current

    if (requests.length === 0 && this._updates.length === 0) {
      this.hide()
      return
    }

    const visible = Boolean(this.element && !this.element.hidden)
    if (show || hasNew || visible || this._updates.length) await this.render(requests)
  }

  async render(requests) {
    const element = this.ensure()
    const renderer =
      foundry.applications?.handlebars?.renderTemplate ?? globalThis.renderTemplate
    if (typeof renderer !== 'function') return

    const context = {
      title: localize('WOD5E_HUD.Store.NotificationTitle', 'Notifications'),
      hint: localize(
        'WOD5E_HUD.Store.NotificationHint',
        'Module updates and pending purchase requests.'
      ),
      updatesLabel: localize('WOD5E_HUD.Store.UpdatesSection', 'Updates'),
      pendingLabel: localize('WOD5E_HUD.Store.PendingSection', 'Pending purchases'),
      openLabel: localize('WOD5E_HUD.Store.ViewPending', 'View pending'),
      approveLabel: localize('WOD5E_HUD.Store.Approve', 'Approve'),
      rejectLabel: localize('WOD5E_HUD.Store.Reject', 'Reject'),
      closeLabel: localize('WOD5E_HUD.Store.Dismiss', 'Close'),
      simulatedLabel: localize('WOD5E_HUD.Update.Simulated', 'Simulation'),
      openReleaseLabel: localize('WOD5E_HUD.Update.OpenRelease', 'Open release'),
      dismissLabel: localize('WOD5E_HUD.Update.Dismiss', 'Dismiss'),
      count: requests.length + this._updates.length,
      updates: this._updates.map((notice) => ({
        ...notice,
        title: updateTitle(notice.kind),
        showVersions: notice.kind === 'available',
        showRelease: Boolean(notice.releaseUrl)
      })),
      requests: requests.map((request) => ({
        ...request,
        date: formatDate(request.createdAt),
        typeLabel: storeTypeLabel(request.type),
        costLabel: costLabel(request)
      }))
    }

    element.innerHTML = await renderer(TEMPLATE, context)
    element.hidden = false
    element.classList.toggle('is-busy', this._busy)
  }

  async #onClick(event) {
    const button = event.target.closest('[data-request-action]')
    if (!button || button.disabled) return
    event.preventDefault()

    const action = button.dataset.requestAction
    if (action === 'close') {
      this._updates = []
      this.hide()
      return
    }
    if (action === 'dismiss-update') {
      const updateId = button.closest('[data-update-id]')?.dataset.updateId
      this._updates = this._updates.filter((entry) => entry.id !== updateId)
      const requests = pendingStoreRequests()
      if (this._updates.length === 0 && requests.length === 0) this.hide()
      else await this.render(requests)
      return
    }
    if (action === 'open-store') {
      await this.#openStore()
      return
    }

    const requestId = button.closest('[data-request-id]')?.dataset.requestId
    if (!requestId || this._busy) return

    this._busy = true
    this.element?.classList.add('is-busy')
    try {
      if (action === 'approve') {
        await approveStoreRequest(requestId)
        globalThis.ui?.notifications?.info?.(
          localize('WOD5E_HUD.Store.RequestApproved', 'Purchase approved.')
        )
      }
      if (action === 'reject') {
        await rejectStoreRequest(requestId)
        globalThis.ui?.notifications?.warn?.(
          localize('WOD5E_HUD.Store.RequestRejected', 'Purchase rejected.')
        )
      }
      await this.refresh({ show: false })
    } catch (error) {
      console.error('WOD5E HUD | request notification action failed', error)
      globalThis.ui?.notifications?.error?.(error.message)
    } finally {
      this._busy = false
      this.element?.classList.remove('is-busy')
    }
  }

  async #openStore() {
    const hud = globalThis.game?.wod5eHud?.hud
    if (!hud?.openStore) return
    await hud.openStore()
    if (hud.storeApp) {
      hud.storeApp.activeNav = 'pending'
      hud.storeApp.activeSub = null
      await hud.storeApp.render(true)
    }
    this.hide()
  }
}

export function registerStoreRequestNotifier() {
  const notifier = new StoreRequestNotifier()

  Hooks.on(UPDATE_HOOK, (notice) => {
    notifier.addUpdate(notice).catch((error) => {
      console.error('WOD5E HUD | update notifier failed', error)
    })
  })

  Hooks.on('updateSetting', (setting) => {
    if (!globalThis.game?.user?.isGM) return
    if (!String(setting?.key ?? '').endsWith('storeRequests')) return
    notifier.refresh({ show: true }).catch((error) => {
      console.error('WOD5E HUD | request notifier refresh failed', error)
    })
  })

  if (globalThis.game?.user?.isGM) {
    notifier.refresh({ show: false }).catch((error) => {
      console.error('WOD5E HUD | request notifier refresh failed', error)
    })
  }
}
