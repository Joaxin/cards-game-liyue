/* =========================================================
 * 地形效果层测试（terrain.js 纯函数 + gamemap 接线 + 跨文件静态护栏）
 * 三条设计规矩各有一处对拍：只落在草格 / 选择只看种子 / 地图侧效果不进战斗状态袋
 * 运行：node --test tests/terrain.test.cjs
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const fs = require("node:fs");
const { readManual } = require("./doc-source.cjs");

/* ---------- DOM / Canvas 桩（与 map-engine.test.cjs 同一套约定） ---------- */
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
    ctx.fillText = (text) => { ctx.draws.push({ text, font: ctx.font }); };
    return ctx;
}
function makeEl(id) {
    const cls = new Set(id === "map-view" ? ["d-none"] : []);
    let ctx = null;
    return {
        id, textContent: "", disabled: false, title: "",
        clientWidth: 800, clientHeight: 460, width: 0, height: 0,
        /* setProperty 必须有：HUD 用 CSS 变量写 🏃 那根条的填充宽度（--stam），缺这一句任何走到 updateHud 的用例都炸 */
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

/* ---------- 依赖层：脚本顺序本身就是硬依赖（mapdata → terrain → gamemap） ---------- */
require(path.join(__dirname, "../js/core/state.js"));
require(path.join(__dirname, "../js/map/mapdata.js"));
const TR = require(path.join(__dirname, "../js/core/terrain.js"));

const GAME = globalThis.GAME;
const M = globalThis.GameMapData;
const C = globalThis.GameConst;
const T = M.T;
/* 图幅按章可变：M.MAP_W 是 getter，generate() 会按章切宽。模块加载时快照一份＝拿默认 36
   给 42/48 宽的大图章打平索引，草片与毒片会静默串到别的格子上。
   W 只允许在「这一界的图刚刚就位」的那两个入口刷新：layerOf()（数据层）与 enterChapter()（引擎层） */
let W = M.MAP_W;
const ZID = C.CHAPTER_ORDER;

/* ---------- 游戏层桩：地形致死要走战败那条账，这里只记次数不真扣 ---------- */
const calls = [];
let defeatCalls = [];
let saveCalls = 0;

globalThis.GameLog = {
    push: (m, type, opts) => { calls.push({ fn: "log", m, type, opts }); }, scoped() { return this }
};
globalThis.GameFx = { dirty: noop, refreshAll: noop };
globalThis.GameSfx = { play: (n) => calls.push({ fn: "sfx", n }) };
globalThis.GameViews = { sync: noop };
globalThis.updateBattleLimits = noop;
globalThis.recalcPlayerStats = noop;
globalThis.saveGame = () => { saveCalls++; };
globalThis.applyItemReward = (r) => { calls.push({ fn: "reward", r }); return ["测试奖励"]; };
globalThis.isKingUnlocked = () => true;
globalThis.startBattleOnMap = (enemyId, ctx) => { calls.push({ fn: "battle", enemyId, ctx }); return true; };
/* 真身在 battle.js，由 Object.assign(root, GameBattle) 挂上全局。桩按同一口径回血，
   否则用例会在"致死之后 hp 还是 0"上失败，而失败原因根本不在这条链上 */
globalThis.applyDefeatPenalty = (enemyId) => {
    defeatCalls.push(enemyId);
    GAME.player.hp = Math.round(GAME.player.hpMax * 0.6);
};

require(path.join(__dirname, "../js/map/gamemap.js"));
const GameMap = globalThis.GameMap;

/* ---------- 时钟：手动泵 rAF，跨调用单调递增（负 dt 会把人往反方向推） ---------- */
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
/* 把 lastTs 钉在当前假时钟上：之后每帧 dt 恒为引擎上限 0.05s，一秒＝正好 20 帧。
   不钉的话首帧会走 lastTs=0 的兜底 0.016s，按秒结算的用例就会差一帧抖 */
function pinClock(S) {
    S.lastTs = frames(0);
    return S;
}
const SEC = 20;

function allEnemies() {
    const tiers = [
        ["normal", "🐭"], ["demon", "👹"], ["captain", "🛡️"],
        ["prince", "🤴", true], ["princess", "👸", true], ["king", "👑", true]
    ];
    const out = [];
    ZID.forEach((z) => tiers.forEach(([t, emoji, unique]) => out.push({
        id: `${z}_${t}`, zodiac: z, name: z + " " + t, emoji, unique: !!unique, appearMin: 1, appearMax: 30
    })));
    return out;
}

function resetWorld() {
    if (globalThis.GameMap) {
        GameMap.hide();
        GameMap.resetAll(true);
        GameMap.state.lockUntil = 0;
        GAME.mapZoom = 2;
        GameMap.resetZoom();
    }
    GAME.data = { enemies: allEnemies() };
    GAME.player = { level: 5, hp: 100, hpMax: 100, mp: 20, mpMax: 20, perm: {}, statuses: {} };
    GAME.deadUniques = [];
    GAME.revengeQueue = [];
    GAME.mapState = {};   // 👟 跑鞋只认本界的账（mapState[zid].shoe），清空即回到"这一界没拾过鞋"
    GAME.mapMode = true;
    GAME.runMode = true;
    GAME.battleActive = false;
    GAME.mapEncounter = null;
    GAME.chapterProgress = 0;
    globalThis.currentChapterIndex = () => 1;
    calls.length = 0;
    defeatCalls.length = 0;
    saveCalls = 0;
    rafQueue.length = 0;
}
beforeEach(resetWorld);

/* ---------- 引擎侧探针工具 ---------- */
/* 进某一界并重建地图：地形层跟着 zid 换，用例靠这个切档 */
function enterChapter(zid) {
    globalThis.currentChapterIndex = () => ZID.indexOf(zid) + 1;
    GameMap.show();
    const S = GameMap.state;
    W = S.map ? S.map.width : M.MAP_W;
    return S;
}
const cx = (gx) => gx * M.TILE + M.TILE / 2;

/* 👟 让「这一界」上脚跑鞋：鞋账记在 mapState[zid].shoe，出了这一界就归零，
   所以用例要奔跑一律按界给，不再有整局的全局位（换界忘给＝这一界只能步行） */
function wearShoe(zid, on) {
    GAME.mapState[zid] = GAME.mapState[zid] || {};
    GAME.mapState[zid].shoe = on ? 1 : 0;
}
/* 站到指定格中心：清空实体（别把旁边的怪也拖进来）、解锁、并抹掉 lastTile，
   于是下一帧的"换格判定"必然命中这一格——正好复现"走进来"的那一下 */
function standOn(S, gx, gy, opts) {
    const o = opts || {};
    S.ents = o.ents || [];
    S.player.x = cx(gx);
    S.player.y = cx(gy);
    S.lockUntil = 0;
    S.lastTile = o.keepLastTile ? M.idx(gx, gy) : -1;
    S.keys.right = S.keys.left = S.keys.up = S.keys.down = false;
    if (o.keys !== false) S.keys[o.dir || "right"] = true;
}
const hazardList = (S) => Array.from(S.terrain.hazard).sort((a, b) => a - b);
const cellXY = (i) => ({ x: i % W, y: Math.floor(i / W) });
/* 本章实际给几把火：由 terrain.burnQuota(毒格数, 毒片数) 分档算出，测试一律从这里读，
   别再拿 TR.BURN_QUOTA 当每章预算——那只是封顶，拿它断言等于把分档测漏了 */
const liveQuota = () => GameMap.terrainInfo().burnQuota;
const quotaOf = (stat) => TR.burnQuota(stat.rawHazard, stat.patches);
/* 建图层必须走 gamemap 那条路：throne 缺省时脊线护栏一声不响地不生效，
   用例照绿、收费照爆——这类「参数没传就等于没测」是本项目的老病根 */
function layerOf(map, zid, variant, extra) {
    W = map.width;
    const king = map.entities.find((e) => e.id === "king");
    return TR.buildLayer(Object.assign({
        zid, variant, grid: map.grid, spawn: map.spawn,
        throne: king ? { x: king.x, y: king.y } : null
    }, extra || {}));
}
/* 连通块尺寸（4 邻接，降序）：草片与毒片都靠它量 */
function compSizes(set) {
    const seen = new Set();
    const out = [];
    set.forEach((start) => {
        if (seen.has(start)) return;
        const stack = [start];
        seen.add(start);
        let size = 0;
        while (stack.length) {
            const i = stack.pop();
            size++;
            const x = i % W, y = Math.floor(i / W);
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= W || ny >= M.MAP_H) return;
                const j = ny * W + nx;
                if (seen.has(j) || !set.has(j)) return;
                seen.add(j);
                stack.push(j);
            });
        }
        out.push(size);
    });
    return out.sort((a, b) => b - a);
}
/* 一把火（burnPatch＝切比雪夫半径 BURN_RADIUS 的方框）的真实收益：
   mean＝随手一烧，best＝烧在最划算的那格 */
function burnYield(set) {
    const cells = [];
    set.forEach((i) => cells.push([i % W, Math.floor(i / W)]));
    const R = TR.BURN_RADIUS;
    let sum = 0, best = 0;
    cells.forEach(([x, y]) => {
        let n = 0;
        cells.forEach(([ox, oy]) => {
            if (Math.max(Math.abs(ox - x), Math.abs(oy - y)) <= R) n++;
        });
        sum += n;
        if (n > best) best = n;
    });
    return { mean: cells.length ? sum / cells.length : 0, best, total: cells.length };
}
/* 贪心放火 limit 把：每次都把火放在最划算的那格，返回剩下几格毒（left）与单把最大收益（best）。
   候选中心取「任一毒格 ±R 内的所有格号」，比玩家真能站的地方更宽——这是火力的上限口径，
   护栏只会因此更严，不会放水。用它验收 A2：本章额度烧不光本章。 */
function bestBurnCenter(live, grid, drySpot) {
    const base = new Set();
    live.forEach((i) => {
        const x = i % W, y = Math.floor(i / W);
        for (let dy = -TR.BURN_RADIUS; dy <= TR.BURN_RADIUS; dy++) {
            for (let dx = -TR.BURN_RADIUS; dx <= TR.BURN_RADIUS; dx++) {
                const nx = x + dx, ny = y + dy;
                if (nx >= 0 && ny >= 0 && nx < W && ny < M.MAP_H) base.add(ny * W + nx);
            }
        }
    });
    const count = (key, radius) => {
        const cx = key % W, cy = Math.floor(key / W);
        let n = 0;
        live.forEach((j) => {
            if (Math.max(Math.abs((j % W) - cx), Math.abs(Math.floor(j / W) - cy)) <= radius) n++;
        });
        return n;
    };
    let pick = { key: -1, radius: TR.BURN_RADIUS, total: 0 };
    base.forEach((key) => {
        const total = count(key, TR.BURN_RADIUS);
        if (total > pick.total) pick = { key, radius: TR.BURN_RADIUS, total };
    });
    if (!drySpot) return pick;
    for (let y = drySpot.y - TR.DRYWOOD_REACH; y <= drySpot.y + TR.DRYWOOD_REACH; y++) {
        for (let x = drySpot.x - TR.DRYWOOD_REACH; x <= drySpot.x + TR.DRYWOOD_REACH; x++) {
            if (y <= 0 || x <= 0 || y >= M.MAP_H - 1 || x >= W - 1 || !M.canWalk(grid, x, y)) continue;
            const inner = count(y * W + x, TR.BURN_RADIUS);
            const total = count(y * W + x, TR.DRYWOOD_RADIUS);
            if (inner > 0 && total > inner && total > pick.total) {
                pick = { key: y * W + x, radius: TR.DRYWOOD_RADIUS, total };
            }
        }
    }
    return pick;
}
function greedyBurn(set, limit, grid, drySpot) {
    const live = new Set(set);
    const finish = (remaining, used) => {
        const rest = new Set(remaining);
        let best = 0;
        while (rest.size && used < limit) {
            const pick = bestBurnCenter(rest, grid, null);
            const cx = pick.key % W, cy = Math.floor(pick.key / W);
            rest.forEach((j) => {
                if (Math.max(Math.abs((j % W) - cx), Math.abs(Math.floor(j / W) - cy)) <= TR.BURN_RADIUS) rest.delete(j);
            });
            best = Math.max(best, pick.total);
            used++;
        }
        return { left: rest.size, used, best };
    };
    let result = finish(live, 0), fires = 0, best = 0;
    while (live.size && fires < limit) {
        const boosted = drySpot ? bestBurnCenter(live, grid, drySpot) : null;
        if (boosted && boosted.radius === TR.DRYWOOD_RADIUS) {
            const rest = new Set(live), cx = boosted.key % W, cy = Math.floor(boosted.key / W);
            rest.forEach((j) => {
                if (Math.max(Math.abs((j % W) - cx), Math.abs(Math.floor(j / W) - cy)) <= TR.DRYWOOD_RADIUS) rest.delete(j);
            });
            const candidate = finish(rest, fires + 1);
            if (candidate.left < result.left || (candidate.left === result.left && candidate.used < result.used)) result = candidate;
        }
        const pick = bestBurnCenter(live, grid, null);
        const cx = pick.key % W, cy = Math.floor(pick.key / W);
        live.forEach((j) => {
            if (Math.max(Math.abs((j % W) - cx), Math.abs(Math.floor(j / W) - cy)) <= TR.BURN_RADIUS) live.delete(j);
        });
        best = Math.max(best, pick.total, boosted ? boosted.total : 0);
        fires++;
    }
    result.best = Math.max(result.best, best);
    return { left: result.left, used: result.used, best: result.best, total: set.size };
}
/* ---------- 过路费探针：从出生点到王座 ----------
   steps/toll 走字典序 Dijkstra（先比步数、步数相同再比沿途踩了几格地段），
   clean 则只走干净格：null 表示这一界绕不开，必须付钱才能过去。 */
function routeCost(map, layer) {
    const king = map.entities.find((e) => e.id === "king");
    const goal = M.idx(king.x, king.y);
    const start = M.idx(map.spawn.x, map.spawn.y);
    const seen = new Map();
    const pq = [{ i: start, s: 0, t: layer.hazard.has(start) ? 1 : 0 }];
    let best = null;
    while (pq.length) {
        pq.sort((a, b) => a.s - b.s || a.t - b.t);
        const cur = pq.shift();
        const key = seen.get(cur.i);
        if (key && (key.s < cur.s || (key.s === cur.s && key.t <= cur.t))) continue;
        seen.set(cur.i, { s: cur.s, t: cur.t });
        if (cur.i === goal) { best = cur; break; }
        const x = cur.i % W, y = Math.floor(cur.i / W);
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            if (!M.canWalk(map.grid, x + dx, y + dy)) return;
            const j = M.idx(x + dx, y + dy);
            pq.push({ i: j, s: cur.s + 1, t: cur.t + (layer.hazard.has(j) ? 1 : 0) });
        });
    }
    const seenClean = new Set([start]);
    let q = best ? [start] : [], d = 0, clean = null;
    while (q.length && clean === null) {
        if (q.indexOf(goal) !== -1) clean = d;
        const next = [];
        q.forEach((i) => {
            const x = i % W, y = Math.floor(i / W);
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const j = M.idx(x + dx, y + dy);
                if (!M.canWalk(map.grid, x + dx, y + dy) || layer.hazard.has(j) || seenClean.has(j)) return;
                seenClean.add(j);
                next.push(j);
            });
        });
        q = next; d++;
    }
    return { steps: best ? best.s : -1, toll: best ? best.t : -1, clean };
}
/* 找一个"往右走得通"的毒格：限速对比必须排掉撞墙的干扰，否则量到的是墙不是速度 */
function hazardWithOpenRight(S) {
    for (const i of hazardList(S)) {
        const { x, y } = cellXY(i);
        if (M.canWalk(S.map.grid, x + 1, y) && M.canWalk(S.map.grid, x + 2, y)) return i;
    }
    return null;
}
function cleanCellFarFromHazard(S, radius) {
    const hz = hazardList(S);
    for (let y = 1; y < M.MAP_H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
            const i = M.idx(x, y);
            if (!M.canWalk(S.map.grid, x, y)) continue;
            if (hz.some((h) => { const c = cellXY(h); return Math.max(Math.abs(c.x - x), Math.abs(c.y - y)) <= radius; })) continue;
            return i;
        }
    }
    return null;
}
function drywoodCenter(S, boosted) {
    for (const spot of S.map.drySpots || []) {
        for (let y = spot.y - TR.DRYWOOD_REACH; y <= spot.y + TR.DRYWOOD_REACH; y++) {
            for (let x = spot.x - TR.DRYWOOD_REACH; x <= spot.x + TR.DRYWOOD_REACH; x++) {
                if (!M.canWalk(S.map.grid, x, y)) continue;
                let inner = 0, outer = 0;
                S.terrain.hazard.forEach((i) => {
                    const c = cellXY(i), d = Math.max(Math.abs(c.x - x), Math.abs(c.y - y));
                    if (d <= TR.BURN_RADIUS) inner++;
                    else if (d <= TR.DRYWOOD_RADIUS) outer++;
                });
                if (inner && (boosted ? outer > 0 : outer === 0)) return { x, y, spot };
            }
        }
    }
    return null;
}
function realDrywoodScene() {
    GameMap.resetAll(false);
    for (const zid of ZID) {
        for (let cycle = 0; cycle < 8; cycle++) {
            GameMap.setVariant(cycle);
            const S = enterChapter(zid);
            const center = drywoodCenter(S, true);
            if (center) return { S, center, zid };
        }
    }
    assert.fail("十二界八片都造不出「近枯枝、内圈有草、外圈也有草」的真实助燃局面");
}
const litCells = (arr) => Array.from(arr).filter((v) => v).length;
const logs = (needle) => calls.filter((c) => c.fn === "log" && String(c.m).includes(needle));
/* 取最近一次开战：同一个用例里常连着触发好几场，find() 会从上一条记录读起 */
const lastBattle = () => {
    for (let i = calls.length - 1; i >= 0; i--) if (calls[i].fn === "battle") return calls[i];
    return null;
};
/* 探针怪：与玩家同格中心（判定圈 0.72 格 = 23px，偏出去一点就踩到邻格的地段，量的就不是这一格了） */
function probeEnemy(S, gx, gy, id) {
    return {
        id: id || "probe", kind: "enemy", tier: "normal", enemyId: S.zid + "_normal", reward: null,
        locked: false, unique: false, x: cx(gx), y: cx(gy), tx: 0, ty: 0, nextMove: 0, phase: 0,
        wander: false, emoji: "👹", label: "探针怪"
    };
}

