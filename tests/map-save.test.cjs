/* =========================================================
 * 地图进度存档链路测试（无浏览器：localStorage 打桩 + 真 save.js）
 * 覆盖：saveGame → loadGame → applyRestoreIfNeeded → GameMap 按进度重建
 * 运行：node --test tests/map-save.test.cjs
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const noop = () => {};
function makeCtx() {
    return new Proxy({}, { get: (t, k) => (k in t ? t[k] : noop) });
}
function makeEl() {
    const cls = new Set(["d-none"]);
    return {
        textContent: "", clientWidth: 800, clientHeight: 460, width: 0, height: 0,
        /* setProperty 必须有：HUD 用 CSS 变量写 🏃 那根条的填充宽度（--stam），缺这一句任何走到 updateHud 的用例都炸 */
        style: { setProperty(k, v) { this[k] = v; } },
        classList: {
            add: (c) => cls.add(c), remove: (c) => cls.delete(c),
            contains: (c) => cls.has(c), toggle: (c, on) => { (on === undefined ? !cls.has(c) : on) ? cls.add(c) : cls.delete(c); }
        },
        getContext: makeCtx
    };
}
const els = {};
globalThis.document = {
    hidden: false, visibilityState: "visible",
    getElementById: (id) => (els[id] = els[id] || makeEl()),
    querySelector: () => null
};
globalThis.addEventListener = noop;
globalThis.requestAnimationFrame = noop;
globalThis.cancelAnimationFrame = noop;
globalThis.devicePixelRatio = 1;
/* 换槽＝整页重载（见 save.js switchSlot）：测试里只记账，别真把 node 进程刷掉 */
const reloads = { n: 0 };
globalThis.location = { reload: () => { reloads.n++; } };

const store = new Map();
/* #19：把写盘打成「隐私模式/配额写满」——旁路键（槽位索引/清槽）的失败该跟主存档一样把话说出口 */
let failWrites = false;
globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { if (failWrites) throw new Error("QuotaExceeded：测试桩"); store.set(k, String(v)); },
    removeItem: (k) => { if (failWrites) throw new Error("QuotaExceeded：测试桩"); store.delete(k); }
};
/* 会话令牌的家：node 里没有 sessionStorage，给一个够用的桩（双标签页检测用它区分「本会话」） */
const session = new Map();
globalThis.sessionStorage = {
    getItem: (k) => (session.has(k) ? session.get(k) : null),
    setItem: (k, v) => session.set(k, String(v)),
    removeItem: (k) => session.delete(k)
};

require(path.join(__dirname, "../js/core/state.js"));
require(path.join(__dirname, "../js/map/mapdata.js"));
require(path.join(__dirname, "../js/core/terrain.js"));

const GAME = globalThis.GAME;
const C = globalThis.GameConst;

const logPushes = [];
globalThis.GameLog = { push: (msg, level, opts) => logPushes.push({ msg: String(msg), level, opts: opts || {} }), scoped() { return this } };
/* 读档链路收尾会调 refreshAll（log.js 里真身有），桩必须给齐，否则炸在无关的地图断言之前 */
globalThis.GameFx = { dirty: noop, refreshAll: noop };
globalThis.updateBattleLimits = noop;
globalThis.recalcPlayerStats = noop;
globalThis.currentChapterIndex = () => 1;
globalThis.isKingUnlocked = () => false;

require(path.join(__dirname, "../js/map/gamemap.js"));
require(path.join(__dirname, "../js/save.js"));
const GameMap = globalThis.GameMap;
const GS = globalThis.GameSave;

/* mapState 会随玩法长字段（灯盏 inv / 迷雾 fog / 委托 keyQuest / 全亮 rev），
   每条各有专属测试兜着；这里只比对进度链路真正关心的那几项，免得加字段就红一片 */
const CORE_KEYS = ["cleared", "opened", "bonus", "roam", "kills"];
const coreOf = (st) => CORE_KEYS.reduce((o, k) => (o[k] = st[k], o), {});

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
    GAME._restore = null;
    if (GameMap) GameMap.resetAll(true);
}

beforeEach(() => freshSave());

test("地图进度写入 v3 存档并可完整读回", () => {
    GameMap.show();
    const st = GAME.mapState.rat;
    const foes = GameMap.state.map.entities.filter((e) => e.kind === "enemy");
    const chests = GameMap.state.map.entities.filter((e) => e.kind !== "enemy");
    st.cleared.push(foes[0].id);
    st.opened.push(chests[0].id);
    st.kills = 5;
    const M = globalThis.GameMapData;
    const next = M.generate("rat");
    let wx = 0, wy = 0;
    outer: for (let y = 0; y < M.MAP_H; y++) {
        for (let x = 0; x < M.MAP_W; x++) {
            if (M.canWalk(next.grid, x, y)) { wx = x; wy = y; break outer; }
        }
    }
    const drop = { id: `bonus5_${wx}_${wy}`, kind: "shrine", x: wx, y: wy, reward: { healPercent: 0.7, manaPercent: 0.7 } };
    st.bonus.push(drop);
    let rx = 0, ry = 0;
    outer2: for (let y = M.MAP_H - 1; y >= 0; y--) {
        for (let x = M.MAP_W - 1; x >= 0; x--) {
            if (M.canWalk(next.grid, x, y)) { rx = x; ry = y; break outer2; }
        }
    }
    const roamed = { id: "r0", tier: "demon", enemyId: "rat_demon", x: rx, y: ry };
    st.roam.push(roamed);

    globalThis.saveGame(true);
    const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.strictEqual(payload.version, 3);
    assert.deepStrictEqual(coreOf(payload.mapState.rat), { cleared: [foes[0].id], opened: [chests[0].id], bonus: [drop], roam: [roamed], kills: 5 });
    assert.strictEqual(payload.mapMode, true);

    /* 模拟重开页面：内存进度清零，只留 localStorage */
    freshSave();
    assert.ok(globalThis.loadGame(), "存档未被读到");
    globalThis.applyRestoreIfNeeded();
    assert.deepStrictEqual(coreOf(GAME.mapState.rat), { cleared: [foes[0].id], opened: [chests[0].id], bonus: [drop], roam: [roamed], kills: 5 });
    assert.strictEqual(GameMap.state.map, null, "读档后应丢弃缓存地图");

    GameMap.show();
    /* 存档里再没有"第几片山野"这一维：读档重建的永远是本界那一片（轮换已拍板不做，
       第二形参只剩护栏拧得到的 setVariant，产品路径恒 0） */
    assert.strictEqual(GameMap.state.map.variant, 0, "读档后不该停在另一片山野");
    assert.ok(!("cycle" in GAME.mapState.rat), "cycle 还挂在读回来的本界账上：那一维该整锥摘干净");
    assert.ok(!GameMap.state.ents.some((e) => e.id === foes[0].id), "已清理的敌人重新出现在地图上");
    assert.ok(GameMap.state.ents.some((e) => e.kind === "enemy"), "仍应有可战斗的敌人");
    const revived = GameMap.state.ents.find((e) => e.id === drop.id);
    assert.ok(revived, "未捡起的掉落补给读档后消失");
    assert.strictEqual(revived.kind, "shrine");
    assert.deepStrictEqual(revived.reward, drop.reward, "掉落奖励数值读档后发生变化");
    const liveRoam = GameMap.state.ents.find((e) => e.id === roamed.id);
    assert.ok(liveRoam && liveRoam.roam, "补刷出来的野怪读档后消失");
    assert.strictEqual(liveRoam.enemyId, "rat_demon", "补刷野怪的种类变了");
    assert.strictEqual(Math.floor(liveRoam.x / M.TILE), rx, "补刷野怪没有回到原格");
});

test("凝神是战斗临时账：手牌对象、标记回合与待扣抽牌都不进存档", () => {
    GAME.focusCard = { id: "focus_probe", name: "探针牌", mpCost: 2 };
    GAME.focusMarkedTurn = 7;
    GAME.focusDrawPenalty = 1;
    GAME.focusUsedThisTurn = true;
    GAME.hand = [GAME.focusCard];
    GAME.turn = 7;
    assert.strictEqual(globalThis.saveGame(true), true);
    const raw = localStorage.getItem(C.STORAGE_KEY);
    const payload = JSON.parse(raw);
    for (const key of ["focusCard", "focusMarkedTurn", "focusDrawPenalty", "focusUsedThisTurn", "hand", "turn"]) {
        assert.strictEqual(Object.prototype.hasOwnProperty.call(payload, key), false, `${key} 不该落盘`);
        assert.strictEqual(Object.prototype.hasOwnProperty.call(payload.player, key), false, `player.${key} 不该落盘`);
    }
    assert.ok(!raw.includes("focus_probe"), "凝神手牌对象被序列化进了存档");
});

test("📣 援兵旗标进得了盘也出得了盘：脏值夹回 1，普通补刷记录逐字节不变", () => {
    /* 这一枚旗标住的地方就是上面那条用例用的同一条记录（st.roam），不新开键、不迁档：
       读档若把它抹掉，"退出本界再进来"就成了一脚能踩的——那是给 ⚡ 豁免留的后门 */
    GameMap.show();
    const st = GAME.mapState.rat;
    const M = globalThis.GameMapData;
    const next = M.generate("rat");
    let wx = 0, wy = 0, rx = 0, ry = 0;
    outerA: for (let y = 0; y < M.MAP_H; y++) {
        for (let x = 0; x < M.MAP_W; x++) { if (M.canWalk(next.grid, x, y)) { wx = x; wy = y; break outerA; } }
    }
    outerB: for (let y = M.MAP_H - 1; y >= 0; y--) {
        for (let x = M.MAP_W - 1; x >= 0; x--) { if (M.canWalk(next.grid, x, y)) { rx = x; ry = y; break outerB; } }
    }
    const plain = { id: "r0", tier: "demon", enemyId: "rat_demon", x: rx, y: ry };
    const backed = { id: "r1", tier: "normal", enemyId: "rat_normal", x: wx, y: wy, back: 1 };
    st.roam.push(plain, backed);

    globalThis.saveGame(true);
    const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.deepStrictEqual(coreOf(payload.mapState.rat).roam, [plain, backed],
        "补刷记录多了一格、或少了 back：普通记录该逐字节与改动前一致");

    /* 手工把脏值塞进盘里再读：归一化只认「有／没有」，不许把 "yes" 这种字符串带上战场 */
    const raw = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    raw.mapState.rat.roam[1].back = "yes";
    raw.mapState.rat.roam[0].back = 0;
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify(raw));
    freshSave();
    assert.ok(globalThis.loadGame(), "存档未被读到");
    globalThis.applyRestoreIfNeeded();
    const backRec = GAME.mapState.rat.roam.find((r) => r.id === "r1");
    assert.strictEqual(backRec.back, 1, "脏的 back 没夹回 1（现值 " + JSON.stringify(backRec.back) + "）");
    assert.ok(!("back" in GAME.mapState.rat.roam.find((r) => r.id === "r0")), "falsy 的 back 被写成了多余的键");

    GameMap.show();
    const ent = GameMap.state.ents.find((e) => e.id === "r1");
    assert.ok(ent && ent.back && /援兵·/.test(ent.label) && /📣/.test(ent.emoji),
        "读回来的援兵没带旗标也没挂名：⚡ 会把它当同族一脚踩掉");
    const plainEnt = GameMap.state.ents.find((e) => e.id === "r0");
    assert.ok(plainEnt && !plainEnt.back && !/援兵·/.test(plainEnt.label),
        "普通补刷被当成援兵：没票的怪也不吃 ⚡ 了");
});

