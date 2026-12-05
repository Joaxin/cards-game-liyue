/* =========================================================
 * util.js — 纯工具函数（无 DOM 依赖，可在 Node 中单测）
 * ========================================================= */
(function (root) {
    "use strict";

    function randInt(a, b) {
        a = Math.floor(Number(a) || 0);
        b = Math.floor(Number(b) || 0);
        if (a > b) [a, b] = [b, a];
        return Math.floor(Math.random() * (b - a + 1)) + a;
    }
    function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }
    function percent(n) { return Math.round((Number(n) || 0) * 100) + "%"; }
    function toInt(v, defaultValue = 0) {
        const n = Number(v);
        return Number.isFinite(n) ? Math.round(n) : defaultValue;
    }
    function deepClone(obj) { return JSON.parse(JSON.stringify(obj)); }
    function deepClean(obj) {
        if (Array.isArray(obj)) return obj.map(deepClean);
        if (obj && typeof obj === "object") {
            const out = {};
            Object.keys(obj).forEach((k) => {
                const key = String(k).trim();
                out[key] = deepClean(obj[key]);
            });
            return out;
        }
        if (typeof obj === "string") return obj.trim();
        return obj;
    }
    function shuffle(arr) {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    }
    function weightedPick(items, weights) {
        if (!Array.isArray(items) || items.length === 0) return null;
        if (!Array.isArray(weights) || weights.length !== items.length) return items[Math.floor(Math.random() * items.length)];
        const total = weights.reduce((s, w) => s + (Number(w) || 0), 0);
        if (total <= 0) return items[Math.floor(Math.random() * items.length)];
        let r = Math.random() * total;
        for (let i = 0; i < items.length; i++) {
            r -= Number(weights[i]) || 0;
            if (r <= 0) return items[i];
        }
        return items[items.length - 1];
    }
    function escapeHtml(s) {
        return String(s == null ? "" : s)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    const GameUtil = { randInt, clamp, percent, toInt, deepClone, deepClean, shuffle, weightedPick, escapeHtml };

    root.GameUtil = GameUtil;
    if (typeof module !== "undefined" && module.exports) module.exports = GameUtil;
})(typeof globalThis !== "undefined" ? globalThis : window);
