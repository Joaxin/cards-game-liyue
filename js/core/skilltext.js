/* =========================================================
 * skilltext.js — 技能文案本地化
 * 职责：把 data.json 里的机器字段（effect / condition / proc.status）
 *       翻译成玩家能读懂的中文句子，图鉴与剧情共用同一份措辞。
 * 约定：文案只读数据，不产生任何战斗数值；未收录的字段一律走兜底描述，
 *       绝不把原始 key 抛给玩家。
 * ========================================================= */
(function (root) {
    "use strict";

    const GAME = root.GAME;
    const C = root.GameConst;

    function pct(v, fallback) {
        const n = Number(v === undefined || v === null || v === "" ? fallback : v);
        if (!Number.isFinite(n)) return String(fallback || "0");
        return (Math.round(n * 1000) / 10) + "%";
    }
    function num(v, fallback) {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? n : fallback;
    }
    function durText(n) { return `持续 ${n} 回合`; }

    /* 状态类效果：直接用 STATUS_INFO 的中文说明，避免两处维护 */
    function statusText(key, turns, target) {
        const info = (C && C.STATUS_INFO && C.STATUS_INFO[key]) || null;
        const desc = info ? info.desc : "异常状态";
        const at = desc.indexOf("：");
        const name = at > 0 ? desc.slice(0, at) : desc;
        const detail = at > 0 ? desc.slice(at + 1) : "";
        return `${target || "使你"}${name}${detail ? "（" + detail + "）" : ""}${turns ? "，" + durText(turns) : ""}`;
    }
    function summonName(id) {
        const list = (GAME && GAME.data && GAME.data.enemies) || [];
        const hit = list.find((e) => e.id === id);
        return hit ? hit.name : "援军";
    }

    /* ---------- 触发条件 ---------- */
    const CONDITION_DESC = {
        always: { text: "" },
        playerhighhp: { text: "当你生命充裕（≥80%）时" },
        hpbelow50: { text: "当自身生命低于 50% 时", hp: "50%" },
        hpbelow30: { text: "当自身生命低于 30% 时", hp: "30%" },
        hpbelow20: { text: "当自身生命低于 20% 时", hp: "20%" },
        hpbelow10: { text: "当自身生命低于 10% 时", hp: "10%" },
        lowhp: { text: "当自身残血时", hp: "30%" },
        phase_start: { text: "开场首回合" }
    };
    function describeCondition(cond) {
        if (!cond) return "";
        const hit = CONDITION_DESC[String(cond).toLowerCase()];
        return hit ? hit.text : "";
    }
    /* 效果正文自带同一血量门槛时，条件前缀就是废话 */
    function conditionFor(cond, body) {
        const hit = CONDITION_DESC[String(cond || "").toLowerCase()];
        if (!hit || !hit.text) return "";
        return hit.hp && body.includes(hit.hp) ? "" : hit.text;
    }

    /* ---------- 效果文案 ----------
     * 每个 key 对应一个 (skill)=>句子。复合效果复用基础效果，保证口径一致。 */
    const E = {
        poison: (s) => statusText("poison", num(s.dur, 5)),
        burn: (s) => statusText("burn", num(s.dur, 3)),
        bleed: (s) => statusText("bleed", num(s.dur, 5)),
        water: (s) => statusText("water", num(s.dur, 3)),
        stun: (s) => statusText("stun", num(s.stunDur || s.dur, 1)),
        charm: (s) => statusText("charm", num(s.dur, 2)),
        fear: (s) => statusText("fear", num(s.dur, 3)),

        self_heal_percent_per_turn: (s) => `自身再生：每回合回复 ${pct(num(s.healPercentPerTurn || s.healPercent, 0.1))} 最大生命，${durText(num(s.dur, 3))}`,
        self_heal_percent_and_cure_one_status: (s) => `回复自身 ${pct(num(s.healPercent, 0.3))} 最大生命，并驱散 1 个负面状态`,
        self_heal_percent_and_attack_up: (s) => `回复自身 ${pct(num(s.healPercent, 0.3))} 最大生命，攻击提升 ${pct(num(s.atkUpPercent, 0.2))}，${durText(num(s.dur, 2))}`,
        full_heal_once_when_below_20pct: () => "生命首次跌破 20% 时回复全部生命（整场仅一次）",

        self_def_up_and_shield_and_heal: (s) => `防御提升 ${pct(num(s.defUpPercent, 0.5))}，获得 ${pct(num(s.shieldPercent, 0.3))} 最大生命的护盾，并回复 ${pct(num(s.healPercent, 0.2))} 生命，${durText(num(s.dur, 2))}`,
        ally_shield_all: (s) => `为所有存活的友军附加 ${pct(num(s.shieldPercentOfMax, 0.5))} 最大生命的护盾，持续 2 回合`,
        damage_reduce_and_reflect: (s) => `受到伤害降低 ${pct(num(s.reducePercent, 0.5))}，并反弹 ${pct(num(s.reflectPercent, 0.2))} 所受伤害，${durText(num(s.dur, 3))}`,
        reflect_aura: (s) => `反伤光环：它反弹 ${pct(num(s.reflectPercent, 0.2))} 所受伤害到你身上（护盾替你挡掉的那部分不反弹），${durText(num(s.dur, 3))}`,
        counter_on_hit: () => "被动：受到攻击时反击你",
        get_temp_def_percent_on_hit: (s) => `防御提升 ${pct(num(s.percent, 0.5))}，${durText(num(s.dur, 1))}`,
        atk_up_on_get_hit: (s) => `被动：受到攻击时攻击提升 ${pct(num(s.percent, 0.1))}，持续 2 回合`,
        atk_double_when_hp_below_30pct: () => "生命跌破 30% 时觉醒，攻击力永久翻倍（整场仅一次）",

        steal_mp: (s) => `吸取你 ${pct(num(s.percent || s.stealPercent, 0.2))} 的当前 MP`,
        steal_mp_to_hp_and_damage: (s) => `吸取你 ${pct(num(s.stealPercent, 0.3))} 的当前 MP 并转化为自身生命`,
        mp_zero_on_player: () => "清空你的全部 MP",
        eat_player_hp_to_shield_and_damage: (s) => `吞噬你 ${pct(num(s.shieldPercentOfPlayerHp, 0.3))} 的当前生命，并把吞掉的血量化作护盾`,

        debuff_player_atk_down: (s) => `你的攻击降低 ${pct(num(s.debuffPercent, 0.3))}，${durText(num(s.dur, 2))}`,
        debuff_player_crit_down: (s) => `你的暴击降低 ${pct(num(s.debuffPercent, 0.5))}，${durText(num(s.dur, 2))}`,
        cleanse_player_and_permanent: (s) => `为你驱散全部负面状态，并永久提升 ${pct(num(s.atkUpPercent, 0.1))} 攻击、${pct(num(s.defUpPercent, 0.1))} 防御`,

        summon: (s) => `召唤 ${num(s.summonCount || s.clones, 1)} 个【${summonName(s.summon)}】`,
        spawn_3_clones: (s) => `分裂出 ${num(s.clones, 2)} 个分身助战`,
        spawn_clones_and_steal_card: (s) => `分裂出 ${num(s.clones, 2)} 个分身，并偷走你手中的一张牌（本场战斗无法再用）`,
        revive_and_heal_allsheep: (s) => `唤醒羊族之力：所有存活的羊族敌人回复 ${pct(num(s.healPercent, 0.5))} 最大生命`,

        field_burn: (s) => `点燃战场：你每回合损失 ${pct(num(s.playerHpPercentLossPerTurn, 0.1))} 最大生命，${durText(num(s.dur, 3))}`,
        enter_chaos_state: (s) => `进入混沌之躯：自身受伤降低 ${pct(num(s.reduceDamagePercent, 0.5))}，你每回合损失 ${pct(num(s.perTurnDamagePercent, 5) / 100)} 最大生命，${durText(num(s.dur, 2))}`,
        double_attack_next_two_turns: () => "此后 2 回合它的每次攻击都会多打一段",
        three_times_aoe_ignore_def: () => "以上伤害无视你的防御",
        transform_to_true_dragon: () => "生命跌破 10% 时化出真龙形态：攻击 +50%、防御 +30%、暴击 +20%，并回复 20% 生命",
        morning_crow: () => "发出清晨的啼叫，扰乱心神"
    };

    /* 别名与复合效果：复用基础条目，保证同一状态在任何技能里口径一致 */
    E.apply_bleed = E.bleed;
    E.self_regen_percent_per_turn = E.self_heal_percent_per_turn;
    E.heavy_debuff_player_atk_down = E.debuff_player_atk_down;
    E.cleanse_player_and_permanent_buff_player = E.cleanse_player_and_permanent;
    E.charm_and_burn = (s) => `${E.charm(s)}，并${E.burn(s)}`;
    E.charm_and_self_immunity = (s) => `${E.charm(s)}，同时自身 ${num(s.immunityTurns, 3)} 回合内免疫负面状态`;
    E.stun_and_summon = (s) => `${E.stun(s)}；${E.summon(s)}`;

    /* 复合 key 的兜底拆解：按长度倒序匹配，命中后掩掉，避免 "burn" 抢走 "field_burn" */
    const PATTERNS = Object.keys(E).sort((a, b) => b.length - a.length);
    function describeEffect(effect, skill) {
        const key = String(effect || "").toLowerCase();
        if (!key) return [];
        if (E[key]) return [E[key](skill)];
        let rest = "," + key + ",";
        const out = [];
        PATTERNS.forEach((p) => {
            const needle = "," + p;
            const at = rest.indexOf(needle);
            if (at === -1) return;
            const tail = rest.slice(at + needle.length);
            if (!/^[,_]/.test(tail)) return;                       /* 必须是完整词段 */
            rest = rest.slice(0, at) + ",\u0000".repeat(p.length) + tail;
            out.push(E[p](skill));
        });
        return out.length ? out : ["施展出难以名状的法术"];
    }

    /* ---------- 整条技能 ---------- */
    function describeSkill(skill) {
        const s = skill || {};
        const bits = [];
        const key = String(s.effect || "").toLowerCase();
        const hits = key.includes("three_times") ? 3 : num(s.hits, 1);
        if (s.damagePercentEach) {
            bits.push(hits > 1
                ? `连续 ${hits} 段攻击，每段造成攻击力 ${Math.round(Number(s.damagePercentEach))}% 伤害`
                : `造成攻击力 ${Math.round(Number(s.damagePercentEach))}% 伤害`);
        } else if (s.damagePercentMin && s.damagePercentMax) {
            bits.push(`造成攻击力 ${Math.round(Number(s.damagePercentMin))}%~${Math.round(Number(s.damagePercentMax))}% 伤害`);
        } else if (s.damagePercent) {
            bits.push(`造成攻击力 ${Math.round(Number(s.damagePercent))}% 伤害${hits > 1 ? `（${hits} 段）` : ""}`);
        } else if (hits > 1) {
            bits.push(`连续攻击 ${hits} 次`);
        }
        if (s.damageType === "arts" && bits.length) {
            bits[0] += "（🔮法术：仅受法抗百分比减免，无视防御且无法被闪避）";
        }
        if ((s.ignoreDef || s.ignoreDefPercent) && !/无视你的防御|无视防御/.test(bits.join(""))) {
            bits.push(s.ignoreDefPercent
                ? `无视你 ${pct(num(s.ignoreDefPercent, 0.5))} 的防御`
                : "无视你的防御");
        }
        describeEffect(s.effect, s).forEach((t) => bits.push(t));
        if (s.proc && s.proc.status) {
            bits.push(statusText(String(s.proc.status).toLowerCase(), num(s.proc.dur, 1)));
        }
        const body = bits.filter(Boolean).join("；") || "积蓄力量，未见明显效果";
        const cond = conditionFor(s.condition, body);
        const text = (cond ? cond + "，" : "") + body;
        return { condition: cond, body: body, text: text };
    }

    const GameSkillText = { describeSkill, describeEffect, describeCondition, statusText, EFFECT_TEXT: E };
    root.GameSkillText = GameSkillText;
    if (typeof module !== "undefined" && module.exports) module.exports = GameSkillText;
})(typeof globalThis !== "undefined" ? globalThis : window);
