/* =========================================================
 * 🌳 摇树 / 💧 泉眼 / 🦜 树上族 测试（无浏览器：给 canvas / DOM / rAF 打桩）
 * 覆盖：
 *   数据层 —— FRUIT 十二果不撞脸、SHAKE_QUOTA/SPRING_QUOTA 查表、arboreal 只约束该约束的两枚
 *   选点   —— 只认种子、配额封顶、不叠障带格/出生圈/已占格、间距、可站可饮
 *   行为   —— 站住三秒结一份、走开就断、每界限量、树上族真挨着树
 *   存档   —— shaken 索引夹取、springs 计数夹取（读档不回涨）
 * 运行：node --test tests/terrain-fun.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

/* ---------- DOM / Canvas 桩（与 map-engine 同一套：canvas 要能记 fillText） ---------- */
const noop = () => {};
function makeCtx() {
    const ctx = {
        draws: [],
        setTransform: noop, clearRect: noop, strokeRect: noop, fillRect: noop,
        beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop,
        ellipse: noop, arc: noop, fill: noop, stroke: noop, strokeText: noop,
        save: noop, restore: noop, translate: noop, scale: noop, rotate: noop,
        fillStyle: "", strokeStyle: "", font: "", textAlign: "", textBaseline: "", globalAlpha: 1
    };
    ctx.fillText = (text) => { ctx.draws.push({ text, font: ctx.font, alpha: ctx.globalAlpha }); };
    return ctx;
}
function makeEl(id) {
    const cls = new Set(id === "map-view" ? ["d-none"] : []);
    let ctx = null;
    return {
        id, textContent: "",
        clientWidth: 800, clientHeight: 460, width: 0, height: 0,
        style: { setProperty(k, v) { this[k] = v; } },
        classList: {
            add: (c) => cls.add(c),
            remove: (c) => cls.delete(c),
            contains: (c) => cls.has(c),
            toggle: (c, on) => { if (on === undefined) on = !cls.has(c); on ? cls.add(c) : cls.delete(c); return on; }
        },
        getContext: () => (ctx = ctx || makeCtx())
    };
}
const els = {};
const listeners = {};
const rafQueue = [];

globalThis.document = {
    hidden: false,
    visibilityState: "visible",
    getElementById: (id) => (els[id] = els[id] || makeEl(id)),
    querySelector: () => null
};
globalThis.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
globalThis.cancelAnimationFrame = noop;
globalThis.devicePixelRatio = 1;
/* ---------- 存档链路桩（save.js 真身进进程：round-trip 用例要用） ---------- */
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
globalThis.location = { reload: noop };

/* ---------- 依赖的游戏层桩 ---------- */
require(path.join(__dirname, "../js/core/state.js"));
require(path.join(__dirname, "../js/map/mapdata.js"));
/* 脚本层硬依赖（与 index.html 的加载顺序一致）：mapdata → terrain → gamemap → save */
require(path.join(__dirname, "../js/core/terrain.js"));

const GAME = globalThis.GAME;
const C = globalThis.GameConst;
const calls = [];

globalThis.currentChapterIndex = () => 1;
globalThis.isKingUnlocked = () => true;
globalThis.startBattleOnMap = () => true;
globalThis.applyItemReward = (r) => { calls.push({ fn: "applyItemReward", r }); return ["测试奖励"]; };
globalThis.saveGame = noop;          /* 真身在下面 require 之后换成 GameSave.saveGame */
globalThis.GameLog = { push: (m, kind, opts) => calls.push({ fn: "log", m, toast: !!(opts && opts.toast) }), scoped() { return this } };
globalThis.GameViews = { sync: noop };
globalThis.GameFx = { dirty: noop, refreshAll: noop };
globalThis.updateBattleLimits = noop;
globalThis.recalcPlayerStats = noop;

