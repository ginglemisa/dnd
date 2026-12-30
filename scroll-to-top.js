(function initFloatingTopOffset() {
  const tabsShell = document.querySelector(".tabs-shell");
  if (!tabsShell) return;

  let pending = false;
  const updateFloatingTopOffset = () => {
    pending = false;
    // 直接寫在兩顆搜尋鈕上，避免根元素的繼承變數讓整張角色卡重算樣式。
    // 隱藏的那顆也先定位，首次切頁時就不會從預設位置滑入。
    const shellRect = tabsShell.getBoundingClientRect();
    const safeOffset = Math.max(Math.round(shellRect.bottom - 4), 56);
    for (const id of ["spell-search-fab", "equipment-search-fab"]) {
      document.getElementById(id)?.style.setProperty("--floating-top-offset", `${safeOffset}px`);
    }
  };

  const rafUpdateFloatingTopOffset = () => {
    if (pending) return;
    pending = true;
    window.requestAnimationFrame(updateFloatingTopOffset);
  };

  const resizeObserver = window.ResizeObserver ? new ResizeObserver(rafUpdateFloatingTopOffset) : null;
  resizeObserver?.observe(tabsShell);

  const mutationObserver = window.MutationObserver ? new MutationObserver(rafUpdateFloatingTopOffset) : null;
  mutationObserver?.observe(tabsShell, {
    attributes: true,
    attributeFilter: ["class", "style"],
    childList: true,
    subtree: true
  });

  window.addEventListener("resize", rafUpdateFloatingTopOffset, { passive: true });
  window.addEventListener("orientationchange", rafUpdateFloatingTopOffset, { passive: true });
  window.addEventListener("tabchange", rafUpdateFloatingTopOffset);
  rafUpdateFloatingTopOffset();
})();

