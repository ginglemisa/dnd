"use strict";

// 編輯與匯入共用的作品 ID 產生器。
const createUserContentIds = ({
  globalScope,
  session,
  kinds: { SPELL_ID_PATTERN },
  getCharacterClasses
}) => {
  // 作品 ID：前綴加 8 碼小寫英數（taken 是要避開的 ID）。
  function createWorkId(prefix, taken = new Set()) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let token = "";
      if (globalScope.crypto?.getRandomValues) {
        const bytes = new Uint8Array(8);
        globalScope.crypto.getRandomValues(bytes);
        token = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
      } else {
        token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gu, "").slice(-8).padStart(8, "0");
      }
      const id = `${prefix}${token}`;
      if (!taken.has(id)) return id;
    }
    throw new Error("無法產生作品 ID");
  }

  function createClassId() {
    return createWorkId("user-cl-", new Set([...session.state.classes.map(record => record.id), ...getCharacterClasses().builtinClassEntries().map(([id]) => id)]));
  }

  // taken：另外要避開的 ID（從 JSON 檔加入時，合併中的內容庫）。
  function createFeatId(taken = new Set(session.state.feats.map(feat => feat.id))) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let token = "";
      if (globalScope.crypto?.getRandomValues) {
        const bytes = new Uint8Array(8);
        globalScope.crypto.getRandomValues(bytes);
        token = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
      } else {
        token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gu, "").slice(-8).padStart(8, "0");
      }
      const id = `user-feat-${token}`;
      if (!taken.has(id) && !globalScope.getFeatRules?.(id)) return id;
    }
    throw new Error("無法產生自創專長 ID");
  }

  // 自創法術的編號：沿用已上線的 custom-spell- 前綴（跑團偏好時代的編號照留）；taken 同 createFeatId。
  function createSpellId(taken = new Set((session.state.spells || []).map(spell => spell.spellId))) {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const token = globalScope.crypto?.randomUUID?.()
        || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const id = `custom-spell-${token}`;
      if (SPELL_ID_PATTERN.test(id) && !taken.has(id) && !globalScope.SpellCatalog?.getReferenceSpell?.(id)) return id;
    }
    throw new Error("無法產生自創法術 ID");
  }

  // ID：user-sc- 加 8 碼小寫英數（同 createFeatId）；taken 是已用掉的 ID。
  function createSubclassId(taken = new Set((session.state.subclasses || []).map(subclass => subclass.id))) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let token = "";
      if (globalScope.crypto?.getRandomValues) {
        const bytes = new Uint8Array(8);
        globalScope.crypto.getRandomValues(bytes);
        token = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
      } else {
        token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gu, "").slice(-8).padStart(8, "0");
      }
      const id = `user-sc-${token}`;
      if (!taken.has(id)) return id;
    }
    throw new Error("無法產生自創子職 ID");
  }

  // ID：user-race- 加 8 碼小寫英數（同 createFeatId）；taken 是已用掉的 ID。
  function createRaceId(taken = new Set((session.state.races || []).map(race => race.id))) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let token = "";
      if (globalScope.crypto?.getRandomValues) {
        const bytes = new Uint8Array(8);
        globalScope.crypto.getRandomValues(bytes);
        token = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
      } else {
        token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gu, "").slice(-8).padStart(8, "0");
      }
      const id = `user-race-${token}`;
      if (!taken.has(id)) return id;
    }
    throw new Error("無法產生自創種族 ID");
  }

  // ID：user-bg- 加 8 碼小寫英數（同 createRaceId）。
  function createBackgroundId(taken = new Set((session.state.backgrounds || []).map(background => background.id))) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let token = "";
      if (globalScope.crypto?.getRandomValues) {
        const bytes = new Uint8Array(8);
        globalScope.crypto.getRandomValues(bytes);
        token = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
      } else {
        token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gu, "").slice(-8).padStart(8, "0");
      }
      const id = `user-bg-${token}`;
      if (!taken.has(id)) return id;
    }
    throw new Error("無法產生自創背景 ID");
  }

  function createClassOptionId(taken = new Set((session.state.classOptions || []).map(option => option.id))) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let token = "";
      if (globalScope.crypto?.getRandomValues) {
        const bytes = new Uint8Array(8);
        globalScope.crypto.getRandomValues(bytes);
        token = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
      } else {
        token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gu, "").slice(-8).padStart(8, "0");
      }
      const id = `user-co-${token}`;
      if (!taken.has(id)) return id;
    }
    throw new Error("無法產生自創職業選項 ID");
  }

  function createCreatureId(taken = new Set((session.state.creatures || []).map(creature => creature.id))) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let token = "";
      if (globalScope.crypto?.getRandomValues) {
        const bytes = new Uint8Array(8);
        globalScope.crypto.getRandomValues(bytes);
        token = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
      } else {
        token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gu, "").slice(-8).padStart(8, "0");
      }
      const id = `user-creature-${token}`;
      if (!taken.has(id) && !globalScope.BestiaryCatalog?.has?.(id)) return id;
    }
    throw new Error("無法產生自創生物 ID");
  }

  function createItemId(taken = new Set((session.state.items || []).map(item => item.id))) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let token = "";
      if (globalScope.crypto?.getRandomValues) {
        const bytes = new Uint8Array(8);
        globalScope.crypto.getRandomValues(bytes);
        token = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
      } else {
        token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gu, "").slice(-8).padStart(8, "0");
      }
      const id = `user-item-${token}`;
      if (!taken.has(id)) return id;
    }
    throw new Error("無法產生自創物品 ID");
  }

  return Object.freeze({
    createWorkId, createClassId, createFeatId, createSpellId, createSubclassId, createRaceId, createBackgroundId,
    createClassOptionId, createCreatureId, createItemId
  });
};
