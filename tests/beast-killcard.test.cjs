/* =========================================================
 * 🎴 它认得那张牌（2026-11-10）
 * 这一界的妖被哪张牌放倒过，这一界的界兽此后开口认得那张牌。
 *
 * 量的是产物：驱动真 useSelectedCard 出牌打死，读 GAME._beastKillCards 真记下的那一笔，
 * 再开一场读 GameLog 真收到的那一句。合成处只有两个，都点名：
 * ① 重开一场时手动清 battleActive/busy/手牌（与 boss-quip 那条「一张脸只说一句」同一手法，
 *    不 resetWorld——重开一局会把运行时账擦干净，那样测的就不是"认过就闭嘴"了）；
 * ② 「同一张牌放倒第二位」与「召唤物」两条往真敌数组里塞一份克隆／挂一个 _summonedBy 标记。
 *
 * 三条不许：不落盘（界兽不进战斗账那条规矩不动）、不改数值、认过一张不重复念。
 * 运行：node --test tests/beast-killcard.test.cjs
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");
const { readManual } = require("./doc-source.cjs");

const ROOT = path.join(__dirname, "..");
const store = new Map();
globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
};

[
    "../js/core/util.js",
    "../js/core/state.js",
    "../js/core/log.js",
    "../js/core/data.js",
    "../js/core/status.js",
    "../js/core/player.js",
    "../js/core/battle.js",
    "../js/save.js",
    "../js/map/mapdata.js"
].forEach((rel) => require(path.join(__dirname, rel)));

const U = globalThis.GameUtil;
const GAME = globalThis.GAME;
const GameLog = globalThis.GameLog;
const MD = globalThis.GameMapData;
const BATTLE_SRC = fs.readFileSync(path.join(ROOT, "js/core/battle.js"), "utf8");
const SAVE_SRC = fs.readFileSync(path.join(ROOT, "js/save.js"), "utf8");

/* 五张牌各走一条真结算支路：直伤 / 法术 / 按当前气血 / 按气血上限 / 打不死。
   后两条 damage 不经 damageEnemyByCard，正是最容易漏递 card 的那两处；它们在真卡表里都是 skill
   （purple18 噬魂术、purple25 引力崩塌），那两条分支只在 executeSkillCard 里，写成 attack 会走错支路。 */
const CARDS = [
    { id: "k1", name: "开山一刀", type: "attack", rarity: "white", desc: "对1名敌人造成2000%伤害", extraDamagePercent: 20, mpCost: 0, targetType: "single" },
    { id: "k2", name: "隔山放光", type: "attack", rarity: "blue", desc: "对1名敌人造成2000%法术伤害", damageType: "arts", percent: 2000, mpCost: 0, targetType: "single" },
    { id: "k3", name: "抽干它", type: "skill", rarity: "blue", desc: "打掉它当前气血的200%", percentOfTargetCurrentHp: 2, mpCost: 0, targetType: "single" },
    { id: "k4", name: "上限斩", type: "skill", rarity: "purple", desc: "打掉它气血上限的200%", percentOfTargetMaxHp: 2, mpCost: 0, targetType: "single" },
    { id: "k5", name: "挠一下", type: "attack", rarity: "white", desc: "对1名敌人造成10%伤害", extraDamagePercent: 0.1, mpCost: 0, targetType: "single" }
];
const DEER = "🦌 獐说这一侧的草不收费，往南三步才收。";
const CAT = "🐈 家猫从灶台上让开了——它一直站的那一格不收费。";
const card = (id) => U.deepClone(GAME.cardMap[id]);
/* 敌人 id 不带 _normal／_demon：createEnemyGroup 对这两族按 randInt 成包（js/core/battle.js:2091-2092），
   带上就把"场上只有一位"这个前提变成了摇骰子。 */
const FOE_ID = "rat_solo";
const foe = () => U.deepClone(GAME.data.enemies.find((e) => e.id === FOE_ID));
const ledger = () => (GAME._beastKillCards || {}).rat || [];
const echoLines = () => GameLog.entries.filter((e) => /在坡上看你打架|又在坡上开口/.test(e.msg));

