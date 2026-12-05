/* =========================================================
 * 🔚 死兜里的一句话（2026-11-07）
 * 生成器早把迷宫尽头格（deg===1）算出来并返回了 maze.deadEnds，此前运行时零读点。
 * 这一手给**空着的那几格**补一句话：只说话，不发东西、不改地形、不动预算。
 *
 * 量的是产物，不是源文本：驱动真 movePlayer 的踏格分支，读 GameLog 真收到的那一条。
 * 唯一的合成处有两个，都点名：① enterTile 把玩家放到格心并把 lastTile 置 -1，
 *  forcing 一次真踏格（连续走 vs  teleport 对"按格子索引记账"这件事等价）；
 * ② 致命地形那条往真毒沼层的 hazard 里注入一个死兜索引——真死兜永远是 PATH 不收费，
 * 不注入就永远量不到"走死了还念风景话"这一路。
 * 运行：node --test tests/dead-end.test.cjs
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const noop = () => {};

/* ---------- DOM / Canvas / rAF 桩 ---------- */
function makeCtx() {
    return new Proxy({}, { get: (t, k) => (k in t ? t[k] : noop) });
}
function makeEl(id) {
    const cls = new Set(id === "map-view" ? ["d-none"] : []);
    return {
        id, textContent: "", clientWidth: 800, clientHeight: 460, width: 0, height: 0,
        style: { setProperty(k, v) { this[k] = v; } },
        classList: {
            add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c),
            toggle: (c, on) => { (on === undefined ? !cls.has(c) : on) ? cls.add(c) : cls.delete(c); }
        },
        getContext: makeCtx
    };
}
const els = {};
const rafQueue = [];
globalThis.document = {
    hidden: false, visibilityState: "visible",
    getElementById: (id) => (els[id] = els[id] || makeEl(id)),
    querySelector: () => null
};
globalThis.addEventListener = noop;
globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
globalThis.cancelAnimationFrame = noop;
globalThis.devicePixelRatio = 1;
globalThis.location = { reload: noop };

/* ---------- localStorage / sessionStorage 桩 ---------- */
const store = new Map();
globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
};
const session = new Map();
globalThis.sessionStorage = {
    getItem: (k) => (session.has(k) ? session.get(k) : null),
    setItem: (k, v) => session.set(k, String(v)),
    removeItem: (k) => session.delete(k)
};

require(path.join(ROOT, "js/core/state.js"));
require(path.join(ROOT, "js/map/mapdata.js"));
require(path.join(ROOT, "js/core/terrain.js"));

const GAME = globalThis.GAME;
const C = globalThis.GameConst;
const MD = globalThis.GameMapData;
const TR = globalThis.GameTerrain;
const TILE = MD.TILE;
const ZID = C.CHAPTER_ORDER;
/* currentChapterIndex 是 1-based（申猴＝7 已由 map-engine 的诱饵用例钉住） */
const idxOf = (zid) => ZID.indexOf(zid) + 1;

const logs = [];
globalThis.GameLog = {
    push: (msg, level, opts) => logs.push({ msg: String(msg), level, toast: !!(opts && opts.toast) }),
    scoped() { return this; }
};
globalThis.GameFx = { dirty: noop, refreshAll: noop };
globalThis.updateBattleLimits = noop;
globalThis.recalcPlayerStats = noop;
globalThis.currentChapterIndex = () => 1;
globalThis.isKingUnlocked = () => false;
globalThis.startBattleOnMap = () => true;
globalThis.applyItemReward = () => [];

require(path.join(ROOT, "js/map/gamemap.js"));
require(path.join(ROOT, "js/save.js"));
const GameMap = globalThis.GameMap;

let fakeTs = 0;
function frames(n, dtMs = 16) {
    if (!fakeTs) fakeTs = performance.now();
    for (let i = 0; i < n; i++) {
        const cb = rafQueue.shift();
        if (!cb) throw new Error("渲染循环未排下一帧，rAF 链断裂");
        fakeTs += dtMs;
        cb(fakeTs);
    }
}

