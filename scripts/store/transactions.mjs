import { localize } from '../core/utils.mjs'
import { STORE_UPDATE } from '../core/constants.mjs'
import {
  COSTS,
  canEditActor,
  dependentTransactions,
  getTransactions,
  manualExperienceRevertInfo,
  reconcileExternalChanges,
  refundInfo,
  remainingXP,
  revertInfo,
  transactionDelta
} from './rules.mjs'

function getPath(object, path) {
  return String(path)
    .split('.')
    .reduce((value, key) => value?.[key], object)
}

function traitUpdatePath(transaction) {
  return {
    attribute: `system.attributes.${transaction.key}.value`,
    skill: `system.skills.${transaction.key}.value`,
    discipline: `system.disciplines.${transaction.key}.value`,
    bloodPotency: 'system.blood.potency',
    humanity: 'system.humanity.value'
  }[transaction.type]
}

function xpEntryName(label) {
  try {
    return globalThis.game.i18n.format('WOD5E_HUD.Store.PurchaseEntry', { label })
  } catch {
    return `Store: ${label}`
  }
}

function transactionId() {
  return globalThis.foundry?.utils?.randomID?.(16) ?? `${Date.now()}${Math.random()}`
}

function createXPEntry(label, cost) {
  return {
    id: transactionId(),
    name: xpEntryName(label),
    value: -Math.abs(Number(cost) || 0),
    timestamp: Date.now(),
    source: 'wod5e-hud'
  }
}

function pushTransaction(actor, transaction) {
  return [...getTransactions(actor), transaction]
}

function actorFlags(actor, transactions) {
  return {
    'flags.wod5e-hud.transactions': transactions
  }
}

function validatePurchase(actor, option) {
  if (!actor || actor.type !== 'vampire') {
    throw new Error(
      localize('WOD5E_HUD.Store.VampireOnly', 'The store is available for vampires.')
    )
  }
  if (!canEditActor(actor)) {
    throw new Error(localize('WOD5E_HUD.Store.NotOwner', 'Only the actor owner can buy.'))
  }
  if (!option?.available) {
    throw new Error(option?.reason || localize('WOD5E_HUD.Store.Unavailable', 'Unavailable.'))
  }
  if (Number(option.cost) > 0 && remainingXP(actor) < Number(option.cost)) {
    throw new Error(localize('WOD5E_HUD.Store.InsufficientXP', 'Not enough XP.'))
  }
}

function validateTrait(actor, option) {
  const current = Number(getPath(actor, option.path)) || 0
  if (current !== Number(option.current)) {
    throw new Error(
      localize('WOD5E_HUD.Store.Changed', 'The actor changed. Reopen the store and try again.')
    )
  }
}

function sanitizeItemData(data) {
  const clean = structuredClone(data)
  delete clean._id
  delete clean.folder
  delete clean.sort
  delete clean.ownership
  delete clean._stats
  return clean
}

async function createItem(actor, data) {
  const [item] = await actor.createEmbeddedDocuments('Item', [sanitizeItemData(data)], {
    [STORE_UPDATE]: true
  })
  return item
}

async function rollbackItem(actor, item) {
  if (item)
    await actor
      .deleteEmbeddedDocuments('Item', [item.id], { [STORE_UPDATE]: true })
      .catch(() => {})
}

