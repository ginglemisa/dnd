function readNonNegativeInt(id) {
  const parsed = Number.parseInt(String(document.getElementById(id)?.value ?? "0").trim(), 10);
  return Number.isFinite(parsed) ? Math.max(parsed, 0) : 0;
}

// 可攜負重：力量值 ×15，種族內容檔有 carryMultiplier 時再乘上（例如歌利亞 ×2）。錢財區與物品欄負重共用。
function getCarryCapacityPounds() {
  const carryMultiplier = 15 * (getRaceRules(document.getElementById("race")?.value || "")?.carryMultiplier || 1);
  const strength = Number.parseInt(getEffectiveAbilityValue("str") || "0", 10);
  return (Number.isFinite(strength) ? Math.max(strength, 0) : 0) * carryMultiplier;
}

// 硬幣不分幣值，每 50 枚 1 磅（與錢財區「貨幣數量」相同的四種幣值）。
function getCoinWeightPounds() {
  return Object.keys(CoreRules.currency.rates).reduce((sum, id) => sum + readNonNegativeInt(`money-balance-${id}`), 0) / 50;
}

// 角色卡與快速創角共用面額與找零。創角以金幣為最大顯示單位。
function splitCopperAmount(total, largest = "pp") {
  const { rates } = CoreRules.currency;
  let remaining = Math.max(Number.parseInt(total, 10) || 0, 0);
  const result = {};
  for (const id of Object.keys(rates).reverse()) {
    if (rates[id] > rates[largest]) continue;
    result[id] = Math.floor(remaining / rates[id]);
    remaining %= rates[id];
  }
  return result;
}

function formatCoinAmount(total, largest) {
  const { labels } = CoreRules.currency;
  const parts = Object.entries(splitCopperAmount(Math.abs(total), largest))
    .filter(([, amount]) => amount)
    .map(([id, amount]) => `${amount} ${labels[id]}`);
  return `${total < 0 ? "-" : ""}${parts.join(" ") || "0 " + labels.cp}`;
}

