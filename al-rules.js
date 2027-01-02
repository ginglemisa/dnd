"use strict";

// 資料查閱的「冒險者聯盟」提供新手介紹與官方資源。
(function attachAdventurersLeagueRules() {
  const AL_RULES_LINKS = [
    { label: "官方英文指南與資源", href: "https://www.dndbeyond.com/forums/dungeons-dragons-discussion/d-d-organized-play/192532-d-d-adventurers-league-resources-links-updated-08", fullWidth: true }
  ];
  // 官方公布下一版草案時放在文件連結最後；沒有草案時設為 null（同步 site.yml 的發布清單）。
  const AL_RULES_DRAFT_LINK = null;

  const AL_RULES_HTML = `
    <p>冒險者聯盟（Adventurers League，簡稱 AL）是 D&amp;D 官方推出的跑團活動。世界各地的玩家遵循相同的角色創建、升級與獎勵規則，讓你有機會帶著自己的角色到不同的地方冒險。</p>
    <h3>和一般固定團有什麼不同？</h3>
    <p>一般固定團的角色通常只在該團使用。聯盟角色只要符合場次的等級和世界觀等要求，就能<strong>參加其他 DM 主持的聯盟冒險</strong>，延續先前累積的等級、裝備與冒險紀錄。</p>
    <p>你可以這個星期和一群人冒險，下個星期換一家店、換一位 DM，繼續玩同一個角色。</p>
    <p>聯盟的短篇冒險通常一場約 <strong>2～4 小時</strong>，也有固定成員一起跑的長篇冒險。</p>
    <h3>沒玩過也能參加嗎？</h3>
    <p>當然可以！</p>
    <p>試著搜尋<strong>「冒險者聯盟」或「DDAL」</strong>，看看你家附近有沒有店家或 DM 在開團。也可以加上 TRPG 和地區名稱，例如「台中 TRPG 冒險者聯盟」。</p>
    <p>看到有興趣的場次，可以直接問 DM「我是第一次玩 D&amp;D，還沒有角色。這場適合新手嗎？現場有人可以教我創角嗎？」</p>
    <p>有些場次也會提供現成的角色，讓你先體驗看看。</p>
    <h3>報名前要注意什麼？</h3>
    <p>每場冒險都有適合的角色等級。你可能會在揪團資訊中看到 Tier 1、Tier 2 之類的標示，這是角色等級的分組。</p>
    <table aria-label="Tier 與角色等級對照">
      <thead>
        <tr><th scope="col">分級</th><th scope="col">角色等級</th></tr>
      </thead>
      <tbody>
        <tr><th scope="row">Tier 1</th><td>1～4 級</td></tr>
        <tr><th scope="row">Tier 2</th><td>5～10 級</td></tr>
        <tr><th scope="row">Tier 3</th><td>11～16 級</td></tr>
        <tr><th scope="row">Tier 4</th><td>17～20 級</td></tr>
      </tbody>
    </table>
    <p>如果你已經有聯盟角色，也要確認這場冒險所屬的戰役（Campaign）。不確定自己的角色能不能參加，直接問 DM 就可以了。</p>
    <h3>玩完之後要記得什麼？</h3>
    <p>記得留下你的<strong>冒險紀錄</strong>！</p>
    <p>每次冒險結束後，記下冒險名稱、日期、DM，以及角色獲得的等級、金幣、物品和休整時間等資訊。下次參加其他聯盟冒險時，記得把紀錄一起帶著。</p>
    <p>你也可以使用 twD20 的「冒險日誌」來記錄。</p>
    <h3>想了解更多？</h3>
    <p>如果你想自己建立聯盟角色，或是了解角色升級、獎勵和其他相關規定，可以參閱官方最新版的《冒險者聯盟玩家指南》。</p>
  `;

  const AL_RULES_NOTICE = "本站為非官方網站，未經 Wizards of the Coast 核准或背書。";

  function renderContent(body) {
    const content = document.createElement("div");
    content.className = "al-rules-content";
    content.innerHTML = AL_RULES_HTML;

    const links = document.createElement("div");
    links.className = "al-rules-links";
    const draftLinks = AL_RULES_DRAFT_LINK ? [{ ...AL_RULES_DRAFT_LINK, draft: true }] : [];
    [...AL_RULES_LINKS, ...draftLinks].forEach(({ label, href, fullWidth, draft }) => {
      const link = document.createElement("a");
      link.className = "al-rules-link";
      if (fullWidth || draft) link.classList.add("al-rules-link--full-width");
      if (draft) link.classList.add("al-rules-link--draft");
      link.href = href;
      link.textContent = label;
      // 正式站一律在同一個視窗開：新分頁在主畫面 App 裡會變成另一個視窗（按返回就整個關掉），
      // 在瀏覽器裡來回「回到角卡」又會越開越多分頁。點下去時在這個分頁記下「從角卡來」，
      // 規則頁的 al-return.js（部署時注入）看到才顯示「回到角卡」；離開前 pagehide 會先存檔。
      // 分享模式不存檔，離開會丟掉看的人在跑團改的資料，照舊開新分頁（沒有回到角卡）；本機、離線版的網域不同，也開新分頁。
      if (!window.SHARE_MODE && new URL(href, location.href).origin === location.origin) {
        link.setAttribute("aria-label", label);
        link.addEventListener("click", event => {
          if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          try { sessionStorage.setItem("twd20.alReturn.v1", "1"); } catch { /* 記不了就不顯示回到角卡 */ }
        });
      } else {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.setAttribute("aria-label", `${label}（另開新分頁）`);
      }
      links.appendChild(link);
    });

    const notice = document.createElement("p");
    notice.className = "al-rules-notice";
    notice.textContent = AL_RULES_NOTICE;

    content.append(links, notice);
    body.appendChild(content);
  }

  function openRules(trigger) {
    if (!window.AppDialog) return;
    let dialogBody = null;
    window.AppDialog.showContent({
      title: "冒險者聯盟",
      variant: "al-rules",
      trigger,
      allowNested: true,
      stackOnTrigger: true,
      showActions: false,
      renderContent(body) {
        dialogBody = body;
        renderContent(body);
      }
    });
    // 內文較長，焦點放在關閉鈕，避免捲到底部的連結。
    dialogBody?.closest(".app-dialog")?.querySelector(".app-dialog__close")?.focus();
  }

  window.AdventurersLeagueRules = Object.freeze({ open: openRules });
})();
