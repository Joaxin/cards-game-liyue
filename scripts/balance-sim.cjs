/* =========================================================
 * 数值平衡模拟（只读）：评估各等级段的战斗节奏
 *   playerTTK：玩家击杀敌人所需回合数（越低越爽）
 *   playerTTD：玩家被敌人击倒所需回合数（越低越危险）
 * 判定只查「形状」不变量（阶位单调、法抗不越终章、TTD 极端）——违反一定是数据错；
 * 绝对回合数目标待作者校准后再加。有不变量被破坏时退出码 1，可挂进 CI。
 * 口径与 js/core/battle.js 的 calcDamage 完全同步（改引擎要同步改这里）：
 *   物理 = max(基础×5%, 基础 − 防御)，可被闪避，闪避是擦伤不是 miss
 *   法术 = 不吃防御、按法抗百分比减免、不可闪避
 *   章节缩放 = 1 + 0.15 × 章序，只作用于非 unique（applyChapterScale）
 * 运行：node scripts/balance-sim.cjs
 * ========================================================= */
const path = require("path");
require(path.join(__dirname, "../js/core/util.js"));
require(path.join(__dirname, "../js/core/state.js"));
require(path.join(__dirname, "../js/core/log.js"));
require(path.join(__dirname, "../js/core/data.js"));
require(path.join(__dirname, "../js/core/player.js"));
require(path.join(__dirname, "../js/map/mapdata.js"));   /* 纯数据模块，无 DOM：成包上限要现读那张表，不在这里留副本 */

/* 🕯 过所那把尺要现读剧情侧的回合数（段数），所以把 story.js 也请进来。
   它是浏览器模块：挂 window、给一副只会返回自身的 jQuery 桩就够——只读它导出的表，不起 DOM */
global.window = global;
global.jQuery = (() => { const f = () => global.jQuery; return new Proxy(f, { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : global.jQuery), apply: () => global.jQuery }); })();
require(path.join(__dirname, "../story.js"));
const SE = global.StoryEngine;
SE.init();

const U = globalThis.GameUtil;
const raw = require("../data.json");
const d = globalThis.GameData.normalizeData(U.deepClean(raw));

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const C = globalThis.GameConst;
/* 「玩家遇到它时几级」＝经验曲线推出来的章节等级，不拿 appearMin/appearMax 猜：
 * 公主的 appearMax 全章 15，取中位会让第一章杂兵按 lv3 面板算，结论整体失真。
 * 每章期望经验 = Σ expReward × createEnemyGroup 的期望只数
 * （normal 1~本界档位上限 ⇒ 期望 (1+上限)/2，上限现读 mapdata 的 groupCapFor；demon 1-2、其余 1） */
const MDATA = globalThis.GameMapData;
const EXPECT_COUNT = (e) => e.unique ? 1
    : /_normal/.test(e.id) ? (1 + MDATA.groupCapFor(String(e.id).split("_")[0])) / 2
    : /_demon/.test(e.id) ? 1.5 : 1;
const CHAPTER_EXP = C.CHAPTER_ORDER.map((zid) => d.enemies
    .filter((e) => e.zodiac === C.CHAPTER_META[zid].zh)
    .reduce((s, e) => s + (Number(e.expReward) || 0) * EXPECT_COUNT(e), 0));
/* 与 player.js 的 gainExp 同一套扣法：expTo 是「本级所需」，逐级相减 */
function levelForCum(cum) {
    let lv = 1, rest = cum;
    while (lv < 20) {
        const t = (d.levels.find((x) => x.lvl === lv) || {}).expTo || 0;
        if (rest < t) break;
        rest -= t;
        lv++;
    }
    return lv;
}
const CHAPTER_LEVEL_START = {}, CHAPTER_LEVEL_END = {};
(() => {
    let cum = 0;
    C.CHAPTER_ORDER.forEach((zid, i) => {
        CHAPTER_LEVEL_START[zid] = levelForCum(cum);
        cum += CHAPTER_EXP[i];
        CHAPTER_LEVEL_END[zid] = levelForCum(cum);
    });
})();
function fightLevel(e) {
    const zid = C.CHAPTER_ORDER.find((z) => C.CHAPTER_META[z].zh === e.zodiac);
    if (!zid) return 1;
    return e.unique ? CHAPTER_LEVEL_END[zid] : CHAPTER_LEVEL_START[zid];
}
const MP_REGEN_PERCENT = 0.10;   // battle.js:640
const CHAPTER_SCALE_STEP = 0.15; // battle.js:1120
const CRIT_E = 1.51;             // 1.01 + rand×0.99 的期望（battle.js:61）
const GRAZE_E = 0.15;            // 0.05 + rand×0.20 的期望（battle.js:72）
const ARTS_SHARE = 0.25;         // 玩家卡组里法术卡的占比假设（法轴 6 张 / 部署区 24）
const CARDS_PER_TURN_AVG_MULT = 1.3;