function freshWorld(seed) {
    GameMap.hide();
    GameMap.resetAll(true);
    GAME.player = { level: 5, hp: 100, hpMax: 100, mp: 20, mpMax: 20, perm: {}, statuses: {} };
    GAME.data = { enemies: ZID.flatMap((z) => ["normal", "demon", "captain", "prince", "princess", "king"]
        .map((t) => ({ id: z + "_" + t, zodiac: z, name: z + t, emoji: "👹", appearMin: 1, appearMax: 20, unique: t === "prince" || t === "princess" || t === "king" }))) };
    GAME.deadUniques = [];
    GAME.revengeQueue = [];
    GAME.defeatedNormal = [];
    GAME.unlockedCards = [];
    GAME.deployedCards = [];
    GAME.cardMap = {};
    GAME.stats = { wins: 0, losses: 0, escapes: 0, kills: 0, crits: 0, dodges: 0, dmgDealt: 0, dmgTaken: 0, codexRewards: 0, chapterUnlocksUntil: 0, packsCleared: 0 };
    GAME.chapterProgress = 0;
    GAME.battleActive = false;
    GAME.mapEncounter = null;
    GAME.mapMode = true;
    GAME.runMode = false;
    GAME.mapState = seed || {};
    GAME._restore = null;
    logs.length = 0;
    rafQueue.length = 0;
    store.clear();
}
beforeEach(() => freshWorld());

function build(zid) {
    globalThis.currentChapterIndex = () => idxOf(zid);
    GameMap.show();
    GameMap.setFogEnabled(false);
    const S = GameMap.state;
    assert.strictEqual(S.zid, zid, `currentChapterIndex 没把图建成 ${zid}`);
    S.lockUntil = 0;
    return S;
}

/* 合成处①：放到格心 + lastTile 置 -1，forcing 一次真踏格（走的是 movePlayer 那一支，不是直接调函数） */
function enterTile(S, ti) {
    const x = ti % MD.MAP_W, y = Math.floor(ti / MD.MAP_W);
    S.player.x = x * TILE + TILE / 2;
    S.player.y = y * TILE + TILE / 2;
    S.lastTile = -1;
    S.lockUntil = 0;
    S.keys.right = true;
    frames(1);
    S.keys.right = false;
}

const cellIdx = (c) => c.y * MD.MAP_W + c.x;
const endLogs = () => logs.filter((l) => l.msg.startsWith("🔚 "));
/* 生成期就空着的死兜（运行时实体还会动，所以行为用例另按 S.ents 现判） */
function freeEnds(zid) {
    const m = MD.generate(zid);
    if (!m.maze) return { map: m, list: [] };
    const occ = new Set(m.entities.map((e) => e.y * MD.MAP_W + e.x));
    const list = m.maze.deadEnds.map((c, ord) => ({ c, ord, ti: cellIdx(c) })).filter((r) => !occ.has(r.ti));
    return { map: m, list };
}

/* ================= A 数据层：四档外皮与迷宫名册同批、句不重、不许承诺掉落 ================= */
test("A 话按迷宫外皮分档：四档与名册同批、每档三句、十二句互不重复、一句也不许诺掉落", () => {
    const walls = new Set(Object.keys(MD.CHAPTER_MAZES).map((z) => MD.CHAPTER_MAZES[z].wall));
    assert.deepStrictEqual(Object.keys(MD.DEAD_END_PROSE).sort(), Array.from(walls).sort(),
        "话的档与迷宫外皮不是同一批：多一档没人念，少一档那一界静默无声");
    assert.deepStrictEqual(Object.keys(MD.DEAD_END_PROSE).sort(), Object.keys(MD.MAZE_TILE).sort(),
        "外皮表 MAZE_TILE 改了而话没跟上");
    const all = [];
    Object.entries(MD.DEAD_END_PROSE).forEach(([w, pool]) => {
        assert.strictEqual(pool.length, 3, `${w} 档写了 ${pool.length} 句：挑句按 ord % 句数轮转，句数一改分布就变`);
        pool.forEach((s) => {
            assert.ok(typeof s === "string" && s.trim().length > 0, `${w} 档有空句`);
            assert.ok(!s.includes("\n"), `${w} 档有一句带换行：日志一条就是一行`);
            assert.ok(s.length <= 60, `${w} 档有一句 ${s.length} 字，超过日志一行读得完的上限（现读最长 50）`);
            all.push(s);
        });
    });
    assert.strictEqual(new Set(all).size, all.length, "十二句里有重句：换个兜念到同一句，玩家会以为卡带了");
    /* 空兜就是空兜。说"这儿藏着东西"而实际上没有，比不说更坏——这条负断言把那句承诺锁死 */
    const promises = ["宝箱", "碎片", "掉落", "奖励", "补给", "藏着", "宝贝", "拾到"];
    all.forEach((s) => promises.forEach((w) => assert.ok(!s.includes(w),
        `死兜那句话里出现「${w}」：那一格实测什么都没有，这是空头承诺`)));
});

