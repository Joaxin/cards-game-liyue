"use strict";
/* =========================================================
 * 季节层护栏（五期美术接线）
 * 季节轮换是纯表现层：整图一层平涂色罩 + 一层带独立硬上限的季节笔触，换季那几秒交叉淡入淡出并改画阵雨。
 * 这一份把已经量过的东西落成机械检查，免得日后并行改动把它弄成：
 *   ① 四键与两张配额被改形（`SEASONS` / `SEASON_CAP`）；
 *   ② 轮换不再确定（同帧两次画得不一样）或干脆不轮换（季节写死）；
 *   ③ 换季窗口没了交叉过渡、或阵雨把常驻笔触挤成永久状态；
 *   ④ 笔触越出一个 tile、色罩用到九色之外的色；
 *   ⑤ 季节层擅自去读全局 `uiOpts.reduceMotion` / 系统偏好 / 自己取时钟（那是天气层同一条红线）；
 *   ⑥ 季节层占了空气层或天气层的配额、烤了精灵、改了帧数据、动了 `drawGround / drawTile / drawAir / drawWeather` 的签名。
 * 眼验归作者：这里只保证结构与边界，不证明观感。
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const M = require(path.join(ROOT, "js/map/mapdata.js"));
// 季节色罩与笔触都只读 MapMarks.COLORS 那九色，本文件一个色值都不另抄。
require(path.join(ROOT, "js/sprites/mapmarks.js"));
globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
const Scenery = require(path.join(ROOT, "js/sprites/scenery.js"));

const COLORS = globalThis.MapMarks.COLORS;
const NINE = Object.values(COLORS);
const SEASONS = ["spring", "summer", "autumn", "winter"];
const REALMS = Object.keys(M.HABITATS);
const SPAN = Scenery.SEASON_SPAN;
const TURN = Scenery.SEASON_TURN;

// 记调用：每条末尾压一个当时的 globalAlpha；fillRect 另存一份带颜色的，用来数整图色罩。
function fakeCtx() {
    const calls = [], rects = [];
    const ctx = { calls, rects, globalAlpha: 1, lineWidth: 1, lineCap: "butt" };
    ["save", "restore", "translate", "rotate", "scale", "beginPath", "closePath", "moveTo", "lineTo",
        "quadraticCurveTo", "fill", "stroke", "drawImage", "ellipse", "arc"].forEach((name) => {
        ctx[name] = (...args) => calls.push([name, ...args, ctx.globalAlpha]);
    });
    ctx.fillRect = (...args) => { calls.push(["fillRect", ...args, ctx.globalAlpha]); rects.push([...args, ctx.globalAlpha, ctx.fillStyle]); };
    ["fillStyle", "strokeStyle"].forEach((name) => {
        Object.defineProperty(ctx, name, {
            get: () => ctx["_" + name],
            set: (value) => { ctx["_" + name] = value; calls.push([name, value]); }
        });
    });
    return ctx;
}

// 带矩阵栈的假 ctx：把每个落点换算回屏幕坐标，用来量季节笔触有没有跑出自己那一格。
function trackCtx() {
    const pts = [], colors = [];
    let m = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const mul = (a, b) => [
        a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
        a[4] + a[0] * b[4] + a[2] * b[5], a[5] + a[1] * b[4] + a[3] * b[5]
    ];
    const ap = (x, y) => pts.push([m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const ctx = { globalAlpha: 1, lineWidth: 1, lineCap: "butt" };
    ctx.save = () => stack.push(m.slice());
    ctx.restore = () => { m = stack.pop() || m; };
    ctx.translate = (x, y) => { m = mul(m, [1, 0, 0, 1, x, y]); };
    ctx.rotate = (a) => { const c = Math.cos(a), s = Math.sin(a); m = mul(m, [c, s, -s, c, 0, 0]); };
    ctx.scale = (x, y) => { m = mul(m, [x, 0, 0, y, 0, 0]); };
    ["beginPath", "closePath", "fill", "stroke", "drawImage"].forEach((n) => { ctx[n] = () => {}; });
    ctx.moveTo = (x, y) => ap(x, y);
    ctx.lineTo = (x, y) => ap(x, y);
    ctx.quadraticCurveTo = (a, b, c, d) => { ap(a, b); ap(c, d); };
    ctx.ellipse = (x, y, rx, ry) => { ap(x + rx, y); ap(x - rx, y); ap(x, y + ry); ap(x, y - ry); };
    ctx.arc = (x, y, r) => { ap(x + r, y); ap(x - r, y); ap(x, y + r); ap(x, y - r); };
    ctx.fillRect = (x, y, w, h) => { ap(x, y); ap(x + w, y + h); };
    ["fillStyle", "strokeStyle"].forEach((name) => {
        Object.defineProperty(ctx, name, { get: () => ctx["_" + name], set: (v) => { ctx["_" + name] = v; colors.push(v); } });
    });
    return { ctx, pts, colors };
}

function seasonFrame(zid, extra) {
    const width = 24, height = 18;
    const types = [M.T.FLOOR, M.T.PATH, M.T.PLANT, M.T.WATER, M.T.TREE, M.T.ROCK];
    const grid = Array.from({ length: width * height }, (_, i) => types[i % types.length]);
    return Object.assign({
        zid, style: M.sceneryStyleOf(zid), motif: M.sceneryMotifOf(zid),
        grid, width, height, tile: 32, T: M.T, walkable: M.WALKABLE,
        x0: 0, x1: width - 1, y0: 0, y1: height - 1, ox: 0, oy: 0, ts: SPAN / 2,
        fov: Array(width * height).fill(1), fogOn: true, airOn: true
    }, extra || {});
}

function render(extra, zid) {
    const ctx = fakeCtx();
    const count = Scenery.drawSeason(ctx, seasonFrame(zid || "monkey", extra));
    return { ctx, count, sig: JSON.stringify(ctx.calls) };
}

// 只留整图色罩那几笔（铺满可视矩形的那发 fillRect），笔触的小方块不算。
function tintRects(ctx, frame) {
    const w = (frame.x1 - frame.x0 + 1) * frame.tile, h = (frame.y1 - frame.y0 + 1) * frame.tile;
    return ctx.rects.filter((r) => r[2] === w && r[3] === h);
}

test("季节层导出形状：四键、两档配额、两个时钟常量与四个函数", () => {
    assert.deepEqual(Scenery.SEASONS, SEASONS);
    assert.deepEqual(Object.keys(Scenery.SEASON_CAP).sort(), ["light", "rich"]);
    assert.ok(Scenery.SEASON_CAP.light > 0 && Scenery.SEASON_CAP.light < Scenery.SEASON_CAP.rich,
        "季节配额浓档没有比轻档多");
    assert.ok(Number.isFinite(SPAN) && SPAN > 0, "SEASON_SPAN 不是正数");
    assert.ok(Number.isFinite(TURN) && TURN > 0 && TURN < SPAN, "换季窗口必须短于一季");
    ["drawSeason", "seasonOf", "seasonIndexOf", "seasonTurn", "prevSeasonOf"].forEach((name) =>
        assert.equal(typeof Scenery[name], "function", `${name} 不见了`));
    assert.equal(Scenery.drawSeason.length, 2, "drawSeason 的签名不是 (ctx, frame)");
    // 另开一张配额：天气层与空气层的上限一字不动
    assert.deepEqual(Scenery.AIR_CAP, { light: 8, rich: 24 });
    assert.deepEqual(Scenery.WEATHER_CAP, { light: 72, rich: 180 });
});

test("四季都认得；非法值与缺字段都回落，且不抛、不改帧数据", () => {
    SEASONS.forEach((key) => assert.equal(Scenery.seasonOf({ season: key }), key, `${key} 没被认出来`));
    ["", "typo", null, undefined, 7].forEach((bad) => {
        assert.ok(SEASONS.includes(Scenery.seasonOf({ zid: "tiger", season: bad, ts: SPAN / 2 })), `season=${bad} 没回落`);
    });
    const frame = seasonFrame("snake");
    const before = JSON.stringify(frame);
    const got = Scenery.seasonOf(frame);
    assert.equal(Scenery.seasonOf(frame), got, `${frame.zid} 的当前季不是确定性的`);
    assert.equal(JSON.stringify(frame), before, "推导改写了帧数据");
    assert.ok(SEASONS.includes(got), `推出一个不成文的季节：${got}`);
});

test("季节随时钟轮换：一轮走满四季、顺序成环、满一轮回到同一季", () => {
    const seen = [];
    for (let k = 0; k < SEASONS.length; k++) seen.push(Scenery.seasonOf(seasonFrame("monkey", { ts: k * SPAN + SPAN / 2 })));
    assert.equal(new Set(seen).size, SEASONS.length, `一轮只轮换出 ${new Set(seen).size} 种季节：${seen.join(",")}`);
    const at = SEASONS.indexOf(seen[0]);
    seen.forEach((key, i) => assert.equal(key, SEASONS[(at + i) % SEASONS.length], `轮换顺序跳了：${seen.join(" > ")}`));
    assert.equal(Scenery.seasonOf(seasonFrame("monkey", { ts: SEASONS.length * SPAN + 12345 })),
        Scenery.seasonOf(seasonFrame("monkey", { ts: 12345 })), "满一轮没有回到同一季");
});

test("十二界起跑相位错开；不传 ts 落回按界定死的静态季", () => {
    const phases = new Set(REALMS.map((zid) => Scenery.seasonOf(seasonFrame(zid, { ts: 0 }))));
    assert.ok(phases.size > 1, `十二界同一时刻全是一个季：${[...phases].join(",")}`);
    REALMS.forEach((zid) => {
        const staticOne = Scenery.seasonOf(seasonFrame(zid, { ts: undefined }));
        assert.ok(SEASONS.includes(staticOne), `${zid} 的静态季不成立`);
        assert.equal(Scenery.seasonOf(seasonFrame(zid, { ts: undefined })), staticOne, `${zid} 的静态季不稳`);
    });
    // 静态那条不许把十二界全塞进同一季（否则「按界分季」这个退路等于没有）
    assert.ok(new Set(REALMS.map((zid) => Scenery.seasonOf(seasonFrame(zid, { ts: undefined })))).size > 1,
        "静态季把十二界压成了同一种");
});

test("换季窗口：窗口内给 0..1 的进度，窗口外与显式指定季节都回 -1", () => {
    assert.ok(Scenery.seasonTurn(seasonFrame("monkey", { ts: TURN / 2 })) > 0, "换季窗口内没给出进度");
    assert.ok(Scenery.seasonTurn(seasonFrame("monkey", { ts: TURN / 2 })) < 1, "进度冲过了 1");
    assert.equal(Scenery.seasonTurn(seasonFrame("monkey", { ts: TURN + 100 })), -1, "窗口外仍在换季");
    assert.equal(Scenery.seasonTurn(seasonFrame("monkey", { ts: SPAN - 1 })), -1, "季末被误判成换季");
    assert.equal(Scenery.seasonTurn(seasonFrame("monkey", { ts: TURN / 2, season: "winter" })), -1, "显式指定季节仍在换季");
    assert.equal(Scenery.seasonTurn(seasonFrame("monkey", { ts: undefined })), -1, "没传时钟却在换季");
    assert.equal(Scenery.seasonTurn({}), -1);
    assert.equal(Scenery.seasonIndexOf({}), -1, "没传时钟却推出了季序");
});

test("上一季永远是当季的前一格（换季交叉靠它取旧色罩）", () => {
    for (let k = 0; k < SEASONS.length * 2; k++) {
        const frame = seasonFrame("dragon", { ts: k * SPAN + SPAN / 3 });
        const cur = SEASONS.indexOf(Scenery.seasonOf(frame));
        assert.equal(Scenery.prevSeasonOf(frame), SEASONS[(cur - 1 + SEASONS.length) % SEASONS.length],
            `ts=${frame.ts} 的上一季接错了`);
    }
    assert.equal(Scenery.prevSeasonOf({ season: "bogus", ts: SPAN / 2 }),
        SEASONS[(SEASONS.indexOf(Scenery.seasonOf({ season: "bogus", ts: SPAN / 2 })) + 3) % 4]);
});

test("四季各画一张、两两不同，且每季都真落粒子", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const sigs = new Set();
    SEASONS.forEach((key) => {
        const { ctx, count, sig } = render({ season: key });
        assert.ok(ctx.calls.length > 0, `${key} 一笔都没画`);
        assert.ok(count > 0, `${key} 没落任何季节笔触`);
        sigs.add(sig);
    });
    assert.equal(sigs.size, SEASONS.length, "有两种季节画出来一模一样");
});

test("氛围关闭、压图、缺帧、缺配色源、被 UI 压住时季节层一笔不画、读数归零", () => {
    globalThis.uiOpts = { scenery: "off", reduceMotion: false };
    Scenery.invalidate();
    const before = Scenery.stats().draws;
    SEASONS.forEach((key) => {
        const ctx = fakeCtx();
        assert.equal(Scenery.drawSeason(ctx, seasonFrame("monkey", { season: key })), 0, `${key} 关闭氛围仍在画`);
        assert.equal(ctx.calls.length, 0, `${key} 关闭氛围仍有绘制调用`);
        assert.equal(Scenery.stats().seasonParticles, 0);
    });
    assert.equal(Scenery.stats().draws, before, "关闭氛围时季节层动了 draws 计数");

    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    SEASONS.forEach((key) => {
        const ctx = fakeCtx();
        assert.equal(Scenery.drawSeason(ctx, seasonFrame("monkey", { season: key, airOn: false })), 0);
        assert.equal(ctx.calls.length, 0, `${key} 在 airOn=false 时仍在画`);
        assert.equal(Scenery.stats().seasonParticles, 0);
    });
    [[null, null], [fakeCtx(), null], [fakeCtx(), { zid: "monkey" }], [fakeCtx(), seasonFrame("monkey", { x0: NaN })]]
        .forEach(([ctx, frame]) => assert.equal(Scenery.drawSeason(ctx, frame), 0));

    const savedMarks = globalThis.MapMarks;
    delete globalThis.MapMarks;
    const noColors = fakeCtx();
    assert.equal(Scenery.drawSeason(noColors, seasonFrame("monkey", { season: "winter" })), 0);
    assert.equal(noColors.calls.length, 0, "配色源缺席时仍画了出来");
    globalThis.MapMarks = savedMarks;
});

test("迷雾裁切：视野全暗时季节层零绘制（色罩也不许画到黑地图上），关掉迷雾后照画", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    SEASONS.forEach((key) => {
        const dark = fakeCtx();
        assert.equal(Scenery.drawSeason(dark, seasonFrame("monkey", { season: key, fov: Array(24 * 18).fill(0) })), 0);
        assert.equal(dark.calls.length, 0, `${key} 透雾画到了黑地图上`);
        const open = fakeCtx();
        assert.ok(Scenery.drawSeason(open, seasonFrame("monkey", { season: key, fogOn: false, fov: Array(24 * 18).fill(0) })) > 0,
            `${key} 关掉迷雾后被误裁掉`);
    });
});

test("季节笔触走独立配额：空气层与天气层的读数一个都不动", () => {
    const frame = seasonFrame("dragon", { width: 80, height: 80, grid: Array(6400).fill(M.T.FLOOR),
        fov: Array(6400).fill(1), x1: 79, y1: 79 });
    ["light", "rich"].forEach((tier) => {
        globalThis.uiOpts = { scenery: tier, reduceMotion: false };
        SEASONS.forEach((key) => {
            Scenery.drawAir(fakeCtx(), Object.assign({}, frame, { season: key }));
            const air = Scenery.stats().airParticles;
            assert.ok(air > 0 && air <= Scenery.AIR_CAP[tier], `${key} 把空气层读数推到 ${air}`);
            Scenery.drawWeather(fakeCtx(), Object.assign({}, frame, { season: key }));
            const weather = Scenery.stats().weatherParticles;
            const season = Scenery.drawSeason(fakeCtx(), Object.assign({}, frame, { season: key }));
            assert.ok(season > 0 && season <= Scenery.SEASON_CAP[tier], `${key} 季节笔触 ${season} 冲破配额`);
            assert.equal(Scenery.stats().airParticles, air, `${key} 画季节时动了空气层读数`);
            assert.equal(Scenery.stats().weatherParticles, weather, `${key} 画季节时动了天气层读数`);
            assert.equal(Scenery.stats().seasonParticles, season, "seasonParticles 与返回值不一致");
        });
    });
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const rich = Scenery.drawSeason(fakeCtx(), Object.assign({}, frame, { season: "autumn" }));
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    const light = Scenery.drawSeason(fakeCtx(), Object.assign({}, frame, { season: "autumn" }));
    assert.ok(rich > light && rich <= Scenery.SEASON_CAP.rich, "浓档没有比轻档多");
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
});

test("季节笔触与换季阵雨都不越出一个 tile：逐格单画，量落点离格心不超过 16", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const n = 12;
    const cases = SEASONS.map((season) => ({ season, extra: { season } }))
        .concat(SEASONS.map((season) => ({ season, extra: { ts: SPAN + TURN / 2 } }))
            .map((c) => ({ ...c, season: `turn:${c.season}` })));
    cases.forEach(({ season, extra }) => {
        let drawn = 0, worst = 0;
        for (let y = 0; y < n; y++) {
            for (let x = 0; x < n; x++) {
                const frame = seasonFrame("monkey", Object.assign({
                    width: n, height: n, grid: Array(n * n).fill(M.T.FLOOR), fov: Array(n * n).fill(1),
                    x0: x, x1: x, y0: y, y1: y
                }, extra));
                const { ctx, pts } = trackCtx();
                const count = Scenery.drawSeason(ctx, frame);
                if (count > 0) drawn++;
                const cx = x * 32 + 16, cy = y * 32 + 16;
                pts.forEach(([px, py]) => {
                    const d = Math.max(Math.abs(px - cx), Math.abs(py - cy));
                    if (d > worst) worst = d;
                });
            }
        }
        assert.ok(drawn > 0, `${season} 一个粒子都没落，量不到东西`);
        assert.ok(worst <= 16.001, `${season} 越出这一格：最远 ${worst.toFixed(2)}`);
    });
});

test("季节层只用 MapMarks.COLORS 那九色（色罩与笔触一起量）", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    SEASONS.forEach((key) => {
        [0, TURN / 2, SPAN / 2].forEach((ts) => {
            const { ctx, colors } = trackCtx();
            Scenery.drawSeason(ctx, seasonFrame("monkey", Object.assign({ season: key, ts },
                ts === TURN / 2 ? { season: undefined } : {})));
            colors.forEach((c) => assert.ok(NINE.includes(c), `${key}@${ts} 用了九色之外的色：${c}`));
        });
    });
});

test("换季那几秒：新旧两季色罩交叉淡入淡出，粒子换成阵雨且四季互不相同", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const mid = TURN / 2, u = mid / TURN;
    const frame = seasonFrame("monkey", { ts: mid });
    const season = Scenery.seasonOf(frame), prev = Scenery.prevSeasonOf(frame);
    assert.notEqual(season, prev, "当季与上一季撞在一起，交叉淡入无从谈起");

    const ctx = fakeCtx();
    Scenery.drawSeason(ctx, frame);
    const rects = tintRects(ctx, frame);
    const want = (Scenery.SEASON_TINTS[prev] || []).length + (Scenery.SEASON_TINTS[season] || []).length;
    assert.equal(rects.length, want, `换季时色罩应有 ${want} 笔（新旧两季都在），实得 ${rects.length}`);
    const wantSeason = (Scenery.SEASON_TINTS[season] || []).map(([, a]) => a);
    const wantPrev = (Scenery.SEASON_TINTS[prev] || []).map(([, a]) => a);
    const alphas = rects.map((r) => r[4]);
    const expect = wantPrev.map((a) => a * (1 - u)).concat(wantSeason.map((a) => a * u)).sort();
    assert.deepEqual(alphas.slice().sort().map((a) => a.toFixed(6)), expect.map((a) => a.toFixed(6)),
        "换季色罩没有按进度交叉淡入淡出");

    // 季中只剩当季一层色罩
    const plain = fakeCtx();
    Scenery.drawSeason(plain, seasonFrame("monkey", { ts: SPAN / 2 }));
    assert.equal(tintRects(plain, seasonFrame("monkey", { ts: SPAN / 2 })).length, wantSeason.length,
        "季中色罩层数不等于当季");

    // 阵雨四季互不相同，且与常驻笔触也不是一套画法
    const turns = new Set(), normal = new Set();
    SEASONS.forEach((k) => {
        const at = SEASONS.indexOf(k) * SPAN + TURN / 2;
        turns.add(JSON.stringify(trackCtxPts(seasonFrame("horse", { ts: at }))));
        normal.add(JSON.stringify(trackCtxPts(seasonFrame("horse", { season: k, ts: SPAN / 2 }))));
    });
    assert.equal(turns.size, SEASONS.length, "四季换季阵雨有两种画出来一模一样");
    assert.equal(normal.size, SEASONS.length, "四季常驻笔触有两种画出来一模一样");
    SEASONS.forEach((k) => assert.ok(!turns.has(JSON.stringify(trackCtxPts(seasonFrame("horse", { season: k, ts: SPAN / 2 })))) ||
        !normal.has(JSON.stringify(trackCtxPts(seasonFrame("horse", { ts: SEASONS.indexOf(k) * SPAN + TURN / 2 }))))));
});

function trackCtxPts(frame) {
    const { ctx, pts } = trackCtx();
    Scenery.drawSeason(ctx, frame);
    return pts;
}

test("同帧两次一致、换钟会动；减动效下笔触定格但季节照常轮换", () => {
    const at = (extra) => JSON.stringify(trackCtxPts(seasonFrame("rabbit", extra)));
    assert.equal(at({ season: "autumn", ts: 1000 }), at({ season: "autumn", ts: 1000 }), "同一帧两次画得不一样");
    assert.notEqual(at({ season: "autumn", ts: 1000 }), at({ season: "autumn", ts: 9000 }), "季节笔触压根没有动");
    assert.equal(at({ season: "autumn", ts: 1000, reduceMotion: true }), at({ season: "autumn", ts: 9000, reduceMotion: true }),
        "减动效下季节笔触仍在漂");
    assert.notEqual(at({ ts: 1000, reduceMotion: true }), at({ ts: SPAN + 1000, reduceMotion: true }),
        "减动效把换季一起停住了（季节是状态，不是动效）");
    // 缺省不许被当成减弱动效：没写 reduceMotion 的帧要照动（写了 true 才定格）
    assert.notEqual(at({ season: "autumn", ts: 1000 }), at({ season: "autumn", ts: 1000, reduceMotion: true }),
        "没写 reduceMotion 的帧被当成了定格");
});

test("季节层不烤精灵、不改帧数据、不动别的层签名", () => {
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    globalThis.document = { createElement() { return { width: 0, height: 0, getContext: () => fakeCtx() }; } };
    Scenery.invalidate();
    const frame = seasonFrame("monkey", { season: "snow" in Scenery.SEASONS ? "spring" : "spring" });
    const before = Scenery.stats().bakes;
    Scenery.drawTile(fakeCtx(), frame, 2, 2, M.T.TREE, 0, 0, 1000);
    Scenery.drawTile(fakeCtx(), frame, 2, 2, M.T.TREE, 0, 0, 1200);
    assert.equal(Scenery.stats().bakes, before + 1, "同一棵树被重烤");
    Scenery.drawSeason(fakeCtx(), frame);
    assert.equal(Scenery.stats().bakes, before + 1, "季节层烤了精灵");
    delete globalThis.document;

    const snap = seasonFrame("monkey", { season: "winter", dayPart: "dusk" });
    const before2 = JSON.stringify(snap);
    Scenery.drawSeason(fakeCtx(), snap);
    assert.equal(JSON.stringify(snap), before2, "季节层改写了帧数据");

    assert.equal(Scenery.drawGround.length, 2);
    assert.equal(Scenery.drawTile.length, 8);
    assert.equal(Scenery.drawAir.length, 2);
    assert.equal(Scenery.drawWeather.length, 2);
    assert.equal(Scenery.drawCave.length, 2);
});

test("接线位置不许挪：季节层在天气层之后、洞口之前，且洞内帧带着 zid", () => {
    const map = fs.readFileSync(path.join(ROOT, "js/map/gamemap.js"), "utf8");
    const at = (needle) => map.indexOf(needle);
    assert.ok(at("scenery.drawWeather(ctx, sceneryFrame)") > 0, "找不到天气层调用");
    assert.ok(at("scenery.drawSeason(ctx, sceneryFrame)") > at("scenery.drawWeather(ctx, sceneryFrame)"),
        "季节层排到了天气层之前（色罩会把天气压掉）");
    assert.ok(at("scenery.drawCave(ctx, sceneryFrame)") > at("scenery.drawSeason(ctx, sceneryFrame)"),
        "季节层排到了洞口之后（洞口的四季点缀会失去当季）");
    assert.ok(at("烟柱：也画在迷雾之后") > at("scenery.drawSeason(ctx, sceneryFrame)"),
        "季节层跑到偶发景象之后了");
    const cave = map.slice(at("scenery.drawCaveInterior(ctx,"), at("scenery.drawCaveInterior(ctx,") + 600);
    assert.match(cave, /zid:\s*S\.zid/, "洞内帧没带 zid，洞里的四季推不出来");
});

test("季节层只认 frame.reduceMotion，不读全局开关、不取系统时钟", () => {
    const src = fs.readFileSync(path.join(ROOT, "js/sprites/scenery.js"), "utf8");
    const bare = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const start = bare.indexOf("const SEASONS = [");
    const end = bare.indexOf("root.MapScenery = {");
    assert.ok(start > 0 && end > start, "找不到季节层那一段");
    const season = bare.slice(start, end);
    assert.match(season, /frame\.reduceMotion/, "季节层没有 frame.reduceMotion 这个入口");
    assert.ok(!/uiOpts\.reduceMotion/.test(season), "季节层擅自读了全局减动效开关");
    assert.ok(!/matchMedia|classList|documentElement/.test(season), "季节层擅自读了系统偏好或 <html> 上的类");
    assert.ok(!/Date\.now|performance\.now/.test(season), "季节层自己取了时钟");
    assert.match(season, /\bhash\(/, "季节层没有走确定性 hash");
});

test("景观模块含季节层后仍不含随机数、模糊、渐变、存档与文字绘制", () => {
    const src = fs.readFileSync(path.join(ROOT, "js/sprites/scenery.js"), "utf8");
    const bare = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.ok(!/Math\.random/.test(bare), "季节每帧随机会让同一地图每次刷新变样");
    assert.ok(!/\brng\b/.test(bare), "景观不得另接玩法随机数");
    assert.ok(!/shadow(Blur|Color)\s*=/.test(bare), "逐粒子 shadowBlur 会重演旧性能问题");
    assert.ok(!/localStorage|GAME\.|mapState|runSalt/.test(bare), "纯表现层碰了存档或玩法状态");
    assert.ok(!/(fillText|strokeText)\s*\(/.test(bare), "景观层不得写字");
    assert.ok(!/createLinearGradient|createRadialGradient/.test(bare), "色罩必须是平涂，不许渐变");
    // 整文件不许有渐变/文字/随机数之外，季节层这一段还得自己不建 Canvas、不烤精灵
    // （`sprite()` 里的树格缓存本来就 createElement + getContext + drawImage，故只查季节切片）
    const start = bare.indexOf("const SEASONS = [");
    const end = bare.indexOf("root.MapScenery = {");
    assert.ok(start > 0 && end > start, "找不到季节层那一段");
    const season = bare.slice(start, end);
    assert.ok(!/createElement|getContext|drawImage/.test(season), "季节层自己建了 Canvas 或烤了精灵");
});
