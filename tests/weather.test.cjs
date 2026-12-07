const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const M = require(path.join(ROOT, "js/map/mapdata.js"));
// 只为把 MapMarks.COLORS 那九色挂到全局：时辰色罩与天气粒子都只读它，本文件一个色值都不另抄。
require(path.join(ROOT, "js/sprites/mapmarks.js"));
globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
const Scenery = require(path.join(ROOT, "js/sprites/scenery.js"));

const COLORS = globalThis.MapMarks.COLORS;
const NINE = Object.values(COLORS);
const WEATHERS = ["clear", "drizzle", "downpour", "snow", "fog", "frost", "sand", "petals"];
const DAY_PARTS = ["dawn", "noon", "dusk", "night"];
const REALMS = Object.keys(M.HABITATS);

// 记调用：每条末尾再压一个当时的 globalAlpha，方便查色罩与粒子的浓淡。
function fakeCtx() {
    const calls = [];
    const ctx = { calls, globalAlpha: 1, lineWidth: 1, lineCap: "butt" };
    ["save", "restore", "translate", "rotate", "scale", "beginPath", "closePath", "moveTo", "lineTo",
        "quadraticCurveTo", "fill", "stroke", "fillRect", "drawImage", "ellipse", "arc"].forEach((name) => {
        ctx[name] = (...args) => calls.push([name, ...args, ctx.globalAlpha]);
    });
    ["fillStyle", "strokeStyle"].forEach((name) => {
        Object.defineProperty(ctx, name, {
            get: () => ctx["_" + name],
            set: (value) => { ctx["_" + name] = value; calls.push([name, value]); }
        });
    });
    return ctx;
}

// 带矩阵栈的假 ctx：把每个落点换算回屏幕坐标，用来量天气粒子有没有跑出自己那一格。
function trackCtx() {
    const pts = [];
    let m = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const mul = (a, b) => [
        a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3], a[1] * b[4] + a[3] * b[5], a[4] + a[0] * b[4] + a[2] * b[5],
        a[5] + a[1] * b[4] + a[3] * b[5]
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
    Object.defineProperty(ctx, "fillStyle", { get: () => "#000", set: () => {} });
    Object.defineProperty(ctx, "strokeStyle", { get: () => "#000", set: () => {} });
    return { ctx, pts };
}

function weatherFrame(zid, extra) {
    const width = 24, height = 18;
    const types = [M.T.FLOOR, M.T.PATH, M.T.PLANT, M.T.WATER, M.T.TREE, M.T.ROCK];
    const grid = Array.from({ length: width * height }, (_, i) => types[i % types.length]);
    return Object.assign({
        zid, style: M.sceneryStyleOf(zid), motif: M.sceneryMotifOf(zid),
        grid, width, height, tile: 32, T: M.T, walkable: M.WALKABLE,
        x0: 0, x1: width - 1, y0: 0, y1: height - 1, ox: 0, oy: 0, ts: 1000,
        fov: Array(width * height).fill(1), fogOn: true, airOn: true
    }, extra || {});
}

function render(extra, zid) {
    const ctx = fakeCtx();
    const count = Scenery.drawWeather(ctx, weatherFrame(zid || "monkey", extra));
    return { ctx, count, sig: JSON.stringify(ctx.calls) };
}

test("八种天气与四个时辰都认得；十二界按 zid 推出来的天气与时辰覆盖全部八种、四种", () => {
    assert.deepEqual(Scenery.WEATHERS, WEATHERS);
    assert.deepEqual(Scenery.DAY_PARTS, DAY_PARTS);
    WEATHERS.forEach((key) => assert.equal(Scenery.weatherOf({ weather: key }), key, `${key} 没被认出来`));
    DAY_PARTS.forEach((key) => assert.equal(Scenery.dayPartOf({ dayPart: key }), key, `${key} 没被认出来`));

    const weathers = new Set(), days = new Set();
    REALMS.forEach((zid) => {
        const frame = weatherFrame(zid);
        const before = JSON.stringify(frame);
        const w = Scenery.weatherOf(frame), d = Scenery.dayPartOf(frame);
        assert.equal(Scenery.weatherOf(frame), w, `${zid} 的天气不是确定性的`);
        assert.equal(Scenery.dayPartOf(frame), d, `${zid} 的时辰不是确定性的`);
        assert.equal(JSON.stringify(frame), before, "推导改写了帧数据");
        weathers.add(w); days.add(d);
    });
    assert.equal(weathers.size, 8, `十二界只推出 ${weathers.size} 种天气：${[...weathers].join(",")}`);
    assert.equal(days.size, 4, `十二界只推出 ${days.size} 个时辰：${[...days].join(",")}`);

    // 不传、传 null、传错名字都回落推导，不抛也不返回非法值。
    ["", "typo", null, undefined, 7].forEach((bad) => {
        assert.ok(WEATHERS.includes(Scenery.weatherOf({ zid: "tiger", weather: bad })), `weather=${bad} 没回落`);
        assert.ok(DAY_PARTS.includes(Scenery.dayPartOf({ zid: "tiger", dayPart: bad })), `dayPart=${bad} 没回落`);
    });
});

