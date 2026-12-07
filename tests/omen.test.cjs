/* 偶发景象（js/sprites/mapmarks.js 的 OMENS / drawOmen / omensAt）的护栏：
   12 种景象各有生命周期、都是 (格坐标, ts) 的纯函数；同屏有配额；减动效下完全静止；
   开关关掉一笔不画；未知 kind 回 false；现有导出的签名与行为一个字没动。 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "js/sprites/mapmarks.js");
const MapData = require(path.join(ROOT, "js/map/mapdata.js"));
require(SRC);
const MapMarks = globalThis.MapMarks;

const NINE = ["INK", "PAPER", "CINNABAR", "AZURITE", "MALACHITE", "GAMBOGE", "BRONZE", "OCHRE", "SLATE"];
const KINDS = MapMarks.OMEN_KINDS;
const TILE = 32;

/* 录下每一次调用的假画布：方法调用与属性赋值都进 calls */
function recCtx() {
    const calls = [];
    const ctx = { calls };
    ["save", "restore", "translate", "scale", "rotate", "beginPath", "moveTo", "lineTo", "quadraticCurveTo",
        "bezierCurveTo", "arc", "ellipse", "rect", "closePath", "fill", "stroke", "clip", "setLineDash"
    ].forEach((m) => { ctx[m] = (...args) => { calls.push([m, ...args]); }; });
    const props = { globalAlpha: 1, strokeStyle: "#000000", fillStyle: "#000000", lineWidth: 1, lineCap: "butt", lineJoin: "miter" };
    Object.keys(props).forEach((p) => {
        let v = props[p];
        Object.defineProperty(ctx, p, {
            enumerable: true, configurable: true,
            get: () => v,
            set: (x) => { v = x; calls.push(["=" + p, x]); }
        });
    });
    return ctx;
}

/* 默认帧：30×30 的视野，配额放开（omenCap 很大），方便把每一种都扫出来 */
function frame(over) {
    return Object.assign({ tile: TILE, ox: 0, oy: 0, x0: 0, y0: 0, x1: 29, y1: 29, omenCap: 9999 }, over || {});
}

/* 扫出一个「这一格此刻真排到这一景」的现场；扫不到就抛。
   取的是这一段连续在场时间的中点——那是「盛」的那一帧，不拿刚冒头的一帧充数。 */
function findActive(kind) {
    const f = frame();
    for (let ts = 0; ts < 120000; ts += 500) {
        for (let y = f.y0; y <= f.y1; y++) {
            for (let x = f.x0; x <= f.x1; x++) {
                if (MapMarks.omensAt(f, x, y, ts).indexOf(kind) < 0) continue;
                let b = ts;
                while (b + 50 < ts + 30000 && MapMarks.omensAt(f, x, y, b + 50).indexOf(kind) >= 0) b += 50;
                return { frame: f, x, y, ts: Math.round((ts + b) / 2), kind };
            }
        }
    }
    throw new Error("扫不到 " + kind + "：密度太低还是排期坏了？");
}

function render(kind, x, y, ts, over) {
    const f = frame(over);
    const ctx = recCtx();
    const ok = MapMarks.drawOmen(ctx, f, kind, x * f.tile + f.ox, y * f.tile + f.oy, ts);
    return { ok, calls: ctx.calls, frame: f };
}

/* 画法轮廓：只看「按什么顺序填了什么颜色、描了什么颜色」，不看坐标——
   两景若连下笔顺序与配色都一样，那才是真撞脸 */
function profileSig(calls) {
    const out = [];
    let fill = "", stroke = "";
    calls.forEach((c) => {
        if (c[0] === "=fillStyle") fill = c[1];
        else if (c[0] === "=strokeStyle") stroke = c[1];
        else if (c[0] === "fill") out.push("fill:" + fill);
        else if (c[0] === "stroke") out.push("stroke:" + stroke);
        else if (c[0] === "clip") out.push("clip");
    });
    return out.join(" ");
}

test("景象表：12 种，生命周期字段齐全且自洽", () => {
    assert.equal(KINDS.length, 12);
    assert.equal(new Set(KINDS).size, 12);
    assert.deepEqual(Object.keys(MapMarks.OMENS).sort(), KINDS.slice().sort());
    KINDS.forEach((k) => {
        const o = MapMarks.OMENS[k];
        assert.equal(typeof o.paint, "function", k + " 缺画法");
        assert.ok(typeof o.label === "string" && o.label.length > 0, k + " 缺中文名");
        assert.ok(o.period > 0 && o.life > 0 && o.life < o.period, k + " 的 life 应落在 (0, period) 里");
        assert.ok(o.density > 0 && o.density < 1, k + " 的 density 应在 (0,1)");
        assert.ok(Number.isInteger(o.salt), k + " 的 salt 应是整数");
        assert.ok(o.fin > 0 && o.fout > 0 && o.fin + o.fout < 1, k + " 的出现段与消散段之间得留出盛期");
        assert.ok(o.reach > 0 && o.reach <= 2.4, k + " 的漂移半径应有限（不许越出画布）");
    });
});

