/* =========================================================
 * 🔍 帮助搜索记账（meta 的 helpChecked）+「查过、这一局还没撞上」那一栏
 *
 * 跑的是真代码：js/save.js（真 localStorage 桩）与 js/ui.js（真 filterHelp / 真面板渲染），
 * DOM 是从 index.html 现切出来的真条目标题——不抄名单，改名、重排都会当场红。
 * 覆盖：
 *  [A] 搜到就进账，账落在 meta 键上（重读盘还在）；
 *  [B] 命中集合没变就一次盘都不写；
 *  [C] 「还没撞上」只列有真账且账上为空的条目；把那笔账手动置成"撞过"，它就该从栏里消失、但账还在；
 *  [D] 反例锁：没账的条目搜到了进账、但不进那一栏；面板那句「没有账，就不装懂」一直在；
 *  [E] 清空搜索框不删账（也不把 84 条一次全记进去）；
 *  [F] 映射表钉死：条数上限、每条的 src 出处还真是那个字段、每个标题都还认得现网的条目。
 *
 * 运行：node --test tests/help-ledger.test.cjs
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const META = "liyue_meta";

/* ---------- 真条目：从 index.html 的帮助手风琴里现切（口径同 filterHelp：一条一个裸 <li>，标题在 <strong> 里） ---------- */
function helpLiSpecs() {
    const H = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const a = H.indexOf('id="help-accordion"');
    assert.ok(a > 0, "index.html 里找不到帮助手风琴：这把尺子的锚没了");
    const b = H.indexOf("<!-- 弹窗", a);
    const seg = H.slice(a, b > a ? b : H.length);
    return seg.split("\n").filter((l) => /^\s*<li>/.test(l)).map((l) => {
        const m = l.match(/<strong>([^<]*)<\/strong>/);
        return { title: m ? m[1] : "", text: l };
    });
}
const SPECS = helpLiSpecs();
assert.ok(SPECS.length >= 60, `帮助条目只切出 ${SPECS.length} 条：index.html 的写法变了，用例读的是空气`);

/* ---------- localStorage 桩：数着写盘次数（本条改动唯一的"别每键敲盘"口径） ---------- */
const store = new Map();
let writes = 0;
globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { writes++; store.set(k, String(v)); },
    removeItem: (k) => store.delete(k)
};

/* ---------- 最小 DOM 桩：只铺 filterHelp 与面板读数要走的那几手 ---------- */
function fakeClassList(owner) {
    const set = new Set();
    return {
        add: (c) => set.add(c), remove: (c) => set.delete(c),
        contains: (c) => set.has(c),
        toggle: (c, on) => { if (on === undefined) on = !set.has(c); on ? set.add(c) : set.delete(c); return on; }
    };
}
function makeLi(sp) {
    const li = { text: sp.text, title: sp.title, parentElement: null };
    li.classList = fakeClassList(li);
    Object.defineProperty(li, "textContent", { get: () => li.text });
    li.querySelector = (sel) => (sel === "strong" && li.title ? { textContent: li.title } : null);
    li.querySelectorAll = () => [];
    return li;
}
const LIS = SPECS.map(makeLi);
const COLLAPSE = { id: "help-map" };
COLLAPSE.classList = fakeClassList(COLLAPSE);
COLLAPSE.classList.add("show");
const ITEM = {
    querySelector: (sel) => (sel === ".accordion-collapse" ? COLLAPSE : null),
    querySelectorAll: (sel) => (sel === ".accordion-body li" ? LIS : [])
};
ITEM.classList = fakeClassList(ITEM);
const PANEL = {
    querySelectorAll: (sel) => (sel === "#help-accordion .accordion-item" ? [ITEM]
        : sel === "#help-accordion .accordion-body li" ? LIS : [])
};
const HITS = { textContent: "" };
globalThis.document = {
    getElementById: (id) => (id === "modal-help" ? PANEL : id === "help-hits" ? HITS : id === "help-map" ? COLLAPSE : null),
    querySelector: () => null, hidden: false, visibilityState: "visible"
};
globalThis.addEventListener = () => {};
globalThis.requestAnimationFrame = () => 0;

