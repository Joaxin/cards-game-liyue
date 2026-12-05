/* =========================================================
 * fx-physics.test.cjs — 粒子物理时间基准 + 原地扩张环护栏
 *
 * 覆盖 2026-10-21「特效寿命没走完、粒子已飞出屏」修复：
 *  [环] 防御/护盾的静止扩张环必须留在落点（旧版缺 vx/vy，首帧变 NaN，环根本没画出来）
 *  [时间] 同一配方 60Hz / 120Hz 走出的最远距离必须一致（旧版按帧积分，高刷屏双倍距离）
 *  [行程] 白档防御爆发 / 死亡碎片的最远位移落在 100–400px，不再一帧穿屏
 *  [挥击] strike 寿命已抬到 500ms
 *
 * 运行：node --test tests/fx-physics.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const points = [];
let tx = 0, ty = 0;
const ctx = {
    globalAlpha: 1, shadowBlur: 0, shadowColor: "", strokeStyle: "", fillStyle: "", lineWidth: 1, lineCap: "",
    clearRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, stroke() {}, fill() {},
    setTransform() {}, rotate() {}, scale() {}, bezierCurveTo() {}, quadraticCurveTo() {},
    fillRect() { points.push([0, 0]); },
    translate(x, y) { tx = x; ty = y; points.push([x, y]); },
    moveTo(x, y) { points.push([tx + x, ty + y]); },
    lineTo(x, y) { points.push([tx + x, ty + y]); },
    arc(x, y) { points.push([x, y]); }
};
globalThis.document = {
    createElement() { return { style: {}, width: 0, height: 0, getContext: () => ctx }; },
    body: { appendChild() {} }, documentElement: { appendChild() {} }
};
globalThis.innerWidth = 800; globalThis.innerHeight = 600; globalThis.devicePixelRatio = 1;
let tick = null;
globalThis.requestAnimationFrame = (fn) => { tick = fn; return 1; };
globalThis.GAME = { battleSpeed: 1 };
Math.random = () => 0.5;   // 角度取配置中点、速度取中值，60/120Hz 比较同一条轨迹

require(path.join(__dirname, "../js/fx-canvas.js"));
const GameFx = globalThis.GameFx;
let clock = 0;

function frame(fps) {
    clock += 1000 / fps;
    points.length = 0;
    tick(clock);
    return points.splice(0);
}

function drain(fps = 60) {
    let quiet = 0, n = 0;
    while (quiet < 3 && n < 240) {
        const drawn = frame(fps);
        n++;
        quiet = drawn.length ? 0 : quiet + 1;
    }
}

function measure(spawn, fps, start) {
    spawn();
    const max = { d: 0 };
    let quiet = 0, n = 0;
    while (quiet < 3 && n < 240) {
        const drawn = frame(fps);
        n++;
        if (!drawn.length) { quiet++; continue; }
        quiet = 0;
        for (const p of drawn) {
            max.d = Math.max(max.d, Math.hypot(p[0] - start.x, p[1] - start.y));
        }
    }
    drain(fps);
    return max.d;
}

test("防御的原地扩张环留在落点，首帧坐标不许变 NaN", () => {
    GameFx.cardBurst("defense", "white", 100, 100);
    const drawn = frame(60);
    assert.ok(drawn.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)), "粒子坐标出现 NaN，画布会整颗丢掉");
    assert.ok(drawn.some(([x, y]) => Math.abs(x - 100) < 0.01 && Math.abs(y - 100) < 0.01),
        "没找到留在落点的扩张环——它又被当成会飞的粒子了");
    drain();
});

test("白档防御爆发的最远位移落在 100–400px", () => {
    const d = measure(() => GameFx.cardBurst("defense", "white", 300, 300), 60, { x: 300, y: 300 });
    assert.ok(d >= 100 && d <= 400, `白档防御位移 ${d.toFixed(1)}px，超出 100–400px 的可读区间`);
});

test("同一配方在 60Hz / 120Hz 下走出的距离一致（时间基准，不是按帧）", () => {
    const d60 = measure(() => GameFx.cardBurst("defense", "white", 300, 300), 60, { x: 300, y: 300 });
    const d120 = measure(() => GameFx.cardBurst("defense", "white", 300, 300), 120, { x: 300, y: 300 });
    const diff = Math.abs(d60 - d120) / d60;
    assert.ok(diff < 0.1, `60Hz=${d60.toFixed(1)}px / 120Hz=${d120.toFixed(1)}px，相差 ${(diff * 100).toFixed(1)}%`);
});

test("死亡碎片的最远位移落在 100–400px", () => {
    const d = measure(() => GameFx.shardBurst(300, 300, ["#fff"], 1), 60, { x: 300, y: 300 });
    assert.ok(d >= 100 && d <= 400, `碎片位移 ${d.toFixed(1)}px，超出 100–400px 的可读区间`);
});

test("strike 挥击寿命已抬到 500ms", () => {
    assert.strictEqual(GameFx.SPECIAL_FX.strike.life, 500);
});
