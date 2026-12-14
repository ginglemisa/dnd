"use strict";

const { alignments: DEITY_ALIGNMENT_MAP_ZH, domains: DEITY_DOMAIN_MAP_ZH, groups: DEITY_INFO_GROUPS } = ReferenceData.deities;

function deityAlignmentToZh(code) {
  return DEITY_ALIGNMENT_MAP_ZH[code] || code;
}

function deityDomainsToZh(domains) {
  return (Array.isArray(domains) ? domains : String(domains).split(","))
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => DEITY_DOMAIN_MAP_ZH[item] || item)
    .join("、");
}

function setupDeityInfoModal() {
  const openBtn = document.getElementById("reference-deities-btn");
  const modal = document.getElementById("deity-info-modal");
  if (!openBtn || !modal) return;

  const content = document.getElementById("deity-info-content");
  const closeBtn = modal.querySelector(".deity-info-close");

  function renderDeities() {
    if (!content || content.childElementCount) return;
    content.innerHTML = DEITY_INFO_GROUPS.map((group) => `
      <section class="deity-group">
        <h4>${escapeHtml(group.title)}</h4>
        <div class="deity-grid">
          ${group.items.map(({ name, alignment, title, role, domains, symbol, impression }) => `
            <article class="deity-item">
              <div class="deity-item-main">${escapeHtml(name)}｜${escapeHtml(deityAlignmentToZh(alignment))}</div>
              <div class="deity-item-sub">稱號：${escapeHtml(title)}</div>
              <div class="deity-item-sub">職能：${escapeHtml(role)}</div>
              <div class="deity-item-sub">領域：${escapeHtml(deityDomainsToZh(domains))}</div>
              <div class="deity-item-sub">象徵：${escapeHtml(symbol)}</div>
              <div class="deity-item-sub deity-impression">印象：${escapeHtml(impression)}</div>
            </article>
          `).join("")}
        </div>
      </section>
    `).join("");
  }

  const setOpen = (open) => {
    if (open) renderDeities();
    if (!open && modal.contains(document.activeElement)) openBtn.focus();
    modal.inert = !open;
    modal.classList.toggle("open", open);
    modal.setAttribute("aria-hidden", String(!open));
    if (open) closeBtn?.focus();
  };

  openBtn.addEventListener("click", () => setOpen(true));
  closeBtn?.addEventListener("click", () => setOpen(false));
  modal.addEventListener("click", (event) => {
    if (event.target === modal) setOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && modal.classList.contains("open")) {
      event.preventDefault();
      setOpen(false);
    }
  });
}

document.addEventListener("DOMContentLoaded", setupDeityInfoModal);
