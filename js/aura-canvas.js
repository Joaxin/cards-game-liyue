/* =========================================================
 * aura-canvas.js — 持续状态光环（charm/stun/burn/poison/invincible）的
 *                  Canvas 余烬/粒子增强层（零素材零依赖）
 *
 * 与 fx-canvas.js 同套引擎（active[] 粒子 + draw() 形状 + rAF 循环），
 * 但这是一个独立的、轻盈的「持续发射层」：不做一次性爆点，而是为某个
 * anchor（战斗角色卡 DOM 元素，或地图实体的屏幕坐标）长期挂一个慢速循环
 * 发射器，在其 SVG 光环（AURA_SVG）旁边持续吐余烬，让状态「活着」。
 * 地图实体无 DOM，故另开坐标锚路径 auraEmbersAt(key,x,y,kind,colorOpt)：
 * key 由调用方按实体稳定 id 持有、每帧刷新屏幕坐标，发射器就地更新不重建。
 *
 * 设计约定（与项目其它层一致）：
 *   - 自己拥有一块全屏 <canvas> 覆盖层（pointer-events:none，z-index:1048，
 *     低于 fx-canvas 的 1049；两者都在弹窗 1055 之下，弹窗打开时会被一起压暗）。
 *   - 每个发射器节流：每若干帧只 emit 1 颗，保持廉价、不空转成粒子风暴。
 *   - node 环境（无 document / 无 createElement / 无 2d context）全链路静默
 *     no-op，但会把每次发射尝试记进 root.GameFx._auraEmits（含 kind/x/y），
 *     供测试断言已触发；公开函数绝不抛。
 *   - 战斗倍速：粒子寿命与速度按 GAME.battleSpeed 缩放（同 fx-canvas）。
 *
 * 5 种余烬配色与 ui.js 的 AURA_SVG 对齐：
 *   charm 粉 #ff5d8f / stun 黄 #ffd43b / burn 橙红 #ff7a1a+#ffd43b /
 *   poison 绿 #65a30d 一带 / invincible 金 #fbbf24。
 * ========================================================= */