// 捲動按鈕（選單「設定」選左邊、右邊或不要）：平常捲整頁；有視窗開著時改捲最上層視窗的內容區，
// 按鈕移到內容區同一側的下角、不蓋住視窗底部的操作列；最上層視窗沒有可捲的內容時不顯示。
// 兩顆按鈕包在 #scroll-buttons 裡，各視窗鎖背景（inert）時都跳過這個 id。
(function initScrollButtons() {
  if (document.getElementById("scroll-buttons")) return;

  const wrapper = document.createElement("div");
  wrapper.id = "scroll-buttons";
  const createButton = (id, text) => {
    const button = document.createElement("button");
    button.id = id;
    button.type = "button";
    button.textContent = text;
    wrapper.appendChild(button);
    return button;
  };
  const topButton = createButton("scrollToTopBtn", "▲");
  const bottomButton = createButton("scrollToBottomBtn", "▼");
  const buttons = [topButton, bottomButton];
  // 頁面上的 Tab 順序跟著畫面由上到下，視窗仍可單獨解除捲動按鈕的背景鎖。
  document.body.insertBefore(wrapper, document.getElementById("dice-roller-fab"));

  // 會蓋住頁面的視窗。scroll 是內容區的候選（取第一個真的能捲的）；沒有 scroll 的視窗沒有可捲內容，開著時按鈕不顯示。
  // footer 只列出底部操作列，讓 toast 留出整列高度。新 AppDialog 不用登記，自製視窗鎖背景時要跳過 #scroll-buttons 和 #app-toast。
  const MODALS = [
    // 設定視窗開著時，按鈕留在頁面上原本的位置供預覽。
    { selector: ".app-dialog:not([data-variant=\"menu-settings\"])", scroll: [".equipment-shop__list", ".magic-item-detail", ".app-dialog__body"],
      footer: ":scope > .app-dialog__surface > .app-dialog__actions, .share-link__copy" },
    { selector: "#quick-build-wizard", openClass: "open", scroll: [".quick-build-body"], footer: ".quick-build-footer" },
    { selector: "#quick-build-spell-detail", openClass: "open", scroll: ["#quick-build-spell-detail-content"], footer: ".quick-build-spell-prepare" },
    { selector: "#quick-build-pact-tome", openClass: "open", scroll: [".quick-build-pact-tome-body"], footer: ".quick-build-pact-tome-actions" },
    { selector: "#adventure-journal", scroll: [".journal-body"], footer: ".journal-footer" },
    { selector: "#equipment-detail-modal", openClass: "open", scroll: [".equipment-detail-modal__content"], footer: ".equipment-detail-modal__actions" },
    { selector: "#tabletop-condition-modal", scroll: [".tabletop-condition-modal__body"], footer: ".tabletop-condition-modal__actions" },
    { selector: ".money-modal", scroll: [".money-log-list", ".money-modal-card"], footer: ".money-panel-actions, #money-submit-btn" },
    { selector: "#point-buy-modal", openClass: "open", scroll: [".point-buy-modal-card"], footer: ".point-buy-actions" },
    { selector: "#default-ability-class-modal", openClass: "open", scroll: [".default-ability-class-card"] },
    { selector: ".pdf-export-flow-modal", scroll: [".pdf-export-flow-modal__card"], footer: ".pdf-export-flow-modal__actions" },
    { selector: "#dice-roller-modal", openClass: "is-open", scroll: [".dice-roller-stage.is-history"],
      footer: ".dice-roller-controls, .dice-ability-apply, .has-followup .dice-roller-automated-results button" },
    { selector: "#legal-modal", scroll: [".legal-modal-card"], footer: ".legal-modal-actions" },
    { selector: "#ability-choice-modal", openClass: "open", footer: ".ability-choice-actions" },
    { selector: "#point-buy-exit-modal", openClass: "open", footer: ".point-buy-exit-actions" },
    { selector: "#spell-qr-modal", openClass: "open" },
    { selector: "#tabletop-avatar-modal", footer: ".tabletop-avatar-modal__actions" },
    { selector: "#tour-overlay", footer: "#tour-tooltip" }
  ];

  const inputs = Array.from(document.querySelectorAll('input[name="scroll-position"]'));
  const storageKey = "dnd.scrollButtonsVisible.v1";
  const sideKey = "dnd.scrollButtonsSide.v1";
  let enabled = false;
  let side = "right";
  let activeRoot = null;
  let activeTarget = null;
  let updateQueued = false;

  const isOpen = (root, entry) => {
    if (root.hidden || root.classList.contains("is-hidden")) return false;
    if (entry.openClass && !root.classList.contains(entry.openClass)) return false;
    return window.getComputedStyle(root).display !== "none";
  };

  const isScrollable = (element) => {
    if (!element.getClientRects().length || element.scrollHeight - element.clientHeight < 8) return false;
    return /^(auto|scroll)$/.test(window.getComputedStyle(element).overflowY);
  };

  // 最上層的視窗：z-index 最大的；相同時取文件順序較後的（巢狀的 AppDialog）。
  const findTopModal = () => {
    let top = null;
    MODALS.forEach((entry) => {
      document.querySelectorAll(entry.selector).forEach((root) => {
        if (!isOpen(root, entry)) return;
        const zIndex = Number.parseInt(window.getComputedStyle(root).zIndex, 10) || 0;
        const isAbove = !top || zIndex > top.zIndex
          || (zIndex === top.zIndex && (top.root.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING));
        if (isAbove) top = { root, entry, zIndex };
      });
    });
    return top;
  };

  const findScrollTarget = (modal) => {
    for (const selector of modal.entry.scroll || []) {
      const target = Array.from(modal.root.querySelectorAll(selector)).find(isScrollable);
      if (target) return target;
    }
    return null;
  };

  const queueUpdate = () => {
    if (updateQueued) return;
    updateQueued = true;
    window.requestAnimationFrame(update);
  };
  const queueUpdateInModal = () => { if (activeRoot) queueUpdate(); };

  // 以操作列頂緣量到底，包含置中視窗下方的空間。鍵盤可能只縮短或平移可視區域。
  let toastFooters = [];
  let toastFrame = 0;
  const movesWithContent = footer => footer.matches("#tour-tooltip, #dice-roller-stage button");
  function positionToasts() {
    window.cancelAnimationFrame(toastFrame);
    const stack = document.getElementById("app-toast");
    if (!stack?.childElementCount) return;
    const viewport = window.visualViewport;
    const visibleTop = viewport?.offsetTop || 0;
    const height = window.innerHeight - visibleTop;
    stack.style.setProperty("--toast-keyboard", `${Math.max(0, height - (viewport?.height ?? height))}px`);
    stack.style.setProperty("--toast-viewport", `${height}px`);
    // 導覽框和捲動內容末端的按鈕不一定靠近底部。下方放得下時，提示留在原位。
    const movable = toastFooters.some(movesWithContent);
    if (movable) stack.style.removeProperty("--toast-actions");
    const defaultTop = movable ? stack.getBoundingClientRect().top : 0;
    let inset = 0;
    for (const footer of toastFooters) {
      const rect = footer.getBoundingClientRect();
      if (rect.height && rect.bottom > defaultTop && rect.top >= visibleTop) inset = Math.max(inset, window.innerHeight - rect.top);
    }
    // 視窗滑入或縮放時，transform 不會觸發 ResizeObserver。
    if (toastFooters.some(footer => footer.parentElement?.getAnimations?.().some(animation => animation.playState === "running"))) {
      toastFrame = window.requestAnimationFrame(positionToasts);
    }
    stack.style.setProperty("--toast-actions", `${inset}px`);
  }

  const toastResize = window.ResizeObserver ? new ResizeObserver(positionToasts) : null;
  const toastMove = window.MutationObserver ? new MutationObserver(positionToasts) : null;
  function watchToastFooters(modal) {
    const stack = document.getElementById("app-toast");
    // 導覽說明框可以拖動，仍要讓開頁面上發光的骰子。
    const tour = modal?.root.id === "tour-overlay";
    const rows = stack?.childElementCount && modal?.entry.footer ? Array.from(modal.root.querySelectorAll(modal.entry.footer)) : [];
    if (rows.length !== toastFooters.length || rows.some((row, i) => row !== toastFooters[i])) {
      toastResize?.disconnect();
      toastMove?.disconnect();
      toastFooters = rows;
      for (const footer of rows) {
        toastResize?.observe(footer);
        toastResize?.observe(footer.parentElement);
        if (tour) toastMove?.observe(footer, { attributes: true, attributeFilter: ["style"] });
        if (movesWithContent(footer)) toastResize?.observe(stack);
      }
    }
    if (!stack?.childElementCount) return;
    stack.classList.toggle("is-in-modal", Boolean(modal) && !tour);
    positionToasts();
  }
  window.visualViewport?.addEventListener("resize", positionToasts);
  window.visualViewport?.addEventListener("scroll", positionToasts);

  const rootObserver = window.MutationObserver ? new MutationObserver(queueUpdate) : null;
  const contentObserver = window.MutationObserver ? new MutationObserver(queueUpdate) : null;
  const resizeObserver = window.ResizeObserver ? new ResizeObserver(queueUpdate) : null;
  const observedRoots = new WeakSet();
  const observeRoots = () => {
    if (!rootObserver) return;
    const stack = document.getElementById("app-toast");
    if (stack) rootObserver.observe(stack, { childList: true });
    MODALS.forEach((entry) => {
      document.querySelectorAll(entry.selector).forEach((root) => {
        if (observedRoots.has(root)) return;
        observedRoots.add(root);
        rootObserver.observe(root, { attributes: true, attributeFilter: ["class", "hidden", "style"] });
      });
    });
  };

  function update() {
    updateQueued = false;
    const modal = findTopModal();
    watchToastFooters(modal);
    const target = modal ? findScrollTarget(modal) : null;
    const root = modal ? modal.root : null;

    if (root !== activeRoot) {
      contentObserver?.disconnect();
      activeRoot?.removeEventListener("scroll", positionToasts, true);
      root?.addEventListener("scroll", positionToasts, { capture: true, passive: true });
      // 視窗內容換頁、換步驟或展開後，能不能捲、內容區在哪裡都可能改變。
      if (root) contentObserver?.observe(root, { childList: true, subtree: true });
      activeRoot = root;
    }
    if (target !== activeTarget) {
      resizeObserver?.disconnect();
      if (target) resizeObserver?.observe(target);
      activeTarget = target;
    }

    const visible = enabled && (!modal || Boolean(target));
    wrapper.classList.toggle("is-in-modal", Boolean(modal));
    topButton.setAttribute("aria-label", modal ? "回到視窗內容頂端" : "回到頁面頂端");
    bottomButton.setAttribute("aria-label", modal ? "移至視窗內容底部" : "移至當前頁面底部");
    buttons.forEach((button) => {
      button.style.display = visible ? "" : "none";
      button.style.left = "";
      button.style.right = "";
      button.style.bottom = "";
      button.style.zIndex = "";
    });
    if (!visible || !target) return;

    // 貼著內容區選定的那一側，右側讓開捲軸；層級只比這個視窗高一層，更上層的提示與 toast 仍蓋得住。
    const rect = target.getBoundingClientRect();
    const scrollbarWidth = Math.max(0, target.offsetWidth - target.clientWidth);
    const inset = side === "left" ? Math.max(0, rect.left) + 4
      : Math.max(0, document.documentElement.clientWidth - rect.right) + scrollbarWidth + 4;
    const bottom = Math.max(0, window.innerHeight - rect.bottom) + 4;
    buttons.forEach((button) => {
      button.style.left = side === "left" ? `${Math.round(inset)}px` : "auto";
      button.style.right = side === "left" ? "auto" : `${Math.round(inset)}px`;
      button.style.zIndex = String(modal.zIndex + 1);
    });
    bottomButton.style.bottom = `${Math.round(bottom)}px`;
    topButton.style.bottom = `calc(${Math.round(bottom)}px + 2.5rem)`;
  }

  topButton.addEventListener("click", () => {
    update();
    (activeTarget || window).scrollTo({ top: 0, behavior: "smooth" });
  });
  bottomButton.addEventListener("click", () => {
    update();
    if (activeTarget) activeTarget.scrollTo({ top: activeTarget.scrollHeight, behavior: "smooth" });
    else window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
  });
  // 視窗開著時按鈕不拿焦點：焦點留在視窗裡，Escape 與 Tab 循環照常。
  wrapper.addEventListener("mousedown", (event) => {
    if (activeRoot) event.preventDefault();
  });

  // position 是 left、right 或 off。關閉時記住上次選的那一側。
  function setPosition(position, { persist = true } = {}) {
    enabled = position !== "off";
    if (enabled) side = position === "left" ? "left" : "right";
    if (enabled) document.documentElement.dataset.scrollSide = side;
    else delete document.documentElement.dataset.scrollSide;
    inputs.forEach(input => { input.checked = input.value === (enabled ? side : "off"); });
    if (persist) {
      window.dndStorage.setItem(storageKey, String(enabled));
      window.dndStorage.setItem(sideKey, side);
    }
    update();
  }
  inputs.forEach(input => input.addEventListener("change", () => setPosition(input.value)));
  window.ScrollButtons = Object.freeze({ getPosition: () => enabled ? side : "off", setPosition: position => setPosition(position) });

  // 視窗沒有共用的開關事件：看 body 新增／移除的視窗，以及各視窗自己的 class／hidden／style。
  if (window.MutationObserver) {
    new MutationObserver(() => {
      observeRoots();
      queueUpdate();
    }).observe(document.body, { childList: true });
  }
  observeRoots();
  window.addEventListener("resize", queueUpdate, { passive: true });
  window.addEventListener("orientationchange", queueUpdate, { passive: true });
  window.addEventListener("character-features-tabchange", queueUpdateInModal);
  ["click", "toggle", "animationend", "transitionend"].forEach((type) => {
    document.addEventListener(type, queueUpdateInModal, true);
  });
  side = window.dndStorage.getItem(sideKey) === "left" ? "left" : "right";
  setPosition(window.dndStorage.getItem(storageKey) === "true" ? side : "off", { persist: false });
})();

