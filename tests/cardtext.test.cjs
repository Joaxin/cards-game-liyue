/* =========================================================
 * 卡面文案 ↔ data.json 字段 一致性测试
 * 存在的理由：scripts/balance-tune.cjs 只改数值不改 desc，一度让 8 张护盾卡
 * 「卡面写 25 点、实给 40 点」。这里把「文案里的数字必须能在卡面字段里找到」钉成硬口径。
 * 运行：node --test tests/cardtext.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const raw = require(path.join(__dirname, "../data.json"));
const CARDS = raw.cards;

/* 永久成长的稀有度档位：与 js/core/player.js 的 PERM_BANDS 同一张表，
   数值本身由 core「永久档位：白15/蓝30/紫50/橙100…」钉死，这里只拿来对账卡面文案 */
const PERM_BANDS_TXT = {
    white: { atk: 0.15, def: 0.15, crit: 0.10, dodge: 0.10, hp: 0.15, mp: 0.15 },
    blue: { atk: 0.30, def: 0.30, crit: 0.20, dodge: 0.20, hp: 0.30, mp: 0.30 },
    purple: { atk: 0.50, def: 0.50, crit: 0.30, dodge: 0.30, hp: 0.50, mp: 0.50 },
    orange: { atk: 1.00, def: 1.00, crit: 0.50, dodge: 0.50, hp: 1.00, mp: 1.00 }
};
/* 「等级×N 点防御」里的 N = 档位百分比 × 每级涨几点基础防御，从真数据现算不抄常数 */
const DEF_PER_LEVEL = Math.round(Number(raw.levels[0].def) / (Number(raw.levels[0].level) || 1));
const PERM_CEIL_KEYS = {
    atk: { from: "atkUpPercent", band: "atk", name: "攻击", points: true },
    def: { from: "defUpPercent", band: "def", name: "防御", points: true },
    crit: { from: "critUpPercent", band: "crit", name: "暴击率" },
    dodge: { from: "dodgeUpPercent", band: "dodge", name: "闪避率" },
    hp: { from: "hpMaxMultiplier", band: "hp", name: "生命上限" },
    mp: { from: "mpMaxMultiplier", band: "mp", name: "灵力上限" }
};

/* 中文数字也认：卡面写"三回合"和"3回合"是一回事 */
const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function walk(node, onLeaf) {
    if (node === null || typeof node !== "object") return;
    Object.keys(node).forEach((k) => {
        const v = node[k];
        if (typeof v === "number") onLeaf(k, v);
        else if (v && typeof v === "object") walk(v, onLeaf);
    });
}

/* 卡面可以引用的数字集合：按引擎口径从字段推出来，不是把文案抄一遍 */
function allowedNumbers(card) {
    const flat = new Set();      // 原值：护盾 / 回复 / 固定伤害 / 抽牌数 / 费用
    const percent = new Set();   // 百分比：字段存小数（0.2 → 20），或直接存 400 这种倍率
    const dur = new Set();       // 回合数
    walk(card, (k, v) => {
        if (k === "dur" || k === "duration" || k === "cooldown") { dur.add(v); return; }
        flat.add(v);
        if (/^percent$/i.test(k)) percent.add(v);                 // 卡牌伤害倍率：400 就是 400%
        if (/percent|chance/i.test(k)) percent.add(Math.round(v * 100));
        if (/multiplier/i.test(k)) percent.add(Math.round((v - 1) * 100)); // hpMaxMultiplier 1.3 → +30%
        /* 状态量（dodgeUp / defUp / reflect / damageReduce …）一律按小数百分比存 */
        if (/up|down|reduce|reflect|dodge|crit|fear|mark|drain/i.test(k) && v > 0 && v <= 5) percent.add(Math.round(v * 100));
    });
    /* 永久卡的整局上限来自稀有度档位（引擎侧 PERM_BANDS），是合法数字，不是卡面自己编的 */
    const bundle = card.applyPermanent || (card.permanent && card.effects) || null;
    if (bundle) {
        const band = PERM_BANDS_TXT[card.rarity] || {};
        Object.keys(PERM_CEIL_KEYS).forEach((k) => {
            if (!bundle[PERM_CEIL_KEYS[k].from]) return;
            percent.add(Math.round(band[PERM_CEIL_KEYS[k].band] * 100));
            if (PERM_CEIL_KEYS[k].points) flat.add(Math.round(band[PERM_CEIL_KEYS[k].band] * DEF_PER_LEVEL));
        });
    }
    /* 费用与名数、层数这类小整数不构成承诺，单独放行 */
    return { flat, percent, dur };
}

