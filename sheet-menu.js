const SPELL_QR_IMAGE_SRC = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPAAAADwAQMAAAAEm3vRAAAABlBMVEX///8AAABVwtN+AAAACXBIWXMAAA7EAAAOxAGVKw4bAAABD0lEQVRYhe2YMQ6DMAxFXTFk5EgcjR6NIzEyINLYDk6ahpSiiun/BeHH9GXHPxBB96v3UXN4GZayAlzHq7o3zp2nIRSfqQLcwKG26Qu5ragAf8FdeC4PMRX4X5j2+QY+g9N8k2uOP7Bh2xx8Kkor1lcN8Hmcy0/UErBJLQzTzI/JbXFTs7vAh1gVVwibOu6dmLUicIHlDGQv/UriJUuPRwK+iEUcEVmCg9XSuwR8iHsZa3bSTOVYs2QLGvgDJ3GEtixtNxXgCziPNXovoS4ff+AqzvJ0bNBOvwduYutA2yXyHQGfwjEMcpZ2FVOBr2GyWLMvaOADLEqd+h5rgKs4DrTXVvTy56C87AH/hqG79QLS1jgHWvai8gAAAABJRU5ErkJggg==";

function setupSpellQrModal() {
  const openBtn = document.getElementById("open-qr-btn");
  const returnTarget = document.getElementById("utility-menu-toggle");
  const modal = document.getElementById("spell-qr-modal");
  if (!openBtn || !modal) return;

  const card = modal.querySelector(".spell-qr-modal-card");
  const qrImage = modal.querySelector(".spell-qr-modal-image");
  if (qrImage) qrImage.src = SPELL_QR_IMAGE_SRC;

  const setOpen = (open) => {
    if (!open && modal.contains(document.activeElement)) returnTarget?.focus();
    modal.inert = !open;
    modal.classList.toggle("open", open);
    modal.setAttribute("aria-hidden", String(!open));
    if (open) card?.focus();
  };

  openBtn.addEventListener("click", () => setOpen(true));
  modal.addEventListener("click", (event) => {
    if (event.target === modal) setOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && modal.classList.contains("open")) {
      event.preventDefault();
      setOpen(false);
    }
  });
}

function setupSheetDownloadDialog() {
  const openBtn = document.getElementById("open-sheet-download-btn");
  const template = document.getElementById("sheet-download-template");
  if (!openBtn || !template) return;

  openBtn.addEventListener("click", () => {
    // Drop the other appearances' images before they join the page, so only one loads.
    const content = template.content.cloneNode(true);
    const uiTheme = document.documentElement.dataset.uiTheme === "warm" ? "warm" : "classic";
    const colorMode = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    content.querySelectorAll("[data-ui-theme-image]").forEach((image) => {
      if (image.dataset.uiThemeImage !== uiTheme || image.dataset.themeImage !== colorMode) image.remove();
    });
    const hint = content.querySelector(".sheet-download__hint");
    window.AppDialog?.showContent({
      title: "角色紙下載",
      variant: "sheet-download",
      content,
      confirmLabel: "關閉",
      trigger: document.getElementById("utility-menu-toggle")
    });
    // The hint sits under the title, above the header's divider; without a header it stays above the image.
    const surface = hint?.closest(".app-dialog__surface");
    const title = surface?.querySelector(".app-dialog__header h2");
    if (title) {
      const heading = document.createElement("div");
      heading.className = "sheet-download__heading";
      title.replaceWith(heading);
      heading.append(title, hint);
      surface.setAttribute("aria-describedby", hint.id);
    }
  });
}

// 「設定」「匯出與分享」的內容平時收在 #menu-pages。開啟時整塊移進視窗、關閉後移回，控制項的狀態和事件都留著。
function openMenuPage(id, { title, note, onOpen, onClose } = {}) {
  const page = document.getElementById(id);
  const mount = document.getElementById("menu-pages");
  if (!page || page.parentElement !== mount || !window.AppDialog) return null;
  const headerNote = document.createElement("p");
  headerNote.className = "dialog-header-note";
  headerNote.textContent = note;
  let controls = null;
  void window.AppDialog.showContent({
    title,
    headerNote,
    variant: id,
    trigger: document.getElementById("utility-menu-toggle"),
    allowNested: true,
    showActions: false,
    renderContent(body, dialog) {
      controls = dialog;
      body.appendChild(page);
    },
    onClose() {
      mount.appendChild(page);
      page.classList.remove("is-ready");
      onClose?.();
    }
  });
  const closeButton = page.closest(".app-dialog")?.querySelector(".app-dialog__close");
  closeButton?.setAttribute("aria-label", `關閉${title}`);
  closeButton?.focus({ preventScroll: true });
  // 開啟後才套用圈選動畫，免得每次打開都重畫一遍。
  requestAnimationFrame(() => requestAnimationFrame(() => page.classList.add("is-ready")));
  onOpen?.();
  return controls;
}