require(path.join(__dirname, "../js/map/gamemap.js"));
require(path.join(__dirname, "../js/save.js"));
const GameMap = globalThis.GameMap;
const M = globalThis.GameMapData;
const TILE = M.TILE, T = M.T;
const ZODIAC = ["rat", "ox", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig", "tiger", "dragon"];

/* 推进 n 帧：手动执行 rAF 回调（时钟跨调用单调递增，与 map-engine 同一口径） */
let fakeTs = 0;
function frames(n, dtMs = 16) {
    if (!fakeTs) fakeTs = performance.now();
    for (let i = 0; i < n; i++) {
        const cb = rafQueue.shift();
        if (!cb) throw new Error("渲染循环未排下一帧，rAF 链断裂");
        fakeTs += dtMs;
        cb(fakeTs);
    }
    return fakeTs;
}

function freshSave(seed) {
    GAME.player = { level: 5, hp: 100, hpMax: 100, mp: 20, mpMax: 20, perm: {}, statuses: {} };
    GAME.data = { enemies: [
        { id: "rat_normal", zodiac: "鼠", name: "普通老鼠", emoji: "🐭" },
        { id: "rat_demon", zodiac: "鼠", name: "普通鼠妖", emoji: "👹" },
        { id: "rat_captain", zodiac: "鼠", name: "鼠队长", emoji: "🛡️" },
        { id: "rat_prince", zodiac: "鼠", name: "鼠王子", emoji: "🤴", unique: true },
        { id: "rat_princess", zodiac: "鼠", name: "鼠公主", emoji: "👸", unique: true },
        { id: "rat_king", zodiac: "鼠", name: "鼠王", emoji: "👑", unique: true }
    ] };
    GAME.deadUniques = [];
    GAME.revengeQueue = [];
    GAME.unlockedCards = [];
    GAME.deployedCards = [];
    GAME.cardMap = {};
    GAME.chapterProgress = 0;
    GAME.battleActive = false;
    GAME.mapEncounter = null;
    GAME.mapMode = true;
    GAME.mapState = seed || {};
}

function rebuild(zid, cycle) {
    GameMap.hide();
    GameMap.resetAll(true);
    GameMap.state.lockUntil = 0;
    globalThis.currentChapterIndex = () => ZODIAC.indexOf(zid) + 1;
    freshSave();
    GAME.mapState[zid] = {};
    GameMap.setVariant(cycle);
    calls.length = 0;
    GameMap.show();
    return GameMap.state;
}

const cellOf = (e) => ({ x: Math.floor(e.x / TILE), y: Math.floor(e.y / TILE) });
/* 同框那把尺从源码现读（与 map-engine 同一口径）：2026-10-21 起量的是「人能不能站到两只中间」，
   半径沿用蹲看那一档，容差是 gamemap 里的 BEAST_ECO_SLACK，会躲人的那一只还要留出惊散半径 */
const GMAP_SRC = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
const ECO_WATCH = +/const BEAST_WATCH_R = ([\d.]+);/.exec(GMAP_SRC)[1];
const ECO_SLACK = +/const BEAST_ECO_SLACK = ([\d.]+);/.exec(GMAP_SRC)[1];
const ECO_SPOOK = +/const BEAST_SPOOK = ([\d.]+);/.exec(GMAP_SRC)[1];
function standBetweenCell(S, a, b) {
    const W = M.MAP_W, ab = Math.hypot(a.x - b.x, a.y - b.y) / TILE;
    const lowA = a.flee ? ECO_SPOOK : 0, lowB = b.flee ? ECO_SPOOK : 0;
    for (let gy = 0; gy < M.MAP_H; gy++) {
        for (let gx = 0; gx < W; gx++) {
            if (!M.WALKABLE[S.map.grid[gy * W + gx]]) continue;
            const px = gx * TILE + TILE / 2, py = gy * TILE + TILE / 2;
            const da = Math.hypot(px - a.x, py - a.y) / TILE, db = Math.hypot(px - b.x, py - b.y) / TILE;
            if (da > ECO_WATCH || db > ECO_WATCH) continue;
            if (da < lowA || db < lowB) continue;
            if (da + db - ab > ECO_SLACK) continue;
            return { x: gx, y: gy };
        }
    }
    return null;
}
/* 站在目标格的可走四邻里（摇树要的是"人挨着树"，不是站在树上） */
function standBeside(S, cell) {
    const g = S.map.grid;
    const side = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({ x: cell.x + dx, y: cell.y + dy }))
        .find((c) => M.canWalk(g, c.x, c.y));
    assert.ok(side, `(${cell.x},${cell.y}) 四邻没有可走格：摇树候选的"有可走邻格"那条尺漏了`);
    S.player.x = side.x * TILE + TILE / 2;
    S.player.y = side.y * TILE + TILE / 2;
    return side;
}
const standOn = (S, cell) => { S.player.x = cell.x * TILE + TILE / 2; S.player.y = cell.y * TILE + TILE / 2; };
const nearTree = (map, x, y) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 2) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= M.MAP_W || ny >= M.MAP_H) continue;
        if (map.grid[M.idx(nx, ny)] === T.TREE) return true;
    }
    return false;
};
/* 现算一遍水片：≥3 格的连通片才是"活水"（与撒点同一把尺）。返回 格索引→所在片格数 */
function liveWater(map) {
    const size = new Map();
    const seen = new Uint8Array(map.grid.length);
    for (let s0 = 0; s0 < map.grid.length; s0++) {
        if (map.grid[s0] !== T.WATER || seen[s0]) continue;
        const q = [s0]; seen[s0] = 1; const cells = [];
        while (q.length) {
            const c = q.pop(); cells.push(c);
            const cx = c % M.MAP_W, cy = (c - cx) / M.MAP_W;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = cx + dx, ny = cy + dy;
                if (nx < 0 || ny < 0 || nx >= M.MAP_W || ny >= M.MAP_H) return;
                const j = ny * M.MAP_W + nx;
                if (map.grid[j] === T.WATER) { if (!seen[j]) { seen[j] = 1; q.push(j); } }
            });
        }
        if (cells.length >= 3) cells.forEach((i) => size.set(i, cells.length));
    }
    return size;
}

/* =========================================================
 * ① 数据层
 * ========================================================= */