/* 引擎默认值：文案描述的是状态自带的量，卡面字段里没有对应数字 */
const ENGINE_DEFAULTS = {
    tide_chant: [20],  // 水蚀「受到伤害+20%」来自 status.js 的 water 定义
    purple12: [5]      // 中毒「每回合损失最大生命的5%」来自 status.js:138 的 poison 兜底
};

/* 「这一回合/本回合」是叙述指代，不是时长承诺，剔除后再找数字 */
function descOf(card) {
    return String(card.desc || "").replace(/(这一回合|那一回合|该回合|本回合)/g, "");
}

const cases = [
    { re: /(\d+)\s*点(?:护盾|HP|MP|生命|灵力|气血|伤害)/g, pick: "flat", what: "护盾/回复/固定伤害点数" },
    { re: /(\d+(?:\.\d+)?)\s*%/g, pick: "percent", what: "百分比" },
    /* 回合数允许落在原值集合里（skillCdAdd 这类"延长 N 回合"本来就是普通字段） */
    { re: /([0-9一二两三四五六七八九十]+)\s*回合/g, pick: "dur", alt: "flat", what: "持续回合" }
];

test("卡面文案里的数字 = 实际生效字段", () => {
    const drift = [];
    CARDS.forEach((card) => {
        const { flat, percent, dur } = allowedNumbers(card);
        const ok = { flat, percent, dur };
        const extra = ENGINE_DEFAULTS[card.id] || [];
        cases.forEach((c) => {
            let m;
            c.re.lastIndex = 0;
            while ((m = c.re.exec(descOf(card)))) {
                const n = CN_NUM[m[1]] !== undefined ? CN_NUM[m[1]] : Number(m[1]);
                const set = ok[c.pick];
                const hit = set.has(n) || set.has(Math.round(n)) || (c.alt && ok[c.alt].has(Math.round(n))) || extra.includes(n);
                if (!hit) drift.push(`${card.id}(${card.name}) ${c.what} ${m[0]}｜字段值 ${[...set].join(",")}`);
            }
        });
    });
    assert.deepEqual(drift, [], "以下卡面数字与字段不符：\n" + drift.join("\n"));
});

test("⚔️ 带段数的卡必须在卡面写明段数：hits 花掉的是这份倍率预算，文案漏了就是隐藏机制", () => {
    /* 上面那条「文案数字 = 字段」只盯 点数 / 百分比 / 回合数 三种写法，段数（"3 次""三段"）
       不在它的正则里——改了 hits 不改文案没人报，而多段卡最要紧的那件事恰恰是段数。补这一格。 */
    const NUM = /[0-9]+|[一二两三四五六七八九十]+/g;
    const toInt = (s) => (/^[0-9]+$/.test(s) ? Number(s) : CN_NUM[s]);
    const bad = [];
    let found = 0;
    CARDS.forEach((c) => {
        const hits = Number(c.hits) || 0;
        const range = Array.isArray(c.hitsRandom) ? c.hitsRandom.map(Number) : null;
        if (!hits && !range) return;
        found++;
        const stated = (String(c.desc || "").match(NUM) || []).map(toInt);
        if (hits && !stated.includes(hits)) bad.push(`${c.id}(${c.name}) 段数 ${hits}，卡面没写：${c.desc}`);
        if (range && !range.every((n) => stated.includes(n))) bad.push(`${c.id}(${c.name}) 段数 ${range[0]}~${range[1]}，卡面没把两端都写出来：${c.desc}`);
    });
    /* 前置断言：这条确实量到了多段卡，卡池一空它就静默永绿 */
    assert.ok(found >= 5, `只量到 ${found} 张带段数的卡：连击这一族要么没铺开，要么筛选式改了`);
    assert.deepEqual(bad, [], "段数与卡面不符：\n" + bad.join("\n"));
});

