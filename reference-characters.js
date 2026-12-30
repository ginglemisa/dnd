/** 資料查閱的角色選項。索引只取已掛載的目錄，閱讀時沿用角色能力的文字版與專長說明，不改動角色。 */
(function attachReferenceCharacters(globalScope) {
  "use strict";

  const join = parts => parts.filter(Boolean).join("｜");
  const names = items => items.map(item => item.name).filter(Boolean).join("、");
  const isUser = source => source === "user" || source === "custom";
  const english = (id, info) => info.nameEn || (isUser(info.source) ? "" : id.charAt(0).toUpperCase() + id.slice(1));

  function entry(source, record) {
    const summary = (record.summary || "").trim().replace(/\s+/g, " ");
    return {
      ...record, user: isUser(source),
      meta: join([globalScope.getContentSourceLabel(source), record.meta]),
      summary: summary.length > 180 ? summary.slice(0, 179) + "…" : summary
    };
  }

  // 查閱時的法術連結只開唯讀的法術書。角色卡平常會詢問要不要準備，所以在捕捉階段先攔下。
  function openSpell(event) {
    if (!globalScope.isWorkspaceHomeRequest && !globalScope.isBrowsingCharacterRules()) return;
    if (event.type === "keydown" && !["Enter", " "].includes(event.key)) return;
    const target = event.target.closest(".spell-highlight-action[data-spell-id]");
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    globalScope.RuleReferences.open("spell", target.dataset.spellId, target);
  }

  function openFeatures(tab, trigger, options) {
    const content = document.getElementById("character-features");
    content.addEventListener("click", openSpell, true);
    content.addEventListener("keydown", openSpell, true);
    // 其他頁籤也可立即查閱。角色卡裡先看角色自己的，選角頁取自目錄，完全不經過角色表單。
    const own = id => globalScope.isWorkspaceHomeRequest ? "" : document.getElementById(id)?.value;
    if (!openCharacterFeatures(tab, trigger, {
      classId: own("class") || globalScope.getCharacterClassCatalog()[0]?.id,
      race: own("race") || Object.keys(globalScope.getAllRaceRules())[0],
      background: own("background") || Object.keys(globalScope.getAllBackgroundRules())[0],
      browseOnly: true,
      ...options
    })) return false;
    if (options.subclassId && !options.featureId) setCharacterFeatureSubclassFilter(true);
    const target = options.featureId
      ? content.querySelector(`#classViewFeatures [data-view-feature-id="${CSS.escape(options.featureId)}"]`)
      : options.partIndex != null
        ? content.querySelectorAll(`[data-class-appendix="${tab}"] .class-rule-subsection`)[options.partIndex]
        : null;
    if (target) focusCharacterFeatureSection(target);
    return true;
  }

  function listClasses(rows, plain) {
    for (const rules of globalScope.getCharacterClassCatalog()) {
      const classId = rules.id;
      const en = english(classId, rules);
      const texts = typeof classTabletopText !== "undefined" && classTabletopText[classId];
      const template = document.createElement("template");
      template.innerHTML = classFeatures[classId] || "";
      // 有私人介紹時，清單與內頁顯示同一份副標。
      applyPrivateClassDescriptions(template.content, classId, "", "site");
      rows.push(entry(rules.source, {
        id: `class:${classId}`, group: "class", name: rules.name, en,
        meta: join(["職業", rules.hitDie && `生命骰 d${rules.hitDie}`]),
        summary: template.content.querySelector(".class-creation-content .class-feature-tagline")?.textContent || names(rules.features),
        keywords: names(rules.subclasses),
        open: trigger => openFeatures("creation", trigger, { classId })
      }));

      // 還有其他子職可選時，搜尋結果也不顯示「基本規則僅提供」這句。
      const notice = rules.subclasses.length > 1 && template.content.querySelector(".class-subclass-notice")?.textContent;

      function addFeatures({ features, source }, subclass) {
        for (const feature of features) {
          const text = plain(texts?.tabletop?.[feature.id]);
          const body = notice ? text.replace(notice, "").trim() : text;
          rows.push(entry(source || rules.source, {
            id: `class-feature:${classId}:${feature.id}`, group: "class", searchOnly: true,
            name: feature.name, en: feature.nameEn || "",
            meta: join([rules.name, subclass?.name, `${feature.level} 級特性`]),
            summary: plain(texts?.summaries?.[feature.id]) || body,
            keywords: [en, feature.id.replace(/-/g, " "), body].join("\n"),
            open: trigger => openFeatures("class", trigger, { classId, subclassId: subclass?.id, featureId: feature.id })
          }));
        }
      }

      addFeatures(rules);
      for (const subclass of rules.subclasses) {
        rows.push(entry(subclass.source || rules.source, {
          id: `subclass:${classId}:${subclass.id}`, group: "class", name: subclass.name, en: subclass.nameEn || "",
          meta: `${rules.name}子職`, summary: names(subclass.features),
          keywords: [en, subclass.id.replace(/-/g, " ")].join("\n"),
          open: trigger => openFeatures("class", trigger, { classId, subclassId: subclass.id })
        }));
        addFeatures(subclass, subclass);
      }
      for (const appendix of rules.appendix || []) {
        if (!["metamagic", "invocations"].includes(appendix.kind)) continue;
        appendix.parts.forEach((part, partIndex) => {
          const body = plain(part.html);
          const row = entry(part.source || rules.source, {
            id: `class-appendix:${classId}:${appendix.kind}:${part.id || part.name}`, group: "class", searchOnly: true,
            name: part.name, en: part.nameEn || "",
            meta: join([rules.name, appendix.name, part.prerequisite || part.detail]),
            summary: body, keywords: [en, part.id?.replace(/-/g, " "), body].join("\n"),
            // 角色卡的超魔、魔祈頁籤是角色自己的勾選清單，查閱時改用單篇說明。
            render(content) { content.append(toClassViewText(part.html)); },
            open: trigger => globalScope.isWorkspaceHomeRequest
              ? openFeatures(appendix.kind, trigger, { classId, partIndex })
              : globalScope.ReferenceReader.openArticle(row, trigger)
          });
          rows.push(row);
        });
      }
    }
  }

  function list() {
    const rows = [];
    const featNames = new Map(globalScope.ReferenceBook?.find(row => row.key === "feats:feat-descriptions")?.sections);
    const template = document.createElement("template");
    const plain = html => {
      if (!html) return "";
      template.innerHTML = html;
      return template.content.textContent.trim();
    };
    listClasses(rows, plain);
    for (const row of rows) row.en ||= globalScope.ReferenceData.classReferenceNames[row.id] || "";
    for (const [race, rules] of Object.entries(globalScope.getAllRaceRules())) {
      const text = globalScope.getRaceText(race);
      rows.push(entry(rules.source, {
        id: `race:${race}`, group: "race", name: rules.name, en: english(race, rules),
        meta: join(["種族", rules.speed && `速度 ${rules.speed} 呎`]),
        summary: names(rules.traits), keywords: plain(text?.html),
        open: trigger => openFeatures("race", trigger, { race })
      }));
    }
    for (const [background, rules] of Object.entries(globalScope.getAllBackgroundRules())) {
      const text = globalScope.getBackgroundText(background);
      rows.push(entry(rules.source, {
        id: `background:${background}`, group: "background", name: rules.name, en: english(background, rules),
        meta: join(["背景", text?.feat || globalScope.getFeatName(rules.feat?.id)]),
        summary: plain(text?.description) || rules.skills?.join("、"),
        keywords: [text?.abilities, plain(text?.skills), text?.tool].filter(Boolean).join("\n"),
        open: trigger => openFeatures("background", trigger, { background })
      }));
    }
    for (const [id, rules] of Object.entries(globalScope.getAllFeatRules())) {
      const text = globalScope.getFeatText(id);
      rows.push(entry(rules.source, {
        id: `feat:${id}`, group: "feat", name: globalScope.getFeatName(id), en: text?.nameEn || featNames.get(id) || "",
        meta: globalScope.getFeatTypeLabel(rules.type)?.full || "專長",
        summary: text?.quickBuildIntro || text?.plain, keywords: [id, text?.plain].join("\n"),
        open: trigger => showFeatChoiceDetail({ value: id }, trigger)
      }));
    }
    return rows;
  }

  globalScope.ReferenceCharacters = Object.freeze({ list });
})(window);