function freshWorld(book) {
    GAME.data = globalThis.GameData.normalizeData({
        levels: [{ level: 1, expNeeded: 50, hpMax: 100, mpMax: 20, atk: 15, def: 10, crit: 0, dodge: 0, unlocks: ["k1"] }],
        cards: CARDS,
        enemies: [{ id: FOE_ID, zodiac: "鼠", name: "普通老鼠", maxHp: 30, atk: 5, def: 0, crit: 0, dodge: 0, appearMin: 1, appearMax: 20, expReward: 10, fleeThreat: 0, skills: [] }]
    });
    GAME.cardsAll = GAME.data.cards.slice();
    GAME.cardMap = {};
    GAME.cardsAll.forEach((c) => { GAME.cardMap[c.id] = c; });
    GAME.player = globalThis.createNewPlayer();
    GAME.unlockedCards = CARDS.map((c) => c.id);
    GAME.deployedCards = CARDS.map((c) => U.deepClone(GAME.cardMap[c.id]));
    GAME.battleDeck = []; GAME.discardPile = []; GAME.banishedCards = []; GAME.hand = []; GAME.enemies = [];
    GAME.deadUniques = []; GAME.revengeQueue = []; GAME.defeatedNormal = [];
    GAME.chapterIndex = null; GAME.wanderingKing = null;
    GAME.chapterZodiac = "rat";
    GAME.mapEncounter = null;
    GAME.mapState = { rat: { heardBeasts: U.deepClone(book || { deer: { guide: DEER }, cat: { spook: CAT } }) } };
    delete GAME._beastEchoDone;
    delete GAME._beastKillCards;
    GAME.battleActive = false; GAME.phase = "idle"; GAME.turn = 0; GAME.hearRounds = 0;
    GAME.lastEnemyDef = null; GAME.lastBattleOpts = null; GAME.exileAskKey = null;
    GAME.busy = false; GAME.playedThisTurn = 0; GAME.selectedEnemyIndex = 0; GAME.selectedCardIndex = null;
    GameLog.entries.length = 0;
    store.clear();
}

/* 开一场真仗并把某张牌塞到手上打出去。塞手牌是合成处：起手摸牌归牌库管，
   这里要量的是"这一张牌打空了它"，不是摸牌运气。 */
function open(cardId) {
    GAME.battleActive = false; GAME.busy = false;
    GAME.enemies = []; GAME.hand = []; GAME.battleDeck = []; GAME.discardPile = [];
    GAME.playedThisTurn = 0; GAME.selectedEnemyIndex = 0;
    GameLog.entries.length = 0;
    globalThis.startBattleWithEnemy(foe(), {});
    assert.strictEqual(GAME.battleActive, true, "战斗没起来，后面的断言无从谈起");
    if (cardId) {
        GAME.hand = [card(cardId)];
        GAME.selectedCardIndex = 0;
        globalThis.useSelectedCard();
    }
}
const reopen = () => {
    GAME.battleActive = false; GAME.busy = false;
    GAME.enemies = []; GAME.hand = []; GAME.battleDeck = []; GAME.discardPile = [];
    GameLog.entries.length = 0;
    globalThis.startBattleWithEnemy(foe(), {});
};

beforeEach(() => freshWorld());

/* ================= A：写入链——哪一记真留下了牌名 ================= */

test("🎴 直伤牌打空它：本界册子记下那张牌与倒下的那位，派别走 cardSchool 真源", () => {
    open("k1");
    assert.strictEqual(GAME.enemies.length, 0, "前提没成立：它没被打死");
    const list = ledger();
    assert.strictEqual(list.length, 1, "该记且只记一笔");
    assert.strictEqual(list[0].id, "k1");
    assert.strictEqual(list[0].name, "开山一刀", "记的不是玩家看得见的那个牌名");
    assert.strictEqual(list[0].foe, "普通老鼠", "没记下倒下的那位：认牌就成了念卡名");
    assert.strictEqual(list[0].school, globalThis.GameData.cardSchool(GAME.cardMap.k1), "派别另抄了一份判定");
});

test("🎴 法术那一支也认得：damageType=arts 走的是同一条递牌口", () => {
    open("k2");
    assert.strictEqual(ledger().length, 1, "法术牌打死了却没留名");
    assert.strictEqual(ledger()[0].id, "k2");
    assert.strictEqual(ledger()[0].school, "arts");
});

