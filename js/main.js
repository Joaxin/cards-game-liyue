/* =========================================================
 * main.js — 数据加载 / 初始化 / 顶层事件 / 剧情钩子 / 调试入口
 * ========================================================= */
(function ($) {
    "use strict";
    const root = typeof globalThis !== "undefined" ? globalThis : window;
    const GAME = root.GAME;
    if (!$ || root.__dependencyError) return;
    /* 日志左栏那张分类图标读的是 entry.cat；归属由这一行给，本文件的调用点不用各写一遍 */
    const GameLog = root.GameLog.scoped("system");

    /* =========================================================
     * 数据加载
     * ========================================================= */
    async function loadData() {
        try {
            const resp = await fetch("data.json?_=" + Date.now());
            if (!resp.ok) throw new Error("fetch failed: " + resp.status);
            const raw = await resp.json();
            GAME.data = root.GameData.normalizeData(root.GameUtil.deepClean(raw));
            GAME.cardsAll = Array.isArray(GAME.data.cards) ? GAME.data.cards.slice() : [];
            GAME.cardMap = {};
            GAME.cardsAll.forEach((c) => {
                if (!c.id) c.id = "card_" + Math.random().toString(36).slice(2);
                GAME.cardMap[c.id] = c;
            });
            initGame();
        } catch (err) {
            console.error("loadData error:", err);
            alert("加载 data.json 失败。请通过本地服务器打开页面（例如：python -m http.server 后访问 http://localhost:8000），并确保 data.json 与 index.html 同目录。");
        }
    }

    /* =========================================================
     * 初始化
     * ========================================================= */
    /* 🌙 NG+ 传承：全新开局（无存档）按历史通关数发放一次性开局奖励，封顶按 3 次计。
       通关数只奖励「重复最优解」，所以结局种类另算三份互不相同的传承——见过哪条线，就带哪条线的余泽 */
    function applyNgLegacy() {
        if (!root.GameSave) return;
        const clears = Math.min(3, root.GameSave.readNg());
        const perks = [];
        if (clears) {
            root.applyPermanentBundle({
                atkUpPercent: 0.05 * clears,
                defUpPercent: 0.05 * clears,
                hpMaxMultiplier: 1 + 0.05 * clears,
                critUpPercent: 0.01 * clears
            }, true, { source: "ng_legacy" });
            /* NG+ 开局是 Lv.1，gateRarity("purple") 会折成 blue；2026-10-21 起碎片是每张卡自己的，
               到账的是「某张蓝卡的 N 枚碎片」，perks 按实得的那张卡写名，别复读"紫碎片" */
            const got = root.addRandomCardsToUnlocked(clears, "purple") || [];
            const byCard = {};
            got.forEach((g) => {
                const name = g.card ? `【${g.card.name}】` : "碎片";
                byCard[name] = (byCard[name] || 0) + (g.count || 1);
            });
            const cardBit = Object.keys(byCard).length
                ? Object.keys(byCard).map((name) => `${name}碎片 ×${byCard[name]}`).join("、")
                : "随机碎片已满，这一份没处落";
            perks.push(`曾通关 ${clears} 次：攻防 +${clears * 5}%、生命上限 +${clears * 5}%、暴击 +${clears}%、${cardBit}`);
        }
        /* 结局集存在跨周目的 meta 键里：本局 flags 会被「再开一局」清空，靠它才认得出走过哪条线 */
        if (root.GameSave.endingSeen("ending_a")) {
            root.applyPermanentBundle({ mpMaxMultiplier: 1.2, dodgeUpPercent: 0.02 }, true, { source: "ng_legacy" });
            perks.push("🌟 见过星辰归位：灵力上限 +20%、闪避 +2%");
        }
        if (root.GameSave.endingSeen("ending_b")) {
            root.applyPermanentBundle({ atkUpPercent: 0.05, critUpPercent: 0.02 }, true, { source: "ng_legacy" });
            perks.push("⚔️ 走过破碎王座：攻击 +5%、暴击 +2%");
        }
        if (root.GameSave.endingSeen("ending_c")) {
            root.applyPermanentBundle({ hpMaxMultiplier: 1.1, defUpPercent: 0.05 }, true, { source: "ng_legacy" });
            perks.push("💧 担过龙脉之殇：生命上限 +10%、防御 +5%");
        }
        if (!perks.length) return;
        root.GameFx.dirty("collection");
        perks.forEach((p) => GameLog.push(`🌙 传承降临：${p}`, "success"));
    }
    function initGame() {
        if (root.GameCustom) root.GameCustom.load(); /* 自定义卡先进 cardMap，存档按 id 重建持有/部署才找得到 */
        if (!GAME.player) GAME.player = root.createNewPlayer();
        if (!GAME.unlockedCards.length) {
            const lv1 = GAME.data.levels[0];
            if (lv1.unlocks && lv1.unlocks.length) lv1.unlocks.forEach((id) => root.ensureCardOwned(id, 1, false));
            else root.addRandomCardsToUnlocked(5, "white");
        }
        const hadSave = !!GAME._restore;
        root.applyRestoreIfNeeded();
        /* 🎲 本局配点种子：只有「这一局是新开」才 mint 一颗。读档一律用存档里那颗（老档没这个键＝0＝不摇），
           在这里补 mint 会把已生成那界的账摇散；纯核心环境与护栏不跑这一段，落在 0 那一档。
           下限取 1：0 是「不摇」的暗号，mint 出来的绝不能撞上它 */
        if (!hadSave) GAME.runSalt = Math.floor(Math.random() * 0xFFFFFE) + 1;
        if (!hadSave) applyNgLegacy();
        root.updateBattleLimits();
        root.recalcPlayerStats();
        root.GameUI.initUi();
        GameLog.push("游戏准备就绪。祝你好运，勇士！", "success");

        /* 初始化剧情引擎并播放序章（小说模式入口） */
        if (root.StoryEngine) {
            root.StoryEngine.init();
            root.StoryEngine.onGameStart();
        }
    }

    /* =========================================================
     * 剧情引擎钩子
     * ========================================================= */
    root.GameHooks = {
        startBattle: function () {
            if (GAME.lastEnemyDef) root.startBattleWithEnemy(GAME.lastEnemyDef, GAME.lastBattleOpts || {});
        },
        /* 🕯 剧情卡上那枚「听他说完」：回合数在回炉开战之前落到本场 opts 上（走的是 startBattle 同一个载体） */
        hearExile: function (rounds) {
            return root.markHearExile ? root.markHearExile(rounds) : false;
        },
        endBattle: function (victory) {
            root.endBattle(victory !== false);
        },
        /* 剧情抉择（宽恕/斩杀）后静默存档，保证选择不丢失 */
        saveQuiet: function () {
            root.saveGame(true);
        },
        /* 剧情引擎读取游戏进度（章节推进等），避免 story.js 直接依赖 GAME */
        getProgress: function () {
            return {
                deadUniques: (GAME.deadUniques || []).slice(),
                level: GAME.player ? GAME.player.level : 1
            };
        },
        /* 奇遇事件奖励结算 */
        applyItemReward: function (reward) {
            root.applyItemReward(reward);
        },
        /* 战后三选一卡牌奖励：UI 层弹窗，选择/跳过后回调继续剧情叙事；opts.good=妖洞紫橙档 */
        offerCardReward: function (cb, opts) {
            if (root.GameUI && root.GameUI.offerCardReward) root.GameUI.offerCardReward(cb, opts);
            else if (cb) cb();
        },
        /* 📖 章末回头账：完结卡要的那一行由地图层现算（箱子／界兽／果子三本账都在它手里） */
        chapterMissedLine: function (zid) {
            return root.GameMap && root.GameMap.chapterMissedLine ? root.GameMap.chapterMissedLine(zid) : "";
        },
        /* 结局画面：终章节点交给 UI 弹结算面板（含生涯统计与再开一局入口） */
        showEnding: function (endingId) {
            if (root.GameUI && root.GameUI.showEnding) root.GameUI.showEnding(endingId);
        }
    };

    /* =========================================================
     * 重置（清当前槽 + 整页刷新）
     * 确认不在这一层做：本项目的口径是「5 秒内连点两次」那一套（架构.md「不可逆动作的确认只有一套机制」），
     * 真身在 ui.js 的 armDestructive，宿主是结局面板那枚「🔁 再开一局（继承传承）」。
     * 从前这里挂的是浏览器那副系统灰盒弹窗，最后一颗已摘掉——按钮之外不许再有第二套确认。
     * 注释刻意不复述那个函数名：将来若有护栏去扫"源码里还剩几处原生弹窗调用"，注释不该算命中。
     * 说的是"清空进度"，实际范围也只有本槽：结局种类、已读剧情（liyue_meta）与通关数（liyue_ng）
     * 不住在槽键里，clearSave() 碰不到它们——所以"传承留下"这句是真话，不是安慰。
     * ========================================================= */
    root.resetGame = function () {
        if (!root.GameSave.clearSave()) return false;
        location.reload();
        return true;
    };

    /* =========================================================
     * 键盘：Space/Enter 推进剧情或结束回合；Ctrl+S 保存
     * ========================================================= */
    /* 焦点在控件上时，Space/Enter 是控件自己的键盘契约（按钮激活、链接打开、编辑输入）。
       用 closest 是为了让按钮内的 SVG/span 也让位；正文没有这些匹配，快捷键照常工作。 */
    const INTERACTIVE_CONTROL_SELECTOR = [
        "button", "a", "input", "textarea", "select", "summary",
        "[contenteditable]:not([contenteditable='false'])",
        "[role='button']", "[role='link']", "[role='checkbox']", "[role='radio']",
        "[role='switch']", "[role='tab']", "[role='menuitem']", "[role='menuitemcheckbox']",
        "[role='menuitemradio']", "[role='option']", "[role='combobox']", "[role='listbox']",
        "[role='slider']", "[role='spinbutton']", "[role='textbox']", "[role='searchbox']",
        "audio[controls]", "video[controls]", "[tabindex]"
    ].join(",");
    function isInteractiveTarget(target) {
        if (!target) return false;
        const element = typeof target.closest === "function" ? target : target.parentElement;
        return !!(element && typeof element.closest === "function" && element.closest(INTERACTIVE_CONTROL_SELECTOR));
    }

    $(document).on("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key && e.key.toLowerCase() === "s") {
            e.preventDefault();
            /* 【修复】战斗中 Ctrl+S 会写出残血残蓝的混合态存档——这是「战斗中不落盘」不变量
               唯一漏掉的入口（读档/部署自动落盘都有守卫）。战后收束本来就会自动落盘 */
            if (GAME.battleActive) {
                GameLog.push("⛔ 战斗进行中不能保存——战后收束会自动落盘。", "warning", { toast: true });
                return;
            }
            root.saveGame(false);
            return;
        }
        /* 控件自己的 Space/Enter 不接管；Ctrl/Cmd+S 仍优先走上面的保存入口。 */
        if (isInteractiveTarget(e.target)) return;
        /* 【修复】弹窗（卡牌管理/图鉴/剧情回放…）打开时，空格不再在幕后推进剧情或交出回合 */
        const modalOpen = !!document.querySelector(".modal.show");
        const storyPlaying = root.StoryEngine && root.StoryState && root.StoryState.isPlaying;
        if (storyPlaying && !modalOpen && (e.code === "Space" || e.code === "Enter")) {
            e.preventDefault();
            root.StoryEngine.skipOrAdvance();
            return;
        }
        if (e.code === "Space" && GAME.phase === "player" && !modalOpen) {
            e.preventDefault();
            if (root.GameHints) root.GameHints.onEndTurn();
            root.endPlayerTurn();
        }
    });

    /* =========================================================
     * 调试作弊：命令表常驻，是否挂到 window.Cheat 由开关决定
     * 两条入口等价：⚙️ 设置面板「🐞 开启作弊」勾选 / URL 带 ?debug=1（自动帮你勾上）
     * ========================================================= */
    const CHEAT_HELP = [
        { call: "Cheat.addExp(1000)", what: "加经验（够量就升级并解锁对应卡牌）", save: true },
        { call: "Cheat.setLevel(20)", what: "直接设定等级 1~20，顺带补齐该级的解锁卡", save: true },
        { call: "Cheat.maxStats()", what: "属性再乘一档（攻/防 +500%，血/蓝 ×5）", save: true },
        { call: "Cheat.unlockAllCards()", what: "全卡牌各解锁 3 张", save: true },
        { call: "Cheat.killAllEnemies()", what: "秒杀全场：走正常结算，掉卡 / 进图鉴 / 算委托进度都照旧", save: false },
        { call: "Cheat.revive()", what: "满血满蓝并清掉身上状态（不落盘，之后正常保存才写进存档）", save: false },
        { call: "Cheat.chapters()", what: "打印十二章的序号与生肖，省得背顺序", save: false },
        { call: "Cheat.jumpToChapter(7)", what: "跳到第 N 章（1~12；13＝通关态）：只挪章节游标，等级/卡牌/各界进度一概不动", save: true },
        { call: "Cheat.jumpToZid('tiger')", what: "按生肖跳同一件事（rat…dragon）", save: true },
    ];

    /* 章节跳转只服务调试。它只挪游标，然后照抄「掌柜复命开路」的后半段：
       重建本界 → 补发该章解锁卡 → 刷新视图与 HUD → 落盘。
       前半段（passQuest、押去下一界的王、偷卡挂账）是玩法欠账的结清动作，
       一条命令没资格宣布它们已了——所以这里不复用 advanceChapter，只复用它的尾巴。
       唯一的例外是过所王：欠的是上一界的账，可它会在新目标章门口摆出 🚩 并让掌柜拒绝开路，
       调试时留着只会让人以为跳转失败，因此擦掉并在日志里说清楚。 */
    function jumpToChapterIndex(idx) {
        if (!root.GameCheat || !root.GameCheat.isEnabled()) {
            console.warn("[作弊] 调试模式没开（⚙️ 勾「🐞 开启作弊」或 URL 带 ?debug=1），跳转不生效");
            return 0;
        }
        const order = root.GameConst.CHAPTER_ORDER;
        const n = Math.min(Math.max(Math.floor(Number(idx)) || 1, 1), order.length + 1);
        GAME.chapterIndex = n;
        GAME.chapterProgress = 0;
        GAME.wanderingKing = null;
        if (root.GameFx) root.GameFx.dirty("progress");
        root.GameMap.ensure(true);
        if (root.grantChapterUnlocks) root.grantChapterUnlocks();
        if (root.GameViews) root.GameViews.sync();
        root.GameMap.updateHud(true);
        root.saveGame(true);
        const meta = n <= order.length ? root.GameConst.CHAPTER_META[order[n - 1]] : null;
        const label = meta ? `第 ${n} 章 ${meta.name} ${meta.emoji}` : `通关态（游标 ${order.length + 1}）`;
        console.log(`[作弊] 已跳到${label}：等级 Lv.${(GAME.player && GAME.player.level) || 1}、各界进度未动、过所王已抹掉，并已保存`);
        return n;
    }

    function buildCheatCommands() {
        return {
            addExp(amount) { root.gainExp(amount); root.saveGame(true); console.log(`[作弊] 增加了 ${amount} 经验并已自动保存`); },
            setLevel(targetLevel) {
                if (!GAME.player) return console.error("玩家未初始化");
                targetLevel = Math.max(1, Math.min(20, targetLevel));
                GAME.player.level = targetLevel;
                GAME.player.exp = 0;
                root.recalcPlayerStats();
                GAME.player.hp = GAME.player.hpMax;
                GAME.player.mp = GAME.player.mpMax;
                root.updateBattleLimits();
                for (let i = 1; i <= targetLevel; i++) {
                    const lvInfo = root.getLevelInfo(i);
                    if (lvInfo && Array.isArray(lvInfo.unlocks)) lvInfo.unlocks.forEach((id) => root.ensureCardOwned(id, 1, true));
                }
                root.GameFx.dirty("collection"); root.GameFx.dirty("player");
                root.saveGame(true);
                console.log(`[作弊] 等级已设置为 Lv.${targetLevel} 并已自动保存`);
            },
            maxStats() {
                if (!GAME.player) return;
                GAME.player.perm.atkPercent += 5.0;
                GAME.player.perm.defPercent += 5.0;
                GAME.player.perm.hpMultiplier *= 5;
                GAME.player.perm.mpMultiplier *= 5;
                root.recalcPlayerStats();
                GAME.player.hp = GAME.player.hpMax;
                GAME.player.mp = GAME.player.mpMax;
                root.GameFx.dirty("player");
                root.saveGame(true);
                console.log("[作弊] 属性x5已生效并保存");
            },
            unlockAllCards() {
                GAME.cardsAll.forEach((c) => root.ensureCardOwned(c.id, 3, false));
                root.GameFx.dirty("collection");
                root.saveGame(true);
                console.log("[作弊] 已解锁全卡牌各3张并保存");
            },
            killAllEnemies() {
                if (!GAME.battleActive) return console.warn("当前不在战斗中");
                GAME.enemies.forEach((e) => { e.hp = 0; });
                root.checkEnemyDeaths();
                console.log("[作弊] 秒杀全场敌人");
            },
            revive() {
                GAME.player.hp = GAME.player.hpMax;
                GAME.player.mp = GAME.player.mpMax;
                GAME.player.statuses = {};
                root.GameFx.dirty("player");
                console.log("[作弊] 满血满蓝复活");
            },
            chapters() {
                const order = root.GameConst.CHAPTER_ORDER;
                const now = root.currentChapterIndex ? root.currentChapterIndex() : 1;
                order.forEach((z, i) => {
                    const meta = root.GameConst.CHAPTER_META[z];
                    console.log(`  ${i + 1}  ${meta.name} ${meta.emoji}  zid="${z}"${i + 1 === now ? "  ← 当前" : ""}`);
                });
                console.log(`  ${order.length + 1}  通关态（十二章全通）`);
            },
            jumpToChapter(target) { return jumpToChapterIndex(target); },
            jumpToZid(zid) {
                const order = root.GameConst.CHAPTER_ORDER;
                const idx = order.indexOf(String(zid == null ? "" : zid).trim().toLowerCase()) + 1;
                if (!idx) return console.error(`[作弊] 没有这一界「${zid}」，可选项：${order.join(", ")}`);
                return jumpToChapterIndex(idx);
            }
        };
    }

    const cheatCmds = buildCheatCommands();
    let cheatOn = false;
    function setCheatEnabled(b) {
        cheatOn = !!b;
        if (cheatOn) {
            root.Cheat = cheatCmds;
            console.log("%c[调试模式] 🐞 作弊已启用：控制台输入 Cheat. 看命令，或点设置面板「❔ 怎么用」", "color:#ff00ff;font-weight:bold");
        } else {
            delete root.Cheat;
            console.log("[调试模式] 🐞 作弊已关闭，window.Cheat 已撤下");
        }
        return cheatOn;
    }
    root.GameCheat = {
        setEnabled: setCheatEnabled,
        isEnabled: () => cheatOn,
        help: CHEAT_HELP
    };
    if (location.search.indexOf("debug=1") !== -1) setCheatEnabled(true);

    /* =========================================================
     * 入口
     * ========================================================= */
    $(document).ready(function () {
        root.loadGame();
        loadData();
    });
})(window.jQuery);
