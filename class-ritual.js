/**
 * 「選這個職業」的確認視窗與職業名稱的文字動畫（兼職 C3；傳統 script，defer）。
 *
 * 角色還沒有職業時，角色能力視窗「職業」頁籤的「選這個職業」打開這個視窗；按「成為〇〇」才由呼叫端設定職業。
 * 動畫只在這裡出現：瀏覽器不支援容器查詢單位（舊 iPhone，功能偵測）或開了「減少動態效果」時不播，視窗與文字相同。
 * 每個職業一種效果、文字由使用者 12-02 指定；效果都循環播放到視窗關掉；「落定」是開頭登場完成的時間（舞台的 data-ritual-state）。開場句、說明句一開始就出現、沒有動畫（使用者 12-02）。
 * 點一下舞台直接跳到落定；按鈕一開始就能按。
 *
 * 引擎（ENGINE 段）不依賴網站其他檔案，`.mockup/multiclass-c3/paladin-demo.html` 的展示頁複製同一段。
 *
 * 文字動畫改寫自 claude-animated-text（https://github.com/POUND0423/claude-animated-text）的
 * 「02 Hit by hit」「03 Stamp」「07 Fly through」「13 Path ribbon」「15 Depth columns」「19 Typewriter」「35 Orbit ring」
 * 「39 Slice in」「45 Soft rise」「46 Lyric scroll」「59 Slow creep」「60 Double vision」
 * 與小工具（clamp、lerp、seg、緩動、rnd、fit、直書跑馬燈 mq），原授權如下：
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
    out: p => 1 - Math.pow(1 - p, 3),
    in: p => p * p * p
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

  // 聖騎士：15 Depth columns（遠近直書）。中間「懲惡揚善」從上方滑下、0.9 秒定位後不動；左右各 3 欄文字
  // 上下流動、方向交錯、越外面越小越淡越慢，視窗開著就一直流（使用者 12-02：循環播放）。舞台太矮（最外欄的字小於 10px）時拿掉最外那兩欄。
  // speed 是每秒流過幾個字。
  const PALADIN_COLUMNS = Object.freeze([
    { depth: "far", speed: 1.0, dir: 1, phase: 0.3, outer: true },
    { depth: "side", speed: 1.4, dir: -1, phase: 1.1 },
    { depth: "near", speed: 1.8, dir: 1, phase: 0.6 },
    null,
    { depth: "near", speed: 1.7, dir: -1, phase: 1.7 },
    { depth: "side", speed: 1.3, dir: 1, phase: 0.2 },
    { depth: "far", speed: 0.9, dir: -1, phase: 0.9, outer: true }
  ]);

  function paladinEffect(root) {
    const row = el("div", "class-ritual-depth");
    root.appendChild(row);
    const narrow = root.getBoundingClientRect().height * 0.07 < 10;
    const columns = [];
    let middle = null;
    PALADIN_COLUMNS.forEach((column, index) => {
      const word = ReferenceData.ritual.paladin[index];
      if (!column) {
        middle = el("div", "class-ritual-depth__middle", word);
        row.appendChild(middle);
        return;
      }
      if (column.outer && narrow) return;
      columns.push({ ...column, marquee: verticalMarquee(row, word, 16, `class-ritual-mq--${column.depth}`) });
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
  const BARBARIAN_LINES = ReferenceData.ritual.barbarian;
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

  // ===== 其他十個職業（使用者 12-02 指定效果編號與文字） =====
  const rnd = (a, b, c) => {
    const x = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const pickAt = (list, index) => list[((index % list.length) + list.length) % list.length];
  // 一行字放得進舞台：min(max cqmin, width cqw / 字寬)（展示頁的 fit）。
  const fitSize = (text, max, width) => `min(${max}cqmin, ${(width / Math.max(textWidth(text), 1)).toFixed(2)}cqw)`;
  const setText = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };
  const SVG_NS = "http://www.w3.org/2000/svg";
  let svgUid = 0;
  const svgEl = (tag, attrs = {}, text) => {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([name, value]) => node.setAttribute(name, String(value)));
    if (text != null) node.textContent = text;
    return node;
  };

  // 吟遊詩人：13 Path ribbon（彎道）。一整段搭訕詞沿著彎曲的色帶從右往左流過，流完接回開頭。
  // 每秒流過 72 個單位（約 4.8 個字；展示頁是 24，使用者 12-02 先加快到 36、再加快兩倍）。
  const BARD_LINE = ReferenceData.ritual.bard;
  const BARD_SPEED = 72;

  function bardEffect(root) {
    const id = `class-ritual-path-${++svgUid}`;
    const svg = svgEl("svg", { class: "class-ritual-ribbon", viewBox: "0 0 320 180", preserveAspectRatio: "xMidYMid slice" });
    const path = svgEl("path", { id, class: "class-ritual-ribbon__band", d: "M-60 128 C 30 20, 110 30, 165 92 S 300 170, 390 50" });
    const text = svgEl("text", { class: "class-ritual-ribbon__text", dy: "5.4" });
    const textPath = svgEl("textPath", { href: `#${id}` }, BARD_LINE + BARD_LINE);
    const measure = svgEl("text", { class: "class-ritual-ribbon__measure", x: 0, y: -60 }, BARD_LINE);
    text.appendChild(textPath);
    svg.append(path, text, measure);
    root.appendChild(svg);
    // 開頭從舞台右緣出現：找出色帶上 x 剛好到右緣的位置。
    let lead = 0;
    let length = 0;
    let frames = 0;
    try {
      const total = path.getTotalLength();
      lead = total;
      for (let d = total; d > 0; d -= 4) {
        if (path.getPointAtLength(d).x <= 326) { lead = d; break; }
      }
    } catch (error) { lead = 0; }
    return {
      settleAt: 0.5,
      loop: true,
      frame(t) {
        // 字型晚到時寬度會變，每 90 格重量一次（展示頁的做法）。
        if (!length || frames++ % 90 === 0) {
          try { length = measure.getComputedTextLength() || length; } catch (error) { /* 量不到就沿用上次 */ }
        }
        if (length) textPath.setAttribute("startOffset", (lead - ((t * BARD_SPEED) % length)).toFixed(2));
        svg.style.opacity = String(seg(t, 0, 0.4));
      },
      done() {}
    };
  }

  // 牧師：45 Soft rise（柔焦浮現）。一次一句，每個字依序從模糊裡浮上來，停一下再一起散掉；
  // 每句都分成上下兩行、用換行代替逗號（使用者 12-02）。速度是展示頁的兩倍，唱完最後一句接回第一句。
  const CLERIC_LINES = ReferenceData.ritual.cleric;

  function clericEffect(root) {
    const box = el("div", "class-ritual-soft");
    root.appendChild(box);
    const sentences = CLERIC_LINES;
    // 每句：字一個接一個浮上來（每字錯開 0.09 秒），整句停留，最後 0.7 秒散掉（展示頁的節奏），再整體加快兩倍。
    const durations = sentences.map(rows => Array.from(rows.join("")).length * 0.09 + 3);
    const total = durations.reduce((a, b) => a + b, 0);
    let shown = -1;
    let chars = [];
    return {
      settleAt: 0.9,
      loop: true,
      frame(t) {
        const u = t * 2;
        let tt = u % total;
        let index = 0;
        while (index < durations.length - 1 && tt >= durations[index]) {
          tt -= durations[index];
          index += 1;
        }
        if (index !== shown) {
          shown = index;
          const rows = sentences[index];
          box.style.fontSize = fitSize(rows.reduce((a, b) => (textWidth(b) > textWidth(a) ? b : a)), 28, 84);
          box.textContent = "";
          chars = [];
          rows.forEach(text => {
            const row = el("div", "class-ritual-soft__row");
            Array.from(text).forEach(ch => chars.push(row.appendChild(el("span", null, ch))));
            box.appendChild(row);
          });
        }
        const out = seg(tt, durations[index] - 0.7, durations[index]);
        chars.forEach((span, j) => {
          const p = ease.out(seg(tt, 0.1 + j * 0.09, 0.9 + j * 0.09));
          const blur = (1 - p) * 1.4 + out * 1.6;
          span.style.transform = `translateY(${((1 - p) * 6 - out * 3).toFixed(2)}cqmin)`;
          span.style.opacity = (p * (1 - out)).toFixed(3);
          span.style.filter = blur > 0.02 ? `blur(${blur.toFixed(2)}cqmin)` : "none";
        });
      },
      done() {}
    };
  }

  // 德魯伊：35 Orbit ring（環繞）。中央「萬物共生」，外圈文字逆時針旋轉（每 12 秒一圈）。
  const DRUID_CENTER = ReferenceData.ritual.druidCenter;
  const DRUID_RING = ReferenceData.ritual.druidRing;

  function druidEffect(root) {
    const id = `class-ritual-orbit-${++svgUid}`;
    const svg = svgEl("svg", { class: "class-ritual-orbit", viewBox: "0 0 320 180" });
    const defs = svgEl("defs");
    defs.appendChild(svgEl("path", { id, d: "M96,90 a64,64 0 1,1 128,0 a64,64 0 1,1 -128,0" }));
    const group = svgEl("g");
    const count = Array.from(DRUID_RING).length;
    const ring = svgEl("text", { class: "class-ritual-orbit__ring", "font-size": Math.min(14, 392 / textWidth(DRUID_RING)).toFixed(2) });
    ring.appendChild(svgEl("textPath", { href: `#${id}` }, DRUID_RING));
    group.appendChild(ring);
    const center = svgEl("text", { class: "class-ritual-orbit__center", x: 160, y: 91, "font-size": Math.min(40, 98 / textWidth(DRUID_CENTER)).toFixed(2) }, DRUID_CENTER);
    svg.append(defs, group, center);
    root.appendChild(svg);
    let spacing = 0;
    let frames = 0;
    return {
      settleAt: 0.6,
      loop: true,
      frame(t) {
        // 字距撐滿一整圈（圓周約 401）；字型晚到時每 90 格重算一次。
        if (frames++ % 90 === 0) {
          try {
            const measured = ring.getComputedTextLength();
            if (measured) {
              spacing = Math.max(0, (401 - (measured - spacing * count)) / count);
              ring.style.letterSpacing = `${spacing.toFixed(3)}px`;
            }
          } catch (error) { /* 量不到就維持 */ }
        }
        group.setAttribute("transform", `rotate(${((-t * 30) % 360).toFixed(2)} 160 90)`);
        center.style.opacity = String(seg(t, 0, 0.6));
        group.style.opacity = String(seg(t, 0, 0.4));
      },
      done() {}
    };
  }

  // 戰士：每組三枚。「得手」與「慢半拍」的落印和淡出一起延後一拍，前兩枚照常。
  const FIGHTER_MOVES = ReferenceData.ritual.fighter;

  function fighterEffect(root) {
    const row = el("div", "class-ritual-stamps");
    const rotate = [-9, 5, -4];
    const shift = [-7, 9, -3];
    const size = fitSize(FIGHTER_MOVES.reduce((a, b) => (textWidth(b) > textWidth(a) ? b : a)), 17, 23);
    const stamps = [0, 1, 2].map(() => {
      const stamp = el("b", "class-ritual-stamp");
      stamp.style.fontSize = size;
      return row.appendChild(stamp);
    });
    root.appendChild(row);
    const beat = 0.3;
    const duration = 1.8;
    const delays = FIGHTER_MOVES.filter((_, i) => i % 3 === 2)
      .map(word => word === "得手" || word === "慢半拍" ? beat : 0);
    const cycle = delays.reduce((sum, delay) => sum + duration + delay, 0);
    let shown = -1;
    return {
      settleAt: 0.8,
      loop: true,
      frame(t) {
        let tt = t % cycle;
        let group = 0;
        while (group < delays.length - 1 && tt >= duration + delays[group]) {
          tt -= duration + delays[group++];
        }
        if (group !== shown) {
          shown = group;
          stamps.forEach((stamp, i) => setText(stamp, pickAt(FIGHTER_MOVES, group * 3 + i)));
        }
        stamps.forEach((stamp, i) => {
          const time = tt - (i === 2 ? delays[group] : 0);
          const p = seg(time, 0.125 + i * beat, 0.195 + i * beat);
          const out = seg(time, duration - 0.2, duration - 0.05);
          stamp.style.opacity = String((p > 0 ? 1 : 0) * (1 - out));
          stamp.style.transform = `translateY(${shift[i]}cqh) rotate(${rotate[i]}deg) scale(${lerp(2.6, 1, ease.in(p)).toFixed(3)})`;
        });
      },
      done() {}
    };
  }

  // 武僧：02 Hit by hit（逐字重擊）。一次一個大字砸在正中央，打完 20 個字停一下再從頭；速度是展示頁的 1.75 倍（使用者 12-02，每字 0.24 秒）。
  const MONK_TEXT = ReferenceData.ritual.monk;

  function monkEffect(root) {
    const glyph = el("div", "class-ritual-hit");
    root.appendChild(glyph);
    const chars = Array.from(MONK_TEXT);
    const D = 0.42;
    const total = chars.length * D + 0.5;
    const SPEED = 1.75;
    return {
      settleAt: 1.7 / SPEED,
      loop: true,
      frame(t) {
        const tt = (t * SPEED) % total;
        const index = tt < chars.length * D ? Math.floor(tt / D) : -1;
        if (index < 0) {
          glyph.style.opacity = "0";
          return;
        }
        setText(glyph, chars[index]);
        const p = ease.out(seg(tt - index * D, 0, 0.13));
        glyph.style.opacity = "1";
        glyph.style.transform = `scale(${lerp(2.4, 1, p).toFixed(3)}) rotate(${((index % 2 ? 1 : -1) * lerp(7, 0, p)).toFixed(2)}deg)`;
      },
      done() {}
    };
  }

  // 遊俠：07 Fly through（穿過去）。一個詞放大穿過鏡頭，露出下一個詞，一個接一個；速度是展示頁的 2.5 倍（使用者 12-02，每個詞約 0.76 秒）。
  const RANGER_WORDS = ReferenceData.ritual.ranger;

  function rangerEffect(root) {
    const pile = el("div", "class-ritual-pile");
    const front = el("div", "class-ritual-word");
    const back = el("div", "class-ritual-word");
    pile.append(back, front);
    root.appendChild(pile);
    const D = 1.9;
    const hold = 1.25;
    const SPEED = 2.5;
    let shown = -1;
    return {
      settleAt: hold / SPEED,
      loop: true,
      frame(t) {
        const u = t * SPEED;
        const index = Math.floor(u / D);
        const tt = u % D;
        if (index !== shown) {
          shown = index;
          const now = pickAt(RANGER_WORDS, index);
          const next = pickAt(RANGER_WORDS, index + 1);
          front.textContent = now;
          back.textContent = next;
          front.style.fontSize = fitSize(now, 44, 76);
          back.style.fontSize = fitSize(next, 44, 76);
        }
        const q = seg(tt, hold, D);
        front.style.transform = `scale(${(1 + ease.in(q) * 16).toFixed(3)})`;
        front.style.opacity = String(1 - seg(q, 0.75, 1));
        back.style.transform = `scale(${lerp(0.35, 1, ease.out(q)).toFixed(3)})`;
        back.style.opacity = String(seg(q, 0.15, 0.6));
      },
      done() {}
    };
  }

  // 盜賊：39 Slice in（橫條拼字）。每句切成 6 條橫條，左右交錯滑進來拼好、再滑出去。
  // 節奏照每句 3.4 秒排（展示頁是 2.6 秒），再加快兩倍（使用者 12-02，每句 1.7 秒）。
  const ROGUE_LINES = ReferenceData.ritual.rogue;

  function rogueEffect(root) {
    const pile = el("div", "class-ritual-pile");
    const N = 6;
    const slices = [];
    for (let i = 0; i < N; i += 1) {
      const slice = el("div", "class-ritual-word");
      slice.style.clipPath = `inset(${(i * 100 / N - 0.4).toFixed(2)}% -80% ${(100 - (i + 1) * 100 / N - 0.4).toFixed(2)}% -80%)`;
      pile.appendChild(slice);
      slices.push(slice);
    }
    root.appendChild(pile);
    const D = 3.4;
    const SPEED = 2;
    let shown = -1;
    return {
      settleAt: 0.7 / SPEED,
      loop: true,
      frame(t) {
        const u = t * SPEED;
        const index = Math.floor(u / D);
        const tt = u % D;
        if (index !== shown) {
          shown = index;
          const line = pickAt(ROGUE_LINES, index);
          slices.forEach(slice => {
            slice.textContent = line;
            slice.style.fontSize = fitSize(line, 44, 76);
          });
        }
        slices.forEach((slice, j) => {
          const p = ease.out(seg(tt, j * 0.06, 0.4 + j * 0.06));
          const q = ease.in(seg(tt, 2.7 + j * 0.05, 3.1 + j * 0.05));
          const dir = j % 2 ? 1 : -1;
          slice.style.transform = `translateX(${(dir * lerp(115, 0, p) - dir * q * 115).toFixed(2)}cqw)`;
        });
      },
      done() {}
    };
  }

  // 術士：60 Double vision（重影抽搐）。咒文一段一段出現，字後面兩層重影不定時抽動；速度是展示頁的兩倍（使用者 12-02）。
  const SORCERER_PHRASES = ReferenceData.ritual.sorcerer;

  function sorcererEffect(root) {
    const pile = el("div", "class-ritual-pile class-ritual-serif");
    const ghostA = el("div", "class-ritual-word class-ritual-word--accent");
    const ghostB = el("div", "class-ritual-word");
    const main = el("div", "class-ritual-word");
    pile.append(ghostA, ghostB, main);
    root.appendChild(pile);
    const D = 3.4;
    const move = (x, y) => `translate(${x.toFixed(2)}cqmin, ${y.toFixed(2)}cqmin)`;
    let shown = -1;
    return {
      settleAt: 0.5,
      loop: true,
      frame(t) {
        const u = t * 2;
        const index = Math.floor(u / D);
        const step = Math.floor(u * 24);
        const twitch = rnd(Math.floor(u * 3), 1, 9) < 0.32;
        if (index !== shown) {
          shown = index;
          const phrase = pickAt(SORCERER_PHRASES, index);
          [ghostA, ghostB, main].forEach(node => {
            node.textContent = phrase;
            node.style.fontSize = fitSize(phrase, 36, 78);
          });
        }
        if (twitch) {
          ghostA.style.transform = move((rnd(step, 1, 8) - 0.5) * 12, (rnd(step, 2, 8) - 0.5) * 4);
          ghostB.style.transform = move((rnd(step, 3, 8) - 0.5) * 12, (rnd(step, 4, 8) - 0.5) * 4);
          main.style.transform = move((rnd(step, 5, 8) - 0.5) * 2, 0);
          ghostA.style.opacity = "0.7";
          ghostB.style.opacity = "0.4";
        } else {
          ghostA.style.transform = move(Math.sin(u * 1.3) * 1.4, Math.cos(u * 1.1) * 0.9);
          ghostB.style.transform = move(-Math.sin(u * 1.1) * 1.6, Math.cos(u * 1.5) * 0.7);
          main.style.transform = "none";
          ghostA.style.opacity = "0.45";
          ghostB.style.opacity = "0.22";
        }
      },
      done() {}
    };
  }

  // 契術師：59 Slow creep（慢慢逼近）改寫。每組是「低語＋契約詞」：低語很慢地變大、微微發抖 3.6 秒（展示頁 4.5 秒，使用者 12-02 加快 1.25 倍），
  // 接著換成另一個詞（契約詞）用強調色衝到臉上、抖一下再淡出，這段 1.1 秒照舊（使用者 12-02：發抖的字和衝上臉的字不一樣）。
  // 契約詞要衝出舞台的框（使用者 12-02）：視窗內文會捲動、超出的部分會被切掉，所以契約詞畫在頁面最上層
  // （fixed，疊在視窗上面、不擋點擊），中心對準舞台，衝到舞台高度的 1.3 倍左右。
  const WARLOCK_PACTS = ReferenceData.ritual.warlock;

  function warlockEffect(root) {
    const pile = el("div", "class-ritual-pile class-ritual-serif");
    const whisper = el("div", "class-ritual-word");
    pile.appendChild(whisper);
    root.appendChild(pile);
    const burst = el("div", "class-ritual-burst");
    burst.setAttribute("aria-hidden", "true");
    const creep = 3.6;
    const D = creep + 1.1;
    let shown = -1;
    let pact = "";
    const hideBurst = () => {
      if (burst.isConnected) burst.remove();
    };
    return {
      settleAt: 1,
      loop: true,
      frame(t) {
        const index = Math.floor(t / D);
        const tt = t % D;
        const step = Math.floor(t * 20);
        if (index !== shown) {
          shown = index;
          const [line, word] = pickAt(WARLOCK_PACTS, index);
          whisper.textContent = line;
          whisper.style.fontSize = fitSize(line, 44, 76);
          pact = word;
        }
        if (tt < creep) {
          const p = tt / creep;
          const jitter = 0.3 + p;
          whisper.style.opacity = lerp(0.15, 1, p).toFixed(3);
          whisper.style.transform = `translate(${((rnd(step, 1, 7) - 0.5) * jitter).toFixed(2)}cqmin, ${((rnd(step, 2, 7) - 0.5) * jitter).toFixed(2)}cqmin) scale(${lerp(0.5, 1.1, p * p).toFixed(4)})`;
          hideBurst();
          return;
        }
        whisper.style.opacity = "0";
        const box = root.getBoundingClientRect();
        if (!box.height) {
          hideBurst();
          return;
        }
        if (!burst.isConnected) document.body.appendChild(burst);
        setText(burst, pact);
        // 衝到舞台高度的 1.26 倍（寬度超出舞台），之後抖著再慢慢逼近一點。字級直接用最大的大小、只縮不放（放大的字會糊）。
        const unit = box.height / 100;
        const rush = seg(tt, creep, creep + 0.18);
        const shake = rush >= 1 ? (1 - seg(tt, creep + 0.18, creep + 0.7)) * 2.4 : 0;
        const scale = rush < 1 ? lerp(0.4, 4.2, ease.in(rush)) : lerp(4.2, 4.6, seg(tt, creep + 0.18, D));
        burst.style.left = `${(box.left + box.width / 2).toFixed(1)}px`;
        burst.style.top = `${(box.top + box.height / 2).toFixed(1)}px`;
        burst.style.fontSize = `${(126 * unit).toFixed(1)}px`;
        burst.style.opacity = String(1 - seg(tt, creep + 0.75, D));
        burst.style.transform = `translate(-50%, -50%) translate(${((rnd(step, 3, 7) - 0.5) * shake * unit).toFixed(1)}px, ${((rnd(step, 4, 7) - 0.5) * shake * unit).toFixed(1)}px) scale(${(scale / 4.2).toFixed(4)})`;
      },
      done() {
        hideBurst();
      }
    };
  }

  // 法師：19 Typewriter（打字機）。研究日誌一句一句打出來、停一下、刪掉、再打下一句；速度是展示頁的兩倍（使用者 12-02）。
  // 舞台固定兩行高，長句自動換行。
  const WIZARD_LINES = ReferenceData.ritual.wizard;

  function wizardEffect(root) {
    const box = el("div", "class-ritual-type");
    const text = el("span");
    const caret = el("i", "class-ritual-type__caret");
    box.append(text, caret);
    root.appendChild(box);
    const lines = WIZARD_LINES.map(line => Array.from(line));
    // 每句：打字（每秒 7 字）＋停 1.1 秒＋刪字（每秒 18 字）＋空 0.35 秒（展示頁的節奏），再整體加快兩倍。
    const durations = lines.map(chars => chars.length / 7 + 1.1 + chars.length / 18 + 0.35);
    const total = durations.reduce((a, b) => a + b, 0);
    return {
      settleAt: 0.5,
      loop: true,
      frame(t) {
        const u = t * 2;
        let tt = u % total;
        let k = 0;
        while (k < durations.length - 1 && tt >= durations[k]) {
          tt -= durations[k];
          k += 1;
        }
        const chars = lines[k];
        const n = chars.length;
        const typing = n / 7;
        let shownChars;
        if (tt < typing) shownChars = Math.floor(tt * 7) + 1;
        else if (tt < typing + 1.1) shownChars = n;
        else shownChars = Math.max(0, n - Math.floor((tt - typing - 1.1) * 18));
        setText(text, chars.slice(0, Math.min(n, shownChars)).join(""));
        caret.style.opacity = tt > typing && tt < typing + 1.1 ? (Math.floor(u * 2.5) % 2 ? "0" : "1") : "1";
      },
      done() {}
    };
  }

  const EFFECTS = Object.freeze({
    barbarian: barbarianEffect,
    bard: bardEffect,
    cleric: clericEffect,
    druid: druidEffect,
    fighter: fighterEffect,
    monk: monkEffect,
    paladin: paladinEffect,
    ranger: rangerEffect,
    rogue: rogueEffect,
    sorcerer: sorcererEffect,
    warlock: warlockEffect,
    wizard: wizardEffect
  });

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
  const OPENING_LINES = ReferenceData.ritual.opening;

  // 視窗內容（舞台＋開場句＋說明句）。開場句與說明句一開始就出現、沒有動畫（使用者 12-02）。
  // 回傳 { element, stage（沒有舞台時 null）, animated }。
  // fromName：更換職業時顯示原職業與新職業名稱。
  function buildContent(classId, className, fromName) {
    const content = el("div", "class-ritual");
    const animated = canAnimate(classId);
    const opening = OPENING_LINES[classId] ? el("p", "class-ritual__opening", OPENING_LINES[classId]) : null;
    let stage = null;
    if (animated) {
      stage = createStage(classId);
      content.appendChild(stage.element);
    }
    if (opening) content.appendChild(opening);
    content.appendChild(el("p", "class-ritual__note", fromName
      ? `職業將由${fromName}變更為${className}，可至特性頁籤查看能力。`
      : `選擇${className}職業，可在特性頁籤查看並選擇能力。`));
    return { element: content, stage, animated };
  }
  // ===== ENGINE END =====

  // 網站用：AppDialog 的確認視窗（標題「選擇職業」、按鈕「取消」「成為〇〇」，使用者 12-02 定案）。回傳 Promise<boolean>（按「成為〇〇」為 true）。
  // 角色能力視窗標題下的「選擇職業：〇〇」（還沒有職業）與「更換職業：〇〇」（fromName 是目前的職業）都用這個視窗；兼職不用。
  function open({ classId, className, fromName = "", trigger } = {}) {
    if (!classId || !className || !globalScope.AppDialog) return Promise.resolve(false);
    const { element, stage, animated } = buildContent(classId, className, fromName);
    const result = globalScope.AppDialog.requestDecision({
      title: "選擇職業",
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