/* ---------- 🌊 渡具与渡口：门禁的状态既进得了盘，也出得了盘 ----------
   这道门的开关只住在 chapterState 里（图本体永远存闭合态），所以它是这一族唯一
   「读档读错了就等于把玩家架开的桥拆掉」的字段——两头都得钉住。 */
test("🌊 船与门写入 v3 存档：读回来桥面还铺着，旧档的「第几片」与脏值都收进 0/1", () => {
    const M = globalThis.GameMapData;
    const T = M.T;
    const prev = globalThis.currentChapterIndex;
    globalThis.currentChapterIndex = () => 2;          // 丑牛：这一族的第一界
    try {
        GameMap.show();
        assert.ok(GameMap.state.map.river, "丑牛没有障带：CHAPTER_BARRIERS 的开关没接到运行时");
        const st = GAME.mapState.ox;
        st.gateOpen = 1;
        st.inv.ferry = 0;
        globalThis.saveGame(true);
        const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
        assert.strictEqual(payload.mapState.ox.gateOpen, 1, "架开的门没写进盘：刷新一次桥就没了");
        assert.strictEqual(payload.mapState.ox.inv.ferry, 0, "用掉的船又被存成一条新的");

        /* 模拟重开页面：内存清零，只留 localStorage */
        freshSave();
        globalThis.currentChapterIndex = () => 2;
        assert.ok(globalThis.loadGame());
        globalThis.applyRestoreIfNeeded();
        assert.strictEqual(GAME.mapState.ox.gateOpen, 1, "门的状态没读回来");
        GameMap.show();
        const back = GameMap.state.map;
        back.river.gate.forEach((i) => assert.strictEqual(back.grid[i], T.PATH, "读档后桥面又被水淹了"));
        const gateEnt = GameMap.state.ents.find((e) => e.kind === "gate");
        assert.ok(gateEnt && gateEnt.open, "读档后渡口还当成关着的门拦人");

        /* 老档在这里记的是「架开的是第几片的门」（区域序号＋1），而那一维已整锥摘掉：
           任何非 0 一律读成「这一界的门开着」，cycle 字段本身不再被认——玩家付过的那条船不能随维度一起作废 */
        freshSave();
        localStorage.setItem(C.STORAGE_KEY, JSON.stringify(Object.assign({}, payload, {
            mapState: { ox: { cleared: [], opened: [], cycle: 1, gateOpen: 2, inv: { lamp: 0, key: 0, ferry: 0 } } }
        })));
        globalThis.loadGame();
        globalThis.applyRestoreIfNeeded();
        assert.strictEqual(GAME.mapState.ox.gateOpen, 1, "老档的 gateOpen=2 没被夹进 0/1");
        GameMap.show();
        const moved = GameMap.state.map;
        assert.strictEqual(moved.variant, 0, "旧档的 cycle 不该再被认成第二片山野");
        moved.river.gate.forEach((i) => assert.strictEqual(moved.grid[i], T.PATH, "旧档架开的门读回来被拆了"));

        /* 脏值：负数、字符串、超一副的船，全部夹回人话范围 */
        freshSave();
        localStorage.setItem(C.STORAGE_KEY, JSON.stringify(Object.assign({}, payload, {
            mapState: { ox: { cleared: [], opened: [], gateOpen: "yes", inv: { ferry: 5 } } }
        })));
        globalThis.loadGame();
        globalThis.applyRestoreIfNeeded();
        assert.strictEqual(GAME.mapState.ox.gateOpen, 0, "读不懂的 gateOpen 该当成「没架开」");
        assert.strictEqual(GAME.mapState.ox.inv.ferry, 1, "背包里的船该夹在一副封顶");
    } finally {
        globalThis.currentChapterIndex = prev;
    }
});

/* ---------- 💎 碎片账入盘（2026-10-21 每卡一本） ----------
   键必须是 cardId：旧档的 blue/purple/orange 三档键与任何伪造键，写与读两头都要丢。
   rules 那条静态尺只认「sanitizeShards 被 shardCardOf 校验过」这句源码，量不到真写盘/真读盘；
   这里临时挂一份 shardCardOf 桩（save.js 每次调用现取 root.GamePlayer，不缓存），
   白名单换成两张假卡，绕开 player.js 不在本用例组的加载顺序问题。 */
test("💎 碎片按卡号入档：旧档三档键与伪造键写读两头都丢，脏值归整", () => {
    const cards = {
        rat_card: { id: "rat_card", name: "鼠卡", rarity: "blue" },
        ox_card: { id: "ox_card", name: "牛卡", rarity: "purple" }
    };
    const prevPlayer = globalThis.GamePlayer, prevShards = GAME.shards;
    try {
        globalThis.GamePlayer = { shardCardOf: (cardLike) => {
            const c = typeof cardLike === "string" ? cards[cardLike] : cardLike;
            return c && (c.rarity === "blue" || c.rarity === "purple") ? c : null;
        } };
        /* 写侧：卡键留下，旧档三档键与伪造键不许进盘，枚数取整 */
        GAME.shards = { rat_card: 3.9, ox_card: 2, blue: 99, purple: 1, orange: 1, bogus: 7 };
        globalThis.saveGame(true);
        const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
        assert.deepStrictEqual(payload.shards, { rat_card: 3, ox_card: 2 },
            "写侧没把碎片记成卡号：旧档三档键或伪造键混进了盘");

        /* 读侧：盘里塞一份旧档骨架＋脏值，只认卡号；字符串转数、小数 floor、负数与零丢弃 */
        localStorage.setItem(C.STORAGE_KEY, JSON.stringify(Object.assign({}, payload, {
            shards: { rat_card: "4", blue: 99, purple: 8, orange: 7, bogus: 6, ox_card: -2 }
        })));
        freshSave();
        assert.ok(globalThis.loadGame(), "存档未被读到");
        globalThis.applyRestoreIfNeeded();
        assert.deepStrictEqual(GAME.shards, { rat_card: 4 },
            "读侧把旧档三档键/伪造键收成了卡碎片，或脏值没归整（负数该丢、字符串该转数、小数该 floor）");
    } finally {
        globalThis.GamePlayer = prevPlayer;
        GAME.shards = prevShards;
    }
});

test("🎲 本局配点种子跟着存档走：读档拿回存档那一颗，老档没这个键＝0＝不摇", () => {
    const M = globalThis.GameMapData;
    const prev = GAME.runSalt;
    try {
        M.setRunSalt(0);     /* 数据层从「不摇」那一档起步，下面那句「建图前不许灌」才量得到东西 */
        /* ① 落盘带上这一局那颗种子。mint 发生在 main.js 的 initGame（测试桩不跑入口），这里自己拧一颗 */
        GAME.runSalt = 123456;
        globalThis.saveGame(true);
        const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
        assert.strictEqual(payload.runSalt, 123456,
            "种子没进存档：刷新一次就换一副家底，「已清／已开」那本账会漂到别的东西上");

        /* ② 读档必须拿回同一颗，而且建图那一刻真的送进了数据层（唯一的口子在 gamemap 的 build） */
        GAME.runSalt = 0;
        assert.ok(globalThis.loadGame(), "存档未被读到");
        globalThis.applyRestoreIfNeeded();
        assert.strictEqual(GAME.runSalt, 123456, "读档没把种子换回存档里那一颗：同一局重进会摇成另一副");
        assert.strictEqual(M.runSaltOf(), 0, "还没建图就把种子灌进了数据层：这一手该只在 build 里同步一次");
        GameMap.show();
        assert.strictEqual(M.runSaltOf(), 123456, "建图时没把本局种子交给数据层：摇动接在存档上却落不到图上");

        /* ③ 老档没这个键：一律落成 0＝不摇，件数与这一手落地前逐字相同（那条「新默认＝现状不变」） */
        delete payload.runSalt;
        localStorage.setItem(C.STORAGE_KEY, JSON.stringify(payload));
        GAME.runSalt = 999;
        globalThis.loadGame();
        globalThis.applyRestoreIfNeeded();
        assert.strictEqual(GAME.runSalt, 0, "老档没这个键时，页面上 mint 过的一颗种子会盖掉「不摇」那一档");
        GameMap.show();
        assert.strictEqual(M.runSaltOf(), 0, "老档读回来还在摇：那本已清／已开的账是从不摇那一副里写下的");

        /* ④ 脏值：负数、小数、字符串、NaN 全落回 0，不许凭空造出一颗会摇的种子 */
        ["-5", 0.5, "abc", null, NaN].forEach((bad) => {
            const p2 = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
            p2.runSalt = bad;
            localStorage.setItem(C.STORAGE_KEY, JSON.stringify(p2));
            GAME.runSalt = 4242;
            globalThis.loadGame();
            globalThis.applyRestoreIfNeeded();
            assert.strictEqual(GAME.runSalt, 0, `读不懂的 runSalt（${String(bad)}）该当成「不摇」`);
        });
    } finally {
        GAME.runSalt = prev;
        M.setRunSalt(0);
    }
});

test("篡改/残缺的 mapState 会被归一化，不会炸掉地图", () => {
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3,
        player: GAME.player,
        unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0,
        mapMode: true,
        mapState: { rat: { cleared: ["rat_enemy_1", 42, null], opened: "nope", cycle: -3 }, ox: null, tiger: 7 }
    }));
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    assert.deepStrictEqual(Object.keys(GAME.mapState), ["rat"], "null/数字章节应被整条丢掉");
    assert.deepStrictEqual(coreOf(GAME.mapState.rat), { cleared: ["rat_enemy_1"], opened: [], bonus: [], roam: [], kills: 0 });
    /* cycle: -3 是「第几片山野」那一维的遗物（轮换已拍板不做）：白名单里不再认它，读回来就该蒸发 */
    assert.ok(!("cycle" in GAME.mapState.rat), "脏档的 cycle 被读回来了：那一维的白名单没摘干净");
    GameMap.show();
    assert.ok(GameMap.state.ents.length > 0, "脏存档之后地图仍应正常构建");
});

