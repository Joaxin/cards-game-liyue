/* =========================================================
 * 日志左栏的分类图标（无浏览器：真 log.js + 真 ui.js + #log 桩）
 *
 * 三层判据，缺一层就有对应的骗法：
 *   ① 总线浅壳 scoped(cat) 真把 cat 落到 entry 上，显式 opts.cat 能盖过模块默认；
 *   ② 接线闸门（全库逐文件扫）：凡是会 push 日志的文件必须声明归属，且不许留 root.GameLog.push
 *      绕过浅壳；图标表的 key 与全库声明的 key 双向对账——多一张没人用的脸、少一张有脸没主，都不合格；
 *   ③ 渲染 oracle：ui.js 的订阅者真把 <span class="log-cat"> 拼进了 #log，逐档数行数、验脸、验转义。
 *      只测 ①② 的话，「图标其实没渲染出来」这条是全绿的——别的桩里 #log 是空集，永远量不到。
 *   ⑥ 借住（⑥ 段）：没开战时把 #log-box 真身搬进 #hand-box 那一格，判据落在「谁在谁里面」这张
 *      真搬的节点账上，另加一道接缝闸门——JS 挂的类名必须就是 CSS 收手牌用的那个类名。
 *
 * 桩里合成的只有 #log / #toast-layer / #log-filter 三个记账桶，和 ⑥ 段那五个节点
 * （#side-col / #player-stat-box / #log-box / #hand-box / body——带真 reparent 的父子账）；
 * 订阅者、浅壳、各模块的 push、syncStage 与 dockLog 全是产品代码本身。
 * 运行：node --test tests/logcat.test.cjs
 * ========================================================= */
const { test, before } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