/* ---------- 最小 jQuery 桩：#help-hits 那一行是宿主，append 的内容留在 sink 里给用例读 ---------- */
const nodes = {};
const PARENTS = { "#help-hits": "#help-search-row" };
function nodeFor(sel) {
    if (!nodes[sel]) {
        const n = { buf: [], classes: new Set(), text: "" };
        const api = {
            length: 1,
            on: () => api, off: () => api, one: () => api,
            append: (h) => { n.buf.push(String(h)); return api; },
            html: (h) => { if (h === undefined) return n.buf.join(""); n.buf.length = 0; n.buf.push(String(h)); return api; },
            text: (v) => { if (v === undefined) return n.text; n.text = String(v); return api; },
            val: (v) => { if (v === undefined) return ""; n.text = String(v); return api; },
            css: () => api, prop: () => api, attr: () => api, data: () => api,
            addClass: () => api, removeClass: () => api, toggleClass: () => api, hasClass: () => false,
            find: () => ({ length: n.buf.length, remove: () => { n.buf.length = 0; } }),   // 那一格里只有我们自己那一只盒子
            children: () => api, closest: () => api, remove: () => api,
            each: () => api, first: () => api, is: () => false, show: () => api, hide: () => api,
            scrollTop: () => 0,
            parent: () => nodeFor(PARENTS[sel] || "?")
        };
        nodes[sel] = api;
        api.buf = n.buf;              // 用例直接读这一格的 append 记录（"渲染出来了"的凭据）
    }
    return nodes[sel];
}
function $(sel) { return nodeFor(typeof sel === "string" ? sel : "?"); }
$.fn = {};
globalThis.window = globalThis;
globalThis.jQuery = $;

/* ---------- 依赖模块（与 codex.test.cjs 同一条装载链，中间插进真 save.js） ---------- */
[
    "../js/core/util.js", "../js/core/state.js", "../js/core/log.js", "../js/core/data.js",
    "../js/core/status.js", "../js/core/player.js", "../js/core/battle.js", "../js/core/skilltext.js",
    "../js/map/mapdata.js", "../js/svg-templates.js", "../js/save.js", "../js/ui.js"
].forEach((rel) => require(path.join(__dirname, rel)));

const GAME = globalThis.GAME;
const UI = globalThis.GameUI;
const GameSave = globalThis.GameSave;

/* ---------- 面板那一格的读数取口：整行 html 与「看是哪几条」那份列表分开拿 ---------- */
function panelHtml() { return nodes["#help-search-row"] ? nodes["#help-search-row"].buf.join("") : ""; }
function gapListHtml() {
    const at = panelHtml().indexOf("<summary>看是哪几条</summary>");
    if (at < 0) return "";
    return panelHtml().slice(at, panelHtml().indexOf("</ul>", at));
}
function ledger() { return JSON.parse(store.get(META) || "{}").helpChecked || {}; }

beforeEach(() => {
    store.clear();
    writes = 0;
    if (nodes["#help-search-row"]) nodes["#help-search-row"].buf.length = 0;
    GAME.mapState = {};
    GAME.stats = {};
    GAME.compass = false;
    GAME.player = { level: 1, hp: 10, hpMax: 10, mp: 0, mpMax: 0, perm: {}, statuses: {} };
});

/* ================= A：搜到就进账，且这本账跟着设备走（重读盘还在） ================= */
test("A 搜一个词：命中的条目用标题进 meta 账，重读 localStorage 还在", () => {
    const hits = UI.filterHelp("疾风跑鞋");
    assert.ok(hits > 0, "「疾风跑鞋」在本作真搜得到东西：命中数为 0 说明 DOM 桩没铺对，判据在量空气");
    assert.ok(ledger()["疾风跑鞋"], "搜到的那条没进账：" + JSON.stringify(Object.keys(ledger())));
    /* 账的 key 是标题句而不是位置：条目重排照样认得——所以键名里不该混进 emoji 前缀与句尾冒号 */
    assert.ok(!/^\p{Extended_Pictographic}/u.test(Object.keys(ledger())[0]), "账的 key 没剥掉 emoji 前缀：" + Object.keys(ledger())[0]);
    assert.ok(!/[：:]$/.test(Object.keys(ledger())[0]), "账的 key 还带着句尾冒号：" + Object.keys(ledger())[0]);
    /* 「重开页面」＝再读一次盘：helpCheckedMap 每次都现读 localStorage，没有内存缓存可赖 */
    assert.ok(GameSave.helpCheckedMap()["疾风跑鞋"], "盘上有账、访问器读不出来");
    assert.ok(panelHtml().length > 0, "那一栏没渲染进弹窗：玩家看不见就等于没做");
    assert.match(panelHtml(), /查过的规则 <strong>\d+<\/strong> 条/);
});

