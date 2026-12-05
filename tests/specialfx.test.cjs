/* =========================================================
 * specialfx.test.cjs — 特殊战斗事件特效（FX_SPECIAL 10 条非 card_*）Canvas 化守卫
 *
 * 覆盖 2026-10-15「特殊事件特效 Canvas 化」+ 2026-10-19 补的 strike/blocked/cleanse、摘掉的 death 紫点：
 *  [配方] SPECIAL_FX 覆盖 FX_SPECIAL 非 card_* 的 10 个名，每条都有形状 / 配色 / 数量 / 方向
 *  [接线] ui.js 的 FX_SPECIAL 非 card_* 名必须都能在 SPECIAL_FX 找到配方（无静默回退到灰白兜底），反向亦然
 *  [回退] 未知事件名不静默不抛，落到 SPECIAL_FALLBACK 仍出一颗爆点
 *  [引擎] specialBurst 复用状态同一套 active[] + draw() + rAF，记录可读
 *  [node 安全] 无 document 时只记录不建画布、不抛错（与 sfx/bgm/card/status 同一零素材纪律）
 *
 * 运行：node --test tests/specialfx.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

require(path.join(__dirname, "../js/fx-canvas.js"));
const GameFx = globalThis.GameFx;
const bursts = () => (GameFx.specialBursts || (GameFx.specialBursts = []));

/* FX_SPECIAL 表里非 card_* 的事件名（card_* 留给 cardBurst，不计）。
   death 有意不在此列：它的画面是 ui.js 闸前那一片 Canvas 碎片，再配一份紫点等于同点重喷。 */
const SPECIAL_NAMES = ["crit", "heal", "summon", "clone", "immuneBlock", "dodge", "shieldBreak",
    "strike", "blocked", "cleanse"];

test("SPECIAL_FX 配方覆盖 10 个事件名，复用现有形状分支", () => {
    assert.ok(GameFx && typeof GameFx.specialBurst === "function", "specialBurst 未导出");
    assert.ok(GameFx.SPECIAL_FX, "SPECIAL_FX 未导出（ui.js 接线依赖它）");
    for (const name of SPECIAL_NAMES) {
        assert.ok(GameFx.SPECIAL_FX[name], `缺 SPECIAL_FX 配方：${name}`);
    }
    const keys = Object.keys(GameFx.SPECIAL_FX);
    assert.strictEqual(keys.length, SPECIAL_NAMES.length, `SPECIAL_FX 应有 ${SPECIAL_NAMES.length} 条，实际 ${keys.length}`);
    /* 只用到的形状必须都属于 draw() 已有分支，绝不新造。
       slash 早已是 draw() 的分支（出牌 attack 那一档在用），strike 直接借用，不算新造。 */
    const KNOWN = ["dot", "spark", "heart", "flame", "ring", "star", "slash"];
    for (const k of keys) {
        assert.ok(KNOWN.includes(GameFx.SPECIAL_FX[k].shape), `${k} 用了未知形状分支「${GameFx.SPECIAL_FX[k].shape}」（必须复用 draw() 现有形状）`);
    }
    for (const k of keys) {
        const c = GameFx.SPECIAL_FX[k];
        assert.ok(Array.isArray(c.colors) && c.colors.length >= 2, `${k} 缺配色（至少 2 色）`);
        if (c.shape === "ring") assert.ok(typeof c.spark === "number" && c.spark > 0, `${k} 护盾环缺 spark 小亮点数`);
        else assert.ok(typeof c.count === "number" && c.count > 0, `${k} 缺粒子数`);
    }
});

test("接线：ui.js 的 FX_SPECIAL 非 card_* 名必须都能在 SPECIAL_FX 找到配方", () => {
    const ui = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    const start = ui.indexOf("const FX_SPECIAL = {");
    assert.ok(start >= 0, "ui.js 找不到 FX_SPECIAL 表");
    /* 只取 FX_SPECIAL 这一层的顶层键：按花括号深度扫描，避开内层 a:/n:/flash:/e: 等属性键 */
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
    for (const name of SPECIAL_NAMES) {
        assert.ok(keys.has(name), `ui.js FX_SPECIAL 解析结果里没有「${name}」`);
        assert.ok(GameFx.SPECIAL_FX[name], `事件「${name}」在 fx-canvas.js 没有 Canvas 配方 → 会被静默兜底，违反接线约定`);
    }
    /* card_* 名存在但本测试不要求有 SPECIAL_FX 配方（走 cardBurst） */
    for (const c of ["card_attack", "card_defense", "card_skill", "card_common", "card_fine", "card_rare", "card_epic"]) {
        assert.ok(keys.has(c), `ui.js FX_SPECIAL 解析结果里没有 card 名「${c}」`);
    }
    /* 反向闸门：ui.js 里冒出一条不在 SPECIAL_NAMES 的非 card_* 事件名 = 忘了补 Canvas 配方，
       它会落到 SPECIAL_FALLBACK 变成一颗跟事件无关的灰白点。宁可测试红，别让漏注册混过去。 */
    for (const k of keys) {
        if (k.indexOf("card_") === 0) continue;
        assert.ok(SPECIAL_NAMES.includes(k), `ui.js FX_SPECIAL 多出未登记的事件名「${k}」→ 它会静默走灰白兜底`);
    }
});

test("每条事件出画都记录 name + 数量（数量与配方一致）", () => {
    bursts().length = 0;
    for (const name of SPECIAL_NAMES) {
        GameFx.specialBurst(name, 100, 100);
    }
    assert.strictEqual(bursts().length, SPECIAL_NAMES.length, `${SPECIAL_NAMES.length} 条事件没全记录`);
    for (const b of bursts()) {
        assert.ok(GameFx.SPECIAL_FX[b.name], `记录里出现未知事件名：${b.name}`);
        const c = GameFx.SPECIAL_FX[b.name];
        assert.strictEqual(b.n, c.count || c.spark || 1, `${b.name} 记录数量与配方不符`);
        assert.strictEqual(b.x, 100); assert.strictEqual(b.y, 100);
    }
});

test("未知事件名落到 SPECIAL_FALLBACK，不静默不抛", () => {
    assert.doesNotThrow(() => GameFx.specialBurst("some_totally_new_event_xyz", 0, 0));
    const b = bursts()[bursts().length - 1];
    assert.strictEqual(b.name, "some_totally_new_event_xyz");
    assert.ok(b.n > 0, "未知事件回退后没出任何粒子");
});

test("node 无 DOM：只记录不建画布、不抛错（与 sfx/bgm/card/status 同纪律）", () => {
    assert.strictEqual(typeof globalThis.document, "undefined", "测试进程不该有 document，否则下面的 no-op 断言失真");
    const before = bursts().length;
    assert.doesNotThrow(() => GameFx.specialBurst("heal", 40, 50));
    assert.strictEqual(bursts().length, before + 1, "无 DOM 时连记录都没留下");
});