test("护盾按稀有度分档，数值与文案同向（回归 balance-tune 污染）", () => {
    /* 档位口径见 README：白 30~60 / 蓝 120~260 / 紫 280~400，橙档不出纯护盾。
     * 起因：white18 曾是「白卡 · 0 费 · 300 盾 + 50 回复」，把 6 费的蓝卡 blue11 比下去，
     * 挂在 lv1 的 100 血上等于三倍血量——稀有度定价坏了。这里钉区间，不再钉单卡数值。 */
    const BANDS = { white: [30, 60], blue: [120, 260], purple: [280, 400], orange: [0, 0] };
    const bad = [];
    CARDS.filter((c) => c.shield !== undefined && c.shield !== 0).forEach((c) => {
        const band = BANDS[c.rarity];
        if (!band) { bad.push(`${c.id} 未知稀有度 ${c.rarity}`); return; }
        if (band[1] === 0) { bad.push(`${c.id}(${c.name}) 橙档不该给扁平护盾（现 ${c.shield}）`); return; }
        if (c.shield < band[0] || c.shield > band[1]) {
            bad.push(`${c.id}(${c.name}) ${c.rarity} 护盾 ${c.shield} 越出 ${band[0]}~${band[1]}`);
        }
        /* 卡面写的盾量必须等于字段值：这是 balance-tune 只改数值不改文案的那次事故 */
        if (!c.desc.includes(c.shield + "点护盾")) {
            bad.push(`${c.id}(${c.name}) 文案未跟随数值（现文案：${c.desc}｜字段 ${c.shield}）`);
        }
    });
    assert.deepEqual(bad, [], "护盾分档被破坏：\n" + bad.join("\n"));
});

test("每张永久卡都在卡面写出整局上限", () => {
    /* 永久加成进 player.perm、跨战斗跨章节都不清，所以每张永久卡都必须有一道整局上限。
     * 上限本身由稀有度档位给出（引擎侧 PERM_BANDS，数值对账在 core「真数据的永久卡」那条），
     * 卡面 maxUses 只是「比档位更紧时的那道收紧」。这里只管文案说没说清：别让玩家出一张空牌才在日志里知道。 */
    const perms = CARDS.filter((c) => c.applyPermanent || (c.permanent && c.effects));
    assert.ok(perms.length >= 4, `永久卡只剩 ${perms.length} 张，检查筛选式有没有跟着改`);
    const bad = [];
    perms.forEach((c) => {
        const desc = String(c.desc || "");
        const statesUses = /\d+\s*次/.test(desc);
        const statesCeiling = /整局最多叠到/.test(desc);
        if (!statesUses && !statesCeiling) bad.push(`${c.id}(${c.name}) 卡面没写整局上限（要么「生效 N 次」，要么「整局最多叠到 …」）：${desc}`);
        if (c.maxUses !== undefined) {
            if (!statesUses) bad.push(`${c.id}(${c.name}) 写了 maxUses ${c.maxUses}，卡面却没说次数：${desc}`);
            if (!new RegExp(Math.round(Number(c.maxUses)) + "\\s*次").test(desc)) bad.push(`${c.id}(${c.name}) 卡面次数与 maxUses ${c.maxUses} 不符：${desc}`);
        }
        if (statesCeiling) {
            const band = PERM_BANDS_TXT[c.rarity];
            if (!band) { bad.push(`${c.id}(${c.name}) 未知稀有度 ${c.rarity}，档位表里没有这一档`); return; }
            const bundle = c.applyPermanent || (c.permanent && c.effects) || {};
            Object.keys(PERM_CEIL_KEYS).forEach((k) => {
                if (!bundle[PERM_CEIL_KEYS[k].from]) return;
                const pct = Math.round(band[PERM_CEIL_KEYS[k].band] * 100);
                const wants = PERM_CEIL_KEYS[k].points ? [`等级×${Math.round(band[PERM_CEIL_KEYS[k].band] * DEF_PER_LEVEL)} 点${PERM_CEIL_KEYS[k].name}`, `${pct}%`] : [`${pct}%`];
                if (!wants.some((w) => desc.includes(w))) {
                    bad.push(`${c.id}(${c.name}) 的${PERM_CEIL_KEYS[k].name}上限在 ${c.rarity} 档是 ${wants.join(" 或 ")}，卡面没写：${desc}`);
                }
            });
        }
        const promises = /满值|回满|满血/.test(desc);
        if (promises && c.restoreOnApply !== true) bad.push(`${c.id}(${c.name}) 卡面承诺回满，数据却没带 restoreOnApply`);
        if (!promises && c.restoreOnApply === true) bad.push(`${c.id}(${c.name}) 带了 restoreOnApply，卡面却没承诺（隐藏收益）`);
    });
    assert.deepEqual(bad, [], "永久卡封顶口径不符：\n" + bad.join("\n"));
});

/* ---------- 死牌对拍的共用比较器（下面两条用例同一把尺，别各写一份） ----------
 * META 只是书号与文案，不参与比较；COST 是「越小越好」的那几根轴；
 * NOT_FREE 里的键各自绑了触发前提或代价（conditionalExtraDamage 要先有负面、maxUses 只许用一次、
 * hpCostPercent 拿血换、banish 用完就封印…），多一条前提不等于多占一个格子，遇到就判**不可比**。 */
