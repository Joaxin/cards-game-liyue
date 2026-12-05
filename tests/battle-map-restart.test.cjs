const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const noop = () => {};
function makeCtx() {
    return {
        setTransform: noop, clearRect: noop, strokeRect: noop, fillRect: noop,
        beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop,
        ellipse: noop, arc: noop, fill: noop, stroke: noop, fillText: noop, strokeText: noop,
        save: noop, restore: noop, translate: noop, scale: noop, rotate: noop
    };
}
function makeEl(id) {
    const classes = new Set(id === "map-view" ? ["d-none"] : []);
    let ctx = null;
    return {
        id, textContent: "", clientWidth: 800, clientHeight: 460, width: 0, height: 0,
        style: { setProperty(k, v) { this[k] = v; } },
        classList: {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            contains: (c) => classes.has(c),
            toggle: (c, on) => { if (on === undefined) on = !classes.has(c); on ? classes.add(c) : classes.delete(c); return on; }
        },
        getContext: () => (ctx = ctx || makeCtx())
    };
}

const els = {};
const rafQueue = [];
globalThis.document = {
    hidden: false,
    visibilityState: "visible",
    body: { classList: { contains: () => false } },
    getElementById: (id) => (els[id] = els[id] || makeEl(id)),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => makeEl("generated-canvas"),
    addEventListener: noop
};
globalThis.addEventListener = noop;
globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
globalThis.cancelAnimationFrame = noop;
globalThis.devicePixelRatio = 1;
globalThis.saveGame = () => true;
globalThis.GameViews = { sync: noop };
globalThis.applyItemReward = () => [];

[
    "../js/core/util.js",
    "../js/core/state.js",
    "../js/core/log.js",
    "../js/core/data.js",
    "../js/core/status.js",
    "../js/core/player.js",
    "../js/map/mapdata.js",
    "../js/core/terrain.js",
    "../js/core/battle.js",
    "../js/map/gamemap.js"
].forEach((rel) => require(path.join(__dirname, rel)));

const GAME = globalThis.GAME;
const GameMap = globalThis.GameMap;
const TILE = globalThis.GameMapData.TILE;
const realRandom = Math.random;
let fakeTs = 0;

function frames(n) {
    if (!fakeTs) fakeTs = performance.now();
    for (let i = 0; i < n; i++) {
        const cb = rafQueue.shift();
        assert.ok(cb, "真实地图渲染循环断了下一帧");
        fakeTs += 16;
        cb(fakeTs);
    }
}

function realWorld() {
    GameMap.hide();
    GameMap.resetAll(true);
    GAME.data = globalThis.GameData.normalizeData(JSON.parse(JSON.stringify(require("../data.json"))));
    GAME.cardsAll = GAME.data.cards.slice();
    GAME.cardMap = {};
    GAME.cardsAll.forEach((card) => { GAME.cardMap[card.id] = card; });
    GAME.player = globalThis.createNewPlayer();
    GAME.unlockedCards = Array.from({ length: 15 }, () => globalThis.GameUtil.deepClone(GAME.cardMap.white1));
    GAME.deployedCards = Array.from({ length: 15 }, () => globalThis.GameUtil.deepClone(GAME.cardMap.white1));
    GAME.enemies = [];
    GAME.deadUniques = [];
    GAME.revengeQueue = [];
    GAME.defeatedNormal = [];
    GAME.wanderingKing = null;
    GAME.chapterIndex = 1;
    GAME.chapterProgress = 0;
    GAME.mapState = {};
    GAME.mapEncounter = null;
    GAME.stats = { wins: 0, losses: 0, escapes: 0, kills: 0, crits: 0, dodges: 0, dmgDealt: 0, dmgTaken: 0 };
    GAME.rewardPity = 0;
    GAME.battleActive = false;
    GAME.busy = false;
    GAME.canRestart = false;
    GAME.phase = "idle";
    globalThis.GameLog.entries.length = 0;
    GameMap.setFogEnabled(false);
    GameMap.show();
}

