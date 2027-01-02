/**
 * 技能／工具熟練與專精的缺項檢查（defer 載入；只在被呼叫時讀取其他模組與頁面）。
 *
 * - 只做提醒：讀技能頁的熟練／專精勾選框與工具列，不寫存檔、不改任何欄位，也沒有自己的狀態。
 *   呼叫端一律寫成 window.ProficiencyCheck?.getIssues()，拿掉這個檔案（index.html 的 script 標籤）時
 *   職業缺項提醒與 PDF 匯出前檢查會退回原本的「技能熟練未滿 4 項」「專精總數」「吟遊詩人樂器」三條。
 * - 來源一律讀內容檔的規則：背景 skills／tool、職業 skills 與 proficiencies.tools（兼職：起始職業以外的職業讀 multiclass.skills 與兼職工具列）、職業與子職能力 picks 的
 *   skill／tool／expertise、種族特質的 skillChoice、專長的 skillChoice，以及角色卡自訂內容目前生效的 grants
 *   （character-rules.js 的 getActiveEffectSources()：選的技能給的熟練與專精是指名的名額、工具熟練是幾個名額；之後的子職能力、種族特質也從這裡來）。不從顯示文字反推。
 * - 技能分不出是哪個來源給的，所以用配對：每個來源拆成名額，已勾的技能分配進名額，配不到技能的名額就是缺項。
 *   先填限制嚴的名額（背景固定項 → 清單短的 → 任選 → 技能或工具都可以），缺口因此落在範圍最寬的來源上；
 *   再怎麼勾都填不了的名額（清單內的技能全被別的名額用掉）不算缺。
 * - 算法是二分圖最大匹配（技能對名額，增廣路徑法）。名額全部由內容檔的規則依等級產生，這裡沒有寫死等級或職業：
 *   提高等級上限、加職業或專長時不用改這個檔案，只要內容檔的 picks／skillChoice 寫對。
 *   要改這個檔案的情況：出現新的「來源種類」（在 analyze() 加一段 addSlots，並在 GROUP_ORDER、sourceLabel 補上），
 *   或名額之間有互相限制的規則（選了甲就不能選乙，配對解不了，要換做法）。
 *   「熟練或專精擇一」的專長每個要試兩種算法，最多試 4 個（16 種），超過的當成熟練名額。
 * - 多勾（getExtraIssues）：配不到名額的技能或專精。只算技能、不算工具；只列在角色卡的提醒，不進匯出前檢查。
 */
