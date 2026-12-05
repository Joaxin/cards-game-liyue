/* =========================================================
 * customcards.js — 自定义卡的运行时注册层（localStorage 旁路键）
 *
 * 键 liyue_custom：{ version: 1, cards: [原生卡对象…] }
 * 与 liyue_ng / liyue_meta 同一待遇：不随「再开一局」/ clearSave() 清除
 * ——自定义卡是用户内容，不是存档进度。
 *
 * 注册口径（对整个卡池的收集经济零污染）：
 *  - 进 GAME.cardMap：存档 v3 的 unlockedIds/deployedIds 按 cardMap[id] 重建，
 *    不注册则读档后自定义卡的持有记录会整批消失（save.js 恢复链前提）；
 *  - 不进 GAME.cardsAll：三选一奖池 / 随机发卡 / 收集率分母 / 章节解锁补发
 *    全部以 cardsAll 过滤，自定义卡不参与其中任何一环。
 * 永久类自定义卡的整局预算由引擎既有链路自动封顶
 * （player.js permBudget → PERM_BANDS[rarity]，maxUses 只许收紧）。
 * ========================================================= */
(function (root) {
    "use strict";

    const STORAGE_KEY = "liyue_custom";
    const PAYLOAD_VERSION = 1;
    const GRANT_COPIES = 2; /* 导入即拥有 2 份，可直接进部署区 */

    function ls() { return (typeof localStorage !== "undefined") ? localStorage : null; }

    function ensureState(GAME) {
        if (!Array.isArray(GAME.customCards)) GAME.customCards = [];
    }

    /* ---------- 持久化 ---------- */
    function persist(GAME) {
        const store = ls();
        if (!store) return;
        try {
            ensureState(GAME);
            store.setItem(STORAGE_KEY, JSON.stringify({ version: PAYLOAD_VERSION, cards: GAME.customCards }));
        } catch (e) { console.warn("[自定义卡] 写入失败", e); }
    }
    function readRaw() {
        const store = ls();
        if (!store) return null;
        try {
            const parsed = JSON.parse(store.getItem(STORAGE_KEY) || "null");
            if (!parsed || parsed.version !== PAYLOAD_VERSION || !Array.isArray(parsed.cards)) return null;
            return parsed.cards;
        } catch (e) { return null; } /* 脏数据当没有 */
    }

    /* ---------- 注册表维护 ---------- */
    function registerIntoMaps(GAME, card) {
        /* 原生卡对象只此一份，存取统一走 cardMap 深拷贝 */
        ensureState(GAME);
        GAME.customCards = GAME.customCards.filter((c) => c.id !== card.id);
        GAME.customCards.push(card);
        GAME.cardMap[card.id] = card;
    }
    function stripOwnedAndDeployed(GAME, cardId) {
        GAME.unlockedCards = GAME.unlockedCards.filter((c) => c.id !== cardId);
        GAME.deployedCards = GAME.deployedCards.filter((c) => c.id !== cardId);
    }

    /* ---------- 开局载入：读键 → 再过一遍引擎归一化 → 注册（不发放持有） ---------- */
    function load() {
        const GAME = root.GAME;
        if (!GAME || !GAME.cardMap) return 0;
        ensureState(GAME);
        const raw = readRaw();
        if (!raw || !raw.length) return 0;
        let count = 0;
        for (const card of raw) {
            if (!card || !card.id) continue;
            /* 与 data.json 卡撞 id（跨版本 schema 残留）——不注册，保住原卡 */
            if (GAME.cardMap[card.id] && !GAME.cardMap[card.id].custom) {
                console.warn("[自定义卡] id 撞车，跳过：" + card.id);
                continue;
            }
            /* 重新过引擎自己的归一化（重序列化，绝不直接信任落盘原文） */
            let normalized = card;
            if (root.GameData && root.GameData.normalizeCards) {
                normalized = root.GameData.normalizeCards([card])[0];
            }
            normalized.custom = true;
            if (!normalized.rarityName) normalized.rarityName = (root.CardImport && root.CardImport.RARITY_LABEL[normalized.rarity]) || normalized.rarity;
            registerIntoMaps(GAME, normalized);
            count++;
        }
        return count;
    }

    /* ---------- 导入入库：注册 + 持久化 + 立即可用 ---------- */
    function register(cards) {
        const GAME = root.GAME;
        if (!GAME || !GAME.cardMap) return { imported: [], skipped: [] };
        ensureState(GAME);
        const imported = [], skipped = [];
        for (const card of (Array.isArray(cards) ? cards : [])) {
            if (!card || !card.id) continue;
            const existing = GAME.cardMap[card.id];
            if (existing && !existing.custom) { skipped.push({ id: card.id, reason: "与游戏卡牌 id 撞车" }); continue; }
            if (existing) stripOwnedAndDeployed(GAME, card.id); /* 覆盖旧版：旧持有/部署一并换新 */
            /* 与 load() 同一口径：入库前重过引擎归一化，保证本局行为与重载后完全一致
               （否则 target=all 的技能卡本局保留原属性、重载后被 inferTargetType 静默降级单体） */
            let normalized = card;
            if (root.GameData && root.GameData.normalizeCards) normalized = root.GameData.normalizeCards([card])[0];
            normalized.custom = true;
            if (!normalized.rarityName) normalized.rarityName = (root.CardImport && root.CardImport.RARITY_LABEL[normalized.rarity]) || normalized.rarity;
            registerIntoMaps(GAME, normalized);
            imported.push(normalized);
        }
        if (imported.length) {
            persist(GAME);
            if (root.ensureCardOwned) imported.forEach((c) => root.ensureCardOwned(c.id, GRANT_COPIES, false));
            if (root.GameFx && root.GameFx.dirty) root.GameFx.dirty("collection");
            /* 【修复】导入即落盘 v3：liyue_custom 只保定义不保持有，关页/崩溃会丢掉刚发的持有 */
            if (root.GameSave && typeof root.GameSave.saveGame === "function" && !GAME.battleActive) {
                root.GameSave.saveGame(true);
            }
        }
        return { imported, skipped };
    }

    /* ---------- 删除：注册表、卡池、持有、部署全链摘除 ---------- */
    function remove(cardId) {
        const GAME = root.GAME;
        if (!GAME) return false;
        ensureState(GAME);
        const before = GAME.customCards.length;
        GAME.customCards = GAME.customCards.filter((c) => c.id !== cardId);
        if (GAME.customCards.length === before) return false;
        stripOwnedAndDeployed(GAME, cardId);
        if (GAME.cardMap && GAME.cardMap[cardId]) delete GAME.cardMap[cardId];
        persist(GAME);
        /* 战斗中不动存档（存档本就不含战斗态，落盘会写脏）；下一个自然存档点会带走摘除结果 */
        if (root.GameSave && typeof root.GameSave.saveGame === "function" && !GAME.battleActive) {
            root.GameSave.saveGame(true);
        }
        if (root.GameFx && root.GameFx.dirty) root.GameFx.dirty("collection");
        return true;
    }

    function all() {
        const GAME = root.GAME;
        ensureState(GAME || {});
        return (GAME && GAME.customCards) || [];
    }
    function get(cardId) { return all().find((c) => c.id === cardId) || null; }
    function count() { return all().length; }

    const GameCustom = { STORAGE_KEY, PAYLOAD_VERSION, load, register, remove, all, get, count, persist };
    root.GameCustom = GameCustom;
    if (typeof module !== "undefined" && module.exports) module.exports = GameCustom;
})(typeof globalThis !== "undefined" ? globalThis : window);
