// 讀取 content/srd/equipment 的裝備與工具內容檔（七個固定檔名），做 schema 驗證與跨檔檢查，
// 算出商店品項（EQUIPMENT_SHOP_ITEMS）與物品欄目錄 ID，並產生網站資料檔的原始碼。任何錯誤都丟出 ContentError。
"use strict";
const path = require("path");
const { ROOT, loadInventoryCatalog } = require("../content/site-sources");
const { ContentError } = require("../content/errors");
const { CONTENT_DIR, createSchemaValidators, schemaErrors, readYamlFile, listYaml } = require("../content/yaml");
const { deriveShopItems } = require("./shop-items");
const { renderEquipmentSources } = require("./site-data");

const DIR = path.join(CONTENT_DIR, "srd", "equipment");
const WHERE = path.relative(ROOT, DIR).replace(/\\/g, "/");
// 檔名（不含 .yaml）→ schema 裡的定義。
const FILES = Object.freeze({ weapons: "weaponsFile", armor: "armorFile", names: "namesFile", inventory: "inventoryFile", tools: "toolsFile", notes: "notesFile", shop: "shopFile" });

function readFiles() {
  const validators = createSchemaValidators(Object.values(FILES).map(definition => `equipment#/definitions/${definition}`));
  const errors = [];
  const found = listYaml(DIR).map(file => path.basename(file).replace(/\.ya?ml$/, ""));
  found.filter(name => !FILES[name]).forEach(name => errors.push(`${WHERE}/${name}.yaml：不認得的檔名（可用：${Object.keys(FILES).join("、")}）`));
  Object.keys(FILES).filter(name => !found.includes(name)).forEach(name => errors.push(`${WHERE}/${name}.yaml 不存在`));
  if (errors.length) throw new ContentError(`裝備內容檔有誤：\n- ${errors.join("\n- ")}`);
  const data = {};
  for (const [name, definition] of Object.entries(FILES)) {
    const where = `${WHERE}/${name}.yaml`;
    const value = readYamlFile(path.join(DIR, `${name}.yaml`));
    const validate = validators[`equipment#/definitions/${definition}`];
    if (!validate(value)) errors.push(...schemaErrors(validate, where));
    data[name] = value;
  }
  if (errors.length) throw new ContentError(`裝備內容檔有誤：\n- ${errors.join("\n- ")}`);
  return data;
}

const duplicates = values => [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];

// 跨檔檢查：都是網站原本就依賴的關係（品名對得上物品欄目錄、分類 id 存在等），不新增規則。
function checkRelations(data, catalogIds) {
  const { weapons, armor, names, inventory, tools, notes, shop } = data;
  const errors = [];
  const weaponNames = Object.values(weapons).flat().map(weapon => weapon.名稱);
  const armorNames = [...armor.armor, ...armor.shield].map(entry => entry.名稱);
  duplicates([...weaponNames, ...armorNames]).forEach(name => errors.push(`weapons.yaml／armor.yaml：品名「${name}」重複`));
  armor.shield.filter(entry => entry.分類 !== "盾牌").forEach(entry => errors.push(`armor.yaml shield：「${entry.名稱}」的分類須是盾牌`));
  armor.armor.filter(entry => entry.分類 === "盾牌").forEach(entry => errors.push(`armor.yaml armor：「${entry.名稱}」的分類是盾牌，請放在 shield`));
  Object.values(weapons).flat().filter(weapon => !Object.hasOwn(notes.weaponRules.mastery, weapon.精通))
    .forEach(weapon => errors.push(`weapons.yaml：「${weapon.名稱}」的精通「${weapon.精通}」不在 notes.yaml 的 weaponRules.mastery`));

  const groupIds = tools.groups.map(group => group.id);
  duplicates(groupIds).forEach(id => errors.push(`tools.yaml：工具組 id「${id}」重複`));
  duplicates(tools.groups.flatMap(group => group.options)).forEach(name => errors.push(`tools.yaml：工具「${name}」重複`));

  const categoryIds = new Set(shop.categories.map(([id]) => id));
  if (shop.categories[0]?.[0] !== "all") errors.push("shop.yaml categories：第一個須是 all（全部）");
  const checkCategory = (where, id) => { if (!categoryIds.has(id) || id === "all") errors.push(`shop.yaml ${where}：分類「${id}」不在 categories`); };
  Object.keys(shop.curated).forEach(id => checkCategory("curated", id));
  Object.entries(shop.allViewHomes).forEach(([name, id]) => checkCategory(`allViewHomes.${name}`, id));
  Object.entries(shop.noteSections).forEach(([title, info]) => checkCategory(`noteSections.${title}`, info.category));
  Object.entries(shop.groupCategories).forEach(([group, id]) => checkCategory(`groupCategories.${group}`, id));
  Object.entries(shop.itemCategories).forEach(([name, id]) => checkCategory(`itemCategories.${name}`, id));
  Object.keys(notes.sections).filter(title => !shop.noteSections[title]).forEach(title => errors.push(`notes.yaml sections：「${title}」不在 shop.yaml 的 noteSections`));

  const known = new Set(catalogIds);
  const checkItem = (where, name) => { if (!known.has(name)) errors.push(`${where}：「${name}」不是物品欄目錄的品名（裝備說明整理出的商店品項）`); };
  Object.entries(inventory.packs).forEach(([pack, contents]) => { checkItem("inventory.yaml packs", pack); contents.forEach(([name]) => checkItem(`inventory.yaml packs.${pack}`, name)); });
  inventory.containers.forEach(name => checkItem("inventory.yaml containers", name));
  Object.entries(inventory.wieldedAs).forEach(([name, weapon]) => {
    checkItem("inventory.yaml wieldedAs", name);
    if (!weaponNames.includes(weapon)) errors.push(`inventory.yaml wieldedAs.${name}：「${weapon}」不是 weapons.yaml 的武器`);
  });
  Object.keys(inventory.itemActions).forEach(name => checkItem("inventory.yaml itemActions", name));
  Object.entries(shop.curated).forEach(([id, groups]) => groups.forEach(([, items]) => items.forEach(name => checkItem(`shop.yaml curated.${id}`, name))));
  Object.keys(shop.allViewHomes).forEach(name => checkItem("shop.yaml allViewHomes", name));
  Object.keys(names.english).length || errors.push("names.yaml english：不可為空");
  if (errors.length) throw new ContentError(`裝備內容檔的跨檔關係有誤：\n- ${errors.join("\n- ")}`);
}

// 回傳 { data, shopItems, catalogIds, sources }：data 是七個檔案的內容（鍵為檔名），sources 是三個產物的原始碼。
function loadEquipment() {
  const data = readFiles();
  const shopItems = deriveShopItems(data);
  const sources = renderEquipmentSources(data);
  const catalogIds = loadInventoryCatalog({ ...sources.content.globals, EQUIPMENT_SHOP_ITEMS: shopItems }).map(item => item.id);
  checkRelations(data, catalogIds);
  return { data, shopItems, catalogIds, sources };
}

module.exports = { loadEquipment };
