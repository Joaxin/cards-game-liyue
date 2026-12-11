/* =========================================================
 * bossart.js — 「灯下剪纸」敌人造型：十二生肖 × 六档位，一套笔法出全部 71 只
 *
 * 画法只有三样东西：墨线（#1b1815，圆头圆角）、平涂色块、留白。
 * 不再用渐变底板 + emoji 贴层，也不再用毛色描线（旧稿在王级深毛上画同色线＝隐形）。
 *
 * 档位差异走四条正交的线，任何一档都能单看认出来：
 *   体型  普通 0.84 / 妖 0.90 / 队长 0.96 / 王族与王 1.0（整体缩放，绕脸心）
 *   眼神  普通·队长·王族＝圆眼高光；妖＝红瞳倒八怒眉；王＝压睑细目 + 眉骨投影（无高光）
 *   身量  队长＝石青护喉；王族＝肩线出框的大氅；王＝大氅 + 背光 + 深毛
 *   冠饰  王子＝冠；公主＝冠 + 步摇；王＝冕 + 旒
 *
 * 双端接入：战斗/图鉴走内联 SVG（portraitFor），地图走离屏 canvas 烤图
 * （drawEntity＝只画王族三档的旧口径；drawToken＝全六档，地图统一形象用）。
 * 降级链：开关关闭 / 烘焙未就绪 / 认不出生肖 → 一律回 emoji 原链，零风险。
 *
 * 造型语言可以整段换，但下面这些是 tests/ 钉死的锚点，改画时必须仍然成立：
 *   王族三档都要有肩线出框的大氅（"M4,101"）；王的两道眉骨投影恰好 2 处
 *   （fill="#0b1220" opacity="0.9"）且眼白 fill="#e9eef5" ≥2；王子/公主圆眼 fill="#1f2937" ≥2；
 *   妖要有红瞳 #ef4444 与头后妖气 #dc2626；虎王额头「王」字用墨色 #111827 且冠要下压让位
 *   （"translate(0 -5"）；龙王 ≥30 段 path、虎王 ≥20 段 path；一切坐标 ≤101。
 * ========================================================= */
