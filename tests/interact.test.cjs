"use strict";
/* =========================================================
 * 🖌 交互字形与靠近/悬停反馈的护栏（纯表现层）
 * 运行：node --test tests/interact.test.cjs
 * 盯住五件事：
 *   ① ENT_VIEW 的 key 集合与条数一字不变，每支都还留着 label / emoji 兜底；
 *   ② 每条分支都画得出**非 emoji** 的墨线图形，且只用 MapMarks.COLORS 那九色；
 *   ③ 轮廓两两不同（玩家分得开）；
 *   ④ 减弱动效下静止（呼吸归零、抬升停在固定 2px、光圈照旧），nearK 是纯读；
 *   ⑤ MapProps 缺席 / 开关关掉 / 自报不认 / 自己抛异常——一律不崩。
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const fs = require("node:fs");

const ROOT = path.join(__dirname, "..");
const noop = () => {};

/* ---------- DOM 桩：gamemap.js 只在模块顶层挂监听、读 document ---------- */
function makeEl(id) {
    const cls = new Set(id === "map-view" ? ["d-none"] : []);
    return {
        id, textContent: "", clientWidth: 800, clientHeight: 460, width: 0, height: 0,
        style: { setProperty(k, v) { this[k] = v; } },
        classList: {
            add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c),
            toggle: (c, on) => { if (on === undefined) on = !cls.has(c); on ? cls.add(c) : cls.delete(c); return on; }
        },
        addEventListener: noop,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 460 }),
        getContext: () => null
    };
}
const els = {};
const rmClasses = new Set();
globalThis.document = {
    hidden: false, visibilityState: "visible",
    getElementById: (id) => (els[id] = els[id] || makeEl(id)),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: noop,
    documentElement: { classList: { contains: (c) => rmClasses.has(c) } }
};
globalThis.addEventListener = noop;
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = noop;
globalThis.devicePixelRatio = 1;

require(path.join(ROOT, "js/core/state.js"));
require(path.join(ROOT, "js/core/cavedata.js"));
require(path.join(ROOT, "js/map/mapdata.js"));
require(path.join(ROOT, "js/core/terrain.js"));
globalThis.currentChapterIndex = () => 1;
globalThis.isKingUnlocked = () => true;
globalThis.GameLog = { push: noop, scoped() { return this; } };
globalThis.GameViews = { sync: noop };
globalThis.uiOpts = {};
require(path.join(ROOT, "js/map/gamemap.js"));
const GameMap = globalThis.GameMap;
const IX = GameMap.interact;

/* 色板只读 mapmarks.js 导出的那九色——本文件自己不写一份 */
require(path.join(ROOT, "js/sprites/mapmarks.js"));
const NINE = Object.values(globalThis.MapMarks.COLORS);
assert.strictEqual(NINE.length, 9, "MapMarks.COLORS 该是九色");

const MAP_SRC = fs.readFileSync(path.join(ROOT, "js/map/gamemap.js"), "utf8");
const TRIGGER_DIST = Number(/const TRIGGER_DIST = ([\d.]+);/.exec(MAP_SRC)[1]);