test("八种天气各画一张、两两不同；七种真落粒子，晴只留色罩", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const sigs = new Set();
    WEATHERS.forEach((key) => {
        const { ctx, count, sig } = render({ weather: key, dayPart: "noon" });
        assert.ok(ctx.calls.length > 0, `${key} 一笔都没画`);
        sigs.add(sig);
        if (key === "clear") assert.equal(count, 0, "晴不该落粒子");
        else assert.ok(count > 0, `${key} 没落任何天气粒子`);
    });
    assert.equal(sigs.size, 8, "有两种天气画出来一模一样");
});

test("四个时辰的色罩两两不同：只用 COLORS 九色、alpha 压得很低、只盖当前视野", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const sigs = new Set();
    DAY_PARTS.forEach((day) => {
        const ctx = fakeCtx();
        const frame = weatherFrame("monkey", { weather: "clear", dayPart: day, x0: 2, x1: 9, y0: 3, y1: 7 });
        Scenery.drawWeather(ctx, frame);
        const rects = ctx.calls.filter((c) => c[0] === "fillRect");
        assert.ok(rects.length > 0, `${day} 没有画色罩`);
        rects.forEach(([, x, y, w, h, alpha]) => {
            assert.equal(x, 2 * 32, "色罩没对齐视野左沿");
            assert.equal(y, 3 * 32, "色罩没对齐视野上沿");
            assert.equal(w, 8 * 32, "色罩宽度不是视野宽");
            assert.equal(h, 5 * 32, "色罩高度不是视野高");
            assert.ok(alpha > 0 && alpha <= 0.3, `${day} 色罩 alpha=${alpha} 越界`);
        });
        ctx.calls.filter((c) => c[0] === "fillStyle").forEach(([, color]) => {
            assert.ok(NINE.includes(color), `${day} 色罩用了九色之外的颜色：${color}`);
        });
        sigs.add(JSON.stringify(ctx.calls));
    });
    assert.equal(sigs.size, 4, "有两个时辰的色罩一模一样");
});

test("天气粒子只用九色里的墨线与淡白点，不发光、不渐变", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    WEATHERS.forEach((key) => {
        const { ctx } = render({ weather: key, dayPart: "noon" });
        ctx.calls.filter((c) => c[0] === "fillStyle" || c[0] === "strokeStyle").forEach(([, color]) => {
            assert.ok(NINE.includes(color), `${key} 用了九色之外的颜色：${color}`);
        });
        assert.ok(!ctx.calls.some((c) => c[0] === "drawImage"), `${key} 烤了精灵`);
    });
});

test("同一 ts 两次画出来一模一样，换个 ts 才会动", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    WEATHERS.forEach((key) => {
        const a = render({ weather: key, ts: 1000 }), b = render({ weather: key, ts: 1000 });
        assert.deepEqual(a.ctx.calls, b.ctx.calls, `${key} 同一 ts 两次画出来不一致`);
        assert.equal(a.count, b.count);
        if (key === "clear") return;
        const c = render({ weather: key, ts: 9000 });
        assert.notDeepEqual(a.ctx.calls, c.ctx.calls, `${key} 正常档完全不動`);
    });
});

