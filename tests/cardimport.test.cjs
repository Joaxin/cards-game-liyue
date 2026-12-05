/* =========================================================
 * cardimport.test.cjs — 「🧬 AI 导入自定义卡牌」契约与注册层
 *
 * 覆盖：
 *  1. 契约锁定：buildPrompt 的 [example] 块必须被 parseImport 原样放行
 *     （提示词与校验器读同一份 SCHEMA，example 漂移=测试红）
 *  2. 噪声剥离 / 逐块隔离（坏块不拖垮好块）/ 四阶段校验逐条触发
 *  3. 修复提示词：坏块原文 + 机器可读原因码 + 原始需求 + 契约头
 *  4. liyue_custom 注册层：登记 / 覆盖 / 删除 / 读档重建 / clearSave 不碰
 *
 * 运行：node --test tests/cardimport.test.cjs
 * ========================================================= */
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");

/* ---------- 打桩：localStorage + 最小 GAME（照 meta.test.cjs 的口径） ---------- */
const store = new Map();
let persistWrites = 0;
globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { persistWrites++; store.set(k, String(v)); },
    removeItem: (k) => store.delete(k)
};
const logEntries = [];
/* save.js 在载入那一刻就 deref root.GameLog.scoped("save")（日志左栏的分类图标靠它），
   所以这个桩必须排在 require 之前 */
globalThis.GameLog = { push: (msg, type, opts) => logEntries.push({ msg, type, opts }), scoped() { return this } };
[
    "../js/core/util.js",
    "../js/core/state.js",
    "../js/core/data.js",
    "../js/core/cardimport.js",
    "../js/core/customcards.js",
    "../js/save.js"
].forEach((rel) => require(path.join(__dirname, rel)));

const U = globalThis.GameUtil;
const CI = globalThis.CardImport;
const GC = globalThis.GameCustom;
assert.ok(U && CI && GC, "核心模块未挂齐");

function freshGame() {
    const GAME = {
        cardMap: {}, cardsAll: [], unlockedCards: [], deployedCards: [],
        customCards: [], battleActive: false, stats: {}
    };
    globalThis.GAME = GAME;
    return GAME;
}
freshGame();
globalThis.GameFx = { dirty: () => {}, refreshAll: () => {} };
/* ensureCardOwned 按玩家层语义简化：发 n 份克隆进 unlockedCards */
globalThis.ensureCardOwned = (cardId, count = 1) => {
    const card = globalThis.GAME.cardMap[cardId];
    if (!card) return;
    for (let i = 0; i < count; i++) globalThis.GAME.unlockedCards.push(U.deepClone(card));
};

/* ---------- 块构造工具 ---------- */
function block(id, bodyLines, attrs = {}) {
    const head = Object.assign({
        type: "card", id, name: "测试卡", emoji: "⚔️", rarity: "blue",
        cardType: "attack", target: "single", mp: "5"
    }, attrs);
    const headStr = Object.keys(head).map((k) => `${k}="${head[k]}"`).join(" ");
    return `<<<BLOCK ${headStr}>>>\n` + bodyLines.join("\n") + `\n<<<END>>>`;
}
const ATK = ["造成150%攻击力伤害。", "percent=150"];
function exampleFromPrompt() {
    const prompt = CI.buildPrompt("一张测试卡");
    const seg = prompt.split("[example]")[1] || "";
    const m = seg.match(/<<<BLOCK[\s\S]*?<<<END>>>/);
    assert.ok(m, "buildPrompt 里抽不出 [example] 块");
    return m[0];
}

/* ============ 1. 契约锁定 ============ */
test("契约头与版本：liyue-cards/1", () => {
    assert.equal(CI.CONTRACT, "liyue-cards/1");
    assert.ok(CI.buildPrompt("").startsWith("#import-contract: liyue-cards/1"));
});

test("buildPrompt 的 example 块被校验器原样放行（提示词↔校验器锁定）", () => {
    const res = CI.parseImport(exampleFromPrompt());
    assert.equal(res.failures.length, 0);
    assert.equal(res.ok.length, 1);
    const card = res.ok[0];
    assert.equal(card.id, "ember_wave");
    assert.equal(card.percent, 180);
    assert.equal(card.area, true);
    assert.equal(card.mpCost, 12);
    assert.equal(card.custom, true);
    /* attack + target=all → 引擎全体载体 area；debuff 落 applyStatus（命中附带） */
    assert.deepEqual(card.applyStatus, { key: "burn", dur: 2 });
});

