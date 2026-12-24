const SPELL_QR_IMAGE_SRC = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPAAAADwAQMAAAAEm3vRAAAABlBMVEX///8AAABVwtN+AAAACXBIWXMAAA7EAAAOxAGVKw4bAAABD0lEQVRYhe2YMQ6DMAxFXTFk5EgcjR6NIzEyINLYDk6ahpSiiun/BeHH9GXHPxBB96v3UXN4GZayAlzHq7o3zp2nIRSfqQLcwKG26Qu5ragAf8FdeC4PMRX4X5j2+QY+g9N8k2uOP7Bh2xx8Kkor1lcN8Hmcy0/UErBJLQzTzI/JbXFTs7vAh1gVVwibOu6dmLUicIHlDGQv/UriJUuPRwK+iEUcEVmCg9XSuwR8iHsZa3bSTOVYs2QLGvgDJ3GEtixtNxXgCziPNXovoS4ff+AqzvJ0bNBOvwduYutA2yXyHQGfwjEMcpZ2FVOBr2GyWLMvaOADLEqd+h5rgKs4DrTXVvTy56C87AH/hqG79QLS1jgHWvai8gAAAABJRU5ErkJggg==";

function setupSpellQrModal() {
  const openBtn = document.getElementById("open-qr-btn");
  const modal = document.getElementById("spell-qr-modal");
  if (!openBtn || !modal) return;

  const card = modal.querySelector(".spell-qr-modal-card");
  const qrImage = modal.querySelector(".spell-qr-modal-image");
  if (qrImage) qrImage.src = SPELL_QR_IMAGE_SRC;

  const setOpen = (open) => {
    if (!open && modal.contains(document.activeElement)) openBtn.focus();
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
      trigger: document.getElementById("utility-menu-toggle") || openBtn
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

function setupUtilityMenu() {
  const shell = document.querySelector(".tabs-shell");
  const toggle = document.getElementById("utility-menu-toggle");
  const menu = document.getElementById("utility-menu");
  if (!shell || !toggle || !menu) return;

  let isOpen = false;
  const themeKey = "dnd.theme.v1";
  const uiThemeKey = "dnd.uiTheme.v1";
  // 主題是一個開關「切換主題」（C3 定案 A16）：#classic-theme-toggle 勾著是經典、沒勾是暖紙（預設）。
  const classicThemeToggle = document.getElementById("classic-theme-toggle");
  const colorModeToggle = document.getElementById("color-mode-toggle");

  const updateThemeControls = () => {
    if (classicThemeToggle) classicThemeToggle.checked = document.documentElement.dataset.uiTheme !== "warm";
    if (colorModeToggle) colorModeToggle.checked = document.documentElement.dataset.theme === "dark";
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
  const applyUiTheme = () => {
    const nextTheme = classicThemeToggle?.checked ? "classic" : "warm";
    document.documentElement.dataset.uiTheme = nextTheme;
    window.dndStorage.setItem(uiThemeKey, nextTheme);
    updateThemeControls();
    window.AppDialog?.notify(`已切換主題：${nextTheme === "warm" ? "暖紙" : "經典"}`);
  };
  classicThemeToggle?.addEventListener("change", applyUiTheme);
  colorModeToggle?.addEventListener("change", () => {
    applyTheme(colorModeToggle.checked ? "dark" : "light");
  });

  const updateMenuHeight = () => {
    if (!isOpen) return;
    // offsetTop excludes the menu's entrance transform; include the shell border.
    const shellRect = shell.getBoundingClientRect();
    const top = shellRect.top + shell.clientTop + menu.offsetTop;
    menu.style.setProperty("--utility-menu-top", `${top}px`);
    // 窄螢幕的全寬面板以視窗左右邊為準；選單相對導覽列定位，所以記下導覽列內框到視窗兩側的距離。
    const shellLeft = shellRect.left + shell.clientLeft;
    menu.style.setProperty("--utility-menu-shell-left", `${shellLeft}px`);
    menu.style.setProperty("--utility-menu-shell-right", `${document.documentElement.clientWidth - shellLeft - shell.clientWidth}px`);
  };
  window.addEventListener("resize", updateMenuHeight);
  if (typeof ResizeObserver === "function") {
    const menuPositionObserver = new ResizeObserver(updateMenuHeight);
    menuPositionObserver.observe(shell);
  }

  const setOpen = (open, { restoreFocus = false } = {}) => {
    isOpen = !!open;
    shell.classList.toggle("utility-menu-open", isOpen);
    document.body.classList.toggle("utility-menu-open", isOpen);
    if (!isOpen && menu.contains(document.activeElement)) toggle.focus();
    menu.classList.toggle("open", isOpen);
    menu.setAttribute("aria-hidden", String(!isOpen));
    menu.inert = !isOpen;
    toggle.setAttribute("aria-expanded", String(isOpen));
    toggle.setAttribute("aria-label", isOpen ? "關閉工具選單" : "開啟工具選單");
    if (isOpen) {
      updateMenuHeight();
      // 工具選單出現後才在背景預熱 PDF 引擎；一般創角流程不下載任何 PDF 資源。
      ensurePdfExportReady().catch((error) => {
        console.warn("PDF 匯出引擎背景載入失敗：", error);
      });
    }
    if (!isOpen && restoreFocus) toggle.focus();
  };

  toggle.addEventListener("click", (event) => {
    setOpen(!isOpen);
  });
  menu.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button) setOpen(false);
  }, true);
  shell.addEventListener("click", (event) => {
    if (isOpen && event.target.closest("[data-tabletop-tab], #dice-roller-fab")) setOpen(false);
  }, true);

  // 窄螢幕開啟時頁首的 ::before 是蓋住頁面的遮罩，點到它的事件目標是頁首本身。
  const header = shell.closest(".site-header");
  const isBackdropTarget = (event) => event.target === header
    && getComputedStyle(header, "::before").content !== "none";
  document.addEventListener("pointerdown", (event) => {
    if (!isOpen || shell.contains(event.target)) return;
    // 遮罩等 click 才關閉：在 pointerdown 就關的話遮罩先消失，這次點擊會落到底下的按鈕。
    if (isBackdropTarget(event)) return;
    setOpen(false);
  });
  header?.addEventListener("click", (event) => {
    if (isOpen && isBackdropTarget(event)) setOpen(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen) setOpen(false, { restoreFocus: true });
  });

  window.addEventListener("tabchange", () => {
    setOpen(false);
  });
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
