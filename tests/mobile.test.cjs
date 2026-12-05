/* =========================================================
 * mobile.js 触屏输入层测试（无浏览器：DOM / PointerEvent / rAF 全打桩）
 * 覆盖：虚拟摇杆方向映射与松手清键、点地移动的方向通道与到达停步、
 *       卡墙自检、键盘/摇杆/战斗弹窗接管时的让位规则
 * 运行：node --test tests/mobile.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const noop = () => {};

/* ---------- DOM 桩：mobile.js 只触碰 map-view / map-canvas 与 createElement ---------- */
function makeEl(id) {
    const listeners = {};
    const children = [];
    const el = {
        id, style: {}, children, listeners,
        addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
        appendChild: (c) => children.push(c),
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 320 }),
        setAttribute: noop,
        remove: noop,
        setPointerCapture: noop
    };
    /* pad.innerHTML = '<div class="map-joy-knob"></div>' → firstChild 就是摇杆钮 */
    Object.defineProperty(el, "innerHTML", {
        set() { el.firstChild = { style: {} }; }
    });
    return el;
}
const els = {};
const docListeners = {};
const rootListeners = {};
const rafQueue = [];
let mapVisible = true;

globalThis.document = {
    hidden: false,
    visibilityState: "visible",
    getElementById: (id) => (els[id] = els[id] || makeEl(id)),
    createElement: () => makeEl("created"),
    querySelector: () => null,
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); }
};
globalThis.addEventListener = (t, fn) => { (rootListeners[t] = rootListeners[t] || []).push(fn); };
globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
globalThis.cancelAnimationFrame = noop;

/* ---------- 依赖桩：方向通道与玩家位置都挂在假 GameMap 上 ---------- */
const keys = {};
const player = { x: 100, y: 100, dir: 1, moving: false };
const mapState = {
    keys,
    player,
    get lockUntil() { return lockUntil; }
};
let lockUntil = 0;
globalThis.GAME = { battleActive: false };
globalThis.StoryState = { isPlaying: false };
globalThis.GameNpcTalk = { isTalking: () => false };
/* screenToWorld 打桩：clientX-50 / clientY-50 的线性映射，测试里自己算落点 */
globalThis.GameMapData = { TILE: 32, MAP_W: 36, MAP_H: 24 };
/* 🧱 地形桩：只有一本「这一格踩不踩得住」的账，正是 mobile.js 问 GameMap 的那一句。
   桩里存的是被堵死的格（墙/树/水），默认全通。 */
const blocked = new Set();
const cellKey = (tx, ty) => ty * globalThis.GameMapData.MAP_W + tx;
globalThis.GameMap = {
    isMapVisible: () => mapVisible,
    screenToWorld: (cx, cy) => ({ x: cx - 50, y: cy - 50 }),
    walkableTile: (tx, ty) => !blocked.has(cellKey(tx, ty)),
    get state() { return mapState; }
};

require(path.join(__dirname, "../js/mobile.js"));

const fire = (el, type, ev) => (el.listeners[type] || []).forEach((fn) => fn(ev));
const fireRoot = (type, ev) => (rootListeners[type] || []).forEach((fn) => fn(ev));
const canvas = els["map-canvas"];
const pad = els["map-view"].children[0];

/* 推进 n 帧自动行走（时钟单调递增，与地图引擎测试同一手法） */
let fakeTs = 1000;
function frames(n, dtMs = 100) {
    for (let i = 0; i < n; i++) {
        const cb = rafQueue.shift();
        if (!cb) return false;   // rAF 链已断（自动行走已停止）
        fakeTs += dtMs;
        cb(fakeTs);
    }
    return true;
}
function tap(clientX, clientY) {
    fire(canvas, "pointerdown", { pointerId: 5, clientX, clientY, button: 0, preventDefault: noop });
    fire(canvas, "pointerup", { pointerId: 5, clientX, clientY, button: 0, preventDefault: noop });
}
const allKeysOff = () => !keys.up && !keys.down && !keys.left && !keys.right;
const cellOf = (v) => Math.floor(v / 32);
const centerOf = (c) => c * 32 + 16;