test("C1 洞内账只存已进入与本章领袖，写读都不带临时场景", () => {
    const leaders = [
        { id: "ox_princess", unique: true },
        { id: "dog_prince", unique: true }
    ];
    GAME.data.enemies.push(...leaders);
    GAME.mapState = {
        rat: {
            cleared: ["door", "c1_guard_1"], opened: ["c1_cache"],
            c1: { entered: 1, leaderId: "rat_prince", active: true, player: { x: 2, y: 1 }, backup: { map: { zid: "rat" } } }
        },
        ox: { cleared: [], opened: [], c1: { entered: 0, leaderId: "ox_princess", active: true } },
        dog: { cleared: [], opened: [], c1: { entered: 1, leaderId: "dog_prince" } }
    };
    globalThis.saveGame(true);
    const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.deepStrictEqual(payload.mapState.rat.c1, { entered: 1, leaderId: "rat_prince" },
        "临时洞内状态被写进盘：刷新会读到一份并不存在的现场");
    assert.deepStrictEqual(payload.mapState.ox.c1, { entered: 0, leaderId: "ox_princess" });
    assert.deepStrictEqual(payload.mapState.dog.c1, { entered: 1, leaderId: "" }, "戌狗领袖被写进了洞内账");

    freshSave();
    GAME.data.enemies.push(...leaders);
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    assert.deepStrictEqual(GAME.mapState.rat.c1, { entered: 1, leaderId: "rat_prince" });
    assert.deepStrictEqual(GAME.mapState.ox.c1, { entered: 0, leaderId: "ox_princess" });
    assert.deepStrictEqual(GAME.mapState.dog.c1, { entered: 1, leaderId: "" }, "读档后戌狗又认回了领袖");
    assert.deepStrictEqual(GAME.mapState.rat.cleared, ["door", "c1_guard_1"], "洞内守卫的界内清账仍要在");
    assert.deepStrictEqual(GAME.mapState.rat.opened, ["c1_cache"], "洞内一次性补给仍要是开过的");
});

test("C1 脏账清洗：只认真值 1 与真实本章领袖，临时字段一概不留", () => {
    GAME.data.enemies.push(
        { id: "ox_princess", unique: true },
        { id: "dog_prince", unique: true },
        { id: "dragon_prince", unique: true },
        { id: "monkey_prince", unique: false }
    );
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
        mapState: {
            rat: { cleared: [], opened: [], c1: { entered: "1", leaderId: "ox_prince", active: true } },
            ox: { cleared: [], opened: [], c1: { entered: 2, leaderId: "ox_princess", backup: { fog: "111" } } },
            dog: { cleared: [], opened: [], c1: { entered: 1, leaderId: "dog_prince" } },
            dragon: { cleared: [], opened: [], c1: { entered: 1, leaderId: "dragon_princess" } },
            tiger: { cleared: [], opened: [], c1: { entered: 1, leaderId: "tiger_prince" } },
            monkey: { cleared: [], opened: [], c1: { entered: 1, leaderId: "monkey_prince" } }
        }
    }));
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    assert.deepStrictEqual(GAME.mapState.rat.c1, { entered: 0, leaderId: "" }, "字符串 1 或跨章领袖被读成了有效洞内账");
    assert.deepStrictEqual(GAME.mapState.ox.c1, { entered: 0, leaderId: "ox_princess" }, "本章公主应保留，越界 entered 与快照应清掉");
    assert.deepStrictEqual(GAME.mapState.dog.c1, { entered: 1, leaderId: "" }, "戌狗不迁领袖，脏档也不能把它排除到洞外");
    assert.deepStrictEqual(GAME.mapState.dragon.c1, { entered: 1, leaderId: "" }, "辰龙只有王子，不存在的公主 id 应拒绝");
    assert.deepStrictEqual(GAME.mapState.tiger.c1, { entered: 1, leaderId: "" }, "敌表里不存在的领袖 id 应拒绝");
    assert.deepStrictEqual(GAME.mapState.monkey.c1, { entered: 1, leaderId: "" }, "敌表里有同 id 但不是 unique，也不该认作领袖");
});

test("掉落补给只保留合法格子与正数奖励，越界/脏字段一律丢掉", () => {
    const M = globalThis.GameMapData;
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3,
        player: GAME.player,
        unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0,
        mapMode: true,
        mapState: { rat: {
            cleared: [], opened: ["gone"], kills: "12",
            bonus: [
                { id: "ok", kind: "chest", x: 5, y: 5, reward: { healPercent: 0.4, atkPercent: -3, junk: 9, mana: "0.5" } },
                { id: "oob", kind: "chest", x: M.MAP_W + 4, y: 5, reward: { healPercent: 0.4 } },
                { id: "badkind", kind: "bomb", x: 6, y: 6, reward: { healPercent: 0.4 } },
                { id: "badcell", kind: "shrine", x: 1.5, y: 6, reward: { healPercent: 0.4 } },
                null, "nope"
            ],
            roam: [
                { id: "r0", tier: "demon", enemyId: "rat_demon", x: 8, y: 8, extra: "junk" },
                { id: "r1", tier: "king", enemyId: "rat_king", x: 9, y: 9 },
                { id: "r2", tier: "normal", enemyId: "rat_normal", x: M.MAP_W + 9, y: 3 },
                { id: "r3", tier: "normal", x: 10, y: 10 },
                { id: "r4", tier: "normal", enemyId: "rat_normal", x: 1.5, y: 10 },
                null, "nope"
            ]
        } }
    }));
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    const st = GAME.mapState.rat;
    assert.strictEqual(st.kills, 12, "kills 应归一化成非负整数");
    assert.deepStrictEqual(st.bonus, [{ id: "ok", kind: "chest", x: 5, y: 5, reward: { healPercent: 0.4, mana: 0.5 } }]);
    assert.deepStrictEqual(st.roam, [{ id: "r0", tier: "demon", enemyId: "rat_demon", x: 8, y: 8 }], "补刷记录该只留合法野怪");
});

/* 🗺 图幅按章分档之后，净化裁坐标的尺必须是「这一界自己的幅面」。
   旧写法读的是当前显示章的宽度：玩家停在子鼠（28×20）时读档，丑牛（42×28）那界的宝箱、
   补刷野怪、迷雾位图与烧痕索引会被当成越界/长度不符静默删掉——账没丢在磁盘上，丢在读档那一刻 */
test("🗺 净化按本章幅面裁坐标：小图界当班时，大图界的落点与迷雾一笔不吞", () => {
    const MD = globalThis.GameMapData;
    const ox = MD.sizeOf("ox"), rat = MD.sizeOf("rat");
    assert.ok(ox.w > rat.w && ox.h > rat.h, "用例前提不成立：丑牛不再比子鼠大，这条判据就只是摆设");
    /* 落在子鼠幅面之外、丑牛幅面之内的坐标——旧写法会在这里把它们全裁掉 */
    const inOx = { x: rat.w + 3, y: rat.h + 3 };
    freshSave();
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
        mapState: {
            rat: { cleared: [], opened: [] },
            ox: {
                cleared: [], opened: [],
                bonus: [
                    { id: "oxchest", kind: "chest", x: inOx.x, y: inOx.y, reward: { healPercent: 0.4 } },
                    { id: "pastox", kind: "chest", x: ox.w + 1, y: 5, reward: { healPercent: 0.4 } }
                ],
                roam: [
                    { id: "oxroam", tier: "normal", enemyId: "ox_normal", x: inOx.x, y: inOx.y },
                    { id: "pastox2", tier: "normal", enemyId: "ox_normal", x: 5, y: ox.h + 1 }
                ],
                fog: "0".repeat(ox.w * ox.h),
                burned: [ox.w * ox.h - 1, ox.w * ox.h + 7]
            }
        }
    }));
    /* 把"当前显示"钉在最小的那一界：判据若还吃全局快照，下面四条都会蒸发 */
    MD.generate("rat");
    assert.strictEqual(MD.MAP_W, rat.w, "前提：当前图幅应是子鼠的宽度");
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    const st = GAME.mapState.ox;
    assert.deepStrictEqual(st.bonus.map((b) => b.id), ["oxchest"],
        "大图界的落点被按小图界的尺裁掉了，或越出大图界自己幅面的记录没被裁（闸拆了）");
    assert.deepStrictEqual(st.roam.map((r) => r.id), ["oxroam"],
        "补刷野怪同上：裁错了就是这一界的野怪读档即蒸发");
    assert.strictEqual(typeof st.fog === "string" && st.fog.length === ox.w * ox.h, true,
        "迷雾位图的长度校验用错了幅面：这一界的雾 memory 白存了");
    /* 旧档那张按「第几片」分键的表也要收得进来（区域轮换已拍板不做，读档压回一条串） */
    freshSave();
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
        mapState: { ox: { cleared: [], opened: [], cycle: 0, fog: { 0: "1".repeat(ox.w * ox.h) } } }
    }));
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.mapState.ox.fog, "1".repeat(ox.w * ox.h),
        "老档的分键迷雾表没被压回一条串：读档等于把走过的山野重新糊上");
    assert.deepStrictEqual(st.burned, [ox.w * ox.h - 1], "烧痕索引的格子总数用错了幅面");
});

/* 👟 跑鞋入的是本界的账：字段挂在 mapState[zid].shoe，跟着这一界存亡。
   sanitizeMapState 逐字段重建、只认白名单，漏登记就是「读档即失速」 */
test("👟 跑鞋只入本界的账：写档读回不蒸发，脏值归一，老档的全局解锁按界补回来", () => {
    GAME.mapState = {
        rat: { cleared: [], opened: ["shoe7"], shoe: 1 },
        ox: { cleared: [], opened: [], shoe: 0 }
    };
    GAME.runMode = false;
    globalThis.saveGame(true);
    let payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.strictEqual(payload.mapState.rat.shoe, 1, "本界的鞋账该随 mapState 入档");
    assert.ok(!("shoeUnlocked" in payload), "「整局永久解锁」那个全局位已退役，不该再往存档里写");
    assert.strictEqual(payload.runMode, false, "走/跑偏好也该留下");

    freshSave();
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.mapState.rat.shoe, 1, "重开页面后这一界还该穿着那双鞋");
    assert.strictEqual(GAME.mapState.ox.shoe, 0, "没上脚的界不该被带成上脚");
    assert.strictEqual(GAME.runMode, false, "重开页面后应沿用玩家上次的步态选择");

    /* 脏值：这字段只有上下两档，认不出的写法一律归到 1 或 0，不许凭空给人加一双 */
    freshSave();
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
        mapState: { rat: { opened: [], shoe: "yes" }, ox: { opened: [], shoe: 5 }, tiger: { opened: [] } }
    }));
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.mapState.rat.shoe, 1, "真值该归一成 1");
    assert.strictEqual(GAME.mapState.ox.shoe, 1, "5 也只是「上脚」，不该溢出成五双");
    assert.strictEqual(GAME.mapState.tiger.shoe, 0, "没写这字段的界默认没上脚");

    /* 老档：只有一个整局解锁位、没按界记过账 → 按 opened 里开过的 shoe 实体 id 反推补账，
       免得读档瞬间失速；没掉过鞋的界照新规矩仍只能步行 */
    freshSave();
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true, shoeUnlocked: true,
        mapState: { rat: { opened: ["shoe12", "chest3"] }, ox: { opened: ["shrine2"] }, tiger: { opened: [] } }
    }));
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.mapState.rat.shoe, 1, "老档里开过鞋的那一界该把新账补上");
    assert.strictEqual(GAME.mapState.ox.shoe, 0, "shrine 不是 shoe：按前缀反推不许认错账");
    assert.strictEqual(GAME.mapState.tiger.shoe, 0, "老档没在这一界掉过鞋，就不该凭空能跑");
});

