/* =========================================================
 * save.js — 存档（localStorage；v3 键 × 三个槽位）
 * ========================================================= */
(function (root) {
    "use strict";
    const U = root.GameUtil;
    const C = root.GameConst;
    const { GameLog, GameFx } = { GameLog: root.GameLog.scoped("save"), GameFx: root.GameFx };
    const GAME = root.GAME;
    let storageProbeError = null;
    const HAS_LS = (function () {
        try { return !!localStorage; } catch (e) { storageProbeError = e; return false; }
    })();
    /* HAS_LS 只是加载时的探测；写盘失败后 isStorageAvailable 必须改口说“不可用”。
       错误按本会话常驻，UI 晚注册也能立刻拿到；写操作仍允许重试，不被旧错误锁死。 */
    const storageFailureHandlers = new Set();
    let storageError = !HAS_LS ? (storageProbeError || new Error("localStorage 不可用")) : null;
    function callStorageFailureHandler(handler, error) {
        try { handler(error); } catch (e) { console.error("onStorageFailure handler error:", e); }
    }
    function noteStorageFailure(error) {
        const err = error || new Error("localStorage 操作失败");
        storageError = err;
        Array.from(storageFailureHandlers).forEach((handler) => callStorageFailureHandler(handler, err));
    }
    function isStorageAvailable() { return HAS_LS && !storageError; }
    function getStorageError() { return storageError; }
    function onStorageFailure(handler) {
        if (typeof handler !== "function") return () => {};
        storageFailureHandlers.add(handler);
        if (storageError) callStorageFailureHandler(handler, storageError);
        return () => { storageFailureHandlers.delete(handler); };
    }

    /* ---------- 旁路键写失败的口径 ----------
       主存档写挂了会喊「保存失败：…」（见 saveGame 的 catch）；旁路键从前全部静默吞掉——
       隐私模式或配额写满时，槽位索引、跨周目 meta、NG+ 传承悄悄丢，玩家一无所知。
       现在同一口径把话说出口：danger + toast（这一族是必须被看见的拒绝），但每类只报一次——
       markNodesRead 随剧情推进会反复调用，改名框连着 blur 也会敲几次盘，满了以后不该每敲一次轰一次屏。
       只报事实、不把异常抛给调用方：写盘失败只进入错误状态与提示，内存状态不许被一次失败的旁路写带崩。 */
    const sideFailSeen = {};
    function sideFail(kind, e) {
        noteStorageFailure(e);
        if (sideFailSeen[kind]) return;
        sideFailSeen[kind] = true;
        GameLog.push("保存失败：" + kind + "：" + (e && e.message ? e.message : String(e)), "danger", { toast: true });
    }

    /* ---------- 多存档槽位 ----------
       只有主存档键分裂成三份。**第 1 槽沿用原键名**：老玩家原地收编，零迁移、零复制。
       NG+ 通关数、结局收集、已读剧情、自定义卡池、UI 设置刻意留在全局键里——它们记的是
       「你这个人见过什么」，不是「这一局走到哪」；跟着槽走会让切档把别的档的成长带过来。 */
    const SLOT_COUNT = 3;
    const SLOT_INDEX_KEY = "liyue_slots";
    const SLOT_INDEX_FAIL = "槽位索引（当前槽与自定义槽名）没写进去";
    const CLEAR_SLOT_FAIL = "清槽没删干净（那一槽的进度可能还在盘上）";
    const SLOT_NAMES = ["存档一", "存档二", "存档三"];
    /* 只在「指针已指向目标槽、重载却失败」时接管本会话：盘上暂时回不去，也不能让后续保存覆盖目标槽。 */
    let sessionActiveSlot = 0;
    const slotKey = (n) => (n <= 1 ? C.STORAGE_KEY : C.STORAGE_KEY + "_" + n);
    const slotOf = (n) => {
        const v = Math.floor(Number(n));
        return v >= 1 && v <= SLOT_COUNT ? v : 0;
    };

    function readSlotIndex() {
        const out = { active: 1, names: {} };
        if (!HAS_LS) return { ok: false, value: out, error: storageError };
        let raw;
        try { raw = localStorage.getItem(SLOT_INDEX_KEY); }
        catch (e) { return { ok: false, value: out, error: e }; }
        try {
            const o = JSON.parse(raw || "null");
            if (!o || typeof o !== "object") return { ok: true, value: out };
            const a = slotOf(o.active);
            if (a) out.active = a;
            if (o.names && typeof o.names === "object") {
                for (let n = 1; n <= SLOT_COUNT; n++) {
                    const s = typeof o.names[n] === "string" ? o.names[n].trim().slice(0, 12) : "";
                    if (s) out.names[n] = s;
                }
            }
        } catch (e) { /* 脏数据当没有；只有 getItem 的安全异常才算存储失败 */ }
        if (sessionActiveSlot) out.active = sessionActiveSlot;
        return { ok: true, value: out };
    }
    function readSlots() {
        const result = readSlotIndex();
        if (!result.ok && HAS_LS) noteStorageFailure(result.error);
        return result.value;
    }
    function writeSlots(patch) {
        if (!HAS_LS) { sideFail(SLOT_INDEX_FAIL, storageError); return false; }
        const current = readSlotIndex();
        if (!current.ok) { sideFail(SLOT_INDEX_FAIL, current.error); return false; }
        const next = Object.assign(current.value, patch || {});
        let raw;
        try { raw = JSON.stringify(next); } catch (e) { return false; }
        try { localStorage.setItem(SLOT_INDEX_KEY, raw); return true; }
        catch (e) { sideFail(SLOT_INDEX_FAIL, e); return false; }
    }
    function activeSlot() { return readSlots().active; }

    /* ---------- 双标签页同槽检测（只提示，不同步） ----------
       存档是「整份 payload 覆盖写」，两个标签页开同一槽位 = 后写者悄悄抹掉前者的进度。
       我们刻意不做跨标签页同步（storage 事件 + 状态合并是另一套工程，单人离线档不值这个钱），
       但也不能让玩家蒙在鼓里：唯一的救济是 ⚙️ 调试里的 📂 重读当前槽，而那藏在他不会去的地方。
       口径：每槽一个心跳键（本会话令牌 + 时间戳，令牌按槽分裂，因为「换槽 = 整页重载」）。
       只在可见时敲心跳、检查只在载入与回到前台时做——不引 storage 事件、不碰存档格式、不加定时器。 */
    const HB_KEY = (n) => "liyue_hb_" + slotKey(n);
    const HB_TTL = 10000;                          // 10 秒内有过心跳 = 另一个标签页正开着一模一样的槽
    const hbTokens = {};
    function sessionToken(n) {
        if (hbTokens[n]) return hbTokens[n];
        const rand = (root.crypto && root.crypto.randomUUID)
            ? root.crypto.randomUUID()
            : Date.now() + "-" + Math.random().toString(36).slice(2);
        hbTokens[n] = "t" + rand;
        return hbTokens[n];
    }
    function claimSlot(n, beat) {
        if (!HAS_LS) return;
        const tok = sessionToken(n);
        if (!beat && hbTokens[n] === tok) return;  // 本会话已敲过，且这次只要令牌不要心跳
        try {
            localStorage.setItem(HB_KEY(n), JSON.stringify({ t: tok, at: beat ? Date.now() : 0 }));
        } catch (e) { noteStorageFailure(e); /* 隐私模式写不进去：顶多多提示一次，不该阻塞游戏 */ }
    }
    function readConflictingBeat(n) {
        if (!HAS_LS) return null;
        let raw;
        try { raw = localStorage.getItem(HB_KEY(n)); }
        catch (e) { noteStorageFailure(e); return null; }
        let rec = null;
        try { rec = JSON.parse(raw || "null"); } catch (e) { rec = null; }
        if (!rec || typeof rec.t !== "string") return null;
        const fresh = Date.now() - Number(rec.at) <= HB_TTL;
        if (rec.t === sessionToken(n)) return fresh ? null : { stale: true };
        return fresh ? { other: true } : null;
    }
    function checkSlotConflict() {
        if (typeof document !== "undefined" && document.hidden) return null;  // 后台标签页不算「正在用」，别拿它吓玩家
        const n = activeSlot();
        /* 先读后写：claimSlot 会把本槽心跳刷成自己的令牌，写在前头就永远看不见别人 */
        const hit = readConflictingBeat(n);
        claimSlot(n, true);                         // 再自报家门：此后本标签页的心跳是新鲜的
        if (hit && hit.other) {
            GameLog.push("⚠️ 检测到另一个标签页正打开同一个存档槽位。两边都会自动保存，后保存的一方会覆盖前者——建议关掉其中一个；这边的画面要是已经被那边盖过，去 ⚙️ 设置 → ▸ 调试选项 点「📂 重读当前槽的存档」，把盘上那份最新进度拉回来。", "warning", { toast: true });
            return true;
        }
        return false;
    }
    if (typeof document !== "undefined" && document.addEventListener) {
        document.addEventListener("visibilitychange", () => {
            if (!document.hidden) checkSlotConflict();
        });
    }

    function slotName(n) {
        const s = slotOf(n);
        const idx = readSlots();
        return (s && idx.names[s]) || SLOT_NAMES[(s || 1) - 1];
    }
    /* 改名清空就回落默认人话名，不需要额外的「恢复默认」按钮 */
    function renameSlot(n, name) {
        const s = slotOf(n);
        if (!s) return false;
        const current = readSlotIndex();
        if (!current.ok) { sideFail(SLOT_INDEX_FAIL, current.error); return false; }
        const idx = current.value;
        const clean = String(name == null ? "" : name).replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 12);
        if (clean) idx.names[s] = clean; else delete idx.names[s];
        return writeSlots({ names: idx.names });
    }
    /* 槽位卡面：只看原始 JSON，不把任何一份读进 GAME——列表里的三份不该互相污染现场 */
    function slotList() {
        const idx = readSlots();
        const out = [];
        for (let n = 1; n <= SLOT_COUNT; n++) {
            let obj = null;
            if (HAS_LS) {
                let raw = null;
                try { raw = localStorage.getItem(slotKey(n)); }
                catch (e) { noteStorageFailure(e); }
                try { obj = JSON.parse(raw || "null"); } catch (e) { obj = null; }
            }
            const ok = !!obj && obj.version === 3 && obj.player && typeof obj.player === "object" && !Array.isArray(obj.player);
            const at = Math.floor(Number(obj && obj.chapterIndex));
            out.push({
                slot: n,
                name: idx.names[n] || SLOT_NAMES[n - 1],
                active: n === idx.active,
                exists: ok,
                level: ok ? Math.max(1, Math.floor(Number(obj.player.level) || 1)) : 0,
                chapter: ok && at >= 1 && at <= C.CHAPTER_ORDER.length ? at : null,
                savedAt: ok && Number.isFinite(Number(obj.savedAt)) && Number(obj.savedAt) > 0 ? Number(obj.savedAt) : null
            });
        }
        return out;
    }
    function clearSlot(n) {
        const s = slotOf(n);
        if (!s || !HAS_LS) return false;
        let ok = true;
        try { localStorage.removeItem(slotKey(s)); }
        catch (e) { ok = false; sideFail(CLEAR_SLOT_FAIL, e); }
        try { localStorage.removeItem(HB_KEY(s)); delete hbTokens[s]; }
        catch (e) { ok = false; sideFail(CLEAR_SLOT_FAIL, e); }
        return ok;
    }
    /* 换槽＝先落盘、挪指针、整页重载：读档链路本来就要重画一切（见 applyRestorePayload 末尾），
       就地换三份运行时状态是给自己埋雷；重载与「🗑️ 重置」同一条既有路径。
       当前档与索引是两步提交：任何一步失败都停在现场，绝不能先 reload 再发现指针没挪。 */
    function switchSlot(n) {
        const s = slotOf(n);
        if (!s) return false;
        if (GAME.battleActive || (root.StoryEngine && root.StoryState && root.StoryState.isPlaying)) {
            GameLog.push("⛔ 战斗或剧情进行中不能换存档——先结束这一段。", "warning", { toast: true });
            return false;
        }
        const previous = activeSlot();
        if (!saveGame(true)) return false;
        if (!writeSlots({ active: s })) return false;
        sessionActiveSlot = 0;
        if (typeof location !== "undefined" && location.reload) {
            try { location.reload(); } catch (e) {
                sessionActiveSlot = previous;
                if (writeSlots({ active: previous })) sessionActiveSlot = 0;
                GameLog.push("换槽没有完成：页面未能重新加载，已留在原存档。", "warning", { toast: true });
                return false;
            }
        }
        return true;
    }

    /* 💎 碎片（2026-10-21 起每张卡一本账）：键是 cardId，值只认蓝/紫/橙档的卡（player.js 的
       shardCardOf 是唯一名单，这里不自己抄一份）。旧档的 blue/purple/orange 三键与任何伪造键
       在这里一律丢弃——旧存档作者拍板不管，不迁移、不猜测怎么折算。
       读档顺序上 GAME.cardMap（含自定义卡）先于本函数建好，所以白名单认得出卡。 */
    function shardsPayload() {
        const out = {};
        const shardOf = root.GamePlayer && root.GamePlayer.shardCardOf;
        if (!shardOf) return out;
        Object.keys(GAME.shards || {}).forEach((id) => {
            if (!shardOf(id)) return;
            const n = Math.max(0, Math.floor(Number(GAME.shards[id]) || 0));
            if (n > 0) out[id] = n;
        });
        return out;
    }
    function sanitizeShards(raw) {
        const out = {};
        const shardOf = root.GamePlayer && root.GamePlayer.shardCardOf;
        if (!shardOf || !raw || typeof raw !== "object") return out;
        Object.keys(raw).forEach((id) => {
            if (!shardOf(id)) return;
            const n = Number(raw[id]);
            if (Number.isFinite(n) && n > 0) out[id] = Math.floor(n);
        });
        return out;
    }

    function c1Payload(zid, raw) {
        const mapData = root.GameMapData;
        return {
            entered: raw && raw.entered === 1 ? 1 : 0,
            leaderId: raw && mapData && mapData.caveLeaderId
                ? mapData.caveLeaderId(zid, raw.leaderId, GAME.data && GAME.data.enemies) : ""
        };
    }
    function mapStatePayload() {
        const out = {};
        Object.keys(GAME.mapState || {}).forEach((zid) => {
            const st = GAME.mapState[zid];
            out[zid] = Object.assign({}, st, { c1: c1Payload(zid, st && st.c1) });
        });
        return out;
    }

    function saveFailure(error, silent, storageFailure = true) {
        if (storageFailure) noteStorageFailure(error);
        const message = error && error.message ? error.message : String(error);
        GameLog.push("保存失败：" + message, "danger", { toast: !silent });
        return false;
    }
    function saveGame(silent = false) {
        if (!GAME.player) return false;
        const current = readSlotIndex();
        if (!current.ok) return saveFailure(current.error, silent);
        let payload;
        try {
            payload = {
                version: 3,
                player: GAME.player,
                unlockedIds: GAME.unlockedCards.map((c) => c.id),
                deployedIds: GAME.deployedCards.map((c) => c.id),
                deadUniques: GAME.deadUniques,
                revengeQueue: GAME.revengeQueue || [],
                defeatedNormal: GAME.defeatedNormal || [],
                chapterProgress: GAME.chapterProgress || 0,
                /* 章节游标：王不再守门之后它才是「你在第几章」的真源；没赋过值就留 null，让读取端按阵亡名册反推一次 */
                chapterIndex: Number(GAME.chapterIndex) >= 1 ? Number(GAME.chapterIndex) : null,
                wanderingKing: typeof GAME.wanderingKing === "string" ? GAME.wanderingKing : null,   // 过所王：欠着它，掌柜不开下一张路引
                mapState: mapStatePayload(),
                /* 🎲 本局配点摇动的种子：跟着这一局走，读档必须拿回同一颗——
                   否则同一局重进会把已生成那界的件数摇成另一副，「已清／已开」那本账会漂到别的东西上。
                   夹取与 mapdata 的 setRunSalt 同口径（取整、防负），老档没这个键时留 null 让读取端按无盐处理 */
                runSalt: Number.isFinite(Number(GAME.runSalt)) && Number(GAME.runSalt) > 0 ? Math.floor(Number(GAME.runSalt)) : null,
                mapMode: GAME.mapMode !== false,
                runMode: GAME.runMode !== false,
                stats: GAME.stats || {},             // 📊 生涯统计（含卡牌收集奖励发放数）
                rewardPity: Number(GAME.rewardPity) || 0,   // 🎁 战后三选一保底计数
                /* 🎒 行囊（跨章背包）：🍘 干粮与 📨 请战帖两格，跟着整局走、也跟着存档走（不进 mapState——那是一界一片山野）。
                   夹取只防负数与小数；上限由引擎收进来的那一刻按 SNACK_CAP／LETTER_CAP 卡住，这里不复制那两个数 */
                bag: { snack: Math.max(0, Math.floor(Number(GAME.bag && GAME.bag.snack) || 0)), letter: Math.max(0, Math.floor(Number(GAME.bag && GAME.bag.letter) || 0)) },
                /* 🧭 罗盘（小地图）在不在手上：整局永久的一枚布尔，跟 bag 同一条「跨章不走丢」口径。
                   读点是 gamemap 的画图闸（没有就不画小图）、mapdata 的布点闸（赢到了就不再撒罗盘匠）与 HUD 那一行 */
                compass: GAME.compass === true,
                /* 💎 碎片（2026-10-21 每张卡一本账）：键是 cardId，白卡与旧档的三档键都不在这里。
                   与 bag 同族——跟着整局走、跟着存档走；夹取只防负数与小数，价码不在这一层出现 */
                shards: shardsPayload(),
                storyState: root.StoryEngine ? root.StoryEngine.getState() : null,
                /* 槽位卡面上的「最近保存」：跟着这一份进度走，不另起全局键 */
                savedAt: Date.now()
            };
        } catch (e) { return saveFailure(e, silent, false); }
        let raw;
        try { raw = JSON.stringify(payload); } catch (e) { return saveFailure(e, silent, false); }
        try {
            localStorage.setItem(slotKey(current.value.active), raw);
        } catch (e) {
            return saveFailure(e, silent);
        }
        if (sessionActiveSlot && writeSlots({ active: sessionActiveSlot })) sessionActiveSlot = 0;
        try { claimSlot(current.value.active, true); } catch (e) { noteStorageFailure(e); }
        if (!silent) GameLog.push("进度已保存", "info");
        return true;
    }

    const REWARD_KEYS = ["heal", "healPercent", "mana", "manaPercent", "atkPercent", "defPercent", "critUpPercent", "dodgeUpPercent"];
    /* 只有这三档野怪会被补刷：王子/公主/王是一次性推进门槛，存档不该凭空造出来 */
    const ROAM_TIERS = ["normal", "demon", "captain"];

    /* 图幅按章分档，校验也必须按章取：拿「此刻显示的那一界」的宽度去夹另一界存下来的宝箱/野怪格，
       等于把大图那一界里 x 超出小图宽度的记录**静默删掉**（读档看不出丢过东西）。
       GameMapData 不在场时退回从前那个宽松的 64 上界，宁可少删不误删。 */
    function mapBounds(zid) {
        const m = root.GameMapData;
        if (m && m.sizeOf && zid) {
            const s = m.sizeOf(zid);
            return { w: s.w, h: s.h };
        }
        return { w: (m && m.MAP_W) || 64, h: (m && m.MAP_H) || 64 };
    }
    function inBounds(x, y, zid) {
        const { w, h } = mapBounds(zid);
        return Number.isInteger(x) && x >= 0 && x < w && Number.isInteger(y) && y >= 0 && y < h;
    }

    /* 存档里的地图进度可能来自旧版本或被手工篡改，这里统一归一化 */
    function sanitizeMapState(raw) {
        const out = {};
        if (!raw || typeof raw !== "object") return out;
        Object.keys(raw).forEach((zid) => {
            const e = raw[zid];
            if (!e || typeof e !== "object") return;
            /* 上限一律从生成器现读（同 🎒 那条口径：不在场就宁可不夹，绝不自己编一个数）——
               这里从前抄着 10／3／2／120 几个字面量，与真源同值却不同源：真源一改就静默失同步 */
            const MD = root.GameMapData, TR = root.GameTerrain, NP = root.GameNpcTalk;
            const capped = (v, n) => (Number.isFinite(v) ? Math.min(v, n) : n);
            const bonus = Array.isArray(e.bonus) ? e.bonus.filter((b) => {
                if (!b || typeof b !== "object") return false;
                if (typeof b.id !== "string") return false;
                if (b.kind !== "chest" && b.kind !== "shrine" && b.kind !== "lamp" && b.kind !== "buried") return false;
                /* 🏺 认不出那一族地形就整枚丢掉：读档自愈会按同一把尺重埋一次（村民把那句话再说一遍），
                   留下的却是一个说不清在哪儿的埋点。名单读 mapdata 的 DIG 表，不在场时宽松放行——
                   与上面 mapBounds 那一段同一条口径：宁可少删不误删 */
                if (b.kind === "buried") {
                    const dig = root.GameMapData && root.GameMapData.DIG;
                    if (dig && Object.keys(dig).indexOf(b.fam) === -1) return false;
                }
                return inBounds(b.x, b.y, zid);
            }).map((b) => {
                const reward = {};
                REWARD_KEYS.forEach((k) => {
                    const v = Number(b.reward && b.reward[k]);
                    if (Number.isFinite(v) && v > 0) reward[k] = v;
                });
                /* 埋物的三样读数（族、这样的草共几处、离村口几步）是村民那句话的内容本身：
                   漏一项，重进本界后那句话就换成另一个数，玩家按旧话去挖会挖空 */
                if (b.kind === "buried") {
                    const num = (v) => Math.max(0, Math.floor(Number(v) || 0));
                    return { id: b.id, kind: b.kind, x: b.x, y: b.y, reward, fam: String(b.fam), cands: num(b.cands), steps: num(b.steps) };
                }
                return { id: b.id, kind: b.kind, x: b.x, y: b.y, reward };
            }) : [];
            const roam = Array.isArray(e.roam) ? e.roam.filter((r) =>
                r && typeof r === "object" && typeof r.id === "string"
                && ROAM_TIERS.indexOf(r.tier) !== -1 && typeof r.enemyId === "string" && inBounds(r.x, r.y, zid)
            ).map((r) => {
                /* 📣 援兵那一枚 back 是这条记录唯一可能多出来的键：只在为真时留，普通补刷记录逐字节与改动前一致。
                   读档把它抹掉等于"退出本界再进来，喊来的救兵就降回一脚能踩的"——那是给这一手留后门 */
                const rec = { id: r.id, tier: r.tier, enemyId: r.enemyId, x: r.x, y: r.y };
                if (r.back) rec.back = 1;
                return rec;
            }) : [];
            const int = (v, dflt) => {
                const n = Number(v);
                return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : dflt;
            };
            /* 迷雾记忆：一条 "0101…" 串，长按本界幅面校验。
               旧档在这条串外面多套了一层表（按"第几片区域"分键），而那一维从来没被推进过——
               所以表里只有 "0" 那一格是真账；读档时压回一条串，老档的雾不白丢 */
            const fogLen = mapBounds(zid).w * mapBounds(zid).h;
            const okFog = (s) => typeof s === "string" && s.length === fogLen && /^[01]+$/.test(s);
            let fog = "";
            if (okFog(e.fog)) fog = e.fog;
            else if (e.fog && typeof e.fog === "object") {
                const ks = Object.keys(e.fog).filter((k) => okFog(e.fog[k]));
                fog = okFog(e.fog["0"]) ? e.fog["0"] : (ks.length ? e.fog[ks[0]] : "");
            }
            /* 神社借物背包：lamp 为照妖灯盏数（十盏封顶即背包上限；视野光圆半径＝盏数＋本档 LAMP_RADIUS 加成）、key 非负整数（铜生肖钥，由村民委托相授）、
               ferry 为 🌊 渡具（本章限时，最多一副——一副船只开一道门）、chisel 为 ⛏️ 锤凿（未羊限时，最多一套，一套只砸一块石）、saw 为 ✂️ 短锯（亥猪限时，最多一把；与 🚣 破筏分账，锯的是修筏人的料），均为本章限时道具；
               rev：本章王子/公主已被击败、记忆层整章探明（当前视野照旧归灯）；keyQuest：委托换钥进度 0 未接 / 1 已接 / 2 已得钥 */
            let inv = { lamp: 0, key: 0, ferry: 0, chisel: 0, saw: 0 };
            if (e.inv && typeof e.inv === "object") {
                inv = { lamp: capped(MD && MD.LAMP_CAP, int(e.inv.lamp, 0)), key: int(e.inv.key, 0), ferry: Math.min(1, int(e.inv.ferry, 0)), chisel: Math.min(1, int(e.inv.chisel, 0)), saw: Math.min(1, int(e.inv.saw, 0)) };
            }
            /* 🎴 偷卡账本：战败掉卡被哪只实体捡走 {entId, cardId, name}，两个 id 必须是字符串 */
            const thief = Array.isArray(e.thief) ? e.thief.filter((t) =>
                t && typeof t === "object" && typeof t.entId === "string" && typeof t.cardId === "string"
            ).map((t) => ({ entId: t.entId, cardId: t.cardId, name: typeof t.name === "string" ? t.name : "" })) : [];
            /* 野怪分档终身额度计数：只认三档、只收非负整数（gamemap 的 ROAM_QUOTA 是额度真源） */
            const tierKills = {};
            if (e.tierKills && typeof e.tierKills === "object") {
                ["normal", "demon", "captain"].forEach((t) => {
                    const n = int(e.tierKills[t], 0);
                    if (n > 0) tierKills[t] = n;
                });
            }
            /* 🌿 放火账：burned＝已烧成灰的格子索引（须落在地图尺寸内，越界索引会把语义跑到别的格子上）、
               burns＝这一界用掉了几把火。这里夹 terrain 的 BURN_QUOTA。**2026-10-16 前这条注释在撒谎**：
               它写着「只夹封顶」，代码却只写 `int(e.burns, 0)` 根本没有上限，全靠 chapterState 事后补夹
               兜住——sanitize 层自己那句承诺是空的。实际给几把仍由 gamemap 按本章毒量折算 */
            const burnBounds = mapBounds(zid);
            const fogCells = burnBounds.w * burnBounds.h;
            const burned = Array.isArray(e.burned) ? e.burned.filter((n) => {
                const v = Number(n);
                return Number.isInteger(v) && v >= 0 && v < fogCells;
            }).map(Number) : [];
            /* 🌳 摇过的树：格子索引，与 burned 同一本册子（越界索引会把语义跑到别的格子上）。
               漏这一行＝读档重进本界，摇过的树又挂上果，一掌回补变成无限血 */
            const shaken = Array.isArray(e.shaken) ? e.shaken.filter((n) => {
                const v = Number(n);
                return Number.isInteger(v) && v >= 0 && v < fogCells;
            }).map(Number) : [];
            /* 🔚 念过话的死兜：格子索引，与 shaken 同一本册子（越界索引会把语义跑到别的格子上）。
               漏这一行＝刷新一次同一格又能听一遍，那本"一格只念一次"的账白记 */
            const deadEndRead = Array.isArray(e.deadEndRead) ? e.deadEndRead.filter((n) => {
                const v = Number(n);
                return Number.isInteger(v) && v >= 0 && v < fogCells;
            }).map(Number) : [];
            out[zid] = {
                cleared: Array.isArray(e.cleared) ? e.cleared.filter((x) => typeof x === "string") : [],
                opened: Array.isArray(e.opened) ? e.opened.filter((x) => typeof x === "string") : [],
                /* 🕳️ 破封未胜的妖洞：钥匙已付、镇洞妖还守着——漏掉这一行，读档等于把这一仗和整洞珍藏一起吞掉 */
                doorGuard: Array.isArray(e.doorGuard) ? e.doorGuard.filter((x) => typeof x === "string") : [],
                c1: c1Payload(zid, e.c1),
                bonus,
                roam,
                thief,
                burned,
                shaken,
                deadEndRead,
                burns: capped(TR && TR.BURN_QUOTA, int(e.burns, 0)),
                kills: int(e.kills, 0),
                tierKills,
                /* 🌊 渡口那一手付出去的一条船：0 没架、1 架开，账跟着这一界走。
                   不在白名单里＝读档即蒸发，玩家会站在一道自己亲手架开的渡口前被告知「需要渡船」。
                   旧档在这里记过「架开的是第几片的门」（区域序号＋1），那一维已随轮换一起摘掉：
                   任何非 0 一律读成「这一界的门开着」，Math.min 把老值收进 0/1 */
                gateOpen: Math.min(1, int(e.gateOpen, 0)),
                /* 🚣 亥猪修筏那一本账：0 未听 / 1 已知要去锯树 / 2 筏已修讫（= 闸口认这副筏）。
                   漏这一行＝刷新一次筏又烂一回，玩家会站在自己亲手修好的筏前重新听一遍委托 */
                boatQuest: Math.min(2, int(e.boatQuest, 0)),
                keyQuest: Math.min(2, int(e.keyQuest, 0)),
                /* 委托一形态：kills＝斩妖变体（默认，兼容没写这字段的旧档）/ herb＝采药 /
                   dig＝挖那一处埋物 / beast＝蹲那一只兽；缺号一律回落 kills，
                   写歪的值不许在场上凭空多出一张交得了差的单。
                   herbQuest 只记接单后采到的株数，errand 只记埋物或寻兽那一件到手没有——
                   后两样交的是"一件东西"，所以那本账是 0/1，不另开"挖了几处、蹲了几只" */
                questKind: ["herb", "dig", "beast"].indexOf(e.questKind) !== -1 ? e.questKind : "kills",
                herbQuest: capped(NP && NP.QUEST_NEED, int(e.herbQuest, 0)),
                errand: Math.min(1, int(e.errand, 0)),
                passQuest: Math.min(2, int(e.passQuest, 0)),
                /* 🎣 这一界钓过哪几处渔位：与 🌳 shaken 同一本册子（格子索引），
                   漏这一行＝读档重进本界，钓过的渔位又把 🎣 牌挂回来，两处变成无限口粮。
                   2026-10-16 从"钓过几尾"这个数换成"钓过哪几处"：地上有牌，牌就得说得清
                   "这一处还有没有鱼"，只数尾数做不到（同一处钓两尾、另一处那张牌还亮着＝假牌）。
                   ⚠️ 老档里那一格是个数字，读不进这一册，按空册子起步（本界重新钓得）——
                   改账的形就要付这一次，记在 §1.67。 */
                fishedSpots: Array.isArray(e.fishedSpots) ? e.fishedSpots.filter((n) => {
                    const v = Number(n);
                    return Number.isInteger(v) && v >= 0 && v < fogCells;
                }).map(Number) : [],
                /* 💧 这一界饮过几眼泉：封顶从 mapdata 的 SPRING_QUOTA 现读（不再抄那个 2）。
                   漏这一行＝刷新一次就又能饮，两眼变成无限蓝条；与 🎣 渔位册同一条界内计数口径 */
                springs: capped(MD && MD.SPRING_QUOTA, int(e.springs, 0)),
                /* 💧 这一界实撒了几眼泉（0..SPRING_QUOTA）：泉位是地图属性、不进档，
                   终章 🧾 要摊前面每一界"还欠几眼"时只能问这个数。漏这一行＝出了本界就量不到，
                   那一界的泉眼债只能不报。旧档没有这个键＝0：宁可不报，也不按配额凭空补两眼 */
                springTotal: capped(MD && MD.SPRING_QUOTA, int(e.springTotal, 0)),
                /* 🍑 这一界摇过几回果树：封顶从 mapdata 的 GROVE_QUOTA 现读，循 springs 先例。
                   漏这一行＝读档重进本界，摘过的果树又挂上果，配额被绕过＝无限蓝碎晶 */
                groves: capped(MD && MD.GROVE_QUOTA, int(e.groves, 0)),
                /* 🐾 这一界的两本界级册子（物种键，不是坐标）：laidBeasts＝真落过地的脸（图鉴那句「还差几张」的分母），
                   metBeasts＝你挨到它、它开口了的那几张。漏哪一行＝读档后收据与分母各回各的零：
                   玩家会站在自己亲手见全过的那几界前，被图鉴告知「一张都没见过」。
                   ⚠️ 实体那一层（站在哪一格、让没让开、这一趟攒到几毫秒）照旧不入档——这里存的是这一界有过哪几张脸。
                   去重夹在这里（与 fishedSpots 同一口径）：图鉴那两行量的就是这个数组的长度，一张脸记两遍就成了「还差负一张」 */
                laidBeasts: Array.isArray(e.laidBeasts) ? e.laidBeasts.filter((x, i, a) => typeof x === "string" && a.indexOf(x) === i) : [],
                metBeasts: Array.isArray(e.metBeasts) ? e.metBeasts.filter((x, i, a) => typeof x === "string" && a.indexOf(x) === i) : [],
                /* 🐾 它说过的话（2026-10-24）：物种键 → 六槽原文（引路／惊散／猜拳／蹲看／点灯／指箱）。
                   图鉴界兽页那一栏读的就是这本册子；漏这一行＝刷新一次"听过的"全变成"还没听过"，
                   而脸和身世都还在——那比整页重置更让人不信。清洗读 mapdata 的唯一一把尺
                   （物种键只认真脸、槽名只认那五个、原文夹 200 字），别在这里另抄一份名单 */
                heardBeasts: MD && MD.sanitizeHeardBeasts ? MD.sanitizeHeardBeasts(e.heardBeasts) : {},
                rev: e.rev ? 1 : 0,
                /* 👟 这一界的跑鞋上没上脚：跟船、迷雾同一条「本章限时」口径，不登记进白名单就是读档即失速 */
                shoe: e.shoe ? 1 : 0,
                /* 🔥 这一界烧过牌没有（0 没烧 / 1 烧了）：与鞋同一族「本章限时」的口径。
                   漏这一行＝刷新一次就又能烧一张，每界一次的承诺当场作废；只收 0/1，
                   脏档写个 9 也只是一次（与 gateOpen 同一条夹法） */
                burnUsed: Math.min(1, int(e.burnUsed, 0)),
                /* 🏃 这一界还剩几点气力：封顶从 mapdata 的 `STAM_MAX` 现读，缺字段按满的一格起步
                   （旧档从没记过这口气，等于在这一界一步都没走过）。存的是数，不存坐标——与鞋、钓、火同族 */
                stam: capped(MD && MD.STAM_MAX, int(e.stam, 120)),
                /* 🌬 力竭那一位与 👣 步行零头（走了几格还没凑满一步）：漏进白名单就是
                   刷新一次力竭自己散了／零头白送两格。零头封顶读 STAM_WALK_TILES 现算，别抄 3 */
                tired: e.tired ? 1 : 0,
                walkAcc: capped(MD ? MD.STAM_WALK_TILES - 1 : 0, int(e.walkAcc, 0)),
                fog,
                inv
            };
        });
        return out;
    }

    /* 📊 生涯统计 / 🎁 保底计数：只收非负整数，收集奖励发放数封顶 5 档 */
    function sanitizeStats(raw) {
        const s = { wins: 0, losses: 0, escapes: 0, kills: 0, crits: 0, dodges: 0, dmgDealt: 0, dmgTaken: 0, codexRewards: 0, chapterUnlocksUntil: 0, packsCleared: 0 };
        if (raw && typeof raw === "object") {
            Object.keys(s).forEach((k) => {
                const n = Number(raw[k]);
                if (Number.isFinite(n) && n >= 0) s[k] = Math.floor(n);
            });
        }
        /* 收集率的档数从 player 那张表现读（同 🎒 口径：表不在场就不夹）——少一档就是白送一档奖励 */
        const tiers = root.GamePlayer && root.GamePlayer.CODEX_REWARD_TIERS;
        s.codexRewards = tiers ? Math.min(tiers.length, s.codexRewards) : s.codexRewards;
        return s;
    }

    /* 🌙 NG+ 通关计数 / 结局收集 / 已读剧情：都在独立于存档的 meta 键里，
       「再开一局」清空存档不会抹掉它们——否则跨周目永远只有 1/3 个结局 */
    const NG_KEY = "liyue_ng";
    const META_KEY = "liyue_meta";
    function readMeta() {
        const out = { endings: {}, readNodes: {}, helpChecked: {} };
        if (!HAS_LS) return out;
        let raw;
        try { raw = localStorage.getItem(META_KEY); }
        catch (e) { noteStorageFailure(e); return out; }
        try {
            const o = JSON.parse(raw || "null");
            if (o && typeof o === "object") {
                if (o.endings && typeof o.endings === "object") out.endings = o.endings;
                if (o.readNodes && typeof o.readNodes === "object") out.readNodes = o.readNodes;
                /* 🔍 帮助搜索查过的条目（键＝那条的标题句）：与已读剧情同族，「再开一局」抹不掉——
                   查过就是查过，跟着这台设备走，不跟着某一局的存档走 */
                if (o.helpChecked && typeof o.helpChecked === "object") out.helpChecked = o.helpChecked;
            }
        } catch (e) { /* 脏数据当没有 */ }
        return out;
    }
    function writeMeta(patch) {
        if (!HAS_LS) return;
        const m = readMeta();
        Object.assign(m, patch || {});
        try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch (e) { sideFail("跨周目 meta 没写进去（结局收集与已读剧情这次没落盘）", e); }
    }
    /** 该结局是否在任何一周目里见过：只认 meta 键，本局的 flags 会随存档一起清空 */
    function endingSeen(key) {
        return !!readMeta().endings[key];
    }
    function markEnding(key) {
        if (!key || endingSeen(key)) return;
        writeMeta({ endings: Object.assign({}, readMeta().endings, { [key]: 1 }) });
    }
    function seenEndingCount() {
        return ["ending_a", "ending_b", "ending_c"].filter((id) => endingSeen(id)).length;
    }
    function nodeRead(id) {
        return !!readMeta().readNodes[id];
    }
    function metaReadCount() {
        return Object.keys(readMeta().readNodes).length;
    }
    function markNodesRead(ids) {
        if (!ids || !ids.length) return;
        const rn = readMeta().readNodes;
        const fresh = ids.filter((id) => !rn[id]);
        if (!fresh.length) return;                     // 每个节点只落一次盘，别每帧写 localStorage
        fresh.forEach((id) => { rn[id] = 1; });
        writeMeta({ readNodes: rn });
    }
    /* 🔍 帮助搜索的账（2026-11-07）：键＝被搜到那条的标题句（不是位置，条目重排照样认得），值＝1。
       口径与已读剧情一模一样：只在出现新条目时落一次盘——搜索框每敲一个字都敲 localStorage 是不行的。
       清空搜索框不删账：这一本记的是「你查过」，不是「你现在正在查」。 */
    function helpCheckedMap() {
        return readMeta().helpChecked;
    }
    function markHelpChecked(titles) {
        if (!titles || !titles.length) return 0;
        const hc = readMeta().helpChecked;
        const fresh = titles.filter((t) => typeof t === "string" && t && !hc[t]);
        if (!fresh.length) return 0;                   // 查过的还是那几条：一个字都不写
        fresh.forEach((t) => { hc[t] = 1; });
        writeMeta({ helpChecked: hc });
        return fresh.length;
    }
    function readNg() {
        if (!HAS_LS) return 0;
        let raw;
        try { raw = localStorage.getItem(NG_KEY); }
        catch (e) { noteStorageFailure(e); return 0; }
        try {
            const o = JSON.parse(raw || "null");
            const n = o && Number(o.clears);
            return Number.isFinite(n) && n > 0 ? Math.min(99, Math.floor(n)) : 0;
        } catch (e) { return 0; }
    }
    function bumpNg() {
        const n = readNg() + 1;
        try { localStorage.setItem(NG_KEY, JSON.stringify({ clears: n })); } catch (e) { sideFail("NG+ 传承没写进去（通关计数这次没落盘）", e); }
        return n;
    }

    function readRawSave() {
        if (!HAS_LS) return null;
        const current = readSlotIndex();
        if (!current.ok) { noteStorageFailure(current.error); return null; }
        let raw;
        try { raw = localStorage.getItem(slotKey(current.value.active)); }
        catch (err) { noteStorageFailure(err); console.error("readRawSave error:", err); return null; }
        try { return raw ? JSON.parse(raw) : null; }
        catch (err) { console.error("readRawSave error:", err); return null; }
    }

    function loadGame() {
        const obj = readRawSave();
        if (!obj) return false;
        GAME._restore = obj;
        return true;
    }

    function applyRestoreIfNeeded() {
        if (!GAME._restore) return;
        checkSlotConflict();        // 读的是这份槽位：先确认没有另一个标签页也在写它
        const obj = GAME._restore;
        /* 【修复】version 从未校验 + player 无类型检查：手改/残缺存档会以 TypeError 炸穿 initGame，
           报错还指向「data.json 加载失败」，且 _restore 不清导致每次刷新都炸、连 🗑️ 重置按钮都出不来。
           非 v3 / player 形状不对一律当没有这份存档 */
        const playerOk = obj.player && typeof obj.player === "object" && !Array.isArray(obj.player)
            && Number.isFinite(Number(obj.player.level))
            && Number.isFinite(Number(obj.player.hpMax));
        if (obj.version !== 3 || !playerOk) {
            console.error("[存档] 版本或 player 字段不合法（version=" + obj.version + "），已当作无存档处理");
            GameLog.push("存档数据不完整或来自旧版本，无法读取——已按全新进度开始。", "warning", { toast: true });
            GAME._restore = null;
            return;
        }
        try {
            applyRestorePayload(obj);
        } finally {
            GAME._restore = null; /* 无论中途抛什么都清掉，失败不阻塞后续 initGame 步骤 */
        }
    }

    function applyRestorePayload(obj) {
        if (obj.player) {
            GAME.player = obj.player;
            if (!GAME.player.perm) GAME.player.perm = { atkPercent: 0, defPercent: 0, hpMultiplier: 1, mpMultiplier: 1, crit: 0, dodge: 0, res: 0 };
            /* 🌟 星辉是后加的字段：旧档按"没攒过"处理，已发放的永久加成留在 perm 里不会重复叠加 */
            GAME.player.starlight = Number(GAME.player.starlight) || 0;
            /* 阶数计数器也 clamp 到上限：伪造的 999 不该原样印在 HUD 上（加成留在 perm 里，这里只修显示账） */
            GAME.player.starRank = Math.min(root.STARLIGHT_MAX || 10, Math.max(0, Math.floor(Number(GAME.player.starRank) || 0)));
            /* 🈹 封牌换力：旧档没有这个键＝0；伪造的 999 不许原样印成攻击 */
            GAME.player.sealAtk = Math.min(root.SEAL_ATK_CAP || 10, Math.max(0, Math.floor(Number(GAME.player.sealAtk) || 0)));
            /* 永久卡整局上限的计数：旧档从 0 开始算（旧档里已经刷出来的 perm 保留，但往后不再能刷） */
            if (!GAME.player.permUses || typeof GAME.player.permUses !== "object") GAME.player.permUses = {};
            /* 稀有度预算的记账同理：旧档没法把已吃掉的 perm 归到某个来源上，只能从空账起算 */
            if (!GAME.player.permGains || typeof GAME.player.permGains !== "object") GAME.player.permGains = {};
            if (!GAME.player.statuses) GAME.player.statuses = {};
        }
        GAME.deadUniques = Array.isArray(obj.deadUniques) ? obj.deadUniques : [];
        GAME.revengeQueue = Array.isArray(obj.revengeQueue) ? obj.revengeQueue : [];
        /* 碾压名册：只收仍在敌表里的字符串 id（改名/删怪后旧账自然作废，不会误秒不存在的怪） */
        GAME.defeatedNormal = Array.isArray(obj.defeatedNormal)
            ? obj.defeatedNormal.filter((id) => typeof id === "string"
                && (GAME.data && GAME.data.enemies || []).some((e) => e.id === id))
            : [];
        GAME.chapterProgress = typeof obj.chapterProgress === "number" ? obj.chapterProgress : 0;
        /* 章节游标：旧档没写过它，留 null 让 currentChapterIndex() 按阵亡名册反推一次，别一上来把玩家摔回第 1 章 */
        const savedChapter = Math.floor(Number(obj.chapterIndex));
        GAME.chapterIndex = savedChapter >= 1 ? Math.min(savedChapter, C.CHAPTER_ORDER.length + 1) : null;
        GAME.wanderingKing = typeof obj.wanderingKing === "string" ? obj.wanderingKing : null;
        GAME.mapMode = obj.mapMode !== false;
        GAME.runMode = obj.runMode !== false;   // 旧档没这字段：默认按奔跑
        GAME.stats = sanitizeStats(obj.stats);
        /* 保底计数的上限＝battle 那条触发判据（`GAME.rewardPity >= 5` 随即清零）本身。
           从前这里写 10、比真源宽一倍：脏档读到 6~9 会带着一个"立刻保底"的值进战斗。
           那条判据没导出常量，所以由 rules 把这两个数钉在一起——改一边不改另一边当场红 */
        GAME.rewardPity = Math.min(5, Math.max(0, Math.floor(Number(obj.rewardPity) || 0)));
        /* 🎒 老档没有行囊这一格：补成空包（两格都是 0），别让"跨章带走的那一口饼／那一份帖"在读取那一刻凭空多出来。
           上限那一夹只在生成器在场时才做（同上面 64 那条口径：不在场就宁可不夹，绝不自己编一个数） */
        GAME.bag = { snack: Math.max(0, Math.floor(Number(obj.bag && obj.bag.snack) || 0)), letter: Math.max(0, Math.floor(Number(obj.bag && obj.bag.letter) || 0)) };
        const bagCap = root.GameMapData && root.GameMapData.SNACK_CAP;
        if (bagCap) GAME.bag.snack = Math.min(bagCap, GAME.bag.snack);
        const letterCap = root.GameMapData && root.GameMapData.LETTER_CAP;
        if (letterCap) GAME.bag.letter = Math.min(letterCap, GAME.bag.letter);
        /* 🧭 罗盘只认存档里那一个 true：老档没有这个键＝没有罗盘（不回补，同「旧档全不用管」）。
           只收严格布尔是故意的——存一个 1 或 "yes" 进来也当没拿，画图闸只认 "有了/没有" 两态 */
        GAME.compass = obj.compass === true;
        /* 💎 碎片是每张卡一本账（cardId → 枚数）。老档的三档键在 sanitizeShards 里整批丢弃，
           不折算、不迁移（作者 2026-10-21：「旧的存档全都不用管」） */
        GAME.shards = sanitizeShards(obj.shards);
        /* 🎲 本局配点种子：读档必须拿回存档里那一颗，同一局才摇出同一副家底。
           老档没这个键一律落成 **0＝不摇**（那条「新默认＝现状不变」的口径），
           页面刚 mint 的那颗随机数在这里被存档值覆盖——覆盖发生在建图之前，见 gamemap 的 build() */
        GAME.runSalt = Number.isFinite(Number(obj.runSalt)) && Number(obj.runSalt) > 0 ? Math.floor(Number(obj.runSalt)) : 0;
        GAME.mapState = sanitizeMapState(obj.mapState);
        /* 👟 老档只有一个「整局永久解锁」的全局位、没按界记过账：按 opened 里开过的 shoe 实体 id 反推补上新账，
           免得读档瞬间失速；没捡过鞋的界照新规矩仍只能步行（id 前缀只有 shoe 与 shrine，"shoe" 撞不上后者） */
        if (obj.shoeUnlocked) Object.keys(GAME.mapState).forEach((zid) => {
            const st = GAME.mapState[zid];
            if (!st.shoe && st.opened.some((id) => id.indexOf("shoe") === 0)) st.shoe = 1;
        });
        const unlockedIds = Array.isArray(obj.unlockedIds) ? obj.unlockedIds : [];
        const deployedIds = Array.isArray(obj.deployedIds) ? obj.deployedIds : [];
        GAME.unlockedCards = unlockedIds.map((id) => (GAME.cardMap[id] ? U.deepClone(GAME.cardMap[id]) : null)).filter(Boolean);
        GAME.deployedCards = deployedIds.map((id) => (GAME.cardMap[id] ? U.deepClone(GAME.cardMap[id]) : null)).filter(Boolean);

        if (obj.storyState && root.StoryEngine) root.StoryEngine.loadState(obj.storyState);

        updateBattleLimits();
        recalcPlayerStats();
        /* 读档后进场章节可能比计数器高（旧档根本没有这张表），就地补发该章及以前的解锁卡 */
        if (root.grantChapterUnlocks) root.grantChapterUnlocks();
        /* 【修复】读档后全量刷新：progress/enemies/buttons 也要重画，否则章节进度等仍是旧档视图 */
        GameFx.dirty("collection"); GameFx.dirty("deployed"); GameFx.refreshAll();
        /* 地图层按刚读入的进度重建（不能清掉 mapState） */
        if (root.GameMap) {
            root.GameMap.resetAll(false);
            GAME.mapEncounter = null;
            if (root.GameViews) root.GameViews.sync();
        }
        GameLog.push("存档已读取", "info");
    }

    function clearSave() {
        return clearSlot(activeSlot());
    }

    const GameSave = { saveGame, loadGame, applyRestoreIfNeeded, clearSave, readRawSave, sanitizeStats, readNg, bumpNg,
        isStorageAvailable, getStorageError, onStorageFailure,
        endingSeen, markEnding, seenEndingCount, nodeRead, metaReadCount, markNodesRead,
        helpCheckedMap, markHelpChecked,
        checkSlotConflict, claimSlot, readConflictingBeat, HB_TTL,
        SLOT_COUNT, activeSlot, slotName, slotList, renameSlot, clearSlot, switchSlot };
    root.GameSave = GameSave;
    Object.assign(root, { saveGame: GameSave.saveGame, loadGame: GameSave.loadGame, applyRestoreIfNeeded: GameSave.applyRestoreIfNeeded });
    if (typeof module !== "undefined" && module.exports) module.exports = GameSave;
})(typeof globalThis !== "undefined" ? globalThis : window);