/* 把世界清干净：默认全通、玩家站在 (3,3) 那一格的中心。
   先交出手上的自动行走（canvas 的 pointerdown 就是那个阀门），再把排着的帧跑空——
   桩里的 rAF 只是个数组，硬删会让 mobile.js 以为还有一帧挂着，下一脚就再也起步不了。 */
function openWorld(px, py) {
    blocked.clear();
    fire(canvas, "pointerdown", { pointerId: 1, clientX: 0, clientY: 0, button: 0, preventDefault: noop });
    while (rafQueue.length) rafQueue.shift()(fakeTs += 16);
    keys.up = keys.down = keys.left = keys.right = false;
    player.x = px === undefined ? centerOf(3) : px;
    player.y = py === undefined ? centerOf(3) : py;
}
/* 替引擎走一步：方向键写进 S.keys，位移与撞墙都由"这一格踩不踩得住"裁决。
   自动行走层自己一步都不许走——它只会写方向，这正是这一族测试要钉的契约。 */
function walkOne(dtMs = 16, speed = 8) {
    const cb = rafQueue.shift();
    if (!cb) return false;
    fakeTs += dtMs;
    const vx = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    const vy = (keys.down ? 1 : 0) - (keys.up ? 1 : 0);
    const norm = vx && vy ? Math.SQRT1_2 : 1;
    const nx = player.x + vx * speed * norm;
    const ny = player.y + vy * speed * norm;
    if (!blocked.has(cellKey(cellOf(nx), cellOf(player.y)))) player.x = nx;
    if (!blocked.has(cellKey(cellOf(player.x), cellOf(ny)))) player.y = ny;
    cb(fakeTs);
    return true;
}
/* 一路走到停为止；返回走了多少帧（false＝还在走） */
function walkUntilStopped(maxFrames = 600) {
    for (let i = 0; i < maxFrames; i++) {
        if (!walkOne()) return i;
    }
    return false;
}

/* ---------- 25｜点地走的是「一次 BFS 折线」，不是朝落点直冲 ---------- */

test("点地只写方向键那一条通道：正右方的落点点亮 right，一步都不代走", () => {
    openWorld();
    tap(centerOf(7) + 50, centerOf(3) + 50);      /* 世界 (240,112)：正右方 */
    assert.ok(frames(1), "rAF 链应保持运转");
    assert.strictEqual(keys.right, true);
    assert.strictEqual(keys.left, false);
    assert.strictEqual(keys.up, false);
    assert.strictEqual(keys.down, false);
});

test("斜向落点同时点亮 right+down（与键盘斜走同一通道，引擎按 0.7071 缩放）", () => {
    openWorld();
    tap(centerOf(7) + 50, centerOf(7) + 50);      /* 世界 (240,240)：右下 45° */
    frames(1);
    assert.strictEqual(keys.right, true);
    assert.strictEqual(keys.down, true);
});

test("开阔地走到落点那一格就停：键清空、rAF 链断、停在格中心附近", () => {
    openWorld();
    tap(centerOf(8) + 50, centerOf(3) + 50);
    const walked = walkUntilStopped();
    assert.notStrictEqual(walked, false, "走不到目的地：折线一直在推进");
    assert.ok(allKeysOff(), "到达后所有方向键应清空");
    assert.strictEqual(rafQueue.length, 0, "停走后不应继续排帧");
    assert.strictEqual(cellOf(player.x), 8, "没停在点的那一格（x 落在 " + player.x + "）");
    assert.ok(Math.abs(player.y - centerOf(3)) < 20, "绕了远路：y 漂到 " + player.y);
});

test("🧱 墙另一侧的落点走折线绕过去，不再顶着墙空走半秒", () => {
    /* 一整排横墙（第 6 行），只留第 20 列那一个口子。玩家在第 3 行，
       点的是墙下方第 10 行、几乎正下方偏右的位置——旧法一按就是往下顶墙，
       顶满 450ms 放弃；新法先横着去找那个口子。 */
    openWorld();
    for (let x = 0; x < 36; x++) if (x !== 20) blocked.add(cellKey(x, 6));
    tap(centerOf(5) + 50, centerOf(10) + 50);     /* 世界 (176,336)：正下偏右 */
    frames(1);
    assert.strictEqual(keys.down, false, "第一帧还在朝墙那侧直冲（left " + keys.left + " right " + keys.right + "）");
    assert.strictEqual(keys.right, true, "该先横着走向唯一的那个口子，实测没按 right");
    const walked = walkUntilStopped(1200);
    assert.notStrictEqual(walked, false, "绕不过去：走到上限还没到（现停在第 " + cellOf(player.x) + " 列 / 第 " + cellOf(player.y) + " 行）");
    assert.ok(cellOf(player.y) >= 10, "没穿到墙的另一侧：现在还在第 " + cellOf(player.y) + " 行");
    assert.strictEqual(cellOf(player.x), 5, "到了对面却没停在点的那一列");
});

