(function(globalScope) {
  "use strict";

  const TITLE = "為什麼只有一個子職？";
  const MESSAGE = "本站僅內建官方公開授權的子職（SRD 5.2.1）。";
  const LIBRARY_GUIDE_KEY = "dnd.userLibraryMenuGuideSeen.v1";
  let guideSeenInPage = false;

  function renderDetails(body) {
    // 接在 AppDialog 已用 aria-describedby 關聯的說明段落內。
    const rulebook = document.createElement("strong");
    rulebook.textContent = "付費規則書";
    body.firstElementChild.append("大多數子職收錄於", rulebook, "中，未開放自由轉載。");

    const aside = document.createElement("p");
    const emphasis = document.createElement("em");
    emphasis.textContent = "我們也想多放幾個，但在密斯特拉女神的版權魔網下，我們的隱匿檢定顯然沒有勝算。";
    aside.appendChild(emphasis);
    const instructions = document.createElement("p");
    instructions.textContent = "如果你有其他子職的資料，可以自行新增，儲存後即可在角色卡上選用。";
    body.append(aside, instructions);
  }

  function openSubclassLibrary(trigger) {
    const storage = globalScope.dndStorage;
    if (guideSeenInPage || storage.getItem(LIBRARY_GUIDE_KEY) === "true") {
      // 等 AppDialog 的 onClose 返回、說明視窗移除後再開啟資料庫。
      queueMicrotask(() => globalScope.UserContent.openLibraryOverview(trigger, { kind: "subclasses" }));
      return;
    }
    const origin = document.querySelector('.app-dialog[data-variant="subclass-help"] .app-dialog__button--primary');
    void globalScope.onboardingTour.guideToMenuButton(document.getElementById("user-library-btn"), trigger, origin, () => {
      // 首次導覽與直接點選單一樣開啟總覽，之後的捷徑才篩選子職。
      void globalScope.UserContent.openLibraryOverview(trigger, {
        onOpen: () => {
          // 裝置無法儲存偏好時，至少同一頁不重播。
          if (!storage.setItem(LIBRARY_GUIDE_KEY, "true")) guideSeenInPage = true;
        }
      });
    });
  }

  function sync(select, eligible) {
    const field = select?.closest(".class-feature-option--subclass");
    if (!field) return;
    const selected = select.selectedOptions[0];
    const show = Boolean(eligible && select.disabled && selected?.value && !selected.disabled
      && !select.dataset.missingSubclass && !select.dataset.shareLocked && globalScope.SHARE_MODE !== true);
    let trigger = field.querySelector(".subclass-help-button");
    field.toggleAttribute("data-subclass-help", show);
    if (!show) {
      trigger?.remove();
      return;
    }

    if (!trigger) {
      trigger = document.createElement("button");
      trigger.className = "subclass-help-button";
      trigger.type = "button";
      trigger.setAttribute("aria-haspopup", "dialog");
      const icon = document.createElement("span");
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "ⓘ";
      trigger.append(icon);
      trigger.addEventListener("click", () => {
        void globalScope.AppDialog?.showMessage({
          variant: "subclass-help", title: TITLE, message: MESSAGE, renderContent: renderDetails,
          cancelLabel: "關閉", confirmLabel: "新增子職", trigger,
          onClose: add => {
            if (add) openSubclassLibrary(trigger);
          }
        });
      });
      field.append(trigger);
    }
    trigger.setAttribute("aria-label", `${selected.text}，查看子職選擇說明`);
  }

  globalScope.SubclassControl = Object.freeze({ sync });
})(window);
