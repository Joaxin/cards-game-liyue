/* =========================================================
 * anim-001-tokens.test.cjs — 动效 token 单一真源守卫（P001）
 *
 * 覆盖 2026-10-28「曲线与时长收进 styles.css :root」：
 *  [对名] js/ui.js 里 fxMs("x") 读的名字必须在 styles.css 有同名 --fx-*，
 *         且 JS 的 fallback 与 CSS 的值换算成 ms 后逐字相等 —— 这条本来只能靠人眼比
 *         （驼峰 shakeSoft ↔ 连字符 shake-soft），写错不报错，只会静默用 fallback，等于没接线
 *  [纯净] --fx-* 值行不许带行尾注释：fxMs() 是按字符串读回来的，注释会跟着进 getComputedStyle
 *  [计数] :root 的动效 token 恰为 22（曲线 9 + 交互档 7 + 基准时长 6）
 *  [收编] 除 :root 外全站不许再有裸 cubic-bezier
 *  [隔离] --dur-* 交互档不许套进 calc(var(--fx-t, 1) * …)：悬停和按压的手感不该随战斗倍速变
 *
 * 运行：node --test tests/anim-001-tokens.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const css = read("styles.css");
const ui = read("js/ui.js");

const rootBlock = /^:root\s*\{([\s\S]*?)^\}/m.exec(css);
assert.ok(rootBlock, "styles.css 找不到 :root 块");
const ROOT = rootBlock[1];

/* ".3s" / "0.24s" / "180ms" → 整数 ms；读不出就返回 null（值行被注释污染也会走到这里） */
function toMs(raw) {
    const t = raw.trim();
    const m = /^(-?[\d.]+)(ms|s)$/.exec(t);
    if (!m) return null;
    return Math.round(parseFloat(m[1]) * (m[2] === "s" ? 1000 : 1));
}

test("[对名] fxMs 的每个名字都能对上 --fx-*，且 fallback 与 CSS 值同数", () => {
    const cssFx = {};                      /* --fx-hitflash: .3s  →  hitflash → 300 */
    for (const d of ROOT.match(/--fx-[a-z-]+\s*:\s*[^;]+/g) || []) {
        const [name, val] = d.split(":");
        const camel = name.trim().replace(/^--fx-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        const ms = toMs(val);
        assert.ok(ms !== null, `${name.trim()} 的值「${val}」读不成时长 —— 值行大概挂了注释`);
        assert.ok(ms > 0, `${name.trim()} 基准时长为 0`);
        cssFx[camel] = ms;
    }
    assert.deepStrictEqual(Object.keys(cssFx).sort(),
        ["float", "hitflash", "shake", "shakeHard", "shakeSoft", "vignette"],
        "--fx-* 基准时长应恰好是这六个");

    const calls = [...ui.matchAll(/fxMs\(\s*"([a-zA-Z]+)"\s*,\s*(\d+)\s*\)/g)];
    assert.ok(calls.length >= 5, `摘类时刻应至少 5 处走 fxMs()，实到 ${calls.length}`);
    for (const [, name, fallback] of calls) {
        assert.ok(name in cssFx,
            `js/ui.js 读 fxMs("${name}") 在 styles.css 里没有同名 --fx-* 变量：这个名字写错不会报错，只会静默用 fallback，两头照样漂移`);
        assert.strictEqual(Number(fallback), cssFx[name],
            `fxMs("${name}") 的 fallback ${fallback} 与 styles.css 的 --fx- 基准 ${cssFx[name]}ms 不等 —— 测试桩里读不到 CSSOM 时会漂`);
    }
});

test("[纯净] --fx-* 值行不带行尾注释（fxMs 按字符串读回来）", () => {
    for (const line of ROOT.split(/\r?\n/)) {
        if (!/^\s*--fx-[a-z-]+\s*:/.test(line)) continue;
        assert.ok(!line.includes("/*"), `这行值带了注释，会被 getComputedStyle 一起读走：${line.trim()}`);
    }
});

test("[计数] :root 的动效 token 恰为 22 条（曲线 9 + 交互 7 + 基准 6）", () => {
    const ease = (ROOT.match(/^\s*--ease-[a-z-]+\s*:/gm) || []).length;
    const dur = (ROOT.match(/^\s*--dur-[a-z-]+\s*:/gm) || []).length;
    const fx = (ROOT.match(/^\s*--fx-[a-z-]+\s*:/gm) || []).length;
    assert.deepStrictEqual({ ease, dur, fx }, { ease: 9, dur: 7, fx: 6 },
        "档位数量变了 —— 加档之前先确认现有档位真的不够用");
    for (const n of ["out", "in-out", "drawer", "pop", "soft", "decel", "cycle", "accel", "linear"])
        assert.ok(ROOT.includes(`--ease-${n}:`), `缺曲线 --ease-${n}`);
    for (const n of ["micro", "press", "hover", "pop", "panel", "enter", "scene"])
        assert.ok(ROOT.includes(`--dur-${n}:`), `缺时长 --dur-${n}`);
});

test("[收编] 除 :root 外全站不再有裸 cubic-bezier", () => {
    const outside = css.split(/\r?\n/)
        .map((l, i) => ({ l, n: i + 1 }))
        .filter(({ l }) => l.includes("cubic-bezier"))
        .filter(({ l }) => !/^\s*--ease-[a-z-]+\s*:/.test(l));
    assert.deepStrictEqual(outside.map(({ n, l }) => `${n}:${l.trim()}`), [],
        "曲线该写在 :root，别处只许引用 var(--ease-*)");
    /* 那条唯一的回弹曲线要原值活着，不是被顺手改掉 */
    assert.strictEqual(/--ease-pop:\s*cubic-bezier\(\.2,\s*1\.6,\s*\.4,\s*1\)/.test(ROOT), true,
        "--ease-pop 必须逐字保住 fx-pop 原来的回弹曲线");
});

test("[隔离] 交互档 --dur-* 不吃战斗倍速通道 --fx-t", () => {
    const bad = css.split(/\r?\n/)
        .filter((l) => l.includes("calc(var(--fx-t") && l.includes("var(--dur-"));
    assert.deepStrictEqual(bad.map((l) => l.trim()), [],
        "--dur-* 套进 --fx-t 会让悬停与按压手感随战斗倍速变，这是刻意的禁区");
});

test("[接线] 五个摘类点全部由 fxMs 供数，class 操作与强制重排没被顺手删", () => {
    for (const name of ["float", "shakeSoft", "hitflash", "shakeHard", "shake"])
        assert.ok(new RegExp(`fxMs\\(\\s*"${name}"`).test(ui), `调用点 fxMs("${name}") 不见了`);
    assert.ok(/el\.classList\.remove\("fx-hitflash", "fx-hitflash-me"\); void el\.offsetWidth;/.test(ui),
        "受击闪那处的 void el.offsetWidth 是重播动画的关键，删了第二次不闪");
    assert.ok(/el\.classList\.remove\("fx-shake-hard", "fx-shake-soft"\);\s*\n?\s*void el\.offsetWidth;/.test(ui),
        "震屏重触发必须先摘类再强制重排");
    assert.ok(/function fxDur\(ms\)\s*\{[\s\S]*?Math\.max\(120/.test(ui),
        "fxDur 的 120ms 地板是故意的（防类刚加上就被摘走），不许顺手删");
});
