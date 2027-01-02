// Quick build and the sheet tour rewrite the identity selects, so share mode
// closes their entries instead of relying on the locked controls.
// The tabletop tour only needs a character to show, so only a failed share closes it too.
function closeShareModeGuideEntries({ includeTabletopTour = false } = {}) {
  const guide = document.getElementById("usage-guide-btn");
  guide.setAttribute("aria-label", "使用說明：初次遊玩");
  guide.removeAttribute("aria-haspopup");
  ["help-quick-build-btn", "legal-onboarding-btn", ...(includeTabletopTour ? ["usage-guide-btn"] : [])].forEach(id => {
    const control = document.getElementById(id);
    if (!control) return;
    control.disabled = true;
    control.title = "分享模式不提供此功能";
  });
}

// Only a successfully decoded share is locked; state collection ignores disabled.
function lockShareModeIdentitySelects() {
  ["class", "subclass", "level", "race", "background"].forEach(id => {
    const select = document.getElementById(id);
    if (!select) return;
    select.disabled = true;
    select.dataset.shareLocked = "true";
    select.title = "分享模式：職業、子職、等級、種族、背景不可更改";
  });
}

function getShortShareUnavailableReason() {
  if (location.origin !== "https://twd20.com" || /\/twd20\.html$/i.test(location.pathname)) {
    return "短網址僅能在正式網站使用；此環境請使用永久網址。";
  }
  return "";
}