test("🌳 十二果互不重复，且不与任何既有 emoji 撞脸（缺号有兜底）", () => {
    assert.deepStrictEqual(Object.keys(M.FRUIT).sort(), ZODIAC.slice().sort(), "FRUIT 十二章缺键");
    const faces = new Set();
    Object.values(M.PRODUCE).forEach((p) => faces.add(p.emoji));
    Object.values(M.CHAPTER_PROPS).forEach((p) => faces.add(p.emoji));
    Object.values(M.BEAST_KINDS).forEach((b) => faces.add(b.emoji));
    faces.add(M.BURIED.emoji); faces.add(M.SNACK.emoji);
    faces.add(M.CHISEL.emoji); faces.add(M.SAW.emoji);
    Object.values(M.HABITATS).forEach((h) => { faces.add(h.tree); faces.add(h.rock); });
    const own = Object.values(M.FRUIT).map((f) => f.emoji);
    assert.strictEqual(new Set(own).size, 12, "十二果自己撞了脸");
    own.forEach((e, i) => assert.ok(!faces.has(e),
        `${ZODIAC[i]} 的果 ${e} 与既有 emoji 撞脸：图例里两张脸一个样子，玩家分不出哪件能采`));
    assert.strictEqual(M.fruitOf("rat").emoji, M.FRUIT.rat.emoji);
    assert.ok(M.fruitOf("nosuchzone").emoji, "缺号没有兜底：树上会挂出一个空按钮");
});

test("📐 配额查表不现算：树按图幅档 2/2/3/3/3、泉眼一律两眼", () => {
    assert.deepStrictEqual(M.SHAKE_QUOTA, { SMALL: 2, DEFAULT: 2, WIDE: 3, GATE: 3, COLOSS: 3 });
    assert.strictEqual(M.SPRING_QUOTA, 2);
    assert.strictEqual(M.shakeQuota("rat"), 2, "教学界两棵不能少给");
    assert.strictEqual(M.shakeQuota("ox"), 3, "宽界三棵");
    assert.strictEqual(M.shakeQuota("sheep"), 3, "山径界三棵");
    assert.strictEqual(M.shakeQuota("dragon"), 3, "终章三棵");
    assert.strictEqual(M.shakeQuota("nosuchzone"), 2, "没登记档位的界静默回落 DEFAULT");
    /* 档位与配额必须逐档对上：加档忘登记就是静默回落 */
    Object.keys(M.CHAPTER_SIZE).forEach((zid) => {
        assert.strictEqual(M.shakeQuota(zid), M.SHAKE_QUOTA[M.CHAPTER_SIZE[zid]], zid + " 的档位没在 SHAKE_QUOTA 里登记");
    });
});

test("🦜 树上族只约束该约束的两枚：不挑地方的与只走兽径的不许被顺手加上", () => {
    assert.strictEqual(M.BEAST_KINDS.parrot.arboreal, true, "翠羽「果林树冠上那一点绿」的落点该挨着树");
    assert.strictEqual(M.BEAST_KINDS.squirrel.arboreal, true, "栗鼠「桂树底下埋坚果」的落点该挨着树");
    assert.ok(!M.BEAST_KINDS.sparrow.arboreal, "灰雀「哪一界都有它」的不挑地方是写进 lore 的设定，不许约束");
    assert.ok(!M.BEAST_KINDS.fox.arboreal, "赤狐「不钻树缝、只走兽径」明说不挨树");
    ["duck", "badger", "fish", "crab", "turtle", "toad", "owl", "eagle", "cat", "deer", "hedgehog", "scorpion", "bass", "puffer"]
        .forEach((k) => assert.ok(!M.BEAST_KINDS[k].arboreal, k + " 不该有树上约束"));
});

/* =========================================================
 * ② 选点（真建图，12 章 × 4 片）
 * ========================================================= */
test("🌳🎣💧 选点只认种子：同章同片逐格相同，换一片就得重新挑", () => {
    const again = (zid, v) => {
        const S = rebuild(zid, v);
        return { s: S.map.shakeSpots, p: S.map.springSpots, f: S.map.fishSpots };
    };
    ["monkey", "rabbit", "dragon"].forEach((zid) => {
        const a = again(zid, 0), b = again(zid, 0);
        assert.deepStrictEqual(a.s, b.s, zid + " 同片重建摇树点变了：玩家读个档就得换一棵树摇");
        assert.deepStrictEqual(a.p, b.p, zid + " 同片重建泉眼变了：饮过的眼会挪窝");
        assert.deepStrictEqual(a.f, b.f, zid + " 同片重建渔位变了：钓过的那一处读档就把牌挂回来");
    });
    /* 种子含变体号：12 章里至少有一章换片就换点（候选越多越不可能不变，取树最多的申猴） */
    const m0 = again("monkey", 0).s, m1 = again("monkey", 1).s;
    assert.notDeepStrictEqual(m0, m1, "申猴换片摇树点一模一样：种子没吃变体号，八片山野挑的是同一棵");
    /* 渔位同一条规矩（取水最多的亥猪）。
       ⚠️ 这一句证的是「落点不是写死的常量」（换片地图不同、点也跟着挪），
       **证不出「种子吃了变体号」** —— 2026-10-16 变异刀实测：把 variant 从种子里砍掉，
       八片地图本身各异，落点照样各不相同，这一句仍然一路绿。
       种子吃不吃片号由 rules 那条静态护栏守（`liyue-*` 种子必须带 `+ "#" + map.variant`），别在这里假装有。 */
    const p0 = again("pig", 0).f, p1 = again("pig", 1).f;
    assert.notDeepStrictEqual(p0, p1, "亥猪换片渔位一格不差地重复：落点像是写死的常量，而不是随这一片的地形重新挑的");
});

