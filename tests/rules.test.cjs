/* =========================================================
 * 「规则与机制」弹窗测试：静态文案对账 + 等级表并入 + 分态跳转
 * 文案不许和代码里的数值各说各话，所以这里直接拿 index.html 当断言对象。
 * 运行：node --test tests/rules.test.cjs
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { readManual } = require("./doc-source.cjs");

const HTML = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const CSS = fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8");
const UI_SRC = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
const MAIN_SRC = fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8");
const GUIDE = readManual("docs/游戏说明.md");
const BATTLE_GUIDE = readManual("docs/战斗与卡牌.md");
const MAP_GUIDE = readManual("docs/地图与探索.md");
const BEAST_GUIDE = readManual("docs/界兽与引路.md");
const MAP_SRC = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
const PLAYER_SRC = fs.readFileSync(path.join(__dirname, "../js/core/player.js"), "utf8");
const START = HTML.indexOf('id="modal-help"');
const END = HTML.indexOf("<!-- ================= 脚本加载区");
const HELP = HTML.slice(START, END);

/* ---------- 最小 DOM 桩：够 openHelp / showLevelsTable 跑通 ---------- */
function makeNode() {
    const cls = new Set();
    return {
        id: "", scrollCalls: 0, attrs: {},
        classList: {
            add: (c) => cls.add(c), remove: (c) => cls.delete(c),
            contains: (c) => cls.has(c), toggle: (c, on) => { on ? cls.add(c) : cls.delete(c); }
        },
        setAttribute(k, v) { this.attrs[k] = v; },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
        removeAttribute(k) { delete this.attrs[k]; },
        scrollIntoView() { this.scrollCalls++; }
    };
}
const dom = {};
function el(id) { return (dom[id] = dom[id] || Object.assign(makeNode(), { id })); }

const nodes = {};
function nodeFor(sel) {
    if (!nodes[sel]) nodes[sel] = { buf: [], val: "", props: {}, attrs: {}, classes: new Set() };
    const n = nodes[sel];
    const api = {
        length: 1,
        on: () => api,
        append: (h) => { n.buf.push(String(h)); return api; },
        empty: () => { n.buf.length = 0; return api; },
        html: (h) => { if (h === undefined) return n.buf.join(""); n.buf.length = 0; n.buf.push(String(h)); return api; },
        text: (v) => { if (v === undefined) return n.text; n.text = String(v); return api; },
        val: () => n.val,
        css: () => api,
        prop: (k, v) => { if (v === undefined) return n.props[k]; n.props[k] = v; return api; },
        attr: (k, v) => { if (v === undefined) return n.attrs[k]; n.attrs[k] = v; return api; },
        removeAttr: (k) => { delete n.attrs[k]; return api; }, data: () => api,
        addClass: (c) => { n.classes.add(c); return api; },
        removeClass: (c) => { n.classes.delete(c); return api; },
        toggleClass: () => api, hasClass: (c) => n.classes.has(c),
        find: () => api, children: () => api, closest: () => api, remove: () => api,
        each: () => api, first: () => api, is: () => false, show: () => api, hide: () => api,
        scrollTop: () => 0,
        modal: (act) => { shown.push(sel + ":" + act); return api; }
    };
    return api;
}
const shown = [];
function $(sel) { return nodeFor(typeof sel === "string" ? sel : "?"); }
$.fn = { modal: true };

globalThis.window = globalThis;
globalThis.jQuery = $;
globalThis.document = {
    hidden: false, visibilityState: "visible",
    getElementById: (id) => el(id),
    querySelector: (sel) => {
        const m = /^\[data-bs-target="#([\w-]+)"\]$/.exec(sel);
        return m ? el("trigger-" + m[1]) : null;
    }
};
globalThis.addEventListener = () => {};
globalThis.requestAnimationFrame = () => 0;

/* battle.js 也要真挂上：✊ 猜拳名单（GAMBLE）住在它里面，下面的表尺量的是导出的真表，
   不是拿正则猜源码（与 map 那边量 M.BEAST_SCOUT_PROSE 同一口径）。载入只需 GameUtil/GameConst/
   GameLog/GAME，全在本列表前几位备齐；GameFx 只在运行时函数里碰，读表不经过它 */
["../js/core/util.js", "../js/core/state.js", "../js/map/mapdata.js", "../js/core/log.js", "../js/core/data.js",
    "../js/core/skilltext.js", "../js/core/player.js", "../js/core/battle.js", "../js/ui.js"].forEach((rel) => require(path.join(__dirname, rel)));

const GAME = globalThis.GAME;
const UI = globalThis.GameUI;
const HAB_NAMES = Object.keys(globalThis.GameMapData.HABITATS).map((z) => globalThis.GameMapData.HABITATS[z].name);

beforeEach(() => {
    GAME.data = globalThis.GameData.normalizeData(JSON.parse(fs.readFileSync(path.join(__dirname, "../data.json"), "utf8")));
    GAME.cardMap = {};
    GAME.data.cards.forEach((c) => { GAME.cardMap[c.id] = c; });
    GAME.player = globalThis.createNewPlayer();
    GAME.enemies = [];
    GAME.battleActive = false;
    Object.keys(dom).forEach((k) => delete dom[k]);
    Object.keys(nodes).forEach((k) => delete nodes[k]);
    /* 页面初始态：除地图小节外，其余开关都是折叠的 */
    ["help-battle", "help-grow", "help-entry"].forEach((id) => {
        const t = el("trigger-" + id);
        t.classList.add("collapsed");
        t.setAttribute("aria-expanded", "false");
    });
    shown.length = 0;
    globalThis.GameMap = { enabled: () => false };
});

/* ============ 静态文案：弹窗结构与关键数值 ============ */

test("规则弹窗是分态手风琴，每个开关都指得到对应小节", () => {
    assert.ok(START > -1 && END > START, "找不到 modal-help 区块");
    assert.ok(/class="accordion" id="help-accordion"/.test(HELP), "规则弹窗没改成分态手风琴");
    const toggles = [...HELP.matchAll(/data-bs-toggle="collapse" data-bs-target="#([\w-]+)"[^>]*aria-expanded="(true|false)"[^>]*aria-controls="([\w-]+)"/g)];
    assert.ok(toggles.length >= 3, "小节开关太少：" + toggles.map((m) => m[1]).join(","));
    const open = [];
    toggles.forEach(([, id, expanded, controls]) => {
        assert.ok(HELP.includes(`id="${id}"`), `开关指向的 #${id} 不存在`);
        assert.strictEqual(controls, id, `开关的 aria-controls 与 data-bs-target 不一致：${id}/${controls}`);
        const shownBody = new RegExp(`id="${id}" class="accordion-collapse collapse show"`).test(HELP);
        assert.strictEqual(expanded === "true", shownBody, `${id}：开关状态与小节展开状态不一致`);
        if (shownBody) open.push(id);
    });
    assert.strictEqual(open.length, 1, "默认展开的小节应只有一个");
    assert.ok(/<h5 class="modal-title">📖 规则与机制/.test(HTML), "弹窗标题不对");
});

/* 眼验 2026-10-18：「大地图态」31 条一层平铺、约 1.9 万字，条目之间零间距，最长一条 3,117 字一处换行都没有，
   打开弹窗就是整块砖。落地只动排版（一个字没删）：8 个组标题把它分组、样式表给条目间距与 76ch 行宽、
   最长的两条内部补了换行。这把尺量的是**连续不换行的那一段**，不是条目总长——3,117 字切成 589 一段读得动。
   2026-11-05 帮助瘦身那一轮把这把尺改量"脸上"那一截，并把上限从 900 收到 460：
   · 为什么换口径——句子折进「📜 来由与细节」之后，玩家打开条目看见的仍是开头那一句，砖已经不在屏幕上了；
     再按原文总长量，就是把"折叠"这个动作本身判成违规（那一轮里「🌳 摇树」条只多了 14 个字的 summary 就被判红）。
   · 为什么是 460——那一轮现读脸上最长一段是 🧭 图例 里那串灯/鞋徽标列举，452 字。
   2026-11-05 同日「再瘦一道」那一轮把脸上最长那五段（368~452 字）在句末补 `<br>` 拆成短句——一个字没删、没折、条目数不变：
   · 为什么收到 280——拆完现读脸上最长一段 258 字（🚧 等级门槛），上限只比它高一档；谁把一句长话直接摊在脸上就红。
     留在 460 等于刚把砖拆完又给下一块砖留口子。
   · 一处已知口径偏差（本轮没修，别当已修）：🧭 图例 整块其实折在「每张脸是什么（点开查）」那个 `<details>` 里，可下面那道
     剥折只认 `class="help-lore"`，且要求同一个 `<br>` 段里开收两头——跨段的整块折剥不掉，于是图例那几段仍按脸上计入。
     本轮把其中 452 字那一串切成 134 / 202 / 114，摊开读也短了；真要把这口径修准是另一件事。
   · 刀验：把「🎁 奇遇与 📜 敕令残卷」那一条新补的两处 `<br>` 撤掉（脸上摊回一整段）→ 这条当场红，还原后绿。 */
test("大地图态的排版护栏：每条都归在一组里、单段脸上正文不超 280 字、间距规则真写在样式表里", () => {
    const MAP = HELP.slice(HELP.indexOf('id="help-map"'), HELP.indexOf('id="help-battle"'));
    const heads = [...MAP.matchAll(/<h6 class="help-h">([^<]+)<\/h6>/g)].map((m) => m[1]);
    assert.ok(heads.length >= 6, `大地图态又回到一层平铺了：组标题只剩 ${heads.length} 个`);
    assert.ok(MAP.indexOf('<h6 class="help-h">') < MAP.indexOf("<li>"), "第一条 li 头顶没有组标题");
    MAP.split('<h6 class="help-h">').slice(1).forEach((grp, i) => {
        assert.ok((grp.match(/<li>/g) || []).length > 0, `第 ${i + 1} 组「${grp.slice(0, 10)}」有标题没条目`);
    });
    MAP.split("<li>").slice(1).forEach((raw, i) => {
        raw.split("</li>")[0].split("<br>").forEach((seg, j) => {
            /* 折起来的正文不在脸上：那一块只留 summary 那行字（玩家看得见、且要点开才多） */
            const face = seg.replace(/<details class="help-lore"><summary>([\s\S]*?)<\/summary>[\s\S]*?<\/details>/g, "$1");
            const chars = face.replace(/<[^>]+>/g, "").replace(/&\w+;/g, "x").trim().length;
            assert.ok(chars <= 280, `第 ${i + 1} 条第 ${j + 1} 段脸上 ${chars} 字不换行——一整块砖就是这么写出来的`);
        });
    });
    assert.ok(/#modal-help \.accordion-body li\s*\{[^}]*max-width: 76ch/.test(CSS), "条目行宽没封顶");
    assert.ok(/#modal-help \.accordion-body li\s*\{[^}]*border-bottom: 1px dashed/.test(CSS),
        "条目之间没分隔——只剩组标题当路标，读者还是得从头扫到尾");
    assert.ok(/#modal-help \.accordion-body\s*\{[^}]*line-height: 1\.75/.test(CSS), "弹窗正文行高没抬");
});

test("独立的等级表弹窗与导航栏入口都已并入规则弹窗", () => {
    assert.ok(!HTML.includes('id="modal-levels"'), "modal-levels 还留在页面上");
    assert.ok(!HTML.includes("btn-levelup-preview"), "导航栏的「📈 等级」按钮还在");
    const growAt = HELP.indexOf('id="help-grow"');
    const tableAt = HELP.indexOf('id="levels-table"');
    assert.ok(growAt > -1 && tableAt > growAt, "等级表占位不在成长小节里");
    assert.ok(/20 级封顶/.test(HELP) && /见下表/.test(HELP), "成长小节没提等级表");
    /* 尾段卡挂等级会赶不上最后四章（约第八九章就满级），所以帮助必须说清两条来路与满级后的星辉 */
    assert.ok(/章节进度/.test(HELP), "没说新卡也按章节发放");
    assert.ok(/🌟 星辉/.test(HELP), "没说满级后经验去哪了");
});

test("刷经验遭遇与地图遭遇的差别写清楚了", () => {
    assert.ok(/🎲 遭遇刷经验/.test(HELP), "没解释刷经验遭遇");
    assert.ok(/不是自动战斗/.test(HELP), "没说清它不是自动战斗");
    assert.ok(/不消耗任何地图点位/.test(HELP), "刷经验遭遇的代价没写");
    assert.ok(/不清格、不掉补给、不计入本章击杀/.test(HELP), "刷经验遭遇不清哪些东西没写全");
    assert.ok(/清领袖、解锁王座、结清过所欠账<\/strong>的唯一途径/.test(HELP), "没说清地图遭遇负责什么");
    assert.ok(/路引/.test(HELP), "没说清开下一界靠村民的路引，而不是击败王");
    assert.ok(/地图展开／收起/.test(HELP) && /▶️ 开始战斗/.test(HELP), "地图收起态没解释");
    /* 2026-11-05 降级：那颗开关以前叫「纯战斗模式」，可两头按的是同一个抽对手的按钮、打的是同一份名册——
       玩法那一半是空的，帮助那句话替一个空态背书。现在它只许作为历史名字出现一次，且必须紧跟「不是一种玩法」。
       刀验：把那句「不是一种玩法」删掉，或再往帮助里塞一处「纯战斗」的玩法身份 → 这两条红。 */
    assert.strictEqual((HELP.match(/纯战斗/g) || []).length, 1,
        "「纯战斗」在帮助里不止一处：那颗开关只管地图画不画，不该再有玩法身份");
    assert.ok(/不是一种玩法/.test(HELP), "没说清地图收起只是不画，不是一种玩法");
    /* 📨 请战帖是那颗开关让出来的玩法位：帮助与图例都得认它，且上限数与表对撞（文案带数＝尺子） */
    const calloutEntry = /<li><strong>📨 请战帖[\s\S]*?<\/li>/.exec(HELP);
    assert.ok(calloutEntry, "帮助里没有 📨 请战帖那一条：顶栏冒出一颗新钮，玩家捡到手也不知道它干什么");
    assert.ok(/不清点位、不掉补给、不计本章击杀、推不了图/.test(calloutEntry[0]), "点名叫阵不清哪些东西没写全");
    assert.ok(/领袖与王不在帖上/.test(calloutEntry[0]), "没说清领袖与王请不下来：那两位是推章的路");
    const capInHelp = /最多攒 (\d+) 封/.exec(calloutEntry[0]);
    assert.ok(capInHelp && capInHelp[1] === String(MAPDATA.LETTER_CAP),
        `帮助那句「最多攒 N 封」与表里的 LETTER_CAP=${MAPDATA.LETTER_CAP} 分家`);
});

test("补给刷新与掉落强弱都按代码里的数值写", () => {
    assert.ok(/4 个宝箱 \+ 1 处篝火/.test(HELP), "地形补给数量没写");
    assert.ok(/配点模板/.test(HELP), "没说明补给与灯数按本章模板浮动（稀疏章没有篝火）");
    assert.ok(/一次性/.test(HELP) && /读档、换章、离开再回来都不会刷新/.test(HELP), "宝箱篝火何时刷新没写");
    assert.ok(/杂兵 45%、妖 55%、队长 70%、王子\/公主\/王 100%/.test(HELP), "掉落概率没按档位写");
    assert.ok(/8%/.test(HELP) && /20 杀/.test(HELP) && /绝对上限/.test(HELP), "越打越肥的系数与封顶没写");
    assert.ok(/「怪越强掉得越好」只对概率成立/.test(HELP), "没回答「怪越强掉得越好吗」");
    assert.ok(/同屏最多留 4 份/.test(HELP), "场上掉落上限没写");
});

test("🏮 帮助里的盏数、箱数与夜枭名册都从配点表现算：改了表不改文案就红", () => {
    /* 这一条量的是「玩家读到的数字」与「地上真撒的数字」是否同一条账。
       2026-10-04 配点跟图幅放大那一轮，📖 本界地志已有同款护栏（story 用例现读 budgetFor 对撞正文），
       而帮助条是第二处把件数写死的玩家可见文案——上一轮就是它两处（🏮 灯、🐾 界兽）漏在 grep 之外，
       表改完了文案还在报终章 5 盏。所以这里一个死值都不写：全部拿模板现拼，拼出来必须逐字在文案里。 */
    const M = globalThis.GameMapData;
    const C = globalThis.GameConst;
    const bf = (z) => M.budgetFor(z);
    const std = M.BUDGETS.standard, spa = M.BUDGETS.sparse;
    const ox = bf("ox"), sheep = bf("sheep"), monkey = bf("monkey"), pig = bf("pig");
    const dragon = bf("dragon"), snake = bf("snake"), chicken = bf("chicken");

    /* 前置断言：文案点名的那几界必须还站在它被点名那一格上，否则下面的逐字对撞是在测别的东西 */
    assert.strictEqual(M.CHAPTER_BUDGET.ox, "sparse", "文案说「丑牛是稀疏章」，表已经不改了");
    assert.strictEqual(M.CHAPTER_SIZE.ox, "WIDE", "文案说稀疏章「摊在宽图上」，丑牛已不在宽档");
    assert.strictEqual(M.CHAPTER_SIZE.sheep, "GATE", "文案说「未羊那样长的山径」，未羊已不是那一档");
    assert.strictEqual(M.CHAPTER_SIZE.monkey, "GATE", "文案把申猴报进「多照 2 格」那一档，它已经不在 GATE 了");
    assert.strictEqual(M.CHAPTER_SIZE.chicken, "WIDE", "文案把酉鸡报进「多照 3 格」那一档，它已经不在 WIDE 了");
    assert.strictEqual(M.CHAPTER_SIZE.pig, "WIDE", "文案把亥猪报进「多照 3 格」那一档，它已经不在 WIDE 了");
    assert.strictEqual(spa.shrine, 0, "文案说稀疏章「没有篝火」，表里那一档已经配了");
    assert.strictEqual(std.shrine, monkey.shrine, "常规章与申猴的篝火不再是同一数，文案那句「5 + 1」得重写");
    assert.strictEqual(ox.lamp, pig.lamp, "稀疏宽档现在不止一种盏数，文案那句「摊在宽图上是 N 盏」以偏概全");
    const swarm = C.CHAPTER_ORDER.filter((z) => M.CHAPTER_BUDGET[z] === "swarm").map(bf);
    const lo = Math.min(...swarm.map((b) => b.chest)), hi = Math.max(...swarm.map((b) => b.chest));
    assert.ok(lo < hi, "群妖章的箱数不再有两档，文案那句「N~M」得改成单值");
    assert.strictEqual(new Set(swarm.map((b) => b.shrine)).size, 1, "群妖章篝火分档了，那句区间得重写");

    /* ① 🏮 照妖灯：档位基准 × 图幅 = 现读盏数，一个数都不许只对表不对地 */
    assert.ok(HELP.includes(`常规档 ${std.lamp} 盏给`), `常规档那一盏数没跟着表走（表里是 ${std.lamp}）`);
    assert.ok(HELP.includes(`资源稀疏章基准 ${spa.lamp} 盏，摊在宽图上是 ${ox.lamp} 盏、摊在未羊那样长的山径上是 ${sheep.lamp} 盏`),
        `稀疏章那三个盏数（基准 ${spa.lamp}／宽 ${ox.lamp}／长 ${sheep.lamp}）与文案不同`);
    assert.ok(HELP.includes(`都到 ${M.LAMP_CAP} 盏封顶`), `封顶那句没跟着 LAMP_CAP（现值 ${M.LAMP_CAP}）`);
    assert.ok(HELP.includes(`终章是全场最大的一界，${dragon.lamp} 盏全点上、再加上本档那一截加成，才刚追平常规界那一档看得开的地面`),
        `终章那句盏数不对（现读 ${dragon.lamp} 盏）`);
    assert.ok(HELP.includes(`稀疏章原本只有 ${spa.lamp} 盏`), "「原本只有」那句的基准数不对");
    /* 旧口径的残留：放大之前终章按 throne 档只给 5 盏，那句话现在是个假账 */
    assert.ok(!/终章只有 5 盏|只肯给 5 盏/.test(HELP), "帮助还在报终章只给 5 盏（放大前那一版）");

    /* ①′ 🏮 半径加成：文案报的三个格数由 LAMP_RADIUS 现拼，改表不改文案就红。
       2026-10-05 图幅再放大那一手之后宽界与障带界分家了（宽界涨到 1998 格却仍只给 7 盏，每盏摊 285 地，
       反超未羊那档的 276），所以那句把两档并起来的「各多照 N 格」拆成了三档三个数各写一遍。
       原来那条「两档必须相等」的前置护栏因此换成**排序理由**：加成按摊地给，摊地的关系一倒，
       文案里那句括号就成了假话——它比"两档相等"量得更准，因为它钉的是那句解释成立不成立。 */
    const darkPerLamp = (z) => (M.sizeOf(z).w * M.sizeOf(z).h) / M.budgetFor(z).lamp;
    assert.ok(darkPerLamp("ox") > darkPerLamp("sheep"),
        `宽界每盏摊 ${Math.round(darkPerLamp("ox"))} 格已不再比未羊（${Math.round(darkPerLamp("sheep"))} 格）更暗，`
        + `那句「宽界多照 ${M.LAMP_RADIUS.WIDE} 格、障带界多照 ${M.LAMP_RADIUS.GATE} 格」的排序理由没了：加成该按摊地重排，或把括号那句理由删掉`);
    assert.strictEqual(M.LAMP_RADIUS.WIDE > M.LAMP_RADIUS.GATE, darkPerLamp("ox") > darkPerLamp("sheep"),
        `加成与摊地不同向（宽 ${M.LAMP_RADIUS.WIDE}／障 ${M.LAMP_RADIUS.GATE}，摊地 ${Math.round(darkPerLamp("ox"))}／${Math.round(darkPerLamp("sheep"))}）：这张表读的不是它声称读的那把尺`);
    assert.ok(HELP.includes(`视野半径＝这一界持有的盏数＋这一档的加成`), "没说清半径现在等于盏数加本档加成");
    /* 2026-11-03 起这句把档位名换成了章名（玩家读不懂 GATE/WIDE），数字仍是 LAMP_RADIUS 现值；
       上面那三条 CHAPTER_SIZE 前置断言钉的就是"章名报得对不对"，档位一改这里就红 */
    assert.ok(HELP.includes(`教学界与常规界没有加成；带障带的五章里，未羊·申猴多照 ${M.LAMP_RADIUS.GATE} 格、丑牛·酉鸡·亥猪多照 ${M.LAMP_RADIUS.WIDE} 格；终章多照 ${M.LAMP_RADIUS.COLOSS} 格`),
        `加成的三个数不对（现表：未羊·申猴 ${M.LAMP_RADIUS.GATE}／丑牛·酉鸡·亥猪 ${M.LAMP_RADIUS.WIDE}／终章 ${M.LAMP_RADIUS.COLOSS}）`);
    /* 抬加成之前那句「10 盏摊开仍比哪一界都稀」是真账，现在是假账：终章满灯的地面占比已追平常规界那一档。
       留着它等于告诉玩家不必捡灯，所以这条反护栏钉的是"旧结论不许复活" */
    assert.ok(!/摊开仍比哪一界都稀|全场最看不清的一处/.test(HELP),
        "帮助还在报终章满灯仍比哪一界都看不清（半径加成落地之前的口径）");

    /* ② 🎁 宝箱与篝火：模板基准与两界现读都逐字对撞 */
    assert.ok(HELP.includes(`常规章 <strong>${std.chest} 个宝箱 + ${std.shrine} 处篝火</strong>（申猴那样宽的界是 ${monkey.chest} + ${monkey.shrine}）`),
        `常规/申猴那一格补给数不对（${std.chest}+${std.shrine} 与 ${monkey.chest}+${monkey.shrine}）`);
    /* 稀疏三章（丑牛／亥猪／未羊）文案现报「档位基准 N 箱，摊到各自图幅上都落到 M 箱」——
       N 是模板账、M 是落地账，两个都得现读；而且三章必须真落在同一个 M 上，「同档」二字才不是假话。 */
    assert.ok(HELP.includes(`资源稀疏章没有篝火`), "稀疏章「没有篝火」那句没了");
    assert.ok(HELP.includes(`基准 ${spa.chest} 箱，按各自图幅调整后都是 <strong>${ox.chest} 箱</strong>`),
        `稀疏章基准/落地两个箱数不对（档位基准 ${spa.chest}、丑牛现读落地 ${ox.chest}）`);
    const spaChapters = C.CHAPTER_ORDER.filter((z) => M.CHAPTER_BUDGET[z] === "sparse");
    assert.strictEqual(spaChapters.length, 3,
        `sparse 档不再是三章（现 ${spaChapters.join("／")}），文案那句「三章同档」得重写`);
    assert.strictEqual(new Set(spaChapters.map((z) => M.budgetFor(z).chest)).size, 1,
        `稀疏三章的落地箱数不再一致（${spaChapters.map((z) => M.budgetFor(z).chest).join("／")}），文案那句「都落到 ${ox.chest} 箱」成了假话`);
    spaChapters.forEach((z) => assert.ok(HELP.includes(C.CHAPTER_META[z].name),
        `稀疏章名册漏了 ${C.CHAPTER_META[z].name}（表里 sparse 正是 ${spaChapters.map((z2) => C.CHAPTER_META[z2].name).join("、")}）`));
    assert.ok(HELP.includes(`群妖章 ${lo}~${hi} + ${snake.shrine}`), `群妖章区间不对（${lo}~${hi}）`);
    assert.ok(HELP.includes(`<strong>终章 ${dragon.chest} + ${dragon.shrine}</strong>`),
        `终章补给数不对（${dragon.chest} 箱 + ${dragon.shrine} 篝火）`);
    assert.ok(HELP.includes(`终章那界按 ${M.SIZE_SCALE.COLOSS} 倍放`), `终章那句放大系数没跟 SIZE_SCALE（${M.SIZE_SCALE.COLOSS}）`);

    /* ③ 🐾 夜枭名册：判据已从「章表」换成「每盏灯摊到的地面」，名册于是只能现算——
       章名用 CHAPTER_META 的生肖名拼，任何一界摊地越线都必须在文案上留痕。
       两个退化方向都拦得住：一界都不暗 ⇒ 上面那条 length 前置红；十二界全算暗 ⇒ 拼出的名册比文案长，逐字对撞红。 */
    const owlRoster = C.CHAPTER_ORDER.filter((z) => (M.beastOf(z) || []).some((b) => b.key === "owl"))
        .map((z) => C.CHAPTER_META[z].name).join(" · ");
    assert.ok(owlRoster.length > 0, "现读已经没有任何一界有枭，名册那句得整个重写");
    assert.ok(HELP.includes(`目前在${owlRoster}——都是 🏮 稀疏章或终章`),
        `夜枭名册与现算不同（现算：${owlRoster}）`);
    assert.ok(HELP.includes(`巳蛇·寅虎同样撒满 ${snake.lamp} 盏`),
        `「摊得开的界」那句的盏数不对（巳蛇现读 ${snake.lamp} 盏）`);
    /* 判据本身：最暗的有枭一界必须明显暗过最亮的无枭一界——两侧挤到同一条线上时，
       名册就成了掷骰子，文案那句「落在某某某」也不再是事实。线值本身由 map 用例那两把
       相反的 CHAPTER_SIZE 刀验钉住，这里只钉「名册与摊地排序自相一致」，不复制第二个常数。 */
    const per = (z) => (M.sizeOf(z).w * M.sizeOf(z).h) / bf(z).lamp;
    const owls = C.CHAPTER_ORDER.filter((z) => (M.beastOf(z) || []).some((b) => b.key === "owl"));
    const rest = C.CHAPTER_ORDER.filter((z) => !(M.beastOf(z) || []).some((b) => b.key === "owl"));
    const dimmestOwl = owls.reduce((a, b) => (per(a) < per(b) ? a : b));
    const brightestRest = rest.reduce((a, b) => (per(a) > per(b) ? a : b));
    assert.ok(per(dimmestOwl) > per(brightestRest),
        `${C.CHAPTER_META[dimmestOwl].name} 每盏摊 ${Math.round(per(dimmestOwl))} 格，已经不暗过 ${C.CHAPTER_META[brightestRest].name}（${Math.round(per(brightestRest))} 格）：名册与摊地两条账要重定`);
});

test("🏮 半径只有一个读点：visionMask 走 mapdata 的 reader，不再拿裸盏数与写死的 10 当半径", () => {
    const fn = MAP_SRC.slice(MAP_SRC.indexOf("function visionMask"), MAP_SRC.indexOf("function initFog"));
    assert.ok(fn.length > 100, "没截到 visionMask 的函数体");
    assert.ok(/M\.visionRadius\(S\.zid, st\.inv\.lamp\)/.test(fn),
        "半径没走 mapdata 那个唯一的读点：加成表就成了摆设");
    assert.ok(/M\.lampRadiusCap\(S\.zid\)/.test(fn),
        "封顶没读本档天花板：大图那一界的圈会被自己夹掉");
    /* 旧口径的两种复活形式：把裸盏数当半径，或把封顶写回那个为 DEFAULT 幅面定的 10 */
    assert.ok(!/forceR == null \? st\.inv\.lamp\b/.test(fn), "无 forceR 那一支又读回裸盏数了");
    assert.ok(!/Math\.min\(L, 10\)/.test(fn), "封顶写回了 10：那是按常规界幅面定的旧天花板");
    /* 风物「开眼」的半径是绝对格数，必须跟加成后的灯圈比，不能跟裸盏数比 */
    assert.ok(/Math\.max\(M\.visionRadius\(S\.zid, st\.inv\.lamp\), forceR\)/.test(fn),
        "开眼那一支没跟加成后的灯圈取大：宽界会把它照开的地方又收回去");
});

test("🏮 十灯夜行的文案与实现对撞：帮助里的 2% 与 8 格从两处源码常量现拼，暗账只许一个算处", () => {
    /* 「文案已对、代码漏了一道闸」只有互量才露——这条与 🏮 盏数护栏同族：一个死值都不抄。
       线值分家两处（加成在 battle.js、半径在 gamemap.js），所以两头都从源码正则现读。 */
    const BD = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const pct = (BD.match(/const LAMP_DARK_PERCENT = ([\d.]+);/) || [])[1];
    const rad = (MAP_SRC.match(/const LAMP_LIT_REVEAL_R = (\d+);/) || [])[1];
    assert.ok(pct, "battle.js 的 LAMP_DARK_PERCENT 写法变了：这条护栏要先对上真源");
    assert.ok(rad, "gamemap.js 的 LAMP_LIT_REVEAL_R 写法变了：同上");
    assert.ok(HELP.includes(`各浮 ${Math.round(Number(pct) * 100)}%`),
        `帮助那句的百分比没跟着 LAMP_DARK_PERCENT（现值 ${pct}）`);
    assert.ok(HELP.includes(`就地照亮脚下 ${rad} 格`),
        `帮助那句的格数没跟着 LAMP_LIT_REVEAL_R（现值 ${rad}）`);
    /* 文案不许反超实现：照开的那圈雾写的是「同受战败归零」——实现必须真走记忆层那把 revealAroundPlayer，
       而不是偷偷写进永久层（fog.fill / rev），否则承诺与账目正好翻面 */
    assert.ok(/revealAroundPlayer\(LAMP_LIT_REVEAL_R\)/.test(MAP_SRC),
        "终界拾灯没走开眼那一路（记忆层、战败归零）：帮助那句「同受战败归零」成了假账");
    assert.ok(/那圈光也会在战败时消失/.test(HELP), "帮助删了「拾灯照出的光随战败消失」这句？与实现口径核对后再动这条");

    /* 三张嘴一个算处：播报(拾灯)、入场券(ctx)、目标行(HUD) 都只问 lampDimming()，别处再数一遍 lamp 前缀就是第四张嘴 */
    const calc = (MAP_SRC.match(/lampDimming\(\)/g) || []).length;
    assert.strictEqual(calc, 4, `lampDimming() 应当是一处定义三处读（现数 ${calc}）：多出来的算处迟早会与地上的灯漂移`);
    const tickets = (MAP_SRC.match(/\blampDark\b/g) || []).length;
    assert.strictEqual(tickets, 1, `地图层的 lampDark 只许出现在入场券那一行（现数 ${tickets}）：灯账的出口必须是那一个`);
    assert.ok(/lampDark: \(e\.tier === "king" && S\.zid === "dragon" && !e\.exiledKing\)/.test(MAP_SRC),
        "入场券的认脸三条件（王·终界·非过所）变了：这条护栏与用例要一起改");
    assert.ok(/if \(boss && S\.zid === "dragon"\)/.test(MAP_SRC), "目标行的暗段不再只在终界读：别界会凭空挂出暗链");
    /* 战斗层是纯收件人：认龙王、认严票，绝不在这一侧数灯 */
    assert.ok(/def\.id === "dragon_king"[\s\S]{0,40}typeof ctx\.lampDark === "number"/.test(BD),
        "beginMapBattle 的收件认脸变了：与地图层那条对不上时暗层缩放会静默失联");
    assert.strictEqual((BD.match(/const LAMP_DARK_PERCENT/g) || []).length, 1,
        "线值定义不该有第二处：改档只改 battle.js 那一个 const");
    /* 战斗层是纯收件人：整段 beginMapBattle 不碰地图实体（数灯是地图层的活，这里只读票上的数） */
    const bmb = BD.slice(BD.indexOf("function beginMapBattle"), BD.indexOf("const CHAPTER_SCALE_STEP"));
    assert.ok(bmb.length > 100 && !/S\.ents|GameMap\.lampDimming\(\)\./.test(bmb),
        "beginMapBattle 里出现了数灯的动作：账的出口在地图层，这里只读票");
});

test("📣 援兵这条链三个出口各钉一处：倍数只住 battle.js、豁免只住 canCrush、旗标只住点位记录", () => {
    /* 与 🏮 那条同族：帮助那句话里的每个限定词都要落成断言与实现对撞。
       线值分家三处（倍数在 battle、豁免与旗标在 gamemap、持久化在 save），所以每一头都从源码正则现读。 */
    const BD = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const SV = fs.readFileSync(path.join(__dirname, "../js/save.js"), "utf8");
    const mul = +(BD.match(/const BACK_MUL = ([\d.]+);/) || [])[1];
    assert.ok(mul > 1, "battle.js 的 BACK_MUL 写法变了或没了：这条护栏要先对上真源");
    assert.strictEqual((BD.match(/const BACK_MUL/g) || []).length, 1, "倍数不该有第二处定义：改档只改 battle.js 那一个 const");
    assert.ok(HELP.includes(`各上浮 ${Math.round((mul - 1) * 100)}%`),
        `帮助那句的百分比没跟着 BACK_MUL（现值 ${mul}）：文案与实现对不上口径`);
    assert.ok(/不吃 ⚡，必须真打/.test(HELP), "帮助删了「喊来的不吃 ⚡」这句？与 canCrush 那条豁免核对后再动");

    /* 豁免的出口只有 canCrush 一处：别在战斗层再判一次 back，两侧各判一半迟早漂移 */
    assert.ok(/if \(e\.back\) return false;/.test(MAP_SRC), "canCrush 不再豁免援兵：那一嗓子等于白喊");
    assert.strictEqual((MAP_SRC.match(/\bif \(e\.back\)/g) || []).length, 1, "地图层的 back 豁免不该有第二处");
    /* 接缝：入场券递票、战斗层收件，两头各一行，别在中间复制 */
    assert.ok(/back: !!e\.back,/.test(MAP_SRC), "triggerBattle 没把旗标递进 ctx：面板抬不起来，两侧各自绿、接缝没人量");
    assert.ok(/if \(ctx && ctx\.back\) applyBackBuff\(inst\);/.test(BD), "beginMapBattle 不接这张票了：战斗层认不出援兵");
    /* 旗标只有一个来源：点位记录。实体上的那份由 makeRoam 从记录长出来，别处再写一份就是第二把尺 */
    assert.strictEqual((MAP_SRC.match(/back: 1/g) || []).length, 1, "back 该只在 callBackup 落一次（现数不同）");
    assert.ok(/const back = !!r\.back;/.test(MAP_SRC), "makeRoam 不再从记录读旗标：重进本界后援兵会降回普通同族");
    assert.ok(/if \(r\.back\) rec\.back = 1;/.test(SV), "读档不再保留这枚旗标：退出再进来就是绕开这一手的后门");
});

test("野怪补员与复仇标记的口径和实现一致", () => {
    assert.ok(/少于 3 只/.test(HELP) && /补刷同档野怪/.test(HELP), "补员触发条件没写");
    assert.ok(/补刷的只给经验，不掉补给/.test(HELP), "补员不掉补给没写清");
    assert.ok(/死了不复活/.test(HELP), "一次性首领没交代");
    assert.ok(/50% 概率埋下复仇种子/.test(HELP), "复仇种子概率没写");
    assert.ok(/撞上被标记的那只/.test(HELP), "复仇标记只由被标记那只消费没写");
    /* 💢📨 游荡复仇体反过来递一张帖（2026-11-07）：帮助与图例两头都得认这一层，
       否则玩家以为它只会撞上来；递帖的只有游荡那一型，同种点位照旧撞上即战也写在同一句里。 */
    assert.ok(/它脸上多一枚 📨/.test(HELP) && /走近了先递帖问一句接不接/.test(HELP),
        "复仇体递帖那一层没写进帮助：玩家不知道自己可以不接");
    assert.ok(/这一档照旧是撞上就打，不问/.test(HELP),
        "帮助没说清挂复仇旗的普通点位照旧不问：新增那一句被读成了「所有 💢 都先弹窗」");
    const revLegend = /<li><strong>🧭 图例：<\/strong>[\s\S]*?<\/li>/.exec(HELP);
    assert.ok(revLegend && /💢 守在原地等你的复仇者（[^）]*📨[^）]*接不接/.test(revLegend[0]),
        "图例那句没跟着认宿主脸上那枚 📨：图上多出来的一串角标没人解释");
});

test("等级风险确认：弹窗三处接线齐备，帮助讲清「门不焊死、等级只看太弱」", () => {
    /* ① 静态弹窗：必须由玩家点头或摇头才能收场，所以 backdrop 与 keyboard 都要锁死 */
    const at = HTML.indexOf('id="modal-challenge"');
    assert.ok(at > 0, "等级风险确认弹窗不见了");
    const box = HTML.slice(at - 120, at + 700);
    assert.ok(/data-bs-backdrop="static"/.test(box) && /data-bs-keyboard="false"/.test(box),
        "弹窗能点外面或按 Esc 溜走，就等于替玩家答了「不打」");
    assert.ok(/id="challenge-yes"/.test(box) && /id="challenge-no"/.test(box), "应战/退开两个按钮少了一个");
    /* ② UI：填正文、导出给战斗层取用、两个按钮都把答复交回 respondLevelChallenge */
    assert.ok(/function askLevelChallenge\(info\)/.test(UI_SRC), "askLevelChallenge 没定义");
    assert.ok(/offerCardReward, askLevelChallenge,/.test(UI_SRC), "askLevelChallenge 没导出，战斗层取不到");
    assert.strictEqual((UI_SRC.match(/root\.respondLevelChallenge\((true|false)\)/g) || []).length, 2,
        "应战与退开两处按钮少了一处接线");
    assert.ok(/还差 <strong>\$\{info\.gap\}<\/strong> 级/.test(UI_SRC), "弹窗没报出差几级——只说「差距过大」等于没解释");
    /* ③ 地图：确认后必须能重新登记点位，否则打赢了那位王还站在原地 */
    assert.ok(/function rearmEncounter\(entityId\)/.test(MAP_SRC), "rearmEncounter 没定义");
    assert.ok(/noteCardLoss, rearmEncounter,/.test(MAP_SRC), "rearmEncounter 没导出，战斗层拿不到");
    /* ④ 帮助：这次改口的四条口径都得对玩家说清 */
    assert.ok(/🚧 等级门槛/.test(HELP), "帮助里没有「等级门槛」这一条");
    assert.ok(/完全不吃等级窗/.test(HELP) && /拦路就会挡住主线/.test(HELP), "没说清领袖与王可以越级硬打");
    assert.ok(!/回老地图刷前期小怪这条路是堵住的/.test(HELP),
        "帮助还在承诺「回老图会被封」——上界已经拆了，这条是假的");
    assert.ok(/会当场以提示条说出口/.test(HELP), "没说清拒绝会明说，而不是踩上去没反应");
    assert.ok(/出现等级区间/.test(HELP) && /图鉴里那行「出现等级」/.test(HELP), "没告诉玩家去哪里查这只怪要几级");
});

/* ---------- ✂️ 砍树砸石 / 🚣 破筏：接线与文案的互量护栏 ----------
   这一族的三个风险都靠这里拦：① 弹窗关不掉（不作答本该是合法答案）；
   ② 工具账出现第二个读点（猴锯＝闸口钥匙、羊凿与云梯分账、猪锯挂在 once:false 上不烧账——
      三本账一旦混扣，修筏人的链就永远差一根木头）；③ 帮助里的数与表各说各话。
   破筏链在本机只有两笔账（inv.saw 与 boatQuest）：对面机器的 boatRepaired 折进了 boatQuest===2，
   因为本机没有「区域轮次」那一维——白名单少登记一笔，刷新一次筏又烂一回。 */
test("✂️ 砍树砸石：弹窗关得掉、账只有一个读点、帮助里的数与表互量", () => {
    const MD = globalThis.GameMapData;
    /* ① markup：与 ✊／等级确认那两副刻意相反——不作答是合法答案，这一只必须关得掉 */
    const at = HTML.indexOf('id="modal-carve"');
    assert.ok(at > 0, "✂️ 弹窗不见了：走近挂着工具的障碍格没人问「要不要用」");
    const box = HTML.slice(at - 160, at + 1200);
    assert.ok(!/data-bs-backdrop="static"/.test(box) && !/data-bs-keyboard="false"/.test(box),
        "弹窗被焊成静态：关掉＝先不用是合法答案，不许把玩家钉在问句前");
    assert.ok(/btn-close/.test(box) && /id="carve-no"/.test(box) && /id="carve-yes"/.test(box),
        "×／摇头／点头三处出口少一处");
    assert.ok(/id="carve-body"/.test(box) && /id="carve-cost"/.test(box), "弹窗缺正文或缺少工具消耗说明那一行");
    /* ② ui.js：真把弹窗挂起来才回 true；答复全部交回 respondCarve */
    assert.ok(/function askCarve\(info\)/.test(UI_SRC), "askCarve 没定义");
    assert.ok(/askGamble, askCarve,/.test(UI_SRC), "askCarve 没导出，地图层弹不出这一问");
    assert.ok(/if \(!el\) return false;/.test(UI_SRC), "弹窗挂不上时不说不——调用方就收不回 pending，账挂半空");
    assert.ok(/showModal\("modal-carve"\);\s*return true;/.test(UI_SRC), "没等弹窗真挂起就报「弹开了」");
    assert.strictEqual((UI_SRC.match(/respondCarve\(true\)/g) || []).length, 1, "点头的接线不该只有 ✂️ 锯 那一颗");
    assert.strictEqual((UI_SRC.match(/respondCarve\(false\)/g) || []).length, 2, "摇头按钮与关闭事件两处出口少一处：pending 挂在半空吞掉后续一切接触");
    /* ③ gamemap：pending 单点挂、单点问；工具账只从 p.tool 一个读点扣 */
    assert.strictEqual((MAP_SRC.match(/S\.pendingCarve = e;/g) || []).length, 1, "第二处往 pending 上挂实体：两问能叠一屏");
    assert.ok(/if \(S\.pendingCarve\) return;/.test(MAP_SRC), "弹窗挂着还允许再问：一屏两问");
    assert.strictEqual((MAP_SRC.match(/st\.inv\[p\.tool\] = 0;/g) || []).length, 1, "扣工具出现了第二个读点：猴锯羊凿迟早混账");
    assert.ok(/const ask = root\.GameUI && root\.GameUI\.askCarve;/.test(MAP_SRC), "askCarve 没接线：走近障碍格永远没反应");
    assert.ok(/else if \(e\.kind === "carve"\) tryCarve\(e, ts\);/.test(MAP_SRC), "接触分发漏了砍砸点");
    assert.ok(/if \(e\.kind === "carve"\) e\.carveHush = false;/.test(MAP_SRC), "走出圈不解除沉默：帮助那句「走开一步再回来它才问下一轮」是假话");
    assert.ok(/if \(e\.kind === "carve" && e\.carveHush\) continue;/.test(MAP_SRC), "贴着脸重播这一问");
    assert.ok(/if \(locked && e\.kind !== "npc"\) continue;/.test(MAP_SRC), "接触锁定期不再拦砍砸点：拒一次就刷屏一次");
    /* 落格那把尺：运行时实体揣的是像素，索引吃的是格坐标——这条一断，「树倒了但路没开」 */
    assert.ok(/S\.map\.grid\[tileIndex\(e\.x, e\.y\)\] = M\.T\.PATH;/.test(MAP_SRC),
        "砍砸落格改用裸坐标进 M.idx：像素进网格索引会写到数组外，格子上那棵树照旧挡路");
    /* ④ 生成侧与存档：障带格免死那一条还在，两件工具的封顶都跟着 sanitize 走 */
    const MDS = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    assert.ok(/const banned = new Set\(river \? river\.water : \[\]\);/.test(MDS), "带格不再免死：锯穿障带等于把闸口作废");
    const SAVE = fs.readFileSync(path.join(__dirname, "../js/save.js"), "utf8");
    assert.ok(/chisel: Math\.min\(1, int\(e\.inv\.chisel, 0\)\)/.test(SAVE), "锤凿没进读档封顶：写进盘的第七套也能进背包");
    assert.ok(/saw: Math\.min\(1, int\(e\.inv\.saw, 0\)\)/.test(SAVE), "短锯没进读档封顶：猪界的锯能背着无限把旅行");
    assert.ok(/boatQuest: Math\.min\(2, int\(e\.boatQuest, 0\)\)/.test(SAVE),
        "修筏那笔没进白名单：刷新一次筏又烂一回，村民把已交差的说成没接");
    assert.ok(/st\.inv\.saw = Math\.min\(1, nonNeg\(st\.inv\.saw\)\);/.test(MAP_SRC), "运行时读到的锯没跟着封顶走：盘里写七把，场上就七把");
    assert.ok(/st\.boatQuest = Math\.min\(2, nonNeg\(st\.boatQuest\)\);/.test(MAP_SRC), "修筏终态在运行时没夹紧：3 与 2 会说出两句不同的话");
    /* 🚣 破筏链的接线：运行时判据、架筏前的那道闸、村民嘴里的账——漏一处链就断在半路 */
    assert.ok(/function boatBroken\(\)/.test(MAP_SRC) && /if \(boatBroken\(\)\) \{/.test(MAP_SRC),
        "破筏判据或 tryGate 那道闸没了：烂筏子也能推下水，修筏人成了摆设");
    assert.ok(/return chapterState\(S\.zid\)\.boatQuest !== 2;/.test(MAP_SRC),
        "破筏判据改读别的账：修筏人说修好了、门却还拦着（或反过来）——本机只有 boatQuest 这一个读点");
    const NPC = fs.readFileSync(path.join(__dirname, "../js/map/npctalk.js"), "utf8");
    assert.ok(/const boat = pickBoatTalk\(zid, ms\);/.test(NPC), "修筏委托没接进村民的状态机：锯够了树也没人认账");
    assert.ok(/if \(ms\.boatQuest === 2\) return null;/.test(NPC),
        "村民嘴里另立了一本「修没修」的账：与 boatBroken 不同源，换底那一刻门还说不认");
    assert.ok(/const pref = "carve" \+ \(\(S\.map\.variant \|\| 0\) \? "#" \+ S\.map\.variant : ""\) \+ "_";/.test(NPC)
        && /id\.indexOf\(pref\) === 0/.test(NPC),
        "修筏人不读被拆格的账，或账没按片切：木头落成新物品＝改弦；裸 carve 打头去数＝上一片的旧账把这一片的新筏当场「修好」");
    /* ⑤ 帮助那条与数据表互量：数字、章名、三本账、节流口径各钉一头 */
    const liAt = HELP.indexOf("✂️ 砍树砸石（一次性道具开路）");
    assert.ok(liAt > 0, "帮助里没有「✂️ 砍树砸石」条");
    const li = HELP.slice(liAt, HELP.indexOf("</li>", liAt));
    assert.ok(new RegExp(`一片区域最多 <strong>${MD.CARVE_MAX} 处</strong>`).test(li),
        `帮助的处数上限与 CARVE_MAX=${MD.CARVE_MAX} 对不上`);
    assert.ok(new RegExp(`多 <strong>${MD.CARVE_MIN_SAVE} 步以上</strong>`).test(li),
        `帮助的步数下限与 CARVE_MIN_SAVE=${MD.CARVE_MIN_SAVE} 对不上`);
    assert.deepStrictEqual(Object.keys(MD.CARVE_CHAPTERS).sort(), ["monkey", "pig", "sheep"],
        "「只有三界有这手」与 CARVE_CHAPTERS 名册对不上");
    assert.ok(/申猴/.test(li) && /未羊/.test(li) && /亥猪/.test(li), "帮助没点名那三界各用什么工具、开什么账");
    assert.strictEqual(MD.CARVE_PROSE.tree.tool, "ferry", "锯不是开林口那一把：那句「锯了这棵树，闸口就没得开」成假话");
    assert.strictEqual(MD.CARVE_PROSE.rock.tool, "chisel", "砸石改扣别的账：那句「与 📏 云梯两本账」成假话");
    assert.strictEqual(MD.CARVE_PROSE.raftwood.tool, "saw", "猪界改扣闸口的账：那句「亥猪的 ✂️ 是第三本账」成假话");
    /* 一把锯要锯得倒两棵树：猪界的锯挂在 once:false 上不烧账，账记在木头上。
       这条一断，修筏人的账就永远差一根——链不是难住玩家，是根本走不通 */
    assert.strictEqual(MD.CARVE_PROSE.raftwood.once, false, "猪界的锯又烧起账来：一片两棵树只够锯倒一棵，破筏没人修得开");
    assert.ok(MD.CARVE_PROSE.tree.once !== false && MD.CARVE_PROSE.rock.once !== false,
        "猴锯羊凿跟着一起不烧账：「一次性道具开真口子」这一族的名字被例外吃了");
    assert.ok(/if \(p\.once !== false\) st\.inv\[p\.tool\] = 0;/.test(MAP_SRC), "扣账处没按表豁免：例外写死在引擎里，加第四本账的人对不上表");
    assert.ok(/cost: p\.cost/.test(MAP_SRC) && /info\.cost \|\|/.test(UI_SRC),
        "弹窗那行账没交给表代笔：亥猪的弹窗还在替猴羊说「用出去，它就留在这界了」");
    assert.ok(/不会消耗/.test(MD.CARVE_PROSE.raftwood.cost || ""), "猪界弹窗没写明锯子留在手里");
    assert.ok(/猴界和羊界的工具用一次就少一次/.test(li) && /第二套落地就地化作一团暖意/.test(li), "猴羊工具的消耗与溢出兜底没对玩家说清");
    assert.ok(/亥猪的 ✂️ 另有用处/.test(li) && /修筏人当场替你数/.test(li), "猪界锯开的是破筏不是闸口、根数是现算数——这两句没对玩家交代");
    assert.ok(/亥猪的锯是例外/.test(li) && /它锯的是修筏的料/.test(li), "猪界不按 8 步捷径尺这条没对玩家说清");
    assert.ok(/这把锯不会消耗/.test(li), "帮助没交代猪界的锯留在手里——一次性工具的说明在亥猪并不成立");
    assert.strictEqual(MD.CARVE_RAFT_MIN_SAVE, 2, "猪界的矮尺挪了：帮助那句「不论省几步、只按挡不挡路收」要看住这个数");
    assert.ok(/按这张图实际算出来的/.test(li), "没承诺「绕过去得 N 步」是实量数");
    assert.ok(/障带格（水／绝壁／密林本体）砸不了也锯不动/.test(li), "没承诺障带不许拆：捷径不是唯一去路这条对外的门面");
    assert.ok(/走开一步再回来它才问下一轮/.test(li), "摇头后的沉默口径没对玩家交代");
    assert.ok(/✂️ \/ ⛏️ \/ ✂️ 挂在障碍格上的工具脸/.test(HELP), "图例没登记这一族：玩家只见障碍上挂着锯，不知能问一句");
});

test("规则入口只剩顶栏一个，画布下方帮助条与 HUD 里的重复按钮都已删除", () => {
    assert.ok(!/map-tips/.test(HTML), "index.html 里还留着 .map-tips 帮助条");
    assert.ok(!/map-tips/.test(CSS), "styles.css 里还留着 .map-tips 样式");
    assert.ok(!/id="map-help"/.test(HTML), "HUD 里又出现了一个重复的规则按钮");
    assert.ok(!/map-help\b/.test(UI_SRC), "ui.js 还在给已删除的 #map-help 绑事件");
    assert.ok(/id="btn-rules"/.test(HTML), "顶栏规则入口没了——它是唯一的规则入口");
    /* ⚠️ 预算 260 而非 200：实测余量 13.5%（同上一族，改文案会「红得冤枉」） */
    assert.ok(/defaultHelpSection[\s\S]{0,260}"help-map"/.test(UI_SRC), "地图态下规则弹窗不再跳到大地图小节");
    /* 整层 HUD 是 pointer-events:none，按钮不自己接回来就永远点不到 */
    assert.ok(/\.map-help-btn\s*\{[^}]*pointer-events:\s*auto/.test(CSS), ".map-help-btn 没接回 pointer-events，点击会被 HUD 吞掉");
});

/* ---------- 地图缩放：档位是倍率，默认档必须等于改动前的既有视野 ---------- */

test("缩放是连续倍率：默认停在 1.0，范围就是作者点的那对数 0.1~5", () => {
    const min = Number((MAP_SRC.match(/const ZOOM_MIN = ([\d.]+)/) || [])[1]);
    const max = Number((MAP_SRC.match(/ZOOM_MAX = ([\d.]+)/) || [])[1]);
    const def = Number((MAP_SRC.match(/ZOOM_DEFAULT = ([\d.]+)/) || [])[1]);
    const notch = Number((MAP_SRC.match(/const ZOOM_NOTCH = ([\d.]+)/) || [])[1]);
    assert.ok([min, max, def, notch].every(Number.isFinite), "0.1/5/1/1.15 这四枚界值没一张表写齐");
    assert.strictEqual(min, 0.1, `下界漂到 ${min}——作者要的是 0.1`);
    assert.strictEqual(max, 5, `上界漂到 ${max}——作者要的是 5`);
    assert.strictEqual(def, 1, "默认档不是 1.0——默认就不是「和以前一样」");
    assert.ok(notch > 1, `每档倍率 ${notch} 必须大于 1，否则 ± 键方向会反`);
    assert.ok(!/const ZOOM_STEPS/.test(MAP_SRC), "离散档位表又长回来了：缩放必须是连续乘除，不是查表跳档");
});

test("缩放乘法挂在 fitZoom 上：窗口态 1:1，全屏态先算全图适配（大图章有格径地板）", () => {
    assert.ok(/S\.zoom = \(S\.fitZoom \|\| 1\) \* mapZoomMul\(\)/.test(MAP_SRC),
        "S.zoom 不再是 fitZoom × 倍率，默认档偏离既有视野了");
    assert.ok(!/Math\.max\(0\.2/.test(MAP_SRC),
        "旧的那层 0.2 绝对下限又回来了：它会当着玩家把 0.1× 这个名字吞掉（夹倍率是 mapZoomMul 一手的活）");
    const resize = MAP_SRC.slice(MAP_SRC.indexOf("function resize"), MAP_SRC.indexOf("function resize") + 1900);
    assert.ok(/else S\.fitZoom = 1;/.test(resize), "窗口态没把基准钉回 1:1");
    /* 地板抽成了 fitFor(宽, 高)，但两条老意图一条都没松：仍是"按可用区适配"（带 0.5 下限）、仍永不放大 */
    assert.ok(/const fitFor = \(wd, hd\) => Math\.max\(0\.5, Math\.min\(1, aw \/ \(wd \* M\.TILE\), ah \/ \(hd \* M\.TILE\)\)\)/.test(resize),
        "全屏态基准不再是「按可用区适配」了：fitFor 里那层 0.5 下限与 Math.min(1,…) 不许丢");
    assert.ok(/S\.fitZoom = Math\.max\(fitFor\(base\.w, base\.h\), fitFor\(M\.MAP_W, M\.MAP_H\)\)/.test(resize),
        "格径地板没挂在 fitZoom 上：大图章会把格子缩到比默认尺寸还小，绕路的代价就被像素抹平了");
    assert.ok(/const base = M\.DEFAULT_SIZE \|\| \{ w: M\.MAP_W, h: M\.MAP_H \};/.test(resize),
        "地板的来源不是 DEFAULT_SIZE（拿不到时须退回当前尺寸＝旧行为）");
    /* 为什么"不大于默认尺寸的章"是零回归：fitFor 随幅面单调不增，幅面 ≤ 默认时
       fitFor(当前) ≥ fitFor(默认)，Math.max 落回 fitFor(当前)＝改动前那一条整式，逐像素相同 */
    assert.ok(/applyMapZoom\(\);[\s\S]{0,80}layoutMinimap\(\);/.test(resize), "resize 末尾没重算 zoom");
});

test("缩放的三种入口都在，且滚轮只在全屏态接管", () => {
    ["map-zoom-out", "map-zoom-val", "map-zoom-in"].forEach((id) => {
        assert.ok(new RegExp(`id="${id}"`).test(HTML), `HUD 缺 #${id}`);
    });
    assert.ok(/stepZoom\(-1\)/.test(UI_SRC) && /stepZoom\(1\)/.test(UI_SRC), "－ / ＋ 按钮没接到 stepZoom");
    assert.ok(/resetZoom\(\)/.test(UI_SRC), "档位读数没接复位");
    assert.ok(/if \(e\.key === "0"\) \{ if \(resetZoom\(\)\)/.test(MAP_SRC), "0 键没接复位");
    assert.ok(/\[ZOOM_KEYS\[e\.key\]\]|\+\s*:\s*1,\s*"="\s*:\s*1/.test(MAP_SRC) || /"=": 1/.test(MAP_SRC), "键位表缺 + / -");
    /* 窗口态页面本身要能上下滚，抢滚轮等于把页面的滚夺走 */
    /* ⚠️ 预算是 160 不是 120：2026-10-16 审计实测这两锚点只见剩 5% 余量，
       中间随便插一句注释就会红，而报出来的话是「滚轮没 gating 在全屏态」——语义仍在，只是变远了。 */
    assert.ok(/bodyHas\("stage-fs"\)[\s\S]{0,160}stepZoom/.test(MAP_SRC), "滚轮没 gating 在全屏态");
    assert.ok(/passive: false/.test(MAP_SRC), "wheel 没用 passive:false，preventDefault 会失效");
});

test("缩放到界要禁用按钮，帮助文案讲清范围与缩放不看穿迷雾", () => {
    assert.ok(/out\.disabled = mul <= ZOOM_MIN/.test(MAP_SRC) && /inn\.disabled = mul >= ZOOM_MAX/.test(MAP_SRC),
        "到界没禁用按钮，会留下按了没反应的按钮");
    assert.ok(/\.map-help-btn:disabled/.test(CSS), "禁用态没有视觉反馈");
    const zoom = MAP_SRC.slice(MAP_SRC.indexOf("function syncZoomHud"), MAP_SRC.indexOf("function stepZoom"));
    assert.ok(/set\("map-zoom-val"/.test(zoom), "档位读数没在 syncZoomHud 里刷新");
    const hud = MAP_SRC.slice(MAP_SRC.indexOf("function updateHud"));
    assert.ok(/syncZoomHud\(\);\s*\}/.test(hud.slice(0, hud.indexOf("function toggleEnabled"))), "updateHud 末尾没同步缩放 HUD");
    const help = HELP.slice(HELP.indexOf('id="help-map"'), HELP.indexOf('id="help-battle"'));
    assert.ok(/🔍 地图缩放/.test(help), "大地图小节缺缩放说明");
    assert.ok(/1\.0× 就是默认样子/.test(help), "没说清默认档就是原来的视野");
    assert.ok(/不看穿迷雾/.test(help), "没说清缩放与迷雾无关");
    /* 玩家可见的范围与每档倍率不许文案自写：从表里现拼整句去对撞（改表不改文案当场红） */
    const min = Number((MAP_SRC.match(/const ZOOM_MIN = ([\d.]+)/) || [])[1]);
    const max = Number((MAP_SRC.match(/ZOOM_MAX = ([\d.]+)/) || [])[1]);
    const notch = Number((MAP_SRC.match(/const ZOOM_NOTCH = ([\d.]+)/) || [])[1]);
    assert.ok(help.includes(`范围 ${min}~${max.toFixed(1)}×`),
        `帮助没写现拼的范围「${min}~${max.toFixed(1)}×」——缩放还是旧五档的说法`);
    assert.ok(help.includes(`乘除 ${notch}`), `帮助没写现拼的每档倍率「乘除 ${notch}」`);
});

test("地图图例与地貌说明搬进了大地图小节", () => {
    const MAP = HELP.slice(HELP.indexOf('id="help-map"'), HELP.indexOf('id="help-battle"'));
    assert.ok(/🧭 图例/.test(MAP), "没有图例条目");
    ["👾", "👹", "🛡️", "🤴", "👸", "👑", "🎁", "🔥", "💢", "🔒", "🌿", "🥾", "☠️", "🦠", "💬"].forEach((g) => {
        assert.ok(MAP.includes(g), `图例漏了 ${g}`);
    });
    assert.ok(/🌲 地貌/.test(MAP), "没有地貌说明");
    assert.ok(/🌿 地段/.test(MAP), "没有地段说明（草会咬人是本章新语义，图例不能只画草）");
    assert.ok(/只挡走位/.test(MAP) && /不给任何攻防数值/.test(MAP), "没说清地貌只挡路、不给数值");
    assert.strictEqual(HAB_NAMES.length, 12, "栖息地数量与章节数不符");
    HAB_NAMES.forEach((n) => assert.ok(MAP.includes(n), `地貌说明漏了栖息地「${n}」`));
});

test("旧章节横条按视图态隐藏，措辞不再替地图宣布「已出现」", () => {
    const hintSrc = UI_SRC.slice(UI_SRC.indexOf("function updateChapterHint"), UI_SRC.indexOf("/* ---------- 卡牌管理"));
    const hide = hintSrc.slice(0, hintSrc.indexOf("function getChapterHint"));
    const text = hintSrc.slice(hintSrc.indexOf("function getChapterHint"));
    assert.ok(/GameMap\.enabled\(\)/.test(hide) && /!GAME\.battleActive/.test(hide), "隐藏条件没同时看地图开关与战斗态");
    assert.ok(/toggleClass\("d-none"/.test(hide), "横条没有在地图态收起");
    assert.ok(!/队长已出现|领袖即将到来/.test(text), "地图上的队长从第一帧就在，不该由这句话宣布");
    assert.ok(/已交手 \$\{GAME\.chapterProgress\} 场/.test(text), "没改成按交手场次陈述");
    /* 辰龙没有公主：领袖名单必须按 data.json 过滤，否则终章横条永远停在「另一位即将出现」 */
    assert.ok(/\.filter\(\(s\) => \(GAME\.data\.enemies \|\| \[\]\)\.some/.test(text), "在册领袖没按数据过滤");
    assert.ok(!/princessDead/.test(text), "又写回「王子且公主都死」的双领袖假设");
});

test("拒绝提示走独立的 toast 层：只认显式标记，且压在弹窗之上", () => {
    const sub = UI_SRC.slice(UI_SRC.indexOf("root.GameLog.subscribe"), UI_SRC.indexOf("/* ---------- 悬浮文字"));
    assert.ok(/if \(entry\.toast\) toast\(/.test(sub), "订阅者没按显式标记弹");
    assert.ok(!/entry\.type === "warning"[\s\S]{0,60}toast\(/.test(sub), "又退回按 warning 一律弹——战斗事件会刷一屏");
    assert.ok(/id="toast-layer"/.test(HTML), "index.html 缺 #toast-layer 挂载点");
    const layer = CSS.slice(CSS.indexOf("#toast-layer"), CSS.indexOf("#toast-layer") + 260);
    assert.ok(/z-index:\s*10[5-9]\d/.test(layer), `toast 层没压在 modal(1055) 之上：${layer.trim()}`);
    assert.ok(/\.ui-toast\s*\{/.test(CSS) && /@keyframes toast-in/.test(CSS), "缺 .ui-toast 样式或入场动画");
});

test("章节列表的首领徽章按数据渲染：辰龙不挂永远点不亮的 👸", () => {
    const seg = UI_SRC.slice(UI_SRC.indexOf("const boss = (suffix"), UI_SRC.indexOf("const st = (GAME.mapState"));
    assert.ok(seg.length > 100, "没定位到首领徽章的渲染段");
    assert.ok(/\.filter\(\(s\) => allDefIds\.includes\(zid \+ "_"/.test(seg), "徽章没有按 data.json 里是否存在该首领来渲染");
    assert.ok(!/boss\("princess"/.test(seg), "又写死三枚徽章——终章没有公主");
    assert.ok(/辰龙没有公主/.test(UI_SRC), "图例没交代终章只有两枚徽章");
});

test("永久封顶写进了帮助：稀有度档位、等级×3 点防御、到顶标记、不再顺手回满", () => {
    assert.ok(/每一份永久成长都有整局上限，上限按稀有度给/.test(HELP), "没告诉玩家永久上限由稀有度档位给出");
    assert.ok(/等级×3 点防御/.test(HELP), "没把蓝档防御预算翻成玩家读得懂的点数（等级×3）");
    assert.ok(/卡面比档位更紧时以卡面为准/.test(HELP), "没说清 maxUses 只是往紧里收");
    assert.ok(/奇遇与首领馈赠的永久加成也受同一套上限限制/.test(HELP), "没说清非卡牌来源（奇遇、首领庇护）同样封顶");
    assert.ok(/已到顶/.test(HELP), "没说清到顶之后卡池与部署区会标出来");
    assert.ok(/不再顺手回满血蓝/.test(HELP), "没说清永久卡不再白送回满血蓝（旧版每次出牌都顺手满状态）");
    const perm = HELP.slice(HELP.indexOf("school-perm"), HELP.indexOf("school-perm") + 700);
    assert.ok(/每一份永久成长都按稀有度封顶/.test(perm), "流派速查的「🌟 永久」条目没提封顶");

    /* 帮助里的档位数字必须就是 player.js 那张表，不许各说各话 */
    const table = (PLAYER_SRC.match(/const PERM_BANDS = \{[\s\S]*?\n    \};/) || [""])[0];
    assert.ok(table, "找不到 PERM_BANDS 档位表");
    const pcts = [...new Set((table.match(/\d*\.?\d+(?=[,\s}])/g) || []).map((x) => "+" + Math.round(Number(x) * 100) + "%"))];
    assert.ok(pcts.length >= 6, `档位表只解析出 ${pcts.length} 个数字：${pcts.join(",")}`);
    pcts.forEach((p) => assert.ok(HELP.includes(p), `帮助里漏了档位 ${p}（表里有这一档）`));
});

test("引擎里每一处 applyPermanentBundle 都挂了 source 记账：不留无上限的永久来源", () => {
    /* 封顶的唯一入口是 applyPermanentBundle 的第三个参数（{ source, rarity }）：
       没有 source 就不进任何预算桶，等于又开一条可以反复刷的成长线 */
    const files = {
        "js/core/battle.js": fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8"),
        "js/main.js": fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8")
    };
    const bad = [];
    Object.keys(files).forEach((f) => {
        const parts = files[f].split("applyPermanentBundle(").slice(1);
        parts.forEach((seg, i) => {
            const end = seg.indexOf(");");
            const stmt = end < 0 ? seg.slice(0, 500) : seg.slice(0, end);
            if (!/source:/.test(stmt)) bad.push(`${f} 第 ${i + 1} 处调用没带 source`);
        });
    });
    assert.deepEqual(bad, [], bad.join("\n"));
    /* 显示侧同一条读法：卡池与部署区都走 permBudget + permMeterText（属性卡读点数，其余读次数） */
    assert.ok(!/permUsesLeft/.test(UI_SRC), "ui.js 还在用旧的 permUsesLeft");
    assert.strictEqual((UI_SRC.match(/root\.permBudget\(c\)/g) || []).length, 2, "卡池与部署区两处徽记少了一处");
    assert.strictEqual((UI_SRC.match(/root\.permMeterText\(perm\)/g) || []).length, 2, "两处徽记没都走 permMeterText 的统一读法");
});

test("卡面文字只走 .card-name / .card-desc：全屏态的深色卡上不许叠 text-muted", () => {
    /* Bootstrap 的 .text-muted 带 !important，会赢过 body.stage-fs 的卡面覆写，
       结果是最大化/全屏时部署区 30 格的描述浅灰压浅灰，整片看不见字。 */
    const descLines = UI_SRC.split("\n").filter((ln) => /class="card-desc/.test(ln));
    assert.ok(descLines.length >= 4, `卡面描述的渲染点只剩 ${descLines.length} 处，检查筛选式`);
    descLines.forEach((ln) => assert.ok(!/text-muted/.test(ln), `卡面描述又叠了 .text-muted：${ln.trim()}`));
    assert.ok(/body\.stage-fs \.card-desc\s*\{[^}]*color:\s*#94a3b8/.test(CSS), "全屏态没给 .card-desc 够亮的颜色");
    assert.ok(/\.deployed-grid \.card-desc\s*\{[^}]*font-size:\s*10px/.test(CSS), "部署区 130px 窄格没给描述压字号");
    assert.ok(/body\.stage-fs :is\(\.collection-grid, \.deployed-grid\)/.test(CSS), "全屏态下卡池/部署区还留着浅色底板，深色卡浮在白板上");
});

test("玩家受击不套敌方那套白闪：全屏深夜底上等于闪屏", () => {
    const at = UI_SRC.indexOf('name === "hit"');
    const seg = UI_SRC.slice(at, at + 700);
    assert.ok(at > 0 && seg.length > 100, "没定位到 hit/crit 的特效分支");
    assert.ok(/anchor === GAME\.player \? "fx-hitflash-me" : "fx-hitflash"/.test(seg), "玩家侧没有换到 -me 那一档");
    assert.ok(/@keyframes fx-hitflash-me/.test(CSS) && /\.fx-hitflash-me\s*\{/.test(CSS), "styles.css 缺 .fx-hitflash-me");
    const kf = CSS.slice(CSS.indexOf("@keyframes fx-hitflash-me"), CSS.indexOf("@keyframes fx-hitflash-me") + 240);
    assert.ok(!/brightness\(2\./.test(kf), `玩家侧高亮还是亮度爆表的白闪：${kf.trim()}`);
    assert.ok(!/filter:/.test(kf), `玩家侧受击反馈只做红描边，不该再动整块面板的 filter：${kf.trim()}`);
    /* 全屏敌人卡是深色玻璃：一提亮就是白板，所以 stage-fs 换一档只描边、亮度最多 1.35 */
    const kfFs = CSS.slice(CSS.indexOf("@keyframes fx-hitflash-fs"), CSS.indexOf("@keyframes fx-hitflash-fs") + 260);
    assert.ok(/@keyframes fx-hitflash-fs/.test(CSS) && /body\.stage-fs \.fx-hitflash\s*\{[^}]*animation-name:\s*fx-hitflash-fs/.test(CSS), "全屏态没换掉敌方受击的高亮档");
    assert.ok(!/brightness\(2\./.test(kfFs), `全屏态还在用 brightness(2.x)：${kfFs.trim()}`);
    /* 通关/升级金闪已收进 Canvas（flashScreen），DOM #fx-flash 金闪层应彻底拆除（不再有近白核心/纯金层） */
    assert.ok(!/#fx-flash/.test(CSS), "#fx-flash 的 DOM 金闪层还没拆干净（已收进 Canvas flashScreen）");
    /* ui.js 必须把 victory/levelup 路由到 GameFx.flashScreen，且用金色 #fde047（取原金闪中心色，不是复用白闪） */
    assert.ok(/flashScreen\("#fde047"/.test(UI_SRC), "victory/levelup 没接到 Canvas 金闪（应 flashScreen(\"#fde047\", ...)）");
});

test("全屏震屏不许把战场抖没：容器钉成视口 + body 不许是浅色", () => {
    /* 机制：screenShake 给 .game-container 上 transform，容器便成为 fixed 后代的包含块。
       ① 全屏态容器内容全是 fixed → 容器自身高度塌陷，inset:0 + height:100% 的 .story-stage
          跟着塌成 0，挨打那 240ms 整个战场消失；
       ② 露出来的 body 是近白渐变（#f8fbff→#eef4ff）→「整屏泛白一下」。
       特效层收得再淡也替代不了这两条，故在此钉死。 */
    assert.ok(/\.game-container\.fx-shake-(soft|hard)/.test(CSS), "震屏不再挂在 .game-container 上，这条用例的前提变了，连带下面两条一起复核");
    const box = CSS.slice(CSS.indexOf("body.stage-fs .game-container"), CSS.indexOf("body.stage-fs .game-container") + 400);
    assert.ok(/position:\s*fixed/.test(box) && /inset:\s*0/.test(box), `全屏态容器没钉成视口大小，仍会塌陷：${box.trim().slice(0, 120)}`);
    const at = CSS.search(/body\.stage-fs\s*\{/);
    assert.ok(at > 0, "没找到 body.stage-fs 规则");
    const bg = CSS.slice(at, at + 420).match(/background:\s*([^;]+);/);
    assert.ok(bg, "body.stage-fs 没设底色");
    assert.ok(!/f8fbff|eef4ff|#fff|255,\s*255,\s*255/.test(bg[1]), `全屏态 body 底色还是浅色系：${bg[1]}`);
});

/* 📐 折叠钮（审计一-4/三-5）：收起的不止状态与日志，🗺️ 小地图也在 stage-fs-min 的隐藏清单里。
   渲染断言口径：调 UI 导出的真函数，量 DOM 桩里按钮的 .text 真翻面——不是拿正则猜源码 */
test("📐 折叠钮字面随状态翻面：收起态≠展开态、都含「状态」、退出全屏路径回到展开态", () => {
    const label = () => (nodes["#btn-fs-panels"] || {}).text;
    /* 展开态：这一句说的是「点下去会收什么」 */
    $("body").removeClass("stage-fs-min");
    UI.syncFsPanelsBtn();
    const open = label();
    /* 收起态：这一句说的是「点下去会放什么」 */
    $("body").addClass("stage-fs-min");
    UI.syncFsPanelsBtn();
    const min = label();
    assert.ok(open && min, "syncFsPanelsBtn 没把字面渲染进按钮（.text 为空）");
    assert.notStrictEqual(min, open, "字面不随状态翻面：收起与展开同一句，玩家读不出自己现在在哪个状态");
    ["open", "min"].forEach((k) => {
        const t = k === "open" ? open : min;
        assert.match(t, /^📐 /, `翻面后把 📐 丢了：${t}`);
        assert.match(t, /状态/, `字面没讲清真事（缺「状态」）：${t}`);
    });
    assert.match(open, /收起/, `展开态字面没动词说"点下去收起"：${open}`);
    assert.match(min, /展开/, `收起态字面没动词说"点下去展开"：${min}`);
    /* hover 出口要含小地图：HTML 静态 title 与 js 翻面 title 两处都得认账 */
    const btnHtml = /id="btn-fs-panels"[^>]*title="([^"]*)"/.exec(HTML);
    assert.ok(btnHtml && btnHtml[1].includes("小地图"), "HTML 静态 title 没把 🗺️ 小地图算进收起范围");
    /* 判据只吃 .attr("title", min …) 那两句字面本身：从前用「函数名 + 400 字内出现小地图」当尺，
       结果函数头上的注释替 title 交了卷——把 title 里的「小地图」删干净它照样绿（实测假绿，已刀验）。
       取块用惰性匹配 + 语句收尾 `");`，不许贪到文件尾（贪了就把别处的「小地图」算进来，等于没判） */
    const fnAt = UI_SRC.indexOf('function syncFsPanelsBtn');
    const titleAt = UI_SRC.indexOf('.attr("title", min', fnAt);
    const minTitleBlock = fnAt < 0 || titleAt < 0 ? '' : UI_SRC.slice(titleAt, UI_SRC.indexOf('");', titleAt) + 3);
    assert.ok(minTitleBlock.length > 20 && minTitleBlock.length < 400,
        `没截到 .attr("title", min …) 这一段本体，判据失效：[${minTitleBlock.slice(0, 60)}]`);
    const ternary = minTitleBlock.slice(minTitleBlock.indexOf("min") + 3);
    const branches = [...ternary.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    assert.strictEqual(branches.length, 2,
        `title 不是「展开/收起」两支三元，判据失效：[${branches.join(" | ")}]`);
    const [openTitle, minTitle] = branches.sort((a, b) => Number(b.startsWith("展开：")) - Number(a.startsWith("展开：")));
    assert.ok(openTitle.startsWith("展开：") && minTitle.startsWith("收起："),
        `两支字面不齐（一支要以「展开：」开头、另一支以「收起：」开头）：[${branches.join(" | ")}]`);
    /* 两支各自含「小地图」：只查整块会出现刀2——从「展开」那一支偷偷删掉小地图，
       玩家在收起态点回来却看不见代价被抹掉，整块照样绿 */
    branches.forEach((t) => assert.ok(t.includes("小地图"),
        `title 少了一支没把 🗺️ 小地图算进范围：[${t}]`));
    /* 收起范围在 CSS 里的真账：stage-fs-min 确实同时隐藏三样（名字与实现不许各说各话） */
    ["#player-stat-box", "#log-box", "#minimap-box"].forEach((sel) => {
        assert.ok(CSS.includes(`body.stage-fs.stage-fs-min ${sel}`), `折叠态没隐藏 ${sel}：文案与 CSS 各说各话`);
    });
    /* 退出全屏路径（syncStage 的 removeClass("stage-fs-min")，测试桩里 document.fullscreenElement 为空＝非全屏）：
       按钮字面必须跟着回到展开态，否则收起中退出全屏，名字停在「展开」反着说假话 */
    globalThis.GameMap = { enabled: () => false, hide: () => {}, isMapVisible: () => false, resize: () => {} };
    globalThis.GameViews.sync();
    assert.ok(!$("body").hasClass("stage-fs-min"), "退出全屏没清掉 stage-fs-min");
    assert.strictEqual(label(), open, "退出全屏后按钮字面没回到展开态");
});

test("C1 洞内顶栏按钮即时置灰，出洞恢复；普通战斗态仍只受战斗闸门", () => {
    assert.ok(/\$\("#map-cave-exit"\)\.on\("click", \(\) => \{ root\.GameMap && root\.GameMap\.exitCave\(\); \}\);/.test(UI_SRC),
        "洞内退出按钮没有调用共享 exitCave，而是另写了一套退场");
    assert.ok(/id="map-cave-exit"[^>]*class="[^"]*\bd-none\b/.test(HTML),
        "洞内退出按钮没有默认隐藏：洞外也会常驻一颗无效按钮");
    let cave = false;
    globalThis.GameMap = {
        enabled: () => true, caveInfo: () => ({ active: cave }), letterInfo: () => ({ count: 2, cap: 3 }),
        isMapVisible: () => true, show: () => {}, hide: () => {}, resize: () => {}, updateHud: () => {}
    };
    GAME.busy = false;
    GAME.phase = "idle";
    globalThis.GameViews.sync();
    assert.strictEqual(nodes["#start-battle"].props.disabled, false, "洞外随机遭遇没有恢复可点");
    assert.strictEqual(nodes["#btn-callout"].props.disabled, false, "洞外请战帖没有恢复可点");
    assert.match(nodes["#start-battle"].text, /遭遇刷经验/);
    assert.match(nodes["#btn-callout"].text, /请战 ×2/);

    cave = true;
    globalThis.GameViews.sync();
    assert.strictEqual(nodes["#start-battle"].props.disabled, true, "洞内随机遭遇仍可点");
    assert.strictEqual(nodes["#btn-callout"].props.disabled, true, "洞内请战帖仍可点");
    assert.match(nodes["#start-battle"].attrs.title, /洞内不能另开遭遇/);
    assert.match(nodes["#btn-callout"].attrs.title, /洞内不能递帖/);

    GAME.lastEnemyDef = { id: "rat_normal" };
    GAME.canRestart = true;
    globalThis.GameViews.sync();
    assert.strictEqual(nodes["#btn-restart"].props.disabled, true, "洞内仍能重开洞外遗留战斗");

    GAME.battleActive = true;
    GAME.phase = "player";
    globalThis.GameViews.sync();
    assert.strictEqual(nodes["#btn-escape"].props.disabled, true, "洞内玩家回合仍能点逃跑");

    GAME.battleActive = false;
    GAME.phase = "idle";
    cave = false;
    globalThis.GameViews.sync();
    assert.strictEqual(nodes["#start-battle"].props.disabled, false, "出洞后随机遭遇仍锁着");
    assert.strictEqual(nodes["#btn-callout"].props.disabled, false, "出洞后请战帖仍锁着");
    assert.doesNotMatch(nodes["#start-battle"].attrs.title, /洞内不能/);
    assert.doesNotMatch(nodes["#btn-callout"].attrs.title, /洞内不能/);
    assert.strictEqual(nodes["#btn-restart"].props.disabled, false, "出洞后普通重开仍被锁着");

    GAME.battleActive = true;
    GAME.phase = "player";
    globalThis.GameViews.sync();
    assert.strictEqual(nodes["#btn-escape"].props.disabled, false, "出洞后普通战斗的逃跑按钮仍锁着");
    assert.strictEqual(nodes["#start-battle"].props.disabled, true, "普通战斗中随机遭遇反而可点");
    assert.strictEqual(nodes["#btn-callout"].props.disabled, true, "普通战斗中请战帖反而可点");
});

test("✊ 签名出手那句话里的两个数都从 battle.js 现读：写死「往后几手」或写死那一式，这条先红", () => {
    const B = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const from = B.indexOf("function openGamble(");
    const to = B.indexOf("const gestureName");
    assert.ok(from > 0 && to > from, "读不到 openGamble 那一段：这两把尺成了空转");
    const body = B.slice(from, to);
    /* 先把注释剥掉：这段里自己就写着一句「✊ 签名出手…」的说明，不剥的话下面那把「图标只许有一个出处」的尺天天误报 */
    const code = body.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.ok(/它这一手有规矩：第一只伸出来的必是/.test(code),
        "弹窗里那句「当场念给玩家听」不见了：背不出来的规矩等于暗箱，帮助与《游戏说明》都许过这句话");
    assert.ok(/\$\{MATCH_CAP - 1\} 手/.test(code) && !/往后\s*\d+\s*手/.test(code),
        "「往后几手」被写成死数：封顶那条线一动（5→6），这句就成了假账，帮助那本 72.8% 跟着烂");
    assert.ok(/gestureName\(told\)/.test(code) && !/[✊✋✌]/.test(code),
        "那一式的长相没走 gestureName／在源码里写死了某枚手势图标：盘上那三枚只该有 GESTURES 一个出处");
    assert.ok(/const told = GESTURES\[req\.tell\] \? req\.tell : null;/.test(code),
        "盘外的 tell 不再夹这一道：野怪那六手与守藏那一手也会被念上一句签名");
});

test("每个本地脚本/样式都带 ?v= 指纹：改了源码忘 bump，浏览器会一直跑旧代码", () => {
    const local = [...HTML.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"/g)].map((m) => m[1])
        .filter((u) => !/^https?:/.test(u));
    assert.ok(local.length >= 20, "本地资源引用数异常，检查正则");
    local.forEach((u) => assert.ok(/[?&]v=/.test(u), `${u} 没有 ?v= 指纹`));
    /* 跨日改动必留痕：源码的 mtime 落在指纹日期之后＝这文件改过却没 bump，
       页面上跑的还是浏览器缓存里的旧码——同一天的改动只能靠手动换尾字母，测不出来也不假装测 */
    local.forEach((u) => {
        const v = (u.match(/[?&]v=(\d{8})/) || [])[1];
        if (!v) return;
        const file = path.join(__dirname, "..", u.split("?")[0]);
        if (!fs.existsSync(file)) return;
        const mtime = fs.statSync(file).mtime;
        const stamp = `${mtime.getFullYear()}${String(mtime.getMonth() + 1).padStart(2, "0")}${String(mtime.getDate()).padStart(2, "0")}`;
        assert.ok(stamp <= v, `${u} 的源码改于 ${stamp}，指纹还停在 ${v}——忘记 bump ?v=`);
    });
});

test("🗺 图幅只许现取：除 mapdata 外，任何脚本都不该在模块顶层快照 MAP_W/MAP_H", () => {
    const scripts = [...HTML.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map((m) => m[1])
        .filter((u) => !/^https?:/.test(u) && /\.js(\?|$)/.test(u))
        .map((u) => u.split("?")[0])
        .filter((u) => u !== "js/map/mapdata.js");       /* 真源自己在顶层持有这两个名字 */
    assert.ok(scripts.length >= 20, "本地脚本清单异常，检查正则");
    const hits = [];
    scripts.forEach((rel) => {
        const file = path.join(__dirname, "..", rel);
        if (!fs.existsSync(file)) return;
        fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line, n) => {
            /* 只看 IIFE 顶层那四格缩进：函数体内 const w = M.MAP_W 是"用的当口现取"，是正确写法 */
            if (!/^ {4}(?:const|let|var)\b/.test(line)) return;
            if (!/\bMAP_[WH]\b/.test(line)) return;
            hits.push(`${rel}:${n + 1}  ${line.trim()}`);
        });
    });
    assert.deepStrictEqual(hits, [],
        "这些行在模块加载时抄了一份图幅快照：换章后 MAP_W/MAP_H 已按章切换，旧快照会把新图的索引静默跑歪（改法＝用的当口现取）");
    /* 前置断言：判据依赖的两件事必须真在——顶层声明换了形或 getter 被改回常量，这条护栏就是在空转 */
    const DATA_SRC = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    assert.ok(/let MAP_W = DEFAULT_SIZE\.w;/.test(DATA_SRC), "mapdata 顶层的 MAP_W 声明变了形，上面这条护栏要跟着重写");
    assert.ok(/get MAP_W\(\) \{ return MAP_W; \}/.test(DATA_SRC), "mapdata 不再把 MAP_W 导出成 getter：快照不再出错，这条护栏连同它的判据都该改写");
    assert.ok(/MAP_W = size\.w; MAP_H = size\.h;/.test(DATA_SRC), "generate() 没在开头切幅面：分档形同未生效");
});

test("🚫 不可逆动作只许一套确认机制：全项目零原生 confirm()", () => {
    /* 口径住在 架构.md「⚠️ 不可逆动作的确认只有一套机制」：armDestructive/disarmDestructive 那 5 秒连点
       是唯一出口，浏览器原生框会把「再点一次」那套武装状态整个绕过去。
       2026-10-18 清掉最后一颗（js/main.js 的 resetGame → 由 #ending-restart 那颗按钮自己武装）。
       判据先剥注释再数：注释里提一句"不用 confirm()"不该算违规，也不该给绕过留缝——
       真调用一定落在代码里，被剥掉的只是给读者看的话。
       alert() 不在禁用名单：页面起不来时（data.json 读不到）它是唯一出口，禁了等于让玩家对着白屏。 */
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/[^\n]*/g, "$1");
    const scripts = [...HTML.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map((m) => m[1])
        .filter((u) => !/^https?:/.test(u) && /\.js(\?|$)/.test(u)).map((u) => u.split("?")[0]);
    assert.ok(scripts.length >= 20, "本地脚本清单异常，检查正则");
    const hits = [];
    scripts.forEach((rel) => {
        const file = path.join(__dirname, "..", rel);
        if (!fs.existsSync(file)) return;
        strip(fs.readFileSync(file, "utf8")).split(/\r?\n/).forEach((line, n) => {
            if (/(?<![\w.$])confirm\s*\(/.test(line)) hits.push(`${rel}:${n + 1}  ${line.trim()}`);
        });
    });
    assert.deepStrictEqual(hits, [], "这些行还在弹浏览器原生确认框：绕开 armDestructive 那套 5 秒连点（改法＝按钮自武装）");
    /* 前置断言：判据依赖的两件事必须真在——剥注释写坏了、或那套机制被删了，这条护栏就是在空转 */
    assert.ok(/function armDestructive\(/.test(UI_SRC) && /function disarmDestructive\(/.test(UI_SRC),
        "armDestructive 这套唯一机制不在了：那这条禁令该跟着重写");
    assert.ok(strip("/* confirm(1) */ a; // confirm(2)").includes("a;") && !/confirm/.test(strip("/* confirm(1) */ a; // confirm(2)")),
        "剥注释的判据自己坏了：上面的计数不可信");
});

/* 🗑️／🤖 那两枚 armed 警告语必须带**当下那个张数**（`docs/眼验/第036-070项.md` 眼验 65 的重排确认要求，
   2026-10-18 才真落地：撤 27 张与撤 1 张在眼睛前面不该等价）。
   同一句话术里连共鸣档位也不许写死：张数现读 GAME.deployedCards，那几档现读 synergyThresholds。
   判据因此只有一条——整段话术里不该出现任何阿拉伯数字，写死哪一个都当场红。 */
test("🗑️ 清空与 🤖 重排的 armed 话术：数全部现取，一个都不许写死", () => {
    const raAt = UI_SRC.indexOf("⚠️ 🗑️ 再点一次", UI_SRC.indexOf('$("#reset-deck").on("click"'));
    assert.ok(raAt > 0, "找不到 #reset-deck 的 armed 话术（眼验 65④ 要它带当下张数）");
    const smAt = UI_SRC.indexOf("const smartArmedLabel");
    assert.ok(smAt > 0, "找不到 smartArmedLabel：🤖 的 armed 话术必须把张数与共鸣档位都现取出来");
    const segs = [
        ["🗑️", UI_SRC.slice(raAt, UI_SRC.indexOf("\n", raAt))],
        ["🤖", UI_SRC.slice(smAt, UI_SRC.indexOf("};", smAt))],
    ];
    segs.forEach(([tag, seg]) => {
        assert.ok(seg.length > 40, `${tag} 的话术段没截到本体，判据失效：[${seg.slice(0, 60)}]`);
        assert.ok(/GAME\.deployedCards\.length/.test(seg),
            `${tag} 的警告语没带当下张数（眼验 65④ 要的就是这个数）：${seg}`);
        assert.ok(!/\d/.test(seg),
            `${tag} 的话术里出现了写死的数字：张数走 GAME.deployedCards、共鸣档位走 synergyThresholds，都不许抄：${seg}`);
    });
    assert.ok(/synergyThresholds/.test(segs[1][1]),
        `🤖 那句没读 synergyThresholds：共鸣档位又变成抄第二份表了：${segs[1][1]}`);
    /* 现取这条路必须真通到唯一的阈值表，不是 core 里另养一份数组 */
    assert.ok(/function synergyThresholds\(\)[\s\S]{0,160}SCHOOL_TIERS\.map/.test(BATTLE_SRC),
        "battle.js 的 synergyThresholds 不再从 SCHOOL_TIERS 派生：这份阈值表成了第二处口径");
});

test("0 费卡的价码只有一处格式化：四个卡面共用 costMark，不许各写一遍三元", () => {
    assert.equal((UI_SRC.match(/costMark\(/g) || []).length, 5, "costMark 应恰好是 1 处定义 + 4 处调用");
    ["function renderHand", "function renderCollection", "function renderAiReport", "function offerCardReward"]
        .forEach((head) => {
            const at = UI_SRC.indexOf(head);
            assert.ok(at > 0, `找不到 ${head}`);
            const seg = UI_SRC.slice(at, UI_SRC.indexOf("\n    }\n", at));
            assert.ok(seg.includes("costMark("), `${head} 没走共用的费用渲染`);
        });
    /* 旧的两张脸都不许回来：手牌无条件印 0🔵，其余卡面 0 费时整块留白 */
    assert.ok(!/c\.mpCost\}🔵/.test(UI_SRC), "又出现无条件印「0🔵」的卡面");
    assert.strictEqual((UI_SRC.match(/c\.mpCost \? c\.mpCost \+ "🔵" : ""/g) || []).length, 0, "又出现「0 就什么都不印」的三元");
    /* 敌人技能是另一条轴：0 费只有引擎认的被动（mpCost 0 且带 effect）才读「被动」，其余读「免费」 */
    assert.ok(!/MP \$\{s\.mpCost \|\| 0\}/.test(UI_SRC), "0 费敌人技又会同时印「MP 0」和徽记");
    assert.ok(/s\.effect \? '<span class="badge bg-dark">被动<\/span>' : '<span class="badge bg-dark">免费<\/span>'/.test(UI_SRC),
        "「被动」又只由 mpCost 决定了：会出手的 0 费招会被标成不打人的那种");
    assert.strictEqual((UI_SRC.match(/badge bg-dark">被动</g) || []).length, 1, "「被动」这枚字只该有一处出口");
    assert.ok(/\.cost-free \{[^}]*!important/.test(CSS), ".cost-free 没样式（会被 bootstrap 的 text-dark 吃掉）");
    assert.ok(/body\.stage-fs \.cost-free/.test(CSS), "全屏态深色卡面缺 .cost-free 变体");
});

test("规则弹窗里不出现英文字段名与占位符", () => {
    const leaked = ["healPercent", "manaPercent", "atkPercent", "defPercent", "critUpPercent",
        "dodgeUpPercent", "enemyId", "zid", "roam", "cleared", "opened", "bonus", "cycle", "TODO", "undefined"];
    leaked.forEach((k) => assert.ok(!HELP.includes(k), `弹窗文案漏了字段名/占位符：${k}`));
});

/* ============ 运行时：🔍 卡池搜索与排序 ============ */

test("🔍 卡池搜索同时命卡名与卡面那句话，排序三档各排各的，筛空了说人话", () => {
    const mk = (id, name, desc, rarity, mpCost) =>
        ({ id, name, emoji: "⚔️", type: "attack", targetType: "single", rarity, desc, mpCost });
    const cards = [
        mk("zx_free", "甲·免费试探", "不花灵力的那一张。", "white", 0),
        mk("zx_mid", "乙·中等一击", "花费适中的那句话。", "blue", 8),
        mk("zx_top", "丙·天价毁灭", "另说一句适中偏贵。", "orange", 60)
    ];
    cards.forEach((c) => { GAME.cardMap[c.id] = c; });
    GAME.unlockedCards = cards.map((c) => Object.assign({}, c));
    const ids = (q, sort) => UI.poolList("", "", q || "", sort || "").map((g) => g.card.id);

    assert.strictEqual(UI.poolList().length, 3, "三张测试卡没都进列表");
    /* 乙靠卡名命中、丙靠卡面那句话命中：只搜名字的话这一条就该漏 */
    assert.deepStrictEqual(ids("适中"), ["zx_mid", "zx_top"], "搜索没同时命卡名与卡面那句话");
    assert.deepStrictEqual(ids("orange"), [], "搜 id 不许命中——那一栏写的是人话，不是内部名");

    UI.renderCollection();
    nodes["#pool-search"].val = "适中偏贵不存在";
    UI.renderCollection();
    assert.ok(/清一下搜索框/.test(nodes["#collection-list"].buf.join("")),
        "筛空了还回一句「暂无卡牌」：那是没牌，不是没搜到");
    nodes["#pool-search"].val = "";

    assert.deepStrictEqual(ids("", "cost"), ["zx_free", "zx_mid", "zx_top"], "按费用没从低往高排");
    assert.deepStrictEqual(ids("", "rarity"), ["zx_top", "zx_mid", "zx_free"], "按稀有度没倒排（橙该在前）");
    /* 门槛那一档：等级表里没有这三张（自造 id），一律退到稀有度下限——白/蓝同为 1，橙 16 */
    assert.deepStrictEqual(ids("", "gate"), ["zx_free", "zx_mid", "zx_top"],
        "按解锁门槛排错了：白与蓝同在下限 1（同档不许被打散），橙该压到最后");
    nodes["#pool-sort"].val = "";
});

/* ============ 运行时：等级表渲染 + 分态跳转 ============ */

test("showLevelsTable：等级表 + 章节发牌表都填进成长小节，不碰弹窗", () => {
    UI.showLevelsTable();
    const html = nodes["#levels-table"].buf.join("");
    assert.ok(/<th>升级经验<\/th>/.test(html), "表头不是中文");
    /* 两张表：等级曲线 20 行 + 尾段卡的章节发牌表。行数只数等级表那一坨。 */
    const lvTable = html.split("</table>")[0];
    const rows = (lvTable.match(/<tr>/g) || []).length - 1;
    assert.strictEqual(rows, GAME.data.levels.length, "行数与等级表不一致");
    assert.ok(!/undefined/.test(html), "解锁列漏出 undefined");
    assert.deepStrictEqual(shown, [], "填表不该弹出任何窗口");
});

test("分态跳转：战斗中默认讲战斗，地图开着默认讲地图", () => {
    GAME.battleActive = true;
    UI.openHelp();
    assert.ok(el("help-battle").classList.contains("show"), "战斗中该展开战斗态小节");

    Object.keys(dom).forEach((k) => delete dom[k]);
    GAME.battleActive = false;
    GAME.enemies = [];
    globalThis.GameMap = { enabled: () => true };
    UI.openHelp();
    assert.ok(el("help-map").classList.contains("show"), "探索态该展开地图小节");
});

test("显式指定小节时按参数走，并且会滚到该小节", async () => {
    UI.openHelp("help-entry");
    assert.ok(el("help-entry").classList.contains("show"));
    assert.ok(el("trigger-help-entry").attrs["aria-expanded"] === "true", "开关 aria-expanded 没跟着改");
    await new Promise((r) => setImmediate(r));   // openHelp 里的 setTimeout(…, 0)
    assert.ok(el("help-entry").scrollCalls > 0, "没有滚动到目标小节");
});

test("有 Bootstrap 时交给 Collapse/Modal，不自己改 class", () => {
    const collapsed = [];
    const modals = [];
    globalThis.bootstrap = {
        Collapse: { getOrCreateInstance: (node, opts) => ({ node, opts, show: () => collapsed.push(node.id) }) },
        Modal: { getOrCreateInstance: (node) => ({ show: () => modals.push(node.id) }) }
    };
    UI.openHelp("help-grow");
    assert.deepStrictEqual(collapsed, ["help-grow"]);
    assert.deepStrictEqual(modals, ["modal-help"], "没走 Bootstrap 的弹窗");
    assert.deepStrictEqual(shown, [], "不该退化到 jQuery .modal()");
    assert.ok(!el("help-grow").classList.contains("show"), "有 Bootstrap 时不该自己加 show");
    delete globalThis.bootstrap;
});

test("DOM 桩全空时不炸：headless 引用 UI 层是安全的", () => {
    const real = globalThis.document.getElementById;
    globalThis.document.getElementById = () => null;
    assert.doesNotThrow(() => UI.openHelp("help-map"));
    assert.doesNotThrow(() => UI.showLevelsTable());
    assert.strictEqual(UI.filterHelp("灯"), 0, "搜索框在空 DOM 上该直接交白卷");
    globalThis.document.getElementById = real;
});

/* ---------- 🔍 帮助速查 ---------- */
/* 判据不从测试里手抄清单：把 index.html 的真弹窗文本拆成 {节, 组标题, 条目} 三层桩节点再喂给 filterHelp。
   帮助加一条、挪一组、改一句，这把尺跟着页面走；页面没了那颗框则当场红（两头对账见下面第一条）。 */
function helpTree() {
    const strip = (h) => h.replace(/<[^>]+>/g, "").replace(/&\w+;/g, " ").replace(/\s+/g, " ").trim();
    const marks = [...HELP.matchAll(/<div id="(help-[\w-]+)" class="accordion-collapse collapse( show)?"([^>]*)>/g)];
    assert.ok(marks.length >= 5, `从 index.html 里拆不出帮助小节（现读 ${marks.length} 节）：这把尺要先跟着改`);
    const node = (o) => Object.assign(makeNode(), o);
    const tree = { panel: null, hits: { textContent: "" }, bodies: {}, items: [], lis: [], heads: [], details: [] };
    marks.forEach((m, i) => {
        const from = m.index;
        /* 最后一节的正文右界 = 它后面那一个弹窗的注释头：再往里插新弹窗也不会把别处的 <li> 算进来 */
        const to = i + 1 < marks.length ? marks[i + 1].index : HELP.indexOf("<!-- 弹窗：", from);
        assert.ok(to > from, `第 ${i + 1} 节「${m[1]}」的正文边界找不到：帮助外面那些弹窗的注释头改写法了？`);
        const raw = HELP.slice(from, to);
        const body = node({ id: m[1] });
        if (m[2]) body.classList.add("show");
        /* 互斥那道闸从真页面上读，不在桩里写死：页面摘了 data-bs-parent，下面那个模型也跟着没有 parent */
        const par = /data-bs-parent="([^"]+)"/.exec(m[3]);
        if (par) body.setAttribute("data-bs-parent", par[1]);
        const withLis = (ul) => { ul.querySelectorAll = (sel) => (sel === "li" ? ul.lis || [] : []); return ul; };
        const bareUl = withLis(node({ previousElementSibling: null }));
        const heads = [...raw.matchAll(/<h6 class="help-h">([\s\S]*?)<\/h6>/g)].map((h) => {
            const head = node({ textContent: strip(h[1]), at: h.index });
            head.ul = withLis(node({ previousElementSibling: head }));
            head.nextElementSibling = head.ul;
            tree.heads.push(head);
            return head;
        });
        const list = [];
        [...raw.matchAll(/<li>([\s\S]*?)<\/li>/g)].forEach((x) => {
            const owner = heads.filter((h) => h.at < x.index).pop();
            const ul = owner ? owner.ul : bareUl;
            const li = node({ textContent: strip(x[1]) });
            li.parentElement = ul;
            /* 折在「📜 来由与细节」里的那些块：真 DOM 上 details.textContent 连 summary 一起算，桩按同一口径 */
            li.querySelectorAll = (sel) => (sel === "details" ? li.details : []);
            li.details = [...x[1].matchAll(/<details[\s\S]*?<\/details>/g)].map((d) => {
                const n = node({ textContent: strip(d[0]), open: false });
                tree.details.push(n);
                return n;
            });
            (ul.lis = ul.lis || []).push(li);
            list.push(li); tree.lis.push(li);
        });
        const item = node({
            id: m[1],
            querySelector: (sel) => (sel === ".accordion-collapse" ? body : null),
            querySelectorAll: (sel) => (sel === ".accordion-body li" ? list : sel === "h6.help-h" ? heads : [])
        });
        tree.bodies[m[1]] = body;
        tree.items.push(item);
    });
    tree.bodyList = marks.map((m) => tree.bodies[m[1]]);
    tree.panel = {
        querySelectorAll: (sel) => (sel === "#help-accordion .accordion-item" ? tree.items
            : sel === "#help-accordion .accordion-collapse" ? tree.bodyList : [])
    };
    tree.openIds = () => Object.keys(tree.bodies).filter((id) => tree.bodies[id].classList.contains("show"));
    /* 页面上默认展开的那一节：真页面只有一节带 show（上面「默认展开的小节应只有一个」那条尺量着） */
    tree.defaultOpen = () => (marks.filter((m) => m[2]).map((m) => m[1])[0] || null);
    return tree;
}

/* 那颗框与读数的接缝：渲染桩会凭空造节点，所以"JS 读得到框"必须拿实页对撞（与 smartdeck 那条同一口径）。
   .on() 在桩里是空函数，接线只能锁在源码文本上。 */
test("🔍 帮助速查：页面上有那颗框，ui.js 也真挂在它上面", () => {
    assert.ok(HTML.includes('id="help-search"'), "index.html 里没有那颗搜索框：帮助又得从头翻到尾");
    assert.ok(HTML.includes('id="help-hits"'), "index.html 里没有那个命中读数");
    assert.ok(/id="help-hits"><\/span>/.test(HTML), "命中读数里被抄进了一份写死的初值：它该由 ui.js 现读现摆");
    assert.ok(/id="help-search"[^>]*placeholder="[^"]*搜规则/.test(HTML), "框上没写清这是搜规则的：玩家不知道能搜什么");
    assert.ok(UI_SRC.includes('$("#help-search")'), "ui.js 不再往 #help-search 上画：那颗框打进字也没人读");
    assert.ok(/#help-search"\)\.on\("input"/.test(UI_SRC), "搜索框没接 input：打字不筛，等于摆了个摆设");
    assert.ok(/filterHelp,/.test(UI_SRC), "filterHelp 没导出：别处与测试都进不来");
});

test("🔍 帮助速查：筛的是真页面里的条目，整节没命中就整节藏，清空还回原样", () => {
    const tree = helpTree();
    const real = globalThis.document.getElementById;
    globalThis.document.getElementById = (id) =>
        (id === "modal-help" ? tree.panel : id === "help-hits" ? tree.hits : (tree.bodies[id] || real(id)));
    const hidden = (n) => n.classList.contains("d-none");
    const lisOf = (item) => item.querySelectorAll(".accordion-body li");
    const visibleOf = (item) => lisOf(item).filter((li) => !hidden(li));
    /* 判据按页面原文另算一遍：条目整句里含词，或它头顶的组标题含词，才该留着（用的词都是中文，不必跟着实现 lower-case） */
    const oracle = (term) => tree.lis.forEach((li) => {
        const g = li.parentElement.previousElementSibling;
        const want = li.textContent.includes(term) || (g && g.textContent.includes(term));
        assert.strictEqual(hidden(li), !want, `搜「${term}」：条目「${li.textContent.slice(0, 18)}…」的可见性和页面原文对不上`);
    });
    try {
        /* 启动那一拍（initUi 里的空调用）：只报总数，一节都不许动 */
        const open0 = tree.openIds();
        assert.strictEqual(UI.filterHelp(""), tree.lis.length, "空查询报的条目总数与页面上的 <li> 数对不上");
        assert.match(tree.hits.textContent, /^共 \d+ 条$/, "总数没写成人话：" + tree.hits.textContent);
        assert.ok(tree.lis.every((li) => !hidden(li)), "空查询把条目藏起来了");
        assert.deepStrictEqual(tree.openIds(), open0, "空查询动了手风琴的展开态");

        /* 帮助里真出现过的词：搜到就是得给东西 */
        ["灯", "气力", "共鸣"].forEach((t) => {
            assert.ok(UI.filterHelp(t) > 0, `搜「${t}」一条都没命中：帮助里的原话变了，还是匹配口径漂了？`);
            oracle(t);
        });

        /* 「共鸣」只落在两节里：用它量整节隐藏、组标题隐藏、命中数与自动展开 */
        const n = UI.filterHelp("共鸣");
        assert.strictEqual(tree.items.reduce((a, it) => a + visibleOf(it).length, 0), n,
            "报的命中数与各节真留下的条目数不是一回事");
        assert.match(tree.hits.textContent, /^命中 \d+ 条$/, "命中数没写成人话：" + tree.hits.textContent);
        tree.heads.forEach((h) => assert.strictEqual(hidden(h), h.nextElementSibling.querySelectorAll("li").every(hidden),
            `组标题「${h.textContent}」和它底下条目的可见性不一致：只剩一个光杆标题杵在那儿`));
        tree.items.forEach((item) => assert.strictEqual(hidden(item), visibleOf(item).length === 0,
            `第 ${item.id} 节的可见性和它剩下的条目数对不上`));
        assert.ok(tree.items.some(hidden) && tree.items.some((it) => !hidden(it)),
            "「共鸣」这一刀没把任何一节整节藏起来：整节隐藏那条规则没落地");
        tree.items.forEach((item) => assert.strictEqual(tree.bodies[item.id].classList.contains("show"),
            visibleOf(item).length > 0, `${item.id}：有命中的节没展开，或空节还开着——读数说命中，屏幕上一条也没有`));

        /* 组标题那一路：「家当」只在 h6 里出现、条目正文一条不沾，仍该把整组端出来 */
        const HT = "家当";
        const head = tree.heads.filter((h) => h.textContent.includes(HT))[0];
        assert.strictEqual(tree.lis.filter((li) => li.textContent.includes(HT)).length, 0,
            `「${HT}」现在也写进条目正文了：这条只量组标题那一路的判据得换个词`);
        assert.ok(head, `帮助里没有「${HT}」那一组了：判据没了输入`);
        assert.strictEqual(UI.filterHelp(HT), head.nextElementSibling.querySelectorAll("li").length,
            "搜组标题没把整组端出来：路标词那一路断了");
        oracle(HT);

        /* 清空：条目、组标题、整节、展开态全部还回来 */
        assert.strictEqual(UI.filterHelp(""), tree.lis.length, "清空搜索后条目没还全");
        assert.deepStrictEqual(tree.openIds(), open0, "清空搜索没把手风琴还回原来那一节");
        assert.ok(tree.items.every((it) => !hidden(it)) && tree.heads.every((h) => !hidden(h)), "清空后还有节或组没放回");

        /* 搜空了要给一句人话，不是一个 0 */
        assert.strictEqual(UI.filterHelp("犄角旮旯"), 0, "帮助里没有的词也报命中？");
        assert.match(tree.hits.textContent, /没搜到/, "搜空了没给一句人话：" + tree.hits.textContent);
        assert.ok(!/undefined|NaN/.test(tree.hits.textContent), "读数里漏了 undefined/NaN");
    } finally {
        globalThis.document.getElementById = real;
    }
});

/* ---------- 🔍 搜索 × 手风琴互斥 ----------
   上面那把尺的桩里没有 Bootstrap，「有命中的节必须展开」在桩里永远绿；真页面上 data-bs-parent 只容一节开，
   最后展开的那节把前面有命中的节挤关。这里补一个照 bootstrap@5.3.0 的 js/src/collapse.js 抄的模型，三道闸：
   ① show() 开头 `if (this._isTransitioning || this._isShown()) return`——已经开着的那节再 show 是空操作；
   ② 只有 config.parent 存在才去收兄弟（SELECTOR_ACTIVES = '.collapse.show, .collapse.collapsing'）并逐个 hide()；
   ③ config 在构造那一刻从 data-bs-parent 读死，getOrCreateInstance 命中旧实例就不再读属性——所以光改属性不够。
   过渡当成当场完成，这是宽松下界：真页面那 350ms 里头一个兄弟还在 collapsing 时 show() 整次作废（源第 109 行），
   只会比模型更糟；而 parent 摘掉之后②那一支根本不进，过渡长短与结果无关。 */
function collapseModel(bodies) {
    const reg = new Map();
    class Collapse {
        constructor(elm, config) {
            this._element = elm;
            this._config = Object.assign({ toggle: true, parent: elm.getAttribute("data-bs-parent") }, config || {});
            reg.set(elm, this);
        }
        static getInstance(elm) { return reg.get(elm) || null; }
        static getOrCreateInstance(elm, config) { return this.getInstance(elm) || new this(elm, config); }
        _isShown() { return this._element.classList.contains("show"); }
        _actives() {
            if (!this._config.parent) return [];
            return bodies.filter((b) => b !== this._element
                && (b.classList.contains("show") || b.classList.contains("collapsing")))
                .map((b) => Collapse.getOrCreateInstance(b, { toggle: false }));
        }
        show() {
            if (this._isShown()) return;
            this._actives().forEach((s) => s.hide());
            this._element.classList.add("show");
        }
        hide() { if (this._isShown()) this._element.classList.remove("show"); }
    }
    return Collapse;
}

test("🔍 帮助速查：命中散在几节里时那几节同时开着（真互斥下量），清空只还原来那一节", () => {
    const tree = helpTree();
    const bodies = tree.bodyList;
    assert.ok(bodies.length >= 2 && bodies.every((b) => b.getAttribute("data-bs-parent")),
        "页面上这几节不再共用一道 data-bs-parent：这把尺的输入没了，互斥本身也就不存在了");
    const real = globalThis.document.getElementById;
    globalThis.document.getElementById = (id) =>
        (id === "modal-help" ? tree.panel : id === "help-hits" ? tree.hits : (tree.bodies[id] || real(id)));
    globalThis.bootstrap = { Collapse: collapseModel(bodies) };
    const openIds = tree.openIds;
    const visibleOf = (item) => item.querySelectorAll(".accordion-body li").filter((li) => !li.classList.contains("d-none"));
    /* 判据从页面原文另算一遍：哪些节有命中、各几条——不抄实现报的那个数 */
    const oracle = (term) => {
        const want = tree.items.map((item) => ({
            id: item.id,
            n: item.querySelectorAll(".accordion-body li").filter((li) => {
                const g = li.parentElement.previousElementSibling;
                return li.textContent.includes(term) || (g && g.textContent.includes(term));
            }).length
        }));
        return { total: want.reduce((a, b) => a + b.n, 0), hitIds: want.filter((w) => w.n > 0).map((w) => w.id) };
    };
    try {
        /* helpSearching 是 ui.js 的模块级状态，上一把尺可能停在搜索态：先清干净，再按页面初始态摆好 */
        UI.filterHelp("");
        bodies.forEach((b) => b.classList.toggle("show", b.id === tree.defaultOpen()));
        const before = openIds();
        assert.strictEqual(before.length, 1, "起点不止一节开着：这把尺量的是「还回原来那一节」");
        /* 真页面上 openHelp 展开默认那一节时已经建过实例，parent 在那一刻从属性读死：
           桩里也得先有这一个，否则「光摘属性、不顶掉旧实例」那种改法在这里量不到 */
        globalThis.bootstrap.Collapse.getOrCreateInstance(tree.bodies[before[0]], { toggle: false });
        /* 候选词现挑：命中落在两节以上才量得到互斥。帮助改一句判据跟着走，挑不出就当场红而不是假绿 */
        const multi = ["灯", "共鸣", "碎片", "行囊", "战斗", "气力"]
            .map((t) => Object.assign({ t }, oracle(t))).filter((x) => x.hitIds.length >= 2);
        assert.ok(multi.length, "候选词现在都只落在一节里：量不到互斥，这把尺得换判据");
        multi.forEach(({ t, total, hitIds }) => {
            assert.strictEqual(UI.filterHelp(t), total, `搜「${t}」报的命中数与页面原文对不上`);
            assert.deepStrictEqual(openIds().slice().sort(), hitIds.slice().sort(),
                `搜「${t}」：有命中的 ${hitIds.length} 节没同时开着（现开 ${openIds().join(",") || "无一节"}）`);
            /* 玩家真看得见的那几节里的条目数，必须就是读数报的那个数 */
            const onScreen = tree.items.filter((it) => tree.bodies[it.id].classList.contains("show"))
                .reduce((a, it) => a + visibleOf(it).length, 0);
            assert.strictEqual(onScreen, total,
                `搜「${t}」：读数说 ${total} 条，摊开的那几节里真只有 ${onScreen} 条——报了你却找不到`);
            assert.ok(bodies.every((b) => !b.getAttribute("data-bs-parent")),
                `搜「${t}」期间互斥没摘掉：玩家点一下节标题就又把别的命中节挤关`);
        });
        UI.filterHelp("");
        assert.deepStrictEqual(openIds(), before, "清空搜索没把手风琴还回原来那一节");
        assert.ok(bodies.every((b) => b.getAttribute("data-bs-parent") === "#help-accordion"),
            "清空后互斥没装回去：平时点节标题不再只开一节");
        assert.ok(tree.lis.every((li) => !li.classList.contains("d-none")), "清空后还有条目藏着");
        /* 清空之后走玩家那一手（openHelp 跳节，点节标题与分态跳转都经它）：手风琴真只开一节。
           这一条同时是模型的牙——模型若空转，或者实例里缓存的 parent 还是搜索期那一份，都会红 */
        const second = bodies.filter((b) => b.id !== before[0])[0];
        UI.openHelp(second.id);
        assert.deepStrictEqual(openIds(), [second.id],
            "清空搜索后跳节没把别的节挤关：平时那道互斥没装回来（或实例里缓存的 parent 还是搜索期那一份）");
    } finally {
        UI.filterHelp("");
        globalThis.document.getElementById = real;
        delete globalThis.bootstrap;
    }
});

/* ---------- 🔍 搜到折起来的那句 ----------
   条目瘦身的代价：一句实话被折进「📜 来由与细节」之后，搜索仍按 <li> 整句算命中，
   可玩家看见的只有那行瘦的——"报了你却找不到"。这一把尺先从 index.html 现拆出一句
   「只在折起来的内容里、脸上没有」的话（判据不抄清单），再量它搜得到时那块必须自己摊开、关键词一空必须合回去。 */
test("🔍 帮助速查：只写在「📜 来由」里的那句被搜到，那块自己摊开；清空即合回", () => {
    /* 归一化口径必须和 helpTree 拆桩时那一个字节不差，否则"脸上没有、折里有"这句话在桩里也搜不到 */
    const strip = (h) => h.replace(/<[^>]+>/g, "").replace(/&\w+;/g, " ").replace(/\s+/g, " ").trim();
    const face = strip(HELP.replace(/<details[\s\S]*?<\/details>/g, ""));
    const words = [...HELP.matchAll(/<details class="help-lore"><summary>[\s\S]*?<\/summary>([\s\S]*?)<\/details>/g)]
        .map((m) => strip(m[1])).flatMap((t) => t.split(/[。；]/))
        .map((s) => (s.match(/[^ ]{6,16}/) || [])[0]).filter((w) => w && !/[\uD800-\uDFFF]/.test(w));
    const term = words.filter((w) => face.indexOf(w) < 0)[0];
    assert.ok(term, "折起来的那一堆里找不出「只在📜里、脸上没有」的话：要么折叠全摊在脸上，要么这把尺要换判据");
    const tree = helpTree();
    const real = globalThis.document.getElementById;
    globalThis.document.getElementById = (id) =>
        (id === "modal-help" ? tree.panel : id === "help-hits" ? tree.hits : (tree.bodies[id] || real(id)));
    const opened = () => tree.details.filter((d) => d.open);
    try {
        assert.ok(tree.details.length >= 20, `帮助里的折叠块只剩 ${tree.details.length} 块：瘦身那几刀没落地，下面量不到东西`);
        assert.strictEqual(opened().length, 0, "还没搜就有折叠块摊着：这一把尺的起点不干净");
        assert.ok(UI.filterHelp(term) > 0, `搜「${term}」零命中：这句话其实不在帮助里，判据得重找`);
        tree.lis.forEach((li) => li.details.forEach((d) => assert.strictEqual(!!d.open,
            !li.classList.contains("d-none") && d.textContent.includes(term),
            `条目「${li.textContent.slice(0, 16)}…」里有一块的摊开态和原文对不上`)));
        assert.ok(opened().length > 0, `搜「${term}」：那句只写在📜里，那块却没摊开——命中数报了，屏幕上却找不到`);
        UI.filterHelp("");
        assert.strictEqual(opened().length, 0, "清空关键词后折叠块没合回去：脸上那几行又胖回去了");
        assert.ok(tree.lis.every((li) => !li.classList.contains("d-none")), "清空后还有条目藏着");
    } finally {
        globalThis.document.getElementById = real;
    }
});

/* 桩里没有真 DOM：initUi 一启动就会调 filterHelp("")，那种页面上必须交白卷而不是炸 */
test("🔍 帮助速查落在残缺 DOM 上不炸（桩里只有 classList，没有 querySelectorAll）", () => {
    assert.strictEqual(UI.filterHelp(""), 0, "普通桩上的空调用没交白卷：initUi 会跟着一起崩");
    assert.strictEqual(UI.filterHelp("灯"), 0, "普通桩上的有词调用没交白卷");
});

/* 🧬 AI 模板 chip 的 hover（文案审计二-3）：从前把整条 tp.text（35~70 字）塞进 title，一条悬浮三行读不完。
   判据不拿正则猜源码：把 ui.js 里 preview 那段真函数与那枚 chip 的模板字面量抽出来**当场跑**，
   喂 cardimport.js 的真表——改字面、改截断宽度、改回整条，这里都量得到（抽源码跑＝本仓库既有口径） */
test("🧬 AI 模板 chip：hover 一行读完，预览取那条需求的头一个短句", () => {
    require(path.join(__dirname, "../js/core/cardimport.js"));      /* 真表住在契约层 */
    const TPL = globalThis.CardImport.TEMPLATES;
    assert.ok(Array.isArray(TPL) && TPL.length >= 8, "契约层 TEMPLATES 读不到，判据失去输入");

    const fnAt = UI_SRC.indexOf("const preview = (text) => {");
    assert.ok(fnAt >= 0, "ui.js 里没有 preview 截断函数：hover 又改成整条印需求了？");
    const fnEnd = UI_SRC.indexOf("};", fnAt);
    /* 抽的是箭头函数本体，不带 `const preview = ` 那半句声明——否则 new Function 收到的是 "return const …" */
    const preview = new Function("return " + UI_SRC.slice(UI_SRC.indexOf("(text) => {", fnAt), fnEnd + 1))();

    const litAt = UI_SRC.indexOf("`<button class=\"btn btn-outline-info btn-sm ai-tpl\"");
    assert.ok(litAt >= 0, "没找到模板 chip 那段字面量");
    const lit = UI_SRC.slice(litAt + 1, UI_SRC.indexOf("`", litAt + 1));
    const renderChip = new Function("U", "tp", "preview", "return `" + lit + "`;");
    const esc = globalThis.GameUtil.escapeHtml;

    TPL.forEach((tp) => {
        const html = renderChip({ escapeHtml: esc }, tp, preview);
        const title = (/title="([^"]*)"/.exec(html) || [])[1];
        assert.ok(title, `${tp.id} 的 chip 没渲染出 title`);
        const cp = [...title].length;
        assert.ok(!/[\r\n]/.test(title), `${tp.id} 的 title 里有换行：原生悬浮不折行`);
        assert.ok(!/\*\*/.test(title), `${tp.id} 的 title 还留着裸星号（原生 title 不解析 markdown）`);
        assert.ok(cp <= 48, `${tp.id} 的 title 渲染后 ${cp} 字，超出一行预算：${title}`);
        assert.ok(title.includes(esc(tp.label)), `title 把 chip 的名字丢了：${title}`);
        assert.ok(title.includes(preview(tp.text)), `title 里没有那条需求的预览：${title}`);
        assert.strictEqual(preview(tp.text), String(tp.text).split(/[：，]/)[0].trim().slice(0, 14)
            + (String(tp.text).split(/[：，]/)[0].trim().length > 14 ? "…" : ""),
            `预览截得不对：${tp.id}`);
    });
    /* 反向刀：把整条需求塞回去（= 审计要治的那一手）必须红——最长一条 70 字 */
    const longest = TPL.map((tp) => [...tp.text].length).sort((a, b) => b - a)[0];
    assert.ok(longest > 48, `契约里最长的需求才 ${longest} 字，这条预算量不到整条塞回来的情形`);
    /* 截断阀本身也量一刀：今天八条需求的头一个短句都不到 14 字，所以光靠上面那条量不到"把阀拧开"。
       喂一条超长的假需求给**抽出来的真 preview**（不是照抄它的规则），要求它自己收住 */
    assert.ok([...preview("一张".repeat(40) + "：后半句")].length <= 15,
        "preview 的截断阀失效：将来加一条长需求，hover 就又长回三行");
});

/* ---------- 委托二（路引）与过所：正文齐备 + 接线齐备 ---------- */
const TALK_SRC = fs.readFileSync(path.join(__dirname, "../js/map/npctalk.js"), "utf8");
const SAVE_SRC = fs.readFileSync(path.join(__dirname, "../js/save.js"), "utf8");
const BATTLE_SRC = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
const MAPDATA = require(path.join(__dirname, "../js/map/mapdata.js"));   /* 纯数据模块，无 DOM：护栏要读它导出的表，而不是拿正则猜源码 */
const ZIDS = ["rat", "ox", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig", "tiger", "dragon"];

test("委托二：十二界村民各有自己的知会与复命正文，且互相不重样", () => {
    const block = TALK_SRC.slice(TALK_SRC.indexOf("const NPCS = {"), TALK_SRC.indexOf("let box = null"));
    assert.ok(block.length > 1000, "没截到 NPCS 数据块");
    const passes = [], reports = [];
    ZIDS.forEach((zid) => {
        const from = block.indexOf(`        ${zid}: { name:`);
        assert.ok(from >= 0, `${zid} 界没有村民`);
        const next = ZIDS.map((z) => block.indexOf(`        ${z}: { name:`)).filter((i) => i > from);
        const seg = block.slice(from, next.length ? Math.min.apply(null, next) : block.length);
        const passEnd = seg.indexOf("report: [") > 0 ? seg.indexOf("report: [") : seg.indexOf("] }");
        const pass = seg.slice(seg.indexOf("pass: ["), passEnd);
        assert.ok(pass.length > 12, `${zid} 界缺委托二的知会正文（pass）`);
        passes.push(pass);
        if (zid === "dragon") return;
        const rep = seg.slice(seg.indexOf("report: ["), seg.lastIndexOf("] }"));
        assert.ok(rep.length > 12, `${zid} 界缺复命换路引的正文（report）`);
        reports.push(rep);
    });
    assert.strictEqual(new Set(passes).size, 12, "知会正文存在跨界重复（十二界读起来一句话）");
    assert.strictEqual(new Set(reports).size, 11, "复命正文存在跨界重复");
});

test("复命开图的接线：游标只有掌柜那一个入口，存档认得新字段，过所不吃本界结界", () => {
    assert.ok(/function advanceChapter\(\)/.test(MAP_SRC), "advanceChapter 没定义");
    assert.ok(/advanceChapter, chapterLeadersFallen,/.test(MAP_SRC), "advanceChapter 没导出，npctalk 拿不到");
    assert.ok(/GameMap\.advanceChapter && root\.GameMap\.advanceChapter\(\)/.test(TALK_SRC),
        "委托二的复命没真的调用开图，玩家说完话原地不动");
    /* 王不守门之后，任何「击败王自动推章」的旁路都会让委托二变成摆设 */
    const dFrom = BATTLE_SRC.indexOf("function handleEnemyDefeat"), dTo = BATTLE_SRC.indexOf("function rollCardDrop");
    assert.ok(dFrom > 0 && dTo > dFrom, "找不到 handleEnemyDefeat→rollCardDrop 这段的边界，护栏会空转");
    const defeat = BATTLE_SRC.slice(dFrom, dTo);
    assert.ok(!/advanceChapterIndex\(/.test(defeat), "战斗收束里还偷偷推章：掌柜的路引成了橡皮图章");
    assert.ok(!/GAME\.chapterIndex\s*=/.test(defeat), "战斗层里还有第二处写游标的地方");
    /* 过所借的是 king 档：本界结界的重算与拦截都必须绕开他 */
    assert.ok(/if \(e\.tier === "king" && !e\.exiledKing\) e\.locked = !kingOpen;/.test(MAP_SRC),
        "refreshEntities 会把手里的过所王重新锁住");
    assert.ok(/ctx\.exiledKing/.test(BATTLE_SRC), "战斗层没看过所标记：本界领袖会把他拦死");
    /* 新字段必须进存档白名单，否则读档时被静默清零（sanitizeMapState 是重建式消毒） */
    assert.ok(/tierKills,/.test(SAVE_SRC), "tierKills 没进 mapState 白名单：猎尽的档读档后又能刷");
    assert.ok(/passQuest:/.test(SAVE_SRC), "passQuest 没进 mapState 白名单：复命过的界读档后要重新跑腿");
    assert.ok(/chapterIndex:/.test(SAVE_SRC) && /chapterIndex =/.test(SAVE_SRC), "章节游标没成对入档/读档");
    assert.ok(/wanderingKing:/.test(SAVE_SRC) && /wanderingKing =/.test(SAVE_SRC), "过所欠账没成对入档/读档：F5 能赖账");
});

/* 🕯 过所那枚「听他说完」：接线逐条对撞，回合数只许有一处真源，存档字段一个都不许新加 */
test("🕯「听他说完」的接线：收招闸在预告口、让路判在回合号自增前、结算不碰四本账、零新存档字段", () => {
    const STORY = fs.readFileSync(path.join(__dirname, "../story.js"), "utf8");
    const MAIN = fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8");
    const STATE = fs.readFileSync(path.join(__dirname, "../js/core/state.js"), "utf8");

    /* 收招闸挂在 planEnemyIntent 上：读条（peek）与出手（resolve）都从这一个口子取预告，
       写在别处就必然一头骗人——画的是技能、落的是普攻，或反过来 */
    const pFrom = BATTLE_SRC.indexOf("function planEnemyIntent");
    const pTo = BATTLE_SRC.indexOf("function resolveEnemyIntent");
    assert.ok(pFrom > 0 && pTo > pFrom, "找不到 planEnemyIntent→resolveEnemyIntent 的边界，护栏会空转");
    assert.ok(/_hearOnly/.test(BATTLE_SRC.slice(pFrom, pTo)), "收招闸没落在预告口上");
    const vFrom = BATTLE_SRC.indexOf("function intentStillValid");
    assert.ok(/_hearOnly/.test(BATTLE_SRC.slice(vFrom, BATTLE_SRC.indexOf("function resolveEnemyIntent", vFrom))),
        "普攻预告的复验不认识收招：下一回合就会被自己的闸作废");

    /* 让路判点必须卡在 GAME.turn++ 之前：晚一拍多站一整个回合，早一拍他最后那一下白挨 */
    const at = BATTLE_SRC.indexOf("GAME.hearRounds > 0 && GAME.turn >= GAME.hearRounds");
    assert.ok(at > 0, "敌方回合里没有让路判点");
    assert.ok(BATTLE_SRC.indexOf("GAME.turn++;", at) > at, "让路判点跑到回合号自增之后了");

    /* 让路那一支的账：欠账照杀掉他那一行结清，四本账（经验/击杀/信物/阵亡名册）一律不碰，
       也不走战败惩罚、不开重开闸 */
    const hFrom = BATTLE_SRC.indexOf('} else if (cause === "heard") {');
    assert.ok(hFrom > 0, "endBattle 里没有 heard 这一支结算");
    const heard = BATTLE_SRC.slice(hFrom, BATTLE_SRC.indexOf("} else {", hFrom));
    assert.ok(/GAME\.wanderingKing = null/.test(heard), "让路没结清欠账：🚩 点位会一直堵在路上");
    ["gainExp(", "deadUniques.push", "addStat(", "applyDefeatPenalty", "offerCardReward", "canRestart = true"]
        .forEach((forbidden) => assert.ok(!heard.includes(forbidden), `让路结算里混进了 ${forbidden}`));
    assert.ok(/applyItemReward[^\n]*HEAR_REWARD/.test(heard), "那份补给没走现成的 applyItemReward 口");
    assert.ok(/onExileHeard/.test(heard), "让路没接上那一界的让路正文");

    /* 地图侧：让路不是战败，不许把人弹回安全格、也不许重新 fog */
    assert.ok(/cause !== "heard"/.test(MAP_SRC), "onBattleResolved 把让路当战败处理了");

    /* 接缝与真源：按钮 → hook → markHearExile，回合数只有 hearRoundsOf 一处算得出 */
    assert.ok(/hearExile:[\s\S]{0,80}markHearExile/.test(MAIN), "剧情卡那枚按钮没接到战斗层");
    assert.strictEqual((STORY.match(/heard:/g) || []).length, 11, "让路正文该有十一章（辰龙是终章，没有下一界可让）");
    assert.strictEqual((STORY.match(/function hearRoundsOf/g) || []).length, 1, "回合数有了第二处定义");
    assert.ok(!/rounds:\s*\d/.test(STORY), "回合数被写死在第二处：" + (STORY.match(/rounds:\s*\d/) || [""])[0]);
    assert.ok(/HEAR_ROUNDS_MIN = 2, HEAR_ROUNDS_MAX = 5/.test(STORY), "那把尺的带子被挪过：2..5 是与可行性尺一起定的");

    /* 🚩 todo #3 拦路那一幕那句「图上的账」：三个数（本章击杀／已清点位／走亮几成）只许有一个读点，
       而且是**现读**——抄进 EXILE_STORIES 或 story 侧自养一本账，红的是下面这两条。
       ⚠️ 它只加在 enc 幕播放时的文本组装处，一段 heard 正文都没动：段数就是上面那把 2..5 的尺的原料。 */
    assert.strictEqual((STORY.match(/function exileTallyLine\(/g) || []).length, 1, "「图上的账」那句的拼装有了第二处定义");
    assert.strictEqual((STORY.match(/mapTally\(\)/g) || []).length, 1, "脚下那张图的读数有了第二个读点：story 侧抄了第二本账");
    assert.ok(/_exile_enc\$\/\.test\(nodeId\)/.test(STORY),
        "那句账没落在 enc 幕的组装口上：写在别处就会跟着分页/重播多念一遍");
    assert.ok(/mapTally,/.test(MAP_SRC) && /function mapTally\(\)/.test(MAP_SRC), "mapTally 没从 GameMap 导出：story 只能自己摸第二本账");
    assert.ok(/window\.GameMap\.mapTally/.test(STORY) && !/window\.GameMap\.state/.test(STORY),
        "story 侧绕开 mapTally 直接摸地图状态：那是第二本账的写法");

    /* 零新存档字段：本场账只在 state.js 挂个名，存档白名单里不许出现它（欠账靠 wanderingKing 结清） */
    assert.ok(/hearRounds: 0/.test(STATE), "hearRounds 没在状态里声明成运行时字段");
    assert.ok(!/hearRounds/.test(SAVE_SRC), "让路的回合账进了存档：它该是一场一场的账");
});

test("⚡ 碾压秒杀与委托一变体：新字段都进了各自的白名单，开关默认关", () => {
    const UI_SRC = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    const MAP_SRC2 = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    /* 名册漏出档 payload 或读取端＝读档后被静默清零，「打过一次」的记忆每刷新一次失忆一次 */
    assert.ok(/defeatedNormal:/.test(SAVE_SRC) && /defeatedNormal =/.test(SAVE_SRC), "碾压名册没成对入档/读档");
    /* `\r?\n` 不是洁癖：本目录在 OneDrive 上、又被 Windows 侧编辑器/脚本摸过，
       一旦哪个工具把 save.js 归一成 CRLF，裸 `.*\n.*` 里的 `.` 停不住 `\r`，这条会凭空变红
       （2026-10-16 变异测试里真撞过一次——不是语义坏，是行尾被改写）。 */
    assert.ok(/questKind:[^\n]*\r?\n[^\n]*herbQuest:/.test(SAVE_SRC), "委托一形态/采药进度没进 mapState 白名单：读档即退回斩妖口径");
    /* 设置项漏进 uiOpts 布尔白名单＝勾了不记忆；默认值必须是关 */
    assert.ok(/crush: false/.test(UI_SRC), "碾压秒杀默认值不是关");
    assert.ok(/"crush"/.test(UI_SRC), "crush 没进设置记忆的白名单：勾选刷新即忘");
    assert.ok(/id="opt-crush"[^>]*>/.test(fs.readFileSync(path.join(__dirname, "../index.html"), "utf8")), "设置面板没有碾压秒杀开关");
    /* 秒杀账必须走同一份收束件：另写一套抹格子逻辑是隐性 bug 的温床 */
    assert.ok(/function canCrush\(/.test(MAP_SRC2) && /resolveCrush\(e, ts, terrainCarry\(ts\)\)/.test(MAP_SRC2),
        "碾压判定/结算没接进接触链路，或没带走脚下地形");
    assert.ok(!/st\.kills\+\+[\s\S]{0,2000}resolveCrush/.test(MAP_SRC2), "秒杀路径不许碰委托击杀计数");
    assert.ok(/questKind === "herb"/.test(MAP_SRC2), "地图侧没按委托形态分流进度读数");
});

test("🏺 与 🐾 委托一两副新面孔的接线：话皮在册且不带方位词，四形态各有账本，埋点在图上不发信号", () => {
    const MD = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    /* 整张话皮表读出来查（注释里的字也算）：这里禁的是"这一族的那半句"里冒出方位词 */
    const tableOf = (name) => {
        const m = new RegExp("const " + name + " = \\{([\\s\\S]*?)\\n    \\};").exec(MD);
        assert.ok(m, `${name} 这张话皮表不在册：村民那道题印不出句子，闸门会一直关门——但别把表删了当"实现了"`);
        return m[1];
    };
    /* "东西"是名词（俺埋了一样东西），不是方位——摘掉再查单字 */
    const noBearing = (s) => !/[东南西北]/.test(String(s).replace(/东西/g, ""));
    const digT = tableOf("DIG_FRAME"), beastT = tableOf("BEAST_ERRAND");
    assert.ok(noBearing(digT) && noBearing(beastT),
        "题面里出现了方位词：这套口径给的是地形特征＋实距，玩家算的是「哪一格最远」，不是「往哪边走」");
    ["{where}", "{cands}", "{steps}"].forEach((p) => assert.ok(digT.indexOf(p) !== -1,
        `埋物题面少占了 ${p}：话皮喂不齐，玩家拿到的是半截带花括号的话`));
    ["{label}", "{steps}"].forEach((p) => assert.ok(beastT.indexOf(p) !== -1, `寻兽题面少占了 ${p}：同上`));

    /* 两把尺不许分家：mapdata 的 DIG 名册与 gamemap 的 DIG_FAMS 必须是同一批族 */
    const famsTable = (MD.match(/\n        (\w+): \{ where:/g) || []).map((s) => /(\w+):/.exec(s.trim())[1]);
    const famsCode = (MAP_SRC.match(/const DIG_FAMS = \[([^\]]*)\]/) || [])[1];
    assert.ok(famsTable.length && famsCode, "DIG 名册或 DIG_FAMS 读不到了：一边改了族名，另一边会静默不排这一形态");
    assert.deepStrictEqual(new Set(famsCode.match(/"\w+"/g).map((s) => s.replace(/"/g, ""))), new Set(famsTable),
        "mapdata 的 DIG 族名册与 gamemap 的 DIG_FAMS 不是同一批：多出来的那族没人出题，少了的那族印得出话却埋不下去");

    /* 四形态各有自己的账本：漏进白名单＝读档即退回斩妖口径 */
    assert.ok(/"herb", "dig", "beast"/.test(SAVE_SRC), "mapState 白名单里的形态名单没跟上四副面孔");
    assert.ok(/errand:/.test(SAVE_SRC), "errand 没进 mapState 白名单：挖着／蹲着那一下刷新即忘，村民再问一遍");
    assert.ok(/b\.kind === "buried"/.test(SAVE_SRC), "bonus 复原名单不认埋物记录：接单那一刻定死的答案格会被静默丢掉");

    /* npctalk 只许问闸门，不许自己再算一遍题 */
    assert.ok(/gm\.digReady/.test(TALK_SRC) && /gm\.quarryReady/.test(TALK_SRC),
        "村民开口前没问那两枚可解性闸门：解不开的那片山野也会排出一张交不了的单");
    assert.ok(!/cleanGrass|digCandidates|stepsFromSpawn|pickBuried/.test(TALK_SRC),
        "npctalk 自己重算了一遍题：那是第二把尺，村民说的会和地上埋的分家");

    /* HUD 分流四副面孔（旧口径只有 herb 一支） */
    assert.ok(/questKind === "dig"/.test(MAP_SRC) && /questKind === "beast"/.test(MAP_SRC),
        "HUD 还只念砍与跑腿那两本的账：接到 🏺／🐾 的人头顶 ❗ 会一直亮着");

    /* 埋点在图上不发信号：主图只有走近才看得出来的一圈土色，小地图一个点都不给 */
    assert.ok(/if \(e\.kind === "buried"\) return;/.test(MAP_SRC),
        "埋点在小地图上仍然发亮：隔着半张图指答案，「找物」这一手就成了「跟着箭头走」");
    const viewEmoji = /buried: \{ emoji: "(\S+?)"/.exec(MAP_SRC);
    const tableEmoji = /BURIED = \{ emoji: "(\S+?)"/.exec(MD);
    assert.ok(viewEmoji && tableEmoji && viewEmoji[1] === tableEmoji[1],
        `埋物的脸在两处各写一份还对不上（图上 ${viewEmoji && viewEmoji[1]}／表里 ${tableEmoji && tableEmoji[1]}）：HUD 念的名字与地上那枚不是同一件`);
});

test("帮助文案交代了 ⚡ 碾压秒杀与委托一的四副面孔", () => {
    assert.ok(/碾压秒杀/.test(HELP) && /斩杀过一次/.test(HELP), "碾压秒杀没写进帮助");
    assert.ok(/不计入本章击杀/.test(HELP), "没写明秒杀刷不了委托——玩家会拿它代打斩妖差事");
    assert.ok(/采满 3 标本界物产/.test(HELP), "委托一的采集变体没写进帮助");
    assert.ok(!/采满 3 株药草/.test(HELP), "帮助还承诺处处都叫药草——物产已按界换脸");
    /* 2026-10-14 起委托一共有四副面孔（斩妖／采药／🏺 挖埋物／🐾 寻兽）。
       帮助必须把后两副各自的"交账那一手长什么样"讲出来，还要讲清它们不是必出——
       只写名字不写怎么交，玩家接到单子还是会站在原地等一个箭头。 */
    assert.ok(/委托一有四副面孔/.test(HELP), "帮助还在说「两种差事」：接到 🏺 或 🐾 的人会以为自己中了隐藏题");
    assert.ok(/最远的那一处/.test(HELP) && /没有一个方位词/.test(HELP),
        "🏺 那一副的题眼没写清（玩家算的是「哪一格最远」，不是「往哪边走」）");
    assert.ok(/站住三秒/.test(HELP) && /不新开按键/.test(HELP),
        "🐾 那一副的交法没写清：它借的还是蹲看那一手，不该让人去找一个新按键");
    assert.ok(/不会交给你一张做不了的单/.test(HELP), "没写明后两副要这一片山野真做得成——玩家会怀疑村民漏了单子");
    assert.ok(/镇洞妖/.test(HELP) && /打赢它才结清/.test(HELP), "妖洞改成镇洞妖把守没写进帮助（旧口径是点一下就有）");
    /* 🐕 2026-10-21 起那句改成了「多数界…＋唯一例外」这个形状（todo #15：戌狗的石封后面是一段话）。
       只钉上面那两个字的话，文案被抹平回「每一界都打一场」也不会红——所以正反对着钉：
       例外要写明是哪一界、封里站的是什么，而「多数界」那三个字不许消失（那才是十一界的口径）。 */
    assert.ok(/多数界那头镇洞妖就堵在洞口/.test(HELP), "帮助又写成「每一界都站镇洞妖」：十一界与戌狗两套口径混成一句");
    assert.ok(/唯一的例外是戌狗/.test(HELP) && /封里不站妖，站着一段话/.test(HELP),
        "戌狗那一界的免战例外没写进帮助：玩家会在那道门前等一场永远不会来的仗");
    assert.ok(/图上的账/.test(HELP) && /现读自脚下这张图/.test(HELP),
        "🚩 拦路那一幕那句「图上的账」没写进帮助（三个数现读、雾关着少那一截、念完照样让路）");
    assert.ok(/抗瘴/.test(HELP) && /×0\.3/.test(HELP) && /40 秒/.test(HELP), "持续减伤档（抗瘴）没写进帮助");
    assert.ok(/亮线/.test(HELP) && /亮框/.test(HELP), "地段在画面上的可见性画法没交代（底色之外还有边界亮线与脚下框）");
});

test("帮助文案写清了新章规：只看太弱、分档限量、复命换路引、过所抵押", () => {
    assert.ok(/只看你太弱，不看你太强/.test(HELP), "等级门槛还写着「你太强不接战」的老口径");
    assert.ok(!/回老地图刷前期小怪这条路是堵住的/.test(HELP), "帮助还在承诺一条已经拆掉的路");
    /* 分档限量：四组数字全部从 gamemap 那张表**现拼**（与 §1.40 界兽只数同一族做法）——
       改了表没改帮助，红的是这一条；帮助里再写死「每一界就一个数」那种旧句式，负断言拦下。
       2026-10-04 起这张表按图幅档位给，所以「常规界／宽界／障带界／终章」四组必须一组都对不上才叫过。 */
    const quotaRow = (k) => {
        const m = MAP_SRC.match(new RegExp(k + ":\\s*\\{\\s*normal:\\s*(\\d+),\\s*demon:\\s*(\\d+),\\s*captain:\\s*(\\d+)\\s*\\}"));
        assert.ok(m, `gamemap 的 ROAM_QUOTA 里读不到 ${k} 那一行：帮助那句没法现推`);
        return `${m[1]}／${m[2]}／${m[3]}`;
    };
    const qDef = quotaRow("DEFAULT"), qWide = quotaRow("WIDE"), qGate = quotaRow("GATE"), qColoss = quotaRow("COLOSS");
    assert.ok(HELP.includes(`常规界 ${qDef}，比默认宽一档的界 ${qWide}，再宽一档的界 ${qGate}，终章 ${qColoss}`),
        `帮助那句分档限量没跟着表走（现读 常规 ${qDef}／宽一档 ${qWide}／再宽 ${qGate}／终章 ${qColoss}）`);
    assert.strictEqual(quotaRow("SMALL"), qDef,
        "SMALL 那一档被单独改过了：帮助那句「常规界」以偏概全，得连小图那一界一起重写");
    assert.ok(!/终身限量：普通小妖 \d+ 只/.test(HELP), "帮助又写回「每一界就一个数」那一版口径");
    /* 图上同时站着几只：这句也得从配点表现推（野怪三档走 MOB_SCALE，不是 SIZE_SCALE） */
    const dm = globalThis.GameMapData.budgetFor("dragon");
    assert.ok(HELP.includes(`终章那界一开局就站着 ${dm.normal + dm.demon + dm.captain} 只`),
        `帮助那句「站着几只」没跟配点（现读 ${dm.normal}/${dm.demon}/${dm.captain}＝${dm.normal + dm.demon + dm.captain} 只）`);
    assert.ok(/复命换路引/.test(HELP) && /过所/.test(HELP), "复命开路与过所抵押没写进帮助");
    assert.ok(/不再自动推进下一章/.test(HELP), "还留着「击败王即推进下一章」的旧承诺");
    assert.ok(/🚩/.test(HELP), "图例没认领过所这个新图标");
    /* 🕯 第二条结法也要有名字：帮助与说明都得认领「听他说完」，那句 2~5 还得与 story.js 的两个
       档位常量互量——改了档位不改文案，玩家就按旧数字站着挨打 */
    const HEAR_STORY = fs.readFileSync(path.join(__dirname, "../story.js"), "utf8");
    const band = HEAR_STORY.match(/HEAR_ROUNDS_MIN = (\d+), HEAR_ROUNDS_MAX = (\d+)/);
    assert.ok(band, "story.js 里那两个档位常量换了写法，帮助那句数字没法现推");
    const bandText = `${band[1]}~${band[2]} 回合`;
    assert.ok(HELP.includes("听他说完") && HELP.includes(bandText), `帮助没认领「听他说完」，或那句回合数不是现读的 ${bandText}`);
    assert.ok(GUIDE.includes("听他说完") && GUIDE.includes(bandText), `游戏说明同理（要出现 ${bandText}）`);
    assert.ok(/王面前不许逃/.test(HELP), "帮助没说明听完那一场照样不许逃");
});

test("🎯 怪口与限量的静态护栏：两把尺各管各的，读点只有一个，档位不许漏登记", () => {
    /* 这一族的事故形状有两种：① 拿一把尺去量两件不同的事（野怪跟着 SIZE_SCALE＝越大越稀）；
       ② 表分档了而读点还在按旧的一维表读（`ROAM_QUOTA[tier]` 会变成 undefined，限流静默失效）。
       所以这里钉的是**接线**，不是数值——数值归 map「🎯 怪口尺」与 map-engine「🎯 图上站着的野怪吃不掉额度」。 */
    const MD = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const GD = globalThis.GameMapData;

    /* ① MOB_SCALE：五档齐全、小界不跟着变密、大图单调递增 */
    const SIZES = ["SMALL", "DEFAULT", "WIDE", "GATE", "COLOSS"];
    SIZES.forEach((k) => {
        assert.ok(k in GD.MOB_SCALE, `MOB_SCALE 少登记了 ${k} 档：那一界的野怪会静默回落到 DEFAULT 系数`);
    });
    assert.strictEqual(GD.MOB_SCALE.SMALL, 1, "SMALL 不再是 1：子鼠跟着变密，那句「新手期不拿变体吓人」得重议");
    assert.strictEqual(GD.MOB_SCALE.DEFAULT, 1, "DEFAULT 不再是 1：那五张常规界的落点与实体 id 会跟着重洗，代价口径变了");
    assert.ok(GD.MOB_SCALE.WIDE > 1 && GD.MOB_SCALE.GATE > GD.MOB_SCALE.WIDE && GD.MOB_SCALE.COLOSS > GD.MOB_SCALE.GATE,
        "野怪系数没有随图幅单调放开：大图那一族仍然越大会越稀");

    /* ② 两把尺各管各的：野怪三行走 growMob，其余各族仍走 grow（整把替换＝补给跟着重洗，账不是这一批的） */
    assert.ok(/normal: growMob\(base\.normal\), demon: growMob\(base\.demon\), captain: growMob\(base\.captain\)/.test(MD),
        "budgetFor 的野怪三行不再走 MOB_SCALE：那一族又回到边长尺度，大图重新变空");
    assert.ok(/chest: grow\(base\.chest\), shrine: grow\(base\.shrine\)/.test(MD)
        && /lamp: Math\.min\(LAMP_CAP, grow\(base\.lamp\)\)/.test(MD),
        "grow 被 growMob 整体替换了：宝箱／篝火／灯的落点跟着重洗，可这批只该动野怪");
    assert.ok(/const m = Math\.max\(1, mobScaleOf\(zid\)\);/.test(MD),
        "野怪系数没有下限 1：某档写成小数会把大图界配点砍到比基准还少（那句「只增不减」作废）");
    /* 章表里出现的每一档都得在两把尺里登记（新增档位而漏一行＝那一界静默回落） */
    Object.keys(GD.CHAPTER_SIZE).forEach((zid) => {
        assert.ok(GD.MOB_SCALE[GD.CHAPTER_SIZE[zid]] !== undefined,
            `${zid} 站在 ${GD.CHAPTER_SIZE[zid]} 档，而 MOB_SCALE 没有那一行`);
    });

    /* ③ 额度的读点只有一个：这张表除了定义与 roamQuota 那一个函数体，别处一次都不许提到它。
       （只数 `ROAM_QUOTA[` 这种写法是不够的——HUD 若退回 `Object.keys(ROAM_QUOTA)` 就没有方括号，
       而那一处恰好是最要命的：分档之后它读到的仍是常规界那几个数）
       2026-10-21 起读点是个多行函数（额度要吸收 🎲 摇动），所以先把那一段整体摘掉再数 */
    const rqRead = /const roamQuota = \(zid\) => \{[\s\S]*?\n    \};/.exec(MAP_SRC);
    assert.ok(rqRead, "roamQuota 不再是那个多行读点：摇动让档那一手（见函数体里那句 Math.max(0, …）没了落脚处");
    /* 🎲 读点必须同时问两把配点：摇过的那一份与基准，两者的正差就是让出去的一档。
       谁把它改回直读表（或干脆减掉那一行），D-1 的耦合就断在「图上多了 1 只、额度还是那几个数」 */
    assert.ok(/M\.budgetFor\(zid\)/.test(rqRead[0]) && /M\.budgetBase\(zid\)/.test(rqRead[0])
        && /Math\.max\(0, /.test(rqRead[0]),
        "额度读点不再按摇动让档：图上摇到 +1 时补刷那一步会被提前封盘（§1.27 的同族事故）");
    const restOfMap = MAP_SRC.replace(rqRead[0], "");
    const bareQuota = restOfMap.split(/\r?\n/)
        .filter((l) => /\bROAM_QUOTA\b/.test(l))
        .filter((l) => !/const ROAM_QUOTA = \{/.test(l));
    assert.strictEqual(bareQuota.length, 0,
        `额度表被绕过读点直接引用：${bareQuota.map((l) => l.trim().slice(0, 60)).join(" ／ ")}`);
    assert.ok(/const roamQuota = \(zid\) => \{/.test(MAP_SRC) && /roamQuota,/.test(MAP_SRC),
        "roamQuota 没成读点或没导出：帮助现推与护栏都问不到这一句");
    SIZES.forEach((k) => {
        assert.ok(new RegExp(k + ":\\s*\\{\\s*normal:\\s*\\d+").test(MAP_SRC),
            `ROAM_QUOTA 少登记了 ${k} 档：那一界的额度会静默回落成 DEFAULT 那几个数`);
    });
    assert.ok(/function quotaLeft\(st, tier, pending, zid\)/.test(MAP_SRC)
        && /function bumpTierQuota\(st, dead, pending, zid\)/.test(MAP_SRC),
        "额度那两只手还按不分档的旧签名读：它们拿不到 zid，就不知道自己这一界限量是几");
    assert.strictEqual((MAP_SRC.match(/bumpTierQuota\(st, dead, onField, S\.zid\)/g) || []).length, 2,
        "记账的开口少了一处（正常击杀与碾压秒杀各一次）：有一族击杀不占额，这一界的怪就杀不完");
    assert.ok(/quotaLeft\(st, tier, onField, map\.zid\)/.test(MAP_SRC),
        "补刷选档还拿 DEFAULT 的额度判断：大图的档会被提前判成猎尽");
});

test("🎲 本局配点摇动的静态护栏：只摇那四样、0＝不摇、送盐只有一个口子", () => {
    const MD = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const STATE = fs.readFileSync(path.join(__dirname, "../js/core/state.js"), "utf8");
    const MAIN = fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8");

    /* ① 名单：四个名字，一个不多一个不少。地志写成定数的那几样（灯／箱笼／篝火）与「每章一次」那一族
          （npc·鞋·妖洞·风物·干粮）绝不许出现在名单里——摇它们等于让本界地志当场说谎 */
    const keysLine = (/const JITTER_KEYS = \[[^\]]*\];/.exec(MD) || [""])[0];
    assert.ok(/const JITTER_KEYS = \["normal", "demon", "captain", "grove"\];/.test(MD),
        `摇动名单不是那四样：现读 ${keysLine || "（没有这一行）"}`);
    ["lamp", "chest", "shrine", "npc", "shoe", "door", "prop", "snack"]
        .forEach((k) => assert.ok(!keysLine.includes('"' + k + '"'),
            `${k} 被加进了摇动名单：那一族的件数是地志与任务链的定数，不是能摇的东西`));

    /* ② 0＝不摇 那道闸必须同时挡两件事：没有盐、以及这一键不在名单 */
    assert.ok(/if \(!runSalt \|\| JITTER_KEYS\.indexOf\(key\) < 0\) return 0;/.test(MD),
        "jitterFor 的闸门少了「没盐」或「不在名单」：老档与护栏读的那一档不再是不摇");
    /* setRunSalt 自己也得夹：NaN、负数、小数都不该凭空造出一颗会摇的种子 */
    assert.ok(/const setRunSalt = \(n\) => \{ runSalt = Math\.max\(0, Math\.floor\(Number\(n\) \|\| 0\)\); \};/.test(MD),
        "setRunSalt 不再夹取入参：一颗脏种子（负数／NaN）会把配点摇成人话之外的东西");

    /* ③ 幅度只有一个真源：声明恰好一处，算式里不许再出现第二个字面量 */
    assert.strictEqual((MD.match(/const JITTER_SPAN = /g) || []).length, 1, "JITTER_SPAN 被抄了第二份：那是第二把尺");
    assert.ok(/% \(JITTER_SPAN \* 2 \+ 1\) - JITTER_SPAN/.test(MD),
        "摇动幅度没读 JITTER_SPAN：把 ±1 写成了字面量，改那一格不再生效");
    assert.ok(/Math\.max\(1, b\[k\] \+ jitterFor\(zid, k\)\)/.test(MD),
        "摇动没了下限 1：sparse 那界的篝火之外，某档摇成 0 就是摇出一条空界");
    /* budgetFor 只重写名单那四行，其余一律原样交出（Object.assign 的底子是不摇的那一份） */
    assert.ok(/const b = budgetBase\(zid\);[\s\S]{0,200}Object\.assign\(\{\}, b, \{\s*normal: jig\("normal"\), demon: jig\("demon"\), captain: jig\("captain"\), grove: jig\("grove"\)/.test(MD),
        "budgetFor 不再以 budgetBase 为底、或重写了名单之外的键：地志定数与摇动混在了一起");

    /* ④ 送盐只有一个口子：整页脚本里 setRunSalt( 的调用恰好一处（定义与导出不算），且就在建图那一句之前 */
    const scripts = [...HTML.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map((m) => m[1])
        .filter((u) => !/^https?:/.test(u) && /\.js(\?|$)/.test(u)).map((u) => u.split("?")[0]);
    const calls = [];
    scripts.forEach((rel) => {
        const file = path.join(__dirname, "..", rel);
        if (!fs.existsSync(file)) return;
        fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line, n) => {
            if (!/setRunSalt\(/.test(line)) return;
            if (/const setRunSalt = /.test(line)) return;                  /* 定义 */
            if (/setRunSalt,/.test(line) && !/\(/.test(line.replace(/setRunSalt\(/, ""))) return;  /* 导出 */
            calls.push(`${rel}:${n + 1}  ${line.trim().slice(0, 52)}`);
        });
    });
    assert.strictEqual(calls.length, 1,
        `送盐的口子不止一处（${calls.join(" ／ ")}）：种子必须在建图那一刻同步一次，多一处就多一条可能拿到旧盐的路径`);
    assert.ok(/js\/map\/gamemap\.js/.test(calls[0]),
        `唯一那处送盐不在建图那一层：${calls[0]}——它该紧跟 M.generate，读的是存档里那一颗`);
    assert.ok(/M\.setRunSalt\(GAME\.runSalt\);\s*\n\s*const map = M\.generate\(zid, variant\);/.test(MAP_SRC),
        "送盐没排在 M.generate 之前：这一片用的还是上一颗种子");

    /* ⑤ 三处管线各就各位：默认 0、只在新局 mint、入档与读档各一处且没键时落 0 */
    assert.ok(/runSalt: 0,/.test(STATE), "state.js 里 runSalt 的默认不是 0：纯核心环境与护栏就不该假装量的是不摇那一档");
    assert.ok(!/runSalt: Math\.random/.test(STATE),
        "state.js 顶层就 mint 种子：require 这一份的每一个测试桩都会拿到随机的一副家底，护栏从此不可复现");
    assert.ok(/if \(!hadSave\) GAME\.runSalt = Math\.floor\(Math\.random\(\) \* 0xFFFFFE\) \+ 1;/.test(MAIN),
        "main.js 没在「没有存档」那一支 mint 一颗非零种子：新局永远摇不动，或 mint 出来的可能是 0");
    assert.ok(/if \(!hadSave\) GAME\.runSalt/.test(MAIN) && !/GAME\.runSalt = Math\.floor\(Math\.random/.test(MAIN.replace(/if \(!hadSave\) GAME\.runSalt = Math\.floor\(Math\.random\(\) \* 0xFFFFFE\) \+ 1;/, "")),
        "mint 出现了第二处：读档也会被重新 mint，同一局就换了一副家底");
    /* 入档一处、读档一处，读侧「没这个键＝0」那句必须在（老档不摇就是靠它） */
    assert.strictEqual((SAVE_SRC.match(/^\s*runSalt:/gm) || []).length, 1,
        "存档载荷里 runSalt 这个键不止一处声明：种子的口径分了两家，写进去的和读回来的不是同一颗");
    assert.ok(/runSalt: Number\.isFinite\(Number\(GAME\.runSalt\)\) && Number\(GAME\.runSalt\) > 0/.test(SAVE_SRC),
        "入档没夹 runSalt：负数与 NaN 会原样写进存档，读回来是一颗摇不动的坏种子");
    assert.ok(/GAME\.runSalt = Number\.isFinite\(Number\(obj\.runSalt\)\) && Number\(obj\.runSalt\) > 0 \? Math\.floor\(Number\(obj\.runSalt\)\) : 0;/.test(SAVE_SRC),
        "读档那一句不再「没这个键就落 0」：老档会被页面上 mint 的一颗种子摇散，那本已清／已开的账就漂了");
});

test("🕳️ 妖洞链的静态护栏：守门账入档、结清只在胜后、破封不再白拿", () => {
    /* 读档白名单漏一行＝刷新一次把「这一仗还没打」和整洞珍藏一起吞掉（写侧是整份 mapState，只有读侧要登记） */
    assert.ok(/doorGuard: Array\.isArray\(e\.doorGuard\)/.test(SAVE_SRC),
        "doorGuard 没进 sanitizeMapState：破封后刷新，镇洞妖和它的宝物同时消失");
    /* 结清只许发生在胜利收束处；tryOpenDoor 只收钥匙、不发货 */
    assert.ok(/if \(dead && dead\.doorGuard\) claimDoor\(dead, dead\.doorId/.test(MAP_SRC),
        "打赢镇洞妖没有就地结清整洞珍藏");
    assert.ok(!/function tryOpenDoor[\s\S]{0,900}applyItemReward\(/.test(MAP_SRC),
        "tryOpenDoor 还在当场发奖——石封就又退回「点一下就有」了");
    /* 破开的门若仍占触发圈，守门妖会被永远挡在交互半径外：这行 continue 是链路的活门 */
    assert.ok(/if \(e\.kind === "door" && e\.broken\) continue;/.test(MAP_SRC),
        "破开的妖洞还在吃掉接触位，镇洞妖根本踩不到");
    /* 门票是玩家刚花掉的铜钥：把他挡在等级窗外等于吞钥匙，battle.js 必须一并豁免 */
    assert.ok(/doorGuard: !!e\.doorGuard/.test(MAP_SRC) && /ctx\.revengeOnly \|\| ctx\.doorGuard/.test(BATTLE_SRC),
        "镇洞妖没走等级窗豁免：钥匙花掉后可能永久打不着");
    /* 🕳️ 洞中回响认的是 opts.doorGuard：这一笔不转进开战参数，卡就在唯一该生效的那一仗上永远读空。
       锚在 beginMapBattle 那次调用上，不锚字符距离（同 terrain 那条口径） */
    assert.ok(/function beginMapBattle[\s\S]*?startBattleWithEnemy\([\s\S]*?doorGuard: !!\(ctx && ctx\.doorGuard\)/.test(BATTLE_SRC),
        "beginMapBattle 没把「这一仗是镇洞妖」转进 opts：妖洞里那张卡读不到对手");
    /* 守门妖不吃分档限量、不占野外额度、不掉自己那份掉落——四处漏一处就会把本界经济磨歪 */
    assert.ok(/if \(dead && dead\.doorGuard\) return;/.test(MAP_SRC), "镇洞妖被记进了分档猎杀额度");
    assert.ok(/!dead\.roam && !dead\.doorGuard && dead\.kind !== "trap"\) rollDrop\(dead\)/.test(MAP_SRC), "镇洞妖或诱饵额外掉了一份补给");
    assert.ok(/e\.unique \|\| e\.locked \|\| e\.revengeHost \|\| e\.revengeId \|\| e\.doorGuard/.test(MAP_SRC),
        "⚡ 碾压能代劳镇洞妖——铜钥换来的这一关被跳过");
    assert.strictEqual((MAP_SRC.match(/syncDoorGuards\(/g) || []).length, 3,
        "syncDoorGuards 的定义与两处调用（建图/刷实体）不齐：守门妖会在重进本界时凭空消失或重复刷");
    /* 🐕 todo #15「戌狗的石封后面是一段话」的接线：免战走的是那条既有的「无 guard ⇒ 当场结清」出口，
       零新机制，所以尺只钉三处：① 认名字的那张表只认 dog 一个；② 认了就不铸妖的脸；
       ③ 守门账只在不免战那一支记（记了 syncDoorGuards 下次会把妖站回来，等于免战作废）。
       行为正反两把锁在 map-engine.test.cjs 那两条用例里，这里只管接线别悄悄搬家。 */
    assert.strictEqual((MAP_SRC.match(/function doorTaleOf/g) || []).length, 1, "「哪一界免战」有了第二张表：十一界与戌狗的口径会分家");
    assert.ok(/return zid === "dog" \? "dog_door" : null;/.test(MAP_SRC),
        "doorTaleOf 不再只认戌狗：免战名单被扩了却不改帮助与那两把正反锁");
    assert.ok(/const tale = doorTaleOf\(S\.zid\);/.test(MAP_SRC) && /const guard = tale \? null : makeGuard\(e, S\.zid\);/.test(MAP_SRC),
        "tryOpenDoor 没把免战那一支接在铸妖之前：戌狗那一界还是会站出一头妖");
    assert.ok(/if \(!tale && st\.doorGuard\.indexOf\(e\.id\) === -1\) st\.doorGuard\.push\(e\.id\);/.test(MAP_SRC),
        "免战那一界把仗记进了守门账：下一趟建图 syncDoorGuards 会把不存在的妖站回来");
    assert.ok(/root\.StoryEngine\.play\(tale\);/.test(MAP_SRC),
        "那段话没与结清同帧播出去（账落完才播，isPlaying 冻的是整块 step）");
});

/* 🚧 门禁这一族最容易漏的是「接线」而不是逻辑：图本体永远闭合、开关只住 chapterState，
   于是读档白名单少一行、接触判定少一支，症状都表现为「我明明架好了桥」。 */
test("🚧 闸口链的静态护栏：钥匙与门都进得了档、架开的门不再拦人、闸口不发货", () => {
    assert.ok(/gateOpen: Math\.min\(1, int\(e\.gateOpen, 0\)\)/.test(SAVE_SRC),
        "gateOpen 没进 sanitizeMapState（或不再夹进 0/1）：刷一次页面，亲手架开的桥又塌成水");
    assert.ok(/ferry: Math\.min\(1, int\(e\.inv\.ferry, 0\)\)/.test(SAVE_SRC),
        "inv.ferry 没进白名单（或封顶不再是 1）：背包里那把钥匙读档即蒸发");
    assert.ok(/else if \(e\.kind === "gate"\) tryGate\(e, ts\)/.test(MAP_SRC),
        "闸口没接进接触判定：走到跟前什么也不会发生，这道门成了纯装饰");
    assert.ok(/if \(e\.kind === "gate" && e\.open\) continue;/.test(MAP_SRC),
        "架开的闸口还在吃接触位：贴着桥面反复弹「需要开路具」");
    assert.ok(/if \(gateOpen\) map\.river\.gate\.forEach\(\(i\) => \{ map\.grid\[i\] = M\.T\.PATH; \}\)/.test(MAP_SRC),
        "建图时没按 st.gateOpen 补桥面：读档后进的是还关着的这张图");
    assert.ok(!/function tryGate[\s\S]{0,1400}applyItemReward\(/.test(MAP_SRC),
        "闸口开始发货：这道门又退回「走过去就有奖励」，门禁等于没有");
    /* 拒客与架门的两段话都住在 mapdata 的外皮表里：tryGate 只许取用它，不许自带一套字 */
    assert.ok(/function tryGate[\s\S]{0,1400}b\.deny\.replace\(/.test(MAP_SRC) &&
        /b\.opened\.replace\(/.test(MAP_SRC),
        "tryGate 不再走外皮文案：它会念回某一界的旧句子，别的材质听了就是假话");
    assert.ok(/item === "ferry"/.test(MAP_SRC), "拾取那一路不认得钥匙：开路具会走成照妖灯的文案");
    /* 「允许绕」是这一族对玩家的承诺：每一档外皮的拒客文案都必须当场交代自己的缺口叫什么 */
    Object.keys(MAPDATA.BARRIER_PROSE).forEach((t) => {
        const p = MAPDATA.BARRIER_PROSE[t];
        assert.ok(p.deny.includes(p.gap) && p.tail.includes(p.gap) && p.opened.includes(p.gap),
            `${t} 带的文案漏了「${p.gap}」：那道门只剩「过不去」，绕行的第二条路没写在话里`);
        /* 动词也得跟着材质：水与岩是「架开」，林是「锯开」。写死一处＝林口被架开了 */
        assert.ok(p.opened.includes(p.openWord),
            `${t} 带的架门文案没用自己的动词「${p.openWord}」：材质与动作对不上，玩家读到的是机器话`);
        /* 引路那只说的话也按材质各写一份：它得说出自己这一档的缺口，且不许串到别一档的字
           （「不肯湿脚…那是浅滩」搬到山坳上就是假提示，这句正是 2026-10-02 补这一族时要治的病） */
        assert.ok(p.guide && p.guide.includes(p.gap) && /\{side\}/.test(p.guide),
            `${t} 带的引路句缺「${p.gap}」或没留 {side} 方位位：跟着那只走的人听不到门在哪一侧`);
        Object.keys(MAPDATA.BARRIER_PROSE).forEach((o) => {
            if (o === t) return;
            assert.ok(!p.guide.includes(MAPDATA.BARRIER_PROSE[o].gap),
                `${t} 带的引路句里出现了 ${o} 带的「${MAPDATA.BARRIER_PROSE[o].gap}」：一档材质说了另一档的门`);
        });
        const speaker = Object.keys(MAPDATA.BEAST_KINDS).filter((k) => MAPDATA.BEAST_KINDS[k].guide && MAPDATA.BEAST_KINDS[k].band === t);
        assert.strictEqual(speaker.length, 1,
            `${t} 带该有一只引路的界兽，现读 ${speaker.length || "无"}：没有它玩家只剩 HUD 那一行字，多于一只就是两个信号说同一件事`);
    });
    assert.ok(/blockedByBarrier\) goal = [\s\S]{0,220}\$\{barrier\.openWord\}/.test(MAP_SRC),
        "HUD 目标行又把开门动词写死了：一界一句，换材质时没人记得改");
    /* 帮助里要有这一族的位置与价码：新玩家只会读帮助，不会去翻 CHAPTER_BARRIERS。
       口径按表逐档核，不硬写章名与脸：新增一档外皮或一章钥匙时这条自动跟着变严，
       而不是像从前那样只钉着水带三件、山与林开张了却没人管 */
    const entry = /🚧 障带[^<]*：[\s\S]*?<\/li>/.exec(HELP);
    assert.ok(entry, "帮助里没有「🚧 障带」这一条：这一族只存在于代码里");
    Object.keys(MAPDATA.BARRIER_PROSE).forEach((t) => {
        const p = MAPDATA.BARRIER_PROSE[t];
        [p.gate, p.gateName, p.gap].forEach((w) => assert.ok(entry[0].includes(w),
            `「🚧 障带」条目漏了 ${t} 带的「${w}」：玩家读不到这一档的门叫什么、从哪儿绕`));
    });
    Object.keys(MAPDATA.CHAPTER_BARRIERS).forEach((zid) => {
        const b = MAPDATA.barrierOf(zid);
        assert.ok(entry[0].includes(b.emoji) && entry[0].includes(b.name),
            `「🚧 障带」条目漏了 ${zid} 的钥匙 ${b.emoji}「${b.name}」：那一界的门永远开不了`);
    });
    assert.ok(/致命档[^\n]{0,20}不与障带同章/.test(entry[0]),
        "「🚧 障带」条目没写明「致命档不与障带同章」：绕行只疼不死的承重前提没交给玩家");
});

test("🌿 物产与抗瘴的静态护栏：台词按界拼、减伤档接满三处口子且不入档", () => {
    /* 委托一台词若还写死「药草/株」，换皮只发生在地图上，NPC 嘴里仍是通用素材 */
    assert.ok(/produceOf\(/.test(TALK_SRC) && /p\.unit \+ p\.name/.test(TALK_SRC),
        "村民台词没按本界物产拼名与量词");
    const TR = fs.readFileSync(path.join(__dirname, "../js/core/terrain.js"), "utf8");
    assert.ok(/const RESIST_MUL = 0\.3/.test(TR) && /const RESIST_MS = 40000/.test(TR),
        "持续减伤档的乘数/时效不是 ×0.3 与 40 秒");
    /* 乘数只有一个口子（末尾的 mul，折减与加价都只从这儿进）：两处伤害入口漏一处，那一处就照原价疼。
       按步那一处另乘奔跑的过路费，开战那一刀刻意不乘——那是站着不动的账（对拍在 terrain.test 第七节） */
    ["TR.stepDamage(kind, p, resistMul(ts) * toll)", "TR.battleOpening(kind, resistMul(ts))"]
        .forEach((call) => assert.ok(MAP_SRC.includes(call), `地图侧少接了 ${call}：抗瘴在那条路径上不生效`));
    assert.ok(!/dpsDamage|dpsPercent/.test(MAP_SRC), "地图侧还留着按秒的账：三档现在全部按「踏进新的一格」收");
    /* 时效与驱瘴同属运行时账：入档＝跨刷新白送一段减伤，读档端也没有对应字段 */
    assert.ok(!/resistUntil/.test(SAVE_SRC), "resistUntil 被写进了存档：抗瘴时长可以靠刷新续命");
});

test("🧺 风物接线的静态护栏：认得这张脸、五只手各有出口、加速不叠乘也不入档", () => {
    const MD = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    /* 配点：四档模板全部带 prop: 1——漏一档就等于那些章又回到「道具只有一枚跑鞋」，而这是原始诉求本身 */
    assert.strictEqual((MD.match(/prop: 1\b/g) || []).length, 4, "BUDGETS 里不是四档都留着 prop: 1");
    /* 固定 id 是「不新增存档字段」的前提：取走与否直接记进既有的 opened */
    assert.ok(/id: "prop", kind: "item", item: "prop"/.test(MD), "generate 里的风物不再用固定 id，opened 那本账就接不上");
    assert.ok(/CHAPTER_PROPS, propOf/.test(MD), "propOf 或 CHAPTER_PROPS 没导出：gamemap 与测试都读不到那张表");
    /* 认脸：漏了这一支，风物在图上顶着一盏照妖灯 */
    assert.ok(/if \(e\.item === "prop"\) \{[\s\S]{0,200}M\.propOf\(zid \|\| S\.zid\)/.test(MAP_SRC),
        "entView 认不出 prop——玩家按「照妖灯」去找、按风物名捡到");
    /* 顺序：prop 分支必须排在 lamp 兜底之前，否则拾取直接被 return 吞掉，连日志都不发。
       只量 pickItem 那一只手之内：图上别处也写 `e.item !== "lamp"`（🌫 替人点灯挑最近那盏），
       而 entView 的 prop 分支又比它更靠前——拿全文件首个命中当尺，量到的是两只不相干的手 */
    const pickBody2 = MAP_SRC.slice(MAP_SRC.indexOf("function pickItem("), MAP_SRC.indexOf("function tryCache("));
    const propBranch = pickBody2.indexOf('if (e.item === "prop") {');
    const lampGuard = pickBody2.indexOf('if (e.item !== "lamp") return;');
    assert.ok(propBranch > -1 && lampGuard > -1 && propBranch < lampGuard,
        "pickItem 的 prop 分支排到了 lamp 兜底之后：拾取会被当场 return 吞掉");
    /* 五只手全部走现成结算件，不在道具链上另写一套机制 */
    assert.ok(/grantProp\(p, ts\)/.test(MAP_SRC), "pickItem 没走 grantProp：分支散在拾取点上写");
    assert.ok(/if \(p\.effect === "light"\) \{[\s\S]{0,320}revealAroundPlayer\(Number\(p\.radius\)/.test(MAP_SRC),
        "开眼没走一次性推雾那件收束件");
    assert.ok(/if \(!burnPatch\(\{ free: true, quiet: true \}\)\)/.test(MAP_SRC),
        "本界那把自由火没做静声前置判断：落空时没人补、或者会先弹一口拒绝文案");
    /* 驱瘴这一手是原始诉求的落点（「必须要拿到道具才可以」）：秒数只能从风物表来，
       而且必须并进既有的 wardUntil——在这里另写一份就等于开了第二个真源 */
    assert.ok(/if \(p\.effect === "ward"\) \{[\s\S]{0,200}grantWard\(ts, ms\)/.test(MAP_SRC),
        "驱瘴类风物没走 grantWard：那一口雄黄酒就只是一段文案");
    assert.ok(/const ms = Number\(p\.ms\) > 0 \? Number\(p\.ms\) : TR\.WARD_MS;/.test(MAP_SRC),
        "grantWard 的秒数没先读风物表：表里的 ms 会变成废字段，道具只剩按钮那 15 秒");
    assert.ok(/function isTired\(\) \{ return !inCave\(\) && !!chapterState\(S\.zid\)\.tired; \}/.test(MAP_SRC),
        "洞内不吃外层力竭没收进 isTired 的唯一读点");
    assert.ok(/const boost = \(swift \? S\.swiftMul : \(run \? RUN_MULT : 1\)\) \* \(isTired\(\) \? M\.STAM_TIRED_SPEED : 1\);/.test(MAP_SRC),
        "轻身与跑鞋的倍率各写了一处、两者叠乘，或力竭那层惩罚没乘在最外面");
    assert.ok(/const mul = swift \? 1 : TR\.speedMul\(/.test(MAP_SRC),
        "轻身期间泥泞照旧打滑——这一手承诺的就是「烂泥拖不住脚」");
    /* 落空兜底：两处（开眼无雾可破、火无处可烧）都要改发补给，不许静默吞道具 */
    const body = MAP_SRC.slice(MAP_SRC.indexOf("function grantProp("), MAP_SRC.indexOf("function pickItem("));
    assert.strictEqual((body.match(/overflowHeal\(\)/g) || []).length, 2,
        "grantProp 的落空兜底不齐（应两处：开眼与一把火）");
    assert.ok(/root\.applyItemReward/.test(body), "回补类风物没走公共奖励件：等于在道具链上另写一份回血");
    /* 运行时账：与 wardUntil/resistUntil 同口径，入档就能靠刷新续命 */
    assert.ok(!/swiftUntil|swiftMul/.test(SAVE_SRC), "轻身时长被写进了存档：刷新即可续命");
    assert.strictEqual((MAP_SRC.match(/S\.swiftUntil = 0;/g) || []).length, 2,
        "轻身的清零只在部分出口写了：换章或收图时会带着上一界的疾行");
});

test("🐞 调试跳章的静态护栏：两道闸、不替玩家结清任何账、HELP 里说清了什么没做", () => {
    const MAIN = fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8");
    ["Cheat.chapters()", "Cheat.jumpToChapter(", "Cheat.jumpToZid("].forEach((row) => {
        assert.ok(MAIN.includes(row), `CHEAT_HELP 少了 ${row} 那一行：设置面板的命令表里查不到，玩家与开发者都无从下手`);
    });
    const jump = MAIN.slice(MAIN.indexOf("function jumpToChapterIndex("), MAIN.indexOf("function buildCheatCommands("));
    assert.ok(/root\.GameCheat\.isEnabled\(\)/.test(jump),
        "跳转没再确认一次调试闸：命令对象一旦被别的入口拿到就能在生产档里跳章");
    /* 推章那条链的前半段在结清玩法账（委托复命、过所王、滑落卡）——调试跳转一律不许碰 */
    assert.ok(!/advanceChapter\(/.test(jump), "跳章复用了 advanceChapter：调试命令替玩家把账结清了");
    assert.ok(/GAME\.chapterIndex = n;[\s\S]{0,240}GAME\.wanderingKing = null;/.test(jump),
        "跳章没抹掉过所王：上一界的王会跟着跳到这一界门口堵路");
    assert.ok(/GameMap\.ensure\(true\)/.test(jump) && /root\.saveGame\(true\)/.test(jump),
        "跳章后没重建地图或没落档：看上去跳过去了，脚下还是旧地图");
    assert.strictEqual((BATTLE_SRC.match(/GAME\.chapterIndex =/g) || []).length, 2,
        "战斗层写游标的地方不再是两处（老档反推固化 + advanceChapterIndex）：推进的真源被开了第二个口");
    assert.strictEqual((MAIN.match(/GAME\.chapterIndex =/g) || []).length, 1,
        "主入口里不止一处写游标：调试跳章该是唯一那处");
    assert.ok(/本界风物/.test(HTML) && /jumpToChapter/.test(HTML),
        "帮助/作弊说明文案缺了本界风物或调试跳章：能力上线而口径没跟上");
    ["泥泞", "瘴草", "毒沼", "轻身", "开眼", "一把火", "回补", "雄黄酒", "驱瘴"].forEach((w) => {
        assert.ok(HELP.includes(w), `帮助文案缺了「${w}」`);
    });
    /* 文案与代码同口径，否则玩家按旧说明书规划路线会算错账 */
    assert.ok(!/每秒掉\s*2\.5%/.test(HTML), "毒沼还写着按秒掉血：账早已改到「每踏进一格」");
    assert.ok(!/主脊[^。]{0,40}永远干净/.test(HTML), "还宣称石板主脊永远干净：这条规矩已拆除，草在致命的那两章可以上脊线");
});

test("🧭 跳章按钮的静态护栏：只随 🐞 闸门出场、只调那条命令、文案不许夸大", () => {
    /* ① 入口默认收起：不改设置的人不该撞见「居然能跳章」 */
    const btn = (HTML.match(/<button[^>]*id="btn-jump-chapter"[^>]*>/) || [])[0] || "";
    assert.ok(btn, "index.html 里没有 🧭 跳章按钮：浮层做在 ui.js 里却没有入口");
    assert.ok(/class="[^"]*\bd-none\b/.test(btn), "跳章按钮默认是露出的：普通玩家一进游戏就看见「能跳章」");
    assert.ok(/只改章节位置/.test(btn) && /不会替你完成/.test(btn),
        "按钮 title 没写清能力边界：一颗「跳到某一界」的按钮听起来像「跳过去就通了」");
    /* ② 浮层脚注与 main.js 的口径同源：结清了什么、没结清什么 */
    const panel = HTML.slice(HTML.indexOf('id="jump-chapter-panel"'), HTML.indexOf('id="dmg-est-panel"'));
    assert.ok(/一件事都不会替你完成/.test(panel) && /委托/.test(panel) && /妖洞/.test(panel) && /Cheat\.jumpToChapter/.test(panel),
        "跳章浮层没照实写「只改章节位置」：文案与 jumpToChapterIndex 脱钩，玩家以为跳过去就等于通了");
    /* ③ 显隐只认调试闸这一把尺。uiOpts.cheat 是「记住的勾选态」，URL 带 ?debug=1 时它可能是旧值——
          读它就等于让「Cheat 命令挂着但按钮看不见」这种半开态成立 */
    const sync = UI_SRC.slice(UI_SRC.indexOf("function syncJumpChapterBtn("), UI_SRC.indexOf("function jumpChapterRows("));
    assert.ok(/jumpChapterOn\(\)/.test(sync), "按钮显隐没走 jumpChapterOn()：闸口被人另写了一份");
    assert.ok(/function jumpChapterOn\(\) \{ return !!\(root\.GameCheat && root\.GameCheat\.isEnabled\(\)\); \}/.test(UI_SRC),
        "jumpChapterOn 不再读 GameCheat.isEnabled()：跳章入口与 Cheat 命令挂上了两个开关");
    assert.ok(!/uiOpts\.cheat/.test(sync), "按钮显隐改读 uiOpts.cheat：?debug=1 进来时命令在、按钮不在");
    /* ④ 十二章名单现读 GameConst：UI 里抄一份名字，章表一改浮层就说旧话 */
    const rows = UI_SRC.slice(UI_SRC.indexOf("function jumpChapterRows("), UI_SRC.indexOf("function showJumpChapter("));
    assert.ok(/C\.CHAPTER_ORDER/.test(rows) && /C\.CHAPTER_META\[zid\]/.test(rows),
        "跳章名单不是现读 GameConst：浮层从此有第二份章表");
    ["子鼠", "丑牛", "辰龙"].forEach((nm) => assert.ok(!rows.includes(nm), `跳章实现里写死了「${nm}」`));
    /* ⑤ 两个入口共用那一段闸与命令：目录那一枚是新开的第二道口，
          它一旦自己抄一份守卫，「两个入口两套语义」就是这几条要拦的事 */
    const gate = UI_SRC.slice(UI_SRC.indexOf("function jumpChapterFromUi("), UI_SRC.indexOf("function hideJumpChapter("));
    assert.ok(/root\.Cheat\.jumpToChapter/.test(gate), "共用那段没调 Cheat.jumpToChapter：跳章有了第二条实现");
    assert.ok(/GAME\.battleActive \|\| playing/.test(gate),
        "闸里没了战斗中/剧情播放中的拒绝：存档不含战斗态，跳章当场落盘会写一份缺战斗的档");
    assert.ok(!/advanceChapter\(/.test(gate) && !/GAME\.chapterIndex\s*=/.test(gate),
        "跳章那段自己推章或直接写游标：调试入口越权成了推进入口");
    const popoverClick = UI_SRC.slice(UI_SRC.indexOf('$("#jump-chapter-body").on("click"'), UI_SRC.indexOf('$(document).on("click.jump-chapter"'));
    const dirClick = UI_SRC.slice(UI_SRC.indexOf('$("#chapters-list").on("click", ".ch-jump-btn"'), UI_SRC.indexOf('$("#save-deck")'));
    [["底部浮层", popoverClick], ["章节目录", dirClick]].forEach(([label, click]) => {
        assert.ok(/jumpChapterFromUi\(/.test(click), `${label}那一枚没走共用那段守卫：它把闸与命令抄成了自己的一份`);
        assert.ok(!/advanceChapter\(/.test(click) && !/GAME\.chapterIndex\s*=/.test(click),
            `${label}自己推章或直接写游标：调试入口越权成了推进入口`);
    });
    /* 收尾刻意相反：浮层留着是为了连着跳几界，目录跳完就该关，让人直接落在新那一界的图上 */
    assert.ok(/jumpChapterRows\(\)/.test(popoverClick), "浮层跳完没重画行：「← 当前」留在旧那一界，连着跳会看不清现在在哪");
    assert.ok(/hideModal\("modal-chapters"\)/.test(dirClick), "目录跳完不关面板：这一界看完了，玩家还得再点一次目录");
    assert.ok(/> 0/.test(dirClick), "目录关面板不再以「真跳成了」为条件：被闸拦下时面板一起关了，那句拒绝看不见");
    /* ⑥ 目录那一枚随 🐞 出场，且**锁着的行也要有**——调试要看的正是还没打开的那一界 */
    const dir = UI_SRC.slice(UI_SRC.indexOf("function renderChapters("), UI_SRC.indexOf("/* ---------- 小说模式：剧情回放"));
    assert.ok(/const jump = jumpChapterOn\(\)/.test(dir),
        "目录那枚跳界不再只读那道闸（或被 unlocked 多卡一道）：普通玩家能跳章，或还没开的那一界反而跳不去");
    assert.ok(/ch-jump-btn[\s\S]{0,24}data-ch/.test(dir), "目录那枚没带章号：点它跳不到玩家选的那一界");
    const jumpBtnHtml = dir.slice(dir.indexOf('class="ch-jump-btn"'), dir.indexOf("`", dir.indexOf('class="ch-jump-btn"')));
    assert.ok(/只改章节位置/.test(jumpBtnHtml) && /不会替你完成/.test(jumpBtnHtml) && /留在原样/.test(jumpBtnHtml),
        "目录那枚的 title 没写清能力边界：听起来像「跳过去这一界就通了」");
    assert.ok(/jumpChapterOn\(\)\s*\?\s*"[^"]*跳此界/.test(dir),
        "表头那句 🧭 图例不再随 🐞 出场：普通玩家读到一份自己按不到的图例");
    /* ⑦ 样式真在：浮层没有 CSS 时十二章挤成一坨；目录那枚若与「📖 引言」同色，玩家分不清哪个会换界 */
    assert.ok(/\.jump-ch-row\b/.test(CSS) && /\.is-current\b/.test(CSS), "跳章浮层没有样式：当前那一界和其余行分不出差别");
    assert.ok(/\.ch-jump-btn\b/.test(CSS), "目录那枚跳界没有样式");
    const jumpBtnCss = CSS.slice(CSS.indexOf(".ch-jump-btn {"), CSS.indexOf(".ch-story-text"));
    assert.ok(/#b45309/.test(jumpBtnCss) && !/#2563eb/.test(jumpBtnCss),
        "目录那枚不是调试琥珀色（或抢了引言的蓝）：外观上冒充了正常的章节操作");
});

test("搭话半径与踩点半径分档，且搭话档够到邻格", () => {
    /* 几何口径：一格 TILE 像素，站在正对的邻格中心就是 TILE 远。
       踩点档 0.72 格（< 1 格）本来就够不着邻格——那是「踩过才有」的实体该有的；
       村民要是共用这一档，玩家只能精准踩到某个点才开得了口，就是这次报上来的 bug */
    const TILE = globalThis.GameMapData.TILE;
    const trigger = Number((MAP_SRC.match(/const TRIGGER_DIST = ([\d.]+)/) || [])[1]);
    const talk = Number((MAP_SRC.match(/const TALK_DIST = ([\d.]+)/) || [])[1]);
    assert.ok(trigger > 0 && talk > 0, "两个半径至少有一个没定义了");
    assert.ok(trigger < 1, `踩点档 ${trigger} 格已经跨过一格：路过就能白拿，本该踩过才有`);
    assert.ok(talk >= Math.SQRT2 && talk < 2,
        `搭话档 ${talk} 格：正对邻格是 1 格、斜角邻格是 √2≈1.414 格，低于 √2 就漏掉斜着站的那一侧（「走到四周」仍不触发）；2 格以上会隔两格揽客`);
    assert.ok(talk > trigger, "搭话档没有比踩点档宽：两档又合成了一档");
    assert.ok(talk * TILE <= 64, `搭话圈 ${Math.round(talk * TILE)}px 铺得太开，村民会把整片地的接触判定都抢走`);

    /* 分档必须按 kind 现选，不能在循环外算一个 lim 共用 */
    assert.ok(/const lim = \(e\.kind === "caveMouth" \|\| e\.kind === "caveExit" \? M\.CAVE_ENTRANCE_DIST\s*: \(e\.kind === "npc" \|\| e\.kind === "carve" \? TALK_DIST : TRIGGER_DIST\)\) \* M\.TILE;/.test(MAP_SRC),
        "checkContacts 不再按实体类型选半径：洞内出入口、搭话圈与踩点圈又并成了一档（✂️ 砍砸点也会因此够不着）");

    const body = MAP_SRC.slice(MAP_SRC.indexOf("function checkContacts"), MAP_SRC.indexOf("function triggerBattle"));
    assert.strictEqual((body.match(/\breturn\b/g) || []).length, 1,
        "接触循环里又出现「命中即 return」：一帧只该结算圈内最近的那一件，先排到的赢会挤掉脚下的灯");
    assert.ok(/let hit = null, hitD = Infinity;/.test(body) && /if \(near < hitD\)/.test(body),
        "没按距离取最近的可交互者");
    assert.ok(/if \(e\.kind === "npc"\) e\.talkHush = false;/.test(body),
        "离开搭话圈没解除沉默：说完话走开再回来，村民永远不吭声");
    assert.ok(/if \(e\.kind === "npc" && e\.talkHush\) continue;/.test(body),
        "沉默中的村民不是 continue 就是 return 了——它不许白吃这一帧、把别的交互挡在门外");
    assert.ok(/if \(locked && e\.kind !== "npc"\) continue;/.test(body),
        "接触锁定期不再放行村民：拾一盏灯就吞掉整个搭话窗口");

    /* 冷却改事件驱动：只在对话真关闭后挂沉默，靠「离开过圈」解除；秒表别再回来 */
    const talk2 = MAP_SRC.slice(MAP_SRC.indexOf("function tryTalkNpc"), MAP_SRC.indexOf("function tryTalkNpc") + 700);
    assert.ok(/GameNpcTalk\.open\(e, \(\) => \{ e\.talkHush = true; \}\)/.test(talk2),
        "沉默没挂在对话关闭的回调上：open() 失败也会白吞一次搭话");
    assert.ok(!/talkAt/.test(MAP_SRC) && !/12000/.test(talk2),
        "12 秒墙钟冷却又回来了：长到让人以为搭话坏了，短到贴着脸连环重播");
    assert.ok(/if \(ok\) \{[\s\S]{0,80}S\.lockUntil = ts \+ 260;[\s\S]{0,40}sfx\("npc"\)/.test(talk2),
        "挂锁与音效没 gating 在 open 成功之后");

    /* 地图帮助口径要跟上：别再教玩家「精准踩点」 */
    assert.ok(!/12s|12 秒/.test(HELP), "帮助文案还写着 12 秒再谈冷却");
    const README = fs.readFileSync(path.join(__dirname, "../README.md"), "utf8");
    assert.ok(/TALK_DIST/.test(README),
        "README 没记录搭话圈分档：下一轮改几何的人又会把两档并回去");
});

test("💬 可搭话提示接线：判定只有一把尺，画面上真的画出来，文案认领这张牌", () => {
    assert.ok(/function talkState\(e\)/.test(MAP_SRC), "talkState 没定义");
    assert.ok(/\n        talkState,/.test(MAP_SRC), "talkState 没导出：HUD 与测试各拿一套判定，牌会自己发明规则");

    const fn = MAP_SRC.slice(MAP_SRC.indexOf("function talkState("), MAP_SRC.indexOf("function talkState(") + 600);
    assert.ok(/TALK_DIST \* M\.TILE/.test(fn),
        "提示另起了一个半径：牌子亮在圈外、或走进圈里不亮，正是这次要治的症状换个表现形式");
    assert.ok(!/TRIGGER_DIST/.test(fn), "可搭话提示读了踩点半径：走进邻格牌灭、其实却谈得上");
    assert.ok(/GameNpcTalk\.isTalking\(\)/.test(fn), "对话开着还举牌");
    assert.ok(/e\.talkHush \? "hushed" : "ready"/.test(fn),
        "沉默档没读 e.talkHush：提示与再谈冷却变成两套状态");

    const render = MAP_SRC.slice(MAP_SRC.lastIndexOf('if (e.kind === "npc") {'));
    assert.ok(/const tts = talkState\(e\);/.test(render) && /ctx\.fillText\("💬"/.test(render),
        "渲染没走 talkState：判定有人算、没人画");
    assert.ok(/globalAlpha = tts === "hushed" \? [\d.]+ : 1/.test(render), "沉默档没压淡，和「随时能谈」同一张牌");
    assert.ok(/ctx\.globalAlpha = 1;\s*\}/.test(render),
        "压淡之后没还原 globalAlpha：村民之后画的每一个实体都跟着变透明");

    assert.ok(/💬/.test(HELP), "图例没认领 💬 这张新牌");
    assert.ok(/四周/.test(HELP) && /变淡/.test(HELP),
        "帮助没交代「走近即谈」与「牌子变淡＝这一轮谈过」：能力上线而口径没跟上");
});

test("NPC 落账闸：Esc 只收起不签字，读完末句才执行，复命正文进日志", () => {
    assert.ok(/function close\(commit\)/.test(TALK_SRC), "关闭出口没带落账闸：Esc 与读完共用一条路");
    const adv = TALK_SRC.slice(TALK_SRC.indexOf("function advance()"), TALK_SRC.indexOf("function close("));
    assert.ok(/close\(true\)/.test(adv), "读到末句没把落账闸打开：接单/交钥/开图永远不会发生");
    const esc = TALK_SRC.slice(TALK_SRC.indexOf('e.code === "Escape"'));
    assert.ok(/close\(false\)/.test(esc.slice(0, 160)), "Esc 还在落账：跳过阅读的人被替自己签字");
    assert.ok(/if \(commit && s && s\.logTalk\) logDialogue/.test(TALK_SRC),
        "复命日志没挂在落账闸后面：没听完的话也会进日志");
    assert.ok(/st\.i === st\.lines\.length - 1 \? "点击 \/ Space 结束/.test(TALK_SRC),
        "末句提示还写着「继续」：收尾那一下读起来和翻页一模一样");
    assert.ok(/读到最后一句才算数/.test(HELP) && /中途按 Esc 只是收起/.test(HELP),
        "帮助没交代 Esc 只收起、读完才落账：跳过的人会以为单子已经接了");
});

test("💾 多存档槽位接线：顶栏只剩一枚浮层，五种操作齐全，闸门与双点确认没丢，旁路键不跟着分裂", () => {
    /* 顶栏：三枚按钮收成一枚浮层。旧 id 必须彻底消失——处理器已经搬走，留在页面上就是点了没反应的哑按钮 */
    assert.strictEqual((HTML.match(/id="btn-slots"/g) || []).length, 1, "顶栏的存档入口不止一枚");
    ["save-game", "load-game", "reset-game"].forEach((id) => {
        assert.ok(!new RegExp('id="' + id + '"').test(HTML), "旧按钮 #" + id + " 还挂在页面上");
        assert.ok(UI_SRC.indexOf('"' + id + '"') === -1, "ui.js 还引用 #" + id);
    });

    /* 浮层里的四种操作各须有归属（保存 / 进入 / 改名 / 清空）；「读取」刻意不在玩家浮层里 */
    [".slots-save", ".slot-go", ".slot-rename", ".slot-del"].forEach((sel) => {
        assert.ok(new RegExp('#slots-menu"\\)\\.on\\("click", "' + sel.replace(".", "\\.") + '"').test(UI_SRC),
            "存档浮层少了 " + sel + " 的处理器");
    });
    assert.ok(!/slots-load/.test(UI_SRC) && !/slots-load/.test(HTML),
        "「📂 重新读取」又回到玩家浮层：它会静默丢掉本机未落盘的改动，只该留在调试区");
    assert.ok(/"💾 " \+ GS\.slotName\(GS\.activeSlot\(\)\) \+ " ▾"/.test(UI_SRC),
        "按钮不跟着当前槽改名：切了档还写着上一槽的名字");
    assert.ok(/\.text\(row\.name/.test(UI_SRC),
        "槽名不是 .text() 画上去的：槽名是玩家输入的字符串，走 HTML 拼接等于把 XSS 口子做进浮层");

    /* 卡面摘要：三种情形（有档 / 空槽 / 旧档无时间戳）都得有话可说 */
    const summary = UI_SRC.slice(UI_SRC.indexOf("function slotSummary"), UI_SRC.indexOf("function syncSlotButton"));
    assert.ok(/第 \$\{row\.chapter\} 界/.test(summary) && /"Lv " \+ row\.level/.test(summary),
        "卡面少了界数或等级：槽位列表退化成三个同名按钮");
    assert.ok(/存于 " \+ slotAgo\(row\.savedAt\)/.test(summary) && /旧档 · 没有时间戳/.test(summary),
        "savedAt 缺失的旧档会渲染成「NaN 分钟前」");
    assert.ok(/空槽位/.test(summary), "空槽位没有说明");

    /* 界数 → 生肖名的数据形状：CHAPTER_ORDER 的元素只是生肖 id 字符串，名字住在 CHAPTER_META 里。
       第一次上线写成 order[i].name，浮层就印出「第 1 界 · undefined」给玩家看 */
    assert.ok(/CHAPTER_META\[zid\]/.test(summary), "卡面没走 CHAPTER_META 查名");
    assert.ok(!/order\[row\.chapter - 1\]\s*\.name/.test(summary),
        "又从 CHAPTER_ORDER 的元素上直接取 .name——那是字符串，永远 undefined");
    const GCON = globalThis.GameConst;
    GCON.CHAPTER_ORDER.forEach((zid, i) => {
        assert.strictEqual(typeof zid, "string", "CHAPTER_ORDER 第 " + (i + 1) + " 项该是生肖 id 字符串");
        const m = GCON.CHAPTER_META[zid];
        assert.ok(m && typeof m.name === "string" && m.name.length > 0,
            "第 " + (i + 1) + " 界（" + zid + "）在 CHAPTER_META 里查不到名字");
    });

    /* 不可逆操作沿用旧口径：逐行各记自己的确认状态，5 秒内连点两次 */
    assert.ok(/attr\("data-armed", String\(Date\.now\(\)\)\)/.test(UI_SRC) && /> 5000/.test(UI_SRC),
        "「清空」少了 5 秒双点确认：误点一次就抹掉一整槽进度");
    assert.ok(/attr\("data-armed", "0"\)/.test(UI_SRC) && /⚠️ 再点一次确认/.test(UI_SRC),
        "确认状态没逐行记／没回显：在槽二点过一次，转头就能把槽三清空掉");

    /* 闸门：调试区的重读与换槽共用「战斗或剧情进行中」这一条 */
    assert.ok(/const playing = root\.StoryEngine && root\.StoryState && root\.StoryState\.isPlaying;\s*\n\s*if \(GAME\.battleActive \|\| playing\)/.test(UI_SRC),
        "调试区的重读档没了战斗/剧情闸门：已排程的敌方定时器会打到新状态上");
    const dbg = HTML.slice(HTML.indexOf('id="debug-body"'), HTML.indexOf("<!-- 伤害预估面板"));
    assert.ok(/id="debug-load-save"/.test(dbg), "重读存档的入口没待在调试区（默认收起的那一块）里");
    assert.ok(/还没保存的改动会丢/.test(dbg),
        "调试区那枚按钮没交代代价：名字读起来像安全的「重新读取」，按下去却会回滚还没保存的改动");
    assert.ok(/#debug-load-save"\)\.on\("click"/.test(UI_SRC), "调试区的重读按钮没接线：DOM 里有按钮、点了没反应");

    /* save.js：只有主存档键按槽分裂，第 1 槽沿用原键名 */
    assert.ok(/SLOT_COUNT = 3/.test(SAVE_SRC) && /"存档一"/.test(SAVE_SRC),
        "槽位数或默认人话名变了：帮助与按钮上的口径要一起改");
    assert.ok(/const slotKey = \(n\) => \(n <= 1 \? C\.STORAGE_KEY : C\.STORAGE_KEY \+ "_" \+ n\)/.test(SAVE_SRC),
        "第 1 槽换了键名＝老玩家存档原地蒸发（零迁移是这次设计的承重墙）");
    assert.ok(/localStorage\.setItem\(slotKey\(current\.value\.active\), raw\)/.test(SAVE_SRC)
        && /localStorage\.getItem\(slotKey\(current\.value\.active\)\)/.test(SAVE_SRC),
        "读／写有一侧还硬编码原键名：切槽后写 A 槽读 B 槽");
    assert.ok(/return clearSlot\(activeSlot\(\)\);/.test(SAVE_SRC), "clearSave 没改成「只清当前槽」");
    assert.ok(/savedAt: Date\.now\(\)/.test(SAVE_SRC), "payload 没打时间戳：卡面写不出「最近保存」");
    assert.ok(/\\u0000-\\u001f<>/.test(SAVE_SRC), "改名没剥控制符与尖括号");

    const sw = SAVE_SRC.slice(SAVE_SRC.indexOf("function switchSlot"), SAVE_SRC.indexOf("function saveGame"));
    assert.ok(/战斗或剧情进行中不能换存档/.test(sw), "换槽闸门没了：战斗定时器会打到新档的状态上");
    assert.ok(/GAME\.battleActive \|\| \(root\.StoryEngine && root\.StoryState && root\.StoryState\.isPlaying\)/.test(sw),
        "换槽闸门只查了一侧");
    assert.ok(sw.indexOf("saveGame(true)") < sw.indexOf('writeSlots({ active:') && sw.indexOf("location.reload()") > sw.indexOf('writeSlots({ active:'),
        "换槽顺序变了：不先落盘就挪指针＝切走那一局的进度没存；不重载＝画面挂着上一槽的运行时状态");

    /* 旁路键刻意留全局：跟着槽走会把跨周目成长切成三份互不相认的碎片 */
    assert.ok(/localStorage\.setItem\(NG_KEY, JSON\.stringify/.test(SAVE_SRC)
        && /localStorage\.setItem\(META_KEY, JSON\.stringify/.test(SAVE_SRC)
        && /localStorage\.getItem\(NG_KEY/.test(SAVE_SRC) && /localStorage\.getItem\(META_KEY/.test(SAVE_SRC),
        "NG+/结局/已读剧情被加了槽位后缀或读写不对称");
    assert.ok(!/NG_KEY \+ /.test(SAVE_SRC) && !/META_KEY \+ /.test(SAVE_SRC),
        "旁路键被 slotKey 分裂：跨周目永远只有 1/3 个结局的 bug 会换个形式回来");

    /* 口径要跟上：帮助写清三个槽位、切档语义与跨槽共享；README 的存档纪律同步 */
    assert.ok(/三个槽位/.test(HELP) && /跨槽共享/.test(HELP),
        "帮助没交代槽位数与「NG+/结局跨槽共享」");
    assert.ok(/整页重载/.test(HELP) && /连点两次/.test(HELP),
        "帮助没写明「换槽＝落盘后重载」与「清空＝旧重置的双点确认」");
    assert.ok(/调试选项/.test(HELP) && /重读当前槽/.test(HELP),
        "帮助没指出读取档搬去了哪里：玩家找不到，下一个改代码的人会以为它被删了");
    const README = fs.readFileSync(path.join(__dirname, "../README.md"), "utf8");
    assert.ok(/liyue_slots/.test(README) && /按槽分裂/.test(README),
        "README 的 js/save.js 那一行没记录键名分裂：下一个改存档的人会当成单槽");
    assert.ok(/重读当前槽/.test(README) && /调试选项/.test(README),
        "README 的操作清单没跟上：读取档已经挪进调试区");
    assert.ok(/\.slot-row|\.slots-menu/.test(CSS), "浮层没有样式：三份存档挤成一行纯文本");
});

test("CDN 缺失真的显示错误页并阻止启动，依赖齐全时不动界面", () => {
    const vm = require("node:vm");
    const marker = HTML.indexOf('bootstrap@5.3.0/dist/js/bootstrap.bundle.min.js"></script>');
    assert.ok(marker >= 0, "Bootstrap JS 入口不见了");
    const code = (HTML.slice(marker).match(/<script>([\s\S]*?)<\/script>/) || [])[1];
    assert.ok(code && code.indexOf("__dependencyError") >= 0, "CDN 脚本之后没有独立依赖检查");
    function run(win) {
        const panel = { hidden: true, textContent: "" };
        const app = { hidden: false };
        const text = {};
        Object.defineProperty(text, "textContent", { get: () => panel.textContent, set: (v) => { panel.textContent = v; } });
        const doc = {
            getElementById: (id) => id === "dependency-error" ? panel : id === "dependency-error-text" ? text : { hidden: true, textContent: "" },
            querySelectorAll: () => [app]
        };
        vm.runInNewContext(code, { window: win, document: doc });
        return { panel, app };
    }
    const noJq = run({ bootstrap: { Modal: {} } });
    assert.strictEqual(noJq.panel.hidden, false, "jQuery 缺失时仍对着静止界面");
    assert.ok(noJq.panel.textContent.includes("jQuery"), "错误页没点名缺哪一项");
    assert.strictEqual(noJq.app.hidden, true, "没有藏住游戏界面");
    const noBs = run({ jQuery: function () {}, __bootstrapCssFailed: true });
    assert.strictEqual(noBs.panel.hidden, false, "Bootstrap 缺失时没有错误页");
    assert.ok(noBs.panel.textContent.includes("JavaScript") && noBs.panel.textContent.includes("CSS"), "两种 Bootstrap 资源没有分别报错");
    const ready = run({ jQuery: function () {}, bootstrap: { Modal: {} } });
    assert.strictEqual(ready.panel.hidden, true, "依赖齐全也弹错误页");
    assert.strictEqual(ready.app.hidden, false, "依赖齐全却把游戏藏了");
    assert.ok(/if \(!\$ \|\| root\.__dependencyError\) return;/.test(MAIN_SRC), "主入口没有阻断在依赖错误之后");
});

test("存档菜单只在写操作成功后提示或刷新，存储失败有常驻入口", () => {
    assert.ok(/if \(root\.saveGame\(false\)\) renderSlots\(\);/.test(UI_SRC), "保存失败仍刷新槽位列表");
    assert.ok(/if \(root\.GameSave\.renameSlot\(slot, this\.value\)\)/.test(UI_SRC)
        && /槽名更新失败，原槽名已保留/.test(UI_SRC), "改名失败仍报成功");
    assert.ok(/if \(!root\.GameSave\.clearSlot\(slot\)\)/.test(UI_SRC)
        && /清空失败，存档仍在/.test(UI_SRC), "清槽失败仍继续刷新或重载");
    assert.ok(/onStorageFailure\(showStorageWarning\)/.test(UI_SRC), "存储失败没有接进常驻提示");
    assert.ok(/function showStorageWarning\(error\)\s*\{[\s\S]*?const el = document\.getElementById\("storage-warning"\);[\s\S]*?el\.textContent =/.test(UI_SRC),
        "存储失败文字写进了不存在的子节点，常驻告警会空白");
    assert.ok(!UI_SRC.includes('getElementById("storage-warning-text")'), "存储告警仍在查不存在的子节点");
    assert.ok(/id="storage-warning"/.test(HTML) && /id="modal-card-detail"/.test(HTML),
        "常驻告警或触屏全文轻层没有真实 DOM");
});

/* ---------------- 双标签页同槽：只说破、不同步（9 级返工：从「明确不做」缩小口径后落地） ---------------- */
test("双标签页同槽检测的静态护栏：有心跳、有可见性闸门，且绝不引入跨标签页同步", () => {
    assert.ok(/const HB_KEY = \(n\) => "liyue_hb_" \+ slotKey\(n\)/.test(SAVE_SRC),
        "心跳键没跟 slotKey 分裂：换槽检测会拿第 1 槽的心告第 2 槽警");
    assert.ok(/claimSlot\(current\.value\.active, true\)/.test(SAVE_SRC),
        "saveGame 不再续心跳：长会话 TTL 一过就成了裸奔状态");
    const ck = SAVE_SRC.slice(SAVE_SRC.indexOf("function checkSlotConflict"), SAVE_SRC.indexOf("function saveGame") > SAVE_SRC.indexOf("function checkSlotConflict") ? SAVE_SRC.indexOf("function saveGame") : SAVE_SRC.length);
    assert.ok(ck.indexOf("readConflictingBeat(") < ck.indexOf("claimSlot("),
        "checkSlotConflict 改成先写后读：自报家门会盖掉对方的令牌，冲突从此再也看不见");
    assert.ok(/if \(typeof document !== "undefined" && document\.hidden\) return null;/.test(SAVE_SRC),
        "可见性闸门没了或被裸写成 document.hidden：前者让后台标签页误报，后者会在没有 document 的宿主里炸穿读档链路");
    assert.ok(/addEventListener\("visibilitychange"/.test(SAVE_SRC),
        "回到前台不复查：玩家切回被覆盖的标签页照样蒙在鼓里");
    assert.ok(!/addEventListener\("storage"/.test(SAVE_SRC),
        "引入了 storage 事件同步＝踩回结案口径。这一族的边界是「只说破」：合并两份运行时状态是另一套工程，单人离线档不值这个钱");
    assert.ok(/另一个标签页/.test(SAVE_SRC) && /覆盖/.test(SAVE_SRC) && /\{ toast: true \}/.test(SAVE_SRC),
        "提示文案或出口变了：后果（后保存者覆盖）与救济（关掉一个／刷新另一个）都必须写进 toast");
});

/* ---------------- 🎭 流派共鸣（T1-A）：阈值只有一把尺，文案/结算/UI 三处都得跟着它 ---------------- */
test("🎭 流派共鸣的静态护栏：档位只写在 core 一处，四条结算出口都读它，帮助与配卡侧都交代了", () => {
    const BATTLE_SRC = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const tiers = (BATTLE_SRC.match(/const SCHOOL_TIERS = (.*);/) || [])[1];
    assert.ok(tiers, "battle.js 里没有 SCHOOL_TIERS：流派只剩卡面装饰，结算根本不认");
    ["6", "10", "1.1", "1.25"].forEach((n) => assert.ok(tiers.includes(n), `共鸣档位表缺 ${n}：${tiers}`));

    assert.ok(/GAME\.schoolCounts = countSchools\(GAME\.deployedCards\)/.test(BATTLE_SRC),
        "共鸣的账必须在开战时按部署区算一次，否则整场读的是空快照");
    assert.ok(/schoolMul: synergy\.mul/.test(BATTLE_SRC), "calcDamage 没吃到共鸣档：直伤/法术/破防三派白堆");
    assert.ok(/base = Math\.round\(b0 \* multiplier \* schoolMul\)/.test(BATTLE_SRC),
        "预估与结算不同一次取整：面板承诺的伤害实际打不出");
    assert.ok((BATTLE_SRC.match(/scaleStatusBundle\(card\./g) || []).length >= 4,
        "状态数值强度没跟着放大：🧪 上负面这条最大的流派仍然没有共鸣收益");
    const skip = (BATTLE_SRC.match(/const SCHOOL_SCALE_SKIP_KEYS = \{([^}]*)\}/) || [])[1] || "";
    ["dur", "duration", "chance", "permanent"].forEach((k) =>
        assert.ok(skip.includes(k), `时序/概率字段没进跳过表（${k}）：共鸣会顺手把状态拖长或把命中改高`));

    /* 阈值只许有一处：UI 与配卡诊断都回 core 读 */
    assert.ok(/schoolSynergyList/.test(UI_SRC) && !/SCHOOL_TIERS/.test(UI_SRC), "ui.js 自带了一份共鸣表");
    assert.ok(/root\.schoolSynergyList/.test(PLAYER_SRC) && !/SCHOOL_TIERS/.test(PLAYER_SRC), "配卡诊断自带了一份共鸣表");
    assert.ok(/id="deployed-synergy"/.test(HTML), "部署区没有 🎭 摘要容器：成型与否玩家看不见");
    /* 光「不抄表」不够，抄一个数也一样谎：画面那句「还没成型（同一流派要 N 张）」从前就是裸字面量，
       core 调档那天它自己变谎话，而上面那条只盯 SCHOOL_TIERS 这个 token 的护栏根本抓不到它。 */
    assert.ok(/root\.synergyThresholds/.test(UI_SRC), "ui.js 没有现取共鸣阈值的出口：那几档一定是抄的");
    assert.ok(!/要 \d+ 张/.test(UI_SRC), "ui.js 里出现了写死的门槛张数：共鸣档位只许 synergyThresholds 现取");
    assert.ok(/function renderDeployedSynergy\(\)[\s\S]*?\n    \}/.test(UI_SRC) &&
        /root\.synergyThresholds/.test(UI_SRC.slice(UI_SRC.indexOf("function renderDeployedSynergy"), UI_SRC.indexOf("\n    }", UI_SRC.indexOf("function renderDeployedSynergy")))),
        "🎭 摘要那句没走现取阈值：core 调档以后它照报旧数");
    /* 另一头同样重要：帮助里那两句的 6/10 与倍率也是抄来的字面量，而上面那条只核对 core 自家表自洽。
       现在把表里的档位现拼成断言去撞 `index.html`——core 抬档而帮助没联动，当场红。 */
    const tierPairs = (tiers.match(/\[\s*(\d+)\s*,\s*([\d.]+)\s*\]/g) || [])
        .map((x) => x.match(/(\d+)[\s,]+([\d.]+)/).slice(1, 3));
    assert.ok(tierPairs.length >= 2, "SCHOOL_TIERS 的形状读不出来，帮助那两句就对不上表：这条对撞失效");
    const helpDef = (HTML.match(/「🃏 卡牌管理」里的[\s\S]*?<\/p>/) || [""])[0];
    const helpRobot = (HTML.match(/<strong>🤖 按共鸣配卡：<\/strong>[\s\S]*?<\/p>/) || [""])[0];
    assert.ok(helpDef.length > 100 && helpRobot.length > 100,
        `帮助里那两句改头了（成型定义 ${(helpDef || "").length} 字、处方 ${(helpRobot || "").length} 字），这条对撞的锚点得跟着换`);
    tierPairs.forEach(([n, mul]) => {
        assert.ok(helpDef.includes(`>${n} 张<`), `帮助讲「几张成型」没提 ${n} 张：core 的档位表改了没联动帮助`);
        assert.ok(helpDef.includes(`>×${Number(mul)}<`), `帮助讲共鸣倍率没提 ×${mul}：core 的表改了没联动帮助`);
        assert.ok(helpRobot.includes(`>${n} 张<`), `🤖 那句处方没提 ${n} 张这一档：core 的表改了没联动帮助`);
    });
    /* 💰 费用分布＝「只做显示」那一条的落地：处方换成现读的数，一个数值都不许跟着动 */
    assert.ok(/id="deployed-cost"/.test(HTML), "部署区没有 💰 费用分布容器");
    assert.ok(/function renderDeployedCost/.test(UI_SRC) && /\n        renderDeployedCost\(\);/.test(UI_SRC),
        "💰 费用分布没画，或画了没接进 renderDeployed");
    assert.ok(/GAME\.player && GAME\.player\.mpMax/.test(
        UI_SRC.slice(UI_SRC.indexOf("function renderDeployedCost"), UI_SRC.indexOf("function renderDeployed()"))),
        "💰 那一行不再对照灵力上限来切：费用在本作唯一的硬闸（费 > mpMax 的卡整场放不出，配卡诊断①同一把尺）没人报");
    assert.ok(!/8~10 张 0~5 费/.test(HTML),
        "那句给不了的处方还在：一回合打几张、每回合回多少蓝都随等级与上限走，抄一个定数就是两头说");

    /* 5% 防御地板与擦伤区间同样只许有一处：结算、预估、期望复算三处读同一份常数，
       抄第二份的结局是「面板说 79、实际打 68」——那条捷径还顺手把均值用错了（0.125 而非 0.15） */
    assert.ok(/const DEF_FLOOR_RATE = 0\.05, GRAZE_MIN = 0\.05, GRAZE_SPAN = 0\.20;/.test(BATTLE_SRC),
        "battle.js 没把地板/擦伤区间提成常数：physicalHitExpectation 会跟 calcDamage 各说各话");
    const calcSeg = BATTLE_SRC.slice(BATTLE_SRC.indexOf("function calcDamage"), BATTLE_SRC.indexOf("function physicalHitExpectation"));
    assert.ok(calcSeg.length > 1500 && !/\* 0\.05/.test(calcSeg) && !/Math\.random\(\) \* 0\.2/.test(calcSeg),
        "calcDamage 里又出现裸字面量（0.05 / ×0.20）：常数该走 DEF_FLOOR_RATE / GRAZE_MIN / GRAZE_SPAN");
    const hintSeg = UI_SRC.slice(UI_SRC.indexOf("function enemySchoolHint"), UI_SRC.indexOf("function summonerNameOf"));
    assert.ok(hintSeg.length > 800, "找不到 enemySchoolHint 这一段（改名了？护栏跟着改）");
    assert.ok(/root\.physicalHitExpectation/.test(hintSeg), "流派针对自己算物理期望：又会跟结算「擦伤排在减防之前」这条链打脸");
    assert.ok(/schoolSynergyList\(GAME\.deployedCards/.test(hintSeg), "流派针对没读部署区的共鸣档位，报的是没加成过的倍率");
    assert.ok(!/0\.875/.test(hintSeg), "旧捷径（先减防再乘 1−0.875×闪）回来了：它把物理高估近两成");

    /* 帮助口径必须等于实现：阈值、放大什么、不放大什么、永久派豁免、按共鸣配卡真按档位分配 */
    const sStart = HELP.indexOf('id="help-school"');
    const sNext = HELP.indexOf('id="help-', sStart + 12);
    const schoolSec = sStart < 0 ? "" : (sNext > 0 ? HELP.slice(sStart, sNext) : HELP.slice(sStart));
    assert.ok(schoolSec.length > 200, "帮助里没有「🃏 流派与配卡」这一节");
    ["6 张", "×1.1", "10 张", "×1.25"].forEach((t) =>
        assert.ok(schoolSec.includes(t), `帮助「🃏 流派与配卡」没写共鸣口径 ${t}`));
    assert.ok(/不延长状态回合数/.test(HELP), "帮助没交代共鸣不碰时序");
    assert.ok(/永久派不吃共鸣/.test(HELP), "帮助没交代 🌟 永久派豁免");
    assert.ok(/按共鸣配卡[\s\S]{0,120}6 张[\s\S]{0,60}10 张/.test(schoolSec),
        "帮助没说实话：一键配卡的目标函数就是流派共鸣的 6/10 两档");
    assert.ok(/不认识本章的敌人/.test(schoolSec),
        "帮助没交代一键配卡的边界：它优化档位，不针对本章敌人（功能名不许夸大）");
    assert.ok(!/8~10 张才叫成型/.test(HTML), "旧口号（8~10 张才叫成型）没清掉：和引擎的 6/10 两说");
});

/* 帮助那一排括号写的是「当前卡池张数」，它是玩家决定要不要为一派做满 6 档的唯一依据。
   每加一批卡就重算一次是人的活儿，人总会漏（本批 11 张就漏过一轮），所以拿现读对撞钉住。 */
test("🎭 帮助里那排流派张数＝卡池现读：十一派逐档对撞，加卡不改这一排就是骗人", () => {
    const census = {};
    (GAME.data && GAME.data.cards || []).forEach((c) => {
        const s = globalThis.GameData.cardSchool(c);
        census[s] = (census[s] || 0) + 1;
    });
    /* 前置断言：普查真跑出了十一派。卡池被搬空时 forEach 一次都不跑，这条护栏会静默永绿 */
    assert.ok(Object.keys(census).length >= 11, `流派普查只算出 ${Object.keys(census).length} 类，这里量的不是真卡池`);
    const sStart = HELP.indexOf('id="help-school"');
    const sNext = HELP.indexOf('id="help-', sStart + 12);
    const schoolSec = sStart < 0 ? "" : (sNext > 0 ? HELP.slice(sStart, sNext) : HELP.slice(sStart));
    /* 一行括号里可能是一个数（法术（7））也可能是两个（破防与真伤（6 + 6）），按 chip 类名取 */
    const grab = (chip) => {
        const m = new RegExp('school-' + chip + '">[^<]*</span><strong>[^（]*（([\\d +]+)）').exec(schoolSec);
        assert.ok(m, `帮助里没有「${chip}」那一档的张数括号：这一排换了写法，护栏得跟着改，不许静默跳过`);
        return m[1].match(/\d+/g).map(Number);
    };
    [["arts", ["arts"]], ["pierce", ["pierce", "truex"]], ["debuff", ["debuff"]], ["payoff", ["payoff"]],
        ["guard", ["guard"]], ["sustain", ["sustain"]], ["perm", ["perm"]], ["hand", ["hand"]],
        ["seal", ["seal"]], ["atk", ["atk"]]].forEach((pair) => {
        const nums = grab(pair[0]);
        assert.strictEqual(nums.length, pair[1].length, `${pair[0]} 那一行括号里的数字个数与它声称的流派数不齐：${nums}`);
        pair[1].forEach((key, i) => assert.strictEqual(nums[i], census[key] || 0,
            `帮助写「${pair[0]}」是 ${nums[i]} 张，卡池现读 ${census[key] || 0} 张（${key}）`));
    });
});

/* ---------- 🐾 界兽的静态护栏 ----------
   这条链的卖点只有一句话：「它站的那一格不收费」。这句话由四处接线共同兑现——
   撒点只认干净草、走路不许中途改口、不占接触名额、实体不进存档。任何一处断开，
   界兽立刻从信号退化成噪声，而这四种退化在画面上长得一模一样。
   ⚠️ 2026-10-20：「实体不进存档」不再等于「界兽一切都不进档」——界级那两本册子（落过地的脸、
   见着过的脸）跟着整局走，记脸不记坐标；上面那三条接线尺量的就是这一本收据。 */
test("🐾 界兽的静态护栏：只站干净草、走路不改口、不开战也不抢帧、实体不入档", () => {
    assert.ok(/layBeasts\(map, ents, layer, st\)/.test(MAP_SRC),
        "撒点没排进 build() 的地段层之后：哪些草格收费还没算出来，界兽就站了上去");
    assert.ok(/map\.grid\[i\] !== M\.T\.PLANT \|\| layer\.hazard\.has\(i\) \|\| burned\.has\(i\)/.test(MAP_SRC),
        "撒点那一路不再排除收费格与烧过的灰：落脚这条信号当场是假的");
    assert.ok(/g\[i\] !== M\.T\.PLANT \|\| \(S\.terrain && S\.terrain\.hazard\.has\(i\)\)/.test(MAP_SRC),
        "它迈下一步时不再重判收费格：一句「我站的这格不收费」说到一半改口");
    assert.ok(/if \(e\.kind === "beast"\) continue;/.test(MAP_SRC),
        "界兽没被排除在接触仲裁之外：它要么会开战，要么会顶掉近处该拿的那一件");
    assert.ok(!/function checkContacts[\s\S]{0,2000}kind === "beast"\)? (triggerBattle|consume|pickItem)/.test(MAP_SRC),
        "界兽接上了收货或开战那条支路：它就成了一个会骗人的实体");
    assert.ok(/e\.kind === "beast" \? "#8b9b7a"/.test(MAP_SRC),
        "小地图没给它一档灰：亮色点在这一族里意思是「那儿有东西可拿」");
    /* 「不入档」管的是**实体**：界兽本来"此刻在不在"都不记账，白名单里给它开一栏就是把噪声写进存档。
       2026-10-14 起 save.js 合法地多出了 "beast" 这个词——那是委托一的**形态名**（蹲那一只兽），
       记的是"这一界的单还没交"，不是那只兽站在哪一格。所以这里逐处量名单，不再全文扫单词 */
    const bonusKinds = (SAVE_SRC.match(/b\.kind !== "(\w+)"/g) || [])
        .map((s) => /"(\w+)"/.exec(s)[1]);
    assert.ok(bonusKinds.length >= 3,
        "存档的补给格名单读不到了（现读 " + bonusKinds.length + " 项）：下面那两条断言失去对象，护栏会静默变绿");
    assert.ok(bonusKinds.indexOf("beast") === -1,
        "存档里给界兽开了实体栏：它本来「此刻在不在」都不记账，加一栏等于把噪声写进白名单");
    assert.ok(!/ROAM_TIERS = \[[^\]]*"beast"/.test(SAVE_SRC),
        "野怪补刷名单里混进了界兽：它会跟着存档刷回来，成了第二只「记在档上的环境噪声」");
    assert.ok(!/^\s+(beasts?|quarry)\s*:/m.test(SAVE_SRC),
        "mapState 白名单里多出一栏实体级界兽账：quarry／scouted／坐标这一族旗标一律不入实体档（能入档的只有下面点名的那两本界级册子）");
    /* 🧾 界级收据的三段接线（2026-10-20，①＋⑤ 共用这一份地基）：撒点记脸 → 白名单放行 → 图鉴唯一读点。
       断哪一段都只剩一半：只记不存＝读一次档分母与收据一起回零；存了不读＝图鉴还按章号摊；
       读点另立一处＝「还差几张」与「亮出来的那几张」各缩各的（2026-10-06 那回漏名字就是这个形状）。 */
    assert.ok(/st\.laidBeasts = faceBook\(st\.laidBeasts\);/.test(MAP_SRC)
        && /st\.metBeasts = faceBook\(st\.metBeasts\);/.test(MAP_SRC),
        "两本册子进 chapterState 时不再过同一把夹子：一档脏值（对象、数字、名册外的脸）会把图鉴那一行的分母算成 NaN 或摊出一张没人住过的牌");
    assert.ok(/if \(st\.laidBeasts\.length !== before && root\.saveGame\) root\.saveGame\(true\);/.test(MAP_SRC),
        "落地的脸记进册子却不落盘：建图期记的那一本，玩家还没走两步刷新就没了（⑤ 要的「跟整局走」正是这一次写）");
    assert.ok(/const metBook = chapterState\(S\.zid\)\.metBeasts;[\s\S]{0,200}metBook\.push\(e\.beast\);[\s\S]{0,80}root\.saveGame\(true\)/.test(MAP_SRC),
        "开了口的脸没并进这一界那本收据（或并了不落盘）：走到跟前它答了话，图鉴上那张牌却还是暗的");
    assert.ok(/laidBeasts: Array\.isArray\(e\.laidBeasts\)/.test(SAVE_SRC)
        && /metBeasts: Array\.isArray\(e\.metBeasts\)/.test(SAVE_SRC),
        "界级册子没进存档白名单：读档时被整栏丢掉，图鉴那句「还差几张」永远从「一张都没见着」重讲");
    /* 两把尺不许互相矛盾（2026-10-08）：🌺 同框原先在这里写死 2.2 格，而撒点要求两只至少隔 BEAST_GAP 的
       **曼哈顿**距离，折成欧氏下限是 hypot(2,2)=2.83 格——判定线画在落点永远到不了的地方，那 11 行台词
       实测一次都没演过（12 界 × 8 片共 188 对：进场即满足 0 对；把玩家停在兽群里挂机 96 秒仍 0 对）。
       ⚠️ 2026-10-21 这一手换了口径：BEAST_ECO_GAP 只剩**撒点聚类**那一级在用，同框的判定搬到玩家身上
       （站到两只中间，见 gamemap 的 BEAST_ECO_SLACK）。下面第一条钉的还是「聚类那一级不许独立成一个数」，
       后面三条钉新口径：判定尺读蹲看那一把、共线容差只有一处真源、判定里不许再出现两只之间的间距。 */
    const gapDef = /const BEAST_GAP = ([\d.]+);/.exec(MAP_SRC);
    const ecoDef = /const BEAST_ECO_GAP = ([^;]+);/.exec(MAP_SRC);
    assert.ok(gapDef && ecoDef, "撒点间距或同框判定尺读不到了：下面这条「两把尺同量」没有对象");
    assert.strictEqual(ecoDef[1].trim(), "BEAST_GAP",
        `撒点聚类那一级又独立成了一个数（现读 ${ecoDef[1].trim()}）：它一旦小于撒点的欧氏下限 ${(Math.hypot(+gapDef[1], +gapDef[1]) / 2).toFixed(2)} 格，那几行台词就成了没人看见的表`);
    const slackDef = /const BEAST_ECO_SLACK = ([\d.]+);/.exec(MAP_SRC);
    assert.ok(slackDef, "同框那把新尺（共线容差）不在 gamemap 里了：判定一改，map-engine 那条覆盖面账就没有真源可对撞");
    assert.strictEqual((MAP_SRC.match(/const BEAST_ECO_SLACK = /g) || []).length, 1,
        "BEAST_ECO_SLACK 写了两份：容差一分家，「站到中间」和「路过它俩附近」就分成两个数");
    const ecoBody = MAP_SRC.slice(MAP_SRC.indexOf("function ecoScene"), MAP_SRC.indexOf("/* 每只一界只开口一次"));
    assert.ok(/if \(da > BEAST_WATCH_R\) continue;/.test(ecoBody) && /if \(db > BEAST_WATCH_R\) continue;/.test(ecoBody),
        "同框那一手不再读蹲看那把尺（BEAST_WATCH_R）：要么新开了一格半径，要么判定又搬回两只身上了");
    assert.ok(!/BEAST_ECO_GAP|BEAST_ECO_SEE/.test(ecoBody),
        "同框的判定里又出现两只之间的间距／中点可见闸：这一手量的是人站的哪一格，不是两枚脸挨得多近");
    assert.ok(/da \+ db > Math\.hypot\(a\.x - b\.x, a\.y - b\.y\) \/ M\.TILE \+ BEAST_ECO_SLACK/.test(ecoBody),
        "「站到两只中间」那条共线判据不见了：只剩两边半径，等于把「在中间」放宽成「在它俩附近随便站着」");
    /* 🌱 名言聚类（2026-10-15）：撒点照着点名表把凑一对的两只往同框尺里放——map-engine 末尾那条
       「每一行都必须在某一片的落点上真凑得到」与其靠 96 片里的运气，不如让撒点照着台词去凑
       （实测：只加「树上族挨着树」那一层而不聚类，卯兔 🦜+🦫 从 3.61 格被拉到 16 格，那一行成了死字）。
       合身的一格都没有就回落 pool——身世尺（挨水／挨树）一条不放，宁可演不出那一句。 */
    assert.ok(/const mates = placed\.filter\(\(p\) => M\.BEAST_ECO_BY_PAIR\[\[p\.beast, k\.key\]\.sort\(\)\.join\("\+"\)\]\);/.test(MAP_SRC),
        "撒点不再照点名表聚类：🦜+🦫 那句「一个在树冠上，一个在树下」在 96 片里一句都演不出来（死行）");
    assert.ok(/if \(near\.length\) pool = near;/.test(MAP_SRC),
        "聚类没有「合身的一格都没有就回落 pool」那道闸：宁可演不出那一句，也不能把挨水／挨树的身世尺放掉");
    assert.ok(/placed\.push\(\{ x: cell\.x, y: cell\.y, arboreal: !!k\.arboreal, beast: k\.key \}\);/.test(MAP_SRC),
        "placed 不再带 beast 键：聚类按物种键找搭子时手里只有格子，名言表一整张都查不着");
    assert.ok(/🐾 界兽/.test(HELP) && /只站在不收费的格子上/.test(HELP)
        && /不开战、不占野怪名额、身上没有一行数值/.test(HELP)
        && /能拿走的是 ✊ 猜拳赢来的碎晶；图鉴里「这一界见过哪几张脸」只是记录/.test(HELP),
        "「🐾 界兽」这条帮助没落地：这套动物为什么不打仗、又能信到什么程度，只存在于代码里");
    assert.ok(!/不开战、不占野怪名额(?:(?!<\/li>)[\s\S]){0,200}不掉东西/.test(HELP),
        "界兽帮助又把「不掉东西」和「不占野怪名额」写在一起：✊ 猜拳会掉碎晶，图鉴也会记录见过的脸");
    const BEAST_MANUAL = readManual("docs/界兽与引路.md");
    assert.ok(!/不参战、不掉落、不进档|这一手不掉东西、不进账/.test(BEAST_MANUAL),
        "界兽说明还留着「不掉落、不进档」的旧承诺：猜拳碎片与图鉴收据都已经进账");
    assert.ok(/跟随状态不进存档/.test(BEAST_MANUAL)
        && /赢家除那句真账外，还落一枚蓝档碎片/.test(BEAST_MANUAL),
        "界兽说明没把跟随状态与猜拳掉落分开：前者不落档，后者确实掉碎片");
    assert.ok(/只跟着障带走/.test(HELP) && /几十步一步也不会少/.test(HELP),
        "引路那只的覆盖面与价码没写清：玩家会以为跟着它走就能省掉绕行这一笔");
    /* 图例与「🐾 界兽」条不许再靠一串硬写的脸把关：名册改一枚，文案就得跟着改，
       而硬写的那串一旦和物种表分家，画面上多出来的脸就没有对处了。这里改成**现读**——
       拿物种表里每一只的「脸＋名」去两处文案里点名，缺一处就红。 */
    const legend = /🧭 图例：[\s\S]*?<\/li>/.exec(HELP);
    const beastEntry = /🐾 界兽（会动、但不打仗的那些）[\s\S]*?<\/li>/.exec(HELP);
    assert.ok(legend, "「🧭 图例」那条不见了：现读没有落脚处");
    assert.ok(beastEntry, "「🐾 界兽」那条整条不见了：现读没有落脚处");
    const KINDS = Object.keys(MAPDATA.BEAST_KINDS);
    /* 前置断言：物种表要是被整体搬空，forEach 会一次都不跑，护栏就静默变成永绿 */
    assert.ok(KINDS.length >= 18, "物种表只剩 " + KINDS.length + " 枚：比既有的十八只还少，护栏无从点名（2026-10-06 起含 🐠 🐡 🐢）");
    KINDS.forEach((k) => {
        const b = MAPDATA.BEAST_KINDS[k];
        assert.ok(legend[0].includes(b.emoji + " " + b.label),
            `图例里没有 ${b.emoji} ${b.label}：画面上会出现这张脸，玩家却不知道它叫什么`);
        assert.ok(beastEntry[0].includes(b.emoji + " " + b.label),
            `「🐾 界兽」条目里没有 ${b.emoji} ${b.label}：这套动物为什么不打仗，唯独少了它这一只`);
    });
    /* ---------- 🐟 水栖那一族：话、接线、脸三处要对同一件事 ----------
       这一族说的是与别的脸相反的一句话：它站的不是草，是水。水本来就走不通，
       所以它既轮不到「不收费」也做不到「让开」。三处断任何一处，玩家看到的都是一条会骗人的鱼：
       帮助说不清（他以为是块能踩的浅水）／代码不许它下水（那是张贴图）／WALKABLE 被动过（那句硬规矩当场作废）。 */
    const AQUA = KINDS.filter((k) => MAPDATA.BEAST_KINDS[k].aquatic);
    assert.ok(AQUA.length >= 1, `物种表里没有一枚标了 aquatic：水栖那一族整族不见了，下面这一圈会一路绿着没测到`);
    assert.strictEqual(MAPDATA.WALKABLE[MAPDATA.T.WATER], false,
        "水被改成可走的了：为了撒一条鱼而把「水过不去」动掉，障带那一族的地基就塌了");
    AQUA.forEach((k) => {
        const b = MAPDATA.BEAST_KINDS[k];
        assert.ok(beastEntry[0].includes("水"), `${b.label} 是水栖，「🐾 界兽」条却没提水：玩家查不到它为什么站在那一格水上`);
    });
    /* 「养得活鱼的水有多大」这句数话由 gamemap 的那个下限说了算，文案一处不许自己写数 */
    const pond = /const POND_MIN = (\d+);/.exec(MAP_SRC);
    assert.ok(pond, "gamemap 里的水片下限不见了：帮助那句「至少几格」没有真源可对");
    assert.ok(beastEntry[0].includes("至少 " + pond[1] + " 格"),
        `帮助没写或写错了水片下限（现读 ${pond[1]} 格）：玩家会以为任何一洼水里都该有条鱼`);
    assert.ok(/if \(b\.cells\.length < POND_MIN \|\| !b\.shore\) return;/.test(MAP_SRC),
        "撒点不再筛水片：一小洼雨水里也摆一条鱼，这一句信号就成了噪声");
    /* 下一步只认水格——连「自家那一片」都不用查表：与它四邻相连的水按定义就在同一片里 */
    assert.ok(/if \(e\.aquatic\) \{[\s\S]{0,80}g\[i\] !== M\.T\.WATER\) return;/.test(MAP_SRC),
        "水栖那一只的游动口没了：它会被陆兽那一路判成「四面不是草」，从此钉在水面上一格不挪");
    assert.ok(/if \(k\.aquatic\) \{/.test(MAP_SRC),
        "撒点那一路不再给水栖单独选格：🐟 会被扔到草上，画面上就是一张贴着草地游的鱼");

    /* ---------- 🦀 水边那一族：多出来的那半句话也要三处对齐 ----------
       它与 🐟 说的是相反的两种水：鱼在那一格水里，蟹在岸上那一格。所以它的话是
       「这一格踩得住，而且一步就是水」，兑现它的是候选尺（挨水才给落点）、走路口（不许走进草深处）、
       文案（挨着水不等于过得去——缺口那一句仍然只归 🦆）。三处任一断开，画面上就是一只说假话的蟹。 */
    const SHORE = KINDS.filter((k) => MAPDATA.BEAST_KINDS[k].shore);
    assert.ok(SHORE.length >= 1, "物种表里没有一枚标了 shore：水边那一族整族不见了，下面这一圈会一路绿着没测到");
    /* 树上族（🦜🐿️）后来也进了这一句：落点尺是 shore（四邻里有一格水）→ arboreal（挨着树）→ 全格三档，
       正则跟着三档走——只钉前一档等于下次再收一层时这条又会凭空白红 */
    assert.ok(/const base = k\.shore \? clean\.filter\(\(c\) => nearWater\(map, c\.x, c\.y\)\)\s*:\s*k\.arboreal \? clean\.filter\(\(c\) => nearTree\(map, c\.x, c\.y\)\) : clean;/.test(MAP_SRC),
        "撒点不再收「四邻里有一格水」这一层：🦀 会落到草深处，那半句「一步就是水」当场是假的");
    assert.ok(/if \(e\.shore && !nearWater\(S\.map, x, y\)\) return;/.test(MAP_SRC),
        "水边那一只的迈步不再重判水边：它走两步进了草里，落脚与挨水这两句就一起作废");
    assert.ok(/aquatic: !!k\.aquatic, shore: !!k\.shore,/.test(MAP_SRC),
        "实体上没带 shore 标记：撒点与走动那两处只能靠物种表反查，而走动时手里只有实体");
    assert.ok(/一步就是水/.test(beastEntry[0]) && /挨着水不等于过得去/.test(beastEntry[0]),
        "「🐾 界兽」条没写水边那一族的多出来那半句、或没写它不引路：玩家会以为蟹站着的方向就是缺口");

    /* ---------- 🎣 垂钓：这一族唯一的新动词，所以它的数只许有一处真源 ----------
       三个数（时长／额度／回血）散在 gamemap、save、HUD、帮助四处抄写过就一定会分家：
       存档封顶分家＝读档把两尾读成三尾（或把账吞掉），帮助分家＝玩家照旧文案算价码。 */
    const FISH_MS = /const FISH_MS = (\d+);/.exec(MAP_SRC);
    const FISH_Q = /const FISH_QUOTA = (\d+);/.exec(MAP_SRC);
    const FISH_H = /const FISH_HEAL = ([\d.]+);/.exec(MAP_SRC);
    assert.ok(FISH_MS && FISH_Q && FISH_H, "gamemap 里垂钓那三个数读不到：下面的对撞没有真源");
    assert.strictEqual(Number(FISH_MS[1]) % 1000, 0, "垂钓时长不是整秒：HUD 那句「还剩几秒」会报出小数");
    assert.ok(/stepFishing\(dt, ts\);/.test(MAP_SRC) && /🎣 屏息候鱼/.test(MAP_SRC),
        "垂钓没接进地图循环或 HUD 没那行读数：站三秒是个玩家看不见的黑盒");

    /* 价码必须比本界物产那一株薄：垂钓是「站三秒就有」的易得收益，压过采集就是把采集那一手作废 */
    const herb = /const HERB_HEAL_PERCENT = ([\d.]+);/.exec(fs.readFileSync(path.join(__dirname, "../js/core/terrain.js"), "utf8"));
    assert.ok(herb, "terrain 里的物产回血率读不到：这一条比较没有真源");
    assert.ok(Number(FISH_H[1]) < Number(herb[1]),
        `一尾钓回 ${(Number(FISH_H[1]) * 100).toFixed(0)}%，而采一株物产回 ${(Number(herb[1]) * 100).toFixed(0)}%：易得的那一只比费力的那只更肥，采集就成了多余动作`);
    /* 帮助里的三个数一律从源现推，不抄文案里那几个字（变异拆过：改了 FISH_QUOTA 只改文案会一路绿） */
    assert.ok(new RegExp(`不动 ${Number(FISH_MS[1]) / 1000} 秒`).test(HELP),
        `帮助那句等待时长与源不同（现算 ${Number(FISH_MS[1]) / 1000} 秒）`);
    assert.ok(HELP.includes(`${FISH_Q[1]} 尾`), `帮助那句「每界几尾」与源不同（现算 ${FISH_Q[1]} 尾）`);
    assert.ok(new RegExp(`回 <strong>${Math.round(Number(FISH_H[1]) * 100)}% 最大生命</strong>`).test(HELP),
        `帮助那句回血率与源不同（现算 ${Math.round(Number(FISH_H[1]) * 100)}%）`);
    /* 刻意不开输入通道：键鼠与触屏都只有「走」这一个动作，所以钓法写成「站住」。
       方向键表里冒出第五个键＝这条设计被推翻，而触屏那边不会跟着长出一个按钮。 */
    const mk = /const MOVE_KEYS = \{([\s\S]*?)\n    \};/.exec(MAP_SRC);
    assert.ok(mk, "MOVE_KEYS 读不到：「不开新输入通道」这一条没有落脚处");
    assert.ok(!/fish|钓|Fish|摇|泉|shak|spr/i.test(mk[1]),
        "方向键表里冒出了垂钓／摇树／掬水键：这一族把代价写成脚程，不新增按键（三个动词共用同一道禁入）");
    assert.ok(/🎣 垂钓/.test(HELP) && /没有按键|不用按键/.test(HELP),
        "帮助没交代 🎣 这一手，或没写明它不要按键：玩家会在岸边找一根并不存在的按钮");

    /* ---------- 🌳 摇树 / 💧 泉眼：与 🎣 同族的两个三秒读条，四个新数也各只有一处真源 ----------
       帮助里的数一律从源码现推（改了 SHAKE_HEAL 只改文案＝玩家照旧价码摇树，变异拆过）；
       价码一薄一厚是设计不是笔误，一条一条钉死，倒挂就把采药那一手作废。 */
    const SHAKE_MS = /const SHAKE_MS = (\d+);/.exec(MAP_SRC);
    const SHAKE_H = /const SHAKE_HEAL = ([\d.]+);/.exec(MAP_SRC);
    const SPRING_MS = /const SPRING_MS = (\d+);/.exec(MAP_SRC);
    const SPRING_MANA = /const SPRING_MANA = ([\d.]+);/.exec(MAP_SRC);
    const SPRING_MIN = /const SPRING_MIN = (\d+);/.exec(MAP_SRC);
    assert.ok(SHAKE_MS && SHAKE_H && SPRING_MS && SPRING_MANA && SPRING_MIN,
        "摇树／泉眼那几个数在 gamemap 里读不到：下面的对撞没有真源");
    assert.strictEqual(Number(SHAKE_MS[1]) % 1000, 0, "摇树时长不是整秒：HUD 那句「还剩几秒」会报出小数");
    assert.strictEqual(Number(SPRING_MS[1]) % 1000, 0, "掬水时长不是整秒：同上");
    assert.ok(/stepShake\(dt, ts\);/.test(MAP_SRC) && /stepSpring\(dt, ts\);/.test(MAP_SRC),
        "摇树／泉眼没接进地图循环：站三秒是个玩家看不见的黑盒");
    assert.ok(/🌳 摇树候果/.test(MAP_SRC) && /💧 掬水而饮/.test(MAP_SRC),
        "HUD 上没有摇树／掬水那两行读数：读条进度玩家看不见");
    /* 价码一薄一厚：满林都是的树必须比水边那一尾薄，倒挂＝「站三秒」这族收益倒挂、采药作废 */
    assert.ok(Number(SHAKE_H[1]) < Number(FISH_H[1]),
        `摇一回树回 ${(Number(SHAKE_H[1]) * 100).toFixed(0)}%，比一尾钓的 ${(Number(FISH_H[1]) * 100).toFixed(0)}% 还厚：树比鱼好摇，价码反超就是把易得的那一只供成了大爷`);
    /* 泉眼补的是蓝，与垂钓的血各补各的：改成一并回血，两本账并成一本，跑图那一手再没有补给 */
    assert.ok(/applyItemReward\(\{ manaPercent: SPRING_MANA \}\)/.test(MAP_SRC),
        "泉眼不再补灵力（manaPercent）：这一手补的是跑图那一手的蓝，改回血就与垂钓并成一本账");
    /* 帮助里的四个数从源现推，一个都不许抄文案 */
    assert.ok(new RegExp(`站住 ${Number(SHAKE_MS[1]) / 1000} 秒`).test(HELP),
        `帮助那句摇树等待时长与源不同（现算 ${Number(SHAKE_MS[1]) / 1000} 秒）`);
    assert.ok(new RegExp(`站到一眼泉上 ${Number(SPRING_MS[1]) / 1000} 秒`).test(HELP),
        `帮助那句掬水等待时长与源不同（现算 ${Number(SPRING_MS[1]) / 1000} 秒）`);
    assert.ok(new RegExp(`回 <strong>${Math.round(Number(SHAKE_H[1]) * 100)}% 最大生命</strong>`).test(HELP),
        `帮助那句摇树回血率与源不同（现算 ${Math.round(Number(SHAKE_H[1]) * 100)}%）`);
    assert.ok(new RegExp(`回 <strong>${Math.round(Number(SPRING_MANA[1]) * 100)}% 灵力</strong>`).test(HELP),
        `帮助那句掬水回蓝率与源不同（现算 ${Math.round(Number(SPRING_MANA[1]) * 100)}%）`);
    /* 配额：树按图幅档（现读档位表推 2~3），泉恒两眼——「每界几棵树」是玩家规划路线的第一印象 */
    const SQ = MAPDATA.SHAKE_QUOTA;
    assert.ok(SQ && typeof SQ.SMALL === "number", "SHAKE_QUOTA 没导出：摇树配额这句对撞没有真源");
    const qMin = Math.min(...Object.keys(SQ).map((k) => SQ[k])), qMax = Math.max(...Object.keys(SQ).map((k) => SQ[k]));
    assert.ok(HELP.includes(`${qMin}~${qMax} 棵树`),
        `帮助那句「每界几棵树」与档位表不同（现算 ${qMin}~${qMax} 棵）：改了档位额度没改文案，玩家读到的是旧账`);
    assert.ok(HELP.includes(`${MAPDATA.SPRING_QUOTA} 眼`),
        `帮助那句「每界几眼泉」与源不同（现算 ${MAPDATA.SPRING_QUOTA} 眼）`);
    assert.ok(HELP.includes(`${SPRING_MIN[1]} 格的活水`),
        `帮助那句泉眼门槛与源不同（现算 ≥${SPRING_MIN[1]} 格）`);
    /* 两本界内账都得落存档白名单（与 🎣 fished 同一条口径）：漏了＝刷新一次摇过的树复活、
       饮过的泉回蓝，配额变成无限供。摇过哪几棵记格子索引数组，饮过几眼记计数。 */
    /* 上限必须**引真源**，不是抄一个同值的数（2026-10-16 审计后从「抄 2 再断言 == SPRING_QUOTA」
       升级过来：那种写法管不了「抄了个同值字面量」——真源哪天改成 3，白名单还留着 2 也照样绿）。 */
    assert.ok(/springs: capped\(MD && MD\.SPRING_QUOTA, int\(e\.springs, 0\)\)/.test(SAVE_SRC),
        "存档白名单里的 springs 不再引 mapdata 的 SPRING_QUOTA（又改回抄一个数字了）：真源一改就静默失同步，两本账各说各话");
    assert.ok(/const shaken = Array\.isArray\(e\.shaken\)/.test(SAVE_SRC),
        "存档白名单里没有 shaken 那一行：摇过的树读档即复活，每界那 2~3 棵变成无限树");
    /* 宁缺毋滥那两处空缺是设计事实（辰龙无树、戌狗无水），写进帮助才算数 */
    assert.ok(/辰龙全图一棵树都没有/.test(HELP) && /戌狗整界寻不出一格活水/.test(HELP),
        "帮助没写摇树／泉眼的宁缺毋滥：玩家会在终章找一棵并不存在的果树、在戌狗找一眼并不存在的泉");
    /* 一处只戴一张牌（2026-10-16 反口）：原先「钓点格上照样能饮泉」的共存口径，在渔位上牌之后
       变成同一格戴两张牌（🎣 给血、💧 给蓝），玩家分不清脚下结的是哪一本账。现口径：选点阶段就
       把泉眼格排除掉，两条计时各认各的格、各结各的账。这一句是返工记录，别再改回同格共存。 */
    assert.ok(/不落在同一格/.test(HELP),
        "帮助没写「渔位与泉眼不落在同一格」：旧的同格共存文案会让玩家在泉眼上等鱼，等三秒什么都没有");
    assert.ok(/🌳 摇树/.test(HELP) && /💧 掬水/.test(HELP) && /没有按键/.test(HELP),
        "帮助没交代 🌳／💧 这两手，或没写明它们不要按键：玩家会去翻一张并不存在的按键表");

    /* ---------- 🌊 潮信：一拍多长、一拍最多动几格，同样只许有一处真源 ----------
       那两个数住在 mapdata（与跑鞋那口气同一张表），gamemap 只许引它、不许自带一个同值的字面量；
       帮助那句「几秒换一拍」「最多动几格」「一轮的拍序」全部从源现推（改了源只改文案会一路绿）。 */
    assert.ok(typeof MAPDATA.TIDE_PHASE_MS === "number" && typeof MAPDATA.TIDE_MAX_CELLS === "number",
        "mapdata 没导出 TIDE_PHASE_MS／TIDE_MAX_CELLS：下面那几条对撞没有真源");
    assert.strictEqual(MAPDATA.TIDE_PHASE_MS % 1000, 0, "一拍不是整秒：HUD 那句「几秒后转平」会报出小数");
    assert.ok(/const TIDE_PHASE_MS = M\.TIDE_PHASE_MS;/.test(MAP_SRC) && /const TIDE_MAX_CELLS = M\.TIDE_MAX_CELLS;/.test(MAP_SRC),
        "gamemap 不再引 mapdata 那两个数（改成自带字面量了）：真源一改，潮的时长与预算两处各说各话");
    assert.ok(/stepTide\(dt, ts\);/.test(MAP_SRC) && /🌊 涨潮/.test(MAP_SRC) && /🌊 退潮/.test(MAP_SRC) && /head = "🌊 " \+ TIDE_WORD\[t\.level\]/.test(MAP_SRC),
        "潮没接进地图循环、缺了换拍那句播报、或 HUD 少了 🌊 那一行读数：换拍成了玩家看不见的黑盒");
    assert.ok(new RegExp(`每 <strong>${MAPDATA.TIDE_PHASE_MS / 1000} 秒</strong>换一拍`).test(HELP),
        `帮助那句一拍多长与源不同（现算 ${MAPDATA.TIDE_PHASE_MS / 1000} 秒）`);
    assert.ok(HELP.includes(`一拍最多动 ${MAPDATA.TIDE_MAX_CELLS} 格`),
        `帮助那句一拍预算与源不同（现算最多动 ${MAPDATA.TIDE_MAX_CELLS} 格）`);
    /* 一轮的拍序与「一半时辰看得见原貌」都由那张拍序表现推，抄不得 */
    const TO = /const TIDE_ORDER = \[([^\]]*)\];/.exec(MAP_SRC);
    const TW = /const TIDE_WORD = \{([^}]*)\};/.exec(MAP_SRC);
    assert.ok(TO && TW, "gamemap 里读不到拍序表或拍名表：「一轮几拍」这句没有真源");
    const beats = TO[1].split(",").map((s) => s.trim().replace(/"/g, "")).filter(Boolean);
    const beatWord = {};
    TW[1].split(",").forEach((kv) => {
        const p = kv.split(":");
        if (p.length === 2) beatWord[p[0].trim()] = p[1].trim().replace(/"/g, "");
    });
    const orderLine = beats.map((b) => String(beatWord[b] || "").replace(/潮/g, "")).join(" → ");
    assert.ok(orderLine.length > 3 && HELP.includes(orderLine),
        `帮助那句一轮的拍序与源不同（现算 ${orderLine}）：改了拍序没改文案，玩家算的等待时长是上一轮的`);
    const flatBeats = beats.filter((b) => b === "level").length;
    assert.strictEqual(flatBeats * 2, beats.length,
        `一轮 ${beats.length} 拍里「平」只占 ${flatBeats} 拍：帮助那句「一半时辰看得见原貌」不再成立`);
    assert.ok(/一半时辰/.test(HELP),
        "帮助没说「这一界有一半时辰就是生成那一版」：平潮夹在涨与退中间是设计，不是笔误");
    /* 潮位这本账永远不许进存档白名单：派生账落盘＝把一池死水存进档，读档还回涨 */
    assert.ok(!/tide/i.test(SAVE_SRC),
        "save.js 里冒出了 tide：潮位是每次建图现算的派生账，落盘就是把一池死水存进了档");

    /* 名册上那一串总数（2026-10-04 加 🐦 🐿️ 之前的「这十一张脸」）追不上物种表：
       这一句只许说「每一张脸都有身世」，数量由上面那圈点名负责——写死一个数就是埋一颗雷。 */
    assert.ok(!/这[一二三四五六七八九十百]+张脸/.test(beastEntry[0]),
        "「🐾 界兽」条又写回了硬写的脸数总数：物种表加一枚它就旧，这一句不许带数");
    /* 只数的口径也不许只对文案不对表：2026-10-04 起额度跟图幅档位走（`BEAST_QUOTA`），
       帮助里那句「哪几界三只」是一句能被名册推翻的话——现算出来逐字对撞，一个章名都不抄。 */
    const Q = MAPDATA.BEAST_QUOTA, ORDER = globalThis.GameConst.CHAPTER_ORDER, META = globalThis.GameConst.CHAPTER_META;
    assert.ok(Q && typeof Q.WIDE === "number", "BEAST_QUOTA 没导出：下面的对撞没有真源");
    assert.strictEqual(Q.SMALL, Q.DEFAULT, "教学界与常规界的额度不再同数：帮助那句「两只」得拆开写");
    assert.strictEqual(Q.WIDE, Q.GATE, "宽界与障带界的额度不再同数：帮助那句「三只」得拆开写");
    const threeRealms = ORDER.filter((z) => ["WIDE", "GATE"].indexOf(MAPDATA.CHAPTER_SIZE[z] || "DEFAULT") !== -1)
        .map((z) => META[z].name).join("·");
    /* 汉字数字从档位现推，不抄文案里那几个字：变异拆过——把 WIDE/GATE 整档按回 2，
       只点章名的那一版一个字都不红（章名没变，变的只是数量），这句「三只」就成了死话。 */
    const NUM = { 1: "一", 2: "两", 3: "三", 4: "四", 5: "五", 6: "六", 7: "七", 8: "八" };
    const word = (n) => { assert.ok(NUM[n], "档位额度 " + n + " 只超出汉字数词的写法范围：帮助那句得另写"); return NUM[n]; };
    assert.ok(beastEntry[0].includes(`${threeRealms}那样宽的界${word(Q.WIDE)}只，终章也${word(Q.COLOSS)}只`),
        `帮助点名的只数与现算不同（现算：宽界 ${Q.WIDE} 只、终章 ${Q.COLOSS} 只，宽的那几界 ${threeRealms}）：改了档位额度没改文案，玩家读到的是旧账`);
    assert.ok(beastEntry[0].includes(`教学界与常规界${word(Q.SMALL)}只`),
        `帮助那句「教学界与常规界几只」与现算不同（现算：${Q.SMALL} 只）`);
    const maxQ = Math.max(...Object.keys(Q).map((k) => Q[k]));
    assert.ok(beastEntry[0].includes(`一到${word(maxQ)}只`),
        `帮助开头那句「一到几只」与档位上限不同（现算：最多 ${maxQ} 只）：这一句是玩家对这套动物的第一印象`);
    assert.ok(!/住着一两只/.test(beastEntry[0]),
        "「🐾 界兽」条还写着每界一两只：只数跟图幅走那句话等于没落地");
    /* 引路那一支的只数同理：它等于「有 band 的物种有几枚」，不是文案里的一个三。
       加一档障带材质（第四种门）时这一句必须跟着改，否则玩家数出来的脸与这句话不同。 */
    const guides = KINDS.filter((k) => MAPDATA.BEAST_KINDS[k].guide);
    assert.ok(guides.length >= 3, `认得出障带的物种只剩 ${guides.length} 枚：下面点名的这一圈没有落脚处`);
    assert.ok(beastEntry[0].includes(`引路那${word(guides.length)}只只跟着障带走`),
        `帮助写引路的只数与物种表对不上（现读带方位话的 ${guides.length} 枚：${guides.map((k) => MAPDATA.BEAST_KINDS[k].label).join("·")}）`);
    guides.forEach((k) => {
        const b = MAPDATA.BEAST_KINDS[k];
        assert.ok(beastEntry[0].includes(b.emoji + " " + b.label),
            `引路名单里少了 ${b.emoji} ${b.label}：它认这一档的门，玩家却在帮助里查不到它`);
    });
    /* 引路那句话不许再长在渲染侧：它由物种自己那一档的外皮给，写死一处＝岩獾与赤狐说的是水带的话 */
    assert.ok(!/不肯湿脚/.test(MAP_SRC) && /BARRIER_PROSE\[e\.band\]/.test(MAP_SRC),
        "引路的台词又硬写回 gamemap.js：加一档材质时没人记得改它，那一界的引路就成了假提示");
});

/* ---------- 🐾 图鉴分档的静态护栏 ----------
   玩家那句话是「界兽不要放在每一屏的最下面」。它在代码里只有一种真兑现法：两档各占整屏、
   由分类条切换、界兽的渲染口只长在它那一档里。只要源码还能读出「敌人渲染完再把名册接在后面」
   这条路径，它就仍是每一屏底下那一截——而两种写法在画面上长得一模一样，肉眼分不出来。 */
/* ---------- 🎣 渔位（2026-10-16）：钓鱼从「水边处处钓得」收成「岸上两枚牌」 ----------
   旧行为下鱼塘格局是 辰龙 731 格可钓／卯兔 1.6 格 这种量级差，而「每界两尾」这个额度
   玩家在图上完全看不见——没牌就是没规划，走过去撞上才算数。改法：渔位额度从尾数派生
   （不许另写一个数）、选点只认种子、与泉眼不同格、钓过那一处牌就灭。

   ⚠️ 这一段原先寄居在「🐾 界兽的静态护栏」那条 268 行的杂烩用例里（改它是ր新 actions 时
   顺手放在了它读到的地方）。后果不是漏酒而是漏名字：任何一处渔位源码改形，报出来的是
   「界兽」红 —— 维护者照名字去查野兽那一族，白跑一趟。2026-10-16 变异刀 A／D 就是这么被
   误导过一次，故独立成条：红了就该报渔位。 */
test("🎣 渔位的静态护栏：额度派生不许另写数、建图接线、存档收「册子」不收「尾数」、种子吃片号、帮助写明不同格", () => {
    const SPOT_Q = /const FISH_SPOT = FISH_QUOTA;/.exec(MAP_SRC);
    assert.ok(SPOT_Q, "gamemap 里没有 `const FISH_SPOT = FISH_QUOTA`：渔位额度不再是派生值，两处各写一个数＝有一张看得见却已经没鱼的牌");
    assert.ok(/layFishSpots\(map, ents, layer, st\)/.test(MAP_SRC) && /function layFishSpots/.test(MAP_SRC),
        "渔位没有接进建图流程：地上没有 🎣 牌，两尾额度又变回看不见的黑盒");
    assert.ok(/function fishSpotAt/.test(MAP_SRC) && /function fishLeft/.test(MAP_SRC),
        "没有 fishSpotAt / fishLeft 这对读点：HUD 那句「还剩几处」无从现推，只能抄文案");
    assert.ok(/st\.fishedSpots/.test(MAP_SRC),
        "钓完没有把那一处记进 fishedSpots：牌灭不掉，一处可以钓两尾");

    /* 🎣 钓过哪几处是「格子索引册子」不是「尾数」：地上有牌，牌就得说得清这一处还有没有鱼，
       只数尾数做不到（同一处钓两尾、另一处那张牌还亮着＝假牌）。存档白名单必须收这一册。 */
    assert.ok(/fishedSpots: Array\.isArray\(e\.fishedSpots\)/.test(SAVE_SRC),
        "存档白名单里没有 fishedSpots 那一册：钓过的渔位读档即复活，回到本界又能钓两轮");
    const cap = /fished: Math\.min\((\d+), int\(e\.fished, 0\)\)/.exec(SAVE_SRC);
    assert.ok(!cap, "存档白名单里还留着「fished 尾数」那一行：尾数与渔位两本账并存，钓过的牌会算错");

    /* 选点种子必须吃到 map.variant：换一片山野就要重新挑点，否则同一章八片区域永远给玩家
       同一套地物（「第一章第三棵永远在左上角」那种被摸熟的手感）。
       ⚠️ 这条只能静态守 —— 实测砍掉 variant 之后各片地图本身也不同、落点照样各异，
       所以 terrain-fun 那条「换片不同」的行为断言**证不出这一条**（2026-10-16 变异刀 E
       证实它为绿，别把它当成这份证据）。 */
    const seeds = MAP_SRC.match(/M\.hashSeed\([^\n]*?\)\)/g) || [];
    assert.ok(seeds.length >= 5, `读不到几颗选点种子（现读 ${seeds.length} 颗）：下面的分片检查没有真源`);
    const noVariant = seeds.filter((s) => !/\+ "#" \+ map\.variant\)\)$/.test(s));
    assert.deepStrictEqual(noVariant, [],
        `有 ${noVariant.length} 颗选点种子没吃片号（${noVariant[0] || ""}）：同一章八片区域会长成同一张图`);

    /* 一处一格一张牌：渔位与泉眼不许同格（同格叠两张＝玩家分不清脚下结的是血还是蓝） */
    assert.ok(/不同格/.test(HELP) && /不落在同一格/.test(HELP),
        "帮助没写「渔位与泉眼不同格／不落在同一格」：玩家会在同一格上等两本账一起结，只结一份会被当成 Bug");
});

test("🐾 图鉴分档的静态护栏：分类条有容器、名册只在自己那一档渲染、切档会清场", () => {
    assert.ok(/id="codex-book"/.test(HTML), "index.html 没有分类条的容器：那一排换档按钮没有落脚处");
    assert.ok(HTML.indexOf('id="codex-book"') < HTML.indexOf('id="enemy-list"'),
        "分类条排在列表后面：玩家得翻到底才找得到换档的地方，那和挂在下半没区别");
    /* 渲染口只许有一处，而且必须长在 beasts 那个分支里——两处都能渲染＝又变回尾巴 */
    const sites = UI_SRC.split(/\r?\n/)
        .filter((l) => /renderBeastList\(/.test(l) && !/^\s*function renderBeastList/.test(l));
    assert.strictEqual(sites.length, 1, `界兽的渲染口有 ${sites.length} 处（该恰好一处）：${sites.join(" ⧸ ")}`);
    assert.ok(/if \(codexBook === "beasts"\) \{ renderBeastList\(filter\); return; \}/.test(UI_SRC),
        "界兽不再是「只有它那档才渲染」：它又挂回敌人列表底下了");
    assert.ok(/if \(codexBook === "beasts"\)[\s\S]{0,120}\$\("#beast-list"\)\.empty\(\);/.test(UI_SRC),
        "敌人档不清界兽容器：换回敌人那一档时，上一档的名册还留在屏上");
    /* 数字现读：分类条两枚各自从数据层拿数，抄死一处＝名册加脸时它自己不跟 */
    assert.ok(/function renderCodexBook[\s\S]{0,400}Object\.keys\(M\.BEAST_KINDS\)\.length/.test(UI_SRC),
        "分类条上界兽那枚的数不是现读物种表：加一张脸时数字不跟");
    assert.ok(/renderCodexBook\(defs\.length\)/.test(UI_SRC),
        "分类条上敌人那枚的数不是现读全图鉴：加了怪它就说旧数");
    /* 入口那枚按钮写的是 👾：它开的必须是敌人档，否则战斗中点它会落在一屏不打仗的名单上 */
    assert.ok(/function openEnemyCodex\(\)[\s\S]{0,200}codexBook = "enemies";/.test(UI_SRC),
        "图鉴入口不再固定落在敌人档：上次停在界兽档，战斗中点开就看不见正在交手的那几只");
    /* 「见过才露」的三条接线（2026-10-06 立，2026-10-20 换尺）：整张牌藏起来这一手只有一个尺、一个闸、一处重画。
       尺散了＝身世与牌各缩各的；闸另立＝🐞 那一勾管不到它；不重画＝玩家勾完还看着那句「还有 N 张」。
       ⚠️ 2026-10-20 那把尺从「出没的第一界 × currentChapterIndex」换成「这一局真见着过」——
       所以这里钉的不再是章号，而是那本界级收据的唯一读点：读 GAME.mapState 里各界的 metBeasts，别处不留第二份答案。
       收据还要过本界那本分母（laidBeasts）才作数：两副排法夹的是同一条，只在手改过的脏账下也不许一边亮牌一边不算它 */
    assert.ok(/function codexAllFaces\(\) \{ return !!\(root\.GameCheat && root\.GameCheat\.isEnabled\(\)\); \}/.test(UI_SRC),
        "图鉴全显不再读 GameCheat.isEnabled()：🐞 那一勾与界兽档挂上了两个开关");
    assert.ok(/function metFacesThisRun\(\)[\s\S]{0,300}GAME\.mapState[\s\S]{0,260}\.laidBeasts[\s\S]{0,160}\.metBeasts/.test(UI_SRC)
        && /function metFacesThisRun\(\)[\s\S]{0,600}if \(laid\.indexOf\(k\) !== -1 && out\.indexOf\(k\) === -1\)/.test(UI_SRC)
        && /function beastMet\(key\)[\s\S]{0,160}metFacesThisRun\(\)\.indexOf\(key\)/.test(UI_SRC)
        && /rows\.filter\(\(k\) => beastMet\(k\)\)/.test(UI_SRC),
        "藏牌没走「这一局见过哪几张脸」那本真账（metFacesThisRun 读两本册子并把收据夹在分母里 → beastMet → 牌那一筛）：按章号摊与按收据摊会各缩各的，只在界那一面夹账＝物种那一面照样摊");
    assert.ok(!/beastMet\(byKey\[k\]\)/.test(UI_SRC),
        "牌那一筛还在把「出没的界」当见过账：户口表不是收据，走过一界就会把没挨到的脸整屏摊开");
    assert.ok(/opt-cheat"\)\.on\("change"[\s\S]{0,260}refreshCodexIfOpen\(\)/.test(UI_SRC),
        "勾 🐞 没顺手重画图鉴：全显得关掉弹窗重开一次才生效，帮助那句指路就成了假话");
    assert.ok(/整张牌都不印[\s\S]{0,200}调试选项/.test(HELP),
        "帮助没说没见过的脸是整张藏、也没给出全显那一条路：玩家只会以为图鉴缺了页");
    /* 帮助里那句「在哪一屏看得到这些脸」是指路的话，不是修辞：位置搬了还写「下方」，就是让玩家往列表底下翻 */
    assert.ok(!/敌人图鉴」下方/.test(HELP),
        "帮助还往敌人列表下面指路：那一截已经搬进图鉴顶部那一档了，照这句话找的人只会翻到底");
    assert.ok(/图鉴」顶部另开的那一档/.test(HELP),
        "帮助没说界兽现在是图鉴顶部单独一档：入口换了地方，文案没跟上");
});

/* ============ 🩸 反伤：阶位档、铺开范围与帮助对拍 ============ */
test("🩸 反伤只发给首领、只有两档、终章那位必须有门槛", () => {
    const C = globalThis.GameConst;
    const RAW = JSON.parse(fs.readFileSync(path.join(__dirname, "../data.json"), "utf8"));
    const KING = 0.3, ROYAL = 0.2;
    const REFLECT_KEYS = ["damage_reduce_and_reflect", "reflect_aura"];
    const bearers = [];
    RAW.enemies.forEach((e) => {
        const carried = (e.skills || []).filter((s) => REFLECT_KEYS.includes(String(s.effect)));
        if (!carried.length) return;
        bearers.push(e);
        assert.ok(e.unique, `${e.name} 不是 unique 却带反伤：反伤是「看清牌再决定出哪张」的机制，甩进遭遇战就成了抽脸`);
        const isKing = String(e.id).endsWith("_king");
        carried.forEach((s) => assert.strictEqual(Number(s.reflectPercent), isKing ? KING : ROYAL,
            `${e.name} 的「${s.name}」反弹 ${s.reflectPercent}，不在${isKing ? "王阶 " + KING : "王子/公主阶 " + ROYAL} 这一档`));
    });
    const zids = [...new Set(bearers.map((e) => String(e.id).split("_")[0]))];
    assert.ok(zids.length >= 4, `反伤只铺在 ${zids.join("/")}：集中在一族就还是那一张脸`);
    const idxs = zids.map((z) => C.CHAPTER_ORDER.indexOf(z) + 1).sort((a, b) => a - b);
    assert.ok(idxs[0] >= 2, "新手第一界（子鼠）出现了反伤：第一界教的是出牌，不是留牌");
    const lastZid = C.CHAPTER_ORDER[C.CHAPTER_ORDER.length - 1];
    const finalBearer = bearers.find((e) => String(e.id).split("_")[0] === lastZid);
    /* 先钉住终章确实带反伤：否则下面那条门槛断言会在「没人带」时静默空转 */
    assert.ok(finalBearer, "终章 Boss 没有反伤：阶位梯子的最上一格在最高潮处不落地的话，它只是一句表格式的话");
    (finalBearer.skills || []).filter((s) => REFLECT_KEYS.includes(String(s.effect))).forEach((s) => {
        assert.ok(s.condition && s.condition !== "always",
            `${finalBearer.name} 的「${s.name}」没有触发门槛：终章 Boss 全程挂满反弹，等于宣布「别打」而不是「挑回合打」`);
    });
    /* 反伤必须同时是「看得见的」：图鉴文案与帮助都得出声 */
    const T = globalThis.GameSkillText;
    REFLECT_KEYS.forEach((k) => {
        const line = T.describeEffect(k, {}).join("");
        assert.ok(line && !/难以名状/.test(line) && /反弹/.test(line), `${k} 没有专属中文文案：图鉴里它只会显示兜底句`);
    });
});

test("🩸 反弹的计价基数落在「真正挨下的那一截」，且两条效果分支互斥", () => {
    const SRC = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    assert.ok(/const landed = Math\.max\(0, dmg\);/.test(SRC),
        "landed 这枚基数没了：反弹会退回按请求伤害计提，护盾挡掉的那一截也开始弹人");
    assert.ok(/Math\.round\(landed \* Number\(target\.statuses\.reflect\.percent\)\)/.test(SRC),
        "反弹的基数不再乘 landed：要么退回 amount（连护盾挡掉的那截也弹），要么口径散架");
    assert.ok(!/Math\.round\(amount \* Number\(target\.statuses\.reflect\.percent\)\)/.test(SRC),
        "反弹又去乘 amount 了");
    const aura = SRC.match(/effect\.includes\("reflect_aura"\)\) \{[\s\S]{0,200}?\n        \}/);
    assert.ok(aura, "reflect_aura 分支不在：纯反伤光环挂了 key 也没人兑现");
    assert.ok(!aura[0].includes("damageReduce"), "纯反伤光环顺手发了减伤：两把尺又缠回一根");
    assert.ok(/effect\.includes\("damage_reduce_and_reflect"\)/.test(SRC), "同捆那条被挤掉了");
    /* 帮助里的两个档位数字必须等于表里的档位——沿用 story 地段价签那条教训 */
    assert.ok(/反弹只按「落在生命上的那一截」计提/.test(HELP), "护盾那条没跟上：玩家会以为开盾打反伤怪纯亏");
    assert.ok(/王子\/公主阶反弹 (\d+)%，王阶反弹 (\d+)%/.test(HELP), "帮助没写档位");
    const [, royalTxt, kingTxt] = /王子\/公主阶反弹 (\d+)%，王阶反弹 (\d+)%/.exec(HELP);
    assert.strictEqual(Number(royalTxt), 20, `帮助写的王子阶 ${royalTxt}% 与表里的 0.2 对不上`);
    assert.strictEqual(Number(kingTxt), 30, `帮助写的王阶 ${kingTxt}% 与表里的 0.3 对不上`);
    /* ⚠️ 第二段正文的预算是 16 不是 10：实测吃掉 9／10（余量 10%），只差一个字的余量 */
    assert.ok(/杂兵一律不带/.test(HELP) && /多段攻击[\s\S]{0,20}不会[\s\S]{0,16}摊薄反弹/.test(HELP),
        "帮助没交代边界：杂兵无反伤、多段不摊薄这两笔账只存在于代码里");
});

/* ---------- 🧱 边框那一圈的两手补救（作者圈的「看着能走却走不出去」） ----------
   两头各钉一句文案级的静态护栏：渲染那头补墙帽（否则玩家看不出走廊到头了），
   生成那头把贴框的假出口摆上真洞（否则走廊到头了也确实没去处）。
   两头都不许改玩法账：墙帽只填颜色，frameMouth 只挪坐标。 */
test("🧱 边框墙帽的接线护栏：填色与帽都吃「朝图心那一侧」，不许退回只认 openAbove", () => {
    /* 前置断言：切片没跑偏（有人把这段改名或搬走时，护栏要红在「找不到」而不是空转绿） */
    const from = MAP_SRC.indexOf("const openAbove = walkable(g, x, y - 1);");
    assert.ok(from > 0, "找不到逐格铺底色的那一段：切片起点都丢了");
    const pass = MAP_SRC.slice(from, from + 3000);
    assert.ok(pass.length === 3000, `边框那一族格子的源码切片不足 3000 字符（${pass.length}）：这段被剪短了`);
    assert.ok(/const onFrame = x === 0 \|\| y === 0 \|\| x === M\.MAP_W - 1 \|\| y === M\.MAP_H - 1;/.test(pass),
        "没有 onFrame 这一手：walkable() 把界外算成 WALL，边框那圈的上一格永远在界外，openAbove 在框上恒假");
    assert.ok(/const openSide = onFrame && \(openAbove \|\| walkable\(g, x, y \+ 1\)/.test(pass),
        "openSide 没按「邻着可走格」判：走廊贴着框横着竖着走过来，帽只认得朝上那一种");
    assert.ok(/if \(t === T\.WALL && \(openAbove \|\| openSide\)\) \{/.test(pass),
        "墙帽那条退回只看 openAbove 了：边框又变成全图唯一没戴帽的墙");
    assert.ok(/\(openAbove \|\| openSide\) \? 24 : 0/.test(pass),
        "填色没跟着帽走：边框的墙仍比走廊两侧的墙暗一档，读起来像没画完");
    /* 纯视觉的边界：这一族只碰 theme.wallTop 与 shade，不许动格子本体 */
    assert.ok(!/grid\[[^\]]*\] = /.test(pass.slice(0, 1600)), "渲染层往 grid 里写格：墙帽变成改地形，存档面跟着遭");
});

test("🧱 贴框洞口这一步只挪坐标：一次 rng() 都不摇、一格都不填——摇了骰子十界地形就得重洗", () => {
    const MD = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const a = MD.indexOf("function frameMouth");
    const b = MD.indexOf("function generate");
    assert.ok(a > 0 && b > a, "frameMouth 找不到或不在 generate 之前：护栏量的不是这一族格子");
    const body = MD.slice(a, b);
    assert.ok(/canWalk\(grid, x \+ dx, y \+ dy\)/.test(body) && /cand\.sort\(/.test(body),
        "frameMouth 切片跑偏（没看到候选与排序那两手）");
    assert.ok(!/\brng\s*\(/.test(body), "frameMouth 里摇了骰子：随机流一挪，十界的地形整体重洗，"
        + "迷宫线与地貌那两侧按实测钉好的门槛会一起变红（B 那条就是这么撤回的）");
    assert.ok(!/grid\[[^\]]*\]\s*=[^=]/.test(body), "frameMouth 往 grid 里写格：假出口改成了凿地形，"
        + "stat.blockers 的密度账就不再对得上真实格子");
    const call = MD.slice(MD.indexOf("const doorEnt = entities.find((e) => e.kind === \"door\");"),
        MD.indexOf("const doorEnt = entities.find((e) => e.kind === \"door\");") + 400);
    assert.ok(/if \(m\) \{ doorEnt\.x = m\.x; doorEnt\.y = m\.y; \}/.test(call),
        "调用点不止改坐标：这一步的全部权力就是挪那一枚 🕳");
    assert.ok(!/grid\[[^\]]*\]\s*=[^=]/.test(call), "调用点写了格子：同上，凿与填不归这一族管");
});

test("🌀 兜底领袖的静态护栏：挑格不摇骰子、两位一位不缺、方位那句只有一个出处", () => {
    const MDS = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    /* 挑兜底格那一段：只读死兜与深度，一次 rng() 都不许摇——摇了同一张图会押到不同的格，
       而这一族改的本来只是「谁站进哪个兜」，不是「这一界长什么样」 */
    const a = MDS.indexOf("let pocket = null;");
    const b = MDS.indexOf("const inRect = (r, c)");
    assert.ok(a > 0 && b > a, "挑兜底格那一段不见了或跑偏：护栏量不到这一步");
    const pick = MDS.slice(a, b);
    assert.ok(/maze\.deadEnds\.forEach/.test(pick) && /dist\[idx\(c\.x, c\.y\)\]/.test(pick),
        "挑兜底格不再读迷宫的死兜与深度：「押最深的那个兜」这句没了出处");
    assert.ok(!/\brng\s*\(/.test(pick), "挑兜底格里摇了骰子：同一张图押的格子会跟着变，玩家记路这件事就废了");
    assert.ok(/used\.push\(pocket\)/.test(pick),
        "兜底格没有先圈进 used：补给池与后面的布点都不认这一格归领袖，两件东西站一格玩家只会当成一个");

    /* 落子那一段：一位进兜、另一位从迷宫区外摆；两位都不许多也不许少 */
    const c1 = MDS.indexOf("const lead = (tier)");
    const c2 = MDS.indexOf('entities.push({ id: "king"');
    assert.ok(c1 > 0 && c2 > c1, "领袖布点那一段跑偏了：护栏量不到这一手");
    const put = MDS.slice(c1, c2);
    assert.ok(/\["prince", "princess"\]\.forEach/.test(put),
        "两位领袖不再成对摆放：漏摆一位＝这一界的王座结界永远解不开");
    assert.ok(/id: tier/.test(put), "领袖的 id 不再是档名：老档记着的「已清」会指到别的东西上");
    assert.ok(/pocket: true/.test(put), "押进兜里那一位不再标 pocket：画面与提示都认不出他是那一位");
    assert.ok(/, 0, pocket \? maze : null\)/.test(put),
        "另一位不再从迷宫区外摆（avoid 那一手没了）：两位都藏进雾里，等于把「漏找一趟迷宫就能开王座」这条承诺收回");
    assert.ok(/if \(out\.length\) band = out;/.test(MDS),
        "区外摆不下时不再回落原窗：宁可缺一位领袖也要留干净——那是把这道门做成死局");
    assert.ok(/zid === "dragon" \? "prince" : "princess"/.test(put),
        "押谁那一句改了：辰龙没有公主（data.json 只有 prince + king），这条得跟它对得上（map.test 那边按 enemyId 现读）");

    /* 方位那句：单一出处，脸与方位都从落地数据现插 */
    assert.ok(/function pocketHint\(zid\)/.test(MAP_SRC) && /pocketHint,/.test(MAP_SRC),
        "pocketHint 不见了或没导出：battle.js 那一侧查不到这一句，两处各写一遍方位迟早分家");
    assert.ok(/pocket: !!e\.pocket/.test(MAP_SRC), "实体表没把 pocket 带进 S.ents：pocketHint 永远查不到人，提示成了摆设");
    assert.ok(/S\.ents\.find\(\(x\) => x\.pocket\)/.test(MAP_SRC),
        "方位不再读场上的那一位：他已经倒了这句还响，等于叫人回迷宫找一具尸体");
    assert.ok(/return `（\$\{e\.tier === "prince" \? "王子" : "公主"\}在这一界\$\{side\}侧/.test(MAP_SRC),
        "那句提示不再按档名与方位现插：硬写的那张脸撞上辰龙（没有公主）就是一句办不到的要求");
    assert.ok(/S\.map\.width \/ 2/.test(MAP_SRC) && /"东" : "西"/.test(MAP_SRC) && /"南" : "北"/.test(MAP_SRC),
        "方位不再按整幅图现算（那一格落在哪一半）");
    const lockAt = MAP_SRC.indexOf("王座结界尚未解除");
    assert.ok(lockAt > 0 && /pocketHint\(zid\)/.test(MAP_SRC.slice(lockAt, lockAt + 160)),
        "地图上撞锁那一句没接方位：踩上去只说「还差谁」，玩家只会一遍遍过明处");
    assert.ok(/先击败\$\{guards\.join\("与"\)\}。\$\{where\}/.test(BATTLE_SRC),
        "战斗侧撞锁那一句没把方位插进句子里：同一个提示在两处各说一半");
    assert.ok(/const where = [^\n]*pocketHint\(zid\)/.test(BATTLE_SRC),
        "battle.js 里那句方位不再问 pocketHint：它成了第二处自写的方位，迟早与地图那一侧分家");
    assert.ok(!/公主在这一界|王子在这一界/.test(MAP_SRC),
        "gamemap 里出现了硬写的「王子／公主在这一界…」：那张脸必须从档位现插");
    assert.ok(!/公主在这一界|王子在这一界/.test(BATTLE_SRC),
        "battle.js 里出现了硬写的脸＋方位：这一句的出处只有 GameMap.pocketHint");

    /* 帮助里得交代这一族真事：迷宫现在不只沉补给，也押人 */
    assert.ok(/被押进这座迷宫最深的那个死兜/.test(HELP) && /另一位仍留在迷宫区外的明处/.test(HELP),
        "「一位领袖押进迷宫死兜、另一位留明处」没写进帮助：玩家只会把迷宫当成一堆补给");
    assert.ok(/直接报方位/.test(HELP), "撞锁那句会直接报方位这一手没写进帮助：它会被当成套话跳过");
});

/* ---------- 🎁 死兜那位的压箱底：挂在位置身上、结在击杀链上、两处文案跟着表现算 ----------
   三条反护栏各有方向：明处那位不许带（否则绕路与顺手一杀同价）；结算不走 rollDrop（那条通道有
   MAX_FIELD_BONUS 的场面闸，额度满了就把这份礼悄悄吞掉）；帮助与《游戏说明》里那四个数从
   POCKET_REWARD 现算——改了表不改文案就红，改了文案没改表也红。 */
test("🎁 压箱底：只有兜里那位带、结在击杀链而不是掉落链、帮助与说明那两个数跟着表走", () => {
    const MDS = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const p = MAPDATA.POCKET_REWARD;
    assert.ok(p && Object.keys(p).length >= 2, "POCKET_REWARD 不见了或只剩一栏：那一句「压箱底」在代码里没有出处");
    /* ① 礼挂在押进兜里那一位身上；另一位走的是 take() 那一条，一个字段都不许带 */
    const at = MDS.indexOf("const lead = (tier)");
    const put = MDS.slice(at, MDS.indexOf('entities.push({ id: "king"', at));
    assert.ok(/reward: Object\.assign\(\{\}, POCKET_REWARD\)/.test(put),
        "兜里那位不再带表里那份压箱底：要么礼没了，要么在别处硬写了另一份");
    assert.ok(/take\(0\.66, 1\.05, 1, \(\) => lead\(tier\), 0, pocket \? maze : null\)/.test(put)
        && !/reward/.test(put.slice(put.indexOf("} else {"))),
        "明处那位的布点分支开始带 reward 了：这份礼就不该是给顺手一杀的");
    assert.ok(/POCKET_REWARD,/.test(MDS), "POCKET_REWARD 没导出：护栏只能拿正则猜表，改了数没人红");

    /* ② 结算接在击杀链的 victory 那一支里，且不借道 rollDrop */
    const body = MAP_SRC.slice(MAP_SRC.indexOf("function onBattleResolved"), MAP_SRC.indexOf("/* ---------- 渲染 ---------- */"));
    assert.ok(body.length > 500 && /dead && dead\.pocket && dead\.reward/.test(body),
        "onBattleResolved 里没有 dead.pocket 那一支：打赢兜里那位不发礼");
    assert.ok(/root\.applyItemReward\(dead\.reward\)/.test(body),
        "压箱底没走公共奖励件：等于在地图层另写一份回血与永久加成（奇遇线的整局封顶就绕过去了）");
    assert.ok(body.indexOf("dead.pocket") < body.indexOf("S.pending = null"),
        "那一支跑到了收束之后：尸体账已经清了，dead 再也认不出是哪一位");
    const drop = MAP_SRC.slice(MAP_SRC.indexOf("function rollDrop"), MAP_SRC.indexOf("function returnStolenCard"));
    assert.ok(drop.length > 500, "没截到 rollDrop 的函数体：这一族的反护栏量不到掉落链");
    assert.ok(!/POCKET_REWARD|dead\.pocket/.test(drop),
        "压箱底被挪进了 rollDrop：那条通道有 MAX_FIELD_BONUS 的场面闸，额度满了会把这份礼悄悄吞掉");

    /* ③ 玩家可见的两处：四个数从表里现算 */
    const n = (v) => Math.round(Number(v) * 100);
    assert.strictEqual(p.healPercent, p.manaPercent, "回血与回蓝不再成对：那两句「生命与灵力各回 X%」得整个重写");
    assert.strictEqual(p.atkPercent, p.defPercent, "永久两栏不再成对：那两句「攻击与防御各永久 +X%」得整个重写");
    const gift = `生命与灵力各回 <strong>${n(p.healPercent)}%</strong>，攻击与防御各<strong>永久 +${n(p.atkPercent)}%</strong>`;
    assert.ok(HELP.includes(gift), `帮助那句与表里的数对不上（应含：${gift}）`);
    assert.ok(/被押进去的那位守着额外奖励/.test(HELP) && /留在明处的那一位没有这份奖励/.test(HELP),
        "帮助没说清这份奖励跟着迷宫里的位置走，而不是跟着领袖身份走");
    const man = readManual("docs/地图与探索.md");
    const giftMan = `生命与灵力各回 ${n(p.healPercent)}%，攻击与防御各**永久 +${n(p.atkPercent)}%**`;
    assert.ok(man.includes(giftMan), `《游戏说明》那句与表里的数对不上（应含：${giftMan}）`);
});

/* ---------- ✊ 猜拳名单的静态表尺（2026-10-07）----------
   GAMBLE 住在 battle.js：键是敌人 id，彩头只有两档——让路（yield，赌的是这只野怪挪开）与
   开局摸牌（draw，队长档）。必须钉死的设计口径一条：**只许普通野怪上榜**。unique 那三十五位
   （12 王／12 王子／11 公主）各带开场剧情与信物，插一段猜拳等于把主线结算排到掷硬币之后。
   名册点名走 normalizeData 之后的真账（与本文件其余对账同一口径），不抄 data.json 的裸表。 */
test("✊ 猜拳名单只点普通野怪：每行都落在 data.json 真有的非 unique 脸上，stake 只认两档，ask 不带没人填的花括号", () => {
    const B = globalThis.GameBattle;
    /* 反假绿前置（smartdeck 同口径）：battle.js 没挂上时下面每条都会空转成绿 */
    assert.ok(B && B.GAMBLE, "battle.js 没把 GAMBLE 挂上 GameBattle：这条尺量的是空气，全绿也是假的");
    const G = B.GAMBLE;
    const rows = Object.keys(G);
    assert.ok(rows.length >= 6, `GAMBLE 只剩 ${rows.length} 行：三只让路＋三队长的点名册被裁薄，两档彩头的对撞失去对象`);
    const byId = new Map(GAME.data.enemies.map((e) => [e.id, e]));
    const stakeCount = {};
    rows.forEach((k) => {
        const row = G[k];
        assert.ok(byId.has(k), `GAMBLE 点名的 ${k} 不在 data.json 名册（normalizeData 之后）里：赌局永远抽不到这一行，是张死名单`);
        const def = byId.get(k);
        assert.ok(!def.unique,
            `${k}（${def.name}）是 unique：王／王子／公主各带开场剧情与信物，插一手猜拳会把主线结算排到掷拳之后——只有普通野怪能赌`);
        assert.ok(row.stake === "yield" || row.stake === "draw",
            `${k} 的 stake 是「${row.stake}」：彩头只认让路（yield）与开局摸牌（draw）两档，第三档在结算里没有那一只手`);
        stakeCount[row.stake] = (stakeCount[row.stake] || 0) + 1;
        assert.ok(typeof row.ask === "string" && row.ask.trim().length > 1, `${k} 的 ask 不是能出声的一句话：弹窗递得出牌、读不出脸`);
        /* enemy 这一侧没有填话皮的手：battle.js 把 ask 原样塞进弹窗，花括号就是玩家眼里的乱码 */
        assert.ok(!/[{}]/.test(row.ask), `${k} 的 ask 里带花括号：这一侧不过 fillProse，那半截 {…} 会被玩家直接看见`);
    });
    /* 两档各要有活体：某一档清零时，上面那条「只认两档」会一路绿着，而对应结算分支没人走 */
    assert.ok(stakeCount.yield >= 1 && stakeCount.draw >= 1,
        `名单里只剩一档彩头（yield ${stakeCount.yield || 0} 行／draw ${stakeCount.draw || 0} 行）：另一档的结算成了没测到的死路`);
    /* 反护栏一：档名后缀不进名单——就算 data.json 哪天摘了某位的 unique 旗，这一手也不发给主线 */
    rows.forEach((k) => assert.ok(!/_(king|prince|princess)$/.test(k),
        `${k} 顶着王／王子／公主的档名却挂在 GAMBLE 上：主线不能靠掷硬币决定结算顺序`));
    /* 反护栏二：逐位数 unique，一位都不许在名单上（名册现推，不写死那三十五个 id） */
    const uniq = GAME.data.enemies.filter((e) => e.unique);
    assert.ok(uniq.length >= 35, `名册上只剩 ${uniq.length} 位 unique：下面那条缺席对撞失去了对象，成了空转`);
    uniq.forEach((e) => assert.ok(!(e.id in G),
        `${e.id}（${e.name}）在 GAMBLE 名单上：开场剧情与信物会被一段猜拳改到掷拳之后再结算`));
    /* 接线反护栏：runtime 也有一道 !def.unique 的闸（gambleSpecFor），表尺管名单、这道闸管被绕开的那条路 */
    assert.ok(/def && !def\.unique && GAMBLE\[def\.id\]/.test(BATTLE_SRC),
        "gambleSpecFor 不再先拒 unique 再查名单：名单尺就成了唯一闸，而护栏不该只长在测试里");
    /* 一张表一个读点（与本文件 🎯 ROAM_QUOTA、map 的 🏮 LAMP_RADIUS 同族口径）：
       GAMBLE 在 battle.js 里只许出现在定义、唯一读点与导出三行，别的文件一次都不许裸提表名 */
    const reads = BATTLE_SRC.split(/\r?\n/).filter((l) => /\bGAMBLE\b/.test(l))
        .filter((l) => !/const GAMBLE = \{/.test(l) && !/GAMBLE\[def\.id\]/.test(l) && !/GESTURES, GAMBLE,/.test(l));
    assert.strictEqual(reads.length, 0, `赌局名单被绕过唯一读点裸用：${reads.map((l) => l.trim().slice(0, 60)).join(" ／ ")}`);
    assert.ok(!/\bGAMBLE\b/.test(MAP_SRC), "gamemap.js 里裸读了赌局名单：谁接这一手只归 battle.js 的 gambleSpecFor 问");
    assert.ok(!/\bGAMBLE\b/.test(UI_SRC), "ui.js 里裸读了赌局名单：弹窗只接 req，名单散读等于另立一处判定");
});

/* ---------- 🤝 扎堆守藏的静态护栏（2026-10-08）：文案与表互量、接线一处口子、旗标不入档 ----------
   本文件的口径一直是「Help 里每个限定词都要落成断言与实现对撞」，这一族再加一条作者否决的复活闸：
   圈里绝不发灯笼、游戏没有货币——文案与奖励表两头都不许长出那两样东西。 */
test("🤝 扎堆守藏的静态护栏：三档名单/圈数/加厚数值/三秒全部现读，接线只有一处，散伙旗不落盘", () => {
    const MD_SRC = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const STATE_SRC = fs.readFileSync(path.join(__dirname, "../js/core/state.js"), "utf8");
    const M = MAPDATA;
    const liM = /<li><strong>🤝 扎堆守藏[\s\S]*?<\/li>/.exec(HTML);
    assert.ok(liM, "帮助里没有「🤝 扎堆守藏」这一条：整套新玩法在主菜单上隐身");
    const TXT = liM[0].replace(/<[^>]+>/g, "");
    const CN = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

    /* ① 三档名单＝PACK_TIER 现拼：改表不改文案就红（酉鸡必须在群居那一排——作者亲自纠正过的那一笔） */
    const ZHI = { rat: "子鼠", ox: "丑牛", tiger: "寅虎", rabbit: "卯兔", dragon: "辰龙", snake: "巳蛇", horse: "午马", sheep: "未羊", monkey: "申猴", chicken: "酉鸡", dog: "戌狗", pig: "亥猪" };
    const names = (habit) => ZIDS.filter((z) => M.packTierOf(z) === habit).map((z) => ZHI[z]).join(" · ");
    assert.ok(TXT.includes(`群居（${names("gregarious")}）`), `群居那一排对不上现表（应为：${names("gregarious")}）`);
    assert.ok(TXT.includes(`可群可独（${names("flexible")}）`), `可群可独那一排对不上现表（应为：${names("flexible")}）`);
    assert.ok(TXT.includes(`独居（${names("solitary")}）`), `独居那一排对不上现表（应为：${names("solitary")}）`);
    assert.strictEqual(M.packTierOf("chicken"), "gregarious", "酉鸡被挪出群居档：作者裁定过「鸡也是群居的」，help 那排名单与生成会一起变卦");

    /* ② 文案里的每个数都从表/实现现读：2 群、约六成、2~3／2~4／3~4、50%／+8%、三秒 */
    const wantM = /habit === "gregarious" \? (\d+)/.exec(MD_SRC);
    assert.ok(wantM && TXT.includes(`每片区域摆 ${wantM[1]} 群`), "群居档每片摆几群：文案与生成两处各说各话");
    const pM = /prng\(\) < ([\d.]+) \? 1 : 0/.exec(MD_SRC);
    assert.ok(pM, "可群可独那枚骰子读不到：下面那句「约几成有一群」没了参照物");
    assert.ok(TXT.includes(`约${CN[Math.floor(Number(pM[1]) * 10)]}成有一群`),
        `骰子现读 ${pM[1]}，文案却不写「约${CN[Math.floor(Number(pM[1]) * 10)]}成有一群」：概率挪了家不改话，玩家按旧闻下注`);
    assert.ok(TXT.includes(`一圈 ${M.PACK_SIZES.flexible[0]}~${M.PACK_SIZES.flexible[1]} 只`), "可群可独那一档的圈大小与表分家");
    assert.ok(TXT.includes(`同族 ${M.PACK_SIZES.gregarious[0]}~${M.PACK_SIZES.gregarious[1]} 只`), "群居那一档的圈大小与表分家");
    assert.ok(TXT.includes(`一环 ${M.PACK_SIZES.throne[0]}~${M.PACK_SIZES.throne[1]} 只`), "环宫守环那一档的圈大小与表分家");
    assert.strictEqual(M.PACK_REWARD.manaPercent, M.PACK_REWARD.healPercent, "回血与灵力不再同数：那句「各 50%」得拆成两个数写");
    assert.strictEqual(M.PACK_REWARD.defPercent, M.PACK_REWARD.atkPercent, "攻与防不再同数：那句「各永久 +8%」同上");
    assert.ok(TXT.includes(`开箱回血与灵力各 ${Math.round(M.PACK_REWARD.healPercent * 100)}%、攻与防各永久 +${Math.round(M.PACK_REWARD.atkPercent * 100)}%`),
        "加厚数值与表分家：玩家照着帮助那句去等一份不会来的礼");
    const secM = /const BEAST_WATCH = (\d+)/.exec(MAP_SRC);
    assert.ok(secM && TXT.includes(`站着不动${CN[Number(secM[1]) / 1000]}秒`),
        "搭话那三秒是借 🎣／🐾 那把尺的：尺改了数、文案不改，玩家站够旧秒数却什么也没发生");

    /* ③ 作者否决的复活闸：这个游戏没有货币，圈里也不发灯笼——文案与奖励表两头都钉 */
    assert.ok(!/灯笼|银币|金币|铜板/.test(TXT), "🤝 那条里长出了灯笼或货币：作者明令「箱笼奖励不含这两样」");
    assert.ok(!Object.keys(M.PACK_REWARD).some((k) => /lamp|coin|money|silver/i.test(k)), "PACK_REWARD 混进灯/钱类的键：同上");

    /* ④ 图例与 ✊ 条的认领：这张脸在图例里、领头不走野怪猜拳在两处口径一致 */
    assert.ok(/🤝 箱笼（扎堆守藏/.test(HTML), "图例没有箱笼这一张脸：玩家撞见了不知道那是什么");
    assert.ok(/守圈的领头不走这一手/.test(HTML), "✊ 猜一手那条没认领守圈领头：两套猜拳在帮助里互相打架");

    /* ⑤ 接线只有一处口子（引擎侧）：接触仲裁、锁的现算、白名单抄栏、三道排除闸、步进挂点 */
    assert.ok(/else if \(e\.kind === "cache"\) tryCache\(e, ts\);/.test(MAP_SRC),
        "checkContacts 不再把 cache 分给 tryCache：箱笼成了踩不中的贴图");
    assert.strictEqual((MAP_SRC.match(/syncPackLocks\(/g) || []).length, 4,
        "syncPackLocks 的定义加三处调用（build、refresh、散伙）数不对：锁的现算多了或少了出口，就不止一处口径");
    assert.ok(/syncPackLocks\(ents, false\);/.test(MAP_SRC) && /syncPackLocks\(S\.ents, true\);/.test(MAP_SRC),
        "build 不报（announce:false）或 refresh 不报（true）：全灭那一刻要么没人吱声，要么每帧重建都吱一声");
    assert.ok(/pack: e\.pack, packLead: !!e\.packLead,/.test(MAP_SRC),
        "build 白名单不再抄 pack/packLead：重进本界满圈都是 undefined，锁与领头双双成哑");
    assert.ok(/wander: e\.kind === "enemy" && \(e\.tier === "normal" \|\| e\.tier === "demon"\) && !e\.pack,/.test(MAP_SRC),
        "守圈的又开始溜达了：wandering 一圈等于把阵型走散，四正位这套语义就没了");
    assert.ok(/\|\| e\.doorGuard \|\| e\.exiledKing \|\| e\.pack \|\| e\.caveGuard\) return false;/.test(MAP_SRC),
        "gambleGate 放守圈成员或洞内守卫进野怪猜拳名单了：让路档会站着一只永不死的守卫，把箱笼锁成死结");
    assert.strictEqual((MAP_SRC.match(/watchPacks/g) || []).length, 2,
        "watchPacks 的定义加步进挂点合计应为 2 处：散读搭话判定等于另立一处口径");
    /* 第二段预算 400：🎣 垂钓／🌳 摇树／💧 泉眼三个「这一帧人没动」的三秒读条后来也排进了
       搭话与接触仲裁之间（同一时机同一理由），段长从 200 涨到约 240——预算跟着段长走，
       但 400 仍把它们全圈在主循环那一个块里，顺序意图不变。
       moveBeasts 现在多带一个 ts（被堵死那一脚的圈要按半秒节流，用的是主循环那把钟，
       不是自己另取一次 performance.now()），所以这里只认「函数名 + 任意实参」。
       C1 又给外围步进包了一层 !cave，watchPacks 到接触仲裁之间因此多出闭合括号；
       后一段预算只随这个外壳放宽，顺序判据不变。 */
    assert.ok(/moveBeasts\(dt[^)]*\);[\s\S]{0,400}?watchPacks\(dt\);[\s\S]{0,600}?checkContacts\(ts\);/.test(MAP_SRC),
        "主循环里的顺序变了：搭话要排在走位之后、接触仲裁之前，否则「人没动」那一帧被接触抢掉");
    assert.strictEqual((MAP_SRC.match(/packTierOf/g) || []).length, 1, "packTierOf 在 gamemap 里有了第二个读点：档位判定该只住在 packHabit 那一句里");
    assert.strictEqual((MAP_SRC.match(/"throne"/g) || []).length, 1, "throne 档名在 gamemap 里散读：终章那一圈的话皮出口应唯一");
    assert.strictEqual(MAP_SRC.split(/\r?\n/).filter((l) => /stats\.packsCleared/.test(l)).length, 1,
        "生涯破群数在 gamemap 里有了第二处加减：图鉴那句「已破 N 群」的账不该有两个记处");

    /* ⑥ 生成侧的两枚反护栏：falsy 圈号与环宫接线 */
    assert.strictEqual((MD_SRC.match(/pack: String\(site\)/g) || []).length, 2,
        "圈号不再统一 String 化：0 号圈会被一切 !e.pack 谓词悄悄当成「没入圈」（首包失踪）");
    assert.ok(/if \(zid === "dragon"\)[\s\S]{0,700}?PACK_SIZES\.throne/.test(MD_SRC),
        "终章环宫那段与 throne 档分家：帮助那句「每片区域都在」失去出处");

    /* ⑦ 图鉴一行（ui.js）：一个读点、两枚闸（unique/solitary）、解锁吃生涯账 */
    assert.ok(/function packHabitHtml/.test(UI_SRC) && /\$\{packHabitHtml\(e\)\}/.test(UI_SRC),
        "图鉴不再插「群居习性」那一行：#5 整块成了没接线的表");
    assert.strictEqual((UI_SRC.match(/packTierOf/g) || []).length, 2,
        "ui 里 packTierOf 应恰好是「typeof 自检 + 唯一读点」两行：档位判定不该在图鉴里长第二只手");
    assert.ok(/e\.unique\) return ""/.test(UI_SRC) && /habit === "solitary"\) return ""/.test(UI_SRC),
        "unique 脸或独居档不再让路：王的图鉴卡会说自己也「成圈守藏」");
    assert.ok(/Number\(GAME\.stats\.packsCleared\) > 0/.test(UI_SRC), "解锁闸不看生涯账：破满第一群之后那一行还是不出来");

    /* ⑧ 三处白名单齐、旗标不落盘、battle 层不认圈 */
    assert.ok(/packsCleared: 0/.test(STATE_SRC), "state.js 的 stats 没初始化这一笔：+= 在 undefined 上写出 NaN");
    assert.strictEqual((SAVE_SRC.match(/packsCleared/g) || []).length, 1,
        "sanitizeStats 白名单里的 packsCleared 不止一行（或没了）：读档要么蒸发生涯账，要么多出一处口径");
    assert.ok(!/packTalked|packWatchMs/.test(SAVE_SRC), "搭话旗标进了存档层的视野：会话内的脾气跨界赖着不走");
    assert.ok(!/\bpack\b/.test(BATTLE_SRC), "battle.js 开始认 pack 了：散伙那一路只归 gamemap 的 answerPackGamble 结算");
});

/* ---------- 📱 窄屏那一套排版必须真存在，且真被三处文案指着（2026-10-13 换的判据） ----------
   这一条原来钉的是「触屏承诺只降不涨」，前提是"窄屏没做过专属排版"。作者 2026-10-10 拍了
   窄屏排版那一档，前提没了，于是把钉子换成对称的两面：活（样式表里那三段真在）与话（角标／
   帮助／《游戏说明》三处真指着它）。
   症状学没变，只是方向反过来：文案与样式表再一次分家时，玩家要么照旧话以为手机没人管
   （其实排过版，白亏一档），要么照新话拿手机摆弄却发现那三段被删回去了。
   顺带钉死桌面零回归：包装层在基线里必须是 display:contents——等于这层不存在。 */
test("📱 窄屏那一套排版真存在、三处文案真指着它，且桌面一寸没让", () => {
    const man = readManual("docs/游戏说明.md");
    /* 「体验更佳」仍禁：排版做过，真机手感那三件（帧率／摇杆死区／点地跟不跟手）没人作保 */
    assert.ok(!/体验更佳/.test(HTML), "index.html 里又冒出「体验更佳」：那三件从来不在保证范围内");
    assert.ok(!/体验更佳/.test(man), "《游戏说明》里又冒出「体验更佳」");

    /* ① 活：三段窄屏排版都在，先后次序不许倒——平板档必须排在操机台之前，
          否则 ≤932×≤500 的横持手机会被平板档的字号盖掉那一整屏布局 */
    assert.ok(/@media \(max-width: 991\.98px\)[\s\S]*\.game-container \.col-lg-8 \{ order: -1; \}/.test(CSS),
        "≤991.98 那一档里找不到列序重排：窄屏专属排版塌回了「只是缩放」，三处文案都在吹一件没发生的事");
    assert.ok(/@media \(min-width: 768px\) and \(max-width: 991\.98px\)/.test(CSS),
        "平板档（768～991.98）没了：帮助与《游戏说明》里那句「平板再放宽一档」成了空话");
    assert.ok(CSS.indexOf("@media (min-width: 768px)") < CSS.indexOf("@media (max-width: 932px)"),
        "平板档跑到了横屏操机台之后：横持手机的那一整屏布局被字号档压掉");

    /* ② 桌面零回归：.map-tools 在基线里必须"等于不存在"，且窄屏那次改写得排在它后面 */
    const toolsBase = CSS.indexOf(".map-tools { display: contents; }");
    assert.ok(toolsBase > -1,
        "基线里的 .map-tools 不再是 display:contents：桌面档 HUD 会被这层盒子改排，默认档就不是逐像素相同了");
    const toolsNarrow = CSS.indexOf("position: absolute; right: 8px; bottom: 8px;");
    assert.ok(toolsNarrow > toolsBase,
        "窄屏那次 .map-tools 改写没找到、或排到了基线规则之前：桌面档会被它压过去");

    /* ③ HUD 铺满整张舞台只为给操作钮一个定位参照：顶部遮罩必须交给伪元素单独画，
          否则整片地图被一层由上而下的暗洗盖住（这条是"为什么绕这一圈"的唯一记录） */
    assert.ok(/\.map-hud \{ bottom: 0;[^}]*background: none; \}/.test(CSS),
        "窄屏的 .map-hud 没有同时铺满并撤掉自身背景：要么操作钮没了定位参照，要么整张地图被暗洗盖住");
    assert.ok(/\.map-hud::before \{[\s\S]{0,240}?rgba\(6, 10, 20, 0\.82\)/.test(CSS),
        "遮罩没交给伪元素：铺满舞台的那档 HUD 会把渐变拉成整屏");

    /* ④ 摇杆占左下 14+116=130px，操作条在右下，两处避让宽度都钉住（少一个数就撞拇指） */
    assert.ok(/\.map-tools \{[\s\S]{0,320}?max-width: calc\(100% - 150px\)/.test(CSS),
        "窄屏操作条不再给摇杆留出 150px：右下角的按钮会压在左手拇指上");
    assert.ok(/\.map-tools \{ max-width: calc\(100% - 176px\); \}/.test(CSS),
        "平板档没有把避让宽度再放宽一档");
    /* ④b 两行各占一整行：桌面「章节放左／读数放右」在一寸宽的屏上会把读数折成三四行，
          这一手是本档要修的那个缺陷本体——只挪走操作钮不解决它 */
    assert.ok(/\.map-hud \{ bottom: 0; flex-wrap: wrap;/.test(CSS) && /\.map-hud-row \{ flex: 1 1 100%;/.test(CSS),
        "窄屏 HUD 的两行不再各占一整行：390px 上读数与章节互相挤压，又折回三四行");

    /* ⑤ 话：三处文案同调，旧口径一处不许留 */
    assert.ok(/class="rotate-hint"[^>]*>↻ 建议横屏 · 竖屏另有排版</.test(HTML),
        "角标不再写「建议横屏 · 竖屏另有排版」：要么旧那句回来了，要么这枚引导被改得没人认得");
    assert.ok(!/键鼠为主/.test(HTML + man), "旧那句「键鼠为主」还留在角标或《游戏说明》里");
    assert.ok(!/附赠的那一层|这一层是附赠/.test(CSS + HELP + man),
        "「附赠的那一层」又长回来了：窄屏排版已经真做过，这一句现在站在功能对面");
    assert.ok(!/没有(为窄屏)?另做一套排版/.test(HTML + man),
        "文案还在说窄屏没做过一套排版：这一档已经落地，说反话比不说更糟");
    assert.strictEqual((HELP.match(/窄屏有自己的一套排版/g) || []).length, 2,
        "「窄屏有自己的一套排版」在帮助里不是「条目本身 + 上一条的指路」两见：口径散架或指路断了");
    assert.ok(/<li><strong>📱 窄屏有自己的一套排版：<\/strong>/.test(HELP),
        "帮助里那条设备口径换了图标或标题：上一条「移动与开战」的指路就指空了");
    assert.ok(!/<li><strong>🖥/.test(HELP), "旧的「🖥️ 桌面为主」那条还留在帮助里：与新的 📱 那条自相矛盾");
    assert.ok(/一句提示，不是承诺/.test(HELP), "帮助把角标那句又写成了保证");
    for (const t of ["手机竖持", "手机横持", "平板", "桌面"]) {
        assert.ok(HELP.includes(t), `帮助没有点名「${t}」那一档的摆法：只写"支持移动端"是不算数的空话`);
        assert.ok(man.includes(t), `《游戏说明》没有点名「${t}」那一档的摆法`);
    }
    assert.ok(/^\| 设备 \| .*桌面键鼠/m.test(man), "《游戏说明》操作表缺了「设备」那一行");
    assert.ok(/提示不是承诺/.test(man), "《游戏说明》没把角标说成提示：玩家会当它是保证");
    assert.ok(/只能人眼验/.test(HELP) && /只能人眼验/.test(man),
        "真机那三件不再声明归人眼：这一档能承诺的只有排版，不包括帧率与死区");
});


/* ---------- 🐺 成包遭遇的静态护栏（2026-10-11）：档位齐、上限不越 clamp、只抬 swarm 一档、
   读点唯一、兜底值与表对撞、帮助与《游戏说明》那三个数全部现拼、balance-sim 不留死副本 ----------
   这一族是新登记的第五张档位表（连 SIZE_SCALE / MOB_SCALE / LAMP_RADIUS / HERB_QUOTA），
   口径与那四张一致：查表不现算、裸表名只许出现在定义/读点/导出三行里、文案与实现互为尺。 */
test("🐺 成包遭遇的静态护栏：档位不漏登记、上限不越 clamp、只有 swarm 抬一档、读点唯一、两个数全部现拼", () => {
    const M = MAPDATA;
    const SIM_SRC = fs.readFileSync(path.join(__dirname, "../scripts/balance-sim.cjs"), "utf8");
    const man = readManual("docs/战斗与卡牌.md");
    const CN = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
    const ZHI = { rat: "子鼠", ox: "丑牛", tiger: "寅虎", rabbit: "卯兔", dragon: "辰龙", snake: "巳蛇", horse: "午马", sheep: "未羊", monkey: "申猴", chicken: "酉鸡", dog: "戌狗", pig: "亥猪" };

    /* ① 前置断言：两张表都还在，否则下面的 forEach 全在空转 */
    const bKeys = Object.keys(M.BUDGETS), cKeys = Object.keys(M.GROUP_CAP);
    assert.ok(bKeys.length >= 4 && cKeys.length >= 4, `配点档位 ${bKeys.length} 档 / 成包档位 ${cKeys.length} 档：少到个位数，完整性对撞就成了空跑`);
    /* ② 两表档名互斥为空——漏登记会被 `|| GROUP_CAP.standard` 静默兜住，图上照样是 3 只，没人吱声 */
    bKeys.forEach((k) => assert.ok(k in M.GROUP_CAP, `${k} 档没有成包上限：groupCapFor 会静默回落到常规档，抬没抬过没人看得出来`));
    cKeys.forEach((k) => assert.ok(k in M.BUDGETS, `GROUP_CAP 里的 ${k} 不在配点档位表里：这一档是死条目，没有哪一界读得到它`));

    /* ③ 只抬 swarm 一档：其余档位必须与常规同数（"围住"是那一档的口音，不是全表的水位） */
    const raised = cKeys.filter((k) => M.GROUP_CAP[k] > M.GROUP_CAP.standard);
    assert.deepStrictEqual(raised, ["swarm"], `抬过常规档的配点档位是 ${raised.join("/")}：这一手只批了 swarm`);
    cKeys.forEach((k) => assert.ok(Number.isInteger(M.GROUP_CAP[k]) && M.GROUP_CAP[k] >= 1, `${k} 档上限 ${M.GROUP_CAP[k]} 不是 ≥1 的整数`));
    /* 上限不许越过 createEnemyGroup 里那枚 clamp，否则抬高的那一截被自己夹回去、还绿着 */
    const clampM = /U\.clamp\(count, 1, (\d+)\)/.exec(BATTLE_SRC);
    assert.ok(clampM, "读不到成包只数那枚 clamp 上界：下面的「抬了不许被夹回去」失去参照物");
    assert.ok(Math.max(...cKeys.map((k) => M.GROUP_CAP[k])) <= Number(clampM[1]),
        `成包上限最高 ${Math.max(...cKeys.map((k) => M.GROUP_CAP[k]))} 已越过 clamp 的 ${clampM[1]}：档位改了、结算里被夹回原样`);

    /* ④ 十二界全在户口册上：漏一章＝那一界静默走常规档，而文案报的是「那一档的三界」 */
    ZIDS.forEach((z) => assert.ok(z in M.CHAPTER_BUDGET, `${z} 没登记 CHAPTER_BUDGET 档位：groupCapFor 会静默回落`));
    const raisedZ = ZIDS.filter((z) => M.groupCapFor(z) > M.GROUP_CAP.standard);
    assert.deepStrictEqual(raisedZ.map((z) => ZHI[z]).sort(), ["寅虎", "巳蛇", "酉鸡"],
        `抬了上限的是 ${raisedZ.join("/")}：与「swarm 那一档」的三界户口对不上（帮助文案那句名单是照着这个推的）`);

    /* ⑤ 一个读点：GROUP_CAP 只住在 mapdata，groupCapFor 的唯一消费者是 battle.js 的 normalGroupCap */
    const scripts = [...HTML.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^https?:/.test(u));
    scripts.forEach((u) => {
        const file = path.join(__dirname, "..", u.split("?")[0]);
        if (!fs.existsSync(file) || /mapdata\.js$/.test(file)) return;
        const src = fs.readFileSync(file, "utf8");
        const bare = /GROUP_CAP\s*[.[]/.test(src);
        const calls = (src.match(/groupCapFor\(/g) || []).length;
        if (/battle\.js$/.test(file)) {
            assert.ok(!bare, "battle.js 裸读了 GROUP_CAP 表：战斗层只许走 groupCapFor 那一个出口，不留第二份口径");
            assert.strictEqual(calls, 1, `battle.js 里 groupCapFor 被调了 ${calls} 次：成包上限该只有一个读点（normalGroupCap）`);
            assert.strictEqual((src.match(/normalGroupCap/g) || []).length, 2,
                "normalGroupCap 的定义加调用合计应为 2 处：多了就是散读，少了就是接线断了");
            return;
        }
        assert.ok(!bare && calls === 0, `${u} 里出现了成包上限的第二个读点：哪一界几只只归 battle.js 的 normalGroupCap 问`);
    });
    /* 表不在场时的兜底值与表对撞：harness（不加载 mapdata）与浏览器（加载）必须同一口径 */
    const fnFrom = BATTLE_SRC.indexOf("function normalGroupCap"), fnTo = BATTLE_SRC.indexOf("function createEnemyGroup");
    assert.ok(fnFrom > 0 && fnTo > fnFrom, "读不到 normalGroupCap 的函数体：兜底值与表的对撞没了对象");
    const fbM = /\|\| (\d+);/.exec(BATTLE_SRC.slice(fnFrom, fnTo));
    assert.ok(fbM, "normalGroupCap 里没有 `|| N` 兜底：表不在场时这一手会掷出 NaN 只");
    assert.strictEqual(Number(fbM[1]), M.GROUP_CAP.standard,
        `兜底值 ${fbM[1]} 与 GROUP_CAP.standard（${M.GROUP_CAP.standard}）分家：改表不改兜底，测试环境与实际游戏各跑一套`);
    /* 妖与队长/unique 那两行没被顺手带走 */
    assert.ok(/_demon"\)\) count = U\.randInt\(1, (\d+)\)/.test(BATTLE_SRC), "妖档不再掷 1~N：帮助与《游戏说明》那句「1~2 只」成了假账");
    assert.ok(/else count = 1;/.test(BATTLE_SRC), "队长档不再恒 1：那句「永远单挑」没了出处");

    /* ⑥ 帮助与《游戏说明》里的三个数现拼：改表不改文案就红 */
    const liM = /<li><strong>🐺 一拥而上[\s\S]*?<\/li>/.exec(HTML);
    assert.ok(liM, "帮助里没有「🐺 一拥而上」这一条：新机制在主菜单上隐身");
    const TXT = liM[0].replace(/<[^>]+>/g, "");
    assert.ok(TXT.includes(`一场可来 1~${M.GROUP_CAP.standard} 只`), `常规档那句不对（现表 ${M.GROUP_CAP.standard}）`);
    assert.ok(TXT.includes(`那一档的${CN[raisedZ.length]}界（${raisedZ.map((z) => ZHI[z]).join(" · ")}）上限给到 ${M.GROUP_CAP.swarm} 只`),
        `抬档那句与表分家（现推：${CN[raisedZ.length]}界 ${raisedZ.join("/")} 上限 ${M.GROUP_CAP.swarm}）`);
    const demonM = /_demon"\)\) count = U\.randInt\(1, (\d+)\)/.exec(BATTLE_SRC);
    assert.ok(TXT.includes(`妖档 1~${demonM[1]} 只`), `妖档那句与引擎分家（现掷 1~${demonM[1]}）`);
    assert.ok(man.includes(`一场 1~${M.GROUP_CAP.standard} 只`) && man.includes(`上限 ${M.GROUP_CAP.swarm} 只`),
        "《游戏说明》那两个数与表分家");
    assert.ok(man.includes(`（${raisedZ.map((z) => ZHI[z]).join(" · ")}）`), "《游戏说明》那份名单与档位户口分家");

    /* ⑦ balance-sim 的期望只数现读那张表：留一份死副本，改完引擎的 TTK 账会照着旧只数算 */
    assert.ok(/groupCapFor\(/.test(SIM_SRC), "balance-sim 还写着死副本的期望只数：成包上限改了，12 章的经验阶梯会照着旧口径推");
    assert.ok(/groupCapFor\((?:String\()?e\.id/.test(SIM_SRC),
        "balance-sim 查成包上限时把章名写死了：每一界都按同一档推期望只数，那三界的经验账就永远是别人的");
    assert.ok(!/_normal\/\.test\(e\.id\) \? \d/.test(SIM_SRC), "balance-sim 里杂兵期望只数又被写成了常数：与 ⑦ 前半句同一族病");
});

/* ============ 🏃 那口气：奔跑体力条与 🍘 行路干粮（窄口径） ============
   这一族的立身之本是「两本账」：气力归这根条，血归 ×1.5 过路费。
   文案里只要并成一句"跑步掉血"，玩家算价码的那把尺就整把错了，所以下面既数正话也堵反话。 */
test("🏃 那口气：封顶只有一处真源、条与道具接满线、两本账不许并成一句话", () => {
    const MD_SRC = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const STAM = MAPDATA.STAM_MAX;
    const WALK = MAPDATA.STAM_WALK_TILES;
    const TIRED_EXIT = Math.ceil(STAM * MAPDATA.STAM_TIRED_EXIT);
    assert.ok(Number.isInteger(STAM) && STAM > 0, "STAM_MAX 读不到正整数：下面的对撞没有真源");
    assert.ok(Number.isInteger(WALK) && WALK > 1, "STAM_WALK_TILES 读不到大于一的整数：步行凑整那条没有真源");
    /* 六个数只有一处真源、且都从 mapdata 导出：HUD、存档、帮助、用例读的是同一张表 */
    const MD_EXPORTS = MD_SRC.slice(MD_SRC.indexOf("const GameMapData = {"));
    ["STAM_MAX", "STAM_WALK_TILES", "STAM_REST_DELAY_MS", "STAM_REGEN_MS", "STAM_TIRED_EXIT", "STAM_TIRED_SPEED"].forEach((name) => {
        assert.strictEqual((MD_SRC.match(new RegExp(`const ${name} = [\\d.]+;`, "g")) || []).length, 1,
            `${name} 不在 mapdata 那张表里，或写了两份：真源一分家，帮助、存档、HUD 就会各说各话`);
        assert.ok(new RegExp(`\\b${name}\\b`).test(MD_EXPORTS), `${name} 没从 mapdata 导出：gamemap 与护栏读不到同一张表`);
    });

    /* 存档那条账必须等于表里的封顶（与 fished 同一族病：改了额度不改白名单，读档就把账吞掉或多给） */
    /* 封顶改成**读** STAM_MAX（同 🎣 springs 那一条，2026-10-16 升级）；缺字段的默认值仍须等于满的那一格 */
    assert.ok(/stam: capped\(MD && MD\.STAM_MAX, int\(e\.stam, (\d+)\)\)/.test(SAVE_SRC),
        "存档白名单里的 stam 不再引 mapdata 的 STAM_MAX（又改回抄一个数字了）：真源一改就静默失同步");
    const twinDflt = /stam: capped\(MD && MD\.STAM_MAX, int\(e\.stam, (\d+)\)\)/.exec(SAVE_SRC);
    assert.strictEqual(Number(twinDflt[1]), STAM, `存档缺字段默认给的是 ${twinDflt[1]}，表里满的那一格是 ${STAM}`);
    /* 力竭闩与步行零头是同一族的界内账：漏一位＝刷新一次力竭自己散了／零头白送 */
    assert.ok(/tired: e\.tired \? 1 : 0,/.test(SAVE_SRC), "力竭闩没进存档白名单：刷新一次力竭自己散了");
    assert.ok(/walkAcc: capped\(MD \? MD\.STAM_WALK_TILES - 1 : 0, int\(e\.walkAcc, 0\)\)/.test(SAVE_SRC),
        "步行零头没进存档白名单，或封顶没读 STAM_WALK_TILES（又抄了一个 3）");
    /* 读档端也要夹一次：脏档能写进负数与 1e9，白名单只管上界，兜底住在 gamemap 的净化里 */
    assert.ok(/Math\.max\(0, Math\.min\(M\.STAM_MAX, Math\.floor\(st\.stam\)\)\)/.test(MAP_SRC),
        "stam 的净化不夹不抹平：老档或脏档一读，那根条就带着负数去比大小");
    assert.ok(/st\.tired = st\.tired \? 1 : 0;\s*if \(st\.stam <= 0\) st\.tired = 1;\s*else if \(st\.stam >= Math\.ceil\(M\.STAM_MAX \* M\.STAM_TIRED_EXIT\)\) st\.tired = 0;/.test(MAP_SRC),
        "力竭闩的补与散不在 chapterState 里：0 点还能跑、或回满还挂着力竭");
    assert.ok(/st\.walkAcc = Math\.max\(0, Math\.min\(M\.STAM_WALK_TILES - 1, Math\.floor\(Number\(st\.walkAcc\) \|\| 0\)\)\)/.test(MAP_SRC),
        "walkAcc 没夹在 0..STAM_WALK_TILES-1：脏档的零头能绕过第四格那一扣");

    /* 扣账只有两个出口：movePlayer 按格扣、妖洞门价一次抽干（CHAPTER_DOORS 里 stam 那一档，见 payDoorExtra）。
       2026-10-21 第二位是他点头加进来的**非按格**消费者：它不开新的计数器、也不进 walkCostDue 那本零头账，
       只把同一本气力一次花完——所以必须点名，不能让它当个没名分的第三处 */
    assert.strictEqual((MAP_SRC.match(/spendStamina\(/g) || []).length, 3,
        "spendStamina 不止三处（定义＋movePlayer 按格＋妖洞门价抽干）：按格扣的账有了没名分的第三个出口");
    assert.ok(/if \(stamLeft\(\) <= 0\) return[\s\S]{0,140}?spendStamina\(stamLeft\(\)\);/.test(MAP_SRC),
        "门价那一手抽气力没先过免收闸：这一界本来就没力气了，扣不动就等于把妖洞锁死");
    assert.ok(/if \(!cave && !swift\) \{\s*const due = run \? 1 : walkCostDue\(ti\);\s*if \(due\) spendStamina\(due\);\s*\}/.test(MAP_SRC),
        "扣账没挡在「洞外且轻身不扣」后面，或步行零头没走 walkCostDue（与 terrain 那条「轻身不涨价」分家）");
    assert.strictEqual((MAP_SRC.match(/walkCostDue\(/g) || []).length, 2,
        "walkCostDue 不止两处（定义＋扣账那一处）：步行零头有了第二个计数器");
    const walkBody = MAP_SRC.slice(MAP_SRC.indexOf("function walkCostDue(ti)"), MAP_SRC.indexOf("function refillStamina()"));
    assert.ok(/if \(st\.burned\.indexOf\(ti\) !== -1\) return 0;[\s\S]*?st\.walkAcc = \(st\.walkAcc \|\| 0\) \+ 1;/.test(walkBody),
        "烧成灰的那几格照样在记步行零头（🔥 灰不绊脚那一刀被踩弯了）");
    assert.ok(/st\.walkAcc = \(st\.walkAcc \|\| 0\) \+ 1;[\s\S]*?if \(st\.walkAcc < M\.STAM_WALK_TILES\) return 0;[\s\S]*?st\.walkAcc = 0;[\s\S]*?return 1;/.test(walkBody),
        "步行零头没按 STAM_WALK_TILES 凑整：走一格就扣，或第 N 格不扣");

    /* 回气：站住 REST_DELAY 才开始、按 REGEN_MS 一点一点还、回到两成散力竭——三处都读表 */
    const restBody = MAP_SRC.slice(MAP_SRC.indexOf("function stepStaminaRest(dt)"), MAP_SRC.indexOf("function spendStamina("));
    assert.ok(/S\.stamIdle \+= dt \* 1000;[\s\S]{0,140}S\.stamIdle < M\.STAM_REST_DELAY_MS/.test(restBody),
        "回气没等满 STAM_REST_DELAY_MS：站着两秒白送一点");
    assert.ok(/while \(S\.stamRegenAcc >= M\.STAM_REGEN_MS && st\.stam < M\.STAM_MAX\)[\s\S]{0,80}st\.stam \+= 1;/.test(restBody),
        "回气没按 STAM_REGEN_MS 每格 1 点：改一个数，HUD 说的速度就成了谎话");
    assert.ok(/if \(st\.tired && st\.stam >= Math\.ceil\(M\.STAM_MAX \* M\.STAM_TIRED_EXIT\)\) \{[\s\S]{0,120}st\.tired = 0;/.test(restBody),
        "回到两成没散力竭（或散闩不在这条回气路上）");
    assert.ok(/stepStaminaRest\(dt\);/.test(MAP_SRC.slice(MAP_SRC.indexOf("function step(ts)"), MAP_SRC.indexOf("function shoeReady"))),
        "step() 没在移动之后调回气：站着永远回不了这口气");

    /* 力竭是一道闩：扣光时上闩并把默认步态翻回步行，isRunning 挡住它（Shift 也不例外） */
    assert.ok(/st\.tired = 1;\s*GAME\.runMode = false;/.test(MAP_SRC),
        "扣光那一刻没上闩／没把默认步态翻回步行：默认还停在「奔跑」");
    assert.ok(/return !!\(shoeReady\(\) && !isTired\(\) && stamLeft\(\) > 0 &&/.test(MAP_SRC),
        "isRunning 没挡住力竭：力竭时按住 Shift 还能跑");
    assert.ok(/if \(!GAME\.runMode && isTired\(\)\) return "tired";/.test(MAP_SRC),
        "toggleGait 没了 tired 那一支：力竭时点按钮只会静静翻面");
    assert.ok(/v === "tired"/.test(UI_SRC), "ui.js 不认 toggleGait 回来的 tired：按钮点下去没有回话");
    /* 力竭的那层惩罚乘在最后：步行、奔跑、轻身都躲不开 */
    assert.ok(/function isTired\(\) \{ return !inCave\(\) && !!chapterState\(S\.zid\)\.tired; \}/.test(MAP_SRC),
        "洞内不吃外层力竭没收进 isTired 的唯一读点");
    assert.ok(/const boost = \(swift \? S\.swiftMul : \(run \? RUN_MULT : 1\)\) \* \(isTired\(\) \? M\.STAM_TIRED_SPEED : 1\);/.test(MAP_SRC),
        "力竭的 ×STAM_TIRED_SPEED 没乘在最后：轻身一开就躲过了这层惩罚");

    /* 一口回满只有一个决策处：🍘 吃／行囊塞满就地嚼／🔥 篝火／🐾 借一步歇脚全走 refillStamina，
       别处再写一次满气力就会漏清力竭与零头。第五处（2026-10-31 候选 6.3）借的是篝火那一层，
       界兽身上不长第二个气力账——所以这里点名，不放开成通配 */
    assert.strictEqual((MAP_SRC.match(/refillStamina\(\)/g) || []).length, 5,
        "refillStamina 的调用点不是五处（定义＋🍘吃＋行囊塞满就地嚼＋🔥篝火＋🐾借一步歇脚）：回满有了没名分的出口");
    assert.strictEqual((MAP_SRC.match(/st\.stam = M\.STAM_MAX/g) || []).length, 1,
        "除了 refillStamina 还有别处直接写满气力：力竭与零头漏清");
    const refillBody = MAP_SRC.slice(MAP_SRC.indexOf("function refillStamina()"), MAP_SRC.indexOf("function stepStaminaRest"));
    assert.ok(/st\.tired = 0;[\s\S]{0,100}st\.walkAcc = 0;[\s\S]{0,100}S\.stamIdle = 0;[\s\S]{0,100}S\.stamRegenAcc = 0;/.test(refillBody),
        "一口回满没把力竭／零头／歇气计时一起清掉");

    /* 步态按钮的唯一决策处：ui.js 只念结果，不许在点击回调里再读一遍鞋账与气力账 */
    assert.ok(/gm && gm\.toggleGait && gm\.toggleGait\(\)/.test(UI_SRC), "步态按钮没走 toggleGait：闸门散回了输入层");
    assert.ok(!/mapState\[[^\]]*\]\.stam|mapState\.\w+\.stam/.test(UI_SRC),
        "ui.js 绕开 stamLeft 直接翻本章的气力账：两处读＝「还剩几步」会有两个答案");

    /* 配点与接线：干粮是「每章一次」那一族，四档模板都要留着它，且分支排在 lamp 兜底之前 */
    assert.strictEqual((MD_SRC.match(/snack: 1\b/g) || []).length, 4, "BUDGETS 里不是四档都留着 snack: 1");
    assert.ok(/npc: base\.npc, shoe: base\.shoe, door: base\.door, prop: base\.prop, snack: base\.snack/.test(MD_SRC),
        "budgetFor 没把 snack 透传下去：档位一换，干粮凭空消失");
    /* 顺序只在该量它的那只手内部量：pickItem 之外别处也写 `e.item !== "lamp"`（🌫 替人点灯挑最近那盏就是），
       拿全文件第一个命中当兜底闸，等于让新功能改一句话就把这条规则判红 */
    const pickBody = MAP_SRC.slice(MAP_SRC.indexOf("function pickItem("), MAP_SRC.indexOf("function tryCache("));
    assert.ok(MAP_SRC.indexOf("function pickItem(") > -1 && pickBody.length > 200, "pickItem 的函数体切不出来：这条尺没量到东西");
    const snackBranch = pickBody.indexOf('if (e.item === "snack") {');
    const lampGuard = pickBody.indexOf('if (e.item !== "lamp") return;');
    assert.ok(snackBranch > -1 && snackBranch < lampGuard,
        "pickItem 的 snack 分支排到了 lamp 兜底之后：拾取被当场 return 吞掉");
    assert.ok(/if \(e\.item === "snack"\) return \{ emoji: M\.SNACK\.emoji, label: M\.SNACK\.name \};/.test(MAP_SRC),
        "entView 认不出 snack——玩家照着帮助找一枚饼，图上却是一盏灯的脸");
    /* 溢出那一句的价码从现成的 overflowHeal 现推，别抄文案里的 8% */
    const ovf = /p\.hp = Math\.min\(p\.hpMax, p\.hp \+ Math\.round\(p\.hpMax \* ([\d.]+)\)\)/.exec(MAP_SRC);
    assert.ok(ovf, "overflowHeal 的回血率读不到：帮助那句百分比没有真源");
    const ovfPct = Math.round(Number(ovf[1]) * 100);

    /* 帮助：那一条必须存在、数字从表里现推、且把「两本账」说清楚 */
    const entry = /<li><strong>🏃 那口气[\s\S]*?<\/li>/.exec(HELP);
    assert.ok(entry, "帮助里没有「🏃 那口气」这一条：这根条成了没人解释的黑盒");
    const txt = entry[0];
    const CP_NUM = "零一二三四五六七八九十";
    assert.ok(txt.includes(`🏃 N/${STAM}`), `帮助那句余额读数与表不同（现算 ${STAM}）：改了封顶不改文案，玩家照着旧数算脚程`);
    assert.ok(txt.includes(`一枚回满 ${STAM} 点`) && txt.includes(`这 ${STAM} 点`),
        `帮助里那两处 ${STAM} 与表分家`);
    assert.ok(txt.includes(`步行每踏进${CP_NUM[WALK]}格耗 1 点`),
        `帮助那句「步行几格耗 1 点」与 STAM_WALK_TILES（现算 ${WALK}）分家`);
    assert.ok(txt.includes(`站住不动 <strong>${MAPDATA.STAM_REST_DELAY_MS / 1000} 秒</strong>`)
        && txt.includes(`每 ${MAPDATA.STAM_REGEN_MS / 1000} 秒回 1 点`),
        "帮助那句歇气门槛／回气速度与 STAM_REST_DELAY_MS／STAM_REGEN_MS 分家");
    assert.ok(txt.includes(`回到 <strong>${TIRED_EXIT} 点</strong>`),
        `帮助那句力竭解除线与表分家（现算 ${TIRED_EXIT} 点）`);
    assert.ok(txt.includes(`移速 ×${MAPDATA.STAM_TIRED_SPEED}`),
        `帮助那句力竭移速与 STAM_TIRED_SPEED（现算 ${MAPDATA.STAM_TIRED_SPEED}）分家`);
    assert.ok(txt.includes(`各回 ${ovfPct}%`), `帮助那句溢出的回血率与 overflowHeal 分家（现算 ${ovfPct}%）`);
    assert.ok(/这一根收的是<strong>气力<\/strong>/.test(txt) && /那一项扣的是<strong>血<\/strong>/.test(txt),
        "那一条没把「收的是气力不是血」写明白");
    /* ⚠️ 预算是 80 不是 40：2026-10-16 审计实测这两句**正好吃掉 40／40，余量 0.0%（顶格）**——
       任何在「轻身」与「一格都不扣」之间补一个字的文案改动都会红，而报出来的话是
       「轻身期间不扣这一条没写进帮助」：明明写了，只是变远了。抬到 80，留一倍余量。 */
    assert.ok(/轻身[\s\S]{0,80}一格都不扣/.test(txt), "轻身期间不扣这一条没写进帮助（与代码那条闸门分家）");
    /* 图例点名这张脸：只在正文里出现一次的话，玩家在图上看不到它的户口 */
    const legend = /<li><strong>🧭 图例：<\/strong>[\s\S]*?<\/li>/.exec(HELP);
    assert.ok(legend && /🍘 行路干粮/.test(legend[0]), "🧭 图例里没有 🍘：图上有这张脸，帮助却不认它");
    /* 地段条那一侧的交叉引用：读过 ×1.5 那一笔的人要能在同一句里看到它不走那根条 */
    const terr = /<li><strong>🌿 地段[\s\S]*?<\/li>/.exec(HELP);
    assert.ok(terr && /两件事，各记各的/.test(terr[0]) && /那口气/.test(terr[0]),
        "地段条的奔跑加价没留指向那根条的交叉引用：气力和血各说各的");
    /* 跑鞋条不再自称"什么都不耗"：它耗的是那口气，句末要给读者留一个去处 */
    const shoe = /<li><strong>👟 疾风跑鞋[\s\S]*?<\/li>/.exec(HELP);
    assert.ok(shoe && /不耗灵力[\s\S]{0,80}那口气/.test(shoe[0]),
        "跑鞋条还写着「不耗灵力，也不改变视野半径」却没提那口气：读一半规则的人会以为跑步真的零代价");

    /* 🍘 跑光那一刻的那一句指路（作者 2026-10-13 拍「跑光时指一次」）：手册下面要用，先读进来
       活侧钉"只有一处请它、量的是玩家脚下那一格、三种下场各有各的句"，
       话侧钉"帮助与手册都说清只报那一次"，反查钉"这根条与图例不许常驻方位"与"两把尺不许并成一把" */
    const man = readManual();
    const hintDef = MAP_SRC.indexOf("function snackHint()");
    assert.ok(hintDef > -1, "snackHint 不在了：跑光那一刻的话又变回只说有这么一枚饼");
    const hintBody = MAP_SRC.slice(hintDef, MAP_SRC.indexOf("\n    }", hintDef));
    assert.ok(/Math\.floor\(e\.x \/ M\.TILE\) - Math\.floor\(S\.player\.x \/ M\.TILE\)/.test(hintBody),
        "那句方位不再量你脚下那一格：报了图的中心等于说一句没用的话（那一刻玩家的位置是已知量）");
    assert.ok(!/S\.map\.(width|height)/.test(hintBody),
        "snackHint 里出现了整幅图的中心——与 🌀 那位领袖那把尺并成一把了（原点不同，刻意不并）");
    assert.ok(/你脚下这一格的\$\{side\}侧/.test(hintBody) && /已经吃过了/.test(hintBody) && /去找本界那枚/.test(hintBody),
        "三种下场缺了一整支：场上有饼要报方位、吃过的要老实说只能站住慢慢回、这一章压根没摆下的不许谎报前两者");
    assert.ok(/opened\.some\(\(id\) => String\(id\)\.indexOf\("snack"\) === 0\)/.test(hintBody),
        "「吃过」与「没摆下」不再靠 opened 那本账分开：没有的那一枚会被谎报成吃过的");
    assert.strictEqual((MAP_SRC.match(/snackHint/g) || []).length, 3,
        "snackHint 不止三处（定义／导出／那一条话）：方位有了第二个出口，「只报那一次」就守不住了");
    assert.ok(/想吃回来：\$\{snackHint\(\)\}/.test(MAP_SRC), "跑光那条话没接上指路：那句还停在旧文案");
    const barTip = /stamEl\.title = `([^`]*)`/.exec(MAP_SRC);
    assert.ok(barTip && !/侧|吃过/.test(barTip[1]),
        "HUD 那根条的 title 常驻了方位或「吃过」：作者拍的是只报那一刻一次，过后不再提");

    /* 帮助与手册两侧都要把"只报一次"这句说明白 */
    assert.ok(/顺带报一次方位[\s\S]{0,120}只在那一刻报[\s\S]{0,120}不常驻/.test(txt),
        "帮助那条没写清方位只报一次：玩家会以为 HUD 上该一直挂着它");
    const manSnack = /\*\*🍘 行路干粮与本界那口气\*\*[\s\S]*?\n(?=- |\s*\*\*⚠️)/.exec(man);
    assert.ok(manSnack && /顺带报一次方位[\s\S]{0,160}只报那一刻一次[\s\S]{0,200}不常驻/.test(manSnack[0]),
        "《游戏说明》没跟着写那句方位只报一次：手册与帮助开始各说各话");
    assert.ok(manSnack && /站住歇气慢慢回/.test(manSnack[0]),
        "手册没说清「吃过之后这一界只能站住歇气慢慢回」那一个下场");
    assert.ok(manSnack && manSnack[0].includes(`一枚回满 ${STAM} 点`) && manSnack[0].includes(`走${CP_NUM[WALK]}格耗 1 点`),
        `《游戏说明》里那几处 ${STAM}／${WALK} 与表分家`);
    assert.ok(manSnack && manSnack[0].includes(`回到 **${TIRED_EXIT} 点**`) && manSnack[0].includes(`×${MAPDATA.STAM_TIRED_SPEED}`),
        `《游戏说明》里的力竭解除线与移速（现算 ${TIRED_EXIT} 点／×${MAPDATA.STAM_TIRED_SPEED}）与表分家`);
    /* 上面那张速查表也报同一组数：改了表不回这张表改，读者会照着另一套账算脚程 */
    assert.ok(man.includes(`本章共 ${STAM} 点`) && man.includes(`走${CP_NUM[WALK]}格也耗 1 点`) && man.includes(`回到 ${TIRED_EXIT} 点才散`),
        `《游戏说明》开头那张表的 ${STAM}／${WALK}／${TIRED_EXIT} 与表分家`);

    /* 反话闸门：全站（帮助＋《游戏说明》）任何一处把两本账并成一句话，这里就红 */
    [/跑步掉血/, /跑步扣血/, /奔跑掉血/, /奔跑扣血/, /跑着掉血/, /那口气[\s\S]{0,12}掉血/].forEach((re) => {
        assert.ok(!re.test(HELP), `帮助里出现了把两本账并成一句的说法：${re}`);
        assert.ok(!re.test(man), `《游戏说明》里出现了把两本账并成一句的说法：${re}`);
    });

    /* HUD 接线：条在 DOM 里、常驻、样式有三态（填充／跑光／力竭），少一处就是"改了源码没改界面" */
    assert.ok(/id="map-stam"/.test(HTML), "index.html 里没有那根条：updateHud 写的是空气");
    assert.ok(/stamEl\.classList\.remove\("d-none"\)/.test(MAP_SRC),
        "那根条又跟着跑鞋藏起来了：没鞋的界看不见这口气，玩家走了半张图才撞见一个没解释过的力竭");
    assert.ok(/classList\.toggle\("stam-tired", tired\)/.test(MAP_SRC), "力竭那一档没挂到条上：玩家分不清「没气了」与「力竭闩着」");
    assert.ok(/\(tired \? " · 力竭" : ""\)/.test(MAP_SRC), "条上没写「· 力竭」两个字：琥珀色不是每位玩家都读得懂");
    assert.ok(/\.map-stam\s*\{/.test(CSS) && /var\(--stam/.test(CSS), ".map-stam 的填充不吃 --stam：那条永远是满的");
    assert.ok(/\.map-stam\.stam-empty/.test(CSS), "跑光那一档没有转灰的样式：玩家分不清「没气了」和「没这功能」");
    assert.ok(/\.map-stam\.stam-tired\s*\{/.test(CSS), "力竭那一档没有琥珀色的字与边框：闩着与只是回气中长得一样");
    assert.ok(/\.map-stam\.stam-tired:not\(\.stam-empty\)\s*\{/.test(CSS), "力竭但还有几点时没有琥珀色填充：条颜色与读数对不上");
    assert.ok(/力竭/.test(barTip[1]), "HUD 那根条的 title 没解释力竭：玩家看到琥珀条也不知道为什么跑不动");
});

/* ============ 🎒 行囊＝跨章背包（2026-10-16） ============
   这一族的立身之本是「跨章的是干粮本身，不是它要还的那口气」：`stam` 仍是界内账，
   干粮挂 `GAME.bag` 跟着整局走。两本账一旦混住，不是多给就是凭空多出干粮，所以
   单一真源（SNACK_CAP）、单一决策处（eatSnack）、不进 mapState、老档按空包起步，四处都得钉。 */
test("🎒 行囊：上限只有一处真源、吃一枚只有一处决策处、干粮不进本界那本账", () => {
    const MD_SRC = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const man = readManual("docs/地图与探索.md");
    const CAP = MAPDATA.SNACK_CAP;
    assert.ok(Number.isInteger(CAP) && CAP > 0, "SNACK_CAP 读不到正整数：下面的对撞没有真源");
    assert.ok(/const SNACK_CAP = \d+;/.test(MD_SRC), "SNACK_CAP 不再住在 mapdata 那张表里：行囊上限有了两个答案");
    /* 收进来的那一刻按表里的封顶卡住（别处再写一个数＝调上限只改一半） */
    assert.ok(/GAME\.bag\.snack >= M\.SNACK_CAP/.test(MAP_SRC), "收进行囊不读 SNACK_CAP：塞满之后还在往里塞");
    assert.ok(!/snack: (?!0)\d/.test(SAVE_SRC.match(/bag: \{[^}]*\}/)?.[0] || ""),
        "存档那一行抄死了个数：改了 SNACK_CAP 不回这里改，读档就换一本账");

    /* 两本账不许混：干粮与帖都挂 GAME（整局），气力挂 mapState[zid]（界内） */
    assert.ok(/bag: \{ snack: 0, letter: 0 \}/.test(fs.readFileSync(path.join(__dirname, "../js/core/state.js"), "utf8")),
        "GAME 上没有 bag 这一格（或 📨 那一格没同行初始化）：行囊落回了空处");
    assert.ok(!/mapState\[[^\]]*\]\.bag|st\.bag/.test(MAP_SRC), "行囊进了本界那本账：换界就被抹平，跨章背包名存实亡");
    /* 存档：老档缺这一格按空包起步（读档凭空多出干粮最伤）*/
    assert.ok(/GAME\.bag = \{ snack: Math\.max\(0, Math\.floor\(Number\(obj\.bag && obj\.bag\.snack\) \|\| 0\)\)/.test(SAVE_SRC),
        "读档没把缺字段归成空包：老档一读就多出一袋饼");
    assert.ok(/GAME\.bag\.letter = Math\.min\(letterCap/.test(SAVE_SRC), "读档不按 LETTER_CAP 夹封数：改了上限，老档带着四封进来");
    assert.ok(/bag: \{ snack: Math\.max\(0, Math\.floor/.test(SAVE_SRC), "行囊没进存档：跨章带走的干粮刷新即蒸发");

    /* 吃一枚只有一处决策处：ui.js 只念结果，不许再读一遍行囊账与气力账（与 toggleGait 同一条规矩） */
    assert.ok(/gm && gm\.eatSnack && gm\.eatSnack\(\)/.test(UI_SRC), "🎒 那颗没走 eatSnack：闸门散回了输入层");
    const bagClickAt = UI_SRC.indexOf('$("#map-bag").on("click"');
    const bagClickEnd = UI_SRC.indexOf("/* ---------- 📨", bagClickAt);
    assert.ok(bagClickAt >= 0 && bagClickEnd > bagClickAt, "抠不到 🎒 按钮真实现，下面这把尺会量空气");
    const bagClickSrc = UI_SRC.slice(bagClickAt, bagClickEnd);
    assert.ok(!/GAME\.bag|bagInfo\(\)/.test(bagClickSrc), "🎒 按钮绕开 eatSnack 直接翻行囊：两处读＝「还剩几枚」会有两个答案");
    assert.ok(/GAME\.bag\.snack--/.test(MAP_SRC), "扣账不在 gamemap 里：行囊那一格会被点两次扣成负数");

    /* HUD 接线与「空包不许留一颗按了没反应的按钮」 */
    assert.ok(/id="map-bag"/.test(HTML), "index.html 里没有 🎒 那颗：updateHud 写的是空气");
    assert.ok(/bagBtn\.classList\.toggle\("d-none", n <= 0\)/.test(MAP_SRC), "空行囊时 🎒 那颗没收起来");

    /* 帮助／图例／手册三处都得认这个新物件，不然玩家捡到手也不知道它去了哪儿 */
    const legend = /<li><strong>🧭 图例：<\/strong>[\s\S]*?<\/li>/.exec(HELP);
    assert.ok(legend && /🎒 行囊/.test(legend[0]), "🧭 图例里没有 🎒：HUD 冒出一颗按钮，帮助却不认它");
    const stamEntry = /<li><strong>🏃 那口气[\s\S]*?<\/li>/.exec(HELP);
    assert.ok(stamEntry && /收进 🎒 行囊/.test(stamEntry[0]) && /跨章/.test(stamEntry[0]),
        "帮助那条没写清「气力满着时收进行囊带走」：玩家会以为那一枚白扔了");
    assert.ok(/收进 🎒 行囊/.test(man) && /跨章/.test(man), "《游戏说明》没跟着写行囊：手册与帮助开始各说各话");

    /* 2026-10-17 作者「按你的建议」：进包闸门从「气力满着才收」改成「行囊还有一格就收」——拾与吃拆成两件事。
       静态钉两条：① snack 分支里 bagAdd() 必须排在回满气力之前；② 那一支不许再拿气力当进包条件。
       少了任一条，未满体力那一枚又会被就地嚼掉，「跨章带得走」名存实亡（行为侧由 map-engine 四条路兜住）。 */
    const snackAt = MAP_SRC.indexOf('if (e.item === "snack") {');
    const snackSrc = MAP_SRC.slice(snackAt, MAP_SRC.indexOf('if (e.item === "prop") {', snackAt));
    assert.ok(snackSrc.indexOf("bagAdd()") > -1 && snackSrc.indexOf("bagAdd()") < snackSrc.indexOf("refillStamina()"),
        "拾干粮又把「回满气力」排在了「收进行囊」前面：未满体力那一枚会被就地嚼掉，跨章背包空转");
    assert.ok(!/st\.stam >= M\.STAM_MAX/.test(snackSrc),
        "进包又拿「气力满不满」当闸门：每章只一枚、跑图必掉气，那一枚几乎总是就地嚼掉");
});

/* ============ 📨 请战帖＝点名叫阵（2026-11-05） ============
   从 🍘 那一型复制的是"携带"，不是"用途"：干粮还的是这一界的气力，帖换的是"这一仗由谁打"。
   它顶替的是那颗 🗺️ 开关让出来的玩法位——所以四把尺都得硬：上限只有一处真源（LETTER_CAP）、
   每章一枚写在预算表里、收与扣各只有一处出口、名单剔掉 unique（领袖与王是推章的路，一封帖请下来等于抄近路）。
   最后一把是行为侧的（tests/core.test.cjs 那条），这里只钉源码形态。 */
test("📨 请战帖：上限一处真源、每章一枚写在预算、收与扣各只有一处出口", () => {
    const MD_SRC = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const BTL_SRC = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const CAP = MAPDATA.LETTER_CAP;
    assert.ok(Number.isInteger(CAP) && CAP > 0, "LETTER_CAP 读不到正整数：下面的对撞没有真源");
    assert.ok(/const LETTER_CAP = \d+;/.test(MD_SRC), "LETTER_CAP 不再住在 mapdata 那张表里：行囊上限有了两个答案");
    assert.ok(/GAME\.bag\.letter >= M\.LETTER_CAP/.test(MAP_SRC), "收帖不读 LETTER_CAP：塞满之后还在往里塞");
    assert.ok(/letterInfo: \(\) => \(\{ count: letterCount\(\), cap: M\.LETTER_CAP \}\)/.test(MAP_SRC),
        "顶栏那颗钮读的封数与上限不是同一处出口：钮上的 ×N 会和行囊里的真数分家");

    /* 每章恰好一枚：四档预算一档都不许漏（漏一档＝那一型的界撒不出帖） */
    Object.keys(MAPDATA.BUDGETS).forEach((t) => assert.strictEqual(MAPDATA.BUDGETS[t].letter, 1,
        `${t} 档的 letter 不是 1：按这一型生成的界没有驿路帖`));
    assert.ok(/letter: base\.letter/.test(MD_SRC), "配点摇动后的预算没把 letter 透出去：撒点读到 undefined，一枚都不撒");
    assert.ok(/take\(0\.3, 0\.93, budget\.letter, \(\) => \(\{ id: "letter", kind: "item", item: "letter"/.test(MD_SRC),
        "📨 的撒点不接 budget.letter：改了 BUDGETS 不回这里，帖就再也不掉");

    /* 脸来自那张表；收与扣各只有一处 */
    assert.ok(/if \(e\.item === "letter"\) return \{ emoji: M\.LETTER\.emoji, label: M\.LETTER\.name \}/.test(MAP_SRC),
        "📨 那格画的不是表里那张脸：改了字形，图上的脸与拾取文案分家");
    assert.ok(/GAME\.bag\.letter\+\+/.test(MAP_SRC), "收帖不在 gamemap 的 letterAdd 里：行囊那一格没人加");
    assert.ok(/GAME\.bag\.letter = Number\(GAME\.bag\.letter\) - 1/.test(BTL_SRC),
        "扣账不在 battle.js 的点名叫阵里：花一封与不花一封会有两个答案");

    /* 接线与帮助：新按钮、新弹窗、图例都得认这一枚 */
    assert.ok(/id="btn-callout"/.test(HTML) && /id="modal-callout"/.test(HTML),
        "📨 那颗钮或点名弹窗不在页面上：ui.js 写的是空气");
    /* 开关降级那笔账的最后一处：日志里也不许再自报「纯战斗模式」这种玩法身份（帮助已改口，切档那一句还留着就是两套话） */
    assert.ok(!/纯战斗/.test(MAP_SRC), "地图那颗开关切档的日志还在自报玩法身份：它只管地图画不画");
    assert.ok(/地图已收起/.test(MAP_SRC) && /点名叫阵/.test(MAP_SRC),
        "收起那一句没交代「只剩战斗」与开仗的三处去处：玩家关掉地图会以为没仗可打");
    const legend = /<li><strong>🧭 图例：<\/strong>[\s\S]*?<\/li>/.exec(HELP);
    assert.ok(legend && /📨 请战帖/.test(legend[0]), "🧭 图例里没有 📨：地图上多一枚没解释过的牌脸");
});

/* ---------- 🎒 存档上限一律引真源（2026-10-16 审计后新增） ----------
   由来：审计发现 `js/save.js` 把几个封顶各抄成字面量——lamp 10 / springs 2 / stam 120 /
   herbQuest 3 / codexRewards 5，与真源同值却**不同源**：真源一改，存档静默失同步，
   而"改真源"这事本身不会因为测试绿而自动发生（本项目已经栽过这个当）。burns 更糟：
   注释自称「只夹封顶（terrain 的 BURN_QUOTA＝3）」，代码里却只写 `int(e.burns, 0)` 根本没有上限，
   全靠 chapterState 事后补夹兜住——sanitize 层自己那句承诺是空的（注释在撒谎，静默绿灯）。
   现全部改成运行时读真源。这一条把「必须引真源」钉死，红的名字就该报"存档上限"。 */
test("🎒 存档上限一律引真源：save.js 里不许再抄第二个封顶数字", () => {
    const want = [
        [/lamp: capped\(MD && MD\.LAMP_CAP,/, "🗼 灯盏上限没引 LAMP_CAP"],
        [/springs: capped\(MD && MD\.SPRING_QUOTA,/, "💧 泉眼上限没引 SPRING_QUOTA"],
        [/stam: capped\(MD && MD\.STAM_MAX,/, "🏃 气力上限没引 STAM_MAX"],
        [/herbQuest: capped\(NP && NP\.QUEST_NEED,/, "🌿 委托采株上限没引 QUEST_NEED"],
        [/burns: capped\(TR && TR\.BURN_QUOTA,/, "🌿 放火上限没引 BURN_QUOTA"],
        [/s\.codexRewards = tiers \? Math\.min\(tiers\.length,/, "📖 图鉴奖励档数没引 CODEX_REWARD_TIERS.length"],
    ];
    want.forEach(([re, msg]) => assert.ok(re.test(SAVE_SRC),
        msg + "：改回抄一个数字＝真源一动就静默失同步（同 🎣 springs 那条口径）"));
    /* helper 本身也要在：上面的写法全靠它「真源不在场就宁可不夹，绝不自己编一个数」 */
    assert.ok(/const capped = \(v, n\) => \(Number\.isFinite\(v\) \? Math\.min\(v, n\) : n\);/.test(SAVE_SRC),
        "save.js 里那个「真源在场才夹」的 capped 不见了：上面六条写法会全部变成未定义");

    /* 保底计数没有导出常量（battle 里是一条字面量判据），所以只能把这两个数钉在一起 */
    const pity = /GAME\.rewardPity = Math\.min\((\d+),/.exec(SAVE_SRC);
    assert.ok(pity, "读不到存档里的 rewardPity 封顶：这一条对撞没有真源");
    const battleSrc = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const battlePity = /GAME\.rewardPity >= (\d+)/.exec(battleSrc);
    assert.ok(battlePity, "battle 里那条保底触发判据读不到：两个数无从对撞");
    assert.strictEqual(pity[1], battlePity[1],
        `存档把保底计数夹在 ${pity[1]}，而 battle 的触发判据是 ${battlePity[1]}：两边分家，脏档会带着一个「马上保底」的值进战斗`);
});

/* ---------- 📜 脚本加载序（2026-10-16 审计后新增） ----------
   由来：审计发现 `index.html` 的承重加载序**一条护栏都没有**，而旧的项目记忆里把它**写反了**
   （写成 sfx → … → ui → main）。一旦有人照那句去重排脚本，ui 会覆盖掉 sfx 的包装，
   全局音效静默——而画面看不出任何异常。这条把两条硬序从源码现读钉住。 */
test("📜 脚本加载序：ui 必须先于 sfx（sfx 链式包裹 ui 建的 GameFx.onFx）、bossart 先于 svg-templates", () => {
    const order = [...HTML.matchAll(/<script src="(js\/[^"?]+)/g)].map((m) => m[1]);
    const at = (f) => order.indexOf(f);
    ["js/ui.js", "js/sfx.js", "js/bgm.js", "js/sprites/bossart.js", "js/svg-templates.js"].forEach((f) => {
        assert.ok(at(f) > -1, `index.html 里找不到 ${f}：加载序这条对撞没有真源`);
    });
    assert.ok(at("js/sprites/bossart.js") < at("js/svg-templates.js"),
        "bossart.js 排到了 svg-templates.js 之后：后者顶层就读前者的 SP 脸色表，会取到 undefined（敌人脸色全丢）");
    assert.ok(at("js/ui.js") < at("js/sfx.js"),
        "ui.js 排到了 sfx.js 之后：sfx 靠链式包裹 ui 建的 GameFx.onFx 才发得出声（存 prevOnFx 再调 play），"
        + "ui 在后会把那层包装整个覆盖掉——全局音效静默，而画面看不出来");
    assert.ok(at("js/sfx.js") < at("js/bgm.js"),
        "bgm.js 排到了 sfx.js 之前：前者复用后者的 AudioContext");
    /* 把这两条顺序约束的「理由」也钉住：理由没了，顺序就是可以商量的 */
    assert.ok(/const prevOnFx = GameFx\.onFx;/.test(fs.readFileSync(path.join(__dirname, "../js/sfx.js"), "utf8")),
        "sfx 不再链式包裹 GameFx.onFx：上面那条顺序约束已失去理由（若是**有意**改设计，请连同这条断言一起删）");
    assert.ok(/root\.GameFx\.onFx = function/.test(fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8")),
        "ui 不再建立 GameFx.onFx：同上");
});


/* ---------- 💎 碎片：每张卡各一本账（2026-10-21 作者拍板） ----------
   旧口径是「按档一个池子」：蓝/紫/橙碎片通用，任意同档卡都能合。作者的否决原话是
   「这个卡的碎片都是不一样的，每个碎片对应的卡都是不一样的」。
   现口径：一次掉落先按档摇、再从那一档挑**一张具体的卡**（优先一张都没有的，其次未满 3 本），
   落 1 枚它自己的碎片；合成只吃同名碎片，蓝 2 / 紫 5 / 橙 3 枚。
   白卡照旧直落整卡；整池白卡满 3 本时这一份不产，也不折别档碎片。
   这一条钉住：① 三张表只有 player.js 一处真源；② 六个随机口子全走 grantRandomShard／grantCardShards；
   ③ 存档按 cardId 存、旧档的 blue/purple/orange 三键丢弃；④ 门价按档凑、扣的仍是具体卡；
   ⑤ 帮助/手册/架构三处同调。 */
test("💎 碎片的静态护栏：三张表只在 player.js、随机口子全走 grantRandomShard、存档按 cardId 存", () => {
    /* 价码不是拍脑袋：一周目 roll 数（.workbuddy/shard-estimator.cjs 现算，2026-10-20 校准）
       蓝 ≈102 / 紫 ≈56 / 橙 ≈16，一次 roll 三档各得 1 枚；合成价蓝 2、紫 5、橙 3。
       每卡独立后一张卡只吃自己那几枚，所以这里比较的仍是「每张卡平均攒得到的枚数」：
       32 张随机池（蓝 19 + 紫 9 + 橙 4）都换得完，价码才算没把 100% 收集率变成空头支票。
       下面三条只是**下界**：守「别定价高到换不完」；改表之前先重算这几个期望。 */
    const blueRolls = 102, purpleRolls = 56, orangeRolls = 16;
    const perBlue = SHARD_COST.blue / SHARD_YIELD.blue;
    const perPurple = SHARD_COST.purple / SHARD_YIELD.purple;
    const perOrange = SHARD_COST.orange / SHARD_YIELD.orange;
    assert.ok(perBlue * 19 <= blueRolls * 1.1,
        `一周目换完 19 张随机蓝卡要 ${perBlue * 19} 枚蓝碎片，而其中只有约 ${blueRolls} 枚——价码定高了，收集率 100% 又变空头支票`);
    assert.ok(perPurple * 9 <= purpleRolls * 1.1,
        `一周目换完 9 张随机紫卡要 ${perPurple * 9} 枚紫碎片，而其中只有约 ${purpleRolls} 枚`);
    assert.ok(perOrange * 4 <= orangeRolls * 1.1,
        `一周目换完 4 张随机橙卡要 ${perOrange * 4} 枚橙碎片，而其中只有约 ${orangeRolls} 枚`);
    /* 碎片收蓝/紫/橙：白是入门档，第一张卡就该是整卡 */
    assert.deepStrictEqual(SHARD_TIERS, ["blue", "purple", "orange"],
        "碎片的档位名单改了：白照旧直落整卡，蓝/紫/橙三档才进碎片");
    assert.ok(!("white" in SHARD_YIELD) && !("white" in SHARD_COST),
        "白上了碎片表：白是入门档，第一张卡就该是整卡，不该让新人先攒碎片");
    assert.ok(("blue" in SHARD_YIELD) && ("blue" in SHARD_COST),
        "蓝档不在碎片表里：蓝同样产碎片，退出就是把裁决当没发生过");
    /* 作者 2026-10-21 拍板：蓝 2 / 紫 5 / 橙 3（紫从 4 提到 5——一份紫碎片只喂一张卡） */
    assert.deepStrictEqual({ ...SHARD_COST }, { blue: 2, purple: 5, orange: 3 },
        "合成价码没按作者最后的裁决落表（蓝 2 / 紫 5 / 橙 3）");

    /* 三张表的字面量只许出现在 player.js：别处再抄一份，改表就静默失同步 */
    const literals = ["blue: 1", "purple: 1", "orange: 1", "blue: 2", "purple: 5", "orange: 3"];
    const owners = {};
    ["js/core/player.js", "js/core/battle.js", "js/map/gamemap.js", "js/ui.js", "js/save.js", "js/main.js", "js/core/state.js"]
        .forEach((f) => {
            const src = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
            literals.forEach((lit) => { if (src.indexOf(lit) > -1) (owners[lit] = owners[lit] || []).push(f); });
        });
    literals.forEach((lit) => assert.deepStrictEqual(owners[lit] || [], ["js/core/player.js"],
        `${lit} 这个字面量出现在了 player.js 之外：碎片价码/产出只有一个真源`));

    /* 六个随机口子全走 grantRandomShard：谁自己往 GAME.shards 上加数，就绕过了唯一的日志与脏标记 */
    const BATTLE = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const dropAt = BATTLE.indexOf("function rollCardDrop");
    const dropSrc = BATTLE.slice(dropAt, BATTLE.indexOf("function applyDefeatPenalty", dropAt));
    assert.ok(dropSrc.indexOf("root.grantRandomShard") > -1 && dropSrc.indexOf("root.grantRandomShard") < dropSrc.indexOf("return pool["),
        "rollCardDrop 里 grantRandomShard 不在返卡之前：蓝/紫/橙会继续直落整卡");
    assert.ok(/if \(root\.shardTierOf && root\.shardTierOf\(rarity\)\)/.test(dropSrc),
        "rollCardDrop 不再先问 shardTierOf：门槛折算与碎片折算的次序会乱");
    const PLAYER = fs.readFileSync(path.join(__dirname, "../js/core/player.js"), "utf8");
    const itemAt = PLAYER.indexOf("if (reward.card) {");
    const itemSrc = PLAYER.slice(itemAt, PLAYER.indexOf("if (parts.length) GameLog.push", itemAt));
    assert.ok(itemSrc.indexOf("shardTierOf(rarity)") > -1, "奇遇/宝箱的 reward.card 分支不过碎片闸");
    assert.ok(/grantRandomShard\(rarity, shardYieldOf\(rarity\)\)/.test(itemSrc),
        "奇遇/宝箱不再走 grantRandomShard：会绕过唯一的日志与脏标记");
    const legacyAt = PLAYER.indexOf("function addRandomCardsToUnlocked");
    const legacySrc = PLAYER.slice(legacyAt, PLAYER.indexOf("function ensureCardOwned", legacyAt));
    assert.ok(legacySrc.indexOf("shardTierOf(gated)") > -1, "周目传承不过碎片闸");
    assert.ok(/grantRandomShard\(gated, shardYieldOf\(gated\)\)/.test(legacySrc),
        "周目传承不再走 grantRandomShard：合成账会绕开唯一进账口");
    /* 三选一那三个槽：白出卡、蓝/紫/橙出「某张卡自己的」碎片，两头都得有 */
    assert.ok(/shardCard: got\.card, tier: got\.tier, count: got\.count/.test(UI_SRC),
        "战后三选一不再产出「具体某张卡」的碎片");
    assert.ok(UI_SRC.indexOf("picked.shardCard") > -1, "三选一的结算不认卡片碎片：拿了不生效");
    assert.ok(/root\.grantCardShards\(picked\.shardCard\.id, picked\.count\)/.test(UI_SRC),
        "三选一结算没走 grantCardShards：碎片会绕过唯一进账口");
    /* 同一张卡的碎片不摆两堆：排除名单必须喂给 pickRandomShard */
    assert.ok(/pickRandomShard\(gated, usedShardIds\(\)\)/.test(UI_SRC),
        "三选一不再排除已上桌的卡：三个槽可能摆同一张卡的碎片");

    /* 存档：键是 cardId，旧档的 blue/purple/orange 三键一律丢弃（作者拍板旧档不管） */
    const SAVE = fs.readFileSync(path.join(__dirname, "../js/save.js"), "utf8");
    assert.ok(/shards: shardsPayload\(\)/.test(SAVE), "save.js 的 payload 里没有 shards");
    assert.ok(/GAME\.shards = sanitizeShards\(obj\.shards\)/.test(SAVE), "读档不还原 shards：碎片会在 F5 之后凭空消失");
    assert.ok(/root\.GamePlayer && root\.GamePlayer\.shardCardOf/.test(SAVE),
        "存档层没按 shardCardOf 校验键：旧档的 blue/purple/orange 会被当成卡 id 留下");
    assert.ok(!/SHARD_KEYS/.test(SAVE), "存档层又抄了一份档位名单：每卡独立后该认 cardId，不认档");

    /* 三处文档同调：帮助、手册、架构都说得上这件事（改口径一次改三处） */
    assert.ok(HELP.indexOf("碎片") > -1, "帮助里没提碎片：玩家不知道蓝/紫/橙为什么不掉整卡");
    assert.ok(HELP.indexOf("蓝 2 / 紫 5 / 橙 3") > -1,
        "帮助里没写合成价码「蓝 2 / 紫 5 / 橙 3」：UI 上那颗按钮成了没解释的开关");
    assert.ok(HELP.indexOf("A 的碎片替不了 B") > -1, "帮助没说清碎片只认同名卡");
    const MANUAL = readManual("docs/战斗与卡牌.md");
    const ARCH = fs.readFileSync(path.join(__dirname, "../docs/架构.md"), "utf8");
    assert.ok(MANUAL.indexOf("碎片") > -1, "《游戏说明》没提碎片");
    assert.ok(ARCH.indexOf("SHARD_YIELD") > -1, "架构.md 没记碎片的真源位置：下个会话会重新发明一遍");

    /* 2026-10-18 作者拍「NPC/小动物/果树都掉碎片」：三个新来源也都只走 grantRandomShard 这一本账，
       任何一处自己往 GAME.shards 上加数都会绕过唯一的日志与脏标记（与上面六个随机口子同一条尺）。
       变异刀：把 gamemap.js 里那句 root.grantRandomShard("blue", 1) 删掉，这条断言当场红。 */
    const GM = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    assert.ok(/function pickGrove/.test(GM), "果树摘取函数 pickGrove 不见了：整条果树互动被删了");
    assert.ok(/applyItemReward\(\{\s*healPercent:\s*M\.GROVE_HEAL,\s*card:\s*"blue"/.test(GM),
        "果树不走 applyItemReward 的 card:\"blue\" 口：蓝碎片会绕开唯一进账口直接落账");
    assert.ok(/verdict > 0 && root\.grantRandomShard/.test(GM),
        "界兽猜拳赢家不掉碎片：作者 2026-10-18 拍的那一口被撤了");
    assert.ok(/root\.grantRandomShard\("blue", 1\)/.test(GM),
        "界兽猜拳赢家掉的不是 1 枚蓝卡碎片：价码改了但没同步到 win 结算");
    const NPC = fs.readFileSync(path.join(__dirname, "../js/map/npctalk.js"), "utf8");
    assert.ok(/root\.grantRandomShard\("blue"/.test(NPC) && /root\.grantRandomShard\("purple"/.test(NPC),
        "NPC 复命谢礼不走 grantRandomShard：蓝/紫碎晶会绕开唯一进账口");
});

/* ---------- ✊ 2026-10-20 猜拳名册从「逐枚点名」放宽成两级：文案与名册互量 ----------
   那一本碎片账的帮助里，「…界兽猜拳」前面点的是各族的代表脸（一族一枚就够——逐枚点齐会把
   「一族共用一笔账」那句话又拆成三行）。名册添了一族而文案没跟上，玩家就少知道一处能赌的手。 */
test("✊ 帮助里「界兽猜拳」那几处点齐了名册上的每一族：上桌条件放宽一族，文案就得跟上一枚代表脸", () => {
    const M = require(path.join(__dirname, "../js/map/mapdata.js"));
    const famByEmoji = {};
    Object.keys(M.BEAST_KINDS).forEach((k) => { famByEmoji[M.BEAST_KINDS[k].emoji] = M.beastFam(M.BEAST_KINDS[k]); });
    const want = new Set();
    Object.keys(M.BEAST_GAMBLE).forEach((k) => want.add(M.beastFam(M.BEAST_KINDS[k])));
    Object.keys(M.BEAST_GAMBLE_BY_FAM).forEach((f) => want.add(f));
    const hits = [];
    for (let i = HELP.indexOf("界兽猜拳"); i > -1; i = HELP.indexOf("界兽猜拳", i + 1)) hits.push(i);
    assert.ok(hits.length >= 2, `帮助里只有 ${hits.length} 处提到界兽猜拳（碎片来源那两条至少都得写）：这条尺已量不到文案`);
    assert.ok(want.size >= 2, `名册上只剩 ${want.size} 族：这一条退化成自证`);
    hits.forEach((at) => {
        let j = at;
        while (j > 0 && HELP[j - 1] === " ") j--;          /* 脸与那件事之间本来就空一格，先把它跳过去 */
        const stop = j;
        while (j > 0 && !/[\s<>、，。（）]/.test(HELP[j - 1])) j--;
        const token = HELP.slice(j, stop);
        const got = new Set([...token.matchAll(/[\u{1F300}-\u{1FAFF}]/gu)].map((m) => famByEmoji[m[0]]).filter(Boolean));
        assert.ok(token.length, `「界兽猜拳」前面没点任何一张脸（${HELP.slice(Math.max(0, at - 20), at)}）：那处文案没说是谁`);
        assert.deepStrictEqual([...got].sort(), [...want].sort(),
            `那一点名的族是 ${[...got].sort().join("/")}，名册上能上桌的是 ${[...want].sort().join("/")}：`
            + "上桌条件与帮助文案各说各话——玩家照文案去寻，寻不到那一手");
    });
});

/* ---------- 2026-10-18 地图余烬层三道闸（作者三轮报障：彩点不散 / 黑暗里 boss 还在喷圈） ---------- */
test("🔥 地图余烬只挂「换算过的视口坐标 + 真亮着的脸」，且每帧扫残留、收起时全拆", () => {
    const atCall = MAP_SRC.indexOf("root.GameFx.auraEmbersAt(mkey,");
    assert.ok(atCall >= 0, "地图侧余烬调用整段不见了");
    const call = MAP_SRC.slice(atCall);
    assert.ok(/fxR\.left \+ G\.cx \+ \(sx - G\.cx\) \* z/.test(call),
        "余烬又拿画布本地坐标喂那块 position:fixed 的覆盖层——窗口态下整批火星会甩到左列 HUD（小地图/血蓝条/日志）上");
    assert.ok(/fxR\.top \+ G\.cy \+ \(sy \+ bob - G\.cy\) \* z/.test(call),
        "纵向漏了缩放与画布偏移：圈会飘在实体头顶，看着就像凭空冒出来的");

    const atGate = MAP_SRC.indexOf('if (mkey && fxOn && litNow(e) && (e.kind === "beast" || st.ring)) {');
    assert.ok(atGate >= 0, "余烬那道闸不再问 litNow：王座/妖洞/掉落的透雾豁免又被继承成粒子喷泉，黑暗里照样喷");
    const blk = MAP_SRC.slice(atGate);
    assert.ok(/fxKeep\.add\(mkey\)/.test(blk.slice(0, 400)), "挂上的锚没进 keep：下一帧的扫描会把它当场拆掉，辉光一闪就没");
    assert.ok(/function litNow\(e\)/.test(MAP_SRC), "litNow 这个读点没了——余烬会退回去读那份透雾名单");
    assert.ok(/auraSweepMap\(fxKeep\)/.test(MAP_SRC),
        "每帧的残留扫描被摘掉：被视口裁掉、被打死、被拾走的实体各留一串永远不散的火星（发射器不会自己过期）");
    const HIDE = MAP_SRC.slice(MAP_SRC.indexOf("function hide()"), MAP_SRC.indexOf("function startLoop()"));
    assert.ok(/auraStopMap\(\)/.test(HIDE), "地图收起时没人拆锚：切回纯战斗后那一串火星还在原地喷");

    /* ---------- 2026-10-19 作者第四报「颜色球像烟花一样不断向上发射」补的两道 ---------- */
    /* ① 被剧情卡或弹窗盖住时不喷。这块画布是 position:fixed、z-index:1048 的全屏层，
       而剧情层只有 z 10/12：地图没收起、玩家看的却是剧情，火星就落在章节标题上。 */
    const atCover = MAP_SRC.indexOf("function uiOverMap()");
    assert.ok(atCover >= 0,
        "uiOverMap 这个读点没了：剧情卡／弹窗压住地图（地图仍在 running）时，全屏余烬层照旧把火星喷在它们脸上");
    const coverBlk = MAP_SRC.slice(atCover, atCover + 700);
    assert.ok(/typeof document === "undefined"/.test(coverBlk),
        "uiOverMap 不带 typeof document 守卫：在没有 document 的宿主里读地图会当场炸穿（同族事故在存档那条踩过）");
    assert.ok(/narrative-view/.test(coverBlk) && /d-none/.test(coverBlk),
        "uiOverMap 不再问剧情层那一层：d-none 是 #narrative-view 唯一的隐藏开关，漏了它等于这道闸永远不关");
    assert.ok(/game-pop-panel/.test(coverBlk),
        "uiOverMap 不再问那三块 .game-pop-panel：⚙️ 设置／跳章／伤害预估只挂 d-none、不带 .modal.show，漏了它们火星就喷在面板脸上（2026-10-19 面板实测 223 个不透明像素落在设置面板上）");
    assert.ok(/skillFx !== false\) && !uiOverMap\(\)/.test(MAP_SRC),
        "fxOn 不再问 uiOverMap：进剧情或开弹窗时余烬照挂照喷");
    /* 最该拆的那一帧就是 fxOn 翻 false 的那一帧：清扫绝不能挂回 fxOn 前置条件上 */
    const atSweep = MAP_SRC.indexOf("root.GameFx.auraSweepMap(fxKeep)");
    assert.ok(atSweep >= 0, "每帧的残留清扫整段不见了");
    const sweepLine = MAP_SRC.slice(MAP_SRC.lastIndexOf("\n", atSweep) + 1, atSweep);
    assert.ok(!/fxOn/.test(sweepLine),
        "残留清扫又挂回了 fxOn 前置：进剧情那一帧 fxKeep 是空集却不扫，整批 map: 锚留在原地继续喷（fxOn 已翻 false，主循环里再没人拆）");

    /* ② 只给有阶位环的那几位喷：normal 档 ring 是 null，几十只普通杂兵各挂一根灰柱子＝烟花 */
    assert.ok(/st\.ring \|\| "#94a3b8"/.test(blk.slice(0, 400)) === false,
        "灰蓝兜底又回来了：没有阶位环的实体也会挂上余烬，第一章满地的普通老鼠各喷一串");
    assert.ok(/e\.kind === "beast" \|\| st\.ring/.test(blk.slice(0, 300)),
        "阶位那道前置没了（或界兽那半被一起收掉了）：界兽没有阶位环，余烬是它唯一的存在感");
});

/* ---------- 2026-10-19 地图余烬飘多远：由 life 与上升初速成对决定（同文件 tick 里那式是每帧积分） ----------
   旧档 life:1000 + vy:-rnd(22,46) 按该式积分出一生 428~982px，而地图上一张脸只有 22~56px（TIER_STYLE），
   于是"阶位存在感辉光"读起来是脱离实体飞出屏幕的烟花。这一条钉的是那一对数字不许再长回去。 */
test("🧯 地图余烬一生只飘一张脸那么高：life 与上升初速成对钉住", () => {
    const AURA = fs.readFileSync(path.join(__dirname, "../js/aura-canvas.js"), "utf8");
    const atRow = AURA.indexOf("ember:      {");
    assert.ok(atRow >= 0, "ember 那一行配方不见了：地图辉光没了 kind，余烬整族失效");
    const row = AURA.slice(atRow, atRow + 220);
    const life = Number((row.match(/life:\s*(\d+)/) || [])[1]);
    assert.ok(life > 0 && life <= 320,
        `地图余烬的 life 是 ${life}：这一族的上升冲程按每帧 0.96 衰减、重力只把它压到约 -2px/帧匀速上飘，` +
        `life 一长就又是飞出屏幕的烟花（要改距离请连 rnd 那一对一起量）`);
    const vy = AURA.match(/kind === "ember" \? rnd\((\d+),\s*(\d+)\) : rnd\((\d+),\s*(\d+)\)/);
    assert.ok(vy,
        "地图 ember 与战斗 burn 的上升初速不再成对写出：要么地图那份偷偷回到 22~46，要么这条钉法该随实现一起更新");
    assert.ok(Number(vy[2]) <= 10, `地图余烬的上升初速上限是 ${vy[2]}px/帧：配 life ${life} 就是一串脱离那张脸的火星`);
    assert.ok(Number(vy[4]) >= 20,
        `战斗里 burn 的冲程被顺手削到 ${vy[4]}px/帧：那是挂在角色卡上的另一张画面，要改得先在战斗里看过`);
});

/* ---------- 2026-10-18 透雾只留方向锚，不留一张脸（作者第三次报「黑暗状态下那两个还是显示」） ----------
   上一刀只把粒子通道摘了出去，王座的脸／名牌／阶位牌／锁和妖洞那圈大椭圆照样隔着整片黑画出来。
   这一条钉的是整张真身：透雾名单只许买到一圈小淡环，其余一律走近点亮才画。 */
test("🌫 黑暗里的透雾豁免只画一圈淡环：脸、名牌、阶位牌、锁一概不画", () => {
    const atGate = MAP_SRC.indexOf("if (!litNow(e)) {");
    assert.ok(atGate >= 0,
        "整张真身那道闸不在了：王座/妖洞/掉落又靠透雾名单把脸和名字画进黑暗里");
    const blk = MAP_SRC.slice(atGate, atGate + 700);
    assert.ok(/return;/.test(blk), "那道闸只画了环却没 return：后面的立绘、名牌、徽章照旧会画出来");

    /* 必须排在所有「画真身」的语句之前——排在后面等于没闸 */
    const atPortrait = MAP_SRC.indexOf("BossArt.drawEntity(ctx, e, sx");
    const atFace = MAP_SRC.indexOf("ctx.fillText(e.emoji, sx, sy + bob)");
    const atLabel = MAP_SRC.indexOf("ctx.fillText(e.label, sx, ly)");
    const atBadge = MAP_SRC.indexOf('if (st.badge) {');
    const atLock = MAP_SRC.indexOf('ctx.fillText("🔒"');
    const atEmber = MAP_SRC.indexOf('if (mkey && fxOn && litNow(e) && (e.kind === "beast" || st.ring)) {');
    [["立绘", atPortrait], ["emoji 脸", atFace], ["名牌", atLabel],
     ["阶位徽章", atBadge], ["锁", atLock], ["余烬", atEmber]].forEach(([what, at]) => {
        assert.ok(at > atGate, `${what}画在了那道透雾闸之前，等于绕开了它`);
    });

    /* 锚本身要「小且淡」：半径不许再吃实体尺寸（王座的脚环有 20+ 像素，那读起来就是 boss 而不是方位） */
    assert.ok(!/const gr = foot/.test(blk), "黑暗里那圈锚又按实体尺寸放大：王座会画出一圈大椭圆，看着仍是「boss 在黑暗里」");
    assert.ok(/ctx\.globalAlpha = 0\.2/.test(blk), "锚的透明度离开了 0.2 这一档：太亮就等于把迷雾层又点亮了一块");

    /* 文案与实现对撞：帮助里那句话不许再承诺「光总能透过迷雾看见」 */
    assert.ok(!/光总能透过迷雾看见/.test(HTML),
        "帮助又写回「光总能透过迷雾看见」：黑暗里现在只剩一圈淡环，这句是给玩家开空头支票");
    assert.ok(/脸、名字、阶位牌都要走近点亮了才现/.test(HTML),
        "帮助没写清新口径（黑暗里只留方向锚）：玩家会以为雾坏了");
    assert.ok(/function hiddenByFog\(e\)[\s\S]{0,400}只买到一圈淡光/.test(MAP_SRC),
        "hiddenByFog 的注释又把自己说成「常显」：下一个改这里的人会照那份口径把脸画回去");
});

test("💾 存档浮层不许「点一下就关」——改名与清空都靠层内多点", () => {
    const at = HTML.indexOf('id="btn-slots"');
    assert.ok(at > 0, "存档那颗按钮找不到了");
    const btn = HTML.slice(at - 260, at + 140);
    assert.ok(/data-bs-auto-close="outside"/.test(btn),
        "存档按钮没带 auto-close=outside：Bootstrap 会在点「清空」第一次（那一下只负责武装）之后把整层收起，" +
        "mouseleave 随即解除武装，5 秒内连点两次永远凑不齐；「改名」就地长出来的输入框也会当场 blur 掉");
});

test("⚡ 打断：门槛只在引擎一处，帮助与游戏说明照同一组数说话", () => {
    const at = BATTLE_SRC.indexOf("const INTERRUPT_THRESHOLD_PERCENT");
    assert.ok(at > 0, "battle.js 里找不到打断门槛表");
    const line = BATTLE_SRC.slice(at, BATTLE_SRC.indexOf("\n", at));
    const ladder = {};
    for (const m of line.matchAll(/"([^"]+)":\s*(\d+)/g)) ladder[m[1]] = Number(m[2]);
    assert.deepStrictEqual(ladder, { "普通": 8, "妖": 9, "队长": 10, "领袖": 12, "王": 14 },
        "阶位门槛改了：文档、帮助与 core 的三处口径要一起重写");

    const phrase = "8% / 9% / 10% / 12% / 14%";
    [["index.html", HELP], ["游戏说明.md", BATTLE_GUIDE]].forEach(([name, text]) => {
        assert.ok(text.includes(phrase), `${name} 没报出与引擎一致的五个门槛`);
        assert.ok(/单段/.test(text), `${name} 没写清「只认单段」：玩家会以为多段合计也能打断`);
        assert.ok(/护盾吃掉的那一截也不算/.test(text), `${name} 漏了护盾口径`);
        assert.ok(/王与领袖[^。]*一场只吃一次/.test(text), `${name} 漏了王/领袖一次额度`);
        assert.ok(/普通攻击[^。]*打不断/.test(text), `${name} 没交代普攻打不断`);
    });
    /* UI 只读 peek 带出来的门槛：在 ui.js 再抄一张表，改档那天两处就会各说各话 */
    assert.ok(/peek\.interruptThreshold/.test(UI_SRC), "UI 没读 peek 给的门槛");
    assert.ok(!/INTERRUPT_THRESHOLD_PERCENT/.test(UI_SRC), "ui.js 里出现了第二份门槛表");
});

/* ---------- G：卡池预算与帮助计数（2026-10-25 流派审计收尾，作者批「F1+G」） ----------
   起因是两笔账：①purple21 一度被抬到 150%×8＝1200% 总倍率，越过契约层
   「percent × hits 共用一份稀有度预算」那条线而**没有一条测试拦得住**（预算只在
   自定义卡导入时校验，原生卡不跑那道门）——这次是人眼挡下的，下次未必；
   ②帮助十一派括号里的卡池计数是手写字面，改一张卡、换一次流派籍都会静默烂一行。 */
test("🧮 原生多段卡也走 percent×hits 共用预算：越稀有度档立即拒", () => {
    require(path.join(__dirname, "../js/core/cardimport.js"));
    const PB = globalThis.CardImport && globalThis.CardImport.PERCENT_BANDS;
    assert.ok(PB && PB.purple, "契约层的 PERCENT_BANDS 读不到，护栏失去尺子");
    const CARDSg = globalThis.GameData.normalizeData(
        JSON.parse(fs.readFileSync(path.join(__dirname, "../data.json"), "utf8"))).cards;
    const combo = CARDSg.filter((c) => Number(c.percent) > 0 && (Number(c.hits) > 1 || Array.isArray(c.hitsRandom)));
    assert.ok(combo.length >= 6, `池子里只量到 ${combo.length} 张多段卡：尺子丢了靶子（hits/hitsRandom 口径变了？）`);
    combo.forEach((c) => {
        const maxHits = Array.isArray(c.hitsRandom) ? Number(c.hitsRandom[1]) : Number(c.hits);
        const total = Number(c.percent) * maxHits;
        const cap = PB[c.rarity] && PB[c.rarity][1];
        assert.ok(cap, `${c.id} 的稀有度 ${c.rarity} 没有 percent 档可挂`);
        assert.ok(total <= cap, `${c.id} 总倍率 ${total}% 越过 ${c.rarity} 档的 ${cap}%：「段数是倍率的代价」这条契约线不许对原生卡空转`);
    });
});

test("🎭 帮助里十一派的括号计数与卡池现算一致", () => {
    const CARDSg = globalThis.GameData.normalizeData(
        JSON.parse(fs.readFileSync(path.join(__dirname, "../data.json"), "utf8"))).cards;
    assert.ok(Array.isArray(CARDSg) && CARDSg.length >= 140, "data.json 卡池读不到，护栏失去尺子");
    const live = {};
    CARDSg.forEach((c) => { const s = globalThis.GameData.cardSchool(c); live[s] = (live[s] || 0) + 1; });
    const claims = [];
    /* 破防那一行是「破防与真伤（6 + 6）」两个数——pierce 落 m[2]、truex 落 m[3]，其余行只有一个数 */
    const re = /school-chip school-(\w+)[^>]*>[^<]*<\/span><strong>[^<（]*（(\d+)(?: \+ (\d+))?）<\/strong>/g;
    let m;
    while ((m = re.exec(HELP)) !== null) {
        claims.push({ school: m[1], n: Number(m[2]) });
        if (m[3]) claims.push({ school: "truex", n: Number(m[3]) });
    }
    assert.strictEqual(claims.length, 11, `帮助段量到 ${claims.length} 个流派计数、不是 11——chip 结构变了还是漏了一派？`);
    const seenKeys = new Set(claims.map((cl) => cl.school));
    Object.keys(live).forEach((s) => assert.ok(seenKeys.has(s), `卡池现算有流派「${s}」，帮助里却没有它的计数行`));
    claims.forEach((cl) => {
        assert.ok(live[cl.school] !== undefined, `帮助里的流派「${cl.school}」在 cardSchool 现算里不存在`);
        assert.strictEqual(cl.n, live[cl.school], `帮助里流派「${cl.school}」计数 ${cl.n}，卡池现算 ${live[cl.school]}——加减卡/改籍那天帮助括号要跟着改`);
    });
});

/* ---------- 🔥🌫🐾📖💢🧾 三处文档同调（2026-10-25）----------
   这六个动作各自只有一处真源，玩家却要在三个地方都读得到：帮助（点开才看）、《游戏说明》（玩法层）、
   架构.md（改代码前的必读口径，认的是符号名不是标题）。前四个还各带一个写死的**数**——
   帮助里写死的秒数与柱数一旦与常数分家，玩家照着一张过期的账行动。文案与代码互量：
   变异刀 K20（`SMOKE_MS` 15000→14000）、K21（`LAMP_IDLE_MS` 8000→7000）各把帮助那一处读数当场问红。
   💢 与 🧾 没有写死的数：灰格数与欠账全由引擎现读（burned／laidBeasts−metBeasts／配额），
   所以这里只查三处落字，数字那半边交给 8 号地图引擎的现读用例。 */
test("🔥🌫🐾📖💢🧾✊ 七件新动作在三处文档都落了字，且帮助里那几个数与常数同源", () => {
    const ARCH = fs.readFileSync(path.join(__dirname, "../docs/架构.md"), "utf8");
    const TRS = fs.readFileSync(path.join(__dirname, "../js/core/terrain.js"), "utf8");
    const ITEMS = [
        ["🔥 烟是第二张地图", "SMOKE_MS", MAP_GUIDE],
        ["🌫 雾里替你点灯", "LAMP_IDLE_MS", MAP_GUIDE],
        ["🐾 它说过的话", "BEAST_HEARD_SLOTS", BEAST_GUIDE],
        ["📖 章末查看遗漏", "chapterMissedLine", GUIDE],
        ["💢 烧过的地它记着", "BEAST_ASH_PROSE", MAP_GUIDE],
        ["🧾 一路收集", "roadLedgerLine", GUIDE]
    ];
    ITEMS.forEach(([title, sym, manual]) => {
        assert.ok(HELP.indexOf(title) > -1, `帮助里没有「${title}」那一条：玩家只在设置里翻得到这手，等于没做`);
        assert.ok(manual.indexOf(title) > -1, `《游戏说明》里没有「${title}」那一条：玩法层缺账`);
        assert.ok(ARCH.indexOf(sym) > -1, `架构.md 没记 ${sym} 的真源位置：下个会话会重新发明一遍`);
    });
    const NUMS = [
        ["<strong>站满 8 秒</strong>", /const LAMP_IDLE_MS = 8000;/, "黑着站几秒才请得动兽"],
        ["<strong>冷却 30 秒</strong>", /const LAMP_COOL_MS = 30000;/, "报完之后冷却多久"],
        ["最多同时留 4 柱", /if \(S\.smokes\.length > 4\) S\.smokes\.shift\(\);/, "同一刻留几柱烟"]
    ];
    NUMS.forEach(([phrase, re, what]) => {
        assert.ok(HELP.indexOf(phrase) > -1, `帮助里那句「${phrase}」不在了：${what}这条读数没人对账`);
        assert.ok(re.test(MAP_SRC), `帮助还说「${phrase}」，代码里 ${what} 的常数已经不是那个数了`);
    });
    assert.ok(HELP.indexOf("掀开 <strong>15 秒</strong>") > -1, "帮助里普通烟那 15 秒不在了");
    assert.match(TRS, /const SMOKE_MS = 15000;/, "帮助还说普通烟 15 秒，terrain.js 的常数已经不是那个数了");

    /* 2026-10-25 后加的四手：🌫→📦 · 🧾/📖 泉眼 · 🐾 第一声 · 🔥 灰不绊脚。
       玩家读得懂的那半边在帮助与说明书，改代码那半边在架构里认符号名 */
    assert.ok(HELP.indexOf("📦 指箱") > -1 && BEAST_GUIDE.indexOf("📦 指箱") > -1 && ARCH.indexOf("nearestChest") > -1,
        "灯捡完了改指箱子那一手没在三处落字：人话版与改代码前的必读各缺一半");
    assert.ok(HELP.indexOf("眼泉") > -1 && GUIDE.indexOf("眼泉") > -1 && ARCH.indexOf("springTotal") > -1,
        "泉眼两头入账没在三处落字（或架构里没记 springTotal 这个唯一的新整数）");
    assert.ok(HELP.indexOf("第一声在第几界") > -1 && BEAST_GUIDE.indexOf("第一声在第几界") > -1 && ARCH.indexOf("beastFirstHeard") > -1,
        "「第一声在第几界」没在三处落字：图鉴多了一行，说明书里一个字都没有");
    [["帮助", HELP], ["《游戏说明》", MAP_GUIDE], ["架构.md", ARCH]].forEach(([where, src]) => {
        assert.ok(/灰[\s\S]{0,40}零头/.test(src),
            `${where} 里没写「🔥 灰不绊脚」：烧过的那片地还记不记步行零头，玩家只能自己猜`);
    });
    /* 2026-10-25 后加的第五手：✊ 赢下整场顺口报一件真东西的方位 */
    assert.ok(HELP.indexOf("顺口报一件") > -1 && BATTLE_GUIDE.indexOf("顺口报一件") > -1 && ARCH.indexOf("gambleIntel") > -1,
        "赌一句情报没在三处落字：赢下整场报的那一句，玩家与改代码的人都无处可读");
});

/* 🌾 灰肥（2026-10-26）：三处落字 + 帮助里那两个百分比与常数同源。
   这一手是从「火烧药草」翻过来的——烧掉的是地段、养肥的是药草，所以数字一旦与常数分家，
   玩家会照着一张对不上的账去规划「先烧哪、后采哪」。两个数各钉一处，改常数不改帮助就红。 */
test("🌾 灰肥：帮助 / 《游戏说明》 / 架构三处落字，且帮助里的百分比与常数同源", () => {
    const ARCH = fs.readFileSync(path.join(__dirname, "../docs/架构.md"), "utf8");
    const TRS = fs.readFileSync(path.join(__dirname, "../js/core/terrain.js"), "utf8");
    assert.ok(HELP.indexOf("<strong>🌾 灰肥</strong>") > -1, "帮助里没有「🌾 灰肥」：这条规则只在存档里，玩家看不见");
    assert.ok(MAP_GUIDE.indexOf("灰肥") > -1, "《游戏说明》没写灰肥：玩法层缺一条");
    assert.ok(ARCH.indexOf("ashHealBonus") > -1 && ARCH.indexOf("ASH_HEAL_PER_CELL") > -1,
        "架构.md 没记 ashHealBonus 的真源：下个会话会把「火烧药草」重新发明一遍");
    [["<strong>0.5%</strong>", /const ASH_HEAL_PER_CELL = 0\.005;/, "每格加多少"],
        ["+<strong>5%</strong>", /const ASH_HEAL_CAP = 0\.05;/, "封顶多少"]
    ].forEach(([phrase, re, what]) => {
        assert.ok(HELP.indexOf(phrase) > -1, `帮助里那句「${phrase}」不在了：${what}没人对账`);
        assert.ok(re.test(TRS), `帮助还说「${phrase}」，terrain.js 里${what}的常数已经不是那个数了`);
    });
});

test("🐾 借一步：帮助 / 《游戏说明》 / 架构三处落字，驱瘴秒数与 WARD_MS 同源", () => {
    const ARCH = fs.readFileSync(path.join(__dirname, "../docs/架构.md"), "utf8");
    const TRS = fs.readFileSync(path.join(__dirname, "../js/core/terrain.js"), "utf8");
    assert.ok(HELP.indexOf("借一步") > -1, "帮助里没有「借一步」：这一口只活在地图代码里，玩家不知道它存在");
    assert.ok(BEAST_GUIDE.indexOf("借一步") > -1, "《游戏说明》没写借一步：玩法层缺一条");
    assert.ok(ARCH.indexOf("beastRest") > -1 && ARCH.indexOf("grantWard") > -1,
        "架构.md 没记它接的是篝火那一层：下个会话会为界兽另开一条补贴通道");
    assert.ok(HELP.indexOf("驱瘴 15 秒") > -1 && BEAST_GUIDE.indexOf("驱瘴 15 秒") > -1,
        "两处文案没报驱瘴秒数：歇一脚只兑现了一半");
    assert.ok(/const WARD_MS = 15000;/.test(TRS),
        "文案说「驱瘴 15 秒」，terrain.js 的 WARD_MS 已经不是那个数了");
    assert.ok(/function beastRest\(e, ts\)/.test(MAP_SRC), "gamemap.js 里找不到 beastRest：文案说的那一手没有实现");
});

test("🌿🏮 火种×枯枝与烟雾×照妖灯：帮助写明真实半径、时效、消耗和洞内边界", () => {
    const TRS = fs.readFileSync(path.join(__dirname, "../js/core/terrain.js"), "utf8");
    [["帮助", HELP], ["《地图与探索》", MAP_GUIDE]].forEach(([where, src]) => {
        assert.ok(src.indexOf("🌿 火种×枯枝") > -1, `${where}没有枯枝组合`);
        assert.ok(src.indexOf("2 格") > -1 && src.indexOf("3 格") > -1, `${where}没写普通火与助燃的真实半径`);
        assert.ok(src.indexOf("免费天火") > -1, `${where}没说免费天火也会接枯枝`);
        assert.ok(src.indexOf("C1") > -1, `${where}漏了洞内不生效的边界`);
        assert.ok(/灯(?:本身)?不消耗/.test(src), `${where}没说灯不会被火用掉`);
        assert.ok(src.indexOf("20 秒") > -1, `${where}没有持灯烟的真实时效`);
    });
    assert.match(TRS, /const DRYWOOD_RADIUS = 3;/, "帮助写助燃 3 格，真源已变");
    assert.match(TRS, /const SMOKE_LAMP_RADIUS = 1;/, "帮助写灯烟 +1 格，真源已变");
    assert.match(TRS, /const SMOKE_LAMP_BONUS_MS = 5000;/, "帮助写灯烟 +5 秒，真源已变");
    assert.match(MAP_SRC, /const radius = useDrywood \? TR\.DRYWOOD_RADIUS : TR\.BURN_RADIUS;/, "助燃半径没接到 terrain 真源");
    assert.match(MAP_SRC, /const smokeMs = TR\.SMOKE_MS \+ \(lit \? TR\.SMOKE_LAMP_BONUS_MS : 0\);/, "灯的加时没接到 terrain 真源");
});

test("📜 连读成令：目录那枚手风琴只读 edictLitany，未读的卷一个令字都不进 DOM", () => {
    const ARCH = fs.readFileSync(path.join(__dirname, "../docs/架构.md"), "utf8");
    const dir = UI_SRC.slice(UI_SRC.indexOf("function renderChapters("), UI_SRC.indexOf("/* ---------- 小说模式：剧情回放"));
    /* ① 内容只能来自引擎那一个读点：UI 里再抄一份十二卷，就成了第二套拼法 */
    assert.ok(/StoryEngine\.edictLitany\(lootSeen\)/.test(dir),
        "目录没走 StoryEngine.edictLitany：连读面板会有第二份拼法");
    assert.ok(!/EDICT_SCROLLS/.test(dir) && !/edictScrolls\[/.test(dir) && !/edictByChapter\[/.test(dir),
        "目录自己按下标翻原始卷表拼字：未读的卷迟早被拼出来（表头那个计数仍可读 edictScrolls）");
    /* ② 未读那一支只准印断口：令文与小字一个字都不许进 DOM */
    const from = dir.indexOf("return r.read");
    assert.ok(from > -1, "连读那一段不再按 read 分两支：断口与正文混成一条路");
    const branches = dir.slice(from, dir.indexOf("}).join(", from));
    const readSide = branches.slice(0, branches.indexOf(":"));
    const gapSide = branches.slice(branches.indexOf(":"));
    assert.ok(/edict-clause/.test(readSide) && /r\.clause/.test(readSide), "读过的卷没印令文");
    assert.ok(/edict-defied/.test(readSide) && /r\.defied/.test(readSide), "读过的卷没印纸尾小字");
    assert.ok(!/clause|defied/.test(gapSide), "断口那一支把令文带进了 DOM：没翻到的令提前泄了");
    assert.ok(/该在\$\{nm\}那一界/.test(gapSide), "断口没说该去哪一界拿：玩家只知道自己缺一卷，不知道去哪找");
    assert.ok(/第\$\{r\.part\}卷/.test(gapSide), "断口没报卷号：缺的是第几卷看不出来");
    /* ③ 两段文字都过转义：令文里带引号与书名号，裸插会把标签拆了 */
    assert.ok(/U\.escapeHtml\(r\.clause\)/.test(dir) && /U\.escapeHtml\(r\.defied\)/.test(dir),
        "令文或纸尾小字没走 escapeHtml");
    /* ④ 展开收回是同一套手风琴：按钮文案必须跟着回来，否则第二次点就没有入口了 */
    const click = UI_SRC.slice(UI_SRC.indexOf('$("#chapters-list").on("click", ".ch-edict-toggle"'), UI_SRC.indexOf("/* 🧭 目录里那一枚跳界"));
    assert.ok(/slideDown/.test(click) && /slideUp/.test(click), "连读面板没有展开/收回");
    assert.ok(/📜 连读成令/.test(click), "收回之后按钮没换回原文案");
    assert.ok(!/renderChapters\(/.test(click), "点一下就把整个目录重画一遍：展开状态会被自己抹掉");
    /* ⑤ 样式真在：没有 .edict-vol 时十二卷会挤成一坨，断口与正文也分不出来 */
    [".ch-edict-toggle", ".edict-litany", ".edict-vol", ".edict-clause", ".edict-gap-line"].forEach((sel) => {
        assert.ok(CSS.indexOf(sel) > -1, `连读面板少了 ${sel} 的样式`);
    });
    /* ⑥ 三处文档：玩家读人话、改代码的人认符号 */
    assert.ok(HELP.indexOf("连读成令") > -1 && GUIDE.indexOf("连读成令") > -1 && ARCH.indexOf("edictLitany") > -1,
        "连读成令没在三处落字：目录多了一枚按钮，说明书里一个字都没有");
});

test("📊 走亮 N%：只读记忆层、分母只数可走格，雾关着闭嘴——三处文档同调", () => {
    const ARCH = fs.readFileSync(path.join(__dirname, "../docs/架构.md"), "utf8");
    const from = MAP_SRC.indexOf("function litPercent()");
    assert.ok(from > -1, "找不到 litPercent：这一笔比例没有唯一读点");
    const body = MAP_SRC.slice(from, MAP_SRC.indexOf("function chapterMissedLine(", from));
    /* ① 只认永久记忆层：当前视野挪开就散，混进来就成了"这一刻看得见多少" */
    assert.ok(/S\.fog\[/.test(body), "比例没读永久记忆层 S.fog");
    assert.ok(body.indexOf("fov") === -1, "比例读了当前视野 S.fov：那一层当不了走过的证明");
    /* ② 分母只数能走的格：墙与界外永远不亮，算进分母就是"走了一半"的假读数 */
    assert.ok(/walkable\(S\.map\.grid/.test(body), "分母没走 walkable：墙被算进了可走格");
    assert.ok(/continue/.test(body), "不可走的格没被跳过：分母里含墙");
    /* ③ 雾关着与没图时返回 null，调用处据 null 闭嘴；100% 只在全亮时才说 */
    assert.ok(/if \(!fogOn[\s\S]{0,60}return null;/.test(body), "雾关着时没返回 null：没有记忆层却要报比例");
    assert.ok(/Math\.min\(99,/.test(body), "没有 99 封顶：四舍五入能凑出一个假的 100%");
    const call = MAP_SRC.slice(MAP_SRC.indexOf("function chapterMissedLine("), MAP_SRC.indexOf("const GameMap = {"));
    assert.ok(/const lit = litPercent\(\);/.test(call), "chapterMissedLine 没走 litPercent 那个读点");
    assert.ok(/lit === null \? ""/.test(call), "litPercent 的 null 在调用处没被当成闭嘴");
    assert.ok(/走亮了 100%/.test(call) && /走亮了 \$\{lit\}%/.test(call), "100% 与普通百分比没分成两句说");
    /* ④ 三处文档：玩家读人话、改代码的人认符号 */
    assert.ok(HELP.indexOf("走亮了") > -1 && GUIDE.indexOf("走亮了") > -1 && ARCH.indexOf("litPercent") > -1,
        "走亮 N% 没在三处落字：章末多了一句读数，说明书里一个字都没有");
});

/* =========================================================
 * 🧩 刻痕认得兽话（todo #99）与 🎴 观战的它（todo #100）——静态护栏
 *   两件都是"显示层多一笔"：多出来的那一行不许变成第二道闸、不许碰账、不许进存档。
 *   行为那半边在 map-engine（🧩）与 boss-quip（🎴）的现读用例里；这里量的是接线与表的形状，
 *   以及"文案与代码互量"——帮助那句话里的每个限定词都得在代码里落成一件真事。
 * ========================================================= */
test("🧩 刻痕认得兽话：表只有树石两行、四道早退一道不缺，多出来的那一行不是闸", () => {
    const MD = globalThis.GameMapData;
    const MDS = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const SAVE = fs.readFileSync(path.join(__dirname, "../js/save.js"), "utf8");
    /* ① 表：只许有 tree／rock 两行——raftwood 一行都不许多（亥猪名册里没有认树的引路脸，对不上就不说） */
    assert.deepStrictEqual(Object.keys(MD.CARVE_ECHO).sort(), ["rock", "tree"],
        "CARVE_ECHO 的行目变了：多一行等于给某一界硬挂一句它名册里根本没有的脸，少一行则帮助那句话成了假话");
    assert.ok(!("raftwood" in MD.CARVE_ECHO), "亥猪也领了一行刻文：它那一界没有树带那张脸，这一句只能是无中生有");
    Object.keys(MD.CARVE_ECHO).forEach((k) => {
        const row = MD.CARVE_ECHO[k];
        assert.deepStrictEqual(Object.keys(row).sort(), ["band", "line"],
          `「${k}」这行带上了别的键：刻文只许多一句话，多一个键就有人拿它当第二道闸或第二本账`);
        const b = MD.beastOfBand(row.band);
        assert.ok(b, `「${k}」领的带「${row.band}」在名册里寻不到那张引路的脸：这一行永远填不满`);
        assert.strictEqual(b.guide, true, `「${k}」领到的 ${b.key} 不引路：帮助说的「听过带路的那一只」成了假话`);
        ["{quote}", "{detour}"].forEach((ph) => {
            assert.ok(row.line.indexOf(ph) > -1, `「${k}」的话皮少了 ${ph}：那一行要么印不出原话、要么不报实量步数`);
        });
        assert.ok(!/\d/.test(row.line), `「${k}」的话皮里写死了数：绕过去几步由生成器现量，写死就成了假账`);
        assert.ok(!/必须|才能|才开|挡住|拦住|不给过|解锁/.test(row.line),
          `「${k}」的话皮里冒出了闸口词：这一族的家规是多一行译文、不多一道闸`);
    });
    /* ② 带→脸只从名册现读：抄一份名册就是第二把尺 */
    assert.strictEqual((MDS.match(/function beastOfBand/g) || []).length, 1, "beastOfBand 该只有一处定义");
    assert.ok(/BEAST_KINDS\[k\]\.guide && BEAST_KINDS\[k\]\.band === band/.test(MDS),
        "beastOfBand 不再只认引路那几只：水带的 🦆 会来领树与石的刻文，一句对不上号的话就这么印了出去");
    assert.strictEqual(MD.beastOfBand("water").key, "duck", "水带那张脸读错了：三只引路的脸是这张尺的户口");
    assert.strictEqual(MD.beastOfBand("nonsense"), null, "编出来的带也返了一张脸：名册现读这道护栏没落地");
    /* ③ gamemap：carveEcho 四道早退一道不能少，且只在弹窗正文尾巴上加话 */
    const at = MAP_SRC.indexOf("function carveEcho(e)");
    assert.ok(at > -1, "carveEcho 不见了：刻文那一行没人填");
    const body = MAP_SRC.slice(at, MAP_SRC.indexOf("\n    }", at));
    assert.strictEqual((body.match(/return "";/g) || []).length, 4,
        "四道早退变成了别的数目：少一道就是没听过也硬印一行，多一道则是有界永远读不到这句话");
    assert.ok(/chapterState\(S\.zid\)\.heardBeasts\[b\.key\]/.test(body),
        "刻文不读本章那本听过的话了：改读全局账就等于跨界串词");
    assert.ok(/M\.BEAST_HEARD_SLOTS\.map/.test(body), "取句不再走槽序真源：图鉴与刻文迟早印出两句不一样的话");
    assert.ok(!/applyItemReward|st\.inv|boatQuest|S\.map\.grid|burned/.test(body),
        "carveEcho 伸手碰了账：那一行只许是话，一碰账「多一行译文不多一道闸」这条就塌了");
    assert.strictEqual((MAP_SRC.match(/echo: carveEcho\(e\)/g) || []).length, 1,
        "刻文那句话出现了第二个写点：一处填表一处填空，弹窗迟早自相矛盾");
    /* ④ ui：两头都得落——有 echo 才摘 d-none，没了要重新挂上（连锯两棵、中间那只换了界） */
    assert.ok(/const echo = \$\("#carve-echo"\);/.test(UI_SRC), "#carve-echo 没被写：界面上多不出那一行");
    assert.strictEqual((UI_SRC.match(/echo\.removeClass\("d-none"\)/g) || []).length, 1, "亮起来那一半没了：填了话玩家也看不见");
    assert.strictEqual((UI_SRC.match(/echo\.addClass\("d-none"\)/g) || []).length, 1, "藏回去那一半没了：上一界的刻文会赖在这一界的弹窗里");
    const modalAt = HTML.indexOf('id="modal-carve"');
    const box = HTML.slice(modalAt - 160, modalAt + 1400);
    assert.ok(/id="carve-echo"/.test(box), "弹窗里那一行不见了：carveEcho 填的东西没有落点");
    assert.ok(/class="[^"]*d-none"[^>]*id="carve-echo"/.test(box),
        "标记里那一行没先藏着：没听过兽话的默认档会凭空多出一段空白（家规：默认档＝现状不变）");
    const ord = ["carve-body", "carve-echo", "carve-cost"].map((id) => box.indexOf('id="' + id + '"'));
    assert.ok(ord[0] > -1 && ord[0] < ord[1] && ord[1] < ord[2],
        "那一行排到了账句下面：话皮尾巴上的译文该贴着正文，不该插在问与答之间");
    /* ⑤ 零新增存档字段：这一行是当场填的，不进盘 */
    assert.ok(!/carveEcho|CARVE_ECHO/.test(SAVE), "读档白名单里冒出了刻文那一行：它本来就不该存");
    /* ⑥ 三处文档同调：玩家读人话、改代码的人认符号 */
    const ARCH = fs.readFileSync(path.join(__dirname, "../docs/架构.md"), "utf8");
    assert.ok(HELP.indexOf("🧩 刻痕认得兽话") > -1, "帮助里没有「🧩 刻痕认得兽话」：这一手只有翻代码的人知道");
    assert.ok(MAP_GUIDE.indexOf("🧩 刻痕认得兽话") > -1, "《游戏说明》里没有「🧩 刻痕认得兽话」：玩法层缺账");
    assert.ok(ARCH.indexOf("CARVE_ECHO") > -1 && ARCH.indexOf("carveEcho") > -1 && ARCH.indexOf("beastOfBand") > -1,
        "架构.md 没记下 CARVE_ECHO／carveEcho／beastOfBand 的真源位置：下个会话会重新发明一遍");
    /* 帮助那句话里的限定词逐个与对码对撞：界、脸、不挡 */
    const liAt = HELP.indexOf("✂️ 砍树砸石（一次性道具开路）");
    const li = HELP.slice(liAt, HELP.indexOf("</li>", liAt));
    const echoLi = li.slice(li.indexOf("🧩 刻痕认得兽话"));
    assert.ok(/申猴那棵树、未羊那块石/.test(echoLi), "帮助没点名那一行只在猴羊两处出：亥猪照旧沉默这件事没人对玩家交代");
    assert.ok(/🦊 赤狐/.test(echoLi) && /🦡 岩獾/.test(echoLi), "帮助没说是哪两张脸的话：玩家不知道该去听谁的");
    assert.deepStrictEqual([MD.BEAST_KINDS.fox.band, MD.BEAST_KINDS.badger.band], ["tree", "rock"],
        "帮助点名的那两张脸与名册里的带对不上：这句话与表各说各话");
    assert.ok(!MD.CHAPTER_BEASTS.pig.map((k) => MD.BEAST_KINDS[k].band).includes("tree"),
        "亥猪名册里真有了树带那张脸：帮助那句「亥猪那把锯永远没这一行」成了假话");
    assert.ok(/不锁门、不挡路，也不改变工具消耗/.test(echoLi), "帮助没把「只多一句话」对玩家交代：这一行会被当成开门的暗语");
});

test("🎴 观战的它：只借首领那个台词口，运行时账不落盘、函数体一个数都不碰", () => {
    const BD = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const SAVE = fs.readFileSync(path.join(__dirname, "../js/save.js"), "utf8");
    const at = BD.indexOf("function beastBattleEcho()");
    assert.ok(at > -1, "beastBattleEcho 不见了：那一行原话没人填");
    const body = BD.slice(at, BD.indexOf("\n    }", at));
    assert.strictEqual((BD.match(/beastBattleEcho\(\)/g) || []).length, 2, "定义之外只许有一个开口处：两处都插话就成了刷屏");
    /* ① 只借既有那条单向读图口，不许另立第二本账 */
    assert.ok(/chapterMapState\(\)/.test(body), "不读那条唯一的单向读图口：本界的册子出现了第二个读点");
    assert.ok(/M\.sanitizeHeardBeasts\(ms\.heardBeasts\)/.test(body), "没走同一把清洗尺：册子里的歪值会被印进战斗日志");
    assert.ok(/M\.BEAST_HEARD_SLOTS/.test(body), "取句不再走槽序真源：图鉴、刻文、战斗日志三处各印一句");
    /* ② 纯台词：函数体里不许出现任何战斗数值与写点 */
    assert.ok(!/applyStatus|applyDamage|calcDamage|GAME\.enemies|GAME\.player|\bhp\b|\batk\b|\bdef\b|damage|drawN|hpMax|GAME\.hand/.test(body),
        "观战的那一句开始碰数值了：界兽是环境音，这条设定一旦破口，下一句就是让它上 buff");
    /* ③ 去重是运行时账（与 📜 那盏 _loreLampShown 同族）：一个存档字段都不许多 */
    assert.ok(/GAME\._beastEchoDone/.test(body), "没有那张「这一界这张脸已经说过」的运行时账：同一句话每场战斗都要说一遍");
    assert.ok(!/_beastEchoDone|beastEcho/.test(SAVE), "去重账漏进了读档白名单：新玩法不该带新存档字段");
    assert.strictEqual((BD.match(/heardBeasts\s*=/g) || []).length, 0, "battle.js 开始往那本册子里写字：读图口只许读");
    /* ④ 三条闭嘴的闸都得在：听他说完／没有本界／这张脸已经说过 */
    assert.ok(/if \(GAME\.hearRounds > 0\) return null;/.test(body), "「听他说完」那一场没被让开：肃杀段落里来了一句闲话");
    assert.ok(/if \(!M \|\| !ms \|\| !ms\.heardBeasts\) return null;/.test(body), "册子还不存在时没闭嘴：它会去读一个压根没走过的世界");
    assert.ok(/!done\[zid \+ ":" \+ k\]/.test(body), "去重判据没了：一张脸会在同一界反复说一句");
    /* ⑤ 接线：接在首领那句之后，同一个 info 口 */
    const call = BD.slice(BD.indexOf("const deckQuip = bossDeckQuip"), BD.indexOf("function triggerLiyueBlessing"));
    assert.ok(/const beastEcho = beastBattleEcho\(\);[\s\S]*GameLog\.push\(beastEcho, "info"\)/.test(call),
        "那一行没接在首领之后或换了别的日志口：台词家族裂成两处");
    assert.ok(call.indexOf("beastEcho") > call.indexOf("deckQuip"), "它抢在首领前面开口：这一界的话该先听守位的那位说");
    /* ⑥ 帮助里那句「不参战」与话皮同源：文案与代码互量 */
    assert.ok(/它不参战/.test(body), "话皮里没写「它不参战」：玩家会以为界兽能帮忙打");
    const ARCH = fs.readFileSync(path.join(__dirname, "../docs/架构.md"), "utf8");
    assert.ok(HELP.indexOf("🎴 观战的它") > -1 && BEAST_GUIDE.indexOf("🎴 观战的它") > -1 && ARCH.indexOf("beastBattleEcho") > -1,
        "观战的它没在三处落字：战斗日志多了一行，说明书与架构里都查不到");
    const bAt = HELP.indexOf("🎴 观战的它");
    const bl = HELP.slice(bAt, HELP.indexOf("</li>", bAt));
    assert.ok(/不参战、不加成、不改伤害、不进存档/.test(bl), "帮助没把「只多一句话」这四件事对玩家交代清楚");
    assert.ok(/一张脸在这一界只说一句/.test(bl), "帮助没承诺去重口径：玩家会以为多说几场能凑出一段话");
    assert.ok(/「听他说完」那一场不插话/.test(bl), "帮助没说那一段被让开：那一场是剧情，插一句闲话就毁了");
    /* ⑦ 措辞与代码互量（2026-10-26 页内实测纠正）：非地图那一仗照样认当前章那一界的册子，
       真正闭嘴的条件是「这一界的图还没踏进去过」——旧那句「出了这一界也没有本界」说过头，负断言把它锁死 */
    assert.ok(/这一界的图还没踏进去过/.test(bl) && /这一界的图还没踏进去过/.test(BEAST_GUIDE),
        "两处文档没写「这一界的图还没踏进去过」：册子不存在才是它闭嘴的唯一条件");
    assert.ok(!/出了这一界也没有/.test(bl) && !/出了这一界也没有/.test(BEAST_GUIDE),
        "旧措辞复活了：那会把「非地图的仗」误写成「没有本界的仗」");
});

/* =========================================================
 * P005（plans/005）：把持续与冲击特效从不可合成属性搬到 transform / opacity
 * 这里钉的是"属性选对了没有"——血条与章节标题的渲染产物由 tests/battlefx.test.cjs
 * 与 tests/story-portrait.test.cjs 量真节点，本条只量 styles.css 的声明形状。
 * ========================================================= */
test("P005 #4.1：王/精英的无限呼吸循环已彻底摘掉（挂在每拍重建的卡上等于每挨一下爆一次金光）", () => {
    assert.ok(!/kingBreath/.test(CSS) && !/eliteBreath/.test(CSS),
        `呼吸 keyframes 还在 styles.css 里：${(CSS.match(/kingBreath|eliteBreath/g) || []).join(", ")}`);
    assert.ok(!/\.enemy-card\.rank-(king|prince|princess)[^}]*\{[^}]*animation/.test(CSS),
        "等级类又挂回了 animation：那条 infinite 每 16~60ms 被从 0 重启，不是呼吸是抖动噪音");
    /* 摘的是动画，不是那张脸的静态底色：.enemy-svg 的 drop-shadow 只画一次，必须还在 */
    assert.ok(/\.enemy-svg\s*\{[^}]*filter:\s*drop-shadow/.test(CSS), ".enemy-svg 的静态 drop-shadow 被顺手带走了（它不播动画，不属本条问题）");
});

test("P005 #4.2：玩家受击红边只动 opacity，outline-color 那种逐帧插颜色的写法不许回来", () => {
    const me = /@keyframes fx-hitflash-me\s*\{([\s\S]*?)\}\s*\n/.exec(CSS);
    assert.ok(me, "@keyframes fx-hitflash-me 不见了（tests/rules.test.cjs 的 240 字符切片窗口会跟着漂）");
    assert.ok(/opacity:/.test(me[1]), `玩家红边的 keyframes 没动 opacity：${me[1].trim()}`);
    assert.ok(!/outline-color/.test(me[1]), `玩家红边还在动 outline-color（不可合成，全屏态那块面板背后还有 10px 毛玻璃）：${me[1].trim()}`);
    assert.ok(!/filter:/.test(me[1]), `玩家红边的 keyframes 里冒出了 filter：${me[1].trim()}`);
    assert.ok(/#player-stat-box\.fx-hitflash-me::after\s*\{[\s\S]*?border:\s*3px solid rgba\(239, 68, 68/.test(CSS),
        "红边伪元素没画上那圈 3px 红 border：摘掉 outline-color 之后没人画红圈了");
    assert.ok(/#player-stat-box\s*\{\s*position:\s*relative;/.test(CSS),
        "#player-stat-box 没有 position:relative：普通模式下伪元素会跑到更外层的定位祖先上");
});

test("P005 #4.3：震屏那 240~320ms 里临时摘掉四块毛玻璃（容器每帧位移 = 四块面板每帧重模糊）", () => {
    assert.ok(/\.game-container:is\(\.fx-shake-soft, \.fx-shake-hard\)[^}]*backdrop-filter:\s*none/.test(CSS),
        "震动期间没摘毛玻璃：借现成的 fx-shake-soft / fx-shake-hard 当\"正在震\"的信号，零 JS");
    assert.ok(/:is\(#player-stat-box, #log-box, #hand-box, #minimap-box\)/.test(CSS),
        "摘毛玻璃的面板清单不对：少一块就漏一块的每帧重抓");
    assert.strictEqual(CSS.split(/\r?\n/).filter((l) => /backdrop-filter: none/.test(l)).length, 1,
        "backdrop-filter: none 不止一行（-webkit- 那条与它同行才只算一行）：重复插了或漏了复原");
});

test("P005 #6：血条从 Bootstrap 的 width 0.6s 搬到 transform + --fx-t，条上不留字", () => {
    const bt = /--bs-progress-bar-transition:\s*([^;]+);/.exec(CSS);
    assert.ok(bt, "没在元素上覆盖 Bootstrap 的条过渡变量：600ms 动布局属性、且完全不吃战斗倍速");
    assert.ok(/^transform\s+calc\(var\(--fx-t, 1\) \* \.18s\)\s+var\(--ease-out/.test(bt[1].trim()),
        `血条过渡不是"transform + 倍速通道 + var(--ease-out)"：${bt[1].trim()}`);
    assert.ok(!/width/.test(bt[1]), `血条过渡里还留着 width：${bt[1].trim()}`);
    assert.ok(/#hp-bar, #mp-bar\s*\{[^}]*width:\s*100%/.test(CSS),
        "条宽没钉成 100%：Bootstrap 的 .progress 是 flex 而 .progress-bar 不声明 width，空内容会收成 0 宽");
    assert.ok(/#hp-bar, #mp-bar\s*\{[^}]*transform-origin:\s*left center/.test(CSS),
        "条没从左边收放：scaleX 默认绕中心，读起来像两头同时缩而不是\"血少了\"");
    assert.ok(!/id="hp-bar"[^>]*style=/.test(HTML) && !/id="mp-bar"[^>]*style=/.test(HTML),
        "index.html 的两条内联宽度还没去：宽度该由 CSS 写死");
    assert.ok(!/css\("width"/.test(UI_SRC), "ui.js 还在给玩家条写 width");
    assert.strictEqual((UI_SRC.match(/css\("transform", "scaleX/g) || []).length, 2,
        "玩家 HP/MP 两条里有一条没换成 scaleX 系数");
    /* 敌人条：起点动画同样只许动 transform，否则换了内联属性之后动画会静悄悄地死掉 */
    const drain = /@keyframes enemy-bar-drain\s*\{([\s\S]*?)\}\s*\n/.exec(CSS);
    assert.ok(drain, "敌人血条的一次性起点 keyframes 不见了（P003 的 from/to 机制失去唯一消费者）");
    assert.ok(/transform:/.test(drain[1]) && !/width:/.test(drain[1]),
        `敌人条的起点动画还在动 width：模板已是 scaleX，这条动画会静默失效：${drain[1].trim()}`);
    assert.ok(/calc\(var\(--bar-from\) \/ 100\)/.test(drain[1]) && /calc\(var\(--bar-to\) \/ 100\)/.test(drain[1]),
        `from/to 仍按 0~100 裸数除以 100 的口径没保住（渲染侧那两本账不许改）：${drain[1].trim()}`);
    assert.ok(/#enemy-portrait \.progress-bar\s*\{\s*width:\s*100%;/.test(CSS),
        "敌人条的宽度没被 CSS 钉住：去掉内联 width 后 flex 里会收成 0 宽，条子直接看不见");
});

test("P005 #15：章节标题的 letter-spacing 那条腿退出 keyframes，时长与曲线一字未改", () => {
    const cin = /@keyframes chapterIn\s*\{([\s\S]*?)\n\}/.exec(CSS);
    assert.ok(cin, "chapterIn 不见了");
    assert.ok(!/letter-spacing/.test(cin[1]),
        `章节标题还在逐帧改 letter-spacing：整段标题连续 800ms 逐帧重排 + 重绘：${cin[1].trim()}`);
    assert.ok(/scale\(1\.06\)/.test(cin[1]) && /scale\(1\)/.test(cin[1]),
        `字距收紧的观感近似腿没接上（整行等比放大 6% 再收回）：${cin[1].trim()}`);
    assert.ok(/animation:\s*chapterIn\s+var\(--dur-scene\)\s+var\(--ease-decel\);/.test(CSS),
        "chapterIn 的时长/曲线档位被动过了：低频时刻的 0.8s 预算是上游裁定过的，只许砍属性腿");
    /* 静态字距两处都不许动：砍掉动画腿之后，窄屏结尾硬跳 6px→4px 的旧 bug 自动消失 */
    assert.ok(/\.narrative-speaker\.chapter-title\s*\{[^}]*letter-spacing:\s*6px/.test(CSS),
        "标题的静态 letter-spacing: 6px 被顺手改了");
});

/* =========================================================
 * P004 · 按压与悬停：全站唯一的两档反馈
 * 动效没有可跑的输出，能钉的只有"写法本身"，所以每条判据都挑未来重构最可能顺手改掉的形状下手：
 * 过渡表被写回 all、抬起档位被各改各的、transition 被挪进 :hover、按下态被塞进触屏媒体块、
 * 5 秒确认态的盒子锁被当成 P003 的位移顺手删——红了要说得出改坏了什么。
 * ========================================================= */

/* 选择器行的形状：以逗号或左花括号收尾，且不在注释里。
   中文注释会提到 :active（P003 就留了一条），只按 grep 行数算会把尺子量脏。 */
function p004ActiveLines(css) {
    return css.split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.includes(":active") && /[,{]$/.test(l))
        .filter((l) => !l.startsWith("/*") && !l.startsWith("*") && !l.includes("*/"));
}

/* @media (pointer: coarse) 的整块文本（含嵌套层）。只认"整行是一条媒体声明且以 { 收尾"的形状，
   免得把注释里提到 @media 的那几行当成块起点、一路吞到下一个花括号。 */
function p004CoarseBlocks(css) {
    const out = [];
    const re = /^[ \t]*@media[^\n{]*pointer:[ \t]*coarse[^\n{]*\{[ \t]*$/gm;
    let m;
    while ((m = re.exec(css))) {
        let i = re.lastIndex, depth = 1;
        while (i < css.length && depth > 0) {
            if (css[i] === "{") depth++;
            else if (css[i] === "}") depth--;
            i++;
        }
        out.push(css.slice(m.index, i));
    }
    return out;
}

/* 取行首那条基座规则的声明体（到第一个 } 为止）。这里点名的规则注释里都不含花括号，
   所以截得准；将来谁往注释里写了 }，"没有 transition 声明"会当场红，不会静悄悄放过。 */
function p004Decl(sel, css) {
    const m = new RegExp("^" + sel + "\\s*\\{([^}]*)\\}", "m").exec(css);
    return m ? m[1] : null;
}

/* 从某个声明的位置往回扩到它所属的选择器组、往前扩到块尾 */
function p004RuleAt(css, idx) {
    const open = css.lastIndexOf("{", idx);
    const close = css.indexOf("}", idx);
    let s = open;
    while (s > 0 && css[s - 1] !== "}" && css[s - 1] !== ";") s--;
    return { sel: css.slice(s, open), body: css.slice(open + 1, close < 0 ? css.length : close) };
}

test("P004 #3：全站 6 条按压选择器行（(a) 组 4 + (b) 组 2），按压缩放只有含蓄的 0.97", () => {
    const lines = p004ActiveLines(CSS);
    const EXPECT = [
        ".btn:not(:disabled):not(.disabled):active",
        ".map-help-btn:not(:disabled):active",
        ".accordion-button:not(:disabled):active",
        ".game-pop-panel .pop-close:active",
        "#hand-cards .card:not(.disabled):active",
        ".enemy-card:active",
    ];
    assert.strictEqual(lines.length, EXPECT.length,
        `:active 选择器行应为 ${EXPECT.length} 条，实得 ${lines.length} 条：${lines.join(" | ")}`);
    EXPECT.forEach((s) => assert.ok(lines.some((l) => l.startsWith(s)), `少了这一条按压选择器：${s}`));
    /* 手牌那条必须挡掉禁用态：打不出来的那张卡不该有按压反馈 */
    assert.ok(lines.some((l) => l.startsWith("#hand-cards .card:not(.disabled):active")),
        "手牌的禁用态没被 :not(.disabled) 挡在门外");

    const hits = Array.from(CSS.matchAll(/transform:\s*scale\(0\.97\);/g));
    assert.strictEqual(hits.length, 2,
        `scale(0.97) 应正好两处（(a) 组一条、(b) 组一条），实得 ${hits.length}：按压缩放被复制成了第二套口径`);
    hits.forEach((h) => {
        const r = p004RuleAt(CSS, h.index);
        assert.ok(/:active/.test(r.sel),
            `有一处 scale(0.97) 不写在 :active 规则里，会把常态的卡按死：${r.sel.trim().slice(-90)}`);
        assert.strictEqual(r.body.trim(), "transform: scale(0.97);",
            `按下态里除了缩放还写了别的东西，抬起与位移会被它一起盖掉：${r.body.trim()}`);
        const v = parseFloat(/scale\(([\d.]+)\)/.exec(r.body)[1]);
        assert.ok(v >= 0.95 && v <= 0.98,
            `按压缩放 ${v} 出了含蓄区间 0.95~0.98：再大就不叫反馈，叫抖一下`);
    });

    /* 桌面也要有按压反馈：这批规则不许被搬进触屏专属的媒体块 */
    const blocks = p004CoarseBlocks(CSS);
    assert.ok(blocks.length >= 1, "pointer:coarse 块一条都没抓到，上面那条边界断言等于没跑");
    blocks.forEach((b, i) => assert.ok(!b.includes(":active"),
        `第 ${i + 1} 个 (pointer: coarse) 块里出现了按下态：鼠标端就没反馈了`));
});

test("P004 #3：.btn 那组的合并过渡表把 Bootstrap 四条颜色抄全了，再挂上 transform", () => {
    const m = /\.btn,\s*\.map-help-btn,\s*\.accordion-button,\s*\.game-pop-panel \.pop-close\s*\{([\s\S]*?)\n\}/.exec(CSS);
    assert.ok(m, "找不到 (a) 组那份合并过渡表：Bootstrap 的 .btn 只过渡颜色不过渡 transform，按下去就是硬缩");
    const body = m[1];
    ["color", "background-color", "border-color", "box-shadow"].forEach((p) =>
        assert.ok(new RegExp("\\n\\s*" + p + "\\s+").test(body),
            `Bootstrap 原表里的 ${p} 那条没抄回来：按钮换色的过渡丢了`));
    assert.ok(/transform\s+var\(--dur-press, 160ms\)\s+var\(--ease-out/.test(body),
        "transform 那条不在按压档（--dur-press / --ease-out）上");
    assert.ok(/background-color\s+var\(--dur-press, 160ms\)/.test(body),
        "换底色没吃按压档：5 秒确认态的上色会硬切而不是渐变过去");
    assert.ok(!/\ball\b/.test(body), "合并过渡表里又冒出了 all：布局属性会被一起吃进插值");
});

test("P004 #13：全站一条 transition: all 都不许留（连注释里提到这个写法都算脏）", () => {
    const bad = CSS.split(/\r?\n/).filter((l) => /transition:[\s]*all\b/.test(l));
    assert.deepStrictEqual(bad.map((l) => l.trim()), [],
        "all 又回来了：它会把 width / min-width / padding 这些布局属性一起插值，"
        + "切全屏或换 --boss-scale 时敌人卡会用 200ms 慢慢\"长大\"");
});

test("P004 #13：七处抬起/换色的基座规则全收进 hover 档，且逐条列出属性", () => {
    const rules = [
        ["手牌卡", "#hand-cards \\.card"],
        ["敌人卡", "\\.enemy-card"],
        ["推图节点", "\\.progress-node"],
        ["节点圆片", "\\.progress-node \\.node-icon"],
        ["图鉴卡", "\\.collection-grid \\.card"],
        ["战后三选一", "#card-choice-slots \\.cc-card"],
        ["剧情选项", "\\.narrative-choice-btn"],
    ];
    const lost = [], drift = [];
    rules.forEach(([name, sel]) => {
        const body = p004Decl(sel, CSS);
        if (body === null) { lost.push(name); return; }
        if (!/transition:/.test(body)) drift.push(`${name}：没有 transition 声明`);
        else if (/transition:\s*all\b/.test(body)) drift.push(`${name}：写回 all 了`);
        else if (!/var\(--dur-hover, 180ms\)/.test(body)) drift.push(`${name}：时长不在 hover 档`);
        else if (!/var\(--ease-soft, ease\)/.test(body)) drift.push(`${name}：曲线不在 soft 档`);
    });
    assert.deepStrictEqual(lost, [], "这些基座规则本身找不到了：过渡表写丢了或选择器改了名");
    assert.deepStrictEqual(drift, [], "同一个「这张可以点」的手势又开始各走各的：\n" + drift.join("\n"));
});

test("P004 #13：卡片级抬起统一 4px、芯片级 2px，10px 与 5px 不再出现在任何 hover 规则上", () => {
    const hand = /#hand-cards \.card:hover\s*\{([^}]*)\}/.exec(CSS);
    const foe = /\.enemy-card:hover\s*\{([^}]*)\}/.exec(CSS);
    assert.ok(hand && /translateY\(-4px\)/.test(hand[1]), "手牌 hover 抬起不是统一档的 4px（旧值 10px）");
    assert.ok(foe && /translateY\(-4px\)/.test(foe[1]), "敌人卡 hover 抬起不是 4px（旧值 5px）");

    /* 行内形状的 hover 规则：谁把位移改回 10px/5px，这行当场红 */
    const inline = CSS.split(/\r?\n/).filter((l) => /:hover/.test(l) && /translateY\(-(?:10|5)px\)/.test(l));
    assert.deepStrictEqual(inline.map((l) => l.trim()), [], "hover 抬起里还留着 10px 或 5px：四合一没做全");
    assert.ok((CSS.match(/translateY\(-4px\)/g) || []).length >= 4,
        "4px 少于四处：手牌 / 敌人卡 / 图鉴 / 三选一里有一处没并进来");

    /* P003 与 P007 的地界原样保住——本计划只动 hover，不许"顺手统一"选中态和一次性特效 */
    assert.strictEqual(p004Decl("\\.progress-node", CSS) !== null, true);
    assert.ok(/\.progress-node:hover\s*\{\s*transform:\s*translateY\(-2px\)/.test(CSS),
        "芯片档的 -2px 被抬成卡片档了：进度节点那排小圆片不该跟着卡片一起动 4px");
    assert.deepStrictEqual(CSS.match(/translateY\(-5px\)(?! scale\(1\.02\))/g) || [], [],
        "冒出一个不带 scale(1.02) 的 -5px：.selected-enemy 与 enemy-lift / enemy-drop 三处是 P003 逐字配对的终点，别改");
    assert.strictEqual((CSS.match(/translateY\(-5px\) scale\(1\.02\)/g) || []).length, 3,
        "选中态那族 -5px 不再是三处（.selected-enemy + enemy-lift + enemy-drop）：P003 的终点对不上就是收尾一跳");
    const bubble = CSS.split(/\r?\n/).filter((l) => /translateY\(-10px\)/.test(l));
    assert.strictEqual(bubble.length, 1, "-10px 应只剩一次性特效 fx-bubble 那一处");
    assert.ok(/@keyframes fx-bubble/.test(bubble[0]),
        `剩下那处 -10px 不在 fx-bubble 里：${bubble[0].trim()}（特效时长与位移归 P007，本计划不许碰）`);
    assert.ok((CSS.match(/translateY\(-15px\)/g) || []).length >= 4,
        "#hand-cards .card.selected 的 15px 一档（含 P003 的 card-lift / card-drop 终点）被动过了：那是选中态，不是 hover");
});

test("P004 #13 第 5 处：图鉴卡的 transition 写在基座规则里，不是写在 :hover 里", () => {
    const base = p004Decl("\\.collection-grid \\.card", CSS);
    assert.ok(base !== null, ".collection-grid .card 基座规则找不到了");
    assert.ok(/transition:\s*[^;]*transform\s+var\(--dur-hover, 180ms\)/.test(base)
        && /transition:\s*[^;]*box-shadow\s+var\(--dur-hover, 180ms\)/.test(base),
        "基座规则里没有 transform / box-shadow 的过渡：Bootstrap 的 .card 自带过渡表里根本没有 transform，"
        + "于是图鉴里每划过一张卡就瞬移 4px、闪一下阴影");
    const hov = /\.collection-grid \.card:hover\s*\{([^}]*)\}/.exec(CSS);
    assert.ok(hov, "图鉴卡的 :hover 规则不见了（-4px 抬起是这条在画）");
    assert.ok(!/transition:/.test(hov[1]),
        "transition 被挪进 :hover 了：那样只有\"离开\"那一刻才插值，鼠标划过去照样是硬跳");
});

test("P004 #3：触屏小节不许再把浏览器自带的按下闪光关成 transparent", () => {
    const m = /-webkit-tap-highlight-color:\s*([^;]+);/.exec(CSS);
    assert.ok(m, "-webkit-tap-highlight-color 整条没了：要么是被清理掉了，要么是写法改了，判据得跟着重写");
    assert.ok(!/transparent/.test(m[1]),
        "又把自带闪光关回 transparent 了：关掉浏览器高亮而替代方案一条没有＝按什么都没反馈，比没反馈更糟");
    assert.strictEqual(m[1].trim(), "rgba(27, 24, 21, 0.16)",
        `淡墨那档换了数：27, 24, 21 是 --cn-ink 的字面值（这里不能塞变量），0.16 是定过的浓度，实得 ${m[1].trim()}`);
    /* 这条只在触屏生效才有意义：鼠标端不存在 tap 高亮，别把它挪出 coarse 块去 */
    const blocks = p004CoarseBlocks(CSS);
    assert.ok(blocks.some((b) => b.includes("-webkit-tap-highlight-color")),
        "-webkit-tap-highlight-color 不在任何 (pointer: coarse) 块里了：桌面端会跟着吃这层高亮");
    /* 同块里的 touch-action 与 #map-canvas 归 P008，这里钉一句"还活着"，免得被顺路清理 */
    const coarse = blocks.find((b) => b.includes("#map-canvas"));
    assert.ok(coarse && /touch-action:\s*none/.test(coarse) && /touch-action:\s*manipulation/.test(coarse),
        "触屏小节的 touch-action 两行形状变了：那是 P008 的地界，本计划不该动它");
});

test("P004 hover 统一档：.enemy-svg 的悬停换影收进 --dur-hover / --ease-out，filter 属性本身不动", () => {
    const body = p004Decl("\\.enemy-svg", CSS);
    assert.ok(body !== null, ".enemy-svg 基座规则找不到了");
    assert.ok(/filter:\s*drop-shadow/.test(body), "drop-shadow 没了：立绘的边缘会直接塌在纸上");
    assert.ok(/transition:\s*filter\s+var\(--dur-hover, 180ms\)\s+var\(--ease-out, ease-out\)/.test(body),
        "悬停换影没收进 hover 统一档（原来是散写的 filter 0.3s ease）");
    assert.ok(!/transition:[^;]*\ball\b/.test(body), ".enemy-svg 的过渡写成 all 了");
});

test("P004 A6：5 秒确认态的盒子先按最长态钉死——竖摞锁高、横排锁宽", () => {
    const stack = /#reset-deck,\s*#smart-deck\s*\{([^}]*)\}/.exec(CSS);
    assert.ok(stack, "竖摞那两颗的盒约束不见了：这两颗在 d-grid 里是一摞 width:100%，文案变长会换行变高，把下面整摞往下顶");
    assert.ok(/min-height:\s*3\.25rem/.test(stack[1]), "#reset-deck / #smart-deck 没留两行的位子：armed 前后按钮高度会跳");
    assert.ok(/white-space:\s*normal/.test(stack[1]), "确认态长文案没让它在自己盒里换行");

    assert.ok(/#ending-restart\s*\{[^}]*flex:\s*1 1 auto[^}]*white-space:\s*normal/.test(CSS),
        "结局那颗没伸缩 + 允许换行：.modal-footer 是 flex 行，长文案会把邻居挤走或让整行换行");
    assert.ok(/#ending-explore\s*\{[^}]*flex:\s*0 0 auto/.test(CSS),
        "「继续自由探索」没锁成不参与伸缩：邻居进确认态时它的位子会动");
    assert.ok(/\.slot-ops \.slot-del\s*\{[^}]*min-width:\s*8\.5rem[^}]*white-space:\s*normal/.test(CSS),
        "槽位的清空那颗没锁宽：.slot-ops 是 flex 行，旁边还有进入与改名");
    assert.ok(/^\.ai-custom-del\s*\{[^}]*min-width:\s*8\.5rem[^}]*white-space:\s*normal/m.test(CSS),
        "AI 导入那颗删除按钮没锁宽：挤压会先吃掉同行的描述省略号");
});

test("P004 A6：确认态上色只走 Bootstrap 自己的 --bs-btn-* 通道，五颗一颗不漏，选出的正好是\"正在等第二下\"", () => {
    ["#reset-deck", "#smart-deck", "#ending-restart", ".slot-del", ".ai-custom-del"].forEach((s) =>
        assert.ok(CSS.includes(`${s}[data-armed]:not([data-armed="0"])`),
            `${s} 没进确认态上色的选择器组：armed 期间只剩那行字，没有颜色信号`));
    /* 五颗的选择器各占一行、开括号挂在最后一行末尾：这里按纯字符串抠声明体，
       不拿反斜杠堆出来的正则去啃同一份判据（少一处容易被工具吃字的地方） */
    const at = CSS.indexOf('#reset-deck[data-armed]:not([data-armed="0"])');
    const open = at < 0 ? -1 : CSS.indexOf("{", at);
    const close = open < 0 ? -1 : CSS.indexOf("}", open);
    const m = at >= 0 && open >= 0 && close > open ? [CSS.slice(at, close), CSS.slice(open + 1, close)] : null;
    assert.ok(m, "确认态上色那整条规则没了");
    const body = m[1];
    ["--bs-btn-bg", "--bs-btn-border-color", "--bs-btn-color",
        "--bs-btn-hover-bg", "--bs-btn-hover-border-color", "--bs-btn-hover-color"].forEach((v) =>
        assert.ok(body.includes(v + ":"), `armed 期间 ${v} 没覆盖：鼠标一挪开就被 .btn-outline-*:hover 把底色抢回去了`));
    assert.ok(/--bs-btn-bg:\s*var\(--cn-gamboge\)/.test(body) && /--bs-btn-color:\s*var\(--cn-ink\)/.test(body),
        "确认态底色不再是藤黄压墨字（--cn-gamboge / --cn-ink）");
    assert.ok(!/transition:/.test(body),
        "这块里另写了一份底色过渡：上面 (a) 组那份合并过渡表已经管着 background-color 了，别养第二处口径");
});

test("P004 真节点：上面那些选择器落在真存在的节点上，不是写给空气的 CSS", () => {
    ["reset-deck", "smart-deck", "ending-restart", "ending-explore"].forEach((id) => {
        const tag = new RegExp(`<button[^>]*id="${id}"[^>]*>`).exec(HTML);
        assert.ok(tag, `index.html 里没有 #${id}：盒子锁与确认态上色成了无人认领的规则`);
        assert.ok(/class="[^"]*\bbtn\b/.test(tag[0]),
            `#${id} 不带 .btn：那份合并过渡表与 --bs-btn-* 通道都不会生效，armed 底色会硬切`);
    });
    const footer = HTML.slice(HTML.indexOf('<div class="modal-footer">', HTML.indexOf('id="ending-body"')),
        HTML.indexOf('id="ending-body"') + 900);
    assert.ok(/id="ending-restart"/.test(footer) && /id="ending-explore"/.test(footer),
        "结局那两颗不在同一个 .modal-footer 行里了：flex 那条锁宽判据的前提变了");

    assert.ok(/class="slot-ops"/.test(UI_SRC), "槽位操作区不再是 .slot-ops：那条 min-width 落不到清空那颗上");
    assert.ok(/class="btn btn-sm btn-link slot-del/.test(UI_SRC), "槽位的清空那颗不再是 .btn：armed 底色会硬切");
    assert.ok(/class="btn btn-outline-danger btn-sm py-0 px-1 ai-custom-del/.test(UI_SRC),
        "AI 导入的删除那颗不再是 .btn：同上");
    /* armed 属性名与 CSS 选择器必须同源：armDestructive 写的是 data-armed */
    assert.ok(/attr\("data-armed", String\(Date\.now\(\)\)\)/.test(UI_SRC),
        "armDestructive 不再往 data-armed 上写时间戳：确认态上色选出的是空气");

    /* 手牌与敌人卡是 <div>，监听委托在容器上：这正是 iOS 认不认按下态只能真机验的原因，
       判据钉住"仍是 div + 仍委托在容器上"，形状一变（比如换成 <button>）P008 的兜底决定就要重判 */
    assert.ok(/<div class="card rarity-/.test(UI_SRC), "手牌模板不再是 <div class=\"card ...\">");
    assert.ok(/<div class="enemy-card /.test(UI_SRC), "敌人卡模板不再是 <div class=\"enemy-card ...\">");
    assert.ok(/\$\("#hand-cards"\)\.on\("click", "\.card"/.test(UI_SRC),
        "手牌的点击不再是委托在 #hand-cards 上：那条 :active 的下压腿判据（按住期间不重建）要跟着重估");
    assert.ok(/\$\("#enemy-portrait"\)\.on\("click", "\.enemy-card"/.test(UI_SRC), "敌人卡同上");
    assert.ok(/disabled \? "disabled opacity-50"/.test(UI_SRC),
        "手牌禁用态不再挂 .disabled 类：#hand-cards .card:not(.disabled):active 那道挡门失效了");
});

test("P004 边界：按压与悬停两档不吃战斗倍速通道，减动效与 hover 媒体查询都不是本计划的活", () => {
    /* 逐条把真实 transition 声明抠出来（--bs-progress-bar-transition 那种变量名不算），确认没有一条套了 --fx-t */
    const decls = [];
    const re = /transition:\s*([^;]*);/g;
    let m;
    while ((m = re.exec(CSS))) {
        const prev = CSS[m.index - 1];
        if (prev === "-" || prev === undefined) continue;
        decls.push(m[1].trim());
    }
    assert.ok(decls.length >= 10, `只抠出 ${decls.length} 条 transition 声明，判据本身失效了`);
    assert.deepStrictEqual(decls.filter((d) => d.includes("--fx-t")), [],
        "有 transition 套进了 --fx-t 倍速通道：悬停与按压的手感不该随战斗快慢变，这是刻意的禁区");

    /* 减动效（prefers-reduced-motion）与 hover 能力查询（@media (hover: none), (pointer: coarse)）都归 P006，
       P006 已落地：这里改钉「必须在」——这两块不见了，就是减动效那半个入口又回到零、手机上手牌又永久抬起。 */
    assert.ok(CSS.includes("prefers-reduced-motion"),
        "减动效的媒体查询不见了：系统偏好那半个入口又回到零");
    assert.ok(/\.reduce-motion\b/.test(CSS),
        "⚙️ 开关那半个入口的类名不在 CSS 里：只剩系统偏好一个入口");
    /* 尺子按「行首才算声明」的形状量（§0′ reconcile 第 5 条同一个理由）：P006 那张表自己的注释里
       就写着「由下面的反向门（@media (hover: none), (pointer: coarse)）负责」这句指路话，
       不锚行首的话注释会把它喂成假绿，Step 2b 那块真被删掉也不会红。 */
    assert.ok(/^@media[^{\n]*\(\s*hover\s*:/m.test(CSS),
        "触屏那道 hover 门不见了：手机上手牌又会永久抬起");
    /* 曲线一律引用 :root 的刻度；测试 tests/anim-001-tokens.test.cjs 也钉同一条，这里守着本计划别开第二个口子 */
    const bare = CSS.split(/\r?\n/).filter((l) => l.includes("cubic-bezier"))
        .filter((l) => !/^\s*--ease-[a-z-]+\s*:/.test(l));
    assert.deepStrictEqual(bare, [], "var() 的兜底参数里写了裸 cubic-bezier：该用关键字兜底（ease-out / ease）");
});

/* ---------------- 🩸 尸体过毒那份名单：两处文档量的是导出的真表 ----------------
   这一手的全部可玩性都压在「哪几样会传」上：表改了文案没改，玩家会照旧文案去算「先打死哪一只」；
   文案自己多写了一行，引擎根本不带它走。所以两头都跟 CONTAGIOUS_STATUS 对撞，一枚不许多、一枚不许少。
   中文名与表情都不抄第二份——从 STATUS_INFO 现取。 */
test("🩸 尸体过毒：帮助与《游戏说明》那份名单＝CONTAGIOUS_STATUS 一枚不差", () => {
    const C = globalThis.GameConst;
    assert.ok(C && Array.isArray(C.CONTAGIOUS_STATUS) && C.CONTAGIOUS_STATUS.length > 0,
        "GameConst.CONTAGIOUS_STATUS 读不到：真表不在这条尺手里，名单判据就是空转");
    const names = C.CONTAGIOUS_STATUS.map((k) => {
        const info = C.STATUS_INFO[k];
        assert.ok(info && info.desc && info.desc.includes("："), `传染表里的 ${k} 在 STATUS_INFO 没有「名称：说明」格式的描述`);
        return { name: info.desc.split("：")[0], emoji: info.emoji };
    });

    const helpList = /负面（([^）]+)）/.exec(HELP);
    assert.ok(helpList, "帮助里那句「伤害类负面（…）」不见了：名单两头开始各说各话");
    assert.deepStrictEqual(helpList[1].split("／").map((s) => s.trim()).sort(),
        names.map((n) => `${n.emoji} ${n.name}`).sort(),
        "帮助那份名单与真表分家（多一枚/少一枚/表情对不上都算）");

    const guideList = /伤害类负面（([^）]+)）/.exec(BATTLE_GUIDE);
    assert.ok(guideList, "《游戏说明》里没有「伤害类负面（…）」那一句");
    assert.deepStrictEqual(guideList[1].split("／").map((s) => s.trim()).sort(),
        names.map((n) => n.name).sort(),
        "《游戏说明》那份名单与真表分家");

    /* 「不传染」那一头也是同一句里的承诺：白送的眩晕/魅惑一旦进表，两处文案当场变假账 */
    ["stun", "charm"].forEach((k) => assert.ok(!C.CONTAGIOUS_STATUS.includes(k),
        `${k} 进了传染表：那是白送对面一回合的奖励，帮助与《游戏说明》都写着它不传`));
    ["尸体过毒", "逃走"].forEach((s) => {
        assert.ok(HELP.includes(s) && BATTLE_GUIDE.includes(s), `帮助或《游戏说明》缺了「${s}」这条`);
    });
    const ARCH = fs.readFileSync(path.join(__dirname, "../docs/架构.md"), "utf8");
    assert.ok(ARCH.includes("尸体过毒") && ARCH.includes("CONTAGIOUS_STATUS"),
        "架构.md 没把这一手钉在 CONTAGIOUS_STATUS 上：改表的人找不到必读条");
});
