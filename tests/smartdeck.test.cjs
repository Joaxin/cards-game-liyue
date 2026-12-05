/* =========================================================
 * smartdeck.test.cjs — UX 三包：🤖 按共鸣配卡 / 📋 配卡诊断 / 手牌反馈接线
 *
 * 按共鸣配卡的断言全部钉在共鸣档位上（6 张 ×1.10 / 10 张 ×1.25，真源 battle.js）：
 *   档位可达（不留「差一张」的 5 张死档）、肥池不摊薄、输出类下限、稀有度进目标函数
 *
 * 诊断的五条规则全部钉在引擎事实上（这是「有用性审查」的测试面）：
 *   ① 费用 > mpMax 的卡永远放不出来（battle.js recoverMp 封顶在 mpMax）
 *   ② 永久卡预算按 card.id 共享（player.js permUses 口径）
 *   ③ 集火增伤被 hasNegativeStatus 短路（battle.js calcDamage）
 *   ④ 零护盾零回复是取舍不是错误，成型（≥12 张）后才提醒
 *   ⑤ 共鸣处方要卡池真供得出那几张才开口（做不到的建议等于噪声）
 *
 * 运行：node --test tests/smartdeck.test.cjs
 * ========================================================= */
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");
const { readManual } = require("./doc-source.cjs");

[
    "../js/core/util.js",
    "../js/core/state.js",
    "../js/core/log.js",
    "../js/core/data.js",
    "../js/core/status.js"
].forEach((rel) => require(path.join(__dirname, rel)));

/* player.js / battle.js 在载入那一刻就把 GameLog / GameFx 解构成闭包常量（player.js:7），
   日志替身必须挂在它们之前——否则 logs 永远是空的，日志类断言会全绿着没测到 */
const logs = [];
globalThis.GameLog = { push: (msg, type, opts) => logs.push({ msg, type, opts }), scoped() { return this } };
globalThis.GameFx = { dirty: () => {}, float: () => {}, fx: () => {} };

[
    /* 共鸣倍率的真源在 battle.js，smartDeploy 现问它。不挂上就只能走兜底档（倍率恒 1），
       「共鸣优先」这条主线会全绿着没测到——本项目的老病根：参数没传就等于没测 */
    "../js/core/player.js",
    "../js/core/battle.js"
].forEach((rel) => require(path.join(__dirname, rel)));

const U = globalThis.GameUtil;
const GD = globalThis.GameData;
const GP = globalThis.GamePlayer;
assert.ok(U && GD && GP, "核心模块未挂齐");
(() => {
    /* 反假绿前置：替身要真被 player.js 的闭包抓到。载入顺序一旦排错，logs 会永远是空的，
       下面每条日志断言都会「全绿着没测到」——本项目的老病根 */
    const G = globalThis.GAME;
    G.player = { level: 1 }; G.deployedCards = [];
    GP.autoAddEpic();
    assert.ok(logs.some((l) => /10 级/.test(l.msg)), "GameLog 替身没挂上：player.js 抓到的是真总线");
    logs.length = 0;
})();

function freshGame() {
    /* GAME 是 state.js 的单例，player.js 闭包持有的就是它——只能就地清字段，不能替换 globalThis.GAME */
    const GAME = globalThis.GAME;
    GAME.cardMap = {}; GAME.cardsAll = []; GAME.unlockedCards = []; GAME.deployedCards = [];
    GAME.battleActive = false; GAME.stats = {};
    GAME.player = { level: 1, mpMax: 20, hp: 100, hpMax: 100, mp: 20 };
    return GAME;
}
freshGame();

/* ---------- 造卡工具：school 字段直接决定 GameData.cardSchool 的归类 ---------- */
function mk(id, rarity, mpCost, extra) {
    const c = Object.assign({ id, name: "卡" + id, emoji: "⚔️", type: "attack", rarity, mpCost }, extra);
    GAME.cardMap[id] = c;
    return c;
}
const SCHOOL_CARD = {
    atk:    { percent: 150 },
    arts:   { percent: 150, damageType: "arts" },
    truex:  { percent: 150, trueDamage: true },
    pierce: { percent: 150, ignoreDef: 30 },
    payoff: { percent: 150, conditional: { targetHasStatusMultiplier: 1.5 } },
    debuff: { percent: 150, applyStatusEnemy: { mark: 0.35, dur: 2 } },
    guard:  { shield: 150 },
    sustain:{ heal: 100 },
    hand:   { draw: 2 },
    seal:   { skillCdAdd: 2 },
    perm:   { permanent: true, effects: { atkUpPercent: 0.1 }, mpCost: 0 }
};
const ALL_SCHOOLS = Object.keys(SCHOOL_CARD);

/* ============ GameData.cardSchool 契约（保护从 ui.js 下沉的迁移） ============ */
test("流派判定口径：十一类各归各位，卡面字段即证据", () => {
    const expect = {
        hand: { draw: 2 }, seal: { skillCdAdd: 2 }, arts: { damageType: "arts" },
        truex: { trueDamage: true }, pierce: { ignoreDef: 30 },
        payoff: { conditionalExtraDamage: { condition: "targetHasDebuff", percent: 1 } },
        debuff: { applyStatusEnemy: { mark: 0.35, dur: 2 } },
        guard: { shield: 150 }, sustain: { heal: 100 }, perm: { permanent: true, effects: {} },
        atk: { percent: 150 }
    };
    Object.keys(expect).forEach((key) => assert.equal(GD.cardSchool(Object.assign({ id: "x" }, expect[key])), key));
    assert.equal(GD.cardSchool(null), "atk");
    assert.ok(GD.SCHOOL_LABEL.guard.includes("铁壁"), "ui.js 别名依赖 SCHOOL_LABEL 随行");
});

/* ============ 🤖 smartDeploy：目标函数只认结算真给钱的那两个数字 ============ */
/* 反「假绿」前置：共鸣倍率的真源在 battle.js。harness 没挂上它时 mulAt 会一路兜底成 1，
   下面每一条档位断言都会「全绿着没测到」——本项目的老病根，先在这里钉死 */