test("buildPrompt 覆盖任务/格式/键表/需求四段，键表含全部白名单键", () => {
    const prompt = CI.buildPrompt("月光主题辅助卡");
    ["[task]", "[output format]", "[example]", "[需求]", "月光主题辅助卡"].forEach((s) =>
        assert.ok(prompt.includes(s), `提示词缺 ${s}`));
    Object.keys(CI.EFFECT_KEYS).forEach((k) => assert.ok(prompt.includes(k), `键表缺 ${k}`));
    ["buff=", "debuff=", "proc=", "permAtk="].forEach((k) => assert.ok(prompt.includes(k), `复合键缺 ${k}`));
    /* 修复提示词同样带契约头，坏块修复输出能直接回灌 */
    const rp = CI.buildRepairPrompt([{ index: 1, code: "E_RANGE", message: "m", fix: "f", text: block("x", ATK) }], "需求Y");
    assert.ok(rp.startsWith("#import-contract: liyue-cards/1"));
    assert.ok(rp.includes("需求Y") && rp.includes("[E_RANGE]") && rp.includes("<<<END>>>"));
});

/* ============ 2. 噪声剥离与逐块隔离 ============ */
test("噪声剥离：AI 的客套话与围栏外的 prose 一律忽略", () => {
    const res = CI.parseImport("当然！这是你要的卡：\n" + block("noise_free", ATK) + "\n希望你喜欢！（记得收藏哦）");
    assert.equal(res.failures.length, 0);
    assert.equal(res.ok.length, 1);
    assert.equal(res.ok[0].id, "noise_free");
});

test("逐块隔离：中间块坏，前后好块照常入库，失败带 index/message/fix", () => {
    const text = block("good_1", ATK) + "\n" + block("bad_one", ["坏卡。", "percent=999999"], { id: "bad_one" }) + "\n" + block("good_2", ATK);
    const res = CI.parseImport(text);
    assert.deepEqual(res.ok.map((c) => c.id), ["good_1", "good_2"]);
    assert.equal(res.failures.length, 1);
    const f = res.failures[0];
    assert.equal(f.code, "E_RANGE");
    assert.ok(f.index >= 1 && f.message.includes("percent"));
    assert.ok(f.fix.length > 0 && f.text.includes("bad_one"));
});

test("缺 <<<END>>> → E_SYNTAX，块体不进库", () => {
    const broken = block("no_end", ATK).replace("\n<<<END>>>", "");
    const res = CI.parseImport(broken + "\n" + block("after_end", ATK));
    assert.equal(res.ok.length, 1);
    assert.equal(res.ok[0].id, "after_end");
    assert.equal(res.failures[0].code, "E_SYNTAX");
});

test("一个块都没找到 → E_NO_BLOCKS（防粘错内容）", () => {
    const res = CI.parseImport("你好，我无法输出该格式。");
    assert.equal(res.ok.length, 0);
    assert.equal(res.failures[0].code, "E_NO_BLOCKS");
});

/* ============ 3. 属性阶段 ============ */
test("缺必需属性 / 未知属性 / 头部引号残留 → E_ATTR_MISSING / E_ATTR_FORMAT", () => {
    const noName = block("x1", ATK).replace(` name="测试卡"`, "");
    assert.equal(CI.parseImport(noName).failures[0].code, "E_ATTR_MISSING");
    const extra = block("x2", ATK).replace(`type="card"`, `type="card" foo="bar"`);
    assert.equal(CI.parseImport(extra).failures[0].code, "E_ATTR_FORMAT");
});

test("id 形状 / 保留前缀 / 枚举 / mp 范围逐条把关", () => {
    const cases = [
        [block("X", ATK), "E_ATTR_FORMAT"],                       /* 大写开头 */
        [block("ab", ATK), "E_ATTR_FORMAT"],                      /* 太短 */
        [block("liyue_fake", ATK), "E_RESERVED_ID"],
        [block("card_x", ATK), "E_RESERVED_ID"],
        [block("ok_id", ATK, { rarity: "red" }), "E_ENUM"],
        [block("ok_id", ATK, { cardType: "summon" }), "E_ENUM"],
        [block("ok_id", ATK, { target: "enemy" }), "E_ENUM"],
        [block("ok_id", ATK, { mp: "101" }), "E_RANGE"],
        [block("ok_id", ATK, { name: "这是一个超过十二个字的卡名了吧" }), "E_RANGE"]
    ];
    cases.forEach(([text, code]) => {
        const res = CI.parseImport(text);
        assert.equal(res.ok.length, 0, `${code} 不该放行`);
        assert.equal(res.failures[0].code, code);
    });
});

