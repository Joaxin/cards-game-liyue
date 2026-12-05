"use strict";
/* =========================================================
 * P006（审计 #5 / #16 / #17）的守卫
 * 这个文件不复用 tests/battlefx.test.cjs 的桩：那个桩的 globalThis.document 根本没有 documentElement
 * （只有 hidden / getElementById / querySelector / addEventListener），而减动效的落点恰恰是
 * <html> 上的那两个类。所以 (d) 自己搭一个微型上下文，把 js/ui.js 里的**真源码**抠进来跑。
 * 四条账：
 *   (a) 设置里那行文案与代码事实一致（不许承诺做不到的事）
 *   (b) 两个入口共用一张表：媒体块恰好 1 个，:is() 里两个类名一一对齐
 *   (c) 触屏那道反向门独立存在（人群与减动效不同，谁也不许顶掉谁）
 *   (d) 真渲染出来了：类真落在 <html> 上，三态 + 反向各一把
 * ========================================================= */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/* ---------- (a) 文案与代码一致 ---------- */
test("♿ 减弱动效那颗开关：文案不许承诺它做不到的事，但必须点名它管什么与不管什么", () => {
    const htmlSrc = read("index.html");
    /* 这颗开关的 id 挂在内层 <input> 上，label 的开标签里没有 id——照抄 tests/battlefx.test.cjs:899-905 的形状，
       两条正则轮着来：先按「id 在 label 上」找，找不到再按「id 在 input 上、文案跟在它后面」找。 */
    const label = /<label[^>]*id="opt-reduce-motion"[^>]*>([\s\S]*?)<\/label>/.exec(htmlSrc)
        || /id="opt-reduce-motion"[^>]*>([^<]*)</.exec(htmlSrc);
    assert.ok(label, "⚙️ 里那行「♿ 减弱动效」找不到了");
    const text = label[1];
    assert.ok(!/所有特效|没有任何动画/.test(text),
        "文案承诺了这个开关做不到的事（飘字、护盾、闪避、碎裂、状态文字在减动效下照样会出）：" + text);
    assert.ok(/飘字|状态文字|碎裂/.test(text),
        "文案没说明哪些反馈在减动效下照样出现（关了还在动的东西，玩家该知道）：" + text);
    /* 关掉的是什么也得写清楚：光敏性那三项是这条的存在理由 */
    assert.ok(/震屏/.test(text) && /红晕/.test(text),
        "文案没点名震屏与红晕——那正是 #5 要裁的两项全屏闪光：" + text);
    assert.ok(!/击杀动画/.test(text),
        "文案写了「击杀动画」：那四个字是 #opt-skill-fx 的禁区，两行相邻时容易被合并误伤");
});

test("♿ 开关的接线两头都真在：index.html 里那颗 input 与 ui.js 里的 change 处理器", () => {
    const htmlSrc = read("index.html");
    const uiSrc = read("js/ui.js");
    /* 委托陷阱：$(document).on("click", sel, fn) 那类写法在合成节点上能全绿、浏览器里什么都不发生。
       所以「勾一下就挂类」必须同时量到 id 真在页面里 + 处理器真接在这个 id 上，两条同时命中才算接线。 */
    assert.ok(/id="opt-reduce-motion"/.test(htmlSrc), "index.html 里没有 id=\"opt-reduce-motion\" 这颗 input");
    assert.ok(/#\("opt-reduce-motion"\)\.on\("change"/.test(uiSrc.replace(/\$\("#opt-reduce-motion"\)/, '$("#opt-reduce-motion")'))
        || /\$\("#opt-reduce-motion"\)\.on\("change"/.test(uiSrc),
        "js/ui.js 里没有 $(\"#opt-reduce-motion\").on(\"change\", …)：那颗勾点了没人接");
    /* 走的是既有 ⚙️ 通道：uiOpts 字面量、布尔白名单、applyUiOpts 回灌三处都得有名，缺一条刷新就忘 */
    assert.ok(/const uiOpts = \{[^}]*reduceMotion:/.test(uiSrc), "uiOpts 字面量里没有 reduceMotion 这一项");
    assert.ok(/\[[^\]]*"reduceMotion"[^\]]*\]\.forEach/.test(uiSrc),
        "reduceMotion 没进 loadUiOpts 的布尔白名单：刷新后会被丢回默认值");
    assert.ok(/\$\("#opt-reduce-motion"\)\.prop\("checked", uiOpts\.reduceMotion\)/.test(uiSrc),
        "applyUiOpts 没把 reduceMotion 回灌到那颗勾上：记忆与界面各说各话");
});

