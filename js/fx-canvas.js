/* =========================================================
 * fx-canvas.js — 卡牌出牌 / 状态 / 特殊事件 + 死亡碎裂 + 全屏闪屏 的 Canvas 矢量层（零素材零依赖）
 *
 * 三路爆发共用同一引擎（active[] 粒子 + draw() 形状 + rAF 循环），另加两个收尾动画：
 *  (1) 出牌：按「牌型 × 稀有度」分档（见 CARD_FX / TIER），ui.js 收 card_* 名时调 cardBurst。
 *  (2) 状态：FX_STATUS 那 29 条状态特效（fire 升腾 / buff 上飘 / debuff 下坠 / 护盾自扩张环），调 statusBurst(name, x, y)。
 *  (3) 特殊战斗事件：FX_SPECIAL 那些事件名（heal/crit/summon…，death 走碎片除外），调 specialBurst(name, x, y)。
 *  (4) 死亡碎裂：原 DOM ".dying 克隆碎裂" 收进 Canvas —— shardBurst(x, y, colors, count) 喷一堆自旋三角碎片。
 *  (5) 全屏闪屏：原 crit 白闪的 DOM #fx-flash + CSS class 收进 Canvas —— flashScreen(color, ms) 半透明铺满视口渐隐。
 *
 * 设计约定（与项目其它层一致）：
 *   - 复用一个全屏 <canvas> 覆盖层（pointer-events:none，永远不挡操作）。
 *   - rAF 只在有活跃粒子或闪屏时跑，全空即停，不空转。
 *   - node 环境（无 document / 无 createElement / 无 2d context）全链路静默 no-op，
 *     但会把每次出牌记进 root.GameFx._cardBursts（含 type/rarity/x/y/n），闪屏记 _flashes、碎裂记 _shards，供测试断言。
 *   - 战斗倍速：粒子寿命与速度按 GAME.battleSpeed 缩放（2 倍更短更快、0.5 倍更慢更满）。
 * ========================================================= */