test("🌳 可摇的树：配额封顶、真是树、人站得上、不叠障带/出生圈/实体、互相隔得开", () => {
    ZODIAC.forEach((zid) => {
        for (let v = 0; v < 4; v++) {
            const S = rebuild(zid, v);
            const tag = `${zid}#${v}`;
            const spots = S.map.shakeSpots || [];
            const want = M.shakeQuota(zid);
            assert.ok(spots.length <= want, `${tag} 摇了 ${spots.length} 棵：配额 ${want} 不是上限`);
            const banned = new Set(S.map.river ? S.map.river.water : []);
            spots.forEach((s, i) => {
                const gi = M.idx(s.x, s.y);
                assert.strictEqual(S.map.grid[gi], T.TREE, `${tag} 第 ${i} 处不是树格：摇树摇到了一片水`);
                assert.ok(!banned.has(gi), `${tag} 第 ${i} 处落在障带里：申猴那道林带就是树，等于在墙上挂果`);
                assert.ok(M.canWalk(S.map.grid, s.x - 1, s.y) || M.canWalk(S.map.grid, s.x + 1, s.y)
                    || M.canWalk(S.map.grid, s.x, s.y - 1) || M.canWalk(S.map.grid, s.x, s.y + 1),
                    `${tag} 第 ${i} 处四邻无可走格：人站不上去的树，摇了也白摇`);
                assert.ok(Math.abs(s.x - S.map.spawn.x) + Math.abs(s.y - S.map.spawn.y) >= 3,
                    `${tag} 第 ${i} 处落在出生圈：开局落脚地不摆货`);
                assert.ok(!S.ents.some((e) => cellOf(e).x === s.x && cellOf(e).y === s.y),
                    `${tag} 第 ${i} 处压着实体：一棵树不许长两张脸（✂️ 闸口与工具脸都在树格上）`);
                spots.slice(i + 1).forEach((o) =>
                    assert.ok(Math.abs(s.x - o.x) + Math.abs(s.y - o.y) >= 4,
                        `${tag} 两棵可摇的树贴成了坨：整片林只有一棵有果才读得出「挑过」`));
            });
        }
    });
});

test("🎣 渔位：每界几处＝那一尾额度、站得住、挨着养得活鱼的水、不开在毒里、不与泉眼同格", () => {
    /* 这一条钉的是 §1.67 那一手的四件事：① 渔位的处数由那一尾额度派生（不多摆也不少摆）；
       ② 门槛没被"换成撒点"顺手放掉（脚下那片水仍要 ≥9 格且挨岸，与 🐟 同一把尺）；
       ③ 同一格不许戴两张牌（渔位避开泉眼）；④ 宁缺毋滥——养不活鱼的水洼不长渔位。 */
    rebuild("ox", 0);                     /* 先建一张图：下面那一句是真读点，不是空壳上的默认值 */
    const info = GameMap.fishInfo();
    assert.strictEqual(info.spotQuota, info.quota,
        `渔位处数（${info.spotQuota}）与那一尾的额度（${info.quota}）不再是一根绳上的：
        多摆一处＝有一张没鱼的牌，少摆一处＝帮助那句「每界几尾」当场是谎`);
    ZODIAC.forEach((zid) => {
        for (let v = 0; v < 4; v++) {
            const S = rebuild(zid, v);
            const tag = `${zid}#${v}`;
            const spots = S.map.fishSpots || [];
            assert.ok(spots.length <= info.spotQuota, `${tag} 摆了 ${spots.length} 处渔位：额度 ${info.spotQuota} 不是上限`);
            const wet = liveWater(S.map);
            const springs = S.map.springSpots || [];
            spots.forEach((s, i) => {
                const gi = M.idx(s.x, s.y);
                assert.ok(M.WALKABLE[S.map.grid[gi]], `${tag} 第 ${i} 处不可走：人站不上去钓什么`);
                assert.ok(!S.terrain.hazard.has(gi), `${tag} 第 ${i} 处开在收费格里：等鱼先付过路费，那是陷阱不是渔位`);
                assert.ok(Math.abs(s.x - S.map.spawn.x) + Math.abs(s.y - S.map.spawn.y) >= 3,
                    `${tag} 第 ${i} 处落在出生圈`);
                assert.ok(!S.ents.some((e) => cellOf(e).x === s.x && cellOf(e).y === s.y),
                    `${tag} 第 ${i} 处压着实体`);
                assert.ok(!springs.some((p) => p.x === s.x && p.y === s.y),
                    `${tag} 第 ${i} 处与一眼泉同格：那一格要戴两张牌`);
                /* 门槛：四邻挨着一片 ≥9 格的活水（POND_MIN，与撒鱼同一把尺） */
                assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
                    const n = wet.get(M.idx(s.x + dx, s.y + dy));
                    return n !== undefined && n >= 9;
                }), `${tag} 第 ${i} 处四邻没有 ≥9 格的活水：渔位撒进了养不活鱼的洼里`);
            });
        }
    });
    /* 宁缺毋滥：这三界八片都凑不出一片 ≥9 格的活水，一处渔位也不给（与 🎣 帮助那句对得上） */
    ["rat", "horse", "dog"].forEach((zid) => {
        for (let v = 0; v < 8; v++) {
            const S = rebuild(zid, v);
            assert.strictEqual((S.map.fishSpots || []).length, 0,
                `${zid}#${v} 摆下了渔位：这一界压根没有养得活鱼的水，那一枚牌是假承诺`);
        }
    });
});