test("♿ 减弱动效不许碰「技能特效」那颗的语义：不调 clearFxQueue、不改 skillFx、不读 --fx-t", () => {
    const uiSrc = read("js/ui.js");
    const at = uiSrc.indexOf('$("#opt-reduce-motion").on("change"');
    assert.ok(at > 0, "找不到减动效的 change 处理器");
    const handler = uiSrc.slice(at, uiSrc.indexOf("\n", at));
    assert.ok(!/clearFxQueue/.test(handler),
        "减动效处理器调了 clearFxQueue：玩家一勾就把手里正在飞的伤害数字整批抹掉，那是反馈不是动效");
    assert.ok(!/uiOpts\.skillFx\s*=/.test(handler),
        "减动效处理器偷改了 skillFx：两颗按钮各管一层，勾减动效不该顺手关掉粒子");
    assert.ok(/saveUiOpts\(\)/.test(handler) && /syncReduceMotion\(\)/.test(handler),
        "减动效处理器没同时做「挂类」与「落盘」这两件事：" + handler.trim());
    /* 与倍速通道互不读取（§0.6「谁压谁」）：减动效代码里不许出现 --fx-t */
    const rmFnAt = uiSrc.indexOf("function syncReduceMotion");
    assert.ok(rmFnAt > 0 && !/--fx-t/.test(uiSrc.slice(rmFnAt, rmFnAt + 700)),
        "syncReduceMotion 里读了 --fx-t：减动效只回答「哪些动画还在播」，不回答「跑多快」");
});