test("前置：共鸣倍率的真源已挂上（否则本文件的档位断言全是假的）", () => {
    assert.equal(typeof globalThis.synergyForSchool, "function", "battle.js 未加载：root.synergyForSchool 缺失");
    assert.equal(globalThis.synergyForSchool("atk", 5).mul, 1);
    assert.equal(globalThis.synergyForSchool("atk", 6).mul, 1.1, "6 张该吃 ×1.10");
    assert.equal(globalThis.synergyForSchool("atk", 10).mul, 1.25, "10 张该吃 ×1.25");
    assert.equal(globalThis.synergyForSchool("perm", 12).mul, 1, "🌟 永久不吃共鸣");
});

/* 造 n 张不同 id 的某一派卡：capOf 是 min(3, 拥有)，用不同 id 才不会互相抢额度 */
function deal(GAME, prefix, school, n, rarity, mpCost) {
    for (let i = 0; i < n; i++) {
        GAME.unlockedCards.push(mk(`${prefix}${i}`, rarity || "white", mpCost == null ? 2 : mpCost, SCHOOL_CARD[school]));
    }
}
const countOf = (deck, school) => deck.filter((c) => GD.cardSchool(c) === school).length;
const OFFENSE_SCHOOLS = ["atk", "arts", "truex", "pierce", "payoff"];
const offenseOf = (deck) => deck.filter((c) => OFFENSE_SCHOOLS.includes(GD.cardSchool(c))).length;
const rowsOf = (deck) => globalThis.schoolSynergyList(deck);

test("按共鸣配卡：铺满 30 格、同 id ≤ min(3,拥有)、永久每 id 只 1 份、报告与部署一致", () => {
    const GAME = freshGame();
    /* 11 派 × 每派 4 个 id × 每 id 3 份：候选管够，看的是三条硬约束一条都不能破 */
    ALL_SCHOOLS.forEach((s) => {
        for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) GAME.unlockedCards.push(mk(`${s}_m${i}`, "blue", 5 + i, SCHOOL_CARD[s]));
    });
    const out = GP.smartDeploy();
    assert.ok(out, "有卡池时应返回报告");
    const deck = GAME.deployedCards;
    assert.equal(deck.length, 30, "候选充足时应铺满 30 格");
    const byId = {};
    deck.forEach((c) => { byId[c.id] = (byId[c.id] || 0) + 1; });
    Object.entries(byId).forEach(([id, n]) => assert.ok(n <= 3, `${id} 部署 ${n} 份超上限`));
    /* 永久卡：持有 12 份也只进 1 份（整局预算按 card.id 共享，多份纯占格） */
    assert.equal(countOf(deck, "perm"), 1);
    assert.equal(out.count, 30);
    assert.equal(Object.values(out.schoolCount).reduce((a, b) => a + b, 0), 30, "报告计数应与部署一致");
    assert.equal(typeof out.avgCost, "number");
    assert.ok(out.summary.includes("×"), "summary 应含流派×张数");
});

test("窄保底：🛡️ 铁壁 / ❤️ 续航 / 🌟 永久 各 1 张一定进，哪怕卡池里只剩这一张", () => {
    const GAME = freshGame();
    deal(GAME, "nb_a", "atk", 20);
    deal(GAME, "nb_g", "guard", 1);
    deal(GAME, "nb_s", "sustain", 1);
    deal(GAME, "nb_p", "perm", 2, "purple");
    GP.smartDeploy();
    const deck = GAME.deployedCards;
    assert.equal(deck.length, 23, "可拿的就 23 份（永久算 1），配 23 张而不强凑 30");
    assert.equal(countOf(deck, "guard"), 1);
    assert.equal(countOf(deck, "sustain"), 1);
    assert.equal(countOf(deck, "perm"), 1);
});

test("B 肥池不摊薄：宽保底已删——供得出格子的孤张流派可以一张都不进", () => {
    const GAME = freshGame();
    /* 15 输出 + 15 铁壁 已把格子占满，那张 🃏 手牌只能出局（旧版十张宽保底会硬给它一格） */
    deal(GAME, "bd_a", "atk", 15);
    deal(GAME, "bd_g", "guard", 15);
    deal(GAME, "bd_h", "hand", 1);
    GP.smartDeploy();
    const deck = GAME.deployedCards;
    assert.equal(deck.length, 30);
    assert.equal(countOf(deck, "hand"), 0, "🃏 手牌没有保底了：它争不过档位");
    assert.equal(countOf(deck, "atk"), 15, "输出下限逼着 15 格全给直伤");
    assert.equal(rowsOf(deck).filter((r) => r.mul >= 1.25).length, 2, "两派都该吃满 ×1.25");
});

test("A 共鸣优先：格子够时把派做肥，不留「差一张」的 5 张死档", () => {
    const GAME = freshGame();
    /* 三派各 12 张、同稀有度：价值只差在档位上，任何摊平均必然输给凑档（旧权重表把 🧪 恒算成 5 张） */
    deal(GAME, "tz_a", "atk", 12);
    deal(GAME, "tz_d", "debuff", 12);
    deal(GAME, "tz_g", "guard", 12);
    GP.smartDeploy();
    const deck = GAME.deployedCards;
    const counts = rowsOf(deck).map((r) => r.count).sort((a, b) => b - a);
    assert.deepEqual(counts, [12, 12, 6], "该是 12/12/6，实际 " + counts.join("/"));
    assert.equal(deck.filter((c) => countOf(deck, GD.cardSchool(c)) === 5).length, 0, "一派停在 5 张＝白送档位");
    assert.ok(rowsOf(deck).every((r) => r.count >= 6), "没有哪一派被稀释到吃不到共鸣");
    assert.equal(rowsOf(deck).filter((r) => r.mul >= 1.25).length, 2);
});

