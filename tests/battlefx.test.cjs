/* =========================================================
 * 战斗表现层测试（无浏览器：自建极简 DOM + jQuery 桩，真跑 ui.js 的 onFloat/onFx）
 * 覆盖 2026-10-07 批准的四件：闪避/护盾/扣蓝补反馈 · 接上 .dying 碎裂 · 出牌画面按稀有度分档 · 同帧飘字错开
 * 运行：node --test tests/battlefx.test.cjs
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { readManual } = require("./doc-source.cjs");

/* ---------- 桩：节点 = { html, classes, style, rect, ... } ---------- */
const mounted = [];                 // 挂到 body 上的临时节点（飘字、粒子、遗照）
const errors = [];                  // onFlush 里被 safe() 吞掉的异常，逐条收走：桩跑崩不能算绿
function classesOf(html) {
    const m = /class="([^"]*)"/.exec(String(html));
    return new Set(m ? m[1].trim().split(/\s+/).filter(Boolean) : []);
}
/* ui.js 里那枚全屏白闪是「造一次、缓存复用」的节点：清空 mounted 只会把它从数组里摘掉，
   节点身上的类还在。凡是要断「这一场没闪白」，得翻全部造过的节点，不能只看当场挂上的那几枚 */
const allNodes = [];
function mkNode(html) {
    const n = {
        html: String(html), classes: classesOf(html), style: {}, attrs: {},
        rect: { left: 20, top: 30, width: 100, height: 80 }, offsetWidth: 10, parentNode: {}
    };
    /* 属性也得从串里真解析出来：不解析的话「遗照摘掉 data-idx」这条断言量的是空气 */
    const at = /([\w-]+)="([^"]*)"/g;
    let a;
    while ((a = at.exec(String(html)))) if (a[1] !== "class") n.attrs[a[1]] = a[2];
    allNodes.push(n);
    n.outerHTML = n.html;
    n.classList = { add: (c) => n.classes.add(c), remove: (c) => n.classes.delete(c), contains: (c) => n.classes.has(c) };
    n.getBoundingClientRect = () => n.rect;
    return n;
}
function api(node, list) {
    const nodes = list || (node ? [node] : []);
    const a = {
        length: nodes.length,
        node: nodes[0] || null,
        0: nodes[0] || undefined,
        css: (o) => { if (nodes[0] && o) Object.assign(nodes[0].style, o); return a; },
        addClass: (c) => { nodes.forEach((n) => String(c).split(/\s+/).forEach((x) => x && n.classes.add(x))); return a; },
        removeClass: (c) => { nodes.forEach((n) => String(c).split(/\s+/).forEach((x) => x && n.classes.delete(x))); return a; },
        toggleClass: () => a, hasClass: (c) => !!nodes[0] && nodes[0].classes.has(c),
        attr: (k, v) => { if (v === undefined) return nodes[0] ? nodes[0].attrs[k] : undefined; if (nodes[0]) nodes[0].attrs[k] = v; return a; },
        removeAttr: (k) => { if (nodes[0]) delete nodes[0].attrs[k]; return a; },
        prop: (key, value) => {
            if (!nodes[0]) return value === undefined ? undefined : a;
            if (value === undefined) return nodes[0].props && nodes[0].props[key];
            if (!nodes[0].props) nodes[0].props = {};
            nodes[0].props[key] = value;
            return a;
        },
        on: (types, selector, handler) => {
            nodes.forEach((node) => {
                if (!node.handlers) node.handlers = [];
                if (typeof selector === "function") { handler = selector; selector = null; }
                String(types).split(/\s+/).forEach((type) => node.handlers.push({ type, selector, handler }));
            });
            return a;
        },
        data: (key, value) => {
            if (!nodes[0]) return value === undefined ? undefined : a;
            const attr = "data-" + key;
            if (value === undefined) {
                const raw = nodes[0].attrs && nodes[0].attrs[attr];
                return raw === undefined ? undefined : (/^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw);
            }
            if (!nodes[0].attrs) nodes[0].attrs = {};
            nodes[0].attrs[attr] = String(value);
            return a;
        },
        modal: () => a,
        html: (h) => (h === undefined ? (nodes[0] ? nodes[0].html : "") : a),
        text: (v) => (v === undefined ? (nodes[0] ? nodes[0].html : "") : a),
        val: () => "",
        append: (x) => {
            if (a._append) a._append(x);
            /* P007：toast 走的是 $(html).appendTo($layer)，而 jQuery 的 appendTo 内部是 $(target).append(...) ——
               传进来的 target 是 api 对象，$() 会按 node 现造一份新 api（没有 _append），
               所以登记过 kids 的容器节点要自己接得住，否则 toast 全落进空气，下面的断言量不到东西。 */
            else if (node && Array.isArray(node.children)) {
                const n = x && x.node ? x.node : (typeof x === "string" ? mkNode(x) : null);
                if (n) { n.parentNode = node; node.children.push(n); }
            }
            return a;
        },
        appendTo: (target) => { $(target).append(a); return a; },
        empty: () => { if (a._empty) a._empty(); return a; },
        remove: () => { nodes.forEach((n) => {
            const i = mounted.indexOf(n); if (i >= 0) mounted.splice(i, 1);
            /* P007 新增：登记了父节点数组的（toast 那一列）要一起从父的 children 里摘掉——
               不然「退场走完才 remove」这条断言永远量不到摘除。旧桩只认 mounted，其它节点没有这个数组，行为不变。 */
            const pk = n.parentNode && n.parentNode.children;
            if (Array.isArray(pk)) { const j = pk.indexOf(n); if (j >= 0) pk.splice(j, 1); }
        }); return a; },
        find: () => api(null, []), children: () => api(null, []), closest: () => api(null, []),
        slice: (from) => api(null, nodes.slice(from)),
        first: () => api(nodes[0] || null), each: () => a, is: () => false,
        show: () => a, hide: () => a, scrollTop: () => 0, focus: () => a, trigger: () => a
    };
    return a;
}
const emptyApi = api(null, []);

const portrait = mkNode('<div id="enemy-portrait"></div>');
portrait.children = [];
/* 震屏挂在 .game-container 上：桩必须每次返回同一个节点，否则量到的只是刚造出来的空壳 */
const shakeBox = mkNode('<div class="game-container"></div>');
const playerStatus = mkNode('<div id="player-status"></div>');
const playerStatBox = mkNode('<div id="player-stat-box"></div>');
playerStatus.rect = { left: 400, top: 500, width: 220, height: 120 };
playerStatBox.rect = { left: 400, top: 500, width: 220, height: 120 };

const $portrait = api(portrait);
$portrait._append = (x) => {
    const n = x && x.node ? x.node : (typeof x === "string" ? mkNode(x) : null);
    if (n) portrait.children.push(n);
};
$portrait._empty = () => { portrait.children.length = 0; };
/* P003 新增：手牌与部署区的渲染也得能量到（默认 $(sel) 落到 emptyApi，append 进去全丢，
   在那种桩上"点委托"永远全绿却什么都没画 —— 见 plans/003 正文） */
const handStrip = mkNode('<div id="hand-cards"></div>');
handStrip.children = [];
const $hand = api(handStrip);
$hand._append = (x) => { const n = x && x.node ? x.node : (typeof x === "string" ? mkNode(x) : null); if (n) handStrip.children.push(n); };
$hand._empty = () => { handStrip.children.length = 0; };
const deployedStrip = mkNode('<div id="deployed-list"></div>');
deployedStrip.children = [];
const $deployed = api(deployedStrip);
$deployed._append = (x) => { const n = x && x.node ? x.node : (typeof x === "string" ? mkNode(x) : null); if (n) deployedStrip.children.push(n); };
$deployed._empty = () => { deployedStrip.children.length = 0; };
/* P007 新增：toast 那一列要能量「谁还在、谁正在退场」。
   入口只有 js/ui.js 的日志订阅者（if (entry.toast) toast(entry.msg)），而那道订阅开头先认 $("#log").length，
   桩里没有 #log 就等于本文件里 toast() 永远不会被调用——所以 #log 给一枚最小的桩（日志行的 DOM 账不是这里要量的）。 */
const toastLayer = mkNode('<div id="toast-layer"></div>');
toastLayer.children = [];                   /* append 与 remove 都走这一个数组（见上面 api 的 P007 注） */
const $toastLayer = api(toastLayer);
$toastLayer.children = (sel) => api(null, toastLayer.children.filter((n) => sel !== ":not(.ui-toast-out)" || !n.classes.has("ui-toast-out")));
const $logStub = api(mkNode('<div id="log"></div>'));
$logStub.prepend = () => $logStub;
$logStub.children = () => api(null, []);
const $body = api(mkNode("<body></body>"));
$body._append = (x) => { const n = x && x.node ? x.node : (typeof x === "string" ? mkNode(x) : null); if (n) mounted.push(n); };
const win = { __isWindow: true };

/* P005 新增（plans/005 §T6）：玩家血条与它上一行的读数必须真长在桩上才量得到。
   默认 $(sel) 落到 emptyApi —— 那里 nodes[0] 是 null，于是 .css() 里的守卫 `if (nodes[0] && o)`
   永远为假：条子写进来的值全丢进空气，断言只能读到 undefined（桩把实现架空了，绿得毫无意义）。
   所以给两枚条子与两枚读数各造一枚真节点，并把 api 补成能吃 jQuery 两参写法 .css(key, value) 的形状
   （原桩只认 .css({...}) 对象形，两参调用会把字符串按字符摊进 style）。 */
function mkRec(html, initial) {
    const n = mkNode(html);
    n.textContent = initial === undefined ? "" : initial;
    const a = api(n);
    a.css = (k, v) => {
        if (k && typeof k === "object") Object.assign(n.style, k);
        else if (v === undefined) return n.style[k];
        else n.style[k] = String(v);
        return a;
    };
    a.text = (v) => { if (v === undefined) return n.textContent; n.textContent = String(v); return a; };
    return { n, a };
}
const hpBarRec = mkRec('<div id="hp-bar" class="progress-bar bg-danger"></div>');
const mpBarRec = mkRec('<div id="mp-bar" class="progress-bar bg-info"></div>');
const pHpRec = mkRec('<span id="player-hp">—</span>', "—");
const pHpMaxRec = mkRec('<span id="player-hp-max">—</span>', "—");
/* 🃏 组3：那一排第五格「手牌 x/N」也得有真节点，否则 renderHand 写进来的数落进 emptyApi 空转 */
const handCountRec = mkRec('<span id="hand-count" class="fw-bold text-info">—</span>', "—");

function $(sel) {
    if (typeof sel === "string") {
        const s = sel.trim();
        if (s.charAt(0) === "<") return api(mkNode(s));
        if (s === "body") return $body;
        if (s === "#enemy-portrait") return $portrait;
        if (s === "#hand-cards") return $hand;
        if (s === "#deployed-list") return $deployed;
        if (s === "#toast-layer") return $toastLayer;
        if (s === "#log") return $logStub;
        /* P005：玩家血条那一档要有真节点（见上面 mkRec 的说明），否则 .css("transform", …) 落进 emptyApi 空转 */
        if (s === "#hp-bar") return hpBarRec.a;
        if (s === "#mp-bar") return mpBarRec.a;
        if (s === "#player-hp") return pHpRec.a;
        if (s === "#player-hp-max") return pHpMaxRec.a;
        if (s === "#hand-count") return handCountRec.a;
        if (s === ".floating-dmg" || s === ".skill-fx") return api(null, mounted.filter((n) => n.classes.has(s.slice(1))));
        return emptyApi;
    }
    if (sel === win) { const a = api(null, []); a.width = () => 800; a.height = () => 600; return a; }
    if (sel && sel.node) return api(sel.node);
    return emptyApi;
}
$.fn = {};