(function initSpellSearchFloatingButton() {
  if (document.getElementById("spell-search-fab")) return;

  const spellToolbar = document.getElementById("spell-tab-toolbar");
  const spellTab = document.getElementById("tab-spells");
  if (!spellToolbar || !spellTab) return;

  const spellSearchFab = document.createElement("button");
  spellSearchFab.id = "spell-search-fab";
  spellSearchFab.type = "button";
  spellSearchFab.textContent = "🔍";
  spellSearchFab.classList.add("is-hidden");
  spellSearchFab.setAttribute("aria-label", "切換法術搜尋列");
  document.body.appendChild(spellSearchFab);

  let isSpellToolbarVisible = false;
  const spellSearchInput = document.getElementById("spell-search");

  const setSpellToolbarVisibility = (visible) => {
    isSpellToolbarVisible = !!visible;
    spellToolbar.classList.toggle("is-hidden", !isSpellToolbarVisible);
    spellSearchFab.classList.toggle("toolbar-open", isSpellToolbarVisible);
    spellTab.classList.toggle("spell-toolbar-visible", isSpellToolbarVisible);
  };

  const closeSpellToolbar = () => {
    if (spellSearchInput) spellSearchInput.value = "";
    window.clearSpellSearchResults?.();
    setSpellToolbarVisibility(false);
  };

  const syncWithActiveTab = (tab) => {
    const activeTab = tab || document.querySelector(".tab-content.active")?.id?.replace("tab-", "");
    if (activeTab === "spells") {
      spellSearchFab.classList.remove("is-hidden");
      return;
    }
    spellSearchFab.classList.add("is-hidden");
    closeSpellToolbar();
  };

  spellSearchFab.addEventListener("click", () => {
    if (isSpellToolbarVisible) {
      closeSpellToolbar();
      return;
    }
    setSpellToolbarVisibility(true);
    // 同步聚焦，保留手機瀏覽器開啟螢幕鍵盤的使用者操作時機。
    spellSearchInput?.focus();
  });

  window.addEventListener("tabchange", (event) => {
    syncWithActiveTab(event?.detail?.tab);
  });

  syncWithActiveTab();
})();