test("🎴 按当前气血那一支也认得：它不经 damageEnemyByCard，最容易漏递牌", () => {
    open("k3");
    assert.strictEqual(GAME.enemies.length, 0, "前提没成立：它没被打死");
    assert.strictEqual(ledger().length, 1, "percentOfTargetCurrentHp 那一支打死了却没留名");
    assert.strictEqual(ledger()[0].id, "k3");
});

test("🎴 按气血上限那一支也认得：与上一条各走一个分支", () => {
    open("k4");
    assert.strictEqual(GAME.enemies.length, 0, "前提没成立：它没被打死");
    assert.strictEqual(ledger().length, 1, "percentOfTargetMaxHp 那一支打死了却没留名");
    assert.strictEqual(ledger()[0].id, "k4");
});

test("🎴 打伤但没打死：不记——认的是放倒，不是蹭过一下", () => {
    open("k5");
    assert.ok(GAME.enemies.length === 1 && GAME.enemies[0].hp > 0, "前提没成立：这一张本该打不死它");
    assert.strictEqual(ledger().length, 0, "蹭了一下也被记成放倒");
});

/* 上一条量不到「留名判据」那道闸：只蹭一下时离场结算压根不跑，账自然是空的。
   真正会出事的是这一路——牌蹭过它、随后毒/反伤把它收掉，那一刻它身上若还压着那张牌，
   人头就被记到一张没打死它的牌名下。所以这里先蹭再毒，量的才是 hp<=0 那道判据本身。 */
test("🎴 牌蹭过、毒收的人头：不许算在那张牌名下", () => {
    open("k5");
    assert.ok(GAME.enemies.length === 1 && GAME.enemies[0].hp > 0, "前提没成立：这一张本该打不死它");
    assert.ok(!GAME.enemies[0]._killCard, "蹭一下就把牌压在它身上了：打空那道判据没拦住");
    globalThis.applyDamage(GAME.enemies[0], 999, null, {});   /* 合成处：不递牌的那一口＝状态/反伤结算 */
    globalThis.checkEnemyDeaths();
    assert.strictEqual(GAME.enemies.length, 0, "前提没成立：它没被毒收掉");
    assert.strictEqual(ledger().length, 0, "毒收的人头被记到那张只蹭过一下的牌名下：界兽会认一张没打死过谁的牌");
});

test("🎴 没有牌的那一记不认：毒/灼烧/反伤/反击收的人头没有牌可认", () => {
    open(null);
    /* 合成处：不挂 card 的那一口就是状态结算与反伤反击走的那一口（它们谁都不递牌） */
    globalThis.applyDamage(GAME.enemies[0], 999, null, {});
    globalThis.checkEnemyDeaths();
    assert.strictEqual(GAME.enemies.length, 0, "前提没成立：它没被打死");
    assert.strictEqual(ledger().length, 0, "无牌击杀也被记了一笔：界兽会认一张从没出过的牌");
});

test("🎴 召唤物不算妖：溃散的那一位不进册子", () => {
    open(null);
    GAME.enemies[0]._summonedBy = "rat_king";   /* 合成处：召唤标记由 summonUnits 挂，这里直接挂上 */
    GAME.hand = [card("k1")]; GAME.selectedCardIndex = 0;
    globalThis.useSelectedCard();
    assert.strictEqual(GAME.enemies.length, 0, "前提没成立：它没被打死");
    assert.strictEqual(ledger().length, 0, "召唤物也被记成这一界的妖");
});

test("🎴 一张牌只记它在本界第一次放倒的那位：认的是牌，不是刷了多少只", () => {
    open(null);
    const a = GAME.enemies[0];
    const b = U.deepClone(a); b.name = "另一只老鼠";
    GAME.enemies.push(b, U.deepClone(a));   /* 合成处：同场塞两位，免得打死第一位就收束 */
    GAME.hand = [card("k1")]; GAME.selectedCardIndex = 0;
    globalThis.useSelectedCard();
    GAME.hand = [card("k1")]; GAME.selectedCardIndex = 0; GAME.playedThisTurn = 0;
    globalThis.useSelectedCard();
    assert.strictEqual(ledger().length, 1, "同一张牌放倒两位被记成两笔");
    assert.strictEqual(ledger()[0].foe, "普通老鼠", "留下的不是第一次那一位");
});

