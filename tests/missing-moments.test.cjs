/* =========================================================
 * missing-moments.test.cjs — plans/009「缺失的时刻」五个一次性入场的守卫
 *
 * 覆盖：
 *  [A1] 真龙·龙王登场仪式（金闪 + 硬震，账本键＝敌人实例本身，一场只演一次）
 *  [A2] ⚙️ 设置 / 🧭 跳章 / ⚔️ 伤害预估 三块浮窗的入场（d-none 元素上的 @keyframes）
 *  [A3] 结局也是一幕：结算面板的幕名复用 chapterIn、正文延后一档
 *  [A4] 战后三选一的「发牌」错峰（--i 序号 × 45ms）
 *  [A5] 📐 收起状态区的折叠过渡（.fs-folding 两步走 + 三态叠加时小地图不许被顶回来）
 *
 * 口径与全站一致：CSS 那侧读 styles.css / index.html 的原文来量（动效是文本＋层叠的账，跑不起来的东西没什么可跑）；
 * JS 那侧一律把 js/ui.js 的真源码抠出来用 new Function 真跑，断的是「真代码跑出来的类与记录」——
 * 取样器逐字符扫、字符串与注释之外才计花括号深浅，手法照 tests/reduce-motion.test.cjs 的 syncReduceMotion 那一档。
 * 把实现抄进测试的那一份改了不会有人红，所以这里一个字都不抄。
 *
 * 运行：node --test tests/missing-moments.test.cjs（或仓库根 node --test 全量）
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const CSS = read("styles.css");
const UI = read("js/ui.js");
const HTML = read("index.html");
const MAP = read("js/map/gamemap.js");

/* ---------- 取样器：字符串与注释之外才计深浅 ---------- */
function balancedEnd(src, at) {
    let depth = 0, inStr = null, inLine = false, inBlock = false;
    for (let i = at; i < src.length; i++) {
        const c = src[i], n = src[i + 1];
        if (inLine) { if (c === "\n") inLine = false; continue; }
        if (inBlock) { if (c === "*" && n === "/") { inBlock = false; i++; } continue; }
        if (inStr) { if (c === "\\") i++; else if (c === inStr) inStr = null; continue; }
        if (c === "/" && n === "/") { inLine = true; i++; continue; }
        if (c === "/" && n === "*") { inBlock = true; i++; continue; }
        if (c === '"' || c === "'" || c === "`") { inStr = c; continue; }
        if (c === "{") depth++;
        else if (c === "}") { depth--; if (depth === 0) return i + 1; }
    }
    return -1;
}
/* 从 marker 起取一条完整语句／一个完整函数（语句尾部那半个 ");" 也带上，抠出来才能直接 eval） */
function take(src, marker, label) {
    const at = src.indexOf(marker);
    assert.ok(at > 0, `取不到${label}（源码里的锚点「${marker}」没了）：取样器失效，判据在量空气`);
    const end = balancedEnd(src, at);
    assert.ok(end > at, `${label} 的花括号没配平：抠出来的片段不完整，判据在量空气`);
    return src.slice(at, src.startsWith(");", end) ? end + 2 : end);
}
/* 函数体边界：从声明处到下一个顶格 function（这一段里的注释与内层箭头都不会截断它） */
function uiRegion(marker) {
    const at = UI.indexOf(marker);
    assert.ok(at > 0, `js/ui.js 里找不到 ${marker}：判据失效`);
    const next = UI.indexOf("\n    function ", at + marker.length);
    assert.ok(next > at, `${marker} 之后找不到下一个顶格函数：这一段的边界取不到`);
    return UI.slice(at, next);
}
const lineWith = (text) => {
    const at = UI.indexOf(text);
    assert.ok(at > 0, `js/ui.js 里找不到这一行「${text}」：判据失效`);
    return text;
};

/* ---------- CSS 侧取样：按「选择器 + 这行里得有的那句声明」取一条规则原文 ---------- */
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function ruleFor(selector, needle, label) {
    const hits = CSS.match(new RegExp(esc(selector) + "\\s*\\{[^}]*\\}", "g")) || [];
    const mine = hits.filter((r) => r.includes(needle));
    assert.strictEqual(mine.length, 1,
        `${label}：按选择器「${selector}」+「${needle}」应当恰好命中 1 条规则，实际命中 ${mine.length} 条（同选择器的规则串味了或这条没了）`);
    return mine[0];
}
function keyframes(name) {
    const at = CSS.indexOf("@keyframes " + name);
    assert.ok(at >= 0, `styles.css 里没有 @keyframes ${name}：那条一次性入场的本体不见了`);
    const end = balancedEnd(CSS, at);
    assert.ok(end > at, `@keyframes ${name} 的花括号没配平`);
    return CSS.slice(at, end);
}
/* index.html 里那颗元素自己的起始标签（动效元素＝真在 DOM 里的那颗，不是测试自己想象出来的 id） */
function tagOf(id) {
    const at = HTML.indexOf('id="' + id + '"');
    assert.ok(at > 0, `index.html 里没有 id="${id}"：CSS 把动画挂在了一颗不存在的元素上`);
    return HTML.slice(HTML.lastIndexOf("<", at), HTML.indexOf(">", at));
}

/* =========================================================
 * A1 · 真龙登场
 * ========================================================= */