/* ---------- ui.js 只 load 一次：订阅者挂的是闭包里的老 $，重复 require 会被缓存骗过去 ---------- */
const H = { lines: [], toasts: [], bar: [], logAttrs: null, handlers: [] };
let booted = false;
function mountUi() {
    if (booted) return H;
    booted = true;
    const bucket = (arr) => {
        const wrap = (list) => ({
            length: list.length,
            slice: (n) => wrap(list.slice(n)),
            first: () => wrap(list.slice(0, 1)),
            remove: () => { list.forEach((x) => { const i = arr.indexOf(x); if (i >= 0) arr.splice(i, 1); }); },
        });
        const api = {
            length: 1,
            attrs: {},
            prepend: (html) => { arr.unshift(String(html)); },
            append: (html) => { arr.push(String(html)); },
            /* html(str) 写、html() 读——chips 那一排就是靠它落账的，读回来才量得到渲染 */
            html: (h) => { if (h === undefined) return arr.join(""); arr.length = 0; arr.push(String(h)); return api; },
            attr: (k, v) => { if (v === undefined) return api.attrs[k]; api.attrs[k] = String(v); return api; },
            children: () => wrap(arr.slice()),
            empty: () => { arr.length = 0; },
        };
        ["addClass", "on", "each", "hide", "show", "remove", "css", "prop"].forEach((k) => { api[k] = () => api; });
        api.find = () => wrap([]);
        api.text = () => "";
        api.val = () => "";
        api.scrollTop = () => 0;
        return api;
    };
    const $log = bucket(H.lines);
    const $toast = bucket(H.toasts);
    const $bar = bucket(H.bar);
    /* #log 身上的 data-filter 是筛选唯一的状态出口；把它挂到账本上，测试才量得到"现在筛着谁" */
    H.logAttrs = $log.attrs;
    /* $(document).on(...) 全部记账：筛选那排 chips 的委托就靠这份账把点击喂进去（合成 target，
       但处理函数与 renderLogFilter 全是产品代码本身——它写回的 #log 属性与 chips 串都真量） */
    const handlers = H.handlers;
    const $doc = new Proxy({}, {
        get: (t, k) => {
            if (k === "length") return 1;
            if (k === "on") return (type, sel, fn) => {
                handlers.push({ type, sel: typeof sel === "function" ? "*" : String(sel), fn: typeof sel === "function" ? sel : fn });
                return $doc;
            };
            if (k === "attr") return () => undefined;
            return () => $doc;
        },
    });
    const $noop = new Proxy(function () { }, {
        get: (t, k) => (k === "length" ? 0 : $noop),
        apply: () => $noop,
    });
    /* ---------- 借住那一格要量的是「谁在谁里面」：这几个节点建一张真搬的登记表 ---------- */
    const REG = H.reg = {};
    function mkApi(n) {
        const a = {
            length: 1, node: n,
            parent: () => {
                if (!n.parent) throw new Error(`${n.id} 没登记父节点，parent() 无从回答`);
                return n.parent.api;
            },
            /* append(节点) 真搬：从旧父的 kids 里摘掉、挂到新父下——搬一份还是搬真身，这里量得出来 */
            append: (x) => {
                if (x && x.node) {
                    const p = x.node.parent;
                    if (p) p.kids.splice(p.kids.indexOf(x.node), 1);
                    x.node.parent = n;
                    n.kids.push(x.node);
                } else n.html.push(String(x));
                return a;
            },
            addClass: (c) => { n.classes.add(c); return a; },
            removeClass: (c) => { n.classes.delete(c); return a; },
            hasClass: (c) => n.classes.has(c),
            toggleClass: (c, on) => { (on === undefined ? !n.classes.has(c) : !!on) ? n.classes.add(c) : n.classes.delete(c); return a; },
        };
        ["attr", "text", "css", "prop", "find", "children", "each", "on", "html", "empty"].forEach((k) => { a[k] = () => a; });
        return a;
    }
    function mk(id, inId) {
        const n = { id, kids: [], classes: new Set(), html: [], parent: null };
        REG[id] = n;
        n.api = mkApi(n);
        if (inId) { n.parent = REG[inId]; REG[inId].kids.push(n); }
        return n;
    }
    mk("#side-col"); mk("#player-stat-box", "#side-col"); mk("#log-box", "#side-col");
    mk("#stage-col"); mk("#hand-box", "#stage-col"); mk("#minimap-box", "#stage-col");
    mk("body");
    /* 窄屏那道闸的开关：产品代码只问 matches，测试就地翻它 */
    H.narrow = { matches: false, fires: [], addEventListener(type, fn) { if (type === "change") this.fires.push(fn); } };
    globalThis.matchMedia = () => H.narrow;
    const $ = (sel) => {
        if (sel === globalThis || (sel && sel.__isWindow)) {
            return { length: 1, width: () => 800, height: () => 600, on: () => $noop };
        }
        if (sel === document || (sel && sel.__doc)) return $doc;
        if (sel && sel.__el) return { length: 1, attr: (k) => sel.__el[k] };
        if (typeof sel !== "string") return $noop;
        const s = sel.trim();
        if (s === "#log") return $log;
        if (s === "#log-filter") return $bar;
        if (s === "#toast-layer") return $toast;
        if (REG[s]) return REG[s].api;
        if (s.charAt(0) === "<") { H.toasts.push(s); return $noop; }
        return $noop;
    };
    $.fn = {};
    globalThis.window = globalThis;
    globalThis.jQuery = $;
    globalThis.$ = $;
    globalThis.document = {
        __doc: true, hidden: false, visibilityState: "visible",
        getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
        addEventListener: () => {}, createElement: () => ({ style: {}, classList: { add() { }, remove() { } }, appendChild() { }, getContext: () => null }),
        body: { appendChild() { }, classList: { add() { }, remove() { } } },
    };
    globalThis.addEventListener = () => {};
    globalThis.requestAnimationFrame = () => 0;
    globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    ["../js/core/util.js", "../js/core/state.js", "../js/core/log.js", "../js/core/data.js",
        "../js/core/status.js", "../js/core/player.js", "../js/core/battle.js", "../js/save.js", "../js/ui.js",
    ].forEach((rel) => require(path.join(__dirname, rel)));
    /* data.js 只管取数，GAME.data 要等 json 落地；这里直接挂真数据，和 core.test 同一口径 */
    globalThis.GAME.data = require(path.join(__dirname, "../data.json"));
    globalThis.GAME.player = globalThis.GAME.player || { level: 1, exp: 0, hp: 50, hpMax: 50, mp: 10, mpMax: 10, atk: 5, def: 0, statuses: {} };
    return H;
}
const GameLog = require(path.join(__dirname, "../js/core/log.js")).GameLog;
before(() => mountUi());

/* ---------- ① 总线浅壳 ---------- */
test("scoped(cat) 把归属落到 entry.cat，显式 opts.cat 盖过模块默认", () => {
    GameLog.entries.length = 0;
    const shell = GameLog.scoped("battle");
    const e1 = shell.push("你发动反击！", "success");
    assert.strictEqual(e1.cat, "battle", "浅壳没把归属写进 entry");
    const e2 = shell.push("璃月的虚影出现", "purple", { cat: "story" });
    assert.strictEqual(e2.cat, "story", "同一条链里显式声明的归属被模块默认盖掉了");
    assert.strictEqual(GameLog.entries.length, 2, "浅壳代发没落到真总线");
    /* 浅壳只代发 push：entries/subscribe 仍归真总线，订阅者才不会挂两份 */
    assert.strictEqual(shell.subscribe, undefined, "浅壳多发了 subscribe");
});

/* ---------- ② 接线闸门 ---------- */
const CAT_KEYS = ["battle", "map", "story", "grow", "save", "system"];