test("💧 泉眼：两眼封顶、站得住、挨着活水、不开在毒里、不叠出生圈/实体", () => {
    ZODIAC.forEach((zid) => {
        for (let v = 0; v < 4; v++) {
            const S = rebuild(zid, v);
            const tag = `${zid}#${v}`;
            const spots = S.map.springSpots || [];
            assert.ok(spots.length <= M.SPRING_QUOTA, `${tag} 撒了 ${spots.length} 眼泉：配额是两眼`);
            /* 现算一遍水片：≥3 格且挨岸的连通片才是"活水"（与撒点同一把尺） */
            const wet = liveWater(S.map);
            spots.forEach((s, i) => {
                const gi = M.idx(s.x, s.y);
                assert.ok(M.WALKABLE[S.map.grid[gi]], `${tag} 第 ${i} 眼不可走：人站不上去喝什么`);
                assert.ok(!S.terrain.hazard.has(gi), `${tag} 第 ${i} 眼开在收费格里：一口回补先付过路费，那是陷阱不是泉`);
                assert.ok(Math.abs(s.x - S.map.spawn.x) + Math.abs(s.y - S.map.spawn.y) >= 3,
                    `${tag} 第 ${i} 眼落在出生圈`);
                assert.ok(!S.ents.some((e) => cellOf(e).x === s.x && cellOf(e).y === s.y),
                    `${tag} 第 ${i} 眼压着实体`);
                assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => wet.has(M.idx(s.x + dx, s.y + dy))),
                    `${tag} 第 ${i} 眼四邻没有 ≥3 格的活水：门槛形同虚设`);
                spots.slice(i + 1).forEach((o) =>
                    assert.ok(Math.abs(s.x - o.x) + Math.abs(s.y - o.y) >= 4, `${tag} 两眼泉贴成了一处`));
            });
        }
    });
});

test("🐿️ 树上族落地真挨着树，且名册上的三界一片不掉（8/8）", () => {
    /* 全 12 章 × 4 片：凡落下的翠羽/栗鼠，落点曼哈顿 ≤2 内必须有树 */
    ZODIAC.forEach((zid) => {
        for (let v = 0; v < 4; v++) {
            const S = rebuild(zid, v);
            S.ents.filter((e) => e.kind === "beast" && (e.beast === "parrot" || e.beast === "squirrel"))
                .forEach((b) => assert.ok(nearTree(S.map, cellOf(b).x, cellOf(b).y),
                    `${zid}#${v} ${b.beast} 落在离树八丈远的草上：身世与落点分家了`));
        }
    });
    /* 名册上有树上族的三界逐片验：约束不许把名册挤掉（宁缺毋滥的下限是一片不掉） */
    ["rabbit", "monkey", "dog"].forEach((zid) => {
        const roster = M.beastOf(zid).filter((k) => k.arboreal).map((k) => k.key);
        for (let v = 0; v < 8; v++) {
            const S = rebuild(zid, v);
            roster.forEach((key) => {
                const hit = S.ents.find((e) => e.kind === "beast" && e.beast === key);
                assert.ok(hit, `${zid}#${v} 名册上的 ${key} 没撒出来：树上约束把户口吃了`);
            });
        }
    });
});

test("🌱 名言聚类：挨着树落与「两只聚到玩家站得到中间」同时成立（那一行不许变成死字）", () => {
    /* 🦜+🦫 那句点名台词写的本就是同一棵树。2026-10-15 实测：只加「挨着树」那一层而不聚类，
       卯兔 🦜+🐿️ 从 3.61 格被拉到 16 格，点名表里那一行在 96 片里一句都演不出来（死字）。
       这一条钉的是两件事同时成立——落点仍挨着树（身世尺没被聚类放掉），
       且名册里有树上族那一界至少有一片能把那一对聚到**玩家站得到中间**（2026-10-21 换尺：
       同框不再看两只挨得多近，看的是人能不能走到那一格——聚得太远照样演不出那一句）。 */
    ["rabbit", "monkey"].forEach((zid) => {
        let co = 0;
        for (let v = 0; v < 8; v++) {
            const S = rebuild(zid, v);
            const par = S.ents.find((e) => e.kind === "beast" && e.beast === "parrot");
            const sq = S.ents.find((e) => e.kind === "beast" && e.beast === "squirrel");
            assert.ok(par && sq, `${zid}#${v} 名册上的两只树上族没撒全：聚类把户口吃了`);
            assert.ok(nearTree(S.map, cellOf(par).x, cellOf(par).y),
                `${zid}#${v} 翠羽没挨着树落：身世与落点分家了`);
            assert.ok(nearTree(S.map, cellOf(sq).x, cellOf(sq).y),
                `${zid}#${v} 栗鼠没挨着树落：身世与落点分家了`);
            if (standBetweenCell(S, par, sq)) co++;
        }
        assert.ok(co >= 1, `${zid} 八片里没有一片把 🦜+🦫 聚到玩家站得到中间：那一行又是死字（聚类掉了？还是聚得只剩半格、人一站中间先把它俩惊散？）`);
    });
});

