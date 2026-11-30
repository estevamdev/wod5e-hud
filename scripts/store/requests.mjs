import { MODULE_ID } from '../core/constants.mjs'
import { getSetting, localize, setSetting } from '../core/utils.mjs'
import { buildCatalog } from './catalog.mjs'
import { purchase, purchasePower, purchaseSpecialty } from './transactions.mjs'

const CHANNEL = `module.${MODULE_ID}`
const MAX_REQUESTS = 100

export function isGMOnline() {
  return [...(globalThis.game?.users ?? [])].some((user) => user.isGM && user.active)
}

export function getStoreRequests() {
  try {
    const data = getSetting('storeRequests', { requests: [] })
    return Array.isArray(data?.requests) ? data.requests : []
  } catch {
    return []
  }
}

export function pendingStoreRequests() {
  return getStoreRequests().filter((request) => request.status === 'pending')
}

export function storeRequestKey(actorId, key) {
  return `${actorId}:${key}`
}

function saveStoreRequests(requests) {
  return setSetting('storeRequests', { requests: requests.slice(-MAX_REQUESTS) })
}

export async function requestStorePurchase(actor, payload, summary) {
  if (!actor) throw new Error(localize('WOD5E_HUD.Store.NoActor', 'Select a character first.'))
  if (globalThis.game?.user?.isGM) {
    throw new Error(localize('WOD5E_HUD.Store.GMNoRequest', 'The GM does not need approval.'))
  }
  if (summary.payment !== 'resources') {
    throw new Error(
      localize(
        'WOD5E_HUD.Store.ResourceApprovalOnly',
        'Only purchases paid with Resources require approval.'
      )
    )
  }
  if (!isGMOnline()) {
    throw new Error(localize('WOD5E_HUD.Store.GMOffline', 'No GM is online.'))
  }

  const request = {
    id: globalThis.foundry?.utils?.randomID?.(16) ?? `${Date.now()}${Math.random()}`,
    key: summary.key,
    actorId: actor.id,
    actorName: actor.name,
    actorImg: actor.img ?? '',
    userId: globalThis.game?.user?.id ?? null,
    userName: globalThis.game?.user?.name ?? '',
    createdAt: Date.now(),
    status: 'pending',
    label: summary.label,
    type: summary.type,
    cost: Math.max(0, Number(summary.cost) || 0),
    payment: summary.payment ?? 'xp',
    resourceLevel: summary.resourceLevel ?? null,
    payload
  }

  globalThis.game?.socket?.emit?.(CHANNEL, { type: 'store-request', request })
  return request
}

function testRequestActor(actor = null) {
  if (actor?.type === 'vampire') return actor
  const controlled = globalThis.canvas?.tokens?.controlled?.find(
    (token) => token.actor?.type === 'vampire'
  )?.actor
  if (controlled) return controlled
  const character = globalThis.game?.user?.character
  if (character?.type === 'vampire') return character
  return [...(globalThis.game?.actors ?? [])].find((entry) => entry.type === 'vampire') ?? null
}

export async function createTestStoreRequest(actor = null) {
  if (!globalThis.game?.user?.isGM) {
    throw new Error(localize('WOD5E_HUD.Debug.GMOnly', 'Only the GM can run this test.'))
  }
  const target = testRequestActor(actor)
  if (!target) {
    throw new Error(
      localize('WOD5E_HUD.Debug.NoActor', 'No vampire actor found for the test request.')
    )
  }

  const id = globalThis.foundry?.utils?.randomID?.(16) ?? `${Date.now()}${Math.random()}`
  const request = {
    id,
    key: `test:${id}`,
    actorId: target.id,
    actorName: target.name,
    actorImg: target.img ?? '',
    userId: globalThis.game?.user?.id ?? null,
    userName: globalThis.game?.user?.name ?? '',
    createdAt: Date.now(),
    status: 'pending',
    label: localize('WOD5E_HUD.Debug.TestRequestLabel', 'Test purchase request'),
    type: 'test',
    cost: 0,
    payment: 'resources',
    resourceLevel: 1,
    payload: { kind: 'test' },
    test: true
  }

  await saveStoreRequests([...getStoreRequests(), request])
  return request
}

export async function clearTestStoreRequests() {
  if (!globalThis.game?.user?.isGM) return 0
  const requests = getStoreRequests()
  const remaining = requests.filter((request) => !request.test)
  if (remaining.length !== requests.length) await saveStoreRequests(remaining)
  return requests.length - remaining.length
}

async function receiveStoreRequest(request) {
  if (!globalThis.game?.user?.isGM) return
  if (!request?.id || !request.actorId) return
  const actor = globalThis.game?.actors?.get?.(request.actorId)
  if (!actor || actor.type !== 'vampire') return

  const requester = globalThis.game?.users?.get?.(request.userId)
  const ownership = globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3
  if (requester && typeof actor.testUserPermission === 'function') {
    if (!actor.testUserPermission(requester, ownership)) return
  }

  const current = getStoreRequests()
  if (current.some((entry) => entry.id === request.id)) return
  await saveStoreRequests([...current, { ...request, status: 'pending' }])
}

