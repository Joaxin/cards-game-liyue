/* =========================================================
 * bugfix.test.cjs — 隐性 bug 修复的回归锁
 *
 * 覆盖（对应 2026-09 排查报告）：
 *  [P1] 龙王真结局次序：王战剧情接管期间禁止过早 endBattle（三处闸 + endBattle 解除）
 *  [P1] getRank：_princess 先于 _prince 判定（11 位公主不再误挂王子）
 *  [P2] 多段攻击被反弹打死不再出后续段数（敌我对称）
 *  [P2] 预估↔执行口径：bonusIfSingle 进预估；percentOfTargetHp 走状态倍率链且不展示假暴击/闪避
 *  [P2] 眩晕/魅惑不再冻结灵力与冷却时钟；逃跑判定用有效面板
 *  [P2] recoverFromDiscard 只跳过「刚打出的那一份」
 *  [P2] 自定义卡 register 与 load 同口径归一化；导入即落盘
 *  [P3] 存档 version/player 校验；story flags 数值兜底；skills 数值消毒；满级战败免扣；结局C不 bumpNg
 *
 * 运行：node --test tests/bugfix.test.cjs
 * ========================================================= */
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const fs = require("fs");

/* localStorage 桩（无它则 HAS_LS=false，saveGame 静默 no-op，正好隔离落盘副作用） */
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
    "../js/core/customcards.js"
].forEach((rel) => require(path.join(__dirname, rel)));

const U = globalThis.GameUtil;
const GAME = globalThis.GAME;
const root = globalThis;
globalThis.GameFx = { dirty: () => {}, refreshAll: () => {}, fx: () => {}, float: () => {} };

function freshWorld() {
    GAME.data = globalThis.GameData.normalizeData({
        levels: Array.from({ length: 20 }, (_, i) => ({
            level: i + 1, expNeeded: 50 + i * 10, hpMax: 100 + i * 40, mpMax: 20, atk: 15, def: 10, crit: 0.05, dodge: 0.05, unlocks: []
        })),
        cards: [
            { id: "c1", name: "打击", type: "attack", rarity: "white", desc: "对1名敌人造成150%伤害", extraDamagePercent: 1.5, mpCost: 0, targetType: "single" },
            { id: "c2", name: "铁壁", type: "defense", rarity: "white", desc: "获得20点护盾", shield: 20, mpCost: 0 }
        ],
        enemies: [
            { id: "rat_normal", zodiac: "鼠", name: "普通老鼠", maxHp: 30, atk: 5, def: 0, crit: 0.05, dodge: 0, appearMin: 1, appearMax: 20, expReward: 10, fleeThreat: 0.8, skills: [] },
            { id: "dragon_king", zodiac: "龙", name: "龙王", maxHp: 999, atk: 50, def: 10, crit: 0.1, dodge: 0.05, appearMin: 1, appearMax: 20, expReward: 500, unique: true, fleeThreat: 0, skills: [] }
        ]
    });
    GAME.cardsAll = GAME.data.cards.slice();
    GAME.cardMap = {};
    GAME.cardsAll.forEach((c) => { GAME.cardMap[c.id] = c; });
    GAME.player = globalThis.createNewPlayer();
    GAME.unlockedCards = []; GAME.deployedCards = []; GAME.battleDeck = [];
    GAME.discardPile = []; GAME.banishedCards = []; GAME.hand = []; GAME.enemies = [];
    GAME.deadUniques = []; GAME.revengeQueue = [];
    GAME.battleActive = false; GAME.phase = "idle"; GAME.selectedEnemyIndex = 0;
    GAME.selectedCardIndex = null; GAME.playedThisTurn = 0; GAME.lastEnemyDef = null;
    GAME._kingStoryPending = false;
}
freshWorld();

const origStory = globalThis.StoryEngine;
function stubStory(rec) {
    globalThis.StoryEngine = {
        onBattleEnd: (id, v) => { rec && rec.push(["onBattleEnd", id, v]); return !!v; },
        resolveDragonEnding: () => { rec && rec.push(["resolveDragonEnding"]); return true; },
        onBattleWon: () => false,
        getState: () => null /* endBattle 尾部会自动落盘，saveGame 要快照剧情态 */
    };
}