/* =========================================================
 * 一、terrain.js：图层生成规矩（纯函数，无需 DOM）
 * ========================================================= */
test("效果只落在草格：T.PLANT 之外一律不带地段", () => {
    ZID.forEach((zid) => {
        const map = M.generate(zid);
        const layer = layerOf(map, zid, 0);
        layer.hazard.forEach((i) => {
            assert.strictEqual(map.grid[i], T.PLANT, `${zid} 第 ${i} 格不是草格却带地段：${map.grid[i]}`);
        });
        layer.herbs.forEach((h) => {
            assert.strictEqual(map.grid[h.i], T.PLANT, `${zid} 药草 ${h.id} 没长在草格上`);
        });
    });
});

/* 旧规矩「脊线永远干净、地形只能逼人绕路」已于 2026-09 拆除：地段只落在草格，
   草上不了「出生点→王座」那条脊线，毒就永远压在旁边拦不住去路——威胁落不到玩法账上。
   换成两层保护：硬障碍（水/岩/树）照旧绕开主廊道，所以路永远凿得通；草与地段允许上脊线，
   于是它可以收费；只有两端那一圈十字仍旧寸草不生。 */
test("脊线两层规矩：路堵不死、地段可以压在去路上、绕不开时那一笔必须收得有限", () => {
    const spineChapters = ZID.filter((zid) => M.HABITATS[zid].plantOnSpine);
    /* 这个开关只有一个用途：让致命档的毒横在必经之路上。开多了就是把十章改成收费路。 */
    assert.deepStrictEqual(spineChapters, ["snake", "tiger"],
        "把草放上脊线的只有致命毒沼的两章（多一章就多十章里的意外）");
    ZID.forEach((zid) => {
        const onSpine = spineChapters.indexOf(zid) !== -1;
        for (let cycle = 0; cycle < 8; cycle++) {
            const map = M.generate(zid, cycle);
            const layer = layerOf(map, zid, cycle);
            const king = map.entities.find((e) => e.id === "king");
            const cost = routeCost(map, layer);
            /* 硬障碍不上脊线 → 与王座永远连通（地段不在此列，它只收费） */
            assert.ok(cost.steps > 0, `${zid}#${cycle} 王座走不到：主廊道被硬障碍堵死了`);
            [[map.spawn, "出生点"], [king, "王座"]].forEach(([a, label]) => {
                [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                    const x = a.x + dx, y = a.y + dy;
                    if (x < 1 || y < 1 || x >= W - 1 || y >= M.MAP_H - 1) return;
                    const i = M.idx(x, y);
                    assert.ok(!layer.hazard.has(i), `${zid}#${cycle} ${label}那一圈十字被铺上地段：开局第一脚与门前台阶必须干净`);
                });
            });
            if (!onSpine && map.river) {
                /* 有障带的章：最短路为了赶浅滩会斜插草甸，toll 因此不再天然是 0。
                   这一族承诺的是「一条走得通的去路永远存在」（允许绕），不是「最短那条恰好干净」——
                   两句分开写，才不会哪天拿后者当挡箭牌。
                   🌀 2026-10 迷宫把这一族分成了两种情形，护栏本来就是按两种写的（capSpineToll 在**非致命档**
                   一见净路就收手：收费那时是玩家自己的选择，不是护栏失守——⚠️ 致命档那一支已于 2026-10-02
                   改成照样出手，只是尺抬到 5 格，见下面 else 分支；这一族的判据因此一字未动）：
                     · 绕不开（无净路）→ 护栏必须把那笔账压到 3 格内。2026-10-06 现读（五章 × 8 片）10 张属此列，
                       最狠 3 格（丑牛#6、申猴#6、酉鸡#2），其余 1~2 格。
                     · 绕得开 → 量的是「绕一下」到底便不便：现读最狠的一张收 5 格、净路多走 8 步（酉鸡#4），
                       多走小半屏就能不付钱，这就是选择而非门票。上界 12 步＝路程的四分之一左右，
                       再多这个选项就等于没有；收费长度另封顶 8 格，防"一整条走廊灌毒"。
                       ⚠️ 12 步那道上界不许读成宽余量，而且**要分清是哪一扇窗口量出来的**：这一族只走 0~7 片
                       （窗内最狠 8 步，还剩 4 步），而 map 那侧的门禁几何尺走 0~11 片。按 12 片重跑同一把尺，
                       丑牛#10 已经多走 16 步——哪天把这一族的窗口也抬到 12 片，就得先回来抬这条尺，
                       别等它自己红。
                   旧的「≤3」一句话之所以够用，是因为这一族踩到毒的片子几乎全都绕不开；迷宫凿开之后
                   多了「旁边就有净路、最短那条偏要收钱」这一类，两句都得写清楚。 */
                if (cost.clean === null) {
                    assert.ok(cost.toll <= 3,
                        `${zid}#${cycle} 绕行最短路线要踏 ${cost.toll} 格地段：护栏失效，绕路成了第二道收费门`);
                } else {
                    assert.ok(cost.toll <= 8,
                        `${zid}#${cycle} 明明有净路却收 ${cost.toll} 格：整条去路灌满地段了`);
                    assert.ok(cost.clean - cost.steps <= 12,
                        `${zid}#${cycle} 绕开这一段要 ${cost.clean} 步（收费那条 ${cost.steps} 步）：净路多走 ${cost.clean - cost.steps} 步，"绕一下"这个选项等于没有`);
                }
                assert.ok(!TR.isLethal(layer.kind),
                    `${zid} 开了河却配致命地段：水过不去、绕过去又能要命，这一界是双重死局`);
            } else if (!onSpine) {
                assert.strictEqual(cost.toll, 0, `${zid}#${cycle} 未开 plantOnSpine 的最短路线踩到了地段`);
                assert.notStrictEqual(cost.clean, null, `${zid}#${cycle} 未开 plantOnSpine 却没有干净路线：开关的边界被越过了`);
            } else if (cost.clean === null) {
                /* 实测 32 张（巳蛇/寅虎各 16）有 11 张绕不开，护栏把每一张都压到 3 格＝24% 最大生命。
                   拆掉护栏这一笔飙到 13 格＝104%（寅虎#15），那不是过路费，是门票 */
                assert.ok(cost.toll <= 3, `${zid}#${cycle} 绕不开的要踏 ${cost.toll} 格毒：脊线护栏失效了`);
            } else {
                /* 绕得开 ⇒ 这一支的收费本该比绕不开那一支贵（那是玩家自己挑的路），但致命档不再"随它收"：
                   护栏照旧出手，只是上界从 3 格抬到 LETHAL_TOLL_CAP＝5 格＝四成血（8% × 5）。
                   旧口径 ≤16 格量的其实不是尺而是护栏的缺席——实测最狠的一张收 14 格（巳蛇#1，绕开只多
                   20 步）＝112% 最大生命，判据永远测不红，因为那本来就是"没人会先心算地图再决定踩不踩"
                   的一张必死门票。所以这次改的是护栏，不是把尺拧紧。
                   2026-10-02 现读（这两章 ×16 片，护栏开/关对拍）：21 张属这一支，摘掉护栏最狠 14 格，
                   装上之后全表落点 0~5 格、两张从 9/10 格压到 5 格。**5 就是护栏的承诺本身，余量为零是
                   刻意的**：护栏哪天失守，这张图立刻回到 9~14 格，当场红。
                   净路代价那条判据一字未动（现读最狠多走 24 步，上界 30）。 */
                assert.ok(cost.toll <= 5,
                    `${zid}#${cycle} 明明绕得开却收 ${cost.toll} 格（＝${Math.round(cost.toll * layer.kind.stepPercent * 100)}% 最大生命）：致命档的抄近道又变回必死门票了`);
                assert.ok(cost.clean - cost.steps <= 30,
                    `${zid}#${cycle} 绕开这一段毒要 ${cost.clean} 步（正面穿过去 ${cost.steps} 步）：净路比收费路长 ${cost.clean - cost.steps} 步，"绕一下"这个选项等于没有`);
            }
        }
    });
});

/* 🚧 障带与地段的分工：带管「过不去」，地段管「走过去什么价」。两样叠在同一界就互相顶掉账目——
   绕开带要中毒、绕开毒要涉水，玩家分不清自己付的是哪一笔钱。
   所以这一族的底线是**不许配致命档**；水带那几章更进一步，都是泥泞档（×0.2 拖腿、不掉血、不吃驱瘴），
   而 shield 让闸口、缺口与四格引道寸草不生：绕行这条道本身永远不收费，收费只在它两旁的草甸上。 */
test("🚧 障带章都不配致命地段，水带章配泥泞，且闸口／缺口／引道永远不带地段", () => {
    Object.keys(M.CHAPTER_BARRIERS).forEach((zid) => {
        const kind = TR.kindOf(zid);
        const b = M.barrierOf(zid);
        assert.ok(!TR.isLethal(kind), `${zid} 的${b.gateName}配了致命地段：门开不了要送命，绕过去也要送命，这是双重死局`);
        if (b.tile === "water") {
            assert.strictEqual(kind && kind.key, "mire",
                `${zid} 有水带却不配泥泞档：涉水绕行还要中毒，两条去路都成了收费路，这一族的前提塌了`);
        }
        for (let cycle = 0; cycle < 12; cycle++) {
            const map = M.generate(zid, cycle);
            const layer = layerOf(map, zid, cycle);
            const shielded = [...map.river.gate, ...map.river.ford, ...map.river.apron, M.idx(map.river.dock.x, map.river.dock.y)];
            shielded.forEach((i) => {
                assert.notStrictEqual(map.grid[i], T.PLANT, `${zid}#${cycle} 第 ${i} 格是${b.gateName}设施却长出了草：地段会把它变成收费路`);
                assert.ok(!layer.hazard.has(i), `${zid}#${cycle} 第 ${i} 格${b.gateName}设施带地段：shield 漏了这一手`);
            });
        }
    });
});

/* 拆开关之前，毒永远在路边；拆了之后，去路上真的有人收费——这才是「必须拿到道具才可以」 */
test("🐍 致命档的去路真的收费：八片图里最短路线合计踩到毒，其余十章一步不疼", () => {
    const sum = (zid) => {
        let t = 0;
        for (let cycle = 0; cycle < 8; cycle++) {
            const map = M.generate(zid, cycle);
            t += routeCost(map, layerOf(map, zid, cycle)).toll;
        }
        return t;
    };
    ["snake", "tiger"].forEach((zid) => {
        assert.ok(sum(zid) >= 8, `${zid} 八片图的最短路线合计只踩到 ${sum(zid)} 格毒：毒还压在旁边，道具没有存在理由`);
    });
});

/* 成块的唯一目的：让 🔥 一火烧掉一片、🧤 驱瘴撑得过一段路。
   旧口径逐格掷骰时最大的一片毒常见 1–3 格、一把火平均只烧掉 2.3–4.9 格（最优选也才全图的 14%–28%），
   道具按这个收益根本没有出场的理由。总毒格数照旧按 share 记账——改的是分布，不是总量。
   量的不是中位而是「最大片 + 单格零头」：一界往往是一片大毒配几格零头（未羊 #0 是 17/2），
   中位会被零头拖成小数字，最大片才说明 🔥 有没有靶子。
   ⚠️ 零头要按**格数**算，不按片数算：草团拉到 [18,30] 之后寅虎 #0 是 [29,20,4,1,1]——
   按片数「孤格占 40%」，按格数只有 4%。散盐的症状是「一格一格站不住」，那是一格一格的账，
   不是片数的账；按片数会把「一大块配两格零头」判成散盐，而那种图恰恰是最理想的样子。
   实测 9 章 × 24 轮（对照：改动前后各跑一遍）——前四章（丑牛/卯兔/巳蛇/未羊）一字未动，
   后半场的最大毒片 8/13/16/11/8 格 → 13/21/17/17/8 格，一把火均值 6.1–13.7 → 7.3–15.9 格。 */
test("地段连成整片：最大毒片 ≥8 格、单格零头不过四分之一、一把火平均烧掉 ≥5 格、总量仍按 share 记账", () => {
    ZID.forEach((zid) => {
        const kind = TR.kindOf(zid);
        if (!kind) return;
        const mass = M.HABITATS[zid].plantBlob;   // 成块档（后半场六章）：草团 18–30 格
        for (let cycle = 0; cycle < 6; cycle++) {
            const map = M.generate(zid, cycle);
            const layer = layerOf(map, zid, cycle);
            const sizes = compSizes(layer.hazard);
            assert.ok(sizes[0] >= 8, `${zid}#${cycle} 最大的毒片只有 ${sizes[0]} 格：🔥 没有值得瞄准的靶子`);
            const soloCells = sizes.reduce((s, n) => s + (n === 1 ? 1 : 0), 0);
            assert.ok(soloCells / layer.hazard.size <= 1 / 4,
                `${zid}#${cycle} 本章 ${layer.hazard.size} 格毒里有 ${soloCells} 格（${Math.round(soloCells / layer.hazard.size * 100)}%）孤零零站不住：又散回逐格掷骰了`);
            /* 「一大块」是这次改动的验收：配了成块档的章，最大那一片得撑起**一整只草团**的毒。
               旧口径量的是「占本章毒格的三分之一」，而那个三分之一是绝对幅面的产物：草团按绝对格数配
               （18–30），毒格总量走 share×面积，所以幅面每放大一档，占比就按 1/面积 掉——
               酉鸡 42×28 的实测 27% 搬到 50×34 正是 19%（27×1176/1700），纯算术、不是成块退化。
               （那两个数是当时的两档幅面；酉鸡现在在 54×37＝1998 格那一档，占比只会更低——尺子因此更不能带幅面。）
               🌀 迷宫这一层同理：围墙压掉的是一圈能长草的地板，占比跟着掉，mazeK 那种折算法只是把
               同一个洞往后挪一格，而且越折越看不出「玩家到底有没有一片可烧」。
               所以换成不带幅面的尺：最大片 ≥ 草团下界 × 本章中毒密度（一只最小的草团整个毒掉该有几格）。
               实测五章 × 6 片（0～5，正是下面这个循环的范围）：全表最薄一张是寅虎 #5 的 12 格对 7.5 格的线（1.6 倍余量）；
               把范围放到 0～15 与 0～23 各再量一遍，最薄的那一张仍是它（1.6 倍），其余四章各自最薄都在 2.3 倍以上
               （申猴 2.8／酉鸡 2.3／亥猪 2.4／辰龙 3.4）；
               回到逐格掷骰的旧口径最大一片只有 1–3 格，这条线一崩就报警。 */
            if (mass) {
                const density = layer.hazard.size / layer.stat.plants;
                const line = 0.75 * mass[0] * density;
                assert.ok(sizes[0] >= line,
                    `${zid}#${cycle} 成块档（草团 ${mass.join("–")} 格、本章中毒密度 ${density.toFixed(2)}）最大一片只有 ${sizes[0]} 格，不到一只草团该产的 ${line.toFixed(1)} 格：地段又碎成盐了`);
            }
            const by = burnYield(layer.hazard);
            assert.ok(by.mean >= 5, `${zid}#${cycle} 一把火平均只烧掉 ${by.mean.toFixed(1)} 格毒：道具账算不过来`);
            const target = Math.round((layer.stat.plants - TR.herbQuota(zid)) * kind.share);
            assert.ok(layer.hazard.size >= target * 0.8 && layer.hazard.size <= target,
                `${zid}#${cycle} 毒格 ${layer.hazard.size} 越出 share 记账的 ${target}：成块把总量也改了`);
        }
    });
});

/* 成块档必须由数据表点名，不许哪天改 HABITATS 时静默漏掉一章：
   漏掉的那一章草碎成 7–13 格、地段跟着碎，而玩家只会觉得「这一界的火没劲」——正是这次要治的病。
   后半场＝第 7～12 章（申酉戌亥寅辰）；前六章保持默认档是刻意的梯度：越往后越整块。 */
test("🌿 成块档点名在后半场六章，一章都不许静默掉回默认尺寸", () => {
    const LATE = C.CHAPTER_ORDER.slice(6);
    assert.strictEqual(LATE.join(","), "monkey,chicken,dog,pig,tiger,dragon", "第 7～12 章的名单变了，成块档跟着改");
    LATE.forEach((zid) => {
        const hab = M.HABITATS[zid];
        assert.ok(hab && hab.plantBlob && hab.plantBlob.length === 2,
            `${zid} 是后半场却没有 plantBlob：草会掉回默认 7–13 格，地段跟着碎成盐`);
        assert.ok(hab.plantBlob[0] >= 16, `${zid} 的草团下界 ${hab.plantBlob[0]} 格不足以成块（默认档是 7）`);
    });
    C.CHAPTER_ORDER.slice(0, 6).forEach((zid) => {
        assert.ok(!M.HABITATS[zid].plantBlob, `${zid} 是前六章却配了成块档：梯度是刻意的，越往后才越整块`);
    });
});