export async function purchase(actor, option, { power = null, requester = null } = {}) {
  validatePurchase(actor, option)

  const cost = Math.max(0, Number(option.cost) || 0)
  const label = power ? `${option.label} — ${power.label}` : option.label
  const user = requester ?? globalThis.game?.user
  const xpEntry = cost > 0 ? createXPEntry(label, cost) : null
  const transaction = {
    id: transactionId(),
    type: option.type,
    key: option.key,
    label,
    cost,
    free: cost === 0,
    payment: option.payment ?? 'xp',
    resourceLevel: option.resourceLevel ?? null,
    level: option.level ?? null,
    delta: ['attribute', 'skill', 'discipline', 'bloodPotency', 'humanity'].includes(
      option.type
    )
      ? Number(option.next) - Number(option.current)
      : ['advantage', 'flaw'].includes(option.type)
        ? Number(option.toPoints) - Number(option.fromPoints)
        : null,
    from: option.current ?? null,
    to: option.next ?? null,
    itemId: null,
    powerItemId: null,
    existingItemId: option.existingItemId ?? null,
    fromPoints: option.fromPoints ?? null,
    toPoints: option.toPoints ?? null,
    xpEntryId: xpEntry?.id ?? null,
    userId: user?.id ?? null,
    userName: user?.name ?? '',
    timestamp: Date.now(),
    refunded: false
  }

  const actorUpdates = {}
  let createdItem = null
  let previousItem = null

  if (['attribute', 'skill', 'discipline', 'bloodPotency'].includes(option.type)) {
    validateTrait(actor, option)

    if (option.type === 'discipline' && power) {
      const data = power.itemData ?? power.data ?? {}
      if (
        data.type !== 'power' ||
        data.system?.discipline !== option.key ||
        Number(data.system?.level) > Number(option.next)
      ) {
        throw new Error(
          localize('WOD5E_HUD.Store.Changed', 'The actor changed. Reopen the store.')
        )
      }
      createdItem = await createItem(actor, data)
      transaction.powerItemId = createdItem.id
    }

    actorUpdates[option.path] = option.next
  }

  if (option.type === 'advantage' || option.type === 'flaw') {
    if (option.existingItemId) {
      const item = actor.items.get(option.existingItemId)
      if (!item) {
        throw new Error(
          localize('WOD5E_HUD.Store.Changed', 'The actor changed. Reopen the store.')
        )
      }
      const currentPoints = Number(item.system?.points) || 0
      if (currentPoints !== Number(option.fromPoints)) {
        throw new Error(
          localize('WOD5E_HUD.Store.Changed', 'The actor changed. Reopen the store.')
        )
      }
      previousItem = { item, points: currentPoints, name: item.name }
      await item.update(
        { 'system.points': option.toPoints, name: option.itemName ?? option.label },
        { [STORE_UPDATE]: true }
      )
      transaction.itemId = item.id
    } else {
      const data = sanitizeItemData(option.itemData)
      data.system = { ...(data.system ?? {}), points: option.toPoints }
      data.name = option.itemName ?? option.label
      createdItem = await createItem(actor, data)
      transaction.itemId = createdItem.id
    }
  }

  if (['ritual', 'ceremony', 'weapon', 'armor', 'gear'].includes(option.type)) {
    createdItem = await createItem(actor, option.itemData)
    transaction.itemId = createdItem.id
  }

  if (xpEntry) {
    actorUpdates['system.experiences'] = [...(actor.system?.experiences ?? []), xpEntry]
  }
  Object.assign(actorUpdates, actorFlags(actor, pushTransaction(actor, transaction)))

  try {
    await actor.update(actorUpdates, { [STORE_UPDATE]: true })
  } catch (error) {
    if (createdItem) await rollbackItem(actor, createdItem)
    if (previousItem) {
      await previousItem.item
        .update(
          { 'system.points': previousItem.points, name: previousItem.name },
          { [STORE_UPDATE]: true }
        )
        .catch(() => {})
    }
    throw error
  }

  return transaction
}

export async function purchasePower(actor, option, { requester = null } = {}) {
  validatePurchase(actor, option)

  const cost = Math.max(0, Number(option.cost) || 0)
  const xpEntry = cost > 0 ? createXPEntry(option.label, cost) : null
  const user = requester ?? globalThis.game?.user
  const transaction = {
    id: transactionId(),
    type: 'power',
    key: option.disciplineKey ?? option.key,
    label: option.label,
    level: option.level ?? null,
    cost,
    free: cost === 0,
    from: null,
    to: null,
    itemId: null,
    powerItemId: null,
    xpEntryId: xpEntry?.id ?? null,
    userId: user?.id ?? null,
    userName: user?.name ?? '',
    timestamp: Date.now(),
    refunded: false
  }

  const item = await createItem(actor, option.itemData)
  transaction.itemId = item.id
  transaction.powerItemId = item.id

  const updates = {
    'system.experiences': xpEntry
      ? [...(actor.system?.experiences ?? []), xpEntry]
      : [...(actor.system?.experiences ?? [])]
  }
  Object.assign(updates, actorFlags(actor, pushTransaction(actor, transaction)))

  try {
    await actor.update(updates, { [STORE_UPDATE]: true })
  } catch (error) {
    await rollbackItem(actor, item)
    throw error
  }

  return transaction
}