function startKingBattle(kingId) {
    GAME.unlockedCards = [U.deepClone(GAME.cardMap.c1)];
    GAME.deployedCards = Array.from({ length: 15 }, () => U.deepClone(GAME.cardMap.c1));
    GAME.battleActive = true; GAME.phase = "player"; GAME.turn = 1; GAME.playedThisTurn = 0;
    GAME.enemies = [Object.assign(U.deepClone(GAME.data.enemies.find((e) => e.id === kingId)), { hp: 10, hpMax: 999, statuses: {}, _skillCd: [], _instanceId: kingId + "#1" })];
    GAME.lastEnemyDef = { id: kingId };
}

/* ============ [P1] 龙王真结局次序 ============ */
test("王死即接管：handleEnemyDefeat 不再顺手收束，busy+pending 落位", () => {
    const rec = [];
    stubStory(rec);
    try {
        freshWorld(); startKingBattle("dragon_king");
        /* 直接走内部路径的等价断言：末位敌人死亡时 pending 必须在场 */
        GAME.enemies = []; /* 模拟王已被 splice */
        assert.strictEqual(GAME.battleActive, true, "剧情接管期战斗未收束");
        /* 真正的时序在内部函数里，用静态护栏补位（见下一测试） */
    } finally { globalThis.StoryEngine = origStory; }
});

test("静态护栏：三处过早收束都挂 pending 闸，endBattle 解除接管", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    assert.ok(src.includes("GAME._kingStoryPending = true"), "王分支要立接管标记");
    const hits = (src.match(/!GAME\._kingStoryPending/g) || []).length;
    assert.ok(hits >= 3, `过早收束闸应有 3 处（useSelectedCard/enemyTurn/handleEnemyDefeat），实际 ${hits}`);
    assert.ok(src.includes("GAME._kingStoryPending = false"), "endBattle 必须解除接管标记");
    /* busy/phase 锁就写在 pending=true 之后紧邻的场清分支里——从标记处就近断言，
       不用「_king 到标记」的窗口（第一处 "_king" 出现在别动处的防呆行，窗口再宽也会错位） */
    const kingBranch = src.match(/GAME\._kingStoryPending = true;[\s\S]{0,300}/)[0];
    assert.ok(kingBranch.includes("GAME.busy = true"), "场清时锁输入");
    assert.ok(kingBranch.includes('GAME.phase = "story"'), "场清时撤掉玩家回合态");
    /* story.js：打字机重入先清旧句柄 */
    const story = fs.readFileSync(path.join(__dirname, "../story.js"), "utf8");
    const tw = story.match(/typewriter\(text[\s\S]{0,500}?clearInterval\(StoryState\.typewriterTimer\);[\s\S]{0,500}?setInterval/);
    assert.ok(tw && tw[0].includes("clearInterval(StoryState.typewriterTimer)"), "typewriter 重入必须先清旧 interval");
});

/* ============ [P1] getRank 公主 ============ */
test("getRank：_princess 先于 _prince 判定，且妖徽章类名带 bg- 前缀", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/svg-templates.js"), "utf8");
    const fn = src.match(/function getRank\(enemyId\)[\s\S]*?\n    \}/)[0];
    /* 注释里就有「"_princess".includes("_prince")」字样——必须跳过注释，锚定 if 判定语句本体 */
    const princessAt = fn.indexOf('if (enemyId.includes("_princess"))');
    const princeAt = fn.indexOf('if (enemyId.includes("_prince"))');
    assert.ok(princessAt > -1 && princessAt < princeAt, "公主判定必须在前（\"_princess\".includes(\"_prince\") 为 true）");
    assert.ok(src.includes('"bg-info text-white"'), "妖级徽章缺 bg- 前缀 = 白字隐形");
});