/* ================= B：命中集合没变就一个字都不写 ================= */
test("B 写盘只在命中集合变化时发生：同一个词再敲一遍不重复落盘", () => {
    UI.filterHelp("疾风跑鞋");
    const first = writes;
    assert.ok(first >= 1, "第一次搜该写一次盘，实际 0 次：那这一栏的账是内存幻觉，刷新就没");
    UI.filterHelp("疾风跑鞋");
    UI.filterHelp("疾风跑鞋 ");
    assert.strictEqual(writes, first, `查过的还是那几条，却又写了 ${writes - first} 次盘：搜索框每敲一个字都敲 localStorage`);
    const n = Object.keys(ledger()).length;
    UI.filterHelp("灯");                       // 换了词、带进新条目：这才该再落一次
    assert.ok(Object.keys(ledger()).length > n, "搜「灯」的新条目没进账：" + JSON.stringify(Object.keys(ledger())));
    assert.strictEqual(writes, first + 1, "含新条目时该正好再写一次：" + JSON.stringify(Object.keys(ledger())));
});

/* ================= C：那一栏只列「有真账、且账上是空的」 ================= */
test("C 查过但没撞上：有真信号的条目进那一栏；把账手动置成撞过，它就退出、账还在", () => {
    GAME.mapState = {};                         // 这一局一笔账都没有
    UI.filterHelp("疾风跑鞋");
    assert.match(gapListHtml(), /疾风跑鞋/, "跑鞋查过又没穿上过，却没进「还没撞上」那一栏：" + panelHtml());
    const checked = Object.keys(ledger()).length;
    /* 手动把那笔真收据写成"撞过"：判据读的就是 GAME.mapState 里的 shoe */
    GAME.mapState = { rat: { shoe: 1 } };
    UI.renderHelpLedger();
    assert.ok(!/疾风跑鞋/.test(gapListHtml()), "账上已经有 shoe 了还留在栏里：" + gapListHtml());
    assert.strictEqual(Object.keys(ledger()).length, checked, "退出那一栏不该顺手删账");
    assert.ok(ledger()["疾风跑鞋"], "查过这件事必须留在账上");
});

/* ================= D：反例锁——没有账的条目不进那一栏 ================= */
test("D 没账的条目：搜到了进账，但不进「还没撞上」那一栏，且边界声明还在", () => {
    GAME.mapState = {};
    UI.filterHelp("疾风跑鞋");                       // 先让栏子真长出东西来：空栏子里"没有潮信"不算证据
    assert.match(gapListHtml(), /疾风跑鞋/, "反例锁的前提没成立：连有账的条目都没进栏，那「没进栏」量的是空气");
    UI.filterHelp("潮信");                       // 🌊 潮每次都重生成（gamemap 现算），本作没这本账
    assert.ok(Object.keys(ledger()).some((t) => /潮信/.test(t)), "「潮信」没被记成查过：" + JSON.stringify(Object.keys(ledger())));
    assert.ok(!/潮信/.test(gapListHtml()), "没有账的条目被列进「还没撞上」＝装懂：" + gapListHtml());
    assert.match(panelHtml(), /没有账，就不装懂/, "面板少了那句边界声明（照图鉴的先例：没有账要明写）");
    /* 战斗内的实例（打断读条、护盾）同样一处都不许进栏 */
    UI.filterHelp("打断读条");
    assert.ok(!/打断读条/.test(gapListHtml()), "战斗内实例被当成有账条目：" + gapListHtml());
});

/* ================= E：清空搜索不删账 ================= */
test("E 清空搜索框：账一个字不掉，也不把全部条目一次记进去", () => {
    UI.filterHelp("疾风跑鞋");
    const before = JSON.stringify(ledger());
    const n = Object.keys(ledger()).length;
    UI.filterHelp("");
    assert.strictEqual(JSON.stringify(ledger()), before, "清空搜索把「你查过」这本账抹了：账记的是查过，不是正在查");
    assert.strictEqual(Object.keys(ledger()).length, n, `清空后条目从 ${n} 条变成了 ${Object.keys(ledger()).length} 条：关键词一空时不该记账（那时每条都算在场）`);
});