function applyTarget(option, targetLevel) {
  if (targetLevel === null || targetLevel === undefined) return
  const target = Number(targetLevel)
  if (!Number.isFinite(target)) {
    throw new Error(localize('WOD5E_HUD.Store.Changed', 'The actor changed. Reopen the store.'))
  }

  if (['advantage', 'flaw', 'bloodPotency'].includes(option.type)) {
    const level =
      option.levels?.find((entry) => Number(entry.level) === target) ??
      (Number(option.level) === target ? option : null)
    if (!level) {
      throw new Error(
        localize('WOD5E_HUD.Store.Changed', 'The actor changed. Reopen the store.')
      )
    }
    option.next = level.level
    option.cost = level.cost
    option.free = Boolean(level.free)
    if (level.data) option.itemData = level.data
    if (option.type !== 'bloodPotency') option.toPoints = level.level
    return
  }

  if (Number(option.next) !== target) {
    throw new Error(localize('WOD5E_HUD.Store.Changed', 'The actor changed. Reopen the store.'))
  }
}

async function resolveRequest(actor, payload) {
  if (!payload || payload.kind === 'specialty') return { specialty: true }

  const catalog = await buildCatalog(actor)
  const find = (id) => catalog.options.find((option) => option.id === id)

  if (payload.kind === 'power-raise') {
    const discipline = find(payload.disciplineId)
    const power = find(payload.powerId)
    if (!discipline || !power) {
      throw new Error(
        localize('WOD5E_HUD.Store.Changed', 'The actor changed. Reopen the store.')
      )
    }
    return { discipline, power }
  }

  if (payload.kind === 'power') {
    const option = find(payload.optionId)
    if (!option) {
      throw new Error(
        localize('WOD5E_HUD.Store.Changed', 'The actor changed. Reopen the store.')
      )
    }
    return { option, powerOnly: true }
  }

  const option = find(payload.optionId)
  if (!option) {
    throw new Error(localize('WOD5E_HUD.Store.Changed', 'The actor changed. Reopen the store.'))
  }
  applyTarget(option, payload.targetLevel)
  return { option }
}

async function removeRequest(requestId, status) {
  const requests = getStoreRequests()
  const request = requests.find((entry) => entry.id === requestId) ?? null
  await saveStoreRequests(requests.filter((entry) => entry.id !== requestId))
  if (request) {
    globalThis.game?.socket?.emit?.(CHANNEL, {
      type: 'store-decision',
      request: { ...request, status }
    })
  }
  return request
}

export async function approveStoreRequest(requestId) {
  if (!globalThis.game?.user?.isGM) return null
  const request = getStoreRequests().find(
    (entry) => entry.id === requestId && entry.status === 'pending'
  )
  if (!request) return null

  if (request.test || request.payload?.kind === 'test') {
    await removeRequest(requestId, 'approved')
    return request
  }

  if (!getSetting('storeEnabled', true)) {
    throw new Error(localize('WOD5E_HUD.Store.Disabled', 'The store is disabled by the GM.'))
  }

  const actor = globalThis.game?.actors?.get?.(request.actorId)
  if (!actor) {
    throw new Error(localize('WOD5E_HUD.Store.NoActor', 'Select a character first.'))
  }

  const requester = globalThis.game?.users?.get?.(request.userId) ?? {
    id: request.userId,
    name: request.userName
  }

  if (request.payload?.kind === 'specialty') {
    await purchaseSpecialty(actor, request.payload.skillKey, request.payload.name, {
      requester
    })
  } else {
    const resolved = await resolveRequest(actor, request.payload)
    if (resolved.power) {
      await purchase(actor, resolved.discipline, { power: resolved.power, requester })
    } else if (resolved.powerOnly) {
      await purchasePower(actor, resolved.option, { requester })
    } else {
      await purchase(actor, resolved.option, { requester })
    }
  }

  await removeRequest(requestId, 'approved')
  return request
}

export async function rejectStoreRequest(requestId) {
  if (!globalThis.game?.user?.isGM) return null
  return removeRequest(requestId, 'rejected')
}

export function registerStoreRequests() {
  globalThis.game?.socket?.on?.(CHANNEL, async (message) => {
    if (!message) return
    try {
      if (message.type === 'store-request') {
        await receiveStoreRequest(message.request)
      }
      if (
        message.type === 'store-decision' &&
        message.request?.userId === globalThis.game?.user?.id
      ) {
        const approved = message.request.status === 'approved'
        globalThis.ui?.notifications?.[approved ? 'info' : 'warn']?.(
          localize(
            approved ? 'WOD5E_HUD.Store.RequestApproved' : 'WOD5E_HUD.Store.RequestRejected',
            approved ? 'Your purchase was approved.' : 'Your purchase was rejected.'
          )
        )
      }
    } catch (error) {
      console.error('WOD5E HUD | store request handler failed', error)
    }
  })

  Hooks.on('updateSetting', (setting) => {
    if (String(setting?.key ?? '').endsWith('storeRequests')) {
      globalThis.game?.wod5eHud?.hud?.refreshStoreApp?.()
    }
  })
}