test("🎴 两张不同的牌各记一笔，按放倒的先后排", () => {
    open(null);
    GAME.enemies.push(U.deepClone(GAME.enemies[0]), U.deepClone(GAME.enemies[0]));
    GAME.hand = [card("k1")]; GAME.selectedCardIndex = 0;
    globalThis.useSelectedCard();
    GAME.hand = [card("k2")]; GAME.selectedCardIndex = 0; GAME.playedThisTurn = 0;
    globalThis.useSelectedCard();
    assert.deepStrictEqual(ledger().map((r) => r.id), ["k1", "k2"], "两张牌没各记一笔或顺序反了");
});

test("🎴 按界分账：别界的册子不混进本界，没有本界可认的那一场一个字不记", () => {
    open("k1");
    assert.strictEqual(ledger().length, 1);
    assert.deepStrictEqual(Object.keys(GAME._beastKillCards), ["rat"], "账没按界分");
    /* ② 没有入场券也没有当前章：本界无从认起 */
    freshWorld();
    GAME.chapterZodiac = null;
    open("k1");
    assert.strictEqual(GAME.enemies.length, 0, "前提没成立：它没被打死");
    assert.deepStrictEqual(GAME._beastKillCards || {}, {}, "没有本界也记了一笔：那一笔将来没人认得");
});

/* ================= B：读出链——开战那一句 ================= */

test("🎴 认牌接在原话之后：点了牌名、点了倒下的那位，还按那一派换了说法", () => {
    open("k1");                       /* 第一张脸（獐）说原话，此时还没有可认的牌 */
    assert.strictEqual(echoLines().length, 1);
    assert.ok(!/它还认得/.test(echoLines()[0].msg), "还没放倒过妖就先认了一张牌");
    reopen();                         /* 第二张脸（家猫）开口，这一句该带上那一笔 */
    const lines = echoLines();
    assert.strictEqual(lines.length, 1, "该说且只说一句：它不是弹幕");
    const msg = lines[0].msg;
    assert.ok(msg.indexOf(CAT) !== -1, `第二场没换一张脸来说：${msg}`);
    assert.ok(msg.indexOf("【开山一刀】") !== -1, `没点牌名，认牌就成了空话：${msg}`);
    assert.ok(msg.indexOf("普通老鼠") !== -1, `没点倒下的那位：${msg}`);
    assert.ok(msg.indexOf("它还认得") !== -1, "认牌那一笔没接上");
    const quips = extractQuips();
    assert.ok(msg.indexOf(quips.atk) !== -1, `说法没按这一派取（直伤该说「${quips.atk}」）：${msg}`);
    assert.ok(/它不参战/.test(msg), "没说清它只是看得见：这句会被读成又来了一位帮手");
    assert.ok(!/_beastKillCards|killCard|school|cardSchool|zid/.test(msg), `把内部键名念给玩家听了：${msg}`);
});

test("🎴 法术牌那一笔换的是法术那一句话皮，不是同一句套所有牌", () => {
    open("k2");
    reopen();
    const msg = echoLines()[0].msg;
    const quips = extractQuips();
    assert.ok(msg.indexOf(quips.arts) !== -1, `法术牌没说法术那一套：${msg}`);
    assert.ok(msg.indexOf(quips.atk) === -1, "所有牌都念同一句：话皮表成了装饰");
});

test("🎴 认过一张就闭嘴：同一张牌不被每一张脸轮流念", () => {
    open("k1");
    reopen();
    assert.ok(/它还认得/.test(echoLines()[0].msg), "前提没成立：这一笔本该被认出来");
    GameLog.entries.length = 0;
    GAME.battleActive = false; GAME.busy = false; GAME.enemies = [];
    globalThis.startBattleWithEnemy(foe(), {});
    const again = echoLines().filter((e) => /它还认得/.test(e.msg));
    assert.strictEqual(again.length, 0, "同一张牌被认了第二遍：那一笔账没划");
});

test("🎴 本界的脸都说完了也照旧开得了口：否则这一笔只在头几仗活着", () => {
    freshWorld({ deer: { guide: DEER } });   /* 只听过一张脸 */
    open("k1");                              /* 獐把原话说完了 */
    assert.strictEqual(echoLines().length, 1);
    reopen();
    const lines = echoLines();
    assert.strictEqual(lines.length, 1, "脸说完了就整章闭嘴：后面再放倒多少妖都认不出来");
    assert.ok(/又在坡上开口/.test(lines[0].msg), `没走认牌那一支：${lines[0].msg}`);
    assert.ok(lines[0].msg.indexOf("【开山一刀】") !== -1, "认牌那一支没点牌名");
    assert.ok(/它不参战/.test(lines[0].msg), "认牌那一支忘了说自己不参战");
    assert.ok(lines[0].msg.indexOf(DEER) === -1, "原话被说了第二遍：一张脸一句的账破了");
});

