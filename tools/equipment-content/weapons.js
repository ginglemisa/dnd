// 建置用：weapons.yaml 的結構化武器 → 網站的兩種形狀。
// - 舊形狀的四個清單（weapons_simple_melee 等）與特殊武器清單 weapons_special：中文欄位與顯示文字（名稱、傷害、精通、重量、價格、
//   屬性1～屬性4），商店、搜尋、PDF、裝備摘要照舊讀。屬性文字由 properties 依序組回，沒有屬性時屬性1 是「--」；
//   軍用近戰照原本的資料沒有屬性4 這個鍵。
// - EQUIPMENT_WEAPON_DEFINITIONS：每把武器的分類、近戰／遠程、傷害、屬性 id 與數值、精通，規則判斷讀這份（index.html 的 getWeaponDefinition()）。
// - EQUIPMENT_WEAPON_PROPERTIES：屬性 id 與顯示名稱（依固定順序），自訂專長「有屬性的」勾選讀這份。
"use strict";
const { formatPrice, formatWeight } = require("./display");

const DAMAGE_TYPE_LABELS = Object.freeze({ bludgeoning: "鈍擊", piercing: "穿刺", slashing: "揮砍" });
const PROPERTY_LABELS = Object.freeze({
  finesse: "靈巧", light: "輕型", heavy: "重型", twoHanded: "雙手", reach: "觸及",
  thrown: "投擲", versatile: "兩用", ammunition: "彈藥", loading: "裝填"
});
const LISTS = Object.freeze([
  ["simpleMelee", "simple", "melee"], ["simpleRanged", "simple", "ranged"],
  ["martialMelee", "martial", "melee"], ["martialRanged", "martial", "ranged"]
]);

// 一個屬性 → { id, ...數值 }。
function normalizeProperty(property) {
  if (typeof property === "string") return { id: property };
  const [id, value] = Object.entries(property)[0];
  if (id === "thrown") return { id, range: value };
  if (id === "versatile") return { id, dice: value };
  if (id === "ammunition") return { id, range: value.range, ammo: value.ammo };
  return { id, unlessMounted: true };
}

function propertyText(property) {
  const label = PROPERTY_LABELS[property.id];
  if (property.id === "thrown") return `${label} (射程 ${property.range[0]}/${property.range[1]})`;
  if (property.id === "versatile") return `${label} (${property.dice})`;
  if (property.id === "ammunition") return `${label} (射程 ${property.range[0]}/${property.range[1]}；${property.ammo})`;
  if (property.unlessMounted) return `${label}（除非騎乘）`;
  return label;
}

// 舊形狀（鍵的順序照原本的資料）。withFourth：有沒有屬性4 這個鍵。
function legacyWeapon(weapon, withFourth = true) {
  const texts = weapon.properties.map(normalizeProperty).map(propertyText);
  const slots = [texts[0] ?? "--", texts[1] ?? null, texts[2] ?? null, texts[3] ?? null];
  const entry = {
    名稱: weapon.name,
    傷害: `${weapon.damage.dice} ${DAMAGE_TYPE_LABELS[weapon.damage.type]}`,
    精通: weapon.mastery ?? null,
    重量: weapon.weight === undefined ? null : formatWeight(weapon.weight),
    價格: weapon.price ? formatPrice(weapon.price, true) : null,
    屬性1: slots[0],
    屬性2: slots[1],
    屬性3: slots[2]
  };
  if (withFourth) entry.屬性4 = slots[3];
  return entry;
}

function definitionOf(weapon) {
  const properties = weapon.properties.map(normalizeProperty);
  const find = id => properties.find(property => property.id === id);
  const definition = {
    name: weapon.name,
    category: weapon.category,
    kind: weapon.kind,
    damage: { dice: weapon.damage.dice, type: weapon.damage.type },
    properties: properties.map(property => property.id),
    mastery: weapon.mastery || ""
  };
  if (find("thrown")) definition.thrownRange = find("thrown").range;
  if (find("ammunition")) definition.ammunition = { range: find("ammunition").range, ammo: find("ammunition").ammo };
  if (find("versatile")) definition.versatileDice = find("versatile").dice;
  if (find("twoHanded")?.unlessMounted) definition.twoHandedUnlessMounted = true;
  return definition;
}

// 回傳 { lists: { simpleMelee, simpleRanged, martialMelee, martialRanged }, special, definitions, properties }。
function deriveWeaponData(file) {
  const lists = Object.fromEntries(LISTS.map(([key, category, kind]) => [key, file.weapons
    .filter(weapon => weapon.category === category && weapon.kind === kind)
    .map(weapon => legacyWeapon(weapon, key !== "martialMelee"))]));
  return {
    lists,
    special: file.weapons.filter(weapon => weapon.category === "special").map(weapon => legacyWeapon(weapon)),
    definitions: file.weapons.map(definitionOf),
    properties: Object.entries(PROPERTY_LABELS).map(([id, label]) => ({ id, label }))
  };
}

module.exports = { deriveWeaponData, DAMAGE_TYPE_LABELS, PROPERTY_LABELS };
