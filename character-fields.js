// @ts-check
// 原欄位可能在切換職業後變成鏡像。每次依目前的 DOM 判斷，不快取控制項或另存一份角色。
/**
 * @typedef {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement} CharacterControl
 * @typedef {Record<string, string | boolean>} CharacterFieldValues
 * @param {{
 *   isStructured: (field: CharacterControl) => boolean,
 *   restoreSelect: (field: HTMLSelectElement, value: string) => void
 * }} hooks
 */
function createCharacterFields({ isStructured, restoreSelect }) {
  const moneyLogs = new Set(["money-log-data", "money-history-data"]);

  /** @param {Element | null} el
   *  @returns {el is CharacterControl} */
  function eligible(el) {
    return (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)
      && el.hasAttribute("data-character-field") && el.type !== "file" && el.dataset.stateTransient !== "true";
  }

  /** @param {ParentNode} [root] */
  function controls(root = document) {
    return Array.from(root.querySelectorAll("[data-character-field]")).filter(eligible);
  }

  /** @param {{ includeMoneyLogs?: boolean }} [options] */
  function collect({ includeMoneyLogs = true } = {}) {
    /** @type {CharacterFieldValues} */
    const fields = {};
    for (const el of controls()) {
      if (!el.id || isStructured(el) || (!includeMoneyLogs && moneyLogs.has(el.id))) continue;
      fields[el.id] = el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : el.value;
    }
    return fields;
  }

  /**
   * @param {string} id
   * @param {string | boolean} value
   */
  function restore(id, value) {
    // 前一個 change 可能重建下一個下拉選單。
    const el = document.getElementById(id);
    if (!eligible(el)) return;
    if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = !!value;
    else if (el instanceof HTMLSelectElement) restoreSelect(el, String(value));
    else el.value = String(value ?? "");
    el.dispatchEvent(new Event("change"));
  }

  /** @param {ParentNode} root */
  function defaults(root) {
    /** @type {CharacterFieldValues} */
    const fields = {};
    for (const el of controls(root)) {
      if (!el.id) continue;
      if (el instanceof HTMLInputElement && el.type === "checkbox") fields[el.id] = el.defaultChecked;
      else if (el instanceof HTMLSelectElement) fields[el.id] = [...el.options].find(option => option.defaultSelected)?.value ?? el.options[0]?.value ?? "";
      else fields[el.id] = el.defaultValue;
    }
    return fields;
  }

  return Object.freeze({ controls, collect, restore, defaults });
}
