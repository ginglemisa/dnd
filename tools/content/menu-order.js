"use strict";
const { ContentError } = require("./errors");

// 排序只影響選單，ID 與檔名不必為了插入新項目而改動。不同選單的順位各自檢查。
function sortByMenuOrder(records, field = "menuOrder") {
  const owners = new Map();
  for (const record of records.values()) {
    const order = record[field];
    if (order === undefined) continue;
    if (owners.has(order)) throw new ContentError(`${record.file}：${field} ${order} 與 ${owners.get(order)} 重複`);
    owners.set(order, record.file);
  }
  return new Map([...records].sort(([, a], [, b]) => {
    if (a[field] === undefined && b[field] === undefined) return a.file < b.file ? -1 : a.file > b.file ? 1 : 0;
    return (a[field] ?? Infinity) - (b[field] ?? Infinity);
  }));
}

module.exports = { sortByMenuOrder };
