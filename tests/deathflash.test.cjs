/* =========================================================
 * deathflash.test.cjs — 死亡碎裂 + 全屏闪屏 两层 DOM 动画收进 Canvas 的引擎守卫
 *
 * 覆盖 2026-10-15「crit 白闪 / death 碎裂 这类 DOM 动画并入 Canvas 体系」：
 *  [死亡碎裂] shardBurst(x, y, colors, count) —— 替掉原 DOM .dying 克隆遗照，喷一堆自旋三角碎片
 *  [全屏闪屏] flashScreen(color, ms) —— 替掉原 crit 白闪的 DOM #fx-flash + CSS class
 *  [引擎] 两者都复用 fx-canvas 同一条 active[] + draw() + rAF（shard 是新形状分支）
 *  [node 安全] 无 document 时只记录不建画布、不抛错（与 sfx/bgm/card/status/special 同一零素材纪律）
 *
 * 运行：node --test tests/deathflash.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

require(path.join(__dirname, "../js/fx-canvas.js"));
const GameFx = globalThis.GameFx;

test("shardBurst / flashScreen 都导出了", () => {
    assert.ok(GameFx && typeof GameFx.shardBurst === "function", "shardBurst 未导出");
    assert.ok(typeof GameFx.flashScreen === "function", "flashScreen 未导出");
    assert.ok(GameFx._shards && GameFx._flashes, "记录数组（_shards / _flashes）未初始化");
});

test("shardBurst：死亡碎裂记录落点 + 数量（默认 16 片）", () => {
    const sk = GameFx._shards; sk.length = 0;
    GameFx.shardBurst(120, 80);
    assert.strictEqual(sk.length, 1, "shardBurst 没记录");
    assert.strictEqual(sk[0].x, 120); assert.strictEqual(sk[0].y, 80);
    assert.strictEqual(sk[0].n, 16, "死亡碎裂默认片数不是 16");
    GameFx.shardBurst(0, 0, ["#a78bfa", "#64748b"], 9);
    assert.strictEqual(sk[sk.length - 1].n, 9, "自定义片数没被采纳");
});

test("flashScreen：全屏闪屏记录颜色 + 时长（默认透明白 220ms）", () => {
    const fl = GameFx._flashes; fl.length = 0;
    GameFx.flashScreen("#ffffff", 220);
    assert.strictEqual(fl.length, 1, "flashScreen 没记录");
    assert.strictEqual(fl[0].color, "#ffffff");
    assert.strictEqual(fl[0].ms, 220);
    GameFx.flashScreen("#ffd43b", 400);
    assert.strictEqual(fl[fl.length - 1].color, "#ffd43b");
    assert.strictEqual(fl[fl.length - 1].ms, 400);
});

test("未知/缺参不静默不抛：shardBurst 与 flashScreen 都给默认", () => {
    const sk = GameFx._shards, fl = GameFx._flashes;
    const skBefore = sk.length, flBefore = fl.length;
    assert.doesNotThrow(() => GameFx.shardBurst());
    assert.doesNotThrow(() => GameFx.flashScreen());
    assert.ok(sk.length > skBefore, "shardBurst 缺参没出任何碎片");
    assert.ok(fl.length > flBefore, "flashScreen 缺参没出任何闪屏");
    assert.ok(sk[sk.length - 1].n > 0 && fl[fl.length - 1].ms > 0, "缺参回退后规模为零");
});

test("node 无 DOM：只记录不建画布、不抛错（与 card/status/special 同纪律）", () => {
    assert.strictEqual(typeof globalThis.document, "undefined", "测试进程不该有 document，否则 no-op 断言失真");
    const sk = GameFx._shards, fl = GameFx._flashes;
    const skBefore = sk.length, flBefore = fl.length;
    assert.doesNotThrow(() => GameFx.shardBurst(10, 20, ["#fff"], 5));
    assert.doesNotThrow(() => GameFx.flashScreen("#fff", 200));
    assert.strictEqual(sk.length, skBefore + 1, "无 DOM 时连记录都没留下（shard）");
    assert.strictEqual(fl.length, flBefore + 1, "无 DOM 时连记录都没留下（flash）");
});
