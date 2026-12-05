/* =========================================================
 * 核心逻辑单元测试（Node 原生 test runner）
 * 运行：node --test tests/core.test.cjs tests/map.test.cjs tests/map-save.test.cjs tests/map-engine.test.cjs tests/skilltext.test.cjs tests/codex.test.cjs tests/rules.test.cjs
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { readManual } = require("./doc-source.cjs");

/* 按依赖顺序加载核心模块（它们会把 API 挂到 globalThis） */
[
    "../js/core/util.js",
    "../js/core/state.js",
    "../js/core/log.js",
    "../js/core/data.js",
    "../js/core/status.js",
    "../js/core/player.js",
    "../js/core/battle.js",
    "../js/save.js"
].forEach((rel) => require(path.join(__dirname, rel)));

const U = globalThis.GameUtil;
const C = globalThis.GameConst;
const GAME = globalThis.GAME;
/* 读图卡（踏灰/暗处习眼/洞中回响）拿真卡池那三张来打：字段名一旦被改，下面那两条就会红——
   用夹具仿一份的话，卡面写一套、执行器读另一套这种事没人拦得住 */
const REAL_CARDS = require(path.join(__dirname, "../data.json")).cards;
const realCard = (id) => U.deepClone(REAL_CARDS.find((c) => c.id === id) || null);

/* 测试夹具：最小可玩数据 */
function freshWorld() {
    GAME.data = globalThis.GameData.normalizeData({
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
            { id: "rat_king", zodiac: "鼠", name: "鼠王", maxHp: 300, atk: 30, def: 10, crit: 0.2, dodge: 0.1, appearMin: 1, appearMax: 20, expReward: 500, unique: true, fleeThreat: 0, skills: [] },
            { id: "ox_normal", zodiac: "牛", name: "普通黄牛", maxHp: 40, atk: 6, def: 2, crit: 0.05, dodge: 0.05, appearMin: 1, appearMax: 20, expReward: 12, fleeThreat: 0.7, skills: [] },
            { id: "snake_normal", zodiac: "蛇", name: "青蛇", maxHp: 35, atk: 5, def: 1, crit: 0.05, dodge: 0.05, appearMin: 1, appearMax: 20, expReward: 11, fleeThreat: 0.7, skills: [] }
        ]
    });
    GAME.cardsAll = GAME.data.cards.slice();
    GAME.cardMap = {};
    GAME.cardsAll.forEach((c) => { GAME.cardMap[c.id] = c; });
    GAME.player = globalThis.createNewPlayer();
    GAME.unlockedCards = [];
    GAME.deployedCards = [];
    GAME.battleDeck = [];
    GAME.discardPile = [];
    GAME.banishedCards = [];
    GAME.hand = [];
    GAME.enemies = [];
    GAME.deadUniques = [];
    GAME.revengeQueue = [];
    /* 章节游标现在是真源：上一场测试缓存的值必须清掉，否则新世界里 first battle 落在错误的章 */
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
    GAME.focusCard = null;
    GAME.focusMarkedTurn = 0;
    GAME.focusDrawPenalty = 0;
    GAME.focusUsedThisTurn = false;
}

const realRandom = Math.random;
function mockRandom(fn) { Math.random = fn; }
function unmockRandom() { Math.random = realRandom; }

/* ---------------- 工具函数 ---------------- */
test("randInt 在闭区间内", () => {
    for (let i = 0; i < 200; i++) {
        const v = U.randInt(3, 7);
        assert.ok(v >= 3 && v <= 7);
    }
});
test("randInt 参数颠倒也能正确返回", () => {
    assert.strictEqual(U.randInt(7, 3) >= 3 && U.randInt(7, 3) <= 7, true);
});
test("clamp / escapeHtml", () => {
    assert.strictEqual(U.clamp(5, 0, 3), 3);
    assert.strictEqual(U.clamp(-1, 0, 3), 0);
    assert.strictEqual(U.escapeHtml('<a href="x">&\'</a>'), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
});
test("weightedPick 权重为0的项不会被选中", () => {
    mockRandom(() => 0.999999);
    try {
        for (let i = 0; i < 50; i++) {
            const pick = U.weightedPick(["a", "b", "c"], [1, 0, 0]);
            assert.strictEqual(pick, "a");
        }
    } finally { unmockRandom(); }
});
test("shuffle 保留全部元素", () => {
    const arr = [1, 2, 3, 4, 5];
    U.shuffle(arr);
    assert.deepStrictEqual(arr.slice().sort(), [1, 2, 3, 4, 5]);
});

/* ---------------- 数据规范化 ---------------- */
test("normalizeCards 归一类型/稀有度/耗蓝", () => {
    const cards = globalThis.GameData.normalizeCards([
        { id: " x1 ", name: " 火球 ", type: "攻击", rarity: "PURPLE", desc: "对1名敌人", cost: "3" },
        { id: "x2", name: "怪卡", type: "法术", rarity: "gold", desc: "测试", mpCost: 1 }
    ]);
    assert.strictEqual(cards[0].id, "x1");
    assert.strictEqual(cards[0].type, "attack");
    assert.strictEqual(cards[0].rarity, "purple"); // 大小写归一后合法
    assert.strictEqual(cards[0].mpCost, 3);
    assert.strictEqual(cards[1].rarity, "white"); // 非法稀有度回退为 white
    assert.strictEqual(cards[1].type, "skill");   // 未匹配类型回退为 skill
});
test("normalizeEnemies 推断等级范围与段位", () => {
    const enemies = globalThis.GameData.normalizeEnemies([
        { id: "ox_king", maxHp: "100", atk: "8", appearMin: "5" }
    ]);
    assert.strictEqual(enemies[0].hpMax, 100);
    assert.deepStrictEqual(enemies[0].lvlRange, [5, 20]);
    assert.strictEqual(enemies[0].rank, "王");
});
test("normalizeLevels 空表回退", () => {
    const levels = globalThis.GameData.normalizeLevels([]);
    assert.strictEqual(levels.length, 1);
    assert.strictEqual(levels[0].hpMax, 10);
});

/* ---------------- 状态系统 ---------------- */
test("免疫消耗一次负面状态", () => {
    freshWorld();
    const t = { name: "测试", hp: 100, hpMax: 100, statuses: { immune: { count: 1 } } };
    globalThis.applyStatus(t, "burn", 3);
    assert.strictEqual(t.statuses.burn, undefined);
    assert.strictEqual(t.statuses.immune, undefined); // 免疫次数用尽
    globalThis.applyStatus(t, "burn", 3);
    assert.ok(t.statuses.burn);
});
test("护盾可叠加并取最大时长", () => {
    freshWorld();
    const t = { name: "测试", hp: 100, hpMax: 100, statuses: {} };
    globalThis.applyStatus(t, "shield", 2, { value: 30 });
    globalThis.applyStatus(t, "shield", 4, { value: 10 });
    assert.strictEqual(t.statuses.shield.value, 40);
    assert.strictEqual(t.statuses.shield.dur, 4);
});
test("fresh 护盾：覆盖恰好一个完整敌方回合（当回合不递减）", () => {
    freshWorld();
    const t = { name: "测试", hp: 100, hpMax: 100, statuses: {} };
    /* 玩家回合 N 打出护盾卡（dur=1, fresh）*/
    globalThis.applyStatus(t, "shield", 1, { value: 30 }, { fresh: true });
    /* 玩家回合 N 结束：fresh 跳过递减，护盾保留 */
    globalThis.tickStatuses(t);
    assert.ok(t.statuses.shield, "回合结束时护盾不应消失");
    assert.strictEqual(t.statuses.shield.value, 30);
    assert.strictEqual(t.statuses.shield.dur, 1);
    /* 敌方回合攻击（吸收略过）→ 回合 N+1 结束：递减到 0 移除 */
    globalThis.tickStatuses(t);
    assert.strictEqual(t.statuses.shield, undefined);
});
test("自增增益：dur=2 的攻击提升恰好持续两个自身回合", () => {
    freshWorld();
    const t = { name: "测试", hp: 100, hpMax: 100, atk: 100, statuses: {} };
    globalThis.applyStatus(t, "atkUp", 2, { percent: 0.5 }); // 不标 fresh：正常按自身回合递减
    assert.strictEqual(globalThis.getEffective(t).atk, 150); // 回合1生效
    globalThis.tickStatuses(t); // 回合1结束：2→1
    assert.strictEqual(globalThis.getEffective(t).atk, 150); // 回合2仍生效
    globalThis.tickStatuses(t); // 回合2结束：1→0 移除
    assert.strictEqual(globalThis.getEffective(t).atk, 100); // 回合3失效
    /* fresh 早已不限于护盾：标了 fresh 的状态跳过施加当回合那次递减，于是多活一回合 */
    const f = { name: "测试", hp: 100, hpMax: 100, atk: 100, statuses: {} };
    globalThis.applyStatus(f, "atkUp", 2, { percent: 0.5 }, { fresh: true });
    globalThis.tickStatuses(f); // 施加当回合末：跳过递减
    assert.strictEqual(globalThis.getEffective(f).atk, 150);
    globalThis.tickStatuses(f); // 2→1
    assert.strictEqual(globalThis.getEffective(f).atk, 150);
    globalThis.tickStatuses(f); // 1→0 移除
    assert.strictEqual(globalThis.getEffective(f).atk, 100);
});
test("对敌减益（非 fresh）：dur=1 恰好覆盖其下一次行动", () => {
    freshWorld();
    const e = { name: "敌", hp: 100, hpMax: 100, atk: 100, statuses: {} };
    /* 玩家回合对敌人施加 dur=1 的减益（不 fresh）*/
    globalThis.applyStatus(e, "atkDown", 1, { percent: 0.3 });
    assert.strictEqual(globalThis.getEffective(e).atk, 70); // 敌人下回合行动时生效
    globalThis.tickStatuses(e); // 敌人回合结束：1→0 移除
    assert.strictEqual(globalThis.getEffective(e).atk, 100); // 之后失效
});
test("calcDamage：身负负面状态的一方无法闪避", () => {
    freshWorld();
    const atk = { atk: 100, crit: 0, dodge: 0, statuses: {} };
    const dodgy = { atk: 0, def: 0, crit: 0, dodge: 0.95, statuses: { burn: { dur: 3 } } };
    mockRandom(() => 0.01); // 必定触发闪避判定
    try {
        const r = globalThis.calcDamage(atk, dodgy, 1, { noCrit: true });
        assert.strictEqual(r.dodged, false, "燃烧中的敌人不应闪避");
        assert.strictEqual(r.final, 150); // 燃烧 +50%
    } finally { unmockRandom(); }
});
test("physicalHitExpectation：逐点复算「擦伤→减防」，与 calcDamage 对得上；捷径系数对不上", () => {
    freshWorld();
    const A = { atk: 240, crit: 0, dodge: 0, statuses: {} };
    const E = { atk: 0, def: 72, res: 0, crit: 0, dodge: 0.6, statuses: {} };
    /* 不闪避时就是引擎那一刀，两个极端各钉一次 */
    assert.strictEqual(globalThis.physicalHitExpectation(240, 72, 0), 168);
    assert.strictEqual(globalThis.physicalHitExpectation(240, 300, 0), 12, "防 300 该落到 5% 保底");
    /* 有闪避：把 GRAZE_MIN~SPAN 的 20 个等分中点逐个喂给 calcDamage，按 0.6/0.4 加权回来看 helper */
    let seq = [];
    let dodgeSum = 0;
    mockRandom(() => seq.shift());
    try {
        for (let i = 0; i < 20; i++) {
            const gm = 0.05 + (i + 0.5) * 0.20 / 20;
            seq = [0, (gm - 0.05) / 0.20];            // 第一次掷闪必中，第二次抽到指定的擦伤系数
            dodgeSum += globalThis.calcDamage(A, E, 1, { noCrit: true }).final;
        }
        seq = [0.999];                                // 闪不开：全额走减防
        var noDodge = globalThis.calcDamage(A, E, 1, { noCrit: true }).final;
    } finally { unmockRandom(); }
    const sweep = 0.4 * noDodge + 0.6 * (dodgeSum / 20);
    const helper = globalThis.physicalHitExpectation(240, 72, 0.6);
    assert.ok(Math.abs(sweep - helper) <= 1.5, `helper ${helper.toFixed(1)} 与结算实测 ${sweep.toFixed(1)} 对不上`);
    /* 旧口径「先减防、再乘 (1 − 0.875×闪)」：擦伤那一次其实又撞了一遍 5% 保底，所以它会高估物理 */
    const shortcut = Math.max(240 * 0.05, 240 - 72) * (1 - 0.6 * 0.875);
    assert.ok(shortcut - sweep > 8, `捷径只比实测高 ${shortcut - sweep}，这条用例失去意义`);
    assert.ok(helper < shortcut, "helper 退化成捷径了：顺序必须与 calcDamage 一致");
});
test("enablePlayerTurn：每回合基础回蓝", () => {
    freshWorld();
    startSimpleBattle();
    GAME.player.mp = 0;
    GAME.hand = [];
    globalThis.enablePlayerTurn();
    assert.ok(GAME.player.mp >= 2, `mpMax 20 的 10% 应回复 2 点，实际 ${GAME.player.mp}`);
});
test("applyItemReward：回血/回蓝/永久属性/卡牌", () => {
    freshWorld();
    GAME.player.hp = 50;
    GAME.player.mp = 5;
    const parts = globalThis.applyItemReward({ heal: 30, mana: 10, atkPercent: 0.05 });
    assert.strictEqual(GAME.player.hp, 80);
    assert.strictEqual(GAME.player.mp, 15);
    assert.strictEqual(GAME.player.atk, Math.round(15 * 1.05));
    assert.ok(parts.length >= 3);
    assert.ok(parts.some((p) => /生命 \+30（现 80\/\d+）/.test(p)), "回血没写出具体点数：" + parts.join("，"));
    assert.ok(parts.some((p) => /MP \+10（现 15\/\d+）/.test(p)), "回蓝没写出具体点数：" + parts.join("，"));
    assert.ok(parts.some((p) => /攻击永久 \+\d+（现 \d+）/.test(p)), "永久攻击没写出绝对值：" + parts.join("，"));

    /* 百分比型永久增益同样要落到点数上，暴击/闪避用百分号表示 */
    GAME.player.hp = GAME.player.hpMax;
    const g = globalThis.applyItemReward({ healPercent: 0.5, critUpPercent: 0.02, dodgeUpPercent: 0.01 });
    assert.ok(g.some((p) => /生命已满/.test(p)), "满血时不该谎报加血：" + g.join("，"));
    assert.ok(g.some((p) => /暴击永久 \+2%（现 \d+%）/.test(p)), "暴击提升不量化：" + g.join("，"));
    assert.ok(g.some((p) => /闪避永久 \+1%（现 \d+%）/.test(p)), "闪避提升不量化：" + g.join("，"));

    /* 奇遇道具的蓝：落 1 枚**某张蓝卡自己的**碎片（2026-10-21 每卡独立），不直落整卡 */
    realDataWorld();
    GAME.shards = {};
    const parts2 = globalThis.applyItemReward({ card: "blue" });
    assert.strictEqual(GAME.unlockedCards.length, 0, "蓝档不再直落整卡");
    const blueStacks = globalThis.shardStacks("blue");
    assert.strictEqual(blueStacks.length, 1, "一份蓝档碎片只落在一张卡上");
    assert.strictEqual(blueStacks[0].count, globalThis.SHARD_YIELD.blue,
        "奇遇道具的蓝落的是某张蓝卡自己的 1 枚碎片");
    assert.strictEqual(globalThis.rarityShardTotal("blue"), globalThis.SHARD_YIELD.blue);
    assert.ok(parts2.some(p => p.includes("碎片") && p.includes(blueStacks[0].card.name)),
        "日志没交代是哪张卡的碎片：" + parts2.join("，"));
});
test("tickStatuses：中毒扣血并递减持续时间", () => {
    freshWorld();
    const t = { name: "测试", hp: 100, hpMax: 100, statuses: { poison: { dur: 2, percent: 0.05 } } };
    globalThis.tickStatuses(t);
    assert.strictEqual(t.hp, 95);
    assert.strictEqual(t.statuses.poison.dur, 1);
    globalThis.tickStatuses(t);
    assert.strictEqual(t.hp, 90);
    assert.strictEqual(t.statuses.poison, undefined);
});
test("applyStatusBundle 对象形式（数字→percent）", () => {
    freshWorld();
    const t = { name: "测试", hp: 100, hpMax: 100, statuses: {} };
    globalThis.applyStatusBundle(t, { atkUp: 0.5, shield: 50, dur: 3 });
    assert.strictEqual(t.statuses.atkUp.percent, 0.5);
    assert.strictEqual(t.statuses.shield.value, 50);
});

/* ---------------- 伤害结算 ---------------- */
test("calcDamage：物理减伤按「伤害 − 防御」结算，砍空留 5% 保底", () => {
    freshWorld();
    const atk = { atk: 100, crit: 0, dodge: 0, statuses: {} };
    const mk = (def) => ({ atk: 0, def, crit: 0, dodge: 0, statuses: {} });
    const cal = (d, opts) => globalThis.calcDamage(atk, d, 1, Object.assign({ noCrit: true, noDodge: true }, opts)).final;
    assert.strictEqual(cal(mk(0)), 100);
    assert.strictEqual(cal(mk(30)), 70);  // 减法口径：100 - 30
    assert.strictEqual(cal(mk(100)), 5);  // 砍到 0 以下 → 5% 保底，堆防打不死人
    assert.strictEqual(cal(mk(100), { ignoreDef: true }), 100);
    assert.strictEqual(cal(mk(100), { ignoreDefPercent: 0.5 }), 50); // 半穿透：防御只挡一半
});
test("calcDamage：真实伤害无视防御，无敌状态伤害为0", () => {
    freshWorld();
    const atk = { atk: 100, crit: 0, dodge: 0, statuses: {} };
    const inv = { atk: 0, def: 100, crit: 0, dodge: 0, statuses: { invincible: { dur: 1 } } };
    assert.strictEqual(globalThis.calcDamage(atk, inv, 1, { noCrit: true, noDodge: true, trueDamage: true }).final, 0);
});
test("applyDamage：护盾优先吸收，真实伤害无视护盾", () => {
    freshWorld();
    const t = { name: "测试", hp: 100, hpMax: 100, statuses: { shield: { value: 30, dur: 2 } } };
    const r1 = globalThis.applyDamage(t, 50, null, {});
    assert.strictEqual(r1.shieldAbsorbed, 30);
    assert.strictEqual(r1.actual, 20);
    assert.strictEqual(t.hp, 80);
    const r2 = globalThis.applyDamage(t, 50, null, { trueDamage: true });
    assert.strictEqual(r2.shieldAbsorbed, 0);
    assert.strictEqual(t.hp, 30);
});
/* ---------------- 反伤：计价基数 = 落到生命上的那一截 ---------------- */
test("反伤只按真正落地的伤害计提：护盾吃掉的不弹、流血多出的不弹、致死不砍额", () => {
    /* 夹具一律 hpMax/hp 2000：0.3×1.5 那类浮点尾巴会让「差 1 点」的断言假红 */
    const mk = (statuses, hp) => ({ name: "刺", hp: hp || 2000, hpMax: 2000, atk: 0, crit: 0, dodge: 0, statuses });
    const me = () => ({ name: "我", hp: 2000, hpMax: 2000, atk: 0, crit: 0, dodge: 0, statuses: {} });

    freshWorld();
    /* 请求 1000、护盾吃掉 800 → 落地 200。旧口径按「请求伤害」弹会弹 300：
       我开着盾打它，盾明明在挡刀，我自己还在掉血——反伤与护盾叠起来时那笔账是错的 */
    const attacker = me();
    const shielded = mk({ shield: { value: 800, dur: 2 }, reflect: { percent: 0.3, dur: 3 } });
    globalThis.applyDamage(shielded, 1000, attacker, {});
    assert.strictEqual(shielded.hp, 1800, "落地伤害该是 200");
    assert.strictEqual(attacker.hp, 1940, "反弹按落地的 200×30% = 60 计提，不是 300");

    /* 流血让这一刀多带走 100（2000×5%），但那是伤口的账，不是我打出去的分量 */
    freshWorld();
    const a2 = me();
    globalThis.applyDamage(mk({ bleed: { percent: 0.05, dur: 3 }, reflect: { percent: 0.3, dur: 3 } }), 1000, a2, {});
    assert.strictEqual(a2.hp, 1700, "只反弹这一刀的 1000×30%，流血那 100 点不许跟着弹");

    /* 一刀带走：hp 被砍到 0，反弹仍按整刀计——「同归于尽」要真能同归于尽 */
    freshWorld();
    const a3 = me();
    const dying = mk({ reflect: { percent: 0.3, dur: 3 } }, 100);
    globalThis.applyDamage(dying, 1000, a3, {});
    assert.strictEqual(dying.hp, 0);
    assert.strictEqual(a3.hp, 1700, "致死时不许把反弹砍成 30");
});

test("DoT 掉血不走反弹通道：中毒的敌人不会弹伤玩家", () => {
    freshWorld();
    GAME.player = { name: "我", hp: 2000, hpMax: 2000, atk: 0, crit: 0, dodge: 0, statuses: {} };
    const carrier = { name: "刺", hp: 2000, hpMax: 2000, statuses: { poison: { dur: 2, percent: 0.05 }, bleed: { dur: 2, percent: 0.05 }, reflect: { percent: 0.3, dur: 3 } } };
    GAME.enemies = [carrier];
    globalThis.tickStatuses(carrier);
    assert.strictEqual(carrier.hp, 1900, "只掉中毒那一份，流血不该跟着 tick");
    assert.strictEqual(GAME.player.hp, 2000, "DoT 不是「你砍的那一刀」，绝不反弹到玩家身上");
});

test("reflect_aura：纯反伤光环只挂反弹，不顺手给减伤", () => {
    freshWorld();
    const aura = { id: "ox_king", name: "牛魔王", hp: 1000, hpMax: 1000, mp: 400, statuses: {}, skills: [], _skillCd: [] };
    globalThis.handleEnemyEffect(aura, { effect: "reflect_aura", reflectPercent: 0.3, dur: 3 }, "reflect_aura");
    assert.strictEqual(aura.statuses.reflect.percent, 0.3, "光环要真挂上反弹状态");
    assert.strictEqual(aura.statuses.damageReduce, undefined, "反伤与减伤拆成了两把独立的尺");
    /* 反向：同捆那条仍两把尺一起给，新 key 没把它挤掉 */
    const bundled = { id: "sheep_king", name: "羊王", hp: 1000, hpMax: 1000, mp: 400, statuses: {}, skills: [], _skillCd: [] };
    globalThis.handleEnemyEffect(bundled, { effect: "damage_reduce_and_reflect", reducePercent: 0.3, reflectPercent: 0.3, dur: 3 }, "damage_reduce_and_reflect");
    assert.strictEqual(bundled.statuses.damageReduce.percent, 0.3);
    assert.strictEqual(bundled.statuses.reflect.percent, 0.3);
});

test("getEffective：恐惧降攻防、魅惑暴击闪避归零", () => {
    freshWorld();
    const a = { atk: 100, def: 100, crit: 0.5, dodge: 0.5, statuses: { fear: { percent: 0.3 }, charm: { dur: 1 } } };
    const eff = globalThis.getEffective(a);
    assert.strictEqual(eff.atk, 70);
    assert.strictEqual(eff.def, 70);
    assert.strictEqual(eff.crit, 0);
    assert.strictEqual(eff.dodge, 0);
});

/* ---------------- 成长 / 经验 ---------------- */
test("gainExp 连续升级并解锁卡牌", () => {
    freshWorld();
    globalThis.ensureCardOwned("c1", 1, false);
    GAME.player.exp = 0;
    globalThis.gainExp(60); // 50 升 2 级，剩 10
    assert.strictEqual(GAME.player.level, 2);
    assert.strictEqual(GAME.player.exp, 10);
    assert.ok(GAME.unlockedCards.some((c) => c.id === "c2"));
});
test("20 级封顶，经验不再增长", () => {
    freshWorld();
    GAME.player.level = 20;
    GAME.player.exp = 0;
    globalThis.gainExp(999999);
    assert.strictEqual(GAME.player.level, 20);
    assert.ok(GAME.player.exp <= 20000);
});
test("满级后溢出经验化作星辉，兑换永久加成并封顶", () => {
    freshWorld();
    GAME.player.level = 20;
    GAME.player.exp = 0;
    const atkBefore = GAME.player.perm.atkPercent;
    /* 满级时经验条钉在 expTo，只有超出部分才转星辉，所以要给 expTo + 两阶 */
    const expTo = globalThis.getLevelInfo(20).expTo;
    globalThis.gainExp(expTo + globalThis.STARLIGHT_STEP * 2);
    assert.strictEqual(GAME.player.starRank, 2, "两份星辉应兑到第 2 阶");
    assert.ok(GAME.player.perm.atkPercent > atkBefore, "星辉必须真的抬永久攻击");
    GAME.player.exp = 0;
    globalThis.gainExp(expTo + globalThis.STARLIGHT_STEP * 99);
    assert.strictEqual(GAME.player.starRank, globalThis.STARLIGHT_MAX, "星辉阶数必须封顶");
});
test("章节解锁卡表：与等级解锁不重不漏、卡 id 全部真实存在", () => {
    const d = REAL_DATA;
    const fromLevels = [].concat(...d.levels.map((l) => l.unlocks || []));
    const fromChapters = [].concat(...Object.values(d.chapterUnlocks || {}));
    const union = fromLevels.concat(fromChapters);
    const cardIds = new Set(d.cards.map((c) => c.id));
    assert.strictEqual(new Set(union).size, union.length, "解锁卡 id 出现重复（同一张卡挂两处会重复发放）");
    assert.ok(union.every((id) => cardIds.has(id)), "解锁表里有不存在的卡 id");
    /* lv16-20 让位给章节：满级在前、发卡在后，尾段卡挂等级等于永远赶不上最后四章 */
    let tailUnlocks = 0;
    d.levels.forEach((l) => {
        if (Number(l.level) >= 16) tailUnlocks += (l.unlocks || []).length;
    });
    assert.strictEqual(tailUnlocks, 0, "lv16-20 仍挂新卡（满级后才发的卡挂等级是死数据）");
    const chapters = Object.keys(d.chapterUnlocks || {}).map(Number);
    assert.ok(chapters.every((n) => n >= 8 && n <= 12), "章节解锁只能挂在后段章节");
    /* 成长表用「章号 = 等级 − 8」反查 lv16-19 的来路（ui.js showLevelsTable），
       所以两边必须严格对齐：跳章或改挂法都会让表格指着错的章。 */
    chapters.sort((a, b) => a - b);
    assert.deepStrictEqual(chapters, [8, 9, 10, 11, 12], "章节发牌表必须连续覆盖 8-12 章");
    const gapLevels = d.levels.filter((l) => Number(l.level) < 20 && !(l.unlocks || []).length).map((l) => Number(l.level));
    assert.deepStrictEqual(gapLevels, [16, 17, 18, 19], "无卡可发的等级段和章号反查口径不一致");
    /* 挂到 23 张才算补上了断档：少于这个数说明有的卡两头都没落 */
    assert.ok(fromChapters.length >= 23, "章节解锁卡数量不足");
});
test("grantChapterUnlocks 幂等：重复调用不会重复给卡", () => {
    freshWorld();
    GAME.data.chapterUnlocks = { 8: ["c1"], 9: ["c2"] };
    GAME.stats = { chapterUnlocksUntil: 0 };
    /* 用真实的章节推进机制决定身在第几章，别 patch 全局函数（会污染后面的用例） */
    C.CHAPTER_ORDER.slice(0, 8).forEach((zid) => GAME.deadUniques.push(zid + "_king"));
    const first = globalThis.grantChapterUnlocks();
    assert.strictEqual(first, 2, "打进第 9 章要把第 8、9 两章的卡一起补上（漏章不能永远漏发）");
    const owned = GAME.unlockedCards.length;
    assert.strictEqual(globalThis.grantChapterUnlocks(), 0, "第二次调用不该再发一次");
    assert.strictEqual(GAME.unlockedCards.length, owned);
});

/* ---------------- 出牌 / 战斗流程 ---------------- */
function startSimpleBattle() {
    GAME.unlockedCards = [U.deepClone(GAME.cardMap.c1)];
    GAME.deployedCards = [];
    for (let i = 0; i < 15; i++) GAME.deployedCards.push(U.deepClone(GAME.cardMap.c1));
    GAME.battleActive = true;
    GAME.phase = "player";
    GAME.turn = 1;
    GAME.playedThisTurn = 0;
    GAME.enemies = [Object.assign(U.deepClone(GAME.data.enemies[0]), { hp: 30, hpMax: 30, statuses: {}, _skillCd: [] })];
}
/* 真卡池夹具：门槛/掉落这类用例要的是真实的紫橙分布，夹具那两张白卡证明不了问题。
   深拷贝再 normalize——normalizeData 会原地改写传入对象，直接喂 REAL_DATA 会污染后面的用例 */
function realDataWorld() {
    freshWorld();
    GAME.data = globalThis.GameData.normalizeData(JSON.parse(JSON.stringify(REAL_DATA)));
    GAME.cardsAll = GAME.data.cards.slice();
    GAME.cardMap = {};
    GAME.cardsAll.forEach((c) => { GAME.cardMap[c.id] = c; });
    GAME.player = globalThis.createNewPlayer();
    GAME.unlockedCards = [];
    GAME.deployedCards = [];
    return GAME.cardMap;
}
function startRealBattle() {
    GAME.battleActive = true;
    GAME.phase = "player";
    GAME.turn = 1;
    GAME.busy = false;
    GAME.playedThisTurn = 0;
    GAME.enemies = [Object.assign(U.deepClone(GAME.data.enemies[0]), { hp: 9999, hpMax: 9999, atk: 0, statuses: {}, _skillCd: [] })];
}
test("useSelectedCard：出牌造成伤害并进入弃牌堆", () => {
    freshWorld();
    startSimpleBattle();
    GAME.enemies[0].hp = 10; // 15攻×150%≈22 伤害，可击杀 10 血敌人
    GAME.enemies[0].dodge = 0; // 杂兵自带 5% 闪避是擦伤不是 miss，抽中就把 22 点削成 3 点，本用例要的是必杀不是抽奖
    GAME.hand = [U.deepClone(GAME.cardMap.c1)];
    GAME.player.mp = 10;
    GAME.selectedCardIndex = 0;
    globalThis.useSelectedCard(0);
    assert.strictEqual(GAME.enemies.length, 0); // 击杀后立即离场并结束战斗
    assert.ok(GAME.discardPile.includes("c1"));
    assert.strictEqual(GAME.selectedCardIndex, null);
    assert.strictEqual(GAME.battleActive, false); // 敌人清空自动结束战斗
});
/* UI 与执行层共用同一张可玩性账单；传具体卡时不应要求 UI 先改选中下标。 */
function playabilityWorld() {
    freshWorld(); startSimpleBattle();
    GAME.busy = false;
    const card = { id: "playability_t", name: "可玩性测试", type: "skill", targetType: "self", mpCost: 2 };
    GAME.hand = [card, U.deepClone(GAME.cardMap.c2)];
    GAME.selectedCardIndex = 0;
    return card;
}
function focusWorld() {
    freshWorld();
    startSimpleBattle();
    GAME.busy = false;
    GAME.handMax = 4;
    GAME.drawPerTurn = 2;
    GAME.drawBonusPerTurn = 0;
    GAME.extraPlaysThisTurn = 0;
    GAME.playCardsLimit = 1;
    GAME.player.mp = 10;
    GAME.battleDeck = [];
    GAME.discardPile = [];
    GAME.banishedCards = [];
    const card = Object.assign(U.deepClone(GAME.cardMap.c2), {
        id: "focus_t", name: "凝神测试", type: "defense", targetType: "self", mpCost: 2, shield: 1
    });
    GAME.hand = [card, U.deepClone(GAME.cardMap.c1)];
    return card;
}

test("cardPlayability：正例与 UI 单卡查询可用，所有前置拒绝都有中文理由", () => {
    const api = globalThis.GameBattle && globalThis.GameBattle.cardPlayability;
    assert.strictEqual(typeof api, "function", "battle.js 未导出共用出牌判断");
    let card = playabilityWorld();
    assert.deepStrictEqual(api(card), { playable: true, reason: "" });
    GAME.selectedCardIndex = null;
    assert.deepStrictEqual(api(card), { playable: true, reason: "" }, "UI 逐卡查询不该被全局选牌状态锁死");

    const rejected = (name, mutate, reason, selectCard = true) => {
        card = playabilityWorld();
        mutate(card);
        const result = api(selectCard ? card : undefined);
        assert.strictEqual(result.playable, false, `${name} 被放行`);
        assert.ok(typeof result.reason === "string" && result.reason.length > 0, `${name} 没有中文理由`);
        assert.ok(reason.test(result.reason), `${name} 理由不准确：${result.reason}`);
    };
    rejected("非玩家回合", () => { GAME.phase = "enemy"; }, /回合|出牌/);
    rejected("结算窗口", () => { GAME.busy = true; }, /结算|无法出牌/);
    rejected("尚未选牌", () => { GAME.selectedCardIndex = null; }, /选择/, false);
    rejected("选中下标无牌", () => { GAME.selectedCardIndex = 99; }, /手牌|选择/, false);
    rejected("次数用完", () => { GAME.playCardsLimit = 1; GAME.playedThisTurn = 1; }, /次数/);
    rejected("眩晕", (c) => { c.type = "attack"; GAME.player.statuses.stun = { dur: 1 }; }, /眩晕.*防御/);
    rejected("魅惑", (c) => { c.type = "attack"; GAME.player.statuses.charm = { dur: 1 }; }, /魅惑.*防御/);
    rejected("永久上限", (c) => {
        c.applyPermanent = { defUpPercent: 0.1 }; c.maxUses = 2;
        globalThis.applyCardPermanent(c, c.applyPermanent);
        globalThis.applyCardPermanent(c, c.applyPermanent);
    }, /到顶|上限/);
    rejected("MP不足", () => { GAME.player.mp = 1; }, /MP不足/);
    rejected("换手孤牌", (c) => { c.refreshHand = "equal"; GAME.hand = [c]; }, /没有别的牌/);
    rejected("无存活敌人", () => { GAME.enemies[0].hp = 0; }, /没有存活敌人/);

    card = playabilityWorld();
    GAME.player.statuses.stun = { dur: 1 };
    assert.strictEqual(api(U.deepClone(GAME.cardMap.c2)).playable, true, "眩晕时防御卡被误拒");
    GAME.player.statuses = {};
    card.applyPermanent = { defUpPercent: 0.1 }; card.maxUses = 1; card.battleFallback = true;
    globalThis.applyCardPermanent(card, card.applyPermanent);
    assert.strictEqual(api(card).playable, true, "有战斗兜底的永久卡不该被上限锁死");
    card = playabilityWorld();
    card.refreshHand = "equal"; card.mpRecoverPercent = 0.1; GAME.hand = [card];
    assert.strictEqual(api(card).playable, true, "自带回蓝的换手牌不依赖其余手牌");
});

test("凝神：0 费/满手/结算中不能标，MP 不足也能标，每回合只准一次", () => {
    const api = globalThis.GameBattle;
    const card = focusWorld();
    GAME.hand[1] = U.deepClone(card);
    GAME.player.mp = 0;
    assert.deepStrictEqual(api.canFocusCard(card), { can: true, reason: "" }, "MP 不足只影响出牌，不该阻止留后手");
    assert.strictEqual(api.toggleFocus(card), true);
    assert.strictEqual(api.toggleFocus(GAME.hand[1]), false, "同一回合不许再标第二张");
    assert.strictEqual(api.canFocusCard(GAME.hand[1]).can, false);
    assert.strictEqual(api.toggleFocus(card), true, "可以取消");
    assert.strictEqual(GAME.focusCard, null);
    assert.strictEqual(GAME.focusDrawPenalty, 0, "取消必须连少摸账一起撤掉");
    assert.strictEqual(api.toggleFocus(GAME.hand[1]), false, "取消不退还本回合的凝神次数");

    const zero = focusWorld();
    zero.mpCost = 0;
    assert.strictEqual(api.toggleFocus(zero), false);
    assert.match(api.canFocusCard(zero).reason, /0 费/);

    const full = focusWorld();
    GAME.handMax = 2;
    GAME.hand = [full, U.deepClone(full)];
    assert.strictEqual(api.toggleFocus(full), false);
    assert.match(api.canFocusCard(full).reason, /手牌已满/);

    const busy = focusWorld();
    GAME.busy = true;
    assert.strictEqual(api.toggleFocus(busy), false);
    GAME.busy = false;
    GAME.phase = "enemy";
    assert.strictEqual(api.toggleFocus(busy), false);
});

test("凝神：本回合锁住指定对象，取消后下一回合恢复普通抽牌", () => {
    const api = globalThis.GameBattle;
    const card = focusWorld();
    GAME.hand = [card, U.deepClone(card)];
    GAME.battleDeck = ["c1", "c1", "c1"];
    assert.strictEqual(api.toggleFocus(card), true);
    assert.strictEqual(api.isFocusLocked(card), true);
    assert.strictEqual(api.isFocusLocked(GAME.hand[1]), false, "同 id 的另一份副本不该被锁");
    assert.deepStrictEqual(api.cardPlayability(card), { playable: false, reason: "凝神中，本回合不能打出" });
    GAME.selectedCardIndex = 0;
    const mp = GAME.player.mp;
    api.useSelectedCard();
    assert.strictEqual(GAME.player.mp, mp, "锁住的牌不许扣蓝");
    assert.strictEqual(GAME.hand[0], card, "锁住的牌不许离手");
    assert.strictEqual(api.toggleFocus(card), true);
    assert.strictEqual(GAME.focusDrawPenalty, 0, "取消必须当场撤掉待扣的少摸账");
    assert.deepStrictEqual(api.cardPlayability(card), { playable: true, reason: "" });
    GAME.turn++;
    GAME.phase = "enemy";
    api.enablePlayerTurn();
    assert.strictEqual(GAME.hand.length, 4, "取消后按原预算摸 2 张，不再少摸");
});

test("凝神：下一玩家回合只少摸 1，执行层与 MP 判断共用减费，首次打出后清账", () => {
    const api = globalThis.GameBattle;
    const card = focusWorld();
    GAME.hand = [card, U.deepClone(card)];
    GAME.battleDeck = ["c1", "c1", "c1", "c1", "c1", "c1"];
    assert.strictEqual(api.toggleFocus(card), true);
    assert.strictEqual(api.drawN(2).length, 2, "少摸只扣开回合预算，drawN 与卡牌效果抽牌不受影响");
    GAME.turn++;
    GAME.phase = "enemy";
    api.enablePlayerTurn();
    assert.strictEqual(GAME.hand.length, 3, "原本摸 2，凝神只摸 1");
    assert.strictEqual(GAME.focusUsedThisTurn, false, "下一玩家回合要恢复凝神额度");
    assert.strictEqual(GAME.focusDrawPenalty, 0, "少摸账只能扣一次");
    assert.strictEqual(api.focusedCardCost(card), 1);
    assert.strictEqual(card.mpCost, 2, "减免不写回卡面价签");
    GAME.player.mp = 1;
    assert.deepStrictEqual(api.cardPlayability(card), { playable: true, reason: "" }, "执行层必须按折后费用放行");
    assert.strictEqual(api.toggleFocus(card), false, "减费已经生效，不能中途撤掉代价");
    GAME.selectedCardIndex = GAME.hand.indexOf(card);
    api.useSelectedCard();
    assert.strictEqual(GAME.player.mp, 0, "实际扣蓝与 UI 显示同源");
    assert.strictEqual(GAME.focusCard, null);
    assert.strictEqual(GAME.hand.includes(card), false);
    assert.strictEqual(api.canFocusCard(GAME.hand[0]).can, true, "打出后本回合又能凝神另一张");
    assert.ok(GAME.discardPile.includes(card.id));
});

test("凝神：1 费牌减到 0；到期未打会在下一玩家回合前失效且不继续少摸", () => {
    const api = globalThis.GameBattle;
    const card = focusWorld();
    card.mpCost = 1;
    GAME.hand = [card];
    GAME.player.mp = 0;
    assert.strictEqual(api.toggleFocus(card), true);
    GAME.turn++;
    GAME.phase = "enemy";
    api.enablePlayerTurn();
    assert.strictEqual(api.focusedCardCost(card), 0, "减免有 0 费地板");
    GAME.player.mp = 0;
    GAME.selectedCardIndex = 0;
    api.useSelectedCard();
    assert.strictEqual(GAME.player.mp, 0);
    assert.strictEqual(GAME.focusCard, null);

    const expired = focusWorld();
    GAME.handMax = 5;
    GAME.hand = [expired, U.deepClone(GAME.cardMap.c1)];
    GAME.battleDeck = ["c1", "c1", "c1", "c1"];
    assert.strictEqual(api.toggleFocus(expired), true);
    GAME.turn++;
    GAME.phase = "enemy";
    api.enablePlayerTurn();
    assert.strictEqual(api.focusedCardCost(expired), 1);
    GAME.turn++;
    api.enablePlayerTurn();
    assert.strictEqual(api.isFocusCard(expired), false, "到期未打必须失效");
    assert.strictEqual(api.focusedCardCost(expired), 2);
    assert.strictEqual(GAME.hand.length, 5, "失效后恢复每回合摸 2 张");
});

test("凝神：结束生效回合即到期，敌方偷牌会连少摸账一起取消", () => {
    const api = globalThis.GameBattle;
    const expired = focusWorld();
    assert.strictEqual(api.toggleFocus(expired), true);
    GAME.turn++;
    api.enablePlayerTurn();
    const realSetTimeout = global.setTimeout;
    let scheduled = false;
    global.setTimeout = () => { scheduled = true; return 0; };
    try { api.endPlayerTurn(); } finally { global.setTimeout = realSetTimeout; }
    assert.strictEqual(scheduled, true, "敌方回合仍要真实排程");
    assert.strictEqual(api.isFocusCard(expired), false, "生效回合结束仍未打出就要到期");
    GAME.battleActive = false;

    const stolen = focusWorld();
    GAME.hand = [stolen, U.deepClone(GAME.cardMap.c1)];
    GAME.battleDeck = ["c1", "c1"];
    assert.strictEqual(api.toggleFocus(stolen), true);
    mockRandom(() => 0);
    try { globalThis.handleEnemyEffect(GAME.enemies[0], { stealCard: true }, "steal_card"); } finally { unmockRandom(); }
    assert.strictEqual(GAME.hand.includes(stolen), false);
    assert.strictEqual(api.isFocusCard(stolen), false);
    assert.strictEqual(GAME.focusDrawPenalty, 0, "牌被偷后下一回合不能继续少摸");
    GAME.turn++;
    GAME.phase = "enemy";
    api.enablePlayerTurn();
    assert.strictEqual(GAME.hand.length, 3, "偷牌取消凝神后恢复摸 2 张");
});

test("凝神：同名消耗、换手、开战与战斗收束都会清掉对象引用与待扣抽牌", () => {
    const api = globalThis.GameBattle;
    const exhausted = focusWorld();
    GAME.hand = [exhausted, U.deepClone(exhausted)];
    assert.strictEqual(api.toggleFocus(exhausted), true);
    api.exhaustCard(exhausted);
    assert.strictEqual(GAME.hand.length, 0, "一次性卡按 id 清掉所有同名副本");
    assert.strictEqual(api.isFocusCard(exhausted), false);
    assert.strictEqual(GAME.focusDrawPenalty, 0);

    const refreshed = focusWorld();
    GAME.hand = [refreshed, U.deepClone(GAME.cardMap.c1)];
    GAME.battleDeck = ["c1", "c1"];
    assert.strictEqual(api.toggleFocus(refreshed), true);
    api.refreshHand("equal", false);
    assert.strictEqual(api.isFocusCard(refreshed), false);
    assert.strictEqual(GAME.focusDrawPenalty, 0);
    assert.ok(GAME.hand.every((card) => card !== refreshed), "重抽同 id 也不能继承旧凝神");

    const reopened = focusWorld();
    assert.strictEqual(api.toggleFocus(reopened), true);
    GAME.battleActive = false;
    GAME.phase = "idle";
    globalThis.startBattleWithEnemy(U.deepClone(GAME.enemies[0]));
    assert.strictEqual(api.isFocusCard(reopened), false, "开战清手后还留着上一场凝神对象");
    assert.deepStrictEqual([GAME.focusDrawPenalty, GAME.focusUsedThisTurn, GAME.turn], [0, false, 1],
        "首个玩家回合不走 enablePlayerTurn，开战必须自己复位凝神账");

    const ended = focusWorld();
    assert.strictEqual(api.toggleFocus(ended), true);
    api.endBattle(false, "escape");
    assert.strictEqual(api.isFocusCard(ended), false);
    assert.strictEqual(GAME.focusDrawPenalty, 0);
    assert.strictEqual(GAME.focusUsedThisTurn, false);
});
test("战败：扣 10% 经验、急救按卡面结算（空奶卡组吃 60% 保底）、丢 1 份卡并计次；逃跑零惩罚", () => {
    freshWorld();
    startSimpleBattle();
    GAME.player.exp = 100;
    GAME.player.hp = 10; GAME.player.mp = 3;
    GAME.stats = Object.assign({}, GAME.stats, { losses: 0 });
    GAME.unlockedCards = [0, 1, 2, 3, 4, 5].map(() => U.deepClone(GAME.cardMap.c1));
    GAME.deployedCards = [];
    globalThis.endBattle(false, "defeat");
    assert.strictEqual(GAME.player.exp, 90);
    assert.strictEqual(GAME.player.hp, Math.round(GAME.player.hpMax * globalThis.DEFEAT_REMEDY_FLOOR), "新口径：翻不出奶卡吃保底，不再白给回满");
    assert.strictEqual(GAME.player.mp, Math.round(GAME.player.mpMax * globalThis.DEFEAT_REMEDY_FLOOR));
    assert.strictEqual(GAME.unlockedCards.length, 5, "战败丢 1 份卡");
    assert.strictEqual(GAME.stats.losses, 1, "战败次数入账（HUD 读数源）");

    GAME.player.exp = 100;
    GAME.battleActive = true;
    GAME.phase = "player";
    GAME.hand = ["x"];
    globalThis.endBattle(false, "escape");
    assert.strictEqual(GAME.player.exp, 100); // 逃跑不扣经验
    assert.strictEqual(GAME.unlockedCards.length, 5, "逃跑不丢卡");
    assert.strictEqual(GAME.stats.losses, 1, "逃跑不计战败");
});
test("loseRandomCardCopy：≤5 份免丢、永久卡不入池、部署区同步收回", () => {
    freshWorld();
    const mk = (id, perm) => {
        const c = U.deepClone(GAME.cardMap[id]);
        if (perm) c.applyPermanent = { atkFlat: 1 };
        return c;
    };
    // 下限：总量 ≤5 免丢（防连败吞光卡组软锁）
    GAME.unlockedCards = [mk("c1"), mk("c1"), mk("c1")];
    assert.strictEqual(globalThis.loseRandomCardCopy(), null);
    assert.strictEqual(GAME.unlockedCards.length, 3);
    // 永久卡不入池：6 份全是永久卡也无卡可丢
    GAME.unlockedCards = [0, 1, 2, 3, 4, 5].map(() => mk("c1", true));
    assert.strictEqual(globalThis.loseRandomCardCopy(), null);
    assert.strictEqual(GAME.unlockedCards.length, 6);
    // 只从非永久里丢；丢到 0 份时部署区同步收回
    GAME.unlockedCards = [0, 1, 2, 3, 4].map(() => mk("c1", true)).concat([mk("c2")]);
    GAME.deployedCards = [U.deepClone(GAME.cardMap.c2)];
    const lost = globalThis.loseRandomCardCopy();
    assert.ok(lost && lost.id === "c2", "唯一非永久份该被点名");
    assert.strictEqual(GAME.unlockedCards.length, 5);
    assert.strictEqual(GAME.deployedCards.length, 0, "拥有归零后部署区不许留悬空份");
});
test("🩹 applyDefeatRemedy：至多抽 2 张有回复量的卡按卡面救治 + 60% 保底；用后不消耗", () => {
    freshWorld();
    const p = GAME.player; // 夹具 1 级：hpMax 100 / mpMax 20 → 保底线 60 / 12
    const mk = (patch) => Object.assign(U.deepClone(GAME.cardMap.c1), patch);
    // 纯输出卡组：攻击/护盾卡没有回复量，不入池，只吃保底
    GAME.deployedCards = [mk({ name: "打击" }), mk({ name: "铁壁", shield: 20 }), mk({ name: "净化", cleanse: true })];
    p.hp = 10; p.mp = 3;
    let r = globalThis.applyDefeatRemedy();
    assert.strictEqual(r.picked.length, 0, "零回复量的卡不许空转占抽取位");
    assert.strictEqual(p.hp, 60);
    assert.strictEqual(p.mp, 12);
    // 按卡面结算：95 固回顶到满；回蓝卡不足保底线时由保底补差
    GAME.deployedCards = [mk({ name: "大回复", heal: 95 }), mk({ name: "回蓝半", mpRecoverPercent: 0.5 })];
    p.hp = 5; p.mp = 1;
    r = globalThis.applyDefeatRemedy();
    assert.strictEqual(r.picked.length, 2);
    assert.strictEqual(p.hp, p.hpMax, "卡面奶量超过保底线就按卡面吃到满");
    assert.strictEqual(p.mp, 12, "1+10=11 差保底 12，补差而非按卡面收尾");
    assert.strictEqual(GAME.deployedCards.length, 2, "卡用完仍留在卡组，不作第二份战败惩罚");
    // 至多抽 2：三张奶卡只动用两张；hp=0 先吊一口气再救
    GAME.deployedCards = [mk({ name: "A", heal: 30 }), mk({ name: "B", heal: 20 }), mk({ name: "C", heal: 10 })];
    p.hp = 0; p.mp = 0;
    mockRandom(() => 0);
    r = globalThis.applyDefeatRemedy();
    unmockRandom();
    assert.deepStrictEqual(r.picked.map((c) => c.name), ["A", "B"]);
    assert.strictEqual(p.hp, 60, "0→1 吊气 +30+20=51，仍差保底被补到 60");
    assert.strictEqual(p.mp, 12);
    assert.strictEqual(r.hpGain, 59, "日志读数 = 卡面 + 保底补差的总账");
});
test("tryEnemyFlee：残血敌人按逃跑倾向逃离并可能埋下复仇", () => {
    freshWorld();
    const enemy = Object.assign(U.deepClone(GAME.data.enemies[0]), { hp: 3, hpMax: 30, statuses: {} });
    GAME.enemies = [enemy];
    GAME.battleActive = true;
    mockRandom(() => 0.01); // 逃跑判定、复仇判定全部通过
    try {
        const fled = globalThis.tryEnemyFlee(enemy);
        assert.strictEqual(fled, true);
        assert.strictEqual(GAME.enemies.length, 0);
        assert.deepStrictEqual(GAME.revengeQueue, ["rat_normal"]);
    } finally { unmockRandom(); }
});
test("tryEnemyFlee：满血/王/无逃跑倾向不逃", () => {
    freshWorld();
    const full = Object.assign(U.deepClone(GAME.data.enemies[0]), { hp: 30, hpMax: 30, statuses: {} });
    GAME.enemies = [full];
    assert.strictEqual(globalThis.tryEnemyFlee(full), false);
    const king = Object.assign(U.deepClone(GAME.data.enemies[1]), { hp: 3, hpMax: 300, statuses: {} });
    GAME.enemies = [king];
    mockRandom(() => 0.01);
    try { assert.strictEqual(globalThis.tryEnemyFlee(king), false); } finally { unmockRandom(); }
});
test("makeRevengeEnemy：面板提升 150%-250% 并改名", () => {
    freshWorld();
    mockRandom(() => 0.5); // mult = 3.0
    try {
        const rev = globalThis.makeRevengeEnemy(GAME.data.enemies[0]);
        assert.strictEqual(rev.hpMax, 90);
        assert.strictEqual(rev.atk, 15);
        assert.strictEqual(rev.name, "复仇·普通老鼠");
        assert.strictEqual(rev.fleeThreat, 0);
    } finally { unmockRandom(); }
});
test("章节推进：游标是真源——没赋过值才按名册反推，推进只在复命时发生", () => {
    freshWorld();
    assert.strictEqual(globalThis.currentChapterIndex(), 1);
    assert.strictEqual(globalThis.currentZone(), 1);
    /* 旧档/新开局没人写过游标：按「第一位王还活着的章」反推，别把玩家摔回第 1 章 */
    GAME.deadUniques = ["rat_king", "ox_king"];
    GAME.chapterIndex = null;
    assert.strictEqual(globalThis.currentChapterIndex(), 3);
    assert.strictEqual(globalThis.currentZone(), 1);
    GAME.deadUniques = ["rat_king", "ox_king", "rabbit_king"];
    GAME.chapterIndex = null;
    assert.strictEqual(globalThis.currentChapterIndex(), 4);
    assert.strictEqual(globalThis.currentZone(), 2);

    /* 反推只做一次：之后它是真源，杀掉王不再自动跳章（王已经不守门了） */
    GAME.deadUniques = ["rat_king", "ox_king", "rabbit_king", "snake_king"];
    assert.strictEqual(globalThis.currentChapterIndex(), 4, "游标缓存后不许再被名册改写——推进的入口只有复命");
    GAME.chapterProgress = 7;
    assert.strictEqual(globalThis.advanceChapterIndex(), 5);
    assert.strictEqual(GAME.chapterIndex, 5);
    assert.strictEqual(GAME.chapterProgress, 0, "进下一张图要把本章的战斗计数清零");
    assert.strictEqual(globalThis.currentZone(), 2);

    /* 终章之后再推不越界：13 是「全部通关」的哨兵值 */
    GAME.chapterIndex = 12;
    assert.strictEqual(globalThis.advanceChapterIndex(), 13);
    assert.strictEqual(globalThis.currentChapterIndex(), 13);
    GAME.chapterIndex = 99;
    assert.strictEqual(globalThis.currentChapterIndex(), 13, "脏存档的游标要夹住，别去取不存在的第 99 章");
});
test("startBattleAuto：击败公主王子后大王出现概率大增", () => {
    freshWorld();
    GAME.player.level = 10;
    GAME.deadUniques = [];
    let kingHits = 0;
    const trials = 1500;
    for (let i = 0; i < trials; i++) {
        /* 开局守卫：战斗中不允许多开一场。上一场不收尾，第二次起全是空跑，采样会全落在首战上 */
        GAME.battleActive = false; GAME.busy = false;
        globalThis.startBattleAuto();
        if (GAME.lastEnemyDef && GAME.lastEnemyDef.id === "rat_king") kingHits++;
    }
    const baseShare = kingHits / trials; // 无加成：权重 3/(3+3+3+1)=27%
    assert.ok(baseShare < 0.45, `无加成时鼠王占比应低于45%，实际 ${(baseShare * 100).toFixed(1)}%`);

    GAME.deadUniques = ["rat_prince", "rat_princess"];
    kingHits = 0;
    for (let i = 0; i < trials; i++) {
        /* 开局守卫：战斗中不允许多开一场。上一场不收尾，第二次起全是空跑，采样会全落在首战上 */
        GAME.battleActive = false; GAME.busy = false;
        globalThis.startBattleAuto();
        if (GAME.lastEnemyDef && GAME.lastEnemyDef.id === "rat_king") kingHits++;
    }
    const boostedShare = kingHits / trials; // 加成后：30/37 ≈ 81%
    assert.ok(boostedShare > 0.65, `加成后鼠王占比应高于65%，实际 ${(boostedShare * 100).toFixed(1)}%`);
    assert.ok(boostedShare > baseShare * 1.8);
});
/* ---------- 📨 点名叫阵（2026-11-05）：那一枚道具买的是「练哪一手由我挑」，不是又一场仗 ----------
   三条立身之本：名单剔掉 unique（否则一封帖抄走近章的路）、只有递成才扣账、结算与 🎲 同一条底
   （`mapEncounter = null` ⇒ 不清点位不计击杀）。扣账那一步必须落盘，否则刷一下页面帖又满了。 */
test("📨 点名叫阵：名单不含领袖与王、递成才扣一封、没打成不扣账也不落盘", () => {
    freshWorld();
    const origSave = globalThis.saveGame;
    const saves = [];
    globalThis.saveGame = (silent) => saves.push(silent);
    try {
        GAME.player.level = 10;
        GAME.chapterIndex = 1;                      /* 第一章＝鼠 */
        GAME.bag = { snack: 0, letter: 2 };
        GAME.mapEncounter = null;
        GAME.chapterProgress = 0;

        const roster = globalThis.calloutRoster().map((e) => e.id);
        assert.ok(roster.includes("rat_normal"), "本章在册的杂兵没上帖");
        assert.ok(!roster.includes("rat_king"), "unique 上了帖：一封帖就能把推章的王请下来");
        assert.ok(!roster.includes("ox_normal"), "别章的对手进了名单");

        GAME.battleActive = false; GAME.busy = false;
        assert.strictEqual(globalThis.startBattleNamed("rat_normal"), "ok", "点名没打成");
        assert.strictEqual(GAME.lastEnemyDef.id, "rat_normal", "开的不是点名的那一位");
        assert.strictEqual(GAME.bag.letter, 1, "递成一封没扣账");
        assert.strictEqual(GAME.mapEncounter, null, "点名叫阵被当成了地图遭遇：那一格会被清掉");
        assert.strictEqual(GAME.chapterProgress, 1, "本章交手场次没抬：「已交手 N 场」那句读数会说谎");
        assert.ok(globalThis.GameLog.entries.some((e) => /📨/.test(e.msg)), "递帖没在日志里留痕");
        assert.strictEqual(saves.length, 1, "扣了账却没落盘：刷新页面那一封又回到手上");

        GAME.battleActive = true;
        globalThis.GameLog.entries.length = 0;
        assert.strictEqual(globalThis.startBattleNamed("rat_normal"), "busy", "打架中还能再递一封");
        assert.strictEqual(GAME.bag.letter, 1, "没打成的那一封被扣了账");
        GAME.battleActive = false;

        assert.strictEqual(globalThis.startBattleNamed("rat_king"), "noPool", "王不在帖上却打成了");
        assert.strictEqual(globalThis.startBattleNamed("nope"), "noPool", "名单外的 id 打成了");
        GAME.bag.letter = 0;
        assert.strictEqual(globalThis.startBattleNamed("rat_normal"), "empty", "身上一封都没有还打得成");
        assert.strictEqual(GAME.bag.letter, 0, "空袋那次起点名把账扣成负数");
        assert.strictEqual(saves.length, 1, "没打成的那三次里有一次把档写了");
    } finally {
        globalThis.saveGame = origSave;
    }
});
test("王座权重按「本章在册领袖」算：辰龙没有公主，砍掉王子就该满档", () => {
    freshWorld();
    const real = globalThis.GameData.normalizeData(REAL_DATA);
    const saved = GAME.data;
    GAME.data = real;
    try {
        const weightOf = (zid) => {
            const pool = real.enemies.filter((e) => e.zodiac === real.enemies.find((x) => x.id === zid + "_king").zodiac);
            const w = globalThis.chapterEnemyWeights(pool, zid);
            return w[pool.findIndex((e) => e.id === zid + "_king")];
        };
        GAME.deadUniques = [];
        assert.strictEqual(weightOf("dragon"), 0.5, "两位领袖都在时，王不该提前冒头");
        GAME.deadUniques = ["dragon_prince"];
        assert.strictEqual(weightOf("dragon"), 100, "辰龙唯一的领袖已倒，王必须满档（旧口径卡在 50）");
        GAME.deadUniques = ["rat_prince"];
        assert.strictEqual(weightOf("rat"), 50, "鼠宫只倒一位，王只该拿半档");
        GAME.deadUniques = ["rat_prince", "rat_princess"];
        assert.strictEqual(weightOf("rat"), 100);
    } finally {
        GAME.data = saved;
        GAME.deadUniques = [];
    }
});
test("startBattleWithEnemy：复仇队列中的敌人加入战斗", () => {
    freshWorld();
    GAME.revengeQueue = ["rat_normal"];
    GAME.deployedCards = [];
    for (let i = 0; i < 15; i++) GAME.deployedCards.push(U.deepClone(GAME.cardMap.c1));
    GAME.unlockedCards = GAME.deployedCards.slice();
    globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies[1]), {});
    assert.strictEqual(GAME.enemies.length, 2); // 鼠王 + 复仇者
    assert.strictEqual(GAME.revengeQueue.length, 0); // 队列已消费
    assert.ok(GAME.enemies.some((e) => e.name === "复仇·普通老鼠"));
});
test("startBattleWithEnemy：地图点名的复仇种子只由对应敌人消费", () => {
    freshWorld();
    GAME.deployedCards = [];
    for (let i = 0; i < 15; i++) GAME.deployedCards.push(U.deepClone(GAME.cardMap.c1));
    GAME.unlockedCards = GAME.deployedCards.slice();
    GAME.revengeQueue = ["rat_normal", "ox_normal"];

    globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "snake_normal")), { revengeId: "ox_normal" });
    const avengers = GAME.enemies.filter((e) => e.revengeForm);
    assert.strictEqual(avengers.length, 1, "点名的复仇者应该恰好来一个");
    assert.strictEqual(avengers[0].name, "复仇·普通黄牛");
    assert.deepStrictEqual(GAME.revengeQueue, ["rat_normal"], "只该消费被点到的那颗种子");

    /* 没在队列里的点名不算数：未标记的怪不该替别人开门 */
    GAME.battleActive = false; GAME.busy = false; // 上一场还开着的话，开局守卫会让这一场根本不起，读到的是旧战场
    globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "snake_normal")), { revengeId: "rat_king" });
    assert.strictEqual(GAME.enemies.filter((e) => e.revengeForm).length, 0, "队列里没有的种子不该被凭空召唤");
    assert.deepStrictEqual(GAME.revengeQueue, ["rat_normal"]);
});
test("🕸️ 诱饵伏击：ambush 票召来本章 3~5 只非 unique 妖物，普通遭遇照旧不成包", () => {
    freshWorld();
    GAME.deployedCards = [];
    for (let i = 0; i < 15; i++) GAME.deployedCards.push(U.deepClone(GAME.cardMap.c1));
    GAME.unlockedCards = GAME.deployedCards.slice();
    GAME.mapEncounter = { zid: "rat" };
    const base = U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_normal"));
    globalThis.startBattleWithEnemy(base, { ambush: true });
    assert.ok(GAME.enemies.length >= 3 && GAME.enemies.length <= 5, `伏击只围了 ${GAME.enemies.length} 只`);
    assert.ok(GAME.enemies.every((e) => String(e.id).split("_")[0] === "rat"), "伏击召来了外界的怪");
    assert.ok(GAME.enemies.every((e) => !e.unique), "unique 进了伏击包");
    assert.ok(GAME.enemies.every((e) => e._ambush && /#ambush\d+$/.test(e._instanceId)), "伏击壳没留标记");
    assert.ok(GAME.enemies.every((e) => e.hp === e.hpMax && e.hp > 0), "伏击壳没按满血重置");

    /* 对照：同一模板不带 ambush 仍走普通成包（1~3 只同种），没被 3~5 只口径带跑 */
    GAME.battleActive = false; GAME.busy = false; GAME.mapEncounter = null;
    const prevRandom = Math.random;
    Math.random = () => 0;
    try { globalThis.startBattleWithEnemy(U.deepClone(base), {}); }
    finally { Math.random = prevRandom; }
    assert.strictEqual(GAME.enemies.length, 1, "普通遭遇被伏击的 3~5 只口径带跑了");
    assert.ok(GAME.enemies.every((e) => !e._ambush), "普通遭遇也打上了伏击标");

    /* 接缝：地图入口 → beginMapBattle → opts。只在 startBattleWithEnemy 那一层量到 3~5 只，
       中间那位把票丢了照样能全绿——围击会悄悄退回单只 */
    GAME.battleActive = false; GAME.busy = false; GAME.mapEncounter = null; GAME.enemies = [];
    const started = globalThis.startBattleOnMap("rat_normal", { zid: "rat", entityId: "trap", ambush: true, x: 0, y: 0 });
    assert.strictEqual(started, true, "地图入口没开战");
    assert.ok(GAME.enemies.length >= 3 && GAME.enemies.length <= 5,
        `ambush 票在 beginMapBattle 丢了：地图入口只召来 ${GAME.enemies.length} 只`);
    assert.ok(GAME.enemies.every((e) => e._ambush), "地图入口召来的不是围击壳");
});

/* ---------------- 🕯 过所活路：「听他说完」 ---------------- */

/* 让路一场是真打的：拉真鼠王（两条技能、200 灵力、fleeThreat 0），随机流钉在 0.5——
   不抽中暴击也不抽中闪避，两条技能的 chance(1 与 0.6) 都抽得中，
   于是"放没放招"只剩 _hearOnly 这一个变量。普攻压到 3 点：这一组要跑满 N 回合，
   玩家到底站不站得够由 scripts/balance-sim.cjs 那把可行性尺另行裁定 */
function hearWorld(rounds) {
    realDataWorld();
    const whites = GAME.cardsAll.filter((c) => c.rarity === "white").slice(0, 15);
    GAME.unlockedCards = whites.map((c) => U.deepClone(c));
    GAME.deployedCards = whites.map((c) => U.deepClone(c));
    GAME.wanderingKing = "rat_king";
    globalThis.GameLog.entries.length = 0;
    mockRandom(() => 0.5);
    globalThis.startBattleWithEnemy(
        U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_king")),
        rounds ? { hearRounds: rounds } : {}
    );
    GAME.enemies.forEach((e) => { e.atk = 3; });
    GAME.player.hp = GAME.player.hpMax;
    GAME.player.mp = 0;
    return GAME.enemies[0];
}
const castsOf = () => globalThis.GameLog.entries.filter((e) => /使用了【/.test(e.msg));
const hitsOf = () => globalThis.GameLog.entries.filter((e) => /攻击你/.test(e.msg)).length;
function hearRelease() {
    unmockRandom();
    GAME.battleActive = false;
    GAME.busy = false;
}

test("🕯 听完那一场他只出普攻：读条画的是普攻，落下的也是普攻", () => {
    try {
        const king = hearWorld(3);
        assert.strictEqual(GAME.hearRounds, 3, "回合账没落进这一场");
        assert.strictEqual(king._hearOnly, true, "过所王没被标记成收招");
        assert.ok(king.skills.length >= 2, "夹具不对：真鼠王该带着两条技能进来");
        const bar = globalThis.peekEnemyIntent(king);
        assert.strictEqual(bar.kind, "attack", `读条画了技能：${bar.name}`);
        assert.strictEqual(bar.name, "普通攻击");
        for (let i = 0; i < 3 && GAME.battleActive; i++) globalThis.enemyTurn();
        assert.strictEqual(castsOf().length, 0, "听完那一场他把招收起来了才对");
        /* 判点必须在 GAME.turn++ 之前：挪到自增之后就少站一回合，出手次数会先露馅 */
        assert.strictEqual(hitsOf(), 3, `他只该出手 3 次（站满 3 个整回合），实际 ${hitsOf()} 次`);
        assert.ok(globalThis.GameLog.entries.some((e) => /侧身让开这条道/.test(e.msg)), "站够回合没走让路结算");
    } finally { hearRelease(); }
});

test("🕯 对照：同一只鼠王、同一条随机流，「踏过去」照旧放技能（上一条不是空转）", () => {
    try {
        const king = hearWorld(0);
        assert.strictEqual(GAME.hearRounds, 0, "没点听完的场次被写进了回合账");
        assert.strictEqual(king._hearOnly, undefined, "普攻闸漏挂到了正常遭遇上");
        assert.strictEqual(globalThis.peekEnemyIntent(king).kind, "skill", "对照组他压根没打算放招，上一条的绿色无意义");
        globalThis.enemyTurn();
        assert.strictEqual(castsOf().length, 1, `对照组这一回合没放招（${castsOf().length}），那"不放招"就量不出来`);
        assert.strictEqual(GAME.battleActive, true, "对照组提前结算了");
    } finally { hearRelease(); }
});

test("🕯 站满 N 回合的结算：清欠账、给补给，经验/击杀/信物/阵亡名册/重开闸一律不碰", () => {
    const origMap = globalThis.GameMap;
    const heard = [];
    const played = [];
    try {
        const king = hearWorld(2);
        globalThis.GameMap = { onBattleResolved: (v, cause) => heard.push([v, cause]) };
        globalThis.StoryEngine = { onBattleStart: () => false, onExileHeard: (zid) => played.push(zid) };
        const before = {
            exp: GAME.player.exp, wins: GAME.stats.wins, kills: GAME.stats.kills,
            losses: GAME.stats.losses, unlocks: GAME.unlockedCards.length, dead: GAME.deadUniques.length
        };
        GAME.player.hp = Math.round(GAME.player.hpMax * 0.1);
        for (let i = 0; i < 2 && GAME.battleActive; i++) globalThis.enemyTurn();
        assert.deepStrictEqual(heard, [[false, "heard"]], "让路没按 (胜利=false, cause=heard) 报给地图");
        assert.strictEqual(hitsOf(), 2, `站 2 个整回合该挨 2 下，实际 ${hitsOf()} 下`);
        assert.strictEqual(GAME.battleActive, false);
        assert.strictEqual(GAME.wanderingKing, null, "欠账结清靠的就是杀掉他那一行，🚩 点位靠重建规则自己消失");
        assert.deepStrictEqual(played, ["rat"], "让路那一幕没接上（zid 从敌人 id 现推）");
        assert.strictEqual(GAME.player.exp, before.exp, "听完不给经验");
        assert.strictEqual(GAME.stats.wins, before.wins, "听完不算打赢");
        assert.strictEqual(GAME.stats.kills, before.kills, "听完不计击杀");
        assert.strictEqual(GAME.stats.losses, before.losses, "听完不是战败，不该挨惩罚");
        assert.strictEqual(GAME.unlockedCards.length, before.unlocks, "听完不发三选一卡牌");
        assert.deepStrictEqual(GAME.deadUniques, [], "听完不许把王记进阵亡名册（图鉴那一格留空的代价写在按钮上）");
        assert.strictEqual(GAME.canRestart, false, "听完不是战败，不该开重开闸");
        assert.ok(GAME.player.hp >= Math.round(GAME.player.hpMax * 0.3), "那份补给没到账");
        assert.ok(GAME.player.mp >= Math.round(GAME.player.mpMax * 0.3), "那份补给没回蓝");
        assert.ok(king.hp > 0 && king.hp === king.hpMax, "听完那一场不该伤到他：他的血一条没掉");
        assert.ok(!globalThis.GameLog.entries.some((e) => /战斗失败/.test(e.msg)), "让路走了战败文案");
    } finally {
        globalThis.GameMap = origMap;
        delete globalThis.StoryEngine;
        hearRelease();
    }
});

test("🕯 没站满就被打倒＝照常战败：惩罚一分不少，欠账留着（下一场还会问）", () => {
    try {
        const king = hearWorld(5);
        king.atk = 99999;
        GAME.player.hp = 1;
        globalThis.enemyTurn();
        assert.ok(!globalThis.GameLog.entries.some((e) => /侧身让开/.test(e.msg)), "半道被打倒却走了让路结算");
        assert.ok(globalThis.GameLog.entries.some((e) => /战斗失败/.test(e.msg)), "没站满就挨打该按普通战败收");
        assert.strictEqual(GAME.canRestart, true, "战败重开闸照常开");
        assert.strictEqual(GAME.wanderingKing, "rat_king", "打输了这笔欠账必须还挂着，否则「听他说完」成了一次性的");
    } finally { hearRelease(); }
});

test("🕯 回合数从剧情卡递进战斗：只补 hearRounds，不丢这张入场券上原有的键", () => {
    freshWorld();
    GAME.lastEnemyDef = null;
    GAME.lastBattleOpts = null;
    assert.strictEqual(globalThis.markHearExile(3), false, "没有入场券就不该记账（点错按钮不能凭空开一场）");
    GAME.lastEnemyDef = { id: "rat_king" };
    GAME.lastBattleOpts = { ambush: true, zid: "rat" };
    assert.strictEqual(globalThis.markHearExile(4), true);
    assert.strictEqual(GAME.lastBattleOpts.hearRounds, 4);
    assert.strictEqual(GAME.lastBattleOpts.ambush, true, "补回合账时把伏击票丢了");
    assert.strictEqual(GAME.lastBattleOpts.zid, "rat");
    assert.strictEqual(globalThis.markHearExile(0), false, "0 回合的活路等于没有");
    assert.strictEqual(globalThis.markHearExile("三条"), false, "非数字不许漏进战斗");

    /* 接缝：main.js 的 GameHooks.startBattle 就是照这两行抄的——入场券是唯一载体 */
    for (let i = 0; i < 15; i++) GAME.deployedCards.push(U.deepClone(GAME.cardMap.c1));
    GAME.battleActive = false; GAME.busy = false;
    GAME.lastBattleOpts = {};
    globalThis.markHearExile(3);
    globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_king")), GAME.lastBattleOpts);
    assert.strictEqual(GAME.hearRounds, 3, "入场券上的回合数没被 startBattleWithEnemy 读走");
    hearRelease();
});

test("drawN：手牌上限生效，弃牌堆可洗回", () => {
    freshWorld();
    GAME.deployedCards = [];
    for (let i = 0; i < 15; i++) GAME.deployedCards.push(U.deepClone(GAME.cardMap.c1));
    GAME.battleDeck = GAME.deployedCards.map((c) => c.id);
    GAME.discardPile = [];
    GAME.handMax = 2;
    GAME.hand = [];
    let drawn = globalThis.drawN(5);
    assert.strictEqual(drawn.length, 2); // 受手牌上限约束
    assert.strictEqual(GAME.battleDeck.length, 13);
    GAME.hand = [];
    GAME.battleDeck = [];
    GAME.discardPile = ["c1", "c1", "c1"];
    drawn = globalThis.drawN(2);
    assert.strictEqual(drawn.length, 2);
    assert.strictEqual(GAME.discardPile.length, 0); // 已洗回牌库
});

/* ---------------- 日志出口：拒绝能跳出日志框，战斗事件不能 ---------------- */
test("toast 是显式 opt-in：拒绝带标记，裸 warning 不带", () => {
    freshWorld();
    globalThis.GameLog.entries.length = 0;
    globalThis.GameLog.push("战斗开始！遭遇 1 个敌人", "warning");
    assert.strictEqual(globalThis.GameLog.entries[0].toast, undefined,
        "裸 warning 不该自动弹——一场战斗十几条 warning，会把真该看见的拒绝淹掉");

    startSimpleBattle();
    GAME.selectedCardIndex = null;
    globalThis.GameLog.entries.length = 0;
    globalThis.useSelectedCard();
    assert.strictEqual(globalThis.GameLog.entries.at(-1).toast, true, "点了没反应的拒绝必须带 toast");

    globalThis.GameLog.entries.length = 0;
    globalThis.addToDeployed("c1");
    assert.strictEqual(globalThis.GameLog.entries.at(-1).toast, true, "未拥有卡被拒也要看得见");
});

/* #log-box 在全屏态压在弹窗遮罩之下，光写日志等于隐形——所以战斗事件绝不能占 toast 层。
   例外只有一条：「部署区不足，已自动补充至 N 张」不在下面名单里——它不是战斗过程事件，
   是引擎在玩家没动手时替他重排了牌库，漏看比多弹一次代价大，裁定带 toast（见下一条用例）。 */
test("战斗事件的 warning 不许抢占 toast 层", () => {
    const fs = require("node:fs");
    const src = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8").split("\n");
    const COMBAT_EVENT = /护盾被打破|反弹了|发动反击|被封进了牌底|燃去 \${|逃走了|战斗开始！|失去了 \$\{expLoss\} 点经验值/;
    const hijacked = src.filter((ln) => COMBAT_EVENT.test(ln) && /toast:\s*true/.test(ln));
    assert.strictEqual(hijacked.length, 0, `战斗事件带了 toast：${hijacked.join(" | ")}`);
    const refusalish = src.filter((ln) => /GameLog\.push\(/.test(ln) && /toast:\s*true/.test(ln));
    assert.ok(refusalish.length >= 8, "拒绝路径的 toast 标记缩水了");
    /* 能弹的只有"你点了但没反应"的拒绝；info 色也可以（撞上锁住的王座），战斗过程事件不行 */
    refusalish.forEach((ln) => assert.ok(/warning|info/.test(ln), `toast 只该给拒绝类：${ln.trim()}`));
});

test("满手开回合：抽牌被 handMax 拦下时说一句理由，不带 toast，也不与「抽了」同拍双打印", () => {
    freshWorld();
    startSimpleBattle();
    GAME.player.level = 1;
    globalThis.updateBattleLimits();
    const card = () => U.deepClone(GAME.cardMap.c1);
    /* 按引擎现值把手填满（上限是等级档 4/5/6/7/8，不在这里写死数字） */
    GAME.hand = Array.from({ length: GAME.handMax }, card);
    GAME.phase = "enemy";
    globalThis.GameLog.entries.length = 0;
    globalThis.enablePlayerTurn();
    const fullLines = globalThis.GameLog.entries.filter((e) => /手牌已满/.test(e.msg));
    assert.strictEqual(fullLines.length, 1, `满手那一拍该恰好说一句「手牌已满」，实际 ${fullLines.length} 句：要么还是默默不发牌，要么同拍双打印`);
    assert.notStrictEqual(fullLines[0].toast, true, "回合开始的抽牌受阻是战斗内事件，不许占 toast 层");
    assert.ok(!globalThis.GameLog.entries.some((e) => /抽了 \d+ 张牌/.test(e.msg)), "满手没抽牌，不该同时再念一句「抽了 N 张牌」");
    /* 手没满、能抽：只念抽牌那行，不念满手 */
    GAME.hand = [card()];
    GAME.phase = "enemy";
    globalThis.GameLog.entries.length = 0;
    globalThis.enablePlayerTurn();
    assert.ok(!globalThis.GameLog.entries.some((e) => /手牌已满/.test(e.msg)), "抽得动牌的那一拍不许念满手");
    assert.ok(globalThis.GameLog.entries.some((e) => /抽了 \d+ 张牌/.test(e.msg)), "抽得动牌时「抽了 N 张牌」这行仍要在");
    /* need 为 0 但不是因为满手（抽牌数被清零、手未满）：两句都不许出现，别把理由赖在满手上 */
    GAME.hand = [card()];
    GAME.drawPerTurn = 0;
    GAME.drawBonusPerTurn = 0;
    GAME.phase = "enemy";
    globalThis.GameLog.entries.length = 0;
    globalThis.enablePlayerTurn();
    assert.strictEqual(GAME.hand.length, 1, "这一拍本来就不该抽牌");
    assert.strictEqual(globalThis.GameLog.entries.filter((e) => /手牌已满|抽了/.test(e.msg)).length, 0,
        "抽牌数为 0 且手未满时，既不该念抽牌也不该把理由说成手牌已满");
});

test("开战自动补足部署区：引擎替玩家动了牌就带 toast，张数读引擎现值", () => {
    freshWorld();
    const clone = (id) => U.deepClone(GAME.cardMap[id]);
    /* 解锁 4 张 → minDeckSizeRequired()=min(15,4)=4，部署区只 1 张：prepareBattleDeck 该自动补到位 */
    GAME.unlockedCards = [clone("c1"), clone("c1"), clone("c2"), clone("c2")];
    GAME.deployedCards = [clone("c1")];
    globalThis.GameLog.entries.length = 0;
    assert.strictEqual(globalThis.prepareBattleDeck(), true, "补足到最低张数后开战不该被拦下");
    const fill = globalThis.GameLog.entries.find((e) => /已自动补充至/.test(e.msg));
    assert.ok(fill, "自动补足发生了却没写这一句：玩家更不知道牌库被动过");
    assert.strictEqual(fill.toast, true, "没动手就被重排牌库这件事只看日志会漏——这一句必须带 toast");
    assert.ok(fill.msg.includes(String(GAME.deployedCards.length)),
        `句里的张数必须等于引擎现算的部署区数量（${GAME.deployedCards.length}），不许第二份写死：${fill && fill.msg}`);
});

/* ---------------- 敌人 AI 条件 ---------------- */
test("evaluateSkillCondition 血量阈值", () => {
    freshWorld();
    const enemy = { hp: 10, hpMax: 100 };
    const player = { hp: 100, hpMax: 100 };
    assert.strictEqual(globalThis.evaluateSkillCondition(enemy, player, { condition: "hpbelow20" }), true);
    assert.strictEqual(globalThis.evaluateSkillCondition(enemy, player, { condition: "hpbelow50" }), true);
    assert.strictEqual(globalThis.evaluateSkillCondition({ hp: 60, hpMax: 100 }, player, { condition: "hpbelow50" }), false);
    assert.strictEqual(globalThis.evaluateSkillCondition(enemy, player, { condition: "always" }), true);
});

/* 未识别的 condition 会被兜底成 always —— 羊公主曾经就是这么写废的，这里钉死数据契约 */
test("data.json 里的 condition 必须是战斗层认识的分支", () => {
    const data = require(path.join(__dirname, "../data.json"));
    const KNOWN = ["always", "playerhighhp", "hpbelow50", "hpbelow30", "hpbelow20", "hpbelow10", "lowhp", "phase_start"];
    const used = new Set();
    data.enemies.forEach((e) => (e.skills || []).forEach((s) => {
        if (s.condition) used.add(String(s.condition).toLowerCase());
    }));
    used.forEach((c) => assert.ok(KNOWN.includes(c), `战斗层不认识条件 "${c}"，会被静默当成 always`));
});

test("分身戏法：偷走手牌一张，且本场战斗再也抽不回来", () => {
    freshWorld();
    const B = globalThis;
    GAME.banishedCards = [];
    GAME.deployedCards = GAME.cardsAll.slice();
    assert.ok(B.prepareBattleDeck(), "牌库没准备好");
    GAME.hand = [U.deepClone(GAME.cardMap.c1)];
    GAME.selectedCardIndex = 0;
    const enemy = { id: "monkey_princess", name: "猴公主", hp: 100, hpMax: 100, statuses: {} };

    B.handleEnemyEffect(enemy, { clones: 2, stealCard: true }, "spawn_clones_and_steal_card");

    assert.strictEqual(GAME.hand.length, 0, "手牌没被偷走");
    assert.strictEqual(GAME.selectedCardIndex, null, "选中标记没有随手牌清空");
    assert.deepStrictEqual(GAME.banishedCards, ["c1"]);

    /* 牌库与弃牌堆都抽空时，drawN 会从部署区重建——被偷的卡不能借此复活 */
    GAME.battleDeck = [];
    GAME.discardPile = [];
    const drawn = B.drawN(4);
    assert.ok(drawn.length > 0, "重建牌库后应该还能抽到牌");
    assert.ok(!drawn.some((c) => c.id === "c1"), "被偷走的卡又回到战斗里了");
    assert.ok(drawn.some((c) => c.id === "c2"), "没被偷的卡不该一起消失");
});

test("羊魅：魅惑玩家的同时自身获得 3 回合免疫", () => {
    freshWorld();
    const enemy = { id: "sheep_princess", name: "羊公主", hp: 100, hpMax: 100, statuses: {} };
    GAME.player.statuses = {};
    const skill = { effect: "charm_and_self_immunity", dur: 2, immunityTurns: 3 };
    globalThis.handleEnemyEffect(enemy, skill, String(skill.effect).toLowerCase());

    assert.ok(GAME.player.statuses.charm, "玩家没有被魅惑");
    assert.strictEqual(GAME.player.statuses.charm.dur, 2);
    assert.ok(enemy.statuses.immune, "羊公主自己没有获得免疫");
    assert.strictEqual(enemy.statuses.immune.dur, 3);

    /* 免疫窗口内挂不上中毒，窗口过后恢复正常 */
    globalThis.applyStatus(enemy, "poison", 5, {});
    assert.ok(!enemy.statuses.poison, "免疫期间仍被挂上负面状态");
    delete enemy.statuses.immune;
    globalThis.applyStatus(enemy, "poison", 5, {});
    assert.ok(enemy.statuses.poison, "免疫结束后应该能正常上毒");
});

/* ---------------- 召唤物：归属标记 / 上限 / 奖励排除 ---------------- */
function summonTemplate(over) {
    return Object.assign({
        id: "rat_captain", name: "鼠队长", hpMax: 60, atk: 8, def: 0, res: 0, crit: 0, dodge: 0,
        mpMax: 10, expReward: 99, fleeThreat: 0.8, skills: [], unique: false
    }, over || {});
}

test("召唤物带归属标记：击杀不给经验、不掉卡、不计生涯击杀", () => {
    freshWorld();
    GAME.data.enemies.push(summonTemplate());
    GAME.battleActive = true; GAME.phase = "player";
    const lord = { id: "rat_prince", name: "鼠王子", hp: 100, hpMax: 100, statuses: {}, skills: [] };
    GAME.enemies = [lord];
    globalThis.summonUnits(lord, { summon: "rat_captain", summonCount: 2 });

    const minion = GAME.enemies.find((e) => e.id === "rat_captain");
    assert.ok(minion, "没有召出鼠队长");
    assert.strictEqual(minion._summonedBy, "rat_prince", "召唤物缺归属键");
    assert.strictEqual(minion._summonId, "rat_prince", "召唤物缺召唤者 id（图鉴/卡面要靠它）");
    assert.strictEqual(globalThis.isSummonUnit(minion), true);
    assert.strictEqual(globalThis.isSummonUnit(lord), false, "本体不该被当成召唤物");

    const exp0 = GAME.player.exp, lv0 = GAME.player.level;
    const kills0 = GAME.stats.kills, unlocked0 = GAME.unlockedCards.length;
    mockRandom(() => 0);   /* 队长档 25% 掉落：随机数压到 0，若计入就必掉卡 */
    try {
        minion.hp = 0;
        globalThis.handleEnemyDefeat(GAME.enemies.indexOf(minion));
    } finally { unmockRandom(); }
    assert.strictEqual(GAME.player.exp, exp0, "召唤物给了经验");
    assert.strictEqual(GAME.player.level, lv0, "召唤物让人升级了");
    assert.strictEqual(GAME.stats.kills, kills0, "召唤物计进了生涯击杀");
    assert.strictEqual(GAME.unlockedCards.length, unlocked0, "召唤物掉卡了");
    assert.ok(lord.hp > 0 && GAME.enemies.length === 2, "只该移除死掉的那只召唤物，另一只与本体仍在场");
});

test("分身顶着 _king 的 id：不该进阵亡名册，也不该冒充王战结算", () => {
    freshWorld();
    GAME.battleActive = true; GAME.phase = "player";
    const king = { id: "monkey_king", name: "美猴王", hp: 500, hpMax: 500, statuses: {}, unique: true, skills: [] };
    GAME.enemies = [king];
    globalThis.spawnClones(king, 2);
    const clone = GAME.enemies.find((e) => e._summonedBy === "monkey_king");
    assert.ok(clone, "分身没有被召出");
    assert.ok(clone.id.includes("_king"), "分身应沿用本体 id");

    clone.hp = 0;
    globalThis.handleEnemyDefeat(GAME.enemies.indexOf(clone));
    assert.ok(!GAME.deadUniques.includes("monkey_king"), "杀分身被记成美猴王陨落（会提前解除王座结界）");
    assert.ok(GAME.enemies.includes(king), "本体不该一起消失");

    king.hp = 0;
    globalThis.handleEnemyDefeat(GAME.enemies.indexOf(king));
    assert.ok(GAME.deadUniques.includes("monkey_king"), "杀死本体才该记入阵亡名册");
});

test("召唤上限：同一召唤者同时 3 只、本局累计 6 只，封顶后召技不进 AI 候选", () => {
    freshWorld();
    GAME.data.enemies.push(summonTemplate({ id: "dog_captain", name: "狗队长", hpMax: 100 }));
    GAME.battleActive = true; GAME.phase = "enemy";
    const skill = { name: "群狗冲锋", effect: "summon", summon: "dog_captain", summonCount: 3, mpCost: 30 };
    const king = { id: "dog_king", name: "狗王", hp: 900, hpMax: 900, mp: 999, mpMax: 999, statuses: {}, skills: [skill] };
    king._skillCd = [0];
    GAME.enemies = [king];

    globalThis.summonUnits(king, skill);
    assert.strictEqual(globalThis.aliveSummonsOf(king), 3, "第一波应恰召 3 只");
    globalThis.summonUnits(king, skill);
    assert.strictEqual(globalThis.aliveSummonsOf(king), 3, "场上已满 3 只还继续召");

    mockRandom(() => 0.5);
    try {
        assert.strictEqual(globalThis.chooseEnemySkill(king), null, "封顶后仍把召技选进候选");
    } finally { unmockRandom(); }

    /* 杀光这波 → 还能再召，但本局累计封顶 6 只 */
    GAME.enemies = [king];
    globalThis.summonUnits(king, skill);
    globalThis.summonUnits(king, skill);
    assert.strictEqual(king._summonTotal, 6, "累计召唤数不对");
    GAME.enemies = [king];
    globalThis.summonUnits(king, skill);
    assert.strictEqual(GAME.enemies.length, 1, "累计封顶后仍召出新单位");
});

test("召唤物死战：不会逃进复仇队列", () => {
    freshWorld();
    GAME.data.enemies.push(summonTemplate());
    GAME.battleActive = true; GAME.phase = "enemy";
    const lord = { id: "rat_prince", name: "鼠王子", hp: 100, hpMax: 100, statuses: {}, skills: [] };
    const minion = Object.assign(summonTemplate(), { hp: 1, _summonedBy: "rat_prince", _summonId: "rat_prince", statuses: {} });
    GAME.enemies = [lord, minion];
    mockRandom(() => 0);
    try {
        assert.strictEqual(globalThis.tryEnemyFlee(minion), false, "召唤物逃走了");
    } finally { unmockRandom(); }
    assert.ok(GAME.enemies.includes(minion), "召唤物被逃掉了");
    assert.strictEqual(GAME.revengeQueue.length, 0, "召唤物进了复仇队列");
    /* 对照：原生残敌照旧会逃 */
    const wild = Object.assign(summonTemplate(), { hp: 1, statuses: {} });
    GAME.enemies = [wild];
    mockRandom(() => 0);
    try {
        assert.strictEqual(globalThis.tryEnemyFlee(wild), true, "原生残敌不该失去逃跑行为");
    } finally { unmockRandom(); }
});

test("召唤类强化：援军继承召唤者 25% 攻击并获得 15% 额外生命", () => {
    freshWorld();
    GAME.data.enemies.push(summonTemplate({ id: "buff_captain", name: "强化队长", hpMax: 100, atk: 40 }));
    GAME.battleActive = true; GAME.phase = "player";
    const lord = { id: "buff_lord", name: "召主", hp: 1000, hpMax: 1000, atk: 200, statuses: {}, skills: [] };
    GAME.enemies = [lord];
    globalThis.summonUnits(lord, { summon: "buff_captain", summonCount: 1 });
    const unit = GAME.enemies.find((e) => e.id === "buff_captain");
    assert.ok(unit, "没有召出援军");
    /* 期望值写字面量：从常数现推等于让测试跟着常数一起改，改坏 25%/15% 也照样绿 */
    assert.strictEqual(unit.atk, 90, "援军没有继承召唤者 25% 攻击");
    assert.strictEqual(unit.hpMax, 115, "援军没有获得 15% 额外生命");
    assert.strictEqual(unit.hp, unit.hpMax, "援军不是满血落地");
});

test("召唤类强化：分身生命与灵力提高到本体的 35%", () => {
    freshWorld();
    GAME.battleActive = true; GAME.phase = "player";
    const king = {
        id: "monkey_king", name: "美猴王", hp: 1000, hpMax: 1000, mp: 100, mpMax: 100,
        atk: 200, expReward: 500, statuses: {}, unique: true, skills: []
    };
    GAME.enemies = [king];
    globalThis.spawnClones(king, 1);
    const clone = GAME.enemies.find((e) => e._summonedBy === "monkey_king");
    assert.ok(clone, "分身没有被召出");
    /* 同上：35% 必须是钉死的读数，不是把常数抄回来对照自己 */
    assert.strictEqual(clone.hpMax, 350, "分身生命不是本体的 35%");
    assert.strictEqual(clone.mp, 35, "分身灵力不是本体的 35%");
    assert.strictEqual(clone.hp, clone.hpMax, "分身不是满血落地");
});

test("羊妖不再只会回血：自愈有概率与冷却，掷空就改走普攻", () => {
    const sheep = (REAL_DATA.enemies || []).find((e) => e.id === "sheep_demon");
    assert.ok(sheep, "data.json 里没有普通羊妖");
    const regen = (sheep.skills || []).find((s) => String(s.effect || "").includes("regen"));
    assert.ok(regen, "羊妖没有自愈技");
    assert.ok(Number(regen.chance) < 1, "自愈必中：唯一候选会把普攻整场顶掉");
    assert.ok(Number(regen.cooldown) >= 2, "自愈没有冷却：仍会每回合空转");
    freshWorld();
    const demon = globalThis.GameData.normalizeEnemies([U.deepClone(sheep)])[0];
    demon.hp = demon.hpMax; demon.mp = demon.mpMax; demon.statuses = {}; demon._skillCd = [0];
    GAME.enemies = [demon];
    mockRandom(() => 0.99);
    try {
        assert.strictEqual(globalThis.chooseEnemySkill(demon), null, "自愈掷空后没改走普攻");
    } finally { unmockRandom(); }
});

test("召唤类强化：召技出手也带一段伤害，召主不再白摆架势", () => {
    const summonSkills = (REAL_DATA.enemies || []).flatMap((e) => (e.skills || [])
        .filter((s) => {
            const f = String(s.effect || "").toLowerCase();
            return f.includes("summon") || f.includes("spawn");
        })
        .map((s) => ({ id: e.id, name: s.name, s })));
    assert.ok(summonSkills.length >= 6, `召技表只剩 ${summonSkills.length} 条，这把尺子失效`);
    const idle = summonSkills.filter((x) => !(Number(x.s.damagePercent) > 0
        || Number(x.s.damagePercentMin) > 0 || Number(x.s.damagePercentEach) > 0));
    assert.deepStrictEqual(idle.map((x) => `${x.id}/${x.name}`), [], "这些召技只摆架势、不打人");
});


/* ---------------- 手牌流钩子：抽 / 捞 / 封 / 多出牌 ---------------- */
function deckFixture(ids) {
    GAME.deployedCards = [];
    GAME.battleDeck = ids.slice();
    GAME.discardPile = [];
    GAME.banishedCards = [];
    GAME.hand = [];
    GAME.handMax = 4;
}
test("drawCardsToHand：牌真的进手牌，且撞到手牌上限就停止", () => {
    freshWorld();
    deckFixture(["c1", "c1", "c1", "c1", "c1"]);
    assert.strictEqual(globalThis.drawCardsToHand(2), 2);
    assert.strictEqual(GAME.hand.length, 2);
    GAME.hand = [U.deepClone(GAME.cardMap.c1), U.deepClone(GAME.cardMap.c1),
        U.deepClone(GAME.cardMap.c1), U.deepClone(GAME.cardMap.c1)];
    assert.strictEqual(globalThis.drawCardsToHand(3), 0, "满手牌还塞得进牌，等于绕过 handMax");
    assert.strictEqual(GAME.hand.length, 4);
});
test("recoverFromDiscard：捞最早弃的那张，而且永不捞回刚打出的自己", () => {
    freshWorld();
    deckFixture([]);
    GAME.discardPile = ["c2", "c1", "c1"];
    assert.strictEqual(globalThis.recoverFromDiscard(1, "c1"), 1);
    assert.strictEqual(GAME.hand[0].id, "c2", "捞回来的不是最早弃的那张");
    assert.strictEqual(GAME.discardPile.length, 2);
    /* 弃牌堆里只剩刚打出的这张：必须原地不动，否则 2 费的回炉能无限捞自己 */
    GAME.hand = [];
    GAME.discardPile = ["c1"];
    assert.strictEqual(globalThis.recoverFromDiscard(1, "c1"), 0);
    assert.deepStrictEqual(GAME.discardPile, ["c1"], "捞不到也不该把牌从弃牌堆里吞掉");
    /* 被封过/被偷过的牌不能借尸还魂 */
    GAME.hand = [];
    GAME.banishedCards = ["c1"];
    GAME.discardPile = ["c1", "c2"];
    assert.strictEqual(globalThis.recoverFromDiscard(1, "c1"), 1);
    assert.strictEqual(GAME.hand[0].id, "c2", "被封的牌又回到了手牌");
});
test("banishFromDeck：封掉的牌从牌库与弃牌堆一起消失，之后再也抽不到", () => {
    freshWorld();
    deckFixture(["c1", "c2", "c1"]);
    GAME.discardPile = ["c1"];
    mockRandom(() => 0);
    let sealed;
    try { sealed = globalThis.banishFromDeck(1); } finally { unmockRandom(); }
    assert.strictEqual(sealed, 1);
    assert.deepStrictEqual(GAME.banishedCards, ["c1"]);
    assert.strictEqual(GAME.battleDeck.length + GAME.discardPile.length, 3, "封牌没把它从池子里拿走");
    GAME.battleDeck = [];
    assert.strictEqual(globalThis.drawN(3).length, 0, "封出去的牌又被洗回来了");
});
test("playLimit：临时出牌额度只买当回合，玩家回合一开始就归零", () => {
    freshWorld();
    GAME.playCardsLimit = 3;
    GAME.extraPlaysThisTurn = 0;
    assert.strictEqual(globalThis.playLimit(), 3);
    globalThis.addExtraPlays(1);
    assert.strictEqual(globalThis.playLimit(), 4);
    GAME.battleActive = true;
    GAME.phase = "enemy";
    deckFixture([]);
    globalThis.enablePlayerTurn();
    assert.strictEqual(GAME.extraPlaysThisTurn, 0, "一次卡买整场出牌额度");
});
test("drawBonusPerTurn：封牌换抽的每回合加成叠在等级抽牌数上", () => {
    freshWorld();
    GAME.battleActive = true;
    GAME.phase = "enemy";
    deckFixture(["c1", "c1", "c1", "c1", "c1", "c1"]);
    GAME.drawPerTurn = 1;
    GAME.handMax = 8;
    globalThis.enablePlayerTurn();
    assert.strictEqual(GAME.hand.length, 1, "基础抽牌数变了");
    GAME.phase = "enemy";
    GAME.drawBonusPerTurn = 2;
    globalThis.enablePlayerTurn();
    assert.strictEqual(GAME.hand.length, 4, "加成没叠进回合抽牌（1+2 应为 3 张，含已有 1 张）");
});

/* ---------------- 0 费换手三张（翻篇 / 另起炉灶 / 时来运转） ---------------- */
function realHandCard(id) {
    if (!GAME.cardMap[id]) GAME.cardMap[id] = realCard(id);
    return U.deepClone(GAME.cardMap[id]);
}
function handFlowWorld() {
    freshWorld();
    GAME.battleActive = true;
    GAME.phase = "player";
    GAME.turn = 1;
    GAME.busy = false;
    GAME.playedThisTurn = 0;
    GAME.playCardsLimit = 3;
    GAME.enemies = [{ id: "dummy", name: "木桩", hp: 9999, hpMax: 9999, atk: 0, def: 0, crit: 0, dodge: 0, statuses: {}, _skillCd: [], skills: [] }];
    globalThis.GameLog.entries.length = 0;
}
test("📄 翻篇救死手：MP 见底、满手全是放不出的牌时，0 费把整手换掉", () => {
    handFlowWorld();
    GAME.handMax = 4;
    GAME.player.mp = 0;
    GAME.battleDeck = ["c1", "c1", "c1", "c1"];
    GAME.discardPile = [];
    GAME.hand = [realHandCard("turn_page"), realHandCard("sovereign_aim"), realHandCard("sovereign_aim"), realHandCard("sovereign_aim")];
    /* 先钉住场景本身：手上这三张高费卡在 MP0 确实打不出去，下面换手才有意义 */
    GAME.selectedCardIndex = 1;
    globalThis.useSelectedCard(0);
    assert.strictEqual(GAME.playedThisTurn, 0, "MP0 时高费卡不该能出");
    assert.strictEqual(GAME.hand.length, 4, "被拒的高费卡不该离手");
    /* 翻篇：0 费打出，弃掉其余三张，抽回等量三张 */
    GAME.selectedCardIndex = 0;
    globalThis.useSelectedCard(0);
    assert.strictEqual(GAME.playedThisTurn, 1, "翻篇本身要算一次出牌");
    assert.strictEqual(GAME.hand.length, 3, "换回的手牌数应与弃掉的数量相等（满手时不能只抽 1 张）");
    assert.ok(GAME.hand.every((c) => c.id === "c1"), "抽到的不是牌库里的新牌");
    assert.ok(!GAME.hand.some((c) => c.id === "sovereign_aim"), "刚弃的死牌被洗回来当场重抽了");
    assert.strictEqual(GAME.discardPile.filter((id) => id === "sovereign_aim").length, 3, "旧手牌没有进弃牌堆");
    assert.ok(GAME.banishedCards.includes("turn_page"), "白卡翻篇没有封底：可重复换手会盖过紫卡");
    assert.ok(!GAME.discardPile.includes("turn_page"), "封底的翻篇还留在弃牌堆");
});
test("📄 翻篇：封底后不占抽牌位，也不会随洗牌回来", () => {
    handFlowWorld();
    GAME.handMax = 4;
    GAME.player.mp = 0;
    GAME.battleDeck = [];
    GAME.discardPile = ["c1", "c1"];
    GAME.hand = [realHandCard("turn_page"), realHandCard("c2"), realHandCard("c2")];
    GAME.selectedCardIndex = 0;
    /* 钉死洗牌顺序：旧手牌若先回弃牌堆，n=2 时必然抽到一张 c2，这条用例就不看运气 */
    mockRandom(() => 0);
    try { globalThis.useSelectedCard(0); } finally { unmockRandom(); }
    assert.strictEqual(GAME.hand.length, 2);
    assert.ok(GAME.hand.every((c) => c.id === "c1"), "牌库见底时没从弃牌堆补牌（或把刚弃的旧手牌洗了回来）");
    assert.ok(!GAME.hand.some((c) => c.id === "turn_page"), "一次性卡封底后又被抽了回来");
    assert.ok(GAME.banishedCards.includes("turn_page"), "翻篇没有封进牌底");
    assert.ok(!GAME.discardPile.includes("turn_page"), "封底的牌还留在弃牌堆");
    assert.ok(!GAME.battleDeck.includes("turn_page"), "封底的牌还留在牌库");
});
test("📄 翻篇：牌库只剩半截时续洗弃牌堆，仍抽回等量", () => {
    handFlowWorld();
    GAME.handMax = 4;
    GAME.player.mp = 0;
    GAME.battleDeck = ["c1"];
    GAME.discardPile = ["c1", "c1"];
    GAME.hand = [realHandCard("turn_page"), realHandCard("c2"), realHandCard("c2")];
    GAME.selectedCardIndex = 0;
    mockRandom(() => 0);
    try { globalThis.useSelectedCard(0); } finally { unmockRandom(); }
    assert.strictEqual(GAME.hand.length, 2, "牌库只剩 1 张就停手了：弃牌堆没有续上");
    assert.ok(GAME.hand.every((c) => c.id === "c1"), "续抽补进来的不是弃牌堆的牌");
});
test("📄 翻篇：手里只剩它自己时打不出去，也不占出牌额度", () => {
    handFlowWorld();
    GAME.handMax = 4;
    GAME.battleDeck = ["c1"];
    GAME.discardPile = [];
    GAME.hand = [realHandCard("turn_page")];
    GAME.selectedCardIndex = 0;
    globalThis.useSelectedCard(0);
    assert.strictEqual(GAME.hand.length, 1, "空转的翻篇不该离手");
    assert.strictEqual(GAME.hand[0].id, "turn_page");
    assert.strictEqual(GAME.playedThisTurn, 0, "空转的翻篇占了一次出牌额度");
    assert.strictEqual(GAME.discardPile.length, 0, "空转的翻篇进了弃牌堆");
    assert.ok(/没有别的牌可翻/.test(globalThis.GameLog.entries.at(-1).msg), "拒绝理由没说出来");
});
test("♻️ 另起炉灶：弃牌堆先洗回牌库、抽满上限，打出后连同名副本一起封底", () => {
    handFlowWorld();
    GAME.handMax = 4;
    GAME.player.mp = 0;
    /* 牌库 5 张比手牌上限还多：不先把弃牌堆并进来洗，抽满只会摸到牌库那 5 张，弃牌堆的 c2 永远进不了手 */
    GAME.battleDeck = ["fresh_start", "c1", "c1", "c1", "c1", "c1"];
    GAME.discardPile = ["fresh_start", "c2"];
    /* 手上再放一份同名副本：封的是 id，不是「刚打出的那一份」 */
    GAME.hand = [realHandCard("fresh_start"), realHandCard("fresh_start"), realHandCard("c2")];
    GAME.selectedCardIndex = 0;
    mockRandom(() => 0);
    try { globalThis.useSelectedCard(0); } finally { unmockRandom(); }
    assert.ok(GAME.banishedCards.includes("fresh_start"), "一次性卡没有封进牌底");
    assert.ok(!GAME.battleDeck.includes("fresh_start"), "牌库里的同名副本还留着一张");
    assert.ok(!GAME.discardPile.includes("fresh_start"), "弃牌堆里的同名副本还留着一张");
    assert.ok(!GAME.hand.some((c) => c.id === "fresh_start"), "手上的同名副本没有被一并封掉");
    assert.strictEqual(GAME.hand.length, 4, "没有抽满手牌上限（封底发生在换手之后）");
    assert.ok(GAME.hand.some((c) => c.id === "c2"), "弃牌堆没有先并进牌库洗匀：抽满只摸到牌库里的牌");
    assert.strictEqual(GAME.discardPile.filter((id) => id === "c2").length, 1, "旧手牌没有进弃牌堆");
});
test("🔁 时来运转：换等量手牌 + 回 20% 最大 MP，打出后封底", () => {
    handFlowWorld();
    GAME.handMax = 4;
    GAME.player.mpMax = 100;
    GAME.player.mp = 10;
    GAME.battleDeck = ["c1", "c1", "c1", "c1"];
    GAME.discardPile = [];
    GAME.hand = [realHandCard("turn_of_fortune"), realHandCard("c2"), realHandCard("c2")];
    GAME.selectedCardIndex = 0;
    globalThis.useSelectedCard(0);
    assert.strictEqual(GAME.player.mp, 30, "20% 最大 MP 没到账");
    assert.strictEqual(GAME.hand.length, 2, "换回的手牌不等量");
    assert.ok(GAME.hand.every((c) => c.id === "c1"));
    assert.ok(!GAME.hand.some((c) => c.id === "turn_of_fortune"), "一次性卡又被抽了回来");
    assert.ok(GAME.banishedCards.includes("turn_of_fortune"), "一次性卡没有封进牌底");
    assert.strictEqual(GAME.discardPile.filter((id) => id === "c2").length, 2, "旧手牌没有进弃牌堆");
});
test("🃏 换手三张的静态护栏：0 费自指、解锁档位、流派归类与一次性标记", () => {
    const spec = [
        { id: "turn_page", rarity: "white", level: 3, refresh: "equal", exhaust: true },
        { id: "fresh_start", rarity: "blue", level: 8, refresh: "full", exhaust: true },
        { id: "turn_of_fortune", rarity: "purple", level: 10, refresh: "equal", exhaust: true }
    ];
    const raw = new Map(REAL_DATA.cards.map((c) => [c.id, c]));
    const norm = new Map(globalThis.GameData.normalizeData(JSON.parse(JSON.stringify(REAL_DATA))).cards.map((c) => [c.id, c]));
    spec.forEach((s) => {
        const c = raw.get(s.id);
        assert.ok(c, `真卡池里没有 ${s.id}`);
        assert.strictEqual(c.mpCost, 0, `${s.id} 不是 0 费：MP 见底时它自己也放不出来，这一族就失去意义`);
        assert.strictEqual(c.type, "skill", `${s.id} 不是技能卡`);
        assert.strictEqual(c.targetType, "self", `${s.id} 没写明以自己为目标`);
        assert.strictEqual(c.rarity, s.rarity, `${s.id} 的稀有度档位变了`);
        assert.strictEqual(c.refreshHand, s.refresh, `${s.id} 的换手模式不对`);
        assert.strictEqual(!!c.exhaustSelf, s.exhaust, `${s.id} 的一次性标记不对`);
        assert.strictEqual(globalThis.GameData.cardSchool(norm.get(s.id)), "hand", `${s.id} 没被归进手牌流`);
        const lv = REAL_DATA.levels.find((l) => (l.unlocks || []).includes(s.id));
        const lvNum = lv ? Number(lv.level !== undefined ? lv.level : lv.lvl) : null;
        assert.ok(lv && lvNum === s.level, `${s.id} 应挂在 Lv.${s.level}，实际 ${lv ? lvNum : "没有"}`);
    });
    assert.strictEqual(raw.get("fresh_start").shuffleDiscardFirst, true, "另起炉灶的卖点是把弃牌堆洗回来");
});

/* ---------------- 反大招流钩子：抽蓝 / 拖冷却 ---------------- */
test("drainEnemyMp + addEnemySkillCd：两道闸都能把技能踢出候选", () => {
    freshWorld();
    GAME.battleActive = true;
    const foe = {
        id: "rat_king", name: "鼠王", hp: 100, hpMax: 100, atk: 10, def: 0, crit: 0, dodge: 0,
        mp: 100, mpMax: 100, statuses: {},
        skills: [{ name: "巨力撕咬", mpCost: 60, damagePercent: 300 }, { name: "啃咬", mpCost: 0, damagePercent: 120 }],
        _skillCd: [0, 0]
    };
    GAME.enemies = [foe];
    assert.strictEqual(globalThis.drainEnemyMp(foe, 0.4), 40);
    assert.strictEqual(foe.mp, 60);
    assert.strictEqual(globalThis.addEnemySkillCd(foe, 2), 2, "冷却没写到每一个技能上");
    assert.deepStrictEqual(foe._skillCd, [2, 2]);
    mockRandom(() => 0);
    try {
        assert.strictEqual(globalThis.chooseEnemySkill(foe), null, "全部技能冷却中却还是放出了招");
    } finally { unmockRandom(); }
    foe._skillCd = [0, 0];
    globalThis.drainEnemyMp(foe, 1);
    assert.strictEqual(foe.mp, 0);
    mockRandom(() => 0);
    let picked;
    try { picked = globalThis.chooseEnemySkill(foe); } finally { unmockRandom(); }
    assert.strictEqual(picked && picked.name, "啃咬", "蓝被抽干后它依然放得出 60 费大招");
    assert.strictEqual(globalThis.drainEnemyMp({ mp: 10, mpMax: 0 }, 1), 0, "没有蓝条的杂兵不该被抽成负数");
});

/* ---------------- 燃命：自残代价不能把自己点死 ---------------- */
test("hpCostPercent：先扣血再结算，并且至少留 1 点生命", () => {
    freshWorld();
    startSimpleBattle();
    GAME.hand = [];
    GAME.player.hp = 200;
    GAME.player.hpMax = 200;
    const burn = { id: "burn_test", name: "燃命", type: "attack", targetType: "single", rarity: "orange",
        desc: "消耗生命造成真实伤害", percent: 400, hpCostPercent: 0.25, trueDamage: true, mpCost: 0 };
    globalThis.executeCard(burn, [0]);
    assert.strictEqual(GAME.player.hp, 150, "25% 最大生命应扣 50");
    GAME.player.hp = 10;
    globalThis.executeCard(burn, [0]);
    assert.ok(GAME.player.hp >= 1, "自残把玩家打死了");
});

/* ---------------- 敌人技能数据契约（新增杂兵技的护栏） ---------------- */
const REAL_DATA = require(path.join(__dirname, "../data.json"));
test("带永久庇护的首领技能必须写明 permRarity：不然就是一条没有上限的挂机线", () => {
    const bad = [];
    REAL_DATA.enemies.forEach((e) => (e.skills || []).forEach((s) => {
        if (!String(s.effect || "").includes("cleanse_player_and_permanent")) return;
        if (!globalThis.PERM_BANDS[s.permRarity]) bad.push(`${e.id}/${s.name} 没写 permRarity（或写了档位表里没有的档）`);
    }));
    assert.deepEqual(bad, [], "永久庇护没有档可封顶：\n" + bad.join("\n"));
});

test("每一只敌人都至少有一个技能", () => {
    const bare = REAL_DATA.enemies.filter((e) => !(e.skills || []).length).map((e) => e.id);
    assert.deepStrictEqual(bare, [], "这些敌人还是纯普攻木桩：" + bare.join(", "));
});
test("mp 为 0 的杂兵只能带 0 费技能：mpMax 取自 mp，高费技是永远放不出的死数据", () => {
    const bad = [];
    const noDamage = [];
    REAL_DATA.enemies.forEach((e) => {
        if (Number(e.mp || 0) > 0) return;
        (e.skills || []).forEach((s) => {
            if (Number(s.mpCost || 0) > 0) bad.push(e.id + "/" + s.name);
            const deals = s.damagePercent || s.damagePercentEach || s.damagePercentMin || s.damagePercentMax;
            /* 0 费又没效果的技能会被「施法」替掉普攻，等于白送一回合 */
            if (!s.effect && !deals) noDamage.push(e.id + "/" + s.name);
        });
    });
    assert.deepStrictEqual(bad, [], "这些技能永远放不出来：" + bad.join(", "));
    assert.deepStrictEqual(noDamage, [], "这些 0 费技能会让敌人放弃普攻：" + noDamage.join(", "));
});
test("Boss 技能冷却按阶位分层：王 4、王子/公主 3、其余 2（冷却是唯一的 Boss 节奏旋钮）", () => {
    const B = globalThis.GameBattle;
    assert.strictEqual(typeof B.baseSkillCooldown, "function", "baseSkillCooldown 未导出");
    [["rat_king", 4], ["dragon_king", 4], ["tiger_prince", 3], ["dog_princess", 3],
     ["rat_captain", 2], ["ox_demon", 2], ["horse_normal", 2]].forEach(([id, want]) => {
        assert.strictEqual(B.baseSkillCooldown({ id }), want, `${id} 的阶位冷却基准应为 ${want}`);
    });
    const bad = [];
    REAL_DATA.enemies.forEach((e) => (e.skills || []).forEach((s) => {
        if (!Number(s.mpCost || 0)) return;   /* 0 费被动自己写 cooldown，不吃阶位基准 */
        const tier = B.baseSkillCooldown(e);
        const eff = Number(s.cooldown) > 0 ? Number(s.cooldown) : tier;
        if (tier >= 3 && eff < 3) bad.push(`${e.id}/${s.name}：Boss 主动技冷却 ${eff} < 3`);
        if (eff < tier - 1) bad.push(`${e.id}/${s.name}：冷却 ${eff} 低于阶位基准 ${tier} 一档以上`);
    }));
    assert.deepStrictEqual(bad, [], "阶位冷却分层被打破：\n" + bad.join("\n"));
});
test("0 费伤害技必须带冷却，否则每回合稳定替掉普攻", () => {
    const bad = [];
    REAL_DATA.enemies.forEach((e) => (e.skills || []).forEach((s) => {
        const deals = s.damagePercent || s.damagePercentEach || s.damagePercentMin || s.damagePercentMax || s.hits;
        if (!Number(s.mpCost || 0) && deals && !s.effect && !Number(s.cooldown)) bad.push(e.id + "/" + s.name);
    }));
    assert.deepStrictEqual(bad, [], "缺 cooldown 的 0 费输出技：" + bad.join(", "));
});
test("兔王不再只有一招可读；新杂兵技都带概率门槛", () => {
    const king = REAL_DATA.enemies.find((e) => e.id === "rabbit_king");
    assert.ok((king.skills || []).length >= 2, "兔王应该有两道读条");
    const mobs = REAL_DATA.enemies.filter((e) => /_(normal|demon)$/.test(e.id));
    mobs.forEach((e) => (e.skills || []).forEach((s) => {
        if (Number(s.mpCost || 0) > 0) return;
        if (s.chance !== undefined) return;
        if (s.effect) return;
        assert.ok(false, e.id + "/" + s.name + " 是 0 费输出技却没写 chance，会变成稳定超模普攻");
    }));
    assert.ok(mobs.length >= 20, "杂兵夹具太小：" + mobs.length);
});

/* ---------- 🛡️ 队长档的两招要搭成组合（D-2a） ---------- */
/* 引擎按「子串」派发敌人效果：数据里写一个引擎没实现的 effect 名，
   读条会照报、打起来什么也不发生。所以尺子直接从 battle.js 现读，不抄清单 */
const ENGINE_EFFECT_TOKENS = (() => {
    const src = require("fs").readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const set = new Set();
    src.replace(/effect\.(?:includes|===)\("([a-z0-9_]+)"\)/g, (_m, t) => { set.add(t); return _m; });
    return set;
})();
const captainLane = (s) => {
    const eff = String(s.effect || "").toLowerCase();
    const hit = Array.from(ENGINE_EFFECT_TOKENS).filter((t) => eff.includes(t)).sort().join("+");
    if (hit) return hit;
    if (s.proc) return "proc:" + s.proc.status;
    if (s.applyStatus) return "apply:" + Object.keys(s.applyStatus).sort().join(",");
    return "damage";
};

test("十二界队长至少两招，且两招走的是不同的lane：同一条路的复读不等于有组合", () => {
    const captains = REAL_DATA.enemies.filter((e) => /_captain$/.test(e.id));
    assert.strictEqual(captains.length, 12, "队长档该有 12 位（每界一位精英躯壳）");
    assert.ok(ENGINE_EFFECT_TOKENS.size >= 30, "battle.js 的 effect 派发口读空了，这把尺子失效");
    const thin = [], repeat = [], unknown = [], overBudget = [], dupName = [], gated = [];
    captains.forEach((e) => {
        const sk = e.skills || [];
        if (sk.length < 2) { thin.push(e.id); return; }
        const lanes = sk.map(captainLane);
        if (new Set(lanes).size !== lanes.length) repeat.push(`${e.id}：${lanes.join(" / ")}`);
        const names = sk.map((s) => s.name);
        if (new Set(names).size !== names.length) dupName.push(e.id + "：" + names.join("、"));
        sk.forEach((s) => {
            if (s.effect && !captainLane(s).includes("+") && !ENGINE_EFFECT_TOKENS.has(String(s.effect))) {
                const any = Array.from(ENGINE_EFFECT_TOKENS).some((t) => String(s.effect).includes(t));
                if (!any) unknown.push(`${e.id}/${s.name} 的 effect "${s.effect}" 引擎里没有`);
            }
        });
        const cost = sk.reduce((t, s) => t + Number(s.mpCost || 0), 0);
        if (cost > Number(e.mp || 0)) overBudget.push(`${e.id}：两招共 ${cost} 灵力，而它只有 ${e.mp}（开场买不起第二招，得靠每回合那一成回蓝慢慢攒，读条先骗人一回合）`);
        if (sk.slice(1).some((s) => String(s.condition || "always").toLowerCase() !== "always")) gated.push(e.id);
    });
    assert.deepStrictEqual(thin, [], "这些队长还是纯普攻木桩：" + thin.join(", "));
    assert.deepStrictEqual(repeat, [], "这些队长的两招是同一条路的复读：\n" + repeat.join("\n"));
    assert.deepStrictEqual(dupName, [], "同一只敌人身上撞了同名技能：\n" + dupName.join("\n"));
    assert.deepStrictEqual(unknown, [], "这些效果名 battle.js 没实现，读条会骗人：\n" + unknown.join("\n"));
    assert.deepStrictEqual(overBudget, [], "灵力预算放不下这两招：\n" + overBudget.join("\n"));
    assert.ok(gated.length >= 4, `只有 ${gated.length} 位队长把第二招关进血线门（该 ≥4，否则两招永远在同一回合抢候选）：` + gated.join(", "));
});

/* ---------- 🔵 敌方那一管灵力到底回不回（2026-10-21，作者拍「改说法、代码不动」） ----------
   旧文档写的是「本场不回」，而 battle.js 每个敌人回合末都按上限的一成回一管——那是给玩家的一句假承诺
   （照着旧话站着硬拖，等来的不是「只剩普攻」而是一记回锅招）。改口之后文档里剩两个**具体回合数**
   （「九界……五个回合」「辰龙两个回合」），这两个数一律由 data.json + 引擎常量现算，
   谁挪了回蓝比例或队长价码，这一条当场红——数字写进文案就得有人替它核数。 */
test("🔵 敌方回蓝的账：文档那两个「拖几回合」的数必须由数据与引擎现算，旧那句「本场不回」不许回来", () => {
    const BATTLE = require("fs").readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const pct = /const MP_REGEN_PERCENT = ([\d.]+)/.exec(BATTLE);
    assert.ok(pct, "读不到 MP_REGEN_PERCENT：这一把尺没有真源");
    assert.ok(/enemy\.mp = U\.clamp\(enemy\.mp \+ Math\.max\(1, Math\.round\(enemy\.mpMax \* MP_REGEN_PERCENT\)\)/.test(BATTLE),
        "敌人回合末那一行回蓝不见了：文档那句「每回合回一小口」就成了假话");
    const P = Number(pct[1]);
    const captains = REAL_DATA.enemies.filter((e) => /_captain$/.test(e.id));
    assert.strictEqual(captains.length, 12, "队长档该有 12 位：这一把尺的分母变了");
    /* 放完开场那两手之后，隔几回合又能挤得出**最便宜那一招**：缺口 ÷ 每回合回的量 */
    const wait = (e) => {
        const mp = Number(e.mp || 0);
        const costs = (e.skills || []).map((s) => Number(s.mpCost || 0));
        const spent = costs.slice(0, 2).reduce((a, b) => a + b, 0);
        const need = Math.min(...costs) - Math.max(0, mp - spent);
        return need <= 0 ? 0 : Math.ceil(need / Math.max(1, Math.round(mp * P)));
    };
    const DOC = readManual("docs/战斗与卡牌.md");
    const line = (DOC.match(/[^\n]*敌方那一管灵力[^\n]*/) || [""])[0];
    assert.ok(line, "说明里那句「敌方那一管灵力…」整条没了：回蓝这件事从此对玩家不可见");
    assert.ok(/每回合回一小口/.test(line) && /一成/.test(line),
        "那句说法没写「每回合回一小口／一成」：旧口径「本场不回」的读法又回来了");
    assert.ok(!/不会回复|本场不回/.test(line), "那句里还留着「不回」：与 battle.js 那句回蓝对撞，作者已拍改说法");
    const CN = { 1: "一", 2: "两", 3: "三", 4: "四", 5: "五", 6: "六", 7: "七", 8: "八", 9: "九", 10: "十" };
    const fives = captains.filter((e) => wait(e) === 5);
    assert.ok(fives.length >= 1, "没有一位队长是「花光一整管、隔五回合再放」：下面的对账没有对象");
    assert.ok(line.includes(`十二界里${CN[fives.length] || fives.length}界的队长两招刚好花光一整管`),
        `说明那句写的是「九界」这一档的界数，现算却是 ${fives.length} 界（${fives.map((e) => e.zodiac).join("、")}）：价码或回蓝比例动过了`);
    const drag = (/硬拖\*{0,2}([一二两三四五六七八九十]+)个回合/.exec(line) || [])[1];
    assert.ok(drag === CN[5], `「硬拖${drag || "这句没了"}个回合」对不上现算的 ${CN[5]} 回合——这批队长放完两招正是要等五回合才再挤得出一招`);
    const dragon = captains.find((e) => /_captain$/.test(e.id) && e.zodiac === "龙");
    assert.ok(dragon, "读不到辰龙队长：那句「辰龙两个回合」没有对象");
    assert.ok(line.includes(`辰龙${CN[wait(dragon)] || wait(dragon)}个回合`),
        `辰龙现算要隔 ${wait(dragon)} 回合才再挤得出一招，说明那句还是旧数：它最松（200 蓝两招 80+80）`);
    const free = captains.filter((e) => wait(e) === 0).map((e) => e.zodiac).sort();
    /* 只许在**那半句**里点名：整段说明把十二界全念过一遍，拿整行做 includes 会永远为真（K7 就这么绿过一次） */
    const seg = ((/（([^（）]*不要蓝[^（）]*)）/.exec(line) || [])[1] || "").split(/[，、]/).find((s) => s.includes("不要蓝")) || "";
    assert.ok(seg, "那句「……本来不要蓝」整段没了：读者会以为每位队长放完都要同样等回蓝");
    const others = captains.map((e) => e.zodiac).filter((z) => !free.includes(z));
    assert.ok(free.length >= 2 && free.every((z) => seg.includes(z)) && !others.some((z) => seg.includes(z)),
        `现算「第二招本来不要蓝」的是 ${free.join("、")}，那半句点名的却是别的脸`);
});

/* 0 费技会被 performEnemyAttack 当成「每次普攻追加异常状态」的被动源（battle.js 取的是
   第一条 mpCost 0 且带 effect 的技能，命中即挂毒/灼烧/流血/水）。队长档那两条觉醒/重生
   只想在血线上门放一次，绝不能顺手变成每刀追加异常，也不能没有冷却地每回合白放。 */
test("队长档的 0 费技既不冒充被动异常，也不做无冷却的空转", () => {
    const bad = [];
    REAL_DATA.enemies.filter((e) => /_captain$/.test(e.id)).forEach((e) => (e.skills || []).forEach((s) => {
        if (Number(s.mpCost || 0) !== 0 || !s.effect) return;
        const eff = String(s.effect).toLowerCase();
        const stolen = ["poison", "burn", "bleed", "water"].filter((t) => eff.includes(t));
        if (stolen.length) bad.push(`${e.id}/${s.name}：0 费 effect 含 ${stolen.join("/")}，会被普攻每次追加异常`);
        if (!(Number(s.cooldown) >= 2)) bad.push(`${e.id}/${s.name}：0 费却没写 cooldown≥2，放完之后每回合空转替掉普攻`);
    }));
    assert.deepStrictEqual(bad, [], "0 费队长技踩到被动/空转坑：\n" + bad.join("\n"));
});

test("队长的第二招真能进候选，也被血线门关得住", () => {
    freshWorld();
    const B = globalThis.GameBattle;
    GAME.enemies = [];
    GAME.player.hp = 100; GAME.player.hpMax = 100;
    const foe = (id, hpPct, mp) => {
        const src = REAL_DATA.enemies.find((e) => e.id === id);
        const c = U.deepClone(src);
        c.hp = Math.max(1, Math.round(src.maxHp * hpPct));
        c.hpMax = src.maxHp;
        c.mp = mp === undefined ? src.mp : mp;
        c.statuses = {};
        return c;
    };
    const names = (list) => list.map((c) => c.skill.name);
    const full = B.enemySkillCandidates(foe("rat_captain", 1));
    assert.deepStrictEqual(names(full), ["疯狂撕咬"], `满血满蓝的鼠队长只该有一招候选，实际 ${names(full).join("/")}`);
    const hurt = B.enemySkillCandidates(foe("rat_captain", 0.25));
    assert.strictEqual(hurt.length, 2, `两成半血的鼠队长该有两道读条，实际 ${names(hurt).join("/")}`);
    assert.ok(names(hurt).includes("鼠粮回甘"), "回甘血线门没开：" + names(hurt).join("/"));
    const broke = B.enemySkillCandidates(foe("snake_captain", 0.15, 0));
    assert.deepStrictEqual(names(broke), ["断尾重生"], `灵力见底的老蛇只剩重生可放，实际 ${names(broke).join("/")}`);
    const healthy = B.enemySkillCandidates(foe("snake_captain", 0.6, 0));
    assert.deepStrictEqual(names(healthy), [], "满蓝六成活的老蛇不该有候选：断尾重生该被血线门关住");
});

/* ---------- 主线可达性：等级窗与终章收束 ---------- */
test("本章敌人池：只留下界，unique 两头全豁免（上界会把玩家站着的这张图封成空图）", () => {
    freshWorld();
    const real = globalThis.GameData.normalizeData({
        levels: REAL_DATA.levels,
        cards: REAL_DATA.cards,
        enemies: REAL_DATA.enemies.filter((e) => String(e.id).startsWith("rat_"))
    });
    GAME.data.enemies = real.enemies;
    GAME.player.level = 20;
    const ids = globalThis.chapterEnemyPool("rat").map((e) => e.id);
    assert.ok(ids.includes("rat_princess"), "满级玩家必须仍打得开鼠公主，否则本章的王永无解锁之日");
    assert.ok(ids.includes("rat_king"));
    assert.ok(ids.includes("rat_normal"), "杂兵也没有上界了：限流交给分档额度，等级窗只管「太弱别来」");
    /* 下界照旧：没到 appearMin-2 的杂兵不进池（unique 不吃这一条，见下） */
    GAME.player.level = 1;
    const idsAtOne = globalThis.chapterEnemyPool("rat").map((e) => e.id);
    assert.ok(!idsAtOne.includes("rat_captain"), "下界仍生效：鼠队长要 Lv.2（appearMin 4 − 2），Lv.1 接不下");
    assert.ok(idsAtOne.includes("rat_princess"),
        "unique 连下界都不吃：他是主线，拦他就是焊死门——风险由弹窗交给玩家自己判");
});
/* ---------- 等级门槛：主线的门可以硬闯，但要玩家自己点头 ---------- */
function gateWorld(level, openThrone) {
    realDataWorld();
    GAME.player.level = level;
    /* 王座结界排在等级门槛之前：领袖没死的话，撞上的永远是结界那句而不是这一问 */
    if (openThrone) GAME.deadUniques = ["rat_prince", "rat_princess"];
    const whites = GAME.cardsAll.filter((c) => c.rarity === "white").slice(0, 15);
    GAME.unlockedCards = whites.map((c) => U.deepClone(c));
    GAME.deployedCards = whites.map((c) => U.deepClone(c));
    globalThis.GameLog.entries.length = 0;
}
function gateStubs(opts) {
    const st = { asks: [], rearmed: [] };
    st.origUI = globalThis.GameUI;
    st.origMap = globalThis.GameMap;
    globalThis.GameUI = opts.noUI ? undefined : { askLevelChallenge: (info) => st.asks.push(info) };
    globalThis.GameMap = { rearmEncounter: (id) => { st.rearmed.push(id); return opts.lost ? false : true; } };
    return st;
}
function gateRelease(st) {
    globalThis.GameUI = st.origUI;
    globalThis.GameMap = st.origMap;
    GAME.battleActive = false;
    GAME.busy = false;
}

test("等级不够的王：不焊死主线，问一句、点头才打、点位记回地图", () => {
    gateWorld(5, true);
    const st = gateStubs({});
    try {
        assert.strictEqual(globalThis.startBattleOnMap("rat_king", { zid: "rat", entityId: "king" }), false,
            "确认之前不许开战");
        assert.strictEqual(GAME.battleActive, false, "确认之前不该有战斗");
        assert.strictEqual(st.asks.length, 1, "该问玩家一句");
        const info = st.asks[0];
        assert.strictEqual(info.need, 10, "鼠王出现下限 12，扣掉 2 级宽容才是开战门槛");
        assert.strictEqual(info.level, 5);
        assert.strictEqual(info.gap, 5, "弹窗要报得出差几级，不能只说「差距过大」");
        assert.strictEqual(info.crown, "👑");
        assert.ok(info.exp > 0, "打赢给多少经验也得摆在面上");

        /* 弹窗还挂着时又踩上同一座王座：不叠第二问，但也不能静默 */
        assert.strictEqual(globalThis.startBattleOnMap("rat_king", { zid: "rat", entityId: "king" }), false);
        assert.strictEqual(st.asks.length, 1, "弹窗还挂着，不该再叠一问");
        assert.strictEqual(globalThis.GameLog.entries.at(-1).toast, true, "第二次踩格子也得说出口");

        assert.strictEqual(globalThis.respondLevelChallenge(true), true, "点头之后该开战");
        assert.strictEqual(st.rearmed.length, 1, "点位必须重新登记：否则收束时认不出这场战斗，打赢了王还站在原地");
        assert.strictEqual(GAME.battleActive, true);
        assert.strictEqual(GAME.lastEnemyDef && GAME.lastEnemyDef.id, "rat_king");
        assert.strictEqual(GAME.mapEncounter.entityId, "king");
    } finally { gateRelease(st); }
});

test("摇头退开、点位消失、没有 UI、刚退开别再来问：四条退路都不留悬挂询问或凭空战斗", () => {
    /* 冷却是按对手记的，所以每个子场景各换一位——否则后几段会被前一次摇头挡在门外，断言成了空转 */
    /* ① 退开：不打，且这一问不许留着第二次答 */
    gateWorld(5, true);
    let st = gateStubs({});
    try {
        globalThis.startBattleOnMap("rat_king", { zid: "rat", entityId: "king" });
        assert.strictEqual(st.asks.length, 1);
        assert.strictEqual(globalThis.respondLevelChallenge(false), false);
        assert.strictEqual(GAME.battleActive, false, "摇头就不该打");
        assert.strictEqual(globalThis.respondLevelChallenge(true), false, "答过一次就不该再答第二次");
        assert.strictEqual(GAME.battleActive, false, "补一发更不能打");
        /* ④ 同一位对手再来擦：只回一句，不再弹窗 */
        assert.strictEqual(globalThis.startBattleOnMap("rat_king", { zid: "rat", entityId: "king" }), false);
        assert.strictEqual(st.asks.length, 1, "刚退开就再弹一次，比原来的静默更烦人");
        assert.strictEqual(globalThis.GameLog.entries.at(-1).toast, true, "不弹也得说一句");
        assert.ok(/退开/.test(globalThis.GameLog.entries.at(-1).msg), `冷却期内的回话要对得上刚才那一次摇头：${globalThis.GameLog.entries.at(-1).msg}`);
    } finally { gateRelease(st); }

    /* ② 点位已经不在图上（被清了/换章了）：宁可改口，不能凭空开打 */
    gateWorld(5);
    st = gateStubs({ lost: true });
    try {
        globalThis.startBattleOnMap("rat_prince", { zid: "rat", entityId: "prince" });
        assert.strictEqual(st.asks.length, 1, "领袖同样该问一句");
        assert.strictEqual(st.asks[0].crown, "🤴");
        assert.strictEqual(globalThis.respondLevelChallenge(true), false, "点位没了却开战，等于打一场不记账的战斗");
        assert.strictEqual(GAME.battleActive, false);
        assert.strictEqual(globalThis.GameLog.entries.at(-1).toast, true, "这一改口也得让玩家看见");
    } finally { gateRelease(st); }

    /* ③ 纯核心环境（无 UI 层）：降级为提示，且绝不留下没人应答的询问 */
    gateWorld(5);
    st = gateStubs({ noUI: true });
    try {
        assert.strictEqual(globalThis.startBattleOnMap("ox_prince", { zid: "ox", entityId: "prince" }), false);
        assert.strictEqual(st.asks.length, 0);
        assert.strictEqual(globalThis.GameLog.entries.at(-1).toast, true, "没弹窗可弹，就要走 toast");
        assert.strictEqual(globalThis.respondLevelChallenge(true), false, "没问出口就不该有可答复的询问");
        assert.strictEqual(GAME.battleActive, false);
    } finally { gateRelease(st); }
});

test("杂兵只拒「太弱」一种方向：等级再高也不许把玩家站着的这张图封成空图", () => {
    const fs = require("node:fs");
    const src = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8").split("\n");
    const blanket = src.filter((ln) => /GameLog\.push\(/.test(ln) && /等级差距过大|不适合与你交手/.test(ln));
    assert.strictEqual(blanket.length, 0,
        `一刀切的等级拒绝文案还挂着（它把两件相反的事混成一句，玩家读不出该升还是该走）：${blanket.join(" | ").trim()}`);

    gateWorld(15);
    let st = gateStubs({});
    try {
        /* 旧口径在这里 return false：1~5 档的杂兵在 Lv.15 全部拒战，第四章之后整张图是空的 */
        assert.strictEqual(globalThis.startBattleOnMap("rat_normal", { zid: "rat", entityId: "n1" }), true,
            "上界已经删了：越级碾杂兵是玩家的自由，限流归分档额度管");
        assert.strictEqual(st.asks.length, 0, "碾杂兵不需要弹窗点头");
    } finally { gateRelease(st); }

    gateWorld(1);
    st = gateStubs({});
    try {
        assert.strictEqual(globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "c1" }), false);
        assert.strictEqual(st.asks.length, 0, "队长不是 unique，不弹问");
        const under = globalThis.GameLog.entries.at(-1);
        assert.strictEqual(under.toast, true, "踩上去什么都不发生，就是原来的 bug");
        assert.ok(/才肯接战/.test(under.msg) && /Lv\.1\b/.test(under.msg), `太弱的说法要说清差在哪：${under.msg}`);
    } finally { gateRelease(st); }
});

test("🏮 十灯夜行：龙王的暗层数经遭遇票缩放攻防，别的王、没票、脏票都不吃这一条", () => {
    /* 账只在这一处入：ctx.lampDark 是地图层现算（GameMap.lampDimming）递进来的，战斗层不数灯。
       三条反向都得量到：漏了 def.id 认脸＝每位王都暗层加成；漏了 Number.isFinite＝脏票把数值搅糊；
       漏了 lampDark:0 那一支＝满灯玩家读到一句没来由的「云渊之暗」。 */
    const P = 0.02;   /* 与 battle.js 的 LAMP_DARK_PERCENT 同值：改线值必须连这条用例一起改（帮助文案那句 2% 也是同一把尺） */
    const fight = (enemyId, zid, ctx) => {
        gateWorld(20);
        const st = gateStubs({});
        try {
            GAME.deadUniques = ["dragon_prince", "rat_prince", "rat_princess"]
                .filter((id) => GAME.data.enemies.some((e) => e.id === id && id.startsWith(zid + "_")));
            /* 王座结界先于 force：本界领袖不清到位，startBattleOnMap 连 beginMapBattle 的门都进不去 */
            const def = GAME.data.enemies.find((e) => e.id === enemyId);
            const base = { atk: def.atk, def: def.def };
            const mark = globalThis.GameLog.entries.length;
            const ok = globalThis.startBattleOnMap(enemyId, Object.assign({ zid, entityId: "k", force: true }, ctx));
            assert.strictEqual(ok, true, `${enemyId} 该开成战斗`);
            const e = GAME.enemies[0];
            const lines = globalThis.GameLog.entries.slice(mark).map((l) => l.msg).join("\n");
            return { base, e, lines };
        } finally { gateRelease(st); }
    };

    /* ① 五层暗：攻防各浮 10%，落在克隆上，data 底数一个字不动 */
    {
        const { base, e, lines } = fight("dragon_king", "dragon", { lampDark: 5 });
        assert.strictEqual(e.atk, Math.max(1, Math.round(base.atk * (1 + P * 5))), "暗层的攻击加成不对");
        assert.strictEqual(e.def, Math.round(base.def * (1 + P * 5)), "暗层的防御加成不对");
        assert.strictEqual(e._lampDark, 5, "暗层数得留在战报上");
        assert.match(lines, /云渊之暗 5 层/, "开战不说暗几层，玩家只知道对面变硬了");
        assert.match(lines, /各浮 10%/, "涨的那一截也得报出来");
        const src = GAME.data.enemies.find((x) => x.id === "dragon_king");
        assert.strictEqual(src.atk, base.atk, "缩放不许污染底表：重开战要按当时的暗层数重算");
    }
    /* ② 满灯（0 层）：数值一字不动，但要给一句「这一战没有黑暗给他垫手」 */
    {
        const { base, e, lines } = fight("dragon_king", "dragon", { lampDark: 0 });
        assert.strictEqual(e.atk, base.atk); assert.strictEqual(e.def, base.def);
        assert.match(lines, /满界灯明/, "十盏讨尽那一战不该无声");
        assert.doesNotMatch(lines, /云渊之暗/, "满灯还报暗层就是假账");
    }
    /* ③ 没这张票（重开战/过所王/纯核心调用）：老口径原样——不缩放也不报暗 */
    {
        const { base, e, lines } = fight("dragon_king", "dragon", {});
        assert.strictEqual(e.atk, base.atk); assert.strictEqual(e.def, base.def);
        assert.doesNotMatch(lines, /云渊之暗|满界灯明/, "ctx 里没有 lampDark 就一个字都不该报");
    }
    /* ④ 脏票（负数/字符串）：与没票同义，不许把数值搅糊也不许报负层 */
    {
        for (const bad of [-3, "4", NaN]) {
            const { base, e, lines } = fight("dragon_king", "dragon", { lampDark: bad });
            assert.strictEqual(e.atk, base.atk, `脏票 ${String(bad)} 不该缩放`);
            assert.doesNotMatch(lines, /云渊之暗|满界灯明/, `脏票 ${String(bad)} 不该报暗`);
        }
    }
    /* ⑤ 认脸：递同一张票给别界的王——十灯夜行只压龙王一位 */
    {
        const { base, e, lines } = fight("rat_king", "rat", { lampDark: 5 });
        assert.strictEqual(e.atk, base.atk); assert.strictEqual(e.def, base.def);
        assert.doesNotMatch(lines, /云渊之暗/, "暗层加成漏到了别界的王身上");
    }
});

test("📣 援兵的面板：ctx.back 那只生命/攻击/经验各上浮 50%，防御不抬，没票与脏票都不吃", () => {
    /* 倍数与 battle.js 的 BACK_MUL 同值：改档要连这条、连帮助那句「上浮 50%」一起改（rules 里有对撞护栏） */
    const MUL = 1.5;
    const fight = (enemyId, ctx) => {
        gateWorld(20);
        const st = gateStubs({});
        try {
            const def = GAME.data.enemies.find((x) => x.id === enemyId);
            const base = { hpMax: def.hpMax, atk: def.atk, def: def.def, exp: def.expReward };
            const mark = globalThis.GameLog.entries.length;
            const ok = globalThis.startBattleOnMap(enemyId, Object.assign({ zid: "rat", entityId: "b1" }, ctx));
            assert.strictEqual(ok, true, `${enemyId} 该开成战斗`);
            const e = GAME.enemies[0];
            return { base, e, lines: globalThis.GameLog.entries.slice(mark).map((l) => l.msg).join("\n") };
        } finally { gateRelease(st); }
    };

    /* ① 有票：三样都涨、防御原样、底表一个字不动（重开战要按当时那张票重算） */
    {
        const { base, e, lines } = fight("rat_normal", { back: true });
        assert.strictEqual(e.hpMax, Math.max(1, Math.round(base.hpMax * MUL)), "援兵的生命没上浮");
        assert.strictEqual(e.hp, e.hpMax, "上浮后的生命没回满：血条比面板短一截");
        assert.strictEqual(e.atk, Math.max(1, Math.round(base.atk * MUL)), "援兵的攻击没上浮");
        assert.strictEqual(e.expReward, Math.round(base.exp * MUL), "经验没跟着给：必须拔剑的一仗反而比白捡的更亏");
        assert.strictEqual(e.def, base.def, "防御也被抬了：def/(def+100) 那条曲线会把肉度二次放大");
        assert.match(e.name, /^援兵·/, "战报里认不出这是援兵，玩家以为自己踩了个 bug");
        assert.match(lines, /它真是搬来的救兵/, "开场不说一句涨在哪，只看见对面变硬");
        assert.match(lines, /各上浮 50%/, "涨的那一截没报成数");
        assert.match(lines, /不吃 ⚡/, "不说明这一只踩不掉，玩家会一直去踩、以为地图卡住");
        const src = GAME.data.enemies.find((x) => x.id === "rat_normal");
        assert.strictEqual(src.atk, base.atk, "上浮污染了底表：下一场没票的同族也硬了");
    }
    /* ①b 防御不抬这条要在**有防御的怪**上量：rat_normal 的 def 是 0，乘几倍都是 0，
       在它身上断言「防御没被抬」是句空话——把 applyBackBuff 里加一行抬 def 也照样绿。
       换一个 def 非零的同界妖：真抬了 50%，这一条必红 */
    {
        const { base, e } = fight("rat_demon", { back: true });
        assert.strictEqual(e.def, base.def, "防御也被抬了：0 防的那只用例量不出这一条");
        assert.ok(base.def > 0, "护栏自身别再退化：这个 fixture 的 def 必须非零，否则上面那条又是空话");
        assert.strictEqual(e.hpMax, Math.max(1, Math.round(base.hpMax * MUL)), "有防的同界妖没吃到生命上浮");
        assert.strictEqual(e.atk, Math.max(1, Math.round(base.atk * MUL)), "有防的同界妖没吃到攻击上浮");
        assert.strictEqual(e.expReward, Math.round(base.exp * MUL), "有防的同界妖经验没跟着给");
    }
    /* ② 没票：普通同族照旧，也不报援兵 */
    {
        const { base, e, lines } = fight("rat_normal", {});
        assert.strictEqual(e.hpMax, base.hpMax); assert.strictEqual(e.atk, base.atk);
        assert.doesNotMatch(lines, /救兵/, "没这张票却报援兵：那就是假账");
    }
    /* ②b 没票的有防同界妖：底数原样，防御不许被上一场的票赖着 */
    {
        const { base, e, lines } = fight("rat_demon", {});
        assert.strictEqual(e.def, base.def); assert.strictEqual(e.hpMax, base.hpMax);
        assert.strictEqual(e.atk, base.atk); assert.strictEqual(e.expReward, base.exp);
        assert.doesNotMatch(e.name, /^援兵·/, "没票却挂上了援兵的名");
        assert.doesNotMatch(lines, /救兵/, "没票却报援兵");
    }
    /* ③ 脏票（0 / 空串 / undefined）：与没票同义，不许把数值搅成 NaN */
    for (const bad of [0, "", undefined]) {
        const { base, e, lines } = fight("rat_normal", { back: bad });
        assert.strictEqual(e.atk, base.atk, `脏票 ${JSON.stringify(bad)} 不该缩放`);
        assert.ok(Number.isFinite(e.hpMax), `脏票 ${JSON.stringify(bad)} 把生命搅成了非数`);
        assert.doesNotMatch(lines, /救兵/, `脏票 ${JSON.stringify(bad)} 不该报援兵`);
    }
});

test("战斗收束即落盘：战败与逃走也要写档，否则惩罚可用 F5 撤销", () => {
    const orig = globalThis.saveGame;
    const calls = [];
    globalThis.saveGame = (silent) => calls.push(silent);
    try {
        freshWorld(); startSimpleBattle();
        globalThis.endBattle(false, "defeat");
        assert.ok(calls.length >= 1, "战败必须落盘");
        calls.length = 0;
        startSimpleBattle();
        globalThis.endBattle(false, "escape");
        assert.ok(calls.length >= 1, "逃跑必须落盘");
        calls.length = 0;
        startSimpleBattle();
        GAME.enemies = [];
        globalThis.endBattle(true);
        assert.ok(calls.length >= 1, "胜利必须落盘");
    } finally { globalThis.saveGame = orig; }
});
test("终章收尾：战败对话链走完、战斗已结算后才按宽恕数定结局", () => {
    const origStory = globalThis.StoryEngine;
    let resolved = 0;
    globalThis.StoryEngine = { resolveDragonEnding() { resolved++; return true; }, onBattleEnd() { return false; } };
    try {
        freshWorld(); startSimpleBattle();
        GAME.lastEnemyDef = { id: "dragon_king" };
        globalThis.endBattle(true);
        assert.strictEqual(resolved, 1, "龙王战后必须收一次尾局");

        resolved = 0;
        startSimpleBattle();
        GAME.lastEnemyDef = { id: "rat_king" };
        globalThis.endBattle(true);
        assert.strictEqual(resolved, 0, "非终章王战不该触发结局收尾");

        resolved = 0;
        startSimpleBattle();
        GAME.lastEnemyDef = { id: "dragon_king" };
        globalThis.endBattle(false, "defeat");
        assert.strictEqual(resolved, 0, "终章战败走悲剧结局 C，不归 resolveDragonEnding 管");
    } finally { globalThis.StoryEngine = origStory; }
});

/* ---------------- 🧱 永久卡整局封顶 ----------------
 * 永久加成写进 player.perm，跨战斗、跨章节都不清——所以一张没有上限的永久卡
 * 就是能无限出的成长外挂（0 费的灵魂镌刻/天命护佑/璃月祝福原先正是如此），
 * 而且 applyPermanentBundle 的 restoreFull 默认 true，出一次还顺手回满血蓝。 */
function permCard(over) {
    return Object.assign({
        id: "perm_t", name: "永久测试", emoji: "🧪", type: "skill", targetType: "self",
        rarity: "purple", mpCost: 0, maxUses: 2, applyPermanent: { defUpPercent: 0.1 }
    }, over || {});
}

test("永久卡整局封顶：到 maxUses 后不再叠加", () => {
    freshWorld();
    const card = permCard();
    assert.strictEqual(globalThis.applyCardPermanent(card, card.applyPermanent), true);
    assert.strictEqual(globalThis.applyCardPermanent(card, card.applyPermanent), true);
    assert.ok(Math.abs(GAME.player.perm.defPercent - 0.2) < 1e-9, `两次应当 +20%，实际 ${GAME.player.perm.defPercent * 100}%`);
    assert.strictEqual(globalThis.applyCardPermanent(card, card.applyPermanent), false, "第三次必须被拒");
    assert.ok(Math.abs(GAME.player.perm.defPercent - 0.2) < 1e-9, "到顶之后还在叠加");
    assert.strictEqual(globalThis.permBudget(card).left, 0, "permBudget 的余量没跟着记账走");
});

test("永久卡没写 maxUses 时吃稀有度预算，不会变成无限", () => {
    freshWorld();
    const card = permCard({ id: "perm_nocap" });
    delete card.maxUses;
    /* 紫档防御预算 50%，每次 10% → 5 次；第 6 次一点都塞不进去 */
    for (let i = 0; i < 5; i++) assert.strictEqual(globalThis.applyCardPermanent(card, card.applyPermanent), true, `第 ${i + 1} 次应当生效`);
    assert.strictEqual(globalThis.applyCardPermanent(card, card.applyPermanent), false);
    assert.strictEqual(globalThis.permBudget(card).cap, 5);
    assert.ok(Math.abs(GAME.player.perm.defPercent - 0.5) < 1e-9, `预算被刷穿：${GAME.player.perm.defPercent}`);
});

test("永久卡不再白送回满血蓝，只有卡面承诺的 restoreOnApply 才回", () => {
    freshWorld();
    const quiet = permCard({ id: "perm_quiet", maxUses: 1, applyPermanent: { hpMaxMultiplier: 1.5 } });
    GAME.player.hp = 1; GAME.player.mp = 0;
    assert.strictEqual(globalThis.applyCardPermanent(quiet, quiet.applyPermanent), true);
    assert.strictEqual(GAME.player.hp, 1, "卡面没承诺回满，就不该顺手把血回满");
    assert.strictEqual(GAME.player.mp, 0, "灵力同样不回");
    assert.ok(GAME.player.hpMax > 1, "上限该涨的还是得涨");

    freshWorld();
    const loud = permCard({ id: "perm_loud", maxUses: 1, restoreOnApply: true, applyPermanent: { hpMaxMultiplier: 1.5 } });
    GAME.player.hp = 1; GAME.player.mp = 0;
    assert.strictEqual(globalThis.applyCardPermanent(loud, loud.applyPermanent), true);
    assert.strictEqual(GAME.player.hp, GAME.player.hpMax, "卡面写了「立即回复至满值」的必须回满");
    assert.strictEqual(GAME.player.mp, GAME.player.mpMax);
});

test("已到顶的永久卡打不出去：不扣 MP、不占出牌次数、拒绝带 toast", () => {
    freshWorld();
    startSimpleBattle();
    GAME.busy = false;
    const card = permCard({ mpCost: 8 });
    assert.strictEqual(globalThis.applyCardPermanent(card, card.applyPermanent), true);
    assert.strictEqual(globalThis.applyCardPermanent(card, card.applyPermanent), true);
    GAME.hand = [card];
    GAME.selectedCardIndex = 0;
    GAME.playedThisTurn = 0;
    const mpBefore = GAME.player.mp;
    const logBefore = globalThis.GameLog.entries.length;
    globalThis.useSelectedCard(0);
    assert.strictEqual(GAME.player.mp, mpBefore, "封顶的卡不能白烧 8 点灵力");
    assert.strictEqual(GAME.hand.length, 1, "被拒的牌要留在手上");
    assert.strictEqual(GAME.playedThisTurn, 0, "被拒的牌不占本回合出牌次数");
    const entry = globalThis.GameLog.entries[logBefore];
    assert.ok(entry && /到顶/.test(entry.msg), `没写拒绝理由：${entry && entry.msg}`);
    assert.strictEqual(entry.toast, true, "「点了没反应」的拒绝必须跳出日志框");
});

/* ---------------- 🧱 稀有度天花板：所有永久来源共用一套档 ----------------
 * 卡面 maxUses 只是「比档位更紧时的那道收紧」，真正的地板是 PERM_BANDS：
 * 一张永久卡、一位首领的庇护、一整条奇遇线，各自按自己认领的档有一份整局预算。 */
test("永久档位：白15/蓝30/紫50/橙100，暴击闪避 10/20/30/50，且单调递增", () => {
    const bands = globalThis.PERM_BANDS;
    const order = ["white", "blue", "purple", "orange"];
    assert.deepEqual(order.map((r) => bands[r].def), [0.15, 0.3, 0.5, 1], "攻/防/血/蓝档位漂移");
    assert.deepEqual(order.map((r) => bands[r].crit), [0.1, 0.2, 0.3, 0.5], "暴击/闪避档位漂移");
    order.forEach((r) => {
        const b = bands[r];
        assert.ok(b.atk === b.def && b.hp === b.mp && b.atk === b.hp, `${r} 档的攻防血蓝该同值`);
        assert.ok(b.crit === b.dodge, `${r} 档的暴击与闪避该同值`);
    });
    ["def", "crit"].forEach((k) => {
        for (let i = 1; i < order.length; i++) {
            assert.ok(bands[order[i]][k] > bands[order[i - 1]][k], `${k} 档位在 ${order[i]} 处没有递增，高稀有度反而更亏`);
        }
    });
    /* 未知/缺失稀有度一律落到最紧的白档，不留「读不到档就等于没上限」的口子 */
    assert.strictEqual(globalThis.permBand("rainbow"), bands.white);
    assert.strictEqual(globalThis.permBand(undefined), bands.white);
});

test("坚韧号令（蓝）的整局上限 = 等级×3 点防御", () => {
    freshWorld();
    const card = { id: "blue26_t", name: "坚韧号令", rarity: "blue", applyPermanent: { defUpPercent: 0.05 } };
    const b = globalThis.permBudget(card);
    assert.strictEqual(b.cap, 6, "蓝档防御预算 30% ÷ 每次 5% = 6 次");
    assert.strictEqual(b.points[0].cap, GAME.player.level * 3, `点数读法要对上「等级×3」：${JSON.stringify(b.points)}`);
    assert.ok(/等级×3 点防御/.test(b.ceiling), `上限该用点数说话：${b.ceiling}`);
    for (let i = 0; i < 6; i++) assert.strictEqual(globalThis.applyCardPermanent(card, card.applyPermanent), true, `第 ${i + 1} 次应当生效`);
    assert.ok(Math.abs(GAME.player.perm.defPercent - 0.3) < 1e-9, `蓝档防御预算被刷穿：${GAME.player.perm.defPercent}`);
    assert.strictEqual(globalThis.applyCardPermanent(card, card.applyPermanent), false, "第 7 次必须被拒");
    assert.strictEqual(globalThis.permBudget(card).points[0].value, globalThis.permBudget(card).points[0].cap, "徽记该显示已经叠满");
});

test("奇遇线的永久加成整条线合用一份紫档预算", () => {
    freshWorld();
    /* 宝箱/篝火/妖洞每次 6%，整条奇遇线（紫档）只给 50%：8 次满、第 9 次只补齐剩下的零头 */
    for (let i = 0; i < 8; i++) globalThis.applyItemReward({ atkPercent: 0.06 });
    assert.ok(Math.abs(GAME.player.perm.atkPercent - 0.48) < 1e-9, `${GAME.player.perm.atkPercent}`);
    globalThis.applyItemReward({ atkPercent: 0.2 });
    assert.ok(Math.abs(GAME.player.perm.atkPercent - 0.5) < 1e-9, `装不下的部分该被削掉、只补齐到 50%，实际 ${GAME.player.perm.atkPercent}`);
    const parts = globalThis.applyItemReward({ atkPercent: 0.06 });
    assert.ok(parts.some((p) => /已到整局上限/.test(p)), "到顶要说清为什么没加：" + parts.join("，"));
});

test("真数据的永久卡：档位在每张卡上都算得出预算，maxUses 只许收紧不许放松", () => {
    freshWorld();
    GAME.data = globalThis.GameData.normalizeData(JSON.parse(JSON.stringify(REAL_DATA)));
    GAME.cardsAll = GAME.data.cards.slice();
    GAME.cardMap = {};
    GAME.cardsAll.forEach((c) => { GAME.cardMap[c.id] = c; });
    GAME.player = globalThis.createNewPlayer();
    GAME.unlockedCards = []; GAME.deployedCards = [];
    const perms = GAME.cardsAll.filter((c) => c.applyPermanent || (c.permanent && c.effects));
    assert.ok(perms.length >= 4, `永久卡只剩 ${perms.length} 张，筛选式跟着改了没？`);
    const bad = [];
    perms.forEach((c) => {
        const b = globalThis.permBudget(c);
        if (b.cap < 1) bad.push(`${c.id}(${c.name}) 档位在 ${c.rarity} 上算不出任何预算`);
        if (c.maxUses !== undefined && Number(c.maxUses) > b.bandCap) {
            bad.push(`${c.id}(${c.name}) 的 maxUses ${c.maxUses} 比稀有度预算 ${b.bandCap} 次还松——封顶只许往紧写`);
        }
    });
    assert.deepEqual(bad, [], "永久卡档位对账失败：\n" + bad.join("\n"));

    /* 三张有代表性的：蓝档防御读成点数、紫档暴击读次数、橙卡按卡面收成 1 次 */
    const blue = globalThis.permBudget(GAME.cardMap.blue26);
    assert.strictEqual(blue.cap, 6, "坚韧号令应当正好叠满蓝档 30% 防御（6 次）");
    assert.strictEqual(blue.points[0].cap, GAME.player.level * 3, `Lv.${GAME.player.level} 的上限应为等级×3 点防御：${JSON.stringify(blue.points)}`);
    GAME.player.level = 20;
    assert.strictEqual(globalThis.permBudget(GAME.cardMap.blue26).points[0].cap, 60, "上限要跟着等级走（Lv.20 → 60 点）");
    GAME.player.level = 1;
    assert.strictEqual(globalThis.permBudget(GAME.cardMap.purple23).cap, 3, "灵魂镌刻应当正好叠满紫档 30% 暴击（3 次）");
    assert.strictEqual(globalThis.permBudget(GAME.cardMap.purple23).points.length, 0, "暴击预算不走点数读法");
    assert.strictEqual(globalThis.permBudget(GAME.cardMap.orange6).cap, 1, "天命护佑卡面 maxUses=1 收紧了橙档");
    assert.strictEqual(globalThis.permBudget(GAME.cardMap.liyue_bless).cap, 1, "璃月的龙族祝福整局唯一");
});

/* ---------------- 💥 玩家暴击率硬上限 ---------------- */
test("玩家暴击整局封顶 80%：永久叠多少都不许破，敌人照旧 95%", () => {
    freshWorld();
    assert.strictEqual(globalThis.CRIT_HARD_CAP, 0.8);
    GAME.player.perm.crit = 1;                 // 灵魂镌刻+奇遇+祝福+传承叠出来的账面值可以远超 100%
    globalThis.recalcPlayerStats();
    assert.strictEqual(GAME.player.crit, 0.8, "重算之后玩家暴击必须落在硬上限");
    assert.strictEqual(globalThis.getEffective(GAME.player).crit, 0.8, "战斗读取同样封顶");
    /* 战斗内临时暴击也一起收口：鼓舞 +40% 越不过 80% */
    GAME.player.statuses = { critUp: { percent: 0.4, dur: 3 } };
    assert.strictEqual(globalThis.getEffective(GAME.player).crit, 0.8);
    /* 敌人不吃这条——高难章节的首领本就靠高暴击施压 */
    assert.strictEqual(globalThis.getEffective({ crit: 0.95, statuses: {} }).crit, 0.95);
});

/* ---------------- 🎴 随机发牌的稀有度等级门槛 ---------------- */
test("随机发牌门槛：紫要 10 级、橙要 16 级，不够格逐档降", () => {
    freshWorld();
    assert.strictEqual(globalThis.gateRarity("white"), "white");
    assert.strictEqual(globalThis.gateRarity("blue"), "blue", "蓝档没有门槛，别把它也降成白");
    assert.strictEqual(globalThis.gateRarity("purple"), "blue", "Lv.1 抽到紫要降一档");
    assert.strictEqual(globalThis.gateRarity("orange"), "blue", "Lv.1 抽到橙逐档降到蓝");
    GAME.player.level = 10;
    assert.strictEqual(globalThis.gateRarity("purple"), "purple");
    assert.strictEqual(globalThis.gateRarity("orange"), "purple", "10 级的橙只降到紫，不是直接跌到蓝");
    GAME.player.level = 16;
    assert.strictEqual(globalThis.gateRarity("orange"), "orange");
    assert.strictEqual(globalThis.gateRarity("rainbow"), "white", "读不到的稀有度落到最紧一档");
});

test("真卡池下的门槛：Lv.1 打王只捞到某张蓝卡自己的碎片，Lv.10/16 起落紫/橙那张卡的碎片，白卡任何等级都直落整卡", () => {
    realDataWorld();
    const king = { id: "rat_king" };
    const oneStack = (tier) => {
        const stacks = globalThis.shardStacks(tier);
        assert.strictEqual(stacks.length, 1, `一次 ${tier} 掉落只该落在一张卡上：${JSON.stringify(stacks)}`);
        assert.strictEqual(stacks[0].tier, tier, "碎片堆的档位与掉落档对不上");
        assert.strictEqual(stacks[0].count, globalThis.SHARD_YIELD[tier], "一次 roll 只给 1 枚");
        return stacks[0];
    };
    /* Lv.1：橙逐档折到蓝 ⇒ 落地的是「某张蓝卡自己的」1 枚碎片，不是蓝整卡 */
    GAME.shards = {};
    mockRandom(() => 0);                       // weightedPick 取首项 = 橙
    let drop;
    try { drop = globalThis.rollCardDrop(king); } finally { unmockRandom(); }
    assert.strictEqual(drop, null, "王必掉货，但蓝档不再直落整卡");
    const low = oneStack("blue");
    assert.strictEqual(low.card.rarity, "blue", "折到蓝档却落了一张别的档的卡：碎片账串档了");
    assert.strictEqual(globalThis.rarityShardTotal("blue"), globalThis.SHARD_YIELD.blue);
    /* Lv.10：紫档解禁，落地的是某张紫卡自己的碎片 */
    GAME.player.level = 10;
    GAME.shards = {};
    mockRandom(() => 0);
    try { drop = globalThis.rollCardDrop(king); } finally { unmockRandom(); }
    assert.strictEqual(drop, null, "史诗档不再直落整卡");
    oneStack("purple");
    assert.strictEqual(globalThis.rarityShardTotal("purple"), globalThis.SHARD_YIELD.purple);
    /* Lv.16：橙档解禁，同样只落那张卡自己的碎片 */
    GAME.player.level = 16;
    GAME.shards = {};
    mockRandom(() => 0);
    try { drop = globalThis.rollCardDrop(king); } finally { unmockRandom(); }
    assert.strictEqual(drop, null, "传说档也不直落整卡");
    oneStack("orange");
    assert.strictEqual(globalThis.rarityShardTotal("orange"), globalThis.SHARD_YIELD.orange);
    /* 白卡在任何等级都还是整卡：妖在 Lv.20 照旧掉一张白卡（妖的权重是白55/蓝45，
       要让 roll 落在白档：第一次随机 >0.45 取白，随后 <8% 过掉率闸、randInt 取 0） */
    GAME.player.level = 20;
    GAME.shards = {};
    let call = 0;
    mockRandom(() => (call++ === 0 ? 0.5 : 0));
    try { drop = globalThis.rollCardDrop({ id: "rat_demon" }); } finally { unmockRandom(); }
    assert.ok(drop && drop.rarity === "white", "白档任何等级都直落整卡");
    assert.deepStrictEqual(GAME.shards, {}, "白卡不掉碎片");
});

test("💎 一块碎片落在哪张卡：优先空手，其次未满 3 本，整档满就降档，三档全满这一份不产", () => {
    realDataWorld();
    GAME.shards = {};
    const poolOf = (tier) => globalThis.shardCardPool(tier);
    const setOwned = (counts) => {
        GAME.unlockedCards = [];
        Object.keys(counts).forEach((id) => {
            for (let i = 0; i < counts[id]; i++) GAME.unlockedCards.push(U.deepClone(GAME.cardMap[id]));
        });
    };
    const countAll = (tier, n) => { const o = {}; poolOf(tier).forEach((c) => { o[c.id] = n; }); return o; };
    const blues = poolOf("blue");
    assert.ok(blues.length >= 2, "蓝档至少两张卡，这条用例才有挑的余地");
    const fresh = blues[0], under = blues[1];

    /* ① 只有一张空手：随机取哪一头都必须落在它身上 */
    const oneEmpty = countAll("blue", 1);
    oneEmpty[fresh.id] = 0;
    setOwned(oneEmpty);
    mockRandom(() => 0.999);
    let got;
    try { got = globalThis.pickRandomShard("blue"); } finally { unmockRandom(); }
    assert.ok(got && got.card.id === fresh.id, "空手的卡没被优先挑中：碎片会一直攒到已经有的卡上");
    assert.strictEqual(got.tier, "blue");
    assert.strictEqual(got.count, globalThis.SHARD_YIELD.blue, "一次掉落只给这一档的产出枚数");

    /* ② 都有至少一张：满 3 本的跳过，只挑还没满的（第 4 本上不了场，碎片不能往那儿烧） */
    const almost = countAll("blue", 3);
    almost[under.id] = 2;
    setOwned(almost);
    got = globalThis.pickRandomShard("blue");
    assert.ok(got && got.card.id === under.id, "满 3 本的卡还吃碎片：这一份会烧在永远上不了场的第 4 本上");

    /* ③ 紫/橙整档全满：逐档往下找，落到蓝档那张还没满的卡上 */
    const fallback = Object.assign(countAll("purple", 3), countAll("orange", 3), almost);
    setOwned(fallback);
    got = globalThis.pickRandomShard("orange");
    assert.ok(got && got.tier === "blue" && got.card.id === under.id,
        "整档全满没按橙→紫→蓝降档，或降到了别的卡上");
    got = globalThis.pickRandomShard("purple");
    assert.ok(got && got.tier === "blue" && got.card.id === under.id, "紫档全满没降到蓝档那张没满的卡");

    /* ④ 三档全满：这一份不产，也不许拿「别的档的满卡」凑数 */
    setOwned(Object.assign(countAll("blue", 3), countAll("purple", 3), countAll("orange", 3)));
    assert.strictEqual(globalThis.pickRandomShard("blue"), null, "蓝档全满还产：这一份没有可落的卡");
    assert.strictEqual(globalThis.pickRandomShard("orange"), null, "三档全满还产：整条降档链的尽头必须是不产");

    /* ⑤ 三选一的 excludeIds：唯一没满的卡被排除后不许把同一张再摆一堆 */
    setOwned(almost);
    assert.strictEqual(globalThis.pickRandomShard("blue", [under.id]), null,
        "被 excludeIds 排除的卡又被挑回来：同一张卡会在三选一里摆两堆");
});

test("spendCardShards / spendTierShards：只扣点名的卡、凑得齐才动账，绝不把家底写成负数", () => {
    realDataWorld();
    GAME.shards = {};
    const blueCards = GAME.cardsAll.filter((c) => c.rarity === "blue" && !c.custom && c.id !== "liyue_bless");
    const a = blueCards[0], b = blueCards[1];
    assert.ok(a && b, "真卡池至少两张蓝卡，跨卡用例才成立");
    assert.strictEqual(globalThis.spendCardShards(a.id, 1), false, "空账还能扣：门价会把家底写成负数");
    globalThis.grantCardShards(a.id, 3);
    assert.strictEqual(globalThis.cardShardTotal(a.id), 3);
    assert.strictEqual(globalThis.spendCardShards(b.id, 1), false, "拿甲卡的碎片扣乙卡：跨卡替付必须拒绝");
    assert.strictEqual(globalThis.cardShardTotal(a.id), 3, "拒绝路径动了甲卡的账");
    assert.strictEqual(globalThis.spendCardShards(a.id, 2), true, "够账却不扣：合成入口落不了地");
    assert.strictEqual(globalThis.cardShardTotal(a.id), 1, "扣的枚数与要的不一致");
    assert.strictEqual(globalThis.spendCardShards(a.id, 5), false, "差四枚也照样放行");
    assert.strictEqual(globalThis.cardShardTotal(a.id), 1, "付不出那一次动账了：宁可免一手，不许扣成负");
    assert.strictEqual(globalThis.spendCardShards(a.id, 0), false, "零枚也算扣成功：调用方会把免收当成已付");
    assert.strictEqual(globalThis.spendCardShards("not_a_card", 1), false, "卡池里没有的 id 也能出账");
    /* 门价按档凑：先花枚数最多的那堆；差一枚也一分不动 */
    GAME.shards = {};
    globalThis.grantCardShards(a.id, 4);
    globalThis.grantCardShards(b.id, 1);
    const plan = globalThis.planTierShards("blue", 3);
    assert.strictEqual(plan.enough, true);
    assert.strictEqual(plan.total, 5);
    assert.deepStrictEqual(plan.picks.map((p) => [p.cardId, p.count]), [[a.id, 3]], "门价没先花枚数最多的那堆");
    assert.strictEqual(globalThis.spendTierShards("blue", 6), null, "差一枚也照样放行");
    assert.strictEqual(globalThis.rarityShardTotal("blue"), 5, "付不出那一次动账了");
    const paid = globalThis.spendTierShards("blue", 4);
    assert.ok(paid && paid.enough, "凑得齐却不扣：妖洞那道门价落不了地");
    assert.deepStrictEqual(paid.picks.map((p) => [p.cardId, p.count]), [[a.id, 4]], "实付与报价不是同一份拣法");
    assert.strictEqual(globalThis.cardShardTotal(a.id), 0);
    assert.strictEqual(globalThis.cardShardTotal(b.id), 1, "门价顺手扣了别的卡");
    assert.strictEqual(globalThis.shardPickText(paid.picks), `【${a.name}】4 枚`, "报价句没把哪张卡、几枚说清");
    assert.strictEqual(globalThis.spendTierShards("blue", 2), null, "只剩乙卡 1 枚还是放行");
});

/* 🔥 烧卡：每界一次，把重复的那一本摘掉换一枚同档碎片。部署区要同步撤，
   同界第二烧要拒——这两条只要一条漏了，玩家就能拿这一手刷碎片或把牌库烧穿 */
test("🔥 烧卡：重复的蓝卡换一枚同档碎片，部署区跟着撤，同一界不能烧第二次", () => {
    realDataWorld();
    GAME.shards = {};
    const blue = GAME.cardMap.blue1;
    const whites = GAME.cardsAll.filter((c) => c.rarity === "white" && c.id !== "liyue_bless").slice(0, 3);
    whites.forEach((c) => { for (let i = 0; i < 5; i++) GAME.unlockedCards.push(U.deepClone(c)); });
    GAME.unlockedCards.push(U.deepClone(blue), U.deepClone(blue), U.deepClone(blue));
    GAME.deployedCards = [U.deepClone(blue), U.deepClone(blue), U.deepClone(blue)];
    let used = false, saves = 0;
    const origMap = globalThis.GameMap, origSave = globalThis.saveGame;
    globalThis.GameMap = { burnUsed: () => used, markBurnUsed: () => { used = true; } };
    globalThis.saveGame = () => { saves++; };
    try {
        assert.strictEqual(globalThis.burnCard(blue.id), true, "重复的蓝卡没烧成");
        assert.strictEqual(globalThis.getOwnedCount(blue.id), 2, "烧掉一本后持有数没减");
        assert.strictEqual(GAME.unlockedCards.length, 17, "牌库没少那一本");
        assert.strictEqual(GAME.deployedCards.length, 2, "部署区没跟着撤掉多出来的那一份");
        assert.strictEqual(used, true, "每界一次的账没落");
        const totalShard = Object.keys(GAME.shards).reduce((n, k) => n + GAME.shards[k], 0);
        assert.strictEqual(totalShard, 1, "换来的碎片不是一枚");
        Object.keys(GAME.shards).forEach((k) =>
            assert.strictEqual(GAME.cardMap[k].rarity, "blue", "换来的碎片不是同档"));
        assert.ok(globalThis.GameLog.entries.some((e) => /烧了/.test(e.msg) && e.toast),
            "烧卡那一行没带 toast：面板盖着日志框，玩家看不见换到了什么");
        assert.strictEqual(saves, 1, "烧完没有立刻落盘：刷新一次那一本就回来了");
        /* 同一界再烧：拒，且一本都不动 */
        const before = GAME.unlockedCards.length;
        assert.strictEqual(globalThis.burnCard(blue.id), false, "这一界烧完还能再烧");
        assert.strictEqual(GAME.unlockedCards.length, before, "拒绝路径动了牌库");
    } finally {
        globalThis.GameMap = origMap;
        globalThis.saveGame = origSave;
    }
});

test("🔥 烧卡那几圈闸：白卡/永久/唯一卡/自定义/只剩一本/15 张底线/同档满 3 本都拒，且一本不动", () => {
    realDataWorld();
    GAME.shards = {};
    const blue1 = GAME.cardMap.blue1, blue2 = GAME.cardMap.blue2;
    const perm = GAME.cardMap.blue26;
    const white1 = GAME.cardsAll.find((c) => c.rarity === "white" && c.id !== "liyue_bless" && !c.applyPermanent && !(c.permanent && c.effects));
    const bless = GAME.cardMap.liyue_bless;
    assert.ok(perm && (perm.applyPermanent || (perm.permanent && perm.effects)),
        "真卡池里的永久蓝卡不见了：这条闸量的是空");
    let used = false;
    const origMap = globalThis.GameMap, origSave = globalThis.saveGame;
    const allBackup = GAME.cardsAll;
    globalThis.GameMap = { burnUsed: () => used, markBurnUsed: () => { used = true; } };
    globalThis.saveGame = () => {};
    const fill = (card, n) => { for (let i = 0; i < n; i++) GAME.unlockedCards.push(U.deepClone(card)); };
    const why = (id) => globalThis.burnVerdict(id);
    try {
        GAME.unlockedCards = [];
        fill(white1, 3); fill(blue1, 15);          /* 18 张：主线那道闸只看全牌库≤15 */
        assert.strictEqual(why(white1.id).ok, false, "白卡能烧：它不产碎片，烧了就是白扔");
        assert.ok(/白卡/.test(why(white1.id).reason), "白卡的拒绝理由没说白卡");
        fill(perm, 2);
        assert.strictEqual(why(perm.id).ok, false, "永久卡能烧：属性已经烙进面板，烧卡面退不回来");
        assert.ok(/永久卡/.test(why(perm.id).reason), "永久卡的拒绝理由没点名");
        assert.strictEqual(why(blue2.id).ok, false, "只剩一本的卡也能烧");
        assert.ok(/只剩这一本/.test(why(blue2.id).reason), "只剩一本的拒绝理由没说清");
        fill(bless, 2);
        assert.strictEqual(why(bless.id).ok, false, "剧情唯一卡能烧");
        assert.ok(/剧情唯一卡/.test(why(bless.id).reason), "剧情唯一卡的拒绝理由没点名");
        GAME.cardMap.customX = { id: "customX", name: "自定义测试卡", rarity: "blue", custom: true };
        fill(GAME.cardMap.customX, 2);
        assert.strictEqual(why("customX").ok, false, "自定义卡能烧：它本来就不进收集经济");
        assert.ok(/自定义卡/.test(why("customX").reason), "自定义卡的拒绝理由没点名");

        /* 15 张底线：全牌库正好 15 张时停手（烧完跌破这条线） */
        GAME.unlockedCards = [];
        fill(white1, 12); fill(blue1, 3);
        assert.strictEqual(why(blue1.id).ok, false, "15 张了还能烧：牌库会一路烧薄");
        assert.ok(/15 张/.test(why(blue1.id).reason), "15 张底线的拒绝理由没报数");
        const keep = GAME.unlockedCards.length;
        assert.strictEqual(globalThis.burnCard(blue1.id), false);
        assert.strictEqual(GAME.unlockedCards.length, keep, "拒绝路径动了牌库");

        /* 同档满 3 本：这一档没有落碎片的地方时，第二本也别烧——「换一枚同档」不许降档兑现。
           把卡池临时收成两张蓝卡，才量得到这条边（真卡池 50 张蓝卡几乎不可能全满） */
        GAME.cardsAll = [blue1, blue2];
        GAME.unlockedCards = [];
        fill(white1, 12); fill(blue1, 4); fill(blue2, 3);
        assert.strictEqual(why(blue1.id).ok, false, "同档全满还能烧：碎片没处落，这一本白烧");
        assert.ok(/这一档/.test(why(blue1.id).reason), "同档全满的拒绝理由没说碎片没处落");
    } finally {
        GAME.cardsAll = allBackup;
        globalThis.GameMap = origMap;
        globalThis.saveGame = origSave;
    }
});

test("白卡死掉落：未满 3 本时只挑没满的，整池满 3 本后这一份白档不产（也不折碎片）", () => {
    realDataWorld();
    GAME.player.level = 20;
    const whites = GAME.cardsAll.filter((c) => c.rarity === "white" && c.id !== "liyue_bless");
    assert.ok(whites.length > 1, "真卡池里白卡不止一张，这条用例才有意义");
    /* 全池各 3 本：白档再掉就是上不了场的第 4 本 */
    GAME.unlockedCards = [];
    whites.forEach((c) => { for (let i = 0; i < 3; i++) GAME.unlockedCards.push(U.deepClone(c)); });
    const before = GAME.unlockedCards.length;
    GAME.shards = {};
    /* 妖的权重是白 55/蓝 45：第一次随机 0.5 落白，随后 0 过 8% 掉率闸 */
    let call = 0;
    mockRandom(() => (call++ === 0 ? 0.5 : 0));
    let drop;
    try { drop = globalThis.rollCardDrop({ id: "rat_demon" }); } finally { unmockRandom(); }
    assert.strictEqual(drop, null, "整池白卡都满 3 本了还发整卡：第 4 本上不了场");
    assert.strictEqual(GAME.unlockedCards.length, before, "拒绝路径不该多塞一本白卡");
    assert.deepStrictEqual(GAME.shards, {}, "白档没有碎片这一形态：满池不折任何档的碎片");
    /* 留一张只有 2 本：掉落只从「没满」的里挑，不再随机到已满 3 本的 */
    const target = whites[whites.length - 1];
    GAME.unlockedCards = GAME.unlockedCards.filter((c) => c.id !== target.id);
    GAME.unlockedCards.push(U.deepClone(target), U.deepClone(target));
    GAME.shards = {};
    call = 0;
    mockRandom(() => (call++ === 0 ? 0.5 : 0));
    try { drop = globalThis.rollCardDrop({ id: "rat_demon" }); } finally { unmockRandom(); }
    assert.ok(drop && drop.id === target.id, "没满 3 本的那张白卡没被优先挑中");
    assert.deepStrictEqual(GAME.shards, {}, "还有没满的白卡时不该产碎片");
});

test("奇遇白档也封顶：整池白卡满 3 本后这一份不产，不再塞第 4 本也不折碎片", () => {
    realDataWorld();
    GAME.player.level = 20;
    const whites = GAME.cardsAll.filter((c) => c.rarity === "white" && c.id !== "liyue_bless");
    GAME.unlockedCards = [];
    whites.forEach((c) => { for (let i = 0; i < 3; i++) GAME.unlockedCards.push(U.deepClone(c)); });
    const before = GAME.unlockedCards.length;
    GAME.shards = {};
    const parts = globalThis.applyItemReward({ card: "white" });
    assert.strictEqual(GAME.unlockedCards.length, before, "奇遇白档绕过封顶，塞了第 4 本");
    assert.deepStrictEqual(GAME.shards, {}, "白档没有碎片这一形态：满池不该折任何档的碎片");
    assert.ok(parts.some((p) => p.includes("白卡都满 3 本")), "日志没交代白档为什么没发：" + parts.join("，"));
    /* 留一张没满：只发那张，不产碎片 */
    const target = whites[0];
    GAME.unlockedCards = GAME.unlockedCards.filter((c) => c.id !== target.id);
    GAME.unlockedCards.push(U.deepClone(target), U.deepClone(target));
    GAME.shards = {};
    const parts2 = globalThis.applyItemReward({ card: "white" });
    assert.ok(parts2.some((p) => p.includes(target.name)), "奇遇白档没发那张没满的白卡：" + parts2.join("，"));
    assert.deepStrictEqual(GAME.shards, {}, "还有没满的白卡时不该产碎片");
});

test("传承与奇遇发牌同样吃门槛，升级/章节定向发放不吃", () => {
    realDataWorld();
    /* Lv.1：紫逐档折到蓝 ⇒ 2 份传承 = 某几张蓝卡自己的 2 枚碎片，一张整卡都不发 */
    GAME.shards = {};
    globalThis.addRandomCardsToUnlocked(2, "purple");
    assert.strictEqual(GAME.unlockedCards.length, 0, "Lv.1 的周目传承折到蓝档，而蓝档现在走碎片");
    assert.strictEqual(globalThis.rarityShardTotal("blue"), 2 * globalThis.SHARD_YIELD.blue,
        "传承按份数折算成蓝档碎片");
    /* 门槛过了就换形态：蓝/紫/橙三档改发碎片，n 次 roll = n 份 */
    GAME.player.level = 12;
    GAME.unlockedCards = [];
    GAME.shards = {};
    globalThis.addRandomCardsToUnlocked(3, "purple");
    assert.strictEqual(GAME.unlockedCards.length, 0, "史诗档不再发整卡");
    assert.strictEqual(globalThis.rarityShardTotal("purple"), 3 * globalThis.SHARD_YIELD.purple, "传承按份数折算成碎片");
    /* 奇遇那一支：Lv.1 的橙逐档折到蓝 ⇒ 1 枚蓝档某张卡的碎片（先落回 1 级） */
    GAME.unlockedCards = [];
    GAME.shards = {};
    GAME.player.level = 1;
    globalThis.applyItemReward({ card: "orange" });
    assert.strictEqual(GAME.unlockedCards.length, 0, "Lv.1 的奇遇橙折到蓝档，而蓝档现在走碎片");
    assert.strictEqual(globalThis.rarityShardTotal("blue"), globalThis.SHARD_YIELD.blue, "奇遇道具的橙同样折成蓝档碎片");
    /* 定向发放是承诺过的口子：章节补发与升级解锁与等级无关，门槛不许插手，也不走碎片 */
    GAME.unlockedCards = [];
    GAME.shards = {};
    globalThis.ensureCardOwned(GAME.cardMap.orange6.id, 1, false);
    assert.strictEqual(GAME.unlockedCards[0].rarity, "orange", "定向发的橙卡不能被门槛换掉");
    assert.deepStrictEqual(GAME.shards, {}, "定向发放不产碎片");
});

/* ---------------- 🔺 灵魂镌刻：整局 3 次、按等级放行、刻不进就改成本场锋芒 ---------------- */
test("灵魂镌刻两段式：第 2 次要 10 级、第 3 次要 16 级，未到火候的那发不空转", () => {
    realDataWorld();
    startRealBattle();
    const card = () => U.deepClone(GAME.cardMap.purple23);
    const play = () => {
        GAME.hand = [card()]; GAME.selectedCardIndex = 0;
        GAME.playedThisTurn = 0; GAME.busy = false;
        GAME.player.mp = GAME.player.mpMax;
        globalThis.useSelectedCard(0);
    };
    /* 徽标读法先行：cap 仍是整局 3 次，等级未达时报「下次需 Lv.10」 */
    const meter = globalThis.permBudget(GAME.cardMap.purple23);
    assert.strictEqual(meter.cap, 3, "整局额度不因等级门槛而变化");
    assert.strictEqual(meter.left, 1, "Lv.1 只解锁了第 1 次");
    assert.strictEqual(meter.nextNeed, 0, "还有可用次数时不报门槛");
    play();
    assert.strictEqual(GAME.player.permUses.purple23, 1, "第 1 次应当刻进永久");
    assert.ok(Math.abs(GAME.player.perm.crit - 0.1) < 1e-9, `永久暴击应 +10%：${GAME.player.perm.crit}`);
    assert.ok(!GAME.player.statuses.critUp, "刻进永久的那一次不该再附赠临时锋芒");

    const gated = globalThis.permBudget(GAME.cardMap.purple23);
    assert.strictEqual(gated.left, 0);
    assert.strictEqual(gated.exhausted, false, "只是等级没到，不是整局刻满");
    assert.strictEqual(gated.nextNeed, 10);
    assert.match(globalThis.permMeterText(gated), /下次需 Lv\.10/, "徽标要说清是等级拦的，不是到顶了");
    play();
    assert.strictEqual(GAME.player.permUses.purple23, 1, "等级没到的那次不许占永久份额");
    assert.ok(Math.abs(GAME.player.perm.crit - 0.1) < 1e-9, "永久暴击不许偷涨");
    assert.ok(GAME.player.statuses.critUp && GAME.player.statuses.critUp.permanent, "应转为只亮一战的锋芒（战斗中不衰减）");
    assert.strictEqual(GAME.player.statuses.critUp.percent, 0.3);
    assert.ok(GAME.hand.length === 0 && GAME.playedThisTurn >= 1, "降级形态照常出牌，不是被拒");
    /* 15%（等级 5 + 永久 10）+ 临时 30% */
    assert.ok(Math.abs(globalThis.getEffective(GAME.player).crit - 0.45) < 1e-9, `${globalThis.getEffective(GAME.player).crit}`);

    GAME.player.level = 10; globalThis.recalcPlayerStats();
    play();
    assert.strictEqual(GAME.player.permUses.purple23, 2, "10 级起第 2 次刻得进");
    GAME.player.level = 15; globalThis.recalcPlayerStats();
    play();
    assert.strictEqual(GAME.player.permUses.purple23, 2, "第 3 次要 16 级，15 级只能走锋芒");
    GAME.player.level = 16; globalThis.recalcPlayerStats();
    play();
    assert.strictEqual(GAME.player.permUses.purple23, 3, "16 级刻满第 3 次");
    assert.ok(Math.abs(GAME.player.perm.crit - 0.3) < 1e-9, `紫档 30% 正好叠满：${GAME.player.perm.crit}`);
    /* 刻满之后：永久不再动，每次出牌都是一发本场锋芒，且玩家暴击仍被硬上限收住 */
    GAME.player.statuses = {};
    play();
    assert.strictEqual(GAME.player.permUses.purple23, 3, "整局份额已用尽");
    assert.ok(Math.abs(globalThis.getEffective(GAME.player).crit - 0.8) < 1e-9, "等级+永久+锋芒照样封顶 80%");
});

test("首领的永久庇护按 permRarity 封顶，并且不再顺手回满血蓝", () => {
    freshWorld();
    startSimpleBattle();
    const enemy = GAME.enemies[0];
    const skill = { name: "金铃清鸣", effect: "cleanse_player_and_permanent", permRarity: "blue", atkUpPercent: 0.05, defUpPercent: 0.05 };
    GAME.player.hp = 1; GAME.player.mp = 0;
    /* 每场开战首领灵力回满，不封顶就是一条可以反复打的挂机线：蓝档 30% ÷ 5% = 6 次 */
    for (let i = 0; i < 6; i++) globalThis.handleEnemyEffect(enemy, skill, skill.effect);
    assert.strictEqual(GAME.player.hp, 1, "「解除负面 + 永久增益」不该顺手回满生命");
    assert.strictEqual(GAME.player.mp, 0, "灵力同样不回");
    assert.ok(Math.abs(GAME.player.perm.atkPercent - 0.3) < 1e-9, `${GAME.player.perm.atkPercent}`);
    assert.ok(Math.abs(GAME.player.perm.defPercent - 0.3) < 1e-9, `${GAME.player.perm.defPercent}`);
    globalThis.handleEnemyEffect(enemy, skill, skill.effect);
    assert.ok(Math.abs(GAME.player.perm.defPercent - 0.3) < 1e-9, "第 7 次还在叠防御");
});


test("过所王不吃本章王座结界：他是上一界的王，本界的领袖拦不到他", () => {
    gateWorld(15);                       /* 两位鼠宫领袖都在世 → 鼠王座本应锁着 */
    const st = gateStubs({});
    const savedWander = GAME.wanderingKing;
    try {
        GAME.wanderingKing = "rat_king";
        assert.strictEqual(GAME.battleActive, false);
        assert.strictEqual(globalThis.startBattleOnMap("rat_king", { zid: "rat", entityId: "k1" }), false,
            "本界的王座结界不许被绕开——否则领袖就白设了");
        const blocked = globalThis.GameLog.entries.at(-1);
        assert.ok(/王座还被守卫结界/.test(blocked.msg), blocked.msg);

        GAME.battleActive = false; GAME.busy = false;
        globalThis.GameLog.entries.length = 0;
        /* 同一位王站在下一界的路上（ctx.zid 是本界）：结界不该伸手管别人的王 */
        assert.strictEqual(globalThis.startBattleOnMap("rat_king",
            { zid: "ox", entityId: "exile_1", exiledKing: true }), true, "过所王该直接开战");
        assert.ok(GAME.battleActive, "过所王没开成战");
        assert.strictEqual(GAME.enemies[0].id, "rat_king");
        assert.ok(!GAME.enemies[0]._chapterScale, "过所王按出身章节算：他站进下一界不该被顺手放大");
    } finally {
        GAME.wanderingKing = savedWander;
        gateRelease(st);
    }
});

/* ---------------- 🎭 流派共鸣：流派必须在结算里认账（T1-A） ---------------- */
test("🎭 共鸣阈值：6 张 ×1.1、10 张 ×1.25、5 张不亮档，🌟 永久派整派豁免", () => {
    const syn = globalThis.synergyForSchool;
    assert.strictEqual(syn("atk", 5).mul, 1, "5 张不许提前吃到加成");
    assert.strictEqual(syn("atk", 6).mul, 1.1);
    assert.strictEqual(syn("atk", 9).mul, 1.1, "9 张仍是低档，别越档");
    assert.strictEqual(syn("atk", 10).mul, 1.25);
    assert.strictEqual(syn("atk", 30).mul, 1.25, "封顶：10 张以上不再叠第三档");
    assert.strictEqual(syn("atk", 4).next, 2, "差几张要数得出来，配卡摘要靠它");
    assert.strictEqual(syn("atk", 10).next, null, "已满顶不该再报目标");
    /* 永久那份加成由 PERM_BANDS 整局预算封顶，共鸣放大它等于绕预算——所以整派不吃 */
    const perm = syn("perm", 12);
    assert.strictEqual(perm.mul, 1);
    assert.strictEqual(perm.locked, true);
});

test("🎭 共鸣的账开战算一次：牌库快照 + 伤害真的放大 + 预估同口径", () => {
    freshWorld();
    const mk = (patch) => Object.assign(U.deepClone(GAME.cardMap.c1), patch);
    /* 6 张同流派（c1 没有状态/护盾/回复字段 → 归 🗡️ 直伤） */
    GAME.unlockedCards = [0, 1, 2, 3, 4, 5].map(() => mk({}));
    GAME.deployedCards = [0, 1, 2, 3, 4, 5].map(() => mk({ name: "直伤" + 0, damage: 100 }));
    assert.strictEqual(globalThis.prepareBattleDeck(), true);
    assert.strictEqual(GAME.schoolCounts.atk, 6, "开战没按部署区算流派账");

    const card = mk({ name: "百击", damage: 100, extraDamagePercent: undefined, percent: undefined });
    GAME.enemies = [{ name: "木桩", hp: 9999, hpMax: 9999, atk: 0, def: 0, crit: 0, dodge: 0, statuses: {} }];
    const enemy = GAME.enemies[0];
    mockRandom(() => 0.99);            // 不暴击、不闪避：只剩共鸣这一个变量
    try {
        GAME.player.statuses = {};
        const before = enemy.hp;
        globalThis.damageEnemyByCard(GAME.player, enemy, card, { isSingle: true });
        assert.strictEqual(before - enemy.hp, 110, "6 张直伤该把 100 点固定伤害打成 110");
        const last = globalThis.GameLog.entries.at(-1);
        assert.ok(/🎭 .*×1\.1/.test(last.msg), `伤害明细没印出共鸣档：${last.msg}`);

        GAME.schoolCounts = { atk: 10 };
        const est = globalThis.estimateDamage(GAME.player, enemy, card);
        assert.strictEqual(est.base, 125, "预估必须与结算同口径（×1.25）");
        assert.ok(est.lines.join("\n").includes("流派共鸣"), "预估没交代这一档从哪来");
    } finally { unmockRandom(); }
});

test("🎭 共鸣放大治疗 / 护盾 / 回蓝，但绝不延长回合数", () => {
    freshWorld();
    const mk = (patch) => Object.assign(U.deepClone(GAME.cardMap.c1), patch);
    const p = GAME.player;

    GAME.schoolCounts = { sustain: 10 };
    p.hp = 10; p.mp = 0;
    globalThis.executeSkillCard(mk({ type: "skill", heal: 30, mpRecover: 10 }), []);
    assert.strictEqual(p.hp, 48, "治疗 30 ×1.25 取整 38：10 + 38");
    assert.strictEqual(p.mp, 13, "回蓝 10 ×1.25 取整 13");

    GAME.schoolCounts = { guard: 6 };
    globalThis.executeDefenseCard(mk({ type: "defense", shield: 20, dur: 2 }));
    assert.strictEqual(p.statuses.shield.value, 22, "护盾 20 ×1.1 = 22");
    assert.strictEqual(p.statuses.shield.dur, 2, "共鸣只放大数值，dur 是状态机的账，不许动");
});

test("🎭 共鸣放大状态强度：percent 涨、回合数与触发概率一个都不涨", () => {
    freshWorld();
    const mk = (patch) => Object.assign(U.deepClone(GAME.cardMap.c1), patch);
    GAME.enemies = [{ name: "毒靶", hp: 500, hpMax: 500, atk: 0, def: 0, crit: 0, dodge: 0, statuses: {} }];
    const enemy = GAME.enemies[0];
    GAME.schoolCounts = { debuff: 10 };
    globalThis.executeSkillCard(mk({ type: "skill", dur: 3, applyStatusEnemy: { poison: 0.08, bleed: { percent: 0.1, chance: 0.5 } } }), [0]);
    assert.strictEqual(enemy.statuses.poison.percent, 0.1, "0.08 ×1.25 应落在中毒强度上");
    assert.strictEqual(enemy.statuses.poison.dur, 3, "毒的回合数不该被共鸣拉长");
    assert.strictEqual(enemy.statuses.bleed.percent, 0.125);
    assert.strictEqual(enemy.statuses.bleed.chance, 0.5, "触发概率不是「这张卡产出的量」，放大它等于偷改命中");
});

test("🎭 共鸣只认牌库快照：没建库（schoolCounts 空）时一张卡的数值都不该变", () => {
    freshWorld();
    const mk = (patch) => Object.assign(U.deepClone(GAME.cardMap.c1), patch);
    GAME.schoolCounts = {};
    GAME.deployedCards = [];
    const p = GAME.player;
    p.hp = 10;
    globalThis.executeSkillCard(mk({ type: "skill", heal: 30 }), []);
    assert.strictEqual(p.hp, 40, "没成型就该原样结算——旧档/旧测试路径不许被顺手加强");
});

/* ============ 🗺 读图卡：地图事实进结算 ============ */
test("🗺 踏灰与暗处习眼：本界的烧痕与灯数真的进结算，预估同源，出了本界就没有本界", () => {
    freshWorld();
    const ash = realCard("ash_tread"), dark = realCard("dark_sight");
    assert.ok(ash && ash.ashPer && dark && dark.darkPer, "前置：真卡池里这两张读图卡没带读图字段——上面那句「拿真卡打」就是空的");
    GAME.player.atk = 100;
    GAME.schoolCounts = {};
    GAME.chapterZodiac = null;
    GAME.mapEncounter = { zid: "zi" };
    GAME.mapState = { zi: { burned: [], inv: { lamp: 8 } }, wu: { burned: [], inv: { lamp: 0 } } };
    const hit = (card) => {
        const e = { name: "木桩", hp: 999999, hpMax: 999999, atk: 0, def: 0, res: 0, crit: 0, dodge: 0, statuses: {}, _skillCd: [] };
        GAME.enemies = [e];
        globalThis.damageEnemyByCard(GAME.player, e, card, { isSingle: true });
        return 999999 - e.hp;
    };
    mockRandom(() => 0.99);          // 不暴击；木桩无闪避无防御：只剩读图这一个变量
    try {
        assert.strictEqual(hit(ash), 180, "干净地上的踏灰就该按卡面 180% 打");
        GAME.mapState.zi.burned = new Array(18).fill(0);
        assert.strictEqual(hit(ash), 210, "18 格烧痕＝3 档 ×10%，该把 180 打成 210");
        GAME.mapState.zi.burned = new Array(120).fill(0);
        assert.strictEqual(hit(ash), 220, "烧痕增伤必须封顶在卡面写的 40%");
        assert.strictEqual(hit(dark), 116, "灯 8 盏＝缺 2 盏＝1 档 ×6%，卡面 110% 该打成 116");
        GAME.mapState.zi.inv.lamp = 0;
        assert.strictEqual(hit(dark), 140, "全黑的一界该顶到卡面上限 30%");
        GAME.mapState.zi.inv.lamp = 10;
        assert.strictEqual(hit(dark), 110, "灯满就不该有增伤——这张卡买的是「暗」，不是白送");
        const est = globalThis.estimateDamage(GAME.player, GAME.enemies[0], dark);
        assert.strictEqual(est.base, 110, "预估必须与结算读同一份灯账");
        GAME.mapState.zi.inv.lamp = 0;
        assert.strictEqual(globalThis.estimateDamage(GAME.player, GAME.enemies[0], dark).base, 140, "预估漏算读图增伤就是打脸");

        GAME.mapEncounter = { zid: "wu" };
        assert.strictEqual(hit(ash), 180, "上一界烧的草不该记在这一界头上");
        GAME.mapEncounter = null;
        assert.strictEqual(hit(dark), 110, "非地图遭遇没有「本界」，两份事实都得读成 0");
    } finally { unmockRandom(); GAME.mapEncounter = null; GAME.mapState = {}; }
});

test("🕳️ 洞中回响：多压的那两拍只认「这一仗对面真是镇洞妖」", () => {
    freshWorld();
    const card = realCard("cave_echo");
    assert.ok(card && card.doorEchoCd, "前置：真卡池里没有带 doorEchoCd 的这张卡");
    GAME.schoolCounts = {};
    const foe = () => ({ name: "镇洞妖", hp: 9999, hpMax: 9999, atk: 0, def: 0, crit: 0, dodge: 0, statuses: {}, mp: 20, mpMax: 20, _skillCd: [3], skills: [{ name: "洞咬", mpCost: 5 }] });
    GAME.lastBattleOpts = {};
    GAME.enemies = [foe()];
    globalThis.executeSkillCard(card, [0]);
    assert.strictEqual(GAME.enemies[0]._skillCd[0], 4, "对手不是镇洞妖时只延长卡面写的 1 回合");
    assert.strictEqual(GAME.enemies[0].mp, 17, "drainMpPercent 15% 该抽走 20 点灵力里的 3 点");
    GAME.lastBattleOpts = { doorGuard: true };
    GAME.enemies = [foe()];
    globalThis.executeSkillCard(card, [0]);
    assert.strictEqual(GAME.enemies[0]._skillCd[0], 6, "镇洞妖那一仗该多压 doorEchoCd 那 2 拍");
    GAME.lastBattleOpts = {};
});

/* ============ ⚔️ 连击 × 暴击（20 项「各补核心卡」）============
   这两族在引擎里都不买倍率：段数买的是「判定次数」——每一段独立摇一次暴击、独立摇一次触发，
   代价是每一段也各扣一次减法防御、各可能被闪避一次。卡面那句「每一段都独立判定」是这套机制
   的全部卖点，所以拿真卡打一遍：它一旦退化成一句文案，帮助里那段就说明明是骗人。 */
test("⚔️ 段数真的各判一次：两段卡摇两次暴击，第二段踩着第一段挂上的流血打", () => {
    freshWorld();
    const twin = realCard("twin_bite"), spiral = realCard("spiral_cuts"), shower = realCard("shower_steps");
    assert.ok(twin && spiral && shower, "前置：真卡池里没有这三张连击卡（20 项那一步没落地）");
    [twin, spiral, shower].forEach((c) => {
        assert.ok(Number(c.hits) >= 2 && c.proc && c.proc.status,
            `${c.id} 没同时带 hits 与 proc：段数不独立摇触发，连击就只是把同一刀切成几段`);
    });
    GAME.player.atk = 100;
    GAME.schoolCounts = {};
    GAME.battleActive = true;
    const dummy = (over) => Object.assign({ name: "木桩", hp: 1000, hpMax: 1000, atk: 0, def: 0, res: 0, crit: 0, dodge: 0, statuses: {}, _skillCd: [] }, over || {});
    const run = (card, foe, vals) => {
        GAME.enemies = [foe];
        GAME.stats = { crits: 0 };
        mockRandom(() => vals);
        try { globalThis.executeAttackCard(card, [0]); } finally { unmockRandom(); }
        return 1000 - foe.hp;
    };
    /* 全摇不中：不暴击、不触发 → 只剩两段干净的 70% */
    assert.strictEqual(run(twin, dummy(), 0.99), 140, "两段各 70% 打不出 140 = 段数没有各算一次");
    assert.strictEqual(GAME.stats.crits, 0, "0.99 那一掷不该算成暴击");
    /* 全摇中：暴击按段摇两次（stats.crits = 段数），第二段还吃到第一段挂上的流血 5%×1000 */
    assert.strictEqual(run(twin, dummy(), 0), 71 + 71 + 50, "第二段没吃到第一段挂上的流血 = 触发不是按段判的");
    assert.strictEqual(GAME.stats.crits, twin.hits, "整张卡只摇了一次暴击：卡面那句「每一口都独立判定」就成了文案");
    /* 代价那一头：同一份总倍率切成两段，减法防御就扣两次——这条不写进帮助，玩家只看见"段数很帅" */
    const twoSegments = run(twin, dummy({ def: 60 }), 0.99);
    const oneSegment = run({ name: "同倍率单段", type: "attack", targetType: "single", rarity: "white", percent: 140, mpCost: 3 }, dummy({ def: 60 }), 0.99);
    assert.ok(twoSegments < oneSegment, `多段不再各扣一次防御（两段 ${twoSegments} vs 单段 ${oneSegment}）：卡面上没写的代价被抹掉了`);
    assert.strictEqual(oneSegment, 80, "单段 140% 打 60 防该是 80：上面那条比较的基准先要站得住");
});

test("🎯 暴击这一族：增益真进暴击那一掷，而同一种增益后手覆盖前手（两杯药不叠加）", () => {
    freshWorld();
    const rally = realCard("white26"), focus = realCard("edge_focus"), sovereign = realCard("sovereign_aim");
    assert.ok(rally && focus && sovereign, "前置：鼓舞／凝锋／君临 这三张不齐，三档阶梯无从谈起");
    [[rally, "white"], [focus, "blue"], [sovereign, "purple"]].forEach((pair) => {
        const c = pair[0];
        assert.strictEqual(c.rarity, pair[1], `${c.id} 的档位挪了：三档阶梯的口径要跟着改`);
        assert.ok(c.type === "skill" && c.targetType === "self" && c.applyStatus && c.applyStatus.critUp,
            `${c.id} 不再是「自身暴击增益」那一张`);
    });
    assert.ok(focus.applyStatus.critUp > rally.applyStatus.critUp && sovereign.applyStatus.critUp > focus.applyStatus.critUp,
        "三档暴击增益不递增 = 贵的那张没换来东西");
    GAME.player.atk = 100;
    GAME.schoolCounts = {};
    GAME.stats = { crits: 0 };
    const swing = () => {
        const e = { name: "木桩", hp: 99999, hpMax: 1000, atk: 0, def: 0, res: 0, crit: 0, dodge: 0, statuses: {}, _skillCd: [] };
        GAME.enemies = [e];
        mockRandom(() => 0.5);
        try { globalThis.damageEnemyByCard(GAME.player, e, GAME.cardMap.c1, { isSingle: true }); } finally { unmockRandom(); }
        return GAME.stats.crits;
    };
    assert.strictEqual(swing(), 0, "Lv.1 面板暴击只有 5%，0.5 那一掷不该中");
    globalThis.executeSkillCard(focus, []);
    assert.strictEqual(GAME.player.statuses.critUp.percent, 0.55, "凝锋没把 55% 挂到身上");
    assert.strictEqual(swing(), 1, "0.05 + 0.55 该让 0.5 这一掷中：凝锋的增益没进暴击那一掷");
    /* 同键覆盖：先淡后浓是抬，反过来就是把面板踩回去——帮助里那句「两杯药不叠加」靠的是这个行为 */
    globalThis.executeSkillCard(sovereign, []);
    assert.strictEqual(GAME.player.statuses.critUp.percent, 0.7, "君临盖不住鼓舞那一档：同一种增益该取后手");
    globalThis.executeSkillCard(rally, []);
    assert.strictEqual(GAME.player.statuses.critUp.percent, 0.4, "喝下更淡的那杯时面板该被踩回 40%——这正是别乱顺序的理由");
    /* 硬顶 80%：溢出那一截不生效，卡面「越贴近上限、溢出那一截不生效」靠的是它 */
    GAME.player.crit = 0.5;
    globalThis.executeSkillCard(sovereign, []);
    assert.strictEqual(globalThis.getEffective(GAME.player).crit, 0.8, "0.5 + 0.7 该被硬顶削到 0.8，不是 1.2");
});

/* =========================================================
 * ✊ 猜拳（2026-10-07，作者拍「2+3+5」）
 * 尺的口径：赌局只许改「打不打 / 怎么起手」，一刀一盾的结算里不许出现手势。
 * 地图侧自己的那道闸（六道旗标、yielded 拦不拦路）由 map-engine 那份真跑，
 * 这里只管 battle 读到的那一个返回值，所以 GameMap 是一副记账桩。
 * ========================================================= */
function gambleWorld(level) {
    realDataWorld();
    GAME.player.level = level;
    const whites = GAME.cardsAll.filter((c) => c.rarity === "white").slice(0, 15);
    GAME.unlockedCards = whites.map((c) => U.deepClone(c));
    GAME.deployedCards = whites.map((c) => U.deepClone(c));
    globalThis.GameLog.entries.length = 0;
    /* 盘只有一副：上一段留着的询问会把我这一段挡在门外，断言就成了空转。
       交一枚盘外的手是最干净的清台——resolveGamble 进门第一件事就是作废 pending，
       而它认不出这枚手势，所以既不会开战也不会替上一段答题 */
    globalThis.resolveGamble("flush");
}
function gambleStubs(opts) {
    opts = opts || {};
    const st = { asks: [], gambled: [], away: [], rearmed: [] };
    st.origUI = globalThis.GameUI;
    st.origMap = globalThis.GameMap;
    globalThis.GameUI = opts.noUI ? undefined : {
        askGamble: (req) => st.asks.push(req),
        askLevelChallenge: () => { throw new Error("猜拳不该走等级风险确认那条弹窗"); }
    };
    globalThis.GameMap = {
        gambleGate: () => opts.gateOpen === false ? false : true,
        markGambled: (id) => st.gambled.push(id),
        markGambledAway: (id) => st.away.push(id),
        rearmEncounter: (id) => { st.rearmed.push(id); return opts.lost ? false : true; }
    };
    return st;
}
function gambleRelease(st) {
    unmockRandom();
    globalThis.GameUI = st.origUI;
    globalThis.GameMap = st.origMap;
    GAME.battleActive = false;
    GAME.busy = false;
}
/* 它出的是手势盘上第一枚，靠本轮第一次 Math.random 定（openGamble 一路不吃随机）；
   之后的洗牌、组怪一律走 0.5，好让两次对照跑落在同一条随机流上 */
const RIG = { fist: 0, claw: 0.34, palm: 0.9 };
function rigEnemy(it) {
    let n = 0;
    mockRandom(() => (n++ === 0 ? RIG[it] : 0.5));
}
const snap = () => ({
    hand: GAME.hand.length, handMax: GAME.handMax,
    foe: GAME.enemies.map((e) => [e.name, e.hpMax, e.atk, e.def].join("/")).join("|"),
    me: [GAME.player.hpMax, GAME.player.atk, GAME.player.def, GAME.player.crit, GAME.player.dodge].join("/"),
    tempo: [GAME.playCardsLimit, GAME.drawPerTurn].join("/")
});

test("✊ 手势盘是一个闭合的三循环：九种对撞各归其位，盘外的手一律不判", () => {
    const keys = Object.keys(globalThis.GESTURES);
    assert.deepStrictEqual(keys.slice().sort(), ["claw", "fist", "palm"],
        "手势盘不是三枚了：猜拳的「三下就定」是这一手的全部前提");
    let win = 0, lose = 0, tie = 0;
    keys.forEach((a) => keys.forEach((b) => {
        const v = globalThis.judgeGesture(a, b);
        assert.ok(v === 1 || v === 0 || v === -1, `${a} 对 ${b} 判出了 ${v}：三枚手势不许有第三种收场`);
        if (v === 1) win++; else if (v === -1) lose++; else tie++;
    }));
    assert.deepStrictEqual([win, lose, tie], [3, 3, 3], "九种对撞该是三赢三输三平");
    keys.forEach((a) => keys.forEach((b) => {
        if (a !== b) assert.strictEqual(globalThis.judgeGesture(a, b), -globalThis.judgeGesture(b, a),
            `${a} 与 ${b} 两边都不赢或两边都赢：这不是环，是偏序`);
    }));
    keys.forEach((k) => {
        assert.strictEqual(keys.filter((o) => o !== k && globalThis.judgeGesture(k, o) === 1).length, 1,
            `${k} 赢的不止一枚：一枚手势吃掉两枚，盘就塌成单边了`);
        assert.strictEqual(keys.filter((o) => o !== k && globalThis.judgeGesture(k, o) === -1).length, 1,
            `${k} 输的不止一枚：同上，反过来塌`);
    });
    [null, undefined, "", "rock", "fists"].forEach((bad) => {
        assert.strictEqual(globalThis.judgeGesture(bad, "fist"), null, `盘外的手 ${String(bad)} 也判出了胜负`);
        assert.strictEqual(globalThis.judgeGesture("fist", bad), null, `对面递来盘外的手 ${String(bad)} 也判出了胜负`);
    });
    /* 它出手永远落在盘上：三个端点都点得出三枚之一，不会漏一个 undefined 出来 */
    [0, 0.5, 0.999999].forEach((r) => {
        mockRandom(() => r);
        try {
            assert.ok(globalThis.GESTURES[globalThis.enemyGesture()], `随机流 ${r} 让它伸出了一只盘外的手`);
        } finally { unmockRandom(); }
    });
});

/* ---------- ✊ 三局两胜（2026-10-22 作者拍「只做界兽那一手，不给玩家选」） ----------
   两把尺分开：这把量「收口的规矩与赔率」，下一把量「弹窗真的一局一局挂着」。 */
test("✊ 三局两胜的收口规矩：平局不记分、先下两局者收、五手封顶按局数判", () => {
    const J = globalThis.judgeMatch;
    assert.strictEqual(globalThis.MATCH_WINS, 2, "拿下两局就收口：改成三局才收，界兽那一手的赔率尺全要重算");
    assert.strictEqual(globalThis.MATCH_CAP, 5,
        "五手封顶是这副 static 弹窗的唯一逃生口（没有「关掉」按钮），改了它就得同步改点数的文案");

    /* 每一行 = 一串手数 → 收到第几手、比分、判给谁、收没收口。
       verdict 用 1/-1/0（赢/输/平），与 judgeGesture 同一个符号口径，不许自造第二套枚举 */
    const table = [
        [[], { you: 0, it: 0, hands: 0, verdict: 0, finished: false }],
        [[1], { you: 1, it: 0, hands: 1, verdict: 0, finished: false }],
        [[0], { you: 0, it: 0, hands: 1, verdict: 0, finished: false }],
        [[1, 1], { you: 2, it: 0, hands: 2, verdict: 1, finished: true }],
        [[-1, -1], { you: 0, it: 2, hands: 2, verdict: -1, finished: true }],
        [[1, 0, 1], { you: 2, it: 0, hands: 3, verdict: 1, finished: true }],
        [[1, -1, 1], { you: 2, it: 1, hands: 3, verdict: 1, finished: true }],
        [[-1, 1, -1], { you: 1, it: 2, hands: 3, verdict: -1, finished: true }],
        [[1, -1, 0, -1], { you: 1, it: 2, hands: 4, verdict: -1, finished: true }],
        /* 平局只占一手、不进比分：连平五手才是这场唯一的平 */
        [[0, 0, 0, 0, 0], { you: 0, it: 0, hands: 5, verdict: 0, finished: true }],
        [[1, 0, 0, 0, 0], { you: 1, it: 0, hands: 5, verdict: 1, finished: true }],
        [[0, 0, 0, 0, -1], { you: 0, it: 1, hands: 5, verdict: -1, finished: true }],
        [[1, 0, 0, 0, -1], { you: 1, it: 1, hands: 5, verdict: 0, finished: true }],
        /* 打满五手却没人拿下两局：按拿下的局数判，同分才算平 */
        [[1, -1, 1, -1, -1], { you: 2, it: 1, hands: 3, verdict: 1, finished: true }]
    ];
    table.forEach(([hands, want]) => {
        assert.deepStrictEqual(J(hands), want, `${JSON.stringify(hands)} 判成了 ${JSON.stringify(J(hands))}，该是 ${JSON.stringify(want)}`);
    });

    /* 收口就是收口：越过那一手再往下数，比分能把已经判完的这场改口 */
    [-1, 0, 1].forEach((extra) => {
        const done = J([1, 1]);
        assert.deepStrictEqual(J([1, 1, extra]), done,
            `已收口的那场后面补了一手 ${extra} 就变了判法：越过收口继续累加，等于 2:0 之后被追成平`);
        assert.strictEqual(J([1, 1, extra]).hands, 2, "点数该停在收口那一手，弹窗上写「共几手」吃的就是这个数");
    });
    /* 五手封顶这道闸只管"不许打不完"：喂到第六手仍然收口，不许因为越过 MATCH_CAP 就回一句"还没打完" */
    [1, 0, -1].forEach((extra) => {
        const capped = J([1, 0, 0, 0, 0].concat(extra));
        assert.strictEqual(capped.finished, true,
            `打满五手之后再补一手 ${extra} 就变成"还没打完"：那这副 static 弹窗真能把人挂上去`);
    });

    /* 赔率是穷举出来的，不是感觉出来的：五手全序 3^5=243 条，每条等概率（它每手独立三选一）。
       中途收口那条序与它的全部延伸判同一个收场，所以直接铺满五手再喂给 judgeMatch，
       拿到的就是按深度加权过的分布——不必自己乘 3^(5-深度)，也不需要知道它在哪一手收的口。 */
    const three = [1, 0, -1];
    const tally = { win: 0, lose: 0, tie: 0 };
    const ends = {};
    for (let n = 0; n < 243; n++) {
        const seq = [];
        for (let k = 0, x = n; k < 5; k++, x = Math.floor(x / 3)) seq.push(three[x % 3]);
        const m = J(seq);
        assert.strictEqual(m.finished, true, `${JSON.stringify(seq)} 打满五手还没收口：封顶那道闸漏了`);
        tally[m.verdict > 0 ? "win" : m.verdict < 0 ? "lose" : "tie"]++;
        ends[m.hands] = (ends[m.hands] || 0) + 1;
    }
    assert.deepStrictEqual(tally, { win: 111, lose: 111, tie: 21 },
        `243 条手序的收场账变了（现为 ${JSON.stringify(tally)}）：赢面 111/243≈45.7% 是界兽那一手的全部彩头，动了它掉落期望就得重算`);
    assert.strictEqual(tally.win + tally.lose + tally.tie, 243, "手序总数不是 243：穷举的分母塌了，上面的赔率一律不作数");
    assert.deepStrictEqual(ends, { 2: 54, 3: 72, 4: 54, 5: 63 },
        `各手收口的条数变了（现为 ${JSON.stringify(ends)}）：弹窗上「第 N / 最多 5 手」的点数字吃的是这本账`);
    /* 对照一局定那一版：三三平，81 : 81 : 81。平局从 81 条压到 21 条，多出来的全归赢与输两头 */
    assert.ok(tally.win > 81 && tally.lose > 81 && tally.tie < 81,
        "三局两胜没把平局吃掉：那这一场和直接掷一局有什么区别");
});

test("✊ 界兽那一手真的一局一局打：盘挂着、比分写回弹窗、收口才回调一次", () => {
    gambleWorld(5);
    const st = gambleStubs({});
    st.closes = 0;
    globalThis.GameUI.closeGamble = () => { st.closes++; };
    let drawn = 0, over = 0;
    /* 队列式骰子：一手只许取一个数。多要一次不报错、记下来——
       报错会把「谁摇了这一下」淹在堆栈里，计数能直接指出是第几手偷偷摇了两回 */
    const queue = (vals) => { drawn = 0; mockRandom(() => (drawn < vals.length ? vals[drawn++] : (over++, 0.5))); };
    const answers = [];
    const mkReq = () => ({
        kind: "beast", label: "🐢 渚龟", bestOf: 3,
        title: "🐢 渚龟 拦下你：先来一手？", ask: "三下就定。", stake: "赌注：……",
        onAnswer: (verdict, you, it, series) => answers.push({ verdict, you, it, series })
    });
    try {
        /* ① 两局连下：第二手就收口，不该再问第三手，也只回调一次 */
        assert.strictEqual(globalThis.openGamble(mkReq()), true);
        assert.strictEqual(st.asks.length, 1, "开盘只问一句");
        assert.strictEqual(st.closes, 0, "开盘不许顺手收盘：那玩家还没看见牌");
        queue([RIG.claw, RIG.claw]);      /* 我出拳、它两次都出爪：拳砸爪 */
        assert.strictEqual(globalThis.resolveGamble("fist"), true, "第一手该被收下");
        assert.strictEqual(st.asks.length, 2, "整场没打完就该接着问下一手");
        assert.strictEqual(st.closes, 0, "中途那一手不许收弹窗：同一拍里 hide→show 会和 Bootstrap 打架");
        assert.strictEqual(answers.length, 0, "比分还没定，不该有人替我答完整场");
        assert.match(st.asks[1].ask, /第 1 手/, `中间那行要写刚打完的是第几手：${st.asks[1].ask}`);
        assert.match(st.asks[1].ask, /你 1 : 0/, `中间那行要写比分：${st.asks[1].ask}`);
        assert.match(st.asks[1].title, /第 2 \/ 最多 5 手/, `标题要点数：${st.asks[1].title}`);
        assert.strictEqual(st.asks[1].kind, "beast", "中途那一问把赌局身份丢了：调用方的 onAnswer 是认这一手的");
        assert.strictEqual(globalThis.openGamble(mkReq()), false, "盘只有一副，中场不该接第二问");
        assert.strictEqual(st.asks.length, 2, "被挡回去的第二问不该留下痕迹");
        assert.strictEqual(globalThis.resolveGamble("fist"), true, "第二手也拿下");
        assert.strictEqual(answers.length, 1, "整场只许回调一次");
        assert.strictEqual(answers[0].verdict, 1, "两局连下该判我赢");
        assert.deepStrictEqual(answers[0].series, { you: 2, it: 0, hands: 2, verdict: 1, finished: true },
            "递回给地图层的记分不对：掉落与那句真账都吃这一本");
        assert.strictEqual(st.closes, 1, "收口才收盘，且只关一次");
        assert.strictEqual(st.asks.length, 2, "赢了就不许再问第三手");
        assert.strictEqual(drawn, 2, "一手只摇一次骰子：两局该取两个数");
        assert.strictEqual(over, 0, `骰子被多摇了 ${over} 次：有一手偷偷摇了两回，赔率尺就不作数了`);
        assert.strictEqual(globalThis.resolveGamble("fist"), false, "盘已收：这一脚没有赌局接得住");

        /* ② 两局皆失：判它赢，收口同样只有一次回调 */
        answers.length = 0;
        let a0 = st.asks.length;
        assert.strictEqual(globalThis.openGamble(mkReq()), true);
        queue([RIG.claw, RIG.claw]);      /* 我出掌、它出爪：爪裂掌，连输两局 */
        globalThis.resolveGamble("palm");
        assert.strictEqual(answers.length, 0, "只输了一局就该接着问");
        assert.match(st.asks.at(-1).ask, /你 0 : 1/);
        globalThis.resolveGamble("palm");
        assert.strictEqual(answers.length, 1);
        assert.strictEqual(answers[0].verdict, -1, "两局皆失该判它赢：界兽那一手的碎片就得留给赢家");
        assert.strictEqual(answers[0].series.hands, 2);
        assert.strictEqual(st.asks.length - a0, 2, "两局收口只该多问两手");
        assert.strictEqual(st.closes, 2, "每整场只关一次盘");

        /* ③ 连平五手：平局不记分，打满封顶才算平，弹窗得一路问到第五手 */
        answers.length = 0;
        a0 = st.asks.length;
        assert.strictEqual(globalThis.openGamble(mkReq()), true);
        queue([0, 0, 0, 0, 0]);           /* 我出拳、它也出拳：五手同一只手 */
        for (let i = 0; i < 4; i++) assert.strictEqual(globalThis.resolveGamble("fist"), true, `第 ${i + 1} 手平局该被收下`);
        assert.strictEqual(answers.length, 0, "四平局还没到封顶那一手，不许提前判平");
        assert.strictEqual(st.asks.length - a0, 5, "五手平局该问到第五手（1 开问 + 4 追问）");
        assert.match(st.asks.at(-1).ask, /不记分/, "平局那句要说清「这一局不进比分」");
        assert.strictEqual(globalThis.resolveGamble("fist"), true, "第五手");
        assert.strictEqual(answers.length, 1);
        assert.strictEqual(answers[0].verdict, 0, "五手全平才算平：判成赢就等于白送一片碎晶");
        assert.strictEqual(answers[0].series.hands, 5);
        assert.deepStrictEqual([answers[0].series.you, answers[0].series.it], [0, 0]);
        assert.strictEqual(st.closes, 3, "封顶收口也只关一次盘");

        /* ④ 打满五手没人拿下两局、但局数有高低：按局数判，不许因为「没到两局」就判平 */
        answers.length = 0;
        assert.strictEqual(globalThis.openGamble(mkReq()), true);
        queue([RIG.claw, 0, 0, 0, 0]);    /* 第一手拳砸爪赢，后四手同一只手平 */
        assert.strictEqual(globalThis.resolveGamble("fist"), true);
        for (let i = 0; i < 3; i++) {
            assert.strictEqual(globalThis.resolveGamble("fist"), true);
            assert.strictEqual(answers.length, 0, "还差一手才到封顶，不许提前收口");
        }
        assert.strictEqual(globalThis.resolveGamble("fist"), true, "第五手封顶");
        assert.strictEqual(answers[0].verdict, 1, `1:0 打满五手该判我赢（现为 ${answers[0].verdict}）`);
        assert.strictEqual(answers[0].series.hands, 5);
        assert.strictEqual(answers[0].series.you, 1, "封顶那本的比分不该被抹平");

        /* ⑤ 盘外的手作废整场：作废就得连弹窗一起收，不许留一副没人应答的盘挂着 */
        answers.length = 0;
        const c0 = st.closes;
        assert.strictEqual(globalThis.openGamble(mkReq()), true);
        queue([RIG.claw]);
        globalThis.resolveGamble("fist");
        assert.strictEqual(st.closes, c0, "中场不该收盘");
        assert.strictEqual(globalThis.resolveGamble("rock"), false, "盘外的手不算一次答复");
        assert.strictEqual(st.closes, c0 + 1, "整场作废却不收窗：这副弹窗没有「关掉」的出口，玩家就被锁在盘前");
        assert.strictEqual(answers.length, 0, "作废的那场不许判给任何一头");
        assert.strictEqual(globalThis.openGamble(mkReq()), true, "作废之后盘该重新开得出来");
        answers.length = 0;
        assert.strictEqual(globalThis.resolveGamble("fist"), true, "重新问出来的那一问该答得上");
    } finally {
        gambleRelease(st);
        globalThis.resolveGamble("flush");
    }
});

test("✊ 第一手只出声明过的那一式，第二手起回真随机（2026-10-23 签名出手）", () => {
    gambleWorld(5);
    const st = gambleStubs({});
    let drawn = 0, over = 0, closes = 0;
    st.closes = 0;
    globalThis.GameUI.closeGamble = () => { closes++; };
    /* 队列式骰子照旧：一手只取一个数。这一条尺量的正是「第一手到底摇没摇」——
       摇＝签名没落地（那 72.8% 就成了文案），没摇到第二手＝整场被背下来（那是作者砍掉的 ③） */
    const queue = (vals) => { drawn = 0; over = 0; mockRandom(() => (drawn < vals.length ? vals[drawn++] : (over++, 0.5))); };
    const answers = [];
    const mkReq = (tell) => ({
        kind: "beast", label: "渚龟", bestOf: 3, tell,
        title: "先来一手？", ask: "三下就定。", stake: "赌注：……",
        onAnswer: (verdict, you, it, series) => answers.push({ verdict, you, it, series })
    });
    try {
        /* ① 第一手不吃骰子：tell 说了拳就出拳，我出掌就该拿下这一局 */
        queue([]);
        assert.strictEqual(globalThis.openGamble(mkReq("fist")), true);
        /* 背不出来的规矩等于暗箱：那一式必须当场念给玩家听，而且要说清只管第一手 */
        assert.match(st.asks[0].stake, /第一只伸出来的必是\s*✊拳/, `开问那一赌注没念出签名那一式：${st.asks[0].stake}`);
        assert.match(st.asks[0].stake, /只有第一手/, `赌注那句不许让玩家以为整场都能背：${st.asks[0].stake}`);
        assert.strictEqual(globalThis.resolveGamble("palm"), true, "掌掩拳：第一手该被我拿下");
        assert.strictEqual(over, 0, `第一手多摇了 ${over} 次骰子：签名出手根本没落地，帮助里那本 81 条序的账是抄来的`);
        assert.strictEqual(answers.length, 0, "才赢一局不许收口");
        assert.match(st.asks[1].ask, /它出.*拳/, `中场那一行要如实报它出的是签名那一式：${st.asks[1].ask}`);

        /* ② 第二手起回真随机：这一手 rigged 成爪，与我的爪撞成同一只手才算平。
              若签名赖到第二手，它出的还是拳→拳砸爪→那一局判它赢，这条当场露形 */
        queue([RIG.claw]);
        assert.strictEqual(globalThis.resolveGamble("claw"), true);
        assert.strictEqual(drawn, 1, "第二手没摇骰子：签名锁进了第二手，往后四手就成了背得下的死账");
        assert.match(st.asks[2].ask, /同一只手，这一局不记分/,
            `第二手它出的不是盘上 rigged 的那一只爪（说明签名还挂着）：${st.asks[2].ask}`);

        /* ③ 收口照旧走记分账：第三手拿下第二局就收（1 胜 + 1 平 + 1 胜），整场只回调一次 */
        queue([RIG.claw]);
        assert.strictEqual(globalThis.resolveGamble("fist"), true);
        assert.strictEqual(answers.length, 1, "整场只许回调一次");
        assert.strictEqual(answers[0].verdict, 1);
        assert.deepStrictEqual(answers[0].series, { you: 2, it: 0, hands: 3, verdict: 1, finished: true },
            "签名那一手也该按同一本记分账收口：掉落与那句真账都吃这一本");
        assert.strictEqual(closes, 1, "收口只关一次盘");

        /* ④ 盘外的 tell 一律当没声明：宁回落真随机，也不许凭空伸一只盘外的手 */
        answers.length = 0;
        queue([RIG.claw]);
        assert.strictEqual(globalThis.openGamble(mkReq("scissors")), true);
        assert.strictEqual(globalThis.resolveGamble("fist"), true);
        assert.strictEqual(drawn, 1, "盘外的 tell 被当成签名硬吃了：这一手没摇骰子，报出来的手势却不在盘上");
        assert.match(st.asks.at(-1).ask, /它出.*爪/, `盘外那一款该回落到 rigged 的爪：${st.asks.at(-1).ask}`);
        /* 盘外的键连那句话都不许念：念了就等于对玩家许诺了一个不存在的手势 */
        assert.ok(!/第一只伸出来的必是/.test(st.asks.at(-1).stake),
            `盘外的 tell 也被当场念出来了：${st.asks.at(-1).stake}`);
        /* ④ 只打了一局，盘还挂着：伸一枚盘外的手把这一场作废，将盘交回给下一条 */
        assert.strictEqual(globalThis.resolveGamble("rock"), false, "盘外的手不算一次答复");
        assert.strictEqual(answers.length, 0, "作废的那一场不许判给任何一头");

        /* ⑤ 没声明 tell 的请求（野怪那六手就是这个形状）：第一手照旧摇骰子 */
        answers.length = 0;
        queue([RIG.claw]);
        assert.strictEqual(globalThis.openGamble(mkReq(undefined)), true);
        assert.strictEqual(globalThis.resolveGamble("fist"), true);
        assert.strictEqual(drawn, 1, "没 tell 的请求也在第一手拦下了骰子：野怪那六手的真随机被签名出手顺带废掉了");
        assert.strictEqual(st.asks.at(-1).stake, "赌注：……",
            `没声明签名的那一手也被加了话：野怪／守藏的赌注本来只写彩头，如今多念了一句（${st.asks.at(-1).stake}）`);
    } finally {
        gambleRelease(st);
        globalThis.resolveGamble("flush");
    }
});

test("✊ 三局两胜只归界兽那一手：野怪与守藏照旧一局定", () => {
    const fs = require("node:fs");
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const beastBestOf = (src.match(/bestOf/g) || []).length;
    assert.strictEqual(beastBestOf, 1,
        `gamemap.js 里 bestOf 出现了 ${beastBestOf} 处：三局两胜是作者拍给界兽那一手的，多一处就是有人替野怪／守藏改了规矩`);
    const bsrc = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    /* battle.js 那一节自己开的那两副（野怪彩头）不许带 bestOf：整条开战链是认「一次答复」排的 */
    const wild = bsrc.slice(bsrc.indexOf("if (openGamble({"), bsrc.indexOf("})) return false;"));
    assert.ok(wild.length > 40, "没抓到野怪那一手的 openGamble 调用：这一句尺就成了空转");
    assert.ok(!/bestOf/.test(wild), "野怪那一手挂上 bestOf 了：赌彩头的赢面被偷偷抬了一档");
    /* 签名出手同一条前提：作者只把它拍给界兽那两张脸，野怪那六手的第一手照旧摇骰子 */
    assert.ok(!/\btell\s*:/.test(wild), "野怪那一手的请求里带上了 tell：第一手必出某一式，那六手就不再是真随机，背下来就成了刷点");
    gambleWorld(2);
    const st = gambleStubs({});
    try {
        assert.strictEqual(globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cap1" }), false);
        assert.ok(!st.asks[0].bestOf, `野怪那一手的请求里带上了 bestOf=${st.asks[0].bestOf}：它该是一局定`);
        assert.ok(!("tell" in st.asks[0]), `野怪那一手的请求里有 tell=${st.asks[0].tell}：签名只拍给界兽那两张脸`);
        rigEnemy("fist");
        assert.strictEqual(globalThis.resolveGamble("palm"), true, "一局就该答完");
        assert.strictEqual(GAME.battleActive, true, "答完这一手就开战：三局两胜只归界兽，这里不该还挂着第二手");
    } finally { gambleRelease(st); }
});

test("✊ 彩头那一手真的落进开局：赢多摸一张、输被抢一手、平局照原样", () => {
    /* ① 赢。挑 Lv.2 是有原因的：那一档 handMax 本就 4 张、开局早已摸满，
          彩头只记成「多摸一张」的话是个按下去什么都不发生的假按钮 */
    gambleWorld(2);
    let st = gambleStubs({});
    try {
        assert.strictEqual(globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cap1" }), false,
            "答之前不许开战");
        assert.strictEqual(GAME.battleActive, false);
        assert.strictEqual(st.asks.length, 1, "该问一句");
        assert.ok(/拦下了你/.test(st.asks[0].title), `标题要点名是谁邀的：${st.asks[0].title}`);
        assert.ok(st.asks[0].ask.length > 8, "赌局那句台词是空的");
        assert.match(st.asks[0].stake, /多摸一张/, "赌注得写明赢的那一枚是什么");
        assert.match(st.asks[0].stake, /少摸一张/, "赌注也得写明输的代价");

        /* 弹窗挂着时又踩上同一个点位：不叠第二问，但也不能静默 */
        assert.strictEqual(globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cap1" }), false);
        assert.strictEqual(st.asks.length, 1, "手势只有一份，不该叠第二问");
        assert.strictEqual(GAME.battleActive, false, "眼前那一猜还挂着：这一脚不算，更不能一边欠着答案一边凭空开一场");
        assert.strictEqual(globalThis.GameLog.entries.at(-1).toast, true, "挡回去也得说出口");

        rigEnemy("fist");
        assert.strictEqual(globalThis.resolveGamble("palm"), true, "掌掩拳，这一手我赢");
        assert.strictEqual(GAME.battleActive, true, "赌彩头的赢了照样打");
        assert.strictEqual(st.gambled.length, 1, "答过就要记旗标：否则下一次踩上来再问一遍");
        assert.strictEqual(st.away.length, 0, "赌彩头的没资格让路");
        assert.deepStrictEqual(st.rearmed, ["cap1"], "点位得记回地图，不然这一场打赢了没人认账");
        assert.strictEqual(GAME.handMax, 5, "赢的那一枚抬的是上限，不抬就摸不进来");
        assert.strictEqual(GAME.hand.length, 5, "开局多摸一张");
        assert.strictEqual(GAME.lastBattleOpts.gambleStake, 1, "战果得跟着进场：没递到这一层等于一句空话");
        assert.ok(globalThis.GameLog.entries.some((e) => /多摸一张/.test(e.msg)), "这一手赢了什么要说出口");

        rigEnemy("fist");
        assert.strictEqual(globalThis.resolveGamble("palm"), false, "答过一次就不该再答第二次");
        assert.strictEqual(st.gambled.length, 1, "补一发不能把旗标记两遍");

        /* 彩头只活这一场：重开不许白捡那一张（updateBattleLimits 每场重算上限）。
           这里测的是筹码不跨场，先把状态摆成「战败结算已走完」——重开闸现在只对战败开放 */
        GAME.battleActive = false; GAME.busy = false;
        GAME.phase = "ended"; GAME.canRestart = true;
        globalThis.restartBattle();
        assert.strictEqual(GAME.lastBattleOpts.gambleStake, undefined, "重开不该把赌局的战果再吃一遍");
        assert.strictEqual(GAME.handMax, 4, "赌局的那一枚不许活过这一场");
        assert.strictEqual(GAME.hand.length, 4, "重开不该白捡一张");
    } finally { gambleRelease(st); }

    /* ② 输：照打，且开局少一张 */
    gambleWorld(2);
    st = gambleStubs({});
    try {
        globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cap2" });
        rigEnemy("claw");
        assert.strictEqual(globalThis.resolveGamble("palm"), true, "爪裂掌，这一手我输");
        assert.strictEqual(GAME.battleActive, true, "输了照打，猜拳不是取消战斗的按钮");
        assert.strictEqual(GAME.handMax, 4, "被抢的那一枚只减起手，不动上限");
        assert.strictEqual(GAME.hand.length, 3);
        assert.strictEqual(GAME.lastBattleOpts.gambleStake, -1);
    } finally { gambleRelease(st); }

    /* ③ 平局：与根本不赌那一场同一份开局 */
    gambleWorld(2);
    st = gambleStubs({});
    try {
        globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cap3" });
        rigEnemy("fist");
        assert.strictEqual(globalThis.resolveGamble("fist"), true);
        assert.strictEqual(GAME.handMax, 4, "同一只手不该抬上限");
        assert.strictEqual(GAME.hand.length, 4, "同一只手不该多摸一张");
        assert.strictEqual(GAME.lastBattleOpts.gambleStake, 0);
    } finally { gambleRelease(st); }

    /* ④ 赌过的那一只不再问：旗标由地图递过来，这里验的是「闸关了就照原样打」 */
    gambleWorld(2);
    st = gambleStubs({ gateOpen: false });
    try {
        assert.strictEqual(globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cap4" }), true,
            "这一界已经跟它赌过：照原样开打，不再问");
        assert.strictEqual(st.asks.length, 0);
        assert.strictEqual(GAME.hand.length, 4, "没赌就没有任何战果");
    } finally { gambleRelease(st); }
});

test("C1 洞外敌人池排除已迁入洞内的领袖，其他主线敌人仍可达", () => {
    freshWorld();
    const prevMapState = GAME.mapState;
    try {
        GAME.data.enemies.push(
            { id: "rat_prince", zodiac: "鼠", name: "鼠王子", unique: true },
            { id: "rat_princess", zodiac: "鼠", name: "鼠公主", unique: true }
        );
        GAME.mapState = { rat: { c1: { leaderId: "rat_prince" } } };
        const ids = globalThis.chapterEnemyPool("rat").map((e) => e.id);
        assert.strictEqual(ids.includes("rat_prince"), false, "洞内领袖仍能从洞外随机池刷出");
        assert.strictEqual(ids.includes("rat_princess"), true, "误伤了本章另一位领袖");
        assert.strictEqual(ids.includes("rat_king"), true, "误伤了王座");
        GAME.mapState.rat.c1.leaderId = "";
        assert.strictEqual(globalThis.chapterEnemyPool("rat").some((e) => e.id === "rat_prince"), true,
            "正对照：未迁领袖时洞外池应仍能选他");
    } finally {
        GAME.mapState = prevMapState;
    }
});

test("C1 洞内顶栏不能绕开死战：随机遭遇与请战帖均拒绝且不扣账", () => {
    freshWorld();
    const prevMap = globalThis.GameMap, prevSave = globalThis.saveGame;
    const saves = [];
    let active = true;
    globalThis.GameMap = { caveInfo: () => ({ active }) };
    globalThis.saveGame = (silent) => saves.push(silent);
    try {
        GAME.chapterIndex = 1;
        GAME.chapterProgress = 4;
        GAME.bag = { snack: 0, letter: 2 };
        GAME.mapEncounter = { zid: "rat", entityId: "outside", cave: false };
        globalThis.startBattleAuto();
        assert.strictEqual(GAME.battleActive, false, "洞内仍能点随机遭遇开一场可逃跑的普通战斗");
        assert.strictEqual(GAME.lastEnemyDef, null, "被拒绝的随机遭遇仍改了战场");
        assert.strictEqual(GAME.chapterProgress, 4, "拒绝的随机遭遇仍抬了本章场次");
        assert.strictEqual(globalThis.startBattleNamed("rat_normal"), "cave", "洞内请战帖没有明确拒绝");
        assert.strictEqual(GAME.bag.letter, 2, "洞内拒绝请战仍扣了帖子");
        assert.strictEqual(GAME.chapterProgress, 4, "洞内拒绝请战仍抬了本章场次");
        assert.strictEqual(saves.length, 0, "拒绝的顶栏入口仍写了盘");

        active = false;
        assert.strictEqual(globalThis.startBattleNamed("rat_normal"), "ok", "正对照：洞外请战帖应仍可递");
        assert.strictEqual(GAME.bag.letter, 1, "洞外正对照没扣成一封");
        assert.strictEqual(GAME.chapterProgress, 5, "洞外正对照没记本章场次");
        GAME.battleActive = false; GAME.busy = false; GAME.phase = "idle";
        globalThis.startBattleAuto();
        assert.strictEqual(GAME.battleActive, true, "正对照：洞外随机遭遇应仍可开战");
    } finally {
        globalThis.GameMap = prevMap;
        globalThis.saveGame = prevSave;
        GAME.battleActive = false; GAME.busy = false; GAME.phase = "idle";
    }
});

test("C1 洞内战斗关闭猜拳、复仇、逃跑与重开，仍绕过外围等级池", () => {
    gambleWorld(1);
    const st = gambleStubs({});
    globalThis.GameMap.noteCardLoss = () => null;
    globalThis.GameMap.onBattleResolved = () => {};
    GAME.revengeQueue = ["rat_normal"];
    try {
        assert.strictEqual(globalThis.startBattleOnMap("rat_captain", {
            zid: "rat", entityId: "c1_guard_1", cave: true
        }), true, "洞内守卫被外层等级池拦住了");
        assert.strictEqual(st.asks.length, 0, "洞内守卫仍触发猜拳");
        assert.strictEqual(GAME.mapEncounter.cave, true, "地图遭遇没带上 cave 标记");
        assert.ok(GAME.enemies.length > 0 && GAME.enemies.every((e) => e._caveNoFlee),
            "洞内敌人没有死战标记");
        assert.deepStrictEqual(GAME.revengeQueue, ["rat_normal"], "洞内战斗消费了洞外复仇队列");
        assert.strictEqual(GAME.enemies.some((e) => e.revengeForm), false, "洞外复仇体被注入洞内战斗");

        const escapes = Number(GAME.stats.escapes) || 0;
        mockRandom(() => 0);
        globalThis.escapeBattle();
        assert.strictEqual(GAME.battleActive, true, "洞内战斗允许玩家逃跑");
        assert.strictEqual(GAME.phase, "player", "洞内逃跑失败仍应留在玩家回合");
        assert.strictEqual(Number(GAME.stats.escapes) || 0, escapes, "洞内逃跑仍记了成功次数");

        const foe = GAME.enemies[0];
        foe.hp = 1;
        const enemyCount = GAME.enemies.length;
        assert.strictEqual(globalThis.tryEnemyFlee(foe), false, "洞内残敌仍会逃跑");
        assert.strictEqual(GAME.enemies.length, enemyCount, "洞内残敌逃跑移出了战场");

        globalThis.endBattle(false, "defeat");
        assert.strictEqual(globalThis.canRestartBattle(), false, "洞内战败仍开放重开");
        globalThis.restartBattle();
        assert.strictEqual(GAME.battleActive, false, "洞内战败后仍重开了战斗");

        GAME.battleActive = false; GAME.busy = false; GAME.phase = "idle";
        globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_normal")), {});
        const outsideEscapes = Number(GAME.stats.escapes) || 0;
        mockRandom(() => 0);
        globalThis.escapeBattle();
        assert.strictEqual(GAME.battleActive, false, "正对照：普通战斗应仍可逃跑");
        assert.strictEqual(Number(GAME.stats.escapes) || 0, outsideEscapes + 1, "正对照：普通逃跑仍记成功次数");
    } finally {
        gambleRelease(st);
        globalThis.resolveGamble("flush");
    }
});

test("C1 洞外战败遗留的重开票不能绕进洞内另开可逃跑战斗", () => {
    freshWorld();
    const prevMap = globalThis.GameMap, prevSave = globalThis.saveGame;
    let cave = false;
    globalThis.GameMap = { caveInfo: () => ({ active: cave }), onBattleResolved: () => {} };
    globalThis.saveGame = () => {};
    try {
        GAME.mapEncounter = null;
        startSimpleBattle();
        GAME.lastEnemyDef = U.deepClone(GAME.data.enemies[0]);
        GAME.lastBattleOpts = {};
        globalThis.endBattle(false, "defeat");
        assert.strictEqual(globalThis.canRestartBattle(), true, "正对照：洞外战败应留下重开票");
        cave = true;
        globalThis.restartBattle();
        assert.strictEqual(GAME.battleActive, false, "洞内仍能重开洞外遗留战斗");
        assert.strictEqual(globalThis.canRestartBattle(), false, "被拒绝的洞内重开仍留着入口");
        cave = false;
        GAME.canRestart = true;
        globalThis.restartBattle();
        assert.strictEqual(GAME.battleActive, true, "正对照：回到洞外后普通重开仍可用");
    } finally {
        globalThis.GameMap = prevMap;
        globalThis.saveGame = prevSave;
        GAME.battleActive = false; GAME.busy = false; GAME.phase = "idle";
    }
});

test("C1 胜利的每次落盘都已带上地图清账与领袖奖励状态", () => {
    realDataWorld();
    const prevMap = globalThis.GameMap, prevSave = globalThis.saveGame;
    const hadHooks = Object.prototype.hasOwnProperty.call(globalThis, "GameHooks");
    const prevHooks = globalThis.GameHooks;
    const snapshots = [];
    globalThis.GameMap = {
        noteCardLoss: () => null,
        onBattleResolved(victory) {
            if (!victory) return;
            GAME.mapState.rat.cleared.push("c1_leader");
            GAME.mapState.rat.rev = 1;
        }
    };
    globalThis.saveGame = () => snapshots.push({
        cleared: GAME.mapState.rat.cleared.slice(), rev: GAME.mapState.rat.rev,
        deadUniques: GAME.deadUniques.slice()
    });
    globalThis.GameHooks = { offerCardReward: () => {} };
    GAME.mapState = { rat: { kills: 0, tierKills: {}, cleared: [], opened: [], roam: [], rev: 0 } };
    try {
        assert.strictEqual(globalThis.startBattleOnMap("rat_prince", {
            zid: "rat", entityId: "c1_leader", cave: true
        }), true);
        GAME.enemies[0].hp = 1;
        mockRandom(() => 0);
        globalThis.handleEnemyDefeat(0);
        assert.ok(snapshots.length > 0, "洞内领袖胜利没有落盘");
        snapshots.forEach((snap, i) => {
            assert.ok(snap.cleared.includes("c1_leader"), `第 ${i + 1} 份存档早于地图清账`);
            assert.strictEqual(snap.rev, 1, `第 ${i + 1} 份存档早于本章揭示`);
            assert.ok(snap.deadUniques.includes("rat_prince"), `第 ${i + 1} 份存档缺少领袖阵亡`);
        });
    } finally {
        globalThis.GameMap = prevMap;
        globalThis.saveGame = prevSave;
        if (hadHooks) globalThis.GameHooks = prevHooks; else delete globalThis.GameHooks;
        Math.random = realRandom;
        GAME.battleActive = false; GAME.busy = false; GAME.phase = "idle";
    }
});

test("C1 洞内守卫走真实击杀与战尾结算：核心奖励照常，外层地图账不动", () => {
    realDataWorld();
    const prevMap = globalThis.GameMap, prevSave = globalThis.saveGame;
    const hadHooks = Object.prototype.hasOwnProperty.call(globalThis, "GameHooks");
    const prevHooks = globalThis.GameHooks;
    const resolved = [];
    let offers = 0;
    globalThis.GameMap = {
        noteCardLoss: () => null,
        onBattleResolved: (victory, cause) => resolved.push({ victory, cause, encounter: U.deepClone(GAME.mapEncounter) })
    };
    globalThis.saveGame = () => {};
    globalThis.GameHooks = { offerCardReward: () => { offers++; } };
    GAME.player.exp = 0;
    GAME.stats = { kills: 0, wins: 0 };
    GAME.shards = {};
    GAME.unlockedCards = [];
    GAME.defeatedNormal = [];
    GAME.revengeQueue = ["rat_normal"];
    GAME.rewardPity = 4;
    GAME.chapterProgress = 4;
    GAME._beastKillCards = { rat: [] };
    GAME.mapState = { rat: { kills: 7, tierKills: { captain: 3 }, cleared: [], opened: [], roam: [] } };
    const outsideBefore = U.deepClone(GAME.mapState.rat);
    try {
        assert.strictEqual(globalThis.startBattleOnMap("rat_captain", {
            zid: "rat", entityId: "c1_guard_1", cave: true
        }), true);
        assert.strictEqual(GAME.enemies.length, 1, "洞内守卫夹具没生成单一对手");
        GAME.enemies[0].expReward = 10;
        mockRandom(() => 0);
        globalThis.handleEnemyDefeat(0);
        assert.strictEqual(GAME.enemies.length, 0, "真实击杀没有清空洞内战场");
        assert.strictEqual(GAME.battleActive, false, "清场后没有自动收束战斗");
        assert.strictEqual(GAME.player.exp, 10, "洞内战斗没有照常发经验");
        assert.strictEqual(GAME.stats.kills, 1, "洞内战斗没有走核心击杀统计");
        assert.deepStrictEqual(GAME.defeatedNormal, ["rat_captain"], "洞内正面击败的普通模板没有留下碾压记录");
        assert.ok(Object.values(GAME.shards).some((n) => n > 0), "洞内守卫没有走核心卡牌掉落");
        assert.strictEqual(offers, 1, "洞内胜利没有走核心战后三选一");
        assert.strictEqual(GAME.rewardPity, 0, "核心三选一保底没有正常结账");
        assert.deepStrictEqual(GAME.mapState.rat, outsideBefore, "核心结算反写了外层击杀、分档或补刷账");
        assert.deepStrictEqual(GAME.revengeQueue, ["rat_normal"], "洞内胜利消费了洞外复仇队列");
        assert.deepStrictEqual(GAME._beastKillCards, { rat: [] }, "洞内守卫反写了界兽击杀册");
        assert.strictEqual(GAME.chapterProgress, 4, "洞内守卫胜利仍改了本章场次");
        assert.strictEqual(resolved.length, 1, "洞内胜利没有交回地图层收束");
        assert.strictEqual(resolved[0].victory, true);
        assert.strictEqual(resolved[0].encounter.cave, true);

        GAME.battleActive = false; GAME.busy = false; GAME.phase = "idle";
        assert.strictEqual(globalThis.startBattleOnMap("rat_normal", {
            zid: "rat", entityId: "outside-normal"
        }), true, "正对照：洞外地图遭遇仍能正常开战");
        assert.strictEqual(GAME.chapterProgress, 5, "正对照：洞外地图遭遇仍记本章场次");
        assert.strictEqual(GAME.mapEncounter.cave, false, "正对照误用了洞内战斗上下文");
    } finally {
        unmockRandom();
        globalThis.GameMap = prevMap;
        globalThis.saveGame = prevSave;
        if (hadHooks) globalThis.GameHooks = prevHooks;
        else delete globalThis.GameHooks;
        GAME.battleActive = false; GAME.busy = false; GAME.phase = "idle";
    }
});

test("🏹 地形定先手：那一格退无可退时起手多摸一张，且只活这一场", () => {
    freshWorld();
    GAME.unlockedCards = [U.deepClone(GAME.cardMap.c1)];
    GAME.deployedCards = [];
    for (let i = 0; i < 15; i++) GAME.deployedCards.push(U.deepClone(GAME.cardMap.c1));
    GAME.player.level = 2;   /* handMax 4：不抬上限的话「多摸一张」根本摸不进来 */
    globalThis.GameLog.entries.length = 0;
    assert.strictEqual(globalThis.startBattleOnMap("rat_normal", { zid: "rat", entityId: "n1", firstStrike: true }), true,
        "先手票没递进开战");
    assert.strictEqual(GAME.handMax, 5, "先手抬的是上限：只加摸牌数在 Lv1~2 是一句空话");
    assert.strictEqual(GAME.hand.length, 5, "开局没有多摸那一张");
    assert.ok(globalThis.GameLog.entries.some((e) => /抢在它抬手之前/.test(e.msg)), "这一手得说出口");

    /* 没有这张票的一模一样一场：一张不多 */
    GAME.battleActive = false; GAME.busy = false;
    globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_normal")), {});
    assert.strictEqual(GAME.handMax, 4, "没递票也抬了上限");
    assert.strictEqual(GAME.hand.length, 4);

    /* 这一枚只活这一场：战败重开走的是 updateBattleLimits，不许白捡 */
    GAME.battleActive = false; GAME.busy = false;
    GAME.phase = "ended"; GAME.canRestart = true;
    GAME.lastBattleOpts = { firstStrike: true };
    globalThis.restartBattle();
    assert.strictEqual(GAME.handMax, 4, "先手活过了这一场");
    assert.strictEqual(GAME.hand.length, 4, "重开白捡了一张");
});

test("✊ 赌让路那三只：赢了这一界不再拦、输了一样挨抢一手", () => {
    gambleWorld(2);
    let st = gambleStubs({});
    try {
        globalThis.startBattleOnMap("monkey_normal", { zid: "monkey", entityId: "m1" });
        assert.strictEqual(st.asks.length, 1);
        assert.match(st.asks[0].stake, /不再拦你/, "赌注写的是让路，不是摸牌");
        rigEnemy("fist");
        assert.strictEqual(globalThis.resolveGamble("palm"), true);
        assert.strictEqual(GAME.battleActive, false, "让了路就不该有战斗");
        assert.deepStrictEqual(st.away, ["m1"], "让路要落 yielded 旗标：只记 gambled 的话它下一脚还拦");
        assert.deepStrictEqual(st.gambled, ["m1"]);
        assert.strictEqual(st.rearmed.length, 0, "不打就不必重新登记点位");
        assert.strictEqual(globalThis.GameLog.entries.at(-1).toast, true, "它让路这件事得让玩家看见");
        assert.ok(/让开了/.test(globalThis.GameLog.entries.at(-1).msg),
            `回话要对得上让路：${globalThis.GameLog.entries.at(-1).msg}`);
        rigEnemy("fist");
        assert.strictEqual(globalThis.resolveGamble("palm"), false, "答过一次不许再答第二次");
        assert.strictEqual(st.away.length, 1);
    } finally { gambleRelease(st); }

    /* 输了：照打，弹窗那句「它占的便宜你别想讨」不许是空头 */
    gambleWorld(2);
    st = gambleStubs({});
    try {
        globalThis.startBattleOnMap("rabbit_normal", { zid: "rabbit", entityId: "r1" });
        rigEnemy("palm");
        assert.strictEqual(globalThis.resolveGamble("fist"), true, "掌掩拳，这一手我输");
        assert.strictEqual(GAME.battleActive, true, "赌让路的输了照打");
        assert.strictEqual(st.away.length, 0, "输了没资格让路");
        assert.strictEqual(GAME.hand.length, 3, "输的那一手它确实抢走了开局那一张");
        assert.strictEqual(GAME.lastBattleOpts.gambleStake, -1);
    } finally { gambleRelease(st); }
});

test("✊ 王、王子、公主与那三支有账的要紧遭遇一位都不许上桌", () => {
    gambleWorld(20);
    let st = gambleStubs({});
    try {
        /* 领袖真跑：等级拉到满，走的还是同一条 startBattleOnMap，只是不许半路岔出一问 */
        ["rat_prince", "rat_princess"].forEach((id) => {
            assert.strictEqual(globalThis.startBattleOnMap(id, { zid: "rat", entityId: "u-" + id }), true,
                `${id} 是主线：他照样接战，不该被赌局拦在门外`);
            assert.strictEqual(st.asks.length, 0, `${id} 被邀猜拳了：他的开场剧情会被整段跳没`);
            GAME.battleActive = false; GAME.busy = false;
        });
    } finally { gambleRelease(st); }
    /* 带三面旗的遭遇：门票是刚花掉的铜钥、追过来的复仇体、上一界押到这条道上的过所王 */
    st = gambleStubs({});
    try {
        [["doorGuard", { doorGuard: true }], ["revengeOnly", { revengeOnly: true }],
        ["revengeId", { revengeId: "rat_normal" }], ["exiledKing", { exiledKing: true }]].forEach(([name, extra]) => {
            const before = st.asks.length;
            assert.strictEqual(globalThis.startBattleOnMap("rat_captain",
                Object.assign({ zid: "rat", entityId: "g-" + name }, extra)), true,
                `${name} 那一支照原样开打`);
            assert.strictEqual(st.asks.length, before, `${name} 里插一段「要不要打」会把它们的结算顺序改到掷骰之后`);
            GAME.battleActive = false; GAME.busy = false;
        });
        /* 已经带答过的 ctx 重进来（answerEnemyGamble 走的就是这一条）：不许再问第二遍 */
        const before = st.asks.length;
        assert.strictEqual(globalThis.startBattleOnMap("rat_captain",
            { zid: "rat", entityId: "g-decided", gambleDecided: true, gambleStake: 1 }), true);
        assert.strictEqual(st.asks.length, before, "答过的那一手不许再问一遍");
    } finally { gambleRelease(st); }
});

test("✊ 四条退路都不留悬挂询问或凭空战斗：点位没了、没有 UI、盘外的手、平局那句", () => {
    /* ① 点位已经不在了：宁可改口，不能凭空开一场不记账的战斗 */
    gambleWorld(2);
    let st = gambleStubs({ lost: true });
    try {
        globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cap5" });
        rigEnemy("fist");
        assert.strictEqual(globalThis.resolveGamble("palm"), true, "这一手我答了，只是没得打");
        assert.strictEqual(GAME.battleActive, false, "点位没了却开战，等于打一场不记账的战斗");
        assert.strictEqual(globalThis.GameLog.entries.at(-1).toast, true, "这一改口也得让玩家看见");
    } finally { gambleRelease(st); }

    /* ② 纯核心环境（没有 UI 层）：这一手不赌，按原路开打，且绝不留下没人应答的询问 */
    gambleWorld(2);
    st = gambleStubs({ noUI: true });
    try {
        assert.strictEqual(globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cap6" }), true,
            "没有弹窗就照原样打，不许把玩家卡在开战链上");
        assert.strictEqual(GAME.battleActive, true);
        assert.strictEqual(GAME.hand.length, 4, "没赌就不该有战果");
        rigEnemy("fist");
        assert.strictEqual(globalThis.resolveGamble("palm"), false, "这一问根本没发出去，不该有东西可答");
        assert.deepStrictEqual(st.gambled, [], "没赌过就不许落旗标");
    } finally { gambleRelease(st); }

    /* ③ 盘外的手（控制台里乱敲）：这一猜不算，但也不作废那一格——下次踩上来照问 */
    gambleWorld(2);
    st = gambleStubs({});
    try {
        globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cap7" });
        assert.strictEqual(globalThis.resolveGamble("rock"), false, "盘外的手不该被当成一次答复");
        assert.strictEqual(GAME.battleActive, false);
        assert.deepStrictEqual(st.gambled, [], "没真答过就不许记旗标");
        assert.strictEqual(globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cap7" }), false,
            "作废了的那一问该重新开口");
        assert.strictEqual(st.asks.length, 2, "乱敲一通不该把这一格的赌局整个吞掉");
        rigEnemy("fist");
        assert.strictEqual(globalThis.resolveGamble("palm"), true, "重新问出来的那一问该答得上");
        assert.strictEqual(GAME.battleActive, true);
    } finally { gambleRelease(st); }
});

test("✊ 骰子进不了结算：赌局只改打不打与怎么起手，对面与己方的每一刀都不受影响", () => {
    const fs = require("node:fs");
    const src = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    ["getEffective", "calcDamage", "applyDamage", "physicalHitExpectation", "executeAttackCard",
    "damageEnemyByCard", "performEnemyAttack", "executeEnemySkill", "enemyTurn"].forEach((fn) => {
        const at = src.indexOf("function " + fn);
        assert.ok(at > -1, `前置：这份尺认不出 ${fn}，条目写下去就是空转`);
        const next = src.slice(at + 1).search(/\n    function /);
        const body = next === -1 ? src.slice(at) : src.slice(at, at + 1 + next);
        assert.ok(!/gesture|gamble|GAMBLE|GESTURES|stake/i.test(body),
            `${fn} 的结算里出现了赌局的字样：这套战斗是纯算牌的，骰子进结算就把底子换掉了`);
    });
    /* 战果只许有三个落点：写一次（答复里）、递一次（进场）、读一次（算起手） */
    assert.strictEqual((src.match(/gambleStake/g) || []).length, 4,
        "gambleStake 的落点变了：多出来的那一个八成站在伤害结算的路上");

    /* 真跑对照：赌赢的那一场与根本不赌的那一场，除了开局牌，别的必须一字不差 */
    gambleWorld(2);
    let st = gambleStubs({});
    let won;
    try {
        globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cmp1" });
        rigEnemy("fist");
        globalThis.resolveGamble("palm");
        won = snap();
    } finally { gambleRelease(st); }
    gambleWorld(2);
    st = gambleStubs({ gateOpen: false });
    let plain;
    try {
        globalThis.startBattleOnMap("rat_captain", { zid: "rat", entityId: "cmp2" });
        plain = snap();
    } finally { gambleRelease(st); }
    assert.strictEqual(won.foe, plain.foe, "赌赢的一手改了对面的分量：血量/攻击里混进了掷骰");
    assert.strictEqual(won.me, plain.me, "赌赢的一手改了己方属性：那是把彩头做成了装备");
    assert.strictEqual(won.tempo, plain.tempo, "赌赢的一手改了每回合出牌/抽牌：彩头只管开局那一摞");
    assert.strictEqual(won.hand, plain.hand + 1, "彩头只该多出这一张");
    assert.strictEqual(plain.hand, 4, "基线：Lv.2 不赌就是摸四张");
});

/* ---------------- 🐺 小兵成包上限（2026-10-11）----------------
 * 这一手接的是跨模块的一枚读数（battle.js 运行时现取 mapdata 的 groupCapFor），
 * 而 core 这套 harness 平时不加载 mapdata——所以整条用例把表借进来又还回去，
 * 免得后面那些用例在"表在场/不在场"两种口径之间漂移。 */
const PACK_ZIDS = ["rat", "ox", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig", "tiger", "dragon"];
test("🐺 小兵满包只数＝本界配点档位上限，妖/队长/王各按老账，一次都不许多", () => {
    const had = globalThis.GameMapData;
    const MD = require(path.join(__dirname, "../js/map/mapdata.js"));
    globalThis.GameMapData = MD;
    try {
        freshWorld();
        const foe = (id, extra) => Object.assign(
            { id, name: id, hpMax: 30, atk: 5, def: 0, res: 0, crit: 0, dodge: 0, expReward: 10, skills: [] }, extra);
        /* 前置断言：这张表确实抬过一档，否则下面「满包＝档位上限」会两头绿着量不到东西 */
        assert.ok(MD.GROUP_CAP.swarm > MD.GROUP_CAP.standard,
            `GROUP_CAP 里 swarm=${MD.GROUP_CAP.swarm} 并不比 standard=${MD.GROUP_CAP.standard} 高：这一档没被抬，接线用例退化成自证`);
        /* 满包：骰子钉在顶上，进场只数必须等于本界上限——档位没接到 createEnemyGroup 就永远停在常规档 */
        mockRandom(() => 0.999999);
        let full;
        try { full = PACK_ZIDS.map((z) => globalThis.createEnemyGroup(foe(z + "_normal")).length); }
        finally { unmockRandom(); }
        PACK_ZIDS.forEach((z, i) => assert.strictEqual(full[i], MD.groupCapFor(z),
            `${z}_normal 满包应进场 ${MD.groupCapFor(z)} 只（本界档位上限），实到 ${full[i]} 只`));
        assert.ok(full.includes(4), `十二界里没有一局进过 4 只：swarm 那一档的上限在引擎里没落地过`);
        /* 零头：骰子钉在底下，任何一档都仍可能只来一只（"围住"不该是每局必然） */
        mockRandom(() => 0);
        try {
            PACK_ZIDS.forEach((z) => assert.strictEqual(globalThis.createEnemyGroup(foe(z + "_normal")).length, 1,
                `${z}_normal 掷到最小值时不是一只：下限被档位读点改掉了`));
        } finally { unmockRandom(); }
        /* 边界：真随机跑够多轮，只数不许越过本界上限、也不许掉到 0 */
        PACK_ZIDS.forEach((z) => {
            const cap = MD.groupCapFor(z);
            for (let i = 0; i < 200; i++) {
                const n = globalThis.createEnemyGroup(foe(z + "_normal")).length;
                assert.ok(n >= 1 && n <= cap, `${z}_normal 掷出 ${n} 只，越出 1~${cap} 之外`);
            }
        });
        /* 其余两档与 unique 原样：这一手只管杂兵 */
        mockRandom(() => 0.999999);
        try {
            assert.strictEqual(globalThis.createEnemyGroup(foe("snake_demon")).length, 2, "妖档跟着杂兵一起被抬了：贵的那一档不该靠数量加码");
            assert.strictEqual(globalThis.createEnemyGroup(foe("snake_captain")).length, 1, "队长档不再永远单挑");
            assert.strictEqual(globalThis.createEnemyGroup(foe("snake_king", { unique: true })).length, 1, "王被成包了：unique 不进这一族");
        } finally { unmockRandom(); }
    } finally {
        if (had === undefined) delete globalThis.GameMapData; else globalThis.GameMapData = had;
    }
});

/* =========================================================
 * 抽打分离（2026-10-20）：摸牌是选择余地，出牌额度另算
 * ========================================================= */
test("抽打分离：每一档 drawPerTurn = playCardsLimit + 1，出牌额度与手牌上限不动", () => {
    freshWorld();
    const tiers = [
        [1, 1, 2, 4], [2, 1, 2, 4],
        [3, 2, 3, 5], [6, 2, 3, 5],
        [7, 3, 4, 6], [10, 3, 4, 6],
        [11, 4, 5, 7], [15, 4, 5, 7],
        [16, 5, 6, 8], [20, 5, 6, 8]
    ];
    tiers.forEach(([lv, play, draw, handMax]) => {
        const cfg = globalThis.getLevelConfig(lv);
        assert.strictEqual(cfg.playCardsLimit, play, `Lv.${lv} 的出牌额度变了`);
        assert.strictEqual(cfg.drawPerTurn, draw, `Lv.${lv} 每回合该摸 ${draw} 张`);
        assert.strictEqual(cfg.handMax, handMax, `Lv.${lv} 的手牌上限变了`);
        assert.strictEqual(cfg.drawPerTurn, cfg.playCardsLimit + 1, `Lv.${lv} 的抽打又并回一档了`);
    });
});

test("抽打分离：Lv1 开回合摸 2 张，开局满手时按 handMax 截断", () => {
    freshWorld();
    startSimpleBattle();
    GAME.player.level = 1;
    globalThis.updateBattleLimits();
    assert.strictEqual(GAME.drawPerTurn, 2, "Lv1 每回合应摸 2 张");
    assert.strictEqual(GAME.handMax, 4);
    const card = () => U.deepClone(GAME.cardMap.c1);
    /* 开局按 startBattleWithEnemy 的口径固定摸 min(4, handMax)=4 张；
       第一次开回合时手牌已满，抽牌被 handMax 截成 0——期望要按现有流程现算，不能写死 */
    GAME.hand = [card(), card(), card(), card()];
    GAME.phase = "player";
    globalThis.enablePlayerTurn();
    assert.strictEqual(GAME.hand.length, Math.min(GAME.handMax, 4 + GAME.drawPerTurn), "满手时抽牌没被上限截住");
    /* 打出两张后：2 + 2 = 4；旧口径 draw=1 只会到 3 */
    GAME.hand = [card(), card()];
    GAME.phase = "player";
    globalThis.enablePlayerTurn();
    assert.strictEqual(GAME.hand.length, Math.min(GAME.handMax, 2 + GAME.drawPerTurn), "Lv1 的 2 张抽牌没生效");
    assert.strictEqual(GAME.hand.length, 4, "手牌上限没有兜住");
});

/* =========================================================
 * 敌人意图预览 + 行动承诺（2026-10-20）
 * 读条与出手共用 enemySkillCandidates 与 _intent：预告 A 就必须打出 A
 * ========================================================= */
function intentFoe(over) {
    return Object.assign({
        id: "intent_foe", name: "试招者", hp: 100, hpMax: 100,
        mp: 100, mpMax: 100, atk: 10, def: 0, crit: 0, dodge: 0,
        statuses: {}, _skillCd: [0, 0],
        skills: [
            { name: "裂爪", mpCost: 20, damagePercent: 120, chance: 1 },
            { name: "毒息", mpCost: 10, damagePercent: 80, chance: 1, effect: "poison" }
        ]
    }, over || {});
}
function intentWorld(foe) {
    freshWorld();
    GAME.battleActive = true; GAME.phase = "player"; GAME.busy = false; GAME.turn = 2;
    GAME.player.hp = 100; GAME.player.hpMax = 100;
    GAME.enemies = [foe];
    globalThis.GameLog.entries.length = 0;
    return foe;
}
test("敌人意图：读条写哪招就打出哪招，缓存不能出手时再换一次", () => {
    const foe = intentWorld(intentFoe());
    /* 让预告落在第二张（0.999999 的 randInt 取末位），出手时随机数钉在 0：
       要是 resolve 自己重选，就会回到第一张——名字对不上正好把「预告 A 打 B」抓住 */
    mockRandom(() => 0.999999);
    let peek;
    try { peek = globalThis.peekEnemyIntent(foe); } finally { unmockRandom(); }
    assert.strictEqual(peek.kind, "skill");
    assert.ok(peek.name === "毒息", `预告没落在末位候选上：${peek.name}`);
    assert.strictEqual(peek.damagePercent, 80, "读条没带出技能倍率");
    assert.strictEqual(peek.damagePercentMin, null, "没写的区间字段应为 null 而不是 undefined/NaN");
    assert.strictEqual(peek.reason, "");
    mockRandom(() => 0);
    let used;
    try { used = globalThis.resolveEnemyIntent(foe); } finally { unmockRandom(); }
    assert.ok(used, "chance=1 的预告技能不该落空");
    assert.strictEqual(used.name, peek.name, `读条写 ${peek.name}，出手却是 ${used.name}`);
    assert.strictEqual(foe._intent, undefined, "出手后没清缓存，下一回合会顶着旧预告");
});

test("敌人意图：预告后灵力被抽干/技能进冷却，旧读条作废改判普攻", () => {
    const foe = intentWorld(intentFoe());
    mockRandom(() => 0);
    let peek;
    try { peek = globalThis.peekEnemyIntent(foe); } finally { unmockRandom(); }
    assert.strictEqual(peek.kind, "skill");
    const idx = foe._intent.idx;
    foe.mp = 0;                 // 两张技能都要灵力
    foe._skillCd[idx] = 2;      // 预告的那一张还进了冷却
    mockRandom(() => 0);
    let used;
    try { used = globalThis.resolveEnemyIntent(foe); } finally { unmockRandom(); }
    assert.strictEqual(used, null, `【${peek.name}】已经放不出，仍被硬放了出来`);
    assert.strictEqual(foe._intent, undefined, "改判后旧缓存没清");
});

test("敌人意图：chance 没过就落空，读条不是保底", () => {
    const foe = intentWorld(intentFoe({
        skills: [{ name: "蓄力重击", mpCost: 0, damagePercent: 200, chance: 0.2 }],
        _skillCd: [0]
    }));
    mockRandom(() => 0.99);   // 0.99 > 0.2：chance 必败
    let used;
    try { used = globalThis.resolveEnemyIntent(foe); } finally { unmockRandom(); }
    assert.strictEqual(used, null, "chance 0.2 在 0.99 这一掷下仍放出了技能");
});

test("敌人意图：眩晕/魅惑显示无法行动；无技能与已倒下的不显示读条", () => {
    const foe = intentWorld(intentFoe({ statuses: { stun: { dur: 1 } } }));
    const skip = globalThis.peekEnemyIntent(foe);
    assert.strictEqual(skip.kind, "skip");
    assert.strictEqual(skip.reason, "眩晕");
    assert.strictEqual(skip.name, "无法行动");
    assert.strictEqual(skip.chance, 1);
    assert.strictEqual(skip.hits, 1);
    assert.strictEqual(skip.damagePercent, null);
    foe.statuses = { charm: { dur: 1 } };
    assert.strictEqual(globalThis.peekEnemyIntent(foe).reason, "魅惑", "魅惑串成了眩晕");
    /* 带着眩晕也不显示：无技能/已倒下要排在眩晕分支前面，否则会凭空冒出一条「无法行动」 */
    const mute = intentFoe({ skills: [], statuses: { stun: { dur: 1 } } });
    assert.strictEqual(globalThis.peekEnemyIntent(mute), null, "无技能的敌人不该有读条");
    const dead = intentFoe({ hp: 0, statuses: { stun: { dur: 1 } } });
    assert.strictEqual(globalThis.peekEnemyIntent(dead), null, "尸体不该有读条");
    assert.strictEqual(globalThis.peekEnemyIntent(null), null);
});

test("敌人意图：peek 只读不掷 chance，0 命中的招照样能预告", () => {
    const foe = intentWorld(intentFoe({
        skills: [{ name: "绝不成", mpCost: 0, damagePercent: 100, chance: 0 }],
        _skillCd: [0]
    }));
    mockRandom(() => 0.99);   // 这个值会让 chance=0 必败
    let view;
    try { view = globalThis.peekEnemyIntent(foe); } finally { unmockRandom(); }
    assert.ok(view, "peek 把 0 命中的技能吞成了普攻：它偷偷掷了 chance");
    assert.strictEqual(view.kind, "skill");
    assert.strictEqual(view.name, "绝不成");
    assert.strictEqual(view.chance, 0);
    /* 预告归预告：真到出手那一掷，同样的随机值必须落空 */
    mockRandom(() => 0.99);
    let used;
    try { used = globalThis.resolveEnemyIntent(foe); } finally { unmockRandom(); }
    assert.strictEqual(used, null, "预告被当成了保底");
});

test("敌人意图：普攻视图带连攻段数，技能视图走三段/连攻的同一套段数口径", () => {
    /* 没蓝时两张技能都不可用 → 普攻；连攻状态让普攻变两段 */
    const broke = intentWorld(intentFoe({ mp: 0, statuses: { doubleAttack: { dur: 1 } } }));
    const atkView = globalThis.peekEnemyIntent(broke);
    assert.strictEqual(atkView.kind, "attack");
    assert.strictEqual(atkView.name, "普通攻击");
    assert.strictEqual(atkView.hits, 2, "普攻没吃到 doubleAttack");
    assert.strictEqual(atkView.damagePercent, null, "普攻不该伪造技能倍率");
    assert.strictEqual(atkView.effect, "");
    /* 三段技能 + 连攻：与 executeEnemySkill 的段数算法一致（先取 three_times=3，再 +1） */
    const multi = intentWorld(intentFoe({
        skills: [{ name: "三连击", mpCost: 0, damagePercent: 50, hits: 2, effect: "three_times", chance: 1 }],
        _skillCd: [0],
        statuses: { doubleAttack: { dur: 1 } }
    }));
    const skillView = globalThis.peekEnemyIntent(multi);
    assert.strictEqual(skillView.kind, "skill");
    assert.strictEqual(skillView.hits, 4, "三段技能在连攻下应是 4 段");
    assert.strictEqual(skillView.damagePercent, 50);
    assert.strictEqual(skillView.effect, "three_times");
});

/* 真数据执行门：只测 preview 会漏掉 performEnemyAttack 内层再乘一次连攻。 */
function realIntentExecutionWorld(id, skillIndex) {
    realDataWorld();
    GAME.battleActive = true; GAME.phase = "player"; GAME.busy = false;
    GAME.player.hp = GAME.player.hpMax = 100000;
    const foe = U.deepClone(GAME.data.enemies.find((e) => e.id === id));
    foe.hp = foe.hpMax; foe.mp = foe.mpMax; foe.statuses = { doubleAttack: { dur: 1 } };
    foe._skillCd = (foe.skills || []).map(() => 0);
    foe._intent = { kind: "skill", idx: skillIndex, skill: foe.skills[skillIndex] };
    GAME.enemies = [foe];
    return foe;
}
[
    ["rabbit_captain", 0, 3],
    ["pig_prince", 0, 4]
].forEach(([id, skillIndex, expectedHits]) => {
    test(`真数据连击执行：${id} 实际段数必须等于预告`, () => {
        const foe = realIntentExecutionWorld(id, skillIndex);
        const view = globalThis.peekEnemyIntent(foe);
        assert.strictEqual(view.kind, "skill");
        assert.strictEqual(view.hits, expectedHits, "真实技能预告段数漂移");
        const used = globalThis.resolveEnemyIntent(foe);
        assert.strictEqual(used, foe.skills[skillIndex], "执行层没有兑现预告技能");
        const originalUnit = globalThis.GameFx.unit;
        let unitCalls = 0;
        globalThis.GameFx.unit = () => { unitCalls++; };
        mockRandom(() => 0);
        try { globalThis.executeEnemySkill(foe, used); }
        finally {
            globalThis.GameFx.unit = originalUnit;
            unmockRandom();
        }
        assert.strictEqual(unitCalls, view.hits, `${id} 预告 ${view.hits} 段，实际 ${unitCalls} 段`);
    });
});

/* =========================================================
 * 打断读条（2026-10-21）：单段重击把预告打成普攻
 * 门槛按阶位：普通 8 / 妖 9 / 队长 10 / 领袖 12 / 王 14（最大生命百分比）
 * ========================================================= */
function interruptFoe(over) {
    return Object.assign({
        id: "int_fox_captain", name: "试招队长", hp: 1000, hpMax: 1000,
        mp: 100, mpMax: 100, atk: 10, def: 0, crit: 0, dodge: 0,
        rank: "队长",
        statuses: {}, _skillCd: [0],
        skills: [{ name: "裂地斩", mpCost: 20, damagePercent: 150, chance: 1 }]
    }, over || {});
}
function interruptWorld(over) {
    const foe = intentWorld(interruptFoe(over));
    GAME.schoolCounts = {};
    GAME.player.atk = 15;
    return foe;
}
test("打断：门槛按阶位分档，正好踩线才算", () => {
    assert.strictEqual(globalThis.interruptThresholdPercentOf({ rank: "普通" }), 8);
    assert.strictEqual(globalThis.interruptThresholdPercentOf({ rank: "妖" }), 9);
    assert.strictEqual(globalThis.interruptThresholdPercentOf({ rank: "队长" }), 10);
    assert.strictEqual(globalThis.interruptThresholdPercentOf({ rank: "领袖" }), 12);
    assert.strictEqual(globalThis.interruptThresholdPercentOf({ rank: "王" }), 14);
    assert.strictEqual(globalThis.interruptThresholdPercentOf({ id: "ox_captain" }), 10, "没有 rank 时没按 id 识别阶位");
    assert.strictEqual(globalThis.interruptThresholdPercentOf({ id: "nobody" }), 8, "未知阶位应落普通档");

    const exact = interruptWorld();
    globalThis.peekEnemyIntent(exact);
    globalThis.applyDamage(exact, 100, GAME.player, { cardHit: true });
    assert.strictEqual(exact._interrupted, true, "1000 血的队长被 100 点单段打中却没打断（10% 门槛）");
    assert.strictEqual(exact._skillCd[0], 2, "打断后技能没进队长档的 2 回合冷却");
    assert.ok(globalThis.GameLog.entries.some((e) => /裂地斩.*被打断/.test(e.msg)), "日志没说清哪一招被打断");

    const below = interruptWorld();
    globalThis.peekEnemyIntent(below);
    globalThis.applyDamage(below, 99, GAME.player, { cardHit: true });
    assert.strictEqual(below._interrupted, undefined, "差 1 点就把读条打断了");
    assert.strictEqual(below._skillCd[0], 0, "没打断却把技能塞进了冷却");
    assert.strictEqual(globalThis.peekEnemyIntent(below).kind, "skill", "没打断却把预告吞掉了");
});

test("打断：多段卡逐段过账，三段合计过线也不打断", () => {
    const foe = interruptWorld();
    globalThis.peekEnemyIntent(foe);
    const card = { id: "triple", name: "三连爪", type: "attack", extraDamagePercent: 4, hits: 3, targetType: "single", mpCost: 0 };
    mockRandom(() => 0.999999);
    try { globalThis.executeAttackCard(card, [0]); } finally { unmockRandom(); }
    assert.strictEqual(foe.hp, 820, "三段每段 15×400%=60，没打出 180");
    assert.strictEqual(foe._interrupted, undefined, "三段合计 180 过了 100 线，但每段都没过，不该打断");
    assert.strictEqual(globalThis.peekEnemyIntent(foe).kind, "skill", "读条被合计伤害误判掉了");
});

test("打断：攻击卡单段过线会打断，这一手改普攻并清掉标记", () => {
    /* 第二招随时可放：打断只让被打中的那一招进冷却，若 resolve 没消费标记而只是重抽，
       它就会当场改放第二招——这样才量得到「这一手真的改成了普攻」 */
    const foe = interruptWorld({
        skills: [
            { name: "裂地斩", mpCost: 20, damagePercent: 150, chance: 1 },
            { name: "蓄势", mpCost: 0, damagePercent: 50, chance: 1 }
        ],
        _skillCd: [0, 0]
    });
    mockRandom(() => 0);
    let telegraphed;
    try { telegraphed = globalThis.peekEnemyIntent(foe); } finally { unmockRandom(); }
    assert.strictEqual(telegraphed.name, "裂地斩", "读条没落在第一招，后面的冷却断言会错位");
    /* 攻击卡必须经 damageEnemyByCard 把 cardHit 传下去：漏了这个选项，下面这条就只剩普攻 */
    const card = { id: "heavy", name: "巨力一击", type: "attack", extraDamagePercent: 7, targetType: "single", mpCost: 0 };
    mockRandom(() => 0.999999);
    try { globalThis.executeAttackCard(card, [0]); } finally { unmockRandom(); }
    assert.strictEqual(foe.hp, 895, "15 攻 × 700% 应打出 105");
    assert.strictEqual(foe._interrupted, true, "105 点单段过了 100 线，攻击卡却没触发打断");
    assert.deepStrictEqual(foe._skillCd, [2, 0], "被打中的那一招该进冷却，另一招不该被连带");

    const peek = globalThis.peekEnemyIntent(foe);
    assert.strictEqual(peek.kind, "attack", "打断后的读条没改成普攻");
    assert.strictEqual(peek.interrupted, true, "普攻视图没标出「被打断」");
    mockRandom(() => 0);   // 两招 chance 都是 1：没被拦住就一定会放
    let skill;
    try { skill = globalThis.resolveEnemyIntent(foe); } finally { unmockRandom(); }
    assert.strictEqual(skill, null, "读条被打断了，出手却还是那招技能");
    assert.strictEqual(foe._interrupted, undefined, "出手后没消费掉打断标记");

    foe._interrupted = true;   // 模拟整轮眩晕、resolve 没跑到的残标记
    globalThis.enablePlayerTurn();
    assert.strictEqual(foe._interrupted, undefined, "跨回合的打断标记没清干净");
});

test("打断：普攻读条与没露出来的预告都打不断", () => {
    const foe = interruptWorld({ mp: 0 });   // 没蓝才知道这一手确实是普攻
    foe._intent = { kind: "attack" };
    globalThis.applyDamage(foe, 500, GAME.player, { cardHit: true });
    assert.strictEqual(foe._interrupted, undefined, "普攻不是技能，不该被打断");
    assert.strictEqual(globalThis.peekEnemyIntent(foe).kind, "attack");

    const blind = interruptWorld();
    delete blind._intent;              // 玩家没见过预告：不凭空造一条再打掉
    globalThis.applyDamage(blind, 500, GAME.player, { cardHit: true });
    assert.strictEqual(blind._interrupted, undefined, "没有读条时凭空打断了技能");
    assert.strictEqual(blind._skillCd[0], 0, "没有读条却把技能塞进了冷却");
});

test("打断：护盾吃下的那截不算，露出来的伤害够线才算", () => {
    const blocked = interruptWorld({ statuses: { shield: { value: 500, dur: 2 } } });
    globalThis.peekEnemyIntent(blocked);
    globalThis.applyDamage(blocked, 300, GAME.player, { cardHit: true });
    assert.strictEqual(blocked._interrupted, undefined, "护盾全吃了还按请求伤害打断");
    assert.strictEqual(blocked._skillCd[0], 0);

    const through = interruptWorld({ statuses: { shield: { value: 50, dur: 2 } } });
    globalThis.peekEnemyIntent(through);
    globalThis.applyDamage(through, 160, GAME.player, { cardHit: true });
    assert.strictEqual(through._interrupted, true, "盾只挡了 50，露出来的 110 过了 100 线却没打断");
});

test("打断：王与领袖本场只吃一次，第二次读条照样放", () => {
    const king = interruptWorld({
        id: "int_lion_king", name: "试招狮王", rank: "王",
        skills: [
            { name: "裂地斩", mpCost: 20, damagePercent: 150, chance: 1 },
            { name: "狮子吼", mpCost: 20, damagePercent: 120, chance: 1 }
        ],
        _skillCd: [0, 0]
    });
    mockRandom(() => 0);
    let firstPeek;
    try { firstPeek = globalThis.peekEnemyIntent(king); } finally { unmockRandom(); }
    assert.strictEqual(firstPeek.name, "裂地斩", "单技能夹具之外的第一手没落在第一张，后续断言会错位");
    globalThis.applyDamage(king, 140, GAME.player, { cardHit: true });   // 14% 正好踩线
    assert.strictEqual(king._interrupted, true, "王的第一条读条该被打断");
    assert.strictEqual(king._skillCd[0], 4, "王的技能冷却没按王档 4 回合记");
    assert.strictEqual(king._interruptUsed, true, "王没有记下本场已经吃过一次打断");

    mockRandom(() => 0);
    try { globalThis.resolveEnemyIntent(king); } finally { unmockRandom(); }
    const second = globalThis.peekEnemyIntent(king);
    assert.strictEqual(second.kind, "skill", "第一招进冷却后，第二招没重新读条");
    assert.strictEqual(second.name, "狮子吼");
    assert.strictEqual(second.interruptUsed, true, "读条没报「本场打断已用」");
    globalThis.applyDamage(king, 140, GAME.player, { cardHit: true });
    assert.strictEqual(king._interrupted, undefined, "王在同一场里被第二次打断");
    assert.strictEqual(king._skillCd[1], 0, "第二次命中不该把第二招也塞进冷却");
    assert.strictEqual(globalThis.peekEnemyIntent(king).kind, "skill", "王的第二条读条被吞了");
});

test("打断：百分比最大生命卡也走 cardHit 这条线", () => {
    const foe = interruptWorld();
    globalThis.peekEnemyIntent(foe);
    const card = { id: "pct20", name: "断脉", type: "skill", percentOfTargetMaxHp: 0.2, targetType: "single", mpCost: 0 };
    globalThis.executeSkillCard(card, [0]);
    assert.strictEqual(foe.hp, 800, "20% 最大生命应打掉 200");
    assert.strictEqual(foe._interrupted, true, "percentOfTargetMaxHp 分支漏了 cardHit");
});

/* =========================================================
 * 重开闸（2026-10-20）：只有战败结算后才允许重整旗鼓
 * ========================================================= */
function restartWorld() {
    freshWorld();
    GAME.unlockedCards = Array.from({ length: 15 }, () => U.deepClone(GAME.cardMap.c1));
    GAME.deployedCards = Array.from({ length: 15 }, () => U.deepClone(GAME.cardMap.c1));
    GAME.lastEnemyDef = U.deepClone(GAME.data.enemies[0]);
    GAME.lastBattleOpts = {};
    GAME.battleActive = false;
    GAME.busy = false;
    GAME.phase = "ended";
    GAME.canRestart = false;
    GAME.player.hp = 1;
    globalThis.GameLog.entries.length = 0;
}
test("重开闸：只有战败后才开，战斗中/结算窗口/未战败一律不接", () => {
    restartWorld();
    globalThis.restartBattle();
    assert.strictEqual(GAME.battleActive, false, "没战败也重开了");
    assert.strictEqual(GAME.player.hp, 1, "被拒的重开不该顺手回满血");
    assert.ok(globalThis.GameLog.entries.some((e) => /只有战败后/.test(e.msg) && e.toast), "拒绝没让玩家看见");

    GAME.canRestart = true; GAME.battleActive = true; GAME.busy = false;
    globalThis.restartBattle();
    assert.strictEqual(GAME.player.hp, 1, "战斗中重开把血回满了");
    assert.strictEqual(GAME.battleActive, true);

    GAME.battleActive = false; GAME.busy = true;
    globalThis.restartBattle();
    assert.strictEqual(GAME.player.hp, 1, "敌方结算窗口里重开了");
    assert.strictEqual(GAME.battleActive, false);

    GAME.busy = false; GAME.canRestart = true;
    globalThis.restartBattle();
    assert.strictEqual(GAME.battleActive, true, "战败后的重开没开战");
    assert.strictEqual(GAME.canRestart, false, "开战后重开闸没关回去");
    assert.strictEqual(GAME.player.hp, GAME.player.hpMax, "重开没把状态回满");
});

test("战败才开重开闸：胜利/逃跑关，正常战败开", () => {
    freshWorld(); startSimpleBattle();
    GAME.canRestart = true;   // 模拟上一场战败留下的闸
    globalThis.endBattle(true);
    assert.strictEqual(globalThis.canRestartBattle(), false, "胜利后还能重开");

    startSimpleBattle();
    GAME.canRestart = true;
    globalThis.endBattle(false, "escape");
    assert.strictEqual(globalThis.canRestartBattle(), false, "逃跑后还能重开");

    startSimpleBattle();
    GAME.canRestart = false;
    GAME.lastEnemyDef = { id: "rat_normal" };
    globalThis.endBattle(false, "defeat");
    assert.strictEqual(globalThis.canRestartBattle(), true, "正常战败后没开闸");
});

function rollbackMapHarness() {
    const originalMap = globalThis.GameMap;
    const originalSave = globalThis.saveGame;
    const seen = { encounters: [], cleared: [] };
    globalThis.GameMap = {
        noteCardLoss() { return null; },
        onBattleResolved(victory, cause) {
            const encounter = GAME.mapEncounter && U.deepClone(GAME.mapEncounter);
            seen.encounters.push({ victory, cause, encounter });
            if (victory && encounter) seen.cleared.push(encounter.entityId);
            GAME.mapEncounter = null;
        }
    };
    globalThis.saveGame = () => {};
    return {
        seen,
        restore() { globalThis.GameMap = originalMap; globalThis.saveGame = originalSave; }
    };
}

test("重开账：杀一只→战败→重开→再胜利不重复记账，地图实体与已消费复仇队列保持正确", () => {
    realDataWorld();
    const harness = rollbackMapHarness();
    const white1 = GAME.cardMap.white1;
    GAME.unlockedCards = Array.from({ length: 15 }, () => U.deepClone(white1));
    GAME.deployedCards = Array.from({ length: 15 }, () => U.deepClone(white1));
    GAME.player.exp = 25;
    GAME.stats = { wins: 2, losses: 4, escapes: 1, kills: 7, crits: 3, dodges: 4, dmgDealt: 50, dmgTaken: 60, chapterUnlocksUntil: 99 };
    GAME.chapterProgress = 5;
    GAME.defeatedNormal = [];
    GAME.wanderingKing = "rat_normal";
    GAME.revengeQueue = ["snake_normal"];
    GAME.rewardPity = 0;
    GAME._beastKillCards = { rat: [] };
    const encounter = { zid: "rat", entityId: "rat_entity", x: 2, y: 3 };
    GAME.mapEncounter = U.deepClone(encounter);
    try {
        mockRandom(() => 0.999);
        globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_normal")));
        assert.strictEqual(GAME.enemies.length, 4, "三只普通怪加一只已消费复仇体，夹具未成立");
        assert.deepStrictEqual(GAME.revengeQueue, [], "开战没有消费复仇队列");
        GAME.enemies[0].expReward = 10;
        GAME.enemies[0]._killCard = white1;
        mockRandom(() => 0);
        globalThis.handleEnemyDefeat(0);
        assert.strictEqual(GAME.stats.kills, 8);
        assert.deepStrictEqual(GAME.defeatedNormal, ["rat_normal"]);
        globalThis.endBattle(false);
        assert.strictEqual(GAME.stats.losses, 5, "战败次数必须保留");
        assert.strictEqual(GAME.player.exp, 32, "击杀经验后的 10% 惩罚未按原口径落账");
        assert.strictEqual(GAME.unlockedCards.length, 14, "战败丢卡未生效");
        assert.strictEqual(GAME.mapEncounter, null, "地图收束未清空遭遇");

        globalThis.restartBattle();
        assert.strictEqual(GAME.battleActive, true, "战败后无法重开");
        assert.strictEqual(GAME.enemies.length, 1, "重开应重新随机怪群，且不能恢复已消费复仇体");
        assert.deepStrictEqual(GAME.revengeQueue, [], "重开把已消费的复仇队列恢复出来了");
        assert.strictEqual(GAME.player.exp, 22, "重开只回滚击杀奖励，10% 战败扣经验应保留");
        assert.strictEqual(GAME.stats.kills, 7, "重开没有撤销本场击杀统计");
        assert.strictEqual(GAME.stats.losses, 5, "重开把战败次数撤销了");
        assert.deepStrictEqual(GAME.defeatedNormal, [], "重开没有撤销碾压名册");
        assert.strictEqual(GAME.wanderingKing, "rat_normal", "本场击杀清掉的过所王欠账没有恢复");
        assert.deepStrictEqual(GAME._beastKillCards, { rat: [] }, "本界界兽击杀记录没有回滚");
        assert.deepStrictEqual(GAME.mapEncounter, encounter, "重开前没有恢复原地图遭遇坐标");

        mockRandom(() => 0.999);
        GAME.enemies[0].expReward = 10;
        GAME.enemies[0]._killCard = white1;
        globalThis.handleEnemyDefeat(0);
        assert.strictEqual(GAME.stats.kills, 8, "重开胜利后击杀只应记一次");
        assert.strictEqual(GAME.stats.losses, 5, "重开胜利误改了战败次数");
        assert.strictEqual(GAME.player.exp, 32, "重开胜利重复发放了上一场击杀经验");
        assert.deepStrictEqual(GAME.defeatedNormal, ["rat_normal"]);
        assert.deepStrictEqual(harness.seen.cleared, ["rat_entity"], "重开胜利没有清掉原地图实体");
    } finally {
        unmockRandom();
        harness.restore();
    }
});

test("重开账：升级解锁、碎片、整卡、信物、王战写侧全部回滚，战败惩罚保留", () => {
    const talismanPath = path.join(__dirname, "../js/core/talisman.js");
    const hadTalisman = Object.prototype.hasOwnProperty.call(globalThis, "GameTalisman");
    const originalTalisman = globalThis.GameTalisman;
    const cachedTalisman = require.cache[talismanPath];
    delete require.cache[talismanPath];
    require(talismanPath);
    realDataWorld();
    const harness = rollbackMapHarness();
    const white1 = GAME.cardMap.white1;
    GAME.unlockedCards = Array.from({ length: 15 }, () => U.deepClone(white1));
    GAME.deployedCards = Array.from({ length: 15 }, () => U.deepClone(white1));
    GAME.player.exp = 41; // 猪王击杀给 25：升到 Lv2 后余 16，战败扣 1
    GAME.stats = { wins: 2, losses: 4, escapes: 1, kills: 7, crits: 3, dodges: 4, dmgDealt: 50, dmgTaken: 60, chapterUnlocksUntil: 99 };
    GAME.shards = { blue1: 2 };
    GAME.chapterProgress = 6;
    GAME.defeatedNormal = [];
    GAME.wanderingKing = "pig_king";
    GAME._beastKillCards = { pig: [{ id: "old", name: "旧牌", foe: "旧妖", school: "atk" }] };
    const encounter = { zid: "pig", entityId: "pig_entity", x: 4, y: 6 };
    GAME.mapEncounter = U.deepClone(encounter);
    try {
        mockRandom(() => 0.999);
        globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "pig_king")));
        const normal = U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_normal"));
        normal.expReward = 0;
        const revenge = U.deepClone(normal);
        revenge.revengeForm = true; revenge.name = "复仇·普通老鼠"; revenge.expReward = 0;
        const survivor = U.deepClone(normal);
        GAME.enemies.push(revenge, normal, survivor);
        mockRandom(() => 0);

        const king = GAME.enemies[0];
        king.expReward = 25; king._killCard = white1;
        globalThis.handleEnemyDefeat(0);
        assert.strictEqual(GAME.player.level, 2, "击杀经验没有触发升级，升级副作用门量不到");
        assert.strictEqual(globalThis.GameTalisman.owned("pig"), true, "猪王信物没有发放");
        assert.ok(GAME.unlockedCards.some((c) => c.id === "white6"), "升级解锁卡没有发放");
        assert.strictEqual(Object.values(GAME.shards).reduce((a, b) => a + b, 0), 3, "王战碎片没有发放");

        GAME.enemies[0]._killCard = white1;
        /* 白档整卡分支在现行掉率表里没有自然可达的仇敌组合，固定稀有度门槛以独立验证该写侧。 */
        const originalGateRarity = globalThis.gateRarity;
        globalThis.gateRarity = () => "white";
        try { globalThis.handleEnemyDefeat(0); }
        finally { globalThis.gateRarity = originalGateRarity; }
        assert.ok(GAME.unlockedCards.some((c) => c.id === "white2"), "白卡整卡掉落没有发放");
        GAME.enemies[0]._killCard = white1;
        globalThis.handleEnemyDefeat(0);
        assert.deepStrictEqual(GAME.defeatedNormal, ["rat_normal"]);
        assert.strictEqual(GAME.stats.kills, 10);
        assert.strictEqual(GAME.player.exp, 16);
        assert.strictEqual(GAME.chapterProgress, 0);
        assert.strictEqual(GAME.wanderingKing, null);
        assert.strictEqual(GAME._beastKillCards.pig.length, 2);

        globalThis.endBattle(false, "defeat");
        assert.strictEqual(GAME.player.exp, 15, "战败扣经验没有保留");
        assert.strictEqual(GAME.unlockedCards.length, 20, "三份击杀奖励加丢一张卡后的数量不符");
        globalThis.restartBattle();
        assert.strictEqual(GAME.battleActive, true, "先杀唯一王再战败后，被 deadUniques 守卫挡住了重开");
        assert.strictEqual(GAME.player.level, 1, "升级没有回滚");
        assert.strictEqual(GAME.player.exp, 40, "应恢复开战经验再保留同一笔 1 点战败扣除");
        assert.strictEqual(GAME.player.hpMax, 140, "信物常驻生命没有随阵亡名册回滚");
        assert.deepStrictEqual(globalThis.GameTalisman.ownedList(), [], "信物闭包仍持有已回滚的王");
        assert.deepStrictEqual(GAME.deadUniques, []);
        assert.deepStrictEqual(GAME.defeatedNormal, []);
        assert.deepStrictEqual(GAME.shards, { blue1: 2 }, "击杀碎片没有回滚");
        assert.strictEqual(GAME.unlockedCards.length, 14, "升级解锁、整卡奖励与战败丢卡的账没有分开");
        assert.ok(!GAME.unlockedCards.some((c) => c.id === "white2" || c.id === "white6"), "回滚后仍保留本场整卡或升级解锁");
        assert.strictEqual(GAME.deployedCards.length, 14, "战败丢卡没有同步撤下部署份");
        assert.strictEqual(GAME.stats.kills, 7, "本场三只击杀统计没有全部回滚");
        assert.strictEqual(GAME.stats.losses, 5, "战败次数被回滚");
        assert.strictEqual(GAME.chapterProgress, 6, "王战章节进度没有恢复");
        assert.strictEqual(GAME.wanderingKing, "pig_king", "过所王欠账没有恢复");
        assert.deepStrictEqual(GAME._beastKillCards, { pig: [{ id: "old", name: "旧牌", foe: "旧妖", school: "atk" }] }, "界兽记录没有恢复");
        assert.deepStrictEqual(GAME.mapEncounter, encounter, "唯一王重开丢失了原地图遭遇");

        mockRandom(() => 0.999);
        GAME.enemies[0].expReward = 25;
        GAME.enemies[0]._killCard = white1;
        globalThis.handleEnemyDefeat(0);
        assert.strictEqual(GAME.player.exp, 15, "重开胜利重复发放了上一场升级经验");
        assert.strictEqual(GAME.stats.kills, 8, "重开胜利重复结算了上一场三只击杀");
        assert.strictEqual(GAME.stats.losses, 5);
        assert.strictEqual(Object.values(GAME.shards).reduce((a, b) => a + b, 0), 3, "重开胜利碎片只应新增一份");
        assert.ok(!GAME.unlockedCards.some((c) => c.id === "white2"), "上一场复仇体整卡在重开后重复发放");
        assert.deepStrictEqual(GAME.deadUniques, ["pig_king"]);
        assert.strictEqual(GAME.player.hpMax, 270, "重开胜利后的猪王信物常驻加成没有生效");
        assert.deepStrictEqual(harness.seen.cleared, ["pig_entity"], "唯一王重开胜利没有清原地图实体");
    } finally {
        unmockRandom();
        harness.restore();
        if (hadTalisman) globalThis.GameTalisman = originalTalisman;
        else delete globalThis.GameTalisman;
        if (cachedTalisman) require.cache[talismanPath] = cachedTalisman;
        else delete require.cache[talismanPath];
    }
});

test("重开账：只回滚击杀奖励，本场永久卡、剧情祝福与满级星辉前成长保持分离", () => {
    realDataWorld();
    const harness = rollbackMapHarness();
    GAME.unlockedCards = Array.from({ length: 15 }, () => U.deepClone(GAME.cardMap.white1));
    GAME.deployedCards = Array.from({ length: 15 }, () => U.deepClone(GAME.cardMap.white1));
    GAME.player.level = GAME.data.levels.length;
    const maxLevel = globalThis.getLevelInfo(GAME.player.level);
    GAME.player.exp = maxLevel.expTo - 5;
    GAME.player.starlight = 0;
    GAME.player.starRank = 0;
    GAME.player.perm = { atkPercent: 0, defPercent: 0, hpMultiplier: 1, mpMultiplier: 1, crit: 0, dodge: 0, res: 0 };
    GAME.player.permGains = {};
    GAME.player.permUses = {};
    GAME.player.blessing = false;
    GAME.stats = { wins: 0, losses: 0, escapes: 0, kills: 0, crits: 0, dodges: 0, dmgDealt: 0, dmgTaken: 0 };
    GAME.defeatedNormal = [];
    GAME.mapEncounter = { zid: "rat", entityId: "rat_entity", x: 1, y: 2 };
    try {
        mockRandom(() => 0.999);
        globalThis.startBattleWithEnemy(U.deepClone(GAME.data.enemies.find((e) => e.id === "rat_normal")));
        GAME.hand = [U.deepClone(GAME.cardMap.purple23)];
        GAME.selectedCardIndex = 0;
        GAME.player.mp = GAME.player.mpMax;
        globalThis.useSelectedCard();
        assert.strictEqual(GAME.player.permUses.purple23, 1, "本场永久卡没有实际使用");
        globalThis.triggerLiyueBlessing();
        assert.strictEqual(GAME.player.blessing, true, "剧情祝福没有实际发放");
        const permBeforeKill = U.deepClone(GAME.player.perm);
        const gainsBeforeKill = U.deepClone(GAME.player.permGains);
        const hpBeforeKill = GAME.player.hpMax;

        GAME.enemies[0].expReward = globalThis.STARLIGHT_STEP + 5;
        globalThis.handleEnemyDefeat(0);
        assert.strictEqual(GAME.player.starRank, 1, "击杀溢出经验没有触发满级星辉成长");
        globalThis.endBattle(false, "defeat");
        globalThis.restartBattle();
        assert.strictEqual(GAME.battleActive, true, "重开失败");
        assert.strictEqual(GAME.player.exp, maxLevel.expTo - 5, "战败满级零扣经验，重开不应吞掉原经验");
        assert.strictEqual(GAME.player.starlight, 0, "击杀星辉没有回滚");
        assert.strictEqual(GAME.player.starRank, 0, "击杀星辉阶数没有回滚");
        assert.strictEqual(GAME.player.permUses.purple23, 1, "重开撤销了本场非奖励永久卡使用");
        assert.strictEqual(GAME.player.blessing, true, "重开撤销了本场剧情祝福");
        assert.strictEqual(GAME.unlockedCards.filter((c) => c.id === "liyue_bless").length, 1, "重开撤销了剧情祝福卡");
        assert.strictEqual(GAME.player.hpMax, hpBeforeKill, "重开把非奖励成长或击杀星辉的生命账算错");
        Object.keys(permBeforeKill).forEach((key) => {
            assert.ok(Math.abs((GAME.player.perm[key] || 0) - permBeforeKill[key]) < 1e-9, `永久属性 ${key} 没有精确分离奖励成长`);
        });
        assert.deepStrictEqual(GAME.player.permGains, gainsBeforeKill, "重开把非奖励成长或星辉预算混在一起回滚");
    } finally {
        unmockRandom();
        harness.restore();
    }
});

test("奖励触发：普通胜利 20% 闸，0.19 触发、0.20 不触发", () => {
    const hadHooks = Object.prototype.hasOwnProperty.call(globalThis, "GameHooks");
    const savedHooks = globalThis.GameHooks;
    const realRandom = Math.random;
    let offers = 0;
    globalThis.GameHooks = { offerCardReward: () => { offers++; } };
    const winAt = (roll) => {
        freshWorld();
        startSimpleBattle();
        GAME.lastEnemyDef = { id: "rat_normal" };
        GAME.rewardPity = 0;
        Math.random = () => roll;
        globalThis.endBattle(true);
    };
    try {
        winAt(0.19);
        assert.strictEqual(offers, 1, "0.19 落在 20% 内却没触发三选一");
        winAt(0.20);
        assert.strictEqual(offers, 1, "0.20 已到闸外仍触发了三选一：概率写成 15% 或 <= 了");
    } finally {
        Math.random = realRandom;
        if (hadHooks) globalThis.GameHooks = savedHooks;
        else delete globalThis.GameHooks;
    }
});

/* ---------------- 🔥 尸体过毒：负面状态不再跟着宿主一起凉 ----------------
   先杀哪一个原来不是一道题：把带毒的那只打死，毒就跟着没了，下一只干干净净。
   这一组钉的是「尸体把还剩几回合的毒递给下一个活口」这条新规矩，以及它不该管的边界
   （逃走的不算尸体、清场的不许炸、叠在旧状态上只许并长不许削短）。 */
function contagionFoe(name, extra = {}) {
    return Object.assign({
        id: "rat_normal", name, hp: 100, hpMax: 100, atk: 5, def: 0, crit: 0, dodge: 0,
        expReward: 0, fleeThreat: 0.8, skills: [], _skillCd: [], statuses: {}
    }, extra);
}
const spreadLines = () => globalThis.GameLog.entries.filter((e) => e.msg.includes("下风口"));

test("尸体过毒：带燃烧与中毒的敌人倒下，下一个活口接住剩余回合数", () => {
    freshWorld();
    GAME.battleActive = true; GAME.phase = "player";
    const corpse = contagionFoe("老鼠甲", { statuses: { burn: { dur: 3 }, poison: { dur: 2, percent: 0.05 }, atkDown: { dur: 5, percent: 0.2 } } });
    const heir = contagionFoe("老鼠乙", { statuses: {} });
    GAME.enemies = [corpse, heir];
    GAME.selectedEnemyIndex = 0;
    corpse.hp = 0;
    globalThis.GameLog.entries.length = 0;
    globalThis.handleEnemyDefeat(0);

    assert.strictEqual(GAME.enemies.length, 1, "该移除的只有死掉那一只");
    assert.strictEqual(GAME.enemies[0], heir);
    assert.ok(heir.statuses.burn && heir.statuses.poison, "传染没落地");
    assert.strictEqual(heir.statuses.burn.dur, 3, "燃烧没按剩余回合数传下去");
    assert.strictEqual(heir.statuses.poison.dur, 2, "中毒没按剩余回合数传下去");
    assert.strictEqual(heir.statuses.poison.percent, 0.05, "只带了计时没带数值：新宿主会按默认强度掉血");
    assert.strictEqual(heir.statuses.atkDown, undefined, "atkDown 挂在宿主自己的面板上，不在传染表里");
    assert.strictEqual(spreadLines().length, 1, "传染得在日志里说一句");
    assert.ok(spreadLines()[0].msg.includes("老鼠甲") && spreadLines()[0].msg.includes("老鼠乙"), "那句话没说清谁传给谁：" + spreadLines()[0].msg);
    assert.notStrictEqual(spreadLines()[0].toast, true, "战斗过程事件不许占 toast 层");
});

test("尸体过毒：眩晕/魅惑/降面板一类不传染", () => {
    freshWorld();
    GAME.battleActive = true; GAME.phase = "player";
    const corpse = contagionFoe("老鼠甲", { statuses: {
        stun: { dur: 2 }, charm: { dur: 3 }, fear: { dur: 4, percent: 0.3 },
        atkDown: { dur: 2, percent: 0.1 }, defDown: { dur: 2, percent: 0.1 },
        critDown: { dur: 2, percent: 0.1 }, dodgeDown: { dur: 2, percent: 0.1 }, resDown: { dur: 2, points: 10 }
    } });
    const heir = contagionFoe("老鼠乙", { statuses: {} });
    GAME.enemies = [corpse, heir];
    corpse.hp = 0;
    globalThis.GameLog.entries.length = 0;
    globalThis.handleEnemyDefeat(0);
    /* stun/charm 传过去是白送对面一回合（奖励不是惩罚）；降面板那几样挂在宿主自己的面板上，
       下一只进场时面板本来就满，传过去等于没传 */
    assert.deepStrictEqual(heir.statuses, {}, "不传染的名单里漏了哪个，活口就白捡了一身");
    assert.strictEqual(spreadLines().length, 0, "身上没东西可传却喊了传染");
});

test("传染表是设计裁定：只有伤害类走人，名单当场对账", () => {
    assert.deepStrictEqual(C.CONTAGIOUS_STATUS.slice().sort(), ["bleed", "burn", "flameField", "mark", "poison", "water"],
        "传染表被加了/减了成员：要么 stun/降面板混进来（白送对面一回合），要么伤害类漏了");
    C.CONTAGIOUS_STATUS.forEach((k) => assert.ok(C.NEGATIVE_STATUS.includes(k), `传染表里混进了非负面状态：${k}`));
});

test("逃走的不是尸体：tryEnemyFlee 那一身毒跟着它自己走", () => {
    freshWorld();
    GAME.battleActive = true; GAME.phase = "player";
    const runner = contagionFoe("老鼠甲", { hp: 3, hpMax: 100, statuses: { burn: { dur: 3 }, poison: { dur: 4, percent: 0.05 } } });
    const heir = contagionFoe("老鼠乙", { statuses: {} });
    GAME.enemies = [runner, heir];
    mockRandom(() => 0);   /* tendency 0.8 × 0.5 = 0.4，掷 0 必定逃 */
    try { assert.strictEqual(globalThis.tryEnemyFlee(runner), true, "夹具没让它逃走，这条什么也量不到"); }
    finally { unmockRandom(); }
    assert.strictEqual(GAME.enemies.length, 1);
    assert.deepStrictEqual(heir.statuses, {}, "它带着伤跑了，不是被杀死：不该在场上留毒");
    assert.strictEqual(runner.statuses.burn.dur, 3, "毒该跟着它一起走");
});

test("最后一具尸体：清场不传染也不炸", () => {
    freshWorld();
    GAME.battleActive = true; GAME.phase = "player";
    const corpse = contagionFoe("老鼠甲", { statuses: { burn: { dur: 3 }, poison: { dur: 2 } } });
    GAME.enemies = [corpse];
    GAME.selectedEnemyIndex = 0;
    corpse.hp = 0;
    globalThis.GameLog.entries.length = 0;
    assert.doesNotThrow(() => globalThis.handleEnemyDefeat(0), "场上没活口了，传染这一路必须空转");
    assert.strictEqual(GAME.enemies.length, 0);
    assert.strictEqual(spreadLines().length, 0, "一个人没有，喊谁「站在下风口」");
    assert.strictEqual(corpse.statuses.burn.dur, 3, "递不出去就不该把尸体身上的状态搬空");
});

test("传染不削短：新棒身上还剩 5 回合的火，不会被尸体的 2 回合浇灭", () => {
    freshWorld();
    GAME.battleActive = true; GAME.phase = "player";
    const corpse = contagionFoe("老鼠甲", { statuses: { burn: { dur: 2 }, poison: { dur: 4, percent: 0.05 }, mark: { dur: 1 } } });
    const heir = contagionFoe("老鼠乙", { statuses: { burn: { dur: 5 }, poison: { dur: 1, percent: 0.05 }, mark: { dur: 3 } } });
    GAME.enemies = [corpse, heir];
    corpse.hp = 0;
    globalThis.handleEnemyDefeat(0);
    /* 引擎没有层数概念，重叠规则是「取剩余回合数的最大值」（见 status.js applyStatus）：
       短的不盖长的、长的并进来，这一条静悄悄坏掉最难查 */
    assert.strictEqual(heir.statuses.burn.dur, 5, "剩得更多的旧状态被尸体的短账覆盖了");
    assert.strictEqual(heir.statuses.poison.dur, 4, "尸体上更长的那份该并进来");
    assert.strictEqual(heir.statuses.mark.dur, 3, "宿主自己的 3 回合标记不该被尸体的 1 回合抹平");
});

test("活口的免疫照样挡传染：递毒不是免疫的后门", () => {
    freshWorld();
    GAME.battleActive = true; GAME.phase = "player";
    const corpse = contagionFoe("老鼠甲", { statuses: { burn: { dur: 3 }, poison: { dur: 2 } } });
    const heir = contagionFoe("老鼠乙", { statuses: { immune: { count: 4 } } });
    GAME.enemies = [corpse, heir];
    corpse.hp = 0;
    globalThis.GameLog.entries.length = 0;
    globalThis.handleEnemyDefeat(0);
    assert.strictEqual(heir.statuses.burn, undefined, "免疫该挡下传染的燃烧");
    assert.strictEqual(heir.statuses.poison, undefined, "免疫该挡下传染的中毒");
    assert.strictEqual(heir.statuses.immune.count, 2, "两次抵挡该消耗两枚计数");
    assert.strictEqual(spreadLines().length, 0, "一身毒全被挡下还喊「它站在下风口」，是在演没发生的事");
});

test("传染只递给还活着的：选中下标指着另一具还没收的尸体时往后找", () => {
    freshWorld();
    GAME.battleActive = true; GAME.phase = "player";
    const corpse = contagionFoe("老鼠甲", { statuses: { burn: { dur: 2 } } });
    const alsoDead = contagionFoe("老鼠乙", { hp: 0, statuses: {} });
    const heir = contagionFoe("老鼠丙", { statuses: {} });
    GAME.enemies = [corpse, alsoDead, heir];
    GAME.selectedEnemyIndex = 1;   /* 选中那一格已经是具还没被 checkEnemyDeaths 收走的尸体 */
    corpse.hp = 0;
    globalThis.handleEnemyDefeat(0);
    assert.strictEqual(GAME.enemies.length, 2);
    assert.strictEqual(heir.statuses.burn.dur, 2, "活口没接住火");
    assert.strictEqual(alsoDead.statuses.burn, undefined, "已经倒下的不该接传染");
});

/* ---------------- 🔥 跨卡连段（候选 6） ---------------- */
test("🔥 跨卡连段：同牌型连续累计、换牌型重置，且不改单卡伤害", () => {
    freshWorld(); startSimpleBattle();
    GAME.busy = false;
    GAME.playCardsLimit = 5;
    GAME.player.mp = 100;
    GAME.player.crit = 0;
    GAME.enemies[0].hp = 9999; GAME.enemies[0].hpMax = 9999; GAME.enemies[0].dodge = 0; GAME.enemies[0].atk = 0;

    const play = (id) => {
        GAME.playedThisTurn = 0;
        GAME.hand = [U.deepClone(GAME.cardMap[id])];
        GAME.selectedCardIndex = 0;
        const before = GAME.enemies[0].hp;
        globalThis.useSelectedCard(0);
        return before - GAME.enemies[0].hp;
    };

    const dmg1 = play("c1");
    assert.strictEqual(GAME.comboType, "attack", "第一张攻击牌没有起连段");
    assert.strictEqual(GAME.comboCount, 1);
    const dmg2 = play("c1");
    assert.strictEqual(GAME.comboCount, 2, "第二张同牌型没有累加");
    assert.strictEqual(dmg2, dmg1, "连段改了单卡伤害：候选 6 只做表现计数");

    play("c2");
    assert.strictEqual(GAME.comboType, "defense", "换牌型后连段没有换花色");
    assert.strictEqual(GAME.comboCount, 1, "换牌型后连段没有重置");
});

test("🈹 封牌换力：主动封牌本周目攻击 +1/张、上限 10，自封与偷牌不加", () => {
    freshWorld(); startSimpleBattle();
    GAME.battleDeck = ["c1", "c2", "c1"];
    GAME.discardPile = [];
    GAME.banishedCards = [];
    GAME.player.sealAtk = 0;
    globalThis.recalcPlayerStats();
    const atk0 = GAME.player.atk;

    mockRandom(() => 0);
    try {
        assert.strictEqual(globalThis.banishFromDeck(1), 1, "封牌没有封掉一张");
    } finally { unmockRandom(); }
    assert.strictEqual(GAME.player.sealAtk, 1, "主动封 1 张没有记 1 点封牌攻击");
    assert.strictEqual(GAME.player.atk, atk0 + 1, "封牌攻击没有进 recalcPlayerStats 的 flat 项");

    GAME.player.sealAtk = 10;
    globalThis.recalcPlayerStats();
    const atkCap = GAME.player.atk;
    mockRandom(() => 0);
    try { globalThis.banishFromDeck(1); } finally { unmockRandom(); }
    assert.strictEqual(GAME.player.sealAtk, 10, "封牌攻击越过了 10 点上限");
    assert.strictEqual(GAME.player.atk, atkCap, "到顶后攻击还在涨");

    GAME.player.sealAtk = 0;
    globalThis.recalcPlayerStats();
    globalThis.exhaustCard({ id: "c1", name: "自封测试" });
    assert.strictEqual(GAME.player.sealAtk, 0, "一次性自封被误算成主动封牌");
});
