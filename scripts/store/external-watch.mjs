import { STORE_UPDATE } from '../core/constants.mjs'
import { reconcileExternalChanges } from './rules.mjs'

export function registerExternalChangeWatcher() {
  Hooks.on('updateActor', (actor, changes, options, userId) => {
    if (options?.[STORE_UPDATE]) return
    if (userId && globalThis.game?.user?.id && userId !== globalThis.game.user.id) return
    reconcileExternalChanges(actor).catch((error) => {
      console.error('WOD5E HUD | external change reconciliation failed', error)
    })
  })
}
