/* =========================================================
 * anim-002-canvas.test.cjs — plans/002（Canvas 特效层：dpr 钳制 + 光晕改预渲染精灵）的护栏
 *
 * 为什么单独开一支文件：本轮只许动 js/fx-canvas.js 与 js/aura-canvas.js，
 * 既有测试（含 tests/fx-physics.test.cjs 那个没有 drawImage 的 ctx 桩）一个字不许改。
 *
 * 覆盖：
 *  [钳制] 两层的 resize() 都走 Math.min(2, …)，与 js/map/gamemap.js:2757 同一句；dpr=3 时画布只按 2 算
 *  [等价] GLOW_K 取的就是旧 shadowBlur 的 12 / 10——观感零变化的那份"零"要有出处
 *  [行为] 真能烤出精灵并按色只烤一次：7 颗同色粒子 = 1 次烤制 + 7 次 drawImage，尺寸 = GLOW_K×size×2
 *  [位置] drawGlow 必须在任何 translate/rotate/scale 之前（否则被变换带偏，光晕画到别处）
 *  [护栏] 无 DOM / 烤不出精灵 → 静默不画，粒子本体照旧，绝不抛（模块头号纪律）
 *  [边界] 粒子上限 500/600、z-index 1049/1048、倍速 0.55/1.6 一个都没被"顺手优化"
 *
 * 运行：node --test tests/anim-002-canvas.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const FX_SRC = fs.readFileSync(path.join(__dirname, "../js/fx-canvas.js"), "utf8");
const AURA_SRC = fs.readFileSync(path.join(__dirname, "../js/aura-canvas.js"), "utf8");
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

/* ---------- 能用的 DOM 桩：主画布与离屏精灵各有各的 ctx，drawImage 与 createRadialGradient 都齐 ---------- */
const canvases = [];
function makeCtx() {
    return {
        globalAlpha: 1, fillStyle: "", strokeStyle: "", lineWidth: 1, lineCap: "",
        globalCompositeOperation: "source-over", shadowBlur: 0, shadowColor: "",
        ops: [], arcs: [], rects: [], draws: [],
        save() {}, restore() {}, beginPath() { this.ops.push("beginPath"); }, closePath() {},
        stroke() { this.ops.push("stroke"); }, fill() { this.ops.push("fill"); },
        clearRect() {}, setTransform() {}, rotate() { this.ops.push("rotate"); },
        scale() { this.ops.push("scale"); }, translate() { this.ops.push("translate"); },
        moveTo() {}, lineTo() {}, bezierCurveTo() {}, quadraticCurveTo() {},
        arc(x, y, r) { this.arcs.push([x, y, r]); },
        fillRect(x, y, w, h) { this.rects.push([x, y, w, h]); },
        drawImage(img, x, y, w, h) { this.draws.push({ img, x, y, w, h, alpha: this.globalAlpha }); },
        createRadialGradient() { return { addColorStop() {} }; }
    };
}
globalThis.document = {
    createElement() {
        const ctx = makeCtx();
        const c = { style: {}, id: "", width: 0, height: 0, getContext: () => ctx, _ctx: ctx };
        canvases.push(c);
        return c;
    },
    body: { appendChild() {} }, documentElement: { appendChild() {} }
};
globalThis.innerWidth = 800; globalThis.innerHeight = 600;
globalThis.devicePixelRatio = 3;          /* 手机常见档：钳到 2 之后画布宽必须是 1600 而不是 2400 */
let tick = null;
globalThis.requestAnimationFrame = (fn) => { tick = fn; return 1; };
globalThis.GAME = { battleSpeed: 1 };
Math.random = () => 0.5;                  /* 角度取中点、size 取 1.0 倍：半径可以当场算 */

const fxMain = () => canvases[0];                     /* fx-canvas 先 require，它的主画布是第 1 个 */
const bakesSince = (from) => canvases.slice(from).filter((c) => c.id === "").length;

require(path.join(__dirname, "../js/fx-canvas.js"));
require(path.join(__dirname, "../js/aura-canvas.js"));
const GameFx = globalThis.GameFx;