test("输出类下限：防御/上负面卡池再肥，伤害派也至少占一半格子；供不出就尽力", () => {
    const GAME = freshGame();
    deal(GAME, "of_a", "atk", 20);
    deal(GAME, "of_g", "guard", 20);
    deal(GAME, "of_s", "sustain", 10);
    deal(GAME, "of_d", "debuff", 10);
    GP.smartDeploy();
    assert.equal(GAME.deployedCards.length, 30);
    assert.ok(offenseOf(GAME.deployedCards) >= 15, "输出类应 ≥ 一半，实际 " + offenseOf(GAME.deployedCards) + " 张");
    /* 卡池只供得出 6 张输出：全带上就封顶，不该为了下限去挤掉别派 */
    const GAME2 = freshGame();
    deal(GAME2, "of2_a", "atk", 6);
    deal(GAME2, "of2_g", "guard", 20);
    GP.smartDeploy();
    assert.equal(countOf(GAME2.deployedCards, "atk"), 6, "卡池里的输出应全进");
    assert.equal(GAME2.deployedCards.length, 26, "可拿 26 份就配 26 张");
});

test("卡池没有 🧪 上负面时，不为 🩸 集火凑档；有解药就凑", () => {
    const build = (withDebuff) => {
        const GAME = freshGame();
        deal(GAME, "pb_a", "atk", 10);
        deal(GAME, "pb_p", "payoff", 6);
        deal(GAME, "pb_g", "guard", 6);
        deal(GAME, "pb_s", "sustain", 10);
        if (withDebuff) deal(GAME, "pb_d", "debuff", 1);
        GP.smartDeploy();
        return GAME.deployedCards;
    };
    const blind = build(false);
    const sighted = build(true);
    assert.ok(countOf(blind, "payoff") < countOf(sighted, "payoff"),
        `集火不该为吃不到的加成凑档：盲 ${countOf(blind, "payoff")} 张 vs 有解药 ${countOf(sighted, "payoff")} 张`);
    assert.equal(rowsOf(blind).filter((r) => r.school === "payoff").map((r) => r.mul)[0], 1, "盲配：集火停在档外");
    assert.equal(rowsOf(sighted).filter((r) => r.school === "payoff").map((r) => r.mul)[0], 1.1, "有解药：集火吃到 ×1.10");
});

test("稀有度直接进目标函数：45🔵 的橙卡不因贵而靠边站，稀缺格子先给质量高的一派", () => {
    const GAME = freshGame();
    /* 同派同档的两种取法只差稀有度：白 1 / 橙 2.5，格子必须流向橙那派（旧版「高低费交替」只是往格子里塞白卡） */
    deal(GAME, "rq_a", "atk", 20, "white", 2);
    deal(GAME, "rq_g", "guard", 20, "orange", 45);
    GP.smartDeploy();
    const deck = GAME.deployedCards;
    assert.equal(countOf(deck, "guard"), 15, "输出下限之下的格子全给橙卡派");
    assert.equal(countOf(deck, "atk"), 15);
    assert.equal(deck.filter((c) => Number(c.mpCost) > 40).length, 15, "45🔵 的卡照样上场：费用不进目标函数");
});

test("按共鸣配卡：小卡池不强凑，份数不超过持有；重复执行幂等", () => {
    const GAME = freshGame();
    GAME.unlockedCards.push(mk("only1", "white", 1, { percent: 120 }));
    const out = GP.smartDeploy();
    assert.equal(GAME.deployedCards.length, 1, "1 份持有只能部署 1 张");
    assert.equal(out.count, 1);
    /* 幂等：同一卡池再跑一次，结果必须一字不差（分配是确定的，不掷骰子） */
    const first = GAME.deployedCards.map((c) => c.id).join(",");
    GP.smartDeploy();
    assert.equal(GAME.deployedCards.map((c) => c.id).join(","), first);
    /* 3 份持有 → 3 份部署封顶 */
    const GAME2 = freshGame();
    for (let i = 0; i < 5; i++) GAME2.unlockedCards.push(mk("dup5_" + i, "white", 2, { percent: 120 }));
    /* 上面 5 张是同卡 5 个不同 id，每人 1 份 → 5 张 */
    GP.smartDeploy();
    assert.equal(GAME2.deployedCards.length, 5);
});

test("真卡池护栏：全池 ×3 配一次——不许有派停在「差一张」的 5 张，且至少一派吃满 ×1.25", () => {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "../data.json"), "utf8"));
    const cards = GD.normalizeCards(raw.cards);
    const GAME = freshGame();
    GAME.cardsAll = cards.slice();
    cards.forEach((c) => { for (let i = 0; i < 3; i++) GAME.unlockedCards.push(Object.assign({}, c)); });
    GP.smartDeploy();
    const deck = GAME.deployedCards;
    assert.equal(deck.length, 30, "终局卡池该铺满");
    const rows = rowsOf(deck);
    assert.ok(rows.filter((r) => r.mul >= 1.25).length >= 1, "终局卡池该出顶档：" + rows.map((r) => r.label + r.count).join(" "));
    const parked = rows.filter((r) => r.count === 5 && !r.locked);
    assert.equal(parked.length, 0, "差一张的死档：" + parked.map((r) => r.label).join(" "));
});

test("接线护栏：smartDeploy 现问 core 要档位，不在 player.js 抄第二份 6/10 表", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/core/player.js"), "utf8");
    const seg = src.match(/function smartDeploy\(\)[\s\S]*?\n    \}/)[0];
    assert.ok(seg.includes("root.synergyForSchool"), "没向 core 问倍率＝档位会在两处漂");
    assert.ok(!/SCHOOL_TIERS|\[10, 1\.25\]|\[6, 1\.1/.test(seg), "smartDeploy 里出现第二份档位表");
    assert.ok(!/1\.25|1\.10/.test(seg), "连倍率字面量都不该出现在这里");
});

