// rule-tips.js
// 規則說明提示框：技能／規則說明詞表（skills_example_uses，含 SRD 傳奇恩惠專長的譯文）、提示標記（skillTip、createFeatureRuleTip、highlightFeatureRuleTerms），
// 以及技能／狀態說明浮層（#skillPopup；標記帶 data-tip-text 時顯示這段即時文字）與野獸資料卡浮層（#beastPopup，內容由 bestiary-viewer.js 的 BestiaryViewer.createCardElement 產生，只有怪物資料庫的 SRD 版），
// 還有角色卡數字的計算浮層（#calculation-popup）與計算說明視窗（內容由 sheet-checks.js 的 getCalculationTip 提供）。
// 同步載入，位置緊接 sheet-spells.js（原本 index.html 行內浮層程式所在處）：浮層在解析到這裡時建立，事件監聽的註冊順序與原本相同。

const { entries: skills_example_uses, aliases: SKILL_NAME_ALIASES } = ReferenceData.tips;

function normalizeSkillKey(skillName) {
  return SKILL_NAME_ALIASES[skillName] || skillName;
}

// 套組提示框的內容物文字（職業起始裝備的套組名稱）：取自 equipment-content.generated.js 的 EQUIPMENT_PACK_CONTENTS，與物品欄拆開的品項相同。
function packTipText(packName) {
  const contents = globalThis.EQUIPMENT_PACK_CONTENTS?.[packName];
  return contents ? contents.map(([name, count]) => count > 1 ? `${name} ×${count}` : name).join("、") : "";
}

function skillTip(skillName) {
  const safeLabel = String(skillName ?? "");
  return `<span class="skill-tip" data-skill="${safeLabel}">${safeLabel}</span>`;
}

// 規則說明的鍵盤可操作入口；label 須對應 skills_example_uses 的鍵，text 可另訂顯示文字。
function createFeatureRuleTip(label, text = label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "skill-tip feature-rule-tip";
  button.dataset.skill = label;
  button.textContent = text;
  button.setAttribute("aria-controls", "skillPopup");
  return button;
}

// 僅處理職業／種族的顯示 HTML，不改寫供規則、摘要與 PDF 使用的原始資料。
function highlightFeatureRuleTerms(html) {
  // 技能、抗性與藉機攻擊只接受來源中的 skillTip() 標記，避免把一般敘述或標題當成引用。
  const pattern = /優勢|劣勢/g;
  const template = document.createElement("template");
  template.innerHTML = html;
  const makeTip = createFeatureRuleTip;
  // 已有的技能連結也使用相同的鍵盤可操作入口，避免重複包裝。
  template.content.querySelectorAll("span.skill-tip").forEach(tip => {
    if (!tip.closest('a, button, select, [role="button"]')) tip.replaceWith(makeTip(tip.dataset.skill));
  });
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const boldLabel = node.parentElement?.closest("strong, b");
    if (boldLabel && /[：:]\s*$/.test(boldLabel.textContent)) continue;
    if (!node.parentElement?.closest('h1, h2, h3, h4, h5, h6, a, button, select, option, textarea, script, style, .skill-tip, .beast-tip, [role="button"], [contenteditable]')) nodes.push(node);
  }
  nodes.forEach(node => {
    const text = node.textContent;
    const matches = [...text.matchAll(pattern)];
    if (!matches.length) return;
    const fragment = document.createDocumentFragment();
    let offset = 0;
    matches.forEach(match => {
      fragment.append(text.slice(offset, match.index), makeTip(match[0]));
      offset = match.index + match[0].length;
    });
    fragment.append(text.slice(offset));
    node.replaceWith(fragment);
  });
  return decorateDndConditionTips(template.innerHTML);
}