test("🚧 一整排没有口子的墙：走到这一侧贴着墙那格就停，一步都不穿过去", () => {
    /* 这一脚点的是墙另一侧——够不着，所以走的是"最近的那一格"：
       停在墙根是实话（我确实只能到这里），顶在墙上空走半秒才是旧法那个像卡死的毛病。 */
    openWorld();
    for (let x = 0; x < 36; x++) blocked.add(cellKey(x, 6));   /* 一整排，没有口子 */
    tap(centerOf(5) + 50, centerOf(10) + 50);
    const walked = walkUntilStopped(600);
    assert.notStrictEqual(walked, false, "贴着墙还在走：到不了对面就该停在墙根");
    assert.ok(allKeysOff(), "停下后方向键没清空");
    assert.strictEqual(cellOf(player.y), 5, "没停在墙根那一格（现在在第 " + cellOf(player.y) + " 行）");
    assert.strictEqual(cellOf(player.x), 5, "横着跑偏了：现在在第 " + cellOf(player.x) + " 列");
});

test("🚧 脚下被围死：一格都去不了就不起步、不写键、不给假涟漪", () => {
    openWorld();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) blocked.add(cellKey(3 + dx, 3 + dy));
    const before = els["map-view"].children.length;
    tap(centerOf(9) + 50, centerOf(3) + 50);
    assert.strictEqual(rafQueue.length, 0, "无路可走却还启动了自动行走");
    assert.ok(allKeysOff(), "无路可走不该写任何方向");
    assert.strictEqual(els["map-view"].children.length, before, "走不动却还点了涟漪：那是假反馈");
});

test("🌳 点在一棵树上＝走到树跟前：退到最近的那一格，不许穿到树另一侧", () => {
    openWorld();
    for (let y = 0; y < 24; y++) blocked.add(cellKey(10, y));  /* 第 10 列一整条树带 */
    tap(centerOf(10) + 50, centerOf(3) + 50);                  /* 落点正好压在树带上 */
    const walked = walkUntilStopped(600);
    assert.notStrictEqual(walked, false, "点在障碍上就不走了：旧法会顶墙空转");
    assert.strictEqual(cellOf(player.x), 9, "没停在树带这一侧的跟前沿（x 在第 " + cellOf(player.x) + " 列）");
    assert.ok(cellOf(player.y) === 3, "到位时漂到了第 " + cellOf(player.y) + " 行");
});

test("📐 斜角不许从墙缝里挤：两块对角墙之间的缝要走直角那一侧绕", () => {
    /* (5,5) 与 (6,6) 是两块对角墙，玩家站 (5,6)，点 (6,5)。
       直线一格的对角插缝被禁，路径必须先离开这条对角线。 */
    openWorld(centerOf(5), centerOf(6));
    blocked.add(cellKey(5, 5));
    blocked.add(cellKey(6, 6));
    tap(centerOf(6) + 50, centerOf(5) + 50);
    frames(1);
    assert.ok(!(keys.right && keys.up), "第一帧就想从墙缝里斜插过去（right " + keys.right + " up " + keys.up + "）");
    const walked = walkUntilStopped(600);
    assert.notStrictEqual(walked, false, "绕不过那条缝：一直走到上限（现停在第 " + cellOf(player.x) + " 列 / 第 " + cellOf(player.y) + " 行）");
    assert.strictEqual(cellOf(player.x), 6);
    assert.strictEqual(cellOf(player.y), 5);
});