/* ============ ✨ autoAddEpic：同一把尺子（共鸣增量），只是不重排已经摆好的格子 ============ */
/* spec = {school: [每个 id 拥有的份数]}；定义进 cardsAll（一条一张），副本进 unlockedCards（拥有账） */
function epicPool(GAME, spec) {
    GAME.cardsAll = [];
    Object.keys(spec).forEach((s) => {
        spec[s].forEach((copies, i) => {
            const c = mk(`ep_${s}${i}`, "purple", 3, SCHOOL_CARD[s]);
            GAME.cardsAll.push(c);
            for (let k = 0; k < copies; k++) GAME.unlockedCards.push(c);
        });
    });
}

test("✨ 补齐史诗卡：格子不够摊平时按共鸣增量集中，不按 data 顺序一家一张", () => {
    logs.length = 0;
    const GAME = freshGame();
    GAME.player.level = 10;
    for (let i = 0; i < 24; i++) GAME.deployedCards.push(mk(`fill_${i}`, "white", 2, SCHOOL_CARD.debuff));
    /* 三派各 2 个紫 id × 拥有 3 份＝每派可加 6 张，而部署区只剩 6 格：只够喂饱一派 */
    epicPool(GAME, { atk: [3, 3], arts: [3, 3], guard: [3, 3] });
    const before = GAME.deployedCards.length;
    GP.autoAddEpic();
    assert.equal(GAME.deployedCards.length, 30);
    assert.equal(countOf(GAME.deployedCards, "atk"), 6, "旧版按 data 顺序摊成 atk2/arts2/guard2，三派全停在档外");
    assert.equal(countOf(GAME.deployedCards, "arts"), 0);
    assert.equal(countOf(GAME.deployedCards, "guard"), 0);
    assert.equal(rowsOf(GAME.deployedCards).filter((r) => r.mul > 1 && !r.locked).length, 2, "🧪 本来就在档，新增该让 🗡️ 也上档");
    const m = logs[logs.length - 1].msg.match(/自动添加 (\d+) 张/);
    assert.ok(m, "成功日志该报实数：" + logs[logs.length - 1].msg);
    assert.equal(Number(m[1]), GAME.deployedCards.length - before, "日志张数必须等于真加进去的张数");
});

test("✨ 补齐史诗卡：同 id ≤ min(3, 拥有)、🌟 永久每 id 只 1 份且垫底落格", () => {
    logs.length = 0;
    const GAME = freshGame();
    GAME.player.level = 10;
    epicPool(GAME, { atk: [5], perm: [3, 3] });   /* atk 拥有 5 份但只进 3；两枚永久各 1 份 */
    GP.autoAddEpic();
    assert.equal(GAME.deployedCards.length, 5, "3 张直伤 + 2 张永久");
    assert.equal(countOf(GAME.deployedCards, "atk"), 3);
    assert.equal(countOf(GAME.deployedCards, "perm"), 2, "永久预算按 id 共享，多份纯占格");
    assert.deepEqual(GAME.deployedCards.map((c) => c.id).slice(3), ["ep_perm0", "ep_perm1"], "永久不吃共鸣，该最后落格");
});

test("✨ 补齐史诗卡：一张没加就不许报成功——等级闸 / 已满 / 没史诗 / 部署区满各有实话", () => {
    logs.length = 0;
    const GAME = freshGame();
    GAME.player.level = 9;
    epicPool(GAME, { atk: [3] });
    GP.autoAddEpic();
    assert.equal(GAME.deployedCards.length, 0);
    assert.equal(logs.length, 1, "拒绝只该有一条日志");
    assert.equal(logs[0].type, "warning");
    assert.ok(/10 级/.test(logs[0].msg) && logs[0].opts.toast, logs[0].msg);

    GAME.player.level = 10;
    GP.autoAddEpic();
    assert.equal(GAME.deployedCards.length, 3);
    logs.length = 0;
    GP.autoAddEpic();
    assert.equal(GAME.deployedCards.length, 3, "已达上限后不该再塞一张");
    assert.equal(logs.length, 1, "旧版这里照样打一条「已自动添加」");
    assert.equal(logs[0].type, "warning");
    assert.ok(logs[0].opts.toast, "卡牌管理是全屏面板，压住日志框——不弹出来等于没说过");
    assert.ok(/一张都没加/.test(logs[0].msg), logs[0].msg);

    const G2 = freshGame();
    G2.player.level = 10;
    G2.cardsAll = [mk("plain_only", "blue", 2, SCHOOL_CARD.atk)];
    G2.unlockedCards.push(G2.cardsAll[0]);
    logs.length = 0;
    GP.autoAddEpic();
    assert.equal(G2.deployedCards.length, 0, "没有史诗可加时一格都不该动");
    assert.equal(logs.length, 1);
    assert.ok(/不会凭空造卡/.test(logs[0].msg), logs[0].msg);

    const G3 = freshGame();
    G3.player.level = 10;
    G3.deployedCards = Array.from({ length: 30 }, (_, i) => mk(`full_${i}`, "white", 2, SCHOOL_CARD.atk));
    epicPool(G3, { arts: [3] });
    logs.length = 0;
    GP.autoAddEpic();
    assert.equal(G3.deployedCards.length, 30);
    assert.ok(/部署区已经满了/.test(logs[0].msg), logs[0].msg);
});

test("✨ 补齐史诗卡：core 的共鸣函数没挂上时一张都不加（不许兜底回「只认稀有度」）", () => {
    logs.length = 0;
    const GAME = freshGame();
    GAME.player.level = 10;
    epicPool(GAME, { atk: [3, 3], guard: [3, 3] });
    const keep = ["countSchools", "synergyForSchool", "schoolSynergyList"].map((k) => [k, globalThis[k]]);
    try {
        globalThis.countSchools = undefined;
        GP.autoAddEpic();
        assert.equal(GAME.deployedCards.length, 0, "少一个依赖就该罢工，而不是悄悄走兜底档");
        assert.ok(/一张都没加/.test(logs[0].msg), logs[0].msg);
    } finally {
        keep.forEach(([k, v]) => { globalThis[k] = v; });
    }
    logs.length = 0;
    GP.autoAddEpic();
    assert.equal(GAME.deployedCards.length, 12, "挂回来就该把 12 份可加的加满");
    assert.equal(countOf(GAME.deployedCards, "atk"), 6);
    assert.equal(countOf(GAME.deployedCards, "guard"), 6, "两派各撞一次档，而不是 12 张堆在一派凑 ×1.25 的路上");
});

