(function(globalScope) {
  "use strict";

  const TITLE = "子職選擇說明";
  const MESSAGE = "目前只有一個可選子職，這個欄位暫時無法更換。\n本站只內建官方公開授權的子職。\n想使用其他子職？請到右上角選單的「自創房規資料庫」新增。";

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
          title: TITLE, message: MESSAGE, confirmLabel: "關閉", trigger
        });
      });
      field.append(trigger);
    }
    trigger.setAttribute("aria-label", `${selected.text}，查看子職選擇說明`);
  }

  globalScope.SubclassControl = Object.freeze({ sync });
})(window);
