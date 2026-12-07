/* =========================================================
 * props.test.cjs —— 十二界陈设（js/sprites/props.js）的护栏
 *
 * 量五件事：① 七十六件都画得出、且一个像素都不出格；② 降级一律安静返回 false；
 * ③ 纯表现层（无随机数、无逐粒子模糊、不碰存档与玩法状态、无二进制素材）；
 * ④ index.html 的接线顺序（scenery → props → mapdata）；
 * ⑤ 三期起的完好 / 破败两态：同一件两种样子都画得出、确实不同、破败态动效停转。
 * 四期：每界再添两件（合计七十六件），原有五十二件的名字、下标与画法一个字不许动。
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
globalThis.uiOpts = { scenery: "light", reduceMotion: false };
const M = require(path.join(ROOT, "js/map/mapdata.js"));
require(path.join(ROOT, "js/sprites/scenery.js"));
require(path.join(ROOT, "js/sprites/mapmarks.js"));
const Props = require(path.join(ROOT, "js/sprites/props.js"));

const REALMS = ["rat", "ox", "rabbit", "snake", "horse", "sheep",
    "monkey", "chicken", "dog", "pig", "tiger", "dragon"];
const TAU = Math.PI * 2;

/* 记录式画布：跟着 save/translate/scale/rotate 走一遍仿射变换，
   把每个路径点换算成画布绝对坐标——「不出格」才量得准。
   globalAlpha 走访问器：只改透明度不动路径的动效（如水晶高光）也能量出来。 */