/* ================= B 挑句：认自己那一界的外皮、ord 轮转、缺号兜底、无迷宫界 null ================= */
test("B 挑句只说自己那一档的外皮：水道不许说石巷，ord 轮转，缺号回落头一句", () => {
    ZID.forEach((zid) => {
        const spec = MD.mazeOf(zid);
        const line = MD.deadEndLine(zid, 0);
        if (!spec) { assert.strictEqual(line, null, `${zid} 没有迷宫却给得出话：调用方会对着不存在的兜念`); return; }
        assert.ok(MD.DEAD_END_PROSE[spec.wall].includes(line),
            `${zid} 的迷宫外皮是 ${spec.wall}，念出来的却是别档的话`);
        const three = [0, 1, 2].map((o) => MD.deadEndLine(zid, o));
        assert.strictEqual(new Set(three).size, 3, `${zid} 轮转三句里有重句`);
        assert.strictEqual(MD.deadEndLine(zid, 3), three[0], `${zid} 第四个兜没轮回头一句`);
    });
    assert.strictEqual(MD.deadEndLine("ox", undefined), MD.deadEndLine("ox", 0), "缺号没兜底：会印出一句 undefined");
    assert.strictEqual(MD.deadEndLine("ox", NaN), MD.deadEndLine("ox", 0), "NaN 没兜底");
    assert.strictEqual(MD.deadEndLine("ox", -4), MD.deadEndLine("ox", 0), "负序号没兜底");
    assert.strictEqual(MD.deadEndLine("nosuchzone", 0), null, "没登记的界该闭嘴");
});

