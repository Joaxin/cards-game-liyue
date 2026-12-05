/* =========================================================
 * 过所那一问的接缝测试（剧情卡按钮 → battle_start 回炉 → 真的开战）
 * 运行：node --test tests/exile-seam.test.cjs
 *
 * 这个文件单独存在的原因：core.test.cjs 里 StoryEngine 是 `onBattleStart: () => false` 的桩，
 * story.test.cjs 里没有战斗层——两边的绿都绕开了中间那一步。而「过所」是唯一一张
 * 「每一场都问」的拦截卡（没有 met_* 一次性闸），它的 next 正是 battle_start：
 * 2026-10-23 实测两枚按钮都在这条回炉上自我重播，战斗永远开不起来。
 * 所以这里用真 story.js + 真 battle.js + 真 main.js 的 GameHooks 把这条缝整条跑一遍。
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

/* 无浏览器：story.js 要 window/jQuery，main.js 要 document —— 一律打桩，只验路由与开战 */
global.window = global;
function anyChain() {
    const f = function () {};
    const p = new Proxy(f, {
        get: (t, k) => (k === Symbol.toPrimitive ? () => "" : p),
        apply: () => p,
        set: () => true
    });
    return p;
}
global.jQuery = anyChain;
global.$ = anyChain;
global.document = {
    addEventListener() {}, removeEventListener() {}, ready() {},
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, classList: { add() {}, remove() {} } }),
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    body: { appendChild() {} }, documentElement: { style: {} }, hidden: true, visibilityState: "hidden"
};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
global.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
global.location = { href: "http://x/", search: "", reload() {} };
global.alert = () => {};
global.addEventListener = () => {};

require(path.join(ROOT, "js/core/util.js"));
require(path.join(ROOT, "js/core/state.js"));
require(path.join(ROOT, "js/core/log.js"));
require(path.join(ROOT, "js/core/data.js"));
require(path.join(ROOT, "js/core/player.js"));
require(path.join(ROOT, "js/save.js"));
require(path.join(ROOT, "js/map/mapdata.js"));
require(path.join(ROOT, "js/core/terrain.js"));
require(path.join(ROOT, "story.js"));
require(path.join(ROOT, "js/core/battle.js"));
require(path.join(ROOT, "js/main.js"));

const GAME = global.GAME;
const U = global.GameUtil;
const SE = global.StoryEngine;
const SS = global.StoryState;
SE.init();

function freshWorld() {
    GAME.data = global.GameData.normalizeData({
        levels: [
            { level: 1, expNeeded: 50, hpMax: 100, mpMax: 20, atk: 15, def: 10, crit: 0.05, dodge: 0.05, unlocks: ["c1"] },
            { level: 2, expNeeded: 100, hpMax: 200, mpMax: 30, atk: 25, def: 15, crit: 0.06, dodge: 0.06, unlocks: ["c2"] }
        ],
        cards: [
            { id: "c1", name: "打击", type: "attack", rarity: "white", desc: "对1名敌人造成150%伤害", extraDamagePercent: 1.5, mpCost: 0, targetType: "single" },
            { id: "c2", name: "铁壁", type: "defense", rarity: "white", desc: "获得20点护盾", shield: 20, mpCost: 0 }
        ],
        enemies: [
            { id: "rat_normal", zodiac: "鼠", name: "普通老鼠", maxHp: 30, atk: 5, def: 0, crit: 0.05, dodge: 0, appearMin: 1, appearMax: 20, expReward: 10, fleeThreat: 0.8, skills: [] },
            { id: "rat_king", zodiac: "鼠", name: "鼠王", maxHp: 300, atk: 30, def: 10, crit: 0.2, dodge: 0.1, appearMin: 1, appearMax: 20, expReward: 500, unique: true, fleeThreat: 0, skills: [] }
        ]
    });
    GAME.cardsAll = GAME.data.cards.slice();
    GAME.cardMap = {};
    GAME.cardsAll.forEach((c) => { GAME.cardMap[c.id] = c; });
    GAME.player = global.createNewPlayer();
    GAME.unlockedCards = ["c1", "c2"];
    GAME.deployedCards = ["c1", "c2"];
    GAME.battleDeck = [];
    GAME.discardPile = [];
    GAME.banishedCards = [];
    GAME.hand = [];
    GAME.enemies = [];
    GAME.deadUniques = [];
    GAME.revengeQueue = [];
    GAME.chapterIndex = null;
    GAME.wanderingKing = null;
    GAME.battleActive = false;
    GAME.phase = "idle";
    GAME.selectedEnemyIndex = 0;
    GAME.selectedCardIndex = null;
    GAME.playedThisTurn = 0;
    GAME.lastEnemyDef = null;
    GAME.lastBattleOpts = null;
    GAME.hearRounds = 0;
    GAME.exileAskKey = null;
    SS.isPlaying = false;
    SS.currentNode = null;
    /* 真实档里的两枚旗标：章首卡看过、鼠王自己也见过面——没有它们，回炉会先撞那两张卡 */
    SS.flags = { lastChapterShown: "rat", met_rat_king: true };
}