export async function purchaseSpecialty(actor, skillKey, name, { requester = null } = {}) {
  const label = String(name ?? '').trim()
  const option = {
    type: 'specialty',
    key: skillKey,
    label,
    cost: COSTS.specialty,
    available: true,
    current: null,
    next: null
  }
  validatePurchase(actor, option)

  const skill = actor.system?.skills?.[skillKey]
  if (!skill) {
    throw new Error(localize('WOD5E_HUD.Store.Changed', 'The actor changed. Reopen the store.'))
  }
  if (Number(skill.value) <= 0) {
    throw new Error(
      localize('WOD5E_HUD.Store.SpecialtyRequiresSkill', 'Requires at least one skill dot.')
    )
  }
  const duplicate = (skill.bonuses ?? []).some(
    (bonus) =>
      String(bonus.source ?? '')
        .trim()
        .toLowerCase() === label.toLowerCase()
  )
  if (duplicate) {
    throw new Error(
      localize('WOD5E_HUD.Store.SpecialtyOwned', 'This specialty already exists.')
    )
  }

  const xpEntry = createXPEntry(label, COSTS.specialty)
  const user = requester ?? globalThis.game?.user
  const id = transactionId()
  const transaction = {
    id,
    type: 'specialty',
    key: skillKey,
    label,
    cost: COSTS.specialty,
    from: null,
    to: null,
    itemId: null,
    powerItemId: null,
    skill: skillKey,
    bonusId: id,
    xpEntryId: xpEntry.id,
    userId: user?.id ?? null,
    userName: user?.name ?? '',
    timestamp: Date.now(),
    refunded: false
  }

  const bonuses = [...(skill.bonuses ?? [])]
  bonuses.push({
    id,
    source: label,
    value: 1,
    paths: [`skills.${skillKey}`],
    displayWhenInactive: true
  })

  const updates = {
    [`system.skills.${skillKey}.bonuses`]: bonuses,
    'system.experiences': [...(actor.system?.experiences ?? []), xpEntry]
  }
  Object.assign(updates, actorFlags(actor, pushTransaction(actor, transaction)))

  await actor.update(updates, { [STORE_UPDATE]: true })
  return transaction
}

function refundExperience(actor, transaction) {
  const experiences = [...(actor.system?.experiences ?? [])]
  if (!transaction.xpEntryId || Number(transaction.cost) <= 0) return experiences

  const index = experiences.findIndex((entry) => entry.id === transaction.xpEntryId)
  if (index >= 0) {
    experiences.splice(index, 1)
  } else {
    experiences.push({
      id: transactionId(),
      name: localize('WOD5E_HUD.Store.RefundEntry', 'Refund'),
      value: Math.abs(Number(transaction.cost) || 0),
      timestamp: Date.now()
    })
  }
  return experiences
}

export async function refund(actor, transaction) {
  const info = refundInfo(actor, transaction)
  if (!info.allowed) {
    throw new Error(
      info.reason || localize('WOD5E_HUD.Store.CannotUndo', 'This purchase cannot be undone.')
    )
  }

  await reconcileExternalChanges(actor)

  const updates = {
    'system.experiences': refundExperience(actor, transaction)
  }

  if (
    ['attribute', 'skill', 'discipline', 'bloodPotency', 'humanity'].includes(transaction.type)
  ) {
    const path = traitUpdatePath(transaction)

    const current = Number(getPath(actor, path)) || 0
    updates[path] = Math.max(0, current - transactionDelta(transaction))

    if (transaction.type === 'discipline' && transaction.powerItemId) {
      await actor
        .deleteEmbeddedDocuments('Item', [transaction.powerItemId], {
          [STORE_UPDATE]: true
        })
        .catch(() => {})
    }
  }

  if (transaction.type === 'specialty') {
    const skill = actor.system?.skills?.[transaction.skill] ?? {}
    const label = String(transaction.label ?? '')
      .trim()
      .toLowerCase()
    const bonuses = (skill.bonuses ?? []).filter((bonus) => {
      if (bonus.id === transaction.bonusId) return false
      return (
        String(bonus.source ?? '')
          .trim()
          .toLowerCase() !== label
      )
    })
    updates[`system.skills.${transaction.skill}.bonuses`] = bonuses
  }

  if (transaction.type === 'advantage' || transaction.type === 'flaw') {
    const item = actor.items.get(transaction.itemId)
    const delta = transactionDelta(transaction)
    const points = Number(item?.system?.points) || 0
    const nextPoints = Math.max(0, points - delta)
    if (item) {
      if (nextPoints <= 0) {
        await actor.deleteEmbeddedDocuments('Item', [item.id], { [STORE_UPDATE]: true })
      } else {
        await item.update({ 'system.points': nextPoints }, { [STORE_UPDATE]: true })
      }
    }
  }

  if (
    ['ritual', 'ceremony', 'formula', 'weapon', 'armor', 'gear', 'power'].includes(
      transaction.type
    )
  ) {
    const itemId = transaction.powerItemId ?? transaction.itemId
    const item = actor.items.get(itemId)
    if (item) {
      await actor.deleteEmbeddedDocuments('Item', [itemId], { [STORE_UPDATE]: true })
    }
  }

  const transactions = getTransactions(actor).map((entry) =>
    entry.id === transaction.id
      ? {
          ...entry,
          refunded: true,
          refundedAt: Date.now(),
          refundedBy: globalThis.game?.user?.name ?? ''
        }
      : entry
  )
  Object.assign(updates, actorFlags(actor, transactions))

  await actor.update(updates, { [STORE_UPDATE]: true })
  await reconcileExternalChanges(actor)

  const external = getTransactions(actor).some(
    (entry) =>
      entry.external &&
      !entry.refunded &&
      entry.type === transaction.type &&
      String(entry.key) === String(transaction.key)
  )
  return { external }
}