test("✂ 两层都把 dpr 钳到 2，与 js/map/gamemap.js:2757 同一句（代码行，不含注释）", () => {
    [FX_SRC, AURA_SRC].forEach((src, i) => {
        const code = stripComments(src);
        const bare = code.match(/const dpr = [^\n]*/g) || [];
        assert.strictEqual(bare.length, 1, `第 ${i} 层的 resize() 读数异常：${JSON.stringify(bare)}`);
        assert.ok(/const dpr = Math\.min\(2, root\.devicePixelRatio \|\| 1\);/.test(bare[0]),
            `dpr 没钳：这行是「${bare[0].trim()}」，与本仓库既有惯例 Math.min(2, …) 不一致`);
        assert.strictEqual((code.match(/devicePixelRatio/g) || []).length, 1,
            "每层只许读一次 devicePixelRatio，多出来的那次八成忘了钳制");
    });
});

test("🔥 逐粒子 shadowBlur 已从两层的代码里消失（旧写法 12/10 × p.size 不许回来）", () => {
    [FX_SRC, AURA_SRC].forEach((src, i) => {
        const code = stripComments(src);
        assert.ok(!/ctx\.shadow(Blur|Color)\s*=/.test(code),
            `第 ${i} 层还在往 ctx 上挂 shadowBlur/shadowColor——那是每颗粒子一次离屏+高斯模糊`);
    });
});

test("🎨 GLOW_K 等于各自旧 shadowBlur 的系数：12（fx）/ 10（aura），观感零变化得有出处", () => {
    assert.ok(/const GLOW_R = 24, GLOW_K = 12,/.test(stripComments(FX_SRC)), "fx 层半径系数应当是 12（旧 shadowBlur 值）");
    assert.ok(/const GLOW_R = 24, GLOW_K = 10,/.test(stripComments(AURA_SRC)), "aura 层半径系数应当是 10（旧 shadowBlur 值）");
});

test("🖼 真烤出光晕精灵：dpr=3 → 画布 1600、精灵 96×96，同色 7 颗只烤 1 次、贴 7 次", () => {
    GameFx.cardBurst("attack", "white", 300, 300);
    const fx = fxMain();
    assert.strictEqual(fx.width, 1600, "devicePixelRatio=3 时画布宽应为钳制后的 800×2=1600");
    assert.strictEqual(fx.height, 1200, "画布高同理 600×2=1200");
    assert.ok(fx._ctx.globalAlpha !== undefined, "setTransform 之后主上下文应当还在");

    const bakeFrom = canvases.length;         /* ensure() 已建好主画布，这一格往后全是离屏精灵 */
    tick(1000);
    const sprite = canvases[bakeFrom];                        /* 白档 7 颗同色 → 只该多烤一张精灵 */
    assert.strictEqual(bakesSince(bakeFrom), 1, "同一颜色不该反复烤精灵，缓存失效就是回归");
    assert.strictEqual(sprite.width, 96, "精灵边长 = GLOW_R(24) × 钳后 dpr(2) × 2 = 96");
    assert.strictEqual(sprite.height, 96);
    const n = GameFx._cardBursts[GameFx._cardBursts.length - 1].n;
    assert.strictEqual(n, 7, "白档粒子数改了的话这条量尺就空转了");
    assert.strictEqual(fx._ctx.draws.length, n, `光晕该贴 ${n} 次（每颗一次 drawImage）`);
    /* 白档 size = 1.0 × rnd(0.7,1.3)=1.0 → 半径 = 12 × 1.0 → 贴图边长 24 */
    fx._ctx.draws.forEach((d) => {
        assert.strictEqual(d.w, 24, "贴图边长必须等于旧 shadowBlur 半径的直径，否则观感就变了");
        assert.strictEqual(d.h, 24);
        assert.ok(d.alpha > 0 && d.alpha < 1, "光晕按 GLOW_ALPHA 淡出，不许拿粒子本体的满 alpha 贴");
    });
    assert.ok(fx._ctx.arcs.length + fx._ctx.ops.filter((o) => o === "stroke").length > 0,
        "粒子本体（形状分支）一次都不许少画——精灵只是加在旁边的光");
});