test("枯枝选点走单一真源：只挑有草可接、可站、非出生圈且未被实体占用的树", () => {
    M.setMapSize(M.DEFAULT_SIZE.w, M.DEFAULT_SIZE.h);
    W = M.MAP_W;
    const grid = Array(W * M.MAP_H).fill(T.FLOOR);
    const tree = (x, y) => { grid[M.idx(x, y)] = T.TREE; };
    const trees = [[5, 5], [7, 5], [9, 5], [3, 3], [15, 15]];
    trees.forEach(([x, y]) => tree(x, y));
    [[14, 15], [16, 15], [15, 14], [15, 16]].forEach(([x, y]) => { grid[M.idx(x, y)] = T.ROCK; });
    const map = { grid, spawn: { x: 2, y: 2 } };
    const layer = { hazard: new Set([[6, 7], [8, 7], [9, 7], [10, 7], [11, 7], [12, 7], [13, 7], [14, 7], [15, 7], [15, 18]]
        .map(([x, y]) => M.idx(x, y))) };
    const spots = TR.drywoodSpots(map, layer, []);
    assert.deepStrictEqual(spots, [{ x: 9, y: 5 }], "没按三格外圈草数挑最划算的树");
    spots.forEach(({ x: tx, y: ty }) => {
        let usable = false;
        for (let cy = ty - TR.DRYWOOD_REACH; cy <= ty + TR.DRYWOOD_REACH; cy++) {
            for (let cx = tx - TR.DRYWOOD_REACH; cx <= tx + TR.DRYWOOD_REACH; cx++) {
                if (!M.canWalk(grid, cx, cy)) continue;
                let inner = 0, outer = 0;
                layer.hazard.forEach((i) => {
                    const hx = i % W, hy = Math.floor(i / W);
                    const d = Math.max(Math.abs(hx - cx), Math.abs(hy - cy));
                    if (d <= TR.BURN_RADIUS) inner++;
                    else if (d <= TR.DRYWOOD_RADIUS) outer++;
                });
                if (inner && outer) usable = true;
            }
        }
        assert.ok(usable, "选中的枯枝附近没有可站且真能多烧外圈的助燃位");
    });
    const blocked = [];
    trees.forEach(([tx, ty]) => {
        for (let cy = ty - TR.DRYWOOD_REACH; cy <= ty + TR.DRYWOOD_REACH; cy++) {
            for (let cx = tx - TR.DRYWOOD_REACH; cx <= tx + TR.DRYWOOD_REACH; cx++) {
                if (!M.canWalk(grid, cx, cy)) continue;
                let inner = 0, outer = 0;
                layer.hazard.forEach((i) => {
                    const hx = i % W, hy = Math.floor(i / W);
                    const d = Math.max(Math.abs(hx - cx), Math.abs(hy - cy));
                    if (d <= TR.BURN_RADIUS) inner++;
                    else if (d <= TR.DRYWOOD_RADIUS) outer++;
                });
                if (inner && outer) blocked.push({ x: cx * M.TILE, y: cy * M.TILE });
            }
        }
    });
    assert.deepStrictEqual(TR.drywoodSpots(map, layer, blocked), [], "可用助燃位被占光时仍摆枯枝");
    assert.deepStrictEqual(TR.drywoodSpots(map, layer, [{ x: 9 * M.TILE, y: 5 * M.TILE }]), [{ x: 7, y: 5 }], "实体占位没排除");
    assert.deepStrictEqual(TR.drywoodSpots(map, layer, []), TR.drywoodSpots(map, layer, []), "同一张图选点不确定");
    assert.deepStrictEqual(TR.drywoodSpots(map, { hazard: new Set() }, []), [], "没有外圈草的枯枝不该白摆");
    assert.deepStrictEqual(TR.drywoodSpots(null, layer, []), []);
});

/* A2 的验收：火种分档（terrain.burnQuota）之后，任何一章都不该被自己的额度烧干净。
   成块之前这是天然成立的（一把火平均才烧 2～5 格）；成块之后未羊/辰龙/申猴三把火能吃掉 98%～99% 的毒，
   地段层就退化成"一个按钮的事"。实测 9 章 × 6 片图（贪心最优放置，中心取所有格号＝火力上限）：
   只按毒格数分档时最坏仍是申猴 #0 的两把吃掉 97%（34 格只剩 1 格）——加上「毒片数」这把尺压到最坏 85%，
   且 54 张图没有一张能被自己的额度烧光。剩下的尾巴照实记：辰龙 #1（13 格毒挤成一片）一把火吃掉 85%，
   小章的草片本来就小，一把盖掉大半是半径 2 的方框的几何事实，不是额度算错。
   ── 未羊开岩带后同一类尾巴顶穿了 90%：44 格草翻成岩，本来就最瘦的毒池挤成 12 格单片，一把吃掉 92%。
   于是百分比这条只在**片数 ≥ 2** 时要求：多片却一把吞光，才叫「清障退化成按钮」；
   单片时玩家挑的是「烧不烧」而不是「烧哪片」，选择题并没有消失。烧光（left<=0）不分片数，照旧是硬线。 */
test("A2 额度分档：本章的火烧不光本章，多片时最多也只能吃掉不到九成的地段", () => {
    const bad = [];
    ZID.forEach((zid) => {
        const kind = TR.kindOf(zid);
        if (!kind) return;
        for (let cycle = 0; cycle < 6; cycle++) {
            const map = M.generate(zid, cycle);
            const layer = layerOf(map, zid, cycle);
            /* 片数这把尺要独立量一遍：图层少报一片，额度就多给一把，而玩家看不出差别 */
            assert.strictEqual(layer.stat.patches, compSizes(layer.hazard).length,
                `${zid}#${cycle} 图层自报 ${layer.stat.patches} 片毒，实测 ${compSizes(layer.hazard).length} 片`);
            const quota = quotaOf(layer.stat);
            const drySpot = TR.drywoodSpots(map, layer, map.entities)[0] || null;
            const res = greedyBurn(layer.hazard, quota, map.grid, drySpot);
            const cover = (res.total - res.left) / res.total;
            if (res.left <= 0) bad.push(`${zid}#${cycle} ${quota}把烧光 ${res.total} 格（地段层清零）`);
            else if (cover >= 0.9 && layer.stat.patches >= 2) bad.push(`${zid}#${cycle} ${quota}把吃掉 ${(cover * 100).toFixed(0)}%（${res.total - res.left}/${res.total}，${layer.stat.patches} 片）`);
        }
    });
    assert.strictEqual(bad.length, 0, bad.join("｜") + "：清障不再是选择题，驱瘴与抗瘴当场失业");
});

/* 护栏靠一个参数才生效：gamemap 哪天漏传 throne，buildLayer 一声不响地跳过封顶。
   图层测试自己传了，照样全绿——玩家手上的数字却翻倍。这条接线只能静态钉住。 */
test("脊线护栏的接线：王座传得到、两档上界各是 3 与 5", () => {
    const gmap = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const at = gmap.indexOf("TR.buildLayer({");
    assert.ok(at > 0, "gamemap 里找不到 TR.buildLayer 的调用：接线被拆了");
    assert.ok(/throne:/.test(gmap.slice(at, at + 400)),
        "gamemap 没把王座传给 buildLayer：绕不开的毒从此不设上界");
    const tr = fs.readFileSync(path.join(__dirname, "../js/core/terrain.js"), "utf8");
    assert.ok(/o\.throne/.test(tr), "terrain.js 没读 o.throne：传了也白传");
    assert.ok(/SPINE_TOLL_CAP = 3/.test(tr), "脊线上界改了：上面那条「绕不开 ≤3 格」的用例得跟着改口径");
    assert.ok(/LETHAL_TOLL_CAP = 5/.test(tr), "致命档那道上界改了：上面那条「有净路 ≤5 格＝四成血」的用例得跟着改口径");
    /* 档位要真的走到护栏手里：漏掉这一个参数，isLethal(undefined) 是 false，致命档会跟着非致命档
       在净路面前往手——图上的数字翻倍，而图层用例自己传了档位，照样全绿。 */
    assert.ok(/capSpineToll\(grid, hazard, o\.spawn, o\.throne, kind\)/.test(tr),
        "capSpineToll 没收到档位：致命档被当成非致命档处理，有净路时护栏照样收手");
});

test("出生点四周干净：开局第一脚不该踩到任何地段", () => {
    ZID.forEach((zid) => {
        const map = M.generate(zid);
        const layer = layerOf(map, zid, 0);
        [...layer.hazard, ...layer.herbs.map((h) => h.i)].forEach((i) => {
            const { x, y } = cellXY(i);
            const d = Math.abs(x - map.spawn.x) + Math.abs(y - map.spawn.y);
            assert.ok(d >= 4, `${zid} 地段落在出生点 ${d} 格内（${x},${y}）`);
        });
    });
});

test("每一格毒草都开在开阔处：可走邻格少于 3 个的窄喉与死兜不铺", () => {
    ZID.forEach((zid) => {
        const kind = TR.kindOf(zid);
        if (!kind) return;
        const map = M.generate(zid);
        const layer = layerOf(map, zid, 0);
        assert.ok(layer.hazard.size > 0, `${zid} 配了 ${kind.key} 却一格都没铺出来`);
        layer.hazard.forEach((i) => {
            const { x, y } = cellXY(i);
            assert.ok(TR.openEnough(map.grid, x, y), `${zid} 地段压在了窄喉/死兜（${x},${y}）`);
        });
    });
});

test("同章同变体完全确定；换变体换一片地段", () => {
    const key = (l) => JSON.stringify([Array.from(l.hazard).sort((a, b) => a - b), l.herbs.map((h) => h.id)]);
    ZID.forEach((zid) => {
        const map = M.generate(zid);
        const a = layerOf(map, zid, 0);
        const b = layerOf(map, zid, 0);
        assert.strictEqual(key(a), key(b), `${zid} 图层生成不确定`);
    });
    const map = M.generate("rabbit");
    const c0 = layerOf(map, "rabbit", 0);
    const c1 = layerOf(map, "rabbit", 1);
    assert.notStrictEqual(key(c0), key(c1), "变体号应换一片地段（护栏横扫多片靠的就是这一维）");
});

test("烧过的格子只做事后过滤：剩下的毒格一格都不挪位", () => {
    const map = M.generate("snake");
    const base = layerOf(map, "snake", 0);
    const all = Array.from(base.hazard);
    assert.ok(all.length > 6, "毒格太少，烧完就没得对照了");
    const burned = all.slice(0, 5);
    const after = layerOf(map, "snake", 0, { burned });
    const expect = all.filter((i) => burned.indexOf(i) === -1).sort((a, b) => a - b);
    assert.deepStrictEqual(Array.from(after.hazard).sort((a, b) => a - b), expect,
        "烧掉几格让其余毒格整体换了位置（选择过程混进了玩家进度）");
    assert.strictEqual(after.stat.hazard, expect.length);
});

test("采过的药草只是少一株，别的药草与毒格纹丝不动", () => {
    const map = M.generate("rabbit");
    const base = layerOf(map, "rabbit", 0);
    assert.ok(base.herbs.length >= 2, `${base.herbs.length} 株药草，不够对照`);
    const pickedId = base.herbs[0].id;
    const after = layerOf(map, "rabbit", 0, { opened: [pickedId] });
    assert.deepStrictEqual(after.herbs.map((h) => h.id), base.herbs.slice(1).map((h) => h.id));
    assert.deepStrictEqual(Array.from(after.hazard).sort((a, b) => a - b), Array.from(base.hazard).sort((a, b) => a - b),
        "采药改变了毒格分布");
});

/* 药草是委托一的货源，三株是硬口径：合格草地只有两片的章（子鼠 #0）也照样得凑满配额。
   间距因此按档放宽（6→4→3）——隔 6 格是「别挤成一坨」的偏好，少给一株才是事故。 */
test("药草：每章凑满本章配额的株数、绝不和毒格重叠、彼此至少隔 3 格", () => {
    ZID.forEach((zid) => {
        [0, 1, 2, 3].forEach((cycle) => {
            const map = M.generate(zid, cycle);
            const layer = layerOf(map, zid, cycle);
            assert.strictEqual(layer.herbs.length, TR.herbQuota(zid),
                `${zid}#${cycle} 只有 ${layer.herbs.length} 株药草（本章配额 ${TR.herbQuota(zid)} 株）：委托一要的三株没着落了`);
            layer.herbs.forEach((h) => assert.ok(!layer.hazard.has(h.i), `${zid} 药草 ${h.id} 长在毒格上`));
            for (let a = 0; a < layer.herbs.length; a++) {
                for (let b = a + 1; b < layer.herbs.length; b++) {
                    const A = layer.herbs[a], B = layer.herbs[b];
                    const d = Math.abs(A.x - B.x) + Math.abs(A.y - B.y);
                    assert.ok(d >= 3, `${zid} 两株药草只隔 ${d} 格（贴成一坨了）`);
                }
            }
        });
    });
});

/* ---------- 🌿 药草只数按图幅档位给（2026-10-05，交接文档 §1.43） ----------
   一张表管五档 + 一个只读档位的取数口。这里钉四件事：五档全登记、取数口真的读 CHAPTER_SIZE、
   档位关系（SMALL 与 DEFAULT 并格、宽界＜障带界＜终章、全表不低于常规档），
   以及 buildLayer 里那几处比较**不许留裸的表名**——配额是表，裸用就是 `len >= {…}`，永远 false。 */
test("🌿 药草配额表：五档全登记、读 CHAPTER_SIZE、只增不减，且图层里没有裸用的表名", () => {
    const Q = TR.HERB_QUOTA;
    ["SMALL", "DEFAULT", "WIDE", "GATE", "COLOSS"].forEach((k) => {
        assert.ok(Number.isInteger(Q[k]) && Q[k] >= Q.DEFAULT, `${k} 档没登记或低于常规档：取数口会静默退回 DEFAULT`);
    });
    assert.strictEqual(Q.SMALL, Q.DEFAULT, "教学界多了那一株：子鼠本来就小，多塞只成动物园");
    assert.ok(Q.WIDE < Q.GATE && Q.GATE < Q.COLOSS, "档位之间不单调：比常规宽的比障带还多，档位名就成了装饰");
    ZID.forEach((zid) => {
        const tier = M.CHAPTER_SIZE[zid] || "DEFAULT";
        assert.strictEqual(TR.herbQuota(zid), Q[tier], `${zid} 读的档位与 CHAPTER_SIZE 对不上：取数口没走表`);
    });
    const src = fs.readFileSync(path.join(__dirname, "../js/core/terrain.js"), "utf8");
    const naked = src.split("\n").filter((l) => l.includes("HERB_QUOTA") &&
        !/const HERB_QUOTA = \{/.test(l) && !/const herbQuota = /.test(l) && !/HERB_QUOTA, herbQuota,/.test(l));
    assert.strictEqual(naked.length, 0,
        `buildLayer 里还有裸读的表名：${naked.join(" | ")}（配额是表，裸用永远不封顶）`);
    assert.strictEqual((src.match(/>= quota/g) || []).length, 2, "凑满配额的三档比较少了一处：某一段没跟档位走");
    assert.strictEqual((src.match(/< quota/g) || []).length, 2, "保底补株的两处上界少了一处：兜底不认配额");
});

/* 这把尺量体验不量表：表配得再对，地上仍是走三十步不见一株的无人区，玩家读到的还是「这一界没药」。
   与 map 的「📏 空旷尺」「🎯 怪口尺」同族第三条——那两条量补给与活物，这一条量应急的解药。
   线取 20 步（与 📏 同一条，好记），另加一句相对判据：宽界／障带界抬完档之后，走到最近一株
   该拉回常规界那一档（现读五界 12~13 步 vs 常规界最差 14 步）。
   ⚠️ 辰龙是唯一越出那句相对判据的界（现读 19 步）：5130 格配 9 株，仍比常规界薄一倍——它停在 20 这条线内，
      是「终章该比别处难找」的口径，不是漏配。 */
test("🌿 药草空旷尺：站任意一格走到最近一株不超 20 步，宽界／障带界不超常规界", () => {
    const BIG = ["ox", "sheep", "monkey", "chicken", "pig"];             /* WIDE／GATE 那五界 */
    const PLAIN = ["rat", "rabbit", "snake", "horse", "dog", "tiger"];   /* SMALL／DEFAULT 那六界（配额一字未动） */
    const quantile = (arr, p) => {
        const s = arr.slice().sort((a, b) => a - b);
        return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0;
    };
    /* 多源 BFS：源＝这一片图上真长得出的那一株株药草 */
    function nearest(map, zid, cycle) {
        const W2 = map.width, H = map.height, grid = map.grid;
        const layer = layerOf(map, zid, cycle);
        const dist = new Int32Array(W2 * H).fill(-1);
        const queue = [];
        layer.herbs.forEach((h) => {
            const i = h.y * W2 + h.x;
            if (M.WALKABLE[grid[i]]) { dist[i] = 0; queue.push(i); }
        });
        for (let head = 0; head < queue.length; head++) {
            const i = queue[head], x = i % W2, y = (i - x) / W2;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= W2 || ny >= H) return;
                const j = ny * W2 + nx;
                if (dist[j] !== -1 || !M.WALKABLE[grid[j]]) return;
                dist[j] = dist[i] + 1; queue.push(j);
            });
        }
        const vals = [];
        for (let i = 0; i < W2 * H; i++) if (dist[i] >= 0) vals.push(dist[i]);
        return vals;
    }
    const CYC = 8;
    const ruler = (zid) => {
        const all = [];
        for (let c = 0; c < CYC; c++) all.push(...nearest(M.generate(zid, c), zid, c));
        return quantile(all, 0.5);
    };
    const med = {};
    ZID.forEach((zid) => { med[zid] = ruler(zid); });
    ZID.forEach((zid) => {
        assert.ok(med[zid] <= 20, `${zid} 站任意一格走到最近一株中位 ${med[zid]} 步：这一界的药草等于不存在`);
    });
    const worstPlain = Math.max.apply(null, PLAIN.map((z) => med[z]));
    BIG.forEach((zid) => {
        assert.ok(med[zid] <= worstPlain,
            `${zid} 走到最近一株 ${med[zid]} 步，比常规界最远的 ${worstPlain} 步还远：抬档没抬到手上`);
    });
    /* 红证：整表按回一刀平 4（＝改之前那一族读法），终章与那五界必须同时越线。
       这一刀证明上面两条 assert 不是被现表喂出来的自证。 */
    const saved = Object.assign({}, TR.HERB_QUOTA);
    try {
        Object.keys(TR.HERB_QUOTA).forEach((k) => { TR.HERB_QUOTA[k] = 4; });
        assert.ok(ruler("dragon") > 20, "一刀平 4 之后辰龙仍在 20 步内：这条量的是别的东西");
        const back = Math.max.apply(null, BIG.map((z) => ruler(z)));
        assert.ok(back > worstPlain, `一刀平 4 之后宽界最差只剩 ${back} 步，没越出常规界那条线：相对判据空转`);
    } finally {
        Object.assign(TR.HERB_QUOTA, saved);
    }
});

