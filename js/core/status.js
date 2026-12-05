/* =========================================================
 * status.js — 状态系统（无 DOM 依赖）
 * ========================================================= */
(function (root) {
    "use strict";
    const U = root.GameUtil;
    const C = root.GameConst;
    const { GameLog, GameFx } = { GameLog: root.GameLog.scoped("battle"), GameFx: root.GameFx };

    function normalizeStatusKey(key) {
        const raw = String(key || "").trim().toLowerCase().replace(/[_-\s]/g, "");
        return C.STATUS_KEY_MAP[raw] || key;
    }
    function isNegativeStatus(key) { return C.NEGATIVE_STATUS.includes(normalizeStatusKey(key)); }
    function hasNegativeStatus(actor) {
        if (!actor || !actor.statuses) return false;
        return Object.keys(actor.statuses).some((k) => isNegativeStatus(k));
    }
    function actorName(target) { return target === root.GAME.player ? "你" : (target ? target.name : ""); }
    function fxOn(name, target) { if (GameFx && GameFx.fx) GameFx.fx(name, target); }

    /* =========================================================
     * 状态时序模型：
     *  - tickStatuses 在"拥有者回合结束"时结算（掉血/回复 + 计时递减）；
     *  - fresh：当回合施加的状态跳过回合末首次递减，保证 dur=N 覆盖
     *    N 个完整对方行动窗口（护盾/减伤/无敌等在敌方阶段兑现）；
     *  - 未标记 fresh 的增益/减益正常递减：dur=N 持续 N 个自身回合。
     * ========================================================= */
    function applyStatus(target, key, dur = 1, meta = {}, opts = {}) {
        if (!target) return;
        if (!target.statuses) target.statuses = {};
        key = normalizeStatusKey(key);
        dur = Number(dur) || 1;
        meta = Object.assign({}, meta);
        const wantFresh = !!(opts && opts.fresh);
        if (wantFresh) meta._fresh = true;
        if (isNegativeStatus(key) && target.statuses.immune) {
            const immune = target.statuses.immune;
            if (immune.count > 0) {
                immune.count--;
                if (immune.count <= 0) delete target.statuses.immune;
                GameLog.push(`${actorName(target)} 免疫了负面状态`, "success");
                fxOn("immuneBlock", target);
                return;
            }
        }
        if (key === "shield") {
            const addValue = U.toInt(meta.value || meta.shield, 0);
            const existing = target.statuses.shield;
            if (!existing) {
                target.statuses.shield = {
                    value: Math.max(0, addValue), dur: dur,
                    _fresh: !!meta._fresh
                };
            } else {
                existing.value += Math.max(0, addValue);
                existing.dur = Math.max(existing.dur || 0, dur);
                if (meta._fresh) existing._fresh = true;
            }
            GameLog.push(`${actorName(target)} 获得护盾 ${addValue}`, "info");
            fxOn("shield", target);
            return;
        }
        const existing = target.statuses[key];
        if (!existing) target.statuses[key] = Object.assign({ dur }, meta);
        else {
            existing.dur = Math.max(existing.dur || 0, dur);
            Object.assign(existing, meta);
            if (meta._fresh) existing._fresh = true; // 刷新时保留 fresh 标记，否则清除陈旧标记
            else delete existing._fresh;
        }
        const info = C.STATUS_INFO[key];
        let label = key;
        if (info) {
            const d = info.desc || "";
            const at = d.indexOf("：");
            label = `${info.emoji}${at > 0 ? d.slice(0, at) : d} ${key}`;
        }
        GameLog.push(`${actorName(target)} 获得状态：${label}（${dur}回合）`, "purple");
        fxOn(key, target);
    }

    function applyStatusBundle(target, bundle, defaultDur = 1, opts = {}) {
        if (!target || !bundle) return;
        if (Array.isArray(bundle)) {
            bundle.forEach((item) => {
                if (!item) return;
                if (typeof item === "string") applyStatus(target, item, defaultDur, {}, opts);
                else if (item.key) applyStatus(target, item.key, item.dur || item.duration || defaultDur, item, opts);
            });
            return;
        }
        if (typeof bundle === "object") {
            const dur = bundle.dur || bundle.duration || defaultDur;
            Object.keys(bundle).forEach((rawKey) => {
                if (["dur", "duration", "permanent", "accumulate"].includes(rawKey)) return;
                const value = bundle[rawKey];
                if (value === false || value === null || value === undefined) return;
                const key = normalizeStatusKey(rawKey);
                if (key === "shield") { applyStatus(target, "shield", dur, { value: U.toInt(value, 0) }, opts); return; }
                if (typeof value === "object") { applyStatus(target, key, dur, value, opts); return; }
                if (typeof value === "number") { applyStatus(target, key, dur, { percent: value }, opts); return; }
                if (value === true) applyStatus(target, key, dur, {}, opts);
            });
        }
    }

    function cleanseStatuses(target, spec) {
        if (!target || !target.statuses) return;
        /* 净化圈的纪律：只在真摘掉过东西的那一次出画。空放一次净化（身上没负面）
           就演一圈"解除了什么"，是在骗玩家——日志里那句"没有可清除的负面状态"说的就是这种场合。 */
        if (spec === true || spec === "all") {
            const gone = Object.keys(target.statuses).filter((k) => isNegativeStatus(k));
            gone.forEach((k) => { delete target.statuses[k]; });
            GameLog.push(`${actorName(target)} 清除了所有负面状态`, "success");
            if (gone.length) fxOn("cleanse", target);
            return;
        }
        if (Array.isArray(spec)) {
            let gone = 0;
            spec.forEach((k) => {
                const key = normalizeStatusKey(k);
                if (target.statuses[key]) { delete target.statuses[key]; gone++; }
            });
            GameLog.push(`${actorName(target)} 清除了指定负面状态`, "success");
            if (gone) fxOn("cleanse", target);
            return;
        }
        const negative = Object.keys(target.statuses).filter((k) => isNegativeStatus(k));
        if (negative.length) {
            delete target.statuses[negative[0]];
            GameLog.push(`${actorName(target)} 清除了一个负面状态`, "success");
            fxOn("cleanse", target);
        } else GameLog.push("没有可清除的负面状态", "info");
    }

    /* 回合结束时结算：中毒/火焰领域掉血、再生/回能，然后所有状态计时 -1
       （_fresh 标记的状态跳过本次递减：保证施加当回合不被消耗） */
    function tickStatuses(actor) {
        if (!actor || !actor.statuses) return false;
        const statuses = actor.statuses;
        const name = actorName(actor);
        if (actor.hp > 0) {
            if (statuses.poison) {
                const dmg = Math.max(1, Math.round((actor.hpMax || 1) * (statuses.poison.percent || 0.05)));
                GameLog.push(`${name} 受到中毒伤害`, "danger");
                root.applyDamage(actor, dmg, null, { noReflect: true, noCounter: true, noBleed: true });
            }
            if (statuses.flameField) {
                const dmg = Math.max(1, Math.round((actor.hpMax || 1) * (statuses.flameField.percent || 0.10)));
                GameLog.push(`${name} 受到火焰领域灼烧`, "danger");
                root.applyDamage(actor, dmg, null, { noReflect: true, noCounter: true, noBleed: true });
            }
            if (statuses.regen && statuses.regen.percent && actor.hp > 0) {
                const heal = Math.max(1, Math.round((actor.hpMax || 1) * statuses.regen.percent));
                root.healActor(actor, heal);
                GameLog.push(`${name} 回复了 ${heal} 点生命`, "success");
            }
            if (statuses.mpRegen && statuses.mpRegen.percent && actor.mpMax) {
                const mp = Math.max(1, Math.round((actor.mpMax || 1) * statuses.mpRegen.percent));
                root.recoverMp(actor, mp);
                GameLog.push(`${name} 回复了 ${mp} 点MP`, "info");
            }
        }
        Object.keys(statuses).forEach((key) => {
            const s = statuses[key];
            if (!s || s.permanent) return;
            if (s._fresh) { delete s._fresh; return; }
            if (s.dur !== undefined && s.dur !== null) {
                s.dur--;
                if (s.dur <= 0) delete statuses[key];
            }
        });
        root.GameFx.dirty("player"); root.GameFx.dirty("enemies");
        return actor.hp <= 0;
    }

    const GameStatus = { normalizeStatusKey, isNegativeStatus, hasNegativeStatus, applyStatus, applyStatusBundle, cleanseStatuses, tickStatuses };
    root.GameStatus = GameStatus;
    Object.assign(root, { applyStatus, applyStatusBundle, cleanseStatuses, tickStatuses, normalizeStatusKey, isNegativeStatus, hasNegativeStatus });
    if (typeof module !== "undefined" && module.exports) module.exports = GameStatus;
})(typeof globalThis !== "undefined" ? globalThis : window);