/* ---------- 记录型画布：把每一笔与每一种颜色都留下来 ---------- */
const fx = (v) => Number(v).toFixed(2);
function recCtx() {
    const ops = [];
    const colors = new Set();
    const st = { fillStyle: "", strokeStyle: "", lineWidth: 1, globalAlpha: 1, font: "", textAlign: "", textBaseline: "", lineJoin: "", lineCap: "" };
    const api = {
        beginPath: () => ops.push("beginPath"),
        closePath: () => ops.push("closePath"),
        moveTo: (x, y) => ops.push("M" + fx(x) + "," + fx(y)),
        lineTo: (x, y) => ops.push("L" + fx(x) + "," + fx(y)),
        quadraticCurveTo: (a, b, c, d) => ops.push("Q" + [a, b, c, d].map(fx).join(",")),
        bezierCurveTo: (...a) => ops.push("C" + a.map(fx).join(",")),
        arc: (x, y, r) => ops.push("A" + fx(x) + "," + fx(y) + "," + fx(r)),
        ellipse: (...a) => ops.push("E" + a.map(fx).join(",")),
        rect: (x, y, w, h) => ops.push("R" + [x, y, w, h].map(fx).join(",")),
        fill: () => ops.push("fill<" + st.fillStyle + ">"),
        stroke: () => ops.push("stroke<" + st.strokeStyle + "|" + fx(st.lineWidth) + ">"),
        fillRect: (x, y, w, h) => ops.push("fillRect<" + st.fillStyle + ">" + [x, y, w, h].map(fx).join(",")),
        strokeRect: (x, y, w, h) => ops.push("strokeRect<" + st.strokeStyle + ">" + [x, y, w, h].map(fx).join(",")),
        fillText: (t) => ops.push("fillText<" + t + ">"),
        strokeText: (t) => ops.push("strokeText<" + t + ">"),
        save: () => ops.push("save"),
        restore: () => ops.push("restore"),
        translate: (x, y) => ops.push("T" + fx(x) + "," + fx(y)),
        scale: (x, y) => ops.push("S" + fx(x) + "," + fx(y)),
        rotate: (a) => ops.push("Rot" + Number(a).toFixed(3)),
        setLineDash: (a) => ops.push("dash" + JSON.stringify(a)),
        setTransform: noop,
        clearRect: noop,
        measureText: (t) => ({ width: String(t).length * 12 })
    };
    const ctx = new Proxy(api, {
        get: (t, k) => (k in t ? t[k] : st[k]),
        set: (t, k, v) => {
            if (k === "fillStyle" || k === "strokeStyle") colors.add(String(v));
            st[k] = v;
            ops.push("set " + k + "=" + v);
            return true;
        }
    });
    return { ctx, ops, colors };
}

/* 全部要画的形状：ENT_VIEW 十支 + item:lamp + 砍砸格的另两种材质（缺材质那一支就是大树） */
const CASES = [
    ...Object.keys(IX.views).map((k) => [k, { kind: k, material: null }]),
    ["item:lamp", { kind: "item", item: "lamp" }],
    ["carve:rock", { kind: "carve", material: "rock" }],
    ["carve:raftwood", { kind: "carve", material: "raftwood" }]
];
const draw = (e) => { const r = recCtx(); const ok = IX.drawFace(r.ctx, e, 40, 40, 24, 1000); return { ok, ops: r.ops, colors: r.colors }; };

test("🖌 ENT_VIEW：key 集合与条数一字不变，每支都留着 label/emoji 兜底并新增 shape", () => {
    const V = IX.views;
    assert.deepStrictEqual(Object.keys(V).sort(),
        ["buried", "cache", "carve", "chest", "door", "gate", "grove", "herb", "shrine", "trap"],
        "ENT_VIEW 的 key 集合变了：漏一支就有一类实体顶错脸");
    assert.strictEqual(Object.keys(V).length, 10, "ENT_VIEW 该是十条分支");
    Object.keys(V).forEach((k) => {
        assert.ok(typeof V[k].label === "string" && V[k].label.length > 0, k + " 丢了 label");
        assert.ok(typeof V[k].emoji === "string" && V[k].emoji.length > 0, k + " 丢了 emoji 兜底");
        assert.ok(typeof V[k].shape === "string" && V[k].shape.length > 0, k + " 没有 shape");
        assert.ok(IX.shapes().includes(V[k].shape), k + " 的 shape 在字形表里找不到");
    });
    /* 照妖灯不是 ENT_VIEW 的 key（key 集合不许动），它是 entView 里那一支 */
    assert.ok(IX.shapes().includes("lamp"), "item:lamp 的圆灯笼没进字形表");
    assert.strictEqual(IX.shapeOf({ kind: "item", item: "lamp" }), "lamp");
    /* 这一层只接管 ENT_VIEW 那几类：敌人/村民/界兽/别的道具照旧走原来的画法 */
    assert.strictEqual(IX.shapeOf({ kind: "item", item: "shoe" }), null);
    assert.strictEqual(IX.shapeOf({ kind: "enemy" }), null);
    assert.strictEqual(IX.shapeOf({ kind: "npc" }), null);
    assert.strictEqual(IX.shapeOf({ kind: "beast" }), null);
    assert.strictEqual(IX.shapeOf(null), null);
});