(function initEquipmentSearchFloatingButton() {
  if (document.getElementById("equipment-search-fab")) return;

  const equipmentToolbar = document.getElementById("equipment-tab-toolbar");
  const equipmentTab = document.getElementById("tab-equipment");
  if (!equipmentToolbar || !equipmentTab) return;

  const equipmentSearchFab = document.createElement("button");
  equipmentSearchFab.id = "equipment-search-fab";
  equipmentSearchFab.type = "button";
  equipmentSearchFab.textContent = "\uD83D\uDD0D";
  equipmentSearchFab.classList.add("is-hidden");
  equipmentSearchFab.setAttribute("aria-label", "開啟裝備搜尋");
  document.body.appendChild(equipmentSearchFab);

  let isEquipmentToolbarVisible = false;
  const equipmentSearchInput = document.getElementById("equipment-search");

  const setEquipmentToolbarVisibility = (visible) => {
    isEquipmentToolbarVisible = !!visible;
    equipmentToolbar.classList.toggle("is-hidden", !isEquipmentToolbarVisible);
    equipmentSearchFab.classList.toggle("toolbar-open", isEquipmentToolbarVisible);
    equipmentTab.classList.toggle("equipment-toolbar-visible", isEquipmentToolbarVisible);
  };

  const closeEquipmentToolbar = () => {
    if (equipmentSearchInput) equipmentSearchInput.value = "";
    window.applyEquipmentFilter?.();
    setEquipmentToolbarVisibility(false);
  };

  const syncWithActiveTab = (tab) => {
    const activeTab = tab || document.querySelector(".tab-content.active")?.id?.replace("tab-", "");
    if (activeTab === "equipment") {
      equipmentSearchFab.classList.remove("is-hidden");
      return;
    }
    equipmentSearchFab.classList.add("is-hidden");
    closeEquipmentToolbar();
  };

  equipmentSearchFab.addEventListener("click", () => {
    if (isEquipmentToolbarVisible) {
      closeEquipmentToolbar();
      return;
    }
    setEquipmentToolbarVisibility(true);
    equipmentSearchInput?.focus();
  });

  window.addEventListener("tabchange", (event) => {
    syncWithActiveTab(event?.detail?.tab);
  });

  syncWithActiveTab();
})();
