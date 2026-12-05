/**
 * svg-templates.js
 * 十二生肖 SVG 敌人肖像模板系统
 * 每个生肖一套底板，根据 rank（普通/妖精/队长/公主/王子/大王）叠加不同光环
 */
const SvgTemplates = (function () {

    /* =========================================================
     生肖配色 & 基础形状
     ========================================================= */
    const ZODIAC = {
        "鼠": { primary: "#8B7355", secondary: "#D2B48C", icon: "rat",    silhouette: "M50,15 C60,10 70,15 65,25 C72,28 70,38 62,35 L58,42 L55,50 L45,50 L42,42 L38,35 C30,38 28,28 35,25 C30,15 40,10 50,15Z" },
        "牛": { primary: "#8B4513", secondary: "#CD853F", icon: "ox",     silhouette: "M30,20 L25,10 L32,18 L40,8 L42,18 L50,5 L58,18 L60,8 L68,18 L75,10 L70,20 L68,30 C70,40 65,50 55,52 L45,52 C35,50 30,40 32,30Z" },
        "虎": { primary: "#D4760A", secondary: "#FFB347", icon: "tiger",  silhouette: "M35,12 L30,5 L40,15 L50,3 L60,15 L70,5 L65,12 L68,28 C72,38 65,48 55,50 L45,50 C35,48 28,38 32,28Z" },
        "兔": { primary: "#FFB6C1", secondary: "#FF69B4", icon: "rabbit", silhouette: "M38,8 L35,0 L42,14 L50,0 L58,14 L65,0 L62,8 C60,12 58,16 56,20 L44,20 C42,16 40,12 38,8Z M35,22 C28,22 24,30 28,38 C32,46 44,50 50,50 C56,50 68,46 72,38 C76,30 72,22 65,22Z" },
        "龙": { primary: "#228B22", secondary: "#32CD32", icon: "dragon",  silhouette: "M20,30 C25,15 40,8 50,8 C60,8 75,15 80,30 C82,38 78,45 70,48 L65,52 L60,48 L55,52 L50,48 L45,52 L40,48 L35,52 L30,48 C22,45 18,38 20,30Z" },
        "蛇": { primary: "#006400", secondary: "#2E8B57", icon: "snake",   silhouette: "M50,8 C60,8 68,15 68,25 C68,30 62,32 58,30 L56,35 C60,38 65,42 62,48 C59,54 50,55 45,50 C40,45 42,38 46,35 L44,30 C40,32 35,30 35,25 C35,15 40,8 50,8Z" },
        "马": { primary: "#8B0000", secondary: "#CD5C5C", icon: "horse",   silhouette: "M42,5 L38,0 L44,10 L50,0 L56,10 L62,0 L58,5 L60,15 C65,18 68,25 65,32 L62,38 C65,42 62,48 58,50 L42,50 C38,48 35,42 38,38 L35,32 C32,25 35,18 40,15Z" },
        "羊": { primary: "#DAA520", secondary: "#FFD700", icon: "sheep",   silhouette: "M30,25 C25,20 28,12 35,12 C32,8 38,5 42,8 L45,5 L50,8 L55,5 L58,8 C62,5 68,8 65,12 C72,12 75,20 70,25 C72,32 68,40 60,44 L40,44 C32,40 28,32 30,25Z" },
        "猴": { primary: "#CD6600", secondary: "#EE9A00", icon: "monkey",  silhouette: "M38,10 C32,10 28,16 30,22 C26,24 24,30 28,34 L25,40 C22,45 28,50 35,50 L65,50 C72,50 78,45 75,40 L72,34 C76,30 74,24 70,22 C72,16 68,10 62,10 C58,6 54,4 50,4 C46,4 42,6 38,10Z" },
        "鸡": { primary: "#FF4500", secondary: "#FF6347", icon: "rooster", silhouette: "M45,2 L42,0 L48,6 L50,0 L52,6 L58,0 L55,2 L56,10 C62,12 68,18 65,26 C70,30 68,38 62,40 L58,45 C60,48 58,52 54,52 L46,52 C42,52 40,48 42,45 L38,40 C32,38 30,30 35,26 C32,18 38,12 44,10Z" },
        "狗": { primary: "#8B6914", secondary: "#DAA520", icon: "dog",     silhouette: "M35,8 L28,2 L38,12 L50,2 L62,12 L72,2 L65,8 L68,22 C72,28 70,36 65,40 L68,48 C70,52 65,54 60,52 L55,48 L45,48 L40,52 C35,54 30,52 32,48 L35,40 C30,36 28,28 32,22Z" },
        "猪": { primary: "#DB7093", secondary: "#FFB6C1", icon: "pig",     silhouette: "M32,20 C28,15 30,8 38,8 L42,5 L50,8 L58,5 L62,8 C70,8 72,15 68,20 C72,28 70,38 62,42 L58,45 C60,48 58,52 54,52 L46,52 C42,52 40,48 42,45 L38,42 C30,38 28,28 32,20Z" },
    };

    /* ---- 调色板唯一数据源：脸色取自 BossArt.SP（bossart.js 先于本文件加载）。
       底圆/剪影由脸色派生——secondary=毛色(品牌)、primary=毛色压暗(纵深)，从构造上保证"脸与框同色系"，
       消除旧版 6/12 生肖"脸一个色、光环剪影另一个色"的分裂。无 BossArt 的环境退回内联 fur 副本（值与 SP 一致）；
       tests/enemy-visual.test.cjs 盯着两边不许漂移。 ---- */
    const ZID = { "鼠":"rat","牛":"ox","虎":"tiger","兔":"rabbit","龙":"dragon","蛇":"snake","马":"horse","羊":"sheep","猴":"monkey","鸡":"chicken","狗":"dog","猪":"pig" };
    const FUR_FALLBACK = { rat:"#9ca3af", ox:"#8B4513", tiger:"#D4760A", rabbit:"#f1f5f9", dragon:"#228B22", snake:"#2E8B57", horse:"#A0522D", sheep:"#eef2f6", monkey:"#CD6600", chicken:"#e2e8f0", dog:"#b45309", pig:"#f0a8bd" };
    const SP = (typeof window !== "undefined" && window.BossArt && window.BossArt.SP) || FUR_FALLBACK;
    function darkenHex(hex, k) {
        const n = parseInt(hex.slice(1), 16);
        const ch = (sh) => Math.max(0, Math.min(255, Math.round(((n >> sh) & 255) * k)));
        return "#" + [ch(16), ch(8), ch(0)].map((v) => v.toString(16).padStart(2, "0")).join("");
    }
    Object.keys(ZODIAC).forEach((z) => {
        const fur = (SP[ZID[z]] || {}).fur || FUR_FALLBACK[ZID[z]];
        ZODIAC[z].secondary = fur;
        ZODIAC[z].primary = darkenHex(fur, 0.6);
    });

    /* =========================================================
     Rank 视觉配置
     ========================================================= */
    /* 阶位色＝中国色：妖(恶魔红,测试钉死) / 队长(石青) / 公主(藕荷) / 王子·领袖(黛) / 王(古铜金)。
       这套值必须与 js/map/gamemap.js 的 TIER_STYLE 逐档字节一致——tests/enemy-visual.test.cjs 盯着两边不许漂移 */
    const RANK_STYLE = {
        "普通": { glow: "none",                    bg: "rgba(100,100,100,0.08)", border: "#9CA3AF", label: "",   aura: 0, particle: 0 },
        "妖":   { glow: "0 0 12px rgba(220,38,38,0.5)", bg: "rgba(220,38,38,0.10)", border: "#DC2626", label: "妖", aura: 1, particle: 0 },
        "队长": { glow: "0 0 16px rgba(46,107,138,0.6)", bg: "rgba(46,107,138,0.12)", border: "#2e6b8a", label: "队", aura: 2, particle: 0 },
        "公主": { glow: "0 0 20px rgba(194,85,122,0.6)", bg: "rgba(194,85,122,0.12)", border: "#c2557a", label: "♀",  aura: 2, particle: 3 },
        "王子": { glow: "0 0 20px rgba(91,75,138,0.6)", bg: "rgba(91,75,138,0.12)", border: "#5b4b8a", label: "♂",  aura: 2, particle: 3 },
        "领袖": { glow: "0 0 20px rgba(91,75,138,0.6)", bg: "rgba(91,75,138,0.12)", border: "#5b4b8a", label: "♂",  aura: 2, particle: 3 },
        "王":   { glow: "0 0 30px rgba(176,138,62,0.7)",  bg: "rgba(176,138,62,0.15)",  border: "#b08a3e", label: "王", aura: 3, particle: 6 },
    };

    /* =========================================================
     工具函数
     ========================================================= */
    function uid() { return "svg_" + Math.random().toString(36).slice(2, 8); }

    function getRankStyle(rank) {
        return RANK_STYLE[rank] || RANK_STYLE["普通"];
    }

    function getZodiacData(zodiac) {
        return ZODIAC[zodiac] || ZODIAC["鼠"];
    }

    function getRank(enemyId) {
        /* 【修复】_princess 必须先于 _prince 判定——"_princess".includes("_prince") 为 true，
           否则 11 位公主全部误挂王子的 ♂ 徽章与配色（bossart.js 的 matchKey 用的是锚定正则） */
        if (enemyId.includes("_king"))    return "王";
        if (enemyId.includes("_princess")) return "公主";
        if (enemyId.includes("_prince"))  return "王子";
        if (enemyId.includes("_captain")) return "队长";
        if (enemyId.includes("_demon"))   return "妖";
        return "普通";
    }

    /* =========================================================
     粒子生成 (为王/公主/王子)
     ========================================================= */
    /* ⚠️ 这里是 SMIL（<animate>），不吃 prefers-reduced-motion，也不吃 CSS 的 animation:none（P006 已裁定不处理）。
       dur/begin 走 Math.random → 每次重建重掷。若将来要停，只有 pauseAnimations() 一条路，
       且必须挂在 flush 之后（重建会丢暂停态）——成本与 P002 的性能账一起算，别单独立项。 */
    function makeParticles(count, color, id) {
        if (count <= 0) return "";
        let s = "";
        for (let i = 0; i < count; i++) {
            const cx = 15 + Math.random() * 70;
            const cy = 10 + Math.random() * 80;
            const r = 1 + Math.random() * 2;
            const dur = (1.5 + Math.random() * 2).toFixed(1);
            const delay = (Math.random() * 2).toFixed(1);
            s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" opacity="0">
                <animate attributeName="opacity" values="0;0.8;0" dur="${dur}s" begin="${delay}s" repeatCount="indefinite"/>
                <animate attributeName="cy" values="${cy};${cy - 15};${cy}" dur="${dur}s" begin="${delay}s" repeatCount="indefinite"/>
            </circle>`;
        }
        return s;
    }

    /* =========================================================
     光环环 (aura rings)
     ========================================================= */
    function makeAuraRings(level, color) {
        let s = "";
        for (let i = 0; i < level; i++) {
            const r = 42 + i * 4;
            const opacity = (0.25 - i * 0.06).toFixed(2);
            const dur = (3 + i * 0.8).toFixed(1);
            s += `<circle cx="50" cy="50" r="${r}" fill="none" stroke="${color}" stroke-width="1.2" opacity="${opacity}" stroke-dasharray="4 6">
                <animateTransform attributeName="transform" type="rotate" values="0 50 50;${i % 2 === 0 ? 360 : -360} 50 50" dur="${dur}s" repeatCount="indefinite"/>
            </circle>`;
        }
        return s;
    }

    /* =========================================================
     主函数：生成 SVG 字符串
     ========================================================= */
    function buildSvg(enemy) {
        const zodiac = enemy.zodiac || "鼠";
        const rank = getRank(enemy.id || "");
        const zd = getZodiacData(zodiac);
        const rs = getRankStyle(rank);
        const id = uid();

        // 背景渐变色：妖档整框换成恶魔红（与队长蓝、王子紫、公主粉、王金分开），其余走生肖派生色
        let bgStart = zd.primary;
        let bgEnd = zd.secondary;
        if (rank === "妖") { bgStart = "#5b0f0f"; bgEnd = "#b91c1c"; }

        // 粒子颜色
        const particleColor = rank === "王" ? "#FDE047"
            : rank === "公主" ? "#F9A8D4"
            : rank === "王子" ? "#C4B5FD"
            : rank === "队长" ? "#93C5FD"
            : rank === "妖" ? "#FCA5A5"
            : "#D1D5DB";

        // 构建 SVG
        let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" class="enemy-svg" data-zodiac="${zodiac}" data-rank="${rank}">`;

        // <defs> 渐变 & 滤镜
        svg += `<defs>
            <radialGradient id="${id}_bg" cx="50%" cy="45%" r="50%">
                <stop offset="0%" stop-color="${bgEnd}" stop-opacity="0.25"/>
                <stop offset="100%" stop-color="${bgStart}" stop-opacity="0.08"/>
            </radialGradient>
            <filter id="${id}_glow">
                <feGaussianBlur stdDeviation="3" result="blur"/>
                <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
            <linearGradient id="${id}_sil" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="${bgEnd}" stop-opacity="0.6"/>
                <stop offset="100%" stop-color="${bgStart}" stop-opacity="0.3"/>
            </linearGradient>
        </defs>`;

        // 底圆背景
        svg += `<circle cx="50" cy="50" r="46" fill="url(#${id}_bg)" stroke="${rs.border}" stroke-width="1.5" opacity="0.9"/>`;

        // 光环
        svg += makeAuraRings(rs.aura, particleColor);

        // 生肖剪影
        svg += `<path d="${zd.silhouette}" fill="url(#${id}_sil)" filter="url(#${id}_glow)" opacity="0.5"/>`;

        // 粒子
        svg += makeParticles(rs.particle, particleColor, id);

        svg += `</svg>`;
        return svg;
    }

    /* =========================================================
     构建完整敌人肖像 (SVG + emoji叠加 + rank徽章)
     ========================================================= */
    function buildPortrait(enemy) {
        const rank = getRank(enemy.id || "");
        const rs = getRankStyle(rank);
        const svgHtml = buildSvg(enemy);
        const emoji = enemy.emoji || "👾";

        // rank徽章颜色
        const badgeCls = rank === "王"   ? "bg-warning text-dark"
            : rank === "王子"            ? "bg-purple text-white"
            : rank === "公主"            ? "bg-pink text-white"
            : rank === "队长"            ? "bg-primary text-white"
            : rank === "妖"              ? "bg-info text-white"
            : "";

        const rankBadge = rs.label
            ? `<span class="enemy-rank-badge ${badgeCls}" style="position:absolute;top:2px;right:2px;font-size:10px;padding:1px 5px;border-radius:8px;z-index:3;">${rs.label}</span>`
            : "";

        /* 十二生肖 Boss：开了「Boss 矢量立绘」就换上整张手绘 SVG 脸，否则维持 emoji 贴层 */
        const bossArt = typeof window !== "undefined" && window.BossArt ? window.BossArt.portraitFor(enemy) : null;
        /* 「龙的大小」：整块肖像（光环底板 + 手绘脸）按 bossart.js 那张倍率表放大。盒子按内联放大，
           另把倍率写成 --boss-scale 交给 CSS，让立绘与外面那张卡/图鉴槽跟着一起长；没开立绘＝1，今天的像素 */
        const artScale = typeof window !== "undefined" && window.BossArt && window.BossArt.scaleOf
            ? window.BossArt.scaleOf(enemy) : 1;
        const boxPx = Math.round(100 * artScale);
        const overlay = bossArt
            ? `<span class="boss-art-overlay">${bossArt}</span>`
            : `<span class="enemy-emoji-overlay" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);font-size:42px;z-index:2;filter:drop-shadow(0 2px 6px rgba(0,0,0,0.3));pointer-events:none;">${emoji}</span>`;

        return `<div class="enemy-portrait-wrap" style="position:relative;width:${boxPx}px;height:${boxPx}px;--boss-scale:${artScale};margin:0 auto;">
            ${svgHtml}
            ${overlay}
            ${rankBadge}
            ${typeof window !== "undefined" && window.statusAuraHtml ? window.statusAuraHtml(enemy) : ""}
        </div>`;
    }

    /* =========================================================
     碎片图标（SVG）：这游戏曾经用 emoji 当它的脸，但 Windows 10 19045 的字形池
     到 U+1FA93 就断了（U+1FAE7 那枚画出来是一对方块），而低位的替代字形（U+1F9A0）读起来是病菌不是晶石。
     晶石这一枚就自己画：三面切工 + 一道高光，按档位上色，缩放不吃字号。
     ========================================================= */
    const SHARD_TINT = {
        blue: ["#93c5fd", "#2563eb"],
        purple: ["#c4b5fd", "#7c3aed"],
        orange: ["#fcd34d", "#d97706"]
    };
    function shardIcon(tier, size) {
        const t = SHARD_TINT[tier] || ["#e9d5ff", "#a855f7"];
        const s = size || 14;
        return `<svg class="shard-icon" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">`
            + `<path d="M12 2 20 9 12 22 4 9Z" fill="${t[0]}"/>`
            + `<path d="M12 2 20 9 12 22Z" fill="${t[1]}"/>`
            + `<path d="M4 9 12 11.5 20 9" stroke="rgba(255,255,255,.7)" stroke-width="1.3" fill="none"/>`
            + `</svg>`;
    }

    /* =========================================================
     公开 API
     ========================================================= */
    return {
        buildSvg,
        buildPortrait,
        shardIcon,
        getRank,
        getRankStyle,
        ZODIAC,
        RANK_STYLE
    };

})();

// 暴露到全局
window.SvgTemplates = SvgTemplates;