test("id 查重：批内重复 E_DUP_ID；与游戏卡池撞车 E_ID_COLLISION（大小写不敏感）", () => {
    const two = block("twin_id", ATK) + "\n" + block("twin_id", ATK);
    assert.equal(CI.parseImport(two).failures[0].code, "E_DUP_ID");
    const collide = CI.parseImport(block("ember_wave", ATK), { existingIds: ["EMBER_WAVE"] });
    assert.equal(collide.failures[0].code, "E_ID_COLLISION");
});

/* ============ 4. 语义阶段 ============ */
test("body 规则：未知行 / 重复键 / 缺描述 / 描述超长", () => {
    const unknown = block("bad_line1", ["描述。", "percent=100", "foo=1"]);
    assert.equal(CI.parseImport(unknown).failures[0].code, "E_UNKNOWN_LINE");
    const dup = block("dup_key1", ["描述。", "percent=100", "percent=120"]);
    assert.equal(CI.parseImport(dup).failures[0].code, "E_DUP_KEY");
    const noDesc = block("no_desc1", ["percent=100"]);
    assert.equal(CI.parseImport(noDesc).failures[0].code, "E_DESC_MISSING");
    const longDesc = block("long_dsc1", ["很".repeat(121), "percent=100"]);
    assert.equal(CI.parseImport(longDesc).failures[0].code, "E_DESC_TOO_LONG");
});

test("卡型约束：attack 必须有伤害载体；attack 不吃 buff；proc 只在 attack；skill 的 buff/debuff 目标互斥", () => {
    const noDamage = block("case_nodmg", ["只拖时间。", "dur=2"], { cardType: "attack" });
    assert.equal(CI.parseImport(noDamage).failures[0].code, "E_NO_EFFECT");
    /* attack 卡挂 defense/skill 专属键时先撞「键×卡型」关 */
    const wrongKey = block("case_wrongkey", ["描述。", "cleanseAll=true"], { cardType: "attack" });
    assert.equal(CI.parseImport(wrongKey).failures[0].code, "E_TYPE_CONFLICT");
    const atkBuff = block("case_atkbuf", ["描述。", "percent=100", "buff=atkUp:0.3:2"], { cardType: "attack" });
    assert.equal(CI.parseImport(atkBuff).failures[0].code, "E_TYPE_CONFLICT");
    const skillProc = block("case_sklproc", ["描述。", "proc=stun:0.5:2"], { cardType: "skill", target: "single" });
    assert.equal(CI.parseImport(skillProc).failures[0].code, "E_TYPE_CONFLICT");
    const skillBoth = block("case_both", ["描述。", "buff=atkUp:0.3:2", "debuff=mark:0.35:2"], { cardType: "skill", target: "self" });
    assert.equal(CI.parseImport(skillBoth).failures[0].code, "E_TYPE_CONFLICT");
    const skillBuffNotSelf = block("case_buftrg", ["描述。", "buff=atkUp:0.3:2"], { cardType: "skill", target: "single" });
    assert.equal(CI.parseImport(skillBuffNotSelf).failures[0].code, "E_TYPE_CONFLICT");
    /* skill 带 debuff 但 target=self 同样不放行 */
    const skillDebuffSelf = block("case_debself", ["描述。", "debuff=stun:1"], { cardType: "skill", target: "self" });
    assert.equal(CI.parseImport(skillDebuffSelf).failures[0].code, "E_TYPE_CONFLICT");
});

test("护盾按稀有度分档（与 cardtext 同口径）：白30~60 / 蓝120~260 / 紫280~400 / 橙无扁平盾", () => {
    const mk = (rarity, shieldLine) => block("shield_" + rarity, ["获得护盾。", shieldLine, "heal=10"], { rarity, cardType: "defense", target: "self" });
    assert.ok(CI.parseImport(mk("white", "shield=30")).ok.length === 1);
    assert.ok(CI.parseImport(mk("blue", "shield=160")).ok.length === 1);
    assert.ok(CI.parseImport(mk("purple", "shield=400")).ok.length === 1);
    assert.equal(CI.parseImport(mk("white", "shield=160")).failures[0].code, "E_SHIELD_BAND");
    assert.equal(CI.parseImport(mk("blue", "shield=20")).failures[0].code, "E_SHIELD_BAND");
    assert.equal(CI.parseImport(mk("orange", "shield=100")).failures[0].code, "E_SHIELD_BAND");
    /* 橙卡的口子是 shieldPercent（随最大生命走） */
    const orangePct = block("shield_or", ["按比例护盾。", "shieldPercent=0.3"], { rarity: "orange", cardType: "defense", target: "self" });
    assert.equal(CI.parseImport(orangePct).ok.length, 1);
});

const NATIVE = require("../data.json").cards;