test("接线护栏：autoAddEpic 现问 core 要档位，且没有那条「没加也报成功」的日志", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/core/player.js"), "utf8");
    const seg = src.match(/function autoAddEpic\(\)[\s\S]*?\n    \}/)[0];
    assert.ok(seg.includes("root.synergyForSchool") && seg.includes("root.countSchools"), "没向 core 问档位＝摊薄会回来");
    assert.ok(!/SCHOOL_TIERS|\[10, 1\.25\]|\[6, 1\.1/.test(seg), "autoAddEpic 里出现第二份档位表");
    assert.ok(!/1\.25|1\.10/.test(seg), "连倍率字面量都不该出现在这里");
    assert.ok(!/已自动添加拥有的史诗\/传说卡到部署区/.test(src), "旧的无条件成功日志不许回来");
    assert.equal((seg.match(/toast: true/g) || []).length, 4, "四条拒绝路径都该弹出来");
});

/* ============ 🔧 autoFillDeployed：开战前那条自动补牌，用同一把尺子 ============ */
/* spec = {school: [每个 id 拥有的份数]}；这里不看稀有度（补的是下限，不是选优） */
function fillPool(GAME, spec) {
    GAME.cardsAll = [];
    Object.keys(spec).forEach((s) => {
        spec[s].forEach((copies, i) => {
            const c = mk(`af_${s}${i}`, "white", 2, SCHOOL_CARD[s]);
            GAME.cardsAll.push(c);
            for (let k = 0; k < copies; k++) GAME.unlockedCards.push(c);
        });
    });
}

test("🔧 自动补牌：三派各供 6 张、只差 6 格时集中喂一派，不再按 data 顺序一家一张", () => {
    logs.length = 0;
    const GAME = freshGame();
    fillPool(GAME, { atk: [3, 3], arts: [3, 3], guard: [3, 3] });
    GP.autoFillDeployed(6);
    assert.equal(GAME.deployedCards.length, 6);
    assert.equal(countOf(GAME.deployedCards, "atk"), 6, "旧版摊成 atk2/arts2/guard2，三派全停在 6 张档外");
    assert.equal(countOf(GAME.deployedCards, "arts"), 0);
    assert.equal(countOf(GAME.deployedCards, "guard"), 0);
});

test("🔧 自动补牌不再造诊断②点名的占格份：撑得到下限时永久一张都不多塞", () => {
    logs.length = 0;
    const GAME = freshGame();
    /* 两个直伤 id 各拥有 3 份 + 一枚永久拥有 3 份＝可加 9 张，而下限只要 6 张。
       旧版每轮"每家一张"、摊三轮，会把永久塞到 2 份（正是诊断②点名的占格摆设）；
       新版按共鸣增量：🌟 不吃共鸣、明写垫底，6 格全给直伤，一张永久都不占。 */
    fillPool(GAME, { atk: [3, 3], perm: [3] });
    GP.autoFillDeployed(6);
    assert.equal(GAME.deployedCards.length, 6);
    assert.equal(countOf(GAME.deployedCards, "perm"), 0, "permUses 预算按 id 共享，撑得到下限就不该占格");
    assert.equal(countOf(GAME.deployedCards, "atk"), 6);
    assert.ok(!logs.some((l) => /占上/.test(l.msg)), "没动用占格份就不许报这条");
});

test("🔧 撑不到开战下限才动用重复份，而且要老实说是占格摆设", () => {
    logs.length = 0;
    const GAME = freshGame();
    /* 13 个 distinct 直伤 + 一枚拥有 3 份的永久＝池子 16 张 → 下限 15，但「永久只 1 份」只能给 14 张 */
    fillPool(GAME, { atk: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], perm: [3] });
    assert.equal(GP.minDeckSizeRequired(), 15);
    GP.autoFillDeployed(GP.minDeckSizeRequired());
    assert.equal(GAME.deployedCards.length, 15, "进不去战斗比占一格摆设坏得多——该补满");
    assert.equal(countOf(GAME.deployedCards, "perm"), 2, "只补到刚好够下限，不许一路塞到 3 份");
    const pad = logs.filter((l) => /占上/.test(l.msg));
    assert.equal(pad.length, 1, "动用了重复份必须说一条：" + JSON.stringify(logs.map((l) => l.msg)));
    assert.equal(pad[0].type, "warning");
    assert.ok(/不会让牌变强/.test(pad[0].msg), "要说清这份不带来强度：" + pad[0].msg);
});

test("🔧 core 没挂上时仍补得到下限（宁可塞得不聪明，也不把玩家锁在战斗外）", () => {
    logs.length = 0;
    const GAME = freshGame();
    fillPool(GAME, { atk: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], perm: [2] });
    const real = globalThis.countSchools;
    globalThis.countSchools = undefined;
    try { GP.autoFillDeployed(15); } finally { globalThis.countSchools = real; }
    assert.equal(GAME.deployedCards.length, 15, "core 缺席是加载顺序坏了，不该变成软锁");
    assert.ok(logs.some((l) => /流派数据没有加载/.test(l.msg)), "走了兜底要留话：" + JSON.stringify(logs.map((l) => l.msg)));
    logs.length = 0;
    const GAME2 = freshGame();
    fillPool(GAME2, { atk: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], perm: [2] });
    GP.autoFillDeployed(15);
    assert.equal(GAME2.deployedCards.length, 15, "挂好 core 的同一条路径也该补满");
    assert.ok(!logs.some((l) => /流派数据没有加载/.test(l.msg)), "兜底日志不许在正常路径上出现");
});