const CARD_META = { id: 1, name: 1, emoji: 1, desc: 1, lore: 1, source: 1, unlockChapter: 1, extra: 1, weight: 1, type: 1, targetType: 1, rarity: 1 };
const CARD_COST = { mpCost: 1, hpCostPercent: 1 };
const CARD_NOT_FREE = { conditionalExtraDamage: 1, conditional: 1, hpCostPercent: 1, maxUses: 1, banish: 1, convertHPtoMPPercent: 1, permUseLevels: 1, battleFallback: 1, convertToHealPercent: 1, exhaustSelf: 1 };
const RANK = { white: 0, blue: 1, purple: 2, orange: 3 };
const mechKeys = (c) => Object.keys(c).filter((k) => !CARD_META[k]);
const sameAxis = (a, b) => a.type === b.type && a.targetType === b.targetType;
/* a 相对 b：0 同等 / 1 a 不劣 / -1 a 有短板 / null 不可比 */
function cmpVal(k, a, b) {
    const av = a[k], bv = b[k];
    if (av === undefined && bv === undefined) return 0;
    if (bv === undefined) return CARD_NOT_FREE[k] ? null : 1;
    if (av === undefined) return CARD_COST[k] ? 1 : -1;
    if (typeof av === "object" || typeof bv === "object") return JSON.stringify(av) === JSON.stringify(bv) ? 0 : null;
    if (typeof av === "boolean" || typeof bv === "boolean") return av === bv ? 0 : (av ? 1 : -1);
    if (typeof av === "string" || typeof bv === "string") return av === bv ? 0 : null;
    const x = Number(av) || 0, y = Number(bv) || 0;
    if (x === y) return 0;
    if (CARD_COST[k]) return x < y ? 1 : -1;
    return x > y ? 1 : -1;
}
function dominates(a, b) {
    let strict = 0;
    const keys = new Set([...mechKeys(a), ...mechKeys(b)]);
    for (const k of keys) {
        const r = cmpVal(k, a, b);
        if (r === null || r === -1) return false;
        if (r === 1) strict++;
    }
    return strict > 0;
}

test("同稀有度同轴不许存在严格被支配的死牌", () => {
    /* 「死牌」的定义（轴 = 同稀有度 / 同类型 / 同目标）：轴内另有一张卡每项效果都不输它、
     * 费用不更高、而且多出来的效果不带任何代价——那么这张卡在任意构筑里都能被原地换掉，
     * 玩家选它永远是错的，卡面再花哨也是废牌。比较器与稀有度反向那一条共用，见文件顶层。
     *
     * 起因（本轮实测抓出 4 张）：白卡护盾档十张清一色 0 费，价格轴缺席时「谁盾大」就是唯一正解，
     * 于是 white11 基础防御(45盾/0费) 被 white14(60/0)、white17(50/0+免疫)、white18(60/0+回50)、white20(45/0+3回合) 四面压死；
     * white23 小型法力药(回30MP/0) 被 white29(回80MP/0) 压死；
     * purple20 回天诀(50费·回30%·清净化) 被 purple13 圣光洗礼(35费·回40%·清净化) 又贵又弱地压死。
     *
     * 修法是**给强者标价**（white14/17/20 → 2费、white18 → 3费、white29 → 2费、purple20 → 25费），
     * 不是把弱者的数字抬上去——抬上去只是换个更大的数继续打死同档的别人，而且会顶破护盾档位区间。
     * 这条口径 README「🛡️ 护盾按稀有度分档」与 cardimport 的提示词（「强效果配高 mp，别配 0 费」）本来就写着，
     * 只是以前没有一道对拍去查它。 */
    const hits = [];
    CARDS.forEach((dead) => {
        CARDS.forEach((by) => {
            if (dead.id === by.id || dead.rarity !== by.rarity || !sameAxis(by, dead)) return;
            if (dominates(by, dead)) hits.push(`${dead.id}(${dead.name}) mp${dead.mpCost} 被 ${by.id}(${by.name}) mp${by.mpCost} 全面压过`);
        });
    });
    assert.deepEqual(hits, [], "以下卡被同稀有度、同类型、同目标的另一张严格支配（给强者标价，别抬弱者数值）：\n" + hits.join("\n"));
});

