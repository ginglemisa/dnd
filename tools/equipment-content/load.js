// 讀取 content/srd/equipment 的裝備與工具內容檔（七個固定檔名），做 schema 驗證與跨檔檢查，
// 算出商店品項（EQUIPMENT_SHOP_ITEMS）與物品欄目錄 ID，並產生網站資料檔的原始碼。任何錯誤都丟出 ContentError。
"use strict";
const path = require("path");
const { ROOT, loadInventory } = require("../content/site-sources");
const { ContentError } = require("../content/errors");
const { CONTENT_DIR, createSchemaValidators, schemaErrors, readYamlFile, listYaml } = require("../content/yaml");
const { deriveShopItems } = require("./shop-items");
const { deriveWeaponData } = require("./weapons");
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
function checkRelations(data, catalogIds, ammunitionTypes) {
  const { weapons: { weapons }, armor, names, inventory, tools, notes, shop } = data;
  const errors = [];
  const known = new Set(catalogIds);
  const weaponNames = weapons.map(weapon => weapon.name);
  armor.shield.filter(entry => entry.分類 !== "盾牌").forEach(entry => errors.push(`armor.yaml shield：「${entry.名稱}」的分類須是盾牌`));
  armor.armor.filter(entry => entry.分類 === "盾牌").forEach(entry => errors.push(`armor.yaml armor：「${entry.名稱}」的分類是盾牌，請放在 shield`));
  weapons.filter(weapon => weapon.mastery && !Object.hasOwn(notes.weaponRules.mastery, weapon.mastery))
    .forEach(weapon => errors.push(`weapons.yaml：「${weapon.name}」的精通「${weapon.mastery}」不在 notes.yaml 的 weaponRules.mastery`));
  // 簡易、軍用武器是商品（商店與物品欄目錄用重量、價格），要有精通；特殊武器只供手持，重量與價格算物品欄那一件，不寫。
  weapons.forEach(weapon => {
    const special = weapon.category === "special";
    for (const { ammunition } of weapon.properties) {
      if (ammunition && !ammunitionTypes.has(ammunition.ammo)) errors.push(`weapons.yaml：「${weapon.name}」的 ammo「${ammunition.ammo}」不是物品欄的彈藥種類`);
    }
    ["weight", "price", "mastery"].filter(key => !special && weapon[key] === undefined).forEach(key => errors.push(`weapons.yaml：「${weapon.name}」缺少 ${key}`));
    ["weight", "price"].filter(key => special && weapon[key] !== undefined).forEach(key => errors.push(`weapons.yaml：特殊武器「${weapon.name}」不寫 ${key}（不是商品）`));
    if (special && known.has(weapon.name)) errors.push(`weapons.yaml：特殊武器「${weapon.name}」和物品欄目錄的品名相同（特殊武器的名稱不能是物品）`);
    if (special && !Object.values(inventory.wieldedAs).includes(weapon.name)) errors.push(`weapons.yaml：特殊武器「${weapon.name}」沒有物品指到它（inventory.yaml 的 wieldedAs）`);
  });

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

  const checkItem = (where, name) => { if (!known.has(name)) errors.push(`${where}：「${name}」不是物品欄目錄的品名（結構化商店品項）`); };
  Object.entries(inventory.packs).forEach(([pack, contents]) => { checkItem("inventory.yaml packs", pack); contents.forEach(([name]) => checkItem(`inventory.yaml packs.${pack}`, name)); });
  inventory.containers.forEach(name => checkItem("inventory.yaml containers", name));
  Object.entries(inventory.wieldedAs).forEach(([name, weapon]) => {
    checkItem("inventory.yaml wieldedAs", name);
    if (!weaponNames.includes(weapon)) errors.push(`inventory.yaml wieldedAs.${name}：「${weapon}」不是 weapons.yaml 的武器`);
  });
  Object.keys(inventory.itemActions).forEach(name => checkItem("inventory.yaml itemActions", name));
  Object.entries(shop.curated).forEach(([id, groups]) => groups.forEach(([, items]) => items.forEach(name => checkItem(`shop.yaml curated.${id}`, name))));
  Object.keys(shop.allViewHomes).forEach(name => checkItem("shop.yaml allViewHomes", name));
  const groups = new Set();
  for (const [section, { items }] of Object.entries(notes.sections)) {
    for (const entry of items) {
      const where = `notes.yaml sections.${section}「${entry.name}」`;
      if (shop.noteSections[section]?.category === "tool" && !inventory.itemActions[entry.name]?.check) {
        errors.push(`${where} 缺少 inventory.yaml 的工具檢定屬性`);
      }
      if (!entry.variants) continue;
      groups.add(entry.name);
      for (const child of entry.variants) {
        if (child.storage) checkItem(where, child.storage);
        if (Boolean(child.bundle) !== (shop.groupCategories[entry.name] === "ammo")) {
          errors.push(`${where}「${child.name}」只有彈藥須填 bundle 與 storage`);
        }
      }
    }
  }
  Object.keys(shop.groupCategories).filter(name => !groups.has(name)).forEach(name => errors.push(`shop.yaml groupCategories：「${name}」不是裝備群組`));
  Object.keys(shop.itemCategories).forEach(name => checkItem("shop.yaml itemCategories", name));
  // 詳情與搜尋另有群組標題（例如「彈藥」），不能把標題當成物品欄品名。
  const displayNames = new Set([...known, ...groups]);
  for (const name of displayNames) {
    if (!Object.hasOwn(names.english, name)) errors.push(`names.yaml english：缺少「${name}」的英文名`);
  }
  for (const name of Object.keys(names.english)) {
    if (!displayNames.has(name)) errors.push(`names.yaml english：「${name}」不是物品欄品名或裝備群組`);
  }
  if (errors.length) throw new ContentError(`裝備內容檔的跨檔關係有誤：\n- ${errors.join("\n- ")}`);
}

// data 保留 YAML 原始欄位，只有產生網站清單時才轉成舊版顯示格式。
function compileEquipment(data) {
  const shopItems = deriveShopItems(data);
  const weaponData = deriveWeaponData(data.weapons);
  const sources = renderEquipmentSources({ ...data, weaponData, shopItems });
  const inventory = loadInventory(sources.content.globals);
  const catalogIds = inventory.getCatalog().map(item => item.id);
  const ammunitionTypes = new Set(catalogIds.map(inventory.getAmmunitionType).filter(Boolean));
  checkRelations(data, catalogIds, ammunitionTypes);
  return { data, shopItems, catalogIds, sources };
}

function loadEquipment() {
  return compileEquipment(readFiles());
}

module.exports = { loadEquipment, compileEquipment };