// ====== 說明浮層 =====
// 借到目前 AppDialog 的內容層，讓浮層跟著視窗的焦點循環、層級與背景鎖。
function mountRulePopups(surface) {
  const owner = surface.closest(".app-dialog");
  const entries = [["skillPopup", hideSkillPopup], ["beastPopup", hideBeastPopup]].map(([id, hide]) => {
    const popup = document.getElementById(id);
    hide();
    return { popup, parent: popup.parentElement, hide };
  });
  surface.append(...entries.map(({ popup }) => popup).reverse());
  entries.forEach(({ popup }) => { popup.inert = false; });
  return {
    dismiss() {
      const visible = entries.find(({ popup }) => popup.style.display === "block");
      visible?.hide({ restoreFocus: true });
      return Boolean(visible);
    },
    restore() {
      const anotherDialog = Array.from(document.querySelectorAll("body > .app-dialog:not([inert])"))
        .some(dialog => dialog !== owner);
      entries.forEach(({ popup, parent, hide }) => {
        hide();
        const destination = parent.isConnected ? parent : document.body;
        destination.appendChild(popup);
        popup.inert = destination === document.body && anotherDialog;
      });
    }
  };
}

function focusRulePopupClose(popup) {
  if (popup.closest('.app-dialog[data-variant="user-official-options"]')) popup.querySelector(".close").focus({ preventScroll: true });
}

let beastPopupTrigger = null;
if (typeof document !== "undefined") (function setupBeastPopup() {
  if (document.getElementById("beastPopup")) return;

  const popup = document.createElement("div");
  popup.id = "beastPopup";
  popup.innerHTML = `<button type="button" class="close" aria-label="關閉資料卡">✕</button><div class="content"></div>`;
  document.body.appendChild(popup);

  popup.querySelector(".close").addEventListener("click", () => hideBeastPopup({ restoreFocus: true }));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && !popup.closest("[inert]")) hideBeastPopup();
  });

  // 點空白處關閉（但點到 tooltip 自己不會立刻關掉）
  document.addEventListener("click", (e) => {
    if (popup.closest("[inert]")) return;
    const clickedTip = e.target.closest(".beast-tip");
    const clickedPopup = e.target.closest("#beastPopup");
    const clickedCardTip = e.target.closest("#skillPopup") && popup.contains(skillPopupTrigger);
    if (!clickedTip && !clickedPopup && !clickedCardTip) hideBeastPopup();
  }, true);
})();

function showBeastPopup(beastKey, anchorEl) {
  const popup = document.getElementById("beastPopup");
  // 延遲載入的資料卡畫好時，浮層超出畫面底部就往上移。
  const keepInView = () => {
    if (!popup.contains(card) || popup.style.display !== "block") return;
    const rect = popup.getBoundingClientRect();
    if (rect.right > window.innerWidth - 10) popup.style.left = `${Math.max(10, window.innerWidth - rect.width - 10)}px`;
    if (rect.bottom > window.innerHeight - 10) popup.style.top = `${Math.max(10, window.innerHeight - rect.height - 10)}px`;
  };
  const card = window.BestiaryViewer?.createCardElement?.(beastKey, { onChange: keepInView });
  if (!card) return;

  beastPopupTrigger = anchorEl;
  const content = popup.querySelector(".content");
  card.querySelector(".bestiary-card").tabIndex = 0;
  content.replaceChildren(card);

  // 定位：貼近點擊文字右下角
  const r = anchorEl.getBoundingClientRect();
  popup.style.display = "block";

  // 先放在預設位置，再修正避免超出螢幕
  let left = Math.min(r.left, window.innerWidth - popup.offsetWidth - 10);
  let top  = Math.min(r.bottom + 8, window.innerHeight - popup.offsetHeight - 10);

  left = Math.max(10, left);
  top  = Math.max(10, top);

  popup.style.left = `${left}px`;
  popup.style.top  = `${top}px`;
  focusRulePopupClose(popup);
}

function hideBeastPopup({ restoreFocus = false } = {}) {
  const popup = document.getElementById("beastPopup");
  if (popup) popup.style.display = "none";
  const trigger = beastPopupTrigger;
  beastPopupTrigger = null;
  if (restoreFocus && trigger?.isConnected && !trigger.closest("[inert]")) trigger.focus({ preventScroll: true });
}

