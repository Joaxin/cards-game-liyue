/* =========================================================
 * 🎴 王认得你的牌 + 👣 跟脚（2026-10-24）
 * 运行：node --test tests/boss-quip.test.cjs
 *
 * 两张都是「纯画面」改动，但红证要落在真逻辑上：
 * - 王的台词必须有首领、必须凑够共鸣档、必须不是「听他说完」，且不许顺手改战斗数值；
 * - 脚印只活在运行态，位置/左右交替/上限/淡出全从真函数里取源来量，不抄一份实现。
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");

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

const ROOT = path.join(__dirname, "..");
const U = globalThis.GameUtil;
const GAME = globalThis.GAME;
const GameLog = globalThis.GameLog;

const ATK_CARDS = Array.from({ length: 6 }, (_, i) => ({
    id: "a" + (i + 1), name: "刀" + (i + 1), type: "attack", rarity: "white",
    desc: "对1名敌人造成150%伤害", extraDamagePercent: 1.5, mpCost: 0, targetType: "single"
}));
const PERM_CARDS = Array.from({ length: 6 }, (_, i) => ({
    id: "p" + (i + 1), name: "印" + (i + 1), type: "attack", rarity: "purple",
    desc: "永久+1攻", mpCost: 0, targetType: "single", applyPermanent: { atk: 1 }
}));

function freshWorld(cards) {
    GAME.data = globalThis.GameData.normalizeData({
        levels: [{ level: 1, expNeeded: 50, hpMax: 100, mpMax: 20, atk: 15, def: 10, crit: 0.05, dodge: 0.05, unlocks: ["a1"] }],
        cards,
        enemies: [
            { id: "rat_normal", zodiac: "鼠", name: "普通老鼠", maxHp: 30, atk: 5, def: 0, crit: 0.05, dodge: 0, appearMin: 1, appearMax: 20, expReward: 10, fleeThreat: 0.8, skills: [] },
            { id: "rat_king", zodiac: "鼠", name: "鼠王", maxHp: 300, atk: 30, def: 10, crit: 0.2, dodge: 0.1, appearMin: 1, appearMax: 20, expReward: 500, unique: true, fleeThreat: 0, skills: [] }
        ]
    });
    GAME.cardsAll = GAME.data.cards.slice();
    GAME.cardMap = {};
    GAME.cardsAll.forEach((c) => { GAME.cardMap[c.id] = c; });
    GAME.player = globalThis.createNewPlayer();
    GAME.unlockedCards = cards.map((c) => c.id);
    GAME.deployedCards = cards.map((c) => U.deepClone(GAME.cardMap[c.id]));
    GAME.battleDeck = [];
    GAME.discardPile = [];
    GAME.banishedCards = [];
    GAME.hand = [];
    GAME.enemies = [];
    GAME.deadUniques = [];
    GAME.revengeQueue = [];
    GAME.chapterIndex = null;
    GAME.wanderingKing = null;
    /* 🎴 观战的它读的是本界那册听过的话：每一条用例都从"这一界什么都没听过"开始，
       且运行时去重的账必须清空，否则上一条用例说过的脸会让这一条平白少一句 */
    GAME.mapState = {};
    GAME.mapEncounter = null;
    GAME.chapterZodiac = null;
    delete GAME._beastEchoDone;
    GAME.battleActive = false;
    GAME.phase = "idle";
    GAME.turn = 0;
    GAME.hearRounds = 0;
    GAME.lastEnemyDef = null;
    GAME.lastBattleOpts = null;
    GAME.exileAskKey = null;
    GameLog.entries.length = 0;
}

const quipLines = () => GameLog.entries.filter((e) => /扫了一眼你的牌/.test(e.msg));

beforeEach(() => freshWorld(ATK_CARDS));

test("🎴 六张直伤对鼠王开战：首领开口，牌子是部署区成型那一派", () => {
    globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_king")), {});
    assert.strictEqual(GAME.battleActive, true, "战斗没起来，后面的断言无从谈起");
    const lines = quipLines();
    assert.strictEqual(lines.length, 1, "该说且只说一句");
    assert.ok(/鼠王/.test(lines[0].msg), "开口的不是首领");
    assert.ok(/🗡️ 直伤/.test(lines[0].msg), "没按部署区那一派说（ATS：直伤标签）");
});

