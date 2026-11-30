import { localize } from '../core/utils.mjs'

export const STORE_TYPE_KEYS = {
  attribute: 'WOD5E_HUD.Store.Type.Attribute',
  skill: 'WOD5E_HUD.Store.Type.Skill',
  specialty: 'WOD5E_HUD.Store.Type.Specialty',
  discipline: 'WOD5E_HUD.Store.Type.Discipline',
  power: 'WOD5E_HUD.Store.Type.Power',
  advantage: 'WOD5E_HUD.Store.Type.Advantage',
  flaw: 'WOD5E_HUD.Store.Type.Flaw',
  ritual: 'WOD5E_HUD.Store.Type.Ritual',
  formula: 'WOD5E_HUD.Store.Type.Formula',
  ceremony: 'WOD5E_HUD.Store.Type.Ceremony',
  boon: 'WOD5E_HUD.Store.Type.Boon',
  weapon: 'WOD5E_HUD.Store.Type.Weapon',
  armor: 'WOD5E_HUD.Store.Type.Armor',
  gear: 'WOD5E_HUD.Store.Type.Gear',
  bloodPotency: 'WOD5E_HUD.Store.Type.BloodPotency',
  humanity: 'WOD5E_HUD.Store.Type.Humanity',
  manual: 'WOD5E_HUD.Store.Type.Manual',
  test: 'WOD5E_HUD.Debug.RequestType'
}

export function storeTypeLabel(type) {
  if (type === 'weapon') return localize('WOD5E_HUD.Store.Nav.Weapons', 'Weapons')
  if (type === 'armor') return localize('WOD5E_HUD.Store.Nav.Armor', 'Armor')
  if (type === 'gear') return localize('WOD5E_HUD.Store.Nav.Gear', 'Gear')
  if (type === 'drive') return localize('WOD5E_HUD.Store.Type.Vehicle', 'Vehicle')
  if (type === 'feature') return localize('WOD5E_HUD.Store.Type.Feature', 'Feature')
  return localize(STORE_TYPE_KEYS[type] ?? type, type)
}
