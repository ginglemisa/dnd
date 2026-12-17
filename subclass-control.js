(function(globalScope) {
  "use strict";

  const TITLE = "為什麼只有一個子職？";
  const MESSAGE = "本站僅內建官方公開授權的子職（SRD 5.2.1）。大多數子職收錄於付費規則書中，未開放自由轉載。";

  function renderDetails(body) {
    const aside = document.createElement("p");
    const emphasis = document.createElement("em");
    emphasis.textContent = "我們也想多放幾個，但密斯特拉女神正透過魔網監控版權，而我們創站時選了守序善良。";
    aside.appendChild(emphasis);
    const instructions = document.createElement("p");
    instructions.textContent = "如果你有其他子職的資料，可以自行新增，儲存後即可在角色卡上選用。";
    body.append(aside, instructions);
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
            if (!add) return;
            const origin = document.querySelector('.app-dialog[data-variant="subclass-help"] .app-dialog__button--primary');
            void globalScope.onboardingTour.guideToMenuButton(document.getElementById("user-library-btn"), trigger, origin);
          }
        });
      });
      field.append(trigger);
    }
    trigger.setAttribute("aria-label", `${selected.text}，查看子職選擇說明`);
  }

  globalScope.SubclassControl = Object.freeze({ sync });
})(window);