test("🎴 普通小怪不开口：这一句只属于王子/公主/王", () => {
    globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_normal")), {});
    assert.strictEqual(GAME.battleActive, true, "战斗没起来");
    assert.strictEqual(quipLines().length, 0, "小怪也念了首领的台词");
});

test("🎴 不足最低共鸣档（6 张）不开口：5 张直伤不配被认牌", () => {
    freshWorld(ATK_CARDS.slice(0, 5));
    globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_king")), {});
    assert.strictEqual(GAME.battleActive, true, "战斗没起来");
    assert.strictEqual(quipLines().length, 0, "没成型也念了台词");
});

test("🎴 永久派（锁定共鸣）不开口：没有共鸣档就没有可认的牌", () => {
    freshWorld(PERM_CARDS);
    globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_king")), {});
    assert.strictEqual(GAME.battleActive, true, "战斗没起来");
    assert.strictEqual(quipLines().length, 0, "锁定派也被当成成型了");
});

test("🎴「听他说完」那一场不开口：肃杀段落里先逗一句会把气氛打断", () => {
    globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_king")), { hearRounds: 3 });
    assert.strictEqual(GAME.battleActive, true, "战斗没起来");
    assert.strictEqual(GAME.hearRounds, 3, "回合账没落地");
    assert.strictEqual(quipLines().length, 0, "听他说完那一场也念了台词");
});

test("🎴 纯台词：不读伤害、不改数值、不进存档", () => {
    const def = U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_king"));
    globalThis.startBattleWithEnemy(def, {});
    assert.strictEqual(GAME.battleActive, true, "战斗没起来");
    assert.strictEqual(GAME.hand.length, 4, "起手牌被台词带偏了");
    assert.strictEqual(GAME.turn, 1, "回合被台词带偏了");
    assert.strictEqual(GAME.enemies[0].hp, GAME.enemies[0].hpMax, "首领血条被台词碰过");
    assert.ok(!/\bbossDeckQuip\b[\s\S]{0,200}?applyStatus/.test(
        fs.readFileSync(path.join(ROOT, "js/core/battle.js"), "utf8")), "台词函数不该碰状态");
});

/* ---------- 🎴 观战的它（2026-10-26）：本界听过的那句原话，开战时撂进战斗日志 ----------
   这一手只多一行字：不参战、不加成、不改伤害、不进存档。用例钉的就是这四条"不许"，
   外加「一张脸在这一界只说一句」「听他说完那一场插不进话」「没有本界可认的那一场」。
   册子走真清洗函数（M.sanitizeHeardBeasts），这里不另抄一份白名单。 */
const MD = globalThis.GameMapData;
const BATTLE_SRC = fs.readFileSync(path.join(ROOT, "js/core/battle.js"), "utf8");
const echoLines = () => GameLog.entries.filter((e) => /在坡上看你打架/.test(e.msg));
const king = () => U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_king"));
const DEER = "🦌 獐说这一侧的草不收费，往南三步才收。";
const CAT = "🐈 家猫从灶台上让开了——它一直站的那一格不收费。";
const seedRat = (book) => {
    GAME.chapterZodiac = "rat";
    GAME.mapState = { rat: { heardBeasts: U.deepClone(book) } };
};

test("🎴 本界听过两只开口：开战撂一句原文，这一仗的数分毫不动", () => {
    seedRat({ deer: { guide: DEER }, cat: { spook: CAT } });
    globalThis.startBattleWithEnemy(king(), {});
    assert.strictEqual(GAME.battleActive, true, "战斗没起来，后面的断言无从谈起");
    const lines = echoLines();
    assert.strictEqual(lines.length, 1, "该说且只说一句：它不是弹幕");
    assert.ok(lines[0].msg.indexOf(DEER) !== -1, `那句不是册子里的原文：${lines[0].msg}`);
    assert.ok(lines[0].msg.indexOf(MD.BEAST_KINDS.deer.emoji + " " + MD.BEAST_KINDS.deer.label) !== -1,
        "点名的脸不是物种表上那一张");
    assert.ok(/它不参战/.test(lines[0].msg), "没说清它只是看得见：这句会被读成又来了一位帮手");
    assert.ok(!/heardBeasts|sanitize|BEAST_KINDS|_beastEchoDone|guide|spook/.test(lines[0].msg),
        `把内部键名念给玩家听了：${lines[0].msg}`);
    /* 纯台词：开战能观察到的数，与没有台词时该是同一份 */
    assert.strictEqual(GAME.turn, 1, "回合被台词带偏了");
    assert.strictEqual(GAME.hand.length, 4, "起手牌被台词带偏了");
    assert.strictEqual(GAME.enemies[0].hp, GAME.enemies[0].hpMax, "首领血条被台词碰过");
    assert.strictEqual(GAME.player.hp, GAME.player.hpMax, "玩家气血被台词碰过");
    assert.strictEqual(GAME.player.mp, GAME.player.mpMax, "玩家灵力被台词碰过");
    assert.ok(!GAME.player.statuses || Object.keys(GAME.player.statuses).length === 0, "台词给玩家上了状态");
    assert.deepStrictEqual(GAME.stats, { wins: 0, losses: 0, escapes: 0, kills: 0, crits: 0, dodges: 0, dmgDealt: 0, dmgTaken: 0, codexRewards: 0, chapterUnlocksUntil: 0, packsCleared: 0 },
        "台词动了生涯统计");
});

