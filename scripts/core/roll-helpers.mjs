export function rollAttribute(actor, key) {
  if (!actor || !key) return
  // Same dataset as the sheet's attribute label.
  return globalThis.WOD5E?.api?.RollFromDataset?.({
    dataset: {
      valuePaths: `attributes.${key}.value`,
      selectDialog: true,
      attribute: key
    },
    actor
  })
}

export function rollSkill(actor, key) {
  if (!actor || !key) return
  // Same dataset as the sheet's skill label.
  return globalThis.WOD5E?.api?.RollFromDataset?.({
    dataset: {
      valuePaths: `skills.${key}.value`,
      selectDialog: true,
      skill: key,
      useFlavorPath: true,
      flavorPath: `skills.${key}.description`,
      macroid: actor.system?.skills?.[key]?.macroid ?? ''
    },
    actor
  })
}

/** Roll an item through the system's own roller when available. */
export async function rollItem(actor, item) {
  if (!actor || !item) return
  const roller = await import('/systems/wod5e/system/actor/scripts/item-roll.js')
  return roller._rollItem(actor, item)
}

export function openItemChat(item) {
  if (!item) return
  foundry.documents.ChatMessage.implementation.create({
    flags: {
      wod5e: {
        name: item.name,
        img: item.img,
        description: item.system?.description || ''
      }
    }
  })
}

export async function useItem(actor, item) {
  if (!actor || !item) return

  const rollableTypes = ['power', 'gift', 'perk', 'edgepool', 'weapon', 'gear', 'customRoll']
  const hasDicepool = Object.keys(item.system?.dicepool ?? {}).length > 0
  if (rollableTypes.includes(item.type) || hasDicepool) {
    return rollItem(actor, item)
  }

  openItemChat(item)
}