test("接线护栏：逐格贪心的打分式全文件只有一份，摊平那只手不许回来", () => {
    const src = fs.readFileSync(path.join(__dirname, "../js/core/player.js"), "utf8");
    assert.equal((src.match(/jump \* 100/g) || []).length, 1, "两处各写一遍评分就会开始漂");
    const seg = src.match(/function autoFillDeployed\(targetCount\)[\s\S]*?\n    \}/)[0];
    assert.ok(seg.includes("fillSlotsBySynergy"), "自动补牌没走共用贪心＝它会把 data 顺序捡回来");
    assert.ok(/school === "perm" \? 1/.test(seg), "永久每 id 只 1 份的口径没落在自动补牌上");
    assert.ok(!/for \(const id of Object\.keys\(groups\)\)/.test(seg), "旧版「每家一张」的摊平循环不许回来");
    assert.ok(!/SCHOOL_TIERS|\[10, 1\.25\]|1\.25|1\.10/.test(seg), "倍率与档位表只住在 battle.js");
});

/* ============ 📋 deckDiagnosis：每条规则都钉在引擎事实上 ============ */
test("诊断①：费用超过 mpMax 的卡永远放不出来（回蓝封顶 mpMax），hpCost 卡豁免", () => {
    const GAME = freshGame();
    GAME.player.mpMax = 20;
    GAME.deployedCards = [
        mk("big1", "orange", 45, { percent: 300 }),
        mk("ok1", "white", 2, { percent: 100 })
    ];
    const tip = GP.deckDiagnosis();
    assert.ok(tip && tip.includes("45🔵") && tip.includes("20🔵"), "应点名卡与两侧数字：" + tip);
    /* 燃命卡改付生命，不吃 MP 闸，不该误报 */
    GAME.deployedCards = [mk("hpcost", "purple", 0, { hpCostPercent: 0.1, percent: 200 }), mk("ok2", "white", 2, { percent: 100 })];
    assert.equal(GP.deckDiagnosis(), null);
});

test("诊断②：同一永久卡多份 = 占格摆设（预算按 card.id 共享）", () => {
    const GAME = freshGame();
    const permCard = mk("perm_dup", "orange", 0, SCHOOL_CARD.perm);
    GAME.deployedCards = [U.deepClone(permCard), U.deepClone(permCard), mk("ok3", "white", 2, { percent: 100 })];
    const tip = GP.deckDiagnosis();
    assert.ok(tip && tip.includes("2 份") && tip.includes("按卡共享"), tip);
});

test("诊断③：集火卡没有上负面手段时点名死卡；卡池有解药就报出名字", () => {
    const GAME = freshGame();
    GAME.deployedCards = [
        mk("pay1", "purple", 10, SCHOOL_CARD.payoff),
        mk("atk1", "white", 2, SCHOOL_CARD.atk)
    ];
    GAME.unlockedCards.push(mk("debuff1", "blue", 8, SCHOOL_CARD.debuff));
    const tip = GP.deckDiagnosis();
    assert.ok(tip && tip.includes("卡pay1") && tip.includes("【卡debuff1】"), "应点名集火卡与卡池里的解药：" + tip);
    /* 卡池里也没有上负面卡时，给的是另一句实话 */
    GAME.unlockedCards = GAME.unlockedCards.filter((c) => GD.cardSchool(c) !== "debuff");
    const tip2 = GP.deckDiagnosis();
    assert.ok(tip2 && tip2.includes("卡池里目前也没有"), tip2);
    /* 补上负面卡后不再触发 */
    GAME.deployedCards.push(mk("debuff2", "blue", 8, SCHOOL_CARD.debuff));
    assert.equal(GP.deckDiagnosis(), null);
});

test("诊断④：成型卡组（≥12 张）零护盾零回复才提醒；新手期小卡组不打扰", () => {
    const GAME = freshGame();
    GAME.deployedCards = Array.from({ length: 12 }, (_, i) => mk(`pure_${i}`, "white", 2, SCHOOL_CARD.atk));
    const tip = GP.deckDiagnosis();
    assert.ok(tip && tip.includes("没有一张护盾/回复"), tip);
    /* 5 张全直伤的新手卡组不触发 */
    GAME.deployedCards = GAME.deployedCards.slice(0, 5);
    assert.equal(GP.deckDiagnosis(), null);
    /* 12 张里混一张续航就不触发 */
    GAME.deployedCards = Array.from({ length: 12 }, (_, i) => mk(`mix_${i}`, "white", 2, SCHOOL_CARD.atk));
    GAME.deployedCards[11] = mk("healer", "blue", 3, SCHOOL_CARD.sustain);
    assert.equal(GP.deckDiagnosis(), null);
});

test("诊断⑤：共鸣处方必须做得到——卡池凑不出第 6 张时闭嘴，凑得出才开口", () => {
    const GAME = freshGame();
    GAME.player.mpMax = 100; /* 抬够蓝上限，别让①抢话 */
    GAME.unlockedCards = [0, 1, 2, 3, 4].map((i) => mk(`d5_a${i}`, "white", 2, SCHOOL_CARD.atk));
    GAME.deployedCards = GAME.unlockedCards.slice();
    /* 卡池里直伤就只有这 5 张：「再塞 1 张就成型」是句让玩家照做也做不到的话 */
    assert.equal(GP.deckDiagnosis(), null, "供不出第 6 张时不该开口");
    /* 卡池多出一张没部署的直伤 → 处方做得到，于是说话，并报的是真张数 */
    GAME.unlockedCards.push(mk("d5_a5", "white", 2, SCHOOL_CARD.atk));
    const tip = GP.deckDiagnosis();
    assert.ok(tip && /已有 5 张/.test(tip) && /再塞 1 张/.test(tip), tip);
    /* 已经吃到档位的卡组不必再提（共鸣不是问题，问题在别处时轮不到它） */
    GAME.deployedCards.push(GAME.unlockedCards[5]);
    assert.equal(GP.deckDiagnosis(), null, "成型后该闭嘴");
});