globalThis.window = globalThis;
globalThis.jQuery = $;
globalThis.document = {
    hidden: false, visibilityState: "visible",
    getElementById: (id) => (id === "player-status" ? playerStatus : id === "player-stat-box" ? playerStatBox : null),
    querySelector: (sel) => {
        if (sel === ".game-container") return shakeBox;
        const m = /\.enemy-card\[data-idx="(\d+)"\]/.exec(String(sel));
        if (m) return portrait.children.filter((n) => n.classes.has("enemy-card"))[Number(m[1])] || null;
        return null;
    },
    addEventListener: () => {}
};
globalThis.addEventListener = () => {};
globalThis.requestAnimationFrame = () => 0;
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
/* 桩里的时钟每场推进 10 分钟：上一测试留下的飘字账本立刻过期，
   否则"同帧错开"量会把上一条测试当成这一条的判据（setTimeout 仍走真钟，不受影响） */
let nowBase = 1000000;
Date.now = () => nowBase;
console.error = (...args) => { errors.push(String(args[0]) + " " + String((args[1] && args[1].message) || "")); };

/* ---------- 依赖模块：ui.js 必须排在 battle.js 之后（它把 onFx/onFloat 装到总线上） ---------- */
[
    "../js/core/util.js",
    "../js/core/state.js",
    "../js/core/log.js",
    "../js/core/data.js",
    "../js/core/status.js",
    "../js/core/player.js",
    "../js/core/battle.js",
    "../js/save.js",
    "../js/ui.js",
    "../js/fx-canvas.js",
    "../js/aura-canvas.js"
].forEach((rel) => require(path.join(__dirname, rel)));

const GAME = globalThis.GAME;
const GameFx = globalThis.GameFx;
assert.ok(typeof GameFx.onFloat === "function", "ui.js 没接上 onFloat：下面全是空跑");
assert.ok(typeof GameFx.onFx === "function", "ui.js 没接上 onFx：下面全是空跑");

const raw = () => JSON.parse(fs.readFileSync(path.join(__dirname, "../data.json"), "utf8"));
const wait = (ms) => new Promise((res) => setTimeout(res, ms));
/* 上一条测试排队的飘字会在下一条里才落地：动断言前先静置，再把桩清空（否则数出来的枚数不是这一场的） */
async function settle() { await wait(460); mounted.length = 0; errors.length = 0; }

function freshWorld() {
    if (GameFx.clearFxQueue) GameFx.clearFxQueue();
    GAME.data = globalThis.GameData.normalizeData(raw());
    GAME.cardsAll = GAME.data.cards.slice();
    GAME.cardMap = {};
    GAME.cardsAll.forEach((c) => { GAME.cardMap[c.id] = c; });
    GAME.player = globalThis.createNewPlayer();
    GAME.player.mp = GAME.player.mpMax;
    GAME.enemies = [];
    GAME.hand = [];
    GAME.discardPile = [];
    GAME.battleActive = true;
    GAME.phase = "player";
    GAME.busy = false;
    GAME.selectedEnemyIndex = 0;
    GAME.selectedCardIndex = null;
    GAME.playedThisTurn = 0;
    GAME.turn = 1;
    GAME.focusCard = null;
    GAME.focusMarkedTurn = 0;
    GAME.focusDrawPenalty = 0;
    GAME.focusUsedThisTurn = false;
    GAME.battleSpeed = 2;             // 倍速最快：延迟与移除计时器都缩短，测试等得起
    nowBase += 600000;
    mounted.length = 0;
    errors.length = 0;
}
function foe(id, over) {
    const def = GAME.data.enemies.find((e) => e.id === id) || GAME.data.enemies[0];
    const e = JSON.parse(JSON.stringify(def));
    Object.assign(e, over || {});
    e.statuses = (over && over.statuses) || {};
    if (e.hp === undefined) e.hp = e.maxHp;
    e.hpMax = e.maxHp;
    return e;
}
/* 把敌人渲染进桩 DOM：anchorEl 靠 data-idx 找卡片，没渲染就等于对空气喊话 */
function render() { GameFx.onFlush(["enemies", "player"]); }
const floats = () => mounted.filter((n) => n.classes.has("floating-dmg"));
const fxNodes = () => mounted.filter((n) => n.classes.has("skill-fx"));
const texts = () => floats().map((n) => n.html);
const hasText = (t) => texts().some((h) => h.includes(t));
const hasFx = (e) => fxNodes().some((n) => n.html.includes(e));
const px = (v) => Number(String(v).replace("px", ""));
/* P003：抬起/入场量的是真画出来的节点，不是源码文本 */
const handCards = () => handStrip.children.slice();
const deployedCards = () => deployedStrip.children.slice();
function dispatch(node, type, selector, detail) {
    const event = {
        type,
        detail: detail == null ? (type === "dblclick" ? 2 : 1) : detail,
        stopped: false,
        prevented: false,
        stopPropagation() { this.stopped = true; },
        preventDefault() { this.prevented = true; }
    };
    const matches = (node.handlers || []).filter((entry) => entry.type === type && entry.selector === (selector || null));
    assert.ok(matches.length, `桩 DOM 没接住 ${type} ${selector || "(直接)"} 事件`);
    matches.forEach((entry) => entry.handler.call(node, event));
    return event;
}

const realRandom = Math.random;
function seqRandom(vals) { let i = 0; Math.random = () => (i < vals.length ? vals[i++] : 0.999); }
function stopRandom() { Math.random = realRandom; }

beforeEach(freshWorld);

test("桩自检：飘字必须真能挂上桩 DOM（这一步空了，下面所有断言都是自欺）", () => {
    GAME.enemies = [foe("rat_normal")];
    render();
    globalThis.applyDamage(GAME.enemies[0], 7);
    assert.ok(floats().length >= 1, "applyDamage 的 -N 没落到 mounted，说明桩没接通");
    assert.deepStrictEqual(errors, []);
});

/* ---------------- 1 · 闪避：算了很久，第一次让人看见 ---------------- */
test("闪避结算里一直有 dodged，但没人读它——先把这条事实钉住", () => {
    GAME.enemies = [foe("rat_king", { dodge: 0.5 })];
    seqRandom([0.999, 0.0, 0.5]);
    const info = globalThis.calcDamage(GAME.player, GAME.enemies[0], 1, {});
    stopRandom();
    assert.strictEqual(info.dodged, true, "这只鼠王的闪避没被算出来");
});

test("玩家打出的刀被闪开：飘字「闪避」＋💨，且锚定在那只敌人身上", () => {
    GAME.enemies = [foe("rat_king", { dodge: 0.5 })];
    render();
    const card = Object.assign({}, GAME.cardsAll.find((c) => c.type === "attack"), { mpCost: 0, rarity: "white" });
    const sbBefore = (GameFx.specialBursts || []).length;
    seqRandom([0.999, 0.0, 0.5]);           // 不暴击 → 命中闪避 → 擦伤系数
    globalThis.damageEnemyByCard(GAME.player, GAME.enemies[0], card, {});
    stopRandom();
    assert.ok(hasText("闪避"), "闪避没有飘字：" + texts().join(" | "));
    /* 闪避粒子已 Canvas 化（2026-10-15）：不再喷 💨 emoji span，改记进 specialBursts */
    const sbAfter = GameFx.specialBursts || [];
    assert.ok(sbAfter.length > sbBefore && sbAfter.slice(sbBefore).some((b) => b.name === "dodge"),
        "闪避没有特效粒子（Canvas 化后应记到 specialBursts）");
    /* 位置尺：敌人卡中心 left=70±23，玩家面板中心 left=510 —— 飘错人就是假信号 */
    const f = floats().find((n) => n.html.includes("闪避"));
    assert.ok(Math.abs(px(f.style.left) - 70) < 40, "「闪避」没锚在敌人身上：" + f.style.left);
});

test("反证：没闪开时不许出现「闪避」（否则这块反馈就成了噪声）", () => {
    GAME.enemies = [foe("rat_king", { dodge: 0.5 })];
    render();
    const card = Object.assign({}, GAME.cardsAll.find((c) => c.type === "attack"), { mpCost: 0, rarity: "white" });
    seqRandom([0.999, 0.999, 0.5]);          // 不暴击 → 不闪避
    globalThis.damageEnemyByCard(GAME.player, GAME.enemies[0], card, {});
    stopRandom();
    assert.ok(!hasText("闪避"), "没闪避也报闪避");
    assert.ok(!hasFx("💨"), "没闪避也放💨");
});

test("你闪开敌人那一刀：飘字走 success 绿字，报在你自己的面板上", () => {
    GAME.enemies = [foe("rat_normal", { dodge: 0 })];
    render();
    GAME.player.dodge = 0.9;
    seqRandom([0.999, 0.0, 0.5]);
    globalThis.performEnemyAttack(GAME.enemies[0], 1, {});
    stopRandom();
    const f = floats().find((n) => n.html.includes("闪避"));
    assert.ok(f, "玩家闪避没有飘字：" + texts().join(" | "));
    assert.ok(f.html.includes("text-success"), "玩家躲开了该是绿字（敌人的闪避才是中性色）：" + f.html);
    assert.ok(Math.abs(px(f.style.left) - 510) < 40, "没报在玩家面板上：" + f.style.left);
});

/* ---------------- 2 · 护盾：吃下的与碎掉的 ---------------- */
test("护盾全吃下这一刀：只报 🛡N，不再飘红色 -0、不演挨打（闪红/震屏属于「没挡住」）", async () => {
    const e = foe("rat_king");
    e.statuses.shield = { value: 100, dur: 2 };
    GAME.enemies = [e];
    render();
    await settle();
    const sbBefore = (GameFx.statusBursts || []).length;
    const seen = [];
    const prevOnFx = GameFx.onFx;
    GameFx.onFx = function (n, a) { seen.push(n); return prevOnFx.call(GameFx, n, a); };
    globalThis.applyDamage(e, 30);
    GameFx.onFx = prevOnFx;
    assert.ok(hasText("🛡30"), "没报出吸收量：" + texts().join(" | "));
    assert.ok(!hasText("🛡碎"), "盾还有余就说碎了");
    /* 护盾粒子已 Canvas 化（2026-10-15）：不再喷 emoji span，改记进 statusBursts */
    const sbAfter = GameFx.statusBursts || [];
    assert.ok(sbAfter.length > sbBefore && sbAfter.slice(sbBefore).some((b) => b.name === "shield"),
        "没放护盾粒子（Canvas 化后应记到 statusBursts）");
    assert.strictEqual(e.statuses.shield.value, 70, "盾值算错了（表现层不该动数值）");
    assert.ok(!seen.includes("hit"), "盾全额吃下的这一刀还在演挨打（hit → 红晕 + 震屏）");
    await wait(200);   // 同帧第二枚要等错开延迟：fxDur 有 120ms 地板，2× 档也是 120
    assert.ok(!texts().some((h) => h.includes("-0")), "30 点全被盾吃了还飘 -0：" + texts().join(" | "));
});

test("护盾被打穿：🛡碎 ＋ 💔，且只在碎的那一刀出现一次", async () => {
    const e = foe("rat_king");
    e.statuses.shield = { value: 5, dur: 2 };
    GAME.enemies = [e];
    render();
    await settle();
    const sbBefore = (GameFx.specialBursts || []).length;
    globalThis.applyDamage(e, 30);
    assert.ok(hasText("🛡5"), "没报吸收量：" + texts().join(" | "));
    /* 碎盾粒子已 Canvas 化（2026-10-15）：不再喷 💔 emoji span，改记进 specialBursts */
    const sbAfter2 = GameFx.specialBursts || [];
    assert.ok(sbAfter2.length > sbBefore && sbAfter2.slice(sbBefore).some((b) => b.name === "shieldBreak"),
        "破盾没有碎盾粒子（Canvas 化后应记到 specialBursts）");
    assert.strictEqual(e.statuses.shield, undefined, "破了却没清状态（数值被动了）");
    await wait(200);                            // 碎字排在吸收字之后，同帧里晚一档落地（120ms 地板）
    assert.ok(hasText("🛡碎"), "破盾没有飘字：" + texts().join(" | "));
    globalThis.applyDamage(e, 10);           // 盾已没，不该再演一次碎
    await wait(200);
    assert.strictEqual(floats().filter((n) => n.html.includes("🛡碎")).length, 1, "碎盾飘字不止一条");
});

