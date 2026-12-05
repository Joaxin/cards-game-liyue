/* =========================================================
 * fxlayer-z.test.cjs — FX 浮层层级梯子守卫
 *
 * 覆盖 2026-10-21「FX 不再浮在弹窗上面」：
 *  [梯子] 红晕 1047 < 余烬 1048 < 特效画布/飘字 1049 < Bootstrap 遮罩 1050 / 弹窗 1055
 *  [内联] 两张 Canvas 的 inline z-index 与样式表同档（内联会盖掉 CSS）
 *  [飘字] onFloat 的 JS 内联 z-index 不许再写 9999
 *  [例外] toast 1080 仍刻意高于弹窗（拒绝类提示必须当场看见）
 *
 * 运行：node --test tests/fxlayer-z.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const css = read("styles.css");
const ui = read("js/ui.js");
const fx = read("js/fx-canvas.js");
const aura = read("js/aura-canvas.js");

function ruleZ(src, sel) {
    const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = new RegExp("(?:^|\\n)" + esc + "\\s*\\{([^}]*)\\}").exec(src);
    assert.ok(m, "找不到样式规则 " + sel);
    const z = /z-index:\s*(\d+)/.exec(m[1]);
    assert.ok(z, sel + " 没有 z-index");
    return Number(z[1]);
}

const HEADER = 1046;          /* 全屏战斗顶栏 */
const BACKDROP = 1050;        /* Bootstrap .modal-backdrop */
const MODAL = 1055;           /* Bootstrap .modal / .game-pop-panel */

test("FX 梯子整体在战斗面板之上、遮罩与弹窗之下", () => {
    const layers = {
        "#hurt-vignette": 1047,
        ".skill-fx": 1049,
        ".floating-dmg": 1049
    };
    for (const [sel, want] of Object.entries(layers)) {
        assert.strictEqual(ruleZ(css, sel), want, sel + " 的层级偏离梯子");
        assert.ok(want > HEADER, sel + " 压在战斗顶栏下面，全屏态看不见");
        assert.ok(want < BACKDROP, sel + " 压在遮罩上面：弹窗打开时特效会浮在暗幕之上");
    }
});

test("两张 Canvas 的 inline z-index 与 CSS 梯子同档", () => {
    const fxZ = /fx-card-canvas[\s\S]{0,300}?z-index:(\d+)/.exec(fx);
    const auraZ = /fx-aura-canvas[\s\S]{0,300}?z-index:(\d+)/.exec(aura);
    assert.ok(fxZ, "fx-canvas.js 找不到画布的 z-index");
    assert.ok(auraZ, "aura-canvas.js 找不到画布的 z-index");
    assert.strictEqual(Number(fxZ[1]), 1049, "特效画布不在 1049");
    assert.strictEqual(Number(auraZ[1]), 1048, "余烬画布不在 1048");
    assert.ok(Number(auraZ[1]) < Number(fxZ[1]), "余烬层应压在特效画布之下");
});

test("飘字的 JS 内联 z-index 与样式表一致（内联会盖掉 CSS）", () => {
    const m = /position:\s*"fixed",\s*"z-index":\s*(\d+)/.exec(ui);
    assert.ok(m, "ui.js 的 onFloat 找不到内联 z-index");
    assert.strictEqual(Number(m[1]), 1049, "飘字内联层级仍是旧的 9999");
});

test("toast 仍刻意高于弹窗；FX 三个脚本里不再有 999x 的逃逸值", () => {
    assert.ok(ruleZ(css, "#toast-layer") > MODAL,
        "toast 被压到弹窗下面：全屏态下拒绝类提示又只能躺在暗幕后面");
    for (const [name, src] of [["ui.js", ui], ["fx-canvas.js", fx], ["aura-canvas.js", aura]]) {
        assert.ok(!/z-index:\s*999\d/.test(src) && !/"z-index":\s*999\d/.test(src),
            name + " 里还留着 999x 的 FX 层级");
    }
});