test("12 种景象都画得出来，且两两不同", () => {
    const profiles = {};
    KINDS.forEach((k) => {
        const hit = findActive(k);
        const r = render(k, hit.x, hit.y, hit.ts);
        assert.equal(r.ok, true, k + " 应画得出来");
        const pens = r.calls.filter((c) => c[0] === "fill" || c[0] === "stroke").length;
        assert.ok(pens >= 3, k + " 画出来的东西太少（" + pens + " 笔）");
        profiles[k] = profileSig(r.calls);
    });
    assert.equal(new Set(Object.values(profiles)).size, 12,
        "有景象的下笔顺序与配色撞脸了：\n" + JSON.stringify(profiles, null, 1));
});

test("确定性：同一 (格, ts) 两次画出来一字不差（中间插一帧别的也不许变）", () => {
    KINDS.forEach((k) => {
        const hit = findActive(k);
        const a = render(k, hit.x, hit.y, hit.ts);
        assert.equal(a.ok, true, k + " 应画得出来");
        render(k, hit.x, hit.y, hit.ts + 777);          /* 把排期缓存冲掉 */
        const b = render(k, hit.x, hit.y, hit.ts);
        assert.equal(b.ok, true, k + " 第二次应照旧画得出来");
        assert.deepEqual(a.calls, b.calls, k + " 两次画出来不一样");
    });
});

test("生命周期成立：同一格同一景，ts 变了画面就变；且确有出现与消散", () => {
    KINDS.forEach((k) => {
        const hit = findActive(k);
        const o = MapMarks.OMENS[k];
        const step = Math.max(20, Math.round(o.life / 16));
        const seen = [];
        for (let d = -8; d <= 8; d++) {
            const ts = hit.ts + d * step;
            if (ts < 0) continue;
            const r = render(k, hit.x, hit.y, ts);
            if (r.ok) seen.push(JSON.stringify(r.calls));
        }
        assert.ok(seen.length >= 2, k + " 扫不到两帧活着的画面");
        assert.ok(new Set(seen).size >= 2, k + " 不同 ts 画出来一模一样——生命周期没动起来");

        let off = 0;
        const stride = Math.max(50, Math.round(o.period / 24));
        for (let ts = 0; ts < o.period * 2; ts += stride) {
            if (!render(k, hit.x, hit.y, ts).ok) off++;
        }
        assert.ok(off > 0, k + " 从不消散：一直画着");
    });
});