test("倍率与固定伤害同样按稀有度分档；橙卡不给扁平伤害", () => {
    const atk = (rarity, line, mp) => block("band_" + rarity, ["打一下。", line], { rarity, mp: String(mp || 20) });
    assert.equal(CI.parseImport(atk("white", "percent=150")).ok.length, 1);
    assert.equal(CI.parseImport(atk("blue", "percent=220")).ok.length, 1);
    assert.equal(CI.parseImport(atk("purple", "percent=600", 50)).ok.length, 1);
    assert.equal(CI.parseImport(atk("orange", "percent=1500", 60)).ok.length, 1, "橙卡该够得到原生最高倍率（诸神裁定 1500%）");
    assert.equal(CI.parseImport(atk("white", "percent=151")).failures[0].code, "E_PERCENT_BAND");
    assert.equal(CI.parseImport(atk("blue", "percent=221")).failures[0].code, "E_PERCENT_BAND");
    assert.equal(CI.parseImport(atk("purple", "percent=601", 50)).failures[0].code, "E_PERCENT_BAND");
    /* 越过绝对包络仍是 E_RANGE：分档只管「这一稀有度给不给这么多」 */
    assert.equal(CI.parseImport(atk("orange", "percent=1601", 60)).failures[0].code, "E_RANGE");
    assert.equal(CI.parseImport(atk("white", "damage=40")).ok.length, 1);
    assert.equal(CI.parseImport(atk("white", "damage=41")).failures[0].code, "E_DAMAGE_BAND");
    assert.equal(CI.parseImport(atk("orange", "damage=50", 60)).failures[0].code, "E_DAMAGE_BAND");
    /* 越档报错必须自带整张档位表：修复提示词靠它一轮改对，不靠 AI 猜 */
    const f = CI.parseImport(atk("white", "percent=400")).failures[0];
    assert.ok(f.fix.includes(CI.bandText("percent")), "报错没带分档表：" + f.fix);
});

test("档位与原生卡池对拍：够得到同稀有度的天花板，又不超它三成", () => {
    const axes = { percent: CI.PERCENT_BANDS, damage: CI.DAMAGE_BANDS, shield: CI.SHIELD_BANDS };
    const top = (field, r) => Math.max.apply(null, NATIVE.filter((c) => c.rarity === r && typeof c[field] === "number").map((c) => c[field]).concat([0]));
    const poolTop = (field) => Math.max.apply(null, NATIVE.map((c) => c[field]).filter((v) => typeof v === "number").concat([0]));
    Object.keys(axes).forEach((field) => {
        ["white", "blue", "purple", "orange"].forEach((r) => {
            const band = axes[field][r];
            const native = top(field, r);
            if (!native) {
                /* 原生池这一稀有度根本不用这条轴：要么直接不给，要么给到全池最大值的四倍封顶 */
                assert.ok(band === null || band[1] <= poolTop(field) * 4, `${field}/${r} 原生没人用，档位却给到 ${band && band[1]}`);
                return;
            }
            assert.ok(band, `${field} 的 ${r} 档不该为空：原生有卡用到 ${native}`);
            assert.ok(band[1] >= native, `${r} 卡 ${field} 档 ${band[1]} 低于原生天花板 ${native} = 不许导入游戏里已有的那种卡`);
            assert.ok(band[1] <= native * 1.35 + 1e-6, `${r} 卡 ${field} 档 ${band[1]} 超原生天花板 ${native} 太多 = 超模口子`);
        });
    });
    /* 橙档两条扁平轴都不给，出路是百分比化的那两条 */
    assert.strictEqual(CI.DAMAGE_BANDS.orange, null);
    assert.strictEqual(CI.SHIELD_BANDS.orange, null);
});

test("多段攻击算总倍率：percent × hits 共用一份预算，且原生那两张连击卡照样合法", () => {
    const atk = (rarity, lines, mp) => block("combo_" + rarity, ["连击。"].concat(lines), { rarity, mp: String(mp || 20) });
    assert.equal(CI.parseImport(atk("purple", ["percent=150", "hits=3"])).ok.length, 1, "原生：致命连斩 150%×3");
    assert.equal(CI.parseImport(atk("purple", ["percent=40", "hits=8"], 60)).ok.length, 1, "原生：无尽连击 40%×8");
    const bad = CI.parseImport(atk("purple", ["percent=600", "hits=9"], 50));
    assert.equal(bad.failures[0].code, "E_PERCENT_BAND");
    assert.ok(/合计 5400%/.test(bad.failures[0].message), bad.failures[0].message);
    assert.ok(/每段降到 66%/.test(bad.failures[0].fix), "报错没给可执行的降档数：" + bad.failures[0].fix);
    /* 对拍：这条预算不许把原生卡判死 */
    NATIVE.filter((c) => c.percent && c.hits).forEach((c) =>
        assert.ok(c.percent * Number(c.hits) <= CI.PERCENT_BANDS[c.rarity][1],
            `原生「${c.name}」${c.percent}%×${c.hits} 已被自己的档位拒收`));
});