function levelAt(lv) {
    return d.levels.find((l) => l.lvl === lv) || d.levels[d.levels.length - 1];
}
function physical(base, def) { return Math.max(base * 0.05, base - def); }
function arts(base, res) { return base * (1 - clamp(res || 0, 0, 95) / 100); }
function chapterScale(enemy) {
    if (enemy.unique) return 1;
    const C = globalThis.GameConst;
    const idx = C.CHAPTER_ORDER.findIndex((zid) => C.CHAPTER_META[zid].zh === enemy.zodiac) + 1;
    return idx > 0 ? 1 + CHAPTER_SCALE_STEP * idx : 1;
}
function rankOf(id) {
    if (id.includes("_king")) return "王";
    if (id.includes("_prince") || id.includes("_princess")) return "领袖";
    if (id.includes("_captain")) return "队长";
    if (id.includes("_demon")) return "妖";
    return "普通";
}

/* ---- 玩家 → 敌人 ---- */
function playerDamagePerTurn(lvl, enemy) {
    const lv = levelAt(lvl);
    const cfg = globalThis.GamePlayer.getLevelConfig(lvl);
    const base = lv.atk * CARDS_PER_TURN_AVG_MULT;
    const mixed = physical(base, enemy.def) * (1 - ARTS_SHARE) + arts(base, enemy.res) * ARTS_SHARE;
    const crit = 1 + (lv.crit || 0) * (CRIT_E - 1);
    const graze = 1 - (enemy.dodge || 0) * (1 - GRAZE_E);   // 物理可闪避，法术不可，按比例折进期望
    return mixed * crit * graze * cfg.playCardsLimit;
}

/* ---- 敌人 → 玩家：chooseEnemySkill 命中即不放普攻，所以取「当前最疼的一招」 ---- */
function skillMultiplier(s) {
    if (s.damagePercent) return s.damagePercent / 100;
    if (s.damagePercentMin || s.damagePercentMax) return ((Number(s.damagePercentMin) || 0) + (Number(s.damagePercentMax) || 0) / 2) / 100 || (Number(s.damagePercentMin) || 0) / 100;
    if (s.damagePercentEach) return (s.damagePercentEach / 100) * (s.hits || 1);
    return 0;
}
function enemyDamagePerTurn(e, lvl) {
    const lv = levelAt(lvl);
    const scale = chapterScale(e);
    const atk = e.atk * scale;
    const crit = 1 + (e.crit || 0) * (CRIT_E - 1);
    const graze = 1 - (lv.dodge || 0) * (1 - GRAZE_E);
    const basic = physical(atk, lv.def) * crit * graze;
    const regen = Math.max(1, Math.round((e.mpMax || 0) * MP_REGEN_PERCENT));
    let best = basic;
    (e.skills || []).forEach((s) => {
        const mult = skillMultiplier(s);
        if (mult <= 0) return;
        const mpCost = Number(s.mpCost) || 0;
        if (mpCost > (e.mpMax || 0)) return;                 // mp:0 杂兵的付费技能是死数据（normalizeEnemies 口径）
        const cd = Number(s.cooldown) || (mpCost > 0 ? 2 : 0); // battle.js:794 默认 2 回合
        const cycle = Math.max(cd, mpCost > 0 ? mpCost / regen : 1, 1);
        const rawDmg = mult * atk;
        const afterDef = s.damageType === "arts" ? arts(rawDmg, lv.res) : physical(rawDmg, lv.def) * graze;
        best = Math.max(best, (afterDef * crit) / cycle);    // 期望：每 cycle 回合打得动一次
    });
    return best;
}