test("🖌 每条分支都画得出非 emoji 的墨线图形，且只用 MapMarks.COLORS 那九色", () => {
    CASES.forEach(([name, e]) => {
        const r = draw(e);
        assert.strictEqual(r.ok, true, name + " 没画出来（回落 emoji 了）");
        assert.ok(!r.ops.some((o) => o.indexOf("fillText") === 0), name + " 还在用 emoji 脸");
        assert.ok(r.ops.some((o) => o.indexOf("fill<") === 0 || o.indexOf("fillRect<") === 0), name + " 一笔填充都没有");
        assert.ok(r.ops.some((o) => o.indexOf("stroke<") === 0 || o.indexOf("strokeRect<") === 0), name + " 一笔墨线都没有");
        const off = [...r.colors].filter((c) => NINE.indexOf(c) === -1);
        assert.deepStrictEqual(off, [], name + " 用了九色之外的颜色：" + off.join(","));
    });
});

test("🖌 轮廓两两不同：任取两种，画出来的笔顺序列都不许一样", () => {
    const sig = {};
    CASES.forEach(([name, e]) => { sig[name] = draw(e).ops.join("|"); });
    const names = Object.keys(sig);
    for (let i = 0; i < names.length; i++) {
        for (let j = i + 1; j < names.length; j++) {
            assert.notStrictEqual(sig[names[i]], sig[names[j]],
                names[i] + " 与 " + names[j] + " 画出来一模一样：玩家分不出这两样");
        }
    }
});

test("🖌 色板只读 MapMarks.COLORS：它缺席时整层不画、照旧回落 emoji，且不抛异常", () => {
    const keep = globalThis.MapMarks;
    delete globalThis.MapMarks;
    try {
        const r = recCtx();
        assert.strictEqual(IX.drawFace(r.ctx, { kind: "chest" }, 40, 40, 24, 1000), false);
        assert.strictEqual(r.ops.length, 0, "色板缺席却动了笔");
    } finally {
        globalThis.MapMarks = keep;
    }
});

test("🖌 靠近强度由 TRIGGER_DIST 现推：圈内满、圈外衰减到 0，界兽/破封门/架开渡口/让开的敌人/埋物不给反应", () => {
    const S = GameMap.state;
    S.player = { x: 100, y: 100, dir: 1, moving: false, running: false };
    const TILE = globalThis.GameMapData.TILE;
    assert.strictEqual(IX.nearTiles, TRIGGER_DIST * 2.4, "外圈不是由 TRIGGER_DIST 现推的");
    const at = (tiles) => IX.nearK({ kind: "chest", x: 100 + tiles * TILE, y: 100 });
    assert.strictEqual(at(0), 1, "脚下该满强度");
    assert.strictEqual(at(TRIGGER_DIST), 1, "接触判定那一圈该满强度");
    assert.strictEqual(at(TRIGGER_DIST * 2.4), 0, "外圈上该衰减到 0");
    assert.strictEqual(at(TRIGGER_DIST * 5), 0, "圈外该是 0");
    const mid = at((TRIGGER_DIST + TRIGGER_DIST * 2.4) / 2);
    assert.ok(mid > 0 && mid < 1, "圈与外圈之间该是半强度，实得 " + mid);
    /* 一圈都不给反应的那几位 */
    assert.strictEqual(IX.nearK({ kind: "beast", x: 100, y: 100 }), 0, "界兽不该有靠近反应");
    assert.strictEqual(IX.nearK({ kind: "door", broken: true, x: 100, y: 100 }), 0, "已破封的门不该有靠近反应");
    assert.strictEqual(IX.nearK({ kind: "gate", open: true, x: 100, y: 100 }), 0, "架开的渡口不该有靠近反应");
    assert.strictEqual(IX.nearK({ kind: "enemy", yielded: true, x: 100, y: 100 }), 0, "让开的敌人不该有靠近反应");
    assert.strictEqual(IX.nearK({ kind: "buried", x: 100, y: 100 }), 0, "埋物给光圈等于把找物的答案钉在图上");
    /* 没破封的门、没架开的渡口、没让开的敌人照旧给反应 */
    assert.strictEqual(IX.nearK({ kind: "door", x: 100, y: 100 }), 1);
    assert.strictEqual(IX.nearK({ kind: "gate", x: 100, y: 100 }), 1);
    assert.strictEqual(IX.nearK({ kind: "enemy", x: 100, y: 100 }), 1);
});