test("配档表：每章最多一档、致命档只给灯火最足的群妖章", () => {
    const lethalChapters = [];
    ZID.forEach((zid) => {
        const key = TR.CHAPTER_TERRAIN[zid];
        const kind = TR.kindOf(zid);
        assert.ok(!key || TR.KINDS[key] === kind, `${zid} 的配置表和 KINDS 对不上`);
        if (TR.isLethal(kind)) lethalChapters.push(zid);
        /* 看不见却能要命的地方不该存在。旧口径拿「灯 < 10」当"看得清"——配点跟幅面放大之后
           盏数不再是能见度的代理（辰龙 10 盏摊 5130 格，比 8 盏摊 1320 格的午马暗三倍还多）。
           现在读的是每盏灯摊到的地面格数，上限钉在常规界自己那一档：DEFAULT 1320 ÷ 8 盏 = 165。
           现读全表过这条线的只有群妖两章（巳蛇·寅虎，各 132），其余界都在门里。 */
        const s = M.sizeOf(zid);
        const perLamp = (s.w * s.h) / M.budgetFor(zid).lamp;
        if (perLamp > 165) assert.ok(!TR.isLethal(kind),
            `${zid} 每盏灯摊 ${Math.round(perLamp)} 格却发了致命档：看不清又能要命的地段不许存在`);
    });
    assert.deepStrictEqual(lethalChapters, ["snake", "tiger"], "致命档的归属被改动（设计口径：只给灯火最足的两章）");
});

test("每一档都能被反制或被看见：泥泞不装驱瘴，草都能烧", () => {
    Object.keys(TR.KINDS).forEach((k) => {
        const kind = TR.KINDS[k];
        assert.strictEqual(kind.burnable, true, `${k} 不能焚——玩家手里得始终有清障的办法`);
        assert.ok(kind.speedMul !== 1 || kind.stepPercent, `${k} 两效全无，是个空档`);
        if (kind.lethal) assert.ok(kind.wardable, `${k} 能要命却不给驱瘴口子`);
    });
    assert.strictEqual(TR.KINDS.mire.wardable, false, "泥泞不该吃驱瘴：那是地的问题，不是身上的伤");
});

test("伤害只按 hpMax 百分比走，不吃章节系数", () => {
    const toxic = TR.KINDS.toxic, venom = TR.KINDS.venom;
    assert.strictEqual(TR.stepDamage(toxic, { hpMax: 100 }), 6);
    assert.strictEqual(TR.stepDamage(toxic, { hpMax: 1000 }), 60);
    assert.strictEqual(TR.stepDamage(toxic, { hpMax: 5000 }), 300);
    assert.strictEqual(TR.stepDamage(venom, { hpMax: 200 }), 16);
    assert.strictEqual(TR.stepDamage(venom, { hpMax: 1000 }), 80);
    assert.strictEqual(TR.stepDamage(venom, { hpMax: 1000 }, 0.3), 24, "抗瘴期里那一格只该疼三成");
    /* 🏃 奔跑过路费走的是同一个乘数口子，但方向相反：乘数闸门曾写作「只收 ≤1」，
       于是 ×1.5 被静默扔回 1——这条断言就是那道闸门的对拍，改回旧写法它必红 */
    assert.strictEqual(TR.stepDamage(toxic, { hpMax: 200 }, 1.5), 18, "奔跑的 ×1.5 没进得了乘数链：那一格照原价疼");
    assert.strictEqual(TR.stepDamage(toxic, { hpMax: 2000 }, 0.3 * 1.5), 54, "抗瘴与奔跑没叠在同一份乘数上（36→54）");
    assert.strictEqual(TR.stepDamage(venom, { hpMax: 1000 }, 9), 80, "越界的乘数该回到 1，不许把定价写成人质");
    assert.strictEqual(TR.stepDamage(TR.KINDS.mire, { hpMax: 1000 }), 0, "泥泞只减速，不许掉血");
    /* 怪的强弱靠 chapterScaleFor 追成长，地形靠百分比本来就跟成长走，再乘就是税 */
    const src = fs.readFileSync(path.join(__dirname, "../js/core/terrain.js"), "utf8");
    assert.ok(!/chapterScaleFor\s*\(/.test(src), "terrain.js 里出现了章节系数换算");
    /* 按秒的账已于 2026-09 整只拆除：穿一串 5 格只需 1.1 秒，奔跑时不足一秒，等于不收费 */
    assert.ok(!/dpsPercent|dpsDamage/.test(src), "terrain.js 里还留着按秒结算的机制：它会再次收到一个玩家根本不会付的账");
});

test("保底不致死：非致命档最低只掉到 1 点，致命档放行归零", () => {
    assert.strictEqual(TR.clampByKind(TR.KINDS.toxic, -37), 1);
    assert.strictEqual(TR.clampByKind(TR.KINDS.venom, -37), -37);
    assert.strictEqual(TR.clampByKind(null, -37), 1);
    assert.strictEqual(TR.stepDamage(TR.KINDS.toxic, { hpMax: 20 }), 1, "20 血 × 3% 会算出 0，保底那 1 点必须还在");
});

test("开战交接只借用战斗层已有的状态键（不给玩家发作弊票）", () => {
    const known = Object.keys(C.STATUS_INFO);
    Object.keys(TR.KINDS).forEach((k) => {
        const o = TR.battleOpening(TR.KINDS[k]);
        assert.ok(o && o.status, `${k} 缺少开战交接`);
        assert.ok(known.indexOf(o.status) !== -1, `${k} 交接了战斗层不认识的状态键 ${o.status}`);
        assert.strictEqual(typeof o.percent, "number");
        assert.ok(o.dur >= 1 && o.label, `${k} 的交接缺时长或名字`);
    });
    assert.strictEqual(TR.battleOpening(null), null);
});

test("HUD 读数：只报脚下这一格与驱瘴秒数，余额归放火按钮", () => {
    assert.strictEqual(TR.hudText(null, 0), "");
    assert.strictEqual(TR.hudText(TR.KINDS.toxic, 0), "☠️ 瘴草·每踏一格掉 6% 生命");
    assert.strictEqual(TR.hudText(TR.KINDS.mire, 15000), "🥾 泥泞·移速 ×0.2　🧤 驱瘴 15s");
    assert.strictEqual(TR.hudText(null, 900), "🧤 驱瘴 1s");
    assert.ok(!TR.hudText(TR.KINDS.venom, 0).includes("🔥"), "读数里不该再报放火余额（写两处必漏一处）");
});

/* =========================================================
 * 二、gamemap 接线：何时发生、如何收尾
 * ========================================================= */
test("每章挂上自己的地段层；没配档的章干干净净", () => {
    ZID.forEach((zid) => {
        const S = enterChapter(zid);
        const kind = TR.kindOf(zid);
        assert.strictEqual(S.terrain.zid, zid);
        assert.strictEqual(S.terrain.kind, kind, `${zid} 地段档挂错了`);
        if (kind) assert.ok(S.terrain.hazard.size > 0, `${zid} 配了地段却铺不出格子`);
        else assert.strictEqual(S.terrain.hazard.size, 0, `${zid} 无档却有地段格`);
    });
});

test("A 泥泞：踩在泥里移速只剩五分之一，出了泥地立刻恢复", () => {
    const S = enterChapter("ox");
    const i = hazardWithOpenRight(S);
    assert.ok(i != null, "这一界找不到'往右走得通'的泥格");
    const { x, y } = cellXY(i);

    standOn(S, x, y, { dir: "right" });
    const sx = S.player.x;
    frames(4);
    const slow = S.player.x - sx;

    standOn(S, x, y, { dir: "right" });
    S.terrain.hazard.delete(i);           // 同一格换成干净草格：几何与墙体完全一致
    const fx = S.player.x;
    frames(4);
    const fast = S.player.x - fx;

    assert.ok(fast > 6, "对照位没走开，量不到比值");
    const ratio = slow / fast;
    assert.ok(ratio > 0.17 && ratio < 0.24, `泥泞限速比 ${ratio.toFixed(3)}，应在 ×0.2 附近`);
});

test("B 瘴草：踩进新的一格扣 6%，在同一格里来回蹭不再扣", () => {
    const S = enterChapter("rabbit");
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    standOn(S, x, y, { dir: "right" });
    frames(1);
    assert.strictEqual(GAME.player.hp, 94, "踏进瘴草格没扣 6 点（100 血的 6%）");
    assert.ok(logs("瘴草").length, "第一次踩上却没解释规则");

    const hp = GAME.player.hp;
    frames(4);                             // 8.96px，仍在同一格内
    assert.strictEqual(GAME.player.hp, hp, "同一格内挪步又扣了一次（换格判定没生效）");
});

test("B 瘴草：扣血跟着 hpMax 走，且最低只到 1 点——它疼，但不负责把人走死", () => {
    const S = enterChapter("rabbit");
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);

    GAME.player.hpMax = 1000;
    GAME.player.hp = 1000;
    standOn(S, x, y, { dir: "right" });
    frames(1);
    assert.strictEqual(GAME.player.hp, 940, "1000 血踏一格该掉 60 点");

    GAME.player.hp = 2;
    standOn(S, x, y, { dir: "right" });
    frames(1);
    assert.strictEqual(GAME.player.hp, 1, "非致命地形把人踩到了 1 点以下");
    standOn(S, x, y, { dir: "right" });
    frames(1);
    assert.strictEqual(GAME.player.hp, 1, "已经在保底下还继续扣");
});

test("B 瘴草：站在干净的草格上不掉血（只认地段格）", () => {
    const S = enterChapter("rabbit");
    const hz = hazardList(S);
    let clean = null;
    for (let yy = 0; yy < M.MAP_H && !clean; yy++) {
        for (let xx = 0; xx < W && !clean; xx++) {
            const q = M.idx(xx, yy);
            if (S.map.grid[q] === T.PLANT && hz.indexOf(q) === -1) clean = { xx, yy };
        }
    }
    assert.ok(clean, "找不到一株干净的草");
    GAME.player.hp = 50;
    standOn(S, clean.xx, clean.yy, { dir: "right" });
    frames(3);
    assert.strictEqual(GAME.player.hp, 50, "干净草丛也在掉血");
});

test("C 毒沼：按步收账——踏进一格扣 8%，站着不动一分不蚀", () => {
    const S = enterChapter("snake");
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    GAME.player.hpMax = 200;
    GAME.player.hp = 200;

    standOn(S, x, y, { dir: "right" });
    frames(1);
    assert.strictEqual(GAME.player.hp, 184, "踏进毒沼没扣 8%（200 血＝16 点）");

    /* 按秒的账已于 2026-09 整只拆除：穿一串 5 格只需 1.1 秒、奔跑时不足一秒，
       等于对移动中的玩家不收费；反过来"站着不动才蚀"也不是玩家读得懂的规则 */
    standOn(S, x, y, { keys: false });
    frames(SEC * 3, 1000);
    assert.strictEqual(GAME.player.hp, 184, "站着不动还在掉血：账又回到按秒了");
});

test("C 毒沼：只认换格那一刀，同一格来回蹭与走出沼都不收", () => {
    const S = enterChapter("snake");
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    GAME.player.hpMax = 200;
    GAME.player.hp = 200;

    standOn(S, x, y, { dir: "right" });
    frames(1);
    assert.strictEqual(GAME.player.hp, 184);

    frames(4);                             // 8.96px，仍在同一格内
    assert.strictEqual(GAME.player.hp, 184, "同一格内挪步又收了一刀（按秒与按步双重收费的旧病）");

    S.terrain.hazard.clear();              // 脚下与前方都撤成干净格
    standOn(S, x, y, { dir: "right" });
    frames(6);
    assert.strictEqual(GAME.player.hp, 184, "离开毒沼还在掉血");
});

test("C 毒沼致死：一脚踏进去就能归零，走完整条战败账，一笔都不许少", () => {
    const S = enterChapter("snake");
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    GAME.player.hpMax = 200;
    GAME.player.hp = 3;
    S.fog.fill(1);                         // 先假造"本章早已探明"
    standOn(S, x, y, { dir: "right" });

    frames(1);

    assert.deepStrictEqual(defeatCalls, [null], "地形致死没走共用战败结算（root.applyDefeatPenalty）");
    assert.ok(logs("💀").length, "缺少致死日志");
    const toast = calls.find((c) => c.fn === "log" && c.opts && c.opts.toast);
    assert.ok(toast && toast.type === "danger", "致死必须弹 toast：这是玩家按了却没反应之外的'你被走死了'");
    assert.ok(GAME.player.hp > 0, "战败急救没把血回上来（hp 归零会卡死地图）");
    assert.strictEqual(S.player.x, S.lastSafe.x);
    assert.strictEqual(S.player.y, S.lastSafe.y);
    assert.ok(logs("视野归零").length, "缺少视野归零的说明");
    /* 本章灯盏数为 0 → 掩码就是脚下十字 5 格：全图 864 格重新漫回迷雾 */
    assert.ok(litCells(S.fog) > 0 && litCells(S.fog) <= 5, `视野归零后只剩安全点一圈，实际还亮 ${litCells(S.fog)} 格`);
    assert.ok(S.lockUntil > 0, "致死之后没有锁输入");
    assert.ok(saveCalls > 0, "惩罚不落盘就能靠刷新撤销");
});

test("C 驱瘴：压得住瘴草与毒沼，压不住泥泞", () => {
    const R = enterChapter("rabbit");
    const herb = R.ents.find((e) => e.kind === "herb");
    assert.ok(herb, "这一界没摆出药草");
    R.ents = [herb];
    R.player.x = herb.x + 20;
    R.player.y = herb.y;
    R.lockUntil = 0;
    frames(1);
    assert.ok(GameMap.terrainInfo().wardLeft > 0, "采药没给驱瘴");
    assert.ok(logs("驱瘴").length, "采药后没说明顺手给了驱瘴");

    const i = hazardList(R)[0];
    const { x, y } = cellXY(i);
    GAME.player.hpMax = 100;
    GAME.player.hp = 100;
    standOn(R, x, y, { dir: "right" });
    frames(1);
    assert.strictEqual(GAME.player.hp, 100, "驱瘴期间瘴草还在划人");

    const O = enterChapter("ox");          // 换章：驱瘴带不出本章（与照妖灯同一口径）
    assert.strictEqual(O.wardUntil, 0, "换章驱瘴没归零");
    const j = hazardWithOpenRight(O);
    const { x: mx, y: my } = cellXY(j);
    O.wardUntil = fakeTs + TR.WARD_MS;     // 直接给一份驱瘴：发放在上面的用例已验过
    standOn(O, mx, my, { dir: "right" });
    const sx = O.player.x;
    frames(4);
    assert.ok(O.player.x - sx < 8, "驱瘴期间泥泞该照旧打滑");
});

test("A 抗瘴：驱瘴一停就接手，地段伤害只吃三成，耗尽后照原价", () => {
    const S = pinClock(enterChapter("rabbit"));
    const herb = S.ents.find((e) => e.kind === "herb");
    assert.ok(herb, "这一界没摆出物产");
    S.ents = [herb];
    S.player.x = herb.x + 20;
    S.player.y = herb.y;
    S.lockUntil = 0;
    frames(1);
    assert.ok(GameMap.terrainInfo().resistLeft > 0, "采物产没给抗瘴");
    assert.ok(logs("抗瘴").length, "采物产后没说明抗瘴这第二档");
    assert.ok(S.wardUntil > fakeTs, "驱瘴与抗瘴该同时挂上（驱瘴挡在前面）");

    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    GAME.player.hpMax = 200;
    GAME.player.hp = 200;
    standOn(S, x, y, { dir: "right" });
    frames(1);
    assert.strictEqual(GAME.player.hp, 200, "驱瘴还开着，踏格不该掉血");

    S.wardUntil = 0;                       // 驱瘴先到期：抗瘴接手，只吃三成
    GAME.player.hp = 200;
    standOn(S, x, y, { dir: "right" });
    frames(1);
    assert.strictEqual(GAME.player.hp, 196, "抗瘴期间踏一格该只掉 200×6%×0.3＝4 点");

    S.resistUntil = fakeTs;                // 40 秒耗尽：回到原价
    GAME.player.hp = 200;
    standOn(S, x, y, { dir: "right" });
    frames(1);
    assert.strictEqual(GAME.player.hp, 188, "抗瘴到期后瘴草该照旧划 6%");

    enterChapter("ox");                    // 换章：抗瘴与驱瘴同样带不出本界
    assert.strictEqual(GameMap.state.resistUntil, 0, "换章抗瘴没归零");

    assert.deepStrictEqual(TR.battleOpening(TR.KINDS.toxic, TR.RESIST_MUL),
        { status: "poison", percent: 0.015, dur: 2, label: "瘴草" }, "抗瘴没折进开战带出的那份毒");
    assert.strictEqual(TR.battleOpening(TR.KINDS.toxic).percent, 0.05, "没有抗瘴时开战数值被改小了");
});