const SRC = {
    weak: lineWith("const transformCeremonySeen = new WeakSet();"),
    rmOn: take(UI, "function rmOn()"),
    fxDur: take(UI, "function fxDur("),
    fxMs: "const fxMsCache = {};\n" + take(UI, "function fxMs("),
    shake: "let shakeTimer = 0, shakeRank = 0;\n" + take(UI, "function screenShake("),
    gate: lineWith("const ceremonyFx = uiOpts.skillFx !== false && !rmOn();"),
    loop: take(UI, "GAME.enemies.forEach((e) => {"),
};

/* 真跑一次 refreshEnemyUI 里那段仪式：GAME / uiOpts / GameFx / DOM 全是要什么的极简桩。
   state.rm 是可翻的（同一条 WeakSet 下先减动效跑一拍、再关掉减动效跑一拍，才能证明「闸只挡画面、不挡记账」） */
function ceremonyWorld(opt) {
    const o = opt || {};
    const state = { rm: !!o.rm };
    const cls = new Set();
    const shakeBox = {
        offsetWidth: 1,
        classList: {
            add: (...cs) => cs.forEach((c) => cls.add(c)),
            remove: (...cs) => cs.forEach((c) => cls.delete(c)),
            contains: (c) => cls.has(c),
        },
    };
    const doc = { documentElement: null, querySelector: (s) => (s === ".game-container" ? shakeBox : null) };
    const flashes = [];
    const timers = [];
    const root = { GameFx: { flashScreen: (color, ms) => flashes.push({ color, ms }) } };
    const GAME = { enemies: [], battleSpeed: 1 };
    const uiOpts = { skillFx: o.skillFx !== false };
    const run = new Function("GAME", "uiOpts", "root", "document", "setTimeout", "clearTimeout",
        `${SRC.weak}\n${SRC.rmOn}\n${SRC.fxDur}\n${SRC.fxMs}\n${SRC.shake}\nreturn function ceremony() {\n${SRC.gate}\n${SRC.loop}\n};`);
    const fn = run(GAME, uiOpts, root, doc,
        (cb, ms) => { timers.push({ cb, ms }); return timers.length; },
        (id) => { if (id) timers[id - 1].cancelled = true; });
    const syncDom = () => {
        doc.documentElement = state.rm
            ? { classList: { contains: (c) => c === "reduce-motion" || c === "reduce-motion-os" } }
            : { classList: { contains: () => false } };
    };
    syncDom();
    return {
        GAME, uiOpts, state, cls, flashes, timers,
        fire() { syncDom(); fn(); },
        pending: () => timers.filter((t) => !t.cancelled),
    };
}
const dragon = () => ({ id: "dragon_king", _instanceId: "dragon_king#1", name: "龙王", _transformed: true });

test("A1 · 真龙登场＝一次金闪 + 一次硬震，而且一只只演一次（真跑 js/ui.js 里那段）", () => {
    const w = ceremonyWorld();
    const one = dragon();
    w.GAME.enemies = [one];
    w.fire();
    assert.strictEqual(w.flashes.length, 1, `真龙登场没把那一记金闪打出来（flashScreen 记了 ${w.flashes.length} 笔）：仪式只剩半件`);
    assert.strictEqual(w.flashes[0].color, "#fde047", `金闪的颜色不是 #fde047 而是 ${w.flashes[0].color}：那是与胜利/升级同一支金，换成别的就成了别的演出的账`);
    assert.strictEqual(w.flashes[0].ms, 700, `金闪毫秒不是 fxDur(700) 在一倍速下的读数而是 ${w.flashes[0].ms}：毫秒数被写死了，倍速不跟`);
    assert.strictEqual(w.cls.has("fx-shake-hard"), true, "登场没有硬震：.game-container 上没挂 fx-shake-hard");
    const t = w.pending().pop();
    assert.ok(t, "硬震没排摘类定时器：类会永久留在 .game-container 上，之后每次布局都还在抖");
    assert.strictEqual(t.ms, 320, `硬震摘类读的是 ${t.ms}ms：它必须与暴击那记、战败那记走同一个 fxMs("shakeHard", 320)，写第二个常数＝三处抖得不一样长`);
    /* 同一只敌人再刷一拍（敌人卡每次 flush 整块重建，这是仪式必须寄存在实例上的理由） */
    w.cls.clear();                        /* 模拟上面那枚定时器到点摘类 */
    w.fire();
    w.fire();
    assert.strictEqual(w.flashes.length, 1, "同一只真龙刷第二拍又闪了一次：账本没记上（WeakSet 的键被换成了每次重建都变的值）");
    assert.strictEqual(w.cls.has("fx-shake-hard"), false, "同一只真龙的第二拍又震了一次：一场战斗里仪式演了三遍");
    /* 换一只——连 _instanceId 那个「组内序号串」都一模一样——必须再演：键是对象身份，不是那个跨场次会重的串 */
    const two = dragon();
    w.GAME.enemies = [two];
    w.fire();
    assert.strictEqual(w.flashes.length, 2, "下一场战斗的同一只龙王听不到仪式：账本键用成了 e._instanceId / e.id 那类跨场次重复的值");
    assert.strictEqual(w.cls.has("fx-shake-hard"), true, "换一只真龙没再震：上面那条金闪只是巧合过的");
    /* 没变身的敌人一概不进账 */
    const w2 = ceremonyWorld();
    w2.GAME.enemies = [{ id: "rat_normal", name: "灰鼠" }];
    w2.fire();
    assert.strictEqual(w2.flashes.length, 0, "普通敌人也走了登场仪式：🐀 出场就爆闪一下，那是滥用");
    w2.GAME.enemies = [dragon()];
    w2.fire();
    assert.strictEqual(w2.flashes.length, 1, "上一拍没变身的敌人把后来的真龙也记进账了：记账的条件不是 _transformed");
});