test("🖌 nearK 是纯读：连着问一百遍，S 与实体一个字节都不变", () => {
    const S = GameMap.state;
    S.player = { x: 100, y: 100, dir: 1, moving: false, running: false };
    const e = { kind: "chest", x: 120, y: 100, phase: 0.5, label: "宝箱", emoji: "🎁", id: "c1" };
    const snap = () => JSON.stringify({
        player: S.player, ent: e, keys: Object.keys(S).sort(), n: Object.keys(S).length,
        lockUntil: S.lockUntil, fx: S.fx, dust: S.dust, footprints: S.footprints, smokes: S.smokes, lead: S.lead
    });
    const before = snap();
    for (let i = 0; i < 100; i++) IX.nearK(e);
    assert.strictEqual(snap(), before, "nearK 写了状态：表现层不许记账");
});

test("♿ 减弱动效下静止：呼吸归零、抬升停在固定 2px、光圈照旧", () => {
    const e = { kind: "chest", x: 0, y: 0, phase: 1.3 };
    const S = GameMap.state;
    S.player = { x: 0, y: 0 };
    /* 没开减动效：呼吸跟着帧钟走 */
    globalThis.uiOpts = { reduceMotion: false };
    rmClasses.clear();
    assert.strictEqual(IX.reduceMotion(), false);
    assert.notStrictEqual(IX.nearBreathe(1000, e), IX.nearBreathe(1400, e), "没开减动效时呼吸不该是常数");
    const moving = IX.nearLift(1, 1000, e);
    assert.ok(moving > 2 && moving <= 3, "常态抬升该在 2~3px，实得 " + moving);
    /* ⚙️ 那颗开关：呼吸归零、抬升停在固定 2px */
    globalThis.uiOpts = { reduceMotion: true };
    assert.strictEqual(IX.reduceMotion(), true);
    assert.strictEqual(IX.nearBreathe(1000, e), 0, "减弱动效下呼吸该归零");
    assert.strictEqual(IX.nearBreathe(99999, e), 0);
    assert.strictEqual(IX.nearLift(1, 1000, e), 2, "减弱动效下抬升该停在固定 2px");
    assert.strictEqual(IX.nearLift(1, 99999, e), 2);
    /* 光圈照旧：强度与动效开关无关 */
    assert.strictEqual(IX.nearK({ kind: "chest", x: 0, y: 0 }), 1, "减弱动效不该把光圈一起关掉");
    /* <html> 上那两个类是同一把尺（ui.js 挂的那两枚） */
    globalThis.uiOpts = { reduceMotion: false };
    rmClasses.add("reduce-motion");
    assert.strictEqual(IX.reduceMotion(), true, "⚙️ 挂的 .reduce-motion 没被认出来");
    rmClasses.clear();
    rmClasses.add("reduce-motion-os");
    assert.strictEqual(IX.reduceMotion(), true, "系统偏好那半个入口没被认出来");
    rmClasses.clear();
    assert.strictEqual(IX.reduceMotion(), false);
    globalThis.uiOpts = {};
});