test("A 抗瘴管不着泥泞：照样打滑、照样不掉血", () => {
    const S = enterChapter("ox");
    const i = hazardWithOpenRight(S);
    assert.ok(i != null, "这一界找不到'往右走得通'的泥格");
    const { x, y } = cellXY(i);
    S.wardUntil = 0;
    S.resistUntil = performance.now() + TR.RESIST_MS * 2;
    const hp = GAME.player.hp;
    standOn(S, x, y, { dir: "right" });
    const sx = S.player.x;
    frames(4);
    assert.strictEqual(GAME.player.hp, hp, "抗瘴期间泥泞开始掉血了（它本来就只滑不疼）");
    assert.ok(S.player.x - sx < 8, "抗瘴把泥泞的打滑也治好了——那是地的毛病，不是身上的伤");
});

test("C 放火：只烧脚下半径内的地段格、永久生效，本章额度按毒量与草片分档", () => {
    const S = enterChapter("rabbit");
    const st = GAME.mapState.rabbit;
    assert.strictEqual(st.burns, 0);
    assert.deepStrictEqual(st.burned, []);
    /* 额度＝分档函数对本章图层的取值（烧之前的毒格数 + 毒片数）：读现成的 stat，别在测试里另抄阈值 */
    assert.strictEqual(liveQuota(), quotaOf(S.terrain.stat),
        "按钮上的把数和 terrain.burnQuota 算出来的不是一把尺");
    assert.ok(liveQuota() >= 1 && liveQuota() <= TR.BURN_QUOTA, "本章把数掉出了 1～封顶 的区间");

    const far = cleanCellFarFromHazard(S, TR.BURN_RADIUS);
    assert.ok(far != null, "找不到远离毒格的可走格");
    standOn(S, far % W, Math.floor(far / W), { keys: false });
    assert.strictEqual(GameMap.burnPatch(), false, "脚下没毒草也放出了火");
    assert.ok(logs("没有成片").length && calls.some((c) => c.fn === "log" && c.opts && c.opts.toast),
        "放火失败必须给 toast：按了没反应是最容易被当成 bug 的");

    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    standOn(S, x, y, { keys: false });
    const before = hazardList(S);
    const expect = before.filter((h) => {
        const c = cellXY(h);
        return Math.max(Math.abs(c.x - x), Math.abs(c.y - y)) <= TR.BURN_RADIUS;
    });
    assert.ok(expect.length >= 1);
    assert.strictEqual(GameMap.burnPatch(), true);
    assert.strictEqual(S.terrain.hazard.size, before.length - expect.length, "火烧多了或烧少了");
    expect.forEach((h) => assert.ok(st.burned.indexOf(h) !== -1, `${h} 没记进存档`));
    assert.strictEqual(st.burns, 1);
    assert.ok(saveCalls > 0, "放火不落盘");
    assert.ok(logs("🔥").length);

    GameMap.ensure(true);                   // 重进本界：烧过的格子不该再长出来
    expect.forEach((h) => assert.ok(!GameMap.state.terrain.hazard.has(h), `${h} 烧过又复活了`));

    /* 只烧毒格不烧药草：清障不该顺手把补给也清了 */
    const S2 = GameMap.state;
    const herbCell = S2.terrain.herbs.find((h) => st.burned.indexOf(h.i) !== -1);
    assert.strictEqual(herbCell, undefined, "放火把药草也烧了");
});

test("C 放火：额度用光后置灰而不是消失，多一把火都放不出来", () => {
    const S = enterChapter("rabbit");
    const st = GAME.mapState.rabbit;
    const quota = liveQuota();
    const cells = hazardList(S).map(cellXY);
    let fired = 0;
    for (const c of cells) {
        if (st.burns >= quota) break;
        standOn(S, c.x, c.y, { keys: false });
        /* 上一把火可能已把这一格连同半径内的邻格一起烧掉：脚下没成片时 burnPatch 自己会拒绝 */
        if (GameMap.burnPatch()) fired++;
    }
    assert.strictEqual(st.burns, quota, `全图毒格都走了一遍，只放出 ${fired} 把火（额度给不出去）`);
    assert.strictEqual(GameMap.terrainInfo().burnsLeft, 0);

    const last = cells[0];
    standOn(S, last.x, last.y, { keys: false });
    assert.strictEqual(GameMap.burnPatch(), false, `第 ${quota + 1} 把火烧得出来，额度就白设了`);
    assert.ok(logs("火种已用尽").length, "额度用光没说明");
    assert.ok(logs(`${quota} 把`).length, "拒绝文案没报出本章给几把火：玩家会以为还是三把");
    assert.ok(st.burns <= TR.BURN_QUOTA, "存档里的余额能超出封顶");

    /* 脏存档塞进更大的余额：读出来也要被夹回封顶 */
    st.burns = 99;
    GameMap.ensure(true);
    assert.strictEqual(GAME.mapState.rabbit.burns, TR.BURN_QUOTA, "余额没夹回封顶");
});

/* 老存档的余额是「每章三把」那个旧口径花出去的，重算出来的新额度可能只剩一把：
   这条迁移路上不许出现负数读数，也不许多出来的那几把火还能按。
   ⚠️ 界名不写死（原来钉的是辰龙，2026-10-02 图幅升到 COLOSS 后它那八片全部拿满三把：毒 94~135／片 4~5，
   前提当场失效）。这副局面是「额度 < 封顶」而非某一界，所以逐界现读、挑第一把额度低于封顶且脚下真有成片毒的；
   零毒的界（子鼠／午马／戌狗）会被 hazardList 空挡掉——它们造得出超额余额却走不到能烧的草跟前。 */
test("C 放火：旧口径烧出的超额余额，读出来是 0 而不是负数", () => {
    let zid = null, S = null;
    for (const z of ZID) {
        const cand = enterChapter(z);
        if (liveQuota() < TR.BURN_QUOTA && hazardList(cand).length) { zid = z; S = cand; break; }
    }
    assert.ok(zid, `十二界现读全部拿满 ${TR.BURN_QUOTA} 把或零毒，「旧余额超出新额度」这副局面再也造不出来——`
        + "要么分档退化成恒满额，要么无草可烧，两种都该另开用例，不许悄悄 skip 这条");
    const quota = liveQuota();
    GAME.mapState[zid].burns = TR.BURN_QUOTA;
    GameMap.updateHud(true);
    assert.strictEqual(GameMap.terrainInfo().burnsLeft, 0, "余额显示成了负数");
    assert.strictEqual(els["map-burn"].textContent, "🔥 放火 0");
    assert.strictEqual(els["map-burn"].disabled, true);
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    standOn(S, x, y, { keys: false });
    assert.strictEqual(GameMap.burnPatch(), false, `超出 ${quota} 把新额度的老余额还能继续放火`);
    assert.ok(logs("火种已用尽").length, "拒绝时没说明这一界只给几把");
});

test("C 放火：额度按「毒格数 + 毒片数」分档，且烧掉一把不会让自己降档", () => {
    /* 尺子一：0/25 一格毒 → 1 把，26~45 → 2 把，46 以上 → 封顶 3 把（片数给足时） */
    [[0, 1], [1, 1], [25, 1], [26, 2], [45, 2], [46, 3], [80, 3]].forEach(([n, want]) => {
        assert.strictEqual(TR.burnQuota(n, 9), want, `${n} 格毒该给 ${want} 把`);
    });
    /* 尺子二：额度点不到每一片草——申猴 #0 那种「两片毒 34 格」的图，按格数给两把就吃掉 97% */
    [[46, 4, 3], [46, 3, 2], [46, 2, 1], [80, 2, 1], [26, 2, 1], [26, 1, 1], [10, 1, 1]]
        .forEach(([n, p, want]) => {
            assert.strictEqual(TR.burnQuota(n, p), want, `${n} 格毒分 ${p} 片该给 ${want} 把`);
        });
    [null, undefined, NaN, -3, "26"].forEach((bad) => {
        assert.strictEqual(TR.burnQuota(bad, bad), 1, `${bad} 不该被当成一大片毒`);
    });

    const S = enterChapter("rabbit");
    const before = liveQuota();
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    standOn(S, x, y, { keys: false });
    assert.strictEqual(GameMap.burnPatch(), true);
    assert.ok(S.terrain.stat.hazard < S.terrain.stat.rawHazard, "烧完毒格数没变化，rawHazard 也就无从区分");
    assert.strictEqual(liveQuota(), before, "额度跟着剩下的毒一起滑：烧一把就少一档，第二把可能永远给不出去");
});

test("🌿 火种×枯枝：近树放火把外圈也烧开，仍占一把额度且本章只接一次", () => {
    const { S, center } = realDrywoodScene();
    const st = GAME.mapState[S.zid];
    const before = hazardList(S);
    const expected = before.filter((i) => {
        const c = cellXY(i);
        return Math.max(Math.abs(c.x - center.x), Math.abs(c.y - center.y)) <= TR.DRYWOOD_RADIUS;
    });
    const outer = expected.filter((i) => {
        const c = cellXY(i);
        return Math.max(Math.abs(c.x - center.x), Math.abs(c.y - center.y)) > TR.BURN_RADIUS;
    });
    assert.ok(outer.length > 0, "助燃局面没有真正多烧到外圈：测试会变成空转");
    standOn(S, center.x, center.y, { keys: false });
    GameMap.updateHud(true);
    assert.ok(els["map-burn"].title.includes(`脚下 ${TR.DRYWOOD_RADIUS} 格`), "按钮没有报出助燃后的真实半径");
    assert.strictEqual(GameMap.burnPatch(), true);
    assert.strictEqual(st.burns, 1, "助燃火没走本章额度");
    assert.strictEqual(st.opened.filter((id) => id === M.DRYWOOD_ID).length, 1, "枯枝没有只记一次");
    assert.deepStrictEqual(hazardList(S), before.filter((i) => !expected.includes(i)), "三格火少烧或多烧了");
    outer.forEach((i) => assert.ok(st.burned.includes(i), "外圈没写进永久烧痕"));
    assert.ok(logs("枯枝接上火").length, "消耗枯枝没有可见反馈");

    GameMap.ensure(true);
    const again = GameMap.state;
    again.terrain.hazard = new Set([M.idx(center.x + 2, center.y), M.idx(center.x + 3, center.y)]);
    standOn(again, center.x, center.y, { keys: false });
    GameMap.updateHud(true);
    assert.ok(!els["map-burn"].title.includes("枯枝"), "本章已用过的枯枝又在按钮上生效");
    assert.strictEqual(GameMap.burnPatch(), true);
    assert.strictEqual(GAME.mapState[S.zid].opened.filter((id) => id === M.DRYWOOD_ID).length, 1, "同一簇枯枝被重复消耗");
    assert.strictEqual(hazardList(again).length, 1, "第二次仍按三格烧：一次性助燃失效");
    assert.strictEqual(GAME.mapState[S.zid].burns, 2, "第二次放火没继续占额度");
});

test("🌿 火种×枯枝：只烧到内圈时不空耗，免费天火也遵守同一助燃结算", () => {
    const { S, center } = realDrywoodScene();
    const st = GAME.mapState[S.zid];
    S.terrain.hazard = new Set([M.idx(center.x, center.y)]);
    standOn(S, center.x, center.y, { keys: false });
    assert.strictEqual(GameMap.burnPatch(), true);
    assert.ok(!st.opened.includes(M.DRYWOOD_ID), "没有多烧到外圈却把枯枝用了");
    assert.strictEqual(S.smokes[0].r, TR.BURN_RADIUS, "没有外圈收益却放大了烟");

    const litScene = realDrywoodScene();
    const litSt = GAME.mapState[litScene.zid];
    const burnsBefore = litSt.burns;
    standOn(litScene.S, litScene.center.x, litScene.center.y, { keys: false });
    assert.strictEqual(GameMap.burnPatch({ free: true }), true);
    assert.strictEqual(litSt.burns, burnsBefore, "免费天火反而扣了本章火种");
    assert.ok(litSt.opened.includes(M.DRYWOOD_ID), "免费天火没有接上枯枝");
    assert.ok(litScene.S.smokes[0].r >= TR.DRYWOOD_RADIUS, "免费天火仍按普通半径结算");
});

test("🏮 烟雾×照妖灯：新烟按生成时口径加宽加时，灯不消耗也不回溯旧烟", () => {
    const S = enterChapter("rabbit");
    const st = GAME.mapState.rabbit;
    st.opened.push(M.DRYWOOD_ID);
    st.inv.lamp = 2;
    const i = hazardList(S)[0], c = cellXY(i);
    standOn(S, c.x, c.y, { keys: false });
    assert.strictEqual(GameMap.burnPatch(), true);
    const first = S.smokes[0];
    assert.strictEqual(first.r, 3, "普通火烟 2 格，持灯新烟应扩到 3 格");
    assert.strictEqual(first.ms, 20000, "普通烟 15 秒，持灯新烟应留 20 秒");
    assert.strictEqual(first.lit, true);
    assert.strictEqual(st.inv.lamp, 2, "灯烟把照妖灯本身消耗了");

    st.inv.lamp = 0;
    const snapshot = JSON.stringify(first);
    S.lockUntil = 0;
    frames(1);
    assert.strictEqual(JSON.stringify(first), snapshot, "灯被扣走后已生成的烟跟着缩水或变色");
    first.t0 = performance.now() - first.ms - 1;
    frames(1);
    assert.strictEqual(S.smokes.length, 0, "加时烟没有按自己的 20 秒到期");
    assert.ok(!("smokes" in st), "临时烟混进了永久存档");
});

test("🏮 烟雾×照妖灯：多团烟各用自己的时效，四团上限不变", () => {
    const S = enterChapter("rabbit"), st = GAME.mapState.rabbit;
    st.opened.push(M.DRYWOOD_ID);
    const cells = hazardList(S).map(cellXY);
    for (let n = 0; n < 5; n++) {
        const c = cells[n];
        assert.ok(c, "本章凑不出五处可烧草");
        S.lockUntil = 0;
        standOn(S, c.x, c.y, { keys: false });
        S.terrain.hazard = new Set([M.idx(c.x, c.y)]);
        st.inv.lamp = n % 2;
        assert.strictEqual(GameMap.burnPatch({ free: true }), true);
    }
    assert.strictEqual(S.smokes.length, 4, "烟团上限被加成打破");
    assert.ok(S.smokes.some((k) => k.lit && k.r === 3) && S.smokes.some((k) => !k.lit && k.r === 2),
        "多团烟没有各自记住灯色与半径");
    const oldest = S.smokes[0];
    oldest.t0 = performance.now() - oldest.ms - 1;
    frames(1);
    assert.ok(!S.smokes.includes(oldest), "先到期的烟没被摘掉");
    assert.strictEqual(S.smokes.length, 3, "一团过期误删了别的烟");
});

test("E 物产是实体：采的是本界之物、走近自动采、采一株少一株、重进本界不再出现", () => {
    const pr = M.produceOf("rabbit");
    assert.notStrictEqual(pr.emoji, "🌿", "卯兔界该有本界之物，不该回落到通用药草");
    const S = enterChapter("rabbit");
    const herbs = S.ents.filter((e) => e.kind === "herb");
    assert.strictEqual(herbs.length, S.terrain.herbs.length, "图层里的物产没摆上地图");
    assert.ok(herbs.length > 0, "物产一格都没摆出来");
    herbs.forEach((e) => {
        assert.strictEqual(e.emoji, pr.emoji, "图上的采集物没用本界物产的脸");
        assert.strictEqual(e.label, pr.name, "采集物的名字没用本界物产的名");
        assert.ok(e.reward.healPercent > 0, "物产不回血就等于装饰");
    });

    const one = herbs[0];
    S.ents = [one];
    S.player.x = one.x + 20;
    S.player.y = one.y;
    S.lockUntil = 0;
    const hp = GAME.player.hp;
    frames(1);
    assert.ok(logs(pr.name).length, "采物产没有反馈");
    assert.ok(!S.ents.includes(one), "采完还站在图上");
    assert.ok(GAME.mapState.rabbit.opened.includes(one.id), "采过的物产没进存档");
    assert.ok(calls.some((c) => c.fn === "reward" && c.r.healPercent === TR.HERB_HEAL_PERCENT), "回血没按卡面走");

    GameMap.ensure(true);
    assert.ok(!GameMap.state.ents.some((e) => e.id === one.id), "重进本界物产又长回来了");
    assert.ok(GAME.player.hp >= hp, "血量结算被地形链改坏了");
});

/* 🌾 灰肥（2026-10-26）：清障之后的药草更补——方向是从「火烧掉药草」翻过来的。
   那条空间代价实测是空转（药草与毒格本就不叠，72 张图避草损 0 株），所以改成奖励：
   灰的厚度只读本界既有的 st.burned，回血仍走 applyItemReward 同一条口。
   四个端点各钉一刀：没烧不加、烧了才加、换界不串、封顶封死。 */