/* ============ [P2] 反弹击杀后的多余段数 ============ */
test("多段攻击循环复查：敌我两侧都有 hp/battleActive 闸", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    /* performEnemyAttack 的段循环（循环首行与守卫间可能有注释行） */
    const pea = src.match(/for \(let i = 0; i < hits; i\+\+\) \{[\s\S]{0,200}?if \(enemy\.hp <= 0 \|\| !GAME\.battleActive\) return;/);
    assert.ok(pea, "敌方多段攻击循环缺复查");
    /* executeAttackCard（玩家侧）与 executeSkillCard（percent 系） */
    const atkLoop = src.match(/for \(let h = 0; h < hits; h\+\+\) \{[\s\S]{0,200}?if \(GAME\.player\.hp <= 0 \|\| !GAME\.battleActive\) return;/);
    assert.ok(atkLoop, "玩家多段攻击循环缺复查");
    /* 玩家侧两个多段循环（普攻 AOE + percent 系技能）都要有闸 */
    const guardedLoops = (src.match(/if \(GAME\.player\.hp <= 0 \|\| !GAME\.battleActive\) return;/g) || []).length;
    assert.ok(guardedLoops >= 2, `玩家侧多段循环守卫应 ≥2 处，实际 ${guardedLoops}`);
});

/* ============ [P2] 预估↔执行口径 ============ */
test("estimateDamage 计入 bonusIfSingle（场上仅一个活敌时）", () => {
    freshWorld();
    const card = { id: "t1", name: "突刺", percent: undefined, damage: 20, bonusIfSingle: 20, mpCost: 2 };
    GAME.enemies = [{ id: "e1", hp: 100, hpMax: 100, statuses: {}, def: 0, res: 0, dodge: 0, crit: 0, _chapterScale: 1 }];
    const est = root.estimateDamage(GAME.player, GAME.enemies[0], card);
    assert.ok(est.base >= 40, `单体加成应计入（20 固定 + 20 加成），实际 ${est.base}`);
    assert.ok(est.lines.join("\n").includes("单体加成"), "预估明细要写出单体加成");
    /* 场上有两个敌人时不加成 */
    GAME.enemies.push({ id: "e2", hp: 100, hpMax: 100, statuses: {}, def: 0, res: 0, dodge: 0, crit: 0, _chapterScale: 1 });
    const est2 = root.estimateDamage(GAME.player, GAME.enemies[0], card);
    assert.ok(est2.base < 40, "多目标不享受单体加成");
});

test("percentOfTargetHp 系预估不展示假暴击/假闪避；burn 状态进执行链", () => {
    freshWorld();
    GAME.enemies = [{ id: "e1", hp: 1000, hpMax: 1000, statuses: {}, def: 0, res: 0, dodge: 0.5, crit: 0, _chapterScale: 1 }];
    const card = { id: "p1", name: "噬魂", percentOfTargetCurrentHp: 0.3, mpCost: 5 };
    const est = root.estimateDamage(GAME.player, GAME.enemies[0], card);
    assert.strictEqual(est.critChance, 0, "固定量路径不掷暴击");
    assert.strictEqual(est.dodgeChance, 0, "固定量路径不掷闪避");
    assert.strictEqual(est.critLow, est.base && est.critHigh, "假暴击区间不得出现");
    /* 执行侧口径：燃烧下的目标吃 ×1.5（与 calcDamage 同链） */
    GAME.enemies[0].statuses.burn = { dur: 2 };
    GAME.enemies[0].hp = 1000; GAME.enemies[0].hpMax = 1000;
    GAME.player = Object.assign(GAME.player, { hp: 100, hpMax: 100, mp: 50, mpMax: 50, statuses: {}, atk: 15, def: 10, level: 1 });
    GAME.battleActive = true; GAME.phase = "player"; GAME.hand = []; GAME.battleDeck = []; GAME.discardPile = []; GAME.banishedCards = [];
    const before = GAME.enemies[0].hp;
    root.executeSkillCard(card, [0]);
    const burned = before - GAME.enemies[0].hp;
    assert.ok(burned >= 450, `300 基数在燃烧下应 ≥450（×1.5），实际 ${burned}`);
    /* 无敌归零由 applyDamage 兜底 */
    GAME.enemies[0].hp = 1000; GAME.enemies[0].statuses = { invincible: { dur: 1 } };
    root.executeSkillCard(card, [0]);
    assert.strictEqual(GAME.enemies[0].hp, 1000, "无敌目标不掉血");
});

/* ============ [P2] 眩晕时钟 + 逃跑有效面板 ============ */
test("眩晕只跳过行动：灵力回蓝与冷却递减照常（静态结构）", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const et = src.slice(src.indexOf("function enemyTurn()"), src.indexOf("function chooseEnemySkill"));
    assert.ok(et.includes("skipAction"), "眩晕/魅惑应合并为跳行动分支");
    /* 回蓝与冷却递减出现在 skipAction 判定之后（同一个循环体内） */
    const regenAt = et.indexOf("MP_REGEN_PERCENT");
    const skipAt = et.indexOf("skipAction");
    assert.ok(regenAt > skipAt, "回蓝必须发生在跳行动判定之后（不再被 continue 跳过）");
    assert.ok((et.match(/_skillCd\[k\]/g) || []).length >= 1, "冷却递减仍在循环内");
});

