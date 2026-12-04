// 僅正式站首頁提供安裝。離線單檔在建置時移除此模組。
(function () {
  "use strict";
  const button = document.getElementById("pwa-menu-btn");
  const standalone = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const safari = navigator.vendor === "Apple Computer, Inc."
    && /\bVersion\/\S+.* Safari\//.test(navigator.userAgent)
    && !/\b(?:CriOS|FxiOS|EdgiOS|OPiOS|OPT|DuckDuckGo)\//.test(navigator.userAgent);
  const labels = {
    idle: "還沒下載離線資料", saving: "正在下載離線資料…", ready: "可以離線使用",
    failed: "離線資料沒下載完，請連上網路再試一次。", updating: "可以離線使用，正在下載新版…",
    waiting: "新版下載好了，關掉視窗後就會更新。",
    retained: "新版沒下載完，先繼續用目前的版本。"
  };
  const shareWaitingLabel = "新版下載好了，下次打開時更新。";
  // PDF 範本與字型只在已安裝的 App 裡另外下載（約 19 MB），狀態只在 App 的離線狀態視窗顯示。
  const pdfLabels = {
    saving: "PDF 匯出：正在下載範本與字型（約 19 MB）…", ready: "PDF 匯出：可以離線使用",
    failed: "PDF 匯出：範本與字型沒下載完，連上網路後會再試。"
  };
  const PDF_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
  let pdfStatus = "";
  let pdfDialogStatus;
  let pdfStarting;
  // 分享資料在 DOMContentLoaded 之後才解開，網址先判斷，避免解開前被當成一般角色卡重新載入。
  const isShare = () => window.SHARE_MODE === true || /^#(?:s2?|share)=/.test(location.hash);
  const isInstallSite = () => location.protocol === "https:" &&
    ["twd20.com", "www.twd20.com"].includes(location.hostname) && ["/", "/index.html"].includes(location.pathname);
  const UPDATED_KEY = "twd20.pwaUpdated";
  // 載入時就由 worker 提供的頁面，之後換版要整頁重新載入；第一次造訪（沒有 worker）的頁面本來就是最新版。
  const startController = navigator.serviceWorker?.controller || null;
  let updatePending = false;
  let updateNoticeShown = false;
  let updateTimer = 0;
  let reloading = false;
  let interactionCount = 0;
  let status = "idle";
  let registration;
  let installEvent;
  let dialogStatus;
  let retryButton;
  let checkSequence = 0;
  let saved = false;
  let starting;
  const observed = new WeakSet();

  function render() {
    button.textContent = standalone() ? "離線狀態" : "加入主畫面";
    if (dialogStatus) dialogStatus.textContent = status === "waiting" && isShare() ? shareWaitingLabel : labels[status];
    if (retryButton) retryButton.hidden = !["idle", "failed", "retained"].includes(status) && !pdfRetryable();
    if (pdfDialogStatus) {
      pdfDialogStatus.textContent = pdfLabels[pdfStatus] || "";
      pdfDialogStatus.hidden = !pdfStatus;
    }
  }

  const pdfRetryable = () => status === "ready" && pdfStatus === "failed";

  function setPdfStatus(next) {
    pdfStatus = next;
    render();
  }

  // 主要資料都下載好之後才開始；省流量模式下不自動下載，按「下載離線資料」才抓。
  function downloadPdfAssets(manual = false) {
    if (!standalone() || pdfStarting || pdfStatus === "ready") return pdfStarting;
    if (!manual && navigator.connection?.saveData) return;
    const worker = registration?.active;
    if (!worker || worker.state !== "activated") return;
    setPdfStatus("saving");
    pdfStarting = new Promise(resolve => {
      const channel = new MessageChannel();
      function finish(value) {
        clearTimeout(timer);
        channel.port1.close();
        resolve(value);
      }
      const timer = setTimeout(() => finish(false), PDF_DOWNLOAD_TIMEOUT_MS);
      channel.port1.onmessage = event => finish(event.data?.ready === true);
      try { worker.postMessage({ type: "twd20-pdf-assets", download: true }, [channel.port2]); }
      catch { finish(false); }
    }).then(ready => setPdfStatus(ready ? "ready" : "failed"))
      .finally(() => { pdfStarting = null; });
    return pdfStarting;
  }

  function setStatus(next) {
    if (next === status) return;
    const firstDownload = status === "saving";
    status = next;
    render();
    if (standalone() && !dialogStatus && (next === "saving" || (firstDownload && ["ready", "failed"].includes(next)))) {
      const tone = next === "ready" ? "success" : next === "failed" ? "warning" : "info";
      window.AppDialog?.notify(labels[next], { tone });
    }
  }

  async function checkCache(repair = false) {
    const sequence = ++checkSequence;
    const worker = registration?.active;
    if (!worker || worker.state !== "activated") return;
    const ready = await new Promise(resolve => {
      const channel = new MessageChannel();
      function finish(value) {
        clearTimeout(timer);
        channel.port1.close();
        resolve(value);
      }
      const timer = setTimeout(() => finish(false), repair ? 95000 : 5000);
      channel.port1.onmessage = event => finish(event.data?.ready === true);
      try { worker.postMessage({ type: "twd20-offline-status", repair }, [channel.port2]); }
      catch { finish(false); }
    });
    if (sequence !== checkSequence) return;
    saved = ready;
    if (ready) downloadPdfAssets(repair);
    if (!ready) setStatus("failed");
    else if (registration.waiting) { setStatus("waiting"); queueUpdate(); }
    else if (registration.installing) setStatus("updating");
    else setStatus("ready");
  }

  function observe(worker) {
    if (!worker || observed.has(worker)) return;
    observed.add(worker);
    function changed() {
      if (worker.state === "installing") setStatus(saved ? "updating" : "saving");
      if (worker.state === "installed" && registration.active) { setStatus("waiting"); queueUpdate(); }
      if (worker.state === "activated") checkCache();
      if (worker.state === "redundant" && worker !== registration.active) {
        setStatus(saved ? "retained" : "failed");
      }
    }
    worker.addEventListener("statechange", changed);
    changed();
  }

  async function prepare(manual) {
    try {
      const existing = await navigator.serviceWorker.getRegistration("/");
      if (!existing && !manual && navigator.connection?.saveData) return;
      if (!existing) setStatus("saving");
      const reg = existing || await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
      if (registration !== reg) {
        registration = reg;
        reg.addEventListener("updatefound", () => observe(reg.installing));
      }
      observe(reg.installing);
      observe(reg.waiting);
      observe(reg.active);
      await checkCache(manual);
      if (manual && existing && !reg.installing && !reg.waiting) await reg.update();
    } catch {
      setStatus(saved ? "retained" : "failed");
    }
  }

  function registerOfflineCache(manual = false) {
    enableMenu();
    if (!starting) starting = prepare(manual).finally(() => { starting = null; });
    return starting;
  }

  // 新版整套下載完後一律換上，只挑時機：正在操作時先等，可以時先存檔再整頁重新載入，新舊版不混用。
  // 操作中＝畫面上開著視窗（歡迎視窗除外）、文字欄位有游標、導覽進行中；分享模式不存檔，碰過就等下次開啟。
  function busy() {
    if (isShare() && interactionCount) return true;
    if (window.onboardingTour?.active) return true;
    const focused = document.activeElement;
    if (focused?.matches?.('textarea, [contenteditable=""], [contenteditable="true"], input:not([type]), input[type="text"], input[type="number"], input[type="search"], input[type="url"], input[type="email"], input[type="tel"]')) return true;
    return [...document.querySelectorAll('[aria-modal="true"], [role="dialog"], dialog[open]')]
      .some(el => !el.closest("#legal-modal") && el.getClientRects().length > 0);
  }

  function queueUpdate() {
    if (!startController || reloading) return;
    updatePending = true;
    void runUpdate();
    if (updatePending && !updateTimer) updateTimer = setInterval(runUpdate, 1000);
  }

  async function runUpdate() {
    if (!updatePending || reloading) return;
    if (busy()) {
      if (!updateNoticeShown && window.AppDialog) {
        updateNoticeShown = true;
        window.AppDialog.notify(isShare() ? shareWaitingLabel : labels.waiting, { tone: "info" });
      }
      return;
    }
    if (navigator.serviceWorker.controller === startController) {
      // 新版接手後各分頁會收到 controllerchange，再回到這裡重新載入。
      registration?.waiting?.postMessage({ type: "twd20-activate" });
      return;
    }
    reloading = true;
    const interactionBeforeSave = interactionCount;
    let canReload = true;
    try {
      if (!isShare()) canReload = await window.flushPendingAutosave?.() !== false;
    } catch {
      canReload = false;
    }
    if (!canReload || busy() || interactionCount !== interactionBeforeSave) {
      reloading = false;
      return;
    }
    updatePending = false;
    clearInterval(updateTimer);
    updateTimer = 0;
    try { sessionStorage.setItem(UPDATED_KEY, "1"); } catch { /* 沒有 sessionStorage 就照常顯示歡迎視窗 */ }
    location.reload();
  }

  function showUpdatedNotice() {
    const show = () => window.AppDialog?.notify("已更新到最新版。", { tone: "success" });
    if (document.visibilityState === "visible") return show();
    document.addEventListener("visibilitychange", function once() {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", once);
      show();
    });
  }

  // GA4（analytics.js 的閘門照舊：只在正式站、網址乾淨、不是 owner 時才送）。iPhone 沒有安裝事件，
  // 看「說明視窗開啟」和「第一次從主畫面開啟」；Android／電腦 Chrome 另有 pwa_installed。
  const platform = ios ? "ios" : /Android/i.test(navigator.userAgent) ? "android" : "other";
  const FIRST_LAUNCH_KEY = "twd20.pwaFirstLaunch.v1";
  let installSource = "browser_menu";
  function trackPwa(name, params) {
    return window.twAnalytics?.track?.(name, { platform, ...params }) === true;
  }
  function trackFirstLaunch() {
    if (!standalone() || isShare() || window.dndStorage?.getItem(FIRST_LAUNCH_KEY)) return;
    if (trackPwa("pwa_first_launch")) window.dndStorage?.setItem(FIRST_LAUNCH_KEY, "1");
  }

  // 手機上 App 常一直留在背景，切回來不算重新打開，瀏覽器不會自己檢查新版：
  // 切回前景、距離上次檢查超過一小時就主動檢查一次，找到新版後照「網站自動更新」的規則換上。
  const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
  let lastUpdateCheck = Date.now();
  function checkForUpdateOnResume() {
    if (document.visibilityState !== "visible" || !registration || reloading) return;
    if (Date.now() - lastUpdateCheck < UPDATE_CHECK_INTERVAL_MS) return;
    lastUpdateCheck = Date.now();
    registration.update().catch(() => { /* 離線或伺服器沒回應，下次切回來再試 */ });
  }

  // 主畫面 App 向瀏覽器申請持久儲存，手機空間不足時才不會被清掉離線資料與自動存檔。
  // 只在 App 裡申請：瀏覽器分頁裡有的瀏覽器會跳出權限詢問。
  function requestPersistentStorage() {
    if (!standalone() || typeof navigator.storage?.persist !== "function") return;
    Promise.resolve(navigator.storage.persisted?.())
      .then(already => already || navigator.storage.persist())
      .catch(() => { /* 瀏覽器不支援或拒絕時照常使用 */ });
  }

  function getLibraryInstallPlatform() {
    if (standalone() || isShare()) return null;
    // Safari 的分享選單沒有可供網頁確認的安裝訊號，因此只提醒備份。
    if (safari && ["http:", "https:"].includes(location.protocol)) return "safari";
    if (platform !== "android" || !isInstallSite() || !installEvent) return null;
    const toggle = document.getElementById("utility-menu-toggle");
    const section = button.closest("#utility-menu .utility-menu__system");
    const available = element => !element.matches(":disabled")
      && !element.closest('[hidden], [aria-disabled="true"]')
      && getComputedStyle(element).display !== "none";
    return section && toggle?.getClientRects().length && available(toggle) && available(section) && available(button) ? "android" : null;
  }

  function createSafariInstallSteps() {
    const content = document.createElement("ol");
    content.className = "pwa-install-steps";
    content.setAttribute("role", "list");
    content.innerHTML = `
      <li>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7H5v14h14V7h-4M12 15V2m-4 4 4-4 4 4"/></svg>
        <span>在 Safari 點<strong>分享</strong>圖示。若看不到，先按頁面選單，再選「分享」。</span>
      </li>
      <li>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 12h8m-4-4v8"/></svg>
        <span>在分享選單往下找，選<strong>加入主畫面</strong>。</span>
      </li>
      <li>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="6"/><circle cx="16" cy="12" r="2.5"/></svg>
        <span>若出現「打開為網頁 App」（或「以網頁 App 開啟」），將它打開，再按<strong>加入</strong>。</span>
      </li>
      <li>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 15v6h14v-6M12 3v12m-4-4 4 4 4-4"/></svg>
        <span>先在 Safari 選<strong>匯出 JSON → 全部</strong>。再從主畫面開啟 twD20，用<strong>匯入 JSON</strong>讀取備份。請保留備份檔。</span>
      </li>`;
    return content;
  }

  async function showAndroidInstallTip(trigger) {
    const tour = window.onboardingTour;
    const toggle = document.getElementById("utility-menu-toggle");
    const menu = document.getElementById("utility-menu");
    if (!tour || tour.active || !toggle || !menu || getLibraryInstallPlatform() !== "android") return;
    const wasOpen = toggle.getAttribute("aria-expanded") === "true";
    const previousScroll = menu.scrollTop;
    if (!wasOpen) toggle.click();
    menu.scrollTop = menu.scrollHeight;
    const finish = target => {
      menu.scrollTop = previousScroll;
      if (!target && !wasOpen && toggle.getAttribute("aria-expanded") === "true") toggle.click();
    };
    const shown = await tour.showTip({
      text: "在「系統」點「加入主畫面」，再依瀏覽器的指示操作。",
      getTargets: () => [button], menu, trigger, onClose: finish
    });
    if (!shown) finish();
  }

  function openLibraryInstallReminder(guidePlatform, { trigger = document.getElementById("utility-menu-toggle") } = {}) {
    if (!guidePlatform || getLibraryInstallPlatform() !== guidePlatform || !window.AppDialog) return false;
    const isBackupReminder = guidePlatform === "safari";
    const content = document.createElement("div");
    content.className = "pwa-install-guide";
    const paragraph = document.createElement("p");
    paragraph.textContent = isBackupReminder
      ? "使用 Safari 期間，若累計 7 天沒有與本站互動，Safari 可能清除網站資料。請定期在角色首頁或角卡選單選「匯出 JSON → 全部」，備份角色、自創房規和冒險日誌。"
      : "把 twD20 加入主畫面，方便下次開啟。加入前，請在角色首頁或角卡選單選「匯出 JSON → 全部」。如果主畫面的 twD20 沒有原本的資料，可以匯入備份。";
    content.appendChild(paragraph);
    window.AppDialog.showContent({
      title: isBackupReminder ? "備份角色與資料庫" : "把 twD20 加入主畫面", content, trigger, variant: "library-install-reminder",
      cancelLabel: isBackupReminder ? undefined : "稍後再說", confirmLabel: isBackupReminder ? "知道了" : "查看加入方式"
    }).then(confirmed => {
      if (confirmed && !isBackupReminder) return showAndroidInstallTip(trigger);
    });
    return true;
  }

  function showInstall(trigger = document.getElementById("utility-menu-toggle")) {
    render();
    if (status === "ready") checkCache();
    if (!standalone()) trackPwa("pwa_install_guide");
    const showSafariSteps = ios && safari && !standalone() && !isShare();
    const content = document.createElement("div");
    content.className = "pwa-install-guide";
    function paragraph(text) {
      const p = document.createElement("p");
      p.textContent = text;
      content.appendChild(p);
      return p;
    }
    if (!standalone()) {
      if (showSafariSteps) content.appendChild(createSafariInstallSteps());
      else paragraph(ios ? "點瀏覽器的「分享」，選「加入主畫面」。有「以網頁 App 開啟」的話請打開。"
        : installEvent ? "按「安裝」，之後就能從主畫面打開角卡。"
        : "從瀏覽器選單選「安裝應用程式」或「加入主畫面」。");
    }
    if (!isShare() && ios) paragraph(showSafariSteps ? "主畫面的 twD20 和瀏覽器各有各的存檔。"
      : "主畫面的 twD20 和瀏覽器各有各的存檔。請先選「匯出 JSON → 全部」，再到主畫面的 twD20 匯入備份。");
    if (isShare()) paragraph("從主畫面打開 twD20 會進入你的角色首頁。想留下這張分享角色卡，請選「另存為我的角色」或「匯出 JSON」。");
    paragraph("從主畫面打開，看到「可以離線使用」就能斷網。離線時一樣能改角卡、擲骰、查規則。");
    dialogStatus = paragraph(labels[status]);
    dialogStatus.setAttribute("role", "status");
    pdfDialogStatus = paragraph("");
    pdfDialogStatus.setAttribute("aria-live", "polite");
    retryButton = document.createElement("button");
    retryButton.type = "button";
    retryButton.className = "app-dialog__button app-dialog__button--secondary";
    retryButton.textContent = "下載離線資料";
    retryButton.addEventListener("click", () => {
      if (pdfRetryable()) { downloadPdfAssets(true); return; }
      setStatus(saved ? "updating" : "saving");
      registerOfflineCache(true);
    });
    content.appendChild(retryButton);
    render();
    const prompt = installEvent;
    const canPrompt = prompt && !standalone();
    window.AppDialog.showContent({
      title: button.textContent, content, trigger,
      confirmLabel: canPrompt ? "安裝" : "關閉", cancelLabel: canPrompt ? "稍後" : undefined,
      resolveConfirm: canPrompt ? async () => {
        if (installEvent !== prompt || standalone()) return true;
        installEvent = null;
        installSource = "install_button";
        try {
          await prompt.prompt();
          const choice = await prompt.userChoice;
          trackPwa("pwa_install_prompt", { outcome: choice?.outcome === "accepted" ? "accepted" : "dismissed" });
        }
        catch { window.AppDialog.notify("請改從瀏覽器選單安裝。", { tone: "info" }); }
        return true;
      } : undefined,
      onClose() { dialogStatus = null; pdfDialogStatus = null; retryButton = null; }
    });
  }

  // 回歸測試在受控 localhost 手動註冊；一般造訪只在正式站啟用。
  window.registerOfflineCache = registerOfflineCache;
  window.LibraryInstallGuide = Object.freeze({ getPlatform: getLibraryInstallPlatform, open: openLibraryInstallReminder });
  window.shouldRecommendPwaInstall = isSafari => !button.hidden && !standalone() && (ios || isSafari);
  window.WorkspaceStorageNotice = Object.freeze({
    showBackup: () => !standalone() && !isShare() && (ios || safari),
    showInstall: () => window.shouldRecommendPwaInstall(safari),
    openInstall: showInstall
  });
  try {
    window.pwaJustUpdated = sessionStorage.getItem(UPDATED_KEY) === "1";
    sessionStorage.removeItem(UPDATED_KEY);
  } catch { window.pwaJustUpdated = false; }
  if (window.pwaJustUpdated) document.addEventListener("DOMContentLoaded", showUpdatedNotice);
  document.addEventListener("pointerdown", markInteraction, true);
  document.addEventListener("keydown", markInteraction, true);
  trackFirstLaunch();
  requestPersistentStorage();
  document.addEventListener("visibilitychange", checkForUpdateOnResume);
  if (startController) {
    navigator.serviceWorker.addEventListener("controllerchange", queueUpdate);
    // 由 worker 提供的頁面立刻檢查有沒有等著換上的新版。
    registerOfflineCache();
    return;
  }
  if (!("serviceWorker" in navigator) || !isInstallSite()) return;
  enableMenu();
  window.addEventListener("load", () => setTimeout(() => registerOfflineCache(), 3000));

  function markInteraction(event) {
    if (!event.target?.closest?.("#legal-modal")) interactionCount++;
  }

  function enableMenu() {
    if (!button.hidden) return;
    button.hidden = false;
    render();
    button.addEventListener("click", () => showInstall());
    window.addEventListener("beforeinstallprompt", event => {
      if (event.isTrusted !== true || typeof event.prompt !== "function") return;
      event.preventDefault();
      installEvent = event;
    });
    window.addEventListener("appinstalled", () => {
      installEvent = null;
      render();
      trackPwa("pwa_installed", { install_source: installSource });
    });
  }
})();