test("C 灰肥：烧过的格养肥本界此后的药草，换界不串、封顶封死", () => {
    /* 纯函数边界：0 / 负数 / 非数一律 0；每格一份；到顶就停 */
    [0, null, undefined, NaN, -3, "6"].forEach((bad) => {
        assert.strictEqual(TR.ashHealBonus(bad), 0, `${bad} 不该换来灰肥`);
    });
    assert.strictEqual(TR.ashHealBonus(1), TR.ASH_HEAL_PER_CELL);
    assert.strictEqual(TR.ashHealBonus(2), TR.ASH_HEAL_PER_CELL * 2, "灰肥不是线性按格加");
    assert.strictEqual(TR.ashHealBonus(Math.ceil(TR.ASH_HEAL_CAP / TR.ASH_HEAL_PER_CELL)), TR.ASH_HEAL_CAP);
    assert.strictEqual(TR.ashHealBonus(999), TR.ASH_HEAL_CAP, "灰肥没有封顶：老档里的 burned 能叠出天价回血");

    const pick = (S) => {
        const herb = S.ents.find((e) => e.kind === "herb");
        assert.ok(herb, "这一界没摆出药草");
        S.ents = [herb];
        S.player.x = herb.x + 20;
        S.player.y = herb.y;
        S.lockUntil = 0;
        calls.length = 0;
        frames(1);
        const got = calls.find((c) => c.fn === "reward");
        assert.ok(got, "采物产没走 applyItemReward");
        return got.r.healPercent;
    };

    const S = enterChapter("rabbit");
    const st = GAME.mapState.rabbit;
    assert.strictEqual(pick(S), TR.HERB_HEAL_PERCENT, "一撮灰都没有，药草就不按基础值回血了");

    const i = hazardList(S)[0];
    const c = cellXY(i);
    standOn(S, c.x, c.y, { keys: false });
    assert.strictEqual(GameMap.burnPatch(), true, "第一把火都放不出来");
    const burned = st.burned.length;
    assert.ok(burned > 0, "烧完一把，burned 还是空的");
    assert.ok(logs("灰肥").length, "头一把火没教灰肥：这条规则等于藏在存档里");
    assert.ok(logs("余烟").length, "灰肥那句把烟那一句挤掉了");

    /* standOn 按约定清空了实体：重建一次把没采的药草摆回来（烧过的格照旧不复生），再从灰地里采一株 */
    GameMap.ensure(true);
    const hp = pick(S);
    assert.strictEqual(hp, TR.HERB_HEAL_PERCENT + TR.ashHealBonus(burned),
        `烧过 ${burned} 格，采药该回基础 ${TR.HERB_HEAL_PERCENT} + 灰肥 ${TR.ashHealBonus(burned)}`);
    assert.ok(hp > TR.HERB_HEAL_PERCENT, "烧了地，药草一点没变补");
    assert.ok(logs("灰肥").length, "采药没说这一株补的那口灰肥从哪来");
    assert.ok(logs(`${burned} 格`).length, "采药没报出这一界的灰有多厚");

    /* 灰是这一界的地账，带不出界 */
    const O = enterChapter("ox");
    assert.strictEqual(pick(O), TR.HERB_HEAL_PERCENT, "上一界的灰养到了这一界的药草");

    /* 灰肥是读出来的，不是写进去的：老档里 burned 有数就照读，不另开字段也不必迁移 */
    const R2 = enterChapter("rabbit");
    GAME.mapState.rabbit.burned = [1, 2, 3, 4];
    GameMap.ensure(true);
    assert.strictEqual(pick(R2), TR.HERB_HEAL_PERCENT + TR.ashHealBonus(4),
        "存档里的 burned 读不进采药结算：灰肥只在本次会话里活着");
});

test("E 十二生肖各有本界物产：名字、脸、量词、辨识要点齐备且互不重复", () => {
    const seen = new Map();
    ZID.forEach((zid) => {
        const p = M.produceOf(zid);
        assert.ok(M.PRODUCE[zid], zid + " 没有登记本界物产，回退到通用药草了");
        ["name", "emoji", "unit", "hint"].forEach((k) => {
            assert.ok(p[k] && String(p[k]).trim(), zid + " 的物产缺 " + k + "，村民台词会拼出 undefined");
        });
        if (seen.has(p.emoji)) assert.fail(p.emoji + " 被 " + seen.get(p.emoji) + " 与 " + zid + " 同时占用");
        seen.set(p.emoji, zid);
    });
});

test("D 开战把手上的地翻译成战斗状态：状态键与数值原样交接", () => {
    const S = enterChapter("ox");
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    standOn(S, x, y, { keys: false, ents: [probeEnemy(S, x, y)] });
    frames(1);
    const battle = lastBattle();
    assert.ok(battle, "接触没开战");
    assert.deepStrictEqual(battle.ctx.terrain, TR.battleOpening(TR.KINDS.mire),
        "泥泞的交接不对（减速的账要带进战场，不然绕路与踩泥没区别）");
    assert.strictEqual(battle.ctx.terrain.status, "dodgeDown");
});

test("D 干净格不开战交接；驱瘴期间瘴性不外带，泥泞照带", () => {
    const S = enterChapter("rabbit");
    const far = cleanCellFarFromHazard(S, TR.BURN_RADIUS);
    assert.ok(far != null, "找不到远离毒格的可走格");
    const { x, y } = cellXY(far);
    standOn(S, x, y, { keys: false, ents: [probeEnemy(S, x, y, "probe_clean")] });
    frames(1);
    assert.strictEqual(lastBattle().ctx.terrain, null, "干净的地上开战却带了状态");

    const i = hazardList(S)[0];
    const c = cellXY(i);
    standOn(S, c.x, c.y, { keys: false, ents: [probeEnemy(S, c.x, c.y, "probe_toxic")] });
    S.wardUntil = fakeTs + TR.WARD_MS;
    frames(1);
    const wardBattle = lastBattle();
    assert.ok(wardBattle, "驱瘴期间该照常开战，只是不带宽容");
    assert.strictEqual(wardBattle.ctx.terrain, null, "驱瘴说了瘴气伤不了你，转头又补一刀");

    const O = enterChapter("ox");
    const j = hazardList(O)[0];
    const m = cellXY(j);
    standOn(O, m.x, m.y, { keys: false, ents: [probeEnemy(O, m.x, m.y, "probe_mire")] });
    O.wardUntil = fakeTs + TR.WARD_MS;      // 泥泞不吃驱瘴：照带
    frames(1);
    assert.deepStrictEqual(lastBattle().ctx.terrain, TR.battleOpening(TR.KINDS.mire));
    assert.strictEqual(O.player.x, cx(m.x));   /* 确认这位确实站在泥格里，交接的不是隔壁的干净草 */
    assert.strictEqual(TR.kindAt(O.terrain, M.idx(m.x, m.y)), TR.KINDS.mire);
});

test("地形排在接触判定之前：被毒沼放倒的那一帧不该顺手拉一只怪进来", () => {
    const S = enterChapter("snake");
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    GAME.player.hpMax = 200;
    GAME.player.hp = 3;
    /* 同一帧里两件事同时发生：踏进这一格（致死）＋ 怪已在判定圈内。顺序错了就会双线开战 */
    const enemy = probeEnemy(S, x, y);
    standOn(S, x, y, { dir: "right", ents: [enemy] });
    S.lockUntil = 0;
    frames(1);
    assert.deepStrictEqual(defeatCalls, [null], "毒沼没结算致死");
    assert.ok(!calls.some((c) => c.fn === "battle"), "已经输掉的一格里又把怪拖进了战斗");

    /* 对照组：同一格同一站位，血量满则照常开战——证明刚才那颗怪确实在判定圈内 */
    calls.length = 0;
    defeatCalls.length = 0;
    GAME.player.hp = 200;
    standOn(S, x, y, { dir: "right", ents: [enemy] });
    frames(1);
    assert.ok(calls.some((c) => c.fn === "battle"), "对照组没能开战，前面那句「没开战」就不成立");
});

test("换章 / 重开：地段层与运行时计数一起清零", () => {
    const S = enterChapter("rabbit");
    const i = hazardList(S)[0];
    standOn(S, i % W, Math.floor(i / W), { keys: false });
    GameMap.burnPatch();
    S.wardUntil = fakeTs + 99999;
    assert.strictEqual(GameMap.terrainInfo().burnsLeft, quotaOf(S.terrain.stat) - 1,
        "烧了一把就少一档：额度读的是剩下的毒，不是这一界原本的毒");

    const S2 = enterChapter("ox");          // 换界：火种、烧痕、驱瘴各归各章
    assert.strictEqual(S2.terrain.kind, TR.KINDS.mire);
    assert.strictEqual(S2.wardUntil, 0);
    assert.strictEqual(GameMap.terrainInfo().burnsLeft, quotaOf(S2.terrain.stat),
        "换界后的余额不是本章那份额度");
    assert.strictEqual(GAME.mapState.ox.burns, 0, "上一章的火种串到这一界了");
    assert.deepStrictEqual(GAME.mapState.ox.burned, []);
    assert.ok(GAME.mapState.rabbit.burned.length > 0, "上一章的烧痕被串改");

    GameMap.resetAll(true);
    assert.strictEqual(GameMap.state.terrain, null);
    assert.strictEqual(GameMap.state.lastTile, -1);
    assert.strictEqual(GameMap.state.wardUntil, 0);
    assert.strictEqual(GameMap.state.resistUntil, 0);
    assert.strictEqual(GameMap.state.swiftUntil, 0);
    assert.strictEqual(GameMap.state.swiftMul, 1);
    /* 秒账的余数计数器随秒账一起拆了：留着它就等于留着一条没人付的账 */
    assert.ok(!/venomAt/.test(fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8")),
        "gamemap.js 里还留着 venomAt：按秒的机制没拆干净");
});

test("HUD：地段读数跟着脚下走，放火按钮只在能烧的界出现、烧光置灰", () => {
    const rat = enterChapter("rat");
    GameMap.updateHud(true);
    /* 🌊 潮位那一行也住在这格里，而且是有活水就常驻（潮是一本界内的钟，不跟着脚下走）。
       所以这一条的判据从「整格不许露」收窄成「地段那三档读数不许露」——拿整格当尺子会把潮信一并判死。
       先把 🌊 那一段摘掉再看余下的是不是空，不靠拼接次序（哪天潮位挪到段尾也一样量得到）。 */
    const rawRat = els["map-terrain"].textContent;
    const terrRat = rawRat.split("　").filter((s) => !s.startsWith("🌊 ")).join("　");
    assert.strictEqual(terrRat, "",
        `鼠章脚下没地段，地形格却露了地段读数（「${rawRat}」）——读数不跟着脚下走就是假账`);
    assert.ok(els["map-burn"].classList.contains("d-none"), "没地段可烧的章不该挂放火按钮");

    const S = enterChapter("rabbit");
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    standOn(S, x, y, { keys: false });
    GameMap.updateHud(true);
    assert.ok(els["map-terrain"].textContent.includes("瘴草"), "脚下是瘴草，读数没跟上");
    assert.ok(!els["map-burn"].classList.contains("d-none"));
    assert.strictEqual(els["map-burn"].disabled, false);
    assert.strictEqual(els["map-burn"].textContent, "🔥 放火 " + liveQuota(),
        "按钮没报出本章那份额度：玩家会以为每章都是三把");

    GAME.mapState.rabbit.burns = liveQuota();
    GameMap.updateHud(true);
    assert.strictEqual(els["map-burn"].disabled, true, "余额烧光该置灰而不是消失");
    assert.ok(!els["map-burn"].classList.contains("d-none"));
    assert.strictEqual(els["map-burn"].textContent, "🔥 放火 0");

    standOn(S, x, y, { dir: "right" });     // 踩下去扣血，读数与血条必须同源
    frames(1);
    GameMap.updateHud(true);
    assert.ok(els["map-terrain"].textContent.includes("☠️"));
});

test("地图渲染把地段画在草格上：小地图配色也换档", () => {
    const S = enterChapter("snake");
    GameMap.setFogEnabled(false);
    const ctx = els["map-canvas"].getContext("2d");
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    standOn(S, x, y, { keys: false });
    ctx.draws.length = 0;
    frames(1);
    assert.ok(ctx.draws.some((d) => d.text === "🦠"), "毒沼格没有角标，玩家看不出脚下是什么");
});

/* =========================================================
 * 三、跨文件静态护栏：加载顺序、DOM 接线、存档白名单
 * ========================================================= */
const HTML = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const read = (p) => fs.readFileSync(path.join(__dirname, "../" + p), "utf8");

test("脚本挂载顺序：terrain 必须夹在 mapdata 与 gamemap 之间", () => {
    const at = (src) => HTML.indexOf(`src="${src}`);
    const m = at("js/map/mapdata.js"), t = at("js/core/terrain.js"), g = at("js/map/gamemap.js");
    assert.ok(m > -1 && t > -1 && g > -1, "三个脚本没全挂上");
    assert.ok(m < t && t < g, "terrain.js 读 GameMapData 在 IIFE 期，顺序错了就是 undefined");
});

test("G 地段看得见：底色不淡于 55%、每档带亮色描边令牌，画面上确有描线/脚框/呼吸", () => {
    Object.keys(TR.KINDS).forEach((key) => {
        const k = TR.KINDS[key];
        assert.match(k.mark, /^#[0-9a-f]{6}$/i, key + " 缺 mark 亮色令牌：只有淡底色就等于埋在草纹里");
        const a = Number(k.tint.match(/([\d.]+)\)$/)[1]);
        assert.ok(a >= 0.55, key + " 的底色透明度只剩 " + a + "，草贴花一盖就看不出了");
    });
    const gm = read("js/map/gamemap.js");
    assert.match(gm, /ctx\.fillStyle = hk\.mark;/, "毒格边界没描亮线：成片毒沼看不出到哪为止");
    assert.match(gm, /ctx\.strokeStyle = uhk\.mark;/, "脚下那一格没有亮框，读数就成了悬空的一句话");
    assert.match(gm, /hk\.lethal \? 0\.72 \+ 0\.28 \* Math\.sin/, "致命档的角标没有呼吸，和只会减速的泥地长得一样");
});

test("HUD 接线：地段读数与放火按钮都在 DOM 里，按钮由 ui.js 转发", () => {
    assert.ok(/id="map-terrain"/.test(HTML), "缺少 #map-terrain");
    assert.ok(/id="map-burn"/.test(HTML), "缺少 #map-burn");
    const ui = read("js/ui.js");
    assert.match(ui, /\$\("#map-burn"\)\.on\("click"[\s\S]{0,80}burnPatch\(\)/);
    const map = read("js/map/gamemap.js");
    assert.match(map, /getElementById\("map-terrain"\)/);
    assert.match(map, /getElementById\("map-burn"\)/);
});

test("放火余额只在按钮上出现一次，HUD 读数不重复报", () => {
    const map = read("js/map/gamemap.js");
    const btn = map.match(/const burnBtn[\s\S]*?\n        \}/);
    assert.ok(btn, "找不到放火按钮那段");
    assert.ok(/textContent = "🔥 放火 " \+ left/.test(btn[0]));
    const terr = read("js/core/terrain.js");
    assert.ok(!/🔥/.test(terr.match(/function hudText[\s\S]*?\n    \}/)[0]), "hudText 里又写了余额");
});

/* 额度的两把尺都必须是「烧之前」的数字：改成 stat.hazard 之后，毒多的章照样测得绿，
   但玩家烧掉第一把就掉一档、第二把可能永远发不出去；漏传片数则退回只数格数，
   两片毒的章又会拿到两把火。两种退化都只能静态钉住。 */
test("分档读的是 rawHazard + patches：额度不滑档、也不漏掉片数这把尺", () => {
    const map = read("js/map/gamemap.js");
    const fn = map.match(/function burnQuota\(\)[\s\S]*?\n    \}/);
    assert.ok(fn, "找不到 gamemap 里折算额度那段");
    assert.match(fn[0], /stat\.rawHazard/, "额度改读烧完剩下的毒了：放一把火就降一档");
    assert.match(fn[0], /stat\.patches/, "额度没拿毒片数当第二把尺：毒挤成两片的章会被一把火烧穿");
    assert.doesNotMatch(fn[0], /stat\.hazard\b/, "同一处既读 rawHazard 又读 hazard：尺子混用了");
    assert.match(map, /TR\.burnQuota\(/, "gamemap 没走 terrain 的分档函数：额度又变成写死的了");
    const tr = read("js/core/terrain.js");
    const stat = tr.match(/stat:\s*\{[\s\S]{0,240}\}/);
    assert.ok(stat && /\bpatches\b/.test(stat[0]),
        "terrain 没把毒片数写进返回的 stat：gamemap 那第二把尺读的是 undefined");
});

test("存档白名单收下了烧痕与火种：不在名单里的字段读档即蒸发", () => {
    const save = read("js/save.js");
    const fn = save.match(/function sanitizeMapState[\s\S]*?\n    \}/);
    assert.ok(fn, "找不到 sanitizeMapState");
    assert.ok(/\bburned\b/.test(fn[0]), "burned 没进白名单");
    assert.ok(/\bburns\b/.test(fn[0]), "burns 没进白名单");
    assert.match(fn[0], /Number\.isInteger\(v\) && v >= 0 && v < fogCells/, "烧痕格号没做范围消毒（脏存档能写穿图层）");
});

test("战败那条链是共用的：地形致死走 battle.js 的同一份结算", () => {
    const battle = read("js/core/battle.js");
    assert.ok(/function applyDefeatPenalty\(enemyId\)/.test(battle), "applyDefeatPenalty 没抽成独立函数");
    const end = battle.match(/function endBattle[\s\S]*?\n    \}/);
    assert.ok(end && /applyDefeatPenalty\(/.test(end[0]), "endBattle 没复用同一份结算（两套战败的起点）");
    assert.ok(/applyDefeatPenalty\n/.test(battle) || /, applyDefeatPenalty/.test(battle),
        "applyDefeatPenalty 没导出：gamemap 里的 root.applyDefeatPenalty 会静默失效");
});