test("续航与费用不许拦下游戏里已有的数（对齐原生上界，不是对齐想象）", () => {
    const topOf = (f) => Math.max.apply(null, NATIVE.map((c) => c[f]).filter((v) => typeof v === "number"));
    assert.ok(CI.EFFECT_KEYS.heal.max >= topOf("heal"), "heal 上限低于原生最大 " + topOf("heal"));
    assert.ok(CI.EFFECT_KEYS.healPercent.max >= topOf("healPercent"), "healPercent 上限低于原生最大 " + topOf("healPercent"));
    assert.ok(CI.EFFECT_KEYS.mpRecover.max >= topOf("mpRecover"), "mpRecover 上限低于原生最大 " + topOf("mpRecover"));
    /* 费用是强度的对冲筹码：原生最贵的卡必须照样写得出 */
    const pricey = block("mp_top", ["很贵的一击。", "percent=600"], { rarity: "purple", mp: String(topOf("mpCost")) });
    assert.equal(CI.parseImport(pricey).ok.length, 1);
});

test("提示词把分档印成上手的真值：键表三行 + mp 区间 + 「要强就抬稀有度」", () => {
    const p = CI.buildPrompt("一张测试卡");
    assert.ok(p.includes('mp="0~100"'), "提示词的 mp 区间没跟上校验器");
    ["percent", "damage", "shield"].forEach((k) =>
        assert.ok(p.includes(CI.bandText(k)), `键表缺 ${k} 的分档串`));
    assert.ok(p.includes("橙不给"), "键表把不给扁平的橙档藏起来了");
    assert.ok(/抬稀有度/.test(p) && /0 费/.test(p), "没说清「想要更强就抬稀有度、强效果配高费」");
});

test("起手模板：只说人话（一个效果键都不许漏出来），且能直接生成本契约的提示词", () => {
    assert.ok(CI.TEMPLATES.length >= 6, "模板太少等于没解决门槛问题");
    assert.equal(new Set(CI.TEMPLATES.map((t) => t.id)).size, CI.TEMPLATES.length, "模板 id 重复");
    const keys = Object.keys(CI.EFFECT_KEYS).concat(Object.keys(CI.PERM_EFFECTS), ["buff", "debuff", "proc", "mp", "hp"]);
    CI.TEMPLATES.forEach((tp) => {
        assert.ok(tp.id && tp.label && tp.text, "模板缺 id/label/text");
        keys.forEach((k) => assert.ok(!tp.text.includes(k), `模板 ${tp.id} 的文案漏出了效果键「${k}」——玩家不必懂词表`));
        const p = CI.buildPrompt(tp.text);
        assert.ok(p.startsWith("#import-contract: " + CI.CONTRACT) && p.includes(tp.text), "模板没接进提示词的需求段");
    });
});

test("永久卡：无 perm* 拒收；perm* 不挂 permanent 拒收；frac 与 mult 数值口径分开", () => {
    const noPermStat = block("prm_nostat", ["永久。", "permanent=true"], { cardType: "skill", target: "self" });
    assert.equal(CI.parseImport(noPermStat).failures[0].code, "E_PERM_MISSING");
    const noFlag = block("prm_noflag", ["永久。", "permAtk=0.2"], { cardType: "skill", target: "self" });
    assert.equal(CI.parseImport(noFlag).failures[0].code, "E_TYPE_CONFLICT");
    const badFrac = block("prm_badfrc", ["永久。", "permanent=true", "permAtk=1.3"], { cardType: "skill", target: "self" });
    assert.equal(CI.parseImport(badFrac).failures[0].code, "E_RANGE");
    const badMult = block("prm_badmlt", ["永久。", "permanent=true", "permHpMult=3"], { cardType: "skill", target: "self" });
    assert.equal(CI.parseImport(badMult).failures[0].code, "E_RANGE");
    const good = CI.parseImport(block("prm_good1", ["永久提升攻击30%，生命上限1.5倍，整局只生效2次。", "permanent=true", "permAtk=0.3", "permHpMult=1.5", "maxUses=2", "restoreFull=true"], { cardType: "skill", target: "self", rarity: "orange", mp: "0" }));
    assert.equal(good.failures.length, 0);
    const card = good.ok[0];
    assert.deepEqual(card.effects, { atkUpPercent: 0.3, hpMaxMultiplier: 1.5 });
    assert.equal(card.maxUses, 2);
    assert.equal(card.restoreOnApply, true);
    assert.equal(card.permanent, true);
});