/* =========================================================
 * ③ 行为（丑牛：3 棵树 + 2 眼泉，两种互动都演得到）
 * ========================================================= */
test("🌳 摇树：挨着站住三秒掉一份、走开就断、一棵只摇一回", () => {
    const S = rebuild("ox", 0);
    const spots = S.map.shakeSpots;
    assert.ok(spots.length >= 2, `丑牛#0 只有 ${spots.length} 棵可摇的树：这一条演不起来`);
    S.ents = [];                      /* 清场：验的是等待，不是接触仲裁 */
    S.lockUntil = 0;
    /* 树边那一格也可能是一处渔位（岸上的树），垂钓与摇树因此可能同格并行
       （与篝火＋垂钓同一条既有口径，见下面 🔀 那条钉死的用例）：
       这一条要隔离的是等待本身，所以先把渔位用尽清场 */
    GAME.mapState.ox.fishedSpots = (S.map.fishSpots || []).map((s) => M.idx(s.x, s.y));
    calls.length = 0;

    /* ① 迈步中不计数（同 🎣：键鼠触屏只有"走"，代价写成脚程） */
    const spotA = spots[0];
    standBeside(S, spotA);
    const press = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
    const release = (code) => (listeners.keyup || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
    press("ArrowRight");
    frames(60);
    assert.ok(S.player.moving, "按下右键人却没动：这一条测的是站着");
    assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward").length, 0, "边走边摇树：三秒那把尺没看 p.moving");
    assert.strictEqual(GameMap.shakeInfo().progress, 0, "还在迈步，读数却攒了进度");
    release("ArrowRight");

    /* ② 到点才结：2.4 秒不给，3.5 秒正好一份；价码 4% 比垂钓的 8% 薄 */
    standBeside(S, spotA);
    frames(150);
    assert.ok(GameMap.shakeInfo().charging, "站着不动却没进入等待：玩家看不见「这事正在发生」");
    assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward").length, 0, "2.4 秒就摇下来了");
    frames(120);
    let got = calls.filter((c) => c.fn === "applyItemReward");
    assert.strictEqual(got.length, 1, `三秒半结清 ${got.length} 份：应当正好一份`);
    assert.ok(Math.abs(got[0].r.healPercent - 0.04) < 1e-9,
        `一份回 ${(got[0].r.healPercent * 100).toFixed(0)}%：物产那一株是 12%、垂钓是 8%，树必须更薄`);
    assert.strictEqual(GAME.mapState.ox.shaken.length, 1, "摇了却没记进本界的账：读档就能无限摇");
    const shakenIdx = GAME.mapState.ox.shaken[0];
    assert.strictEqual(shakenIdx, M.idx(spotA.x, spotA.y), "记下的不是那一棵树的格子索引");

    /* ③ 同一棵再站不出第二份（树摇过就不结果了） */
    standBeside(S, spotA);
    frames(240);
    assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward").length, 1, "摇过的树还能再摇：一棵树成了一亩田");

    /* ④ 走开就断：换个不挨树的地方，读数归零 */
    standOn(S, S.map.spawn);
    frames(30);
    assert.strictEqual(GameMap.shakeInfo().progress, 0, "已经站在离树十万八千里处，那根进度条还在攒");
    assert.strictEqual(GAME.mapState.ox.shaken.length, 1, "走开一走还多摇下一棵？");
});

test("💧 泉眼：站上去三秒回一口蓝、走开就断、每界两眼封顶", () => {
    const S = rebuild("ox", 0);
    const spots = S.map.springSpots;
    assert.ok(spots.length >= 1, `丑牛#0 一眼泉都没有：这一条演不起来`);
    S.ents = [];
    S.lockUntil = 0;
    /* 同 🌳 那条：先把渔位用尽清场。（🎣 与 💧 如今按设计**不同格**——撒点时渔位要避开泉眼那一格，
       见下面 🔀 那条把这条互斥钉死的用例——这一手是防御性的，将来谁把互斥撤了它才起作用） */
    GAME.mapState.ox.fishedSpots = (S.map.fishSpots || []).map((s) => M.idx(s.x, s.y));
    calls.length = 0;

    /* ① 到点才结：3.5 秒正好一口，回 8% 灵力（补的是跑图的蓝，与垂钓的血各补各的） */
    standOn(S, spots[0]);
    frames(150);
    assert.ok(GameMap.springInfo().charging, "站在泉上却没进入等待");
    assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward").length, 0, "2.4 秒就饮上了");
    frames(120);
    let got = calls.filter((c) => c.fn === "applyItemReward");
    assert.strictEqual(got.length, 1, `三秒半结清 ${got.length} 口：应当正好一口`);
    assert.ok(Math.abs(got[0].r.manaPercent - 0.08) < 1e-9,
        `一口回 ${(got[0].r.manaPercent * 100).toFixed(0)}% 灵力：与垂钓的 8% 同档，各补各的`);
    assert.strictEqual(GAME.mapState.ox.springs, 1, "饮了却没记进本界的账：读档就能无限饮");

    /* ② 走开就断 */
    standOn(S, S.map.spawn);
    frames(30);
    assert.strictEqual(GameMap.springInfo().progress, 0, "离开泉眼那根进度条还在攒");
    assert.strictEqual(GAME.mapState.ox.springs, 1, "走开一步还多饮一口？");

    /* ③ 两眼封顶（两口可以分两眼喝，也可以盯一眼喝两口——额度是界内的，不是那一眼的） */
    standOn(S, spots[spots.length - 1]);
    frames(240);
    assert.strictEqual(GAME.mapState.ox.springs, 2, `站着不动饮到 ${GAME.mapState.ox.springs} 口：额度是每界两眼`);
    const n2 = calls.filter((c) => c.fn === "applyItemReward").length;
    frames(240);
    assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward").length, n2, "饮满两眼还在长：额度不再是额度");

    /* ④ 换界＝读条收回（与 🎣 同一口径） */
    rebuild("rat", 0);
    assert.strictEqual(GameMap.shakeInfo().progress, 0, "换界了摇树读条还带着走");
    assert.strictEqual(GameMap.springInfo().progress, 0, "换界了泉眼读条还带着走");
});

test("🔀 泉眼与渔位不在同一格，各自各结各的账（一处一格一张牌，不许同格叠两张）", () => {
    /* 为什么钉这一条：2026-10-16 之前，钓鱼是「站在哪片合格的水边都行」，泉眼格因此常常同时
       是钓点（丑牛水片大，一眼泉挨着 ≥9 格水是常态）。渔位落地之后，两张脸都在岸上争同一格——
       撒点时渔位要避开泉眼那一格（同一格不许戴两张牌，与「一棵树不许长两张脸」同一条规矩），
       所以如今的口径是**不同格**：站在泉上只出蓝、站在渔位上只出血，两者各扣各的额度。
       ⚠️ 上面 🌳／💧 两条仍把渔位用尽来隔离等待本身——那是防御性的：树边的岸格照样可能是渔位。 */
    const S = rebuild("ox", 0);
    const wet = liveWater(S.map);
    const springs = S.map.springSpots || [];
    const fishes = S.map.fishSpots || [];
    assert.ok(springs.length && fishes.length, "丑牛#0 缺泉眼或缺渔位：这一条演不起来");
    /* ① 互斥：两族格子零交集（撒点那边已经隔开，这里独立现算一遍） */
    springs.forEach((p, i) => assert.ok(!fishes.some((f) => f.x === p.x && f.y === p.y),
        `第 ${i} 眼泉与一处渔位落在同一格：那一格要戴两张牌，玩家分不清站上去出什么`));
    /* ② 两族都仍要过各自那把尺：泉眼 ≥3 格活水、渔位 ≥9 格（POND_MIN） */
    fishes.forEach((f, i) => {
        const ok = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
            const n = wet.get(M.idx(f.x + dx, f.y + dy));
            return n !== undefined && n >= 9;
        });
        assert.ok(ok, `第 ${i} 处渔位四邻没有 ≥9 格的活水：门槛形同虚设`);
    });
    S.ents = [];
    S.lockUntil = 0;
    calls.length = 0;
    /* ③ 站在泉上只出蓝 */
    standOn(S, springs[0]);
    frames(240);
    let got = calls.filter((c) => c.fn === "applyItemReward");
    assert.strictEqual(got.length, 1, `站在泉上结清 ${got.length} 份：只该出那一口蓝`);
    assert.ok(got[0].r.manaPercent !== undefined && got[0].r.healPercent === undefined,
        "站在泉眼那一格却钓上鱼了：两族互斥那一手没接上");
    assert.strictEqual(GAME.mapState.ox.springs, 1, "泉眼的额度没扣");
    assert.strictEqual((GAME.mapState.ox.fishedSpots || []).length, 0, "站在泉上却把渔位的账也扣了");
    /* ④ 站到渔位上只出血（同一界、同一趟、两条计时各走各的） */
    calls.length = 0;
    standOn(S, fishes[0]);
    frames(240);
    got = calls.filter((c) => c.fn === "applyItemReward");
    assert.strictEqual(got.length, 1, `站在渔位上结清 ${got.length} 份：只该出那一尾`);
    assert.ok(got[0].r.healPercent !== undefined && got[0].r.manaPercent === undefined,
        "站在渔位上却饮到泉了：那一格不是泉眼，不该出蓝");
    assert.strictEqual(GAME.mapState.ox.fishedSpots.length, 1, "渔位的账没扣");
});