test("低稀有度卡不许严格优于高稀有度卡（稀有度定价倒挂）", () => {
    /* 上一条管"同档里谁多余"，这一条管"贵的一档凭什么贵"：
     * 白卡全面压过同类型同目标的蓝卡，等于玩家开出蓝卡反而亏——稀有度定价坏了。
     * 起因：blue4 旋风斩 是「蓝卡 · 8 费 · 80% 群伤」，而白卡 white10 破阵击 是「0 费 · 100% 群伤 · 还附降防 20%/2 回合」，
     * 更稀有的那张在每一根轴上都更差（历史上同类事故是 white18 拿 0 费 300 盾压过 6 费的 blue11，见 README）。
     * 修法：把蓝卡抬到它那一档该在的位置（旋风斩 80% → 120%，卡在 white10 的 100%/0费 与 blue25 元素风暴 170%/12费 之间），
     * 而不是把白卡削下来——白卡是新手期的正面教材，砍它等于砍开局的可用面。 */
    const hits = [];
    CARDS.forEach((hi) => {
        CARDS.forEach((lo) => {
            if (lo.id === hi.id || !sameAxis(lo, hi) || RANK[lo.rarity] >= RANK[hi.rarity]) return;
            if (dominates(lo, hi)) hits.push(`${hi.id}(${hi.name}, ${hi.rarity}, mp${hi.mpCost}) 被低档的 ${lo.id}(${lo.name}, ${lo.rarity}, mp${lo.mpCost}) 全面压过`);
        });
    });
    assert.deepEqual(hits, [], "稀有度定价倒挂（高档卡要在某一轴上真换来东西）：\n" + hits.join("\n"));
});

/* 六张卡的机制 ↔ 文案逐项对齐：上面「数字必须在字段里」只做全池扫描，
   这里把本轮修过的六处钉死——防止 ignoreDef 改回数字、mark 写回裸 true、
   一次性续航的 exhaustSelf 被删掉而卡面承诺还留着。 */
test("六张卡的机制与文案逐项对齐（破甲/法术/标记/吸血/一次性续航）", () => {
    const cardById = (id) => {
        const c = CARDS.find((x) => x.id === id);
        assert.ok(c, `卡池里找不到 ${id}：这条断言不能静默跳过`);
        return c;
    };

    const white3 = cardById("white3");
    assert.strictEqual(white3.ignoreDef, true, `white3 的 ignoreDef 漂了：引擎按 !!card.ignoreDef 判定，必须是布尔 true，实际 ${JSON.stringify(white3.ignoreDef)}`);
    assert.ok(white3.desc.includes("无视"), `white3 文案没写「无视」防御：${white3.desc}`);
    assert.ok(!white3.desc.includes("30点防御"), `white3 文案仍承诺「30点防御」，但字段已改为完全无视防御：${white3.desc}`);

    const white30 = cardById("white30");
    assert.strictEqual(white30.damageType, "arts", `white30 的 damageType 漂了：卡面写「法术伤害」，字段必须是 "arts"，实际 ${JSON.stringify(white30.damageType)}`);

    const blue30 = cardById("blue30");
    const bundle = blue30.applyStatusEnemy || {};
    assert.ok(bundle.mark && typeof bundle.mark === "object", `blue30 的 applyStatusEnemy.mark 漂了：必须写成 { percent } 对象，实际 ${JSON.stringify(bundle.mark)}`);
    assert.strictEqual(bundle.mark.percent, 0.3, `blue30 的 mark.percent 漂了：应为 0.3（受伤 +30%），实际 ${JSON.stringify(bundle.mark.percent)}`);
    assert.strictEqual(bundle.dur, 1, `blue30 的 applyStatusEnemy.dur 漂了：应为 1 回合，实际 ${JSON.stringify(bundle.dur)}`);
    assert.ok(blue30.desc.includes("30%"), `blue30 文案没写标记幅度 30%：${blue30.desc}`);
    assert.ok(blue30.desc.includes("1回合"), `blue30 文案没写持续 1 回合：${blue30.desc}`);

    const purple18 = cardById("purple18");
    assert.strictEqual(purple18.convertToHealPercent, 0.8, `purple18 的 convertToHealPercent 漂了：吸取量只有 80% 转化为治疗，实际 ${JSON.stringify(purple18.convertToHealPercent)}`);
    assert.ok(purple18.desc.includes("80%"), `purple18 文案没写转化率 80%：${purple18.desc}`);

    ["blue21", "blue22"].forEach((id) => {
        const c = cardById(id);
        assert.strictEqual(c.exhaustSelf, true, `${id} 的 exhaustSelf 漂了：一次性续航必须带 true，实际 ${JSON.stringify(c.exhaustSelf)}`);
        assert.ok(c.desc.includes("只能使用一次"), `${id} 文案没写「本场战斗只能使用一次」：${c.desc}`);
    });
});
