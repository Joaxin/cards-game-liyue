/* =========================================================
 * talisman.js — 生肖信物被动：击败（或宽恕后获赠）某生肖的「王」即永久持有其信物
 * 两类生效方式：
 *  - 战斗开场：开战瞬间施加 permanent 信物状态 / 直接结算（由 battle.js 开战钩子调用）
 *  - 常驻属性：pig/tiger/dragon 并入 recalcPlayerStats（player.js 读取 statBonus()）
 * 信物状态以 _talisman 标记：开战时不重置玩家状态，故先清除旧信物状态再重新施加。
 * ========================================================= */
(function (root) {
    "use strict";
    const U = root.GameUtil;
    const GAME = root.GAME;
    /* 日志左栏那张分类图标读的是 entry.cat；归属由这一行给，本文件的调用点不用各写一遍 */
    const GameLog = root.GameLog.scoped("grow");

    const TALISMANS = [
        { zid: "rat",     emoji: "🐭", name: "鼠之信物", desc: "开战时立即回复 3 点 MP" },
        { zid: "ox",      emoji: "🐂", name: "牛之信物", desc: "开战时防御 +6%" },
        { zid: "rabbit",  emoji: "🐇", name: "兔之信物", desc: "开战时闪避 +4%" },
        { zid: "snake",   emoji: "🐍", name: "蛇之信物", desc: "开战时暴击 +4%" },
        { zid: "horse",   emoji: "🐎", name: "马之信物", desc: "开战时攻击 +6%" },
        { zid: "sheep",   emoji: "🐑", name: "羊之信物", desc: "战斗中每回合回复 2% 最大生命" },
        { zid: "monkey",  emoji: "🐒", name: "猴之信物", desc: "战斗中每回合回复 2% 最大蓝" },
        { zid: "chicken", emoji: "🐓", name: "鸡之信物", desc: "开战时清除所有负面状态" },
        { zid: "dog",     emoji: "🐕", name: "狗之信物", desc: "开战时获得 10% 最大生命的护盾" },
        { zid: "pig",     emoji: "🐖", name: "猪之信物", desc: "最大生命 +8%（常驻）" },
        { zid: "tiger",   emoji: "🐯", name: "虎之信物", desc: "攻击 +4%、暴击 +2%（常驻）" },
        { zid: "dragon",  emoji: "🐉", name: "龙之信物", desc: "攻击 +3%、防御 +3%、生命 +5%（常驻）" }
    ];

    function owned(zid) {
        return (GAME.deadUniques || []).includes(zid + "_king");
    }
    function ownedList() { return TALISMANS.filter((t) => owned(t.zid)); }

    /* 常驻属性加成：recalcPlayerStats 每次重算时读取，天然幂等、不入存档 */
    function statBonus() {
        const b = { atkPercent: 0, defPercent: 0, crit: 0, dodge: 0, hpMult: 1 };
        if (owned("pig")) b.hpMult *= 1.08;
        if (owned("tiger")) { b.atkPercent += 0.04; b.crit += 0.02; }
        if (owned("dragon")) { b.atkPercent += 0.03; b.defPercent += 0.03; b.hpMult *= 1.05; }
        return b;
    }

    function clearPrevious(p) {
        Object.keys(p.statuses || {}).forEach((k) => {
            if (p.statuses[k] && p.statuses[k]._talisman) delete p.statuses[k];
        });
    }
    /* 直接构造 permanent 状态：绕过 applyStatus 的单条日志（由开场汇总日志统一播报），
       且不写 dur —— 状态芯片按 dur!==undefined 显示剩余回合，permanent 状态也不参与递减 */
    function giveStatus(p, key, meta) {
        p.statuses[key] = Object.assign({ permanent: true, _talisman: true }, meta);
    }

    const START_EFFECTS = {
        rat(p) { const m = root.recoverMp(p, 3); return m > 0 ? `鼠·开场MP+${m}` : ""; },
        ox(p) { giveStatus(p, "defUp", { percent: 0.06 }); return "牛·防御+6%"; },
        rabbit(p) { giveStatus(p, "dodgeUp", { percent: 0.04 }); return "兔·闪避+4%"; },
        snake(p) { giveStatus(p, "critUp", { percent: 0.04 }); return "蛇·暴击+4%"; },
        horse(p) { giveStatus(p, "atkUp", { percent: 0.06 }); return "马·攻击+6%"; },
        sheep(p) { giveStatus(p, "regen", { percent: 0.02 }); return "羊·回合末回血"; },
        monkey(p) { giveStatus(p, "mpRegen", { percent: 0.02 }); return "猴·回合末回蓝"; },
        chicken(p) {
            const negs = Object.keys(p.statuses).filter((k) => root.isNegativeStatus(k));
            negs.forEach((k) => delete p.statuses[k]);
            return negs.length ? `鸡·驱散${negs.length}个负面` : "鸡·净化（无负面）";
        },
        dog(p) {
            const v = Math.max(1, Math.round((p.hpMax || 1) * 0.10));
            giveStatus(p, "shield", { value: v });
            return `狗·护盾${v}`;
        }
    };

    function onBattleStart() {
        const p = GAME.player;
        if (!p) return;
        if (!p.statuses) p.statuses = {};
        clearPrevious(p);
        const lines = [];
        TALISMANS.forEach((t) => {
            const fn = START_EFFECTS[t.zid];
            if (!fn || !owned(t.zid)) return;
            const line = fn(p);
            if (line) lines.push(line);
        });
        if (lines.length) GameLog.push(`🔮 信物祝福：${lines.join(" · ")}`, "purple");
    }

    /* 新击败王后调用：重算常驻属性并把增量补给玩家，同时播报新信物。
       defeatedId 用于精确点名（首次调用时快照还没建立，靠它才不会漏播） */
    let knownZids = null;
    function refresh(defeatedId) {
        const now = ownedList();
        const nowZids = now.map((t) => t.zid);
        const before = knownZids;
        knownZids = nowZids;
        const p = GAME.player;
        if (!p) return;
        const oldHpMax = p.hpMax;
        root.recalcPlayerStats();
        const dHp = p.hpMax - oldHpMax;
        if (dHp > 0) p.hp = U.clamp(p.hp + dHp, 0, p.hpMax);
        const announce = (t) => GameLog.push(`🔮 获得信物【${t.emoji}${t.name}】：${t.desc}`, "success");
        if (defeatedId) {
            const t = TALISMANS.find((x) => defeatedId === x.zid + "_king");
            if (t) announce(t);
        } else if (before) {
            now.forEach((t) => { if (!before.includes(t.zid)) announce(t); });
        }
        root.GameFx.dirty("player");
    }

    root.GameTalisman = { TALISMANS, owned, ownedList, statBonus, onBattleStart, refresh };
})(typeof globalThis !== "undefined" ? globalThis : window);