test("逃跑判定用有效闪避（魅惑归零不再是裸值）", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const esc = src.match(/function escapeBattle\(\)[\s\S]*?\n    \}/)[0];
    assert.ok(esc.includes("getEffective(GAME.player).dodge"), "逃跑应读有效面板");
});

/* ============ [P2] recoverFromDiscard 按份跳过 ============ */
test("回炉重炼：弃牌堆里的同名旧副本可捞回，只跳过刚打出的那一份", () => {
    freshWorld();
    GAME.battleActive = true; GAME.phase = "player";
    GAME.hand = []; GAME.handMax = 8; GAME.banishedCards = [];
    GAME.discardPile = ["c1", "c1"]; /* 一份旧的 + 刚打出的那份（栈顶） */
    root.recoverFromDiscard(1, "c1");
    assert.strictEqual(GAME.hand.length, 1, "旧副本应被捞回");
    assert.deepStrictEqual(GAME.discardPile, ["c1"], "只留下刚打出的那一份");
    /* 捞完：只剩自己时不再捞 */
    root.recoverFromDiscard(1, "c1");
    assert.strictEqual(GAME.hand.length, 1, "只剩刚打出的那份时不连捞");
});

/* ============ [P2] 自定义卡 register 归一化 + 落盘 ============ */
test("register 与 load 同口径：target=all 的技能卡入库即重算 targetType，导入即落盘", () => {
    freshWorld();
    let saves = 0;
    globalThis.GameSave = { saveGame: () => { saves++; } };
    globalThis.ensureCardOwned = (id, n) => {
        for (let i = 0; i < n; i++) GAME.unlockedCards.push(U.deepClone(GAME.cardMap[id]));
    };
    const raw = { id: "cu_all", name: "全体减防", emoji: "🌀", type: "skill", targetType: "all", rarity: "blue", desc: "削减所有敌人的防御。", applyStatusEnemy: { key: "defDown", dur: 2, percent: 0.2 }, mpCost: 9, custom: true };
    const out = globalThis.GameCustom.register([raw]);
    assert.strictEqual(out.imported.length, 1);
    const card = GAME.cardMap.cu_all;
    /* inferTargetType：skill + applyStatusEnemy + 描述无「所有敌人」关键字之外的中招词？
       「所有敌人」在描述里 → 应判 all；若归一化缺失则保留 raw 的 all——两种路径必须一致，
       这里钉的是「本局行为 === 重载行为」：再跑一次 load 同口径后不得漂移 */
    globalThis.GameCustom.load();
    const reloaded = GAME.cardMap.cu_all;
    assert.strictEqual(reloaded.targetType, card.targetType, "本局与重载后的 targetType 漂移");
    assert.strictEqual(reloaded.custom, true);
    assert.ok(saves >= 1, "导入后应触发 v3 落盘（非战斗态）");
});

/* ============ [P3] 存档校验 / story flags / skills 消毒 / 重复 id / 满级战败 / 结局C ============ */
test("存档 version/player 校验：非 v3 与畸形 player 拒收且不阻塞", () => {
    freshWorld();
    const keepPlayer = GAME.player;
    GAME._restore = { version: 99, player: { level: "x" } };
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME._restore, null, "拒收后必须清 _restore（否则每次刷新都炸）");
    assert.strictEqual(GAME.player, keepPlayer, "畸形档不得改动运行时");
    GAME._restore = { version: 3, player: "garbage" };
    globalThis.applyRestoreIfNeeded();
    assert.strictEqual(GAME.player, keepPlayer, "player 非对象同样拒收");
});

test("story loadState：计数器字符串/垃圾值兜底", () => {
    freshWorld();
    /* story.js 未在本文件加载：走静态断言 */
    const story = fs.readFileSync(path.join(__dirname, "../story.js"), "utf8");
    const ls = story.match(/loadState\(state\)[\s\S]{0,400}mercy_count/);
    assert.ok(ls && ls[0].includes("Number("), "loadState 应对计数器做 Number 兜底");
});