test("契约头版本不匹配整体拒收；无契约头放行（块仍要过全量校验）", () => {
    const res = CI.parseImport("#import-contract: liyue-cards/9\n" + block("old_gen", ATK));
    assert.equal(res.fatal, true);
    assert.equal(res.failures[0].code, "E_CONTRACT_VERSION");
    assert.equal(res.ok.length, 0);
    const noHeader = CI.parseImport(block("no_header", ATK));
    assert.equal(noHeader.ok.length, 1);
});

/* ============ 5. 映射阶段：契约键 → 引擎原生字段 ============ */
test("状态映射：attack 的 debuff 落 applyStatus；defense/skill 落 applyStatusEnemy；多个自动成数组", () => {
    const atkRider = CI.parseImport(block("map_rider1", ["攻击并附燃。", "percent=120", "debuff=burn:2", "debuff=poison:2"], { cardType: "attack" }));
    assert.deepEqual(atkRider.ok[0].applyStatus, [{ key: "burn", dur: 2 }, { key: "poison", dur: 2 }]);
    const defenseDebuff = CI.parseImport(block("map_fear1", ["威压全体。", "debuff=fear:0.3:2"], { cardType: "defense", target: "all" }));
    assert.deepEqual(defenseDebuff.ok[0].applyStatusEnemy, { key: "fear", dur: 2, percent: 0.3 });
    /* buff=键:回合（布尔状态）不带 percent；buff=键:数值:回合 带 percent */
    const buffBool = CI.parseImport(block("map_bufb1", ["无敌一回合并提升防御。", "buff=invincible:1", "reflect=0.3", "dur=2"], { cardType: "defense", target: "self" }));
    assert.deepEqual(buffBool.ok[0].applyStatus, { key: "invincible", dur: 1 });
    const buffNum = CI.parseImport(block("map_bufn1", ["提升攻击。", "buff=atkUp:0.3:3"], { cardType: "skill", target: "self" }));
    assert.deepEqual(buffNum.ok[0].applyStatus, { key: "atkUp", dur: 3, percent: 0.3 });
    /* proc → {status, chance[, dur]} */
    const proc = CI.parseImport(block("map_proc1", ["概率眩晕。", "percent=100", "proc=stun:0.5:2"], { cardType: "attack" }));
    assert.deepEqual(proc.ok[0].proc, { status: "stun", chance: 0.5, dur: 2 });
    /* arts=true → damageType:"arts"；trueDamage=true → trueDamage:true */
    const arts = CI.parseImport(block("map_arts1", ["法术轰炸。", "percent=180", "arts=true"], { cardType: "attack", target: "all" }));
    assert.equal(arts.ok[0].damageType, "arts");
    assert.equal(arts.ok[0].area, true, "attack target=all 应折算 area=true");
    assert.equal(arts.ok[0].targetType, "all");
});

/* ============ 6. liyue_custom 注册层 ============ */
test("注册即拥有：进 cardMap/customCards、发放克隆、不进 cardsAll、写旁路键", () => {
    const GAME = freshGame();
    GAME.cardsAll = [{ id: "white1", name: "基础刺击", rarity: "white" }];
    persistWrites = 0;
    const res = CI.parseImport(block("custom_a", ATK) + "\n" + block("custom_b", ["获得护盾。", "shield=200"], { cardType: "defense", target: "self" }));
    assert.equal(res.failures.length, 0);
    const out = GC.register(res.ok);
    assert.equal(out.imported.length, 2);
    assert.equal(GC.count(), 2);
    assert.equal(GAME.cardMap.custom_a.id, "custom_a");
    assert.equal(GAME.cardMap.custom_a.custom, true);
    /* 不进 cardsAll：收集率分母与奖池零污染 */
    assert.equal(GAME.cardsAll.length, 1);
    /* 每张发放 2 份克隆 */
    assert.equal(GAME.unlockedCards.filter((c) => c.id === "custom_a").length, 2);
    assert.ok(persistWrites > 0);
    assert.ok((store.get("liyue_custom") || "").includes("custom_a"));
});

test("覆盖导入：同 id 再注册不重复，旧持有被换新", () => {
    const GAME = globalThis.GAME;
    const v2 = CI.parseImport(block("custom_a", ["造成180%攻击力伤害。", "percent=180"]));
    assert.equal(v2.failures.length, 0);
    GC.register(v2.ok);
    assert.equal(GC.count(), 2, "覆盖不新增");
    assert.equal(GAME.cardMap.custom_a.percent, 180);
    assert.equal(GAME.unlockedCards.filter((c) => c.id === "custom_a").length, 2);
});