/* 🧾 界级那两本册子（2026-10-20，⑤「让图鉴那笔账跟着整局走」）：laidBeasts＝这一界落过地的脸（分母），
   metBeasts＝你挨到它、它开了口的那几张（收据）。两本存的全是物种键，不存坐标——
   所以 sanitize 只认字符串数组，别的丢掉：图鉴那两行拿的就是这个长度，脏值进来就成了「凭空多出一张脸」。
   老档缺这一栏一律按空册子起步，不回补（作者口径「旧的存档全都不用管」）。 */
test("🧾 界级两本册子入档：写档读回不蒸发，脏值夹回册子，缺栏按空册起步", () => {
    GAME.mapState = {
        rat: { cleared: [], opened: [], laidBeasts: ["toad", "cat"], metBeasts: ["toad"] },
        ox: { cleared: [], opened: [], laidBeasts: ["fish"], metBeasts: [] }
    };
    GAME.runMode = false;
    globalThis.saveGame(true);
    const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.deepStrictEqual(payload.mapState.rat.laidBeasts, ["toad", "cat"], "分母该随 mapState 入档");
    assert.deepStrictEqual(payload.mapState.rat.metBeasts, ["toad"], "收据该随 mapState 入档");

    freshSave();
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    assert.deepStrictEqual(GAME.mapState.rat.laidBeasts, ["toad", "cat"], "重开页面后分母没了：⑤ 那条「跟着整局走」当场没兑现");
    assert.deepStrictEqual(GAME.mapState.rat.metBeasts, ["toad"], "重开页面后收据没了：亲手见着过的那几张又暗回去");
    assert.deepStrictEqual(GAME.mapState.ox.laidBeasts, ["fish"], "落过地却没见着的那一界：分母在、收据空，那句「还差 1 张」才报得出来");
    assert.deepStrictEqual(GAME.mapState.ox.metBeasts, [], "没见着过的那一界不该被凭空记上一张");

    freshSave();
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
        mapState: {
            rat: { opened: [], laidBeasts: "toad", metBeasts: [1, null, "cat", "cat"] },
            ox: { opened: [] }
        }
    }));
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.deepStrictEqual(GAME.mapState.rat.laidBeasts, [], "分母写成一条字符串：该当没这本册子，不该读成「见过一张」");
    assert.deepStrictEqual(GAME.mapState.rat.metBeasts, ["cat"], "收据里的数字与空值该丢掉、同一张脸只留一遍，图鉴那句「还差几张」量的就是这个长度");
    assert.deepStrictEqual(GAME.mapState.ox.laidBeasts, [], "老档缺这一栏的界按空册子起步：不做回补");
    assert.strictEqual(GAME.mapState.ox.metBeasts.length, 0, "老档没记过收据的界读回来该是空的：「见着过几张」不许凭空有一份");
});

/* 🏃 那口气入的是本界的账：剩几点、力竭闩、步行零头三个数一起走，不存坐标也不存步态偏好。
   漏登记＝刷新一次气力满血复活（跑鞋那条「读档即失速」的反向版本）／力竭自己散了／零头白送两格；
   不夹紧＝脏档里写个 1e9 就能把这一界跑穿，写个 -30 就欠下负数。 */
test("🏃 奔跑体力入档：气力／力竭／步行零头一起往返；脏值各回人话范围、缺字段按满的一格起步", () => {
    GAME.mapState = {
        rat: { cleared: [], opened: [], shoe: 1, stam: 47, tired: 0, walkAcc: 2 },
        ox: { cleared: [], opened: [], shoe: 1, stam: 0, tired: 1, walkAcc: 0 }
    };
    globalThis.saveGame(true);
    const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.strictEqual(payload.mapState.rat.stam, 47, "这一界剩几点该随 mapState 入档");
    assert.strictEqual(payload.mapState.rat.tired, 0, "没力竭这一位该老实写 0");
    assert.strictEqual(payload.mapState.rat.walkAcc, 2, "步行零头没进档：刷新一次白送两格");
    assert.strictEqual(payload.mapState.ox.stam, 0, "跑光的那界也该存得下 0——不然读档就是白送一口满的");
    assert.strictEqual(payload.mapState.ox.tired, 1, "力竭闩没进档：刷新一次力竭自己散了");

    freshSave();
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.mapState.rat.stam, 47, "重开页面后那口气该还是 47 点");
    assert.strictEqual(GAME.mapState.rat.tired, 0, "重开页面后没力竭的那界被闩上了");
    assert.strictEqual(GAME.mapState.rat.walkAcc, 2, "重开页面后步行零头丢了");
    assert.strictEqual(GAME.mapState.ox.stam, 0, "重开页面后跑光的那界该还空着");
    assert.strictEqual(GAME.mapState.ox.tired, 1, "重开页面后力竭的那界该还闩着");

    /* 脏值：认不出的写法回到「满的一格」（＝从没在这一界跑过），越界的一律夹紧，小数抹平 */
    freshSave();
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
        mapState: {
            rat: { opened: [], stam: "yes" }, ox: { opened: [], stam: 1e9 },
            tiger: { opened: [], stam: -30 }, rabbit: { opened: [], stam: 12.7 },
            snake: { opened: [] }
        }
    }));
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.mapState.rat.stam, 120, "认不出的值该回到满的那一格，而不是清零罚人");
    assert.strictEqual(GAME.mapState.ox.stam, 120, "1e9 没夹住：脏档能买一界跑穿");
    assert.strictEqual(GAME.mapState.tiger.stam, 0, "负数没夹住");
    assert.strictEqual(GAME.mapState.rabbit.stam, 12, "小数没抹平：读回来的点数会带着 .7 去比大小");
    assert.strictEqual(GAME.mapState.snake.stam, 120, "老档没这个字段＝从没在这一界跑过，按满的一格起步");

    /* 力竭闩与步行零头各自的白名单：真值归 1、认不出的归 0；零头封顶读 STAM_WALK_TILES 现算（0..3） */
    freshSave();
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
        mapState: {
            rat: { opened: [], stam: 60, tired: 5, walkAcc: 99 },
            ox: { opened: [], stam: 60, tired: "yes", walkAcc: -4 },
            tiger: { opened: [], stam: 60, tired: null, walkAcc: 2.8 },
            rabbit: { opened: [], stam: 60 }
        }
    }));
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.mapState.rat.tired, 1, "真值没归一成 1：力竭闩读丢了");
    assert.strictEqual(GAME.mapState.rat.walkAcc, 3, "零头封顶没读 STAM_WALK_TILES：99 格零头原样带进了下一界");
    assert.strictEqual(GAME.mapState.ox.tired, 1, "非空的力竭写法该归 1（与 👟 那条「yes＝上脚」同一口径）");
    assert.strictEqual(GAME.mapState.ox.walkAcc, 0, "负零头没夹住");
    assert.strictEqual(GAME.mapState.tiger.tired, 0, "空的力竭写法该归 0，而不是凭空闩上");
    assert.strictEqual(GAME.mapState.tiger.walkAcc, 2, "小数零头没抹平");
    assert.strictEqual(GAME.mapState.rabbit.tired, 0, "老档没这一位＝没力竭");
    assert.strictEqual(GAME.mapState.rabbit.walkAcc, 0, "老档没零头＝正好凑整");

    /* 0 点却没写力竭的脏档：读回来那一刻由 chapterState 补闩（0 点还能跑＝脏档买通跑鞋） */
    freshSave();
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
        mapState: { rat: { opened: [], stam: 0 } }
    }));
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    GameMap.show();
    assert.strictEqual(GAME.mapState.rat.tired, 1, "0 点进门却没闩上力竭：读档白送一界奔跑");
});

/* 🔥 烧卡那一本每界账：漏登记＝刷新一次就又能烧一张，「每界一次」当场作废；
   脏值只认 0/1（与 gateOpen 同一条夹法），下一界的钥匙不跟着上一界走 */
test("🔥 烧卡旗标入档：这一界烧过就活着、下一界不跟；脏值夹成 0/1", () => {
    GAME.mapState = {
        rat: { cleared: [], opened: [], burnUsed: 1 },
        ox: { cleared: [], opened: [], burnUsed: 0 }
    };
    globalThis.saveGame(true);
    const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.strictEqual(payload.mapState.rat.burnUsed, 1, "烧卡旗标没进盘：刷新一次就又能烧一张");
    assert.strictEqual(payload.mapState.ox.burnUsed, 0, "没烧过的那界该老实写 0");

    freshSave();
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.mapState.rat.burnUsed, 1, "重开页面后那一界的烧卡额度自己回来了");
    assert.strictEqual(GAME.mapState.ox.burnUsed, 0, "没烧过的那界读回来成了烧过");

    /* 脏档：越界值夹成 1，认不出的写法当没烧过 */
    freshSave();
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
        mapState: {
            rat: { opened: [], burnUsed: 9 },
            ox: { opened: [], burnUsed: "yes" }
        }
    }));
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.mapState.rat.burnUsed, 1, "越界值没夹成 1：脏档写个 9 也只是一次");
    assert.strictEqual(GAME.mapState.ox.burnUsed, 0, "认不出的写法该当没烧过");
});

/* ---------- 🚣 修筏那两笔账的出入盘 ----------
   锯（inv.saw）与委托终态（boatQuest）。本机没有「区域轮次」那一维：修没修就读 boatQuest===2，
   与 gamemap 的 boatBroken 同一个数——所以这里只有两笔，漏一笔就是「刷新一次筏又烂一回／锯又丢一把」。
   脏值与 ⛏️ 锤凿同一条封顶口径：七把锯夹在一把，读不懂的委托号当成没接。 */