let skillPopupTrigger = null;
if (typeof document !== "undefined") (function setupSkillPopup() {
  if (document.getElementById("skillPopup")) return;

  const popup = document.createElement("div");
  popup.id = "skillPopup";
  popup.innerHTML = `<button type="button" class="close" aria-label="關閉說明">✕</button><div class="content"></div>`;
  document.body.appendChild(popup);

  popup.querySelector(".close").addEventListener("click", () => hideSkillPopup({ restoreFocus: true }));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && !popup.closest("[inert]")) hideSkillPopup();
  });
  // 狀態說明可從角色能力、專長子視窗或創角開啟；Escape 先關閉此浮層。
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !popup.classList.contains("condition-reference-popup") || popup.closest("[inert]") || popup.style.display !== "block") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    hideSkillPopup({ restoreFocus: true });
  }, true);

  document.addEventListener("click", (e) => {
    const clickedTip = e.target.closest(".skill-tip, .condition-tip");
    const clickedPopup = e.target.closest("#skillPopup");

    if (clickedTip) {
      e.preventDefault();
      e.stopPropagation();
      showSkillPopup(clickedTip.dataset.skill, clickedTip);
      return;
    }

    if (!clickedPopup && !popup.closest("[inert]")) hideSkillPopup();
  }, true);
})();

function renderSkillPopupHtml(skillLabel, conditionKey) {
  if (conditionKey) {
    const condition = getDndCondition(conditionKey);
    if (!condition) return "";
    return `<div class="title">${escapeHtml(condition.zh)} ${escapeHtml(condition.en)}</div>` +
      `<div class="condition-popup-effects">${condition.effects.map(effect =>
        `<p class="skill-popup-paragraph">${escapeHtml(effect)}</p>`).join("")}</div>`;
  }
  const normalizedKey = normalizeSkillKey(skillLabel);
  const text = skills_example_uses[normalizedKey] || packTipText(normalizedKey);
  if (!text) return "";

  const description = text.includes("\n\n")
    ? text.split(/\n\s*\n/).map(paragraph =>
        `<p class="skill-popup-paragraph">${escapeHtml(paragraph).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")}</p>`
      ).join("")
    : escapeHtml(text);
  return `
    <div class="title">${escapeHtml(skillLabel)}</div>
    <div class="monster-detail-line monster-detail-line--first">${description}</div>
  `;
}

// 依畫面當下數值產生的說明（例如魔法物品給的屬性有效值）：標記帶 data-tip-text，標題是 data-skill。
function renderDynamicTipHtml(title, text) {
  return `<div class="title">${escapeHtml(title)}</div><div class="monster-detail-line monster-detail-line--first">${escapeHtml(text)}</div>`;
}

function showSkillPopup(skillLabel, anchorEl) {
  const conditionKey = anchorEl.dataset.condition;
  const html = anchorEl.dataset.tipText !== undefined
    ? renderDynamicTipHtml(skillLabel, anchorEl.dataset.tipText)
    : renderSkillPopupHtml(skillLabel, conditionKey);
  if (!html) return;

  const popup = document.getElementById("skillPopup");
  const content = popup.querySelector(".content");
  hideSkillPopup();
  skillPopupTrigger = anchorEl;
  popup.classList.toggle("condition-reference-popup", !!conditionKey);
  if (conditionKey) {
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-label", `${getDndCondition(conditionKey).zh}狀態說明`);
  } else {
    popup.removeAttribute("role");
    popup.removeAttribute("aria-label");
  }
  content.innerHTML = html;

  const r = anchorEl.getBoundingClientRect();
  popup.style.display = "block";

  let left = Math.min(r.left, window.innerWidth - popup.offsetWidth - 10);
  let top = Math.min(r.bottom + 8, window.innerHeight - popup.offsetHeight - 10);

  left = Math.max(10, left);
  top = Math.max(10, top);

  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
  if (conditionKey) popup.querySelector(".close").focus({ preventScroll: true });
  else focusRulePopupClose(popup);
}

function hideSkillPopup({ restoreFocus = false } = {}) {
  const popup = document.getElementById("skillPopup");
  if (popup) popup.style.display = "none";
  const trigger = skillPopupTrigger;
  skillPopupTrigger = null;
  if (restoreFocus && trigger?.isConnected && !trigger.closest("[inert]")) trigger.focus({ preventScroll: true });
}