test("删除：注册表 / cardMap / 持有 / 部署全链摘除并落盘", () => {
    const GAME = globalThis.GAME;
    GAME.deployedCards.push(U.deepClone(GAME.cardMap.custom_a));
    let saves = 0;
    const realSave = globalThis.GameSave.saveGame;
    globalThis.GameSave.saveGame = () => { saves++; };
    assert.ok(GC.remove("custom_a"));
    assert.equal(GC.count(), 1);
    assert.equal(GAME.cardMap.custom_a, undefined);
    assert.equal(GAME.unlockedCards.filter((c) => c.id === "custom_a").length, 0);
    assert.equal(GAME.deployedCards.length, 0);
    assert.ok(saves > 0, "非战斗态删除应顺手落盘");
    globalThis.GameSave.saveGame = realSave;
    assert.ok(!(store.get("liyue_custom") || "").includes("custom_a"));
});

test("读档重建：load() 从 liyue_custom 恢复注册并重过 normalizeCards", () => {
    const GAME = freshGame(); /* 模拟刷新页面：全新 GAME，cardMap 为空 */
    GAME.cardsAll = [{ id: "white1", name: "基础刺击", rarity: "white" }];
    const restored = GC.load();
    assert.equal(restored, 1);
    const card = GAME.cardMap.custom_b;
    assert.ok(card && card.custom === true);
    assert.equal(card.rarityName, "稀有", "normalizeCards 回填 rarityName");
    assert.equal(card.shield, 200);
});

test("clearSave() 只清存档键，liyue_custom 原样幸存（再开一局不毁自定义卡）", () => {
    globalThis.GameSave.clearSave();
    assert.equal(store.has("liyue_shenhua_save_v3"), false);
    assert.ok(store.has("liyue_custom"));
    assert.ok((store.get("liyue_custom") || "").includes("custom_b"));
});

test("撞车防护：cardMap 里已有同名游戏卡时，注册跳过、load 跳过", () => {
    const GAME = freshGame();
    GAME.cardsAll = [{ id: "white1", name: "基础刺击", rarity: "white" }];
    GAME.cardMap.white1 = GAME.cardsAll[0];
    const out = GC.register([Object.assign(U.deepClone(GAME.cardMap.white1), { custom: true })]);
    assert.equal(out.imported.length, 0);
    assert.equal(out.skipped.length, 1);
    assert.equal(GC.count(), 0);
    /* 脏数据容错：payload 版本不对 = 没有 */
    store.set("liyue_custom", JSON.stringify({ version: 99, cards: [{ id: "junk", name: "脏" }] }));
    assert.equal(GC.load(), 0);
});

/* ============ 7. 静态接线（照 rules.test 的源码级护栏风格） ============ */
const fs = require("fs");
test("index.html 接线：入口按钮 / 导入弹窗 / 两个带 ?v= 指纹的新脚本", () => {
    const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    ['id="open-ai-import"', 'id="modal-ai-import"', 'id="ai-copy-prompt"', 'id="ai-import-input"',
     'id="ai-import-apply"', 'id="ai-copy-repair"', 'id="ai-custom-list"', 'id="ai-key-reference"',
     'id="ai-templates"']
        .forEach((id) => assert.ok(html.includes(id), `缺 ${id}`));
    ["js/core/cardimport.js", "js/core/customcards.js"].forEach((src) => {
        const m = html.match(new RegExp(`src="${src.replace(/\//g, "\\/")}\\?v=[\\w]+"`));
        assert.ok(m, `${src} 未挂载或没有 ?v= 指纹`);
    });
});