const rows = [];
d.enemies.forEach((e) => {
    const lvl = fightLevel(e);
    const lv = levelAt(lvl);
    const dps = playerDamagePerTurn(lvl, e);
    const edps = enemyDamagePerTurn(e, lvl);
    const ttk = e.hpMax * chapterScale(e) / dps;
    const ttd = lv.hpMax / edps;
    rows.push({ id: e.id, rank: rankOf(e.id), lvl, hp: Math.round(e.hpMax * chapterScale(e)), atk: e.atk, def: e.def, res: e.res, exp: e.expReward, ttk, ttd });
});

const byRank = {};
rows.forEach((r) => { (byRank[r.rank] = byRank[r.rank] || []).push(r); });
["普通", "妖", "队长", "领袖", "王"].forEach((rk) => {
    if (!byRank[rk]) return;
    console.log(`\n===== ${rk} =====`);
    byRank[rk].forEach((r) =>
        console.log(`${r.id.padEnd(18)} lv${String(r.lvl).padStart(2)} hp${String(r.hp).padStart(6)} atk${String(r.atk).padStart(4)} def${String(r.def).padStart(3)} res${String(r.res).padStart(3)} exp${String(r.exp).padStart(6)} | 击杀${String(r.ttk.toFixed(1)).padStart(6)}回合 | 被击倒${String(r.ttd.toFixed(1)).padStart(7)}回合`)
    );
});

/* 经验节奏：升到下一级要刷多少场同等级段普通怪 */
console.log("\n===== 升级节奏（普通怪）=====");
d.levels.forEach((l) => {
    const norms = d.enemies.filter((e) => rankOf(e.id) === "普通" && e.appearMin <= l.lvl);
    if (!norms.length) return;
    const avgExp = norms.reduce((s, e) => s + e.expReward, 0) / norms.length;
    console.log(`lv${String(l.lvl).padStart(2)} 需${String(l.expTo).padStart(6)}经验 ≈ ${Math.ceil(l.expTo / avgExp)} 场普通战斗（均值${Math.round(avgExp)}exp）`);
});

console.log("\n===== 等级模型（本章起始 → 打完领袖后）=====");
C.CHAPTER_ORDER.forEach((zid, i) =>
    console.log(`ch${String(i + 1).padStart(2)} ${C.CHAPTER_META[zid].name} lv${CHAPTER_LEVEL_START[zid]}→${CHAPTER_LEVEL_END[zid]}`));

/* 绝对目标区间（普通 2-4 回合之类）是早年凭空写的，从未校准过，硬判只会全线误报。
 * 这里只查不需要主观基线的「形状」不变量：单调关系与极端值，违反一定是数据错了。 */
const checks = [];
const byId = {};
rows.forEach((r) => { byId[r.id] = r; });
C.CHAPTER_ORDER.forEach((zid) => {
    const zh = C.CHAPTER_META[zid].zh;
    const of = (suf) => rows.filter((r) => r.id === `${zid}${suf}`);
    const king = of("_king")[0], cap = of("_captain")[0], dem = of("_demon")[0], nor = of("_normal")[0];
    /* 设计上的强弱序是 王 > 领袖 > 队长 > 妖 > 普通（队长确实比妖肥，别把这条"修"反） */
    const ladder = [king].concat(of("_prince").concat(of("_princess")), [cap, dem, nor]).filter(Boolean);
    for (let i = 0; i + 1 < ladder.length; i++) {
        const a = ladder[i], b = ladder[i + 1];
        if (a.hp < b.hp) checks.push(`${zh}：血量倒挂 ${a.id}(${a.hp}) < ${b.id}(${b.hp})`);
        if (a.def < b.def) checks.push(`${zh}：防御倒挂 ${a.id}(${a.def}) < ${b.id}(${b.def})`);
    }
    if (zh !== "龙" && king && king.res > (byId.dragon_king || {}).res) {
        checks.push(`${zh}：法抗 ${king.res} 高于龙王 ${(byId.dragon_king || {}).res}（终章该是全场最抗法的）`);
    }
});
/* 🕯 过所活路「听他说完」那把尺：那一战他只出普攻（battle.js 的 _hearOnly 闸），
   所以量的不是技能加权 dps，而是普攻 TTD；要站的回合数 N 现读 story.js 的 hearRoundsOf
   （＝让路正文的段数），并留 +2 回合余量——进场时未必满血、路上还得留一口气走出去。
   以后谁把哪一界的独白写长、或把某位王的普攻调高，这条会先红：活路不许被写成死路。 */
