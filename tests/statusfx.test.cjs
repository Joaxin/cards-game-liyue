/* =========================================================
 * statusfx.test.cjs — 状态特效（FX_STATUS 29 条）Canvas 化守卫
 *
 * 覆盖 2026-10-15「状态特效 Canvas 化」：
 *  [配方] STATUS_FX 覆盖 29 条状态，每条都有形状 / 配色 / 数量 / 方向
 *  [接线] ui.js 的 FX_STATUS 名必须都能在 STATUS_FX 找到配方（无静默回退到灰白兜底）
 *  [回退] 未知状态名不静默不抛，落到 STATUS_FALLBACK 仍出一颗爆点
 *  [引擎] statusBurst 复用卡牌同一套 active[] + draw() + rAF，记录可读
 *  [node 安全] 无 document 时只记录不建画布、不抛错（与 sfx/bgm/card 同一零素材纪律）
 *
 * 运行：node --test tests/statusfx.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

require(path.join(__dirname, "../js/fx-canvas.js"));
const GameFx = globalThis.GameFx;
const bursts = () => (GameFx.statusBursts || (GameFx.statusBursts = []));

test("STATUS_FX 配方覆盖 29 条状态，含 5 种形状", () => {
    assert.ok(GameFx && typeof GameFx.statusBurst === "function", "statusBurst 未导出");
    assert.ok(GameFx.STATUS_FX, "STATUS_FX 未导出（ui.js 接线依赖它）");
    const keys = Object.keys(GameFx.STATUS_FX);
    assert.strictEqual(keys.length, 29, `FX_STATUS 应有 29 条，实际 ${keys.length}`);
    const shapes = new Set(Object.values(GameFx.STATUS_FX).map((c) => c.shape));
    for (const s of ["dot", "spark", "heart", "flame", "ring"]) {
        assert.ok(shapes.has(s), `缺形状分支：${s}`);
    }
    for (const k of keys) {
        const c = GameFx.STATUS_FX[k];
        assert.ok(Array.isArray(c.colors) && c.colors.length >= 2, `${k} 缺配色`);
        if (c.shape === "ring") assert.ok(typeof c.spark === "number" && c.spark > 0, `${k} 护盾环缺 spark 小亮点数`);
        else assert.ok(typeof c.count === "number" && c.count > 0, `${k} 缺粒子数`);
    }
});

test("接线：ui.js 的 FX_STATUS 名必须都能在 STATUS_FX 找到配方", () => {
    const ui = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    const start = ui.indexOf("const FX_STATUS = {");
    assert.ok(start >= 0, "ui.js 找不到 FX_STATUS 表");
    /* 只取 FX_STATUS 这一层的顶层键：按花括号深度扫描，避开内层 a:/n:/shake: 等属性键 */
    const open = ui.indexOf("{", start);
    let depth = 0, end = open;
    for (let i = open; i < ui.length; i++) {
        if (ui[i] === "{") depth++;
        else if (ui[i] === "}") { depth--; if (depth === 0) { end = i; break; } }
    }
    const body = ui.slice(open + 1, end);
    const keys = new Set();
    let d = 0, j = 0;
    while (j < body.length) {
        const ch = body[j];
        if (ch === "{") { d++; j++; continue; }
        if (ch === "}") { d--; j++; continue; }
        if (d === 0) {
            const m = /^([A-Za-z_]\w*)\s*:/.exec(body.slice(j));
            if (m) { keys.add(m[1]); j += m[0].length; continue; }
        }
        j++;
    }
    assert.strictEqual(keys.size, 29, `ui.js FX_STATUS 解析出 ${keys.size} 条，期望 29（解析可能失真）`);
    for (const k of keys) {
        assert.ok(GameFx.STATUS_FX[k], `状态「${k}」在 fx-canvas.js 没有 Canvas 配方 → 会被静默兜底，违反接线约定`);
    }
});

test("atkUpFlat 与 atkUp 同一件「攻击提升」：形状/配色/方向必须一致", () => {
    const a = GameFx.STATUS_FX.atkUp, b = GameFx.STATUS_FX.atkUpFlat;
    assert.ok(b, "atkUpFlat 没配方：蛮力号令那 10 点攻击增益等于没有特效");
    assert.strictEqual(b.shape, a.shape, "两种攻击增益形状不同");
    assert.deepStrictEqual(b.colors, a.colors, "两种攻击增益配色不同");
    assert.strictEqual(b.dir, a.dir, "两种攻击增益飘向不同（都该向上）");
});

test("每条状态出画都记录 name + 数量（数量与配方一致）", () => {
    bursts().length = 0;
    for (const k of Object.keys(GameFx.STATUS_FX)) {
        GameFx.statusBurst(k, 100, 100);
    }
    assert.strictEqual(bursts().length, 29, "29 条状态没全记录");
    for (const b of bursts()) {
        assert.ok(GameFx.STATUS_FX[b.name], `记录里出现未知状态名：${b.name}`);
        const c = GameFx.STATUS_FX[b.name];
        assert.strictEqual(b.n, c.count || c.spark || 1, `${b.name} 记录数量与配方不符`);
        assert.strictEqual(b.x, 100); assert.strictEqual(b.y, 100);
    }
});

test("未知状态名落到 STATUS_FALLBACK，不静默不抛", () => {
    assert.doesNotThrow(() => GameFx.statusBurst("some_totally_new_status_xyz", 0, 0));
    const b = bursts()[bursts().length - 1];
    assert.strictEqual(b.name, "some_totally_new_status_xyz");
    assert.ok(b.n > 0, "未知状态回退后没出任何粒子");
});

test("node 无 DOM：只记录不建画布、不抛错（与 sfx/bgm/card 同纪律）", () => {
    assert.strictEqual(typeof globalThis.document, "undefined", "测试进程不该有 document，否则下面的 no-op 断言失真");
    const before = bursts().length;
    assert.doesNotThrow(() => GameFx.statusBurst("burn", 40, 50));
    assert.strictEqual(bursts().length, before + 1, "无 DOM 时连记录都没留下");
});