function setupMenuPages() {
  document.getElementById("menu-settings-btn")?.addEventListener("click", () => {
    const root = document.documentElement;
    openMenuPage("menu-settings", {
      title: "設定",
      note: "照你的口味調整",
      onOpen: () => { root.dataset.menuPreview = ""; },
      onClose: () => { delete root.dataset.menuPreview; }
    });
  });
  // 點到目前沒圈的那個字才切換，點已經圈起來的字不變。
  document.getElementById("menu-settings")?.addEventListener("click", (event) => {
    const choice = event.target.closest("[data-switch-value]");
    const input = choice?.closest("label")?.control;
    if (input && input.checked === (choice.dataset.switchValue === "on")) event.preventDefault();
  });

  let exportPage = null;
  document.getElementById("menu-export-btn")?.addEventListener("click", () => {
    exportPage = openMenuPage("menu-export", { title: "匯出與分享", note: "打包帶走", onClose: () => { exportPage = null; } });
    // 打開這一頁才在背景預熱 PDF 引擎，一般創角與跑團不下載任何 PDF 資源。
    ensurePdfExportReady().catch((error) => {
      console.warn("PDF 匯出引擎背景載入失敗：", error);
    });
  });
  // 先關上這一頁，再由各自的模組開啟下一個視窗。
  document.getElementById("menu-export")?.addEventListener("click", (event) => {
    if (event.target.closest("button")) exportPage?.close(null);
  }, true);
}

function setupUtilityMenu() {
  const toggle = document.getElementById("utility-menu-toggle");
  const menu = document.getElementById("utility-menu");
  const die = menu?.querySelector(".d20-die");
  if (!toggle || !menu || !die) return;

  let isOpen = false;
  let lockedBackground = [];
  const themeKey = "dnd.theme.v1";
  const uiThemeKey = "dnd.uiTheme.v1";
  const colorModeToggle = document.getElementById("color-mode-toggle");
  const uiThemeInputs = Array.from(document.querySelectorAll('input[name="ui-theme"]'));

  const updateThemeControls = () => {
    const { theme, uiTheme } = document.documentElement.dataset;
    colorModeToggle?.setAttribute("aria-checked", String(theme === "dark"));
    uiThemeInputs.forEach((input) => { input.checked = input.value === (uiTheme === "warm" ? "warm" : "classic"); });
  };

  const applyTheme = (theme, { persist = true } = {}) => {
    const nextTheme = theme === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = nextTheme;
    updateThemeControls();
    if (persist) {
      try {
        window.dndStorage.setItem(themeKey, nextTheme);
      } catch (error) {
        // The visual change still applies when storage is unavailable.
      }
    }
  };

  applyTheme(document.documentElement.dataset.theme, { persist: false });
  colorModeToggle?.addEventListener("click", () => {
    applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  });
  uiThemeInputs.forEach((input) => input.addEventListener("change", () => {
    document.documentElement.dataset.uiTheme = input.value;
    window.dndStorage.setItem(uiThemeKey, input.value);
    updateThemeControls();
  }));

  // 關閉鈕蓋在選單按鈕上，骰子也從那裡滾進來。offset 不受滾動動畫影響。
  const placeDie = () => {
    if (!isOpen) return;
    const rect = toggle.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    menu.style.setProperty("--menu-toggle-x", `${x}px`);
    menu.style.setProperty("--menu-toggle-y", `${y}px`);
    menu.style.setProperty("--roll-x", `${x - die.offsetLeft - die.offsetWidth / 2}px`);
    menu.style.setProperty("--roll-y", `${y - die.offsetTop - die.offsetHeight / 2}px`);
  };
  window.addEventListener("resize", placeDie);

  // 選單蓋住整頁，背景一律鎖住。原本就鎖著的（導覽）不動，關閉時只解開自己鎖的。
  const lockBackground = () => {
    const usable = new Set(["utility-menu", "app-toast", "tour-overlay", "dice-roller-fab"]);
    lockedBackground = Array.from(document.body.children)
      .filter((element) => element instanceof HTMLElement && !usable.has(element.id) && !element.inert);
    lockedBackground.forEach((element) => { element.inert = true; });
  };
  const unlockBackground = () => {
    lockedBackground.forEach((element) => { element.inert = false; });
    lockedBackground = [];
  };

  const setOpen = (open, { restoreFocus = false } = {}) => {
    if (isOpen === !!open) return;
    isOpen = !!open;
    const hadFocus = menu.contains(document.activeElement);
    document.documentElement.classList.toggle("d20-menu-open", isOpen);
    document.body.classList.toggle("utility-menu-open", isOpen);
    toggle.setAttribute("aria-expanded", String(isOpen));
    menu.setAttribute("aria-hidden", String(!isOpen));
    if (isOpen) {
      placeDie();
      menu.inert = false;
      menu.classList.add("open");
      document.getElementById("tabletop-mode-toggle")?.focus({ preventScroll: true });
      lockBackground();
      return;
    }
    unlockBackground();
    if (hadFocus || restoreFocus) toggle.focus({ preventScroll: true });
    menu.classList.remove("open");
    menu.inert = true;
  };

  toggle.addEventListener("click", () => setOpen(!isOpen));
  // 亮暗與擲骰是開關，按了留在選單。其他骰面先關上選單，再由各自的模組開啟功能。點骰子以外的地方也關閉。
  menu.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button ? !button.disabled && !button.matches('[role="switch"]') : !event.target.closest(".d20-die__body > *")) setOpen(false);
  }, true);
  // 擲骰按鈕浮在選單上方。先解開背景再開擲骰視窗，兩邊的背景鎖才不會互相蓋掉。
  document.addEventListener("click", (event) => {
    if (isOpen && event.target.closest?.("#dice-roller-fab")) setOpen(false);
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen) setOpen(false, { restoreFocus: true });
  });
  window.addEventListener("tabchange", () => setOpen(false));

  // 按哪一面，骰子就往那一面傾。
  menu.addEventListener("pointerdown", (event) => {
    const face = event.target.closest(".d20-face:not(:disabled)");
    if (!face || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const x = (face.offsetLeft + face.offsetWidth / 2) / die.offsetWidth - 0.5;
    const y = (face.offsetTop + face.offsetHeight / 2) / die.offsetHeight - 0.5;
    die.style.setProperty("--tilt-x", `${(-y * 34).toFixed(1)}deg`);
    die.style.setProperty("--tilt-y", `${(x * 36).toFixed(1)}deg`);
  });
  ["pointerup", "pointercancel"].forEach((type) => window.addEventListener(type, () => {
    die.style.removeProperty("--tilt-x");
    die.style.removeProperty("--tilt-y");
  }));

  setupMenuPages();
}

