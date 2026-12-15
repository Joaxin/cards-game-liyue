/* =========================================================
 * 地图引擎逻辑测试（无浏览器：给 canvas / DOM / rAF 打桩）
 * 覆盖：移动与碰撞、接触触发战斗、宝箱拾取、战斗胜负回写、区域刷新
 * 运行：node --test tests/map-engine.test.cjs
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

/* ---------- DOM / Canvas 桩 ---------- */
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
        /* setProperty 必须有：HUD 用 CSS 变量画那根 🏃 条的填充宽度（--stam），
           缺这一句，任何走到 updateHud 的用例都会炸在 undefined 上 */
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

/* ---------- 依赖的游戏层桩 ---------- */
require(path.join(__dirname, "../js/core/state.js"));
const { CaveLore } = require(path.join(__dirname, "../js/core/cavedata.js"));
require(path.join(__dirname, "../js/map/mapdata.js"));
/* 脚本层硬依赖（与 index.html 的加载顺序一致）：mapdata → terrain → gamemap */
require(path.join(__dirname, "../js/core/terrain.js"));

const GAME = globalThis.GAME;
const calls = [];

function resetWorld() {
    /* GameMap 的状态 S 常驻模块作用域：先停循环、丢缓存，保证每个用例都从新地图开始 */
    if (globalThis.GameMap) {
        GameMap.hide();
        GameMap.resetAll(true);
        GameMap.state.lockUntil = 0;
        /* 缩放倍率是会话级偏好：先假装有非默认倍率，再复位，把上一个用例留在 S.zoom 上的倍率也刷掉 */
        GAME.mapZoom = 2;
        GameMap.resetZoom();
    }
    GAME.data = { enemies: [
        { id: "rat_normal", zodiac: "鼠", name: "普通老鼠", emoji: "🐭", appearMin: 1, appearMax: 20 },
        { id: "rat_demon", zodiac: "鼠", name: "普通鼠妖", emoji: "👹", appearMin: 1, appearMax: 20 },
        { id: "rat_captain", zodiac: "鼠", name: "鼠队长", emoji: "🛡️", appearMin: 1, appearMax: 20 },
        { id: "rat_prince", zodiac: "鼠", name: "鼠王子", emoji: "🤴", unique: true, appearMin: 1, appearMax: 20 },
        { id: "rat_princess", zodiac: "鼠", name: "鼠公主", emoji: "👸", unique: true, appearMin: 1, appearMax: 20 },
        { id: "rat_king", zodiac: "鼠", name: "鼠王", emoji: "👑", unique: true, appearMin: 1, appearMax: 20 }
    ] };
    GAME.player = { level: 5, hp: 100, hpMax: 100, mp: 20, mpMax: 20, perm: {}, statuses: {} };
    GAME.deadUniques = [];
    GAME.revengeQueue = [];
    GAME.defeatedNormal = [];
    GAME.crushEnabled = false;   // ⚡ 碾压秒杀默认关：用例要它时自己打开
    GAME.stats = { wins: 0, losses: 0, escapes: 0, kills: 0, crits: 0, dodges: 0, dmgDealt: 0, dmgTaken: 0, codexRewards: 0, chapterUnlocksUntil: 0, packsCleared: 0 };
    GAME.mapState = {};   // 👟 跑鞋只认本界的账（mapState[zid].shoe），清空即回到"这一界没拾过"
    GAME.mapMode = true;
    GAME.runMode = true;
    GAME.battleActive = false;
    GAME.mapEncounter = null;
    GAME.chapterProgress = 0;
    globalThis.currentChapterIndex = () => 1;
    delete globalThis.GameHints;
    calls.length = 0;
    rafQueue.length = 0;
}

globalThis.currentChapterIndex = () => 1;
globalThis.isKingUnlocked = (zid) => ["prince", "princess"]
    .filter((t) => GAME.data.enemies.some((e) => e.id === zid + "_" + t))
    .every((t) => GAME.deadUniques.includes(zid + "_" + t));
globalThis.startBattleOnMap = (enemyId, ctx) => {
    /* 📣 那一枚 back 也记：地图层递没递给战斗层，只有在这张嘴上看得到（两侧各自绿不等于接缝通） */
    calls.push({ fn: "startBattleOnMap", enemyId, entityId: ctx.entityId, revengeId: ctx.revengeId, revengeOnly: ctx.revengeOnly, lampDark: ctx.lampDark, back: ctx.back, ambush: ctx.ambush, firstStrike: ctx.firstStrike, terrain: ctx.terrain, cave: !!ctx.cave });
    GAME.battleActive = true;
    GAME.mapEncounter = { zid: ctx.zid, entityId: ctx.entityId, cave: !!ctx.cave };
    return true;
};
globalThis.applyItemReward = (r) => { calls.push({ fn: "applyItemReward", r }); return ["测试奖励"]; };
globalThis.saveGame = noop;
globalThis.GameLog = { push: (m, kind, opts) => calls.push({ fn: "log", m, toast: !!(opts && opts.toast) }), scoped() { return this } };
globalThis.GameViews = { sync: () => calls.push({ fn: "sync" }) };

require(path.join(__dirname, "../js/map/gamemap.js"));
const GameMap = globalThis.GameMap;
/* TILE 是格子的像素边长，T 才是地形枚举：混用会得到 undefined === 2 这种莫名其妙的一笔 */
const TILE = globalThis.GameMapData.TILE, T = globalThis.GameMapData.T;
const TR = globalThis.GameTerrain;

/* 推进 n 帧：手动执行 rAF 回调，模拟可见页面下的循环。
 * 时钟必须跨调用单调递增，否则引擎会算出负的 dt，把玩家往反方向推。 */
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

beforeEach(() => resetWorld());

/* 反复 require 同一模块会被 Node 缓存直接跳过赋值（删 global 副本没用）：先清缓存再要 */
function requireFresh(rel) {
    delete require.cache[require.resolve(path.join(__dirname, rel))];
    delete globalThis.GameNpcTalk;
    require(path.join(__dirname, rel));
    return globalThis.GameNpcTalk;
}

/* 把玩家放到目标实体的接触半径内，走真实 checkContacts 路径 */
function standNextTo(S, ent, others) {
    S.ents = others && others.length ? [ent].concat(others) : [ent];
    S.player.x = ent.x + 20;
    S.player.y = ent.y;
    S.lockUntil = 0;
}

test("show() 构建本章地图并按容器尺寸分配 canvas 位图", () => {
    GameMap.show();
    const S = GameMap.state;
    assert.strictEqual(S.zid, "rat");
    assert.ok(S.ents.length > 0, "地图实体为空");
    assert.ok(!els["map-view"].classList.contains("d-none"), "地图视图未显示");
    assert.strictEqual(els["map-canvas"].width, 800);
    assert.strictEqual(els["map-canvas"].height, 460);
    frames(3); // 渲染循环不抛错
});

test("敌人体型随等级放大，队长以上有常驻名字", () => {
    GameMap.show();
    GameMap.setFogEnabled(false);   /* 视野只有 1 格时，摆进镜头的探针怪会落在迷雾外 */
    const S = GameMap.state;
    const ctx = els["map-canvas"].getContext("2d");
    const all = S.ents.slice();
    const probe = (tier) => {
        const e = all.find((x) => x.tier === tier);
        assert.ok(e, "地图缺少 " + tier + " 级实体");
        e.x = S.player.x + 8;
        e.y = S.player.y + 70;                      /* 保持在镜头内，又不触发接触 */
        S.ents = [e];
        S.lockUntil = 0;
        ctx.draws.length = 0;
        frames(1);
        const hit = ctx.draws.find((d) => d.text === e.emoji);
        assert.ok(hit, tier + " 级实体没有被画出来");
        return { size: parseInt(hit.font, 10), labels: ctx.draws.filter((d) => d.text === e.label).length };
    };
    const normal = probe("normal"), demon = probe("demon"), captain = probe("captain"), king = probe("king");
    assert.ok(normal.size < demon.size && demon.size < captain.size && captain.size < king.size,
        `体型未随等级递增：${normal.size} / ${demon.size} / ${captain.size} / ${king.size}`);
    assert.strictEqual(normal.labels, 0, "杂兵不该占名字标签");
    assert.ok(captain.labels === 1 && king.labels === 1, "队长与王应常驻名字");
});

test("方向键驱动角色前进，且停留位置必定可走", () => {
    GameMap.show();
    const S = GameMap.state;
    const MD = globalThis.GameMapData;
    const start = { x: S.player.x, y: S.player.y };
    S.keys.right = true;
    frames(30);
    if (Math.abs(S.player.x - start.x) < 10) {
        S.keys.right = false;
        S.keys.down = true;
        frames(30);
        S.keys.down = false;
    } else {
        S.keys.right = false;
    }
    const moved = Math.abs(S.player.x - start.x) + Math.abs(S.player.y - start.y);
    assert.ok(moved > 10, "按住方向键 30 帧后角色没有移动");
    /* 任意时刻角色碰撞盒四角都必须落在可走格内（穿墙即失败） */
    const ok = [[-9, -9], [9, -9], [-9, 9], [9, 9]].every(([dx, dy]) => {
        const tx = Math.floor((S.player.y + dy) / TILE) * MD.MAP_W + Math.floor((S.player.x + dx) / TILE);
        return MD.WALKABLE[S.map.grid[tx]];
    });
    assert.ok(ok, "角色停在了不可走的地形里");
});

test("🧭 首次移动提示只接真实位移：顶墙不算，走开才算", () => {
    GameMap.show();
    const S = GameMap.state;
    const MD = globalThis.GameMapData;
    let probe = null;
    for (let y = 1; y < MD.MAP_H - 1 && !probe; y++) {
        for (let x = 1; x < MD.MAP_W - 2; x++) {
            const ti = y * MD.MAP_W + x;
            if (!MD.WALKABLE[S.map.grid[ti]] || MD.WALKABLE[S.map.grid[ti - 1]]) continue;
            if (!MD.WALKABLE[S.map.grid[ti + 1]]) continue;
            probe = { x, y, ti };
            break;
        }
    }
    assert.ok(probe, "真实地图里找不到左侧有墙、右侧可走的探针格");
    S.ents = [];
    S.player.x = probe.x * TILE + 10;
    S.player.y = probe.y * TILE + TILE / 2;
    S.lastTile = probe.ti;
    S.lockUntil = 0;
    let moved = 0;
    globalThis.GameHints = { onMapMoved() { moved++; } };
    const startX = S.player.x;

    S.keys.left = true;
    frames(12);
    S.keys.left = false;
    assert.strictEqual(S.player.x, startX, "探针没有真实顶住左侧墙");
    assert.strictEqual(moved, 0, "顶着墙按键被当成了首次移动");

    S.keys.right = true;
    frames(8);
    S.keys.right = false;
    assert.ok(S.player.x > startX, "右侧可走后角色没有真实位移");
    assert.ok(moved > 0, "真实位移没有通知首次移动提示");
});

test("接触敌人格子即触发战斗，并记录来源实体", () => {
    GameMap.show();
    const S = GameMap.state;
    const foe = S.ents.find((e) => e.kind === "enemy");
    standNextTo(S, foe);
    frames(4);
    const hit = calls.find((c) => c.fn === "startBattleOnMap");
    assert.ok(hit, "接触敌人后没有发起战斗");
    assert.strictEqual(hit.entityId, foe.id);
    assert.strictEqual(hit.enemyId, foe.enemyId);
});

/* 🏹 地形定先手：那一判只数脚下四邻，读数由 GameMap.firstStrikeAt 这一个出口给 */
test("🏹 先手那一判只数脚下四邻的可走格：死路 ≤1、开阔地 4、围死 0", () => {
    GameMap.show();
    const MD = globalThis.GameMapData;
    assert.strictEqual(typeof GameMap.firstStrikeAt, "function", "先手那一判没有出口，用例只能另抄一份尺");
    const w = MD.MAP_W;
    const wall = () => new Array(w * MD.MAP_H).fill(MD.T.WALL);
    const OPEN = MD.T.PLANT;
    const dead = wall();
    dead[5 * w + 5] = OPEN; dead[5 * w + 6] = OPEN;    /* 只有右边一条路 */
    assert.strictEqual(GameMap.firstStrikeAt(dead, 5, 5), 1, "死路只剩一条路，读数不是 1");
    const open = wall();
    open[5 * w + 5] = OPEN;
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => { open[(5 + dy) * w + (5 + dx)] = OPEN; });
    assert.strictEqual(GameMap.firstStrikeAt(open, 5, 5), 4, "四面开阔，读数不是 4");
    const sealed = wall();
    assert.strictEqual(GameMap.firstStrikeAt(sealed, 5, 5), 0, "四面是墙，读数不是 0");
    assert.strictEqual(GameMap.firstStrikeAt(wall(), 5, 5) <= 1, true, "围死那一格必须算退无可退");
});

test("🏹 死路上开战：先手票跟着遭遇一起递进战斗层", () => {
    GameMap.show();
    const S = GameMap.state;
    const MD = globalThis.GameMapData;
    const foe = S.ents.find((e) => e.kind === "enemy" && !e.locked);
    assert.ok(foe, "这张图上没有可开战的野怪");
    standNextTo(S, foe);
    const orig = S.map.grid;
    const copy = orig.slice();
    const px = Math.floor(S.player.x / TILE), py = Math.floor(S.player.y / TILE);
    const fx = Math.floor(foe.x / TILE), fy = Math.floor(foe.y / TILE);
    /* 把脚下这一格的四邻全封成墙，只留它站的那一格：这就是「退无可退」 */
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
        const tx = px + dx, ty = py + dy;
        if (tx === fx && ty === fy) return;
        if (tx >= 0 && ty >= 0 && tx < MD.MAP_W && ty < MD.MAP_H) copy[ty * MD.MAP_W + tx] = MD.T.WALL;
    });
    S.map.grid = copy;
    try { frames(4); } finally { S.map.grid = orig; }
    const hit = calls.find((c) => c.fn === "startBattleOnMap");
    assert.ok(hit, "封成死路后没触发战斗");
    assert.strictEqual(hit.firstStrike, true, "死路上开战没有先手票");
});

test("王座结界未解除时不进入战斗", () => {
    GameMap.show();
    const S = GameMap.state;
    const king = S.ents.find((e) => e.tier === "king");
    assert.ok(king.locked, "领袖未全灭时王座应处于封锁状态");
    standNextTo(S, king);
    frames(4);
    assert.ok(!calls.some((c) => c.fn === "startBattleOnMap"), "结界未破却进入了王战");
    assert.ok(calls.some((c) => c.fn === "log" && /结界/.test(c.m)), "缺少结界提示");
});

test("胜利后敌人从地图消失并写入 mapState；失败则退回安全点且保留敌人", () => {
    GameMap.show();
    let S = GameMap.state;
    const foe = S.ents.find((e) => e.kind === "enemy" && e.tier === "normal");
    S.pending = { entityId: foe.id, safeX: 123, safeY: 456 };
    GAME.battleActive = true;
    GAME.mapEncounter = { zid: "rat", entityId: foe.id };
    GameMap.onBattleResolved(true);
    assert.ok(!S.ents.some((e) => e.id === foe.id), "胜利后敌人仍在地图上");
    assert.deepStrictEqual(GAME.mapState.rat.cleared, [foe.id]);
    assert.strictEqual(GAME.mapEncounter, null, "战斗来源未清理");

    /* 逃跑/战败：实体保留，玩家被送回安全点 */
    const foe2 = S.ents.find((e) => e.kind === "enemy" && e.tier === "normal");
    S.pending = { entityId: foe2.id, safeX: 123, safeY: 456 };
    S.player.x = 900; S.player.y = 900;
    GAME.battleActive = true;
    GAME.mapEncounter = { zid: "rat", entityId: foe2.id };
    GameMap.onBattleResolved(false);
    assert.ok(S.ents.some((e) => e.id === foe2.id), "战败后敌人不应消失");
    assert.strictEqual(S.player.x, 123);
    assert.strictEqual(S.player.y, 456);
    assert.strictEqual(GAME.mapState.rat.cleared.length, 1, "战败不应记为已清理");
});

for (const [zid, kindKey] of [["ox", "mire"], ["rabbit", "toxic"], ["snake", "venom"]]) {
    test(`🛟 安全点排除真实${TR.KINDS[kindKey].label}：走入、战败退回、再遇敌都不带地形`, () => {
        const prevIdx = globalThis.currentChapterIndex;
        globalThis.currentChapterIndex = () => globalThis.GameConst.CHAPTER_ORDER.indexOf(zid) + 1;
        try {
            GameMap.show();
            const S = GameMap.state;
            const MD = globalThis.GameMapData;
            assert.strictEqual(S.terrain && S.terrain.kind && S.terrain.kind.key, kindKey, "本章没有生成目标真实地形");
            const dirs = [
                { key: "right", dx: 1, dy: 0 }, { key: "left", dx: -1, dy: 0 },
                { key: "down", dx: 0, dy: 1 }, { key: "up", dx: 0, dy: -1 }
            ];
            let run = null;
            for (const hi of S.terrain.hazard) {
                const hx = hi % MD.MAP_W, hy = Math.floor(hi / MD.MAP_W);
                for (const dir of dirs) {
                    const cx = hx - dir.dx, cy = hy - dir.dy;
                    const ci = cy * MD.MAP_W + cx;
                    const bx = hx + dir.dx, by = hy + dir.dy;
                    const bi = by * MD.MAP_W + bx;
                    if (MD.WALKABLE[S.map.grid[ci]] && !TR.kindAt(S.terrain, ci)
                        && MD.WALKABLE[S.map.grid[bi]] && !TR.kindAt(S.terrain, bi)) {
                        run = { hi, hx, hy, ci, dir };
                        break;
                    }
                }
                if (run) break;
            }
            assert.ok(run, `${zid} 没有「干净格→${kindKey}→干净格」的可走样本`);

            S.ents = [];
            S.keys = Object.create(null);
            S.player.x = (run.hx - run.dir.dx) * TILE + TILE / 2;
            S.player.y = (run.hy - run.dir.dy) * TILE + TILE / 2;
            S.lastTile = run.ci;
            S.lockUntil = 0;
            const clean = { x: S.player.x, y: S.player.y };
            frames(1);
            assert.strictEqual(S.lastSafe.x, clean.x, "干净格没有先登记成安全点");
            assert.strictEqual(S.lastSafe.y, clean.y, "干净格没有先登记成安全点");

            S.keys[run.dir.key] = true;
            for (let i = 0; i < 120 && Math.floor(S.player.y / TILE) * MD.MAP_W + Math.floor(S.player.x / TILE) !== run.hi; i++) frames(1);
            S.keys[run.dir.key] = false;
            assert.strictEqual(Math.floor(S.player.y / TILE) * MD.MAP_W + Math.floor(S.player.x / TILE), run.hi,
                "方向键没有把角色真实走进目标地形");
            if (kindKey === "mire") {
                const at = { x: S.player.x, y: S.player.y };
                S.keys[run.dir.key] = true;
                frames(8);
                S.keys[run.dir.key] = false;
                const moved = Math.hypot(S.player.x - at.x, S.player.y - at.y);
                assert.ok(moved > 0 && moved < TILE * 0.25, `泥泞没有真实拖慢脚步：8 帧移动 ${moved}px`);
                assert.strictEqual(GAME.player.hp, 100, "泥泞不该靠掉血证明自己");
            } else {
                assert.ok(GAME.player.hp < 100, `${kindKey} 已踩入却没有真实扣血`);
            }
            frames(1);
            const safe = { x: S.lastSafe.x, y: S.lastSafe.y };
            const safeTile = Math.floor(safe.y / TILE) * MD.MAP_W + Math.floor(safe.x / TILE);
            assert.strictEqual(TR.kindAt(S.terrain, safeTile), null, `${kindKey} 被写进了安全点`);

            const foe = {
                id: "safe_probe", kind: "enemy", tier: "normal", enemyId: zid + "_normal",
                x: S.player.x + 20, y: S.player.y, wander: false
            };
            S.ents = [foe];
            calls.length = 0;
            frames(1);
            const first = calls.find((c) => c.fn === "startBattleOnMap");
            assert.ok(first, "站在地形上没有触发真实接触战斗");
            assert.strictEqual(first.terrain && first.terrain.status, TR.KINDS[kindKey].battle.status,
                "开战仍应如实带上当前脚下地形");
            GAME.battleActive = false;
            GameMap.onBattleResolved(false, "defeat");
            assert.strictEqual(S.player.x, safe.x, "战败没有退回进入地形前的干净安全点");
            assert.strictEqual(S.player.y, safe.y, "战败没有退回进入地形前的干净安全点");
            assert.strictEqual(TR.kindAt(S.terrain, Math.floor(S.player.y / TILE) * MD.MAP_W + Math.floor(S.player.x / TILE)), null,
                "战败回位后脚下仍带地形");

            GAME.battleActive = false;
            S.lockUntil = 0;
            assert.ok(S.ents.includes(foe), "战败后探针敌人被错误清场");
            foe.x = safe.x;
            foe.y = safe.y;
            calls.length = 0;
            frames(1);
            const second = calls.find((c) => c.fn === "startBattleOnMap");
            assert.ok(second, "安全点旁的敌人没有触发第二次真实接触战斗");
            assert.strictEqual(second.terrain, null, "从危险地形战败后，下一场仍继承了地形状态");
        } finally {
            globalThis.currentChapterIndex = prevIdx;
        }
    });
}

/* ---------- 🕸️ 诱饵伏击：踩响 → 围击票 → 打赢开暗格 / 打输留饵 ---------- */
test("🕸️ 诱饵伏击：踩近不是开箱，而是把 ambush 票交给战斗层", () => {
    const prevIdx = globalThis.currentChapterIndex;
    globalThis.currentChapterIndex = () => 7;
    try {
        GameMap.show();
        const S = GameMap.state;
        const trap = S.ents.find((e) => e.kind === "trap");
        assert.ok(trap, "申猴图上没有诱饵");
        assert.strictEqual(trap.label, "石缝里的酒瓮", "诱饵顶着别的名字：玩家找不到本界那一口饵");
        standNextTo(S, trap);
        frames(1);
        const hit = calls.find((c) => c.fn === "startBattleOnMap");
        assert.ok(hit, "踩近诱饵没有开战");
        assert.strictEqual(hit.entityId, "trap");
        assert.strictEqual(hit.enemyId, "monkey_normal");
        assert.strictEqual(hit.ambush, true, "伏击没有把 ambush 票递给战斗层：围击会退化成普通遭遇");
        assert.ok(calls.some((c) => c.fn === "log" && c.m.includes("树冠")), "缺少本界饵被踩响的那一句");
        assert.ok(!calls.some((c) => c.fn === "applyItemReward"), "还没打赢就先开了暗格");
    } finally {
        globalThis.currentChapterIndex = prevIdx;
    }
});

test("🕸️ 诱饵打赢才开暗格：补给与紫碎片走 applyItemReward，不记击杀、不刷野怪掉落", () => {
    const prevIdx = globalThis.currentChapterIndex;
    globalThis.currentChapterIndex = () => 7;
    try {
        GameMap.show();
        const S = GameMap.state;
        const trap = S.ents.find((e) => e.kind === "trap");
        const st = GAME.mapState.monkey;
        S.pending = { entityId: trap.id, safeX: 10, safeY: 10 };
        GAME.battleActive = true;
        GAME.mapEncounter = { zid: "monkey", entityId: trap.id };
        calls.length = 0;
        GameMap.onBattleResolved(true);
        GAME.battleActive = false;
        assert.ok(!S.ents.some((e) => e.kind === "trap"), "打赢后诱饵还留在图上");
        assert.ok(st.cleared.includes("trap"), "诱饵没记进 cleared：重建地图会长回来");
        assert.strictEqual(st.kills, 0, "诱饵被算成击杀：斩怪委托会被白刷");
        const got = calls.filter((c) => c.fn === "applyItemReward");
        assert.strictEqual(got.length, 1, "饵箱的暗格没结算");
        assert.deepStrictEqual(got[0].r, { healPercent: 0.3, manaPercent: 0.3, card: "purple" });
        assert.ok(!calls.some((c) => c.fn === "log" && /该区域的敌人已被清除/.test(c.m)), "诱饵报成了清怪");

        /* 重建地图：固定 id 的饵已经被 cleared 账挡住（不新增任何存档键）。
           这里只卸内存态、保留 mapState——resetAll(true) 是开新档，会连清点账一起清掉，不是"读档重建" */
        GameMap.resetAll(false);
        GameMap.show();
        assert.ok(!GameMap.state.ents.some((e) => e.kind === "trap"), "重建后诱饵又长回来了");
    } finally {
        globalThis.currentChapterIndex = prevIdx;
    }
});

test("🕸️ 诱饵打输留在原地：抬回安全点后不原地重响，走开再回来才能重踩", () => {
    const prevIdx = globalThis.currentChapterIndex;
    globalThis.currentChapterIndex = () => 7;
    try {
        GameMap.show();
        const S = GameMap.state;
        const trap = S.ents.find((e) => e.kind === "trap");
        standNextTo(S, trap);
        frames(1);
        assert.ok(calls.some((c) => c.fn === "startBattleOnMap"), "第一脚没踩响");
        calls.length = 0;
        S.pending = { entityId: trap.id, safeX: 10, safeY: 10 };
        GAME.battleActive = true;
        GAME.mapEncounter = { zid: "monkey", entityId: trap.id };
        GameMap.onBattleResolved(false, "defeat");
        GAME.battleActive = false;
        assert.ok(S.ents.some((e) => e.kind === "trap"), "打输了饵不该消失");
        assert.strictEqual(trap.sprung, false);
        assert.strictEqual(trap.trapHush, true, "刚输过又上膛：会被原地反复围");
        assert.strictEqual(S.player.x, 10);

        /* 贴着它站着：不再响 */
        S.player.x = trap.x + 20; S.player.y = trap.y; S.lockUntil = 0;
        frames(2);
        assert.ok(!calls.some((c) => c.fn === "startBattleOnMap"), "被抬回安全点后还贴着饵重响");

        /* 走开一圈再回来：重新上膛 */
        S.player.x = trap.x + 400; S.player.y = trap.y;
        frames(1);
        S.player.x = trap.x + 20; S.player.y = trap.y; S.lockUntil = 0;
        frames(1);
        assert.ok(calls.some((c) => c.fn === "startBattleOnMap"), "走开再回来没重新触发");
    } finally {
        globalThis.currentChapterIndex = prevIdx;
    }
});

test("触碰宝箱与篝火：结算奖励并永久记录为已开启", () => {
    GameMap.show();
    const S = GameMap.state;
    const chest = S.ents.find((e) => e.kind === "chest");
    const shrine = S.ents.find((e) => e.kind === "shrine");
    S.player.x = chest.x + 20; S.player.y = chest.y;
    S.keys.left = true; frames(20); S.keys.left = false;
    S.player.x = shrine.x + 20; S.player.y = shrine.y;
    S.lockUntil = 0;
    S.keys.left = true; frames(20); S.keys.left = false;
    /* 🔥 篝火现在要人站定才烧（见下面那一族）：跑完这一路它还在原地，回到火堆跟前站一帧才结清 */
    S.player.x = shrine.x + 20; S.player.y = shrine.y;
    S.lockUntil = 0;
    frames(1);
    const rewards = calls.filter((c) => c.fn === "applyItemReward");
    assert.ok(rewards.length >= 2, "宝箱与篝火都应结算奖励");
    assert.deepStrictEqual(GAME.mapState.rat.opened.sort(), [chest.id, shrine.id].sort());
    assert.ok(!S.ents.some((e) => e.kind === "chest" && e.id === chest.id));
});

test("🍑 果树：踩过即摘，配额内每回走 applyItemReward({card:'blue'}) 掉蓝碎片＋回血；满配额只提示不发放", () => {
    GameMap.show();
    const S = GameMap.state;
    const zid = GameMap.currentMapZid();
    const st = GAME.mapState[zid];
    const QUOTA = globalThis.GameMapData.GROVE_QUOTA;
    const HEAL = globalThis.GameMapData.GROVE_HEAL;
    calls.length = 0;
    /* 注入一棵果树、走到它身上（踩过即得，同 chest/herb 那一档）——只放这一件，免得被别的实体抢走最近权 */
    const grove = { id: "groveTest", kind: "grove", x: 200, y: 200 };
    standNextTo(S, grove);
    S.keys.left = true; frames(20); S.keys.left = false;
    /* 配额内：groves +1、applyItemReward 被以 { healPercent, card:"blue" } 调用、果树不消失 */
    assert.strictEqual(st.groves, 1, "果树配额该 +1");
    const rewardCall = calls.find((c) => c.fn === "applyItemReward" && c.r && c.r.card === "blue");
    assert.ok(rewardCall, "果树该调 applyItemReward({ card: 'blue' })（蓝碎片走这一口）");
    assert.ok(rewardCall && rewardCall.r.healPercent === HEAL, "果树回血比例该取 GROVE_HEAL，不抄第二份");
    assert.ok(S.ents.some((e) => e.id === "groveTest"), "果树不消失（摘过了只是不再响）");
    /* 满配额：把配额顶到上限、清掉 hush 旗，再踩——只提示不发放 */
    calls.length = 0;
    st.groves = QUOTA;
    grove.groveHush = false;
    standNextTo(S, grove);
    S.keys.left = true; frames(20); S.keys.left = false;
    assert.strictEqual(st.groves, QUOTA, "满配额后不该再 +1（否则配额形同虚设）");
    assert.ok(!calls.some((c) => c.fn === "applyItemReward" && c.r && c.r.card === "blue"),
        "满配额再踩还掉碎片：果树变无限蓝碎晶");
    assert.ok(calls.some((c) => c.fn === "log" && /摘完了/.test(c.m)), "满配额该提示「摘完了」，而不是闷声不响");
});

/* ---------- 🔥 篝火的礼数：一件要人站着，其余照旧踩过即得 ----------
   它回的是血与蓝，"歇一手"不该花在一次路过身上；宝箱与药草那是「捡」，边走边拿才顺。 */
test("🔥 篝火要站定才烧：贴着走一整段一帧都不结算，停步那一帧才结清；宝箱移动中照旧能捡", () => {
    GameMap.show();
    const S = GameMap.state;
    const shrine = S.ents.find((e) => e.kind === "shrine");
    const chest = S.ents.find((e) => e.kind === "chest");

    standNextTo(S, shrine);
    S.keys.left = true;
    frames(6);                                   /* 约 13px：还在触发圈里，但这一帧人动着 */
    S.keys.left = false;
    assert.ok(S.ents.some((e) => e.id === shrine.id), "从火堆上跑过去就把篝火歇掉了");
    assert.ok(!calls.some((c) => c.fn === "applyItemReward"), "移动中不该结篝火这一手");

    standNextTo(S, shrine);
    frames(1);
    assert.ok(!S.ents.some((e) => e.id === shrine.id), "站定了篝火仍未结算");
    assert.ok(calls.some((c) => c.fn === "applyItemReward"), "篝火没结回血回蓝的账");

    /* 同一条闸门不适用于宝箱：只拦篝火那一件 */
    calls.length = 0;
    standNextTo(S, chest);
    S.keys.left = true;
    frames(6);
    S.keys.left = false;
    assert.ok(!S.ents.some((e) => e.id === chest.id), "移动中把宝箱也拦下来了");
    assert.ok(calls.some((c) => c.fn === "applyItemReward"), "边走边捡的宝箱没结算");
});

test("野怪被打光后会重新聚集，且补刷的怪只给经验", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    const wildOf = (st2) => st2.filter((e) => e.kind === "enemy" && !e.unique);
    /* 把地形刷出来的野怪全记成已清理，等价于「这片被扫荡过」 */
    st.cleared = wildOf(S.ents).map((e) => e.id);
    GameMap.ensure(true);
    for (let i = 0; i < 5 && wildOf(GameMap.state.ents).length < 3; i++) GameMap.refreshEntities("rat");

    const roam = wildOf(GameMap.state.ents);
    assert.ok(roam.length >= 3, "打光后没有补员：" + roam.length);
    assert.ok(roam.every((e) => e.roam), "补回来的应该都带补刷标记");
    assert.ok(st.roam.every((r) => ["normal", "demon", "captain"].includes(r.tier)), "补刷不该造领袖/王");
    roam.forEach((e) => {
        const d = Math.abs(Math.floor(e.x / TILE) - Math.floor(S.player.x / TILE))
            + Math.abs(Math.floor(e.y / TILE) - Math.floor(S.player.y / TILE));
        assert.ok(d >= 5, "补刷的怪贴脸出现（离玩家 " + d + " 格）");
    });

    /* 补刷怪被杀：记录消失、击杀照记，但不掉补给（0.99 也不命中掉落档） */
    const prey = roam[0];
    winBattle(prey, [0.99]);
    assert.strictEqual(st.kills, 1, "补刷怪的击杀没有记账");
    assert.strictEqual(st.bonus.length, 0, "补刷的野怪不该掉补给");
    assert.ok(!st.roam.some((r) => r.id === prey.id), "被击杀的补刷记录没有清除");
    assert.ok(!st.cleared.includes(prey.id), "补刷记录不该混进地形 cleared");
});

test("一次性奖励不随野怪补员复活", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    const chests = S.ents.filter((e) => e.kind === "chest" || e.kind === "shrine");
    st.cleared = S.ents.filter((e) => e.kind === "enemy" && !e.unique).map((e) => e.id);
    st.opened = chests.map((e) => e.id);
    GameMap.ensure(true);
    const after = GameMap.state.ents.filter((e) => e.kind === "chest" || e.kind === "shrine");
    assert.deepStrictEqual(after.map((e) => e.id), [], "补员刷新的同时把已开箱的奖励又发了一遍");
    assert.strictEqual(GameMap.state.map.variant, 0, "地形不该被换掉");
});

test("领袖全灭后王座结界自动解除；unique 死亡后从图上移除", () => {
    GameMap.show();
    const S = GameMap.state;
    GAME.deadUniques.push("rat_prince", "rat_princess");
    GameMap.refreshEntities("rat");
    assert.ok(!S.ents.some((e) => e.tier === "prince" || e.tier === "princess"), "已死亡的领袖应消失");
    const king = S.ents.find((e) => e.tier === "king");
    assert.ok(king && !king.locked, "领袖全灭后王座应解锁");
});

test("数据缺号的敌人（如辰龙无公主）不会生成实体", () => {
    globalThis.currentChapterIndex = () => 12;
    GAME.mapState.dragon = { cleared: [], opened: [] };
    GameMap.ensure(true);
    const S = GameMap.state;
    assert.strictEqual(S.zid, "dragon");
    assert.ok(!S.ents.some((e) => e.enemyId === "dragon_princess"), "不应存在数据里没有的敌人");
});

/* ---------- 击杀掉落补给 ---------- */
const realRandom = Math.random;
function withRandom(values, fn) {
    let i = 0;
    Math.random = () => (i < values.length ? values[i++] : values[values.length - 1] || 0);
    try { return fn(); } finally { Math.random = realRandom; }
}

/* 走完整链路：摆好 pending + mapEncounter 并宣布胜利。
 * 注意 battleActive 属于战斗层，这里要自己复位，否则地图主循环会一直冻结输入。 */
function winBattle(foe, rndValues) {
    const S = GameMap.state;
    S.pending = { entityId: foe.id, safeX: 10, safeY: 10 };
    GAME.battleActive = true;
    GAME.mapEncounter = { zid: S.zid, entityId: foe.id };
    withRandom(rndValues, () => GameMap.onBattleResolved(true));
    GAME.battleActive = false;
    GAME.mapEncounter = null;
    return foe;
}

test("击败敌人后尸体附近出现补给，且奖励数值随击杀数增长", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    const foe = winBattle(S.ents.find((e) => e.kind === "enemy" && e.tier === "captain"), [0, 0.5]);

    assert.strictEqual(st.kills, 1, "击杀数没有累计");
    assert.strictEqual(st.bonus.length, 1, "必胜档位没有掉出补给");
    const drop = st.bonus[0];
    assert.ok(["chest", "shrine"].includes(drop.kind));
    assert.ok(Number.isInteger(drop.x) && Number.isInteger(drop.y), "落点必须是整格");
    assert.ok(Math.abs(drop.x * TILE + TILE / 2 - foe.x) / TILE <= 6.5, "落点应离尸体不远");
    assert.ok(S.ents.some((e) => e.id === drop.id), "掉出的补给没有出现在地图上");
    assert.ok(S.ents.find((e) => e.id === drop.id).dropMark, "掉出的补给不透雾常显：日志说了「滚落一盏灯」，地图上却看不见它在哪儿");
    assert.ok(Object.keys(drop.reward).length, "补给没有奖励数值");

    /* 第二只：档位抬高，同一份基础奖励只会更肥 */
    const before = drop.reward;
    winBattle(S.ents.find((e) => e.kind === "enemy" && e.tier === "demon"), [0, 0.5]);
    assert.strictEqual(st.kills, 2);
    const after = st.bonus[1].reward;
    const key = Object.keys(before)[0];
    if (Object.keys(after).includes(key)) {
        assert.ok(after[key] >= before[key], `击杀越多奖励越低：${before[key]} → ${after[key]}`);
    }
    assert.strictEqual(els["map-kills"].textContent, "2（补给 +16%）", "HUD 没显示击杀档位");
    GAME.stats = Object.assign({}, GAME.stats, { losses: 2 });
    GameMap.updateHud(true);
    /* 💀 战败次数不再上大地图 HUD：那一行报的是「这一界还剩什么」，而输过几场是整局的账。
       数据照记在 stats.losses，读它的那张脸是 📊 统计面板 */
    assert.ok(!els["map-losses"], "大地图 HUD 又长出 💀 战败读数");
    assert.strictEqual(GAME.stats.losses, 2, "战败次数不再记账");
    /* HUD 那三个数只数看得见的：迷雾外的敌人不该报成一个此刻找不到的总数。
       雾的开关是模块级状态，前面的探针用例把它关了——这条要的是雾开着的口径，自己拧开，末了按原样关回去 */
    const foesAll = S.ents.filter((e) => e.kind === "enemy" && !e.locked).length;
    GameMap.setFogEnabled(true);
    GameMap.updateHud(true);
    assert.ok(foesAll > 0 && Number(els["map-foes"].textContent) < foesAll,
        `迷雾还开着，HUD 却把视野外的 ${foesAll} 只敌人一起报了`);
    GameMap.setFogEnabled(false);
    GameMap.updateHud(true);
    assert.strictEqual(Number(els["map-foes"].textContent), foesAll, "关掉迷雾后 HUD 没有数回全量");
});

test("没命中掉落概率时只累计击杀数，场上不凭空多出补给", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    winBattle(S.ents.find((e) => e.kind === "enemy" && e.tier === "normal"), [0.99]);
    assert.strictEqual(st.kills, 1, "未掉落时也应记一次击杀（奖励档位靠它涨）");
    assert.strictEqual(st.bonus.length, 0);
    assert.ok(!S.ents.some((e) => String(e.id).startsWith("bonus")), "不该出现掉落实体");
});

test("本章还没灯时击杀可掉照妖灯，拾取即扩视野", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    winBattle(S.ents.find((e) => e.kind === "enemy" && e.tier === "captain"), [0]);
    const lamp = st.bonus.find((b) => b.kind === "lamp");
    assert.ok(lamp, "低随机值应命中掉灯档位");
    const ent = S.ents.find((e) => e.id === lamp.id);
    assert.ok(ent && ent.kind === "item" && ent.item === "lamp", "掉灯没有以灯的形式出现在场上");
    S.player.x = ent.x + 20; S.player.y = ent.y;
    S.lockUntil = 0;
    S.keys.left = true; frames(20); S.keys.left = false;
    assert.strictEqual(st.inv.lamp, 1, "拾取掉灯后应点亮视野");
});

test("照妖灯视野成圆：无灯脚下十字，半径＝盏数那一档没加成时仍是一盏 r1、三盏 r3、十盏封顶", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    const midX = Math.floor(globalThis.GameMapData.MAP_W / 2), midY = Math.floor(globalThis.GameMapData.MAP_H / 2);
    S.player.x = midX * TILE + TILE / 2;   /* 挪到地图正中，免得光圆被边缘裁掉；幅面按当前章现取 */
    S.player.y = midY * TILE + TILE / 2;
    const litTiles = () => {
        frames(1);
        let n = 0, cells = [];
        for (let i = 0; i < S.fov.length; i++) if (S.fov[i]) { n++; cells.push(i); }
        return { n, cells };
    };
    const center = midY * globalThis.GameMapData.MAP_W + midX;
    assert.strictEqual(litTiles().n, 5, "无灯应只有脚下十字 5 格");
    st.inv.lamp = 1;
    assert.strictEqual(litTiles().n, 9, "一盏灯应是半径 1 的圆盘（3×3 九宫格）= 9 格");
    st.inv.lamp = 2;
    assert.strictEqual(litTiles().n, 21, "两盏灯应是半径 2 的圆盘 = 21 格");
    st.inv.lamp = 3;
    assert.strictEqual(litTiles().n, 37, "三盏灯应是半径 3 的圆盘 = 37 格");
    st.inv.lamp = 40;   /* 子鼠是 SMALL 档、半径加成 0，所以封顶仍是 10：不该被灯数堆到全图裸奔 */
    const big = litTiles();
    assert.ok(big.n > 300 && big.n < S.fov.length, "十盏封顶后应是大圆盘但不覆盖全图");
    assert.ok(big.cells.includes(center), "光圆应盖住脚下中心格");
});

test("动态皮肤开关：无 SpriteSkin 环境下开启也不炸，照常走 emoji 链", () => {
    GameMap.show();
    GameMap.setSkinEnabled(true);
    try {
        frames(5);                       /* 贴花与玩家绘制分支在缺 skin.js 时应静默回退 */
        assert.ok(true);
    } finally {
        GameMap.setSkinEnabled(false);
    }
    frames(2);
});

test("击败公主后本章记忆层永久探明、当前视野仍归灯，读档净化也保留 rev", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    const princess = S.ents.find((e) => e.tier === "princess");
    assert.ok(princess, "地图缺少公主");
    winBattle(princess, [0.99]);
    assert.strictEqual(st.rev, 1, "公主陨落应触发整章探明");
    frames(1);
    const n = S.fog.length;
    assert.strictEqual(S.fog.filter((v) => v).length, n, "记忆层应覆盖整张地图");
    /* 「此刻看得清几格」不跟着一起涨：这笔奖发的是地图知识，不是免灯的视野。
       曾经两张一起填，于是每位领袖一死，后半界的照妖灯、🦉 暗界判据、💡 开眼当场集体作废 */
    const lit = S.fov.filter((v) => v).length;
    assert.ok(lit > 0 && lit < n, `领袖陨落后当前视野仍应只到灯圈，实得 ${lit}/${n}`);
});

test("同屏未拾取的补给有上限，不会越攒越多", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    st.bonus.push(
        { id: "b1", kind: "chest", x: 2, y: 2, reward: { healPercent: 0.1 } },
        { id: "b2", kind: "chest", x: 30, y: 2, reward: { healPercent: 0.1 } },
        { id: "b3", kind: "shrine", x: 2, y: 20, reward: { healPercent: 0.1 } },
        { id: "b4", kind: "shrine", x: 30, y: 20, reward: { healPercent: 0.1 } }
    );
    winBattle(S.ents.find((e) => e.kind === "enemy" && e.tier === "king"), [0]);
    assert.strictEqual(st.bonus.length, 4, "封顶后不应再掉落");
    assert.strictEqual(st.kills, 1);
});

test("击败王后跨入下一章：旧章的击杀不在新地形掉补给", () => {
    GameMap.show();
    const S = GameMap.state;
    const king = S.ents.find((e) => e.tier === "king");
    S.pending = { entityId: king.id, safeX: 10, safeY: 10 };
    GAME.battleActive = true;
    GAME.mapEncounter = { zid: S.zid, entityId: king.id };
    globalThis.currentChapterIndex = () => 2;      // 战斗结算时章节已经推进
    withRandom([0], () => GameMap.onBattleResolved(true));
    GAME.battleActive = false;
    assert.strictEqual(S.zid, "ox", "应已经换到下一章地图");
    assert.deepStrictEqual(GAME.mapState.rat.bonus, [], "旧章不该写入掉落");
    assert.deepStrictEqual(GAME.mapState.ox.bonus, [], "新章地图不该凭空出现上一章的补给");
    assert.ok(!S.ents.some((e) => String(e.id).startsWith("bonus")));
});

test("掉落的补给拾取后计入 opened，重建地图不再刷新", () => {
    GameMap.show();
    let S = GameMap.state;
    const st = GAME.mapState.rat;
    winBattle(S.ents.find((e) => e.kind === "enemy" && e.tier === "captain"), [0, 0.5]);
    const drop = st.bonus[0];
    assert.ok(drop);

    S = GameMap.state;
    const pickup = S.ents.find((e) => e.id === drop.id);
    S.player.x = pickup.x + 20; S.player.y = pickup.y;
    S.lockUntil = 0;
    S.keys.left = true; frames(20); S.keys.left = false;
    assert.ok(st.opened.includes(drop.id), "拾取后未记录为已开启");
    assert.ok(!GameMap.state.ents.some((e) => e.id === drop.id), "拾取后仍留在场上");

    /* 重开页面：已开启的掉落不该再出现 */
    GameMap.resetAll(true);
    GameMap.show();
    assert.ok(!GameMap.state.ents.some((e) => e.id === drop.id), "已开启的掉落在重建后刷新了");
});

/* ---------- 复仇标记 ---------- */
test("逃走的敌人会在同种怪头顶挂 💢，撞上它才带走复仇者", () => {
    GAME.revengeQueue = ["rat_demon"];
    GameMap.show();
    GameMap.setFogEnabled(false);   /* 同上：绘制探针不受 1 格视野的迷雾遮蔽 */
    const S = GameMap.state;
    const ctx = els["map-canvas"].getContext("2d");
    const marked = S.ents.find((e) => e.enemyId === "rat_demon");
    assert.ok(marked.revenge, "队列里的敌人没有标记");
    assert.ok(!S.ents.find((e) => e.enemyId === "rat_normal").revenge, "没被复仇的怪也标了");

    /* 拉进镜头内但不接触，单独验证绘制 */
    marked.x = S.player.x + 8;
    marked.y = S.player.y + 70;
    S.ents = [marked];
    S.lockUntil = 0;
    ctx.draws.length = 0;
    frames(1);
    assert.ok(ctx.draws.some((d) => d.text === "💢"), "复仇标记没有被画出来");

    standNextTo(S, marked);
    frames(4);
    const hit = calls.find((c) => c.fn === "startBattleOnMap");
    assert.ok(hit, "接触带标记的敌人后没有发起战斗");
    assert.strictEqual(hit.revengeId, "rat_demon", "标记没有把复仇者指向自己");
});

test("没被标记的敌人不会替别的复仇者开门", () => {
    GAME.revengeQueue = ["rat_demon"];
    GameMap.show();
    const S = GameMap.state;
    standNextTo(S, S.ents.find((e) => e.enemyId === "rat_normal"));
    frames(4);
    const hit = calls.find((c) => c.fn === "startBattleOnMap");
    assert.ok(hit, "接触敌人后没有发起战斗");
    assert.strictEqual(hit.revengeId, null, "没有标记却交出了复仇种子");
});

/* ---------- 💢📨 游荡复仇体反过来递一张帖（2026-11-07） ----------
   只有 build 里 rev_<rid> 那一型问这一句：弹窗借 ✂️ 那一副现成架子（GameUI.askCarve 桩），
   答复交回同一个收口 GameMap.respondCarve。用例钉五件事：
   ① 贴脸递出的是一张 📨，不是当场开仗；② 不接时复仇队列与行囊一个数都不动、宿主原位不散、
   hush 让同一拍不重播（走开一步再回来才问下一轮）；③ 接了走的是既有开战链（revengeId 点名
   ＋revengeOnly 照原样）；④ 反例锁：同种点位上挂 💢 的那一只照旧踩上即战，脸上也不多一枚 📨；
   ⑤ 这一族仍不在猜拳桌上，且页面没挂弹窗时不许退化成「按了没反应」。
   复现口径：鼠王子逃进队列，人已经站在牛界的图上——本界没有同种点位，宿主才会刷出来。 */
function revengeHostWorld(idx) {
    const w = {
        prevChapter: globalThis.currentChapterIndex,
        prevUI: globalThis.GameUI,
        prevBag: GAME.bag,
        asks: []
    };
    globalThis.currentChapterIndex = () => idx;
    globalThis.GameUI = { askCarve: (info) => { w.asks.push(info); return true; } };
    GAME.revengeQueue = ["rat_prince"];
    GAME.bag = { snack: 0, letter: 2 };   /* 玩家手里先有两封 📨 请战帖：这一手一涨一跌都是 bug */
    GameMap.show();
    w.S = GameMap.state;
    w.host = w.S.ents.find((e) => e.revengeHost);
    return w;
}
function revengeHostRelease(w) {
    globalThis.currentChapterIndex = w.prevChapter;
    if (w.prevUI) globalThis.GameUI = w.prevUI; else delete globalThis.GameUI;
    GameMap.state.pendingLetter = null;   /* 挂着的那一问跟着桩一起收掉：漏给下一条就是「按了没反应」 */
    GAME.bag = w.prevBag;
}

test("💢📨 贴到游荡复仇体跟前先是一张 📨：问的是接不接，不是当场开仗", () => {
    const w = revengeHostWorld(2);
    try {
        const S = w.S, host = w.host;
        assert.ok(host, "队列里躺着鼠王子、人却在牛界的图上：本该刷出一只游荡复仇宿主");
        assert.strictEqual(host.enemyId, "rat_prince", "宿主点的不是那一位");
        assert.ok(String(host.emoji).startsWith("💢📨"), "宿主脸上少了那枚 📨：玩家隔着两格看不出这一只会开口问");
        assert.strictEqual(host.revenge, true, "宿主的复仇旗掉了：triggerBattle 那一份 revengeId 会跟着空掉");
        /* 绘制层：那枚 📨 是跟着脸拼出来的一串（与 💢／📣／🚩 同一族画法），不另起第三种角标。
           摆到两格之外再画：贴脸那一档会把这一帧变成「问一句」，就量不到脸了 */
        GameMap.setFogEnabled(false);
        host.x = S.player.x + 70; host.y = S.player.y + 70;
        S.ents = [host]; S.lockUntil = 0;
        const ctx = els["map-canvas"].getContext("2d");
        ctx.draws.length = 0;
        frames(1);
        assert.ok(ctx.draws.some((d) => d.text === "💢📨🤴"), "宿主那张脸没把 📨 一起画出来：玩家只看得到 💢，不知道它会递帖");
        assert.strictEqual(w.asks.length, 0, "隔着两格就把帖递出去了：这一问只该在贴脸时开");
        /* 贴脸：先问，不打 */
        standNextTo(S, host);
        frames(1);
        assert.strictEqual(w.asks.length, 1, "贴到宿主跟前没递出那一张 📨：这一手本该先问一句");
        assert.ok(!calls.some((c) => c.fn === "startBattleOnMap"), "没等玩家回答就开仗：递帖被做成了照旧踩上即战");
        assert.strictEqual(S.pendingLetter, host, "那一问没挂上 pending：下一帧会叠出第二问");
        frames(4);   /* 弹窗挂着不动：一帧一问才叫重播，这里必须跨过几帧再数 */
        assert.strictEqual(w.asks.length, 1, "弹窗挂着又叠第二问：那一屏只许一问的闸没关上");
        const info = w.asks[0];
        assert.ok(/📨/.test(info.title || ""), "弹窗标题没认那一张 📨");
        assert.ok((info.body || "").includes(host.label), "弹窗没点名是哪一位在递帖");
        assert.match(info.yes || "", /📨/, "点头那枚按钮没写明是「接帖」");
        /* 摇头那枚按钮页面上写死是「🙅 先不用」（弹窗架子借的是 ✂️ 那一副），
           所以正文必须把那句按钮念到，否则玩家看到的是一句对不上按钮的话 */
        assert.ok(/先不用/.test(info.cost || "") && /等/.test(info.cost || ""), "摇头那一路没把「先不用＝它接着等」讲清");
        assert.deepStrictEqual(GAME.revengeQueue, ["rat_prince"], "光问一句就动了复仇队列");
        assert.strictEqual(GAME.bag.letter, 2, "它递来的那张帖动了我手里的 📨：这一手不碰请战帖那本账");
        /* 接：走既有 triggerBattle，revengeId 点名与 revengeOnly 照原样 */
        calls.length = 0;
        GameMap.respondCarve(true);
        assert.strictEqual(S.pendingLetter, null, "答完还挂着 pending：下一问会被这道闸吞掉");
        const hit = calls.filter((c) => c.fn === "startBattleOnMap");
        assert.strictEqual(hit.length, 1, "点头之后没开仗：这一问把开战链整个吞了");
        assert.strictEqual(hit[0].entityId, host.id, "开的不是一场挂在该宿主点位上的仗");
        assert.strictEqual(hit[0].revengeId, "rat_prince", "revengeId 没点名：复仇者会从别的种子里冒出来");
        assert.strictEqual(hit[0].revengeOnly, true, "revengeOnly 没递上去：这一仗会连带本界别的杂兵");
        assert.strictEqual(GAME.bag.letter, 2, "接了它递的帖却扣了我自己一封 📨：那不是我花出去的");
    } finally { GameMap.setFogEnabled(true); revengeHostRelease(w); }
});

test("💢📨 点「不接」：队列一字不动、宿主仍在原位，同一拍不重播、走开一步再回来才问下一轮", () => {
    const w = revengeHostWorld(2);
    try {
        const S = w.S, host = w.host;
        assert.ok(host, "夹具：没刷出游荡宿主，后面那一路没有对象");
        const x0 = host.x, y0 = host.y;
        standNextTo(S, host);
        frames(1);
        assert.strictEqual(w.asks.length, 1, "夹具：贴脸没递帖");
        calls.length = 0;
        GameMap.respondCarve(false);
        assert.strictEqual(S.pendingLetter, null, "摇头之后还挂着 pending");
        assert.strictEqual(w.asks.length, 1, "摇头那一下又叠了一问");
        assert.deepStrictEqual(GAME.revengeQueue, ["rat_prince"],
            "不接那一下动了复仇队列：种子会被「没点名就吃队首」那一手顺走，玩家读到的是它自己没了的 bug");
        assert.strictEqual(GAME.revengeQueue.length, 1, "不接那一下缩短了队列长度");
        assert.ok(S.ents.indexOf(host) !== -1, "不接就把它撤下场：它还该站在原地等");
        assert.strictEqual(host.x, x0, "不接那一手把宿主挪了位（横轴）");
        assert.strictEqual(host.y, y0, "不接那一手把宿主挪了位（纵轴）");
        assert.strictEqual(host.revengeHush, true, "摇头没挂 hush：贴着脸会一帧一问");
        assert.ok(!calls.some((c) => c.fn === "startBattleOnMap"), "不接却开了仗");
        assert.strictEqual(GAME.bag.letter, 2, "不接那一下也动了手里的 📨");
        /* 贴着不重播：跨过整个接触锁窗口也不许再递第二次 */
        S.lockUntil = 0;
        frames(120);
        assert.strictEqual(w.asks.length, 1, "贴着脸重播这一问——玩家根本没挪过步");
        /* 出圈：沉默解除，但这一拍没有帖可递 */
        S.player.x = host.x + 3 * TILE;
        S.lockUntil = 0;
        frames(2);
        assert.strictEqual(host.revengeHush, false, "走开一步没解除沉默：下一次它永远不问");
        assert.strictEqual(w.asks.length, 1, "走出圈的路上又把帖递了一次");
        /* 再回来：才问下一轮 */
        standNextTo(S, host);
        frames(1);
        assert.strictEqual(w.asks.length, 2, "走开一步再回来不问下一轮：摇头成了永久沉默");
        assert.deepStrictEqual(GAME.revengeQueue, ["rat_prince"], "第二问又把队列动了一下");
        assert.ok(!calls.some((c) => c.fn === "startBattleOnMap"), "第二问自己把仗开了");
        assert.strictEqual(GAME.bag.letter, 2, "第二问动了手里的 📨");
        GameMap.respondCarve(false);   /* 最后一问答掉：不许把 pending 漏到下一条用例 */
    } finally { revengeHostRelease(w); }
});

test("💢📨 弹窗挂着这段时间里种子被别的仗顺走：点「接」也不许凭空开一场不记账的仗", () => {
    const w = revengeHostWorld(2);
    try {
        const S = w.S, host = w.host;
        assert.ok(host, "夹具：没刷出游荡宿主");
        standNextTo(S, host);
        frames(1);
        assert.strictEqual(w.asks.length, 1, "夹具：贴脸没递帖");
        /* 另一场遭遇把那颗种子顺走了：refreshEntities 认队列里没有它，宿主当场散 */
        GAME.revengeQueue = [];
        GameMap.refreshEntities("ox");
        assert.ok(S.ents.indexOf(host) === -1, "夹具：种子没了宿主却还在（下面那一路就没有对象）");
        calls.length = 0;
        GameMap.respondCarve(true);
        assert.strictEqual(S.pendingLetter, null, "宿主已下场却还挂着 pending");
        assert.ok(!calls.some((c) => c.fn === "startBattleOnMap"), "点位都没了还凭空开一场：那是不记账的仗");
        assert.deepStrictEqual(GAME.revengeQueue, [], "作废的那一手把队列又填回去了一颗");
        assert.strictEqual(GAME.bag.letter, 2, "作废的那一手也动了手里的 📨");
    } finally { revengeHostRelease(w); }
});

test("💢 反例锁：同种点位上挂着复仇旗的那一只照旧踩上即战——不多一问、脸上也不多一枚 📨", () => {
    const prevUI = globalThis.GameUI;
    const asks = [];
    globalThis.GameUI = { askCarve: (info) => { asks.push(info); return true; } };
    try {
        GAME.revengeQueue = ["rat_demon"];
        GameMap.show();
        const S = GameMap.state;
        const marked = S.ents.find((e) => e.enemyId === "rat_demon");
        assert.ok(marked.revenge, "夹具：本界的同种点位没挂上复仇旗");
        assert.ok(!marked.revengeHost, "夹具：挂旗的普通点位被当成了游荡宿主");
        assert.ok(!String(marked.emoji).includes("📨"), "普通点位脸上多出 📨：把「照旧踩上即战」那一型悄悄换成了问一句");
        assert.strictEqual(S.ents.filter((e) => e.revengeHost).length, 0, "杂兵档的种子也刷出了游荡宿主");
        standNextTo(S, marked);
        frames(4);
        assert.strictEqual(asks.length, 0,
            "挂着复仇旗的普通怪也弹窗：既有「撞上被标记的那只才带走复仇者」那条契约被悄悄改掉了");
        const hit = calls.filter((c) => c.fn === "startBattleOnMap");
        assert.strictEqual(hit.length, 1, "踩上没开仗：这一型被改成了问一句");
        assert.strictEqual(hit[0].revengeId, "rat_demon", "点名没落到这只同种点位上");
        assert.strictEqual(hit[0].revengeOnly, false, "普通点位被当成了复仇宿主：这一仗会被剔成只打本体");
    } finally {
        if (prevUI) globalThis.GameUI = prevUI; else delete globalThis.GameUI;
        GameMap.state.pendingLetter = null;   /* 不许把这手挂账漏给下一条用例 */
    }
});

test("💢📨 页面没挂弹窗架子时不许变成「按了没反应」：照旧直接开仗，且这一族仍不在猜拳桌上", () => {
    const w = revengeHostWorld(2);
    delete globalThis.GameUI;
    try {
        const S = w.S, host = w.host;
        assert.ok(host, "夹具：没刷出游荡宿主");
        assert.strictEqual(GameMap.gambleGate(host.id), false,
            "复仇宿主上了猜拳桌：接完那一仗的结算顺序会被掷骰插到后面");
        standNextTo(S, host);
        frames(4);
        const hit = calls.filter((c) => c.fn === "startBattleOnMap");
        assert.strictEqual(hit.length, 1, "没挂弹窗时它变成了一只按了没反应的怪：既有行为不许退化成空转");
        assert.strictEqual(hit[0].revengeId, "rat_prince", "回落那一手把复仇点名弄丢了");
        assert.strictEqual(hit[0].revengeOnly, true, "回落那一手把 revengeOnly 弄丢了");
        assert.deepStrictEqual(GAME.revengeQueue, ["rat_prince"], "开战前那一步（护栏环境）动了队列");
    } finally { revengeHostRelease(w); }
});


/* 两问不许叠一屏：递帖与砍砸借的是同一副弹窗架子，所以递帖挂着时砍砸那一族必须闭嘴。
   挑未羊这一界是因为它两样都有（CARVE_CHAPTERS.sheep = rock，鼠王子在本界又没有同种点位）；
   CHAPTER_ORDER 里未羊排第六（那张表不是生肖序，别按子丑寅卯数）。
   这一条是刀验补出来的：把 tryCarve 头上那句 `if (S.pendingLetter) return;` 拆掉，
   上面五条用例一条都不红——它们只站在宿主跟前，从来没走到砍砸格去过。 */
test("💢📨 递帖那一问挂着时不许再叠一问：走到砍砸格跟前它也开不了口", () => {
    const w = revengeHostWorld(6);
    try {
        const S = w.S, host = w.host;
        assert.ok(host, "夹具：未羊没刷出游荡宿主");
        const carve = S.ents.find((e) => e.kind === "carve");
        assert.ok(carve, "夹具：未羊没摆可砸的岩石（CARVE_CHAPTERS 的开关没接到运行时）");
        const st = GAME.mapState.sheep;
        st.inv.chisel = 1;   /* 兜里有锤凿：砍砸那一问本该弹得起来，下面量到的「没弹」才是闸的功劳 */
        standNextTo(S, host, [carve]);
        frames(1);
        assert.strictEqual(w.asks.length, 1, "夹具：贴脸没递帖");
        assert.strictEqual(S.pendingLetter, host, "夹具：那一问没挂上 pending");
        const MD = globalThis.GameMapData;
        const px = Math.floor(carve.x / TILE), py = Math.floor(carve.y / TILE);
        const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => MD.canWalk(S.map.grid, px + dx, py + dy));
        assert.ok(dir, "夹具：岩石四正邻没有一格站得住人");
        /* 帖还挂在屏上，人已经走到岩石跟前 */
        S.player.x = carve.x + dir[0] * TILE; S.player.y = carve.y + dir[1] * TILE;
        S.lockUntil = 0;
        frames(4);
        assert.strictEqual(w.asks.length, 1, "递帖那一问还挂着，砍砸又弹了第二问：两问叠一屏，玩家答的是哪一问都说不清");
        assert.strictEqual(S.pendingCarve, null, "砍砸抢着挂了 pending：递帖答完之后它永远收不了口");
        assert.strictEqual(S.pendingLetter, host, "砍砸那一手把递帖的 pending 顶掉了");
        assert.strictEqual(st.inv.chisel, 1, "两问叠着的时候把锤凿吞了");
        /* 答掉递帖，砍砸才轮得到开口——这道闸是「这一拍闭嘴」，不是把这一族永久封死 */
        GameMap.respondCarve(false);
        assert.strictEqual(S.pendingLetter, null, "夹具：递帖那一问没收口");
        S.lockUntil = 0;
        frames(2);
        assert.strictEqual(w.asks.length, 2, "递帖答掉之后砍砸仍开不了口：那道闸把这一族永久封死了");
        assert.strictEqual(S.pendingCarve, carve, "第二问没挂上砍砸的 pending");
        GameMap.respondCarve(false);
    } finally { revengeHostRelease(w); }
});

test("移动扬尘：走动时产生尘粒，停下后随时间清空", () => {
    GameMap.show();
    const S = GameMap.state;
    S.player.x = 18 * TILE + TILE / 2;
    S.player.y = 12 * TILE + TILE / 2;
    assert.strictEqual(S.dust.length, 0, "出发前不该有残留尘粒");
    S.keys.right = true; frames(20); S.keys.right = false;
    assert.ok(S.dust.length > 0, "走动 20 帧没有产生扬尘");
    assert.ok(S.dust.length <= 18, "尘粒上限 18 未生效");
    S.ents = [];
    frames(40);   /* 40 帧约 640ms > 尘粒寿命 420ms，全部淡出 */
    assert.strictEqual(S.dust.length, 0, "停下后尘粒没有被清理");
});

test("事件光环：拾取与遇敌入队 S.fx，渲染不抛错", () => {
    GameMap.show();
    const S = GameMap.state;
    S.player.x = 18 * TILE + TILE / 2;
    S.player.y = 12 * TILE + TILE / 2;
    const lamp = { id: "lampFx", kind: "item", item: "lamp", x: S.player.x + 20, y: S.player.y };
    standNextTo(S, lamp);
    frames(2);
    assert.ok(S.fx.length > 0, "拾灯没有生成扩散光环");
    S.ents = [];
    frames(60);  /* 推进约 960ms > 光环寿命 800ms，全部出队且不抛错 */
    assert.ok(S.fx.length === 0, "光环到期后未出队");
});

test("生肖村民：每章恰好一位，走近触发对话且带名字标签", () => {
    let opened = null, closeTalk = null;
    globalThis.GameNpcTalk = { open: (e, onClose) => { opened = e; closeTalk = onClose || null; return true; }, isTalking: () => false, nameOf: () => "测试村民" };
    try {
        GameMap.show();
        const S = GameMap.state;
        /* 🧭 罗盘匠也挂 kind:"npc"（借的是同一套搭话管线），但他不是生肖村民：这里只数村民 */
        const npcs = S.ents.filter((e) => e.kind === "npc" && !e.giver);
        assert.strictEqual(npcs.length, 1, "每章应恰好一位生肖村民");
        const npc = npcs[0];
        assert.strictEqual(npc.label, "测试村民", "NPC 应挂村民名字标签");
        assert.ok(npc.emoji.length > 0, "NPC 应有生肖头像");

        standNextTo(S, npc);
        frames(2);
        assert.strictEqual(opened, npc, "走近后没有触发对话");
        assert.ok(S.lockUntil > 0, "对话后应有短暂输入锁");
        assert.ok(closeTalk, "open 应收到「对话关闭」回调");
        assert.strictEqual(npc.talkHush, undefined, "对话打开时不该就挂沉默");

        /* 说完后贴着脸站着：不该自动再播一遍。旧的 12 秒秒表换成「离开过触发圈」重新上膛 */
        closeTalk();
        S.lockUntil = 0;
        opened = null;
        frames(2);
        assert.strictEqual(opened, null, "还站在搭话圈里就该闭嘴，不该连环重播对话");

        /* 走开一步（沉默重新上膛）再回到正对的邻格：委托进度、复命都得能再问一遍 */
        S.player.x = npc.x + TILE * 2;
        frames(2);
        S.player.x = npc.x + TILE;
        frames(2);
        assert.strictEqual(opened, npc, "离开过触发圈再回到邻格，村民不该还沉默着");
    } finally {
        delete globalThis.GameNpcTalk;
    }
});

test("灯笼按本章模板撒：地上不再撒钥匙", () => {
    GameMap.show();
    const ents = GameMap.state.map.entities;
    assert.strictEqual(ents.filter((e) => e.kind === "item" && e.item === "key").length, 0, "钥匙不该再躺在地上");
    /* 第一章是常规档、又是 SMALL 小图（系数 1），所以这里是 8 盏；灯数按「档位基准 × 本章图幅系数」
       逐章不同，查的是 budgetFor 而不是基准表——查基准表等于验的是那张纸，不是地上撒了几盏 */
    const budget = GameMapData.budgetFor("rat");
    assert.strictEqual(ents.filter((e) => e.kind === "item" && e.item === "lamp").length, budget.lamp, "本章灯数应与配点模板一致");
});

test("满十盏后拾灯化作气血灵力补给，灯数不再涨", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    st.inv.lamp = 10;
    GAME.player.hp = 50;
    GAME.player.mp = 10;
    const lamp = { id: "lampFull", kind: "item", item: "lamp", x: 0, y: 0 };
    standNextTo(S, lamp);
    frames(3);
    assert.strictEqual(st.inv.lamp, 10, "封顶后灯数不该再涨");
    assert.ok(GAME.player.hp > 50, "满灯拾灯应化作回血补给");
    assert.ok(GAME.player.mp > 10, "满灯拾灯应化作回蓝补给");
});

test("输入锁不吞搭话：拾取/开战挂锁期间贴脸村民仍应触发对话", () => {
    let opened = null;
    globalThis.GameNpcTalk = { open: (e) => { opened = e; return true; }, isTalking: () => false, nameOf: () => "测试村民" };
    try {
        GameMap.show();
        const S = GameMap.state;
        const npc = S.ents.filter((e) => e.kind === "npc")[0];
        S.lockUntil = (S.lastTs || 0) + 5000;   /* 模拟路过灯座后挂上的全局接触锁 */
        standNextTo(S, npc);
        frames(2);
        assert.strictEqual(opened, npc, "锁定期内贴脸村民却不搭话（穿过 NPC 没反应的原始 bug）");
    } finally {
        delete globalThis.GameNpcTalk;
    }
});

test("搭话圈单独一档：站在正对的邻格就能开口，隔两格不该自动揽客", () => {
    let opened = null;
    globalThis.GameNpcTalk = { open: (e) => { opened = e; return true; }, isTalking: () => false, nameOf: () => "测试村民" };
    try {
        GameMap.show();
        const S = GameMap.state;
        const npc = S.ents.filter((e) => e.kind === "npc")[0];
        S.ents = [npc]; S.lockUntil = 0;
        /* 一格 32px：旧的 0.72 格（23px）连正对的邻格都够不着，这就是「得踩到一个点」的原始症状 */
        S.player.x = npc.x + TILE; S.player.y = npc.y;
        frames(2);
        assert.strictEqual(opened, npc, "站在村民正对的邻格不触发对话");

        /* 斜着站也是「四周」：斜角邻格中心距 √2 格 ≈45.3px，比正对的 32px 更远一档 */
        opened = null;
        S.player.x = npc.x + TILE; S.player.y = npc.y + TILE;
        frames(2);
        assert.strictEqual(opened, npc, "站在村民斜角的邻格不触发对话");

        opened = null;
        S.player.x = npc.x + TILE * 2;   /* 64px：走出 1.45 格的圈，别把路过变成被拦下 */
        frames(2);
        assert.strictEqual(opened, null, "隔两格也搭话，搭话圈大到没边了");
    } finally {
        delete globalThis.GameNpcTalk;
    }
});

test("接触取最近的那一件：脚下的灯不被远处的村民挤掉，沉默中的村民也不挡道", () => {
    let opened = null;
    globalThis.GameNpcTalk = { open: (e) => { opened = e; return true; }, isTalking: () => false, nameOf: () => "测试村民" };
    try {
        GameMap.show();
        const S = GameMap.state;
        const st = GAME.mapState.rat;
        const npc = S.ents.filter((e) => e.kind === "npc")[0];
        const lamp = { id: "lampNear", kind: "item", item: "lamp", x: 0, y: 0 };

        /* 村民排在数组前面、离玩家 40px；灯排在后面、离玩家 12px——一帧只结一件，该给脚下那件 */
        S.ents = [npc, lamp]; S.lockUntil = 0;
        lamp.x = S.player.x + 12; lamp.y = S.player.y;
        npc.x = S.player.x + 40; npc.y = S.player.y;
        const before = st.inv.lamp;
        frames(1);
        assert.strictEqual(st.inv.lamp, before + 1, "近处的灯被数组序更靠前的村民挤掉：接触判定还在取第一个进圈的");
        assert.strictEqual(opened, null, "同一帧里两件都进圈时，该先结算更近的那件");

        /* 村民刚说完话（沉默中）且排在前面：不该白吃这一帧，把后面的灯一起挡死 */
        opened = null;
        S.ents = [npc, lamp]; S.lockUntil = 0;
        npc.talkHush = true;
        npc.x = S.player.x + 8; lamp.x = S.player.x + 20; lamp.y = S.player.y;
        frames(1);
        assert.strictEqual(st.inv.lamp, before + 2, "沉默中的村民吃掉了整帧，同圈里的灯拾不到");
    } finally {
        delete globalThis.GameNpcTalk;
    }
});

test("💬 可搭话提示与触发圈同一把尺：圈内亮、斜角也算四周、谈过压淡、对话中不举牌", () => {
    let talking = false;
    globalThis.GameNpcTalk = { open: () => true, isTalking: () => talking, nameOf: () => "测试村民" };
    try {
        GameMap.show();
        GameMap.setFogEnabled(false);   /* 贴着玩家的村民本来就在视野里，但探针不该靠运气 */
        const S = GameMap.state;
        const ctx = els["map-canvas"].getContext("2d");
        const npc = S.ents.filter((e) => e.kind === "npc")[0];
        S.ents = [npc]; S.lockUntil = 0;
        npc.talkHush = false;

        /* 判定本身：与 checkContacts 共用 TALK_DIST，所以「牌亮着」＝「走进来就会开口」 */
        S.player.x = npc.x + TILE * 3; S.player.y = npc.y;
        assert.strictEqual(GameMap.talkState(npc), null, "隔着三格就亮牌：牌亮在圈外，走过去却还谈不上");
        S.player.x = npc.x + TILE; S.player.y = npc.y;
        assert.strictEqual(GameMap.talkState(npc), "ready", "正对邻格说得上话，牌却没亮");
        S.player.y = npc.y + TILE;
        assert.strictEqual(GameMap.talkState(npc), "ready", "斜角邻格是「四周」的一部分，牌不该灭");
        assert.strictEqual(GameMap.talkState({ kind: "enemy", x: npc.x, y: npc.y }), null,
            "只有村民头上才有可搭话牌");
        npc.talkHush = true;
        assert.strictEqual(GameMap.talkState(npc), "hushed", "谈过一轮该压淡，不是换个说法");
        npc.talkHush = false;
        talking = true;
        assert.strictEqual(GameMap.talkState(npc), null, "对话正开着还举牌，两层 UI 叠在一起");
        talking = false;

        /* 牌真的画到屏幕上（而不只是有个函数在算） */
        S.player.x = npc.x + TILE; S.player.y = npc.y;
        ctx.draws.length = 0;
        frames(1);
        const lit = ctx.draws.find((d) => d.text === "💬");
        assert.ok(lit, "圈内的村民头顶没画出 💬：判定有人算、没人画");
        assert.strictEqual(lit.alpha, 1, "可搭话的牌画成了半透明，和「谈过了」分不开");

        ctx.draws.length = 0;
        npc.talkHush = true;
        frames(1);
        const dim = ctx.draws.find((d) => d.text === "💬");
        assert.ok(dim, "谈过的村民头顶牌子直接消失：贴着脸毫无反馈，看上去又像是坏了");
        assert.ok(dim.alpha > 0 && dim.alpha < 1, `沉默档的 alpha=${dim.alpha}，没压淡就等于和「随时能谈」同一张牌`);
        npc.talkHush = false;
    } finally {
        delete globalThis.GameNpcTalk;
    }
});

test("委托换钥链：首谈接委托 → 斩妖 3 只复命得钥 → 一章只发一把", () => {
    /* 本用例加载真实 npctalk：对话框只需最小 DOM 桩，Space 键驱动逐句推进。
       Node 里 document.createElement 永非真值，桩必然归本用例所设，收尾也就必然拆干净——
       早先按 hadCreate 决定是否拆桩是反的：上一个用例的残桩会被下一个用例当成"本来就有"，永远没人拆 */
    const doc = globalThis.document;
    doc.createElement = () => ({
        innerHTML: "", textContent: "", style: {},
        classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
        addEventListener: noop,
        querySelector: () => ({ textContent: "", style: {} })
    });
    doc.body = { appendChild: noop };
    const Talk = requireFresh("../js/map/npctalk.js");
    const press = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
    const finishTalk = () => {
        for (let i = 0; i < 80 && Talk.isTalking(); i++) press("Space");
        assert.ok(!Talk.isTalking(), "连续按 Space 应能说完对话");
    };
    const realRandom = Math.random;
    Math.random = () => 0.9;   // 硬币固定落「斩妖」变体：本用例验的是链条，变体分流另有用例
    try {
        GameMap.show();
        const st = GAME.mapState.rat;
        const npc = { id: "npc", kind: "npc", emoji: "🐭" };
        assert.strictEqual(st.keyQuest, 0, "新章委托应从未接");
        assert.ok(Talk.open(npc), "首谈应能打开");
        finishTalk();
        assert.strictEqual(st.keyQuest, 1, "首谈结束应接下委托");
        assert.strictEqual(st.questKind, "kills", "硬币 0.9 应落斩妖变体");
        assert.ok(Talk.open(npc));
        finishTalk();
        assert.strictEqual(st.inv.key, 0, "斩妖未满不该给钥");
        st.kills = 3;
        assert.ok(Talk.open(npc));
        finishTalk();
        assert.strictEqual(st.keyQuest, 2, "复命应完成委托");
        assert.strictEqual(st.inv.key, 1, "复命应授铜生肖钥");
        assert.ok(Talk.open(npc));
        finishTalk();
        assert.strictEqual(st.inv.key, 1, "一章只发一把钥");
    } finally {
        Math.random = realRandom;
        while (Talk.isTalking()) press("Escape");
        delete doc.createElement; delete doc.body;
        delete globalThis.GameNpcTalk;
    }
});

test("🧭 罗盘匠：话读完才摆盘（三局两胜），赢了才落 GAME.compass 并当场存档；输/平不动账、到手后只闲聊", () => {
    const doc = globalThis.document;
    doc.createElement = () => ({
        innerHTML: "", textContent: "", style: {},
        classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
        addEventListener: noop,
        querySelector: () => ({ textContent: "", style: {} })
    });
    doc.body = { appendChild: noop };
    const Talk = requireFresh("../js/map/npctalk.js");
    const press = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
    const finishTalk = () => {
        for (let i = 0; i < 80 && Talk.isTalking(); i++) press("Space");
        assert.ok(!Talk.isTalking(), "连续按 Space 应能说完话");
    };
    /* 猜拳弹窗与存档都只是接线：这里量的是「谁在什么时候把 GAME.compass 改成 true」 */
    const realGamble = globalThis.openGamble, realSave = globalThis.saveGame;
    let asked = null, saved = 0;
    globalThis.openGamble = (req) => { asked = req; return true; };
    globalThis.saveGame = () => { saved++; };
    const was = GAME.compass;
    GAME.compass = false;
    try {
        const g = { id: "compassman", kind: "npc", giver: "compass", emoji: "🧭" };
        assert.ok(Talk.open(g), "罗盘匠该能搭话");
        assert.strictEqual(asked, null, "话还没读完就摆盘：玩家一个字都没听见");
        finishTalk();
        assert.ok(asked && asked.bestOf === 3, "话读完该摆一局三局两胜的猜拳");
        assert.strictEqual(GAME.compass, false, "还没出手就把罗盘记成到手");
        asked.onAnswer(0);
        assert.strictEqual(GAME.compass, false, "打平不该落罗盘");
        asked.onAnswer(-1);
        assert.strictEqual(GAME.compass, false, "输了不该落罗盘");
        assert.strictEqual(saved, 0, "没赢就存档：账上多了一条不存在的罗盘");
        asked.onAnswer(1);
        assert.strictEqual(GAME.compass, true, "赢了就该把罗盘记到整局账上");
        assert.strictEqual(saved, 1, "赢了没有当场存档：刷新一页罗盘又没了");
        /* 到手之后他改口：本界里还站着也只闲聊，不再摆盘 */
        asked = null;
        assert.ok(Talk.open(g), "罗盘到手后他该还能搭话");
        finishTalk();
        assert.strictEqual(asked, null, "罗盘到手了还接着摆盘");
        assert.strictEqual(GAME.compass, true, "闲聊不该把罗盘弄丢");
    } finally {
        GAME.compass = was;
        globalThis.openGamble = realGamble;
        globalThis.saveGame = realSave;
        while (Talk.isTalking()) press("Escape");
        delete doc.createElement; delete doc.body;
        delete globalThis.GameNpcTalk;
    }
});

/* ---------- NPC 落账闸：Esc 只收起，读完最后一句才算数；复命正文进日志 ---------- */
test("NPC 落账闸：中途 Esc 不接单不交钥，读完最后一句才落账；复命台词进日志可回看", () => {
    const doc = globalThis.document;
    doc.createElement = () => ({
        innerHTML: "", textContent: "", style: {},
        classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
        addEventListener: noop,
        querySelector: () => ({ textContent: "", style: {} })
    });
    doc.body = { appendChild: noop };
    const Talk = requireFresh("../js/map/npctalk.js");
    const press = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
    const finishTalk = () => {
        for (let i = 0; i < 80 && Talk.isTalking(); i++) press("Space");
        assert.ok(!Talk.isTalking(), "连续按 Space 应能说完对话");
    };
    const realRandom = Math.random;
    Math.random = () => 0.9;   // 硬币固定落「斩妖」：本用例验的是落账闸，不验形态分流
    try {
        GameMap.show();
        const st = GAME.mapState.rat;
        const npc = { id: "npc", kind: "npc", emoji: "🐭" };
        st.questKind = "herb";   // 哨兵：若 Esc 落账，会被这次硬币改写成 kills

        /* ① 第一句还没读完就 Esc：不接单 */
        assert.ok(Talk.open(npc), "首谈应能打开");
        press("Escape");
        assert.ok(!Talk.isTalking());
        assert.strictEqual(st.keyQuest, 0, "Esc 把单子替玩家接了：跳过阅读的人被代表签字");
        assert.strictEqual(st.questKind, "herb", "Esc 还没落账就把形态钉死了");

        /* ② 读到一半 Esc：仍不落账 */
        assert.ok(Talk.open(npc));
        press("Space"); press("Space");     // 第一句补字 → 翻到第二句
        assert.ok(Talk.isTalking(), "两句就自动收起了：本段没测到中途退出");
        press("Escape");
        assert.strictEqual(st.keyQuest, 0, "中途 Esc 仍然接了单");
        assert.strictEqual(st.questKind, "herb", "中途 Esc 仍然把形态钉死了");

        /* ③ 读到最后一句：落账 */
        assert.ok(Talk.open(npc));
        finishTalk();
        assert.strictEqual(st.keyQuest, 1, "读完最后一句仍没接单");
        assert.strictEqual(st.questKind, "kills", "硬币 0.9 应落斩妖变体");

        /* ④ 复命：读到一半 Esc，钥匙不交、台词不进日志 */
        st.kills = 3;
        calls.length = 0;
        assert.ok(Talk.open(npc));
        press("Space");
        assert.ok(Talk.isTalking(), "复命只有一句？本段没测到中途退出");
        press("Escape");
        assert.strictEqual(st.keyQuest, 1, "没读完复命就把委托结清了");
        assert.strictEqual(st.inv.key, 0, "没读完复命就把钥匙交了");
        assert.ok(!calls.some((c) => c.fn === "log" && /钥匙焐热了/.test(c.m)),
            "没读完的复命也进了日志：日志替玩家记了一段他没听完的话");

        /* ⑤ 读完复命：交钥，整段话按出场顺序进日志 */
        assert.ok(Talk.open(npc));
        finishTalk();
        assert.strictEqual(st.keyQuest, 2, "读完复命应结清委托");
        assert.strictEqual(st.inv.key, 1, "读完复命应授铜生肖钥");
        const diary = calls.find((c) => c.fn === "log" && /钥匙焐热了/.test(c.m));
        assert.ok(diary, "复命台词没进日志：手快跳过的人再也读不回来");
        assert.ok(/鼠掌柜/.test(diary.m), "日志没点名是谁说的");
        assert.ok(/今儿拿到就今儿用/.test(diary.m), "日志只收了第一句，末句丢了");
        assert.ok(/「/.test(diary.m), "日志没保留说话人标记，读起来分不清谁在说");
    } finally {
        Math.random = realRandom;
        while (Talk.isTalking()) press("Escape");
        delete doc.createElement; delete doc.body;
        delete globalThis.GameNpcTalk;
    }
});

test("🕳️ 洞口近距文案受距离与氛围开关约束，第一次报价带洞名和铭文", () => {
    const savedCave = globalThis.CaveLore;
    const savedScenery = globalThis.MapScenery;
    globalThis.CaveLore = CaveLore;
    globalThis.MapScenery = {
        levelOf: () => 1, invalidate: noop,
        drawGround: noop, drawTile: noop, drawAir: noop, drawWeather: noop, drawCave: noop
    };
    try {
        GameMap.show();
        GameMap.setFogEnabled(false);
        const S = GameMap.state;
        const door = S.ents.find((e) => e.kind === "door");
        const cave = CaveLore.of(S.zid);
        assert.ok(door && cave, "本章没摆出带文案的妖洞");
        S.ents = [door];
        const ctx = els["map-canvas"].getContext("2d");
        const hasLore = () => ctx.draws.some((d) => d.text === `【${cave.name}】`)
            && ctx.draws.some((d) => d.text === cave.inscription);

        door.x = S.player.x + 3 * TILE;
        door.y = S.player.y;
        S.lockUntil = 0;
        ctx.draws.length = 0;
        frames(1);
        assert.ok(hasLore(), "走近且开着氛围时，洞口没显示洞名与铭文");

        door.x = S.player.x + 8 * TILE;
        ctx.draws.length = 0;
        frames(1);
        assert.ok(!hasLore(), "远离洞口仍常驻显示洞名与铭文");

        door.x = S.player.x + 3 * TILE;
        globalThis.MapScenery.levelOf = () => 0;
        ctx.draws.length = 0;
        frames(1);
        assert.ok(!hasLore(), "关掉场景氛围后洞口文案仍在显示");
        globalThis.MapScenery.levelOf = () => 1;

        const st = GAME.mapState[S.zid];
        st.inv.key = 1;
        door.x = S.player.x + 20;
        door.y = S.player.y;
        door.announced = false;
        S.lockUntil = 0;
        calls.length = 0;
        frames(1);
        const quote = calls.find((c) => c.fn === "log" && c.toast && c.m.includes(cave.name));
        assert.ok(quote, "第一次洞口报价没有带上洞名");
        assert.ok(quote.m.includes(cave.inscription), "第一次洞口报价没有念出铭文");
    } finally {
        globalThis.CaveLore = savedCave;
        globalThis.MapScenery = savedScenery;
    }
});

/* ---------- 🕳️ 妖洞：钥匙只买破封那一手，珍藏归打赢镇洞妖 ---------- */
test("🕳️ 妖洞链：铜钥破封 → 镇洞妖守门 → 打赢才结清整洞珍藏", () => {
    const savedHooks = globalThis.GameHooks;
    globalThis.GameHooks = Object.assign({}, savedHooks, {
        offerCardReward: (cb, opts) => { calls.push({ fn: "offerCardReward", opts }); cb(); }
    });
    try {
        GameMap.show();
        const S = GameMap.state;
        const st = GAME.mapState.rat;
        const door = S.ents.find((e) => e.kind === "door");
        assert.ok(door, "本章没摆出妖洞");

        standNextTo(S, door);
        frames(1);
        assert.ok(calls.some((c) => c.fn === "log" && /铜生肖钥/.test(c.m)), "无钥撞封该给提示");
        assert.ok(!door.broken, "无钥不该破封");

        st.inv.key = 1;
        st.inv.lamp = 0;                      /* 🕳️ 子鼠这一界另收一盏 🏮（CHAPTER_DOORS.rat）：先让它缺着 */
        standNextTo(S, door);
        frames(1);
        /* 第一次照面只报价、不扣钥：守门妖的脸与**整份价码**（一把钥之外这一界另收什么、手里有几）
           都得先讲清楚，玩家走开一次再贴上来才付账——这跟砍树砸石（askCarve 先问）是同一套礼数。 */
        assert.strictEqual(st.inv.key, 1, "第一照面就把钥扣了：「先亮门再扣钥」白做");
        assert.ok(!door.broken, "还没付钥就破封");
        assert.ok(!S.ents.some((e) => e.doorGuard), "没付钥不该站出守门妖");
        assert.deepStrictEqual(st.doorGuard, [], "没付钥不该记守门账");
        assert.ok(calls.some((c) => c.fn === "log" && c.toast && /镇洞妖/.test(c.m)),
            "第一照面没把守门妖的脸报出来，或没走 toast（全屏态只看得到浮层）");
        assert.ok(calls.some((c) => c.fn === "log" && c.toast && /照妖灯 1 盏/.test(c.m)),
            "第一照面只念了一把钥：玩家第二次贴上来才发现兜里还差一盏灯");

        /* 缺货那一手：不收货、不扣钥，石封原样站着——妖洞是可选内容，永远不许变成死局 */
        standNextTo(S, door);
        frames(1);
        assert.strictEqual(st.inv.key, 1, "灯不够却把钥一起扣了：门成了死局");
        assert.ok(!door.broken, "灯不够照样破封：那道收货闸白设");
        assert.ok(calls.some((c) => c.fn === "log" && /石封不收货/.test(c.m) && /只剩 0 盏/.test(c.m)),
            "缺货那句没把「要几盏、手里有几」念给玩家");

        st.inv.lamp = 2;                      /* 补齐价码，第二次贴上来才真付 */
        standNextTo(S, door);
        frames(1);
        assert.strictEqual(st.inv.key, 0, "开封该花掉一把钥");
        assert.strictEqual(st.inv.lamp, 1, "子鼠那道门价没扣灯：表与账各写各的");
        assert.deepStrictEqual(st.doorGuard, [door.id], "破封未胜的账没记进本章进度");
        assert.ok(calls.some((c) => c.fn === "log" && /石封收下 1 盏灯/.test(c.m)),
            "开封那句没说门收走了什么：玩家看不见自己的哪本账被动了");
        assert.strictEqual(st.opened.indexOf(door.id), -1, "点一下就结清——那正是本次要改掉的行为");
        assert.ok(door.broken, "石封该留在原地当已开封的门脸");
        assert.ok(!calls.some((c) => c.fn === "applyItemReward"), "还没打赢就把奖励发了");
        const guard = S.ents.find((e) => e.id === "dg_" + door.id);
        assert.ok(guard && guard.kind === "enemy" && guard.doorGuard, "洞口该站出一头镇洞妖");
        assert.strictEqual(guard.enemyId, "rat_captain", "守门妖借本界队长档的躯壳");

        calls.length = 0;
        standNextTo(S, guard, [door]);
        frames(1);
        assert.ok(calls.some((c) => c.fn === "startBattleOnMap" && c.entityId === guard.id), "撞上镇洞妖没开战");

        GAME.mapEncounter = { zid: "rat", entityId: guard.id };
        S.pending = { entityId: guard.id, safeX: S.player.x, safeY: S.player.y };
        GameMap.onBattleResolved(true);
        const rew = calls.find((c) => c.fn === "applyItemReward");
        assert.ok(rew, "打赢却没结清洞藏");
        assert.deepStrictEqual(rew.r, door.reward, "洞藏该按石封上写的那份赔率结清");
        assert.ok(calls.some((c) => c.fn === "offerCardReward"), "妖洞保底的紫橙三选一在半路丢了");
        assert.strictEqual(st.opened.indexOf(door.id) !== -1, true, "结清后该进已开启名册");
        assert.deepStrictEqual(st.doorGuard, [], "结清后守门账要脱掉");
        assert.ok(!S.ents.some((e) => e.id === guard.id), "尸体还钉在洞口");
        assert.ok(!S.ents.some((e) => e.id === door.id), "洞已清空，门脸不该继续占位");
        const mouth = S.ents.find((e) => e.id === "c1_mouth_" + door.id);
        assert.ok(mouth && mouth.kind === "caveMouth", "镇洞妖结清后没有留下 C1 入口");
        assert.strictEqual(mouth.x, door.x, "C1 入口没有沿用原门坐标");
        assert.strictEqual(mouth.y, door.y, "C1 入口没有沿用原门坐标");
        assert.strictEqual(st.tierKills.captain || 0, 0, "镇洞妖不该吃掉这一界队长的终身限量");
        assert.strictEqual(st.bonus.length, 0, "赔率全在洞藏里，不该再叠一份击杀掉落");
    } finally {
        globalThis.GameHooks = savedHooks;
    }
});

test("🕳️ 守门妖赖不掉：战败与重进本界都站在原地，且不重复刷、不被碾压代劳", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    const door = S.ents.find((e) => e.kind === "door");
    st.inv.key = 1;
    st.inv.lamp = 1;                          /* 子鼠的门价：一把钥 + 一盏灯（缺一样就站着不走账，这一支只把门打开） */
    standNextTo(S, door);
    frames(1);                                   /* 第一次照面只报价 */
    standNextTo(S, door);
    frames(1);                                   /* 第二次才付钥破封 */
    const guard = S.ents.find((e) => e.doorGuard);
    assert.ok(guard, "破封后洞口没有守门妖");

    GAME.mapEncounter = { zid: "rat", entityId: guard.id };
    S.pending = { entityId: guard.id, safeX: S.player.x, safeY: S.player.y };
    GameMap.onBattleResolved(false, "defeat");
    assert.ok(st.doorGuard.indexOf(door.id) !== -1, "败走就把守门账清了");
    assert.strictEqual(st.opened.indexOf(door.id), -1, "没打赢不该算已开启");

    GameMap.ensure(true);                       /* 重进本界：账上有的门必须重新站出妖，且只站一头 */
    const S2 = GameMap.state;
    assert.strictEqual(S2.ents.filter((e) => e.doorGuard).length, 1, "重进本界守门妖数量不对");
    const door2 = S2.ents.find((e) => e.kind === "door");
    assert.ok(door2 && door2.broken, "重进本界门脸回到了未开封状态");

    GAME.crushEnabled = true;                   /* ⚡ 开碾压也不该把这一战代劳：门票是玩家已经花掉的那把钥 */
    GAME.defeatedNormal = ["rat_captain"];
    GAME.player.level = 30;
    const g2 = S2.ents.find((e) => e.doorGuard);
    calls.length = 0;
    standNextTo(S2, g2, [door2]);
    frames(2);
    assert.ok(calls.some((c) => c.fn === "startBattleOnMap" && c.entityId === g2.id), "碾压秒杀把守门这一战代劳了");
    assert.ok(!calls.some((c) => c.fn === "applyItemReward"), "秒杀路径顺手结清了洞藏");
});

/* ---------- 🕳️ 门价：一把钥之外每界另收一件，但门永远不许变成死局 ----------
   表住在 mapdata（CHAPTER_DOORS），静态那半由形状尺钉；这里钉的是**付账那一下**的四条降级：
   缺货不收货（lamp／shard）、抽不出更多气力、血低到扣不动、工具已经花在闸口（后三种一律免收照开）。
   ⚠️ 合成的部分：门实体是手工塞进 S.ents 的（摆位由 take() 掷骰，等它落下来要把这几个用例各赌一遍运气），
   而且本用例组只挂了 rat 的敌人数据 ⇒ 他界的守门妖为 null ⇒ 走当场结清那一支，正好让断言只看价码那一段。
   碎晶那一档的账本在 player.js，本用例组没挂它：用桩替 planTierShards/spendTierShards，
   真实扣账由 core.test 的 spendCardShards / spendTierShards 用例钉。 */
function enterChapter(zid) {
    const idx = globalThis.GameConst.CHAPTER_ORDER.indexOf(zid) + 1;
    globalThis.currentChapterIndex = () => idx;
    GameMap.ensure(true);
    GameMap.show();                    /* rAF 链得由这一手接上：ensure 只建图，不排帧 */
    const S = GameMap.state;
    assert.strictEqual(S.zid, zid, `切到 ${zid} 没成：下面的价码量的是别的界的账`);
    return S;
}
function fakeDoor(S, id) {
    const door = { id, kind: "door", glyph: "🕳️", x: S.player.x + 60, y: S.player.y, reward: { healPercent: 0.4 } };
    standNextTo(S, door);
    frames(1);                       /* 第一次照面：只报价，什么都不扣 */
    standNextTo(S, door);
    return door;
}

test("🕳️ 门价的形状：十二界各一件、只准从五本既有账里出、缺号兜底成只收钥", () => {
    const M = globalThis.GameMapData;
    const ORDER = globalThis.GameConst.CHAPTER_ORDER;
    const LEGAL = ["lamp", "stam", "hp", "shard", "tool"];
    assert.strictEqual(Object.keys(M.CHAPTER_DOORS).length, ORDER.length,
        "门价表与章序不齐：漏的那一界会静默回到「只收一把钥」，正是本次要改掉的那张脸");
    ORDER.forEach((zid) => {
        const p = M.CHAPTER_DOORS[zid];
        assert.ok(p && LEGAL.indexOf(p.kind) !== -1, `${zid} 的门价不在那五本既有账里：新开账本就要新存档字段，本次不许`);
        assert.ok(typeof p.line === "string" && p.line.length > 12, `${zid} 的门价没讲这一界的道理`);
        if (p.kind === "lamp") assert.ok(Number.isInteger(p.n) && p.n > 0 && p.n <= 10, `${zid} 收的灯数不在背包那 0..10 盏里`);
        if (p.kind === "shard") {
            assert.ok(["blue", "purple", "orange"].indexOf(p.tier) !== -1, `${zid} 的碎晶档不在合成表那三档里`);
            assert.ok(Number.isInteger(p.n) && p.n > 0, `${zid} 的碎晶价码没写枚数`);
        }
        if (p.kind === "hp") assert.ok(p.percent > 0 && p.percent < 0.5,
            `${zid} 的气血价码不在卡面燃命那条尺（0~0.5）里：越过它，门那一口就比一张自残卡还狠`);
        if (p.kind === "tool") assert.ok(["ferry", "chisel", "saw"].indexOf(p.inv) !== -1,
            `${zid} 收的工具不是 st.inv 那三本账里的任何一本：表外的工具没有存档口径`);
    });
    assert.strictEqual(M.doorPriceOf("nope"), null, "缺号没兜底成「只收一把钥」：旧档与自改章节会撞上一道付不出的价");
    assert.strictEqual(M.doorPriceOf("rat").kind, "lamp", "表读点没接到表上：下面的界内用例量的会是别的账");
});

test("🕳️ 门价降级一二：气力空着、血低到扣不动——那一手免了，门照样开", () => {
    let S = enterChapter("ox");                     /* 丑牛：抽干本章气力 */
    let st = GAME.mapState.ox;
    st.inv.key = 1; st.stam = 40; st.tired = 0;
    let door = fakeDoor(S, "door");
    standNextTo(S, door); frames(1);
    assert.strictEqual(st.inv.key, 0, "牛界的门没花钥");
    assert.strictEqual(st.stam, 0, "牛界写了收气力，账却一动不动");
    assert.strictEqual(st.tired, 1, "抽干没闩上力竭：那口气等于没收");

    S = GameMap.state; st = GAME.mapState.ox;       /* 同一界第二洞：本来就没力气 ⇒ 免收照开 */
    st.inv.key = 1; st.stam = 0; st.tired = 1;
    door = fakeDoor(S, "door2");
    standNextTo(S, door); frames(1);
    assert.strictEqual(st.inv.key, 0, "气力空着就不收货：门成了死局，这条红线比价码重要");

    S = enterChapter("tiger"); st = GAME.mapState.tiger;   /* 寅虎：一成二的气血 */
    GAME.player.hp = 100; GAME.player.hpMax = 100;
    st.inv.key = 1;
    door = fakeDoor(S, "door");
    standNextTo(S, door); frames(1);
    assert.strictEqual(st.inv.key, 0, "虎界的门没花钥");
    assert.strictEqual(GAME.player.hp, 88, "虎界那一口没按表咬（12% × 100）");
    GAME.player.hp = 1; st.inv.key = 1;
    door = fakeDoor(S, "door2");
    standNextTo(S, door); frames(1);
    assert.strictEqual(st.inv.key, 0, "只剩一口气就不收货：气血那一档不设门槛");
    assert.strictEqual(GAME.player.hp, 1, "门那一口把人点死了——留 1 点是卡面燃命的硬口径");
});

test("🕳️ 门价降级三：工具已经花在闸口 ⇒ 只收钥；花给门 ⇒ 闸口只能绕缺口", () => {
    const S = enterChapter("monkey");
    const st = GAME.mapState.monkey;
    /* 申猴的锯在账上就是 st.inv.ferry（见 chapterState 那段），与闸口同一本账 */
    st.inv.key = 1; st.inv.ferry = 0;
    let door = fakeDoor(S, "door");
    standNextTo(S, door); frames(1);
    assert.strictEqual(st.inv.key, 0, "手上没锯就拒收：这一界本来还能绕缺口，门不该再锁第二次");

    st.inv.key = 1; st.inv.ferry = 1; st.gateOpen = 0;
    door = fakeDoor(S, "door2");
    standNextTo(S, door); frames(1);
    assert.strictEqual(st.inv.key, 0, "付了锯却不花钥");
    assert.strictEqual(st.inv.ferry, 0, "锯没抵在门闩上");
    assert.strictEqual(st.gateOpen, 0, "锯抵了门，闸口却跟着开了：那等于把绕行那条道一起送人");
});

test("🕳️ 门价降级四：碎晶不够就不收货，够了按这一档的卡扣 2 枚、钥一起走", () => {
    const realPlan = globalThis.planTierShards, realSpend = globalThis.spendTierShards,
        realText = globalThis.shardPickText;
    try {
        const S = enterChapter("pig");
        const st = GAME.mapState.pig;
        /* 亥猪收蓝碎片 2 枚，先让这一档的家底只有 1 枚：计划说不够，门就该原地不动 */
        const shortPlan = { enough: false, total: 1, picks: [] };
        globalThis.planTierShards = () => shortPlan;
        globalThis.shardPickText = () => "「某张蓝卡」×2";
        globalThis.spendTierShards = () => { throw new Error("不够还去扣账：门价绕过了 doorPriceAsk 那道闸"); };
        st.inv.key = 1;
        let door = fakeDoor(S, "door");
        standNextTo(S, door); frames(1);
        assert.strictEqual(st.inv.key, 1, "碎晶差一枚却把钥扣了：家底不够＝这一手不收货");
        assert.ok(calls.some((c) => c.fn === "log" && /石封不收货/.test(c.m) && /只有 1 枚/.test(c.m)),
            "碎晶那句没报「要几枚、手里有几」");

        const fullPlan = { enough: true, total: 5, picks: [{ cardId: "pig_card", card: { name: "某张蓝卡" }, count: 2 }] };
        let spent = null;
        globalThis.planTierShards = () => fullPlan;
        globalThis.spendTierShards = (tier, n) => { spent = [tier, n]; return fullPlan; };
        door = fakeDoor(S, "door2");
        standNextTo(S, door); frames(1);
        assert.strictEqual(st.inv.key, 0, "补齐家底后仍不开封");
        assert.deepStrictEqual(spent, ["blue", 2], "门没按表收蓝碎片 2 枚");
        assert.ok(calls.some((c) => c.fn === "log" && /石封吞下 2 枚/.test(c.m) && /某张蓝卡/.test(c.m)),
            "付账那句没把「扣了哪几张卡的碎片」念出来");
    } finally {
        globalThis.planTierShards = realPlan;
        globalThis.spendTierShards = realSpend;
        globalThis.shardPickText = realText;
    }
});

/* ---------- 🏮 「手里没灯」是一个状态，不是一块空白 ----------
   两处出口一起钉：灯尽那一刻单独说一句（与「这一界的气力用完了」同规格、同走 toast），
   HUD 那枚芯片在 0 盏时念得出代价。那个格数一律从脚下实测的可见圈取（S.fov），
   用例不抄实现里的常数——抄一份就多一处会跟着漂移的嘴。 */
test("🏮 最后一盏喂了门：视野塌回脚下那一圈要单独播报并走 toast，HUD 不许只把芯片变没", () => {
    const M = globalThis.GameMapData;
    const price = M.doorPriceOf("rat");
    assert.strictEqual(price.kind, "lamp", "子鼠的门价不是灯那一档：下面量的会是别的账");
    const S = enterChapter("rat");
    const st = GAME.mapState.rat;
    GameMap.setFogEnabled(true);          /* 前头的探针用例会把雾关掉：这三处口径要的都是"雾开着"那一档 */
    const items = () => document.getElementById("map-items").textContent;
    const litNow = () => (frames(1), GameMap.updateHud(true), S.fov.reduce((a, b) => a + b, 0));

    st.inv.lamp = 0;
    assert.strictEqual(M.visionRadius(S.zid, 0), 0, "无灯的半径不该是 0：这条用例的前提变了");
    const cross = litNow();                       /* 进界即无灯：S.fov 量的正是脚下那一圈 */
    assert.ok(cross > 0, "无灯时脚下竟一格不亮");
    assert.ok(items().includes("无灯·只见脚下 " + cross + " 格"),
        `一盏都没有时 HUD 只把 🏮 变没，没人说"只能看见脚下"：实读=${items()}`);
    st.inv.lamp = 3;
    litNow();
    assert.ok(/🏮×3/.test(items()), "有灯就该照常报盏数");
    assert.ok(!/无灯/.test(items()), "手里三盏还挂着无灯那张脸");

    st.inv.key = 1; st.inv.lamp = price.n;        /* 正好把最后一批灯喂给门 */
    const door = fakeDoor(S, "door");
    calls.length = 0;
    standNextTo(S, door); frames(1);
    assert.strictEqual(st.inv.lamp, 0, "门没收走最后那几盏：灯尽那一拍压根没发生");
    const out = calls.filter((c) => c.fn === "log" && /灯尽数留在了门里/.test(c.m)).pop();
    assert.ok(out, "灯喂给了门、视野塌回十字，一句不报");
    assert.ok(out.toast, "灯尽与气力用完同一规格：全屏态日志压在弹窗遮罩底下，不 toast 等于没说");
    S.ents = [];                              /* 洞口那位镇洞妖还堵着：不撤掉，下一帧先开打、stepFog 那一拍轮不到 */
    const after = litNow();
    assert.strictEqual(after, cross, "灯尽后脚下那一圈与进界时无灯时不是同一个数");
    assert.ok(out.m.includes("脚下 " + after + " 格"), `那句播报的格数与实测量到的圈对不上：${out.m}`);
    assert.ok(items().includes("无灯·只见脚下 " + after + " 格"), `灯尽后 HUD 仍不报无灯：${items()}`);

    /* 雾在设置里关着的那一档：灯本来就不参与"看得见几格"，这三处都不许再说"只见脚下几格" */
    GameMap.setFogEnabled(false);
    st.inv.lamp = 0;
    GameMap.updateHud(true);
    assert.ok(!/无灯·只见脚下/.test(items()), `雾都关了还报"只见脚下几格"是假话：${items()}`);
    assert.ok(/🏮×0/.test(items()), "关雾那一档 HUD 连盏数都不报了：只剩一块空白");
    st.inv.key = 1; st.inv.lamp = price.n;
    const door2 = fakeDoor(S, "door2");
    calls.length = 0;
    standNextTo(S, door2); frames(1);
    assert.strictEqual(st.inv.lamp, 0, "关雾那一档门也不收灯了？价码闸与灯账不该跟着雾走");
    assert.ok(!calls.some((c) => c.fn === "log" && /灯尽数留在了门里/.test(c.m)),
        "雾关着还报「灯尽塌回脚下几格」：那一边本来就看全图");
    GameMap.setFogEnabled(true);
});

/* ---------- 🌀 死兜那位的压箱底：打赢才结清、只结一次、明处那位一份不发 ----------
   这一族的价码表在 mapdata（POCKET_REWARD），静态那半由 map.test 钉；这里钉的是**结算那一下**：
   接在击杀链上而不是掉落链上（rollDrop 有 MAX_FIELD_BONUS 的场面闸，额度满了会把这份礼悄悄吞掉），
   幂等靠既有的双闸（deadUniques 与 st.cleared）而不是新存档字段。 */
test("🌀 兜里那位：打赢当场结清压箱底，战败一分不发，同一位不能结第二遍", () => {
    const prevIdx = globalThis.currentChapterIndex;
    const prevEnemies = GAME.data.enemies;
    GAME.data.enemies = prevEnemies.concat([
        { id: "ox_normal", zodiac: "牛", name: "普通黄牛", emoji: "🐂", appearMin: 1, appearMax: 20 },
        { id: "ox_demon", zodiac: "牛", name: "牛妖", emoji: "👹", appearMin: 1, appearMax: 20 },
        { id: "ox_captain", zodiac: "牛", name: "牛队长", emoji: "🛡️", appearMin: 1, appearMax: 20 },
        { id: "ox_prince", zodiac: "牛", name: "牛王子", emoji: "🤴", unique: true, appearMin: 1, appearMax: 20 },
        { id: "ox_princess", zodiac: "牛", name: "牛公主", emoji: "👸", unique: true, appearMin: 1, appearMax: 20 },
        { id: "ox_king", zodiac: "牛", name: "牛魔王", emoji: "👑", unique: true, appearMin: 1, appearMax: 20 }
    ]);
    globalThis.currentChapterIndex = () => 2;              // 丑牛：有迷宫、押的是一位公主的那一界
    const fight = (S, id, win, cause) => {
        GAME.mapEncounter = { zid: "ox", entityId: id };
        S.pending = { entityId: id, safeX: S.player.x, safeY: S.player.y };
        GameMap.onBattleResolved(win, cause);
    };
    try {
        GameMap.show();
        const S = GameMap.state;
        const pocket = S.ents.find((e) => e.pocket);
        assert.ok(pocket, "丑牛图上没有押在死兜里的那位");
        assert.strictEqual(pocket.tier, "princess", "丑牛押的是公主：这一界的名单被改了");
        assert.deepStrictEqual(pocket.reward, GameMapData.POCKET_REWARD, "上了图的那份不是表里那一份");
        const shown = S.ents.find((e) => !e.pocket && (e.tier === "prince" || e.tier === "princess"));
        assert.ok(shown, "明处那位不在图上");
        assert.ok(!shown.reward, "明处那位也带着压箱底：那份礼不该发给顺手一杀");

        calls.length = 0;
        fight(S, pocket.id, false, "defeat");
        assert.ok(!calls.some((c) => c.fn === "applyItemReward"), "没打赢就把压箱底发了");
        assert.ok(GameMap.state.ents.some((e) => e.pocket), "败走之后那位不该从死兜里消失");

        calls.length = 0;
        fight(GameMap.state, pocket.id, true);
        const rew = calls.filter((c) => c.fn === "applyItemReward");
        assert.strictEqual(rew.length, 1, `打赢一次结了 ${rew.length} 遍：压箱底只有一份`);
        assert.deepStrictEqual(rew[0].r, GameMapData.POCKET_REWARD, "结清的那份和表里的不是同一份");
        const line = calls.filter((c) => c.fn === "log" && /压箱底/.test(c.m));
        assert.strictEqual(line.length, 1, "那句「压箱底」没进日志，或进了两遍");
        assert.ok(/公主/.test(line[0].m), `那句没把人报清楚：${line[0].m}`);
        assert.ok(!GameMap.state.ents.some((e) => e.id === pocket.id), "尸体还钉在死兜里");

        calls.length = 0;
        fight(GameMap.state, pocket.id, true);
        assert.ok(!calls.some((c) => c.fn === "applyItemReward"), "同一个 id 再结一次——幂等靠的是新字段还是既有的账？");

        GameMap.ensure(true);
        assert.ok(!GameMap.state.ents.some((e) => e.pocket), "重进本界，那位又从死兜里站回来了");
        const shown2 = GameMap.state.ents.find((e) => !e.pocket && (e.tier === "prince" || e.tier === "princess"));
        assert.ok(shown2, "明处那位不该跟着一起没");
        calls.length = 0;
        fight(GameMap.state, shown2.id, true);
        assert.ok(!calls.some((c) => c.fn === "applyItemReward"), "明处那一杀也结了一份压箱底");
    } finally {
        GAME.data.enemies = prevEnemies;
        globalThis.currentChapterIndex = prevIdx;
    }
});

/* ---------- 🌊 渡口：一条船只开一道门，浅滩永远是第二条路 ----------
   这一族是全项目唯一「不拿道具就过不去」的门（方案 B）。它承重的是四件事：
   拒客时把绕行说清楚、架门只花一条船、开着的门不再拦人、状态跟着「这一界」走。 */
test("🌊 渡口链：无船被拒 → 拾船架门 → 重进本界仍然开着，门账不再按片记", () => {
    const prev = globalThis.currentChapterIndex;
    globalThis.currentChapterIndex = () => 2;            // 丑牛：这一族的第一界
    try {
        GameMap.show();
        const S = GameMap.state;
        const st = GAME.mapState.ox;
        const river = S.map.river;
        assert.ok(river, "丑牛没有障带：CHAPTER_BARRIERS 的开关没接到运行时");
        const gate = S.ents.find((e) => e.kind === "gate");
        const boat = S.ents.find((e) => e.item === "ferry");
        assert.ok(gate && boat, "渡口或渡具没摆上场");
        assert.ok(boat.x < river.x * TILE, `${boat.x} 不在河的这一侧：拿不到船的人连绕行都说不清`);
        river.gate.forEach((i) => assert.strictEqual(S.map.grid[i], T.WATER, "地图本体不该自带开好的门"));
        const kingCell = S.map.entities.find((e) => e.tier === "king");
        assert.ok(kingCell && kingCell.x > river.x, "王座该在河对岸：这一族的门要真的拦在主线上");

        /* ① 空手撞门：必须被拒，而且要把浅滩那一侧讲出来（这道门不是死局，玩家得知道自己还有得选） */
        standNextTo(S, gate);
        /* 把玩家挪回渡口那一格：站具默认往右让 20 像素，而渡口只比河面低一列，那一步会踩进河里——
           真实操作里水格踩不住，HUD 的「还在河的这一侧」判定也就不会因此翻面 */
        S.player.x = gate.x - 4;
        frames(1);
        assert.ok(calls.some((c) => c.fn === "log" && /浅滩/.test(c.m)), "无船被拒时没交代绕行这条路");
        assert.ok(!gate.open && st.gateOpen === 0, "没船不该架开");
        river.gate.forEach((i) => assert.strictEqual(S.map.grid[i], T.WATER, "拒客那一手顺手把门开了"));
        assert.ok(/🌊 前有水阻/.test(document.getElementById("map-goal").textContent), "HUD 没说玩家被水拦着");

        /* ② 拾船：只入背包，门照旧关着——开门是渡口那一手，不是拾取那一手 */
        calls.length = 0;
        standNextTo(S, boat, [gate]);
        frames(1);
        assert.strictEqual(st.inv.ferry, 1, "渡具没进背包");
        assert.ok(st.opened.indexOf(boat.id) !== -1, "岸上这条船没记进本章进度：重进本界会长回来");
        assert.ok(!S.ents.some((e) => e.id === boat.id), "拾过还站在岸上");
        assert.strictEqual(st.gateOpen, 0, "拾到船就把门开了：那渡口成了摆设");

        /* ②½ 钥匙在手里要看得见、说得清：HUD 报「🛶×1」，目标行从「寻」改口「已备——带去闸口」
           （2026-10-15 补漏：从前的显示支只认树界那一把，丑牛捡了船 HUD 什么都不报，
            目标行也只会说「寻」，揣着钥匙的人照旧被指去找东西） */
        S.player.x = gate.x - 4;              /* 站回渡口这一侧：目标行的「已备」只在被拦时亮相；
                                                   只调坐标不跑帧，渡口不会顺手把门开了 */
        GameMap.updateHud(true);
        assert.ok(/🛶×1/.test(document.getElementById("map-items").textContent),
            "捡了钥匙 HUD 却不报：玩家走到渡口还以为要现去找");
        assert.ok(/🛶「埂上独木舟」已备/.test(document.getElementById("map-goal").textContent) &&
            !/寻 🛶/.test(document.getElementById("map-goal").textContent),
            "手里有钥匙，目标行还叫玩家去「寻」：已备的状态没认出来");

        /* ③ 架门：一条船换一道门，账按本界记 */
        standNextTo(S, gate);
        frames(1);
        assert.strictEqual(st.gateOpen, 1, "架开的门没记进本界的账");
        assert.strictEqual(st.inv.ferry, 0, "一副船该只开一道门");
        assert.ok(!/🛶×1/.test(document.getElementById("map-items").textContent),
            "钥匙开出闸口即消耗：HUD 还揣着那条船");
        river.gate.forEach((i) => assert.strictEqual(S.map.grid[i], T.PATH, "桥面没铺上"));
        assert.ok(gate.open, "已架开的渡口该转成地标");
        assert.ok(!/🌊 前有水阻/.test(document.getElementById("map-goal").textContent), "门都开了 HUD 还拦着");

        /* ④ 架开的门不再占触发圈（同已破封的妖洞）：贴着脸反复弹提示等于把路堵在门口 */
        calls.length = 0;
        standNextTo(S, gate);
        frames(2);
        assert.ok(!calls.some((c) => c.fn === "log" && /浅滩/.test(c.m)), "架开的渡口还在拦路提示");

        /* ⑤ 重进本界：读的是存档字段，不是当时的手感 */
        GameMap.ensure(true);
        const S2 = GameMap.state;
        S2.map.river.gate.forEach((i) => assert.strictEqual(S2.map.grid[i], T.PATH, "重进本界门又关上了"));
        const gate2 = S2.ents.find((e) => e.kind === "gate");
        assert.ok(gate2 && gate2.open, "重进本界渡口回到了未开封状态");

        /* ⑥ 拧到另一片山野（只有护栏拧得到，产品路径恒第 0 片）：门账不再按片记——
              这一界的 gateOpen 说了就算。钉住这一手，是防止"架开的是第几片的门"那一维哪天又长回来 */
        GameMap.setVariant(1);
        GameMap.ensure(true);
        const S3 = GameMap.state;
        assert.ok(S3.map.river, "换一片山野就该另有河：障带跟着章走，每片各摆一条");
        S3.map.river.gate.forEach((i) => assert.strictEqual(S3.map.grid[i], T.PATH,
            "桥面在新一片上又淹回去了：gateOpen 被重新按片记，那一维已经摘掉了"));
        assert.strictEqual(S3.map.variant, 1, "旋钮没接到运行时");
        GameMap.setVariant(0);
    } finally {
        globalThis.currentChapterIndex = prev;
    }
});

/* ---------- 🚧 五章钥匙各看得见（2026-10-15 补漏） ----------
   丑牛🛶／未羊📏／申猴✂️／酉鸡⛵／亥猪🚣：从前的 HUD 显示支只认树界那一把，
   另外三章捡了钥匙什么都不报；目标行也只会说「寻」，钥匙已在手上时不认「已备」。
   这条把五章一次钉齐——猪界的筏不走「×1」那一支（状态后缀），破筏在手的
   目标行另有修筏句；渡口过手即消耗，钥匙不跟着开门状态留在 HUD 上。 */
test("🚧 五章钥匙各看得见：HUD 报得出、目标行认「已备」，渡口过手即消耗", () => {
    const prev = globalThis.currentChapterIndex;
    const enter = (idx) => {
        GameMap.hide();
        globalThis.currentChapterIndex = () => idx;
        GameMap.show();
        GameMap.setFogEnabled(false);
        return GameMap.state;
    };
    const CASES = [
        { idx: 2, zid: "ox", emoji: "🛶", name: "埂上独木舟" },
        { idx: 6, zid: "sheep", emoji: "📏", name: "石径云梯" },
        { idx: 7, zid: "monkey", emoji: "✂️", name: "果林短锯" },
        { idx: 8, zid: "chicken", emoji: "⛵", name: "阡陌轻舟" },
        { idx: 10, zid: "pig", emoji: "🚣", name: "泽国木筏" }
    ];
    const items = () => document.getElementById("map-items").textContent;
    const goal = () => document.getElementById("map-goal").textContent;
    try {
        CASES.forEach((c) => {
            const S = enter(c.idx);
            const st = GAME.mapState[c.zid];
            assert.ok(S.map.river, `${c.zid} 没有障带：这一章不该入列`);
            /* 站到河的出生点侧：updateHud 只读坐标、不跑接触帧，渡口不会顺手开门 */
            S.player.x = (S.map.river.x - 1) * TILE + 4;
            /* ① 空手：目标行叫「寻」，HUD 只报有不报零 */
            GameMap.updateHud(true);
            assert.ok(goal().includes(`寻 ${c.emoji}`), `${c.zid} 空手时目标行没叫玩家去寻钥匙`);
            assert.ok(!items().includes(`${c.emoji}×1`) && !items().includes(`${c.emoji}(`),
                `${c.zid} 空手时 HUD 却报着钥匙：只报有，不报零`);
            /* ② 揣上钥匙：HUD 报出来，目标行认「已备——带去闸口」 */
            st.inv.ferry = 1;
            GameMap.updateHud(true);
            if (c.zid === "pig") {
                /* 猪界的筏走状态后缀那一支：烂在手上还是能推下水，玩家一眼分清 */
                assert.ok(/🚣\((破|架筏去)\)/.test(items()), "亥猪揣了筏，HUD 没报它是破是好");
                assert.ok(/破着|已备/.test(goal()), "亥猪揣着筏被水拦着，目标行没说破筏这回事");
            } else {
                assert.ok(items().includes(`${c.emoji}×1`), `${c.zid} 捡了钥匙 HUD 却不报`);
                assert.ok(goal().includes(`${c.emoji}「${c.name}」已备`) && !goal().includes(`寻 ${c.emoji}`),
                    `${c.zid} 手里有钥匙，目标行还叫「寻」：已备的状态没认出来`);
            }
            /* ③ 渡口过手即消耗：门开了钥匙不留在 HUD 上（tryGate 清 inv.ferry，这里照实消） */
            st.inv.ferry = 0;
            st.gateOpen = 1;
            GameMap.updateHud(true);
            assert.ok(!items().includes(`${c.emoji}×1`) && !items().includes(`${c.emoji}(`),
                `${c.zid} 门都开了 HUD 还揣着钥匙`);
        });
    } finally {
        GameMap.hide();
        globalThis.currentChapterIndex = prev;
    }
});

/* ---------- ✂️ 砍树砸石：弹窗链用例（对面机器 2026-10-10 定稿的那三条） ----------
   这一族的唯一动词就是那一只弹窗：空手只说一句（带节流）、有工具才问「要不要用」、
   不作答是合法答案（摇头→沉默，走出圈才解除）、点头才真扣工具重刷格子。
   弹窗本体桩成 GameUI.askCarve——用例钉的是账与时序；弹窗长什么样归人工验收。 */
test("✂️ 砍树链：空手拒一句带节流、摇头沉默到走出圈、点头后树倒锯没、重进本界口子还在", () => {
    const prev = globalThis.currentChapterIndex;
    globalThis.currentChapterIndex = () => 7;              // 申猴：林带＋短锯那一界（CHAPTER_ORDER 第 7 席，不是生肖序）
    const asks = [];
    globalThis.GameUI = { askCarve: (info) => { asks.push(info); return true; } };
    const MD = globalThis.GameMapData;
    try {
        GameMap.show();
        const S = GameMap.state;
        const st = GAME.mapState.monkey;
        const carve = S.ents.find((e) => e.kind === "carve");
        assert.ok(carve, "申猴没摆可锯的大树：CARVE_CHAPTERS 的开关没接到运行时");
        /* 人只能站邻格去问（障碍格走不进去），搭话半径 1.45 格——正好一格远：
           踩点档 0.72 在这一步是够不着的，这一站本身就在钉「砍砸点用搭话档」。
           实体在运行时揣的是像素坐标（玩家同一条口径）：量格、读格都得先折回格坐标 */
        const px = (e) => Math.floor(e.x / TILE), py = (e) => Math.floor(e.y / TILE);
        const cell = (map, e) => map.grid[py(e) * map.width + px(e)];
        const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => MD.canWalk(S.map.grid, px(carve) + dx, py(carve) + dy));
        assert.ok(dir, "砍砸点四正邻没有一格站得住人");
        const step = (mult) => { S.player.x = carve.x + dir[0] * TILE * mult; S.player.y = carve.y + dir[1] * TILE * mult; };
        const stand = (mult) => { S.ents = [carve]; step(mult); S.lockUntil = 0; };
        const denies = () => calls.filter((c) => c.fn === "log" && /短锯/.test(c.m)).length;

        /* ① 空手：不开弹窗、不落账，只说一句，且贴着不重播 */
        st.inv.ferry = 0;
        stand(1);
        frames(1);
        assert.strictEqual(asks.length, 0, "没锯也弹窗：这一族没有「要不要」，只有「能不能」");
        assert.strictEqual(S.pendingCarve, null, "空手被拒却挂着 pending：下一问被这道闸吞掉");
        assert.ok(denies() >= 1, "空手没说缺哪件工具");
        const d0 = denies();
        /* 贴站必须跨过整个 1.8 秒锁窗口：只走 8 帧等于没验——锁一到期就重播，
           节流做成了节拍器（浏览器实测站着不动 2 秒一句刷了 20 条，就是没走这一段） */
        frames(120);
        assert.strictEqual(denies(), d0, "拒客句没带节流：同一格会被刷屏");
        /* 走出圈再回来才说第二句（carveHush 与摇头同一口径） */
        stand(3);
        frames(1);
        stand(1);
        S.lockUntil = 0;
        frames(1);
        assert.strictEqual(denies(), d0 + 1, "走出圈再回来，空手那句该再说第二遍");
        frames(120);
        assert.strictEqual(denies(), d0 + 1, "第二句又没噤声：hush 只在第一句上账");

        /* ② 兜里有锯：问一句；挂着时不许第二个 pending；摇头＝先不用，一切原样 */
        st.inv.ferry = 1;
        carve.carveHush = false;
        S.lockUntil = 0;
        frames(1);
        assert.strictEqual(asks.length, 1, "有锯不问「要不要用」");
        const info = asks[0];
        assert.strictEqual(info.material, "tree");
        assert.strictEqual(info.detour, carve.detour, "弹窗那句「绕过去得 N 步」不是实量数：模板编价签");
        assert.ok(/短锯/.test(info.tool), "弹窗没点名用的是哪把锯");
        assert.ok(!/\{detour\}/.test(info.body), "{detour} 占位没替换就端上桌");
        assert.strictEqual(S.pendingCarve, carve);
        frames(4);
        assert.strictEqual(asks.length, 1, "弹窗挂着又叠第二问");
        GameMap.respondCarve(false);
        assert.strictEqual(S.pendingCarve, null);
        assert.strictEqual(st.inv.ferry, 1, "摇头也把锯收走：不作答是合法答案");
        assert.strictEqual(cell(S.map, carve), MD.BAND_TILE.tree, "被拒那一手把树砍了");
        assert.ok(S.ents.indexOf(carve) !== -1, "被拒那一手让实体下了场");
        S.lockUntil = 0;
        frames(3);
        assert.strictEqual(asks.length, 1, "贴着脸重播下一轮——玩家根本没挪过步");

        /* ③ 走开一步再回来：才允许问下一轮 */
        step(3);
        frames(2);
        step(1);
        frames(1);
        assert.strictEqual(asks.length, 2, "走出圈再回来不问下一轮：摇头成了永久沉默");

        /* ④ 弹窗挂不上（askCarve 回 false）＝不作答：pending 当场收回，工具不吞 */
        GameMap.respondCarve(false);
        globalThis.GameUI.askCarve = () => false;
        S.lockUntil = 0;
        step(3); frames(1); step(1); frames(1);
        assert.strictEqual(S.pendingCarve, null, "弹不动还挂着 pending：这一帧之后谁也开不了口");
        assert.strictEqual(st.inv.ferry, 1, "弹不动也吞锯");

        /* ⑤ 点头：一把锯开一个口子，账当场结清 */
        globalThis.GameUI.askCarve = (i) => { asks.push(i); return true; };
        S.lockUntil = 0;
        step(3); frames(1); step(1); frames(1);
        assert.strictEqual(S.pendingCarve, carve, "第三问没挂上 pending：走出圈的解除链断了");
        calls.length = 0;
        GameMap.respondCarve(true);
        assert.strictEqual(st.inv.ferry, 0, "锯没花掉：一次性道具变常驻钥匙");
        assert.strictEqual(cell(S.map, carve), T.PATH, "树倒了格子没开");
        assert.ok(st.opened.indexOf(carve.id) !== -1, "口子没进本章进度：重进本界会长回来");
        assert.strictEqual(S.ents.indexOf(carve), -1, "砍过还站在原地");
        assert.ok(calls.some((c) => c.fn === "log" && c.m.includes(String(carve.detour))), "结算句没报省下的实量步数");
        assert.strictEqual(st.gateOpen, 0, "锯就是开林口那一把：砍树不许顺手把闸口也架开");

        /* ⑥ 重进本界：开过的口子还是口子 */
        GameMap.ensure(true);
        const S2 = GameMap.state;
        assert.strictEqual(cell(S2.map, carve), T.PATH, "重进本界口子又闭上了");
        assert.ok(!S2.ents.some((e) => e.kind === "carve" && e.id === carve.id), "重进本界砍过的树长回来了");
    } finally {
        delete globalThis.GameUI;
        globalThis.currentChapterIndex = prev;
    }
});

/* ---------- 🧩 刻文认得兽话（2026-10-26）----------
   这一手只多一行字：本界听过「带那道缺口的那一只」开口，砍砸那一问的正文下面才多出一行译文。
   用例钉四件事——那行端的是册子里的原文与实体揣着的实量步数（不是编的）、材质对不上就整行不留、
   多了这一行不许改「锯不锯」那本账、也不许多进一个字段。弹窗长什么样归人工验收。 */
test("🧩 刻文认得兽话：听过才有那一行、原文照搬、对不上不说、账一字不改", () => {
    const prev = globalThis.currentChapterIndex;
    const MD = globalThis.GameMapData;
    const asks = [];
    globalThis.GameUI = { askCarve: (info) => { asks.push(info); return true; } };
    const enter = (idx, zid, tool) => {
        GameMap.hide();
        globalThis.currentChapterIndex = () => idx;
        GameMap.show();
        const S = GameMap.state;
        const st = GAME.mapState[zid];
        st.heardBeasts = {};                       /* 册子先清干净：别拿上一界的听记账说这一界的话 */
        st.inv[tool] = 1;
        const carve = S.ents.find((e) => e.kind === "carve");
        assert.ok(carve, `${zid} 没摆砍砸点：这一界不该入列`);
        const px = (e) => Math.floor(e.x / TILE), py = (e) => Math.floor(e.y / TILE);
        const cell = (map, e) => map.grid[py(e) * map.width + px(e)];
        const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => MD.canWalk(S.map.grid, px(carve) + dx, py(carve) + dy));
        assert.ok(dir, `${zid} 砍砸点四正邻没有一格站得住人`);
        S.ents = [carve];                          /* 障碍格走不进去，人只能站邻格问 */
        S.player.x = carve.x + dir[0] * TILE; S.player.y = carve.y + dir[1] * TILE;
        return { S, st, carve, cell };
    };
    /* 问一句：先把上一问收回（pending 挂着不许问下一问），再解除沉默与接触锁 */
    const ask = (c) => {
        GameMap.respondCarve(false);
        c.S.pendingCarve = null; c.S.lockUntil = 0; c.carve.carveHush = false;
        asks.length = 0;
        frames(1);
        assert.strictEqual(asks.length, 1, "问不出这一句：这一界的砍砸链断了，后面的断言无从谈起");
        return asks[0];
    };
    try {
        /* ① 册子空着＝一个字都不多（默认档＝现状不变） */
        const m = enter(7, "monkey", "ferry");
        assert.ok(!ask(m).echo, "没听过兽话也凭空多出一行：这一手变成了常驻台词");

        /* ② 册子里存着林带那张脸的原文 → 多一行，原文照搬、步数是实体揣着的实量数 */
        const said = "🦊 赤狐站在缺口那一侧，往北（小地图上方）偏了两步——它不肯走的就是这一条。";
        m.st.heardBeasts = { fox: { guide: said } };
        const info = ask(m);
        assert.ok(info.echo.indexOf(said) !== -1, `那一行没照搬册子里的原文：${info.echo}`);
        assert.ok(info.echo.indexOf(String(m.carve.detour)) !== -1, `那一行报的步数不是实量数：${info.echo}`);
        assert.ok(!/\{(quote|detour|emoji|label)\}/.test(info.echo), "占位没替换就端上桌");
        const fox = MD.BEAST_KINDS.fox;
        assert.ok(info.echo.indexOf(fox.emoji + " " + fox.label) !== -1, "弹窗点名的是这把锯，那一行点名的却是别的脸");
        /* 那一行只进弹窗：同一句话不许在日志里再响一遍 */
        calls.length = 0;
        ask(m);
        assert.ok(!calls.some((k) => k.fn === "log" && k.m && k.m.indexOf(said) !== -1),
            "刻文那一行也进了日志：弹窗正文与日志各念一遍");

        /* ③ 多这一行不改账：点头照旧一把锯开一个口子，且不往本界的账里新添字段、不碰册子 */
        const keys0 = Object.keys(m.st).sort().join(",");
        GameMap.respondCarve(true);
        assert.strictEqual(m.st.inv.ferry, 0, "带着兽话那一行，锯没花掉：一句台词改了一次性道具的账");
        assert.strictEqual(m.cell(m.S.map, m.carve), T.PATH, "带着兽话那一行，口子没开");
        assert.strictEqual(Object.keys(m.st).sort().join(","), keys0, "那一行往本界的账里新添了字段");
        assert.deepStrictEqual(m.st.heardBeasts, { fox: { guide: said } },
            "读一行译文把册子也改了：图鉴里那句「听过的话」迟早变成自己的回声");

        /* ④ 材质对不上就不说：未羊那块石认的是岩带那张脸，林带的话再热也轮不到它 */
        const s = enter(6, "sheep", "chisel");
        s.st.heardBeasts = { fox: { guide: said } };
        assert.ok(!ask(s).echo, "岩带的刻文认了林带那张脸：别族的门被编成了一句话");
        const bade = "🦡 岩獾绕的是山坳那道裂口——它祖祖辈辈刨出来的缝在往北（小地图上方）。";
        s.st.heardBeasts = { badger: { guide: bade } };
        const sinfo = ask(s);
        assert.ok(sinfo.echo.indexOf(bade) !== -1 && sinfo.echo.indexOf(String(s.carve.detour)) !== -1,
            `未羊那一行没读岩带的原文与实量数：${sinfo.echo}`);

        /* ⑤ 亥猪名册里没有林带那张脸（现读名册），修筏木那一问照旧沉默 */
        assert.strictEqual(MD.CHAPTER_BEASTS.pig.map((k) => MD.BEAST_KINDS[k].band).indexOf("tree"), -1,
            "亥猪名册里进了林带那张脸：⑤ 那条「猪界照旧沉默」就不成立了，CARVE_ECHO 也得跟着补一档");
        const p = enter(10, "pig", "saw");
        p.st.heardBeasts = { duck: { guide: "🦆 野鹜说浅滩在往南（小地图下方）。" }, fox: { guide: said } };
        assert.ok(!ask(p).echo, "修筏木那一问也挂上了兽话：CARVE_ECHO 没有 raftwood 这一档，挂上就是编的");
    } finally {
        /* 收回最后一问：pending 挂着不清，下一条用例的 tryCarve 会被这道闸整个吞掉 */
        GameMap.state.pendingCarve = null;
        delete globalThis.GameUI;
        globalThis.currentChapterIndex = prev;
        GameMap.hide();
    }
});

test("⛏️ 砸石链：锤凿与云梯两本账、首套入包、第二套就地化作暖意", () => {
    const prev = globalThis.currentChapterIndex;
    globalThis.currentChapterIndex = () => 6;              // 未羊：岩带＋锤凿那一界（CHAPTER_ORDER 第 6 席）
    const asks = [];
    globalThis.GameUI = { askCarve: (info) => { asks.push(info); return true; } };
    const MD = globalThis.GameMapData;
    try {
        GameMap.show();
        const S = GameMap.state;
        const st = GAME.mapState.sheep;
        const carve = S.ents.find((e) => e.kind === "carve");
        const chisel = S.ents.find((e) => e.item === "chisel");
        assert.ok(carve && chisel, "未羊缺了可砸的巨石或锤凿：砍点与工具是一对，缺一就不该立这一族");
        const px = (e) => Math.floor(e.x / TILE), py = (e) => Math.floor(e.y / TILE);
        const cell = (map, e) => map.grid[py(e) * map.width + px(e)];
        const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => MD.canWalk(S.map.grid, px(carve) + dx, py(carve) + dy));
        assert.ok(dir, "砍砸点四正邻没有一格站得住人");
        const stand = () => { S.ents = [carve]; S.player.x = carve.x + dir[0] * TILE; S.player.y = carve.y + dir[1] * TILE; S.lockUntil = 0; };

        /* ① 兜里有云梯也照样是空手：砸石不认 ferry 那本账 */
        st.inv.chisel = 0;
        st.inv.ferry = 1;
        stand();
        frames(1);
        assert.strictEqual(asks.length, 0, "没锤凿也弹窗");
        assert.ok(calls.some((c) => c.fn === "log" && /锤凿/.test(c.m)), "空手没说缺锤凿");
        assert.strictEqual(st.inv.ferry, 1, "被拒那一手吞了云梯：两本账混成一本");

        /* ② 拾锤凿：入包、进 opened、下场 */
        calls.length = 0;
        S.ents = [chisel];
        S.player.x = chisel.x; S.player.y = chisel.y; S.lockUntil = 0;
        frames(1);
        assert.strictEqual(st.inv.chisel, 1, "锤凿没进背包");
        assert.ok(st.opened.indexOf(chisel.id) !== -1, "拾过的锤凿没记进本章进度");
        assert.ok(!S.ents.some((e) => e.id === chisel.id), "拾过还站在原地");
        assert.ok(calls.some((c) => c.fn === "log" && /拾得「锤凿」/.test(c.m)), "拾取句没说拾的是什么");

        /* ③ 去拿锤凿＝走开过：回圈那一拍解除 ① 的沉默，这才该问 */
        S.ents = [carve];
        S.player.x = carve.x + dir[0] * TILE * 3; S.player.y = carve.y + dir[1] * TILE * 3;
        S.lockUntil = 0;
        frames(1);
        assert.strictEqual(asks.length, 0, "还站在圈外就问了");
        stand();
        frames(1);
        assert.strictEqual(asks.length, 1, "揣着锤凿不问一句");
        assert.ok(/锤凿/.test(asks[0].tool), "弹窗没点名锤凿");
        GameMap.respondCarve(true);
        assert.strictEqual(st.inv.chisel, 0, "砸完没吞锤凿：一锤子账变成无限锤");
        assert.strictEqual(st.inv.ferry, 1, "砸一块石把 📏 云梯的账也吃了");
        assert.strictEqual(cell(S.map, carve), T.PATH, "石头砸开格子没通");

        /* ④ 第二套落地化作暖意：不入包、不清账（兜底口径，与 👟/🏮 同一族） */
        st.inv.chisel = 1;
        GAME.player.hp = 10;
        GAME.player.mp = 2;
        const dup = { id: "chisel-dup", kind: "item", item: "chisel", glyph: "⛏️", x: S.player.x, y: S.player.y };
        S.ents = [dup];
        S.lockUntil = 0;
        calls.length = 0;
        frames(1);
        assert.strictEqual(st.inv.chisel, 1, "第二套装进了背包：封顶口径被绕过");
        assert.ok(GAME.player.hp > 10, "溢出没化作暖意");
        assert.ok(calls.some((c) => c.fn === "log" && /又是一套锤凿/.test(c.m)), "溢出没说清那一套去哪了");
    } finally {
        delete globalThis.GameUI;
        globalThis.currentChapterIndex = prev;
    }
});

/* ---------- 🚣 破筏链（亥猪）两条用例共用的锯树步 ----------
   走真实弹窗链：邻格搭话→askCarve 点头→respondCarve 落账。返回这一棵的 id。 */
function fellTree(S, carve) {
    const MD = globalThis.GameMapData;
    const px = (e) => Math.floor(e.x / TILE), py = (e) => Math.floor(e.y / TILE);
    const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => MD.canWalk(S.map.grid, px(carve) + dx, py(carve) + dy));
    assert.ok(dir, "修筏树四正邻没有一格站得住人");
    S.ents = [carve];
    S.player.x = carve.x + dir[0] * TILE; S.player.y = carve.y + dir[1] * TILE;
    S.lockUntil = 0; carve.carveHush = false;
    frames(1);
    assert.strictEqual(S.pendingCarve, carve, "揣着锯不问这一棵「要不要用」");
    GameMap.respondCarve(true);
    assert.strictEqual(S.map.grid[py(carve) * S.map.width + px(carve)], GameMapData.T.PATH, "树倒了格子没开");
    assert.ok(GAME.mapState.pig.opened.indexOf(carve.id) !== -1, "锯倒的树没记进本片账：修筏人数不到它");
    return carve.id;
}

test("🚣 破筏链：筏拾得起架不开 → 一把锯锯倒两棵 → 修筏人数讫换底 → 推筏下水门开", () => {
    const prev = globalThis.currentChapterIndex;
    globalThis.currentChapterIndex = () => 10;              // 亥猪：CHAPTER_ORDER 第 10 席
    const MD = globalThis.GameMapData;
    const asks = [];
    globalThis.GameUI = { askCarve: (info) => { asks.push(info); return true; } };
    /* 村民用真 npctalk：与委托换钥那条同一副最小 DOM 桩 + Space 逐句推进 */
    const doc = globalThis.document;
    doc.createElement = () => ({
        innerHTML: "", textContent: "", style: {},
        classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
        addEventListener: noop,
        querySelector: () => ({ textContent: "", style: {} })
    });
    doc.body = { appendChild: noop };
    try {
        const Talk = requireFresh("../js/map/npctalk.js");
        const press = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
        const finishTalk = () => {
            for (let i = 0; i < 80 && Talk.isTalking(); i++) press("Space");
            assert.ok(!Talk.isTalking(), "连续按 Space 应能说完对话");
        };
        GameMap.show();
        const S = GameMap.state;
        const st = GAME.mapState.pig;
        const river = S.map.river;
        assert.ok(river, "亥猪没有水带：破筏的门禁没有 ⚓ 渡口可站");
        assert.strictEqual(S.map.boatTotal, MD.CARVE_MAX, "这一片没标满修筏的树：作者口径「两棵」换弦了");
        const carves = S.ents.filter((e) => e.kind === "carve");
        const sawEnt = S.ents.find((e) => e.item === "saw");
        const raft = S.ents.find((e) => e.item === "ferry");
        const gate = S.ents.find((e) => e.kind === "gate");
        const npc = S.ents.find((e) => e.kind === "npc");
        assert.ok(carves.length === MD.CARVE_MAX && sawEnt && raft && gate && npc,
            "链上缺了脸：树／锯／筏／渡口／村民，少一环这界就讲不出故事");

        /* ① 拾筏：入包，但那句必须当场是破底——推它下水能开门的旧话在猪界是假话 */
        standNextTo(S, raft);
        frames(1);
        assert.strictEqual(st.inv.ferry, 1, "筏子没进背包");
        assert.ok(calls.some((c) => c.fn === "log" && /底是烂的/.test(c.m)), "拾起破筏还在念「推到渡口这道门就开了」");
        assert.ok(!calls.some((c) => c.fn === "log" && /渡口架开了/.test(c.m)), "拾取那一手就把门开了：渡口成了摆设");

        /* ② 揣筏撞门：烂筏架不开，可话说完得给出浅滩那条活路；账分文不动 */
        standNextTo(S, gate);
        S.player.x = gate.x - 4;
        frames(1);
        const deny = calls.find((c) => c.fn === "log" && /沤过的豆腐/.test(c.m));
        assert.ok(deny, "揣着烂筏撞门没被拒：修筏人成了摆设");
        assert.ok(deny.m.includes(MD.CARVE_MAX + "根新木头"), "拒客句里的树数不是现读：" + deny.m);
        assert.ok(/浅滩/.test(deny.m) && !/\{trees\}|\{side\}/.test(deny.m), "不修也走得通那条没交代，或占位没填就端上桌");
        assert.strictEqual(st.inv.ferry, 1, "被拒那一手把筏子扣了");
        assert.strictEqual(st.gateOpen, 0, "没修没架，闸口的账先记上了");
        assert.ok(!gate.open, "拒客那一手把门开成了地标");
        river.gate.forEach((i) => assert.strictEqual(S.map.grid[i], T.WATER, "嘴上说架不开，手上却铺了桥"));
        assert.ok(/🚣\(破\)/.test(document.getElementById("map-items").textContent), "HUD 不替玩家记这筏是烂的");

        /* ③ 拾锯：入包；第二把落地同 ⛏️ 一条溢出口径 */
        calls.length = 0;
        standNextTo(S, sawEnt);
        frames(1);
        assert.strictEqual(st.inv.saw, 1, "短锯没进背包");
        assert.ok(calls.some((c) => c.fn === "log" && /拾得「短锯」/.test(c.m)), "拾取句没说拾的是什么");
        GAME.player.hp = 10;
        const dupSaw = { id: "saw-dup", kind: "item", item: "saw", glyph: "✂️", x: S.player.x, y: S.player.y };
        S.ents = [dupSaw];
        S.lockUntil = 0;
        calls.length = 0;
        frames(1);
        assert.strictEqual(st.inv.saw, 1, "兜里已有一把还塞进第二把：封顶口径被绕过");
        assert.ok(GAME.player.hp > 10, "第二把锯没化作暖意");
        assert.ok(calls.some((c) => c.fn === "log" && /又是一把短锯/.test(c.m)), "溢出的那把没对玩家交代去哪了");

        /* ④ 修筏人先说一句「去锯够两根」——接单在前，两根木头在后 */
        st.keyQuest = 2;                       // 委托一（换钥）已结清：修筏排在它后面
        assert.ok(Talk.open(npc), "委托已结清还是开不了口");
        finishTalk();
        assert.strictEqual(st.boatQuest, 1, "修筏人没把委托交出去");

        /* ⑤ 一把锯锯倒两棵：锯不烧账，木头才是账 */
        fellTree(S, carves[0]);
        assert.strictEqual(st.inv.saw, 1, "修筏的锯烧了账：第二棵树永远锯不倒，筏永远修不好");
        /* 半路复命：数差一根，不许换底 */
        assert.ok(Talk.open(npc)); finishTalk();
        assert.strictEqual(st.boatQuest, 1, "锯一根就换底：修筏人的账不数这一片的树");
        fellTree(S, carves[1]);
        assert.strictEqual(asks.length, 2, "弹窗问的次数与树数对不上");
        assert.ok(asks.every((i) => i.material === "raftwood" && /短锯/.test(i.tool)), "猪界的弹窗借了别界的工具名");
        assert.ok(asks.every((i) => /不会消耗/.test(i.cost || "")), "猪界弹窗还在替猴羊念「用出去，它就留在这界了」——这句在这界是假话");

        /* ⑥ 数讫换底：本机没有区域轮次那一维，修讫就是 boatQuest 走到 2 */
        S.fx.length = 0;
        const played = [], oldSfx = globalThis.GameSfx;
        globalThis.GameSfx = { play: (name) => played.push(name) };
        try { assert.ok(Talk.open(npc)); finishTalk(); }
        finally { globalThis.GameSfx = oldSfx; }
        assert.strictEqual(st.boatQuest, 2, "锯够了树，修筏人不换底");
        assert.ok(S.fx.some((f) => f.color === "#7dd3fc" && f.x === S.player.x && f.y === S.player.y),
            "交木修筏完成没有水波反馈");
        assert.ok(played.includes("fish"), "交木修筏完成没有水声反馈");
        assert.ok(calls.some((c) => c.fn === "log" && /这副新底比你来得还快/.test(c.m)),
            "修筏复命那段话没进日志：交完差就再也翻不回来");

        /* ⑦ 推筏下水：这一把筏只买这一道的账 */
        calls.length = 0;
        standNextTo(S, gate);
        S.player.x = gate.x - 4;
        frames(1);
        assert.strictEqual(st.gateOpen, 1, "修好的筏架不开门");
        assert.strictEqual(st.inv.ferry, 0, "筏没消耗：一副筏开两道门");
        assert.ok(calls.some((c) => c.fn === "log" && /渡口架开了/.test(c.m)), "开了门没有结清句");
        river.gate.forEach((i) => assert.strictEqual(S.map.grid[i], T.PATH, "桥面没铺上"));

        /* ⑧ 重进本界：门常开、倒下的树不长回来 */
        GameMap.ensure(true);
        const S2 = GameMap.state;
        S2.map.river.gate.forEach((i) => assert.strictEqual(S2.map.grid[i], T.PATH, "重进本界筏又烂门又关"));
        const gate2 = S2.ents.find((e) => e.kind === "gate");
        assert.ok(gate2 && gate2.open, "重进本界渡口回到了未开封状态");
        assert.strictEqual(S2.ents.filter((e) => e.kind === "carve").length, 0, "重进本界锯倒的树长回来了");
    } finally {
        const T2 = globalThis.GameNpcTalk;
        if (T2) while (T2.isTalking()) (listeners.keydown || []).forEach((fn) => fn({ code: "Escape", preventDefault: noop, stopPropagation: noop }));
        delete globalThis.GameUI;
        delete globalThis.GameNpcTalk;
        delete doc.createElement; delete doc.body;
        globalThis.currentChapterIndex = prev;
    }
});

/* ---------- 🚣 换一片山野：旧片的树不修这一片的筏 ----------
   对面机器那条用例靠「区域轮次」（cycle）那一维；本机没有它，能拧的只有护栏旋钮 setVariant。
   钉的仍是同一条判据：修筏人数的是**带变体号**的 carve id——拿裸 "carve" 打头去数，
   第 0 片锯倒的两棵会把第 1 片的新筏当场「修好」，玩家一棵没锯就能推筏下水。 */
test("🚣 旧片的木头不修新片的筏：修筏人只数这一片被拆的格，手里的旧锯照样锯得倒新树", () => {
    const prev = globalThis.currentChapterIndex;
    globalThis.currentChapterIndex = () => 10;              // 亥猪
    globalThis.GameUI = { askCarve: () => true };
    const doc = globalThis.document;
    doc.createElement = () => ({
        innerHTML: "", textContent: "", style: {},
        classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
        addEventListener: noop,
        querySelector: () => ({ textContent: "", style: {} })
    });
    doc.body = { appendChild: noop };
    try {
        const Talk = requireFresh("../js/map/npctalk.js");
        const press = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
        const finishTalk = () => { for (let i = 0; i < 80 && Talk.isTalking(); i++) press("Space"); };
        GameMap.show();
        const S = GameMap.state;
        const st = GAME.mapState.pig;
        const oldCarves = S.ents.filter((e) => e.kind === "carve");
        assert.ok(oldCarves.length >= 1, "第 0 片没标修筏木：这条判据没东西可数");
        /* 造「旧片把树都锯了、这一片的筏已在手上」的账，再换一片山野 */
        st.opened.push.apply(st.opened, oldCarves.map((e) => e.id));
        st.keyQuest = 2; st.boatQuest = 1;
        st.inv.saw = 1; st.inv.ferry = 1; st.gateOpen = 0;
        GameMap.setVariant(1);
        GameMap.ensure(true);
        const S2 = GameMap.state;
        assert.strictEqual(S2.map.variant, 1, "旋钮没接到运行时");
        assert.ok(S2.map.boatTotal > 0, "第 1 片一棵修筏木都没标：这一片根本没有链，用例退场");
        const newCarves = S2.ents.filter((e) => e.kind === "carve");
        const npc2 = S2.ents.find((e) => e.kind === "npc");
        const gate2 = S2.ents.find((e) => e.kind === "gate");
        assert.ok(npc2 && gate2 && newCarves.length === S2.map.boatTotal, "新区域缺了链上的脸：树／渡口／村民");
        assert.ok(newCarves.every((e) => e.id.indexOf("carve#1_") === 0),
            "新片的 carve id 不带变体号：两片共用一本 opened 账");

        /* ① 旧账不认：这一片一棵没锯，筏不许「免锯自修」 */
        assert.ok(Talk.open(npc2)); finishTalk();
        assert.strictEqual(st.boatQuest, 1, "裸 carve 打头数旧账：新区域的筏被上一片的木头当场修好了");
        /* 撞一次这一片的门：拒客那一句自己会把 HUD 刷出来（不撞门就没人 updateHud，读到的还是上一帧的字） */
        standNextTo(S2, gate2);
        S2.player.x = gate2.x - 4;
        frames(1);
        assert.strictEqual(st.gateOpen, 0, "旧账把这一片的门直接开了");
        assert.ok(/🚣\(破\)/.test(document.getElementById("map-items").textContent), "旧账把 HUD 也骗过去了");

        /* ② 旧锯就锯得倒新树：不必先寻这一片的新锯，逐棵锯到数讫 */
        newCarves.forEach((e) => { fellTree(S2, e); assert.strictEqual(st.inv.saw, 1, "上一片的锯到了这一片不认，或锯烧了账"); });
        assert.ok(Talk.open(npc2)); finishTalk();
        assert.strictEqual(st.boatQuest, 2, "这一片锯够了树，修筏人不认新账");
        standNextTo(S2, gate2);
        S2.player.x = gate2.x - 4;
        frames(1);
        assert.strictEqual(st.gateOpen, 1, "修好的筏架不开这一片的门");
        assert.strictEqual(st.inv.ferry, 0, "旧筏把这一片的门也开了：筏钱没重收");
        GameMap.setVariant(0);
    } finally {
        const T2 = globalThis.GameNpcTalk;
        if (T2) while (T2.isTalking()) (listeners.keydown || []).forEach((fn) => fn({ code: "Escape", preventDefault: noop, stopPropagation: noop }));
        delete globalThis.GameUI;
        delete globalThis.GameNpcTalk;
        delete doc.createElement; delete doc.body;
        globalThis.currentChapterIndex = prev;
    }
});

/* ---------- 🏮 十灯夜行：终界灯账、拾灯开眼、王座入场券上的暗层数 ----------
   账只有一个算处（GameMap.lampDimming）：目标行、拾灯播报、入场券三张嘴都问它。
   这里钉的是「三张嘴报同一个数」与「别界不沾这一手」——缩放那半由 core 用例钉，不在这复制。 */
function dragonWorld() {
    globalThis.currentChapterIndex = () => 12;
    GAME.data.enemies = GAME.data.enemies.concat([
        { id: "dragon_normal", zodiac: "龙", name: "普通飞龙", emoji: "🐉", appearMin: 1, appearMax: 20 },
        { id: "dragon_demon", zodiac: "龙", name: "龙妖", emoji: "👹", appearMin: 1, appearMax: 20 },
        { id: "dragon_captain", zodiac: "龙", name: "龙队长", emoji: "🛡️", appearMin: 1, appearMax: 20 },
        { id: "dragon_prince", zodiac: "龙", name: "龙王子", emoji: "🤴", unique: true, appearMin: 1, appearMax: 20 },
        { id: "dragon_king", zodiac: "龙", name: "龙王", emoji: "👑", unique: true, appearMin: 1, appearMax: 20 }
    ]);
}
test("🏮 十灯夜行：终界拾一盏灯少一层暗，目标行、播报与入场券报同一个数", () => {
    const prevIdx = globalThis.currentChapterIndex;
    const prevEnemies = GAME.data.enemies;
    dragonWorld();
    try {
        GameMap.setFogEnabled(true);   /* 开眼那一手量的是记忆层：雾被前面的用例关了就得自己拧开 */
        GameMap.show();
        const S = GameMap.state;
        const st = GAME.mapState.dragon;
        assert.strictEqual(S.zid, "dragon");
        const king = S.ents.find((e) => e.tier === "king");
        assert.ok(king, "王座没上终界的图");
        const lamps = S.ents.filter((e) => e.item === "lamp" && /^lamp\d+$/.test(e.id));
        assert.ok(lamps.length >= 2, "终界界灯少于两盏，暗账没法分摊");
        const d0 = GameMap.lampDimming();
        assert.strictEqual(d0.total, lamps.length, "分母就是图上那几盏界灯");
        assert.strictEqual(d0.lit, 0);
        assert.strictEqual(d0.dark, d0.total, "一盏没亮，暗就该是满的");
        frames(1);
        assert.ok(document.getElementById("map-goal").textContent.includes(`⛓ 云渊之暗 ${d0.dark}/${d0.total}`),
            "站在王座前（哪怕还锁着）目标行没报暗层数");

        /* ① 入场券：王座解锁后撞上去，ctx.lampDark 必须就是当下这本账。
           先把 S.ents 还原成整张图——standNextTo 会把别的实体挪走，而灯账的分母数的正是「图上+已拾」：
           图被搬空，暗层就成了 0，票上那枚数也就量不到真账了 */
        const allEnts = S.ents.slice();
        GAME.deadUniques.push("dragon_prince", "dragon_princess");
        S.ents = allEnts;
        GameMap.refreshEntities("dragon");   /* 王的 locked 是建图那一刻定的：领袖清完要刷一次闸，票才发得出去 */
        const king2 = S.ents.find((e) => e.tier === "king");
        assert.ok(king2 && !king2.locked, "refreshEntities 之后王座仍锁着");
        calls.length = 0;
        standNextTo(S, king2, S.ents.filter((e) => e !== king2));
        frames(1);
        const ticket = calls.find((c) => c.fn === "startBattleOnMap" && c.enemyId === "dragon_king");
        assert.ok(ticket, "撞上王座没发起战斗");
        assert.strictEqual(ticket.lampDark, d0.dark, "入场券上的暗层数与灯账不同");
        GAME.battleActive = false; S.pending = null; S.lockUntil = 0;

        /* ② 逐盏拾尽：每一盏都就地亮起、账少一层、HUD 跟到最后一句「满界灯明」。
           其余没拾的界灯要一直留在图上（others），分母才不跟着搬运漂移 */
        const lampList = lamps.slice();
        for (let i = 0; i < lampList.length; i++) {
            calls.length = 0;
            standNextTo(S, lampList[i], [king2].concat(lampList.slice(i + 1)));
            frames(1);
            const d = GameMap.lampDimming();
            assert.strictEqual(d.total, d0.total, "分母跟着拾取漂移了：界灯数应是撒下来就定死的");
            assert.strictEqual(d.lit, i + 1, `第 ${i + 1} 盏没记进已亮账`);
            assert.strictEqual(d.dark, d0.total - (i + 1));
            assert.ok(st.opened.indexOf(lampList[i].id) !== -1, "拾过的灯没记进 opened：重进本界会长回来");
            assert.ok(!S.ents.some((e) => e.id === lampList[i].id), "拾过的灯还站在图上");
            const line = calls.filter((c) => c.fn === "log").map((c) => c.m).join("\n");
            assert.ok(line.includes("第 " + (i + 1) + " 盏就地亮起"), `第 ${i + 1} 盏的播报不对：${line}`);
            if (i === 0) assert.match(line, /撑开一圈/, "拾灯没就地开眼（雾账与播报脱节）");
            if (i + 1 < d0.total) {
                assert.ok(line.includes("尚余 " + (d0.total - i - 1) + " 层"), "暗层余数没跟着账走");
                assert.ok(document.getElementById("map-goal").textContent.includes(`云渊之暗 ${d0.total - i - 1}/${d0.total}`),
                    "目标行的暗数与灯账不同步");
            } else {
                assert.match(line, /最后一层黑暗也讨尽/, "讨尽那一盏没给收尾一句");
                assert.match(document.getElementById("map-goal").textContent, /☀ 满界灯明/, "满灯后目标行还挂着暗链");
            }
        }

        /* ③ 满灯后再撞王座：票带 0，不缺席（缺席＝战斗层读成 undefined＝老面板，玩家白跑一趟） */
        calls.length = 0;
        standNextTo(S, king2);
        frames(1);
        const ticket2 = calls.find((c) => c.fn === "startBattleOnMap" && c.enemyId === "dragon_king");
        assert.ok(ticket2 && ticket2.lampDark === 0, "满灯那一战该递一张 0 层的票");
        GAME.battleActive = false; S.pending = null; S.lockUntil = 0;

        /* ④ 红证·分母只认界灯：战斗掉落的 bonuslamp 进不了账；背包超发也只夹到分母 */
        const before = GameMap.lampDimming();
        S.ents.push({ id: "bonuslamp7", kind: "item", item: "lamp", x: S.player.x, y: S.player.y });
        assert.strictEqual(GameMap.lampDimming().total, before.total, "bonuslamp 混进了分母：暗账会凭空多一层");
        S.ents.pop();
        st.inv.lamp = before.total + 3;
        const over = GameMap.lampDimming();
        assert.strictEqual(over.lit, before.total, "已亮数没夹到分母：多烧的香火要扣到王的账上");
        assert.strictEqual(over.dark, 0);
    } finally {
        GAME.data.enemies = prevEnemies;
        globalThis.currentChapterIndex = prevIdx;
    }
});

test("🏮 十灯夜行不越界：别界的拾灯走老文案，别界的王票上不带 lampDark", () => {
    /* 红证的另一半：漏了 S.zid === "dragon" 认脸，每一界拾灯都报暗；
       漏了 tier/界认脸，每位王的票都多一枚暗层数。两头都得量到不沾。 */
    GameMap.show();
    const S = GameMap.state;
    assert.strictEqual(S.zid, "rat");
    const allRat = S.ents.slice();
    const lamp = S.ents.find((e) => e.item === "lamp");
    assert.ok(lamp, "鼠界没有灯");
    calls.length = 0;
    standNextTo(S, lamp);
    frames(1);
    const line = calls.filter((c) => c.fn === "log").map((c) => c.m).join("\n");
    assert.match(line, /拾得「照妖灯」/, "别界拾灯换了文案");
    assert.doesNotMatch(line, /云渊之暗|就地亮起/, "暗账漏到了别界");
    /* 算处本身不认界（三张嘴才认界）：在鼠界它照样把那盏拾过的灯记成 1/1/0 */
    const d = GameMap.lampDimming();
    assert.ok(d.total >= 1 && d.lit === 1 && d.dark === d.total - 1,
        `灯账在别界算不动了：${JSON.stringify(d)}`);

    GAME.deadUniques.push("rat_prince", "rat_princess");
    S.ents = allRat;
    GameMap.refreshEntities("rat");
    const king = S.ents.find((e) => e.tier === "king");
    assert.ok(king && !king.locked, "刷完闸鼠王还锁着");
    calls.length = 0;
    standNextTo(S, king, S.ents.filter((e) => e !== king));
    frames(1);
    const ticket = calls.find((c) => c.fn === "startBattleOnMap" && c.enemyId === "rat_king");
    assert.ok(ticket, "鼠王票没发出去");
    assert.strictEqual(ticket.lampDark, undefined, "别界的王也带暗层数：认脸漏了");
    GAME.battleActive = false; S.pending = null; S.lockUntil = 0;
});

/* ---------- ⚡ 碾压秒杀 ---------- */
test("⚡ 碾压秒杀：默认关；开后须「这一型斩杀过 + 等级压满一截」才就地结清，unique 照旧开战", () => {
    const touch = (S, e) => { standNextTo(S, e); frames(2); };
    /* 目标取本章第一只非 unique 野怪（地形怪与补刷怪皆可，不赌补刷一定发生） */
    const freshWild = () => {
        GameMap.show();
        const S = GameMap.state;
        const foe = S.ents.find((e) => e.kind === "enemy" && !e.unique);
        assert.ok(foe, "地图上没有普通野怪，用例无从验证");
        return { S, foe };
    };

    /* 1) 开关默认关：同条件也不秒，照常弹窗开战 */
    let { S, foe } = freshWild();
    GAME.defeatedNormal = [foe.enemyId];
    GAME.player.level = 50;
    touch(S, foe);
    assert.ok(calls.some((c) => c.fn === "startBattleOnMap" && c.entityId === foe.id), "开关没开却碾了过去");

    /* 2) 开了但没斩杀过这一型：照旧开战 */
    resetWorld();
    ({ S, foe } = freshWild());
    GAME.crushEnabled = true;
    GAME.player.level = 50;
    touch(S, foe);
    assert.ok(calls.some((c) => c.fn === "startBattleOnMap" && c.entityId === foe.id), "没打过的种类不该被秒");

    /* 3) 开了也打过的、但等级没压满一截（lvlRange 下界 +8）：照旧开战 */
    resetWorld();
    ({ S, foe } = freshWild());
    GAME.crushEnabled = true;
    GAME.defeatedNormal = [foe.enemyId];
    GAME.player.level = 5;   // 桩敌表没写 lvlRange → 下界折算为 1，5 < 1+8
    touch(S, foe);
    assert.ok(calls.some((c) => c.fn === "startBattleOnMap" && c.entityId === foe.id), "等级差不够就秒杀，等于白送");

    /* 4) 全条件齐：不进战斗界面，点位/额度/经验/生涯账就地结清，且不记委托击杀数 */
    resetWorld();
    ({ S, foe } = freshWild());
    GAME.unlockedCards = GAME.unlockedCards || [];
    globalThis.rollCardDrop = () => null;   // 掉落口径归 battle 层测，这里隔离随机
    globalThis.addStat = (k, n) => { GAME.stats[k] = (GAME.stats[k] || 0) + n; };
    GAME.crushEnabled = true;
    GAME.defeatedNormal = [foe.enemyId];
    GAME.player.level = 9;
    touch(S, foe);
    assert.ok(!calls.some((c) => c.fn === "startBattleOnMap"), "秒杀不该拉起战斗");
    assert.ok(!S.ents.some((e) => e.id === foe.id), "碾过的敌人还站在图上");
    const st = GAME.mapState.rat;
    if (!foe.roam) assert.ok(st.cleared.indexOf(foe.id) > -1, "地形怪点位没记进 cleared");
    assert.strictEqual(st.kills, 0, "秒杀记进委托击杀数：斩妖委托会被一键刷穿");
    assert.ok(st.tierKills[foe.tier] >= 1, "秒杀没占分档额度：这一界的怪会杀不完");
    assert.strictEqual(GAME.stats.kills, 1, "生涯击杀该照记");
    assert.ok(calls.some((c) => c.fn === "log" && /⚡/.test(c.m || "")), "秒杀要给一条看得见的日志");
    delete globalThis.addStat; delete globalThis.rollCardDrop;   // 桩只服务本段，别留到后面的用例

    /* 5) unique（本章领袖）即便被塞进名册也豁免：主线不能用脚踩过去 */
    resetWorld();
    GameMap.show();
    S = GameMap.state;
    const prince = S.ents.find((e) => e.tier === "prince");
    GAME.crushEnabled = true;
    GAME.defeatedNormal = ["rat_prince"];
    GAME.player.level = 99;
    touch(S, prince);
    assert.ok(calls.some((c) => c.fn === "startBattleOnMap" && c.entityId === prince.id), "领袖被秒了：主线成了脚踩即得");
});

/* ---------- 📣 临死一嗓子：被碾之前有概率把同族喊来 ---------- */
test("📣 碾压救兵：概率到了才落人，落点贴着尸体 1~2 格、吃这一界的额度；额度尽了整句不说", () => {
    /* 钟摆只在这一段被拨：概率闸与落点洗牌都问 Math.random，桩成常数才能把「喊／不喊」钉死。
       注意桩成 0 顺手把补刷也冻住了（findRoamCell 永远摇到 0,0 那块界墙）——正好省得 trickle 的怪混进落点半径里。 */
    const withRoll = (v, body) => {
        const real = Math.random;
        Math.random = () => v;
        try { return body(); } finally { Math.random = real; }
    };
    /* 碾一遍本章第一只吃额度的野怪，带回尸体那一格与它那一档的账 */
    const crushOnce = (rate) => {
        resetWorld();
        GameMap.show();
        const S = GameMap.state;
        const foe = S.ents.find((e) => e.kind === "enemy" && !e.unique && !e.doorGuard);
        assert.ok(foe, "地图上没有普通野怪，用例无从验证");
        /* 会游荡的杂兵在被碾之前自己走开一格，尸体那一格就成了两处，落点半径没法量 */
        foe.wander = false; foe.tx = 0; foe.ty = 0;
        const cell = { x: Math.floor(foe.x / TILE), y: Math.floor(foe.y / TILE) };
        GAME.crushEnabled = true;
        GAME.defeatedNormal = [foe.enemyId];
        GAME.player.level = 9;
        const st = GAME.mapState[S.zid];
        const onTier = () => S.ents.filter((e) => e.kind === "enemy" && !e.unique && !e.doorGuard && e.tier === foe.tier);
        const nearby = () => onTier().filter((e) => Math.abs(Math.floor(e.x / TILE) - cell.x) + Math.abs(Math.floor(e.y / TILE) - cell.y) <= 2);
        withRoll(rate, () => { standNextTo(S, foe); frames(2); });
        return { S, st, foe, cell, onTier, nearby, said: () => calls.filter((c) => c.fn === "log" && /📣/.test(c.m || "")) };
    };

    /* 1) 概率没到：这一嗓子压根没喊出口，图上不多一只 */
    let r = crushOnce(0.99);
    assert.ok(!r.S.ents.some((e) => e.id === r.foe.id), "概率没到也要照碾：本体留在图上了");
    assert.ok(calls.some((c) => c.fn === "log" && /⚡/.test(c.m || "")), "那一嗓子不该把 ⚡ 结清也带走");
    assert.strictEqual(r.said().length, 0, "概率没到却喊来了人");
    assert.strictEqual(r.nearby().length, 0, "概率没到，尸体脚边不该冒出同族");

    /* 2) 概率到了：尸体 1~2 格内真落地，话皮里的只数＝真落地的只数 */
    r = crushOnce(0);
    assert.ok(!r.S.ents.some((e) => e.id === r.foe.id), "喊了人就没把本体碾掉？");
    const called = r.nearby();
    assert.ok(called.length >= 1 && called.length <= 2, "一嗓子该落 1~2 只，实际 " + called.length);
    assert.strictEqual(r.said().length, 1, "喊来了人却不吭声：玩家不知道脚下这一堆是刚补的");
    const line = r.said()[0].m;
    assert.ok(r.foe.label && line.indexOf(r.foe.label) > -1, "那句话没点它自己的名字：" + line);
    assert.ok(line.indexOf(String(called.length)) > -1, "话皮报的只数 ≠ 真落地的只数（喊两只来一只＝空头）：" + line);
    const px = Math.floor(r.S.player.x / TILE), py = Math.floor(r.S.player.y / TILE);
    called.forEach((e) => {
        const cx = Math.floor(e.x / TILE), cy = Math.floor(e.y / TILE);
        const d = Math.abs(cx - r.cell.x) + Math.abs(cy - r.cell.y);
        assert.ok(d >= 1 && d <= 2, "救兵没贴在尸体脚边（离了 " + d + " 格），下一脚撞不上就不算玩法");
        assert.ok(GameMap.walkableTile(cx, cy), "救兵落进了走不得的格子里");
        assert.ok(!(cx === px && cy === py), "救兵叠在玩家脚下：下一帧再碾一次，那是自锁回路");
        assert.strictEqual(e.tier, r.foe.tier, "喊来的不该是别的档");
        assert.strictEqual(e.enemyId, r.foe.enemyId, "喊来的同族换了型号：额度与图鉴两头对不上");
        assert.ok(e.roam && !e.unique, "救兵没按补刷野怪的户口建（roam/unique）");
        assert.ok(r.st.roam.some((rec) => rec.id === e.id), "救兵没记进 st.roam：存档一开就凭空蒸发");
    });
    assert.strictEqual(new Set(r.S.ents.map((e) => e.id)).size, r.S.ents.length, "实体 id 撞号：存档与点位账会互相顶掉");
    assert.strictEqual(new Set(r.st.roam.map((rec) => rec.id)).size, r.st.roam.length, "补刷点位 id 撞号");
    assert.strictEqual(r.st.kills, 0, "救兵落进委托击杀数：斩妖委托又被 ⚡ 刷穿了");

    /* 2b) 喊来的那几只不吃 ⚡：踩上去真开战，旗标既在实体上、也在点位记录里、还挂在开战那张票上 */
    const bk = called[0];
    bk.wander = false; bk.tx = 0; bk.ty = 0;
    assert.ok(bk.back, "救兵身上没带 back 旗标");
    assert.ok(/援兵·/.test(bk.label) && /📣/.test(bk.emoji), `救兵在图上与同族一模一样（${bk.emoji} ${bk.label}）：玩家分不清哪几只要真打`);
    const rec = r.st.roam.find((x) => x.id === bk.id);
    assert.ok(rec && rec.back, "点位记录没记 back：读档回来它就降回一脚能踩的");
    const mark = calls.length;
    standNextTo(r.S, bk); frames(2);
    const go = calls.slice(mark).find((c) => c.fn === "startBattleOnMap" && c.entityId === bk.id);
    assert.ok(go, "援兵还被 ⚡ 代劳：那一嗓子等于白喊，玩家永远不用为它拔剑");
    assert.strictEqual(go.back, true, "开战那张票上没递 back：战斗层抬不了面板，两侧各自绿、接缝没人量");
    assert.ok(!calls.slice(mark).some((c) => c.fn === "log" && /⚡/.test(c.m || "")), "踩援兵还出了一句 ⚡：豁免没生效");
    assert.ok(r.S.ents.some((e) => e.id === bk.id), "援兵被一脚踩掉了");

    /* 2c) 重进本界：旗标从点位记录里长回来，照旧是那只不吃 ⚡ 的硬骨头（写读那一段在 map-save 量） */
    GAME.battleActive = false; GAME.mapEncounter = null; r.S.pending = null;
    GameMap.hide(); GameMap.show();
    const again = GameMap.state.ents.find((e) => e.id === bk.id);
    assert.ok(again && again.back && /援兵·/.test(again.label),
        "重进本界后旗标蒸发：退出再进来就成了绕开这一手的后门");

    /* 3) 救兵吃的是这一界这一档的终身额度：账上（已猎尽的＋还在图上的）不许越过上限 */
    const cap = GameMap.roamQuota(r.S.zid)[r.foe.tier];
    assert.ok(cap > 0, "夹具：这一档不吃额度，那条闸量不到");
    assert.ok(r.st.tierKills[r.foe.tier] + r.onTier().length <= cap,
        `碾一只却刷出超额度的一界：${r.st.tierKills[r.foe.tier]} 只已结清 + 图上 ${r.onTier().length} 只 > 上限 ${cap}`);

    /* 4) 额度已尽：宁可整句不说，不许喊了人却没人来 */
    r = crushOnce(0);   // 先确认这一界本来喊得出人
    assert.ok(r.nearby().length >= 1, "夹具：这一界喊不出救兵，后面那条闸量不到");
    resetWorld();
    GameMap.show();
    const S4 = GameMap.state;
    const foe4 = S4.ents.find((e) => e.kind === "enemy" && !e.unique && !e.doorGuard);
    assert.ok(foe4, "地图上没有普通野怪，用例无从验证");
    foe4.wander = false; foe4.tx = 0; foe4.ty = 0;
    const cell4 = { x: Math.floor(foe4.x / TILE), y: Math.floor(foe4.y / TILE) };
    const st4 = GAME.mapState[S4.zid];
    st4.tierKills[foe4.tier] = GameMap.roamQuota(S4.zid)[foe4.tier];   // 这一档已经猎尽
    GAME.crushEnabled = true;
    GAME.defeatedNormal = [foe4.enemyId];
    GAME.player.level = 9;
    withRoll(0, () => { standNextTo(S4, foe4); frames(2); });
    assert.ok(!S4.ents.some((e) => e.id === foe4.id), "额度尽了就不碾了？本体那一脚白踩");
    assert.strictEqual(calls.filter((c) => c.fn === "log" && /📣/.test(c.m || "")).length, 0, "猎尽的一界还喊救兵：空头一嗓子");
    assert.ok(!S4.ents.some((e) => e.kind === "enemy" && e.tier === foe4.tier
        && Math.abs(Math.floor(e.x / TILE) - cell4.x) + Math.abs(Math.floor(e.y / TILE) - cell4.y) <= 2), "额度尽了还在刷怪：XP 机");
});

/* ---------- 委托一采药变体 ---------- */
test("委托一采药变体：硬币+草量决定分流，采药只数接单后的株数，满额等价换钥", () => {
    const doc = globalThis.document;
    doc.createElement = () => ({
        innerHTML: "", textContent: "", style: {},
        classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
        addEventListener: noop,
        querySelector: () => ({ textContent: "", style: {} })
    });
    doc.body = { appendChild: noop };
    const Talk = requireFresh("../js/map/npctalk.js");
    const press = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
    const finishTalk = () => {
        for (let i = 0; i < 80 && Talk.isTalking(); i++) press("Space");
    };
    const realRandom = Math.random;
    try {
        /* 硬币落下 + 本章药草不足 3 株：回落斩妖，不开空头委托 */
        GameMap.show();
        Math.random = () => 0.1;
        const st = GAME.mapState.rat;
        let herbs = GameMap.state.ents.filter((e) => e.kind === "herb");
        if (herbs.length >= 3) {
            herbs.slice(0, herbs.length - 2).forEach((h) => { st.opened.push(h.id); });
            GameMap.state.ents = GameMap.state.ents.filter((e) => e.kind === "herb" && st.opened.indexOf(e.id) === -1);
            herbs = GameMap.state.ents.filter((e) => e.kind === "herb");
            assert.ok(herbs.length < 3, "本段应把药草薅到不足 3 株");
            Talk.open({ id: "npc", kind: "npc", emoji: "🐭" });
            finishTalk();
            assert.strictEqual(st.keyQuest, 1);
            assert.strictEqual(st.questKind, "kills", "无草可采时该回落斩妖");
            st.keyQuest = 0; st.questKind = undefined;
        }
        /* 草量够 + 硬币落下：接采药单；进度只数接单后采下的株数 */
        GameMap.resetAll(true);   // 连进度一起清：换一张新图从零接首单
        GameMap.show();
        const st2 = GAME.mapState.rat;
        herbs = GameMap.state.ents.filter((e) => e.kind === "herb");
        assert.ok(herbs.length >= 3, "地图生成应常态给出 ≥3 株药草");
        Talk.open({ id: "npc", kind: "npc", emoji: "🐭" });
        finishTalk();
        assert.strictEqual(st2.keyQuest, 1);
        assert.strictEqual(st2.questKind, "herb", "硬币 0.1 且有草可采应落采药变体");
        GameMap.state.ents = GameMap.state.ents.filter((e) => e.id !== herbs[0].id);   // 模拟接单前已采走一株：存货不算交付
        standNextTo(GameMap.state, herbs[0]);
        frames(2);   /* 真实接触链路走到 consume：该记 1/3 */
        assert.strictEqual(st2.herbQuest, 1, "接单后亲手采下的药草没记进委托");
        Talk.open({ id: "npc", kind: "npc", emoji: "🐭" });
        finishTalk();
        assert.strictEqual(st2.inv.key, 0, "采药未满不该给钥");
        st2.herbQuest = 3;
        Talk.open({ id: "npc", kind: "npc", emoji: "🐭" });
        finishTalk();
        assert.strictEqual(st2.keyQuest, 2, "采满应复命结清");
        assert.strictEqual(st2.inv.key, 1, "采药变体应与斩妖等价换钥");
        /* 已结清后 NPC 转路引口径，不会再把斩妖进度当交付判据 */
        assert.ok(Talk.open({ id: "npc", kind: "npc", emoji: "🐭" }));
        finishTalk();
        assert.strictEqual(st2.inv.key, 1, "一章只发一把钥");
    } finally {
        Math.random = realRandom;
        while (Talk.isTalking()) press("Escape");
        delete doc.createElement; delete doc.body;
        delete globalThis.GameNpcTalk;
    }
});

test("Boss 矢量立绘：未 setEnabled 前不出；开启后十二生肖 × 六阶位全出 SVG（战斗/图鉴），地图仍只画 boss 三档；无 Image 环境地图照走 emoji 链", () => {
    require(path.join(__dirname, "../js/sprites/bossart.js"));
    const BossArt = globalThis.BossArt;
    assert.strictEqual(BossArt.portraitFor({ id: "rat_prince" }), null, "默认关闭时不该成立绘");
    BossArt.setEnabled(true);
    try {
        const svg = BossArt.portraitFor({ id: "rat_prince" });
        assert.ok(svg && svg.indexOf("<svg") === 0, "开启后鼠王子应拿到内联 SVG 立绘");
        assert.ok(BossArt.portraitFor({ enemyId: "rat_king" }), "地图实体（enemyId 口径）也应成立绘");
        for (const zid of ["rat", "ox", "tiger", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig", "dragon"]) {
            for (const tier of ["prince", "princess", "king"]) {
                const s = BossArt.portrait(zid, tier);
                assert.ok(s && s.indexOf("<svg") === 0, zid + "_" + tier + " 应有立绘");
            }
        }
        assert.ok(BossArt.portraitFor({ id: "ox_prince" }), "跨章：牛王子也应有立绘");
        assert.strictEqual(BossArt.portrait("alien", "king"), null, "未知生肖不出");
        /* B 扩档：战斗/图鉴里普通/妖/队长也出手绘；地图仍只画 boss 三档（drawEntity 自带档位过滤，见 bossart.js） */
        assert.ok(BossArt.portraitFor({ id: "rat_normal" }), "B 扩档后：战斗/图鉴里普通小妖也出手绘");
        assert.ok(BossArt.portraitFor({ id: "rat_demon" }), "B 扩档后：妖也出手绘");
        assert.ok(BossArt.portraitFor({ id: "rat_captain" }), "B 扩档后：队长也出手绘");
        GameMap.show();
        const S = GameMap.state;
        S.player.x = 18 * TILE + TILE / 2;
        S.player.y = 12 * TILE + TILE / 2;
        frames(3);   /* node 无 Image：烘焙永不就绪，drawEntity 应一路返回 false 不炸渲染 */
        assert.ok(S.ents.some((e) => e.tier === "king"), "地图应有王级实体供立绘分支走到");
    } finally {
        BossArt.setEnabled(false);
    }
});

test("立绘威严度：36 格全有眼、王级换压睑细目去高光、大氅不出框、阶位差异不再只靠帽子", () => {
    require(path.join(__dirname, "../js/sprites/bossart.js"));
    const BossArt = globalThis.BossArt;
    const Z = ["rat", "ox", "tiger", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig", "dragon"];
    const TIERS = ["prince", "princess", "king"];
    /* 只取 d 属性与几何属性里的数字：色值 #14532d 之类会被 parseFloat 误读成 14532 */
    const coords = (svg) => {
        const out = [];
        for (const m of svg.matchAll(/d="([^"]+)"/g)) for (const n of m[1].matchAll(/(-?[\d.]+)[,\s](-?[\d.]+)/g)) out.push(+n[1], +n[2]);
        for (const a of ["cx", "cy", "r", "rx", "ry"]) for (const m of svg.matchAll(new RegExp(a + "=\\\"([\\d.]+)\\\"", "g"))) out.push(+m[1]);
        return out;
    };
    const diff = (a, b) => { let d = 0; for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) d++; return d; };

    for (const z of Z) {
        for (const t of TIERS) {
            const svg = BossArt.portrait(z, t);
            const isKing = t === "king";
            const eyes = isKing ? (svg.match(/fill="#e9eef5"/g) || []).length : (svg.match(/fill="#1f2937"/g) || []).length;
            assert.ok(eyes >= 2, `${z}_${t} 没画出双眼（旧版鼠三格就是整张脸没有眼睛）`);
            if (isKing) {
                assert.ok(!/r="3\.2" fill="#1f2937"/.test(svg), `${z} 王还在用圆眼 + 高光的萌系眼形`);
                assert.strictEqual((svg.match(/fill="#0b1220" opacity="0\.9"/g) || []).length, 2, `${z} 王缺眉骨投影`);
            }
            const mx = Math.max(...coords(svg));
            assert.ok(mx <= 101, `${z}_${t} 画到 y=${mx}，超出 viewBox 会被切（旧披风 108）`);
            assert.ok(svg.includes("M4,101"), `${z}_${t} 没有肩线出框的大氅，还是"头像贴纸"`);
        }
        /* 同一物种的王和王子至少要在眼神/身量上分得开：旧版只有挂饰不同 → 差异 513 字符 */
        const d = diff(BossArt.portrait(z, "prince"), BossArt.portrait(z, "king"));
        assert.ok(d >= 1000, `${z} 王子与王的立绘差异只有 ${d} 字符，阶位又退回"只换帽子"`);
    }
    const paths = (svg) => (svg.match(/<path/g) || []).length;
    assert.ok(paths(BossArt.portrait("dragon", "king")) >= 30, "龙王细节量不足（鹿角/长吻/獠牙/龙须/鳞甲应显著多于旧版 13 段）");
    assert.ok(paths(BossArt.portrait("tiger", "king")) >= 20, "虎王细节量不足（颊毛/獠牙/王字应显著多于旧版 10 段）");
    /* 虎额「王」字用固定墨色而非 p.dark：王级 fur 已被压暗，同色描线等于隐形 */
    assert.ok(BossArt.portrait("tiger", "king").includes('stroke="#111827"'), "虎的『王』字又用回毛色同色，会在王级隐形");
    assert.ok(BossArt.portrait("tiger", "king").includes("translate(0 -5"), "虎的王冠没有让位，会重新盖住额头『王』字");
});

test("👟 疾风跑鞋：每章恰一枚，拾取只解锁本界跑步，跑比走快一半且 Shift 临时反转", () => {
    GameMap.show();
    GameMap.setFogEnabled(false);
    const S = GameMap.state;
    const MD = globalThis.GameMapData;
    const shoes = S.ents.filter((e) => e.item === "shoe");
    assert.strictEqual(shoes.length, 1, "每章应恰好一枚跑鞋");
    assert.strictEqual(shoes[0].emoji, "👟", "跑鞋图标不对");

    /* 拾取走真实接触链路：踩上去 → 本界上脚 + 记进本章 opened，场上消失 */
    const shoe = shoes[0];
    standNextTo(S, shoe);
    frames(2);
    assert.strictEqual(GameMap.shoeReady(), true, "踩到跑鞋应立刻让这一界能跑");
    assert.strictEqual(GAME.mapState.rat.shoe, 1, "鞋账该落在本章的 mapState 上，不该挂全局位");
    assert.strictEqual(GAME.runMode, true, "上脚后默认就奔跑，玩家当下就该感到区别");
    assert.ok(!S.ents.some((e) => e.id === shoe.id), "拾取后跑鞋还留在场上");
    assert.ok(GAME.mapState.rat.opened.indexOf(shoe.id) > -1, "拾取的跑鞋没记进本章进度");
    assert.strictEqual(GAME.mapState.rat.inv.lamp, 0, "跑鞋不该顺手给视野，它只快腿不亮灯");

    /* 步速：同一条七格直走廊、同样 20 帧，四种步态各量一次 */
    S.ents = [];
    let cx = -1, cy = -1;
    for (let y = 1; y < MD.MAP_H - 2 && cx < 0; y++) {
        for (let x = 1; x < MD.MAP_W - 8; x++) {
            let free = true;
            for (let k = 0; k <= 6; k++) if (!MD.canWalk(S.map.grid, x + k, y)) { free = false; break; }
            if (free) { cx = x; cy = y; break; }
        }
    }
    assert.ok(cx >= 0, "找不到一条七格宽的直走廊，没法比步速");
    const glide = (shift) => {
        const x0 = cx * TILE + TILE / 2;
        S.player.x = x0; S.player.y = cy * TILE + TILE / 2;
        S.keys = Object.create(null); S.lockUntil = 0;
        S.keys.right = true;
        if (shift) S.keys.shift = true;
        frames(20);
        S.keys = Object.create(null);
        return S.player.x - x0;
    };
    GAME.runMode = false;
    const walk = glide(false);
    const shiftAsRun = glide(true);
    GAME.runMode = true;
    const run = glide(false);
    const shiftAsWalk = glide(true);
    assert.ok(walk > 20, `步行 20 帧只挪了 ${walk.toFixed(1)}px，走廊被堵住了`);
    assert.ok(Math.abs(run / walk - 1.5) < 0.12, `跑步应是走路的 1.5 倍，实际 ${(run / walk).toFixed(2)} 倍`);
    assert.ok(Math.abs(shiftAsRun - run) < 2, "默认步行时按住 Shift 应临时改跑");
    assert.ok(Math.abs(shiftAsWalk - walk) < 2, "默认奔跑时按住 Shift 应临时改走");
    /* running 标记驱动动画换帧与更密的扬尘 */
    GAME.runMode = true; glide(false);
    assert.strictEqual(S.player.running, true, "跑步时该置 running，脚步动画才跟得上");
    GAME.runMode = false; glide(false);
    assert.strictEqual(S.player.running, false, "步行时不该置 running");

    /* HUD 按钮：这一界没上脚就收起，上脚后跟着步态翻面 */
    GAME.mapState.rat.shoe = 0; GameMap.updateHud(true);
    assert.ok(els["map-run"].classList.contains("d-none"), "本界没拾鞋时按钮不该露出来");
    GAME.mapState.rat.shoe = 1; GAME.runMode = false; GameMap.updateHud(true);
    assert.ok(!els["map-run"].classList.contains("d-none"), "本界上脚后按钮应现身");
    assert.strictEqual(els["map-run"].textContent, "🚶 步行");
    GAME.runMode = true; GameMap.updateHud(true);
    assert.strictEqual(els["map-run"].textContent, "🏃 奔跑");
});

/* 👟 跑鞋是「这一界的一双」，不是整局的成长：上一界捡过不算这一界的，回到上一界鞋账还在。
   这条把口径钉在按界的那个字段上——将来谁再把它升回全局位，这里必须变红 */
test("👟 换界即失速：鼠界捡的鞋不跟着进丑牛，捡起丑牛自己那双才跑得动", () => {
    const walkForAFew = (S) => {
        S.keys = Object.create(null); S.lockUntil = 0; S.keys.right = true;
        frames(2);
        S.keys = Object.create(null);
        return S.player.running;
    };
    const enter = (idx) => {
        GameMap.hide();
        globalThis.currentChapterIndex = () => idx;
        GameMap.show();
        GameMap.setFogEnabled(false);
        return GameMap.state;
    };

    /* 鼠界已上脚：这一界跑得动 */
    let S = enter(1);
    GAME.mapState.rat.shoe = 1; GAME.runMode = true;
    assert.strictEqual(walkForAFew(S), true, "本界上脚后该是奔跑态");

    /* 进丑牛：鞋账不跟着走，脚下立刻只剩步行 */
    S = enter(2);
    assert.strictEqual(GameMap.shoeReady(), false, "上一界的跑鞋不该算进这一界");
    GAME.runMode = true;
    assert.strictEqual(walkForAFew(S), false, "没这一界的鞋却在跑：全局位复活了");
    assert.strictEqual(GAME.mapState.rat.shoe, 1, "换界不该抹掉上一界的鞋账——回去还得算");

    /* 退回鼠界：那一双还穿在脚上（换界只清「这一界」，不清别界） */
    S = enter(1);
    GAME.runMode = true;
    assert.strictEqual(GameMap.shoeReady(), true, "回到捡过鞋的那一界该还能跑");
    assert.strictEqual(walkForAFew(S), true, "鞋账还在却跑不起来");

    /* 丑牛自己那双捡起来：这才算这一界能跑 */
    S = enter(2);
    const oxShoe = S.ents.filter((e) => e.item === "shoe")[0];
    assert.ok(oxShoe, "丑牛场上该有跑鞋：每章恰好一枚");
    GAME.runMode = false;
    standNextTo(S, oxShoe);
    frames(2);
    assert.strictEqual(GAME.mapState.ox.shoe, 1, "捡起本界的跑鞋没记进这一界的账");
    assert.strictEqual(GameMap.shoeReady(), true, "捡起本界那双之后该能跑");
});

/* 🏃 那口气：跑鞋管「能不能跑」，这根条管「还能跑多久」。2026-10-20 起步行也要付脚力：
   跑一格 1 点、走四格 1 点；站住 2 秒才开始回气，每 0.6 秒 1 点；扣到 0 力竭（跑不动、移速
   0.75 倍），回到两成（24 点）才散。轻身与前面那条 ×1.5 过路费同源：那份力没出，一格都不扣。 */
test("🏃 奔跑体力：步行四格扣一点、站住两秒回气、扣光力竭（跑不动且走慢四分之一）、回到两成才散", () => {
    GameMap.show();
    GameMap.setFogEnabled(false);
    const S = GameMap.state;
    const MD = globalThis.GameMapData;
    const TT = MD.TILE;
    GAME.mapState.rat.shoe = 1;
    GAME.mapState.rat.walkAcc = 0;
    GAME.runMode = true;
    /* 干粮先把人认清再收场：后面的走廊滑行不能让场上任何东西被踩走，而这一枚正是它 */
    const snacks = S.ents.filter((e) => e.item === "snack");
    assert.strictEqual(snacks.length, 1, "每章应恰好一枚干粮");
    assert.strictEqual(snacks[0].emoji, MD.SNACK.emoji, "干粮的脸不来自那张表");
    const snack = snacks[0];
    S.ents = [];
    assert.strictEqual(GameMap.stamInfo().left, MD.STAM_MAX, "进一界该给满这口气");
    assert.strictEqual(GameMap.stamInfo().max, MD.STAM_MAX, "封顶不来自 mapdata 那张表");
    assert.strictEqual(GameMap.stamInfo().ready, true, "ready 读的该是本界鞋账");
    assert.strictEqual(GameMap.stamInfo().tired, false, "满气力进门就挂着力竭");

    /* 一根条不再跟着鞋藏：步行也费脚力，没鞋的界同样看得见；有鞋才露的那一枚是步态按钮 */
    GameMap.updateHud(true);
    assert.ok(!els["map-stam"].classList.contains("d-none"), "上了脚却把气力条收起来了");
    assert.ok(!els["map-run"].classList.contains("d-none"), "上了脚却没露步态按钮");
    GAME.mapState.rat.shoe = 0; GameMap.updateHud(true);
    assert.ok(!els["map-stam"].classList.contains("d-none"), "没鞋时条又藏起来了：那条与鞋的显隐早在 2026-10-20 就分了家");
    assert.ok(els["map-run"].classList.contains("d-none"), "没鞋的界摆着「奔跑」按钮＝按了没反应");
    GAME.mapState.rat.shoe = 1; GameMap.updateHud(true);
    assert.ok(!els["map-run"].classList.contains("d-none"), "重新上脚后步态按钮没收回来");

    /* 一条 16 格宽的直走廊：与步速那条用例同一把尺 */
    let hx = -1, hy = -1;
    for (let y = 1; y < MD.MAP_H - 2 && hx < 0; y++) {
        for (let x = 1; x + 16 < MD.MAP_W; x++) {
            let free = true;
            for (let k = 0; k < 16; k++) if (!MD.canWalk(S.map.grid, x + k, y)) { free = false; break; }
            if (free) { hx = x; hy = y; break; }
        }
    }
    assert.ok(hx >= 0, "找不到一条 16 格宽的直走廊，没法量步数");
    /* 与引擎同一个 tileIndex：像素 → 格号。这里若写成格号，量的就不是同一条尺 */
    const tileAt = (px, py) => Math.floor(py / TT) * MD.MAP_W + Math.floor(px / TT);
    const glide = (n, shift) => {
        S.player.x = hx * TT + TT / 2;
        S.player.y = hy * TT + TT / 2;
        S.lastTile = tileAt(S.player.x, S.player.y);
        S.keys = Object.create(null); S.lockUntil = 0;
        S.keys.right = true;
        if (shift) S.keys.shift = true;
        const x0 = S.player.x, left0 = GameMap.stamInfo().left;
        frames(n);
        S.keys = Object.create(null);
        return {
            crossed: Math.floor(S.player.x / TT) - Math.floor(x0 / TT),
            moved: S.player.x - x0,
            spent: left0 - GameMap.stamInfo().left,
            running: S.player.running
        };
    };

    /* 步行：四格凑一步。零头要留在 walkAcc 里，下一段接着凑——不是「每段重新数」 */
    GAME.runMode = false;
    GAME.mapState.rat.walkAcc = 0;
    const walked = glide(120);
    assert.ok(walked.crossed >= 4, `步行 120 帧只跨过 ${walked.crossed} 格：走廊被堵住了，这条测不出扣账`);
    assert.strictEqual(walked.running, false, "步行为什么还在跑");
    assert.strictEqual(walked.spent, Math.floor(walked.crossed / 4), `步行 ${walked.crossed} 格扣了 ${walked.spent} 点：该是每四格一点`);
    assert.strictEqual(GameMap.stamInfo().walkAcc, walked.crossed % 4, "步行零头没留在本界账上：下一段会重新凑四格");
    const normalWalkCrossed = walked.crossed;

    /* 奔跑：踏进一格扣一点。奔跑不走 walkAcc，那一格零头原样留着 */
    GAME.runMode = true;
    GAME.mapState.rat.walkAcc = 2;
    const ran = glide(30);
    assert.ok(ran.crossed >= 2, `奔跑 30 帧只跨过 ${ran.crossed} 格：走廊被堵住了，这条测不出扣账`);
    assert.strictEqual(ran.spent, ran.crossed, "气力不是按「踏进的每一格」扣的");
    assert.strictEqual(GameMap.stamInfo().walkAcc, 2, "奔跑顺手抹掉了步行零头：两本计价方式串了账");

    /* Shift 临时反过来 = 临时真的在跑，于是临时真的扣；临时走则按四格一点扣 */
    GAME.runMode = false;
    const shiftRun = glide(30, true);
    assert.ok(shiftRun.crossed >= 2, "按住 Shift 没能临时跑起来");
    assert.strictEqual(shiftRun.spent, shiftRun.crossed, "按住 Shift 临时跑却不耗那口气");
    GAME.runMode = true;
    GAME.mapState.rat.walkAcc = 0;
    const shiftWalk = glide(120, true);
    assert.strictEqual(shiftWalk.running, false, "默认奔跑时按住 Shift 该是步行");
    assert.strictEqual(shiftWalk.spent, Math.floor(shiftWalk.crossed / 4), "按住 Shift 临时走却没按四格一点结账");
    /* 🔥 灰不绊脚：烧成灰的那几格不记步行零头。同一根走廊、同一段步数，
       整片铺成灰之后一格零头都不该再攒；已凑出的半口气也不许被灰抹掉 */
    const burnRow = [];
    for (let k = 0; k <= 16; k++) burnRow.push(tileAt((hx + k) * TT + TT / 2, hy * TT + TT / 2));
    GAME.mapState.rat.burned = burnRow.slice();
    GAME.mapState.rat.walkAcc = 0;
    GAME.runMode = false;
    const ashWalk = glide(120);
    assert.ok(ashWalk.crossed >= 4, `灰上步行 120 帧只跨过 ${ashWalk.crossed} 格：这条量不出灰不绊脚`);
    assert.strictEqual(ashWalk.spent, 0, "踩着自己的灰还在扣气力：那片地白烧了");
    assert.strictEqual(GameMap.stamInfo().walkAcc, 0, "灰上的格子也记了步行零头");
    GAME.mapState.rat.walkAcc = 2;
    const ashWalk2 = glide(120);
    assert.ok(ashWalk2.crossed >= 4, "第二趟没走动，量不到零头有没有被抹掉");
    assert.strictEqual(GameMap.stamInfo().walkAcc, 2, "走过一片灰把已凑出的零头抹掉了：这不是「不记」，这是白送");
    /* 反证：同一段路把灰账撤掉，四格一点照旧——这条量的是灰，不是「步行干脆不扣了」 */
    GAME.mapState.rat.burned = [];
    GAME.mapState.rat.walkAcc = 0;
    const cleanWalk = glide(120);
    assert.ok(cleanWalk.crossed >= 4, "撤掉灰账后走不动了，反证不成立");
    assert.strictEqual(cleanWalk.spent, Math.floor(cleanWalk.crossed / 4), "灰账撤掉后步行又不按四格一点了：灰不绊脚改过头了");
    /* 净化不能只靠存档白名单：老档/调试口直接写进 mapState 的脏零头也得夹回 0..WALK-1，
       否则 99 格零头会让第四格那一扣永远轮不到 */
    GAME.mapState.rat.walkAcc = 99;
    assert.strictEqual(GameMap.stamInfo().walkAcc, MD.STAM_WALK_TILES - 1,
        `walkAcc 没夹到 ${MD.STAM_WALK_TILES - 1}：脏零头能绕过第四格那一扣`);
    GAME.mapState.rat.walkAcc = 0;

    /* 💨 轻身期间一格都不扣：那份力本来就没走跑鞋的账（与 terrain 里「轻身不涨价」同一条口径） */
    S.swiftUntil = frames(0) + 30000;
    S.swiftMul = 1.5;
    GAME.runMode = true;
    GAME.mapState.rat.walkAcc = 0;
    const swiftRun = glide(30);
    assert.ok(swiftRun.running, "轻身期间该是奔跑态");
    assert.ok(swiftRun.crossed >= 2, "轻身期间没跑起来");
    assert.strictEqual(swiftRun.spent, 0, "轻身期间扣了气力：两把力被记成了两笔");
    assert.strictEqual(GameMap.stamInfo().walkAcc, 0, "轻身期间还在记步行零头");
    S.swiftUntil = 0;

    /* 站住不动：先等满 2 秒，之后每 0.6 秒回 1 点。时基是 16ms 一帧，算式写死才量得到速率 */
    S.keys = Object.create(null);
    GAME.mapState.rat.stam = 60;
    GAME.mapState.rat.tired = 0;
    GAME.mapState.rat.walkAcc = 0;
    S.stamIdle = 0; S.stamRegenAcc = 0;
    frames(124);                                    /* 1984ms：还差一点 */
    assert.strictEqual(GameMap.stamInfo().left, 60, "没站满 2 秒就开始回气了");
    frames(1);                                      /* 2000ms：跨过门槛，回气计时从这一帧起步 */
    assert.strictEqual(GameMap.stamInfo().left, 60, "跨过 2 秒门槛的那一帧就白送了一点");
    frames(37);                                     /* 16 + 37×16 = 608ms：凑满第一个 600ms */
    assert.strictEqual(GameMap.stamInfo().left, 61, "站够 2 秒后没有按 0.6 秒一点回气");
    frames(38);                                     /* 再 608ms：第二点 */
    assert.strictEqual(GameMap.stamInfo().left, 62, "回气不是每 0.6 秒一点（第二点没接上）");

    /* 回满即停：119 点站够 2 秒 + 0.6 秒只补到 120，不许越顶 */
    GAME.mapState.rat.stam = 119;
    S.stamIdle = 0; S.stamRegenAcc = 0;
    frames(160);                                    /* 2560ms：门槛后已走 560ms，还差 40ms 才到第一点 */
    assert.strictEqual(GameMap.stamInfo().left, 119, "回气不到 0.6 秒就白送了一点");
    frames(40);                                     /* 再 640ms：补上那一点，且不许越顶 */
    assert.strictEqual(GameMap.stamInfo().left, 120, "站久了没回满，或回气越过了封顶");

    /* 扣光那一刻：默认步态自己翻回步行、闩上力竭、并当场说一句为什么慢下来 */
    calls.length = 0;
    GAME.mapState.rat.stam = 2;
    GAME.mapState.rat.tired = 0;
    GAME.runMode = true;
    GAME.mapState.rat.walkAcc = 0;
    const last = glide(80);
    assert.ok(last.crossed >= 3, `80 帧只跨过 ${last.crossed} 格，这条跑不到耗尽`);
    assert.strictEqual(GameMap.stamInfo().left, 0, "气力扣过了零");
    assert.strictEqual(GameMap.stamInfo().tired, true, "气力归零没闩上力竭");
    assert.strictEqual(GAME.runMode, false, "跑光之后没把默认步态翻回步行");
    const tiredLog = calls.find((c) => c.fn === "log" && /气力用完/.test(c.m));
    assert.ok(tiredLog && tiredLog.toast, "跑光那一刻没有告诉玩家为什么慢下来");
    assert.match(tiredLog.m, /站住歇 2 秒/, "那条话没报歇气门槛：玩家不知道要站多久");
    assert.match(tiredLog.m, /回到 24 点/, "那条话没报解除线：玩家不知道力竭什么时候散");

    /* 力竭：Shift 也借不到力；步行 / 轻身统一乘 0.75；按钮回「tired」而不是旧的 empty */
    const emptyRun = glide(30, true);
    assert.strictEqual(emptyRun.running, false, "力竭之后按住 Shift 还在跑");
    assert.strictEqual(emptyRun.spent, 0, "气力归零还在往负数走");
    assert.strictEqual(GameMap.toggleGait(), "tired", "力竭时按钮没回「tired」");
    assert.strictEqual(GAME.runMode, false, "那句 tired 却把默认步态改成了奔跑");
    /* 闩在「还剩几点、还没回到两成」时也算数：只靠 stam>0 拦不住 Shift，
       要的是 tired 这一位本身（回气到一半是这条循环里唯一的中间态） */
    GAME.mapState.rat.stam = 10; GAME.mapState.rat.tired = 1;
    S.stamIdle = 0; S.stamRegenAcc = 0;
    const midTiredShift = glide(20, true);
    assert.strictEqual(midTiredShift.running, false, "还剩 10 点但力竭闩着，按住 Shift 又跑起来了");
    assert.strictEqual(GameMap.toggleGait(), "tired", "还剩 10 点但力竭闩着，按钮却允许换成奔跑");
    GAME.mapState.rat.stam = 10; GAME.mapState.rat.tired = 0;
    const midFreshShift = glide(20, true);
    assert.strictEqual(midFreshShift.running, true, "10 点、没力竭时 Shift 该能跑（上面那条的对照）");
    GAME.runMode = false;
    GAME.mapState.rat.stam = 0; GAME.mapState.rat.tired = 1;
    const tiredWalk = glide(120);
    assert.ok(tiredWalk.crossed >= 4, `力竭步行 120 帧只跨过 ${tiredWalk.crossed} 格，这条量不到减速`);
    assert.ok(tiredWalk.crossed < normalWalkCrossed,
        `力竭步行跨了 ${tiredWalk.crossed} 格，与正常步行的 ${normalWalkCrossed} 格一样快：0.75 倍没落到走路上`);
    assert.ok(tiredWalk.crossed >= Math.floor(normalWalkCrossed * 0.7),
        `力竭步行只跨了 ${tiredWalk.crossed} 格，对正常 ${normalWalkCrossed} 格不止慢四分之一：惩罚乘过头了`);
    S.swiftUntil = frames(0) + 30000; S.swiftMul = 1.5;
    GAME.mapState.rat.stam = 10; GAME.mapState.rat.tired = 0;
    const swiftBase = glide(60);
    GAME.mapState.rat.stam = 0; GAME.mapState.rat.tired = 1;
    const tiredSwift = glide(60);
    assert.ok(tiredSwift.moved < swiftBase.moved * 0.8,
        `力竭轻身走了 ${tiredSwift.moved.toFixed(1)}px、正常轻身 ${swiftBase.moved.toFixed(1)}px：轻身躲开了力竭那层 0.75 倍惩罚`);
    assert.ok(tiredSwift.moved >= swiftBase.moved * 0.7,
        `力竭轻身只走了 ${tiredSwift.moved.toFixed(1)}px、正常轻身 ${swiftBase.moved.toFixed(1)}px：惩罚乘过头了`);
    S.swiftUntil = 0;
    GAME.mapState.rat.stam = 0; GAME.mapState.rat.tired = 1;

    /* HUD：力竭时虚线灰 + 琥珀色「· 力竭」，读数与填充都跟着 0 点走 */
    GameMap.updateHud(true);
    assert.ok(els["map-stam"].classList.contains("stam-empty"), "跑光了条却没转灰");
    assert.ok(els["map-stam"].classList.contains("stam-tired"), "力竭了条却没挂琥珀色那一档");
    assert.strictEqual(els["map-stam"].textContent, "🏃 0/" + MD.STAM_MAX + " · 力竭");
    assert.strictEqual(els["map-stam"].style["--stam"], "0%");

    /* 回到两成才散：23 点站着回一点就跨线，散闩只播一次 */
    calls.length = 0;
    GAME.mapState.rat.stam = 23;
    GAME.mapState.rat.tired = 1;
    S.stamIdle = 0; S.stamRegenAcc = 0;
    frames(125);
    assert.strictEqual(GameMap.stamInfo().left, 23, "回气在 2 秒门槛前就动了");
    frames(38);
    assert.strictEqual(GameMap.stamInfo().left, 24, "跨过 24 点那一帧没接上");
    assert.strictEqual(GameMap.stamInfo().tired, false, "回到 24 点了力竭还没散");
    const wake = calls.find((c) => c.fn === "log" && /歇过一口气/.test(c.m));
    assert.ok(wake && wake.toast, "力竭散了却没告诉玩家");
    GameMap.updateHud(true);
    assert.ok(!els["map-stam"].classList.contains("stam-tired"), "散闩之后条还挂着琥珀色");
    assert.strictEqual(GameMap.toggleGait(), "run", "散闩之后按钮还在拒绝奔跑");
    assert.strictEqual(GameMap.toggleGait(), "walk", "第二步态没翻回步行");

    /* 🔥 篝火：站定歇一脚回满，力竭一并清掉；满了不白烧（下面那一段满气力拾火不再重复记） */
    GAME.mapState.rat.stam = 50;
    GAME.mapState.rat.tired = 1;
    GAME.mapState.rat.walkAcc = 3;
    S.stamIdle = 0; S.stamRegenAcc = 0;
    const shrine = { id: "shrineProbe", kind: "shrine", x: 0, y: 0 };
    S.ents = [shrine];
    S.player.x = (hx + 2) * TT + TT / 2;
    S.player.y = hy * TT + TT / 2;
    shrine.x = S.player.x + 20; shrine.y = S.player.y;
    S.lockUntil = 0;
    calls.length = 0;
    frames(2);
    assert.strictEqual(GameMap.stamInfo().left, MD.STAM_MAX, "篝火没把气力回满");
    assert.strictEqual(GameMap.stamInfo().tired, false, "篝火没清掉力竭");
    assert.strictEqual(GameMap.stamInfo().walkAcc, 0, "篝火没清掉步行零头");
    assert.ok(calls.some((c) => c.fn === "log" && /气力回满/.test(c.m)), "篝火回满没在日志里报");
    S.ents = [];

    /* 🍘 行路干粮：**先问行囊、再问气力**（2026-10-17 作者「按你的建议」把闸门从"气力满着才收"
       改成"行囊还有一格就收"）。三条路各走一遍，每条都盯住「该动的那本账动了、另一本没动」。 */
    /* ① 气力跑光、行囊空着 → 收进行囊。**气力不回满**：还气力是「吃」那一手的活，不是「拾」的；
       但气力归零会被 chapterState 当场补上力竭闩，按钮要跟着回 tired */
    GAME.bag = { snack: 0 };
    GAME.mapState.rat.stam = 0;
    GAME.mapState.rat.tired = 0;
    GAME.mapState.rat.walkAcc = 0;
    standNextTo(S, snack);
    frames(2);
    assert.strictEqual(GAME.bag.snack, 1, "气力跑光时拾干粮没进 🎒 行囊");
    assert.strictEqual(GameMap.stamInfo().left, 0, "收进行囊那一枚顺手回了气力：拾与吃两件事并成了一件");
    assert.strictEqual(GameMap.stamInfo().tired, true, "0 点进门却没闩上力竭：脏档那条路漏了");
    assert.ok(GAME.mapState.rat.opened.indexOf(snack.id) > -1, "拾走的干粮没记进本章进度");
    assert.ok(!S.ents.some((e) => e.id === snack.id), "拾过的干粮还留在场上");
    GameMap.updateHud(true);
    assert.ok(els["map-stam"].classList.contains("stam-empty"), "气力还是 0，条却没转灰");
    assert.ok(els["map-stam"].classList.contains("stam-tired"), "气力 0 力竭，条却没挂琥珀色");
    assert.ok(!els["map-bag"].classList.contains("d-none"), "行囊里有货，🎒 那颗却收着");
    assert.strictEqual(els["map-bag"].textContent, "🎒 干粮 ×1", "🎒 那颗没写名词与枚数");
    /* HUD 悬浮的预算闸门（2026-10 文案审计）：这几颗都挤在窄屏那一排读数里，title 只许一行读完；
       原生 title 不解析 markdown，裸 ** 一律算脏字。这里量的是渲染后的长度（按码点），不是源码字符数。
       此刻的状态正是最坏情况：行囊有 1 枚、那口气已跑光（所以 🏃 那颗还挂着后缀）、鞋已上脚。 */
    const cp = (s) => [...String(s || "")].length;
    [["map-bag", 40], ["map-stam", 60], ["map-run", 45], ["map-kills", 52], ["map-burn", 45]].forEach(([id, budget]) => {
        const t = els[id].title;
        if (!t) {
            assert.ok(els[id].classList.contains("d-none"), `${id} 露在脸上却没写 title：玩家读不到它是干什么的`);
            return;
        }
        assert.ok(!/\*\*/.test(t), `${id} 的 title 还留着裸星号：${t}`);
        assert.ok(cp(t) <= budget, `${id} 的 title 渲染后 ${cp(t)} 字，超出 ${budget} 字的一行预算：${t}`);
    });
    assert.ok(/🔥 放火：[\s\S]*永久生效/.test(els["map-burn"].title || "") || els["map-burn"].classList.contains("d-none"),
        "🔥 那颗在场时把「永久生效」说没了：烧过的草到底还回不回得来，玩家得能一眼问清");
    assert.strictEqual(GameMap.toggleGait(), "tired", "气力还没吃回来，按钮该继续拒绝奔跑");
    /* 从行囊里吃那一枚：唯一决策处 eatSnack，气力到这一刻才回满、力竭一起散 */
    assert.strictEqual(GameMap.eatSnack(), "ok", "行囊里那一枚没吃成");
    assert.strictEqual(GameMap.stamInfo().left, MD.STAM_MAX, "从行囊吃干粮没回满这口气");
    assert.strictEqual(GameMap.stamInfo().tired, false, "从行囊吃干粮没清掉力竭");
    assert.strictEqual(GAME.bag.snack, 0, "吃过那一枚没从行囊扣掉");
    GameMap.updateHud(true);
    assert.ok(els["map-bag"].classList.contains("d-none"), "行囊吃空了，🎒 那颗却还挂着");
    assert.ok(!els["map-stam"].classList.contains("stam-empty"), "回满了却还挂着跑光的灰");
    assert.ok(!els["map-stam"].classList.contains("stam-tired"), "回满了却还挂着力竭的琥珀色");
    assert.strictEqual(els["map-stam"].style["--stam"], "100%");
    assert.strictEqual(GameMap.toggleGait(), "run", "干粮回满后按钮还在拒绝");
    assert.strictEqual(GameMap.toggleGait(), "walk", "第二步态没翻回步行");

    /* ② 气力满着也照样收进行囊——「择界而食」靠的就是这一支（从前只有它进得去包） */
    GAME.player.hp = 50; GAME.player.mp = 5;
    GAME.bag = { snack: 0 };
    standNextTo(S, { id: "snack-again", kind: "item", item: "snack", emoji: MD.SNACK.emoji, x: 200, y: 200 });
    frames(2);
    assert.strictEqual(GameMap.stamInfo().left, MD.STAM_MAX, "满气力时拾干粮反而动了那本账");
    assert.strictEqual(GAME.bag.snack, 1, "满气力拾起的那枚没进 🎒 行囊");
    assert.strictEqual(GAME.player.hp, 50, "收进行囊那一枚不该顺手化补给——那一支已经改成带走，不是花掉");
    assert.strictEqual(GAME.player.mp, 5, "收进行囊那一枚不该顺手回灵力");

    /* ③ 行囊塞满、气力不满 → 就地嚼掉：救急粮不该被糟蹋成 8% 暖意；力竭与零头一并清 */
    GAME.bag.snack = MD.SNACK_CAP;
    GAME.mapState.rat.stam = 30;
    GAME.mapState.rat.tired = 1;
    GAME.mapState.rat.walkAcc = 2;
    standNextTo(S, { id: "snack-capped", kind: "item", item: "snack", emoji: MD.SNACK.emoji, x: 200, y: 200 });
    frames(2);
    assert.strictEqual(GameMap.stamInfo().left, MD.STAM_MAX, "行囊塞满、气力不满时该就地嚼掉回满");
    assert.strictEqual(GameMap.stamInfo().tired, false, "就地嚼掉那一枚没清掉力竭");
    assert.strictEqual(GameMap.stamInfo().walkAcc, 0, "就地嚼掉那一枚没清掉步行零头");
    assert.strictEqual(GAME.bag.snack, MD.SNACK_CAP, "行囊塞满了还在往里塞");
    /* ④ 行囊塞满、气力也满 → 才落回化暖意那条老兜底（与第二双 👟 同一套 overflow） */
    GAME.player.hp = 50; GAME.player.mp = 5;
    standNextTo(S, { id: "snack-both-full", kind: "item", item: "snack", emoji: MD.SNACK.emoji, x: 200, y: 200 });
    frames(2);
    assert.ok(GAME.player.hp > 50 && GAME.player.mp > 5, "行囊与气力都满时拾干粮没落回化补给那条兜底");
    assert.strictEqual(GAME.bag.snack, MD.SNACK_CAP, "行囊塞满了还在往里塞");
    GAME.bag.snack = 1;

    /* 这一界的账：进下一界重新给满，回到上一界它还是那个数——既不跟着走，也不被抹平。
       🎒 行囊与它正相反：跨章的是干粮本身，所以换界那一刻枚数一字不掉 */
    GAME.mapState.rat.stam = 7;
    GAME.mapState.rat.walkAcc = 2;
    GAME.mapState.rat.tired = 0;
    GameMap.hide(); globalThis.currentChapterIndex = () => 2; GameMap.show(); GameMap.setFogEnabled(false);
    assert.strictEqual(GameMap.stamInfo().left, MD.STAM_MAX, "进了新一界没给满这口气");
    assert.strictEqual(GameMap.stamInfo().walkAcc, 0, "新一界带着上一界的步行零头进门");
    assert.strictEqual(GameMap.stamInfo().tired, false, "新一界带着上一界的力竭进门");
    assert.strictEqual(GAME.bag.snack, 1, "换了一界，行囊里那枚干粮丢了——跨章背包就这一件事");
    /* 满气力时吃：不扣也不浪费——一枚干粮换不回一口气就别吃，留到真跑不动的那一界 */
    GAME.bag.snack = 2;
    assert.strictEqual(GameMap.eatSnack(), "full", "气力满着却报吃得成：那一枚会被白扔");
    assert.strictEqual(GameMap.bagInfo().snack, 2, "气力满着那一枚被白扣了（行囊里的饼放不坏）");
    /* 真跑不动了再吃：还的是**这一界**的气力——把前几界的余粮带进这一界，正是这一手唯一的甜头 */
    GAME.mapState.ox.stam = 3;
    assert.strictEqual(GameMap.eatSnack(), "ok", "行囊里有货却吃不成");
    assert.strictEqual(GameMap.stamInfo().left, MD.STAM_MAX, "吃一枚没还满这一界的气力");
    assert.strictEqual(GameMap.bagInfo().snack, 1, "吃一枚没扣行囊那一格");
    /* 空包：如实回 empty（空包时那颗按钮本就不该露脸，真被点了也只回一句话） */
    GAME.bag.snack = 0;
    assert.strictEqual(GameMap.eatSnack(), "empty", "空行囊还报吃得成");
    GameMap.updateHud(true);
    assert.ok(els["map-bag"].classList.contains("d-none"), "行囊空了，🎒 那颗还杵在 HUD 上（空包摆一颗按了没反应的按钮）");
    GameMap.hide(); globalThis.currentChapterIndex = () => 1; GameMap.show(); GameMap.setFogEnabled(false);
    assert.strictEqual(GameMap.stamInfo().left, 7, "上一界剩几点不该在换界时被抹平");
    assert.strictEqual(GameMap.stamInfo().walkAcc, 2, "上一界那两格步行零头不该在换界时被抹平");
});

/* ============ 📨 请战帖（2026-11-05）：每章一枚、拾起收进行囊、满了才化暖意、跨章带走 ============
   它复制的是 🍘 的"携带"这一半。行为侧与干粮唯一的分岔：包满时**没有**"就地嚼掉回满气力"那一支——
   帖换的是一场仗，不是这一界的一口气，所以只剩化暖意那一档（与第二双 👟 同一口径）。
   用掉那一封（点名叫阵）在 tests/core.test.cjs，不在这里：那是 battle.js 的账。 */
test("📨 请战帖：每章恰好一枚、先收进行囊、包满才就地化暖意、换界一枚不掉", () => {
    GameMap.show(); GameMap.setFogEnabled(false);
    const S = GameMap.state;
    const MD = globalThis.GameMapData;
    const letters = S.ents.filter((e) => e.item === "letter");
    assert.strictEqual(letters.length, 1, "每章应恰好一枚请战帖");
    assert.strictEqual(letters[0].emoji, MD.LETTER.emoji, "帖的脸不来自那张表");
    assert.strictEqual(letters[0].label, MD.LETTER.name, "帖的名牌不来自那张表");
    const letter = letters[0];

    /* ① 行囊有空格 → 只进包，不动气血、也不动那口气 */
    GAME.bag = { snack: 0, letter: 0 };
    GAME.player.hp = 50; GAME.player.mp = 5;
    const stam0 = GameMap.stamInfo().left;
    standNextTo(S, letter);
    frames(2);
    assert.strictEqual(GAME.bag.letter, 1, "拾起的请战帖没进 🎒 行囊");
    assert.strictEqual(GAME.player.hp, 50, "收进行囊那一封顺手回了血：拾与花两件事并成了一件");
    assert.strictEqual(GAME.player.mp, 5, "收进行囊那一封顺手回了灵力");
    assert.strictEqual(GameMap.stamInfo().left, stam0, "收帖动了那本气力账：它跟干粮换的不是同一样东西");
    assert.ok(GAME.mapState.rat.opened.indexOf(letter.id) > -1, "拾走的帖没记进本章进度");
    assert.ok(!S.ents.some((e) => e.id === letter.id), "拾过的帖还留在场上");
    assert.deepStrictEqual(GameMap.letterInfo(), { count: 1, cap: MD.LETTER_CAP }, "letterInfo 报的数与上限不同源");

    /* ② 行囊塞满 → 就地化作一团暖意：气血与灵力各回一档，包里的封数一格不加 */
    GAME.bag.letter = MD.LETTER_CAP;
    GAME.player.hp = 50; GAME.player.mp = 5;
    standNextTo(S, { id: "letter-capped", kind: "item", item: "letter", emoji: MD.LETTER.emoji, label: MD.LETTER.name, x: 200, y: 200 });
    frames(2);
    assert.ok(GAME.player.hp > 50 && GAME.player.mp > 5, "包满时拾帖没落回化暖意那档兜底");
    assert.strictEqual(GAME.bag.letter, MD.LETTER_CAP, "行囊塞满了还在往里塞");

    /* ③ 跨章：帖本身带走，那一口气不带（与 🎒 同一条对照） */
    GAME.bag.letter = 2;
    GAME.mapState.rat.stam = 7;
    GameMap.hide(); globalThis.currentChapterIndex = () => 2; GameMap.show(); GameMap.setFogEnabled(false);
    assert.strictEqual(GAME.bag.letter, 2, "换了一界，行囊里那两封帖丢了——跨章背包就这一件事");
    assert.strictEqual(GameMap.stamInfo().left, MD.STAM_MAX, "进了新一界没给满这口气（对照组：气力是界内账）");
    GameMap.hide(); globalThis.currentChapterIndex = () => 1; GameMap.show(); GameMap.setFogEnabled(false);
});

/* 🍘 跑光那一刻的那句指路（作者 2026-10-13 拍「跑光时指一次」）：方位量的是**你脚下那一格**，
   与 🌀 那位领袖那句「落在整幅图的哪一半」不是同一把尺；三种下场各有各的句，不许互相顶替 */
test("🏃 跑光那句指路：四向按玩家脚下算，吃过与没摆下各说各话", () => {
    GameMap.show(); GameMap.setFogEnabled(false);
    const S = GameMap.state;
    const MD = globalThis.GameMapData, TT = MD.TILE;
    const st = GAME.mapState[S.zid];
    const opened0 = st.opened.slice();
    const point = (px, py, ex, ey) => {
        S.player.x = px * TT + TT / 2; S.player.y = py * TT + TT / 2;
        S.ents = [{ id: "snackProbe", kind: "item", item: "snack", emoji: MD.SNACK.emoji, x: ex * TT + TT / 2, y: ey * TT + TT / 2 }];
        return GameMap.snackHint();
    };
    assert.match(point(4, 4, 12, 5), /你脚下这一格的东侧/, "饼在东边（格号更大）却没报东侧");
    assert.match(point(12, 4, 4, 5), /你脚下这一格的西侧/, "饼在西边却没报西侧");
    assert.match(point(4, 12, 5, 4), /你脚下这一格的北侧/, "格号更小那一头该读作北——这一句反了就是把地图上下说颠");
    assert.match(point(4, 4, 5, 12), /你脚下这一格的南侧/, "饼在南边却没报南侧");
    /* 同一条格差，东西与南北各胜一头时按 abs(dx)>=abs(dy) 收口（与 🌀 那句同一个择法） */
    assert.match(point(4, 4, 10, 8), /东侧/, "横竖一样长时该由东西那把尺收口");

    /* 已经被吃过：认 opened 那本账，句子改口，而且**不再报方位** */
    S.ents = [];
    st.opened.push("snackProbe");
    const eaten = GameMap.snackHint();
    assert.match(eaten, /已经吃过了/, "本界那枚吃过之后那句还停在旧文案");
    assert.ok(!/侧/.test(eaten), "吃过的那一句里还挂着方位：饼都不在场，指给玩家看什么");

    /* 这一章压根没摆下它（take 摆不满时宁可少一枚）：既不报方位，也不谎报「吃过」 */
    st.opened = opened0;
    const none = GameMap.snackHint();
    assert.match(none, /去找本界那枚/, "没摆下的那一枚被说成了吃过的：玩家会以为是自己吃早了");
    assert.ok(!/侧|吃过/.test(none), "兜底那一句里混进了方位或「吃过」");
    st.opened = opened0;
});

test("🔍 缩放：默认档逐像素等于既有视野，连续倍率拦在 0.1~5 两端，读数点一下复位", () => {
    GAME.mapZoom = undefined;   // 没存过倍率 → 走默认档
    GameMap.show();
    const S = GameMap.state;
    const B = GameMap.zoomBounds();
    assert.strictEqual(B.min, 0.1, "下界不是作者点的 0.1");
    assert.strictEqual(B.max, 5, "上界不是作者点的 5");
    assert.ok(B.notch > 1, "每档倍率必须大于 1，± 方向才不反");
    assert.strictEqual(GameMap.zoomMul(), B.def, "默认档应是 1.0×");
    assert.strictEqual(S.zoom, 1, "窗口态基准 1:1，默认档就该和以前一模一样");

    /* 一路放大到顶：每档都在动，最后一次正好钉在界值上（夹回来，不是越界再拦），到顶后再按返回 false */
    const upNeed = Math.ceil(Math.log(B.max / B.def) / Math.log(B.notch));
    let i;
    for (i = 0; i < 400; i++) { if (!GameMap.stepZoom(1)) break; }
    assert.strictEqual(i, upNeed, `从 1.0 到 ${B.max} 该走 ${upNeed} 档，实走 ${i}：每档不是乘 ${B.notch} 就是倍率账算错`);
    assert.strictEqual(GameMap.zoomMul(), B.max, "到顶应正好钉在界值，不许停在 4.66 那种「差一档」的位置");
    assert.strictEqual(GameMap.stepZoom(1), false, "到顶还在加档，说明没拦");
    assert.strictEqual(S.zoom, B.max, "拦下时不该顺手改掉 zoom");

    /* 一路缩小到底（此刻还停在最顶）：格数按对数账现推，不抄数 */
    const downNeed = Math.ceil(Math.log(B.max / B.min) / Math.log(B.notch));
    for (i = 0; i < 400; i++) { if (!GameMap.stepZoom(-1)) break; }
    assert.strictEqual(i, downNeed, `从 ${B.max} 到 ${B.min} 该走 ${downNeed} 档，实走 ${i}`);
    assert.strictEqual(GameMap.zoomMul(), B.min, "到底应正好钉在 0.1");
    assert.strictEqual(GameMap.stepZoom(-1), false, "到底还在减档，说明没拦");
    assert.strictEqual(els["map-zoom-val"].textContent, "0.10×", "到底的读数该是两位小数");

    /* 复位：回到默认档 1.0，且再按一次复位是无操作 */
    assert.strictEqual(GameMap.resetZoom(), true);
    assert.strictEqual(S.zoom, 1);
    assert.strictEqual(GameMap.resetZoom(), false, "已经在默认档，复位不该谎报成功");
    assert.strictEqual(els["map-zoom-val"].textContent, "1.00×", "档位读数没跟着刷新");
    GameMap.stepZoom(1); GameMap.updateHud(true);
    assert.strictEqual(els["map-zoom-val"].textContent, B.notch.toFixed(2) + "×", "updateHud 没同步档位读数");
    /* 中间值连续才是「自由」的正文：老五档跳档（1.0 直接蹦 1.4）在这条上会红 */
    assert.ok(Math.abs(GameMap.zoomMul() - B.notch) < 1e-9, "第一档就该是乘出来的 1.15，不是查表跳档");
});

test("🔍 缩放乘在基准上：全屏先算全图适配，倍率只是在它之上放大", () => {
    const doc = globalThis.document;
    doc.body = { classList: { contains: (c) => c === "stage-fs" } };
    try {
        GAME.mapZoom = undefined;
        GameMap.show();
        const S = GameMap.state;
        const B = GameMap.zoomBounds();
        const fit = S.fitZoom;
        assert.ok(fit >= 0.5 && fit <= 1, `全屏基准应钉在 0.5~1 之间（全图适配），实得 ${fit}`);
        assert.ok(Math.abs(S.zoom - fit) < 1e-9, "默认档没落在既有基准上，画面会和改动前不一致");
        GameMap.stepZoom(1);
        assert.ok(Math.abs(S.zoom / fit - B.notch) < 1e-9, `倍率应当乘在基准上：${S.zoom} / ${fit}`);
        assert.strictEqual(S.fitZoom, fit, "玩家缩放不该反过来改基准");
        GameMap.resetZoom();
    } finally {
        delete doc.body;
        GameMap.resize();
    }
});

test("🔍 放大后镜头跟着玩家平移，既不拍出边界也不会原地不动", () => {
    GAME.mapZoom = undefined;
    GameMap.show();
    const S = GameMap.state;
    const MD = globalThis.GameMapData;
    const ww = MD.MAP_W * TILE, wh = MD.MAP_H * TILE;
    S.ents = [];   // 别在边角撞上实体，触发战斗就把渲染循环停掉了
    function camAt(px) {
        for (let i = 0; i < 80; i++) {
            S.player.x = px; S.player.y = wh / 2;
            S.keys = Object.create(null);
            frames(1);
        }
        return S.cam.x;
    }
    const leftDefault = camAt(0);
    const rightDefault = camAt(ww);
    for (let i = 0; i < 6; i++) GameMap.stepZoom(1);   // ≈2.3×：连续档，镜头钳制的账与旧 2.0× 同形
    const leftZoom = camAt(0);
    const rightZoom = camAt(ww);
    assert.ok(leftZoom < leftDefault - 1, `放大后镜头该更贴左边界：${leftDefault.toFixed(0)} → ${leftZoom.toFixed(0)}`);
    assert.ok(rightZoom > rightDefault + 1, `放大后镜头该更贴右边界：${rightDefault.toFixed(0)} → ${rightZoom.toFixed(0)}`);
    assert.ok(leftZoom >= 0 && rightZoom <= ww, `镜头拍出地图边界了：${leftZoom.toFixed(0)} / ${rightZoom.toFixed(0)}，地图宽 ${ww}`);
    GameMap.resetZoom();
});

test("🎥 全屏贴地图边缘时玩家留在可用区内，不钻到属性/日志浮窗底下", () => {
    const doc = globalThis.document;
    doc.body = { classList: { contains: (c) => c === "stage-fs" } };
    try {
        GAME.mapZoom = undefined;
        GameMap.show();
        const S = GameMap.state;
        const MD = globalThis.GameMapData;
        const ww = MD.MAP_W * TILE, wh = MD.MAP_H * TILE;
        S.ents = [];
        GameMap.stepZoom(1); GameMap.stepZoom(1);
        const GEO = { sideL: 332, sideR: 392, top: 64, bottom: 230 };
        const cx = GEO.sideL + (S.viewW - GEO.sideL - GEO.sideR) / 2;
        const cy = GEO.top + (S.viewH - GEO.top - GEO.bottom) / 2;
        const z = S.zoom;
        function screenAt(px, py) {
            S.player.x = px; S.player.y = py; S.keys = Object.create(null);
            for (let i = 0; i < 120; i++) frames(1);
            return { sx: cx + (S.player.x - S.cam.x) * z, sy: cy + (S.player.y - S.cam.y) * z };
        }
        const bottom = screenAt(ww / 2, wh);
        assert.ok(bottom.sy <= S.viewH - GEO.bottom + 1,
            `地图下缘玩家屏幕 y=${bottom.sy.toFixed(0)}，应 ≤ 可用区下缘 ${(S.viewH - GEO.bottom).toFixed(0)}（旧钳制按整屏半幅会滑到手牌条下）`);
        const left = screenAt(0, wh / 2);
        assert.ok(left.sx >= GEO.sideL - 1,
            `地图左缘玩家屏幕 x=${left.sx.toFixed(0)}，应 ≥ 可用区左缘 ${GEO.sideL}（不该钻到属性窗下）`);
        GameMap.resetZoom();
    } finally {
        delete doc.body;
        GameMap.resize();
    }
});

test("🌫️ 战败视野归零：迷雾漫回只留安全点一圈，逃跑不碰、首领陨落后探明的整章记忆不回收", () => {
    GAME.mapZoom = undefined;
    GameMap.setFogEnabled(true);   // 前面的探针测试把雾关了，这条要的是雾开着的口径
    GameMap.show();
    const S = GameMap.state;
    S.ents = [];
    const n = globalThis.GameMapData.MAP_W * globalThis.GameMapData.MAP_H;
    const litCount = () => S.fog.reduce((a, b) => a + b, 0);
    function loseBattle(cause) {
        GAME.mapEncounter = { entityId: "foe_x" };
        S.pending = { entityId: "foe_x", safeX: 5 * TILE + 8, safeY: 5 * TILE + 8 };
        GameMap.onBattleResolved(false, cause);
    }
    S.fog.fill(1);
    loseBattle("defeat");
    const lit = litCount();
    assert.ok(lit > 0 && lit < n, `战败应把迷雾漫回只留安全点一圈，实得亮格 ${lit}/${n}`);
    S.fog.fill(1);
    loseBattle("escape");
    assert.strictEqual(litCount(), n, "逃跑零惩罚，不许碰视野");
    S.fog.fill(1);
    GAME.mapState[S.zid].rev = 1;   // 首领已陨落：整章记忆已探明是发出去的奖励
    loseBattle("defeat");
    assert.strictEqual(litCount(), n, "妖雾已溃散的山野不该因一次战败重新漫回来");
    GameMap.setFogEnabled(false);   // 复原前面探针测试留下的关雾口径
});

test("🎴 偷卡账本：战败挂账给捡卡的敌人，击杀讨回；悬案重建收回、推章就地结清", () => {
    GAME.mapZoom = undefined;
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState[S.zid];
    const foe = S.ents.find((e) => e.kind === "enemy" && !e.locked);
    assert.ok(foe, "测试图里得有敌人");
    const got = [];
    const prevIdx = globalThis.currentChapterIndex;
    const prevMap = GAME.cardMap;
    GAME.cardMap = Object.assign({}, prevMap, { c1: { id: "c1" }, c2: { id: "c2" } });
    globalThis.ensureCardOwned = (id) => got.push(id);
    try {
        GAME.mapEncounter = { zid: S.zid, entityId: foe.id };
        S.pending = { entityId: foe.id, safeX: 100, safeY: 100 };
        const label = GameMap.noteCardLoss({ id: "c1", name: "打击" });
        assert.strictEqual(label, foe.label, "该报出捡卡敌人的名字");
        assert.strictEqual(st.thief.length, 1, "战败掉卡应挂到击败者账上");
        assert.ok(foe.thief, "实体要带 🎴 标记");

        GameMap.onBattleResolved(false, "defeat");
        assert.strictEqual(st.thief.length, 1, "战败收束不该动账");

        winBattle(foe, [0.9, 0.9]);
        assert.deepStrictEqual(got, ["c1"], "击杀偷卡者必须精确归还那张卡");
        assert.strictEqual(st.thief.length, 0, "讨回后销账");

        st.thief.push({ entId: "ghost_not_on_map", cardId: "c2", name: "铁壁" });
        GameMap.refreshEntities(S.zid);
        assert.deepStrictEqual(got, ["c1", "c2"], "宿主已不在图上的悬案要当场发还，不许永远挂着");

        const living = S.ents.find((e) => e.kind === "enemy" && !e.locked);
        st.thief.push({ entId: living.id, cardId: "c1", name: "打击" });
        const king = S.ents.find((e) => e.tier === "king");
        globalThis.currentChapterIndex = () => 2;   // 推王座进下一章
        winBattle(king, [0.9, 0.9]);
        assert.strictEqual(S.zid, "ox", "应已换章");
        assert.ok(got.filter((x) => x === "c1").length >= 2, "推章时未讨回的偷卡要当场发还");
        assert.strictEqual(st.thief.length, 0, "偷卡不跨章悬案");
    } finally {
        globalThis.currentChapterIndex = prevIdx;
        GAME.cardMap = prevMap;
        delete globalThis.ensureCardOwned;
    }
});


test("复命开图：领袖未倒不许推进；王被押去下一界当过所，账结清他才消失", () => {
    let fakeIdx = 1;
    const prevIdx = globalThis.currentChapterIndex;
    const prevAdv = globalThis.advanceChapterIndex;
    const prevStory = globalThis.StoryEngine;
    const prevEnemies = GAME.data.enemies;
    const played = [];
    GAME.data.enemies = prevEnemies.concat([
        { id: "ox_normal", zodiac: "牛", name: "普通黄牛", emoji: "🐂", appearMin: 1, appearMax: 20 },
        { id: "ox_demon", zodiac: "牛", name: "牛妖", emoji: "👹", appearMin: 1, appearMax: 20 },
        { id: "ox_captain", zodiac: "牛", name: "牛队长", emoji: "🛡️", appearMin: 1, appearMax: 20 },
        { id: "ox_prince", zodiac: "牛", name: "牛王子", emoji: "🤴", unique: true, appearMin: 1, appearMax: 20 },
        { id: "ox_princess", zodiac: "牛", name: "牛公主", emoji: "👸", unique: true, appearMin: 1, appearMax: 20 },
        { id: "ox_king", zodiac: "牛", name: "牛魔王", emoji: "👑", unique: true, appearMin: 1, appearMax: 20 }
    ]);
    globalThis.currentChapterIndex = () => fakeIdx;
    globalThis.advanceChapterIndex = () => { fakeIdx += 1; GAME.chapterProgress = 0; return fakeIdx; };
    globalThis.StoryEngine = { nodes: { rat_exile: {} }, play: (id) => { played.push(id); return true; } };
    try {
        GameMap.show();
        assert.strictEqual(GameMap.advanceChapter(), 0, "两位领袖还在，路不该开");
        assert.strictEqual(fakeIdx, 1, "被拒的复命不该偷偷推章");
        assert.strictEqual(GAME.wanderingKing, null);

        GAME.deadUniques = ["rat_prince", "rat_princess"];
        assert.strictEqual(GameMap.chapterLeadersFallen("rat"), true);
        assert.strictEqual(GameMap.advanceChapter(), 2, "复命该推进一章");
        assert.strictEqual(GAME.wanderingKing, "rat_king", "还活着的王该被押去下一界");
        assert.strictEqual(GAME.mapState.rat.passQuest, 2, "本章委托二该记成已复命");
        assert.strictEqual(GameMap.state.zid, "ox", "复命之后人要在下一界的图上");
        assert.deepStrictEqual(played, ["rat_exile"], "易路引那一幕该播本界的过所正文");

        const exile = GameMap.state.ents.find((e) => e.exiledKing);
        assert.ok(exile, "下一界图上没有过所王");
        assert.strictEqual(exile.enemyId, "rat_king");
        assert.strictEqual(exile.tier, "king");
        assert.match(exile.label, /过所/);
        assert.ok(/🚩/.test(exile.emoji), "过所王要带自己的旗号，不能混进本界的王");
        assert.strictEqual(exile.locked, false, "过所不该吃本界的王座结界");
        /* 结界没解开也要能动手：refreshEntities 会按本章 kingOpen 重算所有 king 档的锁 */
        GameMap.refreshEntities("ox");
        assert.strictEqual(GameMap.state.ents.find((e) => e.exiledKing).locked, false,
            "本界领袖还在位就把过所锁住——等于把路引的死结挂回玩家脖子上");
        /* 本界的王照旧吃结界：ox 的两位还没倒 */
        assert.strictEqual(GameMap.state.ents.find((e) => e.tier === "king" && !e.exiledKing).locked, true,
            "过所的豁免漏到了本界的王座上");

        /* 结清：进阵亡名册 + 抹掉欠账 → 他从图上消失，不能再杀一遍 */
        GAME.deadUniques = ["rat_prince", "rat_princess", "ox_prince", "ox_princess", "rat_king"];
        GAME.wanderingKing = null;
        GameMap.refreshEntities("ox");
        assert.ok(!GameMap.state.ents.some((e) => e.exiledKing), "过所王已结清，还站在图上");

        /* 王在自己宫里就被打死了：复命不再押人，开路照常，也不播过所正文 */
        fakeIdx = 2;
        GAME.deadUniques = ["rat_king", "ox_prince", "ox_princess", "ox_king"];
        GAME.wanderingKing = null;
        GameMap.refreshEntities("ox");
        assert.strictEqual(GameMap.advanceChapter(), 3);
        assert.strictEqual(GAME.wanderingKing, null, "打死在本界的王，不该再被押去下一界");
        assert.ok(!GameMap.state.ents.some((e) => e.exiledKing));
        assert.deepStrictEqual(played, ["rat_exile"], "没有可押的王就不该播过所正文");
        assert.strictEqual(GAME.mapState.ox.passQuest, 2);
    } finally {
        GAME.data.enemies = prevEnemies;
        globalThis.currentChapterIndex = prevIdx;
        globalThis.advanceChapterIndex = prevAdv;
        globalThis.StoryEngine = prevStory;
        GAME.wanderingKing = null;
    }
});

/* ---------- 📜 换界那一拍的三笔账 ----------
   从前那一句紫色只说"前头的雾散开一条道"，把玩家真正要拿来决定的三个数（新界手里几盏、
   气力回到哪个数、雾从头漫起后眼下看得清几格）全咽了。数字一律现读：
   盏数读新界的 st.inv.lamp，气力读 M.STAM_MAX 与实付的那笔账，格数读脚下实测的可见圈（S.fov）。 */
test("📜 路引已换那一句要说实话：新界手里几盏、气力回满到哪个数、雾从头漫起后看得清几格", () => {
    const M = globalThis.GameMapData;
    const prevIdx = globalThis.currentChapterIndex, prevAdv = globalThis.advanceChapterIndex,
        prevStory = globalThis.StoryEngine, prevEnemies = GAME.data.enemies;
    let fakeIdx = 1;
    GAME.data.enemies = prevEnemies.concat([
        { id: "ox_normal", zodiac: "牛", name: "普通黄牛", emoji: "🐂", appearMin: 1, appearMax: 20 },
        { id: "ox_demon", zodiac: "牛", name: "牛妖", emoji: "👹", appearMin: 1, appearMax: 20 },
        { id: "ox_captain", zodiac: "牛", name: "牛队长", emoji: "🛡️", appearMin: 1, appearMax: 20 },
        { id: "ox_prince", zodiac: "牛", name: "牛王子", emoji: "🤴", unique: true, appearMin: 1, appearMax: 20 },
        { id: "ox_princess", zodiac: "牛", name: "牛公主", emoji: "👸", unique: true, appearMin: 1, appearMax: 20 },
        { id: "ox_king", zodiac: "牛", name: "牛魔王", emoji: "👑", unique: true, appearMin: 1, appearMax: 20 }
    ]);
    globalThis.currentChapterIndex = () => fakeIdx;
    globalThis.advanceChapterIndex = () => { fakeIdx += 1; GAME.chapterProgress = 0; return fakeIdx; };
    try {
        GameMap.show();
        GameMap.setFogEnabled(true);        /* 前头的探针用例会把雾关掉：那句「雾从头漫起」要的是开着那一档 */
        const S = GameMap.state;
        GAME.mapState.rat.inv.lamp = 4;             /* 上一界攒的灯过不了界：那句要报新界实有的盏数 */
        GAME.deadUniques = ["rat_prince", "rat_princess"];
        globalThis.StoryEngine = { nodes: {}, play: () => false };   /* 没有过所正文：走那句紫色的 */
        calls.length = 0;
        assert.strictEqual(GameMap.advanceChapter(), 2);
        assert.strictEqual(S.zid, "ox", "复命之后人要在下一界的图上");
        const line = calls.filter((c) => c.fn === "log" && /路引已换/.test(c.m)).pop();
        assert.ok(line, "换界那一句没落日志");
        assert.ok(line.toast, "换界那一拍要过 toast：全屏态的日志压在弹窗遮罩底下");

        const lamp = GAME.mapState.ox.inv.lamp;
        assert.strictEqual(lamp, 0, "新界起手不是空手：那句「手里 N 盏」量的会是别的账");
        assert.ok(line.m.includes("手里 " + lamp + " 盏"), `那句没报新界手里的灯：${line.m}`);
        assert.ok(!line.m.includes(" 4 盏"), `把上一界的灯算到新界头上了：${line.m}`);

        assert.strictEqual(GameMap.stamInfo().left, M.STAM_MAX, "换界没把这一界的气力回满");
        assert.ok(line.m.includes("气力回满 " + M.STAM_MAX + " 点"), `那句没报气力回到哪个数：${line.m}`);

        assert.strictEqual(M.visionRadius(S.zid, lamp), 0, "新界无灯的半径不该是 0：前提变了");
        const cross = S.fov.reduce((a, b) => a + b, 0);     /* 刚进界、一步没走：fov 就是脚下那一圈 */
        assert.ok(cross > 0, "无灯时脚下竟一格不亮");
        assert.ok(line.m.includes("脚下 " + cross + " 格"), `那句报的格数与脚下实测的可见圈不是同一个数：${line.m}`);

        /* 过所正文播了也不许把三笔账一起藏起来：数字那半段自己说，且仍走 toast */
        fakeIdx = 2;
        GAME.deadUniques = ["rat_prince", "rat_princess", "ox_prince", "ox_princess"];
        const played = [];
        globalThis.StoryEngine = { nodes: { ox_exile: {} }, play: (id) => { played.push(id); return true; } };
        calls.length = 0;
        assert.strictEqual(GameMap.advanceChapter(), 3);
        assert.deepStrictEqual(played, ["ox_exile"], "过所正文没播");
        const facts = calls.filter((c) => c.fn === "log" && /手里 \d+ 盏/.test(c.m)).pop();
        assert.ok(facts, "播了过所正文就不报那三笔账：情绪归情绪，账要有人报");
        assert.ok(facts.toast, "换界那三笔账要走 toast");
        assert.ok(facts.m.includes("气力回满 " + M.STAM_MAX + " 点"), facts.m);

        /* 雾在设置里关着的那一档：灯本来就不参与"看得见几格"，那句得跟着改口，
           不许拿"雾从头漫起·只见脚下几格"去骗一个本来就看全图的人 */
        /* 领袖名一律从脚下这一界现取：本章之后是第三界（章序不是生肖顺序，寅虎排在十一），
           照经典顺序写死就会把两位领袖记到别的界头上，闸门关着、推进返回 0 */
        fakeIdx = 3;
        GameMap.setFogEnabled(false);
        GAME.deadUniques = GAME.deadUniques.concat([S.zid + "_prince", S.zid + "_princess"]);
        globalThis.StoryEngine = { nodes: {}, play: () => false };
        calls.length = 0;
        assert.strictEqual(GameMap.advanceChapter(), 4);
        const off = calls.filter((c) => c.fn === "log" && /手里 \d+ 盏/.test(c.m)).pop();
        assert.ok(off, "关着雾换界就不报那三笔账了？灯与气力那两笔跟雾无关");
        assert.ok(!/脚下 \d+ 格|雾从头漫起/.test(off.m), `雾关着还说"只见脚下几格"是假话：${off.m}`);
        assert.ok(/迷雾那一档在设置里关着/.test(off.m), off.m);
        assert.ok(off.m.includes("气力回满 " + M.STAM_MAX + " 点"), off.m);
        GameMap.setFogEnabled(true);
    } finally {
        GAME.data.enemies = prevEnemies;
        globalThis.currentChapterIndex = prevIdx;
        globalThis.advanceChapterIndex = prevAdv;
        globalThis.StoryEngine = prevStory;
        GAME.wanderingKing = null;
    }
});

test("野怪分档终身额度：三档各自限量（读的是本章那一档的表），地形怪先占额，猎满即再不回来", () => {
    GameMap.show();
    const st = GAME.mapState.rat;
    /* 额度跟着图幅档位走（2026-10-04）：这里问的是「子鼠这一界有几只」，不是抄表上的数——
       抄死的那几个字将来只会钉住旧口径，而这张表允许按档位往上抬 */
    const q = GameMap.roamQuota("rat");
    const wildOf = (ents) => ents.filter((e) => e.kind === "enemy" && !e.unique);
    const terrain = wildOf(GameMap.state.ents);
    const tiers = (tier) => terrain.filter((e) => e.tier === tier).length;
    assert.ok(tiers("normal") > 0 && tiers("demon") > 0 && tiers("captain") > 0 && tiers("captain") < q.captain,
        "夹具得三档地形怪齐在场且队长少于一档额度：" + [tiers("normal"), tiers("demon"), tiers("captain")]);

    /* 地形野怪站着时 wild 已达 MIN_WILD，topUpRoam 本来就不动——先把这一片记成扫荡过，下面测的才全是补刷 */
    st.cleared = terrain.map((e) => e.id);

    /* ① 三档全部猎满：一只都补不出来 */
    st.tierKills = { normal: q.normal, demon: q.demon, captain: q.captain };
    GameMap.ensure(true);
    assert.strictEqual(wildOf(GameMap.state.ents).length, 0, "三档都猎满了还在补刷野怪");
    assert.ok(GameMap.state.ents.some((e) => e.tier === "king"), "限流不该顺手把王也刷掉");

    /* ② 只给队长档留一格 */
    st.tierKills = { normal: q.normal, demon: q.demon, captain: q.captain - 1 };
    GameMap.ensure(true);
    const roam = GameMap.state.ents.filter((e) => e.roam);
    assert.strictEqual(roam.length, 1, "队长档剩一格额度，补出的却不止一只或一只没有：" + roam.length);
    assert.strictEqual(roam[0].tier, "captain", "猎尽的普通/妖两档还在补刷");
    calls.length = 0;
    winBattle(roam[0], [0.99]);
    assert.strictEqual(st.tierKills.captain, q.captain, "击杀没进分档账");
    assert.ok(calls.some((c) => c.fn === "log" && new RegExp("已被猎尽（" + q.captain + " 只）").test(c.m)),
        `猎满时没告诉玩家这一档再不来了（或那句里的只数不是本章额度 ${q.captain}）`);
    assert.strictEqual(wildOf(GameMap.state.ents).length, 0,
        `刚用满的第 ${q.captain} 只队长被当场补了回来：额度记账得赶在补员之前`);

    /* ③ 地形怪也占额：图上的队长一只没清，额度 q.captain 在这一拍就已经被它们占满 */
    st.tierKills = { normal: q.normal, demon: q.demon, captain: q.captain - 1 };
    st.cleared = terrain.filter((e) => e.tier !== "captain").map((e) => e.id);
    GameMap.ensure(true);
    const onField = wildOf(GameMap.state.ents).filter((e) => e.tier === "captain");
    assert.strictEqual(onField.length, tiers("captain"),
        `图上该只剩那 ${tiers("captain")} 只地形队长：` + onField.length);
    assert.ok(!onField[0].roam, "那只队长该是地形的，不是补刷出来的");
});

test("🎯 图上站着的野怪吃不掉这一界的终身限量：只数与额度同一把尺", () => {
    /* §1.27 那句提醒的机器版：地形怪占额，所以「只加图上的、不抬额度」＝补刷那一环提前封盘
       （练级链路反而更短）。2026-10-04 把野怪三档改成跟 `MOB_SCALE` 走之后，这条从注释变成断言。
       阈值 65%：2026-10-06 现读最紧的是终章的队长档（图上 8 只／额度 13 只＝62%），留一口气但不许贴着满。 */
    const Z = ["rat", "ox", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig", "tiger", "dragon"];
    const TIERS = ["normal", "demon", "captain"];
    /* 尺量的是**系数那一层**（budgetBase），不是摇过的那一份：摇动 ±1 由额度那一侧同向吸收，
       见下面那一条新断言——把两件事混在同一句里，65% 这条线就成了摇运气用的 */
    const ratio = (zid, t) => GameMapData.budgetBase(zid)[t] / GameMap.roamQuota(zid)[t];
    Z.forEach((zid) => TIERS.forEach((t) => {
        const b = GameMapData.budgetBase(zid)[t], quota = GameMap.roamQuota(zid)[t];
        assert.ok(quota > b, `${zid} 的 ${t} 档：额度 ${quota} 不高于图上同时站着的 ${b} 只，补刷一步都迈不出去`);
        assert.ok(b / quota <= 0.65,
            `${zid} 的 ${t} 档：图上 ${b} 只吃掉终身额度 ${quota} 的 ${Math.round(100 * ratio(zid, t))}%——`
            + `「猎尽」那句会在玩家还没开始练之前响，这就是只加图上的、不抬额度的下场`);
        /* 🎲 摇到最多那一格也还剩一口气：额度是「表 + 摇上去的那一半」，
           所以最坏情况（+1）下补刷仍迈得出去。这一句把 D-1 与 §1.27 的耦合钉死——
           谁把 roamQuota 改回直读表，这里当场红 */
        const worst = GameMapData.budgetBase(zid)[t] + (GameMapData.JITTER_KEYS.indexOf(t) >= 0 ? GameMapData.JITTER_SPAN : 0);
        assert.ok(quota - worst >= 1,
            `${zid} 的 ${t} 档：摇到最多 ${worst} 只时额度 ${quota} 只剩 ${quota - worst} 口气，补刷封盘（roamQuota 没跟着摇动让一档）`);
    }));
    /* 档位单调：额度表少登记一档会静默回落 DEFAULT（读点那句 || ROAM_QUOTA.DEFAULT），
       这一句把它钉成「图越大的界，限量越多」——新增档位而不加那一行就红 */
    const total = (zid) => TIERS.reduce((s, t) => s + GameMap.roamQuota(zid)[t], 0);
    assert.strictEqual(total("rat"), total("rabbit"), "SMALL 档没在额度表里登记：回落成了 DEFAULT，那是碰巧相等，不是规则");
    assert.ok(total("ox") > total("rabbit") && total("sheep") > total("ox") && total("dragon") > total("sheep"),
        `终身限量没有跟图幅走：常规 ${total("rabbit")} → 宽 ${total("ox")} → 障带 ${total("sheep")} → 终章 ${total("dragon")}`);
    /* 红证：把终章的图上只数抬到额度吃不住（＝改了配点忘了抬额度那一族事故），断言必须当场红 */
    const saved = GameMapData.MOB_SCALE.COLOSS;
    try {
        GameMapData.MOB_SCALE.COLOSS = 8;
        assert.ok(ratio("dragon", "captain") > 0.65, "红证没红：终章队长档占额仍没越过 65%，这条尺量的是别的东西");
    } finally {
        GameMapData.MOB_SCALE.COLOSS = saved;
    }
});

test("🎲 本局配点摇动：只碰野怪三档与 🍑 果树，幅度 ±1，0＝不摇那一档与基准逐字相同", () => {
    const M = globalThis.GameMapData;
    assert.deepStrictEqual(M.JITTER_KEYS.slice().sort(), ["captain", "demon", "grove", "normal"],
        "摇动名单换了对象：名单之外的每一族都要重新对一遍地志那句定数");
    const JIG = M.JITTER_KEYS.slice();
    const TIERS = ["normal", "demon", "captain"];   /* 占终身额度那一族：摇动必须由额度同向吸收 */
    /* 地志写成定数的那几样：摇它们等于让本界地志当场说谎 */
    const FROZEN = ["chest", "shrine", "lamp", "npc", "shoe", "door", "prop", "snack", "letter"];
    const quota0 = {};
    ZODIAC.forEach((zid) => { quota0[zid] = Object.assign({}, GameMap.roamQuota(zid)); });

    /* ① 0＝不摇：老档、纯核心环境与上面所有既有护栏读的就是这一档，一个字都不许动 */
    M.setRunSalt(0);
    ZODIAC.forEach((zid) => assert.deepStrictEqual(M.budgetFor(zid), M.budgetBase(zid),
        `${zid}：salt 0 那一档也摇了——「新默认＝现状不变」与老档那本账一起作废`));

    /* ② 400 颗种子逐颗过闸：只许那四样、幅度 ≤ ±SPAN、下限 1，FROZEN 里那些一律恒等 */
    const seen = {}; JIG.forEach((k) => { seen[k] = new Set(); });
    for (let salt = 1; salt <= 400; salt++) {
        M.setRunSalt(salt);
        ZODIAC.forEach((zid) => {
            const b = M.budgetBase(zid), j = M.budgetFor(zid);
            FROZEN.forEach((k) => assert.strictEqual(j[k], b[k],
                `${zid} 在 salt ${salt} 把 ${k} 摇了：地志那句「8 盏／箱笼 4 具／篝火 1 处」当场变谎`));
            JIG.forEach((k) => {
                const d = j[k] - b[k];
                assert.ok(Math.abs(d) <= M.JITTER_SPAN, `${zid} 的 ${k} 在 salt ${salt} 摇出 ${d}：越过 ±${M.JITTER_SPAN}`);
                assert.ok(j[k] >= 1, `${zid} 的 ${k} 在 salt ${salt} 摇成 ${j[k]}：那道下限 1 的闸没了，会摇出一条空界`);
                seen[k].add(d);
                /* 额度同向让一档：图上多 1 只，终身限量也得多 1 只，否则补刷那一步被提前封盘（§1.27 同族）。
                   只有占终身额度的三档要这条；🍑 果树不占（树上几株与摘得几回是两件事，见 GROVE_QUOTA） */
                if (TIERS.indexOf(k) < 0) return;
                assert.strictEqual(GameMap.roamQuota(zid)[k] - quota0[zid][k], Math.max(0, d),
                    `${zid} 的 ${k} 在 salt ${salt} 摇到 +1 而额度没跟着让：只加图上的不抬额度，正是那条事故`);
            });
        });
    }
    JIG.forEach((k) => [-M.JITTER_SPAN, 0, M.JITTER_SPAN].forEach((d) => assert.ok(seen[k].has(d),
        `${k} 档在 400 颗种子里从没摇出 ${d}：那一格是摆设，摇动没落到这一族上`)));
    M.setRunSalt(0);
});

test("🎲 摇的是图上真站着的只数：同一局两遍一模一样，换一局会换一副家底", () => {
    const M = globalThis.GameMapData;
    const TIERS = ["normal", "demon", "captain"];
    /* 与补刷那两只手同一把尺（gamemap 的 onField／wild 两处都这么筛）：地形怪才算数，unique 与镇洞妖不吃额 */
    const onField = (st, t) => st.ents.filter((e) => e.kind === "enemy" && !e.unique && !e.doorGuard && e.tier === t).length;
    const acct = () => {
        const st = rebuild("ox", 0);
        const a = { grove: st.ents.filter((e) => e.kind === "grove").length };
        TIERS.forEach((t) => { a[t] = onField(st, t); });
        a.spots = st.ents.filter((e) => e.kind === "enemy" || e.kind === "grove")
            .map((e) => e.id + "@" + e.x + "," + e.y).join("|");
        return a;
    };
    const keys = TIERS.concat(["grove"]);
    const prev = GAME.runSalt;
    try {
        /* ① 同局两遍：件数与落点都得一模一样——摇的是「这一局」，不是每一次建图 */
        GAME.runSalt = 7;
        const x1 = acct(), x2 = acct();
        keys.forEach((k) => assert.strictEqual(x2[k], x1[k], `同一局（salt 7）两遍建图，${k} 档件数变了：摇动没按局钉住`));
        assert.strictEqual(x2.spots, x1.spots, "同一局两遍建图，落点重排了：重进地图会看见另一副家底");

        /* ② 件数始终落在基准 ±1 之内（摇的是图上那批，不只是表上的数） */
        const base = M.budgetBase("ox");
        GAME.runSalt = 7;
        const a7 = acct();
        keys.forEach((k) => assert.ok(a7[k] <= base[k] + M.JITTER_SPAN,
            `丑牛 salt 7 的 ${k} 档图上有 ${a7[k]} 只，基准 ${base[k]}：摇动超出了 ±${M.JITTER_SPAN}`));

        /* ③ 跨局会换：这一句是那条接线的命门——谁把 gamemap build() 里 M.setRunSalt(GAME.runSalt) 删掉，
              图上就永远只剩基准那一副，这里当场只收到 1 个总数 */
        const totals = new Set();
        for (let salt = 1; salt <= 60; salt++) {
            GAME.runSalt = salt;
            const a = acct();
            keys.forEach((k) => assert.ok(a[k] <= base[k] + M.JITTER_SPAN,
                `丑牛 salt ${salt} 的 ${k} 档图上有 ${a[k]} 只，基准 ${base[k]}：摇动超出了 ±${M.JITTER_SPAN}`));
            totals.add(keys.map((k) => a[k]).join(","));
        }
        assert.ok(totals.size >= 2, `60 颗种子在丑牛这一界只摇出 ${totals.size} 副家底：种子没送进建图（接线断了）`);
    } finally {
        GAME.runSalt = prev === undefined ? 0 : prev;
        rebuild("rat", 0);
    }
});

test("委托二链：听知会 → 领袖未倒只催办 → 过所欠账拒复命 → 账清了当场开路", () => {
    const doc = globalThis.document;
    const hadCreate = !!doc.createElement;
    if (!hadCreate) {
        doc.createElement = () => ({
            innerHTML: "", textContent: "", style: {},
            classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
            addEventListener: noop, getBoundingClientRect: () => ({ height: 0, top: 0 }),
            querySelector: () => ({ textContent: "", style: {} })
        });
        doc.body = { appendChild: noop };
    }
    let fakeIdx = 1;
    const prevIdx = globalThis.currentChapterIndex;
    const prevAdv = globalThis.advanceChapterIndex;
    globalThis.currentChapterIndex = () => fakeIdx;
    globalThis.advanceChapterIndex = () => { fakeIdx += 1; return fakeIdx; };
    delete globalThis.GameNpcTalk;
    /* 上一个用例把全局摘了，但 require 缓存还在：不清缓存就再也拿不到 Talk */
    const talkPath = path.join(__dirname, "../js/map/npctalk.js");
    delete require.cache[require.resolve(talkPath)];
    require(talkPath);
    const Talk = globalThis.GameNpcTalk;
    const press = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
    const chat = () => {
        assert.ok(Talk.open({ id: "npc", kind: "npc", emoji: "🐭" }), "NPC 该能搭话");
        for (let i = 0; i < 120 && Talk.isTalking(); i++) press("Space");
        assert.ok(!Talk.isTalking(), "连续按 Space 应能说完对话");
    };
    try {
        GameMap.show();
        const st = GAME.mapState.rat;
        st.keyQuest = 2;                       /* 委托一先结清，才轮到路引 */
        st.passQuest = 0;
        chat();
        assert.strictEqual(st.passQuest, 1, "首谈该把委托二记成已知会");
        assert.strictEqual(fakeIdx, 1, "领袖还在位就复命，等于凭空开图");
        assert.strictEqual(GameMap.advanceChapter(), 0, "催办那一拍不该顺手推进章节");

        GAME.deadUniques = ["rat_prince", "rat_princess"];
        GAME.wanderingKing = "rat_king";       /* 上一界的账欠着 */
        chat();
        assert.strictEqual(fakeIdx, 1, "过所欠账时不许换路引");
        assert.strictEqual(st.passQuest, 1, "拒复命不该把委托记成完成");

        GAME.wanderingKing = null;
        chat();
        assert.strictEqual(fakeIdx, 2, "账清了就该当场复命开图");
        assert.strictEqual(st.passQuest, 2);
        assert.strictEqual(GameMap.state.zid, "ox", "复命之后人该站在下一界");
        assert.ok(calls.some((c) => c.fn === "log" && /当场给你换了/.test(c.m)),
            "换路引那段复命没进日志：开完图就再也翻不回来");

        /* 已复命的界不该反复推章：把这一界的委托也记成完成（鼠王已结清），再谈一次 */
        GAME.mapState.ox.passQuest = 2;
        chat();
        assert.strictEqual(fakeIdx, 2, "已复命还在推章：一张路引能开遍十二界");
    } finally {
        while (Talk.isTalking()) press("Escape");
        globalThis.currentChapterIndex = prevIdx;
        globalThis.advanceChapterIndex = prevAdv;
        GAME.wanderingKing = null;
        if (!hadCreate) { delete doc.createElement; delete doc.body; }
        delete globalThis.GameNpcTalk;
    }
});

test("终章不发路引：辰里正只解释一次，章序停在第十二界", () => {
    const doc = globalThis.document;
    const hadCreate = !!doc.createElement;
    if (!hadCreate) {
        doc.createElement = () => ({
            innerHTML: "", textContent: "", style: {},
            classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
            addEventListener: noop, getBoundingClientRect: () => ({ height: 0, top: 0 }),
            querySelector: () => ({ textContent: "", style: {} })
        });
        doc.body = { appendChild: noop };
    }
    let fakeIdx = 12;
    const prevIdx = globalThis.currentChapterIndex;
    const prevAdv = globalThis.advanceChapterIndex;
    globalThis.currentChapterIndex = () => fakeIdx;
    globalThis.advanceChapterIndex = () => { fakeIdx += 1; return fakeIdx; };
    delete globalThis.GameNpcTalk;
    const talkPath = path.join(__dirname, "../js/map/npctalk.js");
    delete require.cache[require.resolve(talkPath)];
    require(talkPath);
    const Talk = globalThis.GameNpcTalk;
    const press = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
    const chat = () => {
        assert.ok(Talk.open({ id: "npc", kind: "npc", emoji: "🐉" }), "终章 NPC 该能搭话");
        for (let i = 0; i < 120 && Talk.isTalking(); i++) press("Space");
        assert.ok(!Talk.isTalking(), "连续按 Space 应能说完对话");
    };
    try {
        GameMap.show();                       /* 游标 12 → 脚下这张图就是辰龙界 */
        assert.strictEqual(GameMap.state.zid, "dragon");
        const last = GAME.mapState.dragon;
        last.keyQuest = 2;                    /* 委托一结清，才轮到路引这一段 */
        last.passQuest = 0;
        chat();
        assert.strictEqual(fakeIdx, 12, "终章的对话把玩家推去了第十三界");
        assert.strictEqual(last.passQuest, 2, "知会播过一次就该记账：辰里正没有 report，靠这一位记「已听过」");
        assert.ok(calls.some((c) => c.fn === "log" && /不发出路引/.test(c.m)),
            "终章那段只播一次的解释没进日志：听完就再也翻不回来");
        chat();
        assert.strictEqual(fakeIdx, 12, "解释过一次之后还在推章");
    } finally {
        while (Talk.isTalking()) press("Escape");
        globalThis.currentChapterIndex = prevIdx;
        globalThis.advanceChapterIndex = prevAdv;
        if (!hadCreate) { delete doc.createElement; delete doc.body; }
        delete globalThis.GameNpcTalk;
    }
});

/* ---------- 🐾 界兽（会动、但不打仗的那些）----------
   它们唯一的真事是「我站的这一格不收费」，所以这条链有三件事必须钉住：
   站的地方、不许开战、不许抢走别人那一帧。任何一件漏了，界兽就从信号退化成噪声。 */
const ZODIAC = ["rat", "ox", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig", "tiger", "dragon"];

/* 横扫多片山野用的这个第二形参现在是**测试旋钮**，不是玩法：区域轮换已拍板不做，
   st.cycle 那一维已从存档与玩家文案里摘干净，产品路径永远走第 0 片（见 gamemap 的 setVariant）。
   保留旋钮的原因：界兽/药草/障带那批护栏要横扫 12 章 × 若干片才验得出"撒得开、摆得下"。 */
function rebuild(zid, cycle) {
    GameMap.hide();
    GameMap.resetAll(true);
    GameMap.state.lockUntil = 0;
    globalThis.currentChapterIndex = () => ZODIAC.indexOf(zid) + 1;
    GAME.mapState = {};
    GAME.mapState[zid] = {};
    GameMap.setVariant(cycle);
    calls.length = 0;
    GameMap.show();
    return GameMap.state;
}
const cellOf = (e) => ({ x: Math.floor(e.x / TILE), y: Math.floor(e.y / TILE) });
const tileI = (c) => c.y * globalThis.GameMapData.MAP_W + c.x;

test("🐾 界兽只站不收费的那几格：12 章 × 3 片区域逐格验，重建两次位置一字不差", () => {
    ZODIAC.forEach((zid) => {
        [0, 1, 2].forEach((cycle) => {
            const tag = zid + "#" + cycle;
            const S = rebuild(zid, cycle);
            const beasts = S.ents.filter((e) => e.kind === "beast");
            const want = globalThis.GameMapData.beastOf(zid).length;
            /* 两只的名册，但「这一片根本摆不下」是允许的结果：宁缺毋滥写在实现里，
               所以账是「至少一只、不许超卖、不许同种重复」，而不是硬凑到两只 */
            assert.ok(beasts.length >= 1, `${tag} 一只界兽都没有：这一片连一格不收费的草都找不到？`);
            assert.ok(beasts.length <= want, `${tag} 撒了 ${beasts.length} 只，名册只有 ${want} 只`);
            assert.strictEqual(new Set(beasts.map((e) => e.beast)).size, beasts.length, `${tag} 同一物种撒了两只`);
            beasts.forEach((e) => {
                assert.ok(globalThis.GameMapData.beastOf(zid).some((k) => k.key === e.beast), `${tag} ${e.beast} 不在本界名册里`);
                const c = cellOf(e), i = tileI(c);
                if (globalThis.GameMapData.BEAST_KINDS[e.beast].aquatic) {
                    /* 水栖那一族换个判据：它那句话是「这一片水深得住」，所以脚下必须是水，
                       而且得是连成片、又有人站在岸上看得见的那一片——水洼里搁一条鱼是噪声不是信号。
                       水片由测试自己反算（4 邻接 BFS），不复用 gamemap 那张表：同一台机器自量自等于没量 */
                    const pond = pondAt(S.map.grid, c);
                    assert.strictEqual(S.map.grid[i], T.WATER, `${tag} ${e.label} 不在水里：水栖的那一只离了水就没有出处`);
                    assert.ok(pond.size >= 9, `${tag} ${e.label} 待在 ${pond.size} 格的水洼里：那读起来是「谁把鱼搁这儿了」`);
                    assert.ok(pond.shore >= 1, `${tag} ${e.label} 那一片水一格岸都不挨：没人看得见它`);
                } else {
                    assert.strictEqual(S.map.grid[i], T.PLANT, `${tag} ${e.label} 不在草上：它说的那句话就没有出处`);
                    assert.ok(!S.terrain.hazard.has(i), `${tag} ${e.label} 站在收费的那一格上：落脚这条信号当场是假的`);
                }
                const other = S.ents.find((x) => x !== e && cellEq(cellOf(x), c));
                assert.ok(!other, `${tag} ${e.label} 与 ${other && other.kind} 叠在一格`);
                assert.ok(Math.abs(c.x - S.map.spawn.x) + Math.abs(c.y - S.map.spawn.y) >= 3, `${tag} ${e.label} 就摆在出生点上`);
            });
            /* 选格只认种子：同一章同一轮次重建两次，坐标一字不差（混进玩家进度就会整体平移） */
            const again = rebuild(zid, cycle).ents.filter((e) => e.kind === "beast").map((e) => e.id).join("|");
            assert.strictEqual(again, beasts.map((e) => e.id).join("|"), `${tag} 界兽的位置跟着重建漂了：选格掺进了别的东西`);
        });
    });
});
/* 独立反算某一格所在的水片：面积＋挨着多少格可走的岸（与实现的口径相同，代码各写一份） */
function pondAt(grid, c) {
    const M = globalThis.GameMapData, w = M.MAP_W, h = M.MAP_H;
    const cells = new Set([c.y * w + c.x]);
    const q = [c.y * w + c.x];
    let size = 0, shore = 0;
    while (q.length) {
        const i = q.pop(); size++;
        const x = i % w, y = (i - x) / w;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
            const j = ny * w + nx;
            if (grid[j] === T.WATER) { if (!cells.has(j)) { cells.add(j); q.push(j); } }
            else if (M.WALKABLE[grid[j]]) shore++;
        });
    }
    return { size, shore, cells };
}

/* 自算水深账（🌊 湖的那一层）：从「挨岸的水格」——四邻有人站得住，或贴着图框——多源 BFS 往水心推进。
   不复用 gamemap 的 depthPass：同一台机器自量自等于没量（与 pondAt 同一条口径）。
   非水格 0；养不出岸的封闭水兜与实现同一认法：也是 0。 */
function depthAll(grid) {
    const M = globalThis.GameMapData, w = M.MAP_W, h = M.MAP_H;
    const d = new Int16Array(grid.length);
    const q = [];
    const isW = (x, y) => x >= 0 && y >= 0 && x < w && y < h && grid[y * w + x] === T.WATER;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (!isW(x, y)) continue;
            const rim = x === 0 || y === 0 || x === w - 1 || y === h - 1
                || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => M.WALKABLE[grid[(y + dy) * w + x + dx]]);
            if (rim) { d[y * w + x] = 1; q.push(y * w + x); }
        }
    }
    for (let head = 0; head < q.length; head++) {
        const c = q[head], x = c % w, y = (c - x) / w;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (!isW(nx, ny)) return;
            const j = ny * w + nx;
            if (d[j]) return;
            d[j] = d[c] + 1; q.push(j);
        });
    }
    return d;
}

test("🐟 水栖那一只只在自己那一片水里游：六百帧游不出岸，也游不到别一片水里", () => {
    const W = () => globalThis.GameMapData.MAP_W;
    let seen = 0;                             /* 六个片区域里真捞出几条鱼：一条都没有＝这条根本没测到 */
    ["ox", "pig", "dragon"].forEach((zid) => {
        [0, 1].forEach((cycle) => {
            const tag = zid + "#" + cycle;
            const S = rebuild(zid, cycle);
            const fish = S.ents.find((e) => e.kind === "beast" && e.aquatic);
            if (!fish) return;                /* 宁缺毋滥：这一片可能真没有养得活鱼的水，那就不算红 */
            seen++;
            const home = pondAt(S.map.grid, cellOf(fish)).cells;
            const start = cellOf(fish);
            const visited = new Set([start.x + "," + start.y]);
            S.ents = [fish];
            S.lockUntil = 0;
            /* 玩家就站在它旁边看着：近到能开口，但它不躲人（下水那一步在玩家这儿从来不存在） */
            S.player.x = (start.x + 1) * TILE; S.player.y = start.y * TILE;
            for (let f = 0; f < 600; f++) {   /* 600 帧 ≈ 9.6 秒，够它挪开再走回来一两趟（起步延迟最长 2.1 秒） */
                frames(1);
                const c = cellOf(fish);
                const i = c.y * W() + c.x;
                assert.strictEqual(S.map.grid[i], T.WATER,
                    `${tag} 🐟 游上了岸（第 ${f} 帧在 ${c.x},${c.y}）：它的身世说的正是从不上埂`);
                assert.ok(home.has(i), `${tag} 🐟 游进了别一片水：两片之间那一格它不该踩`);
                visited.add(c.x + "," + c.y);
            }
            /* 量「游过没有」要盯着路径，不能只盯终点：来回两趟就回到原格，按终点判会把会动的鱼误判成贴图 */
            assert.ok(visited.size > 1,
                `${tag} 六百帧它只在 ${start.x},${start.y} 一格待着（开过口=${fish.told}）：所谓「在水里游」是张贴图`);
        });
    });
    /* 六个片区域一条鱼都没捞到＝这条一路绿着根本没测到（占的三界各两轮，seed 固定，条数不随随机流走） */
    assert.ok(seen >= 4, `水栖那只在 ox/pig/dragon 的 6 个片区域里只出现 ${seen} 次：多半是水片扫描或额度腾位断了，而不是这一轮真没水`);
});
function cellEq(a, b) { return a.x === b.x && a.y === b.y; }

/* 测试自己反算一遍「哪一格挨着多大的水片」：不复用 gamemap 的 waterBlobs／pondBeside——
   拿实现的那张表去验实现自己，等于没量（🐟 那条也是这么办的）。
   ⚠️ MAP_W／MAP_H 是 getter，随本章幅面变：必须在每次调用时现读，按默认档锁死会把宽界的坐标全算歪
   （写这份探针时就被它骗过一次，报了四处根本不存在的「蟹站错格」） */
function shoreCells(grid) {
    const M = globalThis.GameMapData, W = M.MAP_W, H = M.MAP_H;
    const blob = new Int32Array(grid.length).fill(-1);
    const sizes = [];
    for (let s = 0; s < grid.length; s++) {
        if (grid[s] !== T.WATER || blob[s] >= 0) continue;
        const bi = sizes.length; blob[s] = bi;
        const q = [s];
        let n = 0;
        while (q.length) {
            const i = q.pop(); n++;
            const x = i % W, y = Math.floor(i / W);
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
                const j = ny * W + nx;
                if (grid[j] === T.WATER && blob[j] < 0) { blob[j] = bi; q.push(j); }
            });
        }
        sizes.push(n);
    }
    const out = [];
    for (let i = 0; i < grid.length; i++) {
        if (grid[i] === T.WATER || !M.WALKABLE[grid[i]]) continue;
        const x = i % W, y = Math.floor(i / W);
        let best = 0;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
            const b = blob[ny * W + nx];
            if (b >= 0) best = Math.max(best, sizes[b]);
        });
        if (best) out.push({ x, y, size: best });
    }
    return out;
}

test("🦀 水边那一只：有挨水干净草的那几片必须撒得出，落点一定是「草＋不毒＋一步就是水」", () => {
    const M = globalThis.GameMapData;
    const shoreKeys = Object.keys(M.BEAST_KINDS).filter((k) => M.BEAST_KINDS[k].shore);
    assert.ok(shoreKeys.length >= 1, "物种表里没有 shore 那一族：这一条没有对象");
    const realms = ZODIAC.filter((z) => M.beastOf(z).some((b) => b.shore));
    assert.ok(realms.length >= 1, `哪一界都不住水边那一族（${shoreKeys.join("/")}）：名册把它删了，撒点侧的分支就成了死码`);
    realms.forEach((zid) => {
        assert.strictEqual(M.beastOf(zid).filter((b) => b.shore).length, 1,
            `${zid} 撒了 ${M.beastOf(zid).filter((b) => b.shore).length} 只水边兽：同一句话在两格上是噪声`);
        /* 2026-10-06 换形：旧的那一句是「八片全撒得出」，那是 🦀 在午马·酉鸡的实测巧合，不是这一族的规矩。
           水边那一族的落脚条件是「四邻里有一格水的干净草」，而这一格有没有，是地形说了算——
           未羊#0 实测整片一百二十八格草里一格都不挨水（毒 0、灰 0、出生圈 0、被占 0，候选尺一层都没筛掉），
           那种片里硬要它到场，等于逼撒点把龟放进草深处，而那正是它那句「一步就是水」的反面。
           所以尺改成**条件式**：这一片有可用候选格 ⇒ 它必须在场；一格都没有 ⇒ 这一片可以空着。
           底下另有一道「八片至少落得七片」的实测下限——整界都落不到才算红，那才真的是假户口。 */
        let landed = 0;
        [0, 1, 2, 3, 4, 5, 6, 7].forEach((cycle) => {
            const tag = zid + "#" + cycle;
            const S = rebuild(zid, cycle);
            /* 候选尺自己现算一遍（与 layBeasts 同口径：草、不毒、离出生点 ≥3、没被实体占） */
            const W = M.MAP_W, sp = S.map.spawn;
            const occ = new Set(S.ents.filter((e) => e.kind !== "beast")
                .map((e) => Math.floor(e.x / TILE) + "," + Math.floor(e.y / TILE)));
            const ring = shoreCells(S.map.grid);
            const usable = ring.filter((c) => {
                const i = c.y * W + c.x;
                return S.map.grid[i] === T.PLANT && !S.terrain.hazard.has(i) &&
                    Math.abs(c.x - sp.x) + Math.abs(c.y - sp.y) >= 3 && !occ.has(c.x + "," + c.y);
            });
            const crabs = S.ents.filter((e) => e.kind === "beast" && e.shore);
            if (usable.length) {
                assert.strictEqual(crabs.length, 1,
                    `${tag} 有 ${usable.length} 格挨水的干净草却一只水边兽都没落：候选尺或腾位断了，玩家在水洼边上白等`);
            }
            if (crabs.length) landed++;
            crabs.forEach((e) => {
                const c = cellOf(e), i = tileI(c);
                assert.strictEqual(S.map.grid[i], T.PLANT, `${tag} ${e.label} 不在草上：它说的是「这一格踩得住」`);
                assert.ok(!S.terrain.hazard.has(i), `${tag} ${e.label} 站在收费格上：落脚这句话当场是假的`);
                assert.ok(ring.some((s) => s.x === c.x && s.y === c.y),
                    `${tag} ${e.label} 四邻没有一格是水（在 ${c.x},${c.y}）：它多出来的那半句「一步就是水」没了出处`);
            });
        });
        /* 实测下限：未羊 7/8（#0 整片无挨水草）、午马·酉鸡 8/8。低于七片就是这张脸在这一界基本看不见 */
        assert.ok(landed >= 7, `${zid} 八片里只落得到 ${landed} 片水边兽：名册写着它出没这一界，玩家却碰不上，那是假户口`);
    });
    /* 反向：没有登记水边那一族的界，实体上也不许冒出 shore 标记（flag 是从物种表抄下来的，抄错就是挂了名册） */
    ZODIAC.filter((z) => !M.beastOf(z).some((b) => b.shore)).forEach((zid) => {
        const S = rebuild(zid, 0);
        assert.strictEqual(S.ents.filter((e) => e.kind === "beast" && e.shore).length, 0,
            `${zid} 名册里没有水边那一族，图上却站了一只：shore 标记与名册脱钩了`);
    });
});

test("🦀 它让开的那一步只在水边那一圈里：贴脸追两百帧，每一格仍然是草、不毒、且挨着水", () => {
    const M = globalThis.GameMapData;
    const realms = ZODIAC.filter((z) => M.beastOf(z).some((b) => b.shore));
    let moved = 0, sampled = 0;
    realms.forEach((zid) => {
        /* 水边那一族落不落得下，是地形说了算（未羊#0 整片没有一格挨水的干净草，见上一条），
           所以这里**只追真落到了的那些片**：一条都不许漏，且每一界至少得追到一片，否则这张脸是纸上的 */
        let here = 0;
        [0, 1, 2, 3].forEach((cycle) => {
            const tag = zid + "#" + cycle;
            const S = rebuild(zid, cycle);
            const crab = S.ents.find((e) => e.kind === "beast" && e.shore);
            if (!crab) return;
            here++; sampled++;
            S.ents = [crab];
            const start = cellOf(crab);
            const ring = shoreCells(S.map.grid);
            const inRing = (c) => ring.some((r) => r.x === c.x && r.y === c.y);
            const visited = new Set([start.x + "," + start.y]);
            for (let f = 0; f < 200; f++) {
                S.player.x = crab.x + 5; S.player.y = crab.y;
                S.lockUntil = 0;
                frames(1);
                const c = cellOf(crab), i = tileI(c);
                assert.strictEqual(S.map.grid[i], T.PLANT, `${tag} 追到第 ${f} 帧它踩到草外：它那句「这一格踩得住」改口了`);
                assert.ok(!S.terrain.hazard.has(i), `${tag} 追到第 ${f} 帧它踩进了收费格`);
                assert.ok(inRing(c), `${tag} 追到第 ${f} 帧它离开了水边那一圈（${c.x},${c.y}）：进了草深处，那半句话就没了`);
                visited.add(c.x + "," + c.y);
            }
            if (visited.size > 1) moved++;
        });
        assert.ok(here >= 1, `${zid} 前四片一片都没落得水边兽：那上面那一圈的「八片至少七片」根本没跑到`);
    });
    /* 一圈常常窄到零格（实测午马 0~2、酉鸡 0~1），所以「挪没挪」不能逐片硬要求——但它一次都不挪＝动画没接上。
       这也是 HELP 不拿 🦀 顶替「每一界至少一只会让开的」的理由，护栏在 map.test 那一侧钉着 */
    assert.ok(moved >= 1, `水边那只能在采样的 ${sampled} 片里一步都没挪过：那它就成了贴图，不是会动的兽`);
});

test("🎣 垂钓：站在渔位上三秒结一尾、走开就断、一处只出一尾；养不活鱼的水洼不长渔位", () => {
    const MIN = 9;                        /* 与 🐟 同一把尺：能连成片又挨着岸的水才叫「养得活鱼」 */
    const S = rebuild("ox", 0);
    const spots = S.map.fishSpots || [];
    assert.ok(spots.length >= 1, "丑牛#0 一处渔位都没有：垂钓这条根本没测到");
    /* 撒了渔位不等于把门槛放掉：每一处脚下那片水仍得过 POND_MIN */
    const shore = shoreCells(S.map.grid);
    spots.forEach((s, i) => {
        const c = shore.find((n) => n.x === s.x && n.y === s.y);
        assert.ok(c && c.size >= MIN, `第 ${i} 处渔位脚下那片水不到 ${MIN} 格：渔位撒进养不活鱼的洼里了`);
    });
    S.ents = [];                          /* 清场：这一步要验的是等待，不是接触仲裁 */
    S.lockUntil = 0;
    calls.length = 0;
    const spot = spots[0];
    const stand = (c) => { S.player.x = c.x * TILE + TILE / 2; S.player.y = c.y * TILE + TILE / 2; };
    stand(spot);

    /* ① 人在迈步就不算「屏息候鱼」：键鼠与触屏只有走这一个动作，所以代价写成脚程。
       这里按真按键走（p.moving 由 movePlayer 每帧从 S.keys 重算，手动置 true 会被当场覆盖） */
    const press = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
    const release = (code) => (listeners.keyup || []).forEach((fn) => fn({ code, preventDefault: noop }));
    press("ArrowRight");
    frames(220);
    assert.ok(S.player.moving, "按下右键人却没在动：这一条测的是站着，不是走路");
    assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward").length, 0, "边走路边钓鱼：三秒那把尺没看 p.moving");
    assert.strictEqual(GameMap.fishInfo().progress, 0, "还在迈步，HUD 那行读数却攒了进度");
    release("ArrowRight");
    stand(spot);                          /* 走路把人带走了，回到钓点再验「站着」这一支 */

    /* ② 到点才结：1.6 秒不给，3.5 秒正好一尾 */
    frames(100);
    assert.ok(GameMap.fishInfo().charging, "站着不动却没进入等待：玩家看不见「这事正在发生」");
    assert.strictEqual((GAME.mapState.ox.fishedSpots || []).length, 0, "1.6 秒就咬钩");
    frames(120);
    let got = calls.filter((c) => c.fn === "applyItemReward");
    assert.strictEqual(got.length, 1, `三秒半结清 ${got.length} 尾：应当正好一尾`);
    assert.ok(Math.abs(got[0].r.healPercent - 0.08) < 1e-9,
        `一尾回 ${(got[0].r.healPercent * 100).toFixed(0)}%：物产那一株是 12%，垂钓得明显比它薄`);
    assert.strictEqual(GAME.mapState.ox.fishedSpots.length, 1, "咬了钩却没记进本界的账：读档就能无限钓");

    /* ③ 同一处不再出第二尾（那张 🎣 牌灭了就是灭了），换一处才出下一尾——
       「每界几尾」因此由地上还剩几张牌说了算，不必再另夹一道数 */
    frames(240);
    got = calls.filter((c) => c.fn === "applyItemReward");
    assert.strictEqual(got.length, 1, `同一处渔位站着不动攒到 ${got.length} 尾：那张牌灭了还在出鱼`);
    assert.strictEqual(GameMap.fishInfo().left, spots.length - 1, "钓过一处之后，剩的渔位数对不上");
    if (spots.length > 1) {
        stand(spots[1]);
        frames(240);
        assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward").length, 2,
            "换了一处渔位却钓不上第二尾：两处只给一尾，帮助那句「这一界几尾」当场是谎");
        assert.strictEqual(GAME.mapState.ox.fishedSpots.length, 2);
        assert.strictEqual(GameMap.fishInfo().left, 0, "两处都钓过了，却还报剩着");
    }

    /* ④ 换到不挨水的格子：等待当场归零，别拿上一格的进度骗人 */
    const dry = { x: S.map.spawn.x, y: S.map.spawn.y };
    assert.ok(!spots.some((s) => s.x === dry.x && s.y === dry.y), "出生点恰好也是一处渔位，测不了「走开就断」");
    stand(dry);
    frames(30);
    assert.strictEqual(GameMap.fishInfo().progress, 0, "已经站在离水十万八千里处，那根进度条还在攒");

    /* ⑤ 反向对照：只有一两格水洼的界不长渔位，站着也不该咬钩（子鼠实测八片都凑不出 ≥9 格的水） */
    const R = rebuild("rat", 0);
    const small = shoreCells(R.map.grid).filter((c) => c.size < MIN);
    assert.ok(small.length, "子鼠#0 一格水都不挨：这一条的负例落不了地");
    R.ents = [];
    R.lockUntil = 0;
    calls.length = 0;
    /* stand() 闭包的是丑牛那一份状态，换界得直接写 R.player */
    R.player.x = small[0].x * TILE + TILE / 2; R.player.y = small[0].y * TILE + TILE / 2;
    frames(260);
    assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward").length, 0,
        `站在 ${small[0].size} 格的水洼边上也钓上了：门槛（≥${MIN} 格）形同虚设`);
    assert.strictEqual((R.map.fishSpots || []).length, 0,
        `子鼠摆下了 ${(R.map.fishSpots || []).length} 处渔位：门槛（≥${MIN} 格）形同虚设`);
});

test("🐾 界兽不许开战、不许抢帧：贴着脸跑三十帧既不进战斗，也照样开得开宝箱", () => {
    const S = rebuild("ox", 0);
    const duck = S.ents.find((e) => e.kind === "beast" && e.guide);
    assert.ok(duck, "丑牛没有引路的野鹜：水带这一界少了一支指南的");
    /* ① 单独贴脸：真实帧循环推进，战斗一次都不该被点开 */
    S.ents = S.ents.filter((e) => e.kind === "beast");
    S.player.x = duck.x + 6; S.player.y = duck.y;
    S.lockUntil = 0;
    frames(40);
    assert.ok(!GAME.battleActive && !GAME.mapEncounter, "踩到界兽竟然开战了：安全直觉在这里是陷阱");
    assert.strictEqual(calls.filter((c) => c.fn === "startBattleOnMap").length, 0, "界兽把遭遇递给了战斗层");
    const said = calls.filter((c) => c.fn === "log" && /浅滩|不收费/.test(c.m));
    assert.strictEqual(said.length, 1, `贴了四十帧，它开口 ${said.length} 次：环境音不该是弹幕`);
    /* ② 它更近也不能顶掉别人那一帧：接触仲裁一帧只结一件，界兽整个让路 */
    const chest = S.ents.find((e) => e.kind === "chest");
    const S2 = rebuild("ox", 0);
    const duck2 = S2.ents.find((e) => e.kind === "beast" && e.guide);
    const chest2 = S2.ents.find((e) => e.kind === "chest");
    assert.ok(chest2, "这一片没有宝箱，测不了抢帧");
    S2.ents = [duck2, chest2];
    S2.player.x = duck2.x + 4; S2.player.y = duck2.y;      /* 界兽离玩家更近 */
    S2.lockUntil = 0;
    chest2.x = S2.player.x + 18; chest2.y = S2.player.y;   /* 宝箱稍远一点，仍都在触发圈内 */
    frames(2);
    assert.ok(calls.some((c) => c.fn === "log" && /打开宝箱/.test(c.m)), "近处一只不收货的界兽把开宝箱挤掉了");
    assert.ok(!GAME.battleActive, "抢帧那一手还顺手开了战");
});

test("🐾 被堵死的界兽原地跺脚：那一圈按半秒一轮，不许逐帧连发踢满光环缓存", () => {
    const S = rebuild("snake", 0);
    const deer = S.ents.find((e) => e.kind === "beast" && e.flee);
    assert.ok(deer, "巳蛇没有会跑的界兽");
    isolate(S, deer);                                       /* 别的朋友挪远冻住：这一条只量它那一圈 */
    deer.told = true;                                       /* 它的话每界一句，与圈不是同一本账 */
    /* 四邻全砌成石头：beastSteps 交不出落脚格，走的正是「宁可原地跺一脚」那一支 */
    const c = cellOf(deer);
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
        S.map.grid[tileI({ x: c.x + dx, y: c.y + dy })] = T.ROCK;
    });
    S.fx = [];
    const seen = new Set();                                 /* 每一圈带着自己那一帧的 t0，按帧数会漏掉已过期的 */
    for (let f = 0; f < 40; f++) {
        S.player.x = deer.x + 5; S.player.y = deer.y; S.lockUntil = 0;
        frames(1);
        assert.strictEqual(deer.tx, 0, `第 ${f} 帧它领到了目标格：四邻全石头却还在走位，跺脚那一支没被执行`);
        S.fx.forEach((x) => { if (x.color === "#94a3b8") seen.add(x.t0); });
    }
    /* 40 帧 = 640ms：半秒一轮只能发两圈（第 0 帧、第 32 帧）。没有这道闸就是 40 圈，
       同一点上叠十几圈，还把 24 格光环缓存踢满——拾取与地形伤害那些真带信息的圈会被挤掉 */
    assert.strictEqual(seen.size, 2,
        `贴脸四十帧里跺脚发了 ${seen.size} 圈，半秒一轮那道闸只许它发 2 圈`);
});

test("🐾 惊散不许踩进毒里，引路的那一支要真的指着本章那一档的缺口", () => {
    /* ① 致命档那一界：把玩家贴在獐身上追三十帧，它每一步都只能落在不收费的草上 */
    const S = rebuild("snake", 0);
    const deer = S.ents.find((e) => e.kind === "beast" && e.flee);
    assert.ok(deer, "巳蛇没有会跑的界兽");
    const seen = [];
    for (let f = 0; f < 30; f++) {
        S.player.x = deer.x + 5; S.player.y = deer.y;
        S.lockUntil = 0;
        frames(1);
        const c = cellOf(deer), i = tileI(c);
        seen.push(c.x + "," + c.y);
        assert.strictEqual(S.map.grid[i], T.PLANT, `追到第 ${f} 帧它踩到了草外：落脚这句当场改口`);
        assert.ok(!S.terrain.hazard.has(i), `追到第 ${f} 帧它踩进了${S.terrain.kind && S.terrain.kind.label}：宁可在原地跺脚也不许踩毒`);
    }
    assert.ok(new Set(seen).size > 1, "贴脸追了三十帧它一步没挪：惊散这条规矩没接上");
    /* ② 有五道障带的界 × 三片区域：引路那只必须泊在这一岸，而且是这一岸最靠缺口的那几格之一
       （水带量浅滩、岩带量山坳、林带量兽径——`river.ford` 是三档外皮共用的那一个结构）。
       不写死半径——实测 9 片里有 3 片的最近干净草本来就在 10~16 格外（草只长在别处；
       2026-10 地段草团成块后对同一批图重量的数，成块前是 9~13——片数没变，只是团更大后离得也更远），
       写死一个数等于让那三片的引路凭空消失，玩家看到的反而是「有道门却没有引路的」 */
    ["ox", "sheep", "monkey", "chicken", "pig"].forEach((zid) => {
        [0, 1, 2].forEach((cycle) => {
            const st = rebuild(zid, cycle);
            const W = globalThis.GameMapData.MAP_W;
            const d = st.ents.find((e) => e.kind === "beast" && e.guide);
            assert.ok(d, `${zid}#${cycle} 有障带却没有引路的：这一片的一岸连一格干净草都没有？`);
            assert.strictEqual(d.band, globalThis.GameMapData.barrierOf(zid).tile,
                `${zid}#${cycle} 引路的是 ${d.beast}（${d.band} 带），这一界的带是 ${globalThis.GameMapData.barrierOf(zid).tile}`);
            assert.ok(st.map.river, `${zid}#${cycle} 的障带没接进运行时`);
            const c = cellOf(d);
            assert.ok(c.x < st.map.river.x, `${zid}#${cycle} 的${d.label}泊到了对岸：它指的路玩家走不过去`);
            const ford = st.map.river.ford.map((i) => ({ x: i % W, y: Math.floor(i / W) }));
            const fd = (p) => ford.reduce((m, f) => Math.min(m, Math.abs(f.x - p.x) + Math.abs(f.y - p.y)), Infinity);
            const avail = [];
            for (let y = 1; y < globalThis.GameMapData.MAP_H - 1; y++) {
                for (let x = 1; x < W - 1; x++) {
                    const i = y * W + x;
                    if (st.map.grid[i] !== T.PLANT || st.terrain.hazard.has(i)) continue;
                    if (Math.abs(x - st.map.spawn.x) + Math.abs(y - st.map.spawn.y) < 3) continue;
                    if (x >= st.map.river.x) continue;
                    if (st.ents.some((e) => e.kind !== "beast" && Math.floor(e.x / TILE) === x && Math.floor(e.y / TILE) === y)) continue;
                    avail.push(fd({ x, y }));
                }
            }
            avail.sort((a, b) => a - b);
            assert.ok(avail.length, `${zid}#${cycle} 算不出候选池：用例与实现的口径分家了`);
            assert.ok(fd(c) <= avail[Math.min(2, avail.length - 1)],
                `${zid}#${cycle} 的${d.label}离缺口 ${fd(c)} 格，而这一岸最近的三格是 ${avail.slice(0, 3).join("/")} 格：跟着它走的人只会走进别处`);
        });
    });
});

/* ---------- 👀 蹲看 ＋ 🌺 同框（2026-10-07）：两副新对话都得真跑出来才算 ----------
   水片多大一律用这份文件自己的 pondAt／tileI 反算（不复用 gamemap 的 waterBlobs／pondBeside——
   拿实现那张表验实现自己等于没量）。台词里那个数撞不上，玩家就照着一句假话去埂边站三秒。 */
const fs = require("node:fs");
const logLines = () => calls.filter((c) => c.fn === "log").map((c) => c.m);
/* 摆成「人挨着它、站着不动、它也不打算走」：三件事都是引擎认得的合法状态，不是假数据 */
function sitBeside(st, b, tiles) {
    b.nextMove = 1e9; b.tx = 0; b.ty = 0;
    st.player.x = b.x + TILE * (tiles || 2.4);
    st.player.y = b.y;
    st.player.moving = false;
}
/* 🌺 摆成「人站到两只中间」：先在图上找一条能连成直路的可走格，把两只隔 gapTiles 摆在那条线上，
   人落在那条线的中点。这一段是**合成摆位**——量的既是判定尺也是演出机制，不是这两枚脸的家底。
   间距取 5 格：旧尺（两只凑进 4 格）在这一副上根本不会演，而它正好落在蹲看那一圈的两倍之内 */
function standBetween(st, a, b, gapTiles) {
    const MD = globalThis.GameMapData, W = MD.MAP_W;
    let cell = null;
    for (let y = 2; y < MD.MAP_H - 2 && !cell; y++) {
        for (let x = 2; x <= W - gapTiles - 3; x++) {
            let ok = true;
            for (let k = 0; k <= gapTiles; k++) if (!MD.WALKABLE[st.map.grid[y * W + x + k]]) { ok = false; break; }
            if (ok) { cell = { x, y }; break; }
        }
    }
    assert.ok(cell, `这张图找不到一条 ${gapTiles} 格长的可走直路：合成摆位没有落脚处`);
    a.x = cell.x * TILE + TILE / 2; a.y = cell.y * TILE + TILE / 2;
    b.x = a.x + gapTiles * TILE; b.y = a.y;
    [a, b].forEach((e) => { e.nextMove = 1e9; e.tx = 0; e.ty = 0; });
    st.player.x = a.x + gapTiles * TILE / 2; st.player.y = a.y;
    st.player.moving = false; st.lockUntil = 0;
    return cell;
}
/* 把别的朋友按住并挪远：2026-10-08 同框那把尺并到撒点那一把之后，凑近是常态而非例外，
   而这一条要量的是「它自己那一遍家底」，不能让 🌺 那一行混进「一界只报一次」的账里 */
function isolate(st, b) {
    let k = 0;
    st.ents.forEach((e) => {
        if (e.kind !== "beast" || e === b) return;
        e.nextMove = 1e9; e.tx = 0; e.ty = 0;
        e.x = b.x + TILE * (14 + 8 * k); e.y = b.y; k++;
    });
}
/* 这一族在这一界的哪一片区域撒得出、且不躲人：三片都试，撒不出就是红，不许静默跳过 */
function findCalm(zid, fam) {
    for (const cycle of [0, 1, 2]) {
        const st = rebuild(zid, cycle);
        const b = st.ents.find((e) => e.kind === "beast" && !e.flee && globalThis.GameMapData.beastFam(e) === fam);
        if (b) return { st, b, cycle };
    }
    return null;
}
const waterNb = (grid, c) => [[1, 0], [-1, 0], [0, 1], [0, -1]]
    .map((d) => ({ x: c.x + d[0], y: c.y + d[1], w: d.join(",") }))
    .filter((n) => grid[tileI(n)] === T.WATER);

test("👀 蹲看：三族各挑一界站定三秒，它报的那个数与测试自己量出来的撞得上，且一界只报一次", () => {
    const M = globalThis.GameMapData;
    const DIR = { "1,0": "东", "-1,0": "西", "0,1": "南", "0,-1": "北" };
    let ran = 0;
    [["ox", "aquatic"], ["sheep", "shore"], ["tiger", "land"]].forEach(([zid, fam]) => {
        const got = findCalm(zid, fam);
        assert.ok(got, `${zid} 三个片区域里撒不出一只不躲人的 ${fam}：蹲看这一手在这一界没落脚处（户口归名册那条管，但这条不许假绿）`);
        ran++;
        const { st, b } = got;
        sitBeside(st, b);
        isolate(st, b);
        calls.length = 0;
        frames(220, 16);                                  /* 3520ms，稳过那三秒 */
        const said = logLines().filter((m) => m.indexOf(b.emoji) === 0);
        assert.strictEqual(said.length, 1, `${zid} 站了三秒，${b.label} 说了 ${said.length} 句（应为 1）：${said.join(" / ")}`);
        const line = said[0];
        assert.ok(!/[{}]|undefined|NaN/.test(line), `话皮没喂齐、或数算成了 NaN：${line}`);
        const num = Number((line.match(/\d+/) || [])[0]);
        const c = cellOf(b);
        if (fam === "land") {
            const own = [[1, 0], [-1, 0], [0, 1], [0, -1]]
                .filter((d) => st.terrain.hazard.has(tileI({ x: c.x + d[0], y: c.y + d[1] }))).length;
            assert.strictEqual(num, own, `${zid} 的${b.label}报「要收费的 ${num} 处」，测试自己数它四邻是 ${own} 处：跟着它走的人会算错账`);
        } else if (fam === "aquatic") {
            assert.strictEqual(st.map.grid[tileI(c)], T.WATER, `${zid} 的${b.label}是水栖却站在非水格上`);
            assert.strictEqual(num, pondAt(st.map.grid, c).size,
                `${zid} 的${b.label}报这片水连通 ${num} 格，测试自己 BFS 是 ${pondAt(st.map.grid, c).size} 格：那句「够不够养鱼」就成了假话`);
            /* 「脚下水深」是真数第二个：坐的是脚下那一格的账，不是全片的最大值（鱼会游，报最大就是虚报） */
            const nums = [...line.matchAll(/\d+/g)].map(Number);
            assert.ok(nums.length >= 2, `${zid} 的${b.label}说要报水深，嘴里却只数得出一个数：${line}`);
            assert.strictEqual(nums[1], depthAll(st.map.grid)[tileI(c)],
                `${zid} 的${b.label}报「脚下水深 ${nums[1]} 格」，测试在它站的这格量出来是 ${depthAll(st.map.grid)[tileI(c)]} 格：「水越深它游得越慢」还欠兑现`);
        } else {
            const nb = waterNb(st.map.grid, c);
            assert.ok(nb.length >= 1, `${zid} 的${b.label}（shore）四邻没有水：它站错了族`);
            /* 一格草同时挨着两片水分属两片是合法的：实现报的是这几片的并集，测试就按并集算 */
            const blobs = [];
            nb.forEach((n) => { const i = tileI(n); if (!blobs.some((bb) => bb.cells.has(i))) blobs.push(pondAt(st.map.grid, n)); });
            const size = blobs.reduce((s, bb) => s + bb.size, 0);
            assert.strictEqual(num, size, `${zid} 的${b.label}报那一片连得上 ${num} 格，测试自己按挨着的水格算出来是 ${size} 格`);
            const words = nb.map((n) => DIR[n.w]);
            assert.ok(words.some((wd) => line.includes(wd)),
                `${zid} 的${b.label}水在 ${words.join("、")} 那一边，那句却没说往哪一步走：这一步就是它这张脸的全部内容`);
        }
        frames(220, 16);                                  /* 再站三秒：它们是环境音，不是弹幕 */
        assert.strictEqual(logLines().filter((m) => m.indexOf(b.emoji) === 0).length, 1,
            `${zid} 的${b.label}把同一句家底说了两遍`);
    });
    assert.strictEqual(ran, 3, "三族里有用例一条都没跑成：上面每条都 assert 过，这一行只兜「整批空转」");
});

test("👀 蹲看的门槛：离得远不报、开战中不报，会让开的那只没这份差事，一站定才轮到它说", () => {
    const got = findCalm("ox", "aquatic");
    assert.ok(got, "丑牛三个片区域都撒不出一条不躲人的水栖：这一条没有对象");
    const { st, b } = got;
    sitBeside(st, b, 12);                                 /* 十二格：看得见，够不着 */
    calls.length = 0;
    frames(220, 16);
    assert.strictEqual(logLines().filter((m) => m.indexOf(b.emoji) === 0).length, 0,
        "隔着十二格它也报了家底：那一屏谁都能听见，界兽就成了广播");
    GAME.battleActive = true;
    sitBeside(st, b);
    frames(220, 16);
    GAME.battleActive = false;
    assert.strictEqual(logLines().filter((m) => m.indexOf(b.emoji) === 0).length, 0,
        "开战中它还在报家底：日志那一栏这时候是战斗的");
    sitBeside(st, b);
    frames(220, 16);
    assert.ok(logLines().some((m) => m.indexOf(b.emoji) === 0 && /\d/.test(m)),
        "前两关都按住了，站定三秒却一句都没有：门槛把这一手整个关死了");

    /* 会让开的那只没这份差事（作者拍的那句话写的就是「不躲人的界兽」）：它下一帧就要换格子，
       报出来的是"上一格的家底"——说到一半改口的信号比没有信号更坏，与 beastSteps 宁可原地跺脚同一条尺。
       午马现读两只都会躲人（🦔 草窠里的刺猬／🦀 水洼边的石蟹），挑哪一只都一样 */
    let flt = null;
    [0, 1, 2].forEach((cy) => {
        if (flt) return;
        const s2 = rebuild("horse", cy);
        const f2 = s2.ents.find((e) => e.kind === "beast" && e.flee === true);
        if (f2) flt = { st: s2, b: f2 };
    });
    assert.ok(flt, "午马三片区域里连一只会让开的兽都撒不出：这一条没有对象（那条「每一界至少一只会让开的」的账也一起塌了）");
    sitBeside(flt.st, flt.b);                                /* 2.4 格：看得着它，却还够不到惊散那一圈 */
    calls.length = 0;
    frames(220, 16);
    assert.strictEqual(logLines().filter((m) => m.indexOf(flt.b.emoji) === 0).length, 0,
        `会让开的那只（${flt.b.label}）也报了家底：它报的是自己下一帧就要离开的那一格`);
});

/* ---------- 🐾 跟一段路（2026-10-21，候选三）：蹲看之后，引路那一只愿意陪你走一段 ----------
   这一组要一条够长的干净草路（人得走出十来格）。真实地形凑不出：五张引路图 × 3 片里最长的一条
   干净草直路只有 8 格，12 格的地方哪里都没有（2026-10-21 逐片实测）。所以这里**合成一条 16 格的
   干净草走廊**：只改这一行的 grid 与 hazard，别处一格不碰，声明在此。每帧仍从 st.map.grid 与
   st.terrain.hazard 现读，量的仍是「它只踩干净草」这条规矩本身；真地形那条账归上面
   12 章 × 3 片的落地用例。两端各留 6 格，给 2 格视野那条尺留出「三格外是黑的」的对照。 */
function startGuideFollow() {
    let st = null, b = null;
    for (const cycle of [0, 1, 2]) {
        const s = rebuild("ox", cycle);
        const cand = s.ents.find((e) => e.kind === "beast" && e.guide);
        if (cand) { st = s; b = cand; break; }
    }
    assert.ok(st, "丑牛三片区域一只引路野鹜都没有：这一组用例没有对象，别静默跳过");
    const M = globalThis.GameMapData, W = M.MAP_W, H = M.MAP_H;
    const y = Math.max(3, Math.min(H - 4, Math.floor(H / 2)));
    const x0 = 6, need = 16;
    assert.ok(x0 + need <= W - 6, `丑牛这张图只有 ${W} 格宽：合成不出两端留白的 ${need} 格走廊`);
    for (let k = 0; k < need; k++) {
        const i = y * W + x0 + k;
        st.map.grid[i] = T.PLANT;
        st.terrain.hazard.delete(i);
    }
    const at = (k) => ({ x: (x0 + k) * TILE + TILE / 2, y: y * TILE + TILE / 2 });
    const bp = at(1), pp = at(3);
    /* 兽摆在第 1 格、人摆在第 3 格（2.0 格：惊散半径之外、蹲看半径之内）：
       读条与起步走的是真引擎，不是直接写 following 的假状态 */
    b.x = bp.x; b.y = bp.y; b.tx = 0; b.ty = 0; b.nextMove = 1e9;
    st.ents = [b];                           /* 别的朋友不参与这一组：同框／惊散会把日志搅混 */
    st.player.x = pp.x; st.player.y = pp.y; st.player.moving = false; st.lockUntil = 0;
    calls.length = 0;
    frames(220, 16);                         /* 3520ms：稳过那三秒 */
    assert.ok(b.following, "蹲看读完了，引路那只却没跟上：跟一段路没有起步");
    return { st, b, at };
}

test("🐾 跟一段路：蹲看三秒它就起步，玩家沿干净草走它就跟着走，一路只踩不收费的草、不进战斗", () => {
    const { st, b, at } = startGuideFollow();
    const said = logLines();
    assert.ok(b.scouted, "三秒读完了它却没有 scouted：下一次还能再蹲一遍");
    assert.ok(b.followLeft >= 60 && b.followLeft <= 80,
        `跟的步数写成 ${b.followLeft}，不在 60~80：候选说的是一段路，不是永久宠物`);
    assert.ok(said.some((m) => m.indexOf(b.emoji) === 0 && m.includes("浅滩")),
        "起步前没把引路那句留在日志里：它一跟走，缺口那一侧就没人守着了");
    assert.ok(said.some((m) => m.includes("跟着你走")), "起步那句没出声：玩家不知道它跟上了");
    assert.ok(!said.some((m) => m.includes("让开了")),
        "它一边跟着走一边说「让开了」：跟随那一支没有压住惊散那句");
    const start = cellOf(b);
    let moved = 0;
    for (let k = 4; k <= 11; k++) {
        const p = at(k);
        st.player.x = p.x; st.player.y = p.y; st.player.moving = false;
        for (let f = 0; f < 20; f++) {
            frames(1, 16);
            const c = cellOf(b), i = tileI(c);
            assert.strictEqual(st.map.grid[i], T.PLANT, `玩家走到第 ${k} 格时它踩到了草外：跟随把「只踩草」这条规矩走丢了`);
            assert.ok(!st.terrain.hazard.has(i), `玩家走到第 ${k} 格时它踩进了收费格：跟着它走的人会以为那一步不要钱`);
            moved = Math.max(moved, Math.abs(c.x - start.x) + Math.abs(c.y - start.y));
        }
        assert.ok(b.following, `玩家才走了 ${k - 3} 格，它就不跟了：60~80 那一段没接上`);
    }
    assert.ok(moved >= 3, `玩家沿干净草走了八格，它只挪了 ${moved} 格：跟随没有真的走起来`);
    assert.ok(!GAME.battleActive, "跟着走竟然开战了：它不参战这条底线破了");
});

test("🐾 跟一段路走到边上就停：毒／水／石都不过去，停住等不重复念，拉远到勒绳之外才散", () => {
    const { st, b, at } = startGuideFollow();
    const c = cellOf(b);
    const NB = [[1, 0], [-1, 0], [0, 1], [0, -1]]
        .map(([dx, dy]) => ({ i: tileI({ x: c.x + dx, y: c.y + dy }) }));
    const saved = NB.map((n) => st.map.grid[n.i]);
    try {
        NB.forEach((n) => { st.map.grid[n.i] = T.ROCK; });
        calls.length = 0;
        const p = at(9);
        st.player.x = p.x; st.player.y = p.y; st.player.moving = false;
        frames(12, 16);
        assert.ok(b.following, "只是走到石边，它就不跟了：停住等这一档没接上");
        const edge = () => logLines().filter((m) => m.indexOf(b.emoji) === 0 && m.includes("再往前一步"));
        assert.strictEqual(edge().length, 1,
            `走到石边它念了 ${edge().length} 次「再往前一步」：停住那一句要么没出、要么成了弹幕`);
        assert.ok(edge()[0].includes("石"),
            `四邻全是石头，它却说「${edge()[0]}」：边上的材质报错了`);
        const p2 = at(10);
        st.player.x = p2.x; st.player.y = p2.y;
        frames(12, 16);
        assert.strictEqual(edge().length, 1, "沿着石边挪一格，它就把同一句又念一遍：edge 成了逐格弹幕");
        const M = globalThis.GameMapData;
        const far = c.x + 20 < M.MAP_W - 2 ? c.x + 20 : c.x - 20;
        st.player.x = far * TILE + TILE / 2;
        frames(3, 16);
        assert.ok(!b.following, "拉开二十格它还在跟：BEAST_FOLLOW_LEASH 那道闸没接上");
        assert.ok(logLines().some((m) => m.indexOf(b.emoji) === 0 && m.includes("看不见你")),
            "跟丢那一句没出声：玩家不知道这一段到此为止");
    } finally {
        NB.forEach((n, k) => { st.map.grid[n.i] = saved[k]; });
    }
});

test("🐾 跟着的那一只自带 2 格视野：只照它脚下那一圈，不借玩家的灯；走满那一段就自己收脚", () => {
    const { st, b, at } = startGuideFollow();
    const zst = GAME.mapState[st.zid];
    const oldLamp = zst.inv.lamp;
    GameMap.setFogEnabled(true);
    try {
        zst.inv.lamp = 0;                    /* 玩家无灯：此刻只剩脚下十字，兽那 2 格圈不会被灯混进来 */
        const p = at(9);                     /* 离兽 8 格：它的 2 格圈与玩家那一圈不会重叠 */
        st.player.x = p.x; st.player.y = p.y; st.player.moving = false;
        st.fog.fill(0); st.fov.fill(0);
        frames(1, 16);
        const c = cellOf(b), i = tileI(c);
        assert.strictEqual(st.fov[i], 1, "跟着走的那一只脚下没被照亮：它的视野没接进当前可见层");
        assert.strictEqual(st.fog[i], 1, "跟着走的那一只脚下没写进记忆层：它照过的路一离开又黑了");
        assert.strictEqual(st.fov[tileI({ x: c.x + 2, y: c.y })], 1, "它脚下两格内没有照亮：2 格视野被量成了 1 格");
        assert.strictEqual(st.fov[tileI({ x: c.x + 3, y: c.y })], 0, "它把三格远的地方也照亮了：2 格视野不是 2 格");
        assert.strictEqual(st.fov[tileI({ x: c.x + 4, y: c.y })], 0, "它借了玩家的灯：玩家此刻只有脚下一圈");
        /* 走满：把这一段的账缩短到两格，玩家朝它走两步，done 那一句要报真步数 */
        b.followSpan = 2; b.followLeft = 2;
        calls.length = 0;
        [8, 7].forEach((k) => {
            const q = at(k);
            st.player.x = q.x; st.player.y = q.y; st.player.moving = false;
            frames(8, 16);
        });
        assert.ok(!b.following, "两步走完了它还在跟：60~80 那一段的收尾没接上");
        const done = logLines().filter((m) => m.indexOf(b.emoji) === 0 && m.includes("陪你走"));
        assert.strictEqual(done.length, 1, `走满那一段它念了 ${done.length} 次收脚：应当只有一句`);
        assert.ok(done[0].includes("2格"), `收脚那句报的不是真走数：${done[0]}`);
    } finally {
        zst.inv.lamp = oldLamp;
        GameMap.setFogEnabled(false);
    }
});

test("🐾 跟一段路不进档：save.js 一个字段都不认，重建本章跟随旗标全散", () => {
    const save = fs.readFileSync(path.join(__dirname, "../js/save.js"), "utf8");
    ["following", "followLeft", "followSpan", "followTile", "followHeld", "rested"].forEach((f) =>
        assert.ok(!new RegExp("\\b" + f + "\\b").test(save),
            `存档层开始认 ${f} 了：跟随是本次建图的事，出界、F5 都该散`));
    const { b } = startGuideFollow();
    assert.ok(b.following, "起步那一手没跑成：下面「重建即散」量不到东西");
    const S2 = rebuild("ox", 0);
    S2.ents.filter((e) => e.kind === "beast").forEach((e) => {
        assert.ok(!e.following, `${e.label} 重建后还带着 following：F5 散不掉`);
        ["followLeft", "followSpan", "followTile", "followHeld", "rested"].forEach((k) =>
            assert.ok(e[k] == null, `${e.label} 重建后还带着 ${k}：跟随是本次建图的事，不该跨重建`));
    });
});

test("🐾 借一步：跟一段路时站到它同一格歇一脚，气力回满、驱瘴续上；一段只给一次，换界重建不再有这一口", () => {
    const { st, b } = startGuideFollow();
    const book = GAME.mapState[st.zid];
    b.nextMove = 1e9; b.tx = 0; b.ty = 0;
    /* 先耗掉两样：气力 7 点、驱瘴钟归零——「有没有结账」一眼分得出，也顺带钉住它没有白占这一口 */
    book.stam = 7;
    st.wardUntil = 0;
    st.player.x = b.x; st.player.y = b.y; st.player.moving = false;
    calls.length = 0;
    frames(2, 16);
    assert.strictEqual(GameMap.stamInfo().left, globalThis.GameMapData.STAM_MAX,
        "站在它同一格没把气力回满：借一步没有结账");
    assert.ok(GameMap.terrainInfo().wardLeft > 14000, "驱瘴钟没续上：歇一脚只兑现了一半");
    const said = logLines().filter((m) => m.includes("歇了一脚"));
    assert.strictEqual(said.length, 1, `歇一脚那句出了 ${said.length} 次：要么没出声、要么成了逐帧弹幕`);
    assert.ok(said[0].includes("气力回满") && said[0].includes("驱瘴"), `歇一脚那句没说清结了哪两笔账：${said[0]}`);
    assert.strictEqual(b.rested, true, "歇过之后实体上没有 rested 闩：站在脚边会每帧续香");
    /* 同一段路里只给一次：再放掉一次气力、站回同一格，一样都不续 */
    book.stam = 7;
    st.wardUntil = 0;
    frames(3, 16);
    assert.strictEqual(GameMap.stamInfo().left, 7, "同一段路里又回了一次气：这一段唯一的那一口被反复兑现");
    assert.ok(GameMap.terrainInfo().wardLeft < 1000, "同一段路里驱瘴又续上了：一次歇脚成了香炉");
    assert.strictEqual(logLines().filter((m) => m.includes("歇了一脚")).length, 1, "拒绝路径又念了一遍歇脚");
    /* 换一界再踩同一格：跟随旗标与歇过的那一闩都散了，这一口不再有 */
    const S2 = rebuild("ox", 0);
    GAME.mapState.ox.stam = 7;
    calls.length = 0;
    S2.player.x = b.x; S2.player.y = b.y; S2.player.moving = false;
    frames(3, 16);
    assert.strictEqual(GameMap.stamInfo().left, 7, "换一界踩同一格又回了气：歇脚跟着坐标跨了界");
    assert.ok(GameMap.terrainInfo().wardLeft < 1000, "换一界踩同一格又续了驱瘴：这一口不该有坐标记忆");
    assert.strictEqual(logLines().filter((m) => m.includes("歇了一脚")).length, 0, "换一界踩同一格又念了一遍歇脚");
});

test("🐾 只有引路那一族会被请动：会报家底的非引路兽蹲完三秒仍站在原地，跟随旗标一个都不长", () => {
    let got = null;
    ["ox", "sheep", "monkey", "chicken", "pig"].forEach((zid) => {
        if (got) return;
        for (const cycle of [0, 1, 2]) {
            const st = rebuild(zid, cycle);
            const b = st.ents.find((e) => e.kind === "beast" && !e.flee && !e.guide);
            if (!b) continue;
            isolate(st, b);
            sitBeside(st, b);
            calls.length = 0;
            frames(220, 16);
            got = { st, b, zid, cycle, said: logLines() };
            break;
        }
    });
    assert.ok(got, "十二界 × 三片里找不出一只不躲人、也不引路的界兽：这条反护栏没有对象");
    const { b, zid, cycle, said } = got;
    assert.ok(b.scouted, `${zid}#${cycle} 的 ${b.label} 蹲完三秒却没报家底：它走的是蹲看那一站，先得站得住`);
    assert.ok(!b.following, `${b.label} 不是引路那一族，蹲完却跟上来了：界兽从环境音变成了宠物`);
    ["followLeft", "followSpan", "followTile", "followHeld", "rested"].forEach((k) =>
        assert.ok(b[k] == null, `${b.label} 不是引路那一族，却长了 ${k}：跟随只该长在引路那一支上`));
    assert.ok(!said.some((m) => m.includes("跟着你走")), `${b.label} 不是引路那一族，日志里却出现了起步那句`);
});

test("🌺 同框小生态：站到两只中间演一段、每对一界只演一次、人不在那条线上不演，而且演完谁也没挪窝", () => {
    const M = globalThis.GameMapData;
    const st = rebuild("chicken", 0);                     /* 酉鸡：🐠 潭鲈（水里）＋🦀 石蟹（水边）＋🦆（草上引路） */
    const bs = st.ents.filter((e) => e.kind === "beast");
    const fams = bs.map((e) => M.beastFam(e));
    const k = fams.findIndex((f) => f !== fams[0]);
    assert.ok(k > 0, `酉鸡#0 只撒出一种族（${fams.join("/")}）：两族凑不出同框，这一条没有对象`);
    const a = bs[0], b = bs[k];
    /* 只留这一对在场：真落点上还挤着别的偶遇（2026-10-15 名言聚类之后更挤），那归 96 片那条扫描用例管；
       这一条验的是演出机制本身——一段只演一次、不改坐标、玩家不在场不演，别让第三对掺进 ecoDone */
    bs.forEach((e) => { if (e !== a && e !== b) { e.x = -1e5; e.y = -1e5; } });
    /* 2026-10-21 改口径：判定尺量的是人站的哪一格，所以这一副摆位是**旧尺判不出、新尺判得出**的那一副
       （两只隔 5 格 > 撒点那把 4 格）。合成摆位：落点、族籍、地形都与人挪开，只留这条直路 */
    standBetween(st, a, b, 5);
    const face = (e) => e.emoji + " " + e.label;
    const pair = M.beastFam(a) < M.beastFam(b) ? [a, b] : [b, a];
    const exp = M.ecoLine(M.beastFam(a), M.beastFam(b), { a: face(pair[0]), b: face(pair[1]) });
    assert.ok(exp, `族对 ${M.beastFam(a)}+${M.beastFam(b)} 没有话皮：三行小表漏了一行`);
    const ax = a.x, bx = b.x;
    calls.length = 0;
    frames(3);
    assert.strictEqual(logLines().filter((m) => m === exp.line).length, 1,
        `站到中间了该演那一段，实际演了 ${logLines().filter((m) => m === exp.line).length} 段：${logLines().join(" / ") || "一句都没有"}`);
    assert.strictEqual(Object.keys(st.map.ecoDone).length, 1, "站到中间就记了两笔账");
    assert.strictEqual(a.x, ax, "同框那一段改了它的坐标：演出冒充了走位");
    assert.strictEqual(b.x, bx, "同框那一段改了它的坐标：演出冒充了走位");
    assert.deepStrictEqual([a.tx, a.ty, b.tx, b.ty], [0, 0, 0, 0], "演完它俩被塞了目标格：挪不挪该由 beastSteps 说了算");
    st.player.x = a.x + TILE * 9; st.player.y = a.y; frames(20, 16);
    st.player.x = a.x + TILE * 2.5; st.player.y = a.y; frames(20, 16);
    assert.strictEqual(logLines().filter((m) => m === exp.line).length, 1, "走开再站回中间，同一段演了两遍：它们是环境音，不是弹幕");
    const st2 = rebuild("chicken", 1);
    const bs2 = st2.ents.filter((e) => e.kind === "beast");
    const f2 = bs2.map((e) => M.beastFam(e));
    const j2 = f2.findIndex((f) => f !== f2[0]);
    if (j2 > 0) {
        const p1 = bs2[0], p2 = bs2[j2];
        /* 同上：只留这一对——玩家三十格外那句"对着空地图自说自话"量的就是这一对的站位 */
        bs2.forEach((e) => { if (e !== p1 && e !== p2) { e.x = -1e5; e.y = -1e5; } });
        standBetween(st2, p1, p2, 5);
        st2.player.x = p1.x + TILE * 30; st2.player.y = p1.y; st2.player.moving = false;
        calls.length = 0;
        frames(3);
        assert.strictEqual(calls.filter((c) => c.fn === "log").length, 0,
            "玩家在三十格开外，这一对还是演了一段：对着空地图自说自话");
    }
});

/* 🌺 判定尺搬到玩家身上那一条的正面证据：旧尺会演的那一副（两只挨成一坨、人站在线旁边）现在不许演。
   这一副不是随便挑的——它就是 2026-10-21 之前那种「路过就看见」的形状：两只凑进撒点那把尺、人在旁边遛弯。 */
test("🌺 同框不许再是路过彩蛋：两只挨成一坨、人站在线旁边，一句都不演", () => {
    const M = globalThis.GameMapData;
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const watch = +/const BEAST_WATCH_R = ([\d.]+);/.exec(src)[1];
    const slack = +/const BEAST_ECO_SLACK = ([\d.]+);/.exec(src)[1];
    const spook = +/const BEAST_SPOOK = ([\d.]+);/.exec(src)[1];
    const st = rebuild("chicken", 0);
    const bs = st.ents.filter((e) => e.kind === "beast");
    const fams = bs.map((e) => M.beastFam(e));
    const k = fams.findIndex((f) => f !== fams[0]);
    assert.ok(k > 0, `酉鸡#0 只撒出一种族：这一条没有对象`);
    const a = bs[0], b = bs[k];
    bs.forEach((e) => { if (e !== a && e !== b) { e.x = -1e5; e.y = -1e5; } });
    standBetween(st, a, b, 1);                             /* 一格之隔：旧尺（凑进 4 格）在这一副上是点头的 */
    const face = (e) => e.emoji + " " + e.label;
    const pair = M.beastFam(a) < M.beastFam(b) ? [a, b] : [b, a];
    const exp = M.ecoLine(M.beastFam(a), M.beastFam(b), { a: face(pair[0]), b: face(pair[1]) });
    assert.ok(exp, "族对没有话皮：这一条要找的是「有话皮却不该演」，没话皮就成了空转");
    /* 人挪到线旁边那一格：两只各在蹲看那一圈内（旧尺的中点可见闸也过），但不在那条连线附近 */
    const W = M.MAP_W;
    let side = null;
    for (let dy = -3; dy <= 3 && !side; dy++) {
        for (let dx = -2; dx <= 2 && !side; dx++) {
            const gx = Math.floor(a.x / TILE) + dx, gy = Math.floor(a.y / TILE) + dy;
            if (gx < 0 || gy < 0 || gx >= W || gy >= M.MAP_H) continue;
            if (!M.WALKABLE[st.map.grid[gy * W + gx]]) continue;
            const px = gx * TILE + TILE / 2, py = gy * TILE + TILE / 2;
            const da = Math.hypot(px - a.x, py - a.y) / TILE, db = Math.hypot(px - b.x, py - b.y) / TILE;
            if (da > watch || db > watch) continue;                       /* 仍要「够得着两只」，否则量的是半径不是共线 */
            if (da + db <= Math.hypot(a.x - b.x, a.y - b.y) / TILE + slack) continue;   /* 排除真在中间的站位 */
            if (da < spook + 0.3 || db < spook + 0.3) continue;              /* 别挨到把两只惊散：那一步会自己把判定拆了 */
            side = [px, py];
        }
    }
    assert.ok(side, "找不到一格「两只都够得着、却不在它们连线上」的落脚处：这一条没有对象（站位尺与惊散尺大概挨得太近）");
    st.player.x = side[0]; st.player.y = side[1]; st.player.moving = false; st.lockUntil = 0;
    calls.length = 0;
    frames(3);
    assert.strictEqual(logLines().filter((m) => m === exp.line).length, 0,
        "两只挨成一坨、人站在线旁边就演了一段：判定又搬回两只身上了，同框重新变回路过彩蛋");
    assert.strictEqual(Object.keys(st.map.ecoDone).length, 0, "没演也把这一对记进了 ecoDone：玩家真站到中间时那句就永远不来了");
});

/* 🌺 半径闸的两半（站到中间 = 在中间 + 两边都够得着）：两只隔 8 格时，人站在它们之间那条线上
   有两处站位「一头出圈、另一头仍在圈内」——共线判据在两处都完全点头，拦得住的只有 `da`／`db` ≤ BEAST_WATCH_R
   那两条各管一头。两边各测一次：拆掉任意一条半径闸，对应的那一处站位就会演起来 */
test("🌺 站到中间也得两头都够得着：线上两头各有一处出一圈，都不许演", () => {
    const M = globalThis.GameMapData;
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const watch = +/const BEAST_WATCH_R = ([\d.]+);/.exec(src)[1];
    const st = rebuild("chicken", 0);
    const bs = st.ents.filter((e) => e.kind === "beast");
    const fams = bs.map((e) => M.beastFam(e));
    const k = fams.findIndex((f) => f !== fams[0]);
    assert.ok(k > 0, `酉鸡#0 只撒出一种族：这一条没有对象`);
    const a = bs[0], b = bs[k];
    bs.forEach((e) => { if (e !== a && e !== b) { e.x = -1e5; e.y = -1e5; } });
    const gap = 8, far = Math.round(watch) + 2, near = gap - far;
    assert.ok(far > watch && near <= watch && near > +/const BEAST_SPOOK = ([\d.]+);/.exec(src)[1],
        `夹具的这两处站位咬不住半径闸：far=${far} near=${near} 尺=${watch}`);
    standBetween(st, a, b, gap);
    const face = (e) => e.emoji + " " + e.label;
    const pair = M.beastFam(a) < M.beastFam(b) ? [a, b] : [b, a];
    const exp = M.ecoLine(M.beastFam(a), M.beastFam(b), { a: face(pair[0]), b: face(pair[1]) });
    assert.ok(exp, "族对没有话皮：这一条要找的是「共线却不该演」，没话皮就成了空转");
    [[far, near, "离 🐈 那一头出圈"], [near, far, "离另一头出圈"]].forEach(([daWant, dbWant, what]) => {
        st.player.x = a.x + daWant * TILE; st.player.y = a.y;
        st.player.moving = false; st.lockUntil = 0;
        const da = Math.abs(st.player.x - a.x) / TILE, db = Math.abs(st.player.x - b.x) / TILE;
        assert.ok(Math.abs(da - daWant) < 1e-9 && Math.abs(db - dbWant) < 1e-9, `夹具站位漂了：da=${da} db=${db}`);
        assert.ok(Math.abs(Math.hypot(a.x - b.x, a.y - b.y) / TILE - (da + db)) < 1e-9, "夹具没落在连线上：这一条量的就不是共线了");
        calls.length = 0;
        frames(3);
        assert.strictEqual(logLines().filter((m) => m === exp.line).length, 0,
            `${what}（da=${da}／db=${db}，尺=${watch}）还演了一段：那一边半径闸被拆了，判定只剩共线`);
        assert.strictEqual(Object.keys(st.map.ecoDone).length, 0, `${what}却没演也把这一对记进了 ecoDone：真站到中间时那句永远补不回来`);
    });
});

test("👀🌺 接线与户口：两副新话挂在逐帧那一趟里，用的仍是「人没动」那把尺，一个字都不进存档", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const at = src.indexOf("function moveBeasts");
    assert.ok(at > 0, "找不到 moveBeasts：界兽逐帧那一趟改名了，下面的接线断言全成空话");
    const end = src.indexOf("/* ---------- 👀 蹲看", at);
    assert.ok(end > at, "找不到蹲看那一块的块首：moveBeasts 的函数体切不出来");
    const body = src.slice(at, end);
    assert.ok(/watchBeast\(e, near, dt\);/.test(body), "蹲看没挂在逐帧那一趟里：三秒永远攒不出来");
    assert.ok(/ecoScene\(\);/.test(body), "同框没挂在 moveBeasts 末尾：两族凑近了没人演");
    const watch = src.slice(src.indexOf("function watchBeast"), src.indexOf("function ecoScene"));
    assert.ok(/S\.player\.moving/.test(watch), "蹲看不认「人没动」这一把尺：那就等于又开了一个输入通道");
    assert.ok(!/GAME\.keys|addEventListener|keydown/.test(watch), "蹲看自己开了一条输入：与 🎣 同一把尺这句话就没了");
    /* 开战中那一闸在真机上是**两道**：整条更新链先被 inputBlocked() 停掉（gamemap.js:1325），蹲看自己再认一次。
       上面那条门槛用例只量得到前一道（拆掉后一道是等价变异、照样绿），所以这一条换成源码尺来钉 */
    assert.ok(/GAME\.battleActive/.test(watch),
        "蹲看自己没留战中那一道闸：整条链现在只靠 inputBlocked 停，以后谁从别的入口调 moveBeasts 它就当场报家底");
    assert.ok(/e\.flee/.test(watch),
        "蹲看那道闸不认「不躲人」这一条：会让开的那只也会报家底，而它报的是自己下一帧就要离开的那一格");
    assert.ok(!/\.tx\s*=|\.ty\s*=/.test(src.slice(src.indexOf("function ecoScene"), src.indexOf("/* 每只一界只开口一次"))),
        "同框那一段动了目标格：玩家照着这段演出准备的那一步就落空了");
    const save = fs.readFileSync(path.join(__dirname, "../js/save.js"), "utf8");
    ["scouted", "watchMs", "ecoDone"].forEach((f) => assert.ok(!new RegExp("\\b" + f + "\\b").test(save),
        `存档层开始认 ${f} 了：界兽不入存档正是它那句「此刻在不在没人记账」的可信度`));
});

/* ---------- ✊ 猜拳那两枚旗标＋🐢🐟🐸 那三族那一手（🐢 2026-10-07，🐟 2026-10-20 族级上桌）：闸门／让路／旗标／彩头全部真跑到红 ----------
   随机只许落在"要不要赌、赌赢了怎样"这一层，战斗里的伤害一分都不许被它碰。所以护栏全钉在地图层：
   gambleGate 那七枚旗标、checkContacts 的让路跳过、markGambled／markGambledAway 的落法、
   layBeasts 算出来的 shoreSeats／grassSeats／fishPonds（三句赢的话各报这三个数），
   以及那两枚旗标与彩头一样不许进存档。
   变异刀：D:\\tmp\\_mutate_gamble_map.cjs（每条拆掉一道防线，跑一遍确认对应那条真变红，再按原字节复原）。 */

/* 第二把尺：与 layBeasts 的候选池同口径独立重数——可走∧草∧不在毒账∧没烧成灰∧离出生点≥3∧
   没被"摆兽之前就在场上的实体"占掉；needWater 那一层就是"一步就是水"，🐢 与 🐸 报的是同一批候选的两个数。
   逐格现算，不碰实现里那张表。
   注意：这里重建的是全新本界（无 st.roam / st.bonus），所以场上带 roam 的只可能是 layBeasts 之后
   补刷／守门／押解那几支——它们不在 clean 的占位账里，故这里一并剔掉，才与 shoreSeats 数得同一批格。 */
function cleanSeatsRuler(S, needWater) {
    const M = globalThis.GameMapData, grid = S.map.grid, W = M.MAP_W, H = M.MAP_H, sp = S.map.spawn;
    const hazard = S.terrain.hazard;
    const burned = new Set(((GAME.mapState[S.map.zid] || {}).burned) || []);
    const occ = new Set(S.ents
        .filter((e) => e.kind !== "beast" && !e.roam && !e.doorGuard && !e.exiledKing)
        .map((e) => Math.floor(e.x / M.TILE) + "," + Math.floor(e.y / M.TILE)));
    const nearWater = (x, y) => [[1, 0], [-1, 0], [0, 1], [0, -1]]
        .some(([dx, dy]) => grid[M.idx(x + dx, y + dy)] === M.T.WATER);
    let n = 0;
    for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
            const i = M.idx(x, y);
            if (!M.canWalk(grid, x, y) || grid[i] !== M.T.PLANT) continue;
            if (hazard.has(i) || burned.has(i)) continue;
            if (Math.abs(x - sp.x) + Math.abs(y - sp.y) < 3) continue;
            if (occ.has(x + "," + y)) continue;
            if (needWater && !nearWater(x, y)) continue;
            n++;
        }
    }
    return n;
}
function shoreSeatsRuler(S) { return cleanSeatsRuler(S, true); }
function grassSeatsRuler(S) { return cleanSeatsRuler(S, false); }

test("✊ gambleGate 的闸门逐条真跑：干净的敌人开门，七枚旗标与查无此点各关掉一道", () => {
    GameMap.show();
    const S = GameMap.state;
    const foe = S.ents.find((e) => e.kind === "enemy" && e.tier === "normal");
    assert.ok(foe, "地图里找不到一只普通敌人：闸门这条没有对象");
    assert.strictEqual(GameMap.gambleGate(foe.id), true, "干净的敌人本该可以赌一手，闸门却关着");
    ["gambled", "yielded", "locked", "revenge", "revengeHost", "doorGuard", "exiledKing"].forEach((flag) => {
        foe[flag] = 1;
        assert.strictEqual(GameMap.gambleGate(foe.id), false, `${flag} 这枚旗标没能关掉闸门：那一支的结算会被这段赌局插进来`);
        delete foe[flag];
        assert.strictEqual(GameMap.gambleGate(foe.id), true, `撤掉 ${flag} 后闸门该重新打开：说明某枚旗标被顺手焊死了`);
    });
    assert.strictEqual(GameMap.gambleGate("no_such_entity_id"), false, "查无此点却给了通行的闸门");
});

test("✊ 让路那一手真跑：让开的怪仍站在原地，但踩过去不再开战、也不登记遭遇", () => {
    GameMap.show();
    const S = GameMap.state;
    const foe = S.ents.find((e) => e.kind === "enemy" && e.tier === "normal");
    assert.ok(foe, "地图里找不到一只普通敌人：这一条没有对象");
    /* 对照：这只还没让路，走进去照旧进战斗、点位挂上账 */
    standNextTo(S, foe);
    frames(4);
    const started = calls.filter((c) => c.fn === "startBattleOnMap");
    assert.strictEqual(started.length, 1, "没让路的普通敌人走进去却没开战：对照塌了，让路那条也就没得比");
    assert.strictEqual(started[0].entityId, foe.id, "开战的不是这一只");
    assert.ok(GAME.mapEncounter && S.pending, "开战后遭遇/点位没登记：让路那条的「不登记」就成了无的放矢");
    /* 收干净战斗层那几面旗，回到「站着但已让路」——同一只、同一个位置，只翻 yielded 这一枚 */
    GAME.battleActive = false; GAME.mapEncounter = null; S.pending = null; calls.length = 0;
    foe.yielded = 1;
    standNextTo(S, foe);
    frames(6);
    assert.strictEqual(calls.filter((c) => c.fn === "startBattleOnMap").length, 0,
        "让开的那只仍然拦路开战：它认账这句话当场是假的，玩家从它身上走过要连吃弹窗");
    assert.strictEqual(GAME.mapEncounter, null, "没开战却还登记了遭遇：让路不该在账上留一场不存在的战斗");
    assert.ok(!S.pending, "让开的那只还占了点位账：踩过去不结的战斗不该挂 pending");
    assert.ok(S.ents.some((e) => e.id === foe.id), "让路不该把实体从图上抹掉——出了本界它照旧挡道");
});

test("✊ 旗标语义：markGambled 只落 gambled，markGambledAway 连 yielded 一起落", () => {
    GameMap.show();
    const S = GameMap.state;
    const foes = S.ents.filter((e) => e.kind === "enemy");
    assert.ok(foes.length >= 2, "地图上的敌人不足两只：旗标这条找不到第二枚载体");
    const f1 = foes[0], f2 = foes[1];
    GameMap.markGambled(f1.id);
    assert.strictEqual(f1.gambled, 1, "markGambled 没落下 gambled：这一界这一只会被反复来问");
    assert.ok(!f1.yielded, "markGambled 顺手挂了 yielded：答过一次≠赌赢让路，那是另一回事");
    GameMap.markGambledAway(f2.id);
    assert.strictEqual(f2.gambled, 1, "markGambledAway 没落下 gambled");
    assert.strictEqual(f2.yielded, 1, "markGambledAway 没挂上 yielded：那句「我这就让开」就成了空话");
});

test("✊ shoreSeats 是真值不是装饰：整界生成后等于测试自己按同一把候选尺重数的挨水干净草", () => {
    let ran = 0;
    ZODIAC.forEach((zid) => {
        [0, 1, 2].forEach((cycle) => {
            const S = rebuild(zid, cycle);
            assert.strictEqual(typeof S.map.shoreSeats, "number", `${zid}#${cycle} 根本没算出 shoreSeats：🐢 那一手的彩头没出处`);
            const ruler = shoreSeatsRuler(S);
            assert.strictEqual(S.map.shoreSeats, ruler,
                `${zid}#${cycle} 实现报 ${S.map.shoreSeats} 处，测试自己按候选池重数是 ${ruler} 处：彩头那个数成了装饰`);
            ran++;
        });
    });
    assert.strictEqual(ran, ZODIAC.length * 3, "整批空转：12 界 × 3 片一条都没量到");
});

/* 第二把尺：与 layBeasts 撒水栖用的那一道同一个筛（连通水片 ≥ POND_MIN 且挨着岸）独立重数一遍。
   不复用实现的 waterBlobs——同一台机器自量自等于没量（与 pondAt 同一条口径）；
   门槛那一个数从 gamemap 源码现读，不抄成第二本死账 */
const POND_MIN_RULER = Number(/const POND_MIN = (\d+);/.exec(
    fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8"))[1]);
function fishPondsRuler(S) {
    const M = globalThis.GameMapData, g = S.map.grid, w = M.MAP_W, h = M.MAP_H;
    const seen = new Uint8Array(g.length);
    let n = 0;
    for (let s = 0; s < g.length; s++) {
        if (g[s] !== T.WATER || seen[s]) continue;
        const q = [s]; seen[s] = 1;
        let size = 0, shore = 0;
        while (q.length) {
            const c = q.pop(); size++;
            const cx = c % w, cy = (c - cx) / w;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = cx + dx, ny = cy + dy;
                if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
                const j = ny * w + nx;
                if (g[j] === T.WATER) { if (!seen[j]) { seen[j] = 1; q.push(j); } }
                else if (M.WALKABLE[g[j]]) shore++;
            });
        }
        if (size >= POND_MIN_RULER && shore > 0) n++;
    }
    return n;
}

test("✊ fishPonds 是真值不是装饰：名册里有水栖的那几界等于测试自己按同一个筛重数的活水片，没有的那几界恒为 0", () => {
    const M = globalThis.GameMapData;
    let ran = 0, withAquatic = 0;
    ZODIAC.forEach((zid) => {
        [0, 1, 2].forEach((cycle) => {
            const S = rebuild(zid, cycle);
            assert.strictEqual(typeof S.map.fishPonds, "number", `${zid}#${cycle} 根本没算出 fishPonds：🐟 那一手的彩头没出处`);
            const ruler = fishPondsRuler(S);
            if (M.beastOf(zid).some((k) => k.aquatic)) {
                withAquatic++;
                assert.strictEqual(S.map.fishPonds, ruler,
                    `${zid}#${cycle} 实现报 ${S.map.fishPonds} 片，测试按同一个筛重数是 ${ruler} 片：彩头那个数成了装饰`);
            } else {
                /* 这一界的名册里压根没有水栖，那一个数没人来问——它留 0 是脚手架，不是报给玩家的账。
                   反过来也得钉住：不许出现「数算出来了、场上却一条鱼都撒不出」那种半截上线 */
                assert.strictEqual(S.map.fishPonds, 0,
                    `${zid}#${cycle} 名册里没有水栖却算出了 ${S.map.fishPonds} 片：这一界没人开口报它，多算的那几片是笔没人认领的账`);
                assert.ok(!S.ents.some((e) => e.kind === "beast" && e.aquatic),
                    `${zid}#${cycle} 名册里没有水栖，场上却撒出了一条：撒点与名册对不上，上面那条 0 的判法也塌了`);
            }
            ran++;
        });
    });
    assert.strictEqual(ran, ZODIAC.length * 3, "整批空转：12 界 × 3 片一条都没量到");
    assert.ok(withAquatic >= 3, `只有 ${withAquatic / 3} 界的名册里有水栖：族级上桌的对象几乎不存在，上面那条尺退化成只数 0`);
});

test("✊🐢 渚龟那一手真跑：蹲看报到它，紧接着真的够到 openGamble，赢的那一句报的就是 shoreSeats", () => {
    let got = null;
    for (const cycle of [0, 1, 2, 3, 4, 5, 6, 7]) {
        const st = rebuild("sheep", cycle);
        const t = st.ents.find((e) => e.kind === "beast" && e.beast === "turtle");
        if (t) { got = { st, b: t }; break; }
    }
    assert.ok(got, "未羊八个片区域里撒不出渚龟：这一手在图上没有落脚处（彩头归名册那条管，但这条不许假绿）");
    let captured = null;
    globalThis.openGamble = (req) => { captured = req; return true; };
    try {
        const { st, b } = got;
        sitBeside(st, b);
        calls.length = 0;
        frames(220, 16);                                   /* 3520ms，稳过蹲看那三秒：报到家底→紧接着邀局 */
        assert.ok(captured, "蹲看报到渚龟后没走到邀局那一步：openGamble 一次都没被够到");
        assert.strictEqual(captured.kind, "beast", `邀局请求的 kind 不对：${captured.kind}`);
        assert.strictEqual(captured.bestOf, 3,
            "渚龟那一手没挂上三局两胜：赌局照旧一局定，作者抬的那一档赢面根本没落进弹窗");
        assert.match(captured.stake, /三局两胜/, `赌注那句没写清打几手：${captured.stake}`);
        assert.match(captured.stake, /最多五手/, `封顶那一手得写在赌注里：${captured.stake}`);
        /* ✊ 签名出手（2026-10-23 作者拍「只锁第一手」）：本文件不加载 battle.js，所以这里只量一件事——
           名册上那一式到底递没递到弹窗门口。「当场念给玩家听」那一句由 battle.js 拼，
           量在 codex「弹窗真的摆出来了」与 core「第一手只出声明过的那一式」两条里 */
        assert.strictEqual(captured.tell, "fist", `渚龟的邀局没把第一手那一式递给 battle.js（tell=${captured.tell}）：名册上有签名，赌局却读不到`);
        assert.ok(captured.label.indexOf("🐢") === 0, `开口邀局的不是渚龟：${captured.label}`);
        /* 赢的那一句报的数＝map.shoreSeats。先清掉蹲看那句家底（它报的是脚边那一片水的格数，是另一个数），只留答局之后新增的那句 */
        calls.length = 0;
        captured.onAnswer(1, "rock", "scissors");
        const win = logLines().find((m) => m.indexOf("🐢") === 0);
        assert.ok(win, `答完赢的一手却没有一句 🐢 的话：${JSON.stringify(logLines())}`);
        const num = Number((win.match(/\d+/) || [])[0]);
        assert.strictEqual(num, st.map.shoreSeats,
            `赢的那一句报 ${num} 处，本界 shoreSeats 是 ${st.map.shoreSeats}：玩家照着一句假账去埂边站三秒`);
        /* 整场的记分只跟着真打过多手的那一句走：一局定的那一手不许凭空念一句比分 */
        calls.length = 0;
        captured.onAnswer(1, "fist", "claw", { you: 2, it: 1, hands: 3, verdict: 1, finished: true });
        const scored = logLines().find((m) => m.indexOf("🐢") === 0);
        assert.ok(scored && /三局两胜 2 : 1，共 3 手/.test(scored),
            `打满三手收口却没把比分报给玩家：${scored}`);
        calls.length = 0;
        captured.onAnswer(1, "fist", "claw");
        const bare = logLines().find((m) => m.indexOf("🐢") === 0);
        assert.ok(bare && !/三局两胜/.test(bare), `只打了一手却在账里报比分：${bare}`);
    } finally {
        delete globalThis.openGamble;
    }
});

test("✊🐟 水栖那一手真跑（2026-10-20 族级上桌）：蹲看报到它，紧接着真的够到 openGamble，赢的那一句报的就是 fishPonds", () => {
    const got = findCalm("ox", "aquatic");
    assert.ok(got, "丑牛三个片区域都撒不出一条不躲人的水栖：族那一行在图上没有对象");
    const { st, b } = got;
    assert.strictEqual(globalThis.GameMapData.gamblePrize(b.beast), "fishPonds",
        `${b.label} 问到的彩头字段不是 fishPonds：两级查找的这条路断了，邀局那道闸开不了口`);
    let captured = null;
    globalThis.openGamble = (req) => { captured = req; return true; };
    try {
        sitBeside(st, b);
        isolate(st, b);
        calls.length = 0;
        frames(220, 16);
        assert.ok(logLines().some((m) => m.indexOf(b.emoji) === 0),
            `连蹲看那句家底都没报（${b.label}）：邀局的上游先断了，这一条量的就不是族那一行`);
        assert.ok(captured, "蹲看报到水栖之后没走到邀局那一步：族级上桌在引擎里没落地，openGamble 一次都没被够到");
        assert.strictEqual(captured.kind, "beast", `邀局请求的 kind 不对：${captured.kind}`);
        assert.ok(captured.label.indexOf(b.emoji) === 0, `开口邀局的不是这一尾水栖：${captured.label}`);
        /* ✊ 水栖那一族故意没有签名：它自己那句 ask 写着「你踩不到我这一片，那就只能靠猜」，
           给了必出的第一手，这句话就成了谎话——这一条尺拦的是「顺手把签名摊给每一张脸」 */
        assert.ok(captured.tell == null, `水栖那一手带上了 tell=${captured.tell}：那句「只能靠猜」当场成了假话`);
        /* 赌注里那句「第一只伸出来的必是…」由 battle.js 只在 tell 挂得上盘时才拼，
           这一族递出来的是 null，所以那句根本不会现身——量在 core ⑤ 与 codex 弹窗真摆那两条里 */
        /* 赢的那一句报的数＝map.fishPonds（这一界养得活鱼的水片共几片）。先清掉蹲看那句家底
           （它报的是脚边那一片水的格数，是另一个数），只留答局之后新增的那句 */
        calls.length = 0;
        captured.onAnswer(1, "rock", "scissors");
        const win = logLines().find((m) => m.indexOf(b.emoji) === 0);
        assert.ok(win, `答完赢的一手却没有一句 ${b.emoji} 的话：${JSON.stringify(logLines())}`);
        const num = Number((win.match(/\d+/) || [])[0]);
        assert.strictEqual(num, st.map.fishPonds,
            `赢的那一句报 ${num} 片，本界 fishPonds 是 ${st.map.fishPonds}：玩家照着一句假账去数水洼`);
    } finally {
        delete globalThis.openGamble;
    }
});

test("✊🐟 躲人那一闸对族行同样有效：给水栖那尾换上「会躲」的脾气，报家底可以、邀局不行", () => {
    /* 族那一行是把整族拖上桌的，所以这道闸必须在引擎侧：以后谁给 aquatic 添一枚会躲的脸，
       它连蹲看都走不到，更不该因为「族在名册上」就递出弹窗（2026-10-20 上桌条件放宽换来的唯一新风险） */
    const got = findCalm("ox", "aquatic");
    assert.ok(got, "丑牛三个片区域都撒不出一条不躲人的水栖：这一条没有对象");
    const { st, b } = got;
    b.flee = true;                                          /* 只翻这一枚旗：族行、彩头那些前提都不动，量的就是「躲人」这一道闸 */
    b.scouted = false; b.watchMs = 0;
    let captured = null;
    globalThis.openGamble = (req) => { captured = req; return true; };
    try {
        sitBeside(st, b);
        isolate(st, b);
        calls.length = 0;
        frames(220, 16);
        assert.ok(!logLines().some((m) => m.indexOf(b.emoji) === 0),
            "躲人的水栖在蹲看这一趟里照样报了家底：它报的是自己下一帧就要游走的那一片水");
        assert.strictEqual(captured, null,
            "躲人的水栖也邀了一局：族级名册绕过了 e.flee 那道闸，赌局名单成了谁都能挤进来的一张表");
    } finally {
        delete globalThis.openGamble;
    }
});

test("✊🐢 会躲人的那几只不开这个口：给渚龟换上「会躲」的脾气，它连家底都不报、更不邀局", () => {
    let got = null;
    for (const cycle of [0, 1, 2, 3, 4, 5, 6, 7]) {
        const st = rebuild("sheep", cycle);
        const t = st.ents.find((e) => e.kind === "beast" && e.beast === "turtle");
        if (t) { got = { st, b: t }; break; }
    }
    assert.ok(got, "未羊八个片区域里撒不出渚龟：这一条没有对象");
    const { st, b } = got;
    b.flee = true;                                         /* 只翻这一枚旗：名册里有它、本可邀局那些前提都不动，量的就是「躲人」这一道闸 */
    b.scouted = false; b.watchMs = 0;
    let captured = null;
    globalThis.openGamble = (req) => { captured = req; return true; };
    try {
        sitBeside(st, b);
        isolate(st, b);
        calls.length = 0;
        frames(220, 16);
        assert.ok(!logLines().some((m) => m.indexOf(b.emoji) === 0),
            "躲人的界兽在蹲看这一趟里照样报了家底：它报的是自己下一帧就要离开的那一格");
        assert.strictEqual(captured, null,
            "躲人的渚龟也邀了一局：邀局是蹲看的下游，蹲看那道「不躲人」的闸门塌了，下游跟着漏");
    } finally {
        delete globalThis.openGamble;
    }
});

test("✊ 存档边界扩容：gambled / yielded / shoreSeats 与蹲看那三枚一样，一个字都不许进存档", () => {
    const save = fs.readFileSync(path.join(__dirname, "../js/save.js"), "utf8");
    ["gambled", "yielded", "shoreSeats", "grassSeats", "fishPonds"].forEach((f) => assert.ok(!new RegExp("\\b" + f + "\\b").test(save),
        `存档层开始认 ${f} 了：猜拳那两枚旗标与彩头那几数只在实体/本界地图上，落进存档就跨界赖着不走了`));
});

/* ---------- 🧾 界级那本册子（2026-10-20：① 图鉴那句「还差几张」＋ ⑤ 它得跟着整局走）----------
   两本册子只有两个来源：撒点那一刻真落过地的脸（分母 laidBeasts）、你挨到它它开了口（分子 metBeasts）。
   记的全是物种键，不记坐标，所以这里量的不是画面上印了什么，而是四件事：
   进界有没有分母、开口添不添分子、重进与换界之后两本各回各的原样（不蒸发、不重记）、
   以及名册里落不下的那一只不许算进分母（未羊第 0 片的 🐢 就是那一只）。 */

test("🧾 进界即记分母：laidBeasts 等于图上真撒出来的那几只，12 界逐界对账，一张都不许多", () => {
    ZODIAC.forEach((zid) => {
        const S = rebuild(zid, 0);
        const book = (GAME.mapState || {})[zid] || {};
        const placed = S.ents.filter((e) => e.kind === "beast").map((e) => e.beast);
        assert.ok(Array.isArray(book.laidBeasts), `${zid} 这一界没有 laidBeasts 这本册子：图鉴那句「还差几张」没有分母`);
        assert.strictEqual(new Set(book.laidBeasts).size, book.laidBeasts.length,
            `${zid} 册子里有重复的脸：同一张脸算成两只，那一句差额永远对不上`);
        assert.deepStrictEqual(book.laidBeasts.slice().sort(), placed.slice().sort(),
            `${zid} 记的落过地 ${JSON.stringify(book.laidBeasts)}，图上站的是 ${JSON.stringify(placed)}：抄名册会把落不下的那一只算进分母，那张牌就永远差一张（假承诺）`);
        assert.deepStrictEqual(book.metBeasts, [], `${zid} 一步没走收据就有了内容：「见过才露」那把尺当场作废`);
    });
});

test("🧾 挨到它开口才添分子：会躲的与蹲着不动的两档脾气都算见着，一张只记一次", () => {
    const S = rebuild("ox", 0);
    const book = GAME.mapState.ox;
    const runners = S.ents.filter((e) => e.kind === "beast" && e.flee);
    const calm = S.ents.filter((e) => e.kind === "beast" && !e.flee);
    assert.ok(runners.length && calm.length,
        `丑牛第 0 片缺${runners.length ? "不躲人" : "会让开"}的那一档（${runners.length}/${calm.length}）：两档脾气对账这条没有对照`);
    [runners[0], calm[0]].forEach((b) => {
        isolate(S, b);
        sitBeside(S, b, 1.5);       /* 1.5 格 < 惊散半径 1.9：只有这一档距离才走到「开口答话」那一步（蹲看那三秒量的是 3.2 格） */
        calls.length = 0;
        frames(30, 16);
        assert.ok(b.told, `${b.label} 挨到 1.5 格一次都没开口：speakBeast 没被走到，这本收据没有上游`);
        assert.ok(book.metBeasts.indexOf(b.beast) !== -1,
            `${b.label} 开了口却没记进收据（现读 ${JSON.stringify(book.metBeasts)}）：你亲眼见着的那几张亮不出来`);
    });
    const before = book.metBeasts.slice();
    frames(300, 16);
    assert.deepStrictEqual(book.metBeasts, before, "同一张脸在收据里记了两遍：那句「还差几张」会被自己减穿");
});

/* 文案那句「走近它们站着的那一片——挨到它开口答你一句话，这张牌就自己亮了」是一张承诺，
   而开口只有一个尺：moveBeasts 里那句 near < BEAST_SPOOK。水栖那三尾站在水里（水格走不通），
   所以它们够不够得着取决于落点那一片水有没有一格挨着岸。这里现读引擎自己那把尺，不另立一个数 */
test("🐾 每一只界兽都够得着：落点近到开得了口（12 界第 0 号片逐只量）", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const R = Number((src.match(/const BEAST_SPOOK = ([0-9.]+);/) || [])[1]);
    assert.ok(R > 0, "现读不到 BEAST_SPOOK：这条护栏的尺没了出处，改成抄一个数就是「文案还写着、尺已经换了」");
    const unreachable = [];
    const M = globalThis.GameMapData;
    ZODIAC.forEach((zid) => {
        const S = rebuild(zid, 0);
        const grid = S.map.grid, w = S.map.width, h = S.map.height;
        const walk = [];
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
            if (M.WALKABLE[grid[y * w + x]]) walk.push([x, y]);
        S.ents.filter((e) => e.kind === "beast").forEach((e) => {
            const bx = Math.floor(e.x / TILE), by = Math.floor(e.y / TILE);
            let best = Infinity;
            for (let i = 0; i < walk.length; i++) {
                const d = Math.hypot(walk[i][0] - bx, walk[i][1] - by);
                if (d < best) best = d;
            }
            if (!(best < R)) unreachable.push(`${zid}/${e.beast}（${e.label}，最近一格可站的 ${best.toFixed(2)} 格 ≥ ${R}）`);
        });
    });
    assert.deepStrictEqual(unreachable, [],
        "这几只界兽玩家一步都挨不到，那张牌永远不会亮（未羊 🐢 那一手死彩蛋的同族）：要么挪落点，要么把图鉴与帮助那句「挨到它开口就亮了」改口");
});

test("🧾 重进与换界：两本册子各回各的原样——不蒸发、不重记（记的是脸，不是那一只站在哪一格）", () => {
    const S = rebuild("ox", 0);
    const book = GAME.mapState.ox;
    const laid0 = book.laidBeasts.slice();
    const b = S.ents.filter((e) => e.kind === "beast")[0];
    assert.ok(b, "丑牛第 0 片一只界兽都没有：这一条没有对象");
    isolate(S, b); sitBeside(S, b, 1.5); frames(30, 16);
    const met0 = book.metBeasts.slice();
    assert.strictEqual(met0.length, 1, `夹具失效：挨到它开口却记了 ${met0.length} 张，下面两条没有对照`);

    GameMap.ensure(true);                                   /* 读档重进本界：实体连站哪儿都重算了一遍 */
    assert.deepStrictEqual(GAME.mapState.ox.laidBeasts, laid0,
        "重进本界后分母变了：那一本该跟着整局走，不是每建一次图重写一遍");
    assert.deepStrictEqual(GAME.mapState.ox.metBeasts, met0, "重进本界后收据蒸发了：读一次档就得把这一界的兽重新挨一遍");
    const again = GameMap.state.ents.filter((e) => e.kind === "beast" && e.beast === met0[0])[0];
    assert.ok(again, "重进之后图上找不到刚见过的那张脸：分子与分母对不上，那一句「还差几张」成了自说自话");
    isolate(GameMap.state, again); sitBeside(GameMap.state, again, 1.5); frames(30, 16);
    assert.deepStrictEqual(GAME.mapState.ox.metBeasts, met0, "见过的那张脸又记了一遍：收据只认脸，不认这一只是第几次开口");

    /* 换界只挪章号、不清 GAME.mapState——这才是玩家走进下一界的样子 */
    const prev = globalThis.currentChapterIndex;
    try {
        GameMap.hide();
        globalThis.currentChapterIndex = () => 3;           // 卯兔：丑牛的下一界
        GameMap.show();
        assert.ok(Array.isArray((GAME.mapState.rabbit || {}).laidBeasts),
            "走进卯兔却没开出它自己那本册子：界级账串到了丑牛那一栏，两界的「还差几张」就成了同一本假账");
        assert.deepStrictEqual(GAME.mapState.ox.metBeasts, met0, "走进下一界，上一界的收据被顺手抹了");
        globalThis.currentChapterIndex = () => 2;
        GameMap.show();
        assert.deepStrictEqual(GAME.mapState.ox.laidBeasts, laid0, "回到这一界，分母不是原来那一本");
    } finally {
        globalThis.currentChapterIndex = prev;
    }
});

test("🧾 存档边界那一栏的反面：界级两本册子进档，实体旗标照旧一个都不进", () => {
    const save = fs.readFileSync(path.join(__dirname, "../js/save.js"), "utf8");
    /* 认的是白名单那一行的形状，不是"文件里出现过这个词"：注释提一句也算话，账却没接上 */
    ["laidBeasts", "metBeasts"].forEach((f) => assert.ok(new RegExp(f + ": Array\\.isArray\\(e\\." + f + "\\)").test(save),
        `存档白名单不认 ${f} 了：读一次档，图鉴那句「还差几张」的${f === "laidBeasts" ? "分母" : "收据"}就回零（⑤ 说的「跟着整局走」落的正是这一行）`));
    /* 进档的只有物种键：坐标、开口没开口、蹲看攒到几毫秒——这些一入档就成了第二只「记在档上的环境噪声」 */
    ["told", "scouted", "watchMs", "packWatchMs", "ecoDone", "gambled"].forEach((f) => assert.ok(
        !new RegExp("\\b" + f + "\\b").test(save),
        `存档层开始认实体旗标 ${f} 了：界级册子记的是脸，不是那一只此刻站在哪一格`));
});

/* ⚡✊ 两条链的顺序：碾压在 map 侧就地结清，赌局钩子长在 battle 侧的 startBattleOnMap 里面。
   结清排在前，被碾的那一只根本走不到开战链——它想邀一手也没人递弹窗。
   本文件不加载 battle.js（那一段真跑归 core.test），所以这里量的就是「有没有够到开战链」这一个事实 */
test("⚡✊ 碾过去的那一只不邀赌：秒杀就地结清，压根没走进开战链", () => {
    resetWorld();
    GameMap.show();
    const S = GameMap.state;
    /* 队长档：桩表里那一档就是 rat_captain，而他是 GAMBLE 名单上赌「开局多摸一张」的那位——
       换成别的档，这条就成了「一只本来也没人邀的怪没被邀」的空转 */
    const foe = S.ents.find((e) => e.kind === "enemy" && e.tier === "captain"
        && !e.unique && !e.doorGuard && !e.revenge && !e.revengeHost);
    assert.ok(foe, "夹具：这一界撒不出一只可碾的队长档野怪，这条没有对象");
    assert.strictEqual(foe.enemyId, "rat_captain", `队长档这一格站的是 ${foe.enemyId}：名单尺与开战链都按它对撞，桩表改了这条就失去对象`);
    globalThis.rollCardDrop = () => null;                // 掉落口径归 battle 层测，这里隔离随机
    GAME.crushEnabled = true;
    GAME.defeatedNormal = [foe.enemyId];
    GAME.player.level = 50;
    try {
        standNextTo(S, foe);
        frames(2);
        assert.ok(calls.some((c) => c.fn === "log" && /⚡/.test(c.m || "")),
            "没走秒杀那条结清：这一脚只是没开战而已，不等于结清排在赌局之前");
        assert.ok(!calls.some((c) => c.fn === "startBattleOnMap"),
            "碾过了它还要拉起开战链：赌局钩子就挂在 startBattleOnMap 里面，等于让玩家对着一场已经打完了的战斗伸手猜拳");
        assert.ok(!S.ents.some((e) => e.id === foe.id), "碾过了它还在图上");
    } finally {
        delete globalThis.rollCardDrop;
    }
});

/* ---------- 📇 逐枚点名那一级真跑（2026-10-07）：🦉 的灯数／🐢 的几步大水／🐸 的第二手／同族那一对 ----------
   map 用例那五条静态尺管表形状（谁准上榜、占位符喂不喂得齐、回退保不保得住账），这里管的是
   玩家真站过去时那句话出不出来、报的是不是这一界那一笔账。灯数／水片／候选池全部在测试这一头现算，
   不复用 gamemap 里那张表：同一台机器自量自等于没量。 */

test("📇🦉 惊散那一句里的灯数真跑：念出来的就是测试按这一界真摆的灯重算的那一个数", () => {
    const M = globalThis.GameMapData;
    const WITH = ZODIAC.filter((z) => M.beastOf(z).some((b) => b.key === "owl"));
    assert.ok(WITH.length >= 1, "十二界里没一界住着夜枭：这一条没有对象（🦉 那句灯数在图上没人念）");
    WITH.forEach((zid) => {
        const st = rebuild(zid, 0);
        const owl = st.ents.find((e) => e.kind === "beast" && e.beast === "owl");
        assert.ok(owl, `${zid} 名册里有枭，建出来的图上却没有它：户口与实体分了家`);
        /* 独立尺：分母是这一界真摆出来的灯（🏮 是场上的实体），分子是这张图的幅面——
           都不从 budgetFor／sizeOf 那两本配点账取，量的正是"玩家眼前这一屏摊不摊得开" */
        const lamps = st.ents.filter((e) => e.item === "lamp").length;
        const area = st.map.width * st.map.height;
        assert.ok(lamps > 0, `${zid} 图上一盏灯都没摆：那句「每一盏灯摊得到几格的黑」没有分母`);
        const want = Math.floor(area / lamps);
        assert.strictEqual(want, M.darkPerLamp(zid),
            `${zid} 按真摆的 ${lamps} 盏灯摊 ${want} 格，M.darkPerLamp 却给 ${M.darkPerLamp(zid)}：配点账与场上的灯分家了，🦉 户口那条判据量的就不是这一屏`);
        st.ents = st.ents.filter((e) => e.kind === "beast");
        st.lockUntil = 0;
        calls.length = 0;
        for (let f = 0; f < 30; f++) { st.player.x = owl.x + 6; st.player.y = owl.y; frames(1); }
        /* 两个标记都要有：🦉 单独会撞上 🦆+🦉 那句同框话皮（2026-10-15 名言聚类之后，
           酉鸡之外的暗界里夜枭与野鹜真能凑进同一把尺，那句话里也带着 🦉 那张脸）；
           「让开了」单独会撞上别的惊散句。惊散那一句的形状是「🦉 …从草地上让开了——」。 */
        const said = logLines().filter((m) => /🦉.*让开了/.test(m));
        assert.strictEqual(said.length, 1, `${zid} 追了三十帧，🦉 惊散那一句出了 ${said.length} 次：环境音不是弹幕（每只一界只开口一次）`);
        const line = said[0];
        assert.ok(/让开了/.test(line), `那一句走的不是惊散那一条：${line}`);
        const got = Number((line.match(/摊得到(\d+)格的黑/) || [])[1]);
        assert.ok(Number.isFinite(got) && got > 0,
            `逐枚点名那一级没落地（句子里没有「摊得到 N 格的黑」，只剩通用那半句）：${line}`);
        assert.strictEqual(got, want,
            `${zid} 的🦉报每盏灯摊 ${got} 格，测试按这一界真摆的 ${lamps} 盏灯摊 ${area} 格算出来是 ${want}：玩家照着这个数去数灯，数出来的是另一本账`);
    });
});

/* 独立的水片／脚程尺：测试自己扫水片（pondAt 那份 BFS），自己从界兽脚下那格在可走格上铺距离场。
   实现的 bigPondFrom 是多源（从每片合格水的岸格同时铺开），这里是单源（从它脚下铺出去）——
   同一张图上「到最近一片合格水的脚程」这两个方向算出来必须相等，不等就是有一边数错了格子。 */
function blobsOf(st) {
    const M = globalThis.GameMapData, grid = st.map.grid, W = M.MAP_W, H = M.MAP_H;
    const seen = new Set(), out = [];
    for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
            const i = y * W + x;
            if (grid[i] !== T.WATER || seen.has(i)) continue;
            const p = pondAt(grid, { x, y });
            p.cells.forEach((j) => seen.add(j));
            out.push(p);
        }
    }
    return out;
}
function shoreCellsOf(st, blob) {
    const M = globalThis.GameMapData, grid = st.map.grid, W = M.MAP_W, H = M.MAP_H;
    const set = new Set();
    blob.cells.forEach((i) => {
        const x = i % W, y = (i - x) / W;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
            const j = ny * W + nx;
            if (M.WALKABLE[grid[j]]) set.add(j);
        });
    });
    return set;
}
function distFrom(st, c) {
    const M = globalThis.GameMapData, grid = st.map.grid, W = M.MAP_W, H = M.MAP_H;
    const dist = new Int32Array(W * H).fill(-1);
    const q = [c.y * W + c.x];
    dist[c.y * W + c.x] = 0;
    for (let head = 0; head < q.length; head++) {
        const cur = q[head], x = cur % W, y = (cur - x) / W, d = dist[cur] + 1;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
            const j = ny * W + nx;
            if (dist[j] === -1 && M.WALKABLE[grid[j]]) { dist[j] = d; q.push(j); }
        });
    }
    return dist;
}
/* 多源那一头（与上面单源合起来是同一件事的两个方向）：从给定的那几格岸格同时铺开，
   量的是"从这一格出发还要几步才踩到岸"——方向那一句必须拿这一把尺才量得对 */
function fieldFrom(st, seeds) {
    const M = globalThis.GameMapData, grid = st.map.grid, W = M.MAP_W, H = M.MAP_H;
    const dist = new Int32Array(W * H).fill(-1);
    const q = [];
    seeds.forEach((j) => { if (dist[j] === -1 && M.WALKABLE[grid[j]]) { dist[j] = 0; q.push(j); } });
    for (let head = 0; head < q.length; head++) {
        const cur = q[head], x = cur % W, y = (cur - x) / W, d = dist[cur] + 1;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
            const j = ny * W + nx;
            if (dist[j] === -1 && M.WALKABLE[grid[j]]) { dist[j] = d; q.push(j); }
        });
    }
    return dist;
}

test("📇🐢 洼→活水那一句真跑：报的步数与格数撞得上测试自己铺的距离场，没大水时退回族那一行、家底照报", () => {
    const M = globalThis.GameMapData;
    const DIR = { "1,0": "东", "-1,0": "西", "0,1": "南", "0,-1": "北" };
    /* 一次重建只为量一件事：GameMap.state 是活的那一份，留着旧 cycle 的状态待会儿再站过去＝对着上一张图说话。
       所以先用一趟把八片都量一遍（只看"渚龟站在留不住鱼的洼边、这一界有没有活水"），
       选定片之后**再重建那一片**去站人。要两片：一片有活水（量点名那一级），一片没有（量回退） */
    function turtleCase(cycle) {
        const st = rebuild("sheep", cycle);
        const t = st.ents.find((e) => e.kind === "beast" && e.beast === "turtle");
        if (!t) return null;
        const c = cellOf(t);
        const nb = waterNb(st.map.grid, c);
        if (!nb.length) return null;
        const blobs = [];
        nb.forEach((n) => { const i = tileI(n); if (!blobs.some((b) => b.cells.has(i))) blobs.push(pondAt(st.map.grid, n)); });
        const size = blobs.reduce((s, b) => s + b.size, 0);
        if (size >= 9 && blobs.some((b) => b.shore >= 1)) return null;   /* 洼本身就养得活鱼：那一句不该出现 */
        return { cycle, st, b: t, c, size, big: blobsOf(st).filter((bb) => bb.size >= 9 && bb.shore >= 1) };
    }
    const probe = [0, 1, 2, 3, 4, 5, 6, 7].map(turtleCase).filter(Boolean);
    const pick = probe.find((x) => x.big.length);
    const pickFb = probe.find((x) => !x.big.length);
    assert.ok(pick, "未羊八片里没有一片让渚龟站在活水之外的洼边：那一句在图上永远不出声（逐枚点名那一级白加）");
    assert.ok(pickFb, "未羊八片每一界都有活水：回退那一支没有对象，「两级查找」少测了一半");

    const hit = turtleCase(pick.cycle);
    sitBeside(hit.st, hit.b);
    calls.length = 0;
    frames(220, 16);
    const line = logLines().find((m) => m.indexOf(hit.b.emoji) === 0);
    assert.ok(line, "站定三秒渚龟一句都没报：洼边那一句整个没落地");
    const mm = line.match(/往([东南西北])走(\d+)步才有一片(\d+)格的大水/);
    assert.ok(mm, `那一句里没有「往X走N步才有一片M格的大水」（回退到族那一行了？）：${line}`);
    const dir = mm[1], steps = Number(mm[2]), cells = Number(mm[3]);
    assert.ok(steps >= 1, `报的是走 ${steps} 步：它本来就站在那片水的岸边，这句话是在骗人迈腿`);
    ["浅滩", "山坳", "兽径"].forEach((g) => assert.ok(line.indexOf(g) === -1,
        `渚龟那句提了「${g}」：门那句话只归引路的那几只，它报的是水片的账，不是障带的账`));
    /* 独立重算：从它脚下那格铺距离场，最近的一片合格水的岸格就是那个步数 */
    const dist = distFrom(hit.st, hit.c);
    const targets = new Set();
    hit.big.forEach((b) => shoreCellsOf(hit.st, b).forEach((j) => targets.add(j)));
    let near = Infinity;
    targets.forEach((j) => { if (dist[j] !== -1 && dist[j] < near) near = dist[j]; });
    assert.ok(near !== Infinity, `${hit.c.x},${hit.c.y} 到那几片活水全都走不到：实现却报了一个步数`);
    assert.strictEqual(steps, near,
        `渚龟报「走 ${steps} 步」，测试自己从它脚下铺距离场量到最近那片活水是 ${near} 步：玩家照着这一步走，走不到那片水`);
    assert.ok(hit.big.some((b) => b.size === cells),
        `报的那一片是 ${cells} 格，而这一界合格的水片是 ${hit.big.map((b) => b.size).join("/")} 格：那个数不是任何一片水的账`);
    /* 说的必须真是「走到那一格时脚边的那片水」：这片水自己的岸格里，最近的一个也得正好是那个步数 */
    const own = new Set();
    hit.big.filter((b) => b.size === cells).forEach((b) => shoreCellsOf(hit.st, b).forEach((j) => own.add(j)));
    let nearOwn = Infinity;
    own.forEach((j) => { if (dist[j] !== -1 && dist[j] < nearOwn) nearOwn = dist[j]; });
    assert.strictEqual(nearOwn, steps,
        `${cells} 格那一片水的岸格最近是 ${nearOwn} 步，那句却说 ${steps} 步：报的水片与报的步数不是同一片`);
    /* 方向那一句得用「到水的脚程」来量：从它脚下铺的场里，越靠近水数字越大，
       所以这里再从那片水自己的岸格铺一场回来（多源），两侧撞出的同一条最短路才算那句话是真的 */
    const toWater = fieldFrom(hit.st, own);
    assert.strictEqual(toWater[hit.c.y * M.MAP_W + hit.c.x], steps,
        `从那片水的岸格铺回来是 ${toWater[hit.c.y * M.MAP_W + hit.c.x]} 步，那句却报 ${steps} 步：两个方向量的不是同一条路`);
    const nbDir = [[1, 0], [-1, 0], [0, 1], [0, -1]]
        .filter((d) => toWater[(hit.c.y + d[1]) * M.MAP_W + (hit.c.x + d[0])] === steps - 1).map((d) => DIR[d.join(",")]);
    assert.ok(nbDir.indexOf(dir) !== -1,
        `它说往${dir}走，可那一边不是缩短脚程的那一步（能缩短的方向是 ${nbDir.join("、") || "无"}）：${line}`);

    const fb = turtleCase(pickFb.cycle);
    sitBeside(fb.st, fb.b);
    calls.length = 0;
    frames(220, 16);
    const line2 = logLines().find((m) => m.indexOf(fb.b.emoji) === 0);
    assert.ok(line2, "这一片没有活水，渚龟就一句都不说了：回退该退到族那一行，家底照报");
    assert.ok(!/大水/.test(line2), `这一界一片活水都没有，那句却还在报「走 N 步才有一片大水」：${line2}`);
    assert.ok(!/[{}]|undefined|NaN/.test(line2), `族那一行也没喂齐：${line2}`);
    const num2 = Number((line2.match(/\d+/) || [])[0]);
    assert.strictEqual(num2, fb.size,
        `回退那一句报脚边这片水 ${num2} 格，测试自己按挨着的水格算是 ${fb.size} 格：作废的该是措辞，不是这笔账`);
});

test("✊🐸 石蟾那一手真跑：蹲看报到它就紧接着邀局，赢的那一句报的是干净草的总账", () => {
    let got = null;
    for (const cycle of [0, 1, 2, 3]) {
        const st = rebuild("tiger", cycle);
        const t = st.ents.find((e) => e.kind === "beast" && e.beast === "toad");
        if (t) { got = { st, b: t }; break; }
    }
    assert.ok(got, "寅虎四片区域里撒不出石蟾：这第二手在图上没有落脚处");
    const { st, b } = got;
    assert.strictEqual(typeof st.map.grassSeats, "number", "本界没算出 grassSeats：石蟾这一手的彩头没有出处");
    const ruler = grassSeatsRuler(st);
    assert.ok(st.map.shoreSeats < ruler,
        `这一片的挨水账(${st.map.shoreSeats})与总账(${ruler})分不开：两本账得真的不同，下面那句「各报各的」才量得到`);
    let captured = null;
    globalThis.openGamble = (req) => { captured = req; return true; };
    try {
        sitBeside(st, b);
        calls.length = 0;
        frames(220, 16);
        assert.ok(captured, "蹲看报到石蟾后没走到邀局那一步：openGamble 一次都没被够到");
        assert.strictEqual(captured.kind, "beast", `邀局请求的 kind 不对：${captured.kind}`);
        assert.ok(captured.label.indexOf("🐸") === 0, `开口邀局的不是石蟾：${captured.label}`);
        assert.ok(/草/.test(captured.stake) && !/水边/.test(captured.stake),
            `石蟾那句彩头说明报的不是草的账：${captured.stake}`);
        /* ✊ 石蟾背的是另一式：与渚龟那一式一沉一平，两张脸各有各的签名（表尺在 map.test，这一条量的是真跑出来的那一问） */
        assert.strictEqual(captured.tell, "palm", `石蟾的邀局没把「掌」这一式递进 battle.js（tell=${captured.tell}）`);
        /* 那句「第一只伸出来的必是…」由 battle.js 拼、由 UI 写进弹窗，本文件量不到：在 codex 与 core 那两条里 */
        calls.length = 0;
        captured.onAnswer(1, "rock", "scissors");
        const win = logLines().find((m) => m.indexOf("🐸") === 0);
        assert.ok(win, `答完赢的一手却没有一句 🐸 的话：${JSON.stringify(logLines())}`);
        const num = Number((win.match(/\d+/) || [])[0]);
        assert.strictEqual(num, st.map.grassSeats,
            `赢的那一句报 ${num} 格，本界 grassSeats 是 ${st.map.grassSeats}：玩家照着一句假账去数草`);
        assert.strictEqual(num, ruler,
            `实现报 ${st.map.grassSeats} 格，测试自己按同一批候选重数是 ${ruler} 格：彩头那个数成了装饰`);
        assert.notStrictEqual(num, st.map.shoreSeats,
            "石蟾报的数与🐢那本水边账撞上了：彩头字段串了门，两张脸念的是同一笔账");
    } finally {
        delete globalThis.openGamble;
    }
});

test("✊ grassSeats 也是真值：12 界 × 3 片都等于测试按同一批候选重数的干净草，且总账不小于挨水那一层", () => {
    let ran = 0;
    ZODIAC.forEach((zid) => {
        [0, 1, 2].forEach((cycle) => {
            const S = rebuild(zid, cycle);
            assert.strictEqual(typeof S.map.grassSeats, "number", `${zid}#${cycle} 根本没算出 grassSeats：🐸 那一手的彩头没出处`);
            const ruler = grassSeatsRuler(S);
            assert.strictEqual(S.map.grassSeats, ruler,
                `${zid}#${cycle} 实现报 ${S.map.grassSeats} 格，测试自己按候选池重数是 ${ruler} 格：彩头那个数成了装饰`);
            assert.ok(S.map.shoreSeats <= S.map.grassSeats,
                `${zid}#${cycle} 挨水那一层(${S.map.shoreSeats})比总账(${S.map.grassSeats})还大：两本账不是同一批候选筛出来的`);
            ran++;
        });
    });
    assert.strictEqual(ran, ZODIAC.length * 3, "整批空转：12 界 × 3 片一条都没量到");
});

test("📇🌺 同族那一对真跑：子鼠的🦂与🐈凑近就演点名那一段，丑牛的🦆与🦉谁也不演", () => {
    const M = globalThis.GameMapData;
    const face = (e) => e.emoji + " " + e.label;
    const st = rebuild("rat", 0);
    const bs = st.ents.filter((e) => e.kind === "beast");
    assert.ok(bs.length >= 2, `子鼠#0 只撒出 ${bs.length} 只：同框这一手没有对象`);
    /* 那一对按**现读名册**挑（2026-10-08 扩额后子鼠是三只，硬写"就是两只"会变成一句假账）：
       要的是「同族、且被逐对点名表收录」的那一对——族那三行管不到同族，正例只有这一种对象 */
    let a = null, b = null;
    for (let i = 0; i < bs.length && !a; i++) {
        for (let j = i + 1; j < bs.length; j++) {
            if (M.beastFam(bs[i]) !== M.beastFam(bs[j])) continue;
            const sk = [bs[i].beast, bs[j].beast].sort();
            if (M.ecoPairLine(sk[0], sk[1], { a: "x", b: "y" })) { a = bs[i]; b = bs[j]; break; }
        }
    }
    assert.ok(a, `子鼠#0 现撒的 ${bs.map((e) => e.beast).join("+")} 里没有一对「同族又被点名」的：正例没有对象`);
    /* 2026-10-21 改口径：判定尺量的是人站的哪一格，所以这一副也换成「人站到中间」（隔 5 格，人落中点，
       各 2.5 格——既在蹲看那一圈里，又在惊散半径外）。先站中间，再把别的朋友挪远：
       这一条只许量被点名的那一对，别让别的偶遇掺进 ecoDone 那本账 */
    standBetween(st, a, b, 5);
    let parked = 0;
    st.ents.forEach((e) => {
        if (e.kind !== "beast" || e === a || e === b) return;
        e.nextMove = 1e9; e.tx = 0; e.ty = 0;
        e.x = a.x + TILE * (14 + 8 * parked); e.y = a.y; parked++;
    });
    const sk = [a.beast, b.beast].sort();
    const sp = sk[0] === a.beast ? [a, b] : [b, a];
    const exp = M.ecoPairLine(sk[0], sk[1], { a: face(sp[0]), b: face(sp[1]) });
    assert.ok(exp, `${sk.join("+")} 不在逐对点名那张表里：族那三行管不到同族，正例没有对象`);
    const ax = a.x, bx = b.x;
    calls.length = 0;
    frames(3);
    assert.strictEqual(logLines().filter((m) => m === exp.line).length, 1,
        `同族凑近了该演那一段，实际演了 ${logLines().filter((m) => m === exp.line).length} 段：${logLines().join(" / ") || "一句都没有"}`);
    assert.strictEqual(Object.keys(st.map.ecoDone).length, 1, "一对凑近就记了两笔账");
    assert.strictEqual(a.x, ax, "同框那一段改了它的坐标：演出冒充了走位");
    assert.strictEqual(b.x, bx, "同框那一段改了它的坐标：演出冒充了走位");
    assert.deepStrictEqual([a.tx, a.ty, b.tx, b.ty], [0, 0, 0, 0], "演完它俩被塞了目标格：挪不挪该由 beastSteps 说了算");
    b.x = a.x + TILE * 20; frames(20, 16); b.x = a.x + TILE * 5; frames(20, 16);
    assert.strictEqual(logLines().filter((m) => m === exp.line).length, 1, "走开再站回中间，同一段演了两遍：它们是环境音，不是弹幕");

    /* 负例：同族、却没被点名的那一对必须安静。族那三行没有 land+land（作者钉的那句"同族凑近不是信号"），
       逐对点名那张表也不许替它编一句——这一档只有「表里有没有」这一种答案 */
    const s2 = rebuild("ox", 0);
    const land2 = s2.ents.filter((e) => e.kind === "beast" && M.beastFam(e) === "land");
    assert.ok(land2.length >= 2, `丑牛#0 的草上那一族只有 ${land2.length} 只：负例没有对象`);
    const [p, q] = land2;
    const nk = [p.beast, q.beast].sort();
    assert.strictEqual(M.ecoPairLine(nk[0], nk[1], { a: "x", b: "y" }), null,
        `${nk.join("+")} 竟然在表里：这一对不再是负例，上面那句「没点名的同族不演」没测到`);
    /* 站位照样摆成「人站到中间」：这一档只许由「表里有没有」决定响不响，不许由站位替它关门 */
    standBetween(s2, p, q, 5);
    calls.length = 0;
    frames(3);
    assert.strictEqual(logLines().filter((m) => m.includes(face(p)) && m.includes(face(q))).length, 0,
        `${p.label}与${q.label}没在表里，人站到中间却演了一段：那是编出来的台词，玩家会以为同框小生态是逐对都有的`);
});

/* 🌺 同框「真出声」那一手（2026-10-08）：上面那一条是合成摆位，这一条走的是真落点。
   为什么要单独一条——判定尺与撒点尺并成一把之前，这一块有表、有接线、有每对一次的台账，
   实测却是 0 次（12 界 × 8 片共 188 对：进场即同框 0 对；玩家停在兽群里挂机 96 秒仍 0 对）。
   「绿」从来不等于"看得见"，所以这一条只问一件事：把玩家放到那一对中间，日志里到底来没来那一行。
   口径是双向的：话皮表里查得到的那一对必须出声（拿查表当预言机，不靠猜一个总数）；
   查不到的那一对必须一句不出（不许编）。落点是种子确定的（hashSeed 按界与周次撒点，随机只用于游走计时），
   所以这一组数在同一批图上是确定的。
   2026-10-08 作者拍的那六对把当时凑齐却没话皮的 7 片一片不剩全补上了；2026-10-10 额度抬到 4／5 只
   又造出一批新哑口，同样一片不剩地补完了（见 mapdata 那张点名表上面那两段账）。
   ⚠️ 这一条扫 8 片靠的是 setVariant 那个测试旋钮：区域轮换 2026-10-09 已拍板不做，真游戏里每一界永远是第 0 片。
   2026-10-21 判定尺搬到玩家身上（站到两只中间，见 gamemap 的 BEAST_ECO_SLACK）之前，按 0 号片实测玩家一局
   只遇得到 **7 段、跨 4 界**（子鼠 蝎+雀／蝎+蟾／雀+蟾，卯兔 翠羽+栗鼠，巳蛇 獐+蟾／鹰+蟾，戌狗 猫+雀），
   另外 8 行的话皮挂在玩家进不去的 1~7 号片上；换成这一把尺后，**0 号片出过声的界从 4 个涨到 10 个**
   （这一条逐片只验一对，玩家一局真能走到的对子比这多——0 号片上有话皮又站得到中间的对子实测 22 对、跨 10 界），
   只剩午马、亥猪的 0 号片上一对都站不到中间。作者 2026-10-10 拍的「按 0 号片重挑」仍然落在这里：
   名册里那 16 行**一行都不许是死字**（下面末尾那一手数的是这件事），而 1~7 号片上那 4 片"站得到中间、
   两句表却都问不到"的（午马、未羊各两片，那一片只凑得出同族对）只许留在测试旋钮里，0 号片一片都不许哑。 */
test("🌺 同框不是摆设：真落点上人站得到中间的那一对，表里有话就必须真出声、没话就不许编", () => {
    const M = globalThis.GameMapData;
    const face = (e) => e.emoji + " " + e.label;
    /* 2026-10-21：判定尺搬到玩家身上，所以这一条找的是「真能站到中间的那一格」，不再是「两只凑进同一把尺」。
       玩家得站在真踩得上的那一格：水栖那一只落在水里，把人搁进水里会被引擎请回原位，于是站位替我们把整片判死。
       站位还有一条不许顺带惊散它们：会躲人的那一只（flee:true）在 1.9 格内会跑开一步，那一步正好能把站位
       推出判定线（边界那一格本来就不该拿来当证据）；死脾气的那几只（🦂🐈🦉…）挨到跟前只开口不挪窝，
       所以对它们不许设这道下限——下限套到不躲人的脸上，量出来的就是「玩家明明站得到、尺却说站不到」 */
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const watch = +/const BEAST_WATCH_R = ([\d.]+);/.exec(src)[1];
    const slack = +/const BEAST_ECO_SLACK = ([\d.]+);/.exec(src)[1];
    const spook = +/const BEAST_SPOOK = ([\d.]+);/.exec(src)[1];
    const standNear = (st, a, b) => {
        const W = M.MAP_W, ab = Math.hypot(a.x - b.x, a.y - b.y) / TILE;
        const lowA = a.flee ? spook : 0, lowB = b.flee ? spook : 0;
        let best = null, bestExcess = Infinity;
        for (let gy = 0; gy < M.MAP_H; gy++) {
            for (let gx = 0; gx < W; gx++) {
                if (!M.WALKABLE[st.map.grid[gy * W + gx]]) continue;
                const px = gx * TILE + TILE / 2, py = gy * TILE + TILE / 2;
                const da = Math.hypot(px - a.x, py - a.y) / TILE, db = Math.hypot(px - b.x, py - b.y) / TILE;
                if (da > watch || db > watch) continue;
                if (da < lowA || db < lowB) continue;
                const excess = da + db - ab;
                if (excess > slack || excess >= bestExcess) continue;
                best = [gx, gy]; bestExcess = excess;
            }
        }
        return best;
    };
    /* 话皮那两级与引擎同一口径：逐对点名优先，其次族对（族对还要求两张脸分属两族） */
    const expectLine = (a, b) => {
        const sk = [a.beast, b.beast].sort();
        const sp = sk[0] === a.beast ? [a, b] : [b, a];
        const byPair = M.ecoPairLine(sk[0], sk[1], { a: face(sp[0]), b: face(sp[1]) });
        if (byPair) return byPair;
        const fa = M.beastFam(a), fb = M.beastFam(b);
        if (fa === fb) return null;
        const pair = fa < fb ? [a, b] : [b, a];
        return M.ecoLine(fa, fb, { a: face(pair[0]), b: face(pair[1]) });
    };
    const realms = [], voiced = [], mute = [], touched = new Set(), Z0 = [];
    ZODIAC.forEach((zid) => {
        [0, 1, 2, 3, 4, 5, 6, 7].forEach((cycle) => {
            const tag = zid + "#" + cycle;
            resetWorld();     /* 每一片都从中立世界开始：上一片残留的 battleActive 会把这一片的 rAF 整条闸掉 */
            const st = rebuild(zid, cycle);
            st.ents.forEach((e) => { if (e.kind !== "beast") { e.x = -1e5; e.y = -1e5; } });   /* 别让一次偶遇替这一片按下暂停 */
            const bs = st.ents.filter((e) => e.kind === "beast");
            bs.forEach((e) => { e.nextMove = 1e9; e.tx = 0; e.ty = 0; });     /* 量的是落点，不让走位掺进来 */
            const near = [];
            for (let i = 0; i < bs.length; i++) {
                for (let j = i + 1; j < bs.length; j++) {
                    const cell = standNear(st, bs[i], bs[j]);
                    if (cell) { near.push({ a: bs[i], b: bs[j], cell }); touched.add([bs[i].beast, bs[j].beast].sort().join("+")); }
                }
            }
            if (cycle === 0) Z0.push({ tag, pairs: near.length, voiced: near.filter((p) => expectLine(p.a, p.b)).length });
            if (!near.length) return;
            const picked = near.find((p) => expectLine(p.a, p.b)) || near[0];
            st.player.x = picked.cell[0] * TILE + TILE / 2;
            st.player.y = picked.cell[1] * TILE + TILE / 2;
            st.player.moving = false;
            const exp = expectLine(picked.a, picked.b);
            calls.length = 0;
            frames(3);
            const said = logLines().filter((m) => m.includes(face(picked.a)) && m.includes(face(picked.b)));
            const key = picked.a.beast + "+" + picked.b.beast;
            if (exp) {
                assert.strictEqual(said.length, 1,
                    `${tag} 的 ${key} 凑在同一把尺内、表里那一行就在，日志里却来了 ${said.length} 句：同框这一手在真落点上又是死的`);
                assert.strictEqual(said[0], exp.line, `${tag} 演的不是表里那一行（现读 ${said[0]}）：查表与出声两条路分家了`);
                frames(24, 16);
                assert.strictEqual(logLines().filter((m) => m === exp.line).length, 1,
                    `${tag} 的 ${key} 同一段演了两遍：每对一界只演一次那道台账没生效`);
                voiced.push(tag);
                if (realms.indexOf(zid) === -1) realms.push(zid);
            } else {
                assert.strictEqual(said.length, 0, `${tag} 的 ${key} 表里没话，却演出了一句：那是编出来的台词`);
                mute.push(tag + " " + key);
            }
        });
    });
    /* 下限留了余量：这一条要挡的是"整块又变成没人看见的表"，不是数数。
       落点是种子确定的（撒点走 hashSeed，随机只用在游走计时上），所以现读的是一个确定账：
       12 个界出过声、82 片演过、4 片站得到中间却没话皮（点名表那一级从 2026-10-08 的 8 行扩到现读 16 行：
       2026-10-08 那六行把当时凑齐却没话皮的 7 片补完，2026-10-10 额度抬到 4／5 只又造出一批新哑口、
       2026-10-15 树上族落点尺与名言聚类两层落地——**抬一档的每一张脸都可能欠一句台词，这一条就是那笔欠账的账房**）。
       那 4 片全部落在 1~7 号片上（午马、未羊各两片，那一片只凑得出同族对，而同族本来就没有那一行），
       所以另有一条严的：**0 号片一片都不许哑**——区域轮换 2026-10-09 已拍板不做，玩家每一界走的都是 0 号片，
       这一档才是"真有人看得见"。2026-10-21 判定尺搬到玩家身上后，0 号片出过声的界从 4 个涨到 10 个
       （只剩午马、亥猪的 0 号片站不到任何一对有话皮的脸上）。往下掉就是有人删了行或把那把尺又收窄了。 */
    assert.ok(realms.length >= 8, `只有 ${realms.length} 个界在同框里真出过声（${realms.join("·") || "零界"}）：站到中间那把尺大概被谁收窄了`);
    assert.ok(voiced.length >= 20, `同框只演了 ${voiced.length} 片（现读 82 片）：点名表那一级扩了行却没换来几段演出，说明真落点上根本走不到中间`);
    const voiced0 = voiced.filter((t) => t.endsWith("#0"));
    assert.ok(voiced0.length >= 8, `玩家真走得进的那 12 片（每一界的 0 号片）里只有 ${voiced0.length} 片出过声（现读 10 片）：同框这一手对玩家又变回稀客`);
    /* 上面那两行数的是"每一片只验一对"；这一行数的是玩家那一局到底有多少个「站得进去的位置」——
       一片上可以有好几对都站得到中间，那才是这一手给玩家的实际份量（现读 22 对、跨 10 界；
       2026-10-21 换尺之前是 21 对里只凑得出 7 段跨 4 界） */
    const z0Voiced = Z0.reduce((n, s) => n + s.voiced, 0);
    const z0Realms = Z0.filter((s) => s.voiced).length;
    assert.ok(z0Voiced >= 15, `0 号片上「人站得到中间、表里又有话」的对子只剩 ${z0Voiced} 对（现读 22 对）：站到中间那把尺又被谁收窄了`);
    assert.ok(z0Realms >= 8, `0 号片上只有 ${z0Realms} 个界有这样一对（现读 10，只剩午马、亥猪）：同框这一手对玩家又变回稀客`);
    assert.ok(mute.length <= 6, `站得到中间却没话皮的对子涨到 ${mute.length} 片（现读 4 片，全在 1~7 号片）：那是有人往名册里加了脸却没补台词——加一片就是欠一句`);
    assert.strictEqual(mute.filter((m) => m.endsWith("#0")).length, 0,
        "0 号片里出现了「人站到中间、两句表都问不到」的一对：玩家真走得到的那一片上这一手是哑的");
    /* 反向那一手（2026-10-10 作者拍「按 0 号片重挑」时落下来的）：表里每一行都必须在某一片的真落点上凑得到。
       上面那三行数的是"有没有哑片"，这一行数的是"有没有死行"——两张脸确实在同一界的册上（数据层那道尺过得去），
       可 96 片没有一片把它们挨进过同一把尺，那一句就是永远念不出来的死字。2026-10-08 撤过一批这种行，
       当时靠人拿探针去量；现在量在这一趟已经扫过的落点上，常驻。 */
    Object.keys(M.BEAST_ECO_BY_PAIR).forEach((row) => assert.ok(touched.has(row),
        `点名表里 ${row} 那一行在 96 片的落点上一次都没凑进同框那把尺：话皮写着却没人演得出来，逐对点名那一级又混进了死字`));
});

/* ---------- 🤝 扎堆守藏（2026-10-08）：锁的现算、开闸的原账、散伙的三条不进 ----------
   生成合法性归 map.test.cjs（数据层）；这一节量的是引擎行为：
   syncPackLocks 在 build/refresh 两处真把锁算对、tryCache 走 consume 原账（opened/发放/撤下）、
   猜拳散伙不进取杀/掉落/生涯账且领头留守续锁、搭话一界一群只递一次拳。
   全部用真图上摆出来的那口箱笼与那圈成员——桩表里 rat_* 齐名，故引擎侧一律走子鼠界。 */

/* 挑出这一片图上第一口箱笼与守它的那一圈；只留这一圈进场，别的实体摘干净：
   子鼠每片摆两群，而两群的领头同名同 emoji——reqs 按 label 分不开，两条账会串门。
   摘掉≠销毁：成员/箱笼全按引用说话，cleared/opened 照旧落在 GAME.mapState.rat 的真账上 */
function pickPack(zid, cycle) {
    const S = rebuild(zid, cycle);
    const cache = S.ents.find((e) => e.kind === "cache");
    if (!cache) return null;
    const ring = S.ents.filter((e) => e.kind === "enemy" && e.pack === cache.pack);
    S.ents = [cache].concat(ring);
    return { S, cache, ring, lead: ring.find((e) => e.packLead) };
}
/* 背对箱笼挪 2.4 格：领头在四正位上，人在它外侧——既在搭话尺（3.2）内，又够不着箱笼触发圈 */
function standBehindLead(S, cache, lead) {
    S.player.x = lead.x + Math.sign(lead.x - cache.x) * TILE * 2.4;
    S.player.y = lead.y + Math.sign(lead.y - cache.y) * TILE * 2.4;
    S.player.moving = false;
    S.lockUntil = 0;
}

test("🤝 全灭才开：圈里还有一个活口箱笼就锁死，清完一圈才开闸——开的账走 consume 原账", () => {
    const M = globalThis.GameMapData;
    let got = null;
    for (const cycle of [0, 1, 2, 3, 4, 5, 6, 7]) {
        got = pickPack("rat", cycle);
        if (got) break;
    }
    assert.ok(got, "子鼠八个片区都摆不出箱笼：这条没有对象");
    const { S, cache, ring } = got;
    assert.ok(ring.length >= 2, `箱笼只守了 ${ring.length} 只：低于 2~4 的下限（生成合法性归 map.test，这条要找的是对象）`);
    assert.strictEqual(cache.locked, true, "圈里满是活口，build 现算出来的锁却是开的：syncPackLocks 没接进 build？");

    /* 踩上触发圈：被拒——一句话给两条路，账上什么都不动 */
    standNextTo(S, cache, ring);
    frames(2);
    assert.strictEqual(logLines().filter((m) => /🔒 箱笼/.test(m)).length, 1,
        `锁着的箱笼跟前站两帧，拒的话说了 ${logLines().filter((m) => /🔒 箱笼/.test(m)).length} 遍（应为 1）：锁定期没挂上或每帧都在唠叨`);
    assert.ok(logLines().some((m) => /🔒 箱笼/.test(m) && /站三秒/.test(m)),
        "拒的那句话没递第二条路（领头跟前站三秒猜一手）：玩家只知道打，不知道还能赌");
    assert.ok(S.ents.some((e) => e === cache), "被拒了一次箱笼就没影了");
    assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward").length, 0, "没开锁却发了奖励：全灭才开成了全灭才发个寂寞");
    const st = GAME.mapState.rat;
    assert.strictEqual(st.opened.indexOf(cache.id), -1, "被拒的箱笼倒先进了 opened 账");
    assert.strictEqual(Number(GAME.stats.packsCleared) || 0, 0, "没开闸生涯账就先 +1：图鉴那句「已破 N 群」是吹的");

    /* 杀到只剩一只：锁一寸都不松——「缺一即可」就是这条链最像能走捷径的缺口 */
    ring.slice(1).forEach((mate) => {
        winBattle(mate, [0, 0.5]);
        assert.strictEqual(cache.locked, true,
            `${mate.id} 战死、圈里还有活口，锁却松了：syncPackLocks 现算认的是「还在图上的同圈敌人」，不是死了几个`);
    });
    assert.ok(S.ents.some((e) => e === cache), "打到只剩一只，箱笼先没了");

    /* 最后一位战死：refreshEntities 里 syncPackLocks(announce) 报一声，随后开锁 */
    calls.length = 0;
    winBattle(ring[0], [0, 0.5]);
    assert.strictEqual(cache.locked, false, "全灭了还锁着：箱笼成了打不开的死结");
    assert.strictEqual(logLines().filter((m) => /🤝 这一圈同族清完了/.test(m)).length, 1,
        "全灭那一刻没报「箱笼露了出来」（或报重复了）：announce 只排在 refreshEntities 那一路");

    /* 玩家还站在原地：接触判定放行 → tryCache → consume 原账（opened、发放、从图上撤下） */
    S.ents = [cache];                                   /* 摘掉击杀掉出的补给：别让一次顺手拾取混进 applyItemReward 的账 */
    S.lockUntil = 0;
    calls.length = 0;
    frames(2);
    const got1 = calls.filter((c) => c.fn === "applyItemReward");
    assert.strictEqual(got1.length, 1, "全灭之后脚边站两帧，发放口收了几份奖励（应为 1）：锁放了，闸却没接上？");
    assert.deepStrictEqual(got1[0].r, M.PACK_REWARD, "加厚数值半路被改写：玩家拿到的和表里定的分家了");
    assert.ok(st.opened.indexOf(cache.id) !== -1, "开了却没记 opened 账：重进本界箱笼会长回来");
    assert.ok(!S.ents.some((e) => e === cache), "开了还站在图上：consume 撤人那一步没走到");
    assert.strictEqual(GAME.stats.packsCleared, 1, "生涯账没 +1：图鉴「群居习性」那句「已破 N 群」与解锁判定都认这一笔");
    assert.ok(logLines().some((m) => /🤝 守圈已散，箱笼开了/.test(m)), "开闸没出声");

    /* 重进本界：战死的成员与开过的箱笼都不该长回来（cleared/opened 两本既有的账） */
    GameMap.ensure(true);
    const S2 = GameMap.state;
    assert.ok(!S2.ents.some((e) => e.id === cache.id), "开过的箱笼重进本界长回来了");
    ring.forEach((mate) => assert.ok(!S2.ents.some((e) => e.id === mate.id), `${mate.id} 战死后重进本界又站回岗位`));
});

test("🤝 搭话与猜拳：领头跟前站满三秒真递拳，赢了随从散伙——三条账一条不进，箱笼照旧不开", () => {
    const M = globalThis.GameMapData;
    let got = null;
    for (const cycle of [0, 1, 2, 3, 4, 5, 6, 7]) {
        got = pickPack("rat", cycle);
        if (got) break;
    }
    assert.ok(got, "子鼠八个片区都摆不出箱笼：这条没有对象");
    const { S, cache, ring, lead } = got;
    assert.ok(lead, "圈里没有领头位（packLead）：搭话这一手没有对象");
    assert.ok(ring.length >= 2, `这一圈只有 ${ring.length} 只：随从少于 1 只，散伙无从谈起`);
    standBehindLead(S, cache, lead);

    const reqs = [];
    globalThis.openGamble = (req) => { reqs.push(req); return true; };
    try {
        calls.length = 0;
        frames(220, 16);                                  /* 3520ms，稳过那三秒：搭话→递拳一条链 */
        const req = reqs.find((r) => r.kind === "pack");
        assert.ok(req, "在领头跟前站了三秒，openGamble 一次都没被够到：watchPacks→invitePackGamble 这条链是断的");
        assert.strictEqual(reqs.length, 1, "站一次三秒就递了一屏的拳：watchPacks 不该逢人开口");
        assert.strictEqual(req.label, lead.emoji + " " + lead.label, `递拳的署名不是这一圈的领头：${req.label}`);
        assert.ok(!req.bestOf, `守藏那一手挂上了 bestOf=${req.bestOf}：三局两胜是作者拍给界兽那一手的，散随从照旧一局定`);
        assert.ok(!/[{}]|undefined|NaN/.test(req.ask), `邀局那句读不通：${req.ask}`);
        const talk = M.packLine("gregarious", "talk", { label: lead.label, ring: ring.length });
        assert.ok(talk && logLines().filter((m) => m === talk).length === 1,
            `搭话那句没真出声或出了两遍（应为恰好一句）：${JSON.stringify(logLines())}`);
        const ask = M.packLine("gregarious", "ask", { label: lead.emoji + " " + lead.label, ring: ring.length, follow: ring.length - 1 });
        assert.ok(ask && !/[{}]|undefined|NaN/.test(ask), "邀局那句话皮自己就带占位符");

        /* 赢一手：随从回家、领头留守；击杀/掉落/生涯三本账原地不动，锁由领头的续着 */
        const st = GAME.mapState.rat;
        const followers = ring.filter((e) => e !== lead);
        const before = { kills: st.kills, bonus: (st.bonus || []).length, packs: Number(GAME.stats.packsCleared) || 0 };
        calls.length = 0;
        req.onAnswer(1, "rock", "scissors");
        followers.forEach((f) => {
            assert.ok(!S.ents.some((e) => e === f), `${f.id} 散伙了还站在图上：赌注那句「随从散伙」是空话`);
            assert.ok(st.cleared.indexOf(f.id) !== -1, `${f.id} 散伙没进 cleared：换界重进它还会归队——「不算击杀」的另一半是「不会重铸」`);
        });
        assert.strictEqual(st.cleared.indexOf(lead.id), -1, "领头也进了 cleared：重进本界它就不站岗了，而锁的现算全靠它在图上");
        assert.ok(S.ents.some((e) => e === lead), "领头被一起散了：散伙的账算到了当家头上");
        assert.strictEqual(cache.locked, true, "领头还守着，箱笼却开了：「全灭才开」被猜拳抄了近道");
        assert.strictEqual(st.kills, before.kills, "散伙记了击杀：stake 那句「不算击杀」当场是假账");
        assert.strictEqual((st.bonus || []).length, before.bonus, "散伙掉了东西：那句「不掉东西」也是假账");
        assert.strictEqual(GAME.stats.packsCleared, before.packs, "散伙顺手把箱笼算破了一群：生涯账只认开闸那一下");
        const win = M.packLine("gregarious", "win", { label: lead.emoji + " " + lead.label, ring: 1, follow: followers.length });
        assert.ok(win && logLines().filter((m) => m === win).length === 1, "赢的那一句没真出声（或串了别的话皮）");
        assert.ok(!/[{}]|undefined|NaN/.test(win), `赢的那句读不通：${win}`);

        /* 一界一群只搭一次话：散完再站三秒，不该有第二拳 */
        calls.length = 0;
        frames(220, 16);
        assert.strictEqual(reqs.length, 1, "同一位领头把拳递了两遍：packTalked 那枚旗没落住");
        assert.strictEqual(logLines().filter((m) => m === talk).length, 0, "搭话那句又播了一遍");
    } finally {
        delete globalThis.openGamble;
    }
});

test("🤝 猜输与打平：随从一个都不散，下一拳也不再递；身边没了家眷的领头不开口", () => {
    const M = globalThis.GameMapData;
    /* ① 输一手：什么都不散，说什么都不动账 */
    let got = null;
    for (const cycle of [0, 1, 2, 3, 4, 5, 6, 7]) {
        got = pickPack("rat", cycle);
        if (got) break;
    }
    assert.ok(got, "子鼠八个片区都摆不出箱笼：这条没有对象");
    let { S, cache, ring, lead } = got;
    const st = GAME.mapState.rat;
    standBehindLead(S, cache, lead);
    let reqs = [];
    globalThis.openGamble = (req) => { reqs.push(req); return true; };
    try {
        frames(220, 16);
        const req = reqs.find((r) => r.kind === "pack");
        assert.ok(req, "站满三秒没递拳：输赢两条支路都得先有这一拳");
        const alive = S.ents.length;
        calls.length = 0;
        req.onAnswer(-1, "rock", "paper");
        assert.strictEqual(S.ents.length, alive, "猜输了也散了随从：赌局只该在赢的那一支动手");
        assert.strictEqual(st.cleared.length, 0, "猜输了还往 cleared 里写字：散伙是赢家的兑现，不是输家的安慰奖");
        assert.strictEqual(cache.locked, true, "猜输一圈人还站着，箱笼却开了");
        const lose = M.packLine("gregarious", "lose", { label: lead.emoji + " " + lead.label, ring: ring.length, follow: 0 });
        assert.ok(lose && logLines().some((m) => m === lose), "输的那一句没按名册的那张话皮说");
        frames(220, 16);
        assert.strictEqual(reqs.filter((r) => r.kind === "pack").length, 1, "输了一局还能马上再来一局：搭话是「一界一群搭一次话」，不是重开按钮");
    } finally {
        delete globalThis.openGamble;
    }

    /* ② 打平：同一支负向账——只换一句不同的话皮 */
    got = pickPack("rat", 0) || pickPack("rat", 1);
    assert.ok(got, "同上：这条没有对象");
    S = got.S; cache = got.cache; ring = got.ring; lead = got.lead;
    standBehindLead(S, cache, lead);
    reqs = [];
    globalThis.openGamble = (req) => { reqs.push(req); return true; };
    try {
        frames(220, 16);
        const req = reqs.find((r) => r.kind === "pack");
        assert.ok(req, "打平这条没够到拳");
        const alive = S.ents.length;
        const st2 = GAME.mapState.rat;
        calls.length = 0;
        req.onAnswer(0, "rock", "rock");
        assert.strictEqual(S.ents.length, alive, "打平也散了随从");
        assert.strictEqual(st2.cleared.length, 0, "打平往 cleared 里写了字");
        const draw = M.packLine("gregarious", "draw", { label: lead.emoji + " " + lead.label, ring: ring.length, follow: 0 });
        assert.ok(draw && logLines().some((m) => m === draw), "平的那一句没按名册的那张话皮说");
    } finally {
        delete globalThis.openGamble;
    }

    /* ③ 随从都打光了的领头不递拳：liveRing-1<=0 那道「赢面为空的拳不如不开」的闸 */
    got = pickPack("rat", 0) || pickPack("rat", 1);
    assert.ok(got, "同上：这条没有对象");
    S = got.S; cache = got.cache; ring = got.ring; lead = got.lead;
    S.ents = [cache, lead];                               /* 现算之前先只留这两尊：锁账不用动，量的只是邀局那道闸 */
    standBehindLead(S, cache, lead);
    reqs = [];
    globalThis.openGamble = (req) => { reqs.push(req); return true; };
    try {
        frames(220, 16);
        assert.strictEqual(reqs.length, 0, "身边一个家眷都没有的领头还递拳：赢了无东西可散，这一局赢面为空");
        assert.ok(lead.packTalked, "搭话照旧要开口（旗标落住），只是不开一局空的拳");
    } finally {
        delete globalThis.openGamble;
    }
});

test("🌊 湖的水深是纯派生账：四界逐格与自算岸距对拍、鱼住本片最深格、架闸当场重扫、一笔都不入档", () => {
    const M = globalThis.GameMapData;
    const KNOWN = new Set(Object.keys(M.T).map((k) => M.T[k]));
    let deepestSeen = 0;                    /* 四界十二片里最深的一格：渲染的整档压暗（dep≥4）要有对象才不是空转 */
    ["ox", "pig", "chicken", "dragon"].forEach((zid) => {
        [0, 1, 2].forEach((cycle) => {
            const tag = `${zid}#${cycle}`;
            const st = rebuild(zid, cycle);
            const grid = st.map.grid, want = depthAll(grid);
            assert.ok(st.map.depth, `${tag} 建图没留水深这本账：水栖那句「脚下水深」只能报 0，lore 的「水越深它游得越慢」继续当空头支票`);
            assert.strictEqual(st.map.depth.length, grid.length, `${tag} 水深账与地图不等长：下标一错，报的就是别人脚底下`);
            for (let i = 0; i < grid.length; i++) {
                if (grid[i] !== T.WATER) {
                    /* 「非水格必须 0」就是「不改图」的反护栏：水深是 grid 边上另起的一本账，不许往图上洒 */
                    assert.strictEqual(st.map.depth[i], 0, `${tag} 第 ${i} 格不是水却记了 ${st.map.depth[i]} 格深：水深账洒到岸上`);
                    continue;
                }
                assert.strictEqual(st.map.depth[i], want[i],
                    `${tag} 第 ${i} 格实现记水深 ${st.map.depth[i]}，测试从岸边推进来算的是 ${want[i]}：差一格，压暗的圈就错一圈`);
                if (want[i] > deepestSeen) deepestSeen = want[i];
            }
            grid.forEach((v, i) => assert.ok(KNOWN.has(v),
                `${tag} 第 ${i} 格的地块值 ${v} 不在 T 的名册里：深水长成了新 tile 就撞破「不新增地块」那条红线`));
            /* 鱼搬进本片最深的那几格（潭鲈「水田最深的那一格是它的屋」的兑现）：浅水片 argmax＝全片，不算挪 */
            st.ents.filter((e) => e.kind === "beast" && e.aquatic).forEach((b) => {
                const c = cellOf(b), i = tileI(c);
                assert.strictEqual(grid[i], T.WATER, `${tag} ${b.label} 是水栖却站上了非水格`);
                let md = 0;
                pondAt(grid, c).cells.forEach((j) => { if (st.map.depth[j] > md) md = st.map.depth[j]; });
                assert.strictEqual(st.map.depth[i], md,
                    `${tag} ${b.label} 站在深 ${st.map.depth[i]} 的格上，它那片水最深处在 ${md}：「最深的那一格是它的屋」还没兑现`);
            });
            assert.ok(!JSON.stringify(GAME.mapState[zid] || {}).includes("depth"),
                `${tag} 水深账进了本界存档：它是每次建图现算的派生账，落盘就是把一池死水存进了档`);
        });
    });
    assert.ok(deepestSeen >= 4, `四界十二片最深只到 ${deepestSeen} 格：dep≥4 的整档压暗从没对象，「深水」又成了名词不成图面`);

    /* 架闸重扫：⚓ 渡口把水格改成 PATH 之后，那几格的深度必须当场归零——不重扫就是桥面还挂着深水牌。
       门账记在 chapterState（GAME.mapState.ox）那本档上，build 照它写回 PATH，拧这一本才叫「读档重进」 */
    const st = rebuild("ox", 0);
    assert.ok(st.map.river, "丑牛没有障带：这一手没有桥可架");
    GAME.mapState.ox.gateOpen = 1;
    GameMap.ensure(true);
    const S2 = GameMap.state, want2 = depthAll(S2.map.grid);
    S2.map.river.gate.forEach((i) => {
        assert.strictEqual(S2.map.grid[i], T.PATH, "架开的闸口重进本界没铺上桥面");
        assert.strictEqual(S2.map.depth[i], 0, `闸口格 ${i} 已是桥面，水深账却还记着 ${S2.map.depth[i]}：架闸后没重扫派生账`);
    });
    for (let i = 0; i < S2.map.grid.length; i++)
        assert.strictEqual(S2.map.depth[i], want2[i], `丑牛架闸那片第 ${i} 格与按新图重算的岸距对不上：重扫只扫了闸口那一圈`);
});

/* ---------- 🏺 埋物 ＋ 🐾 寻兽：委托一的另两副面孔（2026-10-14）----------
   两副都得真跑一遍：村民那句话里的每一个数要能从地上量回来，交账那一手必须走引擎认的路径。
   硬币分段（npctalk 的 pickQuestKind）：0.6 → 🏺，0.7 → 🐾。
   对话桩比旧那副多一件事：把写进 .npc-text 的整句收进 said[]，于是「台词里的那个数」能直接对拍，
   而不是只验「链子没断」。打字机靠 setInterval，同步用例里只会命中 advance() 那一支（补完整句）。 */
const NPC_ENT = { id: "npc", kind: "npc", emoji: "🐭" };
function talkKit() {
    const doc = globalThis.document;
    const said = [];
    const capturer = () => {
        const o = { style: {} };
        let v = "";
        Object.defineProperty(o, "textContent", {
            get: () => v,
            set: (nv) => { v = nv; if (nv) said.push(String(nv)); }
        });
        return o;
    };
    doc.createElement = () => ({
        innerHTML: "", textContent: "", style: {},
        classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
        addEventListener: noop,
        querySelector: (sel) => (sel === ".npc-text" ? capturer() : { textContent: "", style: {} })
    });
    doc.body = { appendChild: noop };
    const Talk = requireFresh("../js/map/npctalk.js");
    const press = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
    const finish = () => {
        for (let i = 0; i < 160 && Talk.isTalking(); i++) press("Space");
        assert.ok(!Talk.isTalking(), "连续按 Space 应能说完对话");
    };
    return {
        Talk, said, finish,
        coin: (v) => { Math.random = () => v; },
        undo: () => {
            Math.random = realRandom;
            while (Talk.isTalking()) press("Escape");
            delete doc.createElement; delete doc.body;
            delete globalThis.GameNpcTalk;
        }
    };
}
/* 12 章 × 3 片里挑第一片满足条件的山野：挑不出就是红——「宁缺毋滥」不等于整条链没对象 */
function findSlice(pred) {
    for (const zid of ZODIAC) {
        for (const cycle of [0, 1, 2]) {
            const S = rebuild(zid, cycle);
            if (pred(S)) return { S, zid, cycle };
        }
    }
    return null;
}
/* 方位词禁区：题面只给地形特征＋实距。"东西"是名词（俺埋了一样东西），不是方位——摘掉再查单字 */
const noBearing = (s) => !/[东南西北]/.test(String(s).replace(/东西/g, ""));

test("🏺 埋物委托：话里的数与地上那一格对得上 → 挖着才结 → 复命得一把 → 挖过不再开口", () => {
    const kit = talkKit();
    const M = globalThis.GameMapData;
    try {
        const got = findSlice(() => GameMap.digReady());
        assert.ok(got, "12 章 × 3 片里一处都埋不开：这道题从未进过候选池，玩家一辈子碰不上 🏺");
        const { S, zid } = got;
        const ms = GAME.mapState[zid];
        kit.coin(0.6);
        assert.ok(kit.Talk.open(NPC_ENT), "首谈应能打开");
        kit.finish();
        assert.strictEqual(ms.keyQuest, 1, "首谈结束应接下委托");
        assert.strictEqual(ms.questKind, "dig", "硬币 0.6 应落埋物变体");

        /* 落笔即定死：答案格进那本复原账，场上只许立着一枚 */
        const recs = (ms.bonus || []).filter((b) => b.kind === "buried");
        assert.strictEqual(recs.length, 1, `bonus 账里躺着 ${recs.length} 条埋物记录：重进本界就说不清埋的是哪一格`);
        const rec = recs[0];
        assert.ok(M.DIG[rec.fam], `埋物族「${rec.fam}」不在 DIG 名册里：村民那句地形话没有出处`);
        assert.ok(rec.cands >= 2, `候选只有 ${rec.cands} 处：只有一处时「离村口最远的那一处」是句空话`);
        assert.ok(rec.steps >= 6, `那一格离村口 ${rec.steps} 步：出门五步就挖着的东西没有「寻」这一手`);
        const pots = S.ents.filter((e) => e.kind === "buried");
        assert.strictEqual(pots.length, 1, "场上埋物实体不是 1 枚");
        assert.deepStrictEqual(cellOf(pots[0]), { x: rec.x, y: rec.y }, "场上那一枚站的不是记录里那一格");
        assert.strictEqual(pots[0].id, rec.id, "实体 id 与记录 id 分家：挖完那笔账复原不回来");

        /* 台词与读数同出一处：话里的地形、处数、步数必须就是这一枚答案格的 */
        const info = GameMap.buriedInfo();
        assert.strictEqual(info.fam, rec.fam, "村民口中的族与埋下的那一枚不是同一族");
        assert.strictEqual(info.cands, rec.cands, "村民说的处数与记录里的处数分家");
        assert.strictEqual(info.steps, rec.steps, "村民说的步数与记录里的步数分家");
        const ask = kit.said[kit.said.length - 1];
        assert.ok(ask.indexOf(info.where) !== -1, `村民没把地形那半句说出口：${ask}`);
        assert.ok(ask.indexOf(info.cands + " 处") !== -1, `题面里的处数不是 ${info.cands}：${ask}`);
        assert.ok(ask.indexOf(info.steps + " 步") !== -1, `题面里的步数不是 ${info.steps}：${ask}`);
        assert.ok(!/[{}]|undefined|NaN/.test(ask), `话皮没喂齐：${ask}`);
        assert.ok(noBearing(ask), `题面里冒出了方位词（这套口径只给地形特征＋实距）：${ask}`);

        /* 交账走真实接触路径：站上去那一帧才结 errand，钥匙不在地上发 */
        assert.ok(!ms.errand, "还没挖就记了交账");
        standNextTo(S, pots[0]);
        frames(2);
        assert.strictEqual(ms.errand, 1, "挖着那一格没结委托账");
        assert.ok(ms.opened.indexOf(rec.id) !== -1, "这一罐没记进本片账：重进本界会再埋一次");
        assert.ok(!S.ents.some((e) => e.kind === "buried"), "罐子还站在场上");
        assert.strictEqual(ms.inv.key, 0, "没回去复命不该给钥");
        const told = logLines().filter((t) => /^🏺 /.test(t));
        assert.strictEqual(told.length, 1, `挖那一手念了 ${told.length} 句（应为 1）：${told.join(" / ")}`);
        assert.ok(told[0].indexOf(M.DIG_FRAME.found) !== -1, "挖着那句不是表里那一句：" + told[0]);
        assert.ok(told[0].indexOf("回去寻那位村民复命") !== -1, "挖着之后没指回复命那一手：" + told[0]);

        assert.ok(kit.Talk.open(NPC_ENT), "挖着之后回去应能开口");
        kit.finish();
        assert.strictEqual(ms.keyQuest, 2, "复命应完成委托");
        assert.strictEqual(ms.inv.key, 1, "复命应授铜生肖钥");
        assert.ok(kit.Talk.open(NPC_ENT));
        kit.finish();
        assert.strictEqual(ms.inv.key, 1, "一章只发一把钥");

        assert.strictEqual(GameMap.digReady(), false, "已经挖过的那一片还能再出题：同一界会埋第二罐");
        GameMap.ensure(true);
        assert.ok(!GameMap.state.ents.some((e) => e.kind === "buried"), "挖过的罐子重进本界又站回来了");
    } finally { kit.undo(); }
});

test("🐾 寻兽委托：靶只钉一只且重进本界不改口 → 蹲错那只不算交账 → 蹲对了才结 → 复命得钥", () => {
    const kit = talkKit();
    try {
        const got = findSlice((S) => GameMap.quarryReady() &&
            S.ents.filter((e) => e.kind === "beast" && !e.flee).length >= 2);
        assert.ok(got, "12 章 × 3 片挑不出「解得开、且有两只不躲人」的一片：这条链没对象，或寻兽从未进候选池");
        const { zid } = got;
        const ms = GAME.mapState[zid];
        kit.coin(0.7);
        assert.ok(kit.Talk.open(NPC_ENT), "首谈应能打开");
        kit.finish();
        assert.strictEqual(ms.keyQuest, 1, "首谈结束应接下委托");
        assert.strictEqual(ms.questKind, "beast", "硬币 0.7 应落寻兽变体");

        const marked = GameMap.state.ents.filter((e) => e.kind === "beast" && e.quarry);
        assert.strictEqual(marked.length, 1, `靶钉在 ${marked.length} 只身上：村民点的是「那一只」，不是那几种`);
        const q0 = marked[0];
        assert.strictEqual(GameMap.quarryInfo().label, (q0.emoji || "") + " " + q0.label, "村民那句与钉住的那只对不上脸");
        const ask = kit.said[kit.said.length - 1];
        assert.ok(ask.indexOf(q0.label) !== -1, `题面里没点名是哪一只：${ask}`);
        assert.ok(!/[{}]|undefined|NaN/.test(ask), `话皮没喂齐：${ask}`);
        assert.ok(noBearing(ask), `题面里冒出了方位词：${ask}`);

        /* 靶那一身不入档（与 scouted／packTalked 同族）：靠建图按同一把尺重钉，所以「不改口」要当场验 */
        GameMap.ensure(true);
        const re = GameMap.state.ents.filter((e) => e.kind === "beast" && e.quarry);
        assert.strictEqual(re.length, 1, "重进本界后靶没重新钉住：玩家照村民那句话去找，场上却没有那一只");
        assert.strictEqual(re[0].beast, q0.beast, "重进本界换了脸：同一张图、同一把尺不该挑中另一只");

        const S2 = GameMap.state, q = re[0];
        const wrong = S2.ents.find((e) => e.kind === "beast" && e !== q && !e.flee);
        assert.ok(wrong, "这一片只剩一只不躲人的界兽：负例没有对象");
        sitBeside(S2, wrong); isolate(S2, wrong);
        calls.length = 0;
        frames(220, 16);
        assert.strictEqual(wrong.scouted, true, "挨着站了三秒没报家底：蹲看这一手本身坏了");
        assert.ok(!ms.errand, "蹲错了它也算交账：靶成了摆设");
        assert.strictEqual(logLines().filter((t) => /钥匙在村民手上/.test(t)).length, 0, "蹲错那一只却念出了结账单");

        sitBeside(S2, q); isolate(S2, q);
        calls.length = 0;
        frames(220, 16);
        assert.strictEqual(q.scouted, true, "蹲对了它却没报家底");
        assert.strictEqual(ms.errand, 1, "蹲对了那一身，委托账还没结");
        const told = logLines().filter((t) => /钥匙在村民手上/.test(t));
        assert.strictEqual(told.length, 1, `结账单念了 ${told.length} 遍（应为 1）`);
        assert.ok(told[0].indexOf(q.label) !== -1, "结账单里没点名是哪一只：" + told[0]);

        assert.ok(kit.Talk.open(NPC_ENT), "带着那句话回去应能开口");
        kit.finish();
        assert.strictEqual(ms.keyQuest, 2, "复命应完成委托");
        assert.strictEqual(ms.inv.key, 1, "复命应授铜生肖钥");
        assert.ok(kit.Talk.open(NPC_ENT));
        kit.finish();
        assert.strictEqual(ms.inv.key, 1, "一章只发一把钥");
    } finally { kit.undo(); }
});

test("🏺 与 🐾 的闸门横扫 12 章 × 3 片：闸门亮着时读数自成一道题，闸门关着时绝不排这一形态", () => {
    const kit = talkKit();
    const M = globalThis.GameMapData;
    let digHit = 0, beastHit = 0;
    const closed = [];
    const perZid = {};
    try {
        ZODIAC.forEach((zid) => {
            perZid[zid] = [0, 0];
            [0, 1, 2].forEach((cycle) => {
                const tag = `${zid}#${cycle}`;
                rebuild(zid, cycle);
                const d = GameMap.digReady(), b = GameMap.quarryReady();
                if (d) {
                    digHit++; perZid[zid][0]++;
                    const info = GameMap.buriedInfo();
                    assert.ok(M.DIG[info.fam] && info.where, `${tag} digReady 亮着却读不出这一族的话皮：题面会印成「的那几处」`);
                    assert.ok(info.cands >= 2, `${tag} 候选 ${info.cands} 处也敢出题：「最远的那一处」在只有一处时不作数`);
                    assert.ok(info.steps >= 6, `${tag} 那一格离村口 ${info.steps} 步：这道题没有「寻」这一手`);
                    assert.ok(noBearing(info.where), `${tag} 地形话皮里含方位词：这套口径只给地形特征`);
                }
                if (b) {
                    beastHit++; perZid[zid][1]++;
                    const info = GameMap.quarryInfo();
                    assert.ok(info.label && !/[{}]|undefined|NaN/.test(info.label),
                        `${tag} 寻兽闸门亮着，读数却是空的：${JSON.stringify(info)}`);
                }
                if (!d && !b) closed.push(tag);
            });
        });

        /* 两枚闸门都关着的那一片：硬币落在「寻物」那一段也必须回落，不开一张没地方交的单 */
        if (closed.length) {
            const [zid, cycle] = closed[0].split("#");
            rebuild(zid, Number(cycle));
            const ms = GAME.mapState[zid];
            kit.coin(0.6);
            assert.ok(kit.Talk.open(NPC_ENT), "首谈应能打开");
            kit.finish();
            assert.ok(ms.questKind !== "dig" && ms.questKind !== "beast",
                `${closed[0]} 两枚闸门都关着，村民却排出了 ${ms.questKind}：那是一张交不了的单`);
        }
    } finally { kit.undo(); }
    /* 下面两个数是 2026-10-14 实测的：🏺 25/36 片、🐾 23/36 片（闸门按真数据筛，不是硬凑）。
       取下界而不是等号：生成器往哪里挪一格候选池不该让这条变红，但"某一副面孔从此碰不上"必须变红。 */
    assert.ok(digHit >= 20, `12 章 × 3 片只有 ${digHit} 片埋得开（上一轮实测 25）：🏺 正在变成碰不上的形态`);
    assert.ok(beastHit >= 18, `12 章 × 3 片只有 ${beastHit} 片寻得着（上一轮实测 23）：🐾 正在变成碰不上的形态`);
    /* 逐章下限只有一条：这三片山野里至少排得进一副"找"的差事。
       各章偏哪一副由地形决定（狗界三片都埋不开、马／猴／鸡／猪三片都寻不着），那不该算红 */
    ZODIAC.forEach((z) => assert.ok(perZid[z][0] + perZid[z][1] >= 1,
        `${z} 三片里两枚闸门全关着：这一界的委托一永远只有砍与跑腿两副面孔`));
});

/* ---------- 2026-10-19 剧情卡／弹窗压在地图那一层：真跑一帧的余烬闸 ----------
   作者连着两轮报障（"左上角烟花"→"框下面又冒出个圈"），而 rules.test 那几条只量源码字符串：
   源码里有那道闸、跑起来却没生效（fxOn 少一个 && 、扫帚挂回 fxOn、换算写反）它照样全绿。
   这一条用本文件那套 canvas/DOM/rAF 桩真把 render 帧泵起来，量的是挂没挂上、拆没拆干净。 */
test("🧯 渲染实测：剧情卡或弹窗压上来那一帧，地图余烬一枚都不挂，旧锚整批拆", () => {
    globalThis.uiOpts = { skillFx: true };
    const at = [], swept = [];
    globalThis.GameFx = {
        auraEmbersAt: (key, x, y, kind, color) => at.push({ key, x, y, kind, color }),
        auraSweepMap: (keep) => swept.push(new Set(keep)),
        auraStopMap: () => {}
    };
    /* 迷雾先关掉：litNow 在没有雾时恒真，这样"杂兵没挂上"只能归因于阶位那道闸，
       不会因为"它正好在黑暗里"而假绿 */
    GameMap.setFogEnabled(false);
    GameMap.show();
    const S = GameMap.state;
    /* 余烬层每帧要量主画布在视口里的位置（那块覆盖 canvas 是 fixed，吃视口坐标） */
    document.getElementById("map-canvas").getBoundingClientRect = () => ({ left: 0, top: 0 });
    const nv = document.getElementById("narrative-view");
    nv.classList.add("d-none");                    /* 桩里默认没这个类：先摆成"剧情卡收着" */
    S.ents.push(
        { kind: "enemy", id: "oracle-king", tier: "king", emoji: "👑", label: "鼠王", x: S.player.x, y: S.player.y, phase: 0 },
        { kind: "enemy", id: "oracle-mob", tier: "normal", emoji: "🐭", label: "普通老鼠", x: S.player.x + 20, y: S.player.y, phase: 0 });

    frames(2);
    assert.ok(at.some(a => a.key === "map:oracle-king"),
        "王座那一圈余烬没挂上：阶位存在感辉光整层断了（或那道闸写反了）");
    assert.ok(!at.some(a => a.key === "map:oracle-mob"),
        "普通杂兵也挂上了余烬：几十只凑一片亮处就是作者报的那一发烟花");
    const king = at.find(a => a.key === "map:oracle-king");
    assert.ok(king.color === "#b08a3e", `王座的余烬色又不再是阶位环色（实测 ${king.color}）：那份灰兜底会被杂兵继承`);

    /* 剧情卡摘掉 d-none＝章节卡正压着：同一批实体，一枚都不许新挂，且扫帚要拿空集去拆旧锚 */
    at.length = 0; swept.length = 0;
    nv.classList.remove("d-none");
    frames(2);
    assert.strictEqual(at.length, 0,
        `剧情卡压着时仍挂了 ${at.length} 枚（${at.map(a => a.key).join()}）：那块全屏画布会把火星直接落在章节标题脸上（剧情层只有 z 10/12）`);
    assert.ok(swept.length && swept[swept.length - 1].size === 0,
        "剧情卡压着时扫帚没拿空集跑一遍：上一帧那串火星会在框底下永远不散（这就是「框下面又冒出个圈」）");

    /* 弹窗那一态：地图没收起、窗口盖在上面，同样一枚都不挂 */
    nv.classList.add("d-none");
    at.length = 0;
    const qs = globalThis.document.querySelector;
    globalThis.document.querySelector = (sel) => (sel === ".modal.show" ? {} : null);
    frames(2);
    globalThis.document.querySelector = qs;
    assert.strictEqual(at.length, 0, `弹窗压着时挂了 ${at.length} 枚：规则书/图鉴开着，火星照旧喷在弹窗脸上`);

    /* 第三形态（2026-10-19 面板复验抓到的，`.modal.show` 那一腿盖不住它）：
       ⚙️ 设置／跳章／伤害预估是 .game-pop-panel（fixed z1055），只挂 d-none、从不带 .modal.show。
       2026-10-21 余烬画布已降到 z1048（低于 1055），但浮层之外仍会露出火星，这道闸继续按
       「看得见的浮层」问，不按层级问。 */
    at.length = 0;
    const qsa = globalThis.document.querySelectorAll;
    const pop = (shown) => ({ classList: { contains: (c) => (c === "d-none" ? !shown : false) } });
    globalThis.document.querySelectorAll = (sel) => (sel === ".game-pop-panel" ? [pop(false), pop(true)] : []);
    frames(2);
    assert.strictEqual(at.length, 0,
        `设置浮层摊开时挂了 ${at.length} 枚：那三块 .game-pop-panel 只挂 d-none，漏了它等于 ⚙️ 开着火星照旧喷在面板脸上`);
    /* 反证：三块浮层都收着（d-none）时这道闸必须仍然敞开，否则上面那一腿是恒真的假绿 */
    globalThis.document.querySelectorAll = (sel) => (sel === ".game-pop-panel" ? [pop(false), pop(false)] : []);
    at.length = 0;
    frames(2);
    assert.ok(at.some(a => a.key === "map:oracle-king"),
        "三块浮层全收着却不挂余烬：d-none 判反了，这道闸把辉光整层焊死");
    globalThis.document.querySelectorAll = qsa;

    /* 反向：盖着的那层撤掉后辉光要回来，否则这道闸把存在感辉光整层焊死了 */
    at.length = 0;
    frames(2);
    assert.ok(at.some(a => a.key === "map:oracle-king"), "剧情卡／弹窗收起后余烬没回来：闸把辉光一起焊住了");
    delete globalThis.GameFx;
    delete globalThis.uiOpts;
});

/* 光环那一圈：addFx 的 t0 有十条腿是事件里现取的 performance.now()，它比 rAF 递给 step 的 ts 新，
   于是 (ts-t0)/dur 是负数、ease 也是负数、半径 6+(r1-6)*ease 直接穿零——浏览器抛 IndexSizeError，
   整帧渲染当场断掉（2026-10-23 浏览器面板实测复现）。这里用假时钟把那个倒挂钉死成可跑用例。 */
test("◯ 光环半径不吃倒挂的时钟：t0 抢在帧 ts 之前时 arc 不许抛，那一圈照样长到该到的地方再散", () => {
    GameMap.show();
    const S = GameMap.state;
    const ctx = document.getElementById("map-canvas").getContext("2d");
    const rings = [], all = [];
    const oldArc = ctx.arc, oldStroke = ctx.stroke;
    let lastR = null;
    ctx.arc = function (x, y, r) {
        all.push(r);
        if (!(r >= 0)) throw new Error("IndexSizeError: arc radius " + r);
        lastR = r;
    };
    /* 只认「用描边画出来的那枚 #f0f 圈」：毒格牌与神社光晕都是 fill，留着上一帧的 strokeStyle 也不算；
       水纹虽是 stroke 但用的是它自己的 rgba 色。整帧只有 fx 那一段会拿 #f0f 去 stroke。 */
    ctx.stroke = function () {
        if (this.strokeStyle === "#f0f" && lastR !== null)
            rings.push({ r: lastR, a: this.globalAlpha, lw: this.lineWidth });
    };
    try {
        /* 打在帧钟之前 100ms 的"未来戳"：真实场景是按键/接触事件里 addFx(..., performance.now())，
           下一帧的 ts 还没追上它。r1=96／dur=620 与 :427 那三枚界光环同一档。 */
        S.fx.push({ x: S.player.x, y: S.player.y, color: "#f0f", r1: 96, dur: 620, lw: 3, t0: fakeTs + 100 });
        frames(2);
        assert.ok(rings.length, "光环压根没被画出来：这条用例是在量一段死代码");
        assert.strictEqual(rings[0].r, 6, `起步那一帧的半径本该停在 6（q 被夹到 0），实测 ${rings[0].r}：要么倒挂没夹住，要么扩张曲线被写死了`);
        assert.ok(rings.every((g) => g.a >= 0 && g.a <= 1), "透明度出了 [0,1]：q 没夹住，淡入淡出走的是负数档");
        assert.ok(rings.every((g) => g.lw > 0), "线宽被算成 0 或负数：q 没夹住");

        /* 反证之一：夹住不等于永不画——继续跑到 dur 用尽，那一圈必须长到接近 r1，然后自己散掉 */
        frames(48);
        const max = Math.max.apply(null, rings.map((g) => g.r));
        assert.ok(max > 90, `跑到最后才扩到 ${max}：夹住 q 把扩张一起夹没了`);
        assert.ok(rings.every((g) => g.r >= 6 && g.r <= 96), `半径出了 [6,96]（实测 ${Math.min.apply(null, rings.map(g => g.r))}~${max}）`);
        assert.ok(!S.fx.some((f) => f.color === "#f0f"), "dur 用尽后那枚光环没被回收：会永远在原地散不掉");
        assert.ok(all.every((r) => r >= 0), "同帧另有 arc 半径为负：家族扫描漏了一处");
    } finally {
        ctx.arc = oldArc;
        ctx.stroke = oldStroke;
    }
});

/* =========================================================
 * 📖 章末回头账 + 🌫 雾里替你点灯（2026-10-24）
 * 前者只读引擎已有的三本账，后者借的全是既有那几把尺（灯圈半径、干净草走位、话皮填法）
 * ========================================================= */
test("📖 章末回头账：三本账各问各的读点，不在这一界的图上就一个字不说", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    S.ents = [
        { kind: "chest", x: 10, y: 10 }, { kind: "chest", x: 20, y: 20 },
        { kind: "grove", x: 30, y: 30 }
    ];
    st.laidBeasts = ["toad", "sparrow", "scorpion"];
    st.metBeasts = ["toad"];
    st.groves = 1;
    const line = GameMap.chapterMissedLine("rat");
    assert.ok(line.indexOf("2 只箱子没开") !== -1, "箱子那一本没算进去：" + line);
    assert.ok(line.indexOf("2 只界兽没见着") !== -1, "界兽那一本没算进去：" + line);
    assert.ok(line.indexOf("1 颗果子没摘") !== -1, "果子那一本没算进去：" + line);
    /* 果子读的是配额而不是场上树数：摘满两回之后，树还站着也不算欠 */
    st.groves = globalThis.GameMapData.GROVE_QUOTA;
    assert.strictEqual(GameMap.chapterMissedLine("rat").indexOf("果子"), -1, "摘满之后那句还欠着果子");
    /* 账结清了要明说"干净"，而不是沉默——玩家分不清"没欠"与"没算"。
       泉眼那一本也得先饮满（实撒几眼就饮几眼），否则这句"干净"底下还欠着水 */
    st.springs = st.springTotal || 0;
    S.ents = [];
    st.laidBeasts = ["toad"]; st.metBeasts = ["toad"];
    assert.ok(GameMap.chapterMissedLine("rat").indexOf("干净") !== -1, "一样都不欠时没给一句收口");
    /* 别的界冒充不了这一界：回看目录、跨章之后读的是别的界的账 */
    assert.strictEqual(GameMap.chapterMissedLine("ox"), "", "拿着别的界的账冒充这一界");
    GameMap.resetAll(true);
    assert.strictEqual(GameMap.chapterMissedLine("rat"), "", "地图没建也报了一笔账");
});

/* ---------- 🧾 一路总账（2026-10-25）：只在终章那一句后面追加 ----------
   与 📖 同一套账、同一批读点：界兽＝laid 减 met、果子＝配额减已用、
   泉眼＝build 写下的实撒眼数（springTotal）减已饮。刻意不报的三样：箱子／树／鱼量不到，不写 0。
   泉眼能报，是因为 springTotal 那一个实数跟着册子走；没这个键的旧档按 0 算，不按配额凭空补。 */
test("🧾 一路总账：只在终章追加，只数真建过的界，量不到的另三样不许凑数", () => {
    const M = globalThis.GameMapData;
    const S = rebuild("dragon", 0);
    assert.strictEqual(S.zid, "dragon");
    S.ents = [];
    /* 前面一界都没建过时不许拿终章自己的账冒充"这一路" */
    assert.strictEqual(GameMap.chapterMissedLine("dragon").indexOf("🧾"), -1,
        "前面一界都没建过，却替这一路报了一笔总账");
    /* 鼠真建过（3 张脸只见过 1 张、果没动、两眼泉一眼没饮），牛建过且账已清，兔没建过（laidBeasts 空） */
    GAME.mapState.rat = { laidBeasts: ["toad", "sparrow", "scorpion"], metBeasts: ["toad"], springs: 0, springTotal: 2 };
    GAME.mapState.ox = { laidBeasts: ["owl"], metBeasts: ["owl"], groves: M.GROVE_QUOTA, springs: M.SPRING_QUOTA, springTotal: M.SPRING_QUOTA };
    GAME.mapState.rabbit = { laidBeasts: [] };
    const line = GameMap.chapterMissedLine("dragon");
    /* 判据只认 🧾 那一行：终章自己的 📖 也在这段文字里，拿整段匹配会让「泉眼」被界内账冒充 */
    const road = line.split("\n").filter((l) => l.indexOf("🧾") === 0).join("\n");
    assert.ok(line.indexOf("🧾 一路的账") !== -1, "终章那句后面没跟一路总账：" + line);
    assert.ok(road.indexOf("2 只界兽没照面") !== -1, "界兽那一本没算进去（laid 减 met）：" + road);
    assert.ok(road.indexOf(`2 颗果子没摘`) !== -1, "鼠界那本果子配额没算进去：" + road);
    assert.ok(road.indexOf("2 眼泉没饮") !== -1, "鼠界那两眼泉没算进去（springTotal 减 springs）：" + road);
    assert.strictEqual(road.indexOf("3 颗"), -1, "没建过的界被按配额凭空补了一笔：" + road);
    assert.strictEqual(road.indexOf("只箱子"), -1, "总账里混进了箱子：出了本界没有场，那个数只能靠猜");
    /* 兔（没建过）没有 springTotal：不许按配额再补两眼，总数就该是 2 而不是 4 */
    assert.strictEqual(road.indexOf("4 眼"), -1, "没建过的界按配额补了两眼泉：" + road);
    /* 账清了要明说走了几界，不是沉默 */
    GAME.mapState.rat.metBeasts = ["toad", "sparrow", "scorpion"];
    GAME.mapState.rat.groves = M.GROVE_QUOTA;
    GAME.mapState.rat.springs = M.SPRING_QUOTA;
    const clean = GameMap.chapterMissedLine("dragon");
    assert.ok(clean.indexOf("前面 2 界走得干净") !== -1, "账清之后没给一句收口（兔没建过，不许算进那个数）：" + clean);
    const cleanRoad = clean.split("\n").filter((l) => l.indexOf("🧾") === 0).join("\n");
    assert.strictEqual(cleanRoad.indexOf("眼泉没饮"), -1, "账清那句又报了一眼泉的欠账：" + cleanRoad);
    /* 非终章不追加：那一句是这一界的账，不是这一路的 */
    rebuild("rat", 0);
    assert.strictEqual(GameMap.chapterMissedLine("rat").indexOf("🧾"), -1, "中间哪一界的完结卡也散了一路的账");
});

/* ---------- 📊 这一界走亮了百分之几（2026-10-26）----------
   这本账记的是"走过没有"，只认永久记忆层（S.fog）：当前视野（S.fov）挪开就散，不能当走过的证明。
   分母只数能走的格——墙与界外永远不亮，算进分母的话，一格没走的界也会被说成"走了一半"。
   雾关着就没有这本账（记忆层不在判定里），一个字都不说；不在本界也不许拿别的界的图冒充。 */
test("📊 走亮多少：分母只数能走的格、亮几格算几格，雾关着与不在本界都不说", () => {
    const M = globalThis.GameMapData;
    GameMap.setFogEnabled(true);   /* 前面几条探针用例把雾关了：这一条量的就是记忆层 */
    const S = rebuild("rat", 0);
    const n = M.MAP_W * M.MAP_H;
    assert.ok(S.fog && S.fog.length === n, "重建之后没有记忆层：这一条演不起来");
    const walk = [];
    for (let ty = 0; ty < M.MAP_H; ty++) {
        for (let tx = 0; tx < M.MAP_W; tx++) if (GameMap.walkableTile(tx, ty)) walk.push(ty * M.MAP_W + tx);
    }
    assert.ok(walk.length > 0, "这一界没有可走的格：分母立不起来");
    /* ① 全亮＝100%，且要明说"没有哪一格还黑着" */
    S.fog.fill(1);
    assert.ok(GameMap.chapterMissedLine("rat").indexOf("这一界你走亮了 100%——没有哪一格还黑着。") !== -1,
        "整幅图都亮了，没报 100%：" + GameMap.chapterMissedLine("rat"));
    /* ② 只点亮"能走"的那几格、墙一格不亮：仍然 100%——分母里混进墙，这一条就掉下来 */
    S.fog.fill(0);
    walk.forEach((i) => { S.fog[i] = 1; });
    assert.ok(GameMap.chapterMissedLine("rat").indexOf("走亮了 100%") !== -1,
        "只点亮可走格时没报 100%（分母把墙也算进去了？）：" + GameMap.chapterMissedLine("rat"));
    /* ③ 亮一半就是一半：不是"要么 0 要么 100"的两档开关 */
    S.fog.fill(0);
    walk.slice(0, Math.floor(walk.length / 2)).forEach((i) => { S.fog[i] = 1; });
    const half = GameMap.chapterMissedLine("rat");
    const m = half.match(/走亮了 (\d+)%/);
    assert.ok(m, "亮了一半却连一个百分数都没有：" + half);
    assert.ok(Number(m[1]) >= 45 && Number(m[1]) <= 55, "亮了一半报的不是一半（现读 " + m[1] + "%）：" + half);
    /* ④ 全黑就是 0%，不许被四舍五入抬起来 */
    S.fog.fill(0);
    assert.ok(GameMap.chapterMissedLine("rat").indexOf("这一界你走亮了 0%。") !== -1,
        "一格没亮没报 0%：" + GameMap.chapterMissedLine("rat"));
    /* ⑤ 雾关着就没有这本账：记忆层根本不参与判定，别拿一张没人维护的位图凑数 */
    GameMap.setFogEnabled(false);
    assert.strictEqual(GameMap.chapterMissedLine("rat").indexOf("走亮了"), -1,
        "雾关着还报走亮比例：" + GameMap.chapterMissedLine("rat"));
    GameMap.setFogEnabled(true);
    /* ⑥ 不在本界就一个字都不说 */
    rebuild("ox", 0);
    assert.strictEqual(GameMap.chapterMissedLine("rat"), "", "拿着别的界的地图报这一界的走亮比例");
});

/* ---------- 💧 泉眼进两本账（2026-10-25）----------
   一眼泉是地图属性，出界就量不到：build 把实撒的眼数写进 springTotal，📖 与 🧾 都只问那一个数。
   钉三条：① 实撒几眼就欠几眼、饮过就减；② 一片没撒出泉的界不许凭空背两眼（旧档缺 springTotal）；
   ③ 同一界的 📖 与 🧾 同一个减法，不会一边"走得干净"一边又欠几眼。 */
test("💧 泉眼两头入账：📖 欠的是实撒眼数，🧾 读同一本册子，没这个键的旧档不补", () => {
    const order = globalThis.GameConst.CHAPTER_ORDER;
    const last = order[order.length - 1];
    let zid = null, spots = 0;
    for (const k of order) {
        if (k === last) continue;                    /* 终章自己那一界归 📖，🧾 只数它前面那些界 */
        const S = rebuild(k, 0);
        const n = (S.map.springSpots || []).length;
        if (n > 0) { zid = k; spots = n; break; }
    }
    assert.ok(zid, "终章之前没有一界撒得出泉眼：这一条演不起来");
    const st = GAME.mapState[zid];
    /* ① build 把实撒的眼数写进了这一界的册子（终章要摊旧界的账，只能靠这一个数） */
    assert.strictEqual(st.springTotal, spots, `${zid} 的 springTotal 与场上撒出来的眼数不同：出界之后这笔账就量不到了`);
    const S = GameMap.state;
    S.ents = [];
    st.springs = 0;
    const line = GameMap.chapterMissedLine(zid);
    assert.ok(line.indexOf(`${spots} 眼泉没饮`) !== -1, `📖 没报出这 ${spots} 眼泉：` + line);
    st.springs = spots;
    const done = GameMap.chapterMissedLine(zid);
    assert.strictEqual(done.indexOf("眼泉没饮"), -1, "饮满了还报泉眼：" + done);
    /* ② 旧档没有 springTotal：宁可不说，也不按配额凭空补两眼 */
    st.springTotal = 0;
    st.springs = 0;
    assert.strictEqual(GameMap.chapterMissedLine(zid).indexOf("泉"), -1,
        "旧档量不到泉眼数，却按配额凭空补了两眼");
    st.springTotal = spots;
    /* ③ 🧾 与 📖 同一个减法：同一界这边说欠，那边也欠；这边说清，那边也清 */
    rebuild(last, 0);
    GAME.mapState[zid] = { laidBeasts: ["toad"], metBeasts: ["toad"], groves: globalThis.GameMapData.GROVE_QUOTA, springs: 0, springTotal: spots };
    GameMap.state.ents = [];
    const road = GameMap.chapterMissedLine(last).split("\n").filter((l) => l.indexOf("🧾") === 0).join("\n");
    assert.ok(road.indexOf(`${spots} 眼泉没饮`) !== -1, "🧾 与 📖 不同账：界内欠着泉眼，总账里却没有：" + road);
    GAME.mapState[zid].springs = spots;
    const roadDone = GameMap.chapterMissedLine(last).split("\n").filter((l) => l.indexOf("🧾") === 0).join("\n");
    assert.strictEqual(roadDone.indexOf("眼泉没饮"), -1, "🧾 界内账清了，总账还欠着泉眼：" + roadDone);
    GameMap.resetAll(true);
});

/* ---------- 💢 烧过灰那句尾巴真跑（2026-10-25）----------
   两支各验一次：会躲的走惊散那一句（并且要进 🐾 那本册子），不躲的走原地那一句。
   烧痕格数在这一头直接写册子（放火会不会真记 burned 由别的用例钉着），量的正是"读的是不是这本现账"。 */
test("💢 烧过灰那句尾巴：没烧过一个字不提，烧了 n 格就报 n，惊散那句还进得了 🐾 册子", () => {
    const M = globalThis.GameMapData;
    const find = (flee) => {
        for (const zid of ZODIAC) {
            const st = rebuild(zid, 0);
            const b = st.ents.find((e) => e.kind === "beast" && !e.aquatic && !!e.flee === flee);
            if (b) return { zid, key: b.beast, emoji: b.emoji };
        }
        return null;
    };
    /* 每次都要重建一张图：每只一界只开口一次，同一张图上第二趟一个字都不会再说 */
    const drive = (hit, burned) => {
        const st = rebuild(hit.zid, 0);
        const b = st.ents.find((e) => e.kind === "beast" && e.beast === hit.key);
        assert.ok(b, `${hit.zid} 重建之后那一只不见了：这一条量的不是同一只兽`);
        st.lockUntil = 0;
        st.ents = st.ents.filter((e) => e.kind === "beast");
        GAME.mapState[st.zid].burned = burned;
        calls.length = 0;
        for (let f = 0; f < 24; f++) { st.player.x = b.x + 6; st.player.y = b.y; frames(1); }
        return { st, lines: logLines().filter((m) => m.indexOf(hit.emoji) !== -1) };
    };
    const FLEE = find(true), STAY = find(false);
    assert.ok(FLEE, "十二界里没有一只会躲的旱兽：惊散那一支的尾巴没人念");
    assert.ok(STAY, "十二界里没有一只不躲的旱兽：原地那一支的尾巴没人念");
    [[FLEE, "让开了"], [STAY, "原地"]].forEach(([hit, tag]) => {
        /* 同一副图、同一只兽，先一格不烧再烧 9 格：两句话的差只有那笔火账 */
        const quiet = drive(hit, []);
        assert.ok(quiet.lines.length, `${hit.zid} 追了二十四帧一句都没说（${tag}那一支）：这条尾巴没有上游`);
        assert.strictEqual(quiet.lines.join(" ").indexOf("格收费的地"), -1,
            `一格没烧，${tag}那句却报了火账：` + quiet.lines.join(" "));
        const burned = drive(hit, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
        assert.ok(burned.lines.some((m) => m.indexOf("9 格收费的地") !== -1),
            `${hit.zid} 烧了 9 格，${tag}那句没把格数念出来：` + burned.lines.join(" ／ "));
        assert.ok(burned.lines.every((m) => m.indexOf("{cells}") === -1), "占位符原样念给玩家了");
        if (tag === "让开了") {
            const rec = (GAME.mapState[burned.st.zid].heardBeasts || {})[hit.key] || {};
            assert.ok(String(rec.spook || "").indexOf("9 格收费的地") !== -1,
                "惊散那句没连同火账进 🐾 册子：图鉴里那一栏会少半句");
        }
    });
});

test("🌫 八方位：屏幕的下方就是南，与界兽那句「往北（小地图上方）」同一套口径", () => {
    assert.strictEqual(GameMap.lampDir(0, 1), "南");
    assert.strictEqual(GameMap.lampDir(0, -1), "北");
    assert.strictEqual(GameMap.lampDir(1, 0), "东");
    assert.strictEqual(GameMap.lampDir(-1, 0), "西");
    assert.strictEqual(GameMap.lampDir(1, 1), "东南");
    assert.strictEqual(GameMap.lampDir(-2, -2), "西北");
    assert.strictEqual(GameMap.lampDir(2, -1), "东北");
    assert.strictEqual(GameMap.lampDir(-1, 2), "西南");
    assert.strictEqual(GameMap.lampDir(0, 0), "脚下");
});

/* 界兽与灯都得落在真走得到的干净草上，硬编坐标等于拿用例碰运气：
   出生点那一片本来就是路（四周是石与水），所以先找一片凑得出六格净草的落脚点，把玩家搬过去 */
function cleanCellsAround(S, n) {
    const MD = globalThis.GameMapData;
    const plantAt = (x, y) => {
        if (x < 1 || y < 1 || x >= MD.MAP_W - 1 || y >= MD.MAP_H - 1) return false;
        const i = MD.idx(x, y);
        return S.map.grid[i] === MD.T.PLANT && !(S.terrain && S.terrain.hazard.has(i));
    };
    let home = null;
    for (let y = 1; y < MD.MAP_H - 1 && !home; y++) {
        for (let x = 1; x < MD.MAP_W - 1 && !home; x++) {
            if (!plantAt(x, y)) continue;
            let n2 = 0;
            for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) if (plantAt(x + dx, y + dy)) n2++;
            if (n2 >= 12) home = { x, y };
        }
    }
    if (!home) return null;
    S.player.x = home.x * TILE + TILE / 2;
    S.player.y = home.y * TILE + TILE / 2;
    S.lastTile = globalThis.GameMapData.idx(home.x, home.y);
    const out = [];
    for (let dy = -n; dy <= n; dy++) {
        for (let dx = -n; dx <= n; dx++) {
            if (plantAt(home.x + dx, home.y + dy)) {
                out.push({ x: home.x + dx, y: home.y + dy, d: Math.max(Math.abs(dx), Math.abs(dy)) });
            }
        }
    }
    return out;
}
function makeBeast(key, cell, flee) {
    const b = globalThis.GameMapData.BEAST_KINDS[key];
    return {
        id: "lampbeast_" + key, kind: "beast", beast: key, emoji: b.emoji, label: b.label,
        flee: !!flee, aquatic: !!b.aquatic, guide: !!b.guide, band: b.band,
        x: cell.x * TILE + TILE / 2, y: cell.y * TILE + TILE / 2,
        tx: 0, ty: 0, nextMove: 1e9, phase: 0, watchMs: 0
    };
}
const lampLogs = () => calls.filter((c) => c.fn === "log" && String(c.m).indexOf("灯我给你指出来") !== -1);

test("🌫 黑着站满八秒：不躲人的那一只走过来报一盏灯的方位，会躲的那一只请不动", () => {
    GameMap.show();
    const S = GameMap.state;
    GAME.mapState.rat.inv.lamp = 0;         /* 灯圈为 0——这就是"全黑"那一档（读的是引擎那一把尺） */
    GameMap.setFogEnabled(true);
    S.keys.right = S.keys.left = S.keys.up = S.keys.down = false;
    const cells = cleanCellsAround(S, 5);
    assert.ok(cells, "这张图上凑不出一片六格净草：用例前提不成立");
    const lampCell = cells.filter((c) => c.d >= 2 && c.d <= 3)[0];
    const beastCell = cells.filter((c) => c.d >= 4)[0];
    assert.ok(lampCell && beastCell, "身边凑不出「两格外的灯 + 四格外的兽」：用例前提不成立");
    const toad = makeBeast("toad", beastCell, false);
    const lamp = { id: "lamplamp", kind: "item", item: "lamp", x: lampCell.x * TILE + TILE / 2, y: lampCell.y * TILE + TILE / 2, reward: {} };
    S.ents = [toad, lamp];
    S.lampIdleMs = 0; S.lampCoolUntil = 0;
    calls.length = 0;
    /* 一帧 100ms 而引擎把 dt 夹在 50ms：八秒那道门槛要 160 帧才攒满，攒满后它还得从四格外踩过来——
       230 帧够跨过门槛并走完这一趟（实测第 213 帧开口） */
    frames(230, 100);
    assert.strictEqual(lampLogs().length, 1, "站满八秒没等来那一句方位：" + JSON.stringify(calls.filter((c) => c.fn === "log").map((c) => c.m)));
    assert.ok(lampLogs()[0].toast, "这一句该带 toast：人在黑暗里等的是回音，不是日志流里的一行");
    const said = String(lampLogs()[0].m);
    assert.ok(said.indexOf("石蟾") !== -1 && said.indexOf("我只走干净草") !== -1, "那句话没说是谁、凭什么替人指路：" + said);
    /* 收据落进图鉴那一本册子（与蹲看／猜拳同一册），脸也记进见过那本 */
    const st = GAME.mapState.rat;
    assert.ok(st.heardBeasts.toad && st.heardBeasts.toad.lamp, "听过的话没进这一界的册子");
    assert.strictEqual(st.heardBeasts.toad.lamp, said.slice(0, 200));
    assert.ok(st.metBeasts.indexOf("toad") !== -1, "它替人报了方位却不算「见着」：分母就漏了一只");
    /* 说完回自己那一格：它不是宠物。四十秒后再回头看——冷却（三十秒）加上重新站够的八秒还没到，
       这一句不该有第二遍 */
    frames(400, 100);
    assert.strictEqual(toad.lampRun, null, "报完方位它还在路上——该交还给原来那套踱步了");
    assert.strictEqual(lampLogs().length, 1, "冷却没夹住：说一遍是搭把手，说两遍就是噪音");
});

test("🌫 会躲的那一只请不动；灯空箱在就改指箱子，两样都空时一个字都不说", () => {
    GameMap.show();
    const S = GameMap.state;
    GAME.mapState.rat.inv.lamp = 0;
    GameMap.setFogEnabled(true);
    S.keys.right = S.keys.left = S.keys.up = S.keys.down = false;
    const cells = cleanCellsAround(S, 5);
    assert.ok(cells, "这张图上凑不出一片六格净草：用例前提不成立");
    const lampCell = cells.filter((c) => c.d >= 2 && c.d <= 3)[0];
    const beastCell = cells.filter((c) => c.d >= 4)[0];
    assert.ok(lampCell && beastCell, "用例前提不成立");
    const scorpion = makeBeast("scorpion", beastCell, true);
    S.ents = [scorpion, { id: "lamplamp", kind: "item", item: "lamp", x: lampCell.x * TILE + TILE / 2, y: lampCell.y * TILE + TILE / 2, reward: {} }];
    S.lampIdleMs = 0; S.lampCoolUntil = 0;
    calls.length = 0;
    frames(180, 100);
    assert.strictEqual(lampLogs().length, 0, "会躲的那只被请动了：一站近它就跑，那句方位没人说得了");
    assert.ok(!scorpion.lampRun, "会躲的那只被记上了差事：它连自己站哪格都守不住");
    /* 水栖那一只也请不动：它答应指路也过不了自己那一洼水，那句「往西南那三步」对它成了一句谎 */
    const fishEnt = makeBeast("fish", beastCell, false);
    S.ents = [fishEnt, { id: "lamplamp2", kind: "item", item: "lamp", x: lampCell.x * TILE + TILE / 2, y: lampCell.y * TILE + TILE / 2, reward: {} }];
    S.lampIdleMs = 0; S.lampCoolUntil = 0;
    calls.length = 0;
    frames(230, 100);
    assert.strictEqual(lampLogs().length, 0, "水栖那一只被请动了：它连岸都上不来，报的方位没人走得了");
    assert.ok(!fishEnt.lampRun, "水栖那一只被记上了差事：它该继续在自己那一洼里游");
    /* 灯收干净、箱子也一只不剩：就没有这句话——指一样不存在的东西比沉默更坏，连"走过来再说"这一步都不许迈 */
    const toad = makeBeast("toad", beastCell, false);
    S.ents = [toad];
    S.lampIdleMs = 0; S.lampCoolUntil = 0;
    frames(230, 100);
    assert.strictEqual(lampLogs().length, 0, "这一界已经没有没捡的灯、也没有没开的箱子，它还报了一次方位");
    assert.ok(!toad.lampRun, "灯与箱子都没了也把兽请上门了：它走到跟前才发现无话可说，玩家白等一趟");

    /* 灯捡完了、场上还有一只没开的箱子：改报箱子（同一手、同一个姿势，只换目标与槽名） */
    const boxCell = cells.filter((c) => c.d >= 2 && c.d <= 3)[0];
    const toadBox = makeBeast("toad", beastCell, false);
    const chest = { id: "boxbox", kind: "chest", x: boxCell.x * TILE + TILE / 2, y: boxCell.y * TILE + TILE / 2, reward: {} };
    S.ents = [toadBox, chest];
    S.lampIdleMs = 0; S.lampCoolUntil = 0;
    calls.length = 0;
    frames(230, 100);
    const boxLogs = calls.filter((c) => c.fn === "log" && String(c.m).indexOf("有只箱子没人动过") !== -1);
    assert.strictEqual(boxLogs.length, 1, "灯捡完之后没改报箱子：那一手让人白站在黑里：" +
        JSON.stringify(calls.filter((c) => c.fn === "log").map((c) => c.m)));
    const boxBook = GAME.mapState.rat.heardBeasts.toad;
    assert.ok(boxBook && boxBook.chest, "指箱那一句没归进 chest 那一槽：图鉴里那一格永远空着");
    assert.strictEqual(boxBook.chest, String(boxLogs[0].m).slice(0, 200),
        "册子里存的指箱那句与念出去的不是同一句");

    /* 走到跟前那一瞬灯正好被捡走：那句方位不能编，也不许把引擎撞翻 */
    const lamp2 = { id: "lamplamp3", kind: "item", item: "lamp", x: lampCell.x * TILE + TILE / 2, y: lampCell.y * TILE + TILE / 2, reward: {} };
    const toad2 = makeBeast("toad", beastCell, false);
    S.ents = [toad2, lamp2];
    S.lampIdleMs = 0; S.lampCoolUntil = 0;
    calls.length = 0;
    frames(180, 100);                                   /* 160 帧攒满八秒那道门槛，它刚动身 */
    assert.ok(toad2.lampRun, "路上都没出发：这一条要量的是半路没灯那一手");
    S.ents = [toad2];                                   /* 人在它赶来这一趟里把灯捡了（场上也没有箱子） */
    frames(160, 100);
    assert.strictEqual(lampLogs().length, 0, "灯没了还照念那句方位：玩家照着走只能走到一格空草");
    assert.strictEqual(toad2.lampRun, null, "半路没了灯，它却还挂在差事上没回窝");
});
/* ---------- 🐾 它说过的话：四个记录点各归自己那一格（2026-10-24）----------
   图鉴那一栏读的是这一界的 heardBeasts 册子；点灯那一格的真跑在 🌫 那两条里，
   这一条量剩下四手的接缝：念出去／弹窗递出去的那一句原文＝册子里存的那一句，
   一字不多一字不少。接缝塌了的表现是「牌上印着它从没说过的话」或「明明听过却空着」。 */
test("🐾 收据落册：惊散／蹲看／猜拳那三句存的就是念出去的那一句，一界一本不串门", () => {
    const M = globalThis.GameMapData;

    /* ① 惊散：踩进它那一圈，会躲的那只开口那句归 spook */
    let got = null;
    for (const cycle of [0, 1, 2]) {
        const st = rebuild("rat", cycle);
        const b = st.ents.find((e) => e.kind === "beast" && e.flee);
        if (b) { got = { st, b }; break; }
    }
    assert.ok(got, "尖鼠三片区域里撒不出一只躲人的：这一条没对象");
    const st = got.st, sk = got.b;
    GAME.mapState.ox = {};                          /* 另一界的空账：下面所有记录都不许写到这里 */
    sitBeside(st, sk, 1.2);
    calls.length = 0;
    frames(8, 16);
    const spookSaid = logLines().find((m) => m.indexOf(sk.emoji) === 0);
    assert.ok(spookSaid, "踩到它脚边它一个字没说：spook 那一格无从记录");
    const book = GAME.mapState.rat.heardBeasts;
    assert.ok(book[sk.beast] && book[sk.beast].spook, `${sk.label} 让开时那句没进册子：图鉴那一栏会空着`);
    assert.strictEqual(book[sk.beast].spook, spookSaid.slice(0, M.BEAST_HEARD_MAX),
        "册子里存的与念出去的那一句不是同一句：图鉴印的是它没说过的话");

    /* ② 蹲看：不躲人的那一只站满三秒，报家底那句归 scout */
    let calm = null;
    for (const cycle of [0, 1, 2]) {
        const s2 = rebuild("rat", cycle);
        const b2 = s2.ents.find((e) => e.kind === "beast" && !e.flee);
        if (b2) { calm = { st: s2, b: b2 }; break; }
    }
    assert.ok(calm, "尖鼠三片撒不出一只不躲人的：蹲看那一手在这一界没落脚处");
    sitBeside(calm.st, calm.b);
    isolate(calm.st, calm.b);
    calls.length = 0;
    frames(220, 16);
    const scoutSaid = logLines().filter((m) => m.indexOf(calm.b.emoji) === 0).pop();
    assert.ok(scoutSaid, "站了三秒它没报家底：scout 那一格无从记录");
    const book2 = GAME.mapState.rat.heardBeasts;
    assert.ok(book2[calm.b.beast] && book2[calm.b.beast].scout, `${calm.b.label} 那句家底没进册子`);
    assert.strictEqual(book2[calm.b.beast].scout, scoutSaid.slice(0, M.BEAST_HEARD_MAX),
        "scout 存的与念出去的那一句差一个字");

    /* ③ 猜拳：邀局那句与结算那句共用 gamble 一格，后听到的顶掉先听到的 */
    let tur = null;
    for (const cycle of [0, 1, 2, 3, 4, 5, 6, 7]) {
        const s3 = rebuild("sheep", cycle);
        const b3 = s3.ents.find((e) => e.kind === "beast" && e.beast === "turtle");
        if (b3) { tur = { st: s3, b: b3 }; break; }
    }
    assert.ok(tur, "未羊八个片区域里撒不出渚龟：猜拳那一格没对象");
    let captured = null;
    globalThis.openGamble = (req) => { captured = req; return true; };
    try {
        sitBeside(tur.st, tur.b);
        calls.length = 0;
        frames(220, 16);
        assert.ok(captured, "蹲看报到渚龟后没走到邀局：openGamble 一次都没被够到");
        const bookG = GAME.mapState.sheep.heardBeasts;
        assert.ok(bookG.turtle && bookG.turtle.gamble, "邀局那句没进册子：玩家按下弹窗之前那一局就已经丢了");
        assert.strictEqual(bookG.turtle.gamble, captured.ask.slice(0, M.BEAST_HEARD_MAX),
            "gamble 存的不是递给弹窗那一句");
        calls.length = 0;
        captured.onAnswer(1, "rock", "scissors");
        const winSaid = logLines().find((m) => m.indexOf("🐢") === 0);
        assert.ok(winSaid, "答完赢的一手却没有一句 🐢 的话");
        assert.strictEqual(GAME.mapState.sheep.heardBeasts.turtle.gamble, winSaid.slice(0, M.BEAST_HEARD_MAX),
            "结算那句没顶掉邀局那句：这一格该留最后听到的那一句");

        /* ④ 一界一本：这一界的册子不往别界漏字 */
        Object.keys(GAME.mapState).forEach((zid) => {
            const b = GAME.mapState[zid].heardBeasts;
            if (zid === "sheep") return;
            assert.ok(!b || !Object.keys(b).length, `${zid} 的册子里窜进了未羊那几句：图鉴的并集会把假收据摊开`);
        });
    } finally {
        delete globalThis.openGamble;
    }
});
/* ---------- ✊ 赌一句情报（2026-10-25）----------
   三局两胜赢下整场之后，它顺口报本界脚下最近的一件还没到手的东西：箱子／泉／果树。
   这一条量四件事：① 三样都在时取最近的那样（不是按槽名排先后）；② 配额满了／摇过的那棵不进池子；
   ③ 输与平一个字都不多挂；④ 册子里存的是念出去的那一整句（图鉴不另拼）。
   方位与步数由测试自己按格子现算——与引擎那份撞不上，玩家就照着一句假话白走一趟。 */
test("✊ 赢下整场报最近的一件真东西：配额满的不进池、输平不挂、册子存整句", () => {
    const M = globalThis.GameMapData;
    let tur = null;
    for (const cycle of [0, 1, 2, 3, 4, 5, 6, 7]) {
        const s = rebuild("sheep", cycle);
        const b = s.ents.find((e) => e.kind === "beast" && e.beast === "turtle");
        if (b) { tur = { st: s, b }; break; }
    }
    assert.ok(tur, "未羊八个片区域里撒不出渚龟：这一条没对象");
    const S = tur.st, st = GAME.mapState.sheep;
    /* 箱子只留我们自己摆的那一只：别的箱子近不近，会把这一条的账搅浑 */
    S.ents = S.ents.filter((e) => e.kind !== "chest");
    let captured = null;
    globalThis.openGamble = (req) => { captured = req; return true; };
    try {
        sitBeside(S, tur.b);
        isolate(S, tur.b);
        S.lockUntil = 0;
        calls.length = 0;
        frames(220, 16);
        assert.ok(captured, "蹲看报到渚龟后没走到邀局：openGamble 一次都没被够到");
        const px = Math.floor(S.player.x / TILE), py = Math.floor(S.player.y / TILE);
        const winSaid = (setup) => {
            setup();
            calls.length = 0;
            captured.onAnswer(1, "rock", "scissors");
            const said = logLines().find((m) => m.indexOf("🐢") === 0);
            assert.ok(said, "答完赢的一手却没有一句 🐢 的话");
            return String(said);
        };
        /* ① 三样都到手：一个字都不多挂 */
        let said = winSaid(() => {
            S.map.springSpots = []; S.map.shakeSpots = [];
            st.springs = M.SPRING_QUOTA; st.groves = M.GROVE_QUOTA;
        });
        assert.ok(said.indexOf("箱子") === -1 && said.indexOf("泉") === -1 && said.indexOf("果子") === -1,
            "三样都到手了还在报方位：它指的东西根本不存在（" + said + "）");
        /* ② 泉比果树近：取泉。两样都在池子里时按脚程挑，不按槽名排先后 */
        said = winSaid(() => {
            st.springs = 0; st.groves = 0; st.shaken = [];
            S.map.springSpots = [{ x: px + 2, y: py }];
            S.map.shakeSpots = [{ x: px + 4, y: py }];
        });
        assert.ok(said.indexOf("往东走2步有眼泉") !== -1,
            "最近的那一眼泉没报出来（或步数不是现算的曼哈顿）：" + said);
        assert.ok(said.indexOf("果子") === -1, "泉比果树近却报了果树：这不是「最近」，是固定顺序");
        /* ③ 泉配额已满：那一眼泉不进池子，改报更远的那棵树 */
        said = winSaid(() => {
            st.springs = M.SPRING_QUOTA; st.groves = 0; st.shaken = [];
            S.map.springSpots = [{ x: px + 2, y: py }];
            S.map.shakeSpots = [{ x: px + 4, y: py }];
        });
        assert.ok(said.indexOf("果子") !== -1 && said.indexOf("往东走4步") !== -1,
            "泉配额已满却还报泉（或果树没报出来）：" + said);
        assert.ok(said.indexOf("眼泉") === -1, "这一界的泉已经饮满了，它还在指着那一眼泉：" + said);
        /* ④ 摇过的那棵不结果：它的记性得比玩家好，别指一棵摇不动的树 */
        said = winSaid(() => {
            st.springs = M.SPRING_QUOTA; st.groves = 0;
            S.map.springSpots = [];
            S.map.shakeSpots = [{ x: px + 2, y: py }];
            st.shaken = [M.idx(px + 2, py)];
        });
        assert.ok(said.indexOf("果子") === -1, "摇过的那棵树还挂着果子：它指过去只能摇起一手空风");
        /* ⑤ 场上只剩一只没开的箱子：报它，而且册子里存的是念出去的那一整句 */
        said = winSaid(() => {
            st.springs = M.SPRING_QUOTA; st.groves = M.GROVE_QUOTA;
            S.map.springSpots = []; S.map.shakeSpots = [];
            S.ents = S.ents.filter((e) => e.kind !== "chest");
            S.ents.push({ id: "intelbox", kind: "chest", x: (px + 3) * TILE + TILE / 2, y: py * TILE + TILE / 2, reward: {} });
        });
        assert.ok(said.indexOf("往东走3步") !== -1 && said.indexOf("箱子") !== -1,
            "场上只剩一只没开的箱子，它却没报（或步数不对）：" + said);
        assert.strictEqual(GAME.mapState.sheep.heardBeasts.turtle.gamble, said.slice(0, M.BEAST_HEARD_MAX),
            "册子里存的不是念出去的那一整句：图鉴会印半句它没说过的话");
        /* ⑥ 输与平：情报不是白送的，一个字都不许多挂 */
        const quiet = (verdict, they) => {
            calls.length = 0;
            captured.onAnswer(verdict, "rock", they);
            const line = logLines().find((m) => m.indexOf("🐢") === 0);
            assert.ok(line, "输/平那一手它一个字没说");
            assert.ok(String(line).indexOf("箱子") === -1,
                `输了/平了还在报箱子（verdict=${verdict}）——情报不是白送的`);
        };
        quiet(-1, "paper");
        quiet(0, "rock");
    } finally {
        delete globalThis.openGamble;
    }
});

/* ---------- 🌊 潮信（2026-11-03 作者拍「界内一钟」）----------
   这台机器只有一条真事：换拍那一刻，图上的去路一条都不能少。于是这条链钉六件事：
   ① 候选池不碰障带（浅滩是绕过闸口唯一的去路）、不碰牌位、不碰站着的东西；
   ② 累计验收——八格**合起来**落下也切不断去路。单格各管各的验法是不够的：
      实测未羊第 2 片每格单独淹都不断路，八格一起落下去却把 10 格切成够不着；
   ③ 平潮＝生成那一版，转平之后逐格复位（挑格与换拍都不留残渣）；
   ④ 换拍先绕开"有东西站着的格子"，所以报的数是真动的格数，不是候选册上的数；
   ⑤ 一钟只在人在这一界走动时才数，四拍一轮：平→涨→平→退；
   ⑥ 与水深同一本账：派生、当场重扫、一笔都不入档。
   ⚠️ 幅面是逐界变的（GameMapData.MAP_W 是个活 getter）：横扫多界时宽与高必须每片现取，
      在测试开头抓一次就等着拿申鼠的格去问亥猪的账。 */
test("🌊 潮信：候选池不碰障带与牌位、八格合起来也切不断去路、转平回到生成那一版、一笔都不入档", () => {
    const MD = globalThis.GameMapData, MAXC = MD.TIDE_MAX_CELLS;
    const can = (g, i) => !!MD.WALKABLE[g[i]];
    const reachAll = (grid, W, H, spawn) => {
        const seen = new Uint8Array(grid.length);
        const s = spawn.y * W + spawn.x;
        if (!can(grid, s)) return seen;
        const q = [s]; seen[s] = 1;
        for (let k = 0; k < q.length; k++) {
            const c = q[k], cx = c % W, cy = (c - cx) / W;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = cx + dx, ny = cy + dy;
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
                const j = ny * W + nx;
                if (!seen[j] && can(grid, j)) { seen[j] = 1; q.push(j); }
            });
        }
        return seen;
    };
    /* 障带那一族：与引擎铺地貌、定价那两处同一个口径 */
    const famOf = (map) => {
        const r = map.river;
        if (!r) return new Set();
        const s = new Set([...r.water, ...r.gate, ...r.ford, ...r.apron]);
        s.add(r.dock.y * map.width + r.dock.x);
        return s;
    };
    let withTide = 0;
    ZODIAC.forEach((zid) => [0, 1, 2].forEach((cycle) => {
        const tag = `${zid}#${cycle}`;
        const st = rebuild(zid, cycle);
        const map = st.map, t = map.tide, g = map.grid;
        const W = map.width, H = map.height;
        assert.ok(t, `${tag} 建图没留潮位这本账：一钟与换拍都没有对象`);

        /* ① 候选池的出身：障带那一族、出生点、牌位、场上的东西，一律不进 */
        const fam = famOf(map), spawnI = map.spawn.y * W + map.spawn.x;
        const seats = ["fishSpots", "springSpots", "shakeSpots"]
            .reduce((a, k) => a.concat((map[k] || []).map((p) => p.y * W + p.x)), []);
        (map.entities || []).forEach((e) => seats.push((e.y | 0) * W + (e.x | 0)));
        st.ents.forEach((e) => { const c = cellOf(e); seats.push(c.y * W + c.x); });
        const hasSeat = (i) => seats.indexOf(i) !== -1;
        [...t.hi, ...t.lo].forEach((c) => {
            assert.ok(!fam.has(c.i), `${tag} 格 ${c.i} 是障带那一族却进了潮位候选：淹浅滩等于把王座锁在对岸`);
            assert.notStrictEqual(c.i, spawnI, `${tag} 出生点进了潮位候选：一睁眼就站在水里`);
            assert.ok(!hasSeat(c.i), `${tag} 潮位候选 ${c.i} 压在牌位或场上的东西那一格上`);
        });
        t.hi.forEach((c) => assert.ok(can(g, c.i) && g[c.i] !== T.WATER,
            `${tag} 涨潮候选 ${c.i} 在平潮时不是踩得住的干地：淹的是本来就进不去的地方`));
        t.lo.forEach((c) => assert.strictEqual(g[c.i], T.WATER,
            `${tag} 退潮候选 ${c.i} 在平潮时不是水：退潮露出的该是水边`));
        assert.ok(t.hi.length <= MAXC && t.lo.length <= MAXC,
            `${tag} 候选册 ${t.hi.length}/${t.lo.length} 超出一拍的预算 ${MAXC}：那一拍动的不是近路，是整张图`);
        if (t.hi.length || t.lo.length) withTide++;

        /* ②＋③ 换拍、验收、复位 */
        const base = g.slice(), r0 = reachAll(base, W, H, map.spawn);
        GameMap.tideShift("high");
        const drowned = new Set(t.hi.filter((c) => g[c.i] === T.WATER).map((c) => c.i));
        const rh = reachAll(g, W, H, map.spawn);
        for (let i = 0; i < r0.length; i++)
            assert.ok(!r0[i] || drowned.has(i) || rh[i],
                `${tag} 涨潮整拍落下后，原本走得通的格 ${i} 成了够不着：累计验收漏了这一格（单格各管各的正是这副样子）`);
        GameMap.tideShift("low");
        const rl = reachAll(g, W, H, map.spawn);
        for (let i = 0; i < r0.length; i++)
            assert.ok(!r0[i] || rl[i], `${tag} 退潮把格 ${i} 的路抽掉了：退潮只许加格，不许删格`);
        GameMap.tideShift("level");
        for (let i = 0; i < base.length; i++)
            assert.strictEqual(g[i], base[i], `${tag} 转平后第 ${i} 格停在 ${g[i]}，没回到生成那一版的 ${base[i]}：换拍留了残渣`);

        /* ⑥ 水深当场重扫（与 ⓐ 架闸同一口径），且这本账一个字都不进档 */
        GameMap.tideShift("high");
        const want = depthAll(g);
        for (let i = 0; i < g.length; i++)
            assert.strictEqual(map.depth[i], want[i],
                `${tag} 涨潮后第 ${i} 格的水深还挂着旧账 ${map.depth[i]}（按新图该是 ${want[i]}）：换拍没重扫派生账`);
        GameMap.tideShift("level");
        assert.ok(!JSON.stringify(GAME.mapState[zid] || {}).includes("tide"),
            `${tag} 潮位这本账进了本界存档：它是每次建图现算的派生账，落盘就是把一池死水存进了档`);
    }));
    assert.strictEqual(withTide, 33,
        `36 片里该有 33 片挑得出潮位格（11 界 × 3 片，戌狗整界无水），实数 ${withTide}：潮位撒不开，或无水那一界凭空有了潮`);
});

test("🌊 潮水绕开站着的东西：脚下那一格淹不动也抽不动，报的数是真动的格数；一钟只在人走动时数，四拍一轮", () => {
    const MD = globalThis.GameMapData;
    const st = rebuild("pig", 0);
    const map = st.map, t = map.tide, g = map.grid, W = map.width;
    assert.ok(t.hi.length > 1 && t.lo.length > 0, `亥猪这一片只挑出 ${t.hi.length}/${t.lo.length} 格：下面的每一手都无从谈起`);
    const tideRow = (s) => /🌊 (平潮|涨潮|退潮)/.test(s);
    const cell = (i) => ({ x: (i % W) * TILE + TILE / 2, y: Math.floor(i / W) * TILE + TILE / 2 });

    /* ④ 玩家站到涨潮候选上：那一格淹不动，报数少一格，且这句绕开要记进 spared */
    const p0 = t.hi[0];
    st.player.x = cell(p0.i).x;
    st.player.y = cell(p0.i).y;
    calls.length = 0;
    GameMap.tideShift("high");
    assert.strictEqual(g[p0.i], p0.was, "玩家脚下那一格被涨潮淹了：站得住的地方不该被换掉");
    assert.strictEqual(t.wet, t.hi.length - 1, `报的「淹住 ${t.wet} 格」不等于真动的 ${t.hi.length - 1} 格：让开的那格被算进了账`);
    assert.strictEqual(t.spared, 1, "让开了玩家那一格却没记进 spared：潮水绕开东西这件事没人知道");
    assert.strictEqual(GameMap.tideInfo().underFoot, true, "潮沿就在脚下，tideInfo 却没说在");
    /* 换拍那句播报里的数与账上同一个数（文案与代码互量） */
    const line = logLines().find((m) => String(m).indexOf("🌊 涨潮") === 0);
    assert.ok(line, "涨潮落了水却一个字没播报");
    assert.strictEqual(Number(/(\d+) 格/.exec(line)[1]), t.wet, `播报写的是「${line}」，账上真动的是 ${t.wet} 格`);
    GameMap.tideShift("level");

    /* 场上的东西（箱笼）站在退潮候选上：那一格抽不走 */
    const l0 = t.lo[0], lc = cell(l0.i);
    st.ents.push({ id: "tidewatch", kind: "chest", x: lc.x, y: lc.y, reward: {} });
    GameMap.tideShift("low");
    assert.strictEqual(g[l0.i], T.WATER, "箱笼站在退潮候选上，那一格却被抽成了干地：潮水搬走了东西的屋脚");
    assert.strictEqual(t.dry, t.lo.length - 1, `报的「露出 ${t.dry} 格」不等于真动的 ${t.lo.length - 1} 格`);
    st.ents.pop();
    GameMap.tideShift("level");

    /* ⑤ 一钟：战斗里停表，人在这一界走动才数；四拍一轮回到平潮。
       野怪先请出场——这一手量的是钟，不是接触仲裁，别让一场架把帧吃掉 */
    st.ents = st.ents.filter((e) => e.kind !== "enemy");
    st.lockUntil = 0;
    assert.strictEqual(GameMap.tideInfo().level, "level", "刚进本界不是平潮：潮位一睁眼就已经歪了");
    assert.strictEqual(GameMap.tideInfo().ms, MD.TIDE_PHASE_MS, "一钟的时长与 mapdata 那张表上的数对不上：帮助那句量的是别处");
    assert.strictEqual(GameMap.tideInfo().max, MD.TIDE_MAX_CELLS, "一拍预算与 mapdata 那张表上的数对不上");
    GAME.battleActive = true;
    frames(2, MD.TIDE_PHASE_MS);
    GAME.battleActive = false;
    assert.strictEqual(GameMap.tideInfo().level, "level", "战斗里潮水也照走：换拍该只在人在这一界走动的时候数");
    frames(1, 16);
    const seq = [];
    for (let k = 0; k < 4; k++) { frames(1, MD.TIDE_PHASE_MS + 10); seq.push(GameMap.tideInfo().level); }
    assert.deepStrictEqual(seq, ["high", "level", "low", "level"],
        `四拍一轮的次序量出来是 ${seq.join("→")}：这一界有一半时辰就该是生成那一版`);
    const hud = els["map-terrain"].textContent;
    assert.ok(tideRow(hud), `地形那一格没挂 🌊 读数（「${hud}」）：玩家站在滩边看不见还有几秒换拍`);
    assert.ok(/秒后(涨潮|转平|退潮)/.test(hud), `🌊 那行没带「几秒后」的预告（「${hud}」）：等潮成了猜谜`);

    /* 戌狗整界无水：那一格干脆不挂，别报一笔场上不存在的账 */
    rebuild("dog", 0);
    frames(1);
    assert.strictEqual(GameMap.tideInfo().hi, 0, "戌狗无水却挑出了涨潮候选");
    assert.strictEqual(GameMap.tideInfo().lo, 0, "戌狗无水却挑出了退潮候选");
    assert.ok(!tideRow(els["map-terrain"].textContent),
        `戌狗的地形格挂了潮位读数（「${els["map-terrain"].textContent}」）：整界没一格活水，报一拍不存在的潮`);
});

test("C1 🕳️ 戌狗的石封后面是一段话：不站妖、不涨守门账与击杀、洞藏照发、那段话照播", () => {
    const savedHooks = globalThis.GameHooks;
    globalThis.GameHooks = Object.assign({}, savedHooks, {
        offerCardReward: (cb, opts) => { calls.push({ fn: "offerCardReward", opts }); cb(); }
    });
    const savedStory = globalThis.StoryEngine;
    const played = [];
    /* 戌狗那一界的躯壳是齐的（dog_captain 在名册里）：免战靠 doorTaleOf 那一支放过，
       不是因为"铸不出守门妖"——把 dog 从表里划掉，下面每一条都会红 */
    GAME.data.enemies = GAME.data.enemies.concat([
        { id: "dog_demon", zodiac: "狗", name: "犬妖", emoji: "👹", appearMin: 1, appearMax: 20 },
        { id: "dog_captain", zodiac: "狗", name: "狗队长", emoji: "🛡️", appearMin: 1, appearMax: 20 }
    ]);
    globalThis.StoryEngine = { nodes: { dog_door: {} }, play: (id) => { played.push(id); return true; } };
    try {
        const S = enterChapter("dog");
        const st = GAME.mapState.dog;
        st.inv.key = 1; st.inv.lamp = 2;      /* 戌狗的门价：一把钥 + 一盏灯（mapdata 的 CHAPTER_DOORS.dog） */
        calls.length = 0;
        const door = fakeDoor(S, "door");   /* helper 内那一帧就是第一照面：只报价，账还没付；末尾人已贴脸 */
        assert.ok(calls.some((c) => c.fn === "log" && c.toast && /一句人在里头等着/.test(c.m)),
            "第一照面没讲封里等着的是一句话：" + JSON.stringify(calls.filter((c) => c.fn === "log")));
        assert.ok(!calls.some((c) => c.fn === "log" && /镇洞妖/.test(c.m)),
            "戌狗的第一照面还在报守门妖的脸：那一界根本不站妖");
        assert.strictEqual(st.inv.key, 1, "第一照面就把钥扣了");
        assert.deepStrictEqual(played, [], "话还没付钥就先播了");

        calls.length = 0;
        standNextTo(S, door); frames(1);       /* 第二照面：付钥 ⇒ 免战、当场结清、那段话同帧起 */
        assert.strictEqual(st.inv.key, 0, "戌狗的门没花钥");
        assert.strictEqual(st.inv.lamp, 1, "戌狗那道门价没扣灯");
        assert.ok(!S.ents.some((e) => e.doorGuard || e.kind === "enemy"), "付完价洞口站出了敌人：那一界该是一段话");
        assert.ok(!S.ents.some((e) => e.id === "dg_door"), "守门妖的实体还在");
        assert.deepStrictEqual(st.doorGuard, [], "免战那一界把仗记进了守门账：syncDoorGuards 下次会把妖站回来");
        assert.strictEqual(st.kills, 0, "不打仗也涨击杀：那一笔会去推分档额度与补给加成");
        assert.deepStrictEqual(st.tierKills, {}, "戌狗的免战占了队长档的限量");
        assert.strictEqual(st.opened.indexOf(door.id) !== -1, true, "洞藏没结清：claimDoor 那一笔没走");
        const rew = calls.find((c) => c.fn === "applyItemReward");
        assert.ok(rew, "结清却没发奖：钥匙白花了");
        assert.deepStrictEqual(rew.r, door.reward, "洞藏该按石封上写的那份赔率结清");
        assert.ok(calls.some((c) => c.fn === "offerCardReward"), "妖洞保底的紫橙三选一在半路丢了");
        assert.ok(!calls.some((c) => c.fn === "startBattleOnMap"), "免战那一界还塞了一场仗");
        assert.deepStrictEqual(played, ["dog_door"], "那段话没与结清同帧播出去（isPlaying 冻的是整块 step）");
        assert.ok(!S.ents.some((e) => e.id === door.id), "洞已清空，门脸不该继续占位");
        const mouth = S.ents.find((e) => e.id === "c1_mouth_" + door.id);
        assert.ok(mouth && mouth.kind === "caveMouth", "免战结清当帧没有留下 C1 入口");
        assert.strictEqual(mouth.x, door.x, "免战结清的 C1 入口没有沿用原门坐标");
        assert.strictEqual(mouth.y, door.y, "免战结清的 C1 入口没有沿用原门坐标");

        /* 重进本界：账上没这一笔，妖也就不该被站回来 */
        GameMap.ensure(true);
        assert.strictEqual(GameMap.state.ents.filter((e) => e.doorGuard).length, 0,
            "重进戌狗界把守洞妖站回来了：免战的那一界欠的不是这一仗");
    } finally {
        globalThis.GameHooks = savedHooks;
        if (savedStory) globalThis.StoryEngine = savedStory; else delete globalThis.StoryEngine;
    }
});

/* 🕳️ 正反两把锁的另一半：免战只有戌狗一界，余下十一界的守门妖、守门账、打赢才结清逐字照旧。
   每一界都把 `${zid}_captain` 塞进名册（否则 makeGuard 因缺躯壳返回 null，量的就不是同一件事了）。 */
test("🕳️ 余下十一界照旧出守洞妖：破封就记账、打赢才结清，戌狗是唯一走「一段话」的那一界", () => {
    const M = globalThis.GameMapData;
    const ORDER = globalThis.GameConst.CHAPTER_ORDER;
    const savedHooks = globalThis.GameHooks;
    const savedStory = globalThis.StoryEngine;
    const savedPlan = globalThis.planTierShards, savedSpend = globalThis.spendTierShards, savedText = globalThis.shardPickText;
    globalThis.GameHooks = Object.assign({}, savedHooks, {
        offerCardReward: (cb) => { calls.push({ fn: "offerCardReward" }); cb(); }
    });
    const played = [];
    globalThis.StoryEngine = { nodes: { dog_door: {} }, play: (id) => { played.push(id); return true; } };
    globalThis.planTierShards = () => ({ enough: true, total: 9, picks: [{ cardId: "x", card: { name: "某张卡" }, count: 1 }] });
    globalThis.spendTierShards = () => ({ picks: [] });
    globalThis.shardPickText = () => "某张卡";
    try {
        ORDER.filter((z) => z !== "dog").forEach((zid) => {
            resetWorld();
            GAME.data.enemies = [{ id: zid + "_captain", zodiac: zid, name: zid + "队长", emoji: "🛡️", appearMin: 1, appearMax: 20 }];
            const S = enterChapter(zid);
            const st = GAME.mapState[zid];
            const p = M.doorPriceOf(zid);
            st.inv.key = 1;
            if (p.kind === "lamp") st.inv.lamp = p.n;
            if (p.kind === "tool") st.inv[p.inv] = 1;
            if (p.kind === "stam") { st.stam = 40; st.tired = 0; }
            if (p.kind === "hp") { GAME.player.hp = 100; GAME.player.hpMax = 100; }
            calls.length = 0; played.length = 0;
            const door = fakeDoor(S, "door");   /* helper 内那一帧＝第一照面：只报价，账还没付 */
            assert.ok(calls.some((c) => c.fn === "log" && c.toast && /镇洞妖/.test(c.m)),
                `${zid} 的第一照面没报守门妖的脸：十一界的价码话术被戌狗那一条带跑了`);
            assert.deepStrictEqual(st.doorGuard, [], `${zid} 第一照面就把守门账记上了：钱货两讫得在第二次贴脸`);
            assert.strictEqual(st.inv.key, 1, `${zid} 第一照面就把钥扣了：那道「先看门后付钱」的闸被带跑了`);
            assert.deepStrictEqual(played, [], `${zid} 的第一照面就播了一段话`);
            calls.length = 0; played.length = 0;
            standNextTo(S, door); frames(1);       /* 第二照面：付账 ⇒ 镇洞妖站在洞口，洞藏还没结清 */
            const guard = S.ents.find((e) => e.id === "dg_door");
            assert.ok(guard && guard.doorGuard, `${zid} 破封后洞口没站出镇洞妖：免战漏到了这一界`);
            assert.deepStrictEqual(st.doorGuard, [door.id], `${zid} 的守门账没记上`);
            assert.strictEqual(st.opened.indexOf(door.id), -1, `${zid} 点一下就结清：打赢才结清那条口径没了`);
            assert.ok(!calls.some((c) => c.fn === "applyItemReward"), `${zid} 还没打赢就把洞藏发了`);
            assert.deepStrictEqual(played, [], `${zid} 也被播了一段话：免战那一支不该认这一界`);

            /* 打赢才结清：那一笔照旧走 onBattleResolved，且不吃分档限量 */
            GAME.mapEncounter = { zid, entityId: guard.id };
            S.pending = { entityId: guard.id, safeX: S.player.x, safeY: S.player.y };
            GameMap.onBattleResolved(true);
            assert.strictEqual(st.opened.indexOf(door.id) !== -1, true, `${zid} 打赢了却没结清整洞珍藏`);
            assert.deepStrictEqual(st.doorGuard, [], `${zid} 结清后守门账没脱掉`);
            assert.strictEqual(st.kills, 1, `${zid} 的镇洞妖没进击杀账`);
            assert.strictEqual(st.tierKills.captain || 0, 0, `${zid} 的镇洞妖占了队长档的限量`);
        });
    } finally {
        globalThis.GameHooks = savedHooks;
        if (savedStory) globalThis.StoryEngine = savedStory; else delete globalThis.StoryEngine;
        globalThis.planTierShards = savedPlan;
        globalThis.spendTierShards = savedSpend;
        globalThis.shardPickText = savedText;
    }
});

/* ---------- 🚩 「图上的账」只有一个读点（todo #3） ----------
   story.js 那一侧量的是念出去的文本，这里量的是数从哪来：现读脚下这一界的 kills／cleared／lit，
   雾关着只少那一笔，没图就整体闭嘴——第二本账一旦在 story 侧长出来，红的是这一条。 */
test("C1 进出洞恢复外层地形介绍去重，已讲过的地段不重新念全文", () => {
    const M = globalThis.GameMapData;
    const S = enterChapter("snake");
    const st = GAME.mapState.snake;
    const kind = TR.KINDS.venom;
    assert.ok(S.terrain && S.terrain.kind && S.terrain.kind.key === "venom", "本章没有真实瘴草地");
    st.opened.push("door");
    S.ents = [];
    let sample = null;
    for (const hi of S.terrain.hazard) {
        const hx = hi % M.MAP_W, hy = Math.floor(hi / M.MAP_W);
        for (const [dx, dy, key] of [[1, 0, "right"], [-1, 0, "left"], [0, 1, "down"], [0, -1, "up"]]) {
            const cx = hx - dx, cy = hy - dy, ci = cy * M.MAP_W + cx;
            if (cx < 0 || cy < 0 || cx >= M.MAP_W || cy >= M.MAP_H) continue;
            if (M.WALKABLE[S.map.grid[ci]] && !TR.kindAt(S.terrain, ci)) {
                sample = { hx, hy, cx, cy, dx, dy, key }; break;
            }
        }
        if (sample) break;
    }
    assert.ok(sample, "没有干净格与瘴草相邻的可走样本");
    const tileAt = () => Math.floor(S.player.y / TILE) * M.MAP_W + Math.floor(S.player.x / TILE);
    const walk = (tx, ty, key) => {
        S.keys[key] = true;
        for (let i = 0; i < 120 && tileAt() !== ty * M.MAP_W + tx; i++) frames(1);
        S.keys[key] = false;
        assert.strictEqual(tileAt(), ty * M.MAP_W + tx, "方向键没有走到目标格");
    };
    S.player.x = sample.cx * TILE + TILE / 2;
    S.player.y = sample.cy * TILE + TILE / 2;
    S.lastTile = sample.cy * M.MAP_W + sample.cx;
    S.lockUntil = 0;
    frames(1);
    walk(sample.hx, sample.hy, sample.key);
    assert.strictEqual(calls.filter((c) => c.fn === "log" && c.m.includes(kind.desc)).length, 1,
        "第一次踩地形没有念完整介绍");
    walk(sample.cx, sample.cy, sample.key === "right" ? "left" : sample.key === "left" ? "right" : sample.key === "down" ? "up" : "down");
    assert.strictEqual(GameMap.enterCave(), true);
    assert.strictEqual(GameMap.exitCave(), true);
    walk(sample.hx, sample.hy, sample.key);
    assert.strictEqual(calls.filter((c) => c.fn === "log" && c.m.includes(kind.desc)).length, 1,
        "出洞后已介绍过的地形又念了一遍全文");
});

test("C1 洞内不接外层火种与烟雾：放火不扣额度、不烧草、不起烟", () => {
    const S = enterChapter("rat"), st = GAME.mapState.rat;
    st.opened.push("door");
    assert.strictEqual(GameMap.enterCave(), true);
    assert.strictEqual(S.terrain, null);
    const before = JSON.stringify({ opened: st.opened, burned: st.burned, burns: st.burns });
    assert.strictEqual(GameMap.burnPatch(), false, "洞内仍能放外层火");
    assert.strictEqual(JSON.stringify({ opened: st.opened, burned: st.burned, burns: st.burns }), before,
        "洞内拒绝放火仍改了永久账");
    assert.strictEqual(S.smokes.length, 0, "洞内拒绝放火却起了烟");
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const start = src.indexOf("function burnPatch(opts)");
    assert.ok(start >= 0, "找不到放火唯一入口");
    assert.match(src.slice(start, start + 160), /if \(inCave\(\)\) return false;/,
        "放火入口没有显式挡住 C1，不能只靠洞内恰好没有 terrain");
});

test("C1 固定洞图连通，回外层恢复原图幅与随机盐", () => {
    const M = globalThis.GameMapData;
    M.setRunSalt(2468);
    const S = enterChapter("dragon");
    const width = M.MAP_W, height = M.MAP_H, salt = M.runSaltOf();
    S.fog = new Uint8Array(width * height).fill(1);
    S.fov = new Uint8Array(width * height).fill(1);
    GAME.data.enemies.push({ id: "dragon_captain", zodiac: "龙", name: "龙队长", emoji: "🛡️", appearMin: 1, appearMax: 20 });
    GAME.data.enemies.push({ id: "dragon_prince", zodiac: "龙", name: "龙王子", emoji: "🤴", unique: true, appearMin: 1, appearMax: 20 });
    const st = GAME.mapState.dragon;
    st.opened.push("door");
    GameMap.refreshEntities("dragon");
    const outsideMap = S.map;
    const outsideEnts = S.ents;
    const player = Object.assign({}, S.player), fog = S.fog.slice(), fov = S.fov.slice();
    const syncs = calls.filter((c) => c.fn === "sync").length;

    assert.strictEqual(GameMap.enterCave(), true);
    assert.strictEqual(calls.filter((c) => c.fn === "sync").length, syncs + 1, "进洞后没主动同步顶栏按钮");
    assert.strictEqual(M.MAP_W, 15);
    assert.strictEqual(M.MAP_H, 11);
    assert.strictEqual(S.map.grid.length, 165);
    assert.strictEqual(S.fog, null);
    assert.strictEqual(S.fov, null);
    assert.strictEqual(S.terrain, null, "洞内继承了外层地形");
    assert.strictEqual(M.runSaltOf(), salt, "进洞摇了外层随机盐");
    const start = S.map.spawn.y * 15 + S.map.spawn.x;
    const seen = new Set([start]), queue = [start];
    for (let q = 0; q < queue.length; q++) {
        const i = queue[q], x = i % 15, y = Math.floor(i / 15);
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= 15 || ny >= 11) return;
            const j = ny * 15 + nx;
            if (seen.has(j) || !M.WALKABLE[S.map.grid[j]]) return;
            seen.add(j); queue.push(j);
        });
    }
    assert.strictEqual(seen.size, S.map.grid.filter((t) => M.WALKABLE[t]).length, "洞内有孤立空格");
    ["c1_exit", "c1_cache", "c1_guard_1", "c1_guard_2", "c1_leader"].forEach((id) => {
        const e = S.ents.find((x) => x.id === id);
        assert.ok(e, "洞内缺少 " + id);
        const i = Math.floor(e.y / TILE) * 15 + Math.floor(e.x / TILE);
        assert.ok(M.WALKABLE[S.map.grid[i]] && seen.has(i), id + " 落在墙里或不连通");
    });

    assert.strictEqual(GameMap.exitCave(), true);
    assert.strictEqual(calls.filter((c) => c.fn === "sync").length, syncs + 2, "出洞后没主动恢复顶栏按钮");
    assert.strictEqual(M.MAP_W, width);
    assert.strictEqual(M.MAP_H, height);
    assert.strictEqual(M.runSaltOf(), salt, "出洞改了外层随机盐");
    assert.strictEqual(S.map, outsideMap, "外层地图对象被换掉了");
    assert.deepStrictEqual(S.ents, outsideEnts.filter((e) => e.enemyId !== st.c1.leaderId),
        "外层实体没有恢复，或已迁入洞内的领袖仍留在洞外");
    assert.deepStrictEqual(S.player, player, "外层玩家状态没有逐项恢复");
    assert.deepStrictEqual(S.fog, fog, "外层迷雾被洞内清掉了");
    assert.deepStrictEqual(S.fov, fov, "外层视野被洞内清掉了");
});

test("C1 洞内不吃外层力竭减速：同一段真实步行在洞外减速、洞内恢复常速", () => {
    const M = globalThis.GameMapData;
    const S = enterChapter("rat");
    const st = GAME.mapState.rat;
    st.opened.push("door");
    st.stam = 0;
    st.shoe = 0;
    GAME.runMode = false;
    S.ents = [];
    S.terrain = null;
    function place() {
        S.player.x = S.map.spawn.x * TILE + TILE / 2;
        S.player.y = S.map.spawn.y * TILE + TILE / 2;
        S.lastTile = S.map.spawn.y * M.MAP_W + S.map.spawn.x;
        S.keys.right = false;
        S.lockUntil = 0;
        frames(1);
    }
    function glide() {
        const x = S.player.x;
        S.keys.right = true;
        frames(60);
        S.keys.right = false;
        return S.player.x - x;
    }
    place();
    st.stam = M.STAM_MAX;
    st.tired = 0;
    const normal = glide();
    place();
    st.stam = 0;
    st.tired = 1;
    const tired = glide();
    assert.ok(tired < normal * 0.85 && tired > normal * 0.65,
        `正对照失效：外层力竭走了 ${tired.toFixed(1)}px、常速 ${normal.toFixed(1)}px，0.75 倍没落到走路上`);

    place();
    assert.strictEqual(GameMap.enterCave(), true);
    st.tired = 1;
    const cave = glide();
    assert.ok(cave > normal * 0.95,
        `洞内仍吃外层力竭：走了 ${cave.toFixed(1)}px、同一段常速应走 ${normal.toFixed(1)}px`);
});

test("C1 入口必须等 C0 结清：旧档只补入口，不重发钥匙与洞藏", () => {
    const S = enterChapter("rat");
    const st = GAME.mapState.rat;
    const mouth = { id: "c1_mouth_door", kind: "caveMouth", x: S.player.x + 60, y: S.player.y, hush: true };
    S.ents = [mouth];
    assert.strictEqual(GameMap.enterCave(), false, "C0 未结清就能进洞");
    assert.strictEqual(st.opened.includes("door"), false);
    assert.strictEqual(S.area, null);

    st.opened.push("door");
    GameMap.refreshEntities("rat");
    const backfilled = S.ents.find((e) => e.id === mouth.id);
    assert.ok(backfilled, "旧档结清门没有补出 C1 入口");
    assert.strictEqual(st.inv.key, 0, "补入口又收了一次钥");
    assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward").length, 0, "补入口又发了一次洞藏");
    assert.strictEqual(calls.filter((c) => c.fn === "offerCardReward").length, 0, "补入口又发了一次紫橙保底");
});

test("C1 首次进洞迁外层死兜领袖，无死兜才按数据顺序选活领袖", () => {
    let S = enterChapter("ox");
    const st = GAME.mapState.ox;
    st.opened.push("door");
    GameMap.refreshEntities("ox");
    GAME.data.enemies = GAME.data.enemies.concat([
        { id: "ox_prince", zodiac: "牛", name: "牛王子", emoji: "🤴", unique: true, appearMin: 1, appearMax: 20 },
        { id: "ox_princess", zodiac: "牛", name: "牛公主", emoji: "👸", unique: true, appearMin: 1, appearMax: 20 }
    ]);
    GameMap.ensure(true);
    GameMap.show();
    S = GameMap.state;
    const M = globalThis.GameMapData;
    const pocket = S.ents.find((e) => e.pocket && e.unique);
    assert.ok(pocket, "丑牛地图没有死兜领袖夹具");
    GAME.revengeQueue = [pocket.enemyId, "ox_prince"];
    assert.strictEqual(GameMap.enterCave(), true);
    assert.strictEqual(st.c1.leaderId, pocket.enemyId, "有活着的死兜领袖却没迁他");
    assert.strictEqual(GAME.revengeQueue.includes(pocket.enemyId), false, "洞内领袖还挂在外层复仇队列");
    assert.deepStrictEqual(GAME.revengeQueue, ["ox_prince"], "迁领袖误删了别的复仇对象");
    assert.deepStrictEqual(S.ents.find((e) => e.id === "c1_leader").reward, M.POCKET_REWARD,
        "迁进洞里的领袖没沿用死兜奖励");
    GameMap.exitCave();

    resetWorld();
    S = enterChapter("rat");
    const st2 = GAME.mapState.rat;
    st2.opened.push("door");
    GameMap.refreshEntities("rat");
    S.ents = S.ents.filter((e) => !e.pocket);
    assert.strictEqual(GameMap.enterCave(), true);
    assert.strictEqual(st2.c1.leaderId, "rat_prince", "无死兜时没有按数据顺序选第一位活领袖");
    GameMap.exitCave();
    assert.strictEqual(S.ents.some((e) => e.id === "rat_prince"), false, "洞外还留着已迁走的领袖");
    assert.strictEqual(GameMap.caveInfo().leaderId, "rat_prince", "重进后领袖身份漂移");
    assert.strictEqual(GameMap.enterCave(), true);
    assert.strictEqual(GameMap.caveInfo().leaderId, "rat_prince");
    assert.strictEqual(S.ents.filter((e) => e.id === "c1_leader").length, 1, "重进刷出两个洞内领袖");
});

test("C1 十二章都能结清后进入；子鼠无迷宫，辰龙只迁王子，戌狗不迁领袖不刷守卫", () => {
    const M = globalThis.GameMapData;
    globalThis.GameConst.CHAPTER_ORDER.forEach((zid) => {
        resetWorld();
        const hasPrince = !!GAME.data.enemies.find((e) => e.id === zid + "_prince");
        const hasPrincess = !!GAME.data.enemies.find((e) => e.id === zid + "_princess");
        if (!hasPrince && !hasPrincess) GAME.data.enemies.push({ id: zid + "_prince", zodiac: zid, name: zid + "王子", emoji: "🤴", unique: true });
        if (zid !== "dragon" && !hasPrincess) GAME.data.enemies.push({ id: zid + "_princess", zodiac: zid, name: zid + "公主", emoji: "👸", unique: true });
        GAME.data.enemies.push({ id: zid + "_captain", zodiac: zid, name: zid + "队长", emoji: "🛡️" });
        const S = enterChapter(zid);
        const st = GAME.mapState[zid];
        st.c1 = {
            entered: 1,
            leaderId: zid === "dragon" ? "dragon_princess" : zid === "dog" ? "dog_prince" : zid + "_ghost",
            active: true
        };
        GameMap.refreshEntities(zid);
        assert.deepStrictEqual(st.c1, { entered: 1, leaderId: "" }, zid + " 运行时没有拒绝脏领袖或临时场景字段");
        st.opened.push("door");
        GameMap.refreshEntities(zid);
        const mouth = S.ents.find((e) => e.kind === "caveMouth");
        assert.ok(mouth, zid + " 的 C0 结清后没有 C1 入口");
        assert.strictEqual(GameMap.enterCave(), true, zid + " 进不了洞");
        assert.strictEqual(S.map.width, 15);
        assert.strictEqual(S.map.height, 11);
        ["map-foes-row", "map-chests-row", "map-shrines-row", "map-kills-row", "map-items",
            "map-terrain", "map-burn", "map-run", "map-bag", "map-shards", "map-stam"].forEach((id) => {
            assert.ok(els[id].classList.contains("d-none"), zid + " 洞内仍显示外层 HUD：" + id);
        });
        assert.ok(!els["map-cave-exit"].classList.contains("d-none"), zid + " 洞内没有退出口按钮");
        if (zid === "dog") {
            assert.strictEqual(st.c1.leaderId, "", "戌狗例外被破了");
            assert.strictEqual(S.ents.some((e) => e.caveGuard || e.id === "c1_leader"), false, "戌狗洞里刷出了守卫或领袖");
            assert.match(els["map-goal"].textContent, /没有镇洞妖/);
        } else {
            const lid = S.ents.find((e) => e.id === "c1_leader");
            assert.ok(lid && lid.unique, zid + " 没迁进一位活领袖");
            assert.strictEqual(lid.enemyId, st.c1.leaderId);
            if (zid === "dragon") assert.strictEqual(lid.enemyId, "dragon_prince", "辰龙出现了不存在的公主");
        }
        assert.strictEqual(S.map.maze == null, true, "子鼠的洞内子图继承了外层迷宫");
        assert.strictEqual(GameMap.exitCave(), true);
        assert.strictEqual(S.map.width, M.sizeOf(zid).w, zid + " 出洞后图幅没恢复");
        assert.ok(els["map-cave-exit"].classList.contains("d-none"), zid + " 出洞后退出按钮还露着");
    });
});

test("C1 普通守卫不记主图击杀、分档、掉落或补刷，战斗上下文关闭外围票", () => {
    GameMap.show();
    const S = GameMap.state;
    const st = GAME.mapState.rat;
    st.opened.push("door");
    GameMap.refreshEntities("rat");
    assert.strictEqual(GameMap.enterCave(), true);
    const guard = S.ents.find((e) => e.id === "c1_guard_1");
    standNextTo(S, guard, S.ents);
    const grid = S.map.grid, sealed = grid.slice();
    const px = Math.floor(S.player.x / TILE), py = Math.floor(S.player.y / TILE);
    const gx = Math.floor(guard.x / TILE), gy = Math.floor(guard.y / TILE);
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
        const tx = px + dx, ty = py + dy;
        if (tx === gx && ty === gy) return;
        if (tx >= 0 && ty >= 0 && tx < S.map.width && ty < S.map.height) sealed[ty * S.map.width + tx] = T.WALL;
    });
    assert.ok(GameMap.firstStrikeAt(sealed, px, py) <= 1, "先手票正对照没有造成退无可退");
    S.map.grid = sealed;
    try { frames(1); } finally { S.map.grid = grid; }
    const hit = calls.find((c) => c.fn === "startBattleOnMap");
    assert.ok(hit, "洞内守卫没开战");
    assert.strictEqual(hit.cave, true, "战斗层没收到 cave 标记");
    assert.strictEqual(hit.firstStrike, false, "洞内吃了先手票");
    assert.strictEqual(hit.terrain, null, "洞内吃了外层地形票");
    assert.strictEqual(hit.ambush, undefined, "洞内吃了伏击票");
    GAME.battleActive = false;
    const kills = st.kills, quota = Object.assign({}, st.tierKills);
    const cleared = st.cleared.length, roam = st.roam.length, opened = st.opened.length, bonus = st.bonus.length;
    const oldRandom = Math.random;
    Math.random = () => 0;
    try { GameMap.onBattleResolved(true); } finally { Math.random = oldRandom; }
    assert.strictEqual(st.kills, kills, "洞内普通怪进了主图击杀");
    assert.deepStrictEqual(st.tierKills, quota, "洞内普通怪占了分档额度");
    assert.strictEqual(st.cleared.length, cleared + 1, "洞内点位没记进本章清理账");
    assert.strictEqual(st.roam.length, roam, "洞内战斗补刷了外层野怪");
    assert.strictEqual(st.opened.length, opened, "洞内普通怪掉了地图补给");
    assert.strictEqual(st.bonus.length, bonus, "洞内普通怪生了野外掉落");
    assert.strictEqual(calls.some((c) => c.fn === "applyItemReward"), false, "洞内普通怪发了地图掉落");
    assert.strictEqual(GameMap.mapTally(), null, "洞内仍向外层剧情报了一份地图账");
    GameMap.exitCave();
    assert.strictEqual(GameMap.mapTally().cleared, st.cleared.filter((id) => String(id).indexOf("c1_") !== 0).length,
        "外层剧情把洞内清账当成了主图点位");
});

test("C1 领袖陨落写真实 deadUniques、rev 与本章账，奖励只结一次且不推章", () => {
    const M = globalThis.GameMapData;
    const S = enterChapter("dragon");
    const st = GAME.mapState.dragon;
    GAME.data.enemies.push(
        { id: "dragon_prince", zodiac: "龙", name: "龙王子", emoji: "🤴", unique: true, appearMin: 1, appearMax: 20 },
        { id: "dragon_king", zodiac: "龙", name: "龙王", emoji: "👑", unique: true, appearMin: 1, appearMax: 20 }
    );
    GameMap.ensure(true);
    GameMap.show();
    st.opened.push("door");
    GameMap.refreshEntities("dragon");
    assert.strictEqual(GameMap.enterCave(), true);
    const leader = S.ents.find((e) => e.id === "c1_leader");
    assert.ok(leader, "洞内没有可打的领袖");
    standNextTo(S, leader, S.ents); frames(1);
    GAME.battleActive = false;
    const idx = globalThis.currentChapterIndex();
    const kills = st.kills, quota = Object.assign({}, st.tierKills);
    GameMap.onBattleResolved(true);
    assert.strictEqual(GAME.deadUniques.includes("dragon_prince"), true, "洞内王子死了却没进真实阵亡名册");
    assert.strictEqual(st.rev, 1, "洞内领袖陨落没揭示本章");
    assert.strictEqual(st.cleared.includes("c1_leader"), true);
    assert.strictEqual(st.kills, kills, "洞内领袖占用了主图野怪击杀");
    assert.deepStrictEqual(st.tierKills, quota, "洞内领袖占用了分档额度");
    assert.strictEqual(globalThis.currentChapterIndex(), idx, "洞内领袖自动推章了");
    const rewards = calls.filter((c) => c.fn === "applyItemReward" && c.r && c.r.healPercent === M.POCKET_REWARD.healPercent);
    assert.strictEqual(rewards.length, 1, "洞内压箱底奖励没发或重发了");
    assert.deepStrictEqual(rewards[0].r, M.POCKET_REWARD);
    assert.strictEqual(calls.some((c) => c.fn === "offerCardReward"), false, "洞内普通奖励误触地图三选一");
    assert.strictEqual(GameMap.exitCave(), true);
    const throne = S.ents.find((e) => e.tier === "king" && !e.exiledKing);
    assert.ok(throne, "外层王座不在");
    assert.strictEqual(throne.locked, false, "洞内领袖已死，王座结界没有同步解除");
    assert.strictEqual(GameMap.enterCave(), true);
    assert.strictEqual(S.ents.some((e) => e.id === "c1_leader"), false, "读档/重进后洞内领袖又活了");
    assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward" && c.r && c.r.healPercent === M.POCKET_REWARD.healPercent).length, 1,
        "重进又结了一次压箱底奖励");
});

test("C1 固定补给只回 20% 血蓝且不随机掉卡，重进不刷新且出口防重入", () => {
    const M = globalThis.GameMapData;
    const S = enterChapter("rat");
    const st = GAME.mapState.rat;
    st.opened.push("door");
    GameMap.refreshEntities("rat");
    const outsideMouth = S.ents.find((e) => e.kind === "caveMouth");
    assert.ok(outsideMouth, "外层没有 C1 入口");
    S.player.x = outsideMouth.x;
    S.player.y = outsideMouth.y;
    assert.strictEqual(GameMap.enterCave(), true);
    const cache = S.ents.find((e) => e.id === "c1_cache");
    assert.ok(cache, "洞内补给没摆出来");
    const mouth = S.caveBackup.ents.find((e) => e.kind === "caveMouth");
    assert.ok(mouth, "外层没有 C1 入口");
    mouth.hush = false;
    GAME.player.hp = 50; GAME.player.mp = 10;
    const oldPush = globalThis.applyItemReward;
    globalThis.applyItemReward = (r) => {
        GAME.player.hp = Math.min(GAME.player.hpMax, GAME.player.hp + Math.round(GAME.player.hpMax * r.healPercent));
        GAME.player.mp = Math.min(GAME.player.mpMax, GAME.player.mp + Math.round(GAME.player.mpMax * r.manaPercent));
        calls.push({ fn: "applyItemReward", r });
        return ["测试补给"];
    };
    try {
        standNextTo(S, cache, S.ents.filter((e) => e !== cache));
        frames(1);
        assert.strictEqual(GAME.player.hp, 70, "洞内补给没回 20% 血");
        assert.strictEqual(GAME.player.mp, 14, "洞内补给没回 20% 蓝");
        assert.deepStrictEqual(cache.reward, M.CAVE_CACHE_REWARD);
        assert.strictEqual(st.opened.includes("c1_cache"), true, "洞内补给没有一次性账");
        const rewardCalls = calls.filter((c) => c.fn === "applyItemReward");
        assert.deepStrictEqual(rewardCalls[0].r, M.CAVE_CACHE_REWARD, "洞内补给夹带了随机卡或额外奖励");
    } finally {
        globalThis.applyItemReward = oldPush;
    }
    assert.strictEqual(calls.filter((c) => c.fn === "applyItemReward").length, 1, "同一份补给发了两次");
    GameMap.exitCave();
    assert.strictEqual(GameMap.enterCave(), true);
    assert.strictEqual(S.ents.some((e) => e.id === "c1_cache"), false, "重进后洞内补给又刷出来了");
    const outsideMap = S.caveBackup.map, outsideEnts = S.caveBackup.ents, fog = S.caveBackup.fog;
    const player = Object.assign({}, S.caveBackup.player);
    assert.strictEqual(GameMap.exitCave(), true);
    assert.strictEqual(S.map, outsideMap);
    assert.strictEqual(S.ents, outsideEnts);
    assert.strictEqual(S.fog, fog);
    assert.deepStrictEqual(S.player, player);
    assert.strictEqual(els["map-cave-exit"].classList.contains("d-none"), true, "出洞后退出按钮还露着");
    S.lockUntil = 0;
    frames(1);
    assert.strictEqual(S.area, null, "出洞同帧又自动进了洞");
    assert.strictEqual(mouth.hush, true, "洞口没有重新上锁");
    S.player.x += TILE * 2;
    frames(1);
    assert.strictEqual(mouth.hush, false, "离开触发圈后洞口没有重新武装");
});

test("C1 战败直接恢复外层且不重雾", () => {
    const S = enterChapter("rat");
    const st = GAME.mapState.rat;
    st.rev = 1;
    st.opened.push("door");
    GameMap.refreshEntities("rat");
    GAME.deadUniques.push("rat_prince", "rat_princess");
    assert.strictEqual(GameMap.enterCave(), true);
    const guard = S.ents.find((e) => e.id === "c1_guard_1");
    standNextTo(S, guard, S.ents); frames(1);
    GAME.battleActive = false;
    const outerMap = S.caveBackup.map, outerFog = S.caveBackup.fog, outerPlayer = Object.assign({}, S.caveBackup.player);
    GameMap.onBattleResolved(false, "defeat");
    assert.strictEqual(S.area, null, "洞内战败没有回外层");
    assert.strictEqual(S.map, outerMap);
    assert.strictEqual(S.fog, outerFog, "洞内战败重雾了外层");
    assert.deepStrictEqual(S.player, outerPlayer, "洞内战败把外层玩家挪回安全点了");
    assert.strictEqual(st.rev, 1, "洞内战败回收了本章记忆");
    assert.strictEqual(S.ents.some((e) => e.id === "c1_guard_1"), false, "洞内实体漏进了外层");
    assert.strictEqual(S.pending, null, "战败后地图待办没收干净");
    assert.strictEqual(GAME.mapEncounter, null, "战败后遭遇账没收干净");
});

test("mapTally：现读脚下这一界的三笔，换界换账、雾关着只少那一笔、没图返回 null", () => {
    GameMap.show();
    const st = GAME.mapState.rat;
    st.kills = 7;
    st.cleared.push("rat_normal", "rat_demon", "chest_1");
    const t = GameMap.mapTally();
    assert.ok(t, "在图上却取不到读数");
    assert.strictEqual(t.zid, "rat", "读的不是脚下这一界的账");
    assert.strictEqual(t.kills, 7, "本章击杀没现读");
    assert.strictEqual(t.cleared, 3, "已清点位没数 cleared 的长度");
    assert.ok(t.lit === null || (Number.isInteger(t.lit) && t.lit >= 0 && t.lit <= 100),
        "走亮那一笔不是 litPercent 的读数：" + t.lit);

    /* 现读的第二把锁：账一改读数就跟着改（init 时抄一份的话这条红） */
    st.kills = 8; st.cleared.push("npc_1");
    assert.strictEqual(GameMap.mapTally().kills, 8, "击杀数被抄成了第二本账");
    assert.strictEqual(GameMap.mapTally().cleared, 4, "点位数被抄成了第二本账");

    /* 雾关着：litPercent 返回 null，另两笔与雾无关，照报 */
    GameMap.setFogEnabled(false);
    const off = GameMap.mapTally();
    assert.strictEqual(off.lit, null, "关着雾还要凑一个比例");
    assert.strictEqual(off.kills, 8);
    assert.strictEqual(off.cleared, 4);
    GameMap.setFogEnabled(true);

    /* 换界换账：过所王是被押到下一界的路上拦人的，报他老家的数就是谎 */
    enterChapter("ox");
    GAME.mapState.ox.kills = 1;
    const ox = GameMap.mapTally();
    assert.strictEqual(ox.zid, "ox", "换界之后还在读子鼠那本账");
    assert.strictEqual(ox.kills, 1);
    assert.strictEqual(ox.cleared, 0, "上一界的已清点位跟着人走过了界");

    /* 没图：返回 null，调用处一个字不说（不许报 0 处 0 只） */
    GameMap.hide();
    GameMap.resetAll(true);
    assert.strictEqual(GameMap.mapTally(), null, "地图不在场还要报一笔账");
});

/* ---------- 🐾 主动搭话 / 👣 跟走（2026-12-05，作者点名候选 3／4） ---------- */
const pressKey = (code) => (listeners.keydown || []).forEach((fn) => fn({ code, preventDefault: noop, stopPropagation: noop }));
/* 合成一条 16 格干净草走廊：跟走要量的是「玩家朝兽移动」，不能让真实地形的墙角把这一帧卡死。
   与 startGuideFollow 同一条做法，只改这一行的 grid 与 hazard。 */
function beastCorridor(zid) {
    const st = rebuild(zid, 0);
    const b = st.ents.find((e) => e.kind === "beast" && !e.aquatic);
    assert.ok(b, `${zid} 这一片没有可跟的陆兽：跟走这一条没有对象`);
    const M = globalThis.GameMapData, W = M.MAP_W, H = M.MAP_H;
    const y = Math.max(3, Math.min(H - 4, Math.floor(H / 2)));
    const x0 = 6, need = 16;
    assert.ok(x0 + need <= W - 6, `${zid} 这张图只有 ${W} 格宽：合成不出 ${need} 格走廊`);
    for (let k = 0; k < need; k++) {
        const i = y * W + x0 + k;
        st.map.grid[i] = T.PLANT;
        st.terrain.hazard.delete(i);
    }
    const at = (k) => ({ x: (x0 + k) * TILE + TILE / 2, y: y * TILE + TILE / 2 });
    const bp = at(1), pp = at(4);
    b.x = bp.x; b.y = bp.y; b.tx = 0; b.ty = 0; b.nextMove = 1e9;
    st.ents = [b];
    st.player.x = pp.x; st.player.y = pp.y; st.player.moving = false; st.lockUntil = 0;
    return { st, b, at };
}

test("🐾 主动搭话：E 找最近不躲人的界兽，每只每界一次，距离外与战斗中不触发", () => {
    const got = findCalm("tiger", "land");
    assert.ok(got, "寅虎三片区域里没有一只不躲人的陆兽：主动搭话这一条没有对象");
    const { st, b } = got;
    isolate(st, b);
    sitBeside(st, b, 2.4);
    calls.length = 0;
    pressKey("KeyE");
    const said = logLines().filter((m) => m.indexOf(b.emoji) === 0);
    assert.strictEqual(said.length, 1, `按 E 后${b.label}说了 ${said.length} 句（应为 1）：${said.join(" / ")}`);
    assert.strictEqual(b.greeted, true, "搭过话却没有 greeted 闩：下一帧还能再刷一句");
    pressKey("KeyE");
    assert.strictEqual(logLines().filter((m) => m.indexOf(b.emoji) === 0).length, 1,
        "同一只界兽按两次 E 说了两遍：每只每界一次的口径没守住");

    const far = findCalm("tiger", "land");
    assert.ok(far, "寅虎第二片找不到陆兽：距离门槛这一条没有对象");
    isolate(far.st, far.b);
    sitBeside(far.st, far.b, 12);
    calls.length = 0;
    pressKey("KeyE");
    assert.strictEqual(logLines().filter((m) => m.indexOf(far.b.emoji) === 0).length, 0,
        "隔着十二格也搭上话了：E 键成了全图广播");

    const war = findCalm("tiger", "land");
    assert.ok(war, "寅虎第三片找不到陆兽：战斗闸这一条没有对象");
    isolate(war.st, war.b);
    sitBeside(war.st, war.b, 2.4);
    GAME.battleActive = true;
    calls.length = 0;
    pressKey("KeyE");
    GAME.battleActive = false;
    assert.strictEqual(logLines().filter((m) => m.indexOf(war.b.emoji) === 0).length, 0,
        "战斗中还按 E 搭话：地图输入没有让位给战斗");
});

test("👣 跟走：G 锁定后玩家自动靠近，拉开九格解除，换界清理", () => {
    const { st, b } = beastCorridor("tiger");
    calls.length = 0;
    assert.strictEqual(GameMap.startLead(), true, "身边三格内有兽，G 却没有锁定");
    assert.strictEqual(GameMap.leadInfo().active, true);
    const d0 = Math.hypot(b.x - st.player.x, b.y - st.player.y);
    frames(1, 16);
    assert.strictEqual(GameMap.leadInfo().active, true, "跟走在第一帧就被解除了");
    const k = st.keys;
    assert.ok(k.left || k.right || k.up || k.down, "stepLead 没有往 S.keys 写方向");
    frames(3, 16);
    const d1 = Math.hypot(b.x - st.player.x, b.y - st.player.y);
    assert.ok(d1 < d0, `锁定后玩家没有朝兽靠近（${d0.toFixed(1)} → ${d1.toFixed(1)}）`);

    /* 往回退十格才是「拉开」：玩家在兽的右手边，往前推是撞上去 */
    b.x -= TILE * 10;
    frames(1, 16);
    assert.strictEqual(GameMap.leadInfo().active, false, "拉开十格还挂着跟走");
    assert.ok(logLines().some((m) => m.includes("跟丢")), "跟丢解除没有留一句账");

    beastCorridor("tiger");
    assert.strictEqual(GameMap.startLead(), true, "重建后身边有兽，G 却没有锁定");
    rebuild("ox", 0);
    assert.strictEqual(GameMap.leadInfo().active, false, "换界后跟走还锁着上一界的实体");
});

test("👣 跟走掉落：兽每走 6 格掉 1 枚碎晶，玩家踩到进碎晶账", () => {
    const { st, b } = beastCorridor("tiger");
    assert.strictEqual(GameMap.startLead(), true);

    const shardCalls = [];
    const realGrant = globalThis.grantRandomShard;
    globalThis.grantRandomShard = (rarity, n) => { shardCalls.push({ rarity, n }); return { card: { name: "测试" }, count: n }; };
    try {
        for (let k = 1; k <= 6; k++) { b.x += TILE; frames(1, 16); }
        const shard = st.ents.find((e) => e.kind === "shard");
        assert.ok(shard, "兽走满 6 格却没有掉碎晶");
        st.player.x = shard.x; st.player.y = shard.y; st.player.moving = false; st.lockUntil = 0;
        frames(1, 16);
        assert.strictEqual(shardCalls.length, 1, `踩到碎晶没有进账（调用 ${shardCalls.length} 次）`);
        assert.strictEqual(shardCalls[0].rarity, "blue", "碎晶没有走蓝档随机发放");
        assert.ok(!st.ents.some((e) => e.kind === "shard"), "碎晶拾取后还留在地上");
    } finally {
        globalThis.grantRandomShard = realGrant;
    }
});

/* ============ 🧾 行囊查看面板（2026-12-11） ============
   面板是纯查看：清单只有 GameMap.bagView() 一个读口，两本账分栏，
   点击只开面板不扣账——吃一枚仍只有 eatSnack 一处结算。 */
test("🧾 行囊查看：两本账一份清单，脸与名走真源，只读不扣账", () => {
    const fs = require("node:fs");
    const MD = globalThis.GameMapData;
    const UI_SRC = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    const HTML = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");

    /* 接线：弹窗与按钮都在，点击只开面板，不伸手翻账或扣账 */
    assert.ok(/id="modal-bag"/.test(HTML), "没有 🧾 行囊弹窗");
    assert.ok(/id="map-bag-view"/.test(HTML), "没有 🧾 查看按钮");
    const openAt = UI_SRC.indexOf('$("#map-bag-view").on("click"');
    assert.ok(openAt > 0, "🧾 按钮没接线");
    const openSrc = UI_SRC.slice(openAt, openAt + 240);
    assert.ok(/renderBagView\(\)/.test(openSrc) && /showModal\("modal-bag"\)/.test(openSrc),
        "🧾 按钮没开面板");
    assert.ok(!/GAME\.bag|eatSnack|bagInfo\(\)/.test(openSrc),
        "🧾 查看按钮伸手去翻／扣行囊账了：查看与结算混成一处");
    const renderAt = UI_SRC.indexOf("function renderBagView()");
    assert.ok(renderAt > 0, "没有 renderBagView");
    assert.ok(/root\.GameMap && root\.GameMap\.bagView/.test(UI_SRC.slice(renderAt, renderAt + 400)),
        "面板没走 bagView 这个唯一只读口");

    /* 跑起来：两本账各摆各的 */
    GameMap.show();
    const S = GameMap.state;
    GAME.bag = { snack: 2, letter: 1 };
    GAME.compass = true;
    const st = GAME.mapState[S.zid];
    st.inv = { lamp: 3, key: 1, ferry: 0, chisel: 0, saw: 0 };
    const bagBefore = JSON.stringify(GAME.bag);
    const invBefore = JSON.stringify(st.inv);

    const v = GameMap.bagView();
    assert.ok(v && Array.isArray(v.items) && v.items.length >= 7, "bagView 没给出七格清单");
    const byKey = (k) => v.items.find((it) => it.key === k);
    const scopes = new Set(v.items.map((it) => it.scope));
    assert.ok(scopes.has("run") && scopes.has("chapter"), "两本账没有分栏");

    /* 跨章那两格：枚数来自 GAME.bag，上限与脸名来自 mapdata（不另抄） */
    const sn = byKey("snack"), lt = byKey("letter");
    assert.strictEqual(sn.scope, "run");
    assert.strictEqual(sn.count, 2, "干粮没读 GAME.bag");
    assert.strictEqual(sn.cap, MD.SNACK_CAP, "干粮上限没走 SNACK_CAP 真源");
    assert.strictEqual(sn.emoji, MD.SNACK.emoji, "干粮的脸不是 mapdata 那张");
    assert.strictEqual(sn.name, MD.SNACK.name, "干粮的名不是 mapdata 那张");
    assert.strictEqual(lt.count, 1);
    assert.strictEqual(lt.cap, MD.LETTER_CAP);
    assert.strictEqual(lt.emoji, MD.LETTER.emoji);
    assert.strictEqual(lt.name, MD.LETTER.name);

    /* 本界那几格：只认 chapterState().inv，不与跨章串账 */
    const lp = byKey("lamp"), ky = byKey("key");
    assert.strictEqual(lp.scope, "chapter");
    assert.strictEqual(lp.count, 3);
    assert.strictEqual(lp.cap, MD.LAMP_CAP, "灯的上限没走 LAMP_CAP 真源");
    assert.strictEqual(ky.count, 1);
    ["ferry", "chisel", "saw"].forEach((k) => {
        assert.strictEqual(byKey(k).scope, "chapter", `${k} 落错了账`);
        assert.strictEqual(byKey(k).count, 0, `${k} 没货却报有货`);
        assert.strictEqual(byKey(k).cap, 1, `${k} 本界封顶不是一件`);
    });
    assert.strictEqual(byKey("ferry").name, "开路具", "鼠界没配障带，渡具该回落到通用名");
    assert.strictEqual(byKey("chisel").emoji, MD.CHISEL.emoji, "锤凿的脸没走 mapdata");
    assert.strictEqual(byKey("saw").name, MD.SAW.name, "短锯的名没走 mapdata");

    /* 其他随身：罗盘认 GAME 那一位，碎片认 shardStacks（测试里没桩＝空账） */
    assert.ok(v.extras.find((e) => e.key === "compass").owned === true, "有罗盘却报没有");
    const sh = v.extras.find((e) => e.key === "shards");
    assert.ok(sh.owned === false && sh.count === 0, "空碎晶账报成了有货");

    /* 只读：看一眼不许把两本账看少；吃一枚的口径也没被面板挤走 */
    assert.strictEqual(JSON.stringify(GAME.bag), bagBefore, "查看面板把跨章行囊改了");
    assert.strictEqual(JSON.stringify(st.inv), invBefore, "查看面板把本界道具改了");
    assert.strictEqual(GameMap.eatSnack(), "full", "气力满着却把干粮嚼了：查看面板改了结算口径");
    assert.strictEqual(GAME.bag.snack, 2, "气力满着那一枚不扣，面板看过之后却少了");
});