test("减弱动效只认 frame.reduceMotion：粒子定格成同一帧，且不读全局开关", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    WEATHERS.forEach((key) => {
        const frozen = render({ weather: key, reduceMotion: true, ts: 1000 });
        const later = render({ weather: key, reduceMotion: true, ts: 9000 });
        const zero = render({ weather: key, reduceMotion: true, ts: 0 });
        assert.deepEqual(frozen.ctx.calls, later.ctx.calls, `${key} 减弱动效下仍随时钟漂移`);
        assert.deepEqual(frozen.ctx.calls, zero.ctx.calls, `${key} 减弱动效没有定格在 ts=0 那一帧`);
        const moving = render({ weather: key, reduceMotion: false, ts: 9000 });
        if (key !== "clear") assert.notDeepEqual(frozen.ctx.calls, moving.ctx.calls, `${key} 正常档没有动`);
    });
    // 缺省就是「照常动」：不传这个字段不许被当成减弱动效。
    const plain = render({ weather: "drizzle", ts: 1000 }), shifted = render({ weather: "drizzle", ts: 9000 });
    assert.notDeepEqual(plain.ctx.calls, shifted.ctx.calls, "不传 reduceMotion 时被误当成定格");

    const src = fs.readFileSync(path.join(ROOT, "js/sprites/scenery.js"), "utf8");
    const bare = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const at = bare.indexOf("function weatherClock");
    assert.ok(at > 0, "找不到天气时钟");
    const weather = bare.slice(at, bare.indexOf("root.MapScenery = {"));
    assert.match(weather, /frame\.reduceMotion/, "天气层没有 frame.reduceMotion 这个入口");
    assert.ok(!/uiOpts\.reduceMotion/.test(weather), "天气层擅自读了全局减动效开关");
    assert.ok(!/matchMedia|classList|documentElement/.test(weather), "天气层擅自读了系统偏好或 <html> 上的类");
});

test("氛围关闭或压图时天气层一笔不画、读数归零、draws 不变", () => {
    globalThis.uiOpts = { scenery: "off", reduceMotion: false };
    Scenery.invalidate();
    const before = Scenery.stats().draws;
    WEATHERS.forEach((key) => {
        const ctx = fakeCtx();
        assert.equal(Scenery.drawWeather(ctx, weatherFrame("monkey", { weather: key })), 0, `${key} 关闭氛围仍在画`);
        assert.equal(ctx.calls.length, 0, `${key} 关闭氛围仍有绘制调用`);
        assert.equal(Scenery.stats().weatherParticles, 0);
    });
    assert.equal(Scenery.stats().draws, before, "关闭氛围时天气层动了 draws 计数");

    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    WEATHERS.forEach((key) => {
        const ctx = fakeCtx();
        assert.equal(Scenery.drawWeather(ctx, weatherFrame("monkey", { weather: key, airOn: false })), 0);
        assert.equal(ctx.calls.length, 0, `${key} 在 airOn=false 时仍在画`);
        assert.equal(Scenery.stats().weatherParticles, 0);
    });
    // 缺帧、缺网格、缺配色源都安静降级。
    [[null, null], [fakeCtx(), null], [fakeCtx(), { zid: "monkey" }]].forEach(([ctx, frame]) => {
        assert.equal(Scenery.drawWeather(ctx, frame), 0);
    });
    const savedMarks = globalThis.MapMarks;
    delete globalThis.MapMarks;
    const noColors = fakeCtx();
    assert.equal(Scenery.drawWeather(noColors, weatherFrame("monkey", { weather: "downpour" })), 0);
    assert.equal(noColors.calls.length, 0, "配色源缺席时仍画了出来");
    globalThis.MapMarks = savedMarks;
});

test("天气粒子走独立配额：空气层读数与 AIR_CAP 一个粒子都不动", () => {
    assert.deepEqual(Scenery.AIR_CAP, { light: 8, rich: 24 });
    assert.deepEqual(Object.keys(Scenery.WEATHER_CAP).sort(), ["light", "rich"]);
    const frame = weatherFrame("dragon", { width: 80, height: 80, grid: Array(80 * 80).fill(M.T.FLOOR),
        fov: Array(80 * 80).fill(1), x1: 79, y1: 79 });
    ["light", "rich"].forEach((tier) => {
        globalThis.uiOpts = { scenery: tier, reduceMotion: false };
        WEATHERS.forEach((key) => {
            Scenery.drawAir(fakeCtx(), Object.assign({}, frame, { weather: key }));
            const air = Scenery.stats().airParticles;
            assert.ok(air > 0 && air <= Scenery.AIR_CAP[tier], `${key} 把空气层读数推到 ${air}`);
            const weather = Scenery.drawWeather(fakeCtx(), Object.assign({}, frame, { weather: key }));
            assert.equal(Scenery.stats().airParticles, air, `${key} 画天气时动了空气层读数`);
            assert.ok(weather <= Scenery.WEATHER_CAP[tier], `${key} 天气粒子 ${weather} 冲破配额`);
            assert.equal(Scenery.stats().weatherParticles, weather);
        });
    });
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const rich = Scenery.drawWeather(fakeCtx(), Object.assign({}, frame, { weather: "downpour" }));
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    const light = Scenery.drawWeather(fakeCtx(), Object.assign({}, frame, { weather: "downpour" }));
    assert.ok(rich > light && rich <= Scenery.WEATHER_CAP.rich, "浓档没有比轻档多");
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
});

