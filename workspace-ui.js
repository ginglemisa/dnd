(function() {
  "use strict";

  const EXPORT_CHOICES = [
    ["character", "角色備份", "匯出目前角色、所需的自創房規與這個角色的冒險日誌。"],
    ["library", "自創房規資料庫", "匯出這台裝置上的全部自創房規。"],
    ["all", "全部", "匯出所有角色卡、各角色的冒險日誌和自創房規。"]
  ];
  const SHARE_EXPORT_CHOICES = [["character", "純角色資料", "匯出目前這張角色卡，以及它需要的自創房規。"]];
  const CREATE_CHOICES = [
    ["quick", "快速創角 LV1", "一步步建立 1 級角色，適合新手。"],
    ["blank", "建立空白角色", "開啟空白角色卡，自行填寫等級與數值。"]
  ];
  const timestamp = new Intl.DateTimeFormat("zh-TW", {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  let home;
  let choiceSequence = 0;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(label, className, onClick) {
    const control = element("button", className, label);
    control.type = "button";
    if (onClick) control.addEventListener("click", () => onClick(control));
    return control;
  }

  function note(text, tone = "") {
    return element("p", tone ? `workspace-dialog__note workspace-dialog__note--${tone}` : "workspace-dialog__note", text);
  }

  function showChoices({ title, choices, trigger, description, headerNote, hasCharacter = true }) {
    return window.AppDialog.showContent({
      title, trigger, headerNote, variant: "workspace-choices", initialFocus: "content",
      actions: [{ label: "取消", value: false }],
      renderContent(body, dialog) {
        const list = element("div", "workspace-choices");
        for (const [value, label, description] of choices) {
          const control = button(null, "workspace-choice", () => dialog.close(value));
          const name = element("strong", "workspace-choice__label", label);
          const detail = element("span", "workspace-choice__description", description);
          const arrow = element("span", "workspace-choice__arrow", "›");
          name.id = `workspace-choice-label-${++choiceSequence}`;
          detail.id = `${name.id}-description`;
          arrow.setAttribute("aria-hidden", "true");
          control.setAttribute("aria-labelledby", name.id);
          control.setAttribute("aria-describedby", detail.id);
          control.disabled = value === "character" && !hasCharacter;
          control.append(name, detail, arrow);
          list.append(control);
        }
        if (description) body.append(note(description));
        body.append(list);
        if (!hasCharacter) body.append(note("要備份單張角色卡，請先開啟這張角色卡。"));
      }
    });
  }

  function chooseGuide(trigger, demo = false) {
    const choices = [
      ["sheet", "認識角色卡", "了解如何建立角色、決定屬性、選擇裝備、管理法術與搜尋規則。"],
      ["tabletop", "初次遊玩", "練習跑團模式的基本操作，從擲骰到完成你的回合。"]
    ];
    return showChoices({ title: "使用說明", choices, trigger,
      description: demo ? "示範角色不會存檔。結束後會回到選角頁面。" : "" });
  }

  function chooseExport({ hasCharacter = true, shareMode = false, hasSharedJournal = false, trigger } = {}) {
    const sharedChoices = hasSharedJournal
      ? [["character", "角色備份（含冒險日誌）", "匯出這張分享的角色卡、隨附日誌和所需房規。"]]
      : SHARE_EXPORT_CHOICES;
    return showChoices({
      title: "匯出 JSON", trigger, hasCharacter,
      headerNote: element("p", "dialog-header-note", "下載備份，換裝置時可匯入。"),
      choices: shareMode ? sharedChoices : EXPORT_CHOICES
    });
  }

  function characterEntry(character, open) {
    const item = element("li");
    const control = button(null, "workspace-character", trigger => open(character.id, trigger));
    const identity = element("span", "workspace-character__identity");
    const name = element("strong", "workspace-character__name", character.name || "未命名角色");
    const level = Number(character.level);
    const meta = [character.className || "尚未選擇職業", level > 0 ? `${level} 級` : ""].filter(Boolean).join("｜");
    const arrow = element("span", "workspace-character__arrow", "›");
    arrow.setAttribute("aria-hidden", "true");
    identity.append(name, element("span", "workspace-character__detail", meta));
    control.append(identity);
    const updatedAt = new Date(character.updatedAt ?? NaN);
    if (Number.isFinite(updatedAt.getTime())) {
      const time = element("time", "workspace-character__time", `儲存於 ${timestamp.format(updatedAt)}`);
      time.dateTime = updatedAt.toISOString();
      control.append(time);
    }
    control.append(arrow);
    item.append(control);
    return item;
  }

  // 「加入主畫面」平時在設定視窗。選角頁沒有設定，改放進連結列。蘋果裝置的備份提醒已附同一個入口，不重複顯示。
  function placeInstallEntry(entry, tools = null) {
    if (!entry) return;
    const notice = window.WorkspaceStorageNotice;
    const onHome = Boolean(tools) && !(notice?.showBackup() && notice.showInstall());
    entry.classList.toggle("workspace-home__link", onHome);
    (onHome ? tools : document.querySelector('#menu-settings [aria-labelledby="menu-settings-device"]'))?.append(entry);
  }

  function showHome({ characters = [], loading = false, error = false, onOpen, onCreate,
    onImport, onExport, onLibrary, oldJournal, onAssignJournal, onExportOldJournal,
    onBack, onContinue, onExportOldCharacter, onRetry = () => location.reload(), focus = true } = {}) {
    const wasVisible = home?.isConnected;
    if (!home) home = element("main", "workspace-home");
    home.id = "workspace-home";
    home.setAttribute("aria-labelledby", "workspace-home-title");

    const masthead = element("header", "workspace-home__masthead");
    const brand = element("div", "workspace-home__brand");
    brand.id = "workspace-home-title";
    brand.tabIndex = -1;
    brand.setAttribute("role", "heading");
    brand.setAttribute("aria-level", "1");
    brand.setAttribute("aria-label", "選角頁面");
    for (const logo of document.querySelectorAll("#legal-modal .legal-modal-logo")) brand.append(logo.cloneNode(true));
    const intro = element("div", "workspace-home__intro");
    const top = element("div", "workspace-home__top");
    const controls = element("div", "workspace-home__actions");
    const status = element("div", "workspace-home__status");
    status.setAttribute("role", "status");
    masthead.append(brand);
    const tools = element("nav", "workspace-home__tools");
    tools.setAttribute("aria-label", "選角頁面工具");

    let opening = false;
    async function openAction(action, message) {
      if (opening) return;
      opening = true;
      try {
        await action();
      } catch (exception) {
        console.error(exception);
        window.AppDialog.notify(message, { tone: "error" });
      } finally {
        opening = false;
      }
    }

    if (!loading && !error) {
      const heading = element("div", "workspace-home__heading");
      const guide = button(null, "workspace-home__guide", trigger => {
        void openAction(async () => {
          const kind = await chooseGuide(trigger, true);
          if (!kind) return;
          const url = new URL(location.href);
          url.hash = "";
          url.searchParams.set("demoTour", kind);
          location.replace(url.href);
        }, "無法開啟使用說明，請重試。");
      });
      guide.setAttribute("aria-haspopup", "dialog");
      guide.innerHTML = `<span class="workspace-home__guide-label">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"
             fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 6Q8 3 1.8 4.5v14Q7 17 12 20q5-3 10.2-1.5v-14Q16 3 12 6v14M5 8q2-.4 4 .6M5 11.5q2-.4 4 .6M15 8.6q2-1 4-.6M15 12.1q2-1 4-.6"/>
        </svg>使用說明</span>`;
      heading.append(element("h2", null, "我的角色"), guide);
      intro.append(heading, element("p", "workspace-home__caption", "角色資料會自動儲存於此瀏覽器，建議定期備份。"));
      controls.append(button("新增角色", "workspace-home__primary", trigger => {
        void openAction(async () => {
          const choice = await showChoices({ title: "新增角色", choices: CREATE_CHOICES, trigger });
          if (choice) await onCreate?.({ quick: choice === "quick", trigger });
        }, "無法建立角色，請重試。");
      }), button("匯入 JSON", "workspace-home__secondary", onImport));
      top.append(intro, controls);
      for (const [label, action] of [["匯出 JSON", onExport], ["自創房規資料庫", onLibrary]]) {
        if (action) tools.append(button(label, "workspace-home__link", action));
      }
    }

    const libraryAlert = document.getElementById("library-alert");
    placeInstallEntry(document.getElementById("pwa-menu-btn"), loading || error ? null : tools);
    const legal = element("a", "workspace-home__link legal-about-trigger", "授權聲明");
    legal.href = "#legal-about-modal";
    tools.append(legal);
    home.replaceChildren(masthead);
    if (libraryAlert) home.append(libraryAlert);
    if (top.childElementCount) home.append(top);
    home.append(tools);
    if (loading || error || !characters.length) {
      const empty = element("section", "workspace-home__empty");
      if (error) {
        const recovery = element("div", "workspace-home__recovery");
        if (onContinue) recovery.append(button("繼續使用選角頁面", "workspace-home__primary", onContinue));
        else if (onBack) recovery.append(button("返回選角頁面", "workspace-home__primary", onBack));
        recovery.append(button("重新整理", onBack || onContinue ? "workspace-home__secondary" : "workspace-home__primary", onRetry));
        if (onExportOldCharacter) recovery.append(button("匯出舊角色原始資料", "workspace-home__secondary", onExportOldCharacter));
        if (onExportOldJournal) recovery.append(button("匯出舊日誌", "workspace-home__secondary", onExportOldJournal));
        empty.append(element("h2", null, "無法開啟本機資料"),
          element("p", null, typeof error === "string" ? error : "請重新整理後再試。"), recovery);
      } else if (loading) {
        status.textContent = "正在讀取角色…";
      } else {
        empty.append(element("h2", null, "還沒有角色"), element("p", null, "建立第一張角色卡，或匯入以前的 JSON 備份。"));
      }
      home.append(empty);
    } else {
      const list = element("ul", "workspace-home__roles");
      for (const character of characters) {
        list.append(characterEntry(character, (id, trigger) => {
          void openAction(() => onOpen?.(id, trigger), "無法開啟角色，請重試。");
        }));
      }
      home.append(list);
    }

    if (!loading && !error) {
      if (onExportOldCharacter) {
        const oldCharacter = element("div", "workspace-home__backup-note");
        oldCharacter.append(element("p", null, "無法搬遷的舊角色資料仍存於原處。"),
          button("匯出舊角色原始資料", "workspace-home__link", onExportOldCharacter));
        home.append(oldCharacter);
      }
      if (oldJournal?.pages || oldJournal?.invalid) {
        const pending = element("section", "workspace-home__pending-journal");
        pending.append(element("p", null, oldJournal.pages ? `有一本舊冒險日誌待分配（${oldJournal.pages} 頁）。`
          : "舊冒險日誌無法讀取。原始資料已保留，可先匯出備份。"));
        const actions = element("div", "workspace-home__tools");
        if (oldJournal.pages && characters.length) actions.append(button("分配舊日誌", "workspace-home__link", onAssignJournal));
        if (onExportOldJournal) actions.append(button("匯出舊日誌", "workspace-home__link", onExportOldJournal));
        if (oldJournal.pages && !characters.length) pending.append(element("p", null, "新增或匯入角色後，就能分配這本日誌。"));
        pending.append(actions);
        home.append(pending);
      }
      const notice = window.WorkspaceStorageNotice;
      if (notice?.showBackup()) {
        const backup = element("div", "workspace-home__backup-note");
        backup.append(element("p", null, "建議定期從「匯出 JSON」選擇「全部」備份。瀏覽器可能會清除一段時間未使用的本機資料。"));
        if (notice.showInstall()) backup.append(button("加入主畫面", "workspace-home__link", notice.openInstall));
        home.append(backup);
      }
    }
    home.append(status);
    if (!loading && !error) window.ReferenceReader?.attach(home, masthead);
    else if (error) window.ReferenceReader?.detach();
    if (!wasVisible) document.body.prepend(home);
    document.body.classList.add("workspace-home-open");
    if (focus && !loading) brand.focus();
    return home;
  }

  function hideHome() {
    window.ReferenceReader?.detach();
    const libraryAlert = home?.querySelector("#library-alert");
    if (libraryAlert) document.querySelector(".tabs-shell")?.append(libraryAlert);
    placeInstallEntry(home?.querySelector("#pwa-menu-btn"));
    home?.remove();
    document.body.classList.remove("workspace-home-open");
  }

  function textList(values, className) {
    const list = element("ul", className);
    for (const value of values) list.append(element("li", null, value));
    return list;
  }

  function replacementRoleLabel(role) {
    const level = Number(role.level);
    const rules = [role.className, level > 0 ? `${level} 級` : ""].filter(Boolean).join(" ");
    const date = new Date(role.updatedAt ?? NaN);
    const time = Number.isFinite(date.getTime()) ? timestamp.format(date) : "";
    return [role.name || "未命名角色", rules, time].filter(Boolean).join("｜");
  }

  async function chooseJournalOwner({ roles, pages, trigger }) {
    const pick = roles.length === 1 ? roles[0].id : "";
    let roleId = pick;
    const confirmed = await window.AppDialog.showContent({
      title: "分配舊日誌", message: `將 ${pages} 頁舊日誌加入所選角色。該角色原有的日誌頁會保留。`,
      trigger, cancelLabel: "稍後", confirmLabel: "分配日誌", confirmDisabled: !pick, variant: "workspace-import",
      renderContent(body, dialog) {
        const label = element("label", "workspace-dialog__role-picker", "選擇接收舊日誌的角色");
        const select = element("select");
        select.dataset.stateTransient = "true";
        select.append(new Option("請選擇角色卡", ""));
        for (const role of roles) select.append(new Option(replacementRoleLabel(role), role.id));
        select.value = pick;
        select.addEventListener("change", () => {
          roleId = select.value;
          dialog.setConfirmDisabled(!roleId);
        });
        label.append(select);
        body.append(label);
      }
    });
    return confirmed ? roleId : null;
  }

  function appendBackupButton(body, dialog, label, onBackup) {
    const status = note("");
    status.setAttribute("role", "status");
    const control = button(label, "app-dialog__button app-dialog__button--secondary workspace-dialog__backup", async () => {
      control.disabled = true;
      dialog.setConfirmDisabled(true);
      try {
        status.textContent = await onBackup(control) ? "已開始下載備份。" : "無法下載備份，請重試。";
      } finally {
        control.disabled = false;
        dialog.setConfirmDisabled(false);
        control.focus({ preventScroll: true });
      }
    });
    body.append(control, status);
  }

  function confirmCharacterDeletion({ name, trigger, onBackup }) {
    return window.AppDialog.requestDecision({
      title: "刪除角色？", message: `將從這台裝置刪除「${name}」及其冒險日誌。`,
      trigger, cancelLabel: "取消", confirmLabel: "刪除角色", intent: "danger", variant: "workspace-import", allowNested: true,
      renderContent(body, dialog) {
        appendBackupButton(body, dialog, "匯出角色備份", onBackup);
      }
    });
  }

  function affectedRoles(characters) {
    const group = element("section", "workspace-dialog__impact");
    const names = characters.map(role => typeof role === "string" ? role : replacementRoleLabel(role));
    group.append(element("h3", null, "受影響的角色"), textList(names, "workspace-dialog__list"));
    return group;
  }

  function previewBody(body, preview) {
    if (preview.fileName) body.append(element("p", "workspace-dialog__filename", preview.fileName));
    if (preview.summary?.length) {
      const list = element("dl", "workspace-dialog__stats");
      for (const { label, value } of preview.summary) {
        const row = element("div");
        row.append(element("dt", null, label), element("dd", null, value));
        list.append(row);
      }
      body.append(list);
    }
    if (preview.description) body.append(note(preview.description));
  }

  async function confirmReplacement(replacement, { trigger, onBackup }) {
    const roleChoices = replacement.roleChoices || [];
    const pickRole = roleChoices.length > 0;
    let roleId = "";
    let backupComplete = false;
    let backupPending = false;
    const confirmed = await window.AppDialog.requestDecision({
      title: replacement.title || "取代全部備份資料？",
      trigger, cancelLabel: "取消", confirmLabel: replacement.confirmLabel || "取代全部資料",
      intent: "danger", confirmDisabled: true, variant: "workspace-import", allowNested: true,
      renderContent(body, dialog) {
        if (replacement.description) body.append(element("p", null, replacement.description));
        const skip = element("label", "workspace-dialog__skip");
        const checkbox = element("input");
        checkbox.type = "checkbox";
        checkbox.dataset.stateTransient = "true";
        skip.append(checkbox, document.createTextNode("略過備份，繼續取代"));
        const status = note("");
        status.setAttribute("role", "status");
        status.hidden = true;
        const updateConfirm = () => dialog.setConfirmDisabled(backupPending || (pickRole && !roleId) || (!backupComplete && !checkbox.checked));
        const affected = element("div");
        const renderAffected = () => {
          const remaining = (replacement.affectedCharacters || []).filter(role => !roleId || role.id !== roleId);
          affected.replaceChildren(...(remaining.length ? [affectedRoles(remaining)] : []));
        };
        if (pickRole) {
          const label = element("label", "workspace-dialog__role-picker", "選擇要取代的角色卡");
          const select = element("select");
          select.dataset.stateTransient = "true";
          select.append(new Option("請選擇角色卡", ""));
          for (const role of roleChoices) select.append(new Option(replacementRoleLabel(role), role.id));
          label.append(select);
          const selection = note("");
          selection.setAttribute("aria-live", "polite");
          selection.hidden = true;
          select.addEventListener("change", () => {
            roleId = select.value;
            const role = roleChoices.find(candidate => candidate.id === roleId);
            const name = role && replacementRoleLabel(role);
            selection.textContent = !role ? "" : replacement.journalEffect === "replace"
              ? `將取代「${name}」的角色卡和冒險日誌（日誌從 ${role.journalPages || 0} 頁換成 ${replacement.journalPages || 0} 頁）。`
              : replacement.journalEffect === "preserve" ? `將取代「${name}」的角色卡，原有的冒險日誌會保留。`
                : `將移除「${name}」。其他角色卡會保留。`;
            selection.hidden = !roleId;
            renderAffected();
            updateConfirm();
          });
          body.append(label, selection);
        }
        if (replacement.changes?.length) body.append(textList(replacement.changes, "workspace-dialog__list"));
        renderAffected();
        body.append(affected);
        if (replacement.consequence) body.append(note(replacement.consequence));
        checkbox.addEventListener("change", updateConfirm);
        if (onBackup) {
          const backup = button(replacement.backupLabel || "下載目前的全部備份", "app-dialog__button app-dialog__button--secondary workspace-dialog__backup", async control => {
            if (backupPending) return;
            backupPending = true;
            control.disabled = true;
            updateConfirm();
            let succeeded = false;
            try {
              succeeded = await onBackup(control) === true;
              backupComplete ||= succeeded;
            } catch (error) {
              console.error(error);
            } finally {
              backupPending = false;
              if (control.isConnected) {
                control.disabled = false;
                if (document.activeElement === document.body) control.focus({ preventScroll: true });
                status.hidden = false;
                status.textContent = succeeded ? "已開始下載備份。" : "無法下載備份，請重試。";
                updateConfirm();
              }
            }
          });
          body.append(backup);
        }
        body.append(skip, status);
      }
    });
    if (!confirmed) return false;
    return pickRole ? { mode: "replace", roleId } : "replace";
  }

  async function reviewImport(preview, { trigger, onBackup, onChooseAnother } = {}) {
    if (!preview.limits?.length) {
      if (preview.kind === "journal") {
        const choice = await window.AppDialog.showContent({
          title: "如何匯入冒險日誌？", trigger, cancelLabel: "取消", variant: "workspace-import",
          actions: [
            { label: "取代整本日誌…", value: "replace", disabled: !preview.canReplace },
            { label: "加在頁末", value: "merge", intent: "primary" }
          ],
          renderContent(body) {
            previewBody(body, preview);
            body.append(note("加在頁末會保留原有頁面，並略過已匯入的相同頁面。取代整本會將目前角色的日誌換成檔案內容。"));
          }
        });
        if (choice === "replace") return confirmReplacement(preview.replacement, { trigger, onBackup });
        return choice === "merge" ? "merge" : false;
      }
      const confirmed = await window.AppDialog.showContent({
        title: preview.title || "匯入預覽", trigger, cancelLabel: "取消", variant: "workspace-import",
        confirmLabel: preview.confirmLabel || "合併並匯入",
        renderContent(body) {
          previewBody(body, preview);
          if (!preview.description) body.append(note(preview.fromShare ? "現有的角色與作品都會保留。"
            : "現有資料會保留。同一份作品只會保留一件。"));
        }
      });
      return confirmed ? "merge" : false;
    }

    const choice = await window.AppDialog.showContent({
      title: preview.canReplace ? "合併後超過上限" : "這份檔案超過上限",
      trigger, cancelLabel: "取消", variant: "workspace-import",
      actions: [{ label: preview.canReplace ? "查看取代影響" : onChooseAnother ? "選擇其他檔案" : "關閉",
        value: preview.canReplace ? "replacement" : "another", intent: preview.canReplace ? "secondary" : "primary" }],
      renderContent(body) {
        const warning = textList(preview.limits, "workspace-dialog__list workspace-dialog__warning");
        body.append(warning);
        if (!preview.description) body.append(element("p", null, preview.canReplace
          ? "這份檔案放得下。你可以檢查取代影響，再決定是否匯入。"
          : "這次沒有匯入任何資料。請選擇較小的備份，或在來源裝置縮減資料後重新匯出。"));
        previewBody(body, preview);
      }
    });
    if (choice === "another") onChooseAnother?.();
    if (choice !== "replacement" || !preview.replacement) return false;
    return confirmReplacement(preview.replacement, { trigger, onBackup });
  }

  function confirmWorkRemoval({ name, works, affectedCharacters, trigger, onBackup } = {}) {
    if (works) return window.AppDialog.requestDecision({
      title: `刪除 ${works.length} 筆房規作品？`, trigger, cancelLabel: "取消", confirmLabel: `確認刪除 ${works.length} 筆`,
      intent: "danger", variant: "workspace-import", allowNested: true,
      message: "刪除後，所有角色都無法再使用這些作品。角色卡會保留原有選擇，可從 JSON 備份加回作品。",
      renderContent(body, dialog) {
        if (affectedCharacters.length) body.append(affectedRoles(affectedCharacters));
        appendBackupButton(body, dialog, "匯出全部房規備份", onBackup);
        const list = element("section", "workspace-dialog__impact");
        const names = works.map(work => `${window.UserContent.kindLabel(work.kind)}・${work.name}`);
        list.append(element("h3", null, "將刪除的作品"), textList(names, "workspace-dialog__list"));
        body.append(list);
      }
    });
    return window.AppDialog.requestDecision({
      title: `移除「${name}」？`, trigger, cancelLabel: "取消", confirmLabel: "移除作品",
      intent: "danger", variant: "workspace-import",
      message: "這件作品會從自創房規資料庫移除。",
      renderContent(body) {
        if (!affectedCharacters?.length) return;
        body.append(affectedRoles(affectedCharacters), note("移除後，這件作品提供的規則會停止套用。日後可從先前的 JSON 備份加回作品。"));
      }
    });
  }

  async function showError({ title, message, trigger, actionLabel, onAction } = {}) {
    const confirmed = await window.AppDialog.showMessage({
      title, message, trigger, variant: "workspace-error",
      cancelLabel: onAction ? "取消" : undefined,
      confirmLabel: onAction ? actionLabel || "重試" : "關閉"
    });
    if (confirmed) await onAction?.();
    return confirmed;
  }

  window.WorkspaceUI = Object.freeze({ showHome, hideHome, chooseGuide, chooseExport, chooseJournalOwner,
    reviewImport, confirmWorkRemoval, confirmCharacterDeletion, showError });
})();
