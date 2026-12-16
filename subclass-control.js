(function(globalScope) {
  "use strict";

  const TITLE = "為什麼只有一個子職？";
  const MESSAGE = "本站僅內建官方公開授權的子職。\n如果你有其他子職的資料，可以自行新增，儲存後即可在角色卡上選用。";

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
          variant: "subclass-help", title: TITLE, message: MESSAGE, cancelLabel: "關閉", confirmLabel: "新增子職", trigger,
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
