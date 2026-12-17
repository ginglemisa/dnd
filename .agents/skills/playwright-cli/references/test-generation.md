# 從操作情境補 twD20 回歸

找出能重現問題的初始資料、玩家操作與可觀察的預期結果。已有案例能表達這些條件時直接擴充。可用 CLI 探索操作，再將值得保留的步驟與斷言寫進對應的 `validate-*.js` 或共用工具。

## 選擇起點

- 純規則或資料驗證可以用既有 VM。畫面、還原或輸入事件適合用瀏覽器驗證，相關入口見[容易漏掉的案例](../../../../docs/TESTING.md#容易漏掉的案例)。
- 測工作區首頁時可參考 [validate-workspace.js](../../../../validate-workspace.js)。一般角色頁可用 [gotoWorkspaceSheet](../../../../tools/regression-workspace.js) 進入角色並等到自動存檔就緒。測建立流程本身時要保留玩家操作。
- 依[瀏覽器操作](../../../../docs/TESTING.md#瀏覽器操作)準備測試網址與法律聲明。`gotoWorkspaceSheet` 會直接使用傳入的網址，每個網址都要在 `#` 前帶 `analytics=owner`。

## 從問題決定斷言

例如要確認取消新增不會留下角色，可在已開啟的工作區首頁比較操作前後的角色數。以下沿用專案腳本的 `page` 與 `node:assert/strict`。

```js
const home = page.locator("#workspace-home");
const roles = home.locator(".workspace-character");
const before = await roles.count();
await home.getByRole("button", { name: "新增角色", exact: true }).click();
const create = page.getByRole("button", { name: "建立空白角色", exact: true });
await create.waitFor();
await page.keyboard.press("Escape");
await create.waitFor({ state: "hidden" });
assert.equal(await home.isVisible(), true);
assert.equal(await roles.count(), before);
```

若問題涉及存檔，再核對儲存結果或重載後的資料。CLI 的 `generate-locator` 與操作輸出可協助取得定位方式。驗證特定文字時，用獨立的標籤、角色或穩定識別找到目標，避免把預期文字本身當成唯一的定位依據。

案例共用同一頁或儲存空間時需隔離狀態。獨立的[工作階段](session-management.md)可同時使用。依[執行及除錯](playwright-tests.md)確認案例能辨認失敗，也能在修正後通過。