/* ---------------- 2b · 打空的一刀与净化：零伤害也得有人承认 ---------------- */
test("这一刀落到 0：飘「挡下」＋Canvas 灰白点，画在挨打方身上（不再什么都不演）", async () => {
    GAME.enemies = [foe("rat_king")];
    render();
    await settle();
    const spBefore = (GameFx.specialBursts || []).length;
    const seen = [];
    const prevOnFx = GameFx.onFx;
    GameFx.onFx = function (n, a) { seen.push(n); return prevOnFx.call(GameFx, n, a); };
    globalThis.applyDamage(GAME.enemies[0], 0, GAME.player);
    GameFx.onFx = prevOnFx;
    assert.ok(hasText("挡下"), "归零的一刀没有飘字：" + texts().join(" | "));
    const added = (GameFx.specialBursts || []).slice(spBefore);
    assert.ok(added.some((b) => b.name === "blocked"), "归零的一刀没走总线出画：" + added.map((b) => b.name).join(","));
    const b = added.find((x) => x.name === "blocked");
    assert.ok(Math.abs(b.x - 70) < 40, "挡下没画在挨打的那只身上：x=" + b.x);
    assert.ok(!seen.includes("hit"), "这一刀没伤却演了挨打（红晕 + 震屏属于真掉血）");
});

test("取整取到 0 的那一档同样报挡下（0.4 点这种伤害不该既不掉血也不出声）", async () => {
    GAME.enemies = [foe("rat_king")];
    render();
    await settle();
    const e = GAME.enemies[0];
    const hp0 = e.hp;
    const spBefore = (GameFx.specialBursts || []).length;
    globalThis.applyDamage(e, 0.4, GAME.player);
    assert.strictEqual(e.hp, hp0, "0.4 点被取整成 0 之后不该掉血（表现层不许动数值）");
    assert.strictEqual((GameFx.specialBursts || []).length, spBefore + 1, "四舍五入到 0 的一刀仍然静默");
    assert.strictEqual(GameFx.specialBursts[(GameFx.specialBursts || []).length - 1].name, "blocked");
    assert.ok(hasText("挡下"), "没飘「挡下」：" + texts().join(" | "));
});

test("反证：没有攻击者的零伤害不许报「挡下」（中毒/流血这类续结算不是有人挥了一刀）", async () => {
    const e = foe("rat_king");
    GAME.enemies = [e];
    render();
    await settle();
    const spBefore = (GameFx.specialBursts || []).length;
    globalThis.applyDamage(e, 0);          /* source 省略 = 续结算那一类调用 */
    await wait(200);
    assert.ok(!hasText("挡下"), "没人挥刀却报挡下：" + texts().join(" | "));
    assert.strictEqual((GameFx.specialBursts || []).length, spBefore, "无源的零伤害仍触发了挡下粒子");
});

test("无敌吃下的那一刀走金环，不被泛泛的「挡下」顶掉（更具体的反馈优先）", async () => {
    const e = foe("rat_king");
    e.statuses.invincible = { dur: 2 };
    GAME.enemies = [e];
    render();
    await settle();
    const sbBefore = (GameFx.statusBursts || []).length;
    const seen = [];
    const prevOnFx = GameFx.onFx;
    GameFx.onFx = function (n, a) { seen.push(n); return prevOnFx.call(GameFx, n, a); };
    globalThis.applyDamage(e, 0, GAME.player);      /* 结算链里无敌已把伤害归零 */
    globalThis.applyDamage(e, 20, GAME.player);
    GameFx.onFx = prevOnFx;
    assert.strictEqual(seen.filter((n) => n === "invincible").length, 2, "无敌那两刀都没演金环：" + seen.join(","));
    assert.ok(!seen.includes("blocked"), "无敌归零的一刀被泛泛的「挡下」顶掉了");
    assert.strictEqual((GameFx.statusBursts || []).length, sbBefore + 2, "金环状态粒子没出画（Canvas 化后记进 statusBursts）");
});

test("敌人挥刀有起手式：strike 演在敌人身上且先于结果（否则看着像玩家自己掉血）", () => {
    GAME.enemies = [foe("rat_normal", { dodge: 0 })];
    render();
    const seen = [];
    const prevOnFx = GameFx.onFx;
    GameFx.onFx = function (n, a) {
        seen.push(n + "@" + (a === GAME.player ? "me" : a === GAME.enemies[0] ? "foe" : "?"));
        return prevOnFx.call(GameFx, n, a);
    };
    seqRandom([0.999, 0.999, 0.5]);                /* 不暴击 → 不闪避 */
    globalThis.performEnemyAttack(GAME.enemies[0], 1, {});
    GameFx.onFx = prevOnFx;
    stopRandom();
    const strikes = seen.filter((s) => s.indexOf("strike") === 0);
    assert.strictEqual(strikes.length, 1, "这一刀没演挥击，或演了不止一次：" + seen.join(" | "));
    assert.strictEqual(strikes[0], "strike@foe", "挥击没演在攻击者身上：" + seen.join(" | "));
    assert.strictEqual(seen[0], "strike@foe", "起手式排在了结果后面：" + seen.join(" | "));
});

test("净化只在真摘掉东西时出画，空放不演（身上没负面还转一圈=骗玩家）", async () => {
    render();
    await settle();
    GAME.player.statuses = { burn: { dur: 2 }, poison: { dur: 3 }, atkUp: { percent: 0.2 } };
    const before = (GameFx.specialBursts || []).length;
    globalThis.cleanseStatuses(GAME.player, true);
    const added = (GameFx.specialBursts || []).slice(before);
    assert.ok(added.some((b) => b.name === "cleanse"), "清掉两个负面后没有净化画面：" + added.map((b) => b.name).join(","));
    const b = added.find((x) => x.name === "cleanse");
    assert.ok(Math.abs(b.x - 510) < 60, "净化没画在玩家面板上：x=" + b.x);
    assert.ok(!GAME.player.statuses.burn && !GAME.player.statuses.poison, "负面没被摘掉（数值被动了）");
    assert.strictEqual(GAME.player.statuses.atkUp.percent, 0.2, "净化把增益一起吃掉了");
    /* 空放：身上已无负面 → 日志自己都说"没有可清除"，画面更不该转圈 */
    const mid = (GameFx.specialBursts || []).length;
    globalThis.cleanseStatuses(GAME.player, true);
    assert.strictEqual((GameFx.specialBursts || []).length, mid, "身上没负面还演一圈净化");
    /* 指定名单一条都没命中（键名写错的那种卡）同样不演 */
    globalThis.cleanseStatuses(GAME.player, ["totally_absent_status"]);
    assert.strictEqual((GameFx.specialBursts || []).length, mid, "名单没摘掉任何东西却演了净化");
});

/* ---------------- 3 · 出牌：扣蓝看得见，画面按稀有度分档 ---------------- */
function cardOf(rarity, type) {
    return Object.assign({}, GAME.cardsAll.find((c) => c.type === (type || "attack")), { mpCost: 8, rarity });
}
function playViaHand(card) {
    GAME.enemies = [foe("rat_normal", { dodge: 0 })];
    GAME.hand = [card];
    GAME.selectedCardIndex = 0;
    render();
    globalThis.useSelectedCard(0);
}
test("扣蓝飘字报的是这张牌的真实价签：-8🔵，挂在玩家面板上", async () => {
    GAME.enemies = [foe("rat_normal", { dodge: 0 })];
    GAME.hand = [cardOf("white")];
    GAME.selectedCardIndex = 0;
    render();
    await settle();
    globalThis.useSelectedCard(0);
    const f = floats().find((n) => n.html.includes("🔵"));
    assert.ok(f, "出牌扣蓝没有飘字：" + texts().join(" | "));
    assert.ok(f.html.includes("-8🔵"), "蓝条数字不对：" + f.html);
    assert.ok(Math.abs(px(f.style.left) - 510) < 40, "扣蓝没报在玩家身上：" + f.style.left);
    assert.strictEqual(GAME.player.mp, GAME.player.mpMax - 8, "飘字报的价与真扣的账不一致");
});

test("0 蓝的牌不许报扣蓝（把「不花钱」演成花钱也是假信号）", () => {
    const card = cardOf("white");
    card.mpCost = 0;
    playViaHand(card);
    assert.ok(!hasText("🔵"), "免费的牌报了扣蓝：" + texts().join(" | "));
});

test("出牌有画面：牌型识别 + 稀有度分档放大，白/蓝/紫/橙四档各不相同（Canvas 矢量分档）", () => {
    const bursts = GameFx._cardBursts;
    const tiers = ["white", "blue", "purple", "orange"];
    const counts = {};
    tiers.forEach((rarity) => {
        bursts.length = 0;
        const card = cardOf(rarity);
        GAME.enemies = [foe("rat_normal", { dodge: 0 })];
        render();
        globalThis.executeCard(card, [0]);
        assert.strictEqual(bursts.length, 1, rarity + " 档没触发出牌特效（canvas burst）");
        const b = bursts[0];
        assert.strictEqual(b.type, card.type, rarity + " 档牌型识别错了：" + b.type);
        assert.strictEqual(b.rarity, rarity, rarity + " 档稀有度识别错了：" + b.rarity);
        assert.ok(Math.abs(b.x - 510) < 60, rarity + " 档没画在玩家侧（x=" + b.x + "）");
        counts[rarity] = b.n;
    });
    /* 稀有度必须放大粒子数：白 < 蓝 < 紫 < 橙，否则「档位」只是换个名字 */
    assert.ok(counts.white < counts.blue, "白→蓝 没放大：" + JSON.stringify(counts));
    assert.ok(counts.blue < counts.purple, "蓝→紫 没放大：" + JSON.stringify(counts));
    assert.ok(counts.purple < counts.orange, "紫→橙 没放大：" + JSON.stringify(counts));
});

test("橙色那一档多一记自身抖动，但绝不铺全屏白闪（白闪只留给我方暴击）", () => {
    const uiSrc = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    const card = cardOf("orange");
    GAME.enemies = [foe("rat_normal", { dodge: 0 })];
    render();
    /* 白闪那一枚是 ui 里缓存复用的单个节点：上一条测试里落在敌方的暴击会把它留在桩上，
       不清空就是拿别人的闪光给自己判罪。再把暴击那一掷钉死，这一场只剩这一张牌在演 */
    mounted.length = 0;
    playerStatus.classes.delete("fx-shake");
    allNodes.forEach((n) => { if (n.html.includes("fx-flash")) n.classes.delete("fx-flash-run"); });
    seqRandom([0.999, 0.999, 0.5]);            // 不暴击 → 不闪白
    globalThis.executeCard(card, [0]);
    stopRandom();
    assert.ok(playerStatus.classes.has("fx-shake"), "橙卡没抖玩家面板（身上只有：" + [...playerStatus.classes].join(".") + "｜当场挂上的：" + mounted.map((n) => [...n.classes].join(".")).join(" | ") + "）");
    assert.ok(!allNodes.some((n) => n.classes.has("fx-flash-run")), "橙卡触发了全屏闪白");
    /* 光看这一场没闪白不够：白闪现在只是被「anchor !== GAME.player」那道闸顺手挡住的。
       闸一旦松动（比如以后给玩家侧也开白闪），橙卡立刻跟着闪瞎——所以把配方本身钉死 */
    ["card_common", "card_fine", "card_rare", "card_epic"].forEach((n) => {
        const spec = new RegExp(n + ":\\s*\\{[^}]*\\}").exec(uiSrc);
        assert.ok(spec && !/flash/.test(spec[0]), n + " 的配方里不许有 flash：出牌画面永远不该铺全屏白闪");
    });
});

test("白闪那道闸两头都有牙：我方暴击才闪白，敌人暴击你只走红晕（表现层不许动这条既有口径）", () => {
    GAME.enemies = [foe("rat_normal")];
    render();
    const flBefore = (GameFx._flashes || []).length;
    GameFx.fx("crit", GAME.enemies[0]);
    const flAfter = (GameFx._flashes || []);
    assert.ok(flAfter.length > flBefore && flAfter.slice(flBefore).some((f) => f.color === "#ffffff"),
        "我方暴击的白闪没了（已改走 Canvas 全屏闪屏，应记进 GameFx._flashes）：这是既有反馈，不该被这次改动带走");
    const flMid = (GameFx._flashes || []).length;
    GameFx.fx("crit", GAME.player);
    assert.strictEqual((GameFx._flashes || []).length, flMid, "被暴击也闪白：深夜底上闪瞎玩家是这条闸专门挡掉的");
});