test("🎴 没听过兽话的那一界：册子无从读起，就算放倒了妖也一个字不说", () => {
    freshWorld({});
    open("k1");
    assert.strictEqual(ledger().length, 1, "前提没成立：牌账是真记下了的");
    GameLog.entries.length = 0;
    reopen();
    assert.strictEqual(echoLines().length, 0, "这一界压根没听过兽话，却无中生有了一位观战的");
});

test("🎴「听他说完」那一场：原话与认牌一起让开", () => {
    open("k1");
    GAME.battleActive = false; GAME.busy = false; GAME.enemies = [];
    GameLog.entries.length = 0;
    globalThis.startBattleWithEnemy(foe(), { hearRounds: 3 });
    assert.strictEqual(GAME.hearRounds, 3, "回合账没落地");
    assert.strictEqual(echoLines().length, 0, "肃杀段落里被插了一句闲话");
    /* 认过的那一笔不该被这一场白划掉：让开的那一场不算认过 */
    assert.ok(!((GAME._beastEchoDone || {})["rat:card:k1"]), "不开口的那一场把认牌账也划了：下一场再也认不出来");
});

test("🎴 纯台词：开战能观察到的数与没有这一笔时是同一份", () => {
    open("k1");
    const statsAfterKill = JSON.stringify(GAME.stats);
    reopen();
    assert.strictEqual(echoLines().length, 1, "前提没成立：它说了那句");
    assert.strictEqual(GAME.turn, 1, "回合被台词带偏了");
    assert.strictEqual(GAME.hand.length, 4, "起手牌被台词带偏了");
    assert.strictEqual(GAME.enemies[0].hp, GAME.enemies[0].hpMax, "对面血条被台词碰过");
    assert.strictEqual(GAME.player.hp, GAME.player.hpMax, "玩家气血被台词碰过");
    assert.ok(!GAME.player.statuses || Object.keys(GAME.player.statuses).length === 0, "台词给玩家上了状态");
    assert.strictEqual(JSON.stringify(GAME.stats), statsAfterKill, "认牌那一句动了生涯统计");
});

/* ================= C：不落盘 + 静态互量 ================= */

test("🎴 不落盘：读档白名单里没有这本账，存档往返之后它散了", () => {
    open("k1");
    assert.strictEqual(ledger().length, 1, "前提没成立：账是真记下了的");
    assert.ok(!/_beastKillCards|killCard|BEAST_KILL/.test(SAVE_SRC),
        "认牌账漏进了存档模块：界兽不进战斗账、不进存档那条承诺当场作废");
    globalThis.saveGame(true);
    const raw = store.get("liyue_save_slot1") || [...store.values()].join("");
    assert.ok(raw && !/killCard|_beastKillCards|开山一刀/.test(raw), "账真被写进了存档串");
    delete GAME._beastKillCards;
    globalThis.loadGame(1);
    assert.deepStrictEqual(GAME._beastKillCards || {}, {}, "读档把这本运行时账又补回来了");
});