export async function revertManualExperience(actor, entryId) {
  const info = manualExperienceRevertInfo(actor)
  if (!info.allowed) {
    throw new Error(
      info.reason || localize('WOD5E_HUD.Store.CannotRevert', 'This change cannot be reverted.')
    )
  }

  const experiences = [...(actor.system?.experiences ?? [])]
  const entry = experiences.find((item) => item.id === entryId)
  if (!entry) {
    throw new Error(localize('WOD5E_HUD.Store.CannotUndo', 'This purchase cannot be undone.'))
  }

  await actor.update(
    { 'system.experiences': experiences.filter((item) => item.id !== entryId) },
    { [STORE_UPDATE]: true }
  )
  return entry
}

export async function revertExternalChange(actor, transaction) {
  const info = revertInfo(actor, transaction)
  if (!info.allowed) {
    throw new Error(
      info.reason || localize('WOD5E_HUD.Store.CannotRevert', 'This change cannot be reverted.')
    )
  }

  const updates = {}
  if (
    ['attribute', 'skill', 'discipline', 'bloodPotency', 'humanity'].includes(transaction.type)
  ) {
    updates[traitUpdatePath(transaction)] = Number(transaction.from) || 0
  }

  if (transaction.type === 'advantage' || transaction.type === 'flaw') {
    const item = actor.items.get(transaction.itemId)
    if (!item) {
      throw new Error(
        localize('WOD5E_HUD.Store.ItemMissing', 'The item is no longer on the actor.')
      )
    }
    const points = Math.max(0, Number(transaction.fromPoints) || 0)
    if (points <= 0) {
      await actor.deleteEmbeddedDocuments('Item', [item.id], { [STORE_UPDATE]: true })
    } else {
      await item.update({ 'system.points': points }, { [STORE_UPDATE]: true })
    }
  }

  updates['flags.wod5e-hud.transactions'] = getTransactions(actor).filter(
    (entry) => entry.id !== transaction.id
  )
  await actor.update(updates, { [STORE_UPDATE]: true })
  await reconcileExternalChanges(actor)
  return true
}

export async function cascadeRefund(actor, transaction) {
  if (!globalThis.game?.user?.isGM) {
    throw new Error(
      localize('WOD5E_HUD.Store.OnlyGMCascade', 'Only the GM can cascade refunds.')
    )
  }
  const info = refundInfo(actor, transaction)
  if (!info.canCascade) {
    throw new Error(
      info.reason || localize('WOD5E_HUD.Store.CannotUndo', 'This purchase cannot be undone.')
    )
  }

  const transactions = dependentTransactions(actor, transaction)
  if (transactions.length === 0) {
    throw new Error(localize('WOD5E_HUD.Store.CannotUndo', 'This purchase cannot be undone.'))
  }

  let total = 0
  for (const entry of [...transactions].reverse()) {
    await refund(actor, entry)
    total += Number(entry.cost) || 0
  }
  return { count: transactions.length, total }
}

export async function clearTransactions(actor, mode = 'refunded') {
  if (!globalThis.game?.user?.isGM) {
    throw new Error(
      localize('WOD5E_HUD.Store.OnlyGM', 'Only the GM can clear the transaction history.')
    )
  }

  const current = getTransactions(actor)
  const transactions = mode === 'all' ? [] : current.filter((entry) => !entry.refunded)
  await actor.update({ 'flags.wod5e-hud.transactions': transactions }, { [STORE_UPDATE]: true })
  return transactions.length
}