test("诊断优先级：多规则同时命中时只报最严重的一条（死卡 > 永久重复 > 集火 > 零防御）", () => {
    const GAME = freshGame();
    GAME.player.mpMax = 20;
    const permCard = mk("perm_dup2", "orange", 0, SCHOOL_CARD.perm);
    GAME.deployedCards = [
        mk("big2", "orange", 45, { percent: 300 }),
        U.deepClone(permCard), U.deepClone(permCard),
        mk("pay2", "purple", 10, SCHOOL_CARD.payoff),
        mk("atk2", "white", 2, SCHOOL_CARD.atk)
    ];
    const tip = GP.deckDiagnosis();
    assert.ok(tip && tip.includes("超过你当前灵力上限"), "死卡最优先：" + tip);
    GAME.deployedCards.shift(); /* 摘掉死卡 → 轮到永久重复 */
    assert.ok(GP.deckDiagnosis().includes("按卡共享"));
    GAME.deployedCards.splice(0, 2); /* 摘掉重复份 → 轮到集火 */
    assert.ok(GP.deckDiagnosis().includes("pay2"));
    /* 空部署区：由 prepareBattleDeck 负责，诊断保持沉默 */
    const GAME3 = freshGame();
    GAME3.deployedCards = [];
    assert.equal(GP.deckDiagnosis(), null);
});

/* ============ 接线静态护栏（照 rules.test 风格） ============ */
const read = (p) => fs.readFileSync(path.join(__dirname, p), "utf8");
test("手牌反馈接线：禁用原因徽记 / 流派 chip / 数字键 / 蓝费标红", () => {
    const ui = read("../js/ui.js");
    ["敌方回合", "次数用完", "🔵不足"].forEach((s) => assert.ok(ui.includes(s), `renderHand 缺禁用原因徽记 ${s}`));
    assert.ok(ui.includes("hand-key") && /keydown\.hand-cards/.test(ui), "数字键快捷出牌未接线");
    assert.ok(ui.includes("mp-short"), "MP 不足标红类缺失");
    assert.ok(/children\("\.selected"\)/.test(ui), "手牌渲染被改坏（丢失滚动回选中卡的逻辑）");
    /* 快捷键必须让位：输入控件 / 弹窗 / 非玩家回合 */
    const kb = ui.match(/\$\(document\)\.on\("keydown\.hand-cards"[\s\S]*?\}\);/)[0];
    ["TEXTAREA", ".modal.show", 'GAME.phase !== "player"'].forEach((s) => assert.ok(kb.includes(s), `快捷键缺让位守卫 ${s}`));
    /* 回合徽记分态 */
    ["player", "enemy", "over"].forEach((p) => assert.ok(ui.includes(`GAME.turnPhase === "${p}"`), `缺 ${p} 态配色`));
});

test("battle.js 接线：turnPhase 四态齐备；诊断在 prepareBattleDeck 末尾且空部署不重复提醒", () => {
    const battle = read("../js/core/battle.js");
    assert.equal((battle.match(/GAME\.turnPhase = /g) || []).length, 4, "turnPhase 应恰好四处");
    assert.ok(battle.includes('root.GamePlayer.deckDiagnosis'), "开战未调用配卡诊断");
    const seg = battle.match(/GameFx\.dirty\("deck"\);[\s\S]{0,300}return true;/)[0];
    assert.ok(seg.includes("deckDiagnosis"), "诊断没挂在 prepareBattleDeck 收尾");
});