function jsFiles(dir, out = []) {
    fs.readdirSync(path.join(__dirname, "..", dir), { withFileTypes: true }).forEach((d) => {
        const rel = `${dir}/${d.name}`;
        if (d.isDirectory()) jsFiles(rel, out);
        else if (d.name.endsWith(".js")) out.push(rel);
    });
    return out;
}

test("每个会写日志的文件都声明了归属，且没有一条 push 绕过浅壳", () => {
    const emitters = [];
    jsFiles("js").forEach((rel) => {
        const src = read(rel);
        if (!/GameLog\.push\(/.test(src)) return;
        emitters.push(rel);
        assert.ok(!/root\.GameLog\.push\(/.test(src),
            `${rel} 还在用 root.GameLog.push 直调：那条路不经过浅壳，日志会没脸`);
        const m = /root\.GameLog\.scoped\("([a-z]+)"\)/.exec(src);
        assert.ok(m, `${rel} 会写日志却没声明归属（顶端缺 root.GameLog.scoped("<key>")）`);
        assert.ok(CAT_KEYS.includes(m[1]), `${rel} 声明了图标表里没注册的归属："${m[1]}"`);
    });
    /* 来源清单钉死：新增一个会写日志的文件，得先在这里挂号，否则闸门会安静地少扫一个 */
    assert.deepStrictEqual(emitters.sort(), [
        "js/core/battle.js", "js/core/player.js", "js/core/status.js", "js/core/talisman.js",
        "js/main.js", "js/map/gamemap.js", "js/map/npctalk.js", "js/save.js", "js/ui.js",
    ].sort(), `写日志的文件清单变了：${emitters.join(" | ")}`);
});

test("图标表与全库声明双向对账：每张脸都有主，每个主都有脸", () => {
    const ui = read("js/ui.js");
    const block = /const LOG_CAT = \{([\s\S]*?)\n    \};/.exec(ui);
    assert.ok(block, "ui.js 里 LOG_CAT 的形状变了，这条闸门量不到东西");
    const table = {};
    block[1].split("\n").forEach((ln) => {
        const m = /^\s*([a-z]+): \{ ico: "(.+?)", name: "(.+?)" \}/.exec(ln);
        if (m) table[m[1]] = { ico: m[2], name: m[3] };
    });
    assert.deepStrictEqual(Object.keys(table).sort(), CAT_KEYS.slice().sort(), "图标表的 key 和闸门口径不一致");
    const declared = new Set();
    jsFiles("js").forEach((rel) => {
        const m = /root\.GameLog\.scoped\("([a-z]+)"\)/.exec(read(rel));
        if (m) declared.add(m[1]);
    });
    CAT_KEYS.forEach((k) => assert.ok(declared.has(k), `图标表挂着 ${k} 这张脸，却没有文件往这个归属写日志`));
    /* 每张脸都得落在 glyph 闸门允许的那一段：U+1FAE7 那颗泡上次就是这么被打回的 */
    Object.entries(table).forEach(([k, v]) => {
        const cp = v.ico.codePointAt(0);
        assert.ok(cp <= 0x1fa93, `${k} 的脸 ${v.ico} U+${cp.toString(16)} 超出字形池上限`);
        assert.ok(/[一-鿿]/.test(v.name), `${k} 的名字没写成中文：${v.name}`);
    });
});

/* ---------- ③ 渲染 oracle ---------- */
const ICO = { battle: "⚔️", map: "🗺️", story: "💬", grow: "📈", save: "💾", system: "⚙️" };

test("日志行左端真渲染出分类脸：六档各一行，脸、data-cat、时间、正文一样不缺", () => {
    const { lines } = mountUi();
    lines.length = 0;
    CAT_KEYS.forEach((k) => GameLog.scoped(k).push(`一行 ${k} 的日志`, "info"));
    assert.strictEqual(lines.length, 6, "六条日志没渲染出六行");
    /* prepend：最新在最上面，所以 lines[0] 是最后 push 的 system */
    CAT_KEYS.slice().reverse().forEach((k, i) => {
        const html = lines[i];
        assert.ok(/^<div class="log-line text-/.test(html), `第 ${i} 行不是日志行的形状（.log-line 是筛选选择器抓的那一层，丢了它筛选就落空）：${html}`);
        assert.ok(html.includes(`data-cat="${k}"`), `第 ${i} 行没有 ${k} 的归属标记：${html}`);
        assert.ok(html.includes(`class="log-cat"`), `第 ${i} 行的脸没挂 .log-cat，CSS 管不到它`);
        assert.ok(html.includes(`>${ICO[k]}</span>`), `第 ${i} 行左栏的脸不对（应为 ${ICO[k]}）：${html}`);
        assert.ok(/\[\d{1,2}:\d{2}/.test(html), `时间戳被图标挤掉了：${html}`);
        assert.ok(html.endsWith(`一行 ${k} 的日志</div>`), `正文没落在行尾：${html}`);
    });
});

test("认不出的归属落到默认档，不再是没脸的一行字", () => {
    const { lines } = mountUi();
    lines.length = 0;
    GameLog.push("没走浅壳的一条", "info");
    assert.strictEqual(lines.length, 1, "裸 push 的日志根本没渲染");
    assert.ok(/data-cat="system">/.test(lines[0]), `默认档没兜住归属：${lines[0]}`);
    assert.ok(/>⚙️<\/span>/.test(lines[0]), `默认档没兜住那张脸：${lines[0]}`);
    GameLog.push("声明了没注册归属的一条", "info", { cat: "audio" });
    assert.ok(/data-cat="system">/.test(lines[1]), `没注册的归属不该露出原样：${lines[1]}`);
    assert.ok(/>⚙️<\/span>/.test(lines[1]), `没注册的归属没落到默认那张脸：${lines[1]}`);
});

test("图标列不吞掉正文的转义，也不抢占 toast 层", () => {
    const { lines, toasts } = mountUi();
    lines.length = 0; toasts.length = 0;
    GameLog.scoped("battle").push('<img src=x onerror=alert(1)>', "danger");
    assert.strictEqual(lines.length, 1);
    assert.ok(!/<img src=x/.test(lines[0]), `正文没转义：${lines[0]}`);
    assert.ok(/&lt;img/.test(lines[0]), `正文被当字面量吞了：转义后该是 &lt;img，实收 ${lines[0]}`);
    assert.strictEqual(toasts.length, 0, "没带 toast 标记的日志不该进 toast 层");
    GameLog.scoped("system").push("请先选择一张手牌", "warning", { toast: true });
    assert.ok(toasts.some((t) => /请先选择一张手牌/.test(t)), "加了图标列之后，拒绝类不再跳 toast");
});

test("正文里的 **强调** 印成粗体，星号不许漏给玩家，转义照旧在前", () => {
    const { lines } = mountUi();
    lines.length = 0;
    GameLog.scoped("map").push("它们几时摸黑走丢过？**雾不是天，是冲着北边来的那一位封的**，本地的活物一个都碍不着。", "info");
    assert.strictEqual(lines.length, 1, "这条日志没渲染出来");
    assert.ok(!lines[0].includes("**"), `星号原样漏进了日志：${lines[0]}`);
    assert.ok(lines[0].includes("<b>雾不是天，是冲着北边来的那一位封的</b>"), `强调没印成粗体：${lines[0]}`);
    /* 替换发生在转义之后：强调里塞标签也只该是一段字，不能借粗体开出一枚真标签 */
    GameLog.scoped("map").push("**<img src=x onerror=alert(1)>**", "info");
    assert.ok(!/<img src=x/.test(lines[0]), `强调里的标签没被转义：${lines[0]}`);
    assert.ok(/<b>&lt;img src=x onerror=alert\(1\)&gt;<\/b>/.test(lines[0]), `强调与转义的先后错了：${lines[0]}`);
});

test("真实模块的日志各自落到自己的归属（grow / battle / save）", () => {
    mountUi();
    GameLog.entries.length = 0;
    globalThis.gainExp(7);
    const exp = GameLog.entries.find((e) => /获得经验/.test(e.msg));
    assert.ok(exp, "gainExp 没写日志，这条判据在量空气");
    assert.strictEqual(exp.cat, "grow", `经验这条没归到成长：${JSON.stringify(exp)}`);

    GameLog.entries.length = 0;
    globalThis.GameStatus.applyStatus({ hp: 10, hpMax: 10, name: "甲", statuses: {} }, "atkUp", 2);
    const st = GameLog.entries.find((e) => /获得状态/.test(e.msg));
    assert.ok(st, "applyStatus 没写日志");
    assert.strictEqual(st.cat, "battle", `状态这条没归到战斗：${JSON.stringify(st)}`);

    GameLog.entries.length = 0;
    /* saveGame 在无存档上下文的桩里会静默早退，换槽那条拒绝是当场必写的：拿它当"存档层真在写日志"的证据 */
    globalThis.GAME.battleActive = true;
    try { globalThis.GameSave.switchSlot(2); } finally { globalThis.GAME.battleActive = false; }
    const sv = GameLog.entries.find((e) => /不能换存档/.test(e.msg));
    assert.ok(sv, "switchSlot 没写日志，这条判据在量空气");
    assert.strictEqual(sv.cat, "save", `存档这条没归到存档：${JSON.stringify(sv)}`);
    /* 地图（gamemap.js 66 条）与剧情（npctalk.js 4 条）在本测试里不真跑：地图要一整套 Canvas 状态。
       它们的归属由上面那条全库闸门逐文件判——静态全覆盖，比各抽一条路径更严。 */
});

test("脸有 CSS 管着，且规则挂在 .battle-log 之下（全屏深色才盖得到）", () => {
    const css = read("styles.css");
    const rule = /\.battle-log \.log-cat\s*\{([^}]*)\}/.exec(css);
    assert.ok(rule, "styles.css 里没有 .battle-log .log-cat：图标会按正文字号裸奔");
    assert.ok(/display:\s*inline-block/.test(rule[1]), "图标不定宽就不成列");
    assert.ok(/width:\s*[\d.]+em/.test(rule[1]), "缺定宽：各档脸宽度不同，正文左边缘会参差");
    assert.ok(/font-size:\s*1[01]px/.test(rule[1]), "字号没压在正文（13px）以下，两张脸会平级");
    assert.ok(/opacity:\s*0?\.\d+/.test(rule[1]), "没降不透明度，左栏会比正文更抢眼");
    const html = read("index.html");
    assert.ok(/id="log" class="battle-log"/.test(html), "#log 的类不叫 battle-log，那条规则选不中");
    /* 图例里要说清每张脸是谁——悬停提示在手机上是哑的 */
    assert.ok(/⚔️ 战斗 · 🗺️ 地图 · 💬 剧情 · 📈 成长 · 💾 存档 · ⚙️ 系统/.test(html), "帮助图例没交代日志左栏这六张脸");
});

/* ---------- ④ 筛选：顶上那排 chips ---------- */
const CAT_NAME = { battle: "战斗", map: "地图", story: "剧情", grow: "成长", save: "存档", system: "系统" };
const chipsHtml = () => mountUi().bar.join("");
const count = (s, re) => (s.match(re) || []).length;

test("chips 由 LOG_CAT 现生成：全部 + 六档，顺序一致、只亮一枚", () => {
    const { logAttrs } = mountUi();
    const bar = chipsHtml();
    assert.ok(bar.length, "#log-filter 是空的——ui.js 载入时没渲染这排按钮");
    const keys = [...bar.matchAll(/data-f="([a-z]+)"/g)].map((m) => m[1]);
    assert.deepStrictEqual(keys, ["all"].concat(CAT_KEYS), "chips 的顺序或档位与图标表不一致（应当是 LOG_CAT 现生成，不是另写一遍）");
    assert.strictEqual(count(bar, /class="log-chip/g), 7, "按钮数不是「全部 + 六档」");
    CAT_KEYS.forEach((k) => assert.ok(bar.includes(`${ICO[k]} ${CAT_NAME[k]}`), `${k} 的 chip 没把脸和名字带上：${bar}`));
    assert.strictEqual(count(bar, /log-chip is-on/g), 1, "亮着的不止一枚——单选漏闸");
    assert.strictEqual(count(bar, /aria-pressed="true"/g), 1, "aria-pressed 与 is-on 不同步：读屏软件会以为同时筛着两家");
    assert.ok(/class="log-chip is-on" data-f="all"/.test(bar), "默认档该是「全部」（不筛＝现状不变）");
    assert.strictEqual(logAttrs["data-filter"], "all", "#log 的 data-filter 没跟着 chips 走：CSS 那六条选择器抓的是空气");
});

test("点一档只看那一档：状态落到 #log、脸换过去、话也说一句；再点「全部」放回", () => {
    const { lines, toasts, logAttrs } = mountUi();
    const click = H.handlers.find((h) => h.sel === ".log-chip" && h.type === "click");
    assert.ok(click, "ui.js 没把 .log-chip 的委托挂上 document——这排按钮点了没反应");
    /* 合成 target（真 jQuery 会把 this 换成被点的 <button>）；处理函数与 renderLogFilter 全是产品代码 */
    const tap = (f) => click.fn.call({ __el: { "data-f": f } });

    toasts.length = 0;
    tap("map");
    assert.strictEqual(logAttrs["data-filter"], "map", "点了地图，#log 的 data-filter 没变");
    assert.strictEqual(count(chipsHtml(), /class="log-chip is-on"/g), 1, "点完档之后亮着的不止一枚：单选没关掉上一枚");
    assert.ok(/class="log-chip is-on" data-f="map"/.test(chipsHtml()), `亮着的脸没换到地图：${chipsHtml()}`);
    assert.ok(toasts.some((t) => /只看 🗺️ 地图/.test(t)), "筛完没在面板外说清「现在只看谁」");
    assert.ok(toasts.some((t) => /只看 🗺️ 地图[^\n]*点「全部」放回/.test(t)), "筛完那句没交代怎么放回");

    /* 筛着的时候新行照旧进账本：筛选只是视图，一条日志都不该因此丢掉 */
    lines.length = 0;
    GameLog.scoped("battle").push("筛着地图时来的一条战斗日志", "info");
    assert.strictEqual(lines.length, 1, "筛住某档后新日志不再写进 #log：那就不是视图开关，是丢数据");
    assert.ok(/data-cat="battle"/.test(lines[0]), "筛着时新行的归属标记丢了");
    assert.strictEqual(logAttrs["data-filter"], "map", "落新行时把筛选状态重置了");

    toasts.length = 0;
    /* 哨兵：$bar.html() 会清空数组重写，所以只要 no-op 分支还调了 renderLogFilter，这枚就没了 */
    H.bar.push("«哨兵»");
    tap("map");
    assert.ok(H.bar.includes("«哨兵»"), "重复点当前档仍在重排整排 chips");
    assert.strictEqual(toasts.length, 0, "重复点当前档不该再刷一条提示");

    toasts.length = 0;
    tap("all");
    assert.strictEqual(logAttrs["data-filter"], "all", "点「全部」没放回");
    const back = toasts.find((t) => /全放出来/.test(t)) || "";
    assert.ok(back, "回到全览没给一句反馈");
    /* 档数从 LOG_CAT 现取，不写死：加第七档时这句自动跟上，写死的会露出"六家" */
    assert.ok(back.includes(`${CAT_KEYS.length} 家的字一起刷`), `放回全览那句里的档数对不上图标表：${back}`);
});

/* ---------- ⑤ 接缝：CSS 筛的那一层，必须就是渲染时挂 data-cat 的那一层 ---------- */
/* 2026-10-19 浏览器实测抓出来的真 bug：data-cat 原本挂在外层 div 里的 <span class="log-cat"> 上，
   而 styles.css 那六条筛的是 `#log > .log-line:not([data-cat=…])`。于是点「🗺️ 地图」= 全部行都不匹配
   = 13 行一起隐，面板当场空白。上面 ①②③④ 十四轮断言全绿，一层量「渲染串里有这个属性」，
   一层量「CSS 里有这条选择器」，谁都没量它俩指的是不是同一个元素——这条闸门就是补那一刀的。 */
test("接缝闸门：CSS 筛的那一层，就是渲染时挂 data-cat 的那一层", () => {
    const css = read("styles.css");
    const { lines } = mountUi();
    CAT_KEYS.forEach((k) => {
        const sel = new RegExp(`#log\\[data-filter="${k}"\\]\\s*>\\s*\\.([a-z-]+):not\\(\\[data-cat="${k}"\\]\\)`).exec(css);
        assert.ok(sel, `CSS 里筛 ${k} 的那条不是「#log > .某层:not([data-cat])」这个形状，接缝没法对账`);
        const targetCls = sel[1];
        lines.length = 0;
        GameLog.scoped(k).push(`接缝对账 ${k}`, "info");
        assert.strictEqual(lines.length, 1, `${k} 的一条没渲染出来`);
        const outer = /^<(\w+)([^>]*)>/.exec(lines[0]);
        assert.ok(outer, "渲染出来的行不是「<标签 属性>」开头，这条量不到东西");
        assert.ok(new RegExp(`data-cat="${k}"`).test(outer[2]),
            `${k} 的归属挂到了里层（外层 <${outer[1]}${outer[2]}> 上没有 data-cat）：CSS 筛的是外层那一层，会一行都不剩`);
        const clsIn = (/class="([^"]*)"/.exec(outer[2]) || [, ""])[1].split(/\s+/);
        assert.ok(clsIn.includes(targetCls), `CSS 筛 .${targetCls}，渲染的外层却是 ${clsIn.join(".")}：两边选不到同一个元素`);
        assert.strictEqual((lines[0].match(/data-cat=/g) || []).length, 1,
            `一行里出现两个 data-cat（${lines[0]}）：里外都挂＝筛的是外层、里层那份是死的`);
    });
});

test("换行的正文不许滑到脸底下（等量负缩进）", () => {
    const css = read("styles.css");
    const face = /\.battle-log \.log-cat\s*\{([^}]*)\}/.exec(css);
    assert.ok(face, "脸那条规则没了");
    const w = Number(/width:\s*([\d.]+)em/.exec(face[1])[1]) * Number(/font-size:\s*([\d.]+)px/.exec(face[1])[1])
        + Number(/margin-right:\s*([\d.]+)px/.exec(face[1])[1]);
    const hang = /\.battle-log \.log-line\s*\{([^}]*)\}/.exec(css);
    assert.ok(hang, "没有 .battle-log .log-line 那条：日志一折行，后半句就顶到脸底下去（实测 38 vs 58.7）");
    const pad = /padding-left:\s*([\d.]+)px/.exec(hang[1]);
    const ind = /text-indent:\s*-([\d.]+)px/.exec(hang[1]);
    assert.ok(pad && ind, `负缩进那对没写全：${hang[1]}`);
    assert.strictEqual(Number(pad[1]), Number(ind[1]), "垫的宽与拉回的缩进不等量：首行会横移");
    assert.ok(Number(pad[1]) >= w, `缩进 ${pad[1]}px 盖不住脸占的 ${w.toFixed(1)}px，折行仍压在脸底下`);
});

test("筛选的六条 display:none 规则、chips 样式、挂载点与图例承诺都在位", () => {
    const css = read("styles.css");
    const html = read("index.html");
    CAT_KEYS.forEach((k) => {
        assert.ok(css.includes(`#log[data-filter="${k}"] > .log-line:not([data-cat="${k}"])`),
            `缺 ${k} 那条收起规则：这一档筛了等于没筛`);
    });
    assert.strictEqual(count(css, /#log\[data-filter="/g), 6, "筛选规则数与档位数不一致（多一条＝凭空多一档，少一条＝有一档筛不动）");
    /* 末端那条（system）才连着 { display: none }：battle 与它之间隔着五条选择器，锚 battle 量不到声明块 */
    const decl = /#log\[data-filter="system"\][^{]*\{([^}]*)\}/.exec(css);
    assert.ok(decl, "六条选择器没并成一条规则块");
    assert.ok(/display:\s*none/.test(decl[1]), `规则块里没写 display: none：${decl[1]}`);
    const filter = /\.log-filter\s*\{([^}]*)\}/.exec(css);
    assert.ok(filter && /flex:\s*none/.test(filter[1]), "缺 flex: none：全屏态 #log-box 是列弹性盒，这排会被压扁");
    assert.ok(/\.log-chip\s*\{[^}]*border-radius:\s*999px/.test(css), "chips 没做成胶囊形");
    assert.ok(/\.log-chip\.is-on\s*\{[^}]*background:\s*#1b1815/.test(css), "亮着的 chip 没有实心反色，状态看不出来");
    assert.ok(/body\.stage-fs \.log-chip\.is-on\s*\{[^}]*background:\s*#ece3d1/.test(css), "全屏深色态没换配色：亮着的会是一块黑斑");
    assert.ok(/id="log-box"[\s\S]{0,160}id="log-filter"[\s\S]{0,80}id="log"/.test(html), "chips 没挂在日志框顶上（在框外就成了另一件东西）");
    assert.ok(/点一下＝只看那一类/.test(html) && /点「全部」放回/.test(html), "帮助没交代这排按钮怎么筛、怎么放回");
    /* 上一轮这两句被判成 AI 味（替玩家担心他没提过的事 + 解释我的实现选择）；
       删掉了就锁住，别让它们顺着下次改文案爬回来 */
    assert.ok(!/视图开关|一条日志都不会因此丢掉|不按措辞猜/.test(html), "被删掉的安抚句和自辩句又回到了帮助里");
    ["临场感", "收进抽屉", "其余五家"].forEach((w) => assert.ok(!read("js/ui.js").includes(w),
        `"${w}" 又回到 toast 文案里：前者评判玩家刚点的按钮，后两处给界面编了个不存在的物件、还写死了档数`));
});

/* ---------- ⑥ 没开战时：日志借住「🖐️ 手牌区」那一格 ---------- */
/* 判据全部落在「谁在谁里面」这个真搬的账上：只断 JS 调用过 append 是量不到的——
   搬一份、搬错地方、搬回来时类名忘了摘，三种错法都能骗过调用记录。 */
const kidsOf = (sel) => mountUi().reg[sel].kids.map((k) => k.id);
const docked = () => mountUi().reg["#hand-box"].classes.has("log-docked");
function view(o) {
    const h = mountUi();
    h.narrow.matches = !!o.narrow;
    globalThis.document.fullscreenElement = o.fs ? true : undefined;
    globalThis.GAME.battleActive = !!o.battle;
    globalThis.GameMap = {
        enabled: () => !!o.map, isMapVisible: () => !!o.map,
        show: () => {}, hide: () => {}, resize: () => {}, updateHud: () => {},
    };
    globalThis.GameViews.sync();
    return h;
}
const home = () => view({ map: false, narrow: false });   /* 每趟从「没借住」起步 */

test("地图态：日志整块搬进手牌那一格，借住期间仍照常落字", () => {
    home();
    view({ map: true, narrow: true });
    assert.deepStrictEqual(kidsOf("#hand-box"), ["#log-box"], "地图态下 #log-box 没搬进 #hand-box：那一格还是空的");
    assert.deepStrictEqual(kidsOf("#side-col"), ["#player-stat-box"], "搬走之后左栏还留着第二份日志（那是复制不是借住）");
    assert.ok(docked(), "搬进去了却没挂类名：CSS 不知道这一格改装了，手牌不会让位");
    const { lines } = mountUi();
    lines.length = 0;
    GameLog.scoped("map").push("借住期间写的一条", "info");
    assert.strictEqual(lines.length, 1, "搬了真身之后订阅者不再往 #log 写：日志住着手边却一个字不出");
    assert.ok(/data-cat="map"/.test(lines[0]), "借住期间新行丢了归属：顶上那排筛选在这一格里落空");
});

test("开战那一趟：原路搬回左栏、类名摘掉，手牌回到那一格", () => {
    home();
    view({ map: true, narrow: true });
    view({ map: true, narrow: true, battle: true });
    assert.deepStrictEqual(kidsOf("#side-col"), ["#player-stat-box", "#log-box"],
        "搬回没回到原位：左栏里它原本就排在属性面板之后");
    assert.deepStrictEqual(kidsOf("#hand-box"), [], "开战了日志还住在手牌格里");
    assert.ok(!docked(), "类名忘了摘：CSS 会继续收着 #hand-cards，开战就没牌可出");
});

test("两道闸：宽屏不搬、全屏态不搬（那边日志本来就同屏看得见）", () => {
    home();
    view({ map: true, narrow: false });
    assert.deepStrictEqual(kidsOf("#hand-box"), [], "宽屏也搬：左栏本来同屏可见，搬走等于在那边开一个新空洞");
    view({ map: true, narrow: true, fs: true });
    assert.deepStrictEqual(kidsOf("#hand-box"), [], "全屏态也搬：那时日志浮在地图右上角，塞进格子里反而压住地图");
    assert.ok(!docked(), "闸拦住了节点却没摘类名：那一格挂着改装的牌子却空着");
});

test("🗺️ 关掉的纯战斗视图、没开战：那一格同样是死的，日志照样借住", () => {
    home();
    view({ map: false, narrow: true });
    assert.deepStrictEqual(kidsOf("#hand-box"), ["#log-box"],
        "地图关掉后那一格又只剩「没有手牌」：舞台那时只挂一句当前没有敌人，这一格同样是空跑的");
    view({ map: false, narrow: true, battle: true });
    assert.deepStrictEqual(kidsOf("#side-col"), ["#player-stat-box", "#log-box"], "纯战斗视图里开战了日志还不搬走");
    assert.ok(!docked(), "搬回了但类名还挂着：纯战斗视图里开打会看不见手牌");
});

test("来回切五趟只有一份日志节点，跨线监听也只挂一条", () => {
    const h = home();
    for (let i = 0; i < 5; i++) view({ map: true, narrow: true, battle: i % 2 === 0 });
    const inHand = kidsOf("#hand-box").filter((k) => k === "#log-box").length;
    const inSide = kidsOf("#side-col").filter((k) => k === "#log-box").length;
    assert.strictEqual(inHand + inSide, 1, `五趟之后日志节点不止一份（手牌格 ${inHand} + 左栏 ${inSide}）`);
    assert.strictEqual(h.narrow.fires.length, 1, "跨线监听重复挂：转一次屏 sync 要跑好几遍");
});

test("跨过 992 那道线（转屏、拖窗、分屏）会重算摆法", () => {
    const h = home();
    view({ map: true, narrow: true });
    assert.deepStrictEqual(kidsOf("#hand-box"), ["#log-box"], "起步就没借住，这条在量空气");
    h.narrow.matches = false;
    h.narrow.fires.forEach((fn) => fn());
    assert.deepStrictEqual(kidsOf("#side-col"), ["#player-stat-box", "#log-box"],
        "拖宽了窗口日志还住在手牌格里：跨线通知没接到 sync 上");
});

test("接缝闸门：JS 挂的那个类名，就是 CSS 收手牌、抹外壳用的那个类名", () => {
    const ui = read("js/ui.js");
    const css = read("styles.css");
    const fn = /function dockLog\([\s\S]*?\n    \}/.exec(ui);
    assert.ok(fn, "dockLog 的形状变了（不再是 function dockLog(...) { … }），这条闸门量不到东西");
    const cls = (/addClass\("([a-z-]+)"\)/.exec(fn[0]) || [])[1];
    assert.ok(cls, "dockLog 没往 #hand-box 挂类名：CSS 无从知道这一格改装了");
    assert.ok(fn[0].includes(`removeClass("${cls}")`), `摘掉的不是同一个类名（挂 ${cls}）：搬回之后那一格永远收不起手牌`);
    const hide = new RegExp(`#hand-box\\.${cls} > #hand-cards\\s*\\{([^}]*)\\}`).exec(css);
    assert.ok(hide && /display:\s*none/.test(hide[1]),
        `CSS 里没有「挂 ${cls} 时收起 #hand-cards」：那句「没有手牌」连同它 150~196px 的死白会跟日志叠在一格里`);
    const flat = new RegExp(`#hand-box\\.${cls} #log-box\\s*\\{([^}]*)\\}`).exec(css);
    assert.ok(flat && /background:\s*none/.test(flat[1]) && /border:\s*0/.test(flat[1]),
        "借住的日志没抹掉 .stat-box 那层壳：卡里套一张卡");
});