test("🎴 出牌那条链的每一口都递了牌，反伤/反击/敌方那几口一个牌都不递", () => {
    const calls = BATTLE_SRC.match(/applyDamage\([^;]*\);/g) || [];
    assert.ok(calls.length >= 6, `结算口只数出 ${calls.length} 处：正则没匹配上，这条在量空气`);
    /* 钉的是「cardHit 与 card 同进同出」这条不变量，不是「恰好三处」那个数：
       把按气血那两支收进一个共用助手是行为等价的重构，数字尺会当场红、不变量不会。
       判据只认 opts 里那个键——整段文本搜 card 会命中 card.trueDamage，
       于是「只摘掉末尾那个 card」这种漏递（K38/K39/K40）在它眼里是绿的。 */
    const optsOf = (c) => (c.match(/\{([\s\S]*)\}/) || [, ""])[1];
    const hasCard = (o) => /(^|,)\s*card\s*(,|:|$)/.test(o);
    const hasHit = (o) => /(^|,)\s*cardHit\s*:\s*true\s*(,|$)/.test(o);
    const half = calls.filter((c) => hasCard(optsOf(c)) !== hasHit(optsOf(c)));
    assert.strictEqual(half.length, 0,
        `有结算口只递了一半（cardHit 与 card 不同进同出）：${half.join(" ／ ")}——缺 card 那一整类牌认不出来，缺 cardHit 则打断读条跟着丢`);
    assert.ok(calls.some((c) => hasCard(optsOf(c))), "出牌那条链一口都不递牌了：整套认牌是死的");
    assert.ok(calls.filter((c) => !hasCard(optsOf(c))).length >= 3, "反伤/反击/敌方那几口不该有牌可递");
    assert.ok(/if \(opts\.card && target\.hp <= 0\) target\._killCard = opts\.card;/.test(BATTLE_SRC),
        "留名的判据没了：打伤也会被记成放倒，或者根本不留名");
    const at = BATTLE_SRC.indexOf("function handleEnemyDefeat(index)");
    const body = BATTLE_SRC.slice(at, BATTLE_SRC.indexOf("function ", at + 10));
    assert.ok(/recordBeastKillCard\(enemy\)/.test(body), "记那一笔没接进离场结算（或接错了地方）：整套认牌是死的");
});

/* 话皮表从源里抽出来跑，别另抄一份实现（循 boss-quip 抽 recordFootprint 的先例） */
function extractQuips() {
    const m = BATTLE_SRC.match(/const BEAST_KILL_QUIPS = \{[\s\S]*?\n    \};/);
    assert.ok(m, "battle.js 里找不到 BEAST_KILL_QUIPS：认牌那一笔没了话皮");
    const obj = m[0].replace("const BEAST_KILL_QUIPS = ", "").replace(/;\s*$/, "");
    return vm.runInContext("(" + obj + ")", vm.createContext({}));
}

test("🎴 话皮表覆盖 cardSchool 真会返回的每一派，且一句里不写死任何数", () => {
    const quips = extractQuips();
    const DATA = JSON.parse(fs.readFileSync(path.join(ROOT, "data.json"), "utf8"));
    const schools = new Set((DATA.cards || []).map((c) => globalThis.GameData.cardSchool(c)));
    /* 卡面判定还会返回这些派（真卡表未必张张都占得到）：从判定函数自己的返回字面量取，不抄名单 */
    const src = fs.readFileSync(path.join(ROOT, "js/core/data.js"), "utf8");
    const fn = src.slice(src.indexOf("function cardSchool(c)"), src.indexOf("const GameData =", src.indexOf("function cardSchool(c)")));
    [...fn.matchAll(/return "(\w+)"/g)].forEach((m) => schools.add(m[1]));
    schools.forEach((s) => assert.ok(typeof quips[s] === "string" && quips[s].trim(),
        `「${s}」那一派没有话皮：认牌那一句会印出 undefined`));
    Object.keys(quips).forEach((k) => {
        assert.ok(!/\d/.test(quips[k]), `「${k}」那一句话皮里写死了数字：它只改说法，不算数`);
        assert.ok(schools.has(k), `话皮表里的「${k}」不是 cardSchool 真会返回的派：这一行永远印不出来`);
    });
});

test("🎴 三处文档都落字：帮助、《游戏说明》、架构里查得到这一手", () => {
    const HTML = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const GUIDE = readManual("docs/界兽与引路.md");
    const ARCH = fs.readFileSync(path.join(ROOT, "docs/架构.md"), "utf8");
    const at = HTML.indexOf("🎴 观战的它");
    assert.ok(at > -1, "帮助里找不到观战的它那一条");
    const bl = HTML.slice(at, HTML.indexOf("</li>", at));
    assert.ok(/认得那张牌|认得你那张牌/.test(bl), "帮助没交代认牌这一手：日志多了一句，说明书里查不到");
    assert.ok(/不进存档/.test(bl), "帮助把「不进存档」那条承诺删了");
    assert.ok(/认得那张牌|认得你那张牌/.test(GUIDE), "《游戏说明》没落字");
    assert.ok(/_beastKillCards/.test(ARCH), "架构里没写这本运行时账：下一个人会把它当成存档字段");
});