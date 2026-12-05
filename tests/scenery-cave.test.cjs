const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
globalThis.uiOpts = { scenery: "light", reduceMotion: false };
const Scenery = require(path.join(ROOT, "js/sprites/scenery.js"));

function fakeCtx() {
    const calls = [];
    const ctx = { calls, globalAlpha: 1 };
    ["save", "restore", "translate", "rotate", "scale", "beginPath", "closePath", "moveTo", "lineTo",
        "quadraticCurveTo", "fill", "stroke", "fillRect", "drawImage", "ellipse", "arc"].forEach((name) => {
        ctx[name] = (...args) => calls.push([name, ...args]);
    });
    return ctx;
}

function makeFrame(extra) {
    const width = 8, height = 6, tile = 20, ox = 10, oy = 20;
    return Object.assign({
        width, height, tile, ox, oy, ts: 1000, fogOn: false, airOn: true,
        fov: Array(width * height).fill(1),
        doors: [{ x: 70, y: 50, broken: false }]
    }, extra || {});
}

function countCalls(ctx, name) {
    return ctx.calls.filter((call) => call[0] === name).length;
}

test("洞穴导出视觉计数；氛围关闭或压图时归零且不画", () => {
    assert.equal(typeof Scenery.drawCave, "function");
    globalThis.uiOpts = { scenery: "off", reduceMotion: false };
    Scenery.invalidate();
    const off = fakeCtx();
    assert.equal(Scenery.drawCave(off, makeFrame()), 0);
    assert.equal(off.calls.length, 0);
    assert.equal(Scenery.stats().caveEffects, 0);

    globalThis.uiOpts.scenery = "light";
    const covered = fakeCtx();
    assert.equal(Scenery.drawCave(covered, makeFrame({ airOn: false })), 0);
    assert.equal(covered.calls.length, 0);
    assert.equal(Scenery.stats().caveEffects, 0);
});

test("迷雾只画亮格中的门；关闭迷雾后不做视野裁切", () => {
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    const fov = Array(8 * 6).fill(0);
    fov[1 * 8 + 2] = 1;
    const doors = [{ x: 60, y: 50, broken: false }, { x: 160, y: 50, broken: false }];
    const fog = fakeCtx();
    assert.equal(Scenery.drawCave(fog, makeFrame({ fogOn: true, fov, doors })), 1);
    assert.equal(Scenery.stats().caveEffects, 1);
    assert.ok(fog.calls.some((call) => call[0] === "translate" && call[1] === 60 && call[2] === 50));
    assert.ok(!fog.calls.some((call) => call[0] === "translate" && call[1] === 160));

    const clear = fakeCtx();
    assert.equal(Scenery.drawCave(clear, makeFrame({ fogOn: false, fov, doors })), 2);
    assert.equal(Scenery.stats().caveEffects, 2);

    const unknown = fakeCtx();
    assert.equal(Scenery.drawCave(unknown, makeFrame({ fogOn: true, fov: null, doors })), 0);
});

test("减弱动效时不同 ts 的洞穴绘制调用完全一致", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: true };
    const frame = makeFrame({ doors: [{ x: 70, y: 50 }, { x: 120, y: 90 }] });
    const a = fakeCtx(), b = fakeCtx();
    assert.equal(Scenery.drawCave(a, Object.assign({}, frame, { ts: 1000 })), 2);
    assert.equal(Scenery.drawCave(b, Object.assign({}, frame, { ts: 9000 })), 2);
    assert.deepEqual(a.calls, b.calls);

    globalThis.uiOpts.reduceMotion = false;
    const moving = fakeCtx();
    Scenery.drawCave(moving, Object.assign({}, frame, { ts: 9000 }));
    assert.notDeepEqual(a.calls, moving.calls);
});

test("破封移除完整封纹并留下碎片，未破时封纹更清楚", () => {
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    const intact = fakeCtx(), broken = fakeCtx();
    assert.equal(Scenery.drawCave(intact, makeFrame({ doors: [{ x: 70, y: 50, broken: false }] })), 1);
    assert.equal(Scenery.drawCave(broken, makeFrame({ doors: [{ x: 70, y: 50, broken: true }] })), 1);
    assert.notDeepEqual(intact.calls, broken.calls);
    assert.ok(countCalls(broken, "fill") > countCalls(intact, "fill"), "破封应画出散落碎片");
});

test("没有 doors 时返回零并清空洞穴效果读数", () => {
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    assert.equal(Scenery.drawCave(fakeCtx(), makeFrame()), 1);
    for (const doors of [undefined, null, []]) {
        const ctx = fakeCtx();
        assert.equal(Scenery.drawCave(ctx, makeFrame({ doors })), 0);
        assert.equal(ctx.calls.length, 0);
        assert.equal(Scenery.stats().caveEffects, 0);
    }
});

test("洞口效果硬上限四；浓档比轻档多滴水与回声", () => {
    const doors = Array.from({ length: 12 }, (_, i) => ({ x: 20 + i * 15, y: 60, broken: false }));
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    const light = fakeCtx();
    assert.equal(Scenery.drawCave(light, makeFrame({ doors })), 4);
    assert.equal(Scenery.stats().caveEffects, 4);
    assert.equal(countCalls(light, "save"), 4);

    globalThis.uiOpts.scenery = "rich";
    const rich = fakeCtx();
    assert.equal(Scenery.drawCave(rich, makeFrame({ doors })), 4);
    assert.equal(Scenery.stats().caveEffects, 4);
    assert.ok(countCalls(rich, "ellipse") > countCalls(light, "ellipse"), "浓档应多画滴水");
    assert.ok(countCalls(rich, "stroke") > countCalls(light, "stroke"), "浓档应多画回声");
});

test("洞穴层保持纯视觉：无随机、模糊、文字、新 Canvas 或玩法状态", () => {
    const src = fs.readFileSync(path.join(ROOT, "js/sprites/scenery.js"), "utf8");
    const bare = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.ok(!/Math\.random/.test(bare));
    assert.ok(!/shadow(Blur|Color)\s*=/.test(bare));
    assert.ok(!/localStorage|GAME\.|mapState|runSalt/.test(bare));
    assert.ok(!/(fillText|strokeText)\s*\(/.test(bare), "洞名不由景观层写");

    const start = bare.indexOf("function caveInFov");
    const end = bare.indexOf("function draw(ctx, frame, phase)");
    assert.ok(start >= 0 && end > start);
    const cave = bare.slice(start, end);
    assert.match(cave, /\bhash\(/);
    assert.match(cave, /\bmotionTime\(/);
    assert.match(cave, /\blevelOf\(/);
    assert.ok(!/createElement|getContext|drawImage/.test(cave), "洞穴层不得另建 Canvas 或烤精灵");
    assert.ok(!/Math\.random|shadowBlur|localStorage|GAME\.|mapState|runSalt|fillText|strokeText/.test(cave));
});