test("迷雾裁切：视野全暗时天气层零绘制，关掉迷雾后照画", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    WEATHERS.forEach((key) => {
        const dark = fakeCtx();
        assert.equal(Scenery.drawWeather(dark, weatherFrame("monkey", { weather: key, fov: Array(24 * 18).fill(0) })), 0);
        assert.equal(dark.calls.length, 0, `${key} 透雾画到了黑地图上`);
        const open = fakeCtx();
        assert.ok(Scenery.drawWeather(open, weatherFrame("monkey", { weather: key, fogOn: false, fov: Array(24 * 18).fill(0) })) > 0
            || key === "clear", `${key} 关掉迷雾后被误裁掉`);
    });
});

test("天气粒子与色罩都不越出一个 tile：逐格单画，量落点离格心不超过 16", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const n = 12;
    WEATHERS.forEach((key) => {
        let drawn = 0;
        for (let y = 0; y < n; y++) {
            for (let x = 0; x < n; x++) {
                const frame = weatherFrame("monkey", {
                    weather: key, dayPart: "night", width: n, height: n,
                    grid: Array(n * n).fill(M.T.FLOOR), fov: Array(n * n).fill(1),
                    x0: x, x1: x, y0: y, y1: y
                });
                const { ctx, pts } = trackCtx();
                const count = Scenery.drawWeather(ctx, frame);
                if (count > 0) drawn++;
                const cx = x * 32 + 16, cy = y * 32 + 16;
                pts.forEach(([px, py]) => {
                    assert.ok(Math.abs(px - cx) <= 16 && Math.abs(py - cy) <= 16,
                        `${key} 在 (${x},${y}) 越出这一格：(${(px - cx).toFixed(1)},${(py - cy).toFixed(1)})`);
                });
            }
        }
        if (key !== "clear") assert.ok(drawn > 0, `${key} 一个粒子都没落，量不到东西`);
    });
});

test("天气层不改帧数据，也不改 drawGround / drawTile / drawAir 的签名与返回类型", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    assert.equal(Scenery.drawWeather.length, 2, "drawWeather 的签名不是 (ctx, frame)");
    assert.equal(Scenery.drawGround.length, 2);
    assert.equal(Scenery.drawTile.length, 8);
    assert.equal(Scenery.drawAir.length, 2);

    const frame = weatherFrame("monkey", { weather: "sand", dayPart: "dusk" });
    const before = JSON.stringify(frame);
    Scenery.drawWeather(fakeCtx(), frame);
    assert.equal(JSON.stringify(frame), before, "天气层改写了帧数据");

    const plant = fakeCtx();
    assert.equal(Scenery.drawTile(plant, frame, 3, 3, M.T.PLANT, 0, 0, 1000), false);
    assert.ok(plant.calls.some((c) => c[0] === "quadraticCurveTo"), "草格契约被打破");
    assert.equal(Scenery.drawTile(fakeCtx(), frame, 3, 3, M.T.TREE, 0, 0, 1000), true);
    assert.equal(Scenery.drawAir(fakeCtx(), frame) === undefined, true, "drawAir 不再返回 undefined");
});