// ====== 計算浮層與計算說明視窗 =====
// 一般角色卡上標了 data-calculation 的數字（武器命中與傷害、先攻、豁免、技能、最大 HP、AC 等）：
// 點擊或聚焦後按 Enter 時，向 sheet-checks.js 的 getCalculationTip(trigger) 要內容，規則與數字都由它算，這裡只負責顯示。
// 內容：{ kind: "popup" | "dialog", title, summary?, rows: [{ label, detail?, expression?, value }], total: { label, value }, notes? }；
// 回傳 null 表示目前不提供（自動計算關閉、欄位空白等）。popup 是貼在數字下方的浮層，dialog 用 AppDialog 開視窗。
if (typeof document !== "undefined") (function setupCalculationPopup() {
  if (document.getElementById("calculation-popup")) return;

  const popup = document.createElement("div");
  popup.id = "calculation-popup";
  popup.setAttribute("role", "dialog");
  document.body.appendChild(popup);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideCalculationPopup();
    // 唯讀的數字欄可以用 Tab 聚焦；按 Enter 和點擊一樣。可以輸入時（自動計算關閉）不攔截。
    // 不是輸入框的數字（裝備頁「目前 AC」）在可以看說明時是 role="button"，Enter 與空白鍵都可以。
    const trigger = e.target.closest?.("[data-calculation]");
    const isButton = trigger?.getAttribute("role") === "button";
    if (!trigger || !(e.key === "Enter" || (isButton && e.key === " ")) || !(trigger.readOnly || isButton)) return;
    if (showCalculationTip(trigger)) e.preventDefault();
  });

  document.addEventListener("click", (e) => {
    const trigger = e.target.closest?.("[data-calculation]");
    if (trigger) {
      showCalculationTip(trigger);
      return;
    }
    if (!e.target.closest?.("#calculation-popup")) hideCalculationPopup();
  }, true);
})();

function renderCalculationPopupHtml(tip) {
  return `<div class="calculation-popup-title">${escapeHtml(tip.title)}</div>${tip.summary ? `
    <p class="calculation-popup-summary">${escapeHtml(tip.summary)}</p>` : ""}
    <div class="calculation-popup-rows">${tip.rows.map(row => `<div><span>${escapeHtml(row.label)}</span><strong>${escapeHtml(String(row.value))}</strong></div>`).join("")}</div>
    <div class="calculation-popup-total"><span>${escapeHtml(tip.total.label)}</span><strong>${escapeHtml(String(tip.total.value))}</strong></div>`;
}

function renderCalculationDialogHtml(tip) {
  const hasExpression = tip.rows.some(row => row.expression);
  const cell = (className, text) => `<td class="${className}">${escapeHtml(String(text ?? ""))}</td>`;
  const rows = tip.rows.map(row => `<tr><th scope="row">${escapeHtml(row.label)}${row.detail
    ? `<span class="calculation-dialog-detail">${escapeHtml(row.detail)}</span>` : ""}</th>${hasExpression
    ? cell("calculation-dialog-expression", row.expression) : ""}${cell("calculation-dialog-value", row.value)}</tr>`).join("");
  const notes = (tip.notes || []).map(note => `<p class="calculation-dialog-note">${String(note).split("\n").map(escapeHtml).join("<br>")}</p>`).join("");
  // 另外一段（速度的「其他移動方式」）：小標題＋一張沒有合計的表。
  const sections = (tip.sections || []).map(section => `<p class="calculation-dialog-subhead">${escapeHtml(section.title)}</p>
    <table class="calculation-dialog-table calculation-dialog-table--section"><tbody>${section.rows.map(row => `<tr><th scope="row">${escapeHtml(row.label)}${row.detail
      ? `<span class="calculation-dialog-detail">${escapeHtml(row.detail)}</span>` : ""}</th>${cell("calculation-dialog-value", row.value)}</tr>`).join("")}</tbody></table>`).join("");
  return `${tip.summary ? `<p class="calculation-dialog-summary">${escapeHtml(tip.summary)}</p>` : ""}
    <table class="calculation-dialog-table"><tbody>${rows}</tbody>
      <tfoot><tr><th scope="row">${escapeHtml(tip.total.label)}</th>${hasExpression ? "<td></td>" : ""}${cell("calculation-dialog-value", tip.total.value)}</tr></tfoot>
    </table>${sections}${notes}`;
}