function enemyBasicDamagePerTurn(e, lvl) {
    const lv = levelAt(lvl);
    const atk = e.atk * chapterScale(e);                        // unique 的缩放恒为 1（chapterScale 现读）
    const crit = 1 + (e.crit || 0) * (CRIT_E - 1);
    const graze = 1 - (lv.dodge || 0) * (1 - GRAZE_E);
    return physical(atk, lv.def) * crit * graze;
}
console.log("\n===== 🚩 过所活路（听完要站得住：普攻 TTD ≥ N+2）=====");
C.CHAPTER_ORDER.forEach((zid, i) => {
    const next = C.CHAPTER_ORDER[i + 1];
    if (!next) return;                                   /* 辰龙是终章：没有下一界的道可让 */
    const king = d.enemies.find((e) => e.id === `${zid}_king`);
    if (!king) return;
    const n = SE.hearRoundsOf(zid);
    /* 他在自己的界被押走、站在下一界的路上，所以按下一界起始等级量（进场那一刻最低的水位） */
    const lvl = CHAPTER_LEVEL_START[next];
    const lv = levelAt(lvl);
    const edps = enemyBasicDamagePerTurn(king, lvl);
    const ttd = lv.hpMax / edps;
    const line = `${zid}_king 站 lv${String(lvl).padStart(2)}：要站 ${n} 回合，普攻能挨 ${ttd.toFixed(1)} 回合（门槛 ${n + 2}）`;
    console.log(`  ${ttd >= n + 2 ? "✓" : "✗"} ${line}`);
    if (ttd < n + 2) checks.push(`过所活路 ${C.CHAPTER_META[zid].zh}：${line}——站不满就是把「听他说完」写成第二条死路`);
});

/* 杂兵/妖被一刀秒不是形状错，是设计意图：卡牌 roguelike 里的杂兵就是资源检查，
   把它算进 checks 会让每次都红 20 条，真违规反而被埋掉。单列成 notes，不影响退出码。
   （队长及以上被一刀秒仍然是数据错——那是推进门槛。） */
const notes = [];
rows.forEach((r) => {
    if (r.ttk > 12) checks.push(`${r.id}：一场遭遇要打 ${r.ttk.toFixed(1)} 回合（lv${r.lvl}）`);
    if (r.rank !== "王" && r.ttk < 0.5) {
        const line = `${r.id}：lv${r.lvl} 玩家 ${r.ttk.toFixed(2)} 回合即杀（一刀货，卡牌无从决策）`;
        (r.rank === "普通" || r.rank === "妖" ? notes : checks).push(line);
    }
    if (r.ttd < 2) checks.push(`${r.id}：玩家 lv${r.lvl} 两回合内被击倒（TTD ${r.ttd.toFixed(1)}）`);
});

console.log(`\n===== 判定 =====\n形状不变量：${checks.length ? "✗ " + checks.length + " 项" : "✓ 全部通过"}`);
checks.forEach((c) => console.log("  ✗ " + c));
if (notes.length) {
    console.log(`\n节奏提示（非违规，勿当待办）：杂兵/妖有 ${notes.length} 只被预期等级的玩家一刀秒——`);
    console.log("  这是有意的：杂兵是资源检查，不是决策题。要动它得先回答「杂兵存在的意义」，属设计题。");
    notes.forEach((c) => console.log("  · " + c));
}
console.log(`\n（绝对目标区间待作者校准；要改的是数值就动 data.json，别改这里的判定条件。）`);
if (checks.length) process.exitCode = 1;
module.exports = { rows, checks, notes };