test("🚣 修筏账出得了盘：手里的锯与委托终态各回各位；脏值夹回人话范围", () => {
    const prev = globalThis.currentChapterIndex;
    globalThis.currentChapterIndex = () => 10;              // 亥猪：这一族唯一有账的界
    try {
        GameMap.show();
        const st = GAME.mapState.pig;
        assert.ok(GameMap.state.map.river && st, "亥猪没有水带：这一族没有账可记");
        st.inv.saw = 1;
        st.boatQuest = 2;
        globalThis.saveGame(true);
        const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
        assert.strictEqual(payload.mapState.pig.inv.saw, 1, "手里的锯没写进盘：刷新一次锯就没了");
        assert.strictEqual(payload.mapState.pig.boatQuest, 2, "修筏委托的终态没写进盘：村民把已交差的说成没接，筏当场又烂一回");

        freshSave();
        assert.ok(globalThis.loadGame());
        globalThis.applyRestoreIfNeeded();
        assert.strictEqual(GAME.mapState.pig.inv.saw, 1, "锯没读回来");
        assert.strictEqual(GAME.mapState.pig.boatQuest, 2, "委托终态没读回来");

        freshSave();
        localStorage.setItem(C.STORAGE_KEY, JSON.stringify(Object.assign({}, payload, {
            mapState: { pig: { cleared: [], opened: [], boatQuest: "yes", inv: { saw: 7 } } }
        })));
        globalThis.loadGame();
        globalThis.applyRestoreIfNeeded();
        assert.strictEqual(GAME.mapState.pig.inv.saw, 1, "七把锯该夹在一把封顶：猪界的锯不许背着无限把旅行");
        assert.strictEqual(GAME.mapState.pig.boatQuest, 0, "读不懂的委托号该当成「没接过」，而不是凭空交差");

        freshSave();
        localStorage.setItem(C.STORAGE_KEY, JSON.stringify(Object.assign({}, payload, {
            mapState: { pig: { cleared: [], opened: [], boatQuest: 9, inv: { saw: 1 } } }
        })));
        globalThis.loadGame();
        globalThis.applyRestoreIfNeeded();
        assert.strictEqual(GAME.mapState.pig.boatQuest, 2, "越界的委托号没夹到终态：3 与 2 在运行时是同一句话");
    } finally {
        globalThis.currentChapterIndex = prev;
    }
});

test("mapMode=false 时读档不会强开地图视图", () => {
    GameMap.show();
    assert.ok(!els["map-view"].classList.contains("d-none"));
    GAME.mapMode = false;
    globalThis.saveGame(true);
    freshSave();
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.mapMode, false);
    assert.strictEqual(GameMap.enabled(), false);
});

/* ---------- 🎒 行囊（跨章背包）：整局账，不进 mapState ----------
   跨章的是**干粮本身**：它挂在 GAME 上跟着整局走（与 stats／rewardPity 同族），而它要还的那口气
   `stam` 仍在 mapState 里按界记。两本账分开才谈得上「在哪一界吃还哪一界的力气」，所以这里钉的是
   前一本：写回不蒸发、脏值夹回 SNACK_CAP、老档（没有 bag 这一格）按空包起步——凭空多出干粮最伤。 */
test("🎒 行囊入档：写回不蒸发、脏值夹回封顶、老档缺这一格按空包起步", () => {
    const MD = globalThis.GameMapData;
    GAME.bag = { snack: 3 };
    GAME.mapState = { rat: { cleared: [], opened: [] } };
    globalThis.saveGame(true);
    const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.strictEqual(payload.bag.snack, 3, "行囊里那几枚该随整局入档");

    freshSave();
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.bag.snack, 3, "重开页面后行囊该还是那三枚——跨章背包就这一件事");

    /* 脏值：认不出的写法归 0（空包）、越界的夹到封顶、小数抹平 */
    [[{ snack: "yes" }, 0, "认不出的值该归空包，而不是凭空变出干粮"],
     [{ snack: 1e9 }, MD.SNACK_CAP, "1e9 没夹住：脏档能背一仓库饼进终章"],
     [{ snack: -5 }, 0, "负数没夹住"],
     [{ snack: 4.9 }, 4, "小数没抹平"]].forEach(([bag, want, why]) => {
        freshSave();
        localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
            version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
            deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
            mapState: {}, bag
        }));
        globalThis.loadGame();
        globalThis.applyRestoreIfNeeded();
        assert.strictEqual(GAME.bag.snack, want, why);
    });
    /* 老档没有 bag 这一格＝空包起步，读档不该凭空多出干粮 */
    freshSave();
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true, mapState: {}
    }));
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.bag.snack, 0, "老档没有 bag 这一格＝空包起步");
});

/* ---------- 🧭 罗盘（小地图）：整局一枚布尔，不进 mapState ----------
   帮助与《游戏说明》都写着「整局带着、换界不掉」：它得跟 bag 同族进整局载荷。
   画图闸只认严格 true——脏档里一个 1 或 "yes" 不许把小地图凭空点亮；老档没这一格＝没有（不回补）。 */
test("🧭 罗盘入档：写回不丢、只认真 true、老档缺这一格按没有起步", () => {
    GAME.compass = true;
    GAME.mapState = { rat: { cleared: [], opened: [] } };
    globalThis.saveGame(true);
    const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.strictEqual(payload.compass, true, "罗盘该随整局入档：换一台机器读回来也还在");

    freshSave();
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.compass, true, "读档没把罗盘拿回来：整局带着的家当一刷新就没了");

    [1, "yes", {}].forEach((bad) => {
        freshSave();
        localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
            version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
            deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true,
            mapState: {}, compass: bad
        }));
        globalThis.loadGame();
        globalThis.applyRestoreIfNeeded();
        assert.strictEqual(GAME.compass, false, `认不出的 compass（${JSON.stringify(bad)}）该当成没拿：画图闸只认 true`);
    });
    freshSave();
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify({
        version: 3, player: GAME.player, unlockedIds: [], deployedIds: [],
        deadUniques: [], revengeQueue: [], chapterProgress: 0, mapMode: true, mapState: {}
    }));
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.compass, false, "老档没有 compass 这一格＝没有罗盘（不回补）");
});

/* =========================================================
 * 💾 多存档槽位：键名分裂 / 切槽落盘 / 卡面摘要 / 改名
 * ========================================================= */
function clearStore() {
    store.clear();
    reloads.n = 0;
    delete globalThis.StoryEngine;
    delete globalThis.StoryState;
    freshSave();
}

test("三槽各写各的键：第 1 槽沿用老键名（老玩家零迁移），切槽＝先落盘再挪指针再重载", () => {
    clearStore();
    assert.strictEqual(GS.SLOT_COUNT, 3);
    assert.strictEqual(GS.activeSlot(), 1, "没有槽位索引时该默认第 1 槽");
    assert.strictEqual(GS.slotName(1), "存档一", "默认槽名要用人话，不是 slot_1");

    GAME.player.level = 7;
    globalThis.saveGame(true);
    assert.ok(store.has(C.STORAGE_KEY), "第 1 槽换了键名＝老玩家存档原地蒸发");
    assert.ok(!store.has(C.STORAGE_KEY + "_2"), "没存过的第 2 槽不该凭空长出档案");

    /* 换槽：当前槽现场先刷出去，指针才挪 */
    assert.ok(GS.switchSlot(2), "换槽被拒");
    assert.strictEqual(reloads.n, 1, "换槽没整页重载：运行时状态会带着上一槽的记忆继续跑");
    assert.strictEqual(GS.activeSlot(), 2);
    assert.strictEqual(JSON.parse(store.get(C.STORAGE_KEY)).player.level, 7, "切走时没把第 1 槽的现场落盘");

    /* 新一局写第 2 槽：第 1 槽一个字都不能动 */
    freshSave();
    GAME.player.level = 2;
    globalThis.saveGame(true);
    assert.strictEqual(JSON.parse(store.get(C.STORAGE_KEY + "_2")).player.level, 2);
    assert.strictEqual(JSON.parse(store.get(C.STORAGE_KEY)).player.level, 7, "第 2 槽的保存覆盖到第 1 槽头上");

    /* 读档与保存都只认脚下这一槽 */
    freshSave();
    assert.ok(globalThis.loadGame());
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.player.level, 2, "读到了别的槽的进度");

    assert.ok(GS.switchSlot(1));
    assert.strictEqual(reloads.n, 2);
    freshSave();
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.player.level, 7, "换回第 1 槽之后进度没了");
});

test("换槽与读档共用同一道闸门：战斗中／剧情中不许切，非法槽号一律拒绝", () => {
    clearStore();
    globalThis.saveGame(true);

    GAME.battleActive = true;
    assert.strictEqual(GS.switchSlot(3), false, "战斗中换槽——已排程的敌方定时器会打到新状态上");
    assert.strictEqual(GS.activeSlot(), 1, "被拒的换槽把指针挪了");
    GAME.battleActive = false;

    globalThis.StoryEngine = { getState: () => null };
    globalThis.StoryState = { isPlaying: true };
    assert.strictEqual(GS.switchSlot(3), false, "剧情演出中换槽");
    assert.strictEqual(GS.activeSlot(), 1, "被拒的换槽把指针挪了");
    assert.strictEqual(reloads.n, 0, "被拒的换槽还是重载了页面");
    delete globalThis.StoryEngine;
    delete globalThis.StoryState;

    [0, 4, 99, "2x", null, undefined, NaN, {}].forEach((bad) => {
        assert.strictEqual(GS.switchSlot(bad), false, "槽号 " + String(bad) + " 不该被接受");
        assert.strictEqual(GS.clearSlot(bad), false, "清空非法槽号：" + String(bad));
    });
    assert.strictEqual(reloads.n, 0);
    assert.ok(store.has(C.STORAGE_KEY), "非法槽号的操作把第 1 槽顺手清掉了");
});