test("真实地图重开：先杀一只→战败→重开→胜利，原点位与击杀账只结清一次", () => {
    realWorld();
    Math.random = () => 0.999;
    try {
        const S = GameMap.state;
        const foe = S.ents.find((e) => e.kind === "enemy" && !e.unique && e.enemyId === "rat_normal" && !e.pack);
        assert.ok(foe, "真实鼠界没有可供普通遭遇测试的野怪");
        const entityId = foe.id;
        const cell = { x: Math.floor(foe.x / TILE), y: Math.floor(foe.y / TILE) };
        const st = GAME.mapState.rat;
        const mapKillsBefore = st.kills;
        const battleKillsBefore = GAME.stats.kills;
        foe.x = S.player.x + 20;
        foe.y = S.player.y;
        S.lockUntil = 0;
        frames(4);

        assert.strictEqual(GAME.battleActive, true, "真实接触没有进入战斗层");
        assert.strictEqual(GAME.mapEncounter.entityId, entityId);
        assert.strictEqual(S.pending.entityId, entityId, "开战前地图层没有登记点位");
        assert.strictEqual(GAME.enemies.length, 3, "固定随机数没有生成三只普通怪");
        GAME.enemies[0].expReward = 10;
        globalThis.handleEnemyDefeat(0);
        assert.strictEqual(GAME.stats.kills, battleKillsBefore + 1, "第一场先杀一只没有记账");
        assert.strictEqual(st.kills, mapKillsBefore, "多人战先杀一只不该提前清地图点位");

        assert.ok(GAME.hand.length > 0, "开战没有初始手牌，凝神隔离量不到真对象");
        GAME.focusCard = GAME.hand[0];
        GAME.focusMarkedTurn = GAME.turn;
        GAME.focusDrawPenalty = 1;
        GAME.focusUsedThisTurn = true;
        globalThis.endBattle(false, "defeat");
        assert.deepStrictEqual([GAME.focusCard, GAME.focusMarkedTurn, GAME.focusDrawPenalty, GAME.focusUsedThisTurn],
            [null, 0, 0, false], "战败收束把凝神临时账带进了地图");
        assert.strictEqual(S.pending, null, "真实战败收束没有清空待结算点位");
        assert.strictEqual(GAME.mapEncounter, null, "真实战败收束没有清空遭遇上下文");
        assert.ok(S.ents.includes(foe), "战败后原野怪不该从地图消失");
        assert.strictEqual(GAME.stats.losses, 1, "战败次数没有保留");

        globalThis.restartBattle();
        assert.strictEqual(GAME.battleActive, true, "战败后无法重开");
        assert.strictEqual(GAME.mapEncounter.entityId, entityId, "重开没有恢复原地图遭遇");
        assert.deepStrictEqual([GAME.focusCard, GAME.focusMarkedTurn, GAME.focusDrawPenalty, GAME.focusUsedThisTurn],
            [null, 0, 0, false], "重开继承了上一场的凝神状态");
        assert.strictEqual(GAME.stats.kills, battleKillsBefore, "重开没有撤销第一场的击杀奖励账");

        GAME.enemies.forEach((enemy) => { enemy.expReward = 10; });
        while (GAME.enemies.length) globalThis.handleEnemyDefeat(0);

        assert.strictEqual(GAME.battleActive, false, "清场后没有正常结束战斗");
        assert.strictEqual(S.ents.includes(foe), false, "重开胜利后原地图实体仍在，可重复刷击杀");
        assert.strictEqual(st.roam.some((r) => r.id === entityId && r.x === cell.x && r.y === cell.y), false,
            "重开胜利后原游荡点仍在账上");
        assert.strictEqual(st.kills, mapKillsBefore + 1, "同一地图点位被重复记了击杀");
        assert.strictEqual(GAME.stats.kills, battleKillsBefore + 3, "重开胜利重复结算了第一场那只击杀");
        assert.strictEqual(GAME.stats.losses, 1, "重开胜利把战败次数回滚了");
        assert.strictEqual(GAME.player.exp, 30, "重开胜利的经验没有按新怪群恰好结算");
        assert.strictEqual(st.thief.some((t) => t.entId === entityId), false, "战败被偷的卡没有在原点位胜利时讨回");
    } finally {
        Math.random = realRandom;
        GameMap.hide();
        GameMap.resetAll(true);
    }
});