(function (root) {
    "use strict";
    root.GameFx = root.GameFx || {};

    /* 5 种持续光环各自一套余烬配方。颜色从 ui.js AURA_SVG 取系，绝不另起炉灶。
     * shape：ember(橙红火星) / heart(粉心) / spark(黄/金火花) / bubble(绿泡)。
     * dir：up(上升) / radial(四散) / static(环周静态微动，仅 invincible 用)。
     * emitMs：该发射器的发射节流间隔（毫秒），越大越廉价。 */
    const AURA_EMBER = {
        burn:       { shape: "ember",  colors: ["#ffd43b", "#ff7a1a", "#ff3d00"], size: 1.3, dir: "up",     life: 900, emitMs: 110 },
        charm:      { shape: "heart",  colors: ["#ff5d8f", "#fb7185", "#f472b6"], size: 1.4, dir: "up",     life: 1100, emitMs: 150 },
        stun:       { shape: "spark",  colors: ["#ffd43b", "#fbbf24", "#fde047"], size: 1.2, dir: "radial", life: 700, emitMs: 120 },
        poison:     { shape: "bubble", colors: ["#a3e635", "#65a30d", "#4d7c0f"], size: 1.2, dir: "up",     life: 1000, emitMs: 140 },
        invincible: { shape: "spark",  colors: ["#fde68a", "#fbbf24", "#f59e0b"], size: 1.3, dir: "static", life: 900, emitMs: 160, ring: true },
        /* ember：地图「阶位存在感辉光」用的通用火星。加进 KINDS 让它成为合法 kind；
           颜色由调用方按 tier 环色覆盖（见 auraEmbersAt）。
           life 从 1000 压到 260（2026-10-19）：按本模块自己那式逐帧积分（见 tick 里 vy*0.96+0.08，
           注意 f=dt/16 是**每帧**不是每秒），一颗火星原本一生能上飘 428~982px，而地图上一张脸只有
           22~56px——那已经不是"贴在脸上的辉光"，是脱离实体飞出屏幕的烟花（作者当日报的那一发）。
           配上初速 3~7，实测一生 29~79px，两三步之内散尽。 */
        ember:      { shape: "ember",  colors: ["#cbd5e1", "#94a3b8", "#e2e8f0"], size: 1.1, dir: "up",     life: 260, emitMs: 170 }
    };
    const KINDS = Object.keys(AURA_EMBER);

    const active = [];                 // 活跃粒子（余烬）
    const emitters = new Map();        // el -> Map<kind, {kind, lastEmit}>（战斗角色卡：DOM 锚）
    const emittersAt = new Map();      // key(str) -> Map<kind, {kind, lastEmit, x, y, color}>（地图实体：坐标锚，每帧刷新坐标）
    let canvas = null, ctx = null, rafId = 0;

    /* 测试可读记录：每次发射尝试都 push 一条（即使无画布，no-op 也记录）。 */
    if (!Array.isArray(root.GameFx._auraEmits)) root.GameFx._auraEmits = [];
    root.GameFx._auraCount = 0;        // 当前活跃发射器数量（auraStopAll 后归零）

    function spdFactor() {
        const s = root.GAME && root.GAME.battleSpeed;
        if (s === 2) return 0.55;
        if (s === 0.5) return 1.6;
        return 1;
    }
    function ensure() {
        if (canvas) return canvas;
        const doc = root.document;
        if (!doc || typeof doc.createElement !== "function") return null;   /* node 测试 / 无 DOM：不建不画 */
        try {
            canvas = doc.createElement("canvas");
            canvas.id = "fx-aura-canvas";
            canvas.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:1048;";
            (doc.body || doc.documentElement).appendChild(canvas);
            ctx = canvas.getContext("2d");
            if (!ctx) { canvas = null; return null; }
            resize();
            if (root.addEventListener) root.addEventListener("resize", resize);
            return canvas;
        } catch (e) { canvas = null; ctx = null; return null; }
    }
    /* ---------- 预渲染光晕精灵（替掉逐颗 shadowBlur） ----------
     * shadowBlur 每颗粒子都要「画进离屏 → 高斯模糊 → 合成回来」，半径最大 ~18px、上限 600 颗时
     * 这是每帧主线程的最大单项。精灵按颜色只烤一次（径向 alpha 遮罩把方块雕成软圆，
     * 任意 CSS 色都能吃，不必解析十六进制），之后每颗只走一次 drawImage。
     * 烤制失败（node 测试桩里没有 createRadialGradient）→ 缓存 null、光晕静默不画、粒子本体照旧：
     * 与全模块「无 DOM / 无 2d 上下文一律 no-op，绝不抛」的纪律同一条（本文件与 fx-canvas.js
     * 各持一份引擎副本是既有决定，见文件头，不抽公共文件）。 */
    const GLOW_R = 24, GLOW_K = 10, GLOW_ALPHA = 0.55, GLOW_CACHE_MAX = 96;
    const glowCache = new Map();
    let glowDpr = 1;
    function glowSprite(color) {
        if (glowCache.has(color)) return glowCache.get(color);
        let sprite = null;
        try {
            const doc = root.document;
            if (!doc || typeof doc.createElement !== "function") throw new Error("no dom");
            const px = Math.max(4, Math.ceil(GLOW_R * (glowDpr || 1)));   /* 半幅，设备像素 */
            const c = doc.createElement("canvas");
            c.width = c.height = px * 2;
            const g = c.getContext("2d");
            if (!g || typeof g.createRadialGradient !== "function") throw new Error("no 2d");
            g.fillStyle = color;
            g.fillRect(0, 0, px * 2, px * 2);
            g.globalCompositeOperation = "destination-in";
            const grad = g.createRadialGradient(px, px, 0, px, px, px);
            grad.addColorStop(0, "rgba(0,0,0,1)");
            grad.addColorStop(0.45, "rgba(0,0,0,0.5)");
            grad.addColorStop(1, "rgba(0,0,0,0)");
            g.fillStyle = grad;
            g.fillRect(0, 0, px * 2, px * 2);
            sprite = c;
        } catch (e) { sprite = null; }
        if (glowCache.size >= GLOW_CACHE_MAX) glowCache.clear();
        glowCache.set(color, sprite);
        return sprite;
    }
    function drawGlow(p, radius) {
        const s = glowSprite(p.color);
        if (!s || !radius || typeof ctx.drawImage !== "function") return;
        const a = ctx.globalAlpha;
        ctx.globalAlpha = a * GLOW_ALPHA;
        ctx.drawImage(s, p.x - radius, p.y - radius, radius * 2, radius * 2);
        ctx.globalAlpha = a;
    }
    function resize() {
        if (!canvas || !ctx) return;
        const dpr = Math.min(2, root.devicePixelRatio || 1);   /* 与 js/map/gamemap.js:2757 同一钳制：像素面积按 dpr 平方涨，手机 3~4 不封上限就是掉帧主因 */
        const w = root.innerWidth || 800, h = root.innerHeight || 600;
        canvas.width = Math.max(1, Math.floor(w * dpr));
        canvas.height = Math.max(1, Math.floor(h * dpr));
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        glowDpr = dpr;                 /* 精灵分辨率跟着 dpr 走 */
        glowCache.clear();             /* dpr 变了，旧精灵全部作废重烤 */
    }

    function rnd(a, b) { return a + Math.random() * (b - a); }
    function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }

    /* anchor 的当前屏幕坐标（取中心）。无 getBoundingClientRect 时回退到 (0,0)。 */
    function anchorXY(el) {
        if (el && typeof el.getBoundingClientRect === "function") {
            const r = el.getBoundingClientRect();
            return { x: r.left + (r.width || 0) / 2, y: r.top + (r.height || 0) / 2 };
        }
        return { x: 0, y: 0 };
    }

    /* 核心发射：在 (x,y) 处按 kind 配方吐一颗余烬；colorOpt 非空时覆盖配方色
     * （地图阶位存在感辉光传 tier 环色进来，复用 ember 形状即可）。 */
    function emitAt(x, y, kind, colorOpt) {
        const cfg = AURA_EMBER[kind] || AURA_EMBER.ember;
        const k = spdFactor();
        const life = cfg.life * k;
        const color = colorOpt || pick(cfg.colors);
        const cw = 18;   // 水平散开幅度
        if (kind === "burn" || kind === "ember") {
            /* 地图那一份（ember）只许飘过一张脸的高度；战斗里的 burn 挂在角色卡上、四周是空的，
               留着原来那一段冲程。想把它也收进来之前先量：本行初速 × 配方 life 才是画面上的距离。 */
            const rise = kind === "ember" ? rnd(3, 7) : rnd(22, 46);
            active.push({ kind: "ember", x: x + rnd(-cw, cw), y: y, vx: rnd(-8, 8), vy: -rise,
                life: life, max: life, size: cfg.size * rnd(0.7, 1.3), color: color, rot: 0, vr: 0 });
        } else if (kind === "charm") {
            active.push({ kind: "heart", x: x + rnd(-cw, cw), y: y, vx: rnd(-6, 6), vy: -rnd(12, 22),
                life: life, max: life, size: cfg.size * rnd(0.7, 1.2), color: color, rot: 0, vr: rnd(-0.04, 0.04) });
        } else if (kind === "stun") {
            const a = rnd(0, Math.PI * 2), sp = rnd(22, 58);
            active.push({ kind: "spark", x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
                life: life, max: life, size: cfg.size, color: color, rot: a, vr: 0 });
        } else if (kind === "poison") {
            active.push({ kind: "bubble", x: x + rnd(-cw, cw), y: y, vx: rnd(-4, 4), vy: -rnd(14, 28),
                life: life, max: life, size: cfg.size * rnd(0.8, 1.3), color: color, rot: 0, vr: 0 });
        } else if (kind === "invincible") {
            /* 金色微光环：环周静态微动的星点 + 偶尔一枚自扩张微环 */
            const a = rnd(0, Math.PI * 2), rr = rnd(24, 48), sp = rnd(5, 14);
            active.push({ kind: "spark", x: x + Math.cos(a) * rr, y: y + Math.sin(a) * rr,
                vx: Math.cos(a) * sp * 0.4, vy: Math.sin(a) * sp * 0.4,
                life: life, max: life, size: cfg.size, color: color, rot: a, vr: 0 });
            if (cfg.ring && Math.random() < 0.18) {
                active.push({ kind: "ring", x: x, y: y, life: life, max: life, size: cfg.size * 0.8, color: (cfg.colors[1] || cfg.colors[0]) });
            }
        }
        if (active.length > 600) active.splice(0, active.length - 600);   /* 极端情况别让粒子无限堆积 */
    }
    /* DOM 路径：从 anchor 元素取屏幕中心坐标后委托给 emitAt。 */
    function emitOne(el, kind) {
        const { x, y } = anchorXY(el);
        emitAt(x, y, kind, null);
    }

    function draw(p) {
        const t = Math.max(0, p.life / p.max);
        ctx.save();
        ctx.globalAlpha = Math.min(1, t * 1.3);
        drawGlow(p, (p.glowK || GLOW_K) * p.size);   /* 必须在任何 translate/rotate/scale 之前：光晕按 p.x/p.y 定位 */
        ctx.strokeStyle = p.color;
        ctx.fillStyle = p.color;
        ctx.lineCap = "round";
        if (p.kind === "ember") {                 /* 橙红火星：实心小圆 + 辉光 */
            const r = 2.4 * p.size * (0.5 + t);
            ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
        } else if (p.kind === "bubble") {         /* 绿泡：空心描边小圆 */
            const r = 3 * p.size * (0.6 + t);
            ctx.lineWidth = 1.6 * p.size;
            ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
        } else if (p.kind === "spark") {          /* 火花：短线 */
            const len = 8 * p.size * (0.5 + t);
            const nx = Math.cos(p.rot), ny = Math.sin(p.rot);
            ctx.lineWidth = 2 * p.size;
            ctx.beginPath(); ctx.moveTo(p.x - nx * len, p.y - ny * len); ctx.lineTo(p.x + nx * len, p.y + ny * len); ctx.stroke();
        } else if (p.kind === "heart") {          /* 粉心：复用 fx-canvas 心形 */
            const s = 1.4 * p.size * (0.5 + t);
            ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(s, s);
            ctx.beginPath();
            ctx.moveTo(0, 0.35);
            ctx.bezierCurveTo(-1.3, -0.7, -0.55, -1.5, 0, -0.85);
            ctx.bezierCurveTo(0.55, -1.5, 1.3, -0.7, 0, 0.35);
            ctx.closePath(); ctx.fill();
        } else if (p.kind === "ring") {           /* 金色微环：自扩张 */
            const rr = (1 - t) * 46 * p.size + 6;
            ctx.lineWidth = 2.4 * p.size;
            ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.restore();
    }

    let last = 0;
    function tick(ts) {
        const dt = last ? Math.min(50, ts - last) : 16; last = ts;
        if (!ctx) { rafId = 0; last = 0; return; }
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        /* 先遍历发射器：按节流吐余烬；anchor 掉出 DOM 则整组拆除，防泄漏。
           组键可能是元素（旧调用）或 ui: 稳定键（auraSyncActors），取组内最新 el 引用 */
        emitters.forEach(function (inner, key) {
            const first = inner.values().next().value;
            const el = first && first.el;
            if (!el || !el.parentNode) { emitters.delete(key); syncCount(); return; }
            inner.forEach(function (st) {
                if (ts - (st.lastEmit || 0) >= (AURA_EMBER[st.kind] || {}).emitMs) {
                    st.lastEmit = ts;
                    emitOne(st.el || el, st.kind);
                }
            });
        });
        /* 坐标锚发射器（地图实体）：用各自每帧刷新的 x/y/color 吐余烬；
           key 由调用方按实体稳定 id 持有，不会因相机移动而重建，杜绝泄漏 */
        emittersAt.forEach(function (inner, key) {
            inner.forEach(function (st) {
                if (ts - (st.lastEmit || 0) >= (AURA_EMBER[st.kind] || AURA_EMBER.ember).emitMs) {
                    st.lastEmit = ts;
                    emitAt(st.x, st.y, st.kind, st.color);
                }
            });
        });

        /* 再推进粒子：上飘 + 轻微重力衰减 / 四散衰减 */
        for (let i = active.length - 1; i >= 0; i--) {
            const p = active[i];
            p.life -= dt;
            if (p.life <= 0) { active.splice(i, 1); continue; }
            const f = dt / 16;
            p.x += p.vx * f; p.y += p.vy * f;
            p.vx *= 0.96; p.vy = p.vy * 0.96 + 0.08 * f;   /* 冲程按 0.96 衰减，这道重力只把它压到约 -2px/帧的匀速上飘——它并不会真落下来，所以"一颗飘多远"完全由配方里的 life 说了算，改距离请改 life */
            p.rot += p.vr * f;
            draw(p);
        }

        /* 还有发射器或粒子就继续，否则停循环（不空转） */
        if (emitters.size > 0 || active.length > 0) {
            rafId = (root.requestAnimationFrame || setTimeout)(tick, 16);
        } else { rafId = 0; last = 0; }
    }
    function startLoop() {
        if (rafId) return;
        if (!canvas || !ctx) return;               /* 无画布（node）绝不启动循环 */
        last = 0;
        rafId = (root.requestAnimationFrame || function (fn) { return setTimeout(function () { fn(performanceNow()); }, 16); })(tick);
    }
    function performanceNow() { return root.performance && root.performance.now ? root.performance.now() : Date.now(); }

    function syncCount() { let n = 0; emitters.forEach(function (m) { n += m.size; }); emittersAt.forEach(function (m) { n += m.size; }); root.GameFx._auraCount = n; }

    /* 对外入口 1：给某个 anchor（角色卡元素）挂一个持续余烬发射器（按 kind）。
     * 同一角色可同时挂多种光环（charm+burn…），各自独立节流发射。
     * 无 document / 无画布时：仍记录一条发射尝试到 _auraEmits（供测试断言），
     * 但只登记发射器、不启动循环、绝不抛。 */
    root.GameFx.auraEmbers = function (anchorEl, kind) {
        if (KINDS.indexOf(kind) < 0) return;       /* 未知 kind：静默 no-op，不抛 */
        const { x, y } = anchorXY(anchorEl);
        root.GameFx._auraEmits.push({ kind: kind, x: x, y: y });
        let inner = emitters.get(anchorEl);
        if (!inner) { inner = new Map(); emitters.set(anchorEl, inner); }
        let st = inner.get(kind);
        if (!st) { st = { kind: kind, lastEmit: 0 }; inner.set(kind, st); syncCount(); }
        st.el = anchorEl;
        const canvas = ensure();
        if (!canvas || !ctx) return;               /* node / 无 DOM：上面那条记录就是全部产出 */
        startLoop();
    };

    /* 对外入口 1b：按「角色稳定键」对账 DOM 锚发射器（ui.js 每次刷新调用）。
     * 敌人卡每次刷新都会重建 DOM；若按元素键控，lastEmit 会随元素一起归零，整套余烬立刻重喷。
     * 这里把状态寄存在 key 上，只更新 el 引用；不在 keep 里的 ui: 组整组拆除。
     * entries: [{ key, el, kinds }]。只动 ui: 前缀，旧元素键与地图坐标锚都不受影响。 */
    root.GameFx.auraSyncActors = function (entries) {
        if (!Array.isArray(entries)) return;       /* 传错就当这一帧没报，绝不误清 */
        const keep = new Set();
        let changed = false, added = false;
        entries.forEach(function (entry) {
            if (!entry || typeof entry.key !== "string" || !entry.el || !Array.isArray(entry.kinds)) return;
            const mapKey = "ui:" + entry.key;
            const kinds = entry.kinds.filter(function (k) { return KINDS.indexOf(k) >= 0; });
            if (!kinds.length) return;
            keep.add(mapKey);
            let inner = emitters.get(mapKey);
            if (!inner) { inner = new Map(); emitters.set(mapKey, inner); changed = true; }
            kinds.forEach(function (kind) {
                let st = inner.get(kind);
                if (!st) {
                    st = { kind: kind, lastEmit: 0 };
                    inner.set(kind, st);
                    changed = true; added = true;
                    const p = anchorXY(entry.el);
                    root.GameFx._auraEmits.push({ key: mapKey, kind: kind, x: p.x, y: p.y });
                }
                st.el = entry.el;
            });
            inner.forEach(function (_st, kind) {
                if (kinds.indexOf(kind) < 0) { inner.delete(kind); changed = true; }
            });
        });
        emitters.forEach(function (_inner, key) {
            if (typeof key === "string" && key.indexOf("ui:") === 0 && !keep.has(key)) {
                emitters.delete(key); changed = true;
            }
        });
        if (!changed) return;
        syncCount();
        if (!added) return;
        const canvas = ensure();
        if (!canvas || !ctx) return;               /* node / 无 DOM：登记与记录就是全部产出 */
        startLoop();
    };

    /* 对外入口 2：取消某 anchor 的全部发射器（整组拆除）。 */
    root.GameFx.auraStop = function (anchorEl) {
        if (emitters.has(anchorEl)) { emitters.delete(anchorEl); syncCount(); }
    };

    /* 对外入口 2b：取消某个坐标锚（地图实体）的全部发射器。 */
    root.GameFx.auraStopAt = function (key) {
        if (emittersAt.has(key)) { emittersAt.delete(key); syncCount(); }
    };

    /* 对外入口 2c：地图层每帧报一次「这一帧真挂过的 key」，其余 map: 前缀的坐标锚就地拆除。
     * 发射器不会自己过期：实体被视口裁掉、被打死、被拾走、走进黑暗时，调用方根本不知道它消失了，
     * 于是那一串火星会永远在原地喷——地图上的「五颜六色的圈一直不散」就是这么来的。
     * 只清 "map:" 前缀：战斗侧走 DOM 锚那一套，有自己的重挂时机，不在这里替它做决定。 */
    function stopMapKeys(keep) {
        let changed = false;
        emittersAt.forEach(function (inner, key) {
            if (typeof key === "string" && key.indexOf("map:") === 0 && (!keep || !keep.has(key))) {
                emittersAt.delete(key); changed = true;
            }
        });
        if (changed) syncCount();
        return changed;
    }
    root.GameFx.auraSweepMap = function (keep) {
        if (!(keep instanceof Set)) return;      /* 传错了就当这一帧没扫，绝不抛，也绝不清空 */
        stopMapKeys(keep);
    };
    /* 地图整层收起：下一帧不会来了，map: 那一半全拆（战斗锚不受影响） */
    root.GameFx.auraStopMap = function () { stopMapKeys(null); };

    /* 对外入口 3：取消全部发射器（主代理在 UI 重渲染前调用，防泄漏）。
     * 同时清掉 DOM 锚与坐标锚两套，避免地图实体残留。 */
    root.GameFx.auraStopAll = function () {
        emitters.clear();
        emittersAt.clear();
        syncCount();
    };

    /* 对外入口 4：给某个坐标锚（地图实体，无 DOM）挂一个持续余烬发射器。
     * key 必须是稳定字符串（如 "map:" + 实体 id），保证同一实体每帧刷新坐标而不重建发射器。
     * x,y 为该实体当前屏幕坐标（相机移动时每帧传入新值，发射器就地更新，不新建）。
     * kind 默认 "ember"；colorOpt 非空时覆盖配方色（地图阶位辉光用它传 tier 环色）。
     * 仅在新注册时记一条 _auraEmits（防每帧 push 导致数组无限增长）；无 document / 无画布时
     * 仍记录该条、不启动循环、绝不抛。 */
    root.GameFx.auraEmbersAt = function (key, x, y, kind, colorOpt) {
        if (typeof key !== "string") return;
        const k = (KINDS.indexOf(kind) >= 0) ? kind : "ember";
        let inner = emittersAt.get(key);
        const isNew = !inner;
        if (isNew) { inner = new Map(); emittersAt.set(key, inner); }
        if (!inner.has(k)) {
            inner.set(k, { kind: k, lastEmit: 0, x: x, y: y, color: colorOpt || null });
            root.GameFx._auraEmits.push({ key: key, kind: k, x: x, y: y, color: colorOpt || null });
            syncCount();
        } else {
            const st = inner.get(k);
            st.x = x; st.y = y;
            if (colorOpt) st.color = colorOpt;   /* 颜色变化时同步覆盖 */
        }
        const canvas = ensure();
        if (!canvas || !ctx) return;   /* node / 无 DOM：上面那条记录就是全部产出 */
        startLoop();
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