/* 记下每一次播卡：这张卡"被播了几遍"就是这条缝坏没坏的直接读数 */
function playLog() {
    const played = [];
    const orig = SE.play.bind(SE);
    SE.play = (id) => { played.push(id); return orig(id); };
    return { played, restore: () => { SE.play = orig; } };
}

/* 一次真实的踩点：地图层接触时调的就是这个函数，过所王带着欠账与 exiledKing 票进场 */
function armExileKing() {
    GAME.wanderingKing = "rat_king";
    const def = U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_king"));
    global.startBattleWithEnemy(def, {});
}

function clickChoice(action) {
    const node = SE.nodes.rat_exile_enc;
    assert.ok(node && Array.isArray(node.choices) && node.choices.length, "过所那一问没有按钮");
    const choice = node.choices.find((c) => c.action === action);
    assert.ok(choice, "按钮里没有 action=" + action);
    SE.handleChoice(choice);
}

beforeEach(freshWorld);

test("🚩「听他说完」点下去要真开战：卡只播一遍、回合账落进这一场、欠账还挂着", () => {
    const log = playLog();
    try {
        armExileKing();
        assert.strictEqual(GAME.battleActive, false, "拦路那一问该先把战斗按住");
        assert.strictEqual(SS.currentNode, "rat_exile_enc", "先播的该是过所那张卡");

        clickChoice("hear");

        assert.deepStrictEqual(log.played, ["rat_exile_enc"], "同一张卡被播了不止一遍——回炉又撞上自己那道拦截");
        assert.strictEqual(GAME.battleActive, true, "点了「听他说完」战斗没起来");
        assert.strictEqual(GAME.hearRounds, 4, "回合账没落进这一场（真源 hearRoundsOf=4）");
        assert.ok(GAME.enemies.length >= 1, "敌人没进场");
        assert.strictEqual(GAME.turn, 1, "战斗没走到第一回合");
        assert.strictEqual(GAME.wanderingKing, "rat_king", "还没站完这几个回合，欠账不能先清");
        assert.strictEqual(GAME.exileAskKey, null, "战斗开起来了，过所钥匙该收回");
    } finally { log.restore(); }
});

test("🚩「踏过去」同样要真开战：不带回合账、卡只播一遍", () => {
    const log = playLog();
    try {
        armExileKing();
        clickChoice("fight");

        assert.deepStrictEqual(log.played, ["rat_exile_enc"], "同一张卡被播了不止一遍");
        assert.strictEqual(GAME.battleActive, true, "点了「踏过去」战斗没起来");
        assert.strictEqual(GAME.hearRounds, 0, "这一支不该带回合账");
        assert.ok(GAME.enemies.length >= 1, "敌人没进场");
    } finally { log.restore(); }
});