test("🖌 MapProps 缺席 / 开关关掉 / 自报不认 / 自己抛异常——一律不崩，照旧画本文件的手绘脸", () => {
    const trio = [{ kind: "carve", material: "rock" }, { kind: "grove" }, { kind: "gate" }];
    const run = () => trio.map((e) => draw(e).ok);
    const boom = () => { throw new Error("props 炸了"); };
    try {
        delete globalThis.MapProps;
        assert.deepStrictEqual(run(), [true, true, true], "MapProps 缺席时崩了或没画出来");
        globalThis.MapProps = { enabled: () => true, kindsOf: () => ["carve", "grove", "gate"], draw: boom };
        assert.deepStrictEqual(run(), [true, true, true], "MapProps.draw 抛异常时没兜住");
        globalThis.MapProps = { enabled: () => true, kindsOf: () => ["sparrow"], draw: boom };
        assert.deepStrictEqual(run(), [true, true, true], "kindsOf 自报不认时不该去调它的 draw");
        globalThis.MapProps = { enabled: () => false, kindsOf: () => ["carve", "grove", "gate"], draw: boom };
        assert.deepStrictEqual(run(), [true, true, true], "开关关掉时不该去调它的 draw");
        globalThis.MapProps = { kindsOf: () => ["carve", "grove", "gate"], draw: boom };
        assert.deepStrictEqual(run(), [true, true, true], "没有 enabled() 时不该去调它的 draw");
        /* 真认得：借它的画法 */
        let used = 0;
        globalThis.MapProps = {
            enabled: () => true, kindsOf: () => ["carve", "grove", "gate"],
            draw: (ctx, frame, kind, px, py) => { used++; ctx.fillStyle = NINE[0]; ctx.fillRect(px - 4, py - 4, 8, 8); return true; }
        };
        assert.deepStrictEqual(run(), [true, true, true]);
        assert.strictEqual(used, 3, "MapProps 真认得时该借它的画法");
    } finally {
        delete globalThis.MapProps;
    }
});

test("🖌 表现层源码护栏：不带 shadowBlur/shadowColor、不新增 Math.random、不碰存档与判定", () => {
    const at = MAP_SRC.indexOf("交互字形与靠近/悬停反馈");
    assert.ok(at > 0, "找不到交互字形那一段");
    const seg = MAP_SRC.slice(at, MAP_SRC.indexOf("地图迷雾：视野内点亮"));
    assert.ok(seg.length > 200, "那一段被截短了，检查切片");
    assert.ok(!/shadowBlur\s*=|shadowColor\s*=/.test(seg), "旧性能问题回来了：别用 shadowBlur / shadowColor");
    assert.ok(!/Math\.random/.test(seg), "新增了 Math.random：要随机先找文件里已有的确定性哈希");
    assert.ok(!/localStorage|mapState|runSalt/.test(seg), "表现层碰了存档");
    assert.ok(!/checkContacts\s*\(/.test(seg), "表现层去碰接触判定了");
    assert.ok(!/TRIGGER_DIST\s*=[^=]/.test(seg), "TRIGGER_DIST 只许读不许改");
    /* 唯一入口：色板只读 MapMarks.COLORS，源码里不许再写一份九色字面量 */
    assert.ok(/root\.MapMarks/.test(seg) && /MM\.COLORS/.test(seg), "色板不是从 MapMarks.COLORS 读的");
    ["#1b1815", "#f5efe1", "#c1272d", "#2e6b8a", "#3f7d5c", "#c9a227", "#b08a3e", "#8a5a3c", "#6f7f8a"].forEach((hex) =>
        assert.ok(seg.indexOf(hex) === -1, "九色被抄了一份字面量：" + hex));
});

test("🖌 styles.css 追加的那一截是纯静态：不带 animation / transition / 媒体块", () => {
    const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
    const at = css.indexOf("🖌 交互反馈");
    assert.ok(at > 0, "styles.css 末尾那一截找不到了");
    const seg = css.slice(at);
    assert.ok(!/animation\s*:/.test(seg), "追加的那一截带了 animation");
    assert.ok(!/transition\s*:/.test(seg), "追加的那一截带了 transition");
    assert.ok(!/@media/.test(seg), "追加的那一截带了媒体块（减动效媒体块全站只许 1 个）");
    assert.ok(!/outline-color\s*:/.test(seg), "追加的那一截写了不可合成的 outline-color");
    assert.ok(!/prefers-reduced-motion/.test(seg), "追加的那一截又抄了一遍减动效入口");
    assert.ok(/map-canvas--pointing/.test(seg), "手型光标那一枚类没接上");
});