test("🗺 图幅换了要现读：跳到 86×54 的终章那一幅，落点按新边界算、一次点地跑完不卡", () => {
    openWorld();
    globalThis.GameMapData.MAP_W = 86;
    globalThis.GameMapData.MAP_H = 54;
    try {
        /* 在新一幅的第 6 行砌一整排墙，只留第 40 列一个口子（4644 格的整幅 BFS 就在这一脚里） */
        for (let x = 0; x < 86; x++) if (x !== 40) blocked.add(x + 6 * 86);
        /* 这是一道**真墙钟**预算（不是假钟）：它量的就是「按下去到起步之间，用户感觉到的那一卡」，
           编码的是产品承诺本身，所以没有换成假钟。已知代价：4 路 CPU 争抢下这一脚 4644 格 BFS
           会飙到 ~150ms（2026-10-16 实测），也就是负载高时会偶发红。作者同日拍板**保留**——
           将来若要改，改的是判据形态（"相对同机基线"这类），不是在 60 这个毫秒数上放宽。 */
        const t0 = Date.now();
        tap(40 * 32 + 16 + 50, 20 * 32 + 16 + 50);   /* 世界落点 (1296,656)：第 40 列 / 第 20 行 */
        const budget = Date.now() - t0;
        assert.ok(budget < 60, "一次点地的寻路花了 " + budget + "ms：手机上这就是按下去的那一卡");
        assert.ok(rafQueue.length > 0, "换了幅面就寻不出路（旧宽度还在被快照着？）");
        /* 只验「起步方向是横向找口子」；4644 格全走完留给上一条小图的判据 */
        frames(1);
        assert.strictEqual(keys.right, true);
    } finally {
        globalThis.GameMapData.MAP_W = 36;
        globalThis.GameMapData.MAP_H = 24;
        blocked.clear();
        /* 排着的那一帧留给下一场的 openWorld 跑空：硬删会让 mobile.js 以为还挂着一帧，
           下一脚点地就再也起步不了（这条桩在别的用例上红过一次，别再踩） */
    }
});

test("兜底那一枪还在：被外力顶住不动（开局锁／推挤／读档瞬移），约 450ms 后放弃并清键", () => {
    openWorld();
    tap(centerOf(9) + 50, centerOf(3) + 50);
    frames(1);
    assert.strictEqual(keys.right, true);
    frames(5, 100);  /* 位置一直不动：累计 500ms 超过 450ms 门槛 */
    assert.ok(allKeysOff(), "卡墙超时应清键");
    assert.strictEqual(rafQueue.length, 0, "放弃后 rAF 链应停止");
});

test("键盘接管：方向键一按，自动行走立刻交出控制权", () => {
    openWorld(centerOf(3), centerOf(3));
    tap(centerOf(9) + 50, centerOf(3) + 50);
    frames(1);
    assert.strictEqual(keys.right, true);
    fireRoot("keydown", { code: "KeyD", preventDefault: noop });
    assert.ok(allKeysOff(), "键盘接管时立即清键");
    frames(2);
    assert.ok(allKeysOff(), "自动行走不再写键");
});

test("摇杆：右下 45° 拖动点亮 right+down，松手全部清空", () => {
    fire(pad, "pointerdown", { pointerId: 9, clientX: 160, clientY: 160, button: 0, preventDefault: noop });
    fire(pad, "pointermove", { pointerId: 9, clientX: 181, clientY: 181, preventDefault: noop });
    assert.strictEqual(keys.right, true);
    assert.strictEqual(keys.down, true);
    assert.strictEqual(keys.up, false);
    fire(pad, "pointerup", { pointerId: 9, clientX: 181, clientY: 181, preventDefault: noop });
    assert.ok(allKeysOff(), "松手应清空所有方向");
});

test("摇杆：死区内的微小拖动不点亮任何方向", () => {
    fire(pad, "pointerdown", { pointerId: 10, clientX: 160, clientY: 160, button: 0, preventDefault: noop });
    fire(pad, "pointermove", { pointerId: 10, clientX: 165, clientY: 160, preventDefault: noop });
    assert.ok(allKeysOff(), "9px 死区内不应有方向输出");
    fire(pad, "pointercancel", { pointerId: 10, preventDefault: noop });
});

/* ---------- 25 的接线护栏见文件末尾（要先把上面这些跑完） ---------- */

