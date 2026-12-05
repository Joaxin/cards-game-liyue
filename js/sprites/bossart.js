/* =========================================================
 * bossart.js — Boss 手绘矢量立绘（十二生肖 × 王子/公主/王）
 * 每个生肖一段物种画法（头廓 + 特征件），阶位差异走三条正交的线：
 *   眼神（王 = 压睑斜细目 + 眉骨，王子/公主 = 圆眼高光）
 *   大氅（back 层，肩线出框 → 半身体量）
 *   冠饰（front 层，按物种 GEAR_FIT 下压收小，不与角/耳叠成三层帽子）
 * 画在毛上的线条一律用 p.ink：王级 fur 已被压暗，再用 p.dark 就等于隐形。
 * 双端接入：战斗/图鉴走内联 SVG（portraitFor），地图走 data-URL 烤进离屏 canvas（drawEntity，懒烘焙）。
 * 降级链：开关关闭 / 烘焙未就绪 / 非 boss 敌 → 一律回 emoji 原链，零风险。
 * 对照验收页已删：仓库与归档区都没有这张页（2026-10-27 实查），口径见 docs/TODO-3-4级整改交接.md
 * ========================================================= */
(function (root) {
    "use strict";

    /* 生肖色板：fur 主毛色 / dark 王级深毛 / muzzle 口鼻浅区 / inner 耳内 / accent 主尾/点缀色 */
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

    /* ---------- 通用件 ---------- */
    /* 左右对称的部件只写左半边，twin() 负责镜像，避免两份手写坐标走偏 */
    const twin = (inner) => `${inner}<g transform="translate(100 0) scale(-1 1)">${inner}</g>`;

    function darken(hex, k) {
        const n = parseInt(hex.slice(1), 16);
        const ch = (sh) => Math.max(0, Math.min(255, Math.round(((n >> sh) & 255) * k)));
        return "#" + [ch(16), ch(8), ch(0)].map((v) => v.toString(16).padStart(2, "0")).join("");
    }

    /* 王级把 fur 压暗一档，所以「画在毛上的线条」一律不能用 p.dark（会和毛色同色消失）
       统一走 p.ink：由 portrait() 按阶位算出的描线色 */
    function inkOf(p, tier) { return darken(p.dark, tier === "king" ? 0.5 : 0.78); }

    /* 眼睛分阶位：王子/公主 = 圆眼 + 白高光（稚气），王 = 上睑下压的斜细目 + 无高光 + 眉骨投影 */
    function eyes(tier, o) {
        o = o || {};
        const cy = o.cy || 54, r = o.r || 3.2, gap = o.gap || 9, lx = 50 - gap, ex = o.extra || "";
        /* 妖：窄斜眼 + 红瞳 + 倒八怒眉（内端低压）——与王的"压睑细目去高光"是两种不同的"不好惹" */
        if (tier === "demon") {
            const w = +(r * 1.45).toFixed(2), hh = +(r * 0.6).toFixed(2);
            const one = `
                <path d="M${lx - w},${(cy - hh - 3.2).toFixed(1)} L${lx + w * 0.92},${(cy - hh - 0.6).toFixed(1)}" stroke="#7f1d1d" stroke-width="2.3" stroke-linecap="round" fill="none"/>
                <ellipse cx="${lx}" cy="${cy}" rx="${w}" ry="${hh}" fill="#0b1220"/>
                <circle cx="${(lx + 0.4).toFixed(1)}" cy="${(cy + 0.1).toFixed(1)}" r="${(r * 0.4).toFixed(1)}" fill="#ef4444"/>`;
            return twin(one) + ex;
        }
        if (tier !== "king") {
            const hl = (r * 0.31).toFixed(1);
            return `<circle cx="${lx}" cy="${cy}" r="${r}" fill="#1f2937"/><circle cx="${50 + gap}" cy="${cy}" r="${r}" fill="#1f2937"/>
                <circle cx="${lx + 1}" cy="${cy - 1}" r="${hl}" fill="#fff"/><circle cx="${50 + gap + 1}" cy="${cy - 1}" r="${hl}" fill="#fff"/>${ex}`;
        }
        const w = +(r * 2.1).toFixed(2), half = +(r * 1.15).toFixed(2), bh = Math.min(half, 3.8);
        const one = `
            <path d="M${(lx - w).toFixed(1)},${(cy - half).toFixed(1)} L${(lx + w * 0.72).toFixed(1)},${(cy - half * 0.28).toFixed(1)} L${(lx + w * 0.6).toFixed(1)},${(cy + half).toFixed(1)} L${(lx - w * 0.86).toFixed(1)},${(cy + half * 0.42).toFixed(1)} Z" fill="#e9eef5" opacity="0.94"/>
            <ellipse cx="${(lx + 0.4).toFixed(1)}" cy="${(cy + 0.9).toFixed(1)}" rx="${(r * 0.66).toFixed(1)}" ry="${(r * 0.86).toFixed(1)}" fill="#0b1220"/>
            <path d="M${(lx - w).toFixed(1)},${(cy - half).toFixed(1)} L${(lx + w * 0.72).toFixed(1)},${(cy - half * 0.28).toFixed(1)}" stroke="#0b1220" stroke-width="2.3" stroke-linecap="round" fill="none"/>
            <path d="M${(lx - w * 0.86).toFixed(1)},${(cy + half * 0.42).toFixed(1)} L${(lx + w * 0.6).toFixed(1)},${(cy + half).toFixed(1)}" stroke="#0b1220" stroke-width="1.1" opacity="0.7" fill="none"/>
            <path d="M${(lx - w - 1).toFixed(1)},${(cy - bh * 3).toFixed(1)} L${(lx + w * 0.8).toFixed(1)},${(cy - bh * 1.2).toFixed(1)} L${(lx + w * 0.7).toFixed(1)},${(cy - bh * 0.72).toFixed(1)} L${(lx - w - 1).toFixed(1)},${(cy - bh * 2.05).toFixed(1)} Z" fill="#0b1220" opacity="0.9"/>`;
        return twin(one) + ex;
    }

    /* 大氅：肩线一直出到画框底（半身体量），领口 V 与内衬滚边在头下露出 */
    function mantle(color, trim) {
        return `
            <path d="M4,101 C8,83 25,72 40,71 L50,84 L60,71 C75,72 92,83 96,101 Z" fill="${color}" opacity="0.95"/>
            <path d="M40,71 L50,84 L60,71 L60,77 L50,90 L40,77 Z" fill="${trim}" opacity="0.85"/>
            <path d="M13,101 C17,87 27,78 37,75 M87,101 C83,87 73,78 63,75" stroke="${trim}" stroke-width="1.6" fill="none" opacity="0.45"/>
            <circle cx="50" cy="94" r="3.2" fill="${trim}" stroke="#7c2d12" stroke-width="0.7"/>`;
    }

    const outline = (color) => `<circle cx="50" cy="55" r="46" fill="none" stroke="${color}" stroke-width="1.5" opacity="0.28"/>`;

    const whiskers = (color) =>
        `<path d="M31,60 L15,56 M31,65 L15,68 M69,60 L85,56 M69,65 L85,68" stroke="${color}" stroke-width="1.2" opacity="0.7" fill="none"/>`;

    /* 啮齿/猫狗系共用的两颗门牙 */
    const buckTeeth = `<path d="M46,70 h3.5 v5 h-3.5z M50.5,70 h3.5 v5 h-3.5z" fill="#fff" stroke="#cbd5e1" stroke-width="0.5"/>`;

    /* 鳞甲带：一排开口向上的小弧，压在额/颊上，用来打破"整块平涂" */
    function scales(x, y, cols, color, step) {
        const s = step || 5;
        let out = "";
        for (let i = 0; i < cols; i++) out += `M${x + i * s},${y} q${s / 2},-3.6 ${s},0`;
        return `<path d="${out}" stroke="${color}" stroke-width="1.1" fill="none" opacity="0.5"/>`;
    }

    /* ---------- 12 物种头像：draw(p) 返回头肩部件（不含挂饰），基础颈尖统一在 y≈78 ---------- */
    const species = {
        rat: (p, tier) => ({
            ears: `<circle cx="27" cy="31" r="15" fill="${p.fur}"/><circle cx="27" cy="31" r="8.3" fill="${p.inner}"/>
                   <circle cx="73" cy="31" r="15" fill="${p.fur}"/><circle cx="73" cy="31" r="8.3" fill="${p.inner}"/>`,
            head: `<ellipse cx="50" cy="57" rx="25" ry="23" fill="${p.fur}"/>
                   <ellipse cx="50" cy="67" rx="13" ry="9" fill="${p.muzzle}"/>`,
            face: `${eyes(tier)}<circle cx="50" cy="63" r="3" fill="#f472b6"/>${buckTeeth}${whiskers(p.accent)}`,
        }),
        ox: (p, tier) => ({
            /* 牛角：由头后伸出，王冠压在其上 */
            ears: `<path d="M31,42 C16,36 14,22 23,13 C25,24 31,30 38,34 Z" fill="${p.accent}" stroke="#94a3b8" stroke-width="0.8"/>
                   <path d="M69,42 C84,36 86,22 77,13 C75,24 69,30 62,34 Z" fill="${p.accent}" stroke="#94a3b8" stroke-width="0.8"/>
                   <ellipse cx="22" cy="46" rx="6" ry="4" fill="${p.fur}"/><ellipse cx="78" cy="46" rx="6" ry="4" fill="${p.fur}"/>`,
            head: `<ellipse cx="50" cy="55" rx="26" ry="22" fill="${p.fur}"/>
                   <ellipse cx="50" cy="69" rx="16" ry="10" fill="${p.muzzle}"/>`,
            face: `<ellipse cx="44" cy="69" rx="2.4" ry="3" fill="${p.ink}"/><ellipse cx="56" cy="69" rx="2.4" ry="3" fill="${p.ink}"/>${eyes(tier)}
                   <path d="M38,78 Q50,84 62,78" stroke="${p.ink}" stroke-width="2" fill="none"/>`,
        }),
        tiger: (p, tier) => {
            /* 额头「王」字：浅色描边打底 + 近黑线条，压到冠沿之下才不会被王冠吃掉 */
            const wang = "M42.5,33.5 h15 M43,37.8 h14 M42,42.2 h16 M50,32.5 v11";
            const ruff = `<path d="M26,58 C17,62 14,71 18,79 C22,73 26,67 29,60 Z" fill="${p.dark}"/>`;
            return {
                ears: `<circle cx="28" cy="31" r="12" fill="${p.fur}"/><circle cx="28" cy="31" r="6" fill="${p.inner}"/>
                       <circle cx="72" cy="31" r="12" fill="${p.fur}"/><circle cx="72" cy="31" r="6" fill="${p.inner}"/>`,
                head: `<ellipse cx="50" cy="58" rx="26" ry="22" fill="${p.fur}"/>
                       ${twin(ruff)}
                       <ellipse cx="50" cy="69" rx="16" ry="10.5" fill="${p.muzzle}"/>
                       <path d="${wang}" stroke="${p.muzzle}" stroke-width="5" fill="none" opacity="0.6" stroke-linecap="round"/>
                       <path d="${wang}" stroke="#111827" stroke-width="2.4" fill="none" stroke-linecap="round"/>
                       <path d="M30,52 l-8,-3 M30,58 h-9 M70,52 l8,-3 M70,58 h9" stroke="${p.ink}" stroke-width="2.4" stroke-linecap="round" fill="none"/>`,
                face: `<path d="M45,63 h10 l-5,5 Z" fill="#f472b6" stroke="${p.ink}" stroke-width="0.7"/>
                       <path d="M50,68 v3.5 M41,73.5 Q50,78 59,73.5" stroke="${p.ink}" stroke-width="1.8" fill="none"/>
                       <path d="M43,72 l2.8,5 l1.6,-5 Z M57,72 l-2.8,5 l-1.6,-5 Z" fill="#fff" stroke="#94a3b8" stroke-width="0.5"/>
                       ${whiskers("#e2e8f0")}${eyes(tier)}`,
            };
        },
        rabbit: (p, tier) => ({
            ears: `<ellipse cx="34" cy="21" rx="7" ry="19" fill="${p.fur}" transform="rotate(-7 34 21)"/>
                   <ellipse cx="34" cy="22" rx="3.6" ry="13" fill="${p.inner}" transform="rotate(-7 34 22)"/>
                   <ellipse cx="66" cy="21" rx="7" ry="19" fill="${p.fur}" transform="rotate(7 66 21)"/>
                   <ellipse cx="66" cy="22" rx="3.6" ry="13" fill="${p.inner}" transform="rotate(7 66 22)"/>`,
            head: `<ellipse cx="50" cy="59" rx="24" ry="22" fill="${p.fur}"/>
                   <ellipse cx="50" cy="68" rx="13" ry="9" fill="${p.muzzle}"/>`,
            face: `<circle cx="50" cy="64" r="2.8" fill="#f472b6"/>
                   <path d="M50,66.5 v3 M46,72 Q50,75 54,72" stroke="#9aa4b2" stroke-width="1.4" fill="none"/>${whiskers("#b6bfca")}${eyes(tier)}`,
        }),
        snake: (p, tier) => ({
            /* 无耳：兜颈扇边代替，侧鳞点缀 */
            ears: `<ellipse cx="50" cy="56" rx="36" ry="30" fill="${p.dark}" opacity="0.5"/>
                   <circle cx="21" cy="52" r="2.6" fill="${p.dark}" opacity="0.7"/><circle cx="21" cy="62" r="2.6" fill="${p.dark}" opacity="0.7"/>
                   <circle cx="79" cy="52" r="2.6" fill="${p.dark}" opacity="0.7"/><circle cx="79" cy="62" r="2.6" fill="${p.dark}" opacity="0.7"/>`,
            head: `<ellipse cx="50" cy="57" rx="27" ry="21" fill="${p.fur}"/>
                   <ellipse cx="50" cy="66" rx="14" ry="8" fill="${p.muzzle}" opacity="0.85"/>`,
            face: `${eyes(tier, { extra: `<ellipse cx="41" cy="54" rx="1.1" ry="2.9" fill="#fde047"/><ellipse cx="59" cy="54" rx="1.1" ry="2.9" fill="#fde047"/>` })}
                   <path d="M36,67 Q50,74 64,67" stroke="${p.ink}" stroke-width="1.6" fill="none"/>
                   <path d="M50,72 L50,81 M50,81 L46,87 M50,81 L54,87" stroke="#ef4444" stroke-width="1.6" fill="none"/>`,
        }),
        horse: (p, tier) => ({
            ears: `<path d="M30,40 L26,18 L41,33 Z" fill="${p.fur}"/><path d="M70,40 L74,18 L59,33 Z" fill="${p.fur}"/>`,
            head: `<path d="M27,50 C27,35 37,30 50,30 C63,30 73,35 73,50 L70,70 C68,80 60,84 50,84 C40,84 32,80 30,70 Z" fill="${p.fur}"/>
                   <path d="M29,28 Q50,16 73,26 L63,35 Q50,28 37,35 Z" fill="${p.dark}"/>
                   <ellipse cx="50" cy="73" rx="14" ry="10" fill="${p.muzzle}"/>`,
            face: `${eyes(tier, { cy: 52, gap: 10, r: 4.2 })}
                   <ellipse cx="44" cy="75" rx="2.2" ry="3" fill="${p.ink}"/><ellipse cx="56" cy="75" rx="2.2" ry="3" fill="${p.ink}"/>
                   <path d="M42,82 Q50,86 58,82" stroke="${p.ink}" stroke-width="1.6" fill="none"/>`,
        }),
        sheep: (p, tier) => ({
            ears: `<ellipse cx="22" cy="58" rx="9" ry="5.5" fill="${p.muzzle}" transform="rotate(22 22 58)"/>
                   <ellipse cx="78" cy="58" rx="9" ry="5.5" fill="${p.muzzle}" transform="rotate(-22 78 58)"/>`,
            head: `<ellipse cx="50" cy="59" rx="21" ry="19" fill="${p.muzzle}"/>
                   <circle cx="29" cy="42" r="9" fill="${p.fur}"/><circle cx="41" cy="34" r="10" fill="${p.fur}"/>
                   <circle cx="53" cy="32" r="10" fill="${p.fur}"/><circle cx="65" cy="36" r="9" fill="${p.fur}"/>
                   <circle cx="72" cy="46" r="8" fill="${p.fur}"/><circle cx="27" cy="53" r="8" fill="${p.fur}"/>
                   <circle cx="74" cy="56" r="7" fill="${p.fur}"/>`,
            face: `<circle cx="50" cy="63" r="2.8" fill="${p.ink}"/>
                   <path d="M46,70 Q50,73 54,70" stroke="${p.ink}" stroke-width="1.4" fill="none"/>${eyes(tier)}`,
        }),
        monkey: (p, tier) => ({
            ears: `<circle cx="22" cy="55" r="9" fill="${p.fur}"/><circle cx="22" cy="55" r="4.5" fill="${p.muzzle}"/>
                   <circle cx="78" cy="55" r="9" fill="${p.fur}"/><circle cx="78" cy="55" r="4.5" fill="${p.muzzle}"/>`,
            head: `<ellipse cx="50" cy="55" rx="24" ry="22" fill="${p.fur}"/>
                   <path d="M32,55 Q32,42 43,42 Q50,46 57,42 Q68,42 68,55 Q68,72 50,76 Q32,72 32,55 Z" fill="${p.muzzle}"/>`,
            face: `<circle cx="50" cy="61" r="2.4" fill="${p.accent}"/>
                   <path d="M44,67 Q50,71 56,67" stroke="${p.accent}" stroke-width="1.6" fill="none"/>${eyes(tier)}`,
        }),
        chicken: (p, tier) => ({
            ears: `<path d="M42,30 Q40,20 45,18 Q46,25 48,22 Q50,14 53,18 Q53,25 56,22 Q60,16 61,23 Q60,30 55,33 Z" fill="${p.accent}"/>`,
            head: `<circle cx="50" cy="55" r="24" fill="${p.fur}"/>
                   <path d="M30,55 Q24,62 28,70 Q34,66 36,58 Z" fill="${p.fur}"/><path d="M70,55 Q76,62 72,70 Q66,66 64,58 Z" fill="${p.fur}"/>`,
            face: `<path d="M42,60 L58,60 L50,71 Z" fill="${p.muzzle}" stroke="#ea580c" stroke-width="0.8"/>
                   <path d="M43,63 Q50,70 57,63 Q55,76 50,76 Q45,76 43,63 Z" fill="${p.accent}" opacity="0.9"/>
                   ${eyes(tier, { cy: 50 })}`,
        }),
        dog: (p, tier) => ({
            ears: `<path d="M28,38 C15,38 13,60 22,70 C29,64 31,48 35,42 Z" fill="${p.dark}"/>
                   <path d="M72,38 C85,38 87,60 78,70 C71,64 69,48 65,42 Z" fill="${p.dark}"/>`,
            head: `<ellipse cx="50" cy="57" rx="24" ry="22" fill="${p.fur}"/>
                   <ellipse cx="50" cy="68" rx="13" ry="9" fill="${p.muzzle}"/>`,
            face: `<ellipse cx="50" cy="63" rx="4.4" ry="3.2" fill="#1f2937"/>
                   <path d="M50,66 v4 M43,73 Q50,78 57,73" stroke="#1f2937" stroke-width="1.4" fill="none"/>${eyes(tier)}`,
        }),
        pig: (p, tier) => ({
            ears: `<path d="M31,41 L24,22 L43,34 Z" fill="${p.fur}"/><path d="M69,41 L76,22 L57,34 Z" fill="${p.fur}"/>`,
            head: `<circle cx="50" cy="57" r="25" fill="${p.fur}"/>`,
            face: `<ellipse cx="50" cy="66" rx="12" ry="8.5" fill="${p.inner}"/>
                   <ellipse cx="45.5" cy="66" rx="1.8" ry="2.8" fill="${p.ink}"/><ellipse cx="54.5" cy="66" rx="1.8" ry="2.8" fill="${p.ink}"/>
                   <path d="M36,73 C33,67 32,64 33,61 L38,69 Z" fill="${p.accent}"/><path d="M64,73 C67,67 68,64 67,61 L62,69 Z" fill="${p.accent}"/>${eyes(tier)}`,
        }),
        dragon: (p, tier) => {
            const HORN = "#dcc795", HORN_D = "#8a6a34";
            /* 鹿角：主干 + 两分叉，双描边出骨质的圆润感（原来是一对金色锯齿，叠在王冠上像三顶帽子） */
            const antler = `<path d="M35,38 C29,28 31,17 40,9 M33,26 C26,22 21,22 17,25 M37,17 C34,11 30,9 26,10" stroke="${HORN_D}" stroke-width="5.8" fill="none" stroke-linecap="round"/>
                <path d="M35,38 C29,28 31,17 40,9 M33,26 C26,22 21,22 17,25 M37,17 C34,11 30,9 26,10" stroke="${HORN}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`;
            const fin = `<path d="M29,46 C19,47 13,53 12,61 C19,59 25,54 31,52 Z" fill="${p.accent}" opacity="0.92"/>`;
            const mane = `<path d="M30,58 C20,59 14,66 12,75 C18,71 23,70 27,72 C21,77 18,83 18,90 C24,83 28,75 32,70 Z" fill="${p.accent}" opacity="0.85"/>`;
            /* 龙须：粗而下坠的主须 + 一副细副须，从吻角长出去，不再是一根甩出去的面条 */
            const whisker = `<path d="M40,67 C26,70 16,80 11,95" stroke="#f8fafc" stroke-width="2.8" fill="none" stroke-linecap="round" opacity="0.95"/>
                <path d="M40,71 C30,76 24,84 22,93" stroke="#f8fafc" stroke-width="1.5" fill="none" stroke-linecap="round" opacity="0.6"/>`;
            const scaleRow = (y, cols) => { let d = ""; for (let i = 0; i < cols; i++) d += `M${26 + i * 4.6},${y} q2.3,-3.4 4.6,0`; return `<path d="${d}" stroke="${p.ink}" stroke-width="1.1" fill="none" opacity="0.55"/>`; };
            return {
                ears: twin(antler) + twin(fin) + twin(mane),
                /* 头廓去圆化：宽额 + 收颊 + 一路收到吻端的长脸，不再是"圆脸贴一块浅色椭圆" */
                head: `<path d="M26,48 C26,32 36,24 50,24 C64,24 74,32 74,48 L71,57 C69,62 65,64 63,67 L62,80 C60,87 40,87 38,80 L37,67 C35,64 31,62 29,57 Z" fill="${p.fur}"/>
                       <path d="M42,59 L58,59 L56,79 L44,79 Z" fill="${p.muzzle}" opacity="0.95"/>
                       <path d="M50,59 L50,79" stroke="${p.ink}" stroke-width="1" opacity="0.3" fill="none"/>
                       ${twin(scaleRow(47, 4))}${twin(scaleRow(53, 3))}`,
                face: `<ellipse cx="45.6" cy="75" rx="2.4" ry="1.4" fill="${p.ink}" transform="rotate(-18 45.6 75)"/>
                       <ellipse cx="54.4" cy="75" rx="2.4" ry="1.4" fill="${p.ink}" transform="rotate(18 54.4 75)"/>
                       <path d="M40,79 Q50,84 60,79 Q57,88 50,88 Q43,88 40,79 Z" fill="#4c0f0f"/>
                       <path d="M43.5,80.4 l2.6,5.6 l1.6,-5.7 Z M56.5,80.4 l-2.6,5.6 l-1.6,-5.7 Z" fill="#fff" stroke="#cbd5e1" stroke-width="0.4"/>
                       <path d="M46,87.4 l1.2,-3.4 l1.7,3.3 Z M54,87.4 l-1.2,-3.4 l-1.7,3.3 Z" fill="#fff" opacity="0.95"/>
                       <path d="M48.4,87.6 Q50,90.4 51.6,87.6 Z" fill="#ef4444"/>
                       <path d="M46,86 C44,91 44,95 45.5,99 M54,86 C56,91 56,95 54.5,99 M50,87 L50,99" stroke="#e2e8f0" stroke-width="1.3" fill="none" opacity="0.7"/>
                       ${twin(whisker)}
                       ${eyes(tier, { extra: twin(`<ellipse cx="41" cy="54" rx="1.3" ry="3.1" fill="#7c2d12"/>`) })}`,
            };
        },
    };

    /* ---------- 阶位挂饰：back = 大氅（画在头肩之前，所以是"身子"），front = 冠饰（画在最上） ---------- */
    /* 鹿角/牛角/长耳会和王冠抢头顶：按物种把冠下压、收小，避免"三层帽子"叠在一起 */
    const GEAR_FIT = { dragon: { dy: 4, s: 0.74 }, tiger: { dy: -5, s: 0.96 }, ox: { dy: 3, s: 0.9 }, rabbit: { dy: 4, s: 0.92 }, horse: { dy: 5, s: 0.94 } };
    function gear(zid, inner) {
        const f = GEAR_FIT[zid] || {};
        const s = f.s || 1, dy = f.dy || 0;
        if (s === 1 && !dy) return inner;
        return `<g transform="translate(0 ${dy}) translate(50 40) scale(${s}) translate(-50 -40)">${inner}</g>`;
    }
    const jewelOf = (p) => (p.accent === "#64748b" ? "#a78bfa" : p.accent);

    const ornaments = {
        /* 普通：裸头无饰；妖：头后一团妖气红晕（愤怒眼/眉在 eyes() 里按 cy 跟位）；队长：颈下一面护喉（避开额饰/角/虎字，不与头顶抢位） */
        normal:  { back: () => "", front: () => "" },
        demon:   { back: () => `<ellipse cx="50" cy="56" rx="41" ry="39" fill="#dc2626" opacity="0.13"/>`, front: () => "" },
        captain: { back: () => "", front: () => `<path d="M37,79 Q50,85 63,79 L61,88 Q50,92 39,88 Z" fill="#334155" opacity="0.92" stroke="#fbbf24" stroke-width="0.9"/>` },
        prince: {
            back: () => mantle("#6d28d9", "#a78bfa"),
            front: (p, zid) => gear(zid, `
                <path d="M33,37 L37,23 L44,32 L50,19 L56,32 L63,23 L67,37 Q50,31 33,37 Z" fill="#fbbf24" stroke="#b45309" stroke-width="1.2"/>
                <circle cx="50" cy="25" r="2.4" fill="${jewelOf(p)}"/>`) +
                `<path d="M37,48 L45,46 M63,48 L55,46" stroke="#374151" stroke-width="1.6" fill="none"/>`,
        },
        princess: {
            back: () => mantle("#9d174d", "#f9a8d4"),
            front: (p, zid) => gear(zid, `
                <path d="M34,35 Q50,25 66,35 L64,39 Q50,31 36,39 Z" fill="#fde047" stroke="#ca8a04" stroke-width="1"/>
                <circle cx="50" cy="30" r="2.6" fill="#f472b6"/>`) +
                /* 步摇：两串垂在脸侧的珠链，把公主的剪影加宽，和王子/王一眼分开 */
                twin(`<path d="M34,37 L31,48" stroke="#fde047" stroke-width="1.2" fill="none"/><circle cx="31" cy="50.5" r="2.1" fill="#f472b6"/>`) +
                `<path d="M37,49 l-3,-2 M41,47.5 l0,-3 M45,49 l3,-2 M55,49 l-3,-2 M59,47.5 l0,-3 M63,49 l3,-2" stroke="#1f2937" stroke-width="1" fill="none"/>
                 <circle cx="35" cy="61" r="3.5" fill="#f9a8d4" opacity="0.55"/><circle cx="65" cy="61" r="3.5" fill="#f9a8d4" opacity="0.55"/>`,
        },
        king: {
            back: () => mantle("#991b1b", "#fbbf24"),
            front: (p, zid) => gear(zid, `
                <path d="M30,38 L34,20 L42,30 L50,15 L58,30 L66,20 L70,38 Q50,31 30,38 Z" fill="#facc15" stroke="#92400e" stroke-width="1.4"/>
                <circle cx="50" cy="21" r="2.8" fill="#ef4444"/><circle cx="38" cy="27" r="1.8" fill="#38bdf8"/><circle cx="62" cy="27" r="1.8" fill="#4ade80"/>
                <path d="M31,38 L29,53 M69,38 L71,53" stroke="#facc15" stroke-width="1.3" stroke-dasharray="2 2.6" fill="none" opacity="0.85"/>`) +
                `<path d="M62,58 L68,68" stroke="#ef4444" stroke-width="1.6" opacity="0.85" fill="none"/>
                 ${zid === "dragon" ? "" : `<path d="M44,80 Q50,86 56,80 Q50,92 44,80" fill="#e5e7eb" opacity="0.9"/>`}`,
        },
    };

    /* 「龙的大小」倍率表——唯一数据源。地图上的王脸、战斗卡立绘、图鉴头像三处都从这一张取号，
       免得只放大一处出现「地图上巨龙、进战斗缩回原形」。没列出的生肖＝1（其余十一界一个像素不改）。
       兜底取 max(1,…)：误写成 0 或负数会把脸抹平，宁可当没填。 */
    const ART_SCALE = { dragon: 2 };
    const scaleFor = (zid) => Math.max(1, Number(ART_SCALE[zid]) || 1);

    const wrap = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${body}</svg>`;

    /* 王用深色毛显威严：把色板整体压暗一档再喂给 species 画法；大氅在头前、冠饰最后叠 */
    const artCache = {};
    function portrait(zid, tier) {
        const key = zid + "_" + tier;
        if (artCache[key]) return artCache[key];
        const p = SP[zid], s = species[zid], o = ornaments[tier];
        if (!p || !s || !o) return null;
        const pal = Object.assign({}, p, { ink: inkOf(p, tier) });
        if (tier === "king") pal.fur = p.dark;
        if (tier === "demon") { pal.fur = darken(p.fur, 0.8); pal.ink = darken(p.dark, 0.55); }
        const f = s(pal, tier);
        const svg = wrap(outline(p.dark) + o.back(pal, zid) + f.ears + f.head + f.face + o.front(pal, zid, tier));
        artCache[key] = svg;
        return svg;
    }

    const bakeCache = {};
    let enabled = false;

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
        if (!enabled) return null;
        const k = matchKey(enemy);
        return k ? portrait(k.zid, k.tier) : null;
    }

    /* 地图：data-URL 烤成位图（异步、按需），就绪前 drawEntity 返回 false 走 emoji */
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
        if (!enabled) return 1;
        const k = matchKey(enemy);
        return k ? scaleFor(k.zid) : 1;
    }

    function drawEntity(ctx, e, cx, cy, size) {
        if (!enabled || e.kind !== "enemy") return false;
        const k = matchKey(e);
        if (!k) return false;
        /* 地图：只给王子/公主/王三档手绘；杂兵/妖/队长维持 emoji——界兽、道具、NPC 也都是 emoji，
           地图要的是同一套语言，且 22px 的手绘脸可读性差（战斗/图鉴才全 6 档，见 portraitFor） */
        if (k.tier === "normal" || k.tier === "demon" || k.tier === "captain") return false;
        const c = bakeCache[k.zid + "_" + k.tier];
        if (!c) { bake(k.zid, k.tier); return false; }
        const px = size * scaleFor(k.zid);
        ctx.drawImage(c, cx - px / 2, cy - px / 2, px, px);
        return true;
    }

    function setEnabled(b) { enabled = !!b; }

    root.BossArt = {
        setEnabled, isEnabled: () => enabled,
        portraitFor, portrait, drawEntity, SP,
        ART_SCALE, scaleFor, scaleOf
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