/* ================= F：映射表钉死（条数、出处、标题三样都得对得上现网） ================= */
test("F 映射表：18 条封顶、每条 src 那一行还真是那个字段、每个标题都还认得现网条目", () => {
    const spec = UI.helpSignalSpec();
    assert.ok(spec.length >= 12 && spec.length <= 18, `有真信号的条目 ${spec.length} 条，超出「单函数现读」那一批的范围（目标 12~18）：不许拿代理判断凑数`);
    const cache = {};
    spec.forEach((r) => {
        const m = /^(js\/[\w./-]+\.js):(\d+)\s+(\S+)$/.exec(r.src || "");
        assert.ok(m, `${r.t}：src 没写成「文件:行 字段」——判据的出处得能反查（现在是「${r.src}」）`);
        const file = m[1];
        if (!cache[file]) cache[file] = fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n").split("\n");
        const line = cache[file][Number(m[2]) - 1] || "";
        assert.ok(line.indexOf(m[3]) !== -1, `${r.t}：${file}:${m[2]} 这一行里没有 ${m[3]}（读到的是「${line.trim().slice(0, 90)}」）——出处漂了，判据在量空气`);
    });
    /* 标题锁：把现网每条的 <strong> 原句都搜一遍，账里的 key 由 ui.js 自己归一化；
       表里任何一行若在现网对不上号（改名、删条），它那个 key 永远不会被记出来 → 这里红 */
    SPECS.filter((sp) => sp.title).forEach((sp) => UI.filterHelp(sp.title));
    const keys = Object.keys(ledger());
    spec.forEach((r) => assert.ok(keys.indexOf(r.t) !== -1,
        `映射表里的「${r.t}」在现网条目里对不上号：条目改了名，这一行就成哑账（keys=${keys.length}）`));
    assert.ok(keys.length > spec.length, "账里只数得出映射表那几条：没账的条目也该被记成查过");
});

/* ================= G：无 GameSave（隐私模式只读不写）也不炸 ================= */
test("G 账读不出来时那一栏照样渲染，边界声明还在", () => {
    const keep = GameSave.helpCheckedMap;
    GameSave.helpCheckedMap = () => null;
    try {
        UI.filterHelp("疾风跑鞋");
        assert.match(panelHtml(), /没有账，就不装懂/);
        assert.ok(!/查过的规则 <strong>/.test(panelHtml()), "读不到账却报了条数：那是在报一个不存在的事实");
    } finally { GameSave.helpCheckedMap = keep; }
});

/* ================= H：「还没撞上」只说给查过的那几条 =================
   刀验补出来的：把 helpGaps 里那个 `hc[r.t] &&` 拆掉，A~G 一条都不红——
   它们搜的要么正好是有账的那条（跑鞋），要么压根不在表里（潮信），
   于是「没查过的条目也被列进栏里」这一路从来没人量过。那正是这一栏自己声明不做的事（装懂）。 */
test("H 没查过的条目不许被说成「这一局还没撞上」：栏里每一条都得先在账上", () => {
    GAME.mapState = {};
    GAME.stats = {};
    UI.filterHelp("疾风跑鞋");
    const hc = GameSave.helpCheckedMap();
    const gaps = UI.helpGaps();
    assert.ok(gaps.length > 0, "夹具：跑鞋查过又没穿上过，本该有一条在栏里——空栏子里量「不多报」是量空气");
    gaps.forEach((r) => assert.ok(hc[r.t],
        `「${r.t}」根本没查过，却被列进「这一局还没撞上」：这一栏替玩家装懂`));
    assert.strictEqual(gaps.length, 1,
        `只搜了「疾风跑鞋」一个词，栏里却列出 ${gaps.length} 条（${gaps.map((r) => r.t).join("、")}）：没查过的也被算进来了`);
    assert.ok(!/地图迷雾/.test(gapListHtml()), "「地图迷雾」这一条没搜过却出现在摊开的那份列表里");
    assert.ok(!/多结局/.test(gapListHtml()), "「多结局」这一条没搜过却出现在摊开的那份列表里");
    /* 反过来：真查过、账上又确实是空的，那一条必须在——不然这道闸就成了「什么都不报」 */
    assert.ok(/疾风跑鞋/.test(gapListHtml()), "查过又没撞上的那一条反倒不报了：闸关过头等于这一栏没做");
});