test("战斗/弹窗打开时点地不响应", () => {
    openWorld(centerOf(3), centerOf(3));
    globalThis.GAME.battleActive = true;
    tap(centerOf(9) + 50, centerOf(3) + 50);
    frames(2);
    assert.ok(allKeysOff(), "战斗期间不应通过点地驱动方向键");
    globalThis.GAME.battleActive = false;
    tap(centerOf(9) + 50, centerOf(3) + 50);
    frames(1);
    assert.strictEqual(keys.right, true, "闸门恢复后点地应恢复生效");
    player.x = centerOf(9) - 10; player.y = centerOf(3);   /* 折线终点是第 9 列那一格的中心 */
    frames(1);
    assert.ok(allKeysOff());
});

test("🐾 走到半路撞上遭遇／开战：立刻交出方向键，不再替玩家把这条路走完", () => {
    openWorld();
    tap(centerOf(12) + 50, centerOf(3) + 50);
    frames(1);
    assert.strictEqual(keys.right, true, "起步方向不对");
    globalThis.GAME.battleActive = true;        /* 引擎在这一脚上开了战 */
    frames(1);
    assert.ok(allKeysOff(), "开战了还在写方向键");
    assert.strictEqual(rafQueue.length, 0, "开战后 rAF 链应断掉");
    globalThis.GAME.battleActive = false;
    /* 战斗结束后不许自己复活：那条折线属于上一帧的世界 */
    frames(2);
    assert.ok(allKeysOff());
});

/* ---------- 接线护栏：寻路只能问那一句，输入层不许自己长出一张地图 ---------- */
const fs = require("node:fs");
const mobileSrc = fs.readFileSync(path.join(__dirname, "../js/mobile.js"), "utf8");
const gamemapSrc = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
const countOf = (src, re) => (src.match(re) || []).length;