test("自动落盘接线：部署/移除/清空/自动史诗/按共鸣配卡/↩ 撤销六个动作都挂 scheduleDeckSave", () => {
    const ui = read("../js/ui.js");
    const calls = (ui.match(/scheduleDeckSave\(\)/g) || []).length;
    assert.ok(calls >= 7, `scheduleDeckSave 调用点应有 ≥7（1 定义内 + 6 动作），实际 ${calls}`);
    assert.ok(/GAME\.battleActive \|\| playing/.test(ui), "自动落盘缺战斗/剧情守卫");
    /* 战斗中只读：落盘那一段悄悄跳过，改得动却不保存＝看起来像按钮坏了。
       同一把尺必须挪到**改**的那一手上，六个动作一个都不许漏——闸门的判定与 scheduleDeckSave 一致。
       ↩ 撤销也算一个：它把整副数组换回去，跟 🤖 是同一族改动，不闸上就等于给老 bug 开了个侧门 */
    assert.ok(/function deckLocked\(\)/.test(ui), "没有 deckLocked 这道只读闸");
    assert.strictEqual((ui.match(/if \(deckLocked\(\)\) return;/g) || []).length, 6,
        "闸门没覆盖六个动作（卡池添加、部署移除、重置、自动史诗、按共鸣配卡、↩ 撤销重排）");
    assert.ok(/⛔[^"]{0,40}战斗结束后可调/.test(ui), "拒绝的那一刻没讲清什么时候能调");
});

/* 面板上那两枚新控件（⚔️ 门槛行 / ↩ 撤销那颗）的接缝：渲染桩里 nodeFor(sel) 会凭空造节点，
   所以"JS 画得出来"根本证明不了页面上有那个宿主——只有拿 JS 用的选择器去撞实页才算量到 */
test("卡牌管理面板新控件两头对账：JS 挂的选择器在 index.html 里真存在", () => {
    const html = read("../index.html");
    const ui = read("../js/ui.js");
    [["#deployed-floor", "⚔️ 开战门槛那一行"], ["#undo-deploy", "↩ 撤销这次重排那颗"]]
        .forEach(([sel, what]) => {
            assert.ok(ui.includes(`$("${sel}")`), `ui.js 不再往 ${sel} 上画：${what}没了写它的代码`);
            assert.ok(html.includes(`id="${sel.slice(1)}"`),
                `index.html 里没有 ${sel}：${what}落在空气上（桩会凭空造节点，只有对撞实页才量得到）`);
        });
    /* 出厂必须藏着：还没按过 🤖 时不该有一枚"撤销"先亮在那儿 */
    assert.ok(/class="[^"]*\bd-none\b[^"]*"[^>]*id="undo-deploy"/.test(html),
        "↩ 那颗出厂没藏好：没重排过也亮着，等于许诺一件没发生的事");
    /* 门槛那一行是现读的，页面上不许留一份抄来的数（写死的兜底文案会在 core 调档那天变成谎话） */
    assert.ok(/id="deployed-floor" class="small mb-1 text-muted"><\/div>/.test(html),
        "⚔️ 门槛那行里被塞进了写死的初值：它该由 ui.js 现读现摆");
});

/* ⚔️ 封顶数只有一个真源（player.js 的 DECK_SIZE_CAP），玩家却在三处读到它：面板那一行（现读）、帮助、《游戏说明》。
   口径与「文案与代码互量」那一族相同：改档那天文案没跟着动，这一条当场把两份账撞出来。 */
test("⚔️ 开战门槛的封顶数：引擎一个字面量，面板、帮助、《游戏说明》三处照它说话", () => {
    const player = read("../js/core/player.js");
    const m = /const DECK_SIZE_CAP = (\d+);/.exec(player);
    assert.ok(m, "player.js 里读不到 DECK_SIZE_CAP：封顶数退回写死在函数肚子里了，这把尺要先跟着改");
    const cap = Number(m[1]);
    assert.ok(Number.isInteger(cap) && cap > 0, "封顶数不是正整数：这把尺正在空转");
    const ui = read("../js/ui.js");
    const body = (ui.match(/function renderDeployedFloor\(\)[\s\S]*?\n    \}/) || [""])[0];
    assert.ok(body.length > 50, "找不到 renderDeployedFloor 的函数体：下面两条会在空气上绿");
    assert.ok(body.includes("root.DECK_SIZE_CAP"), "门槛那一行不再问引擎要封顶数：它自带了一份表");
    assert.ok(!/\b15\b/.test(body), `门槛那一行里出现了写死的 15（真源是 player.js 的 DECK_SIZE_CAP=${cap}）`);
    [["帮助", read("../index.html")], ["《游戏说明》", readManual("docs/游戏说明.md")]].forEach(([name, src]) => {
        const at = src.indexOf("按你已解锁的张数走");
        assert.ok(at > -1,
            `${name} 里那句「开战门槛跟着解锁的张数走」不在了：面板会画这一行，玩家却没处读这条口径`);
        /* 只量这一句里的数：锚定短语前面 30 字（两处文案实测各含两个数——封顶那一个与"没到"那一个）。
           逐个都必须是引擎现读的封顶数——写成"含一个 15 就行"的话，改错另一个数照样绿（K18 就是这么露的） */
        const said = (src.slice(Math.max(0, at - 30), at).match(/\d+/g) || []).map(Number);
        assert.ok(said.length && said.every((n) => n === cap),
            `${name} 那句「按你已解锁的张数走」前后的数是 ${said.join("／") || "没数"}，引擎的封顶数是 ${cap}：改档那天文案没跟着改`);
    });
});

test("index.html 接线：按共鸣配卡按钮 / 示例填充按钮 / 操作说明归帮助 / 自动保存注明", () => {
    const html = read("../index.html");
    ['id="smart-deck"', 'id="ai-fill-example"', "变更自动保存", "战斗与剧情进行中这一区只读",
        'id="pool-search"', 'id="pool-sort"']
        .forEach((s) => assert.ok(html.includes(s), `缺 ${s}`));
    /* 作者 2026-10-18 拍「卡牌管理那里这些文字给精简一下，其实不用写，放到帮助那里就可以了」：
       面板里那三行说明撤了，但撤的是位置不是内容——帮助必须接着这三件事，否则玩家两头都看不到 */
    const helpBlock = /id="modal-help"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>\s*<\/div>/.exec(html);
    assert.ok(helpBlock && /点一张就部署到右边/.test(helpBlock[0]), "帮助没接住「点卡池＝部署」这条操作说明");
    assert.ok(helpBlock && /卡面上那句话/.test(helpBlock[0]), "帮助没接住「想不起名字就填卡面那句话」这条");
    assert.ok(helpBlock && /费用／解锁门槛／稀有度/.test(helpBlock[0]), "帮助没接住排序那一档说明");
    assert.ok(!/class="small text-muted mb-1">👆/.test(html) && !/class="small text-muted mb-1">🔍/.test(html),
        "面板里还留着成段操作说明：作者要的是「控件归面板、说明归帮助」");
    const ui = read("../js/ui.js");
    assert.ok(ui.includes('CardImport.EXAMPLE_BLOCK'), "示例填充没接 EXAMPLE_BLOCK");
    /* 搜索与排序接线：控件改了要重画，且不许另开一条读两个下拉的路径 */
    assert.ok(/\$\("#pool-search"\)\.on\("input", refreshPool\)/.test(ui) && /\$\("#pool-sort"\)\.on\("change", refreshPool\)/.test(ui),
        "🔍 搜索或排序没接重画：控件改了卡池不动");
    assert.ok(/const refreshPool = \(\) => renderCollection\(\.\.\.aiFilterVals\(\)\);/.test(ui),
        "refreshPool 自己抄了一遍两个下拉的读法（aiFilterVals 那一份是唯一的口径）");
});

test("升级 toast：levelUp 两条日志显式 opt-in（照 toast 口径）", () => {
    const player = read("../js/core/player.js");
    const seg = player.match(/function levelUp\(\)[\s\S]*?\n    \}/)[0];
    assert.ok(/等级提升[\s\S]{0,400}toast: true/.test(seg), "升级日志缺 toast");
    assert.ok(/解锁卡牌[\s\S]{0,200}toast: true/.test(seg), "解锁卡牌日志缺 toast");
});