test("📖 HUD 那行读数：站着等的时候报倒计时与余量，等满了就闭嘴", () => {
    const S = rebuild("ox", 0);
    const spot = S.map.shakeSpots[0];
    S.ents = [];
    S.lockUntil = 0;
    standBeside(S, spot);
    frames(100);
    GameMap.updateHud(true);
    const terr = els["map-terrain"].textContent;
    assert.ok(/🌳 摇树候果 \ds/.test(terr), `HUD 没报摇树倒计时：${terr}`);
    assert.ok(terr.indexOf("这一界还能摇") !== -1, "HUD 没报这一界还能摇几棵");
    /* 换到泉眼上：同一行换一句，不并排常驻两句"你能互动" */
    standOn(S, S.map.springSpots[0]);
    frames(100);
    GameMap.updateHud(true);
    const terr2 = els["map-terrain"].textContent;
    assert.ok(/💧 掬水而饮 \ds/.test(terr2), `HUD 没报泉眼倒计时：${terr2}`);
});

/* =========================================================
 * ④ 存档（真 save.js：写档读回、脏值夹取）
 * ========================================================= */
test("💾 摇树与泉眼的界内账：写档读回不蒸发，脏值夹回界内", () => {
    const ox = M.sizeOf("ox");
    const inOx = ox.w * ox.h - 1;
    freshSave();
    GAME.mapState = {
        ox: { cleared: [], opened: [], burned: [], shaken: [inOx, ox.w * ox.h + 7, -3, "x"], springs: 9, springTotal: 9 },
        rat: { cleared: [], opened: [] }
    };
    globalThis.saveGame(true);
    let payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.deepStrictEqual(payload.mapState.ox.shaken, [inOx, ox.w * ox.h + 7, -3, "x"],
        "写档就把脏值夹了：夹取该发生在读档那一侧，写档留原样");
    assert.strictEqual(payload.mapState.ox.springs, 9, "泉眼计数没写进档");
    assert.strictEqual(payload.mapState.ox.springTotal, 9, "泉眼的实撒眼数没写进档：出了本界 🧾 就摊不出旧界那一笔");

    freshSave();
    assert.ok(globalThis.loadGame(), "读档失败");
    globalThis.applyRestoreIfNeeded();
    const st = GAME.mapState.ox;
    assert.deepStrictEqual(st.shaken, [inOx],
        "越界与脏索引没被夹掉：摇过的树会读档换一棵，或者索引跑到别的格子上");
    assert.strictEqual(st.springs, 2, "泉眼计数没夹到 0..2：读档回涨＝两眼变无限蓝条");
    assert.strictEqual(st.springTotal, 2, "实撒眼数没夹到 0..2：凭空多出来的泉眼会当成欠账报给玩家");
    /* 旧档没有这几个字段：默认是"一棵没摇、一眼没饮"、泉眼数为 0（量不到就不报），不是 NaN */
    assert.deepStrictEqual(GAME.mapState.rat.shaken, [], "旧档缺 shaken 该是空册");
    assert.strictEqual(GAME.mapState.rat.springs, 0, "旧档缺 springs 该是 0");
    assert.strictEqual(GAME.mapState.rat.springTotal, 0, "旧档缺 springTotal 该是 0：不许按 SPRING_QUOTA 补两眼");
});

