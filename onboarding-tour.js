(function() {
  "use strict";

  const TAB_HEADER_OFFSET = 96;
  const SCROLL_DURATION = 480;
  const PRESENTATION_DURATION = 320;
  const MENU_GUIDE_DURATION = 850;
  const pointBuy = CoreRules.pointBuy;

  function prefersReducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  const MOVEMENT_EXAMPLE = "假設能走 6 格，你可以先走 2 格，攻擊後再走 4 格。";
  // Used by the repeatable turn reminder.
  const TURN_GUIDANCE = [
    "通常是先「移動」，再做一次「動作」；\n規則允許時，可再使用「附贈」。",
    `移動與動作的順序通常可以交錯\n${MOVEMENT_EXAMPLE}`,
    "「反應」要符合條件才能使用，\n可以在別人的回合宣告觸發。"
  ].join("\n\n");

  // 導覽示範只開放來源為 srd 的內建背景（依背景內容檔）。
  function getStandardBackgroundValues() {
    return Array.from(document.getElementById("background")?.options || [], option => option.value)
      .filter(value => window.getBackgroundSource?.(value) === "srd");
  }

  function isElementVisible(element) {
    if (!element) return false;
    const style = window.getComputedStyle(element);
    return style.display !== "none"
      && style.visibility !== "hidden"
      && style.opacity !== "0"
      && element.getClientRects().length > 0;
  }

  function waitForLayoutStability() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => window.setTimeout(resolve, 60));
      });
    });
  }

  function animateWindowScrollTo(targetY, durationMs = SCROLL_DURATION, isCurrent = () => true) {
    return new Promise((resolve) => {
      const startY = window.scrollY;
      const maxScroll = Math.max(0, document.body.scrollHeight - window.innerHeight);
      const finalY = Math.max(0, Math.min(targetY, maxScroll));
      const distance = finalY - startY;
      if (Math.abs(distance) < 1 || prefersReducedMotion()) {
        window.scrollTo({ left: 0, top: finalY, behavior: "instant" });
        resolve();
        return;
      }

      const startedAt = performance.now();
      const tick = (now) => {
        if (!isCurrent()) { resolve(); return; }
        const progress = Math.min(1, (now - startedAt) / durationMs);
        const eased = progress * progress * (3 - 2 * progress);
        window.scrollTo({ left: 0, top: startY + distance * eased, behavior: "instant" });
        if (progress < 1) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  }

  function animateElementScrollTo(element, targetTop, durationMs = SCROLL_DURATION, isCurrent = () => true, onFrame = () => {}) {
    return new Promise((resolve) => {
      const startTop = element.scrollTop;
      const maxScroll = Math.max(0, element.scrollHeight - element.clientHeight);
      const distance = Math.max(0, Math.min(targetTop, maxScroll)) - startTop;
      if (Math.abs(distance) < 1 || prefersReducedMotion()) {
        element.scrollTop = startTop + distance;
        onFrame();
        resolve();
        return;
      }

      const startedAt = performance.now();
      const tick = (now) => {
        if (!isCurrent()) { resolve(); return; }
        const progress = Math.min(1, (now - startedAt) / durationMs);
        element.scrollTop = startTop + distance * progress * progress * (3 - 2 * progress);
        onFrame();
        if (progress < 1) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  }

  function getUnionRect(elements) {
    const rects = elements
      .filter(isElementVisible)
      .map((element) => element.getBoundingClientRect())
      .filter((rect) => rect.width > 0 && rect.height > 0);
    if (!rects.length) return null;
    return {
      left: Math.min(...rects.map((rect) => rect.left)),
      top: Math.min(...rects.map((rect) => rect.top)),
      right: Math.max(...rects.map((rect) => rect.right)),
      bottom: Math.max(...rects.map((rect) => rect.bottom))
    };
  }

  class OnboardingTour {
    constructor() {
      this.overlay = document.getElementById("tour-overlay");
      this.maskGroups = [1, 2].map((index) => ({
        top: document.getElementById(`tour-mask-top-${index}`),
        left: document.getElementById(`tour-mask-left-${index}`),
        right: document.getElementById(`tour-mask-right-${index}`),
        bottom: document.getElementById(`tour-mask-bottom-${index}`)
      }));
      // 導覽最多亮兩處；單張提示（showTip）最多四處，後兩個框只有它會用到。
      this.focusRings = [
        document.getElementById("tour-focus-ring"),
        document.getElementById("tour-focus-ring-secondary"),
        document.getElementById("tour-focus-ring-3"),
        document.getElementById("tour-focus-ring-4")
      ];
      this.masks = this.maskGroups.flatMap(group => Object.values(group)).filter(Boolean);
      this.presentedHoles = [];
      this.presentationFrame = null;
      this.presentationResolve = null;
      this.tooltipRevealAnimation = null;
      this.hasPresentedStep = false;
      this.tooltip = document.getElementById("tour-tooltip");
      this.title = document.getElementById("tour-step-title");
      this.text = document.getElementById("tour-step-text");
      this.progress = document.getElementById("tour-step-progress");
      this.prevBtn = document.getElementById("tour-prev-btn");
      this.nextBtn = document.getElementById("tour-next-btn");
      this.skipBtn = document.getElementById("tour-skip-btn");
      this.steps = [];
      this.kind = "sheet";
      this.transitionId = 0;
      this.tabletopViewSnapshot = null;
      this.tabletopMenuGuidePhase = null;
      this.tabletopSpellPreviewDialog = null;
      this.tabletopResourceSpacer = null;
      this.tabletopActionPreview = null;
      this.tabletopActionSpacer = null;
      this.currentIndex = -1;
      this.stepPhase = 0;
      this.active = false;
      this.isTransitioning = false;
      this.spellPreviewSnapshot = null;
      this.searchStateSnapshot = null;
      this.backgroundInertSnapshot = null;
      this.identityPreviewSnapshot = null;
      this.identityDetailsOpen = false;
      this.abilityPreviewSnapshot = null;
      this.equipmentPreviewSnapshot = null;
      this.spellSearchControlSnapshot = null;
      this.spellSearchPreviewOpened = false;
      this.tooltipDragPosition = null;
      this.tooltipDragPointerId = null;
      this.tooltipDragStartPoint = null;
      this.tooltipDragMoved = false;
      this.suppressTooltipDragClick = false;
      this.highlightDragState = null;
      this.suppressNextHighlightClick = false;
      this.tooltipDragOffset = { x: 0, y: 0 };
      this.isInternalTourAction = false;
      this.autosaveSuspendedSnapshot = null;
      this.activeTabStorageSnapshot = null;
      this.activeHoles = [];
      this.scrollRenderPending = false;
      this.pointBuyScrollRenderPending = false;
      this.pointBuyPreviewSnapshot = null;
      this.pointBuyScrollLocked = false;
      // start() 會記下實際位置，建立導覽時不必提前觸發角色卡排版。
      this.lastTourScrollY = 0;
      this.bodyTouchActionSnapshot = null;
      this.quickBuildDecisionPending = false;
      this.abilityMenuGuideActive = false;
      this.handleResize = this.handleResize.bind(this);
      this.handleScroll = this.handleScroll.bind(this);
      this.handlePointBuyScroll = this.handlePointBuyScroll.bind(this);
      this.handleKeydown = this.handleKeydown.bind(this);
      this.handleFocusIn = this.handleFocusIn.bind(this);
      this.preventScrollEvent = this.preventScrollEvent.bind(this);
      this.handleTourPointerDownCapture = this.handleTourPointerDownCapture.bind(this);
      this.handleTourClickCapture = this.handleTourClickCapture.bind(this);
      this.handleTourFormEventCapture = this.handleTourFormEventCapture.bind(this);
      this.handleTooltipPointerDown = this.handleTooltipPointerDown.bind(this);
      this.handleTooltipPointerMove = this.handleTooltipPointerMove.bind(this);
      this.handleTooltipPointerUp = this.handleTooltipPointerUp.bind(this);
      this.handleDiceRollerModalChange = this.handleDiceRollerModalChange.bind(this);
    }

    init() {
      if (!this.overlay || !this.prevBtn || !this.nextBtn || !this.skipBtn) return;
      this.prevBtn.addEventListener("click", () => this.prev());
      this.nextBtn.addEventListener("click", () => this.next());
      this.skipBtn.addEventListener("click", () => this.stop());
      window.addEventListener("resize", this.handleResize);
      window.addEventListener("scroll", this.handleScroll, { passive: true });
      document.querySelector("#point-buy-modal .point-buy-modal-card")
        ?.addEventListener("scroll", this.handlePointBuyScroll, { passive: true });
      document.addEventListener("keydown", this.handleKeydown);
      document.addEventListener("focusin", this.handleFocusIn);
      document.addEventListener("pointerdown", this.handleTourPointerDownCapture, true);
      document.addEventListener("click", this.handleTourClickCapture, true);
      document.addEventListener("input", this.handleTourFormEventCapture, true);
      document.addEventListener("change", this.handleTourFormEventCapture, true);
      this.tooltip?.addEventListener("pointerdown", this.handleTooltipPointerDown);
      window.addEventListener("pointermove", this.handleTooltipPointerMove);
      window.addEventListener("pointerup", this.handleTooltipPointerUp);
      window.addEventListener("pointercancel", this.handleTooltipPointerUp);
      window.addEventListener("dicerollermodalchange", this.handleDiceRollerModalChange);
      document.getElementById("tabletop-initiative")?.addEventListener("animationend", (event) => {
        if (event.animationName.startsWith("tour-roll-pulse")) this.stopTourInitiativePulse();
      });
      if (this.tooltip) {
        this.tooltip.style.touchAction = "none";
        this.tooltip.style.cursor = "grab";
        // Geometry is animated together with the spotlight, on one frame clock.
        this.tooltip.style.transition = "none";
      }
      this.focusRings.forEach((ring) => {
        if (ring) ring.style.pointerEvents = "none";
      });
      document.getElementById("usage-guide-btn")?.addEventListener("click", async () => {
        if (window.SHARE_MODE) return this.startTabletop();
        const kind = await window.WorkspaceUI.chooseGuide(document.getElementById("utility-menu-toggle"));
        if (kind) await this.start(0, kind);
      });
      document.getElementById("help-quick-build-btn")?.addEventListener("click", () => window.quickBuild?.open());
      document.getElementById("tabletop-turn-help")?.addEventListener("click", (event) => {
        window.AppDialog?.showMessage({
          title: "我的回合",
          message: `${TURN_GUIDANCE}\n\n也可以直接告訴 DM，你想嘗試什麼。`,
          trigger: event.currentTarget,
          confirmLabel: "知道了"
        });
      });
    }

    getTabletopSteps() {
      const step = (tab, title, text, selector, highlights = []) => ({
        tab, title, text, selector, highlights, placement: "bottom",
        getHoles: () => [this.getHoleForSelector(selector)].filter(Boolean)
      });
      const diceAction = { "開啟擲骰功能": () => this.enableTourDiceRoller() };
      return [
        { menuIntro: true, title: "從這裡進入跑團模式",
          text: "角色準備好了，就可以開始冒險！\n\n打開右上角選單，找到「跑團模式」。這裡會集中顯示遊玩時常用的數值、動作與資源。\n\n按「下一步」，一起看看遊戲如何進行。",
          highlights: ["右上角選單", "跑團模式", "下一步"],
          placement: () => this.tabletopMenuGuidePhase === "welcome" ? "center" : "bottom",
          getHoles: () => this.tabletopMenuGuidePhase === "welcome" ? [] : [
            this.getHoleForSelector(this.tabletopMenuGuidePhase === "button"
              ? "#tabletop-mode-toggle" : "#utility-menu-toggle", 6)
          ].filter(Boolean),
          afterLeave: () => {
            this.setAbilityMenuOpen(false);
            this.tabletopMenuGuidePhase = null;
          } },
        { tab: "overview", title: "描述你的行動",
          text: "DM 會描述目前的情況，你只需要告訴 DM，你的角色打算採取什麼行動。\n\n例如：「我靠近木門，聽聽裡面有沒有聲音。」",
          placement: "center", getHoles: () => [], examples: true },
        { ...step("skills", "需要判定時，再進行擲骰",
          "當 DM 要求進行檢定時，找到對應的數字加值，擲出 D20，再將兩者相加。\n\n如果手邊沒有骰子，可以從右上角選單開啟擲骰功能。", ".tabletop-skills", ["開啟擲骰功能"]),
          textActions: diceAction,
          rollSelector: ".tabletop-skills",
          // The column count varies by width, so measure the first two rendered rows.
          getHoles: () => [this.getHoleFromElements([
            document.querySelector(".tabletop-skills .tabletop-section-heading"),
            ...this.getFirstGridRows(document.querySelectorAll("#tabletop-skill-values > .tabletop-skill-value"), 2)
          ], 8)].filter(Boolean),
          // Unfinished characters get example values, which exist only in TabletopMode memory.
          beforePosition: () => window.TabletopMode.setOnboardingSkillPreview(true),
          afterLeave: () => window.TabletopMode.setOnboardingSkillPreview(false) },
        { ...step("overview", "戰鬥開始時，決定行動順序",
          "當 DM 說請擲先攻時，擲出 D20 + 先攻加值，決定角色在戰鬥中的行動順序。\n\n你也可以開啟擲骰功能，點擊角色卡上的先攻數值進行擲骰。\n\n角色的速度代表一個回合中可以移動的距離。\n\n使用格線地圖時，通常 5 呎 = 1 格。", ".tabletop-key-stat:nth-child(2), .tabletop-key-stat:nth-child(3)", ["請擲先攻", "開啟擲骰功能", "速度", "5 呎 = 1 格"]),
          textActions: diceAction,
          rollSelector: "#tabletop-initiative",
          // Example values exist only in TabletopMode memory, so closing or
          // reloading the page always falls back to the character's own data.
          beforePosition: () => window.TabletopMode.setOnboardingKeyStatPreview(true),
          // With dice already on, show the clickable initiative right away;
          // otherwise wait for the link so it pulses together with the dice button.
          afterPresent: () => this.pulseTourInitiative(),
          onDiceEnabled: () => this.pulseTourInitiative(),
          afterLeave: () => {
            this.stopTourInitiativePulse();
            window.TabletopMode.setOnboardingKeyStatPreview(false);
          } },
        { ...step("actions", "戰鬥中，你能做什麼？",
          `切換上方四個頁籤，點選範例看說明。\n\n輪到你時，通常可以移動並做一次動作。若能力或規則允許，還能做一次附贈動作。\n\n移動可以分段。${MOVEMENT_EXAMPLE}\n\n只要符合觸發條件，別人的回合也能用反應。`, ".tabletop-action-browser", ["移動", "動作", "附贈動作", "移動", "反應"]),
          placement: "action-corner",
          // Put 可用選項 at the top so the guidance fits below the example.
          getScrollTarget: () => {
            const element = document.querySelector(".tabletop-action-browser .tabletop-section-heading");
            return element ? { element, offset: 8 } : null;
          },
          beforePosition: () => this.openTabletopActionPreview(),
          afterLeave: () => this.closeTabletopActionPreview(),
          getHoles: () => [this.getHoleFromElements([
            document.querySelector(".tabletop-action-browser .tabletop-section-heading"),
            document.querySelector(".tabletop-action-browser .tabletop-action-tabs"),
            this.tabletopActionPreview
          ])].filter(Boolean) },
        { ...step("spells", "如果你想施放魔法",
          "先告訴 DM 你要用什麼法術，閱讀文字確認條件滿足後，就可以選擇目標。\n\n部分法術需要維持專注。\n一般情況下，玩家無法同時維持兩個需要專注的法術。", '.app-dialog[data-tour-spell-preview] .tabletop-spell-detail__copy'),
          placement: "spell-details-bottom",
          getHoles: () => [
            this.getSpellMetadataHole(),
            this.getTextHole([this.tabletopSpellPreviewDialog?.querySelector(".app-dialog__header h2")])
          ].filter(Boolean),
          beforePosition: () => this.openTabletopSpellPreview(),
          afterLeave: () => this.closeTabletopSpellPreview() },
        { ...step("resources", "記錄角色狀態",
          "使用具有次數限制的能力或施放法術後，記得更新資源的數字，確認還剩下多少可用次數。\n\n受到傷害、恢復生命值，或罹患狀態時，也應立即記錄。", "#tabletop-rest-resources", ["法術"]),
          placement: "holes-bottom",
          // On phones, put the highlighted rows at the top to leave room for the guidance.
          getScrollTarget: () => {
            if (!window.matchMedia("(max-width: 600px)").matches) return null;
            const element = document.querySelector("#tabletop-rest-resources .tabletop-rest-row");
            return element ? { element, offset: 16 } : null;
          },
          // Every character has 英雄激勵; 生命骰 appears once a class and level are chosen.
          getHoles: () => [
            this.getHoleForSelector("#tabletop-rest-resources .tabletop-rest-heading > .tabletop-resource-inline-checks", 6),
            this.getHoleForSelector('#tabletop-rest-resources [data-resource-key="hit-dice"]', 6)
          ].filter(Boolean),
          beforePosition: () => this.prepareTabletopResourceStep(),
          afterLeave: () => this.cleanupTabletopResourceStep() },
        { tab: "overview", title: "基本遊戲流程",
          text: "1. DM 描述場景：你們在哪裡、看到什麼\n2. 你說出角色想做什麼，例如「我想撬開這扇門」\n3. DM 判斷需不需要擲骰；需要的話，擲出對應的檢定\n4. DM 依結果說明發生什麼事，你再更新 HP、法術位等狀態\n不斷重複這個循環，故事就會往前推進。準備好了嗎？",
          placement: "center", getHoles: () => [],
          beforePosition: () => this.animateScrollTo(0) }
      ];
    }

    getSpellMetadataHole() {
      const copy = this.tabletopSpellPreviewDialog?.querySelector(".tabletop-spell-detail__copy");
      const textNode = copy?.firstChild;
      if (textNode?.nodeType !== Node.TEXT_NODE) return null;
      const marker = "持續時間: 專注，最長1分鐘";
      const end = textNode.textContent.indexOf(marker);
      if (end < 0) return null;
      const range = document.createRange();
      range.setStart(textNode, 0);
      range.setEnd(textNode, end + marker.length);
      const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
      if (!rects.length) return null;
      return {
        left: Math.min(...rects.map(rect => rect.left)) - 6,
        top: Math.min(...rects.map(rect => rect.top)) - 6,
        right: Math.max(...rects.map(rect => rect.right)) + 6,
        bottom: Math.max(...rects.map(rect => rect.bottom)) + 6
      };
    }

    // Uses the real dice preference, so it stays on after the tour like the menu switch.
    async enableTourDiceRoller() {
      if (!this.active || this.kind !== "tabletop" || !window.DiceRoller) return;
      const transitionId = this.transitionId;
      const isCurrent = () => this.active && transitionId === this.transitionId && !this.isTransitioning;
      // The glowing dice button replaces a toast, which could cover the tour buttons.
      window.DiceRoller.setEnabled(true, { announce: true });
      // Started in the same frame as the glow so both pulse together.
      this.steps[this.currentIndex]?.onDiceEnabled?.();
      // 骰子獨立於跑團面板，發光的第一幀就要讓出遮罩並解除背景鎖。
      if (isCurrent()) this.renderStep({ animate: false, ensureFocus: false });
      // Close the dice spotlight on whichever step is shown when the glow ends.
      document.getElementById("dice-roller-fab")?.addEventListener("animationend", () => {
        if (this.active && !this.isTransitioning) this.renderStep({ animate: false, ensureFocus: false });
      }, { once: true });
      // Tabletop re-renders the now-enabled roll buttons on the next frame.
      await waitForLayoutStability();
      if (isCurrent() && !this.isDiceRollerOpen()) this.renderStep({ animate: false, ensureFocus: false });
    }

    // Dice-practice steps let the dice button open the roller above the tour.
    getTourDiceButton() {
      const fab = document.getElementById("dice-roller-fab");
      if (this.kind !== "tabletop" || !this.steps[this.currentIndex]?.rollSelector
        || !window.DiceRoller?.isEnabled?.() || !isElementVisible(fab)) return null;
      return fab;
    }

    isDiceRollerOpen() {
      return document.getElementById("dice-roller-fab")?.getAttribute("aria-expanded") === "true";
    }

    // Shows the glowing or usable dice button undimmed.
    getDiceButtonHole() {
      const fab = document.getElementById("dice-roller-fab");
      if (!fab?.classList.contains("dice-roller-fab--announce") && !this.getTourDiceButton()) return null;
      return this.getHoleFromElements([fab], 12);
    }

    // 說明框只有在同一側才需讓出骰子的聚光範圍。切步動畫與手動拖曳也沿用同一界線。
    getDiceClearanceTop(left, width, diceHole) {
      return diceHole && left < diceHole.right && left + width > diceHole.left ? diceHole.top : Infinity;
    }

    pulseTourInitiative() {
      const stat = document.getElementById("tabletop-initiative");
      if (!stat || !window.DiceRoller?.isEnabled?.()) return;
      stat.classList.remove("tour-roll-pulse");
      void stat.offsetWidth;
      stat.classList.add("tour-roll-pulse");
    }

    stopTourInitiativePulse() {
      document.getElementById("tabletop-initiative")?.classList.remove("tour-roll-pulse");
    }

    handleDiceRollerModalChange(event) {
      // Resume the paused tour once the roller closes and restores the background.
      if (!this.active || event.detail?.open) return;
      // Leftover roll results would cover the tour buttons and the dice button.
      if (this.kind === "tabletop") window.AppDialog?.dismissToasts?.({ variant: "dice-roll" });
      requestAnimationFrame(() => {
        if (this.active && !this.isTransitioning && !this.isDiceRollerOpen()) this.renderStep({ animate: false });
      });
    }

    async openTabletopSpellPreview() {
      void window.TabletopSpells?.showSpellDetail("hideous-laughter", this.nextBtn);
      const dialog = document.querySelector(".app-dialog");
      if (!dialog) throw new Error("找不到法術教學視窗");
      dialog.dataset.tourSpellPreview = "true";
      this.tabletopSpellPreviewDialog = dialog;
      this.overlay.classList.add("onboarding-spell-preview");
      this.overlay.inert = false;
      await waitForLayoutStability();
      dialog.querySelector(".app-dialog__body")?.scrollTo(0, 0);
      this.nextBtn.focus({ preventScroll: true });
    }

    closeTabletopSpellPreview() {
      this.isInternalTourAction = true;
      try {
        this.tabletopSpellPreviewDialog?.querySelector(".app-dialog__close")?.click();
      } finally {
        this.isInternalTourAction = false;
      }
      this.tabletopSpellPreviewDialog = null;
      this.overlay.classList.remove("onboarding-spell-preview");
    }

    selectResourceTab(tab) {
      if (!tab || tab.getAttribute("aria-selected") === "true") return;
      this.isInternalTourAction = true;
      try {
        this.runWithBackgroundElementUnlocked(tab, button => button.click());
      } finally {
        this.isInternalTourAction = false;
      }
    }

    prepareTabletopResourceStep() {
      this.previousResourceTab = document.querySelector('.tabletop-resource-tabs [aria-selected="true"]');
      this.selectResourceTab(document.getElementById("tabletop-resource-tab-rest"));
      this.overlay.classList.add("onboarding-resource-step");
      // Short pages cannot otherwise scroll the rows to the top on phones.
      if (window.matchMedia("(max-width: 600px)").matches) {
        this.setAppBarHidden(true);
        const spacer = document.createElement("div");
        spacer.setAttribute("aria-hidden", "true");
        spacer.style.height = `${window.innerHeight}px`;
        document.getElementById("tabletop-panel-resources")?.append(spacer);
        this.tabletopResourceSpacer = spacer;
      }
    }

    cleanupTabletopResourceStep() {
      if (this.tabletopResourceSpacer) this.setAppBarHidden(false);
      this.tabletopResourceSpacer?.remove();
      this.tabletopResourceSpacer = null;
      this.selectResourceTab(this.previousResourceTab);
      this.previousResourceTab = null;
      this.overlay.classList.remove("onboarding-resource-step");
    }

    // 教學只切換範例說明，不接上角色的擲骰、資源或偏好設定。
    openTabletopActionPreview() {
      const example = (mode, key, description) => {
        const option = window.ActionPanel.getOptions(mode).find(item => item.key === key);
        return { label: option.label, description: description || option.description };
      };
      const dodge = window.getClassFeatureRules("rogue").find(feature => feature.id === "rogue-uncanny-dodge");
      const examples = {
        action: [
          example("basic", "attack", "你可以用武器攻擊，也可以徒手打擊。"),
          example("basic", "disengage", "撤離後，本回合的移動不會引發藉機攻擊。")
        ],
        bonus: [example("bonus", "drink-potion")],
        movement: [
          example("movement", "climbing", "沒有攀爬速度時，爬 1 格通常要花 10 呎移動力。"),
          example("movement", "long-jump", "力量值為 12 時，助跑至少 10 呎後，最多能跳 12 呎。跳躍也會消耗移動力。")
        ],
        reaction: [
          example("reaction", "opportunity-attack", "看得見的敵人自行走出你的觸及範圍前，你可以對它做一次近戰攻擊。"),
          { label: dodge.name, tag: `${window.getClassRules("rogue").name} ${dodge.level} 級`, description: "看得見的敵人命中你時，你可以讓這次攻擊的傷害減半（無條件捨去）。" }
        ]
      };
      const create = (tag, className, text) => {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text) element.textContent = text;
        return element;
      };
      const preview = create("div", "tabletop-action-layout");
      preview.id = "tabletop-tour-action-preview";
      const options = create("div", "tabletop-action-options");
      const description = create("div", "tabletop-action-description");
      const copy = create("div", "tabletop-action-description__copy");
      copy.setAttribute("aria-live", "polite");
      description.append(copy);
      preview.append(options, description);
      this.tabletopActionPreview = preview;
      const select = (selected, text, reposition = true) => {
        for (const button of options.children) {
          button.setAttribute("aria-pressed", String(button === selected));
          button.classList.toggle("is-selected", button === selected);
        }
        copy.textContent = text;
        if (reposition) this.renderStep({ refreshInteractionRoots: false, ensureFocus: false });
      };
      window.TabletopActions.setOnboardingPreview((mode, panel) => {
        const switching = preview.isConnected;
        panel.prepend(preview);
        const entries = examples[mode];
        options.replaceChildren(...entries.map(({ label, tag, description }) => {
          const button = create("button", "tabletop-action-option");
          button.type = "button";
          button.append(create("span", "", label));
          if (tag) button.append(create("span", "tabletop-source-tag", tag));
          button.addEventListener("click", () => select(button, description));
          return button;
        }));
        select(options.firstElementChild, entries[0].description, switching);
      });
      // Short pages cannot otherwise scroll 可用選項 to the top.
      const spacer = document.createElement("div");
      spacer.setAttribute("aria-hidden", "true");
      spacer.style.height = `${window.innerHeight}px`;
      document.getElementById("tabletop-panel-actions")?.append(spacer);
      this.tabletopActionSpacer = spacer;
      this.setAppBarHidden(true);
    }

    closeTabletopActionPreview() {
      if (!this.tabletopActionPreview) return;
      this.tabletopActionSpacer?.remove();
      this.tabletopActionSpacer = null;
      this.tabletopActionPreview?.remove();
      this.tabletopActionPreview = null;
      window.TabletopActions.setOnboardingPreview(null);
      this.setAppBarHidden(false);
    }

    // Elements of a CSS grid sharing the first `count` row positions.
    getFirstGridRows(elements, count) {
      const visible = Array.from(elements).filter(isElementVisible);
      const tops = [...new Set(visible.map(element => Math.round(element.getBoundingClientRect().top)))]
        .sort((a, b) => a - b);
      const lastTop = tops[Math.min(count, tops.length) - 1];
      return visible.filter(element => Math.round(element.getBoundingClientRect().top) <= lastTop);
    }

    startTabletop() {
      return this.start(0, "tabletop");
    }

    // 單張提示（kind "tip"）：遮罩變暗、亮起 getTargets() 回傳的元素（最多四個），卡片只有一段文字和確認按鈕。
    // 「知道了」或 Esc 只收起；點亮著的元素先收起，再交給 onTargetClick。
    // 不切分頁、不捲回頂端、不暫停自動存檔，收起後焦點回到開啟前的位置。已有導覽或提示進行中時不顯示，回傳 false。
    async showTip({ text = "", getTargets, confirmLabel = "知道了", onTargetClick, onClose, menu, trigger = document.activeElement } = {}) {
      if (menu) await waitForLayoutStability();
      const transitionId = this.beginTip({ text, getTargets, confirmLabel, onTargetClick, onClose, menu, trigger });
      if (!transitionId) return false;
      this.nextBtn.focus({ preventScroll: true });
      try {
        // 目標不在畫面裡時，捲到第一個目標在頂部選單下方。
        const rect = getUnionRect(this.tipOptions.targets());
        const header = document.querySelector(".tabs-shell")?.getBoundingClientRect().bottom || 0;
        if (!menu && rect && (rect.top < header + 16 || rect.bottom > window.innerHeight - 16)) {
          await this.animateScrollTo(window.scrollY + rect.top - Math.max(80, header + 16));
          await waitForLayoutStability();
        }
        this.lastTourScrollY = window.scrollY;
        if (!this.active || transitionId !== this.transitionId) return true;
        await this.renderStep();
      } finally {
        if (transitionId === this.transitionId) this.isTransitioning = false;
      }
      return true;
    }

    // 只移動聚光框，不顯示提示卡。選單由導覽開啟，最後的按鈕留給玩家操作。
    async guideToMenuButton(button, trigger, origin, onTargetClick) {
      const menu = document.getElementById("utility-menu");
      const toggle = document.getElementById("utility-menu-toggle");
      if (!menu?.contains(button) || !isElementVisible(toggle) || window.SHARE_MODE) return;
      let target = toggle;
      let preview;
      const originalScroll = menu.scrollTop;
      const transitionId = this.beginTip({
        menuGuide: true, menu, trigger, onTargetClick, getTargets: () => [target],
        onClose: hit => {
          preview?.remove();
          if (!hit) this.setAbilityMenuOpen(false);
          menu.scrollTop = originalScroll;
        }
      });
      if (!transitionId) return;
      const isCurrent = () => this.active && transitionId === this.transitionId;
      try {
        // AppDialog 在 onClose 返回後移除視窗，保留按鈕的外觀和位置直到聚光框離開。
        if (origin && !prefersReducedMotion()) {
          const { left, top, width, height } = origin.getBoundingClientRect();
          preview = origin.cloneNode(true);
          preview.inert = true;
          preview.setAttribute("aria-hidden", "true");
          preview.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${width}px;height:${height}px;pointer-events:none;`;
          this.overlay.prepend(preview);
          target = preview;
          await this.renderStep({ animate: false });
          await new Promise(resolve => window.setTimeout(resolve, 280));
          if (!isCurrent()) return;
          target = toggle;
        }
        await this.renderStep();
        if (!isCurrent()) return;
        preview?.remove();
        this.setAbilityMenuOpen(true);
        await Promise.all((menu.getAnimations?.() || []).map(animation => animation.finished.catch(() => {})));
        if (!isCurrent()) return;
        target = button;
        await this.renderStep();
        if (!isCurrent()) return;
        this.isTransitioning = false;
        this.refreshTourInteractionRoots();
        button.focus({ preventScroll: true });
      } catch (error) {
        if (isCurrent()) this.stop();
        throw error;
      }
    }

    beginTip({ text, getTargets, confirmLabel, onTargetClick, onClose, menu, trigger, menuGuide = false }) {
      if (this.active || !this.overlay || !this.tooltip) return false;
      const targets = () => (typeof getTargets === "function" ? getTargets() : []).filter(isElementVisible).slice(0, 4);
      if (!targets().length) return false;
      this.kind = "tip";
      this.tipOptions = { targets, confirmLabel, onTargetClick, onClose, menu, focus: trigger, menuGuide };
      const transitionId = ++this.transitionId;
      this.overlay.dataset.tourKind = menuGuide ? "menu-guide" : "tip";
      this.text.replaceChildren();
      this.renderedContentStep = null;
      this.renderedContentKey = null;
      this.resetHighlightState();
      this.tooltip.style.visibility = "hidden";
      this.maskPointerEvents = "";
      this.applyMasksForHoles([]);
      this.steps = [{
        title: "提示",
        text,
        placement: menu ? "top" : "bottom",
        // 一般提示在最後一個目標下方，選單的系統區靠底部，提示改放上方。
        tooltipHoleIndex: () => Math.max(0, this.activeHoles.length - 1),
        getHoles: () => targets().map(element => this.getHoleFromElements([element], 6)).filter(Boolean)
      }];
      this.currentIndex = 0;
      this.stepPhase = 0;
      this.abilityMenuGuideActive = false;
      this.tooltipDragPosition = null;
      this.activeHoles = [];
      this.autosaveSuspendedSnapshot = null;
      this.activeTabStorageSnapshot = null;
      this.active = true;
      this.isTransitioning = true;
      this.lockBackgroundInteraction();
      this.lockUserScroll();
      this.overlay.inert = false;
      this.overlay.style.display = "block";
      this.overlay.setAttribute("aria-hidden", "false");
      return transitionId;
    }

    getSteps() {
      return [
        {
          tab: "basic",
          title: "⚔️ 建立你的角色",
          text: () => this.stepPhase === 1 ? "點此查看職業、種族等詳情。"
            : "你的角色由三個選擇組成\n職業：你在冒險中的打法，例如揮劍、施法或潛行。\n背景：你冒險前的人生，會帶來一些技能和屬性加分。\n種族：你天生的血統，帶來特殊能力，例如能在黑暗中視物。\n\n選好後，移動速度、ＨＰ等數值會自動填好，不用自己計算。",
          highlights: () => this.stepPhase === 1 ? [] : ["職業", "背景", "種族"],
          placement: "bottom",
          tooltipHoleIndex: 1,
          getHoles: () => {
            if (this.stepPhase === 1) return [
              this.getHoleForSelector('.basic-pair-field--class .mini-stat-label--features', 8)
            ].filter(Boolean);
            return [
              this.getHoleForSelector(".basic-row--class-level", 8),
              this.getHoleForSelector(".basic-row--origin", 8)
            ].filter(Boolean);
          },
          beforePosition: async () => {
            this.prepareIdentityPreview();
            await this.animateScrollTo(0);
          },
          afterLeave: () => this.restoreIdentityPreview()
        },
        {
          tab: "basic",
          title: "🎲 決定角色屬性",
          text: "六項屬性代表角色的基本能力，並會影響攻擊、技能與各種檢定。\n\n你可以直接輸入屬性數值，也可以從右上角選單開啟決定屬性功能。",
          highlights: ["六項屬性", "決定屬性"],
          placement: "top",
          getHoles: () => {
            return [this.getHoleForSelector("#tab-basic .ability-grid", 8)].filter(Boolean);
          },
          // Hide the fixed tab bar so short screens can show the whole grid.
          beforePosition: async () => {
            this.prepareAbilityPreview();
            this.setAppBarHidden(true);
            await this.scrollElementIntoView(document.querySelector("#tab-basic .ability-grid"), 8);
          },
          afterLeave: () => {
            this.restoreAbilityPreview();
            this.setAppBarHidden(false);
          }
        },
        {
          tab: "basic",
          title: () => {
            if (this.stepPhase === 1) return "🎲 配置基礎屬性";
            if (this.stepPhase === 2) return "🎲 套用背景加值";
            return this.abilityMenuGuideActive ? "🎲 選擇屬性產生方式" : "🎲 選擇購點或擲骰";
          },
          text: () => {
            if (this.abilityMenuGuideActive) return "接下來，選擇角色的屬性產生方式。\n\n點擊決定屬性開始設定。";
            if (this.stepPhase === 1) {
              const steps = pointBuy.steps.map(({ range, cost }) => `升到 ${range}：每升 1 花 ${cost} 點`).join("\n");
              return `你有 ${pointBuy.budget} 點可以分配。每項屬性從 ${pointBuy.min} 開始，最高到 ${pointBuy.max}。\n\n${steps}\n\n剩餘點數顯示在下方，花費不能超過 ${pointBuy.budget} 點。`;
            }
            if (this.stepPhase === 2) {
              return "選擇背景後，將提供的屬性加值分配至角色屬性。\n\n確認所有數值後，點擊套用完成屬性設定。";
            }
            return `${pointBuy.budget} 點購點讓你自行分配屬性，角色能力較為穩定。\n\n屬性擲骰則具有較高的隨機性，通常在 DM 同意使用時採用。\n\n選擇適合目前遊戲的方式後，即可開始配置屬性。`;
          },
          highlights: () => {
            if (this.abilityMenuGuideActive) return ["決定屬性"];
            if (this.stepPhase === 1) return [`${pointBuy.budget} 點`, "剩餘點數"];
            if (this.stepPhase === 2) return ["背景", "套用"];
            return [`${pointBuy.budget} 點購點`, "屬性擲骰", "DM 同意"];
          },
          placement: () => this.abilityMenuGuideActive ? "bottom" : this.stepPhase > 0 ? "free-band" : "highlight-bottom-left",
          getHoles: () => {
            if (this.abilityMenuGuideActive) {
              return [
                this.getHoleForSelector("#utility-menu-toggle", 6),
                this.getHoleForSelector("#set-default-abilities", 6)
              ].filter(Boolean);
            }
            if (this.stepPhase === 1) return [this.getPointBuyBaseHole()].filter(Boolean);
            if (this.stepPhase > 0) {
              return this.getPointBuyTargetGroups(this.stepPhase)
                .map((elements) => this.getPointBuyHole(elements, 6))
                .filter(Boolean);
            }
            return [this.getHoleForSelector("#ability-choice-modal .ability-choice-card", 6)].filter(Boolean);
          },
          beforePosition: async () => {
            if (this.abilityMenuGuideActive) {
              const transitionId = this.transitionId;
              await this.animateScrollTo(0);
              if (!this.active || transitionId !== this.transitionId) return;
              this.setAbilityMenuOpen(true);
              const menu = document.getElementById("utility-menu");
              await Promise.all((menu?.getAnimations() || []).map(animation => animation.finished.catch(() => {})));
              if (!this.active || transitionId !== this.transitionId) return;
              document.getElementById("set-default-abilities")?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
              await waitForLayoutStability();
              return;
            }
            await this.openAbilityChoicePreview();
          },
          afterLeave: () => {
            if (this.abilityMenuGuideActive) this.setAbilityMenuOpen(false);
            this.abilityMenuGuideActive = false;
            this.closeAbilityChoicePreview();
            this.closePointBuyPreview();
          }
        },
        {
          tab: "equipment",
          title: "🛡️ 選擇武器與護甲",
          text: "選擇武器或護甲後，可展開「裝備詳情」查看傷害、防禦與相關特性。選單只列出「攜帶物品」裡有的武器與護甲。\n\n遇到不熟悉的規則名詞，可以直接點擊詳情中的名稱查看說明。",
          placement: "bottom",
          getHoles: () => [this.getHoleFromElements([
            document.querySelector("#tab-equipment .equipment-loadout-controls"),
            document.querySelector("#tab-equipment .equipment-loadout-summary")
          ], 8)].filter(Boolean),
          beforePosition: async () => {
            this.prepareEquipmentPreview();
            this.setAppBarHidden(true);
            await this.scrollElementIntoView(document.querySelector("#tab-equipment .equipment-loadout-controls"), 8);
          },
          afterLeave: () => {
            this.restoreEquipmentPreview();
            this.setAppBarHidden(false);
          }
        },
        {
          tab: "spells",
          title: "✨ 選擇與管理法術",
          text: "選好職業、等級、背景與種族（會施法時再選施法屬性）後，可按「準備法術」管理法術清單。",
          placement: "top",
          getHoles: () => [
            this.getHoleForSelector("#spells-tab-button", 6),
            this.getHoleForSelector("#spell-prepare", 6)
          ].filter(Boolean),
          beforeTab: () => this.ensureSpellPreview(),
          beforePosition: async () => {
            await this.animateScrollTo(0);
          }
        },
        {
          tab: "spells",
          title: "🔎 搜尋規則資料",
          text: "法術與裝備頁面都提供搜尋功能。\n\n輸入名稱或關鍵字即可快速找到相關規則內容。",
          placement: "search-controls-bottom",
          getHoles: () => [
            this.getHoleForSelector("#spell-tab-toolbar .spell-search-controls", 7),
            this.getHoleForSelector("#spell-search-fab", 7)
          ].filter(Boolean),
          beforeTab: () => this.ensureSpellPreview(),
          beforePosition: async () => {
            const transitionId = this.transitionId;
            await this.animateScrollTo(0);
            if (!this.active || transitionId !== this.transitionId) return;
            await this.openSpellSearchPreview();
          },
          afterLeave: () => this.closeSpellSearchPreview()
        }
      ];
    }

    async start(initialIndex = 0, kind = "sheet") {
      // The sheet tour's previews re-enable the share-locked identity selects; the tabletop tour leaves them alone.
      if (window.SHARE_MODE === true && kind === "sheet") return;
      if (this.active) this.stop({ resetView: false });
      this.kind = kind;
      this.transitionId++;
      this.tabletopViewSnapshot = kind === "tabletop" ? {
        mode: window.TabletopMode.getMode(),
        panel: window.TabletopMode.getPanel(),
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        focus: document.activeElement
      } : null;
      this.overlay.dataset.tourKind = kind;
      this.text.replaceChildren();
      this.renderedContentStep = null;
      this.renderedContentKey = null;
      this.resetHighlightState();
      this.tooltip.style.visibility = "hidden";
      this.applyMasksForHoles([]);
      this.steps = kind === "tabletop" ? this.getTabletopSteps() : this.getSteps();
      if (!this.steps.length) return;
      const targetIndex = Math.max(0, Math.min(initialIndex, this.steps.length - 1));
      this.currentIndex = -1;
      this.stepPhase = 0;
      this.tooltipDragPosition = null;
      this.activeHoles = [];
      this.lastTourScrollY = window.scrollY;
      this.autosaveSuspendedSnapshot = typeof autosaveSuspended === "boolean" ? autosaveSuspended : null;
      if (this.autosaveSuspendedSnapshot === false) window.flushPendingAutosave?.();
      if (this.autosaveSuspendedSnapshot !== null) autosaveSuspended = true;
      this.activeTabStorageSnapshot = kind === "sheet" ? {
        value: window.dndStorage?.getItem?.("activeTab") ?? null
      } : null;
      this.active = true;
      this.isTransitioning = false;
      document.documentElement.classList.toggle("onboarding-tabletop", kind === "tabletop");
      if (kind === "sheet") {
        this.captureSpellPreviewState();
        this.captureSearchState();
        // 數值頁最上面一框收合時，導覽期間先展開（只在畫面，不改裝置記住的收合狀態；結束時照記住的狀態）。
        window.MulticlassUI?.setTourExpanded?.(true);
      }
      this.lockBackgroundInteraction();
      this.lockUserScroll();
      this.overlay.inert = false;
      this.overlay.style.display = "block";
      this.overlay.setAttribute("aria-hidden", "false");
      this.nextBtn.focus({ preventScroll: true });
      await this.goTo(targetIndex);
    }

    async next() {
      if (!this.active || this.isTransitioning || this.identityDetailsOpen) return;
      if (this.kind === "tip") {
        this.stop();
        return;
      }
      if (this.kind === "sheet" && this.currentIndex === 0 && this.stepPhase === 0) {
        await this.showIdentityPhase(1);
        return;
      }
      if (this.kind === "sheet" && this.currentIndex === 1) {
        await this.goTo(2);
        return;
      }
      if (this.abilityMenuGuideActive) {
        await this.advanceAbilityMenuGuidance();
        return;
      }
      if (this.kind === "sheet" && this.currentIndex === 2 && this.stepPhase === 1) {
        await this.showPointBuyPhase(2);
        return;
      }
      if (this.currentIndex >= this.steps.length - 1) {
        this.stop({ completed: this.kind === "tabletop" });
        return;
      }
      await this.goTo(this.currentIndex + 1);
    }

    setAbilityMenuOpen(open) {
      const toggle = document.getElementById("utility-menu-toggle");
      if (!toggle || (toggle.getAttribute("aria-expanded") === "true") === open) return;
      this.isInternalTourAction = true;
      try {
        this.runWithBackgroundElementUnlocked(toggle, button => button.click());
      } finally {
        this.isInternalTourAction = false;
      }
    }

    async advanceAbilityMenuGuidance() {
      if (!this.active || !this.abilityMenuGuideActive || this.isTransitioning) return;
      const transitionId = this.transitionId;
      const isCurrent = () => this.active && transitionId === this.transitionId && this.currentIndex === 2;
      this.isTransitioning = true;
      try {
        await this.openAbilityChoicePreview();
        if (!isCurrent()) return;
        this.abilityMenuGuideActive = false;
        await this.renderStep();
      } finally {
        if (transitionId === this.transitionId) this.isTransitioning = false;
      }
    }

    async finishTourForAbilityRoll() {
      if (!this.active) return;
      this.stop({ resetView: false });
      document.getElementById("ability-choice-roll")?.click();
    }

    async confirmAbilityRollEntry(trigger) {
      if (window.demoTour) {
        await window.AppDialog.showMessage({ title: "屬性擲骰", message: `建立自己的角色後，就能使用屬性擲骰。示範角色可以先試試「${pointBuy.budget} 點購點」。`, confirmLabel: "繼續導覽", trigger });
        return;
      }
      if (this.quickBuildDecisionPending) return;
      this.quickBuildDecisionPending = true;
      try {
        const confirmed = await window.AppDialog?.requestDecision?.({
          title: "進入屬性擲骰",
          message: "要開始屬性擲骰嗎？進入後將結束本次認識角色卡導覽。",
          cancelLabel: "留在導覽",
          confirmLabel: "開始擲骰",
          trigger
        });
        if (confirmed) await this.finishTourForAbilityRoll();
      } finally {
        this.quickBuildDecisionPending = false;
      }
    }

    async prev() {
      if (!this.active || this.isTransitioning || this.identityDetailsOpen || this.kind === "tip") return;
      if (this.kind === "sheet" && this.currentIndex === 0 && this.stepPhase === 1) {
        await this.showIdentityPhase(0);
        return;
      }
      if (this.kind === "sheet" && this.currentIndex === 1) {
        await this.goTo(0, { phase: 1 });
        return;
      }
      if (this.kind === "sheet" && this.currentIndex === 2 && this.stepPhase === 2) {
        await this.showPointBuyPhase(1);
        return;
      }
      if (this.kind === "sheet" && this.currentIndex === 2 && this.stepPhase === 1) {
        this.closePointBuyPreview();
        this.stepPhase = 0;
        this.tooltipDragPosition = null;
        await this.openAbilityChoicePreview();
        await this.renderStep();
        return;
      }
      if (this.currentIndex <= 0) return;
      await this.goTo(this.currentIndex - 1);
    }

    async showIdentityPhase(phase) {
      const transitionId = ++this.transitionId;
      this.isTransitioning = true;
      this.stepPhase = phase;
      this.tooltipDragPosition = null;
      try {
        await this.renderStep();
      } finally {
        if (transitionId === this.transitionId) this.isTransitioning = false;
      }
    }

    // The card moves to the next phase's targets while the current spotlight
    // follows it, then the spotlight changes.
    async showPointBuyPhase(phase, { animateScroll = true } = {}) {
      const transitionId = ++this.transitionId;
      const isCurrent = () => this.active && transitionId === this.transitionId;
      this.isTransitioning = true;
      this.tooltipDragPosition = null;
      try {
        const card = document.querySelector("#point-buy-modal.open .point-buy-modal-card");
        const targetTop = this.measurePointBuyScrollTop(phase, card);
        if (card && Number.isFinite(targetTop)) {
          if (animateScroll) {
            await animateElementScrollTo(card, targetTop, SCROLL_DURATION, isCurrent, () => {
              if (isCurrent()) this.renderStep({ refreshInteractionRoots: false, ensureFocus: false, animate: false });
            });
          } else {
            card.scrollTop = targetTop;
          }
          if (!isCurrent()) return;
        }
        this.stepPhase = phase;
        this.setPointBuyFocusLayout(phase === 1);
        await this.renderStep();
      } finally {
        if (transitionId === this.transitionId) this.isTransitioning = false;
      }
    }

    // Measured in the layout the phase will show; the card scrolls in the full
    // layout and only switches when the spotlight does.
    measurePointBuyScrollTop(phase, card) {
      if (!card) return undefined;
      const scrollTop = card.scrollTop;
      this.setPointBuyFocusLayout(phase === 1);
      const targetTop = this.getPointBuyTutorialLayout(phase)?.idealScrollTop;
      this.setPointBuyFocusLayout(false);
      card.scrollTop = scrollTop;
      return targetTop;
    }

    // 4/8 only: display-only class, removed by every way of leaving the phase.
    setPointBuyFocusLayout(enabled) {
      document.getElementById("point-buy-modal")?.classList.toggle("onboarding-tour-point-buy-focus", enabled);
    }

    async goTo(index, { phase = 0 } = {}) {
      if (!this.active || this.isTransitioning || this.identityDetailsOpen) return;
      if (this.kind === "tabletop") return this.goToTabletop(index);
      const transitionId = ++this.transitionId;
      this.isTransitioning = true;
      const previousStep = this.steps[this.currentIndex];
      if (previousStep && typeof previousStep.afterLeave === "function") previousStep.afterLeave();

      this.currentIndex = index;
      this.abilityMenuGuideActive = index === 2;
      this.stepPhase = phase;
      this.tooltipDragPosition = null;
      this.activeHoles = [];
      this.lastTourScrollY = window.scrollY;
      const step = this.steps[index];
      try {
        if (typeof step.beforeTab === "function") step.beforeTab();
        this.showTab(step.tab);
        await waitForLayoutStability();
        // The tab's entrance animation shifts its content by a few pixels, so measure after it ends.
        const entrance = document.querySelector(".tab-content.active")?.getAnimations() || [];
        await Promise.all(entrance.map(animation => animation.finished.catch(() => {})));
        if (!this.active || transitionId !== this.transitionId) return;
        if (typeof step.beforePosition === "function") {
          await step.beforePosition();
          if (!this.active || transitionId !== this.transitionId) return;
          await waitForLayoutStability();
        }
        if (!this.active || transitionId !== this.transitionId) return;
        await this.renderStep();
      } catch (error) {
        if (this.active && transitionId === this.transitionId) {
          this.stop();
          window.AppDialog?.notify("暫時無法定位導覽內容，已回到原來畫面。請稍後重試。");
          console.warn("認識角卡導覽定位失敗：", error);
        }
      } finally {
        if (transitionId === this.transitionId) this.isTransitioning = false;
      }
    }

    async showTabletopMenuIntro() {
      const transitionId = this.transitionId;
      const isCurrent = () => this.active && transitionId === this.transitionId;
      this.setAbilityMenuOpen(false);
      this.tabletopMenuGuidePhase = "welcome";
      await this.renderStep();
      if (!isCurrent()) return;
      await this.animateScrollTo(0);
      await waitForLayoutStability();
      if (!isCurrent()) return;

      this.tabletopMenuGuidePhase = "toggle";
      if (!isElementVisible(document.getElementById("utility-menu-toggle"))) throw new Error("找不到工具選單");
      await this.renderStep();
      if (!isCurrent()) return;
      this.setAbilityMenuOpen(true);
      const menu = document.getElementById("utility-menu");
      await Promise.all((menu?.getAnimations() || []).map(animation => animation.finished.catch(() => {})));
      if (!isCurrent()) return;
      const button = document.getElementById("tabletop-mode-toggle");
      button?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      await waitForLayoutStability();
      if (!isCurrent()) return;
      if (!isElementVisible(button)) throw new Error("找不到跑團模式按鈕");
      this.tabletopMenuGuidePhase = "button";
      await this.renderStep();
    }

    async goToTabletop(index) {
      const transitionId = ++this.transitionId;
      this.isTransitioning = true;
      const previousStep = this.steps[this.currentIndex];
      if (previousStep && typeof previousStep.afterLeave === "function") previousStep.afterLeave();
      this.currentIndex = index;
      this.tooltipDragPosition = null;
      this.activeHoles = [];
      const step = this.steps[index];
      try {
        if (step.menuIntro) {
          await this.showTabletopMenuIntro();
          return;
        }
        window.TabletopMode.setMode("tabletop", { restoreScroll: false });
        window.TabletopMode.setPanel(step.tab, { persist: false, restoreScroll: false });
        await waitForLayoutStability();
        if (!this.active || transitionId !== this.transitionId) return;
        if (typeof step.beforePosition === "function") {
          await step.beforePosition();
          if (!this.active || transitionId !== this.transitionId) return;
          await waitForLayoutStability();
        }
        if (step.placement !== "center") {
          const target = document.querySelector(step.selector);
          if (!isElementVisible(target)) throw new Error("找不到導覽目標");
          const header = document.querySelector(".tabs-shell")?.getBoundingClientRect().bottom || 0;
          if (step.placement !== "spell-details-bottom") {
            const scrollTarget = step.getScrollTarget?.();
            await this.animateScrollTo(scrollTarget
              ? window.scrollY + scrollTarget.element.getBoundingClientRect().top - scrollTarget.offset
              : window.scrollY + target.getBoundingClientRect().top - Math.max(80, header + 16));
          }
          await waitForLayoutStability();
          if (!this.active || transitionId !== this.transitionId) return;
          if (!step.getHoles().some(hole => this.getVisibleHole(hole))) throw new Error("導覽目標不在可見範圍");
        }
        await this.renderStep();
        if (this.active && transitionId === this.transitionId) step.afterPresent?.();
      } catch (error) {
        if (this.active && transitionId === this.transitionId) {
          this.stop();
          window.AppDialog?.notify("暫時無法定位導覽內容，已回到原來畫面。請稍後重試。");
          console.warn("第一次上桌導覽定位失敗：", error);
        }
      } finally {
        if (transitionId === this.transitionId) this.isTransitioning = false;
      }
    }

    stop({ resetView = true, completed = false, tipTarget } = {}) {
      if (!this.active) return;
      this.transitionId++;
      window.MulticlassUI?.setTourExpanded?.(false);
      if (this.identityDetailsOpen) {
        // Close the dialog first so its inert snapshot cannot re-lock the page
        // after the tour restores the original background state.
        this.isInternalTourAction = true;
        try {
          const dialogs = Array.from(document.querySelectorAll(".app-dialog"));
          const parentIndex = dialogs.findIndex(dialog => dialog.id === "character-features-modal");
          if (parentIndex >= 0) dialogs.slice(parentIndex).reverse().forEach(dialog => {
            dialog.querySelector(".app-dialog__close")?.click();
          });
        } finally {
          this.isInternalTourAction = false;
        }
      }
      if (this.isDiceRollerOpen()) {
        // Same reason: the roller restores its own background snapshot on close.
        this.isInternalTourAction = true;
        try {
          document.getElementById("dice-roller-close")?.click();
        } finally {
          this.isInternalTourAction = false;
        }
      }
      const currentStep = this.steps[this.currentIndex];
      if (currentStep && typeof currentStep.afterLeave === "function") currentStep.afterLeave();
      this.restoreIdentityPreview();
      this.restoreAbilityPreview();
      this.restoreEquipmentPreview();
      this.restoreSpellPreviewState();
      this.closeTabletopSpellPreview();
      this.cleanupTabletopResourceStep();
      this.closeTabletopActionPreview();
      this.setAppBarHidden(false);
      document.documentElement.classList.remove("onboarding-tabletop");
      this.resetHighlightState();
      this.active = false;
      this.isTransitioning = false;
      this.currentIndex = -1;
      this.stepPhase = 0;
      this.tooltipDragPosition = null;
      this.activeHoles = [];
      this.lastTourScrollY = window.scrollY;
      if (this.tooltipDragPointerId !== null && this.tooltip?.hasPointerCapture?.(this.tooltipDragPointerId)) {
        this.tooltip.releasePointerCapture(this.tooltipDragPointerId);
      }
      this.tooltipDragPointerId = null;
      this.highlightDragState = null;
      this.suppressNextHighlightClick = false;
      if (this.tooltip) this.tooltip.style.cursor = "grab";
      if (this.autosaveSuspendedSnapshot !== null) autosaveSuspended = this.autosaveSuspendedSnapshot;
      this.autosaveSuspendedSnapshot = null;
      this.unlockUserScroll();
      this.unlockBackgroundInteraction();
      if (this.overlay) {
        if (this.overlay.contains(document.activeElement)) document.activeElement.blur();
        this.overlay.inert = true;
        this.overlay.style.display = "none";
        this.overlay.setAttribute("aria-hidden", "true");
      }

      if (this.kind === "tip") {
        // 單張提示不換頁、不捲動，焦點回到開啟提示前的位置。
        const { focus, onClose } = this.tipOptions || {};
        this.tipOptions = null;
        onClose?.(tipTarget);
        if (focus instanceof HTMLElement && focus.isConnected && isElementVisible(focus) && !focus.closest("[inert]")) {
          focus.focus({ preventScroll: true });
        }
      } else if (this.kind === "tabletop") {
        const snapshot = this.tabletopViewSnapshot;
        this.tabletopViewSnapshot = null;
        window.TabletopMode.setPanel(completed ? "overview" : snapshot.panel, { persist: false, restoreScroll: false });
        window.TabletopMode.setMode(completed ? "tabletop" : snapshot.mode, { restoreScroll: false });
        window.scrollTo(completed ? 0 : snapshot.scrollX, completed ? 0 : snapshot.scrollY);
        const originalFocus = snapshot.focus;
        const focus = completed ? document.getElementById("tabletop-tab-overview")
          : originalFocus?.isConnected && isElementVisible(originalFocus) && !originalFocus.closest("[inert]")
            ? originalFocus : document.getElementById("utility-menu-toggle");
        focus?.focus({ preventScroll: true });
      } else if (resetView) {
        this.showTab("basic");
        const transitionId = this.transitionId;
        requestAnimationFrame(() => {
          if (transitionId !== this.transitionId) return;
          window.scrollTo(0, 0);
          this.restoreSearchState();
          document.getElementById("basic-tab-button")?.focus({ preventScroll: true });
        });
      } else {
        this.restoreSearchState();
      }
      if (this.activeTabStorageSnapshot) {
        if (this.activeTabStorageSnapshot.value === null) window.dndStorage?.removeItem?.("activeTab");
        else window.dndStorage?.setItem?.("activeTab", this.activeTabStorageSnapshot.value);
      }
      this.activeTabStorageSnapshot = null;
      if (window.demoTour && this.kind !== "tip") location.replace(window.demoTour.homeUrl);
    }

    // Display-only class; nothing is stored, so a reload always shows the bar again.
    setAppBarHidden(hidden) {
      document.documentElement.classList.toggle("onboarding-app-bar-hidden", hidden);
    }

    showTab(tab) {
      const tabButton = document.querySelector(`.tab-button[onclick*="'${tab}'"]`);
      if (typeof window.showTab === "function") window.showTab(tab, tabButton || undefined, { persist: false });
    }

    async scrollElementIntoView(element, extraOffset = TAB_HEADER_OFFSET) {
      if (!element) return;
      const targetY = window.scrollY + element.getBoundingClientRect().top - extraOffset;
      await this.animateScrollTo(targetY);
    }

    animateScrollTo(targetY) {
      const transitionId = this.transitionId;
      return animateWindowScrollTo(targetY, SCROLL_DURATION, () => transitionId === this.transitionId);
    }

    captureRestrictedSelect(select, allowedValues, { allowEmpty = true } = {}) {
      if (!select) return null;
      const allowed = new Set([...(allowEmpty ? [""] : []), ...allowedValues]);
      const snapshot = {
        element: select,
        value: select.value,
        disabled: select.disabled,
        options: Array.from(select.options).map((option) => ({
          option,
          hidden: option.hidden,
          disabled: option.disabled
        }))
      };
      snapshot.options.forEach(({ option }) => {
        const permitted = allowed.has(option.value);
        option.hidden = !permitted;
        option.disabled = !permitted;
      });
      select.disabled = false;
      if (!allowed.has(select.value)) select.value = allowEmpty ? "" : allowedValues[0];
      return snapshot;
    }

    restoreRestrictedSelect(snapshot) {
      if (!snapshot?.element) return;
      snapshot.options.forEach(({ option, hidden, disabled }) => {
        option.hidden = hidden;
        option.disabled = disabled;
      });
      snapshot.element.disabled = snapshot.disabled;
      snapshot.element.value = snapshot.value;
    }

    prepareIdentityPreview() {
      if (this.identityPreviewSnapshot) return;
      this.identityPreviewSnapshot = [
        this.captureRestrictedSelect(document.getElementById("class"), ["barbarian", "bard", "cleric"]),
        this.captureRestrictedSelect(document.getElementById("level"), ["1", "2", "3"]),
        this.captureRestrictedSelect(document.getElementById("background"), getStandardBackgroundValues()),
        this.captureRestrictedSelect(document.getElementById("race"), ["dwarf", "human", "halfling"])
      ].filter(Boolean);
    }

    restoreIdentityPreview() {
      this.identityPreviewSnapshot?.forEach((snapshot) => this.restoreRestrictedSelect(snapshot));
      this.identityPreviewSnapshot = null;
    }

    prepareAbilityPreview() {
      if (this.abilityPreviewSnapshot) return;
      this.abilityPreviewSnapshot = ["str", "dex", "con", "int", "wis", "cha"]
        .map((id) => document.getElementById(id))
        .filter(Boolean)
        .map((element) => ({
          element,
          value: element.value,
          disabled: element.disabled,
          readOnly: element.readOnly
        }));
      this.abilityPreviewSnapshot.forEach(({ element }) => {
        element.disabled = false;
        element.readOnly = false;
      });
    }

    restoreAbilityPreview() {
      const snapshot = this.abilityPreviewSnapshot;
      if (!snapshot) return;
      snapshot.forEach(({ element, value, disabled, readOnly }) => {
        const changed = element.value !== value;
        element.value = value;
        element.disabled = disabled;
        element.readOnly = readOnly;
        if (changed) element.dispatchEvent(new Event("input", { bubbles: true }));
      });
      this.abilityPreviewSnapshot = null;
    }

    setTourSelectGroups(select, groups) {
      if (!select) return;
      select.replaceChildren();
      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = "-- 請選擇 --";
      select.appendChild(placeholder);
      groups.forEach(({ label, values }) => {
        const parent = label ? document.createElement("optgroup") : select;
        if (label) parent.label = label;
        values.forEach((value) => {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = value;
          parent.appendChild(option);
        });
        if (label) select.appendChild(parent);
      });
      select.value = "";
      select.disabled = false;
    }

    prepareEquipmentPreview() {
      if (this.equipmentPreviewSnapshot) return;
      const selects = ["mainHand", "offHand", "armor"]
        .map((id) => document.getElementById(id))
        .filter(Boolean);
      const details = document.getElementById("equipment-loadout-details");
      this.equipmentPreviewSnapshot = {
        selects: selects.map((element) => ({
          element,
          html: element.innerHTML,
          value: element.value,
          disabled: element.disabled
        })),
        alternateMainToggle: document.getElementById("offHandAsMain"),
        alternateMainChecked: document.getElementById("offHandAsMain")?.checked === true,
        details,
        detailsOpen: details?.open === true,
        summary: document.querySelector("#tab-equipment .equipment-loadout-summary"),
        summaryHtml: document.querySelector("#tab-equipment .equipment-loadout-summary")?.innerHTML || ""
      };
      if (details) details.open = true;
      if (this.equipmentPreviewSnapshot.alternateMainToggle) {
        this.equipmentPreviewSnapshot.alternateMainToggle.checked = false;
        window.updateOffHandRolePresentation?.();
      }
      this.setTourSelectGroups(document.getElementById("mainHand"), [
        { label: "單手軍用近戰武器", values: ["戰斧", "連枷", "長劍"] }
      ]);
      this.setTourSelectGroups(document.getElementById("offHand"), [
        { label: "單手簡易近戰武器", values: ["短棒", "匕首", "手斧"] },
        { label: "盾牌", values: ["盾牌"] }
      ]);
      this.setTourSelectGroups(document.getElementById("armor"), [
        { label: "輕甲", values: ["布甲"] },
        { label: "中甲", values: ["獸皮甲"] },
        { label: "重甲", values: ["環甲"] }
      ]);
      this.refreshEquipmentPreviewOutputs();
    }

    refreshEquipmentPreviewOutputs() {
      window.updateEquipmentLoadoutSummary?.();
      window.updateACDisplay?.();
      window.updateSpeedDisplay?.();
      window.populateHandAttacks?.();
    }

    restoreEquipmentPreview() {
      const snapshot = this.equipmentPreviewSnapshot;
      if (!snapshot) return;
      snapshot.selects.forEach(({ element, html, value, disabled }) => {
        element.innerHTML = html;
        element.value = value;
        element.disabled = disabled;
      });
      if (snapshot.alternateMainToggle) {
        snapshot.alternateMainToggle.checked = snapshot.alternateMainChecked;
        window.updateOffHandRolePresentation?.();
      }
      this.refreshEquipmentPreviewOutputs();
      if (snapshot.summary && typeof window.updateEquipmentLoadoutSummary !== "function") {
        snapshot.summary.innerHTML = snapshot.summaryHtml;
      }
      if (snapshot.details) snapshot.details.open = snapshot.detailsOpen;
      this.equipmentPreviewSnapshot = null;
    }

    captureSpellPreviewState() {
      if (this.spellPreviewSnapshot) return;
      const spellTabButton = document.getElementById("spells-tab-button");
      const spellTab = document.getElementById("tab-spells");
      const toolbar = document.getElementById("spell-tab-toolbar");
      const management = document.getElementById("spell-slot-management-wrap");
      const noSlots = document.getElementById("no-spell-slots-message");
      this.spellPreviewSnapshot = {
        spellTabButtonDisplay: spellTabButton?.style.display || "",
        spellTabDisplay: spellTab?.style.display || "",
        toolbarClassName: toolbar?.className || "",
        managementClassName: management?.className || "",
        noSlotsClassName: noSlots?.className || "",
        slotRows: [1, 2, 3].map((ring) => {
          const row = document.getElementById(`spellslot${ring}-row`);
          return {
            element: row,
            display: row?.style.display || "",
            boxes: Array.from(row?.querySelectorAll("input[type='checkbox']") || []).map((box) => ({
              element: box,
              display: box.style.display,
              disabled: box.disabled
            }))
          };
        })
      };
    }

    captureSearchState() {
      if (this.searchStateSnapshot) return;
      this.searchStateSnapshot = [
        {
          type: "spell",
          inputId: "spell-search",
          resultsId: "spell-search-results",
          value: document.getElementById("spell-search")?.value || "",
          resultsVisible: !document.getElementById("spell-search-results")?.classList.contains("is-hidden")
        },
        {
          type: "equipment",
          inputId: "equipment-search",
          resultsId: "equipment-search-results",
          value: document.getElementById("equipment-search")?.value || "",
          resultsVisible: !document.getElementById("equipment-search-results")?.classList.contains("is-hidden")
        }
      ];
    }

    restoreSearchState() {
      if (!this.searchStateSnapshot) return;
      this.searchStateSnapshot.forEach(({ type, inputId, resultsId, value, resultsVisible }) => {
        const input = document.getElementById(inputId);
        const results = document.getElementById(resultsId);
        if (input) input.value = value;
        if (type === "spell") {
          if (resultsVisible && value.trim() && typeof window.searchAllSpells === "function") {
            window.searchAllSpells();
          } else {
            window.clearSpellSearchResults?.();
          }
          return;
        }
        if (resultsVisible && value.trim() && typeof window.applyEquipmentFilter === "function") {
          window.prepareEquipmentSearch?.();
          window.applyEquipmentFilter();
        } else {
          document.getElementById("equipment-search-clear")?.classList.toggle("is-hidden", !value);
          document.getElementById("equipment-search-count")?.replaceChildren();
          results?.classList.add("is-hidden");
          document.getElementById("equipment-search-summary")?.replaceChildren();
          document.getElementById("equipment-search-result-list")?.replaceChildren();
        }
      });
      this.searchStateSnapshot = null;
    }

    ensureSpellPreview() {
      this.captureSpellPreviewState();
      const spellTabButton = document.getElementById("spells-tab-button");
      const spellTab = document.getElementById("tab-spells");
      if (spellTabButton) spellTabButton.style.display = "";
      if (spellTab) spellTab.style.display = "";
      document.getElementById("spell-slot-management-wrap")?.classList.remove("is-hidden");
      document.getElementById("no-spell-slots-message")?.classList.add("is-hidden");
      [1, 2, 3].forEach((ring) => {
        const row = document.getElementById(`spellslot${ring}-row`);
        if (row) row.style.display = "";
        row?.querySelectorAll("input[type='checkbox']:not(.spell-slot-placeholder)").forEach((box) => {
          box.style.display = "";
          box.disabled = false;
        });
      });
    }

    restoreSpellPreviewState() {
      const snapshot = this.spellPreviewSnapshot;
      if (!snapshot) return;
      const spellTabButton = document.getElementById("spells-tab-button");
      const spellTab = document.getElementById("tab-spells");
      const toolbar = document.getElementById("spell-tab-toolbar");
      const management = document.getElementById("spell-slot-management-wrap");
      const noSlots = document.getElementById("no-spell-slots-message");
      if (spellTabButton) spellTabButton.style.display = snapshot.spellTabButtonDisplay;
      if (spellTab) spellTab.style.display = snapshot.spellTabDisplay;
      if (toolbar) toolbar.className = snapshot.toolbarClassName;
      if (management) management.className = snapshot.managementClassName;
      if (noSlots) noSlots.className = snapshot.noSlotsClassName;
      snapshot.slotRows.forEach(({ element, display, boxes }) => {
        if (element) element.style.display = display;
        boxes.forEach(({ element: box, display: boxDisplay, disabled }) => {
          box.style.display = boxDisplay;
          box.disabled = disabled;
        });
      });
      this.spellPreviewSnapshot = null;
    }

    async openAbilityChoicePreview() {
      const modal = document.getElementById("ability-choice-modal");
      if (modal?.classList.contains("open")) return;
      this.isInternalTourAction = true;
      try {
        this.runWithBackgroundElementUnlocked(document.getElementById("set-default-abilities"), (button) => button.click());
        await waitForLayoutStability();
      } finally {
        this.isInternalTourAction = false;
      }
      this.refreshTourInteractionRoots();
    }

    closeAbilityChoicePreview() {
      const modal = document.getElementById("ability-choice-modal");
      if (!modal?.classList.contains("open")) return;
      this.isInternalTourAction = true;
      try {
        this.runWithBackgroundElementUnlocked(document.getElementById("ability-choice-close"), (button) => button.click());
      } finally {
        this.isInternalTourAction = false;
      }
    }

    async enterPointBuyTutorial() {
      if (!this.active || this.kind !== "sheet" || this.currentIndex !== 2) return;
      this.preparePointBuyPreview();
      await waitForLayoutStability();
      if (!this.active || this.currentIndex !== 2) return;
      await this.showPointBuyPhase(1, { animateScroll: false });
    }

    // Demo only: the tour never applies the point buy, and leaving restores the
    // background choices and scroll position the next opening starts from.
    preparePointBuyPreview() {
      const modal = document.getElementById("point-buy-modal");
      const card = modal?.querySelector(".point-buy-modal-card");
      const select = document.getElementById("point-buy-background");
      if (this.pointBuyPreviewSnapshot || !modal?.classList.contains("open") || !card || !select) return;
      this.pointBuyPreviewSnapshot = {
        scrollTop: card.scrollTop,
        select: this.captureRestrictedSelect(select, ["soldier", "criminal"], { allowEmpty: false })
      };
      modal.classList.add("onboarding-tour-point-buy");
      select.value = "soldier";
      this.isInternalTourAction = true;
      try {
        select.dispatchEvent(new Event("change", { bubbles: true }));
      } finally {
        this.isInternalTourAction = false;
      }
    }

    restorePointBuyPreview() {
      this.setPointBuyFocusLayout(false);
      const snapshot = this.pointBuyPreviewSnapshot;
      this.pointBuyPreviewSnapshot = null;
      this.pointBuyScrollLocked = false;
      if (!snapshot) return;
      const modal = document.getElementById("point-buy-modal");
      modal?.classList.remove("onboarding-tour-point-buy");
      const card = modal?.querySelector(".point-buy-modal-card");
      if (card) card.scrollTop = snapshot.scrollTop;
      this.restoreRestrictedSelect(snapshot.select);
    }

    closePointBuyPreview() {
      this.restorePointBuyPreview();
      const modal = document.getElementById("point-buy-modal");
      if (!modal?.classList.contains("open")) return;
      this.isInternalTourAction = true;
      modal.classList.add("onboarding-tour-preview");
      try {
        this.runWithBackgroundElementUnlocked(document.getElementById("point-buy-close"), (button) => button.click());
      } finally {
        modal.classList.remove("onboarding-tour-preview");
        this.isInternalTourAction = false;
      }
    }

    async openSpellSearchPreview() {
      const toolbar = document.getElementById("spell-tab-toolbar");
      if (toolbar?.classList.contains("is-hidden")) {
        this.isInternalTourAction = true;
        try {
          this.runWithBackgroundElementUnlocked(document.getElementById("spell-search-fab"), (button) => button.click());
          this.spellSearchPreviewOpened = true;
        } finally {
          this.isInternalTourAction = false;
        }
      }
      this.prepareSpellSearchControls();
      await waitForLayoutStability();
    }

    prepareSpellSearchControls() {
      if (this.spellSearchControlSnapshot) return;
      const controls = Array.from(document.querySelectorAll(
        "#spell-tab-toolbar input, #spell-tab-toolbar button"
      ));
      this.spellSearchControlSnapshot = controls.map((element) => ({
        element,
        disabled: element.disabled,
        readOnly: "readOnly" in element ? element.readOnly : undefined
      }));
      this.spellSearchControlSnapshot.forEach(({ element }) => {
        if (element instanceof HTMLInputElement) element.readOnly = true;
        if (element instanceof HTMLButtonElement) element.disabled = true;
      });
    }

    restoreSpellSearchControls() {
      this.spellSearchControlSnapshot?.forEach(({ element, disabled, readOnly }) => {
        element.disabled = disabled;
        if (readOnly !== undefined) element.readOnly = readOnly;
      });
      this.spellSearchControlSnapshot = null;
    }

    closeSpellSearchPreview() {
      const toolbar = document.getElementById("spell-tab-toolbar");
      this.restoreSpellSearchControls();
      if (this.spellSearchPreviewOpened && toolbar && !toolbar.classList.contains("is-hidden")) {
        this.isInternalTourAction = true;
        try {
          this.runWithBackgroundElementUnlocked(document.getElementById("spell-search-fab"), (button) => button.click());
        } finally {
          this.isInternalTourAction = false;
        }
      }
      this.spellSearchPreviewOpened = false;
    }

    getBodyChildForElement(element) {
      let current = element;
      while (current?.parentElement && current.parentElement !== document.body) current = current.parentElement;
      return current?.parentElement === document.body ? current : null;
    }

    runWithBackgroundElementUnlocked(element, action) {
      if (!element || typeof action !== "function") return;
      const bodyChild = this.getBodyChildForElement(element);
      if (!bodyChild) {
        action(element);
        return;
      }
      const wasInert = bodyChild.inert;
      bodyChild.inert = false;
      try {
        action(element);
      } finally {
        bodyChild.inert = wasInert;
      }
    }

    openIdentityDetails(trigger) {
      if (!this.active || this.isTransitioning || this.identityDetailsOpen) return;
      const transitionId = this.transitionId;
      this.identityDetailsOpen = true;
      this.restoreIdentityPreview();
      this.restoreSpellPreviewState();
      if (this.autosaveSuspendedSnapshot !== null) autosaveSuspended = this.autosaveSuspendedSnapshot;
      this.cancelPresentation();
      this.overlay.style.display = "none";
      this.unlockUserScroll();
      const resume = () => {
        this.identityDetailsOpen = false;
        if (!this.active || transitionId !== this.transitionId) return;
        if (this.autosaveSuspendedSnapshot === false) window.flushPendingAutosave?.();
        if (this.autosaveSuspendedSnapshot !== null) autosaveSuspended = true;
        this.captureSpellPreviewState();
        this.prepareIdentityPreview();
        this.lockUserScroll();
        this.overlay.style.display = "block";
        // AppDialog restores its background and focus before we reposition.
        requestAnimationFrame(() => {
          if (this.active && transitionId === this.transitionId) this.renderStep({ animate: false });
        });
      };
      try {
        if (!window.openCharacterFeatures?.("class", trigger, { onClose: resume })) resume();
      } catch (error) {
        resume();
        console.warn("無法開啟導覽中的角色能力：", error);
        window.AppDialog?.notify("暫時無法開啟角色能力，請稍後重試。");
      }
    }

    getAllowedTourElements() {
      if (!this.active || (this.tipOptions?.menuGuide && this.isTransitioning)) return [];
      if (this.kind === "tip") return this.tipOptions?.targets() || [];
      if (this.abilityMenuGuideActive) return [document.getElementById("set-default-abilities")].filter(Boolean);
      if (this.kind === "tabletop") {
        if (this.tabletopActionPreview) return [
          ...document.querySelectorAll(".tabletop-action-tabs [role=tab]:not([hidden])"),
          ...this.tabletopActionPreview.querySelectorAll("button")
        ];
        const rollSelector = this.steps[this.currentIndex]?.rollSelector;
        if (!rollSelector || !window.DiceRoller?.isEnabled?.()) return [];
        return [
          ...Array.from(document.querySelectorAll(`${rollSelector} .tabletop-inline-roll`))
            .filter((button) => !button.disabled && isElementVisible(button) && this.isElementInActiveHole(button)),
          this.getTourDiceButton()
        ].filter(Boolean);
      }
      if (this.currentIndex === 0) {
        if (this.stepPhase === 1) return [
          document.querySelector('.basic-pair-field--class .mini-stat-label--features')
        ].filter(Boolean);
        return ["class", "level", "background", "race"]
          .map((id) => document.getElementById(id))
          .filter(Boolean);
      }
      if (this.currentIndex === 1 && this.stepPhase === 0) {
        return ["str", "dex", "con", "int", "wis", "cha"]
          .map((id) => document.getElementById(id))
          .filter((element) => element && isElementVisible(element));
      }
      if (this.currentIndex === 2) {
        if (this.stepPhase === 1) {
          return [
            document.getElementById("point-buy-rows"),
            document.getElementById("point-buy-reset")
          ].filter((element) => element && isElementVisible(element));
        }
        if (this.stepPhase === 2) {
          return [
            document.getElementById("point-buy-background"),
            ...document.querySelectorAll('#point-buy-rows .point-buy-row[data-ability="dex"] .point-buy-control-group--bonus button')
          ].filter((element) => element && isElementVisible(element));
        }
        return [
          document.getElementById("ability-choice-point-buy"),
          document.getElementById("ability-choice-roll")
        ]
          .filter((element) => element && isElementVisible(element));
      }
      if (this.currentIndex === 3 && this.equipmentPreviewSnapshot) {
        return ["mainHand", "offHand", "armor"]
          .map((id) => document.getElementById(id))
          .filter(Boolean);
      }
      return [];
    }

    isAllowedTourInteraction(target) {
      if (!(target instanceof Element)) return false;
      if (this.tooltip?.contains(target)) return true;
      if (target.closest(".app-dialog:not([data-tour-spell-preview])")) return true;
      return this.getAllowedTourElements().some((element) => element === target || element.contains(target));
    }

    getEventViewportPoint(event) {
      const touch = event.touches?.[0] || event.changedTouches?.[0];
      const clientX = touch?.clientX ?? event.clientX;
      const clientY = touch?.clientY ?? event.clientY;
      if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
      return { x: clientX, y: clientY };
    }

    isPointBuyTutorialPhase() {
      return this.active && this.kind === "sheet" && this.currentIndex === 2 && this.stepPhase > 0 && !this.abilityMenuGuideActive;
    }

    isPointBuyScrollLocked() {
      return this.pointBuyScrollLocked && this.isPointBuyTutorialPhase();
    }

    getPointBuyTargetGroups(phase) {
      const row = (ability) => document.querySelector(`#point-buy-rows .point-buy-row[data-ability="${ability}"]`);
      if (phase === 1) return [[
        document.querySelector("#point-buy-modal .point-buy-table-head"),
        row("str"),
        row("dex"),
        // Next to the rows only in the focus layout; outside it the spotlight leaves the line out.
        document.querySelector("#point-buy-modal.onboarding-tour-point-buy-focus .point-buy-summary")
      ]];
      if (phase === 2) return [
        [document.querySelector("#point-buy-modal .point-buy-background"), document.getElementById("point-buy-hint")],
        [row("dex")?.querySelector(".point-buy-control-group--bonus")]
      ];
      return [];
    }

    // Measures the phase as if its first target were scrolled to the top of the
    // card; the result does not depend on where the card is scrolled now.
    getPointBuyTutorialLayout(phase = this.stepPhase) {
      const card = document.querySelector("#point-buy-modal.open .point-buy-modal-card");
      const holes = this.getPointBuyTargetGroups(phase).map((elements) => this.getHoleFromElements(elements, 6));
      if (!card || !holes.length || holes.some((hole) => !hole)) return null;
      const cardRect = card.getBoundingClientRect();
      const maxScroll = Math.max(0, card.scrollHeight - card.clientHeight);
      const idealScrollTop = Math.round(Math.max(0, Math.min(maxScroll, card.scrollTop + holes[0].top - cardRect.top - 8)));
      const shift = card.scrollTop - idealScrollTop;
      const idealHoles = holes.map((hole) => ({ ...hole, top: hole.top + shift, bottom: hole.bottom + shift }));
      const visibleTop = Math.max(0, cardRect.top);
      const visibleBottom = Math.min(window.innerHeight, cardRect.bottom);
      const tooltipSpace = (this.tooltip?.offsetHeight || 0) + 20;
      const fits = idealHoles.every((hole) => hole.top >= visibleTop - 1 && hole.bottom <= visibleBottom + 1)
        && this.getTooltipBands(idealHoles).some((band) => band.bottom - band.top >= tooltipSpace);
      return { card, idealScrollTop, fits };
    }

    getPointBuyTutorialScrollContainer(event) {
      if (!this.isPointBuyTutorialPhase() || this.isPointBuyScrollLocked()) return null;
      if (this.tooltip?.contains(event.target)) return null;
      const container = document.querySelector("#point-buy-modal.open .point-buy-modal-card");
      const point = this.getEventViewportPoint(event);
      if (!container || !point) return null;
      const rect = container.getBoundingClientRect();
      return point.x >= rect.left
        && point.x <= rect.right
        && point.y >= rect.top
        && point.y <= rect.bottom
        ? container
        : null;
    }

    isEventInsideActiveHole(event) {
      if (this.tooltip?.contains(event.target)) return false;
      const point = this.getEventViewportPoint(event);
      if (!point) return false;
      return this.activeHoles.some((hole) => (
        point.x >= hole.left
        && point.x <= hole.right
        && point.y >= hole.top
        && point.y <= hole.bottom
      ));
    }

    // Partly highlighted sections only accept the controls left undimmed.
    isElementInActiveHole(element) {
      const rect = element.getBoundingClientRect();
      const x = (rect.left + rect.right) / 2;
      const y = (rect.top + rect.bottom) / 2;
      return this.activeHoles.some((hole) => x >= hole.left && x <= hole.right && y >= hole.top && y <= hole.bottom);
    }

    getHighlightScrollTarget(eventTarget, clientX, clientY) {
      const candidates = [];
      if (eventTarget instanceof Element) candidates.push(eventTarget);
      document.elementsFromPoint(clientX, clientY).forEach((element) => {
        if (!candidates.includes(element)) candidates.push(element);
      });
      for (const candidate of candidates) {
        if (this.overlay?.contains(candidate)) continue;
        let current = candidate;
        while (current && current !== document.body && current !== document.documentElement) {
          const style = getComputedStyle(current);
          if (/(auto|scroll)/.test(style.overflowY) && current.scrollHeight > current.clientHeight + 1) {
            return current;
          }
          current = current.parentElement;
        }
      }
      return window;
    }

    moveHighlightDrag(clientY) {
      const state = this.highlightDragState;
      if (!state || !Number.isFinite(clientY)) return false;
      const totalDistance = Math.abs(clientY - state.startY);
      if (!state.moved && totalDistance < 6) return false;
      state.moved = true;
      const scrollDelta = state.lastY - clientY;
      state.lastY = clientY;
      if (!scrollDelta) return true;
      if (state.scrollTarget === window) {
        window.scrollBy(0, scrollDelta);
      } else {
        state.scrollTarget.scrollTop += scrollDelta;
      }
      return true;
    }

    getHighlightInteractionRoots() {
      const roots = new Set();
      this.backgroundInertSnapshot?.forEach(({ element }) => {
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const intersectsHighlight = this.activeHoles.some((hole) => (
          rect.right > hole.left
          && rect.left < hole.right
          && rect.bottom > hole.top
          && rect.top < hole.bottom
        ));
        if (intersectsHighlight) roots.add(element);
      });
      this.activeHoles.forEach((hole) => {
        const insetX = Math.min(4, Math.max(0, (hole.right - hole.left) / 2));
        const insetY = Math.min(4, Math.max(0, (hole.bottom - hole.top) / 2));
        const points = [
          [(hole.left + hole.right) / 2, (hole.top + hole.bottom) / 2],
          [hole.left + insetX, hole.top + insetY],
          [hole.right - insetX, hole.bottom - insetY]
        ];
        points.forEach(([x, y]) => {
          document.elementsFromPoint(x, y).forEach((element) => {
            if (this.overlay?.contains(element)) return;
            const root = this.getBodyChildForElement(element);
            if (root) roots.add(root);
          });
        });
      });
      return roots;
    }

    refreshTourInteractionRoots() {
      if (!this.backgroundInertSnapshot || this.isDiceRollerOpen()) return;
      this.backgroundInertSnapshot.forEach(({ element }) => {
        element.inert = true;
      });
      const roots = new Set(this.getAllowedTourElements()
        .map((element) => this.getBodyChildForElement(element))
        .filter(Boolean));
      this.getHighlightInteractionRoots().forEach((element) => roots.add(element));
      roots.forEach((element) => {
        element.inert = false;
      });
    }

    handleTourPointerDownCapture(event) {
      if (!this.active || this.isInternalTourAction || this.identityDetailsOpen || this.isDiceRollerOpen()) return;
      if (event.target instanceof Element && event.target.closest("#app-toast")) return;
      this.suppressTooltipDragClick = false;
      if (this.tipOptions?.menu && !this.tipOptions.menu.contains(event.target)) {
        // 工具選單會在收到外部 pointerdown 時關閉。保留它，等提示確認或退出時再關。
        event.stopImmediatePropagation();
        return;
      }
      if (this.abilityMenuGuideActive || (this.kind === "tabletop" && this.steps[this.currentIndex]?.menuIntro)) {
        if (this.tooltip?.contains(event.target)) this.handleTooltipPointerDown(event);
        // Keep the menu open when tapping the guide or its backdrop.
        // Do not cancel the pointer default: touch still needs its following click.
        event.stopImmediatePropagation();
        return;
      }
      if (this.kind === "tabletop" && this.tooltip?.contains(event.target)) return;
      const pointBuyScrollContainer = event.pointerType !== "mouse"
        ? this.getPointBuyTutorialScrollContainer(event)
        : null;
      if (event.pointerType !== "mouse" && !this.isPointBuyScrollLocked()
        && (pointBuyScrollContainer || this.isEventInsideActiveHole(event))) {
        this.highlightDragState = {
          pointerId: event.pointerId,
          startY: event.clientY,
          lastY: event.clientY,
          moved: false,
          scrollTarget: pointBuyScrollContainer
            || this.getHighlightScrollTarget(event.target, event.clientX, event.clientY)
        };
        return;
      }
      if (this.isAllowedTourInteraction(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }

    handleTourClickCapture(event) {
      if (!this.active || this.isInternalTourAction || this.identityDetailsOpen || this.isDiceRollerOpen()) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest("#app-toast")) return;
      if (this.suppressTooltipDragClick) {
        this.suppressTooltipDragClick = false;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (this.abilityMenuGuideActive && !target.closest(".tour-btn-row button, .app-dialog")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (target.closest("#set-default-abilities")) this.advanceAbilityMenuGuidance();
        return;
      }
      if (this.suppressNextHighlightClick) {
        this.suppressNextHighlightClick = false;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (this.tooltip?.contains(target)) return;
      if (this.kind === "tip") {
        // 點亮著的元素：先收起提示，再交給 onTargetClick（原本的點擊不執行，避免重複開啟）。
        const hit = this.getAllowedTourElements().find((element) => element.contains(target));
        if (this.tipOptions?.menu && hit && !this.tipOptions.onTargetClick) {
          // 恢復正常選單事件，讓這次點擊直接交給原按鈕。
          this.stop({ tipTarget: hit });
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!hit) {
          if (this.tipOptions?.menuGuide && target.closest(".tour-mask")) this.stop();
          return;
        }
        const onTargetClick = this.tipOptions?.onTargetClick;
        this.stop();
        onTargetClick?.(hit);
        return;
      }
      if (this.kind === "tabletop") {
        if (this.getAllowedTourElements().some((element) => element.contains(target))) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }

      if (this.currentIndex === 0 && this.stepPhase === 1 && target.closest('.basic-pair-field--class .mini-stat-label--features')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.openIdentityDetails(target.closest("[data-character-features-tab]"));
        return;
      }

      if (this.currentIndex === 2 && target.closest("#ability-choice-roll")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.confirmAbilityRollEntry(target.closest("#ability-choice-roll"));
        return;
      }

      if (this.currentIndex === 2 && this.stepPhase === 0 && target.closest("#ability-choice-point-buy")) {
        window.setTimeout(() => this.enterPointBuyTutorial(), 0);
        return;
      }

      if (!this.isAllowedTourInteraction(target)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }

    handleTourFormEventCapture(event) {
      if (!this.active || this.isInternalTourAction || this.identityDetailsOpen || this.isDiceRollerOpen()) return;
      const target = event.target;
      if (!(target instanceof HTMLSelectElement) || !this.isAllowedTourInteraction(target)) return;
      if (this.currentIndex === 2 && target.id === "point-buy-background") return;
      event.stopImmediatePropagation();
      if (event.type !== "change") return;
      if (this.currentIndex === 3 && this.equipmentPreviewSnapshot) {
        this.refreshEquipmentPreviewOutputs();
        this.renderStep();
        return;
      }
    }

    lockBackgroundInteraction() {
      if (this.backgroundInertSnapshot) return;
      this.backgroundInertSnapshot = Array.from(document.body.children)
        .filter((element) => element !== this.overlay && element.id !== "app-toast")
        .map((element) => ({ element, inert: element.inert }));
      this.backgroundInertSnapshot.forEach(({ element }) => {
        element.inert = true;
      });
      this.refreshTourInteractionRoots();
      if (this.tooltip) {
        this.tooltip.setAttribute("aria-modal", "true");
        this.tooltip.setAttribute("aria-labelledby", "tour-step-title");
        this.tooltip.setAttribute("aria-describedby", "tour-step-text");
      }
    }

    unlockBackgroundInteraction() {
      this.backgroundInertSnapshot?.forEach(({ element, inert }) => {
        element.inert = inert;
      });
      this.backgroundInertSnapshot = null;
    }

    getHoleForSelector(selector, padding = 8) {
      return this.getHoleFromElements(Array.from(document.querySelectorAll(selector)), padding);
    }

    getHoleFromElements(elements, padding = 8) {
      const rect = getUnionRect(elements.filter(Boolean));
      if (!rect) return null;
      return {
        left: rect.left - padding,
        top: rect.top - padding,
        right: rect.right + padding,
        bottom: rect.bottom + padding
      };
    }

    // Hugs rendered text lines instead of full-width block boxes.
    getTextHole(elements, padding = 6) {
      const rects = elements.filter(isElementVisible).flatMap((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return Array.from(range.getClientRects());
      }).filter((rect) => rect.width > 0 && rect.height > 0);
      if (!rects.length) return null;
      return {
        left: Math.min(...rects.map((rect) => rect.left)) - padding,
        top: Math.min(...rects.map((rect) => rect.top)) - padding,
        right: Math.max(...rects.map((rect) => rect.right)) + padding,
        bottom: Math.max(...rects.map((rect) => rect.bottom)) + padding
      };
    }

    // 4/8 frames the base-value column: up to its ▲ buttons, or the points line if that is wider.
    getPointBuyBaseHole() {
      const padding = 6;
      const hole = this.getPointBuyHole(this.getPointBuyTargetGroups(1)[0], padding);
      const content = getUnionRect(Array.from(document.querySelectorAll(
        '#point-buy-rows [data-action="base-inc"], #point-buy-modal.onboarding-tour-point-buy-focus .point-buy-summary > span'
      )));
      return hole && content ? { ...hole, right: Math.min(hole.right, content.right + padding) } : hole;
    }

    getPointBuyHole(elements, padding = 8) {
      const hole = this.getHoleFromElements(elements, padding);
      const scrollContainer = document.querySelector("#point-buy-modal .point-buy-modal-card");
      if (!hole || !scrollContainer) return hole;
      const clip = scrollContainer.getBoundingClientRect();
      const clipped = {
        left: Math.max(hole.left, clip.left),
        top: Math.max(hole.top, clip.top),
        right: Math.min(hole.right, clip.right),
        bottom: Math.min(hole.bottom, clip.bottom)
      };
      if (clipped.right <= clipped.left || clipped.bottom <= clipped.top) return null;
      return clipped;
    }

    getVisibleHole(hole) {
      if (!hole) return null;
      const visibleHole = {
        left: Math.max(0, hole.left),
        top: Math.max(0, hole.top),
        right: Math.min(window.innerWidth, hole.right),
        bottom: Math.min(window.innerHeight, hole.bottom)
      };
      if (visibleHole.right <= visibleHole.left || visibleHole.bottom <= visibleHole.top) return null;
      return visibleHole;
    }

    getStepValue(step, key, fallback) {
      const value = step?.[key];
      if (typeof value === "function") return value();
      return value ?? fallback;
    }

    renderStepText(step) {
      const content = this.getStepValue(step, "text", "");
      const highlights = this.getStepValue(step, "highlights", []);
      if (!Array.isArray(highlights) || !highlights.length) {
        this.text.textContent = content;
        return;
      }

      const actions = this.getStepValue(step, "textActions", {});
      const fragment = document.createDocumentFragment();
      let offset = 0;
      highlights.forEach((word) => {
        const index = content.indexOf(word, offset);
        if (index < 0) return;
        fragment.append(document.createTextNode(content.slice(offset, index)));
        const action = actions[word];
        const strong = document.createElement(action ? "button" : "strong");
        strong.className = action ? "tour-step-emphasis tour-step-action" : "tour-step-emphasis";
        strong.textContent = word;
        if (action) {
          strong.type = "button";
          strong.addEventListener("click", action);
        }
        fragment.append(strong);
        offset = index + word.length;
      });
      fragment.append(document.createTextNode(content.slice(offset)));
      this.text.replaceChildren(fragment);
    }

    async renderStep({ refreshInteractionRoots = true, ensureFocus = true, animate = true } = {}) {
      // The open dice roller owns focus and the background lock until it closes.
      if (!this.active || this.identityDetailsOpen || this.isDiceRollerOpen()) return;
      const step = this.steps[this.currentIndex];
      if (!step) return;
      this.cancelPresentation();
      if (this.tipOptions?.menuGuide) {
        const [target] = this.tipOptions.targets();
        if (!target) return this.stop();
        if (this.tipOptions.menu.contains(target)) {
          target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        }
        const hole = this.getVisibleHole(this.getHoleFromElements([target], 4));
        if (!hole) return this.stop();
        this.activeHoles = [hole];
        return this.presentStep(this.activeHoles, null, null, animate, MENU_GUIDE_DURATION);
      }
      const previousPosition = this.hasPresentedStep ? {
        left: parseFloat(this.tooltip.style.left) || 0,
        top: parseFloat(this.tooltip.style.top) || 0
      } : null;
      const holes = (typeof step.getHoles === "function" ? step.getHoles() : [])
        .map((hole) => this.getVisibleHole(hole))
        .filter(Boolean)
        .slice(0, this.kind === "tip" ? 4 : 2);
      const visibleHoles = holes;
      const allowStepTwoControls = this.kind === "sheet" && this.currentIndex === 1;
      this.maskPointerEvents = allowStepTwoControls ? "none" : "";
      this.activeHoles = visibleHoles;

      this.title.textContent = this.getStepValue(step, "title", "");
      const contentKey = `${this.kind}:${this.currentIndex}:${this.stepPhase}:${this.abilityMenuGuideActive}`;
      const contentChanged = this.renderedContentStep !== step || this.renderedContentKey !== contentKey;
      if (contentChanged) {
        this.renderStepText(step);
        this.text.scrollTop = 0;
        if (this.kind === "tabletop" && step.examples) {
          const details = document.createElement("details");
          const summary = document.createElement("summary");
          summary.textContent = "查看更多範例";
          details.appendChild(summary);
          [
            "探索：「我檢查雕像後方，看看是否藏有機關。」",
            "社交：「我拿出貨單，試著讓守衛相信我們是商人。」",
            "戰鬥：「我靠近哥布林，拔出長劍攻擊。」"
          ].forEach(example => {
            const paragraph = document.createElement("p");
            paragraph.textContent = example;
            details.appendChild(paragraph);
          });
          this.text.appendChild(details);
          details.addEventListener("toggle", () => {
            if (this.active && this.kind === "tabletop") this.renderStep({ ensureFocus: false });
          });
        }
        this.renderedContentStep = step;
        this.renderedContentKey = contentKey;
      }
      const progressIndex = this.kind === "sheet"
        ? this.currentIndex < 2 ? this.currentIndex + 1
          : this.currentIndex === 2 ? this.abilityMenuGuideActive ? 2 : this.stepPhase + 3
            : this.currentIndex + 3
        : this.currentIndex + 1;
      const progressTotal = this.kind === "sheet" ? 8 : this.steps.length;
      this.progress.textContent = `${progressIndex}/${progressTotal}`;
      this.progress.setAttribute("aria-label", `導覽進度：第 ${progressIndex} 步，共 ${progressTotal} 步`);
      this.prevBtn.disabled = this.currentIndex === 0 && this.stepPhase === 0;
      // 單張提示沒有進度與上一步。
      this.progress.hidden = this.kind === "tip";
      this.prevBtn.hidden = this.kind === "tip";
      this.skipBtn.hidden = this.kind !== "tabletop" && this.currentIndex === this.steps.length - 1;
      this.skipBtn.textContent = this.kind === "tabletop" ? "關閉" : "跳過";
      this.nextBtn.textContent = this.getNextButtonText();
      this.tooltip.style.display = "";
      this.tooltip.style.maxHeight = "";
      this.tooltip.style.overflowY = "";

      const placement = this.getStepValue(step, "placement", "bottom");
      this.tooltip.style.cursor = this.tooltipDragPointerId === null ? "grab" : "grabbing";
      const tooltipHole = visibleHoles[this.getStepValue(step, "tooltipHoleIndex", this.abilityMenuGuideActive ? 1 : 0)] || visibleHoles[0];
      if (this.isPointBuyTutorialPhase()) this.pointBuyScrollLocked = Boolean(this.getPointBuyTutorialLayout()?.fits);
      // Re-renders of the same guidance keep the window where it is when possible.
      const previousTop = contentChanged ? null : previousPosition?.top ?? null;
      if (tooltipHole) this.positionTooltip(tooltipHole, placement, visibleHoles, previousTop);
      else this.positionTooltipWithoutHighlight();
      const diceHole = this.getDiceButtonHole();
      if (diceHole) {
        // 短螢幕讓內文捲動，盡量保留上方的練習目標與下方的導覽按鈕。
        const rect = this.tooltip.getBoundingClientRect();
        const available = this.getDiceClearanceTop(rect.left, rect.width, diceHole) - rect.top;
        if (available < rect.height) this.tooltip.style.maxHeight = `${Math.max(135, available)}px`;
      }
      this.applyTooltipDragPosition();
      const position = {
        left: parseFloat(this.tooltip.style.left),
        top: parseFloat(this.tooltip.style.top)
      };
      this.tooltip.style.visibility = "";
      // Fade in once on entry; keep brightness constant between steps.
      if (!previousPosition && animate && !prefersReducedMotion()) {
        this.tooltipRevealAnimation = this.tooltip.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: PRESENTATION_DURATION, easing: "ease-out"
        });
      }
      // Only overflowing guidance claims vertical touch scrolling from the drag.
      this.text.classList.toggle("is-scrollable", this.text.scrollHeight > this.text.clientHeight + 1);
      if (refreshInteractionRoots) this.refreshTourInteractionRoots();
      if (ensureFocus) this.ensureTourFocus();
      this.lastTourScrollY = window.scrollY;
      await this.presentStep(visibleHoles, position, previousPosition, animate);
    }

    cancelPresentation() {
      if (this.presentationFrame !== null) cancelAnimationFrame(this.presentationFrame);
      this.presentationFrame = null;
      this.presentationResolve?.();
      this.presentationResolve = null;
    }

    presentStep(holes, position, previousPosition, animate, duration = PRESENTATION_DURATION) {
      const previousHoles = this.presentedHoles;
      const collapse = hole => ({
        left: (hole.left + hole.right) / 2, right: (hole.left + hole.right) / 2,
        top: (hole.top + hole.bottom) / 2, bottom: (hole.top + hole.bottom) / 2
      });
      const count = Math.max(previousHoles.length, holes.length);
      const from = Array.from({ length: count }, (_, i) => previousHoles[i] || collapse(holes[i]));
      const to = Array.from({ length: count }, (_, i) => holes[i] || collapse(previousHoles[i]));
      const startPosition = previousPosition || position;
      const diceHole = this.getDiceButtonHole();
      const maskOnlyHoles = diceHole ? [diceHole] : [];
      const tooltipRect = diceHole && this.tooltip.getBoundingClientRect();
      const paint = progress => {
        const lerp = (a, b) => a + (b - a) * progress;
        const currentHoles = progress === 1 ? holes : from.map((hole, i) => ({
          left: lerp(hole.left, to[i].left), right: lerp(hole.right, to[i].right),
          top: lerp(hole.top, to[i].top), bottom: lerp(hole.bottom, to[i].bottom)
        }));
        this.presentedHoles = currentHoles;
        this.applyMasksForHoles([...currentHoles, ...maskOnlyHoles]);
        this.focusRings.forEach((ring, i) => this.setFocusRing(ring, currentHoles[i]));
        if (position && this.tooltipDragPointerId === null && !this.tooltipDragPosition) {
          const left = lerp(startPosition.left, position.left);
          const top = lerp(startPosition.top, position.top);
          const limit = tooltipRect ? this.getDiceClearanceTop(left, tooltipRect.width, diceHole) - tooltipRect.height : Infinity;
          this.tooltip.style.left = `${left}px`;
          this.tooltip.style.top = `${Math.min(top, limit)}px`;
        }
      };
      this.hasPresentedStep = true;
      if (!animate || prefersReducedMotion()) {
        paint(1);
        return Promise.resolve();
      }
      paint(0);
      return new Promise(resolve => {
        this.presentationResolve = resolve;
        const startedAt = performance.now();
        const tick = now => {
          const progress = Math.min(1, (now - startedAt) / duration);
          paint(progress * progress * (3 - 2 * progress));
          if (progress < 1) this.presentationFrame = requestAnimationFrame(tick);
          else {
            this.presentationFrame = null;
            this.presentationResolve = null;
            resolve();
          }
        };
        this.presentationFrame = requestAnimationFrame(tick);
      });
    }

    getNextButtonText() {
      if (this.kind === "tip") return this.tipOptions?.confirmLabel || "知道了";
      if (this.abilityMenuGuideActive) return "開啟決定屬性";
      if (window.demoTour && this.currentIndex === this.steps.length - 1) return "回到選角頁面";
      if (this.kind === "tabletop") return this.currentIndex === this.steps.length - 1 ? "開始使用跑團模式" : "下一步";
      if (this.currentIndex === this.steps.length - 1) return "導覽完成";
      // 「下一步」會推進進度數字；同一進度內的分段改用「繼續」。
      if (this.currentIndex === 0 && this.stepPhase === 0) return "繼續";
      if (this.currentIndex === 1) return "繼續";
      return "下一步";
    }

    resetHighlightState() {
      this.cancelPresentation();
      this.tooltipRevealAnimation?.cancel();
      this.tooltipRevealAnimation = null;
      this.presentedHoles = [];
      this.hasPresentedStep = false;
      this.masks.forEach(mask => { mask.style.display = "none"; });
      this.focusRings.forEach((ring) => {
        if (!ring) return;
        ring.style.cssText = "display:none;left:0;top:0;width:0;height:0;pointer-events:none;";
      });
    }

    applyMasksForHoles(holes) {
      // Paint the complement of the holes in disjoint horizontal bands. Unlike
      // switching between horizontal/vertical splits, this stays continuous
      // when moving spotlights overlap or a second spotlight appears/disappears.
      // All bands share one clip path: separate elements leave light seams
      // along their shared edges on scaled displays.
      const visible = holes.map(hole => this.getVisibleHole(hole)).filter(Boolean);
      const edges = [...new Set([0, window.innerHeight, ...visible.flatMap(hole => [hole.top, hole.bottom])])]
        .sort((a, b) => a - b);
      const bands = [];
      const place = (left, top, right, bottom) => {
        if (right <= left || bottom <= top) return;
        bands.push(`M${left} ${top}H${right}V${bottom}H${left}Z`);
      };
      for (let i = 0; i < edges.length - 1; i++) {
        const top = edges[i];
        const bottom = edges[i + 1];
        const openings = visible.filter(hole => hole.top < bottom && hole.bottom > top)
          .sort((a, b) => a.left - b.left);
        let left = 0;
        openings.forEach(hole => {
          place(left, top, hole.left, bottom);
          left = Math.max(left, hole.right);
        });
        place(left, top, window.innerWidth, bottom);
      }
      const [mask, ...unused] = this.masks;
      unused.forEach(extra => { extra.style.display = "none"; });
      if (!mask) return holes;
      if (!bands.length) {
        mask.style.display = "none";
        return holes;
      }
      mask.style.cssText = `display:block;left:0;top:0;width:${window.innerWidth}px;height:${window.innerHeight}px;`
        + `transition:none;clip-path:path("${bands.join("")}");`;
      mask.style.pointerEvents = this.maskPointerEvents || "";
      return holes;
    }

    setFocusRing(ring, hole) {
      if (!ring || !hole || hole.right <= hole.left || hole.bottom <= hole.top) {
        if (ring) ring.style.display = "none";
        return;
      }
      ring.style.cssText = `display:block;left:${hole.left}px;top:${hole.top}px;width:${Math.max(0, hole.right - hole.left)}px;height:${Math.max(0, hole.bottom - hole.top)}px;pointer-events:none;transition:none;`;
    }

    positionTooltipWithoutHighlight() {
      const margin = 10;
      const width = Math.min(360, window.innerWidth - margin * 2);
      this.tooltip.style.width = `${width}px`;
      this.tooltip.style.left = `${Math.max(margin, Math.floor((window.innerWidth - width) / 2))}px`;
      const height = this.tooltip.offsetHeight || 170;
      this.tooltip.style.top = `${Math.max(margin, Math.floor((window.innerHeight - height) / 2))}px`;
    }

    // Free vertical bands around the highlights, labelled by where they sit.
    getTooltipBands(holes) {
      const sorted = holes.slice().sort((a, b) => a.top - b.top);
      const bands = [];
      let top = 0;
      sorted.forEach((hole, index) => {
        bands.push({ top, bottom: hole.top, kind: index === 0 ? "above" : "between" });
        top = Math.max(top, hole.bottom);
      });
      bands.push({ top, bottom: window.innerHeight, kind: "below" });
      return bands.filter((band) => band.bottom > band.top);
    }

    positionTooltipInFreeBand(holes, previousTop) {
      const margin = 10;
      const height = this.tooltip.offsetHeight || 170;
      const bands = this.getTooltipBands(holes);
      const fitting = bands.filter((band) => band.bottom - band.top >= height + margin * 2);
      const clampToBand = (band, top) => Math.min(Math.max(top, band.top + margin), band.bottom - margin - height);
      let top;
      if (fitting.length && previousTop !== null) {
        top = fitting
          .map((band) => clampToBand(band, previousTop))
          .reduce((best, candidate) => Math.abs(candidate - previousTop) < Math.abs(best - previousTop) ? candidate : best);
      } else if (fitting.length) {
        const band = ["between", "below", "above"].map((kind) => fitting.find((item) => item.kind === kind)).find(Boolean);
        top = band.kind === "above" ? band.bottom - margin - height : band.top + margin;
      } else {
        const band = bands.reduce((best, item) => item.bottom - item.top > best.bottom - best.top ? item : best, bands[0]);
        top = band ? band.top + margin : margin;
      }
      this.tooltip.style.top = `${this.clampTooltipPosition(0, top).top}px`;
    }

    positionTooltip(hole, placement, holes = [], previousTop = null) {
      const margin = 10;
      const width = Math.min(360, window.innerWidth - margin * 2);
      this.tooltip.style.width = `${width}px`;
      const height = this.tooltip.offsetHeight || 170;
      this.tooltip.style.left = `${Math.min(window.innerWidth - width - margin, Math.max(margin, hole.left))}px`;

      if (placement === "search-controls-bottom") {
        const bottom = Math.max(...holes.map(target => target.bottom), hole.bottom);
        this.tooltip.style.top = `${bottom + margin}px`;
        this.tooltip.style.maxHeight = `${Math.max(0, window.innerHeight - bottom - margin * 2)}px`;
        this.tooltip.style.overflowY = "auto";
        return;
      }

      if (placement === "action-corner") {
        // 短螢幕讓說明內文捲動，保留範例與導覽按鈕的操作空間。
        const available = window.innerHeight - hole.bottom - margin * 2;
        this.tooltip.style.maxHeight = `${Math.max(135, available)}px`;
        this.tooltip.style.top = `${this.clampTooltipPosition(hole.left, hole.bottom + margin).top}px`;
        return;
      }

      if (placement === "holes-bottom") {
        const bottom = Math.max(...holes.map(target => target.bottom), hole.bottom);
        const position = this.clampTooltipPosition(hole.left, bottom + margin);
        this.tooltip.style.left = `${position.left}px`;
        this.tooltip.style.top = `${position.top}px`;
        return;
      }

      if (placement === "spell-details-bottom") {
        const position = this.clampTooltipPosition(hole.left, hole.bottom + margin);
        this.tooltip.style.left = `${position.left}px`;
        this.tooltip.style.top = `${position.top}px`;
        return;
      }

      if (placement === "highlight-bottom-left") {
        const position = this.clampTooltipPosition(hole.right - width, hole.bottom + margin);
        this.tooltip.style.left = `${position.left}px`;
        this.tooltip.style.top = `${position.top}px`;
        return;
      }

      if (placement === "free-band") {
        this.positionTooltipInFreeBand(holes, previousTop);
        return;
      }

      let top = placement === "top" ? hole.top - height - margin : hole.bottom + margin;
      if (top + height > window.innerHeight - margin) top = hole.top - height - margin;
      if (top < margin) top = Math.min(window.innerHeight - height - margin, hole.bottom + margin);
      this.tooltip.style.top = `${Math.max(margin, top)}px`;
    }

    clampTooltipPosition(left, top) {
      const margin = 10;
      const width = this.tooltip?.offsetWidth || 0;
      const height = this.tooltip?.offsetHeight || 0;
      return {
        left: Math.min(Math.max(margin, left), Math.max(margin, window.innerWidth - width - margin)),
        top: Math.min(Math.max(margin, top), Math.max(margin, window.innerHeight - height - margin))
      };
    }

    // Dragging may push up to 75% past the left, right or bottom edge, but the
    // heading never leaves the top, so the rest can always be dragged back.
    clampDraggedTooltipPosition(left, top) {
      const width = this.tooltip?.offsetWidth || 0;
      const height = this.tooltip?.offsetHeight || 0;
      const minTop = 10 + (parseFloat(getComputedStyle(this.overlay).paddingTop) || 0);
      const x = Math.min(Math.max(-width * 0.75, left), window.innerWidth - width * 0.25);
      const limit = this.getDiceClearanceTop(x, width, this.getDiceButtonHole()) - height;
      const maxTop = Math.min(limit, window.innerHeight - height * 0.25);
      return { left: x, top: Math.max(minTop, Math.min(top, maxTop)) };
    }

    isScrollableTourText(target) {
      const text = target instanceof Element ? target.closest("#tour-step-text") : null;
      return Boolean(text) && text.scrollHeight > text.clientHeight + 1;
    }

    applyTooltipDragPosition() {
      if (!this.tooltipDragPosition || !this.tooltip) return;
      const position = this.clampDraggedTooltipPosition(this.tooltipDragPosition.left, this.tooltipDragPosition.top);
      this.tooltipDragPosition = position;
      this.tooltip.style.left = `${position.left}px`;
      this.tooltip.style.top = `${position.top}px`;
    }

    handleTooltipPointerDown(event) {
      if (!this.active || !this.tooltip || event.button !== 0) return;
      // Any non-control part drags the window; long guidance keeps touch scrolling.
      if (event.target instanceof Element && event.target.closest("button, summary, a, input, select, textarea")) return;
      if (event.pointerType !== "mouse" && this.isScrollableTourText(event.target)) return;
      const rect = this.tooltip.getBoundingClientRect();
      this.tooltipDragPointerId = event.pointerId;
      this.tooltipDragStartPoint = { x: event.clientX, y: event.clientY };
      this.tooltipDragMoved = false;
      this.tooltipDragOffset = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      this.tooltip.setPointerCapture?.(event.pointerId);
      this.tooltip.style.cursor = "grabbing";
      event.preventDefault();
    }

    handleTooltipPointerMove(event) {
      if (!this.active || this.tooltipDragPointerId !== event.pointerId || !this.tooltip) return;
      // A slightly unsteady tap is not a drag.
      if (!this.tooltipDragMoved
        && Math.hypot(event.clientX - this.tooltipDragStartPoint.x, event.clientY - this.tooltipDragStartPoint.y) < 4) return;
      this.tooltipDragMoved = true;
      const position = this.clampDraggedTooltipPosition(
        event.clientX - this.tooltipDragOffset.x,
        event.clientY - this.tooltipDragOffset.y
      );
      this.tooltipDragPosition = position;
      this.tooltip.style.left = `${position.left}px`;
      this.tooltip.style.top = `${position.top}px`;
      event.preventDefault();
    }

    handleTooltipPointerUp(event) {
      if (this.highlightDragState?.pointerId === event.pointerId) {
        if (this.highlightDragState.moved) {
          this.suppressNextHighlightClick = true;
          window.setTimeout(() => {
            this.suppressNextHighlightClick = false;
          }, 120);
        }
        this.highlightDragState = null;
      }
      if (this.tooltipDragPointerId !== event.pointerId) return;
      if (this.abilityMenuGuideActive && this.tooltipDragMoved) this.suppressTooltipDragClick = true;
      if (this.tooltip?.hasPointerCapture?.(event.pointerId)) this.tooltip.releasePointerCapture(event.pointerId);
      this.tooltipDragPointerId = null;
      if (this.tooltip) this.tooltip.style.cursor = "grab";
    }

    handleResize() {
      if (!this.active) return;
      requestAnimationFrame(() => {
        if (!this.active || (this.isTransitioning && this.presentationFrame === null)) return;
        if (this.tabletopActionPreview) {
          const target = this.steps[this.currentIndex].getScrollTarget();
          window.scrollBy(0, target.element.getBoundingClientRect().top - target.offset);
        }
        // A size that now fits both targets snaps back to the locked layout.
        if (this.isPointBuyTutorialPhase()) {
          const layout = this.getPointBuyTutorialLayout();
          if (layout?.fits) layout.card.scrollTop = layout.idealScrollTop;
        }
        this.renderStep({ animate: false });
      });
    }

    handleScroll() {
      if (!this.active || this.isTransitioning || this.scrollRenderPending) return;
      this.scrollRenderPending = true;
      requestAnimationFrame(() => {
        this.scrollRenderPending = false;
        if (!this.active || this.isTransitioning) return;
        const scrollDelta = window.scrollY - this.lastTourScrollY;
        this.lastTourScrollY = window.scrollY;
        this.keepHighlightedTargetsReachable(scrollDelta);
        this.lastTourScrollY = window.scrollY;
        this.renderStep({ refreshInteractionRoots: false, ensureFocus: false, animate: false });
      });
    }

    handlePointBuyScroll() {
      if (this.isTransitioning || !this.isPointBuyTutorialPhase() || this.pointBuyScrollRenderPending) return;
      this.pointBuyScrollRenderPending = true;
      requestAnimationFrame(() => {
        this.pointBuyScrollRenderPending = false;
        if (this.isTransitioning || !this.isPointBuyTutorialPhase()) return;
        this.renderStep({ refreshInteractionRoots: false, ensureFocus: false, animate: false });
      });
    }

    keepHighlightedTargetsReachable(scrollDelta) {
      if (!scrollDelta) return;
      const step = this.steps[this.currentIndex];
      const holes = (typeof step?.getHoles === "function" ? step.getHoles() : []).filter(Boolean).slice(0, 2);
      if (!holes.length) return;
      const targetTop = Math.min(...holes.map((hole) => hole.top));
      const targetBottom = Math.max(...holes.map((hole) => hole.bottom));
      const minimumVisible = Math.min(120, Math.max(72, window.innerHeight * 0.25));
      let correction = 0;
      if (scrollDelta > 0 && targetBottom < minimumVisible) {
        correction = targetBottom - minimumVisible;
      } else if (scrollDelta < 0 && targetTop > window.innerHeight - minimumVisible) {
        correction = targetTop - (window.innerHeight - minimumVisible);
      }
      if (correction) window.scrollTo(window.scrollX, window.scrollY + correction);
    }

    handleKeydown(event) {
      if (!this.active || this.isDiceRollerOpen()) return;
      // A closing dialog can move its focused content back into the page before
      // this bubbling handler runs. The original path still identifies its key.
      if (event.composedPath().some(node => node instanceof Element
        && node.matches(".app-dialog:not([data-tour-spell-preview]), #dice-roller-modal"))) return;
      if (event.key === "Escape") {
        event.preventDefault();
        this.stop();
        return;
      }
      if (event.key === "Tab") {
        this.trapTourTab(event);
        return;
      }
      // 焦點停在選單按鈕時，仍可按 Enter 或空白鍵，但不能把按鈕捲出聚光框。
      const allowed = this.isAllowedTourInteraction(event.target);
      if (allowed && !this.tipOptions?.menuGuide) return;
      const scrollKeys = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"];
      if (scrollKeys.includes(event.key) || (!allowed && [" ", "Spacebar"].includes(event.key))) event.preventDefault();
    }

    handleFocusIn(event) {
      if (!this.active || this.isDiceRollerOpen() || this.isAllowedTourInteraction(event.target)) return;
      if (this.tipOptions?.menuGuide) {
        this.getAllowedTourElements()[0]?.focus({ preventScroll: true });
        return;
      }
      this.nextBtn?.focus({ preventScroll: true });
    }

    getTourFocusableButtons() {
      return [
        ...this.getAllowedTourElements().filter(element => !this.tabletopActionPreview || element.tabIndex >= 0),
        ...(this.kind === "tabletop" ? Array.from(this.text.querySelectorAll("summary, .tour-step-action")) : []),
        this.prevBtn,
        this.skipBtn,
        this.nextBtn
      ].filter((element, index, elements) => {
        return element && !element.disabled && isElementVisible(element) && elements.indexOf(element) === index;
      });
    }

    ensureTourFocus() {
      const activeElement = document.activeElement;
      if (this.getTourFocusableButtons().some((element) => (
        element === activeElement || (activeElement instanceof Element && element.contains(activeElement))
      ))) return;
      this.nextBtn?.focus({ preventScroll: true });
    }

    trapTourTab(event) {
      const buttons = this.getTourFocusableButtons();
      if (!buttons.length) {
        event.preventDefault();
        return;
      }
      const currentIndex = buttons.indexOf(document.activeElement);
      const direction = event.shiftKey ? -1 : 1;
      const nextIndex = currentIndex < 0
        ? (event.shiftKey ? buttons.length - 1 : 0)
        : (currentIndex + direction + buttons.length) % buttons.length;
      event.preventDefault();
      const button = buttons[nextIndex];
      button.focus({ preventScroll: !button.matches(".tour-step-action") });
    }

    preventScrollEvent(event) {
      if (!this.active || this.isDiceRollerOpen()) return;
      if (this.tipOptions?.menuGuide) {
        event.preventDefault();
        return;
      }
      if (this.tooltip?.contains(event.target) && (this.kind === "tabletop" || this.isScrollableTourText(event.target))) return;
      if (event.type === "touchmove" && this.highlightDragState) {
        const point = this.getEventViewportPoint(event);
        if (point && this.moveHighlightDrag(point.y)) event.preventDefault();
        return;
      }
      if (event.type === "touchmove" || this.isPointBuyScrollLocked()) {
        event.preventDefault();
        return;
      }
      const pointBuyScrollContainer = this.getPointBuyTutorialScrollContainer(event);
      if (pointBuyScrollContainer) {
        const deltaScale = event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? pointBuyScrollContainer.clientHeight
            : 1;
        pointBuyScrollContainer.scrollTop += event.deltaY * deltaScale;
        event.preventDefault();
        return;
      }
      if (this.isEventInsideActiveHole(event)) return;
      event.preventDefault();
    }

    lockUserScroll() {
      this.bodyOverscrollSnapshot = document.body.style.overscrollBehavior;
      document.body.style.overscrollBehavior = "none";
      if (this.bodyTouchActionSnapshot === null) this.bodyTouchActionSnapshot = document.body.style.touchAction;
      document.body.style.touchAction = this.kind === "tabletop" ? "pan-y" : "none";
      window.addEventListener("wheel", this.preventScrollEvent, { passive: false, capture: true });
      window.addEventListener("touchmove", this.preventScrollEvent, { passive: false, capture: true });
    }

    unlockUserScroll() {
      document.body.style.overscrollBehavior = this.bodyOverscrollSnapshot || "";
      if (this.bodyTouchActionSnapshot !== null) document.body.style.touchAction = this.bodyTouchActionSnapshot;
      this.bodyTouchActionSnapshot = null;
      window.removeEventListener("wheel", this.preventScrollEvent, { capture: true });
      window.removeEventListener("touchmove", this.preventScrollEvent, { capture: true });
    }

    // highlightSelector: the visible, enabled elements to light up, found after the panel
    // opens (e.g. both checkboxes of one choice, or a list's heading). Defaults to selector.
    // keepHighlight: keep the highlight (onboarding-jump-target-held) instead of the 1.8 s flash,
    // until the tab changes, the next jump, or a skill rank checkbox changes. Used by the skill gaps.
    // held ({ label, count, suffix, refresh }): adds a hint row under the section heading ("label：再選 N 項",
    // or label + suffix, and
    // a close button); on a skill rank change refresh() returns the same gap's current target
    // ({ highlightSelector, held }) to re-mark what is still open, or nothing once the gap is filled.
    async jumpToTarget({ tab = "basic", selector, focusSelector = selector, highlightSelector = selector, keepHighlight = false, held = null } = {}) {
      this.clearHeldHighlight?.();
      if (!selector) return false;
      if (this.active) this.stop({ resetView: false });
      this.showTab(tab);
      await waitForLayoutStability();
      // 數值頁最上面一框收合時，要指的欄位（職業、背景、種族、地貌…）被收起來：先展開（只在畫面，multiclass-ui.js）。
      const touched = [selector, focusSelector, highlightSelector].filter(Boolean).flatMap(item => Array.from(document.querySelectorAll(item)));
      if (window.MulticlassUI?.revealOverviewFor?.(touched)) await waitForLayoutStability();
      const candidates = Array.from(document.querySelectorAll(selector));
      const target = candidates.find(isElementVisible) || candidates[0];
      if (!target) return false;
      const featurePanel = target.closest("[data-feature-panel]");
      if (featurePanel) {
        // 兼職職業的選項在它自己的容器（class-features-ui.js，C3-a）：打開時看那個職業。
        const classId = target.closest(".class-features-extra")?.dataset.classFeaturesClass || "";
        window.openCharacterFeatures?.(featurePanel.dataset.featurePanel, undefined, classId ? { classId } : {});
        await waitForLayoutStability();
      }
      const details = target.closest("details");
      if (details && !details.open) {
        details.open = true;
        await waitForLayoutStability();
      }
      const highlights = Array.from(document.querySelectorAll(highlightSelector))
        .filter((element) => isElementVisible(element) && !element.disabled);
      if (!highlights.length) highlights.push(target);
      let hint = null;
      if (keepHighlight) {
        // Before the scroll: the hint row pushes the list down.
        let marked = [];
        const mark = (elements, info) => {
          marked.forEach((element) => element.classList.remove("onboarding-jump-target-held"));
          marked = elements;
          marked.forEach((element) => element.classList.add("onboarding-jump-target-held"));
          if (!info?.label) return;
          if (!hint) {
            hint = document.createElement("div");
            hint.className = "jump-held-hint";
            hint.setAttribute("role", "status");
            hint.innerHTML = '<span class="jump-held-hint__swatch" aria-hidden="true"></span><span class="jump-held-hint__text"><b></b><span></span></span><button type="button" class="jump-held-hint__close" aria-label="關閉標示">✕</button>';
            hint.querySelector("button").addEventListener("click", () => clear());
            const heading = target.querySelector(".skill-section-heading");
            if (heading) heading.after(hint);
            else target.prepend(hint);
          }
          hint.querySelector("b").textContent = info.label;
          hint.querySelector("b + span").textContent = info.suffix ?? `：再選 ${info.count} 項`;
        };
        const clear = () => {
          mark([], null);
          hint?.remove();
          window.removeEventListener("tabchange", clear);
          document.removeEventListener("change", onChange, true);
          this.clearHeldHighlight = null;
        };
        const onChange = (event) => {
          if (!event.target?.dataset?.skillRank) return;
          const next = held?.refresh?.();
          const remaining = next?.highlightSelector ? Array.from(document.querySelectorAll(next.highlightSelector))
            .filter((element) => isElementVisible(element) && !element.disabled) : [];
          if (remaining.length) mark(remaining, next.held);
          else clear();
        };
        mark(highlights, held);
        // Registered last: showTab() above already dispatched its own tabchange.
        window.addEventListener("tabchange", clear);
        document.addEventListener("change", onChange, true);
        this.clearHeldHighlight = clear;
      }
      if (featurePanel) highlights[0].scrollIntoView({ block: "center", inline: "nearest" });
      else {
        // Scroll to the highest one on screen: DOM order is not top-to-bottom when the highlights sit
        // in side-by-side columns (the skill list), and the ones above would be left off screen.
        const top = (element) => element.getBoundingClientRect().top;
        const highest = highlights.reduce((best, element) => top(element) < top(best) ? element : best);
        // Show the hint row too when the first highlight is close below it.
        const anchor = hint && top(highest) - top(hint) < window.innerHeight * 0.4 ? hint : highest;
        await this.scrollElementIntoView(anchor, 120);
      }
      const focusTarget = Array.from(document.querySelectorAll(focusSelector)).find((element) => {
        return isElementVisible(element) && !element.disabled;
      });
      focusTarget?.focus?.({ preventScroll: true });
      if (keepHighlight) return true;
      highlights.forEach((element) => element.classList.remove("onboarding-jump-target"));
      void highlights[0].offsetWidth;
      highlights.forEach((element) => element.classList.add("onboarding-jump-target"));
      window.setTimeout(() => highlights.forEach((element) => element.classList.remove("onboarding-jump-target")), 1800);
      return true;
    }
  }

  window.OnboardingTour = OnboardingTour;
})();
