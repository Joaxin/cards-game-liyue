/* =========================================================
 * gamemap.js — Canvas 2D 地图探索层
 * 职责：渲染章节地图、角色移动与碰撞、摄像机、可见敌人接触开战、
 *       宝箱/篝火拾取、小地图，以及与战斗层的往返衔接。
 * 约定：本模块不改动任何战斗数值，只负责「在哪里遇到谁」。
 *       地形效果（terrain.js）也照这条走：地图侧的掉血/减速自己记账，
 *       只有开战那一拍才把脚下的地翻译成一场战斗的状态。
 * ========================================================= */
(function (root) {
    "use strict";
    const C = root.GameConst;
    const M = root.GameMapData;
    const TR = root.GameTerrain;
    const GAME = root.GAME;
    /* 日志左栏那张分类图标读的是 entry.cat；归属由这一行给，本文件的调用点不用各写一遍 */
    const GameLog = root.GameLog.scoped("map");

    const PLAYER_BOX = 9;       /* 碰撞盒半宽（px）：tile=32 时仍可穿过单格通道 */
    const PLAYER_SPEED = 140;
    const RUN_MULT = 1.5;       /* 疾风跑鞋：跑比走快一半——同一个倍率也是收费格那一脚的过路费倍数（见 runTollMul） */
    const ENEMY_SPEED = 42;
    const TRIGGER_DIST = 0.72;  /* 接触判定（格）：怪、宝箱、灯、物产这类「踩过才有」的实体 */
    /* 搭话判定单独一档：一格 32px，0.72 格＝23px，站在村民正对的邻格中心是 32px，
       于是「走到他四周」永远不触发、只能精准踩点。村民是走近就能说话的角色，不该共用踩点的圈 */
    const TALK_DIST = 1.45;     /* 搭话半径（格）：正对的邻格也算「走到跟前」 */
    const LOCK_MS = 1100;
    const LAMP_LIT_REVEAL_R = 8;    /* 🏮 十灯夜行：终界拾灯就地「开眼」那一圈的半径——比本界风物那两位（7 格）窄、比夜明珠（9 格）矮一头，灯是十盏的量，单盏就不该顶过一颗珠 */
    /* 一盏灯都没有时脚下看得清的那一圈：中心＋上下左右。这份清单是「无灯视野」的唯一真源——
       visionMask 走它点格，HUD 那句与换界那一拍念的是它的长度；别处再写一个 5 就是第二张嘴 */
    const DARK_CROSS = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]];

    /* 同生肖的杂兵/妖/队长 emoji 相同，只能靠体型+光环+角标分级（配色对齐 svg-templates 的 RANK_STYLE）。
       阶位色＝中国色：妖(恶魔红,钉死) / 队长(石青 #2e6b8a) / 公主(藕荷 #c2557a) / 王子·领袖(黛 #5b4b8a) / 王(古铜金 #b08a3e)。
       这套 ring 值必须与 RANK_STYLE.border 逐档字节一致（见 tests/enemy-visual.test.cjs） */
    const TIER_STYLE = {
        normal: { size: 22, ring: null, badge: "", label: false },
        demon: { size: 28, ring: "#DC2626", badge: "妖", label: false },
        captain: { size: 40, ring: "#2e6b8a", badge: "队", label: true },
        prince: { size: 46, ring: "#5b4b8a", badge: "", label: true },
        princess: { size: 46, ring: "#c2557a", badge: "", label: true },
        king: { size: 56, ring: "#b08a3e", badge: "", label: true }
    };
    const tierStyle = (e) => (e.kind === "enemy" ? (TIER_STYLE[e.tier] || TIER_STYLE.normal) : { size: e.kind === "door" ? 30 : e.kind === "beast" ? 19 : 24, ring: null, badge: "", label: e.kind === "npc" });
    /* 每条分支三样：emoji（兜底脸）、label（名字牌）、shape（手绘墨线字形的形状标识）。
       shape 只是画法，判定与拾取一个字都不看它——漏了 shape 的分支照旧回落 emoji。 */
    const ENT_VIEW = {
        chest: { emoji: "🎁", label: "宝箱", shape: "chest" },
        shrine: { emoji: "🔥", label: "篝火", shape: "shrine" },
        door: { emoji: "🕳️", label: "妖洞石封", shape: "door" },
        herb: { emoji: "🌿", label: "药草", shape: "herb" },
        /* 🤝 扎堆守藏的箱笼：漏了这一支它会顶着一只宝箱的脸（ENT_VIEW 兜底是 chest），
           玩家会以为点一下就能开——它其实锁在一圈同族身后 */
        cache: { emoji: "🤝", label: "扎堆箱笼", shape: "cache" },
        /* 渡口的脸写在生成器里（⚓）：这里补一份，漏了它它就会顶着一盏照妖灯的名字 */
        gate: { emoji: "⚓", label: "渡口", shape: "gate" },
        /* 🏺 委托一的埋物变体：脸与名都从 mapdata 那张表读，别处不许另抄。
           漏了这一支它会顶着一只宝箱的脸——玩家会以为踩上去就开箱，其实那是村民埋下的那一处新土 */
        buried: { emoji: "🏺", label: "埋着的陶罐", shape: "buried" },
        /* ✂️ 砍砸格：漏了这一支它会顶着宝箱脸——玩家会以为踩上去就有东西，其实它在等你掏工具 */
        carve: { emoji: "✂️", label: "可锯的大树", shape: "carve" },
        /* 🍑 果树：漏了这一支它会顶着一只宝箱的脸——玩家会以为踩上去就开箱，其实它只掉一把碎晶 */
        grove: { emoji: "🍑", label: "果树", shape: "grove" },
        /* 🕸️ 诱饵：真脸与真名按本界读 mapdata 的 TRAP_CHAPTERS（见 entView），这一条只是兜底。
           漏了它，没配置到的界会把饵画成宝箱——玩家会以为踩上去就开箱，其实踩响的是一圈埋伏 */
        trap: { emoji: "📦", label: "没人看守的箱笼", shape: "trap" }
    };
    function entView(e, def, zid) {
        if (e.kind === "enemy") return { emoji: def.emoji || "👾", label: def.name };
        if (e.kind === "item") {
            if (e.item === "shoe") return { emoji: "👟", label: "疾风跑鞋" };
        /* 🍘 干粮：脸与名都从 mapdata 那张表读，别处不许另抄（漏了这一支它会顶着一盏照妖灯的名字） */
        if (e.item === "snack") return { emoji: M.SNACK.emoji, label: M.SNACK.name };
        /* 📨 请战帖：同一张嘴——脸与名都从 mapdata 的表读，别处不许另抄 */
        if (e.item === "letter") return { emoji: M.LETTER.emoji, label: M.LETTER.name };
            /* 🚧 障带钥匙：脸与名字都取自本界的障带配置（一族一张脸），缺号那章根本没有这一支 */
            if (e.item === "ferry") {
                const f = M.barrierOf(zid || S.zid);
                return f ? { emoji: f.emoji, label: f.name } : { emoji: e.glyph || "🛶", label: "开路具" };
            }
            /* ✂️ 锤凿：未羊的第二件工具，脸与名都从 mapdata 的表读，别处不许另抄一份 */
            if (e.item === "chisel") {
                const c = M.CHISEL || { emoji: "⛏️", name: "锤凿" };
                return { emoji: c.emoji, label: c.name };
            }
            /* ✂️ 短锯：亥猪的第二件工具（修筏人的家伙），同一族同一口井 */
            if (e.item === "saw") {
                const w = M.SAW || { emoji: "✂️", name: "短锯" };
                return { emoji: w.emoji, label: w.name };
            }
            /* 漏了这一支＝本界风物在图上顶着一盏照妖灯，玩家按灯的名字去找它、按别的名字捡到它 */
            if (e.item === "prop") {
                const p = M.propOf(zid || S.zid);
                return { emoji: p.emoji, label: p.name };
            }
            return { emoji: "🏮", label: "照妖灯", shape: "lamp" };
        }
        /* ✂️ 砍砸格的脸就是那件工具：工具挂在障碍上才自解释「这棵树可以锯」；
           岩格一律 ⛏️，猪界湿柴一律 ✂️（它的锯不挂在闸口上），树格读本界钥匙的脸（申猴正是 ✂️），漏了配置才回落 */
        if (e.kind === "carve") {
            if (e.material === "rock") return { emoji: (M.CHISEL || {}).emoji || "⛏️", label: "可砸的巨石" };
            if (e.material === "raftwood") return { emoji: (M.SAW || {}).emoji || "✂️", label: "可锯的湿柴" };
            const f = M.barrierOf(zid || S.zid);
            return { emoji: (f && f.emoji) || "✂️", label: "可锯的大树" };
        }
        if (e.kind === "npc") {
            /* 🧭 罗盘匠搭的是村民这套管线（搭话圈、沉默、💬 牌），只换脸与名字：
               名字与脸由 npctalk 的 giverView 现读，配置缺号才落回 🧭／罗盘匠 */
            if (e.giver === "compass") {
                const g = root.GameNpcTalk && root.GameNpcTalk.giverView ? root.GameNpcTalk.giverView() : null;
                return { emoji: (g && g.emoji) || "🧭", label: (g && g.name) || "罗盘匠" };
            }
            const meta = C.CHAPTER_META[zid] || {};
            return { emoji: meta.emoji || "🙂", label: (root.GameNpcTalk && root.GameNpcTalk.nameOf(zid)) || "生肖村民" };
        }
        /* 🕸️ 诱饵的脸与名按本界现读：六界的饵各不相同（酒瓮/钱袋/肉骨/薯筐/宝匣/龙涎珠），
           别处不许另抄一份；配置缺号才回落到 ENT_VIEW 那只兜底箱笼 */
        if (e.kind === "trap") {
            const t = M.trapOf ? M.trapOf(zid || e.trap || S.zid) : null;
            return t ? { emoji: t.glyph, label: t.name } : (ENT_VIEW.trap || ENT_VIEW.chest);
        }
        return ENT_VIEW[e.kind] || ENT_VIEW.chest;
    }

    const S = {
        map: null, zid: null, ents: [],
        area: null, caveBackup: null,
        player: { x: 0, y: 0, dir: 1, moving: false, running: false },
        cam: { x: 0, y: 0 },
        keys: Object.create(null),
        lastSafe: { x: 0, y: 0 },
        pending: null,
        /* ✂️ 砍砸确认弹窗正挂在谁身上：全场只许一个，答与不答都由 respondCarve 收口 */
        pendingCarve: null,
        /* 💢📨 游荡复仇体那句「接不接」正挂在谁身上：借的是同一副弹窗与同一个收口，同样只许一个 */
        pendingLetter: null,
        lockUntil: 0,
        raf: 0, running: false, lastTs: 0, hudAt: 0,
        viewW: 0, viewH: 0,
        zoom: 1, fitZoom: 1, dpr: 1,
        fx: [],
        dust: [], lastDust: 0,
        fog: null, fov: null, fogFlushAt: 0,
        /* 👣 跟脚：引路兽每落一格留一枚会淡掉的脚印。纯画面账——不进存档、不参与碰撞/视野判定，
           换界与重建一律清空（别的兽不 follow，所以这串只有它在走时才非空） */
        footprints: [],
        /* 🔥 烟是第二张地图：烧掉一片草，那片地上空起一柱余烟，烟罩得住的那几格在烟散之前是**看得见的**。
           记的是"烟还在的这一段时间"，不是"这一格探明了"——所以只写当前可见那一张（S.fov），
           从不写记忆层（S.fog），也从不进存档：烟会散，散了就当没看过。纯画面＋视野账，不碰碰撞 */
        smokes: [],
        /* 🌫 雾里替你点灯的计时（纯运行态，一个字不进存档）：黑着站了多久 / 下一次还请得动人的时刻 */
        lampIdleMs: 0, lampCoolUntil: 0,
        terrain: null, lastTile: -1, wardUntil: 0, resistUntil: 0, swiftUntil: 0, swiftMul: 1, terrLogAt: 0,
        fishMs: 0, fishAt: 0, fishCell: -1, fishStamp: 0, fishOk: false,
        shakeMs: 0, shakeAt: 0, springMs: 0, springAt: 0,
        stamIdle: 0, stamRegenAcc: 0,
        /* 👣 玩家跟兽走（候选 4）：锁定一只界兽后自动朝它移动，拉远/换界/手动操作即解除。
           纯运行态，一个字节都不进存档；掉落的碎晶是场上的实体，也不写进 mapState */
        lead: null
    };

    /* ---------- 事件特效与音效（扩散光环：拾取/遇敌/开门/驱雾波） ---------- */
    const sfx = (n) => { if (root.GameSfx) root.GameSfx.play(n); };
    function addFx(x, y, color, r1, dur, lw, ts) {
        S.fx.push({ x, y, color, r1, dur, lw: lw || 4, t0: ts || performance.now() });
        if (S.fx.length > 24) S.fx.shift();
    }

    /* ---------- 🖌 交互字形与靠近/悬停反馈（纯表现层：判据、拾取、遇敌一个字都不看它） ----------
       ① ENT_VIEW 每条分支的手绘墨线脸（ENT_SHAPES）：色板**只读** MapMarks.COLORS 那九色，
          不另抄一套；它缺席时整层不画、照旧回落 emoji。
       ② 靠近反馈：强度由 TRIGGER_DIST 现推（NEAR_VIS_TILES），纸色底光 + 藤黄描边，
          按压（悬停/按住）时描边转朱砂，脸抬升 2~3px。checkContacts 一个字不动。
       ③ 悬停/按压：canvas 上只记指针位置（不 preventDefault，mobile.js 的点地照旧），
          每帧现算命中，头顶出名字牌、光标切手型。
       减弱动效下：呼吸归零、抬升停在固定 2px、光圈保留。
       不用 shadowBlur / shadowColor（旧性能问题）。 */
    const NEAR_VIS_TILES = TRIGGER_DIST * 2.4;   /* 靠近反馈的外圈（格）：由接触判定现推，不另立一个数 */
    /* 指针只记位置与按没按：一个字节都不写进存档，也不参与任何判定 */
    const ptr = { x: 0, y: 0, inside: false, down: false, bound: false, hot: false };

    function markColors() {
        const MM = root.MapMarks;
        return (MM && MM.COLORS) || null;
    }
    /* 减弱动效：⚙️ 那颗开关（uiOpts.reduceMotion）与 <html> 上那两个类都认，与 ui.js 同一把尺 */
    function reduceMotionOn() {
        if (root.uiOpts && root.uiOpts.reduceMotion) return true;
        const de = root.document && root.document.documentElement;
        return !!(de && de.classList && (de.classList.contains("reduce-motion") || de.classList.contains("reduce-motion-os")));
    }
    /* 画笔三件套：与 mapmarks 同一套笔法（墨线圆头），颜色只从九色里取 */
    function gPen(ctx, K, s, w) {
        ctx.strokeStyle = K.INK;
        ctx.lineWidth = Math.max(0.8, s * (w || 0.055));
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
    }
    function gPoly(ctx, pts) {
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.closePath();
    }
    function gBox(ctx, x, y, w, h, r) {
        const rr = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + rr, y);
        ctx.lineTo(x + w - rr, y); ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
        ctx.lineTo(x + w, y + h - rr); ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
        ctx.lineTo(x + rr, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
        ctx.lineTo(x, y + rr); ctx.quadraticCurveTo(x, y, x + rr, y);
        ctx.closePath();
    }
    function gDot(ctx, x, y, r, fill) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 6.283);
        ctx.fillStyle = fill;
        ctx.fill();
    }
    /* 一只带拱盖的箱笼（宝箱/扎堆箱笼/诱饵共用箱身，差别在锁扣、绳、歪不歪） */
    function gCrate(ctx, K, cx, cy, s, body, lid) {
        gBox(ctx, cx - s * 0.36, cy - s * 0.04, s * 0.72, s * 0.44, s * 0.05);
        ctx.fillStyle = body; ctx.fill(); gPen(ctx, K, s); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - s * 0.36, cy - s * 0.04);
        ctx.quadraticCurveTo(cx, cy - s * 0.48, cx + s * 0.36, cy - s * 0.04);
        ctx.closePath();
        ctx.fillStyle = lid; ctx.fill(); gPen(ctx, K, s); ctx.stroke();
    }
    /* 形状表：key 与 ENT_VIEW 的 shape 一一对应（外加 item:lamp 的 "lamp"）。
       每个都画在以 (cx,cy) 为心、s 为高的格子里，轮廓两两分得开。 */
    const ENT_SHAPES = {
        /* 宝箱：方箱身 + 拱盖 + 朱砂箍 + 铜锁扣带锁孔 */
        chest(ctx, K, cx, cy, s) {
            gCrate(ctx, K, cx, cy, s, K.BRONZE, K.OCHRE);
            ctx.fillStyle = K.CINNABAR;
            ctx.fillRect(cx - s * 0.36, cy + s * 0.1, s * 0.72, s * 0.08);
            gBox(ctx, cx - s * 0.09, cy - s * 0.02, s * 0.18, s * 0.22, s * 0.04);
            ctx.fillStyle = K.GAMBOGE; ctx.fill(); gPen(ctx, K, s, 0.04); ctx.stroke();
            ctx.fillStyle = K.INK;
            ctx.beginPath(); ctx.arc(cx, cy + s * 0.06, s * 0.03, 0, 6.283); ctx.fill();
            ctx.fillRect(cx - s * 0.014, cy + s * 0.06, s * 0.028, s * 0.07);
        },
        /* 扎堆箱笼：两只错落的箱子 + 一道藤黄绳（它锁在一圈同族身后，不是点一下就开） */
        cache(ctx, K, cx, cy, s) {
            const one = (bx, by, k) => {
                gBox(ctx, bx - s * 0.3 * k, by - s * 0.02 * k, s * 0.6 * k, s * 0.4 * k, s * 0.05 * k);
                ctx.fillStyle = K.BRONZE; ctx.fill(); gPen(ctx, K, s); ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(bx - s * 0.3 * k, by - s * 0.02 * k);
                ctx.quadraticCurveTo(bx, by - s * 0.4 * k, bx + s * 0.3 * k, by - s * 0.02 * k);
                ctx.closePath();
                ctx.fillStyle = K.OCHRE; ctx.fill(); gPen(ctx, K, s); ctx.stroke();
            };
            one(cx + s * 0.18, cy - s * 0.12, 0.72);
            one(cx - s * 0.14, cy + s * 0.14, 1);
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.42, cy + s * 0.04);
            ctx.quadraticCurveTo(cx - s * 0.02, cy - s * 0.08, cx + s * 0.42, cy - s * 0.26);
            ctx.strokeStyle = K.GAMBOGE; ctx.lineWidth = Math.max(1.2, s * 0.07); ctx.stroke();
            gDot(ctx, cx - s * 0.02, cy - s * 0.06, s * 0.055, K.GAMBOGE);
        },
        /* 篝火：石座 + 三层火舌 */
        shrine(ctx, K, cx, cy, s) {
            gPoly(ctx, [[cx - s * 0.42, cy + s * 0.42], [cx + s * 0.42, cy + s * 0.42],
                [cx + s * 0.28, cy + s * 0.2], [cx - s * 0.28, cy + s * 0.2]]);
            ctx.fillStyle = K.SLATE; ctx.fill(); gPen(ctx, K, s); ctx.stroke();
            const tongue = (top, wide, bottom, fill) => {
                ctx.beginPath();
                ctx.moveTo(cx, cy - s * top);
                ctx.bezierCurveTo(cx + s * wide, cy - s * top * 0.4, cx + s * wide * 0.8, cy + s * bottom * 0.6, cx, cy + s * bottom);
                ctx.bezierCurveTo(cx - s * wide * 0.8, cy + s * bottom * 0.6, cx - s * wide, cy - s * top * 0.4, cx, cy - s * top);
                ctx.fillStyle = fill; ctx.fill(); gPen(ctx, K, s); ctx.stroke();
            };
            tongue(0.5, 0.32, 0.2, K.CINNABAR);
            tongue(0.32, 0.2, 0.18, K.GAMBOGE);
            tongue(0.14, 0.1, 0.16, K.PAPER);
        },
        /* 妖洞石封：石拱 + 墨洞 + 斜贴的朱砂封条 */
        door(ctx, K, cx, cy, s) {
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.4, cy + s * 0.44);
            ctx.lineTo(cx - s * 0.4, cy - s * 0.08);
            ctx.quadraticCurveTo(cx, cy - s * 0.62, cx + s * 0.4, cy - s * 0.08);
            ctx.lineTo(cx + s * 0.4, cy + s * 0.44);
            ctx.closePath();
            ctx.fillStyle = K.SLATE; ctx.fill(); gPen(ctx, K, s); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.22, cy + s * 0.44);
            ctx.lineTo(cx - s * 0.22, cy - s * 0.02);
            ctx.quadraticCurveTo(cx, cy - s * 0.34, cx + s * 0.22, cy - s * 0.02);
            ctx.lineTo(cx + s * 0.22, cy + s * 0.44);
            ctx.closePath();
            ctx.fillStyle = K.INK; ctx.fill();
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.32, cy + s * 0.14); ctx.lineTo(cx + s * 0.32, cy - s * 0.12);
            ctx.strokeStyle = K.CINNABAR; ctx.lineWidth = Math.max(1.4, s * 0.09); ctx.stroke();
        },
        /* 药草：三片草叶 + 赭根 */
        herb(ctx, K, cx, cy, s) {
            ctx.beginPath();
            ctx.moveTo(cx, cy + s * 0.12); ctx.lineTo(cx, cy + s * 0.44);
            ctx.moveTo(cx, cy + s * 0.26); ctx.lineTo(cx - s * 0.12, cy + s * 0.4);
            ctx.moveTo(cx, cy + s * 0.3); ctx.lineTo(cx + s * 0.12, cy + s * 0.42);
            ctx.strokeStyle = K.OCHRE; ctx.lineWidth = Math.max(1.2, s * 0.07); ctx.lineCap = "round"; ctx.stroke();
            [[-0.24, 0, -0.5], [0.24, 0, 0.5], [0, -0.22, 0]].forEach(([dx, dy, rot]) => {
                ctx.save();
                ctx.translate(cx + dx * s, cy + dy * s);
                ctx.rotate(rot);
                ctx.beginPath();
                ctx.moveTo(0, s * 0.16);
                ctx.quadraticCurveTo(s * 0.17, 0, 0, -s * 0.24);
                ctx.quadraticCurveTo(-s * 0.17, 0, 0, s * 0.16);
                ctx.fillStyle = K.MALACHITE; ctx.fill(); gPen(ctx, K, s, 0.045); ctx.stroke();
                ctx.restore();
            });
        },
        /* 渡口：栈桥 + 双桩 + 水纹 */
        gate(ctx, K, cx, cy, s) {
            ctx.fillStyle = K.OCHRE;
            ctx.fillRect(cx - s * 0.44, cy - s * 0.04, s * 0.88, s * 0.14);
            gPen(ctx, K, s, 0.045); ctx.strokeRect(cx - s * 0.44, cy - s * 0.04, s * 0.88, s * 0.14);
            [-0.3, 0.3].forEach((dx) => {
                ctx.fillStyle = K.BRONZE;
                ctx.fillRect(cx + dx * s - s * 0.05, cy - s * 0.3, s * 0.1, s * 0.6);
                gPen(ctx, K, s, 0.045); ctx.strokeRect(cx + dx * s - s * 0.05, cy - s * 0.3, s * 0.1, s * 0.6);
            });
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.38, cy + s * 0.4);
            ctx.quadraticCurveTo(cx - s * 0.19, cy + s * 0.3, cx, cy + s * 0.4);
            ctx.quadraticCurveTo(cx + s * 0.19, cy + s * 0.5, cx + s * 0.38, cy + s * 0.4);
            ctx.strokeStyle = K.AZURITE; ctx.lineWidth = Math.max(1.2, s * 0.06); ctx.stroke();
        },
        /* 埋物：新土丘 + 翻土墨线。它不配有一张脸——没有锁也没有罐，只有那一处新土 */
        buried(ctx, K, cx, cy, s) {
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.42, cy + s * 0.3);
            ctx.quadraticCurveTo(cx - s * 0.2, cy - s * 0.16, cx, cy - s * 0.16);
            ctx.quadraticCurveTo(cx + s * 0.2, cy - s * 0.16, cx + s * 0.42, cy + s * 0.3);
            ctx.closePath();
            ctx.fillStyle = K.OCHRE; ctx.fill();
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.2, cy + s * 0.14); ctx.lineTo(cx - s * 0.06, cy + s * 0.06);
            ctx.moveTo(cx + s * 0.04, cy + s * 0.18); ctx.lineTo(cx + s * 0.18, cy + s * 0.08);
            ctx.moveTo(cx - s * 0.08, cy + s * 0.24); ctx.lineTo(cx + s * 0.06, cy + s * 0.24);
            gPen(ctx, K, s, 0.04); ctx.stroke();
        },
        /* 砍砸格：巨石 / 湿柴 / 大树 —— 三样都压一道藤黄工具痕（它在等你掏工具） */
        carve(ctx, K, cx, cy, s, e) {
            const m = (e && e.material) || "";
            if (m === "rock") {
                gPoly(ctx, [[cx - s * 0.42, cy + s * 0.4], [cx - s * 0.32, cy - s * 0.1], [cx - s * 0.04, cy - s * 0.38],
                    [cx + s * 0.3, cy - s * 0.2], [cx + s * 0.42, cy + s * 0.4]]);
                ctx.fillStyle = K.SLATE; ctx.fill(); gPen(ctx, K, s); ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.18, cy - s * 0.06); ctx.lineTo(cx - s * 0.06, cy + s * 0.06);
                ctx.moveTo(cx - s * 0.04, cy - s * 0.12); ctx.lineTo(cx + s * 0.08, cy);
                ctx.moveTo(cx + s * 0.1, cy - s * 0.06); ctx.lineTo(cx + s * 0.22, cy + s * 0.06);
                ctx.strokeStyle = K.GAMBOGE; ctx.lineWidth = Math.max(1.2, s * 0.06); ctx.stroke();
            } else if (m === "raftwood") {
                [-0.14, 0.14].forEach((dy, i) => {
                    gBox(ctx, cx - s * 0.4 + i * s * 0.06, cy + dy * s - s * 0.1, s * 0.76, s * 0.2, s * 0.09);
                    ctx.fillStyle = K.OCHRE; ctx.fill(); gPen(ctx, K, s, 0.045); ctx.stroke();
                });
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.1, cy - s * 0.28); ctx.lineTo(cx - s * 0.04, cy + s * 0.3);
                ctx.moveTo(cx + s * 0.06, cy - s * 0.28); ctx.lineTo(cx + s * 0.12, cy + s * 0.3);
                ctx.strokeStyle = K.GAMBOGE; ctx.lineWidth = Math.max(1.2, s * 0.06); ctx.stroke();
            } else {
                ctx.fillStyle = K.OCHRE;
                ctx.fillRect(cx - s * 0.08, cy + s * 0.06, s * 0.16, s * 0.38);
                gPen(ctx, K, s, 0.045); ctx.strokeRect(cx - s * 0.08, cy + s * 0.06, s * 0.16, s * 0.38);
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.34, cy + s * 0.02);
                ctx.quadraticCurveTo(cx - s * 0.36, cy - s * 0.36, cx, cy - s * 0.42);
                ctx.quadraticCurveTo(cx + s * 0.36, cy - s * 0.36, cx + s * 0.34, cy + s * 0.02);
                ctx.closePath();
                ctx.fillStyle = K.MALACHITE; ctx.fill(); gPen(ctx, K, s); ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.12, cy + s * 0.2); ctx.lineTo(cx + s * 0.12, cy + s * 0.3);
                ctx.moveTo(cx - s * 0.12, cy + s * 0.3); ctx.lineTo(cx + s * 0.12, cy + s * 0.2);
                ctx.strokeStyle = K.GAMBOGE; ctx.lineWidth = Math.max(1.2, s * 0.06); ctx.stroke();
            }
        },
        /* 果树：树冠 + 三枚朱砂果。它不带工具痕——摇一下就掉，不等你掏工具 */
        grove(ctx, K, cx, cy, s) {
            ctx.fillStyle = K.OCHRE;
            ctx.fillRect(cx - s * 0.07, cy + s * 0.08, s * 0.14, s * 0.36);
            gPen(ctx, K, s, 0.045); ctx.strokeRect(cx - s * 0.07, cy + s * 0.08, s * 0.14, s * 0.36);
            gDot(ctx, cx, cy - s * 0.14, s * 0.32, K.MALACHITE); gPen(ctx, K, s); ctx.stroke();
            gDot(ctx, cx - s * 0.16, cy - s * 0.2, s * 0.065, K.CINNABAR);
            gDot(ctx, cx + s * 0.14, cy - s * 0.06, s * 0.065, K.CINNABAR);
            gDot(ctx, cx + s * 0.03, cy - s * 0.32, s * 0.06, K.CINNABAR);
        },
        /* 诱饵：歪着且没有锁扣的箱子 + 一道虚线埋伏 + 两点妖气（不许画成"点一下就有东西"的宝箱脸） */
        trap(ctx, K, cx, cy, s) {
            ctx.save();
            ctx.translate(cx, cy + s * 0.08);
            ctx.rotate(-0.2);
            gCrate(ctx, K, 0, 0, s * 0.94, K.SLATE, K.OCHRE);
            ctx.restore();
            ctx.setLineDash([s * 0.09, s * 0.07]);
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.46, cy - s * 0.1);
            ctx.quadraticCurveTo(cx, cy - s * 0.56, cx + s * 0.46, cy - s * 0.1);
            ctx.strokeStyle = K.CINNABAR; ctx.lineWidth = Math.max(1.2, s * 0.05); ctx.stroke();
            ctx.setLineDash([]);
            gDot(ctx, cx - s * 0.34, cy + s * 0.34, s * 0.05, K.CINNABAR);
            gDot(ctx, cx + s * 0.36, cy + s * 0.3, s * 0.05, K.CINNABAR);
        },
        /* 照妖灯：圆灯笼 + 提梁 */
        lamp(ctx, K, cx, cy, s) {
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.14, cy - s * 0.3);
            ctx.quadraticCurveTo(cx, cy - s * 0.56, cx + s * 0.14, cy - s * 0.3);
            gPen(ctx, K, s, 0.045); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx, cy - s * 0.3);
            ctx.bezierCurveTo(cx + s * 0.4, cy - s * 0.14, cx + s * 0.4, cy + s * 0.22, cx, cy + s * 0.3);
            ctx.bezierCurveTo(cx - s * 0.4, cy + s * 0.22, cx - s * 0.4, cy - s * 0.14, cx, cy - s * 0.3);
            ctx.fillStyle = K.CINNABAR; ctx.fill(); gPen(ctx, K, s); ctx.stroke();
            ctx.fillStyle = K.BRONZE;
            ctx.fillRect(cx - s * 0.15, cy - s * 0.34, s * 0.3, s * 0.07);
            ctx.fillRect(cx - s * 0.15, cy + s * 0.27, s * 0.3, s * 0.07);
            gDot(ctx, cx, cy - s * 0.02, s * 0.12, K.GAMBOGE);
        }
    };
    /* 实体 → 形状标识。ENT_VIEW 之外的 kind（敌人/村民/界兽/别的道具）一律 null，照旧走原来的画法 */
    function entShapeOf(e) {
        if (!e) return null;
        if (e.kind === "item") return e.item === "lamp" ? "lamp" : null;
        const v = ENT_VIEW[e.kind];
        return (v && v.shape) || null;
    }
    /* 另一头并行在写的 MapProps（js/sprites/props.js）：只在它自报认得 carve/grove/gate 时借它的画法。
       它缺席、开关关掉、kindsOf 不认、或者它自己抛异常——一律 false，调用方照旧走本文件的手绘字形。 */
    const PROPS_KINDS = { carve: 1, grove: 1, gate: 1 };
    function propsDraw(ctx, e, shape, cx, cy, s, ts) {
        const P = root.MapProps;
        if (!P || !PROPS_KINDS[shape] || typeof P.draw !== "function" || typeof P.kindsOf !== "function") return false;
        try {
            /* ox/oy 交给它「屏幕坐标 → 世界格」的换算：它按 (px-ox)/tile 取确定性哈希，缺了就跟着镜头抖 */
            const frame = { zid: S.zid, kind: e.kind, material: e.material || null, item: e.item || null,
                x: e.x, y: e.y, tile: M.TILE, ts: ts || 0, ox: cx - e.x, oy: cy - e.y, airOn: true };
            if (typeof P.enabled === "function" && !P.enabled(frame)) return false;
            const kinds = P.kindsOf(frame);
            const list = Array.isArray(kinds) ? kinds : (kinds && typeof kinds === "object" ? Object.keys(kinds) : []);
            const want = list.filter((k) => typeof k === "string" && (k === shape || k === e.kind || (e.material && k === e.material)));
            if (!want.length) return false;
            return P.draw(ctx, frame, want[0], cx, cy, ts) !== false;
        } catch (err) {
            return false;
        }
    }
    /* 🐾 界兽姿态：同一物种在不同界出现时换个姿态（低头啃草/抬头警觉/展翅/缩头/鼓刺…），
       姿态号由**实体 id 确定性取模**——地图每帧重绘，不能跳变。
       🔴 单位陷阱：drawSpeciesAt 的 r 是**半径**（盘径 = 2r），而 MapMarks.draw 里那条老路
       交给 drawSpecies 的 size 是**盘径**——两者不是一回事，混用图形会大一倍或小一半。
       失败一律 false，调用方照旧落回 MapMarks.draw 的 v=0 老路，再落 emoji。 */
    function beastFace(ctx, e, cx, cy, size) {
        const MM = root.MapMarks;
        if (!MM || !e || e.kind !== "beast" || typeof MM.drawSpeciesAt !== "function") return false;
        const key = e.beast || e.key;
        const sp = MM.SPECIES && MM.SPECIES[key];
        if (!sp) return false;
        const n = Array.isArray(sp.variants) ? sp.variants.length : 1;
        /* 只吃实体 id 的确定性取模。不用 M.hashSeed：那一颗是**选点种子**，
           护栏要求每一颗都吃片号（rules.test.cjs:2746），姿态不是选点，不该混进那本账 */
        const id = String(e.id || key);
        let h = 0;
        for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 1000003;
        const v = n > 1 ? h % n : 0;
        return MM.drawSpeciesAt(ctx, key, cx, cy, Math.max(16, size * 1.45) / 2, v) === true;
    }

    /* 🏺 陈设摆放：纯表现层——只在可走的地面上按**格坐标确定性**稀疏摆（约 7%），
       避开任何实体 1 格内。不给数值、不拦路、不进存档：陈设必须「看着不像能碰」。
       一次算好、按图缓存：界兽会游荡，若每帧按当前位置重算，陈设会跟着兽的脚步忽隐忽现。
       摆放表只活在这一张图的运行期里，换界换图即重算。 */
    let PROPS_PLAN = null, PROPS_PLAN_MAP = null;
    function cellHash(x, y, salt) {
        let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(salt, 1442695041)) | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }
    function propsPlan(map, grid, ents, zid) {
        if (!map || !grid) return [];
        if (PROPS_PLAN_MAP === map && PROPS_PLAN) return PROPS_PLAN;
        const list = [];
        const P = root.MapProps;
        const TT = M.T;
        if (P && typeof P.kindsOf === "function" && TT) {
            const kinds = P.kindsOf({ zid: zid, realm: zid });
            if (kinds && kinds.length) {
                const near = new Set();
                (ents || []).forEach((e) => {
                    if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) return;
                    const cx = Math.floor(e.x / M.TILE), cy = Math.floor(e.y / M.TILE);
                    for (let dy = -1; dy <= 1; dy++) {
                        for (let dx = -1; dx <= 1; dx++) near.add((cx + dx) + "," + (cy + dy));
                    }
                });
                for (let y = 0; y < M.MAP_H; y++) {
                    for (let x = 0; x < M.MAP_W; x++) {
                        if (grid[y * M.MAP_W + x] !== TT.FLOOR) continue;
                        if (near.has(x + "," + y)) continue;
                        if (cellHash(x, y, 7) >= 0.07) continue;
                        list.push({ x: x, y: y, kind: kinds[Math.floor(cellHash(x, y, 13) * kinds.length)] });
                    }
                }
            }
        }
        PROPS_PLAN_MAP = map;
        PROPS_PLAN = list;
        return list;
    }
    /* 画一张手绘脸：成功 true，画不了 false（调用方接着回落 MapMarks，再回落 emoji） */
    function drawEntFace(ctx, e, cx, cy, size, ts) {
        /* 👑 手绘总开关：关掉后 ENT_VIEW 的手绘墨线字形也退回 emoji */
        if (root.uiOpts && root.uiOpts.bossArt === false) return false;
        const shape = entShapeOf(e);
        if (!shape) return false;
        const K = markColors();
        if (!K) return false;
        const fn = ENT_SHAPES[shape];
        if (!fn) return false;
        const s = Math.max(12, size * 1.15);
        try {
            if (propsDraw(ctx, e, shape, cx, cy, s, ts)) return true;
            ctx.save();
            fn(ctx, K, cx, cy, s, e);
            ctx.restore();
            return true;
        } catch (err) {
            try { if (typeof ctx.restore === "function") ctx.restore(); } catch (e2) { /* 画布已不可用 */ }
            return false;
        }
    }
    /* 靠近强度：圈内（接触判定那一圈）满强度，圈外线性衰减到 0。纯读——不写 S、不写实体、不碰任何账 */
    function nearReactive(e) {
        if (!e || e.kind === "beast") return false;              /* 界兽是环境，不是「踩过才有」的事件 */
        if (e.kind === "buried") return false;                    /* 埋物靠辨土色，给光圈等于把答案钉在图上 */
        if (e.kind === "door" && e.broken) return false;          /* 已破封的门只是地标 */
        if (e.kind === "gate" && e.open) return false;            /* 架开的渡口同理 */
        if (e.kind === "enemy" && e.yielded) return false;        /* 赌输让开的那只同理 */
        return true;
    }
    function nearK(e) {
        if (!nearReactive(e) || !S.player) return 0;
        const d = Math.hypot(e.x - S.player.x, e.y - S.player.y) / M.TILE;
        if (d >= NEAR_VIS_TILES - 1e-9) return 0;      /* 圈上就是 0：浮点尾巴不许漏成 1e-16 的光圈 */
        if (d <= TRIGGER_DIST) return 1;
        return 1 - (d - TRIGGER_DIST) / (NEAR_VIS_TILES - TRIGGER_DIST);
    }
    /* 呼吸：减弱动效下归零 */
    function nearBreathe(ts, e) {
        if (reduceMotionOn()) return 0;
        return 0.5 + 0.5 * Math.sin((ts || 0) / 380 + ((e && e.phase) || 0));
    }
    /* 抬升 2~3px：前三分之一圈把它抬起来（免得圈边硬跳），减弱动效下停在固定 2px */
    function nearLift(k, ts, e) {
        if (!(k > 0)) return 0;
        return Math.min(1, k * 3) * (2 + nearBreathe(ts, e));
    }
    /* 纸色底光 + 藤黄描边；按压（悬停/按住）时描边转朱砂。光圈在减弱动效下照旧保留 */
    function drawNearFeedback(ctx, e, sx, fy, foot, k, ts, pressed) {
        const K = markColors();
        if (!K || !(k > 0)) return;
        const breathe = nearBreathe(ts, e);
        const a = Math.min(1, k);
        try {
            ctx.save();
            ctx.globalAlpha = 0.16 * a + 0.1 * a * breathe;
            ctx.fillStyle = K.PAPER;
            ctx.beginPath();
            ctx.ellipse(sx, fy, foot + 7 + 2 * breathe, (foot + 7 + 2 * breathe) * 0.46, 0, 0, 6.283);
            ctx.fill();
            ctx.globalAlpha = 0.35 + 0.55 * a;
            ctx.strokeStyle = pressed ? K.CINNABAR : K.GAMBOGE;
            ctx.lineWidth = pressed ? 2.4 : 1.8;
            ctx.beginPath();
            ctx.ellipse(sx, fy, foot + 4, (foot + 4) * 0.44, 0, 0, 6.283);
            ctx.stroke();
            ctx.restore();
        } catch (err) {
            try { if (typeof ctx.restore === "function") ctx.restore(); } catch (e2) { /* 画布已不可用 */ }
        }
    }
    /* 头顶名字牌：只在指针真落在它身上那一帧画 */
    function drawNamePlate(ctx, e, sx, sy, size) {
        const K = markColors();
        const text = e && e.label;
        if (!K || !text) return;
        try {
            ctx.save();
            ctx.font = "bold 12px sans-serif";
            const w = (typeof ctx.measureText === "function" ? ctx.measureText(text).width : String(text).length * 12) + 14;
            const bh = 20, bx = sx - w / 2, by = sy - size * 0.5 - 30;
            gBox(ctx, bx, by, w, bh, 5);
            ctx.fillStyle = K.PAPER; ctx.fill();
            gPen(ctx, K, 20, 0.06); ctx.stroke();
            ctx.fillStyle = K.INK;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(text, sx, by + bh / 2);
            ctx.restore();
        } catch (err) {
            try { if (typeof ctx.restore === "function") ctx.restore(); } catch (e2) { /* 画布已不可用 */ }
        }
    }
    /* 指针 → 世界坐标 → 命中谁。每帧现算，不缓存、不写存档 */
    function pointerWorld() {
        if (!ptr.inside) return null;
        const cv = canvasEl();
        if (!cv || typeof cv.getBoundingClientRect !== "function") return null;
        const r = cv.getBoundingClientRect();
        const G = viewGeom(), z = S.zoom || 1;
        return { x: S.cam.x + (ptr.x - r.left - G.cx) / z, y: S.cam.y + (ptr.y - r.top - G.cy) / z };
    }
    function pickAt(wx, wy) {
        let best = null, bd = Infinity;
        (S.ents || []).forEach((e) => {
            if (!nearReactive(e) || hiddenByFog(e) || !litNow(e)) return;
            const d = Math.hypot(e.x - wx, e.y - wy);
            if (d > Math.max(14, tierStyle(e).size * 0.75) || d >= bd) return;
            bd = d; best = e;
        });
        return best;
    }
    function syncCursor(hot) {
        const cv = canvasEl();
        if (!cv || !cv.classList || typeof cv.classList.toggle !== "function") return;
        if (ptr.hot === !!hot) return;      /* 没变就不碰 DOM */
        ptr.hot = !!hot;
        cv.classList.toggle("map-canvas--pointing", !!hot);
    }
    /* 只记位置与按没按：不 preventDefault、不 setPointerCapture，mobile.js 的点地与摇杆照旧 */
    function bindPointer() {
        if (ptr.bound) return;
        const cv = canvasEl();
        if (!cv || typeof cv.addEventListener !== "function") return;
        ptr.bound = true;
        const move = (ev) => { ptr.x = ev.clientX; ptr.y = ev.clientY; ptr.inside = true; };
        cv.addEventListener("pointermove", move);
        cv.addEventListener("pointerdown", (ev) => { move(ev); ptr.down = true; });
        cv.addEventListener("pointerup", move);
        cv.addEventListener("pointercancel", () => { ptr.down = false; });
        cv.addEventListener("pointerleave", () => { ptr.inside = false; ptr.down = false; });
    }

    /* ---------- 地图迷雾：视野内点亮，走过的地方永久记得（只在小地图显形，主图视野外全黑） ---------- */
    let fogOn = true;       /* 设置开关：仅本局生效，与音效等显示项一致 */
    let skinOn = false;     /* 表情动画（一期程序化动画）：默认关，开了只影响画法不影响判定 */
    /* ---------- 生成器的"变体号"：产品路径永远是 0 ----------
       它以前叫 cycle，是当作「同一章的第二片、第三片山野」设计进来的，但推进它的那一手从来没写过
       （二周目/轮换不做，作者已拍板），于是它拖着的一串分支全是永不触发的死路：分键的迷雾位图、
       「架开的是第几片的门」、界兽种子、HUD 那句「第 N 片区域」，以及帮助里向玩家承诺的"换一片，带与门都是新的"。
       现在只剩一个用处：护栏用例（界兽/药草/障带那批）要横扫 12 章 × 若干片地形才能验"撒得开、摆得下"，
       所以留一个**只有测试能拧**的旋钮——不进存档、不入任何玩家可见口径，resetAll 归零。 */
    let variant = 0;
    function setVariant(n) {
        const v = Number(n);
        variant = Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
    }

    /* ---------- 工具 ---------- */
    function enemyDef(id) {
        return GAME.data ? GAME.data.enemies.find((e) => e.id === id) || null : null;
    }
    function tileAt(grid, x, y) {
        if (x < 0 || y < 0 || x >= M.MAP_W || y >= M.MAP_H) return M.T.WALL;
        return grid[y * M.MAP_W + x];
    }
    function walkable(grid, tx, ty) { return !!M.WALKABLE[tileAt(grid, tx, ty)]; }
    /* 四角检测，避免从斜角穿墙 */
    function boxFree(grid, cx, cy) {
        const r = PLAYER_BOX;
        return [[-r, -r], [r, -r], [-r, r], [r, r]].every(([dx, dy]) =>
            walkable(grid, Math.floor((cx + dx) / M.TILE), Math.floor((cy + dy) / M.TILE)));
    }
    function chapterState(zid) {
        if (!GAME.mapState) GAME.mapState = {};
        if (!GAME.mapState[zid]) GAME.mapState[zid] = { cleared: [], opened: [], bonus: [], roam: [], kills: 0, tierKills: {}, fog: "", rev: 0 };
        const st = GAME.mapState[zid];
        if (!Array.isArray(st.bonus)) st.bonus = [];
        if (!Array.isArray(st.roam)) st.roam = [];
        if (!st.tierKills || typeof st.tierKills !== "object") st.tierKills = {};
        if (!Array.isArray(st.cleared)) st.cleared = [];
        if (!Array.isArray(st.opened)) st.opened = [];
        /* 迷雾记忆：一章一条 "0/1" 串。旧档曾把它按 (zid, 区域序号) 存成一表，
           那一张表里只有 "0" 那一格真被写过（轮换从未启用），读档时由 save.js 压回一条串 */
        if (typeof st.fog !== "string") st.fog = "";
        if (!Array.isArray(st.thief)) st.thief = [];
        if (!Array.isArray(st.burned)) st.burned = [];
        /* 🌳 摇过的树：格子索引（循 burned 先例——树是地图属性，得知道"哪一棵"摇过；
           界内账，换章清零） */
        if (!Array.isArray(st.shaken)) st.shaken = [];
        /* 🔚 念过话的死兜：格子索引（与 shaken／fishedSpots 同一本册子——死兜是地图属性，
           得知道"哪一格"念过）。界内账，换章清零；漏进存档白名单就是刷新一次又能听一遍 */
        if (!Array.isArray(st.deadEndRead)) st.deadEndRead = [];
        /* 💧 这一界饮过几眼泉：封顶与 mapdata 的 SPRING_QUOTA 同值（2），循 fished 先例。
           读档回涨＝两眼变无限蓝条，所以夹在 0..2 */
        st.springs = Math.max(0, Math.min(M.SPRING_QUOTA, Math.floor(Number(st.springs) || 0)));
        /* 🍑 这一界摇过几回果树：封顶与 mapdata 的 GROVE_QUOTA 同值（2），循 springs 先例。
           读档回涨＝果树变无限碎晶，所以夹在 0..GROVE_QUOTA */
        st.groves = Math.max(0, Math.min(M.GROVE_QUOTA, Math.floor(Number(st.groves) || 0)));
        if (!Array.isArray(st.doorGuard)) st.doorGuard = [];   /* 已破封、镇洞妖还守着的妖洞 id：打赢才结清 */
        if (!st.c1 || typeof st.c1 !== "object") st.c1 = { entered: 0, leaderId: "" };
        st.c1 = {
            entered: st.c1.entered === 1 ? 1 : 0,
            leaderId: M.caveLeaderId(zid, st.c1.leaderId, GAME.data && GAME.data.enemies)
        };
        if (!st.inv || typeof st.inv !== "object") st.inv = { lamp: 0, key: 0 };
        const nonNeg = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
        st.inv.lamp = Math.min(10, nonNeg(st.inv.lamp));   /* 照妖灯盏数：十盏封顶即背包上限；视野半径另加本档加成，读 mapdata 的 LAMP_RADIUS */
        st.inv.key = nonNeg(st.inv.key);
        /* 🌊 渡具与渡口：背包里最多一副船（再捡一副就地化作补给），gateOpen 就是「这一界的浅滩闸口架开了没有」——
           0 没架、1 架开，出了本界不跟着走（与船同一条「本章限时」口径）。
           旧档在这里存的是「区域序号＋1」，因为那时以为换片区域得重新架一道门；区域轮换从未启用，
           所以那些值只可能是 1，`? 1 : 0` 把老档一并收进新口径 */
        st.inv.ferry = Math.min(1, nonNeg(st.inv.ferry));
        /* ✂️ 锤凿（未羊专属的第二件）：与船同一条「最多一把、出了本界留不下」的口径；
           申猴的锯不新开计数器——它就是 st.inv.ferry，锯了树就开不了林口，那正是这道题本身 */
        st.inv.chisel = Math.min(1, nonNeg(st.inv.chisel));
        /* ✂️ 短锯（亥猪专属的第二件）：走的是与 ⛏️ 锤凿同一本独立账（与 🚣 破筏分账），
           同一条「最多一把、出了本界留不下」的封顶口径 */
        st.inv.saw = Math.min(1, nonNeg(st.inv.saw));
        /* 🚣 修筏那一本账只记在一个整数上：0 未听修筏话 / 1 已知要去锯树 / 2 筏已修讫。
           对面那台机器另存了一份 boatRepaired，因为它的档要记「修好了第几片」；本机区域轮换已摘干净，
           「修没修」与「话说到第几步」塌成同一维——两本账存一个数，就少一处会各自漂移的地方 */
        st.boatQuest = Math.min(2, nonNeg(st.boatQuest));
        st.gateOpen = st.gateOpen ? 1 : 0;
        /* 👟 跑鞋：「本界拾过这一双」，不是整局的解锁位——出了这一界它就不跟着你走，
           下一界得重新找那一界自己的鞋（与上面的船同一条「本章限时」口径） */
        st.shoe = st.shoe ? 1 : 0;
        /* 🏃 这一界的那口气：进一界给满（旧档没这个字段＝从没在这一界走过／跑过，按满的一格起步），
           跑一格扣 1、走四格扣 1，扣光闩上「力竭」；站住回气，🍘 干粮与 🔥 篝火回满。
           存的是**这两个数**（余额与步行零头），不存坐标——与鞋、钓、火同一条「本章限时」口径。
           ⚠️ 它不是 👟 的第二把闸：鞋管能不能跑，这根管还有多少脚力 */
        st.stam = (typeof st.stam === "number" && Number.isFinite(st.stam))
            ? Math.max(0, Math.min(M.STAM_MAX, Math.floor(st.stam))) : M.STAM_MAX;
        /* 力竭是**闩住**的：扣到 0 当场上闩，回到两成（24 点）才解开——中途回一点又乱跑，
           等于「力竭」这条根本没发生过。满格或已过解除线的一律不算力竭（读档脏值也收进来） */
        st.tired = st.tired ? 1 : 0;
        if (st.stam <= 0) st.tired = 1;
        else if (st.stam >= Math.ceil(M.STAM_MAX * M.STAM_TIRED_EXIT)) st.tired = 0;
        /* 👣 步行零头：走了几格还没凑满一步气力（0..3）。它是界内账，但进存档——
           读档后还差两格就该扣，不能一刷新把这两格白送 */
        st.walkAcc = Math.max(0, Math.min(M.STAM_WALK_TILES - 1, Math.floor(Number(st.walkAcc) || 0)));
        st.keyQuest = Math.min(2, nonNeg(st.keyQuest));    /* 委托换钥：0 未接 / 1 已接（办齐那一桩差事可复命）/ 2 已得钥 */
        /* 委托一形态：接单时才定，中途换形态等于作废已交的货。四种差事（2026-10-13 起）：
           kills 斩妖 3 只 / herb 采物产 3 株 / dig 挖那一处埋物 1 件 / beast 蹲那一只兽 1 回——
           缺号一律回落 kills（旧档写的就是这个，写歪的值不许在场上凭空多出一张交得了差的单） */
        st.questKind = ["kills", "herb", "dig", "beast"].indexOf(st.questKind) === -1 ? "kills" : st.questKind;
        st.herbQuest = Math.min(3, nonNeg(st.herbQuest));  /* 采药变体的进度：只数接单后亲手采下的株数 */
        /* 🏺 与 🐾 那一桩差事交的是"一件东西"：挖到／蹲到就记 1，不再另开一本"挖了几处"的账。
           它只管这一界的这一单（与船、鞋、钓同一条「出了本界留不下」口径），漏进白名单就是读档即蒸发——
           玩家会站在自己亲手挖开的那格新土前重新听一遍委托 */
        st.errand = Math.min(1, nonNeg(st.errand));
        st.passQuest = Math.min(2, nonNeg(st.passQuest));  /* 委托路引：0 未接 / 1 已知会（等两位领袖陨落）/ 2 已复命、下一界已开 */
        st.rev = st.rev ? 1 : 0;
        st.kills = nonNeg(st.kills);
        /* 🎣 这一界钓过哪几处渔位：记格子索引（与 🌳 shaken 同一本册子），出了本界不跟着走，
           与船、鞋同一条「本章限时」口径。为什么从"钓过几尾"这个数换成"钓过哪几处"：
           地上有牌，牌就必须说得清"这一处还有没有鱼"——只数尾数的话，同一处钓两尾之后
           另一处那张牌还亮着，那就是一张假牌（这正是 §1.67 那一手要治的病）。
           老档里那一格是个数字（几尾），读不进这一册：按空册子起步，本界重新钓得。 */
        st.fishedSpots = Array.isArray(st.fishedSpots) ? st.fishedSpots.filter((n) => {
            const v = Number(n);
            return Number.isInteger(v) && v >= 0;
        }).map(Number) : [];
        st.burns = Math.min(TR.BURN_QUOTA, nonNeg(st.burns));   /* 🔥 放火：这里只夹封顶（3 把）——这一界实际给几把要看图层里有多少毒，而消毒跑在图层生成之前 */
        /* 🐾 这一界的两本界级册子（2026-10-20 ⑤，作者拍「让图鉴那笔账跟着整局走」）：
           laidBeasts＝这一次这一次真落过地的脸（分母），metBeasts＝你挨到它、它开口了的那几张（收据）。
           记的全是**物种键**，一只 beast 站在哪一格、开口过没有、蹲看攒到几毫秒——那些实体级旗标照旧一个都不入档，
           换界重建即归零；这两本册子只回答「这一界有过哪几张脸、你亲眼看全了没有」。
           ⚠️ 为什么非得两本：只有一本"见过"的话分母就得抄名册，而未羊那界名册第 5 张（🐢 渚龟）
           在 0 号片落不下地（挨水的干净草 0 处）——拿落不下的脸当分母＝一句永远差一只的假承诺。
           脏值一律夹成"物种表里真有的那几枚"并去重：读档写进来的歪键当没这一号脸，不给图鉴凭空多出一行。 */
        const faceBook = (v) => {
            const out = [];
            (Array.isArray(v) ? v : []).forEach((k) => { if (M.BEAST_KINDS[k] && out.indexOf(k) === -1) out.push(k); });
            return out;
        };
        st.laidBeasts = faceBook(st.laidBeasts);
        st.metBeasts = faceBook(st.metBeasts);
        /* 🐾 它说过的话（2026-10-24）：物种键 → 六槽原文（引路／惊散／猜拳／蹲看／点灯／指箱）。
           图鉴那一栏「听过的话」读的就是这本册子。清洗只认 mapdata 那一把尺——
           读档白名单（save.js）与这里共用同一句，两处各写一半名单迟早对不上 */
        st.heardBeasts = M.sanitizeHeardBeasts(st.heardBeasts);
        return st;
    }

    /* ---------- 迷雾位图：记忆层按章存一条 "0/1" 字符串（一界一片山野，不再有"第几片"这一维） ---------- */
    /* 视野掩码：无灯只有脚下十字 5 格；点灯后化为圆形光域，半径＝持有盏数＋本档加成
       （一盏 r1 九宫格、两盏 r2……十盏封顶；宽界多照 3 格、障带界 2 格、终章 6 格，
       那张表和理由在 mapdata 的 LAMP_RADIUS），不再出现四臂细长、四角全黑的怪形状；
       章节领袖（王子/公主）陨落则妖雾溃散——但那一笔**只发给记忆层**（见下面 st.rev 那支） */
    /* 精确圆盘一次点亮：只认给的半径，**不跟灯**。visionMask 的 forceR 只放宽、从不收窄
       （max(灯圈, forceR)），拿它去量跟随兽那 2 格视野，会顺带把整圈灯照亮——那等于凭空多出几盏灯。
       所以界兽的视野走这一支，visionMask 的圆盘也复用同一份算法，别让两张圆各量各的 */
    function stampCircle(arr, cx, cy, r) {
        let fresh = 0;
        const rr = (r + 0.5) * (r + 0.5);   /* +半格容差：小半径时保住对角，圆盘不塌成十字 */
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
            if (dx * dx + dy * dy > rr) continue;
            const x = cx + dx, y = cy + dy;
            if (x < 0 || y < 0 || x >= M.MAP_W || y >= M.MAP_H) continue;
            const i = y * M.MAP_W + x;
            if (!arr[i]) { arr[i] = 1; fresh++; }
        }
        return fresh;
    }
    function visionMask(arr, cx, cy, forceR) {
        const st = chapterState(S.zid);
        let fresh = 0;
        const set = (x, y) => {
            if (x < 0 || y < 0 || x >= M.MAP_W || y >= M.MAP_H) return;
            const i = y * M.MAP_W + x;
            if (!arr[i]) { arr[i] = 1; fresh++; }
        };
        /* 领袖陨落后整章地图永久探明，但「此刻看得清几格」照旧归灯：这一支只填满记忆层，
           当前可见那一张（S.fov）走下面的灯圈账。从前这里两张一起填，于是每一位领袖一死，
           后半界就没有任何东西需要灯了——照妖灯、🦉 暗界判据、💡 开眼风物当场集体作废，
           而这场作废只有那一行紫色日志说过 */
        if (st.rev && arr === S.fog) {
            for (let y = 0; y < M.MAP_H; y++) for (let x = 0; x < M.MAP_W; x++) set(x, y);
            return fresh;
        }
        /* forceR 只把光圈放宽、从不收窄：本界风物的「开眼」是一次性多照几格，不是把灯吹灭。
           它是绝对格数，所以跟加成后的灯圈比，不跟裸盏数比 */
        const L = forceR == null ? M.visionRadius(S.zid, st.inv.lamp)
            : Math.max(M.visionRadius(S.zid, st.inv.lamp), forceR);
        if (L <= 0) {
            DARK_CROSS.forEach(([dx, dy]) => set(cx + dx, cy + dy));
            return fresh;
        }
        return fresh + stampCircle(arr, cx, cy, Math.min(L, M.lampRadiusCap(S.zid)));
    }
    function initFog() {
        const n = M.MAP_W * M.MAP_H;
        S.fog = new Uint8Array(n);
        S.fov = new Uint8Array(n);
        const saved = chapterState(S.zid).fog;
        if (saved.length === n) {
            for (let i = 0; i < n; i++) S.fog[i] = saved.charCodeAt(i) === 49 ? 1 : 0;
        }
        const ptx = Math.floor(S.player.x / M.TILE), pty = Math.floor(S.player.y / M.TILE);
        visionMask(S.fog, ptx, pty);
        visionMask(S.fov, ptx, pty);
        S.fogFlushAt = 0;
        flushFog();
    }
    function flushFog() {
        if (inCave() || !S.fog || !S.map) return;
        chapterState(S.zid).fog = S.fog.join("");
        S.fogFlushAt = performance.now();
    }
    /* 一次性把脚下周围 r 格永久点亮（本界风物的「开眼」）：写进的是记忆层，
       所以这几格从此不再回雾——与照妖灯「灯数即半径」那笔账同一个 visionMask，别另写一份圆盘算法。
       返回真正新揭到的格数：关掉迷雾的存档里它就是 0，调用方据此改发别的 */
    function revealAroundPlayer(r) {
        if (!fogOn || !S.fog || !S.map) return 0;
        const ptx = Math.floor(S.player.x / M.TILE), pty = Math.floor(S.player.y / M.TILE);
        const fresh = visionMask(S.fog, ptx, pty, r);
        visionMask(S.fov, ptx, pty, r);
        flushFog();
        return fresh;
    }
    /* 战败惩罚「视野归零」：本章已探迷雾重新漫回，只留安全点周围一圈；
       章节领袖已陨落（st.rev）发出去的是「整章记忆已探明」，战败不回收——
       这一支只动记忆层，而罚的也正是记忆层：灯圈那张（S.fov）本来就不归它管 */
    function refogChapter() {
        if (!fogOn || !S.fog || !S.map) return false;
        const st = chapterState(S.zid);
        if (st.rev) return false;
        S.fog.fill(0);
        S.fov.fill(0);
        const ptx = Math.floor(S.player.x / M.TILE), pty = Math.floor(S.player.y / M.TILE);
        visionMask(S.fog, ptx, pty);
        visionMask(S.fov, ptx, pty);
        flushFog();
        return true;
    }
    function stepFog() {
        if (!S.fog) return;
        const ptx = Math.floor(S.player.x / M.TILE), pty = Math.floor(S.player.y / M.TILE);
        S.fov.fill(0);
        visionMask(S.fov, ptx, pty);
        let fresh = visionMask(S.fog, ptx, pty);
        /* 🐾 跟着走的那一只自带 2 格视野：这是「借它的眼睛」唯一兑现的地方——
           它照到的是真地图（当前可见＋记忆层一起写），不是画一圈假光。只认它脚下，
           不跟玩家的灯走；灯数改不动它，它也不替玩家把整圈灯照亮。 */
        for (let i = 0; i < S.ents.length; i++) {
            const e = S.ents[i];
            if (e.kind !== "beast" || !e.following) continue;
            const bx = Math.floor(e.x / M.TILE), by = Math.floor(e.y / M.TILE);
            stampCircle(S.fov, bx, by, BEAST_FOLLOW_VISION);
            fresh += stampCircle(S.fog, bx, by, BEAST_FOLLOW_VISION);
        }
        /* 🔥 烟是第二张地图：烟还罩着的那几格，此刻算"看得见"。
           只借当前可见那一张（S.fov），记忆层（S.fog）一个字不写——烟散之后那一片该重新黑回去；
           永久的那笔账是"这一片草烧掉了"（st.burned），不是"这一片我看过了" */
        const smokeNow = performance.now();
        if (S.smokes && S.smokes.length) {
            S.smokes = S.smokes.filter((k) => smokeNow - k.t0 < k.ms);
            S.smokes.forEach((k) => stampCircle(S.fov, k.cx, k.cy, k.r));
        }
        /* 只在真正揭到新格子且过了节流窗口时序列化，避免每帧 join 864 项 */
        if (fresh && performance.now() - S.fogFlushAt > 400) flushFog();
    }
    function hiddenByFog(e) {
        /* 王座与妖洞石封、刚掉手的补给，隔着黑暗也留一份「那边有东西」：寻宝的方向锚点。
           注意这张名单只买到一圈淡光——脸、名字、阶位牌归 litNow 那道闸管，见渲染处 */
        if (inCave()) return false;
        if (!fogOn || !S.fog || e.tier === "king" || e.kind === "door" || e.dropMark) return false;
        return !S.fov[Math.floor(e.y / M.TILE) * M.MAP_W + Math.floor(e.x / M.TILE)];
    }
    /* 这一格此刻真亮着吗。与 hiddenByFog 差在名单上：那张名单允许王座／妖洞／刚掉手的补给透雾，
       给的是「方向锚点」；而锚点不该连「一张脸、一个名字、一串往上喷的火星」一起继承——那等于把迷雾层废了。
       所以整张真身（立绘／名牌／徽章／余烬）都问这一把尺，不问那份豁免名单。 */
    function litNow(e) {
        if (!fogOn || !S.fog) return true;
        return !!S.fov[Math.floor(e.y / M.TILE) * M.MAP_W + Math.floor(e.x / M.TILE)];
    }
    /* 此刻玩家看的是不是这张地图。剧情卡（#narrative-view 摘了 d-none）、任一 `.modal.show` 弹窗，
       或 ⚙️ 设置／跳章／伤害预估那三块 `.game-pop-panel` 压在上一层时，地图虽然还在 running，
       余烬却不该喷——那块画布是 position:fixed、z-index:1048 的全屏层：弹窗（1055）现在压得住它，
       但剧情面板只有 z 10/12，火星仍会落在章节标题上（作者 2026-10-19 报的"左上角烟花"，
       同日面板复验又抓到第二形态：设置浮层摊开时，画布上量到 223 个不透明像素正落在那块面板上——
       因为那三块浮层只挂 d-none，从来不带 `.modal.show`，第一版这道闸根本没问它们）。
       "地图 hidden" 由 hide() 里那手 auraStopMap 管；被盖住却没收起，正是那一族漏掉的态。 */
    function uiOverMap() {
        if (typeof document === "undefined" || !document.getElementById) return false;
        const visible = (el) => !!(el && el.classList && !el.classList.contains("d-none"));
        if (visible(document.getElementById("narrative-view"))) return true;
        if (document.querySelector && document.querySelector(".modal.show")) return true;
        const pops = document.querySelectorAll ? document.querySelectorAll(".game-pop-panel") : [];
        for (let i = 0; i < pops.length; i++) if (visible(pops[i])) return true;
        return false;
    }
    function setFogEnabled(b) {
        fogOn = !!b;
        if (fogOn && S.map && !S.fog) initFog();
    }
    function setSkinEnabled(b) { skinOn = !!b; }

    /* ---------- 🌿 地形效果接线：数值全在 terrain.js，这里只回答"何时发生、如何收尾" ----------
       每档第一次踩到时完整念一遍规则，之后同一章只按节流报伤害，别把日志框刷成弹幕 */
    const terrIntro = new Set();
    function tileIndex(px, py) { return Math.floor(py / M.TILE) * M.MAP_W + Math.floor(px / M.TILE); }
    function terrainKindAt(px, py) { return TR.kindAt(S.terrain, tileIndex(px, py)); }

    /* 驱瘴只压得住"瘴"（wardable）：泥泞是地的问题而不是身上的伤，烧不掉的雾也驱不了滑 */
    function wardLeftMs(ts) { return Math.max(0, S.wardUntil - (ts == null ? performance.now() : ts)); }
    function grantWard(ts, ms) {
        const now = ts == null ? performance.now() : ts;
        S.wardUntil = Math.max(S.wardUntil || 0, now + (Number(ms) > 0 ? Number(ms) : TR.WARD_MS));
        addFx(S.player.x, S.player.y, "#a7f3d0", 96, 620, 3, now);
    }

    /* 抗瘴是本界物产的第二档：驱瘴那 15 秒里它不出面（本来就伤不了），驱瘴一停才接手——
       之后到 40 秒为止，地段伤害只吃三成。两档共用"出本章地界即散"的口径 */
    function resistLeftMs(ts) { return Math.max(0, S.resistUntil - (ts == null ? performance.now() : ts)); }
    function grantResist(ts) {
        const now = ts == null ? performance.now() : ts;
        S.resistUntil = Math.max(S.resistUntil || 0, now + TR.RESIST_MS);
        addFx(S.player.x, S.player.y, "#bef264", 96, 620, 3, now);
    }
    /* 伤害乘数：驱瘴还开着就轮不到抗瘴说话（那段时间根本不扣血），别让两个乘数叠成 0.09。
       这里只算「折减」那一段，🏃 奔跑的 ×1.5 由 onEnterTile 乘在同一个参数上（见 runTollMul） */
    function resistMul(ts) {
        return (wardLeftMs(ts) > 0 || resistLeftMs(ts) <= 0) ? 1 : TR.RESIST_MUL;
    }

    /* 轻身（本界风物的一种）：一段临时疾行，并且这段时间烂泥拖不住脚。
       时效与倍率都由拾取那刻从 propOf(zid) 传进来——数值住在这张道具表里，这里只管"何时生效、如何收尾"。
       与驱瘴/抗瘴同一口径：出了本章地界就散，不写进存档。 */
    function swiftLeftMs(ts) { return Math.max(0, S.swiftUntil - (ts == null ? performance.now() : ts)); }
    function grantSwift(ts, ms, mult) {
        const now = ts == null ? performance.now() : ts;
        S.swiftUntil = Math.max(S.swiftUntil || 0, now + (Number(ms) || 0));
        S.swiftMul = Number(mult) > 0 ? Number(mult) : RUN_MULT;
        addFx(S.player.x, S.player.y, "#67e8f9", 96, 620, 3, now);
    }
    /* 同一段时间回答两件事：疾行的加成在、泥泞的限速也失效——轻身本就冲着"走不动"来。
       与跑鞋的疾行不叠乘：两头都要快，取强的那一个就够，叠成 2.25 倍会把地图走穿 */
    const swiftActive = (ts) => !inCave() && swiftLeftMs(ts) > 0;

    /* 扣血 + 光环 + 日志。返回真正掉下去的点数：已踩在 1 点保底下时返回 0，调用方据此闭嘴 */
    function terrainHurt(kind, dmg, ts, sentence, tail) {
        const p = GAME.player;
        if (!p || !(dmg > 0)) return 0;
        const before = p.hp;
        p.hp = TR.clampByKind(kind, p.hp - dmg);
        const lost = Math.max(0, Math.round(before - p.hp));
        if (!lost) return 0;
        addFx(S.player.x, S.player.y, kind.minimap, 60, 420, 3, ts);
        sfx("hit");
        if (root.GameFx) root.GameFx.dirty("player");
        const now = ts == null ? performance.now() : ts;
        if (root.GameLog) {
            const note = tail || "";
            if (!terrIntro.has(kind.key)) {
                terrIntro.add(kind.key);
                S.terrLogAt = now;
                GameLog.push(`🌿 ${kind.label}：${kind.desc}${note}`, "warning");
            } else if (now - S.terrLogAt > 3800) {
                S.terrLogAt = now;
                GameLog.push(`🌿 ${sentence}${note}（气血 ${p.hp}/${p.hpMax}）`, "warning");
            }
        }
        return lost;
    }

    /* 🏃 奔跑的过路费：跑着踩进收费格，那一脚按同一个 RUN_MULT 多收一份——省下的那三分之一
       时间就卖在这儿，「要不要跑过去」从此在毒章是一道真取舍，而开关早已有之（HUD 那枚步态
       按钮，或按住 Shift）。三条不扩权的边界：① 轻身期间跑鞋那份力根本没出（boost 取的是轻身），
       所以不收；② 只吃这一脚的账——开战那一刀（battleOpening）是站着不动的，不加价；
       ③ 泥泞本就 0 费，这条只落在瘴草与毒沼两档上，别把它读成「奔跑全面有代价」 */
    function runTollMul(ts) {
        return (isRunning() && !swiftActive(ts)) ? RUN_MULT : 1;
    }

    /* 踩进新的一格才结算：同一格反复横跳不掉血，所以「站着不动」和「来回蹭」是两种成本。
       返回 true＝这一脚把人走死了，调用方当帧不要再做别的判定 */
    function onEnterTile(ti, ts) {
        const kind = TR.kindAt(S.terrain, ti);
        if (!kind || !kind.stepPercent) return false;
        if (kind.wardable && wardLeftMs(ts) > 0) return false;
        const p = GAME.player;
        const toll = runTollMul(ts);
        const dmg = TR.stepDamage(kind, p, resistMul(ts) * toll);
        const tail = toll > 1 ? `（跑着踩进来的，这一格按 ${toll} 倍收）` : "";
        if (!terrainHurt(kind, dmg, ts, `${kind.label}发作，掉了 ${dmg} 点`, tail)) return false;
        if (p.hp > 0) return false;
        terrainCollapse(kind);
        return true;
    }

    /* D：开战那一拍把脚下的地翻译成一份交接给战斗的状态。
       驱瘴期间瘴性不外带——既然说了"瘴气伤不了你"，就不该转头在战场里补一刀；
       抗瘴期间按同一乘数折减带进去，别让地图上不太疼、进战斗却吃满额；
       泥泞本就不吃驱瘴（那是地的问题），所以照带。 */
    function terrainCarry(ts) {
        const kind = terrainKindAt(S.player.x, S.player.y);
        if (!kind) return null;
        if (kind.wardable && wardLeftMs(ts) > 0) return null;
        return TR.battleOpening(kind, resistMul(ts));
    }

    /* 🏹 地形定先手：开战那一格三面被墙／树／水／图边围死（可走四邻 ≤1），退无可退反倒抢得先手。
       只读图上这一格、不读玩家进度、也不掷骰——与「随机只落在打不打／怎么起手」同一条口子：
       它只改起手张数，一根伤害线都不碰。界外格按 WALL 算（tileAt 已夹），所以站在图边也算背墙。 */
    function openNeighborsAt(grid, tx, ty) {
        let open = 0;
        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) if (walkable(grid, tx + dx, ty + dy)) open++;
        return open;
    }
    function firstStrikeTicket() {
        if (inCave() || !S.map || !S.map.grid) return false;
        return openNeighborsAt(S.map.grid, Math.floor(S.player.x / M.TILE), Math.floor(S.player.y / M.TILE)) <= 1;
    }

    /* 被地形走死：applyDamage 里没有死亡结算，地图侧的 hp 归零只能自己接上战败那条链。
       一笔账都不许少——烧一成经验、抽两张续航卡急救、滑落 1 张卡、本章视野归零、退回安全点。
       扣经验与丢卡全在 applyDefeatPenalty 里，与战斗失败共用同一函数，杜绝"两套战败" */
    function terrainCollapse(kind) {
        if (root.GameLog) GameLog.push(`💀 你没能走出这片「${kind.label}」——${kind.short}。`, "danger", { toast: true });
        if (root.applyDefeatPenalty) root.applyDefeatPenalty(null);
        collapseToSafe(S.lastSafe.x, S.lastSafe.y);
        /* 视野归零排在回位之后：refogChapter 以玩家当前坐标为中心留一圈，早调就把安全点又封回去了 */
        if (refogChapter() && root.GameLog)
            GameLog.push("🌫️ 脱力的冲击让妖雾重新漫过山野——本章已探明的视野归零，只有安全点周围还看得清。", "warning");
        if (root.GameFx) { root.GameFx.dirty("player"); root.GameFx.dirty("deployed"); }
        updateHud(true);
        /* 与战斗战败同理：惩罚不落盘就等于可以用刷新撤销 */
        if (root.saveGame) root.saveGame(true);
    }

    /* 回到安全点并重新落定脚下那格：战斗战败与地形致死共用这一步。
       漏掉 lastTile 重同步，回位后迈出的第一格会被当成"没换格"，白少吃一次地形 */
    function collapseToSafe(safeX, safeY) {
        S.player.x = safeX;
        S.player.y = safeY;
        S.lastTile = tileIndex(safeX, safeY);
        S.lockUntil = performance.now() + LOCK_MS * 2;
    }

    /* 🔥 放火：普通火把脚下 BURN_RADIUS 格内的地段草烧成灰，枯枝助燃时扩到 DRYWOOD_RADIUS，永久生效（记进 st.burned）。
       只烧地段格、不烧药草——那是玩家主动清障，不是自我阉割。
       泥也能烧（烧干了就不打滑），所以这颗按钮不叫"焚瘴"。 */
    /* 这一界给几把火：按「烧之前有多少毒」分档（见 terrain 的 burnQuota），不是人手三把。
       读 rawHazard 而不是当前毒格数——否则烧掉一把就掉一档，额度会自己往下滑。
       第二把尺是毒分几片：全章只挤成两片时，按格数给的两把火能吃掉 97%，片数一档就压回一把 */
    function burnQuota() {
        const stat = S.terrain && S.terrain.stat;
        return TR.burnQuota(stat ? stat.rawHazard : 0, stat ? stat.patches : 0);
    }

    function drywoodReady(px, py, layer, st) {
        if (!layer || !S.map || st.opened.indexOf(M.DRYWOOD_ID) !== -1) return false;
        const near = (S.map.drySpots || []).some((s) =>
            Math.max(Math.abs(s.x - px), Math.abs(s.y - py)) <= TR.DRYWOOD_REACH);
        if (!near) return false;
        for (const i of layer.hazard) {
            const x = i % M.MAP_W, y = Math.floor(i / M.MAP_W);
            const d = Math.max(Math.abs(x - px), Math.abs(y - py));
            if (d > TR.BURN_RADIUS && d <= TR.DRYWOOD_RADIUS) return true;
        }
        return false;
    }
    function burnPatch(opts) {
        if (inCave()) return false;
        /* free＝本界风物的一把火：同一份收束件、同一个半径，只是不扣本章那几把火
           quiet＝问路人而不是放火：给道具做"这里烧得起来吗"的前置判断，别先弹一口拒绝文案 */
        const free = !!(opts && opts.free);
        const quiet = !!(opts && opts.quiet);
        if (!isMapVisible() || inputBlocked()) return false;
        const layer = S.terrain;
        const st = chapterState(S.zid);
        const quota = burnQuota();
        const refusal = (msg) => {
            if (quiet) return false;
            S.lockUntil = performance.now() + 900;
            if (root.GameLog) GameLog.push(msg, "info", { toast: true });
            return false;
        };
        if (!layer || !layer.kind) return refusal("🔥 这一界的草木干干净净，没什么烧得动的。");
        if (!free && st.burns >= quota) return refusal(`🔥 这一界的火种已用尽（${quota} 把）——草木灰够多了。`);
        const px = Math.floor(S.player.x / M.TILE), py = Math.floor(S.player.y / M.TILE);
        const useDrywood = drywoodReady(px, py, layer, st);
        const radius = useDrywood ? TR.DRYWOOD_RADIUS : TR.BURN_RADIUS;
        const cells = [];
        layer.hazard.forEach((i) => {
            const x = i % M.MAP_W, y = Math.floor(i / M.MAP_W);
            if (Math.max(Math.abs(x - px), Math.abs(y - py)) <= radius) cells.push(i);
        });
        if (!cells.length) return refusal(`🔥 脚下 ${TR.BURN_RADIUS} 格内没有成片的${layer.kind.label}：走近了再放火。`);
        if (useDrywood) st.opened.push(M.DRYWOOD_ID);
        /* 🌾 头一把火才教一次灰肥：清过障这件事此后会变成药草的回血，不教就等于藏起来 */
        const firstAsh = st.burned.length === 0;
        if (!free) st.burns++;
        cells.forEach((i) => {
            if (st.burned.indexOf(i) === -1) st.burned.push(i);
            layer.hazard.delete(i);
        });
        const now = performance.now();
        /* 🔥 余烟活多久（毫秒）：灯只给新生成的一团烟加时，不回溯改已经生成的那团。 */
        const lit = st.inv.lamp > 0;
        const smokeRadius = Math.min(TR.SMOKE_MAX_RADIUS, radius + (lit ? TR.SMOKE_LAMP_RADIUS : 0));
        const smokeMs = TR.SMOKE_MS + (lit ? TR.SMOKE_LAMP_BONUS_MS : 0);
        /* 每团烟记住生成时的半径、时效与灯色；后来灯被门扣走，也不改已经升起的那团。 */
        S.smokes.push({ cx: px, cy: py, x: px * M.TILE + M.TILE / 2,
            y: py * M.TILE + M.TILE / 2, t0: now, r: smokeRadius, ms: smokeMs, lit });
        if (S.smokes.length > 4) S.smokes.shift();
        addFx(S.player.x, S.player.y, "#fb923c", 22 + radius * 26, 780, 6, now);
        sfx("ignite");
        layer.stat.hazard = layer.hazard.size;
        if (root.GameLog) GameLog.push((free
            ? `🔥 一把天火落下，脚下 ${radius} 格内的${layer.kind.label}化为灰烬（${cells.length} 格）——这一界的火种一把握着，全留给你自己。`
            : `🔥 一把火烧出去，脚下 ${radius} 格内的${layer.kind.label}化为灰烬（${cells.length} 格）——这一界还剩 ${quota - st.burns} 把火。`)
            + (useDrywood ? ` 🌿 枯枝接上火，外圈又烧开 ${TR.DRYWOOD_RADIUS - TR.BURN_RADIUS} 格；这一界的枯枝用掉了。` : "")
            + (lit ? ` 🏮 灯焰照进烟里：余烟多罩 ${TR.SMOKE_LAMP_RADIUS} 格、多留 ${TR.SMOKE_LAMP_BONUS_MS / 1000} 秒，灯本身不消耗。` : "")
            + (firstAsh
                ? ` 🌾 灰肥：烧过的地方往后养药草——本界每烧过一格，采药多回 ${TR.ASH_HEAL_PER_CELL * 100}% 生命（至多 +${Math.round(TR.ASH_HEAL_CAP * 100)}%）。`
                : "")
            + ` 余烟竖起来罩住那一片，${Math.round(smokeMs / 1000)} 秒内你就是不看灯也认得它——烟散了就不认得了。`, "purple");
        S.lockUntil = now + 320;
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
        return true;
    }

    function makePickup(id, kind, reward, gx, gy) {
        const lamp = kind === "lamp";
        return {
            id, kind: lamp ? "item" : kind, item: lamp ? "lamp" : null,
            tier: null, enemyId: null, reward: reward || {},
            locked: false, unique: false,
            /* 这一族只由战斗掉落产生（本界原有的箱笼/篝火/灯走地形那条链），所以掉落透雾常显只需要打在这里 */
            dropMark: true,
            x: gx * M.TILE + M.TILE / 2, y: gy * M.TILE + M.TILE / 2,
            tx: 0, ty: 0, nextMove: 0, phase: (gx * 7 + gy * 13) % 6.28, wander: false,
            emoji: lamp ? "🏮" : kind === "chest" ? "🎁" : "🔥",
            label: lamp ? "照妖灯" : kind === "shrine" ? "篝火" : "宝箱"
        };
    }
    /* 药草是 terrain 层里那些没被瘴气占用的草丛：做成实体，于是走近拾取、迷雾遮挡、
       触屏点地这三条既有规则一并白拿，不必为「采药」新增任何输入通道。
       采到的那一件长什么样由本界物产表说话——猴林的🍌与柴门的🦴不该都叫药草 */
    function makeHerb(h, zid) {
        const p = M.produceOf(zid);
        return {
            id: h.id, kind: "herb", tier: null, enemyId: null, reward: { healPercent: TR.HERB_HEAL_PERCENT },
            locked: false, unique: false,
            x: h.x * M.TILE + M.TILE / 2, y: h.y * M.TILE + M.TILE / 2,
            tx: 0, ty: 0, nextMove: 0, phase: (h.x * 7 + h.y * 13) % 6.28, wander: false,
            emoji: p.emoji, label: p.name
        };
    }

    /* ---------- 🐾 界兽：会动、但不打仗的那些 ----------
       三条规矩写在 mapdata 的表头（陆兽只站干净草 / 不入档 / 🦆 只跟着河走），
       2026-10-05 起多了第四族：**水栖**的那一只不站草，只待在自己那一片水里（见下面 waterBlobs）。
       撒点排在 build() 的地段层之后——收费的是哪几格要等 TR.buildLayer 算完；选格只认种子（与地段层同一条口径：
       把玩家进度混进选格，烧掉一格会让后面所有格的整体结果平移）。 */
    const BEAST_SPEED = 26;        /* 平时觅食的步速：比游荡的杂兵（42）慢，看着就不像威胁 */
    const BEAST_FLEE_SPEED = 108;  /* 惊散那一下快得多，但玩家（140／跑 210）仍然追得上 */
    const BEAST_SPOOK = 1.9;       /* 惊散半径（格）：比接触判定（0.72）宽出一倍——它得先跑，才谈得上「不踩你脚」 */
    const BEAST_GAP = 4;           /* 每一只是隔几格的独立信号，挤成一坨就只是同一句话说了两遍（只数按本章额度，见 mapdata 的 BEAST_QUOTA） */
    const BEAST_WATCH = 3000;      /* 👀 蹲看三秒：与 🎣 同一个数、同一把尺（「人站着不动」这一条已经开好了），刻意不再新开输入通道 */
    const BEAST_WATCH_R = 3.2;     /* 挨到几格之内算「蹲下来看它」：比惊散半径宽，但也不至于隔半张图搭话 */
    /* 🐾 主动搭话与跟走（2026-12-05，作者点名候选 3／4）：沿用蹲看那一圈半径，
       不另立一套距离；跟走拉远的上限直接读引路兽那条 FOLLOW_LEASH，走散的定义只留一个数 */
    const BEAST_GREET_R = BEAST_WATCH_R;
    const BEAST_LEAD_R = BEAST_WATCH_R;
    const BEAST_LEAD_DROP_TILES = 6;  /* 跟走时它每走几格掉 1 枚碎晶：太密就成了碎晶喷泉，太疏走一段也见不到 */
    /* ---------- 🐾 跟一段路（2026-10-21，候选三）：蹲看之后，引路那一只愿意陪你走一段 ----------
       一界只认一只，而引路那三只（🦆 野鹜／🦡 岩獾／🦊 赤狐）本来就是一界至多一只——所以这里不另设名额，
       只认 `guide` 这一枚旗标。它照旧会躲人：站得太近（< BEAST_SPOOK）连蹲看都轮不到，更谈不上跟着走。
       跟着走的这一段**只踩干净草**（beastSteps 同一条尺：草地、不收费），毒／水／石都是走到边上就停；
       停下不是结束——玩家绕回来它就继续跟，走远到 FOLLOW_LEASH 之外才散。
       不进档：实体本来就是重建即散（见 mapdata 表头规矩②），这里只加几枚活在本次建图上的旗标；
       出界、F5、换片都由 ensure/resetAll 重建，一个字都不许写进 save.js。 */
    const BEAST_FOLLOW_MIN = 60;    /* 跟几步：按**玩家走过的格数**记，不是它自己挪了几格——它走的是追人的斜线 */
    const BEAST_FOLLOW_MAX = 80;    /* 60~80：一界一次，太短读不出「一段路」，太长就成了永久宠物 */
    const BEAST_FOLLOW_SPEED = 150; /* 比玩家步行（140）快一点：玩家正常走它不会掉队，跑（210）才可能拉开 */
    const BEAST_FOLLOW_KEEP = 2.2;  /* 跟到身边就停：比惊散半径（1.9）宽，停下时不会立刻又被自己那一族惊走 */
    const BEAST_FOLLOW_LEASH = 9;   /* 拉开几格算跟丢：跑出去一截还追不上，这一界就送到这儿 */
    const BEAST_LEAD_LEASH = BEAST_FOLLOW_LEASH;  /* 👣 玩家跟兽走也认这同一个数：走散只有一种定义 */
    const BEAST_FOLLOW_VISION = 2;  /* 它自带 2 格视野：只认这个半径，不借灯（见 stampCircle 那段） */
    /* ---------- 🌫 雾里替你点灯（2026-10-24）：黑到什么都看不见、又站着不动，那一只有话说的兽凑过来报一盏灯 ----------
       门槛读的是**引擎那一把同一个尺**：本界灯圈半径为 0（visionRadius 与视野掩码用的是同一个函数，
       不是这里另判一次"几盏灯"）＋人站着不动满 8 秒＋没在战斗＋剧情卡没压着屏。
       请得动的只有**不躲人**（flee 假）又**踩得到草**（非水栖）的那几只：会躲的一站近就散，水里的过不了岸，
       引路那三只的话归闸口那一维，这里不让它们串台。
       它走到跟前说出那句话，说完回自己那一格蹲下——不是宠物、不跟走、不进档；
       留在档里的只有图鉴那本「它说过的话」（与蹲看／猜拳那几槽同一册子）。 */
    const LAMP_IDLE_MS = 8000;      /* 黑着站满八秒才请得动：三秒是蹲看那个数，八秒才是"我真分不清东南西北" */
    const LAMP_COOL_MS = 30000;     /* 一次报完的冷却：不夹这一道，此后每站八秒就多一柱戏，话就成了噪音 */
    const LAMP_ASK_TILES = 8;       /* 只请得动八格之内的那一只：隔着半张图请它，它走到这儿黄花菜都凉了 */
    const LAMP_SAY_TILES = 1.7;     /* 凑到跟前才说：隔着两格报方位，玩家听不出指的是哪一盏 */
    const LAMP_RUN_SPEED = 96;      /* 比惊散（108）慢、比觅食（26）快：它是来搭把手的，不是来逃命的 */
    const LAMP_HOME_MS = 12000;     /* 这一段路最多走这么久：走不到就各回各家，不追着一个跑了半界的人 */
    const BEAST_ECO_GAP = BEAST_GAP;  /* 🌺 撒点聚类那一级用的间距（2026-10-15：把注定要凑成一对的两枚脸往同一档距离里放）——**直接读撒点那把尺，不再另立一个数**。
       2026-10-21 起它**不再管同框的判定**：那一手搬到「玩家站到两只中间」，见上面 BEAST_ECO_SLACK 那一段。
       下面这段账留着，因为它解释的是这张点名表为什么曾经一句都演不出来。
       原先这里写的是 2.2（格），而撒点要求两只至少隔 BEAST_GAP=4 的**曼哈顿**距离，那折成欧氏下限是
       hypot(2,2)=2.83：判定线画在落点永远到不了的地方，于是同框那 11 行台词在实测里**一次都没演过**
       （12 界 × 8 片共 188 对，进场即满足的 0 对；把玩家停在兽群里挂机 96 秒仍是 0 对）。
       两把尺互相矛盾时红的是读者看不见的这一族，所以修法是把它们并成一把：挨到撒点本来就允许的
       那一档近，就算同框。并尺之后实测（12 界 × 8 片＝96 片、玩家站定、走位冻结；落点只认种子，
       同一界同一片量三遍数一模一样）：**16 片凑进这一把尺内、16 片全部真演、0 片哑**，覆盖 10 个界
       （午马与终章一片都凑不进——那两界的这一族根本挨不到这把尺内，是它该有的空）。
       凑进过却没话皮的那 7 片，2026-10-08 作者拍「先只写 4~6 对有戏的」补的六对逐片填平
       （点名表那一级 8 行 → 14 行，台账见 TODO 交接文档 §1.55）；往名册里再加同族脸而不补台词，
       这 0 片当场就不是 0 片了（map-engine 那条尺钉着）。
       ⚠️ **横扫多片山野靠的是 setVariant 那个测试旋钮，不是玩法**：区域轮换已拍板不做（2026-10-09），
       曾经挂在它身上的 `st.cycle` 已从存档、HUD 与玩家文案里一起摘干净，玩家走到的每一界永远是第 0 片。
       所以按 0 号片重量（放开走位、人在九格之外不干扰，跑约 96 秒）：**凑进这把尺的只有 4 处**
       （子鼠 🦂+🐦 落点即凑·巳蛇 🦌+🐸 走到 1.00 格·丑牛 🐟+🐸 走到 1.01 格·戌狗 🐈+🐦 走到 3.16 格）——
       名单与逐界最近距离的原始账在 §1.55。台词是否按 0 号片重挑，仍归作者。 */
    const BEAST_ECO_SLACK = 2;     /* 🌺 站到两只中间：允许偏离那条直线几格。
       2026-10-21 之前这一手量的是「两只凑进 BEAST_ECO_GAP 格 + 玩家走到它们中点九格之内」，
       那是路过彩蛋：人什么也不用做，两枚脸凑得近就自己演。现在改成玩家**自己站到两只中间**才演——
       半径沿用蹲看那把尺（BEAST_WATCH_R，不新开一个数），再加这条共线容差把「中间」与「顺便路过它俩附近」分开：
       容差取 2 格是因为图按格走，1 格会把真站在中间的人也判掉，3 格就退化成「都在旁边」。
       按 0 号片真落点量（落点只认种子，走位冻结）：旧尺 21 对里能演 7 段跨 4 界，
       这一把量到 26 对、表里有话皮的 22 对、跨 10 界——覆盖面没缩，而它第一次变成一件要挪位置才拿得到的事。
       ⚠️ 两只挨得太近（≲2 格）反而演不出：人在中间就进了惊散半径（1.9 格），它们先跑。
          这不是漏，是这一手的内容——凑成一坨的两句家底，本来就不值得专门站过去。 */
    /* 「养得活一条鱼」的下限。实测各界挨着岸的水洼大多只有 4~8 格（戌狗全图无水），
       那种洼里摆一条鱼读出来是「谁把鱼搁这儿了」——宁可不摆。真连成片的只有水带那几章与
       水皮龙迷宫的辰龙（现读 8 片区域中位：亥猪 260 格／丑牛 206／辰龙 367）。 */
    const POND_MIN = 9;
    /* 深水那一档在画面上下沉的亮度差（shade 的负 amt）：主图分两级（离岸 2 格半档、4 格整档），小地图只标最深那一档 */
    const DEEP_SHADE = 26;

    /* 连通水片：4 邻接现算，只认格子。刻意不缓存——⚓ 渡口架开那一刻会把水格原地改写成可走的
       PATH（动的就是同一个 grid 数组），按引用记忆的分片表当场过期，鱼那个"家"就会指到别一片水里去。
       所以只在撒点时算一趟；游动时一步都不算——与它四邻相连的水格按定义就在它自家这一片里。 */
    function waterBlobs(map) {
        const g = map.grid, w = M.MAP_W, h = M.MAP_H;
        const seen = new Uint8Array(g.length);
        const blobs = [];
        for (let s = 0; s < g.length; s++) {
            if (g[s] !== M.T.WATER || seen[s]) continue;
            const q = [s]; seen[s] = 1;
            const cells = [];
            let shore = 0;
            while (q.length) {
                const c = q.pop(); cells.push(c);
                const cx = c % w, cy = (c - cx) / w;
                [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                    const nx = cx + dx, ny = cy + dy;
                    if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
                    const j = ny * w + nx;
                    if (g[j] === M.T.WATER) { if (!seen[j]) { seen[j] = 1; q.push(j); } }
                    else if (M.WALKABLE[g[j]]) shore++;
                });
            }
            blobs.push({ cells, shore });
        }
        return blobs;
    }

    /* 这一格四邻里有没有水：水边那一族（🦀 石蟹）的候选尺，也是它走动时不肯离开的那一圈。
       挨着什么样的水都算——两三格的水洼也认，这正是它与 🐟 的分工（鱼要 ≥9 格才摆得出） */
    function nearWater(map, x, y) {
        const g = map.grid;
        return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g[M.idx(x + dx, y + dy)] === M.T.WATER);
    }

    /* ---------- 🌊 水深：渲染与鱼落点共读的一本派生账 ----------
       水深 ＝ 离最近的一处「人站得住的岸」要跨过几格水（从挨岸水格多源 BFS；贴着图框的水也算岸——世界的边也是边）。
       口径与水片（waterBlobs）同一条尺：4 邻接、只认格子、不缓存引用——⓵⓶ 渡口架开会把水格当场改写成 PATH，
       所以那一拍与每次建图各重算一趟；除此之外它一个字都不改 map.grid：
       十二章生成 JSON 逐字对拍、WALKABLE 表、障带闭合态全部与这本账无关（红线见架构.md 障带四条口径）。 */
    function depthPass(grid) {
        const w = M.MAP_W, h = M.MAP_H, n = grid.length;
        const d = new Uint8Array(n);
        const q = [];
        for (let i = 0; i < n; i++) {
            if (grid[i] !== M.T.WATER) continue;
            const x = i % w, y = (i - x) / w;
            const rim = x === 0 || y === 0 || x === w - 1 || y === h - 1
                || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => M.WALKABLE[grid[(y + dy) * w + x + dx]]);
            if (rim) { d[i] = 1; q.push(i); }
        }
        for (let head = 0; head < q.length; head++) {
            const c = q[head], x = c % w, y = (c - x) / w;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
                const j = ny * w + nx;
                if (grid[j] !== M.T.WATER || d[j]) return;
                d[j] = Math.min(255, d[c] + 1);
                q.push(j);
            });
        }
        return d;
    }
    /* 一片水里最深的那几格（鱼的家）：按 depthPass 那本账取 argmax；
       浅滩迷宫里处处距岸一步（argmax＝全片）时行为与旧「片内随机」逐格相同——深水不抢浅水的戏 */
    function deepestCells(dist, cells) {
        if (!dist) return cells;
        let md = 0;
        cells.forEach((i) => { if (dist[i] > md) md = dist[i]; });
        return md <= 1 ? cells : cells.filter((i) => dist[i] === md);
    }

    /* ---------- 🌊 潮信：这一界的塘沿按一拍一拍的钟换涨退（作者 2026-11-03 拍「界内一钟」） ----------
       与水深同一本账的写法：它是 grid 边上现算的派生账，一笔都不入档，也一个字都不碰生成器——
       十二章生成 JSON 逐字对拍、WALKABLE 那张表、障带闭合态全部与它无关。
       它只在**内水塘**边上挪格子，而且三道闸：
       ① 障带那一族（水带、闸口、浅滩、引道、⚓ 渡口）永远不进候选——浅滩是绕过闸口唯一的去路
          （引擎凿带时亲手探测过这件事），淹它就是锁死王座。用例只在退潮那一侧拆得动这条：
          浅滩与闸口都只挨着障带自己的水，涨那一侧有"挨着一片活水"先挡住了；
       ② 涨潮累计验收：收下一格之前，先在草稿上把前面收下的那几片水一起淹一遍，只要还有任何
          原本走得到的格子（被淹的那几格自己除外）够不着了，这一格就不要。逐格各管各的是不够的——
          实测有一片八格单独淹都不断路、合起来却切断 10 格。
       于是潮水改的永远是近路，不是去路——这正对着障带那条「口子只加格不删格」的裁定：
       砍树开的是加格的那一面，潮水位动的是同一张图上"谁都可以绕开"的那几格。
       ③ 潮水不淹也不抽走任何站着东西的格子（含玩家脚下）：站着的地方不会被换掉，
          所以既没有谁悬在水里，也没有一件东西被埋进水里。 */
    const TIDE_PHASE_MS = M.TIDE_PHASE_MS;
    const TIDE_MAX_CELLS = M.TIDE_MAX_CELLS;
    /* 四拍一轮：平→涨→平→退。中间夹一个平，是让这张图有一半时辰就是它生成出来的那个样子 */
    const TIDE_ORDER = ["level", "high", "level", "low"];
    const TIDE_WORD = { level: "平潮", high: "涨潮", low: "退潮" };
    /* 下一拍的预告怎么说：转回平的那一拍叫"转平"，另外两拍叫它自己的名字 */
    const TIDE_NEXT_WORD = { level: "转平", high: "涨潮", low: "退潮" };

    /* 障带那一族的格子：与铺地貌时那份 shield 同一个口径（那一边也不许地段在上面收费） */
    function tideFamily(map) {
        const r = map.river;
        if (!r) return new Set();
        const s = new Set([...r.water, ...r.gate, ...r.ford, ...r.apron]);
        s.add(r.dock.y * M.MAP_W + r.dock.x);
        return s;
    }

    /* 从出生点踩得到的那些格（4 邻接、只认 WALKABLE）：涨潮那一重验收用它 */
    function reachFrom(grid, sx, sy) {
        const w = M.MAP_W, h = M.MAP_H;
        const seen = new Uint8Array(grid.length);
        if (!M.canWalk(grid, sx, sy)) return seen;
        const q = [sy * w + sx]; seen[q[0]] = 1;
        for (let k = 0; k < q.length; k++) {
            const c = q[k], cx = c % w, cy = (c - cx) / w;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = cx + dx, ny = cy + dy;
                if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
                const j = ny * w + nx;
                if (!seen[j] && M.WALKABLE[grid[j]]) { seen[j] = 1; q.push(j); }
            });
        }
        return seen;
    }

    /* 淹掉这一格之后，原本走得到的格子是否全都还走得到（它自己与草稿上已经落下的那几格除外）。
       传进来的 grid 是 tidePlan 的草稿，不是真图——这里临时改一笔、马上写回，真图一个字都不动。 */
    function floodKeepsRoutes(grid, spawn, cand, reach0, taken) {
        const was = grid[cand];
        grid[cand] = M.T.WATER;
        const r = reachFrom(grid, spawn.x, spawn.y);
        grid[cand] = was;
        for (let j = 0; j < r.length; j++) {
            if (reach0[j] && j !== cand && !taken.has(j) && !r[j]) return false;
        }
        return true;
    }

    /* 建图时挑一次格：涨潮淹哪几格、退潮露哪几格，只由这张图与种子决定，之后每一拍照着落。
       挑中的是"格子里外"两本账：was 存的是平潮时这一格原本的地块，换拍与还原都写回它 */
    function tidePlan(map, ents) {
        const g = map.grid, w = M.MAP_W, h = M.MAP_H, n = w * h;
        const fam = tideFamily(map);
        /* 站着东西的格子不进候选：箱笼、灯、篝火、村民、领袖、界兽都不许被潮水搬走；
           🎣／🌳／💧 那三张牌的位置也不进——潮水可以改你踩不踩得住，不可以改牌位 */
        const occupied = new Set();
        (ents || []).forEach((e) => occupied.add(tileIndex(e.x, e.y)));
        (map.entities || []).forEach((e) => occupied.add((e.y | 0) * w + (e.x | 0)));
        ["fishSpots", "springSpots", "shakeSpots"].forEach((k) => {
            (map[k] || []).forEach((s) => occupied.add(s.y * w + s.x));
        });
        occupied.add(map.spawn.y * w + map.spawn.x);
        const reach0 = reachFrom(g, map.spawn.x, map.spawn.y);
        const around = (i, pred) => {
            const x = i % w, y = (i - x) / w;
            return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
                const nx = x + dx, ny = y + dy;
                return nx >= 0 && ny >= 0 && nx < w && ny < h && pred(ny * w + nx);
            });
        };
        const inlandWater = (j) => g[j] === M.T.WATER && !fam.has(j);
        /* 验收是**累计**的，不是逐格各管各的：实测未羊第 2 片，八格每一格单独淹都不断路，
           八格一起落下去却把 10 格切成了够不着。所以每收一格就把它的水面留在草稿上，
           下一格必须在这张"已经带着前面那几片水"的草稿上仍然切不断路。
           草稿是 slice 出来的另一份数组：挑格这一步一笔都不碰真图——平潮那一眼看到的仍是生成器那一份。 */
        const gs = g.slice();
        const taken = new Set();
        const hi = [];
        for (let i = 0; i < n && hi.length < TIDE_MAX_CELLS; i++) {
            if (!M.WALKABLE[g[i]] || fam.has(i) || occupied.has(i)) continue;
            if (!reach0[i]) continue;
            if (!around(i, inlandWater)) continue;
            if (!floodKeepsRoutes(gs, map.spawn, i, reach0, taken)) continue;
            hi.push({ i, was: g[i] });
            gs[i] = M.T.WATER;
            taken.add(i);
        }
        const dryNeighbor = (j) => M.WALKABLE[g[j]];
        const lo = [];
        for (let i = 0; i < n && lo.length < TIDE_MAX_CELLS; i++) {
            if (g[i] !== M.T.WATER || fam.has(i) || occupied.has(i)) continue;
            /* 只露贴着干地的水面：露在湖心的那一格谁都踩不到，等于把湖挖个洞好看 */
            if (!around(i, dryNeighbor)) continue;
            lo.push({ i, was: M.T.WATER });
        }
        return { level: "level", seq: 0, nextAt: 0, hi, lo, wet: 0, dry: 0, spared: 0 };
    }

    /* 换拍：站着东西的格子（含玩家脚下）一律绕开，所以同一拍里可能只淹得动五格而不是八格——
       报数报的是"这一拍真的动了的格数"，不是候选册上的数 */
    function tideShift(level) {
        const map = S.map, t = map && map.tide;
        if (!t) return null;
        const g = map.grid;
        const busy = new Set([tileIndex(S.player.x, S.player.y)]);
        (S.ents || []).forEach((e) => busy.add(tileIndex(e.x, e.y)));
        const put = (c, to) => {
            if (busy.has(c.i)) return false;
            g[c.i] = to;
            return true;
        };
        /* 先落回平潮那一版，再按新的那一拍改：这样任何时刻图上至多只叠着一拍的改动 */
        t.hi.forEach((c) => put(c, c.was));
        t.lo.forEach((c) => put(c, c.was));
        let wet = 0, dry = 0, spared = 0;
        if (level === "high") t.hi.forEach((c) => { if (put(c, M.T.WATER)) wet++; else spared++; });
        else if (level === "low") t.lo.forEach((c) => { if (put(c, M.T.PATH)) dry++; else spared++; });
        t.level = level;
        t.wet = wet; t.dry = dry; t.spared = spared;
        /* 水面变了就当场重扫水深：与 ⓐ 架闸那一手同一口径，不然桥面上的水还挂着深水牌 */
        map.depth = depthPass(g);
        if (root.GameLog && (wet || dry)) {
            GameLog.push(wet
                ? "🌊 涨潮：" + wet + " 格塘沿浸进水里——贴着水边走的那几条近路，这一拍得绕一绕。"
                : "🌊 退潮：水边退回 " + dry + " 格，露出一圈干地——要踩过去的话，只有这一拍。", "info");
        }
        return t;
    }

    /* 一钟只在"人在这一界走动"的时候数：战斗、剧情、弹窗、切后台都停表——
       潮水不该在你打一场架的时候把整座塘换了一副样子 */
    function stepTide(dt, ts) {
        const t = S.map && S.map.tide;
        if (!t || (!t.hi.length && !t.lo.length)) return;
        if (!t.nextAt) { t.nextAt = ts + TIDE_PHASE_MS; return; }
        if (ts < t.nextAt) return;
        t.seq = (t.seq + 1) % TIDE_ORDER.length;
        t.nextAt = ts + TIDE_PHASE_MS;
        tideShift(TIDE_ORDER[t.seq]);
    }

    /* 下一拍是涨、是退、还是转平：读数里那句「几秒后」问的就是这一格 */
    function tideNextLevel(t) { return TIDE_ORDER[(t.seq + 1) % TIDE_ORDER.length]; }

    /* HUD 那一行（🌊 只在有水可动的界出现——戌狗整界无水，那一格干脆不挂，别报一笔场上不存在的账） */
    function tideText(now) {
        const t = S.map && S.map.tide;
        if (!t || (!t.hi.length && !t.lo.length)) return "";
        const left = Math.max(0, Math.ceil((t.nextAt - (now || performance.now())) / 1000));
        const head = "🌊 " + TIDE_WORD[t.level];
        if (t.level === "high") return head + " · 淹住 " + t.wet + " 格塘沿 · " + left + " 秒后" + TIDE_NEXT_WORD[tideNextLevel(t)];
        if (t.level === "low") return head + " · 露出 " + t.dry + " 格干地 · " + left + " 秒后" + TIDE_NEXT_WORD[tideNextLevel(t)];
        return head + " · " + left + " 秒后" + TIDE_NEXT_WORD[tideNextLevel(t)] + "（这一界的潮沿共 " + t.hi.length + " 格）";
    }

    /* ---------- 🎣 垂钓：站在水边不动三秒，讨一尾鱼 ----------
       这一族唯一的"新动词"，刻意**不开输入通道**：键鼠与触屏都只有"走"这一个动作，
       所以钓法写成「站住」——脚下这一格挨着能养鱼的那一片水（与 🐟 同一把尺：≥9 格且挨岸），
       人不走，三秒后鱼咬钩。代价是脚程与被贴上来的怪，不是血。
       价码：每界两尾（`FISH_QUOTA`），一尾回 8% 最大生命——低于本界物产那一株的 12%，
       也不附带驱瘴与抗瘴：反制那四件已经够用了，这里只补"跑腿路上的一口吃的"。 */
    const FISH_MS = 3000;
    const FISH_QUOTA = 2;
    const FISH_HEAL = 0.08;
    /* 🎣 渔位（2026-10-16 §1.67）：每一界在岸上挑出这几处钓点、画一枚 🎣 牌，一处一尾。
       = FISH_QUOTA 而不是另写一个数：多摆一处＝有一张看得见却已经没鱼的牌（多出来的只能是死内容），
       少摆一处＝帮助那句「每界几尾」当场成了谎。两个数量天生是一根绳上的，所以这里派生的。
       为什么要从「站在哪都行」收成有限的几处：同一把 POND_MIN 尺量下来，可钓格的面子差着两个
       数量级——辰龙 731 格、亥猪 261、丑牛 218、酉鸡 55、巳蛇 24、申猴 16、未羊 4.5、
       寅虎 3.5、卯兔 1.6（12 章 × 8 片现读），而每一界的额度固定两尾。站在哪都行的旧写法
       等于把这两尾撒进一块看不见的海里：既没有"挑一处"这件事，也说不出"这一处还有没有鱼"。 */
    const FISH_SPOT = FISH_QUOTA;
    const FISH_RECHECK = 250;    /* 水片现算不查表（渡口架开会当场把水格改写成 PATH），但这一支每帧都问，
                                   所以站着不动时最多每 250ms 重扫一次：三秒里扫十来趟，够便宜也够新 */
    /* 脚下这一格挨不挨着「养得活鱼的那一片水」：先只看四邻有没有水，真有才去扫整片水。
       返回的是那一片的格数（0＝这一格不在水边），调用方自己比 POND_MIN */
    function pondBeside(px, py) {
        const g = S.map.grid, w = M.MAP_W;
        const c = { x: Math.floor(px / M.TILE), y: Math.floor(py / M.TILE) };
        const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({ x: c.x + dx, y: c.y + dy }))
            .filter((n) => tileAt(g, n.x, n.y) === M.T.WATER);
        if (!nb.length) return { size: 0, cell: c };
        /* 从最近的那一格水向外扩，扩到多大算多大：与 waterBlobs 同一口径（4 邻接、只认格子） */
        const seen = new Set();
        const q = [];
        nb.forEach((n) => { const i = n.y * w + n.x; if (!seen.has(i)) { seen.add(i); q.push(i); } });
        let shore = 0;
        while (q.length) {
            const i = q.pop();
            const x = i % w, y = Math.floor(i / w);
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const j = (y + dy) * w + (x + dx);
                if (x + dx < 0 || y + dy < 0 || x + dx >= M.MAP_W || y + dy >= M.MAP_H) return;
                if (g[j] === M.T.WATER) { if (!seen.has(j)) { seen.add(j); q.push(j); } }
                else if (M.WALKABLE[g[j]]) shore++;
            });
        }
        /* depth：它脚下这一格的水深（离岸几格）——报的是"此刻这一格"，不是全片最深：鱼会游动，
           它蹲看那一刻脚下有多深才是玩家看得见的那件事；无水深账（老图/未铺）时退成 0，那句自己作废 */
        const cellDepth = S.map.depth ? S.map.depth[c.y * w + c.x] : 0;
        return { size: seen.size, shore, cell: c, depth: cellDepth };
    }
    /* 站着不动时，脚下这一格值不值得坐下来等鱼：按「同一格 + 250ms」记忆一趟扫片的结果。
       省的是"站三秒扫六十趟"，不是过期数据——换一格立刻作废，也从不按引用记住哪片水：
       ⚓ 渡口架开会当场把水格改写成 PATH，与上面 waterBlobs 不缓存是同一条理由 */
    function fishSpot(ts) {
        const c = tileIndex(S.player.x, S.player.y);
        if (S.fishCell === c && ts - S.fishStamp < FISH_RECHECK) return S.fishOk;
        S.fishCell = c; S.fishStamp = ts;
        const pond = pondBeside(S.player.x, S.player.y);
        S.fishOk = pond.size >= POND_MIN && pond.shore >= 1;
        return S.fishOk;
    }
    /* 脚下这一格是不是一处还没钓过的渔位（人就站在那一格上，与 💧 泉眼同一式）。
       钓过的那一处跳过——那张牌已经灭了，不该占着读条让玩家干等三秒。 */
    function fishSpotAt(px, py, st) {
        const spots = S.map && S.map.fishSpots;
        if (!spots || !spots.length) return null;
        const c = { x: Math.floor(px / M.TILE), y: Math.floor(py / M.TILE) };
        for (const s of spots) {
            if (s.x !== c.x || s.y !== c.y) continue;
            if ((st.fishedSpots || []).indexOf(M.idx(s.x, s.y)) !== -1) continue;
            return s;
        }
        return null;
    }
    /* 这一界还剩几处没钓过的渔位：HUD、🐾 兽话、日志三处都问这一句（与 springs 那个式子同形）。
       额度因此不再是「几尾」这个数，而是「地上还剩几张亮着的牌」——两者天生相等（FISH_SPOT＝FISH_QUOTA），
       所以这里不必再夹第二道闸（夹了就是把同一个事实写成两处）。 */
    function fishLeft(st) {
        const spots = (S.map && S.map.fishSpots) || [];
        return Math.max(0, spots.length - ((st && st.fishedSpots) || []).length);
    }

    function stepFishing(dt, ts) {
        const p = S.player, st = chapterState(S.zid);
        const spot = S.map ? fishSpotAt(p.x, p.y, st) : null;
        /* 三条同时成立才开始计时：人站着、不在战斗、脚下这一格是一处还没钓过的渔位
           （「这一界还有没有鱼」由渔位本身说了算——牌灭了就没得等） */
        if (!spot || p.moving || GAME.battleActive) {
            S.fishMs = 0;
            return;
        }
        S.fishMs += dt * 1000;
        /* 水面上的涟漪按半秒一圈：三秒里六圈，让人看得见"这事正在发生"，而不是等一个黑盒 */
        if (!S.fishAt || ts - S.fishAt > 500) {
            S.fishAt = ts;
            addFx(p.x, p.y, "#38bdf8", 54, 620, 3, ts);
        }
        if (S.fishMs < FISH_MS) return;
        S.fishMs = 0;
        st.fishedSpots = (st.fishedSpots || []).concat(M.idx(spot.x, spot.y));
        const parts = root.applyItemReward ? root.applyItemReward({ healPercent: FISH_HEAL }) : [];
        addFx(p.x, p.y, "#7dd3fc", 96, 700, 4, ts);
        sfx("fish");
        const left = fishLeft(st);
        if (root.GameLog) GameLog.push("🎣 在渔位上站住三秒，鱼咬钩了：" +
            (parts.length ? parts.join("，") : "一尾鱼换来一口暖意") +
            (left > 0 ? `（这一界还有 ${left} 处渔位没钓）` : "（这一界的渔位都钓过了）"), "success");
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    /* ---------- 🌳 摇树 / 💧 泉眼：森林与河流两族的"值得走过去"（2026-10-15） ----------
       36 格地貌盘查里最厚的两档死面：树 5/12 章只在砍凿时有声、水 8/12 章只在垂钓时有声，
       其余时辰整片林与整条河都是静物。这一对手**不开输入通道**，与 🎣 完全同族：
       人站住（树边／泉上）三秒，掉一份回补——摇树回 4% 最大生命，泉眼回 8% 灵力。
       价码为什么一薄一厚：树是人人摇得起的（配额 2~3 棵，候选满林都是），
       单次必须比垂钓的 8% 薄，否则采药那一手作废；泉眼补的是跑图那一手的蓝，
       与垂钓的血各补各的，且水是稀缺地貌（两眼已是宽待）。
       选点只认种子（同 layBeasts / pickBuried 口径），同一界同一片重来一遍还是同一棵。
       ⚠️ 障带格（river.water）一律不收——申猴那道林带就是树，收进来等于在墙上挂果；
       出生圈三格内不摆（同 cleanGrass 那一把尺）；挨着已落位实体的格子不摆
       （✂️ 闸口与 ⛏️／✂️／✂️ 工具脸都坐在树格上，一棵树不许长两张脸）。 */
    const SHAKE_MS = 3000;
    const SHAKE_HEAL = 0.04;
    const SHAKE_GAP = 4;        /* 🌳／💧／🎣 三张脸都不许贴成一坨：整片林只有一棵有果才读得出"挑过"，
                                   岸上两处渔位挤在一处也是同一句——玩家分不清那是两处还是一处 */
    const SPRING_MS = 3000;
    const SPRING_MANA = 0.08;
    const SPRING_MIN = 3;       /* 泉眼的洼可以小：两三格水也算一眼活水（与 🐟 的 ≥9 格各尺各用） */

    /* 树边那一圈（曼哈顿 ≤2）：🦜🐿️ 树上族的候选尺，也是"人站不站得上树边"的预筛。
       树是静物，≤1 太苛（树成团时团心也是候选），≤2 读作"林边"——文案里
       栗鼠埋坚果、翠羽立树冠，都发生在这一圈里。 */
    function nearTree(map, x, y) {
        const g = map.grid;
        for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
                if (Math.abs(dx) + Math.abs(dy) > 2) continue;
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= M.MAP_W || ny >= M.MAP_H) continue;
                if (g[M.idx(nx, ny)] === M.T.TREE) return true;
            }
        }
        return false;
    }

    /* 可摇的树：树格、有可走邻格（人站不上去的树摇了也白摇）、上面几条排除，
       洗牌后按 SHAKE_GAP 挑到配额为止（树少的界候选本就那么几棵，全部落上也不凑数）。
       结果摊在 map.shakeSpots 上（地图属性，不随 ents 重建而丢；st.shaken 记哪棵摇过）。 */
    function layShakes(map, ents) {
        map.shakeSpots = [];
        const g = map.grid;
        const banned = new Set(map.river ? map.river.water : []);
        const want = M.shakeQuota(map.zid);
        const rng = M.mulberry32(M.hashSeed("liyue-shake:" + map.zid + "#" + map.variant));
        const pool = [];
        for (let y = 1; y < M.MAP_H - 1; y++) {
            for (let x = 1; x < M.MAP_W - 1; x++) {
                const i = M.idx(x, y);
                if (g[i] !== M.T.TREE || banned.has(i)) continue;
                if (!M.canWalk(g, x - 1, y) && !M.canWalk(g, x + 1, y)
                    && !M.canWalk(g, x, y - 1) && !M.canWalk(g, x, y + 1)) continue;
                if (Math.abs(x - map.spawn.x) + Math.abs(y - map.spawn.y) < 3) continue;
                if (ents.some((e) => Math.floor(e.x / M.TILE) === x && Math.floor(e.y / M.TILE) === y)) continue;
                pool.push({ x, y });
            }
        }
        for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
        }
        for (const c of pool) {
            if (map.shakeSpots.length >= want) break;
            if (map.shakeSpots.some((s) => Math.abs(s.x - c.x) + Math.abs(s.y - c.y) < SHAKE_GAP)) continue;
            map.shakeSpots.push(c);
        }
    }

    /* 泉眼候选：可走、不毒、没烧成灰、四邻挨着一片 ≥SPRING_MIN 格的水
       （水片现算，与 waterBlobs 同口径——⚓ 架开渡口会当场改写水格）。
       hazard 与 burned 这两条是"泉眼是干净的水边"：一眼开在毒沼里的泉，
       喝下去那一口先付了过路费，那不是回补是陷阱。 */
    function laySprings(map, ents, layer, st) {
        map.springSpots = [];
        const g = map.grid;
        const burned = new Set((st && st.burned) || []);
        const rng = M.mulberry32(M.hashSeed("liyue-spring:" + map.zid + "#" + map.variant));
        const wet = new Set();
        waterBlobs(map).forEach((b) => {
            if (b.cells.length < SPRING_MIN || !b.shore) return;
            b.cells.forEach((i) => wet.add(i));
        });
        if (!wet.size) return;
        const pool = [];
        for (let y = 1; y < M.MAP_H - 1; y++) {
            for (let x = 1; x < M.MAP_W - 1; x++) {
                const i = M.idx(x, y);
                if (!M.WALKABLE[g[i]]) continue;
                if (layer.hazard.has(i) || burned.has(i)) continue;
                if (Math.abs(x - map.spawn.x) + Math.abs(y - map.spawn.y) < 3) continue;
                if (ents.some((e) => Math.floor(e.x / M.TILE) === x && Math.floor(e.y / M.TILE) === y)) continue;
                if (![[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => wet.has(M.idx(x + dx, y + dy)))) continue;
                pool.push({ x, y });
            }
        }
        for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
        }
        for (const c of pool) {
            if (map.springSpots.length >= M.SPRING_QUOTA) break;
            if (map.springSpots.some((s) => Math.abs(s.x - c.x) + Math.abs(s.y - c.y) < SHAKE_GAP)) continue;
            map.springSpots.push(c);
        }
    }

    /* 🎣 渔位：与 🌳／💧 同一条撒点口径——候选现算、选格只认种子、同一界同一片重来还是那一处。
       候选格要过 POND_MIN 那把尺（与撒鱼、与 🐟 那句「这一片水深得住」同一口径）：
       养不活鱼的水洼不长渔位，所以「子鼠·午马·戌狗一片都没有」那一句宁缺毋滥的账一个字没变。
       另排除已让给 💧 的格（同一格不许戴两张牌）、hazard 与烧成灰的格（站在收费格上等鱼，
       那一口先付过路费）、出生圈三格内、与已落位实体那一格。 */
    function layFishSpots(map, ents, layer, st) {
        map.fishSpots = [];
        const g = map.grid;
        const burned = new Set((st && st.burned) || []);
        const taken = new Set((map.springSpots || []).map((s) => M.idx(s.x, s.y)));
        const rng = M.mulberry32(M.hashSeed("liyue-fish:" + map.zid + "#" + map.variant));
        const wet = new Set();
        waterBlobs(map).forEach((b) => {
            if (b.cells.length < POND_MIN || !b.shore) return;
            b.cells.forEach((i) => wet.add(i));
        });
        if (!wet.size) return;             /* 这一片连一片养得活鱼的水都没有：宁缺毋滥 */
        const pool = [];
        for (let y = 1; y < M.MAP_H - 1; y++) {
            for (let x = 1; x < M.MAP_W - 1; x++) {
                const i = M.idx(x, y);
                if (!M.WALKABLE[g[i]]) continue;
                if (layer.hazard.has(i) || burned.has(i) || taken.has(i)) continue;
                if (Math.abs(x - map.spawn.x) + Math.abs(y - map.spawn.y) < 3) continue;
                if (ents.some((e) => Math.floor(e.x / M.TILE) === x && Math.floor(e.y / M.TILE) === y)) continue;
                if (![[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => wet.has(M.idx(x + dx, y + dy)))) continue;
                pool.push({ x, y });
            }
        }
        for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
        }
        /* 先按 SHAKE_GAP 那把间距尺挑（三张脸都不许贴成一坨）；挑不满就回落整池补够——
           渔位比树稀缺得多（有的界总共一两格合格岸），宁可两处挨着，也不许"有养得活鱼的水
           却一处渔位都没有"（与 🦜🐿️ 那条「合身格没有就回落 pool」同一条规矩）。 */
        const used = (c) => map.fishSpots.some((s) => Math.abs(s.x - c.x) + Math.abs(s.y - c.y) < SHAKE_GAP);
        for (const c of pool) {
            if (map.fishSpots.length >= FISH_SPOT) break;
            if (used(c)) continue;
            map.fishSpots.push(c);
        }
        for (const c of pool) {
            if (map.fishSpots.length >= FISH_SPOT) break;
            if (map.fishSpots.indexOf(c) !== -1) continue;
            map.fishSpots.push(c);
        }
    }

    /* 脚下这一格挨不挨着"还没摇过的可摇树"：四邻（曼哈顿＝1）里找第一棵。
       已摇过的那棵跳过——它不再结果，也不该占着读条让玩家干等三秒。 */
    function shakeSpotAt(px, py, st) {
        const spots = S.map && S.map.shakeSpots;
        if (!spots || !spots.length) return null;
        const c = { x: Math.floor(px / M.TILE), y: Math.floor(py / M.TILE) };
        for (const s of spots) {
            if (Math.abs(s.x - c.x) + Math.abs(s.y - c.y) !== 1) continue;
            if (st.shaken.indexOf(M.idx(s.x, s.y)) !== -1) continue;
            return s;
        }
        return null;
    }
    /* 脚下这一格是不是一眼还没喝干的泉：人就站在泉眼格上（与 🎣 站在水边同一式）。 */
    function springSpotAt(px, py) {
        const spots = S.map && S.map.springSpots;
        if (!spots || !spots.length) return null;
        const c = { x: Math.floor(px / M.TILE), y: Math.floor(py / M.TILE) };
        for (const s of spots) if (s.x === c.x && s.y === c.y) return s;
        return null;
    }

    function stepShake(dt, ts) {
        const p = S.player, st = chapterState(S.zid);
        const spot = S.map ? shakeSpotAt(p.x, p.y, st) : null;
        /* 三条同时成立才开始计时：人站着、不在战斗、挨着一棵没摇过的树 */
        if (!spot || p.moving || GAME.battleActive) {
            S.shakeMs = 0;
            return;
        }
        S.shakeMs += dt * 1000;
        /* 树冠抖一下按半秒一轮：与钓的涟漪同一手，让人看得见"这事正在发生" */
        if (!S.shakeAt || ts - S.shakeAt > 500) {
            S.shakeAt = ts;
            addFx(spot.x * M.TILE + M.TILE / 2, spot.y * M.TILE + M.TILE / 2, "#a3e635", 44, 620, 3, ts);
        }
        if (S.shakeMs < SHAKE_MS) return;
        S.shakeMs = 0;
        st.shaken.push(M.idx(spot.x, spot.y));
        const f = M.fruitOf(S.zid);
        const parts = root.applyItemReward ? root.applyItemReward({ healPercent: SHAKE_HEAL }) : [];
        addFx(spot.x * M.TILE + M.TILE / 2, spot.y * M.TILE + M.TILE / 2, "#facc15", 96, 700, 4, ts);
        sfx("pick");
        const left = Math.max(0, ((S.map.shakeSpots || []).length) - st.shaken.length);
        if (root.GameLog) GameLog.push("🌳 树冠叫这一摇震得一颤，" + f.emoji + " " + f.name + "落了一手：" +
            (parts.length ? parts.join("，") : "一口暖意") +
            (left > 0 ? `（这一界还有 ${left} 棵树能摇）` : "（这一界的果树都摇过了）"), "success");
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    function stepSpring(dt, ts) {
        const p = S.player, st = chapterState(S.zid);
        const spot = S.map ? springSpotAt(p.x, p.y) : null;
        /* 四条同时成立才开始计时：人站着（就站在泉眼格上）、不在战斗、这一界还没饮满、这一眼还没喝干 */
        if (!spot || p.moving || GAME.battleActive || (st.springs || 0) >= M.SPRING_QUOTA) {
            S.springMs = 0;
            return;
        }
        S.springMs += dt * 1000;
        if (!S.springAt || ts - S.springAt > 500) {
            S.springAt = ts;
            addFx(spot.x * M.TILE + M.TILE / 2, spot.y * M.TILE + M.TILE / 2, "#38bdf8", 40, 620, 3, ts);
        }
        if (S.springMs < SPRING_MS) return;
        S.springMs = 0;
        st.springs = (st.springs || 0) + 1;
        const parts = root.applyItemReward ? root.applyItemReward({ manaPercent: SPRING_MANA }) : [];
        addFx(spot.x * M.TILE + M.TILE / 2, spot.y * M.TILE + M.TILE / 2, "#7dd3fc", 96, 700, 4, ts);
        sfx("fish");
        if (root.GameLog) GameLog.push("💧 掬水而饮，一股凉意灌进灵台：" +
            (parts.length ? parts.join("，") : "灵力回了一截") +
            `（这一界还能饮 ${Math.max(0, M.SPRING_QUOTA - st.springs)} 眼）`, "success");
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    /* 干净草：可走、是草、不在毒账上、也没被烧成灰（灰地上站一只兽是假信号）。
       2026-10-13 起这一册账有两个读点——🐾 撒兽与 🏺 埋物都从它起手，所以只许有这一把尺：
       埋物若自己另筛一遍"什么算干净草"，村民那句"没叫瘴气占住"就会跟兽站着的那套规矩分家。
       出生圈三格内与已被实体占住的格子都排除（那一圈是开局落脚地，那一格上也不能压两件货）。 */
    function cleanGrass(map, layer, st, ents) {
        const burned = new Set((st && st.burned) || []);
        const out = [];
        for (let y = 1; y < M.MAP_H - 1; y++) {
            for (let x = 1; x < M.MAP_W - 1; x++) {
                const i = M.idx(x, y);
                if (map.grid[i] !== M.T.PLANT || layer.hazard.has(i) || burned.has(i)) continue;
                if (Math.abs(x - map.spawn.x) + Math.abs(y - map.spawn.y) < 3) continue;
                if (ents.some((e) => Math.floor(e.x / M.TILE) === x && Math.floor(e.y / M.TILE) === y)) continue;
                out.push({ x, y });
            }
        }
        return out;
    }

    /* ---------- 🏺 委托一的埋物变体：村民只说地形，玩家自己解出那一格 ----------
       三族候选都从这一片的真数据里筛（挨水／挨篝火／挨着最深那一片水），答案取「离村口最远」那一格。
       两道尺任一不成立就不排这一变体（与「本界没草可采必回落斩妖」同一条红线——不开空头委托）：
         ① 候选至少两处——只有一处时「最远的那一处」是句空话，玩家不必算也能命中；
         ② 最远必须是唯一解——并列两格等于题目有两个答案，村民那句话当场作废。
       步数走的是从村口出发的 BFS（不是直线距离）：障带把图切成两半时「最远」得是真走得远；
       走不到的格子（步数 <0）整个不入候选，埋在对岸又没有去路的格子不配当答案。
       ⚠️ 落点一旦定了就写进 st.bonus 靠存档复原（与战斗掉落的补给同族）：此后放火烧草、架船开路都不挪它——
       那句话已经出口，说出去的地点不许跟着后来的脚程改口。 */
    const DIG_FAMS = ["shore", "hearth", "abyss"];
    const DIG_MIN_CANDS = 2;      /* 只有一处候选时那句「最远」不作数 */
    const DIG_MIN_STEPS = 6;      /* 出门五步就挖着的东西没有「寻」这一手 */
    const DIG_HEARTH_R = 3;       /* 篝火照得见＝离火堆几步之内 */
    const DIG_DEEP = 4;           /* 「最深那一片水」与画面整档下沉、小地图标最深那一档读同一条尺（见 DEEP_SHADE 那一支） */
    const buriedId = () => "buried" + (variant ? "#" + variant : "");

    /* 从村口出发的 BFS 步程：只读 grid，不改 grid（与 depthPass 同一条口径）。
       每次现算、不按引用缓存——⚓ 架船与 ✂️ 锯树会把格子当场改成通路，记下来的步程表会当场过期。 */
    function stepsFromSpawn(map) {
        const w = M.MAP_W, h = M.MAP_H, g = map.grid;
        const d = new Int32Array(w * h).fill(-1);
        const start = map.spawn.y * w + map.spawn.x;
        d[start] = 0;
        const q = [start];
        for (let head = 0; head < q.length; head++) {
            const c = q[head], x = c % w, y = (c - x) / w;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                if (!M.canWalk(g, x + dx, y + dy)) return;
                const j = (y + dy) * w + x + dx;
                if (d[j] === -1) { d[j] = d[c] + 1; q.push(j); }
            });
        }
        return d;
    }

    function digCandidates(fam, map, layer, st, ents, d) {
        const clean = cleanGrass(map, layer, st, ents)
            .filter((c) => d[M.idx(c.x, c.y)] >= DIG_MIN_STEPS);
        if (fam === "shore") return clean.filter((c) => nearWater(map, c.x, c.y));
        if (fam === "abyss") {
            const g = map.grid, dep = map.depth;
            return clean.filter((c) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) =>
                g[M.idx(c.x + dx, c.y + dy)] === M.T.WATER && dep && dep[M.idx(c.x + dx, c.y + dy)] >= DIG_DEEP));
        }
        /* hearth 认的是**生成出来的**那几堆火，不是场上还站着的实体：
           篝火是「站着才烧」的那一件，玩家歇一手就把它从 ents 里摘走了——可村民那句话不能跟着玩家的脚改口 */
        const fires = (map.entities || []).filter((e) => e.kind === "shrine");
        return clean.filter((c) => fires.some((f) => Math.abs(f.x - c.x) + Math.abs(f.y - c.y) <= DIG_HEARTH_R));
    }

    /* 本片山野里能立这道题的那几族，加上各自的答案格 */
    function digFeasible(map, layer, st, ents) {
        if (!map || !layer) return [];
        const d = stepsFromSpawn(map);
        const ok = [];
        DIG_FAMS.forEach((fam) => {
            const pool = digCandidates(fam, map, layer, st, ents, d)
                .map((c) => ({ x: c.x, y: c.y, steps: d[M.idx(c.x, c.y)] }))
                .sort((a, b) => (b.steps - a.steps) || (a.x - b.x) || (a.y - b.y));
            if (pool.length < DIG_MIN_CANDS) return;
            if (pool[0].steps === pool[1].steps) return;      /* 并列最远＝两个答案，整族作废 */
            ok.push({ fam, x: pool[0].x, y: pool[0].y, steps: pool[0].steps, cands: pool.length });
        });
        return ok;
    }
    /* 族与族之间按这一片的山野定随机（种子只认 zid＋变体，与撒兽、与地段层同一条口径）：
       同一界同一片重来一遍还是同一个答案，玩家不会因为刷新而题目换掉 */
    function pickBuried(map, layer, st, ents) {
        const ok = digFeasible(map, layer, st, ents);
        if (!ok.length) return null;
        const rng = M.mulberry32(M.hashSeed("liyue-dig:" + map.zid + "#" + map.variant));
        return ok[Math.floor(rng() * ok.length)];
    }
    function makeBuried(b) {
        return {
            id: b.id, kind: "buried", tier: null, enemyId: null, reward: b.reward || {},
            fam: b.fam, cands: b.cands, steps: b.steps,
            locked: false, unique: false,
            x: b.x * M.TILE + M.TILE / 2, y: b.y * M.TILE + M.TILE / 2,
            tx: 0, ty: 0, nextMove: 0, phase: (b.x * 7 + b.y * 13) % 6.28, wander: false,
            emoji: M.BURIED.emoji, label: M.BURIED.name
        };
    }
    /* 村民那句话的读数：场上已埋就读那一枚（族、候选数、步数都是接单那一刻定死的），
       还没接单就现算一枚——接单的那一问与接单以后的复命句必须指着同一个地方 */
    function buriedInfo() {
        const st = chapterState(S.zid);
        const e = S.ents.find((x) => x.kind === "buried");
        const rec = e || (st.opened.indexOf(buriedId()) !== -1 ? null
            : pickBuried(S.map, S.terrain, st, S.ents));
        /* 已经挖过的那一片没得再说：返回 null 就是"村民这一界把这句用掉了"，形态闸门据此关门 */
        if (!rec) return null;
        return { fam: rec.fam, where: M.digWhere(rec.fam), cands: rec.cands, steps: rec.steps };
    }
    /* 算出答案格就把它记进 st.bonus：接单落笔与读档自愈两处共用同一句「记下来」，
       于是「那一格从此不跟着后来的脚程改口」这件事只有一个实现 */
    function buryRecord(map, layer, st, ents) {
        const pick = pickBuried(map, layer, st, ents);
        if (!pick) return null;
        const rec = { id: buriedId(), kind: "buried", fam: pick.fam, x: pick.x, y: pick.y,
            cands: pick.cands, steps: pick.steps, reward: {} };
        st.bonus.push(rec);
        return rec;
    }
    /* 接单那一刻把埋点落定：算不出答案格就整条变体不排（pickQuestKind 已经先问过 digReady，
       这一句 return false 只兜"问完到落笔之间图被改过"那一指头宽的缝） */
    function placeBuried() {
        if (!S.map || !S.terrain) return false;
        const st = chapterState(S.zid);
        if (st.opened.indexOf(buriedId()) !== -1) return false;
        if (S.ents.some((x) => x.kind === "buried")) return true;
        const rec = buryRecord(S.map, S.terrain, st, S.ents);
        if (!rec) return false;
        S.ents.push(makeBuried(rec));
        if (root.saveGame) root.saveGame(true);
        return true;
    }
    function tryBuried(e, ts) {
        const st = chapterState(S.zid);
        st.opened.push(e.id);
        S.ents.splice(S.ents.indexOf(e), 1);
        addFx(e.x, e.y, "#f0b98a", 84, 680, 5, ts);
        sfx("pick");
        /* 挖这一手不回血、也不附赠驱瘴：本界物产那三株是「采一株补一口」的账，
           这一桩是「寻一处交一件」的账——两样都给就等于挖比采更便宜，那这道题没人算了 */
        const parts = [];
        if (st.keyQuest === 1 && st.questKind === "dig" && !st.errand) {
            st.errand = 1;
            const found = M.DIG_FRAME && M.DIG_FRAME.found;
            if (found) parts.push(found);
            parts.push("回去寻那位村民复命，钥匙在他手上");
        } else {
            parts.push("罐子是空的——这一界的香火散得比俺想的快，里头那点东西早化没了");
        }
        if (root.GameLog) GameLog.push("🏺 " + parts.join("，"), "purple", { toast: st.errand === 1 });
        S.lockUntil = ts + 350;
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    /* ---------- 🐾 委托一的寻兽变体：村民点的是"那一只"，不是"那一种" ----------
       靶子在建图那一刻钉在实体上（e.quarry，与 scouted／packTalked 同族，一个都不进存档）：
       界兽一直在踱步，「离村口最远」每帧重算会跟着它换脸，而村民那句话出口就不许改口。
       只点**不躲人**、**这一界还没把家底说过**、**且真走得过去**的那几只——三条各挡一种空头委托：
       躲人的轮不到它开口（蹲看那三秒永远等不到）、说过的没有第二句、隔着过不去的障带等于派一张死单。 */
    function pickQuarry(ents, d) {
        let best = null, bd = -1;
        (ents || []).forEach((e) => {
            if (e.kind !== "beast" || e.flee || e.scouted) return;
            const s = d[M.idx(Math.floor(e.x / M.TILE), Math.floor(e.y / M.TILE))];
            if (!(s > 0)) return;
            if (s > bd) { bd = s; best = e; }
        });
        return best ? { ent: best, steps: bd } : null;
    }
    /* 复命句与进度句的读数：已钉住的靶现读它此刻走到的那一格（步数会跟着它挪，那是真话），
       还没接单就按同一把尺现挑——接单前后指的必须是同一只 */
    function quarryInfo() {
        if (!S.map) return null;
        const d = stepsFromSpawn(S.map);
        const marked = S.ents.find((e) => e.kind === "beast" && e.quarry);
        const q = marked ? { ent: marked, steps: null } : pickQuarry(S.ents, d);
        if (!q) return null;
        const s = q.steps != null ? q.steps
            : d[M.idx(Math.floor(q.ent.x / M.TILE), Math.floor(q.ent.y / M.TILE))];
        /* 靶会带着人走：现读的步数就是"它此刻站着的那一格"那个数，不是接单那一刻的旧账。
           走不到（BFS 给 -1／0）时报 null，npctalk 那一句就不提步数——只说"它在这一界" */
        return { label: (q.ent.emoji || "") + " " + q.ent.label, steps: s > 0 ? s : null };
    }
    /* 接单那一刻把靶钉到实体上：不钉就得等下一次铺图，而玩家说完话立刻就能挨着它站住 */
    function markQuarry() {
        if (!S.map) return false;
        const q = pickQuarry(S.ents, stepsFromSpawn(S.map));
        if (!q) return false;
        S.ents.forEach((e) => { if (e.kind === "beast") e.quarry = (e === q.ent); });
        return true;
    }
    /* 两枚「这道题在这一片山野里解得开吗」：村民开口前问一次，解不开就不排这一形态。
       与「无草可采必回落斩妖」同一条红线——不开一张交得了、却没地方交的委托。
       话皮不在册上也一样关门：一道题连那句话都印不出来，就不能算这道题存在 */
    const digReady = () => !!(M.DIG_FRAME && M.DIG_FRAME.ask && M.digWhere && buriedInfo());
    const quarryReady = () => !!(M.BEAST_ERRAND && M.BEAST_ERRAND.ask && quarryInfo());

    function layBeasts(map, ents, layer, st) {
        map.ecoDone = {};        /* 🌺 同框那一小段：一对只演一次，换界重建这张图就作废（不进存档） */
        const list = M.beastOf(map.zid);
        if (!list.length || !layer) return;
        const rng = M.mulberry32(M.hashSeed("liyue-beasts:" + map.zid + "#" + map.variant));
        const ford = map.river
            ? map.river.ford.map((i) => ({ x: i % M.MAP_W, y: Math.floor(i / M.MAP_W) }))
            : null;
        /* 干净草那一册账抽成了共用函数（与 🏺 埋物的候选同一把尺，见 cleanGrass 头上那段） */
        const clean = cleanGrass(map, layer, st, ents);
        /* 🦀 那一手猜拳的彩头就用这一个数：这一界它这一族真能落脚的格子有几处。
           排在撒点之前、吃的是同一批候选（clean ∩ 挨水），所以它报的不是另立的那第二把尺 */
        map.shoreSeats = clean.filter((c) => nearWater(map, c.x, c.y)).length;
        /* 🐸 那一手的彩头：同一批候选里不收「挨水」那一层的总账（clean 本身）。
           两次筛吃的是同一次排除（毒账、灰地、出生圈三格内、已被实体占住），所以水边与草上那两只
           报的是同一册账的两个数，不是另立的两把尺 */
        map.grassSeats = clean.length;
        /* 🐟 水栖那一手的彩头（2026-10-20 族级上桌）：这一界养得活鱼的水片共几片。
           吃的是下面 swim 那一道同一个筛（≥ POND_MIN 且挨着岸），不是另立的第二把尺；
           先落一个 0 只为让「这一界算过没有」这一维恒为真数——撒不出一条鱼的界没人来问这个数 */
        map.fishPonds = 0;
        /* 烧光了就不硬凑：这一界这一轮没有兽，比摆一只站在灰上的假信号诚实 */
        if (!clean.length) return;
        /* 水栖那一族的候选：够大、又挨着岸的水片（岸上没人看得见的那一片不算家）。
           挨岸这一条不是修辞——它决定「那儿有活物」这句话玩家能不能亲眼验一次 */
        const swim = [];
        if (list.some((k) => k.aquatic)) waterBlobs(map).forEach((b) => {
            if (b.cells.length < POND_MIN || !b.shore) return;
            map.fishPonds++;      /* 与候选同一个筛：多算一片就是给玩家报一笔场上不存在的账 */
            /* 候选收的是「这一片最深的那几格」：潭鲈那句「水田最深的那一格是它的屋」从此有据——
               浅水片里 argmax 就是全片，随机性与旧行为一致 */
            deepestCells(map.depth, b.cells).forEach((i) => {
                const x = i % M.MAP_W, y = Math.floor(i / M.MAP_W);
                if (Math.abs(x - map.spawn.x) + Math.abs(y - map.spawn.y) < 3) return;
                if (ents.some((e) => Math.floor(e.x / M.TILE) === x && Math.floor(e.y / M.TILE) === y)) return;
                swim.push({ x, y });
            });
        });
        const fordDist = (c) => ford.reduce((m, f) => Math.min(m, Math.abs(f.x - c.x) + Math.abs(f.y - c.y)), Infinity);
        const placed = [];
        /* 引路那一支先挑：它要贴着浅滩，晚一步好位置就被别处占了 */
        list.slice().sort((a, b) => (b.guide ? 1 : 0) - (a.guide ? 1 : 0)).forEach((k) => {
            let cell = null;
            let pool = null;
            if (k.aquatic) {
                /* 水面与草面是两册账：BEAST_GAP 那把尺量的是「两个信号别挤成一坨」，
                   拿它去量隔着一道岸的鱼，只会让鱼在明明有大水的界也凭空消失。
                   没有养得活鱼的水片就不摆——与「草被烧光就没有兽」同一条宁缺毋滥 */
                if (!swim.length) return;
                cell = swim[Math.floor(rng() * swim.length)];
            } else {
                /* 水边那一族在草那一册账里再收一层：只认四邻里有一格水的那几格。
                   摆不满时先放宽间距（那是好看程度），绝不放宽「挨着水」——那是它多出来的半句话。
                   🦜🐿️ 树上族同理再收一层「挨着树」（曼哈顿 ≤2，见 nearTree）：身世写在树上，
                   落点就得真挨着树；无候选则该兽不撒（pool 空＝不摆，宁缺毋滥），
                   而 base 本身已是筛过的，下面那句"放宽间距"的兜底不会把树边这条放掉。 */
                const base = k.shore ? clean.filter((c) => nearWater(map, c.x, c.y))
                    : k.arboreal ? clean.filter((c) => nearTree(map, c.x, c.y)) : clean;
                pool = base.filter((c) => placed.every((p) => Math.abs(p.x - c.x) + Math.abs(p.y - c.y) >= BEAST_GAP));
                /* 摆不满就放宽间距，绝不放宽「站在收费格上」——前者是好看程度，后者是它唯一的一件真事 */
                if (!pool.length) pool = base.slice();
                /* 🌱 名言聚类：点名表（BEAST_ECO_BY_PAIR）里与这只凑成一对的脸若已经落地，挑格时优先落进它的
                   撒点间距尺（BEAST_ECO_GAP）内——「一个在树冠上，一个在树下」那句台词写的本就是同一处，护栏那条
                   「每一行都必须在某一片的落点上真凑得到」与其靠 96 片里的运气，不如让撒点照着台词去凑。
                   ⚠️ 2026-10-21：这一把尺只管落点聚不聚得拢；同框演戏的判定搬到了玩家身上（ecoScene 量的是
                   「人站不站得进两只中间」，读 BEAST_WATCH_R ＋ BEAST_ECO_SLACK），别再把它当同框尺来读。
                   2026-10-15 实测：只加「挨着树」那一层而不聚类，卯兔 🦜+🐿️ 从 3.61 格被拉到 16 格，
                   那一行当场变成死字（猴子那一界还把 🦌+🦜 一起带成了死字）。
                   聚类只改"挑哪一格"、不改任何一条身世尺——候选仍全部出自已筛过的 pool（挨水／挨树／间距
                   三条尺一条没放，只是从满足它们的格子里挑更近的那几格）；合身的一格都没有就照旧撒 pool
                   里那一格（宁缺毋滥的是身世那条尺，不是凑话）。 */
                const mates = placed.filter((p) => M.BEAST_ECO_BY_PAIR[[p.beast, k.key].sort().join("+")]);
                if (mates.length) {
                    const near = pool.filter((c) => mates.some((p) => Math.hypot(p.x - c.x, p.y - c.y) <= BEAST_ECO_GAP));
                    if (near.length) pool = near;
                }
            }
            if (!k.aquatic && k.guide && ford) {
                /* 引路的那一支只认两件事：泊在玩家走得到的这一岸（与「钥匙泊在这一岸」同一条几何前提），
                   以及它就是这一岸所有干净草里离缺口最近的那一格（水带是浅滩、岩带是山坳、林带是兽径）。
                   不写死几格——实测有河的 9 片区域里 3 片的最近干净草在 10~16 格外（2026-10 草团成块之后重测；
                   成块前是 9~13 格——片数没变，只是团更大之后离得也更远），那是这一片的草本来就只长在别处；
                   写死一个半径等于让这三片的引路凭空消失，玩家看到的反而是「有道门却没有引路的」。
                   对岸一格都没有：宁可这一片不撒这一支，也不摆一只指着玩家过不去的那一边的兽 */
                const west = pool.filter((c) => c.x < map.river.x)
                    .sort((a, b) => fordDist(a) - fordDist(b));
                if (!west.length) return;
                cell = west[Math.floor(rng() * Math.min(3, west.length))];
            }
            if (!cell && pool) cell = pool[Math.floor(rng() * pool.length)];
            if (!cell || placed.some((p) => p.x === cell.x && p.y === cell.y)) return;
            placed.push({ x: cell.x, y: cell.y, arboreal: !!k.arboreal, beast: k.key });
            ents.push({
                id: "beast_" + k.key + "_" + cell.x + "_" + cell.y, kind: "beast", tier: null,
                beast: k.key, flee: !!k.flee, guide: !!k.guide, band: k.band || null, told: false,
                scouted: false, watchMs: 0, greeted: false,
                aquatic: !!k.aquatic, shore: !!k.shore,
                x: cell.x * M.TILE + M.TILE / 2, y: cell.y * M.TILE + M.TILE / 2,
                tx: 0, ty: 0, nextMove: 700 + rng() * 1400, phase: (cell.x * 7 + cell.y * 13) % 6.28,
                wander: false, emoji: k.emoji, label: k.label
            });
        });
        /* 🐾 这一片真落了几张脸，并入这一界的分母册子：宁缺毋滥那道闸放掉的那几张（没落脚的）不算欠，
           所以记的是 placed、不是 list。写在这里而不是渲染时现算——图鉴要看得见你没走过的那几界，
           而那一界此刻根本没建图。跟 🕳️ 埋物同一先例（placeBuried 就在建图途中落盘） */
        const before = st.laidBeasts.length;
        placed.forEach((p) => { if (st.laidBeasts.indexOf(p.beast) === -1) st.laidBeasts.push(p.beast); });
        if (st.laidBeasts.length !== before && root.saveGame) root.saveGame(true);
        /* 🐾 寻兽那一单还欠着（已接、还没蹲到）：靶子就在这一次铺图时重新钉上。
           quarry 与 scouted 同族、一个都不进存档，所以换界重进必须有人替它再钉一次；
           重钉用的是同一把尺（不躲人 + 还没开口 + 真走得过去 + 离村口最远），
           它挑中的还是那一类兽，玩家不会因为重进本界就换了一张要蹲的脸 */
        if (st.keyQuest === 1 && st.questKind === "beast" && !st.errand) {
            const q = pickQuarry(ents, stepsFromSpawn(map));
            if (q) q.ent.quarry = true;
        }
    }

    /* 它下一步能踩哪儿：陆兽只能踩干净草——「不收费」这件事是它一直在说、也不肯中途改口的；
       水兽只认水格。不用查它家是哪一片：四邻里能连上的水格按定义就同属一片，游不出岸这件事
       是几何事实，不是要每帧重申的规矩（而片号表会因渡口架开当场过期，见上面 waterBlobs 那段） */
    function beastSteps(e, tx, ty) {
        const g = S.map.grid;
        const out = [];
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const x = tx + dx, y = ty + dy;
            if (x < 1 || y < 1 || x >= M.MAP_W - 1 || y >= M.MAP_H - 1) return;
            const i = M.idx(x, y);
            if (e.aquatic) {
                if (g[i] !== M.T.WATER) return;
                out.push({ x, y });
                return;
            }
            if (g[i] !== M.T.PLANT || (S.terrain && S.terrain.hazard.has(i))) return;
            /* 水边那一族不走开：它落的那一格本来就是「草＋一步就是水」这两件事叠在一起，
               走两步进了草深处，那半句话就没了——与「不肯踩进毒里所以宁可不动」是同一条脾气 */
            if (e.shore && !nearWater(S.map, x, y)) return;
            out.push({ x, y });
        });
        return out;
    }

    function beastTarget(e, steps) {
        const p = S.player, ford = S.map.river ? S.map.river.ford : null;
        if (e.guide && ford) {
            /* 引路那三只各认自己那一档的门：它往缺口那边走，跟着它走的那条道玩家空手也走得通 */
            const d = (c) => ford.reduce((m, i) => Math.min(m, Math.abs((i % M.MAP_W) - c.x) + Math.abs(Math.floor(i / M.MAP_W) - c.y)), Infinity);
            return steps.slice().sort((a, b) => d(a) - d(b))[0];
        }
        if (e.flee) {
            const d = (c) => Math.hypot(c.x * M.TILE + M.TILE / 2 - p.x, c.y * M.TILE + M.TILE / 2 - p.y);
            return steps.slice().sort((a, b) => d(b) - d(a))[0];
        }
        return steps[Math.floor(Math.random() * steps.length)];
    }

    function moveBeasts(dt, ts) {
        if (!S.map) return;
        const p = S.player;
        S.ents.forEach((e) => {
            if (e.kind !== "beast") return;
            /* 🐾 跟着走的那一只自成一档：不再按「惊散／踱步」挑路，也不再因为玩家贴近就开口让开——
               它已经答应跟这一段了。走满／跟丢由 stepFollow 自己收尾（收尾后下一帧回到下面那套作息） */
            /* 🌫 出门替人报灯的那一只也自成一档：路上不惊散、不踱步、也不接蹲看那一读条——
               它已经答应去搭这一把手了（不躲人的那一族本来也不会跑） */
            if (e.lampRun) { stepLampBeast(e, dt, ts == null ? performance.now() : ts); return; }
            if (e.following) { stepFollow(e, dt); beastRest(e, ts); return; }
            const near = Math.hypot(e.x - p.x, e.y - p.y) / M.TILE;
            const close = near < BEAST_SPOOK;
            const spooked = close && e.flee;
            /* 挨得太近就要开口，跑不跑是另一回事：石蟾那种死脾气也得让人知道它为什么不动 */
            if (close) speakBeast(e);
            watchBeast(e, near, dt);
            if (e.following) return;   /* 刚读完那三秒、它刚答应跟上：这一帧不再按老规矩挑路 */
            /* 👀 读到一半的那一只站住：引路兽平时往缺口那边踱，三秒里能走出这一圈，读条就永远读不满。
               只冻引路这一族——别的族蹲看时本来就在原地打转，作息一字不动 */
            if (e.guide && e.watchMs > 0) return;
            e.nextMove -= dt * 1000;
            if (!e.tx && (spooked || e.nextMove <= 0)) {
                const cell = beastTarget(e, beastSteps(e, Math.floor(e.x / M.TILE), Math.floor(e.y / M.TILE)));
                e.nextMove = spooked ? 0 : 1500 + Math.random() * 2400;
                if (cell) {
                    e.tx = cell.x * M.TILE + M.TILE / 2;
                    e.ty = cell.y * M.TILE + M.TILE / 2;
                    if (spooked) speakBeast(e);
                } else if (spooked) {
                    /* 四面是石是水、草又金贵得不许它踩：那就只在原地跺一脚，绝不为了跑掉这一手踩进毒里。
                       这一支每帧都进（spooked 与 nextMove 都被写成 0），所以跺脚按半秒一轮——与钓/摇树/泉眼
                       同一口径。不节流就是 60 帧连发十几圈叠在同一点上，还会把 24 格光环缓存踢满，
                       把拾取、地形伤害那些真带信息的圈挤掉 */
                    const stompNow = ts == null ? performance.now() : ts;
                    if (!e.stompAt || stompNow - e.stompAt > 500) {
                        e.stompAt = stompNow;
                        addFx(e.x, e.y, "#94a3b8", 26, 300, 2, stompNow);
                    }
                    speakBeast(e);
                }
            }
            if (!e.tx) return;
            const vx = e.tx - e.x, vy = e.ty - e.y, len = Math.hypot(vx, vy) || 1;
            const stepLen = (spooked ? BEAST_FLEE_SPEED : BEAST_SPEED) * dt;
            if (len <= stepLen) { e.x = e.tx; e.y = e.ty; e.tx = 0; e.ty = 0; }
            else { e.x += (vx / len) * stepLen; e.y += (vy / len) * stepLen; }
        });
        ecoScene();
    }

    /* ---------- 🐾 跟一段路（2026-10-21，候选三）：蹲看之后，引路那一只愿意陪你走 ----------
       它走的是**玩家脚下那条路**：每一步先在这张图上找「从它这一格出发、踩干净草走得到、且离玩家最近」
       的那一格，再沿最短路的第一格迈出去。于是毒、水、石自然成了墙——不是额外加了一道 if，
       而是它本来就只有这一册落脚格（与 beastSteps 同一条尺）。走不到玩家脚下时（玩家过了河、踩进毒沼），
       它就停在最后一格干净草上等，报一句「再往前是水／毒／石」，玩家绕回来它继续跟。
       账只记在实体上：换界、F5、重建即散；唯一留在档里的是它替玩家照亮的迷雾（那是地图的探索账）。 */
    function followStep(e, sx, sy, tx, ty) {
        const W = M.MAP_W, H = M.MAP_H, g = S.map.grid;
        const ok = (i) => g[i] === M.T.PLANT && !(S.terrain && S.terrain.hazard.has(i));
        const start = sy * W + sx;
        if (!ok(start)) return null;
        const prev = new Int32Array(W * H).fill(-1);
        prev[start] = start;
        const q = [start];
        const target = ty * W + tx;
        let best = start, bestD = Infinity;
        for (let qi = 0; qi < q.length; qi++) {
            const i = q[qi];
            const x = i % W, y = (i / W) | 0;
            if (i === target) { best = i; break; }
            const d = Math.hypot(x - tx, y - ty);
            if (d < bestD) { bestD = d; best = i; }
            if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
            for (let k = 0; k < 4; k++) {
                const dx = k === 0 ? 1 : k === 1 ? -1 : 0;
                const dy = k === 2 ? 1 : k === 3 ? -1 : 0;
                const nx = x + dx, ny = y + dy, ni = ny * W + nx;
                if (prev[ni] !== -1 || !ok(ni)) continue;
                prev[ni] = i;
                q.push(ni);
            }
        }
        if (best === start) return null;
        /* 从最远那一格沿父指针走回起点的前一格：那就是这一步该迈的邻格 */
        let cur = best;
        while (prev[cur] !== start && prev[cur] !== cur) cur = prev[cur];
        return { x: cur % W, y: (cur / W) | 0 };
    }
    /* 停下的那一步踩的是什么：只读脚下四邻，用来说「再往前一步是水／毒／石」。
       水栖不挂 guide，所以这里只会量到陆兽；万一四邻全是干净草，说「没踩过的地」而不是编一个材质 */
    function followEdgeWord(e) {
        const cx = Math.floor(e.x / M.TILE), cy = Math.floor(e.y / M.TILE);
        const g = S.map.grid;
        let hazard = false, water = false, stone = false;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const i = (cy + dy) * M.MAP_W + (cx + dx);
            if (S.terrain && S.terrain.hazard.has(i)) hazard = true;
            else if (g[i] === M.T.WATER) water = true;
            else if (g[i] !== M.T.PLANT) stone = true;
        });
        return hazard ? "毒" : water ? "水" : stone ? "石" : "没踩过的地";
    }
    /* 这一段走多长只按这一只的落点身份定，落在 60~80 之间：不借建图种子（那不是选点），
       也不拿整局随机数——同一片山野重建两次，它送的路还是同一段 */
    function followSpanOf(e) {
        let h = 7;
        const s = String(e.id);
        for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
        return BEAST_FOLLOW_MIN + (h % (BEAST_FOLLOW_MAX - BEAST_FOLLOW_MIN + 1));
    }
    function beginFollow(e) {
        if (e.following) return;
        /* 它一跟走，缺口那一侧就没人守着了：引路那句必须先落到日志里。
           走到这一步的引路兽是被蹲看请动的，不是被贴脸惊到的——说话的时机不同，那句话还是同一句 */
        if (!e.told) speakBeast(e);
        e.following = true;
        e.followSpan = followSpanOf(e);
        e.followLeft = e.followSpan;
        e.followTile = Math.floor(S.player.y / M.TILE) * M.MAP_W + Math.floor(S.player.x / M.TILE);
        e.followHeld = false;
        e.tx = 0; e.ty = 0;
        const line = M.followLine && M.followLine("start", { label: e.emoji + " " + e.label });
        if (line && root.GameLog) GameLog.push(line, "info", { toast: true });
        addFx(e.x, e.y, "#a3e635", 42, 600, 2, performance.now());
    }
    function followEnd(e, why) {
        if (!e.following) return;
        const steps = Math.max(0, (e.followSpan || 0) - (e.followLeft || 0));
        e.following = false;
        e.followLeft = 0;
        e.tx = 0; e.ty = 0;
        e.followHeld = false;
        e.nextMove = 1200 + Math.random() * 1600;   /* 交还给原来那套踱步 */
        const line = M.followLine && M.followLine(why, { label: e.emoji + " " + e.label, steps });
        if (line && root.GameLog) GameLog.push(line, "info", { toast: why === "done" });
        addFx(e.x, e.y, "#a3e635", 30, 420, 2, performance.now());
    }
    function stepFollow(e, dt) {
        const p = S.player;
        const ptx = Math.floor(p.x / M.TILE), pty = Math.floor(p.y / M.TILE);
        const pTile = pty * M.MAP_W + ptx;
        if (e.followTile !== pTile) {
            e.followTile = pTile;
            e.followLeft--;
            if (e.followLeft <= 0) { followEnd(e, "done"); return; }
        }
        const dist = Math.hypot(e.x - p.x, e.y - p.y) / M.TILE;
        if (dist > BEAST_FOLLOW_LEASH) { followEnd(e, "lost"); return; }
        if (dist <= BEAST_FOLLOW_KEEP && !e.tx) { e.followHeld = false; return; }
        if (!e.tx) {
            const cell = followStep(e, Math.floor(e.x / M.TILE), Math.floor(e.y / M.TILE), ptx, pty);
            if (!cell) {
                /* 到边了：最后一格干净草就是它送到的位置。停住等，玩家换一格再量一次；
                   这一句只在「刚停下」时说一次，不然沿着河岸走会变成逐格弹幕 */
                if (!e.followHeld) {
                    e.followHeld = true;
                    const line = M.followLine && M.followLine("edge", { label: e.emoji + " " + e.label, why: followEdgeWord(e) });
                    if (line && root.GameLog) GameLog.push(line, "info");
                }
                return;
            }
            e.followHeld = false;
            e.tx = cell.x * M.TILE + M.TILE / 2;
            e.ty = cell.y * M.TILE + M.TILE / 2;
        }
        const vx = e.tx - e.x, vy = e.ty - e.y, len = Math.hypot(vx, vy) || 1;
        const stepLen = BEAST_FOLLOW_SPEED * dt;
        if (len <= stepLen) {
            /* 落地那一下才落印：预先画在目标格上会显得脚印比兽先到 */
            recordFootprint(e.x, e.y, e.tx, e.ty);
            e.x = e.tx; e.y = e.ty; e.tx = 0; e.ty = 0;
        }
        else { e.x += (vx / len) * stepLen; e.y += (vy / len) * stepLen; }
    }
    /* 🐾 借一步（2026-10-31，候选 6.3）：跟着走的那一只停在最后一格草上时，站到它同一格歇一脚。
       结账只走篝火「站住才结算」那一层现成的两个出口——气力回满（refillStamina）与驱瘴续上（grantWard），
       界兽身上仍然零掉落、零战斗、零坐标入档：rested 只是实体上的运行时闩，换界或刷新重建即散；
       一段路里也只给一次，否则站在它脚边就是一台每帧续香的香炉。
       两样本来就满着时先不结算——这一坐记着，等真用得上再来（不白占掉这一段的唯一一次） */
    function beastRest(e, ts) {
        if (!e.following || e.rested) return;
        const p = S.player;
        if (!p || p.moving) return;
        const tx = Math.floor(p.x / M.TILE), ty = Math.floor(p.y / M.TILE);
        if (tx !== Math.floor(e.x / M.TILE) || ty !== Math.floor(e.y / M.TILE)) return;
        const stamFull = stamLeft() >= M.STAM_MAX;
        const wardFull = wardLeftMs(ts) >= TR.WARD_MS;
        if (stamFull && wardFull) return;
        e.rested = true;
        const bits = [];
        if (!stamFull) { refillStamina(); bits.push(`🏃 气力回满（${M.STAM_MAX} 点）`); }
        if (!wardFull) { grantWard(ts); bits.push(`🧤 驱瘴 ${Math.round(TR.WARD_MS / 1000)} 秒`); }
        addFx(e.x, e.y, "#a3e635", 34, 460, 2, ts == null ? performance.now() : ts);
        if (root.GameLog) GameLog.push(`🐾 陪【${e.emoji} ${e.label}】在最后一格草上歇了一脚：${bits.join("，")}。`, "success");
    }
    /* 👣 跟脚的落印：左右爪交替、按行进方向横偏一点；每枚活 FOOTPRINT_MS 就自己淡没 */
    const FOOTPRINT_MS = 2600;
    function recordFootprint(fromX, fromY, toX, toY) {
        const dx = toX - fromX, dy = toY - fromY, len = Math.hypot(dx, dy) || 1;
        const side = (S.footprints.length % 2) ? 1 : -1;
        const nx = -dy / len * 3.5 * side, ny = dx / len * 3.5 * side;
        S.footprints.push({ x: toX + nx, y: toY + ny + M.TILE * 0.3, t0: performance.now() });
        if (S.footprints.length > 12) S.footprints.shift();
    }

    /* ---------- 👣 玩家跟兽走（2026-12-05，作者点名候选 4）----------
       按 G 锁定身边最近的一只界兽，玩家自动朝它移动；拉远到 FOLLOW_LEASH、换界、开战、
       手动按方向键都当场解除。跟走期间它每走 BEAST_LEAD_DROP_TILES 格掉 1 枚碎晶，
       玩家踩到就进 💎 那本账——掉的是场上的实体，跟走状态与掉落实体都不进存档。 */
    function leadBlocked(x, y) {
        if (!S.map || !S.map.grid) return true;
        const tx = Math.floor(x / M.TILE), ty = Math.floor(y / M.TILE);
        if (tx < 0 || ty < 0 || tx >= M.MAP_W || ty >= M.MAP_H) return true;
        const i = M.idx(tx, ty);
        if (!M.WALKABLE[S.map.grid[i]]) return true;
        return !!(S.terrain && S.terrain.hazard && S.terrain.hazard.has(i));
    }
    function clearMoveKeys() {
        S.keys.left = S.keys.right = S.keys.up = S.keys.down = false;
    }
    function cancelLead(why) {
        if (!S.lead) return false;
        S.lead = null;
        clearMoveKeys();
        if (why === "lost" && root.GameLog) GameLog.push("👣 跟丢了——它拐进你看不见的地方，这一段就送到这儿。", "info");
        if (why === "gone" && root.GameLog) GameLog.push("👣 那只界兽不在这一界了，跟走解除。", "info");
        return true;
    }
    function startLead() {
        if (GAME.battleActive || !S.map || !S.player) return false;
        if (S.lead) { cancelLead("manual"); return true; }
        const p = S.player;
        let best = null, bd = Infinity;
        S.ents.forEach((e) => {
            if (e.kind !== "beast" || e.following || e.lampRun || e.aquatic) return;
            const d = Math.hypot(e.x - p.x, e.y - p.y) / M.TILE;
            if (d > BEAST_LEAD_R || d >= bd) return;
            bd = d; best = e;
        });
        if (!best) {
            if (root.GameLog) GameLog.push("👣 身边没有能跟的界兽——走近一只再按 G。", "info");
            return false;
        }
        S.lead = {
            id: best.id,
            tiles: 0,
            lastTx: Math.floor(best.x / M.TILE),
            lastTy: Math.floor(best.y / M.TILE)
        };
        clearMoveKeys();
        if (root.GameLog) GameLog.push(`👣 你跟上了${best.emoji} ${best.label}——它走到哪你跟到哪；按方向键或再按 G 解除。`, "info", { toast: true });
        return true;
    }
    function dropLeadShard(e) {
        const ent = {
            id: "lead_shard_" + Math.round(performance.now()) + "_" + S.ents.length,
            kind: "shard", tier: null, enemyId: null, reward: { shard: "blue" },
            locked: false, unique: false, dropMark: true,
            x: e.x, y: e.y, tx: 0, ty: 0, nextMove: 0, phase: 0, wander: false,
            emoji: "💎", label: "碎晶"
        };
        markDrop(ent, "#22d3ee");
        if (root.GameLog) GameLog.push(`💎 ${e.emoji} ${e.label}脚下掉出一枚碎晶。`, "info");
    }
    function stepLead(dt) {
        if (!S.lead) return;
        if (GAME.battleActive || inCave() || !S.map) { cancelLead("manual"); return; }
        const e = S.ents.find((x) => x.id === S.lead.id && x.kind === "beast");
        if (!e) { cancelLead("gone"); return; }
        const p = S.player;
        const d = Math.hypot(e.x - p.x, e.y - p.y) / M.TILE;
        if (d > BEAST_LEAD_LEASH) { cancelLead("lost"); return; }
        /* 它换了一格才计步：站在原地的兽不该按帧刷掉落 */
        const tx = Math.floor(e.x / M.TILE), ty = Math.floor(e.y / M.TILE);
        if (tx !== S.lead.lastTx || ty !== S.lead.lastTy) {
            S.lead.lastTx = tx; S.lead.lastTy = ty;
            S.lead.tiles++;
            if (S.lead.tiles % BEAST_LEAD_DROP_TILES === 0) dropLeadShard(e);
        }
        if (d <= BEAST_FOLLOW_KEEP) { clearMoveKeys(); return; }
        const dx = e.x - p.x, dy = e.y - p.y;
        clearMoveKeys();
        if (dx > 2 && !leadBlocked(p.x + M.TILE * 0.6, p.y)) S.keys.right = true;
        else if (dx < -2 && !leadBlocked(p.x - M.TILE * 0.6, p.y)) S.keys.left = true;
        if (dy > 2 && !leadBlocked(p.x, p.y + M.TILE * 0.6)) S.keys.down = true;
        else if (dy < -2 && !leadBlocked(p.x, p.y - M.TILE * 0.6)) S.keys.up = true;
    }
    function pickLeadShard(e, ts) {
        S.ents.splice(S.ents.indexOf(e), 1);
        addFx(e.x, e.y, "#22d3ee", 60, 520, 3, ts);
        sfx("pick");
        const got = root.grantRandomShard ? root.grantRandomShard("blue", 1) : null;
        if (root.GameLog) {
            GameLog.push(got ? "💎 拾起界兽掉下的碎晶。" : "💎 碎晶化开了——这一档的卡都满 3 本了。", got ? "success" : "info");
        }
        S.lockUntil = ts + 250;
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    /* ---------- 🌫 雾里替你指路（2026-10-24 点灯，2026-10-25 补箱子那一路）----------
       黑着站够久，凑得过来的那一只替你报一样东西的方位：**先报场上还没捡的灯**；
       这一界的灯都捡完了，就改报**离你最近、还没开的那只箱子**——两样都是场上真摆着的东西。
       这一手借的全是已有那几把尺：暗不暗问 M.visionRadius（视野掩码用的同一个函数，不另判"手里几盏灯"），
       走不走得到问 followStep（引路那一只追人走的同一张图，毒／水／石自然都是墙），
       话皮归 mapdata 那张指路表（只由 lampLine 给），留下的收据归 heardBeasts 那一册（与蹲看／猜拳同一本）。
       它不是宠物：说完回自己那一格蹲下，实体旗标一个不进存档，换界即散。 */
    const COMPASS = ["东", "东南", "南", "西南", "西", "西北", "北", "东北"];
    /* 屏幕的 +y 朝南（与上面 WATCH_DIRS 那四个方向同一套口径），所以 atan2 的角度直接按屏幕读，不翻符号 */
    function dirWord(dx, dy) {
        if (!dx && !dy) return "脚下";
        return COMPASS[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
    }
    /* 场上还没捡的那一盏，以玩家为原点最近的一枚。没有就不说：指一盏不存在的灯比沉默更坏 */
    function nearestLamp() {
        const p = S.player;
        let best = null, bd = Infinity;
        (S.ents || []).forEach((e) => {
            if (e.item !== "lamp") return;
            const d = Math.hypot(e.x - p.x, e.y - p.y);
            if (d < bd) { bd = d; best = e; }
        });
        return best;
    }
    /* 灯捡完之后的那一个目标：场上还没开的箱子（consume 把开过的那只摘走，剩下的就是真欠账）。
       与灯同一把尺：以玩家为原点量欧氏距离选最近的一只；一只不剩就还是不说 */
    function nearestChest() {
        const p = S.player;
        let best = null, bd = Infinity;
        (S.ents || []).forEach((e) => {
            if (e.kind !== "chest") return;
            const d = Math.hypot(e.x - p.x, e.y - p.y);
            if (d < bd) { bd = d; best = e; }
        });
        return best;
    }
    /* 这一趟要报哪一样：有灯先报灯，没灯再看箱子——两样都没有就返回 null（不许指着空气说方位） */
    function lampTarget() {
        return nearestLamp() || nearestChest();
    }
    /* ✊ 赢下整场之后报哪一样：本界脚下最近的一件还没到手的东西（箱子／泉／果树）。
       与 🌫 指箱同一套量法（曼哈顿格数 + 八方位），池子只收真的还欠着的：
       箱子读场上实体（开过的那只已被摘走）、泉与果树读本界那张撒点表，
       配额已满的同族一律不进池子（报一眼喝不到的泉、一棵摇不动的树，等于让人白跑一趟）。
       三样都没有、或最近的那一样就在脚下，返回 null——指一样不存在的东西比沉默更坏。 */
    function gambleIntel() {
        if (!S.map || !S.player) return null;
        const ptx = Math.floor(S.player.x / M.TILE), pty = Math.floor(S.player.y / M.TILE);
        const st = chapterState(S.zid);
        const pool = [];
        (S.ents || []).forEach((e) => {
            if (e.kind === "chest") pool.push({ slot: "chest", x: Math.floor(e.x / M.TILE), y: Math.floor(e.y / M.TILE) });
        });
        if ((st.springs || 0) < M.SPRING_QUOTA) {
            (S.map.springSpots || []).forEach((s) => pool.push({ slot: "spring", x: s.x, y: s.y }));
        }
        if ((st.groves || 0) < M.GROVE_QUOTA) {
            (S.map.shakeSpots || []).forEach((s) => {
                if (st.shaken.indexOf(M.idx(s.x, s.y)) === -1) pool.push({ slot: "fruit", x: s.x, y: s.y });
            });
        }
        let best = null;
        pool.forEach((t) => {
            const steps = Math.abs(t.x - ptx) + Math.abs(t.y - pty);
            if (!steps) return;
            if (!best || steps < best.steps) best = { slot: t.slot, dir: dirWord(t.x - ptx, t.y - pty), steps };
        });
        return best;
    }
    /* 「这一界此刻黑到什么都不看得见」＋人站着不动——四道闸一道都不许松：
       开战／走动／剧情卡压屏／弹窗挡住，这四种时候请兽上门都是给人添乱 */
    function lampDarkIdle() {
        if (!fogOn || !S.map || !S.ents || !S.player) return false;
        if (GAME.battleActive || S.player.moving) return false;
        if (root.StoryState && root.StoryState.isPlaying) return false;
        if (inputBlocked()) return false;
        return M.visionRadius(S.zid, chapterState(S.zid).inv.lamp) <= 0;
    }
    function lampRunCancel(e) {
        if (!e.lampRun) return;
        e.lampRun = null;
        e.tx = 0; e.ty = 0;
        e.nextMove = 1200 + Math.random() * 1600;   /* 交还给原来那套踱步，与 followEnd 同一句收法 */
    }
    function lampHopTo(e, tx, ty) {
        if (e.tx || e.ty) return true;
        const cell = followStep(e, Math.floor(e.x / M.TILE), Math.floor(e.y / M.TILE), tx, ty);
        if (!cell) return false;
        e.tx = cell.x * M.TILE + M.TILE / 2;
        e.ty = cell.y * M.TILE + M.TILE / 2;
        return true;
    }
    function lampWalk(e, dt) {
        const vx = e.tx - e.x, vy = e.ty - e.y, len = Math.hypot(vx, vy);
        if (!len) { e.tx = 0; e.ty = 0; return; }
        const stepLen = LAMP_RUN_SPEED * dt;
        if (len <= stepLen) {
            recordFootprint(e.x, e.y, e.tx, e.ty);
            e.x = e.tx; e.y = e.ty; e.tx = 0; e.ty = 0;
        } else { e.x += (vx / len) * stepLen; e.y += (vy / len) * stepLen; }
    }
    /* 请哪一只：八格之内、不躲人、不在水里、没在跟人走、而且这一步真迈得出来 */
    function pickLampBeast() {
        const p = S.player;
        let best = null, bd = Infinity;
        S.ents.forEach((e) => {
            if (e.kind !== "beast" || e.flee || e.aquatic || e.following || e.lampRun) return;
            const d = Math.hypot(e.x - p.x, e.y - p.y) / M.TILE;
            if (d > LAMP_ASK_TILES || d >= bd) return;
            if (d > LAMP_SAY_TILES && !followStep(e,
                Math.floor(e.x / M.TILE), Math.floor(e.y / M.TILE),
                Math.floor(p.x / M.TILE), Math.floor(p.y / M.TILE))) return;
            bd = d; best = e;
        });
        return best;
    }
    function stepLampAsk(dt, ts) {
        if (!lampDarkIdle()) { S.lampIdleMs = 0; return; }
        for (let i = 0; i < S.ents.length; i++) if (S.ents[i].lampRun) return;   /* 已经有一只在路上：不叠第二出戏 */
        /* 冷却还没过就把计时清零：否则这一趟走回窝里的那一秒，八秒的账早在外头攒满了，
           「三十秒之内别再麻烦它」就成了三十秒的等待而不是三十秒的冷却 */
        if (ts < S.lampCoolUntil) { S.lampIdleMs = 0; return; }
        S.lampIdleMs += dt * 1000;
        if (S.lampIdleMs < LAMP_IDLE_MS) return;
        S.lampIdleMs = 0;
        const e = pickLampBeast();
        if (!e || !lampTarget()) { S.lampCoolUntil = ts + LAMP_COOL_MS; return; }
        e.lampRun = { phase: "in", homeX: e.x, homeY: e.y, t0: ts };
        addFx(e.x, e.y, "#fbbf24", 26, 460, 2, ts);
    }
    function sayLampWord(e, ts) {
        const run = e.lampRun;
        run.phase = "out"; run.t0 = ts;
        e.tx = 0; e.ty = 0;
        S.lampCoolUntil = ts + LAMP_COOL_MS;
        /* 走到跟前那一瞬灯正好被捡走、箱子正好被开掉：那就回窝，不编一句方位。
           灯还亮着就报灯（点灯那一槽），这一界灯捡完了才报箱子（指箱那一槽） */
        const lamp = nearestLamp(), chest = lamp ? null : nearestChest();
        const target = lamp || chest;
        if (!target) return;
        const tx = Math.floor(target.x / M.TILE), ty = Math.floor(target.y / M.TILE);
        const p = S.player, ptx = Math.floor(p.x / M.TILE), pty = Math.floor(p.y / M.TILE);
        const steps = Math.abs(tx - ptx) + Math.abs(ty - pty);
        if (!steps) return;     /* 东西就在脚下那一格，那还报什么方位 */
        const slot = lamp ? "ask" : "chest";
        const line = M.lampLine && M.lampLine(slot, { label: e.emoji + " " + e.label, dir: dirWord(tx - ptx, ty - pty), steps });
        if (!line) return;
        markBeastMet(e);
        if (root.GameLog) GameLog.push(line, "info", { toast: true });
        recordBeastHeard(e, lamp ? "lamp" : "chest", line);
        addFx(e.x, e.y, "#fbbf24", 34, 520, 2, ts);
    }
    function stepLampBeast(e, dt, ts) {
        const run = e.lampRun, p = S.player;
        if (!run) return;
        if (ts - run.t0 > LAMP_HOME_MS) { lampRunCancel(e); return; }
        if (run.phase === "out") {
            if (Math.hypot(e.x - run.homeX, e.y - run.homeY) / M.TILE <= 0.6) { lampRunCancel(e); return; }
            if (!lampHopTo(e, Math.floor(run.homeX / M.TILE), Math.floor(run.homeY / M.TILE))) { lampRunCancel(e); return; }
            lampWalk(e, dt);
            return;
        }
        const d = Math.hypot(e.x - p.x, e.y - p.y) / M.TILE;
        if (d > LAMP_ASK_TILES + 2) { lampRunCancel(e); return; }   /* 人跑远了：这句话不追出去喊 */
        if (d <= LAMP_SAY_TILES) { sayLampWord(e, ts); return; }
        if (!lampHopTo(e, Math.floor(p.x / M.TILE), Math.floor(p.y / M.TILE))) {
            /* 迈不到跟前就不说：隔着一道水报「灯在南边」，玩家只会当它在胡说 */
            lampRunCancel(e);
            S.lampCoolUntil = ts + LAMP_COOL_MS;
            return;
        }
        lampWalk(e, dt);
    }

    /* ---------- 👀 蹲看：站着不动三秒，它把脚下那一格的真话讲一句 ----------
       与 🎣 共用「人没动」这一把尺，所以不新增键、不新增动词、也不新增存档栏：scouted/watchMs 两个旗标
       活在本次建图的实体上，换界就重建。话皮在 mapdata（族那一层 BEAST_SCOUT_PROSE ＋ 逐枚点名那一层 BEAST_SCOUT_BY_KIND，两级读点 scoutLineFor），这一层只负责喂现读的真值：
       水片连通几格走 pondBeside（与撒鱼、与钓鱼同一口径），踩得的那几步走 beastSteps（就是它自己的走位规矩），
       收费四邻走 terrain.hazard，还剩几处渔位走 fishLeft，那一片养得活鱼的大水在几步之外走 bigPondFrom。喂不齐就整句作废，宁可少说。 */
    const WATCH_DIRS = [[1, 0, "东"], [-1, 0, "西"], [0, 1, "南"], [0, -1, "北"]];   /* 地图的下方就是南，与引路那句「往北（小地图上方）」同一套 */
    function fishHint(pond) {
        const st = chapterState(S.zid);
        const left = fishLeft(st);
        if (pond.size >= POND_MIN && pond.shore >= 1) {
            return left ? "岸上那枚 🎣 牌底下站三秒它就上钩，这一界还欠你 " + left + " 处。" : "这一界的渔位你已经钓满了。";
        }
        return "不到 " + POND_MIN + " 格，养不活一条鱼——这一片水只有水边那一族认。";
    }
    /* 脚边这一洼养不出鱼时，"养得活鱼的那一片"离几步：把每片合格水片（≥POND_MIN 且挨岸，与 🎣／撒鱼
       同一把尺）挨着的可走岸格全当种子，在可走格上做一趟多源 BFS，量的是脚程不是直线——
       玩家照着这一步走过去真能站三秒等鱼，这才是那句话的意思。
       一趟整图的工作量、只在蹲看那一句里算一次（每只一界一次），所以既不缓存也不落盘：
       ⚓ 渡口架开会把水格原地改成 PATH，任何按引用的记忆都会当场过期（与 waterBlobs 不缓存同一条理由）。
       落点归属按片记下自己的种子格，同距时取大的那一片：说的必须是"你走到那一格时脚边的那片水有几格" */
    function bigPondFrom(cx, cy) {
        const g = S.map.grid, w = M.MAP_W, h = M.MAP_H;
        const big = waterBlobs(S.map).filter((b) => b.cells.length >= POND_MIN && b.shore >= 1);
        if (!big.length) return null;
        const dist = new Int32Array(w * h).fill(-1);
        const q = [];
        const seeds = [];
        big.forEach((b) => {
            const own = [];
            b.cells.forEach((i) => {
                const x = i % w, y = (i - x) / w;
                [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                    const nx = x + dx, ny = y + dy;
                    if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
                    const j = ny * w + nx;
                    if (!M.WALKABLE[g[j]]) return;
                    if (dist[j] === -1) { dist[j] = 0; q.push(j); }
                    own.push(j);
                });
            });
            seeds.push({ cells: b.cells.length, shore: own });
        });
        for (let head = 0; head < q.length; head++) {
            const c = q[head], x = c % w, y = (c - x) / w, d = dist[c] + 1;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
                const j = ny * w + nx;
                if (dist[j] === -1 && M.WALKABLE[g[j]]) { dist[j] = d; q.push(j); }
            });
        }
        const steps = dist[cy * w + cx];
        /* 0 步＝它本来就站在那一片的岸边（那句"走 X 步"就成了骗人的一步）；-1＝走不到。两种都别挂这三个键 */
        if (!steps || steps < 0) return null;
        let x = cx, y = cy, dir = -1, cur = steps;
        while (cur > 0) {
            const step = WATCH_DIRS.findIndex((d) => {
                const nx = x + d[0], ny = y + d[1];
                return nx >= 0 && ny >= 0 && nx < w && ny < h && dist[ny * w + nx] === cur - 1;
            });
            if (step === -1) return null;
            if (dir === -1) dir = step;
            x += WATCH_DIRS[step][0]; y += WATCH_DIRS[step][1]; cur--;
        }
        const land = y * w + x;
        const hit = seeds.filter((sd) => sd.shore.indexOf(land) !== -1).sort((a, b) => b.cells - a.cells)[0];
        if (!hit) return null;
        return { steps, dir: WATCH_DIRS[dir][2], cells: hit.cells };
    }
    function scoutProse(e) {
        const fam = M.beastFam(e);
        const cx = Math.floor(e.x / M.TILE), cy = Math.floor(e.y / M.TILE);
        const v = { label: e.emoji + " " + e.label };
        if (fam === "land") {
            const free = beastSteps(e, cx, cy);
            const dirs = WATCH_DIRS.filter((d) => free.some((s) => s.x === cx + d[0] && s.y === cy + d[1])).map((d) => d[2]);
            v.dir = dirs.length ? "往" + dirs.join("、") + "那几步它踩得" : "四邻没有一处它踩得";
            v.haz = WATCH_DIRS.filter((d) => S.terrain && S.terrain.hazard.has(M.idx(cx + d[0], cy + d[1]))).length;
            v.next = dirs.length ? "它往哪儿落脚，你跟一步就不吃亏。" : "所以它蹲着不动——不是脾气，是没地方去。";
        } else {
            const pond = pondBeside(e.x, e.y);
            if (!pond.size) return null;   /* 脚边连不上一格水：那这一句就没得说，宁可闭嘴也不念一个 0 格 */
            v.size = pond.size;
            v.shore = pond.shore || 0;
            v.depth = pond.depth || 0;   /* 🌊 它脚下水深几格：从 depthPass 那本派生账现读，话皮里一个字数字都没写死 */
            v.fish = fishHint(pond);
            if (fam === "shore") {
                /* 它挑这一格就是为了那一步水：方向说不出口，就等于这一句白说——那就闭嘴，别退化成一句通用台词 */
                const wd = WATCH_DIRS.filter((d) => tileAt(S.map.grid, cx + d[0], cy + d[1]) === M.T.WATER).map((d) => d[2]);
                if (!wd.length) return null;
                v.dir = wd.join("、");
                /* 洼留不住鱼的那一档才多算这一步：脚边这一片养不出鱼，那"养得活的那一片"在几步之外、有几格。
                   与 fishHint 那句「不到 9 格」是同一件事的两半：那半句说的是脚边，这半句给的是去处。
                   本界一片都没有／走不到／近到一步都不用走，三个键就都不挂——物种那一行整句作废，回退 shore 那一行 */
                if (pond.size < POND_MIN || !pond.shore) {
                    const far = bigPondFrom(cx, cy);
                    if (far) { v.pdir = far.dir; v.psteps = far.steps; v.pcells = far.cells; }
                }
            }
        }
        return M.scoutLineFor(e.beast, fam, v);
    }
    function watchBeast(e, near, dt) {
        /* 蹲看只归**不躲人**的那几只：作者拍的那句话就是「站在一只不躲人的界兽旁边」。
           还有一条技术前提：会让开的那只下一步就换格子，它报的是"上一格的家底"——
           说到一半改口的信号比没有信号更坏（与 beastSteps 宁可原地跺脚也不踩进毒里同一条尺）。
           2026-10-21 引路那一族多一条窄门：它照旧会躲人，但站在惊散半径**之外**、蹲看半径之内时，
           人可以蹲下来看它——看得住才有后面「跟一段路」那一手。贴到会惊散它的距离照旧什么都不留。 */
        if (e.scouted || (e.flee && (!e.guide || near < BEAST_SPOOK)) || GAME.battleActive || S.player.moving || near > BEAST_WATCH_R) { e.watchMs = 0; return; }
        e.watchMs += dt * 1000;
        if (e.watchMs < BEAST_WATCH) return;
        e.scouted = true; e.watchMs = 0;
        /* 🐾 寻兽那一单的账就落在这一次蹲看：蹲着的必须是钉住的那一只（e.quarry），
           而且这一界的这一单还没交过——与挖罐子那一条同一句口径：一件东西，只结一次 */
        const qst = chapterState(S.zid);
        const errandHit = e.quarry && qst.keyQuest === 1 && qst.questKind === "beast" && !qst.errand;
        if (errandHit) {
            qst.errand = 1;
            if (root.saveGame) root.saveGame(true);
        }
        const line = scoutProse(e);
        if (line && root.GameLog) {
            GameLog.push(line, "info");
            recordBeastHeard(e, "scout", line);
        }
        /* 这一句排在它自己的话后面：日志是按先后堆的，先听见兽说什么，再听见这单为什么结了 */
        if (errandHit) {
            const label = (e.emoji || "") + " " + e.label;
            const told = M.BEAST_ERRAND && M.BEAST_ERRAND.found;
            if (told && root.GameLog) {
                GameLog.push("📜 " + String(told).replace("{label}", label) + " 回去复命，钥匙在村民手上",
                    "purple", { toast: true });
            }
            updateHud(true);
        }
        if (!line) {
            /* 话皮没喂齐不影响它跟：拿不到那句家底，与它愿不愿意走，是两笔账 */
            if (e.guide) beginFollow(e);
            return;
        }
        addFx(e.x, e.y, "#a3e635", 34, 520, 2, performance.now());
        inviteGamble(e);
        if (e.guide) beginFollow(e);
    }
    /* 🐾 主动搭话（2026-12-05，作者点名候选 3）：按 E 找最近一只肯接话的界兽，
       读的还是蹲看那一套话皮（scoutProse），只多一枚 greeted 运行时闩——每只每界一次，
       换界重建即散；不碰 told／scouted，免得把让开、引路与猜拳那三笔账吃掉。 */
    function greetBeast() {
        if (GAME.battleActive || !S.map || !S.player) return false;
        const p = S.player;
        let best = null, bd = Infinity;
        S.ents.forEach((e) => {
            if (e.kind !== "beast" || e.greeted || e.following || e.lampRun) return;
            const d = Math.hypot(e.x - p.x, e.y - p.y) / M.TILE;
            if (d > BEAST_GREET_R || d >= bd) return;
            /* 会躲人的不接话；引路那一族留一道窄门，和蹲看同一条尺：站在惊散圈外才轮得到它 */
            if (e.flee && (!e.guide || d < BEAST_SPOOK)) return;
            bd = d; best = e;
        });
        if (!best) {
            if (root.GameLog) GameLog.push("🐾 身边没有肯搭话的界兽——不躲人的那几只才接话。", "info");
            return false;
        }
        const line = scoutProse(best);
        if (!line) return false;
        best.greeted = true;
        if (root.GameLog) GameLog.push(line, "info");
        recordBeastHeard(best, "scout", line);
        addFx(best.x, best.y, "#a3e635", 34, 520, 2, performance.now());
        sfx("pick");
        return true;
    }
    /* ✊ 界兽那一手：报完家底紧接着邀一局，用的还是蹲看那个时机（一站定、每只一界一次），
       所以既不新开按键、也不新开时机——能走到这一步的本来就只有不躲人的那几只。
       弹窗只有一副（在 battle.js 那一节），它挂着就不叠第二问：这一手的这一句就此作废，不补问。
       彩头：2026-10-18 作者拍「界兽也能掉碎片」——赢家除那句真账外再落 1 个蓝碎片（见 answerBeastGamble）。
       不开战、身上没有一行战斗数值仍有效；「不掉东西、不进账」那两句被这一笔推翻（只针对赢家，输/平照旧空手）。
       2026-10-20 上桌条件换成两级名册（逐枚优先、族回退）：这一层不认识档位，只问 beastGamble 要那一行，
       所以水栖那三尾一挂上族行就自己开了口，这里一个字不必改。 */
    /* 彩头那一个数：名册那一行自己声明读本界地图上哪个字段（shoreSeats／grassSeats…），这一层不认识字段名。
       没算出来就整手不开口：报一个假的 0 处比不说更坏（原来那道闸门硬读 shoreSeats，第二枚一上榜就成了别人的账） */
    function beastPrize(e) {
        const f = M.gamblePrize ? M.gamblePrize(e.beast) : null;
        return f && S.map && typeof S.map[f] === "number" ? S.map[f] : null;
    }
    function inviteGamble(e) {
        if (!M.beastGamble || !M.beastGamble(e.beast) || !root.openGamble) return;
        const cells = beastPrize(e);
        if (cells === null) return;
        const label = e.emoji + " " + e.label;
        const ask = M.gambleLine(e.beast, "ask", { label });
        if (!ask) return;
        /* ✊ 第一手的签名（2026-10-23 作者拍「只锁第一手」）：这里只把名册那一式的键递进弹窗，
           那句「当场念给玩家听」的话由 battle.js 自己拼——盘、手势名、以及盘外值的闸都在它那一节里，
           这里再拼一遍就是两处两本账（少一处则帮助里那 72.8% 成了文案） */
        const tell = M.gambleTell ? M.gambleTell(e.beast) : null;
        recordBeastHeard(e, "gamble", ask);
        root.openGamble({
            kind: "beast", label, bestOf: 3, tell: tell || null,
            title: `${label} 拦下你：先来一手？`,
            ask,
            stake: "赌注：它不开战、身上没有一行战斗数值——三局两胜（平局不记分，最多五手），赢下整场的那一句是这一界的一本总账，外加一片碎晶（界兽身上唯一一笔进了账的掉落）。" +
                ((M.gambleStake && M.gambleStake(e.beast)) || "赢下整场的那一句是这一界的一本总账。"),
            onAnswer: (verdict, you, it, series) => answerBeastGamble(e, verdict, you, it, series)
        });
    }
    function answerBeastGamble(e, verdict, you, it, series) {
        const label = e.emoji + " " + e.label;
        const line = M.gambleLine(e.beast, verdict > 0 ? "win" : verdict < 0 ? "lose" : "draw",
            { label, cells: beastPrize(e) });
        if (!line) return;
        /* 整场的账写在同一句里：哪几局你拿下、打了几手，玩家按过每一手都看得见，收口这句不必再猜 */
        const tail = series && series.hands > 1
            ? `（三局两胜 ${series.you} : ${series.it}，共 ${series.hands} 手）` : "";
        /* ✊ 赢家那一句后面再挂一笔情报（2026-10-25）：本界脚下最近的一件还没到手的东西。
           念出去的与册子里存的是同一句——图鉴印的就是这一整句，不另拼一遍 */
        const intel = verdict > 0 ? gambleIntel() : null;
        const word = intel && M.gambleIntelLine ? M.gambleIntelLine(intel.slot, intel) : null;
        const said = line + tail + (word ? " " + word : "");
        if (root.GameLog) GameLog.push(said, "info");
        recordBeastHeard(e, "gamble", said);
        addFx(e.x, e.y, verdict > 0 ? "#22d3ee" : "#a3e635", 40, 560, 2, performance.now());
        /* 💎 2026-10-18 作者拍「界兽也能掉碎片」：赢家除那句真账外，再落 1 枚蓝档某张卡自己的碎片。
           一界一只一次（闸是 scouted，不新增限次）；不开战、身上没有一行战斗数值仍有效，
           从它身上进账的只有这一笔（另一样是图鉴那本界级收据，记脸不记坐标）。
           win 话皮里「一片碎晶落进你手里」是这一笔的嘴，账只走 grantRandomShard 这一个口 */
        if (verdict > 0 && root.grantRandomShard) {
            root.grantRandomShard("blue", 1);
            if (root.saveGame) root.saveGame(true);
        }
    }

    /* ---------- 🤝 扎堆守藏：搭话三秒 + 猜一手散随从 ----------
       时机与界兽的蹲看同一把尺（站着不动三秒、不新开按键也不新开时机），只对着领头那一开口：
       赌注是「随从散伙」，这一手押在当家身上——随从跟前没有拳可出。
       旗标全在实体上（packTalked 一界一次），一个都不进存档：箱笼的锁账走现算（syncPackLocks），
       散伙的成员走既有的 cleared 账，于是「散了的不会重铸」与战死同一条路。 */
    const packHabit = () => (S.zid === "dragon" ? "throne" : M.packTierOf(S.zid));
    const liveRing = (e) => S.ents.filter((x) => x.kind === "enemy" && x.pack === e.pack).length;
    function watchPack(e, near, dt) {
        if (e.packTalked || GAME.battleActive || S.player.moving || near > BEAST_WATCH_R) { e.packWatchMs = 0; return; }
        e.packWatchMs = (Number(e.packWatchMs) || 0) + dt * 1000;
        if (e.packWatchMs < BEAST_WATCH) return;
        e.packTalked = true; e.packWatchMs = 0;
        const line = M.packLine(packHabit(), "talk", { label: e.label, ring: liveRing(e) });
        if (line && root.GameLog) GameLog.push(line, "info");
        addFx(e.x, e.y, "#a3e635", 34, 520, 2, performance.now());
        invitePackGamble(e);
    }
    function invitePackGamble(e) {
        if (!M.packLine || !root.openGamble) return;
        /* 领头身边已经没有家眷可唤散（都被打光了）：开一局赢面为空的拳，不如不开 */
        if (liveRing(e) - 1 <= 0) return;
        const label = e.emoji + " " + e.label;
        const habit = packHabit();
        const ask = M.packLine(habit, "ask", { label, ring: liveRing(e), follow: liveRing(e) - 1 });
        if (!ask) return;
        root.openGamble({
            kind: "pack", label,
            title: `${label} 护着箱笼拦上来：先来一手？`,
            ask,
            stake: "赌注：赢了随从散伙——不算击杀、不掉东西、不进账；领头那位还守着箱笼，「全灭才开」的账照旧。",
            onAnswer: (verdict) => answerPackGamble(e, verdict)
        });
    }
    function answerPackGamble(e, verdict) {
        const habit = packHabit();
        const label = e.emoji + " " + e.label;
        if (verdict > 0) {
            const st = chapterState(S.zid);
            const mates = S.ents.filter((x) => x.kind === "enemy" && x.pack === e.pack && x !== e);
            /* 散伙≠击杀：kills 不加、rollDrop 不掷、分档额度不占——cleared 那一行只写「这一位回家去了」，
               而 build 正是拿 cleared 过滤成员，所以散掉的这一圈换界、读档都不会重铸 */
            mates.forEach((m) => {
                if (st.cleared.indexOf(m.id) === -1) st.cleared.push(m.id);
                const i = S.ents.indexOf(m);
                if (i >= 0) S.ents.splice(i, 1);
            });
            const win = M.packLine(habit, "win", { label, ring: 1, follow: mates.length });
            if (win && root.GameLog) GameLog.push(win, "success", { toast: true });
            addFx(e.x, e.y, "#22d3ee", 60, 620, 3, performance.now());
            syncPackLocks(S.ents, false);
            if (root.saveGame) root.saveGame(true);
        } else {
            const line = M.packLine(habit, verdict < 0 ? "lose" : "draw", { label, ring: liveRing(e), follow: 0 });
            if (line && root.GameLog) GameLog.push(line, "info");
            addFx(e.x, e.y, "#a3e635", 40, 560, 2, performance.now());
        }
    }
    /* 只点名领头：一界一群搭一次话，随从跟前没有拳可出（见 invitePackGamble 的赌注那一句） */
    function watchPacks(dt) {
        if (!S.map) return;
        const p = S.player;
        S.ents.forEach((e) => {
            if (e.kind !== "enemy" || !e.packLead || e.packTalked) return;
            watchPack(e, Math.hypot(e.x - p.x, e.y - p.y) / M.TILE, dt);
        });
    }
    /* ---------- 🌺 同框小生态：站到两只中间演一段，只演，不改走位 ----------
       2026-10-21 起这一手要玩家动手：判定尺量的是**人站的那一格**（两只各在蹲看那一圈内、且人在那条连线附近），
       不再是「两枚脸自己凑近了、玩家路过就看见」。
       谁往哪儿走还是 beastSteps 说了算（水边那族不肯离开水边是它自己的规矩，不是这段演出的道具）。
       两级话皮：先按**排好序的两个物种键**点名（BEAST_ECO_BY_PAIR），查不到再回退**排好序的两个族名**
       （BEAST_ECO_PROSE 那三行）。族对里 land+land 从来就没有那一行，所以原先「同族就跳过」那道闸门
       等于替小表挡掉了它唯一补得到的那一批（子鼠的蝎与猫、卯兔的獐与翠羽、寅虎的鹰与蟾……）：
       2026-10-07 起改成"谁凑近都问一遍两张表"，两张都问不到就照旧一句不出——不是每对草兽都得演。
       查过的对子记在 ecoDone 里（每对一界一次），所以这一趟不会逐帧重问。 */
    function ecoScene() {
        if (GAME.battleActive || !S.map.ecoDone) return;
        const bs = [];
        S.ents.forEach((e) => { if (e.kind === "beast") bs.push(e); });
        const p = S.player;
        const face = (e) => e.emoji + " " + e.label;
        for (let i = 0; i < bs.length; i++) {
            for (let j = i + 1; j < bs.length; j++) {
                const a = bs[i], b = bs[j], fa = M.beastFam(a), fb = M.beastFam(b);
                const key = a.id < b.id ? a.id + "|" + b.id : b.id + "|" + a.id;
                if (S.map.ecoDone[key]) continue;
                /* 🌺 判定尺在玩家身上，不在两只身上：各在蹲看那一圈里，且人落在那条连线附近（容差见上面） */
                const da = Math.hypot(a.x - p.x, a.y - p.y) / M.TILE;
                if (da > BEAST_WATCH_R) continue;
                const db = Math.hypot(b.x - p.x, b.y - p.y) / M.TILE;
                if (db > BEAST_WATCH_R) continue;
                if (da + db > Math.hypot(a.x - b.x, a.y - b.y) / M.TILE + BEAST_ECO_SLACK) continue;
                S.map.ecoDone[key] = 1;
                const sk = [a.beast, b.beast].sort();
                const sp = sk[0] === a.beast ? [a, b] : [b, a];
                let got = M.ecoPairLine ? M.ecoPairLine(sk[0], sk[1], { a: face(sp[0]), b: face(sp[1]) }) : null;
                if (!got && fa !== fb) {
                    const pair = fa < fb ? [a, b] : [b, a];
                    got = M.ecoLine(fa, fb, { a: face(pair[0]), b: face(pair[1]) });
                }
                if (!got) continue;
                if (root.GameLog) GameLog.push(got.line, "info");
                addFx((a.x + b.x) / 2, (a.y + b.y) / 2, got.fx, 44, 620, 2, performance.now());
            }
        }
    }

    /* 🐾 这一界这一张脸开了口＝你亲眼见着了（并入 metBeasts 那本收据，与 laidBeasts 那本分母对着看）。
       三档脾气（引路的／让开的／原地鼓泡的）都算见着——「见着」量的就是你挨到它、它答了话，
       跟蹲不蹲那三秒无关；只认蹲过的话，图鉴那句「还差几张」就只能靠死站着不动的那几张凑齐了。
       抽成一句是因为 🌫 雾里替你点灯那一手也算它开了口：两处各写一遍，分母就会漏掉那一只 */
    function markBeastMet(e) {
        const metBook = chapterState(S.zid).metBeasts;
        if (metBook.indexOf(e.beast) === -1) {
            metBook.push(e.beast);
            if (root.saveGame) root.saveGame(true);
        }
    }
    /* 🐾 它说过的话（2026-10-24）：把玩家真听过的那一句原文收进这一界的册子（物种键 → 六槽之一）。
       存的是已经填好占位符的那一句，不是话皮——图鉴侧不许再拼第二遍，两处两套填法迟早对不上。
       同一槽后来那句覆盖前一句（猜拳的邀局与结算共用 gamble 那一格，留下的是最后听到的那一句）；
       界内账，出了这一界不跟着走，与那本 metBeasts 收据同一个口径 */
    function recordBeastHeard(e, slot, text) {
        if (!e || !M.BEAST_KINDS[e.beast] || !text) return;
        const line = String(text).trim().slice(0, M.BEAST_HEARD_MAX);
        if (!line) return;
        const book = chapterState(S.zid).heardBeasts;
        const rec = book[e.beast] || (book[e.beast] = {});
        if (rec[slot] === line) return;
        rec[slot] = line;
        if (root.saveGame) root.saveGame(true);
    }
    /* 💢 这一界烧过灰，就在它那句话尾巴上补一笔火账。数不在这里算：读 chapterState 那本 burned 册子；
       一格都没烧过就整条尾巴不挂。水栖那一档（ashLine 查不到行）照旧沉默——水底下没有草可烧。
       引路那三只走的是上面那条 return：它们那句话自带闸口方位，再挂一句就成了两件事抢同一个重点 */
    function ashTail(e) {
        if (!M.ashLine) return "";
        const cells = chapterState(S.zid).burned.length;
        if (!cells) return "";
        const line = M.ashLine(M.beastFam(e), { cells });
        return line ? " " + line : "";
    }
    /* 每只一界只开口一次：它们是环境音，不是弹幕。
       行首用它自己的脸（🐾 是戌狗那枚风物的字，借来做前缀会让那条委托账读串行） */
    function speakBeast(e) {
        if (e.told || !root.GameLog) return;
        e.told = true;
        markBeastMet(e);
        /* 引路那句由物种自己那一档的外皮给（岩獾不许说浅滩，赤狐不许说山坳）。
           对不上外皮就退回普通惊散那句——宁可少说一句方位，也不说一句属于别档材质的话 */
        const guideSay = e.guide && S.map.river && root.GameMapData.BARRIER_PROSE[e.band];
        if (guideSay) {
            const side = S.map.river.fordSide === "up" ? "往北（小地图上方）" : "往南（小地图下方）";
            const said = e.emoji + " " + e.label + guideSay.guide.replace("{side}", side);
            GameLog.push(said, "info");
            recordBeastHeard(e, "guide", said);
            return;
        }
        if (e.flee) {
            /* 逐枚点名那一层（BEAST_SPOOK_BY_KIND）只在"这一句多得出一个引擎现读的数"时开口：
               🦉 那句带的正是它自己那本户口账上的数——owlHere 判的就是这个数（取整后），
               所以规则说这一界暗到该有枭、嘴里报的是同一个暗度。数拿不到就回退通用那半句 */
            const tail = M.spookLine ? M.spookLine(e.beast, { cells: (M.darkPerLamp && M.darkPerLamp(S.zid)) || null }) : null;
            const said = e.emoji + " 一只" + e.label + "从草地上让开了——" + (tail || "它一直站的那一格不收费") + ashTail(e);
            GameLog.push(said, "info");
            recordBeastHeard(e, "spook", said);
            return;
        }
        GameLog.push(e.emoji + " " + e.label + "在原地鼓了鼓泡，没打算挪窝" + ashTail(e), "info");
    }

    /* ---------- 🕳️ 镇洞妖：石封之后不是空手可取的宝，而是守在洞口的这一战 ----------
       它借本界队长档（缺号退妖档）的躯壳开战，却不占分档额度、不吃本章等级池、不被碾压秒杀代劳：
       钥匙买的是这一场，不是一段开箱动画 */
    function guardDefId(zid) {
        const cap = zid + "_captain", dem = zid + "_demon";
        return enemyDef(cap) ? cap : (enemyDef(dem) ? dem : null);
    }
    /* 站位优先挑离玩家最近的临洞格：石封一碎就该照面，别让守门妖背对着玩家站在另一头。
       grid 由调用方给——建图途中 S.map 还指着上一界的旧图 */
    function guardCell(door, grid) {
        if (!grid) return null;
        const gx = Math.floor(door.x / M.TILE), gy = Math.floor(door.y / M.TILE);
        const px = Math.floor(S.player.x / M.TILE), py = Math.floor(S.player.y / M.TILE);
        const cands = [[gx, gy], [gx + 1, gy], [gx - 1, gy], [gx, gy + 1], [gx, gy - 1]]
            .filter((c) => M.canWalk(grid, c[0], c[1]));
        if (!cands.length) return null;
        cands.sort((a, b) => (Math.abs(a[0] - px) + Math.abs(a[1] - py)) - (Math.abs(b[0] - px) + Math.abs(b[1] - py)));
        return { x: cands[0][0], y: cands[0][1] };
    }
    function makeGuard(door, zid, grid) {
        const eid = guardDefId(zid);
        const def = eid && enemyDef(eid);
        const cell = def && guardCell(door, grid || (S.map && S.map.grid));
        if (!def || !cell) return null;
        return {
            id: "dg_" + door.id, kind: "enemy", tier: String(eid).split("_")[1], enemyId: eid,
            reward: door.reward, locked: false, unique: false, roam: false,
            doorGuard: true, doorId: door.id, revenge: false,
            x: cell.x * M.TILE + M.TILE / 2, y: cell.y * M.TILE + M.TILE / 2,
            tx: 0, ty: 0, nextMove: 0, phase: (cell.x * 7 + cell.y * 13) % 6.28,
            wander: false, emoji: "🕳️" + (def.emoji || "👾"), label: "镇洞妖 · " + def.name
        };
    }

    /* 结清一洞珍藏：脱掉守门账、撤掉破开的门脸、按卡面发补给，再弹妖洞保底的紫橙三选一。
       实体数组可由调用方指定——建图途中 S.ents 还是上一张图的那一份 */
    function claimDoor(source, doorId, label, ents, zid) {
        const st = chapterState(zid || S.zid);
        const list = ents || S.ents;
        const gi = st.doorGuard.indexOf(doorId);
        if (gi >= 0) st.doorGuard.splice(gi, 1);
        if (st.opened.indexOf(doorId) === -1) st.opened.push(doorId);
        const di = list.findIndex((e) => e.id === doorId);
        const door = di >= 0 ? list[di] : null;
        if (di >= 0) list.splice(di, 1);
        if (door) addCaveMouth(door, list);
        const parts = root.applyItemReward ? root.applyItemReward((source && source.reward) || {}) : [];
        if (root.GameLog) GameLog.push(label + (parts.length ? parts.join("，") : "你获得了宝库珍藏"), "purple");
        /* 妖洞保底：紫橙档三选一（沿用战斗奖励弹窗，设置里关掉三选一则跳过） */
        if (root.GameHooks && root.GameHooks.offerCardReward) root.GameHooks.offerCardReward(function () { if (root.saveGame) root.saveGame(true); }, { good: true, tag: "🕳️" });
    }

    function caveMouthId(doorId) { return "c1_mouth_" + doorId; }
    function isDoorId(zid, id) {
        return String(id).indexOf("c1_") !== 0
            && (S.map.entities || []).some((e) => e.kind === "door" && e.id === id);
    }
    function addCaveMouth(door, ents) {
        if (!door || !Number.isFinite(door.x) || !Number.isFinite(door.y)) return;
        const id = caveMouthId(door.id);
        if (ents.some((e) => e.id === id)) return;
        ents.push({
            id, kind: "caveMouth", x: door.x, y: door.y,
            doorId: door.id, hush: true,
            emoji: "🕳️", label: "进入" + ((root.CaveLore && root.CaveLore.of && root.CaveLore.of(door.zid || S.zid) || {}).name || "妖洞")
        });
    }
    function syncCaveMouths(st, ents, zid, map) {
        (st.opened || []).forEach((doorId) => {
            if (String(doorId).indexOf("c1_") === 0) return;
            const door = map.entities.find((e) => e.id === doorId && e.kind === "door");
            if (door) addCaveMouth({ id: door.id, x: door.x * M.TILE + M.TILE / 2, y: door.y * M.TILE + M.TILE / 2, zid }, ents);
        });
    }

    /* 每次建图与刷实体都补一遍：破封未胜的门，守门妖必须站在原地——战败、读档、重进本界都赖不掉这一仗 */
    function syncDoorGuards(st, ents, zid, grid) {
        (st.doorGuard || []).forEach((doorId) => {
            if (st.opened.indexOf(doorId) !== -1) return;
            const door = ents.find((e) => e.id === doorId && e.kind === "door");
            if (!door) return;
            door.broken = true;
            if (ents.some((e) => e.id === "dg_" + doorId)) return;
            const guard = makeGuard(door, zid, grid);
            if (guard) ents.push(guard);
            else claimDoor(door, doorId, "🕳️ 洞口的妖气不知何时散了——亮闪闪的珍藏露了出来：", ents, zid);
        });
    }

    /* 🤝 箱笼锁不锁＝圈里还有没有活口，每次建图与刷实体现算一遍。
       不加任何新存档字段：成员战死走 cleared、猜拳散伙也写 cleared（见 answerPackGamble），
       而 build 按 cleared 过滤——死掉的成员永不重铸，于是「圈里无活口 ⇒ 箱笼可开」与账本天然同真。
       announce 只在 locked 由真翻假的瞬间响一次：刷新循环里反复调用不会同一句话念三遍 */
    function syncPackLocks(ents, announce) {
        ents.forEach((c) => {
            if (c.kind !== "cache") return;
            const was = c.locked;
            c.locked = ents.some((e) => e.kind === "enemy" && e.pack === c.pack);
            if (announce && was === true && !c.locked) {
                if (root.GameLog) GameLog.push("🤝 这一圈同族清完了——守藏的箱笼露了出来。", "success", { toast: true });
                addFx(c.x, c.y, "#fbbf24", 60, 620, 4);
                sfx("unlock");
            }
        });
    }

    /* ---------- 野怪补员：地形里刷出来的怪杀完就没了，靠 trickle 补刷维持练级链路 ---------- */
    const MIN_WILD = 3;                                        /* 少于这个数才补，补到为止 */
    const MAX_ROAM = 6;                                        /* 同一章累计补刷上限，防止越刷越密 */
    const ROAM_TIERS = ["normal", "normal", "normal", "demon", "demon", "captain"];
    /* 分档终身额度（章内计数，地形固定怪同样占额）：这一档在这一界一共就这些只，猎满即从此不补。
       有了它才谈得上把等级上界拆掉——限流这件事由额度说话，不必再把玩家自己站的这张图封死。
       ⚠️ 2026-10-02 与地形户口同批抬（四档 BUDGETS 各涨三到六成）：地形怪也占额，
          只加图上的不抬额度，等于把补刷那一环提前封盘——练级链路反而更短。
       ⚠️ 2026-10-04 起这张表按**图幅档位**给（与 mapdata 的 `MOB_SCALE` 同一族尺）：
          图上的野怪已经按幅面档位放开了，额度若仍是一刀平，终章那 38 只会把 49 的额度当场占掉
          78%（队长档 100%——补刷还没开始就猎尽了）。**SMALL／DEFAULT 那一档一个字没动**：
          那六界（子鼠与五张常规界）本来就挤，抬额度只等于把练级链路拉长到没人走的长度。 */
    const ROAM_QUOTA = {
        SMALL: { normal: 28, demon: 14, captain: 7 },
        DEFAULT: { normal: 28, demon: 14, captain: 7 },
        WIDE: { normal: 32, demon: 16, captain: 8 },
        GATE: { normal: 36, demon: 18, captain: 9 },
        /* 终章这一档跟着 2026-10-05 图幅再放大那一手同批抬（4644→5130 格、野怪系数 2.4→2.65）：
           图上队长从 7 只变成 8 只，12 的额度就被吃到 67%——越过 65% 那条线＝「猎尽」在玩家
           还没开始练之前就响。normal／demon 两档当时还剩 46%／54%，只有队长档贴边。 */
        COLOSS: { normal: 46, demon: 24, captain: 13 }
    };
    const QUOTA_LABEL = { normal: "普通小妖", demon: "妖", captain: "队长" };
    /* 额度真源只有一个读点：问 zid 拿这一界那一档的表。别在别处再乘一遍系数
       🎲 2026-10-21（D-1）：图上那三档会按本局种子各摇 ±1，额度必须跟着摇上去的那一半走——
          §1.27 那条事故说的就是「只加图上的、不抬额度＝补刷那一环提前封盘」，摇动是同一件事的小一号版本。
          只加不减（`Math.max(0, …)`）：摇成 −1 时额度留在表上，玩家看到的是同一界的上限，
          只是那一站少了一只；而 0＝不摇 那一档（老档与护栏）这里加的是 0，一个字没动。 */
    const roamQuota = (zid) => {
        const tab = ROAM_QUOTA[(M.CHAPTER_SIZE || {})[zid] || "DEFAULT"] || ROAM_QUOTA.DEFAULT;
        const out = {}, jig = M.budgetFor(zid), base = M.budgetBase(zid);
        Object.keys(tab).forEach((t) => { out[t] = tab[t] + Math.max(0, (Number(jig[t]) || 0) - (Number(base[t]) || 0)); });
        return out;
    };
    /* pending = 仍站在图上的同档地形怪：它们也占额，否则「这一界就 28 只」会变成 28+3 只 */
    function quotaLeft(st, tier, pending, zid) {
        const cap = roamQuota(zid)[tier];
        if (!cap) return 0;
        return cap - ((Number(st.tierKills && st.tierKills[tier]) || 0) + (Number(pending) || 0));
    }

    /* 击杀记账：只认配额内的三档，领袖与王不吃配额（他们是主线，不是练级点）；
       镇洞妖也不吃——它借队长档的躯壳守门，占的是那把钥匙的账，不是这一界的户口 */
    function bumpTierQuota(st, dead, pending, zid) {
        if (dead && dead.doorGuard) return;
        const tier = dead && dead.tier;
        const quota = roamQuota(zid);
        if (!tier || !Object.prototype.hasOwnProperty.call(quota, tier)) return;
        st.tierKills[tier] = (Number(st.tierKills[tier]) || 0) + 1;
        if (quotaLeft(st, tier, pending, zid) <= 0 && root.GameLog) {
            GameLog.push(`🏹 这一界的${QUOTA_LABEL[tier]}已被猎尽（${quota[tier]} 只）——再不来了。`, "info", { toast: true });
        }
    }

    function makeRoam(r, def) {
        /* 📣 被嗓子喊来的那几只把旗标写在点位记录上（st.roam 里唯一多出来的一个键），
           于是重进本界、读档、以及头顶那张脸都还是「援兵」——不靠实体身上的临时内存标记 */
        const back = !!r.back;
        return {
            id: r.id, kind: "enemy", tier: r.tier, enemyId: r.enemyId, reward: null,
            locked: false, unique: false, roam: true, back,
            revenge: carriesRevenge(r.enemyId, false),
            x: r.x * M.TILE + M.TILE / 2, y: r.y * M.TILE + M.TILE / 2,
            tx: 0, ty: 0, nextMove: 600 + Math.random() * 900,
            phase: (r.x * 7 + r.y * 13) % 6.28,
            wander: r.tier === "normal" || r.tier === "demon",
            /* 认脸口径与复仇体／镇洞妖同一族：emoji 打头、label 加前缀，玩家隔着雾也分得出哪几只要真打 */
            emoji: (back ? "📣" : "") + (def.emoji || "👾"), label: (back ? "援兵·" : "") + def.name
        };
    }

    /* 补刷点位要可走、离出生点和你脚下都够远、且不贴任何其他实体 */
    function findRoamCell(map, ents) {
        const px = Math.floor(S.player.x / M.TILE), py = Math.floor(S.player.y / M.TILE);
        for (let tries = 0; tries < 300; tries++) {
            const x = Math.floor(Math.random() * M.MAP_W), y = Math.floor(Math.random() * M.MAP_H);
            if (!M.canWalk(map.grid, x, y)) continue;
            if (Math.abs(x - map.spawn.x) + Math.abs(y - map.spawn.y) < 5) continue;
            if (Math.abs(x - px) + Math.abs(y - py) < 5) continue;
            if (ents.some((e) => Math.abs(Math.floor(e.x / M.TILE) - x) + Math.abs(Math.floor(e.y / M.TILE) - y) < 3)) continue;
            return { x, y };
        }
        return null;
    }

    /* 这只怪身上是否压着复仇者：逃跑过的敌人会进复仇队列，下次碰到同种敌人时找回来 */
    function carriesRevenge(enemyId, unique) {
        return !unique && (GAME.revengeQueue || []).indexOf(enemyId) !== -1;
    }
    /* ---------- 💢📨 游荡复仇体反过来递一张帖（2026-11-07） ----------
       只有 build 里 rev_<rid> 那一型问这一句：同种点位上挂着 💢 的杂兵/妖/队长照旧踩上即战，
       一个字没改——「撞上被标记的那只才带走复仇者」是既有契约，把它换成弹窗就是偷改老玩法。
       弹窗借 ✂️ 那一副现成的架子（modal-carve 与 respondCarve 收口），不另造第三种画法；
       三条口径也照抄它：走近问一句、摇头当场噤声、走开一步再回来才问下一轮。
       revengeHush 与 pendingLetter 都是纯运行态，一个字不进存档。
       「不接」只挂那一枚 hush：复仇队列一字不动——挪一下就会被「没点名就吃队首」那一手顺走，
       玩家读到的是「它自己没了」的 bug；宿主也不消失、不挪位。
       「接」走既有 triggerBattle：revengeId 点名与 revengeOnly 照原样，猜拳那道闸门本来就把
       复仇体挡在桌外，接完之后该走哪条链一个字没变。 */
    function askRevengeLetter(e, ts) {
        if (!e.revengeHost) return false;                     /* 同种点位那一型：不问，照旧由调用处直接开仗 */
        if (S.pendingLetter || S.pendingCarve) return true;   /* 已有一问挂着：不许两问叠一屏，也不许顺手把仗开了 */
        const ask = root.GameUI && root.GameUI.askCarve;
        if (!ask) return false;                               /* 页面没挂弹窗架子：照旧直接开仗，不许变成按了没反应 */
        S.pendingLetter = e;
        if (!ask({
            title: "💢 它递来一张 📨",
            body: `「上回那一仗，你没打完。」${e.label || "复仇体"}把一张 📨 举到你面前——接了就在这儿打，不接它退回原处接着等。`,
            cost: "🙅 先不用＝这一架先不打：它还站在这儿，等你走开一步再回来才问下一轮；期间你手里的 📨 请战帖一封也不动。",
            yes: "📨 接"
        })) S.pendingLetter = null;                           /* 弹不动＝不作答：账不落，pending 当场收回（与砍砸同口径） */
        return true;
    }
    function respondRevengeLetter(e, accept) {
        /* 弹窗挂着的这段时间里什么都可能发生：种子被别的遭遇顺走、宿主当场散了——这一手作废，一字不落 */
        if (S.ents.indexOf(e) === -1) return;
        if (!accept) {
            e.revengeHush = true;
            S.lockUntil = (S.lastTs || 0) + 600;
            if (root.GameLog) GameLog.push("💢 它把 📨 收了回去，站在原地接着等——你走开一步再回来，它才再问一次。", "info");
            return;
        }
        triggerBattle(e, S.lastTs || 0);
    }

    /* 补刷选档看剩余额度：ROAM_TIERS 那 6 格是死的 3:2:1 分布，不看击杀数，队长那 5 只的名额会被 1/6 概率磨到天荒地老。
       仍在图上的同档敌人一并算占用（地形怪与已补出来的都算），于是「这一界这一档共 N 只」对玩家是准数 */
    function pickRoamTier(st, map, ents) {
        const open = ROAM_TIERS.filter((tier) => {
            if (!enemyDef(map.zid + "_" + tier)) return false;
            const onField = ents.filter((e) => e.kind === "enemy" && !e.unique && !e.doorGuard && e.tier === tier).length;
            return quotaLeft(st, tier, onField, map.zid) > 0;
        });
        if (!open.length) return null;
        return open[Math.floor(Math.random() * open.length)];
    }

    /* 补员户口只有这一个编号口径：图上的实体与账上的 roam 都算占号，谁也不能重号
       （📣 救兵那一手与 trickle 补刷共用它，见 callBackup） */
    function nextRoamId(st, ents) {
        const taken = {};
        (ents || []).forEach((e) => { taken[e.id] = 1; });
        ((st && st.roam) || []).forEach((r) => { taken[r.id] = 1; });
        let i = 0;
        while (taken["r" + i]) i++;
        return "r" + i;
    }

    function topUpRoam(st, map, ents) {
        for (let guard = 0; guard < MAX_ROAM; guard++) {
            const wild = ents.filter((e) => e.kind === "enemy" && !e.unique && !e.doorGuard).length;
            if (wild >= MIN_WILD || st.roam.length >= MAX_ROAM) return;
            const tier = pickRoamTier(st, map, ents);
            if (!tier) return;                                   /* 三档都猎尽了：这张图从此只剩领袖与王 */
            const def = enemyDef(map.zid + "_" + tier);
            const cell = findRoamCell(map, ents);
            if (!def || !cell) continue;
            const rec = { id: nextRoamId(st, ents), tier, enemyId: map.zid + "_" + tier, x: cell.x, y: cell.y };
            st.roam.push(rec);
            ents.push(makeRoam(rec, def));
        }
    }

    function currentMapZid() {
        const order = C.CHAPTER_ORDER;
        const idx = root.currentChapterIndex ? root.currentChapterIndex() : 1;
        return order[Math.min(Math.max(idx, 1), order.length) - 1];
    }

    /* 过所王是哪一位：上一界欠下的账，且人还没死。本界的王由地形自己摆，不走这条路 */
    function exileKingId(zid) {
        const wk = GAME.wanderingKing;
        if (typeof wk !== "string" || !/_king$/.test(wk)) return null;
        if (String(wk).split("_")[0] === zid) return null;
        if ((GAME.deadUniques || []).indexOf(wk) !== -1) return null;
        return wk;
    }

    /* ---------- 地图构建 ---------- */
    function build(zid) {
        const st = chapterState(zid);
        /* 🎲 把本局那颗种子交给数据层（全库只有这一处调用）：在这里同步，而不是开局同步一次，
           是因为读档（含调试区那枚「重读当前槽」）会把 GAME.runSalt 换成存档里那一颗，
           而地图是读档之后才建的——早一步同步就会拿新账配旧盐。老档没这个键时是 0＝不摇。
           变体号只由护栏用例拧（见上面 setVariant）：玩家走到的永远是第 0 片 */
        /* 🧭 罗盘在不在手上也走同一处同步：拿到之后生成器整段跳过罗盘匠，
           同一张图逐格退回「没有他」的样子（旧档没这个键＝没拿，见 save.js 的读回）。
           排在送盐之前：护栏钉的是「送盐紧贴 M.generate」，别把这两件拆开 */
        if (M.setCompassOwned) M.setCompassOwned(!!GAME.compass);
        M.setRunSalt(GAME.runSalt);
        const map = M.generate(zid, variant);
        if (!map) return null;
        map.zid = zid;
        map.variant = variant;
        /* 🚣 这一片标了几根修筏的湿柴：锯倒几根算几根，破不破筏全读这个现成数——
           一片都没标时筏子照旧（修筏人的门不开，不许立一位永远交不了差的 NPC） */
        map.boatTotal = map.entities.filter((e) => e.kind === "carve" && e.material === "raftwood").length;
        /* ---------- 🌊 渡口的状态在这里落地 ----------
           生成器交出来的图**永远是闭合态**（那道门是水）：连通校验、存档、指纹都以闭合态为准，
           于是「浅滩这条去路走得通」这件事不会因为谁架了船而变得不可复现。
           架开只往这张临时图上补一笔 PATH，读档重进本界时照着 st.gateOpen 再补一次。
           它排在 buildLayer 之前是有意的：地段护栏量的是「玩家此刻真正走的那张图」的最短路。 */
        const gateOpen = !!(map.river && st.gateOpen);
        if (gateOpen) map.river.gate.forEach((i) => { map.grid[i] = M.T.PATH; });

        const kingOpen = root.isKingUnlocked ? root.isKingUnlocked(zid) : true;
        const ents = [];
        map.entities.forEach((e) => {
            let def = null;
            if (e.kind === "enemy") {
                def = enemyDef(e.enemyId);
                if (!def) return;                                    /* 辰龙章没有公主：数据缺号直接跳过 */
                if (def.unique && GAME.deadUniques.includes(def.id)) return;
                if (def.unique && st.c1.leaderId === def.id) return;
                if (st.cleared.indexOf(e.id) !== -1) return;
            } else if (st.opened.indexOf(e.id) !== -1 || (e.kind === "trap" && st.cleared.indexOf(e.id) !== -1)) {
                /* 已锯倒／已砸开的口子：实体不再上账（opened 天然过滤），但那一格必须补回通路——
                   与 gateOpen 那一笔写回同一口径，否则「砍开永久通路」会变成「砍开它就消失」 */
                if (e.kind === "carve") map.grid[M.idx(e.x, e.y)] = M.T.PATH;
                return;
            }
            const view = entView(e, def, zid);
            const cx = e.x * M.TILE + M.TILE / 2, cy = e.y * M.TILE + M.TILE / 2;
            ents.push({
                id: e.id, kind: e.kind, tier: e.tier, enemyId: e.enemyId, reward: e.reward, item: e.item,
                /* ✂️ 砍砸格的材质与实量步数：弹窗那句"绕过去得 N 步"读的是生成器量出来的真数 */
                material: e.material, detour: e.detour,
                /* 🕸️ 诱饵的界号：踩响时按它现读那句本界的话（名字与脸已经由 entView 抄好了） */
                trap: e.trap,
                /* 🧭 罗盘匠的身份牌：npctalk 的 open() 凭这一栏改口，没有它就是一户普通村民 */
                giver: e.giver,
                locked: e.kind === "enemy" && e.tier === "king" && !kingOpen,
                unique: !!e.unique,
                pocket: !!e.pocket,
                /* 🤝 圈号与领头位：锁与搭话都按这两栏现算，不落存档（成员走既有的 cleared 账） */
                pack: e.pack, packLead: !!e.packLead,
                revenge: e.kind === "enemy" && carriesRevenge(e.enemyId, !!e.unique),
                x: cx, y: cy, tx: 0, ty: 0, nextMove: 600 + Math.random() * 900,
                phase: (e.x * 7 + e.y * 13) % 6.28,
                /* 守圈的不溜达：它们的全部语义就是"站在箱笼四面"， wandering 一圈等于把阵型走散 */
                wander: e.kind === "enemy" && (e.tier === "normal" || e.tier === "demon") && !e.pack,
                emoji: view.emoji, label: view.label
            });
        });

        /* 已架开的渡口只是个地标：桥面就在脚下，再让它占着触发圈就等于把过路挡在门口 */
        const gateEnt = ents.find((e) => e.kind === "gate");
        if (gateEnt) gateEnt.open = gateOpen;

        /* 战斗掉落出来的补给格与补刷出来的野怪：不属于地形生成结果，靠存档复原 */
        (st.bonus || []).forEach((b) => {
            if (st.opened.indexOf(b.id) !== -1) return;
            if (!M.canWalk(map.grid, b.x, b.y)) return;
            /* 🏺 村民埋下的那一罐也不是地形生成结果：它是接单那一刻现算出来的答案格，
               所以它和补给格走同一本复原账——族、候选数、步数三样都得跟着回来，
               否则重进本界后村民那句"这样的草共有 N 处"会当场换成另一个数 */
            if (b.kind === "buried") { ents.push(makeBuried(b)); return; }
            ents.push(makePickup(b.id, b.kind, b.reward, b.x, b.y));
        });
        (st.roam || []).forEach((r) => {
            const def = enemyDef(r.enemyId);
            if (def && M.canWalk(map.grid, r.x, r.y)) ents.push(makeRoam(r, def));
        });
        /* 王子/公主逃走的复仇体：别的章节没有同种敌人可挂 💢，就直接刷一个复仇宿主。
           它脸上多一枚 📨：走近先递帖问一句接不接（见 askRevengeLetter），同种点位上挂 💢 的照旧不问 */
        (GAME.revengeQueue || []).forEach((rid) => {
            if (rid === st.c1.leaderId) return;
            if (ents.some((e) => e.kind === "enemy" && e.enemyId === rid)) return;
            if (GAME.deadUniques.includes(rid)) return;
            const def = enemyDef(rid);
            if (!def || !def.unique) return;
            const cell = findRoamCell(map, ents);
            if (!cell) return;
            ents.push({
                id: "rev_" + rid, kind: "enemy", tier: String(rid).split("_")[1], enemyId: rid, reward: null,
                locked: false, unique: false, roam: false, revengeHost: true, revenge: true,
                x: cell.x * M.TILE + M.TILE / 2, y: cell.y * M.TILE + M.TILE / 2, tx: 0, ty: 0,
                nextMove: 600 + Math.random() * 900, phase: (cell.x * 7 + cell.y * 13) % 6.28,
                wander: false, emoji: "💢📨" + (def.emoji || "👾"), label: "复仇·" + def.name
            });
        });
        /* 过所王：上一界的王在你复命那天被押到这条道上——账不清，掌柜不开下一张路引 */
        const wk = exileKingId(map.zid);
        if (wk) {
            const def = enemyDef(wk);
            const cell = def && findRoamCell(map, ents);
            if (cell) ents.push({
                id: "exile_" + wk, kind: "enemy", tier: "king", enemyId: wk, reward: null,
                locked: false, unique: true, roam: false, exiledKing: true,
                x: cell.x * M.TILE + M.TILE / 2, y: cell.y * M.TILE + M.TILE / 2, tx: 0, ty: 0,
                nextMove: 0, phase: (cell.x * 7 + cell.y * 13) % 6.28,
                wander: false, emoji: "🚩" + (def.emoji || "👑"), label: def.name + " · 过所"
            });
        }
        /* ---------- 🌿 地形效果层：同一章同一轮次完全确定，烧过/采过的部分跟着存档走 ----------
           throne＝王座：护栏要知道「哪笔绕不开的收费」必须封顶，没有它就只留浅滩不封顶 */
        /* 水深这本派生账排在渡口写回与砍砸补路都落定之后、地段与撒兽之前算：
           它只读 grid，不改 grid（见 depthPass 头上那段红线声明） */
        map.depth = depthPass(map.grid);
        const king = map.entities.find((e) => e.id === "king");
        const layer = TR.buildLayer({
            zid, variant, grid: map.grid, spawn: map.spawn,
            throne: king ? { x: king.x, y: king.y } : null,
            burned: st.burned, opened: st.opened
        });
        layer.herbs.forEach((h) => ents.push(makeHerb(h, zid)));
        /* 🏺 委托还欠着、这一片的罐子却不在场上（存档里那条记录叫归一化丢掉了，或那一格后来走不通了）：
           就地按同一把尺重埋一次。宁肯村民把那句话再说一遍，也不发一张没地方交的单 */
        if (st.keyQuest === 1 && st.questKind === "dig" && !st.errand &&
            st.opened.indexOf(buriedId()) === -1 && !ents.some((e) => e.kind === "buried")) {
            const rec = buryRecord(map, layer, st, ents);
            if (rec) ents.push(makeBuried(rec));
        }
        /* 🐾 界兽排在最后：它只站在不收费的那几格上，而哪些格子收费要等地段层掷完骰子才知道 */
        layBeasts(map, ents, layer, st);

        syncDoorGuards(st, ents, zid, map.grid);
        syncCaveMouths(st, ents, zid, map);
        syncPackLocks(ents, false);
        topUpRoam(st, map, ents);
        /* 🌳 泉眼与摇树排在最后一步：泉眼的候选要等"哪些格子收费"掷完骰子（不开在毒沼里），
           两样的候选都要等补刷的野怪落位（一棵树／一眼泉上不许再压一只怪）。 */
        layShakes(map, ents);
        map.drySpots = TR.drywoodSpots(map, layer, ents);
        laySprings(map, ents, layer, st);
        /* 💧 泉位是地图属性、不进存档；终章那句 🧾 要摊前面每一界「还欠几眼」，
           只能在这里把**实撒出来**的眼数记进这一界那本册子（0..SPRING_QUOTA 的一个整数）。
           不是按配额补两眼——有些界一片活水都没有，两眼泉全让烧痕／占位挤掉时这里就该是 0。
           旧档没这个键＝0（宁可不说，也不凭空补），下一回进本界时照这一句补写。 */
        st.springTotal = map.springSpots.length;
        /* 🎣 渔位排在两样之后：它要避开 💧 已经占下的那一格（同一格不许戴两张牌），
           也要等补刷的野怪落位（渔位上不许再压一只怪） */
        layFishSpots(map, ents, layer, st);
        /* 🌊 潮信最后挑格：它要等场上的东西（界兽、渔位、埋的罐）都落位，
           也要等 ⚓ 那一笔桥面写回——挑的是"这一拍动哪几格"，一格都还没动，图仍是生成那一版 */
        map.tide = tidePlan(map, ents);
        return { map, ents, layer };
    }

    /* force=true 时无视缓存重建（换章、读档） */
    function ensure(force) {
        if (force && inCave()) {
            S.area = null;
            S.caveBackup = null;
        }
        const zid = currentMapZid();
        if (!force && S.map && S.zid === zid) { refreshEntities(zid); return false; }
        const built = build(zid);
        if (!built) return false;
        const changed = S.zid !== zid;
        S.zid = zid;
        S.map = built.map;
        S.ents = built.ents;
        if (root.MapScenery) root.MapScenery.invalidate();
        S.terrain = built.layer;
        S.area = null;
        S.caveBackup = null;
        S.wardUntil = 0;
        S.resistUntil = 0;
        S.swiftUntil = 0;
        S.swiftMul = 1;
        S.fishMs = 0; S.fishAt = 0; S.fishCell = -1; S.fishOk = false;      /* 🎣 换界＝手里那根线收回来了：读条不跨界，钓过的次数另按本界的账走 */
        S.footprints = [];                                                  /* 👣 引路兽的脚印不跨界：旧界的地图坐标在新界没有意义 */
        S.smokes = [];                                                      /* 🔥 余烟也不跨界：换界那一刻它已经飘在上一界的坐标上 */
        S.lampIdleMs = 0; S.lampCoolUntil = 0;                              /* 🌫 黑着站了几秒是运行态：换界从「刚站定」重新算 */
        S.shakeMs = 0; S.shakeAt = 0;      /* 🌳 摇树的读条同理不跨界；摇过哪棵记在本界的 st.shaken */
        S.springMs = 0; S.springAt = 0;    /* 💧 泉眼的读条同理；饮过几眼记在本界的 st.springs */
        S.stamIdle = 0; S.stamRegenAcc = 0; /* 🏃 歇气计时是运行态，不跨界：换界/读档从「刚站定」重新算 */
        S.lead = null;                      /* 👣 跟走锁定的是旧界那一只实体：换界即解除 */
        const sp = built.map.spawn;
        S.player.x = sp.x * M.TILE + M.TILE / 2;
        S.player.y = sp.y * M.TILE + M.TILE / 2;
        S.lastTile = tileIndex(S.player.x, S.player.y);
        S.lastSafe.x = S.player.x;
        S.lastSafe.y = S.player.y;
        S.cam.x = S.player.x;
        S.cam.y = S.player.y;
        S.pending = null;
        initFog();
        return changed;
    }

    function syncThroneLock(zid, ents) {
        const kingOpen = root.isKingUnlocked ? root.isKingUnlocked(zid || S.zid) : true;
        ents.forEach((e) => { if (e.tier === "king" && !e.exiledKing) e.locked = !kingOpen; });
    }
    /* 战斗/剧情推进后同步：王座结界解除、已被击杀的 unique 从图上消失、野怪按节奏补员 */
    function refreshEntities(zid) {
        if (!S.map) return;
        if (inCave()) return;
        syncThroneLock(zid, S.ents);
        S.ents.forEach((e) => {
            if (e.kind === "enemy" && e.unique && GAME.deadUniques.includes(e.enemyId)) e.remove = true;
            /* 复仇宿主跟着种子走：种子被其他战斗消费掉后它也就散了 */
            if (e.revengeHost && (GAME.revengeQueue || []).indexOf(e.enemyId) === -1) e.remove = true;
            if (e.exiledKing && GAME.wanderingKing !== e.enemyId) e.remove = true;
        });
        S.ents = S.ents.filter((e) => !e.remove);
        const st = chapterState(zid || S.zid);
        const live = {};
        S.ents.forEach((e) => {
            live[e.id] = 1;
            e.revenge = e.kind === "enemy" && carriesRevenge(e.enemyId, e.unique);
            e.thief = st.thief.some((t) => t.entId === e.id);
        });
        /* 悬案账（宿主实体已不在图上，如被非战斗路径清掉）：宁可当场发还，不让卡永远挂在隐形体上 */
        const kept = st.thief.filter((t) => !!live[t.entId]);
        if (kept.length !== st.thief.length) {
            st.thief.filter((t) => !live[t.entId]).forEach((t) => returnStolenCard(t, "赃物在山野的混乱中不知去向"));
            st.thief = kept;
        }
        st.roam = st.roam.filter((r) => live[r.id]);
        syncDoorGuards(st, S.ents, S.zid, S.map.grid);
        if (!inCave()) syncCaveMouths(st, S.ents, S.zid, S.map);
        syncPackLocks(S.ents, true);
        topUpRoam(st, S.map, S.ents);
    }

    function inCave() { return S.area === "cave" && !!S.map; }
    const SNAPSHOT_KEYS = ["fx", "dust", "lastDust", "fog", "fov", "fogFlushAt", "footprints", "smokes",
        "lampIdleMs", "lampCoolUntil", "terrain", "lastTile", "wardUntil", "resistUntil", "swiftUntil", "swiftMul", "terrLogAt",
        "fishMs", "fishAt", "fishCell", "fishStamp", "fishOk", "shakeMs", "shakeAt", "springMs", "springAt",
        "stamIdle", "stamRegenAcc", "pending", "pendingCarve", "pendingLetter", "lockUntil", "hudAt"];
    function caveBackup() {
        const out = { map: S.map, ents: S.ents, player: Object.assign({}, S.player), cam: Object.assign({}, S.cam),
            lastSafe: Object.assign({}, S.lastSafe), zoom: S.zoom, fitZoom: S.fitZoom, keys: Object.assign({}, S.keys),
            terrIntro: new Set(terrIntro) };
        SNAPSHOT_KEYS.forEach((key) => { out[key] = S[key]; });
        return out;
    }
    function restoreCaveBackup() {
        const b = S.caveBackup;
        if (!b) return false;
        M.setMapSize(b.map.width, b.map.height);
        S.map = b.map;
        S.ents = b.ents;
        Object.assign(S.player, b.player);
        Object.assign(S.cam, b.cam);
        Object.assign(S.lastSafe, b.lastSafe);
        S.zoom = b.zoom;
        S.fitZoom = b.fitZoom;
        S.keys = Object.assign(Object.create(null), b.keys);
        terrIntro.clear();
        b.terrIntro.forEach((key) => terrIntro.add(key));
        SNAPSHOT_KEYS.forEach((key) => { S[key] = b[key]; });
        S.area = null;
        S.caveBackup = null;
        const mouth = S.ents.find((e) => e.kind === "caveMouth"
            && Math.hypot(e.x - S.player.x, e.y - S.player.y) <= M.CAVE_ENTRANCE_DIST * M.TILE);
        if (mouth) mouth.hush = true;
        syncThroneLock(S.zid, S.ents);
        if (root.MapScenery) root.MapScenery.invalidate();
        resize();
        updateHud(true);
        return true;
    }
    function aliveLeader(zid, st) {
        return [zid + "_prince", zid + "_princess"].find((id) => enemyDef(id)
            && !(GAME.deadUniques || []).includes(id)) || "";
    }
    function caveEnemy(enemyId, tier, id, x, y, extra) {
        const def = enemyDef(enemyId);
        if (!def) return null;
        return Object.assign({
            id, kind: "enemy", tier, enemyId, reward: null,
            locked: false, unique: !!def.unique, roam: false, revenge: false, caveGuard: !def.unique, cave: true,
            x: x * M.TILE + M.TILE / 2, y: y * M.TILE + M.TILE / 2,
            tx: 0, ty: 0, nextMove: 0, phase: (x * 7 + y * 13) % 6.28,
            wander: false, emoji: def.emoji || "👾", label: def.name
        }, extra || {});
    }
    function enterCave() {
        if (inCave() || !S.map || S.pending) return false;
        const zid = S.zid, st = chapterState(zid);
        if (!st.opened.some((id) => String(id).indexOf("c1_") !== 0 && isDoorId(zid, id))) return false;
        S.caveBackup = caveBackup();
        const map = M.generateCave(zid);
        S.area = "cave";
        S.zid = zid;
        S.map = map;
        S.terrain = null;
        S.fog = S.fov = null;
        terrIntro.clear();
        S.pending = S.pendingCarve = S.pendingLetter = null;
        S.keys = Object.create(null);
        S.lead = null;                    /* 👣 洞外那只兽不跟进来：进洞即解除 */
        S.fx = []; S.dust = []; S.footprints = []; S.smokes = [];
        S.lampIdleMs = 0; S.lampCoolUntil = 0;
        S.fishMs = S.shakeMs = S.springMs = 0;
        S.player.x = map.spawn.x * M.TILE + M.TILE / 2;
        S.player.y = map.spawn.y * M.TILE + M.TILE / 2;
        S.player.moving = false;
        S.player.running = false;
        S.cam.x = S.player.x; S.cam.y = S.player.y;
        S.lastSafe.x = S.player.x; S.lastSafe.y = S.player.y;
        S.lastTile = tileIndex(S.player.x, S.player.y);
        S.lockUntil = performance.now() + 500;
        st.c1.entered = 1;
        const ents = [{ id: "c1_exit", kind: "caveExit", x: 7 * M.TILE + M.TILE / 2, y: 9 * M.TILE + M.TILE / 2,
            hush: true, emoji: "🚪", label: "回到洞外" }];
        if (st.opened.indexOf("c1_cache") === -1) ents.push({ id: "c1_cache", kind: "caveCache",
            x: 12 * M.TILE + M.TILE / 2, y: 9 * M.TILE + M.TILE / 2,
            reward: Object.assign({}, M.CAVE_CACHE_REWARD), emoji: "🎁", label: "洞内补给" });
        if (S.zid !== "dog") {
            if (!st.c1.leaderId) {
                const outside = (S.caveBackup.ents || []).find((e) => e.kind === "enemy" && e.pocket && e.unique
                    && !(GAME.deadUniques || []).includes(e.enemyId));
                const lid = outside ? outside.enemyId : aliveLeader(zid);
                if (lid) {
                    st.c1.leaderId = lid;
                    S.caveBackup.ents = S.caveBackup.ents.filter((e) => e.enemyId !== lid);
                    if (GAME.revengeQueue) GAME.revengeQueue = GAME.revengeQueue.filter((id) => id !== lid);
                }
            }
            if (st.c1.leaderId && GAME.revengeQueue)
                GAME.revengeQueue = GAME.revengeQueue.filter((id) => id !== st.c1.leaderId);
            const gid = guardDefId(zid);
            if (enemyDef(gid)) [[7, 5], [2, 9]].forEach(([x, y], i) => {
                if (st.cleared.indexOf("c1_guard_" + (i + 1)) !== -1) return;
                const guard = caveEnemy(gid, String(gid).split("_")[1], "c1_guard_" + (i + 1), x, y,
                    { emoji: "🕳️" + (enemyDef(gid) || {}).emoji, label: "洞窟守卫" });
                if (guard) ents.push(guard);
            });
            const lid = st.c1.leaderId;
            if (lid && !(GAME.deadUniques || []).includes(lid)) {
                const def = enemyDef(lid);
                const leader = caveEnemy(lid, String(lid).split("_")[1], "c1_leader", 2, 1, {
                    reward: Object.assign({}, M.POCKET_REWARD), pocket: true,
                    emoji: def && def.emoji, label: def && def.name
                });
                if (leader) ents.push(leader);
            }
        }
        S.ents = ents;
        if (root.MapScenery) root.MapScenery.invalidate();
        resize();
        updateHud(true);
        if (root.GameLog) GameLog.push("🕳️ 你侧身穿过破开的石封，走进" + map.theme.name + "。", "purple", { toast: true });
        if (root.saveGame) root.saveGame(true);
        if (root.GameViews) root.GameViews.sync();
        return true;
    }
    function exitCave() {
        if (!inCave()) return false;
        const restored = restoreCaveBackup();
        if (restored) {
            if (root.GameLog) GameLog.push("🚪 你从妖洞里退回山野。", "info", { toast: true });
            if (root.GameViews) root.GameViews.sync();
        }
        return restored;
    }
    function caveInfo() {
        return { active: inCave(), zid: S.zid, entered: chapterState(S.zid).c1.entered,
            leaderId: chapterState(S.zid).c1.leaderId };
    }

    /* ---------- 视图开关（由 GameViews 统一调度） ---------- */
    function canvasEl() { return document.getElementById("map-canvas"); }
    function bodyHas(cls) {
        const b = root.document && root.document.body;
        return !!(b && b.classList && b.classList.contains(cls));
    }
    /* ---------- 地图缩放：倍率是连续账，范围 0.1~5.0，一格一档乘除 ----------
       基准 S.fitZoom = 该模式改动前的既有视野（全屏=全图适配进红框可用区，窗口=1:1），
       所以默认档 1.0 与加这个功能之前逐像素一致，玩家主动 ± 才偏离。
       2026-10-13 作者拍「更自由点，弄成 0.1~5」：旧离散五档（0.6/0.8/1/1.4/2）换成连续倍率，
       每档（滚轮／± 键／按钮）乘除 ZOOM_NOTCH，到界钉死在界值上（不是越界再拦回来）。
       唯一的例外：整图大于默认尺寸的那几章（见 CHAPTER_SIZE），基准被"默认尺寸那版适配值"
       这地板托住不再往下缩——那是基准的地板，不是玩家的天花板，主动缩到 0.1 归玩家自己管。 */
    const ZOOM_MIN = 0.1, ZOOM_MAX = 5, ZOOM_DEFAULT = 1;
    const ZOOM_NOTCH = 1.15;
    function mapZoomMul() {
        const m = GAME.mapZoom;
        return Number.isFinite(m) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, m)) : ZOOM_DEFAULT;
    }
    /* 旧版这里另有一层「0.2 绝对下限」保险，旧表最小 0.6×全屏地板 0.5 也到不了 0.2——从没生效过；
       今天倍率自己夹在 [0.1, 5]，fitFor 又永不低于 0.5，再加一层外部下限只会把「0.1×」这个名字吞掉 */
    function applyMapZoom() { S.zoom = (S.fitZoom || 1) * mapZoomMul(); }
    function syncZoomHud() {
        const mul = mapZoomMul();
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
        set("map-zoom-val", mul.toFixed(2) + "×");
        /* 到界就禁用按钮，而不是按了没反应（与走/跑按钮同一口径） */
        const out = document.getElementById("map-zoom-out");
        const inn = document.getElementById("map-zoom-in");
        if (out) out.disabled = mul <= ZOOM_MIN;
        if (inn) inn.disabled = mul >= ZOOM_MAX;
    }
    function stepZoom(dir) {
        const m = mapZoomMul();
        const n = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, dir > 0 ? m * ZOOM_NOTCH : m / ZOOM_NOTCH));
        if (n === m) { syncZoomHud(); return false; }
        GAME.mapZoom = n;
        applyMapZoom();
        syncZoomHud();
        return true;
    }
    function resetZoom() {
        if (mapZoomMul() === ZOOM_DEFAULT) return false;
        GAME.mapZoom = ZOOM_DEFAULT;
        applyMapZoom();
        syncZoomHud();
        return true;
    }
    /* 全屏"红框可用区"边距：左=状态+日志浮窗，右=小地图浮窗，上=顶栏，下=手牌条 */
    const GEO = { sideL: 332, sideR: 392, top: 64, bottom: 230 };
    function viewGeom() {
        const vw = S.viewW || 0, vh = S.viewH || 0, z = S.zoom || 1;
        let m = { sideL: 0, sideR: 0, top: 0, bottom: 0 };
        if (bodyHas("stage-fs")) {
            const min = bodyHas("stage-fs-min");
            m = { sideL: min ? 12 : GEO.sideL, sideR: min ? 12 : GEO.sideR, top: GEO.top, bottom: GEO.bottom };
        }
        const cx = m.sideL + (vw - m.sideL - m.sideR) / 2;
        const cy = m.top + (vh - m.top - m.bottom) / 2;
        /* halfW/H＝整屏半幅（瓦片剔除/小地图取景框用）；eL/R/T/B＝中心到可用区四边的延伸（镜头钳制用） */
        return { vw, vh, z, cx, cy,
            halfW: Math.max(cx, vw - cx) / z, halfH: Math.max(cy, vh - cy) / z,
            eL: (cx - m.sideL) / z, eR: (vw - m.sideR - cx) / z,
            eT: (cy - m.top) / z, eB: (vh - m.bottom - cy) / z };
    }
    function isMapVisible() {
        const el = document.getElementById("map-view");
        return !!el && !el.classList.contains("d-none");
    }
    /* 屏幕坐标 → 世界坐标：与 render() 的 setTransform 同一条数学链，供「点地移动」换算落点 */
    function screenToWorld(clientX, clientY) {
        const cv = canvasEl();
        if (!cv || !S.map) return null;
        const r = cv.getBoundingClientRect();
        const G = viewGeom();
        const z = S.zoom || 1;
        return { x: S.cam.x + (clientX - r.left - G.cx) / z, y: S.cam.y + (clientY - r.top - G.cy) / z };
    }
    function enabled() { return GAME.mapMode !== false; }

    function resize() {
        const cv = canvasEl();
        if (!cv || !S.map) return;
        const dpr = Math.min(2, root.devicePixelRatio || 1);
        const w = cv.clientWidth || 800, h = cv.clientHeight || 350;
        const fs = bodyHas("stage-fs"), min = bodyHas("stage-fs-min");
        /* 尺寸与状态都没变就不碰 canvas.width：赋值会清空位图，逐句推剧情时每次 sync 都闪一帧空地图 */
        const sig = w + "|" + h + "|" + dpr + "|" + fs + "|" + min;
        if (S.resizeSig === sig) return;
        S.resizeSig = sig;
        cv.width = Math.max(1, Math.floor(w * dpr));
        cv.height = Math.max(1, Math.floor(h * dpr));
        const ctx = cv.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        S.viewW = w; S.viewH = h;
        S.dpr = dpr;
        /* 全屏时按红框可用区（避开左右浮窗/顶栏/手牌条）适配缩小整图，
           格子变小、全图可见且居中于面板之间；普通模式维持 1 倍原样。
           这条只算"基准视野"，玩家缩放倍率另乘（见 ZOOM_MIN/ZOOM_MAX） */
        if (fs) {
            const aw = Math.max(1, w - (min ? 24 : GEO.sideL + GEO.sideR));
            const ah = Math.max(1, h - GEO.top - GEO.bottom);
            /* C：格子最小尺寸锁死在"默认尺寸那版适配值"上。大图章（42×28 / 48×32）若跟着缩，
               同一枚棋子变小、绕路的代价就被像素抹平了——玩家看到的还是"这图很近"。
               取两者较大＝大图章沿用旧格径、超出可用区的部分交给跟随镜头平移（见 updateCamera 的世界钳制）；
               比默认小的章（子鼠）算出的适配值本来就更大，行为与改动前逐像素一致 */
            const fitFor = (wd, hd) => Math.max(0.5, Math.min(1, aw / (wd * M.TILE), ah / (hd * M.TILE)));
            const base = M.DEFAULT_SIZE || { w: M.MAP_W, h: M.MAP_H };
            S.fitZoom = Math.max(fitFor(base.w, base.h), fitFor(M.MAP_W, M.MAP_H));
        } else S.fitZoom = 1;
        applyMapZoom();
        layoutMinimap();
    }

    function show() {
        if (!GAME.data) return;
        ensure(false);
        const el = document.getElementById("map-view");
        if (!el) return;
        el.classList.remove("d-none");
        resize();
        startLoop();
        updateHud(true);
        if (root.GameBgm) root.GameBgm.play("map");
        if (!GAME._loreLampShown && root.GameLog) {
            GAME._loreLampShown = true;
            GameLog.push("📜 神社檐下避雨的老香客嘀嘀咕咕：「都说是妖怪怕人，把山道上的灯全吹熄了。咳——那是乡野的讲法，你自个儿瞧：獐子认得水线在哪儿断，蟹白天凿洞、夜里爬上岸，它们几时摸黑走丢过？**雾不是天，是冲着北边来的那一位封的**，本地的活物一个都碍不着，连妖怪都看得清脚下。老庙祝掰下半炷香火做成『照妖灯』借给过路人，那是替没籍的外人顶一份籍——香火离了神坛就不作数，出了地界灯自灭。至于那些妖洞嘛，封门的铜生肖钥叫看守的小妖跑路时弄丢了，捡着的正主都押在各村的生肖村民手里——想拿钥匙，先替他们办点事。」", "info");
        }
    }
    function hide() {
        const el = document.getElementById("map-view");
        if (el) el.classList.add("d-none");
        flushFog();
        stopLoop();
        S.keys = Object.create(null);
        /* 🖌 图收起来了：手型光标与指针状态一并摘掉，免得下一次开图第一帧还挂着上一张图的命中 */
        ptr.inside = false; ptr.down = false;
        syncCursor(false);
        /* 循环一停就没有下一帧来报 keep，残留的 map: 锚只能在这里全拆 */
        if (root.GameFx && root.GameFx.auraStopMap) root.GameFx.auraStopMap();
    }

    function startLoop() {
        if (S.running) return;
        S.running = true;
        S.lastTs = 0;
        bindPointer();     /* 🖌 指针只记位置：绑一次就够，画布缺席（桩里没有 addEventListener）就整段跳过 */
        S.raf = root.requestAnimationFrame(step);
    }
    function stopLoop() {
        S.running = false;
        if (S.raf) root.cancelAnimationFrame(S.raf);
        S.raf = 0;
    }

    /* ---------- 输入 ---------- */
    const MOVE_KEYS = {
        ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down",
        ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right"
    };
    function inputBlocked() {
        if (GAME.battleActive) return true;
        if (root.StoryState && root.StoryState.isPlaying) return true;
        if (root.GameNpcTalk && root.GameNpcTalk.isTalking()) return true;
        /* 弹窗（卡牌管理/图鉴/章节…）打开时让位给弹窗自身的键盘操作 */
        return !!document.querySelector(".modal.show");
    }
    const isShift = (code) => code === "ShiftLeft" || code === "ShiftRight";
    root.addEventListener("keydown", (e) => {
        /* Shift 只借用来临时切换走/跑，不参与方向键的拦截与 preventDefault */
        if (isShift(e.code)) { S.keys.shift = true; return; }
        /* 🐾 E 搭话 / 👣 G 跟走：两个都只在图上、且没有战斗/剧情/弹窗时生效 */
        if (e.code === "KeyE") {
            if (!isMapVisible() || inputBlocked()) return;
            e.preventDefault();
            greetBeast();
            return;
        }
        if (e.code === "KeyG") {
            if (!isMapVisible() || inputBlocked()) return;
            e.preventDefault();
            if (S.lead) cancelLead("manual"); else startLead();
            return;
        }
        const k = MOVE_KEYS[e.code];
        if (!k || !isMapVisible() || inputBlocked()) return;
        if (S.lead) cancelLead("manual");
        S.keys[k] = true;
        e.preventDefault();
    });
    root.addEventListener("keyup", (e) => {
        if (isShift(e.code)) { S.keys.shift = false; return; }
        const k = MOVE_KEYS[e.code];
        if (k) S.keys[k] = false;
    });
    root.addEventListener("blur", () => { S.keys = Object.create(null); });
    /* 缩放键盘档：+ / = 放大，- 缩小，0 复位。输入框里打字与弹窗打开时一律让位 */
    const ZOOM_KEYS = { "+": 1, "=": 1, "-": -1, "_": -1 };
    root.addEventListener("keydown", (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const t = e.target;
        if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || "")) return;
        if (!isMapVisible() || inputBlocked()) return;
        if (e.key === "0") { if (resetZoom()) e.preventDefault(); return; }
        const d = ZOOM_KEYS[e.key];
        if (!d) return;
        e.preventDefault();
        stepZoom(d);
    });
    /* 滚轮只在全屏态接管：窗口态页面本身可上下滚，抢滚轮等于把页面的滚夺走 */
    root.addEventListener("wheel", (e) => {
        if (!bodyHas("stage-fs") || !isMapVisible() || inputBlocked()) return;
        if (!e.deltaY) return;
        e.preventDefault();
        stepZoom(e.deltaY < 0 ? 1 : -1);
    }, { passive: false });
    root.addEventListener("resize", () => { if (isMapVisible()) resize(); });
    /* 全屏切换不一定伴随 resize 事件：显式重排量画布，小地图随新视口右下角归位 */
    root.addEventListener("fullscreenchange", () => { if (isMapVisible()) resize(); });

    /* ---------- 主循环 ---------- */
    function step(ts) {
        if (!S.running) return;
        S.raf = root.requestAnimationFrame(step);
        const dt = Math.min(0.05, S.lastTs ? (ts - S.lastTs) / 1000 : 0.016);
        S.lastTs = ts;
        if (!S.map) return;
        if (S.lead && (inputBlocked() || document.hidden)) cancelLead("manual");
        if (!inputBlocked() && !document.hidden) {
            /* 👣 跟走写在 movePlayer 之前：它只往 S.keys 里写这一帧的方向，真正的碰撞、
               气力与踏格结算仍走下面那条唯一的玩家移动通道 */
            stepLead(dt);
            /* 地形排在接触判定之前：踩进毒沼被走死的那一帧，不该顺手把旁边那只怪也拖进
               这场已经输掉的遭遇——步伤在 movePlayer 里结算，致命时它回报 true */
            const killed = movePlayer(dt, ts);
            const cave = inCave();
            if (!cave) {
                stepStaminaRest(dt);
                trackSafeSpot();
            }
            moveEnemies(dt);
            if (!cave) {
                /* 界兽排在接触判定之前：它「让开」那一手要发生在玩家踩到它脚边之前，否则惊散永远慢半拍 */
                moveBeasts(dt, ts);
                /* 🌫 点灯那一手的计时排在界兽之后：它读的是"这一帧人没动、灯圈为 0"，
                   而 p.moving 刚被 movePlayer 写完，谁在路上也由 moveBeasts 自己交代 */
                stepLampAsk(dt, ts);
                /* 🤝 守圈搭话排在接触判定之前：它要的也是"这一帧人没动"——领头就在脚边站三秒，
                   不该被"再挪半格就撞上"的接触仲裁抢掉这一帧；真要开战，走开半步再让接触判就行 */
                watchPacks(dt);
                /* 🎣 垂钓排在接触判定之前：它要的是"这一帧人没动"，而 movePlayer 刚把 p.moving 写完 */
                stepFishing(dt, ts);
                /* 🌳 摇树与 💧 泉眼同一时机同一理由：都是"这一帧人没动"的三秒读条 */
                stepShake(dt, ts);
                stepSpring(dt, ts);
                /* 🌊 潮水排在接触判定之前：换拍那一刻水面变了，谁踩在哪些格子上要按新图算——
                   排在之后会让这一帧的接触仲裁用旧图判新图上的事 */
                stepTide(dt, ts);
            }
            if (!killed) checkContacts(ts);
        }
        updateCamera(dt);
        stepFog();
        render(ts);
        updateHud(false);
    }

    /* 走/跑：这一界上脚跑鞋后按 HUD 选择的方向走，按住 Shift 临时反过来（默认走→按住跑，默认跑→按住走） */
    /* 👟 这一界的跑鞋在不在手上：只认本章的账，换界重新清零。
       HUD 那枚步态按钮的显隐、点击、以及下面的步速判定都走这一个函数——写第二处就等于给「换界还算不算」留两个答案 */
    function shoeReady() { return !inCave() && !!chapterState(S.zid).shoe; }

    /* 🏃 这一界还剩几步：读点只有这一处（HUD、按钮闸门、扣账、用例都问这一句）。
       封顶与初值都在 mapdata 的 `STAM_MAX`，帮助文案与护栏读同一张表，别处不许再写一遍那个数 */
    function stamLeft() { return chapterState(S.zid).stam; }

    /* 🏃 力竭：扣到 0 当场上闩，回到两成（24 点）才散。跑不跑得动、HUD 怎么写、
       按钮点不点得动，都问这一句——别在别处再读一遍那一位 */
    function isTired() { return !inCave() && !!chapterState(S.zid).tired; }

    /* 🔥 烧卡那一笔：每界只给一次。界面没进本图时 S.zid 还是空的，按游标现算本界——
       账住 chapterState 那本界册（形状与补齐都归它），core 的 player.js 只许问与写这两句。
       下一界是另一条键，旗标不跟人走；读档白名单见 save.js 的 burnUsed */
    function burnUsed() { return !!chapterState(S.zid || currentMapZid()).burnUsed; }
    function markBurnUsed() { chapterState(S.zid || currentMapZid()).burnUsed = 1; }

    function isRunning() {
        /* 力竭之后 Shift 也跑不动：这一支是「按了没反应」唯一合法的一处——
           步态按钮的默认值翻回步行（见 spendStamina），按住 Shift 那一手则由这里拦住 */
        return !!(shoeReady() && !isTired() && stamLeft() > 0 && (!!GAME.runMode !== !!S.keys.shift));
    }

    /* 🏃 跑光那一刻的那一句指路（作者 2026-10-13 拍「**跑光时指一次**」：只在这条话里报方位，
       过后不再提——HUD 那根条、帮助、图例都不常驻它）。方位量的是**相对你脚下那一格**，
       与 🌀 那位领袖「相对整幅图落在哪一半」不是同一把尺：那一刻玩家站在哪儿是已知量，
       报图的中心等于说一句没用的话。本界那枚已经被你收走（进包或吃掉）就不报方位——
       **收在包里那一支改说「点 🎒 吃得回来」**；真吃过了才老实说这一界没有一口回满的存粮了
       （站住歇气照样能慢慢回，那是回气那条路，不是这枚饼） */
    function snackHint() {
        const e = S.ents.find((x) => x.item === "snack");
        if (e) {
            const dx = Math.floor(e.x / M.TILE) - Math.floor(S.player.x / M.TILE);
            const dy = Math.floor(e.y / M.TILE) - Math.floor(S.player.y / M.TILE);
            const side = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "东" : "西") : (dy >= 0 ? "南" : "北");
            return `它还在你脚下这一格的${side}侧，朝那一头走几步就撞得见，一枚回满。`;
        }
        /* 场上没有只有三种来路：被你收进行囊了（气力可能还没用掉）、被你吃过了、或这一章压根没把它摆下
           （`take` 摆不满时宁可少一枚）。前两句都要老实，第三句不能谎报方位——所以认 opened 那本账 + 行囊那一格 */
        if (chapterState(S.zid).opened.some((id) => String(id).indexOf("snack") === 0)) {
            if (root.GAME && root.GAME.bag && Number(root.GAME.bag.snack) > 0) {
                return `本界那枚「${M.SNACK.emoji} ${M.SNACK.name}」已经收进 🎒 行囊了——气力还紧就点 HUD 那颗 🎒 吃一枚，那一口回满这一界。`;
            }
            return `本界那枚「${M.SNACK.emoji} ${M.SNACK.name}」已经吃过了——这一界再没有一口回满的存粮了；站住歇气还能慢慢回，只是快不了。`;
        }
        return `去找本界那枚「${M.SNACK.emoji} ${M.SNACK.name}」，它一枚回满。`;
    }

    /* 步行每 4 格凑一步：走 1~3 格只记零头，第 4 格才扣 1 点。轻身期间整本账都不碰
       （那份力没出，与过路费 ×1.5 同一条口径）。零头进存档，见 save.js 的 walkAcc。
       🔥 灰不绊脚：烧成灰的那几格不记零头——毒草都清了，脚下也该轻一点；
       但也不清零（走过一片灰不替你抹掉已经凑出的半口气，那是白送） */
    function walkCostDue(ti) {
        const st = chapterState(S.zid);
        if (st.burned.indexOf(ti) !== -1) return 0;
        st.walkAcc = (st.walkAcc || 0) + 1;
        if (st.walkAcc < M.STAM_WALK_TILES) return 0;
        st.walkAcc = 0;
        return 1;
    }

    /* 一口回满：🍘 干粮、🔥 篝火、以及行囊塞满时就地嚼掉那一支共用。
       气力回顶、力竭与步行零头一起清掉；歇气计时也归零（刚吃饱不该还挂着「歇到一半」） */
    function refillStamina() {
        const st = chapterState(S.zid);
        st.stam = M.STAM_MAX;
        st.tired = 0;
        st.walkAcc = 0;
        S.stamIdle = 0;
        S.stamRegenAcc = 0;
    }

    /* 站住不动才回气：走路每踏进一格由 movePlayer 把 stamIdle 归零，站着的帧才累加。
       回气按 STAM_REGEN_MS 一点一点还，力竭还要回到两成才散——不是「等 2 秒白送满」 */
    function stepStaminaRest(dt) {
        const st = chapterState(S.zid);
        if (st.stam >= M.STAM_MAX) { S.stamIdle = 0; S.stamRegenAcc = 0; return; }
        S.stamIdle += dt * 1000;
        if (S.stamIdle < M.STAM_REST_DELAY_MS) { S.stamRegenAcc = 0; return; }
        S.stamRegenAcc += dt * 1000;
        while (S.stamRegenAcc >= M.STAM_REGEN_MS && st.stam < M.STAM_MAX) {
            S.stamRegenAcc -= M.STAM_REGEN_MS;
            st.stam += 1;
        }
        if (st.stam >= M.STAM_MAX) S.stamRegenAcc = 0;
        /* 跨过解除线这一帧只响一次：chapterState 会把「已过线还挂着力竭」的脏值收干净，
           所以这里不加闩，只在真跨过去的那一刻报一句 */
        if (st.tired && st.stam >= Math.ceil(M.STAM_MAX * M.STAM_TIRED_EXIT)) {
            st.tired = 0;
            if (root.GameLog) GameLog.push("🏃 歇过一口气来了——力竭散了，又能跑了。", "info", { toast: true });
        }
    }

    /* 跑着踏进新的一格扣 1；步行每 4 格扣 1（walkCostDue）。扣光那一刻把步态翻回步行、
       给这一界闩上力竭；回气不走这里——站住不动由 stepStaminaRest 慢慢还 */
    function spendStamina(cost) {
        const st = chapterState(S.zid);
        S.stamIdle = 0;
        S.stamRegenAcc = 0;
        if (st.stam <= 0) return;
        st.stam = Math.max(0, st.stam - (cost || 1));
        if (st.stam > 0) return;
        st.tired = 1;
        GAME.runMode = false;
        if (root.GameLog) GameLog.push(`🏃 这一界的气力用完了（${M.STAM_MAX} 点）——脚步沉下来：跑不动了，走也慢了一线。站住歇 ${Math.round(M.STAM_REST_DELAY_MS / 1000)} 秒会慢慢回气，回到 ${Math.ceil(M.STAM_MAX * M.STAM_TIRED_EXIT)} 点才缓过这口气；想吃回来：${snackHint()}`, "info", { toast: true });
    }

    /* 步态按钮的唯一决策处：ui.js 只转发，别在点击回调里再读一遍鞋账与气力账 */
    function toggleGait() {
        if (!shoeReady()) return null;
        if (!GAME.runMode && isTired()) return "tired";
        GAME.runMode = !GAME.runMode;
        updateHud(true);
        return GAME.runMode ? "run" : "walk";
    }

    /* 🔚 死兜里的一句话：踏进迷宫尽头那一格（deg===1）才念，一格只念一次。
       生成器早把 deadEnds 算好并返回了，此前运行时一个读点也没有——这一手只说话：
       不发东西、不改地形、不动一件预算（与 🚚「搬运，不新增」同一条口径）。
       格上有实体就让位：那一格的内容由实体自己给，两句话叠一屏等于谁也没说清。
       本界头一句才跳 toast（不教就等于藏起来，循 🔥 头一把火教灰肥那条先例），
       此后只进日志框——辰龙那 8 格空兜全跳出来会把屏幕刷满。
       话按迷宫外皮分档、按「本界第几个兜」轮转挑句，两句都在 mapdata 的 DEAD_END_PROSE */
    function deadEndWord(ti) {
        const maze = S.map && S.map.maze;
        if (!maze || !Array.isArray(maze.deadEnds)) return;
        const ord = maze.deadEnds.findIndex((c) => M.idx(c.x, c.y) === ti);
        if (ord < 0) return;
        const st = chapterState(S.zid);
        if (st.deadEndRead.indexOf(ti) !== -1) return;
        if (S.ents.some((e) => tileIndex(e.x, e.y) === ti)) return;
        const line = M.deadEndLine(S.zid, ord);
        if (!line) return;
        const first = st.deadEndRead.length === 0;
        st.deadEndRead.push(ti);
        if (root.GameLog) GameLog.push(`🔚 ${line}`, "info", first ? { toast: true } : undefined);
        /* 念过就得落盘：漏这一行＝刷新一次同一格又能听一遍，那本册子白记（与 🌳 shaken 同口径） */
        if (root.saveGame) root.saveGame(true);
    }

    function movePlayer(dt, ts) {
        const p = S.player;
        const wasX = p.x, wasY = p.y;
        const dx0 = (S.keys.right ? 1 : 0) - (S.keys.left ? 1 : 0);
        const dy0 = (S.keys.down ? 1 : 0) - (S.keys.up ? 1 : 0);
        p.moving = !!(dx0 || dy0);
        if (!p.moving) return false;
        const cave = inCave();
        const run = !cave && isRunning();
        const swift = swiftActive(ts);
        p.running = run || swift;
        let dx = dx0, dy = dy0;
        if (dx && dy) { dx *= 0.7071; dy *= 0.7071; }
        if (dx0) p.dir = dx0 > 0 ? 1 : -1;
        /* 脚下这片地决定你能走多快（A：泥泞 ×0.2）。按出发位的格子算限速：
           跨格的那一帧沿用的是旧格速度，最多慢半拍，不会出现"踩进毒里还借到力的"错觉。
           轻身期间地形限速整体失效，倍率也只取轻身自己那一份——它与跑鞋是同一件事的两个来源，不叠乘。
           力竭不是「另一种快」，是一层惩罚：无论步行、奔跑还是轻身，都在算完倍率后再乘 0.75 */
        const mul = swift ? 1 : TR.speedMul(terrainKindAt(p.x, p.y));
        const boost = (swift ? S.swiftMul : (run ? RUN_MULT : 1)) * (isTired() ? M.STAM_TIRED_SPEED : 1);
        const g = S.map.grid, d = PLAYER_SPEED * boost * mul * dt;
        const nx = p.x + dx * d;
        if (boxFree(g, nx, p.y)) p.x = nx;
        const ny = p.y + dy * d;
        if (boxFree(g, p.x, ny)) p.y = ny;
        p.x = Math.max(PLAYER_BOX, Math.min(M.MAP_W * M.TILE - PLAYER_BOX, p.x));
        p.y = Math.max(PLAYER_BOX, Math.min(M.MAP_H * M.TILE - PLAYER_BOX, p.y));
        /* 🏃 真挪了位置才算「没在歇」：顶着墙按方向键、同一格里来回蹭都不算移动——
           既不扣气力（按格结算），也不让歇气计时白白归零 */
        if (p.x !== wasX || p.y !== wasY) {
            S.stamIdle = 0;
            S.stamRegenAcc = 0;
            if (root.GameHints) root.GameHints.onMapMoved();
        }
        /* B：踩进新的一格才结算。同一格内来回蹭、站着不动都不扣血——
           这样"绕开那片草"和"从中间踩过去"才是两种成本，而不是站着呼吸也掉血 */
        const ti = tileIndex(p.x, p.y);
        if (ti !== S.lastTile) {
            S.lastTile = ti;
            /* 🏃 气力按格扣，与过路费同一次踏格、各记各的账（那一本收血，这一本收脚力）。
               轻身期间那份力没出，一步也不扣 */
            if (!cave && !swift) {
                const due = run ? 1 : walkCostDue(ti);
                if (due) spendStamina(due);
            }
            if (!cave) {
                if (onEnterTile(ti, ts)) return true;
                deadEndWord(ti);
            }
        }
        /* 跑起来脚步密：扬尘间隔缩短、粒数上限抬高，看着就和走不一样 */
        if (ts - S.lastDust > (run ? 85 : 150)) {
            S.lastDust = ts;
            S.dust.push({ x: p.x - dx * 6 + (Math.random() - 0.5) * 8, y: p.y + 12 - dy * 4, r0: 2.5, t0: ts, dur: 420 });
            const cap = run ? 26 : 18;
            while (S.dust.length > cap) S.dust.shift();
        }
        return false;
    }

    /* 附近没有敌人且脚下没有地段时刷新安全点：战败/逃跑后退回此处，避免被原地反复拖入战斗。
       泥泞不掉血但会拖慢并带闪避减益，毒地也同理，临时驱瘴不能把危险格洗成安全点。 */
    function trackSafeSpot() {
        const p = S.player;
        if (terrainKindAt(p.x, p.y)) return;
        for (let i = 0; i < S.ents.length; i++) {
            const e = S.ents[i];
            if (e.kind !== "enemy") continue;
            if (Math.hypot(e.x - p.x, e.y - p.y) / M.TILE < 1.9) return;
        }
        S.lastSafe.x = p.x;
        S.lastSafe.y = p.y;
    }

    /* 杂兵与小妖原地游荡，让「走位绕开弱敌」成为可能 */
    function moveEnemies(dt) {
        const g = S.map.grid;
        S.ents.forEach((e) => {
            if (!e.wander) return;
            const tileX = Math.floor(e.x / M.TILE), tileY = Math.floor(e.y / M.TILE);
            e.nextMove -= dt * 1000;
            if (e.nextMove <= 0 && !e.tx) {
                const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]]
                    .filter(([dx, dy]) => walkable(g, tileX + dx, tileY + dy));
                e.nextMove = 900 + Math.random() * 1400;
                if (!dirs.length) return;
                const [dx, dy] = dirs[Math.floor(Math.random() * dirs.length)];
                e.tx = (tileX + dx) * M.TILE + M.TILE / 2;
                e.ty = (tileY + dy) * M.TILE + M.TILE / 2;
            }
            if (!e.tx) return;
            const vx = e.tx - e.x, vy = e.ty - e.y;
            const len = Math.hypot(vx, vy) || 1;
            const stepLen = ENEMY_SPEED * dt;
            if (len <= stepLen) { e.x = e.tx; e.y = e.ty; e.tx = 0; e.ty = 0; }
            else { e.x += (vx / len) * stepLen; e.y += (vy / len) * stepLen; }
        });
    }

    function checkContacts(ts) {
        const p = S.player;
        /* 拾取/开战/开门会挂 350~2200ms 的全局接触锁，远比触发圈宽；
           路过一盏灯就能把搭话窗口整个吞掉（走过去没反应），所以锁定期里只放行 npc */
        const locked = ts < S.lockUntil;
        /* 一帧只结算一件，所以「数组里先排到的那个赢」会有两处不对：
           近处该拿的灯被远处的村民挤掉、刚说完话的村民白吃这一帧。改成取圈内最近的那一件 */
        let hit = null, hitD = Infinity;
        for (let i = 0; i < S.ents.length; i++) {
            const e = S.ents[i];
            /* 界兽不进这一轮仲裁：它是环境，不是「踩过才有」的事件。贴着它跑过一只獐，
               不该把开宝箱那一手让给一次惊散，更不该因为它而这一帧什么都不结算 */
            if (e.kind === "beast") continue;
            const near = Math.hypot(e.x - p.x, e.y - p.y);
            /* ✂️ 砍砸格站在那一格走不通的障碍上，人只能站到邻格去问——用搭话那一圈半径，
               踩过才有的 0.72 判定够不到它（渡口不在此列：它的实体本就站在可走的地面上） */
            const lim = (e.kind === "caveMouth" || e.kind === "caveExit" ? M.CAVE_ENTRANCE_DIST
                : (e.kind === "npc" || e.kind === "carve" ? TALK_DIST : TRIGGER_DIST)) * M.TILE;
            if (near > lim) {
                /* 离开过触发圈＝重新允许开口：贴着他刚说完不该自动再播一遍，走开一步再回来则要说得清委托 */
                if (e.kind === "npc") e.talkHush = false;
                /* ✂️ 拒过一次"要不要用"的树与石同理：走开一步再回来才问下一轮，贴着脸不重播 */
                else if (e.kind === "carve") e.carveHush = false;
                /* 🍑 摘过的果树同理：走开一步再回来才问下一轮，贴着脸不重播 */
                else if (e.kind === "grove") e.groveHush = false;
                /* 🕸️ 伏击打输过的那枚饵：走开一步再回来才重响，不让人刚被抬回安全点就又踩一遍 */
                else if (e.kind === "trap") e.trapHush = false;
                /* 💢📨 摇头拒过的那一型游荡复仇体同理：走开一步再回来才问下一轮，贴着脸不重播这一问 */
                else if (e.kind === "enemy" && e.revengeHost) e.revengeHush = false;
                else if (e.kind === "caveMouth" || e.kind === "caveExit") e.hush = false;
                continue;
            }
            /* 已破封的门只是地标：它不收货也不开战，占着触发圈就等于把守门妖挡在门外 */
            if (e.kind === "door" && e.broken) continue;
            /* ✊ 赌输让开的那只同理：它还站在这儿（能被看见、能重进本界再拦一次），但这一界它不再触发战斗。
               不跳过的话，玩家从它身上走过会连吃三回弹窗——那是把"它认账"演成了"它在追你" */
            if (e.kind === "enemy" && e.yielded) continue;
            /* 架开的渡口同理：桥面已通，贴着脸反复弹「需要渡船」是把地标当拦截 */
            if (e.kind === "gate" && e.open) continue;
            /* ✂️ "要不要用"问到一半被你自己按了否：走开一步再回来才问下一轮（搭话同一口径） */
            if (e.kind === "carve" && e.carveHush) continue;
            /* 💢📨 刚拒过那一问的游荡复仇体：它还站在原地，只是这一拍不再开口（走出圈才解除） */
            if (e.kind === "enemy" && e.revengeHost && e.revengeHush) continue;
            /* 🍑 摘满配额的那一棵：牌子还在，只是不再响应，别让它每帧都弹一次提示 */
            if (e.kind === "grove" && e.groveHush) continue;
            /* 🕸️ 饵已经响了、或者刚打赢/打输过：这一枚在战斗结算前不许再触发——
               它和 npc 的搭话不同，每一响都是一场 3~5 只的围击 */
            if (e.kind === "trap" && (e.sprung || e.trapHush)) continue;
            /* 🔥 篝火是唯一「站着才烧」的那一件：它回的是血与蓝，从火堆上跑过去就把「原地歇一手」
               花在了一次路过身上——等于白喝。宝箱、药草、掉落照旧踩过即得，只有这一件讲礼貌。
               判据只看 p.moving：p.running 在停步那一帧不会被复位（movePlayer 一见 !moving 就收尾走了），
               拿它当条件会变成"跑完之后站着也点不着"。 */
            if (e.kind === "shrine" && p.moving) continue;
            if ((e.kind === "caveMouth" || e.kind === "caveExit") && e.hush) continue;
            if (locked && e.kind !== "npc") continue;
            if (e.kind === "npc" && e.talkHush) continue;
            if (near < hitD) { hit = e; hitD = near; }
        }
        if (!hit) return;
        const e = hit;
        if (e.kind === "enemy" && !askRevengeLetter(e, ts)) triggerBattle(e, ts);
        else if (e.kind === "chest") consume(e, "🎁 打开宝箱", ts);
        else if (e.kind === "shrine") consume(e, "🔥 篝火休憩", ts);
        else if (e.kind === "herb") consume(e, `${e.emoji} 采下${e.label}`, ts);
        else if (e.kind === "shard") pickLeadShard(e, ts);
        else if (e.kind === "item") pickItem(e, ts);
        else if (e.kind === "door") tryOpenDoor(e, ts);
        else if (e.kind === "gate") tryGate(e, ts);
        else if (e.kind === "cache") tryCache(e, ts);
        else if (e.kind === "buried") tryBuried(e, ts);
        else if (e.kind === "carve") tryCarve(e, ts);
        else if (e.kind === "grove") pickGrove(e, ts);
        else if (e.kind === "trap") springTrap(e, ts);
        else if (e.kind === "npc") tryTalkNpc(e, ts);
        else if (e.kind === "caveMouth") enterCave();
        else if (e.kind === "caveExit") exitCave();
        else if (e.kind === "caveCache") consume(e, "🎁 取用洞内补给", ts);
    }

    function triggerBattle(e, ts) {
        if (e.locked) {
            S.lockUntil = ts + 1600;
            addFx(e.x, e.y, "#ef4444", 90, 550, 4, ts);
            sfx("locked");
            /* 辰龙章没有公主：报"还差谁"只能按本章实际存在的领袖说 */
            const zid = (S.map && S.map.zid) || String(e.enemyId || "").split("_")[0];
            const guards = ["prince", "princess"]
                .filter((t) => enemyDef(zid + "_" + t) && !(GAME.deadUniques || []).includes(zid + "_" + t))
                .map((t) => (t === "prince" ? "王子" : "公主"));
            if (root.GameLog) GameLog.push(`🔒 王座结界尚未解除：先击败${guards.join("与") || "本章的领袖"}。${pocketHint(zid)}`, "info");
            return;
        }
        const cave = inCave();
        S.lockUntil = ts + LOCK_MS;
        /* ⚡ 碾压只属于山野；洞窟守卫与洞内领袖必须真打，不跳卡牌界面 */
        if (!cave && canCrush(e)) { resolveCrush(e, ts, terrainCarry(ts)); return; }
        addFx(e.x, e.y, "#f87171", 100, 500, 4, ts);
        sfx("encounter");
        S.pending = { entityId: e.id, safeX: S.lastSafe.x, safeY: S.lastSafe.y, cave };
        const ok = root.startBattleOnMap(e.enemyId, {
            zid: S.zid, entityId: e.id, cave,
            revengeId: e.revenge ? e.enemyId : null,   /* 标记在谁身上，复仇者就从谁身上冒出来 */
            revengeOnly: !!e.revengeHost,             /* 王子/公主的复仇宿主：只面对复仇本体 */
            exiledKing: !!e.exiledKing,              /* 过所王：他是上一界的王，不吃这一界的王座结界 */
            doorGuard: !!e.doorGuard,                /* 镇洞妖：钥匙已经花了，等级窗不能把他挡在门外 */
            back: !!e.back,                          /* 📣 援兵：战斗层只认这一枚票抬面板，不自己数怪 */
            firstStrike: firstStrikeTicket(), /* 🏹 退无可退那一格：起手多摸一张（洞内由票口直接关闭） */
            terrain: terrainCarry(ts),        /* D：开战时把脚下的地一起带进去；洞内地形为空 */
            /* 🏮 十灯夜行：终章王座的入场券上多带一枚暗层数——现算自界灯账（见 lampDimming），
               不入战斗面板、不新增存档字段；别的界、别的位不带这一手（读到 undefined 就照旧面板） */
            lampDark: (e.tier === "king" && S.zid === "dragon" && !e.exiledKing) ? lampDimming().dark : undefined,
            x: Math.floor(e.x / M.TILE), y: Math.floor(e.y / M.TILE)
        });
        if (!ok) { S.pending = null; S.lockUntil = ts + 900; }
    }

    /* ---------- 🕸️ 诱饵伏击：踩近不是开箱，是踩响一圈埋伏 ----------
       饵在图上只是一件没人看守的便宜；碰响的这一刻不结算、也不复用宝箱那条拾取链——
       这一脚要交给战斗层的 ambush 分组，围上来的必须是 3~5 只同界妖物，而不是一只同种。
       打赢了 onBattleResolved 才开暗格（补给 + 一枚紫碎片）；打输了饵留在原地，
       走开一步再回来可以重踩。sprung / trapHush 都只是运行时旗标，一个都不进存档。 */
    function springTrap(e, ts) {
        if (S.pending) return;
        e.sprung = true;
        S.lockUntil = ts + LOCK_MS;
        addFx(e.x, e.y, "#f59e0b", 170, 700, 6, ts);
        sfx("encounter");
        const cfg = M.trapOf ? M.trapOf(e.trap || S.zid) : null;
        if (root.GameLog) GameLog.push(`🕸️ ${cfg ? cfg.line : "你伸手去够那件没人看守的便宜——四下忽然站起一圈影子。"}`, "danger", { toast: true });
        S.pending = { entityId: e.id, safeX: S.lastSafe.x, safeY: S.lastSafe.y };
        const ok = root.startBattleOnMap(e.enemyId || (S.zid + "_normal"), {
            zid: S.zid, entityId: e.id,
            ambush: true,                            /* 战斗层只认这一枚票：围击分组与普通遭遇分家 */
            firstStrike: firstStrikeTicket(),        /* 🏹 同一条：饵踩响时照样只看脚下四邻 */
            terrain: terrainCarry(ts),
            x: Math.floor(e.x / M.TILE), y: Math.floor(e.y / M.TILE)
        });
        if (!ok) {
            S.pending = null;
            e.sprung = false;
            e.trapHush = true;                       /* 没开成战（等级/剧情等拦截）：走开一步再回来才重响 */
            S.lockUntil = ts + 900;
        }
    }

    /* 🌀 押在迷宫死兜里的那位：撞上结界时只报「还差谁」不够，得说清去哪儿找。
       方位一律现读落地数据（哪一位在兜里、那一格落在整幅图的哪一半），绝不硬写「公主」——
       辰龙那一界没有公主，硬写就是一句办不到的要求。那位已经死了 → 不进 S.ents → 这句自动闭嘴 */
    function pocketHint(zid) {
        if (!S.map || S.map.zid !== zid) return "";
        if (chapterState(zid).c1.leaderId)
            return "（那位领袖已遁入本章妖洞，洞内见真章）";
        const e = S.ents.find((x) => x.pocket);
        if (!e) return "";
        const dx = Math.floor(e.x / M.TILE) - S.map.width / 2;
        const dy = Math.floor(e.y / M.TILE) - S.map.height / 2;
        const side = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "东" : "西") : (dy >= 0 ? "南" : "北");
        return `（${e.tier === "prince" ? "王子" : "公主"}在这一界${side}侧那座迷宫的最深处，死路那一头）`;
    }

    /* 等级风险确认是异步的：玩家按下「应战」时，triggerBattle 那次的 S.pending 早就收回来了。
       不重新登记点位，收束时 onBattleResolved 认不出这场战斗属于哪个 entity——打赢了那位王还站在原地，可以再杀一遍 */
    function rearmEncounter(entityId) {
        const e = S.ents.find((x) => x.id === entityId);
        if (!e) return false;
        S.pending = { entityId: e.id, safeX: S.lastSafe.x, safeY: S.lastSafe.y };
        S.lockUntil = performance.now() + LOCK_MS;
        return true;
    }

    /* ---------- ✊ 猜拳那两枚旗标：只在实体上，一个都不进存档 ----------
       gambled：这一界这一只答过一次就不再来问（换界重建即作废，与蹲看／同框同一口径）；
       yielded：赌赢的那只小怪让路——它人还站在这儿，只是不再拦你的路，踩过去也不开战。
       让路不记账、不掉东西、不占分档额度：这一界的野怪该来几只照旧来几只，躲掉一场就是躲掉一场 */
    const gambleEnt = (entityId) => S.ents.find((x) => x.id === entityId && x.kind === "enemy");
    function gambleGate(entityId) {
        const e = gambleEnt(entityId);
        /* 复仇体／守门妖／过所王／压着结界的点位一律不赌：那三支各有各的结算，插一段"要不要打"会改乱顺序。
           🤝 守圈的成员也不赌：battle.js 那张赌局名单认的是模板号（zid_normal），让路档赌赢后它站着不拦却永不死——
           一个"让开的守卫"就把「全灭才开」的箱笼锁成了死结。它的拳在领头那一手里，不在这张表里 */
        if (!e || e.gambled || e.yielded || e.locked || e.revenge || e.revengeHost || e.doorGuard || e.exiledKing || e.pack || e.caveGuard) return false;
        return true;
    }
    function markGambled(entityId) { const e = gambleEnt(entityId); if (e) e.gambled = 1; }
    function markGambledAway(entityId) { const e = gambleEnt(entityId); if (e) { e.gambled = 1; e.yielded = 1; } }

    /* ---------- ⚡ 碾压秒杀：Lv.差够远 + 这一型正面打赢过一次 → 踩上直接收尸，不弹卡牌界面 ----------
       开关默认关（设置面板记忆）。豁免面：领袖/王/复仇体/复仇宿主/还压着结界的点位/守门的镇洞妖/📣 搬来的援兵一律照常开战。
       账必须和打一场结清得一样：点位清除、分档额度、经验、卡掉落、🎴 讨回、补员刷新，
       唯独不记 ms.kills——否则「斩满三只」的委托会被一键刷穿 */
    const CRUSH_LV_GAP = 8;
    function canCrush(e) {
        if (!GAME.crushEnabled || !e || e.kind !== "enemy" || e.caveGuard) return false;
        if (e.unique || e.locked || e.revengeHost || e.revengeId || e.doorGuard) return false;
        /* 📣 援兵不在此列：它搬兵就是为了让你拔剑，一脚踩过等于这一嗓子白喊 */
        if (e.back) return false;
        if (S.pending || GAME.battleActive || GAME.busy) return false;
        const def = enemyDef(e.enemyId);
        if (!def || def.unique) return false;
        if (!(GAME.defeatedNormal || []).includes(def.id)) return false;
        const lv = Number(GAME.player && GAME.player.level) || 1;
        const floor = (def.lvlRange && Number(def.lvlRange[0])) || 1;
        return lv >= floor + CRUSH_LV_GAP;
    }

    /* ---------- 📣 临死一嗓子：被碾之前有概率把同族喊来（作者 2026-10-19 拍的玩法，2026-10-20 加码） ----------
       本体照旧被碾过去——那一嗓子不救命。代价全在它喊来的那几只身上：那些不吃 ⚡、面板比同族硬一截
       （倍数在 battle 的 BACK_MUL 那一处），落点在尸体四周 1~2 格，玩家再迈一步就撞进一场真打。
       三道诚实闸——
         ① 每一只救兵都先过 quotaLeft 再落点，吃的是这一界这一档的终身额度，与地形怪、trickle 补刷同一本账；
            于是"一路碾过去"最多把这一档提前猎尽，不会变成刷不完的 XP 机；
         ② 四周一个落脚格都找不到（或额度已尽）就整句不说——不许喊了人却没人来；
         ③ 旗标写在点位记录上、跟着存档走——不许"退出本界再进来，它就变回一脚能踩的"，那是给人留绕开这一手的后门。 */
    const CRUSH_CALL_RATE = 0.2;      /* 五只里有一只肯张嘴 */
    const CRUSH_CALL_MAX = 2;         /* 一嗓子最多喊来两只（与补刷那一趟的 MAX_ROAM 同一族量级） */

    /* 救兵落点：以尸体那一格为圆心、曼哈顿 1~2 格的那一圈。
       要能走、不叠在任何活物身上（含玩家自己脚下那格——贴着脸刷等于下一帧再碾一次，那是自锁回路不是玩法） */
    function findBackupCell(map, ents, cx, cy) {
        const px = Math.floor(S.player.x / M.TILE), py = Math.floor(S.player.y / M.TILE);
        const ring = [];
        for (let d = 1; d <= 2; d++) {
            for (let y = cy - d; y <= cy + d; y++) {
                for (let x = cx - d; x <= cx + d; x++) {
                    if (Math.abs(x - cx) + Math.abs(y - cy) !== d) continue;
                    ring.push({ x, y });
                }
            }
        }
        for (let i = ring.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const t = ring[i]; ring[i] = ring[j]; ring[j] = t;
        }
        const free = ring.find((c) => c.x >= 1 && c.y >= 1 && c.x < M.MAP_W - 1 && c.y < M.MAP_H - 1
            && !(c.x === px && c.y === py)
            && M.canWalk(map.grid, c.x, c.y)
            && !ents.some((e) => Math.floor(e.x / M.TILE) === c.x && Math.floor(e.y / M.TILE) === c.y));
        return free || null;
    }

    /* 喊来几只：只认吃额度的那三档（normal／demon／captain）——领袖与王不归这里管，
       它们本来就被 canCrush 挡在门外，不该由"救兵"这条路绕回战场 */
    function callBackup(st, dead, def) {
        if (!dead || !def || !S.map) return 0;
        const tier = dead.tier;
        if (!Object.prototype.hasOwnProperty.call(roamQuota(S.zid), tier)) return 0;
        if (Math.random() >= CRUSH_CALL_RATE) return 0;
        const cx = Math.floor(dead.x / M.TILE), cy = Math.floor(dead.y / M.TILE);
        let n = 0;
        while (n < CRUSH_CALL_MAX) {
            const onField = S.ents.filter((e) => e.kind === "enemy" && !e.unique && !e.doorGuard && e.tier === tier).length;
            if (quotaLeft(st, tier, onField, S.zid) <= 0) break;
            const cell = findBackupCell(S.map, S.ents, cx, cy);
            if (!cell) break;
            const rec = { id: nextRoamId(st, S.ents), tier, enemyId: def.id, x: cell.x, y: cell.y, back: 1 };
            st.roam.push(rec);
            S.ents.push(makeRoam(rec, def));
            n++;
        }
        return n;
    }

    function resolveCrush(e, ts, terrain) {
        const def = enemyDef(e.enemyId);
        sfx("hit");
        addFx(e.x, e.y, "#fbbf24", 110, 520, 5, ts);
        /* 地图实体没有战斗卡可锚：死亡画面由上面那圈扩散光环负责，声音直发；
           不再借战斗层的 fx 总线递一个认不出的假锚点（那条路只会落空） */
        sfx("death");
        if (root.GameFx) root.GameFx.dirty("enemies");
        const st = chapterState(S.zid);
        const ri = st.roam.findIndex((r) => r.id === e.id);
        if (ri >= 0) st.roam.splice(ri, 1);
        else if (st.cleared.indexOf(e.id) === -1) st.cleared.push(e.id);
        /* 🎴 赃卡照讨：它捡走的账不因秒杀而烂掉 */
        if (st.thief.length) {
            const debts = st.thief.filter((t) => t.entId === e.id);
            if (debts.length) {
                st.thief = st.thief.filter((t) => t.entId !== e.id);
                debts.forEach((t) => returnStolenCard(t, `从${e.label || def.name}的遗骸旁`));
            }
        }
        const i = S.ents.indexOf(e);
        const dead = i >= 0 ? S.ents.splice(i, 1)[0] : null;
        if (dead) {
            const onField = S.ents.filter((x) => x.kind === "enemy" && !x.unique && !x.doorGuard && x.tier === dead.tier).length;
            bumpTierQuota(st, dead, onField, S.zid);
        }
        /* 先喊人、再报账：calledBy 只数**真落地的**救兵，一只都刷不出来时下面那句 📣 整句不说 */
        const calledBy = callBackup(st, dead, def);
        if (def.expReward && root.gainExp) root.gainExp(def.expReward);
        if (root.addStat) root.addStat("kills", 1);
        /* 卡掉落与正常击杀同一口径（白/蓝档；妖 8%、队长 25%）；浅拷贝即可，rollCardDrop 只读 */
        if (root.rollCardDrop) {
            const drop = root.rollCardDrop(Object.assign({}, def));
            if (drop) {
                GAME.unlockedCards.push(JSON.parse(JSON.stringify(drop)));   // 与 battle 的 deepClone 同义：每张是独立实例
                if (root.GameLog) GameLog.push(`掉落卡牌：【${drop.name}】（${drop.rarityName}）`, "success");
                if (root.GameFx) root.GameFx.dirty("collection");
            }
        }
        if (calledBy > 0) {
            /* 碾压本来不播遭遇音，这一嗓子得补上那一声：来人了，只是没人拦得住你 */
            sfx("encounter");
            addFx(dead.x, dead.y, "#f97316", 30, 460, 3, ts);
            if (root.GameLog) GameLog.push("📣 " + M.crushCallLine(dead.tier, { label: dead.label || def.name, n: calledBy }), "warning");
        }
        if (root.GameLog) GameLog.push(`⚡ 以绝对压制碾过【${def.name}】——这种对手你已斩杀过太多，不必再拔剑。`, "success", { toast: true });
        refreshEntities(S.zid);
        /* 补给照掉：额度在 onBattleResolved 里由 st.kills 驱动，不增它就不会因秒杀多发一份 */
        if (dead && !dead.roam) rollDrop(dead);
        /* 脚下的地不豁免：省着走的动机不能因秒杀还成立而崩掉 */
        if (terrain && terrain.status && root.applyStatus) {
            root.applyStatus(GAME.player, terrain.status, Number(terrain.dur) || 1, { percent: Number(terrain.percent) || 0 }, { fresh: true });
            if (root.GameLog) GameLog.push(`🌿 「${terrain.label}」还缠在你身上。`, "warning");
            if (GAME.player.hp <= 0) terrainCollapse(terrain);
        }
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    /* 宝箱必出一张卡：白 50 / 蓝 35 / 紫 12 / 橙 3，野怪不再白给，寻宝才有开盲盒的期待 */
    function chestCardRarity() {
        const r = Math.random();
        const rolled = r < 0.5 ? "white" : r < 0.85 ? "blue" : r < 0.97 ? "purple" : "orange";
        /* 稀有度门槛在 roll 之后折算：紫/橙要 Lv.10/16，前期开箱只会开出前期用得上的牌 */
        return root.gateRarity ? root.gateRarity(rolled) : rolled;
    }

    /* ---------- 🍑 果树：走图顺手就有的轻松互动 ----------
       不挑时机（踩过即得，同 chest/herb 那一档）、不烧道具、不进弹窗——给的是最便宜的一档彩头：
       一小口回血（GROVE_HEAL）外加一张蓝卡折成的蓝碎片（发放走 applyItemReward 的 card 口，与宝箱同一本账）。
       配额循泉眼先例：界内计数（chapterState(zid).groves）、封顶 GROVE_QUOTA、读档夹在 0..GROVE_QUOTA。
       本函数不做任何数值决策——一切发放走 applyItemReward 与 grantRandomShard 既有口 */
    function pickGrove(e, ts) {
        const st = chapterState(S.zid);
        /* 配额已满：果树还站着，只是不再响——只提示不发放，避免每帧弹一次 */
        if (st.groves >= M.GROVE_QUOTA) {
            e.groveHush = true;
            if (root.GameLog) GameLog.push("🍑 今年的果子摘完了，这棵树也就是看看。", "info");
            S.lockUntil = ts + 350;
            updateHud(true);
            if (root.saveGame) root.saveGame(true);
            return;
        }
        st.groves++;
        e.groveHush = true;
        addFx(e.x, e.y, "#f472b6", 60, 560, 3, ts);
        sfx("pick");
        const parts = root.applyItemReward ? root.applyItemReward({ healPercent: M.GROVE_HEAL, card: "blue" }) : [];
        if (root.GameLog) GameLog.push(
            "🍑 摇下几只果子：" + (parts.length ? parts.join("，") : "你摘到了补给") +
            `（这一界还能摇 ${M.GROVE_QUOTA - st.groves} 回）`, "success");
        S.lockUntil = ts + 350;
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    function consume(e, title, ts) {
        chapterState(S.zid).opened.push(e.id);
        S.ents.splice(S.ents.indexOf(e), 1);
        addFx(e.x, e.y, e.kind === "chest" ? "#fbbf24" : "#4ade80", 80, 650, 4, ts);
        sfx(e.kind === "chest" ? "chest" : e.kind === "shrine" ? "rest" : "pick");
        const reward = Object.assign({}, e.reward || {});
        if (e.kind === "chest" && !reward.card) reward.card = chestCardRarity();
        /* 🌾 灰肥：本界烧过的地段化成的灰养肥了这一株——加在 HERB_HEAL_PERCENT 上走同一条回血口，
           不另开奖励通道。灰的厚度读既有账 st.burned（不新增存档字段），换界各算各的 */
        let ashCells = 0, ashBonus = 0;
        if (e.kind === "herb") {
            ashCells = (chapterState(S.zid).burned || []).length;
            ashBonus = TR.ashHealBonus(ashCells);
            if (ashBonus > 0) reward.healPercent = Number(TR.HERB_HEAL_PERCENT) + ashBonus;
        }
        const parts = root.applyItemReward ? root.applyItemReward(reward) : [];
        /* C 的反制手：篝火的炊烟与药草的气味都能压住瘴性，但压不住泥泞——那是地的问题，不是身上的伤 */
        if (e.kind === "shrine" || e.kind === "herb") {
            grantWard(ts);
            parts.push(`🧤 驱瘴 ${Math.round(TR.WARD_MS / 1000)} 秒（瘴草与毒沼近期内伤不了你，泥泞照旧打滑）`);
        }
        /* 🔥 篝火歇脚：这一界的气力一次回满，力竭与步行零头一起清掉（与 🍘 干粮同一口）
           ——歇火不单是驱瘴那一件事，脚力也该在这一坐里还回来 */
        if (e.kind === "shrine" && stamLeft() < M.STAM_MAX) {
            refillStamina();
            parts.push(`🏃 气力回满（${M.STAM_MAX} 点）`);
        }
        /* 物产是地里长出来的药食，药效比炊烟长：驱瘴一停就换成「照疼，但只吃三成」，直到 40 秒耗尽 */
        if (e.kind === "herb") {
            grantResist(ts);
            parts.push(`🍃 抗瘴 ${Math.round(TR.RESIST_MS / 1000)} 秒（驱瘴过后，地段伤害只吃 ×${TR.RESIST_MUL}）`);
            if (ashBonus > 0) {
                parts.push(`🌾 灰肥 +${Math.round(ashBonus * 100)}%（这一界烧过 ${ashCells} 格，灰养了这一茬）`);
            }
        }
        /* 采药委托只数接单之后亲手采下的株数：接单前采的存货不算交付，形态在接那一刻就定死 */
        if (e.kind === "herb") {
            const q = chapterState(S.zid);
            const pr = M.produceOf(S.zid);
            const need = (root.GameNpcTalk && root.GameNpcTalk.QUEST_NEED) || 3;
            if (q.keyQuest === 1 && q.questKind === "herb" && (q.herbQuest || 0) < need) {
                q.herbQuest = (q.herbQuest || 0) + 1;
                parts.push(`${pr.emoji} 复命存货 ${q.herbQuest}/${need}`);
            }
        }
        if (root.GameLog) GameLog.push(title + "：" + (parts.length ? parts.join("，") : "你获得了补给"), e.kind === "chest" ? "purple" : "success");
        S.lockUntil = ts + 350;
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    /* 已解锁道具再拾（灯满十盏、跑鞋已到手）就地化作补给：气血与灵力各回 8% */
    /* ---------- 🎒 行囊（跨章背包）：第一阶段只装 🍘 行路干粮 ----------
       跨章的是**干粮本身**，不是它要还的那口气：气力 `stam` 仍旧是界内账（进一界给满、出界不带走，
       与 👟 鞋、🎣 钓、🔥 火同族）。所以这一手唯一的甜头是"择界而食"——前几界跑得省、剩下的饼
       带进终章那张最大的图。行囊不在 mapState 里（那是一界一片山野），挂在 GAME 上跟着整局走，
       与 stats／rewardPity 同族；上限读 mapdata 的 SNACK_CAP，别处不许再写一个数。 */
    function bagCount() { return (GAME.bag && Number(GAME.bag.snack)) || 0; }
    /* 收一枚：塞得下才收，收不下回 false（由调用方落到"就地化暖意"那条老兜底） */
    function bagAdd() {
        if (!GAME.bag || typeof GAME.bag.snack !== "number") GAME.bag = Object.assign({ snack: 0, letter: 0 }, GAME.bag || {});
        if (GAME.bag.snack >= M.SNACK_CAP) return false;
        GAME.bag.snack++;
        return true;
    }
    /* 📨 请战帖：与 🍘 同一本行囊账、同一套"塞得下才收"，只是换掉的那一口不在这一界——
       它换的是"下一仗挑哪一位"，所以用出去的那只手在 battle.js 的 `startBattleNamed`（那里才有名册）。
       这里只管收与数，别处不许再写第二个上限（LETTER_CAP 住在 mapdata）。 */
    function letterCount() { return (GAME.bag && Number(GAME.bag.letter)) || 0; }
    function letterAdd() {
        if (!GAME.bag || typeof GAME.bag.letter !== "number") GAME.bag = Object.assign({ snack: 0, letter: 0 }, GAME.bag || {});
        if (GAME.bag.letter >= M.LETTER_CAP) return false;
        GAME.bag.letter++;
        return true;
    }
    /* 🍘 吃一枚：还的是**这一界**的气力。三种结果如实报出去，由 ui.js 念——它不读第二遍账。
       ① empty＝行囊空（按钮本就不该露脸，真被点了也只回一句话）；
       ② full＝气力还满着——**不扣**，一枚干粮换不回一口气就别浪费（行囊里的饼放不坏）。 */
    function eatSnack() {
        if (inCave()) return "cave";
        if (bagCount() <= 0) return "empty";
        const st = chapterState(S.zid);
        if (st.stam >= M.STAM_MAX) return "full";
        GAME.bag.snack--;
        refillStamina();
        if (root.GameLog) GameLog.push(String(M.SNACK.eat).replace("{max}", M.STAM_MAX), "purple", { toast: true });
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
        return "ok";
    }

    /* 🧾 背包查看面板的唯一只读口：ui.js 只把这份清单画出来，不许另抄一本账。
       两本账分开摆——scope:"run" 是跨章行囊（GAME.bag，跟着整局走），
       scope:"chapter" 是本界随身（chapterState().inv，出界即清）。
       脸与名一律经 entView 现读 mapdata 真源，工具缺配置时它自己回落到通用名；
       这里只数数，不做任何扣账／判定——吃一枚仍然只有 eatSnack 一处决策。 */
    function bagView() {
        const st = chapterState(S.zid);
        const inv = (st && st.inv) || {};
        const nz = (v) => Math.max(0, Number(v) || 0);
        const face = (item) => {
            const v = entView({ kind: "item", item: item }, null, S.zid);
            return { emoji: v.emoji || "", name: v.label || "" };
        };
        const sn = face("snack"), lt = face("letter"), lp = face("lamp");
        const fe = face("ferry"), ch = face("chisel"), sw = face("saw");
        const barrier = M.barrierOf(S.zid);
        const stacks = root.shardStacks ? root.shardStacks() : [];
        return {
            zid: S.zid,
            items: [
                { scope: "run", key: "snack", emoji: sn.emoji, name: sn.name,
                    count: bagCount(), cap: M.SNACK_CAP, hint: M.SNACK.hint },
                { scope: "run", key: "letter", emoji: lt.emoji, name: lt.name,
                    count: letterCount(), cap: M.LETTER_CAP, hint: M.LETTER.hint },
                { scope: "chapter", key: "lamp", emoji: lp.emoji, name: lp.name,
                    count: nz(inv.lamp), cap: M.LAMP_CAP,
                    hint: "神社借来的香火，只在这一界照得开妖雾；出了地界自灭。" },
                { scope: "chapter", key: "key", emoji: "🗝️", name: "铜生肖钥",
                    count: nz(inv.key), cap: 0,
                    hint: "替本界生肖村民办完委托才拿到，一把钥开一道妖洞石封。" },
                { scope: "chapter", key: "ferry", emoji: fe.emoji, name: fe.name,
                    count: nz(inv.ferry), cap: 1,
                    hint: (barrier && barrier.hint) || "本章闸口的开路具；到闸口交互才消耗，没它也能绕缺口走。" },
                { scope: "chapter", key: "chisel", emoji: ch.emoji, name: ch.name,
                    count: nz(inv.chisel), cap: 1,
                    hint: (M.CHISEL && M.CHISEL.hint) || "砸开岩障的那一柄，用在这界就留在这界。" },
                { scope: "chapter", key: "saw", emoji: sw.emoji, name: sw.name,
                    count: nz(inv.saw), cap: 1,
                    hint: (M.SAW && M.SAW.hint) || "锯湿柴的那把，修筏时不会消耗。" }
            ],
            extras: [
                { key: "compass", emoji: "🧭", name: "罗盘", owned: GAME.compass === true,
                    note: "整局永久：赢下罗盘匠那场猜拳才到手，有小地图。" },
                { key: "shards", emoji: "💎", name: "碎片", owned: stacks.length > 0,
                    count: stacks.reduce((a, s) => a + (Number(s && s.count) || 0), 0),
                    kinds: stacks.length, note: "明细与合成在卡牌管理里，不在这里另开一本账。" }
            ]
        };
    }

    function overflowHeal() {
        const p = GAME.player;
        if (!p || !p.hpMax) return;
        p.hp = Math.min(p.hpMax, p.hp + Math.round(p.hpMax * 0.08));
        p.mp = Math.min(p.mpMax || p.mp, p.mp + Math.round((p.mpMax || 0) * 0.08));
    }

    /* 本界风物：拾起即耗尽，五只手全部走现成结算件，不在这条链上新增机制。
       返回的那一句要如实说清"发生了什么"——包括这一手在本处落空、改发补给的情形 */
    function grantProp(p, ts) {
        if (p.effect === "swift") {
            grantSwift(ts, p.ms, p.mult);
            return `脚下立时一轻：移速 ×${p.mult}，约 ${Math.round((Number(p.ms) || 0) / 1000)} 秒，这一段连烂泥也拖不住你。`;
        }
        if (p.effect === "light") {
            const n = revealAroundPlayer(Number(p.radius) || 0);
            if (!n) {
                overflowHeal();
                return "这一界没有妖雾可破（或你已把雾看穿）——它就地化作一团暖意：气血与灵力恢复了些许。";
            }
            return `妖雾被硬生生撑开 ${n} 格，这几格从此不再回雾。`;
        }
        if (p.effect === "burn") {
            /* 先静声问一句烧不烧得起来：走近了才有火可放，落空也要给人补回去 */
            if (!burnPatch({ free: true, quiet: true })) {
                overflowHeal();
                return "脚下没有成片的瘴草可烧——它就地化作一团暖意：气血与灵力恢复了些许。";
            }
            return "它替你放了一把不要钱的火（这一界那三把火一把握着）。";
        }
        if (p.effect === "ward") {
            const ms = Number(p.ms) > 0 ? Number(p.ms) : TR.WARD_MS;
            grantWard(ts, ms);
            return `一口苦辣冲上天灵：${Math.round(ms / 1000)} 秒内这一界的瘴草与毒沼都伤不了你（${TR.KINDS.mire.label}照旧打滑——那是地的问题，不是身上的伤）。`;
        }
        const parts = root.applyItemReward ? root.applyItemReward({
            healPercent: Number(p.healPercent) || 0,
            manaPercent: Number(p.manaPercent) || 0
        }) : [];
        return parts.length ? parts.join("，") : "你获得了补给";
    }

    /* ---------- 神社借物：照妖灯（视野，满 10 盏后拾灯化作补给）；铜生肖钥改由村民委托相授 ---------- */
    /* 🏮 十灯夜行的账（终章专属读这一句）：云渊之暗的层数＝这一界撒下的灯里还没亮起来的盏数。
       分母只数配点撒下的界灯（实体 id 形如 lamp+数字）；战斗掉落的 bonuslamp 不进分母——
       可「已亮」读的是背包盏数，香火本来同类，多烧的不扣王的账。
       这笔账现算不入档：灯拾一盏少一盏本就记在 opened，盏数本就记在 inv.lamp，
       再造一个字段只多一张会漂移的嘴（无灯可量时它读成满暗，方向是帮玩家，不是罚玩家） */
    function lampDimming() {
        const st = chapterState(S.zid);
        const realmLamp = (id) => /^lamp\d+$/.test(String(id));
        const onMap = S.ents.reduce((n, e) => n + (e.item === "lamp" && realmLamp(e.id) ? 1 : 0), 0);
        const total = onMap + (st.opened || []).filter(realmLamp).length;
        const lit = Math.min(Number(st.inv && st.inv.lamp) || 0, total);
        return { lit, total, dark: total - lit };
    }
    function pickItem(e, ts) {
        const st = chapterState(S.zid);
        st.opened.push(e.id);
        S.ents.splice(S.ents.indexOf(e), 1);
        if (e.item === "shoe") {
            addFx(e.x, e.y, "#22d3ee", 120, 800, 6, ts);
            if (!st.shoe) {
                st.shoe = 1;
                GAME.runMode = true;      /* 拾到立刻跑起来，别让人以为捡了个寂寞 */
                sfx("lamp");
                if (root.GameLog) GameLog.push("👟 拾得「疾风跑鞋」！脚下生风，移动快了整整一半——这份轻快只在这一界管用，出了界就得重新找这一界自己的那一双。想慢慢走：点 HUD 右下角的「🏃 奔跑」按钮切回，或直接按住 Shift 临时换一种步态。", "purple");
            } else {
                overflowHeal();
                sfx("pick");
                if (root.GameLog) GameLog.push("👟 这一界还有一双没穿上的跑鞋——你在这儿早已跑得比风快，它就地化作一团暖意：气血与灵力恢复了些许。", "purple");
            }
            S.lockUntil = ts + 350;
            updateHud(true);
            if (root.saveGame) root.saveGame(true);
            return;
        }
        /* 🍘 行路干粮：**先问行囊还有没有一格，再问气力满不满**（2026-10-17 作者「按你的建议」拍板）。
           从前闸门是"气力满着才收进 🎒"，可每章只撒一枚、跑图又必然掉气，那一枚几乎总是就地嚼掉，
           "跨章带得走"等于空转。现在未满也收，吃不吃由玩家点 HUD 那颗 🎒 自己定；
           包里放不下才回到"值不值一口饼"这道老判据——不满→嚼掉救急，满着→化暖意（与第二双 👟 同一套 overflow）。 */
        if (e.item === "snack") {
            addFx(e.x, e.y, "#f59e0b", 120, 800, 6, ts);
            sfx("pick");
            if (bagAdd()) {
                if (root.GameLog) GameLog.push(M.SNACK.carry, "purple", { toast: true });
            } else if (st.stam < M.STAM_MAX) {
                /* 包里放不下，而这一口还顶得上用——别把救急粮糟蹋成 8% 暖意 */
                refillStamina();
                if (root.GameLog) GameLog.push(String(M.SNACK.pick).replace("{max}", M.STAM_MAX), "purple", { toast: true });
            } else {
                overflowHeal();
                if (root.GameLog) GameLog.push(M.SNACK.full, "purple", { toast: true });
            }
            S.lockUntil = ts + 350;
            updateHud(true);
            if (root.saveGame) root.saveGame(true);
            return;
        }
        /* 📨 请战帖：与 🍘 同一条"先问行囊还有没有一格"，但它没有"就地嚼掉"这一支——
           帖换的是一场仗、不是这一界的一口气，包满了就只剩化暖意那一档（与第二双 👟 同一口径）。 */
        if (e.item === "letter") {
            addFx(e.x, e.y, "#ef4444", 120, 800, 6, ts);
            sfx("pick");
            if (letterAdd()) {
                if (root.GameLog) GameLog.push(M.LETTER.carry, "purple", { toast: true });
            } else {
                overflowHeal();
                if (root.GameLog) GameLog.push(String(M.LETTER.full).replace("{cap}", M.LETTER_CAP), "purple", { toast: true });
            }
            S.lockUntil = ts + 350;
            updateHud(true);
            if (root.GameUI && root.GameUI.syncCallout) root.GameUI.syncCallout();
            if (root.saveGame) root.saveGame(true);
            return;
        }
        if (e.item === "prop") {
            const p = M.propOf(S.zid);
            addFx(e.x, e.y, "#a78bfa", 120, 800, 6, ts);
            sfx("lamp");
            if (root.GameLog) GameLog.push(p.emoji + " 拾得「" + p.name + "」——" + grantProp(p, ts), "purple");
            S.lockUntil = ts + 350;
            updateHud(true);
            if (root.saveGame) root.saveGame(true);
            return;
        }
        /* 🚧 障带钥匙：捡到这一刻只入背包，开不开门由闸口那一手决定（见 tryGate） */
        if (e.item === "ferry") {
            const b = M.barrierOf(S.zid);
            addFx(e.x, e.y, "#38bdf8", 120, 800, 6, ts);
            /* 一把钥匙只开一道门：门已架开、或背包里已经躺着一把时，第二件就地化作补给——
               不许出现「岸上停两条船、门还是那道门」的假库存（同 👟 与 🏮 的溢出口径） */
            if (!b || st.gateOpen || st.inv.ferry) {
                overflowHeal();
                sfx("pick");
                if (root.GameLog) GameLog.push(b ? b.overflow
                    : "又一件开路具——那道门那边早已不需要它，它就地化作一团暖意：气血与灵力恢复了些许。", "purple");
            } else {
                st.inv.ferry = 1;
                sfx("lamp");
                /* 🚣 猪界的筏是破的：材质那句「推到渡口这道门就开了」在这一界当下就是假话，
                   拾筏这一刻换成破底那句——账推给修筏人，话推给下一界也不许兑现错 */
                const brokenBoat = S.zid === "pig" && M.BOAT && boatBroken();
                if (root.GameLog) GameLog.push(b.emoji + " 拾得「" + b.name + "」——" + b.hint + "。" +
                    (brokenBoat ? M.BOAT.pick : b.tail), "purple");
            }
            S.lockUntil = ts + 350;
            updateHud(true);
            if (root.saveGame) root.saveGame(true);
            return;
        }
        /* ✂️ 锤凿：未羊的第二件工具。与 📏 云梯两本账（搭完梯照样能砸石），但一次也只揣一套——
           第二套落地就地化作补给，与 ferry／👟／🏮 同一条溢出口径 */
        if (e.item === "chisel") {
            addFx(e.x, e.y, "#38bdf8", 120, 800, 6, ts);
            if (st.inv.chisel) {
                overflowHeal();
                sfx("pick");
                if (root.GameLog && M.CHISEL) GameLog.push(M.CHISEL.overflow, "purple");
            } else {
                st.inv.chisel = 1;
                sfx("lamp");
                if (root.GameLog && M.CHISEL) GameLog.push(M.CHISEL.emoji + " 拾得「" + M.CHISEL.name + "」——" + M.CHISEL.hint + "。" + M.CHISEL.tail, "purple");
            }
            S.lockUntil = ts + 350;
            updateHud(true);
            if (root.saveGame) root.saveGame(true);
            return;
        }
        /* ✂️ 短锯：亥猪的第二件工具。与 🚣 破筏两本账（筏子烂不烂另说），但它不开闸口——
           它的下家是修筏人，锯的账走 carve 那本被拆格册子；第二把落地同 ferry／👟／🏮 溢出 */
        if (e.item === "saw") {
            addFx(e.x, e.y, "#38bdf8", 120, 800, 6, ts);
            if (st.inv.saw) {
                overflowHeal();
                sfx("pick");
                if (root.GameLog && M.SAW) GameLog.push(M.SAW.overflow, "purple");
            } else {
                st.inv.saw = 1;
                sfx("lamp");
                if (root.GameLog && M.SAW) GameLog.push(M.SAW.emoji + " 拾得「" + M.SAW.name + "」——" + M.SAW.hint + "。" + M.SAW.tail, "purple");
            }
            S.lockUntil = ts + 350;
            updateHud(true);
            if (root.saveGame) root.saveGame(true);
            return;
        }
        if (e.item !== "lamp") return;
        addFx(e.x, e.y, "#fbbf24", 120, 800, 6, ts);
        if (st.inv.lamp >= 10) {
            overflowHeal();
            sfx("pick");
            if (root.GameLog) GameLog.push("🏮 灯火已满十盏——多出的香火没再照雾，就地化作一团暖意：气血与灵力恢复了些许。", "purple");
        } else {
            st.inv.lamp++;
            sfx("lamp");
            if (S.zid === "dragon") {
                /* 🏮 十灯夜行：终界的灯拾起这一刻就地亮起——把脚下周围的雾多撑开一圈
                   （与风物「开眼」同写记忆层、同受战败归零，别文案不许承诺永久）；
                   灯账与暗账同句播报：每一盏都在把龙王吞走的那截光讨回来 */
                const d = lampDimming();
                const n = revealAroundPlayer(LAMP_LIT_REVEAL_R);
                if (root.GameLog) GameLog.push("🏮 第 " + d.lit + " 盏就地亮起——"
                    + (n > 0 ? "灯把脚下的妖雾当场撑开一圈；" : "")
                    + (d.dark > 0
                        ? "龙王的云渊之暗薄了一层（尚余 " + d.dark + " 层）。"
                        : "最后一层黑暗也讨尽了——王座上那位，如今只剩一身直立的鳞。"), "purple");
            } else if (root.GameLog) {
                GameLog.push("🏮 拾得「照妖灯」，已是本章第 " + st.inv.lamp + " 盏：灯光撑开一圈，四周亮成一片圆盘，妖雾节节后退。香火离了神坛就不作数，出了本章地界它们会一起熄灭。", "purple");
            }
        }
        S.lockUntil = ts + 350;
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    /* 🤝 箱笼的锁没有钥匙可转、没有仗可绕，账目就写「全灭」：圈里还有活口它就不开，
       拒绝的话也顺手给出第二条路（领头跟前站三秒猜一手）。开闸那一手走 consume 原账：
       opened 账、奖励发放、从图上撤下全是既有的，不新开机制也不新增存档字段。
       （它站在 tryOpenDoor 这一族旁边是刻意的：checkContacts→triggerBattle 之间那段切片
         有「只许一个 return」的护栏盯着接触仲裁，往那中间塞第二个 return 会被判成命中即返） */
    function tryCache(e, ts) {
        if (e.locked) {
            S.lockUntil = ts + 1600;
            addFx(e.x, e.y, "#ef4444", 90, 550, 4, ts);
            sfx("locked");
            if (root.GameLog) GameLog.push("🔒 箱笼被一圈同族守得密实——先把这一圈清干净，或在领头那位跟前站三秒，跟它猜一手。", "info");
            return;
        }
        GAME.stats.packsCleared = (Number(GAME.stats.packsCleared) || 0) + 1;
        consume(e, "🤝 守圈已散，箱笼开了", ts);
    }

    /* ---------- 🕳️ 妖洞门价：一把钥之外，这一界另收一件（表在 mapdata 的 CHAPTER_DOORS） ----------
       四条口径写在这里，别处不再重复：
       ① 缺号（旧档、自改章节、将来的新界）＝只收一把钥，与从前一字不差；
       ② 门永远不许变成死局。lamp／shard 两档**缺货就不收货**：石封原样站着、钥还在兜里，
          当场把「要几盏／几枚、手里有几」念清楚；stam／hp／tool 三档不设门槛——
          这一界本来就没力气了、血低到扣不动、工具已经花在闸口，都退回「那一手免了」，照收那一把钥。
          妖洞是可选内容，这条红线比价码本身重要：宁可免一手，不许锁一门。
       ③ 扣账只走既有读点：灯与气力归 chapterState（拾灯、跑一格、篝火用的是同一本账），
          气血沿用卡面燃命那条算术（`Math.max(1, hp - round(hpMax·percent))`，见 battle.js 的
          hpCostPercent——留 1 点是硬口径，且不走 applyDamage：那一口不在战斗结算链里，
          不该被护盾吃掉、不该引流血、也不该记进「受到敌人伤害」那本统计）；
          碎晶走 GamePlayer.spendTierShards（按档从各卡自己的账上凑，先花枚数最多的那堆），
          工具就是 st.inv.ferry／st.inv.chisel 本尊。
       ④ 零新增存档字段、零新增引擎分支，也不碰奖励对象（mapdata 里 door 那件的 reward 由
          map-engine 钉死）——这一手只改付账那一段。 */
    /* 工具那张脸：闸口钥匙（ferry）读本界障带配置，锤凿与短锯读各自的表。
       申猴的锯与酉鸡的船在账上是同一件 st.inv.ferry（见 chapterState 那段），所以这一句必须现读表，
       写死章名就会出现「账扣了 ferries、脸上写着别的」那种谎 */
    function toolFace(inv, zid) {
        if (inv === "ferry") {
            const b = M.barrierOf(zid);
            return b ? b.emoji + "「" + b.name + "」" : "🚣「渡具」";
        }
        const t = inv === "chisel" ? M.CHISEL : inv === "saw" ? M.SAW : null;
        return t ? t.emoji + "「" + t.name + "」" : "🔧「工具」";
    }
    const shardFace = (tier) => (root.SHARD_NAME && root.SHARD_NAME[tier]) || "碎晶";
    /* 第一次照面要把整份价码念全（从前只念一把钥）：要什么、手里现在有几 */
    function doorPriceSay(price, st, zid) {
        if (!price) return "";
        if (price.kind === "lamp") return `另收 🏮 照妖灯 ${price.n} 盏（手里 ${Number(st.inv.lamp) || 0} 盏）`;
        if (price.kind === "stam") return `另收这一界的全部气力 🏃（还剩 ${stamLeft()} 点，站着会慢慢回）`;
        if (price.kind === "hp") return `另收气血约 ${Math.round(Number(price.percent) * 100)}%（现有 ${GAME.player.hp}/${GAME.player.hpMax}——门下手留一口气，不会把你点死）`;
        if (price.kind === "shard") {
            /* 2026-10-21 起碎片是每张卡自己的：报价要把「会扣哪几张卡的」一并念出来，
               玩家才知道门价啃的是他正攒的那张，还是别的卡的零头 */
            const plan = root.planTierShards ? root.planTierShards(price.tier, price.n) : { enough: false, total: 0, picks: [] };
            if (plan.enough) return `另收 💎 ${shardFace(price.tier)} ${price.n} 枚（手里这一档共 ${plan.total} 枚；会先扣 ${root.shardPickText(plan.picks)}）`;
            return `另收 💎 ${shardFace(price.tier)} ${price.n} 枚（手里这一档只有 ${plan.total} 枚，还差 ${price.n - plan.total} 枚）`;
        }
        if (price.kind === "tool") return `另收本界那件「${toolFace(price.inv, zid)}」1 件（`
            + (st.inv[price.inv] ? "手里正拿着——付了它，这一族的闸口就得绕缺口那一头走" : "手上没有，那一手免了，只收钥") + "）";
        return "";
    }
    /* 收货闸：只有这两档真能把门挡在原地，返回 null＝付得出（或那一手本来就免了） */
    function doorPriceAsk(price, st) {
        if (!price) return null;
        if (price.kind === "lamp") {
            const have = Number(st.inv.lamp) || 0;
            if (have >= price.n) return null;
            return `🕳️ 石封不收货：这一界的门另要 🏮 照妖灯 ${price.n} 盏，你手里只剩 ${have} 盏。灯还在这一界的路上——回去再拾几盏来，钥与珍藏都原样等你。`;
        }
        if (price.kind === "shard") {
            const plan = root.planTierShards ? root.planTierShards(price.tier, price.n) : { enough: false, total: 0, picks: [] };
            if (plan.enough) return null;
            return `🕳️ 石封不收货：这一界的门另要 💎 ${shardFace(price.tier)} ${price.n} 枚，你手里这一档只有 ${plan.total} 枚（还差 ${Math.max(0, price.n - plan.total)} 枚）。碎晶是每张卡自己的——打妖怪与开箱落的就是你正攒的那张；攒够了再来，这一手不硬扣。`;
        }
        return null;
    }
    /* 实付：返回那一句「门收了什么／那一手免了」，由开封那条日志合并播报。
       调用之前必须先过 doorPriceAsk——缺号与免收都在这一手里，不重复那道闸 */
    function payDoorExtra(price, st, zid) {
        if (!price) return "";
        if (price.kind === "lamp") {
            const had = Number(st.inv.lamp) || 0;
            st.inv.lamp = Math.max(0, had - price.n);
            /* 灯尽那一刻与「这一界的气力用完了」同一规格单独说一句（toast:true）：
               视野从圆盘塌回脚下十字，玩家只会当成"这一界雾浓"，想不到是自己刚把最后一盏喂给了门。
               门那一句合并播报只报收了什么，报不了"从此看不见"。
               雾在设置里关着的那一档不报：那一边灯本来就不参与"看得见几格"，报了是假警报 */
            if (fogOn && had > 0 && st.inv.lamp === 0 && root.GameLog) {
                GameLog.push(`🏮 这一界的灯尽数留在了门里——灯光撑开的那一圈塌回脚下 ${DARK_CROSS.length} 格，往后的路得靠记路走。`, "info", { toast: true });
            }
            return `🏮 石封收下 ${price.n} 盏灯，铜纹被照得发亮（这一界还剩 ${st.inv.lamp} 盏——灯光撑开的那一圈跟着收窄，出了本界它们本来也一起熄）`;
        }
        if (price.kind === "stam") {
            if (stamLeft() <= 0) return `🏃 这一界的气力本来就空着，那一手免了`;
            spendStamina(stamLeft());       /* 力竭那一句（含回气与干粮指路）由 spendStamina 自己报，这里不重述 */
            return `🏃 石封把这一界的气力抽了个干净`;
        }
        if (price.kind === "hp") {
            const p = GAME.player;
            const cost = Math.max(1, Math.round((p.hpMax || 1) * Number(price.percent)));
            const before = p.hp;
            p.hp = Math.max(1, p.hp - cost);
            const spent = before - p.hp;
            if (root.GameFx) root.GameFx.dirty("player");
            return spent > 0 ? `🩸 石封咬下一口，气血折了 ${spent} 点（现 ${p.hp}/${p.hpMax}）`
                : `🩸 你只剩一口气，那一口门替你留着`;
        }
        if (price.kind === "shard") {
            const plan = root.spendTierShards ? root.spendTierShards(price.tier, price.n) : null;
            if (!plan) return `💎 ${shardFace(price.tier)}不够，那一手免了`;
            return `💎 石封吞下 ${price.n} 枚${shardFace(price.tier)}（${root.shardPickText(plan.picks)}）`;
        }
        if (price.kind === "tool") {
            if (!st.inv[price.inv]) return `那件「${toolFace(price.inv, zid)}」已经花在别处了，那一手免了`;
            st.inv[price.inv] = 0;
            return `${toolFace(price.inv, zid)} 抵在门闩上——这一族的闸口如今只能绕缺口那一头走`;
        }
        return "";
    }

    /* 🐕 石封后面是一段话、不是一场仗的界：目前只有戌狗一个，返回值就是该播的剧情节点 id。
       命中时这里**不铸守门妖**，于是走的正是下面那条既有的「无 guard ⇒ 当场结清」出口（零新机制）——
       守门账 st.doorGuard 不涨、kills 不涨、不占分档限量也不掷掉落，洞藏与紫橙保底照发。
       ⚠️ 节点 id 带界名（dog_door）：readNodes 是全档单键、跨槽共享，光叫 "door" 会让别的界说漏「你已经读过」。
       ⚠️ 其余十一界一个字没动：正反两把锁在 map-engine 的「🕳️ 戌狗的石封…」与「…余下十一界照旧出守洞妖」。 */
    function doorTaleOf(zid) {
        return zid === "dog" ? "dog_door" : null;
    }

    function tryOpenDoor(e, ts) {
        const st = chapterState(S.zid);
        if (!st.inv.key) {
            S.lockUntil = ts + 1600;
            addFx(e.x, e.y, "#ef4444", 90, 550, 4, ts);
            sfx("locked");
            if (root.GameLog) GameLog.push("🕳️ 洞口石封纹丝不动，中央一个铜纹凹槽——需要「🗝️ 铜生肖钥」。这一界的钥不在路上，在头顶 ❗ 的村民手里：先搭话接下委托，办完回去复命即得。", "info");
            return;
        }
        /* 守洞妖现在就算出来（makeGuard 无副作用）：第一次照面得先报出它的脸，第二次才付钥。
           例外只有 🐕 戌狗：那一界封里是一段话，doorTaleOf 报了节点 id，这里就不铸守门妖的脸 */
        const tale = doorTaleOf(S.zid);
        const guard = tale ? null : makeGuard(e, S.zid);
        const price = M.doorPriceOf(S.zid);
        const say = doorPriceSay(price, st, S.zid);
        /* ---------- ① 先看门，后付钱 ----------
           手里有钥路过妖洞从前是**当场扣一把**，而隔壁 ✂️ 砍树砸石那一格还要弹窗问一句
           「要不要用」——同一台一次性道具两种礼数，钥付错了连个后悔都没有。
           现在第一次照面只把价码与守门的那位念清楚，人还站在原地、钥还在兜里；
           再贴上来第二次才真付。这一笔不进存档：门没破就什么都没发生，重进本界重新照面一次。
           2026-10-21 起那句话要把**整份**价码念全：一把钥之外，这一界另收一件（见 CHAPTER_DOORS），
           只念钥就等于让玩家在第二次贴上来时才发现兜里还差一盏灯。 */
        if (!e.announced) {
            e.announced = true;
            S.lockUntil = ts + 1800;
            addFx(e.x, e.y, "#c084fc", 100, 650, 4, ts);
            sfx("locked");
            const extra = say ? `除此之外，${say}。` : "";
            const cave = root.CaveLore && root.CaveLore.of ? root.CaveLore.of(S.zid) : null;
            const caveLead = cave ? `【${cave.name}】\n「${cave.inscription}」\n` : "";
            if (root.GameLog) GameLog.push(caveLead + (guard
                ? `🕳️ 石封上的铜纹认得你手里那把「🗝️ 铜生肖钥」：一把钥换一次开封。${extra}先讲好价钱——碎封那一刻守在洞口的会是 ${guard.label}，宝物就在它身后的黑暗里。再贴上来一次，这一手的账就付出去了。`
                : `🕳️ 石封上的铜纹认得你手里那把「🗝️ 铜生肖钥」：一把钥换一次开封。${extra}${tale
                    ? "这一界的封里没有妖气，倒像有一句人在里头等着——再贴上来一次，账一付就听得见。"
                    : "洞里亮闪闪的珍藏就在身后——这一界没有守在洞口的妖，再贴上来一次，账一付就归你。"}`), "info", { toast: true });
            updateHud(true);
            return;
        }
        /* 缺货那一手：不收货、不扣钥，石封原样站着（妖洞永远不许变成死局，见上面②） */
        const short = doorPriceAsk(price, st);
        if (short) {
            S.lockUntil = ts + 1800;
            addFx(e.x, e.y, "#ef4444", 90, 550, 4, ts);
            sfx("locked");
            if (root.GameLog) GameLog.push(short, "info", { toast: true });
            updateHud(true);
            return;
        }
        /* 钥匙付的是开封这一手：洞里的珍藏由守在洞口的镇洞妖看押，打赢才结清（见 onBattleResolved） */
        st.inv.key--;
        const paid = payDoorExtra(price, st, S.zid);
        e.broken = true;
        if (!tale && st.doorGuard.indexOf(e.id) === -1) st.doorGuard.push(e.id);   /* 🐕 走「一段话」的那一界不欠这一仗，账上就不许记这一笔（记了 syncDoorGuards 会把妖重新站回来） */
        addFx(e.x, e.y, "#c084fc", 110, 750, 4, ts);
        sfx("doorOpen");
        const toll = paid ? `｜${paid}` : "";
        if (guard) {
            S.ents.push(guard);
            if (root.GameLog) GameLog.push(`🕳️ 石封轰然碎裂${toll}，洞里的妖气顺着碎口涌了出来——一头镇洞妖堵在洞口，宝物就在它身后的黑暗里。先过了它这一关。`, "purple");
        } else {
            /* 没有守门妖的两条路：① 这界没有可用的躯壳或落脚格，② 🐕 戌狗那一界封里本来就是一段话。
               钥匙不能白花，两条都当场把珍藏结清；只有第二条在结清之后把那段话放给玩家听 */
            if (root.GameLog && paid) GameLog.push(`🕳️ 这一界的门价已付：${paid}`, "info");
            claimDoor(e, e.id, tale ? "🕳️ 石封轰然碎裂，洞里亮闪闪的珍藏露了出来——黑暗里还有一句人在等着：" : "🕳️ 石封轰然碎裂，洞里却不见妖影——亮闪闪的珍藏露了出来：");
            /* 🐕 这段话与结清同帧起：isPlaying 冻住的是整块 step（见 step 开头那两句 inputBlocked），
               所以账必须先落完——玩家把窗一关（空格可跳），洞口已经空了，不存在第二次照面 */
            if (tale && root.StoryEngine && root.StoryEngine.nodes && root.StoryEngine.nodes[tale]) root.StoryEngine.play(tale);
        }
        S.lockUntil = ts + 600;
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    /* ---------- 🚧 闸口：这一族门禁的开关 ----------
       两条口径写在这里，别处不再重复：
       ① 架开的门属于**这一界**——st.gateOpen 是一记 0/1，出了本界不跟着走，下一界的闸口得另找一把钥匙；
       ② 拒绝的那一刻必须把绕行讲清楚（缺口在闸口哪一侧）。这道门永远不是死局：
          生成器是在闸口闭合的那张图上验的连通，缺口走得通是几何事实，不是这一轮的运气。
       所以玩家看到的从来不是「此路不通」，而是「付一把钥匙的账，或者多走几十步」。
       每一句字都取自 BARRIER_PROSE（水/岩/树各一套），这里只填两个现场量：钥匙的脸与名、缺口在哪一侧。 */
    /* ---------- 🚣 亥猪的破筏：筏子在手上也架不开门，除非修筏人数过木头 ----------
       判据全是现读：这一片标了几根修筏木（map.boatTotal）、筏修没修（st.boatQuest 走到 2）。
       一片树都没标时筏子不烂——链条宁可不成立，也不许立一位永远交不了差的修筏人。 */
    function boatBroken() {
        if (S.zid !== "pig" || !S.map || !S.map.river || !S.map.boatTotal) return false;
        return chapterState(S.zid).boatQuest !== 2;
    }
    function tryGate(e, ts) {
        const st = chapterState(S.zid);
        const river = S.map && S.map.river;
        const b = M.barrierOf(S.zid);
        if (!river || !b) return;                       /* 这一界没有障带：闸口本不该存在，出现了也不收货 */
        if (st.gateOpen) { e.open = true; return; }
        const key = b.emoji + "「" + b.name + "」";
        if (!st.inv.ferry) {
            S.lockUntil = ts + 1800;
            addFx(e.x, e.y, "#ef4444", 90, 550, 4, ts);
            sfx("locked");
            const side = "从" + b.gateName +
                (river.fordSide === "up" ? "往北（小地图上方）" : "往南（小地图下方）");
            if (root.GameLog) GameLog.push(b.deny.replace("{key}", key).replace("{side}", side), "info");
            updateHud(true);
            return;
        }
        /* 🚣 筏子在手却烂着：这一句只教一件事——去寻亥厨子，把账数给他 */
        if (boatBroken()) {
            S.lockUntil = ts + 1800;
            addFx(e.x, e.y, "#ef4444", 90, 550, 4, ts);
            sfx("locked");
            const side2 = "从" + b.gateName +
                (river.fordSide === "up" ? "往北（小地图上方）" : "往南（小地图下方）");
            if (root.GameLog && M.BOAT) GameLog.push(M.BOAT.deny
                .replace("{trees}", S.map.boatTotal).replace("{side}", side2), "info");
            updateHud(true);
            return;
        }
        st.inv.ferry = 0;
        st.gateOpen = 1;
        e.open = true;
        river.gate.forEach((i) => { S.map.grid[i] = M.T.PATH; });
        /* 渡口把水格原地改成了 PATH：水深这本账当场重扫一趟（与 waterBlobs 不缓存引用同一条理由） */
        S.map.depth = depthPass(S.map.grid);
        addFx(e.x, e.y, "#38bdf8", 140, 850, 5, ts);
        sfx("doorOpen");
        if (root.GameLog) GameLog.push(b.opened.replace("{key}", key), "purple");
        S.lockUntil = ts + 600;
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    /* ---------- ✂️ 砍树砸石：一次性道具，用不用由玩家当场点头 ----------
       与 ✊ 那副弹窗的差别是刻意的：这一只关得掉——关＝先不锯，这不是卡链的死账，
       走开一步再回来它才问下一轮（carveHush 挂法与搭话沉默同一口径，不落存档）。
       弹窗里那个 {detour} 读的是生成器当场量的绕行步数（实体随图带上来），不开口编数。
       空手那一句走 tryGate 的节流口径：1.8 秒接触锁，一次触碰只说一句。 */
    /* 🧩 刻文认得兽话（2026-10-26）：这一界那道缺口本就是带它的那一只领你认下的，
       听过它开口（它自己那一格里真存着原文）才多出一行译文，没听过照旧一个字不少。
       槽序取第一句（引路那句排在最前），端的是册子里的原文，这里不拼第二遍；
       数字只读实体随图带上来的实量绕行步数。挂法循 ashTail 那条先例：对不上就整行不留 */
    function carveEcho(e) {
        const rule = M.CARVE_ECHO && M.CARVE_ECHO[e.material];
        if (!rule) return "";
        const b = M.beastOfBand ? M.beastOfBand(rule.band) : null;
        if (!b) return "";
        const rec = chapterState(S.zid).heardBeasts[b.key];
        if (!rec) return "";
        const quote = M.BEAST_HEARD_SLOTS.map((s) => rec[s]).filter((t) => t)[0];
        if (!quote) return "";
        return " " + rule.line.replace("{emoji}", b.emoji).replace("{label}", b.label)
            .replace("{quote}", quote).replace("{detour}", e.detour || 0);
    }
    function tryCarve(e, ts) {
        if (S.pendingCarve) return;
        if (S.pendingLetter) return;     /* 💢📨 复仇体那一问挂在同一副架子上：两问不许叠一屏 */
        const st = chapterState(S.zid);
        const p = M.CARVE_PROSE && M.CARVE_PROSE[e.material];
        if (!p) return;
        const isSaw = p.tool === "ferry";
        const b = isSaw ? M.barrierOf(S.zid) : null;
        const TOOL_NAMES = { chisel: M.CHISEL || { emoji: "⛏️", name: "锤凿" }, saw: M.SAW || { emoji: "✂️", name: "短锯" } };
        const tool = isSaw
            ? (b ? b.emoji + "「" + b.name + "」" : "✂️「短锯」")
            : TOOL_NAMES[p.tool].emoji + "「" + TOOL_NAMES[p.tool].name + "」";
        if (!st.inv[p.tool]) {
            S.lockUntil = ts + 1800;
            /* 光靠 1.8 秒接触锁拦不住「贴站」：砍砸格只能站邻格去问，人一站着不动，
               锁每到期一次就重播一句。与摇头同一口径：说完这句当场噤声，走开一步再回来才说下一句 */
            e.carveHush = true;
            addFx(e.x, e.y, "#ef4444", 90, 550, 4, ts);
            sfx("locked");
            if (root.GameLog) GameLog.push(p.deny.replace("{tool}", tool), "info");
            updateHud(true);
            return;
        }
        const ask = root.GameUI && root.GameUI.askCarve;
        if (!ask) return;
        S.pendingCarve = e;
        /* 弹不动（页面没挂这一副）就等于不作答：账不落、工具不吞，pending 当场收回 */
        if (!ask({ material: e.material, detour: e.detour || 0, tool, title: p.title, yes: p.yes,
                   cost: p.cost, echo: carveEcho(e), body: p.ask.replace("{detour}", e.detour || 0), done: p.done })) {
            S.pendingCarve = null;
        }
    }
    function respondCarve(accept) {
        /* 💢📨 递帖那一问借的是同一副弹窗与同一个收口，先交回它自己那一支，再走砍砸的账 */
        if (S.pendingLetter) { const h = S.pendingLetter; S.pendingLetter = null; respondRevengeLetter(h, accept); return; }
        const e = S.pendingCarve;
        S.pendingCarve = null;
        if (!e) return;                     /* 点完按钮再吃一遍关闭事件、或双击：第二只手没有账 */
        if (!accept) { e.carveHush = true; return; }
        const st = chapterState(S.zid);
        const p = M.CARVE_PROSE && M.CARVE_PROSE[e.material];
        const at = S.ents.indexOf(e);
        /* 弹窗挂着这段时间里什么都可能发生：实体没了、工具没了、表缺号——这一手作废，绝不吃半截账 */
        if (at === -1 || !p || !st.inv[p.tool]) return;
        /* 一刀一账是猴羊的规矩；亥猪的锯挂在 once:false 上——修筏人的账记在木头上，
           锯留在手里去寻下一棵。工具读点仍只有这一个，例外由表说话 */
        if (p.once !== false) st.inv[p.tool] = 0;
        /* 运行时实体揣的是像素坐标：刷格必须走 tileIndex 那把尺（与玩家脚下同口径），
           拿裸像素进 M.idx 会写到数组外的空洞里——格子上那棵树照旧挡路 */
        S.map.grid[tileIndex(e.x, e.y)] = M.T.PATH;
        st.opened.push(e.id);
        S.ents.splice(at, 1);
        addFx(e.x, e.y, "#4ade80", 120, 750, 5, S.lastTs || 0);
        sfx("doorOpen");
        if (root.GameLog) GameLog.push(p.done.replace("{detour}", e.detour || 0), "purple");
        S.lockUntil = (S.lastTs || 0) + 600;
        updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    /* ---------- 生肖村民：走到跟前就搭话（圈比踩点宽一档），说完要走开一步再回来才谈下一轮 ---------- */
    function tryTalkNpc(e, ts) {
        /* 沉默只在对话真正关闭后挂上（open 失败不该白吞一次搭话），解除靠「离开过触发圈」那一手，
           不再挂秒表：秒表要么长到让人以为搭话坏了（旧值 12 秒），要么短到贴着脸反复重播 */
        const ok = root.GameNpcTalk && root.GameNpcTalk.open(e, () => { e.talkHush = true; });
        if (ok) {
            S.lockUntil = ts + 260;
            sfx("npc");
        }
    }

    /* 可搭话提示只回答渲染层一句「此刻说得上话吗」，判定半径与 checkContacts 共用 TALK_DIST，
       免得牌子亮在圈外、或走进圈里却不亮——那正是这次要治的症状换了个表现形式 */
    function talkState(e) {
        if (!e || e.kind !== "npc") return null;
        /* 对话开着的时候不该再举牌：玩家眼里已经是对话框 */
        if (root.GameNpcTalk && root.GameNpcTalk.isTalking()) return null;
        if (Math.hypot(e.x - S.player.x, e.y - S.player.y) > TALK_DIST * M.TILE) return null;
        return e.talkHush ? "hushed" : "ready";
    }

    /* ---------- 击败敌人后的补给掉落 ---------- */
    const DROP_CHANCE = { normal: 0.45, demon: 0.55, captain: 0.7, prince: 1, princess: 1, king: 1 };
    const MAX_FIELD_BONUS = 4;

    /* 从尸体格子向外逐圈找落点：可走、不贴脸、不与其他实体重叠 */
    function findDropCell(gx, gy) {
        const g = S.map.grid;
        const px = Math.floor(S.player.x / M.TILE), py = Math.floor(S.player.y / M.TILE);
        const occupied = S.ents.map((e) => ({ x: Math.floor(e.x / M.TILE), y: Math.floor(e.y / M.TILE) }));
        for (let r = 2; r <= 6; r++) {
            const cands = [];
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
                    const x = gx + dx, y = gy + dy;
                    if (!M.canWalk(g, x, y)) continue;
                    if (Math.abs(x - px) + Math.abs(y - py) < 3) continue;
                    if (occupied.some((o) => Math.abs(o.x - x) + Math.abs(o.y - y) < 3)) continue;
                    cands.push({ x, y });
                }
            }
            if (cands.length) return cands[Math.floor(Math.random() * cands.length)];
        }
        return null;
    }

    function rollDrop(dead) {
        const st = chapterState(S.zid);
        if (Math.random() > (DROP_CHANCE[dead && dead.tier] || 0.45)) return;
        const open = (st.bonus || []).filter((b) => st.opened.indexOf(b.id) === -1);
        if (open.length >= MAX_FIELD_BONUS) return;
        const p = GAME.player;
        const hurt = p && p.hpMax ? p.hp / p.hpMax < 0.55 : false;
        const cell = findDropCell(Math.floor(dead.x / M.TILE), Math.floor(dead.y / M.TILE));
        if (!cell) return;
        /* 视野光圆十盏封顶：封顶后小妖身上不再揣灯，掉落让位给宝箱/篝火 */
        if (st.inv.lamp < 10 && Math.random() < 0.35) {
            const lampEntry = { id: "bonuslamp" + st.kills + "_" + cell.x + "_" + cell.y, kind: "lamp", x: cell.x, y: cell.y, reward: {} };
            st.bonus.push(lampEntry);
            markDrop(makePickup(lampEntry.id, "lamp", {}, lampEntry.x, lampEntry.y), "#fde047");
            if (root.GameLog) GameLog.push("🗺️ 妖尸旁滚落一盏 🏮 照妖灯。", "info");
            if (root.saveGame) root.saveGame(true);
            return;
        }
        const kind = hurt ? (Math.random() < 0.7 ? "shrine" : "chest") : (Math.random() < 0.65 ? "chest" : "shrine");
        const entry = {
            id: "bonus" + st.kills + "_" + cell.x + "_" + cell.y,
            kind, x: cell.x, y: cell.y,
            reward: M.dropReward(st.kills, kind)
        };
        st.bonus.push(entry);
        markDrop(makePickup(entry.id, entry.kind, entry.reward, entry.x, entry.y), kind === "shrine" ? "#4ade80" : "#fbbf24");
        if (root.GameLog) GameLog.push("🗺️ 你在附近的碎石间发现了一个" + (kind === "shrine" ? "篝火" : "宝箱") + "。", "info");
        if (root.saveGame) root.saveGame(true);
    }

    /* 掉落要在地图上看得见，不能只有一行日志：透雾常显由 makePickup 的 dropMark 负责，
       这一手再在落点补一圈涟漪——落点常在你视野外，那一圈是"该往哪儿转身"的那一句 */
    function markDrop(ent, color) {
        S.ents.push(ent);
        addFx(ent.x, ent.y, color, 110, 800, 5, performance.now());
    }

    /* ---------- 🎴 偷卡账本：战败掉的卡被击败你的敌人当场捡走，打倒它原样讨回 ---------- */
    function returnStolenCard(t, reason) {
        if (GAME.cardMap && !GAME.cardMap[t.cardId]) return;   // 卡已从卡池移除（自定义卡被删）：账悄悄核销
        if (root.ensureCardOwned) root.ensureCardOwned(t.cardId, 1, false);
        if (root.GameLog) GameLog.push(`🎴 ${reason}——你捡回了【${t.name || t.cardId}】。`, "info");
    }
    /* 推章等收账场景：本账未讨回的全部当场发还，偷卡绝不跨章悬案 */
    function sweepThief(reason) {
        const st = chapterState(S.zid);
        if (!st.thief.length) return 0;
        const n = st.thief.length;
        st.thief.forEach((t) => returnStolenCard(t, reason));
        st.thief = [];
        return n;
    }
    /* battle.js 在丢卡的同一拍调用；返回捡走它的敌人名字，无地图遭遇（剧情战）返回 null 走旧开箱兜底口径 */
    function noteCardLoss(lost) {
        const enc = GAME.mapEncounter;
        if (!lost || !S.map || !enc || !enc.entityId) return null;
        const ent = S.ents.find((e) => e.id === enc.entityId);
        if (!ent) return null;
        const st = chapterState(S.zid);
        st.thief.push({ entId: ent.id, cardId: lost.id, name: lost.name || "" });
        ent.thief = true;
        return ent.label || "不明妖物";
    }

    /* ---------- 复命开图：王不守门之后，路只由掌柜的委托二推进 ---------- */
    function chapterLeadersFallen(zid) {
        return !root.isKingUnlocked || root.isKingUnlocked(zid);
    }

    /* 换界那一拍的实话：三笔账全现读，一个死值都不抄——
       手里几盏读新界的 st.inv.lamp（灯不跟着过界，chapterState 起手就是那一份初值），
       气力读 M.STAM_MAX 与 stamLeft() 实付的那个数，
       眼下看得清几格读 M.visionRadius：塌到 0 就是脚下那圈十字，格数读 DARK_CROSS.length。
       改 STAM_MAX／LAMP_RADIUS／十字形状，这句话自己跟上，不会与引擎各说一套。
       ⚠️ 雾在设置里关着的那一档（fogOn=false）：灯压根不参与"看得见几格"，
          所以那句跟着改口——不许拿"雾从头漫起"去骗一个本来就看全图的人 */
    function realmChangeSay() {
        const lamp = Number(chapterState(S.zid).inv.lamp) || 0;
        const r = M.visionRadius(S.zid, lamp);
        const stam = stamLeft();
        return `🏮 灯不跟着过界，这一界手里 ${lamp} 盏；🏃 ${stam >= M.STAM_MAX ? `气力回满 ${M.STAM_MAX} 点` : `气力 ${stam}/${M.STAM_MAX} 点`}；`
            + (!fogOn ? "🌫 迷雾那一档在设置里关着，这一界一眼看到边。"
                : `🌫 这一界的雾从头漫起，${r <= 0 ? `眼下只看得清脚下 ${DARK_CROSS.length} 格` : `眼下看得开半径 ${r} 格的一圈`}。`);
    }

    /* 返回推进后的章序；0 = 条件没到（领袖还在），调用方据此决定别把玩家空送到下一张图 */
    function advanceChapter() {
        const from = S.zid;
        if (!chapterLeadersFallen(from)) return 0;
        const st = chapterState(from);
        if (st.passQuest !== 2) st.passQuest = 2;
        /* 王还活着就得有人押着走：他被挪到下一界的路上当过所，本界从此不再见到他 */
        const kingId = from + "_king";
        const kingAlive = !!enemyDef(kingId) && !(GAME.deadUniques || []).includes(kingId);
        if (kingAlive) GAME.wanderingKing = kingId;
        /* 旧图从此回不去：偷卡一类的挂账必须在这里结清（章节单行道） */
        sweepThief("交还路引时，掌柜把人质手里的账一并结清了");
        const idx = root.advanceChapterIndex ? root.advanceChapterIndex() : 0;
        ensure(true);
        /* 章节解锁卡的判据就是游标：游标只在这一拍前进，补发也得跟在同一拍，别等第一场战斗 */
        if (root.grantChapterUnlocks) root.grantChapterUnlocks();
        if (root.GameViews) root.GameViews.sync();
        updateHud(true);
        /* 换界的三笔数两个分支都要说：过所正文只演情绪，灯与气力那两本账它不报 */
        const facts = realmChangeSay();
        if (kingAlive && root.StoryEngine && root.StoryEngine.nodes[`${from}_exile`]) {
            root.StoryEngine.play(`${from}_exile`);
            if (root.GameLog) GameLog.push(facts, "purple", { toast: true });
        } else if (root.GameLog) {
            GameLog.push("📜 路引已换，前头的雾散开一条道。" + facts, "purple", { toast: true });
        }
        if (root.saveGame) root.saveGame(true);
        return idx;
    }

    /* ---------- 与战斗层衔接 ---------- */
    function onBattleResolved(victory, cause) {
        const enc = GAME.mapEncounter;
        const cave = !!(enc && enc.cave);
        const pend = S.pending;
        let dead = null;
        if (enc && pend && enc.entityId === pend.entityId) {
            if (victory) {
                const st = chapterState(S.zid);
                const ri = st.roam.findIndex((r) => r.id === enc.entityId);
                /* 补刷的野怪：记录随尸体消失，点位 id 留给下一只；地形怪才进 cleared */
                if (ri >= 0) st.roam.splice(ri, 1);
                else if (!cave || String(enc.entityId).indexOf("c1_") === 0) st.cleared.push(enc.entityId);
                const i = S.ents.findIndex((e) => e.id === enc.entityId);
                if (i >= 0) dead = S.ents.splice(i, 1)[0];
                /* 🕳️ 镇洞妖倒地，这一洞的珍藏才真正结清：钥匙买的是这一战，不是一段开箱动画 */
                if (dead && dead.doorGuard) claimDoor(dead, dead.doorId, "🕳️ 镇洞妖倒地，洞里再无声息——亮闪闪的珍藏露了出来：");
                /* 🕸️ 诱饵的暗格：这一份礼买的是「被围住还能站着」——补给与紫碎片都走既有的
                   applyItemReward 口，不新开发奖通道；它不算击杀、不进分档额度、也不走 rollDrop */
                if (dead && dead.kind === "trap") {
                    if (root.GameLog) GameLog.push("🕸️ 围上来的妖物倒了一地，饵箱底下那只暗格露了出来：", "purple", { toast: true });
                    if (dead.reward && root.applyItemReward) root.applyItemReward(dead.reward);
                }
                if (dead && !cave && dead.kind !== "trap" && root.GameLog) GameLog.push("🗺️ 该区域的敌人已被清除。", "info");
                /* 🎴 讨回：揍的就是捡走你卡的那只——当场原样归还 */
                if (st.thief.length) {
                    const debts = st.thief.filter((t) => t.entId === enc.entityId);
                    if (debts.length) {
                        st.thief = st.thief.filter((t) => t.entId !== enc.entityId);
                        debts.forEach((t) => returnStolenCard(t, `从${(dead && dead.label) || "它"}的遗骸旁`));
                    }
                }
                /* 王子/公主陨落：妖雾自地界四角溃散——发的是「整章地图从此在你脑子里」，
                   也就是记忆层永久探明；此刻脚下看得清几格照旧归灯，见 visionMask 那支 st.rev */
                if (dead && !st.rev && (dead.tier === "prince" || dead.tier === "princess")) {
                    st.rev = 1;
                    sfx("reveal");
                    addFx(S.player.x, S.player.y, "#fde047", 1500, 1100, 10);
                    if (root.GameLog) GameLog.push("✨ 首领陨落，妖雾自地界四角溃散——这一界的山野已尽入行囊！看得还远不远，问你手里那几盏灯。", "purple");
                }
                /* 🌀 死兜里那位压箱底的账：打赢押在迷宫最深死路那一头的领袖，当场结清 POCKET_REWARD。
                   天然只结一次，不需要任何新的存档字段——unique 死了就再不刷（deadUniques 与 st.cleared 双闸），
                   尸体也已从 S.ents 摘掉，同一个 entity 不可能第二次走进这一支。
                   ⚠️ 刻意**不走** rollDrop：那条通道有 MAX_FIELD_BONUS 的场面闸，额度满了就把这份礼悄悄吞掉，
                      而「绕了一整趟迷宫却什么都没拿到」正是本界药草那批护栏在防的落空不白拿 */
                if (dead && dead.pocket && dead.reward && root.applyItemReward) {
                    const who = dead.tier === "prince" ? "王子" : "公主";
                    const parts = root.applyItemReward(dead.reward);
                    if (root.GameLog) GameLog.push(cave
                        ? `🕳️ ${who}倒在洞窟深处，封在石壁里的东西滚了出来：${parts.length ? parts.join("，") : "只带走一身妖气"}`
                        : `🌀 ${who}倒在死兜尽头，压箱底的东西滚了出来：${parts.length ? parts.join("，") : "你翻遍了那条死路，只带走一身妖气"}`, "purple", { toast: true });
                    if (dead.unique && GAME.deadUniques && GAME.deadUniques.indexOf(dead.enemyId) === -1)
                        GAME.deadUniques.push(dead.enemyId);
                }
            } else if (cause !== "heard") {
                if (cave) {
                    exitCave();
                    S.pending = null;
                    GAME.mapEncounter = null;
                    if (root.GameLog) GameLog.push("🚪 你退回洞外，洞外山野未被迷雾吞没。", "warning", { toast: true });
                    if (root.saveGame) root.saveGame(true);
                    return;
                }
                /* 🕸️ 伏击没打赢：饵还留在原地等下一次，但不许刚被抬回安全点就又踩响——
                   走开一步（checkContacts 的离圈分支）才重新上膛 */
                const trap = S.ents.find((x) => x.id === enc.entityId && x.kind === "trap");
                if (trap) { trap.sprung = false; trap.trapHush = true; }
                collapseToSafe(pend.safeX, pend.safeY);
                /* 战败（逃跑不走此惩罚，battle.js 里 cause 已分流）：视野归零，重走山野 */
                if (cause === "defeat" && refogChapter() && root.GameLog)
                    GameLog.push("🌫️ 败走的冲击让妖雾重新漫过山野——本章已探明的视野归零，只有安全点周围还看得清。", "warning");
            }
            /* 🕯「听他说完」：他不打你了，你也不必被抬回安全点——脚下这片地方是你的，
               点位由 wanderingKing 置空后的重建规则自己抹掉（见 refreshEntities 那支 exiledKing） */
        }
        S.pending = null;
        GAME.mapEncounter = null;
        const stayInChapter = currentMapZid() === S.zid;
        /* 先记账再补员：额度必须在同一拍里算准，否则刚杀掉的那只会被 topUpRoam 原样刷回来。
           🕸️ 诱饵不是野怪：它没有 tier，也不该占「斩满几只」的击杀账 */
        if (dead && !cave && stayInChapter && dead.kind !== "trap") {
            const st = chapterState(S.zid);
            st.kills++;
            const onField = S.ents.filter((e) => e.kind === "enemy" && !e.unique && !e.doorGuard && e.tier === dead.tier).length;
            bumpTierQuota(st, dead, onField, S.zid);
        }
        if (stayInChapter) refreshEntities(S.zid);
        else {
            /* 偷卡不跨章：推章后旧图再也回不去，未讨回的账就地结清 */
            sweepThief("新王座的气浪把赃物震了出来");
            ensure(true);
        }
        /* 换章后是另一片全新地形，旧章的击杀不再掉补给；补刷的野怪只给经验，奖励不跟着通胀；
           镇洞妖的赔率全在那一洞珍藏里，再叠一份击杀掉落就是重复发奖 */
        if (dead && !cave && stayInChapter && !dead.roam && !dead.doorGuard && dead.kind !== "trap") rollDrop(dead);
        if (root.GameViews) root.GameViews.sync();
        updateHud(true);
    }

    /* ---------- 渲染 ---------- */
    function updateCamera(dt) {
        const k = Math.min(1, dt * 7);
        const ww = M.MAP_W * M.TILE, wh = M.MAP_H * M.TILE;
        const G = viewGeom();
        S.cam.x += (S.player.x - S.cam.x) * k;
        S.cam.y += (S.player.y - S.cam.y) * k;
        /* 用可用区延伸钳制：整屏半幅会让贴边的玩家钻到属性/日志浮窗底下（面板是半透明玻璃，看着就是跟丢了） */
        S.cam.x = ww > G.eL + G.eR ? Math.max(G.eL, Math.min(ww - G.eR, S.cam.x)) : ww / 2;
        S.cam.y = wh > G.eT + G.eB ? Math.max(G.eT, Math.min(wh - G.eB, S.cam.y)) : wh / 2;
    }

    function shade(hex, amt) {
        const n = parseInt(hex.slice(1), 16);
        const cl = (v) => Math.max(0, Math.min(255, v));
        return "rgb(" + cl(((n >> 16) & 255) + amt) + "," + cl(((n >> 8) & 255) + amt) + "," + cl((n & 255) + amt) + ")";
    }

    /* ---------- 字形探测：缺 emoji 的系统上 fillText 会静默画成空白（🏺 曾因此变隐形墙）。
       每个字符探测一次并缓存像素量；障碍字画不出来就退化为手绘矢量形，点缀类直接跳过 ---------- */
    const glyphPx = new Map();
    function glyphAlive(ch) {
        let px = glyphPx.get(ch);
        if (px === undefined) {
            try {
                const c = document.createElement("canvas");
                c.width = c.height = 40;
                const x = c.getContext("2d");
                x.font = "32px serif"; x.textAlign = "center"; x.textBaseline = "middle";
                x.fillText(ch, 20, 21);
                const d = x.getImageData(0, 0, 40, 40).data;
                px = 0;
                for (let i = 3; i < d.length; i += 4) if (d[i] > 10) px++;
            } catch (e) {
                px = 9999;   /* node 测试等无真实 canvas 的环境：探针失效视为有字形，走原 emoji 链 */
            }
            glyphPx.set(ch, px);
        }
        return px > 40;
    }
    /* 障碍兜底形：岩 = 灰蓝多边形带阴影面，树 = 针叶三角加树干 */
    function drawBlockerShape(ctx, isRock, cx, cy, s) {
        const h = s / 2;
        if (isRock) {
            ctx.fillStyle = "#94a3b8";
            ctx.beginPath();
            ctx.moveTo(cx - h, cy + h * 0.7); ctx.lineTo(cx - h * 0.5, cy - h * 0.45);
            ctx.lineTo(cx + h * 0.2, cy - h * 0.85); ctx.lineTo(cx + h * 0.85, cy - h * 0.05);
            ctx.lineTo(cx + h * 0.6, cy + h * 0.7); ctx.closePath(); ctx.fill();
            ctx.fillStyle = "rgba(15,23,42,0.35)";
            ctx.beginPath(); ctx.moveTo(cx + h * 0.2, cy - h * 0.85); ctx.lineTo(cx + h * 0.85, cy - h * 0.05);
            ctx.lineTo(cx + h * 0.6, cy + h * 0.7); ctx.closePath(); ctx.fill();
        } else {
            ctx.fillStyle = "#7c4a21";
            ctx.fillRect(cx - s * 0.07, cy + h * 0.3, s * 0.14, h * 0.55);
            ctx.fillStyle = "#2f7d4a";
            ctx.beginPath();
            ctx.moveTo(cx, cy - h * 0.95); ctx.lineTo(cx + h * 0.78, cy + h * 0.38); ctx.lineTo(cx - h * 0.78, cy + h * 0.38);
            ctx.closePath(); ctx.fill();
        }
    }

    /* ---------- ❄️ 冬季封渡的表现（纯表现层：判定、拾取、遇敌一个字都不碰） ----------
       只在季节层推出来的季节是「冬」时画：渡口栈桥压一道积雪 + 一道朱砂封条，造筏的湿柴与渡具同理。
       已架开的渡口不画——桥面已经通了，再压一道封条就是骗人。
       颜色只读 MapMarks.COLORS；不取时钟、不随机，本来就静止，减动效下照旧。
       ⚠️ 判定侧眼下没有「冬季停渡」这回事：这张脸只报「冬天不通」，船照常能用（见 docs/todo.md 的季节条目）。 */
    let seasonNow = null;
    function ferryWinterKind(e) {
        if (!e) return null;
        if (e.kind === "gate") return e.open ? null : "gate";
        if (e.kind === "carve" && e.material === "raftwood") return "raftwood";
        if (e.kind === "item" && e.item === "ferry") return "ferry";
        return null;
    }
    function drawFerryWinter(ctx, e, cx, cy, size) {
        if (seasonNow !== "winter") return false;
        const kind = ferryWinterKind(e);
        if (!kind) return false;
        const K = markColors();
        if (!K || !K.PAPER || !K.CINNABAR) return false;
        const s = Math.max(12, size * 1.15);
        ctx.save();
        const a = typeof ctx.globalAlpha === "number" ? ctx.globalAlpha : 1;
        ctx.globalAlpha = a * 0.92;
        ctx.fillStyle = K.PAPER;
        if (kind === "gate") {
            ctx.fillRect(cx - s * 0.44, cy - s * 0.11, s * 0.88, s * 0.07);          /* 栈桥面上的积雪 */
            [-0.3, 0.3].forEach((dx) => ctx.fillRect(cx + dx * s - s * 0.07, cy - s * 0.35, s * 0.14, s * 0.06));   /* 两根桩的雪帽 */
        } else if (kind === "raftwood") {
            ctx.fillRect(cx - s * 0.38, cy - s * 0.29, s * 0.76, s * 0.07);          /* 上面那根柴的积雪 */
        } else {
            ctx.fillRect(cx - s * 0.3, cy - s * 0.38, s * 0.6, s * 0.08);            /* 渡具顶上的积雪 */
        }
        ctx.globalAlpha = a * 0.9;
        ctx.strokeStyle = K.CINNABAR;
        ctx.lineWidth = Math.max(1.6, s * 0.08);
        ctx.lineCap = "butt";
        ctx.beginPath();
        if (kind === "gate") { ctx.moveTo(cx - s * 0.38, cy + s * 0.16); ctx.lineTo(cx + s * 0.38, cy - s * 0.2); }
        else if (kind === "raftwood") { ctx.moveTo(cx - s * 0.36, cy + s * 0.2); ctx.lineTo(cx + s * 0.36, cy - s * 0.18); }
        else { ctx.moveTo(cx - s * 0.28, cy + s * 0.22); ctx.lineTo(cx + s * 0.28, cy - s * 0.2); }
        ctx.stroke();
        ctx.restore();
        return true;
    }

    function render(ts) {
        const cv = canvasEl();
        if (!cv || !S.viewW) return;
        const ctx = cv.getContext("2d");
        const theme = S.map.theme, T = M.T, g = S.map.grid;
        /* 全屏时世界中心落在红框可用区中心；缩放原点补偿到该中心，
           否则 setTransform 以左上角为原点会把整图推向右下 */
        const G = viewGeom(), vw = G.vw, vh = G.vh, z = G.z;
        const ox = G.cx - S.cam.x, oy = G.cy - S.cam.y;
        const setZoom = () => ctx.setTransform(S.dpr * z, 0, 0, S.dpr * z,
            S.dpr * G.cx * (1 - z), S.dpr * G.cy * (1 - z));
        setZoom();

        ctx.fillStyle = theme.wall;
        ctx.fillRect(G.cx - G.halfW - 8, G.cy - G.halfH - 8, G.halfW * 2 + 16, G.halfH * 2 + 16);

        /* 主题水印：世界边缘外会露出大片底色，让本章 decor 缓缓漂过 */
        ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
        drawBackdropDeco(ctx, theme, vw, vh, ts);
        setZoom();

        const x0 = Math.max(0, Math.floor((S.cam.x - G.halfW) / M.TILE) - 1);
        const x1 = Math.min(M.MAP_W - 1, Math.ceil((S.cam.x + G.halfW) / M.TILE) + 1);
        const y0 = Math.max(0, Math.floor((S.cam.y - G.halfH) / M.TILE) - 1);
        const y1 = Math.min(M.MAP_H - 1, Math.ceil((S.cam.y + G.halfH) / M.TILE) + 1);
        const scenery = root.MapScenery;
        const sceneryFrame = scenery && !inCave() ? {
            zid: S.zid, style: M.sceneryStyleOf(S.zid), motif: M.sceneryMotifOf(S.zid),
            grid: g, width: M.MAP_W, height: M.MAP_H, tile: M.TILE, T: M.T, walkable: M.WALKABLE,
            x0, x1, y0, y1, ox, oy, ts, fov: S.fov, fogOn, airOn: !uiOverMap(),
            /* 天气层刻意只认 frame.reduceMotion、不读全局（scenery.js:1575），所以这里必须显式喂进去，
               否则全局减动效开着时天气粒子照样在动 */
            reduceMotion: reduceMotionOn(),
            /* 水深那张表递给水格手绘层：深浅由它定，表现层不自己另算一本账 */
            depth: (S.map && S.map.depth) || null,
            drywoodId: M.DRYWOOD_ID, drySpots: S.map.drySpots || [], opened: chapterState(S.zid).opened,
            doors: S.ents.filter(e => e.kind === "door").map(e => ({ x: e.x, y: e.y, broken: !!e.broken }))
        } : null;
        /* 冬季封渡那张脸要问「此刻是冬吗」：与季节层读同一只 frame.ts 的钟（MapScenery.seasonOf），
           表现层不另起一只。洞里没有地貌层（sceneryFrame 为 null）就置空，洞里本来也没有渡口。 */
        seasonNow = sceneryFrame && scenery && typeof scenery.seasonOf === "function" ? scenery.seasonOf(sceneryFrame) : null;

        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const t = g[y * M.MAP_W + x];
                const openAbove = walkable(g, x, y - 1);
                /* 边框那一圈是全图唯一「上一格在界外」的墙，而 walkable() 把界外算成 WALL：
                   于是 openAbove 在边框上永远为假——它既不戴墙帽，填色还比走廊两侧的墙暗一档（那 24），
                   玩家看到的是一条走廊笔直通到画面外却走不出去（作者圈过的那张午马截图）。
                   只补边框这一手：哪一侧邻着可走格就叫它朝哪一侧戴帽，内部墙的画法一字不动。 */
                const onFrame = x === 0 || y === 0 || x === M.MAP_W - 1 || y === M.MAP_H - 1;
                const openSide = onFrame && (openAbove || walkable(g, x, y + 1)
                    || walkable(g, x - 1, y) || walkable(g, x + 1, y));
                const jitter = ((x * 31 + y * 17) % 5) - 2;
                let fill;
                if (t === T.WALL) fill = shade(theme.wall, jitter * 2 + ((openAbove || openSide) ? 24 : 0));
                else if (t === T.PATH) fill = shade(theme.path, jitter);
                else if (t === T.WATER) {
                    /* 🌊 水深压出的那层渐变：水洼照旧是平平一片蓝，大图的水心会沉出一块「下得去的水」——那是湖在画面里被读出来的那一截 */
                    const dep = S.map.depth ? S.map.depth[y * M.MAP_W + x] : 0;
                    fill = shade(theme.water, Math.round(10 * Math.sin(ts / 620 + x + y))
                        - (dep >= 4 ? DEEP_SHADE : dep >= 2 ? DEEP_SHADE >> 1 : 0));
                }
                else fill = shade((x + y) % 2 ? theme.floor : theme.floorAlt, jitter);
                ctx.fillStyle = fill;
                ctx.fillRect(x * M.TILE + ox, y * M.TILE + oy, M.TILE, M.TILE);
                /* 地形格先铺一层底色：光看草叶形状分不出哪片有毒，颜色比形状读得快 */
                const hk = TR.kindAt(S.terrain, y * M.MAP_W + x);
                if (hk) {
                    ctx.fillStyle = hk.tint;
                    ctx.fillRect(x * M.TILE + ox, y * M.TILE + oy, M.TILE, M.TILE);
                    /* 底色只说"这片有色"，轮廓才说"这片到哪为止"：只在邻格不是同档的边上描亮线，
                       内部不描，否则整片毒格会糊成一张网反而看不清边界 */
                    const same = (nx, ny) => nx >= 0 && ny >= 0 && nx < M.MAP_W && ny < M.MAP_H
                        && TR.kindAt(S.terrain, ny * M.MAP_W + nx) === hk;
                    const px = x * M.TILE + ox, py = y * M.TILE + oy, s = M.TILE, bw = 3;
                    ctx.fillStyle = hk.mark;
                    if (!same(x - 1, y)) ctx.fillRect(px, py, bw, s);
                    if (!same(x + 1, y)) ctx.fillRect(px + s - bw, py, bw, s);
                    if (!same(x, y - 1)) ctx.fillRect(px, py, s, bw);
                    if (!same(x, y + 1)) ctx.fillRect(px, py + s - bw, s, bw);
                }
                if (t === T.WALL && (openAbove || openSide)) {
                    /* 帽贴在「与可走格共用的那条边」上：既有那一句（上一格可走 → 顶上 6px）本来就是这条规则，
                       边框只是缺了朝图心那一侧的三手。仍用同一个 theme.wallTop，不新增颜色 */
                    const px = x * M.TILE + ox, py = y * M.TILE + oy, s = M.TILE, cap = 6;
                    ctx.fillStyle = theme.wallTop;
                    if (openAbove) ctx.fillRect(px, py, s, cap);
                    if (onFrame) {
                        if (walkable(g, x, y + 1)) ctx.fillRect(px, py + s - cap, s, cap);
                        if (walkable(g, x - 1, y)) ctx.fillRect(px, py, cap, s);
                        if (walkable(g, x + 1, y)) ctx.fillRect(px + s - cap, py, cap, s);
                    }
                }
            }
        }

        if (sceneryFrame) scenery.drawGround(ctx, sceneryFrame);

        /* 贴花：树/岩/草只作视觉，碰撞由格子类型决定；草丛之上再叠一层地形语义 */
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const t = g[y * M.MAP_W + x];
                if (sceneryFrame && scenery.drawTile(ctx, sceneryFrame, x, y, t, ox, oy, ts)) continue;
                const hk = t === T.PLANT ? TR.kindAt(S.terrain, y * M.MAP_W + x) : null;
                let glyph = null, size = 22, alpha = 1;
                /* 树/岩不可走：emoji 放大到铺满格子，本体即障碍，不靠底色花样 */
                if (t === T.TREE) { glyph = theme.tree; size = 30; }
                else if (t === T.ROCK) { glyph = theme.rock; size = 30; }
                else if (t === T.PLANT) { glyph = theme.decor[(x * 5 + y * 3) % theme.decor.length]; size = 14; alpha = hk ? 0.95 : 0.6; }
                if (!glyph) continue;
                const gx = x * M.TILE + M.TILE / 2 + ox, gy = y * M.TILE + M.TILE / 2 + oy;
                if (!glyphAlive(glyph)) {
                    if (t !== T.PLANT) drawBlockerShape(ctx, t === T.ROCK, gx, gy, size);
                    continue;
                }
                if (skinOn && t !== T.PLANT && root.SpriteSkin) {
                    root.SpriteSkin.draw(ctx, glyph, "breathe", gx, gy, size + 4, ts, (x * 7 + y * 13) % 4);
                    continue;
                }
                ctx.globalAlpha = alpha;
                ctx.font = size + "px serif";
                ctx.fillStyle = "#f8fafc";  /* 万一仍漏网：豆腐块也用亮色，不再继承暗底填色 */
                ctx.fillText(glyph, gx, gy);
                ctx.globalAlpha = 1;
            }
        }

        /* 🏺 陈设：地面那一层的家具（灶/水车/风车/粮囤/石碑/石灯…），画在贴花之后、地段角标之前——
           角标说的是地形语义（毒/灰），必须压在陈设之上读得出来；
           迷雾层在更后面，没探开的格子照旧连陈设一起遮住。
           🔴 必须传「格左上角像素 + 正确的 ox/oy」：props.js 按 (px-ox)/tile 反算格坐标，
           用来定完好/破败与变体；ox/oy 错了，镜头一滚陈设就翻面。 */
        const props = root.MapProps;
        if (props && typeof props.draw === "function" && !inCave()) {
            const propFrame = { zid: S.zid, realm: S.zid, tile: M.TILE, ox, oy,
                airOn: !uiOverMap(), reduceMotion: reduceMotionOn() };
            const plan = propsPlan(S.map, g, S.ents, S.zid);
            for (let i = 0; i < plan.length; i++) {
                const p = plan[i];
                if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
                props.draw(ctx, propFrame, p.kind, p.x * M.TILE + ox, p.y * M.TILE + oy, ts);
            }
        }

        /* 🕳️ 洞内：地貌层在洞里是 null（sceneryFrame 被 inCave 挡掉），洞窟自己的表现走这一趟——
           岩壁层理与矿光、地面碎石与裂缝、积水与滴水圈。纯表现层：不动判定、不拦路、不进存档。 */
        if (inCave() && scenery && typeof scenery.drawCaveInterior === "function") {
            scenery.drawCaveInterior(ctx, {
                grid: g, width: M.MAP_W, height: M.MAP_H, tile: M.TILE, T: M.T,
                x0, x1, y0, y1, ox, oy, ts, theme: (S.map && S.map.theme) || null,
                /* 洞内的四季点缀按界推：洞里没有天气层，但洞口与洞壁跟着这一界的季节走 */
                zid: S.zid
            });
        }

        /* 地段角标自成一趟：压在草叶上读不出，挂在贴花循环里又会被缺字形/动态皮肤那两条
           continue 顺手跳过。独立一趟保证「毒格在场上一定有牌子」，画在迷雾层之前——
           没探开的格子照旧连牌一起遮住，不许隔着黑雾报地形 */
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const hk = TR.kindAt(S.terrain, y * M.MAP_W + x);
                if (!hk || !glyphAlive(hk.badge)) continue;
                const bx = x * M.TILE + ox + 10, by = y * M.TILE + oy + 10;
                const pulse = hk.lethal ? 0.72 + 0.28 * Math.sin(ts / 320 + (x + y) * 0.7) : 1;
                ctx.globalAlpha = pulse;
                ctx.fillStyle = "rgba(8,10,18,0.78)";
                ctx.beginPath();
                ctx.arc(bx, by, 8.5, 0, 6.2832);
                ctx.fill();
                ctx.strokeStyle = hk.mark;
                ctx.lineWidth = 1.6;
                ctx.stroke();
                ctx.font = "12px serif";
                ctx.fillStyle = "#f8fafc";
                ctx.fillText(hk.badge, bx, by + 0.5);
                ctx.globalAlpha = 1;
            }
        }

        /* 🌳 摇树的脸 · 💧 泉眼与 🎣 渔位的牌：与地段角标同一趟规矩（自成一趟、画在迷雾层之前），
           挂在贴花循环里会被缺字形/动态皮肤那两条 continue 顺手跳过。
           果画在树冠上、随秒轻晃（读作"这一棵有东西"），已摇过的那棵不结果
           （st.shaken 按格子索引记，界内账）；泉眼与渔位画成与地段角标同式的牌——
           这一界饮满两眼就不亮（st.springs 记饮过几眼）、钓过那一处那张 🎣 就灭
           （st.fishedSpots 记格子索引，与 shaken 同一本册子）。
           ⚠️ 两枚水牌同色（都是水），靠牌面那个字分：💧 掬水、🎣 候鱼。 */
        const funSt = chapterState(S.zid);
        const funFruit = M.fruitOf(S.zid);
        const fruitOk = glyphAlive(funFruit.emoji);
        const shakeSpots = (S.map && S.map.shakeSpots) || [];
        const springSpots = (S.map && S.map.springSpots) || [];
        const fishSpots = (S.map && S.map.fishSpots) || [];
        const springsLeft = Math.max(0, M.SPRING_QUOTA - (funSt.springs || 0));
        /* 一枚牌＝深底圆＋描边＋牌面那个字：💧 与 🎣 同式，同一格不许画两张（撒点那边已经隔开） */
        const plaque = (bx, by, glyph, ring) => {
            ctx.fillStyle = "rgba(8,10,18,0.78)";
            ctx.beginPath();
            ctx.arc(bx, by, 8.5, 0, 6.2832);
            ctx.fill();
            ctx.strokeStyle = ring;
            ctx.lineWidth = 1.6;
            ctx.stroke();
            ctx.font = "12px serif";
            ctx.fillStyle = "#f8fafc";
            ctx.fillText(glyph, bx, by + 0.5);
        };
        if (shakeSpots.length || springSpots.length || fishSpots.length) {
            for (let y = y0; y <= y1; y++) {
                for (let x = x0; x <= x1; x++) {
                    const i = M.idx(x, y);
                    const gx = x * M.TILE + ox, gy = y * M.TILE + oy;
                    if (shakeSpots.some((s) => s.x === x && s.y === y)) {
                        if (fruitOk && funSt.shaken.indexOf(i) === -1) {
                            const bob = Math.sin(ts / 420 + x * 0.9 + y * 0.7) * 2;
                            ctx.globalAlpha = 0.94;
                            ctx.font = "14px serif";
                            ctx.fillStyle = "#f8fafc";
                            ctx.fillText(funFruit.emoji, gx + M.TILE / 2, gy + M.TILE / 2 - 9 + bob);
                            ctx.globalAlpha = 1;
                        }
                        continue;
                    }
                    if (springSpots.some((s) => s.x === x && s.y === y) && springsLeft > 0 && glyphAlive("💧")) {
                        plaque(gx + 10, gy + 10, "💧", "#38bdf8");
                    } else if (fishSpots.some((s) => s.x === x && s.y === y) && glyphAlive("🎣")
                        && (funSt.fishedSpots || []).indexOf(i) === -1) {
                        plaque(gx + 10, gy + 10, "🎣", "#38bdf8");
                    }
                }
            }
        }

        /* 脚下这一格套一圈亮框：HUD 那行读数说的是"你正站在什么上面"，
           没有这圈框，玩家得自己在满屏草格里找那一格 */
        const ufx = Math.floor(S.player.x / M.TILE), ufy = Math.floor(S.player.y / M.TILE);
        const uhk = TR.kindAt(S.terrain, ufy * M.MAP_W + ufx);
        if (uhk) {
            ctx.strokeStyle = uhk.mark;
            ctx.lineWidth = 2;
            ctx.globalAlpha = 0.55 + 0.45 * Math.sin(ts / 260);
            ctx.strokeRect(ufx * M.TILE + ox + 1, ufy * M.TILE + oy + 1, M.TILE - 2, M.TILE - 2);
            ctx.globalAlpha = 1;
        }

        /* 迷雾覆盖层：主图只呈现当前视野，视野外（含走过的记忆）一律全黑；
           足迹留在右下角小地图。画在实体之前——非视野实体已整体跳过，透雾那几枚只留一圈淡光当方向锚 */
        if (fogOn && S.fog) {
            ctx.fillStyle = "rgba(4,8,16,1)";
            for (let y = y0; y <= y1; y++) {
                for (let x = x0; x <= x1; x++) {
                    const i = y * M.MAP_W + x;
                    if (S.fov[i]) continue;
                    ctx.fillRect(x * M.TILE + ox, y * M.TILE + oy, M.TILE, M.TILE);
                }
            }
        }

        if (sceneryFrame) scenery.drawAir(ctx, sceneryFrame);
        /* 天气与时辰色罩压在空气粒子之后：整图一致、持续，与下面的偶发景象（局部、短时）不重叠 */
        if (sceneryFrame) scenery.drawWeather(ctx, sceneryFrame);
        /* 季节层与天气层同趟：整图色罩 + 独立配额的季节笔触，只读 sceneryFrame，不改判定 */
        if (sceneryFrame && typeof scenery.drawSeason === "function") scenery.drawSeason(ctx, sceneryFrame);
        if (sceneryFrame) scenery.drawCave(ctx, sceneryFrame);

        /* 🔥 烟柱：也画在迷雾之后。烟罩住的那几格已由视野那一层放行，这一笔只把"这一片正在冒烟"说出来——
           三团按余寿由浓转淡、边升边摆；烟一散（stepFog 里过期）这一笔自己就没了，不留残余 */
        if (S.smokes.length) {
            S.smokes.forEach((k) => {
                const life = (ts - k.t0) / k.ms;
                if (life >= 1) return;
                const spread = 1 + (k.r - TR.BURN_RADIUS) * 0.12;
                for (let n = 0; n < 3; n++) {
                    const p = (ts / 1500 + n / 3 + k.cx * 0.17 + k.cy * 0.31) % 1;
                    ctx.globalAlpha = (k.lit ? 0.38 : 0.3) * (1 - life) * (1 - p);
                    ctx.fillStyle = k.lit ? "#ffe3a3" : "#94a3b8";
                    ctx.beginPath();
                    ctx.ellipse(k.x + ox + Math.sin(p * 5.2 + n) * 5, k.y + oy - p * M.TILE * 2.1,
                        (6 + p * 11) * spread, (4.5 + p * 8) * spread, 0, 0, 6.283);
                    ctx.fill();
                }
            });
            ctx.globalAlpha = 1;
        }

        /* 👣 跟脚：引路兽落地留下的爪印，画在迷雾之后、实体之前——黑掉的那几格不揭印，
           否则脚印会变成透视黑暗的探照灯 */
        if (S.footprints.length) {
            S.footprints = S.footprints.filter((f) => ts - f.t0 < FOOTPRINT_MS);
            S.footprints.forEach((f) => {
                if (fogOn && S.fog && !S.fov[Math.floor(f.y / M.TILE) * M.MAP_W + Math.floor(f.x / M.TILE)]) return;
                ctx.globalAlpha = (1 - (ts - f.t0) / FOOTPRINT_MS) * 0.5;
                ctx.fillStyle = "#7fa99b";
                ctx.beginPath();
                ctx.ellipse(f.x + ox, f.y + oy, 3.2, 2.1, 0, 0, 6.283);
                ctx.fill();
            });
            ctx.globalAlpha = 1;
        }

        /* 🏮 提亮：玩家脚下那盏灯的暖光 + 一层极淡的底光。
           只做加法、不动地貌色板——洞穴章的墙本来就是黑的，提亮靠光不靠改色，
           所以地貌/纹理/配色一行未改。减动效开关下呼吸幅度归零，光本身还在。
           ⚠️ 整块包在能力探测里：测试里的假 ctx 没有 createRadialGradient，
           缺件时静默跳过，绝不让提亮把渲染主链带崩。 */
        try {
            if (typeof ctx.createRadialGradient === "function" && typeof ctx.save === "function") {
                const px = S.player.x + ox, py = S.player.y + oy;
                const calm = !!(root.uiOpts && root.uiOpts.reduceMotion);
                const breathe = calm ? 0 : Math.sin(ts / 900) * 0.012;
                const R = M.TILE * 5.4;
                const glow = ctx.createRadialGradient(px, py, 0, px, py, R);
                if (glow && typeof glow.addColorStop === "function") {
                    glow.addColorStop(0, "rgba(255,214,140," + (0.26 + breathe).toFixed(3) + ")");
                    glow.addColorStop(0.45, "rgba(255,196,110," + (0.12 + breathe).toFixed(3) + ")");
                    glow.addColorStop(1, "rgba(255,190,100,0)");
                    ctx.save();
                    ctx.globalCompositeOperation = "lighter";
                    ctx.fillStyle = glow;
                    ctx.fillRect(px - R, py - R, R * 2, R * 2);
                    /* 第二层：更大半径的淡光，把灯圈外那一圈也抬起来一点（只到 11 格，再远就交给夜色） */
                    const R2 = M.TILE * 11;
                    const wide = ctx.createRadialGradient(px, py, R * 0.6, px, py, R2);
                    if (wide && typeof wide.addColorStop === "function") {
                        wide.addColorStop(0, "rgba(255,224,170,0.07)");
                        wide.addColorStop(1, "rgba(255,224,170,0)");
                        ctx.fillStyle = wide;
                        ctx.fillRect(px - R2, py - R2, R2 * 2, R2 * 2);
                    }
                    /* 底光：把纯黑的墙抬到"看得见轮廓"，幅度极小，不洗掉夜色 */
                    ctx.fillStyle = "rgba(255,236,200,0.055)";
                    ctx.fillRect(0, 0, vw, vh);
                    ctx.restore();
                }
            }
        } catch (err) {
            try { if (typeof ctx.restore === "function") ctx.restore(); } catch (e2) { /* 画布已不可用 */ }
        }

        /* 余烬层是一块 position:fixed 的全屏覆盖 canvas，吃的是**视口坐标**；
           而这里的 sx/sy 是主图画布本地、且还套着 render 自己那道以 (G.cx,G.cy) 为原点的缩放。
           每帧量一次画布在视口里的位置，换算一次交给它——不换算，窗口态下整批火星会甩到左列 HUD 上
           （小地图、血蓝条、战斗日志里那些"不知道从哪来的彩点"就是这一笔）。 */
        const fxOn = !!(root.GameFx && root.GameFx.auraEmbersAt && root.uiOpts && root.uiOpts.skillFx !== false) && !uiOverMap();
        const fxR = fxOn ? cv.getBoundingClientRect() : null;
        const fxKeep = new Set();               /* 这一帧真挂上的坐标锚，循环末尾拿它扫掉残留（fxOn 翻false 时它就是空集＝整批拆） */
        /* 🖌 悬停/按压：每帧现算指针落在谁身上（指针位置只在 canvas 上记，不 preventDefault） */
        const hotW = pointerWorld();
        const hot = hotW ? pickAt(hotW.x, hotW.y) : null;

        /* ✨ 偶发景象：局部、偶发、短时、有生命周期（萤火/流星/落花/飞鸟/雾涌…），
           与上面那层「整图一致、持续」的天气各管各的，不重叠。
           必须在实体循环**之前**画——景象只是「这片地方此刻的样子」，
           不许盖住宝箱、敌人、界兽的字形与地形（todo.md 的接线点写的就是「在实体下层」）。
           只画当前视野内的格子：在迷雾里画萤火等于把「那边有东西」漏给玩家。
           洞内不画：妖洞没有地貌层（sceneryFrame 为 null），这一层跟着地表走。 */
        const marks = root.MapMarks;
        if (marks && !inCave() && S.fov && typeof marks.omensAt === "function" && typeof marks.drawOmen === "function") {
            const omenFrame = { tile: M.TILE, ox, oy, x0, x1, y0, y1, reduceMotion: reduceMotionOn() };
            for (let y = y0; y <= y1; y++) {
                for (let x = x0; x <= x1; x++) {
                    if (!S.fov[y * M.MAP_W + x]) continue;
                    const kinds = marks.omensAt(omenFrame, x, y, ts);
                    for (let i = 0; i < kinds.length; i++) {
                        marks.drawOmen(ctx, omenFrame, kinds[i], x * M.TILE + ox, y * M.TILE + oy, ts);
                    }
                }
            }
        }

        S.ents.forEach((e) => {
            const mkey = (e.kind === "enemy" || e.kind === "beast")
                ? "map:" + (e.id || (e.kind + "@" + Math.round(e.x) + "," + Math.round(e.y))) : null;
            if (hiddenByFog(e)) return;
            const st = tierStyle(e);
            const sx = e.x + ox, sy = e.y + oy;
            const pad = st.size + 24;
            if (sx < -pad || sy < -pad || sx > vw + pad || sy > vh + pad) return;
            const amp = e.kind === "enemy" ? st.size / 9 : 1.5;
            const bob = e.kind === "enemy" ? Math.sin(ts / 420 + e.phase) * amp : Math.sin(ts / 700 + e.phase) * 1.5;
            const foot = st.size * 0.42;

            /* 透雾名单（王座／妖洞／刚掉手的补给）给的是一份「那边有东西」的方位锚，
               不是一张脸、一个名字、一枚阶位徽章、一串往上喷的火星——那四样凑在黑暗里，
               读起来就是迷雾坏了（作者为此报了三次）。所以这一路只画一圈淡环，走近点亮才给看真身。 */
            if (!litNow(e)) {
                const gr = 11;
                ctx.strokeStyle = st.ring || "rgba(226,232,240,.85)";
                ctx.globalAlpha = 0.2 + 0.09 * Math.sin(ts / 900 + e.phase);
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.ellipse(sx, e.y + 12 + oy, gr, gr * 0.42, 0, 0, 6.283);
                ctx.stroke();
                ctx.globalAlpha = 1;
                return;
            }

            /* 🏺 埋着的那一格不配有一张脸：它只有一圈土色，而且走近了才看得出来。
               给它画一枚 🏺 等于把村民那道题的箭头钉在答案上——找物这一手收的就是"自己辨土色"这笔钱，
               色差按人与那一格的距离给：七格外它就是草地，两步内它新得刺眼。
               手绘那一版也只是「新土丘 + 翻土墨线」：没有锁、没有罐，更不给靠近光圈 */
            if (e.kind === "buried") {
                const nd = Math.hypot(S.player.x - e.x, S.player.y - e.y) / M.TILE;
                const near = Math.max(0, 1 - (nd - 2) / 5);
                if (near > 0) {
                    const K = markColors();
                    if (K && ENT_SHAPES.buried) {
                        ctx.globalAlpha = 0.14 + 0.30 * near;
                        ENT_SHAPES.buried(ctx, K, sx, e.y + 2 + oy, st.size * 1.15, e);
                        ctx.globalAlpha = 1;
                    } else {
                        ctx.fillStyle = "rgba(190,142,92," + (0.14 + 0.30 * near).toFixed(3) + ")";
                        ctx.beginPath();
                        ctx.ellipse(sx, e.y + 10 + oy, st.size * 0.36, st.size * 0.16, 0, 0, 6.283);
                        ctx.fill();
                    }
                }
                return;
            }

            /* 阶位存在感辉光：地图敌人/界兽按既有阶位环色持续吐余烬，让地图「活」起来。
               复用 TIER_STYLE 配色（零素材）；坐标锚由 auraEmbersAt 按实体稳定 id 持有、每帧刷新视口坐标。
               三道闸：①「技能特效」开关（与战斗余烬层一致）；② litNow——只给真亮着的那几张脸，
               王座透雾透的是脚下那圈常显标记，不是一串在黑暗里往上喷的火星；③ st.ring——只给有阶位环的那几位。
               第③道是 2026-10-19 补的：normal 档的 ring 是 null，于是第一章满地的普通老鼠各挂一根灰柱子，
               几十只凑在一片亮处，读起来就是"颜色球像烟花一样不断向上发射"（作者当日报的这一发）。
               辉光本来是给王／公主／王子／队长／妖的"存在感"，不该摊进杂兵的密度里。界兽没有阶位环，
               余烬是它唯一的存在感，那一份留着。 */
            if (mkey && fxOn && litNow(e) && (e.kind === "beast" || st.ring)) {
                const glow = e.kind === "beast" ? "#22d3ee" : st.ring;
                fxKeep.add(mkey);
                root.GameFx.auraEmbersAt(mkey,
                    fxR.left + G.cx + (sx - G.cx) * z,
                    fxR.top + G.cy + (sy + bob - G.cy) * z, "ember", glow);
            }

            if (st.ring) {
                const pulse = 0.55 + 0.25 * Math.sin(ts / (e.tier === "king" ? 520 : 760) + e.phase);
                ctx.strokeStyle = st.ring;
                ctx.globalAlpha = e.locked ? 0.25 : pulse * 0.75;
                ctx.lineWidth = e.tier === "king" ? 3 : 2;
                ctx.beginPath();
                ctx.ellipse(sx, e.y + 12 + oy, foot + 5, (foot + 5) * 0.42, 0, 0, 6.283);
                ctx.stroke();
                if (e.tier === "king" && !e.locked) {
                    ctx.globalAlpha = pulse * 0.3;
                    ctx.beginPath();
                    ctx.ellipse(sx, e.y + 12 + oy, foot + 14, (foot + 14) * 0.42, 0, 0, 6.283);
                    ctx.stroke();
                }
                ctx.globalAlpha = 1;
            }
            if (e.aquatic) {
                /* 水面没有影子，只有一圈正在散的纹：那一圈跟着它自己的相位呼吸，
                   所以三条鱼在三片水里各游各的，不会整场同步成一张贴图 */
                const rip = 0.9 + 0.35 * Math.sin(ts / 520 + e.phase);
                ctx.strokeStyle = "rgba(226,244,255,0.5)";
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.ellipse(sx, e.y + 10 + oy, foot * rip, foot * 0.34 * rip, 0, 0, 6.283);
                ctx.stroke();
            } else {
                ctx.fillStyle = "rgba(0,0,0,0.35)";
                ctx.beginPath();
                ctx.ellipse(sx, e.y + 12 + oy, foot, foot * 0.4, 0, 0, 6.283);
                ctx.fill();
            }
            /* 🖌 靠近反馈：纸色底光 + 藤黄描边（按压转朱砂），脸随之抬升 2~3px。
               强度由 nearK 现推（TRIGGER_DIST 那一圈满、圈外衰减到 0）；
               界兽 / 已破封的门 / 架开的渡口 / 让开的敌人不给反应，埋物也不给（那是找物的答案） */
            const nk = nearK(e);
            const lift = nearLift(nk, ts, e);
            drawNearFeedback(ctx, e, sx, e.y + 12 + oy, foot, nk, ts, hot === e);
            if (e.kind === "shrine") {
                ctx.fillStyle = "rgba(255,170,60," + (0.13 + 0.06 * Math.sin(ts / 260)).toFixed(3) + ")";
                ctx.beginPath();
                ctx.arc(sx, sy, 21, 0, 6.283);
                ctx.fill();
            }
            ctx.globalAlpha = e.locked ? 0.45 : 1;
            const fy = sy + bob - lift;
            /* 敌人形象：全六档走同一套剪纸造型（drawToken），与战斗/图鉴同源；
               认不出生肖或烤图未就绪时退到手绘三档（drawEntity），再退到 emoji 原链 */
            if (!(root.BossArt && root.BossArt.drawToken && root.BossArt.drawToken(ctx, e, sx, fy, st.size * 1.25))
                && !(root.BossArt && root.BossArt.drawEntity(ctx, e, sx, fy, st.size * 1.25))
                /* 🖌 ENT_VIEW 每条分支的手绘墨线脸（色板只读 MapMarks.COLORS；它缺席就不画，照旧往下落） */
                && !drawEntFace(ctx, e, sx, fy, st.size, ts)
                /* 🐾 界兽先走带姿态的那一档（beastFace）；它画不了才落回下面 MapMarks.draw 的 v=0 老路 */
                && !beastFace(ctx, e, sx, fy, st.size)
                /* 村民/宝箱/道具/机关/界兽：同一套笔法的剪纸符号（mapmarks.js）；
                   开关关掉或认不出 kind 时它返回 false，照旧落到下面那枚 emoji */
                && !(root.MapMarks && root.MapMarks.draw && root.MapMarks.draw(ctx, e, sx, fy, st.size, S.zid))) {
                ctx.font = st.size + "px serif";
                /* 兜底 emoji 也跟着抬（与手绘脸同一档）：笔序原样，只把画布整体上移 lift */
                ctx.save();
                ctx.translate(0, -lift);
                ctx.fillText(e.emoji, sx, sy + bob);
                ctx.restore();
            }
            /* ❄️ 冬季封渡：压在这张脸上面——手绘字形 / MapMarks 符号 / 兜底 emoji 哪一档画的都盖得住。
               跟着 fy（脸自己的抬升）走，与 nearLift 那一下不打架；判定与拾取一个字都不看它。 */
            drawFerryWinter(ctx, e, sx, fy, st.size);
            ctx.globalAlpha = 1;
            if (st.badge) {
                const bx = sx + foot + 6, by = sy - st.size * 0.5;
                ctx.fillStyle = st.ring;
                ctx.beginPath();
                ctx.arc(bx, by, 8, 0, 6.283);
                ctx.fill();
                ctx.fillStyle = "#ffffff";
                ctx.font = "bold 10px sans-serif";
                ctx.fillText(st.badge, bx, by + 0.5);
            }
            if (e.locked) { ctx.font = "16px serif"; ctx.fillText("🔒", sx + foot + 8, sy - st.size * 0.5); }
            if (e.kind === "npc") {
                if (e.giver === "compass") {
                    /* 🧭 罗盘匠的「活儿」就是他那一盘猜拳：罗盘没到手挂 ❗，到手即摘牌。
                       村民那本委托账与他无关——拿村民的读数给他挂 ❗ 是第二把尺 */
                    if (!compassOwned()) {
                        ctx.font = "16px serif";
                        ctx.fillText("❗", sx + foot + 6, sy - st.size * 0.5 + Math.sin(ts / 300) * 2);
                    }
                } else {
                    /* ❗ = 有委托可接 / 已可复命领钥或换路引（复命或领取后消失） */
                    const qst = chapterState(S.zid);
                    const Talk = root.GameNpcTalk;
                    /* 四种差事各有一本自己的账（刀数／株数／挖没挖／蹲没蹲），读数只许有 npctalk 那一处；
                       这里漏跟一支，埋物与寻兽办完了牌子也不摘，玩家会以为村民还没收货 */
                    const need = (Talk && Talk.questNeed) ? Talk.questNeed(qst)
                        : ((Talk && Talk.QUEST_NEED) || 3);
                    const idx = root.currentChapterIndex ? root.currentChapterIndex() : 1;
                    const qDone = (Talk && Talk.questDone) ? Talk.questDone(qst)
                        : (qst.questKind === "herb" ? (qst.herbQuest || 0) : (qst.errand ? 1 : qst.kills));
                    const keyReady = !qst.keyQuest || (qst.keyQuest === 1 && qDone >= need);
                    const passReady = qst.passQuest !== 2 && (!qst.passQuest
                        || (idx < C.CHAPTER_ORDER.length && chapterLeadersFallen(S.zid) && !GAME.wanderingKing));
                    if (keyReady || passReady) {
                        ctx.font = "16px serif";
                        ctx.fillText("❗", sx + foot + 6, sy - st.size * 0.5 + Math.sin(ts / 300) * 2);
                    }
                }
                /* 💬 = 这个距离说得上话（❗ 在右手边，两枚可以并存）。
                   谈过的只把牌子压淡、不摘掉：否则贴着脸什么提示都没有，看上去又像是坏了 */
                const tts = talkState(e);
                if (tts) {
                    ctx.globalAlpha = tts === "hushed" ? 0.34 : 1;
                    ctx.font = "16px serif";
                    ctx.fillText("💬", sx - foot - 16, sy - st.size * 0.5 - 6
                        + (tts === "ready" ? Math.sin(ts / 300) * 2 : 0));
                    ctx.globalAlpha = 1;
                }
            }
            if (e.revenge) {
                ctx.font = "14px serif";
                ctx.fillText("💢", sx + foot + 4, sy - st.size * 0.5 - (st.badge ? 15 : 0));
            }
            if (e.thief) {
                ctx.font = "14px serif";
                ctx.fillText("🎴", sx - foot - 16, sy - st.size * 0.5 - (st.badge ? 15 : 0) + Math.sin(ts / 260) * 2);
            }
            if (st.label) {
                /* 名称放在脚下，避免被大号 emoji（公主/王级）压住；描边提升可读性 */
                ctx.font = "11px sans-serif";
                ctx.strokeStyle = "rgba(15,23,42,0.85)";
                ctx.lineWidth = 3;
                const ly = sy + 26 + foot * 0.5;
                ctx.strokeText(e.label, sx, ly);
                ctx.fillStyle = e.tier === "king" ? "#fde047" : "#e2e8f0";
                ctx.fillText(e.label, sx, ly);
            }
            const cave = e.kind === "door" && root.CaveLore && root.CaveLore.of ? root.CaveLore.of(S.zid) : null;
            if (e.kind === "door" && litNow(e) && cave && scenery && scenery.levelOf() > 0
                && Math.hypot(S.player.x - e.x, S.player.y - e.y) <= 4.5 * M.TILE) {
                const onLeft = sx > vw * 0.62;
                const lx = sx + (onLeft ? -1 : 1) * (st.size * 0.75 + 12);
                ctx.save();
                ctx.textAlign = onLeft ? "right" : "left";
                ctx.font = "bold 12px serif";
                ctx.strokeStyle = "rgba(15,23,42,0.9)";
                ctx.lineWidth = 3;
                ctx.fillStyle = "#fde68a";
                ctx.strokeText(`【${cave.name}】`, lx, sy - 7);
                ctx.fillText(`【${cave.name}】`, lx, sy - 7);
                ctx.font = "10px serif";
                ctx.fillStyle = "#e2e8f0";
                ctx.strokeText(cave.inscription, lx, sy + 8);
                ctx.fillText(cave.inscription, lx, sy + 8);
                ctx.restore();
            }
        });

        /* 🖌 头顶名字牌与手型光标：命中谁给谁（脚下已经写着名字的那几档不再重复一遍） */
        if (hot && !tierStyle(hot).label) drawNamePlate(ctx, hot, hot.x + ox, hot.y + oy, tierStyle(hot).size);
        syncCursor(hot);

        /* 这一帧没挂上的坐标锚整批拆除（被视口裁掉、被打死、被拾走、走进黑暗、剧情或弹窗盖住了地图）：
           发射器不会自己过期，漏拆一个就是原地一串永远不散的火星。
           这一句**不看 fxOn**：fxOn 翻 false 那一帧（进剧情、开弹窗、关掉技能特效）正是最需要拆的一帧——
           那时 fxKeep 是空集，扫过去就是把整批 map: 锚全放下；加上 fxOn 那道前置条件等于"最该拆的那一帧不拆" */
        if (root.GameFx && root.GameFx.auraSweepMap) root.GameFx.auraSweepMap(fxKeep);

        const p = S.player, px = p.x + ox, py = p.y + oy;
        /* 脚下扬尘：移动时逐帧生成，淡出并轻微上浮 */
        if (S.dust.length) {
            S.dust = S.dust.filter((u) => ts - u.t0 < u.dur);
            S.dust.forEach((u) => {
                const q = (ts - u.t0) / u.dur;
                ctx.fillStyle = "rgba(180,160,120," + (0.35 * (1 - q)).toFixed(3) + ")";
                ctx.beginPath();
                ctx.arc(u.x + ox, u.y + oy - q * 5, u.r0 + q * 3.5, 0, 6.283);
                ctx.fill();
            });
        }
        /* 扩散光环特效：轻入快出（ease-out），随进度变细变淡 */
        if (S.fx.length) {
            S.fx = S.fx.filter((f) => ts - f.t0 < f.dur);
            S.fx.forEach((f) => {
                /* t0 可能来自事件里的 performance.now()，比本帧 ts 新；不夹住 q 会算出负半径，arc 直接抛 IndexSizeError 掐断整帧 */
                const q = Math.min(1, Math.max(0, (ts - f.t0) / f.dur));
                const ease = 1 - (1 - q) * (1 - q);
                ctx.strokeStyle = f.color;
                ctx.globalAlpha = (1 - q) * 0.9;
                ctx.lineWidth = f.lw * (1 - q) + 1;
                ctx.beginPath();
                ctx.arc(f.x + ox, f.y + oy, 6 + (f.r1 - 6) * ease, 0, 6.283);
                ctx.stroke();
            });
            ctx.globalAlpha = 1;
        }
        ctx.fillStyle = "rgba(0,0,0,0.4)";
        ctx.beginPath();
        ctx.ellipse(px, py + 12, 9, 4, 0, 0, 6.283);
        ctx.fill();
        ctx.save();
        ctx.translate(px, py);
        ctx.scale(p.dir, 1);
        if (skinOn && root.SpriteSkin && glyphAlive("🦸")) {
            root.SpriteSkin.draw(ctx, "🦸", p.moving ? (p.running ? "run" : "walk") : "idle", 0, 0, 30, ts);
        } else {
            ctx.font = "26px serif";
            ctx.fillText("🦸", 0, p.moving ? Math.sin(ts / (p.running ? 70 : 110)) * (p.running ? 3 : 2) : 0);
        }
        ctx.restore();

        /* 小地图恒按屏幕比例绘制，不随世界缩放放大；
           全屏（浮窗展开）时改画到右下角独立大面板，画布内不再叠小图 */
        if (bodyHas("stage-fs") && !bodyHas("stage-fs-min")) drawDomMinimap();
        else {
            ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
            drawMinimap(ctx, theme, vw, vh);
        }
    }

    function drawBackdropDeco(ctx, theme, vw, vh, ts) {
        const deco = theme.decor;
        if (!deco || !deco.length) return;
        ctx.save();
        ctx.globalAlpha = 0.055;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "120px serif";
        const step = 230;
        const drift = ((ts || 0) / 80) % step;
        for (let gy = -1; gy * step < vh + step; gy++) {
            for (let gx = -1; gx * step < vw + step; gx++) {
                const e = deco[Math.abs(gx * 3 + gy * 5) % deco.length];
                ctx.fillText(e, gx * step + drift, gy * step + (Math.abs(gx) % 2) * step / 2 + drift * 0.6);
            }
        }
        ctx.restore();
    }

    /* 🧭 罗盘在不在手上：2026-10-28 起小地图是道具，这一句是画图闸唯一的读点
       （画布内嵌版、全屏大面板、HUD 那一行都问它；写死了 GAME.compass 的别处都是在造第二把尺） */
    function compassOwned() { return !!(GAME && GAME.compass === true); }

    /* 罗盘未到手时的占位：不画地形，只留一块「这里原本是小地图」的告示——
       画个空盒子什么也不说，玩家会当成坏了；这一块把来路（罗盘匠）说清楚 */
    function paintMinimapLocked(ctx, mw, mh) {
        ctx.fillStyle = "rgba(6,10,20,0.62)";
        ctx.fillRect(0, 0, mw, mh);
        ctx.strokeStyle = "rgba(232,224,208,0.22)";
        ctx.lineWidth = 1;
        ctx.strokeRect(0.5, 0.5, mw - 1, mh - 1);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "20px serif";
        ctx.fillText("🧭", mw / 2, mh / 2 - 14);
        ctx.fillStyle = "rgba(236,227,209,0.8)";
        ctx.font = "11px system-ui, sans-serif";
        ctx.fillText("罗盘未到手", mw / 2, mh / 2 + 10);
        ctx.fillText("路上找 🧭 罗盘匠", mw / 2, mh / 2 + 26);
    }

    /* 小地图本体绘制：以 (0,0) 为原点铺满 mw×mh，画布内嵌与 DOM 大面板共用 */
    function paintMinimap(ctx, mw, mh) {
        const sx = mw / (M.MAP_W * M.TILE), sy = mh / (M.MAP_H * M.TILE);
        const g = S.map.grid, T = M.T, cell = Math.ceil(M.TILE * sx), cellH = Math.ceil(M.TILE * sy);
        const useFog = fogOn && S.fog;
        ctx.fillStyle = "rgba(6,10,20,0.75)";
        ctx.fillRect(0, 0, mw, mh);
        for (let ty = 0; ty < M.MAP_H; ty++) {
            for (let tx = 0; tx < M.MAP_W; tx++) {
                const i = ty * M.MAP_W + tx;
                if (useFog && !S.fog[i]) continue;               /* 未探索：小地图保持底色 */
                const t = g[i];
                if (t === T.WALL || t === T.TREE || t === T.ROCK) continue;
                ctx.globalAlpha = useFog && !S.fov[i] ? 0.45 : 1;
                const mk = t === T.PLANT ? TR.kindAt(S.terrain, i) : null;
                ctx.fillStyle = mk ? mk.minimap
                    : t === T.WATER ? (S.map.depth && S.map.depth[i] >= 4 ? shade(S.map.theme.water, -DEEP_SHADE) : S.map.theme.water)
                        : t === T.PATH ? S.map.theme.path : S.map.theme.floor;
                ctx.fillRect(tx * M.TILE * sx, ty * M.TILE * sy, cell, cellH);
            }
        }
        ctx.globalAlpha = 1;
        const kScale = Math.max(1, mw / 132);                     /* 大面板下点也按比例放大，看得见 */
        S.ents.forEach((e) => {
            if (hiddenByFog(e)) return;                            /* 与小地图外主图同一把尺：别在两处各写一遍透雾名单 */
            /* 🏺 埋点在小地图上一个点都不给：主图那圈土色要走近才看得出来，这里再补一颗亮点就成了"隔着半张图指答案" */
            if (e.kind === "buried") return;
            ctx.fillStyle = e.kind === "enemy" ? (e.tier === "king" ? "#fde047" : "#f87171")
                : e.kind === "chest" ? "#fbbf24"
                /* 🤝 箱笼与宝箱同一枚 amber：它俩都是「走过去才结算」的藏物，锁与不锁画面上已经分了 */
                : e.kind === "cache" ? "#fbbf24" : e.kind === "door" ? "#c084fc"
                : e.kind === "gate" ? "#38bdf8"
                /* 界兽在小地图上是灰的：它不收货、不收费、不占额，给它一个亮色就等于又多一处「那儿有东西」 */
                : e.kind === "beast" ? "#8b9b7a"
                : e.kind === "item" ? "#fb923c" : e.kind === "npc" ? "#34d399" : "#4ade80";
            const d = (e.kind === "enemy" ? Math.max(3, Math.round(tierStyle(e).size / 11)) : e.kind === "beast" ? 2 : 3) * kScale;
            ctx.fillRect(e.x * sx - d / 2, e.y * sy - d / 2, d, d);
        });
        ctx.fillStyle = "#ffffff";
        const pd = 3 * kScale;
        ctx.fillRect(S.player.x * sx - pd / 2, S.player.y * sy - pd / 2, pd, pd);
        ctx.strokeStyle = "rgba(255,255,255,0.3)";
        const G = viewGeom();
        const rw = Math.min(G.halfW * 2, M.MAP_W * M.TILE), rh = Math.min(G.halfH * 2, M.MAP_H * M.TILE);
        ctx.strokeRect((S.cam.x - rw / 2) * sx, (S.cam.y - rh / 2) * sy, rw * sx, rh * sy);
    }

    /* 全屏仪表盘：右下角独立大面板（约 3× 于画布内嵌版），随帧重绘 */
    function drawDomMinimap() {
        const mc = document.getElementById("minimap-canvas");
        /* 🧭 没罗盘：全屏面板里那一块换成一句来路（画布让位，不画半张空图） */
        const owned = compassOwned();
        const lock = document.getElementById("minimap-locked");
        if (lock) lock.style.display = owned ? "none" : "block";
        if (mc && mc.style) mc.style.display = owned ? "block" : "none";
        if (!owned) return;
        if (!mc || !mc.clientWidth || !mc.getContext) return;
        const dpr = Math.min(2, root.devicePixelRatio || 1);
        const w = mc.clientWidth, h = mc.clientHeight;
        if (mc.width !== Math.floor(w * dpr) || mc.height !== Math.floor(h * dpr)) {
            mc.width = Math.floor(w * dpr); mc.height = Math.floor(h * dpr);
        }
        const c2 = mc.getContext("2d");
        c2.setTransform(dpr, 0, 0, dpr, 0, 0);
        c2.clearRect(0, 0, w, h);
        paintMinimap(c2, w, h);
    }

    function drawMinimap(ctx, theme, vw, vh) {
        const mw = 132, mh = 88;
        let x = vw - mw - 10, y = vh - mh - 10;
        if (bodyHas("stage-fs")) { y = 64; x = vw - mw - (bodyHas("stage-fs-min") ? 10 : 322); }
        ctx.save();
        ctx.translate(x, y);
        if (compassOwned()) paintMinimap(ctx, mw, mh);
        else paintMinimapLocked(ctx, mw, mh);
        ctx.restore();
    }

    /* 左列：属性面板在上、小地图紧随其下；右列：日志整块。底边都抬到手牌栏之上避免遮挡 */
    function layoutMinimap() {
        const hand = document.getElementById("hand-box");
        if (!hand || !hand.getBoundingClientRect) return;
        const hb = hand.getBoundingClientRect();
        const vh = root.innerHeight || document.documentElement.clientHeight;
        if (!hb.height || !vh) return;
        const bottomPx = Math.max(8, Math.round(vh - hb.top + 8)) + "px";
        const log = document.getElementById("log-box");
        if (log && log.style && log.style.bottom !== bottomPx) log.style.bottom = bottomPx;
        /* 小地图顶边贴属性面板底边；若剩余空间放不下整块，则上提让底边停在手牌栏上方 */
        const stat = document.getElementById("player-stat-box");
        const mini = document.getElementById("minimap-box");
        if (stat && mini && stat.getBoundingClientRect && mini.style) {
            const sb = stat.getBoundingClientRect();
            if (sb.height) {
                const top = Math.round(sb.bottom + 12);
                const px = Math.max(8, top) + "px";
                if (mini.style.top !== px) mini.style.top = px;
            }
        }
    }

    /* ---------- HUD ---------- */
    function updateHud(force) {
        if (!S.map) return;
        const now = performance.now();
        if (!force && now - S.hudAt < 200) return;
        S.hudAt = now;
        layoutMinimap();
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
        const meta = S.map.meta || {};
        const cave = inCave();
        const caveExit = document.getElementById("map-cave-exit");
        if (caveExit) caveExit.classList.toggle("d-none", !cave);
        const toggle = (id, hidden) => { const el = document.getElementById(id); if (el) el.classList.toggle("d-none", hidden); };
        toggle("map-foes-row", cave);
        toggle("map-chests-row", cave);
        toggle("map-shrines-row", cave);
        toggle("map-kills-row", cave);
        toggle("map-items", cave);
        toggle("map-terrain", cave);
        toggle("map-burn", cave);
        toggle("map-run", cave);
        toggle("map-greet", cave);
        toggle("map-lead", cave);
        toggle("map-bag", cave);
        toggle("map-shards", cave);
        const stamEl = document.getElementById("map-stam");
        if (stamEl) stamEl.classList.toggle("d-none", cave);
        const boss = S.ents.find((e) => e.tier === "king" && !e.exiledKing);
        set("map-chapter", cave
            ? "🕳️ " + (S.map.theme.name || "妖洞内窟") + " · 洞内"
            : "🗺️ " + (meta.name || "") + " · " + (S.map.theme.name || ""));
        /* HUD 的这三个数是「此刻看得见的战况」，不是名册总数：迷雾没揭开的格子上那些一律不数。
           从前数的是全量，于是 HUD 报「敌人 10」而眼前一只也看不见——玩家照那个数去找的是不存在的东西 */
        const seen = (pred) => cave ? 0 : S.ents.filter((e) => pred(e) && !hiddenByFog(e)).length;
        set("map-foes", seen((e) => e.kind === "enemy" && !e.locked));
        set("map-chests", seen((e) => e.kind === "chest"));
        set("map-shrines", seen((e) => e.kind === "shrine"));
        if (cave) {
            const cst = chapterState(S.zid);
            const leaderDown = cst.cleared.indexOf("c1_leader") !== -1;
            const guards = S.zid === "dog" ? [] : S.ents.filter((e) => e.caveGuard);
            set("map-goal", S.zid === "dog" ? "✅ 这一界的石封后没有镇洞妖：取用洞内补给，或回洞外继续赶路"
                : leaderDown ? "✅ 洞内领袖已结清：可取洞内补给，或回洞外继续赶路"
                : `⚔️ 深入妖洞：击败洞内领袖${guards.length ? `，另有 ${guards.length} 名守卫` : ""}`);
            syncZoomHud();
            return;
        }
        const kills = chapterState(S.zid).kills;
        const bonus = Math.round((M.rewardFactor(kills) - 1) * 100);
        set("map-kills", kills + (bonus ? "（补给 +" + bonus + "%）" : ""));
        const qk = (chapterState(S.zid) || {}).tierKills || {};
        const quotaEl = document.getElementById("map-kills");
        if (quotaEl) {
            const quota = roamQuota(S.zid);      /* 额度按这一界的图幅档位读，别拿常规界那几个数去标大图 */
            const parts = Object.keys(quota).map((t) => `${QUOTA_LABEL[t]} ${Math.min(Number(qk[t]) || 0, quota[t])}/${quota[t]}`);
            const dry = parts.length && Object.keys(quota).every((t) => t in qk && qk[t] >= quota[t]);
            if (dry) quotaEl.textContent = kills + "（已猎尽）";
            quotaEl.title = `这一界的野怪按档限量，猎满即再不回来：${parts.join(" · ")}`;
        }
        /* 💀 战败次数不再上地图 HUD：那一行是「这一界还剩什么」，而输了几场是整局的账，
           记在 GAME.stats.losses，出口是 📊 统计面板 */
        const cst = chapterState(S.zid);
        const inv = cst.inv;
        /* 🏮 无灯要说得出代价，不许只是"芯片消失"：半径 0 是 mapdata 那条 visionRadius 的事实，
           塌回的是脚下那一圈十字，格数与点格的掩码同一个出处（DARK_CROSS.length）。
           只报有、不报零是这一行的老毛病——障带钥匙那一支已经犯过一回（见下面 🚧 的注）。
           雾在设置里关着的那一档只报盏数：那一边本来就看全图，"只见脚下几格"是假话 */
        let items = (inv.lamp ? "🏮×" + inv.lamp
            : (fogOn ? `🏮无灯·只见脚下 ${DARK_CROSS.length} 格` : "🏮×0")) + (inv.key ? " 🗝️×" + inv.key : "");
        /* 🚧 手里的障带钥匙要看得见：开着却看不见，等于让玩家以为自己空着手（只报有，不报零）。
           五章各一张脸（🛶／📏／✂️／⛵／🚣）——从前的显示支只认树界那一把，丑牛／酉鸡／未羊捡了
           钥匙 HUD 什么都不报，玩家走到渡口还以为要现去找。钥匙开出闸口那一刻即消耗（tryGate 里
           inv.ferry=0），这里只问「手里有没有」，不必再问门开没开；猪界的筏走下面状态后缀那一支。 */
        if (inv.ferry && S.zid !== "pig") {
            const kb = M.barrierOf(S.zid);
            if (kb) items += " " + kb.emoji + "×1";
        }
        if (inv.chisel) items += " " + ((M.CHISEL && M.CHISEL.emoji) || "⛏️") + "×1";
        if (inv.saw) items += " " + ((M.SAW && M.SAW.emoji) || "✂️") + "×1";
        /* 🚣 猪界的筏要带状态后缀：烂在手上还是能推下水，玩家一眼分清（这一界的 🚣 不走上面那支——
           它的账在修筏人手里，光报「×1」等于报了一件还没生效的东西） */
        if (S.zid === "pig" && inv.ferry && !cst.gateOpen) {
            const pb = M.barrierOf(S.zid);
            items += " " + ((pb && pb.emoji) || "🚣") + (boatBroken() ? "(破)" : "(架筏去)");
        }
        const Talk = root.GameNpcTalk;
        const need = (Talk && Talk.questNeed) ? Talk.questNeed(cst) : ((Talk && Talk.QUEST_NEED) || 3);
        const qDone = (Talk && Talk.questDone) ? Talk.questDone(cst) : (cst.kills || 0);
        const pr = M.produceOf(S.zid);
        /* 复命那一行按形态各报各的账：斩妖数刀、采药数株，埋物与寻兽各交一件东西——
           后两样报的是"还没到手"这件事本身，具体在哪儿由村民那句话负责，HUD 不重抄一遍题面 */
        if (cst.keyQuest === 1 && qDone < need) {
            if (cst.questKind === "herb") items += " 📜 复命" + pr.emoji + " " + Math.min(qDone, need) + "/" + need;
            else if (cst.questKind === "dig") items += " 📜 复命🏺 尚未挖着";
            else if (cst.questKind === "beast") items += " 📜 复命🐾 尚未蹲到";
            else items += " 📜 复命斩妖 " + Math.min(qDone, need) + "/" + need;
        }
        /* 🧭 罗盘是整局带着的家当，不按界重来：上 HUD 报一声「小地图开着」，
           否则玩家会以为它和 🗝️ 一样每界重新找 */
        if (compassOwned()) items += " 🧭";
        set("map-items", items);
        /* 🌿 地形读数：脚下这一格 + 驱瘴倒计时，跟着帧刷新（减速与掉血是连续的，读数不能是静态图例） */
        const terrEl = document.getElementById("map-terrain");
        if (terrEl) {
            const txt = TR.hudText(terrainKindAt(S.player.x, S.player.y), wardLeftMs(now), resistLeftMs(now));
            const sw = swiftLeftMs(now);
            /* 🎣 钓的鱼只在"正在等"的时候报：读数一行行往地形格里塞，常驻一句"你能钓鱼"就成了噪声 */
            const fishing = S.fishMs > 0 && S.fishMs < FISH_MS;
            /* 🌳 摇树与 💧 泉眼同一手：站着的那三秒里报倒计时与余量，一走开就断（同 🎣） */
            const shaking = S.shakeMs > 0 && S.shakeMs < SHAKE_MS;
            const springing = S.springMs > 0 && S.springMs < SPRING_MS;
            const shakeLeft = Math.max(0, ((S.map && S.map.shakeSpots) || []).length - ((cst.shaken || []).length));
            /* 轻身的读数写在同一格里：它改的正是"脚下这格拖不拖得住我"，分两处报反而说不清 */
            terrEl.textContent = [txt, tideText(now), sw > 0 ? `💨 轻身 ${Math.ceil(sw / 1000)}s（移速 ×${S.swiftMul}，泥泞不拖脚）` : "",
                fishing ? `🎣 屏息候鱼 ${Math.ceil((FISH_MS - S.fishMs) / 1000)}s（这一界还有 ${fishLeft(cst)} 处渔位；一走开就断）` : "",
                shaking ? `🌳 摇树候果 ${Math.ceil((SHAKE_MS - S.shakeMs) / 1000)}s（这一界还能摇 ${shakeLeft} 棵；一走开就断）` : "",
                springing ? `💧 掬水而饮 ${Math.ceil((SPRING_MS - S.springMs) / 1000)}s（这一界还能饮 ${Math.max(0, M.SPRING_QUOTA - (cst.springs || 0))} 眼；一走开就断）` : ""]
                .filter(Boolean).join("　");
            terrEl.classList.toggle("d-none", !terrEl.textContent);
        }
        /* 🔥 放火：这一界有没有可烧的草决定它出不出场；余额烧光是"没火了"而不是"没这功能"，所以置灰而非隐藏 */
        const burnBtn = document.getElementById("map-burn");
        if (burnBtn) {
            const k = S.terrain && S.terrain.kind;
            const on = !!(k && k.burnable);
            burnBtn.classList.toggle("d-none", !on);
            if (on) {
                const quota = burnQuota();
                /* 老存档可能按「每章三把」烧过 2～3 把，而这一界重算出来的额度只剩 1～2 把：余额只许显示成 0 */
                const left = Math.max(0, quota - cst.burns);
                const px = Math.floor(S.player.x / M.TILE), py = Math.floor(S.player.y / M.TILE);
                const radius = drywoodReady(px, py, S.terrain, cst) ? TR.DRYWOOD_RADIUS : TR.BURN_RADIUS;
                burnBtn.textContent = "🔥 放火 " + left;
                burnBtn.disabled = left <= 0;
                burnBtn.title = left > 0
                    ? `🔥 放火：烧掉脚下 ${radius} 格内的${k.label}，永久生效；这一界还剩 ${left} 把。`
                    + (radius > TR.BURN_RADIUS ? ` 附近的枯枝会把外圈再推远 ${radius - TR.BURN_RADIUS} 格。` : "")
                    + (cst.inv.lamp > 0 ? ` 持灯放火，烟多罩 ${TR.SMOKE_LAMP_RADIUS} 格、多留 ${TR.SMOKE_LAMP_BONUS_MS / 1000} 秒。` : "")
                    : `🔥 这一界的火种已用尽（按毒量与草片给 ${quota} 把），烧完就真没了。`;
            }
        }
        /* 走/跑按钮：这一界的鞋还没上脚就藏起来，别给玩家一个按了没反应的按钮；文案跟着实际步态翻面（按住 Shift 时也会实时变）。
           那根气力条不再跟着按钮藏——步行也费气力，没鞋的人同样得看得见这根条 */
        const ready = shoeReady();
        const runBtn = document.getElementById("map-run");
        if (runBtn) {
            runBtn.classList.toggle("d-none", !ready);
            const run = isRunning();
            runBtn.textContent = run ? "🏃 奔跑" : "🚶 步行";
            runBtn.title = (GAME.runMode ? "默认奔跑" : "默认步行") + "：点一下换步态，按住 Shift 临时反过来"
                + (isTired() ? `（力竭：站住回气到 ${Math.ceil(M.STAM_MAX * M.STAM_TIRED_EXIT)} 点）` : "（跑一格耗 1 点气力）");
        }
        /* 🎒 行囊那一颗：空包就藏（与「没鞋的界不该撞见 🚶」同一条规矩）。它跨章带走的只有 🍘 干粮，
           所以显示的就是枚数——不做面板，一眼数得清的东西别逼玩家再开一层窗。 */
        const bagBtn = document.getElementById("map-bag");
        if (bagBtn) {
            const n = bagCount();
            bagBtn.classList.toggle("d-none", n <= 0);
            bagBtn.textContent = "🎒 干粮 ×" + n;
            bagBtn.title = `🎒 行囊：点一下吃一枚 ${M.SNACK.emoji} ${M.SNACK.name}，还的是这一界那口气。`;
        }
        /* 💎 碎片（整局账，与 🎒 行囊同族）：只在真有货时出场——空账摆一颗 0 读数是噪声。
           2026-10-21 起每张卡各一本账：HUD 报「共几枚 / 几种 / 能合几张」，具体哪张卡在 title 里逐行列 */
        const shardEl = document.getElementById("map-shards");
        if (shardEl) {
            const stacks = root.shardStacks ? root.shardStacks() : [];
            const total = stacks.reduce((a, s) => a + s.count, 0);
            const canCraft = stacks.filter((s) => s.count >= s.cost
                && (!root.getOwnedCount || root.getOwnedCount(s.cardId) < 3)).length;
            shardEl.classList.toggle("d-none", total <= 0);
            if (total > 0) {
                /* 脸改走 SVG（SvgTemplates.shardIcon）：emoji 里能表达「碎片」的那枚超出本机字形池，
                   低位的替代字形又读成病菌——晶石这一枚自己画，缩放不吃字号，暗底亮底都不糊 */
                const icon = (root.SvgTemplates && root.SvgTemplates.shardIcon) ? root.SvgTemplates.shardIcon(null, 13) : "◆";
                shardEl.innerHTML = `${icon} ${total} 枚 · ${stacks.length} 种${canCraft ? ` · 可合 ${canCraft} 张` : ""}`;
                shardEl.title = `碎片：共 ${total} 枚、${stacks.length} 种（跨章带得走）。\n`
                    + stacks.map((s) => `${s.card.emoji} ${s.card.name} ${s.count}/${s.cost}`).join("\n") + "\n"
                    + `每张卡各一本账，只合它自己：蓝 2 / 紫 5 / 橙 3 枚。合成与明细在 🃏 卡牌管理。\n`
                    + `白卡照旧直接掉落整卡，不走碎片。`;
            }
        }
        /* 🏃 那口气的条：**一直露脸**。步行也费气力，再把这条藏在「有没有鞋」后面，
           玩家走了半张图才会撞见一个没解释过的力竭。力竭期间加一个常驻标记与琥珀色 */
        if (stamEl) {
            const left = stamLeft();
            const tired = isTired();
            const pct = M.STAM_MAX > 0 ? Math.round(left * 100 / M.STAM_MAX) : 0;
            stamEl.classList.remove("d-none");
            stamEl.classList.toggle("stam-empty", left <= 0);
            stamEl.classList.toggle("stam-tired", tired);
            stamEl.textContent = "🏃 " + left + "/" + M.STAM_MAX + (tired ? " · 力竭" : "");
            stamEl.style.setProperty("--stam", pct + "%");
            stamEl.title = `🏃 跑一格 1 点、走四格 1 点；站住 ${Math.round(M.STAM_REST_DELAY_MS / 1000)} 秒回气。力竭：跑不动、走慢 1/4；🍘/🔥 回满。`;
        }
        const exile = S.ents.find((e) => e.exiledKing);
        const leadersDown = chapterLeadersFallen(S.zid);
        const idx = root.currentChapterIndex ? root.currentChapterIndex() : 1;
        const needPass = idx < C.CHAPTER_ORDER.length && leadersDown && cst.passQuest !== 2 && !exile;
        /* 🚧 障带挡路：只有玩家还在带的这一侧、门也没架开时才提示。
           它排在结界之前——那是「走不到」而不是「打不过」，玩家得先知道对面为什么过不去 */
        const barrier = S.map.river ? M.barrierOf(S.zid) : null;
        const blockedByBarrier = !!(barrier && !cst.gateOpen &&
            Math.floor(S.player.x / M.TILE) < S.map.river.x);
        /* 目标按玩家真正要办的顺序说：欠账 → 阻 → 结界 → 复命 → 王座（复命才是开路的钥匙，王座只给信物） */
        let goal = "✅ 本区域已肃清：继续探索，或点「开始战斗」另寻对手";
        if (exile) goal = `🚩 过所拦路：${(exile.label || "").replace(" · 过所", "")}押在这一界，账不清则路引不开`;
        /* 钥匙已在手上：目标行认「已备」，直接把玩家送去闸口——从前只会说「寻」，
           揣着钥匙的人照旧被指去找东西。破筏那一界另说：筏子烂着架不开门，
           「已备」是假话，改口修筏（文案住 mapdata 的 BOAT.goal） */
        else if (blockedByBarrier) goal = cst.inv.ferry && !boatBroken()
            ? `${barrier.sign}：${barrier.emoji}「${barrier.name}」已备——带去 ${barrier.gate} ${barrier.gateName}${barrier.openWord}，或去${barrier.gap}${barrier.detour}`
            : (cst.inv.ferry
                ? `${barrier.sign}：${barrier.emoji} ${(M.BOAT && M.BOAT.goal) || "先寻亥厨子修筏"}，或去${barrier.gap}${barrier.detour}`
                : `${barrier.sign}：寻 ${barrier.emoji}「${barrier.name}」${barrier.openWord} ${barrier.gate} ${barrier.gateName}，或去${barrier.gap}${barrier.detour}`);
        else if (boss && boss.locked) goal = "🔒 王座被结界护住：先击败本章节领袖";
        else if (needPass) goal = "📜 两位领袖已陨——回头顶 ❗ 的村民处复命换路引";
        else if (boss) goal = "⚔️ 王座已解锁：击败王可取信物，开路要回村民处复命";
        /* 🏮 十灯夜行：终章站在王座前（无论解没解锁），目标行把余暗明说——软目标，不是闸：
           一盏不点直冲王座也是路，只是那一身黑全算进他的攻防 */
        if (boss && S.zid === "dragon") {
            const d = lampDimming();
            goal += d.dark > 0
                ? `　⛓ 云渊之暗 ${d.dark}/${d.total}：拾一盏灯，少一层`
                : `　☀ 满界灯明：这一战没有黑暗给他垫手`;
        }
        set("map-goal", goal);
        syncZoomHud();
    }

    function toggleEnabled() {
        GAME.mapMode = !enabled();
        if (root.GameViews) root.GameViews.sync();
        if (root.GameLog) GameLog.push(GAME.mapMode
            ? "🗺️ 地图已展开：踩上敌格才算推图——点位清除、补给掉落、本章击杀都跟着来。"
            : "🗺️ 地图已收起：舞台只剩战斗，不清点位、不掉补给、推不了这一界的路。开仗照旧在 ▶️／🎲 那颗，或用顶栏 📨 请战帖点名叫阵。", "info");
        return GAME.mapMode;
    }

    /* dropProgress=false：仅丢弃缓存地图（读档后按新 mapState 重建） */
    function resetAll(dropProgress) {
        if (dropProgress) GAME.mapState = {};
        S.area = null;
        S.caveBackup = null;
        M.setMapSize(M.DEFAULT_SIZE.w, M.DEFAULT_SIZE.h);
        S.map = null;
        S.zid = null;
        S.ents = [];
        S.pending = null;
        S.fog = S.fov = null;
        variant = 0;    /* 护栏旋钮不跨用例残留：下一片山野从第 0 片重新算 */
        S.terrain = null;
        S.lastTile = -1;
        S.wardUntil = 0;
        S.resistUntil = 0;
        S.swiftUntil = 0;
        S.swiftMul = 1;
        S.fishMs = 0; S.fishAt = 0;
        S.shakeMs = 0; S.shakeAt = 0;
        S.springMs = 0; S.springAt = 0;
        S.stamIdle = 0; S.stamRegenAcc = 0;
        S.lead = null;
        terrIntro.clear();
        S.fx = [];
        S.dust = [];
        S.footprints = [];
        S.smokes = [];
        if (root.MapScenery) root.MapScenery.invalidate();
    }

    /* ---------- 🧾 一路总账：只在终章那一句回头账后面再摊一遍前面的界 ----------
       与上面那句 📖 同一套账、同一批读点，一个数都不在这里重算：
       界兽＝那一界 laidBeasts 减 metBeasts，果子＝GROVE_QUOTA 减 groves，
       泉眼＝那一界实撒的眼数（build 时写下的 springTotal）减已饮的 springs——
       与 📖 同一个减法，所以同一界不会这边说「走得干净」、那边又欠几眼。
       ⚠️ 刻意不报的三样：箱子（要问场上的 ents，出了本界就没有"场"）、树（shakeSpots 是地图属性、不入档）、
       鱼（本界渔位总数同样不入档）——量不到的东西不许写成 0，那比不说更坏。
       泉眼能报，恰恰因为 build 把实撒的眼数写进了册子；旧档没那个键时按 0 算（宁可不报，不按配额补）。
       只数**严格排在终章之前**、而且真建过图（laidBeasts 非空）的那些界；终章自己那一界归上面那句，不报第二遍。 */
    function roadLedgerLine() {
        const order = C.CHAPTER_ORDER;
        if (!GAME.mapState) return "";
        let beast = 0, fruit = 0, spring = 0, seen = 0;
        order.slice(0, order.length - 1).forEach((k) => {
            const e = GAME.mapState[k];
            if (!e || !Array.isArray(e.laidBeasts) || !e.laidBeasts.length) return;
            seen++;
            const met = Array.isArray(e.metBeasts) ? e.metBeasts : [];
            beast += Math.max(0, e.laidBeasts.length - met.length);
            fruit += Math.max(0, M.GROVE_QUOTA - (Number(e.groves) || 0));
            spring += springsLeftIn(e);
        });
        if (!seen) return "";
        const bits = [];
        if (beast) bits.push(`${beast} 只界兽没照面`);
        if (fruit) bits.push(`${fruit} 颗果子没摘`);
        if (spring) bits.push(`${spring} 眼泉没饮`);
        if (!bits.length) return `🧾 一路的账：前面 ${seen} 界走得干净——界兽都开了口，果子与泉眼也没替你留着。`;
        return `🧾 一路的账：这一路还欠着 ${bits.join("、")}——格子不会自己走过来。`;
    }

    /* 💧 这一界还欠几眼泉：实撒的眼数（build 写进 st.springTotal）夹掉已饮的 springs，
       再夹一次配额兜底。泉位是地图属性，除了这个数没有第二个读点——📖 与 🧾 都问这一句。 */
    function springsLeftIn(st) {
        const total = Math.min(M.SPRING_QUOTA, Number(st.springTotal) || 0);
        return Math.max(0, total - (Number(st.springs) || 0));
    }

    /* ---------- 📖 章末回头账：这一界还欠着几件 ----------
       只报四样：没开的箱子、没见着的界兽、没摘的果子、没饮的泉眼——都是玩家自己走出来的账。
       四样各问各的读点：箱子问场上（consume 会把开过的那只摘走）、果子问配额（摘过的那棵树还站着，
       所以只能看 GROVE_QUOTA 还剩几回）、界兽问这一界那两本册子（落过地减去开过口）、
       泉眼问 build 写下的实撒眼数减已饮（泉位是地图属性，场上那张表就是这一界的真身）。
       地图不在本界（章节目录回看、跨章之后才读档）就一个字都不说：拿别的界的账冒充这一界，比不说更坏。
       终章那一句后面多挂一行 🧾 一路总账——它是这一句的尾巴，不是第二个读点：ui/story 两侧仍然只问 chapterMissedLine */
    /* 📊 这一界走亮了百分之几：永久记忆层里亮着的可走格 ÷ 这一界真能走的格。
       分母只数能走的格——墙与界外永远不亮，把它们算进分母，一格没走的界也会被说成"走了一半"。
       只认记忆层（S.fog）：当前视野（S.fov）是这一帧看得见，挪开就散，不能当走过的证明。
       雾关着就没有这本账（记忆层根本不生成），返回 null，调用处一个字都不说；
       取整后不许凑到 100——只有每一格真能走到的地方都亮了，才配说"没有哪一格还黑着"。 */
    function litPercent() {
        if (!fogOn || !S.map || !S.map.grid || !S.fog) return null;
        let total = 0, lit = 0;
        for (let ty = 0; ty < M.MAP_H; ty++) {
            for (let tx = 0; tx < M.MAP_W; tx++) {
                if (!walkable(S.map.grid, tx, ty)) continue;
                total++;
                if (S.fog[ty * M.MAP_W + tx]) lit++;
            }
        }
        if (!total) return null;
        return lit >= total ? 100 : Math.min(99, Math.round(lit * 100 / total));
    }

    function chapterMissedLine(zid) {
        if (!zid || !S.map || !S.ents || S.zid !== zid) return "";
        const st = chapterState(zid);
        const chest = S.ents.filter((e) => e.kind === "chest").length;
        const beast = Math.max(0, st.laidBeasts.length - st.metBeasts.length);
        const fruit = Math.max(0, Math.min(M.GROVE_QUOTA - st.groves,
            S.ents.filter((e) => e.kind === "grove").length));
        /* 泉眼只认场上撒出来的那几眼：没撒出来的不算欠（一片没活水的界不该凭空背两眼） */
        const spring = Math.max(0, Math.min(springsLeftIn(st),
            (S.map.springSpots || []).length));
        const bits = [];
        if (chest) bits.push(`${chest} 只箱子没开`);
        if (beast) bits.push(`${beast} 只界兽没见着`);
        if (fruit) bits.push(`${fruit} 颗果子没摘`);
        if (spring) bits.push(`${spring} 眼泉没饮`);
        const here = bits.length
            ? `📖 回头账：这一界还剩 ${bits.join("、")}——过了这道门，它们就留在身后了。`
            : "📖 回头账：箱子开净了，界兽都照过面，果子也没剩，泉眼也饮过了——这一界走得干净。";
        const lit = litPercent();
        const litLine = lit === null ? ""
            : (lit >= 100 ? "这一界你走亮了 100%——没有哪一格还黑着。" : `这一界你走亮了 ${lit}%。`);
        const hereLit = here + (litLine ? " " + litLine : "");
        /* 终章那一界才在后面补一路总账：前面每一界各自结清，走到最后一道门才值得一句"这一路" */
        const last = C.CHAPTER_ORDER[C.CHAPTER_ORDER.length - 1];
        const road = zid === last ? roadLedgerLine() : "";
        return road ? `${hereLit}\n${road}` : hereLit;
    }

    /* 🚩 过所开口那一句要的「图上的账」：脚下这一界现读的三笔数——斩了几只、清了几处点位、路走亮几成。
       唯一读点：story.js 只许问这一句，别处不许再抄一份账（与上面 📖 chapterMissedLine 同一条口径）。
       ⚠️ 三笔都是**此刻脚下这一界**的账，所以这一支不认参数、只认 S.zid：过所王是被押到下一界的路上拦人的，
          拿他自己的老家冒充这一界，比不说更坏（chapterMissedLine 那句靠 zid===S.zid 早退，这里连那个岔路都没有）。
       lit 那一笔跟着 litPercent 闭嘴：雾关着时它是 null，调用处那一截整段不出现，绝不写 "0%" 糊弄人。
       没建图（剧情回放、换界那一拍之前）返回 null：一个字都不说。 */
    function mapTally() {
        if (inCave() || !S.map || !S.ents) return null;
        const st = chapterState(S.zid);
        const cleared = (st.cleared || []).filter((id) => String(id).indexOf("c1_") !== 0);
        return { zid: S.zid, kills: st.kills || 0, cleared: cleared.length, lit: litPercent() };
    }

    const GameMap = {
        show, hide, ensure, resize, toggleEnabled, enabled, isMapVisible, screenToWorld, addFx,
        enterCave, exitCave, caveInfo,
        onBattleResolved, refreshEntities, updateHud, resetAll, currentMapZid, noteCardLoss, rearmEncounter,
        /* ✊ 猜拳的三枚读点：battle.js 问这一句、也只在答完时写这一句，别在战斗层再摸一遍实体 */
        gambleGate, markGambled, markGambledAway,
        /* ✂️ 砍砸弹窗的两个出口：ui.js 的按钮与关闭事件都只许回这一句，别处不许代答 */
        respondCarve,
        /* 🏺 与 🐾 委托一的另两副面孔，npctalk 只许问这六句：
           两枚可解性闸门（解不开就不排这一形态，不开空头委托）、
           两枚读数（村民那句话里的地形、候选数与实距）、
           两支落笔（接单那一刻把答案格钉死／把靶钉在兽身上） */
        digReady, quarryReady, buriedInfo, quarryInfo, placeBuried, markQuarry,
        advanceChapter, chapterLeadersFallen,
        chapterMissedLine,  /* 📖 完结卡的回头账：只许 story.js 经 GameHooks 问这一句，别处不另数一遍 */
        mapTally,      /* 🚩 过所那句「图上的账」的三个现读数：只许 story.js 问这一句，story 侧不抄第二本账 */
        setFogEnabled, setSkinEnabled,
        setVariant,     /* 只给护栏用例拧的生成器旋钮（见上面 variant 那段）：产品路径不碰，resetAll 归零 */
        burnPatch,
        /* 🔥 烧卡那本每界账的两个口：player.js 只许问与写这两句，别自己往 mapState 里塞半张表 */
        burnUsed, markBurnUsed,
        shoeReady,      /* ui.js 的步态按钮闸门：只许问这一句，别在别处再读一遍本章的鞋账 */
        /* 🏃 那口气的唯一读点（帮助文案、HUD、用例都问这一句，别处不许再写那个数）
           与步态按钮的唯一决策处（力竭时它返回 "tired"，ui.js 只负责把这句话念出来） */
        stamInfo: () => ({
            max: M.STAM_MAX, left: stamLeft(), ready: shoeReady(), tired: isTired(),
            walkTiles: M.STAM_WALK_TILES, walkAcc: chapterState(S.zid).walkAcc || 0,
            walkCost: 1, restDelayMs: M.STAM_REST_DELAY_MS, regenMs: M.STAM_REGEN_MS,
            tiredExit: Math.ceil(M.STAM_MAX * M.STAM_TIRED_EXIT), tiredSpeed: M.STAM_TIRED_SPEED
        }),
        snackHint,      /* 跑光那一刻那句指路的唯一出处：只许 spendStamina 那条话接它，别处再请一次就是第二处方位 */
        toggleGait,
        /* 🎒 行囊那一颗按钮的唯一决策处：ui.js 只把三种结果念出来，不读第二遍行囊账与气力账 */
        eatSnack,
        bagInfo: () => ({ snack: bagCount(), cap: M.SNACK_CAP }),
        /* 🧾 背包面板的唯一只读口：两本账一份清单，ui.js 只渲染不数数 */
        bagView,
        /* 📨 请战帖的只读口：顶栏那颗钮要报"手里几封"，也只经这一句问——
           ui.js 不许翻 GAME.bag 那本账（与上面 🎒 同一条规矩：两处读＝"还剩几封"会有两个答案） */
        letterInfo: () => ({ count: letterCount(), cap: M.LETTER_CAP }),
        /* 📱 触屏寻路的唯一地基：这一格踩不踩得住。界外按 WALL 算（tileAt 已夹），
           mobile.js 只许问这一句，绝不在输入层复制一份 WALKABLE 表——那是第二把尺。 */
        walkableTile: (tx, ty) => walkable(S.map && S.map.grid, tx, ty),
        /* 🏹 先手那一判的纯函数出口：只用来量「这一格四邻还剩几条路」，用例也问这一句，别在测试里另抄一份 */
        firstStrikeAt: (grid, tx, ty) => openNeighborsAt(grid, tx, ty),
        pocketHint,     /* 结界那两句提示的唯一出处：battle.js 也问这一句，别在两处各写一遍方位 */
        lampDimming,    /* 🏮 十灯夜行那本灯账的唯一算处：入场券、目标行、用例都问这一句，别在别处再数一遍 lamp 前缀 */
        roamQuota,      /* 野怪终身限量的唯一读点（按图幅档位）：帮助文案与护栏都问这一句，别再抄 28/14/7 */
        /* 🎣 垂钓的三个数与"正在等"的读数：帮助文案、HUD、用例都问这一句，别在别处抄 3000/2/0.08 */
        fishInfo: () => ({
            ms: FISH_MS, quota: FISH_QUOTA, healPercent: FISH_HEAL, pondMin: POND_MIN, spotQuota: FISH_SPOT,
            spots: (S.map && S.map.fishSpots) || [],
            left: fishLeft(chapterState(S.zid)),
            charging: S.fishMs > 0, progress: S.fishMs,
            at: { x: S.player.x, y: S.player.y }
        }),
        /* 🌳 摇树与 💧 泉眼的数与"正在等"的读数：同 🎣 一族，帮助文案与用例只问这两句 */
        shakeInfo: () => ({
            ms: SHAKE_MS, healPercent: SHAKE_HEAL, gap: SHAKE_GAP,
            spots: (S.map && S.map.shakeSpots) || [],
            left: Math.max(0, ((S.map && S.map.shakeSpots) || []).length - ((chapterState(S.zid).shaken || []).length)),
            charging: S.shakeMs > 0, progress: S.shakeMs,
            at: { x: S.player.x, y: S.player.y }
        }),
        springInfo: () => ({
            ms: SPRING_MS, manaPercent: SPRING_MANA, min: SPRING_MIN, quota: M.SPRING_QUOTA,
            spots: (S.map && S.map.springSpots) || [],
            left: Math.max(0, M.SPRING_QUOTA - (chapterState(S.zid).springs || 0)),
            charging: S.springMs > 0, progress: S.springMs,
            at: { x: S.player.x, y: S.player.y }
        }),
        /* 🌊 潮信的那几个数与"此刻哪一拍"的唯一读点：帮助文案、HUD、用例都问这一句，
           别在别处再抄一遍 24000／8（那两个数住在 mapdata，与跑鞋那口气同一张表） */
        tideInfo: () => {
            const t = S.map && S.map.tide;
            if (!t) return null;
            return {
                ms: TIDE_PHASE_MS, max: TIDE_MAX_CELLS, level: t.level, word: TIDE_WORD[t.level],
                next: tideNextLevel(t), nextWord: TIDE_NEXT_WORD[tideNextLevel(t)],
                leftMs: t.nextAt ? Math.max(0, t.nextAt - performance.now()) : TIDE_PHASE_MS,
                hi: t.hi.length, lo: t.lo.length, wet: t.wet, dry: t.dry, spared: t.spared,
                /* 潮沿此刻在不在你脚下：HUD 不单独报这一句（站得住这件事你自己看得见），
                   护栏用例拿它量「玩家脚下那一格潮水一律绕开」 */
                underFoot: t.hi.some((c) => c.i === tileIndex(S.player.x, S.player.y))
            };
        },
        /* 换拍只由主循环与护栏用例拧（与 setVariant 同一条口径：玩家手里没有这个开关） */
        tideShift,
        terrainInfo: () => ({
            layer: S.terrain, underFoot: terrainKindAt(S.player.x, S.player.y),
            wardLeft: wardLeftMs(), resistLeft: resistLeftMs(),
            burnsLeft: Math.max(0, burnQuota() - chapterState(S.zid).burns),
            burnQuota: burnQuota()
        }),
        lampAskInfo: () => ({
            /* 🌫 雾里替你点灯的那几个数与"路上是否已有一只"的读数：帮助文案、用例都问这一句，
               别处不许再抄一遍那两个常量——抄一份就多一处会跟着漂移的账 */
            idleMs: S.lampIdleMs, needMs: LAMP_IDLE_MS, coolMs: LAMP_COOL_MS,
            askTiles: LAMP_ASK_TILES, sayTiles: LAMP_SAY_TILES, homeMs: LAMP_HOME_MS, runSpeed: LAMP_RUN_SPEED,
            dark: lampDarkIdle(),
            running: (S.ents || []).filter((e) => !!e.lampRun).length
        }),
        lampDir: dirWord,     /* 八方位的唯一算处：用例问这一句，别在 UI 层再排一遍罗盘 */
        stepZoom, resetZoom, zoomMul: mapZoomMul, zoomBounds: () => ({ min: ZOOM_MIN, max: ZOOM_MAX, notch: ZOOM_NOTCH, def: ZOOM_DEFAULT }),
        talkState,
        /* 🐾 主动搭话 / 👣 跟走：UI 与用例只经这两个出口，不在别处再写一遍按键与距离 */
        greetBeast, startLead, cancelLead,
        leadInfo: () => ({ active: !!S.lead, id: S.lead && S.lead.id, tiles: (S.lead && S.lead.tiles) || 0, dropTiles: BEAST_LEAD_DROP_TILES }),
        /* 🖌 交互字形与靠近反馈的唯一出口（纯表现层）：渲染层与用例只经这几句问，别处不许另抄一套字形表 */
        interact: {
            views: ENT_VIEW,
            shapes: () => Object.keys(ENT_SHAPES),
            shapeOf: entShapeOf,
            drawFace: drawEntFace,
            nearTiles: NEAR_VIS_TILES,
            nearK, nearLift, nearBreathe, nearReactive, reduceMotion: reduceMotionOn
        },
        get state() { return S; }
    };
    root.GameMap = GameMap;
})(typeof globalThis !== "undefined" ? globalThis : window);