test("🚩「每一场都问」不许退化成只问一次：这一场打完之后再踩上他，那一问还得来", () => {
    const log = playLog();
    try {
        armExileKing();
        clickChoice("hear");
        assert.strictEqual(GAME.battleActive, true, "第一场没开起来，后面的断言无从谈起");

        /* 把这一场就地收掉（打输也是这条道：账不清，人还站在那儿），再踩一次 */
        global.endBattle(false);
        GAME.battleActive = false;
        GAME.busy = false;
        GAME.wanderingKing = "rat_king";
        SS.isPlaying = false;
        const def2 = U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_king"));
        log.played.length = 0;
        global.startBattleWithEnemy(def2, {});

        assert.deepStrictEqual(log.played, ["rat_exile_enc"], "第二场遭遇没再问——活路退化成只做一次");
        assert.strictEqual(GAME.battleActive, false, "第二问该先把战斗按住");
        assert.ok(GAME.exileAskKey === "rat_king", "第二次播卡该重新按下钥匙");
    } finally { log.restore(); }
});

/* ---------- 🚩 念了「图上的账」那一幕，接缝不许变硬（todo #3） ----------
   那一句是 play() 拼出来的读数，正处在"拦路卡 → battle_start 回炉"这条最脆的缝上：
   拼错一处就会多拦一道（战斗开不起来）或把两枚按钮挤出这一场。这里用真 story.js 走完整条缝。 */
test("🚩 念完「图上的账」照样开战：卡只播一遍、两枚按钮都在原地、账念的是脚下那一界", () => {
    const savedMap = global.GameMap;
    const log = playLog();
    global.GameMap = { mapTally: () => ({ zid: "ox", kills: 7, cleared: 3, lit: 42 }) };
    try {
        armExileKing();
        assert.strictEqual(SS.currentNode, "rat_exile_enc", "拦路那一问没先播");
        const said = SS.history[SS.history.length - 1];
        assert.ok(said && /图上的账/.test(said.text), "念出去的那一篇里没有那三个数：" + (said && said.text));
        assert.ok(said.text.includes("斩 7 只") && said.text.includes("清 3 处") && said.text.includes("42%"),
            "念出去的数是别的账：" + said.text);

        clickChoice("fight");
        assert.deepStrictEqual(log.played, ["rat_exile_enc"], "多拦了一道：同一张卡被播了不止一遍");
        assert.strictEqual(GAME.battleActive, true, "念完账战斗开不起来：这项目的限制一律是软提示");
        assert.strictEqual(GAME.hearRounds, 0, "「踏过去」这一支不该带回合账");

        /* 「听他说完」那一支同样开战，且回合账仍是正文段数现读的那个 4 */
        freshWorld();
        global.GameMap = { mapTally: () => ({ zid: "ox", kills: 7, cleared: 3, lit: 42 }) };
        log.played.length = 0;
        armExileKing();
        clickChoice("hear");
        assert.deepStrictEqual(log.played, ["rat_exile_enc"], "「听他说完」也被那一句账顶掉了");
        assert.strictEqual(GAME.battleActive, true, "点了「听他说完」战斗没起来");
        assert.strictEqual(GAME.hearRounds, 4, "回合账漂移：那句账动到了战斗平衡（heard 的段数才是唯一真源）");

        /* 地图层取不到读数（不在图上）：正文原样，缝照旧通 */
        freshWorld();
        global.GameMap = { mapTally: () => null };
        log.played.length = 0;
        armExileKing();
        assert.ok(!/图上的账/.test(SS.history[SS.history.length - 1].text), "取不到读数还硬念一本账");
        clickChoice("fight");
        assert.strictEqual(GAME.battleActive, true, "没有读数就没开战");
    } finally {
        log.restore();
        if (savedMap) global.GameMap = savedMap; else delete global.GameMap;
    }
});
