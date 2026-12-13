(function attachActionPanel(globalScope) {
  "use strict";

  const STATIC_OPTIONS = Object.freeze({
    basic: Object.freeze([
      { key: "attack", label: "攻擊", englishLabel: "Attack", description: "拾取或拔出一把武器進行攻擊。" },
      { key: "unarmed", label: "徒手", englishLabel: "Unarmed Strike", description: "對 5 呎內的目標拳打、踢擊或以其他方式徒手攻擊。命中加值為力量調整值加熟練加值；命中時造成 1 加力量調整值的鈍擊傷害。" },
      { key: "grapple", label: "擒抱", englishLabel: "Grapple", description: "以一次擒抱替代一次攻擊，以空手抓住 5 呎內、且體型不超過你一級的目標。目標進行力量或敏捷豁免（DC = 8 + 力量調整值 + 熟練加值）；失敗時陷入擒抱狀態。" },
      { key: "shove", label: "推撞", englishLabel: "Shove", description: "以一次推撞替代一次攻擊，選擇 5 呎內、且體型不超過你一級的目標。目標進行力量或敏捷豁免（DC = 8 + 力量調整值 + 熟練加值）；失敗時由你將其推開 5 呎或擊倒。" },
      { key: "dash", label: "疾走", englishLabel: "Dash", description: "在本回合剩餘時間內，獲得等同於你速度的額外移動力。" },
      { key: "disengage", label: "撤離", englishLabel: "Disengage", description: "在本回合剩餘時間內，你的移動不會引發藉機攻擊。" },
      { key: "dodge", label: "閃避", englishLabel: "Dodge", description: "直到你下一回合開始前，對你的攻擊擲骰具有劣勢，且你的敏捷豁免具有優勢。若你陷入失能狀態或速度為 0，便失去此效果。" },
      { key: "help", label: "協助", englishLabel: "Help", description: "協助另一個生物進行屬性檢定或攻擊擲骰，也可以對其施予急救。" },
      { key: "hide", label: "躲藏", englishLabel: "Hide", description: "進行一次敏捷（隱匿）檢定，難度 15，嘗試避開其他生物的注意。" },
      { key: "influence", label: "影響", englishLabel: "Influence", description: "進行魅力（欺瞞、威嚇、表演或遊說）或感知（馴獸）檢定，嘗試改變生物的態度。" },
      { key: "magic", label: "魔法", englishLabel: "Magic", description: "施放施法時間為動作的法術、使用魔法物品，或啟動需要魔法動作的特性。" },
      { key: "ready", label: "準備", englishLabel: "Ready", description: "設定一個可感知的觸發條件，並指定條件發生時要執行的動作。觸發後，你使用反應執行該動作。" },
      { key: "search", label: "搜索", englishLabel: "Search", description: "進行感知（洞悉、醫藥、察覺或生存）檢定，尋找隱藏的生物、物品或線索。" },
      { key: "study", label: "研究", englishLabel: "Study", description: "進行智力（奧祕、歷史、調查、自然或宗教）檢定，回想或分析相關資訊。" },
      { key: "utilize", label: "使用", englishLabel: "Utilize", description: "操作或使用需要動作的非魔法物品。" }
    ]),
    action: Object.freeze([

    ]),
    bonus: Object.freeze([
      { key: "drink-potion", label: "喝藥水", description: "以附贈喝下一瓶治療藥水，恢復 2d4 + 2 點生命值。" },
      { key: "offhand-attack", label: "二次攻擊", description: "在自身回合以「輕型」武器執行攻擊動作後，可用「附贈」以另一把輕型武器再攻擊一次。這次攻擊的傷害不加屬性調整值（負值仍須計入）。" }
    ]),
    reaction: Object.freeze([
      { key: "opportunity-attack", label: "藉機攻擊", englishLabel: "Opportunity Attack", description: "當你能看見的生物自行離開你的觸及範圍時，你可以使用反應，對該生物進行一次近戰攻擊。" },
      { key: "execute-ready", label: "執行準備", description: "先前使用「準備」且指定觸發條件成立時發生" }
    ]),
    movement: Object.freeze([
      {
        key: "special-speeds",
        label: "特殊速度",
        description: "有些生物具有特殊速度，例如掘穴速度、攀爬速度、飛行速度或游泳速度；各詞條定義見本詞彙。\n\n如果你有不只一種速度，移動時要先選擇這次使用哪一種；你也可以在同一次移動中途切換。\n\n每次切換時，從新速度中扣除你已移動的距離；結果就是你還能以該速度再移動多遠。若結果為 0 或更低，你在這次移動期間就不能使用新的速度。\n\n例如，如果你的速度為 30 呎，飛行速度為 40 呎，你可以先飛 10 呎、走 10 呎，再跳到空中多飛 20 呎。"
      },
      {
        key: "speed-changes",
        label: "速度變化",
        description: "若某效果在一段時間內提高或降低你的速度，你擁有的每一種特殊速度也會在相同持續時間內等量提高或降低。\n\n例如，如果你的速度被降為 0，而你具有攀爬速度，則你的攀爬速度也會降為 0。\n\n同樣地，如果你的速度減半，而你具有飛行速度，你的飛行速度也會減半。"
      },
      {
        key: "climbing",
        label: "攀爬",
        description: "攀爬一格地圖花費 10 呎移動力；若為困難地形，則花費 15 呎。有攀爬速度的生物不受此限制。攀爬濕滑表面時，可能需要依主持人判斷通過運動檢定。"
      },
      {
        key: "crawling",
        label: "匍匐",
        description: "匍匐一格地圖花費 10 呎移動力；若為困難地形，則花費 15 呎。"
      },
      {
        key: "flying",
        label: "飛行",
        description: "生物可以透過各種效果獲得飛行能力。飛行中的生物若陷入失能或倒地狀態，或飛行速度降至 0，就會墜落；有滯空能力的生物不受此限制。"
      },
      {
        key: "long-jump",
        label: "跳遠",
        description: "助跑至少 10 呎後，可以跳躍等同力量值的呎數；立定跳遠減半。每跳 1 呎花費 1 呎移動力。落在困難地形時，必須通過 DC 10 體操檢定，否則倒地。越過高度不超過跳躍距離四分之一的障礙物時，主持人可要求通過 DC 10 運動檢定，否則撞上障礙物。"
      },
      {
        key: "high-jump",
        label: "跳高",
        description: "助跑至少 10 呎後，可以向上跳躍 3 + 力量調整值 呎，最低為 0 呎；立定跳高減半。每跳 1 呎花費 1 呎移動力。向上伸手時，最高可觸及 跳躍高度 + 1.5 倍身高。"
      },
      {
        key: "swimming",
        label: "游泳",
        description: "游泳一格地圖花費 10 呎移動力；若為困難地形，則花費 15 呎。有游泳速度的生物不受此限制。在湍急水域移動時，主持人可要求通過 DC 15 運動檢定。"
      }
    ])
  });

  const TABLETOP_ACTION_OPTIONS = Object.freeze([
    { key: "natural-20", label: "擲出２０", buttonTag: "規則", description: "攻擊骰子出 20 必中，造成重擊。\n傷害骰擲兩次，固定加值只加一次。\n\n例如長劍一般傷害為 1d8＋3\n重擊傷害則是 2d8＋3\n額外傷害骰（如至聖斬）也會加倍" }
  ]);

  const TABLETOP_MOVEMENT_OPTIONS = Object.freeze([
    { key: "cover", label: "掩蔽", buttonTag: "規則", description: "半掩蔽：AC 與敏捷豁免獲得 +2，例如躲在齊腰高的矮牆後，或有其他生物擋在前方。\n\n四分之三掩蔽：AC 與敏捷豁免獲得 +5，例如躲在城牆射箭孔或粗大樹幹後方。\n\n全掩蔽：視線完全看不到，通常無法被指定為目標。" }
  ]);

  const MODE_META = Object.freeze({
    basic: { timing: "每回合一次", summary: "執行主要行動，例如攻擊或閃避。", prompt: "請選擇一個動作查看說明。" },
    action: { timing: "每回合一次", summary: "執行專屬行動，例如魯莽攻擊。", prompt: "請選擇一個專屬動作查看說明。" },
    bonus: { timing: "每回合最多一次", summary: "執行有條件的額外動作，只有規則或能力允許時才能使用。", prompt: "請選擇一個附贈查看說明。" },
    reaction: { timing: "每輪最多一次", summary: "在自己或別人的回合符合觸發條件時使用。", prompt: "請選擇一個反應查看說明。" },
    movement: { timing: "自己的回合中", summary: "改變你的位置，移動可分段穿插在動作前後。", prompt: "請選擇一項移動規則查看說明。" }
  });

  // 一般角色卡的速查補足 SRD 5.2.1 的使用條件。跑團沿用原本的摘要與操作資料。
  const SHEET_ACTION_COPY = Object.freeze({
    attack: "執行攻擊動作時，可用武器或徒手打擊進行一次攻擊。有額外攻擊等能力時，依能力增加次數，並可在攻擊之間移動。\n\n每次作為攻擊動作的一部分攻擊時，可在攻擊前或後裝備或卸下一把武器，例如拔出、拾起、收起或放下。在攻擊前裝備的武器可以留待之後使用。",
    grapple: "用徒手打擊擒抱 5 呎內、體型最多比你大一級的目標，並空出一隻手抓它。目標自選力量或敏捷豁免（DC＝8＋你的力量調整值＋熟練加值）；失敗就陷入擒抱狀態。\n\n被擒抱的生物可用一個動作進行力量（運動）或敏捷（體操）檢定，達到相同 DC 即可脫離。擒抱者主動放手、陷入失能，或兩者距離超出擒抱範圍時，擒抱也會結束。",
    shove: "用徒手打擊推撞 5 呎內、體型最多比你大一級的目標。目標自選力量或敏捷豁免（DC＝8＋你的力量調整值＋熟練加值）；失敗時，由你選擇推開它 5 呎或使它倒地。",
    dodge: "直到你下個回合開始，能被你看見的攻擊者對你的攻擊檢定有劣勢，你的敏捷豁免有優勢。你失能或速度降為 0 時，就失去這些效果。",
    help: "協助檢定時，從你熟練的技能或工具中選一項，使你能協助的盟友以它進行下一次檢定時有優勢，由 DM 判斷能否協助。協助攻擊時，干擾你 5 呎內的敵人，讓盟友下一次攻擊它時有優勢。兩種效果都在你下個回合開始時結束。\n\n也可協助急救。對生命值為 0 的生物通過 DC 10 感知（醫藥）檢定，可穩定其傷勢。",
    hide: "在重度遮蔽、四分之三掩蔽或全掩蔽中，避開所有敵人的視線並通過 DC 15 敏捷（隱匿）檢定。成功時，在躲藏期間具有隱形狀態，這次檢定總值就是察覺你的難度。\n\n發出比耳語更大的聲音、被敵人發現、進行攻擊檢定，或施放含詠唱成分的法術時，躲藏立即結束。",
    influence: "由 DM 判斷對方是否願意照做。若願意，就接受你的要求；若要求違反其本性或根本無法接受，就拒絕。對方猶豫時，由 DM 依態度和做法決定檢定，例如魅力（遊說、欺瞞、威嚇或表演）或感知（馴獸）。一般 DC 為 15 或對方的智力值，取較高者。成功時對方接受要求；失敗時通常要等 24 小時才能以同樣方式再試。",
    study: "進行智力（奧秘、歷史、調查、自然或宗教）檢定，回想或分析相關資訊。",
    search: "進行感知（洞悉、醫藥、察覺或求生）檢定，尋找隱藏的生物、物品或線索。",
    ready: "你在自己的回合花一個動作，指定可感知的觸發條件，並選擇一個動作或移動至多等同速度的距離。\n\n準備施法時，法術的施法時間必須是一個動作。先照常施放並支付消耗，以專注維持到觸發時。提前失去專注時，法術消散而不生效。",
    "opportunity-attack": "你看得見的生物即將離開你的觸及範圍時，可用反應在它離開前對它進行一次近戰武器攻擊或徒手打擊。\n\n若它使用撤離、傳送，或被移動時沒有用自己的移動力、動作、附贈動作或反應，就不會引發藉機攻擊。",
    "execute-ready": "若條件在你下個回合前發生，可在觸發事件結束後用反應執行準備好的動作或移動，也可放棄。若你準備的是法術，使用這次反應釋放法術。",
    climbing: "攀爬每 1 呎多花 1 呎移動力；若是困難地形，合計每 1 呎花 3 呎。使用攀爬速度時不用支付攀爬的額外消耗，但困難地形仍須計入。濕滑或缺乏抓點的表面，DM 可要求通過力量（運動）檢定。",
    swimming: "游泳每 1 呎多花 1 呎移動力；若是困難地形，合計每 1 呎花 3 呎。使用游泳速度時不用支付游泳的額外消耗，但困難地形仍須計入。在湍急水域移動時，DM 可要求通過 DC 15 力量（運動）檢定。"
  });

  const SHEET_OTHER_RULES = Object.freeze([
    { key: "death-save", label: "死亡豁免", englishLabel: "Death Saving Throw", description: "在回合開始時生命值為 0 且傷勢尚未穩定，擲 1d20，10 以上成功。累積 3 次成功就穩定，累積 3 次失敗就死亡。成功和失敗不必連續；穩定或恢復生命值時，兩種計數都歸零。\n\n原骰 1 計兩次失敗，原骰 20 回復 1 點生命值。生命值為 0 時受傷記一次失敗，若傷害來自重擊則記兩次。傷害若至少等於生命值上限，會立即死亡。" },
    { key: "stabilize", label: "穩定傷勢", englishLabel: "Stable", source: "動作", description: "對生命值為 0 的生物使用「協助」動作並通過 DC 10 感知（醫藥）檢定，就能穩定其傷勢。傷勢穩定的生物仍昏迷，但無須擲死亡豁免。若受到傷害，就失去穩定狀態；若未受到治療，1d4 小時後恢復 1 點生命值。" },
    { key: "temporary-hp", label: "臨時生命", englishLabel: "Temporary Hit Points", description: "受到傷害時先扣臨時生命，餘下的傷害才扣生命值。臨時生命用完或完成長休時消失。再次獲得時選擇保留原本的數值或採用新的數值，兩者不相加。\n\n治療無法補充臨時生命；生命值為 0 的生物獲得臨時生命也不會因此醒來。" },
    { key: "damage-modifiers", label: "抗性免疫", description: "傷害先套用加值、減值或倍率等其他修正，再套用抗性（減半並無條件捨去），最後套用易傷（加倍）。同一類型傷害的多個抗性或易傷各只計一次。\n\n有某種傷害的免疫，就不受該種傷害；有某個狀態的免疫，就不受該狀態影響。" },
    { key: "concentration", label: "專注", englishLabel: "Concentration", description: "施放或啟動另一個需要專注的法術或效果、失能或死亡時，原有專注立即結束。也可隨時自行結束專注，無需動作。\n\n每次受到傷害時，須通過體質豁免才能維持專注。DC 為 10 或該次傷害的一半（無條件捨去），取較高者，最高為 30。" },
    { key: "heroic-inspiration", label: "英雄激勵", englishLabel: "Heroic Inspiration" },
    { key: "object-interaction", label: "物品互動", description: "自己回合的移動或動作中，可免費與一件物品或環境設施互動。第二次這類互動需要「使用」動作；需要格外小心、遇到障礙，或物品說明另有要求時，第一次就可能需要動作。攻擊動作中每次攻擊所允許的武器裝備或卸下另見「攻擊」。" },
    { key: "light-vision", label: "光與視覺", description: "明亮光照下通常能正常看清。微光光照及斑駁的霧等形成輕度遮蔽，試圖用視覺看清其中事物的感知（察覺）檢定有劣勢。黑暗、濃霧等形成重度遮蔽，嘗試看清其中事物時視同失明。\n\n在黑暗視覺的距離內，微光光照視為明亮光照，黑暗視為微光光照，在黑暗中只能看見灰階。某些效果造成的魔法黑暗會明確阻擋黑暗視覺。" },
    { key: "creature-size", label: "生物體型", description: "戰鬥地圖每格 5 呎。小型、中型各佔 1 格，大型佔 2×2 格，巨型佔 3×3 格，超巨型佔 4×4 格或更多。微型生物通常佔 2.5×2.5 呎，一格可容納 4 隻。\n\n可以穿越盟友、失能生物、微型生物，或體型比你大或小兩級的生物。除盟友和微型生物外，該空間算困難地形。不能自願停在其他生物的空間；若回合結束時仍共佔空間，除非你是微型或比對方更大，否則會倒地。" },
    { key: "improvised-weapon", label: "臨時武器", englishLabel: "Improvised Weapons", description: "拿普通物件當武器、用遠程武器近戰，或投擲沒有投擲屬性的近戰武器，都算使用臨時武器。命中時造成 1d4 傷害，由 DM 決定傷害類型；投擲的常規射程為 20 呎、最大射程為 60 呎。\n\n一般不加熟練加值，有明文授予臨時武器熟練時例外。若物件像某種簡易或軍用武器，DM 可依該武器的規則處理。" },
    { key: "underwater-combat", label: "水下戰鬥", englishLabel: "Underwater Combat", description: "沒有游泳速度時，在水下用武器作近戰攻擊，除非武器造成穿刺傷害，否則攻擊檢定有劣勢。用武器作遠程攻擊時，常規射程內的攻擊檢定有劣勢，超出常規射程則自動失手。水下的生物和物件具有火焰傷害抗性。" },
    { key: "breaking-objects", label: "物件破壞", englishLabel: "Breaking Objects", description: "攻擊或能指定物件的法術可以造成傷害。DM 可允許以「攻擊」或「使用」動作直接破壞極脆弱的物件。物件的 AC 取決於材質（例如玻璃 13、木材 15、鐵 19），生命值取決於體型及堅固程度，降到 0 時破壞。\n\n物件對毒素和心靈傷害免疫，DM 可依材質調整其他傷害的效果。大型結構可分段處理，並可能設有傷害門檻。單次傷害達門檻才全數計入。物件沒有屬性值時，無法作屬性檢定且豁免自動失敗。" },
    { key: "cover", label: "掩蔽", englishLabel: "Cover", description: "攻擊或效果若從掩蔽物的另一側而來，目標才會獲得掩蔽。多個來源只取掩蔽程度最高的一個。\n\n半掩蔽（擋住至少一半）：AC 和敏捷豁免 +2。\n四分之三掩蔽（擋住至少四分之三）：AC 和敏捷豁免 +5。\n全掩蔽（完全擋住）：不能被直接指定為目標。" }
  ]);

  const FEATURE_SOURCE_LABELS = Object.freeze({
    class: "職業",
    race: "種族",
    feat: "專長",
    invocation: "魔能祈喚",
    metamagic: "超魔法"
  });

  // 職業動作：職業內容檔各能力（含子職能力、子能力、選項與附錄小節）的 actions（class-content.generated.js 的 classRules）。
  // key／legacyKeys 是跑團偏好記住的按鈕識別（class-id-baseline.json 把關）。出現條件只看等級、勾選的選項與魔能祈喚；
  // 說明段落依段落 ID 讀 classTabletopText，不解析職業頁標題或內文。附錄小節的 source: invocation 按鈕是魔能祈喚本身。
  const classActionRuleCache = new Map();

  function getClassActionLabel(label, fallback, className) {
    if (typeof label === "string") return label;
    if (!label?.byLevel) return fallback;
    return () => {
      let text = fallback;
      for (const [from, entry] of Object.entries(label.byLevel)) if (getClassRuleLevel(className) >= Number(from)) text = entry;
      return text;
    };
  }

  // 按鈕清單依「職業＋目前子職」建立並快取：子職能力與 append 的段落都只算目前子職的。
  function getClassActionRules(className, subclassId = globalScope.getSelectedSubclassId?.(className) || "") {
    const rules = globalScope.getClassRules?.(className);
    if (!rules) return [];
    const revision = globalScope.getClassContentRevision?.() ?? 0;
    const cached = classActionRuleCache.get(className);
    if (cached?.rules === rules && cached.subclassId === subclassId && cached.revision === revision) return cached.list;
    const features = globalScope.getClassFeatureRules(className, subclassId);
    // append 只接目前職業與目前子職有的能力：其他子職的能力（例如換成私人子職時的妙手「神出鬼沒」）不接。
    const featureLevels = new Map(features.map(feature => [feature.id, feature.level]));
    const subclassNames = new Map(rules.subclasses.map(subclass => [subclass.id, subclass.shortName]));
    const list = [];
    const add = (action, { name, level, subclass, descriptionId, extra = {}, plainLabel = false }) => {
      const suffix = subclass ? `（${subclassNames.get(subclass)}子職）` : "";
      list.push(Object.freeze({
        mode: action.mode,
        level: action.level ?? level,
        key: action.key,
        label: getClassActionLabel(action.label, plainLabel ? name : `等級 ${level}：${name}${suffix}`, className),
        descriptionIds: Object.freeze([descriptionId, ...(action.append || []).filter(id => featureLevels.has(id))
          .map(id => Object.freeze({ id, level: featureLevels.get(id) }))]),
        source: action.source === "invocation" ? "invocation" : "class",
        ...(action.legacyKeys ? { legacyKeys: Object.freeze([...action.legacyKeys]) } : {}),
        ...(action.resource ? { resourceKey: action.resource } : {}),
        ...(action.spellSlotMinLevel ? { spellSlotMinLevel: action.spellSlotMinLevel } : {}),
        // 自訂子職的按鈕（user-content.js 掛上）：扣的資源名稱與點數、骰式，跑團用那個子職的名稱填數字（userFeature）。
        ...(action.resourceLabel ? { resourceLabel: action.resourceLabel } : {}),
        ...(action.cost || action.resourceCost ? { resourceCost: action.cost || action.resourceCost } : {}),
        ...(action.state === "start" ? { stateId: descriptionId } : {}),
        ...(action.while ? { while: action.while } : {}),
        ...(action.dice ? { dice: action.dice } : {}),
        ...(action.resolution ? { resolution: action.resolution } : {}),
        ...(action.userFeature ? { userFeature: action.userFeature } : {}),
        ...(action.druidOperation ? { druidOperation: action.druidOperation } : {}),
        ...(action.invocation ? { invocation: action.invocation } : {}),
        ...(action.requiresInvocation ? { requiresInvocation: action.requiresInvocation } : {}),
        ...(action.tabletopHidden ? { tabletopHidden: true } : {}),
        ...(action.tabletopAlso ? { tabletopAlso: action.tabletopAlso } : {}),
        ...extra
      }));
    };
    for (const feature of features) {
      const context = { level: feature.level, subclass: feature.subclass };
      // 只顯示勾選中的選項（selectedOptionOnly，例如狩獵目標）：記下選項勾選框與說明段落。
      const optionBlocks = (feature.options || []).map(option => ({
        inputId: option.id,
        blockId: `${className}-${option.id.slice(feature.id.length + 1)}`
      }));
      (feature.actions || []).forEach(action => add(action, {
        ...context,
        name: feature.name,
        descriptionId: feature.id,
        extra: action.selectedOptionOnly ? { selectedOptionOnly: Object.freeze({ name: feature.name, options: Object.freeze(optionBlocks) }) } : {}
      }));
      (feature.parts || []).forEach(part => (part.actions || []).forEach(action => add(action, { ...context, name: part.name, descriptionId: part.id })));
      (feature.options || []).forEach((option, index) => (option.actions || []).forEach(action => add(action, {
        ...context,
        name: option.name,
        descriptionId: optionBlocks[index].blockId,
        extra: { checkedId: option.id }
      })));
    }
    (rules.appendix || []).forEach(item => (item.parts || []).forEach(part => (part.actions || []).forEach(action => add(action, {
      level: action.level,
      name: part.name,
      descriptionId: part.id,
      plainLabel: true,
      extra: action.source === "invocation" ? { invocation: part.id } : {}
    }))));
    classActionRuleCache.set(className, { rules, subclassId, revision, list });
    return list;
  }

  // 常用管理仍要能辨識換職或降級前留下的捷徑。僅查名稱，不建立可使用的行動。
  function getInactiveActionLabels(keys) {
    const remaining = new Set(keys);
    const labels = new Map();
    function collect(rules) {
      for (const rule of rules) {
        if (!remaining.delete(rule.key)) continue;
        labels.set(rule.key, typeof rule.label === "function" ? rule.label() : rule.label);
      }
    }
    for (const rules of Object.values(globalScope.getAllRaceRules())) collect(rules.actions);
    for (const rules of Object.values(globalScope.getAllFeatRules())) collect(rules.actions);
    for (const option of document.getElementById("class").options) {
      if (!remaining.size) break;
      const rules = globalScope.getClassRules(option.value);
      if (!rules) continue;
      collect(getClassActionRules(option.value));
      for (const subclass of rules.subclasses) {
        if (!remaining.size) break;
        collect(getClassActionRules(option.value, subclass.id));
      }
    }
    return labels;
  }

  // 與角色卡速查第一次選到的「攻擊」一致，尚未建立速查時也沿用相同的通知條件。
  let currentMode = "basic";
  let scheduledRefresh = 0;

  function sourceToPlainText(raw) {
    const holder = document.createElement("div");
    holder.innerHTML = String(raw ?? "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<hr\b[^>]*>/gi, "\n")
      .replace(/<\/(?:div|p|li|tr|h[1-6]|details)>/gi, "$&\n");
    holder.querySelectorAll("table, input, button, select, label, [hidden], .is-hidden").forEach(element => element.remove());
    return (holder.textContent || "")
      .replace(/\u00a0/g, " ")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function stableKeyHash(value) {
    let hash = 2166136261;
    for (const character of String(value)) {
      hash ^= character.codePointAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  // 兼職預備（A3）：總等級（專長、種族看這個；沒選職業時照等級欄，等級未填時 1 級），經 character-rules.js。
  function getCharacterLevel() {
    return Number(globalScope.getCharacterTotalLevel?.(null, { withoutClass: true })) || 1;
  }

  // 角色的職業（character-rules.js 的 getCharacterClassEntries()；現在只有一筆）。
  function getClassEntries() {
    return globalScope.getCharacterClassEntries?.() || [];
  }

  // 某個職業的職業等級：角色沒有這個職業時 0，等級未填時 1 級。
  function getClassLevel(className) {
    return Number(globalScope.getCharacterClassLevel?.(className)) || 0;
  }

  // 職業能力（按鈕、說明的等級門檻與數值）看的等級：角色有這個職業時是它的職業等級，否則照總等級（查閱別的職業的段落時，舊行為）。
  function getClassRuleLevel(className) {
    return getClassLevel(className) || getCharacterLevel();
  }

  // 角色卡的熟練加值（含魔法物品，sheet-checks.js 的 getProficiencyBonus）；沒有時依等級。
  function getProficiencyBonus() {
    return globalScope.getProficiencyBonus?.() ?? (globalScope.calculateProficiencyBonus?.(getCharacterLevel()) || 2);
  }

  function getSelectedFeatNames() {
    return new Set(Array.from(document.querySelectorAll("#feats-area select"), select => select.value).filter(Boolean));
  }

  // 專長動作：專長內容檔的 actions（feat-content.generated.js 的 featRules.actions；key 是跑團偏好記住的按鈕識別，
  // feat-id-baseline.json 把關），說明取自 featText.actions（效果的文字或另寫的跑團文字），依專長選單順序。
  function getTabletopFeatRuleEntries(mode) {
    const selectedFeats = getSelectedFeatNames();
    return Object.entries(globalScope.getAllFeatRules?.() || {}).flatMap(([feat, rules]) => {
      if (!selectedFeats.has(feat)) return [];
      return rules.actions.flatMap(action => {
        if (action.mode !== mode || getCharacterLevel() < action.level) return [];
        let description = globalScope.getFeatText(feat).actions[action.key];
        if (action.proficiencyValue && globalScope.isCharacterLevelSet?.()) {
          description = description.replace(/熟練加值/gu, String(getProficiencyBonus()));
        }
        // 角色卡上的自訂專長（user-content.js）：說明的 {名稱} 在角色卡換成文字，跑團由 UserContent 代入數值並顯示骰式按鈕。
        // 按鈕名稱與說明的 {豁免}、{抗性}、{優勢} 先換成每一格選的值（可重複取得時合在一起）。
        if (rules.source === "user") {
          const fill = text => globalScope.UserContent?.fillFeatGrantText?.(feat, text) ?? text;
          description = fill(description);
          return [{ key: action.key, label: fill(action.label), source: FEATURE_SOURCE_LABELS.feat, dynamic: true,
            description: globalScope.UserContent?.describeUserText?.(description) ?? description,
            userContent: true, userText: description, dice: action.dice || "",
            ...(action.resolution ? { resolution: action.resolution } : {}),
            // 使用時扣 1 次：說明區的「使用能力」照職業資源（tabletop-actions.js 的 requestActionResourceUse）。
            ...(action.useResource && rules.resource ? { resourceKey: rules.resource.key } : {}) }];
        }
        // 內容檔專長的按鈕寫了 useResource 時，使用時扣此專長的次數資源 1 次（同自訂專長）。
        const resource = action.useResource && rules.resource ? { resourceKey: rules.resource.key } : {};
        // 內容檔專長的按鈕寫了骰式（actions[].dice）時，說明區照自訂專長多一個「擲骰」按鈕（同一個實作）。
        if (action.dice) {
          return [{ key: action.key, label: action.label, source: FEATURE_SOURCE_LABELS.feat, description, dynamic: true,
            userContent: true, userText: description, dice: action.dice, ...resource }];
        }
        return [{ key: action.key, label: action.label, source: FEATURE_SOURCE_LABELS.feat, description, dynamic: true, ...resource }];
      });
    });
  }

  // 屬性用有效值（含魔法物品，character-rules.js 的 getEffectiveAbilityValue）。
  function readAbilityScore(abilityId) {
    return String((window.getEffectiveAbilityValue?.(abilityId) ?? document.getElementById(abilityId)?.value) || "").trim();
  }

  function getAbilityModifier(abilityId) {
    const rawScore = readAbilityScore(abilityId);
    if (!/^[+-]?\d+$/u.test(rawScore)) return null;
    const score = Number(rawScore);
    return Number.isSafeInteger(score) ? Math.floor((score - 10) / 2) : null;
  }

  function getDragonbornBreathDamageDice(level) {
    if (level >= 17) return "4d10";
    if (level >= 11) return "3d10";
    if (level >= 5) return "2d10";
    return "1d10";
  }

  // option：所選的血統選項（種族內容檔，damage 為吐息的傷害類型文字）。
  function getDragonbornBreathDescription(option) {
    const constitutionModifier = getAbilityModifier("con");
    const saveDc = constitutionModifier === null
      ? "8+熟練+體質加值"
      : String(8 + getProficiencyBonus() + constitutionModifier);
    return `將１次攻擊換為吐息\n15呎錐形 或 5呎寬、30呎長直線\n範圍內生物敏捷豁免 DC ${saveDc}\n失敗造成 ${getDragonbornBreathDamageDice(getCharacterLevel())} 點${option?.damage || ""}傷害，成功傷害減半。\n使用次數＝熟練加值，長休後恢復。`;
  }

  function getDragonbornBreathResolution(option) {
    if (!option) return [];
    return [{
      check: { kind: "target-save", abilities: ["dex"], dc: { source: "ability", ability: "con" } },
      effect: { kind: "damage", formula: getDragonbornBreathDamageDice(getCharacterLevel()), damageType: option.resistance },
      onSuccess: "half"
    }];
  }

  // 種族動作說明中依角色數值計算的部分（種族內容檔動作的 behavior）；option 為所選的血統選項。
  const RACE_ACTION_BEHAVIORS = Object.freeze({
    "dragonborn-breath": option => getDragonbornBreathDescription(option),
    "goliath-stone-endurance": () => {
      const modifier = getAbilityModifier("con");
      const dice = modifier === null ? "1d12 + 體質調整值" : formatDiceWithModifier("1d12", modifier);
      return `受傷時可用反應扣除 ${dice} 傷害。`;
    }
  });

  // 種族動作：定義（key、模式、等級、資源、血統與職業條件）取自種族內容檔的 raceRules.actions，
  // 說明取自 raceText.actions（特質或血統選項的文字、另寫的跑團文字），tabletopSuffix 空一行接在後面。
  function getRaceActionRules(race) {
    const rules = globalScope.getRaceRules?.(race);
    const text = globalScope.getRaceText?.(race);
    if (!rules || !text) return [];
    return rules.actions.map(action => ({
      id: action.id,
      mode: action.mode,
      level: action.level,
      label: action.label,
      key: action.key,
      ...(action.className ? { className: action.className } : {}),
      ...(action.resource ? { resourceKey: action.resource } : {}),
      ...(action.choiceValue ? { choiceId: rules.choice.id, choiceValue: action.choiceValue } : {}),
      ...(action.proficiencyValue ? { proficiencyValue: true } : {}),
      ...(action.tabletopOnly ? { tabletopOnly: true } : {}),
      ...(action.resolution ? { resolution: action.resolution } : {}),
      ...(action.behavior === "dragonborn-breath" ? {
        resolveSteps: () => getDragonbornBreathResolution(globalScope.getRaceChoiceOption?.(
          race, document.getElementById(rules.choice?.id)?.value || ""
        ))
      } : {}),
      // 自訂種族的按鈕（user-content.js 掛上）：扣的資源名稱、骰式，跑團照自訂內容顯示（數值填空、骰式可點、「使用能力」先扣再擲）。
      ...(action.userFeature ? { userFeature: action.userFeature, ...(action.dice ? { dice: action.dice } : {}),
        ...(action.resourceLabel ? { resourceLabel: action.resourceLabel } : {}) } : {}),
      description: () => {
        const { text: base, suffix } = text.actions[action.key];
        const option = rules.choice ? globalScope.getRaceChoiceOption?.(race, document.getElementById(rules.choice.id)?.value || "") : null;
        const description = action.behavior ? RACE_ACTION_BEHAVIORS[action.behavior](option) : base;
        return description && suffix ? `${description}\n\n${suffix}` : description;
      }
    }));
  }

  // 魔能祈喚本身的按鈕（內容檔附錄小節的 source: invocation 動作）：說明為整段祈喚文字。
  // 自訂魔能祈喚（4d）的按鈕接在內建後面：說明照自訂內容（數值填空、骰式可點），不扣資源。
  function getSelectedInvocationEntries(mode) {
    if (typeof eldritchInvocations === "undefined" || !getClassLevel("warlock")) return [];
    return [...getBuiltinInvocationEntries(mode), ...(globalScope.UserContent?.getClassOptionActionEntries?.(mode, FEATURE_SOURCE_LABELS.invocation) || [])];
  }

  function getBuiltinInvocationEntries(mode) {
    return getClassActionRules("warlock").filter(rule => rule.source === "invocation" && rule.mode === mode).flatMap(rule => {
      if (getClassRuleLevel("warlock") < rule.level || !hasSelectedEldritchInvocation(rule.invocation)) return [];
      if (rule.requiresInvocation && !hasSelectedEldritchInvocation(rule.requiresInvocation)) return [];
      const invocation = eldritchInvocations.find(entry => entry.id === rule.invocation);
      if (!invocation) return [];
      return [{
        key: rule.key,
        featureId: rule.descriptionIds[0],
        label: invocation.name,
        source: FEATURE_SOURCE_LABELS.invocation,
        description: sourceToPlainText(getFeatureChoiceSourceHtml(invocation)),
        dynamic: true
      }];
    });
  }

  function getSelectedMetamagicEntries(mode) {
    if (mode !== "bonus" || getClassLevel("sorcerer") < 2) return [];

    return Array.from(
      document.querySelectorAll("#metamagicOptions input[data-metamagic-name]:checked")
    ).flatMap(input => {
      if (input.dataset.metamagicName !== "瞬發法術") return [];
      const option = typeof metamagicOptions === "undefined" ? null : metamagicOptions.find(entry => entry.name === "瞬發法術");
      const description = option ? sourceToPlainText(getFeatureChoiceSourceHtml(option)) : "";
      if (!description) return [];

      const label = input.dataset.metamagicName || "超魔法";
      return [{
        key: `dynamic-${mode}-metamagic-${stableKeyHash(label)}`,
        label,
        source: FEATURE_SOURCE_LABELS.metamagic,
        description,
        dynamic: true
      }];
    });
  }


  function formatSignedModifier(value) {
    const modifier = Number(value);
    if (!Number.isFinite(modifier) || modifier === 0) return "+ 0";
    return modifier > 0 ? `+ ${modifier}` : `- ${Math.abs(modifier)}`;
  }

  function formatDiceWithModifier(dice, modifier) {
    return `${dice} ${formatSignedModifier(modifier)}`;
  }


  // invocationId：魔能祈喚小節的 ID（內容檔動作的 invocation／requiresInvocation）；勾著而且生效（先決條件符合）才算。
  function hasSelectedEldritchInvocation(invocationId) {
    if (!invocationId) return true;
    return globalScope.hasWarlockInvocation?.(invocationId) === true;
  }


  // 職業的跑團說明來自 class-content.generated.js 的 classTabletopText（由 content/ 的職業內容檔建置，段落 ID → HTML）：
  // tabletop 為各段落的跑團動作說明，summaries 為跑團總覽與 tabletop 不同時的版本。網站只處理一種標記：
  // - data-tabletop-value="名稱"：內文是通用文字，跑團改顯示該職業內容檔數值（特性表欄位、values）
  //   依目前等級與屬性值算出的文字（character-rules.js 的 getClassValueText，套用 format）；無值時保留通用文字。
  // 職業說明的數值（內容檔 values）：看這個職業的職業等級；等級未填時另外標記（levelBlank）。
  function getClassValueContext(className) {
    return {
      level: getClassRuleLevel(className),
      levelBlank: !globalScope.isCharacterLevelSet?.(),
      proficiencyBonus: getProficiencyBonus(),
      abilityScores: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(id => [id, readAbilityScore(id)]))
    };
  }

  // 跑團純文字說明的清單符號（全站共用一個：ActionPanel.LIST_BULLET；user-content.js 的子職說明產生、tabletop-druid.js 讀回排成清單）。
  // 使用者在編輯視窗輸入的「- 」寫法不變，只改顯示。不用「・」（同一張卡片裡是分隔符號）。
  const LIST_BULLET = "• ";

  // 職業描述段落轉為跑團純文字：忽略原始碼縮排，區塊之間空一行，清單項目以清單符號開頭並連續排列。
  const CLASS_DESCRIPTION_SKIPPED = "table, input, button, select, label, [hidden], .is-hidden, script, style";
  const CLASS_DESCRIPTION_BLOCKS = new Set(["P", "DIV", "SECTION", "UL", "OL", "H4", "H5", "H6", "BLOCKQUOTE", "DETAILS", "SUMMARY"]);

  function classDescriptionToPlainText(root) {
    const lines = [];
    let text = "";
    let inListItem = false;
    const flush = () => {
      const line = text.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
      if (line) lines.push({ line: inListItem ? `${LIST_BULLET}${line}` : line, listItem: inListItem });
      text = "";
    };
    const walk = node => {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.nodeValue.replace(/ /g, " ").replace(/[ \t\r]*\n\s*/g, "");
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches(CLASS_DESCRIPTION_SKIPPED)) return;
      if (node.tagName === "BR") {
        text += "\n";
        return;
      }
      const isListItem = node.tagName === "LI";
      const isBlock = isListItem || CLASS_DESCRIPTION_BLOCKS.has(node.tagName);
      const outerListItem = inListItem;
      if (isBlock) flush();
      if (isListItem) inListItem = true;
      node.childNodes.forEach(walk);
      if (isBlock) flush();
      inListItem = outerListItem;
    };
    root.childNodes.forEach(walk);
    flush();
    return lines.map((entry, index) => {
      if (!index) return entry.line;
      return `${entry.listItem && lines[index - 1].listItem ? "\n" : "\n\n"}${entry.line}`;
    }).join("");
  }

  const classTextBlockCache = new Map();

  // 跑團文字（kind 為 "tabletop" 或 "summaries"）的段落包成區塊；沒有時回傳 null。
  function getClassTextBlock(className, kind, id) {
    const map = typeof classTabletopText === "undefined" ? null : classTabletopText[className]?.[kind];
    if (!map || !Object.hasOwn(map, id)) return null;
    const raw = String(map[id]);
    const cacheKey = `${className}:${kind}:${id}`;
    let cached = classTextBlockCache.get(cacheKey);
    if (!cached || cached.raw !== raw) {
      const block = document.createElement("div");
      block.innerHTML = raw;
      cached = { raw, block };
      classTextBlockCache.set(cacheKey, cached);
    }
    return cached.block;
  }

  function getClassTextBlocks(className) {
    const entries = typeof classTabletopText === "undefined" ? {} : classTabletopText[className] || {};
    return ["tabletop", "summaries"].flatMap(kind => Object.keys(entries[kind] || {}).map(id => getClassTextBlock(className, kind, id)));
  }

  function resolveTabletopValue(element, className, context) {
    let value = null;
    try {
      value = globalScope.getClassValueText?.(className, element.dataset.tabletopValue, context) ?? null;
    } catch (error) {
      value = null;
    }
    if (value === null || !String(value).trim()) return;
    // 數值文字裡的換行（例如術士生成法術位一環一行，fromTable 的 join 是換行）換成 <br>，轉純文字時才留得住。
    element.replaceChildren();
    String(value).split("\n").forEach((line, index) => {
      if (index) element.appendChild(document.createElement("br"));
      element.appendChild(document.createTextNode(line));
    });
  }

  function getTabletopBlockText(block, className, { overview = false } = {}) {
    // 自訂子職能力的段落（user-content.js 掛上，data-user-text 是原文）：名稱與給予選的值在這時才代入；
    // 有選項清單時接上選的選項（總覽是一句話提醒，按鈕說明列出每個選項）。
    const userText = block.querySelector?.("[data-user-text]");
    if (userText && globalScope.UserContent?.renderUserFeatureTabletopText) {
      return globalScope.UserContent.renderUserFeatureTabletopText(userText.dataset.userFeature, userText.dataset.userText, { overview });
    }
    const copy = block.cloneNode(true);
    const context = getClassValueContext(className);
    copy.querySelectorAll("[data-tabletop-value]").forEach(element => resolveTabletopValue(element, className, context));
    return classDescriptionToPlainText(copy);
  }

  // descriptionIds 為 "id" 或 ["id", { id, level }]；已達等級的段落依序以空行串接。
  // 任一需要的段落缺少時回傳空字串：按鈕不出現（建置與回歸檢查會回報缺少的段落）。
  function getClassActionDescription(className, descriptionIds) {
    const level = getClassRuleLevel(className);
    const parts = [];
    for (const item of [].concat(descriptionIds || [])) {
      const isGated = Boolean(item) && typeof item === "object";
      if (isGated && level < (Number(item.level) || 0)) continue;
      const id = isGated ? item.id : item;
      const block = getClassTextBlock(className, "tabletop", id);
      if (!block) return "";
      parts.push(getTabletopBlockText(block, className));
    }
    return parts.filter(Boolean).join("\n\n");
  }

  // 跑團總覽是一句話提醒：與動作按鈕同一段落（summaries 有不同版本時改讀 summaries），清單併為一行。
  // 顯示條件與等級門檻由呼叫端決定；段落缺少時回傳空字串。
  function getClassOverviewDescription(className, descriptionId) {
    const block = getClassTextBlock(className, "summaries", descriptionId) || getClassTextBlock(className, "tabletop", descriptionId);
    if (!block) return "";
    return getTabletopBlockText(block, className, { overview: true })
      .split("\n")
      .map(line => (line.startsWith(LIST_BULLET) ? line.slice(LIST_BULLET.length) : line).trim())
      .filter(Boolean)
      .join("");
  }

  // 建置時已檢查段落與數值名稱（tools/class-content）；這裡另對網站實際讀到的 classTabletopText 做同樣的檢查（回歸檢查用）。
  function getClassDescriptionIssues() {
    const issues = [];
    const classNames = new Set([
      ...(typeof classTabletopText === "undefined" ? [] : Object.keys(classTabletopText)),
      ...(typeof classRules === "undefined" ? [] : Object.keys(classRules))
    ]);
    classNames.forEach(className => {
      const blocks = typeof classTabletopText === "undefined" ? {} : classTabletopText[className]?.tabletop || {};
      // 動作說明段落、只顯示勾選選項的段落，以及內容檔每個能力與子能力的段落（跑團總覽依 ID 讀取）。
      const ids = [
        ...getClassActionRules(className).flatMap(rule => [
          ...rule.descriptionIds,
          ...(rule.selectedOptionOnly?.options || []).map(option => option.blockId)
        ]),
        ...(globalScope.getClassFeatureRules?.(className) || []).flatMap(feature => [feature.id, ...(feature.parts || []).map(part => part.id)])
      ].map(item => (item && typeof item === "object" ? item.id : item));
      new Set(ids).forEach(id => {
        if (!Object.hasOwn(blocks, id)) issues.push(`${className}: 找不到 "${id || ""}" 的跑團說明段落`);
      });
      new Set(getClassTextBlocks(className).flatMap(root => Array.from(root.querySelectorAll("[data-tabletop-value]"), element => element.dataset.tabletopValue))).forEach(key => {
        if (!globalScope.hasClassValue?.(className, key)) issues.push(`${className}: data-tabletop-value="${key}" 不是此職業內容檔的數值`);
      });
    });
    return issues;
  }

  // level：職業按鈕是那個職業的職業等級，種族按鈕是總等級。
  function resolveFeatureRules(rules, mode, source, describe, level) {
    return rules.flatMap(rule => {
      if (rule.mode !== mode || level < rule.level) return [];
      if (rule.className && !getClassLevel(rule.className)) return [];
      if (rule.choiceId && document.getElementById(rule.choiceId)?.value !== rule.choiceValue) return [];
      if (rule.checkedId && !document.getElementById(rule.checkedId)?.checked) return [];
      if (rule.invocation && !hasSelectedEldritchInvocation(rule.invocation)) return [];
      if (rule.requiresInvocation && !hasSelectedEldritchInvocation(rule.requiresInvocation)) return [];
      let description = typeof rule.description === "function" ? rule.description() : rule.description || describe(rule);
      if (!description) return [];
      if (rule.proficiencyValue) description = description.replace(/熟練加值/gu, String(getProficiencyBonus()));
      const resolvedSteps = rule.resolveSteps?.();
      return [{
        key: rule.key || `dynamic-${mode}-${source}-${rule.id}`,
        label: typeof rule.label === "function" ? rule.label() : rule.label,
        source: FEATURE_SOURCE_LABELS[source],
        description,
        requiredLevel: rule.level,
        ...(rule.legacyKeys ? { legacyKeys: rule.legacyKeys } : {}),
        ...(rule.resourceKey ? { resourceKey: rule.resourceKey } : {}),
        ...(rule.spellSlotMinLevel ? { spellSlotMinLevel: rule.spellSlotMinLevel } : {}),
        ...(rule.resourceCost ? { resourceCost: rule.resourceCost } : {}),
        ...(rule.stateId ? { stateId: rule.stateId } : {}),
        ...(rule.while ? { while: rule.while } : {}),
        ...(rule.resolution ? { resolution: rule.resolution } : {}),
        ...(resolvedSteps?.length ? { resolution: resolvedSteps } : {}),
        ...(rule.resolveSteps && !resolvedSteps?.length ? { resolutionUnavailable: "請先選擇龍族血統" } : {}),
        // 自訂子職的按鈕：說明區照自訂專長（數值填空、骰式可點、擲骰；有扣資源時「使用能力」先扣再擲）。
        ...(rule.userFeature ? { userFeature: rule.userFeature, userContent: true, dice: rule.dice || "",
          ...(rule.resourceLabel ? { resourceLabel: rule.resourceLabel } : {}) } : {}),
        ...(rule.druidOperation ? { druidOperation: rule.druidOperation } : {}),
        ...(typeof rule.descriptionIds?.[0] === "string" ? { featureId: rule.descriptionIds[0] } : {}),
        ...(rule.tabletopOnly ? { tabletopOnly: true } : {}),
        dynamic: true
      }];
    });
  }

  // 每個職業看自己的職業等級。
  function getExplicitClassEntries(mode) {
    return getClassEntries().flatMap(({ classId: className }) =>
      resolveFeatureRules(getClassActionRules(className).filter(rule => rule.source === "class"), mode, "class",
        rule => getClassActionDescription(className, rule.descriptionIds), getClassRuleLevel(className)));
  }

  function getExplicitRaceEntries(mode) {
    const raceName = document.getElementById("race")?.value || "";
    return resolveFeatureRules(getRaceActionRules(raceName), mode, "race", () => "", getCharacterLevel());
  }

  // 兼職（C7）：不同職業給的額外攻擊不疊加（content/srd/rules/multiclass.yaml）。按鈕的能力有 extraAttack（內容檔）時，
  // 每個職業算出它的攻擊次數（那個職業達到等級的 extraAttack 取最大），只留次數最多的那個職業的按鈕（一樣多時留前面的職業）；
  // 只限契約武器的（饑渴魔刃、饕餮魔刃，pactWeapon）次數比任何武器的最多次數還多時才另外留。只有一個來源時什麼都不藏。
  function withoutStackedExtraAttacks(entries) {
    const classEntries = getClassEntries();
    const sources = new Map();
    const owners = new Map();
    entries.forEach(entry => {
      if (!entry.featureId) return;
      // 魔能祈喚的按鈕（來源可能標成職業或魔能祈喚）：契術師附錄小節的 extraAttack。
      const part = (globalScope.getClassRules?.("warlock")?.appendix || []).flatMap(item => item.parts || [])
        .find(item => item.id === entry.featureId && item.extraAttack);
      if (part) {
        const source = sources.get("pact") || { attacks: 0, pact: true };
        source.attacks = Math.max(source.attacks, part.extraAttack.attacks);
        sources.set("pact", source);
        owners.set(entry, "pact");
        return;
      }
      if (entry.source !== FEATURE_SOURCE_LABELS.class) return;
      const owner = classEntries.find(({ classId }) => (globalScope.getClassFeatureRules?.(classId) || [])
        .some(feature => feature.id === entry.featureId && feature.extraAttack));
      if (!owner) return;
      if (!sources.has(owner.classId)) {
        const attacks = Math.max(0, ...(globalScope.getClassFeatureRules?.(owner.classId) || [])
          .filter(feature => feature.extraAttack && feature.level <= owner.level).map(feature => feature.extraAttack.attacks));
        sources.set(owner.classId, { attacks, pact: false });
      }
      owners.set(entry, owner.classId);
    });
    if (sources.size < 2) return entries;
    const anyWeapon = [...sources.entries()].filter(([, source]) => !source.pact);
    const best = anyWeapon.reduce((winner, next) => next[1].attacks > winner[1].attacks ? next : winner, anyWeapon[0] || [null, { attacks: 0 }]);
    const keep = new Set(best[0] ? [best[0]] : []);
    if ((sources.get("pact")?.attacks || 0) > best[1].attacks) keep.add("pact");
    return entries.filter(entry => !owners.has(entry) || keep.has(owners.get(entry)));
  }

  function getDynamicOptions(mode) {
    if (mode !== "action" && mode !== "bonus" && mode !== "reaction" && mode !== "movement") return [];
    const entries = [
      ...getExplicitClassEntries(mode),
      ...getExplicitRaceEntries(mode),
      ...getTabletopFeatRuleEntries(mode),
      ...getSelectedInvocationEntries(mode),
      ...getSelectedMetamagicEntries(mode),
      // 選項庫的選項按鈕（21.37，user-content.js）：重複選只出現一次，扣資源的帶 resourceKey／resourceCost。
      ...(globalScope.UserContent?.getOptionLibraryActionEntries?.(mode) || [])
    ];
    const seen = new Set();
    return withoutStackedExtraAttacks(entries).filter(entry => {
      const fingerprint = `${entry.source}|${entry.label}|${entry.description}`.replace(/\s+/g, " ");
      if (seen.has(fingerprint)) return false;
      seen.add(fingerprint);
      return true;
    });
  }

  let sheetUnarmedCopy = null;
  function createDescriptionCopy(option) {
    const copy = document.createElement("div");
    copy.className = "action-description-copy";
    if (globalScope.RuleReferences) globalScope.RuleReferences.appendText(copy, option.description);
    else copy.textContent = option.description;
    if (option.key === "unarmed") sheetUnarmedCopy = { copy, option };
    return copy;
  }

  function createDescriptionHeading(option) {
    const heading = document.createElement("div");
    heading.className = "action-description-heading";
    const titleGroup = document.createElement("div");
    titleGroup.className = "action-description-title";
    const title = document.createElement("strong");
    title.textContent = option.label;
    titleGroup.appendChild(title);
    if (option.englishLabel) {
      const english = document.createElement("span");
      english.className = "action-description-english";
      english.lang = "en";
      english.textContent = option.englishLabel;
      titleGroup.appendChild(english);
    }
    heading.appendChild(titleGroup);
    if (option.source) {
      const source = document.createElement("span");
      source.className = "action-description-timing";
      source.textContent = option.source;
      heading.appendChild(source);
    }
    return heading;
  }

  // 「徒手」（含攻擊動作底下的那一段）在顯示時才接上目前的數值，按鈕列建好之後屬性或裝備改了也是目前的數值。
  function renderDescription(description, option, details = []) {
    option = withUnarmedStrikeNumbers(option);
    details = details.map(detail => withUnarmedStrikeNumbers(detail));
    if (description.id === "action-description") sheetUnarmedCopy = null;
    const sections = details.map(detail => {
      const section = document.createElement("div");
      section.className = "action-description-section";
      section.dataset.actionDetail = detail.key;
      section.append(createDescriptionHeading(detail), createDescriptionCopy(detail));
      return section;
    });
    description.replaceChildren(createDescriptionHeading(option), createDescriptionCopy(option), ...sections);
  }

function getButtonLabel(option) {
  return String(option.label).replace(/^等級\s*\d+\s*[：:]\s*/u, "");
}

  // 「徒手」的說明接上目前的數值：和攻擊列同一個計算（sheet-attacks.js 的 getUnarmedStrikeSummary，角色卡與跑團共用），武器攻擊自動化關閉時不接。
  // 說明顯示時（renderDescription）再算一次；基底一律用 STATIC_OPTIONS 的原文，重複套用也不會疊加。
  // tabletop：跑團的說明照武器卡（荒野形態用野獸的屬性）。
  function withUnarmedStrikeNumbers(option, { tabletop = false } = {}) {
    if (option?.key !== "unarmed") return option;
    const base = STATIC_OPTIONS.basic.find(item => item.key === "unarmed").description;
    const summary = globalScope.getUnarmedStrikeSummary?.({ tabletop });
    return { ...option, description: summary ? `${base}
目前（${summary.name}）：命中 ${summary.hit}，傷害 ${summary.damage}。` : base };
  }

  function getAvailableStaticOptions(mode) {
    return (STATIC_OPTIONS[mode] || []).map(withUnarmedStrikeNumbers);
  }

function getModeOptions(mode) {
  if (!STATIC_OPTIONS[mode]) return [];
  return [...getAvailableStaticOptions(mode), ...getDynamicOptions(mode)];
}

  function getPublicModeOptions(mode) {
    return Object.freeze(
      getAvailableStaticOptions(mode).map(option => Object.freeze({ ...option }))
    );
  }

  // 角色各職業的職業按鈕裡找這個按鈕：{ rule, className }，沒有時 null。
  function getCurrentClassActionRule(option) {
    if (option.source !== FEATURE_SOURCE_LABELS.class) return null;
    for (const { classId: className } of getClassEntries()) {
      const rule = getClassActionRules(className).find(item => item.key === option.key);
      if (rule) return { rule, className };
    }
    return null;
  }

  function getTabletopDescription(option) {
    let description = option.description;
    const current = getCurrentClassActionRule(option);
    const selectedOnly = current?.rule.selectedOptionOnly;
    if (selectedOnly) {
      // 跑團只顯示目前勾選的選項段落（例如狩獵目標）。
      const className = current.className;
      const choice = selectedOnly.options.find(item => document.getElementById(item.inputId)?.checked);
      description = (choice && getClassActionDescription(className, choice.blockId)) || `請在職業能力中選擇${selectedOnly.name}。`;
    }
    return { ...option, description };
  }

  // 跑團分頁：內容檔的 tabletopAlso 讓按鈕另外列在其他分頁（例如吟遊詩人激勵也列在動作）；tabletopHidden 不顯示。
  function getTabletopAlsoOptions(mode) {
    const rules = getClassEntries().flatMap(({ classId }) => getClassActionRules(classId)).filter(rule => rule.tabletopAlso === mode);
    return [...new Set(rules.map(rule => rule.mode))].flatMap(otherMode => getModeOptions(otherMode)
      .filter(option => rules.some(rule => rule.mode === otherMode && rule.key === option.key))
      .map(option => ({ ...option, originalMode: otherMode })));
  }

  // 角色卡動作頁正顯示「徒手」（攻擊動作底下那一段）的說明時重繪（攻擊列重算時由 sheet-attacks.js 的 renderHandAttacks 呼叫），數值跟著屬性與裝備更新。
  function refreshUnarmedDescription() {
    const state = sheetUnarmedCopy;
    if (!state?.copy.isConnected) return;
    const option = withUnarmedStrikeNumbers(state.option);
    if (option.description !== state.option.description) state.copy.replaceWith(createDescriptionCopy(option));
  }

  function getPublicTabletopModeOptions(mode) {
    return Object.freeze(
      [...(mode === "action" ? TABLETOP_ACTION_OPTIONS : []), ...(mode === "movement" ? TABLETOP_MOVEMENT_OPTIONS : []), ...getModeOptions(mode), ...getTabletopAlsoOptions(mode)]
        .filter(option => {
          if (getCurrentClassActionRule(option)?.rule.tabletopHidden) return false;
          if (mode !== "movement") return true;
          if (option.key === "special-speeds" || option.key === "speed-changes") return false;
          return option.key !== "flying"
            || (globalScope.getRaceRules?.(document.getElementById("race")?.value || "")?.traits || []).some(trait => trait.flight && getCharacterLevel() >= trait.level)
            || Boolean(globalScope.TabletopMode?.getShapeForm?.()?.speeds?.["飛行"] || globalScope.TabletopMode?.getShapeForm?.()?.speeds?.["游泳"])
            || (getClassLevel("wizard") > 0 && globalScope.TabletopSpells?.isSpellCurrentlySelected?.("fly"));
        })
        .map(option => Object.freeze(getTabletopDescription(option.key === "unarmed" ? withUnarmedStrikeNumbers(option, { tabletop: true }) : option)))
    );
  }

  function getPublicModeMeta(mode) {
    return MODE_META[mode]
      ? Object.freeze({ ...MODE_META[mode] })
      : null;
  }

  function mountReferenceChoices(gridId, descriptionId, options, render = renderDescription) {
    const grid = document.getElementById(gridId);
    const description = document.getElementById(descriptionId);
    const buttons = options.map(option => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "action-option-button";
      button.dataset.actionOptionKey = option.key;
      button.textContent = option.label || option.zh;
      button.addEventListener("click", () => select(option, button));
      return button;
    });

    function select(option, selectedButton) {
      buttons.forEach(button => {
        const selected = button === selectedButton;
        button.classList.toggle("is-selected", selected);
        button.setAttribute("aria-pressed", String(selected));
      });
      render(description, option);
    }

    grid.replaceChildren(...buttons);
    select(options[0], buttons[0]);
  }

  function scheduleDynamicRefresh() {
    if (scheduledRefresh) return;
    scheduledRefresh = requestAnimationFrame(() => {
      scheduledRefresh = 0;
      // The legacy panel displays fixed rules. Character changes only invalidate
      // its dynamic consumers; keep the static buttons, selection and focus intact.
      // getTabletopOptions still reads canonical controls synchronously.
      if (currentMode === "action" || currentMode === "bonus" || currentMode === "reaction" || currentMode === "movement") {
        globalScope.dispatchEvent?.(new CustomEvent("actionpanelchange", {
          detail: { mode: currentMode, source: "character" }
        }));
      }
    });
  }

  function handleDynamicSourceChange(event) {
    const target = event.target;
    if (!target?.matches) return;
    if (target.matches("#class, #race, #level, #str, #dex, #con, #int, #wis, #cha")
      || target.closest("#classFeatures, #raceFeatures, #feats-area, #eldritch-invocations-output, #metamagicOptions")) {
      scheduleDynamicRefresh();
    }
  }

  function bindRuleTabs(tabList) {
    const tabs = Array.from(tabList.querySelectorAll('[role="tab"]'));
    const panels = tabs.map(tab => document.getElementById(tab.getAttribute("aria-controls")));
    function activateTab(index) {
      tabs.forEach((tab, current) => {
        const active = current === index;
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        panels[current].hidden = !active;
      });
    }

    tabs.forEach((tab, index) => tab.addEventListener("click", () => activateTab(index)));
    tabList.addEventListener("keydown", event => {
      const current = tabs.indexOf(event.target);
      if (current < 0) return;
      let next;
      switch (event.key) {
        case "ArrowRight": next = (current + 1) % tabs.length; break;
        case "ArrowLeft": next = (current - 1 + tabs.length) % tabs.length; break;
        case "Home": next = 0; break;
        case "End": next = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      activateTab(next);
      tabs[next].focus();
    });
  }

  function observeDynamicSources() {
    const observer = new MutationObserver(scheduleDynamicRefresh);
    [
      "classFeatures", "raceFeatures", "feats-area", "eldritch-invocations-output", "metamagicOptions"
    ].forEach(id => {
      const target = document.getElementById(id);
      if (target) observer.observe(target, { childList: true, subtree: true, characterData: true });
    });
    document.addEventListener("change", handleDynamicSourceChange);
    document.addEventListener("input", handleDynamicSourceChange);
    globalScope.addEventListener("spellmanagementchange", scheduleDynamicRefresh);
  }

  function mountActionReferences(sheet) {
    sheet.querySelectorAll(".combat-guide-tabs, .action-mode-tabs").forEach(bindRuleTabs);
    const labels = { basic: "動作", bonus: "附贈", reaction: "反應", movement: "移動" };
    // 這三種效果跟著該次攻擊的來源走，可能出現在攻擊動作或反應中。
    const unarmedKeys = ["unarmed", "grapple", "shove"];
    const sheetOptions = Object.entries(STATIC_OPTIONS).flatMap(([mode, options]) => options.map(option => ({
      ...option,
      mode,
      source: unarmedKeys.includes(option.key) ? null : labels[mode],
      englishLabel: option.key === "offhand-attack" ? "Light Extra Attack" : option.englishLabel,
      description: option.key === "offhand-attack"
        ? globalScope.WEAPON_RULE_DESCRIPTIONS?.property?.輕型 || option.description
        : SHEET_ACTION_COPY[option.key] || option.description
    })));
    const byKey = new Map(sheetOptions.map(option => [option.key, option]));
    const attackKeys = ["offhand-attack", "opportunity-attack", ...unarmedKeys];
    const movementLabels = {
      climbing: "Climbing",
      crawling: "Crawling",
      "long-jump": "Long Jump",
      "high-jump": "High Jump",
      swimming: "Swimming",
      flying: "Flying"
    };
    const speedKeys = ["special-speeds", "speed-changes"];
    const excluded = new Set([...attackKeys, ...Object.keys(movementLabels), ...speedKeys, "execute-ready", "drink-potion"]);
    const detailsByKey = {
      attack: attackKeys.map(key => byKey.get(key)),
      movement: [byKey.get("dash"), ...Object.entries(movementLabels).map(([key, englishLabel]) => ({
        ...byKey.get(key), englishLabel
      }))],
      ready: [{ ...byKey.get("execute-ready"), englishLabel: "Use Readied Action" }]
    };
    const movement = {
      key: "movement", label: "移動", englishLabel: "Movement", mode: "movement", source: labels.movement,
      description: "在自己的回合可以分段移動，並把移動穿插在行動前後。你的速度決定能移動多遠。"
    };
    const general = sheetOptions.filter(option => !excluded.has(option.key))
      .map(option => option.key === "dash" ? movement : option);
    mountReferenceChoices("action-option-grid", "action-description", general, (description, option) => {
      currentMode = option.mode;
      renderDescription(description, option, detailsByKey[option.key]);
    });
    mountReferenceChoices("condition-button-grid", "condition-display-grid", globalScope.DND_CONDITIONS, globalScope.renderDndConditionDescription);
    mountReferenceChoices("hazard-button-grid", "hazard-display-grid", globalScope.DND_HAZARDS, globalScope.renderDndHazardDescription);
    const otherRules = SHEET_OTHER_RULES.map(option => option.key === "heroic-inspiration" ? {
      ...option,
      description: skills_example_uses.英雄激勵.replace(/\*\*/g, "") +
        "\n\n已有英雄激勵時再次獲得，可以把新獲得的那一次給尚未擁有英雄激勵的玩家角色，否則會失去這次獎勵。"
    } : option);
    mountReferenceChoices("action-reference-other-grid", "action-reference-other-description", [...otherRules, ...speedKeys.map(key => byKey.get(key))]);
  }

  function initializeActionPanel() {
    const sheet = document.getElementById("tab-actions");
    if (!sheet) return;
    // 跑團模式隨時需要角色來源；速查沒有存檔欄位，首次切入或預覽時才照當下數值建立。
    observeDynamicSources();
    function mount() {
      mountActionReferences(sheet);
      sheet.removeEventListener("page-swipe-preview", mount);
      globalScope.removeEventListener("tabchange", onTabChange);
    }
    function onTabChange() {
      if (sheet.classList.contains("active")) mount();
    }
    sheet.addEventListener("page-swipe-preview", mount);
    globalScope.addEventListener("tabchange", onTabChange);
    onTabChange();
  }

  globalScope.ActionPanel = Object.freeze({
    getModes() {
      return Object.freeze(Object.keys(MODE_META));
    },
    getModeMeta: getPublicModeMeta,
    getOptions: getPublicModeOptions,
    getTabletopOptions: getPublicTabletopModeOptions,
    getSourceLabels() {
      return Object.freeze({ ...FEATURE_SOURCE_LABELS });
    },
    getButtonLabel,
    getInactiveActionLabels,
    LIST_BULLET,
    getClassDescription: getClassActionDescription,
    getClassOverviewDescription,
    getClassDescriptionIssues,
    requestRefresh: scheduleDynamicRefresh,
    refreshUnarmedDescription
  });

  document.addEventListener("DOMContentLoaded", initializeActionPanel);
})(typeof window !== "undefined" ? window : globalThis);