test("NG+ 通关数／结局收集跨槽共享：旁路键刻意不加槽位后缀", () => {
    clearStore();
    globalThis.saveGame(true);
    store.set("liyue_ng", JSON.stringify({ clears: 2 }));
    store.set("liyue_meta", JSON.stringify({ endings: { ending_a: 1 }, readNodes: { n1: 1 } }));

    assert.ok(GS.switchSlot(2));
    globalThis.saveGame(true);
    assert.strictEqual(GS.readNg(), 2, "换槽把 NG+ 通关数带走了：跨周目永远只有 1 个周目");
    assert.strictEqual(GS.seenEndingCount(), 1, "换槽把结局收集带走了");
    assert.strictEqual(GS.nodeRead("n1"), true, "换槽把已读剧情清掉了：同一句话会重播");
    assert.strictEqual(GS.bumpNg(), 3);

    /* 心跳键是唯一刻意「按槽分裂」的旁路键——它记的是「谁正开着这一槽」，跟局无关但必须跟槽 */
    const suffixed = Array.from(store.keys()).filter((k) => k.endsWith("_2") && !k.startsWith("liyue_hb_"));
    assert.deepStrictEqual(suffixed, [C.STORAGE_KEY + "_2"],
        "只有主存档该按槽分裂——NG+/结局/已读剧情/自定义卡池/UI 设置记的是「你这个人」，不是「这一局」");

    /* clearSave / clearSlot 都只动那一槽 */
    GS.clearSave();
    assert.ok(!store.has(C.STORAGE_KEY + "_2"), "clearSave 该清当前槽");
    assert.ok(store.has(C.STORAGE_KEY), "clearSave 越界把别的槽清了");
    assert.strictEqual(GS.readNg(), 3, "清空一槽把跨周目成长也抹了");
    assert.strictEqual(GS.seenEndingCount(), 1, "清空一槽把结局收集抹了");
    GS.clearSlot(1);
    assert.ok(!store.has(C.STORAGE_KEY));
    assert.strictEqual(GS.readNg(), 3);
});

test("槽位卡面：只读原始 JSON 不碰现场，空槽／旧档／残档各有话说", () => {
    clearStore();
    let rows = GS.slotList();
    assert.strictEqual(rows.length, GS.SLOT_COUNT);
    assert.deepStrictEqual(rows.map((r) => r.exists), [false, false, false], "空 localStorage 不该报「有档」");
    assert.strictEqual(rows[0].active, true);
    assert.strictEqual(rows[1].active, false);

    GAME.player.level = 12;
    GAME.chapterIndex = 5;
    globalThis.saveGame(true);
    rows = GS.slotList();
    assert.strictEqual(rows[0].exists, true);
    assert.strictEqual(rows[0].level, 12);
    assert.strictEqual(rows[0].chapter, 5, "卡面拿不到章节游标：第几界只能是猜的");
    assert.ok(Number.isFinite(rows[0].savedAt) && rows[0].savedAt > 0, "payload 没打 savedAt 时间戳");
    assert.strictEqual(GAME.player.level, 12, "列槽位把某一档读进了现场");
    assert.deepStrictEqual(GAME.mapState, {}, "列槽位改写了地图进度");

    /* 旧档没有 savedAt：卡面该走「旧档」分支，而不是 NaN 分钟前 */
    const old = JSON.parse(store.get(C.STORAGE_KEY));
    delete old.savedAt;
    old.chapterIndex = "7";
    store.set(C.STORAGE_KEY, JSON.stringify(old));
    rows = GS.slotList();
    assert.strictEqual(rows[0].savedAt, null);
    assert.strictEqual(rows[0].chapter, 7, "章节号写成字符串就当没有：卡面会谎报界数");

    /* 非 v3 的残档不算有档；脏 JSON 不该炸掉整个浮层 */
    store.set(C.STORAGE_KEY + "_3", JSON.stringify({ version: 2, player: { level: 1, hpMax: 1 } }));
    assert.strictEqual(GS.slotList()[2].exists, false, "非 v3 的残档在卡面上冒充进度");
    store.set(C.STORAGE_KEY + "_3", "{ not json");
    assert.doesNotThrow(() => GS.slotList());
});

test("槽名：12 字封顶、剥掉控制符与尖括号，清空就回落默认人话名", () => {
    clearStore();
    assert.ok(GS.renameSlot(2, "  我的鼠界长线  "));
    assert.strictEqual(GS.slotName(2), "我的鼠界长线");
    assert.strictEqual(GS.slotList()[1].name, "我的鼠界长线");

    GS.renameSlot(1, "一二三四五六七八九十一二三四五六七八九");
    assert.strictEqual(GS.slotName(1).length, 12, "槽名没截到 12 字：浮层一行放不下");

    GS.renameSlot(3, "<img src=x onerror=alert(1)>");
    assert.ok(!/[<>]/.test(GS.slotName(3)), "槽名里还留着尖括号");

    GS.renameSlot(2, "   ");
    assert.strictEqual(GS.slotName(2), "存档二", "改名清空后没回落默认名");
    assert.strictEqual(GS.renameSlot(4, "x"), false);
    assert.ok(["存档一", "存档二", "存档三"].includes(GS.slotName(99)),
        "非法槽号没有默认名可回落：按钮上会写出 undefined");

    /* 索引键被手工写坏时按「没有」处理，别把浮层炸掉 */
    store.set("liyue_slots", "{ broken");
    assert.strictEqual(GS.activeSlot(), 1);
    assert.strictEqual(GS.slotName(2), "存档二");
    store.set("liyue_slots", JSON.stringify({ active: 9, names: { 2: "  残留  " } }));
    assert.strictEqual(GS.activeSlot(), 1, "越界的活动槽号被照单全收");
    assert.strictEqual(GS.slotName(2), "残留");
});

/* ---------- 双标签页同槽检测：只提示、不同步 ----------
   口径：整份 payload 覆盖写，两个标签页开同一槽 = 后写者悄悄抹掉前者进度。
   救济只有 ⚙️ 调试里的 📂 重读当前槽，玩家不知道自己需要它，所以必须在场时就说破。 */
const HB = (n) => "liyue_hb_" + (n <= 1 ? C.STORAGE_KEY : C.STORAGE_KEY + "_" + n);
function hbOf(n) { try { return JSON.parse(store.get(HB(n)) || "null"); } catch (e) { return null; } }
const toasts = () => logPushes.filter((p) => p.opts && p.opts.toast);

test("另一个标签页新鲜心跳 + 不同令牌 = 当场说破（带 toast）", () => {
    store.delete(HB(1));
    GS.checkSlotConflict();                     // 本会话先自报家门
    store.set(HB(1), JSON.stringify({ t: "t-other-tab", at: Date.now() }));
    assert.strictEqual(GS.checkSlotConflict(), true, "并发同槽没被识别出来");
    const hit = toasts().filter((p) => /另一个标签页/.test(p.msg));
    assert.strictEqual(hit.length, 1, "该提示一次，且必须走 toast：" + JSON.stringify(toasts()));
    assert.strictEqual(hit[0].level, "warning");
    assert.match(hit[0].msg, /覆盖/, "提示要写清后果是「后保存者覆盖」");
    assert.notStrictEqual(hbOf(1).t, "t-other-tab", "说破之后要接管心跳，别人写坏的记录不该留着");
});

test("自己的心跳（同令牌）无论新旧都不算冲突；空档/陈旧心跳也不算", () => {
    store.set(HB(1), JSON.stringify({ t: hbOf(1) ? hbOf(1).t : GS.readConflictingBeat(1), at: 0 }));
    assert.strictEqual(GS.readConflictingBeat(1).stale, true, "自己的过期心跳被当成冲突");
    assert.strictEqual(GS.checkSlotConflict(), false, "同令牌不该提示");
    store.delete(HB(1));
    assert.strictEqual(GS.checkSlotConflict(), false, "没有心跳键（首次游玩）不该提示");
    assert.strictEqual(hbOf(1).at > 0, true, "checkSlotConflict 该顺手敲一次新鲜心跳");
});

test("心跳按槽分裂：换到没被并发占用的槽不该报冲突", () => {
    store.set(HB(1), JSON.stringify({ t: "t-other-tab", at: Date.now() }));
    store.set("liyue_slots", JSON.stringify({ active: 2, names: {} }));
    assert.strictEqual(GS.activeSlot(), 2);
    assert.strictEqual(GS.checkSlotConflict(), false, "第 2 槽没人占，却在拿第 1 槽的心跳报警");
    assert.ok(hbOf(2), "没为当前槽敲心跳");
    store.set(HB(2), JSON.stringify({ t: "t-yet-another", at: Date.now() }));
    assert.strictEqual(GS.checkSlotConflict(), true, "当前槽被占时不吱声");
    assert.strictEqual(hbOf(1).t, "t-other-tab", "第 2 槽的心跳写到了第 1 槽的键上");
    store.set("liyue_slots", JSON.stringify({ active: 1, names: {} }));
});

test("🗑️ 清槽连带清掉心跳键，重置后的同槽不再误报", () => {
    store.set("liyue_slots", JSON.stringify({ active: 1, names: {} }));
    GS.checkSlotConflict();
    assert.ok(hbOf(1), "没敲心跳");
    GS.clearSlot(1);
    assert.strictEqual(store.has(HB(1)), false, "心跳残留 = 下次进档自己跟自己打架");
});

/* 存储失败门用独立 vm 载入真 save.js：不碰浏览器、不落临时文件，也不会把上一例的
   sideFailSeen／常驻错误带进下一例。localStorage 的每个方法都可单独换成抛错桩。 */
function makeSaveCtx(options = {}) {
    const savePath = path.join(__dirname, "../js/save.js");
    const source = fs.readFileSync(savePath, "utf8");
    const store = new Map();
    const logs = [];
    const setCalls = [];
    const removeCalls = [];
    const reloads = { n: 0 };
    const storage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { setCalls.push(k); store.set(k, String(v)); },
        removeItem: (k) => { removeCalls.push(k); store.delete(k); }
    };
    const game = {
        player: { level: 5, hp: 100, hpMax: 100, mp: 20, mpMax: 20, perm: {}, statuses: {} },
        unlockedCards: [], deployedCards: [], deadUniques: [], revengeQueue: [], defeatedNormal: [],
        chapterProgress: 0, chapterIndex: 1, mapState: {}, stats: {}, rewardPity: 0,
        bag: { snack: 0, letter: 0 }, compass: false, shards: {}, runSalt: 0,
        mapMode: true, runMode: true, battleActive: false
    };
    const ctx = {
        GAME: game,
        GameConst: { STORAGE_KEY: C.STORAGE_KEY, CHAPTER_ORDER: C.CHAPTER_ORDER },
        GameUtil: {},
        GameLog: {
            push: (msg, level, opts) => logs.push({ msg: String(msg), level, opts: opts || {} }),
            scoped() { return this; }
        },
        GameFx: {},
        location: {
            reload() {
                reloads.n++;
                if (options.reloadError) throw options.reloadError;
            }
        }
    };
    let runnable = source;
    if (Object.prototype.hasOwnProperty.call(options, "storageGetter")) {
        ctx.__storageGetter = options.storageGetter;
        runnable = 'Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { return globalThis.__storageGetter(); } });\n' + source;
    } else {
        ctx.localStorage = storage;
    }
    vm.runInNewContext(runnable, ctx, { filename: savePath });
    return { GS: ctx.GameSave, GAME: game, store, logs, setCalls, removeCalls, reloads, storage };
}