// Only short URLs get a QR code, so the library loads on demand and stays out of the offline build.
async function renderShareLinkQr(container, shareUrl) {
  try {
    await loadScriptOnce("qrcode-generator.js");
    const qr = window.qrcode(0, "M");
    qr.addData(shareUrl, "Byte");
    qr.make();
    const moduleCount = qr.getModuleCount();
    const quietZone = 4;
    const viewSize = moduleCount + quietZone * 2;
    let pathData = "";
    for (let row = 0; row < moduleCount; row += 1) {
      for (let column = 0; column < moduleCount; column += 1) {
        if (qr.isDark(row, column)) pathData += `M${column + quietZone} ${row + quietZone}h1v1h-1z`;
      }
    }
    const svgNamespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNamespace, "svg");
    svg.setAttribute("viewBox", `0 0 ${viewSize} ${viewSize}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "分享連結的 QR Code");
    svg.setAttribute("shape-rendering", "crispEdges");
    const path = document.createElementNS(svgNamespace, "path");
    path.setAttribute("d", pathData);
    svg.appendChild(path);
    container.replaceChildren(svg);
  } catch (error) {
    container.classList.add("is-error");
    container.textContent = "QR Code 無法產生，請複製連結傳送。";
  }
}

let shareDialogPending = false;
let exitShareDialogPending = false;
const SHARE_OFFLINE_BUILD = false;
const SHARE_SHORT_URL_NOTE = "有效期限 30 天";
const SHARE_FULL_URL_NOTE = "網址可能長達數千字元";
async function exitShareMode(event) {
  event.preventDefault();
  if (!SHARE_MODE || exitShareDialogPending) return;
  exitShareDialogPending = true;
  try {
    const confirmed = await window.AppDialog.requestDecision({
      title: "離開分享模式？",
      message: "離開後將回到一般角色卡，並讀取原本的本機角色存檔（若有）。這份分享角色卡的修改不會儲存；若要保留，請先取消並使用「匯出 JSON」。",
      cancelLabel: "繼續查看",
      confirmLabel: "離開分享模式",
      intent: "danger",
      trigger: document.getElementById("exit-share-mode")
    });
    if (!confirmed) return;
    // Removing only the fragment is same-document navigation, so explicitly
    // reload to restore local state. Keep SHARE_MODE true until unloading.
    const destination = new URL(location.href);
    destination.hash = "";
  destination.searchParams.delete("character");
    history.replaceState(null, "", destination.href);
    location.reload();
  } finally {
    exitShareDialogPending = false;
  }
}

async function copyShareUrl() {
  if (SHARE_MODE) return;
  if (shareDialogPending) return;
  shareDialogPending = true;
  try {
    const state = collectShareState();
    // 文字跟角色一起取快照。分享視窗內可逐項取消，重試時只帶仍有勾選的內容。
    const profiles = [
      ["character-appearance", "附上外貌描述"],
      ["character-story", "附上背景故事與性格"]
    ].flatMap(([id, label]) => {
      const value = document.getElementById(id).value;
      if (!value?.trim()) return [];
      const { recommended } = CHARACTER_PROFILE_LIMITS[id];
      const available = characterProfileLength(value) <= recommended;
      return [{ id, value, available, label: available ? label : `${label}（超過分享上限 ${recommended} 字）` }];
    });
    const avatarSource = window.dndStorage.getItem(TABLETOP_AVATAR_STORAGE_KEY);
    const owner = window.WorkspaceCharacters.getActive()?.id;
    let preparedAvatar;
    let permanentUrl;
    let closed = false;
    let shortUrlController = null;
    const headerNote = document.createElement("p");
    headerNote.className = "dialog-header-note";
    headerNote.textContent = "有連結的人都能查看分享內容。";
    const shareUrl = await window.AppDialog.showContent({
      title: "分享角色卡", headerNote,
      variant: "share-character",
      trigger: document.getElementById("utility-menu-toggle"),
      onClose() {
        closed = true;
        shortUrlController?.abort();
      },
      renderContent(body, dialog) {
        const attachments = document.createElement("div");
        attachments.className = "share-dialog__attachments";
        const addChoice = (text, available, checked = false) => {
          const label = document.createElement("label");
          const check = document.createElement("input");
          check.type = "checkbox";
          check.checked = checked;
          check.disabled = !available;
          check.dataset.stateTransient = "true";
          const name = document.createElement("span");
          name.textContent = text;
          label.append(check, name);
          attachments.appendChild(label);
          return { label, check, name, available };
        };
        const profileChoices = profiles.map(({ id, value, label, available }) =>
          ({ id, value, ...addChoice(label, available, available) }));
        const avatar = addChoice("附上角色頭像", isValidTabletopAvatar(avatarSource));
        const journal = addChoice("附上整本冒險日誌", false);
        const choices = [...profileChoices, avatar, journal];
        const options = document.createElement("div");
        options.className = "share-dialog__options";
        options.setAttribute("role", "group");
        options.setAttribute("aria-label", "分享方式");
        const status = document.createElement("p");
        const exportCharacter = document.createElement("button");
        exportCharacter.type = "button";
        exportCharacter.className = "app-dialog__button";
        exportCharacter.hidden = true;
        exportCharacter.addEventListener("click", () => dialog.close({ exportCharacter: true, includeJournal: journal.check.checked }));
        let busy = false;
        const updateControls = () => {
          avatar.label.hidden = !avatar.available;
          journal.label.hidden = !journal.available;
          attachments.hidden = !profileChoices.length && !avatar.available && !journal.available;
          choices.forEach(choice => { choice.check.disabled = busy || !choice.available; });
          cards.forEach(card => { card.button.disabled = busy || Boolean(card.unavailable); });
        };
        const clearError = () => {
          status.hidden = true;
          status.classList.remove("is-error");
          exportCharacter.hidden = true;
        };
        for (const { check } of choices) check.addEventListener("change", clearError);
        const prepareSnapshot = async () => {
          const snapshot = { ...state };
          for (const { id, value, check, available } of profileChoices) {
            if (available && check.checked) snapshot[id] = value;
          }
          const extras = {};
          if (avatar.check.checked) {
            try {
              preparedAvatar ||= await window.TabletopAvatar.prepareForShare(avatarSource);
              extras.avatar = preparedAvatar;
            } catch (_error) {
              throw Object.assign(new Error("無法處理角色頭像。你可以取消勾選頭像後再分享。"), { code: "share_attachment" });
            }
          }
          if (journal.check.checked) {
            try {
              const { book } = await window.WorkspaceBackup.readJournal(owner);
              if (!book.entries.length) throw new Error("日誌目前沒有頁面。");
              extras.journal = book;
            } catch (_error) {
              throw Object.assign(new Error("無法取得冒險日誌。你可以重試，或取消勾選日誌後再分享。"), { code: "share_attachment" });
            }
          }
          validateCharacterState(snapshot);
          if (Object.keys(extras).length) snapshot.__shareAttachments = extras;
          assertCharacterJsonSize(JSON.stringify(snapshot));
          return snapshot;
        };
        const choose = async card => {
          if (busy || closed) return;
          busy = true;
          clearError();
          updateControls();
          card.button.setAttribute("aria-busy", "true");
          status.hidden = false;
          status.textContent = card.short ? "正在建立短網址…" : "正在建立完整資料網址…";
          try {
            const snapshot = await prepareSnapshot();
            if (closed) return;
            if (card.short) {
              shortUrlController = new AbortController();
              dialog.close(await window.ShortShare.create(snapshot, { signal: shortUrlController.signal }));
            } else {
              const url = new URL(SHARE_OFFLINE_BUILD ? "https://twd20.com/" : location.href);
              url.searchParams.delete("character");
              url.hash = await encodeStateToHash(snapshot);
              permanentUrl = url.href;
              if (!closed) dialog.close(permanentUrl);
            }
          } catch (error) {
            if (closed) return;
            const rawTooLarge = error instanceof RangeError || error.code === "share_too_large";
            const shortTooLarge = error.code === "compressed_share_too_large";
            const tooLarge = rawTooLarge || shortTooLarge;
            const hasAttachments = choices.some(choice => choice.check.checked);
            if (tooLarge) {
              const limit = shortTooLarge ? "角色資料超過短網址容量（gzip 256 KiB）。" : "角色資料超過分享容量（2 MiB）。";
              const adjust = hasAttachments ? "你可以取消勾選附件後重試。" : "你可以匯出 JSON。";
              const fullUrl = shortTooLarge ? "也可以改用完整資料網址。" : "";
              exportCharacter.hidden = false;
              exportCharacter.classList.toggle("app-dialog__button--primary", !hasAttachments);
              exportCharacter.textContent = journal.check.checked ? "匯出角色備份（含冒險日誌）" : "匯出純角色資料";
              status.textContent = limit + adjust + fullUrl;
            } else if (error.code === "share_attachment") {
              status.textContent = error.message;
            } else if (error.code === "short_share_disabled") {
              status.textContent = "短網址暫停建立。你可以改用完整資料網址。";
            } else {
              status.textContent = card.short ? "短網址建立失敗，請稍後再試，或改用完整資料網址。"
                : "完整資料網址建立失敗，請稍後再試。";
            }
            status.classList.add("is-error");
          } finally {
            shortUrlController = null;
            if (!closed) {
              busy = false;
              updateControls();
              card.button.removeAttribute("aria-busy");
              (exportCharacter.classList.contains("app-dialog__button--primary") && !exportCharacter.hidden
                ? exportCharacter : card.button).focus();
            }
          }
        };
        const cards = [
          ...(SHARE_OFFLINE_BUILD ? [] : [{
            short: true,
            title: "建立短網址",
            description: "網址簡短，方便傳送到 LINE、Discord 或其他聊天室。",
            detail: SHARE_SHORT_URL_NOTE,
            detailIcon: "clock",
            unavailable: getShortShareUnavailableReason()
          }]),
          {
            title: "建立完整資料網址",
            description: "角色資料直接包含在網址中。傳送時請保留完整網址。",
            detail: SHARE_FULL_URL_NOTE,
            detailIcon: "info"
          }
        ];
        cards.forEach(option => {
          // Phrasing-only children keep the whole card a valid button.
          const card = option.button = document.createElement("button");
          card.type = "button";
          card.className = "share-dialog__option";
          card.disabled = Boolean(option.unavailable);

          const heading = document.createElement("span");
          heading.className = "share-dialog__heading";
          heading.append(makeShareDialogIcon("link"), document.createTextNode(option.title));

          const description = document.createElement("span");
          description.className = "share-dialog__description";
          description.textContent = option.description;

          const detail = document.createElement("span");
          detail.className = "share-dialog__detail";
          detail.append(makeShareDialogIcon(option.detailIcon), document.createTextNode(option.detail));

          card.append(heading, description, detail);
          if (option.unavailable) {
            const unavailable = document.createElement("span");
            unavailable.className = "share-dialog__unavailable";
            unavailable.textContent = option.unavailable;
            card.appendChild(unavailable);
          }
          card.addEventListener("click", () => choose(option));
          options.appendChild(card);
        });
        options.addEventListener("keydown", event => {
          if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
          const enabled = cards.map(card => card.button).filter(button => !button.disabled);
          const index = enabled.indexOf(event.target.closest(".share-dialog__option"));
          if (index < 0) return;
          event.preventDefault();
          enabled[(index + (event.key === "ArrowDown" ? 1 : enabled.length - 1)) % enabled.length].focus();
        });

        const privacy = document.createElement("p");
        privacy.className = "share-dialog__privacy";
        privacy.append(
          makeShareDialogIcon("info"),
          document.createTextNode("請勿填寫個人資料或敏感資訊。")
        );

        status.className = "share-dialog__status";
        status.setAttribute("role", "status");
        status.setAttribute("aria-live", "polite");
        status.hidden = true;
        updateControls();
        body.append(attachments, options, status, exportCharacter, privacy);
        if (owner) {
          window.AdventureJournal.countPages(owner).then(count => {
            if (closed) return;
            journal.available = count > 0;
            if (count) journal.name.textContent = `附上整本冒險日誌（${count} 頁）`;
            updateControls();
          }, () => {
            if (closed) return;
            journal.available = true;
            updateControls();
          });
        }
      },
      actions: [{ label: "取消", value: false }],
      initialFocus: "content"
    });
    if (shareUrl?.exportCharacter) {
      await window.WorkspaceBackup.download("character", { trigger: document.getElementById("utility-menu-toggle"),
        includeJournal: shareUrl.includeJournal });
    } else if (typeof shareUrl === "string") {
      // Scanning the QR code never reaches the copy button, so count the share here.
      window.twAnalytics?.track?.("character_shared");
      await showShareLinkDialog(shareUrl, { renderQr: SHARE_OFFLINE_BUILD || shareUrl === permanentUrl ? null : renderShareLinkQr });
    }
  } catch (error) {
    // RangeError：角色資料超過大小限制（encodeStateToHash 的檢查），重試也一樣。
    window.AppDialog.notify(error instanceof RangeError ? "角色資料太大，無法產生分享網址，重試也不會成功。請先刪減過長的文字。"
      : "分享網址產生失敗，請稍後再試。", { tone: "error" });
  } finally {
    shareDialogPending = false;
  }
}

function makeShareDialogIcon(name) {
  const iconPaths = {
    link: '<path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>'
  };
  const icon = document.createElement("span");
  icon.className = "share-dialog__icon";
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + iconPaths[name] + "</svg>";
  return icon;
}

// The second share step: nothing reaches the clipboard until the player presses copy.
async function showShareLinkDialog(shareUrl, { renderQr = null } = {}) {
  let copyButton = null;
  const closed = window.AppDialog.showContent({
    title: renderQr ? "短網址已建立" : "完整資料網址已建立",
    variant: "share-link",
    trigger: document.getElementById("utility-menu-toggle"),
    showActions: false,
    renderContent(body) {
      if (renderQr) {
        const qr = document.createElement("div");
        qr.className = "share-link__qr";
        renderQr(qr, shareUrl);
        body.appendChild(qr);
      }

      const note = document.createElement("p");
      note.className = "share-dialog__detail";
      const noteText = renderQr
        ? SHARE_SHORT_URL_NOTE
        : shareUrl.length > 4000
          ? "完整資料網址沒有到期日。傳送時請保留完整網址。網址較長，也可匯出純角色資料備份。"
          : "完整資料網址沒有到期日。傳送時請保留完整網址。";
      note.append(makeShareDialogIcon(renderQr ? "clock" : "info"), document.createTextNode(noteText));

      const input = document.createElement("input");
      input.type = "text";
      input.className = "share-link__url";
      input.readOnly = true;
      input.value = shareUrl;
      input.spellcheck = false;
      input.autocomplete = "off";
      input.setAttribute("aria-label", "分享連結");
      input.dataset.stateTransient = "true";
      ["focus", "click"].forEach(type => input.addEventListener(type, () => input.select()));

      copyButton = document.createElement("button");
      copyButton.type = "button";
      copyButton.className = "app-dialog__button app-dialog__button--primary share-link__copy";
      copyButton.textContent = "複製連結";
      copyButton.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(shareUrl);
          window.AppDialog.notify("連結已複製。", { tone: "success" });
        } catch (error) {
          input.focus();
          input.setSelectionRange(0, input.value.length);
          window.AppDialog.notify("瀏覽器未允許自動複製，已選取連結，請手動複製。", { tone: "error" });
        }
      });

      body.append(note, input, copyButton);
    }
  });
  // Starting on the button keeps screen readers from reading the whole URL aloud.
  copyButton.focus();
  await closed;
}