test("地形开场状态排在符咒清空之后：否则一开局就被 onBattleStart 抹掉", () => {
    const battle = read("js/core/battle.js");
    const wipe = battle.indexOf("GameTalisman.onBattleStart()");
    const hand = battle.indexOf("opts.terrain && opts.terrain.status");
    assert.ok(wipe > -1 && hand > -1, "符咒清空或地形交接找不到");
    assert.ok(hand > wipe, "地形状态排在符咒之前，会被当场清掉");
    /* 锚在「beginMapBattle 里那一次 startBattleWithEnemy 调用」上，不锚字符距离：
       opts 再加一个转传字段（如 doorGuard）就会顶爆定长窗口，而这条要管的是地形交接有没有断 */
    assert.ok(/function beginMapBattle[\s\S]*?startBattleWithEnemy\([\s\S]*?terrain: ctx && ctx\.terrain/.test(battle), "beginMapBattle 没把地形转进 opts");
});

test("🏹 地形定先手：两处遭遇入口都递票，战斗层只认这一枚", () => {
    const map = read("js/map/gamemap.js");
    const battle = read("js/core/battle.js");
    const sites = (map.match(/firstStrike: firstStrikeTicket\(\)/g) || []).length;
    assert.strictEqual(sites, 2, `遭遇入口只递了 ${sites} 处先手票：普通遭遇与 🕸️ 伏击都得看脚下那一格`);
    assert.match(map, /function firstStrikeTicket\(\)[\s\S]*?openNeighborsAt\(S\.map\.grid/,
        "先手票没读脚下这一格的四邻");
    assert.match(map, /<= 1;/, "门槛不是「可走四邻 ≤1」（退无可退）");
    assert.match(battle, /firstStrike: !!\(ctx && ctx\.firstStrike\)/, "beginMapBattle 没把先手票转进 opts");
    const start = battle.match(/function startBattleWithEnemy[\s\S]*?GAME\.hand = drawN\(initialDraw\)/);
    assert.ok(start, "找不到开局摸牌那一段");
    assert.match(start[0], /opts\.firstStrike \? 1 : 0/, "开局没认这枚票");
    assert.match(start[0], /if \(firstStrike\) GAME\.handMax \+= firstStrike;/, "先手只加摸牌数不抬上限：Lv1~2 摸满 4 张时是一句空话");
    assert.match(start[0], /\+ stake \+ firstStrike/, "起手张数没把先手算进去");
    assert.ok(/抢在它抬手之前/.test(battle), "先手这一手没在日志里说出口");
    /* 它只动起手，不许碰任何伤害线 */
    assert.ok(!/firstStrike[\s\S]{0,80}damage/i.test(battle), "先手票伸进了伤害结算：它只许改起手张数");
});

test("地图循环里的顺序：地形先于接触判定，限速只作用于玩家位移", () => {
    const map = read("js/map/gamemap.js");
    /* 地段的账挂在「换格」上：所以结算就发生在位移之后、同一帧内，致死要挡住接触判定 */
    assert.match(map, /if \(onEnterTile\(ti, ts\)\) return true;/, "踏进新格没结算地段，或结算了却没把致死上报");
    assert.match(map, /if \(!killed\) checkContacts\(ts\);/);
    assert.match(map, /const g = S\.map\.grid, d = PLAYER_SPEED \* boost \* mul \* dt;/);
    assert.match(map, /const boost = \(swift \? S\.swiftMul : \(run \? RUN_MULT : 1\)\) \* \(isTired\(\) \? M\.STAM_TIRED_SPEED : 1\);/,
        "轻身与跑鞋的加速叠乘了（两者只能取一个），或力竭那层惩罚没乘在最外面");
    assert.match(map, /terrain: terrainCarry\(ts\)/);
    assert.match(map, /collapseToSafe\(pend\.safeX, pend\.safeY\)/, "战斗战败没走共用的回位");
    assert.ok(!/function stepTerrain/.test(map), "按秒结算的那只手没拆干净：它会和按步的账并存成双重收费");
});

test("音效另起一个名字：burn 已被战斗的燃烧状态占着", () => {
    const sfx = read("js/sfx.js");
    assert.match(sfx, /ignite:\s+function\s*\(\)/);
    assert.match(sfx, /ignite:\s*"ignite"/);
    assert.ok(!/DIRECT[\s\S]{0,300}burn: "ignite"/.test(sfx), "别把燃烧的音效改道");
});

test("帮助文案交代了地段，且没有推翻'障碍不给数值'的旧口径", () => {
    assert.match(HTML, /🌿 地段/);
    assert.match(HTML, /只挡走位/);
    assert.match(HTML, /不给任何攻防数值/);
    ["泥泞", "瘴草", "毒沼", "放火", "按毒量", "物产", "抗瘴"].forEach((w) => assert.ok(HTML.includes(w), `文案缺了「${w}」`));
    /* 旧名彻底退场：泥泞也烧得动，叫「焚瘴」是名字比实现窄 */
    assert.ok(!HTML.includes("焚瘴"), "页面上还挂着「焚瘴」这个旧名");
});

/* 玩家可见的株数不止一处（本界地志报物产名、帮助条报株数）：改了表不改这句就红。
   这里一个死值都不写——四个数全从 HERB_QUOTA 现拼，与 🏮／🎁／🐾 那三条件数文案同族。 */
test("🌿 帮助里那句物产株数跟着配额表走：改了表不改文案就红", () => {
    const Q = TR.HERB_QUOTA;
    /* 前置断言：文案点名的那四组必须还站在被点名那一格上，否则逐字对撞测的是别的东西 */
    assert.strictEqual(Q.SMALL, Q.DEFAULT, "文案把「常规界与教学界」并成一句，表已经分家了");
    const wide = ZID.filter((z) => M.CHAPTER_SIZE[z] === "WIDE");
    const gate = ZID.filter((z) => M.CHAPTER_SIZE[z] === "GATE");
    assert.ok(wide.length && gate.length, "宽档／障带档里没有登记的界了，那两半句以偏概全");
    assert.strictEqual(new Set(wide.map((z) => TR.herbQuota(z))).size, 1, "宽档内部株数不一致，「比默认宽一档的界 N 株」以偏概全");
    assert.strictEqual(new Set(gate.map((z) => TR.herbQuota(z))).size, 1, "障带档内部株数不一致，同上");
    assert.strictEqual(M.CHAPTER_SIZE.dragon, "COLOSS", "文案单独点名的「终章」那一档，辰龙已不在 COLOSS");
    assert.ok(HTML.includes(`（常规界与教学界 ${Q.SMALL} 株、比默认宽一档的界 ${Q.WIDE} 株、再宽一档的障带界 ${Q.GATE} 株、终章 ${Q.COLOSS} 株）`),
        `帮助那句株数与表不同（表里 ${Q.SMALL}／${Q.WIDE}／${Q.GATE}／${Q.COLOSS}）`);
});

/* ---------- 🧺 本界风物：每章一枚的一次性道具 ---------- */
test("🧺 风物五只手各落到自己的账上：轻身拔泥不叠乘、天火不占额度、开眼推雾、雄黄酒免账、回补走奖励件", () => {
    /* 拾起脚下那枚风物：走真实的 checkContacts，不直接调 pickItem */
    const take = (S, p) => {
        assert.ok(p, S.zid + " 场上没有本界风物");
        p.x = S.player.x + 20; p.y = S.player.y;
        S.ents = [p]; S.lockUntil = 0;
        frames(2);
        assert.ok(!S.ents.some((e) => e.id === "prop"), "风物没被拾走");
        return p;
    };

    /* 轻身（ox 泥泞）：同一条泥泞走廊，拾取前后各量 20 帧的位移。
       风物先摘出来存着——量速度要把场上实体清空，量完再放回脚下 */
    const S1 = enterChapter("ox");
    const prop1 = S1.ents.find((e) => e.item === "prop");
    const mire = hazardWithOpenRight(S1);
    assert.ok(mire !== null, "丑牛该有泥泞格可测");
    const { x: mx, y: my } = cellXY(mire);
    const glideOnMire = () => {
        S1.ents = [];
        S1.player.x = cx(mx); S1.player.y = cx(my);
        S1.lastTile = -1; S1.lockUntil = 0;
        S1.keys.right = true; frames(20); S1.keys.right = false;
        return S1.player.x - cx(mx);
    };
    const slow = glideOnMire();
    assert.ok(slow > 5, `泥泞走廊被堵住，量不出速度（${slow.toFixed(1)}px）`);
    take(S1, prop1);
    const swift = glideOnMire();
    assert.ok(swift > slow * 1.4, `轻身后泥泞仍拖脚：${slow.toFixed(1)}px → ${swift.toFixed(1)}px`);
    /* 不叠乘：这一界上脚跑鞋并默认奔跑后再量，必须与轻身同距——两个来源同一件事，乘起来会把图走穿 */
    wearShoe("ox", true); GAME.runMode = true;
    const both = glideOnMire();
    assert.ok(Math.abs(both - swift) < 2, `轻身与跑鞋叠成了 ${(both / swift).toFixed(2)} 倍，加速只该取强的那一个`);
    wearShoe("ox", false); GAME.runMode = true;

    /* 一把火（rabbit 瘴草）：烧得起来，但不扣本章那三把火的额度，且烧痕要落账 */
    const S3 = enterChapter("rabbit");
    const before3 = S3.terrain.hazard.size;
    const cell3 = hazardList(S3)[0];
    assert.ok(cell3 !== undefined, "卯兔应有瘴草可烧");
    S3.player.x = cx(cellXY(cell3).x); S3.player.y = cx(cellXY(cell3).y);
    take(S3, S3.ents.find((e) => e.item === "prop"));
    assert.strictEqual(GAME.mapState.rabbit.burns, 0, "天火扣了本章那三把火的额度");
    assert.ok(S3.terrain.hazard.size < before3, "天火没烧掉脚下的瘴草");
    assert.ok(GAME.mapState.rabbit.burned.length > 0, "烧痕没记进本章：重进本界会原样长回来");

    /* 驱瘴（snake 毒沼）：🍶 雄黄酒兑现「专解这一界的毒」——把驱瘴秒数拉起来，
       但不占本章那三把火的额度、不发补给、也不越界去烧毒格（那是 🔥 的活） */
    const S2 = enterChapter("snake");
    const haz2 = S2.terrain.hazard.size;
    calls.length = 0;
    take(S2, S2.ents.find((e) => e.item === "prop"));
    const wardLeft = GameMap.terrainInfo().wardLeft;
    assert.ok(wardLeft >= 25, `雄黄酒只压住 ${wardLeft} 秒：这一界的毒得够你走出这片沼`);
    assert.strictEqual(GAME.mapState.snake.burns, 0, "喝口酒不该扣放火额度");
    assert.strictEqual(calls.filter((c) => c.fn === "reward").length, 0, "驱瘴不该顺手发一份补给");
    assert.strictEqual(S2.terrain.hazard.size, haz2, "驱瘴把毒沼烧掉了：那是🔥的活");
    /* 这一手要真的免账：酒劲里踏进毒沼一格，HP 一动不许动 */
    GAME.player.hpMax = 200;
    GAME.player.hp = 200;
    const c2 = cellXY(hazardList(S2)[0]);
    standOn(S2, c2.x, c2.y, { dir: "right" });
    frames(1);
    assert.strictEqual(GAME.player.hp, 200, "酒劲里踏进毒沼照样掉血：这一枚道具没有兑现它承诺的那一手");

    /* 回补（未羊是十二辰里唯一一枚回补）：走那份公共奖励件，别自己另写一套回血 */
    const S5 = enterChapter("sheep");
    calls.length = 0;
    take(S5, S5.ents.find((e) => e.item === "prop"));
    const reward = calls.find((c) => c.fn === "reward");
    assert.ok(reward && reward.r.healPercent > 0 && reward.r.manaPercent > 0, "回补类风物没走 applyItemReward");

    /* 开眼（rat 无险章）：推开的迷雾格数必须真的变多，且不顺手发补给 */
    const S4 = enterChapter("rat");
    GameMap.setFogEnabled(true);
    const before4 = litCells(S4.fog);
    calls.length = 0;
    take(S4, S4.ents.find((e) => e.item === "prop"));
    assert.ok(litCells(S4.fog) > before4, `开眼一格都没推开（${before4} → ${litCells(S4.fog)}）`);
    assert.strictEqual(calls.filter((c) => c.fn === "reward").length, 0, "开眼不该同时发一份补给");
});

/* 🏮 半径那张表与它的两条尺都在 map 用例（表尺＋覆盖尺），这一条只证明引擎真的读了它：
   把 gamemap 的读点换回裸盏数，那两条全绿而这一条必须红。
   圆盘度量与 visionMask 同一个（(r+0.5)² 容差），站画面正中数 fov——贴边会被裁。 */
test("🏮 灯圈按档位加成：宽界一盏灯照开的不止九宫格，而教学界仍是一盏一格", () => {
    const disc = (r) => {
        if (r <= 0) return 5;
        const rr = (r + 0.5) * (r + 0.5);
        let n = 0;
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= rr) n++;
        return n;
    };
    const litAtCenter = (zid, held) => {
        const S = enterChapter(zid);
        GameMap.setFogEnabled(true);
        S.rev = 0;
        GAME.mapState[zid].rev = 0;
        GAME.mapState[zid].inv.lamp = held;
        standOn(S, Math.floor(M.MAP_W / 2), Math.floor(M.MAP_H / 2), { keys: false, ents: [] });
        frames(1);
        return { lit: litCells(S.fov), r: M.visionRadius(zid, held) };
    };
    /* 加成 0 的那两档：与"半径＝盏数"那一版逐格相同（9 格＝一盏 r1 的九宫格） */
    const rat1 = litAtCenter("rat", 1);
    assert.strictEqual(rat1.r, 1, "教学界的半径不该有加成");
    assert.strictEqual(rat1.lit, disc(1), `子鼠一盏灯照开了 ${rat1.lit} 格（该是九宫格 9 格）`);
    /* 加成 ≥1 的档：一盏灯就该比九宫格宽——旧口径在这里必红 */
    const ox1 = litAtCenter("ox", 1);
    assert.ok(ox1.r > 1, `丑牛一盏灯的半径只有 ${ox1.r}：宽界的加成没进引擎读点`);
    assert.strictEqual(ox1.lit, disc(ox1.r), `丑牛一盏灯的格数与半径 ${ox1.r} 的圆盘不符（读到 ${ox1.lit}）`);
    assert.ok(ox1.lit > 9, `丑牛一盏灯仍只照开九宫格（${ox1.lit} 格）：半径＝盏数那条旧等式还活着`);
    /* 终章满灯：本档天花板那一圈，且不越过 lampRadiusCap */
    const dr10 = litAtCenter("dragon", 10);
    assert.strictEqual(dr10.r, M.lampRadiusCap("dragon"), "终章满灯的半径不等于本档天花板");
    assert.strictEqual(dr10.lit, disc(dr10.r), `终章满灯的格数与半径 ${dr10.r} 的圆盘不符`);
    /* 一盏没有＝脚下十字，任何档都不许靠加成先亮起来 */
    ["rat", "ox", "dragon"].forEach((zid) => {
        const z = litAtCenter(zid, 0);
        assert.strictEqual(z.lit, 5, `${zid} 一盏没拾却亮了 ${z.lit} 格：加成漏到了无灯那一支`);
    });
});

test("🧺 风物落空不白拿、一枚只生效一次：这一界没草可烧时改发补给，重进本界也不长回来", () => {
    const S = enterChapter("rabbit");
    /* 站到离任何毒格都远的地方：这一把火在该处烧不起来，道具不能因此静默消失 */
    const far = cleanCellFarFromHazard(S, TR.BURN_RADIUS);
    assert.ok(far !== null, "找不到一片远离瘴草的可走格");
    S.player.x = cx(cellXY(far).x); S.player.y = cx(cellXY(far).y);
    GAME.player.hp = 50;
    const p = S.ents.find((e) => e.item === "prop");
    p.x = S.player.x + 20; p.y = S.player.y;
    S.ents = [p]; S.lockUntil = 0;
    frames(2);
    assert.ok(GAME.player.hp > 50, `烧不起来时该改发补给，别吞一枚道具（气血仍是 ${GAME.player.hp}）`);
    assert.strictEqual(GAME.mapState.rabbit.burns, 0, "落空的那把火不该扣额度");
    assert.ok(GAME.mapState.rabbit.opened.indexOf("prop") > -1, "取走的风物没记进本章进度");
    GameMap.ensure(true);
    assert.ok(!S.ents.some((e) => e.item === "prop"), "已取走的风物重进本界又长了回来");
});

/* =========================================================
 * 七、🏃 奔跑的过路费：省下的那三分之一时间卖在哪儿
 *     口径：跑着「踏进」收费格时，那一格按 RUN_MULT（与加速同一个倍率）多收
 * ========================================================= */
/* 探针：进某一界、站上第一个收费格、走一脚进去，回报落点气血。
   run＝这一界已上脚跑鞋且默认奔跑；ward/resist/swift 三档按需挂上 */
function stepToll(zid, opt) {
    const o = opt || {};
    const S = pinClock(enterChapter(zid));
    wearShoe(zid, !!o.run);
    GAME.runMode = o.walkGait === false ? false : true;
    GAME.player.hpMax = o.hpMax || 200;
    GAME.player.hp = o.hpMax || 200;
    /* 同一界连着跑多趟时 mapState 是复用的：三档-runtime 各自"要么按请求给、要么归零"，
       否则后一条断言读到的是上一条留下的驱瘴／轻身 */
    S.wardUntil = o.ward ? fakeTs + TR.WARD_MS : 0;
    S.resistUntil = o.resist ? fakeTs + TR.RESIST_MS : 0;
    S.swiftUntil = o.swift ? fakeTs + 30000 : 0;
    S.swiftMul = o.swift ? 1.5 : 1;
    const i = o.cell != null ? o.cell : hazardList(S)[0];
    const { x, y } = cellXY(i);
    S.terrLogAt = 0;                       // 发作句有 3.8 秒节流，别让上一条用例把这条吞了
    standOn(S, x, y, { dir: "right" });
    frames(1);
    return GAME.player.hp;
}

/* 同一只脚上的两本账：现场照 stepToll 摆，但把"这一脚踏掉几点气力"一起读回来。
   不复用 stepToll 是因为它只回 hp，而这条用例要钉的正是 hp 与气力各走各的。
   `walkAcc` 显式给：步行每 4 格才扣 1 点，不把零头摆好，这条"步行扣不扣"就没有确定的答案 */
function stepBooks(zid, opt) {
    const o = opt || {};
    const S = pinClock(enterChapter(zid));
    GAME.mapState[zid] = GAME.mapState[zid] || {};
    GAME.mapState[zid].shoe = o.gait === "none" ? 0 : 1;
    GAME.mapState[zid].stam = o.stam != null ? o.stam : M.STAM_MAX;
    GAME.mapState[zid].tired = 0;
    GAME.mapState[zid].walkAcc = o.walkAcc != null ? o.walkAcc : 0;
    GAME.runMode = o.gait === "walk" || o.gait === "none" ? false : true;
    GAME.player.hpMax = 200;
    GAME.player.hp = 200;
    S.wardUntil = o.ward ? fakeTs + TR.WARD_MS : 0;
    S.swiftUntil = o.swift ? fakeTs + 30000 : 0;
    S.swiftMul = o.swift ? 1.5 : 1;
    const i = hazardList(S)[0];
    const { x, y } = cellXY(i);
    S.terrLogAt = 0;
    standOn(S, x, y, { dir: "right" });
    const before = GameMap.stamInfo().left;
    frames(1);
    return { hp: GAME.player.hp, spent: before - GameMap.stamInfo().left };
}

test("🏃 奔跑过路费：同一格瘴草走 12 点、跑 18 点，用的就是加速那个倍率", () => {
    assert.strictEqual(stepToll("rabbit", {}), 188, "没拾鞋那一脚还是老账（200 血的 6%＝12 点）——默认档不许动");
    assert.strictEqual(stepToll("rabbit", { run: true }), 182, "跑着踩同一格该按 1.5 倍收（18 点）");
    /* 步态按钮就是这道题的开关：拾了鞋、把默认改成步行，价码要回到老价 */
    assert.strictEqual(stepToll("rabbit", { run: true, walkGait: false }), 188, "切成步行却仍按奔跑收钱");
    assert.ok(logs("跑着踩进来").length, "奔跑加价没在日志里说出口——玩家只看到卡面写 6% 却掉了 9%");
});

test("🏃 三条边界各钉一处：轻身不涨、驱瘴连本带利都不冒、抗瘴与奔跑相乘", () => {
    /* 轻身期间跑鞋那份力根本没出（boost 取的是轻身），所以不另外收钱 */
    assert.strictEqual(stepToll("rabbit", { run: true, swift: true }), 188, "轻身期间还在按奔跑收过路费");
    /* 驱瘴本来就把这一格免账了：奔跑不许凭空造出一份伤害来 */
    assert.strictEqual(stepToll("rabbit", { run: true, ward: true }), 200, "驱瘴期间跑着踩进去却掉了血");
    /* 抗瘴 ×0.3 与奔跑 ×1.5 是同一条乘数链上的两段：2000 血＝54 点（走路那脚 36）。
       刻意不拿 1000 血做对拍——0.3×1.5 的浮点结果是 0.44999999999999996，1000 血正好踩在
       27 的整数边界附近，数值会随乘数写法抖，而这条断言要钉的是"两段相乘"这件事 */
    assert.strictEqual(stepToll("rabbit", { run: true, resist: true, hpMax: 2000 }), 1946,
        "抗瘴与奔跑没叠在同一份乘数上");
    assert.strictEqual(stepToll("rabbit", { resist: true, hpMax: 2000 }), 1964, "走路那一脚的抗瘴价被改动了");
});

test("🏃 无处涨价的那一档：泥泞本就只拖脚不掉血，奔跑也不该凭空冒出伤害", () => {
    const S = enterChapter("ox");
    const mire = hazardWithOpenRight(S);
    assert.ok(mire !== null, "丑牛该有泥泞格可测");
    const hp = stepToll("ox", { run: true, cell: mire });
    assert.strictEqual(hp, 200, "泥泞被算进了奔跑的价签：它从来不掉血");
    assert.strictEqual(stepToll("ox", { cell: mire }), 200, "走路的泥泞价也变了（这条只该动收费的那两档）");
});

/* 🏃 那口气与 ×1.5 过路费是两本账：谁也不许替谁打折、谁也不许替谁加钱。
   这句在产品文档里是一句警告，在这里是四条各走一个方向的断言——
   将来谁把它们并成"跑步掉血"那一句话，这四条至少红两条 */
test("🏃 两本账：同一脚踩进瘴草，血按 ×1.5 收、气力按 1 步扣，各自免账时不牵连对方", () => {
    /* ① 奔跑那一脚：两本账同时开口，各扣各的 */
    const run = stepBooks("rabbit", {});
    assert.strictEqual(run.hp, 182, "跑着踩进瘴草没按 ×1.5 收血（200 血的 6%×1.5＝18 点）");
    assert.strictEqual(run.spent, 1, "跑着踏进新的一格没扣那一步气力");

    /* ② 同一格步行：血照原价收，气力这一格只记零头——步行每 4 格才扣 1 点 */
    const walk = stepBooks("rabbit", { gait: "walk" });
    assert.strictEqual(walk.hp, 188, "步行的过路费被气力那条改写了");
    assert.strictEqual(walk.spent, 0, "走第一格就扣气力：那 4 格换 1 点的零头没在记");
    assert.strictEqual(GameMap.stamInfo().walkAcc, 1, "步行零头没记下这一格：第四格永远不会扣");
    /* ②b 零头攒满的第四格：气力扣 1 点，血仍是步行价——两本账同时开口也不许互相改价 */
    const fourth = stepBooks("rabbit", { gait: "walk", walkAcc: 3 });
    assert.strictEqual(fourth.hp, 188, "第四格的气力账把血价改成了奔跑价");
    assert.strictEqual(fourth.spent, 1, "步行第四格没扣那 1 点");
    assert.strictEqual(GameMap.stamInfo().walkAcc, 0, "扣过之后零头没归零：第五格又要扣一次");

    /* ③ 气力跑光（鞋还穿着）：跑不动了，于是血回到步行价——"跑光气力"不减一分血 */
    const empty = stepBooks("rabbit", { stam: 0 });
    assert.strictEqual(empty.hp, 188, "气力耗尽反而按奔跑收了血（或反过来：血账替气力兜了底）");
    assert.strictEqual(empty.spent, 0, "气力已经归零还在往负数走");

    /* ④ 驱瘴免的是血，不免气力；轻身免的是气力，也不给血涨价 */
    const ward = stepBooks("rabbit", { ward: true });
    assert.strictEqual(ward.hp, 200, "驱瘴期间跑着踩进去却掉了血");
    assert.strictEqual(ward.spent, 1, "驱瘴把气力那本账也一起免了：两本账并成一本了");
    const swift = stepBooks("rabbit", { swift: true });
    assert.strictEqual(swift.hp, 188, "轻身期间还在按奔跑收过路费");
    assert.strictEqual(swift.spent, 0, "轻身期间扣了气力：那份力本来就没走跑鞋的账");
});

test("🏃 开战那一刀不涨：跑进毒格立刻开战，带出去的地段与走进去完全同一份", () => {
    const carryOf = (run) => {
        calls.length = 0;
        const S = pinClock(enterChapter("rabbit"));
        wearShoe("rabbit", !!run); GAME.runMode = true;
        GAME.player.hpMax = 200; GAME.player.hp = 200;
        const i = hazardList(S)[0];
        const { x, y } = cellXY(i);
        standOn(S, x, y, { dir: "right", ents: [probeEnemy(S, x, y)] });
        frames(1);
        const b = lastBattle();
        assert.ok(b, "探针怪没能开战");
        return b.ctx.terrain;
    };
    const walk = carryOf(false);
    const run = carryOf(true);
    assert.ok(walk, "站在瘴草里开战却没带地段：这条对照没东西可比");
    assert.deepStrictEqual(run, walk, "奔跑倍率漏进了开战的交接：那是站着不动的账，不该按步收");
});

test("🏃 接线护栏：过路费只吃加速那个倍率、只在踏进新格这一处开口", () => {
    const map = read("js/map/gamemap.js");
    const seg = map.slice(map.indexOf("function runTollMul("), map.indexOf("function terrainCarry("));
    assert.ok(/isRunning\(\) && !swiftActive\(ts\)/.test(seg), "奔跑的判定没跟着「真的拿到加速」走：轻身期间会白收一份");
    assert.ok(/RUN_MULT/.test(seg) && !/1\.5/.test(seg), "过路费自造了一份 1.5 的字面量：与步速那两个旋钮会各改一半");
    assert.ok(/resistMul\(ts\) \* toll/.test(map), "过路费没接进抗瘴那条乘数链（叠不起来的两个折扣是假账）");
    assert.strictEqual((map.match(/TR\.stepDamage\(kind, p, /g) || []).length, 1, "按步的伤害出现了第二个出口");
    assert.ok(/const dmg = TR\.stepDamage\(kind, p, resistMul\(ts\) \* toll\);/.test(map));
    assert.strictEqual((map.match(/terrainHurt\(/g) || []).length, 2, "terrainHurt 的出口不该只有一处调用（另一处是定义）");
    assert.ok(!/不耗任何资源/.test(map), "跑鞋那行注释还写着「不耗任何资源」：这条已经涨价了");
});

/* 👟 鞋账只有一本，而且按界记：读点集中到一个函数、全局位只在老档迁移里留一次照面 */
test("👟 接线护栏：本章鞋账只有一个读点，整局全局位不许复活", () => {
    const map = read("js/map/gamemap.js");
    const ui = read("js/ui.js");
    const state = read("js/core/state.js");
    const save = read("js/save.js");
    assert.strictEqual((map.match(/chapterState\(S\.zid\)\.shoe/g) || []).length, 1,
        "本章鞋账出现了第二个读点：两处读＝「换界还算不算」会有两个答案");
    assert.strictEqual((map.match(/shoeReady\(/g) || []).length, 5,
        "shoeReady 的调用点该是五处（定义、步速判定、步态按钮闸门、HUD 那一帧、stamInfo 读数），多出的是漏网的第二份账");
    assert.ok(!/mapState\[[^\]]*\]\.shoe|mapState\.\w+\.shoe/.test(ui),
        "ui.js 绕开 shoeReady 直接翻本章的鞋账");
    assert.ok(!/shoeUnlocked/.test(state), "state.js 又声明了整局的跑鞋位：这条已按界记账");
    assert.strictEqual((save.match(/shoeUnlocked/g) || []).length, 1,
        "save.js 里老档迁移只该读那一个全局位，别处再碰就是两处口径");
    assert.ok(/shoe: e\.shoe \? 1 : 0,/.test(save),
        "sanitizeMapState 没登记 shoe：读档会把这一界的鞋蒸发掉，玩家原地失速");
});

test("🏃 文案跟着改：跑鞋条不再自称不耗气血，地段条留了指向价签的交叉引用", () => {
    const help = HTML.slice(HTML.indexOf('id="help-map"'), HTML.indexOf('id="help-battle"'));
    assert.ok(/跑着踩进收费格，那一格的过路费按同一个 ×1\.5 收/.test(help), "帮助里没交代奔跑的价码");
    assert.ok(!/永久解锁跑步/.test(HTML), "页面上还挂着跑鞋「永久解锁跑步」：这条已经改成只在本界管用");
    assert.ok(!/不耗气血灵力/.test(HTML), "页面上还挂着「不耗气血灵力」这句旧口径");
    assert.ok(/轻身[\s\S]{0,80}不按奔跑涨价/.test(help), "轻身期间不涨这一条没写进帮助");
    assert.ok(/过路费 ×1\.5[\s\S]{0,120}疾风跑鞋条/.test(help), "地段条没有指向跑鞋条的交叉引用：读了一半规则的人不知道涨价来自谁");
    /* 首次接触的解释来自 terrain.js 的 desc——玩家第一脚读到的就是它，缺了它等于账对不上 */
    const TRS = read("js/core/terrain.js");
    ["瘴草荆棘", "毒沼："].forEach((k) => {
        const at = TRS.indexOf(k);
        assert.ok(at > 0, `找不到 ${k} 的说明`);
        const d = TRS.slice(at, TRS.indexOf('"', at));
        assert.ok(/1\.5 倍/.test(d), `${k} 的说明没提奔跑涨价`);
    });
    /* 「短标签」只报基准价：涨价的详情在 desc 与帮助，两处都印等于三个真源 */
    assert.ok(/short: "每踏一格掉 6% 生命"/.test(TRS), "短标签被顺手改成了带倍率的一长串");
    const man = readManual("docs/游戏说明.md");
    const mapMan = readManual("docs/地图与探索.md");
    assert.ok(/跑着踩进收费格，那一格的过路费也按 ×1\.5 收/.test(man), "游戏说明的操作表没跟上");
    assert.ok(/开战时带出去的那一刀不涨/.test(mapMan), "游戏说明没交代清楚哪一处不涨：玩家会以为处处 ×1.5");
});

/* =========================================================
 * 🔥 烟是第二张地图（2026-10-24）：一把火烧出来的余烟，短暂替玩家把那一片照亮
 * 只借当前可见那一张（S.fov）——记忆层（S.fog）一个字都不许多写，烟散了那一片该重新黑回去
 * ========================================================= */
test("🔥 余烟罩住的那几格在烟散之前算看得见，散完一格都不留、记忆层一个字不写", () => {
    const S = enterChapter("rabbit");
    GAME.mapState.rabbit.inv.lamp = 0;      /* 灯圈为 0：这一手只有在"黑着"时才谈得上借光 */
    GameMap.setFogEnabled(true);
    const burned = cellXY(hazardList(S)[0]);
    const bx = burned.x, by = burned.y;
    standOn(S, bx, by, { keys: false });
    assert.strictEqual(S.smokes.length, 0, "一进界就带着一柱烟");
    assert.strictEqual(GameMap.burnPatch(), true);
    assert.strictEqual(S.smokes.length, 1, "放了火却没起烟");
    assert.strictEqual(S.smokes[0].cx, bx, "烟没记在放火那一格上");
    assert.strictEqual(S.smokes[0].cy, by, "烟没记在放火那一格上");
    assert.ok(logs("余烟").length, "放火那句没说清烟能借看十几秒");

    /* 玩家走到六格之外（无灯只有脚下十字）：那一格此刻亮着，只可能是烟点亮的 */
    const farCell = (() => {
        for (let yy = 1; yy < M.MAP_H - 1; yy++) {
            for (let xx = 1; xx < W - 1; xx++) {
                if (Math.max(Math.abs(xx - bx), Math.abs(yy - by)) < 6) continue;
                if (M.canWalk(S.map.grid, xx, yy)) return { x: xx, y: yy };
            }
        }
        return null;
    })();
    assert.ok(farCell, "六格之外找不到可走格：用例前提不成立");
    standOn(S, farCell.x, farCell.y, { keys: false });
    S.fog.fill(0);
    frames(1);
    assert.strictEqual(S.fog[M.idx(bx, by)], 0, "烟把记忆层也点亮了：散场之后那一片回不去黑");
    assert.ok(S.fov[M.idx(bx, by)], "烟还罩着，那一格却仍当是黑的");
    /* 烟罩的半径就是这一团火实际吹开的半径（普通火/助燃/灯加成都读它），外一圈不该亮 */
    const smokeR = S.smokes[0].r;
    const step = bx + smokeR + 3 < W ? 1 : -1;
    let edge = null;
    for (let r = 1; r <= smokeR + 3; r++) {
        if (!S.fov[M.idx(bx + step * r, by)]) { edge = r; break; }
    }
    assert.strictEqual(edge, smokeR + 1, "烟照的半径与这团火实际吹开的半径不是一把尺");

    /* 过期同一帧：那一格重新算黑的，烟本身也从场上摘掉 */
    S.smokes[0].t0 = performance.now() - S.smokes[0].ms - 1;
    frames(1);
    assert.ok(!S.fov[M.idx(bx, by)], "烟散了还看得见");
    assert.strictEqual(S.smokes.length, 0, "过期的烟还挂在场上");
});

test("🔥 余烟是画面与视野的账，换界即散，一个字不进存档", () => {
    const S = enterChapter("rabbit");
    standOn(S, cellXY(hazardList(S)[0]).x, cellXY(hazardList(S)[0]).y, { keys: false });
    GameMap.burnPatch();
    assert.strictEqual(S.smokes.length, 1);
    GameMap.ensure(true);
    assert.strictEqual(GameMap.state.smokes.length, 0, "换界/重进之后旧界的烟还飘在这一界的坐标上");
    /* 烧过的那一片记在 st.burned（永久的地账），而"烟"绝不跟着进盘：白名单里没有这一项 */
    assert.ok(!("smokes" in GAME.mapState.rabbit), "smokes 混进了本界的账：它本是不落盘的运行态");
});
