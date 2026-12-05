"use strict";
/* =========================================================
 * 字形与碎片的护栏（2026-10-18）
 * ① 铁律「玩家可见的 emoji 必须 ≤U+1FA93」从前只写在记忆里，于是并行改动的会话
 *    一轮就把 16 枚超池字形撒回了源码（U+1FAE7 碎片、U+1FA9A 短锯、U+1FAB5 木筏…），玩家看到的是一对方块。
 *    这条把它落成机械检查：整仓库源码里出现 U+1FA94~U+1FBFF 就红。
 * ② 碎片的脸改由 SvgTemplates.shardIcon 画（emoji 池里没有一枚既表意又画得出来），
 *    这里量函数真的产出 SVG、并且四个显示点都接上了。
 * ③ 帮助弹窗的「先说人话」结构与卡牌管理面板撤下的说明去向。
 * ========================================================= */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function sourceFiles(dir, acc) {
    for (const name of fs.readdirSync(dir)) {
        /* _archive/ 与 .workbuddy 同类：压缩前原文与退休件，不进分发包、不是玩家可见源码。
           2026-11-12 归档件从 ../_archive/ 搬进项目时，那批清噪前的超池字形（U+1FA96~U+1FAB7 一带）
           第一次进了这把尺的扫描范围——原文受「一字不动」保护，动它比放宽尺更坏。
           除这两个目录外，其余源码照旧逐字节扫，尺的强度一点没降。 */
        if (name === ".git" || name === "node_modules" || name === ".workbuddy" || name === "_archive") continue;
        const p = path.join(dir, name);
        const st = fs.statSync(p);
        if (st.isDirectory()) sourceFiles(p, acc);
        else if (/\.(js|cjs|html|css|json|md)$/.test(name)) acc.push(p);
    }
    return acc;
}

test("🔤 铁律落成机械闸：源码里不许出现 U+1FA94 以上的 emoji", () => {
    const bad = [];
    for (const f of sourceFiles(ROOT, [])) {
        const rel = path.relative(ROOT, f);
        fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
            for (const ch of line) {
                const c = ch.codePointAt(0);
                /* 这一带是 Unicode 14/15 新增的 emoji 块，Segoe UI Emoji 12.0（本机 19045）没有字形：
                   实测边界 ≤U+1FA93 有像素、≥U+1FA96 全豆腐 */
                if (c >= 0x1fa94 && c <= 0x1fbff) {
                    bad.push(`${rel}:${i + 1} U+${c.toString(16).toUpperCase()} ${ch}`);
                }
            }
        });
    }
    assert.deepStrictEqual(bad, [], "超池字形又回到源码里了（玩家会看到方块）：\n" + bad.slice(0, 12).join("\n"));
});

test("💎 shardIcon 真的画出 SVG：三档上色、档位外的默认色、缩放不吃字号", () => {
    global.window = global;
    require(path.join(ROOT, "js/svg-templates.js"));
    const S = global.SvgTemplates;
    assert.ok(S && typeof S.shardIcon === "function", "SvgTemplates.shardIcon 不见了");
    const blue = S.shardIcon("blue", 13);
    assert.ok(/^<svg class="shard-icon" width="13" height="13"/.test(blue), "碎片的脸不是定宽高的 SVG：吃字号的写法在放大档会糊");
    assert.ok(blue.includes("#93c5fd") && blue.includes("#2563eb"), "蓝档的晶石没按蓝档上色");
    assert.ok(S.shardIcon("purple").includes("#7c3aed"), "紫档上色不对");
    assert.ok(S.shardIcon("orange").includes("#d97706"), "橙档上色不对");
    assert.ok(S.shardIcon(null).includes("#a855f7"), "没给档位时的默认晶石没了");
    assert.ok(!/[\u{1FA94}-\u{1FBFF}]/u.test(blue), "SVG 里混进了超池 emoji 脸：那正是这次要治的病");
});

test("💎 显示点分两拨：HUD／卡管汇总／合成钮仍是 SVG 晶石，碎片区与三选一走卡面拼图", () => {
    const ui = read("js/ui.js");
    const gm = read("js/map/gamemap.js");
    assert.ok(/function shardFace\(/.test(ui), "ui.js 的 shardFace 门面不见了");
    assert.strictEqual((ui.match(/shardFace\(/g) || []).length, 4,
        "shardFace 应当是「定义 1 处 + 汇总条／合成钮／拼图兜底 3 处调用」：碎片区与三选一已换成 shardPuzzle");
    assert.strictEqual((ui.match(/shardPuzzle\(/g) || []).length, 3,
        "shardPuzzle 应当是「定义 1 处 + 碎片区／三选一 2 处调用」：少一处就是某个显示点又退回重复晶石");
    assert.ok(/root\.SvgTemplates && root\.SvgTemplates\.shardIcon/.test(gm), "HUD 那颗碎片读数不再问 shardIcon");
    assert.ok(/shardEl\.innerHTML = \`\$\{icon\}/.test(gm), "HUD 读数退回 textContent：SVG 脸会被当字面量打印出来");
    /* 日志那一侧仍是纯文本（GameLog 走 text），所以它继续用 emoji，不许塞 SVG */
    const pl = read("js/core/player.js");
    assert.ok(/GameLog\.push\(`💎 /.test(pl), "掉落日志的碎片脸改了口径：日志是纯文本，只能留 emoji");
});

test("📖 帮助的结构：五节各有人话导读，来由折进可展开块且一个字没删", () => {
    const html = read("index.html");
    const help = /id="modal-help"[\s\S]*?\n<\/div>/.exec(html);
    assert.ok(help, "「规则与机制」弹窗不见了");
    const H = help[0];
    assert.strictEqual((H.match(/class="help-plain"/g) || []).length, 5,
        "五节各一段人话导读：少了就是某节又变成糊脸长文");
    assert.ok((H.match(/class="help-lore"/g) || []).length >= 12,
        "「设定／为什么」那一截没折起来：可见篇幅没减（现读 " + (H.match(/class="help-lore"/g) || []).length + " 块）");
    assert.ok(/<li><strong>🧭 图例：<\/strong>/.test(H), "图例那条的标签不再坐在 <li> 头上：按这个形状抓它的护栏会空转");
    /* 折叠是挪位置不是删字：作者手写的句子必须还在原处可查 */
    ["鞋底沾了风神的口哨", "驿路上的人都在腰间系一枚干粮", "雾不是天气，是一道点着人封的刑",
        "东海龙王一道敕令放的", "龙王禁的是伐与破", "价码为什么压得这么低",
        "敕令拆了各家的灶", "卡牌是生肖神坛镇坛的香火"].forEach((s) =>
        assert.ok(H.includes(s), `折叠时丢了原句：${s}`));
    /* 卡牌管理面板只留控件：说明搬进帮助了 */
    assert.ok(!/class="small text-muted mb-1">👆/.test(html) && !/class="small text-muted mb-1">🔍/.test(html),
        "面板里还留着成段操作说明");
    assert.ok(/点一张就部署到右边/.test(H) && /卡面上那句话/.test(H), "帮助没接住面板撤下的那两条");
});