(function (root) {
    "use strict";

    const INK = "#1b1815";      /* 墨：全项目唯一的线色 */
    const PAPER = "#f5efe1";    /* 宣纸：深毛上的提亮线 */

    /* 生肖色板：fur 主毛色 / dark 王级深毛 / muzzle 口鼻浅区 / inner 耳内 / accent 点睛色。
       这张表是脸色唯一数据源（svg-templates.js 的底板色由它派生，tests/enemy-visual.test.cjs 盯着）。 */
    const SP = {
        rat:    { fur: "#9ca3af", dark: "#6b7280", muzzle: "#d1d5db", inner: "#f3b8c6", accent: "#64748b" },
        ox:     { fur: "#8B4513", dark: "#5c2e0c", muzzle: "#d9a066", inner: "#f6c8d4", accent: "#cbd5e1" },
        tiger:  { fur: "#D4760A", dark: "#9a5406", muzzle: "#ffe4c4", inner: "#ffd9a8", accent: "#3f2a14" },
        rabbit: { fur: "#f1f5f9", dark: "#cbd5e1", muzzle: "#ffffff", inner: "#fbcfe8", accent: "#94a3b8" },
        snake:  { fur: "#2E8B57", dark: "#14532d", muzzle: "#a7f3d0", inner: "#065f46", accent: "#fbbf24" },
        horse:  { fur: "#A0522D", dark: "#4c1d0e", muzzle: "#e6c9a8", inner: "#c88a5a", accent: "#e5e7eb" },
        sheep:  { fur: "#eef2f6", dark: "#b8c2cc", muzzle: "#e9d5a1", inner: "#f6d7e0", accent: "#d4a92c" },
        monkey: { fur: "#CD6600", dark: "#7c3a06", muzzle: "#f5deb3", inner: "#e8b88a", accent: "#8b5a2b" },
        chicken:{ fur: "#e2e8f0", dark: "#94a3b8", muzzle: "#FB923C", inner: "#fecaca", accent: "#ef4444" },
        dog:    { fur: "#b45309", dark: "#78350f", muzzle: "#e7cfa9", inner: "#9a5b17", accent: "#4b2e10" },
        pig:    { fur: "#f0a8bd", dark: "#be5b7d", muzzle: "#fbcfdd", inner: "#f472b6", accent: "#fce7f3" },
        dragon: { fur: "#228B22", dark: "#14532d", muzzle: "#baf7c0", inner: "#052e16", accent: "#facc15" },
    };

    /* ---------- 笔法：只有三种笔画 ---------- */
    /* 左右对称的部件只写左半边，twin() 负责镜像 */
    const twin = (inner) => `${inner}<g transform="translate(100 0) scale(-1 1)">${inner}</g>`;

    function darken(hex, k) {
        const n = parseInt(hex.slice(1), 16);
        const ch = (sh) => Math.max(0, Math.min(255, Math.round(((n >> sh) & 255) * k)));
        return "#" + [ch(16), ch(8), ch(0)].map((v) => v.toString(16).padStart(2, "0")).join("");
    }

    /* 色块：一律带墨线，线宽分三档（主轮廓 1.8 / 次要 1.2 / 纹理 0.7） */
    const shape = (d, color, w) =>
        `<path d="${d}" fill="${color}" stroke="${INK}" stroke-width="${w || 1.8}" stroke-linejoin="round" stroke-linecap="round"/>`;
    /* 线条：只描不填 */
    const line = (d, w, color) =>
        `<path d="${d}" fill="none" stroke="${color || INK}" stroke-width="${w || 1.2}" stroke-linecap="round" stroke-linejoin="round"/>`;
    const circ = (cx, cy, r, color, w) =>
        `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" stroke="${INK}" stroke-width="${w || 1.8}"/>`;
    const ell = (cx, cy, rx, ry, color, w, extra) =>
        `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${color}" stroke="${INK}" stroke-width="${w || 1.8}"${extra || ""}/>`;
    /* 一排开口向上的小弧：鳞、鬃、毛的纹理 */
    function scales(x, y, cols, color, step, w) {
        const s = step || 5;
        let d = "";
        for (let i = 0; i < cols; i++) d += `M${x + i * s},${y} q${s / 2},-3.6 ${s},0`;
        return line(d, w || 0.7, color);
    }

    /* 画在毛上的细线：深毛（王/妖）上用宣纸色提亮，浅毛上用墨 */
    function inkOf(p, tier) { return (tier === "king" || tier === "demon") ? PAPER : darken(p.dark, 0.78); }

    /* ---------- 眼神：档位的第一识别位 ---------- */
    function eyes(tier, o) {
        o = o || {};
        const cy = o.cy || 55, r = o.r || 3.2, gap = o.gap || 9;
        const lx = 50 - gap, rx = 50 + gap;
        if (tier === "demon") {
            const w = +(r * 1.5).toFixed(1), h = +(r * 0.62).toFixed(1);
            const one = (x, dir) => `
                <path d="M${(x - dir * w).toFixed(1)},${(cy - h - 3).toFixed(1)} L${(x + dir * w * 0.9).toFixed(1)},${(cy - h - 0.4).toFixed(1)}" stroke="#7f1d1d" stroke-width="2.2" stroke-linecap="round" fill="none"/>
                <ellipse cx="${x}" cy="${cy}" rx="${w}" ry="${h}" fill="#0b1220"/>
                <circle cx="${(x + dir * 0.4).toFixed(1)}" cy="${(cy + 0.1).toFixed(1)}" r="${(r * 0.42).toFixed(1)}" fill="#ef4444"/>`;
            return one(lx, 1) + one(rx, -1) + (o.extra || "");
        }
        if (tier === "king") {
            const w = +(r * 2.1).toFixed(1), half = +(r * 1.15).toFixed(1), bh = Math.min(half, 3.8);
            const one = (x, dir) => `
                <path d="M${(x - dir * w).toFixed(1)},${(cy - half).toFixed(1)} L${(x + dir * w * 0.72).toFixed(1)},${(cy - half * 0.28).toFixed(1)} L${(x + dir * w * 0.6).toFixed(1)},${(cy + half).toFixed(1)} L${(x - dir * w * 0.86).toFixed(1)},${(cy + half * 0.42).toFixed(1)} Z" fill="#e9eef5" opacity="0.94"/>
                <ellipse cx="${(x + dir * 0.4).toFixed(1)}" cy="${(cy + 0.9).toFixed(1)}" rx="${(r * 0.66).toFixed(1)}" ry="${(r * 0.86).toFixed(1)}" fill="#0b1220"/>
                <path d="M${(x - dir * w).toFixed(1)},${(cy - half).toFixed(1)} L${(x + dir * w * 0.72).toFixed(1)},${(cy - half * 0.28).toFixed(1)}" stroke="#0b1220" stroke-width="2.2" stroke-linecap="round" fill="none"/>
                <path d="M${(x - dir * w - 1).toFixed(1)},${(cy - bh * 3).toFixed(1)} L${(x + dir * w * 0.8).toFixed(1)},${(cy - bh * 1.2).toFixed(1)} L${(x + dir * w * 0.7).toFixed(1)},${(cy - bh * 0.72).toFixed(1)} L${(x - dir * w - 1).toFixed(1)},${(cy - bh * 2.05).toFixed(1)} Z" fill="#0b1220" opacity="0.9"/>`;
            return one(lx, 1) + one(rx, -1) + (o.extra || "");
        }
        const hl = (r * 0.31).toFixed(1);
        return `<circle cx="${lx}" cy="${cy}" r="${r}" fill="#1f2937"/><circle cx="${rx}" cy="${cy}" r="${r}" fill="#1f2937"/>`
            + `<circle cx="${lx + 1}" cy="${cy - 1}" r="${hl}" fill="#fff"/><circle cx="${rx + 1}" cy="${cy - 1}" r="${hl}" fill="#fff"/>`
            + (o.extra || "");
    }

    /* ---------- 通用件 ---------- */
    /* 大氅：肩线一路出到画框底（半身体量），领口 V 与滚边在头下露出。坐标顶到 101＝故意出框 */
    function mantle(color, trim) {
        return shape("M4,101 C10,82 26,71 40,70 L50,84 L60,70 C74,71 90,82 96,101 Z", color, 1.8)
            + shape("M40,70 L50,84 L60,70 L60,76 L50,90 L40,76 Z", trim, 1.2)
            + line("M14,101 C18,88 27,79 37,76 M86,101 C82,88 73,79 63,76", 1.2, trim)
            + circ(50, 94, 3, trim, 1.2);
    }

    const whiskers = (color) => line("M31,61 L15,57 M31,66 L15,69 M69,61 L85,57 M69,66 L85,69", 1.2, color);
    const buckTeeth = `<path d="M46,71 h3.5 v5 h-3.5z M50.5,71 h3.5 v5 h-3.5z" fill="#fff" stroke="${INK}" stroke-width="0.7"/>`;
    const fangs = (y) => `<path d="M43,${y} l2.6,5 l1.6,-5 Z M57,${y} l-2.6,5 l-1.6,-5 Z" fill="#fff" stroke="${INK}" stroke-width="0.7"/>`;

    /* ---------- 十二生肖头：每个返回 { ears, head, face }，脸心统一在 (50,56) ---------- */
    const species = {
        rat: (p, tier) => ({
            ears: twin(circ(27, 33, 14, p.fur) + circ(27, 33, 7.5, p.inner, 1.2)),
            head: ell(50, 57, 25, 22, p.fur) + shape("M37,62 C37,55 63,55 63,62 C63,70 55,77 50,77 C45,77 37,70 37,62 Z", p.muzzle, 1.2),
            face: `<circle cx="50" cy="63" r="3" fill="#f472b6" stroke="${INK}" stroke-width="0.7"/>${buckTeeth}${whiskers(p.accent)}${eyes(tier)}`,
        }),
        ox: (p, tier) => ({
            ears: twin(shape("M31,42 C16,36 14,22 23,13 C25,24 31,30 38,34 Z", p.accent, 1.8) + ell(22, 47, 6, 4, p.fur, 1.2)),
            head: ell(50, 55, 26, 22, p.fur) + ell(50, 69, 16, 10, p.muzzle, 1.2),
            face: `<ellipse cx="44" cy="69" rx="2.4" ry="3" fill="${INK}"/><ellipse cx="56" cy="69" rx="2.4" ry="3" fill="${INK}"/>`
                + line("M38,78 Q50,84 62,78", 1.8) + eyes(tier),
        }),
        tiger: (p, tier) => {
            /* 额头「王」字：先用浅色垫一道，再压墨线——王级毛被压暗后同色线会隐形 */
            const wang = "M42.5,33.5 h15 M43,37.8 h14 M42,42.2 h16 M50,32.5 v11";
            const ruff = shape("M26,58 C17,62 14,71 18,79 C22,73 26,67 29,60 Z", p.dark, 1.2);
            const stripe = line("M31,50 l-7,-3 M31,56 h-8 M69,50 l7,-3 M69,56 h8", 2, p.accent);
            const ticks = scales(34, 46, 4, inkOf(p, tier), 4, 0.7);
            return {
                ears: twin(circ(28, 31, 12, p.fur) + circ(28, 31, 6, p.inner, 1.2)),
                head: ell(50, 58, 26, 22, p.fur) + twin(ruff) + ell(50, 69, 16, 10.5, p.muzzle, 1.2)
                    + `<path d="${wang}" stroke="${p.muzzle}" stroke-width="5" fill="none" opacity="0.6" stroke-linecap="round"/>`
                    + `<path d="${wang}" stroke="#111827" stroke-width="2.4" fill="none" stroke-linecap="round"/>`
                    + stripe + twin(ticks),
                face: shape("M45,63 h10 l-5,5 Z", "#f472b6", 0.7)
                    + line("M50,68 v3.5 M41,73.5 Q50,78 59,73.5", 1.8)
                    + fangs(72) + whiskers("#e2e8f0") + eyes(tier),
            };
        },
        rabbit: (p, tier) => ({
            ears: twin(`<ellipse cx="34" cy="21" rx="7" ry="19" fill="${p.fur}" stroke="${INK}" stroke-width="1.8" transform="rotate(-7 34 21)"/>`
                + `<ellipse cx="34" cy="22" rx="3.6" ry="13" fill="${p.inner}" stroke="${INK}" stroke-width="1.2" transform="rotate(-7 34 22)"/>`),
            head: ell(50, 59, 24, 22, p.fur) + ell(50, 68, 13, 9, p.muzzle, 1.2),
            face: `<circle cx="50" cy="64" r="2.8" fill="#f472b6" stroke="${INK}" stroke-width="0.7"/>`
                + line("M50,66.5 v3 M46,72 Q50,75 54,72", 1.2) + whiskers("#b6bfca") + eyes(tier),
        }),
        snake: (p, tier) => ({
            ears: ell(50, 56, 36, 30, p.dark, 1.8) + twin(`<circle cx="21" cy="52" r="2.6" fill="${p.fur}"/><circle cx="21" cy="62" r="2.6" fill="${p.fur}"/>`),
            head: ell(50, 57, 27, 21, p.fur) + ell(50, 66, 14, 8, p.muzzle, 1.2) + twin(scales(30, 44, 4, inkOf(p, tier), 4.6, 0.7)),
            face: eyes(tier, { extra: `<ellipse cx="41" cy="55" rx="1.1" ry="2.9" fill="#fde047"/><ellipse cx="59" cy="55" rx="1.1" ry="2.9" fill="#fde047"/>` })
                + line("M36,67 Q50,74 64,67", 1.6)
                + line("M50,72 L50,81 M50,81 L46,87 M50,81 L54,87", 1.6, "#ef4444"),
        }),
        horse: (p, tier) => ({
            ears: twin(shape("M30,40 L26,18 L41,33 Z", p.fur, 1.8)),
            head: shape("M27,50 C27,35 37,30 50,30 C63,30 73,35 73,50 L70,70 C68,80 60,84 50,84 C40,84 32,80 30,70 Z", p.fur)
                + shape("M29,28 Q50,16 73,26 L63,35 Q50,28 37,35 Z", p.dark, 1.2)
                + ell(50, 73, 14, 10, p.muzzle, 1.2),
            face: eyes(tier, { cy: 52, gap: 10, r: 4.2 })
                + `<ellipse cx="44" cy="75" rx="2.2" ry="3" fill="${INK}"/><ellipse cx="56" cy="75" rx="2.2" ry="3" fill="${INK}"/>`
                + line("M42,82 Q50,86 58,82", 1.6),
        }),
        sheep: (p, tier) => ({
            ears: twin(`<ellipse cx="22" cy="58" rx="9" ry="5.5" fill="${p.muzzle}" stroke="${INK}" stroke-width="1.2" transform="rotate(22 22 58)"/>`),
            head: ell(50, 59, 21, 19, p.muzzle)
                + circ(29, 42, 9, p.fur) + circ(41, 34, 10, p.fur) + circ(53, 32, 10, p.fur)
                + circ(65, 36, 9, p.fur) + circ(72, 46, 8, p.fur) + circ(27, 53, 8, p.fur) + circ(74, 56, 7, p.fur),
            face: `<circle cx="50" cy="63" r="2.8" fill="${INK}"/>` + line("M46,70 Q50,73 54,70", 1.4) + eyes(tier),
        }),
        monkey: (p, tier) => ({
            ears: twin(circ(22, 55, 9, p.fur) + circ(22, 55, 4.5, p.muzzle, 1.2)),
            head: ell(50, 55, 24, 22, p.fur) + shape("M32,55 Q32,42 43,42 Q50,46 57,42 Q68,42 68,55 Q68,72 50,76 Q32,72 32,55 Z", p.muzzle, 1.2),
            face: `<circle cx="50" cy="61" r="2.4" fill="${p.accent}" stroke="${INK}" stroke-width="0.7"/>` + line("M44,67 Q50,71 56,67", 1.6) + eyes(tier),
        }),
        chicken: (p, tier) => ({
            ears: shape("M42,30 Q40,20 45,18 Q46,25 48,22 Q50,14 53,18 Q53,25 56,22 Q60,16 61,23 Q60,30 55,33 Z", p.accent, 1.8),
            head: circ(50, 55, 24, p.fur) + twin(shape("M30,55 Q24,62 28,70 Q34,66 36,58 Z", p.fur, 1.2)),
            face: shape("M42,60 L58,60 L50,71 Z", p.muzzle, 1.2)
                + shape("M43,63 Q50,70 57,63 Q55,76 50,76 Q45,76 43,63 Z", p.accent, 1.2)
                + eyes(tier, { cy: 50 }),
        }),
        dog: (p, tier) => ({
            ears: twin(shape("M28,38 C15,38 13,60 22,70 C29,64 31,48 35,42 Z", p.dark, 1.8)),
            head: ell(50, 57, 24, 22, p.fur) + ell(50, 68, 13, 9, p.muzzle, 1.2),
            face: ell(50, 63, 4.4, 3.2, INK, 0.7) + line("M50,66 v4 M43,73 Q50,78 57,73", 1.4) + eyes(tier),
        }),
        pig: (p, tier) => ({
            ears: twin(shape("M31,41 L24,22 L43,34 Z", p.fur, 1.8)),
            head: circ(50, 57, 25, p.fur),
            face: ell(50, 66, 12, 8.5, p.inner, 1.2)
                + `<ellipse cx="45.5" cy="66" rx="1.8" ry="2.8" fill="${INK}"/><ellipse cx="54.5" cy="66" rx="1.8" ry="2.8" fill="${INK}"/>`
                + twin(shape("M36,73 C33,67 32,64 33,61 L38,69 Z", p.accent, 1.2)) + eyes(tier),
        }),
        dragon: (p, tier) => {
            const HORN = "#dcc795", HORN_D = "#8a6a34";
            const antler = `<path d="M35,38 C29,28 31,17 40,9 M33,26 C26,22 21,22 17,25 M37,17 C34,11 30,9 26,10" stroke="${HORN_D}" stroke-width="5.8" fill="none" stroke-linecap="round"/>`
                + `<path d="M35,38 C29,28 31,17 40,9 M33,26 C26,22 21,22 17,25 M37,17 C34,11 30,9 26,10" stroke="${HORN}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`;
            const fin = shape("M29,46 C19,47 13,53 12,61 C19,59 25,54 31,52 Z", p.accent, 1.2);
            const mane = shape("M30,58 C20,59 14,66 12,75 C18,71 23,70 27,72 C21,77 18,83 18,90 C24,83 28,75 32,70 Z", p.accent, 1.2);
            const whisker = `<path d="M40,67 C26,70 16,80 11,95" stroke="#f8fafc" stroke-width="2.8" fill="none" stroke-linecap="round"/>`
                + `<path d="M40,71 C30,76 24,84 22,93" stroke="#f8fafc" stroke-width="1.5" fill="none" stroke-linecap="round" opacity="0.7"/>`;
            const row = (y, cols) => scales(26, y, cols, inkOf(p, tier), 4.6, 0.7);
            return {
                ears: twin(antler) + twin(fin) + twin(mane),
                head: shape("M26,48 C26,32 36,24 50,24 C64,24 74,32 74,48 L71,57 C69,62 65,64 63,67 L62,80 C60,87 40,87 38,80 L37,67 C35,64 31,62 29,57 Z", p.fur)
                    + shape("M42,59 L58,59 L56,79 L44,79 Z", p.muzzle, 1.2)
                    + line("M50,59 L50,79", 1, inkOf(p, tier))
                    + twin(row(47, 4)) + twin(row(53, 3)) + twin(row(58, 2)),
                face: `<ellipse cx="45.6" cy="75" rx="2.4" ry="1.4" fill="${INK}" transform="rotate(-18 45.6 75)"/>`
                    + `<ellipse cx="54.4" cy="75" rx="2.4" ry="1.4" fill="${INK}" transform="rotate(18 54.4 75)"/>`
                    + shape("M40,79 Q50,84 60,79 Q57,88 50,88 Q43,88 40,79 Z", "#4c0f0f", 1.2)
                    + `<path d="M43.5,80.4 l2.6,5.6 l1.6,-5.7 Z M56.5,80.4 l-2.6,5.6 l-1.6,-5.7 Z" fill="#fff" stroke="${INK}" stroke-width="0.7"/>`
                    + `<path d="M46,87.4 l1.2,-3.4 l1.7,3.3 Z M54,87.4 l-1.2,-3.4 l-1.7,3.3 Z" fill="#fff" stroke="${INK}" stroke-width="0.7"/>`
                    + `<path d="M48.4,87.6 Q50,90.4 51.6,87.6 Z" fill="#ef4444"/>`
                    + line("M46,86 C44,91 44,95 45.5,99 M54,86 C56,91 56,95 54.5,99 M50,87 L50,99", 1.2, "#e2e8f0")
                    + twin(whisker)
                    + eyes(tier, { extra: twin(`<ellipse cx="41" cy="55" rx="1.3" ry="3.1" fill="#7c2d12"/>`) }),
            };
        },
    };

    /* ---------- 档位挂饰：back = 画在头肩之前（身量），front = 画在最上（冠饰） ---------- */
    /* 鹿角/牛角/长耳会和王冠抢头顶：按物种把冠下压、收小，避免叠成三层帽子。
       虎那一档的 dy=-5 是给额头「王」字让位（tests/map-engine.test.cjs 钉着这串变换） */
    const GEAR_FIT = { dragon: { dy: 4, s: 0.74 }, tiger: { dy: -5, s: 0.96 }, ox: { dy: 3, s: 0.9 }, rabbit: { dy: 4, s: 0.92 }, horse: { dy: 5, s: 0.94 } };
    function gear(zid, inner) {
        const f = GEAR_FIT[zid] || {};
        const s = f.s || 1, dy = f.dy || 0;
        if (s === 1 && !dy) return inner;
        return `<g transform="translate(0 ${dy}) translate(50 40) scale(${s}) translate(-50 -40)">${inner}</g>`;
    }
    const jewelOf = (p) => (p.accent === "#64748b" ? "#a78bfa" : p.accent);

    const ornaments = {
        /* 普通：裸头无饰 */
        normal: { back: () => "", front: () => "" },
        /* 妖：头后一团妖气红晕（红瞳与怒眉在 eyes() 里），再加一对獠牙 */
        demon: {
            back: () => `<ellipse cx="50" cy="56" rx="41" ry="39" fill="#dc2626" opacity="0.13"/>`,
            front: () => fangs(70),
        },
        /* 队长：颈下一面石青护喉，避开额饰与角 */
        captain: {
            back: () => "",
            front: () => shape("M36,79 Q50,86 64,79 L62,89 Q50,93 38,89 Z", "#2e6b8a", 1.8)
                + line("M40,83 Q50,88 60,83", 1.2, "#f5efe1"),
        },
        prince: {
            back: () => mantle("#5b4b8a", "#a78bfa"),
            front: (p, zid) => gear(zid, shape("M33,37 L37,23 L44,32 L50,19 L56,32 L63,23 L67,37 Q50,31 33,37 Z", "#fbbf24", 1.6)
                + circ(50, 25, 2.4, jewelOf(p), 1))
                + line("M37,48 L45,46 M63,48 L55,46", 1.6),
        },
        princess: {
            back: () => mantle("#c2557a", "#f9a8d4"),
            front: (p, zid) => gear(zid, shape("M34,35 Q50,25 66,35 L64,39 Q50,31 36,39 Z", "#fde047", 1.6)
                + circ(50, 30, 2.6, "#f472b6", 1))
                /* 步摇：两串垂在脸侧的珠链，把公主的剪影加宽，和王子/王一眼分开 */
                + twin(line("M34,37 L31,48", 1.2, "#fde047") + circ(31, 50.5, 2.1, "#f472b6", 1))
                + line("M37,49 l-3,-2 M41,47.5 l0,-3 M45,49 l3,-2 M55,49 l-3,-2 M59,47.5 l0,-3 M63,49 l3,-2", 1)
                + `<circle cx="35" cy="61" r="3.5" fill="#f9a8d4" opacity="0.55"/><circle cx="65" cy="61" r="3.5" fill="#f9a8d4" opacity="0.55"/>`,
        },
        king: {
            /* 背光：王的专属第一笔——画在最前，既是威仪，也让王的整串坐标与王子错开 */
            back: () => `<path d="M50,7 C71,7 88,24 88,45 C88,66 71,83 50,83 C29,83 12,66 12,45 C12,24 29,7 50,7 Z" fill="none" stroke="#b08a3e" stroke-width="1.2" opacity="0.55"/>`
                + mantle("#991b1b", "#b08a3e"),
            front: (p, zid) => gear(zid, shape("M29,38 L33,20 L42,30 L50,14 L58,30 L67,20 L71,38 Q50,31 29,38 Z", "#facc15", 1.8)
                + circ(50, 21, 2.8, "#ef4444", 1) + circ(38, 27, 1.8, "#38bdf8", 1) + circ(62, 27, 1.8, "#4ade80", 1)
                + line("M31,38 L29,53 M69,38 L71,53", 1.2, "#facc15"))
                + line("M62,58 L68,68", 1.6, "#ef4444")
                + (zid === "dragon" ? "" : `<path d="M44,80 Q50,86 56,80 Q50,92 44,80" fill="#e5e7eb" stroke="${INK}" stroke-width="0.7"/>`),
        },
    };

    /* 体型：整只绕脸心缩放（低档更小，王族与王满幅） */
    const BODY_SCALE = { normal: 0.84, demon: 0.9, captain: 0.96, prince: 1, princess: 1, king: 1 };

    /* 「龙的大小」倍率表——唯一数据源。地图上的王脸、战斗卡立绘、图鉴头像三处都从这一张取号。
       兜底取 max(1,…)：误写成 0 或负数会把脸抹平，宁可当没填。 */
    const ART_SCALE = { dragon: 2 };
    const scaleFor = (zid) => Math.max(1, Number(ART_SCALE[zid]) || 1);

    const wrap = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${body}</svg>`;

    const artCache = {};
    function portrait(zid, tier) {
        const key = zid + "_" + tier;
        if (artCache[key]) return artCache[key];
        const p = SP[zid], s = species[zid], o = ornaments[tier];
        if (!p || !s || !o) return null;
        const pal = Object.assign({}, p, { ink: inkOf(p, tier) });
        if (tier === "king") pal.fur = p.dark;
        if (tier === "demon") { pal.fur = darken(p.fur, 0.8); pal.ink = PAPER; }
        const f = s(pal, tier);
        const k = BODY_SCALE[tier] || 1;
        const body = o.back(pal, zid, tier) + f.ears + f.head + f.face + o.front(pal, zid, tier);
        const svg = wrap(k === 1 ? body : `<g transform="translate(50 56) scale(${k}) translate(-50 -56)">${body}</g>`);
        artCache[key] = svg;
        return svg;
    }

    const bakeCache = {};
    let enabled = false;

    /* 👑 手绘总开关：uiOpts.bossArt 是唯一真源，setEnabled 只是它的镜像。
       这样读档（ui.js 回灌开关）与各模块的闸走的是同一把锁，不会出现
       「关了却还画脸」的半开状态；没设 uiOpts 的测试环境按开处理。 */
    function masterOff() { return !!(root.uiOpts && root.uiOpts.bossArt === false); }

    /* 战斗敌人身上是 id="ox_king"，地图实体是 enemyId="ox_king"（id 只剩裸 tier），两头都认 */
    function matchKey(enemy) {
        if (!enemy) return null;
        const ids = [enemy.enemyId, enemy.id].filter(Boolean).map(String);
        for (const id of ids) {
            const m = id.match(/^(rat|ox|tiger|rabbit|snake|horse|sheep|monkey|chicken|dog|pig|dragon)_(normal|demon|captain|prince|princess|king)$/);
            if (m) return { zid: m[1], tier: m[2] };
        }
        return null;
    }

    /* 战斗/图鉴：内联 SVG 直接替换 emoji overlay */
    function portraitFor(enemy) {
        if (!enabled || masterOff()) return null;
        const k = matchKey(enemy);
        return k ? portrait(k.zid, k.tier) : null;
    }

    /* 地图：data-URL 烤成位图（异步、按需），就绪前返回 false 走 emoji */
    function bake(zid, tier) {
        const key = zid + "_" + tier;
        if (bakeCache[key] !== undefined || typeof root.Image !== "function") return;
        bakeCache[key] = null;
        const svg = portrait(zid, tier);
        if (!svg) return;
        const img = new root.Image();
        img.onload = function () {
            /* 烤图分辨率跟着倍率一起升：辰龙画 140px 还按 128 烤＝拉伸糊成一团，其余十一界仍是 128 */
            const px = 128 * scaleFor(zid);
            const c = root.document.createElement("canvas");
            c.width = c.height = px;
            c.getContext("2d").drawImage(img, 0, 0, px, px);
            bakeCache[key] = c;
        };
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    }

    /* 给界面用：这个敌人该放大几倍（没开立绘／认不出生肖阶位都返回 1，即今天的像素） */
    function scaleOf(enemy) {
        if (!enabled || masterOff()) return 1;
        const k = matchKey(enemy);
        return k ? scaleFor(k.zid) : 1;
    }

    /* 旧口径：地图只给王子/公主/王三档画脸，杂兵/妖/队长回 emoji。
       保留是为了兼容既有调用与测试；地图统一形象请走 drawToken。 */
    function drawEntity(ctx, e, cx, cy, size) {
        if (!enabled || masterOff() || e.kind !== "enemy") return false;
        const k = matchKey(e);
        if (!k) return false;
        if (k.tier === "normal" || k.tier === "demon" || k.tier === "captain") return false;
        const c = bakeCache[k.zid + "_" + k.tier];
        if (!c) { bake(k.zid, k.tier); return false; }
        const px = size * scaleFor(k.zid);
        ctx.drawImage(c, cx - px / 2, cy - px / 2, px, px);
        return true;
    }

    /* 新口径：全六档同一套造型，地图与战斗/图鉴不再换画风 */
    function drawToken(ctx, e, cx, cy, size) {
        if (!enabled || masterOff() || !e || e.kind !== "enemy") return false;
        const k = matchKey(e);
        if (!k) return false;
        const c = bakeCache[k.zid + "_" + k.tier];
        if (!c) { bake(k.zid, k.tier); return false; }
        const px = size * scaleFor(k.zid);
        ctx.drawImage(c, cx - px / 2, cy - px / 2, px, px);
        return true;
    }

    function setEnabled(b) { enabled = !!b; }

    root.BossArt = {
        setEnabled, isEnabled: () => enabled,
        portraitFor, portrait, drawEntity, drawToken, SP,
        ART_SCALE, scaleFor, scaleOf
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