// 有內容可顯示時回傳 true。
function showCalculationTip(trigger) {
  const tip = typeof getCalculationTip === "function" ? getCalculationTip(trigger) : null;
  if (!tip) {
    hideCalculationPopup();
    return false;
  }
  if (tip.kind === "dialog") {
    hideCalculationPopup();
    window.AppDialog?.showMessage({
      title: tip.title,
      variant: "calculation",
      trigger,
      renderContent(body) { body.insertAdjacentHTML("beforeend", renderCalculationDialogHtml(tip)); }
    });
    return true;
  }
  const popup = document.getElementById("calculation-popup");
  popup.innerHTML = renderCalculationPopupHtml(tip);
  popup.setAttribute("aria-label", tip.title);
  popup.style.display = "block";
  const rect = trigger.getBoundingClientRect();
  const left = Math.max(10, Math.min(rect.left, window.innerWidth - popup.offsetWidth - 10));
  const top = Math.max(10, Math.min(rect.bottom + 8, window.innerHeight - popup.offsetHeight - 10));
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
  return true;
}

function hideCalculationPopup() {
  const popup = document.getElementById("calculation-popup");
  if (popup) popup.style.display = "none";
}

// 讓共用說明浮層可用滑鼠或觸控拖移；事件委派也能涵蓋稍後建立的浮層。
if (typeof document !== "undefined") (function setupDraggableContextPopups() {
  const popupSelector = "#beastPopup, #skillPopup, #weaponRulePopup, #calculation-popup";
  let dragState = null;

  document.addEventListener("pointerdown", (event) => {
    // 已有指標正在拖曳時，不允許第二根手指覆蓋目前的拖曳狀態。
    if (dragState) return;

    const popup = event.target.closest?.(popupSelector);
    if (
      !popup ||
      event.button !== 0 ||
      event.target.closest("button, a, input, select, textarea, .close, #beastPopup .bestiary-card")
      || (popup.classList.contains("condition-reference-popup") && !event.target.closest(".title"))
    ) {
      return;
    }

    const rect = popup.getBoundingClientRect();

    dragState = {
      popup,
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      width: rect.width,
      height: rect.height
    };

    popup.setPointerCapture?.(event.pointerId);
    popup.classList.add("is-dragging");
    event.preventDefault();
  });

  document.addEventListener("pointermove", (event) => {
    if (!dragState || dragState.pointerId !== event.pointerId) return;

    const {
      popup,
      offsetX,
      offsetY,
      width,
      height
    } = dragState;

    // 水平及垂直方向各保留至少 25%，其餘最多 75% 可移出畫面。
    const visibleRatio = 0.25;

    const minLeft = -width * (1 - visibleRatio);
    const maxLeft = window.innerWidth - width * visibleRatio;
    const minTop = -height * (1 - visibleRatio);
    const maxTop = window.innerHeight - height * visibleRatio;

    const desiredLeft = event.clientX - offsetX;
    const desiredTop = event.clientY - offsetY;

    const left = Math.min(
      maxLeft,
      Math.max(minLeft, desiredLeft)
    );

    const top = Math.min(
      maxTop,
      Math.max(minTop, desiredTop)
    );

    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;

    event.preventDefault();
  }, { passive: false });

  const finishDrag = (event) => {
    if (!dragState || dragState.pointerId !== event.pointerId) return;

    const { popup, pointerId } = dragState;

    if (popup.hasPointerCapture?.(pointerId)) {
      popup.releasePointerCapture(pointerId);
    }

    popup.classList.remove("is-dragging");
    dragState = null;
  };

  document.addEventListener("pointerup", finishDrag);
  document.addEventListener("pointercancel", finishDrag);
})();

// 事件委派：不用管 class-features 何時重繪
if (typeof document !== "undefined") document.addEventListener("click", (e) => {
  const el = e.target.closest(".beast-tip");
  if (!el) return;
  const key = el.dataset.beast;
  showBeastPopup(key, el);
});
