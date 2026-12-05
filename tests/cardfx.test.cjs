/* =========================================================
 * cardfx.test.cjs — 卡牌出牌特效 Canvas 矢量层守卫
 *
 * 覆盖 2026-10-15「出牌特效升档」：
 *  [分档] 牌型(attack/defense/skill)×稀有度(white/blue/purple/orange) 识别正确
 *  [放大] 稀有度单调放大粒子数（白<蓝<紫<橙）
 *  [回退] 未知牌型/稀有度不静默、落到 skill/white，绝不抛
 *  [node 安全] 无 document/createElement 时只记录不建画布、不抛错（与 sfx/bgm 同一零素材纪律）
 *
 * 运行：node --test tests/cardfx.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

require(path.join(__dirname, "../js/fx-canvas.js"));
const GameFx = globalThis.GameFx;
const bursts = () => (GameFx._cardBursts || (GameFx._cardBursts = []));

test("分档识别：card_* 名正确翻译成 (type, rarity)", () => {
    assert.ok(GameFx && typeof GameFx.cardBurstFromNames === "function");
    bursts().length = 0;
    GameFx.cardBurstFromNames("card_attack", "card_epic", 100, 200);
    const b = bursts()[0];
    assert.strictEqual(b.type, "attack");
    assert.strictEqual(b.rarity, "orange");     /* card_epic → orange */
    assert.strictEqual(b.x, 100); assert.strictEqual(b.y, 200);
});

test("稀有度单调放大粒子数：白 < 蓝 < 紫 < 橙", () => {
    const n = (rarity) => { bursts().length = 0; GameFx.cardBurst("attack", rarity, 0, 0); return bursts()[0].n; };
    const w = n("white"), b = n("blue"), p = n("purple"), o = n("orange");
    assert.ok(w < b && b < p && p < o, `稀有度没放大粒子数：白${w} 蓝${b} 紫${p} 橙${o}`);
});

test("未知牌型落到 skill、未知稀有度落到 white，不静默不抛", () => {
    assert.doesNotThrow(() => GameFx.cardBurst("totally_unknown_type", "legendary", 0, 0));
    const b = bursts()[bursts().length - 1];
    assert.strictEqual(b.type, "skill", "未知牌型没回退到 skill");
    assert.strictEqual(b.rarity, "white", "未知稀有度没回退到 white");
    assert.ok(b.n > 0, "回退后没出任何粒子");
});

test("node 无 DOM：只记录不建画布、不抛错（与 sfx/bgm 同纪律）", () => {
    /* 此进程无 globalThis.document（或没有 createElement），ensure() 必返回 null */
    assert.strictEqual(typeof globalThis.document, "undefined", "测试进程不该有 document，否则下面的 no-op 断言失真");
    const before = bursts().length;
    assert.doesNotThrow(() => GameFx.cardBurst("defense", "purple", 50, 60));
    assert.strictEqual(bursts().length, before + 1, "无 DOM 时连记录都没留下");
});
