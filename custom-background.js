(function attachCustomBackground(globalScope) {
  "use strict";

  // Keep the definition separate from the preset catalog used by creation helpers.
  const abilities = ["力量", "敏捷", "體質", "智力", "感知", "魅力"];
  const abilityIds = Object.freeze({ 力量: "str", 敏捷: "dex", 體質: "con", 智力: "int", 感知: "wis", 魅力: "cha" });
  let background = null;
  let previousSelection = "";
  let editing = false;

  // 起源專長（專長 ID 與選單文字），依專長選單順序；自創專長帶 user（選單收進最後一組「自創專長」）。
  function originFeats() {
    return Object.entries(globalScope.getAllFeatRules()).filter(([, rule]) => rule.type === "origin")
      .map(([id, rule]) => ({ value: id, label: globalScope.getFeatText(id).label, ...(rule.source === "user" ? { user: true } : {}) }));
  }

  function normalize(value) {
    if (!value || typeof value !== "object") return null;
    const name = typeof value.名稱 === "string" ? value.名稱.trim() : "";
    const selectedAbilities = typeof value.屬性 === "string" ? value.屬性.split(",") : [];
    const skills = typeof value.技能熟練 === "string" ? value.技能熟練.split(",") : [];
    if (!name || Array.from(name).length > 4
      || selectedAbilities.length !== 3 || new Set(selectedAbilities).size !== 3
      || selectedAbilities.some(ability => !abilities.includes(ability))
      || skills.length !== 2 || new Set(skills).size !== 2
      || skills.some(skill => !Object.hasOwn(globalScope.CharacterSkillAbilities, skill))
      || !originFeats().some(option => option.value === value.專長)
      || !globalScope.ToolProficiencyCatalog.isTool(value.工具熟練)) return null;
    return {
      名稱: name, 擴充: true, 屬性: selectedAbilities.join(","), 專長: value.專長,
      技能熟練: skills.join(","), 工具熟練: value.工具熟練,
      // Older character saves have neither equipment A nor a description limit.
      // Preserve their text on restore; require the current fields when editing.
      裝備: "A、B 二擇一", 裝備A: typeof value.裝備A === "string" ? value.裝備A : "", 裝備B: "50 金幣",
      描述: typeof value.描述 === "string" ? value.描述 : ""
    };
  }

  // 與內建背景（backgroundRules）相同結構的規則，供 getBackgroundRules("custom") 使用；存檔仍是上面的中文欄位。
  // 自訂背景的裝備 A 是自由文字，沒有結構化裝備。
  function toRules(value) {
    return {
      name: value.名稱, source: "custom",
      abilities: value.屬性.split(",").map(label => abilityIds[label]),
      feat: { id: value.專長 },
      skills: value.技能熟練.split(","),
      tool: { fixed: value.工具熟練 }
    };
  }

  // 存檔的屬性與技能維持半形逗號（舊存檔、JSON 與分享都是這個格式），只有顯示時改用頓號。
  const displayList = text => text.split(",").join("、");

  function syncControls() {
    const select = document.getElementById("background");
    // 選單最後一組「自創背景」只有這一項：寫好後顯示名稱（分享頁加「(自創)」），還沒寫時是「自訂」。
    select.querySelector('option[value="custom"]').textContent = background?.名稱 ? globalScope.formatUserContentName(background.名稱) : "自訂";
    const editButton = document.getElementById("custom-background-edit");
    editButton.hidden = select.value !== "custom" || !background;
    select.closest(".basic-pair-card").classList.toggle("basic-pair-card--custom-background", !editButton.hidden);
  }

  function render(target) {
    target.replaceChildren();
    if (!background) {
      target.textContent = "請先完成自訂背景";
      return;
    }
    const block = document.createElement("div");
    block.className = "background-guide-block";
    for (const [label, text] of [
      ["背景", globalScope.formatContentSourceName(background.名稱, "custom")], ["屬性", displayList(background.屬性)],
      ["專長", globalScope.getFeatName?.(background.專長) || background.專長], ["技能熟練", displayList(background.技能熟練)],
      ["工具熟練", background.工具熟練]
    ]) {
      const row = document.createElement("div");
      const heading = document.createElement("strong");
      heading.textContent = `${label}：`;
      row.append(heading, document.createTextNode(text));
      // The panel title already names the background; keep the row in the details for consumers.
      row.hidden = label === "背景";
      block.appendChild(row);
    }
    const equipment = document.createElement("div");
    equipment.className = "background-guide-block background-guide-section custom-background-equipment";
    for (const [label, text] of [["裝備：", background.裝備], ["(A) ", background.裝備A || "尚未填寫"], ["(B) ", background.裝備B]]) {
      const row = document.createElement("div");
      const heading = document.createElement("strong");
      heading.textContent = label;
      row.append(heading, document.createTextNode(text));
      equipment.appendChild(row);
    }
    const description = document.createElement("div");
    description.className = "background-guide-description custom-background-description";
    description.textContent = background.描述;
    target.append(block, equipment, description);
  }

  async function open(trigger = document.getElementById("background")) {
    if (editing) return;
    editing = true;
    // Share mode can inspect the shared background but never change it.
    const readOnly = globalScope.SHARE_MODE === true;
    const returnSelection = previousSelection;
    const fields = {};
    const content = document.createElement("div");
    content.className = "custom-background-form";

    function field(id, label, options, value = "", parent = content) {
      const wrapper = document.createElement("label");
      wrapper.className = "app-dialog__number-field";
      wrapper.htmlFor = `custom-background-${id}`;
      wrapper.appendChild(document.createTextNode(label));
      const input = document.createElement(options ? "select" : id === "name" ? "input" : "textarea");
      input.id = wrapper.htmlFor;
      input.dataset.stateTransient = "true";
      input.required = id !== "description";
      input.setAttribute("aria-describedby", "custom-background-error");
      if (options) {
        input.appendChild(new Option("請選擇", ""));
        globalScope.appendUserGroupedOptions(input, options.map(option => typeof option === "string" ? { value: option, label: option } : option), "feat");
      } else if (id !== "name") {
        input.rows = id === "description" ? 4 : 3;
        input.maxLength = id === "description" ? 500 : 100;
      } else {
        input.type = "text";
        input.maxLength = 4;
        input.autocomplete = "off";
      }
      input.value = value;
      if (readOnly) {
        if (options) input.disabled = true;
        else input.readOnly = true;
      }
      wrapper.appendChild(input);
      parent.appendChild(wrapper);
      fields[id] = input;
      return input;
    }

    function group() {
      const row = document.createElement("div");
      row.className = "custom-background-field-group";
      content.appendChild(row);
      return row;
    }

    field("name", "名稱（最多四字）", null, background?.名稱);
    const selectedAbilities = background?.屬性.split(",") || [];
    const abilityGroup = group();
    for (let i = 0; i < 3; i++) field(`ability-${i}`, `屬性 ${i + 1}`, abilities, selectedAbilities[i], abilityGroup);
    field("feat", "起源專長", originFeats(), background?.專長);
    const skills = Object.keys(globalScope.CharacterSkillAbilities);
    const selectedSkills = background?.技能熟練.split(",") || [];
    const skillGroup = group();
    for (let i = 0; i < 2; i++) field(`skill-${i}`, `技能熟練 ${i + 1}`, skills, selectedSkills[i], skillGroup);
    field("tool", "工具熟練", globalScope.ToolProficiencyCatalog.allTools, background?.工具熟練);
    field("equipment-a", "裝備 A (必填)", null, background?.裝備A);
    const equipment = document.createElement("p");
    equipment.textContent = "裝備 B：50 金幣";
    content.appendChild(equipment);
    field("description", "描述（選填，最多500字，僅供顯示）", null, background?.描述);
    const error = document.createElement("p");
    error.id = "custom-background-error";
    error.className = "app-dialog__number-error";
    error.setAttribute("role", "alert");
    content.appendChild(error);

    if (readOnly) {
      await globalScope.AppDialog.showContent({
        title: "自訂背景", variant: "custom-background", trigger,
        message: "分享模式：自訂背景僅供查看，不可更改。",
        content, initialFocus: "content", confirmLabel: "關閉"
      });
      editing = false;
      return;
    }

    let draft = null;
    const saved = await globalScope.AppDialog.showContent({
      title: "自訂背景", variant: "custom-background", trigger,
      message: "填妥名稱、選項、裝備(A)的內容之後才能存檔；三項屬性及兩項技能熟練各自不可重複。只能選擇起源專長，初始裝備的總價不能超過 50GP，不能購買軍用武器和護甲，剩餘金幣可以保留。",
      content, initialFocus: "content", confirmLabel: "儲存背景", cancelLabel: "取消",
      resolveConfirm() {
        Object.values(fields).forEach(input => input.removeAttribute("aria-invalid"));
        const values = group => Object.entries(fields).filter(([id]) => id.startsWith(`${group}-`)).map(([, input]) => input.value);
        const badField = Object.entries(fields).find(([id, input]) => id !== "description" && !input.value.trim())?.[1]
          || Object.values(fields).find(input => input.maxLength >= 0 && Array.from(input.value).length > input.maxLength)
          || (["ability", "skill"].flatMap(group => {
            const seen = new Set();
            return Object.entries(fields).filter(([id]) => id.startsWith(`${group}-`)).filter(([, input]) => {
              if (seen.has(input.value)) return true;
              seen.add(input.value);
              return false;
            }).map(([, input]) => input);
          })[0]);
        draft = normalize({
          名稱: fields.name.value, 屬性: values("ability").join(","), 專長: fields.feat.value,
          技能熟練: values("skill").join(","), 工具熟練: fields.tool.value,
          裝備A: fields["equipment-a"].value.trim(), 描述: fields.description.value
        });
        if (badField || !draft) {
          error.textContent = "請填寫一至四字的名稱、所有選項及裝備 A，避免重複的屬性或技能；裝備 A 最多100字，描述最多500字。";
          const invalid = badField || fields.name;
          invalid.setAttribute("aria-invalid", "true");
          invalid.focus();
          return false;
        }
        return true;
      }
    });
    const select = document.getElementById("background");
    if (saved) {
      background = draft;
      select.value = "custom";
    } else {
      select.value = returnSelection;
    }
    previousSelection = select.value;
    // Keep editing set while notifying existing rendering and autosave handlers.
    // 與玩家直接操作選單相同，背景選擇記憶才會處理這次切換；取消時選單回到原值，記憶不動。
    const change = new Event("change", { bubbles: true });
    change.dndCharacterSelectionCommitted = true;
    select.dispatchEvent(change);
    editing = false;
  }

  globalScope.CustomBackground = Object.freeze({
    getState: () => background ? { ...background } : null,
    getRules: () => background ? toRules(background) : null,
    restore(value) { background = normalize(value); syncControls(); },
    open,
    render,
    handleSelection(restoring) {
      const selection = document.getElementById("background").value;
      if (restoring || editing || selection !== "custom" || background) {
        previousSelection = selection;
      } else {
        // Commit the background switch only after the whole form is valid.
        document.getElementById("background").value = previousSelection;
        void open();
      }
      syncControls();
    }
  });
})(window);