function recorder() {
    const m = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const log = [];
    const points = [];
    let paints = 0;
    let alpha = 1;
    const push = (x, y) => points.push([m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const ctx = { fillStyle: "#000", strokeStyle: "#000", lineWidth: 1, lineCap: "butt", lineJoin: "miter" };
    Object.defineProperty(ctx, "globalAlpha", {
        get: () => alpha,
        set: (v) => { alpha = v; log.push(["globalAlpha", v]); }
    });
    const def = (name, fn) => { ctx[name] = (...args) => { log.push([name, ...args]); if (fn) fn(...args); }; };
    def("save", () => { stack.push(m.slice()); });
    def("restore", () => { const t = stack.pop(); if (t) for (let i = 0; i < 6; i++) m[i] = t[i]; });
    def("translate", (x, y) => { m[4] += m[0] * x + m[2] * y; m[5] += m[1] * x + m[3] * y; });
    def("scale", (sx, sy) => { m[0] *= sx; m[1] *= sx; m[2] *= sy; m[3] *= sy; });
    def("rotate", (r) => {
        const cs = Math.cos(r), sn = Math.sin(r);
        const a = m[0] * cs + m[2] * sn, b = m[1] * cs + m[3] * sn;
        const c = -m[0] * sn + m[2] * cs, d = -m[1] * sn + m[3] * cs;
        m[0] = a; m[1] = b; m[2] = c; m[3] = d;
    });
    def("beginPath");
    def("closePath");
    def("moveTo", (x, y) => push(x, y));
    def("lineTo", (x, y) => push(x, y));
    def("quadraticCurveTo", (cx, cy, x, y) => { push(cx, cy); push(x, y); });
    def("bezierCurveTo", (a1, b1, a2, b2, x, y) => { push(a1, b1); push(a2, b2); push(x, y); });
    def("arc", (x, y, r, a0, a1, ccw) => {
        /* 按画布语义沿弧取样：ccw=false 顺时针（角度增），ccw=true 逆时针 */
        const from = Number(a0) || 0;
        let sweep = (Number.isFinite(Number(a1)) ? Number(a1) : from) - from;
        if (ccw) sweep = -sweep;
        sweep = ((sweep % TAU) + TAU) % TAU;
        if (sweep === 0) sweep = TAU;
        for (let i = 0; i <= 24; i++) {
            const a = ccw ? from - sweep * i / 24 : from + sweep * i / 24;
            push(x + Math.cos(a) * r, y + Math.sin(a) * r);
        }
    });
    def("ellipse", (x, y, rx, ry, rot) => {
        const c = Math.cos(rot || 0), s = Math.sin(rot || 0);
        const ex = Math.sqrt((rx * c) * (rx * c) + (ry * s) * (ry * s));
        const ey = Math.sqrt((rx * s) * (rx * s) + (ry * c) * (ry * c));
        push(x - ex, y); push(x + ex, y); push(x, y - ey); push(x, y + ey);
    });
    def("rect", (x, y, w, h) => { push(x, y); push(x + w, y); push(x + w, y + h); push(x, y + h); });
    def("fillRect", (x, y, w, h) => { push(x, y); push(x + w, y); push(x + w, y + h); push(x, y + h); });
    def("fill", () => { paints++; });
    def("stroke", () => { paints++; });
    ctx.log = log;
    ctx.points = points;
    Object.defineProperty(ctx, "paints", { get: () => paints });
    return ctx;
}

function frameOf(zid, extra) {
    return Object.assign({
        zid, realm: zid, style: M.sceneryStyleOf(zid), motif: M.sceneryMotifOf(zid),
        tile: 32, ox: 0, oy: 0, ts: 1000, airOn: true
    }, extra || {});
}

function render(kind, frame, px, py, ts) {
    const ctx = recorder();
    const ok = Props.draw(ctx, frame, kind, px, py, ts);
    return { ctx, ok };
}

/* 二期：只有这六件「本来就该动」的陈设用 ts，其余一律静物。 */
const ANIMATED = ["ratHearth", "oxWaterwheel", "horseWindmill", "dragonCrystal", "snakeMossWell", "chickenTray"];
/* 二期定下的三十六件：一件不许少、不许改名、不许挪位置（三期只许往后添） */
const LEGACY = {
    rat: ["ratHearth", "ratFirewood", "ratCocoBowl"],
    ox: ["oxWaterwheel", "oxPlow", "oxRidgeStone"],
    rabbit: ["rabbitOsmanthus", "rabbitMortar", "rabbitMoonGate"],
    snake: ["snakeCrevice", "snakeMossWell", "snakeShed"],
    horse: ["horseWindmill", "horseHitchPost", "horseTrough"],
    sheep: ["sheepStele", "sheepFold", "sheepVine"],
    monkey: ["monkeyTrellis", "monkeyStoneStool", "monkeyPits"],
    chicken: ["chickenCoop", "chickenGranary", "chickenTray"],
    dog: ["dogKennel", "dogMarker", "dogBone"],
    pig: ["pigMudPit", "pigSlopBucket", "pigMushroomRack"],
    tiger: ["tigerClawRock", "tigerDeadwood", "tigerFrostStone"],
    dragon: ["dragonPillar", "dragonCrystal", "dragonGate"]
};
const LEGACY_NAMES = [].concat(...Object.values(LEGACY));
/* 三期定下的十六件：一件不许少、不许改名、不许挪位置（四期只许往后添） */
const PHASE3 = {
    rat: ["ratGranary", "ratOilLamp"],
    ox: ["oxGrainBasket"],
    rabbit: ["rabbitBasket"],
    snake: ["snakeStoneLamp"],
    horse: ["horseSaddleRack", "horseHaystack"],
    sheep: ["sheepMilkPail"],
    monkey: ["monkeyBranch", "monkeyChessboard"],
    chicken: ["chickenEggBasket"],
    dog: ["dogFoodBowl"],
    pig: ["pigSlopVat"],
    tiger: ["tigerPeltStone"],
    dragon: ["dragonCoilBase", "dragonCenser"]
};
const PHASE3_NAMES = [].concat(...Object.values(PHASE3));
/* 四期新添的二十四件：每界两件，一律排在各界现有陈设之后 */
const PHASE4 = {
    rat: ["ratBambooCage", "ratOilJar"],
    ox: ["oxBellRack", "oxSharePile"],
    rabbit: ["rabbitPestle", "rabbitWineJar"],
    snake: ["snakeEggStone", "snakeHerbMortar"],
    horse: ["horseShoePile", "horseSieve"],
    sheep: ["sheepBell", "sheepShears"],
    monkey: ["monkeyWineJar", "monkeyVineBasket"],
    chicken: ["chickenDuster", "chickenBroodNest"],
    dog: ["dogWhistle", "dogDoorStone"],
    pig: ["pigSlopLadle", "pigScarecrow"],
    tiger: ["tigerFangString", "tigerScratchLog"],
    dragon: ["dragonScale", "dragonCloudDrum"]
};
const PHASE4_NAMES = [].concat(...Object.values(PHASE4));
/* 原有五十二件（二期三十六 + 三期十六）：回归护栏，四期一个字都不许动 */
const PRIOR_NAMES = LEGACY_NAMES.concat(PHASE3_NAMES);
const ALL_KINDS = [];
REALMS.forEach((zid) => Props.kindsOf(frameOf(zid)).forEach((k) => ALL_KINDS.push([k, zid])));
const STATIC = ALL_KINDS.map(([k]) => k).filter((k) => !ANIMATED.includes(k));

/* 破败态的可见标志：整件先压一道淡（globalAlpha < 1）再落笔。
   完好态的第一笔永远是路径——没有哪件陈设一上来就动透明度。 */
function isWorn(ctx) {
    const first = ctx.log.find(([name]) => !["save", "restore", "translate", "scale", "rotate"].includes(name));
    return !!first && first[0] === "globalAlpha" && first[1] < 1;
}

/* 扫出一格完好的：破败态的动效陈设是熄火停转的，量「必须动」得先挑对格子 */
function intactCell(kind, frame) {
    for (let i = 0; i < 40; i++) {
        const px = (i % 8) * frame.tile, py = Math.floor(i / 8) * frame.tile;
        const { ctx, ok } = render(kind, frame, px, py, 1000);
        if (ok && !isWorn(ctx)) return [px, py];
    }
    assert.fail(`${kind} 扫了四十格都没有完好的`);
}

/* 扫出一格破败的 */
function wornCell(kind, frame) {
    for (let i = 0; i < 40; i++) {
        const px = (i % 8) * frame.tile, py = Math.floor(i / 8) * frame.tile;
        const { ctx, ok } = render(kind, frame, px, py, 1000);
        if (ok && isWorn(ctx)) return [px, py];
    }
    assert.fail(`${kind} 扫了四十格都没有破败的`);
}

function realmOfKind(kind) {
    const hit = ALL_KINDS.find(([k]) => k === kind);
    assert.ok(hit, `${kind} 不属于任何一界`);
    return hit[1];
}

function outOfTile(ctx, px, py, tile) {
    return ctx.points.filter(([x, y]) => x < px || x > px + tile || y < py || y > py + tile);
}

test("导出形状：KINDS / draw / kindsOf / enabled 四件套，KINDS 非空且原有五十二件一件不少", () => {
    assert.deepEqual(Object.keys(Props).sort(), ["KINDS", "draw", "enabled", "kindsOf"]);
    assert.equal(typeof Props.draw, "function");
    assert.equal(typeof Props.kindsOf, "function");
    assert.equal(typeof Props.enabled, "function");
    const names = Object.keys(Props.KINDS);
    assert.equal(names.length, 76, "二期三十六件 + 三期十六件 + 四期二十四件");
    names.forEach((n) => assert.equal(typeof Props.KINDS[n], "function", `${n} 不是绘制函数`));
    assert.deepEqual(names.slice().sort(), [...new Set(names)].sort(), "陈设种类名重复");
    LEGACY_NAMES.forEach((n) => assert.ok(names.includes(n), `二期那件 ${n} 不见了`));
    assert.equal(LEGACY_NAMES.length, 36);
    PHASE3_NAMES.forEach((n) => assert.ok(names.includes(n), `三期那件 ${n} 不见了`));
    assert.equal(PHASE3_NAMES.length, 16);
    assert.equal(PRIOR_NAMES.length, 52, "原有五十二件");
});

test("十二界各五到七件：原有三件排在最前、名字一个不改，kindsOf 认 zid 也认 realm，未知界回空数组", () => {
    assert.equal(REALMS.length, 12);
    REALMS.forEach((zid) => {
        const kinds = Props.kindsOf(frameOf(zid));
        assert.ok(kinds.length >= 5 && kinds.length <= 7, `${zid} 的陈设应五到七件，实为 ${kinds.length}`);
        assert.deepEqual(kinds.slice(0, 3), LEGACY[zid], `${zid} 原有那三件被改名或挪了位置`);
        kinds.forEach((k) => assert.ok(Object.prototype.hasOwnProperty.call(Props.KINDS, k), `${zid} 报了不存在的 ${k}`));
        assert.deepEqual(Props.kindsOf({ realm: zid }), kinds, `${zid} 只认 zid 不认 realm`);
        assert.deepEqual(kindsOf(zid), kinds);
    });
    assert.deepEqual(Props.kindsOf({ zid: "missing" }), []);
    assert.deepEqual(Props.kindsOf({}), []);
    assert.deepEqual(Props.kindsOf(null), []);
    assert.deepEqual(Props.kindsOf({ zid: "toString" }), [], "原型链上的名字不能当陈设");
    /* 发出去的是副本：调用方改它不许改到表里 */
    const first = Props.kindsOf(frameOf("rat"));
    first.push("hacked");
    assert.equal(Props.kindsOf(frameOf("rat")).length, 7);
});

function kindsOf(zid) { return Props.kindsOf({ zid }); }

test("七十六件都画得出，且一个像素都不出这一格", () => {
    const shapes = new Set();
    REALMS.forEach((zid) => {
        Props.kindsOf(frameOf(zid)).forEach((kind) => {
            const frame = frameOf(zid);
            const { ctx, ok } = render(kind, frame, 64, 96, 1000);
            assert.equal(ok, true, `${kind} 画不出来`);
            assert.ok(ctx.paints >= 4, `${kind} 只落了 ${ctx.paints} 笔，认不出是什么`);
            assert.ok(ctx.points.length > 0, `${kind} 没有路径点`);
            const out = ctx.points.filter(([x, y]) => x < 64 || x > 64 + frame.tile || y < 96 || y > 96 + frame.tile);
            assert.deepEqual(out, [], `${kind} 画出了格子（原点 64,96，tile=${frame.tile}）：${JSON.stringify(out.slice(0, 4))}`);
            shapes.add(JSON.stringify(ctx.log));
        });
    });
    assert.equal(shapes.size, 76, "有两件陈设画出来一模一样");
});

test("尺寸读 frame.tile：换大格也只占一格", () => {
    [16, 32, 48, 64].forEach((tile) => {
        const frame = frameOf("dragon", { tile });
        Props.kindsOf(frame).forEach((kind) => {
            const { ctx, ok } = render(kind, frame, 10, 20, 1000);
            assert.equal(ok, true, `${kind} 在 tile=${tile} 下画不出来`);
            const out = ctx.points.filter(([x, y]) => x < 10 || x > 10 + tile || y < 20 || y > 20 + tile);
            assert.deepEqual(out, [], `${kind} 在 tile=${tile} 下出了格`);
        });
    });
});

test("确定性：同一格同一 ts 两次画出来一模一样（七十六件都算）", () => {
    ALL_KINDS.forEach(([kind, zid]) => {
        const frame = frameOf(zid);
        const a = render(kind, frame, 32, 64, 1000);
        const b = render(kind, frame, 32, 64, 1000);
        assert.equal(a.ok, true, `${kind} 画不出来`);
        assert.deepEqual(a.ctx.log, b.ctx.log, `${kind} 同格同 ts 画出了两样`);
    });
});

test("动效陈设：换了 ts 确实不同（这六件必须动）", () => {
    assert.equal(ANIMATED.length, 6);
    ANIMATED.forEach((kind) => {
        const frame = frameOf(realmOfKind(kind));
        const [px, py] = intactCell(kind, frame);
        const base = JSON.stringify(render(kind, frame, px, py, 1000).ctx.log);
        /* 采样取不整除周期的值：某件陈设恰好转满一圈时与起点同形，那不算「没动」 */
        const moved = [1137, 1274, 1411, 1548, 1685].filter((ts) => {
            const c = render(kind, frame, px, py, ts);
            assert.equal(c.ok, true, `${kind} 在 ts=${ts} 下画不出来`);
            return JSON.stringify(c.ctx.log) !== base;
        });
        assert.ok(moved.length >= 3, `${kind} 换了 ts 几乎没动（5 帧里只有 ${moved.length} 帧不同）`);
    });
});

test("其余陈设是静物：不随 ts 变（全都在动会吵）", () => {
    assert.equal(STATIC.length, 70, "七十六件里只有六件该动");
    STATIC.forEach((kind) => {
        const frame = frameOf(realmOfKind(kind));
        const a = render(kind, frame, 32, 64, 1000);
        [0, 4321, 90000].forEach((ts) => {
            const c = render(kind, frame, 32, 64, ts);
            assert.deepEqual(a.ctx.log, c.ctx.log, `${kind} 随 ts 变了样：静物不该动`);
        });
    });
});

test("减动效：frame.reduceMotion 为 true 时完全静止，画出来的就是 ts=0 那一帧", () => {
    ALL_KINDS.forEach(([kind, zid]) => {
        const zero = render(kind, frameOf(zid), 32, 64, 0);
        assert.equal(zero.ok, true, `${kind} 画不出来`);
        [1000, 4321, 90000].forEach((ts) => {
            const calm = render(kind, frameOf(zid, { reduceMotion: true }), 32, 64, ts);
            assert.equal(calm.ok, true, `${kind} 减动效下画不出来`);
            assert.deepEqual(calm.ctx.log, zero.ctx.log, `${kind} 在减动效下仍随 ts 变（ts=${ts}）`);
        });
        /* 不传这个字段 = 照常动：动效陈设必须还在动（破败格本来就是停转的，得挑完好的那格量） */
        if (ANIMATED.includes(kind)) {
            const frame = frameOf(zid);
            const [px, py] = intactCell(kind, frame);
            const moving = render(kind, frame, px, py, 1700);
            const still = render(kind, frame, px, py, 0);
            assert.notDeepEqual(still.ctx.log, moving.ctx.log, `${kind} 没传 reduceMotion 却不动了`);
        }
    });
    /* 只有严格 true 才算减动效：false 与不传都照常动 */
    const oxFrame = frameOf("ox");
    const [oxPx, oxPy] = intactCell("oxWaterwheel", oxFrame);
    const still = render("oxWaterwheel", frameOf("ox", { reduceMotion: false }), oxPx, oxPy, 1700);
    const frozen = render("oxWaterwheel", oxFrame, oxPx, oxPy, 1700);
    assert.deepEqual(still.ctx.log, frozen.ctx.log, "reduceMotion=false 与不传应当一致");
    const zero = render("oxWaterwheel", oxFrame, oxPx, oxPy, 0);
    assert.notDeepEqual(still.ctx.log, zero.ctx.log, "reduceMotion=false 不该把动效冻住");
});

test("动效不出格：六件动效陈设扫一整圈相位，一个像素都不出这一格", () => {
    ANIMATED.forEach((kind) => {
        const frame = frameOf(realmOfKind(kind));
        for (let ts = 0; ts <= 4000; ts += 41) {
            const { ctx, ok } = render(kind, frame, 64, 96, ts);
            assert.equal(ok, true, `${kind} 在 ts=${ts} 下画不出来`);
            const out = outOfTile(ctx, 64, 96, frame.tile);
            assert.deepEqual(out, [], `${kind} 在 ts=${ts} 下出了格：${JSON.stringify(out.slice(0, 4))}`);
        }
    });
});

test("完好 / 破败两态：同一件陈设两种样子都画得出、都不出格，且确实不同", () => {
    ALL_KINDS.forEach(([kind, zid]) => {
        const frame = frameOf(zid);
        const good = render(kind, frame, ...intactCell(kind, frame), 1000);
        const bad = render(kind, frame, ...wornCell(kind, frame), 1000);
        [["完好", good], ["破败", bad]].forEach(([tag, r]) => {
            assert.equal(r.ok, true, `${kind} ${tag}态画不出来`);
            assert.ok(r.ctx.paints >= 4, `${kind} ${tag}态只落了 ${r.ctx.paints} 笔，认不出是什么`);
            assert.ok(r.ctx.points.length > 0, `${kind} ${tag}态没有路径点`);
        });
        assert.notDeepEqual(good.ctx.log, bad.ctx.log, `${kind} 完好与破败画出来一模一样`);
    });
});

test("两态都不出格：七十六件各扫四十八格，一个像素都不许出去，且每件都两种状态都见得到", () => {
    ALL_KINDS.forEach(([kind, zid]) => {
        const frame = frameOf(zid);
        let worn = 0, intact = 0;
        for (let i = 0; i < 48; i++) {
            const px = (i % 8) * frame.tile, py = Math.floor(i / 8) * frame.tile;
            const { ctx, ok } = render(kind, frame, px, py, 1000);
            assert.equal(ok, true, `${kind} 在格 (${px},${py}) 画不出来`);
            assert.deepEqual(outOfTile(ctx, px, py, frame.tile), [], `${kind} 在格 (${px},${py}) 出了格`);
            if (isWorn(ctx)) worn++; else intact++;
        }
        assert.ok(worn > 0 && intact > 0, `${kind} 扫了 48 格只见一种状态（完好 ${intact} / 破败 ${worn}）`);
    });
});

test("破败态由格坐标定死：同一格画两次同状态，同一格上两件陈设同状态", () => {
    const frame = frameOf("dragon");
    let seen = { worn: 0, intact: 0 };
    for (let i = 0; i < 24; i++) {
        const px = (i % 6) * frame.tile, py = Math.floor(i / 6) * frame.tile;
        const a = render("dragonPillar", frame, px, py, 1000);
        const b = render("dragonPillar", frame, px, py, 1000);
        assert.equal(isWorn(a.ctx), isWorn(b.ctx), `格 (${px},${py}) 两次画出了两种状态`);
        /* 状态只跟格走，不跟 kind 走：同一格上另一件陈设也是同一个状态 */
        const other = render("dragonGate", frame, px, py, 1000);
        assert.equal(isWorn(a.ctx), isWorn(other.ctx), `格 (${px},${py}) 上两件陈设状态不一致`);
        seen[isWorn(a.ctx) ? "worn" : "intact"]++;
    }
    assert.ok(seen.worn > 0 && seen.intact > 0, "二十四格里应当两种状态都出现");
});

test("破败比例：扫一片格子约四成破败（太少看不出这一界荒了，太多像没一件好的）", () => {
    const frame = frameOf("rat");
    const N = 20;
    let worn = 0;
    for (let i = 0; i < N * N; i++) {
        const px = (i % N) * frame.tile, py = Math.floor(i / N) * frame.tile;
        if (isWorn(render("ratHearth", frame, px, py, 0).ctx)) worn++;
    }
    const ratio = worn / (N * N);
    assert.ok(ratio > 0.25 && ratio < 0.55, `破败占比 ${ratio.toFixed(3)} 不在四成上下`);
});

test("破败态的动效陈设熄火停转：换 ts 也不变，减动效下同样静止", () => {
    ANIMATED.forEach((kind) => {
        const zid = realmOfKind(kind);
        const frame = frameOf(zid);
        const [wx, wy] = wornCell(kind, frame);
        const base = render(kind, frame, wx, wy, 1000);
        [0, 1137, 4321, 90000].forEach((ts) => {
            const c = render(kind, frame, wx, wy, ts);
            assert.deepEqual(c.ctx.log, base.ctx.log, `${kind} 破败态还在动（ts=${ts}）：破败就该熄火停转`);
        });
        const calm = render(kind, frameOf(zid, { reduceMotion: true }), wx, wy, 4321);
        assert.deepEqual(calm.ctx.log, base.ctx.log, `${kind} 破败态在减动效下变了样`);
    });
});

test("三期新陈设：十二界各添一到两件，名字跟着界名走、不与二期那三十六件撞车", () => {
    REALMS.forEach((zid) => {
        const fresh = Props.kindsOf(frameOf(zid)).filter((k) => !LEGACY[zid].includes(k));
        assert.ok(fresh.length >= 1 && fresh.length <= 4, `${zid} 应添一到四件，实为 ${fresh.length}`);
        fresh.forEach((k) => {
            assert.ok(k.startsWith(zid), `${k} 的名字没跟着界名 ${zid} 走`);
            assert.ok(!LEGACY_NAMES.includes(k), `${k} 与二期陈设撞名`);
            assert.ok(/^[a-z]+[A-Z][A-Za-z]*$/.test(k), `${k} 不是「界名 + 驼峰」的写法`);
        });
    });
    const total = REALMS.reduce((n, zid) => n + Props.kindsOf(frameOf(zid)).length, 0);
    assert.equal(total, 76, "十二界合计应七十六件");
});

test("四期新陈设：十二界各添两件、合计二十四件，名字跟着界名走、不与原有五十二件撞车", () => {
    assert.equal(PHASE4_NAMES.length, 24, "四期应添二十四件");
    REALMS.forEach((zid) => {
        const kinds = Props.kindsOf(frameOf(zid));
        /* 原有那三件 + 三期那几件必须原封不动地排在最前，四期新件一律排在其后 */
        const prior = LEGACY[zid].concat(PHASE3[zid]);
        assert.deepEqual(kinds.slice(0, prior.length), prior, `${zid} 原有那 ${prior.length} 件被改名或挪了位置`);
        assert.deepEqual(kinds.slice(prior.length), PHASE4[zid], `${zid} 四期那两件不在最后`);
        PHASE4[zid].forEach((k) => {
            assert.ok(k.startsWith(zid), `${k} 的名字没跟着界名 ${zid} 走`);
            assert.ok(!PRIOR_NAMES.includes(k), `${k} 与原有五十二件撞名`);
            assert.ok(/^[a-z]+[A-Z][A-Za-z]*$/.test(k), `${k} 不是「界名 + 驼峰」的写法`);
            assert.ok(Object.prototype.hasOwnProperty.call(Props.KINDS, k), `${k} 没有对应的绘制函数`);
        });
    });
    /* 二十四件新名互不重复，也不得与原有五十二件重复 */
    assert.equal(new Set(PHASE4_NAMES).size, 24, "四期新件名自相重复");
    PHASE4_NAMES.forEach((k) => assert.ok(!PRIOR_NAMES.includes(k), `${k} 与原有五十二件撞名`));
    const total = REALMS.reduce((n, zid) => n + Props.kindsOf(frameOf(zid)).length, 0);
    assert.equal(total, 76, "十二界合计应七十六件");
});

test("四期二十四件：都画得出、不出格、两态都画得出且确实不同、同格同 ts 两次一致", () => {
    PHASE4_NAMES.forEach((kind) => {
        const zid = realmOfKind(kind);
        const frame = frameOf(zid);
        /* 完好态 */
        const [gx, gy] = intactCell(kind, frame);
        const good = render(kind, frame, gx, gy, 1000);
        assert.equal(good.ok, true, `${kind} 完好态画不出来`);
        assert.ok(good.ctx.paints >= 4, `${kind} 完好态只落了 ${good.ctx.paints} 笔，认不出是什么`);
        assert.deepEqual(outOfTile(good.ctx, gx, gy, frame.tile), [], `${kind} 完好态出了格`);
        /* 破败态 */
        const [wx, wy] = wornCell(kind, frame);
        const bad = render(kind, frame, wx, wy, 1000);
        assert.equal(bad.ok, true, `${kind} 破败态画不出来`);
        assert.ok(bad.ctx.paints >= 4, `${kind} 破败态只落了 ${bad.ctx.paints} 笔，认不出是什么`);
        assert.deepEqual(outOfTile(bad.ctx, wx, wy, frame.tile), [], `${kind} 破败态出了格`);
        /* 两态确实不同 */
        assert.notDeepEqual(good.ctx.log, bad.ctx.log, `${kind} 完好与破败画出来一模一样`);
        /* 同一格同一 ts 两次一模一样 */
        assert.deepEqual(render(kind, frame, gx, gy, 1000).ctx.log, good.ctx.log, `${kind} 同格同 ts 画出了两样`);
        /* 新件一律是静物：不随 ts 变 */
        [0, 4321, 90000].forEach((ts) => {
            assert.deepEqual(render(kind, frame, gx, gy, ts).ctx.log, good.ctx.log, `${kind} 随 ts 变了样：四期新件都该是静物`);
        });
    });
});

test("四期二十四件：四档 tile 下都只占一格，且破败态由格坐标定死", () => {
    PHASE4_NAMES.forEach((kind) => {
        const zid = realmOfKind(kind);
        [16, 32, 48, 64].forEach((tile) => {
            const frame = frameOf(zid, { tile });
            for (let i = 0; i < 12; i++) {
                const px = (i % 4) * tile, py = Math.floor(i / 4) * tile;
                const { ctx, ok } = render(kind, frame, px, py, 1000);
                assert.equal(ok, true, `${kind} 在 tile=${tile} 格 (${px},${py}) 画不出来`);
                assert.deepEqual(outOfTile(ctx, px, py, tile), [], `${kind} 在 tile=${tile} 格 (${px},${py}) 出了格`);
            }
        });
        /* 状态只跟格走：同一格上换一件四期新件，状态不变 */
        const frame = frameOf(zid);
        const other = PHASE4[zid][0] === kind ? PHASE4[zid][1] : PHASE4[zid][0];
        for (let i = 0; i < 16; i++) {
            const px = (i % 4) * frame.tile, py = Math.floor(i / 4) * frame.tile;
            const a = render(kind, frame, px, py, 1000);
            const b = render(other, frame, px, py, 1000);
            assert.equal(isWorn(a.ctx), isWorn(b.ctx), `格 (${px},${py}) 上 ${kind} 与 ${other} 状态不一致`);
        }
    });
});

test("未知 kind / 坏参数 / 模块停用 / 配色源缺失：一律安静返回 false，零绘制，不抛异常", () => {
    const frame = frameOf("monkey");
    ["nope", "toString", "__proto__", "constructor", "", null, undefined, 42, {}].forEach((kind) => {
        const { ctx, ok } = render(kind, frame, 0, 0, 1000);
        assert.equal(ok, false, `kind=${String(kind)} 竟画出来了`);
        assert.equal(ctx.log.length, 0, `kind=${String(kind)} 停用时仍有绘制调用`);
    });

    assert.equal(Props.draw(null, frame, "monkeyTrellis", 0, 0, 0), false);
    assert.equal(Props.draw(recorder(), null, "monkeyTrellis", 0, 0, 0), false);
    assert.equal(Props.draw(recorder(), frameOf("monkey", { tile: 0 }), "monkeyTrellis", 0, 0, 0), false);
    assert.equal(Props.draw(recorder(), frameOf("monkey", { tile: NaN }), "monkeyTrellis", 0, 0, 0), false);
    assert.equal(Props.draw(recorder(), frame, "monkeyTrellis", NaN, 0, 0), false);
    assert.equal(Props.draw(recorder(), { zid: "missing", tile: 32 }, "monkeyTrellis", 0, 0, 0), false);

    /* 氛围关闭 */
    const off = render("monkeyTrellis", frameOf("monkey", { airOn: false }), 0, 0, 1000);
    assert.equal(off.ok, false);
    assert.equal(off.ctx.log.length, 0, "airOn=false 仍在画");
    globalThis.uiOpts.scenery = "off";
    const stopped = render("monkeyTrellis", frame, 0, 0, 1000);
    assert.equal(stopped.ok, false);
    assert.equal(stopped.ctx.log.length, 0, "scenery=off 仍在画");
    globalThis.uiOpts.scenery = "light";

    /* 配色源缺失：三个真源少一个都安静降级 */
    [["MapScenery", "MapScenery"], ["GameMapData", "GameMapData"], ["MapMarks", "MapMarks"]].forEach(([key]) => {
        const saved = globalThis[key];
        delete globalThis[key];
        const { ctx, ok } = render("monkeyTrellis", frame, 0, 0, 1000);
        assert.equal(ok, false, `${key} 缺席时仍画了出来`);
        assert.equal(ctx.log.length, 0, `${key} 缺席时仍有绘制调用`);
        globalThis[key] = saved;
    });
});

test("enabled：氛围关闭或弹窗压图时为 false，其余为 true", () => {
    assert.equal(Props.enabled(frameOf("rat")), true);
    assert.equal(Props.enabled(frameOf("rat", { airOn: false })), false);
    assert.equal(Props.enabled(null), false);
    globalThis.uiOpts.scenery = "off";
    assert.equal(Props.enabled(frameOf("rat")), false);
    globalThis.uiOpts.scenery = "rich";
    assert.equal(Props.enabled(frameOf("rat")), true);
    globalThis.uiOpts.scenery = "light";
});

test("纯表现层：无随机数、无逐粒子模糊、不碰存档与玩法状态、不引二进制素材", () => {
    const src = fs.readFileSync(path.join(ROOT, "js/sprites/props.js"), "utf8");
    const bare = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.ok(!/Math\.random/.test(bare), "陈设每帧随机会让同一地图每次刷新变样");
    assert.ok(!/\brng\b/.test(bare), "陈设不得另接玩法随机数");
    assert.ok(!/shadow(Blur|Color)\s*=/.test(bare), "逐粒子 shadowBlur 会重演旧性能问题");
    assert.ok(!/localStorage|GAME\.|mapState|runSalt/.test(bare), "纯表现层碰了存档或玩法状态");
    assert.ok(!/new Image|<img|\.png|\.jpe?g|\.gif|\.webp|data:image/i.test(bare), "引了二进制素材");
    assert.ok(!/ctx\.(fillText|strokeText)\(/.test(bare), "陈设不该用文字冒充造型");
});

test("减动效信号只认 frame.reduceMotion：不擅自读全局开关、不读媒体查询", () => {
    const src = fs.readFileSync(path.join(ROOT, "js/sprites/props.js"), "utf8");
    const bare = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.ok(/frame\.reduceMotion/.test(bare), "props.js 里没有 frame.reduceMotion 这个入口");
    assert.ok(!/uiOpts\.reduceMotion/.test(bare), "陈设不得自己去读全局减动效开关");
    assert.ok(!/matchMedia|document\.documentElement|classList/.test(bare), "陈设不得自己去读系统偏好或 <html> 上的类");
});

test("页面接线：props 排在 scenery 之后、mapdata 之前，且带 ?v= 指纹", () => {
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const at = (needle) => html.indexOf(needle);
    assert.ok(at("js/sprites/props.js") > 0, "index.html 里没有 props.js");
    assert.ok(at("js/sprites/scenery.js") < at("js/sprites/props.js"), "props 排到了 scenery 之前");
    assert.ok(at("js/sprites/props.js") < at("js/map/mapdata.js"), "props 排到了 mapdata 之后");
    assert.match(html, /<script src="js\/sprites\/props\.js\?v=\d{8}[a-z]"><\/script>/, "props.js 的 script 标签没带 ?v= 指纹");
});