test("胜利/升级金闪收进 Canvas 全屏闪屏（记进 GameFx._flashes，金色 #fde047，不再造 DOM #fx-flash）", () => {
    /* 原胜利金闪是给 DOM #fx-flash 加 fx-flash-gold-run 的 CSS class；现收进 Canvas 的 flashScreen，
       与 crit 白闪共用同一条全屏闪屏引擎，但用金色、时长更 lingering */
    const flBefore = (GameFx._flashes || []).length;
    const domBefore = mounted.filter((n) => n.classes && (n.classes.has("fx-flash-run") || n.classes.has("fx-flash-gold-run"))).length;
    GameFx.fx("victory", GAME.player);
    const fls = (GameFx._flashes || []);
    assert.ok(fls.length > flBefore, "victory 没记进 GameFx._flashes（应走 Canvas 全屏金闪）");
    const last = fls[fls.length - 1];
    assert.strictEqual(last.color, "#fde047", "胜利金闪颜色应是金色 #fde047（取原金闪中心色 rgba(253,224,71)）");
    const spd = (GAME.battleSpeed === 2 || GAME.battleSpeed === 0.5) ? GAME.battleSpeed : 1;
    assert.strictEqual(last.ms, Math.max(120, Math.round(520 / spd)), "胜利金闪时长应按倍速缩放（fxDur(520)），比暴击白闪更长更 lingering");
    const domAfter = mounted.filter((n) => n.classes && (n.classes.has("fx-flash-run") || n.classes.has("fx-flash-gold-run"))).length;
    assert.strictEqual(domAfter, domBefore, "victory 还造了 DOM #fx-flash：金闪已收进 Canvas，不该再建 DOM 节点");
});

test("反证：稀有度不在四档里的牌不许硬套高档（宁可落在白档最小规模）", () => {
    const card = cardOf("legendary");
    card.mpCost = 0;
    GAME.enemies = [foe("rat_normal", { dodge: 0 })];
    render();
    GameFx._cardBursts.length = 0;
    globalThis.executeCard(card, [0]);
    assert.strictEqual(GameFx._cardBursts.length, 1, "未知稀有度的牌连牌型画面一起丢了（没出画）");
    const b = GameFx._cardBursts[0];
    assert.strictEqual(b.type, card.type, "牌型识别错了：" + b.type);
    assert.strictEqual(b.rarity, "white", "未知稀有度被硬套成非白档：" + b.rarity);
});

test("蛮力号令（atkUpFlat）：总线真能把这枚增益演到玩家身上（有配方≠会出画）", () => {
    const card = GAME.cardMap["bray_call"];
    assert.ok(card && card.applyStatus && card.applyStatus.atkUpFlat, "data.json 里这张牌的写法变了，本条判据要跟着改");
    GAME.enemies = [foe("rat_normal", { dodge: 0 })];
    render();
    const before = (GameFx.statusBursts || []).length;
    globalThis.executeCard(card, [0]);
    const added = (GameFx.statusBursts || []).slice(before);
    assert.ok(added.some((x) => x.name === "atkUpFlat"),
        "打出蛮力号令后 atkUpFlat 没走总线出画（这场只演了出牌那一下）：" + added.map((x) => x.name).join(","));
    const b = added.find((x) => x.name === "atkUpFlat");
    assert.ok(Math.abs(b.x - 510) < 60 && Math.abs(b.y - 494) < 60,
        "增益粒子没画在玩家面板上：x=" + b.x + " y=" + b.y);
});

