"use strict";

// 工具選單「冒險者聯盟規則」：簡短說明與正式站的文件連結（離線版也連正式站）。
(function setupAdventurersLeagueRules() {
  const AL_RULES_LINKS = [
    { label: "官方英文指南與資源", href: "https://www.dndbeyond.com/forums/dungeons-dragons-discussion/d-d-organized-play/192532-d-d-adventurers-league-resources-links-updated-08", fullWidth: true }
  ];
  // 官方公布下一版草案時放在文件連結最後；沒有草案時設為 null（同步 site.yml 的發布清單）。
  const AL_RULES_DRAFT_LINK = null;

  const AL_RULES_HTML = `
    <section class="al-rules-warning">
      <h3>AL 指南繁體中文譯本暫停公開</h3>
      <p>因應 2027 年度 D&amp;D Adventurers League 翻譯規範更新，在官方進一步釐清翻譯與散布的相關規定之前，本站暫停提供 AL 指南的繁體中文譯本。</p>
      <p>期間請參閱官方英文文件。待相關規範明確後，本站將重新評估恢復公開譯本的可行性。感謝各位的理解。</p>
    </section>
    <p>冒險者聯盟（Adventurers League，簡稱 AL）是 D&amp;D 官方的組織遊戲計畫，對角色建立、升級與冒險獎勵訂有共通規範。</p>
    <h3>和一般固定團有什麼不同？</h3>
    <p>一般固定團的角色通常只在該團使用。聯盟角色只要符合場次的等級、戰役設定等條件，就能<strong>參加其他聯盟冒險</strong>，延續先前累積的等級、裝備與冒險紀錄。</p>
    <p>聯盟的短篇冒險常見 <strong>2～4 小時</strong>，也可以由固定成員一起跑長篇故事。參加前請先確認活動公告的內容與預計時間。</p>
    <h3>參加前需要知道的事</h3>
    <ul>
      <li><strong>先看《玩家指南》</strong>：角色怎麼建立、可以使用哪些選項、如何升級與獲得獎勵，請以官方最新版《冒險者聯盟玩家指南》及相關更新為準，可從官方資源頁查閱。</li>
      <li><strong>保留冒險紀錄</strong>：每場結束後，記下冒險名稱、日期、DM，以及等級、金幣、物品與休整時間等變動。參加其他場次時也帶著紀錄，方便自己與 DM 查閱。</li>
      <li><strong>確認場次的等級要求</strong>：報名前先確認自己的角色符合活動公告的等級限制。Tier 是角色等級的分組：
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
      </li>
    </ul>
    <h3>沒玩過也能參加嗎？</h3>
    <p>沒玩過 D&amp;D，也可以找適合新手的場次參加。建議搜尋<strong>「冒險者聯盟」或「DDAL」</strong>，查看近期的招募資訊，也可以加上所在地名稱縮小搜尋範圍。</p>
    <p>報名前先向主辦方說明自己是新手，詢問是否提供預設角色或協助創角，以及需要事先準備哪些東西。</p>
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
      title: "冒險者聯盟規則",
      variant: "al-rules",
      trigger,
      showActions: false,
      renderContent(body) {
        dialogBody = body;
        renderContent(body);
      }
    });
    // 內文較長，焦點放在關閉鈕，避免捲到底部的連結。
    dialogBody?.closest(".app-dialog")?.querySelector(".app-dialog__close")?.focus();
  }

  // 按下選單按鈕時選單已先關上，關閉視窗後焦點回到選單開關。
  document.getElementById("al-rules-btn")?.addEventListener("click", () => {
    openRules(document.getElementById("utility-menu-toggle"));
  });
})();
