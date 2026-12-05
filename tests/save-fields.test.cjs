/* =========================================================
 * 持久层字段读点测试（纯静态：不跑页、不打桩、不碰存档）
 * 口径：读档白名单里每多一个键，就多一个"跨刷新活着的事实"。
 *      它必须在这一局之外被人读出来——只往册子里写字、却谁也不问，
 *      那占的是存档体积、骗的是下个会话（他会以为这回事游戏里真的存在）。
 * 量的三张表：GAME.mapState[zid]（界级册子）／stats（生涯统计）／meta（跨周目：结局、已读剧情）。
 *      顶层存档载荷（player/deck/flags 那一层）不在本轮口径内。
 * 运行：node --test tests/save-fields.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, "/");
const raw = (r) => fs.readFileSync(path.isAbsolute(r) ? r : path.join(ROOT, r), "utf8").replace(/\r\n/g, "\n");

/* 剥注释：块注释按它占的行数换成等量空行，行注释只吃行内尾巴——
   留着行号，失败信息才指得出真位置；注释里那些"这一界还欠几眼泉"之类的人话绝不能当成读点 */
function stripComments(txt) {
    return txt
        .replace(/\/\*[\s\S]*?\*\//g, (m) => "\n".repeat((m.match(/\n/g) || []).length))
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

/* 能读到一个值的只有代码。index.html 那 29 个 <script> 全带 src（实测无内联脚本），
   所以扫描集 = js/ 下全部 .js + 剧情引擎 story.js；tests/ 里的读数不算数——
   一个字段只被测试读过，玩家那边仍然是死的。*/
const CODE = [];
(function walk(d) {
    fs.readdirSync(d, { withFileTypes: true }).forEach((f) => {
        const p = path.join(d, f.name);
        if (f.isDirectory()) walk(p);
        else if (/\.js$/.test(f.name) && !/SK[._]/.test(f.name)) CODE.push(p);
    });
})(path.join(ROOT, "js"));
CODE.push(path.join(ROOT, "story.js"));

const FILES = CODE.map((p) => ({ file: rel(p), lines: stripComments(raw(p)).split("\n") }));
const SAVE = FILES.find((f) => f.file === "js/save.js");
assert.ok(SAVE, "扫描集里找不到 js/save.js：这把尺子的锚全塌了");
const OUTSIDE = FILES.filter((f) => f.file !== "js/save.js");

/* ①① 一个属性读点长什么样：前面紧跟一个点（或 obj["键"] 那种方括号写法），后面不接赋值。
       只认属性读点是有意的——`fog`／`rev`／`kills` 这些短名当变量名到处都是，
       按裸标识符数读点会把不相干的行算成消费者，那比不设防更糟。*/
function readHits(lines, name) {
    const dot = new RegExp("\\.\\s*" + name + "\\s*(?![A-Za-z0-9_$])", "g");
    const brk = new RegExp('\\[\\s*["\']' + name + '["\']\\s*\\]', "g");
    const hits = [];
    lines.forEach((l, i) => {
        [dot, brk].forEach((re) => {
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(l))) {
                const after = l.slice(m.index + m[0].length);
                const nx = after.match(/^\s*(.*)$/);
                const rest = nx ? nx[1] : "";
                if (/^=[^=]/.test(rest) || /^[+\-*/%&|^]\s*=/.test(rest)) continue;   // 赋值／自增：只写不读
                hits.push({ line: i + 1, text: l.trim().slice(0, 110) });
            }
        });
    });
    return hits;
}

/* ②② save.js 内部的"访问器一跳"：meta 那两个键（endings／readNodes）从来不被人直接点，
       消费者点的是 endingSeen()/nodeRead() 这类导出函数。所以：
       函数体里读到这个键 ＋ 这个函数名在 GameSave 那张导出表里 ＋ 导出名在 save.js 之外有调用点 → 算活。
       反过来，只在 sanitizeMapState 自己肚子里读的键占不到这条便宜：它压根没导出。*/
const EXPORTS = (() => {
    const at = SAVE.lines.join("\n").indexOf("const GameSave = {");
    assert.ok(at > -1, "save.js 里找不到 GameSave 那张导出表：访问器那一跳没法量");
    const seg = SAVE.lines.join("\n").slice(at);
    const body = seg.slice(0, seg.indexOf("};") + 1);
    return new Set((body.match(/[A-Za-z][A-Za-z0-9_]*/g) || []));
})();

