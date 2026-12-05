/* =========================================================
 * aura-canvas.test.cjs — 持续状态光环 Canvas 余烬层守卫
 *
 * 覆盖 2026-10-15「aura-canvas.js 独立余烬增强层」：
 *  [API] GameFx.auraEmbers / auraStop / auraStopAll 均已导出
 *  [种类] 5 种 kind（charm/stun/burn/poison/invincible）各能触发记录
 *  [记录] 每次发射尝试 push 进 GameFx._auraEmits（含 kind/x/y），x/y 有值
 *  [清理] auraStop / auraStopAll 不抛，auraStopAll 后 registry 清空
 *  [未知] 未知 kind 调用不抛
 *  [node 安全] 无 document 时仍记录不建画布、不抛错（与 fx-canvas 同纪律）
 *
 * 运行：node --test tests/aura-canvas.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

require(path.join(__dirname, "../js/aura-canvas.js"));
const GameFx = globalThis.GameFx;

/* 造一个带 getBoundingClientRect 的假 anchor，让 x/y 落出非零真值。 */
function fakeAnchor(left, top) {
    return {
        parentNode: {},
        getBoundingClientRect: () => ({ left: left, top: top, width: 40, height: 60 })
    };
}

test("auraEmbers 对 5 个 kind 各调用一次，记录对应 kind 且 x/y 有值", () => {
    assert.ok(GameFx && typeof GameFx.auraEmbers === "function", "auraEmbers 未导出");
    assert.ok(typeof GameFx.auraStop === "function", "auraStop 未导出");
    assert.ok(typeof GameFx.auraStopAll === "function", "auraStopAll 未导出");
    const kinds = ["charm", "stun", "burn", "poison", "invincible"];
    const before = GameFx._auraEmits.length;
    kinds.forEach((k, i) => GameFx.auraEmbers(fakeAnchor(10 + i * 5, 20 + i * 3), k));
    assert.strictEqual(GameFx._auraEmits.length, before + 5, "5 个 kind 没全记录");
    const fresh = GameFx._auraEmits.slice(before);
    for (const k of kinds) {
        const rec = fresh.find((r) => r.kind === k);
        assert.ok(rec, `缺 kind 记录：${k}`);
        assert.strictEqual(typeof rec.x, "number", `${k} 的 x 不是数字`);
        assert.strictEqual(typeof rec.y, "number", `${k} 的 y 不是数字`);
        assert.ok(Number.isFinite(rec.x) && Number.isFinite(rec.y), `${k} 的 x/y 非有限值`);
    }
});

test("auraStop / auraStopAll 调用不抛；auraStopAll 后 registry 清空", () => {
    GameFx.auraStopAll();   /* 清掉 node 下跨测试累积的发射器（tick 循环不在 node 运行，不会自动清理） */
    const el = fakeAnchor(5, 5);
    GameFx.auraEmbers(el, "burn");
    assert.strictEqual(GameFx._auraCount, 1, "登记发射器后 _auraCount 应为 1");
    assert.doesNotThrow(() => GameFx.auraStop(el));
    assert.strictEqual(GameFx._auraCount, 0, "auraStop 后该发射器应被移除");
    GameFx.auraEmbers(el, "charm");
    GameFx.auraEmbers(fakeAnchor(1, 1), "stun");
    assert.strictEqual(GameFx._auraCount, 2, "再登记两个发射器后应为 2");
    assert.doesNotThrow(() => GameFx.auraStopAll());
    assert.strictEqual(GameFx._auraCount, 0, "auraStopAll 后 registry 应清空");
});

test("未知 kind 调用 auraEmbers 不抛", () => {
    assert.doesNotThrow(() => GameFx.auraEmbers(fakeAnchor(0, 0), "bogus"));
    const last = GameFx._auraEmits[GameFx._auraEmits.length - 1];
    /* 未知 kind 静默 no-op：不登记、不记录 */
    assert.ok(!last || last.kind !== "bogus", "未知 kind 不应被记录");
});