/* ---------- (b) 两个入口共用一张表 ---------- */
test("减动效：一份规则表两个入口——媒体块恰好 1 个，:is() 里两个类名一一对齐", () => {
    const css = read("styles.css");
    /* 尺子必须是"行首 @media"的声明形状（m 标志 + [^{\n]*）：本计划自己的注释里就写了
       @media 与 prefers-reduced-motion 这两个词（那句"别处不许再抄第二个块"的警告），
       宽松写法会被注释喂出跨行假匹配，数出来的 1 只是撞运气。 */
    const rmBlocks = css.match(/^@media[^{\n]*prefers-reduced-motion[^{\n]*\{/gm) || [];
    assert.strictEqual(rmBlocks.length, 1, "减动效媒体块应当恰好 1 个（多于 1 个就是规则写了两遍）");
    assert.ok((css.match(/animation:\s*none/g) || []).length >= 6,
        "减动效表里的 animation:none 少于 6 处（① 循环 + ④ 震屏/红晕 + @media 兜底 + #17 的 .fx-aura-mini 静态化）");

    /* 计数尺的坑：/html\.reduce-motion/g 会同时命中 html.reduce-motion 与 html.reduce-motion-os
       （后者名字里含前者），拿它和 -os 比必然 2:1。逗号才是前半个入口的独有形状。 */
    const a = (css.match(/html\.reduce-motion,/g) || []).length;
    const b = (css.match(/html\.reduce-motion-os/g) || []).length;
    assert.strictEqual(a, b,
        `两个入口的选择器数量不一致（${a} vs ${b}）＝规则表被拆开写了两份`);
    assert.ok(a >= 30, `:is() 前缀少于 30 行（实得 ${a}），表大概只写了一半`);
});

test("减动效表里不许出现那三条呼吸（P005 已删净）与那两个不存在的章节面板类", () => {
    const css = read("styles.css");
    ["kingBreath", "eliteBreath", "currentPulse"].forEach((n) => assert.ok(!css.includes(n),
        `${n} 被写回来了：P005 已把这三条呼吸整条删净，减动效表为它们写覆盖就是写死选择器`));
    /* 盘上没有 .chapter-panel / .cp-title / .cp-body 这套类（只有 #jump-chapter-panel，另一件事） */
    assert.ok(!/\.chapter-panel\b/.test(css), "写了不存在的选择器 .chapter-panel：那是初稿的幻影");
    /* 光敏性那两行必须真的在媒体块里，而不是只写在末尾表里等 JS 挂类 */
    const rmBlock = /^@media[^{\n]*prefers-reduced-motion[^{\n]*\{([\s\S]*?)\n\}/m.exec(css);
    assert.ok(rmBlock && /#hurt-vignette\.hv-run\s*\{[^}]*animation:\s*none/.test(rmBlock[1]),
        "媒体块里没有 #hurt-vignette.hv-run 那条：脚本没跑（或 matchMedia 不存在）时全屏红晕又回来了");
    assert.ok(rmBlock && /fx-shake-soft/.test(rmBlock[1]) && /fx-shake-hard/.test(rmBlock[1]),
        "媒体块里没有震屏那条：同上，整块震屏在零 JS 时该由浏览器自己判");
    /* 飘字那条方向不能反：基规则是淡出，套 rm-fade（淡入并停在 1）会把反馈演反 */
    assert.ok(/html\.reduce-motion-os\) \.floating-dmg\s*\{\s*animation-name:\s*rm-fade-out/.test(css),
        "飘字的减动效替身不再是 rm-fade-out：节点由定时器到点摘走、不靠 animationend，淡入方向是假账");
    assert.ok(/@keyframes rm-fade-out/.test(css) && /@keyframes rm-fade\b/.test(css),
        "rm-fade / rm-fade-out 那两条共用 keyframes 缺一条");
});

/* ---------- (c) 触屏那道反向门 ---------- */
test("触屏反向门：@media (hover: none), (pointer: coarse) 独立于减动效开关存在", () => {
    const css = read("styles.css");
    const coarseGate = /@media\s*\(hover:\s*none\)\s*,\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/.exec(css);
    assert.ok(coarseGate,
        "Step 2b 的 @media (hover: none), (pointer: coarse) 不见了：手机上手牌点完会永久粘在抬起位");
    assert.ok(/:hover/.test(coarseGate[1]) && /transform:\s*none/.test(coarseGate[1]),
        "反向门块里没有 :hover + transform:none，等于包了个空");
    /* 逗号（并集）写成 and 不用额外断言：and 的写法会让上面那条正则当场找不到块，已经足够红。
       这里也不许加 !/and/ 那种反向正则——注释里出现 and 两个字就会自己把自己判死。 */
    /* 六条位移腿一条不许漏（与表 ⑤ 同一批人群之外的另一半） */
    ["narrative-choice-btn", "enemy-card", "#hand-cards .card", "collection-grid .card",
        "progress-node", "#card-choice-slots .cc-card"].forEach((sel) => assert.ok(coarseGate[1].includes(sel),
        `反向门少了 ${sel} 那条：设备根本没有 hover 时它照样永久粘住`));
    /* 反向门不许把 P008 的三块 pointer:coarse 顶掉：那三块（摇杆 / 点地涟漪 / 竖屏）归 #9/#14 */
    const coarseBlocks = css.match(/^[ \t]*@media[^\n{]*pointer:[ \t]*coarse[^\n{]*\{[ \t]*$/gm) || [];
    assert.ok(coarseBlocks.length >= 4,
        `pointer: coarse 的媒体声明只剩 ${coarseBlocks.length} 条：本计划那道与 P008 那三块都要数得上号`);
});

/* ---------- (d) 真渲染出来了 ---------- */
test("♿ 真渲染出来了：syncReduceMotion 的真源码把类挂在 <html> 上，两个入口三态各一次", () => {
    const uiSrc = read("js/ui.js");
    /* 抠真源码，别把函数抄一份进测试（抄的那份改了不会有人红）。
       先例：tests/rules.test.cjs 用 indexOf('function syncFsPanelsBtn') 抠 syncFsPanelsBtn。 */
    const rmQAt = uiSrc.indexOf("const rmQ = root.matchMedia");
    const fnAt = uiSrc.indexOf("function syncReduceMotion", rmQAt);
    assert.ok(rmQAt > 0 && fnAt > rmQAt, "js/ui.js 里找不到 rmQ 那行或 function syncReduceMotion：判据失效");
    const rmQLine = uiSrc.slice(rmQAt, uiSrc.indexOf("\n", rmQAt));
    /* 花括号配平取整个函数体（注释里也可能有括号？——这里逐字符扫，只在字符串外的 { } 计深浅） */
    const body = uiSrc.slice(fnAt);
    let depth = 0, end = -1, inStr = null, inLineCmt = false, inBlockCmt = false;
    for (let i = 0; i < body.length; i++) {
        const c = body[i], n = body[i + 1];
        if (inLineCmt) { if (c === "\n") inLineCmt = false; continue; }
        if (inBlockCmt) { if (c === "*" && n === "/") { inBlockCmt = false; i++; } continue; }
        if (inStr) { if (c === "\\") i++; else if (c === inStr) inStr = null; continue; }
        if (c === "/" && n === "/") { inLineCmt = true; i++; continue; }
        if (c === "/" && n === "*") { inBlockCmt = true; i++; continue; }
        if (c === '"' || c === "'" || c === "`") { inStr = c; continue; }
        if (c === "{") depth++;
        else if (c === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    assert.ok(end > 0, "syncReduceMotion 的花括号没配平：抠出来的函数体不完整，判据在量空气");
    const fnText = body.slice(0, end);
    assert.ok(/classList\.toggle\(\s*"reduce-motion"\s*,\s*!!uiOpts\.reduceMotion\s*\)/.test(fnText),
        "syncReduceMotion 不再按「勾了就挂」的写法翻 .reduce-motion：入口 1 断了");
    assert.ok(/classList\.toggle\(\s*"reduce-motion-os"\s*,\s*!!\(rmQ && rmQ\.matches\)\s*\)/.test(fnText),
        "syncReduceMotion 不再镜像系统偏好（或没对 rmQ 判空）：入口 2 断了，桩里那个返回布尔的替身会当场崩");

    const make = new Function("uiOpts", "document", "root",
        `${rmQLine}\n${fnText}\nreturn syncReduceMotion;`);

    /* 微型上下文只给三样：uiOpts、带真 Set 的 documentElement.classList、root.matchMedia */
    function run(reduceMotion, osMatches) {
        const set = new Set();
        const de = {
            classList: {
                toggle: (name, on) => { if (on === undefined) { set.has(name) ? set.delete(name) : set.add(name); } else if (on) set.add(name); else set.delete(name); },
                contains: (name) => set.has(name),
            },
        };
        const ctx = {
            uiOpts: { reduceMotion },
            document: { documentElement: de },
            root: { matchMedia: () => ({ matches: osMatches }) },
        };
        make(ctx.uiOpts, ctx.document, ctx.root)();
        return set;
    }
    const has = (set, cls) => set.has(cls);

    /* 态 1：⚙️ 勾上、系统没要求 → 只有 .reduce-motion */
    let s = run(true, false);
    assert.strictEqual(has(s, "reduce-motion"), true, "勾了 ⚙️ 却没把 reduce-motion 挂上 <html>：CSS 那张表永远不会被触发");
    assert.strictEqual(has(s, "reduce-motion-os"), false, "系统没要求减动效，-os 那半个入口不该挂上");

    /* 态 2：没勾、系统要求 → 只有 .reduce-motion-os */
    s = run(false, true);
    assert.strictEqual(has(s, "reduce-motion"), false, "没勾 ⚙️ 却挂了 .reduce-motion：把「用户没要求」演成了要求了");
    assert.strictEqual(has(s, "reduce-motion-os"), true, "系统偏好那半个入口没镜像成 -os：整张表空转，只剩红晕/震屏那两条");

    /* 态 3：两个都要 → 两个类都在 */
    s = run(true, true);
    assert.strictEqual(has(s, "reduce-motion"), true, "两个入口都要求时前一个类没挂上");
    assert.strictEqual(has(s, "reduce-motion-os"), true, "两个入口都要求时后一个类没挂上");

    /* 反向一把：两个都不要 → 两个类都必须不在。
       少了这条，把 toggle 写成 add 也能骗过上面三态（类只会增不会减）。 */
    s = run(false, false);
    assert.strictEqual(has(s, "reduce-motion"), false, "取消勾选后 .reduce-motion 没摘掉：toggle 被写成了 add");
    assert.strictEqual(has(s, "reduce-motion-os"), false, "系统关掉减动效后 -os 没摘掉：同上");
    assert.deepStrictEqual([...s], [], "两个入口都关掉时 <html> 上还剩别的类：挂类的地方不止 syncReduceMotion");
});

/* ---------- #17 那份缩小复制品的静态化 ---------- */
test("#17：属性面板那份 32px 光环复制品静态化了（无条件，不吃减动效开关）", () => {
    const css = read("styles.css");
    /* 这条改动在盘上原本没有任何既有断言看着它（grep -rn "fx-aura-mini" tests/ = 空）。
       它又是本计划唯一一处**无条件**的静态化，值得单独一根钉：谁把循环"恢复"回去就红。 */
    ["fx-aura-orbit", "fx-aura-ring", "aura-flame", "aura-bubble"].forEach((sel) => assert.ok(
        new RegExp("\\.fx-aura-mini \\." + sel + "[\\s\\S]{0,160}?animation:\\s*none").test(css),
        `.fx-aura-mini .${sel} 那条 animation: none 不见了：那份复制品又开始每 60ms 爆一下第 0 帧`));
    /* 停了之后要补回第 0 帧的可见值，否则气泡全压在盒子底边上 */
    assert.ok(/\.fx-aura-mini \.aura-flame\s*\{[^}]*transform:\s*scale\(1\)/.test(css),
        ".fx-aura-mini .aura-flame 的静态 transform 补值没了：冻住后火苗回到未声明状态");
    assert.ok(/\.fx-aura-mini \.aura-bubble\s*\{[^}]*translateY\(-30px\)/.test(css),
        ".fx-aura-mini .aura-bubble 的 translateY(-30px) 没了：三颗气泡全贴在 bottom 叠成一条");
    /* 缩小本身（scale(.32)）不是动效，不许被顺手冻掉 */
    assert.ok(/\.fx-aura-mini \.fx-status-aura\s*\{[^}]*scale\(\.32\)/.test(css),
        ".fx-aura-mini .fx-status-aura 的 scale(.32) 没了：那是「缩小」本身，不是动效");
    /* 敌人卡上那份通道 1 的循环照旧活着（减动效没开时该转还转） */
    assert.strictEqual((css.match(/animation:[^;]*infinite/g) || []).length, 4,
        "全站 infinite 循环不再是 4 条：#16 那三条该被无条件摘掉，光环族那四条基规则该原地留着");
    assert.ok(css.includes("html.reduce-motion-os) .fx-aura-orbit"),
        "光环族的减动效覆盖没了：① 那组是整张表的开头，缺它就没人在减动效下停住旋转");
});

/* ---------- #16 的三处常闪：无条件改一次性/静态 ---------- */
test("#16：三处必读书写上的常驻闪烁已无条件摘掉，居中与静态阴影一条没丢", () => {
    const css = read("styles.css");
    /* #16.1 点击继续：静态可读 + 一次性淡入 */
    assert.ok(!/\.narrative-continue\s*\{[^}]*infinite/.test(css), "「▼ 点击继续」还在循环闪：那是玩家每一行都要读的下一步指令");
    assert.ok(/\.narrative-continue\s*\{[^}]*animation:\s*continueIn\b/.test(css),
        "「▼ 点击继续」的一次性替身 continueIn 没接上：出现那一拍该淡入一次");
    assert.ok(/@keyframes continueIn\b/.test(css), "continueIn 的 keyframes 不在：那条 animation 引用了空气");
    /* #16.2 npc-hint：整条摘掉，可见性交回 npctalk 的 visibility */
    assert.ok(!/#npc-dialog \.npc-hint\s*\{[^}]*animation/.test(css),
        "NPC 那句「点击 / Space 继续 ▸」还挂着动画：11px 小字 + 循环低对比是最难读的一行");
    /* #16.3 立绘：循环摘掉，居中那条 transform 是唯一的塌陷风险 */
    assert.ok(!/\.narrative-portrait\s*\{[^}]*animation/.test(css), "剧情立绘还在 ±15px 飘：它压在正在读的台词旁边，且位移携带 0 信息");
    assert.ok(/transform: translateX\(-50%\)/.test(css),
        "立绘居中的 transform: translateX(-50%) 没了：摘掉循环后就是它一条在撑居中，删了立绘整张偏右半个身位");
    assert.ok(/\.narrative-portrait\s*\{[^}]*filter: drop-shadow\(0 0 25px/.test(css),
        "立绘的静态 drop-shadow 被顺手带走了：没了循环之后它是唯一的「存在感」来源");
    /* 三条留档 keyframes 不许删（仓库规矩：不可达样式不许删），但引用必须归零 */
    ["blinkContinue", "npc-hint-blink", "floatPortrait"].forEach((n) => assert.ok(
        new RegExp("@keyframes\\s+" + n + "\\b").test(css), `${n} 的 keyframes 被删了：不可达样式留档是仓库规矩`));
});

/* ---------- 光敏性那三项的基规则必须还活着（减动效只覆盖、不改写） ---------- */
test("减动效用的是「覆盖」不是「改写基规则」：那几条基规则与红边反馈一条不少", () => {
    const css = read("styles.css");
    const uiSrc = read("js/ui.js");
    /* 全屏红晕与两档震屏的基规则原地保留（关掉减动效时它们必须还能播） */
    assert.ok(/#hurt-vignette\.hv-run\s*\{\s*animation:/.test(css), "#hurt-vignette.hv-run 的基规则没了：减动效该覆盖它，不是删掉它");
    assert.ok(/\.game-container\.fx-shake-soft\s*\{\s*animation:/.test(css), "软震基规则没了（js/ui.js 的 screenShake 照样挂这个类）");
    assert.ok(/\.game-container\.fx-shake-hard\s*\{\s*animation:/.test(css), "硬震基规则没了");
    /* 关掉红晕后「我挨了一下」靠那圈红边：它只动 opacity，本来合规，一条不许碰 */
    assert.ok(/\.fx-hitflash-me \{/.test(css), ".fx-hitflash-me 的形状变了：tests/rules.test.cjs 认这个形状");
    assert.ok(/#player-stat-box\.fx-hitflash-me::after\s*\{[\s\S]{0,300}?border: 3px solid rgba\(239, 68, 68, \.9\)/.test(css),
        "那圈 3px 红边没了：红晕关掉之后它就是「玩家挨了一下」唯一的红色反馈");
    /* 尺子要用「声明位置」的形状：盘上那两处 outline-color 都只出现在作者注释里（旧方案留档 + 本表④的留档），
       后面紧跟冒号才算真写回了一条声明；用宽松的 "outline-color … animation" 会把注释里的词也误判成动画。 */
    assert.ok(!/outline-color\s*:/.test(css), "outline-color 被写成了一条真声明（后面跟冒号）：那是不可合成属性，P005 明确请回来的反面");
    /* 余烬那道 JS 闸：读 <html> 上的类，且对 documentElement 判空（桩里没有它） */
    assert.ok(/const rmOn = !!de && \(de\.classList\.contains\("reduce-motion"\) \|\| de\.classList\.contains\("reduce-motion-os"\)\);/.test(uiSrc),
        "Step 6 的减动效闸不认那两个类、或漏了对 documentElement 的判空：桩里没有 documentElement，漏了会被 safe() 吞成 errors 非空");
    assert.ok(/if \(!rmOn && uiOpts\.skillFx && GAME && GAME\.player\) \{/.test(uiSrc),
        "余烬的收集条件没叠上 !rmOn：减动效下 Canvas 那层还在冒火苗");
    assert.ok(!/auraStopAll/.test(uiSrc.slice(uiSrc.indexOf("function syncAuraEmbersAll"), uiSrc.indexOf("function syncAuraEmbersAll") + 1400)),
        "syncAuraEmbersAll 里改调 auraStopAll：那会连地图按坐标锚注册的余烬一起冻掉（tests/aura-canvas.test.cjs 钉着不误伤）");
});

/* ---------- ⚙️ 那颗开关归在 🖼️ 组 ---------- */
test("♿ 开关排在「🖼️ 画面与音效」组里，不在 ⚔️ 战斗组", () => {
    const htmlSrc = read("index.html");
    const groupAt = htmlSrc.indexOf('class="pop-group-label">🖼️');
    const idAt = htmlSrc.indexOf('id="opt-reduce-motion"');
    assert.ok(groupAt > 0 && idAt > groupAt, "♿ 减弱动效没排在 🖼️ 画面与音效组里：减动效是画面呈现，不是战斗节奏");
    assert.ok(htmlSrc.indexOf('id="opt-skill-fx"') < groupAt,
        "♿ 这行被放到了 ⚔️ 那一组：那里 #opt-skill-fx 的 label 被 tests/battlefx.test.cjs 逐条钉着，两行相邻最容易合并改错");
});