test("📍 drawGlow 排在任何 translate/rotate/scale 之前（否则被自身变换带偏位置）", () => {
    [FX_SRC, AURA_SRC].forEach((src, i) => {
        const from = src.indexOf("function draw(p) {");
        assert.ok(from > 0, `第 ${i} 层找不到 draw()，这条位置护栏成了空转`);
        const body = src.slice(from, src.indexOf("ctx.restore();", from));
        const g = body.indexOf("drawGlow(");
        assert.ok(g > -1, "draw() 里没有调 drawGlow，光晕整条丢了");
        ["ctx.translate(", "ctx.rotate(", "ctx.scale(", "ctx.beginPath("].forEach((call) => {
            const at = body.indexOf(call);
            if (at < 0) return;
            assert.ok(g < at, `${call} 排到了 drawGlow 前面——那颗光晕会被变换画到错地方`);
        });
    });
});

test("🧯 无 DOM 时烤不出精灵也不抛：光晕静默不画，粒子本体与记录照旧", () => {
    const doc = globalThis.document;
    delete globalThis.document;                      /* 模拟 node / 无 2d 能力：纪律要求 no-op，绝不抛 */
    const before = GameFx._cardBursts.length;
    assert.doesNotThrow(() => { GameFx.cardBurst("skill", "orange", 40, 40); tick(1016); });
    assert.strictEqual(GameFx._cardBursts.length, before + 1, "无 DOM 也该记这条出牌，供测试断言");
    globalThis.document = doc;
});

test("🕯 aura 层同一套路：burn 余烬也走精灵，半径 10×size，绝不碰 shadowBlur", () => {
    const before = canvases.length;
    const fxDraws = fxMain()._ctx.draws.length;
    GameFx.auraEmbersAt("map:bench0", 200, 200, "burn");
    const aura = canvases[before];        /* 这一句才 ensure()，所以 aura 的主画布正好落在 before 这一格 */
    assert.ok(aura, "aura 层没建出自己的画布");
    assert.strictEqual(aura.id, "fx-aura-canvas", "认错了画布，这条量尺就是空转");
    assert.strictEqual(aura.width, 1600, "aura 画布同样要吃到 dpr 钳制（800×2，不是 800×3）");
    tick(1032);
    const bakes = canvases.slice(before + 1).filter((c) => c.id === "");
    assert.ok(bakes.length >= 1, "aura 侧也该烤出光晕精灵（首色缓存一次）");
    assert.strictEqual(bakes[0].width, 96, "aura 精灵同样按钳后的 dpr=2 烤：24×2×2=96");
    const last = aura._ctx.draws[aura._ctx.draws.length - 1];
    assert.ok(last, "aura 粒子没贴光晕");
    assert.strictEqual(last.w, 26, "burn 余烬 size=1.3 → 半径 10×1.3 → 直径 26，与旧 shadowBlur 等价");
    assert.strictEqual(fxMain()._ctx.draws.length, fxDraws, "aura 的光晕不许贴到 fx 画布上去（两层各管各的）");
});

test("🚧 边界没被顺手改：粒子上限 500/600、z-index 1049/1048、倍速 0.55/1.6 原样", () => {
    assert.ok(/active\.length > 500/.test(FX_SRC) && /active\.length > 600/.test(AURA_SRC), "粒子上限不许动");
    assert.ok(/z-index:1049/.test(FX_SRC) && /z-index:1048/.test(AURA_SRC), "两层内联 z-index 不许动");
    [FX_SRC, AURA_SRC].forEach((src) => assert.ok(/if \(s === 2\) return 0\.55;/.test(src) && /if \(s === 0\.5\) return 1\.6;/.test(src),
        "spdFactor 的倍速值不属于本条改动"));
    assert.ok(!/Math\.min\(2\.[0-9]/.test(stripComments(FX_SRC)), "钳制上限还是 2：2.5 那档退路要用户点头才走");
});