test("🌿 枯枝助燃走真存档：烧痕与一次性 opened 读档不复活，旧档缺字段也安全", () => {
    const TR = globalThis.GameTerrain;
    let found = null;
    for (const zid of ZODIAC) {
        for (let cycle = 0; cycle < 8 && !found; cycle++) {
            const S = rebuild(zid, cycle);
            for (const spot of S.map.drySpots || []) {
                for (let y = spot.y - TR.DRYWOOD_REACH; y <= spot.y + TR.DRYWOOD_REACH && !found; y++) {
                    for (let x = spot.x - TR.DRYWOOD_REACH; x <= spot.x + TR.DRYWOOD_REACH && !found; x++) {
                        if (!M.canWalk(S.map.grid, x, y)) continue;
                        let inner = 0, outer = 0;
                        S.terrain.hazard.forEach((i) => {
                            const hx = i % M.MAP_W, hy = Math.floor(i / M.MAP_W);
                            const d = Math.max(Math.abs(hx - x), Math.abs(hy - y));
                            if (d <= TR.BURN_RADIUS) inner++;
                            else if (d <= TR.DRYWOOD_RADIUS) outer++;
                        });
                        if (inner && outer) found = { zid, S, x, y };
                    }
                }
            }
        }
        if (found) break;
    }
    assert.ok(found, "真实地图造不出枯枝助燃局面，存档用例会空转");
    const { zid, S, x, y } = found;
    standOn(S, { x, y });
    assert.strictEqual(GameMap.burnPatch(), true);
    const burned = GAME.mapState[zid].burned.slice();
    assert.ok(burned.length && GAME.mapState[zid].opened.includes(M.DRYWOOD_ID), "助燃没有同时写烧痕与 opened");
    assert.strictEqual(globalThis.saveGame(true), true, "助燃后写档失败");
    const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.ok(payload.mapState[zid].opened.includes(M.DRYWOOD_ID), "opened 没进提交载荷");

    freshSave();
    assert.strictEqual(globalThis.loadGame(), true, "读档失败");
    globalThis.applyRestoreIfNeeded();
    assert.deepStrictEqual(GAME.mapState[zid].burned, burned, "外圈烧痕读档后变了");
    assert.strictEqual(GAME.mapState[zid].opened.filter((id) => id === M.DRYWOOD_ID).length, 1, "枯枝读档后复活");
    assert.strictEqual(GAME.mapState[zid].burns, 1, "助燃火种额度读档后回涨");
    GameMap.ensure(true);
    burned.forEach((i) => assert.ok(!GameMap.state.terrain.hazard.has(i), "读档后烧过的草又长出来"));

    freshSave();
    GAME.mapState = { rat: { cleared: [], burned: [], burns: 0 } };
    assert.strictEqual(globalThis.saveGame(true), true);
    freshSave();
    assert.strictEqual(globalThis.loadGame(), true);
    globalThis.applyRestoreIfNeeded();
    assert.deepStrictEqual(GAME.mapState.rat.opened, [], "旧档没有 opened 时没归一为空数组");
});