/* ---------------- 4 · 死亡碎裂：原 .dying DOM 遗照已收进 Canvas 碎片（2026-10-15） ---------------- */
test("敌人倒下：Canvas 碎片爆裂（不再留 DOM 遗照），真实卡片立刻出列", async () => {
    const e = foe("rat_normal", { hp: 0, name: "退场测试鼠" });
    GAME.enemies = [e];
    render();
    assert.ok(portrait.children.some((n) => n.html.includes("退场测试鼠")), "卡片根本没渲染，碎片无从谈起");
    const skBefore = (GameFx._shards || []).length;
    globalThis.checkEnemyDeaths();
    const skAfter = (GameFx._shards || []);
    assert.ok(skAfter.length > skBefore, "倒下后没有触发 Canvas 碎片爆裂（已替代原 .dying DOM 遗照）");
    assert.strictEqual(mounted.filter((n) => n.classes.has("dying")).length, 0, "还留着 .dying 遗照：死亡碎裂已收进 Canvas，不该再有 DOM 克隆");
    assert.ok(/\.enemy-card\.dying\s*\{/.test(fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8")), "styles.css 里 .dying 动画样式可保留（不强制删），但已不被本逻辑触发");
    assert.strictEqual(GAME.enemies.length, 0, "结算被表现层改了（敌人该已出列）");
});

test("反证：地图层的死亡（坐标锚，不是战斗卡）不许在战斗区留遗照，也不许炸在屏幕随机点", () => {
    GAME.enemies = [];
    const fake = { x: 3, y: 4, emoji: "🐢", name: "界兽" };
    const skBefore = (GameFx._shards || []).length;
    const spBefore = (GameFx.specialBursts || []).length;
    /* 直取 onFx 而不是走 GameFx.fx 总线：总线把异常吞了，
       而"兜底随机落点"这条路本身就会抛（桩里没有 $(window).width），走总线量不到差异 */
    assert.doesNotThrow(() => GameFx.onFx("death", fake),
        "认不出的 anchor 走进了屏幕中央兜底定位：地图层的死亡该由地图自己画，战斗层宁可不画");
    GameFx.fx("death", fake);
    assert.strictEqual(mounted.filter((n) => n.classes.has("dying")).length, 0, "界兽溃散被演成了战斗死亡");
    assert.strictEqual((GameFx._shards || []).length, skBefore,
        "认不出的 anchor 仍触发了死亡碎裂：碎片会在屏幕中央随机一点爆开，跟死掉的那只毫无关系");
    assert.strictEqual((GameFx.specialBursts || []).length, spBefore,
        "认不出的 anchor 仍触发了粒子爆发（同上，粒子只画在有真落点的角色上）");
    /* 另外两路 Canvas（状态、出牌）同闸：地图层将来若发这些名字，一样不许走到兜底定位 */
    const sbBefore2 = (GameFx.statusBursts || []).length;
    const cbBefore2 = (GameFx._cardBursts || []).length;
    assert.doesNotThrow(() => GameFx.onFx("atkUp", fake));
    assert.doesNotThrow(() => GameFx.onFx("card_common", fake));
    assert.strictEqual((GameFx.statusBursts || []).length, sbBefore2, "认不出的 anchor 仍放了状态粒子");
    assert.strictEqual((GameFx._cardBursts || []).length, cbBefore2, "认不出的 anchor 仍放了出牌爆发");
});

test("反证：认得出的锚照常出画（上一条的闸门不许把战斗内碎裂一起关掉）", () => {
    const e = foe("rat_normal", { hp: 0, name: "落点自检鼠" });
    GAME.enemies = [e];
    render();
    const skBefore = (GameFx._shards || []).length;
    const spBefore = (GameFx.specialBursts || []).length;
    GameFx.fx("death", e);
    assert.strictEqual((GameFx._shards || []).length, skBefore + 1, "渲染过的敌人倒下后没了碎裂");
    /* 死亡只剩碎片这一层：紫点配方已从 FX_SPECIAL/SPECIAL_FX 摘掉（同点重喷=同一句话说两遍）。
       哪天有人把 death 加回那张表，这条立刻红 */
    assert.strictEqual((GameFx.specialBursts || []).length, spBefore, "死亡又多喷了一层紫点粒子：碎裂就是它的全部画面");
});

/* ---------------- 5 · 同帧多枚飘字：错开落地，不糊成一坨 ---------------- */
test("三连挨打同一拍：三枚飘字横向错开、出场时间一档档推迟", async () => {
    const trio = [foe("rat_normal"), foe("rat_normal"), foe("rat_normal")];
    GAME.enemies = trio;
    render();
    await settle();
    trio.forEach((e) => globalThis.applyDamage(e, 12));
    assert.strictEqual(floats().length, 1, "第一枚之后还该有俩没落地（延迟挂）：" + floats().length);
    const firstLeft = px(floats()[0].style.left);
    await wait(200);
    assert.strictEqual(floats().length, 3, "错开的飘字没全落地：" + floats().length);
    const lefts = floats().map((n) => px(n.style.left));
    assert.strictEqual(new Set(lefts).size, 3, "三枚飘字叠在同一处：" + lefts.join(","));
    assert.ok(lefts.some((l) => Math.abs(l - firstLeft) >= 30), "没横向错开");
    await wait(600);
    assert.strictEqual(floats().length, 0, "延迟挂上去的飘字没人负责摘（会留在页面上）");
});

test("倍速 1× 时错开量回到 90ms 一档（延迟不是写死的毫秒）", async () => {
    GAME.battleSpeed = 1;
    const duo = [foe("rat_normal"), foe("rat_normal")];
    GAME.enemies = duo;
    render();
    await settle();
    duo.forEach((e) => globalThis.applyDamage(e, 12));
    assert.strictEqual(floats().length, 1, "第一枚该立刻落地");
    await wait(60);
    assert.strictEqual(floats().length, 1, "1× 档第二枚 90ms 前就落地的话，说明没跟倍速缩放");
    await wait(120);
    assert.strictEqual(floats().length, 2, "1× 档第二枚没落地");
    await wait(1400);
    assert.strictEqual(floats().length, 0);
});

test("飘字总量闸把「还没落地的那几枚」也算在内（不然延迟队列能绕过 30 枚上限）", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    assert.ok(/\.floating-dmg"\)\.length\s*\+\s*floatPending\s*\+\s*presentQueuedFloats\s*>\s*30/.test(src),
        "onFloat 的溢出闸没把「延迟落地」与「排队未出画」的飘字都算进去");
});

/* ---------------- 5b · 多段/群攻：结算同步，画面按拍错峰 ---------------- */
function hitsCard(hits) {
    const base = GAME.cardsAll.find((c) => c.type === "attack");
    return Object.assign({}, base, {
        mpCost: 0, rarity: "white", hits, damage: 1,
        percent: undefined, baseVal: undefined, extraDamagePercent: undefined,
        ignoreDef: true, trueDamage: true, proc: undefined, applyStatus: undefined, effect: ""
    });
}
test("三段攻击：数值当场结完，第一段立刻出画，第二/三段按拍落地（不叠 floatLedger 的第二道延迟）", async () => {
    GAME.battleSpeed = 2;      /* 2×：拍点 50ms，旧 floatLedger 仍是 120ms 地板——单次等待卡在两者之间 */
    const e = foe("rat_king", { dodge: 0 });
    e.hp = 50; e.hpMax = 50;
    GAME.enemies = [e];
    render();
    await settle();
    const hp0 = e.hp;
    const burstBefore = (GameFx._cardBursts || []).length;
    seqRandom(new Array(20).fill(0.999));
    globalThis.executeCard(hitsCard(3), [0]);
    stopRandom();
    assert.ok(e.hp < hp0, "数值没有当场结完：错峰只该影响画面，不该改结算");
    assert.strictEqual(floats().length, 1, "第一段该立刻出画");
    const burstCount = (GameFx._cardBursts || []).length;
    assert.strictEqual(burstCount, burstBefore + 1, "那张牌该有且只有一次出牌爆发");
    await wait(80);     // 单次等待：第二拍（2× 下 50ms）已落地，旧账的 120ms 还没到
    assert.strictEqual(floats().length, 2, "第二段没按拍落地（落没落在错峰队列里？）");
    await wait(120);    // 累计 ~200ms：第三拍（2× 下 90ms）已落地
    assert.strictEqual(floats().length, 3, "第三段没按拍落地");
    const lefts = floats().map((n) => px(n.style.left));
    assert.strictEqual(new Set(lefts).size, 3, "三段数字叠在同一处：" + lefts.join(","));
    assert.strictEqual((GameFx._cardBursts || []).length, burstCount, "错峰把出牌爆发重复放了一遍");
    GameFx.flushFxQueue();
});

test("敌方连击也按拍：两段账当场结完，第二段晚过旧账的 120ms 才出画", async () => {
    GAME.battleSpeed = 2;
    GAME.player.hp = GAME.player.hpMax;
    const e = foe("rat_normal", { dodge: 0 });
    GAME.enemies = [e];
    render();
    await settle();
    e.statuses.doubleAttack = {};
    const hp0 = GAME.player.hp;
    seqRandom(new Array(20).fill(0.999));   // 不闪避、不触发被动
    for (let i = 0, hits = enemyAttackHits(e); i < hits; i++) {
        globalThis.performEnemyAttack(e, 1, {});
        if (GAME.player.hp <= 0 || e.hp <= 0 || !GAME.battleActive) break;
    }
    stopRandom();
    assert.ok(GAME.player.hp < hp0, "两段伤害没有当场结完：错峰只该改画面");
    assert.strictEqual(floats().length, 1, "第一段该立刻出画");
    await wait(80);     // 第二拍（2× 下 50ms）已落地，旧账的 120ms 还没到
    assert.strictEqual(floats().length, 2, "第二段没按拍落地（敌方连击没划拍）");
    GameFx.flushFxQueue();
});

test("群攻真跨锚点：排队那一拍的飘字与特效一起出画，落点用发起时定格的坐标", async () => {
    GAME.battleSpeed = 1;
    const trio = [foe("rat_normal"), foe("rat_normal"), foe("rat_normal")];
    trio.forEach((e) => { e.dodge = 0; });
    GAME.enemies = trio;
    render();
    await settle();
    const cards = portrait.children.filter((n) => n.classes.has("enemy-card"));
    assert.strictEqual(cards.length, 3, "三张敌卡没渲染，跨锚点无从谈起");
    /* 三只错开站：默认桩三张卡同坐标，量不出「落错人」。必须在 settle 之后改——
       等待期间可能有一轮 dirty 刷新把卡片重建回默认坐标 */
    cards.forEach((n, i) => { n.rect = { left: 20 + i * 200, top: 30, width: 100, height: 80 }; });
    const spBefore = (GameFx.specialBursts || []).length;
    GameFx.unit();
    globalThis.applyDamage(trio[0], 5);
    GameFx.unit();
    globalThis.applyDamage(trio[1], 0, GAME.player);   // 挡下：飘字 + blocked 特效同一拍
    GameFx.unitEnd();
    assert.strictEqual(floats().length, 1, "第一拍该立刻出画");
    assert.ok(!floats().some((n) => n.html.includes("挡下")), "第二拍的「挡下」提前出画");
    assert.strictEqual((GameFx.specialBursts || []).length, spBefore, "第二拍的特效提前出画");
    /* 入队后把第二张卡挪走：出画时若重算锚点，就会落到新位置（发起时定格才稳） */
    cards[1].rect = { left: 620, top: 30, width: 100, height: 80 };
    await wait(140);
    assert.strictEqual(floats().length, 2, "第二拍的飘字没落地");
    const blocked = floats().find((n) => n.html.includes("挡下"));
    assert.ok(blocked, "「挡下」没和它那一拍一起落地");
    assert.ok(Math.abs(px(blocked.style.left) - 270) < 40, "延迟落地时重算了锚点（该用发起时的 270）：" + blocked.style.left);
    const added = (GameFx.specialBursts || []).slice(spBefore);
    assert.ok(added.some((b) => b.name === "blocked" && Math.abs(b.x - 270) < 40), "特效没跟着同一拍落在第二只身上");
    GameFx.flushFxQueue();
});

test("最后一刀致死：终局事件先冲刷排队数字，再炸碎片——数字绝不晚于结果", async () => {
    const e = foe("rat_normal", { dodge: 0 });
    e.hp = 3; e.hpMax = 3;
    /* 场上留一只活口：否则 handleEnemyDefeat 会顺手 endBattle，收场冲刷会替 death 兜底，
       这条就量不到「death 自己是不是终局闸」 */
    GAME.enemies = [e, foe("rat_normal", { dodge: 0 })];
    render();
    await settle();
    const cards = portrait.children.filter((n) => n.classes.has("enemy-card"));
    cards[0].rect = { left: 20, top: 30, width: 100, height: 80 };
    const skBefore = (GameFx._shards || []).length;
    seqRandom(new Array(20).fill(0.999));
    globalThis.executeCard(hitsCard(3), [0]);
    stopRandom();
    assert.strictEqual(e.hp, 0, "三段伤害没有当场结完");
    assert.strictEqual(floats().length, 1, "第一段该立刻出画，后两段还在排队");
    globalThis.checkEnemyDeaths();     // death 是终局：先冲刷队列，再碎片
    assert.strictEqual(floats().length, 3, "终局事件没把排队的两段数字补出来（数字被终局吞了）");
    assert.ok((GameFx._shards || []).length > skBefore, "死亡碎片没出画");
    assert.ok(floats().every((n) => Math.abs(px(n.style.left) - 70) < 40), "冲出来的数字没落在死掉的那只身上");
    GameFx.flushFxQueue();
});

test("换场清队列：上一场还没出画的数字不会落进新一场", async () => {
    GAME.battleSpeed = 1;
    GAME.enemies = [foe("rat_normal"), foe("rat_normal")];
    render();
    await settle();
    GameFx.unit();
    globalThis.applyDamage(GAME.enemies[0], 3);
    GameFx.unit();
    globalThis.applyDamage(GAME.enemies[1], 4);
    GameFx.unitEnd();
    assert.strictEqual(floats().length, 1, "第一拍该立刻出画");
    GameFx.clearFxQueue();
    mounted.length = 0;
    await wait(220);
    assert.strictEqual(floats().length, 0, "清掉的队列仍然在定时器里落地了");
});

test("接线护栏：换场清队列、收场先冲刷——battle 两个出入口都得喊到", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const start = /function startBattleWithEnemy[\s\S]*?GAME\.battleActive = true;/.exec(src);
    assert.ok(start && /GameFx\.clearFxQueue/.test(start[0]), "开新场没清上一场排队未出画的数字");
    const end = /function endBattle\(victory, cause\) \{[\s\S]*?GAME\.battleActive = false;/.exec(src);
    assert.ok(end && /GameFx\.flushFxQueue/.test(end[0]), "收场没先冲刷排队画面：最后一刀的数字会被收场吞掉");
});

/* ---------------- 6 · 跨文件尺：battle 喊的名字，ui 必须认得 ---------------- */
test("battle.js 发出的每个特效名在 ui 里都有一条画得出的路（对着空气喊话就是这次要修的病）", () => {
    const battleSrc = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const uiSrc = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    const emitted = new Set();
    const lit = /GameFx\.fx\("([a-zA-Z_]+)"/g;
    let m;
    while ((m = lit.exec(battleSrc))) if (m[1] !== "card_") emitted.add(m[1]);   // "card_" 是前缀拼接，下面按牌型补齐
    ["card_attack", "card_defense", "card_skill"].forEach((n) => emitted.add(n));
    const rarity = /const CARD_RARITY_FX\s*=\s*\{([^}]*)\}/.exec(battleSrc);
    assert.ok(rarity, "battle.js 里那份稀有度→画面的表不见了");
    const rarityNames = [];
    const rl = /\w+:\s*"([a-z_]+)"/g;
    let r;
    while ((r = rl.exec(rarity[1]))) rarityNames.push(r[1]);
    assert.strictEqual(rarityNames.length, 4, "稀有度分档不满四档：" + rarityNames.join(","));
    rarityNames.forEach((n) => emitted.add(n));
    /* ui 认得的名字 = 两张配方表 ∪ 走 onFx 分支的那几个（受击/胜负/死亡不靠配方表：
       前两个靠红边与震屏，death 靠闸前那一片 Canvas 碎片，配方表里已刻意不给它留紫点） */
    const known = new Set(["hit", "victory", "defeat", "death"]);
    ["FX_STATUS", "FX_SPECIAL"].forEach((tbl) => {
        const block = new RegExp("const " + tbl + "\\s*=\\s*\\{([\\s\\S]*?)\\n\\s*\\};").exec(uiSrc);
        assert.ok(block, "ui.js 里找不到 " + tbl);
        const kl = /(?:^|[,{\s])([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g;
        let k;
        while ((k = kl.exec(block[1]))) known.add(k[1]);
    });
    emitted.forEach((n) => assert.ok(known.has(n), 'battle.js 喊了 fx("' + n + '")，ui.js 既没有配方也没有分支——等于演了个寂寞'));
    /* 旧配方表的 e/a/n 已摘掉（画面由 Canvas 接管）：牌型名必须真的走到 cardBurstFromNames，
       否则那张表只剩一串空 key，等于演了个寂寞 */
    assert.ok(/function fireCardCanvas\(name, anchor\)[\s\S]{0,400}cardBurstFromNames/.test(uiSrc),
        "出牌画面没接上 Canvas 分档（card_* 只剩一张空表）");
    ["card_attack", "card_defense", "card_skill"].concat(rarityNames).forEach((n) => {
        assert.ok(new RegExp("(?:^|[,{\\s])" + n + ":\\s*\\{").test(uiSrc), n + " 不在 ui.js 的接线名册里");
    });
});

test("sfx 那张 DIRECT 表指过去的音色必须真存在（特效名挂了声名却没配方=按下去没声）", () => {
    const sfxSrc = fs.readFileSync(path.join(__dirname, "../js/sfx.js"), "utf8");
    const direct = /const DIRECT\s*=\s*\{([\s\S]*?)\n\s*\};/.exec(sfxSrc);
    assert.ok(direct, "sfx.js 里那份 DIRECT 表不见了");
    const kv = /([a-zA-Z_]+)\s*:\s*"([a-zA-Z_]+)"/g;
    let m;
    let seen = 0;
    while ((m = kv.exec(direct[1]))) {
        seen++;
        const voice = new RegExp("(?:^|\\n)\\s*" + m[2] + ":\\s*function").exec(sfxSrc);
        assert.ok(voice, "DIRECT 把 " + m[1] + " 指给了不存在的音色 " + m[2]);
    }
    assert.ok(seen > 20, "DIRECT 表只读出 " + seen + " 条，尺子失效了");
    ["dodge", "shieldBreak", "card_rare", "card_epic"].forEach((n) => {
        assert.ok(new RegExp("(?:^|\\n)\\s*" + n + ":\\s*function").test(sfxSrc), "少了 " + n + " 的音色");
    });
});

test("死亡碎裂与飘字属于反馈，不归「技能特效」开关管：接线必须排在那道闸前面", () => {
    const uiSrc = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    const gate = uiSrc.indexOf("if (!uiOpts.skillFx) return;");
    /* 2026-10-15：死亡碎裂从 DOM .dying 遗照收进 Canvas 碎片（GameFx.shardBurst），接线仍在闸前 */
    const hook = uiSrc.indexOf('if (name === "death" && root.GameFx && root.GameFx.shardBurst)');
    assert.ok(gate > 0 && hook > 0, "找不到死亡碎裂的 Canvas 接线或那道开关闸");
    assert.ok(hook < gate, "死亡碎裂被排在技能特效闸后面：关掉特效就连「它死了」都看不见");
    /* 那句设置文案得跟这道闸的实际管辖范围一致：它以前写着「击杀动画」，可碎裂现在归反馈、关不掉 */
    const htmlSrc = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    const label = /<label[^>]*id="opt-skill-fx"[^>]*>([\s\S]*?)<\/label>/.exec(htmlSrc)
        || /id="opt-skill-fx"[^>]*>([^<]*)</.exec(htmlSrc);
    assert.ok(label, "设置里那行「✨ 技能特效」找不到了");
    const text = label[1];
    assert.ok(!/击杀动画/.test(text), "文案还承诺这个开关管着击杀动画，可碎裂已经挪到闸前了：" + text);
    assert.ok(/飘字|打击反馈/.test(text), "文案没说明哪些反馈不受开关影响（关了特效却还在动的东西，玩家该知道）：" + text);
    assert.ok(/出牌画面|稀有度/.test(text), "文案没提新加的出牌画面：" + text);
});

test("挨打闪白有两套：敌方小卡走 fx-hitflash，.enemy-card.hit-flash 那份是重复样式，不许再接第二道白", () => {
    const uiSrc = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    assert.ok(!/classList\.add\("hit-flash"\)|addClass\("hit-flash"\)/.test(uiSrc), "ui.js 又接了一遍白闪（全屏态深色玻璃上就是爆闪）");
    assert.ok(/fx-hitflash/.test(uiSrc), "受击反馈的主接线没了");
});

test("纯表现层承诺：接线形状钉住，数值常数一个字不许动", () => {
    const battleSrc = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const spots = [
        /if \(dmgInfo\.dodged\) \{ GameFx\.float\("闪避", "text-info", enemy\); GameFx\.fx\("dodge", enemy\); \}/,
        /if \(dmgInfo\.dodged\) \{ GameFx\.float\("闪避", "text-success", GAME\.player\); GameFx\.fx\("dodge", GAME\.player\); \}/,
        /GameFx\.float\(`🛡\$\{shieldAbsorbed\}`, "text-info", target\);/,
        /GameFx\.float\("🛡碎", "text-warning", target\);/,
        /if \(cost > 0\) GameFx\.float\("-" \+ Math\.round\(cost\) \+ "🔵", "text-info", GAME\.player\);/
    ];
    spots.forEach((re, i) => assert.ok(re.test(battleSrc), "第 " + (i + 1) + " 处反馈的接线形状变了"));
    assert.ok(/const DEF_FLOOR_RATE = 0\.05, GRAZE_MIN = 0\.05, GRAZE_SPAN = 0\.20;/.test(battleSrc), "结算常数被顺手动了");
    assert.ok(!/Math\.random\(\) < d\.dodge \+/.test(battleSrc), "闪避率被表现层偷改了");
});

/* ---------------- 7 · 震屏优先级：重震不能被同拍的轻震顶掉 ---------------- */
test("暴击硬震后紧跟挨打软震：硬震留下；到点摘干净后再来软震才生效", async () => {
    GAME.enemies = [foe("rat_normal")];
    render();
    shakeBox.classes.clear();
    GameFx.onFx("crit", GAME.player);           // 玩家被暴击：硬震
    GameFx.onFx("hit", GAME.player);            // 同一拍 applyDamage 又发 hit：轻震不许改朝换代
    assert.ok(shakeBox.classes.has("fx-shake-hard"), "暴击硬震被随后的 hit 软震顶掉了");
    assert.ok(!shakeBox.classes.has("fx-shake-soft"), "同一拍里同时挂了两档震屏");
    await wait(200);                            // 2× 档 fxDur(320) = 160ms（--fx-shake-hard 单源）
    assert.ok(!shakeBox.classes.has("fx-shake-hard"), "硬震到点没摘干净（会一直抖）");
    GameFx.onFx("hit", GAME.player);            // 空档里的轻震照常生效
    assert.ok(shakeBox.classes.has("fx-shake-soft"), "硬震结束后轻震也不响了");
    shakeBox.classes.clear();
});

/* ---------------- 8 · 余烬节流：UI 刷新不重置 lastEmit ---------------- */
test("UI 刷新不重放灯效节流：同一角色重建卡片只复用一组发射器", () => {
    GameFx.auraStopAll();
    GAME.player.statuses.burn = { value: 1, dur: 2 };
    GAME.enemies = [foe("rat_normal", { statuses: { burn: { value: 1, dur: 2 } } })];
    render();
    const count = GameFx._auraCount;
    const emits = GameFx._auraEmits.length;
    assert.ok(count >= 2, "玩家/敌人身上的灼烧没挂上余烬发射器：" + count);
    render();                                   // 敌人卡 DOM 全部重建
    assert.strictEqual(GameFx._auraCount, count, "重建卡片后发射器数量变了（旧组没拆或新组重复）");
    assert.strictEqual(GameFx._auraEmits.length, emits,
        "重建卡片把节流状态清零后又重新登记了一遍：余烬会跟着每次刷新重喷");
    GameFx.auraStopAll();
});

/* ---------------- 9 · 地图击杀不再借战斗层 fx 总线递假锚点 ---------------- */
test("地图碾压击杀：死亡音效直发，不再往战斗层递一个落不了地的假锚点", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const start = src.indexOf("function resolveCrush");
    assert.ok(start >= 0, "gamemap.js 找不到 resolveCrush");
    const block = src.slice(start, start + 1600);
    assert.ok(!/GameFx\.fx\("death"/.test(block), "地图层还在把假锚点递给战斗 fx 总线：死亡特效永远不会落地");
    assert.ok(/sfx\("death"\)/.test(block), "地图击杀没了死亡音效");
});

/* ---------------- 10 · P003 整块重建之上的一次性动效（量渲染产物，不是 grep 源码） ---------------- */
test("选中抬起只在换人的那一次播（手牌整块重建跑不出 transition）", () => {
    GAME.hand = [cardOf("white"), cardOf("blue")];
    GAME.selectedCardIndex = null;
    GameFx.onFlush(["hand"]);
    GameFx.onFlush(["hand"]);
    assert.ok(!handCards().some((n) => n.classes.has("card-lift")), "没换选中却在播抬起");
    GAME.selectedCardIndex = 1;
    GameFx.onFlush(["hand"]);
    const cards = handCards();
    assert.strictEqual(cards.length, 2, "手牌没真画进桩 DOM，下面的断言量的是空气");
    assert.ok(cards[1].classes.has("card-lift"), "刚选中的那张没带一次性抬起类");
    assert.ok(cards[1].classes.has("selected"), "抬起类把 .selected 顶掉了（抬起应叠加，不应替代）");
    assert.ok(!cards[0].classes.has("card-lift"), "没被选中的那张也跟着播 = 整排扫一遍");
    GameFx.onFlush(["hand"]);
    assert.ok(!handCards().some((n) => n.classes.has("card-lift") || n.classes.has("card-drop")), "抬起/落回被下一轮无关刷新重播了");
    GAME.selectedCardIndex = null;
    GameFx.onFlush(["hand"]);
    assert.ok(handCards()[1] && handCards()[1].classes.has("card-drop"), "取消选中没有落回动画（应在新节点上一次性播 drop）");
    assert.deepStrictEqual(errors, []);
});

test("敌人卡抬起与血条 --bar-from：只在真变了的那一次出现，读数有起点", () => {
    GAME.enemies = [foe("rat_normal"), foe("rat_normal")];
    GAME.selectedEnemyIndex = 1;
    render();
    const c = portrait.children.filter((n) => n.classes.has("enemy-card"));
    assert.strictEqual(c.length, 2, "敌人卡没真画进桩 DOM");
    assert.ok(c[1].classes.has("enemy-lift") && !c[0].classes.has("enemy-lift"), "抬起没落在刚被选中的那张上");
    assert.ok(/--bar-from:(\d+);--bar-to:\1/.test(c[0].html), "第一次画出来的条不该有 from≠to");
    render();
    assert.ok(!portrait.children.filter((n) => n.classes.has("enemy-card")).some((n) => n.classes.has("enemy-lift") || /bar-drain/.test(n.html)), "无关刷新重播了抬起或血条");
    globalThis.applyDamage(GAME.enemies[0], 7);
    render();
    const after = portrait.children.filter((n) => n.classes.has("enemy-card"))[0];
    assert.ok(/bar-drain/.test(after.html), "掉血后血条仍是瞬移（没有一次性起点）");
    const m = /--bar-from:(\d+);--bar-to:(\d+)/.exec(after.html);
    assert.ok(m && Number(m[1]) > Number(m[2]), "from/to 反了或没落地：" + after.html);
    assert.deepStrictEqual(errors, []);
});

test("部署区只给新来的那一张演一次，批量变化一条都不演", () => {
    const cc = (c) => JSON.parse(JSON.stringify(c));
    GAME.deployedCards = [cc(GAME.cardsAll[0])];
    GameFx.onFlush(["deployed"]);
    GAME.deployedCards.push(cc(GAME.cardsAll[1]));
    GameFx.onFlush(["deployed"]);
    let rows = deployedCards();
    assert.strictEqual(rows.filter((n) => n.classes.has("row-in")).length, 1, "新增一张应该只演一行：" + rows.length);
    GameFx.onFlush(["deployed"]);
    assert.strictEqual(deployedCards().filter((n) => n.classes.has("row-in")).length, 0, "无关刷新重播了入场");
    GAME.deployedCards = Array.from({ length: 12 }, (_, i) => cc(GAME.cardsAll[i % GAME.cardsAll.length]));
    GameFx.onFlush(["deployed"]);
    assert.strictEqual(deployedCards().filter((n) => n.classes.has("row-in")).length, 0, "批量换卡（读档/清空/自动配卡）演成了整表扫一遍");
    assert.deepStrictEqual(errors, []);
});

/* ---------------- 11 · P007 #7：打在旧节点上的白闪活不过整块重建 ---------------- */
test("挨打那记白闪随新节点出生带上：重建后仍在，且只播这一次", () => {
    GAME.enemies = [foe("rat_normal"), foe("rat_normal")];
    render();
    const cards = () => portrait.children.filter((n) => n.classes.has("enemy-card"));
    assert.strictEqual(cards().length, 2, "敌人卡没真画进桩 DOM，下面的断言量的是空气");
    assert.ok(!cards().some((n) => n.classes.has("fx-hitflash")), "没挨打就带着白闪");
    /* battle.js 那一记：fx("hit") 之后紧接着 dirty("enemies")，卡连节点被 .empty() 抽走重建 */
    GameFx.onFx("hit", GAME.enemies[0]);
    assert.strictEqual(GAME.enemies[0]._hitFx, 1, "hit 没在敌人实例上打标记：重建出来的新卡永远带不上白闪");
    render();
    assert.ok(cards()[0].classes.has("fx-hitflash"),
        "重建后的新卡没带白闪＝0.3s 的闪只演了一帧（观众看见的是换了张卡）");
    assert.ok(!cards()[1].classes.has("fx-hitflash"), "没挨打的那只也跟着闪＝整排一起白");
    assert.strictEqual(GAME.enemies[0]._hitFx, 0, "标记没被消费：下一次无关刷新会重播同一记挨打");
    render();
    assert.ok(!cards().some((n) => n.classes.has("fx-hitflash")), "同一记受击在后续每次重建里反复闪");
    assert.deepStrictEqual(errors, []);
});

/* ---------------- 12 · P007 #10：一列 toast 一辈子只跳一次位 ---------------- */
test("淘汰那条先退场再摘：连投五条时 DOM 里还是五条，只是最老的正在淡出", async () => {
    toastLayer.children.length = 0;
    for (let i = 1; i <= 5; i++) globalThis.GameLog.push(`拒绝提示 ${i}`, "warning", { toast: true });
    const kids = toastLayer.children;
    assert.strictEqual(kids.length, 5,
        "被淘汰那条被瞬抽了（改前写的是 kids.first().remove()）→ 下面几条当场集体上顶：实到 " + kids.length);
    assert.strictEqual(kids.filter((n) => n.classes.has("ui-toast-out")).length, 2,
        "超出上限的最老两条该走退场而不是消失：" + kids.map((n) => [...n.classes].join(".")).join(" | "));
    assert.ok(!kids[4].classes.has("ui-toast-out"), "最后一条也被淡出：筛的不是「正在退场」那几条");
    await wait(220);                            /* TOAST_OUT_MS = 160（与 --dur-press 同数），留足余量 */
    const after = toastLayer.children;
    assert.strictEqual(after.length, 3, "退场走完才摘：该剩正在读的三条，实到 " + after.length);
    assert.ok(after.every((n) => !n.classes.has("ui-toast-out")), "留下来的三条里有已经在退场的（同一条被退了两次）");
    toastLayer.children.length = 0;
    assert.deepStrictEqual(errors, []);
});

/* ---------------- 13 · P007 #11：折叠面板连点不排队、正文不提前清空 ---------------- */
test("手风琴 .stop(true) 与正文挪进 complete（桩里没有 jQuery 队列，这一条量源码形状）", () => {
    const uiSrc = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    const at = uiSrc.indexOf('$(document).on("click", ".ch-story-toggle"');
    const edict = uiSrc.indexOf('$("#chapters-list").on("click", ".ch-edict-toggle"');
    assert.ok(at > 0 && edict > at, "两个手风琴处理函数定位不到，下面的断言量的是空气");
    const story = uiSrc.slice(at, edict);
    assert.ok(/slideUp\(120, function \(\) \{ \$\(this\)\.text\(""\); \}\)/.test(story),
        "正文清空没进 slideUp 的 complete：还是「内容唰地没了，然后一块空白在收缩」");
    assert.ok(!/slideUp\(120\)\.text\(""\)/.test(story), ".text(\"\") 仍串在动画之后（.text 不进队列，等于提前清空）");
    /* 只数「清完队列再动」那一串：注释里也写着 .stop(true)，光数 .stop(true) 会把话当账 */
    const stopped = (s) => (s.match(/\.stop\(true\)\.slide(?:Up|Down)\(120/g) || []).length;
    assert.strictEqual(stopped(story), 2, "本章原文那两条腿各要清一次队列（展开与收回都算）");
    const edictBlock = uiSrc.slice(edict, uiSrc.indexOf("/* 🧭 目录里那一枚跳界"));
    assert.strictEqual(stopped(edictBlock), 2, "连读成令那两条腿也各清一次队列");
    assert.strictEqual((uiSrc.match(/(?:slideDown|slideUp)\(120/g) || []).length, 4, "120ms 这一档不许被顺手改掉");
});

/* ---------------- P005 · 血条从 width 搬到 transform: scaleX() ---------------- */
test("玩家血条真画到桩上：动的是 scaleX 系数、条内不留字、唯一读数在上一行（plans/005 §T6）", () => {
    hpBarRec.n.style = {}; mpBarRec.n.style = {};
    GAME.player.hpMax = 50; GAME.player.hp = 12;      /* 12/50 = 0.24 */
    GAME.player.mpMax = 20; GAME.player.mp = 10;      /* 10/20 = 0.5  */
    render();
    assert.match(hpBarRec.n.style.transform || "", /^scaleX\(0\.2[0-9]*\)$/,
        `HP 条没写成 0.2x 的 scaleX（节点上的 style=${JSON.stringify(hpBarRec.n.style)}）`);
    assert.strictEqual(hpBarRec.n.style.transform, "scaleX(0.24)", "HP 条系数不是 0.24：" + hpBarRec.n.style.transform);
    assert.strictEqual(mpBarRec.n.style.transform, "scaleX(0.5)", "MP 条系数不是 0.5：" + mpBarRec.n.style.transform);
    assert.strictEqual(hpBarRec.n.style.width, undefined, "HP 条还在写 width：布局属性与 scaleX 双轨会互相打架");
    assert.strictEqual(mpBarRec.n.style.width, undefined, "MP 条还在写 width");
    /* 条内不留字是 scaleX 的硬前置：字留在条上会被横向压扁（plans/005 §T6 的四种底色实量表） */
    assert.strictEqual(hpBarRec.n.textContent, "", "HP 条里又印回 \"HP 12/50\" 了：那是同一面板里的第二处重复读数，且会被压扁");
    assert.strictEqual(mpBarRec.n.textContent, "", "MP 条里又印回读数了");
    /* 去重之后上一行是唯一读数，它必须真被画上去了（初始桩值是 "—"，没写就还是 "—"） */
    assert.strictEqual(pHpRec.n.textContent, "12", "#player-hp 没被写成实际血量：去重后它是唯一读数");
    assert.strictEqual(pHpMaxRec.n.textContent, "50", "#player-hp-max 没被写成血量上限");
    assert.deepStrictEqual(errors, []);
});

test("血条两端与分母保护：空血收到 0、满血到 1、上限为 0 不许写出 scaleX(NaN)", () => {
    hpBarRec.n.style = {}; mpBarRec.n.style = {};
    GAME.player.hpMax = 50; GAME.player.hp = 0;
    GAME.player.mpMax = 20; GAME.player.mp = 20;
    render();
    assert.strictEqual(hpBarRec.n.style.transform, "scaleX(0)", "空血没收到 0：" + hpBarRec.n.style.transform);
    assert.strictEqual(mpBarRec.n.style.transform, "scaleX(1)", "满蓝没到 1：" + mpBarRec.n.style.transform);
    GAME.player.hpMax = 0; GAME.player.hp = 0;
    GAME.player.mpMax = 0; GAME.player.mp = 0;
    render();
    assert.ok(!/NaN/.test(String(hpBarRec.n.style.transform)),
        "上限为 0 时 HP 条写出了 scaleX(NaN)，条子当场消失：" + hpBarRec.n.style.transform);
    assert.ok(!/NaN/.test(String(mpBarRec.n.style.transform)),
        "上限为 0 时 MP 条写出了 scaleX(NaN)：" + mpBarRec.n.style.transform);
    assert.deepStrictEqual(errors, []);
});

test("敌人血条搬到 scaleX：渲染产物里动的是 transform，width 彻底退场（plans/005 §T6-enemy）", () => {
    GAME.enemies = [foe("rat_normal")];
    GAME.selectedEnemyIndex = 0;
    render();
    let cards = portrait.children.filter((n) => n.classes.has("enemy-card"));
    assert.strictEqual(cards.length, 1, "敌人卡没真画进桩 DOM，下面量的是空气");
    let m = /class="progress-bar[^"]*"\s+style="([^"]*)"/.exec(cards[0].html);
    assert.ok(m, "敌人卡没画出 progress-bar：" + cards[0].html);
    assert.strictEqual(m[1], "--bar-from:100;--bar-to:100;transform:scaleX(1);transform-origin:left center",
        "满血的敌人条不是这个形状：" + m[1]);
    /* 掉血那一次：from≠to，且条上的读数与起点变量必须由同一个 hpPct 推出来，否则一次性动画落在另一个属性上 */
    GAME.enemies[0].hp = Math.floor(GAME.enemies[0].hpMax / 4);
    render();
    cards = portrait.children.filter((n) => n.classes.has("enemy-card"));
    m = /--bar-from:(\d+);--bar-to:(\d+);transform:scaleX\(([\d.]+)\);transform-origin:left center/.exec(cards[0].html);
    assert.ok(m, "掉血后的敌人条不是 from/to + scaleX 的形状：" + cards[0].html);
    assert.ok(Number(m[1]) > Number(m[2]), `from 没大于 to：${m[1]} → ${m[2]}`);
    assert.ok(m[2] < 100, "掉了一格血条 --bar-to 还是 100：" + m[2]);
    assert.ok(Math.abs(Number(m[3]) - Number(m[2]) / 100) < 1e-9,
        `scaleX 系数与 --bar-to 不吻合（to=${m[2]} 系数=${m[3]}）：keyframe 与内联值会在动画结束时跳一下`);
    assert.ok(!/width:/.test(/class="progress-bar[^"]*"\s+style="([^"]*)"/.exec(cards[0].html)[1]),
        "敌人条还留着 width：布局属性与 scaleX 双轨会互相打架");
    assert.deepStrictEqual(errors, []);
});

/* ---------- 🃏 组3：HUD 那一排多一格「手牌 x/N」 ----------
   这一格的全部意义是「为什么不再摸牌」看得见，所以两头都不许有自己的小抄：
   分母必须是 GAME.handMax（player.js 按等级分段，另有 ✊／🏹 两场各抬一次的运行时账），
   分子必须是 GAME.hand.length。测试里也不写死 4/5/6/7/8——档位表现问 getLevelConfig。 */
test("🃏 手牌读数跟着等级分段与手上张数走，认的是 GAME 那两个现字段", () => {
    const cfgOf = globalThis.getLevelConfig;
    const applyLimits = globalThis.updateBattleLimits;
    assert.strictEqual(typeof cfgOf, "function", "player.js 的 getLevelConfig 没挂到全局：这一条没有真源");
    assert.strictEqual(typeof applyLimits, "function", "updateBattleLimits 没挂到全局：这一条没法按等级走");

    /* 五个档位各走一遍：每一档都从引擎那张表现问期望值 */
    for (const lv of [1, 3, 7, 11, 16]) {
        GAME.player.level = lv;
        applyLimits();
        GAME.hand = [];
        GameFx.onFlush(["hand"]);
        assert.strictEqual(handCountRec.n.textContent, "0/" + cfgOf(lv).handMax,
            `Lv${lv} 那一档 HUD 报的分母不是等级表现算的那个上限（「${handCountRec.n.textContent}」 vs ${cfgOf(lv).handMax}）`);
        /* 满手写成 N/N：这一格要说的正是「手满了，所以不摸了」 */
        GAME.hand = Array.from({ length: cfgOf(lv).handMax }, () => cardOf("white"));
        GameFx.onFlush(["hand"]);
        assert.strictEqual(handCountRec.n.textContent, cfgOf(lv).handMax + "/" + cfgOf(lv).handMax,
            `Lv${lv} 摸满之后那一格没写成 N/N（「${handCountRec.n.textContent}」）：玩家看不出自己为什么不再摸牌`);
    }

    /* 上限被运行时抬起（✊ 赌局、🏹 死路先手都是当场改 GAME.handMax）时读数跟着走：
       这一刀切的是「抄第二份表」那条路——只认等级表的话，这里仍旧报旧上限 */
    GAME.player.level = 1;
    applyLimits();
    GAME.handMax += 1;
    GAME.hand = [];
    GameFx.onFlush(["hand"]);
    assert.strictEqual(handCountRec.n.textContent, "0/" + (cfgOf(1).handMax + 1),
        "抬过一档之后那一格还停在等级表的数上（「" + handCountRec.n.textContent + "」）：抄了第二份表");

    /* 空手也要画：renderHand 在「没有手牌」那一支提前 return，写在那之后的话这一档就不刷新 */
    GAME.handMax = cfgOf(1).handMax;
    GAME.hand = [];
    GameFx.onFlush(["hand"]);
    assert.strictEqual(handCountRec.n.textContent, "0/" + cfgOf(1).handMax,
        "空手那一支提前 return 把读数一起跳过了（「" + handCountRec.n.textContent + "」）");

    /* 页面那一头：桩上写得再对，index.html 里没那一格照样看不见；窄屏靠泛选择器收，格数一改就得验一次 */
    const HTML = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    assert.ok(/<span id="hand-count"/.test(HTML), "index.html 里没有 #hand-count 那一格");
    const rowM = /<div class="row text-center small mb-2">([\s\S]*?)<\/div>\s*<h6>/.exec(HTML);
    assert.ok(rowM, "HUD 那一排读数块读不到：下面的格数对撞没有落脚处");
    assert.strictEqual((rowM[1].match(/<div class="col">/g) || []).length, 6,
        "那一排不是六格等宽：加一格就要把 col-3 换成 col，否则最后一格掉下去换行");
    assert.ok(!/col-3/.test(rowM[1]), "那一排还留着 col-3（四格各 25% 的写法）");
    const CSS = fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8");
    assert.ok(/#hand-box > \.row\.mb-2 > div \{/.test(CSS),
        "窄屏那一排不再用泛选择器（> div）收：第五格不会跟着省略号，窄屏直接溢出");
    /* 文案与代码互量：《游戏说明》现在点名了这一格叫什么，那句就得与页面上那一格同名 */
    const GUIDE = readManual("docs/战斗与卡牌.md");
    assert.ok(/手牌 x\/N/.test(GUIDE), "《游戏说明》没写「手牌 x/N」这一格：说明书与 HUD 各说各话");
    assert.deepStrictEqual(errors, []);
});

/* ---------------- 13 · 组4 #6：卡面那两行都会被裁，悬停得念全文 ---------------- */
test("🃏 手牌悬停念的是整张卡的全文：名字与描述各自被裁的两头都在同一枚 title 里", () => {
    const esc = globalThis.GameUtil.escapeHtml;
    const long = GAME.cardsAll.find((c) => [...String(c.desc || "")].length > 48);
    assert.ok(long, "卡池里没有一条超 48 字的描述：这条尺子量不到「被截断」这件事");
    const short = GAME.cardsAll.find((c) => [...String(c.desc || "")].length < 20);
    assert.ok(short, "卡池里没有一条 20 字以内的描述：短卡那一头没有对照物");
    GAME.hand = [Object.assign({}, long), Object.assign({}, short)];
    GAME.selectedCardIndex = null;
    GameFx.onFlush(["hand"]);
    const nodes = handCards();
    assert.strictEqual(nodes.length, 2, "手牌没真画进桩 DOM，下面的断言量的是空气");
    nodes.forEach((n, i) => {
        const c = GAME.hand[i];
        /* 根节点的 title 必须是这段串里**第一个** title：卡面上还有别的悬浮（0 费那格「不消耗灵力」），
           拿最后一个就把徽章那句当成卡面全文了 */
        const t = (/title="([^"]*)"/.exec(n.html) || [])[1];
        assert.strictEqual(t, esc(c.name + " · " + c.desc), `第 ${i + 1} 张的 title 不是「名字 · 整段描述」：${t}`);
        assert.ok(!/<div class="card-name[^>]*title=/.test(n.html),
            `第 ${i + 1} 张的名字还自己挂着一截 title：两处悬浮抢同一个位置，长的永远盖不住短的`);
    });
    assert.ok((/title="([^"]*)"/.exec(nodes[0].html) || ["", ""])[1].includes(esc(long.desc)),
        "长描述的尾巴没进 title：48px 那一刀之后的字玩家就再也读不到");
    const CSS = fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8");
    assert.ok(/\.card-desc\s*\{[^}]*max-height:\s*48px[^}]*overflow:\s*hidden/.test(CSS),
        ".card-desc 不再截断（max-height / overflow 换了形状）：那 title 这层就白配了，先确认改的是哪一头");
    assert.deepStrictEqual(errors, []);
});

test("🃏 手牌与执行层共用可出牌判断：眩晕时非防御卡提前变灰，全文入口仍保留", () => {
    const card = GAME.cardsAll.find((c) => c.type === "attack" && [...String(c.desc || "")].length > 48);
    assert.ok(card, "卡池里没有长描述攻击卡，这条门量不到真卡");
    GAME.battleActive = true;
    GAME.enemies = [foe("rat_normal")];
    GAME.phase = "player";
    GAME.busy = false;
    GAME.playedThisTurn = 0;
    GAME.hand = [Object.assign({}, card, { mpCost: 0 })];
    GAME.selectedCardIndex = null;
    GAME.player.statuses = { stun: {} };
    GameFx.onFlush(["hand"]);
    const rendered = handCards();
    assert.strictEqual(rendered.length, 1, "手牌没画进桩 DOM");
    assert.ok(rendered[0].classes.has("disabled"), "执行层会拒绝的非防御卡，界面却仍可点");
    assert.ok(rendered[0].html.includes("眩晕时只能使用防御卡"), "卡面没说清为什么不能出");
    assert.ok(rendered[0].html.includes('class="card-detail-open"'), "禁用卡也读不到全文");
    GAME.player.statuses = {};
    GameFx.onFlush(["hand"]);
    assert.ok(!handCards()[0].classes.has("disabled"), "眩晕解除后仍被旧判断锁住");
    const CSS = fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8");
    assert.ok(/\.card\.disabled \.card-detail-open\s*\{\s*pointer-events:\s*auto/.test(CSS),
        "禁用卡的 pointer-events 把全文按钮一起封死了");
    assert.ok(/@media \(hover: none\), \(pointer: coarse\)[\s\S]*?\.card-detail-open\s*\{\s*display:\s*inline-block/.test(CSS),
        "触屏设备没有露出全文入口");
    assert.deepStrictEqual(errors, []);
});

test("凝神牌角：标记→当回合锁住可取消→次回合折后费用与少费标记同真源", () => {
    GAME.enemies = [foe("rat_normal")];
    GAME.handMax = 4;
    const card = Object.assign({}, GAME.cardsAll.find((c) => c.type === "defense" && c.mpCost > 0), { mpCost: 2 });
    GAME.hand = [card, Object.assign({}, card)];
    GAME.battleDeck = [];
    GameFx.onFlush(["hand"]);
    const initial = handCards();
    assert.strictEqual(initial.length, 2, "手牌没画出来，牌角按钮量不到");
    assert.ok(initial.every((node) => node.html.includes('class="card-focus"')), "可凝神牌没露出牌角入口");
    const event = dispatch(initial[0], "click", ".card-focus");
    assert.deepStrictEqual({ stopped: event.stopped, prevented: event.prevented }, { stopped: true, prevented: true });
    assert.strictEqual(GAME.focusCard, card, "点击没有标记到手牌对象");
    assert.strictEqual(GAME.focusCard === GAME.hand[1], false, "同 id 副本被一起锁住了");
    assert.strictEqual(GAME.selectedCardIndex, null, "点牌角顺带选中/打出了牌");
    const locked = handCards();
    assert.ok(locked[0].classes.has("disabled") && locked[0].classes.has("focus-locked"), "凝神当回合没有锁住界面");
    assert.ok(locked[0].html.includes("凝神中") && locked[0].html.includes("取消凝神"), "禁用原因与取消入口没有同时出现");
    assert.ok(!locked[1].classes.has("focus-locked"), "另一张同 id 副本也被锁住");

    GAME.turn = 2;
    GAME.phase = "enemy";
    globalThis.enablePlayerTurn();
    assert.deepStrictEqual({ turn: GAME.turn, marked: GAME.focusMarkedTurn, focus: !!GAME.focusCard, cost: globalThis.focusedCardCost(card) },
        { turn: 2, marked: 1, focus: true, cost: 1 }, "开回合没有进入凝神生效档");
    GameFx.onFlush(["hand"]);
    const ready = handCards();
    assert.ok(ready[0].html.includes("1🔵") && ready[0].html.includes("少费 1"), `次回合费用没有与折后真源一致：${ready[0].html}`);
    assert.ok(!ready[0].classes.has("disabled"), "少费后达到 MP 门槛却仍被置灰");
    assert.ok(ready[0].html.includes("凝神 -1") && !ready[0].html.includes("取消凝神"), "减费已生效后仍允许取消");
    const CSS = fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8");
    assert.ok(/#hand-cards \.card\.disabled \.card-focus\s*\{\s*pointer-events:\s*auto/.test(CSS),
        "禁用卡把取消凝神按钮的点击一并封死了");
    assert.deepStrictEqual(errors, []);
});

test("凝神牌角双击不会重复改标，点击取消走真实开关并恢复普通抽牌账", () => {
    GAME.enemies = [foe("rat_normal")];
    GAME.handMax = 4;
    const card = Object.assign({}, GAME.cardsAll.find((c) => c.type === "defense" && c.mpCost > 0));
    GAME.hand = [card];
    GameFx.onFlush(["hand"]);
    dispatch(handCards()[0], "click", ".card-focus", 1);
    assert.strictEqual(GAME.focusCard, card);
    const secondClick = dispatch(handCards()[0], "click", ".card-focus", 2);
    assert.deepStrictEqual({ stopped: secondClick.stopped, prevented: secondClick.prevented }, { stopped: true, prevented: true });
    dispatch(handCards()[0], "dblclick", ".card-focus", 2);
    assert.strictEqual(GAME.focusCard, card, "双击的第二次 click 把刚标上的凝神又取消了");
    dispatch(handCards()[0], "click", ".card-focus");
    assert.strictEqual(GAME.focusCard, null);
    assert.strictEqual(GAME.focusDrawPenalty, 0);
    assert.strictEqual(GAME.focusUsedThisTurn, true, "取消把本回合额度退还了");
    dispatch(handCards()[0], "click", ".card-focus");
    assert.strictEqual(GAME.focusCard, null, "取消后还能连续改标");
    assert.ok(!handCards()[0].html.includes('class="card-focus"'), "取消后还能再次改标");
    assert.deepStrictEqual(errors, []);
});

/* ---------------- 14 · 组4 #7：可选目标要戴得对，不戴的要一个都不戴 ---------------- */
test("🎯 可选目标那枚环只跟着「单体」牌戴：随机/全体/自身、死人、敌方回合全不戴", () => {
    const foeCards = () => portrait.children.filter((n) => n.classes.has("enemy-card"));
    const pick = (t) => {
        const c = GAME.cardsAll.find((x) => x.targetType === t);
        assert.ok(c, `卡池里没有 targetType=${t} 的卡：这一档没有对象可量`);
        GAME.hand = [Object.assign({}, c)];
        GAME.selectedCardIndex = 0;
        render();
        return foeCards();
    };
    /* 两只活的夹一只死的：死人戴环等于说"这一只还打得着" */
    GAME.enemies = [foe("rat_normal"), foe("rat_normal", { hp: 0 }), foe("rat_normal")];
    GAME.selectedEnemyIndex = 1;
    const on = (cs) => cs.map((n) => n.classes.has("targetable"));
    let c = pick("single");
    assert.strictEqual(c.length, 3, "敌人卡没真画进桩 DOM，下面的断言量的是空气");
    assert.deepStrictEqual(on(c), [true, false, true], "环不是正好落在活着的那两只上：" + on(c).join(","));
    assert.ok(c[1].classes.has("selected-enemy"), "不戴环顺带把红也摘了：已点中的那只该照旧戴红");
    /* 两头对账：JS 发的类名 CSS 必须有规则接住；两只环叠在同一张卡上由 CSS 让位给红 */
    const CSS = fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8");
    /* 行首锚（m 标志）：不锚的话 body.stage-fs 那一档也满足同一条正则，浅色档整条没了也照样绿（K8 首轮就这么活下来的） */
    assert.ok(/^\.enemy-card\.targetable:not\(\.selected-enemy\)\s*\{/m.test(CSS),
        "styles.css 里没有 targetable 那条（浅色档）：JS 发出的类名没人接，屏幕上什么都没多");
    assert.ok(/^body\.stage-fs \.enemy-card\.targetable:not\(\.selected-enemy\)\s*\{/m.test(CSS),
        "全屏态没给 targetable 深色那一档：深夜底上那道浅青环等于没戴");
    for (const t of ["random", "all", "self"]) {
        c = pick(t);
        assert.ok(!on(c).some(Boolean), `${t} 那类卡选中也戴了环：引擎不吃你点的那一只（或根本不用挑），那是假标记`);
    }
    GAME.selectedCardIndex = null;
    render();
    assert.ok(!on(foeCards()).some(Boolean), "取消选中后环没摘");
    GAME.phase = "enemy";
    pick("single");
    assert.ok(!on(foeCards()).some(Boolean), "敌方回合也戴环：那会儿点敌人一张牌都出不去");
    GAME.phase = "player";
    /* 接线：环住在 refreshEnemyUI 的产物里，而点手牌只走 renderHand——那头必须把敌人区一起重画，否则环永远不上脸 */
    const uiSrc = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    const at = uiSrc.indexOf("function onHandCardClick(idx) {");
    assert.ok(at > 0, "读不到 onHandCardClick：接线那条没有对象");
    const body = uiSrc.slice(at, uiSrc.indexOf("\n    }", at));
    assert.strictEqual((body.match(/refreshEnemyUI\(\)/g) || []).length, 2,
        "选牌与取消选牌两处少了一处重画敌人区：环要等你点中某只才出现，那时候已经不需要提示了");
    assert.deepStrictEqual(errors, []);
});

test("全程没有刷新异常（桩里崩了不能算绿）", () => {
    assert.deepStrictEqual(errors, []);
});
