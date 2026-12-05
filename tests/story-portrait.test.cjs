/* =========================================================
 * 剧情视图渲染护栏（无 DOM：jQuery 打桩成录音机，真跑 play() 这条路）
 *  盯两件用户可见的事：① 正文真的写进了 #narrative-text；② 立绘走的是
 *  战斗台那套 svg-templates.js，不再是 .text("🐭👑") 那种 emoji 字符串。
 *  只断言源码里有那句话不算验渲染——这里要求"渲染出来的字符串"本身。
 * 运行：node --test tests/story-portrait.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

/* ---- 录音机版 jQuery：任何链式方法都被吸收并按选择器记下来 ---- */
const calls = {};                       /* selector -> [[method, arg], ...] */
function record(sel, m, a) {
    (calls[sel] = calls[sel] || []).push([m, a[0]]);
}
function mk(sel) {
    const base = {
        hasClass: () => true,            /* 让 #narrative-view 走"本层刚亮起来"那条分支 */
        closest: () => ({ length: 0 }),
        length: 0,
    };
    const handler = {
        get(t, k) {
            if (k in t) return t[k];
            if (k === Symbol.toPrimitive || k === "toString") return () => sel;
            t[k] = (...a) => { record(sel, String(k), a); return api; };
            return t[k];
        },
    };
    const api = new Proxy(base, handler);
    return api;
}
const $ = (sel) => (typeof sel === "string" && sel[0] === "#" ? mk(sel) : mk("<html>"));

global.window = global;
global.jQuery = $;
/* 立绘模板要真跑：story.js 只认 window.SvgTemplates */
require(path.join(__dirname, "../js/core/util.js"));
require(path.join(__dirname, "../js/core/state.js"));
require(path.join(__dirname, "../js/map/mapdata.js"));
require(path.join(__dirname, "../js/core/terrain.js"));
require(path.join(__dirname, "../js/svg-templates.js"));
require(path.join(__dirname, "../story.js"));

const StoryEngine = global.StoryEngine;
const StoryState = global.StoryState;
StoryEngine.init();
StoryState.auto = false;               /* 不许自动播放定时器把测试进程吊住 */

const lastCall = (sel, m) => {
    const list = (calls[sel] || []).filter((c) => c[0] === m);
    return list.length ? list[list.length - 1][1] : null;
};
const clear = () => Object.keys(calls).forEach((k) => delete calls[k]);

test("🐉 剧情节点渲染出真 SVG 立绘：生肖与阶位从节点 id 换算，不再是一串 emoji", () => {
    clear();
    assert.ok(StoryEngine.play("rat_pre"), "rat_pre 播不出来");
    assert.match(String(lastCall("#narrative-portrait", "html")), /<svg[\s\S]*data-zodiac="鼠"/,
        "#narrative-portrait 没收到 SVG（还是 .text(emoji)？）");
    assert.match(String(lastCall("#narrative-portrait", "html")), /data-rank="王"/, "立绘阶位不是王");
});

test("📖 章首卡仍旧只有 emoji：护栏不许把旁白的章卡换成敌人立绘", () => {
    clear();
    assert.ok(StoryEngine.nodes.rat_chapter, "章首卡节点本身没了，这条护栏成了空转");
    assert.strictEqual(StoryEngine.nodes.rat_chapter.type, "chapter");
    StoryEngine.play("rat_chapter");
    assert.strictEqual(lastCall("#narrative-portrait", "html"), null, "章首卡被换成了 SVG 敌人立绘");
    assert.strictEqual(lastCall("#narrative-portrait", "text"), "📖", "章首卡的 emoji 兜底没写");
});

test("📜 璃月传音换成龙脸：她不是任何一界的王", () => {
    clear();
    StoryEngine.play("rat_liyue");
    const art = String(lastCall("#narrative-portrait", "html"));
    assert.match(art, /data-zodiac="龙"/, `璃月的立绘生肖不对：${art.slice(0, 90)}`);
    assert.match(art, /data-rank="普通"/, `璃月不该挂王/公主的阶位环：${art.slice(0, 90)}`);
});

test("✋ 套不出生肖的节点仍走 emoji 兜底，且正文逐字落到 #narrative-text", () => {
    clear();
    StoryEngine.play("prologue_1");
    assert.strictEqual(lastCall("#narrative-portrait", "html"), null, "序章被换成了 SVG 立绘");
    assert.ok(String(lastCall("#narrative-portrait", "text")).length > 0, "序章连 emoji 兜底都没写");
    const full = StoryEngine.nodes.prologue_1.text;
    StoryEngine.skipOrAdvance();                 /* 打字机跳过 = 立即全文，顺带清掉 interval */
    assert.strictEqual(lastCall("#narrative-text", "text"), full, "正文没有完整落到 #narrative-text");
});

test("🖤 正文的浅色只能来自 --cn-paper：注释里混进 */ 会把它整条吃掉", () => {
    const fs = require("node:fs");
    const css = fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8");
    const opens = (css.match(/\/\*/g) || []).length;
    const closes = (css.match(/\*\//g) || []).length;
    assert.strictEqual(opens, closes, `styles.css 注释不配对：开 ${opens}、闭 ${closes} —— 多出来的 */ 会把紧跟其后的第一条声明一起吞掉`);
    assert.match(css, /^\s*--cn-paper:\s*#[0-9a-fA-F]{6}\s*;/m, "--cn-paper 这条声明不见了（剧情正文会变成墨色压在墨底上）");
    const used = new Set([...css.matchAll(/var\((--cn-[a-z-]+)/g)].map((m) => m[1]));
    const declared = new Set([...css.matchAll(/(^|[\s;{])(--cn-[a-z-]+)\s*:/gm)].map((m) => m[2]));
    used.forEach((v) => assert.ok(declared.has(v), `用了没声明的色板变量 ${v}`));
});

/* P005 §T15 的渲染半边：#15 动的是 .chapter-title 的 keyframes，而全仓库对 chapter-title
   此前零测试引用 —— 先钉住"这个类真被挂上/真被摘掉、标题真落到 #narrative-speaker"，
   否则砍动画腿的改动连靶子有没有人在都不知道了。属性侧（letter-spacing 退出 keyframes）
   由 tests/rules.test.cjs 的 P005 #15 那条量。 */
const speakerHad = (m, v) => (calls["#narrative-speaker"] || []).some((c) => c[0] === m && c[1] === v);

test("📖 章首卡真把标题写进 #narrative-speaker 并挂上 chapter-title（动画的靶子确实存在）", () => {
    clear();
    const node = StoryEngine.nodes.rat_chapter;
    assert.ok(node && node.type === "chapter" && node.title, "章首卡节点没有 title，这条断言会空转");
    StoryEngine.play("rat_chapter");
    assert.strictEqual(lastCall("#narrative-speaker", "text"), node.title,
        `章标题没落到 #narrative-speaker：${lastCall("#narrative-speaker", "text")}`);
    assert.ok(speakerHad("addClass", "chapter-title"),
        "章标题没挂上 chapter-title：砍掉 letter-spacing 那条腿之后，0.8s 的 chapterIn 连靶子都没有");
    clear();
    StoryEngine.play("rat_pre");
    assert.ok(speakerHad("removeClass", "chapter-title"),
        "翻回普通旁白后 chapter-title 没摘掉：标题态会一直挂着，普通说话人也跟着吃章节排版");
    assert.ok(!speakerHad("addClass", "chapter-title"), "普通旁白节点又挂了一次 chapter-title");
});
