/* =========================================================
 * cardart.js — 卡面图形：流派 × 稀有度，一套「灯下剪纸」笔法
 *
 * 口径：
 *   流派 = GameData.cardSchool(card) 的十派（单一真源，这里只读不抄）；
 *   稀有度 = white / blue / purple / orange 四档层级。
 * 卡面由三件构成，任何一张都能一眼读出「哪一派 + 哪一档」：
 *   ① 边框（稀有度层级）：白＝单墨线；蓝＝石青双线 + 四角点；紫＝黛色回纹角 + 内发光；
 *      橙＝古铜金线 + 角花 + 朱印 + 金晕。
 *   ② 底纹（流派）：低透明度铺在画心，稀有度越高铺得越满。
 *   ③ 主符号（流派）：一枚剪纸符号，墨线勾边 + 稀有度点睛色。
 * 零外部素材：全部 SVG 字符串，缩放不糊。
 * emoji 仍是默认兜底：本模块缺席、或 uiOpts.cardArt === false 时，face() 返回空串，
 * 调用方原样显示卡面 emoji。
 * ========================================================= */
(function (root) {
    "use strict";

    const INK = "#1b1815";
    const PAPER = "#f5efe1";

    /* 稀有度层级：色 + 边框层数 + 底纹浓度 + 光晕 */
    const RARITY = {
        white:  { line: "#8a8177", tint: "#f5efe1", frame: 1, pattern: 0.00, glow: 0, seal: false },
        blue:   { line: "#2e6b8a", tint: "#dce9ee", frame: 2, pattern: 0.16, glow: 0, seal: false },
        purple: { line: "#5b4b8a", tint: "#e3dff0", frame: 3, pattern: 0.24, glow: 1, seal: false },
        orange: { line: "#b08a3e", tint: "#f7e6d2", frame: 4, pattern: 0.30, glow: 2, seal: true }
    };

    /* 十派底纹：每个返回一段 d 串（画心 4..44 范围内），由调用方按浓度上色 */
    const PATTERN = {
        atk:     () => "M6,40 L18,8 M14,42 L26,10 M22,42 L34,10 M30,42 L42,10",
        arts:    () => "M10,14 q6,-6 12,0 q6,6 12,0 M10,26 q6,-6 12,0 q6,6 12,0 M10,38 q6,-6 12,0 q6,6 12,0",
        pierce:  () => "M24,4 L20,18 L28,22 L22,44 M8,24 L40,24",
        truex:   () => "M12,10 v6 M9,13 h6 M34,10 v6 M31,13 h6 M12,32 v6 M9,35 h6 M34,32 v6 M31,35 h6",
        payoff:  () => "M24,6 a18,18 0 0 1 0,36 a18,18 0 0 1 0,-36 M24,13 a11,11 0 0 1 0,22 a11,11 0 0 1 0,-22",
        debuff:  () => "M10,12 a2,2 0 1 0 0.1,0 M22,8 a2,2 0 1 0 0.1,0 M36,14 a2,2 0 1 0 0.1,0 M14,28 a2,2 0 1 0 0.1,0 M28,24 a2,2 0 1 0 0.1,0 M38,32 a2,2 0 1 0 0.1,0 M20,40 a2,2 0 1 0 0.1,0 M32,42 a2,2 0 1 0 0.1,0",
        guard:   () => "M6,12 h6 v-6 h6 v6 h6 v-6 h6 v6 h6 v-6 h6 v6 M6,38 h36",
        sustain: () => "M6,16 q6,-5 12,0 q6,5 12,0 q6,-5 12,0 M6,26 q6,-5 12,0 q6,5 12,0 q6,-5 12,0 M6,36 q6,-5 12,0 q6,5 12,0 q6,-5 12,0",
        hand:    () => "M10,10 h12 v18 h-12z M18,16 h12 v18 h-12z M26,22 h12 v18 h-12z",
        seal:    () => "M6,6 h36 v36 h-36z M14,6 v36 M24,6 v36 M34,6 v36 M6,14 h36 M6,24 h36 M6,34 h36",
        perm:    () => "M24,4 L26,22 L44,24 L26,26 L24,44 L22,26 L4,24 L22,22 Z"
    };

    /* 十派主符号：返回 { d: 色块路径, l: 线条路径, fill: 是否用点睛色填充 } */
    const EMBLEM = {
        /* 直伤：一柄斜刀 + 一道锋痕 */
        atk: () => ({
            blocks: [
                { d: "M13,35 L29,11 L36,13 L19,38 Z", color: "#e2e8f0" },
                { d: "M10,33 L19,41 L16,44 L7,36 Z", color: "#8a8177" }
            ],
            lines: ["M8,14 C16,9 27,9 36,14"]
        }),
        /* 法术：一枚宝珠 + 云雷纹 */
        arts: () => ({
            blocks: [{ d: "M24,10 a14,14 0 1 0 0.1,0 Z", color: "tint" }],
            lines: ["M24,16 q6,0 6,6 q0,6 -6,6 q-8,0 -8,-8 q0,-9 9,-9", "M12,38 q6,4 12,0 q6,-4 12,0"]
        }),
        /* 破防：一面裂开的盾 + 一支穿过去的箭 */
        pierce: () => ({
            blocks: [
                { d: "M12,10 L24,6 L36,10 L36,24 C36,33 30,39 24,42 C18,39 12,33 12,24 Z", color: "tint" }
            ],
            lines: ["M24,6 L21,20 L27,24 L23,42", "M6,30 L42,18", "M36,16 L42,18 L38,24"]
        }),
        /* 真伤：十字星芒 + 一滴血 */
        truex: () => ({
            blocks: [
                { d: "M24,6 L27,21 L42,24 L27,27 L24,42 L21,27 L6,24 L21,21 Z", color: "tint" },
                { d: "M24,28 C21,33 20,35 20,37 a4,4 0 0 0 8,0 C28,35 27,33 24,28 Z", color: "#c1272d" }
            ],
            lines: []
        }),
        /* 集火：靶环 + 准星 */
        payoff: () => ({
            blocks: [{ d: "M24,9 a15,15 0 1 0 0.1,0 Z", color: "tint" }],
            lines: ["M24,15 a9,9 0 1 0 0.1,0", "M24,4 v8 M24,36 v8 M4,24 h8 M36,24 h8"]
        }),
        /* 上负面：毒雾 + 三滴 */
        debuff: () => ({
            blocks: [
                { d: "M10,22 q7,-8 14,0 q7,8 14,0 q-2,10 -14,10 q-12,0 -14,-10 Z", color: "tint" },
                { d: "M16,30 C14,34 13,35 13,37 a3,3 0 0 0 6,0 C19,35 18,34 16,30 Z", color: "#4a7c59" },
                { d: "M25,32 C23,36 22,37 22,39 a3,3 0 0 0 6,0 C28,37 27,36 25,32 Z", color: "#4a7c59" },
                { d: "M33,30 C31,34 30,35 30,37 a3,3 0 0 0 6,0 C36,35 35,34 33,30 Z", color: "#4a7c59" }
            ],
            lines: ["M14,16 q5,-6 10,0 q5,6 10,0"]
        }),
        /* 铁壁：城垛盾 */
        guard: () => ({
            blocks: [{ d: "M10,12 h6 v5 h5 v-5 h6 v5 h5 v-5 h6 v14 C38,32 32,38 24,42 C16,38 10,32 10,26 Z", color: "tint" }],
            lines: ["M24,12 v30", "M14,26 h20"]
        }),
        /* 续航：莲瓣 */
        sustain: () => ({
            blocks: [
                { d: "M24,8 C29,16 29,26 24,34 C19,26 19,16 24,8 Z", color: "tint" },
                { d: "M24,34 C18,32 12,26 11,18 C18,20 23,26 24,34 Z", color: "tint" },
                { d: "M24,34 C30,32 36,26 37,18 C30,20 25,26 24,34 Z", color: "tint" }
            ],
            lines: ["M12,40 q12,4 24,0"]
        }),
        /* 手牌：三张叠牌 */
        hand: () => ({
            blocks: [
                { d: "M10,12 h14 v20 h-14z", color: "#f5efe1" },
                { d: "M17,16 h14 v20 h-14z", color: "tint" },
                { d: "M24,20 h14 v20 h-14z", color: "#f5efe1" }
            ],
            lines: ["M28,26 h6 M28,31 h6"]
        }),
        /* 封技：一把锁 */
        seal: () => ({
            blocks: [{ d: "M11,21 h26 v19 h-26z", color: "tint" }],
            lines: ["M15,21 v-6 a9,9 0 0 1 18,0 v6", "M24,27 v7"]
        }),
        /* 永久：星芒 + 一枚印 */
        perm: () => ({
            blocks: [
                { d: "M24,5 L27,20 L42,23 L27,26 L24,41 L21,26 L6,23 L21,20 Z", color: "#facc15" },
                { d: "M31,29 h11 v11 h-11z", color: "#c1272d" }
            ],
            lines: ["M34,33 h5 M34,36 h5"]
        })
    };

    function schoolOf(card) {
        const gd = root.GameData;
        return gd && gd.cardSchool ? gd.cardSchool(card) : "atk";
    }

    function enabled() {
        const o = root.uiOpts;
        /* 👑 手绘总开关：关掉后卡面手绘一律退回 emoji（与敌人／地图／场景同一把闸） */
        if (o && o.bossArt === false) return false;
        return !(o && o.cardArt === false);
    }

    /* 边框：稀有度层级 */
    function frame(r) {
        let s = "";
        if (r.frame >= 1) s += `<rect x="1.5" y="1.5" width="45" height="45" rx="5" fill="${r.tint}" stroke="${INK}" stroke-width="1.4"/>`;
        if (r.frame >= 2) s += `<rect x="4" y="4" width="40" height="40" rx="3.5" fill="none" stroke="${r.line}" stroke-width="1.4"/>`
            + [[7, 7], [41, 7], [7, 41], [41, 41]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.4" fill="${r.line}"/>`).join("");
        if (r.frame >= 3) s += `<rect x="6.5" y="6.5" width="35" height="35" rx="2.5" fill="none" stroke="${r.line}" stroke-width="0.9" stroke-dasharray="3 2"/>`
            + `<path d="M4,12 h4 v-4 M44,12 h-4 v-4 M4,36 h4 v4 M44,36 h-4 v4" fill="none" stroke="${r.line}" stroke-width="1.2" stroke-linecap="round"/>`;
        if (r.frame >= 4) s += `<path d="M4,4 l8,0 l-8,8 z M44,4 l-8,0 l8,8 z M4,44 l8,0 l-8,-8 z M44,44 l-8,0 l8,-8 z" fill="${r.line}"/>`
            + `<rect x="36" y="34" width="9" height="9" rx="1.5" fill="#c1272d"/><path d="M38.5,37 h4 M38.5,39.5 h4" stroke="${PAPER}" stroke-width="0.9" stroke-linecap="round"/>`;
        return s;
    }

    /* 主符号：色块用点睛色或纸色，线条一律墨 */
    function emblem(key, r) {
        const e = (EMBLEM[key] || EMBLEM.atk)();
        let s = "";
        (e.blocks || []).forEach((b) => {
            const color = b.color === "tint" ? r.line : b.color;
            s += `<path d="${b.d}" fill="${color}" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>`;
        });
        (e.lines || []).forEach((d) => {
            s += `<path d="${d}" fill="none" stroke="${INK}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`;
        });
        return s;
    }

    /* 卡面画心：viewBox 48×48，交给 CSS 定宽高 */
    function face(card) {
        if (!enabled()) return "";
        const key = schoolOf(card);
        const r = RARITY[card && card.rarity] || RARITY.white;
        let s = `<svg class="card-art" viewBox="0 0 48 48" aria-hidden="true" focusable="false">`;
        if (r.glow) s += `<rect x="2" y="2" width="44" height="44" rx="5" fill="${r.line}" opacity="${r.glow === 2 ? 0.16 : 0.08}"/>`;
        s += frame(r);
        if (r.pattern > 0) {
            const p = PATTERN[key] || PATTERN.atk;
            s += `<path d="${p()}" fill="none" stroke="${r.line}" stroke-width="0.9" opacity="${r.pattern}" stroke-linecap="round"/>`;
        }
        s += emblem(key, r);
        s += `</svg>`;
        return s;
    }

    root.CardArt = { face, schoolOf, enabled, RARITY, EMBLEM, PATTERN };
})(typeof globalThis !== "undefined" ? globalThis : window);