/* ================= C 现读几何：死兜真是尽头、这一手真有落点 ================= */
test("C 现读十二界：死兜都是四邻只通一邻的可走格，且空兜合计有真落点（不是空转）", () => {
    let ends = 0, free = 0;
    ZID.forEach((zid) => {
        const m = MD.generate(zid);
        if (!m.maze) { assert.strictEqual(zid, "rat", `${zid} 没有迷宫：话表与名册对不上了`); return; }
        m.maze.deadEnds.forEach((c) => {
            ends++;
            assert.ok(MD.WALKABLE[m.grid[cellIdx(c)]], `${zid} 的死兜 (${c.x},${c.y}) 不可走：玩家根本进不去，那句话永远念不到`);
            let deg = 0;
            [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(([dx, dy]) => { if (MD.canWalk(m.grid, c.x + dx, c.y + dy)) deg++; });
            assert.strictEqual(deg, 1, `${zid} 的 (${c.x},${c.y}) 四邻通了 ${deg} 邻：不是尽头，那句话在撒谎`);
        });
        free += freeEnds(zid).list.length;
    });
    assert.ok(ends > 0, "十二界一个死兜都没有：这一手无处可落");
    assert.ok(free > 0, "所有死兜都摆满了东西：这一手是空转，该撤不该留");
    /* 现读落点数写进失败信息，改了生成器让人一眼看见落点缩到几格（不钉死数值：撒点本来就会随种子漂） */
    assert.ok(free >= 12, `空兜只剩 ${free} 格（死兜共 ${ends} 格）：落点少于死兜总数的一半时这一手就不值得留`);
});

/* ================= D/E/F 行为：念一句、只念一次、头一句才跳 toast ================= */
test("D 踏进空兜真念出一句：正文逐字等于表里那句，本界头一句带 toast", () => {
    const ends = freeEnds("snake").list;
    assert.ok(ends.length >= 2, "巳蛇空兜不足两格，这条用例的场地没了");
    const S = build("snake");
    const target = ends[0];
    enterTile(S, target.ti);
    const got = endLogs();
    assert.strictEqual(got.length, 1, `踏进空兜念了 ${got.length} 句（该 1 句）`);
    assert.strictEqual(got[0].msg, "🔚 " + MD.deadEndLine("snake", target.ord),
        "念出来的不是表里按 ord 挑的那一句：挑句与接线各说各话");
    assert.strictEqual(got[0].level, "info", "风景话不该报警报色");
    assert.strictEqual(got[0].toast, true, "本界头一句没跳出来：不教就等于藏起来");
    assert.deepStrictEqual(GAME.mapState.snake.deadEndRead, [target.ti], "念过没落账");
});

test("E 一格只念一次：走出去再回来不重播，账上还是那一格", () => {
    const ends = freeEnds("snake").list;
    const S = build("snake");
    const target = ends[0];
    enterTile(S, target.ti);
    assert.strictEqual(endLogs().length, 1, "第一遍就该念");
    /* 走开一格再回来：deadEnds 是 deg===1，唯一那条来路就是它的邻居 */
    const nb = [[0, -1], [1, 0], [0, 1], [-1, 0]]
        .map(([dx, dy]) => ({ x: target.c.x + dx, y: target.c.y + dy }))
        .find((c) => MD.canWalk(S.map.grid, c.x, c.y));
    assert.ok(nb, "死兜连一条来路都没有：几何断言与真图对不上");
    enterTile(S, cellIdx(nb));
    enterTile(S, target.ti);
    assert.strictEqual(endLogs().length, 1, "回到同一格又念了一遍：那本册子白记");
    assert.deepStrictEqual(GAME.mapState.snake.deadEndRead, [target.ti], "重播没拦住还把账记重了");
});

test("F 本界第二格只进日志框：不再跳 toast（辰龙那 8 格全跳会刷屏）", () => {
    const ends = freeEnds("snake").list;
    const S = build("snake");
    enterTile(S, ends[0].ti);
    enterTile(S, ends[1].ti);
    const got = endLogs();
    assert.strictEqual(got.length, 2, `两格空兜念了 ${got.length} 句`);
    assert.strictEqual(got[0].toast, true, "头一句该跳");
    assert.strictEqual(got[1].toast, false, "第二句还跳：这一界的兜会把屏幕刷满");
    assert.strictEqual(got[1].msg, "🔚 " + MD.deadEndLine("snake", ends[1].ord), "第二格挑错了句");
});

/* ================= G 格上有实体就让位；让位不是永久封死 ================= */
test("G 格上有东西就闭嘴：不念、账不落；东西拿掉之后才念", () => {
    const ends = freeEnds("snake").list;
    const S = build("snake");
    const target = ends[0];
    const px = target.c.x * TILE + TILE / 2, py = target.c.y * TILE + TILE / 2;
    const blocker = { id: "probe-chest", kind: "chest", x: px, y: py, emoji: "🎁", label: "探针宝箱" };
    S.ents = [blocker];
    enterTile(S, target.ti);
    assert.strictEqual(endLogs().length, 0, "格上站着宝箱还念风景话：两句话叠一屏，谁也没说清");
    assert.deepStrictEqual(GAME.mapState.snake.deadEndRead, [], "让位那一格不该落账（落了就永久封死）");
    S.ents = [];
    enterTile(S, target.ti);
    assert.strictEqual(endLogs().length, 1, "东西拿掉了还不开口：让位变成了永久封死");
    assert.deepStrictEqual(GAME.mapState.snake.deadEndRead, [target.ti], "开口了却没落账");
});

/* ================= H 不是兜的格不念；没有迷宫的界一句也不念 ================= */
test("H 普通格不念，无迷宫的界（子鼠）一句也不念", () => {
    const S = build("snake");
    const ends = new Set(S.map.maze.deadEnds.map(cellIdx));
    /* 找一个可走、不是死兜、也没有实体的格 */
    const occ = new Set(S.ents.map((e) => Math.floor(e.y / TILE) * MD.MAP_W + Math.floor(e.x / TILE)));
    let plain = -1;
    for (let i = 0; i < S.map.grid.length; i++) {
        if (MD.WALKABLE[S.map.grid[i]] && !ends.has(i) && !occ.has(i)) { plain = i; break; }
    }
    assert.ok(plain >= 0, "找不到一个普通可走格：场地没了");
    enterTile(S, plain);
    assert.strictEqual(endLogs().length, 0, "普通格也念：那一句话就成了每走一步刷一条的噪音");
    assert.deepStrictEqual(GAME.mapState.snake.deadEndRead, [], "普通格不该落账");

    const R = build("rat");
    assert.ok(!R.map.maze, "子鼠该没有迷宫");
    for (let i = 0; i < R.map.grid.length; i += 37) {
        if (MD.WALKABLE[R.map.grid[i]]) enterTile(R, i);
    }
    assert.strictEqual(endLogs().length, 0, "没有迷宫的界念出了死兜话");
});

/* ================= I 这一脚把人走死了就不念（合成处②：往真毒沼层注入一个死兜索引） ================= */
test("I 踏格致死那一帧不念风景话：步伤排在说话之前", () => {
    const ends = freeEnds("snake").list;
    const S = build("snake");
    assert.ok(S.terrain && S.terrain.kind && S.terrain.kind.lethal,
        "巳蛇该是致命毒沼层：这条用例的场地没了");
    const target = ends[0];
    S.terrain.hazard.add(target.ti);          /* 合成处②：真死兜是 PATH 不收费，不注入永远量不到这一路 */
    S.wardUntil = 0;
    GAME.player.hp = 1;
    enterTile(S, target.ti);
    assert.ok(GAME.player.hp <= 0, "注入的毒沼没把人走死：这条用例没打到要验的那一支");
    assert.strictEqual(endLogs().length, 0, "人都走死了还念了一句风景话：说话排在步伤之前了");
    assert.deepStrictEqual(GAME.mapState.snake.deadEndRead, [], "致死那一帧不该落账");
});

/* ================= J 存档：写档读回不蒸发、脏值夹干净、读档后不重播 ================= */
test("J 念过的那一格跨刷新还认账：白名单保住它、越界索引夹掉、读档后不重播", () => {
    const ends = freeEnds("snake").list;
    const S = build("snake");
    const target = ends[0];
    enterTile(S, target.ti);
    assert.strictEqual(endLogs().length, 1, "前置：第一遍该念");
    const payload = JSON.parse(store.get(C.STORAGE_KEY));
    assert.deepStrictEqual(payload.mapState.snake.deadEndRead, [target.ti],
        "deadEndRead 没进存档白名单：刷新一次同一格又能听一遍");

    /* 读回来：账还在，再踏同一格不重播 */
    const saved = store.get(C.STORAGE_KEY);
    freshWorld();
    store.set(C.STORAGE_KEY, saved);
    assert.ok(globalThis.loadGame(), "读档失败");
    globalThis.applyRestoreIfNeeded();
    assert.deepStrictEqual(GAME.mapState.snake.deadEndRead, [target.ti], "读档把这本册子蒸发了");
    const S2 = build("snake");
    enterTile(S2, target.ti);
    assert.strictEqual(endLogs().length, 0, "读档重进本界又念了一遍：白名单漏了这一行");

    /* 脏值：越界索引会把语义跑到别的格子上，非整数与非数组一律不收。
       null 留着不删：Number(null)===0 落在幅面内，burned／shaken 这两本同族册子也收它——
       这一族的口径是「夹幅面」，不是「拒空值」，尺子按同族口径量，不单独给新功能加严 */
    const cells = MD.MAP_W * MD.MAP_H;
    const dirty = [target.ti, cells, -1, "x", 1.5, null];
    freshWorld();
    store.set(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
        mapState: { snake: { opened: [], deadEndRead: dirty, shaken: dirty },
                    ox: { opened: [], deadEndRead: "nope" } }
    }));
    assert.ok(globalThis.loadGame(), "脏档读不回");
    globalThis.applyRestoreIfNeeded();
    const st = GAME.mapState.snake;
    /* 差分尺：同一串脏值喂给同族的 shaken，两本册子夹出来的必须一模一样。
       单写死期望值等于把「这一族收不收 null」当成我的记忆，对撞现网才是证据 */
    assert.deepStrictEqual(st.deadEndRead, st.shaken,
        "死兜册子的夹法与同族 shaken 不一致：同一本册子两把尺");
    assert.ok(st.deadEndRead.indexOf(target.ti) !== -1, "真索引被夹掉了：读档等于把那一句还回去");
    [cells, -1, 1.5].forEach((bad) => assert.ok(st.deadEndRead.indexOf(bad) === -1,
        `越界／非整数 ${bad} 没夹掉：那一格的话会跑到别的格子上`));
    assert.ok(st.deadEndRead.every((n) => Number.isInteger(n) && n >= 0 && n < cells),
        "夹完还剩幅面外的格子");
    assert.deepStrictEqual(GAME.mapState.ox.deadEndRead, [], "非数组没回落空册");
});

/* ================= K 接线形状：说话排在步伤之后（这一条是形状尺，行为已由 I 量过） ================= */
test("K 调用点只有一个，且排在踏格致死那一支之后", () => {
    const src = fs.readFileSync(path.join(ROOT, "js/map/gamemap.js"), "utf8").replace(/\r\n/g, "\n");
    const calls = src.split("\n").filter((l) => /^\s*deadEndWord\(/.test(l));
    assert.strictEqual(calls.length, 1, `deadEndWord 有 ${calls.length} 个调用点：多一处就是同格念两遍`);
    const at = src.indexOf("deadEndWord(ti);");
    const guard = src.indexOf("if (onEnterTile(ti, ts)) return true;");
    assert.ok(at > 0 && guard > 0, "接线或步伤闸读不到了：这把尺子的锚塌了");
    assert.ok(at > guard, "说话排在步伤闸之前：走死那一帧会念风景话");
    /* 定义只许有一处，且真读的是生成器返回的那本 deadEnds（不是另算一遍尽头） */
    assert.ok(/maze\.deadEnds\.findIndex/.test(src), "没读生成器返回的 deadEnds：另算一遍尽头迟早与图对不上");
});