function setupMoneyTracker() {
  const { rates, currencyIds: purchaseCurrencyIds } = CoreRules.currency;
  const ids = Object.keys(rates);
  const maxLogEntries = 100;
  const byId = (id) => document.getElementById(id);
  const balanceById = (id) => byId(`money-balance-${id}`);
  const logDataInput = byId("money-log-data");
  const historyDataInput = byId("money-history-data");
  const summaryEl = byId("money-summary");
  if (!summaryEl || !logDataInput || !historyDataInput) return;

  const toSafeInt = (raw, max = null) => {
    const parsed = Number.parseInt(String(raw ?? "0").trim(), 10);
    const safe = Number.isFinite(parsed) ? Math.max(parsed, 0) : 0;
    return max == null ? safe : Math.min(safe, max);
  };
  const parseJsonArray = (raw) => {
    try {
      const parsed = JSON.parse(String(raw || "[]"));
      return Array.isArray(parsed) ? parsed : [];
    } catch (_error) {
      return [];
    }
  };
  const toCopperValue = (values) => ids.reduce((total, id) => total + (toSafeInt(values[id]) * rates[id]), 0);
  const readBalances = () => Object.fromEntries(ids.map((id) => [id, toSafeInt(balanceById(id)?.value)]));
  const readTotal = () => toCopperValue(readBalances());
  const writeBalances = (values) => {
    ids.forEach((id) => {
      const input = balanceById(id);
      if (!input) return;
      input.value = String(toSafeInt(values[id]));
      input.dispatchEvent(new Event("change"));
    });
    const legacyEp = byId("money-balance-ep");
    if (legacyEp) {
      legacyEp.value = "0";
      legacyEp.dispatchEvent(new Event("change"));
    }
  };
  const formatAmount = total => formatCoinAmount(total);
  const updateSummary = () => {
    const total = readTotal();
    const values = readBalances();
    ids.forEach((id) => {
      const display = byId(`money-display-${id}`);
      if (display) display.textContent = String(values[id]);
    });
    const showDetails = byId("money-count-weight")?.checked;
    const coinCount = ids.reduce((sum, id) => sum + values[id], 0);
    const weight = (coinCount / 50).toFixed(2).replace(/\.00$/u, "").replace(/(\.\d)0$/u, "$1");
    summaryEl.textContent = formatAmount(total);
    const details = byId("money-balance-details");
    details?.classList.toggle("is-hidden", !showDetails);
    if (details) details.hidden = !showDetails;
    const detailToggle = byId("money-count-weight");
    detailToggle?.setAttribute("aria-expanded", String(showDetails));
    const coinWeight = byId("money-coin-weight");
    if (coinWeight) coinWeight.textContent = `共 ${coinCount} 枚硬幣・${weight} 磅`;
    const carryCapacityEl = byId("money-carry-capacity");
    if (carryCapacityEl) carryCapacityEl.textContent = String(getCarryCapacityPounds());
    window.InventoryUI?.renderWeight();
  };
  const renderLogList = () => {
    const list = byId("money-log-list");
    if (!list) return;
    const logs = parseJsonArray(logDataInput.value);
    list.innerHTML = "";
    if (!logs.length) {
      const item = document.createElement("li");
      item.textContent = "尚無紀錄";
      list.appendChild(item);
      return;
    }
    logs.forEach((entry) => {
      const item = document.createElement("li");
      if (typeof entry === "string") {
        item.textContent = entry;
      } else {
        const typeLabel = entry.type === "income" ? "收入" : entry.type === "expense" ? "支出" : "調整";
        const amount = entry.type === "adjustment" ? `→ ${formatAmount(entry.balanceAfterCopper)}` : `${entry.type === "income" ? "+" : "-"}${formatAmount(entry.amountCopper)}`;
        item.innerHTML = `<span><strong>${typeLabel}</strong>　${escapeHtml(entry.note || "未命名")}</span><span>${amount}</span>`;
      }
      list.appendChild(item);
    });
  };
  const appendLog = (entry) => {
    const logs = parseJsonArray(logDataInput.value);
    logs.unshift(entry);
    logDataInput.value = JSON.stringify(logs.slice(0, maxLogEntries));
    logDataInput.dispatchEvent(new Event("change"));
    renderLogList();
  };
  // 「復原上一筆」的快照最多 10 份（2026-12-01 使用者決定，規劃 21.36；之前 20 份）。舊存檔多的照舊讀進來，下次記交易時才裁到 10 份。
  const maxHistoryEntries = 10;
  const pushHistory = () => {
    const history = parseJsonArray(historyDataInput.value);
    history.unshift({ balance: readBalances(), logs: parseJsonArray(logDataInput.value) });
    historyDataInput.value = JSON.stringify(history.slice(0, maxHistoryEntries));
    historyDataInput.dispatchEvent(new Event("change"));
  };
  const deductCoinsWithChange = (balances, requestedParts, amountCopper) => {
    const next = { ...balances };
    let remain = amountCopper;
    ids.forEach((id) => {
      const used = Math.min(next[id], toSafeInt(requestedParts[id]), Math.floor(remain / rates[id]));
      next[id] -= used;
      remain -= used * rates[id];
    });
    [...ids].reverse().forEach((id) => {
      if (remain < rates[id]) return;
      const used = Math.min(next[id], Math.floor(remain / rates[id]));
      next[id] -= used;
      remain -= used * rates[id];
    });
    if (remain > 0) {
      const changeSource = ids.find((id) => rates[id] > remain && next[id] > 0);
      if (changeSource) {
        next[changeSource] -= 1;
        const change = splitCopperAmount(rates[changeSource] - remain);
        ids.forEach((id) => { next[id] += change[id]; });
        remain = 0;
      }
    }
    return remain === 0 ? next : splitCopperAmount(Math.max(toCopperValue(balances) - amountCopper, 0));
  };
  const recordTransaction = async ({ type, note, amountCopper, amountParts = null, allowDebt = false }) => {
    if (!Number.isFinite(amountCopper) || amountCopper <= 0) return false;
    const current = readTotal();
    const requestedAmount = amountCopper;
    if (type === "expense" && amountCopper > current && !allowDebt) {
      const shortfall = amountCopper - current;
      const confirmed = await window.AppDialog.requestDecision({
        title: "目前財產不足",
        message: `尚缺 ${formatAmount(shortfall)}。是否將目前財產扣至 0，並把不足金額記在交易名稱中？`,
        cancelLabel: "取消交易",
        confirmLabel: "記錄欠款"
      });
      if (!confirmed) return false;
      note = `${note || "未命名"}（尚欠 ${formatAmount(shortfall)}）`;
      amountCopper = current;
    }
    pushHistory();
    const currentCoins = readBalances();
    const requestedParts = amountParts || splitCopperAmount(requestedAmount);
    let nextCoins;
    if (type === "income") {
      nextCoins = Object.fromEntries(ids.map((id) => [id, currentCoins[id] + toSafeInt(requestedParts[id])]));
    } else {
      const spendParts = amountCopper === requestedAmount ? requestedParts : splitCopperAmount(amountCopper);
      nextCoins = deductCoinsWithChange(currentCoins, spendParts, amountCopper);
    }
    const next = toCopperValue(nextCoins);
    writeBalances(nextCoins);
    appendLog({ type, note: note || "未命名", amountCopper: requestedAmount, balanceAfterCopper: next, createdAt: new Date().toISOString() });
    updateSummary();
    return true;
  };

  // 舊版的 1 琥珀金幣等於 50 銅幣；載入後一次轉成十進位貨幣並清除 ep。
  const legacyEp = toSafeInt(byId("money-balance-ep")?.value);
  const migratedBalances = readBalances();
  migratedBalances.sp += legacyEp * 5;
  writeBalances(migratedBalances);

  let transactionType = "expense";
  const modalOpeners = new WeakMap();
  // Keep fixed money dialogs outside the animated/glass tab surfaces. Those
  // ancestors create containing and stacking contexts that can let later
  // equipment cards paint over a tall dialog.
  document.querySelectorAll(".money-modal").forEach((modal) => document.body.appendChild(modal));
  const openModal = (modal) => {
    if (!modal) return;
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && !modal.contains(activeElement)) {
      modalOpeners.set(modal, activeElement);
    }
    modal.inert = false;
    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
    modal.classList.remove("is-hidden");
    modal.querySelector(".money-modal-close")?.focus();
  };
  const closeModal = (modal) => {
    if (!modal) return;
    const activeElement = document.activeElement;
    const opener = modalOpeners.get(modal);
    if (activeElement instanceof HTMLElement && modal.contains(activeElement)) {
      if (opener?.isConnected && !opener.closest("[inert]")) {
        opener.focus({ preventScroll: true });
      } else {
        activeElement.blur();
      }
    }
    modalOpeners.delete(modal);
    modal.inert = true;
    modal.classList.add("is-hidden");
    modal.hidden = true;
    modal.setAttribute("aria-hidden", "true");
  };
  const setTransactionType = (type) => {
    transactionType = type;
    const transactionError = byId("money-transaction-error");
    if (transactionError) transactionError.textContent = "";
    byId("money-note")?.setAttribute("aria-invalid", "false");
    byId("money-amount")?.setAttribute("aria-invalid", "false");
    const submit = byId("money-submit-btn");
    if (submit) submit.textContent = type === "expense" ? "記錄支出" : "記錄收入";
    const title = byId("money-transaction-title");
    if (title) title.textContent = type === "expense" ? "記錄支出" : "記錄收入";
    const noteInput = byId("money-note");
    if (noteInput) noteInput.placeholder = type === "expense" ? "例如：旅店住宿" : "例如：任務報酬";
    openModal(byId("money-transaction-modal"));
    noteInput?.focus();
  };
  byId("money-type-expense")?.addEventListener("click", () => setTransactionType("expense"));
  byId("money-type-income")?.addEventListener("click", () => setTransactionType("income"));
  byId("money-submit-btn")?.addEventListener("click", async () => {
    const transactionError = byId("money-transaction-error");
    if (transactionError) transactionError.textContent = "";
    byId("money-note")?.setAttribute("aria-invalid", "false");
    byId("money-amount")?.setAttribute("aria-invalid", "false");
    const mixedDetails = document.querySelector(".money-mixed-details");
    const mixed = Object.fromEntries(ids.map((id) => [id, toSafeInt(byId(`money-${id}`)?.value, 999)]));
    const mixedTotal = mixedDetails?.open ? toCopperValue(mixed) : 0;
    const currency = byId("money-currency")?.value || "gp";
    const singleTotal = toSafeInt(byId("money-amount")?.value) * rates[currency];
    const amountCopper = mixedTotal || singleTotal;
    if (!amountCopper) {
      if (transactionError) transactionError.textContent = "請輸入大於 0 的金額。";
      byId("money-amount")?.setAttribute("aria-invalid", "true");
      byId("money-amount")?.focus();
      return;
    }
    const amountParts = mixedTotal ? mixed : Object.fromEntries(ids.map((id) => [id, id === currency ? toSafeInt(byId("money-amount")?.value) : 0]));
    const note = byId("money-note")?.value.trim();
    if (!note) {
      if (transactionError) transactionError.textContent = "請輸入交易名稱。";
      byId("money-note")?.setAttribute("aria-invalid", "true");
      byId("money-note")?.focus();
      return;
    }
    if (!(await recordTransaction({ type: transactionType, note, amountCopper, amountParts }))) return;
    byId("money-note").value = "";
    byId("money-amount").value = "0";
    ids.forEach((id) => { byId(`money-${id}`).value = "0"; });
    closeModal(byId("money-transaction-modal"));
  });

  const adjustPanel = byId("money-adjust-modal");
  byId("money-adjust-toggle")?.addEventListener("click", () => {
    ids.forEach((id) => { byId(`money-adjust-${id}`).value = readBalances()[id]; });
    openModal(adjustPanel);
  });
  byId("money-adjust-cancel")?.addEventListener("click", () => closeModal(adjustPanel));
  byId("money-adjust-save")?.addEventListener("click", () => {
    const values = Object.fromEntries(ids.map((id) => [id, toSafeInt(byId(`money-adjust-${id}`)?.value)]));
    pushHistory();
    writeBalances(values);
    appendLog({ type: "adjustment", note: byId("money-adjust-note")?.value.trim() || "手動調整餘額", amountCopper: 0, balanceAfterCopper: toCopperValue(values), createdAt: new Date().toISOString() });
    byId("money-adjust-note").value = "";
    closeModal(adjustPanel);
    updateSummary();
  });
  byId("money-undo-btn")?.addEventListener("click", () => {
    const history = parseJsonArray(historyDataInput.value);
    const previous = history.shift();
    if (!previous) return;
    historyDataInput.value = JSON.stringify(history);
    historyDataInput.dispatchEvent(new Event("change"));
    writeBalances(previous.balance || previous);
    if (Array.isArray(previous.logs)) {
      logDataInput.value = JSON.stringify(previous.logs);
      logDataInput.dispatchEvent(new Event("change"));
    }
    renderLogList();
    updateSummary();
  });
  byId("money-log-toggle")?.addEventListener("click", () => openModal(byId("money-log-modal")));
  byId("money-count-weight")?.addEventListener("change", updateSummary);
  byId("str")?.addEventListener("input", updateSummary);
  ["str", "race"].forEach((id) => byId(id)?.addEventListener("change", updateSummary));
  document.querySelectorAll(".money-modal").forEach((modal) => {
    modal.querySelector(".money-modal-close")?.addEventListener("click", () => closeModal(modal));
    modal.addEventListener("click", (event) => {
      if (event.target === modal) closeModal(modal);
    });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    document.querySelectorAll(".money-modal:not([hidden])").forEach(closeModal);
  });

  // 商店結帳入口：整張購物清單記一筆交易，再把品項加入物品欄；只以文字管理物品時合併進攜帶物品的「購買物品：」行。
  const gearNameOverrides = {
    "聖物匣（手持）": "聖物匣", "徽章（附於布料／盾牌）": "徽章", "護身符（佩戴／手持）": "護身符",
    "木製法杖（長棍）": "法杖（長棍）", "箭矢": "箭矢(20)",
    "弩矢": "弩矢(20)", "子彈，火器": "子彈(10)", "彈丸，投石索": "彈丸(20)", "針": "針(50)"
  };
  const mergePurchasedGear = (items) => {
    const gearNotes = byId("gear-notes");
    if (!gearNotes) return;
    const lines = gearNotes.value.split("\n");
    const existingItems = lines[0]?.startsWith("購買物品：") ? lines.shift().slice("購買物品：".length).split("、").filter(Boolean) : [];
    const merged = items.reduce((entries, { label, gearName, quantity }) => {
      const name = gearName || gearNameOverrides[label] || label;
      let combinedQuantity = quantity;
      const remaining = entries.filter((item) => {
        const match = item.match(/^(.*?) ×(\d+)$/u);
        if ((match ? match[1] : item) !== name) return true;
        combinedQuantity += match ? Number(match[2]) : 1;
        return false;
      });
      remaining.push(combinedQuantity === 1 ? name : `${name} ×${combinedQuantity}`);
      return remaining;
    }, existingItems);
    lines.unshift(`購買物品：${merged.join("、")}`);
    gearNotes.value = lines.join("\n");
    gearNotes.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const describePurchasedItems = (items) => items
    .map(({ label, quantity }) => (quantity === 1 ? label : `${label} ×${quantity}`))
    .join("、");
  // 彈藥依每份數量換成單發，套組由 Inventory 拆成容器與內容物，法術卷軸保留「法術名稱法術卷軸」當名稱。
  const toInventoryRequests = (items) => items.map(({ label, gearName, spellId, quantity }) => {
    const catalogItem = window.Inventory?.getCatalogItem(label);
    if (catalogItem) return { itemId: label, quantity: quantity * (catalogItem.bundle || 1) };
    const name = gearName || label;
    return name.endsWith("法術卷軸") && window.Inventory?.getCatalogItem("法術卷軸") ? { itemId: "法術卷軸", name, ...(spellId ? { spellId } : {}), quantity } : { name, quantity };
  });
  const purchaseItems = async (requestedItems, { free = false, discount = 0 } = {}) => {
    const items = (Array.isArray(requestedItems) ? requestedItems : []).map((item) => {
      const label = String(item?.name || "").trim();
      const currencyId = purchaseCurrencyIds[item?.currency];
      const amount = Number(item?.amount);
      const quantity = Number(item?.quantity);
      if (!label || !currencyId || !Number.isSafeInteger(amount) || amount < 1
        || !Number.isInteger(quantity) || quantity < 1 || quantity > 999) return null;
      const gearName = String(item.gearName || "").trim();
      const spellId = String(item.spellId || "").trim();
      return { label, gearName, spellId, quantity, currencyId, total: amount * quantity };
    });
    if (!items.length || items.includes(null) || !window.Inventory) return false;
    const textOnly = window.Inventory.isTextOnly();
    const inventoryRequests = textOnly ? [] : toInventoryRequests(items);
    // 買的東西各自成一個標籤，不併入同名物品；玩家要合併時自己拖曳。
    if (!textOnly && !window.Inventory.add(inventoryRequests, { dryRun: true, newStack: true })) {
      window.AppDialog.notify(`物品欄最多 ${window.Inventory.LIMITS.items} 筆，請先整理物品欄再結帳。`, { tone: "warning" });
      return false;
    }
    const note = describePurchasedItems(items);
    if (free) {
      appendLog({ type: "adjustment", note: `免費取得${note}`, amountCopper: 0, balanceAfterCopper: readTotal(), createdAt: new Date().toISOString() });
    } else {
      const amountParts = Object.fromEntries(ids.map((id) => [id, items
        .filter((item) => item.currencyId === id)
        .reduce((sum, item) => sum + item.total, 0)]));
      const amountCopper = discount ? items.reduce((sum, item, index) => sum +
        window.EquipmentShop.subtotal(requestedItems[index], item.total * rates[item.currencyId], discount), 0) : toCopperValue(amountParts);
      if (!(await recordTransaction({ type: "expense", note: `購買${note}`, amountCopper, amountParts: discount ? null : amountParts }))) return false;
    }
    if (textOnly) mergePurchasedGear(items);
    else window.Inventory.add(inventoryRequests, { newStack: true });
    scheduleSaveAllFields();
    return true;
  };
  // 起始裝備的金幣（職業頁、背景頁的（A）（B），inventory-ui.js）記一筆收入。
  const receiveGold = async (gold, note) => {
    const amount = toSafeInt(gold);
    if (amount < 1) return true;
    if (!(await recordTransaction({ type: "income", note, amountCopper: amount * rates.gp, amountParts: { cp: 0, sp: 0, gp: amount, pp: 0 } }))) return false;
    scheduleSaveAllFields();
    return true;
  };
  // 魔法物品商店在「只以文字管理物品」時：不扣款，名稱併入攜帶物品的「購買物品：」行。
  const addGearText = (items) => {
    mergePurchasedGear(items);
    scheduleSaveAllFields();
  };
  window.MoneyTracker = Object.freeze({ readTotal, formatAmount, purchaseItems, receiveGold, addGearText });

  renderLogList();
  updateSummary();
}