test("存档写操作在正常路径返回 true；没有 player 时 saveGame 返回 false", () => {
    const { GS, GAME, reloads } = makeSaveCtx();
    assert.strictEqual(GS.isStorageAvailable(), true, "存储桩可用时 API 应报可用");
    assert.strictEqual(GS.getStorageError(), null, "没有失败时不该残留错误");
    assert.strictEqual(GS.saveGame(true), true);
    assert.strictEqual(GS.saveGame(), true);
    assert.strictEqual(GS.renameSlot(2, "第二档"), true);
    assert.strictEqual(GS.switchSlot(2), true);
    assert.strictEqual(reloads.n, 1, "正常切槽仍应整页重载");
    assert.strictEqual(GS.clearSlot(2), true);
    assert.strictEqual(GS.clearSave(), true);
    GAME.player = null;
    assert.strictEqual(GS.saveGame(true), false, "没有 player 不能伪装成已保存");
});

test("localStorage getter 抛 SecurityError：saveGame/switchSlot 明确失败且不重载", () => {
    const denied = new Error("storage denied");
    denied.name = "SecurityError";
    const { GS, logs, reloads } = makeSaveCtx({ storageGetter() { throw denied; } });
    assert.strictEqual(GS.saveGame(true), false, "加载时被拒绝的存储不能装作保存成功");
    assert.strictEqual(GS.switchSlot(2), false, "存储不可用不能继续切槽");
    assert.strictEqual(reloads.n, 0, "SecurityError 后仍重载＝把玩家带进没有存档的槽");
    assert.strictEqual(GS.isStorageAvailable(), false);
    assert.strictEqual(GS.getStorageError(), denied, "要保留最初的 SecurityError 供 UI 解释");
    const seen = [];
    const unsubscribe = GS.onStorageFailure((error) => seen.push(error));
    assert.deepStrictEqual(seen, [denied], "注册时已有错误必须立即回调");
    assert.strictEqual(typeof unsubscribe, "function");
    assert.ok(logs.some((p) => p.level === "danger" && /storage denied/.test(p.msg)), "失败仍要进 danger 日志");
});

test("主档 setItem 配额失败：返回 false、常驻错误、silent 不 toast、普通保存显式 danger", () => {
    const { GS, storage, logs, setCalls, reloads } = makeSaveCtx();
    const quota = new Error("QuotaExceeded：主档写满");
    const originalSet = storage.setItem;
    storage.setItem = (k, v) => {
        if (k === C.STORAGE_KEY) throw quota;
        return originalSet(k, v);
    };
    const seen = [];
    GS.onStorageFailure((error) => seen.push(error));

    assert.strictEqual(GS.saveGame(true), false, "主档没写进去不能返回成功");
    assert.strictEqual(GS.isStorageAvailable(), false, "HAS_LS 为真也不能掩盖配额失败");
    assert.strictEqual(GS.getStorageError(), quota);
    assert.deepStrictEqual(seen, [quota], "首次写入失败要通知订阅者");
    const silentFail = logs.filter((p) => /^保存失败：/.test(p.msg)).at(-1);
    assert.strictEqual(silentFail.level, "danger");
    assert.strictEqual(silentFail.opts.toast, false, "silent 战斗自动保存可不 toast");

    assert.strictEqual(GS.saveGame(false), false);
    const normalFail = logs.filter((p) => /^保存失败：/.test(p.msg)).at(-1);
    assert.strictEqual(normalFail.level, "danger", "普通保存失败必须显式 danger");
    assert.strictEqual(normalFail.opts.toast, true, "普通保存失败要走到现有 toast 体验");
    assert.deepStrictEqual(seen, [quota, quota], "后续每次失败都要回调");

    const late = [];
    const unsubscribe = GS.onStorageFailure((error) => late.push(error));
    assert.deepStrictEqual(late, [quota], "错误发生后注册也必须立即收到当前错误");
    unsubscribe();
    assert.strictEqual(GS.saveGame(true), false);
    assert.strictEqual(late.length, 1, "取消订阅后不应再回调");

    assert.strictEqual(GS.switchSlot(2), false, "当前档保存失败必须停现场");
    assert.strictEqual(reloads.n, 0, "主档配额失败后不能 reload");
    assert.strictEqual(GS.activeSlot(), 1, "当前档失败时不应尝试挪活动指针");
    assert.ok(!setCalls.includes("liyue_slots"), "当前档失败后连索引写都不该发生");
});

test("索引 setItem 失败：当前档可保存但 switchSlot 返回 false、不 reload、不提示成功", () => {
    const { GS, storage, store, logs, reloads } = makeSaveCtx();
    const quota = new Error("QuotaExceeded：索引写满");
    const originalSet = storage.setItem;
    storage.setItem = (k, v) => {
        if (k === "liyue_slots") throw quota;
        return originalSet(k, v);
    };
    const seen = [];
    GS.onStorageFailure((error) => seen.push(error));

    assert.strictEqual(GS.switchSlot(2), false, "索引没写进去不能装作换槽成功");
    assert.ok(store.has(C.STORAGE_KEY), "两步切槽仍应先把当前档落盘");
    assert.strictEqual(GS.activeSlot(), 1, "索引失败后活动槽必须留在原处");
    assert.strictEqual(reloads.n, 0, "两步中任何一步失败都不能 reload");
    assert.deepStrictEqual(seen, [quota]);
    assert.strictEqual(GS.getStorageError(), quota);
    assert.strictEqual(GS.isStorageAvailable(), false);
    const fails = logs.filter((p) => /^保存失败：/.test(p.msg));
    assert.strictEqual(fails.length, 1, "旁路键已有 toast，中央错误状态不应再补一条");
    assert.strictEqual(fails[0].level, "danger");
    assert.strictEqual(fails[0].opts.toast, true);
    assert.ok(!logs.some((p) => p.msg === "进度已保存"), "索引失败不能提示保存成功");
});

test("换槽重载抛错且回滚可写：索引与槽位卡面都留在原槽", () => {
    const { GS, GAME, store, reloads } = makeSaveCtx({ reloadError: new Error("reload denied") });
    GAME.player.level = 8;
    assert.strictEqual(GS.switchSlot(2), false);
    assert.strictEqual(reloads.n, 1);
    assert.strictEqual(JSON.parse(store.get("liyue_slots")).active, 1, "回滚写成功时索引也要回到原槽");
    assert.strictEqual(GS.slotList()[0].active, true, "槽位卡面还指着目标槽");
    assert.strictEqual(GS.slotList()[1].active, false, "目标槽不该被标成当前槽");
    assert.strictEqual(GS.slotList()[2].active, false, "第三槽不该被标成当前槽");
    GAME.player.level = 9;
    assert.strictEqual(GS.saveGame(true), true);
    assert.strictEqual(JSON.parse(store.get(C.STORAGE_KEY)).player.level, 9);
    assert.ok(!store.has(C.STORAGE_KEY + "_2"), "重载失败后的保存写进了目标槽");
});

test("换槽重载抛错：回滚活动索引，后续保存仍写原槽", () => {
    const reloadError = new Error("reload denied");
    const { GS, GAME, storage, store, reloads } = makeSaveCtx({ reloadError });
    store.set(C.STORAGE_KEY + "_2", JSON.stringify({ version: 3, player: { level: 99 } }));
    const originalSet = storage.setItem;
    const rollbackAttempts = [];
    storage.setItem = (k, v) => {
        if (k === "liyue_slots") {
            const active = JSON.parse(v).active;
            rollbackAttempts.push(active);
            if (active === 1) throw new Error("回滚索引失败");
        }
        return originalSet(k, v);
    };
    assert.strictEqual(GS.switchSlot(2), false, "重载异常不能报告换槽成功");
    assert.strictEqual(reloads.n, 1, "没有真实触发重载异常分支");
    assert.strictEqual(JSON.parse(store.get("liyue_slots")).active, 2, "夹具没有制造索引半提交");
    assert.ok(rollbackAttempts.includes(1), "重载失败后没有尝试把索引写回原槽");
    assert.strictEqual(GS.activeSlot(), 1, "重载失败后活动槽仍指向目标槽");
    assert.strictEqual(GS.slotList()[0].active, true, "索引回滚失败也不能让卡面指向目标槽");
    assert.strictEqual(GS.slotList()[1].active, false, "目标槽不该被标成当前槽");
    assert.strictEqual(GS.slotList()[2].active, false, "第三槽不该被标成当前槽");
    assert.strictEqual(GS.saveGame(true), true, "回滚后原现场应继续可保存");
    const current = JSON.parse(store.get(C.STORAGE_KEY));
    assert.strictEqual(current.player.level, 5, "后续保存没有写回原槽");
    assert.strictEqual(JSON.parse(store.get(C.STORAGE_KEY + "_2")).player.level, 99, "原现场覆盖了目标槽");

    storage.setItem = originalSet;
    GAME.player.level = 6;
    assert.strictEqual(GS.saveGame(true), true, "存储恢复后原现场仍应可保存");
    assert.strictEqual(JSON.parse(store.get("liyue_slots")).active, 1, "后续保存没有顺带修好半提交的索引");
    assert.strictEqual(JSON.parse(store.get(C.STORAGE_KEY)).player.level, 6);
    assert.strictEqual(JSON.parse(store.get(C.STORAGE_KEY + "_2")).player.level, 99, "修索引时覆盖了目标槽");
});

test("renameSlot 的索引 setItem 抛错返回 false，槽名不落地", () => {
    const { GS, storage, logs } = makeSaveCtx();
    const quota = new Error("QuotaExceeded：改名失败");
    storage.setItem = () => { throw quota; };
    assert.strictEqual(GS.renameSlot(2, "改不动的名字"), false);
    assert.strictEqual(GS.slotName(2), "存档二", "失败的改名不能污染内存或盘上槽名");
    assert.strictEqual(GS.getStorageError(), quota);
    const fails = logs.filter((p) => /^保存失败：/.test(p.msg));
    assert.strictEqual(fails.length, 1);
    assert.strictEqual(fails[0].opts.toast, true);
});

test("clearSlot 的 removeItem 抛错返回 false；两处删除失败只保留一条 toast", () => {
    const { GS, storage, store, logs } = makeSaveCtx();
    GS.saveGame(true);
    const denied = new Error("SecurityError：删除被拒绝");
    const attempts = [];
    storage.removeItem = (k) => { attempts.push(k); throw denied; };
    const seen = [];
    GS.onStorageFailure((error) => seen.push(error));
    assert.strictEqual(GS.clearSlot(1), false, "removeItem 抛错不能报告清槽成功");
    assert.ok(store.has(C.STORAGE_KEY), "删除被拒绝时原存档必须仍在");
    assert.deepStrictEqual(attempts, [C.STORAGE_KEY, HB(1)], "主档与心跳两处都要尝试清理");
    assert.deepStrictEqual(seen, [denied, denied], "主档与心跳两次 remove 失败都要进入失败订阅");
    assert.strictEqual(GS.getStorageError(), denied);
    const fails = logs.filter((p) => /^保存失败：/.test(p.msg));
    assert.strictEqual(fails.length, 1, "同一清槽失败不能重复 toast");
    assert.strictEqual(fails[0].level, "danger");
    assert.strictEqual(fails[0].opts.toast, true);
});

