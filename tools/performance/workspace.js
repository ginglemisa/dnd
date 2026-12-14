"use strict";

async function clickToNavigate(page, characterName) {
  await page.evaluate(name => {
    // 選角頁按最後存檔時間排序，不能用第一列、第二列識別角色。
    const entry = name ? [...document.querySelectorAll("#workspace-home .workspace-character")]
      .find(button => button.querySelector(".workspace-character__name").textContent === name)
      : document.getElementById("switch-character-btn");
    if (!entry?.offsetWidth || entry.disabled || entry.closest("[inert]")) throw new Error("無法點選 " + (name || "切換角色"));
    // 首頁記住測試偏好後會清除參數，導頁前補回供 WorkspaceCharacters.navigate 沿用。
    const next = new URL(location.href);
    next.searchParams.set("analytics", "owner");
    history.replaceState(history.state, "", next);
    entry.click();
  }, characterName);
}

async function openCharacter(page, role) {
  await clickToNavigate(page, role.state.characterName);
  await page.waitForFunction(({ id, state }) => {
    const field = document.getElementById("class");
    return window.WorkspaceCharacters?.getActive()?.id === id
      && WorkspaceCharacters.getRoute() === id
      && field?.dataset.autosaveBound === "true" && field.offsetWidth > 0 && !field.disabled
      && field.value === state.class && document.getElementById("level").value === state.level
      && TabletopMode.getCharacterName() === state.characterName;
  }, role);
}

async function changeSelection(page, id, value) {
  await page.evaluate(({ id, value }) => {
    const field = document.getElementById(id);
    if (!field.offsetWidth || field.disabled || field.value === value
      || ![...field.options].some(option => option.value === value && !option.disabled)) {
      throw new Error("無法變更 " + id + " 至 " + value);
    }
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }, { id, value });
}

async function runWorkspace({ page, url, measure }) {
  await measure("startup", async () => {
    await page.goto(url, { waitUntil: "commit" });
    await page.waitForFunction(() => {
      const add = document.querySelector("#workspace-home .workspace-home__actions .workspace-home__primary");
      return add?.offsetWidth > 0 && !add.disabled && !document.getElementById("legal-modal").offsetWidth;
    });
  });

  const [first, second] = await page.evaluate(async () => {
    const create = (characterName, classId) => WorkspaceCharacters.create({
      __saveVersion: CHARACTER_STATE_VERSION,
      __spellManagement: { version: 2, manual: false, entries: [] },
      characterName, class: classId, level: "3", lifedicen: "3"
    });
    const roles = [await create("基準甲", "cleric"), await create("基準乙", "fighter")];
    Twd20Data.publish("characters");
    return roles;
  });
  await page.waitForFunction(() => document.querySelectorAll("#workspace-home .workspace-character").length === 2);
  await measure("openCharacter", () => openCharacter(page, first));

  // 展開工具選單會背景載入 PDF 引擎，等預載完成再從「切換角色」按鈕開始計時。
  await page.evaluate(async () => {
    document.getElementById("utility-menu-toggle").click();
    await ensurePdfExportReady();
  });
  await measure("switchCharacter", async () => {
    await clickToNavigate(page);
    await page.waitForFunction(() => document.querySelectorAll("#workspace-home .workspace-character").length === 2);
    await openCharacter(page, second);
  });

  // 核對連動欄位，避免只量到 select.value 改變，漏掉實際更新。
  await measure("changeClass", async () => {
    await changeSelection(page, "class", "wizard");
    await page.waitForFunction(() => document.getElementById("class").value === "wizard"
      && document.getElementById("subclass").dataset.subclassOwner === "wizard");
  });
  await measure("changeLevel", async () => {
    await changeSelection(page, "level", "5");
    await page.waitForFunction(() => document.getElementById("level").value === "5"
      && document.getElementById("lifedicen").value === "5");
  });
}

module.exports = { runWorkspace };