test("A1 的闸：减动效与「技能特效」关掉时只记账、不出画（记了账就不会补演）", () => {
    /* 闸 1：♿ 减动效——Canvas 那层全屏闪与 .game-container 的震屏都不吃 styles.css 那张表，只能在 JS 侧拦 */
    const w = ceremonyWorld({ rm: true });
    const one = dragon();
    w.GAME.enemies = [one];
    w.fire();
    assert.strictEqual(w.flashes.length, 0, "♿ 减动效下仍然打出了一记全屏金闪：对光敏玩家就是爆闪，整张减动效表的意思被这一下抹掉了");
    assert.strictEqual(w.cls.has("fx-shake-hard"), false, "♿ 减动效下仍然震了屏：这一记不在那张表的管辖区内，只能由 rmOn() 拦");
    /* 闸只挡画面、不挡记账：开关翻回来再刷一拍，绝不能补演（补演＝同一场演两遍） */
    w.state.rm = false;
    w.fire();
    assert.strictEqual(w.flashes.length, 0, "减动效下先记了账、开关翻回来后又补演一次：这一场的仪式变成两遍");
    assert.strictEqual(w.cls.has("fx-shake-hard"), false, "同上：补演那一遍还带一次硬震");

    /* 闸 2：🎛️「技能特效」关掉——登场特效也是特效 */
    const w2 = ceremonyWorld({ skillFx: false });
    const two = dragon();
    w2.GAME.enemies = [two];
    w2.fire();
    assert.strictEqual(w2.flashes.length, 0, "🎛️ 技能特效关掉时仍然打了金闪：那个开关说的是「不要特效」");
    assert.strictEqual(w2.cls.has("fx-shake-hard"), false, "🎛️ 技能特效关掉时仍然演了登场硬震：同一个开关的两条腿，不该只拦一条");
    w2.uiOpts.skillFx = true;
    w2.fire();
    assert.strictEqual(w2.flashes.length, 0, "关掉再打开「技能特效」后补演了一遍登场仪式：记账只给「演过的」记，闸下演没演过没人知道");
});

