/* =========================================================
 * player.js — 玩家成长 / 等级 / 卡牌收集与部署区
 * ========================================================= */
(function (root) {
    "use strict";
    const U = root.GameUtil;
    const { GameLog, GameFx } = { GameLog: root.GameLog.scoped("grow"), GameFx: root.GameFx };
    const GAME = root.GAME;

    function createNewPlayer() {
        const lv = GAME.data.levels[0];
        return {
            name: "勇士", level: 1, exp: 0,
            hpMax: lv.hpMax, hp: lv.hpMax, mpMax: lv.mpMax, mp: lv.mpMax,
            atk: lv.atk, def: lv.def, res: lv.res || 0, crit: lv.crit, dodge: lv.dodge,
            statuses: {}, blessing: false,
            permUses: {},             // 永久卡的整局生效计数（跨场不清，新的一局才归零）
            permGains: {},            // 每个永久来源已经吃掉的稀有度预算（按属性分开记）
            sealAtk: 0,               // 🈹 封牌换力：本周目每封 1 张牌 +1 攻击，上限 SEAL_ATK_CAP，开新周目归零
            starlight: 0, starRank: 0,   // 🌟 满级后的溢出经验与已兑换阶数
            perm: { atkPercent: 0, defPercent: 0, hpMultiplier: 1, mpMultiplier: 1, crit: 0, dodge: 0, res: 0 }
        };
    }
    /* 抽打分离：多抽一张是选择余地，不是出牌额度。
       两档相等时，升级只是把抽到的牌一次性甩光，手牌区退化成清仓按钮 */
    function getLevelConfig(level) {
        if (level <= 2) return { playCardsLimit: 1, drawPerTurn: 2, handMax: 4 };
        if (level <= 6) return { playCardsLimit: 2, drawPerTurn: 3, handMax: 5 };
        if (level <= 10) return { playCardsLimit: 3, drawPerTurn: 4, handMax: 6 };
        if (level <= 15) return { playCardsLimit: 4, drawPerTurn: 5, handMax: 7 };
        return { playCardsLimit: 5, drawPerTurn: 6, handMax: 8 };
    }
    function updateBattleLimits() {
        const cfg = getLevelConfig(GAME.player.level);
        GAME.playCardsLimit = cfg.playCardsLimit;
        GAME.drawPerTurn = cfg.drawPerTurn;
        GAME.handMax = cfg.handMax;
        GameFx.dirty("player"); GameFx.dirty("hand");
    }
    function getLevelInfo(level) {
        return GAME.data.levels.find((l) => l.lvl === level) || GAME.data.levels[GAME.data.levels.length - 1];
    }
    /* 玩家暴击率的整局硬上限：等级曲线 + 永久卡 + 奇遇 + 祝福 + 信物叠起来能远超 100%，
       那样每一刀都是必中，暴击就从「概率」退化成「常数」，卡牌构筑里 crit 类收益全部归零。
       敌人不受此限（它们靠暴击施压，压到 80% 只会让高难章失去牙齿） */
    const CRIT_HARD_CAP = 0.80;
    /* 🈹 封牌换力（候选 7）：每主动封 1 张牌，本周目攻击 +1，最多 +10。
       走 flat 项而不是 perm.atkPercent：永久卡那一套按稀有度预算记账，封牌不该占它的额度。 */
    const SEAL_ATK_CAP = 10;
    function recalcPlayerStats() {
        const p = GAME.player;
        const lv = getLevelInfo(p.level);
        const perm = p.perm || {};
        p.hpMax = Math.round(lv.hpMax * (perm.hpMultiplier || 1));
        p.mpMax = Math.round(lv.mpMax * (perm.mpMultiplier || 1));
        const sealAtk = U.clamp(Math.floor(Number(p.sealAtk) || 0), 0, SEAL_ATK_CAP);
        p.atk = Math.round(lv.atk * (1 + (perm.atkPercent || 0)) + sealAtk);
        p.def = Math.round(lv.def * (1 + (perm.defPercent || 0)));
        p.res = U.clamp(Math.round((lv.res || 0) + (perm.res || 0)), 0, 95);
        p.crit = U.clamp(lv.crit + (perm.crit || 0), 0, CRIT_HARD_CAP);
        p.dodge = U.clamp(lv.dodge + (perm.dodge || 0), 0, 0.95);
        /* 信物常驻加成（pig/tiger/dragon）：由 deadUniques 派生、每次重算，天然幂等 */
        if (root.GameTalisman) {
            const tb = root.GameTalisman.statBonus();
            p.hpMax = Math.round(p.hpMax * tb.hpMult);
            p.atk = Math.round(p.atk * (1 + tb.atkPercent));
            p.def = Math.round(p.def * (1 + tb.defPercent));
            p.crit = U.clamp(p.crit + tb.crit, 0, CRIT_HARD_CAP);
            p.dodge = U.clamp(p.dodge + tb.dodge, 0, 0.95);
        }
        p.hp = U.clamp(p.hp, 0, p.hpMax);
        p.mp = U.clamp(p.mp, 0, p.mpMax);
        GameFx.dirty("player");
    }
    /* =========================================================
     * 🧱 永久成长的稀有度天花板
     * 永久加成写进 player.perm，跨战斗、跨章节都不清，所以每一个永久来源（一张卡、一位首领的馈赠、
     * 一整条奇遇线）都必须有一份整局预算，档位由来源的稀有度决定；同一份预算按属性分开记，互不挪用。
     * 攻/防/生命/灵力记「占基础值的百分比」，暴击/闪避记「绝对百分点」（引擎本来就 clamp 到 95%）。
     * 橙档不是「没有上限」，是「一次剧情级馈赠正好用满的量」——璃月祝福：攻 50%、暴击 50%、生命翻倍。
     * ========================================================= */
    const PERM_BANDS = {
        white: { atk: 0.15, def: 0.15, crit: 0.10, dodge: 0.10, hp: 0.15, mp: 0.15 },
        blue: { atk: 0.30, def: 0.30, crit: 0.20, dodge: 0.20, hp: 0.30, mp: 0.30 },
        purple: { atk: 0.50, def: 0.50, crit: 0.30, dodge: 0.30, hp: 0.50, mp: 0.50 },
        orange: { atk: 1.00, def: 1.00, crit: 0.50, dodge: 0.50, hp: 1.00, mp: 1.00 }
    };
    const PERM_METRICS = {
        atk: { from: "atkUpPercent", name: "攻击", perLevel: "atk" },
        def: { from: "defUpPercent", name: "防御", perLevel: "def" },
        crit: { from: "critUpPercent", name: "暴击率" },
        dodge: { from: "dodgeUpPercent", name: "闪避率" },
        hp: { from: "hpMaxMultiplier", name: "生命上限", multiplier: true },
        mp: { from: "mpMaxMultiplier", name: "灵力上限", multiplier: true }
    };
    /* 奇遇/首领馈赠这类没有卡面稀有度的永久来源，在代码里各自认领一档，别散落数字 */
    const PERM_SOURCE_BANDS = { qiyu: "purple", codex: "orange", starlight: "orange", ng_legacy: "orange", liyue_bless_story: "orange" };
    function permBand(rarity) { return PERM_BANDS[rarity] || PERM_BANDS.white; }
    function permBandLabel(rarity) {
        const b = permBand(rarity);
        return `攻/防 ${U.percent(b.atk)}、暴击/闪避 ${U.percent(b.crit)}、血/蓝上限 ${U.percent(b.hp)}`;
    }
    function permWant(bundle, key) {
        const m = PERM_METRICS[key];
        const raw = Number(bundle && bundle[m.from]) || 0;
        return Math.max(0, m.multiplier ? raw - 1 : raw);
    }
    function permGainsOf(source) {
        const p = GAME.player;
        if (!p || !source) return null;
        if (!p.permGains) p.permGains = {};
        if (!p.permGains[source]) p.permGains[source] = { atk: 0, def: 0, crit: 0, dodge: 0, hp: 0, mp: 0 };
        return p.permGains[source];
    }
    /* 把一份加成裁进来源自己的预算：装不下的部分削掉，一点都装不下就不加这一项。顺手记账 */
    function clipToPermBand(bundle, source, rarity) {
        const band = permBand(rarity), gains = permGainsOf(source);
        const out = {};
        let limited = false;
        if (!gains) return { bundle: out, limited: true };
        Object.keys(PERM_METRICS).forEach((k) => {
            const want = permWant(bundle, k);
            if (want <= 0) return;
            const got = Math.min(want, Math.max(0, band[k] - gains[k]));
            if (got < want - 1e-9) limited = true;
            if (got <= 0) return;
            const m = PERM_METRICS[k];
            out[m.from] = m.multiplier ? 1 + got : got;
            gains[k] += got;
        });
        return { bundle: out, limited };
    }

    function applyPermanentBundle(bundle, restoreFull = true, meta = null) {
        const none = { atk: 0, def: 0, crit: 0, dodge: 0, hpMax: 0, mpMax: 0, limited: false };
        if (!bundle || !GAME.player) return none;
        let applied = bundle;
        let limited = false;
        if (meta && meta.source) {
            const clip = clipToPermBand(bundle, meta.source, meta.rarity || PERM_SOURCE_BANDS[meta.source]);
            applied = clip.bundle;
            limited = clip.limited;
            if (!Object.keys(applied).length) return Object.assign({}, none, { limited });
        }
        if (!GAME.player.perm) GAME.player.perm = { atkPercent: 0, defPercent: 0, hpMultiplier: 1, mpMultiplier: 1, crit: 0, dodge: 0, res: 0 };
        const perm = GAME.player.perm;
        const before = { atk: GAME.player.atk, def: GAME.player.def, crit: GAME.player.crit, dodge: GAME.player.dodge, hpMax: GAME.player.hpMax, mpMax: GAME.player.mpMax };
        if (applied.atkUpPercent) perm.atkPercent += Number(applied.atkUpPercent) || 0;
        if (applied.defUpPercent) perm.defPercent += Number(applied.defUpPercent) || 0;
        if (applied.critUpPercent) perm.crit += Number(applied.critUpPercent) || 0;
        if (applied.dodgeUpPercent) perm.dodge += Number(applied.dodgeUpPercent) || 0;
        if (applied.hpMaxMultiplier) perm.hpMultiplier *= Number(applied.hpMaxMultiplier) || 1;
        if (applied.mpMaxMultiplier) perm.mpMultiplier *= Number(applied.mpMaxMultiplier) || 1;
        recalcPlayerStats();
        if (restoreFull) {
            GAME.player.hp = GAME.player.hpMax;
            GAME.player.mp = GAME.player.mpMax;
        }
        GameFx.dirty("player");
        const p = GAME.player;
        return {
            atk: p.atk - before.atk, def: p.def - before.def,
            crit: p.crit - before.crit, dodge: p.dodge - before.dodge,
            hpMax: p.hpMax - before.hpMax, mpMax: p.mpMax - before.mpMax,
            limited
        };
    }

    function permBundleOf(card) {
        if (!card) return null;
        return card.applyPermanent || (card.permanent && card.effects) || null;
    }
    /* 整局上限的文字口径：卡面 maxUses 比稀有度预算更紧时，说次数；否则说这道预算在卡面属性上的量。
       防御/攻击换成点数读（基础防御 = 等级×10，蓝档 30% 就是「等级×3 点防御」），玩家看得见自己涨了多少 */
    function permCeilingText(card, cap, bandCap) {
        const bundle = permBundleOf(card) || {};
        const band = permBand(card && card.rarity);
        const declared = Math.round(Number(card && card.maxUses) || 0);
        if (declared > 0 && declared <= bandCap) return `整局只生效 ${declared} 次`;
        const lv = getLevelInfo((GAME.player && GAME.player.level) || 1) || {};
        const bits = [];
        Object.keys(PERM_METRICS).forEach((k) => {
            if (permWant(bundle, k) <= 0) return;
            const m = PERM_METRICS[k];
            const perLevel = m.perLevel ? Math.round((Number(lv[m.perLevel]) || 0) / ((GAME.player && GAME.player.level) || 1)) : 0;
            const points = perLevel ? band[k] * perLevel : 0;
            bits.push(Number.isInteger(points) && points > 0 ? `等级×${points} 点${m.name}` : `${U.percent(band[k])} ${m.name}`);
        });
        return bits.length ? `整局最多叠到 ${bits.join("、")}（约 ${cap} 次）` : "整局唯一";
    }
    /* 点数口径：预算是「占基础值的百分比」，玩家读的是「多少点防御」，两者差一个当级基础值。
       只有攻/防走点数（暴击/闪避本来就是百分点、血蓝上限按百分比读更直白） */
    function permPoints(card) {
        const bundle = permBundleOf(card) || {};
        const band = permBand(card && card.rarity);
        const gains = permGainsOf(String((card && card.id) || "")) || {};
        const lv = getLevelInfo((GAME.player && GAME.player.level) || 1) || {};
        const out = [];
        ["atk", "def"].forEach((k) => {
            if (permWant(bundle, k) <= 0) return;
            const base = Number(lv[k]) || 0;
            out.push({ name: PERM_METRICS[k].name, value: Math.round((Number(gains[k]) || 0) * base), cap: Math.round(band[k] * base) });
        });
        return out;
    }
    /* 永久卡的整局额度：先看稀有度预算还剩几次，再被卡面自己写的 maxUses 收紧（只许收紧，不许放松）。
       0 费的灵魂镌刻/天命护佑/璃月祝福原先可以无限重出，而且出一次顺手回满血蓝
       （applyPermanentBundle 的 restoreFull 默认 true）——回满现在只认卡面承诺过的 restoreOnApply。 */
    function permBudget(card) {
        const bundle = permBundleOf(card) || {};
        const band = permBand(card && card.rarity);
        const gains = permGainsOf(String((card && card.id) || "")) || { atk: 0, def: 0, crit: 0, dodge: 0, hp: 0, mp: 0 };
        let bandLeft = Infinity;
        Object.keys(PERM_METRICS).forEach((k) => {
            const want = permWant(bundle, k);
            if (want <= 0) return;
            bandLeft = Math.min(bandLeft, Math.floor((band[k] - gains[k]) / want + 1e-9));
        });
        if (!Number.isFinite(bandLeft)) bandLeft = 0;      // 挂着永久标签却没有可计量的加成：一次也不给
        const used = Number(GAME.player && GAME.player.permUses && GAME.player.permUses[card && card.id]) || 0;
        const bandCap = used + Math.max(0, bandLeft);
        let cap = bandCap, left = bandLeft;
        const declared = Math.round(Number(card && card.maxUses) || 0);
        if (declared > 0) {
            cap = Math.min(cap, declared);
            left = Math.max(0, declared - used);
        }
        left = Math.max(0, Math.min(left, bandLeft));
        /* 卡面自写的 permUseLevels：第 N 次要达到等级才准刻。整局额度 cap 不动（徽标读法、收集统计都认它），
           收紧的只是「今天还能用几次」——等级没够的那几次留在账上，不算消耗也不作废 */
        const lv = Number(GAME.player && GAME.player.level) || 1;
        const useLevels = Array.isArray(card && card.permUseLevels) ? card.permUseLevels : null;
        let nextNeed = 0;
        if (useLevels && useLevels.length) {
            const unlocked = useLevels.filter((need) => lv >= Number(need)).length;
            left = Math.min(left, Math.max(0, Math.min(cap, unlocked) - used));
            if (used < cap && used < useLevels.length && lv < Number(useLevels[used])) nextNeed = Number(useLevels[used]);
        }
        return { cap, used, left, bandCap, points: permPoints(card), ceiling: permCeilingText(card, cap, bandCap), exhausted: used >= cap, nextNeed };
    }
    /* 徽记上的一行读法：属性卡读点数，其余读次数；无论到没到顶都要看得见余量 */
    function permMeterText(perm) {
        if (!perm) return "";
        const core = perm.points && perm.points.length
            ? perm.points.map((o) => `${o.name} +${o.value}/${o.cap} 点`).join("、")
            : `${perm.used}/${perm.cap} 次`;
        if (perm.left) return `${core} · 剩 ${perm.left} 次`;
        return `${core} · ${perm.nextNeed ? `下次需 Lv.${perm.nextNeed}` : "已到顶"}`;
    }
    function applyCardPermanent(card, bundle) {
        const p = GAME.player;
        if (!p || !bundle) return false;
        const b = permBudget(card);
        if (b.left <= 0) {
            GameLog.push(`【${card.name}】的永久加成已经到顶：${b.ceiling}，${permMeterText(b)}（useSelectedCard 会在扣 MP 前挡住，这里是最后一道闸）`, "warning");
            return false;
        }
        if (!p.permUses) p.permUses = {};
        p.permUses[card.id] = b.used + 1;
        applyPermanentBundle(bundle, card.restoreOnApply === true, { source: String(card.id), rarity: card.rarity });
        return true;
    }

    /* =========================================================
     * 🎴 随机发牌的稀有度门槛
     * 卡池里 1/4 的卡是紫橙，而它们的设计对手是第十章之后的敌人：Lv.3 捡到一张「天命护佑」
     * 不是惊喜，是让玩家在还没看懂构筑时就拿到答案，之后每一章都在重复使用同一张牌。
     * 所以只有「随机 roll 稀有度」的四个口子过这道闸（掉落/宝箱/战后三选一/奇遇道具），
     * 定向发放（升级解锁、章节补发、剧情唯一卡、讨回被盗卡、作弊）一律不拦——
     * 规则面板承诺过「章节补发与等级无关」，那里拦人就是食言。
     * ========================================================= */
    const RARITY_ORDER = ["white", "blue", "purple", "orange"];
    const RARITY_GATE = { purple: 10, orange: 16 };
    function gateRarity(rarity) {
        const lv = Number(GAME.player && GAME.player.level) || 1;
        let at = RARITY_ORDER.indexOf(rarity);
        if (at < 0) return "white";
        while (at > 0 && lv < (RARITY_GATE[RARITY_ORDER[at]] || 1)) at--;
        return RARITY_ORDER[at];
    }

    /* =========================================================
     * 💎 碎片：每张卡各记一本账（2026-10-21）
     * =========================================================
     * 作者裁决：碎片不再是「稀有/史诗/传说三档通用货币」，而是**某一张卡自己的碎片**——
     * A 的碎片永远合不出 B。随机发牌先 roll 稀有度，再在该档里挑一张还没满 3 本的卡
     * （优先一张都没有的），落的是那张卡自己的碎片；整档都满 3 本就降一档继续找
     * （橙→紫→蓝），蓝也满了这一份就不产。
     * 口径：
     *   ① 白＝普通：不产碎片，照旧直落整卡；蓝＝稀有 2 枚、紫＝史诗 5 枚、橙＝传说 3 枚。
     *      一次 roll 统一只给 1 枚（2026-10-17「统一一次掉落给一个」）。
     *   ② 定向发放一律不动（升级解锁/章节补发/剧情唯一卡/讨回/作弊/自定义）——
     *      「按进度发答案」与「攒素材换答案」是两条路，混在一起定向就失去意义。
     *   ③ 碎片跟着整局走（GAME.shards），与 bag/stats 同族、随存档走；
     *      键是 **cardId**，值是这张卡自己的碎片枚数，旧档的 blue/purple/orange 三键一律丢弃。
     * 七个随机口子（击杀直落/宝箱/战后三选一/妖洞保底/奇遇道具/周目传承/🔥 烧卡换碎）全部
     * 只调 grantRandomShard()/grantCardShards()，谁都不许自己往 GAME.shards 上加数。 */
    const SHARD_TIERS = ["blue", "purple", "orange"];
    const SHARD_YIELD = { blue: 1, purple: 1, orange: 1 };   /* 一次 roll 得几个：三档统一 1 个（2026-10-17 作者拍「统一一次掉落给一个」） */
    const SHARD_COST  = { blue: 2, purple: 5, orange: 3 };   /* 合成一张要几个：蓝 2（掉率高、两张合一）；紫 5（史诗档 roll 多、定向也多）；橙 3（roll 率最低，绝对个数少） */
    const SHARD_NAME  = { blue: "蓝碎片", purple: "紫碎片", orange: "橙碎片" };
    const SHARD_RARITY_NAME = { blue: "稀有", purple: "史诗", orange: "传说" };
    /* 价码不是拍脑袋：一次 roll 三档都得 1 个（2026-10-17「统一一次掉落给一个」），
       合成价蓝 2、紫 5、橙 3。蓝敢定 2 是「两张合一」——蓝 roll 率高，便宜得起；
       橙比紫少，是反推一周目 roll 数（紫 ≈56、橙 ≈16）的结果：橙 roll 率只有紫的
       1/3 左右，攒到的绝对个数反而更少，稀缺度由 roll 率本身兑现。
       2026-10-20 战后三选一从 15% 提到 20%、权重调成 白40/蓝40/紫15/橙5 之后，
       三档进账都明显变宽（.workbuddy/shard-estimator.cjs：蓝 ≈102 / 紫 ≈56 / 橙 ≈16，
       蓝含普通档保底）。2026-10-21 改成每卡独立后，紫档从 4 提到 5：一份紫碎片只喂
       一张卡，随机池里紫卡 9 张、每张要 5 枚，按 ≈56 份的进账刚好够把随机紫池换完。
       改表之前先重算这几个期望——rules 有一条护栏把表与掉率钉在一起。 */
    function shardTierOf(rarity) {
        return SHARD_TIERS.indexOf(rarity) !== -1 ? rarity : null;
    }
    /* 这一档一次 roll 给几个：三档统一 1 个（2026-10-17 作者拍「统一一次掉落给一个」），
       不再有「橙一次多给几个」的找补——档位差全部由合成价与 roll 率本身兑现 */
    function shardYieldOf(rarity) {
        const tier = shardTierOf(rarity);
        return tier ? (SHARD_YIELD[tier] || 1) : 0;
    }
    function shardCostOf(rarity) {
        const tier = shardTierOf(rarity);
        return tier ? (SHARD_COST[tier] || 0) : 0;
    }
    /* 这张卡能不能进碎片账：蓝/紫/橙、非剧情唯一、非自定义 */
    function shardCardOf(cardLike) {
        const card = typeof cardLike === "string"
            ? ((GAME.cardMap && GAME.cardMap[cardLike]) || null)
            : cardLike;
        if (!card || !card.id || card.custom || card.id === "liyue_bless") return null;
        return shardTierOf(card.rarity) ? card : null;
    }
    /* 某张卡自己的碎片枚数：键就是 cardId，不跨卡合并 */
    function cardShardTotal(cardId) {
        const s = (GAME && GAME.shards) || {};
        return Math.max(0, Math.floor(Number(s[cardId]) || 0));
    }
    /* 某一档的碎片总数：门价那条「按档凑 N 枚」与 HUD 汇总用 */
    function rarityShardTotal(rarity) {
        const tier = shardTierOf(rarity);
        if (!tier) return 0;
        return Object.keys((GAME && GAME.shards) || {}).reduce((sum, id) => {
            const card = shardCardOf(id);
            return card && card.rarity === tier ? sum + cardShardTotal(id) : sum;
        }, 0);
    }
    /* 所有有货的碎片堆：{cardId, card, count, cost, tier}，按传说→稀有、再按枚数排。
       UI 的碎片区、门价报价、存档对账都读这一份，谁都不自己遍历 GAME.shards */
    function shardStacks(rarity) {
        const tier = shardTierOf(rarity);
        const rank = { orange: 0, purple: 1, blue: 2 };
        const out = [];
        Object.keys((GAME && GAME.shards) || {}).forEach((id) => {
            const card = shardCardOf(id);
            if (!card || (tier && card.rarity !== tier)) return;
            const count = cardShardTotal(id);
            if (count > 0) out.push({ cardId: id, card, count, cost: SHARD_COST[card.rarity], tier: card.rarity });
        });
        out.sort((a, b) => (rank[a.tier] - rank[b.tier]) || (b.count - a.count));
        return out;
    }
    /* 该档所有可产碎片的卡（排除剧情唯一与自定义） */
    function shardCardPool(rarity) {
        const tier = shardTierOf(rarity);
        if (!tier) return [];
        return (GAME.cardsAll || []).filter((c) => c.rarity === tier && shardCardOf(c));
    }
    /* 随机挑一张：优先一张都没有的；都至少有一张时挑还没满 3 本的；全满返回 null。
       excludeIds 供三选一避免同一张卡摆两堆 */
    function pickShardCard(rarity, excludeIds) {
        const skip = new Set(Array.isArray(excludeIds) ? excludeIds : []);
        const pool = shardCardPool(rarity).filter((c) => !skip.has(c.id));
        const fresh = pool.filter((c) => getOwnedCount(c.id) === 0);
        const under = pool.filter((c) => getOwnedCount(c.id) < 3);
        const candidates = fresh.length ? fresh : under;
        if (!candidates.length) return null;
        return candidates[U.randInt(0, candidates.length - 1)];
    }
    const SHARD_LOWER = { orange: "purple", purple: "blue", blue: null };
    /* 随机碎片：按档挑卡，整档都满就降一档；返回 {card, tier, count} 或 null。
       这是纯挑选，不落账——三选一要先把选项摆出来，玩家点了才进账 */
    function pickRandomShard(rarity, excludeIds) {
        let tier = shardTierOf(rarity);
        const skip = Array.isArray(excludeIds) ? excludeIds.slice() : [];
        while (tier) {
            const card = pickShardCard(tier, skip);
            if (card) return { card, tier, count: SHARD_YIELD[tier] || 1 };
            tier = SHARD_LOWER[tier] || null;
        }
        return null;
    }
    /* 唯一进账口（指定卡）：加账 + 日志 + 脏标记。返回实得几枚（0 = 这张卡不收碎片） */
    function grantCardShards(cardId, times = 1) {
        const card = shardCardOf(cardId);
        const n = Math.floor(Number(times) || 0);
        if (!card || !(n > 0)) return 0;
        if (!GAME.shards || typeof GAME.shards !== "object") GAME.shards = {};
        GAME.shards[card.id] = cardShardTotal(card.id) + n;
        GameLog.push(`💎 获得【${card.name}】碎片 ×${n}（${SHARD_COST[card.rarity]} 枚可合成这张卡）`, "purple");
        if (root.GameFx) root.GameFx.dirty("collection");
        return n;
    }
    /* 唯一进账口（随机档）：先挑卡再按卡加账；整档满 3 本会降档。
       返回 {card, tier, count} 或 null（三档都满＝这一份不产） */
    function grantRandomShard(rarity, times = 1) {
        const n = Math.floor(Number(times) || 0);
        if (!(n > 0)) return null;
        const picked = pickRandomShard(rarity);
        if (!picked) return null;
        grantCardShards(picked.card.id, n);
        return { card: picked.card, tier: picked.tier, count: n };
    }
    /* 指定卡出账：只扣这张卡自己的碎片，付不出就一分不动 */
    function spendCardShards(cardId, times = 1) {
        const card = shardCardOf(cardId);
        const n = Math.floor(Number(times) || 0);
        if (!card || !(n > 0) || cardShardTotal(card.id) < n) return false;
        GAME.shards[card.id] = cardShardTotal(card.id) - n;
        if (root.GameFx) root.GameFx.dirty("collection");
        return true;
    }
    /* 门价：按档凑 N 枚。先花枚数最多的那堆（同数按 cardMap / 碎片堆顺序），
       返回 {enough,total,picks:[{cardId,card,count}]}；不够时 picks 仍列出能扣的部分，供报价说清差多少 */
    function planTierShards(rarity, times = 1) {
        const tier = shardTierOf(rarity);
        const stacks = shardStacks(tier);
        const total = stacks.reduce((a, s) => a + s.count, 0);
        const n = Math.floor(Number(times) || 0);
        if (!tier || !(n > 0)) return { enough: false, total, picks: [] };
        const picks = [];
        let left = n;
        for (let i = 0; i < stacks.length && left > 0; i++) {
            const take = Math.min(left, stacks[i].count);
            picks.push({ cardId: stacks[i].cardId, card: stacks[i].card, count: take });
            left -= take;
        }
        return { enough: left <= 0, total, picks };
    }
    /* 门价实付：凑得齐才扣，返回 plan；凑不齐返回 null 且一分不动 */
    function spendTierShards(rarity, times = 1) {
        const plan = planTierShards(rarity, times);
        if (!plan.enough) return null;
        plan.picks.forEach((p) => { GAME.shards[p.cardId] = cardShardTotal(p.cardId) - p.count; });
        if (root.GameFx) root.GameFx.dirty("collection");
        return plan;
    }
    function shardPickText(picks) {
        return (picks || []).map((p) => `【${p.card.name}】${p.count} 枚`).join("、");
    }
    /* 唯一合成口：每张卡只吃自己的碎片（2026-10-21），扣账、发卡、落盘。
       同名已有 3 本时直接拒：同名最多部署 3 张、收集率按 id 去重，第 4 本既上不了场、
       对图鉴也零贡献，只会白烧碎片。UI 的合成钮在「同名已 3 本」时置灰只是把理由
       说在前头——这一刀落在唯一合成口上，两边必须同时生效。 */
    function craftCard(cardId) {
        /* 战斗把当前血量/蓝量留在 GAME.player 上，而存档不含战斗态：此刻落盘会写出
           「战斗中的残血面板 + 开战前的进度」这种混档。部署区有同一道闸（deckLocked），
           合成口也必须自己拦——UI 置灰只是把理由说在前头，不能当唯一防线。 */
        if (GAME.battleActive) {
            GameLog.push("⛔ 战斗进行中不能合成——战斗结束后再来（此刻落盘会把战斗中的残血状态写进存档）。", "warning", { toast: true });
            return false;
        }
        const card = GAME.cardMap[cardId];
        if (!card) { GameLog.push("卡池里没有这张卡，合成不了。", "warning", { toast: true }); return false; }
        /* 自定义卡导入即发到手里，不进收集经济（见 customcards.js 的模块说明），
           也就不该在卡管里长出一颗要用碎片换它的按钮 */
        if (card.custom) {
            GameLog.push("🧬 自定义卡不进碎片合成表——导入时它已经发到你手里了。", "warning", { toast: true });
            return false;
        }
        const tier = shardTierOf(card.rarity);
        if (!tier) { GameLog.push("白卡不走碎片合成——它们本来就会直接掉落。", "info", { toast: true }); return false; }
        if (card.id === "liyue_bless") {
            GameLog.push("璃月的龙族祝福是剧情唯一卡，只走终章那一程，合成表里没有它。", "warning", { toast: true });
            return false;
        }
        /* 同名本数闸在余额检查之前：第 4 本不能部署（同名最多 3 张）、不进收集率（按 id 去重），
           先看它就不会发生「碎片够了才发现烧了也没用」 */
        const owned = getOwnedCount(card.id);
        if (owned >= 3) {
            GameLog.push(`【${card.name}】已经有 ${owned} 本了（同名最多部署 3 张），碎片留给你还没有的卡`, "warning", { toast: true });
            return false;
        }
        const cost = SHARD_COST[tier];
        const have = cardShardTotal(card.id);
        if (have < cost) {
            GameLog.push(`【${card.name}】碎片不够：合成它要 ${cost} 枚同名碎片，你只有 ${have} 枚。碎片只认它自己——别的卡的碎片替不了。`, "warning", { toast: true });
            return false;
        }
        if (!spendCardShards(card.id, cost)) return false;
        ensureCardOwned(card.id, 1, false);
        GameLog.push(`💎 合成成功：【${card.name}】（${card.rarityName}）——花掉 ${cost} 枚【${card.name}】碎片`, "success");
        if (root.GameFx) { root.GameFx.dirty("collection"); root.GameFx.dirty("deployed"); }
        if (root.saveGame) root.saveGame(true);
        return true;
    }
    /* =========================================================
     * 🔥 烧卡：牌库做减法（每界一次）
     * =========================================================
     * 战败丢卡（loseRandomCardCopy）是随机的；这一手要的是「点名让这张别再出现」。
     * 四条圈扎在唯一扣账口上，UI 的置灰只是把理由说在前头（两处共用 burnVerdict）：
     *   · 只烧重复的（同名 ≥2 本）：最后那一本烧了就真没了，收集率按 id 去重、也动不到；
     *   · 全牌库 ≤15 张时不烧：越过这条线，烧下去的是一副越来越薄的牌库；
     *   · 白卡不产碎片 / 🌟 永久卡属性已烙进面板（烧卡面退不回来）/ 剧情唯一卡 / 自定义卡都不烧；
     *   · 这一档的卡全满 3 本时不烧——碎片没处落，「换一枚同档碎片」会成一句空话。
     * 每界一次的旗标住界级册子 mapState[zid].burnUsed（读档白名单在 save.js），
     * 问与写只经过 GameMap 那两扇门：界册的形状归 gamemap，这里不另造半张表。
     * 战斗与剧情里一律不烧：此刻落盘写的是混档（与 craftCard 同一道闸）。 */
    function burnVerdict(cardId) {
        if (GAME.battleActive) return { ok: false, reason: "战斗进行中不能动牌库——战斗结束后再来" };
        const playing = root.StoryEngine && root.StoryState && root.StoryState.isPlaying;
        if (playing) return { ok: false, reason: "剧情进行中不能动牌库——这一段完了再来" };
        const card = GAME.cardMap && GAME.cardMap[cardId];
        if (!card) return { ok: false, reason: "卡池里没有这张卡" };
        if (card.custom) return { ok: false, reason: "🧬 自定义卡导入即到手，不进收集经济，烧不了" };
        if (card.id === "liyue_bless") return { ok: false, reason: "璃月的龙族祝福是剧情唯一卡，烧不得" };
        if (permBundleOf(card)) return { ok: false, reason: "🌟 永久卡烧不得——属性已经烙进面板，烧掉卡面也退不回来" };
        const tier = shardTierOf(card.rarity);
        if (!tier) return { ok: false, reason: "白卡不产碎片，烧了换不到东西" };
        const owned = getOwnedCount(card.id);
        if (owned < 2) return { ok: false, reason: "只剩这一本：烧掉这张卡就真没了" };
        const total = (GAME.unlockedCards || []).length;
        if (total <= 15) return { ok: false, reason: `牌库总共只有 ${total} 张——烧完就跌破 15 张的底线，先攒够再来` };
        if (!root.GameMap || !root.GameMap.burnUsed) return { ok: false, reason: "地图层没有加载，这一刻烧不了" };
        if (root.GameMap.burnUsed()) return { ok: false, reason: "这一界已经烧过一次了——下一界再说" };
        /* 烧完之后这一档里还有没有落碎片的地方：烧掉的那张如果还有 3 本以上，
           它自己不算空位，得看同档别的卡 */
        const room = shardCardPool(tier).some((x) => (x.id === card.id ? owned - 1 : getOwnedCount(x.id)) < 3);
        if (!room) return { ok: false, reason: `这一档的卡都攒满 3 本了，碎片没处落` };
        return { ok: true, reason: "" };
    }
    /* 唯一扣账口：先摘牌（部署区同 id 多出来的那份一起撤），再按同档挑一枚碎片。
       挑不到同档就一张不烧、一本不摘——降档兑现等于把「同档」两个字说成一句谎 */
    function burnCard(cardId) {
        const v = burnVerdict(cardId);
        if (!v.ok) { GameLog.push(`🔥 ${v.reason}`, "warning", { toast: true }); return false; }
        const card = GAME.cardMap[cardId];
        const at = GAME.unlockedCards.findIndex((c) => c.id === card.id);
        if (at < 0) { GameLog.push("🔥 这张卡不在牌库里。", "warning", { toast: true }); return false; }
        const lost = GAME.unlockedCards.splice(at, 1)[0];
        const tier = shardTierOf(card.rarity);
        const picked = pickRandomShard(tier);
        if (!picked || picked.tier !== tier) {
            /* burnVerdict 已经保证挑得到；真走到这里说明账在中间变了，把卡放回去，别让人白烧。
               部署区那一步也放在这次核对之后——回滚时牌库与部署区必须一起复原 */
            GAME.unlockedCards.splice(at, 0, lost);
            GameLog.push("🔥 同档碎片这一手没落成，这张卡给你放回去了。", "warning", { toast: true });
            return false;
        }
        if (getDeployedCount(lost.id) > getOwnedCount(lost.id)) removeFromDeployed(lost.id);
        grantCardShards(picked.card.id, 1);
        root.GameMap.markBurnUsed();
        GameLog.push(`🔥 把【${card.name}】烧了——换到【${picked.card.name}】碎片 ×1（与它同档：${SHARD_RARITY_NAME[tier]}）。这一界不能再烧。`, "success", { toast: true });
        if (root.GameFx) { root.GameFx.dirty("collection"); root.GameFx.dirty("deployed"); }
        if (root.saveGame) root.saveGame(true);
        return true;
    }
    /* =========================================================
     * 奇遇/道具奖励（剧情事件用）：直接结算并写日志，返回描述列表
     * reward: { heal, healPercent, mana, manaPercent,
     *           atkPercent, defPercent, critUpPercent, dodgeUpPercent, card }
     * ========================================================= */
    function applyItemReward(reward) {
        if (!reward || !GAME.player) return [];
        const p = GAME.player;
        const parts = [];
        const hpLine = (h) => `生命 +${h}（现 ${p.hp}/${p.hpMax}）`;
        const mpLine = (m) => `MP +${m}（现 ${p.mp}/${p.mpMax}）`;
        if (reward.heal || reward.healPercent) {
            const want = (reward.heal ? Number(reward.heal) : 0) + (reward.healPercent ? Math.round(p.hpMax * Number(reward.healPercent)) : 0);
            const h = root.healActor(p, want);
            parts.push(h > 0 ? hpLine(h) : `生命已满（${p.hp}/${p.hpMax}）`);
        }
        if (reward.mana || reward.manaPercent) {
            const want = (reward.mana ? Number(reward.mana) : 0) + (reward.manaPercent ? Math.round((p.mpMax || 0) * Number(reward.manaPercent)) : 0);
            const m = root.recoverMp(p, want);
            parts.push(m > 0 ? mpLine(m) : `MP 已满（${p.mp}/${p.mpMax}）`);
        }
        if (reward.atkPercent || reward.defPercent || reward.critUpPercent || reward.dodgeUpPercent) {
            /* 奇遇线（宝箱/篝火/妖洞）的永久加成没有卡面稀有度，整条线合用一份紫档预算：
               一章十几个点、十三章刷下来不设限的话，比抽到橙卡还稳 */
            const g = applyPermanentBundle({
                atkUpPercent: Number(reward.atkPercent) || 0,
                defUpPercent: Number(reward.defPercent) || 0,
                critUpPercent: Number(reward.critUpPercent) || 0,
                dodgeUpPercent: Number(reward.dodgeUpPercent) || 0
            }, false, { source: "qiyu" }) || {};
            const ups = [];
            if (g.atk) ups.push(`攻击永久 +${g.atk}（现 ${p.atk}）`);
            if (g.def) ups.push(`防御永久 +${g.def}（现 ${p.def}）`);
            if (g.crit) ups.push(`暴击永久 +${U.percent(g.crit)}（现 ${U.percent(p.crit)}）`);
            if (g.dodge) ups.push(`闪避永久 +${U.percent(g.dodge)}（现 ${U.percent(p.dodge)}）`);
            parts.push(ups.join("，") || `永久属性已到整局上限（奇遇线合计 ${permBandLabel(PERM_SOURCE_BANDS.qiyu)}）`);
        }
        if (reward.card) {
            const rarity = gateRarity(reward.card === true ? "white" : String(reward.card));
            /* 蓝/紫/橙三档改发「某张卡自己的碎片」：奇遇道具与宝箱同样只走 grantRandomShard 这一个口 */
            if (shardTierOf(rarity)) {
                const got = grantRandomShard(rarity, shardYieldOf(rarity));
                if (got) {
                    parts.push(`💎 【${got.card.name}】碎片 ×${got.count}（同名 ${SHARD_COST[got.card.rarity]} 枚可合成这张卡）`);
                } else {
                    parts.push(`💎 这一档的卡都满 3 本了，碎片没处落`);
                }
            } else {
                /* 白卡直落整卡，但也封顶：同名满 3 本后第 4 本既上不了场也不进收集率 */
                let pool = GAME.cardsAll.filter((c) => c.rarity === rarity && c.id !== "liyue_bless" && !c.custom);
                pool = pool.filter((c) => getOwnedCount(c.id) < 3);
                if (pool.length) {
                    const pick = pool[U.randInt(0, pool.length - 1)];
                    ensureCardOwned(pick.id, 1, false);
                    GameFx.dirty("collection");
                    parts.push(`获得卡牌【${pick.name}】`);
                } else {
                    parts.push(`白卡都满 3 本了，这一份白档没有可发的整卡`);
                }
            }
        }
        if (parts.length) GameLog.push(`🎁 ${parts.join("，")}`, "success");
        return parts;
    }
    /* =========================================================
     * 📚 卡牌收集率奖励：去重收集每满 20% 发一档永久属性（共 5 档，100% 靠抽卡的新卡倾斜才推得到）。
     * 计数 stats.codexRewards 随存档持久化，检查幂等（补发一次后不再重发）。
     * ========================================================= */
    const CODEX_REWARD_TIERS = [
        { at: 0.2, bundle: { atkUpPercent: 0.05 }, label: "攻击永久 +5%" },
        { at: 0.4, bundle: { defUpPercent: 0.05 }, label: "防御永久 +5%" },
        { at: 0.6, bundle: { critUpPercent: 0.02 }, label: "暴击永久 +2%" },
        { at: 0.8, bundle: { dodgeUpPercent: 0.02 }, label: "闪避永久 +2%" },
        { at: 1.0, bundle: { hpMaxMultiplier: 1.1 }, label: "生命上限永久 +10%" }
    ];
    function codexProgress() {
        const total = {};
        (GAME.cardsAll || []).forEach((c) => { if (c.id && c.id !== "liyue_bless") total[c.id] = 1; });
        const owned = {};
        (GAME.unlockedCards || []).forEach((c) => { if (total[c.id]) owned[c.id] = 1; });
        const t = Object.keys(total).length, o = Object.keys(owned).length;
        return { owned: o, total: t, rate: t ? o / t : 0 };
    }
    function checkCodexReward() {
        if (!GAME.player || !GAME.stats) return 0;
        const prog = codexProgress();
        let granted = 0;
        while ((GAME.stats.codexRewards || 0) + granted < CODEX_REWARD_TIERS.length &&
               prog.rate >= CODEX_REWARD_TIERS[(GAME.stats.codexRewards || 0) + granted].at) {
            const tier = CODEX_REWARD_TIERS[(GAME.stats.codexRewards || 0) + granted];
            applyPermanentBundle(tier.bundle, false, { source: "codex" });
            GameLog.push(`📚 卡牌收集率达到 ${Math.round(tier.at * 100)}%！收集奖励：${tier.label}`, "success");
            granted++;
        }
        if (granted) {
            GAME.stats.codexRewards = (GAME.stats.codexRewards || 0) + granted;
            if (root.saveGame) root.saveGame(true);
        }
        return granted;
    }

    /* 满级后的经验不再凭空消失：主线约第八九章就 Lv20，之后三到四成的经验本来是直接丢的。
       溢出量记成 🌟 星辉，每 STARLIGHT_STEP 点换一阶永久加成，封顶 STARLIGHT_MAX 阶
       ——封顶是为了让"留在本章刷经验"有上限，不至于变成一个无脑的挂机收益。
       10 阶 = 50000 点，比一周目主线溢出的约 47500 点还多一档，所以尾段几阶必须靠刻意留章刷才会到；
       6 阶的时候是"通完关顺手就满"，抬到 10 阶把语义换成了"长线目标"。 */
    const STARLIGHT_STEP = 5000;
    const STARLIGHT_MAX = 10;
    function starRank() { return Math.min(STARLIGHT_MAX, Math.floor((Number(GAME.player && GAME.player.starlight) || 0) / STARLIGHT_STEP)); }
    function starlightInfo() {
        const p = GAME.player || {};
        return { step: STARLIGHT_STEP, max: STARLIGHT_MAX, starlight: Number(p.starlight) || 0, rank: Number(p.starRank) || 0 };
    }
    function addStarlight(amount) {
        const p = GAME.player;
        p.starlight = (Number(p.starlight) || 0) + amount;
        while (starRank() > (Number(p.starRank) || 0)) {
            p.starRank = (Number(p.starRank) || 0) + 1;
            /* restoreFull=false：星辉是长线收益，不该顺手把血蓝回满（那等于白送一次篝火） */
            applyPermanentBundle({ atkUpPercent: 0.02, hpMaxMultiplier: 1.02 }, false, { source: "starlight" });
            GameLog.push(`🌟 星辉凝到第 ${p.starRank}/${STARLIGHT_MAX} 阶：攻 +2%、生命上限 +2%`, "purple");
        }
    }

    /* 后段新卡改由「打进第几章」发放（表在 data.json 的 chapterUnlocks），不再挂在 lv16-20：
       主线约第八九章就满级，挂在等级上的最后 23 张卡于是全在后三章之前发完，
       最后四章既不升级也不出新牌——成长手感整段断档。
       发放本身是幂等的（ensureCardOwned 的 onlyIfNotOwned），计数器只用于"别重复播日志"。 */
    function grantChapterUnlocks() {
        if (!GAME.player || !GAME.data) return 0;
        const table = GAME.data.chapterUnlocks || {};
        const entered = (root.currentChapterIndex ? root.currentChapterIndex() : 1);   // 正在打的这一章（1-13）
        const done = Number(GAME.stats && GAME.stats.chapterUnlocksUntil) || 0;
        if (entered <= done) return 0;
        let granted = 0;
        for (let n = done + 1; n <= entered; n++) {
            const fresh = [];
            (table[n] || []).forEach((id) => {
                const card = GAME.cardMap[id];
                if (!card || getOwnedCount(id) > 0) return;
                ensureCardOwned(id, 1, true);
                fresh.push(card.name);
            });
            granted += fresh.length;
            if (fresh.length) GameLog.push(`📖 打进第 ${n} 章，星阵补发新卡：${fresh.join("、")}`, "purple");
        }
        if (!GAME.stats) GAME.stats = {};
        GAME.stats.chapterUnlocksUntil = entered;
        GameFx.dirty("collection");
        return granted;
    }

    function gainExp(amount) {
        if (!GAME.player || amount <= 0) return;
        GAME.player.exp += amount;
        GameLog.push(`获得经验：${amount}`, "success");
        const maxLevel = GAME.data.levels.length;
        while (true) {
            const lvInfo = getLevelInfo(GAME.player.level);
            if (!lvInfo) break;
            if (GAME.player.level >= maxLevel) {
                /* 满级：溢出部分立刻转星辉，经验条永远显示"满"，不会出现"打了半天数字没动" */
                if (GAME.player.exp > lvInfo.expTo) {
                    const surplus = GAME.player.exp - lvInfo.expTo;
                    GAME.player.exp = lvInfo.expTo;
                    addStarlight(surplus);
                }
                break;
            }
            if (GAME.player.exp >= lvInfo.expTo) {
                GAME.player.exp -= lvInfo.expTo;
                levelUp();
            } else break;
        }
        GameFx.dirty("player");
    }
    /* 【修复】升级不再弹出等级表模态框打断战斗，只写日志 */
    function levelUp() {
        const before = getLevelInfo(GAME.player.level);
        GAME.player.level++;
        const lvInfo = getLevelInfo(GAME.player.level);
        recalcPlayerStats();
        GAME.player.hp = GAME.player.hpMax;
        GAME.player.mp = GAME.player.mpMax;
        GameLog.push(
            `⭐ 等级提升！Lv.${GAME.player.level}｜HP ${before.hpMax}→${lvInfo.hpMax}｜MP ${before.mpMax}→${lvInfo.mpMax}｜攻 ${before.atk}→${lvInfo.atk}｜防 ${before.def}→${lvInfo.def}｜法抗 ${before.res || 0}→${lvInfo.res || 0}`,
            "success", { toast: true }
        );
        if (Array.isArray(lvInfo.unlocks)) {
            lvInfo.unlocks.forEach((id) => ensureCardOwned(id, 1, true));
            if (lvInfo.unlocks.length) GameLog.push(`解锁卡牌：${lvInfo.unlocks.map((id) => (GAME.cardMap[id] && GAME.cardMap[id].name) || id).join("、")}`, "success", { toast: true });
        }
        updateBattleLimits();
        GameFx.fx("levelup");
        GameFx.dirty("collection");
    }

    /* ---------- 卡牌收集 / 部署区 ---------- */
    function ensureCardOwned(cardId, count = 1, onlyIfNotOwned = false) {
        const card = GAME.cardMap[cardId];
        if (!card) return;
        const owned = GAME.unlockedCards.filter((c) => c.id === cardId).length;
        if (onlyIfNotOwned && owned > 0) return;
        for (let i = 0; i < count; i++) GAME.unlockedCards.push(U.deepClone(card));
    }
    function addRandomCardsToUnlocked(n, rarity) {
        const gated = gateRarity(rarity);
        const got = [];
        /* 蓝/紫/橙三档改发「某张卡自己的碎片」：周目传承的 n 次 roll = n 份随机碎片。
           新开局 Lv.1 会把 purple 折成 blue，落地的是蓝档里某张卡的碎片；
           返回实得清单，main.js 的传承日志按真实卡片名播报 */
        if (shardTierOf(gated)) {
            for (let i = 0; i < n; i++) {
                const one = grantRandomShard(gated, shardYieldOf(gated));
                if (!one) break;
                got.push(one);
            }
            if (gated !== rarity && got.length) GameLog.push(`等级还未及紫橙卡池的门槛，这一份先降为 ${gated} 档碎片`, "info");
            return got;
        }
        for (let i = 0; i < n; i++) {
            const pool = GAME.cardsAll.filter((c) => c.rarity === gated && c.id !== "liyue_bless"
                && !c.custom && getOwnedCount(c.id) < 3);
            if (!pool.length) break;
            const pick = pool[U.randInt(0, pool.length - 1)];
            ensureCardOwned(pick.id, 1, false);
            got.push({ card: pick, tier: gated, count: 1 });
        }
        if (gated !== rarity && got.length) GameLog.push(`等级还未及紫橙卡池的门槛，${got.length} 张先降为 ${gated} 卡`, "info");
        if (got.length) GameLog.push(`获得 ${got.length} 张 ${gated} 卡`, "success");
        if (got.length) GameFx.dirty("collection");
        return got;
    }
    function getOwnedCount(cardId) { return GAME.unlockedCards.filter((c) => c.id === cardId).length; }
    function getDeployedCount(cardId) { return GAME.deployedCards.filter((c) => c.id === cardId).length; }
    function addToDeployed(cardId) {
        const card = GAME.cardMap[cardId];
        if (!card) return;
        const owned = getOwnedCount(cardId);
        const deployed = getDeployedCount(cardId);
        if (owned <= 0) { GameLog.push("你尚未拥有这张卡，无法部署", "warning", { toast: true }); return; }
        if (deployed >= Math.min(3, owned)) { GameLog.push(`【${card.name}】在部署区已达上限（拥有 ${owned}，上限 3）`, "warning", { toast: true }); return; }
        if (GAME.deployedCards.length >= 30) { GameLog.push("部署区已满（30张）——先移走一张再放", "warning", { toast: true }); return; }
        GAME.deployedCards.push(U.deepClone(card));
        GameFx.dirty("deployed");
    }
    function removeFromDeployed(cardId, idx) {
        /* 【修复】同 id 最多 3 份拷贝，按 id 删首个匹配会命不对题——优先按渲染下标直删 */
        let at = -1;
        if (Number.isInteger(idx) && idx >= 0 && idx < GAME.deployedCards.length
            && GAME.deployedCards[idx] && GAME.deployedCards[idx].id === cardId) at = idx;
        else at = GAME.deployedCards.findIndex((c) => c.id === cardId);
        if (at !== -1) {
            GAME.deployedCards.splice(at, 1);
            GameFx.dirty("deployed");
        }
    }
    const DEPLOY_RANK = { white: 0, blue: 1, purple: 2, orange: 3 };
    /* 共鸣增量的逐格贪心只写这一份：✨ 补齐史诗卡与开战前的自动补牌共用。
       两处各写一遍就会开始漂（这一族的档位表在 battle.js，倍率字面量不许往调用方漏）。
       candidates = [{card, school, room}]，counts 就地累加，返回落格的流派 key 列表。
       jump×100 让跳档稳压一切；1/next 让「差一张就到档」的那派出头（按 data 顺序平铺
       格子正是死档来源）；稀有度只当同分裁判；🌟 永久不吃共鸣，明写它垫底。 */
    function fillSlotsBySynergy(candidates, counts, slots) {
        const added = [];
        while (slots-- > 0) {
            let best = null, bestScore = -Infinity;
            candidates.forEach((x) => {
                if (x.room <= 0) return;
                const n = counts[x.school] || 0;
                const isPerm = x.school === "perm";
                const jump = isPerm ? 0 : root.synergyForSchool(x.school, n + 1).mul - root.synergyForSchool(x.school, n).mul;
                const gap = root.synergyForSchool(x.school, n).next;
                const score = (isPerm ? -1000 : 0) + jump * 100 + (gap ? 1 / gap : 0)
                    + (DEPLOY_RANK[x.card.rarity] || 0) * 1e-3;
                if (score > bestScore + 1e-12) { bestScore = score; best = x; }
            });
            if (!best) break;
            GAME.deployedCards.push(U.deepClone(best.card));
            counts[best.school] = (counts[best.school] || 0) + 1;
            best.room--;
            added.push(best.school);
        }
        return added;
    }
    function autoFillDeployed(targetCount) {
        if (!GAME.unlockedCards.length) return;
        const want = Math.min(Number(targetCount) || 0, 30) - GAME.deployedCards.length;
        if (want <= 0) return;
        const schoolOf = root.GameData && root.GameData.cardSchool;
        const core = !!(root.countSchools && root.synergyForSchool && schoolOf);
        const owned = {};
        GAME.unlockedCards.forEach((c) => { owned[c.id] = (owned[c.id] || 0) + 1; });
        const base = Object.keys(owned).map((id) => {
            const card = GAME.cardMap[id];
            if (!card) return null;
            const school = core ? schoolOf(card) : null;
            const hard = Math.min(3, owned[id]);
            const cap = school === "perm" ? 1 : hard;
            return { card, school, nice: cap - getDeployedCount(id), extra: hard - cap };
        }).filter(Boolean);
        const sum = (key) => base.reduce((t, x) => t + Math.max(0, x[key]), 0);
        const slots = (key) => base.filter((x) => x[key] > 0)
            .map((x) => ({ card: x.card, school: x.school, room: x[key] }));

        let added = 0;
        if (core) {
            added = fillSlotsBySynergy(slots("nice"), root.countSchools(GAME.deployedCards),
                Math.min(want, sum("nice"))).length;
            /* 补不满下限说明"永久每 id 只 1 份"这条路撑不到 minDeckSizeRequired()：那些多出来的
               份数正是诊断②点名的占格摆设。但进不去战斗比占一格摆设坏得多，所以这里补它——
               补了就必须说清楚，别让玩家以为是自己的牌不够。 */
            if (added < want && sum("extra") > 0) {
                const pad = fillSlotsBySynergy(slots("extra"), root.countSchools(GAME.deployedCards),
                    Math.min(want - added, sum("extra"))).length;
                added += pad;
                if (pad) GameLog.push(`部署区差 ${pad} 张才够开战的最低张数，先拿 ${pad} 份🌟 永久卡的重复份占上——整局预算按 id 共享，它们不会让牌变强，只是让你进得了战斗`, "warning");
            }
        } else {
            /* core 没挂上是加载顺序坏了。这里宁可按旧口径一张一张摊平，也不肯把玩家锁在战斗外 */
            const room = base.map((x) => ({ id: x.card.id, left: Math.min(3, owned[x.card.id]) - getDeployedCount(x.card.id) }));
            let guard = 0;
            while (added < want && guard++ < 500) {
                let moved = false;
                room.forEach((r) => {
                    if (added >= want || r.left <= 0) return;
                    GAME.deployedCards.push(U.deepClone(GAME.cardMap[r.id]));
                    r.left--; added++; moved = true;
                });
                if (!moved) break;
            }
            GameLog.push("流派数据没有加载，这次自动补牌只按老规矩占格", "warning");
        }
        if (added) GameFx.dirty("deployed");
    }
    const DECK_SIZE_CAP = 15;
    function minDeckSizeRequired() { return Math.min(DECK_SIZE_CAP, GAME.unlockedCards.length || 0); }
    function autoAddEpic() {
        /* 卡牌管理是全屏面板，压住了日志框——这条拒绝不弹出来就等于没说过 */
        if (GAME.player.level < 10) { GameLog.push("不满 10 级用不了「✨ 补齐史诗卡」", "warning", { toast: true }); return; }
        /* 阈值只有 battle.js 那一处，这里一律现问。core 没挂好时宁可不加：
           兜底成 mul=1 就等于把这条按钮原来的病（只按稀有度乱塞）悄悄还原回去 */
        if (!root.countSchools || !root.synergyForSchool || !root.schoolSynergyList
            || !root.GameData || !root.GameData.cardSchool) {
            GameLog.push("流派数据没有加载，这次一张都没加", "warning", { toast: true });
            return;
        }
        const schoolOf = root.GameData.cardSchool;
        const LABEL = root.GameData.SCHOOL_LABEL || {};
        const isEpic = (c) => ["purple", "orange"].includes(c.rarity) && c.id !== "liyue_bless";
        const free = 30 - GAME.deployedCards.length;
        if (free <= 0) { GameLog.push("部署区已经满了（30张）——先移走一张再加", "warning", { toast: true }); return; }

        /* 每 id 的可加份数：永久只 1 份（permUses 预算按 id 共享，多份纯占格），其余同 id ≤ min(3, 拥有) */
        const candidates = GAME.cardsAll.filter(isEpic).map((c) => ({
            card: c, school: schoolOf(c),
            room: (schoolOf(c) === "perm" ? 1 : Math.min(3, getOwnedCount(c.id))) - getDeployedCount(c.id),
        })).filter((x) => x.room > 0);
        if (!candidates.length) {
            GameLog.push(GAME.unlockedCards.some(isEpic)
                ? "拥有的史诗/传说卡都已经加到上限（同 id 最多 3 份、永久卡每 id 只 1 份），这次一张都没加"
                : "卡池里还没有史诗/传说卡，这个按钮不会凭空造卡", "warning", { toast: true });
            return;
        }

        /* 逐格贪心：每落一张都按当前部署区重算档位，谁这一张买到的共鸣增量最大谁先落格
           （打分式与自动补牌共用同一份 fillSlotsBySynergy） */
        const added = fillSlotsBySynergy(candidates, root.countSchools(GAME.deployedCards),
            Math.min(free, candidates.reduce((t, x) => t + x.room, 0)));
        GameFx.dirty("deployed");

        const bySchool = {};
        added.forEach((s) => { bySchool[s] = (bySchool[s] || 0) + 1; });
        const detail = Object.keys(bySchool).sort((a, b) => bySchool[b] - bySchool[a])
            .map((s) => (LABEL[s] || s) + "×" + bySchool[s]).join("、");
        const fed = root.schoolSynergyList(GAME.deployedCards).filter((r) => r.mul > 1).length;
        GameLog.push(`自动添加 ${added.length} 张史诗/传说（${detail}），按流派共鸣增量落格 · 现在吃到共鸣的流派 ${fed} 派`, "success");
    }

    /* ---------- 🤖 按共鸣配卡：目标函数只认结算真正给钱的那两个数字——流派共鸣的 6/10 档。
       A 共鸣优先：格子按「哪一派出 n 张最值钱」整副分配，不再一张一张贪。价值 = 这一派拿 n 张
         时的共鸣倍率 × 前 n 张的稀有度质量和（每派已按高稀有度排好序）；倍率一律现问 core
         （root.synergyForSchool），这里绝不写第二份 6/10 表。30 格 × 十来派，穷举得起，
         而实测贪心会留死档：它被输出下限逼着把 8 格全喂给唯一的输出派，第二派就停在 5 张。
         旧版是硬编码权重配额（atk18/arts15… ÷ 权重和 ×30），算下来 🧪 上负面与 ❤️ 续航
         恒等于 5 张——6 张才吃 ×1.10，于是 Lv8/12/16/20 全程「差一张」，同期 🗡️ 直伤 9 张
         与 🛡️ 铁壁 8 张明明借得出一张，白送一整个档位没人拿。
       B 肥池不摊薄：删掉「每个已拥有流派保底 1 张」（那是十张宽保底）。实测拿全池 ×3 副本
         的终局卡池配一次：11 个流派挤满 30 格、0 个达 ×1.25、六派卡在 ×1——保底把格子
         稀释光了，而共鸣的钱只发给集中的人。只留三张窄保底：🛡️ 铁壁 / ❤️ 续航 各 1
         （不去撞诊断④那句「零护盾零回复」）、🌟 永久 1 份（它压根不吃共鸣，多要格子纯亏）。
       输出类下限：伤害派（直伤/法术/真伤/破防/集火）合计至少占格子的一半——旧版权重表自己
         就是 55/103 ≈ 53% 给输出，删保底后这档约束得明写（否则实测配出 13 盾 + 9 负面 + 2 直伤，
         终局卡池更夸张到 27 张上负面：一副打不死人的牌）。
       顺带删掉「高低费交替」那只手：实测各等级配出的卡组没有一张费用超 mpMax、也没有一张
       贵过三回合的回蓝——费用在本作不是约束，那只手实际只是在往格子里塞白卡（同格数的
       最优取法比它高 0.44 档稀有度）。卡面稀有度改成直接进价值（白 1 / 蓝 1.5 / 紫 2 / 橙 2.5）。
       不变：同 id ≤ min(3, 拥有)；永久卡每 id 只 1 份（permUses 按 id 共享，多份纯占格）。
       新增一条口径：卡池里一张 🧪 上负面都没有时，🩸 集火的价值打五折——那条条件加成
       永远吃不到（诊断③说的是同一件事），别为它凑档。
       改动前后对拍（同一把尺子，Lv8/12/16 吃 ×1.10 的派数 2→3、达 ×1.25 的派数 Lv12 起
       0→1、终局理想卡池 0→2；「差一张」死档各等级归零；稀有度机会成本 0.44→0.07）。 ---------- */
    function smartDeploy() {
        if (!GAME.unlockedCards.length) return null;
        const schoolOf = root.GameData.cardSchool;
        const rank = { white: 0, blue: 1, purple: 2, orange: 3 };
        const quality = (c) => 1 + (rank[c.rarity] || 0) * 0.5;
        const OFFENSE = { atk: 1, arts: 1, truex: 1, pierce: 1, payoff: 1 };
        /* battle.js 排在 player.js 之后加载，但本函数只在点按钮时跑，那时 core 已经挂好 */
        const mulAt = (s, n) => (root.synergyForSchool ? root.synergyForSchool(s, n).mul : 1);

        /* 候选表按「这一局真进得来的份」展开成槽位：同 id 封顶 min(3, 拥有)、永久封顶 1 份，
           之后取牌就是把某个槽划掉——不再另记份数账（副本卡可能是同一个对象引用，按引用数会串） */
        const ownedCount = {};
        GAME.unlockedCards.forEach((c) => { ownedCount[c.id] = (ownedCount[c.id] || 0) + 1; });
        const capOf = (c) => (schoolOf(c) === "perm" ? 1 : Math.min(3, ownedCount[c.id] || 0));
        const pool = {};
        const queued = {};
        GAME.unlockedCards.forEach((c) => {
            const s = schoolOf(c);
            queued[c.id] = queued[c.id] || 0;
            if (queued[c.id] >= capOf(c)) return;
            queued[c.id]++;
            (pool[s] = pool[s] || []).push({ card: c, used: false });
        });
        Object.keys(pool).forEach((s) => pool[s].sort((a, b) =>
            (rank[b.card.rarity] - rank[a.card.rarity]) || (a.card.mpCost - b.card.mpCost)));

        const next = [];
        const schoolCount = {};
        const isPerm = (s) => s === "perm";
        const entry = (s) => (pool[s] || []).find((e) => !e.used) || null;
        const peek = (s) => { const e = entry(s); return e ? e.card : null; };
        const room = (s) => (pool[s] || []).filter((e) => !e.used).length;
        const take = (c) => {
            if (!c || next.length >= 30) return false;
            const e = (pool[schoolOf(c)] || []).find((x) => !x.used && x.card === c);
            if (!e) return false;
            const s = schoolOf(c);
            e.used = true;
            next.push(U.deepClone(c));
            schoolCount[s] = (schoolCount[s] || 0) + 1;
            return true;
        };

        /* 输出类下限：先按「这副真能配出几张」定目标格数，取一半给伤害类；卡池供不出就尽力 */
        const permFloor = pool.perm ? 1 : 0;      // 🌟 永久不吃共鸣，单独占一格（每 id 只 1 份）
        const totalRoom = Object.keys(pool).reduce((t, s) => t + (isPerm(s) ? 1 : room(s)), 0);
        const target = Math.min(30, totalRoom);
        const offenseRoom = Object.keys(pool).filter((s) => OFFENSE[s]).reduce((t, s) => t + room(s), 0);
        const offenseFloor = Math.min(Math.ceil(target / 2), offenseRoom);
        const payoffBlind = !pool.debuff;         // 卡池没有 🧪 上负面 → 🩸 集火的条件加成吃不到
        const schools = Object.keys(pool).filter((s) => !isPerm(s));

        /* 分配用动态规划，不用贪心：格子只有 30、流派只有十来个，穷得起，
           而贪心实测会把 8 格全喂给「唯一的输出派」（输出下限逼的），剩下格子不够让
           第二派出 5→6 那一档——「差一张」的死档又回来了。
           价值 = 这一派拿 n 张时的共鸣倍率 × 前 n 张的质量前缀和（每派已按高稀有度排好，
           所以前 n 张就是这一派能拿到的最好 n 张）；倍率一律现问 core。 */
        const prefix = {};
        schools.forEach((s) => {
            const list = [0];
            pool[s].forEach((e) => list.push(list[list.length - 1] + quality(e.card)));
            prefix[s] = list;
        });
        const valueOf = (s, n) => {
            const v = mulAt(s, n) * prefix[s][n];
            return (s === "payoff" && payoffBlind) ? v * 0.5 : v;
        };
        /* 🛡️ 铁壁 / ❤️ 续航 各留 1 张（不去撞诊断④那句「零护盾零回复」），其余流派没有保底——
           旧版是「每个已拥有流派保底 1 张」的十张宽保底，实测正是它把终局 30 格稀释成 11 派全 ×1 */
        const minOf = (s) => ((s === "guard" || s === "sustain") && pool[s].length ? 1 : 0);

        const roomLeft = target - permFloor;
        let stage = { "0,0": 0 };
        const crumbs = [];
        schools.forEach((s) => {
            const moved = {}, choice = {};
            Object.keys(stage).forEach((key) => {
                const p = key.split(",");
                const k = Number(p[0]), o = Number(p[1]);
                for (let n = minOf(s); n <= pool[s].length && k + n <= roomLeft; n++) {
                    const kk = (k + n) + "," + (o + (OFFENSE[s] ? n : 0));
                    const v = stage[key] + valueOf(s, n);
                    if (moved[kk] === undefined || v > moved[kk] + 1e-9) { moved[kk] = v; choice[kk] = n; }
                }
            });
            stage = moved; crumbs.push(choice);
        });
        /* 收尾择优：先要「格子铺满」，再要「输出够下限」，最后比价值（两条都够不了就退而求其次） */
        let bestKey = null, bestRank = -1, bestValue = -Infinity;
        Object.keys(stage).forEach((kk) => {
            const p = kk.split(",");
            const rank = (Number(p[0]) === roomLeft ? 2 : 0) + (Number(p[1]) >= offenseFloor ? 1 : 0);
            if (rank > bestRank || (rank === bestRank && stage[kk] > bestValue)) {
                bestKey = kk; bestRank = rank; bestValue = stage[kk];
            }
        });
        const alloc = {};
        let cur = bestKey;
        for (let i = schools.length - 1; cur && i >= 0; i--) {
            const s = schools[i];
            const n = crumbs[i][cur] || 0;
            alloc[s] = n;
            const p = cur.split(",");
            cur = (Number(p[0]) - n) + "," + (Number(p[1]) - (OFFENSE[s] ? n : 0));
        }
        schools.forEach((s) => { for (let i = 0; i < (alloc[s] || 0); i++) take(peek(s)); });
        if (permFloor) take(peek("perm"));
        if (!next.length) return null;
        GAME.deployedCards = next;
        GameFx.dirty("deployed");
        const avg = next.reduce((sum, c) => sum + (Number(c.mpCost) || 0), 0) / next.length;
        const summary = Object.keys(schoolCount)
            .sort((a, b) => schoolCount[b] - schoolCount[a])
            .map((s) => (root.GameData.SCHOOL_LABEL[s] || s) + "×" + schoolCount[s])
            .join("、");
        return { count: next.length, schoolCount, avgCost: Math.round(avg * 10) / 10, summary };
    }

    /* ---------- 📋 战前配卡诊断：只在说得出引擎依据时开口，一次最多一条、写日志不弹窗。
       五条规则全部可验算，不给「平均费用偏高」这类没有引擎依据的空话：
       ① 费用 > 当前灵力上限的卡永远放不出来（battle.js recoverMp 封顶在 mpMax）；
       ② 永久卡的整局预算按 card.id 共享（permUses 口径），部署多份纯占格；
       ③ 集火卡的额外伤害被 hasNegativeStatus 短路（battle.js calcDamage），卡组没有上负面手段就永远吃不到；
       ④ 零护盾零回复是取舍而非错误，只在卡组成型（≥12 张）后提醒，新手期 5 张全是直伤不去打断；
       ⑤ 一派 5 张差一张吃共鸣（schoolSynergyList 口径），但只有卡池真供得出那一张时才开口。 ---------- */
    function deckDiagnosis() {
        const schoolOf = root.GameData.cardSchool;
        const deck = GAME.deployedCards || [];
        if (!deck.length) return null; /* 空部署区由 prepareBattleDeck 自动补足并拦截，不重复提醒 */
        const rankOf = (c) => ({ white: 0, blue: 1, purple: 2, orange: 3 }[c.rarity] || 0);
        const mpMax = Number(GAME.player && GAME.player.mpMax) || 0;
        if (mpMax > 0) {
            const dead = deck.filter((c) => (Number(c.mpCost) || 0) > mpMax && !c.hpCostPercent);
            if (dead.length) {
                const names = dead.slice(0, 2).map((c) => `【${c.name}】${c.mpCost}🔵`).join("、");
                return `有 ${dead.length} 张卡的费用超过你当前灵力上限（${mpMax}🔵）：${names}${dead.length > 2 ? " 等" : ""}——回蓝封顶就在 mpMax，抽到也放不出来。换掉它，或等灵力上限成长。`;
            }
        }
        const permDup = {};
        deck.forEach((c) => { if (schoolOf(c) === "perm") permDup[c.id] = (permDup[c.id] || 0) + 1; });
        const dupId = Object.keys(permDup).find((id) => permDup[id] > 1);
        if (dupId) {
            const name = (GAME.cardMap[dupId] && GAME.cardMap[dupId].name) || dupId;
            return `永久卡【${name}】部署了 ${permDup[dupId]} 份，但它的整局预算按卡共享——多出来的份只是占格子的摆设，把空位让给输出或功能卡。`;
        }
        const schools = {};
        deck.forEach((c) => { schools[schoolOf(c)] = (schools[schoolOf(c)] || 0) + 1; });
        if (schools.payoff && !schools.debuff) {
            const payoffName = (deck.find((c) => schoolOf(c) === "payoff") || {}).name || "集火卡";
            const enabler = (GAME.unlockedCards || []).filter((c) => schoolOf(c) === "debuff")
                .sort((a, b) => rankOf(b) - rankOf(a))[0];
            return `【${payoffName}】的额外伤害只在敌人身上已有负面时生效，而这副卡组没有一张上负面的卡——那条加成永远吃不到。` +
                (enabler ? `把【${enabler.name}】带进来配它。` : `你的卡池里目前也没有这类卡，开箱时留意 🧪 上负面的卡。`);
        }
        if (deck.length >= 12 && !schools.guard && !schools.sustain) {
            return `这副 ${deck.length} 张的卡组没有一张护盾/回复——打法是比敌人先打穿谁；遇到高防高血的队长与王战会很难受，考虑留几个格子给 🛡️ 铁壁 / ❤️ 续航。`;
        }
        /* 🎭 第五条（最软的一条，压轴）：共鸣是结算里真认账的收益（battle.js 流派共鸣），
           阈值只有 schoolSynergyList 这一处口径，这里绝不自己写一遍 6/10。
           处方还得做得到：这一派在卡池里凑不出那几张时（持有本来就不到 6 张，或同一张卡封顶 3 份），
           「再塞 1 张就成型」是一句让玩家照做也做不到的话——供不出就闭嘴。 ---------- */
        if (root.schoolSynergyList) {
            const poolRoomOf = (school) => {
                const perId = {};
                (GAME.unlockedCards || []).forEach((c) => {
                    if (schoolOf(c) !== school) return;
                    perId[c.id] = (perId[c.id] || 0) + 1;
                });
                return Object.keys(perId).reduce((t, id) => t + Math.min(3, perId[id]), 0);
            };
            const rows = root.schoolSynergyList(deck);
            if (!rows.some((r) => r.mul > 1)) {
                const near = rows.filter((r) => !r.locked && r.next !== null && r.next <= 2
                        && poolRoomOf(r.school) - r.count >= r.next)
                    .sort((a, b) => a.next - b.next)[0];
                if (near) return `一副都没成型：${near.label} 已有 ${near.count} 张，再塞 ${near.next} 张就吃到流派共鸣（这一派的卡数值放大一档）。`;
            }
        }
        return null;
    }

    /* 战败惩罚「丢 1 份卡」：永久卡不入池——它的属性加成已烙进 perm，丢卡面退不掉数值，宁可不丢；
       保有总份数 ≤5 时免丢，防止连败把卡组吞光软锁 */
    function loseRandomCardCopy() {
        if (!GAME.player || !Array.isArray(GAME.unlockedCards)) return null;
        if (GAME.unlockedCards.length <= 5) return null;
        const pool = [];
        GAME.unlockedCards.forEach((c, i) => { if (!permBundleOf(c)) pool.push(i); });
        if (!pool.length) return null;
        const at = pool[Math.floor(Math.random() * pool.length)];
        const lost = GAME.unlockedCards.splice(at, 1)[0];
        if (getDeployedCount(lost.id) > getOwnedCount(lost.id)) removeFromDeployed(lost.id);
        if (root.GameFx) root.GameFx.dirty("collection");
        return lost;
    }

    /* 战败急救（方案 B）：同伴从部署卡组里随机翻出至多 2 张「有真实回复量」的续航卡按卡面救治，
       救不满补到 DEFEAT_REMEDY_FLOOR 保底——奶卡流可能直接回满，纯输出流只回到六成；卡用后仍在卡组。
       净化/复活类虽属 ❤️ 续航流派，但在战斗外没有回复量（remedyValue/manaValue 均为 0），天然不入池 */
    const DEFEAT_REMEDY_FLOOR = 0.6;
    function applyDefeatRemedy() {
        const p = GAME.player;
        if (!p) return null;
        const remedyValue = (c) => (Number(c.heal) || 0) + Math.round((p.hpMax || 0) * (Number(c.healPercent) || 0));
        const manaValue = (c) => (Number(c.mpRecover) || 0) + Math.round((p.mpMax || 0) * (Number(c.mpRecoverPercent) || 0));
        const bag = (GAME.deployedCards || []).filter((c) => c && (remedyValue(c) > 0 || manaValue(c) > 0));
        const picked = [];
        while (picked.length < 2 && bag.length) {
            picked.push(bag.splice(Math.floor(Math.random() * bag.length), 1)[0]);
        }
        if (p.hp <= 0) p.hp = 1; // healActor 不救死人：先吊住一口气
        let hpGain = 0, mpGain = 0;
        picked.forEach((c) => {
            hpGain += root.healActor(p, remedyValue(c));
            mpGain += root.recoverMp(p, manaValue(c));
        });
        const hpFloor = Math.round((p.hpMax || 0) * DEFEAT_REMEDY_FLOOR);
        const mpFloor = Math.round((p.mpMax || 0) * DEFEAT_REMEDY_FLOOR);
        if (p.hp < hpFloor) hpGain += root.healActor(p, hpFloor - p.hp);
        if (p.mp < mpFloor) mpGain += root.recoverMp(p, mpFloor - p.mp);
        return { picked, hpGain, mpGain };
    }

    const GamePlayer = {
        createNewPlayer, getLevelConfig, updateBattleLimits, getLevelInfo, recalcPlayerStats,
        applyPermanentBundle, applyCardPermanent, permBudget, permMeterText, permBand, permBandLabel, permCeilingText, PERM_BANDS, PERM_SOURCE_BANDS,
        applyItemReward, gainExp, levelUp, ensureCardOwned, addRandomCardsToUnlocked,
        getOwnedCount, getDeployedCount, addToDeployed, removeFromDeployed, autoFillDeployed,
        minDeckSizeRequired, DECK_SIZE_CAP, autoAddEpic, smartDeploy, deckDiagnosis, codexProgress, checkCodexReward, CODEX_REWARD_TIERS,
        starlightInfo, STARLIGHT_STEP, STARLIGHT_MAX, grantChapterUnlocks, loseRandomCardCopy, applyDefeatRemedy, DEFEAT_REMEDY_FLOOR,
        CRIT_HARD_CAP, SEAL_ATK_CAP, gateRarity, RARITY_ORDER, RARITY_GATE,
        SHARD_TIERS, SHARD_YIELD, SHARD_COST, SHARD_NAME, SHARD_RARITY_NAME,
        shardTierOf, shardYieldOf, shardCostOf, shardCardOf, cardShardTotal, rarityShardTotal,
        shardStacks, shardCardPool, pickShardCard, pickRandomShard,
        grantCardShards, grantRandomShard, spendCardShards,
        planTierShards, spendTierShards, shardPickText, craftCard,
        burnVerdict, burnCard
    };
    root.GamePlayer = GamePlayer;
    Object.assign(root, GamePlayer);
    if (typeof module !== "undefined" && module.exports) module.exports = GamePlayer;
})(typeof globalThis !== "undefined" ? globalThis : window);
