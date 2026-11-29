import { localize } from '../core/utils.mjs'
import { canEditActor, canUseStore } from './rules.mjs'

const BUTTON_CLASS = 'wod-sheet-store-button'

export function isActorSheet(app) {
  const ActorSheetV2 = globalThis.foundry?.applications?.sheets?.ActorSheetV2
  if (ActorSheetV2) return app instanceof ActorSheetV2
  return Boolean(
    app?.document?.documentName === 'Actor' && app?.options?.classes?.includes('sheet')
  )
}

function actorForApplication(app) {
  if (!isActorSheet(app)) return null
  const actor = app?.actor ?? app?.document
  return actor?.documentName === 'Actor' ? actor : null
}

function headerFor(element) {
  if (!(element instanceof HTMLElement)) return null
  return (
    element.querySelector(':scope > .window-header') ?? element.querySelector('.window-header')
  )
}

function bindButton(button, actor) {
  button.onclick = (event) => {
    event.preventDefault()
    event.stopPropagation()
    globalThis.game?.wod5eHud?.hud?.openStore?.(actor)
  }
}

function applyStoreButton(app, element) {
  const actor = actorForApplication(app)
  if (!actor) return

  const header = headerFor(element)
  if (!header) return

  const existing = header.querySelector(`.${BUTTON_CLASS}`)
  if (!canUseStore(actor) || !canEditActor(actor)) {
    existing?.remove()
    return
  }

  const controls = header.querySelector('[data-action="toggleControls"]')
  if (!controls) return

  if (existing) {
    bindButton(existing, actor)
    return
  }

  const label = localize('WOD5E_HUD.Store.Button', 'Store')
  const button = document.createElement('button')
  button.type = 'button'
  button.className = `header-control icon fa-solid fa-cart-shopping ${BUTTON_CLASS}`
  button.dataset.tooltip = label
  button.setAttribute('aria-label', label)
  bindButton(button, actor)
  controls.before(button)
}

export function registerSheetStoreButton() {
  Hooks.on('renderApplicationV2', applyStoreButton)
}