test("🎴 一张脸在这一界只说一句：两张脸各说一遍，第三场它闭嘴", () => {
    seedRat({ deer: { guide: DEER }, cat: { spook: CAT } });
    /* 同一界连开三场：这一条量的是去重那本账，所以不许 resetWorld——
       重开一局 freshWorld 会把运行时账擦干净，那样测的就不是"说过就闭嘴"了 */
    const open = () => {
        GAME.battleActive = false; GAME.busy = false;
        GAME.enemies = []; GAME.hand = []; GAME.battleDeck = []; GAME.discardPile = [];
        GameLog.entries.length = 0;
        globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_normal")), {});
        return echoLines();
    };
    const first = open();
    assert.strictEqual(first.length, 1);
    const second = open();
    assert.strictEqual(second.length, 1, "第二场没换一张脸来说");
    assert.notStrictEqual(second[0].msg, first[0].msg, "两场说的是同一张脸：另一只的话白存着");
    const third = open();
    assert.strictEqual(third.length, 0, "两只都说完还接着念：一界两句的账没落地");
});

test("🎴「听他说完」那一场插不进话：肃杀段落里不许有闲话", () => {
    seedRat({ deer: { guide: DEER }, cat: { spook: CAT } });
    globalThis.startBattleWithEnemy(king(), { hearRounds: 3 });
    assert.strictEqual(GAME.hearRounds, 3, "回合账没落地");
    assert.strictEqual(echoLines().length, 0, "听他说完那一场也被插了一句");
    /* 对照由上面那条「本界听过两只开口」给：同一道闸，hearRounds 为 0 时那句是真的说得出来的 */
});

test("🎴 没有「本界」可认的那一场（图上没有、当前章也没定）：册子无从读起，一句都不说", () => {
    /* ① 这一界什么册子都没有 */
    globalThis.startBattleWithEnemy(king(), {});
    assert.strictEqual(GAME.battleActive, true, "战斗没起来，后面的断言无从谈起");
    assert.strictEqual(echoLines().length, 0, "没听过兽话也无中生有了一句");
    /* ② 别界的册子不算本界：这一仗没有入场券（mapEncounter 与 chapterZodiac 都空） */
    freshWorld(ATK_CARDS);
    GAME.mapState = { ox: { heardBeasts: { deer: { guide: DEER } } } };
    globalThis.startBattleWithEnemy(king(), {});
    assert.strictEqual(echoLines().length, 0, "拿别界听过的话冒充本界");
});

test("🎴 纯台词：不写册子、不进存档、函数体里一个战斗数值都不碰", () => {
    seedRat({ deer: { guide: DEER } });
    const book0 = JSON.stringify(GAME.mapState.rat.heardBeasts);
    globalThis.startBattleWithEnemy(king(), {});
    assert.strictEqual(echoLines().length, 1, "这一条的前提是它说了那句");
    assert.strictEqual(JSON.stringify(GAME.mapState.rat.heardBeasts), book0, "读一句原话把册子也改了：图鉴那句迟早变成回声");
    assert.ok(!/_beastEchoDone|beastEcho/.test(fs.readFileSync(path.join(ROOT, "js/save.js"), "utf8")),
        "存档模块出现了观战回声的账（那句去重只活在运行时，刷新页面就该重说一遍）");
    /* 函数体扫一遍：结算、状态、敌人数组这些名字一个都不许出现 */
    const at = BATTLE_SRC.indexOf("function beastBattleEcho()");
    assert.ok(at > 0, "battle.js 里找不到 beastBattleEcho");
    const body = BATTLE_SRC.slice(at, BATTLE_SRC.indexOf("/* 物理结算的三个常数", at));
    ["applyStatus", "applyDamage", "GAME\\.enemies", "GAME\\.player", "\\bhp\\b", "\\batk\\b", "\\bdef\\b",
     "damage", "drawN", "hpMax", "GAME\\.hand"].forEach((bad) => {
        assert.ok(!new RegExp(bad).test(body), `台词函数里出现了 ${bad}：这一手只许多一行字`);
    });
    assert.strictEqual((BATTLE_SRC.match(/beastBattleEcho\(\)/g) || []).length, 2,
        "定义与调用点之外出现了第三个读点，或那一句根本没接进开战流程");
});

