"use strict";

const path = require("node:path");
const { ROOT } = require("./site-sources");
const { compareBaseline } = require("./baseline");

// 狀態與危害寫入 activeConditions，技能名稱組成欄位 ID，創角類型保存在尚未完成的草稿。
function checkRuleIdBaseline({ conditions, hazards }, { skills }, { classTypes }, options) {
  return compareBaseline(path.join(ROOT, "rule-id-baseline.json"), {
    conditions: conditions.map(row => row.key).sort(),
    hazards: hazards.map(row => row.key).sort(),
    skills: Object.keys(skills).sort(),
    classTypes: Object.entries(classTypes).flatMap(([id, types]) => types.map(type => id + ":" + type.id)).sort()
  }, { conditions: "狀態 key", hazards: "危害 key", skills: "技能 ID", classTypes: "快速創角職業類型" }, options);
}

module.exports = { checkRuleIdBaseline };