(function (root) {
    "use strict";
    root.GameFx = root.GameFx || {};

    /* 牌型 → 配色 / 形状。颜色从亮到浓，描边用首色做辉光。 */
    const CARD_FX = {
        attack:  { colors: ["#fff7e6", "#ffd27f", "#ff7a1a", "#ff3d00"], shape: "slash", angle: [-0.9, 0.9] },
        defense: { colors: ["#e8f1ff", "#7dd3fc", "#3b82f6", "#1d4ed8"], shape: "ring",  angle: [0, Math.PI * 2] },
        skill:   { colors: ["#f3e8ff", "#e9d5ff", "#a855f7", "#fbbf24"], shape: "star",  angle: [0, Math.PI * 2] },
        /* 兜底：未知牌型一律按 skill 处理，绝不因为名字陌生就静默不演 */
        _fallback: "skill"
    };
    /* 稀有度 → 规模参数。count 即粒子数，也是测试可读的放大刻度。 */
    const TIER = {
        white:  { count: 7,  size: 1.0, glow: 6,  life: 620, speed: 1.0 },
        blue:   { count: 11, size: 1.4, glow: 9,  life: 720, speed: 1.1 },
        purple: { count: 17, size: 1.9, glow: 13, life: 820, speed: 1.2 },
        orange: { count: 26, size: 2.6, glow: 19, life: 980, speed: 1.35 }
    };
    const RARITY_TO_KEY = { card_common: "white", card_fine: "blue", card_rare: "purple", card_epic: "orange" };
    function typeOf(name) {
        if (name === "card_attack") return "attack";
        if (name === "card_defense") return "defense";
        if (name === "card_skill") return "skill";
        return CARD_FX._fallback;
    }
    function rarityOf(name) { return RARITY_TO_KEY[name] || "white"; }

    /* 状态特效 → 形状 / 配色 / 数量 / 方向。复用卡牌那套引擎（active[] + draw() + rAF），
     * 只是每条状态自带视觉配方：fire 升腾、buff 上飘、debuff 下坠、护盾自扩张环。
     * shape：dot(圆点) / spark(短线) / heart(心) / flame(火苗) / ring(护盾环+外圈小亮点)。
     * dir：up(上升) / down(下坠) / radial(四散) / static(环内微动，仅 ring 用)。 */
    const STATUS_FX = {
        burn:        { shape: "flame", colors: ["#ffd43b", "#ff7a1a", "#ff3d00"], count: 13, size: 1.4, dir: "up", life: 760 },
        flameField:  { shape: "flame", colors: ["#ffd43b", "#ff7a1a", "#ff3d00"], count: 16, size: 1.4, dir: "up", life: 820 },
        poison:      { shape: "dot",   colors: ["#a3e635", "#65a30d", "#4d7c0f"], count: 10, size: 1.2, dir: "down" },
        bleed:       { shape: "dot",   colors: ["#f87171", "#dc2626", "#991b1b"], count: 8,  size: 1.2, dir: "down" },
        water:       { shape: "dot",   colors: ["#7dd3fc", "#38bdf8", "#0ea5e9"], count: 11, size: 1.2, dir: "down" },
        resDown:     { shape: "dot",   colors: ["#94a3b8", "#64748b", "#475569"], count: 7,  size: 1.1, dir: "down" },
        atkDown:     { shape: "dot",   colors: ["#fca5a5", "#ef4444", "#b91c1c"], count: 7,  size: 1.1, dir: "down" },
        defDown:     { shape: "dot",   colors: ["#fca5a5", "#ef4444", "#b91c1c"], count: 7,  size: 1.1, dir: "down" },
        critDown:    { shape: "dot",   colors: ["#fca5a5", "#ef4444", "#b91c1c"], count: 7,  size: 1.1, dir: "down" },
        dodgeDown:   { shape: "dot",   colors: ["#fca5a5", "#ef4444", "#b91c1c"], count: 7,  size: 1.1, dir: "down" },
        stun:        { shape: "spark", colors: ["#ffd43b", "#fbbf24", "#fde047"], count: 10, size: 1.2, dir: "radial" },
        fear:        { shape: "spark", colors: ["#c4b5fd", "#a78bfa", "#8b5cf6"], count: 8,  size: 1.2, dir: "radial" },
        charm:       { shape: "heart", colors: ["#ff5d8f", "#fb7185", "#f472b6"], count: 9,  size: 1.4, dir: "up" },
        shield:      { shape: "ring",  colors: ["#7dd3fc", "#3b82f6", "#1d4ed8"], spark: 6, size: 1.6 },
        regen:       { shape: "dot",   colors: ["#86efac", "#22c55e", "#16a34a"], count: 8,  size: 1.2, dir: "up" },
        mpRegen:     { shape: "dot",   colors: ["#93c5fd", "#3b82f6", "#2563eb"], count: 8,  size: 1.2, dir: "up" },
        atkUp:       { shape: "dot",   colors: ["#fdba74", "#fb923c", "#ea580c"], count: 6,  size: 1.3, dir: "up" },
        /* 同一件"攻击提升"的两种写法（百分比 / 固定值），画面必须一致，否则固定值那档等于没特效 */
        atkUpFlat:   { shape: "dot",   colors: ["#fdba74", "#fb923c", "#ea580c"], count: 6,  size: 1.3, dir: "up" },
        defUp:       { shape: "ring",  colors: ["#7dd3fc", "#3b82f6", "#1d4ed8"], spark: 6, size: 1.6 },
        critUp:      { shape: "spark", colors: ["#fde68a", "#fbbf24", "#f59e0b"], count: 7,  size: 1.2, dir: "up" },
        dodgeUp:     { shape: "dot",   colors: ["#a5f3fc", "#22d3ee", "#06b6d4"], count: 6,  size: 1.2, dir: "up" },
        mresUp:      { shape: "dot",   colors: ["#c4b5fd", "#a78bfa", "#8b5cf6"], count: 6,  size: 1.2, dir: "up" },
        reflect:     { shape: "ring",  colors: ["#a7f3d0", "#34d399", "#059669"], spark: 6, size: 1.6 },
        damageReduce:{ shape: "ring",  colors: ["#cbd5e1", "#94a3b8", "#64748b"], spark: 5, size: 1.5 },
        immune:      { shape: "ring",  colors: ["#fde68a", "#fbbf24", "#f59e0b"], spark: 6, size: 1.6 },
        invincible:  { shape: "ring",  colors: ["#fde68a", "#fbbf24", "#f59e0b"], spark: 7, size: 1.7 },
        mark:        { shape: "ring",  colors: ["#fca5a5", "#ef4444", "#b91c1c"], spark: 6, size: 1.5 },
        counter:     { shape: "ring",  colors: ["#fdba74", "#fb923c", "#ea580c"], spark: 6, size: 1.6 },
        doubleAttack:{ shape: "ring",  colors: ["#ddd6fe", "#a78bfa", "#7c3aed"], spark: 6, size: 1.6 }
    };
    /* 未知状态名兜底：绝不因名字陌生就静默不演，给一颗灰白爆点。 */
    const STATUS_FALLBACK = { shape: "dot", colors: ["#e2e8f0", "#94a3b8", "#64748b"], count: 6, size: 1.2, dir: "radial" };

    /* 特殊战斗事件特效 → 形状 / 配色 / 数量 / 方向。复用状态那套引擎（active[] + draw() + rAF），
     * 只是每条事件自带视觉配方：heal 上飘星光 / crit 四散锐利 / summon 扩张环 /
     * clone 青色小爆 / immuneBlock 灰环 / dodge 横向感 / shieldBreak 红心下坠。
     * death 不在这里：它的画面是 shardBurst 那一片碎片（同一颗点上再喷 14 颗紫点是重说一遍）。
     * 注意 FX_SPECIAL 里 crit 的 flash、death 的死亡碎裂、stun/fear 的 shake 等 DOM 动画仍由 ui.js 负责，
     * 这里只负责 Canvas 粒子爆发层。card_* 名不走这里（留给 cardBurst）。
     * shape：复用 draw() 现有分支 —— dot / spark / heart / flame / ring / star / slash（不新造分支）。
     * dir：up(上升) / down(下坠) / radial(四散) / static(环内微动，仅 ring 用)。 */
    const SPECIAL_FX = {
        heal:        { shape: "star",  colors: ["#86efac", "#22c55e", "#16a34a"], count: 10, size: 1.3, dir: "up",    life: 760 },
        crit:        { shape: "spark", colors: ["#fde68a", "#fbbf24", "#fffbe6"], count: 18, size: 1.2, dir: "radial", life: 520 },
        summon:      { shape: "ring",  colors: ["#c4b5fd", "#a78bfa", "#7c3aed"], spark: 8, size: 1.6 },
        clone:       { shape: "spark", colors: ["#67e8f9", "#22d3ee", "#06b6d4"], count: 10, size: 1.2, dir: "radial", life: 640 },
        immuneBlock: { shape: "ring",  colors: ["#cbd5e1", "#94a3b8", "#64748b"], spark: 6, size: 1.5 },
        dodge:       { shape: "spark", colors: ["#e2e8f0", "#cbd5e1", "#94a3b8"], count: 10, size: 1.1, dir: "radial", life: 600 },
        shieldBreak: { shape: "heart", colors: ["#f87171", "#ef4444", "#b91c1c"], count: 12, size: 1.4, dir: "down",   life: 740 },
        /* 挥击属于出招方（敌人自己），挨打属于承受方：两者不混用一条配方 */
        strike:      { shape: "slash", colors: ["#fed7aa", "#fb923c", "#f97316"], count: 5,  size: 1.5, dir: "radial", life: 500 },
        /* 这一刀落了但没伤：灰白短促，绝不能长得像真挨了一下 */
        blocked:     { shape: "spark", colors: ["#f1f5f9", "#cbd5e1", "#94a3b8"], count: 7,  size: 1.0, dir: "radial", life: 420 },
        /* 净化：一圈青白扩散 + 亮点上行，读作"摘掉"而不是"挨打"或"上新增益" */
        cleanse:     { shape: "ring",  colors: ["#a5f3fc", "#22d3ee", "#0891b2"], spark: 7, size: 1.5 }
    };
    /* 未知特殊事件名兜底：绝不因名字陌生就静默不演，给一颗灰白爆点。 */
    const SPECIAL_FALLBACK = { shape: "dot", colors: ["#e2e8f0", "#94a3b8", "#64748b"], count: 6, size: 1.2, dir: "radial" };

    const active = [];          // 活跃粒子
    let canvas = null, ctx = null, rafId = 0;
    const rec = () => (root.GameFx._cardBursts || (root.GameFx._cardBursts = []));

    /* 粒子物理统一按时间算：速度 px/s、重力 px/s²、自旋 rad/s。
       旧版速度写的是「每帧像素」，同一配方在 120Hz 上会走双倍距离；
       而 90–230/帧 相当于 5400–13800px/s——寿命还没过 10%，粒子就已经飞出屏外。 */
    const DRAG_PER_16MS = 0.92;
    const GRAVITY_PX_S2 = 420;
    const BURST_LIFT = 140;      /* 出牌爆发整体上飘的初速（px/s） */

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
            canvas.id = "fx-card-canvas";
            canvas.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:1049;";
            (doc.body || doc.documentElement).appendChild(canvas);
            ctx = canvas.getContext("2d");
            if (!ctx) { canvas = null; return null; }
            resize();
            if (root.addEventListener) root.addEventListener("resize", resize);
            return canvas;
        } catch (e) { canvas = null; ctx = null; return null; }
    }
    /* ---------- 预渲染光晕精灵（替掉逐颗 shadowBlur） ----------
     * shadowBlur 每颗粒子都要「画进离屏 → 高斯模糊 → 合成回来」，半径最大 ~41px、上限 500 颗时
     * 这是每帧主线程的最大单项。精灵按颜色只烤一次（径向 alpha 遮罩把方块雕成软圆，
     * 任意 CSS 色都能吃，不必解析十六进制），之后每颗只走一次 drawImage。
     * 烤制失败（node 测试桩里没有 createRadialGradient）→ 缓存 null、光晕静默不画、粒子本体照旧：
     * 与全模块「无 DOM / 无 2d 上下文一律 no-op，绝不抛」的纪律同一条。 */
    const GLOW_R = 24, GLOW_K = 12, GLOW_ALPHA = 0.55, GLOW_CACHE_MAX = 96;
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
        glowDpr = dpr;                 /* 新增：精灵分辨率跟着 dpr 走 */
        glowCache.clear();             /* 新增：dpr 变了，旧精灵全部作废重烤 */
    }

    function rnd(a, b) { return a + Math.random() * (b - a); }
    function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }

    /* 一次出牌 = 一组粒子。形状由牌型决定，规模由稀有度决定。 */
    function spawnBurst(cfg, tier, x, y) {
        const k = spdFactor();
        const life = tier.life * k;
        const sc = tier.size, col = cfg.colors;
        const ang = cfg.angle;
        const n = tier.count;
        for (let i = 0; i < n; i++) {
            const a = rnd(ang[0], ang[1]);
            /* 560–1400px/s、约 190ms 的速度衰减时间常数：整段行程落在 110–360px，
               不再是一帧穿屏。tier.speed 仍按稀有度拉开档次。 */
            const sp = rnd(560, 1400) * tier.speed * k;
            active.push({
                kind: cfg.shape,
                x: x, y: y,
                vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - (cfg.shape === "ring" ? 0 : BURST_LIFT),
                life: life, max: life,
                size: sc * rnd(0.7, 1.3),
                color: pick(col),
                rot: cfg.shape === "slash" ? a : rnd(0, Math.PI * 2), vr: rnd(-7.5, 7.5)
            });
        }
        if (cfg.shape === "ring") {            /* 护盾：一枚自扩张的环（原地不动，必须显式给零速度） */
            active.push({ kind: "ring", x: x, y: y, vx: 0, vy: 0, vr: 0, grav: 0, life: life * 1.1, max: life * 1.1, size: sc, color: col[2] });
        }
        if (active.length > 500) active.splice(0, active.length - 500);   /* 极端情况下别让粒子无限堆积 */
    }

    function draw(p) {
        const t = Math.max(0, p.life / p.max);
        ctx.save();
        ctx.globalAlpha = Math.min(1, t * 1.3);
        drawGlow(p, (p.glowK || GLOW_K) * p.size);   /* 必须在任何 translate/rotate/scale 之前：光晕按 p.x/p.y 定位 */
        ctx.strokeStyle = p.color;
        ctx.fillStyle = p.color;
        ctx.lineCap = "round";
        if (p.kind === "slash") {
            const len = 16 * p.size * (0.5 + t);
            const nx = Math.cos(p.rot), ny = Math.sin(p.rot);
            ctx.lineWidth = 2.4 * p.size;
            ctx.beginPath();
            ctx.moveTo(p.x - nx * len, p.y - ny * len);
            ctx.lineTo(p.x + nx * len, p.y + ny * len);
            ctx.stroke();
        } else if (p.kind === "star") {
            const r = 5 * p.size * (0.4 + t);
            ctx.translate(p.x, p.y); ctx.rotate(p.rot);
            ctx.beginPath();
            for (let s = 0; s < 4; s++) {
                const an = (s / 4) * Math.PI * 2;
                ctx.lineTo(Math.cos(an) * r, Math.sin(an) * r);
                ctx.lineTo(Math.cos(an + Math.PI / 4) * r * 0.4, Math.sin(an + Math.PI / 4) * r * 0.4);
            }
            ctx.closePath(); ctx.fill();
        } else if (p.kind === "ring") {
            const rr = (1 - t) * 54 * p.size + 8;
            ctx.lineWidth = 3 * p.size;
            ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, Math.PI * 2); ctx.stroke();
        } else if (p.kind === "dot") {
            const r = 5 * p.size * (0.4 + t);
            ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
        } else if (p.kind === "spark") {
            const len = 12 * p.size * (0.5 + t);
            const nx = Math.cos(p.rot), ny = Math.sin(p.rot);
            ctx.lineWidth = 2.2 * p.size;
            ctx.beginPath(); ctx.moveTo(p.x - nx * len, p.y - ny * len); ctx.lineTo(p.x + nx * len, p.y + ny * len); ctx.stroke();
        } else if (p.kind === "heart") {
            const s = 1.5 * p.size * (0.5 + t);
            ctx.translate(p.x, p.y); ctx.scale(s, s);
            ctx.beginPath();
            ctx.moveTo(0, 0.35);
            ctx.bezierCurveTo(-1.3, -0.7, -0.55, -1.5, 0, -0.85);
            ctx.bezierCurveTo(0.55, -1.5, 1.3, -0.7, 0, 0.35);
            ctx.closePath(); ctx.fill();
        } else if (p.kind === "flame") {
            const s = 1.5 * p.size * (0.55 + t * 0.8);
            ctx.translate(p.x, p.y); ctx.scale(s, s);
            ctx.beginPath();
            ctx.moveTo(0, -1.3);
            ctx.quadraticCurveTo(0.85, -0.25, 0.5, 0.85);
            ctx.quadraticCurveTo(0.25, 1.15, 0, 1.0);
            ctx.quadraticCurveTo(-0.25, 1.15, -0.5, 0.85);
            ctx.quadraticCurveTo(-0.85, -0.25, 0, -1.3);
            ctx.closePath(); ctx.fill();
        } else if (p.kind === "shard") {
            const s = p.size * (0.45 + t * 0.6);   /* 碎片寿命内由大变小 */
            ctx.translate(p.x, p.y); ctx.rotate(p.rot);
            ctx.beginPath();
            ctx.moveTo(0, -s);
            ctx.lineTo(s * 0.72, s * 0.62);
            ctx.lineTo(-s * 0.72, s * 0.62);
            ctx.closePath(); ctx.fill();
        }
        ctx.restore();
    }

    let last = 0;
    let flash = null;   // 全屏闪屏状态：{ color, start, ms }
    function flashActive() { return flash && performanceNow() - flash.start < flash.ms; }
    function drawFlash() {
        if (!flashActive()) { flash = null; return; }
        const t = 1 - (performanceNow() - flash.start) / flash.ms;   // 1 -> 0：起手最亮，渐隐
        ctx.save();
        ctx.globalAlpha = Math.max(0, t) * 0.5;
        ctx.fillStyle = flash.color;
        ctx.fillRect(0, 0, (root.innerWidth || 800), (root.innerHeight || 600));
        ctx.restore();
    }
    function tick(ts) {
        const dt = last ? Math.min(50, ts - last) : 16; last = ts;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const step = dt / 1000;                       /* 秒 */
        const drag = Math.pow(DRAG_PER_16MS, dt / 16); /* 与旧 60Hz 手感同一条衰减曲线 */
        for (let i = active.length - 1; i >= 0; i--) {
            const p = active[i];
            p.life -= dt;
            if (p.life <= 0) { active.splice(i, 1); continue; }
            p.x += p.vx * step; p.y += p.vy * step;
            const grav = p.grav === undefined ? 1 : p.grav;
            p.vx *= drag; p.vy = p.vy * drag + GRAVITY_PX_S2 * grav * step;  /* 轻微下坠 */
            p.rot += p.vr * step;
            draw(p);
        }
        drawFlash();
        if (active.length || flashActive()) rafId = (root.requestAnimationFrame || setTimeout)(tick, 16);
        else { rafId = 0; last = 0; }
    }
    function startLoop() {
        if (rafId) return;
        last = 0;
        rafId = (root.requestAnimationFrame || function (fn) { return setTimeout(function () { fn(performanceNow()); }, 16); })(tick);
    }
    function performanceNow() { return root.performance && root.performance.now ? root.performance.now() : Date.now(); }

    /* 对外入口：一条总线接进来。无 canvas 时只记录不绘制，绝不抛。 */
    root.GameFx.cardBurst = function (type, rarity, x, y) {
        const hasType = !!CARD_FX[type], hasRar = !!TIER[rarity];
        const cfg = hasType ? CARD_FX[type] : CARD_FX[CARD_FX._fallback];
        const tier = hasRar ? TIER[rarity] : TIER.white;
        rec().push({
            type: hasType ? type : CARD_FX._fallback,   /* 未知牌型回退到 skill，但记解析后的值，不记原始脏名 */
            rarity: hasRar ? rarity : "white",
            x: x || 0, y: y || 0, n: tier.count
        });
        const canvas = ensure();
        if (!canvas || !ctx) return;                 /* node / 无 DOM：上面那条记录就是全部产出 */
        spawnBurst(cfg, tier, x || 0, y || 0);
        startLoop();
    };
    /* 供 ui.js 把 card_* 名翻译成 (type, rarity) 后调用 */
    root.GameFx.cardBurstFromNames = function (typeName, rarityName, x, y) {
        root.GameFx.cardBurst(typeOf(typeName), rarityOf(rarityName), x, y);
    };

    /* 状态特效：一条状态名一次出画。ring 类（护盾/反射/无敌…）给一枚自扩张环 + 一圈向外小亮点；
     * 其余按 dir 决定上飘/下坠/四散。复用 active[] + draw() + rAF，与卡牌同一套引擎。 */
    function spawnStatus(cfg, x, y) {
        const k = spdFactor();
        const life = (cfg.life || 720) * k;
        const col = cfg.colors;
        const sc = cfg.size || 1.3;
        if (cfg.shape === "ring") {
            active.push({ kind: "ring", x: x, y: y, vx: 0, vy: 0, vr: 0, grav: 0, life: life, max: life, size: sc, color: col[2] || col[0] });
            const m = cfg.spark || 6;                       /* 环外圈的小亮点，让护盾"叮"一下有存在感 */
            for (let i = 0; i < m; i++) {
                const a = (i / m) * Math.PI * 2, sp = 300 * k;
                active.push({ kind: "dot", x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
                    life: life * 0.8, max: life, size: sc * 0.8, color: col[1] || col[0], rot: 0, vr: 0 });
            }
            return;
        }
        const dir = cfg.dir || "radial", n = cfg.count;
        for (let i = 0; i < n; i++) {
            let a, sp;
            /* 状态粒子按方向给定 px/s 初速：上飘约 45–100px、下坠约 100–155px、四散约 85–190px。
               上飘那档把重力压到 0.15，否则升到一半就被拽回来，读起来像喷泉而不是"增益在升"。 */
            let grav = 1;
            if (dir === "up") { a = rnd(-0.7, 0.7) - Math.PI / 2; sp = rnd(260, 560) * k; grav = 0.15; }
            else if (dir === "down") { a = Math.PI / 2 + rnd(-0.6, 0.6); sp = rnd(220, 480) * k; }
            else if (dir === "static") { a = rnd(0, Math.PI * 2); sp = rnd(100, 260) * k; }
            else { a = rnd(0, Math.PI * 2); sp = rnd(440, 960) * k; }
            active.push({
                kind: cfg.shape, x: x, y: y,
                vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, grav: grav,
                life: life * rnd(0.7, 1.15), max: life,
                size: sc * rnd(0.7, 1.3), color: pick(col),
                rot: rnd(0, Math.PI * 2), vr: rnd(-7.5, 7.5)
            });
        }
    }
    /* 对外入口：ui.js 的 onFx 在收到 FX_STATUS 名时调 GameFx.statusBurst(name, x, y)。
     * 无 canvas 时只记录不绘制，绝不抛；未知名落到 STATUS_FALLBACK，绝不静默不演。 */
    root.GameFx.statusBursts = root.GameFx.statusBursts || [];
    root.GameFx.STATUS_FX = STATUS_FX;        /* 单一数据源：ui.js 的 FX_STATUS 名必须都能在此找到配方 */
    root.GameFx.statusBurst = function (name, x, y) {
        const cfg = STATUS_FX[name] || STATUS_FALLBACK;
        const n = cfg.count || cfg.spark || 1;          /* ring 用 spark 小亮点数；其余用 count */
        root.GameFx.statusBursts.push({ name: name, x: x || 0, y: y || 0, n: n });
        const canvas = ensure();
        if (!canvas || !ctx) return;
        spawnStatus(cfg, x || 0, y || 0);
        startLoop();
    };

    /* 特殊战斗事件特效：一次事件一次爆发。复用 active[] + draw() + rAF，与状态同一套引擎
     * （spawnStatus 已支持 shape∈{dot,spark,heart,flame,ring,star,slash} 与 dir∈{up,down,radial,static}）。
     * 无 canvas 时只记录不绘制，绝不抛；未知名落到 SPECIAL_FALLBACK，绝不静默不演。 */
    root.GameFx.specialBursts = root.GameFx.specialBursts || [];
    root.GameFx.SPECIAL_FX = SPECIAL_FX;       /* 单一数据源：ui.js 的 FX_SPECIAL 非 card_* 名必须都能在此找到配方 */
    root.GameFx.specialBurst = function (name, x, y) {
        const cfg = SPECIAL_FX[name] || SPECIAL_FALLBACK;
        const n = cfg.count || cfg.spark || 1;          /* ring 用 spark 小亮点数；其余用 count */
        root.GameFx.specialBursts.push({ name: name, x: x || 0, y: y || 0, n: n });
        const canvas = ensure();
        if (!canvas || !ctx) return;                    /* node / 无 DOM：上面那条记录就是全部产出 */
        spawnStatus(cfg, x || 0, y || 0);
        startLoop();
    };

    /* 死亡碎裂：把原 DOM "拍遗照 + .dying 碎裂" 这层也收进 Canvas。一堆三角碎片从落点向外飞溅、
     * 自旋、被重力往下拽、渐隐——替掉克隆整张卡片的 DOM 动画。无 canvas 时只记录不绘制，绝不抛。 */
    function spawnShards(x, y, colors, count) {
        const k = spdFactor();
        const life = 640 * k;
        const col = colors && colors.length ? colors : ["#a78bfa", "#64748b", "#475569"];
        const n = count || 16;
        for (let i = 0; i < n; i++) {
            const a = rnd(0, Math.PI * 2), sp = rnd(700, 1600) * k;
            active.push({
                kind: "shard", x: x, y: y,
                vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 260,   /* 初速偏上，重力下坠 */
                grav: 1.4,                                         /* 碎片比火花坠得更实 */
                life: life * rnd(0.7, 1.2), max: life,
                size: rnd(6, 15), color: pick(col),
                rot: rnd(0, Math.PI * 2), vr: rnd(-17.5, 17.5)
            });
        }
        if (active.length > 500) active.splice(0, active.length - 500);
    }
    root.GameFx._shards = root.GameFx._shards || [];
    root.GameFx.shardBurst = function (x, y, colors, count) {
        root.GameFx._shards.push({ x: x || 0, y: y || 0, n: count || 16 });
        const canvas = ensure();
        if (!canvas || !ctx) return;                    /* node / 无 DOM：上面那条记录就是全部产出 */
        spawnShards(x || 0, y || 0, colors, count);
        startLoop();
    };

    /* 全屏闪屏：替掉原 crit 白闪的 DOM #fx-flash + CSS class。color 任意，ms 是衰减时长。
     * 起手半透明铺满视口，按时间渐隐；有粒子时共用一条 rAF 循环，纯闪屏也靠 flashActive 续命。
     * 无 canvas 时只记录不绘制，绝不抛。 */
    root.GameFx._flashes = root.GameFx._flashes || [];
    root.GameFx.flashScreen = function (color, ms) {
        const c = color || "#ffffff", m = ms || 220;
        root.GameFx._flashes.push({ color: c, ms: m });
        const canvas = ensure();
        if (!canvas || !ctx) return;                    /* node / 无 DOM：上面那条记录就是全部产出 */
        flash = { color: c, start: performanceNow(), ms: m };
        startLoop();
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