test("REALM_ART 与 PRESETS 逐字未动", () => {
    assert.deepEqual(Scenery.REALM_ART, {
        rat: { ground: "hearth", detail: "mossStone", air: "dust" },
        ox: { ground: "paddy", detail: "rice", air: "seed" },
        rabbit: { ground: "petal", detail: "blossom", air: "petal" },
        snake: { ground: "scale", detail: "shell", air: "scale" },
        horse: { ground: "grassRipple", detail: "tussock", air: "leaf" },
        sheep: { ground: "cloudMoss", detail: "clover", air: "fluff" },
        monkey: { ground: "leafLitter", detail: "vine", air: "leaf" },
        chicken: { ground: "furrow", detail: "grain", air: "chaff" },
        dog: { ground: "crackedEarth", detail: "paw", air: "chaff" },
        pig: { ground: "mudRipple", detail: "mushroom", air: "bubble" },
        tiger: { ground: "frostLeaf", detail: "clawMark", air: "frostNeedle" },
        dragon: { ground: "cloudRing", detail: "crystal", air: "cloudSwirl" }
    });
    assert.deepEqual(Scenery.PRESETS, {
        A: {
            ground: "#8aa36b", groundDark: "#446b4d", leaf: "#3f7652", leafLight: "#84a864", leafDark: "#234b3a",
            trunk: "#604b35", rock: "#7d8c78", rockLight: "#aab59a", accent: "#d7d59a", air: "#dce7b0", mist: "#d8e6cf"
        },
        B: {
            ground: "#62858b", groundDark: "#315b67", leaf: "#2f6d73", leafLight: "#71aaa0", leafDark: "#193f4d",
            trunk: "#46545a", rock: "#647c86", rockLight: "#93adb2", accent: "#a9f2df", air: "#c4fff0", mist: "#a9c9d2"
        },
        C: {
            ground: "#b09b62", groundDark: "#71633d", leaf: "#708345", leafLight: "#b4bb62", leafDark: "#465b32",
            trunk: "#715033", rock: "#95866a", rockLight: "#c0ae82", accent: "#ffe1a0", air: "#fff0ba", mist: "#ead9ad"
        },
        D: {
            ground: "#705444", groundDark: "#35271f", leaf: "#66764c", leafLight: "#91a36b", leafDark: "#3c4934",
            trunk: "#49362b", rock: "#6d6255", rockLight: "#978773", accent: "#e0a65c", air: "#e8c889", mist: "#a89278"
        }
    });
});

test("树格缓存仍只烤一张：天气层不碰精灵缓存", () => {
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    globalThis.document = { createElement() { return { width: 0, height: 0, getContext: () => fakeCtx() }; } };
    Scenery.invalidate();
    const frame = weatherFrame("monkey", { weather: "snow" });
    const before = Scenery.stats().bakes;
    Scenery.drawTile(fakeCtx(), frame, 2, 2, M.T.TREE, 0, 0, 1000);
    Scenery.drawTile(fakeCtx(), frame, 2, 2, M.T.TREE, 0, 0, 1200);
    assert.equal(Scenery.stats().bakes, before + 1, "同一棵树被重烤");
    Scenery.drawWeather(fakeCtx(), frame);
    assert.equal(Scenery.stats().bakes, before + 1, "天气层烤了精灵");
    delete globalThis.document;
});

test("景观模块仍不含随机数、逐粒子模糊、存档、玩法状态或文字绘制", () => {
    const src = fs.readFileSync(path.join(ROOT, "js/sprites/scenery.js"), "utf8");
    const bare = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.ok(!/Math\.random/.test(bare), "天气每帧随机会让同一地图每次刷新变样");
    assert.ok(!/\brng\b/.test(bare), "景观不得另接玩法随机数");
    assert.ok(!/shadow(Blur|Color)\s*=/.test(bare), "逐粒子 shadowBlur 会重演旧性能问题");
    assert.ok(!/localStorage|GAME\.|mapState|runSalt/.test(bare), "纯表现层碰了存档或玩法状态");
    assert.ok(!/(fillText|strokeText)\s*\(/.test(bare), "景观层不得写字");
    assert.ok(!/createLinearGradient|createRadialGradient/.test(bare), "色罩必须是平涂，不许渐变");
    // 天气层只走全模块共用的那个 hash，不另起随机源。
    const weather = bare.slice(bare.indexOf("function weatherClock"), bare.indexOf("root.MapScenery = {"));
    assert.match(weather, /\bhash\(/, "天气层没有走确定性 hash");
    assert.ok(!/Date\.now|performance\.now/.test(weather), "天气层自己取了时钟");
});