/* ---------- #19：旁路键写失败要说出口（槽位索引/清槽两支）----------
   从前这两处 catch 里 /* ignore *／全吞：隐私模式或配额满时主存档会喊「保存失败」，
   槽位索引与清槽却死得无声无息。现在同一口径 danger + toast，每类一页只报一次
   （改名框连着 blur、一次清槽两处 removeItem，都不该各轰一条）。 */
test("#19 槽位索引/清槽写挂：同一口径把话说出口，每类只报一次，行为照旧不抛", () => {
    failWrites = true;
    try {
        assert.strictEqual(GS.renameSlot(2, "改名试验"), false, "索引写挂不能报告改名成功");
        assert.strictEqual(GS.renameSlot(2, "再改一次"), false);     // 同类第二次：不许再轰一条
        assert.strictEqual(GS.slotName(2), "存档二", "盘上没落进去，槽名不该装作改成了");
        assert.strictEqual(GS.activeSlot(), 1, "写挂的索引不该动活动槽");
        assert.strictEqual(GS.clearSlot(1), false, "remove 写挂不能报告清槽成功");
        assert.strictEqual(GS.clearSlot(1), false);                  // 清槽两处 removeItem 共用一类：仍只一句
    } finally {
        failWrites = false;
    }
    const fails = logPushes.filter((p) => /^保存失败：/.test(p.msg));
    assert.strictEqual(fails.length, 2, "该正好两类各一句：" + JSON.stringify(fails.map((p) => p.msg)));
    assert.ok(fails.some((p) => /槽位索引/.test(p.msg)), "没报清丢的是槽位索引（当前槽与槽名）：" + JSON.stringify(fails.map((p) => p.msg)));
    assert.ok(fails.some((p) => /清槽/.test(p.msg)), "没报清是清槽没删干净：" + JSON.stringify(fails.map((p) => p.msg)));
    fails.forEach((p) => {
        assert.strictEqual(p.level, "danger", "必须被看见的拒绝按主存档同族用 danger");
        assert.strictEqual(p.opts.toast, true, "只进日志框还是没人看见：要 toast");
        assert.ok(/QuotaExceeded/.test(p.msg), "要把底层原因带出来，别让玩家猜");
    });
    /* 恢复后一切照旧：失败过不该锁死后续写盘 */
    assert.ok(GS.renameSlot(2, "恢复后再改"));
    assert.strictEqual(GS.slotName(2), "恢复后再改", "setItem 恢复后槽名写不回去了：sideFail 不该吃掉行为");
});

/* ---------- 🤝 扎堆守藏的账要进得了盘、出得了盘（2026-10-08） ----------
   散伙与战死都写既有的 cleared、开笼写既有的 opened——这条量的是「这两本账真的装得下 pk/pack 号」，
   以及搭话那两枚运行时旗标（packTalked/packWatchMs）一个都不许落盘：它们是会话内的脾气，跨界就赖着不走。 */
test("🤝 扎堆账进得了盘也出得了盘：死与散走 cleared、开笼走 opened，旗标与小数脏值各归各位", () => {
    GameMap.show();
    const S = GameMap.state;
    const cache = S.ents.find((e) => e.kind === "cache");
    assert.ok(cache, "子鼠#0 摆不出箱笼：这条没有对象");
    const ring = S.ents.filter((e) => e.kind === "enemy" && e.pack === cache.pack);
    assert.ok(ring.length >= 2, "箱笼守不满一圈：账没有对象");
    assert.strictEqual(cache.locked, true, "开局现算的锁就没锁上");

    /* 手写账本，模拟三种去向都记在同一界：战死一位、猜拳散一位、箱笼开过 */
    const st = GAME.mapState.rat;
    st.cleared.push(ring[0].id, ring[1].id);
    st.opened.push(cache.id);
    GAME.stats.packsCleared = 3.7;                        /* 小数脏值：读回应 floor 成整数 */
    ring.forEach((m) => { m.packTalked = 1; m.packWatchMs = 500; });   /* 旗标挂满一圈：谁要把实体序列化进盘，这里就现形 */

    globalThis.saveGame(true);
    const raw = localStorage.getItem(C.STORAGE_KEY);
    assert.ok(!/packTalked|packWatchMs/.test(raw), "运行时旗标落进了存档：存档层开始认搭话旗，等于把会话脾气持久化");
    const payload = JSON.parse(raw);
    assert.ok(payload.mapState.rat.cleared.indexOf(ring[0].id) !== -1 && payload.mapState.rat.cleared.indexOf(ring[1].id) !== -1,
        "cleared 装不下 pk 号：净化把这一族 id 当脏值滤掉了？");
    assert.ok(payload.mapState.rat.opened.indexOf(cache.id) !== -1, "opened 装不下 pack 号");

    /* 模拟重开页面：只留 localStorage */
    freshSave();
    assert.ok(globalThis.loadGame(), "存档未被读到");
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.stats.packsCleared, 3, "生涯账读回不是整数（3.7→3）：sanitizeStats 白名单没管到这一笔？");
    GameMap.show();
    const S2 = GameMap.state;
    assert.ok(!S2.ents.some((e) => e.id === cache.id), "开过的箱笼读档长回来了");
    assert.ok(!S2.ents.some((e) => e.id === ring[0].id || e.id === ring[1].id), "死/散的成员读档归队：cleared 那道过滤没管到 pk 号");
    /* 同一界的第二群原封不动：读档后照旧由整圈同族把箱笼锁死（现算没掺进存档） */
    const c2 = S2.ents.find((e) => e.kind === "cache");
    assert.ok(c2, "子鼠每片摆两群，读档后第二群不见了");
    assert.strictEqual(c2.locked, true, "没结过账的那一圈，读档后箱笼却是开的：syncPackLocks 的现算掺了别的东西");
    assert.ok(S2.ents.filter((e) => e.kind === "enemy" && e.pack === c2.pack).length >= 2, "第二群的成员读档后少了：散伙账串了门");
});

test("🤝 生涯账的脏值与老档缺项：负数/字符串/整个缺席都归一个能比的整数", () => {
    /* 老档（加字段之前写的）里根本没有 packsCleared：读档不许留 undefined——图鉴判 >0、help 那句「已破 N 群」都要拿它比数 */
    freshSave();
    GAME.stats = { wins: 2, losses: 1, escapes: 0, kills: 0, crits: 0, dodges: 0, dmgDealt: 0, dmgTaken: 0, codexRewards: 0, chapterUnlocksUntil: 0 };
    globalThis.saveGame(true);
    freshSave();
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.stats.packsCleared, 0, "老档读回是 undefined：+=1 会写出 NaN");

    /* 负数与字符串：一个夹到 0、一个按 Number 收 */
    const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    payload.stats.packsCleared = -9;
    payload.stats.kills = "42";
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify(payload));
    freshSave();
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.stats.packsCleared, 0, "负数生涯账原样进内存：图鉴那句要报「已破 -9 群」？");
    assert.strictEqual(GAME.stats.kills, 42, "字符串整数没被收数：同一条 sanitizer 顺手管别的账也塌了");
});
test("🐾 听过的话进得了盘也出得了盘：野槽、不存在的脸、数字与超长都被清洗挡在门外", () => {
    const M = globalThis.GameMapData;
    GameMap.show();
    const st = GAME.mapState.rat;
    st.heardBeasts = {
        toad: { lamp: "🐸 它替我点过这一界的一盏灯", guide: "🐸 缺口在东北那三片石壁之后" },
        scorpion: { spook: "🦂 你要过去？我先让开半步" }
    };
    globalThis.saveGame(true);
    const payload = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    assert.deepStrictEqual(payload.mapState.rat.heardBeasts, {
        toad: { lamp: "🐸 它替我点过这一界的一盏灯", guide: "🐸 缺口在东北那三片石壁之后" },
        scorpion: { spook: "🦂 你要过去？我先让开半步" }
    }, "落盘时被改了字：图鉴那一栏会显示一句它没说过的话");

    /* 手工把脏账塞进盘里再读：清洗只认名册里的脸与那六个槽，别的一律进不来 */
    const raw = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    raw.mapState.rat.heardBeasts.notabeast = { lamp: "名册里没有这张脸" };
    raw.mapState.rat.heardBeasts.toad.nope = "野槽里的话";
    raw.mapState.rat.heardBeasts.toad.spook = 42;
    raw.mapState.rat.heardBeasts.toad.scout = "   ";
    raw.mapState.rat.heardBeasts.scorpion.lamp = "长".repeat(M.BEAST_HEARD_MAX + 120);
    raw.mapState.rat.heardBeasts.owl = "整条记录不是对象";
    raw.mapState.rat.heardBeasts.duck = ["数组也不是"];
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify(raw));
    freshSave();
    assert.ok(globalThis.loadGame(), "脏了一格的存档读不进来：一处歪值就该整盘废掉？");
    globalThis.applyRestoreIfNeeded();
    const back = GAME.mapState.rat.heardBeasts;
    assert.deepStrictEqual(Object.keys(back).sort(), ["scorpion", "toad"], "不存在的脸／整条形状不对的记录跟着进了内存");
    assert.deepStrictEqual(Object.keys(back.toad).sort(), ["guide", "lamp"], "野槽、数字、全空白那三格没被丢掉");
    assert.strictEqual(back.toad.guide, "🐸 缺口在东北那三片石壁之后", "干净那句被清洗动了字");
    assert.strictEqual(back.scorpion.lamp.length, M.BEAST_HEARD_MAX, "超长那句没夹到额度");

    /* 界内账：这句话只属于听过它的那一界，别的界读出来是空册子（图鉴那栏取并集，靠的是各界各记） */
    assert.deepStrictEqual(GAME.mapState.ox ? GAME.mapState.ox.heardBeasts : {}, {}, "rat 那几句话漏进了别界的账");

    /* 加字段之前的老档：整个键缺席不许炸，chapterState 要自愈成空册子 */
    const old = JSON.parse(localStorage.getItem(C.STORAGE_KEY));
    delete old.mapState.rat.heardBeasts;
    localStorage.setItem(C.STORAGE_KEY, JSON.stringify(old));
    freshSave();
    globalThis.loadGame();
    globalThis.applyRestoreIfNeeded();
    GameMap.show();
    assert.deepStrictEqual(GAME.mapState.rat.heardBeasts, {}, "老档缺这一本时读出来不是空册子：图鉴那栏会炸在 undefined 上");
});