test("🧭 可走性只有一个问句：mobile.js 问 GameMap.walkableTile，绝不自带第二本地形账", () => {
    assert.strictEqual(countOf(mobileSrc, /\bwalkableTile\b/g), 1,
        "可走性在 mobile.js 里只许有一处取用（routePath 开头那一句），现读 " + countOf(mobileSrc, /\bwalkableTile\b/g) + " 次");
    assert.strictEqual(countOf(gamemapSrc, /walkableTile:/g), 1, "GameMap 的可走性出口必须恰一处");
    /* 输入层一旦自己判地形，就意味着它抄了一份 WALKABLE/地形常量或摸了 grid——
       换章、开门、烧草之后那份抄本必然和引擎不同步，而画面上的症状只是"有时候走不进去" */
    [/WALKABLE/, /M\.T\./, /grid\s*\[/, /terrainKind/].forEach((re) => {
        assert.ok(!re.test(mobileSrc), "mobile.js 里出现了 " + re + "：地形账归 gamemap.js，输入层只许问那一句");
    });
});

test("🧭 一次点地只跑一次 BFS：逐帧不许重洗路线，也不许自己挪玩家", () => {
    const route = countOf(mobileSrc, /routePath\s*\(/g);
    assert.strictEqual(route, 2, "routePath 应当只有「1 处定义 + 1 处起步调用」，现读 " + route + " 次");
    const walk = /function stepWalk\([\s\S]*?\n    \}/.exec(mobileSrc);
    assert.ok(walk, "读不到 stepWalk：这一条护栏的切法要先跟着函数名改");
    assert.ok(!/routePath/.test(walk[0]), "stepWalk 里在重算路线：每一帧一次整图 BFS，手机上就是每秒 60 次寻路");
    /* 位移必须由引擎裁决：输入层一旦自己加 px，绕墙就变成瞬移，碰撞全废 */
    assert.ok(!/p\.x\s*[-+*]?=[^=]/.test(mobileSrc) && !/player\.x\s*[-+*]?=[^=]/.test(mobileSrc),
        "mobile.js 在给玩家赋坐标：它只许写 S.keys 的方向");
});

/* ---------- 008 落地批次：摇杆橡皮筋 + 弹性回中 + 点地涟漪收短的护栏 ---------- */

test("🕹 008 护栏：拖拽段的 0.05s linear 恰一处、橡皮筋与回中参数逐字在位、涟漪收成 .2s", () => {
    const cssSrc = fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8");
    /* 拖拽期高频直接操纵靠"每帧写 transform + .05s linear"平滑，全仓库裁定它是正解：
       这行被删、被改、或者被复制到别处"统一"一下，都算越界 */
    assert.strictEqual(countOf(cssSrc, /transition: transform 0\.05s linear/g), 1,
        "拖拽段平滑在 styles.css 里应当恰 1 处，现读 " + countOf(cssSrc, /transition: transform 0\.05s linear/g) + " 处");
    for (const needle of ["SOFT = 0.35", "MAX_OVER = 8", "HOME_MS = 360"])
        assert.ok(mobileSrc.includes(needle), "008 的常量「" + needle + "」不在位");
    /* HOME_EASE 必须留字面值：本文件的 document 桩（第 38 行起）没有 getComputedStyle，
       谁把这里"统一"成 getComputedStyle(document.documentElement) 读 --ease-pop，
       require mobile.js 当场 TypeError，这一族用例全灭。同值 token 在 styles.css :root 的 --ease-pop。 */
    assert.ok(mobileSrc.includes('const HOME_EASE = "cubic-bezier(.2, 1.6, .4, 1)";'),
        "HOME_EASE 不再是那条字面过冲曲线：回中会静默换曲线，肉眼很难抓");
    assert.ok(!/getComputedStyle\(document/.test(mobileSrc),
        "mobile.js 顶层出现 getComputedStyle(document…)：测试桩没有这个函数，这一族用例会在 require 时当场炸");
    /* 硬钳制已被橡皮筋取代（视觉越界 8px 封顶）；回中动画必须先过 WAAPI 守卫 */
    assert.ok(!/dx \/ len \* RADIUS/.test(mobileSrc), "硬钳制 dx/len*RADIUS 又回来了：拉边界不该是磁吸断电");
    const guard = mobileSrc.indexOf('typeof knob.animate !== "function"');
    const call = mobileSrc.indexOf("knob.animate(");
    assert.ok(guard !== -1 && call !== -1 && guard < call,
        "knob.animate 的调用没被 typeof 守卫挡在前面：桩里的假旋钮只有 style，两条摇杆用例当场 TypeError");
    /* 涟漪：550ms 收成 200ms，兜底删除同步收成 400ms；曲线走 var 兜底关键字，裸 cubic-bezier 归 :root */
    assert.ok(/animation: map-tap-ping \.2s var\(--ease-out, ease-out\) forwards;/.test(cssSrc),
        "涟漪不是 008 定稿的 .2s + var(--ease-out, ease-out)");
    assert.ok(!/0\.55s/.test(cssSrc), "0.55s 又冒回来了：那是全局最高频动效的旧时长，读起来像卡顿");
    assert.ok(!/scale\(2\.6\)/.test(cssSrc), "scale(2.6) 又冒回来了：涟漪行程该收窄到 1.8");
    assert.ok(/@keyframes map-tap-ping \{[\s\S]*?scale\(0\.55\)[\s\S]*?scale\(1\.8\)/.test(cssSrc),
        "map-tap-ping 的两帧不是 0.55→1.8");
    assert.ok(/, 400\);/.test(mobileSrc) && !/}, 800\);/.test(mobileSrc),
        "ping() 的兜底删除没跟着时长收成 400ms（留 800 就是动画早完事、节点还挂着一圈）");
});

test("🕹 摇杆橡皮筋：越过 40px 还能再走、封顶 48px、手指距离翻倍旋钮位移不翻倍，方向裁决一字不变", () => {
    const magOf = () => {
        const m = /translate\((-?[\d.]+)px,(-?[\d.]+)px\)/.exec(pad.firstChild.style.transform);
        assert.ok(m, "旋钮没写出 translate 数值：" + pad.firstChild.style.transform);
        return Math.hypot(Number(m[1]), Number(m[2]));
    };
    fire(pad, "pointerdown", { pointerId: 11, clientX: 160, clientY: 160, button: 0, preventDefault: noop });
    /* 手指离圆心 50px（越界 10）：旧硬钳制会把旋钮钉回 40；橡皮筋给 40 + 10×0.35 = 43.5 */
    fire(pad, "pointermove", { pointerId: 11, clientX: 210, clientY: 160, preventDefault: noop });
    const m1 = magOf();
    assert.ok(Math.abs(m1 - 43.5) < 0.01, "越界 10px 该折算成 43.5，实测 " + m1);
    assert.strictEqual(keys.right, true);
    assert.ok(!keys.left && !keys.up && !keys.down, "正右方拖动不该点亮别的方向");
    /* 手指拉到 100px（距离恰好翻倍、越界 60）：视觉封顶 48，绝不是 m1 的两倍 */
    fire(pad, "pointermove", { pointerId: 11, clientX: 260, clientY: 260, preventDefault: noop });
    const m2 = magOf();
    assert.ok(Math.abs(m2 - 48) < 0.01, "越界到底该停在 48px（RADIUS+MAX_OVER），实测 " + m2);
    assert.ok(m2 < m1 * 2, "手指距离翻倍旋钮位移也翻倍：这是直筒不是橡皮筋");
    /* 方向与不折算时逐位一致：橡皮筋只缩向量长度，右下 45° 照旧点亮 right+down */
    assert.strictEqual(keys.right, true, "橡皮筋把方向改了：右下的斜推必须还是 right+down");
    assert.strictEqual(keys.down, true);
    assert.ok(!keys.left && !keys.up);
    /* 桩里的旋钮没有 animate：松手不许 TypeError，键与内联变换照常清空 */
    assert.doesNotThrow(() => fire(pad, "pointerup", { pointerId: 11, preventDefault: noop }),
        "假旋钮没有 animate：springHome 的 typeof 守卫被删了就会在这里炸");
    assert.ok(allKeysOff(), "松手应清空所有方向");
    assert.strictEqual(pad.firstChild.style.transform, "translate(0, 0)");
});

test("🕹 摇杆回中：松手演一次 360ms 过冲动画（fill none），中途再按住就地取消，回中心再松手不演", () => {
    const knobEl = pad.firstChild;
    assert.ok(!knobEl.animate, "这条用例要求旋钮桩不带 animate（守卫走一遍真路径），animate 是从哪来的？");
    const calls = [];
    let cancels = 0;
    knobEl.animate = (frames, opts) => {
        calls.push({ frames, opts });
        return { onfinish: null, cancel() { cancels++; } };
    };
    try {
        fire(pad, "pointerdown", { pointerId: 12, clientX: 160, clientY: 160, button: 0, preventDefault: noop });
        fire(pad, "pointermove", { pointerId: 12, clientX: 210, clientY: 190, preventDefault: noop });
        fire(pad, "pointerup", { pointerId: 12, preventDefault: noop });
        assert.strictEqual(calls.length, 1, "松手回中只许演一次动画，现读 " + calls.length + " 次");
        assert.strictEqual(calls[0].opts.duration, 360, "回中时长不是 008 定稿的 360ms");
        assert.strictEqual(calls[0].opts.easing, "cubic-bezier(.2, 1.6, .4, 1)", "回中曲线不是与 --ease-pop 同值的那条过冲");
        assert.strictEqual(calls[0].opts.fill, "none", "fill 不是 none：动画会压住内联值，下一段拖拽被抢");
        /* 起点是松手那一刻的视觉位（橡皮筋折过的值），终点是圆心 */
        assert.ok(/translate\(-?[\d.]+px,-?[\d.]+px\)/.test(calls[0].frames[0].transform)
            && calls[0].frames[1].transform === "translate(0, 0)",
            "回中不是从当前视觉位收回到圆心：" + JSON.stringify(calls[0].frames));
        /* 回中途中立刻再按住：动画让位给手指，homeAnim.cancel() 必须被摸到 */
        fire(pad, "pointerdown", { pointerId: 13, clientX: 160, clientY: 160, button: 0, preventDefault: noop });
        assert.strictEqual(cancels, 1, "再按住时没取消回中动画：旋钮会先被拽回原点再弹回来");
        /* 这次按住就停在圆心（拖动量 0），再松手不该演一个看不见的动画 */
        fire(pad, "pointerup", { pointerId: 13, preventDefault: noop });
        assert.strictEqual(calls.length, 1, "位移不足 1px 也演回中：不该有多余的一次动画");
    } finally {
        delete knobEl.animate;   /* 只借这条用例装一下真浏览器，别把 animate 漏给后面的场景 */
    }
});