document.addEventListener("change", (e) => {
  const target = e.target;
  if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement)) return;

  if (target.id === "druid-natural-recovery-used") {
    scheduleSaveAllFields();
    return;
  }

  // 職業選項（內容檔 options）：互斥的選項先取消同組其他勾選，再依選項同步相關欄位。
  if (isClassOptionControl(target.id)) enforceClassOptionExclusivity(target.id);

  if (isClassOptionChoiceGroupControl(target.id)) {
    syncClassFeatureAttackNotes();
    scheduleSaveAllFields();
  }

  if (target.id === "sorcerer-elemental-affinity-damage-type") {
    scheduleSaveAllFields();
  }

  if (target.id === "cleric-guardian" || target.id === "cleric-trickster") {
    syncMissionCantripChoices();
    syncOriginAndSubclassDerivedSpellRows();
    populateHandAttacks();
    updateEquipmentLoadoutSummary();
    syncDerivedFeatRows();
  }

  if (target.id === "druid-shaman" || target.id === "druid-sentinel") {
    syncMissionCantripChoices();
    syncOriginAndSubclassDerivedSpellRows();
    populateHandAttacks();
    updateEquipmentLoadoutSummary();
  }

  if (["paladin-fighting-style", "paladin-blessed-warrior", "ranger-fighting-style", "ranger-druidic-warrior"].includes(target.id)) {
    syncClassFeatureDerivedChoices();
    scheduleSaveAllFields();
  }

  if (target.dataset.classCantripKey) { syncCurrentSpellSources(); scheduleStructuralSaveAllFields(); }

  if (target.id === "manual-feat-management"
      || target.id === "druid-land"
      || target.dataset.classCantripKey || target.classList.contains("circle-checkbox")
      || target.dataset.skillRank || target.id.startsWith("feat-choice-")
      || target.closest("#classFeatures, .class-features-extra, .class-option-panel, #metamagicOptions, #eldritch-invocations-output, #feats-area, .language-card, #tool-proficiency-list")) {
    updateClassFeatureChoiceReminder();
  }
});
