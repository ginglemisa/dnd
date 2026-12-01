/**
 * 「選這個職業」的確認視窗與職業名稱的文字動畫（兼職 C3；傳統 script，defer）。
 *
 * 角色還沒有職業時，角色能力視窗「職業」頁籤的「選這個職業」打開這個視窗；按「成為〇〇」才由呼叫端設定職業。
 * 動畫只在這裡出現：瀏覽器不支援容器查詢單位（舊 iPhone，功能偵測）或開了「減少動態效果」時不播，視窗與文字相同。
 * 名稱登場後落定；聖騎士兩側的字在視窗開著時持續流動（循環播放）。點一下舞台直接跳到落定；按鈕一開始就能按。
 * 目前有效果的是聖騎士、野蠻人（使用者 12-02 一個一個看效果），其他職業是同一個視窗、沒有舞台。
 *
 * 引擎（ENGINE 段）不依賴網站其他檔案，`.mockup/multiclass-c3/paladin-demo.html` 的展示頁複製同一段。
 *
 * 文字動畫改寫自 claude-animated-text（https://github.com/pound0423/claude-animated-text）的
 * 「15 Depth columns」「46 Lyric scroll」與小工具（clamp、lerp、seg、緩動、直書跑馬燈 mq），原授權如下：
 *
 * MIT License
 *
 * Copyright (c) 2026 pound (POUND0423)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
(function attachClassRitual(globalScope) {
  "use strict";

  // ===== ENGINE（展示頁複製這一段，到 ENGINE END 為止）=====
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, p) => a + (b - a) * p;
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const ease = Object.freeze({
    out: p => 1 - Math.pow(1 - p, 3)
  });
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  // 直書跑馬燈：同一個詞重複排成一長條，兩份接起來無縫循環；set(距離) 的單位是「字」。
  function verticalMarquee(parent, word, minChars, className) {
    const wrap = el("div", `class-ritual-mq ${className}`);
    const track = el("div", "class-ritual-mq__track");
    let text = word;
    while (Array.from(text).length < minChars) text += word;
    track.append(el("span", null, text), el("span", null, text));
    wrap.appendChild(track);
    parent.appendChild(wrap);
    const length = Array.from(text).length;
    return {
      set(distance) {
        const fraction = ((distance / length) % 1 + 1) % 1;
        track.style.transform = `translate3d(0, ${(-fraction * 50).toFixed(3)}%, 0)`;
      },
      done() { track.style.willChange = "auto"; }
    };
  }

  // 聖騎士：15 Depth columns（遠近直書）。中間「懲惡揚善」從上方滑下、0.9 秒定位後不動；左右各 3 欄美德字眼（出自聖騎士內容檔）
  // 上下流動、方向交錯、越外面越小越淡越慢，視窗開著就一直流（使用者 12-02：循環播放）。舞台太矮（最外欄的字小於 10px）時拿掉最外那兩欄。
  // speed 是每秒流過幾個字。
  const PALADIN_COLUMNS = Object.freeze([
    { word: "正義　", depth: "far", speed: 1.0, dir: 1, phase: 0.3, outer: true },
    { word: "誠信　", depth: "side", speed: 1.4, dir: -1, phase: 1.1 },
    { word: "榮譽　", depth: "near", speed: 1.8, dir: 1, phase: 0.6 },
    null,
    { word: "扶弱　", depth: "near", speed: 1.7, dir: -1, phase: 1.7 },
    { word: "秩序　", depth: "side", speed: 1.3, dir: 1, phase: 0.2 },
    { word: "奉獻　", depth: "far", speed: 0.9, dir: -1, phase: 0.9, outer: true }
  ]);

  function paladinEffect(root) {
    const row = el("div", "class-ritual-depth");
    root.appendChild(row);
    const narrow = root.getBoundingClientRect().height * 0.07 < 10;
    const columns = [];
    let middle = null;
    PALADIN_COLUMNS.forEach(column => {
      if (!column) {
        middle = el("div", "class-ritual-depth__middle", "懲惡揚善");
        row.appendChild(middle);
        return;
      }
      if (column.outer && narrow) return;
      columns.push({ ...column, marquee: verticalMarquee(row, column.word, 16, `class-ritual-mq--${column.depth}`) });
    });
    return {
      settleAt: 0.9,
      loop: true,
      frame(t) {
        const p = ease.out(seg(t, 0, 0.9));
        middle.style.transform = `translate3d(0, ${lerp(-115, 0, p).toFixed(2)}%, 0)`;
        middle.style.opacity = String(seg(t, 0, 0.3));
        if (p >= 1) middle.style.willChange = "auto";
        columns.forEach(column => column.marquee.set(column.phase * 4 + column.dir * column.speed * t));
      },
      done() {
        middle.style.willChange = "auto";
        columns.forEach(column => column.marquee.done());
      }
    };
  }

  // 野蠻人：46 Lyric scroll（歌詞捲動）。野蠻人的台詞排成一直列置中，正在「唱」的那一句在正中央、原大小、強調色，
  // 上下相鄰的縮小變淡、更遠的看不見；每 1 秒整列往上滾一句（最後 0.28 秒完成、緩入緩出；使用者 12-02 加快，原本 1.5 秒），唱完最後一句接回第一句（使用者 12-02：循環）。
  const BARBARIAN_LINES = Object.freeze([
    "祭壇不能碰？那可以踢嗎？",
    "斧頭不夠利，就大力點",
    "字不認識我，但識字的人會開口",
    "牆的另一邊，就是門",
    "不要逃跑，這樣很難瞄準",
    "我當然懂外交，我還沒動手呢",
    "這是詛咒？能打死嗎？",
    "只要跑得夠快，就不算墜落",
    "數到三就動手，一、二……算了",
    "我很懂潛行，沒人看到我還能醒著",
    "法師要施法材料，我只需要肉",
    "龍會噴火？正好拿來烤肉",
    "他們20人，我們4個，讚啦夠分",
    "哥布林太矮讓我椎間盤突出",
    "我記得幽靈沒有拳頭抗性",
    "頭槌應該比動腦有效",
    "暴力不能解決問題但能解決你",
    "寶箱不該有牙齒舌頭，拔掉"
  ]);
  const LYRIC_STEP = 1;
  // 字寬：中日韓全形算 1、其他（英數、半形標點）算 0.58（展示頁的 wlen）。
  const textWidth = text => Array.from(text).reduce((sum, ch) => sum + (ch.codePointAt(0) < 0x2e80 ? 0.58 : 1), 0);
  const easeIo = p => p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;

  function barbarianEffect(root) {
    const column = el("div", "class-ritual-lyrics");
    const widest = Math.max(...BARBARIAN_LINES.map(textWidth));
    // 最長的一句要放得進舞台寬：min(17cqmin, 82cqw / 最長字數)。
    column.style.fontSize = `min(17cqmin, ${(82 / widest).toFixed(2)}cqw)`;
    const lines = BARBARIAN_LINES.map(text => column.appendChild(el("div", null, text)));
    root.appendChild(column);
    const count = lines.length;
    return {
      settleAt: 1,
      loop: true,
      frame(t) {
        const step = t / LYRIC_STEP;
        const current = Math.floor(step);
        const position = (current + easeIo(seg(step - current, 0.72, 1))) % count;
        lines.forEach((line, index) => {
          let offset = index - position;
          if (offset > count / 2) offset -= count;
          if (offset < -count / 2) offset += count;
          const distance = Math.abs(offset);
          line.style.transform = `translateY(${(offset * 19).toFixed(2)}cqmin) scale(${lerp(1, 0.6, clamp(distance)).toFixed(3)})`;
          line.style.opacity = distance > 2.4 ? "0" : lerp(1, 0.3, clamp(distance)).toFixed(3);
          line.classList.toggle("is-current", distance < 0.5);
        });
      },
      done() {
        lines.forEach(line => { line.style.willChange = "auto"; });
      }
    };
  }

  const EFFECTS = Object.freeze({ barbarian: barbarianEffect, paladin: paladinEffect });

  function canAnimate(classId) {
    if (!EFFECTS[classId]) return false;
    const css = globalScope.CSS;
    // 功能偵測：容器查詢（Safari 16 起）。不支援時舞台的尺寸算不出來，乾脆不播。
    if (!css || typeof css.supports !== "function" || !css.supports("container-type: size") || !css.supports("width: 1cqmin")) return false;
    return !(typeof globalScope.matchMedia === "function" && globalScope.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  // 舞台：建好元素，start() 開始播（元素要已經在頁面上，量得到高度）；skip() 直接落定；stop() 停下不畫（關視窗時）。
  // 效果的 settleAt 是名稱落定的秒數；loop 的效果落定後繼續播（例如聖騎士兩側一直流），不是 loop 的落定就停。
  // onSettle 在落定時呼叫一次（自然播到或跳過）。舞台的 data-ritual-state 是 playing（還沒落定）／settled（落定，loop 的仍在動）。
  function createStage(classId, { onSettle } = {}) {
    const stage = el("div", "class-ritual-stage");
    stage.setAttribute("aria-hidden", "true");
    stage.dataset.classRitual = classId;
    const root = el("div", "class-ritual-stage__fx");
    stage.appendChild(root);
    let effect = null;
    let frameId = 0;
    let startedAt = 0;
    let settled = false;
    let stopped = false;
    const cancel = () => {
      if (frameId) globalScope.cancelAnimationFrame(frameId);
      frameId = 0;
    };
    const markSettled = () => {
      if (settled) return;
      settled = true;
      stage.dataset.ritualState = "settled";
      onSettle?.();
    };
    const tick = now => {
      frameId = 0;
      if (stopped) return;
      const t = (now - startedAt) / 1000;
      if (t >= effect.settleAt && !effect.loop) {
        effect.frame(effect.settleAt);
        effect.done();
        stopped = true;
        markSettled();
        return;
      }
      effect.frame(t);
      if (t >= effect.settleAt) markSettled();
      frameId = globalScope.requestAnimationFrame(tick);
    };
    // 跳過：直接到落定的時間點（loop 的從那裡接著播）。
    const skip = () => {
      if (!effect || stopped || settled) return;
      startedAt = Math.min(startedAt, globalScope.performance.now() - effect.settleAt * 1000);
      if (!effect.loop) {
        cancel();
        effect.frame(effect.settleAt);
        effect.done();
        stopped = true;
      } else {
        effect.frame(effect.settleAt);
      }
      markSettled();
    };
    stage.addEventListener("pointerdown", skip);
    return {
      element: stage,
      start() {
        if (effect || stopped) return;
        effect = EFFECTS[classId](root);
        effect.frame(0);
        stage.dataset.ritualState = "playing";
        startedAt = globalScope.performance.now();
        frameId = globalScope.requestAnimationFrame(tick);
      },
      skip,
      stop() {
        stopped = true;
        cancel();
        effect?.done();
      }
    };
  }

  // 開場句（每個職業一句；UI 顧問審完的文字以審查版為準）。
  const OPENING_LINES = Object.freeze({
    barbarian: "怒火在你的血液裡奔流，你將以原始的力量衝破一切阻擋。",
    bard: "你的歌聲與故事蘊含魔法，能鼓舞同伴，也能動搖敵人的心。",
    cleric: "你承接神祇賜予的力量，以祈禱治癒傷者、驅散黑暗。",
    druid: "你與大自然立下約定，風雨、草木與野獸都將回應你的呼喚。",
    fighter: "你精通各種武器與護甲，每一場戰鬥都站在最前線。",
    monk: "你鍛鍊身心、凝聚體內的氣，以迅疾的拳腳化解危機。",
    paladin: "你立下神聖的誓言，以信念與手中的劍守護你所珍視的一切。",
    ranger: "你行走在荒野的邊境，追蹤獵物，守護文明之外的土地。",
    rogue: "你善於藏身暗處、看穿弱點，一擊就能扭轉局面。",
    sorcerer: "魔法本就流淌在你的血脈之中，你要學的是如何駕馭它。",
    warlock: "你與異界的存在締結了契約，換來常人無法觸及的力量。",
    wizard: "你在書頁與符文之間鑽研多年，終於掌握了改寫現實的咒語。"
  });

  // 視窗內容（舞台＋開場句＋說明句）。有舞台時開場句在名稱落定後淡入（跳過時立刻出現）。
  // 回傳 { element, stage（沒有舞台時 null）, animated }。
  function buildContent(classId, className) {
    const content = el("div", "class-ritual");
    const animated = canAnimate(classId);
    const opening = OPENING_LINES[classId] ? el("p", "class-ritual__opening", OPENING_LINES[classId]) : null;
    let stage = null;
    if (animated) {
      stage = createStage(classId, { onSettle: () => opening?.classList.add("is-shown") });
      content.appendChild(stage.element);
      opening?.classList.add("is-pending");
    }
    if (opening) content.appendChild(opening);
    content.appendChild(el("p", "class-ritual__note", `角色職業會設為${className}，職業能力可以在「特性」頁籤查看與選擇。`));
    return { element: content, stage, animated };
  }
  // ===== ENGINE END =====

  // 網站用：AppDialog 的確認視窗（按鈕「取消」「成為〇〇」，使用者 12-02 定案）。回傳 Promise<boolean>（按「成為〇〇」為 true）。
  function open({ classId, className, trigger } = {}) {
    if (!classId || !className || !globalScope.AppDialog) return Promise.resolve(false);
    const { element, stage, animated } = buildContent(classId, className);
    const result = globalScope.AppDialog.requestDecision({
      title: `成為${className}？`,
      variant: "class-ritual",
      content: element,
      trigger,
      cancelLabel: "取消",
      confirmLabel: `成為${className}`,
      onClose: () => stage?.stop()
    });
    if (animated) {
      element.closest(".app-dialog")?.setAttribute("data-class-ritual-animated", "true");
      globalScope.requestAnimationFrame(() => stage.start());
    }
    return result;
  }

  globalScope.ClassRitual = Object.freeze({ open, canAnimate, OPENING_LINES, animatedClasses: Object.keys(EFFECTS) });
})(window);