test("main.js 接线：initGame 先注册自定义卡；空格/回车不漏进输入控件", () => {
    const main = fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8");
    assert.ok(/function initGame\(\)\s*\{[^}]*GameCustom\.load\(\)/.test(main.replace(/\n/g, " ")), "initGame 未调 GameCustom.load()");
    const guard = main.match(/\$\(document\)\.on\("keydown", \(e\) => \{[\s\S]*?\n    \}\);/)[0];
    const controls = main.match(/const INTERACTIVE_CONTROL_SELECTOR = \[[\s\S]*?\]\.join\(","\)/);
    assert.ok(controls && /["']textarea["']/.test(controls[0]), "全局 Space/Enter 的控件表缺 textarea");
    assert.ok(guard.indexOf("ctrlKey") < guard.indexOf("isInteractiveTarget"), "Ctrl+S 必须在输入控件守卫之前，粘贴框里也要能手动保存");
    assert.ok(/isInteractiveTarget\(e\.target\)/.test(guard), "快捷键处理没有让输入控件优先");
});

test("main.js 快捷键真执行：控件让位、正文结束回合、Ctrl+S 仍可保存", () => {
    const main = fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8");
    const start = main.indexOf("const INTERACTIVE_CONTROL_SELECTOR");
    const end = main.indexOf("    /* =========================================================\n     * 调试作弊", start);
    assert.ok(start >= 0 && end > start, "抠不到真实快捷键块，行为门会量空气");
    let handler = null;
    let modalOpen = false;
    let ended = 0, advanced = 0, saved = 0, prevented = 0, hintsEnded = 0;
    const GAME = { phase: "player", battleActive: false };
    const root = {
        StoryState: { isPlaying: true },
        StoryEngine: { skipOrAdvance() { advanced++; } },
        GameHints: { onEndTurn() { hintsEnded++; } },
        endPlayerTurn() { ended++; },
        saveGame() { saved++; }
    };
    const $ = () => ({ on(event, cb) { assert.strictEqual(event, "keydown"); handler = cb; } });
    const document = { querySelector: () => modalOpen ? {} : null };
    new Function("$", "document", "root", "GAME", "GameLog", main.slice(start, end))(
        $, document, root, GAME, { push() {} }
    );
    assert.strictEqual(typeof handler, "function", "真实 keydown 处理器没挂上");
    const press = (target, code = "Space", mods = {}) => handler({
        target, code, key: " ", ctrlKey: false, metaKey: false,
        preventDefault() { prevented++; }, ...mods
    });
    ["button", "a", "input", "textarea", "select", "contenteditable"].forEach((tag) => {
        press({ closest: () => ({ tag }) });
    });
    assert.strictEqual(ended, 0, "焦点控件上的空格仍结束了回合");
    assert.strictEqual(advanced, 0, "焦点控件上的空格仍推进了剧情");
    press({ closest: () => null }, "Space", { ctrlKey: true, key: "s" });
    assert.strictEqual(saved, 1, "输入控件里的 Ctrl+S 被吞掉");
    assert.strictEqual(ended, 0, "Ctrl+S 不该结束回合");
    root.StoryState.isPlaying = false;
    press({ closest: () => null });
    assert.strictEqual(ended, 1, "正文上的空格没有结束回合");
    assert.strictEqual(hintsEnded, 1, "正文空格结束回合时没有收掉首次提示");
    modalOpen = true;
    press({ closest: () => null });
    assert.strictEqual(ended, 1, "弹窗打开时正文空格仍结束回合");
    assert.strictEqual(hintsEnded, 1, "弹窗打开时空格仍收掉了提示");
    assert.ok(prevented >= 1, "快捷键没有阻止浏览器默认滚动");
});

test("main.js 重置真执行：清槽失败不刷新，成功才重载", () => {
    const main = fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8");
    const block = main.match(/root\.resetGame = function \(\) \{[\s\S]*?\n    \};/);
    assert.ok(block, "抠不到真实 resetGame 实现，行为门会量空气");
    let clearResult = false;
    let clears = 0;
    let reloads = 0;
    const root = { GameSave: { clearSave() { clears++; return clearResult; } } };
    const location = { reload() { reloads++; } };
    new Function("root", "location", block[0])(root, location);

    assert.strictEqual(root.resetGame(), false, "清槽失败不能报告重置成功");
    assert.strictEqual(clears, 1);
    assert.strictEqual(reloads, 0, "清槽失败仍刷新会把旧档重新载回来");

    clearResult = true;
    assert.strictEqual(root.resetGame(), true, "清槽成功没有报告完成");
    assert.strictEqual(clears, 2);
    assert.strictEqual(reloads, 1, "清槽成功后没有走既有整页重载路径");
});

test("ui.js 接线：两个剪贴板入口 + 逐块报告 + 自定义徽记", () => {
    const ui = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    ['"#open-ai-import"', '"#ai-copy-prompt"', '"#ai-import-apply"', '"#ai-copy-repair"', '.ai-custom-del',
     '"#ai-templates"', 'CardImport.TEMPLATES']
        .forEach((s) => assert.ok(ui.includes(s), `缺绑定 ${s}`));
    assert.ok(ui.includes("🧬 自定义"), "卡牌管理里没有自定义徽记");
    assert.ok(ui.includes("buildRepairPrompt") && ui.includes("parseImport"), "修复闭环没接上");
    /* 模板文案只住一份：契约层 CardImport.TEMPLATES，UI 抄一个字就是一条漂移线 */
    assert.ok(!ui.includes("一锤定音") && !fs.readFileSync(path.join(__dirname, "../index.html"), "utf8").includes("一锤定音"),
        "模板文案漏抄到 UI/HTML 了");
});