test("node 无 DOM：auraEmbers / auraStopAll 不抛且仍 push 记录（no-op 但记录）", () => {
    assert.strictEqual(typeof globalThis.document, "undefined", "测试进程不该有 document，否则下面的 no-op 断言失真");
    const before = GameFx._auraEmits.length;
    assert.doesNotThrow(() => GameFx.auraEmbers(fakeAnchor(40, 50), "burn"));
    assert.doesNotThrow(() => GameFx.auraStopAll());
    assert.strictEqual(GameFx._auraEmits.length, before + 1, "无 DOM 时连记录都没留下");
});

/* ---------- 2026-10-21 角色稳定键对账（auraSyncActors） ---------- */
test("auraSyncActors：同一角色换新 DOM 只更新 el，不重建发射器也不重置记录", () => {
    GameFx.auraStopAll();
    GameFx.auraSyncActors([{ key: "player", el: fakeAnchor(10, 20), kinds: ["burn", "charm"] }]);
    assert.strictEqual(GameFx._auraCount, 2, "两种状态没各挂一个发射器");
    const emits = GameFx._auraEmits.length;
    GameFx.auraSyncActors([{ key: "player", el: fakeAnchor(30, 40), kinds: ["burn", "charm"] }]);
    assert.strictEqual(GameFx._auraCount, 2, "换卡片后发射器数量变了");
    assert.strictEqual(GameFx._auraEmits.length, emits, "换卡片被当成重新登记：节流状态会跟着清零");
    GameFx.auraStopAll();
});

test("auraSyncActors：状态摘掉只拆那一种，角色离场整组拆；不误伤地图锚与旧元素锚", () => {
    GameFx.auraStopAll();
    const el = fakeAnchor(1, 1);
    GameFx.auraEmbers(el, "charm");                            // 旧元素键调用
    GameFx.auraEmbersAt("map:k1", 5, 5, "ember", "#fff");      // 地图坐标锚
    GameFx.auraSyncActors([{ key: "e1", el: fakeAnchor(2, 2), kinds: ["burn", "stun"] }]);
    assert.strictEqual(GameFx._auraCount, 4, "三种来源没各登记清楚");
    GameFx.auraSyncActors([{ key: "e1", el: fakeAnchor(3, 3), kinds: ["burn"] }]);
    assert.strictEqual(GameFx._auraCount, 3, "摘掉 stun 后没拆那一种");
    GameFx.auraSyncActors([]);                                 // 角色离场
    assert.strictEqual(GameFx._auraCount, 2, "ui: 组没拆干净，或把地图/旧元素锚一起误伤");
    GameFx.auraStopAll();
});

/* ---------- 地图实体坐标锚路径（auraEmbersAt / auraStopAt） ---------- */
test("auraEmbersAt 登记坐标锚并记录 key/x/y/color；同 key 重复调用不重复记录（防每帧数组增长）", () => {
    assert.ok(typeof GameFx.auraEmbersAt === "function", "auraEmbersAt 未导出");
    assert.ok(typeof GameFx.auraStopAt === "function", "auraStopAt 未导出");
    GameFx.auraStopAll();
    const before = GameFx._auraEmits.length;
    GameFx.auraEmbersAt("map:k1", 100, 200, "ember", "#EAB308");
    assert.strictEqual(GameFx._auraEmits.length, before + 1, "新坐标锚应记录一条");
    const rec = GameFx._auraEmits[GameFx._auraEmits.length - 1];
    assert.strictEqual(rec.key, "map:k1", "记录的 key 应为 map:k1");
    assert.strictEqual(rec.kind, "ember", "kind 应为 ember");
    assert.strictEqual(rec.x, 100); assert.strictEqual(rec.y, 200);
    assert.strictEqual(rec.color, "#EAB308", "应记录覆盖色（tier 环色）");
    /* 同 key 再调用（每帧刷新屏幕坐标）：不应再 push，杜绝数组无限增长 */
    GameFx.auraEmbersAt("map:k1", 300, 400, "ember", "#EAB308");
    assert.strictEqual(GameFx._auraEmits.length, before + 1, "重复同 key 不应重复记录");
    /* 不同 key 才新增一条 */
    GameFx.auraEmbersAt("map:k2", 10, 20, "burn");
    assert.strictEqual(GameFx._auraEmits.length, before + 2, "不同 key 应再记一条");
    assert.strictEqual(GameFx._auraCount, 2, "两个坐标锚发射器应为 2");
});

