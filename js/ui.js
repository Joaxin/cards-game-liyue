/* =========================================================
 * ui.js — 全部 DOM 渲染与交互（订阅 GameLog / GameFx）
 * 刷新策略：核心逻辑只声明脏区块（GameFx.dirty），由 rAF 合并后统一刷新；
 * 列表类事件用事件委托，避免每次重建后反复绑事件。
 * ========================================================= */
(function ($) {
    "use strict";
    const root = typeof globalThis !== "undefined" ? globalThis : window;
    const U = root.GameUtil;
    const C = root.GameConst;
    const GAME = root.GAME;
    if (!$) return; // Node 环境下跳过 UI
    /* 日志左栏那张分类图标读的是 entry.cat；归属由这一行给，本文件的调用点不用各写一遍 */
    const GameLog = root.GameLog.scoped("system");

    /* ---------- 日志订阅 ---------- */
    /* 左栏那张分类脸：key 必须与各文件 scoped("<key>") 一一对上（tests/logcat.test.cjs 双向对账，
       多一张没人用的脸、少一张有脸没主，都算不合格）。默认档=系统：新文件忘了声明归属会落到这里，
       不会变成一行没脸的字。图标一律压到正文以下、稍降透明度——正文自己已经常带一张脸（🌿 💎 ⛔），
       两张贴在同一字号上就成了两张名片，左栏只该是「这一行属于哪一家」的标签。 */
    const LOG_CAT = {
        battle: { ico: "⚔️", name: "战斗" },
        map: { ico: "🗺️", name: "地图" },
        story: { ico: "💬", name: "剧情" },
        grow: { ico: "📈", name: "成长" },
        save: { ico: "💾", name: "存档" },
        system: { ico: "⚙️", name: "系统" }
    };
    /* 日志正文里的 **强调** 印成粗体：整段先转义再替换，星号换不出标签，注入的口子不开。
       没有这一手时，地图那几段长旁白里的星号会原样漏给玩家（js/map/gamemap.js 那条老香客的话）。 */
    function logBody(msg) {
        return U.escapeHtml(msg).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
    }
    root.GameLog.subscribe((entry) => {
        const $log = $("#log");
        if (!$log.length) return;
        let cls = "text-body";
        if (entry.type === "danger") cls = "text-danger";
        else if (entry.type === "success") cls = "text-success";
        else if (entry.type === "warning") cls = "text-warning";
        else if (entry.type === "info") cls = "text-primary";
        else if (entry.type === "purple") cls = "text-purple";
        const catKey = Object.prototype.hasOwnProperty.call(LOG_CAT, entry.cat) ? entry.cat : "system";
        const cat = LOG_CAT[catKey];
        /* data-cat 必须挂在这一层 div 上：styles.css 那六条收起规则筛的就是 #log > .log-line，
           挂到里面那张脸上（span）等于一行都筛不中——浏览器实测点「🗺️ 地图」会把 13 行全隐掉 */
        $log.prepend(`<div class="log-line ${cls}" data-cat="${catKey}"><span class="log-cat" title="${cat.name}">${cat.ico}</span>[${entry.time}] ${logBody(entry.msg)}</div>`);
        const children = $log.children();
        if (children.length > 150) children.slice(150).remove();
        /* 「点了没反应」类拒绝（未拥有/已达上限/战斗不能读档）必须被看见：
           #log-box 在全屏态刻意压在弹窗遮罩（1050）之下，光写日志等于隐形，故另走 toast 层。
           只认 push 的显式 toast 标记，不按 warning 色调一律弹（战斗事件全是 warning，会把拒绝淹掉） */
        if (entry.toast) toast(entry.msg);
    });

    /* ---------- 日志筛选（只看某一家） ---------- */
    /* chips 由 LOG_CAT 现生成，不写死在 index.html：加一档归属只动那一张表，
       不会出现「脸有六张、按钮七个」这类两处漂移。筛选本身一行 JS 都不写重排：
       只把当前档挂到 #log 的 data-filter 上，其余家的行由 CSS 整行收起（styles.css 那六条），
       于是刚落进来的新行自动遵守当前筛选，订阅者不必知道现在筛着谁。 */
    let logCat = "all";
    function renderLogFilter() {
        const $bar = $("#log-filter");
        if (!$bar.length) return;
        const chip = (k, label) => `<button type="button" class="log-chip${logCat === k ? " is-on" : ""}"`
            + ` data-f="${k}" aria-pressed="${logCat === k ? "true" : "false"}">${label}</button>`;
        $bar.html(chip("all", "全部") + Object.keys(LOG_CAT).map((k) => chip(k, `${LOG_CAT[k].ico} ${LOG_CAT[k].name}`)).join(""));
        $("#log").attr("data-filter", logCat);
    }
    renderLogFilter();
    /* 单选，不做叠加：叠两档就得再配一行「现在到底筛住了谁」的状态，那排 chips 反而说不清自己 */
    $(document).on("click", ".log-chip", function () {
        const f = $(this).attr("data-f");
        if (!f || f === logCat) return;
        logCat = f;
        renderLogFilter();
        toast(f === "all" ? `日志全放出来了，${Object.keys(LOG_CAT).length} 家的字一起刷。`
            : `只看 ${LOG_CAT[f].ico} ${LOG_CAT[f].name}，点「全部」放回。`);
    });

    /* 顶部居中的短提示：盖在弹窗之上（Bootstrap modal 1055），4 秒自隐，不接受点击。
       淘汰与到期走同一条退场（先淡出上移、走完再从 DOM 摘），所以一列 toast 一辈子只跳一次位：
       改前淘汰是从 DOM 里直接抽走（下面几条当场集体上顶），到期那条还要再顶一次。
       TOAST_OUT_MS 与 styles.css 里 .ui-toast 的退场时长（--dur-press = 160ms）同数。
       toast 有意不吃 --fx-t：倍速是战斗播放的速度，这是给人读的拒绝提示，2× 下放快只会更难读（见 plans/007 T10）。 */
    const TOAST_OUT_MS = 160;
    function dismissToast($t) {
        /* 只退一次场：淘汰与到期两条定时器会撞在同一条上（类就是"已在退场"的记账，不另存一份标记） */
        if (!$t || !$t.length || $t.hasClass("ui-toast-out")) return;
        $t.addClass("ui-toast-out");
        setTimeout(() => $t.remove(), TOAST_OUT_MS);
    }
    function toast(msg) {
        const $layer = $("#toast-layer");
        if (!$layer.length) return;
        const $t = $(`<div class="ui-toast">${U.escapeHtml(String(msg))}</div>`).appendTo($layer);
        /* 同屏最多三条（正在退场的那几条不计），超了先让最老的退场 */
        const kids = $layer.children(":not(.ui-toast-out)");
        if (kids.length > 3) dismissToast(kids.first());
        setTimeout(() => dismissToast($t), 4000);
    }

    /* ---------- 悬浮文字（锚定到对应角色卡片） ---------- */
    function anchorEl(anchor) {
        if (anchor === GAME.player) return document.getElementById("player-status");
        const idx = anchor ? GAME.enemies.indexOf(anchor) : -1;
        return idx >= 0 ? document.querySelector(`#enemy-portrait .enemy-card[data-idx="${idx}"]`) : null;
    }
    function anchorPos(anchor) {
        const el = anchorEl(anchor);
        if (el) {
            const r = el.getBoundingClientRect();
            return { left: r.left + r.width / 2, top: anchor === GAME.player ? r.top - 6 : r.top + r.height / 3 };
        }
        return { left: $(window).width() / 2 + (Math.random() - 0.5) * 240, top: $(window).height() / 2 + (Math.random() - 0.5) * 160 };
    }
    /* Canvas 爆发必须有真落点：飘字散一散是错落感，粒子在屏幕中央凭空炸开是 bug。
       地图层（碾压击杀）传来的是格子坐标拼的假角色，战斗层认不出 → 宁可不画，音效照走总线。 */
    function fxPos(anchor) {
        return anchorEl(anchor) ? anchorPos(anchor) : null;
    }
    /* 战斗倍速：一次性动画的 CSS 时长走 --fx-t（styles.css），元素移除时刻同步缩放，避免错拍 */
    function fxDur(ms) {
        const s = Number(GAME.battleSpeed);
        const k = (s === 2 || s === 0.5) ? s : 1;
        return Math.max(120, Math.round(ms / k));
    }
    /* 一次性特效的「基准时长」真源在 styles.css :root 的 --fx-* 上：CSS 用它播，JS 用它算摘类时刻，
       两头读同一个数才会对齐。测试桩里没有 CSSOM（getComputedStyle 不存在、假 documentElement 没 style），
       所以读不到就回落到 fallback。fallback 必须与 styles.css 里那条逐字相同 —— 这条由计划的核对命令把住。
       注意 CSS 自定义属性是不计算的，读回来形如 ".3s" / "  0.24s "，单位换算自己来，别指望 parseFloat 认 ms。 */
    const fxMsCache = {};
    function fxMs(name, fallback) {
        if (!(name in fxMsCache)) {
            let v = 0;
            if (typeof getComputedStyle === "function" && typeof document !== "undefined"
                && document.documentElement && document.documentElement.style) {
                const raw = String(getComputedStyle(document.documentElement)
                    .getPropertyValue("--fx-" + name) || "").trim();
                if (raw.endsWith("ms")) v = parseFloat(raw) || 0;
                else if (raw.endsWith("s")) v = (parseFloat(raw) || 0) * 1000;
            }
            fxMsCache[name] = v > 0 ? v : fallback;
        }
        return fxMsCache[name];
    }
    /* 同帧多枚飘字（同一拍里的护盾吸收+碎盾等）会叠在同一处糊成一坨：
       落点附近每多一枚，就横向错开一档、再晚 90ms 出场，倍速下一起缩放。 */
    const floatLedger = [];
    let floatPending = 0;

    /* ---------- 表现错峰（多段攻击/群攻） ---------- */
    /* 结算永远同步，这里只排画面。battle.js 在每段伤害结算前调 GameFx.unit() 划拍：
       第一拍（含出牌画面与第一段）立即出画，第二拍起每拍晚 90ms、600ms 封顶。
       拍与拍之间只错一次——排到队的飘字不再吃 floatLedger 的同锚点延迟，只保留横向错位。
       终局（death/victory/defeat/levelup）先冲刷队列再出画，最后一刀的数字绝不晚于结算。
       纯核心/无 ui 环境里 GameFx.unit() 是 no-op。 */
    const PRESENT_STEP_MS = 90;
    const PRESENT_MAX_MS = 600;
    const PRESENT_SLOTS = Math.ceil(PRESENT_MAX_MS / PRESENT_STEP_MS);
    const PRESENT_MAX_EVENTS = 240;
    let presentBurst = null;
    let presentUnit = null;
    let presentQueuedFloats = 0;
    const presentSlots = new Map();
    function presentResetBurst() { presentBurst = null; presentUnit = null; }
    /* 错峰是节奏不是动画：不吃 fxDur 的 120ms 地板，否则 2× 下第二、三拍会挤在同一刻。
       50ms 地板只防 2× 档把差距压成零。 */
    function presentDelay(slot) {
        const s = Number(GAME.battleSpeed);
        const k = (s === 2 || s === 0.5) ? s : 1;
        return Math.max(50, Math.round(Math.min(slot * PRESENT_STEP_MS, PRESENT_MAX_MS) / k));
    }
    function presentOpenUnit() {
        if (!uiOpts || !uiOpts.skillFx) return;
        if (!presentBurst) {
            presentBurst = { index: 0 };
            presentUnit = null;                 /* 第一拍立即出画 */
            if (typeof queueMicrotask === "function") queueMicrotask(presentResetBurst);
            else setTimeout(presentResetBurst, 0);
            return;
        }
        presentBurst.index++;
        const slot = Math.min(presentBurst.index, PRESENT_SLOTS);
        let entry = presentSlots.get(slot);
        if (!entry) {
            entry = { q: [], timer: 0 };
            presentSlots.set(slot, entry);
            entry.timer = setTimeout(() => {
                if (presentSlots.get(slot) === entry) presentSlots.delete(slot);
                presentFlushQueue(entry.q);
            }, presentDelay(slot));
        }
        presentUnit = entry;
    }
    root.GameFx.onUnit = presentOpenUnit;
    root.GameFx.onUnitEnd = presentResetBurst;
    function presentFlushQueue(q) {
        if (!q || !q.length) return;
        let floatOrder = 0;
        q.splice(0).forEach((ev) => {
            try {
                if (ev.kind === "float") {
                    presentQueuedFloats = Math.max(0, presentQueuedFloats - 1);
                    renderFloat(ev.text, ev.cls, ev.anchor, ev.pos, floatOrder++);
                } else renderFx(ev.name, ev.anchor, ev.pos);
            } catch (e) { /* 单条画面异常不拖垮队列 */ }
        });
    }
    function flushFxQueue() {
        presentResetBurst();
        Array.from(presentSlots.keys()).sort((a, b) => a - b).forEach((slot) => {
            const entry = presentSlots.get(slot);
            presentSlots.delete(slot);
            if (entry) { if (entry.timer) clearTimeout(entry.timer); presentFlushQueue(entry.q); }
        });
    }
    /* 开新场/关掉技能特效：旧排队作废，别让上一场的数字落进新一场 */
    function clearFxQueue() {
        presentResetBurst();
        presentSlots.forEach((entry) => { if (entry.timer) clearTimeout(entry.timer); });
        presentSlots.clear();
        presentQueuedFloats = 0;
    }
    root.GameFx.flushFxQueue = flushFxQueue;
    root.GameFx.clearFxQueue = clearFxQueue;
    const PRESENT_TERMINAL = { death: 1, victory: 1, defeat: 1, levelup: 1 };

    function renderFloat(text, cls, anchor, pos, queuedOrder) {
        const p = pos || anchorPos(anchor);
        const now = Date.now();
        let k = 0;
        for (let i = floatLedger.length - 1; i >= 0; i--) {
            if (floatLedger[i].until <= now) { floatLedger.splice(i, 1); continue; }
            if (Math.abs(floatLedger[i].x - p.left) < 64 && Math.abs(floatLedger[i].y - p.top) < 48) k++;
        }
        const dur = fxDur(fxMs("float", 900));
        let delay = 0;
        if (queuedOrder !== undefined) {
            /* 整拍已经错开过：这里只排同一拍里的多枚，绝不把两种延迟叠加 */
            delay = queuedOrder > 0 ? fxDur(PRESENT_STEP_MS * queuedOrder) : 0;
        } else {
            /* fxDur 有 120ms 地板：不先判 0，第一枚飘字也会晚 120ms 才出现 */
            const stagger = Math.min(k, 5) * 90;
            delay = stagger > 0 ? fxDur(stagger) : 0;
        }
        const dx = k ? (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 34 : 0;
        floatLedger.push({ x: p.left, y: p.top, until: now + delay + dur });
        const $el = $(`<div class="floating-dmg ${cls}">${U.escapeHtml(text)}</div>`);
        $el.css({ left: Math.round(p.left + dx) + "px", top: Math.round(p.top + (k ? 16 : 0)) + "px", position: "fixed", "z-index": 1049 });
        const counted = delay > 0;
        const put = function () { if (counted) floatPending--; $("body").append($el); setTimeout(() => $el.remove(), dur); };
        if (counted) { floatPending++; setTimeout(put, delay); } else put();
    }
    root.GameFx.onFloat = function (text, cls, anchor) {
        if ($(".floating-dmg").length + floatPending + presentQueuedFloats > 30) return;
        if (!uiOpts || !uiOpts.skillFx || !presentUnit || presentUnit.q.length >= PRESENT_MAX_EVENTS) {
            renderFloat(text, cls, anchor);
            return;
        }
        presentQueuedFloats++;
        presentUnit.q.push({ kind: "float", text, cls, anchor, pos: anchorPos(anchor) });
    };

    /* ---------- 技能/状态特效层 ---------- */
    /* 这两张表现在只剩「接线名册 + 活标志」：粒子配方在 js/fx-canvas.js 的
       STATUS_FX / SPECIAL_FX / CARD_* 表里。画面已由 Canvas 接管，旧的 e/a/n 字段没人读了。 */
    const FX_STATUS = {
        burn: {}, poison: {}, bleed: {}, water: {},
        stun: { shake: true }, charm: {}, fear: { shake: true },
        shield: {}, regen: {}, mpRegen: {},
        atkUp: {}, atkUpFlat: {}, defUp: {}, critUp: {}, dodgeUp: {},
        mresUp: {}, resDown: {},
        atkDown: {}, defDown: {}, critDown: {}, dodgeDown: {},
        reflect: {}, damageReduce: {}, immune: {}, invincible: {},
        mark: {}, counter: {}, flameField: {}, doubleAttack: {}
    };
    const FX_SPECIAL = {
        /* death 不在这张表里：它的画面是闸前那一片 Canvas 碎片（见下面 shardBurst 那段）。
           这里再挂一条配方，等于在同一颗点上多喷 14 颗紫点——同一句话说两遍。 */
        crit: { flash: true },
        heal: {}, summon: {},
        clone: {}, immuneBlock: {},
        dodge: {}, shieldBreak: {},
        /* strike 演在出招方（挥了一刀），blocked 演在承受方（这一刀没伤）：一个起点一个终点，不能合成一条 */
        strike: {}, blocked: {},
        cleanse: {},
        /* 打出牌的那一下：先按牌型给一颗脸，再按稀有度加一档——白<蓝<紫<橙，粒子数与动效逐级变大 */
        card_attack: {}, card_defense: {}, card_skill: {},
        card_common: {}, card_fine: {},
        card_rare: {}, card_epic: { shake: true }
    };
    /* ---------- 特殊状态的持续 SVG 光环 ---------- */
    const AURA_SVG = {
        charm: '<svg viewBox="0 0 20 20" width="15" height="15"><path d="M10 17.2C2.6 11.6 2.2 5.6 5.8 4 8 3 10 5.2 10 6.8 10 5.2 12 3 14.2 4 17.8 5.6 17.4 11.6 10 17.2Z" fill="#ff5d8f" stroke="#fff" stroke-width=".8"/></svg>',
        stun: '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 0l2 5.2 5.4.4-4.1 3.6 1.3 5.3L8 11.6 3.4 14.5l1.3-5.3L.6 5.6 6 5.2Z" fill="#ffd43b"/></svg>',
        burn: '<svg viewBox="0 0 16 20" width="14" height="18"><path d="M8 1C9.5 4.5 13 6 12.8 10.5 12.6 14.6 10.5 17 8 19 5.5 17 3.4 14.6 3.2 10.5 3 6 6.5 4.5 8 1Z" fill="#ff7a1a"/><path d="M8 8c1 1.8 2.4 3 2.2 5.2C10 15.6 9 17 8 18 7 17 6 15.6 5.8 13.2 5.6 11 7 9.8 8 8Z" fill="#ffd43b"/></svg>',
        invincible: '<svg viewBox="0 0 100 100" width="104" height="104"><circle cx="50" cy="50" r="46" fill="none" stroke="#fbbf24" stroke-width="3" stroke-dasharray="10 8" stroke-linecap="round"/></svg>'
    };
    function statusAuraInner(actor) {
        const parts = [];
        if (actor.statuses.charm) parts.push(`<span class="fx-aura-orbit fx-aura-charm">${[0, 120, 240].map((d) => `<i class="orb" style="transform:rotate(${d}deg) translateX(40px)">${AURA_SVG.charm}</i>`).join("")}</span>`);
        if (actor.statuses.stun) parts.push(`<span class="fx-aura-orbit fx-aura-stun">${[0, 120, 240].map((d) => `<i class="orb" style="transform:rotate(${d}deg) translateX(30px)">${AURA_SVG.stun}</i>`).join("")}</span>`);
        if (actor.statuses.burn) parts.push(`<span class="fx-aura-burn">${[0, 1, 2].map((i) => `<i class="aura-flame" style="animation-delay:${(i * 0.22).toFixed(2)}s">${AURA_SVG.burn}</i>`).join("")}</span>`);
        if (actor.statuses.poison) parts.push(`<span class="fx-aura-poison">${[["24%", "0s"], ["48%", ".55s"], ["70%", "1.05s"]].map(([l, d]) => `<i class="aura-bubble" style="left:${l};animation-delay:${d}"></i>`).join("")}</span>`);
        if (actor.statuses.invincible) parts.push(`<span class="fx-aura-ring">${AURA_SVG.invincible}</span>`);
        return parts.join("");
    }
    function statusAuraHtml(actor) {
        if (!uiOpts.skillFx || !actor || !actor.statuses) return "";
        const inner = statusAuraInner(actor);
        return inner ? `<div class="fx-status-aura">${inner}</div>` : "";
    }
    function statusAuraMini(actor) {
        if (!uiOpts.skillFx || !actor || !actor.statuses) return "";
        const inner = statusAuraInner(actor);
        return inner ? `<span class="fx-aura-mini"><div class="fx-status-aura">${inner}</div></span>` : "";
    }
    root.statusAuraHtml = statusAuraHtml;
    let shakeTimer = 0, shakeRank = 0;
    function screenShake(cls, ms) {
        const el = document.querySelector(".game-container");
        if (!el) return;
        /* 同一拍里 crit（硬震）之后还会来一记 hit（软震）：轻的不许把重的顶掉。
           同档重触发要清掉上一枚定时器，否则旧的到点会把这一次的类提前摘走 */
        const rank = cls === "fx-shake-hard" ? 2 : 1;
        if (rank < shakeRank) return;
        shakeRank = rank;
        if (shakeTimer) clearTimeout(shakeTimer);
        el.classList.remove("fx-shake-hard", "fx-shake-soft");
        void el.offsetWidth;
        el.classList.add(cls);
        shakeTimer = setTimeout(() => {
            shakeTimer = 0; shakeRank = 0;
            el.classList.remove(cls);
        }, fxDur(ms));
    }
    /* 出牌特效：弃用旧 emoji span，改走 Canvas 矢量分档（牌型×稀有度，见 js/fx-canvas.js）。
       牌型先到（card_attack/defense/skill），稀有度后到（card_common/fine/rare/epic），
       等稀有度那一声再一次性出画——两声都在 executeCard 里背靠背，缓冲一下就不会叠两份。 */
    let cardPendType = "card_skill";
    function fireCardCanvas(name, anchor) {
        if (name === "card_attack" || name === "card_defense" || name === "card_skill") {
            cardPendType = name;
            return;
        }
        const p = fxPos(anchor);
        if (p && root.GameFx && root.GameFx.cardBurstFromNames) {
            root.GameFx.cardBurstFromNames(cardPendType, name, p.left, p.top);
        }
        cardPendType = "card_skill";
    }
    /* 终局事件先冲刷队列；受击/暴击的震屏与红晕跟着它们那一拍走。
       入队时就把落点定格：队列要晚 90~600ms 才出画，期间敌人卡可能已重建/离场。 */
    root.GameFx.onFx = function (name, anchor) {
        if (PRESENT_TERMINAL[name]) { flushFxQueue(); renderFx(name, anchor); return; }
        if (!uiOpts || !uiOpts.skillFx || !presentUnit || presentUnit.q.length >= PRESENT_MAX_EVENTS) {
            renderFx(name, anchor);
            return;
        }
        presentUnit.q.push({ kind: "fx", name, anchor, pos: fxPos(anchor) });
    };
    function renderFx(name, anchor, pos) {
        /* 震屏与红晕属于打击反馈，不受技能特效开关影响 */
        if (name === "hit" && anchor === GAME.player) screenShake("fx-shake-soft", fxMs("shakeSoft", 240));
        if (name === "hit" || name === "crit") {
            /* 玩家侧不能挂 anchorEl 给的「状态：正常」那几个字上（等于看不见），也不能吃敌方那套
               brightness 提亮——深色面板一提亮就是闪白。红圈描在整块属性面板上，与红晕影 + 震屏同向 */
            const el = anchor === GAME.player
                ? (document.getElementById("player-stat-box") || anchorEl(anchor))
                : anchorEl(anchor);
            const cls = anchor === GAME.player ? "fx-hitflash-me" : "fx-hitflash";
            if (el) { el.classList.remove("fx-hitflash", "fx-hitflash-me"); void el.offsetWidth; el.classList.add(cls); setTimeout(() => el.classList.remove(cls), fxDur(fxMs("hitflash", 300))); }
            /* 敌方那一记白闪活不过下一次合并刷新：js/core/battle.js:507 在发完 hit 之后紧接着
               GameFx.dirty("enemies")，而 refreshEnemyUI 每次 flush 都把整块敌人区 .empty() 重建 —— 那张卡连节点一起被抽走，
               上面那道 classList.add 只演约 16ms（一帧），0.3s 的闪白没人看得见（玩家侧没事：#player-stat-box 是稳定节点）。
               改法并入 plans/003 立在同一个渲染函数里的那套「渲染自己记上次读数」（enemyBarPrev / lastSelEnemy，
               就在它们下面那行拼 class）：在敌人实例上打一次标记，让重建出来的新卡自带一次性 animation 类；
               标记只消费一次，之后与受击无关的刷新不会再闪。
               打完标记必须再 dirty 一次：本次 flush 可能已经先于这里跑完，不补一拍新节点永远带不上类。 */
            if (anchor !== GAME.player && anchor) {
                anchor._hitFx = 1;
                if (root.GameFx && root.GameFx.dirty) root.GameFx.dirty("enemies");
            }
        }
        if (name === "crit") {
            screenShake("fx-shake-hard", fxMs("shakeHard", 320));
            if (anchor === GAME.player) {
                const c = document.getElementById("hurt-vignette");
                if (c) { c.classList.remove("hv-run"); void c.offsetWidth; c.classList.add("hv-run"); }
            }
        }
        /* 死亡碎裂同理：属于"它没了"的反馈，不随技能特效开关一起关掉。
           这一层就是死亡的全部画面（紫点粒子已从 FX_SPECIAL 摘掉，同点不再重喷） */
        if (name === "death" && root.GameFx && root.GameFx.shardBurst) {
            const dp = pos !== undefined ? pos : fxPos(anchor);
            if (dp) root.GameFx.shardBurst(dp.left, dp.top, ["#a78bfa", "#64748b", "#475569"], 16);  /* 死亡碎裂改走 Canvas 碎片，告别 DOM .dying 克隆 */
        }
        if (name === "victory" || name === "levelup") {
            if (root.GameFx && root.GameFx.flashScreen) {
                root.GameFx.flashScreen("#fde047", fxDur(520));   /* 胜利/升级金闪收进 Canvas，告别 DOM #fx-flash */
            }
        }
        /* 战败那一记硬震与 :361 的暴击读同一个时长源（--fx-shake-hard），不再各写一个毫秒数：
           原先这里是裸 420，比动画本身（.32s）晚摘 100ms，视觉无差但让"单源"名不副实 */
        if (name === "defeat") screenShake("fx-shake-hard", fxMs("shakeHard", 320));
        if (!uiOpts.skillFx) return;
        const spec = FX_SPECIAL[name] || FX_STATUS[name];
        if (!spec) return;
        const isStatus = !!FX_STATUS[name];
        /* card_* 出牌画面已改走 Canvas 矢量层（fireCardCanvas），不再喷 emoji span；
           spec.shake（橙卡抖玩家面板）仍按原逻辑走，故这里不 return。 */
        if (name.indexOf("card_") === 0) fireCardCanvas(name, anchor);
        if (isStatus && root.GameFx && root.GameFx.statusBurst) {
            /* 状态特效改走 Canvas 矢量层（statusBurst）：fire 升腾 / buff 上飘 / debuff 下坠 / 护盾环，
               与卡牌同一引擎；持续的 SVG 光环（AURA_SVG）另行保留，不在此处。 */
            const p = pos !== undefined ? pos : fxPos(anchor);
            if (p) root.GameFx.statusBurst(name, p.left, p.top);
        } else if (name.indexOf("card_") !== 0) {
            /* 特殊战斗事件特效（heal / crit / dodge / shieldBreak / summon / clone / immuneBlock /
               strike / blocked / cleanse）已 Canvas 化（specialBurst），不再喷 emoji span；
               spec.flash（crit 白闪）/ shake 仍按原逻辑走。death 不在其中——它只有上面那一片碎片。 */
            const p = pos !== undefined ? pos : fxPos(anchor);
            if (p && root.GameFx && root.GameFx.specialBurst) root.GameFx.specialBurst(name, p.left, p.top);
        }
        if (spec.shake) {
            const el = anchorEl(anchor);
            /* 必须先摘类、强制回流，再 add：类已经在节点上时 classList.add 是 no-op，
               一记 --fx-shake（400ms）窗口里的第二次同名单击会完全不出画——keyframes 不会自己重启。
               摘类时刻继续读 fxMs("shake")，与 styles.css 的 .fx-shake 同一个数（样板见 :358 与 screenShake）。 */
            if (el) { el.classList.remove("fx-shake"); void el.offsetWidth; el.classList.add("fx-shake"); setTimeout(() => el.classList.remove("fx-shake"), fxDur(fxMs("shake", 400))); }
        }
        /* 白闪只留给「我方打出暴击」：被暴击已经走了红晕 + 重震屏，全屏暗背景上再铺一层白就是闪瞎 */
        if (spec.flash && anchor !== GAME.player && root.GameFx && root.GameFx.flashScreen) {
            root.GameFx.flashScreen("#ffffff", fxDur(220));   /* crit 白闪改走 Canvas 全屏闪屏，告别 DOM #fx-flash */
        }
    }

    /* ---------- rAF 合并刷新 ---------- */
    /* 持续光环余烬层（aura-canvas.js）接线：每次 UI 刷新后按角色对账。
     * 敌人卡每次刷新都会重建 DOM，所以发射器寄存在角色稳定键上（auraSyncActors），只更新 el 引用；
     * 否则每次刷新都从 lastEmit=0 重来，节流等于没有。受「技能特效」开关约束：
     * 关掉时传空表，只拆 ui: 组，地图坐标锚不受影响。 */
    const AURA_EMBER_KINDS = ["charm", "stun", "burn", "poison", "invincible"];
    const auraActorKeys = new WeakMap();
    let auraActorSeq = 0;
    /* A1（P009，2026-10-28）：这一场里已经演过「真龙·龙王」登场仪式的那只敌人。
       账本键就是 refreshEnemyUI 手里那个敌人实例对象本身——与 enemyBarPrev = new WeakMap()（本文件下方 :729）
       同族同口径：WeakSet 跟着实例回收，换一场战斗是新的敌人对象，绝不会串到下一场，所以没有"清账"那一步。
       不能用 e._instanceId：js/core/battle.js:2025 那个是 inst.id + "#" + (i+1)，是"组内序号"、跨场次会重复，
       拿它当键＝同一个龙王的第二场永远听不到仪式；而 _unitSeq 是 GameLog 侧的表现拍计数器，与敌人身份无关。
       仪式只配最重的一档；与 #18 的存废无关。 */
    const transformCeremonySeen = new WeakSet();
    function auraActorKey(actor) {
        let key = auraActorKeys.get(actor);
        if (!key) { key = "actor:" + (++auraActorSeq); auraActorKeys.set(actor, key); }
        return key;
    }
    function syncAuraEmbersAll() {
        if (!root.GameFx || !root.GameFx.auraSyncActors) return;
        const entries = [];
        /* 持续余烬是「状态在动」的第二通道（第一是 SVG 光环、第三是状态文字）。
           减动效（#5）把它摘掉：余烬画在 z-index:1048 的固定全屏层上，CSS 媒体查询管不到（见 #17 决策项）。 */
        const de = document.documentElement;
        const rmOn = !!de && (de.classList.contains("reduce-motion") || de.classList.contains("reduce-motion-os"));
        if (!rmOn && uiOpts.skillFx && GAME && GAME.player) {
            const actors = [GAME.player];
            if (GAME.enemies) for (const e of GAME.enemies) if (e) actors.push(e);
            for (const a of actors) {
                if (!a.statuses) continue;
                const el = anchorEl(a);
                if (!el) continue;
                const kinds = AURA_EMBER_KINDS.filter((k) => a.statuses[k]);
                if (kinds.length) entries.push({ key: auraActorKey(a), el, kinds });
            }
        }
        root.GameFx.auraSyncActors(entries);
    }

    root.GameFx.onFlush = function (todo) {
        const set = new Set(todo);
        /* 【修复】每段独立捕获异常：单段抛错不再吞掉同批其它区块的刷新（防 UI 半更新卡死） */
        const safe = (fn) => { try { fn(); } catch (e) { console.error("[UI刷新异常]", e); } };
        if (set.has("player")) safe(refreshPlayerUI);
        if (set.has("enemies")) safe(refreshEnemyUI);
        if (set.has("hand")) safe(renderHand);
        if (set.has("deck")) safe(updateDeckPreview);
        if (set.has("buttons")) safe(updateBattleButtons);
        if (set.has("collection")) safe(() => renderCollection($("#filter-type").val() || "", $("#filter-rarity").val() || ""));
        if (set.has("deployed")) safe(renderDeployed);
        if (set.has("progress")) safe(() => { renderChapterProgress(); updateChapterHint(); });
        safe(renderDmgEst);
        safe(syncAuraEmbersAll);
    };

    function notifyModalVisibility() {
        if (root.StoryEngine && root.StoryEngine.onModalVisibilityChange)
            root.StoryEngine.onModalVisibilityChange(!!document.querySelector(".modal.show"));
        syncHints();
    }
    function showModal(id) {
        const el = document.getElementById(id);
        if (!el) return;
        if (root.bootstrap && root.bootstrap.Modal) root.bootstrap.Modal.getOrCreateInstance(el).show();
        else if ($.fn.modal) $("#" + id).modal("show");
        notifyModalVisibility();
    }
    function hideModal(id) {
        const el = document.getElementById(id);
        if (!el) return;
        if (root.bootstrap && root.bootstrap.Modal) root.bootstrap.Modal.getOrCreateInstance(el).hide();
        else if ($.fn.modal) $("#" + id).modal("hide");
        notifyModalVisibility();
    }
    function showStorageWarning(error) {
        const el = document.getElementById("storage-warning");
        if (!el) return;
        el.classList.remove("d-none");
        el.textContent = "存档写入失败，当前进度可能无法保留。请检查浏览器存储权限或空间后刷新页面再试。" + (error && error.message ? "（" + error.message + "）" : "");
    }
    function openCardDetail(card) {
        if (!card) return;
        $("#modal-card-detail-title").text(card.name || "卡牌");
        $("#modal-card-detail-body").text(card.desc || "这张卡没有额外说明。");
        $("#modal-card-detail-meta").text(`${targetTypeName(card.targetType)} · ${card.mpCost || 0} MP`);
        showModal("modal-card-detail");
    }

    /* ---------- 规则弹窗：按当前态展开对应小节 ---------- */
    function defaultHelpSection() {
        const inBattle = !!GAME.battleActive || (GAME.enemies || []).length > 0;
        return inBattle || !(root.GameMap && root.GameMap.enabled()) ? "help-battle" : "help-map";
    }
    function expandHelpSection(id) {
        const el = document.getElementById(id);
        if (!el) return;
        if (root.bootstrap && root.bootstrap.Collapse) {
            root.bootstrap.Collapse.getOrCreateInstance(el, { toggle: false }).show();
            return;
        }
        el.classList.add("show");
        const trigger = document.querySelector(`[data-bs-target="#${id}"]`);
        if (trigger) {
            trigger.classList.remove("collapsed");
            trigger.setAttribute("aria-expanded", "true");
        }
    }
    function openHelp(sectionId) {
        const id = sectionId || defaultHelpSection();
        renderHelpLedger();       // 这本账现读现刷：这一局新撞上的东西，点开规则就该从「还没撞上」那栏下去
        expandHelpSection(id);
        showModal("modal-help");
        // 弹窗入场动画结束后再滚动，否则 scrollIntoView 会被 modal-dialog-scrollable 忽略
        if (typeof setTimeout === "function") setTimeout(() => {
            const el = document.getElementById(id);
            if (el && el.scrollIntoView) el.scrollIntoView({ block: "start" });
        }, 0);
    }

    /* ---------- 帮助速查：只改可见性，文档一个字不动 ---------- */
    /* 命中口径：条目 <li> 的整句里出现关键词就算一条（折起来的「📜 来由」也算，而且真搜到就自动摊开）；
       组标题（h6）本身被搜到时整组端出来——「家当」「走路这一手」这类路标词要的就是整组，不是某一条。
       手风琴平时只开一节（data-bs-parent 管着），搜索期间那道互斥必须摘掉：命中散在几节里时，
       Bootstrap 的 show() 会把先展开的那几节挤关（头一节还在过渡里则整次 show 直接作废），
       于是「灯」报命中 13 条屏上只剩 1 条、「共鸣」报 2 条一节也不开。清空关键词时装回互斥，只还搜索前那一节。 */
    let helpOpenBefore = null;
    let helpSearching = false;
    /* Bootstrap 把 parent 缓存在实例的 config 里，光改属性它不认，得 new 一次同元素实例顶掉注册表里那一个
       （Data.set 同键覆盖，走的是公开构造器）。不用 dispose：它把实例的 _element 置 null，在跑的过渡回调随后就炸。 */
    function helpAccordionSolo(solo) {
        const panel = document.getElementById("modal-help");
        if (!panel || typeof panel.querySelectorAll !== "function") return;
        Array.from(panel.querySelectorAll("#help-accordion .accordion-collapse")).forEach((el) => {
            if (solo) el.setAttribute("data-bs-parent", "#help-accordion");
            else el.removeAttribute("data-bs-parent");
            if (root.bootstrap && root.bootstrap.Collapse) new root.bootstrap.Collapse(el, { toggle: false });
        });
    }
    function collapseHelpSection(id) {
        const el = document.getElementById(id);
        if (!el) return;
        if (root.bootstrap && root.bootstrap.Collapse) {
            root.bootstrap.Collapse.getOrCreateInstance(el, { toggle: false }).hide();
            return;
        }
        el.classList.remove("show");
        const trigger = document.querySelector(`[data-bs-target="#${id}"]`);
        if (trigger) {
            trigger.classList.add("collapsed");
            trigger.setAttribute("aria-expanded", "false");
        }
    }
    function filterHelp(q) {
        const panel = document.getElementById("modal-help");
        /* 没有真 DOM（headless、或桩只给了 classList）时整段跳过：initUi 启动就调它，不许炸 */
        if (!panel || typeof panel.querySelectorAll !== "function") return 0;
        const term = String(q == null ? "" : q).trim().toLowerCase();
        const secs = Array.from(panel.querySelectorAll("#help-accordion .accordion-item")).map((item) => {
            const body = item.querySelector(".accordion-collapse");
            return {
                item, body, id: body && body.id,
                lis: Array.from(item.querySelectorAll(".accordion-body li")),
                groups: Array.from(item.querySelectorAll("h6.help-h"))
            };
        });
        const total = secs.reduce((n, s) => n + s.lis.length, 0);
        const wasSearching = helpSearching;
        if (term && !wasSearching) {
            helpOpenBefore = (secs.filter((s) => s.body && s.body.classList.contains("show"))[0] || {}).id || null;
            helpAccordionSolo(false);
        } else if (!term && wasSearching) {
            helpAccordionSolo(true);
        }
        helpSearching = !!term;
        /* 清空那一拍也得进下面这道循环：不然各节停在搜索留下的展开态，还不回原来那一节 */
        const inSearch = !!term || wasSearching;
        let hits = 0;
        const hitKeys = [];
        secs.forEach((s) => {
            const groupHit = s.groups.map((h6) => (h6.textContent || "").toLowerCase().includes(term));
            let live = 0;
            s.lis.forEach((li) => {
                const gi = li.parentElement ? s.groups.indexOf(li.parentElement.previousElementSibling) : -1;
                const on = !term || (gi >= 0 && groupHit[gi]) || (li.textContent || "").toLowerCase().includes(term);
                li.classList.toggle("d-none", !on);
                if (on) {
                    live++;
                    /* 只在真搜的时候记账：关键词清空时每条都算「在场」，那会把 84 条一次全记进去 */
                    if (term) { const kk = helpKey(li); if (kk) hitKeys.push(kk); }
                }
                /* 折在「📜 来由与细节」里的句子也算命中，但合着的时候玩家看不见——那就成了"报了你却找不到"。
                   所以：搜到就把里面真含这个词的那块摊开，关键词一空就合回去，平时还是那几行瘦的。 */
                if (typeof li.querySelectorAll === "function") Array.from(li.querySelectorAll("details")).forEach((d) => {
                    d.open = !!term && on && (d.textContent || "").toLowerCase().includes(term);
                });
            });
            s.groups.forEach((h6) => {
                const ul = h6.nextElementSibling;
                const n = ul ? Array.from(ul.querySelectorAll("li")).filter((li) => !li.classList.contains("d-none")).length : 0;
                h6.classList.toggle("d-none", n === 0);
            });
            hits += live;
            s.item.classList.toggle("d-none", live === 0);
            if (!inSearch || !s.id) return;
            const wantOpen = term ? live > 0 : s.id === helpOpenBefore;
            if (s.body.classList.contains("show") !== wantOpen) (wantOpen ? expandHelpSection : collapseHelpSection)(s.id);
        });
        if (!term) helpOpenBefore = null;
        const box = document.getElementById("help-hits");
        if (box) box.textContent = !term ? `共 ${total} 条` : hits ? `命中 ${hits} 条` : "一处也没搜到——换个说法试试";
        if (term && root.GameSave && root.GameSave.markHelpChecked) root.GameSave.markHelpChecked(hitKeys);
        renderHelpLedger();
        return hits;
    }

    /* ---------- 🔍 搜索记账：查过哪几条 + 哪几条这一局还没撞上 ----------
       账只有两本：meta 键 helpChecked（写 js/save.js:605 的 markHelpChecked，读 js/save.js:602 的 helpCheckedMap），
       和游戏本来就有的那几本收据（GAME.mapState 的界级册子、GAME.stats、🧭 罗盘、🌙 轮回数、结局名册）。
       「还没撞上」这四个字只说给下面 HELP_SIGNALS 这 18 条：一条一行，判据是现成的一个字段或现成的一个函数，
       出处钉在行末。潮信、烟、赌局、战斗里的打断与护盾……这些本作压根没有账，一条都不进这一栏——
       宁可不报，也不拿「你人已经到第三章了，所以这条应该见过」这种代理判断糊弄人。
       判据一律现读、不缓存，也不看条目位置：账的 key 是那句标题，条目重排、挪章节都照认。 */
    function helpKey(li) {
        const strong = li && typeof li.querySelector === "function" ? li.querySelector("strong") : null;
        let s = String((strong && strong.textContent) || "").replace(/\s+/g, " ").trim();
        if (!s) return "";
        /* 剥掉开头的 emoji 前缀（👟 / ⚡ / ✂️ / 🌫️）与句尾那个冒号，只留人话标题当 key */
        s = s.replace(/^(\p{Extended_Pictographic}[\s\uFE0F\u200D]*)+/u, "").replace(/[：:]\s*$/, "").trim();
        return s;
    }
    const helpMs = () => GAME.mapState || {};
    /* 界级册子那四记手法：任何一界有这笔账就算撞上（数组看长度／单值看非 0／表看有没有键／雾串看有没有 1） */
    function helpZoneArr(field) {
        const ms = helpMs();
        return Object.keys(ms).some((zid) => Array.isArray((ms[zid] || {})[field]) && (ms[zid] || {})[field].length > 0);
    }
    function helpZoneNum(field) {
        const ms = helpMs();
        return Object.keys(ms).some((zid) => Number((ms[zid] || {})[field] || 0) > 0);
    }
    function helpZoneTable(field) {
        const ms = helpMs();
        return Object.keys(ms).some((zid) => Object.keys((ms[zid] || {})[field] || {}).length > 0);
    }
    /* 神社借物背包（lamp/key/ferry/chisel/saw）那一格：任何一界手里有过就算撞上 */
    function helpZoneInv(field) {
        const ms = helpMs();
        return Object.keys(ms).some((zid) => Number((((ms[zid] || {}).inv) || {})[field] || 0) > 0);
    }
    function helpZoneFog() {
        const ms = helpMs();
        return Object.keys(ms).some((zid) => String((ms[zid] || {}).fog || "").indexOf("1") !== -1);
    }
    function helpStat(field) {
        return Number((GAME.stats || {})[field] || 0) > 0;
    }
    function helpMetaCount(fn) {
        return Number(root.GameSave && root.GameSave[fn] ? root.GameSave[fn]() : 0) || 0;
    }
    /* 一张明表：条目标题 → 判据。一行一条，src 钉死「这一条的账记在哪一行的哪个字段」（用例 js/help-ledger.test.cjs 逐行复核那一格还真是这个字段）。
       src 只给一笔主账；一句标题里并说两个动词的（摇树·掬水、钥与石封……），第二笔记在行末注释里，判据把两笔都问齐才敢说「撞上」。 */
    const HELP_SIGNALS = [
        { t: "疾风跑鞋", seen: () => helpZoneNum("shoe"), h: "穿上过这一界那双 👟", src: "js/save.js:530 shoe" },
        { t: "垂钓（岸上那一枚牌，没有按键）", seen: () => helpZoneArr("fishedSpots"), h: "在 🎣 牌前站满过 3 秒", src: "js/save.js:502 fishedSpots" },
        { t: "摇树 · 💧 掬水（林里与水上另两个动词，同样没有按键）", seen: () => helpZoneArr("shaken") || helpZoneNum("springs"), h: "摇过一棵树，或在泉眼上掬过水", src: "js/save.js:473 shaken" },   // 第二笔：掬水在 js/save.js:508 springs
        { t: "地图迷雾", seen: helpZoneFog, h: "走过路，雾里点亮过格子", src: "js/save.js:542 fog" },
        { t: "铜生肖钥 → 🕳️ 妖洞石封", seen: () => helpZoneNum("keyQuest") || helpZoneArr("doorGuard"), h: "接过换钥那一手，或撬开过一块石封", src: "js/save.js:486 keyQuest" },   // 第二笔：破封未胜在 js/save.js:467 doorGuard
        { t: "障带（只有五章有，三种材质）", seen: () => helpZoneNum("gateOpen") || helpZoneInv("ferry"), h: "开过一道闸口，或上过一次船", src: "js/save.js:482 gateOpen" },   // 第二笔：那条船在 js/save.js:543 inv
        { t: "烧过的地它记着", seen: () => helpZoneArr("burned"), h: "放过一把火，那片灰还留在地上", src: "js/save.js:472 burned" },
        { t: "烧掉一张牌", seen: () => helpZoneNum("burnUsed"), h: "在本界烧过那一张", src: "js/save.js:534 burnUsed" },
        { t: "界兽（会动、但不打仗的那些）", seen: () => helpZoneArr("laidBeasts"), h: "见过这一界落过地的脸", src: "js/save.js:521 laidBeasts" },
        { t: "它说过的话（卡下面那一栏）", seen: () => helpZoneTable("heardBeasts"), h: "挨到某只界兽跟前，它答过你一句", src: "js/save.js:527 heardBeasts" },
        { t: "野怪会重新聚集，但每一界就那么多", seen: () => helpZoneTable("tierKills"), h: "打过一只会补刷的野怪", src: "js/save.js:477 tierKills" },
        { t: "扎堆守藏（一圈同族守一口箱笼）", seen: () => helpStat("packsCleared"), h: "破过一圈扎堆守藏的箱笼", src: "js/save.js:551 packsCleared" },
        { t: "罗盘（小地图是道具，开局没有）", seen: () => GAME.compass === true, h: "从赢过猜拳的村民手上拿到过 🧭", src: "js/save.js:318 compass" },
        { t: "战败", seen: () => helpStat("losses"), h: "输掉过一场", src: "js/core/battle.js:2799 losses" },
        { t: "逃跑", seen: () => helpStat("escapes"), h: "从一场里全身而退过", src: "js/core/battle.js:2873 escapes" },
        { t: "暴击与闪避", seen: () => helpStat("crits") || helpStat("dodges"), h: "打过一次暴击，或躲开过一次", src: "js/core/battle.js:279 crits" },   // 第二笔：闪避在 js/core/battle.js:280 dodges
        { t: "传承", seen: () => helpMetaCount("readNg") > 0, h: "通关过一次（🌙 轮回 ≥ 1）", src: "js/save.js:632 readNg" },
        { t: "多结局", seen: () => helpMetaCount("seenEndingCount") > 0, h: "任何一个结局都见过", src: "js/save.js:600 seenEndingCount" }
    ];
    function helpCheckedLedger() {
        const hc = root.GameSave && root.GameSave.helpCheckedMap ? root.GameSave.helpCheckedMap() : null;
        return hc && typeof hc === "object" ? hc : {};
    }
    /* 查过、且有真账、而账上是空的——只有这几条配被说「这一局还没撞上」 */
    function helpGaps() {
        const hc = helpCheckedLedger();
        return HELP_SIGNALS.filter((r) => hc[r.t] && !r.seen());
    }
    function helpSignalSpec() { return HELP_SIGNALS.map((r) => ({ t: r.t, h: r.h, src: r.src })); }
    /* 有标题的条目总数：现数 DOM，不抄 index.html 里的数（那 84 条是文本的账，改一条字就漂） */
    function helpTitledCount() {
        const panel = document.getElementById("modal-help");
        if (!panel || typeof panel.querySelectorAll !== "function") return 0;
        return Array.from(panel.querySelectorAll("#help-accordion .accordion-body li")).filter((li) => helpKey(li)).length;
    }
    function helpLedgerHtml() {
        const esc = (s) => (U && U.escapeHtml ? U.escapeHtml(String(s)) : String(s));
        const hc = helpCheckedLedger();
        const n = Object.keys(hc).length;
        const gaps = helpGaps();
        const withLedger = HELP_SIGNALS.reduce((k, r) => k + (hc[r.t] ? 1 : 0), 0);
        const none = Math.max(0, helpTitledCount() - HELP_SIGNALS.length);
        let line = !n
            ? "🔍 你还没在规则里搜过东西。搜一个词试试；查过哪几条、这一局遇到过哪几条，都会记在这里。"
            : `🔍 查过的规则 <strong>${n}</strong> 条` + (withLedger
                ? ` · 其中 ${withLedger} 条能对上游戏记录，${gaps.length ? `有 <strong>${gaps.length}</strong> 条这一局还没遇到` : "这一局都遇到了"}`
                : " · 查过的这几条没有单独记录");
        if (gaps.length) line += `<details class="help-lore ms-1"><summary>看是哪几条</summary><ul class="list-unstyled mb-0 mt-1">` +
            gaps.map((r) => `<li>· ${esc(r.t)}——${r.h}</li>`).join("") + "</ul></details>";
        return line + (none > 0
            ? `<div class="mt-1">🧷 另有 ${none} 条规则没有单独记录（🌊 潮信、烟、赌局、战斗里的打断与护盾……）：查过就查过，这里不猜你遇到过没有。没有账，就不装懂。</div>`
            : `<div class="mt-1">🧷 还有些规则没有单独记录：查过就查过，这里不猜你遇到过没有。没有账，就不装懂。</div>`);
    }
    let helpLedgerLast = null;
    function renderHelpLedger() {
        const html = helpLedgerHtml();
        if (html === helpLedgerLast) return html;     // 内容没变就别重画：重画会把玩家刚点开的「看是哪几条」合回去
        const hits = $("#help-hits");
        /* 宿主是 index.html 里那颗搜索框所在的 <p>：这一格由 JS 现造、现拆，静态 HTML 一个字不动。
           打桩环境（headless 与各家测试的 jQuery 桩）没有 parent/find 也不炸——这本账读不出来就整行不画 */
        const host = hits && typeof hits.parent === "function" ? hits.parent() : null;
        if (!host || !host.length) return html;
        helpLedgerLast = html;
        if (typeof host.find === "function") host.find(".help-ledger-box").remove();
        host.append(`<div class="help-ledger-box small text-muted mt-1">${html}</div>`);
        return html;
    }

    /* ---------- 玩家面板 ---------- */
    function refreshPlayerUI() {
        const p = GAME.player;
        if (!p) return;
        $("#player-name").text(p.name);
        $("#player-level").text(p.level);
        const lvInfo = root.getLevelInfo(p.level);
        $("#player-exp").text(p.exp);
        $("#player-exp-max").text(lvInfo.expTo);
        /* 满级后经验条永远不动，看着像坏了——把真正的收益（🌟 星辉）就地显示出来 */
        const maxLv = (GAME.data && GAME.data.levels.length) || 20;
        const $sl = $("#player-starlight");
        if ($sl.length) {
            if (p.level >= maxLv) {
                const sl = root.starlightInfo();
                /* 封顶之后星辉还在攒，但换不到下一阶了——继续显示「本阶已攒 X/5000」等于报一个永远到不了的进度 */
                const got = sl.rank >= sl.max ? "" : `本阶已攒 ${sl.starlight % sl.step}/${sl.step}，`;
                $sl.removeClass("d-none").text(`🌟 ${sl.rank}/${sl.max}`)
                    .attr("title", `满级后经验变成星辉：${got}每 ${sl.step} 点换一阶（攻、生命上限各 +2%，共 ${sl.max} 阶）${sl.rank >= sl.max ? "；已封顶，再攒也不换了" : ""}`);
            } else $sl.addClass("d-none").text("");
        }
        $("#player-hp").text(p.hp);
        $("#player-hp-max").text(p.hpMax);
        $("#player-mp").text(p.mp);
        $("#player-mp-max").text(p.mpMax);
        const eff = root.getEffective(p);
        $("#player-atk").text(eff.atk);
        $("#player-def").text(eff.def);
        $("#player-res").text(eff.res);
        $("#player-crit").text(U.percent(eff.crit) + (eff.crit >= (Number(root.CRIT_HARD_CAP) || 0.8) ? "（封顶）" : ""));
        $("#player-dodge").text(U.percent(eff.dodge));
        /* 血条改走合成属性：width 是布局属性且吃 Bootstrap 那条 600ms 默认过渡（不吃倍速），
           换成 scaleX 之后条上不留字（原 "HP 12/50" 与上一行 #player-hp/#player-hp-max 是同一面板里的重复读数），
           压扁不影响任何可读性 —— 详见 plans/005 §T6 的四种底色实量表。分母保护不许省：hpMax 为 0 时
           Math.max(0, …)/0 会写出 scaleX(NaN)，条子当场消失。 */
        $("#hp-bar").css("transform", "scaleX(" + (p.hpMax > 0 ? Math.max(0, p.hp) / p.hpMax : 0) + ")");
        $("#mp-bar").css("transform", "scaleX(" + (p.mpMax > 0 ? Math.max(0, p.mp) / p.mpMax : 0) + ")");
        const pChips = statusChips(p);
        $("#player-status").html(statusAuraMini(p) + (pChips === "—" ? "正常" : pChips));
        const shield = p.statuses && p.statuses.shield;
        $("#player-shield").text(shield && shield.value > 0 ? `🛡️护盾：${shield.value}${shield.dur ? `（${shield.dur}回合）` : ""}` : "");
        /* 「趁热打铁」这类临时加出牌额度要看得见：加成时写成 3+1，而不是悄悄变一个数 */
        const limit = root.playLimit ? root.playLimit() : GAME.playCardsLimit;
        $("#play-limit").text(GAME.extraPlaysThisTurn > 0 ? `${GAME.playCardsLimit}+${GAME.extraPlaysThisTurn}` : limit);
        if (GAME.turnLabel !== undefined) {
            /* 回合徽记分态变色：玩家=绿（能动）、敌方=红（等着）、结束=深灰，扫一眼就知道该不该行动 */
            $("#turn-indicator").text(GAME.turnLabel)
                .removeClass("bg-secondary bg-success bg-danger bg-dark")
                .addClass(GAME.turnPhase === "player" ? "bg-success"
                    : GAME.turnPhase === "enemy" ? "bg-danger"
                    : GAME.turnPhase === "over" ? "bg-dark" : "bg-secondary");
        }
        /* 手机镜像血条（#m-quick）：窄屏下属性面板被排到手牌区之后，HP/MP 在战斗条上就地可见 */
        $("#m-quick").each(function () {
            $(".m-hp", this).text(p.hp); $(".m-hpm", this).text(p.hpMax);
            $(".m-mp", this).text(p.mp); $(".m-mpm", this).text(p.mpMax);
        });
    }

    /* ---------- 手牌区 ---------- */
    function targetTypeName(t) {
        if (t === "single") return "单体";
        if (t === "all") return "全体";
        if (t === "random") return "随机";
        if (t === "self") return "自身";
        return "—";
    }
    /* 上次渲染时被选中的那张卡的实例。为什么非有它不可：#hand-cards 每拍整块重建（js/ui.js:544），
       transition 跑不出新节点，于是「刚刚变成选中」在 DOM 里查无痕迹 —— 只能由渲染自己记一笔（样板 js/ui.js:1122 的 spLastHave）。
       记实例而不是下标：js/core/battle.js:759 打出牌后 splice 手牌，同一个下标已经换了一张卡。 */
    let lastSelHand = null;
    function renderHand() {
        /* 「手牌 x/N」排在那一排读数里，却写在这函数里：张数与上限谁变了都会重画手牌区，
           而上限那条路只喊 hand（player.js 的 updateBattleLimits 不喊 deck）——挂进牌库那一档就会在升级后停着旧数 */
        $("#hand-count").text(GAME.hand.length + "/" + GAME.handMax);
        /* 🔥 跨卡连段：只在真连起来（≥2）时露脸，换牌型/换场立刻回到「—」 */
        $("#combo-count").text(GAME.comboCount >= 2 ? `×${GAME.comboCount}` : "—");
        const $hand = $("#hand-cards").empty();
        if (!GAME.hand.length) {
            lastSelHand = null;
            $hand.append(`<div class="text-muted p-2">没有手牌</div>`);
            syncHints();
            return;
        }
        let curSel = null;
        GAME.hand.forEach((c, idx) => {
            const selected = GAME.selectedCardIndex === idx;
            /* 抬起/落回只在「选中换了人」的那一次渲染里带类；无关刷新比对为假 → 空串 → 新节点不带类 → 不重播 */
            const liftCls = selected && c !== lastSelHand ? " card-lift" : "";
            const dropCls = !selected && c === lastSelHand ? " card-drop" : "";
            if (selected) curSel = c;
            const baseCost = Number(c.mpCost) || 0;
            const cost = root.focusedCardCost ? root.focusedCardCost(c) : baseCost;
            const focused = !!(root.isFocusCard && root.isFocusCard(c));
            const focusLocked = !!(root.isFocusLocked && root.isFocusLocked(c));
            const play = root.cardPlayability ? root.cardPlayability(c) : {
                playable: !(GAME.phase !== "player" || GAME.playedThisTurn >= (root.playLimit ? root.playLimit() : GAME.playCardsLimit) || GAME.player.mp < cost),
                reason: GAME.phase !== "player" ? "当前无法出牌" : GAME.playedThisTurn >= (root.playLimit ? root.playLimit() : GAME.playCardsLimit) ? "本回合出牌次数已用完" : GAME.player.mp < cost ? "MP不足" : ""
            };
            const disabled = !play.playable;
            const mpShort = GAME.player.mp < cost;
            /* 禁用必须有原因：分优先级挂一枚徽记，别让人对着半透明卡片猜为什么点不了 */
            let why = "";
            if (!play.playable) {
                const label = GAME.phase !== "player" && /回合|出牌/.test(play.reason) ? "敌方回合"
                    : /凝神/.test(play.reason) ? "凝神中"
                        : /次数/.test(play.reason) ? "次数用完"
                            : /MP不足/.test(play.reason) ? "🔵不足" : play.reason;
                why = `<span class="badge ${/MP不足/.test(play.reason) ? "bg-warning text-dark" : "bg-secondary"}">${U.escapeHtml(label)}</span>`;
            }
            /* 桌面端快捷键角标：数字键 1~9 = 点这张卡（触屏无键盘，md 以下不显示） */
            let focusControl = "";
            if (root.toggleFocus && root.canFocusCard) {
                if (focused && focusLocked) {
                    focusControl = `<button type="button" class="card-focus active" aria-label="取消【${U.escapeHtml(c.name || "")}】的凝神" title="取消凝神，恢复本回合正常抽牌">取消凝神</button>`;
                } else if (focused) {
                    focusControl = `<span class="card-focus active" title="凝神已生效：这张牌本回合少费 1">凝神 -1</span>`;
                } else if (root.canFocusCard(c).can) {
                    focusControl = `<button type="button" class="card-focus" aria-label="凝神【${U.escapeHtml(c.name || "")}】" title="本回合先不用；下回合少摸 1 张，这张牌少费 1">凝神</button>`;
                }
            }
            const focusSaving = focused && cost < baseCost ? `<span class="focus-saving">少费 ${baseCost - cost}</span>` : "";
            const keyHint = idx < 9 ? `<span class="hand-key d-none d-md-inline">${idx + 1}</span>` : "";
            /* 卡面那两行都会被裁掉：名字走 text-truncate，描述在 styles.css:477 被 max-height:48px 截断。
               悬停要念的是全文，不是又一份截断——一枚 title 挂整张卡，名字和描述一起给（图鉴 1349 / 奖励三选一 3227 早就这么写的） */
            const fullText = c.desc ? c.name + " · " + c.desc : String(c.name || "");
            /* 卡面四问各占一处，谁也不压谁：
               费用印在画心右上角（朱砂实底＝付得起 / 虚线空心＝MP 不够 / 石绿＝免费），
               快捷键角标在左上角，流派 chip 与目标类型压进卡脚，禁用原因独占最后一行。
               根节点那个 title 必须留在整串的第一个：tests/battlefx.test.cjs 取的是第一个 title 当卡面全文。 */
            const $card = $(`
                <div class="card rarity-${c.rarity} ${schoolCls(c)} p-2 ${selected ? "selected" : ""}${liftCls}${dropCls} ${disabled ? "disabled opacity-50" : ""}${focusLocked ? " focus-locked" : ""}" data-idx="${idx}" title="${U.escapeHtml(fullText)}">
                    <span class="hand-cost">${costMark(c, "small" + (mpShort ? " mp-short" : ""), cost)}</span>
                    ${keyHint}
                    <div class="card-emoji">${cardFace(c)}</div>
                    <div class="card-name small fw-bold text-truncate">${U.escapeHtml(c.name)}</div>
                    <div class="card-desc">${U.escapeHtml(c.desc)}</div>
                    <div class="hand-foot">
                        ${schoolChip(cardSchool(c))}
                        <span class="small badge bg-secondary">${targetTypeName(c.targetType)}</span>
                        ${focusControl}
                        ${focusSaving}
                    </div>
                    <div class="hand-why">${why}</div>
                    <button type="button" class="card-detail-open" aria-label="查看【${U.escapeHtml(c.name || "")}】全文">全文</button>
                </div>
            `);
            $card.on("click", ".card-detail-open", (e) => {
                e.stopPropagation();
                e.preventDefault();
                openCardDetail(c);
            });
            $card.on("click dblclick", ".card-focus", (e) => {
                e.stopPropagation();
                e.preventDefault();
                if (e.type === "dblclick" || e.detail > 1) return;
                root.toggleFocus(c);
                renderHand();
                refreshEnemyUI();
            });
            $hand.append($card);
        });
        /* 窄屏手牌是横向条：选中的卡可能刚滚出可视区，就地滚回来，别让人看不出选了哪张 */
        const selEl = $hand.children(".selected")[0];
        if (selEl && selEl.scrollIntoView) selEl.scrollIntoView({ block: "nearest", inline: "center" });
        lastSelHand = curSel;
        syncHints();
    }
    function onHandCardClick(idx) {
        if (GAME.phase !== "player") return;
        const card = GAME.hand[idx];
        if (!card) return;
        if (root.isFocusLocked && root.isFocusLocked(card)) {
            GameLog.push("这张牌正在凝神，本回合不能打出；可点牌角的「取消凝神」", "info");
            return;
        }
        if (GAME.selectedCardIndex === idx) {
            if (["all", "self"].includes(card.targetType)) root.useSelectedCard();
            else { GAME.selectedCardIndex = null; renderHand(); refreshEnemyUI(); }
            return;
        }
        GAME.selectedCardIndex = idx;
        renderHand();
        /* 🎯 可选目标那枚环长在敌人卡的 class 上，只有 refreshEnemyUI 算得出来：选完牌顺手重画一次敌人区，
           否则环要等你点中某只才上脸——那时已经不需要提示了。取消选中走上面同一对，环才摘得掉 */
        refreshEnemyUI();
        if (["all", "self"].includes(card.targetType)) GameLog.push(`已选中【${card.name}】，再次点击该卡即可使用`, "info");
        else GameLog.push(`已选中【${card.name}】，请点击敌人目标使用`, "info");
    }

    /* 「下一手」意图：只看冷却与灵力，玩家只能干等它出招；peekEnemyIntent 把这一回合的骰子先摊开。
       那一处还没落盘、或这一手算不出结果时不追加任何东西——旧三态一个字节都不改 */
    function enemyIntentState(e) {
        if (typeof root.peekEnemyIntent !== "function") return "";
        const peek = root.peekEnemyIntent(e);
        if (!peek) return "";
        /* 跳过回合只有眩晕与魅惑两种来源，别的 reason 原样摆出来（先转义） */
        if (peek.kind === "skip") {
            const why = U.escapeHtml(peek.reason || "");
            const label = why.indexOf("魅惑") >= 0 ? "魅惑"
                : why.indexOf("眩晕") >= 0 ? "眩晕" : (why || "眩晕");
            return `<span class="cast-intent">🚫无法行动（${label}）</span>`;
        }
        if (peek.kind === "attack") return `<span class="cast-intent">🎯下一手 普通攻击${peek.interrupted ? "（被打断）" : ""}</span>`;
        if (peek.kind !== "skill") return "";
        /* 触发率/伤害只报玩家要算的那几个数：会不会放、放出来大概多疼 */
        const hits = Math.max(1, Number(peek.hits) || 1);
        let text = `🎯下一手 ${U.escapeHtml(peek.name || "未知招式")}`;
        const chance = Number(peek.chance);
        if (Number.isFinite(chance) && chance < 1) text += `（${U.percent(chance)}触发，否则普通攻击）`;
        if (peek.damagePercentEach) text += ` · 约${Math.round(Number(peek.damagePercentEach))}%攻击×${hits}`;
        else if (peek.damagePercentMin && peek.damagePercentMax) text += ` · 约${Math.round(Number(peek.damagePercentMin))}%~${Math.round(Number(peek.damagePercentMax))}%攻击×${hits}`;
        else if (peek.damagePercent) text += ` · 约${Math.round(Number(peek.damagePercent))}%攻击×${hits}`;
        else if (hits > 1) text += ` · ×${hits}`;
        if (peek.skill && root.GameSkillText) {
            const effectSkill = Object.assign({}, peek.skill);
            delete effectSkill.damagePercent;
            delete effectSkill.damagePercentMin;
            delete effectSkill.damagePercentMax;
            delete effectSkill.damagePercentEach;
            delete effectSkill.hits;
            if (String(effectSkill.effect || "").toLowerCase().includes("three_times")) effectSkill.effect = "";
            const detail = root.GameSkillText.describeSkill(effectSkill).text;
            if (detail && detail !== "积蓄力量，未见明显效果") text += " · " + U.escapeHtml(detail);
        }
        /* 打断门槛与引擎同一份：能打断就把门槛摆出来，王与领袖用过一次后改报额度已尽 */
        if (peek.interruptUsed) text += " · 本场打断已用";
        else if (Number(peek.interruptThreshold) > 0) text += ` · 单段≥${Math.round(Number(peek.interruptThreshold))}%可打断`;
        return `<span class="cast-intent">${text}</span>`;
    }

    /* 敌人「大招读条」：技能要过灵力和冷却两道闸才放得出来，玩家看得见才谈得上反制
     * 0 灵力的杂兵没有蓝条（normalizeEnemies 把 mpMax 取自 mp），它只剩冷却一道闸，就别印一条 0/0 的假蓝条 */
    function enemyCastState(e) {
        const skills = (e && e.skills) || [];
        if (!skills.length) return "";
        const cds = Array.isArray(e._skillCd) ? e._skillCd : [];
        let minCd = 0, minMp = 0, ready = 0;
        skills.forEach((s, i) => {
            const cd = Math.max(0, Number(cds[i]) || 0);
            if (cd > 0) { minCd = minCd ? Math.min(minCd, cd) : cd; return; }
            const cost = Number(s.mpCost || 0);
            if (cost > (Number(e.mp) || 0)) { minMp = minMp || cost; return; }
            ready++;
        });
        if (typeof root.enemySkillCandidates === "function") ready = root.enemySkillCandidates(e).length;
        let state;
        if (ready > 0) state = `<span class="cast-ready">⚡可施法${ready > 1 ? " ×" + ready : ""}</span>`;
        else if (minCd) state = `<span class="cast-cd">⏳招式冷却 ${minCd}回合</span>`;
        else if (minMp) state = `<span class="cast-mp">💤灵力不够放招</span>`;
        else state = `<span class="cast-cd">🚫当前条件不满足</span>`;
        const mp = (e.mpMax || 0) > 0 ? `🔵${e.mp}/${e.mpMax}` : "";
        return `<div class="small enemy-cast">${[mp, state, enemyIntentState(e)].filter(Boolean).join(" · ")}</div>`;
    }

    /* ---------- 敌人区 ---------- */
    /* 敌人血条没有"上一次宽度"可插值：节点每拍重建（js/ui.js:658），Bootstrap 那条 width 过渡对新节点不起作用 → 直接瞬移。
       做法与 #hand-cards 的抬起同一族（样板 js/ui.js:1122）：把上一次读数记在敌人实例上，渲染时把 from/to 塞进内联变量，
       新节点自带一次性 animation。WeakMap 跟着实例回收：换一场战斗是新的敌人对象，绝不会串到下一场。
       注意：本文只管"有没有起点可插值"，动的是哪个属性、多长、什么曲线归 P005（plans/005 §T6-enemy）。 */
    const enemyBarPrev = new WeakMap();
    /* 上次渲染时被选中的那只敌人的实例：抬起/落回只认它（样板同 js/ui.js:1122 的 spLastHave）。
       倒下后 js/core/battle.js:2091-2092 会把 selectedEnemyIndex 前移：那一次比对成立 → 新目标抬起一次，
       正好说明「现在打的是这个」，这是有意的，别当 bug 修。 */
    let lastSelEnemy = null;
    function refreshEnemyUI() {
        refreshCodexIfOpen();
        const $wrap = $("#enemy-portrait").empty();
        if (!GAME.battleActive || !GAME.enemies.length) {
            /* 「重新挑战」只在战败结算后才真能按（见 updateBattleButtons）：胜利后不给这个承诺 */
            const canRestart = !!(root.canRestartBattle && root.canRestartBattle());
            $wrap.append(`<div class="text-muted p-3">${!GAME.lastEnemyDef
                ? "当前没有敌人，点击“开始战斗”寻找对手。"
                : canRestart
                    ? "战斗已结束，点击“重新挑战”再打这一场，或点“开始战斗”另寻对手。"
                    : "点击“开始战斗”寻找对手。"}</div>`);
            lastSelEnemy = null;
            updateBattleButtons();
            return;
        }
        /* 🎯 可选目标要有脸：手上捏着「单体」牌时，还活着的敌人戴一枚石青环（styles.css 的 .enemy-card.targetable）。
           只有单体戴：引擎里只有它兑现你点的那一只（js/core/battle.js 的 single 分支读 targetIndex）；
           随机那一类点了也不算（同一处自己从活着的里面骰一只），全体/自身根本不用你挑——给它们戴环等于骗人。
           在循环外算一次：这一拍要么全戴要么全不戴，不该逐只再问一遍手上那张牌 */
        const selCard = GAME.selectedCardIndex === null || GAME.selectedCardIndex === undefined
            ? null : GAME.hand[GAME.selectedCardIndex];
        const aimSingle = GAME.phase === "player" && !!selCard && selCard.targetType === "single";
        let curSel = null;
        GAME.enemies.forEach((e, idx) => {
            const hpPct = Math.round((e.hp / e.hpMax) * 100);
            const prevPct = enemyBarPrev.has(e) ? enemyBarPrev.get(e) : hpPct;
            const barDrain = prevPct !== hpPct ? " bar-drain" : "";
            enemyBarPrev.set(e, hpPct);
            /* 受击闪白走同一套渲染侧记账，不另立第二份标记：renderFx 挨打时在敌人实例上打一次性的闪标记
               （打在彼时那个节点上只活一帧，节点每拍重建），这里取一次就地清零 ——
               于是只有"因那一记而重建出来的那一次"带类，后续与受击无关的刷新不会再闪。
               一次性 animation 挂新节点才会真跑（样板见上面 enemyBarPrev 那段）。
               片段照 liftCls/dropCls 的写法先在外面算好：模板里那个 class 串不许出现引号，
               tests/enemy-visual.test.cjs:208 用 class="enemy-card[^"]*"… 认 --boss-scale 那一段，插个带引号的三元就断。 */
            const hitFx = !!e._hitFx;
            if (hitFx) e._hitFx = 0;
            const hitCls = hitFx ? " fx-hitflash" : "";
            const statuses = statusChips(e);
            const shield = e.statuses && e.statuses.shield;
            const shieldText = shield && shield.value > 0 ? ` 🛡️${shield.value}${shield.dur ? `(${shield.dur}回合)` : ""}` : "";
            const selected = idx === GAME.selectedEnemyIndex ? "selected-enemy" : "";
            const isSel = !!selected;
            const liftCls = isSel && e !== lastSelEnemy ? " enemy-lift" : "";
            const dropCls = !isSel && e === lastSelEnemy ? " enemy-drop" : "";
            /* 死的戴环等于说"还能打它"：这一条跟着 hp 走，不跟 selectedCardIndex 走第二遍 */
            const aimCls = aimSingle && e.hp > 0 ? " targetable" : "";
            if (isSel) curSel = e;
            const rank = (root.SvgTemplates && SvgTemplates.getRank) ? SvgTemplates.getRank(e.id || "") : "";
            const rankCls = rank === "王" ? "rank-king" : rank === "王子" ? "rank-prince" : rank === "公主" ? "rank-princess" : "";
            const portraitHtml = (root.SvgTemplates && SvgTemplates.buildPortrait)
                ? SvgTemplates.buildPortrait(e)
                : `<div class="enemy-emoji" style="font-size:34px">${e.emoji || "👾"}</div>`;
            const artScale = (root.BossArt && BossArt.scaleOf) ? BossArt.scaleOf(e) : 1;
            /* 卡内层级按「读它的顺序」排：立绘 → 名字 → HP 读数与条 → 意图/施法 → 属性 → 状态。
               属性原来分两行（攻防抗 / 暴闪）各占一格，和名字抢注意力；并成一行并降到最小号。
               容器上不再挂 Bootstrap 的 border / p-2：那两个工具类带 !important，会把纸墨卡的 1px 墨线与内边距顶掉。 */
            const $card = $(`
                <div class="enemy-card m-1 text-center ${selected} ${rankCls}${liftCls}${dropCls}${hitCls}${aimCls}" data-idx="${idx}" style="--boss-scale:${artScale}">
                    ${portraitHtml}
                    <div class="enemy-name small fw-bold">${U.escapeHtml(e.name)}</div>
                    ${e._summonId ? `<div class="small text-info">🔗 召唤物${summonerNameOf(e) ? " · 出自 " + U.escapeHtml(summonerNameOf(e)) : ""}</div>` : ""}
                    <div class="enemy-hp small">HP：${e.hp}/${e.hpMax}${shieldText}</div>
                    <div class="progress mb-1" style="height:8px">
                        <div class="progress-bar bg-danger${barDrain}" style="--bar-from:${prevPct};--bar-to:${hpPct};transform:scaleX(${hpPct / 100});transform-origin:left center"></div>
                    </div>
                    ${enemyCastState(e)}
                    <div class="enemy-meta small text-muted">攻:${e.atk} 防:${e.def} 抗:${e.res || 0} · 暴:${U.percent(e.crit)} 闪:${U.percent(e.dodge)}</div>
                    <div class="enemy-status small text-danger">${statuses || ""}</div>
                </div>
            `);
            $wrap.append($card);
        });
        /* 收口必须无条件执行（写在循环之后、早退分支之外）：漏了就等于每轮都拿第一次的读数比，一场战斗里只演一次抬起 */
        lastSelEnemy = curSel;
        /* A1（P009）：真龙·龙王登场＝一次金闪 + 一次硬震。
           读的是敌人数据上的 _transformed（js/core/battle.js:1403 设，一场战斗最多一次），
           不读 GameLog、也不给 battle.js 加新调用：内核不必知道画面，更不必新增 fx 名（名册有测试钉着）。
           仪式只有两件现成货，选它们是因为它们都不挂在会被 GameFx.dirty("enemies") 整块重建的敌人卡上：
           flashScreen 画在 Canvas 那层固定全屏上，screenShake 挂在 .game-container 这个稳定节点。
           一次只准一闪：js/fx-canvas.js 的 globalAlpha 是每个 flash 各画一遍，两闪同帧就是爆闪。
           震屏毫秒数与 :382 的暴击、:401 的战败读同一个时长源（--fx-shake-hard），不写第二个常数。
           仪式只配最重的一档；与 #18 的存废无关。 */
        const ceremonyFx = uiOpts.skillFx !== false && !rmOn();
        GAME.enemies.forEach((e) => {
            if (!e._transformed || transformCeremonySeen.has(e)) return;
            transformCeremonySeen.add(e);
            if (!ceremonyFx) return;
            if (root.GameFx && root.GameFx.flashScreen) root.GameFx.flashScreen("#fde047", fxDur(700));
            screenShake("fx-shake-hard", fxMs("shakeHard", 320));
        });
        updateBattleButtons();
        updateDeckPreview();
    }

    function caveActive() {
        return !!(root.GameMap && root.GameMap.caveInfo && root.GameMap.caveInfo().active);
    }
    function updateBattleButtons() {
        $("#start-battle").prop("disabled", GAME.battleActive || GAME.busy || caveActive());
        $("#btn-end-turn").prop("disabled", GAME.phase !== "player");
        $("#btn-escape").prop("disabled", !GAME.battleActive || GAME.phase !== "player" || caveActive());
        /* 只有战败结算后才允许重新挑战，避免胜利后刷同一场；canRestartBattle 未落盘时一律禁用 */
        $("#btn-restart").prop("disabled", !GAME.lastEnemyDef || GAME.battleActive || GAME.busy || caveActive()
            || !(root.canRestartBattle && root.canRestartBattle()));
        /* 舞台顶上那条回合横幅：把「轮到谁」从手牌区那枚小徽章提到舞台正中。
           四态只由现成的两个字段推出来（GAME.battleActive / GAME.phase），不新增状态、不落盘、不改引擎。
           印文用单字（「我」「敌」「结」「待」），与卡面那批印章同一套字面；文案只说当下这一拍该做什么。 */
        const $banner = $("#turn-banner");
        if ($banner.length) {
            const st = !GAME.battleActive ? "idle"
                : GAME.phase === "player" ? "player"
                    : GAME.phase === "enemy" ? "enemy" : "over";
            const SEAL = { idle: "待", player: "我", enemy: "敌", over: "结" };
            const TEXT = {
                idle: GAME.lastEnemyDef ? "战斗已结束 · 另寻对手" : "等待开战",
                player: "你的回合 · 选牌出手",
                enemy: "敌方行动 · 稍候",
                over: "战斗结束"
            };
            $banner.removeClass("is-player is-enemy is-over is-idle").addClass("is-" + st);
            $banner.find(".turn-seal").text(SEAL[st]);
            $banner.find(".turn-text").text(TEXT[st]);
        }
    }

    /* =========================================================
     * 舞台视图调度：地图 / 战斗 / 剧情（剧情以覆盖层形式存在）
     * 任何视图变化都必须经过 sync()，否则 story.js 与 battle.js 的
     * 各自 toggle 会互相打架。
     * ========================================================= */
    function syncStage() {
        const inBattle = !!GAME.battleActive;
        const useMap = !!(root.GameMap && root.GameMap.enabled());
        const showMap = useMap && !inBattle;
        const cave = caveActive();
        /* 游戏区整页化完全跟随浏览器全屏态（⛶ 按钮 / F 键进入才铺满）：
           没进全屏时开战保持原小窗布局，不强制弹面板；
           剧情与战斗都在全屏舞台内直接演（story-fs / battle-fs 控制浮窗让位） */
        const inStory = !!(root.StoryState && root.StoryState.isPlaying);
        const stageFs = !!document.fullscreenElement;
        $("body").toggleClass("stage-fs", stageFs);
        $("body").toggleClass("story-fs", stageFs && inStory);
        $("body").toggleClass("battle-fs", stageFs && inBattle);
        if (!stageFs) $("body").removeClass("stage-fs-min").removeClass("fs-folding");   /* 退出全屏不留收起态：📐 字面跟着 syncFsPanelsBtn 回展开；A5 的过渡类也不留——收起动画播到一半就退出全屏，留着它是一个说谎的状态（本行那条 removeClass("stage-fs-min") 的写法被 tests/rules.test.cjs 认，故拆成两条链而不并成一个串） */
        /* 先定舞台尺寸（map-mode 会加高），再让地图按新尺寸分配 canvas 位图。
           dockLog 必须排在 resize 之前：手机竖持那一档的舞台高度是「剩下的全部」（styles.css 的一屏排版），
           日志搬进/搬出手牌那一格会改掉手牌区高度、舞台跟着变——先量再搬，地图画布就停在旧尺寸上了。 */
        $(".story-stage").toggleClass("map-mode", showMap);
        dockLog(!inBattle, stageFs);   /* 那一格改装谁，同样只有这一处出口：判据是「有没有在打架」 */
        $("#battle-view").toggleClass("d-none", showMap);
        if (showMap) {
            if (!root.GameMap.isMapVisible()) root.GameMap.show();
            root.GameMap.resize();
            root.GameMap.updateHud(true);
        } else {
            root.GameMap && root.GameMap.hide();
            if (!inBattle && root.GameBgm) root.GameBgm.play("menu");   /* 剧情视图=菜单情境曲；战斗中不抢 battle/boss 曲 */
        }
        const $btn = $("#toggle-map");
        /* 2026-11-05 降级：这颗只管"地图画不画"，字面不再说"纯战斗"那种玩法身份（开关两头按的是同一个抽对手的按钮，
           玩法那一半是空的）；请战帖那颗把"挑哪一手"补回来，见 #btn-callout */
        $btn.text(useMap ? "🗺️ 地图展开" : "🗺️ 地图收起").toggleClass("btn-primary", useMap).toggleClass("btn-outline-secondary", !useMap);
        /* 同一个 startBattleAuto 的两张脸：地图开着是"跳过点位抽一只"，关掉是唯一入口；名字别让人误以为是自动战斗 */
        $("#start-battle")
            .text(useMap ? "🎲 遭遇刷经验" : "▶️ 开始战斗")
            .attr("title", cave ? "妖洞封着退路：洞内不能另开遭遇，先战胜洞内对手或回到洞外。"
                : useMap ? "随机抽本章一只敌人开打：不清点位、不计击杀、推不了图，只刷经验。战斗照样手动。想练指定那一手：用顶栏那颗 📨。"
                    : "开始一场战斗：随机抽本章一只敌人，只刷经验。推章的路引在地图掌柜手里，想进下一界把 🗺️ 开回来。");
        updateBattleButtons();
        syncCallout();
        updateChapterHint();   /* 横条该不该露脸取决于当前视图，跟着 sync 走 */
        syncFsPanelsBtn();     /* 进/退全屏都从这条路过：📐 字面与 title 跟着状态翻面 */
        syncHints();
    }
    /* ---------- 📨 请战帖：顶栏那颗钮的字面与活性只有这一处出口 ----------
       封数问 GameMap.letterInfo()（ui 不翻行囊那本账，与上面 🎒 同一条规矩）；
       手里几封直接写在钮上——"攒着却看不见"是同一条毛病。打架时置灰（不是藏起来：藏了人就学不到这枚东西存在）。 */
    function syncCallout() {
        const $b = $("#btn-callout");
        if (!$b.length) return;
        const info = (root.GameMap && root.GameMap.letterInfo && root.GameMap.letterInfo()) || { count: 0, cap: 0 };
        const n = Number(info.count) || 0;
        const cave = caveActive();
        const busy = !!GAME.battleActive || cave;
        $b.text(n > 0 ? `📨 请战 ×${n}` : "📨 请战").prop("disabled", busy);
        $b.attr("title", cave ? "妖洞封着退路：洞内不能递帖另开遭遇，先战胜洞内对手或回到洞外。"
            : busy ? "这一场还没打完——先结清它，再递下一封帖。"
                : n > 0 ? `手上有 ${n} 封（行囊最多攒 ${info.cap} 封）：点一下从本章在册的对手里指名一位。领袖与王不在帖上，那一档得你自己走过去寻。`
                    : "花一封 📨 请战帖点名叫阵。手上一封都没有：每一界的驿路上都躺着一封，走近拾起来就收进行囊。");
    }
    /* 名单每次点都现问 battle.js 的 calloutRoster()：这里抄一份就是第二本名册（等级窗、已死的领袖都会跟着变） */
    function renderCalloutList() {
        const $list = $("#callout-list");
        if (!$list.length) return false;
        const roster = (root.calloutRoster ? root.calloutRoster() : []).slice();
        const info = (root.GameMap && root.GameMap.letterInfo && root.GameMap.letterInfo()) || { count: 0, cap: 0 };
        $list.empty();
        $("#callout-hint").text(`行囊里有 ${info.count} 封，递出去一封；这一仗与 🎲 那颗同一条底——不清点位、不计击杀、推不了图。`);
        if (!roster.length) {
            $list.append('<div class="text-muted p-2">这一界眼下没有可点名的对手。</div>');
            return true;
        }
        roster.forEach((e) => {
            const range = (e.lvlRange || []).join("-") || "—";
            $list.append(`<div class="d-flex align-items-center justify-content-between border-bottom py-1">
                <span>${U.escapeHtml((e.emoji || "") + " " + e.name)} <span class="text-muted small">${U.escapeHtml(e.rank || "")} · 出现 Lv ${range}</span></span>
                <button type="button" class="btn btn-outline-warning btn-sm callout-pick" data-enemy="${U.escapeHtml(e.id)}">📨 点名</button>
            </div>`);
        });
        return true;
    }
    /* ---------- 🧾 行囊面板：每次点开都现问 GameMap.bagView()，不缓存、不在这里翻 GAME.bag ----------
       两本账分栏摆：跨章的跟着整局走，本界的出界即清。ui 只画清单，不数数也不扣账——
       🍘 吃一枚仍只有 eatSnack 一处决策，📨 递帖仍只有 battle.js 一处结算。 */
    function renderBagView() {
        const $list = $("#bag-list");
        if (!$list.length) return false;
        const v = root.GameMap && root.GameMap.bagView ? root.GameMap.bagView() : null;
        if (!v) return false;
        const esc = (s) => U.escapeHtml(String(s == null ? "" : s));
        $list.empty();
        const groups = [
            { scope: "run", title: "🎒 跨章行囊", note: "跟着整局走，换章不丢；吃不吃由你点 HUD 那颗 🎒。" },
            { scope: "chapter", title: `🏮 本界随身（第 ${esc(v.zid)} 界）`, note: "这一界拾的只用在这一界，出界即清。" }
        ];
        let any = false;
        groups.forEach((g) => {
            const rows = (v.items || []).filter((it) => it.scope === g.scope);
            if (!rows.length) return;
            const $sec = $('<div class="mb-3"></div>');
            $sec.append(`<div class="fw-bold border-bottom pb-1 mb-1">${esc(g.title)}</div>`);
            $sec.append(`<div class="text-muted small mb-2">${esc(g.note)}</div>`);
            rows.forEach((it) => {
                const count = Math.max(0, Number(it.count) || 0);
                const cap = Number(it.cap) || 0;
                const qty = cap > 0 ? `${count} / ${cap}` : String(count);
                $sec.append(`<div class="d-flex align-items-start justify-content-between border-bottom py-1${count > 0 ? "" : " text-muted"}">
                    <span>${esc(it.emoji)} ${esc(it.name)}<div class="small text-muted">${esc(it.hint)}</div></span>
                    <span class="ms-3 text-nowrap fw-bold">×${esc(qty)}</span>
                </div>`);
            });
            $list.append($sec);
            any = any || rows.some((it) => Number(it.count) > 0);
        });
        const ex = v.extras || [];
        if (ex.length) {
            const $sec = $('<div class="mb-2"></div>');
            $sec.append('<div class="fw-bold border-bottom pb-1 mb-1">🧭 其他随身</div>');
            ex.forEach((e) => {
                const owned = e.owned === true;
                const desc = e.key === "shards" && owned
                    ? `共 ${esc(e.count)} 枚 · ${esc(e.kinds)} 种；${esc(e.note)}`
                    : esc(e.note);
                $sec.append(`<div class="d-flex align-items-start justify-content-between border-bottom py-1${owned ? "" : " text-muted"}">
                    <span>${esc(e.emoji)} ${esc(e.name)}<div class="small text-muted">${desc}</div></span>
                    <span class="ms-3 text-nowrap fw-bold">${owned ? "有" : "无"}</span>
                </div>`);
            });
            $list.append($sec);
        }
        $("#bag-foot").text(any
            ? "🍘 吃一枚干粮点 HUD 的 🎒；📨 点名叫阵点顶栏的 📨。这两手各只有一处结算，不在这个面板里另开。"
            : "行囊现在是空的：路上拾到的干粮、请战帖和这一界的灯、钥匙、工具都会列在这儿。");
        return true;
    }
    /* 📐 折叠钮收起的不止状态与日志——styles.css 的 stage-fs-min 段把 🗺️ 小地图也一起隐了。
       字面必须随状态翻面（收起≠展开两句真话），范围写进 title；按钮只在 #toggle-map/#start-battle 同排出现，
       那排最长先例是「🎲 遭遇刷经验」，这里 5 字同尺，宽度账不破（非全屏态本就被 CSS 藏着） */
    function syncFsPanelsBtn() {
        const min = $("body").hasClass("stage-fs-min");
        $("#btn-fs-panels")
            .text(min ? "📐 展开状态区" : "📐 收起状态区")
            .attr("title", min
                ? "展开：收回来的左侧状态区、右侧日志与 🗺️ 小地图重新出现"
                : "收起：左侧状态区、右侧日志与 🗺️ 小地图一起隐去，地图与战场横向加宽");
    }

    /* 减动效（#5）：两个入口一张表——类只由这里挂/摘，CSS 侧不做判断。
       .reduce-motion    = ⚙️「♿ 减弱动效」勾选（只增不减：勾上一定减，取消不代表系统没要求减）
       .reduce-motion-os = 系统 prefers-reduced-motion（JS 镜像整张表；红晕/震屏那两条另有媒体查询兜底，见 Step 2 第 0 段）
       与 uiOpts.skillFx / --fx-t 互不改写：本函数只管「哪些动画还在播」。 */
    const rmQ = root.matchMedia ? root.matchMedia("(prefers-reduced-motion: reduce)") : null;
    function syncReduceMotion() {
        document.documentElement.classList.toggle("reduce-motion", !!uiOpts.reduceMotion);
        document.documentElement.classList.toggle("reduce-motion-os", !!(rmQ && rmQ.matches));
    }
    if (rmQ && rmQ.media && rmQ.addEventListener) rmQ.addEventListener("change", () => syncReduceMotion());

    /* 减动效在 JS 侧的读点：Canvas 全屏闪与 .game-container 震屏都不吃 styles.css 那张表
       （⑥ 组注释把 A1/A5 划给这里），所以真龙的登场仪式与 📐 折叠那一下只能在这两个入口判。
       形状照 js/ui.js:460 那枚局部 const 逐字来，判空那半个字也不能省——tests/battlefx.test.cjs 的
       DOM 桩根本没有 document.documentElement，漏了判空会被 safe() 吞进 errors[]，十条测试一起红。
       :460 那一行是 tests/reduce-motion.test.cjs 逐字钉着的既有事实，不改它、也不"顺手"改成调用本函数。 */
    function rmOn() {
        const de = document.documentElement;
        return !!de && (de.classList.contains("reduce-motion") || de.classList.contains("reduce-motion-os"));
    }

    /* ---------- 没开战时：日志借住「🖐️ 手牌区」那一格 ---------- */
    /* 窄屏（<992）的列序把舞台与手牌提到最前、属性与日志垫底（styles.css 窄屏段），于是走图时地图
       正下方那一格里只剩一句「没有手牌」加一坨 196px 死白，而日志要滚出首屏才看得见。搬的是 #log-box
       真身、不是复制一份：日志按 id 回填，订阅者与顶上那排筛选 chips 一概不用重新接线。
       三道闸，少一道就说假话：① 只要没在打架就借住——地图开着、以及 🗺️ 关掉的纯战斗视图（那时
       舞台只挂一句"当前没有敌人"，那一格同样是死的），开战原路搬回、手牌回原位；
       ② 只在窄屏——宽屏日志本就在左栏同屏可见，搬走等于在那边开一个新空洞；
       ③ 全屏态不搬——那时日志浮在地图右上角，本来就看得见。 */
    const narrowQ = root.matchMedia ? root.matchMedia("(max-width: 991.98px)") : null;
    let logDocked = false;
    let $logHome = null;   /* 第一次借住时记下它原来的那一栏，搬回走原路（左栏里它本就排在属性面板之后） */
    function dockLog(idle, stageFs) {
        const want = !!(idle && !stageFs && narrowQ && narrowQ.matches);
        if (want === logDocked) return;
        logDocked = want;
        const $box = $("#log-box");
        const $hand = $("#hand-box");
        if (want) { if (!$logHome) $logHome = $box.parent(); $hand.addClass("log-docked").append($box); }
        else { $logHome.append($box); $hand.removeClass("log-docked"); }
    }
    /* 跨过 992 那道线（转屏、拖窗、手机分屏）重算一次：sync 是唯一出口，这里只负责被通知 */
    if (narrowQ && narrowQ.addEventListener) narrowQ.addEventListener("change", () => syncStage());
    root.GameViews = { sync: syncStage };

    /* ---------- 牌库预览（【修复】弃牌堆显示真实弃牌数） ---------- */
    function updateDeckPreview() {
        $("#deck-count").text(GAME.battleDeck.length);
        $("#deck-remaining").text(GAME.discardPile.length);
        const next = GAME.battleDeck.slice(-3).reverse();
        const names = next.map((id) => (GAME.cardMap[id] && GAME.cardMap[id].name) || "—");
        $("#next-cards").text(names.length ? names.join("，") : "—");
    }

    /* ---------- 推图进度条 ---------- */
    function renderChapterProgress() {
        const $nodes = $("#progress-nodes");
        if (!$nodes.length) return;
        $nodes.empty();
        const dead = GAME.deadUniques || [];
        const currentIdx = (root.currentChapterIndex) ? root.currentChapterIndex() : 0;
        const allDone = currentIdx > (C.CHAPTER_ORDER.length || 12);
        const zoneNames = { 1: "迷雾外围", 2: "元素裂谷", 3: "神将防线", 4: "混沌王座" };
        let lastZone = 0;
        C.CHAPTER_ORDER.forEach((zid, i) => {
            const m = C.CHAPTER_META[zid];
            if (!m) return;
            if (m.zone !== lastZone) {
                lastZone = m.zone;
                $nodes.append(`<div class="progress-node" style="min-width:60px;">
                    <div class="progress-zone-label">${zoneNames[m.zone] || ""}</div>
                    <div class="node-icon" style="background:transparent;border:none;font-size:10px;color:var(--cn-ink-faint);">━━</div>
                </div>`);
            }
            const kingDead = dead.includes(zid + "_king");
            let cls = "locked";
            if (kingDead) cls = "completed";
            else if (i + 1 === currentIdx && !allDone) cls = "current";
            const statusIcon = kingDead ? "✅" : m.emoji;
            $nodes.append(`<div class="progress-node ${cls}" title="第${m.num}章 · ${m.name}${kingDead ? ' (已通关)' : ''}">
                <div class="node-icon">${statusIcon}</div>
                <div class="node-label">${m.name}</div>
            </div>`);
            if (i < C.CHAPTER_ORDER.length - 1) {
                const nextZid = C.CHAPTER_ORDER[i + 1];
                const nextMeta = C.CHAPTER_META[nextZid];
                const connCls = kingDead ? "done" : (i + 1 === currentIdx && !allDone ? "active" : "");
                $nodes.append(`<div class="progress-connector ${connCls}"></div>`);
            }
        });
        if (allDone) {
            $nodes.append(`<div class="progress-connector done"></div>`);
            $nodes.append(`<div class="progress-node all-clear" title="全部通关！">
                <div class="node-icon">🌟</div>
                <div class="node-label">通关</div>
            </div>`);
        }
    }

    /* ---------- 章节信息提示 ---------- */
    function updateChapterHint() {
        const $hint = $("#chapter-hint");
        if (!$hint.length) return;
        /* 地图态的目标由 HUD 里的地图小节负责，这条旧横条只会重复说、说错话 */
        const showMap = !!(root.GameMap && root.GameMap.enabled()) && !GAME.battleActive;
        $hint.toggleClass("d-none", showMap);
        $hint.text(getChapterHint());
        /* 横条在地图态会藏起来，但跳章按钮不跟着藏：调试的人要的正是「在地图上直接换一界」 */
        syncJumpChapterBtn();
    }
    function getChapterHint() {
        const idx = (root.currentChapterIndex) ? root.currentChapterIndex() : 0;
        const allDone = idx > (C.CHAPTER_ORDER.length || 12);
        if (allDone) return "🎉 所有章节已通关！自由战斗模式。";
        const zid = C.CHAPTER_ORDER[idx - 1];
        const m = C.CHAPTER_META[zid];
        if (!m) return "";
        const dead = GAME.deadUniques || [];
        const captainFought = (GAME.chapterProgress || 0) >= 2;
        /* 辰龙没有公主：按数据过滤在册领袖，否则终章永远停在「另一位即将出现」，等不来「王已现身」 */
        const leaders = ["prince", "princess"].filter((s) => (GAME.data.enemies || []).some((e) => e.id === zid + "_" + s));
        const leadersDown = leaders.filter((s) => dead.includes(zid + "_" + s)).length;
        if (leadersDown && leadersDown === leaders.length) return `⚔️ 当前：${m.name} — 王已现身！准备最终决战！`;
        if (leadersDown) return `⚔️ 当前：${m.name} — 已击败一位领袖，另一位即将出现。`;
        if (captainFought) return `⚔️ 当前：${m.name} — 本章已交手 ${GAME.chapterProgress} 场，队长与领袖一带的对手开始盯上你。`;
        return `📍 当前章节：${m.name}（${m.emoji}）— 打赢只给经验与卡牌，推章的路引握在地图掌柜手里。`;
    }

    /* ---------- 🧭 跳章浮层（只服务调试，入口按钮随 🐞 作弊开关出场） ---------- */
    /* 这层皮调的还是 main.js 的 jumpToChapterIndex：它只挪游标，不结任何玩法账（委托、妖洞、各界进度、
       已死名单、等级全部原样），所以这里既不碰 advanceChapter，文案也不许把它说成「跳过去就通了」。
       章名一律现读 GameConst，别在 UI 里再抄一份十二章名单。 */
    function jumpChapterOn() { return !!(root.GameCheat && root.GameCheat.isEnabled()); }
    /* 两个入口（底部那颗按钮的浮层 / 目录每一行那枚）共用这一段：闸、命令、认错措辞都只有一份。
       返回 >0 = 跳到的界；0 = 命令此刻没挂（🐞 是关的）；-1 = 被闸拦下（面板该留着，让玩家看得见那句拒绝）。 */
    function jumpChapterFromUi(n) {
        const playing = root.StoryEngine && root.StoryState && root.StoryState.isPlaying;
        /* 与 📂 重读存档同一道闸：跳章当场落盘，而存档不含战斗态——战斗中跳等于写一份缺战斗的档 */
        if (GAME.battleActive || playing) {
            GameLog.push("⛔ 战斗或剧情进行中不能跳章——先结束这一段。", "warning", { toast: true });
            return -1;
        }
        const jumped = root.Cheat && root.Cheat.jumpToChapter ? root.Cheat.jumpToChapter(n) : 0;
        if (!jumped) {
            GameLog.push("⛔ 跳章没生效：🐞 作弊此刻是关的（命令只在开着时挂着）。", "warning", { toast: true });
            return 0;
        }
        GameLog.push(`🧭 [调试] 游标已挪到第 ${jumped} 界：本界进度、各界委托与等级一笔都没结。`, "info");
        return jumped;
    }
    function hideJumpChapter() { $("#jump-chapter-panel").addClass("d-none"); }
    function syncJumpChapterBtn() {
        const $b = $("#btn-jump-chapter");
        if (!$b.length) return;
        const on = jumpChapterOn();
        $b.toggleClass("d-none", !on);
        if (!on) hideJumpChapter();
    }
    function jumpChapterRows() {
        const order = C.CHAPTER_ORDER || [];
        const idx = (root.currentChapterIndex) ? root.currentChapterIndex() : 1;
        const row = (n, label, emoji, extraCls) => `
            <button type="button" class="jump-ch-row ${extraCls || ""}${n === idx ? " is-current" : ""}" data-ch="${n}">
                <span class="jump-ch-num">${n}</span>
                <span class="jump-ch-name">${U.escapeHtml(label)}</span>
                <span class="jump-ch-emoji">${U.escapeHtml(emoji || "")}</span>
                ${n === idx ? '<span class="jump-ch-here">← 当前</span>' : ""}
            </button>`;
        const rows = order.map((zid, i) => {
            const m = C.CHAPTER_META[zid] || {};
            return row(i + 1, `${m.name || zid}（${zid}）`, m.emoji, "");
        }).join("");
        return rows + row(order.length + 1, "通关态（十二章全通）", "🌟", "jump-ch-over");
    }
    function showJumpChapter(anchorEl) {
        const $p = $("#jump-chapter-panel");
        if (!$p.length || !jumpChapterOn()) return;
        $("#jump-chapter-body").html(jumpChapterRows());
        $p.removeClass("d-none");
        const r = anchorEl.getBoundingClientRect();
        const w = $p.outerWidth() || 244;
        const h = $p.outerHeight() || 0;
        const left = Math.max(8, Math.min(r.left - 60, $(window).width() - w - 8));
        /* 这一条横栏本来就贴在视口底部，所以优先朝上开；顶栏占位不够才贴着按钮往下 */
        const up = r.top - h - 8;
        const top = up > 56 ? up : Math.max(56, Math.min(r.bottom + 8, $(window).height() - h - 8));
        $p.css({ right: "auto", left: left + "px", top: top + "px" });
    }

    /* ---------- 流派判定：实现在 core 层（GameData.cardSchool），这里只留别名与渲染件 ---------- */
    const SCHOOL_LABEL = root.GameData.SCHOOL_LABEL;
    const cardSchool = (c) => root.GameData.cardSchool(c);
    function schoolChip(key, extraCls) {
        return `<span class="school-chip school-${key} ${extraCls || ""}">${SCHOOL_LABEL[key] || SCHOOL_LABEL.atk}</span>`;
    }
    /* 卡面画心：CardArt 缺席或被关掉时原样回 emoji（emoji 仍是默认兜底，不动数据） */
    function cardFace(c) {
        const art = root.CardArt && root.CardArt.face ? root.CardArt.face(c) : "";
        return art || (c && c.emoji) || "🃏";
    }
    function schoolCls(c) { return "school-" + cardSchool(c); }
    /* 费用只在这一处格式化（与流派 chip 同一规矩）：0 费必须印成一枚「免费」，
       既不许留空白（读起来像「没标价／不是打出来的牌」），也不许只印一个 0🔵。
       手牌、卡池、AI 导入报告、战后三选一四个卡面共用它。 */
    function costMark(card, extraCls, effectiveCost) {
        const n = effectiveCost === undefined ? (Number(card && card.mpCost) || 0) : (Number(effectiveCost) || 0);
        const cls = ("cost-mark " + (extraCls || "")).trim();
        return n > 0
            ? `<span class="${cls}">${n}🔵</span>`
            : `<span class="${cls} cost-free" title="不消耗灵力">免费</span>`;
    }
    /* 敌人「流派针对」：只给两派方向性倍率，不印假想绝对值。三条口径一律问 core，UI 不自己抄公式：
       ① 伤害走 getEffective（战斗中按实例：破防/削抗/水蚀都在账上），图鉴里没实例才退回模板；
       ② 倍率算**流派共鸣**——那是结算里唯一按整副牌给钱的一档（battle.js calcDamage 的 schoolMul），
          漏了它会让「×1.25 的直伤 vs ×1.10 的法术」差 14% 被当成不存在，而判据阈值本来就只有 ±15%；
          问的是部署区（schoolSynergyList(deployedCards)）而不是 GAME.schoolCounts：图鉴常在战斗外打开，
          那份快照还是上一场的，读它会静默算成 ×1；
       ③ 闪避是擦伤 ×5%~25% 且**排在减防之前**（5% 保底相对的是擦伤后的值），所以整条链交给
          core.physicalHitExpectation 逐点复算，不走「先减防再乘系数」的捷径——那条捷径把物理高估近两成。 */
    function enemySchoolHint(e, inst) {
        if (!GAME.player || !root.getEffective || !root.schoolSynergyList || !root.physicalHitExpectation) return "";
        const P = root.getEffective(GAME.player);
        if (!(P.atk > 0)) return "";
        const T = root.getEffective(inst || e);
        const tiers = {};
        root.schoolSynergyList(GAME.deployedCards || []).forEach((r) => { tiers[r.school] = r; });
        const mulOf = (s) => (tiers[s] ? tiers[s].mul : 1);
        const [mulPhys, mulArts] = [mulOf("atk"), mulOf("arts")];
        /* 负面方无法闪避（battle.js calcDamage 口径）：带着负面的实例不该再折这一笔 */
        const debuffed = !!(inst && root.hasNegativeStatus && root.hasNegativeStatus(inst));
        const dodge = debuffed ? 0 : U.clamp(Number(T.dodge) || 0, 0, 0.95);
        const phys = root.physicalHitExpectation(P.atk * mulPhys, T.def, dodge);
        const arts = P.atk * mulArts * (1 - U.clamp(Number(T.res) || 0, 0, 95) / 100);
        const ratio = phys > 0 ? arts / phys : 1;
        /* 除法向比值只说方向；超过 3 倍一律封顶，因为那是物理撞上 5% 保底的地板伪影，不是对局强度 */
        const times = (x) => x >= 3 ? "×3+" : "×" + x.toFixed(1);
        const bonus = (m) => Math.round((m - 1) * 100);
        let head = `按你面板攻 ${P.atk}`;
        if (mulPhys > 1 || mulArts > 1) head += ` · 共鸣 🗡️+${bonus(mulPhys)}%｜🔮+${bonus(mulArts)}%`;
        /* 处方必须做得到：卡池里没有这一类卡，就不该喊「换法术打」；有但没部署则是另一句话 */
        const schoolOf = root.GameData.cardSchool;
        const kindRoom = (label, pred) => {
            const owned = (GAME.unlockedCards || []).some((c) => pred(schoolOf(c), c));
            if (!owned) return `（${label}你卡池里还没有，只能先记下这一笔）`;
            const deployed = (GAME.deployedCards || []).some((c) => pred(schoolOf(c), c));
            return deployed ? "" : `（${label}你有了但没部署，换上来才吃得到）`;
        };
        const isArtsKind = (s, c) => s === "arts" || !!c.trueDamage || !!c.ignoreDef || Number(c.ignoreDefPercent) > 0;
        let verdict;
        if (ratio >= 1.15) {
            verdict = `🔮法术 ${times(ratio)} 更划算 → 带法术或 无视防御/真伤 的卡${kindRoom("这类卡", isArtsKind)}`
                + (ratio >= 3 ? `（它的防已把物理压到保底，别硬碰）` : "");
        } else if (ratio <= 0.87) {
            verdict = `物理 ${times(1 / ratio)} 更划算 → 它法抗高，法术被吃掉一大截${kindRoom("🗡️直伤卡", (s) => s === "atk")}`;
        } else {
            verdict = "物理与法术差不多，按伤害位挑就行";
        }
        let dodgeTip = "";
        if (dodge >= 0.18) {
            const dv = U.percent ? U.percent(e.dodge) : Math.round(dodge * 100) + "%";
            /* 负面方无法闪避（battle.js calcDamage 口径），所以物理流的答案是先挂负面把擦伤拿掉 */
            dodgeTip = `；它闪避 ${dv} 已折进上面的期望——挂上负面就没闪避（负面方无法闪避），物理立刻回满`;
        }
        return `<div class="small school-hint">🎯 流派针对（${head}）：${verdict}${dodgeTip}</div>`;
    }

    /* 召唤信息：模板说清「能召什么、一次几只、上限多少」，实例标出「这是谁召出来的」 */
    function summonerNameOf(inst) {
        const list = (GAME.data && GAME.data.enemies) || [];
        const tpl = list.filter((x) => x.id === inst._summonId)[0];
        return tpl ? tpl.name : "";
    }
    function summonBadgeHtml(inst) {
        if (!inst || !inst._summonId) return "";
        const n = summonerNameOf(inst);
        return `<span class="badge bg-info">🔗 召唤物${n ? " · 出自 " + U.escapeHtml(n) : ""}</span>`;
    }
    function summonInfoHtml(e) {
        const list = (e.skills || []).filter((s) => {
            const f = String(s.effect || "").toLowerCase();
            return f.indexOf("summon") >= 0 || f.indexOf("spawn") >= 0;
        });
        if (!list.length) return "";
        const B = root.GameBattle || {};
        const enemies = (GAME.data && GAME.data.enemies) || [];
        const parts = list.map((s) => {
            const n = Number(s.summonCount || s.clones || 1);
            let tgt = "自身分身";
            if (s.summon) { const t = enemies.filter((x) => x.id === s.summon)[0]; if (t) tgt = t.name; }
            return `${U.escapeHtml(s.name || "技能")} → ${U.escapeHtml(tgt)} ×${n}`;
        });
        /* 强化口径从战斗常量现读，图鉴文案与引擎数值不各说各话 */
        const atkPct = Math.round(Number(B.SUMMON_ATK_INHERIT || 0) * 100);
        const hpPct = Math.round(Number(B.SUMMON_HP_BONUS || 0) * 100);
        const clonePct = Math.round(Number(B.CLONE_HP_RATIO || 0) * 100);
        const buffs = [];
        if (list.some((s) => !!s.summon)) buffs.push(`援军继承召唤者 ${atkPct}% 攻击、生命 +${hpPct}%`);
        if (list.some((s) => /spawn/i.test(String(s.effect || "")))) buffs.push(`分身生命/灵力为本体 ${clonePct}%`);
        const buffText = buffs.length ? "；" + buffs.join("；") : "";
        return `<div class="small text-info">🌀 召唤：${parts.join("；")}（同一召唤者 ${Number(B.SUMMON_ALIVE_CAP) || 3} 只同活 / ${Number(B.SUMMON_TOTAL_CAP) || 6} 只封顶，召唤物不给经验与掉落${buffText}）</div>`;
    }

    /* ---------- 卡牌管理 ---------- */
    /* 卡池排序用的「解锁门槛」：等级表里挂着这一张的那一格就是它的门槛。
       表里没有的两类（23 张尾段卡按「打进第几章」发、🧬 自定义卡导入即有）退到稀有度门槛——
       那是**下限**而不是来路（紫 10 / 橙 16，回 core 读 RARITY_GATE，UI 不抄第二份表）。 */
    function poolUnlockGate(c) {
        const rows = (GAME.data && GAME.data.levels) || [];
        for (let i = 0; i < rows.length; i++) {
            if (rows[i].unlocks && rows[i].unlocks.indexOf(c.id) !== -1) return Number(rows[i].lvl) || 1;
        }
        return Number(root.RARITY_GATE && root.RARITY_GATE[c.rarity]) || 1;
    }
    const POOL_CMP = {
        cost: (a, b) => (Number(a.card.mpCost) || 0) - (Number(b.card.mpCost) || 0),
        gate: (a, b) => poolUnlockGate(a.card) - poolUnlockGate(b.card),
        /* 稀有度这一档倒着排：手里紫橙多了之后，「先看值钱的」是打开面板真正想找的东西 */
        rarity: (a, b) => ((root.RARITY_ORDER || []).indexOf(b.card.rarity)) - ((root.RARITY_ORDER || []).indexOf(a.card.rarity))
    };
    /* 🔍 筛与排只写在这一处：卡池那四个控件（类型、稀有度、搜索、排序）全都喂给这一个函数。
       单独拎出来而不是留在 renderCollection 里，是因为画出来的牌 DOM 桩看不见（append 交的是 jQuery 对象），
       而「筛错了谁、排错了序」本来就是一笔纯数组的账——不留一个可直读的出口，这一族就只能靠眼验。 */
    function poolList(filterType = "", filterRarity = "", query = "", sortKey = "") {
        const normalizeType = (v) => {
            const s = String(v || "").trim().toLowerCase();
            if (["attack", "atk", "攻击", "攻击卡"].includes(s)) return "attack";
            if (["defense", "def", "防御", "防御卡"].includes(s)) return "defense";
            if (["skill", "技能", "技能卡", "法术"].includes(s)) return "skill";
            return "";
        };
        const wantType = normalizeType(filterType);
        const wantRarity = String(filterRarity || "").trim().toLowerCase();
        const groups = {};
        GAME.unlockedCards.forEach((c) => {
            if (!groups[c.id]) groups[c.id] = { card: c, count: 0 };
            groups[c.id].count++;
        });
        const q = String(query || "").trim().toLowerCase();
        const list = Object.values(groups).filter((g) => {
            const c = g.card;
            if (wantType && c.type !== wantType) return false;
            if (wantRarity && wantRarity !== "all" && c.rarity !== wantRarity) return false;
            /* 搜索命的是卡名与卡面那句话：构筑时脑子里想的是「那张加暴击的」，不是 id */
            if (q && !`${String(c.name || "")} ${String(c.desc || "")}`.toLowerCase().includes(q)) return false;
            return true;
        });
        const cmp = POOL_CMP[String(sortKey || "")];
        /* 只在选定的那一档上比，其余保持获得顺序：sort 稳定，同一档里谁也不被随机打散 */
        if (cmp) list.sort((a, b) => cmp(a, b) || 0);
        return list;
    }
    /* 碎片的脸：SvgTemplates.shardIcon 画的三面晶石，按档位上色（没有模板的宿主退回一颗实心菱形）。
       从前这里贴 emoji，而"碎片"那枚字形超出本机字形池，玩家看到的是一对方块 */
    function shardFace(tier, size) {
        return (window.SvgTemplates && window.SvgTemplates.shardIcon)
            ? window.SvgTemplates.shardIcon(tier, size) : "◆";
    }
    /* 🧩 碎片的真脸：一张卡切成「它的合成代价」那么些块（蓝 2／紫 5／橙 3），攒到几枚点亮几块。
       割法在 styles.css 的 .sp-cut-N 里，这里只数槽位；代价表哪天加一档而 CSS 没跟着割，
       这块就退回一颗晶石——由 codex 那条用例逐档对两头块数，不许悄悄少切一块。 */
    const SP_CUTS = { 2: 1, 3: 1, 5: 1 };
    /* 第 k 枚落在哪一块：按卡 id 定死的伪随机序。固定顺序会让每张卡的拼图都从左往右填、
       十二张卡长成一回事，所以拿 id 摇一次排法；摇的是显示，不进随机流、不落存档——
       存档只有枚数，读回同一个人同一张卡永远是同一套块在亮。 */
    function spOrder(cardId, cost) {
        const idx = [];
        for (let i = 0; i < cost; i++) idx.push(i);
        let h = 5381;
        const key = `liyue-shard:${cardId}`;
        for (let i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0;
        for (let i = cost - 1; i > 0; i--) {
            h = (h * 1664525 + 1013904223) >>> 0;
            const j = h % (i + 1), t = idx[i];
            idx[i] = idx[j]; idx[j] = t;
        }
        return idx;
    }
    /* 「还差哪几块」——只给读数用，不参与任何结算 */
    function spPieces(card, have, cost, soon) {
        const order = spOrder(card.id, cost);
        const lit = order.slice(0, Math.min(have, cost));
        const next = soon ? order.slice(Math.min(have, cost), Math.min(have, cost) + soon) : [];
        return { order, lit, next };
    }
    const spLastHave = {};   /* 只为「刚点上的那一块」放一次动画：记上次渲染时这张卡有几枚 */
    function shardPuzzle(card, tier, have, cost, size, soon) {
        if (!card || !card.emoji || !SP_CUTS[cost]) return shardFace(tier, size === "md" ? 18 : 16);
        const p = spPieces(card, have, cost, soon);
        const litSet = {}, nextSet = {};
        p.lit.forEach((x) => { litSet[x] = 1; });
        p.next.forEach((x) => { nextSet[x] = 1; });
        const last = Math.max(0, spLastHave[card.id] || 0);
        const popped = {};
        if (have > last) p.order.slice(Math.min(last, cost), Math.min(have, cost)).forEach((x) => { popped[x] = 1; });
        spLastHave[card.id] = have;
        let html = "";
        for (let i = 0; i < cost; i++) {
            const cls = ["sp-piece"];
            if (litSet[i]) cls.push("on");
            if (nextSet[i]) cls.push("sp-soon");
            if (popped[i]) cls.push("sp-pop");
            html += `<i class="${cls.join(" ")}" data-piece="${i + 1}">${U.escapeHtml(card.emoji)}</i>`;
        }
        const label = `${card.name} 碎片 ${Math.min(have, cost)}/${cost} 块：已点亮第 ${p.lit.map((x) => x + 1).sort((a, b) => a - b).join("、") || "无"} 块`;
        return `<span class="shard-puzzle sp-cut-${cost} sp-${size || "sm"}${have >= cost ? " sp-ready" : ""}"`
            + ` role="img" aria-label="${U.escapeHtml(label)}">${html}</span>`;
    }
    function renderCollection(filterType = "", filterRarity = "") {
        /* 📚 收集率达标即发档：幂等计数在 stats.codexRewards，发过不再发 */
        if (root.checkCodexReward) root.checkCodexReward();
        const prog = root.codexProgress ? root.codexProgress() : { owned: 0, total: 0, rate: 0 };
        $("#collection-rate").text(`卡牌收集率 ${Math.round(prog.rate * 100)}%（${prog.owned}/${prog.total}） · 收集奖励 ${(GAME.stats && GAME.stats.codexRewards) || 0}/5`);
        /* 💎 碎片读数：跟着 collection 的脏标记一起刷，所以战斗里得了碎片、开面板就是新数。
           2026-10-21 起碎片是每张卡一本账，汇总只报「共几枚 / 几种 / 现在能合几张」，
           具体是哪张卡的碎片交给下面的碎片区 */
        const stacks = root.shardStacks ? root.shardStacks() : [];
        const shardTotalAll = stacks.reduce((a, s) => a + s.count, 0);
        const canCraft = stacks.filter((s) => s.count >= s.cost
            && (!root.getOwnedCount || root.getOwnedCount(s.cardId) < 3)).length;
        const $sh = $("#collection-shards");
        if ($sh.length) {
            $sh.html(stacks.length
                ? `${shardFace(null, 13)} 碎片 ${shardTotalAll} 枚 · ${stacks.length} 种${canCraft ? ` · 可合成 ${canCraft} 张` : ""}`
                : "");
        }
        /* 💎 碎片区：列出所有有货的卡（**含还没有整卡的**），每张卡一行「拼到第几块的卡面 / 已有/需要 / 合成按钮」。
           这张区是 2026-10-21 每卡独立后补的：从前只在一排小字里报档位总数，玩家不知道手里是哪张卡的碎片，
           更不知道合成钮该点哪张——未拥有的卡又根本不在下面的卡池列表里。
           2026-10-22 起那一格不再贴重复的晶石：卡面按代价切块，攒到几枚亮几块，缺的镂空 */
        const $shardList = $("#collection-shard-list");
        if ($shardList.length) {
            $shardList.empty();
            if (!stacks.length) {
                $shardList.append('<div class="text-muted small">还没有碎片。击杀、宝箱、三选一与奇遇掉的是某张卡自己的碎片——每张都只合它自己。</div>');
            } else {
                stacks.forEach((s) => {
                    const owned = root.getOwnedCount ? root.getOwnedCount(s.cardId) : 0;
                    const id = U.escapeHtml(s.cardId);
                    const pp = spPieces(s.card, s.count, s.cost);
                    const gone = pp.order.filter((x) => pp.lit.indexOf(x) < 0).map((x) => x + 1);
                    $shardList.append(`
                        <div class="shard-stack rarity-${s.tier}" data-id="${id}"
                             title="${U.escapeHtml(`【${s.card.name}】的卡面切成 ${s.cost} 块，攒够就合成本卡：已点亮第 ${pp.lit.map((x) => x + 1).sort((a, b) => a - b).join("、") || "无"} 块` + (gone.length ? `，还差第 ${gone.sort((a, b) => a - b).join("、")} 块` : "，齐了") + `——每张卡只吃自己的碎片，别的卡的替不了`)}">
                            <span class="shard-face">${shardPuzzle(s.card, s.tier, s.count, s.cost, "sm")}</span>
                            <span class="shard-meta">
                                <span class="shard-name">${U.escapeHtml(s.card.name)}</span>
                                <span class="shard-count">${s.count}/${s.cost}${owned ? ` · 已有 ${owned}/3` : " · 还没有整卡"}</span>
                            </span>
                            ${craftBtn(s.card, owned)}
                        </div>`);
                });
                $shardList.find(".craft-btn").on("click.craft", function (ev) {
                    ev.stopPropagation();
                    root.craftCard(String($(this).data("id")));
                });
            }
        }
        const $list = $("#collection-list").empty();
        const q = String($("#pool-search").val() || "").trim();
        const list = poolList(filterType, filterRarity, q, String($("#pool-sort").val() || ""));
        if (!list.length) {
            $list.append(`<div class="text-muted p-2">${q
                ? `卡池里没有名字或卡面带着「${U.escapeHtml(q)}」的卡（清一下搜索框就全回来了）`
                : "暂无卡牌"}</div>`);
            $("#collection-count").text(0);
            return;
        }
        list.forEach((g) => {
            const c = g.card;
            const deployed = root.getDeployedCount(c.id);
            /* 永久卡要看得见「整局还剩多少」，否则封顶之后就是一连串「点了没反应」 */
            const perm = (c.applyPermanent || (c.permanent && c.effects)) && root.permBudget ? root.permBudget(c) : null;
            const $card = $(`
                <div class="card rarity-${c.rarity} ${schoolCls(c)} p-2 mb-2" data-id="${U.escapeHtml(c.id)}" title="${U.escapeHtml(c.desc)}">
                    <div class="card-emoji">${cardFace(c)}</div>
                    <div class="card-name small">${U.escapeHtml(c.name)}</div>
                    <div class="card-desc">${U.escapeHtml(c.desc)}</div>
                    <div class="d-flex justify-content-between align-items-center mt-1">
                        <span>${c.custom ? '<span class="badge bg-info text-white">🧬 自定义</span> ' : ""}<span class="badge bg-dark">拥有 ${g.count}</span></span>
                        <span class="badge bg-secondary">部署 ${deployed}/3</span>
                    </div>
                    ${perm ? `<div class="mt-1"><span class="badge ${perm.left ? "bg-info text-white" : "bg-warning text-dark"}">🌟 永久 ${U.escapeHtml(root.permMeterText(perm))}</span></div>` : ""}
                    ${craftBtn(c, g.count)}
                    ${burnBtn(c, g.count)}
                    <div class="small text-end mt-1">
                        ${costMark(c)}
                        <span class="badge bg-light text-dark">${c.rarityName}</span>
                    </div>
                </div>
            `);
            $list.append($card);
        });
        /* 💎 合成：点击委托给 craftCard()（唯一扣账口）。按钮是每次重画新建的，直接绑即可——
           不用 off/on 那一套（那一套是给挂在稳定容器上的委托处理器用的） */
        $list.find(".craft-btn").on("click.craft", function (ev) {
            ev.stopPropagation();
            root.craftCard(String($(this).data("id")));
        });
        /* 🔥 烧卡是不可逆的摘牌：5 秒双点（与 🗑️ 清空部署区同一套 armDestructive）。
           成交后整块重画——旧按钮不许挂着上一界的账，更不许在已烧过的那一界还亮着 */
        $list.find(".burn-btn").on("click.burn", function (ev) {
            ev.stopPropagation();
            if ($(this).prop("disabled")) return;
            const $btn = $(this);
            const id = String($btn.data("id"));
            armDestructive($btn, "⚠️ 🔥 再点一次烧掉这张", BURN_BTN_LABEL, () => {
                root.burnCard(id);
                renderCollection(...aiFilterVals());
                renderDeployed();
            });
        }).on("mouseleave.burn", function () { disarmDestructive($(this), BURN_BTN_LABEL); });
        $("#collection-count").text(list.length);
    }
    /* 💎 碎片合成钮：只长在蓝/紫/橙卡上（白卡照旧直落，没有合成的必要），
       liyue_bless 是剧情唯一卡、不进合成表。碎不够或已满 3 本都置灰——
       置灰也要说清是哪种不够，别让玩家以为按钮坏了。
       2026-10-21 起每张卡只吃**自己的**碎片：读数走 cardShardTotal(c.id)，不再按档合计 */
    function craftBtn(c, ownedCount) {
        const tier = root.shardTierOf ? root.shardTierOf(c.rarity) : null;
        /* 自定义卡导入即发到手里，不进收集经济，也就不长合成钮 */
        if (!tier || c.id === "liyue_bless" || c.custom) return "";
        const cost = (root.SHARD_COST || {})[tier] || 0;
        const have = root.cardShardTotal ? root.cardShardTotal(c.id) : 0;
        const full = ownedCount >= 3;
        const afford = have >= cost;
        const id = U.escapeHtml(c.id);
        const name = U.escapeHtml(c.name);
        /* 战斗里合成会立刻落盘、把战斗中的残血面板写进存档：按钮当场置灰，
           别让人点一下才发现被拒（真正的闸在 craftCard 里，两处同一条理由） */
        if (GAME.battleActive) {
            return `<div class="mt-1"><button class="btn btn-sm btn-outline-secondary craft-btn" data-id="${id}" disabled
                title="战斗进行中不能合成——合成会立刻落盘，把战斗中的残血状态写进存档">⛔ 战斗结束后可合成</button></div>`;
        }
        const live = afford && !full;
        const why = full ? `已经 ${ownedCount} 本了（同名最多部署 3 张，碎片留给你还没有的卡）`
            : (!afford ? `【${name}】碎片还差 ${cost - have} 枚——每张卡只吃自己的碎片` : "");
        /* 橙价 3 < 紫价 5 是按掉率反推的，不是写反：橙 roll 率只有紫的 1/3 左右 */
        const tip = tier === "orange" ? "；橙碎片掉率最低（约紫的 1/3），所以 3 枚反而比紫的 5 枚便宜，不是写反" : "";
        const title = `${live ? `花 ${cost} 枚【${name}】碎片合成这张卡` : why}${tip}`;
        /* 差几枚写在脸面上（审计 #11）：`3/5`、`已有 N/3` 与那颗灰钮都是正文，唯独"还差几枚"从前只活在悬浮里。
           一枚都没攒到时这里就是价码本身（`· 5 枚`），攒到一半才换成差额——两个方向都不用自己做减法。
           满 3 本那档不写差额：它差的不是枚数，那句理由留在悬浮与「已有 3/3」里说。 */
        const tail = !afford ? `差 ${cost - have} 枚` : `${cost} 枚`;
        /* 点不动的那颗从前也涂蓝（与能点的那颗只差 disabled 的 0.65 透明度），三颗摆一排看不出哪颗能按。
           2026-10-22 作者拍「按推荐①」：不能点的换成正文里那颗灰（btn-outline-secondary），颜色自己说话 */
        return `<div class="mt-1"><button class="btn btn-sm btn-outline-${live ? "primary" : "secondary"} craft-btn" data-id="${id}"
            ${live ? "" : "disabled"} title="${title}">${shardFace(tier, 13)} 合成【${name}】· ${tail}</button></div>`;
    }
    /* 🔥 烧卡钮：只长在「同名 ≥2 本」的蓝/紫/橙卡上——没有重复就没有可烧的那一本，
       满屏灰钮只会把卡池搅浑。判据与唯一扣账口共用 burnVerdict，这里只负责画与说理由 */
    const BURN_BTN_LABEL = "🔥 烧掉一张·换同档碎片";
    function burnBtn(c, ownedCount) {
        if (!root.burnVerdict || ownedCount < 2) return "";
        const tier = root.shardTierOf ? root.shardTierOf(c.rarity) : null;
        if (!tier || c.id === "liyue_bless" || c.custom) return "";
        const v = root.burnVerdict(c.id);
        const id = U.escapeHtml(c.id);
        const title = v.ok
            ? `把一本【${c.name}】烧掉，换一枚同档（${U.escapeHtml(root.SHARD_RARITY_NAME[tier])}）随机碎片。这一界只能烧这一次`
            : U.escapeHtml(v.reason);
        return `<div class="mt-1"><button class="btn btn-sm btn-outline-${v.ok ? "danger" : "secondary"} burn-btn" data-id="${id}"
            ${v.ok ? "" : "disabled"} title="${title}">${BURN_BTN_LABEL}</button></div>`;
    }
    /* 🎭 共鸣摘要：阈值与倍率的真源在 battle.js（schoolSynergyList ／ synergyThresholds），这里只负责画——
       配卡这一侧必须当场看得见「哪几派已经成型、放大几倍、还差几张」，否则堆流派变成猜。
       门槛那个数从 core 现取：从前这里把它抄成一个裸字面量，core 一调档这句就变谎话，而旧护栏只认 core 那个表名，抓不到裸数。 */
    function renderDeployedSynergy() {
        const $bar = $("#deployed-synergy");
        if (!$bar.length) return;
        const rows = (root.schoolSynergyList ? root.schoolSynergyList(GAME.deployedCards) : []);
        if (!rows.length) { $bar.html(""); return; }
        const ts = (root.synergyThresholds ? root.synergyThresholds() : []);
        const formed = rows.filter((r) => r.mul > 1);
        const closest = rows.filter((r) => !r.locked && r.mul === 1 && r.next !== null)
            .sort((a, b) => a.next - b.next).slice(0, 2);
        const exempt = rows.filter((r) => r.locked);
        const parts = [];
        parts.push(formed.length
            ? formed.map((r) => `<span class="text-purple fw-bold">${U.escapeHtml(r.label)} ${r.count} 张 ×${r.mul}</span>`).join("、")
            : (ts.length ? "还没成型（同一流派要 " + ts[0] + " 张）" : "还没成型"));
        if (closest.length) parts.push(closest.map((r) => `${U.escapeHtml(r.label)} ${r.count} 张（差 ${r.next} 张）`).join("、"));
        if (exempt.length) parts.push(exempt.map((r) => `${U.escapeHtml(r.label)} ${r.count} 张·不吃共鸣`).join("、"));
        $bar.html(`🎭 流派共鸣：${parts.join(" ｜ ")}`);
    }
    /* 💰 费用分布：只画账，一个数值都不动。帮助文案里原先那句处方（「30 张里留 8~10 张 0~5 费」）
       给不出来——本作的费跟着稀有度走（白卡均值个位数、橙卡几十），而灵力上限从 20 一路涨到两百多，
       "0~5 费"那一档既不是低费也不是高费，抄一个定数就是两头说。
       引擎里唯一算数的费用闸门只有一条（与配卡诊断①同一把尺）：**费 > 当前灵力上限的卡永远放不出来**
       （mp 封顶在 mpMax，回蓝到不了它头上）。所以这一行按那条线切，顺带把平均与最贵摆出来。 */
    function renderDeployedCost() {
        const $bar = $("#deployed-cost");
        if (!$bar.length) return;
        const d = GAME.deployedCards || [];
        if (!d.length) { $bar.html(""); return; }
        const cost = (c) => Number(c && c.mpCost) || 0;   /* 与 costMark 同一把尺：没有 mpCost 就是免费 */
        const cap = Number(GAME.player && GAME.player.mpMax) || 0;
        let free = 0, over = 0, sum = 0, max = 0;
        d.forEach((c) => {
            const n = cost(c);
            if (n === 0) free++;
            if (cap > 0 && n > cap) over++;
            sum += n;
            if (n > max) max = n;
        });
        const avg = Math.round(sum / d.length * 10) / 10;
        const parts = [`平均 ${avg}🔵`, `免费 ${free} 张`, `最贵 ${max}🔵`];
        if (cap > 0) parts.push(over
            ? `<span class="text-danger">${over} 张的费高过当前灵力上限 ${cap}🔵（抽到也放不出）</span>`
            : `张张都在灵力上限 ${cap}🔵 之内`);
        $bar.html(`💰 费用分布：${parts.join(" ｜ ")} ｜ 共 ${d.length} 张`);
    }
    /* ⚔️ 开战门槛得写在脸面上：这一区从前只报「N/30」——上限说得清清楚楚，下限要等到开战那一刻
       才由引擎替玩家动手（js/core/battle.js 的 prepareBattleDeck 先 autoFillDeployed，补不满才拒绝进场）。
       这里一个数都不造：门槛现读 minDeckSizeRequired()（真源 js/core/player.js 的 min(DECK_SIZE_CAP, 已解锁张数)，封顶那个数也现问 DECK_SIZE_CAP），
       补位那句讲的是 player.js 那条「拿🌟 永久卡的重复份占格」的真实后果，不是安慰话。 */
    function renderDeployedFloor() {
        const $bar = $("#deployed-floor");
        if (!$bar.length || !root.minDeckSizeRequired) return;
        const need = root.minDeckSizeRequired();
        if (!need) { $bar.html(""); return; }     /* 一张卡都没解锁时门槛是 0，这一行说了等于没说 */
        const gap = need - (GAME.deployedCards || []).length;
        const parts = [`⚔️ 开战门槛 ${need} 张`];
        if (need < root.DECK_SIZE_CAP) parts.push(`跟着解锁的卡数走，攒够 ${root.DECK_SIZE_CAP} 张才封顶`);
        parts.push(gap > 0
            ? `<span class="text-danger">还差 ${gap} 张</span>（开战那拍引擎先替你补上 🌟 永久卡的重复份——只占格不加强；补不满就进不了战斗）`
            : "已够");
        $bar.html(parts.join(" · "));
    }
    /* ↩ 撤销这次重排：🤖 是整片覆盖，一按就把你手动摆好的那副换掉，1.2 秒后它就落进存档。
       从前唯一的救济是在防抖没跑完之前抢按 📂 重读当前槽——那颗还藏在 ▸ 调试选项 里。
       这份快照只活在内存：不写存档、不进任何载荷，刷新页面这张票就作废（帮助与钮的 title 都这么讲）。
       "还接不接得住"用实例同一性判：smartDeploy 是整片换掉 GAME.deployedCards（js/core/player.js），
       此后任何一次手动增减都会让当场这副与 🤖 排出来的那副对不上，于是这颗钮自己消失——
       不用往每个动作里记得加一句"摘掉撤销"，也就不存在"漏摘一处"的那种错。 */
    let deckUndo = null;
    function deckUndoLive() {
        return !!deckUndo && GAME.deployedCards.length === deckUndo.to.length
            && GAME.deployedCards.every((c, i) => c === deckUndo.to[i]);
    }
    function renderDeckUndo() {
        const $b = $("#undo-deploy");
        if (!$b.length) return;
        if (!deckUndoLive()) { $b.addClass("d-none"); return; }
        $b.removeClass("d-none").text(`↩ 撤销这次重排（放回 ${deckUndo.from.length} 张）`);
    }
    function undoDeploy() {
        if (!deckUndoLive()) return false;
        const before = deckUndo.from;
        deckUndo = null;
        GAME.deployedCards = before;
        renderDeployed();
        scheduleDeckSave();
        GameLog.push(`↩ 已放回 🤖 重排前的 ${before.length} 张`, "info", { toast: true });
        return true;
    }
    /* 🤖 按共鸣配卡的那一手：档位规则与报告都在 core／player.js，这里只管覆盖前领快照、重画与落盘。
       闸留在按钮上（initUi 那处 deckLocked），因为"闸门形状"是这一族动作共用的尺子。
       ↩ 那颗要在覆盖之前先领一份——smartDeploy 成功即整片换掉数组，晚了就没有"之前"了 */
    function smartDeployDeck() {
        const before = GAME.deployedCards.slice();
        const out = root.smartDeploy();
        if (!out) { GameLog.push("还没有任何卡牌，先去战斗与开箱攒卡。", "warning", { toast: true }); return false; }
        deckUndo = { from: before, to: GAME.deployedCards.slice() };
        renderDeployed();
        GameLog.push(`🤖 按共鸣配卡：${out.count} 张 · ${out.summary} · 平均 ${out.avgCost}🔵`, "success", { toast: true });
        scheduleDeckSave();
        return true;
    }
    /* 上一次渲染见过的部署实例（deployedCards 里的对象是 U.deepClone 出来的独立实例，js/core/player.js:735 每次 push 一个新的）。
       只给"上一次没见过、而且全场只多了这一个"的那一张演一次入场。fresh.length !== 1 就不演 —— 这一条判据把
       「整表扫一遍」这个反模式直接焊死在代码里：读档与批量配卡一次换掉几十张，那种场合演动效是延迟税不是反馈。 */
    let lastDeployedSeen = [];
    function renderDeployed() {
        const $list = $("#deployed-list").empty();
        renderDeployedFloor();
        renderDeployedSynergy();
        renderDeployedCost();
        /* 三行读数都在状态已定的这一刻画；撤销那颗也在这儿对账——它认的是当场这副与 🤖 那副是否同一批实例 */
        renderDeckUndo();
        if (!GAME.deployedCards.length) {
            $list.append(`<div class="text-muted p-2">部署区为空</div>`);
            $("#deployed-count").text("0/30");
            lastDeployedSeen = [];
            return;
        }
        const known = new Set(lastDeployedSeen);
        const fresh = GAME.deployedCards.filter((c) => !known.has(c));
        const onlyOne = fresh.length === 1 ? fresh[0] : null;
        GAME.deployedCards.forEach((c, idx) => {
            const perm = (c.applyPermanent || (c.permanent && c.effects)) && root.permBudget ? root.permBudget(c) : null;
            const $card = $(`
                <div class="card rarity-${c.rarity} ${schoolCls(c)} p-2 mb-2${c === onlyOne ? " row-in" : ""}">
                    <div class="card-emoji">${cardFace(c)}</div>
                    <div class="card-name small fw-bold">${U.escapeHtml(c.name)}</div>
                    <div class="card-desc">${U.escapeHtml(c.desc || "")}</div>
                    ${perm ? `<div class="small ${perm.left ? "" : "text-warning"}">🌟 永久 ${U.escapeHtml(root.permMeterText(perm))}</div>` : ""}
                    <div class="small text-end mt-1">
                        <button class="btn btn-sm btn-outline-danger remove-deploy" data-idx="${idx}">移除</button>
                    </div>
                </div>`);
            $list.append($card);
        });
        $("#deployed-count").text(`${GAME.deployedCards.length}/30`);
        /* 必须 .slice() 拷一份：deployedCards 是被 push/splice 原地改的数组，不拷就没有"上一次"可言 */
        lastDeployedSeen = GAME.deployedCards.slice();
    }

    /* ---------- 部署变更自动落盘：1.2s 防抖，战斗/剧情中跳过（存档不含战斗态）。
       治「调完卡忘点 💾 保存，战败读档整局回滚」——💾 保留给想立刻落盘的人 ---------- */
    let deckSaveTimer = null;
    function scheduleDeckSave() {
        if (deckSaveTimer) clearTimeout(deckSaveTimer);
        deckSaveTimer = setTimeout(() => {
            deckSaveTimer = null;
            const playing = root.StoryEngine && root.StoryState && root.StoryState.isPlaying;
            if (GAME.battleActive || playing) return;
            if (root.saveGame) root.saveGame(true);
        }, 1200);
    }

    /* ---------- 部署区在战斗与剧情里只读：闸门只写这一处 ----------
       上面那道防抖在同样的两个条件下悄悄不落盘（存档不含战斗态），所以从前是「改得动、但不保存」：
       点了卡牌、牌面上多了一张、存档里却没有——看起来像按钮坏了，实际是这条链的第二段被藏住了。
       现在改成第一段就不让改，并把那句原话讲给人听。判定与 scheduleDeckSave 同一把尺，两处不许分开。 */
    function deckLocked() {
        const playing = root.StoryEngine && root.StoryState && root.StoryState.isPlaying;
        if (!GAME.battleActive && !playing) return false;
        GameLog.push("⛔ 战斗结束后可调——此刻改的部署区不会进存档（存档不含战斗态）。", "warning", { toast: true });
        return true;
    }

    /* ---------- 不可逆动作的统一口径：二次点击确认（arm → 再点一次） ----------
       这几处原本用浏览器自带的那副系统灰盒弹窗：跟本项目的卡牌界面是两套皮，手机上还挡屏。
       改成 💾 存档浮层「清空」那一枚的机制，判定与复原语义逐字照搬：
       data-armed 记第一次点击的时间戳 → 5 秒窗口内的第二击才真执行 → 执行前把按钮恢复原名；
       窗口已经过了、或鼠标移开，就等于反悔，下一次点击重新计时。
       armedLabel 的规则：原按钮名连同 emoji 一起留着，前面挂「⚠️ 」，动词换成「再点一次 + 宾语」；
       宾语里带上**当下那个数**（现取 `GAME.deployedCards.length`，别写死）——撤 27 张与撤 1 张在眼睛前面不该等价。
       句子里一个数字都不许多写：共鸣那几档也现取 `synergyThresholds()`（阈值表只住 battle.js，见 player.js 那两处「绝不写第二份表」），
       这样 core 调档那天按钮自己跟着换话，不用回来改字面量。 */
    function armDestructive($btn, armedLabel, baseLabel, run) {
        const armed = Number($btn.attr("data-armed") || 0);
        if (!armed || Date.now() - armed > 5000) {
            $btn.attr("data-armed", String(Date.now())).text(armedLabel);
            return;
        }
        $btn.attr("data-armed", "0").text(baseLabel);
        run();
    }
    /* 移开鼠标＝反悔：还在 5 秒窗口内才恢复原名；窗口外什么都不动（下一次点击自会重新计时） */
    function disarmDestructive($btn, baseLabel) {
        const armed = Number($btn.attr("data-armed") || 0);
        if (!armed || Date.now() - armed > 5000) return;
        $btn.attr("data-armed", "0").text(baseLabel);
    }

    /* ---------- 🧬 AI 导入自定义卡牌（剪贴板闭环：复制提示词 → 粘回结果 → 逐块校验入库） ---------- */
    let aiImportFailures = []; /* 最近一次校验的失败块，供「复制修复提示词」使用 */

    function copyAiText(text, okMsg) {
        const fallbackCopy = () => {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            let done = false;
            try { done = document.execCommand("copy"); } catch (e) { /* 非安全上下文静默失败 */ }
            document.body.removeChild(ta);
            return done;
        };
        const ok = () => GameLog.push(okMsg, "success", { toast: true });
        const bad = () => GameLog.push("复制失败：请在文本里手动全选复制", "warning", { toast: true });
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, () => { fallbackCopy() ? ok() : bad(); });
        else (fallbackCopy() ? ok() : bad());
    }
    function aiFilterVals() {
        return [$("#filter-type").val() || "", $("#filter-rarity").val() || ""];
    }
    function renderAiReport(res) {
        const rows = [];
        (res.ok || []).forEach((c) => {
            const kind = (root.CardImport && root.CardImport.CARD_TYPE_LABEL[c.type]) || c.type;
            rows.push(`<div class="d-flex align-items-start gap-2 py-1 border-bottom" style="font-size:12px;">
                <span class="badge bg-success flex-shrink-0">✅ #${U.escapeHtml(String(c.id))}</span>
                <span class="flex-grow-1">${U.escapeHtml(c.emoji)} <b>${U.escapeHtml(c.name)}</b>
                    <span class="badge bg-light text-dark">${U.escapeHtml(c.rarityName || c.rarity)}</span>
                    <span class="badge bg-secondary">${U.escapeHtml(kind)}</span>
                    ${costMark(c, "badge bg-info text-white")}
                    <div>${U.escapeHtml(c.desc)}</div>
                </span>
            </div>`);
        });
        (res.failures || []).forEach((f) => {
            rows.push(`<div class="d-flex align-items-start gap-2 py-1 border-bottom" style="font-size:12px;">
                <span class="badge bg-danger flex-shrink-0">❌ 块#${f.index}</span>
                <span class="flex-grow-1">${U.escapeHtml(f.message)}
                    ${f.fix ? `<div class="text-muted">建议：${U.escapeHtml(f.fix)}</div>` : ""}
                </span>
            </div>`);
        });
        $("#ai-import-report").html(rows.join("") || '<div class="text-muted small">还没有校验结果</div>');
    }
    function renderCustomList() {
        const list = (root.GameCustom && root.GameCustom.all()) || [];
        $("#ai-custom-count").text(list.length);
        const $list = $("#ai-custom-list").empty();
        if (!list.length) {
            $list.html('<div class="text-muted">还没有自定义卡——复制提示词发给 AI，再把它的输出粘回来即可。</div>');
            return;
        }
        list.forEach((c) => {
            $list.append(`<div class="d-flex align-items-center gap-2 py-1 border-bottom">
                <span>${U.escapeHtml(c.emoji)} <b>${U.escapeHtml(c.name)}</b></span>
                <span class="badge bg-light text-dark">${U.escapeHtml(c.rarityName || c.rarity)}</span>
                <span class="text-muted flex-grow-1 text-truncate" style="font-size:11px;" title="${U.escapeHtml(c.desc)}">${U.escapeHtml(c.desc)}</span>
                <button class="btn btn-outline-danger btn-sm py-0 px-1 ai-custom-del" data-id="${U.escapeHtml(c.id)}" title="删除这张自定义卡">🗑️</button>
            </div>`);
        });
    }
    function renderAiTemplates() {
        /* 模板文案住在 cardimport.js（契约层），这里只渲染——避免同一句话在两处各改一半。
           hover 只许一行读完，所以不整条印 tp.text，只取它头一个短句当预览：
           点下去全文才落进①框，那里可编辑、可反悔。 */
        const list = (root.CardImport && root.CardImport.TEMPLATES) || [];
        const preview = (text) => {
            const first = String(text || "").split(/[：，]/)[0].trim();
            return first.length > 14 ? first.slice(0, 14) + "…" : first;
        };
        $("#ai-templates").empty().append(list.map((tp) =>
            `<button class="btn btn-outline-info btn-sm ai-tpl" data-tpl="${U.escapeHtml(tp.id)}" title="${U.escapeHtml(tp.label)} → ${U.escapeHtml(preview(tp.text))}（点一下填进①框，接在已写内容后，还能改）">${U.escapeHtml(tp.label)}</button>`
        ));
    }
    function openAiImport() {
        renderCustomList();
        renderAiTemplates();
        $("#ai-key-reference").text(root.CardImport ? root.CardImport.keyTableText() : "");
        showModal("modal-ai-import");
    }
    function applyAiImport() {
        if (!root.CardImport) return;
        const text = String($("#ai-import-input").val() || "");
        if (!text.trim()) {
            GameLog.push("先把 AI 的输出粘贴到框里，再点校验。", "warning", { toast: true });
            return;
        }
        /* id 查重的口径 = 全游戏卡池 + 已有自定义卡 */
        const existingIds = (GAME.cardsAll || []).map((c) => c.id)
            .concat(((root.GameCustom && root.GameCustom.all()) || []).map((c) => c.id));
        const res = root.CardImport.parseImport(text, { existingIds });
        aiImportFailures = res.failures;
        renderAiReport(res);
        $("#ai-copy-repair").toggleClass("d-none", !res.failures.length);
        if (res.ok.length && root.GameCustom) {
            const out = root.GameCustom.register(res.ok);
            renderCustomList();
            renderCollection(...aiFilterVals());
            renderDeployed();
            const skippedNote = out.skipped.length ? `（${out.skipped.length} 张因 id 撞车被跳过）` : "";
            GameLog.push(`🧬 导入成功 ${out.imported.length} 张自定义卡${res.failures.length ? `，另有 ${res.failures.length} 块未通过校验` : ""}${skippedNote}`, "success", { toast: true });
            if (!res.failures.length) $("#ai-import-input").val("");
        } else if (res.failures.length) {
            GameLog.push(`校验未通过：${res.failures.length} 块有问题，好块已入库（若有）。可复制修复提示词让 AI 改。`, "warning", { toast: true });
        }
    }

    /* ---------- 图鉴（👾 敌人 / 🐾 界兽 两档） ---------- */
    let codexFocus = false;     // 战斗中打开图鉴时默认只看正在打的怪
    let codexRank = "all";      // 阶位筛选：all / minion（普通+妖）/ captain / boss（王子·公主·王）
    /* 🐾 界兽是图鉴的**一档分类**，不是敌人那张表的尾巴：它没有阶位、不参战，
       挂在每一屏下面等于玩家每筛一次都要把那十一行推走一次。 */
    let codexBook = "enemies";  // enemies / beasts
    let codexView = "kind";     // kind / realm —— 🐾 那一档的两种排法：按物种摊脸，按界摊户口（默认按物种，与这一屏改了之前的样子一致）

    const RANK_BUCKETS = [
        { key: "all", label: "全部", ranks: null },
        { key: "minion", label: "小兵", ranks: ["普通", "妖"] },
        { key: "captain", label: "队长", ranks: ["队长"] },
        { key: "boss", label: "Boss", ranks: ["领袖", "王"] },
    ];
    function inRankBucket(e, key) {
        const b = RANK_BUCKETS.find((x) => x.key === key) || RANK_BUCKETS[0];
        return !b.ranks || b.ranks.indexOf(e.rank) >= 0;
    }

    function battleFoes() {
        return (GAME.battleActive && Array.isArray(GAME.enemies)) ? GAME.enemies.filter(Boolean) : [];
    }
    function statusChips(actor) {
        const html = Object.keys(actor.statuses || {}).map((key) => {
            const info = C.STATUS_INFO[key] || { emoji: "❔", desc: key };
            const s = actor.statuses[key];
            const dur = s && s.dur !== undefined ? `（剩余${s.dur}回合）` : "";
            const value = key === "shield" && s && s.value > 0 ? `（${s.value}点）` : "";
            const detail = statusLine(actor, key) || (info.desc + dur + value);
            return `<span class="status-chip" data-desc="${U.escapeHtml(detail)}" title="${U.escapeHtml(info.desc + dur + value)}">${info.emoji}</span>`;
        }).join(" ");
        return html || "—";
    }
    /* 图鉴别剧透：lore 写的是各章王的身世与龙王的真相，开局就摆在第 1 章条目下面等于把结局摊开。
       按「推进到那一章」解锁；不挂生肖的敌人（召唤物等）不设门槛 */
    function loreHtml(e) {
        if (!e.lore) return "";
        const zid = String(e.id || "").split("_")[0];
        const idx = C.CHAPTER_ORDER.indexOf(zid);
        const shown = idx < 0 || idx < root.currentChapterIndex();
        if (shown) return `<div class="small text-secondary fst-italic mt-1" style="border-left:2px solid rgba(100,116,139,.35);padding-left:8px;">📜 ${U.escapeHtml(e.lore)}</div>`;
        const m = C.CHAPTER_META[zid] || {};
        return `<div class="small text-muted mt-1">📜 身世：尚未探明 —— 推进到第${m.num || idx + 1}章后解锁</div>`;
    }
    /* 🤝 「群居习性」条目：破满一整圈扎堆守藏（生涯账 packsCleared）才解锁这一行——
       没见过箱笼的人不该被图鉴剧透它；独居档（虎／龙）与非唯一档之外都不印，
       圈数区间现读生成器那张 PACK_SIZES，这一层不另编一份会改漂的数 */
    function packHabitHtml(e) {
        const MD = root.GameMapData;
        if (!MD || typeof MD.packTierOf !== "function" || e.unique) return "";
        const habit = MD.packTierOf(String(e.id || "").split("_")[0]);
        if (habit === "solitary") return "";
        if (!(GAME.stats && Number(GAME.stats.packsCleared) > 0)) return "";
        const size = (MD.PACK_SIZES || {})[habit] || (MD.PACK_SIZES || {}).flexible || [2, 3];
        const ring = habit === "flexible" ? "" : habit === "gregarious" ? "这一族连藏东西都要成群；" : "";
        return `<div class="small text-info">🤝 群居习性：${ring}这一界同族成圈守藏（${size[0]}~${size[1]} 只一圈），圈里全灭箱笼才开；在领头跟前站三秒猜一手，赢了随从散伙——散伙不算击杀、不掉东西、也不增加击杀数。生涯已破 ${Math.floor(Number(GAME.stats.packsCleared) || 0)} 群</div>`;
    }
    /* 图鉴单条目：live 为该敌人正在战斗的实例，null 表示纯图鉴 */
    function enemyCodexCard(e, live) {
        const inst = live && live.inst;
        /* 图鉴槽的宽高写在 CSS 里，倍率得挂在容器上才传得进去（CSS 那侧是 calc(80px * var(--boss-scale)) ） */
        const codexScale = (root.BossArt && BossArt.scaleOf) ? BossArt.scaleOf(inst || e) : 1;
        const listPortrait = (root.SvgTemplates && SvgTemplates.buildPortrait)
            ? `<div class="codex-portrait" style="--boss-scale:${codexScale}">${SvgTemplates.buildPortrait(inst || e)}</div>`
            : `<span style="font-size:24px">${e.emoji || "👾"}</span>`;
        const skillsHtml = (e.skills || []).length ? e.skills.map((s) => {
            const T = root.GameSkillText ? GameSkillText.describeSkill(s) : { condition: "", body: "—" };
            const chance = Math.round((s.chance !== undefined ? s.chance : 1) * 100);
            const unknownCond = s.condition && String(s.condition).toLowerCase() !== "always" && !T.condition;
            return `<div class="p-2 bg-light rounded mb-1 border" style="font-size:11px; line-height:1.5;">
                <strong class="text-dark">${U.escapeHtml(s.name || "未知技能")}</strong>
                ${Number(s.mpCost || 0) > 0
                    ? `<span class="badge bg-secondary">MP ${s.mpCost}</span>`
                    /* 「被动」这枚字只发给引擎认的那种被动（battle.js 挑被动走的是 mpCost===0 && effect）；
                       0 费却照样出手的基本招不是被动，标成被动等于骗玩家少算一下挨打 */
                    : (s.effect ? '<span class="badge bg-dark">被动</span>' : '<span class="badge bg-dark">免费</span>')}
                <span class="badge bg-danger">发动 ${chance}%</span>
                ${T.condition ? `<div class="text-info">触发条件：${U.escapeHtml(T.condition)}</div>` : ""}
                ${unknownCond ? '<div class="text-info">触发条件：满足特定条件时</div>' : ""}
                <div class="text-body">${U.escapeHtml(T.body || T.text)}</div>
            </div>`;
        }).join("") : '<span class="text-muted">仅普通攻击，无特殊技能</span>';
        const eff = (inst && root.getEffective) ? root.getEffective(inst) : null;
        const cs = (!e.unique && root.chapterScaleFor) ? root.chapterScaleFor(e.id) : 1;
        const previewHtml = (!inst && cs > 1) ? `<div class="small text-warning">📈 章节加成：遭遇时 生命/攻击 ×${cs.toFixed(2)} → HP ${Math.round(e.hpMax * cs)} / 攻 ${Math.round(e.atk * cs)}（防御不缩放）</div>` : "";
        const shield = inst && inst.statuses && inst.statuses.shield;
        const shieldTag = shield && shield.value > 0 ? ` | 🛡️${shield.value}${shield.dur ? `（${shield.dur}回合）` : ""}` : "";
        const liveHtml = inst ? `<div class="small mt-1 p-1 rounded border border-danger-subtle" style="background:rgba(220,53,69,.08);">
                ⚔️ 正在战斗${live.target ? " · 当前目标" : ""}：
                HP ${inst.hp}/${inst.hpMax}（${Math.round(inst.hp / (inst.hpMax || 1) * 100)}%）
                | MP ${inst.mp}/${inst.mpMax} | 攻 ${eff.atk} / 防 ${eff.def} / 法抗 ${eff.res}${shieldTag}
                | 状态 ${statusChips(inst)}
            </div>` : "";
        return `
            <div class="border rounded p-2 mb-2 d-flex gap-3 align-items-start ${live ? "border-danger" : ""}">
                ${listPortrait}
                <div style="flex:1;min-width:0;">
                <div><strong>${U.escapeHtml((inst && inst.name) || e.name)}</strong>
                    ${rankBadge(e.rank)}
                    ${e.unique ? '<span class="badge bg-danger">唯一</span>' : ""}
                    ${live ? '<span class="badge bg-danger">⚔️ 战斗中</span>' : ""}
                    ${inst && inst.revengeForm ? '<span class="badge bg-dark">复仇形态</span>' : ""}
                    ${summonBadgeHtml(inst)}
                </div>
                ${inst && inst.revengeForm ? `<div class="small text-danger">💢 复仇加成：面板约为出厂值的 ${e.unique ? "1.6~2.2" : "2.5~3.5"} 倍，经验 ×2${e.unique ? "；击败它等同于本尊陨落" : ""}</div>` : ""}
                ${inst && inst._chapterScale > 1 ? `<div class="small text-warning">📈 章节加成：当前实例生命/攻击约为下列数值的 ×${inst._chapterScale.toFixed(2)}（"正在战斗"行已含）</div>` : ""}
                <div class="small">HP：${e.hpMax} | MP：${e.mpMax} | 攻：${e.atk} | 防：${e.def} | 法抗：${e.res || 0}</div>
                <div class="small">暴击：${U.percent(e.crit)} | 闪避：${U.percent(e.dodge)} | 经验：${e.expReward}</div>
                <div class="small">出现等级：${(e.lvlRange || []).join("-") || "—"}</div>
                ${packHabitHtml(e)}
                ${summonInfoHtml(e)}
                ${enemySchoolHint(e, inst)}
                ${previewHtml}
                ${liveHtml}
                <div class="small text-muted mt-2"><strong class="text-primary">📖 技能详情：</strong>${skillsHtml}</div>
                <div class="small text-muted">${U.escapeHtml(e.desc)}</div>
                ${loreHtml(e)}
                </div>
            </div>`;
    }

    /* 阶位徽标底色与地图上的光环同口径：杂兵灰 → 妖青 → 队长蓝 → 领袖紫 → 王金。
       以前一律 bg-secondary，图鉴里「妖」和「普通」看不出高下 */
    const RANK_BADGE = { "普通": "bg-secondary", "妖": "bg-info text-white", "队长": "bg-primary", "领袖": "bg-purple", "王": "bg-warning text-dark" };
    function rankBadge(rank) {
        const r = String(rank || "");
        return `<span class="badge ${RANK_BADGE[r] || "bg-secondary"}">${U.escapeHtml(r)}</span>`;
    }

    /* ---------- 🐾 界兽（图鉴的一档分类）：每一张脸一行身世（枚数现读物种表，别写死） ----------
       它自己那一层不参战、不占怪额、身上没有一行战斗数值——所以这一块一行数值都不许印：
       给它编出 HP 就等于把环境音写成怪，而「不会伤害你」正是它全部的可信度。
       ⚠️ 两处确实进了账，别跟着旧话再说「不掉东西、不进账」：✊ 猜拳赢家那一片碎晶（2026-10-18 作者拍）、
       以及这一界「有过哪几张脸、你见着了几张」那本界级册子（2026-10-20 ⑤，记的是脸不是坐标，实体旗标照旧不入档）。
       出没的界一律现读 beastOf()（章表、灯数规则、腾位三处谁改了这里跟着变，不留第二份答案）。 */
    const BAND_LABEL = { water: "水", rock: "岩", tree: "林" };
    function beastRealmsByKey() {
        const M = root.GameMapData;
        if (!M || !M.BEAST_KINDS || typeof M.beastOf !== "function") return null;
        const byKey = {};
        Object.keys(M.BEAST_KINDS).forEach((k) => { byKey[k] = []; });
        (C.CHAPTER_ORDER || []).forEach((zid) => {
            (M.beastOf(zid) || []).forEach((b) => { if (byKey[b.key]) byKey[b.key].push(zid); });
        });
        return byKey;
    }
    /* 「见过才露」的那把尺（2026-10-06 从「只遮身世那一行」升成「整张牌都不印」；
       2026-10-20 再升一次：从「推进到它出没的第一界」改成「这一局你真见着过它」）——
       读的是各界自己那本 metBeasts 册子：你挨到它、它开口答了你一句话，那张牌才算见着。
       为什么不再按章号：走过那一界却一步没挨到任何一只，等于这一界的活物你一张都没见过，
       而牌却已经整屏摊开——那本册子记的是地图的户口，不是你这局走过的收据。
       整张藏而不是遮一行，是因为牌上的名字、脸和「出没：某界」本身就是一处剧透。
       🐞 调试档开着则全摊（读点与跳章入口同一个，见下面 codexAllFaces）。
       ⚠️ 收据只认「这一界落过地的那几张」：met 里混进没落过地的键（只有手改过的档会这样）就当没见着——
       按界那一行夹的是同一条，两副排法不许连脏账下都各摊各的。 */
    function metFacesThisRun() {
        const ms = GAME.mapState || {};
        const out = [];
        Object.keys(ms).forEach((zid) => {
            const b = ms[zid] || {};
            const laid = Array.isArray(b.laidBeasts) ? b.laidBeasts : [];
            const book = Array.isArray(b.metBeasts) ? b.metBeasts : [];
            book.forEach((k) => { if (laid.indexOf(k) !== -1 && out.indexOf(k) === -1) out.push(k); });
        });
        return out;
    }
    function beastMet(key) {
        if (codexAllFaces()) return true;
        return metFacesThisRun().indexOf(key) !== -1;
    }
    /* 🐞 全显的读点与跳章入口同一个（GameCheat.isEnabled）：两处各存一份布尔，就有一处不跟着勾 */
    function codexAllFaces() { return !!(root.GameCheat && root.GameCheat.isEnabled()); }
    function beastLoreHtml(b) {
        if (!b.lore) return `<div class="small text-muted mt-1">📜 尚无记载</div>`;
        return `<div class="small text-secondary fst-italic mt-1" style="border-left:2px solid rgba(100,116,139,.35);padding-left:8px;">📜 ${U.escapeHtml(b.lore)}</div>`;
    }
    /* 🐾 它说过的话（2026-10-24）：这一界的册子记的是玩家真听过的那几句原文，
       图鉴只读、不再拼一遍话皮——两处两套填法迟早对不上。跨界取并集，先听到的那句留下
       （按 CHAPTER_ORDER 走，不认存档对象的键序；下一界换了外皮也说同一件事，没必要让新的一句把旧的顶掉）。 */
    const BEAST_HEARD_LABEL = { guide: "🧭 引路", spook: "💨 惊散", gamble: "✊ 猜拳", scout: "👀 蹲看", lamp: "🌫 点灯", chest: "📦 指箱" };
    function heardBeastLines(M, key) {
        const out = {};
        const ms = GAME.mapState || {};
        const order = C.CHAPTER_ORDER || Object.keys(ms);
        order.forEach((zid) => {
            const all = (ms[zid] || {}).heardBeasts;
            const one = (M.sanitizeHeardBeasts ? M.sanitizeHeardBeasts(all) : {})[key];
            if (!one) return;
            Object.keys(one).forEach((slot) => { if (!out[slot]) out[slot] = one[slot]; });
        });
        return out;
    }
    /* 「第一声」在第几界：按章序找第一个真记着这张脸一句原文的界——
       存档里对象键序是写进去的先后，不该拿它冒充"第几界" */
    function beastFirstHeard(M, key) {
        const ms = GAME.mapState || {};
        const order = C.CHAPTER_ORDER || [];
        for (let i = 0; i < order.length; i++) {
            const zid = order[i];
            const all = (ms[zid] || {}).heardBeasts;
            const one = (M.sanitizeHeardBeasts ? M.sanitizeHeardBeasts(all) : {})[key];
            if (one && Object.keys(one).length) {
                return { n: i + 1, name: (C.CHAPTER_META[zid] || {}).name || zid };
            }
        }
        return null;
    }
    /* 六个槽就是六类时机，不是六种新玩法：所以只印这一张脸**真开得了口**的那几格
       （会躲的没有蹲看、除非它是引路那一族的窄门；只有名册里有它那一手的才谈得上猜拳；
       点灯与指箱请得动的只有不躲人、又踩得到草的那几只——水里的过不了岸）。
       六格全空时整块不印——牌下面挂着六条「还没听过」比没有这一栏更吵 */
    function beastHeardHtml(M, key, b) {
        if (!M) return "";
        const heard = heardBeastLines(M, key);
        const slots = [];
        if (b.guide) slots.push("guide");
        if (b.flee) slots.push("spook");
        if (M.beastGamble && M.beastGamble(key)) slots.push("gamble");
        if (!b.flee || b.guide) slots.push("scout");
        if (!b.flee && !b.aquatic) slots.push("lamp", "chest");
        const lines = slots.filter((s) => heard[s]).map((s) =>
            `<div class="small text-secondary mt-1" style="border-left:2px solid rgba(163,230,53,.35);padding-left:8px;">${BEAST_HEARD_LABEL[s]} · 「${U.escapeHtml(heard[s])}」</div>`);
        if (!lines.length) return "";
        /* 牌面留一行"第一声在第几界"：这一栏记的是某一次开口，玩家记得的是"在哪一界第一次撞见它说话" */
        const first = beastFirstHeard(M, key);
        const head = first
            ? `🐾 它说过的话 · 第一声在第 ${first.n} 界 · ${U.escapeHtml(first.name)}`
            : "🐾 它说过的话 · 你亲耳听到的那几句原文";
        return `<div class="small text-muted mt-2">${head}</div>` + lines.join("");
    }
    /* 水边那一族的第二枚徽标按 flee 分档：会躲的那只得多说一句「让开也只在这一圈」（它的让开有边界），
       不躲的那只说的则是「人来也不躲」——同一句话替两种脾气背书，玩家照着堵位就堵错了。 */
    function beastCodexCard(key, b, realms) {
        const M = root.GameMapData;
        const names = (realms || []).map((zid) => (C.CHAPTER_META[zid] || {}).name || zid);
        const gap = b.guide && M && M.BARRIER_PROSE && M.BARRIER_PROSE[b.band] ? M.BARRIER_PROSE[b.band].gap : "";
        return `
            <div class="border rounded p-2 mb-2 d-flex gap-3 align-items-start" data-beast="${U.escapeHtml(key)}">
                <span class="beast-face">${(root.MapMarks && root.MapMarks.speciesSvg && root.MapMarks.speciesSvg(key, 46)) || `<span style="font-size:24px">${b.emoji || "🐾"}</span>`}</span>
                <div style="flex:1;min-width:0;">
                    <div><strong>${U.escapeHtml(b.label || key)}</strong>
                        <span class="beast-tag" title="物种">${b.emoji || "🐾"}</span>
                        ${b.aquatic ? '<span class="badge bg-info">在水里游</span>' : b.flee ? '<span class="badge bg-info">会让开</span>' : '<span class="badge bg-secondary">蹲着不动</span>'}
                        ${b.shore ? `<span class="badge ${b.flee ? "bg-info" : "bg-secondary"}">站在水边 · ${b.flee ? "让开也只在这一圈" : "人来也不躲"}</span>` : ""}
                        ${b.guide ? `<span class="badge bg-primary">🧭 引路 · ${U.escapeHtml(BAND_LABEL[b.band] || b.band)}带（认得${U.escapeHtml(gap)}）</span>` : ""}
                    </div>
                    <div class="small">出没：${names.length ? U.escapeHtml(names.join(" · ")) : "尚未在本图见到"}</div>
                    ${beastLoreHtml(b)}
                    ${beastHeardHtml(M, key, b)}
                </div>
            </div>`;
    }
    function renderBeastList(filter) {
        const $beasts = $("#beast-list").empty();
        const M = root.GameMapData;
        const byKey = beastRealmsByKey();
        if (!M || !M.BEAST_KINDS || !byKey) {
            $beasts.append(`<div class="small text-muted mt-2">🐾 界兽列表没能载入，这一栏暂时是空的；不代表这一界没有界兽。</div>`);
            return;
        }
        const f = String(filter || "").trim().toLowerCase();
        /* 两族水面的脸按物种表现读名字：硬写「🦀 石蟹」就等于给这一族点了一次名，
           以后水边再加一张脸，这句话就只说旧的那一只了。
           ⚠️ 2026-10-06 真机眼验抓到一处泄漏：这句家族总账原先**无条件点名全部水脸**，于是第 1 章的图鉴
              牌全藏了、头部却把「🐠 潭鲈 · 🐡 滩鲀 · 🐢 渚龟」念了出来——遮挡漏在文案层。
              现在它与牌共用同一个谓词：只报见过的，一族里一张都没见过就退成不带名字的口径。 */
        const fam = (flag, none) => {
            const named = Object.keys(M.BEAST_KINDS)
                .filter((k) => M.BEAST_KINDS[k][flag] && beastMet(k))
                .map((k) => M.BEAST_KINDS[k].emoji + " " + M.BEAST_KINDS[k].label).join("、");
            return named || none;
        };
        /* 上面那栏下拉只给得出十二个生肖＋全部，所以这里按**户口**筛：筛「羊」要的是未羊那两格的住客。
           身世里的字（🦅 那句「羊群抬头」）不算数——把文学措辞当索引，筛出来的是巧合不是答案。 */
        const rows = Object.keys(M.BEAST_KINDS).filter((k) => {
            const b = M.BEAST_KINDS[k];
            if (!f || f === "all") return true;
            const zh = byKey[k].map((zid) => {
                const m = C.CHAPTER_META[zid] || {};
                return String(m.zh || "") + String(m.name || "");
            }).join(" ");
            return [zh, b.label, b.emoji, k].join(" ").toLowerCase().includes(f);
        });
        $beasts.append(`<div class="fw-bold">🐾 界兽 · 会动、但不打仗的那些</div>
            <div class="small text-muted mb-2">界兽<strong>没有阶位</strong>，所以敌人那一排的阶位筛选管不着它们；生肖那一栏筛的是<strong>它住在哪一界</strong>，不是身世里的字。它们不开战、不占野怪名额，也没有战斗数值；能拿走的是 ✊ 猜拳赢来的碎晶，和下方「这一界见过哪几张脸」的记录。<strong>它们只站在不收费的格子上</strong>：草上的不踩毒，${fam("aquatic", "另有几张还没露面的脸")}站的那一格本来就是水（水过不去，所以那一步也从来不收费），${fam("shore", "还有几张同样没露面的")}站在草上，挑的却是<strong>挨着水的那一格</strong>——离水一步就到；它们不挑水片大小，两三格的水洼也认，所以养不活鱼的那几界也有它们守着水。它们站在哪儿，那儿就不必绕。</div>`);
        /* 两副排法：按物种摊脸（默认，与这一屏改了之前的样子一模一样），按界摊户口。
           这一行是视图开关，不是筛选器——上面那栏下拉在两副排法里都管得住：按物种筛的是脸，按界筛的是界名。 */
        $beasts.append(`<div class="d-flex flex-wrap gap-1 mb-2" id="codex-beast-view">` + [["kind", "📇 按物种"], ["realm", "🗺 按界"]].map((c) => {
            const on = codexView === c[0];
            return `<button type="button" data-view="${c[0]}" class="btn btn-sm ${on ? "btn-primary" : "btn-outline-primary"}">${c[1]}</button>`;
        }).join("") + `</div>`);
        if (codexView === "realm") { renderBeastRealms(filter); return; }
        if (!rows.length) {
            $beasts.append(`<div class="text-muted p-2">没有符合条件的界兽</div>`);
            return;
        }
        /* 见着的逐张摊开，没见着的连脸带名一起按住，只在末尾留一行数：
           「还有 5 张」不剧透，「还有 🦉 夜枭」剧透。藏起来的这一批要能被找回来，所以那句指到 🐞。 */
        const seen = rows.filter((k) => beastMet(k));
        const hidden = rows.length - seen.length;
        seen.forEach((k) => $beasts.append(beastCodexCard(k, M.BEAST_KINDS[k], byKey[k])));
        if (hidden) {
            $beasts.append(`<div class="small text-muted p-2 border-top">🐾 这一筛里还有 ${hidden} 张脸没见过，所以整张牌都没印：走近它们站着的那一片——挨到它开口答你一句话，这张牌就自己亮了（切到 🗺 按界那一面，看得见每一界还差几张）。想现在就看全——⚙️ 设置 → ▸ 调试选项 → 勾「开启作弊」（🐞）。</div>`);
        }
    }

    /* ---------- 🗺 按界那一副排法：一行一界，收据摊在这一界自己那一行 ----------
       比按物种那一面还保守：物种那一面好歹让你知道"有这一号脸"，这一面对没见着的脸一律按住
       （点出名就白藏了——与牌那把尺同一个道理，遮挡要按整屏量）。
       2026-10-20 这一面换成真收据：走过＝这一界真落过地（laidBeasts 由撒点那一刻记），
       见着＝你挨到它、它开了口（metBeasts）。badge 那两个数就是「还差几张」的答案——
       与按物种那一副读同一本册子（都走 beastMet），两副排法之间不许一边露脸一边藏牌。 */
    const FAM_WORD = { aquatic: "在水里游", shore: "站在水边", land: "蹲在草上" };
    function renderBeastRealms(filter) {
        const $beasts = $("#beast-list");
        const M = root.GameMapData;
        const order = C.CHAPTER_ORDER || [];
        const f = String(filter || "").trim().toLowerCase();
        const nameOf = (k) => { const b = (M.BEAST_KINDS && M.BEAST_KINDS[k]) || {}; return U.escapeHtml((b.emoji || "🐾") + " " + (b.label || k)); };
        const open = codexAllFaces();
        let unseen = 0, shown = 0;
        order.forEach((zid) => {
            const m = C.CHAPTER_META[zid] || {};
            if (f && !(String(m.zh || "") + String(m.name || "") + zid).toLowerCase().includes(f)) return;
            const list = M.beastOf(zid) || [];
            const book = (GAME.mapState || {})[zid] || {};
            const laid = Array.isArray(book.laidBeasts) ? book.laidBeasts : [];
            const met = (Array.isArray(book.metBeasts) ? book.metBeasts : []).filter((k) => laid.indexOf(k) !== -1);
            const visited = open || laid.length > 0;
            if (visited) shown++; else unseen++;
            /* 摊出来的脸只认两件事：调试档全摊，或者这一张真见着过。名册里那些还没开过口的，
               连脾气（在水里游／站在水边）都不给——给了等于用一行小字把脸报出去 */
            const faces = list.filter((b) => open || met.indexOf(b.key) !== -1)
                .map((b) => U.escapeHtml((b.emoji || "🐾") + " " + (b.label || b.key)) +
                    `<span class="small text-muted">（${FAM_WORD[M.beastFam(b)]}${b.guide ? " · 🧭 引路" : ""}）</span>`).join("、");
            /* 📐 名册账（2026-10-07）：这一界的幅面、额度、每只摊到的地，以及名册被额度挤掉几张。
               数全部从 mapdata 现读（sizeOf／beastQuota／CHAPTER_BEASTS／beastOf／darkPerLamp），
               一个字都不碰撒点几何：图上这一片真落几只归地图管，图鉴不冒充那个数——那句"由草与水决定"是声明边界，不是免责。
               ⚠️ 被挤掉的那一张**只报数不报名**：它的户口按名册算在这一界、按露脸账（beastOf）却不在这行列里，
                  一行里点了它就是"按界的账没跟名册走"（codex 用例那把尺钉的正是这个，2026-10-06 那回漏名字也是它抓的）。
                  没走到的界更是只给数、不给脸。 */
            const sz = M.sizeOf(zid), area = sz.w * sz.h, cap = M.beastQuota(zid);
            const roster = (M.CHAPTER_BEASTS && M.CHAPTER_BEASTS[zid]) || [];
            const off = roster.filter((k) => !list.some((b) => b.key === k));
            const owl = list.filter((b) => b.key === "owl")[0];
            const acct = `📐 ${sz.w}×${sz.h}＝${area} 格 · 上限 ${cap} 只 · 按图上的 ${list.length} 只算，每只约有 ${list.length ? Math.round(area / list.length) : area} 格（实际落在哪里，由草与水决定）` +
                (roster.length > cap ? ` · 物种表列了 ${roster.length} 张，超出上限的 ${roster.length - cap} 张不在这行列里` : "") +
                (off.length ? ` · 另有 ${off.length} 张为暗处那只腾了地方，这一界不露面` : "");
            /* 枭那张牌没见着时不点名：这句原本靠"走过就全露"才敢直接把 🦉 念出来，现在它归牌那一把尺管 */
            const acctMet = !owl ? " · 这一界灯密，枭不落户"
                : !beastMet("owl") ? ` · 暗处那一格归谁还没见着——每盏灯摊 ${M.darkPerLamp(zid)} 格的黑，灯照不满它才啼`
                : ` · 暗处那一格住着 ${nameOf("owl")}：每盏灯摊 ${M.darkPerLamp(zid)} 格的黑，灯照不满它才啼（达到上限时，最后那只不引路的界兽给它让位）`;
            const badge = open ? `见着 ${met.length} 张 · 调试档全摊 ${list.length} 张`
                : !visited ? `还没走到 · 图上有 ${list.length} 张脸，一张都没见着`
                : `走过 · 落过地 ${laid.length} 张，见着 ${met.length} 张` +
                (met.length < laid.length ? ` · 还差 ${laid.length - met.length} 张` : " · 见全了");
            $beasts.append(`<div class="border rounded p-2 mb-2${visited ? "" : " text-muted"}" data-realm="${U.escapeHtml(zid)}">
                <div><strong>${U.escapeHtml((m.emoji ? m.emoji + " " : "") + (m.name || zid))}</strong>
                    <span class="badge ${visited ? "bg-success" : "bg-secondary"}">${badge}</span></div>
                <div class="small">${!visited ? "走进这一界，这几张脸会一张张自己开口——谁住在哪一界现在不必知道。"
                    : (faces || "这一界的脸都还没挨到——走近那一片草，它答你一句话，这张牌就亮了。") +
                    (visited && !open && met.length < laid.length ? `<span class="small text-muted">（还差 ${laid.length - met.length} 张没见着，名字先按住）</span>` : "")}</div>
                <div class="small text-muted">${acct}${visited ? acctMet : ""}</div>
            </div>`);
        });
        if (unseen) {
            $beasts.append(`<div class="small text-muted p-2 border-top">🗺 还有 ${unseen} 个界你一步没走，那几行的脸全按着：走过的界在这里是 ${shown} 行，界兽图鉴一共 ${Object.keys(M.BEAST_KINDS).length} 枚脸（按物种那一面一屏就摊得开）。想现在就看全——⚙️ 设置 → ▸ 调试选项 → 勾「开启作弊」（🐞）。</div>`);
        }
    }

    /* 分类条：数字一律现读（敌人数＝全图鉴 defs，界兽数＝物种表键数），不抄死 */
    function renderCodexBook(enemyCount) {
        const M = root.GameMapData;
        const beastCount = M && M.BEAST_KINDS ? Object.keys(M.BEAST_KINDS).length : 0;
        const on = codexBook === "beasts" ? "beasts" : "enemies";
        $("#codex-book").html([
            ["enemies", "👾 敌人", enemyCount],
            ["beasts", "🐾 界兽", beastCount],
        ].map((c) => {
            const hit = on === c[0];
            return `<button type="button" data-book="${c[0]}" class="btn btn-sm ${hit ? "btn-primary" : "btn-outline-primary"}">${c[1]}<span class="ms-1 small ${hit ? "text-white-50" : "text-muted"}">${c[2]}</span></button>`;
        }).join(""));
    }
    function setCodexBook(v) {
        codexBook = v === "beasts" ? "beasts" : "enemies";
        renderEnemyList();
    }
    /* 视图开关走函数不走闭包：图鉴那一屏的接线在测试桩里点不动（.on() 是 no-op），
       有一个真入口，护栏就能拿它现排一遍两副排法，而不是只钉源码正则 */
    function setCodexView(v) {
        codexView = v === "realm" ? "realm" : "kind";
        renderEnemyList();
    }

    function renderEnemyList(forceFocus) {
        if (forceFocus !== undefined) codexFocus = !!forceFocus;
        const rawFilter = String($("#enemy-filter").val() || "").trim().toLowerCase();
        const $list = $("#enemy-list").empty();
        const zodiacMap = { mouse: "鼠", ox: "牛", tiger: "虎", rabbit: "兔", dragon: "龙", snake: "蛇", horse: "马", goat: "羊", sheep: "羊", monkey: "猴", rooster: "鸡", dog: "狗", pig: "猪" };
        const filter = zodiacMap[rawFilter] || rawFilter;
        const defs = (GAME.data && GAME.data.enemies) || [];
        const allById = {};
        defs.forEach((e) => { allById[e.id] = e; });

        /* 在场敌人逐条渲染：每只的实时数值各自成立，不做合并 */
        const foes = battleFoes();
        const groups = foes.map((e, idx) => ({
            inst: e, def: allById[e.id] || e, target: idx === GAME.selectedEnemyIndex
        }));
        const grouped = {};
        groups.forEach((g) => { if (!grouped[g.inst.id]) grouped[g.inst.id] = g; });
        const focus = codexFocus && !!groups.length;

        /* 界兽那一档整屏只有名册：没有阶位条（它无阶位），也没有战斗聚焦条（它不打仗），
           敌人一张都不许混进来——这一档本身就是「别挂在敌人下面」那句话的兑现 */
        renderCodexBook(defs.length);
        if (codexBook === "beasts") { renderBeastList(filter); return; }
        $("#beast-list").empty();

        /* 阶位筛选条：按全图鉴计数，点一下即筛（生肖下拉可叠加） */
        const chips = `<div class="d-flex flex-wrap gap-1 mb-2" id="codex-rank-filter">` + RANK_BUCKETS.map((b) => {
            const n = b.ranks ? defs.filter((e) => b.ranks.indexOf(e.rank) >= 0).length : defs.length;
            const on = codexRank === b.key;
            return `<button type="button" data-rank="${b.key}" class="btn btn-sm ${on ? "btn-primary" : "btn-outline-primary"}">${b.label}<span class="ms-1 small ${on ? "text-white-50" : "text-muted"}">${n}</span></button>`;
        }).join("") + `</div>`;

        const bar = groups.length ? `
            <div class="d-flex gap-2 align-items-center mb-2">
                <button type="button" id="enemy-focus-toggle" class="btn btn-sm ${focus ? "btn-danger" : "btn-outline-danger"}">
                    ${focus ? "✖ 显示全部图鉴" : `⚔️ 只看正在战斗的敌人（${groups.length} 只）`}
                </button>
                <span class="small text-muted">${focus ? "数值取自场上实时状态" : "战斗中的敌人已置顶"}</span>
            </div>` : "";
        $list.append(chips);
        $list.append(bar);

        if (focus) {
            const shown = groups.filter((g) => inRankBucket(g.inst, codexRank));
            if (!shown.length) {
                $list.append(`<div class="text-muted p-2">没有符合条件的敌人</div>`);
                return;
            }
            shown.forEach((g) => $list.append(enemyCodexCard(g.def, g)));
            return;
        }
        let enemies = defs;
        if (codexRank !== "all") enemies = enemies.filter((e) => inRankBucket(e, codexRank));
        if (filter && filter !== "all") {
            enemies = enemies.filter((e) => {
                const combined = [e.zodiac, e.name, e.id, e.desc, e.rank].join(" ").toLowerCase();
                return combined.includes(filter);
            });
        }
        /* 战斗中的排在最前，其余保持原序 */
        enemies = enemies.slice().sort((a, b) => (grouped[b.id] ? 1 : 0) - (grouped[a.id] ? 1 : 0));
        if (!enemies.length) {
            $list.append(`<div class="text-muted p-2">没有符合条件的敌人</div>`);
            return;
        }
        enemies.forEach((e) => $list.append(enemyCodexCard(e, grouped[e.id] || null)));
    }

    /* 战斗中打开图鉴默认落到正在打的怪身上。入口那枚按钮写的是 👾，所以它开的是敌人那一档：
       界兽是走进图鉴以后再点出来的分类，不该截住这个入口。 */
    function openEnemyCodex() {
        codexFocus = !!battleFoes().length;
        codexBook = "enemies";
        codexView = "kind";      /* 每次从入口进来都回到默认那副排法，不记住上一次的「按界」 */
        renderEnemyList();
        showModal("modal-enemies");
    }
    function refreshCodexIfOpen() {
        if (!$("#modal-enemies").hasClass("show")) return;
        const y = $("#enemy-list").scrollTop();   // 每回合刷新别把玩家正在看的条目弹回顶部
        renderEnemyList();
        $("#enemy-list").scrollTop(y);
    }

    /* ---------- 等级表（填进「规则与机制」弹窗的成长小节） ---------- */
    function showLevelsTable() {
        const $t = $("#levels-table");
        if (!$t.length) return;
        $t.empty();
        const cardName = (id) => U.escapeHtml((GAME.cardMap[id] && GAME.cardMap[id].name) || id); /* 走 .html()，卡名必须转义 */
        /* lv16-20 不再挂新卡：主线约第八九章就满级，挂在等级上的尾段卡会在最后四章之前发完。
           这 23 张改由「打进第几章」发放（data.json 的 chapterUnlocks），表格必须同步口径，
           否则玩家按等级表规划构筑，最后四章对着满屏「—」找不到来路。 */
        const chapterUnlocks = GAME.data.chapterUnlocks || {};
        /* 章节发牌表本来就是按 lv16→第8章 … lv20→第12 章一一对应拆出来的，反向也对得上 */
        const chLevels = Object.keys(chapterUnlocks).map(Number).sort((a, b) => a - b);
        const rows = GAME.data.levels.map((l) => {
            let unlockCell;
            if (l.unlocks && l.unlocks.length) unlockCell = l.unlocks.map(cardName).join("、");
            else if (l.lvl >= 20) unlockCell = `满级后经验转 🌟 星辉（攻/血上限永久加成，封顶 ${root.STARLIGHT_MAX} 阶）`;
            else {
                const ch = chLevels[l.lvl - 16];
                unlockCell = ch ? `— 第 ${ch} 章发放` : "—";
            }
            return `
            <tr>
                <td>${l.lvl}</td><td>${l.expTo}</td><td>${l.hpMax}</td><td>${l.mpMax}</td>
                <td>${l.atk}</td><td>${l.def}</td><td>${l.res || 0}</td><td>${U.percent(l.crit)}</td><td>${U.percent(l.dodge)}</td>
                <td>${unlockCell}</td>
            </tr>`;
        }).join("");
        const chapterRows = chLevels.filter((n) => (chapterUnlocks[n] || []).length)
            .map((n) => `<tr><td>第 ${n} 章</td><td>${chapterUnlocks[n].map(cardName).join("、")}</td></tr>`).join("");
        $t.html(`
            <table class="table table-sm table-bordered">
                <thead><tr><th>等级</th><th>升级经验</th><th>HP上限</th><th>MP上限</th><th>攻击</th><th>防御</th><th>法抗</th><th>暴击</th><th>闪避</th><th>解锁</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>
            ${chapterRows ? `
            <div class="small text-muted mb-1">尾段卡牌改由章节进度发放（打进该章即入册，与等级无关）：</div>
            <table class="table table-sm table-bordered">
                <thead><tr><th>章节</th><th>解锁卡牌</th></tr></thead>
                <tbody>${chapterRows}</tbody>
            </table>` : ""}
        `);
    }

    /* ---------- 小说模式：章节目录 ---------- */
    const ZONE_THEME = {
        1: "第一星域·迷雾外围", 2: "第二星域·元素裂谷",
        3: "第三星域·神将防线", 4: "第四星域·混沌王座"
    };
    /* 结局的唯一真源：标题（结算面板与章节目录共用）+ 未解锁时那句提示 */
    const ENDINGS = [
        { id: "ending_a", title: "🌟 真·结局：星辰归位", hint: "12 位生肖王（含辰龙龙王本人）一律宽恕，再胜龙王" },
        { id: "ending_b", title: "⚔️ 弑神结局：破碎王座", hint: "以杀止杀：斩杀辰龙龙王（或信物未满 12 枚）" },
        { id: "ending_c", title: "💧 悲剧结局：龙脉之殇", hint: "在龙王座下倒下，亦是结局" }
    ];
    function chapterIntroText(zid) {
        const nodes = (root.StoryEngine && root.StoryEngine.nodes) || {};
        const open = nodes[zid + "_chapter"];
        const close = nodes[zid + "_chapter_end"];
        if (!open || !open.text) return "";
        /* fullText = 切屏之前的整篇原文（见 story.js 那道自动分页）：
           目录里这枚按钮要的是"一次看完整章开篇"，只读 open.text 就只剩第一屏 */
        return String(open.fullText || open.text)
            + (close && close.text ? "\n\n【本章完结】\n" + String(close.fullText || close.text) : "");
    }
    function renderChapters() {
        const $t = $("#chapters-list").empty();
        if (!$t.length) return;
        const dead = GAME.deadUniques || [];
        const current = root.currentChapterIndex();
        const flags = (root.StoryState && root.StoryState.flags) || {};
        const mercy = Number(flags.mercy_count) || 0;
        /* 结局解锁要跨周目可见：本局 flags 随「再开一局」清空，meta 键不会 */
        const endingSeen = (key) => !!flags[key] || !!(root.GameSave && root.GameSave.endingSeen && root.GameSave.endingSeen(key));
        const ng = (root.GameSave && root.GameSave.readNg) ? root.GameSave.readNg() : 0;
        /* 敕令残卷：十二卷各绑一章，读过几卷就在表头报几卷——连读才是一道完整的令 */
        const lootSeen = flags.loot_seen || {};
        const edicts = (root.StoryEngine && root.StoryEngine.edictByChapter) || {};
        const edictTotal = (root.StoryEngine && root.StoryEngine.edictScrolls || []).length;
        const edictCount = Object.keys(edicts).filter((zid) => edicts[zid] && lootSeen[edicts[zid].id]).length;
        let html = `<div class="ch-ng-row small mb-2">🌙 轮回 <b>${ng}</b> 次${ng > 0 ? " · 新开局自带传承（属性加成 + 按当前等级折算的随机碎片 + 已见结局的余泽）" : " · 通关一次后，新开局继承力量"} · 📜 敕令残卷 <b>${edictCount}/${edictTotal}</b></div>
            <div class="ch-legend small mb-2">🤴👸👑 点亮 = 本章的首领已经倒下（辰龙没有公主，所以只有两枚）· ⚔️📦 = 本章战绩 · 📜 = 本章那一卷敕令残卷（打赢杂兵偶得，读过的章才点得亮）· 点「📖 本章原文」阅读章节开篇、本界地志与本章完结${jumpChapterOn() ? " · 🐞「🧭 跳此界」只改章节位置，委托、妖洞和各界进度都留在原样" : ""}</div>`;
        /* 📜 连读成令：表头那枚 N/12 只数个数，这里按卷序把十二卷摊开——
           读过的念令文与纸尾小字，没到手的只留断口（界名照给，不提前泄令）。
           面板一亮就拼好，展开只是显隐，不再走第二次渲染。 */
        const litany = (root.StoryEngine && root.StoryEngine.edictLitany) ? root.StoryEngine.edictLitany(lootSeen) : [];
        if (litany.length) {
            const litanyHtml = `<div class="edict-litany" style="display:none">
            <div class="edict-litany-note small text-muted mb-2">十二卷按界序连读才是一道完整的令；没到手的那几卷，纸上只留着断口。</div>
            ${litany.map((r) => {
                const nm = (C.CHAPTER_META[r.chapter] || {}).name || r.chapter;
                const head = `第${r.part}卷 · ${nm}界`;
                return r.read
                    ? `<div class="edict-vol"><div class="edict-vol-head small text-muted">${head}</div><div class="edict-clause">「${U.escapeHtml(r.clause)}」</div><div class="edict-defied small">纸尾小字：「${U.escapeHtml(r.defied)}」</div></div>`
                    : `<div class="edict-vol edict-gap"><div class="edict-vol-head small text-muted">${head}</div><div class="edict-gap-line small">〔第${r.part}卷未得 · 该在${nm}那一界〕</div></div>`;
            }).join("")}
        </div>`;
            html += `<div class="edict-ledger mb-2"><button type="button" class="ch-edict-toggle">📜 连读成令</button>${litanyHtml}</div>`;
        }
        let lastZone = 0;
        C.CHAPTER_ORDER.forEach((zid, i) => {
            const m = C.CHAPTER_META[zid];
            const num = i + 1;
            if (m.zone !== lastZone) {
                lastZone = m.zone;
                html += `<div class="zone-band zone-${m.zone} mt-2 mb-1">${ZONE_THEME[m.zone] || ""}</div>`;
            }
            const kingDead = dead.includes(zid + "_king");
            const unlocked = kingDead || num <= current;
            const choice = flags["mercy_" + zid] ? '<span class="badge bg-success">🕊️ 宽恕</span>' : (flags["kill_" + zid] ? '<span class="badge bg-danger">⚔️ 斩杀</span>' : "");
            const status = kingDead
                ? `✅ 已通关 ${choice}`
                : (num === current ? '<span class="badge bg-warning text-dark">📖 当前章节</span>' : '🔒 未解锁');
            const boss = (suffix, emoji, label) => {
                const on = dead.includes(zid + "_" + suffix);
                return `<span class="ch-boss ${on ? "on" : "off"}" title="${m.name}${label} ${on ? "已陨落" : "未陨落"}">${emoji}</span>`;
            };
            /* 辰龙没有公主：数据里不存在的首领不能挂一枚永远点不亮的 👸，否则读起来像"这章还差一个" */
            const allDefIds = (GAME.data && GAME.data.enemies ? GAME.data.enemies : []).map((e) => e.id);
            const bosses = ["prince", "princess", "king"]
                .filter((s) => allDefIds.includes(zid + "_" + s))
                .map((s) => boss(s, { prince: "🤴", princess: "👸", king: "👑" }[s], { prince: "王子", princess: "公主", king: "生肖王" }[s]))
                .join("");
            const st = (GAME.mapState && GAME.mapState[zid]) || null;
            const chests = st ? (st.bonus || []).filter((b) => b.kind === "chest") : [];
            const looted = st ? chests.filter((b) => (st.opened || []).indexOf(b.id) !== -1).length : 0;
            const loot = st ? `<span class="ch-loot">⚔️ 斩妖 ${Number(st.kills) || 0} · 📦 宝箱 ${looted}/${chests.length}</span>` : "";
            /* 没读过也占一格：玩家看得出现在还差哪几卷，不必自己回忆在哪一界捡过 */
            const ed = edicts[zid];
            const edictRead = !!(ed && lootSeen[ed.id]);
            const edictMark = ed ? `<span class="ch-loot" title="敕令残卷 · 第${ed.part}卷（${m.name}界）${edictRead ? "：已读" : "：本章还没翻到"}">${edictRead ? "📜✅" : "📜·"}</span>` : "";
            const intro = unlocked ? `<button type="button" class="ch-story-toggle" data-zid="${zid}">📖 本章原文</button>` : "";
            /* 🧭 目录里这枚跳界：**未解锁的章也要有**——调试要看的正是还没开的那一界，锁着的行反而最该点。
               它只多一个入口，命令与底部那颗按钮同一条（Cheat.jumpToChapter），所以不会有第二套跳转语义。 */
            const jump = jumpChapterOn()
                ? `<button type="button" class="ch-jump-btn" data-ch="${num}" title="调试：只改章节位置，不会替你完成委托、妖洞或本章目标；这些进度都留在原样">🧭 跳此界</button>`
                : "";
            const meta = (loot || edictMark || intro || jump) ? `<div class="ch-meta small">${loot}${edictMark}${intro}${jump}</div>` : "";
            const cls = kingDead ? "text-muted" : (num === current ? "fw-bold" : "text-muted");
            html += `<div class="ch-row border-bottom py-1 ${cls}">
                <div class="d-flex justify-content-between align-items-center">
                    <span class="ch-title">${(root.MapMarks && root.MapMarks.seal && root.MapMarks.seal(zid, 20)) || m.emoji} 第${m.num}章 · ${m.name}<span class="ch-bosses">${bosses}</span></span>
                    <span class="small text-nowrap">${status}</span>
                </div>
                ${meta}
                <div class="ch-story-text" style="display:none;"></div>
            </div>`;
        });
        const seenCount = ENDINGS.filter((e) => endingSeen(e.id)).length;
        html += `<div class="zone-band ending-band mt-3 mb-1">━━ 结局 ━━ <span class="ch-mercy-count small">🕊️ 本局已宽恕 ${mercy}/12 · 🎇 历代收集 ${seenCount}/3</span></div>`;
        ENDINGS.forEach((info) => {
            const seen = endingSeen(info.id);
            const extra = info.id === "ending_a" && !seen ? `（本局 ${mercy}/12）` : "";
            html += `<div class="d-flex justify-content-between align-items-center py-1 ${seen ? "" : "text-muted"}">
                <span>${seen ? info.title : "❔ ？？？？？？"}<span class="ch-ending-hint small">${seen ? "" : U.escapeHtml(info.hint) + extra}</span></span>
                <span class="small">${seen ? "已解锁" : "未解锁"}</span>
            </div>`;
        });
        $t.html(html);
    }

    /* ---------- 小说模式：剧情回放（backlog） ---------- */
    function renderBacklog() {
        const $list = $("#backlog-list").empty();
        if (!$list.length) return;
        const history = (root.StoryState && root.StoryState.history) || [];
        if (!history.length) { $list.html('<div class="text-muted p-2">暂无剧情记录</div>'); return; }
        const html = history.slice().reverse().map((h) => `
            <div class="border-bottom py-2">
                ${h.speaker ? `<div class="fw-bold small text-primary">${U.escapeHtml(h.speaker)}</div>` : ""}
                <div class="small" style="white-space:pre-wrap; font-family:'Noto Serif SC',serif;">${U.escapeHtml(h.text)}</div>
            </div>
        `).join("");
        $list.html(html);
    }

    /* ---------- 伤害预估面板（鼠标悬浮敌人弹出、移开自动收起；点击仍是选择目标） ---------- */
    const uiOpts = { dmgEst: true, estMode: "simple", skillFx: true, cardReward: true, crush: false, sfx: true, mapFog: true, skin: false, bossArt: true, bgm: false, cheat: false, speed: 1, skipRead: false, reduceMotion: false, firstRunHints: true, scenery: "light" };
    root.uiOpts = uiOpts;   /* 暴露给地图层等其它脚本读同一份开关（如 skillFx 控制余烬层） */
    /* 设置记忆：独立 localStorage 键（不占存档），刷新/重开都保持上次的选择 */
    const UI_OPTS_KEY = "liyue_ui_opts";
    (function loadUiOpts() {
        try {
            const o = JSON.parse(localStorage.getItem(UI_OPTS_KEY) || "null");
            if (!o || typeof o !== "object") return;
            ["dmgEst", "skillFx", "cardReward", "crush", "sfx", "mapFog", "skin", "bossArt", "bgm", "cheat", "skipRead", "reduceMotion", "firstRunHints"].forEach((k) => {
                if (typeof o[k] === "boolean") uiOpts[k] = o[k];
            });
            if (o.estMode === "simple" || o.estMode === "detail") uiOpts.estMode = o.estMode;
            if (o.scenery === "off" || o.scenery === "light" || o.scenery === "rich") uiOpts.scenery = o.scenery;
            if (o.speed === 0.5 || o.speed === 1 || o.speed === 2) uiOpts.speed = o.speed;
        } catch (e) { /* 坏数据按默认值 */ }
    })();
    function saveUiOpts() {
        try { localStorage.setItem(UI_OPTS_KEY, JSON.stringify(uiOpts)); } catch (e) { /* ignore */ }
    }

    const HINT_KEY = "liyue_first_run_hints_v1";
    const FOCUS_HINT_KEY = "liyue_focus_hint_v1";
    const HINT_COPY = {
        move: { title: "先走一步", text: "用 WASD / 方向键移动；触屏可拖动左下摇杆，或点地图自动绕路。" },
        card: { title: "第一张牌", text: "点一张手牌选中；自身/全体卡再点一次，单体卡点敌人。也可按 1~9 选牌。" },
        turn: { title: "出完就收回合", text: "点「结束回合」，或按空格，让敌人行动后再继续。" },
        focus: { title: "留一张后手", text: "点牌角「凝神」：本回合先不用，下回合少摸 1 张，这张牌首次打出少 1 费。" }
    };
    let hintStep = 0;
    let hintEligible = null;
    let focusHintDismissed = false;
    let focusHintBlockedTurn = null;
    try {
        const saved = JSON.parse(localStorage.getItem(HINT_KEY) || "null");
        if (saved && saved.done === true) hintStep = 3;
        else if (saved && [0, 1, 2].includes(Number(saved.step))) hintStep = Number(saved.step);
    } catch (e) { /* 坏数据按首次进入 */ }
    try { focusHintDismissed = localStorage.getItem(FOCUS_HINT_KEY) === "1"; } catch (e) { /* 提示不阻塞游戏 */ }

    function saveHintStep() {
        try { localStorage.setItem(HINT_KEY, JSON.stringify({ step: hintStep, done: hintStep >= 3 })); } catch (e) { /* 提示不阻塞游戏 */ }
    }
    function hideHint() {
        const $hint = $("#first-run-hint");
        if ($hint.length) $hint.addClass("d-none").removeAttr("data-hint");
    }
    function showHint(key) {
        const copy = HINT_COPY[key];
        const $hint = $("#first-run-hint");
        if (!copy || !$hint.length) return;
        $("#first-run-title").text(copy.title);
        $("#first-run-text").text(copy.text);
        $hint.attr("data-hint", key).removeClass("d-none");
    }
    function isFreshRun() {
        const p = GAME.player || {};
        const stats = GAME.stats || {};
        const chapter = root.currentChapterIndex ? root.currentChapterIndex() : (Number(GAME.chapterIndex) || 1);
        const ng = root.GameSave && root.GameSave.readNg ? root.GameSave.readNg() : 0;
        const mapProgress = Object.values(GAME.mapState || {}).some((st) => !!st && (
            Number(st.kills) > 0
            || ["cleared", "opened", "bonus", "roam"].some((key) => Array.isArray(st[key]) && st[key].length > 0)
            || Number(st.inv && st.inv.lamp) > 0 || Number(st.inv && st.inv.key) > 0
            || !!st.inv && !!st.inv.ferry || !!st.shoe
        ));
        const bagCount = Object.values(GAME.bag || {}).some((n) => Number(n) > 0);
        const shardCount = Object.values(GAME.shards || {}).some((n) => Number(n) > 0);
        return !(ng > 0 || chapter > 1 || (GAME.deadUniques || []).length > 0
            || Number(GAME.chapterProgress) > 0 || Number(p.level) > 1 || Number(p.exp) > 0
            || ["wins", "losses", "kills", "escapes", "packsCleared"].some((key) => Number(stats[key]) > 0)
            || mapProgress || bagCount || shardCount || GAME.compass || Number(GAME.rewardPity) > 0);
    }
    function startHints() {
        hintEligible = isFreshRun();
        if (!hintEligible) { hintStep = 3; hideHint(); }
    }
    function finishHints() {
        if (!hintEligible || hintStep >= 3) return;
        hintStep = 3;
        saveHintStep();
        focusHintBlockedTurn = GAME.turn;
        hideHint();
    }
    function dismissFocusHint() {
        focusHintDismissed = true;
        try { localStorage.setItem(FOCUS_HINT_KEY, "1"); } catch (e) { /* 提示不阻塞游戏 */ }
        hideHint();
    }
    function syncHints() {
        if (hintEligible === null) startHints();
        if (GAME.battleActive && hintEligible && hintStep === 0) {
            hintStep = 1;
            saveHintStep();
        }
        if (hintEligible && hintStep === 1 && Number(GAME.playedThisTurn) > 0) {
            hintStep = 2;
            saveHintStep();
        }
        const storyPlaying = !!(root.StoryState && root.StoryState.isPlaying);
        const modalOpen = !!(document.querySelector && document.querySelector(".modal.show"));
        const mapReady = !GAME.battleActive && hintStep === 0 && !storyPlaying && !modalOpen
            && root.GameMap && root.GameMap.enabled() && root.GameMap.isMapVisible();
        if (!uiOpts.firstRunHints || storyPlaying || modalOpen) { hideHint(); return; }
        if (hintEligible && hintStep < 3) {
            if (mapReady) showHint("move");
            else if (GAME.battleActive && GAME.phase === "player" && hintStep === 1) showHint("card");
            else if (GAME.battleActive && GAME.phase === "player" && hintStep === 2 && Number(GAME.playedThisTurn) > 0) showHint("turn");
            else hideHint();
            return;
        }
        if (!focusHintDismissed && GAME.battleActive && GAME.phase === "player" && !GAME.busy
            && (focusHintBlockedTurn == null || GAME.turn !== focusHintBlockedTurn)
            && root.hasFocusableCard && root.hasFocusableCard()) showHint("focus");
        else hideHint();
    }
    root.GameHints = {
        start: startHints,
        sync: syncHints,
        dismiss: finishHints,
        onMapMoved() {
            if (!hintEligible || hintStep !== 0) return;
            hintStep = 1;
            saveHintStep();
            hideHint();
        },
        onEndTurn() {
            if (hintEligible && GAME.battleActive) finishHints();
        }
    };
    const firstRunClose = document.getElementById("first-run-close");
    if (firstRunClose && firstRunClose.addEventListener) {
        firstRunClose.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            if ($("#first-run-hint").attr("data-hint") === "focus") dismissFocusHint();
            else finishHints();
        });
    }
    const est = { idx: null, instanceId: null, anchor: null, hideTimer: null };

    function cardForEstimate() {
        const sel = GAME.hand[GAME.selectedCardIndex];
        if (!sel) return null;
        if (root.isAttackCard && root.isAttackCard(sel)) return sel;
        if (sel.type === "skill" && (sel.percent !== undefined || sel.damage !== undefined || sel.percentOfTargetCurrentHp !== undefined || sel.percentOfTargetMaxHp !== undefined)) return sel;
        return null;
    }
    const ePct = (v) => `${Math.round(Number(v) * 100)}%`;
    /* 逐状态明细：数值 + 每回合掉血/回血换算。图鉴芯片与预估面板共用这一份口径 */
    function statusLine(actor, key) {
        const s = (actor.statuses || {})[key];
        if (!s) return "";
        const hpMax = actor.hpMax || 1;
        const dur = s.dur ? `（剩${s.dur}回合）` : "";
        switch (key) {
            case "shield": return s.value > 0 ? `🛡️护盾 ${s.value}（剩${s.dur}回合）` : "";
            case "atkUp": return `⬆️攻击 +${ePct(s.percent)}${dur}`;
            case "atkUpFlat": return `⬆️攻击 +${s.flat}`;
            case "atkDown": return `⬇️攻击 -${ePct(s.percent)}${dur}`;
            case "defUp": return `🛡️防御 +${ePct(s.percent)}${dur}`;
            case "defDown": return `🛡️防御 -${ePct(s.percent)}${dur}`;
            case "mresUp": return `🔮法抗 +${Number(s.points) || 0}${dur}`;
            case "resDown": return `🔯法抗 -${Number(s.points) || 0}${dur}`;
            case "critUp": return `💥暴击 +${ePct(s.percent)}${dur}`;
            case "critDown": return `💥暴击 -${ePct(s.percent)}${dur}`;
            case "dodgeUp": return `🌀闪避 +${ePct(s.percent)}${dur}`;
            case "dodgeDown": return `🌀闪避 -${ePct(s.percent)}${dur}`;
            case "damageReduce": return `🧱减伤 ${ePct(s.percent)}${dur}`;
            case "invincible": return `🌟无敌（伤害归0，剩${s.dur}回合）`;
            case "burn": return `🔥燃烧：受伤 +50%${dur}`;
            case "water": return `💧水蚀：受伤 +20%、闪避 -20%${dur}`;
            case "mark": return `🎯标记：受伤 +${ePct(s.percent || 0.3)}${dur}`;
            case "fear": return `😨恐惧：攻防 -${ePct(s.percent || 0.3)}${dur}`;
            case "stun": return `💫眩晕${dur}`;
            case "charm": return `😍魅惑：无法攻击、暴击/闪避归0${dur}`;
            case "poison": return `☠️中毒：每回合 -${Math.max(1, Math.round(hpMax * (s.percent || 0.05)))} HP${dur}`;
            case "flameField": return `🔥火焰领域：每回合 -${Math.max(1, Math.round(hpMax * (s.percent || 0.1)))} HP${dur}`;
            case "bleed": return `💉流血：每次被击 -${Math.max(1, Math.round(hpMax * (s.percent || 0.05)))} HP${dur}`;
            case "regen": return s.percent ? `🌿再生：每回合 +${Math.max(1, Math.round(hpMax * s.percent))} HP${dur}` : `🌿再生${dur}`;
            case "mpRegen": return s.percent ? `🔵回能：每回合 +${Math.max(1, Math.round((actor.mpMax || 1) * s.percent))} MP${dur}` : `🔵回能${dur}`;
            case "reflect": return s.percent ? `🔄反弹 ${ePct(s.percent)} 所受伤害${dur}` : `🔄反弹${dur}`;
            case "counter": return `↩️反击（${ePct(s.chance || 0.2)} 概率）${dur}`;
            case "immune": return `✨免疫负面 ×${s.count || 1}`;
            case "doubleAttack": return `⚔️连攻：攻击次数 +1${dur}`;
            default: {
                const info = C.STATUS_INFO[key];
                return info ? `${info.emoji}${info.desc}${dur}` : key + dur;
            }
        }
    }
    function statusDetailLines(actor) {
        return Object.keys(actor.statuses || {}).map((k) => statusLine(actor, k)).filter(Boolean);
    }
    function sideBlockHtml(title, actor) {
        const eff = root.getEffective(actor);
        const head = `${title}：HP ${actor.hp}/${actor.hpMax}${actor.mpMax !== undefined ? `　MP ${actor.mp}/${actor.mpMax}` : ""}`;
        const stats = `攻 ${actor.atk}→${eff.atk}　防 ${actor.def}→${eff.def}　法抗 ${Number(actor.res) || 0}→${eff.res}　暴 ${ePct(eff.crit)}　闪 ${ePct(eff.dodge)}`;
        const sts = statusDetailLines(actor);
        const scaleNote = actor._chapterScale > 1 ? `<div class="est-row">📈 章节加成：生命/攻击 ×${actor._chapterScale.toFixed(2)}</div>` : "";
        return `<div class="est-sec"><div class="est-sec-head">${U.escapeHtml(head)}</div><div class="est-row">${U.escapeHtml(stats)}</div>` + scaleNote +
            sts.map((l) => `<div class="est-row">${U.escapeHtml(l)}</div>`).join("") + `</div>`;
    }
    /* 敌方全体对玩家普攻的单次伤害预估区间 */
    function incomingEstimate() {
        const alive = GAME.enemies.filter((e) => e && e.hp > 0);
        if (!alive.length) return null;
        const vals = alive.map((e) => root.estimateDamage(e, GAME.player, null).base);
        const lo = Math.min(...vals), hi = Math.max(...vals);
        return lo === hi ? `${lo}` : `${lo}~${hi}`;
    }
    function estBodyHtml(enemy, card) {
        const info = root.estimateDamage(GAME.player, enemy, card);
        const title = card ? `【${U.escapeHtml(card.name)}】${card.damageType === "arts" ? "（法术）" : ""} → ${U.escapeHtml(enemy.name)}` : `普通攻击 → ${U.escapeHtml(enemy.name)}`;
        let html = `<div class="fw-bold mb-1">${title}</div>`;
        html += info.lines.map((l) => `<div class="est-row">${U.escapeHtml(l)}</div>`).join("");
        const hits = info.hitsLabel && info.hitsLabel !== "1" ? ` ×${info.hitsLabel}段` : "";
        html += `<div class="est-total">每次 ≈ ${info.base}${hits}`;
        if (info.critChance > 0) html += `｜暴击 ${Math.round(info.critChance * 100)}%（${info.critLow}~${info.critHigh}）`;
        html += `</div>`;
        if (info.critChance > 0) {
            const ev = info.base * (1 + info.critChance * 0.505);   /* 0.505 = 倍率均值150.5% − 100%（引擎在 101%~200% 间均匀随机） */
            const ev1 = (v) => Math.round(v * 10) / 10;
            const hitsN = /^\d+$/.test(String(info.hitsLabel || "")) ? Number(info.hitsLabel) : 1;
            html += `<div class="small text-muted">暴击期望：暴击倍率在基伤的 101%~200% 间随机（平均 150.5%）→ 每次期望 ≈ ${ev1(ev)}，范围 ${info.critLow}~${info.critHigh}${hitsN > 1 ? `；×${hitsN}段合计 ≈ ${ev1(ev * hitsN)}` : ""}</div>`;
        }
        if (info.dodgeChance > 0) html += `<div class="small text-muted mt-1">敌方 ${Math.round(info.dodgeChance * 100)}% 概率闪避（闪避时仅受 5%~25% 擦伤 ≈ ${Math.round(info.base * 0.05)}~${Math.round(info.base * 0.25)}）</div>`;
        if (uiOpts.estMode === "detail") {
            const inc = incomingEstimate();
            if (inc) html += `<div class="est-row">敌方普攻反击预估：每次掉 ≈ ${inc} HP</div>`;
            html += sideBlockHtml("敌方状态", enemy);
            html += sideBlockHtml("我方状态", GAME.player);
        }
        return html;
    }
    function hideDmgEst() {
        if (est.hideTimer) { clearTimeout(est.hideTimer); est.hideTimer = null; }
        est.idx = null; est.instanceId = null; est.anchor = null;
        $("#dmg-est-panel").addClass("d-none");
    }
    /* 移开敌人卡后留短暂宽限，方便鼠标跨进面板本体查看明细 */
    function scheduleHideDmgEst() {
        if (est.hideTimer) clearTimeout(est.hideTimer);
        est.hideTimer = setTimeout(hideDmgEst, 260);
    }
    function positionDmgEst($p, anchorEl) {
        const r = anchorEl.getBoundingClientRect();
        const w = 300;
        const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, $(window).width() - w - 8));
        const h = $p.outerHeight() || 240;
        $p.css({ left: left + "px", right: "auto" });
        if (r.top - h - 8 >= 52) $p.css({ bottom: Math.max(8, $(window).height() - r.top + 6) + "px", top: "auto" });
        else $p.css({ top: Math.min(r.bottom + 6, $(window).height() - h - 8) + "px", bottom: "auto" });
    }
    function renderDmgEst() {
        const $p = $("#dmg-est-panel");
        if ($p.hasClass("d-none")) return;
        const e = GAME.enemies[est.idx];
        /* 【修复】敌人死亡 splice 会让下标前移：hp>0 保险挡不住「指到还活着的邻居」，
           用开战时发的 _instanceId 校验身份，不一致即收起（预告的是谁的账就得是谁的账） */
        if (!GAME.battleActive || !e || e.hp <= 0 || (est.instanceId && e._instanceId !== est.instanceId)) { hideDmgEst(); return; }
        $("#dmg-est-body").html(estBodyHtml(e, cardForEstimate()));
        if (est.anchor && est.anchor.isConnected) positionDmgEst($p, est.anchor);
    }
    function showDmgEst(idx, anchorEl) {
        if (!uiOpts.dmgEst || !GAME.battleActive) return;
        const e = GAME.enemies[idx];
        if (!e || e.hp <= 0) return;
        if (est.hideTimer) { clearTimeout(est.hideTimer); est.hideTimer = null; }
        est.idx = idx; est.instanceId = e._instanceId || null; est.anchor = anchorEl;
        $("#dmg-est-panel").removeClass("d-none");
        renderDmgEst();
    }

    /* ---------- 事件绑定（事件委托，一次绑定） ---------- */
    function bindEvents() {
        $("#hand-cards").on("click", ".card", function () {
            const idx = Number($(this).data("idx"));
            if (!Number.isNaN(idx)) onHandCardClick(idx);
        });
        $("#hand-cards").on("dblclick", ".card", function () {
            if (GAME.phase !== "player") return;
            const idx = Number($(this).data("idx"));
            if (Number.isNaN(idx) || !GAME.hand[idx]) return;
            GAME.selectedCardIndex = idx;
            root.useSelectedCard();
        });
        $("#enemy-portrait").on("click", ".enemy-card", function (ev) {
            if ($(ev.target).closest(".status-chip").length) return;  /* 只是查看状态说明，不顺手选目标 */
            const idx = Number($(this).data("idx"));
            if (Number.isNaN(idx) || !GAME.enemies[idx]) return;
            const changed = GAME.selectedEnemyIndex !== idx;
            GAME.selectedEnemyIndex = idx;
            refreshEnemyUI();
            const selectedCard = GAME.hand[GAME.selectedCardIndex];
            if (GAME.phase === "player" && selectedCard && ["single", "random"].includes(selectedCard.targetType)) {
                root.useSelectedCard(idx);
                return;
            }
            if (changed) GameLog.push(`目标切换为：${GAME.enemies[idx].name}`, "info");
            showDmgEst(idx, this);
        });
        /* 悬浮敌人卡 → 预估面板；移开 → 宽限后自动收起（点进面板可续看） */
        $("#enemy-portrait").on("mouseenter", ".enemy-card", function () {
            const idx = Number($(this).data("idx"));
            if (!Number.isNaN(idx)) showDmgEst(idx, this);
        });
        $("#enemy-portrait").on("mouseleave", ".enemy-card", function () { scheduleHideDmgEst(); });
        $("#dmg-est-panel").on("mouseenter", function () {
            if (est.hideTimer) { clearTimeout(est.hideTimer); est.hideTimer = null; }
        }).on("mouseleave", function () { scheduleHideDmgEst(); });
        $("#collection-list").on("click", ".card", function () {
            if (deckLocked()) return;
            const id = $(this).data("id");
            if (id) { root.addToDeployed(String(id)); scheduleDeckSave(); }
        });
        $("#deployed-list").on("click", ".remove-deploy", function () {
            if (deckLocked()) return;
            const idx = Number($(this).data("idx"));
            if (!Number.isNaN(idx) && GAME.deployedCards[idx]) { root.removeFromDeployed(GAME.deployedCards[idx].id, idx); scheduleDeckSave(); }
        });
        $("#filter-type").on("change", function () { renderCollection($(this).val(), $("#filter-rarity").val()); });
        $("#filter-rarity").on("change", function () { renderCollection($("#filter-type").val(), $(this).val()); });
        /* 搜索与排序不另开一条重画路径：值现读 DOM，这里只负责"改了就重画"（两个下拉的当前值走 aiFilterVals 那一份读法） */
        const refreshPool = () => renderCollection(...aiFilterVals());
        $("#pool-search").on("input", refreshPool);
        $("#pool-sort").on("change", refreshPool);
        $("#enemy-filter").on("change", () => renderEnemyList(false));
        $("#codex-book").on("click", "button", function () { setCodexBook($(this).data("book")); });
        /* 开关长在 #beast-list 里面，每次重排都要跟着重建，所以委托挂在这个稳定容器上（挂在自己身上等于一刷新就断线） */
        $("#beast-list").on("click", "#codex-beast-view button", function () {
            setCodexView($(this).data("view"));
        });
        $("#enemy-list").on("click", "#codex-rank-filter button", function () {
            codexRank = String($(this).data("rank") || "all");
            renderEnemyList();
        });
        $("#enemy-list").on("click", "#enemy-focus-toggle", () => renderEnemyList(!codexFocus));

        $("#open-collection").on("click", () => {
            renderCollection($("#filter-type").val() || "", $("#filter-rarity").val() || "");
            renderDeployed();
            showModal("modal-collection");
        });
        $("#open-enemies").on("click", () => { openEnemyCodex(); });
        $("#btn-rules").on("click", () => { openHelp(); });
        $("#help-search").on("input", function () { filterHelp(this.value); });
        /* ⚙️ 设置：顶栏唯一入口（原先战斗日志右上角还有个 #btn-settings-log，DOM 里从来没有那个 id，死绑定已删），面板锚定在按钮下方 */
        let debugOpen = false;
        function setDebugOpen(b) {
            debugOpen = !!b;
            $("#debug-body").toggleClass("d-none", !debugOpen);
            $("#debug-toggle").text(debugOpen ? "▾ 收起调试选项" : "▸ 调试选项").attr("aria-expanded", debugOpen ? "true" : "false");
        }
        function toggleSettings(anchorEl) {
            const $p = $("#settings-panel");
            if (!$p.hasClass("d-none")) { $p.addClass("d-none"); return; }
            const r = anchorEl.getBoundingClientRect();
            const w = 300;
            const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, $(window).width() - w - 8));
            const top = Math.min(r.bottom + 6, Math.max(56, $(window).height() - 360));
            $p.css({ right: "auto", left: left + "px", top: top + "px" }).removeClass("d-none");
            const cheatOn = !!(root.GameCheat && root.GameCheat.isEnabled());
            $("#opt-cheat").prop("checked", cheatOn);
            if (cheatOn) setDebugOpen(true);   /* 作弊开着就不让人收起看不见：?debug=1 进来也能一眼看到状态 */
        }
        function hideSettings() { $("#settings-panel").addClass("d-none"); }
        $("#debug-toggle").on("click", () => setDebugOpen(!debugOpen));
        /* 作弊帮助卡：命令表来自 GameCheat.help，点代码即复制 */
        function renderCheatHelp() {
            const rows = (root.GameCheat && root.GameCheat.help) || [];
            $("#cheat-help-body").html(rows.map((r) => `
                <div class="d-flex align-items-start gap-2 py-1 border-bottom" style="font-size:12px;">
                    <code class="flex-shrink-0 cheat-copy" data-cmd="${U.escapeHtml(r.call)}" style="cursor:copy;background:rgba(37,99,235,.08);padding:2px 6px;border-radius:5px;">${U.escapeHtml(r.call)}</code>
                    <span class="flex-grow-1">${U.escapeHtml(r.what)} ${r.save ? '<span class="badge bg-warning text-dark">💾 写存档</span>' : ""}</span>
                </div>`).join("") || '<div class="text-muted small">命令表为空</div>');
        }
        $("#cheat-help-body").on("click", ".cheat-copy", function () {
            const cmd = String($(this).data("cmd") || "");
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(cmd).then(
                () => console.log("[作弊] 已复制：" + cmd),
                () => console.log("[作弊] 复制失败，请手动选中：" + cmd));
            else console.log("[作弊] 请手动选中：" + cmd);
        });
        $("#btn-settings").on("click", function (ev) { ev.stopPropagation(); toggleSettings(this); });
        $("#settings-close").on("click", () => hideSettings());
        /* 浮层要能就地关掉：早先只有 ✕ 一个出口，Esc 与点空白都无反应。
           两个 document 监听都先判面板是否开着，面板关着时等于空转，不影响其它快捷键 */
        $(document).on("click.settings-panel", (ev) => {
            const p = document.getElementById("settings-panel");
            if (!p || p.classList.contains("d-none")) return;
            if (p.contains(ev.target)) return;
            hideSettings();
        });
        $(document).on("keydown.settings-panel", (ev) => {
            if (ev.key !== "Escape") return;
            const p = document.getElementById("settings-panel");
            if (p && !p.classList.contains("d-none")) hideSettings();
            else hideDmgEst();
        });
        /* ---------- 🧭 跳章：调试入口（显隐由 updateChapterHint → syncJumpChapterBtn 跟着 🐞 开关同步） ---------- */
        $("#btn-jump-chapter").on("click", function (ev) {
            ev.stopPropagation();
            if ($("#jump-chapter-panel").hasClass("d-none")) showJumpChapter(this);
            else hideJumpChapter();
        });
        $("#jump-chapter-close").on("click", hideJumpChapter);
        $("#jump-chapter-body").on("click", ".jump-ch-row", function () {
            const jumped = jumpChapterFromUi(Number($(this).data("ch")) || 1);
            /* 面板留着：调试是连着跳几界看图，每跳一次都要重新点按钮太磨人；只把「← 当前」挪个位置 */
            if (jumped > 0) $("#jump-chapter-body").html(jumpChapterRows());
            else if (jumped === 0) hideJumpChapter();
        });
        $(document).on("click.jump-chapter", (ev) => {
            const p = document.getElementById("jump-chapter-panel");
            const b = document.getElementById("btn-jump-chapter");
            if (!p || p.classList.contains("d-none")) return;
            if (p.contains(ev.target) || (b && b.contains(ev.target))) return;
            hideJumpChapter();
        });
        $(document).on("keydown.jump-chapter", (ev) => {
            if (ev.key !== "Escape") return;
            const p = document.getElementById("jump-chapter-panel");
            if (p && !p.classList.contains("d-none")) hideJumpChapter();
        });
        $("#opt-dmg-est").on("change", function () { uiOpts.dmgEst = this.checked; saveUiOpts(); if (!this.checked) hideDmgEst(); });
        $("#opt-skill-fx").on("change", function () {
            uiOpts.skillFx = this.checked;
            if (!this.checked) clearFxQueue();
            saveUiOpts();
        });
        $("#opt-card-reward").on("change", function () { uiOpts.cardReward = this.checked; saveUiOpts(); });
        $("#opt-crush").on("change", function () { uiOpts.crush = this.checked; GAME.crushEnabled = this.checked; saveUiOpts(); });
        $("#opt-sfx").on("change", function () { uiOpts.sfx = this.checked; if (root.GameSfx) root.GameSfx.setEnabled(this.checked); saveUiOpts(); });
        $("#opt-map-fog").on("change", function () { uiOpts.mapFog = this.checked; if (root.GameMap) root.GameMap.setFogEnabled(this.checked); saveUiOpts(); });
        $("#opt-skin").on("change", function () { uiOpts.skin = this.checked; if (root.GameMap) root.GameMap.setSkinEnabled(this.checked); saveUiOpts(); });
        $("input[name='scenery-level']").on("change", function () { uiOpts.scenery = this.value; saveUiOpts(); });
        $("#opt-boss-art").on("change", function () {
            uiOpts.bossArt = this.checked;
            saveUiOpts();
            if (root.BossArt) root.BossArt.setEnabled(this.checked);
            /* 👑 总开关：卡面是 DOM，不是每帧重绘的 canvas，得主动重画；地图下一帧自然生效 */
            if (GAME.battleActive) { refreshEnemyUI(); renderHand(); }
            renderCollection($("#filter-type").val() || "", $("#filter-rarity").val() || "");
            refreshCodexIfOpen();
        });
        $("#opt-reduce-motion").on("change", function () { uiOpts.reduceMotion = this.checked; syncReduceMotion(); saveUiOpts(); });
        $("#opt-first-run-hints").on("change", function () { uiOpts.firstRunHints = this.checked; saveUiOpts(); syncHints(); });
        $("#opt-bgm").on("change", function () {
            uiOpts.bgm = this.checked;
            saveUiOpts();
            if (root.GameBgm) root.GameBgm.setEnabled(this.checked);
        });
        $("#opt-cheat").on("change", function () { uiOpts.cheat = this.checked; if (root.GameCheat) root.GameCheat.setEnabled(this.checked); saveUiOpts(); syncJumpChapterBtn(); refreshCodexIfOpen(); });
        $("#cheat-help").on("click", () => { renderCheatHelp(); showModal("modal-cheat-help"); });
        /* 📂 重读当前槽：刻意不放进玩家的存档浮层，只留在调试区——游戏在每个关键节点自动落盘，
           玩家没有「手动回滚」这条需求，而这一枚会丢掉本机未落盘的改动。手改过 localStorage、
           或想让画面与账重新对齐时才用得上（换槽本身已经是「落盘＋重载」）。 */
        $("#debug-load-save").on("click", function () {
            /* 存档不含战斗态：战斗中读档会让已排程的敌方定时器打到新状态上，此后任何一次落盘都写死这份混合态 */
            const playing = root.StoryEngine && root.StoryState && root.StoryState.isPlaying;
            if (GAME.battleActive || playing) {
                GameLog.push("⛔ 战斗或剧情进行中不能读取存档——先结束这一段。", "warning", { toast: true });
                return;
            }
            root.loadGame(); root.applyRestoreIfNeeded();
            renderSlots(); syncSlotButton(); hideSettings();
        });
        /* ---------- 全屏：设置开关 / 地图角按钮 / F 键三入口，fullscreenchange 统一回写勾选态 ---------- */
        function toggleFullscreen() {
            if (document.fullscreenElement) { if (document.exitFullscreen) document.exitFullscreen().catch(() => {}); }
            else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
        }
        $(document).on("fullscreenchange", () => { $("#opt-fullscreen").prop("checked", !!document.fullscreenElement); root.GameViews && root.GameViews.sync(); });
        $("#opt-fullscreen").on("change", function () { if (!!this.checked !== !!document.fullscreenElement) toggleFullscreen(); });
        $("#map-fullscreen").on("click", () => { toggleFullscreen(); });
        $("#map-cave-exit").on("click", () => { root.GameMap && root.GameMap.exitCave(); });
        /* ---------- 走/跑切换（拾到**这一界**的 👟 疾风跑鞋后按钮才露脸；按住 Shift 可临时反过来）
           闸门与气力账都在 GameMap.toggleGait 那一处：这里只把它给的三种结果念出来，不再读第二遍 ---- */
        $("#map-run").on("click", () => {
            const gm = root.GameMap;
            const v = gm && gm.toggleGait && gm.toggleGait();
            if (!v) return;
            const si = gm.stamInfo ? gm.stamInfo() : null;
            if (v === "tired") {
                const s = (root.GameMapData && root.GameMapData.SNACK) || { emoji: "", name: "干粮" };
                const msg = `🏃 力竭着跑不起来——站住歇口气，回到 ${si ? si.tiredExit : 24} 点才能再跑；或吃一枚「${s.emoji} ${s.name}」立刻回满。`;
                toast(msg);
                if (root.GameLog) GameLog.push(msg, "info");
                return;
            }
            const restSec = si ? Math.round(si.restDelayMs / 1000) : 2;
            const walkTiles = si ? si.walkTiles : 4;
            if (root.GameLog) GameLog.push(v === "run"
                ? "🏃 改为奔跑：移动快一半，视野不变；跑一格耗 1 点气力，跑光会力竭（跑不动、走慢 1/4）。"
                : `🚶 改为步行：走 ${walkTiles} 格才耗 1 点气力；站住 ${restSec} 秒会慢慢回气。`, "info");
            if (root.saveGame) root.saveGame(true);
        });
        /* ---------- 🔥 放火：判定、额度、拒绝文案与接触锁都在 GameMap.burnPatch 里，这里只转发 ---------- */
        $("#map-burn").on("click", () => { root.GameMap && root.GameMap.burnPatch(); });
        /* 🐾 搭话 / 👣 跟走：键盘 E／G 的按钮皮，判定与文案都在 GameMap 里，这里只转发 */
        $("#map-greet").on("click", () => { root.GameMap && root.GameMap.greetBeast(); });
        $("#map-lead").on("click", () => {
            const gm = root.GameMap;
            if (!gm) return;
            if (gm.leadInfo && gm.leadInfo().active) gm.cancelLead("manual");
            else gm.startLead();
        });
        /* ---------- 🎒 行囊（跨章背包）：扣账与"还的是这一界的气力"都在 GameMap.eatSnack 里，
           这里只把它给的三种结果念出来——吃成了那一句由引擎自己播（带 toast），这里不再念第二遍 ---- */
        $("#map-bag").on("click", () => {
            const gm = root.GameMap;
            const v = gm && gm.eatSnack && gm.eatSnack();
            if (!v || v === "ok") return;      /* ok＝已由引擎那句 🍘 播过，别叠一句 */
            const s = (root.GameMapData && root.GameMapData.SNACK) || { emoji: "🍘", name: "行路干粮", eatFull: "🍘 气力还满着，这一枚不急着吃。" };
            const msg = v === "full" ? String(s.eatFull)
                : v === "cave" ? "🚪 妖洞里不吃这一界的干粮，回洞外再说。"
                : `🎒 行囊空着：路上拾到的「${s.emoji} ${s.name}」都攒在这儿，攒够了，哪一界跑不动就吃一枚。`;
            toast(msg);
            if (root.GameLog) GameLog.push(msg, "info");
        });
        /* ---------- 📨 请战帖：封数在 GameMap.letterInfo、扣账与"这位在不在名单"都在 battle.js 的 startBattleNamed 里，
           这里只摆名单（每次点都现问 calloutRoster，抄一份就是第二本名册）与念那两种没打成的结果 ---- */
        $("#btn-callout").on("click", () => {
            const L = (root.GameMapData && root.GameMapData.LETTER) || {};
            const info = root.GameMap && root.GameMap.letterInfo && root.GameMap.letterInfo();
            if (!info || !info.count) {
                const msg = String(L.empty || "📨 身上一封帖都没有。");
                toast(msg);
                if (root.GameLog) GameLog.push(msg, "info");
                return;
            }
            if (!renderCalloutList()) return;
            showModal("modal-callout");
        });
        $("#callout-list").on("click", ".callout-pick", function () {
            const v = root.startBattleNamed ? root.startBattleNamed($(this).attr("data-enemy")) : "noPool";
            if (v === "ok") return;            /* 递成了：引擎那句 📨 已经打进日志，这里不叠第二遍 */
            hideModal("modal-callout");
            const L = (root.GameMapData && root.GameMapData.LETTER) || {};
            const msg = v === "busy" ? "📨 这一场还没打完——先结清它，再递下一封帖。"
                : v === "cave" ? "🚪 妖洞封着退路，不能递帖另开遭遇；先战胜洞内对手或回到洞外。"
                    : String(L.noPool || "📨 那一位不在帖上。");
            toast(msg);
            if (root.GameLog) GameLog.push(msg, "info");
            syncCallout();
        });
        /* 🧾 行囊查看：只负责开面板，内容由 renderBagView 现读；与 #map-bag 的快捷吃各走各路，互不顶替 */
        $("#map-bag-view").on("click", () => {
            if (renderBagView()) showModal("modal-bag");
        });
        /* A5（P009）：📐 收起那一下要有过渡，不能"啪"地没。两步走：
           ① 点下去先挂 .fs-folding——styles.css 那一段靠它把 display:none 顶回去 220ms，位移淡出得有东西可放；
           ② 动画播完再由这枚定时器摘掉，摘掉的那一帧 display:none 才真正落下，不留一份 opacity:0 的空壳占位。
           展开是反向：类当场摘，styles.css 里 body.stage-fs:not(.stage-fs-min) 那条 reverse 档自己接手，不用定时器。
           定时器每次点都先撤旧留新：连点两下时旧那枚会把新一次的过渡类提前摘掉，动画演到一半就断。
           减动效在 JS 侧判（⑥ 组口径：Canvas 全屏闪与 .game-container 震屏都不吃 CSS 那张表，这里同族）。
           resize() 仍在点的那一拍立即发：可用区宽度当场就变了，等 220ms 是让它晚半拍才重算。 */
        let fsFoldTimer = 0;
        $("#btn-fs-panels").on("click", () => {
            const folding = !$("body").hasClass("stage-fs-min");   /* 点之前还没收起＝这一拍要收起 */
            $("body").toggleClass("stage-fs-min");
            if (fsFoldTimer) { clearTimeout(fsFoldTimer); fsFoldTimer = 0; }
            if (!rmOn()) {
                $("body").toggleClass("fs-folding", folding);
                if (folding) fsFoldTimer = setTimeout(() => { fsFoldTimer = 0; $("body").removeClass("fs-folding"); }, 220);
            }
            syncFsPanelsBtn();                                /* 字面当场翻面：收起后还叫「面板」＝开着却看不见 */
            root.GameMap && root.GameMap.resize();   /* 可用区变宽，整图缩放要重算 */
        });
        $(document).on("keydown.fullscreen", (e) => {
            if (e.repeat) return; /* 按住 F 的自动重复会让全屏来回打摆 */
            if (e.code !== "KeyF" || e.ctrlKey || e.metaKey || e.altKey) return;
            const t = e.target;
            if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
            if (document.querySelector(".modal.show")) return;
            toggleFullscreen();
        });
        /* ⌨️ 手牌快捷键：1~9 = 点对应手牌（复用点击语义：self/all 再按同键即使用，单体等点目标），Esc 取消选中。
           输入控件、弹窗打开、非玩家回合一律让位；与地图键互不干扰（战斗中地图键本来就被 inputBlocked 挡住） */
        $(document).on("keydown.hand-cards", (e) => {
            if (e.repeat) return; /* 键盘自动重复会连打出牌/反复重建手牌 */
            const t = e.target;
            if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || "") || t.isContentEditable)) return;
            if (document.querySelector(".modal.show")) return;
            if (!GAME.battleActive || GAME.phase !== "player") return;
            if (e.key === "Escape") {
                if (GAME.selectedCardIndex !== null && GAME.selectedCardIndex !== undefined) {
                    GAME.selectedCardIndex = null;
                    renderHand();
                }
                return;
            }
            const m = /^[1-9]$/.exec(e.key);
            if (!m) return;
            const idx = Number(m[0]) - 1;
            if (idx >= GAME.hand.length) return;
            e.preventDefault();
            onHandCardClick(idx);
        });
        $("input[name='est-mode']").on("change", function () { uiOpts.estMode = this.value; renderDmgEst(); saveUiOpts(); });
        $("input[name='battle-speed']").on("change", function () {
            const v = Number(this.value);
            const s = (v === 2 || v === 0.5) ? v : 1;
            GAME.battleSpeed = s;
            uiOpts.speed = s;
            document.documentElement.style.setProperty("--fx-t", String(1 / s));
            saveUiOpts();
        });
        /* 状态芯片：点击就地展开效果明细（与预估面板同口径），再点收起；不冒泡避免顺手切换目标 */
        $(document).on("click", ".status-chip", function (ev) {
            ev.stopPropagation();
            const desc = String($(this).data("desc") || "");
            const $box = $(this).closest("div");
            const $hint = $box.children(".status-hint");
            if ($hint.length && $hint.text() === desc) { $hint.remove(); return; }
            $(".status-hint").remove();
            $box.append(`<div class="status-hint">${U.escapeHtml(desc)}</div>`);
        });
        $("#dmg-est-close").on("click", () => { hideDmgEst(); });
        /* 地图缩放按钮（滚轮与 + - 0 键在 gamemap.js 里） */
        $("#map-zoom-out").on("click", () => { if (root.GameMap) root.GameMap.stepZoom(-1); });
        $("#map-zoom-in").on("click", () => { if (root.GameMap) root.GameMap.stepZoom(1); });
        $("#map-zoom-val").on("click", () => { if (root.GameMap) root.GameMap.resetZoom(); });
        $("#challenge-yes").on("click", () => { hideModal("modal-challenge"); root.respondLevelChallenge(true); });
        $("#challenge-no").on("click", () => { hideModal("modal-challenge"); root.respondLevelChallenge(false); });
        /* ✂️ 砍砸弹窗：先收账再收窗（respondCarve 当场作废 pending，随后补到的关闭事件只会被幂等挡下）。
           遮罩／Esc／× 那几手关法统一视作"先不锯"——这一只弹窗与 ✊ 不同，不作答是合法答案 */
        $("#carve-yes").on("click", () => { if (root.GameMap) root.GameMap.respondCarve(true); hideModal("modal-carve"); });
        $("#carve-no").on("click", () => { if (root.GameMap) root.GameMap.respondCarve(false); hideModal("modal-carve"); });
        const carveEl = document.getElementById("modal-carve");
        if (carveEl) carveEl.addEventListener("hidden.bs.modal", () => { if (root.GameMap) root.GameMap.respondCarve(false); });
        /* ✊ 三枚按钮都接同一个出口：只交牌。收不收弹窗归 battle.js 判（core/battle.js 的 resolveGamble
           会在整场打完时回调 closeGamble），因为界兽那一手是三局两胜：中途 hide→show 会和 Bootstrap 打架 */
        $(".gamble-hand").on("click", function () {
            root.resolveGamble(String($(this).data("gesture") || ""));
        });
        $("#btn-chapters").on("click", () => { renderChapters(); renderChapterProgress(); showModal("modal-chapters"); });
        /* 章节原文（引言 + 本界地志 + 本章完结）：手风琴展开（面板内 inline，不套第二层 modal） */
        $(document).on("click", ".ch-story-toggle", function () {
            const $btn = $(this);
            const $body = $btn.closest(".ch-row").children(".ch-story-text");
            /* 先清掉动画队列（stop 把排队的都丢掉）：连点时 is(":visible") 只看当前可见性，挡不住排队，
               面板会自己反复开合几下。正文清空要挪进 complete —— 改前 .text("") 排在动画之前（它不进队列），
               人看到的是"内容唰地没了，然后一块空白在收缩"，不是"内容被收起来"。120ms 与现有 DOM 结构不动。 */
            if ($body.is(":visible")) { $body.stop(true).slideUp(120, function () { $(this).text(""); }); $btn.text("📖 本章原文"); return; }
            const zid = String($btn.data("zid") || "");
            const text = chapterIntroText(zid);
            if (!text) { $btn.text("📖 本章原文（暂无）"); return; }
            $body.text(text).stop(true).slideDown(120);
            $btn.text("📖 收起");
        });
        /* 📜 连读成令：与「本章原文」同一套手风琴；十二卷在面板打开时已拼好，这里只管显隐 */
        $("#chapters-list").on("click", ".ch-edict-toggle", function () {
            const $btn = $(this);
            const $body = $btn.closest(".edict-ledger").children(".edict-litany");
            /* 同上：两条腿都先清队列，不动 120ms、不动文案、不重画目录（renderChapters 会把展开态自己抹掉） */
            if ($body.is(":visible")) { $body.stop(true).slideUp(120); $btn.text("📜 连读成令"); return; }
            $body.stop(true).slideDown(120);
            $btn.text("📜 收起");
        });
        /* 🧭 目录里那一枚跳界：闸与命令同底部浮层那一条（jumpChapterFromUi），只有收尾相反——
           浮层留着是为了连着跳几界，目录跳完就该关，让人直接落在新那一界的图上。
           被闸拦下时不关：那句拒绝得看得见。 */
        $("#chapters-list").on("click", ".ch-jump-btn", function () {
            if (jumpChapterFromUi(Number($(this).data("ch")) || 1) > 0) hideModal("modal-chapters");
        });
        $("#save-deck").on("click", () => { root.saveGame(false); GameLog.push(`部署区已保存（${GAME.deployedCards.length} 张）`, "info"); });
        /* 🗑️ 清空部署区不可逆：5 秒内连点两次才真撤（armDestructive），不再弹浏览器自带的那副灰盒弹窗。
           空部署区根本不进入 armed——没东西可撤就只说一句实话，别让人白按一次「确认」。
           卡牌管理是全屏面板会压住底部日志框，这类拒绝必须带 toast 才看得见。 */
        $("#reset-deck").on("click", function () {
            if (deckLocked()) return;
            if (!GAME.deployedCards.length) {
                GameLog.push("部署区已经是空的，没东西可撤。", "warning", { toast: true });
                return;
            }
            armDestructive($(this), "⚠️ 🗑️ 再点一次：清空这 " + GAME.deployedCards.length + " 张", "🗑️ 清空部署区", () => {
                GAME.deployedCards = [];
                renderDeployed();
                scheduleDeckSave();
            });
        });
        $("#reset-deck").on("mouseleave", function () { disarmDestructive($(this), "🗑️ 清空部署区"); });
        $("#auto-add-epic").on("click", () => { if (deckLocked()) return; root.autoAddEpic(); scheduleDeckSave(); });
        /* 🤖 按共鸣配卡：整副按流派共鸣的档位分配格子；档位规则、阈值与报告都在 core／player.js，
           确认与落盘在上面的 smartDeployDeck（函数搬到了模块作用域，测试要能真跑它、不必靠点按钮） */
        /* armed 话术里一个数都不许多写：撤几张现读 GAME.deployedCards，共鸣那几档现读 synergyThresholds。
           眼验 65④ 要的是「撤掉现有 N 张 + 按共鸣哪几档重排」，两个都得是当下真值，core 调档那天按钮跟着变话 */
        const smartArmedLabel = () => {
            const ts = (root.synergyThresholds ? root.synergyThresholds() : []);
            const seg = ts.length ? "，按 🎭 共鸣 " + ts.join("/") + " 档重排" : "按共鸣重排";
            return "⚠️ 🤖 再点一次：撤掉这 " + GAME.deployedCards.length + " 张" + seg;
        };
        $("#smart-deck").on("click", function () {
            if (!root.smartDeploy) return;
            if (deckLocked()) return;
            /* 部署区空着就没有「撤掉现有部署」这层代价，直接重排；非空才要二次点击确认 */
            if (!GAME.deployedCards.length) { smartDeployDeck(); return; }
            armDestructive($(this), smartArmedLabel(), "🤖 按共鸣配卡", smartDeployDeck);
        });
        $("#smart-deck").on("mouseleave", function () { disarmDestructive($(this), "🤖 按共鸣配卡"); });
        /* ↩ 这颗只在"🤖 之后没人再动过"时看得见（renderDeckUndo 当场判），所以它不玩双点确认那一套；
           但它同样改部署区，战斗与剧情里必须走同一道只读闸——否则又是「改得动、却不进存档」那个老 bug */
        $("#undo-deploy").on("click", () => {
            if (deckLocked()) return;
            undoDeploy();
        });
        /* 🧬 AI 导入：两个剪贴板入口 + 逐块报告 + 自定义卡管理（坏块不影响好块） */
        $("#open-ai-import").on("click", openAiImport);
        $("#ai-copy-prompt").on("click", () => {
            copyAiText(root.CardImport.buildPrompt(String($("#ai-import-request").val() || "")),
                "提示词已复制——粘给 AI，把它的完整输出粘回导入框");
        });
        $("#ai-import-apply").on("click", applyAiImport);
        /* 模板只负责把「想要什么手感」说出口，翻译成效果键是 AI 的活 */
        $("#ai-templates").on("click", ".ai-tpl", function () {
            const list = (root.CardImport && root.CardImport.TEMPLATES) || [];
            const tp = list.find((x) => x.id === String($(this).data("tpl")));
            if (!tp) return;
            const $box = $("#ai-import-request");
            const cur = String($box.val() || "").trim();
            $box.val(cur ? cur + "\n" + tp.text : tp.text).trigger("focus");
        });
        /* 🧪 第一次用不知道该粘什么：把一张必定合法的示例塞进粘贴框，点校验就能看到成功长什么样 */
        $("#ai-fill-example").on("click", () => {
            if (root.CardImport) $("#ai-import-input").val(root.CardImport.EXAMPLE_BLOCK);
        });
        $("#ai-copy-repair").on("click", () => {
            if (!aiImportFailures.length) return;
            copyAiText(root.CardImport.buildRepairPrompt(aiImportFailures, String($("#ai-import-request").val() || "")),
                "修复提示词已复制——粘回同一个 AI 对话，再把新输出粘回来");
        });
        /* 🗑️ 删自定义卡会连持有与部署一起抹掉，不可逆：同一套 5 秒双点（每一行各记自己的 armed） */
        $("#ai-custom-list").on("click", ".ai-custom-del", function () {
            const id = String($(this).data("id") || "");
            const card = root.GameCustom && root.GameCustom.get(id);
            if (!card) return;
            armDestructive($(this), "⚠️ 🗑️ 再点一次删除", "🗑️", () => {
                root.GameCustom.remove(id);
                renderCustomList();
                renderCollection(...aiFilterVals());
                renderDeployed();
                GameLog.push(`已删除自定义卡「${card.name}」`, "warning", { toast: true });
            });
        });
        $("#ai-custom-list").on("mouseleave", ".ai-custom-del", function () { disarmDestructive($(this), "🗑️"); });
        /* ---------- 💾 存档浮层：三个槽位（保存 / 读取 / 进入 / 改名 / 清空） ---------- */
        const slotAgo = (ms) => {
            const d = Date.now() - ms;
            if (d < 60000) return "刚刚";
            if (d < 3600000) return Math.floor(d / 60000) + " 分钟前";
            if (d < 86400000) return Math.floor(d / 3600000) + " 小时前";
            return Math.floor(d / 86400000) + " 天前";
        };
        function slotSummary(row) {
            if (!row.exists) return "空槽位——进来就地开一局新的";
            const GC = root.GameConst;
            const order = GC && GC.CHAPTER_ORDER;
            /* CHAPTER_ORDER 的元素是生肖 id 字符串，名字在 CHAPTER_META 里查——直接取 order[i].name 会印出 undefined */
            const zid = row.chapter && order ? order[row.chapter - 1] : null;
            const m = zid && GC.CHAPTER_META[zid];
            const bits = [];
            if (row.chapter) bits.push(m ? `第 ${row.chapter} 界 · ${m.name}` : `第 ${row.chapter} 界`);
            bits.push("Lv " + row.level);
            bits.push(row.savedAt ? "存于 " + slotAgo(row.savedAt) : "旧档 · 没有时间戳");
            return bits.join(" · ");
        }
        function syncSlotButton() {
            const GS = root.GameSave;
            $("#btn-slots").text("💾 " + GS.slotName(GS.activeSlot()) + " ▾");
        }
        function renderSlots() {
            const GS = root.GameSave;
            const $menu = $("#slots-menu").empty();
            const bar = $('<div class="slots-bar"></div>');
            bar.append($('<button type="button" class="btn btn-sm btn-success slots-save">💾 保存到本槽</button>'));
            $menu.append(bar);
            GS.slotList().forEach((row) => {
                const $li = $('<div class="slot-row"></div>')
                    .toggleClass("is-active", row.active).toggleClass("is-empty", !row.exists)
                    .attr("data-slot", row.slot);
                $li.append($('<div class="slot-name"></div>').text(row.name + (row.active ? "（使用中）" : "")));
                $li.append($('<div class="slot-sub"></div>').text(slotSummary(row)));
                const ops = $('<div class="slot-ops"></div>');
                if (!row.active) {
                    ops.append($('<button type="button" class="btn btn-sm btn-link slot-go">进入</button>').attr("data-slot", row.slot));
                }
                ops.append($('<button type="button" class="btn btn-sm btn-link slot-rename">改名</button>').attr("data-slot", row.slot));
                ops.append($('<button type="button" class="btn btn-sm btn-link slot-del text-danger">清空</button>')
                    .attr("data-slot", row.slot).attr("data-armed", "0"));
                $li.append(ops);
                $menu.append($li);
            });
        }
        $("#btn-slots").on("click", renderSlots);
        syncSlotButton();
        $("#slots-menu").on("click", ".slots-save", function () {
            if (root.saveGame(false)) renderSlots();
        });
        $("#slots-menu").on("click", ".slot-go", function () {
            if (root.GameSave.switchSlot(Number($(this).attr("data-slot")))) {
                /* 换槽会整页重载；万一被闸挡下，GameSave 自己已经说过原因 */
                syncSlotButton();
            }
        });
        $("#slots-menu").on("click", ".slot-rename", function () {
            const slot = Number($(this).attr("data-slot"));
            const $name = $(this).closest(".slot-row").find(".slot-name");
            if ($name.find("input").length) return;
            const cur = $name.text().replace(/（使用中）$/, "");
            const $in = $('<input type="text" class="form-control form-control-sm slot-input">')
                .attr("maxlength", "12").val(cur);
            $name.text("").append($in);
            $in.trigger("focus");
            if ($in[0].setSelectionRange) $in[0].setSelectionRange(0, cur.length);
        });
        $("#slots-menu").on("keydown blur", ".slot-input", function (ev) {
            if (ev.type === "keydown" && ev.key === "Escape") { renderSlots(); return; }
            if (ev.type === "keydown" && ev.key !== "Enter") return;
            if (this.dataset.done) return;
            this.dataset.done = "1";
            const slot = Number($(this).closest(".slot-row").attr("data-slot"));
            if (root.GameSave.renameSlot(slot, this.value)) {
                renderSlots();
                syncSlotButton();
                toast("槽名已更新");
            } else {
                this.dataset.done = "";
                toast("槽名更新失败，原槽名已保留");
            }
        });
        /* 清空整槽不可逆：沿用旧「🗑️ 重置」的 5 秒双点口径，而且每一行各自记自己的确认状态，
           免得在槽二点了一次、转头把槽三清空掉（机制与 🗑️ 清空部署区 / 🤖 按共鸣配卡同一条：armDestructive） */
        $("#slots-menu").on("click", ".slot-del", function () {
            const $b = $(this);
            const slot = Number($b.attr("data-slot"));
            armDestructive($b, "⚠️ 再点一次确认", "清空", () => {
                const name = root.GameSave.slotName(slot);
                if (!root.GameSave.clearSlot(slot)) { toast("清空失败，存档仍在"); return; }
                GameLog.push("🗑️ 已清空「" + name + "」那一槽的进度。", "warning", { toast: true });
                /* 清的是脚下这槽：重载之后才是干净的新局，否则画面还挂着刚被抹掉的那份现场 */
                if (slot === root.GameSave.activeSlot()) location.reload();
                else renderSlots();
            });
        });
        $("#slots-menu").on("mouseleave", ".slot-del", function () { disarmDestructive($(this), "清空"); });

        $("#start-battle").on("click", root.startBattleAuto);
        $("#toggle-map").on("click", () => { root.GameMap && root.GameMap.toggleEnabled(); root.saveGame(true); });
        $("#btn-end-turn").on("click", () => {
            if (root.GameHints) root.GameHints.onEndTurn();
            root.endPlayerTurn();
        });
        $("#btn-escape").on("click", root.escapeBattle);
        $("#btn-restart").on("click", root.restartBattle);

        /* 小说模式：叙事控制条 */
        $("#story-backlog").on("click", (e) => { e.stopPropagation(); renderBacklog(); showModal("modal-backlog"); });
        $("#story-auto").on("click", (e) => {
            e.stopPropagation();
            if (root.StoryEngine) root.StoryEngine.toggleAuto();
        });
        $("#story-skip-read").on("click", (e) => {
            e.stopPropagation();
            uiOpts.skipRead = !uiOpts.skipRead;
            saveUiOpts();
            if (root.StoryEngine) root.StoryEngine.applySkipRead(uiOpts.skipRead);
        });
    }

    /* ---------- 启动时把记忆的设置回灌：勾选项、倍速、各子系统开关一次到位 ---------- */
    function applyUiOpts() {
        const wantCheat = uiOpts.cheat || location.search.indexOf("debug=1") !== -1;
        uiOpts.cheat = !!wantCheat;
        $("#opt-dmg-est").prop("checked", uiOpts.dmgEst);
        $("#opt-skill-fx").prop("checked", uiOpts.skillFx);
        $("#opt-card-reward").prop("checked", uiOpts.cardReward);
        $("#opt-crush").prop("checked", uiOpts.crush);
        GAME.crushEnabled = uiOpts.crush;
        $("#opt-sfx").prop("checked", uiOpts.sfx);
        $("#opt-map-fog").prop("checked", uiOpts.mapFog);
        $("#opt-skin").prop("checked", uiOpts.skin);
        $("#opt-boss-art").prop("checked", uiOpts.bossArt);
        $("#opt-bgm").prop("checked", uiOpts.bgm);
        $("#opt-cheat").prop("checked", uiOpts.cheat);
        $("#opt-reduce-motion").prop("checked", uiOpts.reduceMotion);
        $("#opt-first-run-hints").prop("checked", uiOpts.firstRunHints);
        syncReduceMotion();
        $(`input[name='est-mode'][value='${uiOpts.estMode}']`).prop("checked", true);
        $(`input[name='scenery-level'][value='${uiOpts.scenery}']`).prop("checked", true);
        $(`input[name='battle-speed'][value='${uiOpts.speed}']`).prop("checked", true);
        GAME.battleSpeed = uiOpts.speed;
        document.documentElement.style.setProperty("--fx-t", String(1 / uiOpts.speed));
        if (root.GameSfx) root.GameSfx.setEnabled(uiOpts.sfx);
        if (root.BossArt) root.BossArt.setEnabled(uiOpts.bossArt);
        if (root.GameBgm) root.GameBgm.setEnabled(uiOpts.bgm);
        if (root.GameMap) {
            root.GameMap.setFogEnabled(uiOpts.mapFog);
            root.GameMap.setSkinEnabled(uiOpts.skin);
        }
        if (root.GameCheat) root.GameCheat.setEnabled(uiOpts.cheat);
        /* ⏭ 跳过已读：首周目没东西可跳，按钮就别摆出来碍眼 */
        const hasRead = root.GameSave ? root.GameSave.metaReadCount() > 0 : false;
        $("#story-skip-read").toggleClass("d-none", !hasRead);
        if (root.StoryEngine) root.StoryEngine.applySkipRead(hasRead && uiOpts.skipRead);
    }

    function initUi() {
        applyUiOpts();
        if (root.GameHints) root.GameHints.start();
        bindEvents();
        $(document).on("shown.bs.modal hidden.bs.modal", notifyModalVisibility);
        if (root.GameSave && root.GameSave.onStorageFailure) {
            root.GameSave.onStorageFailure(showStorageWarning);
            if (root.GameSave.getStorageError) showStorageWarning(root.GameSave.getStorageError());
        }
        renderCollection("", "");
        renderDeployed();
        renderEnemyList();
        refreshPlayerUI();
        refreshEnemyUI();
        updateDeckPreview();
        renderChapterProgress();
        updateChapterHint();
        showLevelsTable();   // 等级表住在规则弹窗里，启动时就填好
        filterHelp("");      // 帮助里那颗搜索框的「共 N 条」现读，页面上不抄条目数
        /* 章节解锁卡：读档/刷新页面后可能已经身在第 N 章，进场时补发一次（幂等，不会重复给卡） */
        root.grantChapterUnlocks();
        $("#btn-stats").on("click", () => { renderStats(); showModal("modal-stats"); });
        syncStage();
    }

    /* ---------- 战后三选一卡牌奖励 ---------- */
    /* good=妖洞宝库档：只抽紫/橙；普通档维持原分布
       普通档把白/蓝提到各 40%：蓝档并入碎片后，白卡只值"手里再添一张"，不该占掉六成战利品 */
    function rewardOdds(good) {
        return good
            ? { rarities: ["purple", "orange"], weights: [70, 30] }
            : { rarities: ["white", "blue", "purple", "orange"], weights: [40, 40, 15, 5] };
    }
    /* 面板上必须写「门槛折算后」的赔率：Lv.5 报「紫8%」却永远抽不到紫，就是骗人 */
    function rewardOddsText(good) {
        const cn = { white: "白", blue: "蓝", purple: "紫", orange: "橙" };
        const odds = rewardOdds(good);
        const total = odds.weights.reduce((a, b) => a + b, 0);
        const folded = {};
        odds.rarities.forEach((r, i) => {
            const g = root.gateRarity ? root.gateRarity(r) : r;
            folded[g] = (folded[g] || 0) + odds.weights[i];
        });
        return Object.keys(folded).map((r) => `${cn[r] || r}${Math.round(folded[r] / total * 100)}%`).join(" / ");
    }
    function pickRewardCards(good) {
        const picked = [];
        /* 抽卡有 60% 偏向「手里还没有的卡」：橙卡权重只有 5%，纯随机下整个卡池永远收不齐，
           📚 收集率的 100% 档就是空头支票；留 40% 给重复卡，堆卡组的路不变。
           这条偏向只对白卡有效——蓝/紫/橙三档落的是**某一张卡自己的碎片**（2026-10-21），
           挑谁由 shardCardOf／pickRandomShard 决定：优先一张都没有的，满 3 本的整档降级 */
        const owned = {};
        (GAME.unlockedCards || []).forEach((c) => { owned[c.id] = 1; });
        const usedShardIds = () => picked.filter((p) => p.shardCard).map((p) => p.shardCard.id);
        const pickWhite = () => {
            const pool = GAME.cardsAll.filter((c) => c.rarity === "white" && c.id !== "liyue_bless"
                && !c.custom && !picked.some((p) => p.id === c.id)
                && (!root.getOwnedCount || root.getOwnedCount(c.id) < 3));
            if (!pool.length) return null;
            const fresh = pool.filter((c) => !owned[c.id]);
            const bag = (fresh.length && U.randInt(0, 9) < 6) ? fresh : pool;
            return bag[U.randInt(0, bag.length - 1)];
        };
        const odds = rewardOdds(good);
        for (let i = 0; i < 3; i++) {
            const rolled = U.weightedPick(odds.rarities, odds.weights);
            const gated = root.gateRarity ? root.gateRarity(rolled) : rolled;
            let slot = null;
            if (root.shardTierOf && root.shardTierOf(gated)) {
                /* 同一张卡的碎片不摆两堆：excludeIds 交给 pickRandomShard，它挑完会避开已上桌的卡 */
                const got = root.pickRandomShard ? root.pickRandomShard(gated, usedShardIds()) : null;
                slot = got ? { shardCard: got.card, tier: got.tier, count: got.count } : null;
            } else {
                slot = pickWhite();
            }
            if (!slot) continue;   /* 这一格没东西可落：整档满 3 本＝这一份不产，宁缺不硬凑 */
            picked.push(slot);
        }
        /* 普通战利品至少留一份蓝档或更高：三张全白就是白打一场，最后一格换蓝碎片堆。
           已有任意碎片即算达标；蓝档也全满时退而求其次找紫/橙，都满就照原样（这一份确实产不出） */
        if (!good && picked.length && !picked.some((p) => p.shardCard)) {
            const boost = ["blue", "purple", "orange"]
                .map((t) => (root.pickRandomShard ? root.pickRandomShard(t, usedShardIds()) : null))
                .find(Boolean);
            if (boost) picked[picked.length - 1] = { shardCard: boost.card, tier: boost.tier, count: boost.count };
        }
        return picked;
    }
    function offerCardReward(cb, opts) {
        cb = cb || function () {};
        opts = opts || {};
        if (!uiOpts.cardReward) { cb(); return; }
        const cards = pickRewardCards(opts.good);
        if (!cards.length) { cb(); return; }
        const tag = opts.tag || "🎁";
        /* 两档只差开头那一句：整句在这里拼一次，别在两个分支各抄一遍 */
        const lead = opts.good ? "石封的妖洞里香火凝成了上好的卡牌" : "三张卡牌引起了你的注意";
        $("#card-choice-sub").text(`${lead}，最多只拿一份（稀有度：${rewardOddsText(!!opts.good)}）。卡面上的彩色标签是流派，「已有 N/3」是你已拥有的张数（同卡最多部署 3 张）；💎 碎片是某一张卡自己的，也是那张卡脸切下来的一块：蓝 2 / 紫 5 / 橙 3 枚把脸拼齐就能在 🃏 卡牌管理合成它，别的卡的碎片替不了。普通战利品至少一份蓝档或更高。`);
        if (opts.good) $("#card-choice-title").text(`${tag} 妖洞秘藏：三选一`);
        else $("#card-choice-title").text("🎁 战利品：三选一");
        let done = false;
        const finish = (picked) => {
            if (done) return;
            done = true;
            $("#card-choice-modal").off("hidden.bs.modal.cc");
            hideModal("card-choice-modal");
            if (picked) {
                /* 蓝/紫/橙三档落的是某一张卡自己的碎片（2026-10-21）：结算只走 grantCardShards */
                if (picked.shardCard) {
                    root.grantCardShards(picked.shardCard.id, picked.count);
                } else {
                    root.ensureCardOwned(picked.id, 1, false);
                    GameLog.push(`${tag} 你挑选了卡牌奖励【${picked.name}】（${picked.rarityName}）`, "success");
                    root.GameFx.dirty("collection");
                }
                root.saveGame(true);
            } else {
                GameLog.push(`${tag} 你婉拒了这份卡牌奖励。`, "info");
            }
            cb();
        };
        const $slots = $("#card-choice-slots").empty();
        /* A4（P009）：下面两处模板各挂一枚 --i 内联变量（style="--i: 序号"）——那是 CSS 侧 .cc-card 发牌错峰的档位来源
           （延迟算式在 styles.css 的 cc-in 那条里）。用 forEach 的 i、不用 DOM 序号：这里 i 就是玩家看到的第几张。
           整块只在 offerCardReward 里 empty() 重建一次，三选一期间不会重播。 */
        cards.forEach((c, i) => {
            /* 角标即"查表"：这个弹窗是 static（关掉就等于放弃奖励），不能中途去开卡管，
               所以把决定所需的信息搬到卡面上——是不是新卡、拿到后还能不能再部署一张 */
            if (c.shardCard) {
                const shardCard = c.shardCard;
                const tier = c.tier || shardCard.rarity;
                const rname = (root.SHARD_RARITY_NAME && root.SHARD_RARITY_NAME[tier]) || shardCard.rarityName || tier;
                const cost = (root.SHARD_COST || {})[tier] || 0;
                const have = root.cardShardTotal ? root.cardShardTotal(shardCard.id) : 0;
                const ownedCount = root.getOwnedCount ? root.getOwnedCount(shardCard.id) : 0;
                const ownBadge = ownedCount === 0
                    ? '<span class="badge bg-primary">新卡</span>'
                    : `<span class="badge bg-warning text-dark">已有 ${ownedCount}/3</span>`;
                /* 徽标跟着实攒枚数走，够数才敢说「可合成」：卡管那颗合成钮（craftBtn）本来就这么判，
                   这里从前无条件挂「可合成」，等于在挑之前先许了一笔兑不了的诺 */
                const shardBadge = have >= cost
                    ? `<span class="badge bg-success">可合成 ${have}/${cost}</span>`
                    : `<span class="badge bg-secondary">攒集中 ${have}/${cost}</span>`;
                /* 这一枚会点亮哪几块：卡面切 cost 块，第 k 枚落在哪块由 spOrder 按卡 id 定序，
                   所以挑之前就能说出「拿到手亮第几块」，不再是「又一颗一模一样的晶石」 */
                const soonTxt = spPieces(shardCard, have, cost, c.count).next.map((x) => x + 1).join("、");
                /* 已经攒够时 next 是空表：那一句得换成「这一枚落进余量」，
                   不然卡面上挂着「点亮第  块」这种空读数。前半句「已攒够 N 枚」2026-10-22 削掉——
                   它和正文开头的「已有 N/N 枚」是同一个数，一张卡面上连着说三遍 */
                const soonNote = soonTxt ? `这一枚点亮第 ${soonTxt} 块` : "这一枚落进余量";
                $slots.append(`
                <div class="col-4"><div class="cc-card card rarity-${tier} p-2 mb-2" data-idx="${i}" style="--i:${i}"
                        title="这是【${U.escapeHtml(shardCard.name)}】自己的碎片：卡面切成 ${cost} 块，攒够 ${cost} 枚可合成它，别的卡的碎片替不了。已有 ${have}/${cost} 枚，${soonNote}">
                    <div class="card-emoji shard-card-face">${shardPuzzle(shardCard, tier, have, cost, "md", c.count)}</div>
                    <div class="card-name small fw-bold">${U.escapeHtml(shardCard.name)} 碎片 ×${c.count}</div>
                    <div class="mb-1"><span class="badge bg-dark">碎片</span> ${ownBadge} ${shardBadge}</div>
                    <div class="card-desc">已有 <strong>${have}</strong>/${cost} 枚，${soonNote}——攒够 ${cost} 枚就能在 🃏 卡牌管理里合成【${U.escapeHtml(shardCard.name)}】。</div>
                    <div class="text-end mt-1"><span class="badge bg-light text-dark">${rname}</span></div>
                </div></div>`);
                return;
            }
            const owned = root.getOwnedCount ? root.getOwnedCount(c.id) : 0;
            const deployed = root.getDeployedCount ? root.getDeployedCount(c.id) : 0;
            const ownBadge = owned === 0
                ? '<span class="badge bg-primary">新卡</span>'
                : (deployed >= Math.min(3, owned + 1)
                    ? `<span class="badge bg-secondary" title="已有 ${owned} 张，部署区已放满 3 张，再拿只会重复">已有 ${owned} · 已满</span>`
                    : `<span class="badge bg-warning text-dark">已有 ${owned}/3</span>`);
            $slots.append(`
                <div class="col-4"><div class="cc-card card rarity-${c.rarity} school-${cardSchool(c)} p-2 mb-2" data-idx="${i}" style="--i:${i}" title="${U.escapeHtml(c.desc)}">
                    <div class="card-emoji">${(root.CardArt && root.CardArt.face && root.CardArt.face(c)) || c.emoji}</div>
                    <div class="card-name small fw-bold">${U.escapeHtml(c.name)}</div>
                    <div class="mb-1">${schoolChip(cardSchool(c))} ${ownBadge}</div>
                    <div class="card-desc">${U.escapeHtml(c.desc)}</div>
                    <div class="text-end mt-1">
                        ${costMark(c)}
                        <span class="badge bg-light text-dark">${c.rarityName}</span>
                    </div>
                </div></div>`);
        });
        $slots.find(".cc-card").on("click", function () { finish(cards[Number($(this).data("idx"))]); });
        $("#card-choice-skip").off("click.cc").on("click.cc", () => finish(null));
        $("#card-choice-modal").one("hidden.bs.modal.cc", () => finish(null));
        showModal("card-choice-modal");
    }

    /* ---------- ⚔️ 等级风险确认：主线唯一的门不该焊死 ---------- */
    function askLevelChallenge(info) {
        const lv = Number(info.level) || 1;
        const atMax = Array.isArray(GAME.data.levels) && lv >= GAME.data.levels.length;
        const expNow = Math.max(0, Math.floor(Number(GAME.player.exp) || 0));
        const expLoss = atMax ? 0 : Math.floor(expNow * 0.1);
        const cost = [
            atMax ? "· 你已满级，战败不再扣经验（经验条钉在 20000，扣它等于白烧星辉）。"
                : `· 烧掉 ${expLoss} 点经验（当前 ${expNow} 的 10%）。`,
            "· 本章已探明的视野归零，得重走一遍山野。",
            "· 卡册里的非永久卡随机滑落 1 张（卡册满 6 张才会丢），被击败你的那只当场捡走——它头顶挂 🎴，打倒它就原样讨回。",
            "· 血蓝不会白给回满：同伴只从部署卡组翻至多 2 张续航卡按卡面救治，没带奶卡就更难受。"
        ];
        const king = /_king$/.test(String(info.id || ""));
        const stake = king
            ? (info.exiled
                ? "他是弃国追到这条道上来的王：败他一场才有那句「宽恕还是斩杀」，那一枚信物也只在这一刻交付。"
                : "它是这一界之主：败它一场才有那句「宽恕还是斩杀」——信物与下一张路引都在那一刻交付。")
            : "它是王座结界的守卫——这一章在册的领袖全部陨落，王座才解得开。";
        $("#challenge-title").text(`${info.crown || "⚔️"} 要硬打【${info.name}】吗？`);
        $("#challenge-body").html(
            `<div class="mb-2">他的分量在 <strong>Lv.${info.need}</strong> 上下，你现在 <strong>Lv.${lv}</strong>——还差 <strong>${info.gap}</strong> 级。`
            + `他不拦你的路：这一战打不打、几时打，全由你定；真要动手，得你自己点头。</div>`
            + `<div class="text-muted mb-1">战败会失去：</div>`
            + `<div class="mb-2">${cost.join("<br>")}</div>`
            + `<div class="small">打赢可得 ${info.exp} 点经验。${stake}</div>`
        );
        showModal("modal-challenge");
    }

    /* ✊ 猜拳弹窗：谁邀的、赌什么，全部由调用方递进来（battle.js 那一节管个别敌人，
       gamemap 那一节管 🐢 渚龟），这里只负责摆出来，并把三枚按钮接回同一个 resolveGamble。
       刻意不给「关掉」的出口：static 背景＋禁键盘，关掉按钮＝把玩家卡在开战链上 */
    function askGamble(req) {
        $("#gamble-title").text(req.title || "✊ 先来一手？");
        $("#gamble-ask").text(req.ask || "");
        $("#gamble-stake").text(req.stake || "");
        showModal("modal-gamble");
    }
    /* 三局两胜的中间那一手也走 askGamble（battle.js 递进来的 req 已经带着比分），
       收盘由 battle.js 在整场结束时喊这一个：按钮不再自己 hide，免得同一拍里 hide→show 打架 */
    function closeGamble() { hideModal("modal-gamble"); }

    /* ---------- ✂️ 砍砸弹窗：一次性道具，用不用由玩家当场点头 ----------
       与 ✊ 那副的分别写在 markup 里：这一只关得掉（关＝先不锯），不作答是合法答案。
       真把弹窗挂起来了才回 true——挂不起来就得让 gamemap 收回 pending，不许留一手哑账 */
    function askCarve(info) {
        const el = document.getElementById("modal-carve");
        if (!el) return false;
        $("#carve-title").text(info.title || "✂️ 锯倒这一棵？");
        $("#carve-body").text(info.body || "");
        /* 🧩 刻文认得兽话：这一行只有"本界听过那一只开口"才填得满；没听过连位置都不占（空 div 会顶出一段空白） */
        const echo = $("#carve-echo");
        echo.text(info.echo || "");
        if (info.echo) echo.removeClass("d-none"); else echo.addClass("d-none");
        /* 账句由表说话：猴羊是一次性道具（用出去就留在这界），猪界那把锯挂在 once:false 上——
           锯不烧账，倒下的木头才记账。缺 cost 时回落一次性那句，不许弹出一张空白账 */
        $("#carve-cost").text(info.cost || ("这件工具只能用一次：" + (info.tool || "") + "用出去，它就留在这界了。"));
        $("#carve-yes").text(info.yes || "✂️ 锯");
        showModal("modal-carve");
        return true;
    }

    /* ---------- 📊 生涯统计 ---------- */
    function statsRowsHtml() {
        const s = GAME.stats || {};
        const prog = root.codexProgress ? root.codexProgress() : { owned: 0, total: 0, rate: 0 };
        const n = (v) => (Number(v) || 0).toLocaleString();
        const row = (label, val) => `<div class="d-flex justify-content-between border-bottom py-1"><span class="text-muted">${label}</span><span class="fw-bold">${val}</span></div>`;
        return [
            row("⚔️ 战斗胜利", n(s.wins) + " 场"),
            row("🩸 战斗失败", n(s.losses) + " 场"),
            row("🏃 成功脱身", n(s.escapes) + " 场"),
            row("💀 斩妖数", n(s.kills) + " 只"),
            row("🗡️ 累计输出", n(s.dmgDealt)),
            row("🛡️ 累计承受", n(s.dmgTaken)),
            row("💥 暴击次数", n(s.crits)),
            row("🌀 闪避次数", n(s.dodges)),
            row("🈹 封牌加成", `${n(GAME.player && GAME.player.sealAtk)}/${n(root.SEAL_ATK_CAP || 10)}`),
            row("📚 卡牌收集", `${n(prog.owned)}/${n(prog.total)}（${Math.round(prog.rate * 100)}%）`),
            row("🏅 收集奖励", `${n(s.codexRewards)}/5 档`)
        ].join("");
    }
    function renderStats() {
        const ng = root.GameSave ? root.GameSave.readNg() : 0;
        const endN = root.GameSave ? root.GameSave.seenEndingCount() : 0;
        $("#stats-body").html(statsRowsHtml() + (ng > 0 || endN > 0
            ? `<div class="small text-muted mt-2">🌙 已通关 ${ng} 次、见过 ${endN}/3 种结局：新开局将携带传承奖励（次数给属性与按当前等级折算的随机碎片，每种结局各给一份独有的余泽）。</div>`
            : ""));
    }

    /* ---------- 🎇 结局结算画面（替代旧的 alert + 刷新） ---------- */
    function showEnding(endingId) {
        /* 【修复】结局 C（被龙王击败）是战败不是通关：不 bumpNg，否则「失败=通关次数+1」
           且可在同周目反复触发刷传承 */
        const countsAsClear = endingId !== "ending_c";
        const ng = (root.GameSave && countsAsClear) ? root.GameSave.bumpNg() : (root.GameSave ? root.GameSave.readNg() : 0);
        const endingInfo = ENDINGS.find((e) => e.id === endingId);
        $("#ending-title").text((endingInfo && endingInfo.title) || "🎇 通关结算");
        const collected = (root.GameSave && root.GameSave.seenEndingCount) ? root.GameSave.seenEndingCount() : 1;
        /* 那句「第 N 次通关」必须跟着 countsAsClear 走：ending_c 不 bumpNg，可从前这句无条件说，
           于是败给龙王的玩家看到的是上一通的数。结局那一项两边都照记（上面 markEnding 已经落盘），
           只是不把它包装成"通关" */
        $("#ending-body").html(
            `<div class="mb-3">` + (countsAsClear
                ? `旅途到此告一段落。这是你第 <strong>${ng}</strong> 次通关，已收集结局 <strong>${collected}/3</strong>。`
                : `旅途到此告一段落。这一局在龙王座下倒下，通关次数没涨（仍是 <strong>${ng}</strong> 次），已收集结局 <strong>${collected}/3</strong>。`) + `</div>` +
            statsRowsHtml() +
            `<div class="small text-muted mt-3">剧情与结局可在「📖 章节」中回顾。再开一局会清空进度，但结局收集、已读剧情与 🌙 传承都会留下：通关次数发属性与按当前等级折算的随机碎片，这一种结局也会另发一份它独有的余泽。也可以留在本章继续扫清余妖。</div>`
        );
        $("#ending-explore").off("click.end").on("click.end", () => { hideModal("modal-ending"); });
        /* 「🔁 再开一局」是全项目最后一颗系统灰盒弹窗（浏览器原生那副 yes/no）的宿主：确认口径并回统一那套（armDestructive，
           5 秒内连点两次），main.js 的 resetGame 只剩「清本槽 + 刷新」这两件事。
           这一颗没有「根本不进入 armed」的例外可依：本槽的卡组、等级、章节都是真进度，清空永远有代价
           （不像 🗑️ 清空部署区——空着无代价，🤖 按共鸣配卡——空着直接重排）。
           动作本身是 location.reload()，mouseleave 那套「移开＝反悔」帮不上忙：手指没有移开这一步，
           页面也马上就换掉了，所以 armed 那句必须自己把后果说全——清什么、刷不刷新、什么留下。
           名字与框文不许自相矛盾：按钮写着「继承传承」，警告里就得承认传承确实留下（结局种类、已读剧情、
           🌙 传承都不在本槽键里，见 save.js 的 clearSlot），玩家若以为按下去连结局都没了就不敢按。 */
        const restartLabel = "🔁 再开一局（继承传承）";
        $("#ending-restart").off("click.end mouseleave.end")
            .attr("data-armed", "0").text(restartLabel) /* 面板每次重建都从干净名字开始：⚠️ 不许跨弹窗挂着 */
            .on("click.end", function () {
                armDestructive($(this), "⚠️ 🔁 再点一次：清空本局进度并刷新整页（结局与 🌙 传承留下）", restartLabel, () => {
                    hideModal("modal-ending");
                    root.resetGame();
                });
            })
            .on("mouseleave.end", function () { disarmDestructive($(this), restartLabel); });
        showModal("modal-ending");
    }

    root.GameUI = {
        initUi, refreshPlayerUI, renderHand, refreshEnemyUI, updateDeckPreview, updateBattleButtons,
        renderCollection, poolList, renderDeployed, smartDeployDeck, undoDeploy, renderEnemyList, openEnemyCodex, setCodexBook, setCodexView, showLevelsTable, renderChapters, renderBacklog,
        openHelp, filterHelp, renderHelpLedger, helpGaps, helpSignalSpec, showModal, hideModal, closeGamble, offerCardReward, askLevelChallenge, askGamble, askCarve, showEnding, renderStats,
        cardSchool, schoolChip, costMark, enemySchoolHint, enemyCastState, pickRewardCards,
        syncFsPanelsBtn, syncCallout
    };
})(typeof window !== "undefined" ? window.jQuery : null);
