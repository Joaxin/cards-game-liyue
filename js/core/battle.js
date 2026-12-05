/* =========================================================
 * battle.js — 战斗核心：伤害结算 / 出牌 / 回合流程 / 敌人AI / 战斗生命周期
 * （含本次修复：结局C可达、弃牌堆计数、反击即时结算、逃跑不判负、
 *   新增机制：敌人低血逃跑 + 复仇形态 + 公主王子败后大王高概率出现）
 * ========================================================= */
(function (root) {
    "use strict";
    const U = root.GameUtil;
    const C = root.GameConst;
    const { GameLog, GameFx } = { GameLog: root.GameLog.scoped("battle"), GameFx: root.GameFx };
    const GAME = root.GAME;
    /* 只活在闭包里的重开账：不开新存档键，也不随读档载荷进出。
       battleEnemies 只用来识别快照属于哪一场，防止测试/剧情直接换战场后误回滚旧账。 */
    let restartSnapshot = null;

    /* =========================================================
     * 属性 / 伤害结算
     * ========================================================= */
    function getEffective(actor) {
        const s = actor.statuses || {};
        let atk = Number(actor.atk || 0);
        let def = Number(actor.def || 0);
        let res = Number(actor.res || 0);
        let crit = Number(actor.crit || 0);
        let dodge = Number(actor.dodge || 0);
        if (s.fear) { const p = Number(s.fear.percent || 0.3); atk *= 1 - p; def *= 1 - p; }
        if (s.charm) { crit = 0; dodge = 0; }
        if (s.water) dodge = Math.max(0, dodge - 0.2);
        if (s.atkUp) atk *= 1 + Number(s.atkUp.percent || 0);
        if (s.atkUpFlat) atk += Number((s.atkUpFlat.flat || 0));
        if (s.atkDown) atk *= 1 - Number(s.atkDown.percent || 0);
        if (s.defUp) def *= 1 + Number(s.defUp.percent || 0);
        if (s.defDown) def *= 1 - Number(s.defDown.percent || 0);
        if (s.mresUp) res += Number(s.mresUp.points || 0);
        if (s.resDown) res -= Number(s.resDown.points || 0);
        if (s.critUp) crit += Number(s.critUp.percent || 0);
        if (s.critDown) crit -= Number(s.critDown.percent || 0);
        if (s.dodgeUp) dodge += Number(s.dodgeUp.percent || 0);
        if (s.dodgeDown) dodge -= Number(s.dodgeDown.percent || 0);
        /* 玩家暴击有整局硬上限（永久成长叠到 100% 以上，暴击就从概率退化成本金）；
           敌人不吃这条——高难章的压迫感正是靠它们的高暴击，压平了 Boss 就没牙了 */
        const critCap = actor === GAME.player ? (Number(root.CRIT_HARD_CAP) || 0.8) : 0.95;
        return { atk: Math.max(0, Math.round(atk)), def: Math.max(0, Math.round(def)), res: U.clamp(Math.round(res), 0, 95), crit: U.clamp(crit, 0, critCap), dodge: U.clamp(dodge, 0, 0.95) };
    }

    /* 📊 生涯统计：只加合法正数，读档清洗后字段一定存在，这里仍做惰性兜底 */
    function addStat(key, n) {
        if (!GAME.stats || !(n > 0)) return;
        GAME.stats[key] = Math.max(0, (Number(GAME.stats[key]) || 0) + Math.round(n));
    }

    /* ---------- 🎭 流派共鸣：所谓流派必须在结算里认账，否则卡面上的流派标签只是图鉴装饰。
       判据只有牌库构成这一件事（开战时按部署区算一次），所以既没有新增状态、也没有层数机：
       放大的永远是「这张卡本来产出的那个数」——伤害、治疗、护盾、回蓝、状态数值强度；
       回合数（dur）与触发概率一律不碰，那是状态机的时序，不是这张卡的量。 ---------- */
    const SCHOOL_TIERS = [[10, 1.25], [6, 1.10]];          // 从高到低：先命中高档
    /* 永久流不吃共鸣：那份加成由 PERM_BANDS 整局预算封顶，放大它等于绕开预算另开一条无限成长 */
    const SCHOOL_NO_SYNERGY = { perm: 1 };
    function countSchools(cards) {
        const out = {};
        const schoolOf = root.GameData && root.GameData.cardSchool;
        (cards || []).forEach((c) => {
            if (!c || !schoolOf) return;
            const s = schoolOf(c);
            out[s] = (out[s] || 0) + 1;
        });
        return out;
    }
    /* 一张卡的共鸣档位：{school, label, count, mul, locked, next}；next＝再塞几张够下一档（已满顶为 null） */
    function synergyForSchool(school, count) {
        const locked = !!SCHOOL_NO_SYNERGY[school];
        let mul = 1;
        if (!locked) SCHOOL_TIERS.forEach((t) => { if (mul === 1 && count >= t[0]) mul = t[1]; });
        const nextTier = locked ? null : SCHOOL_TIERS.slice().reverse().find((t) => count < t[0]);
        return {
            school,
            label: (root.GameData && root.GameData.SCHOOL_LABEL || {})[school] || school,
            count, mul: locked ? 1 : mul, locked,
            next: nextTier ? nextTier[0] - count : null
        };
    }
    function schoolSynergyOf(card) {
        const schoolOf = root.GameData && root.GameData.cardSchool;
        const s = schoolOf ? schoolOf(card) : "atk";
        return synergyForSchool(s, Number((GAME.schoolCounts || {})[s]) || 0);
    }
    /* 部署区的共鸣摘要：按张数从高到低排，UI 只负责画，阈值只有上面那一处 */
    function schoolSynergyList(cards) {
        const counts = countSchools(cards);
        return Object.keys(counts)
            .map((s) => synergyForSchool(s, counts[s]))
            .sort((a, b) => b.count - a.count);
    }
    /* 共鸣阈值的现取出口（升序去重）：画面与按钮话术要报「几张起算」只能调这里。
       SCHOOL_TIERS 本身不外传给 UI——rules.test.cjs 拿 ui.js 里出现 SCHOOL_TIERS 就当红，
       少这一个函数就等于少一份抄写。 */
    function synergyThresholds() {
        return [...new Set(SCHOOL_TIERS.map((t) => t[0]))].sort((a, b) => a - b);
    }
    /* 🎴 王认得你的牌（2026-10-24）：首领开场只按部署区里**成型的那一派**说一句。
       纯台词：不读伤害、不改数值、不进存档；不足最低共鸣档（现取 synergyThresholds()[0]）就不开口。
       「听他说完」那一场也不开口——他不还手，先逗一句会把那一段肃杀打断。 */
    const BOSS_DECK_QUIPS = {
        arts: "隔着老远放光？我这一身鳞甲最不怕的就是这个。",
        pierce: "专挑甲缝下手——你倒是做过功课。",
        truex: "不按规矩扣血，你也配叫勇士？",
        payoff: "先下药再动手，街口卖艺的都不这么干。",
        debuff: "毒、火、流血……你是来打架还是来腌我？",
        guard: "盾堆得比人还高，你是打算等我先累死？",
        sustain: "打不死就往回补——我耗得过你，你耗得过我？",
        hand: "牌比刀还多。你带的是兵器还是赌具？",
        seal: "封我的招？行，那咱们就比谁先没牌出。",
        atk: "一摞刀，没别的花样。痛快，我陪你砍。"
    };
    function bossDeckQuip(group) {
        if (!group || !group.length || GAME.hearRounds > 0) return null;
        const boss = group.find((e) => /_(prince|princess|king)$/.test(e.id || ""));
        if (!boss) return null;
        const need = synergyThresholds()[0] || 0;
        const top = (schoolSynergyList(GAME.deployedCards) || []).filter((r) => !r.locked && r.count >= need)[0];
        if (!top) return null;
        const quip = BOSS_DECK_QUIPS[top.school] || "这一手摆得倒整齐。";
        return `${boss.emoji || "👑"} ${boss.name || "首领"}扫了一眼你的牌：「${top.label}——${quip}」`;
    }
    /* 单点数值（治疗/护盾/回蓝这类卡面写死的量）按共鸣放大，取整口径与卡面一致 */
    function scaleBy(card, value) {
        const v = Number(value) || 0;
        const mul = schoolSynergyOf(card).mul;
        return mul === 1 ? Math.round(v) : Math.round(v * mul);
    }
    /* 状态数值强度：applyStatusBundle 把裸数字当作 percent（{poison: 0.08} 就是强度写法），
       所以缩放看的是「值是不是数」，不是键名；只有时序与身份字段例外（下面这张表） */
    const SCHOOL_SCALE_SKIP_KEYS = { dur: 1, duration: 1, chance: 1, permanent: 1, accumulate: 1, key: 1, count: 1 };
    function scaleStatusBundle(bundle, mul) {
        if (!bundle || mul === 1) return bundle;
        if (Array.isArray(bundle)) return bundle.map((it) => scaleStatusBundle(it, mul));
        if (typeof bundle !== "object") return bundle;
        const out = {};
        Object.keys(bundle).forEach((k) => {
            const v = bundle[k];
            if (typeof v === "number") out[k] = SCHOOL_SCALE_SKIP_KEYS[k] ? v : Math.round(v * mul * 1000) / 1000;
            else out[k] = (v && typeof v === "object") ? scaleStatusBundle(v, mul) : v;
        });
        return out;
    }

    /* 🗺 读图卡（👣 踏灰／🌑 暗处习眼／🕳️ 洞中回响）：地图上的事实在战斗里只有一份活数据——
       mapState 按界存烧痕与灯盏，lastBattleOpts 是这一仗的入场券。这里只读不写，一栏存档字段都不新增。
       非地图遭遇（mapEncounter 为 null）三个事实一律读成 0：卡面写的是「本界」，出了本界就没有本界。 */
    const chapterMapState = () => (GAME.mapState || {})[(GAME.mapEncounter && GAME.mapEncounter.zid) || GAME.chapterZodiac] || null;
    const burnedCells = () => { const ms = chapterMapState(); return ms && ms.burned ? ms.burned.length : 0; };
    /* 灯账要分「一盏没拾」与「没有本界可量」：前者是这张卡买的东西，后者不该白送满额增伤 */
    const lampsHeld = () => { const ms = chapterMapState(); return ms && ms.inv ? Number(ms.inv.lamp) || 0 : null; };
    const doorGuardFight = () => !!(GAME.lastBattleOpts && GAME.lastBattleOpts.doorGuard);
    const mapStacks = (per, count) => (Number(per) > 0 ? Math.floor((Number(count) || 0) / Number(per)) : 0);
    /* 两份读图增伤共用一把尺：每凑够 per 份事实叠 gain，cap 拉平——叠算的是「附加攻击力」，与 conditionalExtraDamage 同一条轴 */
    function mapStackPercent(card) {
        if (!card) return 0;
        let add = 0;
        if (card.ashPer) add += Math.min(Number(card.ashCapPercent) || 0, mapStacks(card.ashPer, burnedCells()) * (Number(card.ashGainPercent) || 0));
        const held = lampsHeld();
        if (card.darkPer && held !== null) add += Math.min(Number(card.darkCapPercent) || 0, mapStacks(card.darkPer, Math.max(0, (Number(card.darkUnder) || 0) - held)) * (Number(card.darkGainPercent) || 0));
        return add;
    }

    /* 🎴 认牌那一手的话皮：按这张牌自己归的那一派（GameData.cardSchool）换一句说法，
       与 BOSS_DECK_QUIPS 同一副键、同一个真源，只是说话的那位从守位者换成坡上观战的那一只。
       表里一个数都不写：它只改说法，牌名与倒下的那位由册子里那一笔现成带着。 */
    const BEAST_KILL_QUIPS = {
        hand: "牌换了一手又一手，坡上数着你出的张数。",
        seal: "先封了它的招再动手，坡上说这一手不厚道。",
        arts: "隔着老远放光，坡上只看见一亮，坡下就少一个。",
        truex: "不讲规矩的那一下，坡上的都往后缩了缩。",
        pierce: "专挑甲缝下手，坡上说你做过功课。",
        payoff: "先腌入味再动手，坡上闻得直皱眉。",
        debuff: "毒啊火啊流血啊，坡上问你是来打架还是来腌肉。",
        guard: "举着盾把它磨没了，坡上打了个长长的哈欠。",
        sustain: "一边补一边打，坡上说你比它耗得久。",
        perm: "那一下之后你自己也长了点东西，坡上没看清。",
        atk: "一刀接一刀砍到底，坡上说痛快。"
    };

    /* 🎴 观战的它（2026-10-26）：这一界你听过哪只界兽开口，开战那一刻它就坡上撂一句原话——
       纯台词：不读伤害、不改数值、不进存档，也**不参战**（界兽是环境音，不许进战斗账这条规矩不动）。
       一张脸在这一界只说一句，说过就闭嘴（运行时账 GAME._beastEchoDone，与 📜 那盏 _loreLampShown 同族、不落存档）；
       「听他说完」那一场照旧插不进话——肃杀段落里来一句闲话会把气氛打断（与 bossDeckQuip 同一条闸）；
       「本界」先认入场券上那个界（mapEncounter.zid），没有入场券就回落当前章——非地图那一仗照样有本界，
       只有那一界的册子还不存在（图压根没踏进去过）才一句不说。取谁：册子里第一张还没在战斗里开过口的脸；
       取哪句：按 BEAST_HEARD_SLOTS 的槽序取第一句原文（引路那句排在最前），这里不拼第二遍。

       🎴 它认得那张牌（2026-11-10）：原话之后还能多一笔——这一界的妖被哪张牌放倒过，它就认得那张牌。
       账是 GAME._beastKillCards（按界分、一张牌只记第一次放倒的那位），与 _beastEchoDone 同族：
       运行时、不落盘、刷新即散，所以「不进存档」这条承诺一个字没改，读档白名单里也没有它。
       写入只认牌自己打空的那一记（recordBeastKillCard），毒/灼烧/反伤/反击收的人头没有牌可认，召唤物不算妖。
       认过一张就划一笔（done 的 ":card:" 那一支），同一张牌不被每一张脸轮流念；
       本界的脸都说完了也照旧开得了口——否则这一笔只在头几仗活着，后面整章都认不出来。 */
    function beastBattleEcho() {
        if (GAME.hearRounds > 0) return null;
        const M = root.GameMapData;
        const ms = chapterMapState();
        if (!M || !ms || !ms.heardBeasts) return null;
        const book = M.sanitizeHeardBeasts(ms.heardBeasts);
        const slots = M.BEAST_HEARD_SLOTS || [];
        const zid = (GAME.mapEncounter && GAME.mapEncounter.zid) || GAME.chapterZodiac;
        const done = GAME._beastEchoDone || (GAME._beastEchoDone = {});
        const key = Object.keys(book).find((k) => !done[zid + ":" + k] && slots.some((s) => book[k][s]));
        const kills = (GAME._beastKillCards || {})[zid] || [];
        const rec = kills.find((r) => !done[zid + ":card:" + r.id]);
        const face = key || (rec ? Object.keys(book).find((k) => slots.some((s) => book[k][s])) : null);
        if (!face) return null;
        /* 册子里的键过得了清洗就必在物种表上（sanitizeHeardBeasts 那一把尺），这里不必再兜底 */
        const kind = M.BEAST_KINDS[face];
        if (rec) done[zid + ":card:" + rec.id] = 1;
        const tail = rec ? `它还认得你那张【${rec.name}】：${rec.foe}就是这么没的。${BEAST_KILL_QUIPS[rec.school]}` : "";
        if (!key) return `${kind.emoji} ${kind.label}又在坡上开口——${tail}它不参战，只是看得见你。`;
        const quote = slots.map((s) => book[face][s]).filter((t) => t)[0];
        done[zid + ":" + face] = 1;
        return `${kind.emoji} ${kind.label}在坡上看你打架，撂下一句：「${quote}」——它不参战，只是看得见你。${tail}`;
    }

    /* 物理结算的三个常数：减法防御的地板、闪避擦伤的均匀区间（0.05 + rand ×0.20 → 5%~25%，均值 15%）。
       calcDamage / estimateDamage / physicalHitExpectation 都读这一份：预估与结算不同源就会互相打脸。 */
    const DEF_FLOOR_RATE = 0.05, GRAZE_MIN = 0.05, GRAZE_SPAN = 0.20;

    function calcDamage(attacker, defender, mult = 1, opts = {}) {
        if (!attacker || !defender) return { final: 0, isCrit: false, dodged: false, comp: [] };
        const a = getEffective(attacker);
        const d = getEffective(defender);
        let raw = Number(opts.fixed || 0) + Math.round(a.atk * (Number(mult) || 0));
        if (opts.extraPower) raw += Math.round(a.atk * Number(opts.extraPower));
        raw = Math.round(raw * (Number(opts.multiplier) || 1) * (Number(opts.schoolMul) || 1));
        if (raw <= 0) return { final: 0, isCrit: false, dodged: false, comp: ["归零"] };
        const comp = [`基础 ${raw}`];
        if (Number(opts.schoolMul) > 1) comp.push(`🎭 流派共鸣${opts.schoolLabel ? `（${opts.schoolLabel}）` : ""} ×${opts.schoolMul}`);
        let isCrit = false;
        /* 每步在文案里带上「前 → 后」的实际伤害值，和预估面板同一口径 */
        let prev = raw;
        const step = (label, after) => { const s = `${label}（${Math.round(prev)}→${Math.max(0, Math.round(after))}）`; prev = after; return s; };
        if (!opts.noCrit && Math.random() < a.crit) {
            isCrit = true;
            const cm = 1.01 + Math.random() * 0.99;
            raw *= cm;
            comp.push(step(`暴击 ×${cm.toFixed(2)}`, raw));
        }
        let dodged = false;
        /* 方舟口径三分流：物理=减法+5%保底（可被闪避）；法术=法抗百分比减免（不吃防、不可闪避）；真伤=全无视 */
        const dtype = opts.trueDamage ? "true" : (opts.damageType === "arts" ? "arts" : "physical");
        /* 【规格对齐】身负负面状态的一方无法闪避 */
        const defenderDebuffed = root.hasNegativeStatus ? root.hasNegativeStatus(defender) : false;
        if (dtype === "physical" && !opts.noDodge && !defenderDebuffed && Math.random() < d.dodge) {
            dodged = true;
            const gm = GRAZE_MIN + Math.random() * GRAZE_SPAN;
            raw *= gm;
            comp.push(step(`闪避擦伤 ×${gm.toFixed(2)}`, raw));
        }
        if (dtype === "true") comp.push("真实伤害");
        else if (dtype === "arts") {
            const r = U.clamp(d.res, 0, 95) / 100;
            if (r > 0) { raw *= 1 - r; comp.push(step(`法术减免 ${Math.round(r * 100)}%（法抗${d.res}）`, raw)); }
            else comp.push("法术全额命中");
        }
        else if (opts.ignoreDef) comp.push("无视防御");
        else {
            let defEff = d.def;
            /* ignoreDefPercent 部分穿透：0.5 = 防御只挡一半 */
            if (Number(opts.ignoreDefPercent) > 0) defEff *= 1 - U.clamp(Number(opts.ignoreDefPercent), 0, 1);
            defEff = Math.round(defEff);
            if (defEff > 0) {
                const floored = raw - defEff < raw * DEF_FLOOR_RATE;
                raw = Math.max(raw * DEF_FLOOR_RATE, raw - defEff);
                comp.push(step(floored ? `防御 ${defEff} 削至5%保底` : `防御 ${defEff} 挡掉 ${defEff} 点`, raw));
            }
        }
        if (defender.statuses && defender.statuses.burn) { raw *= 1.5; comp.push(step("燃烧 ×1.5", raw)); }
        if (defender.statuses && defender.statuses.water) { raw *= 1.2; comp.push(step("水蚀 ×1.2", raw)); }
        if (defender.statuses && defender.statuses.mark) { const mp = 1 + Number(defender.statuses.mark.percent || 0.3); raw *= mp; comp.push(step(`标记 ×${mp.toFixed(1)}`, raw)); }
        if (defender.statuses && defender.statuses.damageReduce) { const rp = Number(defender.statuses.damageReduce.percent || 0); raw *= 1 - rp; comp.push(step(`减伤 -${Math.round(rp * 100)}%`, raw)); }
        if (defender.statuses && defender.statuses.invincible) { raw = 0; comp.push("无敌归零"); }
        if (attacker === GAME.player && isCrit) addStat("crits", 1);
        if (defender === GAME.player && dodged) addStat("dodges", 1);
        return { final: Math.max(0, Math.round(raw)), isCrit, dodged, comp };
    }

    /* 【口径统一】受伤放大/减伤状态链：燃烧 ×1.5 / 水蚀 ×1.2 / 标记 ×(1+percent) / 减伤 ×(1-percent)。
       与 calcDamage 94-97 逐项同序同默认值（那边的 invincible 归零不在这里——applyDamage 统一处理）。
       percentOfTargetHp 系卡先前绕过这条链，直接 applyDamage，预估承诺的账实际不结算 */
    function statusMultiplierOf(defender) {
        const st = (defender && defender.statuses) || {};
        let m = 1;
        if (st.burn) m *= 1.5;
        if (st.water) m *= 1.2;
        if (st.mark) m *= 1 + Number(st.mark.percent || 0.3);
        if (st.damageReduce) m *= 1 - (Number(st.damageReduce.percent) || 0);
        return m;
    }

    /* 物理一发的期望伤害：结算那条链是「攻击 ×共鸣 →（暴击）→ 闪避擦伤 → 减防与 5% 保底」，
       保底相对的是**擦伤之后**的值。所以不能走「先减防再乘一个系数」的捷径：高闪高防的目标一旦擦中就直接撞保底，
       捷径会把物理高估近两成（兔王 68 → 80）。这里按 GRAZE_MIN/GRAZE_SPAN 的均匀分布取 20 个等分中点复算，
       等价于对擦伤系数积分，用的就是上面那三个常数，不新造口径。
       暴击不含：它对物理与法术同乘，比较方向时用不上。 */
    function physicalHitExpectation(raw, def, dodge) {
        const base = Number(raw) || 0;
        if (base <= 0) return 0;
        const d = Math.max(0, Number(def) || 0);
        const mit = (x) => Math.max(x * DEF_FLOOR_RATE, x - d);
        const dv = U.clamp(Number(dodge) || 0, 0, 0.95);
        if (dv <= 0) return mit(base);
        const steps = 20;
        let sum = 0;
        for (let i = 0; i < steps; i++) sum += mit(base * (GRAZE_MIN + (i + 0.5) * GRAZE_SPAN / steps));
        return (1 - dv) * mit(base) + dv * (sum / steps);
    }

    /* 伤害预估（UI 展示用）：复刻 calcDamage / damageEnemyByCard 的逐步口径，输出明细行与期望值 */
    function estimateDamage(attacker, defender, card) {
        const a = getEffective(attacker);
        const d = getEffective(defender);
        const st = defender.statuses || {};
        const lines = [];
        /* 🎭 预估与结算同口径：共鸣档位取自开战那份牌库快照，卡为空（敌方攻击）时恒为 1 */
        const syn = card ? schoolSynergyOf(card) : { mul: 1, label: "流派共鸣" };
        const schoolMul = syn.mul;
        if (defender && defender._chapterScale > 1) lines.push(`章节加成 ×${defender._chapterScale.toFixed(2)}：敌方生命/攻击按出身章节缩放`);
        let trueDamage = false, hitsLabel = null;
        const debuffed = root.hasNegativeStatus ? root.hasNegativeStatus(defender) : false;
        let fixedAmountPath = false; /* percentOfTargetHp 系：执行不掷暴击/闪避，预估也不得展示 */
        let base;
        if (card && card.percentOfTargetCurrentHp) {
            base = Math.round(defender.hp * Number(card.percentOfTargetCurrentHp) * schoolMul);
            lines.push(`敌方当前HP ${defender.hp} × ${Math.round(Number(card.percentOfTargetCurrentHp) * 100)}%${schoolMul > 1 ? ` × 流派共鸣 ${schoolMul}` : ""} = ${base}`);
            if (card.convertToHealPercent) lines.push(`其中 ${Math.round(Number(card.convertToHealPercent) * 100)}% 吸取为自己生命`);
            trueDamage = !!card.trueDamage;
            fixedAmountPath = true;
        } else if (card && card.percentOfTargetMaxHp) {
            base = Math.round(defender.hpMax * Number(card.percentOfTargetMaxHp) * schoolMul);
            lines.push(`敌方最大HP ${defender.hpMax} × ${Math.round(Number(card.percentOfTargetMaxHp) * 100)}%${schoolMul > 1 ? ` × 流派共鸣 ${schoolMul}` : ""} = ${base}`);
            trueDamage = !!card.trueDamage;
            fixedAmountPath = true;
        } else {
            let power = null, fixed = 0, extraPower = 0, multiplier = 1;
            if (card) {
                if (card.extraDamagePercent !== undefined) power = Number(card.extraDamagePercent) || 0;
                if (card.percent !== undefined) power = Number(card.percent) / 100;
                if (card.damage !== undefined && (power === null || card.extraDamagePercent !== undefined)) fixed = Number(card.damage) || 0;
                if (card.conditionalExtraDamage && card.conditionalExtraDamage.condition === "targetHasDebuff" && debuffed) extraPower = Number(card.conditionalExtraDamage.percent || 0);
                if (card.conditional && card.conditional.targetHasStatusMultiplier && debuffed) multiplier *= Number(card.conditional.targetHasStatusMultiplier) || 1;
                extraPower += mapStackPercent(card);   /* 🗺 与 damageEnemyByCard 同一行读图账：预估漏算就是打脸 */
                /* 【修复】预估漏算 bonusIfSingle（白6突刺预览 20 实打 40）：悬浮目标且场上仅此一个活敌时成立 */
                const aliveCount = (GAME.enemies || []).filter((e) => e && e.hp > 0).length;
                var singleBonus = (card.bonusIfSingle && aliveCount === 1) ? Number(card.bonusIfSingle) || 0 : 0;
                if (singleBonus) fixed += singleBonus;
                if (card.hits) hitsLabel = String(card.hits);
                else if (Array.isArray(card.hitsRandom) && card.hitsRandom.length === 2) hitsLabel = `${card.hitsRandom[0]}~${card.hitsRandom[1]}`;
                trueDamage = !!card.trueDamage;
            }
            if (power === null && fixed === 0) power = 1;
            const parts = [];
            if (power > 0) parts.push(`攻击 ${a.atk} × ${Math.round(power * 100)}%`);
            if (fixed > 0) parts.push(`固定 ${fixed}`);
            if (singleBonus) parts.push(`单体加成 +${singleBonus}（场上仅此一个敌人）`);
            base = fixed + Math.round(a.atk * (power || 0));
            if (extraPower > 0) { base += Math.round(a.atk * extraPower); parts.push(`条件增伤 × ${Math.round(extraPower * 100)}%`); }
            lines.push(`伤害基数：${parts.join(" + ")} = ${base}`);
            if (multiplier !== 1 || schoolMul > 1) {
                const b0 = base;
                base = Math.round(b0 * multiplier * schoolMul);   /* 与 calcDamage 同一次取整：两个因子合并乘 */
                const why = [];
                if (multiplier !== 1) why.push(`条件倍率 ×${multiplier}`);
                if (schoolMul > 1) why.push(`🎭 流派共鸣（${syn.label}）×${schoolMul}`);
                lines.push(`${why.join("，")}：${b0} → ${base}`);
            }
            const rawPre = base;                     /* 减免前原值，暴击须先乘在它上面再走减免（与 calcDamage 同序） */
            let mitKind = "none", mitParam = 0;      /* none|arts|sub，供暴击区间复刻结算链 */
            const arts = !trueDamage && !!(card && card.damageType === "arts");
            if (arts) {
                const r = U.clamp(d.res, 0, 95);
                const before = base;
                base = Math.round(base * (1 - r / 100));
                mitKind = "arts"; mitParam = r;
                lines.push(r > 0 ? `法术伤害：法抗 ${r}% 减免（不吃防御、无法闪避），${before} → ${base}` : `法术伤害：敌方无法抗，全额 ${base}（不吃防御、无法闪避）`);
            } else if (trueDamage) {
                lines.push("真实伤害：无视防御、法抗、闪避与护盾（状态增伤/减伤仍生效）");
            } else if (card && card.ignoreDef) {
                lines.push(`无视防御（敌方防 ${d.def} 失效）`);
            } else {
                let defEff = d.def;
                const igp = card ? U.clamp(Number(card.ignoreDefPercent) || 0, 0, 1) : 0;
                if (igp > 0) defEff = Math.round(defEff * (1 - igp));
                if (defEff > 0) {
                    const before = base;
                    base = Math.max(Math.round(base * DEF_FLOOR_RATE), base - defEff);
                    mitKind = "sub"; mitParam = defEff;
                    const floored = before - defEff < before * DEF_FLOOR_RATE;
                    lines.push(`敌方防御 ${defEff}：${floored ? "削至 5% 保底" : `挡掉 ${defEff} 点`}${igp > 0 ? `（含穿透 ${Math.round(igp * 100)}%）` : ""}，${before} → ${base}`);
                } else if (d.def > 0 && igp > 0) {
                    lines.push(`防御穿透 ${Math.round(igp * 100)}% 后敌方防御 ${d.def} → 0，全额 ${base}`);
                }
            }
            var __crit = function (cm) {                /* 与 calcDamage 完全同序：raw×cm → 减免 → 状态系数 → 取整 */
                let x = rawPre * cm;
                if (mitKind === "arts") x *= 1 - mitParam / 100;
                else if (mitKind === "sub") x = Math.max(x * DEF_FLOOR_RATE, x - mitParam);
                /* 真伤只穿透「防御/法抗/闪避/护盾」四件事；目标身上的受伤放大与减伤依然生效（与 calcDamage 同口径） */
                if (st.burn) x *= 1.5;
                if (st.water) x *= 1.2;
                if (st.mark) x *= 1 + Number(st.mark.percent || 0.3);
                if (st.damageReduce) x *= 1 - Number(st.damageReduce.percent || 0);
                if (st.invincible) x = 0;
                return Math.max(0, Math.round(x));
            };
        }
        if (st.burn) { const b0 = base; base = Math.round(base * 1.5); lines.push(`目标燃烧：${b0} × 1.5 = ${base}（+${base - b0}）`); }
        if (st.water) { const b0 = base; base = Math.round(base * 1.2); lines.push(`目标水蚀：${b0} × 1.2 = ${base}（+${base - b0}）`); }
        if (st.mark) { const b0 = base; const mp = Number(st.mark.percent || 0.3); base = Math.round(base * (1 + mp)); lines.push(`目标被标记：${b0} × ${(1 + mp).toFixed(1)} = ${base}（+${base - b0}）`); }
        if (st.damageReduce) { const b0 = base; const rp = Number(st.damageReduce.percent || 0); base = Math.round(base * (1 - rp)); lines.push(`目标减伤 ${Math.round(rp * 100)}%：${b0} → ${base}（-${b0 - base}）`); }
        if (st.invincible) { base = 0; lines.push("目标无敌：伤害归 0"); }
        if (!trueDamage && st.shield && st.shield.value > 0) lines.push(`敌方护盾 ${st.shield.value} 将优先吸收`);
        const artsDmg = !!(card && card.damageType === "arts");
        /* percentOfTargetHp 系直接 applyDamage：不掷暴击也不掷闪避，预估不得展示假区间 */
        const dodgeChance = (fixedAmountPath || trueDamage || debuffed || artsDmg || (card && card.noDodge)) ? 0 : d.dodge;
        return {
            lines, base, hitsLabel, dodgeChance,
            critChance: fixedAmountPath ? 0 : a.crit,
            critLow: fixedAmountPath ? base : ((typeof __crit === "function") ? __crit(1.01) : Math.round(base * 1.01)),
            critHigh: fixedAmountPath ? base : ((typeof __crit === "function") ? __crit(2.00) : Math.round(base * (1.01 + 0.99)))
        };
    }

    /* 这一刀落了但没伤（被防御/减伤压到 0）：日志已经写了"造成 0 点伤害"，画面不该什么都没有。
       只有真有人挥了一刀才演（source 为空的续结算不演挡下）。 */
    function bluntFeedback(target, source) {
        if (!source) return;
        GameFx.float("挡下", "text-info", target);
        GameFx.fx("blocked", target);
    }

    function applyDamage(target, amount, source = null, opts = {}) {
        if (!target || target.hp <= 0) return { actual: 0, shieldAbsorbed: 0 };
        /* 无敌那道金环先于「挡下」：结算链里无敌已经把伤害归零了（calcDamage 的"无敌归零"），
           再报一句泛泛的"挡下"是把更具体的那条反馈换成更模糊的 */
        if (target.statuses && target.statuses.invincible) {
            GameLog.push(`${target === GAME.player ? "你" : target.name} 处于无敌状态，免疫伤害`, "success");
            GameFx.fx("invincible", target);
            return { actual: 0, shieldAbsorbed: 0 };
        }
        if (amount <= 0) { bluntFeedback(target, source); return { actual: 0, shieldAbsorbed: 0 }; }
        let dmg = Math.round(amount);
        let shieldAbsorbed = 0;
        const shield = target.statuses && target.statuses.shield;
        if (shield && shield.value > 0 && !opts.trueDamage) {
            shieldAbsorbed = Math.min(shield.value, dmg);
            shield.value -= shieldAbsorbed;
            dmg -= shieldAbsorbed;
            GameLog.push(`${target === GAME.player ? "你的" : target.name + "的"}护盾吸收了 ${shieldAbsorbed} 点伤害`, "info");
            GameFx.float(`🛡${shieldAbsorbed}`, "text-info", target);
            GameFx.fx("shield", target);
            if (shield.value <= 0) {
                delete target.statuses.shield;
                GameLog.push(`${target === GAME.player ? "你的" : target.name + "的"}护盾被打破`, "warning");
                GameFx.float("🛡碎", "text-warning", target);
                GameFx.fx("shieldBreak", target);
            }
        }
        /* 反伤的计价基数：只算真正落到生命上的那一截。
           护盾吃掉的不算（否则我开盾打它，盾在挡刀我自己还在掉血），
           下面流血额外加的那截也不算（那是伤口的账，不是这一刀打出去的分量）。 */
        const landed = Math.max(0, dmg);
        if (!opts.noBleed && !opts.trueDamage && target.statuses && target.statuses.bleed) {
            const bleedDamage = Math.max(1, Math.round((target.hpMax || 1) * (target.statuses.bleed.percent || 0.05)));
            dmg += bleedDamage;
            GameLog.push(`${target === GAME.player ? "你" : target.name} 因流血额外损失 ${bleedDamage} 点生命`, "danger");
        }
        const actual = Math.min(target.hp, Math.max(0, Math.round(dmg)));
        target.hp = U.clamp(target.hp - actual, 0, target.hpMax || target.maxHp || actual);
        /* 🎴 认牌：只有牌自己打空的那一记才留名（opts.card 只由出牌那条链传进来）。
           离场结算在后面的清扫里才跑，所以先把这张牌压在它身上，毒/灼烧/反伤/反击收的人头没有这一笔。 */
        if (opts.card && target.hp <= 0) target._killCard = opts.card;
        if (target === GAME.player) addStat("dmgTaken", actual);
        else if (GAME.enemies && GAME.enemies.indexOf(target) !== -1) addStat("dmgDealt", actual);
        /* 落到血上 0 点就不演"挨了一下"：盾全额吃下时上面已经报过 🛡N + 护盾环，
           再飘一个红色 -0 并闪红震屏，读起来是"被打中了"，而真实意思是"没打中"。 */
        if (actual > 0) {
            GameFx.float(`-${actual}`, target === GAME.player ? "text-danger" : "text-warning", target);
            GameFx.fx("hit", target);
        } else if (!shieldAbsorbed) {
            bluntFeedback(target, source);   /* 取整取到 0 的那些档：盾没参与，就该报"挡下"而不是沉默 */
        }
        /* 打断只看「这一记真落下去的伤害」：护盾吃掉的与流血追账都不算（landed 是护盾后、流血前那一截）。
           cardHit 只由玩家出牌的伤害传进来，多段卡每段各走一次本函数，所以合计过线不会触发 */
        if (opts.cardHit && target !== GAME.player && target.hp > 0) tryInterruptEnemy(target, landed);
        if (source && !opts.noReflect && target.statuses && target.statuses.reflect && target.statuses.reflect.percent) {
            const reflectDamage = Math.round(landed * Number(target.statuses.reflect.percent));
            if (reflectDamage > 0) {
                GameLog.push(`${target === GAME.player ? "你" : target.name} 反弹了 ${reflectDamage} 点伤害`, "warning");
                applyDamage(source, reflectDamage, target, { noReflect: true, noCounter: true });
            }
        }
        if (source && !opts.noCounter && target.statuses && target.statuses.counter) {
            const counter = target.statuses.counter;
            const chance = Number(counter.chance || 0.2);
            if (Math.random() < chance) {
                const counterDamage = Math.round(getEffective(target).atk * Number(counter.damagePercentOfAtk || 0.2));
                if (counterDamage > 0) {
                    GameLog.push(`${target === GAME.player ? "你" : target.name} 发动反击！`, "warning");
                    applyDamage(source, counterDamage, target, { noCounter: true });
                }
            }
        }
        GameFx.dirty("player"); GameFx.dirty("enemies");
        return { actual, shieldAbsorbed };
    }

    function healActor(target, amount) {
        if (!target || target.hp <= 0) return 0;
        const before = target.hp;
        target.hp = U.clamp(target.hp + Math.round(amount), 0, target.hpMax || target.maxHp || target.hp);
        const healed = target.hp - before;
        if (healed > 0) {
            GameFx.float(`+${healed}`, "text-success", target);
            GameFx.fx("heal", target);
        }
        GameFx.dirty("player"); GameFx.dirty("enemies");
        return healed;
    }
    function recoverMp(target, amount) {
        if (!target || target.mp === undefined) return 0;
        const before = target.mp;
        target.mp = U.clamp(target.mp + Math.round(amount), 0, target.mpMax || target.mp || 0);
        const recovered = target.mp - before;
        if (recovered > 0) GameFx.float(`+${recovered} MP`, "text-info", target);
        GameFx.dirty("player");
        return recovered;
    }

    /* =========================================================
     * 牌库 / 抽牌
     * ========================================================= */
    function prepareBattleDeck() {
        const minRequired = minDeckSizeRequired();
        if (GAME.deployedCards.length < minRequired) {
            /* 解锁新卡后最低要求上升时，自动补足部署区，避免软锁 */
            autoFillDeployed(minRequired);
            if (GAME.deployedCards.length >= minRequired) {
                /* 这一句必须弹出来：游戏在玩家没动手时重排了部署区，动画或滚屏中途只看日志会漏掉（裁定：自动补足不是战斗过程事件，是替玩家动的牌库） */
                GameLog.push(`部署区不足，已自动补充至 ${GAME.deployedCards.length} 张`, "warning", { toast: true });
            }
        }
        if (GAME.deployedCards.length < minRequired) {
            GameLog.push(`卡牌不足：部署区至少需要 ${minRequired} 张，当前只有 ${GAME.deployedCards.length} 张。请先在卡牌管理中部署卡牌。`, "warning", { toast: true });
            return false;
        }
        /* 🎭 流派共鸣的账在这里算一次：整场战斗读同一份牌库快照 */
        GAME.schoolCounts = countSchools(GAME.deployedCards);
        GAME.battleDeck = GAME.deployedCards.map((c) => c.id);
        U.shuffle(GAME.battleDeck);
        GAME.discardPile = [];
        GameFx.dirty("deck");
        /* 📋 配卡诊断：说得出引擎依据才开口，一次最多一条（空部署区由上面的自动补足负责） */
        if (root.GamePlayer && root.GamePlayer.deckDiagnosis) {
            const tip = root.GamePlayer.deckDiagnosis();
            if (tip) GameLog.push("📋 配卡诊断：" + tip, "warning");
        }
        return true;
    }
    const isBanished = (id) => !!id && (GAME.banishedCards || []).indexOf(id) !== -1;
    function drawN(n) {
        const canDraw = Math.min(n, GAME.handMax - GAME.hand.length);
        if (canDraw <= 0) return [];
        if (!GAME.battleDeck.length && GAME.discardPile.length) {
            GAME.battleDeck = U.shuffle(GAME.discardPile.filter((id) => !isBanished(id)));
            GAME.discardPile = [];
            GameLog.push("弃牌堆已洗回牌库", "info");
        }
        if (!GAME.battleDeck.length) {
            GAME.battleDeck = GAME.deployedCards.map((c) => c.id).filter((id) => !isBanished(id));
            U.shuffle(GAME.battleDeck);
            GAME.discardPile = [];
            GameLog.push("牌库已重置", "info");
        }
        const drawn = [];
        for (let i = 0; i < canDraw; i++) {
            if (!GAME.battleDeck.length) break;
            const id = GAME.battleDeck.pop();
            const card = GAME.cardMap[id];
            if (card) drawn.push(U.deepClone(card));
        }
        GameFx.dirty("deck");
        return drawn;
    }
    function drawCardsToHand(n) {
        const drawn = drawN(n);
        if (drawn.length) {
            GAME.hand = GAME.hand.concat(drawn);
            GameLog.push(`你抽了 ${drawn.length} 张牌`, "info");
        }
        GameFx.dirty("hand"); GameFx.dirty("deck");
        return drawn.length;
    }

    /* 回炉：捞回弃得最早的那张牌。必须跳过刚打出的这张自己，否则 2 费的回炉能无限捞回自身 */
    function recoverFromDiscard(n, exceptId) {
        GAME.discardPile = (GAME.discardPile || []).filter((id) => !isBanished(id));
        let got = 0;
        /* 【修复】只跳过「刚打出的这一份」（useSelectedCard 刚把它推到弃牌堆顶，即该 id 的最后一份），
           不再按 id 连坐其他同名副本——重复卡组里回炉重炼常常捞到 0 张 */
        const lastSelf = exceptId ? GAME.discardPile.lastIndexOf(exceptId) : -1;
        while (got < n && GAME.hand.length < GAME.handMax) {
            const idx = GAME.discardPile.findIndex((id, i) => id && i !== lastSelf);
            if (idx === -1) break;
            const card = GAME.cardMap[GAME.discardPile.splice(idx, 1)[0]];
            if (!card) continue;
            GAME.hand.push(U.deepClone(card));
            got++;
        }
        const why = got ? `你从弃牌堆捞回了 ${got} 张牌`
            : (GAME.hand.length >= GAME.handMax ? "手牌已满，弃牌堆里的牌回不来" : "弃牌堆里什么都没捞回来");
        GameLog.push(why, got ? "success" : "info");
        GameFx.dirty("hand"); GameFx.dirty("deck");
        return got;
    }
    /* 封牌换抽：拿牌库/弃牌堆里的一张牌换抽牌经济。不动手牌，免得选中标记与索引错位 */
    function banishFromDeck(n) {
        const pool = [];
        (GAME.battleDeck || []).forEach((id) => { if (!isBanished(id)) pool.push({ id, from: GAME.battleDeck }); });
        (GAME.discardPile || []).forEach((id) => { if (!isBanished(id)) pool.push({ id, from: GAME.discardPile }); });
        let done = 0;
        while (done < n && pool.length) {
            const pick = pool.splice(U.randInt(0, pool.length - 1), 1)[0];
            const idx = pick.from.indexOf(pick.id);
            if (idx === -1) continue;
            pick.from.splice(idx, 1);
            (GAME.banishedCards = GAME.banishedCards || []).push(pick.id);
            const card = GAME.cardMap[pick.id];
            GameLog.push(`【${card ? card.name : pick.id}】被封进了牌底，本场再也抽不到它`, "warning");
            done++;
        }
        if (!done) GameLog.push("牌库里已无可封印的牌", "info");
        /* 🈹 封牌换力（候选 7）：只认主动封牌这一条入口；敌人偷牌与一次性自封不走这里。
           按真正封掉的张数记账（池子空了 done=0），本周目攻击 +1/张，上限由 player.js 的
           SEAL_ATK_CAP 说话，读档伪造的值也会被 save.js 夹回同一档。 */
        if (done > 0 && GAME.player) {
            const cap = Number(root.SEAL_ATK_CAP) || 10;
            const before = Math.min(cap, Math.max(0, Math.floor(Number(GAME.player.sealAtk) || 0)));
            const after = Math.min(cap, before + done);
            if (after > before) {
                GAME.player.sealAtk = after;
                if (root.recalcPlayerStats) root.recalcPlayerStats();
                GameLog.push(`🈹 封牌换力：本周目攻击 +${after - before}（${after}/${cap}）`, "purple");
            } else {
                GameLog.push(`🈹 封牌加成已到顶（${cap}/${cap}），这一封只换抽牌`, "info");
            }
        }
        GameFx.dirty("deck");
        return done;
    }
    /* 凝神：只改这一个手牌对象的费用与下一玩家回合的抽牌预算，不改抽牌器与卡面价签。 */
    function isFocusCard(card) {
        return !!card && GAME.focusCard === card && GAME.hand.indexOf(card) >= 0;
    }
    function isFocusLocked(card) {
        return isFocusCard(card) && GAME.turn === GAME.focusMarkedTurn;
    }
    function focusedCardCost(card) {
        const cost = Math.max(0, Number(card && card.mpCost) || 0);
        return isFocusCard(card) && GAME.turn === GAME.focusMarkedTurn + 1 ? Math.max(0, cost - 1) : cost;
    }
    function clearFocus(reason) {
        const card = GAME.focusCard;
        if (!card && !GAME.focusMarkedTurn && !GAME.focusDrawPenalty) return false;
        GAME.focusCard = null;
        GAME.focusMarkedTurn = 0;
        GAME.focusDrawPenalty = 0;
        if (card && reason === "cancel") GameLog.push(`你收回了【${card.name}】的凝神`, "info");
        else if (card && reason === "played") GameLog.push(`凝神生效：【${card.name}】少费 1`, "success");
        else if (card && reason === "expired") GameLog.push(`【${card.name}】的凝神到期了`, "info");
        else if (card && reason === "stolen") GameLog.push(`【${card.name}】被偷走，凝神一并失效`, "danger");
        else if (card && reason === "lost") GameLog.push(`【${card.name}】离手，凝神失效`, "info");
        GameFx.dirty("hand");
        return true;
    }
    function reconcileFocus() {
        if (GAME.focusCard && GAME.hand.indexOf(GAME.focusCard) < 0) return clearFocus("lost");
        if (GAME.focusCard && GAME.turn > GAME.focusMarkedTurn + 1) return clearFocus("expired");
        if (!GAME.focusCard && (GAME.focusMarkedTurn || GAME.focusDrawPenalty)) clearFocus("");
        return false;
    }
    function canFocusCard(card) {
        if (!GAME.battleActive || GAME.phase !== "player" || GAME.busy) return { can: false, reason: "当前无法凝神" };
        if (!card || GAME.hand.indexOf(card) < 0) return { can: false, reason: "这张牌不在手里" };
        reconcileFocus();
        if (GAME.focusUsedThisTurn) return { can: false, reason: "本回合已经凝神过" };
        if (GAME.focusCard) return { can: false, reason: "已有凝神中的牌" };
        if ((Number(card.mpCost) || 0) <= 0) return { can: false, reason: "0 费牌不能凝神" };
        if (GAME.hand.length >= GAME.handMax) return { can: false, reason: "手牌已满，凝神的代价落空" };
        return { can: true, reason: "" };
    }
    function hasFocusableCard() {
        return GAME.hand.some((card) => canFocusCard(card).can);
    }
    function toggleFocus(card) {
        if (isFocusCard(card) && GAME.turn === GAME.focusMarkedTurn) {
            clearFocus("cancel");
            return true;
        }
        if (isFocusCard(card)) {
            GameLog.push("凝神已生效，不能取消", "warning", { toast: true });
            return false;
        }
        const eligibility = canFocusCard(card);
        if (!eligibility.can) {
            GameLog.push(eligibility.reason, "warning", { toast: true });
            return false;
        }
        GAME.focusCard = card;
        GAME.focusMarkedTurn = GAME.turn;
        GAME.focusDrawPenalty = 1;
        GAME.focusUsedThisTurn = true;
        if (GAME.selectedCardIndex === GAME.hand.indexOf(card)) GAME.selectedCardIndex = null;
        GameLog.push(`你凝神于【${card.name}】：本回合先不用，下回合少摸 1 张，这张牌少费 1`, "info");
        GameFx.dirty("hand");
        return true;
    }

    /* 一次性卡：打出后连同名副本一起封进牌底。封的是 id，所以牌库、弃牌堆、手牌三处一起清，
       否则「本场战斗只生效一次」在带重复卡组的部署区里当场破功 */
    function exhaustCard(card) {
        if (!card || !card.id) return;
        const banished = (GAME.banishedCards = GAME.banishedCards || []);
        if (banished.indexOf(card.id) === -1) banished.push(card.id);
        GAME.battleDeck = (GAME.battleDeck || []).filter((id) => id !== card.id);
        GAME.discardPile = (GAME.discardPile || []).filter((id) => id !== card.id);
        GAME.hand = (GAME.hand || []).filter((c) => !c || c.id !== card.id);
        if (GAME.focusCard && GAME.focusCard.id === card.id) clearFocus("lost");
        GameLog.push(`【${card.name}】封入牌底，本场战斗不再出现`, "info");
        GameFx.dirty("hand"); GameFx.dirty("deck");
    }
    /* 换手：旧手牌先离手、再抽，最后才进弃牌堆。顺序反了的话，牌库见底时会把刚弃的牌
       洗回来当场重抽——换了一圈还是同一手牌。drawN 按「手牌数 ≤ 上限」算可抽张数，
       先把手上腾空，第一抽就能按足额摸；牌库只剩半截时再续抽（见下）。
       exceptId 暂扣刚打出的这张：它已在弃牌堆里，若不暂扣，牌库见底时会把自己洗回来占掉一个抽牌位 */
    function refreshHand(mode, shuffleDiscardFirst, exceptId) {
        const oldHand = GAME.hand.slice();
        if (GAME.focusCard) clearFocus("lost");
        const selfAt = exceptId ? (GAME.discardPile || []).lastIndexOf(exceptId) : -1;
        const selfId = selfAt >= 0 ? GAME.discardPile.splice(selfAt, 1)[0] : null;
        if (shuffleDiscardFirst) {
            const recycled = (GAME.discardPile || []).filter((id) => !isBanished(id));
            GAME.discardPile = [];
            GAME.battleDeck = U.shuffle((GAME.battleDeck || []).concat(recycled));
            if (recycled.length) GameLog.push(`弃牌堆的 ${recycled.length} 张牌洗回了牌库`, "info");
        }
        const want = mode === "full" ? GAME.handMax : oldHand.length;
        GAME.hand = [];
        /* drawN 只在「入口时牌库为空」才洗弃牌堆；牌库只够抽一半时会原地停下。
           换手的卡面承诺是等量/抽满，所以这里续抽到够数或两堆都空为止 */
        const drawn = [];
        while (drawn.length < want) {
            const chunk = drawN(want - drawn.length);
            if (!chunk.length) break;
            drawn.push(...chunk);
            GAME.hand = drawn;
        }
        GAME.hand = drawn;
        oldHand.forEach((c) => { if (c && c.id) GAME.discardPile.push(c.id); });
        if (selfId) GAME.discardPile.push(selfId);
        if (oldHand.length || drawn.length) GameLog.push(`你弃掉 ${oldHand.length} 张手牌，抽回 ${drawn.length} 张牌`, "success");
        else GameLog.push("手牌已经空了，没有可翻的牌", "info");
        GameFx.dirty("hand"); GameFx.dirty("deck");
    }

    /* 出牌数与每回合抽牌量的临时加成：只在当前战斗内有效，随回合/场次各自归零 */
    function playLimit() { return GAME.playCardsLimit + (GAME.extraPlaysThisTurn || 0); }
    function addExtraPlays(n) { GAME.extraPlaysThisTurn = (GAME.extraPlaysThisTurn || 0) + n; }
    function addDrawPerTurn(n) { GAME.drawBonusPerTurn = (GAME.drawBonusPerTurn || 0) + n; }

    /* 反大招流：抽干敌人蓝条 / 拖延它的技能冷却。两者都只碰已有的计数器，不动伤害公式 */
    function drainEnemyMp(enemy, fraction) {
        if (!enemy || !(enemy.mpMax > 0) || !(enemy.mp > 0)) return 0;
        const amount = Math.floor(enemy.mp * U.clamp(Number(fraction) || 0, 0, 1));
        if (amount <= 0) return 0;
        enemy.mp -= amount;
        GameLog.push(`${enemy.name} 的灵力被你抽走 ${amount} 点`, "success");
        return amount;
    }
    function addEnemySkillCd(enemy, turns) {
        if (!enemy || !Array.isArray(enemy._skillCd)) return 0;
        let delayed = 0;
        for (let k = 0; k < enemy._skillCd.length; k++) {
            if (!(enemy.skills || [])[k]) continue;
            enemy._skillCd[k] = Math.max(0, (Number(enemy._skillCd[k]) || 0) + turns);
            delayed++;
        }
        if (delayed) GameLog.push(`${enemy.name} 的法术被强行压回，冷却延长 ${turns} 回合`, "success");
        return delayed;
    }

    /* 偷牌：手牌优先（与图鉴文案一致），其次牌库、弃牌堆；被偷的卡整场禁用 */
    function stealCardFromPlayer(enemy) {
        const banished = (GAME.banishedCards = GAME.banishedCards || []);
        let name = null;
        if (GAME.hand.length) {
            const idx = U.randInt(0, GAME.hand.length - 1);
            const card = GAME.hand.splice(idx, 1)[0];
            if (GAME.focusCard === card) clearFocus("stolen");
            name = card.name;
            if (card.id) banished.push(card.id);
            if (GAME.selectedCardIndex !== null) {
                if (GAME.selectedCardIndex === idx) GAME.selectedCardIndex = null;
                else if (GAME.selectedCardIndex > idx) GAME.selectedCardIndex--;
            }
        } else {
            const pool = GAME.battleDeck.length ? GAME.battleDeck : GAME.discardPile;
            if (!pool.length) {
                GameLog.push(`${enemy.name} 摸了一把，什么也没偷到`, "info");
                return;
            }
            const picked = pool.splice(U.randInt(0, pool.length - 1), 1)[0];
            if (picked) banished.push(picked);
            const card = GAME.cardMap[picked];
            name = card ? card.name : "一张底牌";
        }
        GameLog.push(`${enemy.name} 的戏法得手：【${name}】被偷走，本场战斗再也用不上了`, "danger");
        GameFx.dirty("hand"); GameFx.dirty("deck");
    }

    /* =========================================================
     * 玩家出牌
     * ========================================================= */
    function isAttackCard(card) {
        if (!card) return false;
        if (card.type === "attack") return true;
        return card.type === "skill" && card.targetType !== "self" && (card.percent !== undefined || card.damage !== undefined || card.extraDamagePercent !== undefined);
    }
    function getAliveEnemies() { return GAME.enemies.filter((e) => e && e.hp > 0); }

    /* UI 与执行层共用的出牌前置账。UI 逐卡传 card；执行层不传，表示检查当前选中的手牌。
       这里只回答“能不能出”，不扣蓝、不弃牌、不推进回合。 */
    function cardPlayability(card) {
        if (GAME.phase !== "player" || GAME.busy) return { playable: false, reason: "当前无法出牌" };
        reconcileFocus();
        if (card === undefined || card === null) {
            if (GAME.selectedCardIndex === null || GAME.selectedCardIndex === undefined) return { playable: false, reason: "请先选择一张手牌" };
            card = GAME.hand[GAME.selectedCardIndex];
            if (!card) return { playable: false, reason: "所选手牌不存在" };
        }
        if (isFocusLocked(card)) return { playable: false, reason: "凝神中，本回合不能打出" };
        if (GAME.playedThisTurn >= playLimit()) return { playable: false, reason: "本回合出牌次数已用完" };
        /* 眩晕/魅惑都只允许防御卡；两种状态同时存在时优先说明眩晕。 */
        if (GAME.player.statuses && (GAME.player.statuses.stun || GAME.player.statuses.charm)) {
            if (card.type !== "defense") {
                return { playable: false, reason: GAME.player.statuses.stun ? "眩晕时只能使用防御卡" : "魅惑时只能使用防御卡" };
            }
        }
        const permCard = (card.applyPermanent || (card.permanent && card.effects)) ? card : null;
        const perm = permCard ? permBudget(permCard) : null;
        if (perm && perm.left <= 0 && !card.battleFallback) return { playable: false, reason: "永久加成已到顶" };
        if (GAME.player.mp < focusedCardCost(card)) return { playable: false, reason: "MP不足" };
        if (card.refreshHand === "equal" && !card.mpRecoverPercent && !card.shuffleDiscardFirst && GAME.hand.length <= 1) {
            return { playable: false, reason: "手里没有别的牌可翻" };
        }
        if (!getAliveEnemies().length) return { playable: false, reason: "没有存活敌人" };
        return { playable: true, reason: "" };
    }

    /* 🔥 跨卡连段（候选 6）：只数连续打出的同牌型，给玩家一条看得见的节奏；
       不改伤害、不加随机、不进存档。花色直接读归一化后的 card.type（attack/defense/skill），
       不另开一套卡牌字段——导入器与卡池都只认这一份。 */
    const COMBO_NAME = { attack: "攻击", defense: "防御", skill: "技能" };
    function bumpCombo(card) {
        const type = (card && card.type) || "skill";
        if (GAME.comboType === type) GAME.comboCount = (GAME.comboCount || 0) + 1;
        else { GAME.comboType = type; GAME.comboCount = 1; }
        if (GAME.comboCount >= 3) {
            const label = COMBO_NAME[type] || type;
            GameLog.push(`🔥 ${label}连段 ×${GAME.comboCount}`, "warning");
            if (root.GameFx && root.GameFx.float) {
                root.GameFx.float(`连段 ×${GAME.comboCount}`, "text-warning", GAME.player);
            }
        }
    }

    function useSelectedCard(targetIndex = null) {
        /* 防御性调用：即使 UI 已按 cardPlayability 置灰，执行入口仍要独立把关。 */
        const playability = cardPlayability();
        if (!playability.playable) {
            GameLog.push(playability.reason, "warning", { toast: true });
            return;
        }
        const card = GAME.hand[GAME.selectedCardIndex];

        let targets = [];
        if (card.targetType === "all") targets = GAME.enemies.map((e, idx) => (e && e.hp > 0 ? idx : -1)).filter((idx) => idx >= 0);
        else if (card.targetType === "random") {
            const aliveIdx = GAME.enemies.map((e, idx) => (e && e.hp > 0 ? idx : -1)).filter((idx) => idx >= 0);
            if (!aliveIdx.length) return;
            targets = [aliveIdx[U.randInt(0, aliveIdx.length - 1)]];
        } else if (card.targetType === "single") {
            let idx = targetIndex;
            if (idx === null || idx === undefined || !GAME.enemies[idx] || GAME.enemies[idx].hp <= 0) idx = GAME.selectedEnemyIndex;
            if (!GAME.enemies[idx] || GAME.enemies[idx].hp <= 0) idx = GAME.enemies.findIndex((e) => e && e.hp > 0);
            if (idx === -1) return;
            targets = [idx];
        }

        const cost = focusedCardCost(card);
        GAME.player.mp -= cost;
        /* 扣蓝以前只体现在状态栏的数字上，一闪就没了：补一记飘字，让"这张牌花了多少"看得见 */
        if (cost > 0) GameFx.float("-" + Math.round(cost) + "🔵", "text-info", GAME.player);
        GAME.playedThisTurn++;
        GAME.hand.splice(GAME.selectedCardIndex, 1);
        if (GAME.focusCard === card) clearFocus("played");
        GAME.selectedCardIndex = null;
        if (card.id) GAME.discardPile.push(card.id);
        GameLog.push(`你使用了【${card.name}】`, "info");
        executeCard(card, targets);
        bumpCombo(card);
        GameFx.dirty("hand"); GameFx.dirty("deck");
        checkEnemyDeaths();
        if (GAME.battleActive && GAME.enemies.length === 0 && !GAME._kingStoryPending) endBattle(true);
    }

    /* 出牌画面的稀有度分档：白/蓝/紫/橙各一档，档位只决定"演多大"，不碰任何结算 */
    const CARD_RARITY_FX = { white: "card_common", blue: "card_fine", purple: "card_rare", orange: "card_epic" };
    function executeCard(card, targetIndexes) {
        GameFx.fx("card_" + ((card && card.type) || "skill"), GAME.player);
        const rarityFx = CARD_RARITY_FX[card && card.rarity];
        /* 不在四档里的稀有度（如 legendary）兜底发 card_common：出牌特效一定出画、
           且落在白档最小规模，绝不硬套高档（「宁可只出牌型那一颗」）。 */
        GameFx.fx(rarityFx || "card_common", GAME.player);
        /* 燃命类自残代价：先扣血再结算，且永远不会把自己点死（留 1 点） */
        if (card && card.hpCostPercent) {
            const cost = Math.max(1, Math.round(GAME.player.hpMax * Number(card.hpCostPercent)));
            const before = GAME.player.hp;
            GAME.player.hp = Math.max(1, GAME.player.hp - cost);
            const spent = before - GAME.player.hp;
            if (spent > 0) {
                GameLog.push(`你燃去 ${spent} 点生命`, "warning");
                GameFx.float(`-${spent}`, "text-danger", GAME.player);
            }
            GameFx.dirty("player");
        }
        if (card.type === "attack") executeAttackCard(card, targetIndexes);
        else if (card.type === "defense") executeDefenseCard(card);
        else executeSkillCard(card, targetIndexes);
        if (root.GameFx && root.GameFx.unitEnd) root.GameFx.unitEnd();
    }
    function getHitCount(card) {
        if (card.hits) return U.toInt(card.hits, 1);
        if (Array.isArray(card.hitsRandom) && card.hitsRandom.length === 2) return U.randInt(U.toInt(card.hitsRandom[0], 1), U.toInt(card.hitsRandom[1], 1));
        return 1;
    }
    function executeAttackCard(card, targetIndexes) {
        const enemies = targetIndexes.map((idx) => GAME.enemies[idx]).filter((e) => e && e.hp > 0);
        if (!enemies.length) return;
        const hits = getHitCount(card);
        for (let h = 0; h < hits; h++) {
            /* 【修复】被敌人反弹/反击打死同样不该继续剩余段数（与敌方多段攻击同闸对称） */
            if (GAME.player.hp <= 0 || !GAME.battleActive) return;
            enemies.forEach((enemy) => {
                if (enemy.hp <= 0) return;
                damageEnemyByCard(GAME.player, enemy, card, { isSingle: enemies.length === 1 });
            });
        }
    }
    function damageEnemyByCard(source, enemy, card, opts = {}) {
        if (root.GameFx && root.GameFx.unit) root.GameFx.unit();
        let power = null; let fixed = null; let extraPower = 0; let multiplier = 1;
        if (card.extraDamagePercent !== undefined) power = Number(card.extraDamagePercent) || 0;
        if (card.percent !== undefined) power = Number(card.percent) / 100;
        /* extraDamagePercent 与固定伤害可叠加（white9：12点 + 普攻80%）；percent 分支维持原语义不叠 damage */
        if (card.damage !== undefined && (power === null || card.extraDamagePercent !== undefined)) fixed = Number(card.damage) || 0;
        if (power === null && fixed === null && card.baseVal !== undefined) {
            if (Number(card.baseVal) > 50) power = Number(card.baseVal) / 100;
            else fixed = Number(card.baseVal) || 0;
        }
        if (power === null && fixed === null) power = 1;
        if (card.conditionalExtraDamage && card.conditionalExtraDamage.condition === "targetHasDebuff" && root.hasNegativeStatus(enemy)) extraPower += Number(card.conditionalExtraDamage.percent || 0);
        if (card.conditional && card.conditional.targetHasStatusMultiplier && root.hasNegativeStatus(enemy)) multiplier *= Number(card.conditional.targetHasStatusMultiplier) || 1;
        if (card.bonusIfSingle && opts.isSingle) fixed = (fixed || 0) + Number(card.bonusIfSingle || 0);
        /* 🗺 读图增伤：与条件增伤同一条轴（附加攻击力百分比），结算与预估各调一次同一个函数 */
        extraPower += mapStackPercent(card);

        const synergy = schoolSynergyOf(card);
        const dmgInfo = calcDamage(source, enemy, power || 0, { fixed, extraPower, multiplier, schoolMul: synergy.mul, schoolLabel: synergy.mul > 1 ? synergy.label : "", ignoreDef: !!card.ignoreDef, ignoreDefPercent: Number(card.ignoreDefPercent) || 0, trueDamage: !!card.trueDamage, damageType: card.damageType });
        let text = `【${card.name}】对 ${enemy.name} 造成 ${dmgInfo.final} 点伤害`;
        if (dmgInfo.comp && dmgInfo.comp.length) text += `（${dmgInfo.comp.join("，")}）`;
        GameLog.push(text, "info");
        if (dmgInfo.isCrit) GameFx.fx("crit", enemy);
        /* 闪避一直在结算里算，只是从不告诉玩家：这里补上"它躲了"这一眼可见的一笔 */
        if (dmgInfo.dodged) { GameFx.float("闪避", "text-info", enemy); GameFx.fx("dodge", enemy); }
        applyDamage(enemy, dmgInfo.final, source, { trueDamage: !!card.trueDamage, cardHit: true, card });

        if (card.proc && card.proc.status && Math.random() < Number(card.proc.chance === undefined ? 1 : card.proc.chance)) applyStatus(enemy, card.proc.status, card.proc.dur || card.proc.duration || 2, scaleStatusBundle(card.proc, synergy.mul));
        if (card.applyStatus) applyStatusBundle(enemy, scaleStatusBundle(card.applyStatus, synergy.mul), card.duration || card.dur || 2);

        const effect = String(card.effect || "").toLowerCase();
        if (["burn", "poison", "bleed", "water", "stun", "charm", "fear"].includes(effect)) {
            if (Math.random() < Number(card.chance === undefined ? 1 : card.chance)) applyStatus(enemy, effect, card.duration || card.dur || 3, {});
        }
    }
    function executeDefenseCard(card) {
        const player = GAME.player;
        const mul = schoolSynergyOf(card).mul;
        let shieldValue = 0;
        if (card.shield) shieldValue += Number(card.shield) || 0;
        if (card.shieldPercentOfMax) shieldValue += Math.round(player.hpMax * Number(card.shieldPercentOfMax));
        if (shieldValue > 0) {
            /* fresh：当回合施加的状态跳过回合末首次递减，dur 恰好覆盖对应个敌方回合 */
            applyStatus(player, "shield", card.dur || card.duration || 1, { value: Math.round(shieldValue * mul) }, { fresh: true });
        }
        /* 反弹/减伤是独立状态（历史上误塞进护盾 meta 导致整条链失效） */
        const reflectPct = Number(card.reflect || card.reflectPercent || 0);
        if (reflectPct > 0) applyStatus(player, "reflect", card.dur || card.duration || 1, { percent: Math.min(1, reflectPct * mul) }, { fresh: true });
        const shieldReducePct = Number(card.damageReducePercent || 0);
        if (shieldReducePct > 0) applyStatus(player, "damageReduce", card.dur || card.duration || 1, { percent: Math.min(1, shieldReducePct * mul) }, { fresh: true });
        if (card.heal) healActor(player, scaleBy(card, card.heal));
        if (card.healPercent) healActor(player, scaleBy(card, Math.round(player.hpMax * Number(card.healPercent))));
        if (card.applyStatus) applyStatusBundle(player, scaleStatusBundle(card.applyStatus, mul), card.dur || card.duration || 2, { fresh: true });
        if (card.applyStatusEnemy) {
            GAME.enemies.forEach((e) => { if (e && e.hp > 0) applyStatusBundle(e, scaleStatusBundle(card.applyStatusEnemy, mul), card.dur || card.duration || 2); });
        }
        if (card.proc && card.proc.onHit === "counter") {
            applyStatus(player, "counter", card.dur || 2, { chance: card.proc.chance || 0.2, damagePercentOfAtk: card.proc.damagePercentOfAtk || 0.2 }, { fresh: true });
        }
    }
    function executeSkillCard(card, targetIndexes) {
        const player = GAME.player;
        const mul = schoolSynergyOf(card).mul;
        /* 一次性卡先封自己：自封必须早于洗弃牌与换手，否则刚打出的这张会跟着弃牌堆一起回到牌库 */
        if (card.exhaustSelf) exhaustCard(card);
        if (card.mpRecover) recoverMp(player, scaleBy(card, card.mpRecover));
        if (card.mpRecoverPercent) recoverMp(player, scaleBy(card, Math.round(player.mpMax * Number(card.mpRecoverPercent))));
        if (card.heal) healActor(player, scaleBy(card, card.heal));
        if (card.healPercent) healActor(player, scaleBy(card, Math.round(player.hpMax * Number(card.healPercent))));
        /* 技能卡也可带护盾/反弹（white27、blue24、purple16、purple28 卡面承诺） */
        if (card.shield || card.shieldPercentOfMax) {
            const sv = Number(card.shield || 0) + Math.round(player.hpMax * Number(card.shieldPercentOfMax || 0));
            if (sv > 0) applyStatus(player, "shield", card.dur || card.duration || 2, { value: Math.round(sv * mul) }, { fresh: true });
        }
        const skillReflect = Number(card.reflect || card.reflectPercent || 0);
        if (skillReflect > 0) applyStatus(player, "reflect", card.dur || card.duration || 2, { percent: Math.min(1, skillReflect * mul) }, { fresh: true });
        if (card.cleanseAll) cleanseStatuses(player, true);
        else if (card.cleanse) cleanseStatuses(player, card.cleanse);
        /* 两段式永久卡（灵魂镌刻）：整局份额刻不进时不空手，这一发改成只亮一战的锋芒，
           battleFallback 自带 permanent 标记 → 战斗中不会自然衰减，散场随 statuses 一起清 */
        const bfBudget = (card.applyPermanent && card.battleFallback) ? permBudget(card) : null;
        if (bfBudget && bfBudget.left <= 0) {
            applyStatusBundle(player, card.battleFallback, card.battleFallback.dur || 2, { fresh: true });
            GameLog.push(`【${card.name}】${bfBudget.exhausted ? "整局的铭刻份额已刻满" : `下一次铭刻要 Lv.${bfBudget.nextNeed} 才够火候`}——锋芒并入这一战，散场即收。`, "info");
        }
        else if (card.applyPermanent) applyCardPermanent(card, card.applyPermanent);
        else if (card.permanent && card.effects) applyCardPermanent(card, card.effects);
        if (card.applyStatus && card.targetType === "self") applyStatusBundle(player, scaleStatusBundle(card.applyStatus, mul), card.dur || card.duration || 2, { fresh: true });
        if (card.applyStatusEnemy) {
            const enemies = targetIndexes.map((idx) => GAME.enemies[idx]).filter((e) => e && e.hp > 0);
            enemies.forEach((enemy) => { applyStatusBundle(enemy, scaleStatusBundle(card.applyStatusEnemy, mul), card.dur || card.duration || 1); });
        }
        if (card.convertHPtoMPPercent) {
            const costHp = Math.round(player.hp * Number(card.convertHPtoMPPercent));
            if (player.hp > costHp) {
                player.hp -= costHp;
                recoverMp(player, costHp);
                if (card.healPercentAfter) healActor(player, scaleBy(card, Math.round(player.hpMax * Number(card.healPercentAfter))));
            }
        }
        if (card.revive && card.revive.healPercent) healActor(player, scaleBy(card, Math.round(player.hpMax * Number(card.revive.healPercent))));

        /* 手牌流：抽/捞/封/多打一张。封牌要先于抽牌结算，免得刚封的牌还在池子里被自己抽回来 */
        if (card.banish) banishFromDeck(Number(card.banish) || 0);
        if (card.drawPerTurnAdd) addDrawPerTurn(Number(card.drawPerTurnAdd) || 0);
        if (card.draw) drawCardsToHand(Number(card.draw) || 0);
        if (card.recover) recoverFromDiscard(Number(card.recover) || 0, card.id);
        if (card.extraPlays) addExtraPlays(Number(card.extraPlays) || 0);
        if (card.refreshHand) refreshHand(card.refreshHand === "full" ? "full" : "equal", !!card.shuffleDiscardFirst, card.id);
        /* 反大招流：抽蓝与拖冷却，作用对象跟随卡牌自己的目标（单体→那一只，全体→每只） */
        if (card.drainMpPercent || card.skillCdAdd) {
            const foes = targetIndexes.map((idx) => GAME.enemies[idx]).filter((e) => e && e.hp > 0);
            foes.forEach((enemy) => {
                if (card.drainMpPercent) drainEnemyMp(enemy, Number(card.drainMpPercent));
                /* 🕳️ 洞中回响：镇洞妖把整个洞当喉咙，回响在它身上多压两拍——读的是这一仗的入场券，不是章表 */
                if (card.skillCdAdd) addEnemySkillCd(enemy, Number(card.skillCdAdd) + (card.doorEchoCd && doorGuardFight() ? Number(card.doorEchoCd) : 0));
            });
            GameFx.dirty("enemies");
        }

        if (card.percent !== undefined || card.damage !== undefined || card.percentOfTargetCurrentHp !== undefined || card.percentOfTargetMaxHp !== undefined) {
            const enemies = targetIndexes.map((idx) => GAME.enemies[idx]).filter((e) => e && e.hp > 0);
            const hits = getHitCount(card);
            for (let h = 0; h < hits; h++) {
                if (GAME.player.hp <= 0 || !GAME.battleActive) return; /* 【修复】被反弹打死后不再继续剩余段数 */
                enemies.forEach((enemy) => {
                    if (enemy.hp <= 0) return;
                    if (card.percentOfTargetCurrentHp) {
                        /* 【口径统一】走与 calcDamage 同一条受伤放大/减伤链（燃烧/水蚀/标记/减伤）；无敌由 applyDamage 归零 */
                        const dmg = Math.round(Math.round(enemy.hp * Number(card.percentOfTargetCurrentHp) * mul) * statusMultiplierOf(enemy));
                        if (root.GameFx && root.GameFx.unit) root.GameFx.unit();
                        applyDamage(enemy, dmg, player, { trueDamage: !!card.trueDamage, cardHit: true, card });
                        if (card.convertToHealPercent) {
                            const healed = healActor(player, Math.round(dmg * Number(card.convertToHealPercent)));
                            if (healed > 0) GameLog.push(`你吸取了 ${healed} 点生命`, "success");
                        }
                        return;
                    }
                    if (card.percentOfTargetMaxHp) {
                        /* 【口径统一】同上 */
                        const dmg = Math.round(Math.round(enemy.hpMax * Number(card.percentOfTargetMaxHp) * mul) * statusMultiplierOf(enemy));
                        if (root.GameFx && root.GameFx.unit) root.GameFx.unit();
                        applyDamage(enemy, dmg, player, { trueDamage: !!card.trueDamage, cardHit: true, card });
                        return;
                    }
                    damageEnemyByCard(player, enemy, card, { isSingle: enemies.length === 1 });
                });
            }
        }
    }

    /* =========================================================
     * 回合流程
     * 状态时序：双方状态统一在"各自回合结束时"结算（tickStatuses）。
     * ========================================================= */
    const MP_REGEN_PERCENT = 0.10; // 每回合基础回蓝比例（上限百分比）

    function enablePlayerTurn() {
        if (!GAME.battleActive) return;
        reconcileFocus();
        let focusPenalty = 0;
        if (GAME.focusCard && GAME.turn === GAME.focusMarkedTurn + 1) {
            focusPenalty = GAME.focusDrawPenalty ? 1 : 0;
            GAME.focusDrawPenalty = 0;
        }
        if (!GAME.focusCard) GAME.focusDrawPenalty = 0;
        GAME.focusUsedThisTurn = false;
        /* 上一轮没被 resolve 消费掉的打断标记（例如它整轮都在眩晕）在这里统一清账 */
        GAME.enemies.forEach((e) => { if (e && e._interrupted) delete e._interrupted; });
        GAME.phase = "player";
        GAME.playedThisTurn = 0;
        GAME.extraPlaysThisTurn = 0;
        GAME.turnLabel = `回合：${GAME.turn}（玩家）`;
        GAME.turnPhase = "player";
        /* 每回合基础回蓝，避免中后期 MP 干涸只能平A */
        if (GAME.player.mpMax > 0) {
            const regen = Math.max(1, Math.round(GAME.player.mpMax * MP_REGEN_PERCENT));
            recoverMp(GAME.player, regen);
        }
        const drawBudget = Math.max(0, GAME.drawPerTurn + (GAME.drawBonusPerTurn || 0) - focusPenalty);
        const need = Math.min(drawBudget, GAME.handMax - GAME.hand.length);
        if (need > 0) {
            const drawn = drawN(need);
            GAME.hand = GAME.hand.concat(drawn);
            GameLog.push(`抽了 ${drawn.length} 张牌`, "info");
        } else if (GAME.hand.length >= GAME.handMax) {
            /* 满手时 need 被 handMax 截成 0，整块跳过等于游戏悄悄不再发牌——说一句挡手的理由（与回炉那条同口径；战斗内事件，不占 toast） */
            GameLog.push("手牌已满，本回合无牌可抽", "info");
        }
        if (focusPenalty && GAME.focusCard) {
            GameLog.push(`凝神生效：本回合少摸 1 张，【${GAME.focusCard.name}】下次打出少费 1`, "info");
        }
        GameFx.refreshAll();
        if (root.GameSfx) root.GameSfx.play("turn");
    }
    /* 战斗倍速：0.5 倍让等待翻倍、2 倍减半，只缩放敌方回合等待窗口，不影响任何数值判定 */
    function battleDelay(ms) {
        const s = Number(GAME.battleSpeed);
        const k = (s === 0.5 || s === 2) ? s : 1;
        return Math.max(80, Math.round(ms / k));
    }
    function endPlayerTurn() {
        if (GAME.phase !== "player" || GAME.busy) return;
        reconcileFocus();
        if (GAME.focusCard && GAME.turn > GAME.focusMarkedTurn) clearFocus("expired");
        GAME.phase = "enemy";
        GAME.busy = true;
        GAME.selectedCardIndex = null;
        GAME.turnLabel = `回合：${GAME.turn}（敌方）`;
        GAME.turnPhase = "enemy";
        /* 玩家回合结束结算状态（中毒掉血/回能/计时递减），当回合施加的 _fresh 状态跳过本次递减 */
        const playerDied = tickStatuses(GAME.player);
        if (playerDied || GAME.player.hp <= 0) { endBattle(false, "defeat"); return; }
        GameFx.refreshAll();
        setTimeout(() => { enemyTurn(); }, battleDelay(700));
    }
    function enemyTurn() {
        if (!GAME.battleActive) return;
        if (root.GameSfx) root.GameSfx.play("enemyTurn");
        /* 【修复】上一回合新召唤/分裂的单位解除待命标记，从本回合起正常行动 */
        GAME.enemies.forEach((e) => { if (e && e._spawnPending) delete e._spawnPending; });
        for (let i = 0; i < GAME.enemies.length; i++) {
            const enemy = GAME.enemies[i];
            if (!enemy || enemy.hp <= 0) continue;
            /* 【修复】本回合中途召唤/分裂的新单位待命：不立即出手，也不被提前扣一回合状态 */
            if (enemy._spawnPending) continue;
            /* 【新增】残敌逃跑判定 */
            if (tryEnemyFlee(enemy)) {
                i--;
                if (!GAME.battleActive) break;
                continue;
            }
            const skipAction = !!(enemy.statuses && (enemy.statuses.stun || enemy.statuses.charm));
            if (skipAction) {
                /* 被控住时旧预告已经作废：不解缓存的话，醒来第一回合还会照着晕眩前的读条出招 */
                delete enemy._intent;
                GameLog.push(`${enemy.name} ${enemy.statuses.stun ? "被眩晕，无法行动" : "被魅惑，无法攻击"}`, "success");
            }
            /* 走 resolveEnemyIntent：玩家回合看到的读条就是这一回合真会落的招，缓存失效才重抽 */
            const skill = skipAction ? null : resolveEnemyIntent(enemy);
            if (skill) { if (root.GameSfx) root.GameSfx.play("enemyCast"); executeEnemySkill(enemy, skill); }
            else if (!skipAction) {
                /* 普攻也只在这里按总段数循环；performEnemyAttack 本身严格只打一段。 */
                const hits = enemyAttackHits(enemy);
                for (let i = 0; i < hits; i++) {
                    performEnemyAttack(enemy, 1, {});
                    if (GAME.player.hp <= 0 || enemy.hp <= 0 || !GAME.battleActive) break;
                }
            }
            if (GAME.player.hp <= 0) { endBattle(false, "defeat"); return; }
            if (!GAME.battleActive) return;
            /* 反击可能已将攻击者打死 */
            if (enemy.hp <= 0) { handleEnemyDefeat(i); i--; continue; }
            /* 敌人回合结束：结算状态（毒/灼烧伤害、计时递减）+ 基础回蓝 */
            const died = tickStatuses(enemy);
            if (died || enemy.hp <= 0) { handleEnemyDefeat(i); i--; continue; }
            /* 【修复】眩晕/魅惑只跳过行动，不再冻结灵力与冷却时钟——三个时钟（状态 dur/灵力/冷却）
               原本不同步，⏳ 报的冷却在眩晕期间纹丝不动、醒来立刻放招，读起来就像 bug */
            if (enemy.mpMax > 0) {
                enemy.mp = U.clamp(enemy.mp + Math.max(1, Math.round(enemy.mpMax * MP_REGEN_PERCENT)), 0, enemy.mpMax);
            }
            /* 敌方回合结束：全体技能冷却 -1 */
            if (Array.isArray(enemy._skillCd)) {
                for (let k = 0; k < enemy._skillCd.length; k++) enemy._skillCd[k] = Math.max(0, (Number(enemy._skillCd[k]) || 0) - 1);
            }
        }
        if (!GAME.battleActive) return;
        /* 【修复】敌方回合内被反击杀死的敌人立即离场结算 */
        checkEnemyDeaths();
        if (!GAME.battleActive) return;
        /* 王被毒/灼烧等击杀时剧情链已接管，但战斗面板需要正常收尾 */
        if (GAME.enemies.length === 0 && GAME.phase !== "ended" && !GAME._kingStoryPending) { endBattle(true); return; }
        /* 🕯 站满 N 个整回合就收：判在 GAME.turn++ 之前——此刻这一回合他的出手已经全部落地，
           晚一拍会把"下一个回合"也算进活路；早一拍（玩家回合里判）会让他最后那一下白挨。
           他自己先倒下＝清场胜利那一条先走，两种结算不打架 */
        if (GAME.hearRounds > 0 && GAME.turn >= GAME.hearRounds) { endBattle(false, "heard"); return; }
        GAME.turn++;
        GAME.busy = false;
        enablePlayerTurn();
    }

    /* =========================================================
     * 打断读条：一记单段重击把预告打成普攻
     * ========================================================= */
    /* 阶位越高读条越稳：王 14 / 领袖 12 / 队长 10 / 妖 9 / 普通 8（最大生命百分比）。
       比较走整数乘法（damage × 100 对 hpMax × pct），不引入浮点边界 */
    const INTERRUPT_THRESHOLD_PERCENT = { "普通": 8, "妖": 9, "队长": 10, "领袖": 12, "王": 14 };
    const INTERRUPT_CAPPED_RANKS = { "王": true, "领袖": true };
    function enemyRankOf(enemy) {
        if (enemy && enemy.rank) return String(enemy.rank);
        const id = String((enemy && enemy.id) || "");
        if (id.includes("_king")) return "王";
        if (id.includes("_prince") || id.includes("_princess")) return "领袖";
        if (id.includes("_captain")) return "队长";
        if (id.includes("_demon")) return "妖";
        return "普通";
    }
    function interruptThresholdPercentOf(enemy) {
        return INTERRUPT_THRESHOLD_PERCENT[enemyRankOf(enemy)] || INTERRUPT_THRESHOLD_PERCENT["普通"];
    }
    /* 只打断「已经写在读条上的技能」：没有 _intent 时不凭空造一条预告再打掉，普攻也无从打断。
       王与领袖本场只吃一次——终章 Boss 每回合都被打断等于没有读条，玩家也不用挑回合留牌了 */
    function tryInterruptEnemy(enemy, hitDamage) {
        if (!enemy || enemy.hp <= 0 || !(enemy.hpMax > 0)) return false;
        const intent = enemy._intent;
        if (!intent || intent.kind !== "skill" || !intent.skill) return false;
        const pct = interruptThresholdPercentOf(enemy);
        if (Math.round(hitDamage) * 100 < enemy.hpMax * pct) return false;
        const capped = !!INTERRUPT_CAPPED_RANKS[enemyRankOf(enemy)];
        if (capped && enemy._interruptUsed) return false;
        if (Array.isArray(enemy._skillCd)) {
            const sIdx = (enemy.skills || []).indexOf(intent.skill);
            /* 被打断与真放出来登的是同一套冷却账：技能进后台歇一轮，不是白赚一次重置 */
            if (sIdx !== -1) {
                const own = Number(intent.skill.cooldown) || 0;
                enemy._skillCd[sIdx] = own > 0 ? own : baseSkillCooldown(enemy);
            }
        }
        if (capped) enemy._interruptUsed = true;
        enemy._interrupted = true;
        delete enemy._intent;
        GameLog.push(`⚡ ${enemy.name} 的【${intent.skill.name || "技能"}】被打断，本回合只能普通攻击！`, "success");
        /* 打断的话由日志与读条来说，不再补同锚飘字：多段卡里那一枚会把后几段数字推得更远 */
        GameFx.fx("stun", enemy);
        GameFx.dirty("enemies");
        return true;
    }

    function chooseEnemySkill(enemy) {
        const candidates = enemySkillCandidates(enemy);
        if (!candidates.length) return null;
        const pick = candidates[U.randInt(0, candidates.length - 1)];
        const chance = Number(pick.skill.chance === undefined ? 1 : pick.skill.chance);
        if (Math.random() <= chance) return pick.skill;
        return null;
    }
    function evaluateSkillCondition(enemy, player, skill) {
        const cond = String(skill.condition || "always").toLowerCase();
        if (cond === "always") return true;
        const enemyHpPct = enemy.hp / (enemy.hpMax || 1);
        const playerHpPct = player.hp / (player.hpMax || 1);
        if (cond === "playerhighhp") return playerHpPct >= 0.8;
        if (cond === "hpbelow50") return enemyHpPct <= 0.5;
        if (cond === "hpbelow30") return enemyHpPct <= 0.3;
        if (cond === "hpbelow20") return enemyHpPct <= 0.2;
        if (cond === "hpbelow10") return enemyHpPct <= 0.1;
        if (cond === "lowhp") return enemyHpPct <= 0.3;
        if (cond === "phase_start") return GAME.turn <= 1;
        return true;
    }
    /* 候选门槛只写这一处：AI 选招与 UI 读条都从这里取，两边各抄一遍迟早会
       「读条说能放、真打时又放不出」。顺序固定为技能表顺序，同一次随机数落点一致 */
    function enemySkillCandidates(enemy) {
        if (!enemy || !Array.isArray(enemy.skills) || !enemy.skills.length) return [];
        const candidates = [];
        enemy.skills.forEach((skill, idx) => {
            const mpCost = Number(skill.mpCost || 0);
            if (mpCost > enemy.mp) return;
            if (enemy._skillCd && enemy._skillCd[idx] > 0) return;   /* 冷却中：本回合该技能不进候选 */
            if (summonBlocked(enemy, skill)) return;                 /* 召唤物已封顶：不再浪费回合续摊 */
            if (!evaluateSkillCondition(enemy, GAME.player, skill)) return;
            candidates.push({ skill, idx });
        });
        return candidates;
    }
    /* 预告只在玩家回合写进 _intent：这里选的是「下一次行动」，不掷 chance——
       命中率是出手那一刻的事，提前掷会让读条与结果各掷一次，概率直接翻倍 */
    function planEnemyIntent(enemy) {
        if (!enemy || !Array.isArray(enemy.skills) || !enemy.skills.length) return null;
        /* 🕯「听他说完」那一场他把招收起：只出普攻。写在这一处是因为读条与出手都从这一个口子取预告——
           挂在别处要么骗玩家（读条画技能、落的是普攻），要么漏一条（出手照放技能） */
        if (enemy._hearOnly) { enemy._intent = { kind: "attack" }; return enemy._intent; }
        const candidates = enemySkillCandidates(enemy);
        if (candidates.length) {
            const pick = candidates[U.randInt(0, candidates.length - 1)];
            enemy._intent = { kind: "skill", idx: pick.idx, skill: pick.skill };
        } else {
            enemy._intent = { kind: "attack" };
        }
        return enemy._intent;
    }
    /* 从预告到出手之间，玩家可能抽蓝、拖冷却、改条件：逐条按当前面板重验，
       任何一项不再成立就作废旧预告，绝不硬放已经放不出的招 */
    function intentStillValid(enemy, intent) {
        if (!enemy || !intent) return false;
        if (intent.kind === "attack") return enemy._hearOnly || enemySkillCandidates(enemy).length === 0;
        if (intent.kind !== "skill") return false;
        const skill = intent.skill;
        if (!skill || !Array.isArray(enemy.skills) || enemy.skills[intent.idx] !== skill) return false;
        if (Number(skill.mpCost || 0) > enemy.mp) return false;
        if (enemy._skillCd && enemy._skillCd[intent.idx] > 0) return false;
        if (summonBlocked(enemy, skill)) return false;
        if (!evaluateSkillCondition(enemy, GAME.player, skill)) return false;
        return true;
    }
    function resolveEnemyIntent(enemy) {
        if (!enemy) return null;
        /* 被打断的读条只兑现一件事：这一手改普攻。标记即用即清，下一轮重新读条 */
        const interrupted = !!enemy._interrupted;
        delete enemy._interrupted;
        if (!Array.isArray(enemy.skills) || !enemy.skills.length) {
            delete enemy._intent;
            return null;
        }
        if (interrupted) {
            delete enemy._intent;
            return null;
        }
        if (!enemy._intent || !intentStillValid(enemy, enemy._intent)) planEnemyIntent(enemy);
        const intent = enemy._intent;
        delete enemy._intent;
        if (!intent || intent.kind !== "skill") return null;
        const chance = Number(intent.skill.chance === undefined ? 1 : intent.skill.chance);
        if (Math.random() <= chance) return intent.skill;
        return null;
    }
    /* 敌方攻击总段数的唯一真源：预告、普攻与技能执行都读这里。
       基础段数来自技能 hits（three_times 覆盖为 3），doubleAttack 只在最后加一段。 */
    function enemyAttackHits(enemy, skill = null) {
        let hits = skill ? Number(skill.hits || 1) : 1;
        if (skill && String(skill.effect || "").toLowerCase().includes("three_times")) hits = 3;
        if (enemy && enemy.statuses && enemy.statuses.doubleAttack) hits += 1;
        return hits;
    }
    /* 纯查询视图：给 UI 画读条用。允许顺手补一份缓存（否则每个渲染帧都要重掷），
       但绝不写日志、绝不掷 chance——读条不是一次行动 */
    function peekEnemyIntent(enemy) {
        if (!enemy || enemy.hp <= 0) return null;
        if (!Array.isArray(enemy.skills) || !enemy.skills.length) return null;
        const st = enemy.statuses || {};
        if (st.stun || st.charm) {
            return {
                kind: "skip", name: "无法行动",
                reason: st.stun ? "眩晕" : "魅惑",
                chance: 1,
                damagePercent: null, damagePercentMin: null, damagePercentMax: null, damagePercentEach: null,
                hits: 1, effect: ""
            };
        }
        /* 刚被打断：这一手已经定了是普攻，别再补一份新预告骗玩家 */
        if (enemy._interrupted) {
            return {
                kind: "attack", name: "普通攻击", chance: 1, interrupted: true,
                damagePercent: null, damagePercentMin: null, damagePercentMax: null, damagePercentEach: null,
                hits: enemyAttackHits(enemy),
                effect: "", reason: ""
            };
        }
        if (!enemy._intent || !intentStillValid(enemy, enemy._intent)) planEnemyIntent(enemy);
        const intent = enemy._intent;
        if (!intent) return null;
        if (intent.kind === "attack") {
            return {
                kind: "attack", name: "普通攻击", chance: 1,
                damagePercent: null, damagePercentMin: null, damagePercentMax: null, damagePercentEach: null,
                hits: enemyAttackHits(enemy),
                effect: "", reason: ""
            };
        }
        const skill = intent.skill;
        if (!skill) return null;
        const numOrNull = (v) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
        const hits = enemyAttackHits(enemy, skill);
        const effect = String(skill.effect || "");
        return {
            kind: "skill",
            name: skill.name || "技能",
            chance: Number(skill.chance === undefined ? 1 : skill.chance),
            damagePercent: numOrNull(skill.damagePercent),
            damagePercentMin: numOrNull(skill.damagePercentMin),
            damagePercentMax: numOrNull(skill.damagePercentMax),
            damagePercentEach: numOrNull(skill.damagePercentEach),
            hits, effect, reason: "", skill,
            interruptThreshold: interruptThresholdPercentOf(enemy),
            interruptUsed: !!enemy._interruptUsed
        };
    }
    /* 单段攻击原语；多段由 enemyTurn / executeEnemySkill 按 enemyAttackHits 循环。 */
    function performEnemyAttack(enemy, mult = 1, opts = {}) {
        if (!enemy || enemy.hp <= 0 || !GAME.battleActive) return;
        if (root.GameFx && root.GameFx.unit) root.GameFx.unit();
        /* 上一段的反弹/反击可能已把攻击者打死——死掉的敌人不该再挥出下一段 */
        if (enemy.hp <= 0 || !GAME.battleActive) return;
        /* 挥击演在攻击者身上（它动了手），挨打演在承受方（hit）：敌方回合原本只有后半个，
           看起来像玩家自己莫名其妙掉了血 */
        GameFx.fx("strike", enemy);
        const dmgInfo = calcDamage(enemy, GAME.player, mult, opts);
        let text = `${enemy.emoji} ${enemy.name} 攻击你，造成 ${dmgInfo.final} 点伤害`;
        if (dmgInfo.comp && dmgInfo.comp.length) text += `（${dmgInfo.comp.join("，")}）`;
        GameLog.push(text, "danger");
        if (dmgInfo.isCrit) GameFx.fx("crit", GAME.player);
        if (dmgInfo.dodged) { GameFx.float("闪避", "text-success", GAME.player); GameFx.fx("dodge", GAME.player); }
        applyDamage(GAME.player, dmgInfo.final, enemy, { trueDamage: !!opts.trueDamage });
        if (GAME.player.hp <= 0) return;
        const passive = (enemy.skills || []).find((s) => Number(s.mpCost || 0) === 0 && s.effect);
        if (passive && Math.random() < Number(passive.chance === undefined ? 0.2 : passive.chance)) {
            const effect = String(passive.effect || "").toLowerCase();
            if (effect.includes("poison")) applyStatus(GAME.player, "poison", 5, {});
            if (effect.includes("burn")) applyStatus(GAME.player, "burn", 3, {});
            if (effect.includes("bleed")) applyStatus(GAME.player, "bleed", 5, {});
            if (effect.includes("water")) applyStatus(GAME.player, "water", 3, {});
        }
    }
    /* 阶位冷却基准：王 4 / 王子·公主 3 / 其余 2。
       冷却是全游唯一的"Boss 节奏"旋钮——伤害已由章节缩放与逐只调校的防抗拉平，
       若一律 2 回合，第 1 章的鼠王与第 12 章的龙王出手节奏完全相同。
       判据按 id 而非 unique：复仇形态会剥掉 unique，但它该保持出身阶位的节奏。 */
    function baseSkillCooldown(enemy) {
        const id = String((enemy && enemy.id) || "");
        if (id.includes("_king")) return 4;
        if (id.includes("_prince") || id.includes("_princess")) return 3;
        return 2;
    }
    function executeEnemySkill(enemy, skill) {
        if (!enemy || !skill || enemy.hp <= 0 || !GAME.battleActive) return;
        enemy.mp = Math.max(0, enemy.mp - Number(skill.mpCost || 0));
        /* 放招即进冷却：默认按阶位分层（见 baseSkillCooldown），技能自带 cooldown 覆盖；0 费被动不设冷却 */
        if (enemy._skillCd) {
            const sIdx = (enemy.skills || []).indexOf(skill);
            if (sIdx !== -1) enemy._skillCd[sIdx] = Number(skill.cooldown) > 0 ? Number(skill.cooldown) : (Number(skill.mpCost || 0) > 0 ? baseSkillCooldown(enemy) : 0);
        }
        GameLog.push(`${enemy.name} 使用了【${skill.name || "技能"}】`, "danger");
        const effect = String(skill.effect || "").toLowerCase();
        const hits = enemyAttackHits(enemy, skill);
        if (skill.damagePercent || skill.damagePercentMin || skill.damagePercentMax || skill.damagePercentEach) {
            for (let i = 0; i < hits; i++) {
                if (enemy.hp <= 0 || !GAME.battleActive) return;
                if (GAME.player.hp <= 0) return;
                let mult = 1;
                if (skill.damagePercentEach) mult = Number(skill.damagePercentEach) / 100;
                else if (skill.damagePercentMin && skill.damagePercentMax) mult = U.randInt(Number(skill.damagePercentMin), Number(skill.damagePercentMax)) / 100;
                else if (skill.damagePercent) mult = Number(skill.damagePercent) / 100;
                performEnemyAttack(enemy, mult, { ignoreDef: !!skill.ignoreDef, ignoreDefPercent: Number(skill.ignoreDefPercent) || 0, trueDamage: !!skill.trueDamage, damageType: skill.damageType });
                if (GAME.player.hp <= 0) return;
                /* 【修复】反弹/反击击杀攻击者后不再继续剩余段数 */
                if (enemy.hp <= 0 || !GAME.battleActive) return;
            }
        }
        if (skill.proc && skill.proc.status && Math.random() < Number(skill.proc.chance === undefined ? 1 : skill.proc.chance)) applyStatus(GAME.player, skill.proc.status, skill.proc.dur || 1, skill.proc);
        handleEnemyEffect(enemy, skill, effect);
    }
    function handleEnemyEffect(enemy, skill, effect) {
        const player = GAME.player;
        if (!effect) return;
        if (effect.includes("poison")) applyStatus(player, "poison", skill.dur || 5, {});
        if (effect.includes("burn")) applyStatus(player, "burn", skill.dur || 3, {});
        if (effect.includes("bleed")) applyStatus(player, "bleed", skill.dur || 5, {});
        if (effect.includes("stun")) applyStatus(player, "stun", skill.stunDur || skill.dur || 1, {});
        if (effect.includes("charm")) applyStatus(player, "charm", skill.dur || 2, {});
        if (effect.includes("fear")) applyStatus(player, "fear", skill.dur || 3, {});
        if (effect.includes("water")) applyStatus(player, "water", skill.dur || 3, {});
        if (effect.includes("debuff_player_atk_down")) applyStatus(player, "atkDown", skill.dur || 2, { percent: Number(skill.debuffPercent || 0.3) });
        if (effect.includes("debuff_player_crit_down")) applyStatus(player, "critDown", skill.dur || 2, { percent: Number(skill.debuffPercent || 0.5) });
        if (effect.includes("heavy_debuff_player_atk_down")) applyStatus(player, "atkDown", skill.dur || 3, { percent: Number(skill.debuffPercent || 0.4) });
        if (effect.includes("mp_zero_on_player")) { const lost = player.mp; player.mp = 0; if (lost > 0) GameFx.float("-" + lost + "🔵", "text-danger", player); GameLog.push("你的MP被清空！", "danger"); GameFx.dirty("player"); }
        if (effect.includes("steal_mp")) {
            const pct = Number(skill.percent || skill.stealPercent || 0.2);
            const stolen = Math.round(player.mp * pct);
            player.mp -= stolen;
            enemy.mp = Math.min(enemy.mpMax, enemy.mp + stolen);
            if (stolen > 0) GameFx.float("-" + stolen + "🔵", "text-danger", player);
            GameLog.push(`${enemy.name} 偷取了你 ${stolen} 点MP`, "danger");
            GameFx.dirty("player"); GameFx.dirty("enemies");
        }
        if (effect.includes("steal_mp_to_hp_and_damage")) {
            const pct = Number(skill.stealPercent || 0.3);
            const stolen = Math.round(player.mp * pct);
            player.mp -= stolen;
            enemy.hp = U.clamp(enemy.hp + stolen, 0, enemy.hpMax);
            if (stolen > 0) GameFx.float("-" + stolen + "🔵", "text-danger", player);
            GameLog.push(`${enemy.name} 偷取了你 ${stolen} 点MP并恢复生命`, "danger");
            GameFx.dirty("player"); GameFx.dirty("enemies");
        }
        /* 以下是敌人对自身/友方的增益：fresh 标记，跳过本回合末首次递减 */
        if (effect.includes("self_heal_percent_per_turn") || effect.includes("self_regen_percent_per_turn")) applyStatus(enemy, "regen", skill.dur || 3, { percent: Number(skill.healPercentPerTurn || skill.healPercent || 0.1) }, { fresh: true });
        if (effect.includes("self_heal_percent_and_attack_up")) {
            healActor(enemy, Math.round(enemy.hpMax * Number(skill.healPercent || 0.3)));
            applyStatus(enemy, "atkUp", skill.dur || 2, { percent: Number(skill.atkUpPercent || 0.2) }, { fresh: true });
        }
        if (effect.includes("self_heal_percent_and_cure_one_status")) { healActor(enemy, Math.round(enemy.hpMax * Number(skill.healPercent || 0.3))); cleanseStatuses(enemy, 1); }
        if (effect.includes("full_heal_once_when_below_20pct")) {
            if (!enemy._fullHealUsed && enemy.hp / enemy.hpMax <= 0.2) {
                enemy._fullHealUsed = true;
                enemy.hp = enemy.hpMax;
                GameLog.push(`${enemy.name} 发动重生，恢复全部生命！`, "danger");
                GameFx.dirty("enemies");
            }
        }
        if (effect.includes("self_def_up_and_shield_and_heal")) {
            applyStatus(enemy, "defUp", skill.dur || 2, { percent: Number(skill.defUpPercent || 0.5) }, { fresh: true });
            applyStatus(enemy, "shield", skill.dur || 2, { value: Math.round(enemy.hpMax * Number(skill.shieldPercent || 0.3)) }, { fresh: true });
            healActor(enemy, Math.round(enemy.hpMax * Number(skill.healPercent || 0.2)));
        }
        if (effect.includes("ally_shield_all")) {
            GAME.enemies.forEach((e) => { if (e.hp > 0) applyStatus(e, "shield", 2, { value: Math.round(e.hpMax * Number(skill.shieldPercentOfMax || 0.5)) }, { fresh: true }); });
        }
        if (effect.includes("damage_reduce_and_reflect")) {
            applyStatus(enemy, "damageReduce", skill.dur || 3, { percent: Number(skill.reducePercent || 0.5) }, { fresh: true });
            applyStatus(enemy, "reflect", skill.dur || 3, { percent: Number(skill.reflectPercent || 0.2) }, { fresh: true });
        }
        /* 纯反伤光环：只挂反弹、不送减伤。反伤与减伤拆成两把独立的尺，
           「它在反弹」与「它在硬吃」就可以分别出现在不同的敌人身上 */
        if (effect.includes("reflect_aura")) {
            applyStatus(enemy, "reflect", skill.dur || 3, { percent: Number(skill.reflectPercent || 0.2) }, { fresh: true });
        }
        if (effect.includes("counter_on_hit")) applyStatus(enemy, "counter", 99, { chance: Number(skill.chance || 1), damagePercentOfAtk: 0.2 }, { fresh: true });
        if (effect.includes("get_temp_def_percent_on_hit")) applyStatus(enemy, "defUp", skill.dur || 1, { percent: Number(skill.percent || 0.5) }, { fresh: true });
        if (effect.includes("atk_up_on_get_hit")) applyStatus(enemy, "atkUp", 2, { percent: Number(skill.percent || 0.1) }, { fresh: true });
        if (effect.includes("atk_double_when_hp_below_30pct")) {
            if (!enemy._awakened && enemy.hp / enemy.hpMax <= 0.3) {
                enemy._awakened = true;
                enemy.atk *= 2;
                GameLog.push(`${enemy.name} 觉醒了！攻击力大幅提升！`, "danger");
            }
        }
        if (effect.includes("transform_to_true_dragon")) {
            if (!enemy._transformed && enemy.hp / enemy.hpMax <= 0.1) {
                enemy._transformed = true;
                enemy.name = "真龙·龙王";
                enemy.emoji = "🐲";
                enemy.atk = Math.round(enemy.atk * 1.5);
                enemy.def = Math.round(enemy.def * 1.3);
                enemy.crit = U.clamp(enemy.crit + 0.2, 0, 0.95);
                healActor(enemy, Math.round(enemy.hpMax * 0.2));
                GameLog.push("龙王化为真龙形态！天地变色！", "danger");
                GameFx.dirty("enemies");
            }
        }
        if (effect.includes("enter_chaos_state")) {
            applyStatus(enemy, "damageReduce", skill.dur || 2, { percent: Number(skill.reduceDamagePercent || 0.5) }, { fresh: true });
            applyStatus(enemy, "flameField", skill.dur || 2, { percent: Number(skill.perTurnDamagePercent || 5) / 100 }, { fresh: true });
        }
        if (effect.includes("field_burn")) applyStatus(player, "flameField", skill.dur || 3, { percent: Number(skill.playerHpPercentLossPerTurn || 0.1) });
        if (effect.includes("double_attack_next_two_turns")) applyStatus(enemy, "doubleAttack", 2, {}, { fresh: true });
        if (effect.includes("summon") || effect.includes("spawn")) summonUnits(enemy, skill);
        if (effect.includes("steal_card")) stealCardFromPlayer(enemy);
        if (effect.includes("self_immunity")) applyStatus(enemy, "immune", skill.immunityTurns || skill.dur || 3, { count: 99 }, { fresh: true });
        if (effect.includes("cleanse_player_and_permanent")) {
            cleanseStatuses(player, true);
            /* 首领的永久庇护也要吃稀有度预算：她们每场开战灵力回满，不封顶就是一条能反复打的挂机线。
               restoreFull=false——「带来永久增益」不该顺手把血蓝回满，和永久卡同一条口径 */
            const g = applyPermanentBundle(
                { atkUpPercent: Number(skill.atkUpPercent || 0.1), defUpPercent: Number(skill.defUpPercent || 0.1) },
                false,
                { source: "cleanse:" + enemy.id, rarity: skill.permRarity || "blue" }
            ) || {};
            const ups = [];
            if (g.atk) ups.push(`攻 +${g.atk}`);
            if (g.def) ups.push(`防 +${g.def}`);
            GameLog.push(`${enemy.name} 为你解除负面${ups.length ? "并带来永久增益：" + ups.join("、") : (g.limited ? "——她的永久庇护整局已经到了上限" : "")}`, "success");
        }
        if (effect.includes("eat_player_hp_to_shield_and_damage")) {
            const taken = Math.round(player.hp * Number(skill.shieldPercentOfPlayerHp || 0.3));
            player.hp -= taken;
            applyStatus(enemy, "shield", 2, { value: taken });
            GameLog.push(`${enemy.name} 吞噬了你 ${taken} 点生命并形成护盾`, "danger");
            GameFx.dirty("player"); GameFx.dirty("enemies");
        }
        if (effect.includes("revive_and_heal_allsheep")) {
            GAME.enemies.forEach((e) => { if (e.hp > 0 && e.id.includes("sheep")) healActor(e, Math.round(e.hpMax * 0.3)); });
            GameLog.push("羊族力量复苏，全体羊族敌人恢复生命！", "danger");
        }
        if (effect.includes("morning_crow")) GameLog.push(`${enemy.name} 发出清晨啼叫`, "info");
    }
    /* ---------- 召唤物：归属标记 + 单召唤者上限 ---------- */
    const SUMMON_ALIVE_CAP = 3;    /* 同一召唤者场上同时存活的召唤物上限 */
    const SUMMON_TOTAL_CAP = 6;    /* 同一召唤者本局累计召唤上限：堵住「杀不完」的无限续摊 */
    /* 减法防御下，低攻援军打在高防玩家身上会一路撞 5% 保底：鼠队长/羊妖召出来等于没召。
       这里让援军吃一口召唤者的妖力，并把分身从「一碰就碎」抬到能撑过一次出手 */
    const SUMMON_ATK_INHERIT = 0.25;
    const SUMMON_HP_BONUS = 0.15;
    const CLONE_HP_RATIO = 0.35;
    const CLONE_MP_RATIO = 0.35;
    const summonerKey = (e) => (e && (e._instanceId || e.id)) || "";
    function isSummonUnit(e) { return !!(e && e._summonedBy); }
    /* 召技识别与 handleEnemyEffect 的派发口径保持一致（effect 含 summon / spawn） */
    function summonSkillOf(skill) {
        const eff = String((skill && skill.effect) || "").toLowerCase();
        return (eff.includes("summon") || eff.includes("spawn")) ? skill : null;
    }
    function aliveSummonsOf(enemy) {
        const k = summonerKey(enemy);
        return GAME.enemies.filter((e) => e._summonedBy === k && e.hp > 0).length;
    }
    /* 封顶后这技直接不进 AI 候选：MP 不白扣，敌人改打别的，战斗不会被拖成消耗战 */
    function summonBlocked(enemy, skill) {
        if (!summonSkillOf(skill)) return false;
        return aliveSummonsOf(enemy) >= SUMMON_ALIVE_CAP || (enemy._summonTotal || 0) >= SUMMON_TOTAL_CAP;
    }
    function summonUnits(enemy, skill) {
        const maxEnemies = 8;
        if (GAME.enemies.length >= maxEnemies) { GameLog.push("战场已满，无法召唤更多敌人", "info"); return; }
        let summonId = skill.summon;
        let count = Number(skill.summonCount || skill.clones || 1);
        if (!summonId) {
            if (enemy.id === "rat_prince") { summonId = "rat_captain"; count = 3; }
            else if (enemy.id === "sheep_captain") { summonId = "sheep_demon"; count = 2; }
            else if (enemy.id === "sheep_king") { summonId = "sheep_captain"; count = 2; }
            else if (enemy.id === "dog_king") { summonId = "dog_captain"; count = 3; }
            else if (enemy.id.includes("monkey")) { spawnClones(enemy, count || 2); return; }
            else return;
        }
        const template = GAME.data.enemies.find((e) => e.id === summonId);
        if (!template) return;
        count = Math.min(count, maxEnemies - GAME.enemies.length, SUMMON_ALIVE_CAP - aliveSummonsOf(enemy), SUMMON_TOTAL_CAP - (enemy._summonTotal || 0));
        if (count <= 0) return;
        enemy._summonTotal = (enemy._summonTotal || 0) + count;
        for (let i = 0; i < count; i++) {
            const unit = U.deepClone(template);
            unit.hp = unit.hpMax; unit.mp = unit.mpMax; unit.statuses = {};
            unit._skillCd = (unit.skills || []).map(() => 0);
            unit._instanceId = unit.id + "_summon_" + Date.now() + "_" + i;
            unit._summonedBy = summonerKey(enemy);
            unit._summonId = enemy.id;
            unit._spawnPending = true;
            if (!template.unique) applyChapterScale(unit, chapterScaleFor(template.id));
            unit.hpMax = Math.max(1, Math.round(unit.hpMax * (1 + SUMMON_HP_BONUS)));
            unit.hp = unit.hpMax;
            unit.atk = Math.max(1, Math.round(unit.atk + enemy.atk * SUMMON_ATK_INHERIT));
            GAME.enemies.push(unit);
        }
        GameLog.push(`${enemy.name} 召唤了 ${count} 个 ${template.name}！`, "danger");
        GameFx.fx("summon", enemy);
        GameFx.dirty("enemies");
    }
    function spawnClones(enemy, count = 1) {
        const maxEnemies = 8;
        count = Math.min(count, maxEnemies - GAME.enemies.length, SUMMON_ALIVE_CAP - aliveSummonsOf(enemy), SUMMON_TOTAL_CAP - (enemy._summonTotal || 0));
        if (count <= 0) return;
        enemy._summonTotal = (enemy._summonTotal || 0) + count;
        for (let i = 0; i < count; i++) {
            const clone = U.deepClone(enemy);
            clone._instanceId = enemy.id + "_clone_" + Date.now() + "_" + i;
            clone._summonedBy = summonerKey(enemy);
            clone._summonId = enemy.id;
            clone.name = enemy.name + "分身";
            clone.hpMax = Math.round(enemy.hpMax * CLONE_HP_RATIO); clone.hp = clone.hpMax;
            clone.mp = Math.round(enemy.mpMax * CLONE_MP_RATIO);
            clone.expReward = Math.round(enemy.expReward * 0.2);
            clone.unique = false; clone.statuses = {};
            clone._spawnPending = true;
            clone._skillCd = (clone.skills || []).map(() => 0);
            GAME.enemies.push(clone);
        }
        GameLog.push(`${enemy.name} 分裂出 ${count} 个分身！`, "danger");
        GameFx.fx("clone", enemy);
        GameFx.dirty("enemies");
    }

    /* =========================================================
     * 战斗生命周期
     * ========================================================= */
    /* 老档（没有游标字段）按旧口径反推一次：第一个还活着的王所在的章 */
    function deriveChapterIndex() {
        const order = C.CHAPTER_ORDER;
        for (let i = 0; i < order.length; i++) {
            if (!GAME.deadUniques.includes(order[i] + "_king")) return i + 1;
        }
        return order.length + 1;
    }
    /* 章节真源是游标，不再是「哪位王还活着」：王已经不守门了（他可以被打死在本界，也可以被掌柜放过去所），
       所以 deadUniques 与「你在第几章」彻底脱钩；老档缺字段时反推一次就地固化 */
    function currentChapterIndex() {
        if (!(Number(GAME.chapterIndex) >= 1)) GAME.chapterIndex = deriveChapterIndex();
        return Math.min(Math.max(Number(GAME.chapterIndex), 1), C.CHAPTER_ORDER.length + 1);
    }
    /* 唯一的推进入口：掌柜复命开路 */
    function advanceChapterIndex() {
        const next = Math.min(currentChapterIndex() + 1, C.CHAPTER_ORDER.length + 1);
        GAME.chapterIndex = next;
        GAME.chapterProgress = 0;
        if (root.GameFx) root.GameFx.dirty("progress");
        return next;
    }
    function currentZone() {
        const idx = currentChapterIndex();
        if (idx > C.CHAPTER_ORDER.length) return 4;
        return C.CHAPTER_META[C.CHAPTER_ORDER[idx - 1]].zone;
    }

    /* 本章可用敌人：按生肖归属过滤 + 「太弱别来刷这一章」的下界（±2 宽容），已死亡的 unique 不再出现。
     * 上界已经不在这里管了——它当年的作用是防回刷，可单行道本就回不去旧图，结果只把玩家站着的这张图在
     * 第四章之后封成空图。限流交给 gamemap 的 ROAM_QUOTA（每章每档猎满即绝迹），等级窗只留下界 */
    function chapterEnemyPool(zid) {
        const meta = C.CHAPTER_META[zid];
        if (!meta) return [];
        const level = GAME.player ? GAME.player.level : 1;
        const caveLeader = GAME.mapState && GAME.mapState[zid] && GAME.mapState[zid].c1
            ? GAME.mapState[zid].c1.leaderId : "";
        return GAME.data.enemies.filter((e) => {
            if (e.id === caveLeader) return false;
            if (e.zodiac !== meta.zh) return false;
            if (e.unique && GAME.deadUniques.includes(e.id)) return false;
            /* unique 两头都不看等级窗：主线不焊死是底线，而限流已经交给 gamemap 的分档额度。
               更要紧的是「过所王」站在别章的图上，按本章池子找他等于把他误拒 */
            if (e.unique) return true;
            const range = e.lvlRange || [1, 20];
            return level >= range[0] - 2;
        });
    }

    /* 遭遇权重：前期多杂兵，打过 2 场后领袖/队长概率上升，王在本章「在册领袖」全部倒下后几乎必出。
       辰龙没有公主，写死「王子+公主两位」会让终章的王永远只拿到半档权重；
       而数据里一位领袖都没有的章（精简夹具）只能按 deadUniques 的记账判断，所以留 anyLeaderDead 兜底。 */
    function chapterEnemyWeights(pool, zid) {
        const battlesInChapter = GAME.chapterProgress || 0;
        const aliveGate = ["prince", "princess"].filter((t) => GAME.data.enemies.some((e) => e.id === zid + "_" + t)
            && !GAME.deadUniques.includes(zid + "_" + t));
        const anyLeaderDead = ["prince", "princess"].some((t) => GAME.deadUniques.includes(zid + "_" + t));
        const captainFought = battlesInChapter >= 2;
        return pool.map((e) => {
            let w = 1;
            if (e.id.includes("_king")) {
                if (!anyLeaderDead) w = 0.5;
                else w = aliveGate.length ? 50 : 100;
            } else if (e.id.includes("_prince") || e.id.includes("_princess")) {
                w = captainFought ? 8 : 1;
            } else if (e.id.includes("_captain")) {
                w = captainFought ? 3 : 1;
            } else if (e.id.includes("_demon")) {
                w = battlesInChapter < 3 ? 3 : 1.5;
            } else {
                w = battlesInChapter < 2 ? 4 : 0.8;
            }
            return w;
        });
    }

    function pickChapterEnemy(zid) {
        const pool = chapterEnemyPool(zid);
        if (!pool.length) return null;
        return U.weightedPick(pool, chapterEnemyWeights(pool, zid));
    }

    function caveBattleBlocked() {
        return !!(root.GameMap && root.GameMap.caveInfo && root.GameMap.caveInfo().active);
    }

    function startBattleAuto() {
        if (caveBattleBlocked()) {
            GameLog.push("🚪 妖洞封着退路，不能另开遭遇；先战胜洞内对手或回到洞外。", "warning", { toast: true });
            return;
        }
        const level = GAME.player.level;
        const idx = currentChapterIndex();
        const allDone = idx > C.CHAPTER_ORDER.length;
        if (allDone) {
            GameLog.push("所有章节已通关！自由战斗模式开启。", "success");
            const candidates = GAME.data.enemies.filter((e) => {
                if (e.unique && GAME.deadUniques.includes(e.id)) return false;
                return level >= e.lvlRange[0] && level <= e.lvlRange[1];
            });
            if (!candidates.length) { GameLog.push("当前等级没有合适敌人。", "info"); return; }
            const def = U.weightedPick(candidates);
            startBattleWithEnemy(U.deepClone(def), {});
            return;
        }
        const currentZid = C.CHAPTER_ORDER[idx - 1];
        const meta = C.CHAPTER_META[currentZid];
        GAME.chapterZodiac = currentZid;
        const def = pickChapterEnemy(currentZid);
        if (!def) { GameLog.push(`当前等级没有适合 ${meta.name} 章节的敌人，请提升等级。`, "info"); return; }
        if (!GAME.chapterProgress) GAME.chapterProgress = 0;
        GAME.chapterProgress++;
        GAME.mapEncounter = null; // 非地图遭遇：不清理任何格子
        startBattleWithEnemy(U.deepClone(def), {});
    }

    /* =========================================================
     * 📨 点名叫阵：花一封请战帖，从本章在册的对手里指名那一位。
     *   买的不是一场仗（🎲 那颗本来就免费随机抽），是「练哪一手由我挑」——绕过 `chapterEnemyWeights`
     *   那张权重表，想跟队长练就跟队长练，不必先熬两场。
     *   ⚠️ 结算与 🎲 那一颗同一条底：`mapEncounter = null` ⇒ 不清点位、不计本章击杀、推不了图，
     *      场次账 `chapterProgress` 照旧抬一格（抬它是为了让「本章已交手 N 场」那句读数不说谎）。
     *   ⚠️ 名单剔掉 unique（领袖与王）：那两位是推章的路，一封帖就能请下来等于抄近路。
     *   ⚠️ 帖账只有这一处扣（收在 GameMap 的 letterAdd）；ui.js 只念结果，不翻 GAME.bag 那本账。
     * ========================================================= */
    function calloutRoster() {
        const idx = currentChapterIndex();
        const level = GAME.player ? GAME.player.level : 1;
        if (idx > C.CHAPTER_ORDER.length) {
            /* 通章之后的自由战斗：与 startBattleAuto 的候选同一把尺（等级窗两头都看），同样剔掉 unique */
            return GAME.data.enemies.filter((e) => !e.unique && e.lvlRange
                && level >= e.lvlRange[0] && level <= e.lvlRange[1]);
        }
        return chapterEnemyPool(C.CHAPTER_ORDER[idx - 1]).filter((e) => !e.unique);
    }

    function startBattleNamed(enemyId) {
        if (GAME.battleActive) return "busy";
        if (caveBattleBlocked()) return "cave";
        if (!GAME.bag || !(Number(GAME.bag.letter) > 0)) return "empty";
        const def = calloutRoster().filter((e) => e.id === enemyId)[0];
        if (!def) return "noPool";
        GAME.bag.letter = Number(GAME.bag.letter) - 1;
        const idx = currentChapterIndex();
        if (idx <= C.CHAPTER_ORDER.length) GAME.chapterZodiac = C.CHAPTER_ORDER[idx - 1];
        GAME.chapterProgress = (GAME.chapterProgress || 0) + 1;
        GAME.mapEncounter = null; // 非地图遭遇：不清理任何格子
        const L = (root.GameMapData && root.GameMapData.LETTER) || {};
        /* 不带 toast：battle.js 这一族的 toast 只留给"你点了却没反应"的拒绝（tests/core.test.cjs 那条尺）。
           递成了紧接着就是战斗界面起，那本身就是反馈；没递成的三种下场由 ui.js 那颗钮念，都带 toast。 */
        GameLog.push(String(L.use || "📨 你把战书递给了{name}。").replace("{name}", def.name), "purple");
        startBattleWithEnemy(U.deepClone(def), {});
        if (root.GameUI && root.GameUI.syncCallout) root.GameUI.syncCallout();
        if (root.saveGame) root.saveGame(true);
        return "ok";
    }

    /* =========================================================
     * 地图遭遇：走到敌人格子上开战
     * ========================================================= */
    /* 王座结界：该章「实际存在」的领袖全部倒下才放行（辰龙章没有公主，不能按两位算） */
    function isKingUnlocked(zid) {
        const leaders = [zid + "_prince", zid + "_princess"].filter((id) => GAME.data.enemies.some((e) => e.id === id));
        return leaders.every((id) => GAME.deadUniques.includes(id));
    }

    /* 等级风险确认：弹窗是异步的，所以「要问谁」得留在模块里，等 UI 回答再决定开不开战 */
    let pendingLevelChallenge = null;
    /* 刚摇过头就一遍遍弹窗，比原来的静默更烦人——王座常常就压在必经之路上 */
    const DECLINE_COOLDOWN_MS = 6000;
    let declinedAt = { id: null, at: 0 };
    function levelChallengeInfo(def, zid, ctx) {
        const range = def.lvlRange || [1, 20];
        const lv = Number(GAME.player && GAME.player.level) || 1;
        const need = Math.max(1, range[0] - 2);
        return {
            name: def.name, id: def.id, zid, level: lv, need,
            gap: Math.max(0, need - lv),
            exp: Number(def.expReward) || 0,
            exiled: !!(ctx && ctx.exiledKing),
            crown: /_king$/.test(def.id) ? "👑" : (/_prince$/.test(def.id) ? "🤴" : "👸")
        };
    }

    /* =========================================================
     * ✊ 猜拳：克制环、赌局名单、那一个 pending 全在这一节，只写一遍
     * （2026-10-07，作者拍「2+3+5」：个别野怪开战前邀一手，赢的开局多摸一张；
     *   三只小怪赌的是让路；🐢 渚龟那一份话皮住 mapdata、走同一副手势盘）
     * ========================================================= */
    const GESTURES = {
        fist: { emoji: "✊", label: "拳", beats: "claw" },    /* 拳砸爪 */
        claw: { emoji: "✌", label: "爪", beats: "palm" },    /* 爪裂掌 */
        palm: { emoji: "✋", label: "掌", beats: "fist" }     /* 掌掩拳 */
    };
    const judgeGesture = (you, it) => (!GESTURES[you] || !GESTURES[it] ? null
        : you === it ? 0 : GESTURES[you].beats === it ? 1 : -1);
    /* ✊ 三局两胜（2026-10-22 作者拍，只管界兽那一手）：一局定胜负时平局吃掉 1/3 的开口，
       而界兽那一手一界一只只有一次——白按一次就等于那一只从此不再邀你。
       口径：平局不记分，谁先拿下两局谁收口；五手是上限（不然一屏平局能把人挂在 static 弹窗里出不去），
       打满五手还没人拿下两局就按拿下的局数判，同分才算平。
       赔率是算出来的不是感觉出来的：3^5=243 条手序穷举，P(赢)=P(输)=111/243≈45.7%，P(平)=21/243≈8.6%，
       对一局那一版的 1/3——尺在 core.test「✊ 三局两胜的收口规矩」那两条里。 */
    const MATCH_WINS = 2, MATCH_CAP = 5;
    function judgeMatch(hands) {
        let you = 0, it = 0;
        for (let i = 0; i < hands.length; i++) {
            if (hands[i] > 0) you++; else if (hands[i] < 0) it++;
            if (you >= MATCH_WINS || it >= MATCH_WINS)
                return { you, it, hands: i + 1, verdict: you > it ? 1 : -1, finished: true };
        }
        if (hands.length >= MATCH_CAP)
            return { you, it, hands: hands.length, verdict: you > it ? 1 : you < it ? -1 : 0, finished: true };
        return { you, it, hands: hands.length, verdict: 0, finished: false };
    }
    /* 敌方出手走 Math.random，不走种子：这一手值钱的地方就是猜不到。
       做成"同一只回回同样出手"，玩家背下来就变成刷点——那是拿可复现性换掉玩法本身。
       2026-10-23 作者拍「只锁第一手」后，这一条只有一个例外，且只管第一手：
       见 resolveGamble 里 pend.req.tell 那一句，它是全项目唯一的开口 */
    function enemyGesture() {
        const keys = Object.keys(GESTURES);
        return keys[Math.floor(Math.random() * keys.length)];
    }
    /* 谁接这一手、赌什么：逐只点名。只许点普通野怪——unique 那三十五位（王／王子／公主）
       各带一段开场剧情与信物，插一段猜拳等于把主线的结算顺序改到赌局之后（名单尺在 rules.test，真跑那一条在 core.test） */
    const GAMBLE = {
        monkey_normal: { stake: "yield", ask: "🐒 普通猕猴把三枚骨牌一推：「猜一手。猜赢了，这条道我今天不拦。」" },
        rabbit_normal: { stake: "yield", ask: "🐇 普通野兔竖起一只耳朵：「三下就定。我输了就认，反正我也打不过你。」" },
        pig_demon: { stake: "yield", ask: "🐖 普通猪妖抱了抱拳：「手气说话——你赢一手，我这就滚回窝里。」" },
        rat_captain: { stake: "draw", ask: "🐭 鼠队长抖出三颗骰子又收回去：「来一手。赢的开局多摸一张，输的别说我抢你。」" },
        monkey_captain: { stake: "draw", ask: "🐒 猴队长咧嘴：「我的地盘也允许赌。先说好，输了那一手算我先动。」" },
        chicken_captain: { stake: "draw", ask: "🐓 鸡队长抬起一只爪子：「爪在我这边，你出掌稳些。」——它说这话时爪子换了三次" }
    };
    /* 弹窗只有一副，所以"挂着不许叠第二问""答过一次不许再答第二次"这两条规矩也只写一遍。
       2026-10-22 加三局两胜之后，收弹窗这件事也归这一节管：整场没打完之前盘必须挂着，
       由 UI 的按钮点击去 hide 会在同一拍里 hide→show 打架（Bootstrap 那个已知毛病），所以按钮只交牌。 */
    let pendingGamble = null;
    function openGamble(req) {
        if (pendingGamble) {
            GameLog.push("眼前那一猜还没出手呢——手势只有一份。", "info", { toast: true });
            return false;
        }
        const ask = root.GameUI && root.GameUI.askGamble;
        if (!ask) return false;         /* 没有 UI 层：这一手不赌，调用方按原路继续，绝不留没人应答的询问 */
        /* ✊ 签名出手那一句由这一层念出去（2026-10-23 作者拍「只锁第一手」）：盘和手势名都在这节里，
           调用方只管把 mapdata 那一式的键递进来。背不出来的规矩等于暗箱，所以第一手必出什么必须当场写明 */
        const told = GESTURES[req.tell] ? req.tell : null;
        const shown = told ? Object.assign({}, req, {
            stake: `${req.stake || ""}它这一手有规矩：第一只伸出来的必是 ${gestureName(told)}——只有第一手，往后 ${MATCH_CAP - 1} 手照旧没规矩。`
        }) : req;
        pendingGamble = { req: shown, hands: [], bestOf: Number(req.bestOf) || 1 };
        ask(shown);
        return true;
    }
    const gestureName = (k) => (GESTURES[k] ? GESTURES[k].emoji + GESTURES[k].label : "那一只手");
    const closeGamble = () => { if (root.GameUI && root.GameUI.closeGamble) root.GameUI.closeGamble(); };
    /* 三局两胜的中间那一行：把刚打完这一手与比分写回弹窗，问下一手 */
    function matchAskLine(req, m, v, you, it) {
        const one = v > 0 ? "你拿下一局" : v < 0 ? "它拿下一局" : "同一只手，这一局不记分";
        return Object.assign({}, req, {
            title: `${req.title || "✊ 先来一手？"}（第 ${m.hands + 1} / 最多 ${MATCH_CAP} 手）`,
            ask: `第 ${m.hands} 手：你出${gestureName(you)}、它出${gestureName(it)}——${one}。`
                + `目前你 ${m.you} : ${m.it}，先拿下 ${MATCH_WINS} 局的赢。`
        });
    }
    function resolveGamble(gesture) {
        const pend = pendingGamble;
        if (!pend) return false;
        if (!GESTURES[gesture]) {
            pendingGamble = null;   /* 盘外的手一律作废整场：不许留一手挂在盘上的哑账 */
            closeGamble();          /* 作废就得收窗：这副弹窗没有「关掉」的出口，留着等于把玩家锁在一副没人应答的盘前 */
            GameLog.push("那一只手不在盘上，这一猜不算。", "info");
            return false;
        }
        /* ✊ 签名出手（2026-10-23 作者拍「只锁第一手」）：界兽那两张石字辈的脸，第一手必出它那一式，
           第二手起照旧真随机——背得下第一手，背不下整场。盘外的 tell 值一律当没声明，宁回落不硬吃 */
        const it = (!pend.hands.length && GESTURES[pend.req.tell]) ? pend.req.tell : enemyGesture();
        const verdict = judgeGesture(gesture, it);
        if (pend.bestOf > 1) {
            pend.hands.push(verdict);
            const m = judgeMatch(pend.hands);
            if (!m.finished) {
                const ask = root.GameUI && root.GameUI.askGamble;
                if (ask) ask(matchAskLine(pend.req, m, verdict, gesture, it));
                return true;
            }
            pendingGamble = null;
            closeGamble();
            if (pend.req.onAnswer) pend.req.onAnswer(m.verdict, gesture, it, m);
            else answerEnemyGamble(pend.req, m.verdict, gesture, it);
            return true;
        }
        pendingGamble = null;
        closeGamble();
        if (pend.req.onAnswer) pend.req.onAnswer(verdict, gesture, it);
        else answerEnemyGamble(pend.req, verdict, gesture, it);
        return true;
    }
    function answerEnemyGamble(req, verdict, you, it) {
        const def = req.def, ctx = req.ctx, spec = req.spec;
        const vs = `你出${gestureName(you)}、它出${gestureName(it)}`;
        /* 每只一界只赌一次：答过就不再问（旗标只在实体上，重进本界重建就作废，与蹲看同一口径） */
        if (root.GameMap && root.GameMap.markGambled) root.GameMap.markGambled(ctx.entityId);
        if (verdict > 0 && spec.stake === "yield") {
            if (root.GameMap && root.GameMap.markGambledAway) root.GameMap.markGambledAway(ctx.entityId);
            GameLog.push(`✊ ${vs}——${def.name}把路让开了。它人还站在那儿，只是这一界不再拦你；出了本界再回来，它照旧挡道。`, "info", { toast: true });
            return;
        }
        const stake = verdict > 0 ? 1 : verdict < 0 ? -1 : 0;
        GameLog.push(stake > 0 ? `✊ ${vs}——你赢了一手：这一战开局多摸一张。`
            : stake < 0 ? `✊ ${vs}——它抢了一手：这一战开局你少摸一张。`
                : `✊ ${vs}——同一只手。这一战照原样开打。`, "info", { toast: true });
        const rearm = root.GameMap && root.GameMap.rearmEncounter;
        /* 不重新登记就等于打一场不记账的战斗（与等级风险确认那一条同一个道理） */
        if (rearm && !rearm(ctx.entityId)) {
            GameLog.push("等你回神，那位置上的对手已经不在了。", "info", { toast: true });
            return;
        }
        startBattleOnMap(def.id, Object.assign({}, ctx, { gambleStake: stake, gambleDecided: true }));
    }
    /* 能不能赌：普通遭遇才赌。镇洞妖的门票是那把刚花掉的铜钥、复仇体带着自己的账、
       过所王是上一界押到这条道上的——往这三支里插一段"要不要打"都会改乱它们的结算 */
    function gambleSpecFor(def, ctx) {
        const spec = def && !def.unique && GAMBLE[def.id];
        /* 🕸️ 伏击是踩响的：围击当场开打，不先弹猜拳 */
        if (!spec || !ctx || ctx.ambush || ctx.cave || !ctx.entityId || ctx.gambleDecided) return null;
        if (ctx.doorGuard || ctx.revengeOnly || ctx.revengeId || ctx.exiledKing) return null;
        const gate = root.GameMap && root.GameMap.gambleGate;
        return gate && gate(ctx.entityId) ? spec : null;
    }

    /* =========================================================
     * 🕯 过所的活路：「听他说完」那一支
     * 作者拍「两种打法，结算不同」：踏过去＝今天原样（杀掉、信物、宽恕/斩杀一幕）；
     * 听完＝站足 N 个回合不取他性命，他把话说完就把道让开——零新存档字段，
     * 结清走的还是杀掉他那一行（GAME.wanderingKing 置空），🚩 点位靠重建规则自己消失。
     * 代价写在按钮上：这一界从此再没有这位王，信物、图鉴那一格、真结局的十二枚宽恕都没了。
     * ========================================================= */
    /* 让路时递过来的那份干粮：与道旁行囊同一档（heal/mana 各 30%），刻意低于 🕸 暗格那份
       ——暗格买的是"被围住还能站着"，这里买的是"你没赢，但你也没白挨打" */
    const HEAR_REWARD = { healPercent: 0.3, manaPercent: 0.3 };
    /* 回合数由剧情卡递进来（段数现读，真源在 story.js 的 hearRoundsOf）；
       0 或读不出数的一律拒：白送一场"零回合站完"等于把欠账凭空抹掉 */
    function markHearExile(rounds) {
        const n = Number(rounds) || 0;
        if (n < 1 || !GAME.lastEnemyDef) return false;
        GAME.lastBattleOpts = Object.assign({}, GAME.lastBattleOpts || {}, { hearRounds: n });
        return true;
    }

    function startBattleOnMap(enemyId, ctx) {
        const def = GAME.data.enemies.find((e) => e.id === enemyId);
        if (!def) return false;
        if (def.unique && GAME.deadUniques.includes(def.id)) return false;
        const zid = (ctx && ctx.zid) || String(enemyId).split("_")[0];
        /* 过所王是上一界押到这条道上的王：这一界的领袖与他无关，拿本章结界拦他就是死锁 */
        if (enemyId.includes("_king") && !(ctx && ctx.exiledKing) && !isKingUnlocked(zid)) {
            /* 报"还差谁"要按本章实际存在的领袖说：辰龙没有公主，喊"先击败王子与公主"是一句办不到的要求。
               撞在锁上的王座是"点了没反应"的典型，日志框在全屏地图里看不见，所以走 toast。 */
            const guards = ["prince", "princess"]
                .filter((t) => GAME.data.enemies.some((e) => e.id === zid + "_" + t) && !GAME.deadUniques.includes(zid + "_" + t))
                .map((t) => (t === "prince" ? "王子" : "公主"));
            /* 🌀 方位那句只有一个出处（GameMap.pocketHint）：这一界把一位领袖押进了迷宫死兜，
               光报「还差谁」会让人在明处一遍遍过图——雾里的死路格子不点亮就永远看不见 */
            const where = root.GameMap && root.GameMap.pocketHint ? root.GameMap.pocketHint(zid) : "";
            GameLog.push(`👑 王座还被守卫结界护住——先击败${guards.join("与")}。${where}`, "info", { toast: true });
            return false;
        }
        /* 复仇体宿主与守门的镇洞妖不受本章等级池限制：前者是从上一张地图追过来的，
           后者的门票是玩家刚花掉的那把铜钥——把他挡在门外等于吞钥匙 */
        if (!(ctx && (ctx.revengeOnly || ctx.doorGuard || ctx.cave))) {
            const range = def.lvlRange || [1, 20];
            const lv = Number(GAME.player && GAME.player.level) || 1;
            const need = Math.max(1, range[0] - 2);
            if (def.unique) {
                /* 领袖与王一律不拦路：限流归野怪额度，主线归掌柜委托。他比你有分量时只问一句——
                   这一战什么时候打由你定，代价写清楚，打赢算你的。 */
                if (lv >= need || (ctx && ctx.force)) return beginMapBattle(def, zid, ctx);
                if (declinedAt.id === enemyId && Date.now() - declinedAt.at < DECLINE_COOLDOWN_MS) {
                    GameLog.push(`刚才不是退开了吗——【${def.name}】还站在原地，想清楚了再来。`, "info", { toast: true });
                    return false;
                }
                if (pendingLevelChallenge) {
                    GameLog.push("先答完眼前那一问——要不要应战还没定。", "info", { toast: true });
                    return false;
                }
                pendingLevelChallenge = { enemyId, ctx };
                const info = levelChallengeInfo(def, zid, ctx);
                const ask = root.GameUI && root.GameUI.askLevelChallenge;
                if (ask) ask(info);
                else {
                    pendingLevelChallenge = null;
                    GameLog.push(`${info.crown}【${def.name}】是 Lv.${need} 一带的对手，你现在 Lv.${lv}——他照样接战，只是这一战不好打。`, "info", { toast: true });
                }
                return false;
            }
            /* 非 unique 只剩「太弱」一个方向（上界已删）：不接战也得说清为什么不接，
               只写日志等于玩家踩了个空格子，还以为地图卡住了。
               注意别在这里清 pendingLevelChallenge——弹窗还挂着，清了它的按钮就成了哑按钮 */
            if (chapterEnemyPool(zid).indexOf(def) === -1) {
                GameLog.push(`【${def.name}】要 Lv.${need} 以上才肯接战，你现在 Lv.${lv}——先去别处练练。`, "info", { toast: true });
                return false;
            }
        }
        /* ✊ 猜拳那一手就挂在这里：它有两种收场——它让路（这一战根本不开）
           或者带着一份战果开打。只有 beginMapBattle 之前这一个位置同时管得住两支，
           挂在 startBattleWithEnemy 里面就只能管住后者，前者的旗标会全数落空 */
        const gspec = gambleSpecFor(def, ctx);
        if (gspec) {
            if (openGamble({
                kind: "enemy", def, ctx, spec: gspec,
                title: `${def.emoji || "👾"} ${def.name} 拦下了你：先来一手？`,
                ask: gspec.ask,
                stake: gspec.stake === "yield"
                    ? "赌注：赢——它这一界不再拦你；输——照原样开打，那一手它占的便宜你别想讨。"
                    : "赌注：赢——这一战你开局多摸一张；输——它抢一手，你开局少摸一张。平局什么都不变。"
            })) return false;
            /* 开口被拒有两种，只有那一种该放行：弹窗还挂着（眼前那一猜没出手，这一脚不算，
               否则等于一边欠着答案一边凭空多开一场）；还是根本没有 UI 层（纯核心环境，按原路继续） */
            if (pendingGamble) return false;
        }
        return beginMapBattle(def, zid, ctx);
    }

    /* 等级风险确认的答复：accept 才真开战，并赶在战斗前把地图点位重新登记上 */
    function respondLevelChallenge(accept) {
        const pend = pendingLevelChallenge;
        pendingLevelChallenge = null;
        if (!pend) return false;
        if (!accept) {
            declinedAt = { id: pend.enemyId, at: Date.now() };
            GameLog.push("你按下剑柄，退回雾里。", "info");
            return false;
        }
        const entId = pend.ctx && pend.ctx.entityId;
        const rearm = root.GameMap && root.GameMap.rearmEncounter;
        /* 不重新登记的话，收束时认不出这场战斗属于哪个点位：打赢了那位王还站在原地，可以再杀一遍 */
        if (rearm && !rearm(entId)) {
            GameLog.push("等你回神，那位置上的对手已经不在了。", "info", { toast: true });
            return false;
        }
        return startBattleOnMap(pend.enemyId, Object.assign({}, pend.ctx, { force: true }));
    }

    /* 🏮 十灯夜行（终章专属）：每有一盏本界灯没亮起，龙王的攻与防就浮 2%。
       线值刻意压低——十盏全灭也只 +20%，是「黑暗给他垫手」而不是「不去捡灯就别打」：
       软目标，不硬闸。灯账由 GameMap.lampDimming() 现算、经遭遇票 ctx.lampDark 递进来，
       战斗层不自己数灯（数灯要读地图实体与 opened 账，那是地图层的资产）。 */
    const LAMP_DARK_PERCENT = 0.02;

    function beginMapBattle(def, zid, ctx) {
        GAME.chapterZodiac = zid;
        GAME.mapEncounter = { zid, entityId: ctx && ctx.entityId, x: ctx && ctx.x, y: ctx && ctx.y, cave: !!(ctx && ctx.cave) };
        if (!(ctx && ctx.cave)) GAME.chapterProgress = (GAME.chapterProgress || 0) + 1;
        const inst = U.deepClone(def);
        if (ctx && ctx.cave) inst._caveNoFlee = true;
        /* 云渊之暗只压龙王一位：独居的虎、以及被逐出去的那位（ctx 里根本没有 lampDark）都不吃这条。
           缩放落在 deepClone 出来的这一份上——data.json 的底数一个字不动，重开战会按当时的暗层数重算。
           严票口径：只认真数字且不许为负——负数、字符串、NaN 都按「没这张票」处理，不报暗也不报满灯。 */
        const lampTicket = def.id === "dragon_king" && ctx && typeof ctx.lampDark === "number"
            && Number.isFinite(ctx.lampDark) && ctx.lampDark >= 0 ? Math.round(ctx.lampDark) : null;
        if (lampTicket > 0) {
            const mul = 1 + LAMP_DARK_PERCENT * lampTicket;
            inst.atk = Math.max(1, Math.round(inst.atk * mul));
            inst.def = Math.round(inst.def * mul);
            inst._lampDark = lampTicket;
            GameLog.push(`🌑 云渊之暗 ${lampTicket} 层：没亮的灯都成了龙王的幕布（攻与防各浮 ${Math.round(LAMP_DARK_PERCENT * 100 * lampTicket)}%）。`, "danger");
        } else if (lampTicket === 0) {
            GameLog.push("☀ 满界灯明：龙王的黑暗被你一盏一盏讨尽了，这一战他只剩一身直立鳞。", "info");
        }
        /* 📣 援兵：地图层认得出它是被喊来的那一只（旗标在实体与 st.roam 记录上，读档回来还是它），
           战斗层只接 ctx.back 这一枚票，不自己数怪——它不吃 ⚡，面板也比同族硬一截 */
        if (ctx && ctx.back) applyBackBuff(inst);
        startBattleWithEnemy(inst, {
            revengeId: ctx && ctx.revengeId, revengeOnly: !!(ctx && ctx.revengeOnly),
            cave: !!(ctx && ctx.cave),
            doorGuard: !!(ctx && ctx.doorGuard),
            ambush: !!(ctx && ctx.ambush),   /* 🕸️ 诱饵伏击的围击分组票：战斗层据此改走 createAmbushGroup */
            gambleStake: ctx && ctx.gambleStake,   /* ✊ 赌局的战果要跟着进场：不递这一枚，赢一手多摸一张是句空话 */
            firstStrike: !!(ctx && ctx.firstStrike),   /* 🏹 地形定先手：退无可退那一格递进来的起手加成 */
            terrain: ctx && ctx.terrain        /* D：你脚下是什么地，开场就带着什么伤 */
        });
        return true;
    }

    /* 章节缩放：小兵/精英的生命与攻击随出身章节线性增长，弥补玩家后期成长；
     * 防御不缩放——def/(def+100) 减免曲线会跟着放大小兵肉度，双重收益过强。Boss（unique）豁免 */
    const CHAPTER_SCALE_STEP = 0.15;
    function chapterScaleFor(enemyId) {
        const idx = C.CHAPTER_ORDER.indexOf(String(enemyId).split("_")[0]);
        return idx > 0 ? 1 + CHAPTER_SCALE_STEP * idx : 1;
    }
    function applyChapterScale(inst, scale) {
        if (!(scale > 1)) return;
        inst._chapterScale = scale;
        inst.hpMax = Math.max(1, Math.round(inst.hpMax * scale));
        inst.hp = inst.hpMax;
        inst.atk = Math.max(1, Math.round(inst.atk * scale));
    }

    /* 📣 援兵的面板上浮：倍数只有这一个出处，帮助文案那句「上浮 50%」与用例都读它。
       只抬生命与攻击（防御不抬，与上面的章节缩放同一条理由：def/(def+100) 那条曲线会被二次放大）。
       经验照数多给——这一仗玩家本来可以一脚踩过、现在必须拔剑，不补一句就成了「开了 ⚡ 反而越打越亏」 */
    const BACK_MUL = 1.5;
    function applyBackBuff(inst) {
        inst._backMul = BACK_MUL;
        inst.hpMax = Math.max(1, Math.round(inst.hpMax * BACK_MUL));
        inst.hp = inst.hpMax;
        inst.atk = Math.max(1, Math.round(inst.atk * BACK_MUL));
        inst.expReward = Math.round((Number(inst.expReward) || 0) * BACK_MUL);
        inst.name = "援兵·" + inst.name;
        GameLog.push(`📣 它真是搬来的救兵：生命、攻击与经验各上浮 ${Math.round((BACK_MUL - 1) * 100)}%，这一只不吃 ⚡——拔剑吧。`, "danger");
    }

    /* 小兵成包的上限读本界配点档位：表在 mapdata 的 GROUP_CAP，出口只有 groupCapFor 这一个。
     * battle.js 排在 mapdata.js 之前加载，所以运行时现取；那张表不在场时按常规档 3＝改动前的口径 */
    function normalGroupCap(enemyId) {
        const M = root.GameMapData;
        const zid = String(enemyId).split("_")[0];
        return (M && M.groupCapFor && M.groupCapFor(zid)) || 3;
    }

    function createEnemyGroup(enemyDef) {
        if (!enemyDef) return [];
        if (enemyDef.unique && GAME.deadUniques.includes(enemyDef.id)) {
            GameLog.push(`${enemyDef.name} 已被击败，不会再次出现。`, "info");
            return [];
        }
        let count = 1;
        if (!enemyDef.unique) {
            if (enemyDef.id.includes("_normal")) count = U.randInt(1, normalGroupCap(enemyDef.id));
            else if (enemyDef.id.includes("_demon")) count = U.randInt(1, 2);
            else count = 1;
        }
        count = U.clamp(count, 1, 6);
        const group = [];
        for (let i = 0; i < count; i++) {
            const inst = U.deepClone(enemyDef);
            inst.hp = inst.hpMax;
            inst.mp = inst.mpMax;
            inst.statuses = {};
            inst._skillCd = (inst.skills || []).map(() => 0);
            inst._instanceId = inst.id + "#" + (i + 1);
            if (!enemyDef.unique) applyChapterScale(inst, chapterScaleFor(enemyDef.id));
            group.push(inst);
        }
        return group;
    }

    /* 🕸️ 诱饵伏击专用：踩响诱饵时当场围上 3~5 只本章的非 unique 妖物（可混种、可同种重复）。
       普通遭遇走上面的 createEnemyGroup，绝不经过这里——那套 1~3 只/精英 1~2 只的分组口径一个字不动。
       本函数只负责拼 group；GAME.enemies、牌库、回合数与日志仍由 startBattleWithEnemy 统一落账。 */
    function createAmbushGroup(baseDef) {
        const zid = (GAME.mapEncounter && GAME.mapEncounter.zid) || String(baseDef.id).split("_")[0];
        const pool = (GAME.data.enemies || []).filter((e) => e && !e.unique && String(e.id).split("_")[0] === zid);
        if (!pool.length) return createEnemyGroup(baseDef);
        const count = U.randInt(3, 5);
        const group = [];
        for (let i = 0; i < count; i++) {
            const inst = U.deepClone(pool[U.randInt(0, pool.length - 1)]);
            inst.hp = inst.hpMax;
            inst.mp = inst.mpMax;
            inst.statuses = {};
            inst._skillCd = (inst.skills || []).map(() => 0);
            inst._instanceId = inst.id + "#ambush" + (i + 1);
            inst._ambush = true;
            applyChapterScale(inst, chapterScaleFor(inst.id));
            group.push(inst);
        }
        return group;
    }

    /* 复仇形态：面板与攻击力随机提升 150%-250%；王子/公主基数太高，单独降为 60%-120%；非 unique 再叠加出身章节缩放 */
    function makeRevengeEnemy(template) {
        const rev = U.deepClone(template);
        const mult = template.unique ? 1.6 + Math.random() * 0.6 : 2.5 + Math.random();
        rev.hpMax = Math.max(1, Math.round(rev.hpMax * mult));
        rev.hp = rev.hpMax;
        rev.mpMax = Math.round((rev.mpMax || 0) * 1.5);
        rev.mp = rev.mpMax;
        rev.atk = Math.max(1, Math.round(rev.atk * mult));
        rev.def = Math.round(rev.def * mult);
        rev.crit = U.clamp((Number(rev.crit) || 0.05) + 0.1, 0, 0.95);
        rev.expReward = Math.round((rev.expReward || 0) * 2);
        rev.unique = false;
        rev.fleeThreat = 0;
        rev.revengeForm = true;
        rev.name = "复仇·" + rev.name;
        rev.emoji = "💢" + rev.emoji;
        rev.statuses = {};
        rev._skillCd = (rev.skills || []).map(() => 0);
        rev._instanceId = rev.id + "_revenge_" + Date.now();
        if (!template.unique) applyChapterScale(rev, chapterScaleFor(rev.id));
        return rev;
    }

    /* 残敌逃跑：血量 <20% 时按逃跑倾向判定，50% 概率埋下复仇种子；王子/公主也可逃（王仍豁免） */
    function tryEnemyFlee(enemy) {
        if (!enemy || enemy.hp <= 0 || enemy._caveNoFlee || enemy.id.includes("_king")) return false;
        /* 召唤物死战：它逃了既不进复仇队列（那是一比一的旧账），也会把战斗拖成「等它再召一轮」 */
        if (isSummonUnit(enemy)) return false;
        const tendency = Number(enemy.fleeThreat || 0);
        if (tendency <= 0) return false;
        if (enemy.hp / (enemy.hpMax || 1) >= 0.2) return false;
        if (Math.random() >= tendency * 0.5) return false;
        const idx = GAME.enemies.indexOf(enemy);
        if (idx !== -1) {
            GAME.enemies.splice(idx, 1);
            if (idx < GAME.selectedEnemyIndex) GAME.selectedEnemyIndex--;
            if (GAME.selectedEnemyIndex >= GAME.enemies.length) GAME.selectedEnemyIndex = 0;
        }
        GameLog.push(`🏳️ ${enemy.name} 不敢再战，带伤逃走了！（无法获得战利品）`, "warning");
        if (Math.random() < 0.5 && !GAME.revengeQueue.includes(enemy.id) && GAME.revengeQueue.length < 10) {
            GAME.revengeQueue.push(enemy.id);
            GameLog.push("💢 它临走时狠狠瞪了你一眼…… 复仇的种子已埋下。", "danger");
        }
        GameFx.dirty("enemies");
        /* 【修复】最后一只敌人逃走 ≠ 胜利：判胜会把该地图点位误标为已清除，
           而它没进 deadUniques，王座结界将永久无法解锁 */
        if (GAME.enemies.length === 0) endBattle(false, "enemyFled");
        return true;
    }

    /* 重开只撤销本场击杀已经发出的奖励与战斗统计。开战快照收这些写侧的基线；
       玩家对象不整体替换——永久卡、剧情祝福等非击杀成长必须留在当前对象里。
       击杀台账另记 gainExp/掉卡/碎片的精确增量，避免把这些成长一起误删。 */
    function captureRestartSnapshot() {
        return {
            battleEnemies: GAME.enemies,
            player: {
                level: GAME.player.level,
                exp: GAME.player.exp,
                starlight: GAME.player.starlight,
                starRank: GAME.player.starRank
            },
            kills: [],
            stats: U.deepClone(GAME.stats || {}),
            deadUniques: (GAME.deadUniques || []).slice(),
            defeatedNormal: (GAME.defeatedNormal || []).slice(),
            wanderingKing: GAME.wanderingKing,
            chapterProgress: GAME.chapterProgress,
            beastKillCards: GAME._beastKillCards === undefined ? undefined : U.deepClone(GAME._beastKillCards),
            mapEncounter: GAME.mapEncounter ? U.deepClone(GAME.mapEncounter) : null,
            storyFlags: root.StoryState && root.StoryState.flags ? U.deepClone(root.StoryState.flags) : null,
            defeat: null
        };
    }

    function permanentGrowthState() {
        const p = GAME.player;
        return {
            perm: U.deepClone(p.perm || {}),
            permGains: U.deepClone(p.permGains || {})
        };
    }

    function beginKillReward() {
        if (!restartSnapshot || restartSnapshot.battleEnemies !== GAME.enemies) return null;
        return {
            unlockedFrom: (GAME.unlockedCards || []).length,
            cardsAdded: [],
            shardsBefore: U.deepClone(GAME.shards || {}),
            shardsAfter: null,
            growthBefore: permanentGrowthState(),
            growthAfter: null
        };
    }

    function finishKillReward(entry) {
        if (!entry || !restartSnapshot || restartSnapshot.battleEnemies !== GAME.enemies) return;
        entry.cardsAdded = (GAME.unlockedCards || []).slice(entry.unlockedFrom);
        entry.shardsAfter = U.deepClone(GAME.shards || {});
        entry.growthAfter = permanentGrowthState();
        restartSnapshot.kills.push(entry);
    }

    function reversePositiveMapDelta(current, before, after) {
        Object.keys(after || {}).forEach((key) => {
            const delta = (Number(after[key]) || 0) - (Number(before && before[key]) || 0);
            if (!(delta > 0)) return;
            const value = Math.max(0, (Number(current[key]) || 0) - delta);
            if (value > 0 || Object.prototype.hasOwnProperty.call(before || {}, key)) current[key] = value;
            else delete current[key];
        });
    }

    function reverseNestedPositiveDelta(current, before, after) {
        Object.keys(after || {}).forEach((source) => {
            const afterSource = after[source] || {};
            const beforeSource = (before && before[source]) || {};
            const currentSource = current[source] || (current[source] = {});
            Object.keys(afterSource).forEach((key) => {
                const delta = (Number(afterSource[key]) || 0) - (Number(beforeSource[key]) || 0);
                if (!(delta > 0)) {
                    if (!Object.prototype.hasOwnProperty.call(beforeSource, key)
                        && (Number(currentSource[key]) || 0) === (Number(afterSource[key]) || 0)) delete currentSource[key];
                    return;
                }
                const value = Math.max(0, (Number(currentSource[key]) || 0) - delta);
                if (value > 0 || Object.prototype.hasOwnProperty.call(beforeSource, key)) currentSource[key] = value;
                else delete currentSource[key];
            });
            if (!Object.keys(currentSource).length) delete current[source];
        });
    }

    function reverseKillGrowth(before, after) {
        const current = GAME.player.perm || (GAME.player.perm = {});
        const beforePerm = before.perm || {};
        const afterPerm = after.perm || {};
        Object.keys(afterPerm).forEach((key) => {
            const oldValue = Number(beforePerm[key]) || 0;
            const newValue = Number(afterPerm[key]) || 0;
            const multiplicative = key === "hpMultiplier" || key === "mpMultiplier";
            const baseValue = multiplicative ? (oldValue || 1) : oldValue;
            if (newValue === baseValue) {
                const currentValue = multiplicative ? (Number(current[key]) || 1) : (Number(current[key]) || 0);
                if (!Object.prototype.hasOwnProperty.call(beforePerm, key) && currentValue === newValue) delete current[key];
                return;
            }
            const value = multiplicative
                ? ((Number(current[key]) || 1) / (newValue / baseValue))
                : (Number(current[key]) || 0) - (newValue - oldValue);
            if (value > 0 || Object.prototype.hasOwnProperty.call(beforePerm, key)) current[key] = value;
            else delete current[key];
        });
        reverseNestedPositiveDelta(GAME.player.permGains || (GAME.player.permGains = {}), before.permGains, after.permGains);
    }

    function rollbackRestartSnapshot() {
        const snap = restartSnapshot;
        if (!snap || snap.battleEnemies !== GAME.enemies) {
            restartSnapshot = null;
            return false;
        }
        const defeat = snap.defeat;
        const aftermath = {
            hp: GAME.player.hp,
            mp: GAME.player.mp,
            statuses: GAME.player.statuses
        };
        const lossesNow = Number(GAME.stats && GAME.stats.losses) || 0;
        const rewardCards = new Set();
        for (let i = (snap.kills || []).length - 1; i >= 0; i--) {
            const kill = snap.kills[i];
            kill.cardsAdded.forEach((card) => rewardCards.add(card));
            reversePositiveMapDelta(GAME.shards || (GAME.shards = {}), kill.shardsBefore, kill.shardsAfter || {});
            reverseKillGrowth(kill.growthBefore, kill.growthAfter || kill.growthBefore);
        }
        if (rewardCards.size) GAME.unlockedCards = (GAME.unlockedCards || []).filter((card) => !rewardCards.has(card));
        /* 部署区不按开战快照恢复：战败实际丢掉的卡必须保持撤下，其他本场变化也不属于击杀奖励。 */
        GAME.player.level = snap.player.level;
        GAME.player.exp = Math.max(0, (Number(snap.player.exp) || 0) - (Number(defeat && defeat.expLoss) || 0));
        GAME.player.starlight = snap.player.starlight;
        GAME.player.starRank = snap.player.starRank;
        GAME.stats = U.deepClone(snap.stats);
        GAME.deadUniques = snap.deadUniques.slice();
        GAME.defeatedNormal = snap.defeatedNormal.slice();
        GAME.wanderingKing = snap.wanderingKing;
        GAME.chapterProgress = snap.chapterProgress;
        if (snap.beastKillCards === undefined) delete GAME._beastKillCards;
        else GAME._beastKillCards = U.deepClone(snap.beastKillCards);
        GAME.mapEncounter = snap.mapEncounter ? U.deepClone(snap.mapEncounter) : null;
        if (snap.storyFlags && root.StoryState) root.StoryState.flags = U.deepClone(snap.storyFlags);
        GAME.stats.losses = defeat ? Number(defeat.losses) || 0
            : Math.max(Number(snap.stats && snap.stats.losses) || 0, lossesNow);

        /* 信物的 knownZids 是模块闭包账；必须同步到恢复后的阵亡名册，再重算常驻属性。 */
        if (root.GameTalisman) root.GameTalisman.refresh(null);
        else if (root.recalcPlayerStats) root.recalcPlayerStats();
        if (root.updateBattleLimits) root.updateBattleLimits();
        GAME.player.hp = U.clamp(aftermath.hp, 0, GAME.player.hpMax);
        GAME.player.mp = U.clamp(aftermath.mp, 0, GAME.player.mpMax);
        GAME.player.statuses = aftermath.statuses;
        GameFx.dirty("player"); GameFx.dirty("collection"); GameFx.dirty("progress");
        restartSnapshot = null;
        return true;
    }

    function startBattleWithEnemy(enemyDef, opts = {}) {
        if (!enemyDef) return;
        /* 【修复】战斗进行中/敌方回合结算窗口内禁止再开战：
           否则旧 enemyTurn 定时器会对新战场列表开火（重复抽牌、开局被集火） */
        if (GAME.battleActive || GAME.busy) {
            if (root.GameSfx) root.GameSfx.play("deny");
            GameLog.push("此刻无法开启新的战斗。", "warning", { toast: true });
            return;
        }
        restartSnapshot = null;
        GAME.lastEnemyDef = U.deepClone(enemyDef);
        GAME.lastBattleOpts = Object.assign({}, opts);

        /* 剧情拦截钩子：首次遭遇时先播放剧情并暂停战斗 */
        if (root.StoryEngine && root.StoryEngine.onBattleStart(enemyDef.id)) return;
        /* 拦路的那一问已经答完、这一场真的要开：收回过所钥匙，下一场遭遇才还会再问一次；
           排在牌库之前清——牌库没成立这一场就没开成，问该重新敞开而不是悄悄跳过 */
        GAME.exileAskKey = null;

        if (!prepareBattleDeck()) return;

        const group = opts.ambush ? createAmbushGroup(enemyDef) : createEnemyGroup(enemyDef);
        if (!group.length) return;

        /* 复仇形态回归：队列中有逃跑的敌人时加入战斗；地图复仇体遭遇按标记的那只点名、只面对复仇本体 */
        if (!opts.cave && GAME.revengeQueue && GAME.revengeQueue.length) {
            const at = opts.revengeId ? GAME.revengeQueue.indexOf(opts.revengeId) : 0;
            const rid = at >= 0 ? GAME.revengeQueue.splice(at, 1)[0] : null;
            const tpl = rid ? GAME.data.enemies.find((e) => e.id === rid) : null;
            if (tpl) {
                if (opts.revengeOnly) group.length = 0;
                group.push(makeRevengeEnemy(tpl));
                GameLog.push("💢 一股充满怨念的气息逼近…… 当初逃走的敌人回来复仇了！", "danger");
            }
        }

        /* 上一场的预告作废：不清会让新敌人顶着旧读条出手。这里只清缓存、不预规划——
           没有 UI 的环境（纯核心/测试）不该因为「没人看读条」多掷一次随机数 */
        group.forEach((e) => { if (e) delete e._intent; });
        if (opts.cave) group.forEach((e) => { if (e) e._caveNoFlee = true; });
        GAME.enemies = group;
        /* 复仇体已在上面消费，但队列本身不进快照；重开继续重新随机怪群。 */
        if (opts.cave) restartSnapshot = null;
        else restartSnapshot = captureRestartSnapshot();
        /* 🕯 听完那一支：回合账落在这里，每场开战重定义，不会有上一场的残留 */
        GAME.hearRounds = Math.max(0, Number(opts.hearRounds) || 0);
        if (GAME.hearRounds > 0) {
            group.forEach((e) => { if (e) e._hearOnly = true; });
            GameLog.push(`🕯 你放下手，站定不动——这一战只替他站 ${GAME.hearRounds} 个回合，不取他性命。他把招收起来了。`, "info", { toast: true });
        }
        /* 重开闸只在对局真正成立时关上：战败结算尾部才会重新打开 */
        GAME.canRestart = false;
        const scaledInst = group.find((g) => g._chapterScale > 1);
        if (scaledInst) GameLog.push(`📈 章节缩放：本章敌人生命/攻击 ×${scaledInst._chapterScale.toFixed(2)}（后期章节补偿玩家成长）`, "info");
        clearFocus("");
        GAME.focusUsedThisTurn = false;
        GAME.hand = [];
        GAME.discardPile = [];
        GAME.banishedCards = [];
        GAME.turn = 1;
        GAME.playedThisTurn = 0;
        /* 出牌加成与「封牌换抽」的每回合额外抽牌都是本场筹码，换场必须清零 */
        GAME.extraPlaysThisTurn = 0;
        GAME.drawBonusPerTurn = 0;
        GAME.comboType = null;
        GAME.comboCount = 0;
        GAME.selectedCardIndex = null;
        GAME.selectedEnemyIndex = 0;
        if (root.GameFx && root.GameFx.clearFxQueue) root.GameFx.clearFxQueue();
        GAME.battleActive = true;
        GAME.phase = "player";
        GAME.turnLabel = "回合：1（玩家）";
        GAME.turnPhase = "player";

        /* BGM：进战斗——场上有王子/公主/王就走首领曲，否则普通战斗曲 */
        if (root.GameBgm) root.GameBgm.play(GAME.enemies.some((e) => /_(prince|princess|king)$/.test(e.id || "")) ? "boss" : "battle");

        if (GAME.enemies.some((e) => e.id === "dragon_king") && !GAME.player.blessing) {
            triggerLiyueBlessing();
        }

        /* 信物被动：开场祝福（内部会先清掉上一场残留的信物状态再施加） */
        if (root.GameTalisman) root.GameTalisman.onBattleStart();

        /* D：脚下那片地跟着你进了战场。必须排在信物开场之后——onBattleStart() 会先清残留状态，
           施加在它前面等于把这份代价直接抹掉。只吃不躲：地图里的省着走，就是为了开战时不还这笔 */
        if (opts.terrain && opts.terrain.status && root.applyStatus) {
            const t = opts.terrain;
            GameLog.push(`🌿 「${t.label}」还缠在你身上。`, "warning");
            root.applyStatus(GAME.player, t.status, Number(t.dur) || 1, { percent: Number(t.percent) || 0 }, { fresh: true });
        }

        updateBattleLimits();
        /* ✊ 赌局的战果只活在这一场：上限抬一枚再多摸一张。
           非要把加成记成"手牌数"而不抬上限的话，Lv1~2 那一档 handMax 本就 4 张、开局摸满，
           "赢一手多摸一张"会一句都落不下来——那是个假按钮，不是奖励 */
        const stake = Number(opts.gambleStake) || 0;
        if (stake > 0) GAME.handMax += stake;
        /* 🏹 地形定先手：开战那一格三面被围（可走四邻 ≤1），退无可退反倒抢在它抬手之前。
           与 ✊ 赌局同一条形状——抬上限再摸：Lv1~2 那一档 handMax 本就 4 张、开局摸满，
           只加摸牌数是一句落不下来的空话。这一枚只活在当前这一场（下场 updateBattleLimits 重算） */
        const firstStrike = opts.firstStrike ? 1 : 0;
        if (firstStrike) GAME.handMax += firstStrike;
        const initialDraw = U.clamp(Math.min(4, GAME.handMax) + stake + firstStrike, 1, GAME.handMax);
        GAME.hand = drawN(initialDraw);
        GameFx.refreshAll();
        /* 剧情结束后才真正开战：此时需把舞台从地图切到战斗台 */
        if (root.GameViews) root.GameViews.sync();
        GameLog.push(`战斗开始！遭遇 ${GAME.enemies.length} 个敌人：${GAME.enemies.map((e) => e.name).join("、")}`, "warning");
        if (firstStrike) GameLog.push("🏹 身后就是死路，退无可退——你抢在它抬手之前（起手多摸 1 张）。", "success");
        /* 🎴 王认得你的牌：台词接在"战斗开始"之后，做首领开口的第一句 */
        const deckQuip = bossDeckQuip(GAME.enemies);
        if (deckQuip) GameLog.push(deckQuip, "info");
        /* 🎴 观战的它：本界界兽那句原话接在首领之后——纯台词，这一仗的数一个字不碰 */
        const beastEcho = beastBattleEcho();
        if (beastEcho) GameLog.push(beastEcho, "info");
    }

    function triggerLiyueBlessing() {
        GAME.player.blessing = true;
        /* 记账用独立的 source：剧情馈赠和「璃月的龙族祝福」这张卡是两份橙档预算（卡的 maxUses=1 再收紧一次），
           共用一个桶会把卡的加成削成只剩攻防——那是改数值，不是封顶 */
        applyPermanentBundle({ atkUpPercent: 0.5, defUpPercent: 0.4, hpMaxMultiplier: 2, mpMaxMultiplier: 2, critUpPercent: 0.5, dodgeUpPercent: 0.5 }, true, { source: "liyue_bless_story" });
        GAME.player.hp = GAME.player.hpMax;
        GAME.player.mp = GAME.player.mpMax;
        ensureCardOwned("liyue_bless", 1, true);
        GameLog.push("璃月的虚影出现：“勇士，小心父亲的龙息！我会用最后的力量保护你！”", "success");
        GameLog.push("获得璃月的龙族祝福！", "success");
        GameFx.dirty("player");
    }

    function checkEnemyDeaths() {
        for (let i = GAME.enemies.length - 1; i >= 0; i--) {
            if (GAME.enemies[i] && GAME.enemies[i].hp <= 0) handleEnemyDefeat(i);
        }
    }

    /* ---------- 🔥 尸体过毒：负面状态不再跟着宿主一起凉 ----------
       「先杀哪一个」原来不是一道题：把带毒的那只打死，毒就跟着没了，下一只干干净净。
       现在尸体上的传染状态会递给下一个活口，剩余回合数一起带走。 */
    /* 下一棒是谁没有「相邻位」可言：GAME.enemies 只是创建顺序的数组，
       所以沿用单体卡牌那条选目标链（见 useSelectedCard）——选中下标还活着就选它，否则第一个活着的 */
    function contagionTarget() {
        let idx = GAME.selectedEnemyIndex;
        if (!GAME.enemies[idx] || GAME.enemies[idx].hp <= 0) idx = GAME.enemies.findIndex((e) => e && e.hp > 0);
        return (idx >= 0 && GAME.enemies[idx] && GAME.enemies[idx].hp > 0) ? GAME.enemies[idx] : null;
    }

    /* 从尸体上摘传染状态：读必须在 splice 之前、施加必须在选中下标校正之后（新目标要等数组稳定了才定得下来），
       两头之间传递的是快照，免得中途再有别的入口改这只尸体的状态表。
       meta 里必须把 dur 抠出来单独走 applyStatus 的第三参（留着它会被 Object.assign 盖掉刚算好的 max），
       _fresh 是「这一刀刚施加、本回合不递减」的计时标记，属于落下那一刀、不属于新宿主，一并剥掉 */
    function takeContagion(corpse) {
        const s = (corpse && corpse.statuses) || {};
        return C.CONTAGIOUS_STATUS.filter((key) => s[key]).map((key) => {
            const meta = U.deepClone(s[key]);
            const dur = Number(meta.dur) || 1;
            delete meta.dur;
            delete meta._fresh;
            return { key, dur, meta };
        });
    }

    /* 施加走 applyStatus：叠在旧状态上时它取 dur 最大值，绝不会把人家还剩 5 回合的火烧成 2 回合，
       顺带白拿一条「免疫抵挡负面」的规矩——传染也是负面状态，不该绕过免疫 */
    function passContagion(corpse, carry) {
        if (!carry.length) return;
        const target = contagionTarget();
        if (!target) return;   // 清场：最后一具尸体身上那点火，跟着它一起凉
        carry.forEach((item) => applyStatus(target, item.key, item.dur, item.meta));
        /* 那句话只说真接住的那些：一身毒全被对面免疫挡下时还喊"咳了出去、它站在下风口"，
           是在演一圈没发生的事（同 status.js 净化圈那条纪律） */
        const landed = carry.filter((item) => target.statuses[item.key]);
        if (!landed.length) return;
        GameLog.push(`🩸 ${corpse.name} 咽气时把那身${landed.map((item) => contagionLabel(item.key)).join("、")}咳了出去，${target.name} 恰好站在下风口`, "warning");
    }

    function contagionLabel(key) {
        const info = C.STATUS_INFO[key];
        if (!info) return key;
        const d = String(info.desc || "");
        const at = d.indexOf("：");
        return `${info.emoji || ""}${at > 0 ? d.slice(0, at) : (d || key)}`;
    }

    /* 🎴 它认得那张牌：离场那一刻把「哪张牌放倒了哪一位」记进本界的运行时册子。
       与 _beastEchoDone 同族——不落盘、刷新即散，读档白名单里一个字都不多（界兽不进战斗账那条规矩不动）。
       一张牌只记它在本界第一次放倒的那位：认的是牌，不是刷了多少只。召唤物不算妖，没有牌可认的也不记。 */
    function recordBeastKillCard(enemy) {
        const card = enemy._killCard;
        if (!card || !card.id || isSummonUnit(enemy)) return;
        const zid = (GAME.mapEncounter && GAME.mapEncounter.zid) || GAME.chapterZodiac;
        if (!zid) return;
        const book = GAME._beastKillCards || (GAME._beastKillCards = {});
        const list = book[zid] || (book[zid] = []);
        if (list.some((r) => r.id === card.id)) return;
        const schoolOf = root.GameData && root.GameData.cardSchool;
        list.push({ id: card.id, name: card.name, foe: enemy.name, school: schoolOf ? schoolOf(card) : "atk" });
    }

    function handleEnemyDefeat(index) {
        const enemy = GAME.enemies[index];
        if (!enemy) return;
        /* 召唤物不发经验、不掉卡、不计击杀/符箓/阵亡名册：收集感来自「猎王」，不是除草；
           猴王分身带着 _king 的 id，不挡住这两条分支会误判王战已终 */
        const isSummon = isSummonUnit(enemy);
        const killReward = isSummon ? null : beginKillReward();
        GameLog.push(isSummon ? `${enemy.name} 溃散了（召唤物，无战利品）` : `你击败了 ${enemy.name}！`, "success");
        if (!isSummon) {
            addStat("kills", 1);
            if (enemy.expReward) gainExp(enemy.expReward);
            const drop = rollCardDrop(enemy);
            if (drop) {
                GAME.unlockedCards.push(U.deepClone(drop));
                GameLog.push(`掉落卡牌：【${drop.name}】（${drop.rarityName}）`, "success");
                GameFx.dirty("collection");
            }
            finishKillReward(killReward);
        }
        /* 复仇体实例的 unique 标记被剥掉了，但杀死「复仇·鼠公主」在剧情上就等于杀死了她本人：按模板记入阵亡名册 */
        const tplDef = GAME.data.enemies.find((e) => e.id === enemy.id);
        if (!isSummon && (enemy.unique || (tplDef && tplDef.unique)) && !GAME.deadUniques.includes(enemy.id)) GAME.deadUniques.push(enemy.id);
        /* 碾压名册：只有正面打赢的普通野怪算「打过一次」；复仇形态（id 带前缀，本就不在敌表）与召唤物不记 */
        if (!isSummon && !enemy.unique && !enemy.revengeForm && tplDef && !GAME.defeatedNormal.includes(enemy.id)) GAME.defeatedNormal.push(enemy.id);
        recordBeastKillCard(enemy);
        if (!isSummon && GAME.wanderingKing === enemy.id) GAME.wanderingKing = null;   // 过所王结清：掌柜的下一张路引不再欠账
        if (root.GameTalisman && !isSummon) root.GameTalisman.refresh(enemy.id);
        if (!isSummon && enemy.id.includes("_king")) {
            GAME.chapterProgress = 0;
            GameFx.dirty("progress");
        }

        GameFx.fx("death", enemy);
        const corpseContagion = takeContagion(enemy);
        GAME.enemies.splice(index, 1);
        /* 【修复】删除目标之前的敌人时，选中下标同步前移，避免双打卡牌误伤次目标 */
        if (index < GAME.selectedEnemyIndex) GAME.selectedEnemyIndex--;
        if (GAME.selectedEnemyIndex >= GAME.enemies.length) GAME.selectedEnemyIndex = 0;
        passContagion(enemy, corpseContagion);
        GameFx.dirty("enemies");

        /* 王级战败 → 控制权交给剧情引擎播放战败对话与抉择 */
        let storyTriggered = false;
        if (root.StoryEngine && !isSummon && enemy.id.includes("_king")) {
            storyTriggered = true;
            root.StoryEngine.onBattleEnd(enemy.id, true);
            /* 【修复】王战剧情接管期间，禁止任何调用方顺手 endBattle：
               龙王的宽恕/斩杀抉择还没播完，过早收束会在 endBattle 尾部先跑 resolveDragonEnding，
               mercy_dragon 永远写不进去 → 真结局 A 主线不可达、结局画廊被提前记 ending_b。
               真正的收束由剧情链尾 battle_end → GameHooks.endBattle 完成（此刻 flags 已落账）。
               场清后锁输入（busy）；同场还有复仇残敌则照旧打完，清场路径由下方 pending 闸兜住 */
            GAME._kingStoryPending = true;
            if (GAME.enemies.length === 0) {
                /* 锁输入 + 撤掉玩家回合态：结束回合/逃跑按钮随 phase!=="player" 正常禁用，
                   手牌/数字键/空格同闸；同场还有复仇残敌则保持 player 继续打 */
                GAME.busy = true;
                GAME.phase = "story";
            }
        }

        if (!storyTriggered && GAME.enemies.length === 0 && !GAME._kingStoryPending) endBattle(true);
    }

    /* 击杀直落卡牌：杂兵不再白给，妖 8% / 队长 25%，王子/公主/王必掉好牌——收集感来自「猎王」而非「除草」 */
    function rollCardDrop(enemy) {
        const id = String(enemy.id || "").toLowerCase();
        let rarity = "white";
        let chance = 0;
        if (id.includes("_king")) { rarity = U.weightedPick(["orange", "purple"], [0.6, 0.4]); chance = 1; }
        else if (id.includes("_prince") || id.includes("_princess")) { rarity = U.weightedPick(["purple", "blue", "orange"], [0.6, 0.3, 0.1]); chance = 1; }
        else if (id.includes("_captain")) { rarity = U.weightedPick(["blue", "white", "purple"], [0.55, 0.35, 0.1]); chance = 0.25; }
        else if (id.includes("_demon")) { rarity = U.weightedPick(["blue", "white"], [0.45, 0.55]); chance = 0.08; }
        /* 💢 复仇形态：放走的账要用更好的收获来平——必掉，且稀有度整体升一档（橙封顶） */
        if (enemy.revengeForm) {
            const order = ["white", "blue", "purple", "orange"];
            rarity = order[Math.min(order.indexOf(rarity) + 1, order.length - 1)];
            chance = 1;
        }
        if (Math.random() >= chance) return null;
        /* 稀有度门槛：低等级就该打低等级的牌，Lv.3 捡「天命护佑」是把构筑答案提前塞给玩家 */
        if (root.gateRarity) rarity = root.gateRarity(rarity);
        /* 蓝/紫/橙三档落的是**某一张卡自己的碎片**（2026-10-21）：先按档挑一张还没满 3 本的卡
           （优先一张都没有的），整档都满就降一档继续找（橙→紫→蓝），蓝也满则这一份不产。
           王族"必掉好牌"那一口没取消，只是形态从整卡换成那张卡的碎片——
           攒够同名枚数就能定向换它，不会再随机到上不了场的第 4 本。只调 grantRandomShard 这一个口 */
        if (root.shardTierOf && root.shardTierOf(rarity)) {
            if (root.grantRandomShard) root.grantRandomShard(rarity, root.shardYieldOf ? root.shardYieldOf(rarity) : 1);
            return null;
        }
        /* 白卡不产碎片、照旧直落整卡，但同名满 3 本后不再发（第 4 本上不了场、也不进收集率）；
           整池白卡都满 3 本就这一份不产——2026-10-21 起不再折蓝碎片，白档没有碎片这一形态 */
        const pool = GAME.cardsAll.filter((c) => c.rarity === rarity && c.id !== "liyue_bless"
            && !c.custom && (!root.getOwnedCount || root.getOwnedCount(c.id) < 3));
        if (!pool.length) return null;
        return pool[U.randInt(0, pool.length - 1)];
    }

    /* 战败那一账（从 endBattle 原样搬出，逐项未改）：抽成函数不是为了少扣，
       是为了让「被致命地形走死」接得上同一条链——applyDamage 里没有死亡结算，地图侧 hp 归零必须自己收尾，
       而它在地图上手抄一份惩罚迟早和战斗口径分叉。
       enemyId＝向剧情层交代输给谁（被龙王击败才走悲剧结局 C）；地形致死没有对手，传 null 即 no-op */
    function applyDefeatPenalty(enemyId) {
        addStat("losses", 1);
        const losses = Number(GAME.stats && GAME.stats.losses) || 0;
        GameFx.fx("defeat");
        /* 【修复】满级段的经验条钉死在 20000（只有溢出部分转星辉），战败扣它等于白烧星辉进度
           ——满级后战败不再扣经验；成长期维持原 10% 惩罚 */
        const atMaxLevel = Array.isArray(GAME.data.levels) && GAME.player.level >= GAME.data.levels.length;
        const expLoss = atMaxLevel ? 0 : Math.floor(GAME.player.exp * 0.1);
        GAME.player.exp = Math.max(0, GAME.player.exp - expLoss);
        if (expLoss > 0) GameLog.push(`因战败，你失去了 ${expLoss} 点经验值，状态大不如前。`, "warning");
        GAME.player.statuses = {};
        /* 战败新口径：不再白给回满——同伴从部署卡组翻至多 2 张续航卡按卡面救治（60% 保底兜住玻璃炮流），
           代价仍是看得见的进度：视野归零（GameMap 收束时清雾）+ 随机丢 1 份卡 */
        const remedy = root.GamePlayer.applyDefeatRemedy();
        if (remedy) {
            const names = remedy.picked.map((c) => `【${c.name}】`).join("、");
            GameLog.push(`你被同伴抬回了安全地带，${names ? `同伴翻出随身的 ${names} 给你做了处理` : "慌乱中没翻出能恢复元气的物件"}（生命 +${remedy.hpGain}、灵力 +${remedy.mpGain}，现 ${GAME.player.hp}/${GAME.player.hpMax}）……`, "info");
        }
        const lost = root.GamePlayer && root.GamePlayer.loseRandomCardCopy();
        if (lost) {
            /* 有地图遭遇：卡被击败你的那只捡走（🎴 标记，打倒当场讨回）；剧情战退回旧的开箱兜底口径 */
            const thief = root.GameMap && root.GameMap.noteCardLoss ? root.GameMap.noteCardLoss(lost) : null;
            GameLog.push(thief
                ? `💔 混乱中【${lost.name}】脱手飞出，被【${thief}】当众捡了去——它头顶挂着 🎴，打倒它当场讨回！`
                : `💔 混乱中你怀里滑落了一张【${lost.name}】，跌进了来时的雾里（下次开箱有机会再捡到）。`, "warning", { toast: true });
        }
        /* 【修复】传入真实敌人 id：被龙王击败才能进入悲剧结局 C */
        if (root.StoryEngine) root.StoryEngine.onBattleEnd(enemyId || null, false);
        return { expLoss, losses, lostCard: lost || null };
    }

    function endBattle(victory, cause) {
        if (!GAME.battleActive && GAME.phase === "ended") return;
        let defeated = false;
        if (root.GameFx && root.GameFx.flushFxQueue) root.GameFx.flushFxQueue();
        /* 重开闸每场收束先关：胜利、逃跑、残敌遁走都不该留「再来一次」的后门；
           只有下面的正常战败分支在惩罚结算完之后重新打开 */
        GAME.canRestart = false;
        GAME.battleActive = false;
        GAME.phase = "ended";
        if (root.GameBgm) root.GameBgm.play("map");   /* 战斗收束，回到探索曲 */
        GAME.busy = false;
        GAME._kingStoryPending = false; /* 剧情链尾的真收束（或战败/逃跑）到达即解除接管闸 */
        clearFocus("");
        GAME.focusUsedThisTurn = false;
        GAME.hand = [];
        GAME.comboType = null;
        GAME.comboCount = 0;
        GAME.selectedCardIndex = null;
        const lastId = GAME.lastEnemyDef ? GAME.lastEnemyDef.id : "";
        if (victory) {
            GameLog.push("战斗胜利！", "success");
            addStat("wins", 1);
            GameFx.fx("victory");
            /* 非王战胜利后有概率触发奇遇事件（奖励即时生效后补充存档） */
            const nonKing = lastId && !lastId.includes("_king");
            /* 【修复】战斗结束清空玩家状态：poison/burn 等不再跨场次携带结算 */
            GAME.player.statuses = {};
            /* 战后三选一卡牌奖励：遭遇战 20% 概率砸中馅饼，连续 4 场没砸中则第 5 场保底必出（必给的是王族直落与图上的箱/门），再走奇遇叙事 */
            const runLoot = () => {
                if (nonKing && root.StoryEngine && root.StoryEngine.onBattleWon) {
                    if (root.StoryEngine.onBattleWon()) root.saveGame(true);
                }
            };
            if (nonKing) GAME.rewardPity = (Number(GAME.rewardPity) || 0) + 1;
            const sure = nonKing && GAME.rewardPity >= 5;
            if (nonKing && (sure || Math.random() < 0.20) && root.GameHooks && root.GameHooks.offerCardReward) {
                GAME.rewardPity = 0;
                if (sure) GameLog.push("🎁 连战见彩头：这份战利品收下了。", "success");
                root.GameHooks.offerCardReward(runLoot);
            }
            else runLoot();
        } else if (cause === "escape") {
            /* 【修复】逃跑成功不再按战败处理：无经验惩罚、不触发战败剧情 */
            GameLog.push("你全身而退，但一无所获。", "info");
            addStat("escapes", 1);
            GAME.player.statuses = {};
        } else if (cause === "enemyFled") {
            /* 【修复】残敌尽数逃走：无奖励、无惩罚，地图点位保留（不清格、不计击杀） */
            GameLog.push("🏳️ 敌人尽数遁走，这场遭遇不了了之。", "info");
            GAME.player.statuses = {};
        } else if (cause === "heard") {
            /* 🕯「听他说完」那本账：不算击杀、不给经验、不给信物、不进阵亡名册，也不播「宽恕还是斩杀」。
               付出去的是那几回合皮肉，收回来的是路——补给走现成的 applyItemReward 口，不新开发奖通道；
               欠账结清沿用杀掉他那一行（wanderingKing 置空），🚩 点位靠 gamemap 的重建规则自己消失，
               全程零新存档字段。战败惩罚与重开闸都不碰：这一支不是"你输了"。 */
            GameLog.push("🕯 他把那句没说完的话说完了，侧身让开这条道。", "success");
            GAME.player.statuses = {};
            const who = GAME.lastEnemyDef ? GAME.lastEnemyDef.id : null;
            if (who && GAME.wanderingKing === who) GAME.wanderingKing = null;
            const parts = root.applyItemReward ? root.applyItemReward(HEAR_REWARD) : [];
            if (parts && parts.length) GameLog.push(`🎒 他往你手里塞了点干粮，没等你道谢就转过身去：${parts.join("，")}。`, "info");
            if (who && root.StoryEngine && root.StoryEngine.onExileHeard) {
                root.StoryEngine.onExileHeard(String(who).split("_")[0]);
            }
        } else {
            GameLog.push("战斗失败……你被击倒了。", "danger");
            const defeat = applyDefeatPenalty(GAME.lastEnemyDef ? GAME.lastEnemyDef.id : null);
            if (restartSnapshot && restartSnapshot.battleEnemies === GAME.enemies) restartSnapshot.defeat = defeat;
            defeated = true;
            /* 惩罚已经落完才开闸：重开是把这场未结的账重新打一遍，不是撤销战败 */
            GAME.canRestart = !(GAME.lastBattleOpts && GAME.lastBattleOpts.cave);
        }
        /* 只有战败保留快照等重开；胜利/逃跑/遁走/听完都不再回滚本场奖励。 */
        if (!defeated) restartSnapshot = null;
        GameFx.refreshAll();
        GameFx.dirty("progress");
        GAME.turnLabel = "战斗结束";
        GAME.turnPhase = "over";
        GameFx.dirty("buttons");
        /* 地图探索：结算本次遭遇是否应从那章地图上抹去 */
        if (root.GameMap) root.GameMap.onBattleResolved(!!victory, cause);
        /* 打进新一章就补发该章解锁卡：排在落盘之前，新卡跟着这次存档一起走 */
        if (victory && root.grantChapterUnlocks) root.grantChapterUnlocks();
        /* 收束即落盘（含战败与逃走）：战败不落盘等于惩罚可用 F5 撤销，击杀点位不落盘等于经验可刷。
           必须排在 onBattleResolved 之后，才把 cleared/roam 的变更一起带走 */
        root.saveGame(true);
        /* 终章：战败对话与宽恕/斩杀抉择已随剧情链播完，此刻才按宽恕数收尾局 */
        if (victory && lastId === "dragon_king" && root.StoryEngine && root.StoryEngine.resolveDragonEnding) {
            root.StoryEngine.resolveDragonEnding();
        }
    }

    function escapeBattle() {
        if (!GAME.battleActive || GAME.phase !== "player") return;
        if (GAME.enemies.some((e) => e._caveNoFlee)) {
            GameLog.push("妖洞封住了退路，无法逃跑！", "warning", { toast: true });
            return;
        }
        const hasKing = GAME.enemies.some((e) => e.id.includes("_king"));
        if (hasKing) { GameLog.push("无法从王的面前逃跑！", "warning", { toast: true }); return; }
        /* fleeThreat 语义＝逃跑倾向（越弱越大），越弱的敌人越容易摆脱。
           【修复】用有效面板：被魅惑/水蚀时闪避归零或骤降，裸读 player.dodge 会无视这些减益 */
        const effDodge = (root.getEffective ? root.getEffective(GAME.player).dodge : GAME.player.dodge) || 0;
        const avgFlee = GAME.enemies.reduce((s, e) => s + Number(e.fleeThreat || 0), 0) / Math.max(1, GAME.enemies.length);
        const chance = U.clamp(0.30 + effDodge * 0.5 + avgFlee * 0.4, 0.1, 0.9);
        if (Math.random() < chance) {
            GameLog.push("你成功逃跑了！", "success");
            endBattle(false, "escape");
        } else {
            GameLog.push("逃跑失败！", "danger");
            GAME.phase = "enemy";
            GAME.busy = true;
            GameFx.dirty("buttons");
            setTimeout(() => { enemyTurn(); }, battleDelay(500));
        }
    }

    function restartBattle() {
        if (!GAME.lastEnemyDef) return;
        /* 战斗中/敌方结算窗口内再开一场，旧 enemyTurn 定时器会对着新战场开火 */
        if (GAME.battleActive || GAME.busy) return;
        if (!GAME.canRestart) {
            GameLog.push("只有战败后才能重整旗鼓。", "info", { toast: true });
            return;
        }
        if (caveBattleBlocked()) {
            GAME.canRestart = false;
            GameLog.push("妖洞封着退路，不能重开洞外遗留的战斗。", "warning", { toast: true });
            return;
        }
        /* 先撤本场奖励并恢复原 mapEncounter，再检查唯一王守卫：
           多人战里先杀王再战败，deadUniques 必须已经回滚，否则重开会被自己挡住。 */
        rollbackRestartSnapshot();
        if (GAME.lastEnemyDef.unique && GAME.deadUniques.includes(GAME.lastEnemyDef.id)) {
            GameLog.push(`${GAME.lastEnemyDef.name} 已被击败，无需再战。`, "info");
            return;
        }
        /* 战败收束会清掉地图层的 S.pending；不重新登记，重开胜利就认不出原点位。 */
        if (GAME.mapEncounter && root.GameMap && root.GameMap.rearmEncounter
            && !root.GameMap.rearmEncounter(GAME.mapEncounter.entityId)) {
            GameLog.push("原点位上的对手已经消失，无法再次挑战。", "info", { toast: true });
            GAME.mapEncounter = null;
            GAME.canRestart = false;
            return;
        }
        GAME.player.statuses = {};
        GAME.player.hp = GAME.player.hpMax;
        GAME.player.mp = GAME.player.mpMax;
        GameLog.push("你重整旗鼓，再次挑战！", "info");
        startBattleWithEnemy(U.deepClone(GAME.lastEnemyDef), { restart: true });
    }

    const GameBattle = {
        getEffective, estimateDamage, calcDamage, physicalHitExpectation, applyDamage, healActor, recoverMp,
        SCHOOL_TIERS, countSchools, schoolSynergyOf, synergyForSchool, schoolSynergyList, synergyThresholds,
        prepareBattleDeck, drawN, isAttackCard, getAliveEnemies, cardPlayability, useSelectedCard,
        isFocusCard, isFocusLocked, focusedCardCost, canFocusCard, hasFocusableCard, toggleFocus,
        drawCardsToHand, recoverFromDiscard, banishFromDeck, exhaustCard, refreshHand, playLimit, addExtraPlays, addDrawPerTurn,
        drainEnemyMp, addEnemySkillCd,
        executeCard, getHitCount, executeAttackCard, damageEnemyByCard, executeDefenseCard, executeSkillCard,
        enablePlayerTurn, endPlayerTurn, enemyTurn, chooseEnemySkill, evaluateSkillCondition,
        enemySkillCandidates, planEnemyIntent, resolveEnemyIntent, peekEnemyIntent, enemyAttackHits,
        performEnemyAttack, executeEnemySkill, handleEnemyEffect, summonUnits, spawnClones,
        baseSkillCooldown,
        INTERRUPT_THRESHOLD_PERCENT, interruptThresholdPercentOf, tryInterruptEnemy,
        isSummonUnit, summonSkillOf, aliveSummonsOf, summonBlocked, SUMMON_ALIVE_CAP, SUMMON_TOTAL_CAP,
        SUMMON_ATK_INHERIT, SUMMON_HP_BONUS, CLONE_HP_RATIO, CLONE_MP_RATIO,
        currentChapterIndex, advanceChapterIndex, deriveChapterIndex, currentZone, startBattleAuto, createEnemyGroup, chapterScaleFor, makeRevengeEnemy, tryEnemyFlee,
        chapterEnemyPool, chapterEnemyWeights, pickChapterEnemy, startBattleOnMap, respondLevelChallenge, isKingUnlocked,
        calloutRoster, startBattleNamed,
        markHearExile, HEAR_REWARD,
        GESTURES, GAMBLE, judgeGesture, enemyGesture, judgeMatch, MATCH_WINS, MATCH_CAP, openGamble, resolveGamble,
        startBattleWithEnemy, triggerLiyueBlessing, checkEnemyDeaths, handleEnemyDefeat, rollCardDrop,
        endBattle, escapeBattle, restartBattle, applyDefeatPenalty,
        canRestartBattle: () => !!GAME.canRestart
    };
    root.GameBattle = GameBattle;
    Object.assign(root, GameBattle);
    if (typeof module !== "undefined" && module.exports) module.exports = GameBattle;
})(typeof globalThis !== "undefined" ? globalThis : window);