/* ---------- 👣 跟脚：从源里抽真函数来跑，别另抄一份实现 ---------- */
const MAP_SRC = fs.readFileSync(path.join(ROOT, "js/map/gamemap.js"), "utf8");

function extractFootprintFn() {
    const m = MAP_SRC.match(/const FOOTPRINT_MS = 2600;\s*\n\s*function recordFootprint[\s\S]*?\n    \}/);
    assert.ok(m, "gamemap.js 里找不到 recordFootprint（脚印的落印函数）");
    const S = { footprints: [] };
    const ctx = vm.createContext({ S, M: { TILE: 32 }, performance: { now: () => 1000 } });
    const rec = vm.runInContext("(function () {\n" + m[0] + "\n  return recordFootprint;\n})()", ctx);
    return { rec, S };
}

test("👣 落印函数：落在目标格脚底、左右交替、最多留 12 枚", () => {
    const { rec, S } = extractFootprintFn();

    rec(0, 16, 32, 16);                       /* 向东走一格 */
    rec(32, 16, 64, 16);                      /* 再向东一格 */
    assert.strictEqual(S.footprints.length, 2, "每落一格就该留一枚");

    const [a, b] = S.footprints;
    assert.strictEqual(a.x, 32, "东西向走时脚底横坐标该落在格心");
    assert.strictEqual(b.x, 64, "东西向走时脚底横坐标该落在格心");
    assert.ok(Math.abs((a.y - 25.6) + (b.y - 25.6)) < 1e-6 && Math.abs(a.y - b.y) > 6,
        "同向两步的印没分左右（两枚叠在一条线上）");
    assert.ok(Math.abs(a.y - (16 + 32 * 0.3)) < 5, "脚印没落在脚底那一线");

    for (let i = 0; i < 30; i++) rec(0, 0, 32, 0);
    assert.strictEqual(S.footprints.length, 12, "旧印没被顶掉，长走会越攒越多");
});

test("👣 脚印不跨界、不进存档、不碰迷雾与碰撞", () => {
    assert.ok(/S\.dust = \[\];\s*\n\s*S\.footprints = \[\];/.test(MAP_SRC), "resetAll 没清脚印（读档/换档会留着上一张图的地图坐标）");
    const ensureSeg = MAP_SRC.slice(MAP_SRC.indexOf("function ensure(force)"), MAP_SRC.indexOf("function refreshEntities"));
    assert.ok(/S\.footprints = \[\];/.test(ensureSeg), "ensure 重建地图没清脚印");
    assert.ok(!/footprint/i.test(fs.readFileSync(path.join(ROOT, "js/save.js"), "utf8")), "存档模块出现了脚印字段");
    assert.ok(/recordFootprint\(e\.x, e\.y, e\.tx, e\.ty\);/.test(MAP_SRC), "跟随落地没有落印——整套脚印是死的");

    const renderAt = MAP_SRC.indexOf("if (S.footprints.length) {");
    assert.ok(renderAt > 0, "渲染里找不到脚印层");
    const drawSeg = MAP_SRC.slice(renderAt, renderAt + 700);
    assert.ok(/!S\.fov\[/.test(drawSeg), "脚印没问视野：黑暗里的印会变成探照灯");
    assert.ok(/ts - f\.t0 < FOOTPRINT_MS/.test(drawSeg), "脚印没有寿命，画上去就永远擦不掉");
    assert.ok(MAP_SRC.indexOf("if (S.footprints.length) {") < MAP_SRC.indexOf("S.ents.forEach((e) => {", MAP_SRC.indexOf("function render")),
        "脚印画在实体之后会盖住脸");
});