test("减弱动效只认 frame.reduceMotion：定格成同一帧，不漂移不闪烁，且不读全局开关", () => {
    KINDS.forEach((k) => {
        const hit = findActive(k);
        const step = Math.max(20, Math.round(MapMarks.OMENS[k].life / 16));
        const frozen = [], moving = [];
        for (let d = -4; d <= 4; d++) {
            const ts = hit.ts + d * step;
            if (ts < 0) continue;
            const a = render(k, hit.x, hit.y, ts, { reduceMotion: true });
            const b = render(k, hit.x, hit.y, ts);
            if (a.ok) frozen.push(JSON.stringify(a.calls));
            if (b.ok) moving.push(JSON.stringify(b.calls));
        }
        assert.ok(frozen.length >= 2, k + " 减弱动效下扫不到两帧");
        assert.equal(new Set(frozen).size, 1, k + " 减弱动效下仍在动");
        assert.ok(new Set(moving).size >= 2, k + " 正常档没动（对照）");
    });
    /* 缺省就是「照常动」：不传这个字段不许被当成定格 */
    const hit = findActive("birds");
    const plain = render("birds", hit.x, hit.y, hit.ts);
    const later = render("birds", hit.x, hit.y, hit.ts + 200);
    assert.equal(plain.ok, true);
    assert.equal(later.ok, true);
    assert.notDeepEqual(plain.calls, later.calls, "不传 reduceMotion 时被误当成定格");

    const bare = fs.readFileSync(SRC, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const at = bare.indexOf("const OMEN_CAP");
    assert.ok(at > 0, "找不到景象层");
    const omen = bare.slice(at, bare.indexOf("root.MapMarks = {"));
    assert.match(omen, /frame\.reduceMotion/, "景象层没有 frame.reduceMotion 这个入口");
    assert.equal(/uiOpts\.reduceMotion/.test(omen), false, "景象层擅自读了全局减动效开关");
    assert.equal(/matchMedia|classList|documentElement/.test(omen), false, "景象层擅自读了系统偏好或 <html> 上的类");
});

test("开关关掉：omensAt 回空数组、drawOmen 一笔不画", () => {
    const hit = findActive("fireflies");
    const saved = globalThis.uiOpts;
    globalThis.uiOpts = { mapMarks: false };
    try {
        assert.equal(MapMarks.enabled(), false);
        assert.deepEqual(MapMarks.omensAt(hit.frame, hit.x, hit.y, hit.ts), []);
        KINDS.forEach((k) => {
            const ctx = recCtx();
            assert.equal(MapMarks.drawOmen(ctx, hit.frame, k, hit.x * TILE, hit.y * TILE, hit.ts), false, k + " 关掉开关仍回 true");
            assert.equal(ctx.calls.length, 0, k + " 关掉开关仍在画");
        });
    } finally {
        if (saved === undefined) delete globalThis.uiOpts; else globalThis.uiOpts = saved;
    }
    assert.equal(MapMarks.enabled(), true);
});

test("未知 kind 与坏参数一律回 false，一笔不画", () => {
    const hit = findActive("meteor");
    const f = hit.frame, px = hit.x * TILE, py = hit.y * TILE;
    ["__nope__", "", undefined, null, 123, {}, "toString", "constructor", "hasOwnProperty"].forEach((k) => {
        const ctx = recCtx();
        assert.equal(MapMarks.drawOmen(ctx, f, k, px, py, hit.ts), false, String(k) + " 应回 false");
        assert.equal(ctx.calls.length, 0, String(k) + " 不该留下任何绘制调用");
    });
    assert.equal(MapMarks.drawOmen(recCtx(), {}, "meteor", px, py, hit.ts), false, "frame 没给格子尺寸应回 false");
    assert.equal(MapMarks.drawOmen(recCtx(), { tile: 0 }, "meteor", px, py, hit.ts), false);
    assert.equal(MapMarks.drawOmen(recCtx(), f, "meteor", NaN, py, hit.ts), false);
    assert.equal(MapMarks.drawOmen(recCtx(), f, "meteor", px, Infinity, hit.ts), false);
    assert.equal(MapMarks.drawOmen(null, f, "meteor", px, py, hit.ts), false);
    assert.equal(MapMarks.drawOmen(recCtx(), null, "meteor", px, py, hit.ts), false);

    /* 这一格此刻没排到这一景：也回 false（omensAt 没报它，drawOmen 就不许画） */
    let offTs = -1;
    for (let ts = 0; ts < 90000 && offTs < 0; ts += 100) {
        if (MapMarks.omensAt(f, hit.x, hit.y, ts).indexOf("meteor") < 0) offTs = ts;
    }
    assert.ok(offTs >= 0, "扫不到 meteor 不在场的时候");
    const ctx = recCtx();
    assert.equal(MapMarks.drawOmen(ctx, f, "meteor", px, py, offTs), false);
    assert.equal(ctx.calls.length, 0);
});

test("omensAt 报的正是 drawOmen 肯画的：同一 (格, ts) 两边对得上", () => {
    const f = frame();
    for (let ts = 0; ts < 60000; ts += 6000) {
        for (let y = 0; y < 12; y++) {
            for (let x = 0; x < 12; x++) {
                const listed = MapMarks.omensAt(f, x, y, ts);
                KINDS.forEach((k) => {
                    const ctx = recCtx();
                    const ok = MapMarks.drawOmen(ctx, f, k, x * TILE, y * TILE, ts);
                    assert.equal(ok, listed.indexOf(k) >= 0,
                        k + " @(" + x + "," + y + ",ts=" + ts + ") 两边不一致：omensAt=" + listed.join("|"));
                });
            }
        }
    }
});

test("同屏配额：同一视野里同时最多 OMEN_CAP 个，且配额真的压得住", () => {
    assert.equal(MapMarks.OMEN_CAP, 6);
    const f = { tile: TILE, ox: 0, oy: 0, x0: 0, y0: 0, x1: 39, y1: 39 };
    const loose = Object.assign({}, f, { omenCap: 9999 });
    let maxKept = 0, maxAll = 0;
    for (let ts = 0; ts < 90000; ts += 700) {
        let kept = 0, all = 0;
        for (let y = 0; y <= 39; y++) for (let x = 0; x <= 39; x++) kept += MapMarks.omensAt(f, x, y, ts).length;
        for (let y = 0; y <= 39; y++) for (let x = 0; x <= 39; x++) all += MapMarks.omensAt(loose, x, y, ts).length;
        assert.ok(kept <= MapMarks.OMEN_CAP, "ts=" + ts + " 同屏 " + kept + " 个，超配额");
        maxKept = Math.max(maxKept, kept);
        maxAll = Math.max(maxAll, all);
    }
    assert.ok(maxKept > 0, "整片扫下来一个景象都没有");
    assert.ok(maxAll > MapMarks.OMEN_CAP, "候选从未超过配额，这条没被验到（最多 " + maxAll + " 个）");
    assert.ok(maxKept <= MapMarks.OMEN_CAP);
    /* 给了视野矩形就夹画布：漂得最远的飞鸟也不许越出画布 */
    const hit = findActive("birds");
    const r = render("birds", hit.x, hit.y, hit.ts);
    assert.equal(r.ok, true);
    assert.ok(r.calls.some((c) => c[0] === "clip"), "没夹画布");
    const clipRect = r.calls.filter((c) => c[0] === "rect")[0];
    assert.deepEqual(clipRect.slice(1), [0, 0, 30 * TILE, 30 * TILE]);
    /* frame 没给视野矩形时走固定分屏兜底，不乱夹 */
    const loose2 = render("birds", hit.x, hit.y, hit.ts, { x0: undefined, x1: undefined, y0: undefined, y1: undefined });
    assert.equal(loose2.ok, true);
    assert.equal(loose2.calls.some((c) => c[0] === "clip"), false, "没有视野矩形却去夹了画布");
});

test("现有导出一个字没动：签名、返回类型、键名、v=0 回归护栏", () => {
    assert.deepEqual(Object.keys(MapMarks.COLORS), NINE);
    NINE.forEach((n) => assert.match(MapMarks.COLORS[n], /^#[0-9a-f]{6}$/i, n + " 应是十六进制色值"));
    assert.equal(MapMarks.JUV, -1);
    assert.equal(MapMarks.enabled.length, 0);
    assert.equal(MapMarks.draw.length, 6);
    assert.equal(MapMarks.seal.length, 2);
    assert.equal(MapMarks.speciesSvg.length, 2);
    assert.equal(MapMarks.speciesSvgAt.length, 3);
    assert.equal(MapMarks.drawSpecies.length, 5);
    assert.equal(MapMarks.drawSpeciesAt.length, 6);
    ["npc", "shrine", "chest", "cache", "door", "herb", "gate", "grove", "carve", "trap", "item", "lantern"].forEach((k) => {
        assert.equal(typeof MapMarks.MARK[k], "function", "MARK." + k + " 不见了");
    });
    const KEYS = Object.keys(MapData.BEAST_KINDS);
    assert.equal(KEYS.length, 18);
    assert.deepEqual(Object.keys(MapMarks.SPECIES).sort(), KEYS.slice().sort());
    KEYS.forEach((k) => {
        assert.equal(MapMarks.speciesSvgAt(k, 46, 0), MapMarks.speciesSvg(k, 46), k + " 的 v=0 应与 speciesSvg 逐字符相同");
    });
    /* 新增的入口在，且是函数 / 表 */
    assert.equal(typeof MapMarks.drawOmen, "function");
    assert.equal(typeof MapMarks.omensAt, "function");
    assert.equal(typeof MapMarks.OMENS, "object");
});

test("零素材 + 纯表现层：不用随机数、不碰 shadowBlur / 存档 / 玩法状态，色值只用那九色", () => {
    const src = fs.readFileSync(SRC, "utf8");
    const bare = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.equal(/Math\.random/.test(src), false, "景象必须确定性，不许用随机数");
    assert.equal(/shadow(Blur|Color)\s*=/.test(bare), false, "逐粒子 shadowBlur 会重演旧性能问题");
    assert.equal(/localStorage|mapState|runSalt|\bGAME\./.test(bare), false, "景象是纯表现层，不许碰存档或玩法状态");
    assert.equal(/["'`][^"'`]*\.(png|jpe?g|gif|webp|svg)["'`]/i.test(src), false, "不许引外部图片素材");
    assert.equal(/<image|data:|xlink:href|new Image|fetch\(/.test(src), false, "不许引二进制素材或外部资源");
    assert.equal(/ctx\.(fillText|strokeText)\(/.test(bare), false, "景象不该用文字冒充造型");

    const at = bare.indexOf("const OMEN_CAP");
    assert.ok(at > 0, "找不到景象层");
    const omen = bare.slice(at, bare.indexOf("root.MapMarks = {"));
    assert.equal(/#[0-9a-f]{3,8}\b/i.test(omen), false, "景象层另起了色值");
    const allowed = new Set(NINE.concat(["OMENS", "OMEN_KINDS", "OMEN_CAP", "OMEN_BOX", "OMEN_ALPHA", "OMEN_STILL",
        "OMEN_VIEW_W", "OMEN_VIEW_H", "OMEN_PLAN"]));
    (omen.match(/\b[A-Z][A-Z0-9_]{1,}\b/g) || []).forEach((n) => {
        assert.ok(allowed.has(n), "景象层用了九色之外的名字：" + n);
    });
});