test("auraStopAt 移除单坐标锚；auraStopAll 同时清 DOM 与坐标锚两套", () => {
    GameFx.auraStopAll();
    GameFx.auraEmbers(fakeAnchor(1, 1), "charm");           // DOM 锚 1
    GameFx.auraEmbersAt("map:k1", 5, 5, "ember", "#fff");   // 坐标锚 1
    assert.strictEqual(GameFx._auraCount, 2, "应共 2 个发射器");
    GameFx.auraStopAt("map:k1");
    assert.strictEqual(GameFx._auraCount, 1, "auraStopAt 后剩 DOM 锚 1 个");
    GameFx.auraStopAll();
    assert.strictEqual(GameFx._auraCount, 0, "auraStopAll 后全部清空");
});

test("node 无 DOM：auraEmbersAt 不抛、仍 push 记录（no-op 但记录）", () => {
    assert.strictEqual(typeof globalThis.document, "undefined", "测试进程不该有 document");
    const before = GameFx._auraEmits.length;
    assert.doesNotThrow(() => GameFx.auraEmbersAt("map:node", 7, 9, "ember", "#EAB308"));
    assert.strictEqual(GameFx._auraEmits.length, before + 1, "无 DOM 时坐标锚仍应记录");
});

/* ---------- 2026-10-18 坐标锚的残留扫描（地图层每帧报 keep，收起时全拆） ---------- */
test("auraSweepMap 只拆 keep 之外的 map: 锚；DOM 锚与非 map: 前缀一根不动；传错参数不误清", () => {
    assert.ok(typeof GameFx.auraSweepMap === "function", "auraSweepMap 未导出");
    assert.ok(typeof GameFx.auraStopMap === "function", "auraStopMap 未导出");
    GameFx.auraStopAll();
    const el = fakeAnchor(3, 4);
    GameFx.auraEmbers(el, "burn");                              // DOM 锚：不该被地图的扫描波及
    GameFx.auraEmbersAt("map:a", 1, 1, "ember", "#fff");        // 本帧还在
    GameFx.auraEmbersAt("map:b", 2, 2, "ember", "#fff");        // 本帧没了（裁掉/打死/走进黑暗）
    GameFx.auraEmbersAt("other:c", 3, 3, "ember", "#fff");      // 非 map: 前缀
    assert.strictEqual(GameFx._auraCount, 4, "四个锚没全登记，后面无从对照");

    GameFx.auraSweepMap(new Set(["map:a", "other:c"]));
    assert.strictEqual(GameFx._auraCount, 3, "keep 之外那个 map: 锚该被拆掉");

    GameFx.auraSweepMap("不是 Set");                            /* 调用方传错：绝不误清，也绝不抛 */
    GameFx.auraSweepMap(null);
    assert.strictEqual(GameFx._auraCount, 3, "传错参数不该清掉任何东西");

    GameFx.auraStopMap();                                       // 地图收起：map: 那一半全拆
    assert.strictEqual(GameFx._auraCount, 2, "auraStopMap 只该留下 DOM 锚与非 map: 前缀那一个");
    GameFx.auraStopAll();
    assert.strictEqual(GameFx._auraCount, 0, "auraStopAll 之后该归零");
});