function saveFunctions() {
    const txt = SAVE.lines.join("\n");
    const out = [];
    const re = /^ {4}function ([A-Za-z][A-Za-z0-9_]*)\(/gm;
    let m;
    while ((m = re.exec(txt))) {
        const end = txt.indexOf("\n    }", m.index);
        if (end > m.index) out.push({ name: m[1], lines: txt.slice(m.index, end).split("\n"), startLine: txt.slice(0, m.index).split("\n").length });
    }
    return out;
}
const SAVE_FUNCS = saveFunctions();

function hopReaders(name) {
    return SAVE_FUNCS.filter((fn) => EXPORTS.has(fn.name) && readHits(fn.lines, name).length > 0)
        .map((fn) => ({ fn: fn.name, callers: OUTSIDE.reduce((n, f) => n + readHits(f.lines, fn.name).length + f.lines.filter((l) => new RegExp("(^|[^A-Za-z0-9_$.])" + fn.name + "\\s*\\(").test(l)).length, 0) }))
        .filter((h) => h.callers > 0);
}

/* ③③ 三张表从实文里现读，不抄名单：锚点、下限、样键三道护栏兜着，
       切片一旦为空，红的必须是"尺子断了"而不是"零个键全部通过"。*/
function blockBetween(startMark, endMark, label) {
    const txt = SAVE.lines.join("\n");
    const a = txt.indexOf(startMark);
    assert.ok(a > -1, `${label}：读档白名单的锚「${startMark}」不见了——表被搬走或改了名，这把尺子正在空转`);
    const b = txt.indexOf(endMark, a + startMark.length);
    assert.ok(b > a, `${label}：找不到锚「${endMark}」的收尾，切出来的是半张表`);
    return txt.slice(a, b).split("\n");
}
function keysOf(lines, indent) {
    const out = [];
    lines.forEach((l) => {
        let m = l.match(new RegExp("^ {" + indent + "}([A-Za-z][A-Za-z0-9_]*)\\s*:"));
        if (!m) m = l.match(new RegExp("^ {" + indent + "}([A-Za-z][A-Za-z0-9_]*)\\s*,?\\s*$"));
        if (m && out.indexOf(m[1]) === -1) out.push(m[1]);
    });
    return out;
}
function oneLine(lines, marker, label) {
    const txt = lines.join("\n");
    const a = txt.indexOf(marker);
    assert.ok(a > -1, `${label}：这一节里找不到「${marker}」那张默认值表——写法一改，这把尺子就只量得到一个空名单`);
    const b = txt.indexOf("};", a);
    assert.ok(b > a, `${label}：「${marker}」后面收不出尾巴，切出来的是半张表`);
    return txt.slice(a, b + 1);
}
const MAP_LINES = blockBetween("function sanitizeMapState(raw) {", "function sanitizeStats", "界级册子");
const MAP_KEYS = keysOf(MAP_LINES, 16);
/* meta 与 stats 都从各自函数肚子里切，不认全文件的 "const out = {"：
   readSlots() 里那句 `const out = { active: 1, names: {} }` 长得一模一样，锚宽一格就切到别人的表上 */
const STATS_LINE = oneLine(blockBetween("function sanitizeStats(raw) {", "function readMeta", "生涯统计"), "const s = {", "stats 默认表");
const META_LINE = oneLine(blockBetween("function readMeta() {", "function writeMeta", "跨周目表"), "const out = {", "meta 默认表");
const STATS_KEYS = ((STATS_LINE.match(/([A-Za-z][A-Za-z0-9_]*)\s*:\s*0/g) || []).map((s) => s.split(":")[0].trim()));
const META_KEYS = ((META_LINE.match(/([A-Za-z][A-Za-z0-9_]*)\s*:\s*\{\}/g) || []).map((s) => s.split(":")[0].trim()));
assert.ok(STATS_KEYS.length && META_KEYS.length, "stats／meta 两张表切出了空名单：尺子锚在假想的写法上");

test("📚 尺子自己先站住：三张表都从实文里数得出东西来", () => {
    assert.ok(MAP_KEYS.length >= 20, `界级册子只数出 ${MAP_KEYS.length} 个键：缩进或函数名一改，这张表就切空了`);
    assert.ok(STATS_KEYS.length >= 10, `生涯统计只数出 ${STATS_KEYS.length} 个键：那行 const s 换了写法，这把尺子在空转`);
    assert.strictEqual(META_KEYS.length, 3, `跨周目表数出 ${META_KEYS.length} 个键：readMeta 那行的形状与尺子读的不是一回事`);
    ["fog", "inv", "springs", "heardBeasts"].forEach((k) =>
        assert.ok(MAP_KEYS.indexOf(k) > -1, `${k} 没被数进界级册子：简写键（fog,／inv,）或普通键的缩进尺子对不上`));
    ["wins", "kills", "packsCleared"].forEach((k) => assert.ok(STATS_KEYS.indexOf(k) > -1, `${k} 没被数进生涯统计`));
    ["endings", "readNodes", "helpChecked"].forEach((k) => assert.ok(META_KEYS.indexOf(k) > -1, `${k} 没被数进跨周目表`));
    assert.ok(EXPORTS.has("endingSeen") && EXPORTS.has("nodeRead"), "导出表里读不到 meta 那两个访问器：那一跳的判据本身就断了");
    assert.ok(OUTSIDE.length >= 10, `save.js 之外只扫到 ${OUTSIDE.length} 个文件：扫描集没铺满 js/`);
    assert.ok(OUTSIDE.some((f) => f.file === "js/ui.js") && OUTSIDE.some((f) => f.file === "js/map/gamemap.js"),
        "扫描集里没有 ui.js 或 gamemap.js：读点最密的地方被漏了，死账会一路绿灯");
    /* 剥干净的标准：不许再剩 /* 或 //。字符串里的 http:// 不算漏剥——那个冒号本来就是有意保护的 */
    OUTSIDE.concat([SAVE]).forEach((f) => assert.ok(!/(\/\*|\/\/)/.test(f.lines.join("\n").replace(/https?:\/\/[^\s"']*/g, "")),
        `${f.file} 剥注释没剥干净：注释里的人话会被数成读点`));
});

test("💤 持久层的每一个键都有人读：只写字不读人的死账一个都不许留", () => {
    const dead = [];
    const table = [["mapState[zid]", MAP_KEYS], ["stats", STATS_KEYS], ["meta", META_KEYS]];
    table.forEach(([label, keys]) => {
        keys.forEach((k) => {
            const direct = OUTSIDE.reduce((n, f) => n + readHits(f.lines, k).length, 0);
            if (direct > 0) return;
            const hop = hopReaders(k);
            if (hop.length > 0) return;
            const inside = readHits(SAVE.lines, k).length;
            dead.push(`【${label}】${k}：save.js 之外零个属性读点（册子里写自述读点 ${inside} 处，那只是把同一个数抄回来）`);
        });
    });
    assert.deepStrictEqual(dead, [],
        "有 " + dead.length + " 个持久层字段是死账——它跟着存档跨刷新活着，却没有任何一处玩法读它：\n  "
        + dead.join("\n  ")
        + "\n要么给它找一个真读点（画面、结算、台词任一），要么把它从白名单里整行删掉。留着=下个会话把它当成既有机制去扩展。");
});

test("🔍 读点找得出来：抽查几个键，报出它们到底住在哪一行", () => {
    const spot = ["heardBeasts", "springTotal", "walkAcc", "endings", "packsCleared"];
    const log = [];
    spot.forEach((k) => {
        const hits = OUTSIDE.flatMap((f) => readHits(f.lines, k).map((h) => f.file + ":" + h.line));
        if (hits.length) { log.push(k + " → " + hits.slice(0, 3).join(", ")); return; }
        const hop = hopReaders(k);
        assert.ok(hop.length, `${k} 既没有直接读点也没有访问器跳，却通过了上一关：这把尺子说话不算数`);
        log.push(k + " → 经 save.js 的 " + hop.map((h) => h.fn + "()").join("/") + " 被读");
    });
    assert.strictEqual(log.length, spot.length, "抽查的键没全部量到读点出处");
});
