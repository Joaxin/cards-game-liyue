/* =========================================================
 * data.js — 数据规范化（纯函数，无 DOM/网络依赖，可在 Node 中单测）
 * 原始 JSON 的加载（fetch）在 main.js 中完成。
 * ========================================================= */
(function (root) {
    "use strict";
    const U = root.GameUtil;
    if (!U) throw new Error("data.js requires util.js");

    const RARITY_LABEL = { white: "普通", blue: "稀有", purple: "史诗", orange: "传说" };

    function normalizeLevels(levels) {
        const arr = Array.isArray(levels) ? levels : [];
        const out = arr.map((lv, idx) => {
            const level = U.toInt(lv.level || lv.lvl, idx + 1);
            let unlocks = [];
            if (Array.isArray(lv.unlocks)) unlocks = lv.unlocks.map((x) => String(x).trim()).filter(Boolean);
            else if (typeof lv.unlock === "string") unlocks = lv.unlock.split(",").map((x) => String(x).trim()).filter(Boolean);
            return {
                lvl: level,
                expTo: U.toInt(lv.expNeeded || lv.exp || lv.expTo, level * 100),
                hpMax: U.toInt(lv.hpMax || lv.hp, 10 + level * 40),
                mpMax: U.toInt(lv.mpMax || lv.mp, 5 + level * 5),
                atk: U.toInt(lv.atk || lv.attack, 10 + level * 10),
                def: U.toInt(lv.def || lv.defense, 5 + level * 5),
                crit: Number(lv.crit !== undefined ? lv.crit : 0.05 + (level - 1) * 0.01),
                dodge: Number(lv.dodge !== undefined ? lv.dodge : 0.05 + (level - 1) * 0.01),
                res: U.toInt(lv.res, Math.round((level - 1) * 3.2)),
                unlocks
            };
        });
        if (!out.length) {
            out.push({ lvl: 1, expTo: 50, hpMax: 10, mpMax: 5, atk: 10, def: 5, res: 0, crit: 0.05, dodge: 0.05, unlocks: ["white1", "white2", "white3", "white4", "white5"] });
        }
        return out;
    }

    function inferTargetType(c) {
        const desc = String(c.desc || "").toLowerCase();
        if (c.type === "defense") return "self";
        if (c.targetType === "random" || desc.includes("随机1名敌人")) return "random";
        if (c.area === true || desc.includes("所有敌人") || desc.includes("全体敌人") || desc.includes("敌方全体") || desc.includes("全场")) return "all";
        if (desc.includes("对1名敌人") || desc.includes("单体") || desc.includes("对目标") || desc.includes("对敌方单体")) return "single";
        if (c.applyStatusEnemy) {
            if (desc.includes("敌方全体") || desc.includes("所有敌人")) return "all";
            return "single";
        }
        if (c.type === "skill" && !c.percent && c.damage === undefined && (c.heal || c.mpRecover || c.cleanse || c.cleanseAll || c.applyPermanent || c.applyStatus)) return "self";
        if (["single", "all", "random", "self"].includes(c.targetType)) return c.targetType;
        return "single";
    }

    function normalizeCards(cards) {
        const arr = Array.isArray(cards) ? cards : [];
        return arr.map((card, idx) => {
            const c = Object.assign({}, card);
            c.id = String(c.id || "card_" + idx).trim();
            c.name = String(c.name || "未命名卡").trim();
            c.emoji = String(c.emoji || "🃏").trim().slice(0, 8); /* 8 单元上限：合法卡最长 6（⚔️⚔️⚔️），防手改数据塞入长载荷 */
            c.desc = String(c.desc || "").trim();
            const rawType = String(c.type || c.cardType || "skill").trim().toLowerCase();
            if (["attack", "atk", "攻击", "攻击卡"].includes(rawType)) c.type = "attack";
            else if (["defense", "def", "防御", "防御卡"].includes(rawType)) c.type = "defense";
            else c.type = "skill";
            c.rarity = String(c.rarity || "white").trim().toLowerCase();
            if (!["white", "blue", "purple", "orange"].includes(c.rarity)) c.rarity = "white";
            c.rarityName = RARITY_LABEL[c.rarity] || c.rarity;
            c.mpCost = U.toInt(c.mpCost !== undefined ? c.mpCost : c.cost, 0);
            c.cost = c.mpCost;
            c.targetType = String(c.targetType || "").trim().toLowerCase();
            c.targetType = inferTargetType(c);
            if (c.percent !== undefined) c.percent = Number(c.percent) || 0;
            if (c.damage !== undefined) c.damage = Number(c.damage) || 0;
            if (c.shield !== undefined) c.shield = Number(c.shield) || 0;
            if (c.heal !== undefined) c.heal = Number(c.heal) || 0;
            if (c.mpRecover !== undefined) c.mpRecover = Number(c.mpRecover) || 0;
            if (c.hits !== undefined) c.hits = U.toInt(c.hits, 1);
            return c;
        });
    }

    /* 数值兜底：非有限数回退默认并夹进区间——NaN 流进 calcDamage/逃跑判定会产生
       「打不死的敌人」「永远逃不掉」这类软锁，而不是显式报错 */
    function finiteOr(v, fallback, min, max) {
        const n = Number(v);
        if (!Number.isFinite(n)) return fallback;
        return U.clamp(n, min, max);
    }
    /* 技能逐字段消毒：数值字段一律有限化（数字字符串转数、垃圾值归 0），
       文案/标识键不动。damagePercent 变 NaN 曾能让伤害整体 NaN → 敌人打不死 */
    const SKILL_TEXT_KEYS = ["id", "name", "desc", "text", "effect", "status", "onHit", "condition", "damageType", "summon", "permRarity"];
    function sanitizeSkill(s) {
        if (!s || typeof s !== "object") return s;
        const out = Object.assign({}, s);
        Object.keys(out).forEach((k) => {
            if (SKILL_TEXT_KEYS.includes(k)) return; /* 文案/标识键不消毒 */
            const v = out[k];
            if (typeof v === "number") { if (!Number.isFinite(v)) out[k] = 0; return; }
            if (typeof v === "string") {
                /* 数值字段的字符串形态：数字串转数、垃圾串归 0（"abc" 原样留着会在引擎里再度变 NaN） */
                const n = Number(v);
                out[k] = v.trim() !== "" && Number.isFinite(n) ? n : 0;
            }
        });
        return out;
    }

    function normalizeEnemies(enemies) {
        const arr = Array.isArray(enemies) ? enemies : [];
        return arr.map((e, idx) => {
            const enemy = Object.assign({}, e);
            enemy.id = String(enemy.id || "enemy_" + idx).trim();
            enemy.name = String(enemy.name || "敌人").trim();
            enemy.emoji = String(enemy.emoji || "👾").trim();
            enemy.zodiac = String(enemy.zodiac || "未知").trim();
            enemy.desc = String(enemy.desc || "").trim();
            enemy.hpMax = U.toInt(enemy.maxHp || enemy.hpMax || enemy.hp, 10);
            enemy.hp = enemy.hpMax;
            enemy.mpMax = U.toInt(enemy.mp || enemy.mpMax, 0);
            enemy.mp = enemy.mpMax;
            enemy.atk = U.toInt(enemy.atk, 1);
            enemy.def = U.toInt(enemy.def, 0);
            enemy.res = U.toInt(enemy.res, 0);
            enemy.crit = finiteOr(Number(enemy.crit !== undefined ? enemy.crit : 0.05), 0.05, 0, 0.95);
            enemy.dodge = finiteOr(Number(enemy.dodge !== undefined ? enemy.dodge : 0.05), 0.05, 0, 0.95);
            enemy.appearMin = U.toInt(enemy.appearMin, 1);
            enemy.appearMax = U.toInt(enemy.appearMax, 20);
            enemy.lvlRange = [enemy.appearMin, enemy.appearMax];
            enemy.expReward = U.toInt(enemy.expReward, 5);
            enemy.unique = !!enemy.unique;
            /* fleeThreat 语义＝逃跑倾向：0 = 绝不逃跑（王/公主/王子），越大越容易逃跑 */
            enemy.fleeThreat = finiteOr(Number(enemy.fleeThreat !== undefined ? enemy.fleeThreat : 0.3), 0.3, 0, 1);
            if (enemy.id.includes("_king")) enemy.rank = "王";
            else if (enemy.id.includes("_prince") || enemy.id.includes("_princess")) enemy.rank = "领袖";
            else if (enemy.id.includes("_captain")) enemy.rank = "队长";
            else if (enemy.id.includes("_demon")) enemy.rank = "妖";
            else enemy.rank = "普通";
            enemy.skills = Array.isArray(enemy.skills) ? enemy.skills.map((s) => sanitizeSkill(s)) : [];
            enemy.statuses = {};
            return enemy;
        });
    }

    /* 章节解锁表：键＝章节序号（1-12），值＝进入该章时补发的卡。
       和 levels[].unlocks 走同一套幂等发放（ensureCardOwned 的 onlyIfNotOwned），重复调用不会塞出第二张 */
    function normalizeChapterUnlocks(map) {
        const out = {};
        Object.keys(map || {}).forEach((k) => {
            const n = U.toInt(k, 0);
            const ids = Array.isArray(map[k]) ? map[k].map((x) => String(x).trim()).filter(Boolean) : [];
            if (n > 0 && ids.length) out[n] = ids;
        });
        return out;
    }

    function normalizeData(raw) {
        const data = raw || {};
        data.levels = normalizeLevels(data.levels);
        data.cards = normalizeCards(data.cards);
        data.enemies = normalizeEnemies(data.enemies);
        data.chapterUnlocks = normalizeChapterUnlocks(data.chapterUnlocks);
        /* 重复 id 只在 cardMap 里静默后者覆盖前者，cardsAll 仍留两份——三选一/掉落池会重复出现、
           收集率分子分母口径漂移。至少当场喊出来，别让人查半天 */
        const warnDup = (arr, label) => {
            const seen = new Set(), dups = new Set();
            (arr || []).forEach((x) => { if (x && x.id) { if (seen.has(x.id)) dups.add(x.id); seen.add(x.id); } });
            if (dups.size) console.warn("[数据] 发现重复" + label + " id（后者覆盖前者）：" + [...dups].join("、"));
        };
        warnDup(data.cards, "卡牌");
        warnDup(data.enemies, "敌人");
        const lvls = data.levels.map((l) => l.lvl);
        if (new Set(lvls).size !== lvls.length) console.warn("[数据] 等级表存在重复 lvl 行");
        return data;
    }

    /* ---------- 流派判定（帮助/三选一/图鉴/按共鸣配卡共用口径）：按卡面字段自动归类，不写进 data.json。
       单一实现在 core 层——player.js 的按共鸣配卡/诊断也要用，ui.js 只留别名，避免两套口径漂移 ---------- */
    const SCHOOL_LABEL = {
        arts: "🔮 法术", pierce: "⚔️ 破防", truex: "💥 真伤", payoff: "🩸 集火负面",
        debuff: "🧪 上负面", guard: "🛡️ 铁壁", sustain: "❤️ 续航", perm: "🌟 永久",
        hand: "🃏 手牌", seal: "🔇 封技", atk: "🗡️ 直伤"
    };
    function cardSchool(c) {
        if (!c) return "atk";
        const j = JSON.stringify(c);
        /* 手牌/封技是「一回合打几张、对面能不能放大招」的结构轴，比伤害口径更需要被看见，排在最前 */
        if (c.draw || c.recover || c.banish || c.extraPlays || c.drawPerTurnAdd || c.refreshHand) return "hand";
        if (c.drainMpPercent || c.skillCdAdd) return "seal";
        if (c.damageType === "arts") return "arts";
        if (c.trueDamage) return "truex";
        if (c.ignoreDef || Number(c.ignoreDefPercent) > 0) return "pierce";
        if ((c.conditionalExtraDamage && c.conditionalExtraDamage.condition === "targetHasDebuff")
            || (c.conditional && c.conditional.targetHasStatusMultiplier)) return "payoff";
        if (c.applyStatusEnemy || c.proc || /defDown|resDown|dodgeDown|atkDown|critDown|"mark"|poison|burn|bleed|water|stun|charm|fear/i.test(j)) return "debuff";
        if (c.shield || c.shieldPercentOfMax || Number(c.damageReducePercent) > 0 || Number(c.reflect || c.reflectPercent) > 0 || c.taunt) return "guard";
        if (c.heal || c.healPercent || c.mpRecover || c.mpRecoverPercent || c.cleanse || c.cleanseAll || c.revive) return "sustain";
        if (c.applyPermanent || c.permanent) return "perm";
        return "atk";
    }

    const GameData = { normalizeData, normalizeLevels, normalizeCards, normalizeEnemies, normalizeChapterUnlocks, inferTargetType, cardSchool, SCHOOL_LABEL };
    root.GameData = GameData;
    if (typeof module !== "undefined" && module.exports) module.exports = GameData;
})(typeof globalThis !== "undefined" ? globalThis : window);