test("A1 的账本与调用形状：WeakSet 挂在敌人实例上，硬震只许一个读法", () => {
    const region = uiRegion("function refreshEnemyUI()");
    assert.ok(region.includes(SRC.gate) && region.includes(SRC.loop),
        "仪式那段不在 refreshEnemyUI 里了：搬到别处就没人每次合并刷新走它，真龙登场会变哑");
    assert.ok(region.indexOf("lastSelEnemy = curSel;") < region.indexOf("const ceremonyFx ="),
        "仪式排在 lastSelEnemy 收口之前：那一拍读的是上一轮的敌人表，第一次刷新会漏演");
    assert.match(region, /transformCeremonySeen\.add\(e\);\s*if \(!ceremonyFx\) return;/,
        "记账排到了画面闸之后：减动效下演过没演过没人知道，开关一翻就补演第二遍");
    const weakAt = UI.indexOf("const transformCeremonySeen = new WeakSet();");
    assert.ok(weakAt > 0, "js/ui.js 里那枚账本声明（const transformCeremonySeen = new WeakSet();）不见了");
    assert.ok(weakAt < UI.indexOf("function refreshEnemyUI()"),
        "账本声明排到了 refreshEnemyUI 之后/之内：它必须住在同一渲染模块的更外层，写进函数里＝每次刷新新建一份，仪式每拍重演一遍");
    assert.ok(!/transformCeremonySeen\.(clear|delete)\b/.test(UI),
        "又给账本加了清账/删账那一步：WeakSet 跟着实例回收，清账处只会把同一场的仪式重演一遍");
    assert.ok(!/FX_SHAKE_HARD_MS/.test(UI),
        "js/ui.js 里出现了 FX_SHAKE_HARD_MS 这个标识符：它根本不存在，读它会抛 ReferenceError 并被 safe() 吞掉——仪式静默消失，测试还一片绿");
    const hard = UI.match(/screenShake\("fx-shake-hard", fxMs\("shakeHard", 320\)\);/g) || [];
    assert.strictEqual(hard.length, 3, `硬震那句「fxMs("shakeHard", 320)」的写法现在有 ${hard.length} 处（暴击、战败、真龙登场各一处）：多一处＝有人写了第二个常数，少一处＝某一记震屏改了读法`);
    const gold = UI.match(/flashScreen\("#fde047"/g) || [];
    assert.strictEqual(gold.length, 2, `金闪 #fde047 只有胜利/升级与真龙登场两处，现在读到 ${gold.length} 处：第三处金色爆闪会跟这两件抢同一片屏幕`);
    assert.ok(/_transformed/.test(read("js/core/battle.js")),
        "battle.js 里再没有 _transformed 这个字段：仪式读的东西不存在了，上面那几把尺全是空转");
});

/* =========================================================
 * A2 · 三块浮窗的入场
 * ========================================================= */
test("A2 · 三块浮窗的一次性入场：动效是 @keyframes、挂在真 id 上，而那颗元素就是 d-none 的那颗", () => {
    const kf = keyframes("panel-pop-in");
    assert.match(kf, /from\s*\{\s*opacity:\s*0;\s*transform:\s*scale\(\.96\);\s*\}/,
        `panel-pop-in 的起点不是 opacity:0 + scale(.96)：读到的是「${kf}」`);
    assert.ok(!/scale\(0[,)]/.test(kf),
        "起点写成了 scale(0)：从 0 放大要在第一帧做一次完整布局，且 .96 那档的「轻微长大」会变成明显拉伸");
    assert.match(kf, /to\s*\{\s*opacity:\s*1;\s*transform:\s*none;\s*\}/,
        "终点没回到 transform: none：动画结束后元素会停在动画给的那个 transform 上");
    assert.ok(!/infinite|animation-iteration-count/.test(kf), "一次性入场里出现了循环计数：浮窗会一直呼吸");

    for (const [id, origin] of [["#settings-panel", "top center"], ["#jump-chapter-panel", "bottom center"]]) {
        const r = ruleFor(id, "animation: panel-pop-in", `${id} 的入场规则`);
        assert.ok(r.includes(`transform-origin: ${origin}`), `${id} 的变换原点不是 ${origin}（它贴着那条边，原点错了就是往反方向长）：${r}`);
        assert.match(r, /animation:\s*panel-pop-in\s+180ms\s+var\(--ease-out, ease-out\);/,
            `${id} 的入场不是「180ms + var(--ease-out, ease-out)」那一条：${r}`);
        assert.ok(!/forwards|both/.test(r), `${id} 写了 fill-mode：to 那一帧本来就是元素自然态，钉住它只是多背一层合成`);
        assert.ok(!/--dur-hover/.test(r), `${id} 把入场挂在 --dur-hover 上：那个 token 的语义是「悬停档」，借它当入场时长等于给守卫喂假数据`);
        assert.ok(/\bd-none\b/.test(tagOf(id.slice(1))),
            `index.html 的 #${id.slice(1)} 起始标签没带 d-none：动效挂错元素了，页面加载时它还会先闪一次`);
        /* 显隐开关仍在 js/ui.js 那一侧、且只翻 d-none：动效元素＝开关元素 */
        let seen = false, at = -1;
        while ((at = UI.indexOf('"' + id.slice(1) + '"', at + 1)) > 0) {
            if (UI.slice(Math.max(0, at - 300), at + 300).includes("d-none")) seen = true;
        }
        assert.ok(seen, `js/ui.js 里 #${id.slice(1)} 附近再也找不到 d-none：显隐换了机制（如 visibility），这条 animation 就不会重播了`);
    }
    /* ⚔️ 伤害预估降级成只淡入，且 panel-fade 与 rm-fade 各写一份（不许合并） */
    const fade = keyframes("panel-fade");
    assert.match(fade, /from\s*\{\s*opacity:\s*0\s*;\s*\}\s*to\s*\{\s*opacity:\s*1\s*;\s*\}/,
        `panel-fade 不是纯 opacity 那一条（读到「${fade}」）：它是 hover 触发、锚点会换，加 transform 就是从错误原点长出来`);
    assert.strictEqual((CSS.match(/@keyframes panel-fade/g) || []).length, 1, "panel-fade 写了两份：两份本体迟早会分叉");
    assert.ok(CSS.includes("@keyframes rm-fade"), "减动效表那支 rm-fade 不见了：整张表的降级出口断了");
    const d = ruleFor("#dmg-est-panel", "animation: panel-fade", "#dmg-est-panel 的入场规则");
    assert.match(d, /animation:\s*panel-fade\s+140ms\s+var\(--ease-out, ease-out\);/, `⚔️ 的淡入不是 140ms 那一条：${d}`);
    assert.ok(!/transform-origin/.test(d), "⚔️ 伤害预估被加了 transform-origin：它的锚点每 16ms 就可能换目标，跟不上");
    assert.ok(/\bd-none\b/.test(tagOf("dmg-est-panel")), "index.html 的 #dmg-est-panel 没带 d-none");
    /* d-none 仍是「有浮层压着地图」的唯一判据：本计划一个字没改它 */
    assert.ok(MAP.includes('!el.classList.contains("d-none")'),
        "js/map/gamemap.js 的 uiOverMap() 不再按 d-none 判浮层：A2 的动效元素与地图的让路判据分家了，浮层压图时会自动走图照旧");
});

/* =========================================================
 * A3 · 结局也是一幕
 * ========================================================= */
test("A3 · 结局幕名逐字复用章名那一行，正文延后一档且只吃 backwards", () => {
    const t = ruleFor("#ending-title", "animation: chapterIn", "#ending-title 的幕名规则");
    assert.strictEqual(t, "#ending-title { animation: chapterIn var(--dur-scene) var(--ease-decel); }",
        `幕名那条与 .narrative-speaker.chapter-title 的形状不再逐字相同（读到「${t}」）：0.8s 幕间档与减速曲线是裁定锁死的，结局不该自成一套`);
    assert.ok(!/letter-spacing/.test(t),
        "幕名规则里复活了 letter-spacing：那条字距腿已被 plans/005 砍净并被反向钉住（字距动画每帧重排文本）");
    const b = ruleFor("#ending-body", "animation: ending-in", "#ending-body 的正文规则");
    assert.match(b, /animation:\s*ending-in \.35s var\(--ease-out, ease-out\) \.3s backwards;/,
        `正文那条不是「.35s + .3s 延迟 + backwards」的形状：${b}（缺 backwards 会先铺满再跳回起点重播，那就不是延后一档而是闪一下）`);
    assert.ok(!/forwards|both/.test(b), "正文写了 forwards/both：透明度与位移被永久钉在最后一帧，之后想改都改不动");
    const kf = keyframes("ending-in");
    assert.match(kf, /from\s*\{\s*opacity:\s*0;\s*transform:\s*translateY\(8px\);\s*\}/,
        `正文起点不是 translateY(8px)（读到「${kf}」）：8px 低于章名的 16px 是刻意的层级差，正文是次要层`);
    assert.match(kf, /to\s*\{\s*opacity:\s*1;\s*transform:\s*none;\s*\}/, "正文终点没回自然态");
    assert.ok(!/infinite|animation-iteration-count/.test(kf), "结局动效被写成了循环：结算面板会一直呼吸");
    assert.ok(HTML.includes('<div id="ending-body"></div>'),
        "index.html 里 #ending-body 不再是「JS 现填的空容器」：正文若把 footer 那两枚按钮一起包进去，被 .3s 延迟遮住的就是「再开一局 / 继续自由探索」这两个出口");
    assert.ok(HTML.indexOf('id="modal-ending"') < HTML.indexOf('id="ending-title"'),
        "幕名不在结局弹窗结构内：A3 一行 JS 都不改，靠的就是「弹窗打开 → 元素从 display:none 变可见 → animation 从头播一次」，元素换了地方这条就不成立");
    /* 减动效的降级出口本来就在表里（本计划明确不改那张表）：#ending-title / #ending-body 各有一行 rm-fade */
    assert.ok(CSS.includes(":is(html.reduce-motion, html.reduce-motion-os) #ending-title,"),
        "减动效表里 #ending-title 那一行没了：给结局加动效却没人管减动效下的降级，那是 P006 明令禁止的组合");
    assert.ok(CSS.includes(":is(html.reduce-motion, html.reduce-motion-os) #ending-body { animation-name: rm-fade; }"),
        "减动效表里 #ending-body 那一行没了：同上");
});

/* =========================================================
 * A4 · 三选一的发牌错峰
 * ========================================================= */
test("A4 · 发牌错峰：CSS 排 --i 的档（backwards、不钉 transform），js/ui.js 两处模板真把序号渲染进 style", () => {
    const kf = keyframes("cc-in");
    assert.match(kf, /from\s*\{\s*opacity:\s*0;\s*transform:\s*translateY\(8px\) scale\(\.98\);\s*\}/,
        `cc-in 的起点不是 translateY(8px) scale(.98)（读到「${kf}」）：起点必须不是 0，scale(0) 那一档全站禁用`);
    assert.match(kf, /to\s*\{\s*opacity:\s*1;\s*transform:\s*none;\s*\}/, "cc-in 终点没回自然态：卡片会停在动画给的位移上");
    const r = ruleFor("#card-choice-slots .cc-card", "animation: cc-in", "三选一发牌规则");
    assert.match(r, /animation:\s*cc-in\s+var\(--dur-enter, 300ms\)\s+var\(--ease-out, ease-out\)\s+backwards;/,
        `发牌时长/曲线不是「--dur-enter + --ease-out，各带关键字兜底」的形状：${r}`);
    assert.match(r, /animation-delay:\s*calc\(var\(--i, 0\) \* 45ms\);/,
        `--i 的档位算式不见了或改了每档毫秒数（读到「${r}」）：没有兜底 0 的话，--i 缺失那一张会算出无效延迟`);
    assert.ok(!/forwards|both/.test(r), "发牌写了 forwards/both：100% 已是自然态，钉住 transform 会抢掉同一选择器那行的 hover 位移");
    assert.ok(!/infinite/.test(r), "发牌动画被写成 infinite：三张卡会一直抖");
    const transAt = CSS.indexOf("#card-choice-slots .cc-card { cursor: pointer; transition: transform");
    assert.ok(transAt > 0 && transAt < CSS.indexOf("@keyframes cc-in"),
        "发牌那条排到了 transition 那条之前：tests/rules.test.cjs 量的是这个选择器的第一条 transition 规则，插队会把 P004 那把尺读成 air");
    assert.strictEqual((UI.match(/style="--i:\$\{i\}"/g) || []).length, 2,
        "js/ui.js 里 style=\"--i:${i}\" 的模板不是两处（碎片档与普通档各一处）：少一处就有一档卡是齐刷刷同时出现");

    /* 真跑：把发卡那一段从 js/ui.js 抠出来执行，量「画出来的 HTML」带不带序号 */
    const forEachSrc = take(UI, "cards.forEach((c, i) => {", "A4 的发牌循环");
    const out = [];
    const run = new Function("cards", "$slots", "root", "U", "spPieces", "shardPuzzle", "schoolChip", "cardSchool", "costMark", forEachSrc);
    const ctx = {
        $slots: { append: (h) => out.push(String(h)) },
        root: { SHARD_RARITY_NAME: { epic: "橙" }, SHARD_COST: { epic: 3 }, cardShardTotal: () => 1, getOwnedCount: () => 0, getDeployedCount: () => 0 },
        U: { escapeHtml: (s) => String(s) },
        spPieces: () => ({ next: [0] }),
        shardPuzzle: () => "🧩",
        schoolChip: () => '<span class="chip">攻</span>',
        cardSchool: () => "atk",
        costMark: () => "1🔷",
    };
    const call = (cards) => run(cards, ctx.$slots, ctx.root, ctx.U, ctx.spPieces, ctx.shardPuzzle, ctx.schoolChip, ctx.cardSchool, ctx.costMark);
    call([
        { id: "a", rarity: "rare", rarityName: "蓝", emoji: "🗡", name: "甲", desc: "一" },
        { id: "b", rarity: "epic", rarityName: "橙", emoji: "🔥", name: "乙", desc: "二" },
        { id: "c", rarity: "fine", rarityName: "紫", emoji: "🛡", name: "丙", desc: "三" },
    ]);
    assert.strictEqual(out.length, 3, `普通档只画出 ${out.length} 张卡：桩没接通，下面的序号断言是在量空气`);
    out.forEach((h, i) => {
        assert.ok(h.includes('class="cc-card'), `第 ${i} 张卡面上没有 .cc-card 类：CSS 那条错峰规则管不到它`);
        assert.strictEqual((h.match(/--i:/g) || []).length, 1, `普通档第 ${i} 张卡上的 --i 出现 ${(h.match(/--i:/g) || []).length} 次（该恰好一次）`);
        assert.ok(h.includes(`style="--i:${i}"`), `普通档第 ${i} 张卡没带 style="--i:${i}"：三张会同时出现，那就不是发牌而是闪现`);
        assert.ok(h.includes(`data-idx="${i}"`), `第 ${i} 张卡的 data-idx 与 --i 不是同一个序号：点击会拿错卡（--i 必须用循环的 i）`);
    });
    out.length = 0;
    call([{ shardCard: { id: "x", rarity: "epic", rarityName: "橙", name: "残片" }, tier: "epic", count: 2 }]);
    assert.strictEqual(out.length, 1, "碎片档一张都没画出来：桩或模板改了形状，下面那条 --i 断言在量空气");
    assert.ok(out[0].includes('style="--i:0"'), "💎 碎片档那张卡没带 --i：三张里只要有一张是碎片，那一档就齐刷刷同时出现");
});

/* =========================================================
 * A5 · 📐 收起状态区的折叠
 * ========================================================= */
test("A5 · 折叠的 CSS：display 顶回两步走，只有小地图那条带 body 级否定，时长是 220ms 字面量", () => {
    const left = keyframes("fs-fold-left");
    const right = keyframes("fs-fold-right");
    for (const [name, kf] of [["fs-fold-left", left], ["fs-fold-right", right]]) {
        assert.match(kf, /from\s*\{\s*opacity:\s*1;\s*transform:\s*none;\s*\}/, `${name} 的起点不是自然态（读到「${kf}」）：折叠要从「还在」演到「不在」，起点写 0 就是一闪一闪`);
        assert.match(kf, /transform:\s*translateX\(-?24px\)/, `${name} 的终点位移腿不是 translateX(±24px)：只许动 X`);
        assert.ok(!/translateY|top:|bottom:|height:/.test(kf),
            `${name} 动了 Y / top / bottom / height：js/map/gamemap.js 的 layoutMinimap() 每 200ms 往面板上写内联 bottom 与 top，动那几只会被它打断成面板抖`);
        assert.ok(!/infinite|animation-iteration-count/.test(kf), `${name} 被写成循环：折叠态会一直呼吸`);
    }
    const foldLines = CSS.split(/\r?\n/).filter((l) => l.includes("fs-folding"));
    const disp = foldLines.filter((l) => /display:/.test(l));
    assert.strictEqual(disp.length, 3, `.fs-folding 顶回 display 的规则该是三块面板各一条，实际 ${disp.length} 条：${disp.join(" ⧸ ")}`);
    const mini = disp.filter((l) => l.includes("#minimap-box"));
    assert.strictEqual(mini.length, 1, `顶回小地图的规则该恰好一条，实际 ${mini.length} 条`);
    assert.ok(/:not\(\.story-fs\)/.test(mini[0]) && /:not\(\.battle-fs\)/.test(mini[0]),
        `小地图那条顶回没带 body 级否定（读到「${mini[0]}」）：syncStage 摘 stage-fs-min 只在退出全屏时做，于是「全屏＋收起＋剧情」是常态，本条比下面 story-fs 那一批高一道特异性，会把小地图在折叠那一拍顶回屏上闪一下`);
    disp.filter((l) => !l.includes("#minimap-box")).forEach((l) => assert.ok(!/:not\(/.test(l),
        `这条按上游裁定不许加 body 级否定（加了就把 220ms 的折叠在叠加态里演没了，收起会变成"啪"）：${l}`));
    assert.strictEqual(disp.filter((l) => !l.includes("#minimap-box")).length, 2,
        "带 display 顶回的除了小地图还该有 player-stat-box 与 log-box 两条：少一条就是有一块面板直接没了、动画没有东西可放");
    assert.ok(/#log-box\s*\{\s*display:\s*flex/.test(disp.join("\n")), "日志那块顶回来写成了 block：.battle-log 靠 flex:1 撑高，220ms 里它会塌一次内部布局");
    /* 收起与展开两个方向都得有动画，且都读同一个 220ms、曲线一律带关键字兜底 */
    const rev = CSS.split(/\r?\n/).filter((l) => /body\.stage-fs:not\(\.stage-fs-min\)/.test(l));
    assert.strictEqual(rev.length, 2, `展开方向的反向规则该是两块（左列两块合一条 + 日志一条），实际 ${rev.length} 条`);
    rev.forEach((l) => assert.ok(/reverse/.test(l) && /backwards/.test(l), `展开那条没写 reverse + backwards，玩家点「展开」时面板会直接出现、没有滑回来：${l}`));
    const anim = [...foldLines, ...rev].filter((l) => /animation:/.test(l));
    assert.strictEqual(anim.length, 4, `折叠两个方向的 animation 行该是 4 行（收起两块 + 收起日志 + 展开两块 + 展开日志），实际 ${anim.length} 行：其中一个方向没人演了`);
    const one = anim.filter((l) => !/220ms/.test(l));
    assert.deepStrictEqual(one, [], `这些折叠规则里的毫秒数不是那个与 JS 同源的 220ms 字面量：${one.join(" ⧸ ")}（新增 --dur-/--fx- 刻度会被档位计数的守卫挡住，所以两头各写一份，改了必须同时改）`);
    const noFallback = anim.filter((l) => /var\(--ease-[^),]*\)/.test(l));
    assert.deepStrictEqual(noFallback, [], `曲线兜底漏了关键字：${noFallback.join(" ⧸ ")}`);
    assert.ok(!/--dur-|--fx-/.test(anim.join("\n")), "折叠时长改用 --dur-/--fx- 刻度了：为它新增一枚 token 会撞住 :root 的档位计数守卫（9/7/6），那是本计划明确禁止的");
    /* 原有的三条隐藏规则一条没动（📐 的 title 与 CSS 的真账由 tests/rules.test.cjs 共同把住） */
    ["#player-stat-box", "#log-box", "#minimap-box"].forEach((sel) => {
        assert.ok(CSS.includes(`body.stage-fs.stage-fs-min ${sel}`), `收起态不再隐藏 ${sel}：title 里那句「一起隐去」成了假话`);
    });
    assert.ok(CSS.includes("body.stage-fs.story-fs #minimap-box"), "story-fs 那一态让小地图让位的那条没了：上面那层 :not() 就成了多余的东西（说明这两条尺在同一条线上互相掩盖）");
    assert.ok(CSS.indexOf("body.stage-fs {") < CSS.indexOf("@keyframes fs-fold-left"),
        "折叠规则插到了 body.stage-fs 那条之前：全屏版式的账要排在被覆盖的那一侧，插错位置是靠特异性硬顶");
    /* A1/A5 都在 JS 侧降级，那张表不该为它们写一行声明（⑥ 组那段注释里提到 fs-folding 是解释，不算写声明的行） */
    const table = CSS.slice(CSS.indexOf("@media (prefers-reduced-motion: reduce)"));
    assert.ok(table.length > 200, "找不到减动效那张表的起点：下面的反向判据就空转了");
    const foldRows = table.split(/\r?\n/).filter((l) => l.includes("fs-folding") && /\{/.test(l));
    assert.deepStrictEqual(foldRows, [], "减动效表里出现了给 .fs-folding 写声明的一行：折叠的降级是在 JS 侧不加类（rmOn() 命中就整条跳过），表里再写一行就是两处说了算");
});

test("A5 · 折叠的 JS：真跑 #btn-fs-panels 那个 handler——挂类 220ms 后摘、展开不留类、连点撤旧定时器、resize 不延后", () => {
    const declAt = UI.indexOf("let fsFoldTimer = 0;");
    assert.ok(declAt > 0, "js/ui.js 里那枚摘类定时器的手柄（let fsFoldTimer = 0;）没了：现在有人能提前放 display:none");
    const clickAt = UI.indexOf('$("#btn-fs-panels").on("click"', declAt);
    assert.ok(clickAt > declAt, "#btn-fs-panels 的点击口不在 fsFoldTimer 声明之后：取样窗口失效，判据在量空气");
    const clickEnd = balancedEnd(UI, clickAt);
    assert.ok(clickEnd > clickAt, "点击 handler 的花括号没配平：抠出来的片段不完整");
    const handlerSrc = UI.slice(declAt, UI.startsWith(");", clickEnd) ? clickEnd + 2 : clickEnd);

    function foldWorld(rm) {
        const cls = new Set();
        const bodyApi = {
            hasClass: (c) => cls.has(c),
            addClass: (c) => { cls.add(c); return bodyApi; },
            removeClass: (c) => { cls.delete(c); return bodyApi; },
            toggleClass: (c, force) => { const on = force === undefined ? !cls.has(c) : !!force; if (on) cls.add(c); else cls.delete(c); return bodyApi; },
        };
        const timers = [];
        let labelSynced = 0, resized = 0;
        const captured = {};
        const doc = { documentElement: rm ? { classList: { contains: (c) => c === "reduce-motion" } } : null };
        const rmOnReal = new Function("document", `${SRC.rmOn}\nreturn rmOn;`)(doc);
        const $ = (sel) => (sel === "body" ? bodyApi
            : sel === "#btn-fs-panels" ? { on: (ev, fn) => { captured.click = fn; } } : { on: () => {} });
        const run = new Function("$", "rmOn", "syncFsPanelsBtn", "root", "setTimeout", "clearTimeout", handlerSrc);
        const pending = () => timers.filter((t) => !t.cancelled && !t.fired);
        run($, rmOnReal, () => { labelSynced++; }, { GameMap: { resize: () => { resized++; } } },
            (cb, ms) => { const t = { cb, ms, cancelled: false, fired: false }; timers.push(t); return timers.length; },
            (id) => { if (timers[id - 1]) timers[id - 1].cancelled = true; });
        assert.ok(typeof captured.click === "function", "$ 桩没接住 on(\"click\", …)：handler 压根没被注册，下面全是空跑");
        /* 到点自然跑完的那枚不算"还欠着"：真代码只把 fsFoldTimer 归零，不会去 clearTimeout 自己 */
        const fireAll = () => timers.filter((t) => !t.cancelled && !t.fired).forEach((t) => { t.fired = true; t.cb(); });
        return { cls, timers, click: () => captured.click(), labelSynced: () => labelSynced, resized: () => resized, pending, fireAll };
    }

    const w = foldWorld(false);
    w.click();
    assert.ok(w.cls.has("stage-fs-min"), "点「📐 收起状态区」没挂上 stage-fs-min（连原有行为都坏了）");
    assert.ok(w.cls.has("fs-folding"), "收起没挂上 fs-folding：display:none 当场落下，动画没有东西可放——那就还是「啪」地没");
    assert.strictEqual(w.pending().length, 1, `收起排了 ${w.pending().length} 枚摘类定时器（该恰好一枚）`);
    const t = w.pending()[0];
    assert.strictEqual(t.ms, 220, `摘类读的是 ${t.ms}ms：它必须与 styles.css 折叠那条 220ms 同源，早了动画被截断、晚了留一份 opacity:0 的空壳占位`);
    const cssMs = Number((CSS.match(/fs-fold-left\s+(\d+)ms/) || [])[1]);
    assert.strictEqual(t.ms, cssMs, `CSS 折叠动画是 ${cssMs}ms 而 JS 摘类是 ${t.ms}ms：两头各说各话，折叠要么被截断要么留空壳`);
    assert.strictEqual(w.labelSynced(), 1, "点完没翻 📐 字面：收起后按钮还叫「面板」＝开着却看不见");
    assert.strictEqual(w.resized(), 1, "点完没调 GameMap.resize()：可用区变宽了而整图缩放算的是旧宽度");
    w.fireAll();
    assert.ok(!w.cls.has("fs-folding"), "220ms 到点没摘 fs-folding：display:none 永远落不下来，收起态留着三块透明面板挡点击");
    assert.ok(w.cls.has("stage-fs-min"), "摘 fs-folding 时把 stage-fs-min 也一起摘了：收起态自己弹回展开");

    /* 展开：类当场摘，反向动画由 CSS 的 :not(.stage-fs-min) 接手，不留过渡类 */
    w.click();
    assert.ok(!w.cls.has("stage-fs-min"), "点「📐 展开状态区」没摘掉 stage-fs-min");
    assert.ok(!w.cls.has("fs-folding"), "展开后还留着 fs-folding：三块面板被 display 顶回却没人摘类，收起态的 display:none 从此失效");
    assert.strictEqual(w.pending().length, 0, "展开还排着一枚摘类定时器：它会在今后的某一拍把别人刚挂上的 fs-folding 提前摘走");
    assert.strictEqual(w.resized(), 2, "展开那一拍没重算整图缩放");

    /* 连点两下（收起→立刻展开）：旧定时器必须被撤掉 */
    const w2 = foldWorld(false);
    w2.click();
    w2.click();
    assert.strictEqual(w2.pending().length, 0, `连点两下后还剩 ${w2.pending().length} 枚没撤掉的定时器：旧那枚会把新一次的过渡类提前摘走，动画演到一半就断`);
    assert.ok(!w2.cls.has("fs-folding") && !w2.cls.has("stage-fs-min"), "连点两下后类状态没回到「展开」：fs-folding 或 stage-fs-min 有残留，收起态与展开态的账对不上");

    /* 减动效：根本不加类＝回到今天的瞬时路径（降级在 JS 侧，表里一行不写） */
    const w3 = foldWorld(true);
    w3.click();
    assert.ok(w3.cls.has("stage-fs-min"), "减动效下收起本身失效了：闸只该挡过渡，不该挡状态");
    assert.ok(!w3.cls.has("fs-folding"), "♿ 减动效下仍然挂了 fs-folding：折叠的过渡照样在演，那张表管不到 .game-container 之外的这类位移");
    assert.strictEqual(w3.pending().length, 0, "减动效下还排了摘类定时器：既然没挂类，那枚定时器只是埋一个以后会来摘别人类的雷");
    assert.strictEqual(w3.resized(), 1, "减动效下少了一次整图缩放重算：闸多拦了不该拦的东西");

    /* 退出全屏那一拍也要把过渡类清掉（syncStage 里那条链），否则退出时动画播到一半留下的类是个说谎的状态 */
    const stage = uiRegion("function syncStage()");
    assert.ok(/if \(!stageFs\) \$\("body"\)\.removeClass\("stage-fs-min"\)\.removeClass\("fs-folding"\);/.test(stage),
        "退出全屏时不再同时摘 stage-fs-min 与 fs-folding：收起动画播到一半退出，那个类就成了没人再摘的残迹");
    assert.ok(stage.includes('$("body").removeClass("stage-fs-min")'),
        "退出全屏那半句 removeClass(\"stage-fs-min\") 被改写成一整串新写法了：tests/rules.test.cjs 认的就是这个子串");
});