(function attachProficiencyCheck(globalScope) {
  "use strict";

  const TOOL_PREFIX = "tool:";
  const SKILL_TARGET = Object.freeze({ tab: "skills", selector: "#skill-bonus-section" });
  // user*：自訂內容與專長 grants 的給予（getActiveEffectSources()，依來源分組，不分專長或子職）。
  const GROUP_ORDER = Object.freeze(["background", "classSkills", "multiclassSkills", "feature", "featureTool", "race", "feat", "userSkill", "userNamedSkill", "eitherFeat", "userEither", "userTool",
    "expertise", "featExpertise", "userExpertise", "userNamedExpertise"]);
  const MAX_LISTED_OPTIONS = 4;
  const TOOL_TARGET = Object.freeze({ tab: "skills", selector: "#tool-proficiency-list" });

  const isToolItem = item => item.startsWith(TOOL_PREFIX);
  // 名額收不收這個項目：skills 為 null 表示任何技能；工具只有 orTool 的名額收。
  function accepts(slot, item) {
    if (!isToolItem(item)) return slot.skills === null || slot.skills.has(item);
    if (!slot.orTool) return false;
    if (!slot.toolOptions || item.startsWith(TOOL_PREFIX + "new:")) return true;
    return slot.toolOptions.includes(item.slice(item.indexOf(":", TOOL_PREFIX.length) + 1));
  }
  // 填名額的先後：可選範圍小的先填，只收工具的最先、技能或工具都收的最後。
  const slotBreadth = slot => slot.toolOnly ? 0 : slot.orTool ? Infinity : slot.skills === null ? 1000 : slot.skills.size;

  // 增廣路徑：替名額找一個項目，必要時把已配對的項目讓給別的名額。
  function assign(index, slots, items, owner, seen) {
    for (const item of items) {
      if (seen.has(item) || !accepts(slots[index], item)) continue;
      seen.add(item);
      if (!owner.has(item) || assign(owner.get(item), slots, items, owner, seen)) {
        owner.set(item, index);
        return true;
      }
    }
    return false;
  }

  /**
   * current 是角色目前有的項目，universe 是全部可以有的項目（包含 current）。
   * 回傳 filled（目前已填的名額）與 missing（還沒填、補勾就能填的名額），都是 slots 的索引。
   */
  function solve(slots, current, universe) {
    const order = slots.map((slot, index) => index).sort((a, b) => slotBreadth(slots[a]) - slotBreadth(slots[b]) || a - b);
    const owner = new Map();
    const filled = order.filter(index => assign(index, slots, current, owner, new Set()));
    const done = new Set(filled);
    const missing = order.filter(index => !done.has(index)).reverse().filter(index => assign(index, slots, universe, owner, new Set()));
    return { filled, missing };
  }

  /**
   * 多勾：配不到名額的項目。count 是多的數量；candidates 是「拿掉後配對數不變」的項目，
   * 剛好等於 count 時就是多的那幾項，比 count 多時表示分不出是哪幾項。
   * certain 是沒有任何名額收的項目，一定是多勾的。
   */
  function findExtras(slots, items) {
    const matched = list => solve(slots, list, list).filled.length;
    const size = matched(items);
    const count = items.length - size;
    return {
      count,
      candidates: count ? items.filter(item => matched(items.filter(other => other !== item)) === size) : [],
      certain: items.filter(item => !slots.some(slot => accepts(slot, item)))
    };
  }

  const toSkillSet = from => Array.isArray(from) ? new Set(from) : null;

  function readSkills(doc) {
    const all = [];
    const proficient = [];
    const expertise = [];
    doc.querySelectorAll('#tab-skills .skill-grid input[id^="prof-"][data-skill-rank]').forEach(input => {
      const skill = input.dataset.skillRank;
      const expert = doc.getElementById(`exp-${skill}`)?.checked === true;
      all.push(skill);
      if (input.checked || expert) proficient.push(skill);
      if (expert) expertise.push(skill);
    });
    return { all, proficient, expertise };
  }

  // 工具列：第一列與 data-tool-source="background" 是背景，其他 data-tool-source 是職業，其餘是玩家自己新增的。
  function readToolRows(doc) {
    const rows = Array.from(doc.querySelectorAll("#tool-proficiency-list > .tool-proficiency-row"));
    const selectOf = row => row.querySelector("select");
    const manual = rows.filter(row => !row.dataset.toolSource);
    const background = new Set([manual[0], ...rows.filter(row => row.dataset.toolSource === "background")].filter(Boolean).map(globalScope.getToolRowName));
    return {
      classSelects: rows.filter(row => row.dataset.toolSource === "class" && !row.dataset.fixedClassTool).map(selectOf).filter(Boolean),
      // 兼職加入的職業的工具列（sheet-proficiencies.js 的 syncClassToolRows）：{ classId, select }。
      multiclassSelects: rows.filter(row => row.dataset.toolSource === "multiclass" && !row.dataset.fixedClassTool)
        .map(row => ({ classId: row.dataset.toolClass, select: selectOf(row) })).filter(item => item.select),
      // 玩家自填的名稱和背景相同時是同一項熟練，不能再拿來填別的名額。
      extraTools: manual.slice(1).map(globalScope.getToolRowName).filter(name => name && !background.has(name))
    };
  }

  function getUsableFeatIds() {
    if (typeof globalScope.getFeatUsageEntries !== "function") return [];
    return globalScope.getFeatUsageEntries().filter(entry => entry.value && entry.usable).map(entry => entry.value);
  }

  /** 缺項（issues）與多勾（extras）；背景、職業、等級還沒選好（或規則資料沒載入）時回傳 null，表示這項檢查不適用。 */
  function analyze() {
    const doc = globalScope.document;
    const value = id => (doc.getElementById(id)?.value || "").trim();
    const className = value("class");
    const level = Number.parseInt(value("level"), 10);
    const classRules = globalScope.getClassRules?.(className);
    const backgroundRules = globalScope.getBackgroundRules?.(value("background"));
    if (!classRules || !backgroundRules || !Number.isInteger(level) || level < 1 || typeof globalScope.getClassPicks !== "function") return null;

    const skills = readSkills(doc);
    if (!skills.all.length) return null;
    const tools = readToolRows(doc);
    const skillSlots = [];
    const expertiseSlots = [];
    // 「已熟練就改成專精」的專長（尋物好手）：熟練名額與專精名額擇一，兩種都算，取缺得少的。
    const eitherFeats = [];
    const addSlots = (list, group, count, slot) => {
      for (let i = 0; i < count; i += 1) list.push({ ...slot, group });
    };

    (backgroundRules.skills || []).forEach(skill => addSlots(skillSlots, { kind: "background", skill }, 1, { skills: new Set([skill]) }));

    // 兼職（C5）：每個職業看自己的職業等級與子職；職業技能只有起始職業拿，兼職加入的職業拿 multiclass.skills 個（從那個職業的技能清單選）。
    // 名額的 group 帶職業名稱（className），提醒寫那個職業。沒有 getCharacterClassEntries 時照舊只算起始職業。
    const entries = typeof globalScope.getCharacterClassEntries === "function" ? globalScope.getCharacterClassEntries()
      : [{ classId: className, level, subclassId: undefined }];
    const totalLevel = typeof globalScope.getCharacterTotalLevel === "function" ? globalScope.getCharacterTotalLevel() || level : level;
    entries.forEach((entry, index) => {
      const rules = globalScope.getClassRules?.(entry.classId);
      if (!rules) return;
      const classSkills = rules.skills;
      if (index === 0) {
        if (classSkills?.choose) addSlots(skillSlots, { kind: "classSkills", className: rules.name }, classSkills.choose, { skills: toSkillSet(classSkills.from) });
      } else {
        const count = Number(globalScope.getClassMulticlassProficiencies?.(entry.classId)?.skills) || 0;
        if (count) addSlots(skillSlots, { kind: "multiclassSkills", className: rules.name }, count, { skills: toSkillSet(classSkills?.from) });
      }
      globalScope.getClassPicks(entry.classId, entry.level, { kind: "skill", subclassId: entry.subclassId }).forEach(({ feature, pick, count }) => {
        addSlots(skillSlots, { kind: "feature", name: feature.name, className: rules.name }, count, { skills: toSkillSet(pick.from === "class" ? classSkills?.from : pick.from) });
      });
      globalScope.getClassPicks(entry.classId, entry.level, { kind: "tool", subclassId: entry.subclassId }).forEach(({ feature, pick, count }) => {
        const group = globalScope.ToolProficiencyCatalog?.groups.find(group => group.id === pick.from);
        if (group) addSlots(skillSlots, { kind: "featureTool", name: rules.name + feature.name, tool: group.label }, count,
          { skills: new Set(), orTool: true, toolOnly: true, toolOptions: group.options });
      });
      const expertiseGroup = { kind: "expertise", className: rules.name };
      globalScope.getClassPicks(entry.classId, entry.level, { kind: "expertise", subclassId: entry.subclassId }).forEach(({ pick, count }) => {
        addSlots(expertiseSlots, expertiseGroup, count, { skills: toSkillSet(pick.from) });
      });
    });

    // 種族特質的等級門檻看總等級（兼職時大於起始職業的等級）。
    const raceRules = globalScope.getRaceRules?.(value("race"));
    (raceRules?.traits || []).filter(trait => trait.skillChoice && (trait.level || 1) <= totalLevel).forEach(trait => {
      addSlots(skillSlots, { kind: "race", name: `${raceRules.name}${trait.name}` }, 1, { skills: toSkillSet(trait.skillChoice) });
    });

    // 同一個專長拿了好幾次（熟習）合成一條提醒；提醒寫專長名稱（自訂專長的 ID 是 user-feat-…）。
    const featGroups = new Map();
    const featGroup = (kind, featId, extra = {}) => {
      const key = `${kind}:${featId}`;
      if (!featGroups.has(key)) featGroups.set(key, { kind, name: globalScope.getFeatName?.(featId) || featId, ...extra });
      return featGroups.get(key);
    };
    getUsableFeatIds().forEach(featId => {
      const rules = globalScope.getFeatRules?.(featId);
      const choice = rules?.skillChoice;
      if (choice?.expertiseIfProficient) {
        eitherFeats.push({ group: { kind: "eitherFeat", name: globalScope.getFeatName?.(featId) || featId }, skills: new Set(choice.from) });
      } else if (choice) {
        addSlots(skillSlots, featGroup("feat", featId, { orTool: choice.orTool === true }), choice.count, { skills: toSkillSet(choice.from), orTool: choice.orTool === true });
      }
    });
    // 效果來源的給予（共用底層：專長、之後的子職能力、種族特質，getActiveEffectSources()）：選的技能給的熟練與專精
    // （指名的技能，每項一個名額），以及工具熟練的名額（只提醒，不替玩家勾）。
    // 依來源（source.kind＋source.id）分組：同一個專長拿了好幾次合成一條提醒；提醒寫來源的名稱（source.label）。
    // 固定給的技能是指名的名額；「技能頁勾 N 項」比照內建專長的 skillChoice（「已熟練改專精」同尋物好手，熟練或專精擇一）。
    // 句型另寫（一句只有一個冒號：「技藝：技能頁還要勾熟練 2 項（可選：…）。」）。
    const sourceGroups = new Map();
    const userGroup = (kind, source) => {
      const key = `${kind}:${source.kind}:${source.id}`;
      if (!sourceGroups.has(key)) sourceGroups.set(key, { kind, name: source.label || source.id, sourceKind: source.kind, user: true });
      return sourceGroups.get(key);
    };
    (globalScope.getActiveEffectSources?.() || []).forEach(({ source, effects: grants }) => {
      const skills = grants.skills;
      if (Array.isArray(skills)) skills.forEach(skill => addSlots(skillSlots, userGroup("userNamedSkill", source), 1, { skills: new Set([skill]) }));
      else if (skills?.expertiseIfProficient) {
        const group = userGroup("userEither", source);
        for (let index = 0; index < skills.choose; index += 1) eitherFeats.push({ group, skills: toSkillSet(skills.from) });
      } else if (skills?.choose) addSlots(skillSlots, userGroup("userSkill", source), skills.choose, { skills: toSkillSet(skills.from) });
      if (Number.isInteger(grants.tools)) {
        const toolOptions = source.kind === "feat" ? globalScope.getFeatRules?.(source.id)?.toolOptions : null;
        addSlots(skillSlots, userGroup("userTool", source), grants.tools, { skills: new Set(), orTool: true, toolOnly: true, toolOptions });
      }
      const expertise = grants.expertise;
      if (Array.isArray(expertise)) expertise.forEach(skill => addSlots(expertiseSlots, userGroup("userNamedExpertise", source), 1, { skills: new Set([skill]) }));
      else if (expertise?.choose) addSlots(expertiseSlots, userGroup("userExpertise", source), expertise.choose, { skills: toSkillSet(expertise.from) });
    });

    const flexibleCount = skillSlots.filter(slot => slot.orTool).length;
    const currentItems = [...skills.proficient, ...tools.extraTools.map((tool, index) => `${TOOL_PREFIX}${index}:${tool}`)];
    const allItems = [...skills.all, ...currentItems.filter(isToolItem), ...Array.from({ length: flexibleCount }, (unused, index) => `${TOOL_PREFIX}new:${index}`)];

    // 每個「擇一」的專長試兩種算法（熟練名額／專精名額），取總缺項最少的；一樣少時取多勾少的，再一樣優先當成熟練名額。
    // 多勾只看技能、不看工具：工具也能填「技能或工具」的名額，分不出多的是哪一種，寧可少報。
    let best = null;
    for (let mask = 0; mask < 1 << Math.min(eitherFeats.length, 4); mask += 1) {
      const proficiencySide = [...skillSlots];
      const expertiseSide = [...expertiseSlots];
      eitherFeats.forEach((feat, index) => ((mask >> index) & 1 ? expertiseSide : proficiencySide).push({ skills: feat.skills, group: feat.group }));
      const proficiency = solve(proficiencySide, currentItems, allItems);
      const expertise = solve(expertiseSide, skills.expertise, skills.all);
      const missingCount = proficiency.missing.length + expertise.missing.length;
      const extra = { proficiency: findExtras(proficiencySide, skills.proficient), expertise: findExtras(expertiseSide, skills.expertise) };
      const extraCount = extra.proficiency.count + extra.expertise.count;
      if (!best || missingCount < best.missingCount || (missingCount === best.missingCount && extraCount < best.extraCount)) {
        best = { missingCount, extraCount, extra, results: [[proficiencySide, proficiency], [expertiseSide, expertise]] };
      }
    }

    const filled = new Map();
    const missing = new Map();
    const missingSlots = new Map();
    const count = (map, group) => map.set(group, (map.get(group) || 0) + 1);
    best.results.forEach(([slots, result]) => {
      result.filled.forEach(index => count(filled, slots[index].group));
      result.missing.forEach(index => {
        count(missing, slots[index].group);
        missingSlots.set(slots[index].group, [...(missingSlots.get(slots[index].group) || []), slots[index]]);
      });
    });
    // 指名的技能（自訂內容選的技能）：還沒勾的那幾項。
    const isNamed = group => group.kind === "userNamedSkill" || group.kind === "userNamedExpertise";
    const namedSkills = group => {
      const names = new Set((missingSlots.get(group) || []).flatMap(slot => [...slot.skills]));
      return skills.all.filter(skill => names.has(skill));
    };
    // 這個來源還能選的技能（依內容檔清單的順序）：只有清單限制的來源才有，任選的回傳空陣列。
    // 熟練名額扣掉已熟練的；專精名額只算已熟練、還沒專精的；「已熟練就改成專精」的專長只扣掉已專精的。
    const proficientSet = new Set(skills.proficient);
    const expertiseSet = new Set(skills.expertise);
    const getOptions = group => {
      if (isNamed(group)) return namedSkills(group);
      const lists = (missingSlots.get(group) || []).map(slot => slot.skills);
      if (!lists.length || lists.some(list => list === null)) return [];
      return [...new Set(lists.flatMap(list => [...list]))].filter(skill => ["expertise", "featExpertise", "userExpertise"].includes(group.kind) ? proficientSet.has(skill) && !expertiseSet.has(skill)
        : group.kind === "eitherFeat" || group.kind === "userEither" ? !expertiseSet.has(skill) : !proficientSet.has(skill));
    };
    // 可選的技能在 MAX_LISTED_OPTIONS 個以內才寫進提醒文字；不論幾個，「前往」時都在技能頁標出來。
    const listed = (group, lead = "") => {
      const options = getOptions(group);
      return options.length && options.length <= MAX_LISTED_OPTIONS ? `${lead}可選：${options.join("、")}` : "";
    };
    // 提醒與技能頁提示列共用的來源名稱。
    const sourceLabel = group => group.kind === "classSkills" ? `${group.className}技能`
      : group.kind === "multiclassSkills" ? `${group.className}兼職技能`
      : group.kind === "feature" ? `${group.className}${group.name}的技能`
      : group.kind === "expertise" ? `${group.className}專精`
      : group.kind === "featExpertise" || group.kind === "userExpertise" ? `${group.name}的專精`
      : group.kind === "userTool" ? `${group.name}的工具`
      : group.kind === "userNamedSkill" ? `${group.name}的技能熟練`
      : group.kind === "userNamedExpertise" ? `${group.name}的技能專精`
      : `${group.name}的技能`;
    const highlight = group => {
      // 技能或工具都可以的專長不標技能（什麼都能選）。
      const options = group.orTool ? [] : getOptions(group);
      if (!options.length) return {};
      // keepHighlight：標示一直留著，直到換分頁、再按一次「前往」、按提示列的關閉，或這個來源補滿。
      // held：技能頁提示列的文字（來源：再選 N 項）；勾選改變時 refresh() 重新檢查，回傳同一個來源目前的缺項。
      // 兼職時同一種來源可能有好幾個職業（各職業的專精），key 帶職業名稱分開。
      const key = `${group.kind}:${group.className || ""}:${group.name || ""}`;
      return {
        keepHighlight: true,
        highlightSelector: options.map(skill => `#tab-skills .skill-tip[data-skill="${skill}"]`).join(", "),
        held: { key, label: sourceLabel(group), count: missing.get(group), refresh: () => getIssues()?.find(issue => issue.held?.key === key) }
      };
    };
    // 提醒的順序：背景、職業技能、職業能力、種族、專長、專精；同類依來源順序。
    const groups = [...missing.keys()].sort((a, b) => GROUP_ORDER.indexOf(a.kind) - GROUP_ORDER.indexOf(b.kind));

    const issues = [];
    const progress = group => `${filled.get(group) || 0}/${(filled.get(group) || 0) + missing.get(group)}`;
    // 只有一個名額寫「尚未選擇」，多個名額寫「尚未選完（已選／應選）」；可選的技能夠少時接在括號裡。
    const pending = group => (filled.get(group) || 0) + missing.get(group) === 1
      ? `尚未選擇${listed(group) ? `（${listed(group)}）` : ""}`
      : `尚未選完（${progress(group)}${listed(group, "，")}）`;
    const skillIssue = (group, message, extra = {}) => issues.push({ ...SKILL_TARGET, message, ...extra, ...highlight(group) });
    const missingBackground = new Set(groups.filter(group => group.kind === "background").map(group => group.skill));
    const missingBackgroundSkills = (backgroundRules.skills || []).filter(skill => missingBackground.has(skill));
    if (missingBackgroundSkills.length) issues.push({
      ...SKILL_TARGET,
      message: `背景技能尚未勾選：${missingBackgroundSkills.join("、")}。`,
      focusSelector: `[id="prof-${missingBackgroundSkills[0]}"]`
    });
    // 自訂內容的一句提醒：「名稱：技能頁還要勾熟練 2 項（可選：…）。」「名稱：技能頁還要勾熟練 奧祕、歷史。」「名稱：還要填工具 1 項。」
    const userIssue = group => {
      const count = missing.get(group);
      const options = listed(group) ? `（${listed(group)}）` : "";
      if (group.kind === "userTool") return issues.push({ ...TOOL_TARGET, message: `${group.name}：還要填工具 ${count} 項。`, focusSelector: "#add-tool-proficiency" });
      if (isNamed(group)) {
        const rank = group.kind === "userNamedSkill" ? "熟練" : "專精";
        return skillIssue(group, `${group.name}：技能頁還要勾${rank} ${namedSkills(group).join("、")}。`,
          { focusSelector: `[id="${group.kind === "userNamedSkill" ? "prof" : "exp"}-${namedSkills(group)[0]}"]` });
      }
      const rank = group.kind === "userExpertise" ? "專精" : group.kind === "userEither" ? "熟練或專精" : "熟練";
      return skillIssue(group, `${group.name}：技能頁還要勾${rank} ${count} 項${options}。`,
        group.kind === "userExpertise" ? { focusSelector: ".circle-checkbox:not(:checked):not(:disabled)" } : {});
    };
    groups.filter(group => group.kind !== "background").forEach(group => {
      if (group.user) userIssue(group);
      else if (group.kind === "featureTool") issues.push({ ...TOOL_TARGET, message: `${group.name}的${group.tool}${pending(group)}。`, focusSelector: "#add-tool-proficiency" });
      else if (group.kind === "feat" && group.orTool) skillIssue(group, `${group.name}尚未選完（${progress(group)}，技能或工具都可以）。`);
      else if (group.kind === "featTool") issues.push({ ...TOOL_TARGET, message: `${sourceLabel(group)}尚未選完（${progress(group)}）。`, focusSelector: "#add-tool-proficiency" });
      else if (group.kind === "expertise" || group.kind === "featExpertise") skillIssue(group, `${sourceLabel(group)}尚未選完（${progress(group)}${listed(group, "，")}）。`,
        { focusSelector: ".circle-checkbox:not(:checked):not(:disabled)" });
      else skillIssue(group, `${sourceLabel(group)}${pending(group)}。`);
    });

    // 工具：背景與職業的工具各有自己的一列，空白就是沒選。
    const backgroundTools = globalScope.getBackgroundTools(value("background"));
    const severalChoices = backgroundTools.filter(tool => tool.chooseFrom).length > 1;
    backgroundTools.forEach((tool, index) => {
      const id = index ? "background-tool-2" : "tool-proficiency-0";
      if (tool.chooseFrom && !value(id)) issues.push({
        ...TOOL_TARGET,
        message: severalChoices ? `背景第 ${index + 1} 項工具尚未選擇。` : "背景工具尚未選擇。",
        focusSelector: `#${id}`
      });
    });
    const emptyClassTools = tools.classSelects.filter(select => !select.value);
    if (emptyClassTools.length) {
      const total = tools.classSelects.length;
      const chooseFrom = classRules.proficiencies?.tools?.chooseFrom || [];
      const groupLabel = chooseFrom.length === 1 ? globalScope.ToolProficiencyCatalog?.groups.find(group => group.id === chooseFrom[0])?.label : "";
      issues.push({
        ...TOOL_TARGET,
        message: `${classRules.name}${groupLabel || "工具"}${total === 1 ? "尚未選擇" : `尚未選完（${total - emptyClassTools.length}/${total}）`}。`,
        ...(emptyClassTools[0].id ? { focusSelector: `#${emptyClassTools[0].id}` } : {})
      });
    }
    // 兼職的工具（一個職業一列）：「吟遊詩人兼職樂器尚未選擇。」
    tools.multiclassSelects.filter(item => !item.select.value).forEach(({ classId, select }) => {
      const rules = globalScope.getClassRules?.(classId);
      const chooseFrom = globalScope.getClassMulticlassProficiencies?.(classId)?.proficiencies?.tools?.chooseFrom || [];
      const groupLabel = chooseFrom.length === 1 ? globalScope.ToolProficiencyCatalog?.groups.find(group => group.id === chooseFrom[0])?.label : "";
      issues.push({ ...TOOL_TARGET, message: `${rules?.name || ""}兼職${groupLabel || "工具"}尚未選擇。`, focusSelector: `#${select.id}` });
    });

    // 多勾：指得出是哪幾項就寫名稱，只確定其中幾項寫「包含」，都分不出來只寫數量；
    // 「前往」標出可能多勾的技能，勾選改變時重新檢查。
    const extras = [];
    [["proficiency", "技能熟練"], ["expertise", "專精"]].forEach(([kind, label]) => {
      const { count, candidates, certain } = best.extra[kind];
      if (!count) return;
      const names = candidates.length === count ? `：${candidates.join("、")}` : certain.length ? `（包含${certain.join("、")}）` : "";
      const key = `extra:${kind}`;
      extras.push({
        ...SKILL_TARGET,
        message: `${label}多勾 ${count} 項${names}。`,
        keepHighlight: true,
        highlightSelector: candidates.map(skill => `#tab-skills .skill-tip[data-skill="${skill}"]`).join(", "),
        held: { key, label, suffix: `：多勾 ${count} 項`, refresh: () => getExtraIssues().find(issue => issue.held.key === key) }
      });
    });
    return { issues, extras };
  }

  /** 目前角色的缺項；不適用時回傳 null。 */
  const getIssues = () => analyze()?.issues ?? null;
  /** 多勾的提醒（技能熟練、專精各一條）；不適用或沒有多勾時是空陣列。 */
  const getExtraIssues = () => analyze()?.extras ?? [];

  globalScope.ProficiencyCheck = Object.freeze({ getIssues, getExtraIssues });
})(window);
