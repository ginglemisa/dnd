(function attachAppDialog(globalScope) {
  let activeDialog = null;
  const MAX_TOASTS = 3;
  const LONG_MESSAGE_LENGTH = 50;
  const TOAST_MOTION_MS = 220;
  const TOAST_SWIPE_SLOP = 8;
  const TOAST_FLICK_SPEED = 0.45; // px/ms
  const TOAST_FLICK_DISTANCE = 40;
  const toastTimers = new Map();

  function getFocusableElements(root) {
    return Array.from(root.querySelectorAll(
      "button:not(:disabled), textarea:not(:disabled), input:not(:disabled), select:not(:disabled), [href], [tabindex]:not([tabindex='-1'])"
    )).filter((element) => element.tabIndex >= 0 && !element.closest("[inert]") && !isSkippedRadio(element, root)
      && element.getAttribute("aria-hidden") !== "true" && element.getClientRects().length > 0);
  }

  // Tab stops only on the checked radio of a group; the others are reached with arrow keys.
  function isSkippedRadio(element, root) {
    return element.type === "radio" && element.name && !element.checked
      && Array.from(root.querySelectorAll("input[type=radio]:checked")).some(radio => radio.name === element.name && !radio.disabled);
  }

  const NON_TEXT_INPUT_TYPES = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);

  // Fields that bring up the on-screen keyboard.
  function isTextEntry(element) {
    if (!(element instanceof HTMLElement)) return false;
    if (element instanceof HTMLTextAreaElement || element.isContentEditable) return true;
    return element instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(element.type);
  }

  // Track only the elements this dialog made inert. Elements already inert belong
  // to another lock (quick build, tour, a parent dialog) that may be released while
  // this dialog is open; restoring a snapshot would lock them again.
  function setBackgroundInert(dialogRoot) {
    const changed = new Set();
    document.querySelectorAll("body > *").forEach((element) => {
      if (!(element instanceof HTMLElement) || element === dialogRoot || element.id === "app-toast" || element.id === "scroll-buttons" || element.inert) return;
      element.inert = true;
      changed.add(element);
    });
    return changed;
  }

  function restoreBackground(changed) {
    changed?.forEach((element) => {
      if (element.isConnected && element.inert) element.inert = false;
    });
  }

  function ensureToastStack() {
    let stack = document.getElementById("app-toast");
    if (stack) return stack;
    stack = document.createElement("div");
    stack.id = "app-toast";
    stack.className = "app-toast-stack";
    stack.setAttribute("aria-live", "polite");
    stack.setAttribute("aria-relevant", "additions text");
    // Toasts own their pointer interactions; do not trigger delegated page actions.
    ["pointerdown", "pointerup", "click", "dblclick", "contextmenu"].forEach(type => {
      stack.addEventListener(type, event => event.stopPropagation());
    });
    document.body.appendChild(stack);
    return stack;
  }

  function prefersReducedToastMotion() {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  }

  function reflowToasts(stack, mutate) {
    const previous = new Map(Array.from(stack.children, toast => [toast, toast.getBoundingClientRect().top]));
    mutate();
    if (prefersReducedToastMotion()) return;
    Array.from(stack.children).forEach(toast => {
      const oldTop = previous.get(toast);
      if (oldTop === undefined) return;
      const offset = oldTop - toast.getBoundingClientRect().top;
      if (Math.abs(offset) > 1) {
        toast.animate([{ translate: `0 ${offset}px` }, { translate: "0 0" }], {
          duration: TOAST_MOTION_MS,
          easing: "ease-out"
        });
      }
    });
  }

  // 空白不算字。
  const messageLength = message => Array.from(message.replace(/\s/g, "")).length;
  const isLongMessage = message => messageLength(message) > LONG_MESSAGE_LENGTH;

  // 3 秒發現訊息，每字再加 0.2 秒閱讀，最短 5 秒、最長 10 秒。長訊息讀不完，留到玩家自己關。
  function getToastDuration(message) {
    if (isLongMessage(message)) return Infinity;
    return Math.min(10000, Math.max(5000, 3000 + messageLength(message) * 200));
  }

  const isPersistentToast = toast => toast.dataset.persistent === "true";

  function createToastCloseButton(toast) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "app-toast__close";
    button.setAttribute("aria-label", "關閉提示");
    button.textContent = "×";
    // 按住「×」不算拖曳，否則放開時點不到按鈕。
    button.addEventListener("pointerdown", event => event.stopPropagation());
    button.addEventListener("click", () => removeToast(toast));
    return button;
  }

  // Stops the countdown and returns the time left; 0 when the toast had no timer.
  function clearToastTimer(toast) {
    const timer = toastTimers.get(toast);
    if (!timer) return 0;
    window.clearTimeout(timer.id);
    toastTimers.delete(toast);
    return timer.id ? Math.max(0, timer.expiresAt - performance.now()) : timer.remaining;
  }

  function removeToast(toast, frames, duration = TOAST_MOTION_MS) {
    clearToastTimer(toast);
    if (!toast.isConnected || toast.dataset.dismissing) return;
    const finish = () => {
      if (toast.isConnected) reflowToasts(toast.parentElement, () => toast.remove());
    };
    if (prefersReducedToastMotion()) return finish();
    toast.dataset.dismissing = "true";
    toast.setAttribute("aria-hidden", "true");
    toast.animate(frames || [
      { translate: "0 0", opacity: 1 },
      { translate: "0 -0.5rem", opacity: 0 }
    ], { duration, easing: "ease-out" }).finished.then(finish, finish);
  }

  // 離開畫面時只記下剩餘時間，回來再繼續倒數。Infinity 表示不自動消失。
  function scheduleToastRemoval(toast, remaining) {
    const paused = document.hidden || remaining === Infinity;
    toastTimers.set(toast, {
      id: paused ? 0 : window.setTimeout(() => removeToast(toast), remaining),
      expiresAt: performance.now() + remaining,
      remaining
    });
  }

  if (typeof document !== "undefined") document.addEventListener?.("visibilitychange", () => {
    for (const toast of [...toastTimers.keys()]) scheduleToastRemoval(toast, clearToastTimer(toast));
  });

  // Speed over the last moments before release, in px/ms; 0 when the pointer rested first.
  function toastReleaseVelocity(samples, releaseTime) {
    const last = samples[samples.length - 1];
    if (samples.length < 2 || releaseTime - last.t > 70) return 0;
    return (last.x - samples[0].x) / Math.max(8, last.t - samples[0].t);
  }

  function enableToastSwipe(toast) {
    let gesture = null;
    toast.addEventListener("pointerdown", event => {
      if ((event.pointerType === "mouse" && event.button !== 0) || event.isPrimary === false || gesture || toast.dataset.dismissing) return;
      const remaining = clearToastTimer(toast);
      gesture = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        travel: 0,
        deltaX: 0,
        moving: false,
        // Mouse drags keep the distance-only rule.
        flickable: event.pointerType !== "mouse",
        samples: [{ t: event.timeStamp, x: event.clientX }],
        remaining
      };
      toast.setPointerCapture?.(event.pointerId);
    });
    toast.addEventListener("pointermove", event => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const travel = event.clientX - gesture.startX;
      const deltaY = event.clientY - gesture.startY;
      if (!gesture.moving && (Math.abs(travel) < TOAST_SWIPE_SLOP || Math.abs(travel) <= Math.abs(deltaY))) return;
      const { samples } = gesture;
      samples.push({ t: event.timeStamp, x: event.clientX });
      while (samples.length > 2 && event.timeStamp - samples[0].t > 100) samples.shift();
      gesture.moving = true;
      gesture.travel = travel;
      // Start from rest instead of jumping by the slop distance.
      const deltaX = Math.abs(travel) > TOAST_SWIPE_SLOP ? travel - Math.sign(travel) * TOAST_SWIPE_SLOP : 0;
      gesture.deltaX = deltaX;
      toast.style.transform = `translateX(${deltaX}px)`;
      toast.style.opacity = String(Math.max(0.35, 1 - Math.abs(deltaX) / toast.offsetWidth));
      if (event.cancelable) event.preventDefault();
    });
    const finish = event => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const { travel, deltaX, moving, remaining, flickable, samples } = gesture;
      gesture = null;
      if (!toast.isConnected) return;
      // A slow drag needs distance; a quick flick needs only a short one, and flicking back keeps the toast.
      const velocity = flickable && event.type === "pointerup" ? toastReleaseVelocity(samples, event.timeStamp) : 0;
      const quick = Math.abs(velocity) >= TOAST_FLICK_SPEED;
      const outward = Math.sign(velocity) === Math.sign(travel);
      const dismiss = quick
        ? outward && Math.abs(travel) >= TOAST_FLICK_DISTANCE
        : Math.abs(travel) >= Math.max(72, toast.offsetWidth * 0.25);
      if (event.type === "pointerup" && moving && dismiss) {
        const targetX = Math.sign(travel) * (window.innerWidth + toast.offsetWidth);
        // Leave at about the release speed, never slower than the usual exit.
        const duration = Math.max(120, Math.min(TOAST_MOTION_MS, Math.abs(targetX - deltaX) / Math.max(Math.abs(velocity), 0.5)));
        removeToast(toast, [
          { transform: `translateX(${deltaX}px)`, opacity: Number(toast.style.opacity) },
          { transform: `translateX(${targetX}px)`, opacity: 0 }
        ], duration);
        return;
      }
      if (moving && !prefersReducedToastMotion()) {
        toast.animate([
          { transform: `translateX(${deltaX}px)`, opacity: Number(toast.style.opacity) },
          { transform: "translateX(0)", opacity: 1 }
        ], { duration: TOAST_MOTION_MS, easing: "ease-out" });
      }
      toast.style.transform = "";
      toast.style.opacity = "";
      scheduleToastRemoval(toast, remaining);
    };
    toast.addEventListener("pointerup", finish);
    toast.addEventListener("pointercancel", finish);
    toast.addEventListener("lostpointercapture", finish);
  }

  function notify(message, options = {}) {
    if (typeof document === "undefined") return;
    const normalizedMessage = String(message || "").trim();
    if (!normalizedMessage) return;
    const stack = ensureToastStack();
    const toast = document.createElement("div");
    toast.className = "app-toast";
    toast.dataset.tone = options.tone || "info";
    toast.dataset.variant = options.variant || "default";
    const text = document.createElement("span");
    text.className = "app-toast__message";
    toast.appendChild(text);
    const duration = options.duration > 0 ? options.duration : getToastDuration(normalizedMessage);
    if (duration === Infinity) {
      toast.dataset.persistent = "true";
      toast.appendChild(createToastCloseButton(toast));
    }
    // 不自動消失的訊息一定要能關。
    if (options.passive === true && duration !== Infinity) toast.dataset.passive = "true";
    else enableToastSwipe(toast);
    reflowToasts(stack, () => {
      // 連擲時只替換上一筆短提示，保留玩家還沒關閉的長訊息。
      if (options.variant === "dice-roll") dismissToasts({ variant: "dice-roll", keepPersistent: true });
      if (stack.children.length >= MAX_TOASTS) {
        const oldest = Array.from(stack.children).find(item => !isPersistentToast(item)) || stack.firstElementChild;
        clearToastTimer(oldest);
        oldest.remove();
      }
      // 已有訊息時，先放入完整文字才能量到推移的高度。初次顯示則先讓讀屏辨認即時區域。
      if (stack.childElementCount) text.textContent = normalizedMessage;
      else window.requestAnimationFrame(() => {
        if (toast.isConnected) text.textContent = normalizedMessage;
      });
      stack.appendChild(toast);
    });
    if (!prefersReducedToastMotion()) {
      toast.animate([
        { translate: "0 0.5rem", opacity: 0 },
        { translate: "0 0", opacity: 1 }
      ], { duration: TOAST_MOTION_MS, easing: "ease-out" });
    }
    scheduleToastRemoval(toast, duration);
  }

  // Removes matching toasts at once, without the exit motion.
  function dismissToasts({ variant, keepPersistent = false } = {}) {
    document.getElementById("app-toast")?.querySelectorAll(":scope > .app-toast").forEach(toast => {
      if ((variant && toast.dataset.variant !== variant) || (keepPersistent && isPersistentToast(toast))) return;
      clearToastTimer(toast);
      toast.remove();
    });
  }

  function open(options = {}) {
    if (typeof document === "undefined") return Promise.resolve(false);
    // Only a dialog opened onto a page with no dialog animates in; nested and replacing dialogs appear at once.
    const entering = !activeDialog && !prefersReducedToastMotion();
    // 從說明內的連結開查閱視窗時，保留觸發它的那一層，關閉後回到原段落。
    const fromActiveDialog = options.stackOnTrigger && options.trigger instanceof HTMLElement && activeDialog?.root.contains(options.trigger);
    const parentDialog = activeDialog?.allowNested || fromActiveDialog ? activeDialog : activeDialog?.parentDialog || null;
    if (activeDialog && activeDialog !== parentDialog) activeDialog.close(false, false);

    const opener = options.trigger instanceof HTMLElement ? options.trigger : document.activeElement;
    const root = document.createElement("div");
    root.className = "app-dialog";
    root.setAttribute("aria-hidden", "false");
    if (options.variant) root.dataset.variant = String(options.variant);

    const surface = document.createElement("section");
    surface.className = "app-dialog__surface";
    // A text field that would open the phone keyboard gets focus only after the open motion.
    let focusAfterEntering = null;
    if (entering) {
      // The CSS plays the open motion while data-entering is set; drop it once that motion ends.
      root.dataset.entering = "true";
      let fallback = 0;
      const endEntering = event => {
        if (event && event.target !== surface) return;
        window.clearTimeout(fallback);
        surface.removeEventListener("animationend", endEntering);
        surface.removeEventListener("animationcancel", endEntering);
        delete root.dataset.entering;
        const target = focusAfterEntering;
        focusAfterEntering = null;
        // Skip when the dialog closed or the player already moved focus inside it.
        if (target?.isConnected && root.isConnected && !surface.contains(document.activeElement)) target.focus();
      };
      surface.addEventListener("animationend", endEntering);
      surface.addEventListener("animationcancel", endEntering);
      fallback = window.setTimeout(() => endEntering(), 600);
    }
    surface.setAttribute("role", options.role === "alertdialog" ? "alertdialog" : "dialog");
    surface.setAttribute("aria-modal", "true");

    const titleId = `app-dialog-title-${Date.now()}`;
    const descriptionId = `app-dialog-description-${Date.now()}`;
    const descriptions = [];
    surface.setAttribute("aria-labelledby", titleId);

    const header = document.createElement("header");
    header.className = "app-dialog__header";
    const title = document.createElement("h2");
    title.id = titleId;
    title.textContent = String(options.title || "訊息");
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "app-dialog__close";
    closeButton.setAttribute("aria-label", "關閉訊息");
    closeButton.textContent = "×";
    if (options.headerNote instanceof HTMLElement) {
      const heading = document.createElement("div");
      const note = options.headerNote;
      note.id = `${titleId}-note`;
      heading.append(title, note);
      header.appendChild(heading);
      descriptions.push(note.id);
    } else {
      header.appendChild(title);
    }
    if (options.showCloseButton !== false) header.appendChild(closeButton);

    const body = document.createElement("div");
    body.className = "app-dialog__body";
    const description = document.createElement("p");
    description.id = descriptionId;
    const message = String(options.message || "").trim();
    if (message) {
      description.textContent = message;
      body.appendChild(description);
      descriptions.push(descriptionId);
    }
    if (descriptions.length) surface.setAttribute("aria-describedby", descriptions.join(" "));

    // Content-owned choices (for example share cards) resolve through close().
    const contentControls = { close: () => {} };
    if (options.content instanceof Node) {
      body.appendChild(options.content);
    } else if (typeof options.renderContent === "function") {
      options.renderContent(body, contentControls);
    }

    const actions = document.createElement("div");
    actions.className = "app-dialog__actions";
    const cancelButton = options.cancelLabel ? document.createElement("button") : null;
    if (cancelButton) {
      cancelButton.type = "button";
      cancelButton.className = "app-dialog__button app-dialog__button--secondary";
      cancelButton.textContent = String(options.cancelLabel);
      actions.appendChild(cancelButton);
    }

    const customActions = Array.isArray(options.actions) ? options.actions : null;
    const actionButtons = [];
    let confirmButton = null;
    let confirmDisabled = options.confirmDisabled === true;
    let resolvingConfirm = false;

    if (customActions?.length) {
      customActions.forEach((action, index) => {
        const button = document.createElement("button");
        button.type = "button";
        const intent = action?.intent === "danger"
          ? "danger"
          : action?.intent === "primary"
            ? "primary"
            : "secondary";
        button.className = `app-dialog__button app-dialog__button--${intent}`;
        button.textContent = String(action?.label || "關閉");
        button.disabled = Boolean(action?.disabled);
        button.dataset.dialogActionIndex = String(index);
        if (action?.wide) button.dataset.wide = "";
        actions.appendChild(button);
        actionButtons.push(button);
      });
      customActions.forEach((action, index) => {
        if (!action?.note) return;
        const note = document.createElement("p");
        note.id = `${descriptionId}-action-${index}`;
        note.className = "app-dialog__action-note";
        note.textContent = action.note;
        actionButtons[index].setAttribute("aria-describedby", note.id);
        actions.appendChild(note);
      });
    } else {
      confirmButton = document.createElement("button");
      confirmButton.type = "button";
      confirmButton.className = `app-dialog__button app-dialog__button--${options.intent === "danger" ? "danger" : "primary"}`;
      confirmButton.textContent = String(options.confirmLabel || "知道了");
      // confirmDisabled：一開始停用，內容用 dialog.setConfirmDisabled(false) 打開（例如匯入確認要先備份或勾選）。
      confirmButton.disabled = confirmDisabled;
      actions.appendChild(confirmButton);
    }
    contentControls.setConfirmDisabled = disabled => {
      confirmDisabled = Boolean(disabled);
      if (confirmButton && !resolvingConfirm) confirmButton.disabled = confirmDisabled;
    };
    // 自訂按鈕的停用狀態寫在 actions[i].disabled（按鈕的 resolve 跑完後會重讀，呼叫端也可以直接改它）：
    // 內容用 dialog.setActionDisabled(i, true/false) 立刻套用（例如內容庫讀不懂時停用「從 JSON 檔加入」）；有按鈕正在處理時只記下，處理完再套用。
    contentControls.setActionDisabled = (index, disabled) => {
      const action = customActions?.[index];
      if (!action || !actionButtons[index]) return;
      action.disabled = Boolean(disabled);
      if (!actionButtons.some(button => button.hasAttribute("aria-busy"))) actionButtons[index].disabled = action.disabled;
    };
    contentControls.setPrimaryAction = index => {
      actionButtons.forEach((button, i) => {
        if (customActions[i]?.intent === "danger") return;
        button.classList.toggle("app-dialog__button--primary", i === index);
        button.classList.toggle("app-dialog__button--secondary", i !== index);
      });
    };
    contentControls.setActionLabel = (index, label) => {
      const action = customActions?.[index];
      const button = actionButtons[index];
      if (!action || !button) return;
      action.label = String(label);
      if (!button.hasAttribute("aria-busy")) button.textContent = action.label;
    };

    surface.append(header, body);
    // A dialog whose content holds every control (for example the share link) has no footer.
    if (options.showActions !== false) surface.appendChild(actions);
    root.appendChild(surface);
    document.body.appendChild(root);
    const inertedBackground = setBackgroundInert(root);
    document.documentElement.classList.add("app-dialog-open");

    return new Promise((resolve) => {
      let actionController = null;
      const close = (result, restoreFocus = true) => {
        if (!root.isConnected) return;
        actionController?.abort();
        document.removeEventListener("keydown", onKeyDown, true);
        restoreBackground(inertedBackground);
        if (typeof options.onClose === "function") options.onClose(result);
        root.remove();
        activeDialog = parentDialog;
        if (!activeDialog) document.documentElement.classList.remove("app-dialog-open");
        if (restoreFocus && opener instanceof HTMLElement && opener.isConnected && !opener.closest("[inert]")) {
          opener.focus();
        }
        resolve(result);
      };

      const onKeyDown = (event) => {
        if (activeDialog?.root !== root || root.inert) return;
        if (event.key === "Escape") {
          event.preventDefault();
          if (typeof options.onEscape === "function" && options.onEscape(event) === false) return;
          void requestClose();
          return;
        }
        if (event.key !== "Tab") return;
        const focusable = getFocusableElements(surface);
        if (!focusable.length) {
          event.preventDefault();
          surface.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      };

      activeDialog = { close, root, parentDialog, allowNested: Boolean(options.allowNested) };
      contentControls.close = result => close(result);
      // 玩家關閉（✕、取消、Esc、點背景）：有 confirmClose 時先問，回傳 false 就留在視窗（例如有未儲存的修改）。
      let confirmingClose = false;
      async function requestClose() {
        if (confirmingClose) return;
        if (typeof options.confirmClose === "function") {
          confirmingClose = true;
          let allowed = false;
          try { allowed = await options.confirmClose(); } finally { confirmingClose = false; }
          if (!allowed) return;
        }
        close(false);
      }
      closeButton.addEventListener("click", () => void requestClose());
      cancelButton?.addEventListener("click", () => void requestClose());
      confirmButton?.addEventListener("click", async () => {
        if (resolvingConfirm) return;
        if (typeof options.resolveConfirm !== "function") {
          close(true);
          return;
        }
        resolvingConfirm = true;
        confirmButton.disabled = true;
        try {
          const result = await options.resolveConfirm();
          if (result === false) {
            resolvingConfirm = false;
            confirmButton.disabled = confirmDisabled;
            return;
          }
          close(result === undefined ? true : result);
        } catch (error) {
          resolvingConfirm = false;
          confirmButton.disabled = confirmDisabled;
          console.error("AppDialog confirm handler failed.", error);
        }
      });
      actionButtons.forEach((button, index) => {
        button.addEventListener("click", async () => {
          if (button.disabled || actionController) return;
          const action = customActions[index];
          if (typeof action.resolve !== "function") {
            close(action?.value ?? index);
            return;
          }
          actionController = new AbortController();
          const label = button.textContent;
          actionButtons.forEach(item => { item.disabled = true; });
          button.textContent = String(action.busyLabel || label);
          button.setAttribute("aria-busy", "true");
          try {
            const result = await action.resolve(actionController.signal);
            if (result !== false) close(result === undefined ? (action.value ?? index) : result);
          } catch (error) {
            if (!actionController.signal.aborted) console.error("AppDialog action handler failed.", error);
          } finally {
            actionController = null;
            if (root.isConnected) {
              actionButtons.forEach((item, actionIndex) => { item.disabled = Boolean(customActions[actionIndex]?.disabled); });
              button.textContent = String(action.label || "關閉");
              button.removeAttribute("aria-busy");
              button.focus();
            }
          }
        });
      });
      root.addEventListener("click", (event) => {
        if (event.target === root && options.dismissOnBackdrop !== false) void requestClose();
      });
      document.addEventListener("keydown", onKeyDown, true);
      const initialTarget = options.initialFocus === "primary"
        ? (actionButtons.find(button => button.classList.contains("app-dialog__button--primary")) || confirmButton)
        : options.initialFocus === "content"
          ? getFocusableElements(body)[0]
        : (cancelButton || actionButtons[0] || confirmButton);
      if (entering && isTextEntry(initialTarget)) {
        focusAfterEntering = initialTarget;
      } else {
        // While the window still moves into place, focusing must not scroll toward its starting position.
        (initialTarget || surface).focus(entering ? { preventScroll: true } : undefined);
      }
    });
  }

  function requestNumber(options = {}) {
    let input = null;
    let error = null;
    const minimum = Number.isFinite(Number(options.min)) ? Number(options.min) : Number.NEGATIVE_INFINITY;
    const maximum = Number.isFinite(Number(options.max)) ? Number(options.max) : Number.POSITIVE_INFINITY;
    const step = Number(options.step) > 0 ? Number(options.step) : 1;
    const fieldToken = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const inputId = `app-dialog-number-${fieldToken}`;
    const hintId = `app-dialog-number-hint-${fieldToken}`;
    const errorId = `app-dialog-number-error-${fieldToken}`;

    return open({
      ...options,
      variant: "number",
      cancelLabel: options.cancelLabel || "取消",
      confirmLabel: options.confirmLabel || "套用數值",
      initialFocus: "content",
      renderContent(body) {
        const field = document.createElement("label");
        field.className = "app-dialog__number-field";
        field.htmlFor = inputId;
        field.appendChild(document.createTextNode(String(options.inputLabel || "目前值")));

        input = document.createElement("input");
        input.id = inputId;
        input.className = "app-dialog__number-input";
        input.type = "number";
        input.inputMode = options.integer === false ? "decimal" : "numeric";
        input.step = String(step);
        if (Number.isFinite(minimum)) input.min = String(minimum);
        if (Number.isFinite(maximum)) input.max = String(maximum);
        input.value = String(options.value ?? "");
        input.dataset.stateTransient = "true";

        const hint = document.createElement("span");
        hint.id = hintId;
        hint.className = "app-dialog__number-hint";
        hint.textContent = String(options.hint || "輸入要套用的數值。");

        error = document.createElement("span");
        error.id = errorId;
        error.className = "app-dialog__number-error";
        error.setAttribute("aria-live", "polite");

        input.setAttribute("aria-describedby", `${hintId} ${errorId}`);
        input.addEventListener("input", () => {
          input.removeAttribute("aria-invalid");
          error.textContent = "";
        });
        input.addEventListener("keydown", event => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          body.closest(".app-dialog__surface")
            ?.querySelector(".app-dialog__button--primary")
            ?.click();
        });

        field.append(input, hint, error);
        body.appendChild(field);
      },
      resolveConfirm() {
        const rawValue = input?.value.trim() || "";
        const value = Number(rawValue);
        const isInteger = options.integer === false || Number.isSafeInteger(value);
        const inRange = value >= minimum && value <= maximum;
        if (!rawValue || !Number.isFinite(value) || !isInteger || !inRange) {
          input?.setAttribute("aria-invalid", "true");
          if (error) {
            error.textContent = String(
              options.invalidMessage
              || (Number.isFinite(minimum) && Number.isFinite(maximum)
                ? `請輸入 ${minimum}～${maximum} 的${options.integer === false ? "數值" : "整數"}。`
                : "請輸入有效數值。")
            );
          }
          input?.focus();
          input?.select();
          return false;
        }
        return value;
      }
    });
  }

  Object.assign(globalScope, {
    AppDialog: Object.freeze({
      notify,
      dismissToasts,
      isLongMessage,
      showMessage(options) {
        return open(options);
      },
      requestDecision(options) {
        return open({ ...options, role: "alertdialog" });
      },
      requestNumber,
      showContent(options) {
        return open(options);
      }
    })
  });
})(typeof window !== "undefined" ? window : globalThis);