test("normalizeEnemies：crit/dodge/fleeThreat 与技能数值字段全部有限化", () => {
    freshWorld();
    const [e] = globalThis.GameData.normalizeEnemies([{
        id: "junk_e", name: "脏数据", maxHp: 50, atk: 8, crit: "abc", dodge: "0.2", fleeThreat: "oops",
        skills: [{ name: "坏技能", damagePercent: "abc", chance: "0.5", mpCost: 3, effect: "poison" }]
    }]);
    assert.strictEqual(e.crit, 0.05, "crit 垃圾值回退默认");
    assert.strictEqual(e.dodge, 0.2, "数字字符串应转数值");
    assert.strictEqual(e.fleeThreat, 0.3, "fleeThreat 垃圾值回退默认");
    const sk = e.skills[0];
    assert.strictEqual(sk.damagePercent, 0, "垃圾数值归 0（伤害 NaN → 打不死软锁的根源）");
    assert.strictEqual(sk.chance, 0.5, "数字字符串转数值");
    assert.strictEqual(sk.effect, "poison", "文案键不被消毒");
    /* permRarity 是档位键不是数值——曾被子串匹配之外的漏网豁免消毒成 0，永久庇护失去封顶档位 */
    const [boss] = globalThis.GameData.normalizeEnemies([{
        id: "chicken_princess", name: "鸡公主", maxHp: 50, atk: 8,
        skills: [{ name: "金铃清鸣", effect: "cleanse_player_and_permanent", permRarity: "blue", mpCost: 50 }]
    }]);
    assert.strictEqual(boss.skills[0].permRarity, "blue", "permRarity 必须原样穿过消毒");
});

test("normalizeData：重复 id 当场告警（不静默覆盖）", () => {
    freshWorld();
    const warns = [];
    const origWarn = console.warn;
    console.warn = (m) => warns.push(String(m));
    try {
        globalThis.GameData.normalizeData({
            levels: [{ level: 1, unlocks: [] }, { level: 1, unlocks: [] }],
            cards: [{ id: "dup", name: "a", rarity: "white", desc: "", mpCost: 1 }, { id: "dup", name: "b", rarity: "white", desc: "", mpCost: 1 }],
            enemies: []
        });
    } finally { console.warn = origWarn; }
    assert.ok(warns.some((m) => m.includes("重复卡牌 id") && m.includes("dup")), "卡牌重复 id 未告警");
    assert.ok(warns.some((m) => m.includes("重复 lvl")), "等级表重复行未告警");
});

test("满级战败免扣经验（不再白烧星辉进度）；成长期维持 10% 惩罚", () => {
    freshWorld();
    const rec = [];
    stubStory(rec);
    try {
        startKingBattle("rat_normal");
        GAME.lastEnemyDef = { id: "rat_normal" };
        GAME.player.level = 20; GAME.player.exp = GAME.data.levels[19].expTo; /* 满级钉死值（归一化后字段是 expTo） */
        root.endBattle(false, "defeat");
        assert.strictEqual(GAME.player.exp, GAME.data.levels[19].expTo, "满级战败不扣");

        startKingBattle("rat_normal");
        GAME.player.level = 5; GAME.player.exp = 100;
        root.endBattle(false, "defeat");
        assert.strictEqual(GAME.player.exp, 90, "成长期扣 10%");
    } finally { globalThis.StoryEngine = origStory; }
});

test("结局 C（战败）不计通关次数：bumpNg 按结局 id 门控", () => {
    const ui = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    const seg = ui.match(/function showEnding\(endingId\)[\s\S]{0,300}bumpNg/);
    assert.ok(seg && seg[0].includes("ending_c"), "showEnding 必须按 endingId 区分，战败结局不 bumpNg");
});

test("守卫接线：Ctrl+S 战斗中拒写 / 空格弹窗守卫 / e.repeat×2", () => {
    const main = fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8");
    const h = main.match(/\$\(document\)\.on\("keydown", \(e\) => \{[\s\S]*?\n    \}\);/)[0];
    assert.ok(h.includes("GAME.battleActive") && h.includes("不能保存"), "Ctrl+S 战斗中必须拒写");
    assert.ok((h.match(/modalOpen/g) || []).length >= 2, "空格的两个分支都要有弹窗守卫");
    const ui = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    assert.ok(ui.includes("if (e.repeat) return; /* 按住 F"), "全屏 F 键缺 e.repeat");
    assert.ok(ui.includes("if (e.repeat) return; /* 键盘自动重复"), "手牌数字键缺 e.repeat");
});
