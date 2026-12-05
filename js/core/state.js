/* =========================================================
 * state.js — 全局游戏状态与常量（无 DOM 依赖）
 * ========================================================= */
(function (root) {
    "use strict";

    const STORAGE_KEY = "liyue_shenhua_save_v3";

    /* 负面状态（免疫可抵挡） */
    const NEGATIVE_STATUS = [
        "burn", "poison", "bleed", "water", "stun", "charm", "fear",
        "atkDown", "defDown", "critDown", "dodgeDown", "resDown", "mark", "flameField"
    ];

    /* 🔥 传染表（2026-10 设计裁定）：敌人被击杀时，尸体上这些负面状态递给下一个活口，
       带走的是"还剩几回合"（引擎没有层数概念，status.js 的重叠规则取 dur 最大值）。
       只收「伤害放大 / 每回合掉血」这一类：atkDown、defDown、critDown、dodgeDown、resDown、fear
       挂在宿主自己的面板上，下一个敌人进场时面板本来就是满的，传过去等于没传；
       stun、charm 传过去反而白送对面一回合——那是奖励，不是惩罚 */
    const CONTAGIOUS_STATUS = ["burn", "poison", "flameField", "bleed", "water", "mark"];

    const STATUS_INFO = {
        burn: { emoji: "🔥", desc: "燃烧：受到的伤害增加50%" },
        poison: { emoji: "☠️", desc: "中毒：每回合损失5%最大生命" },
        bleed: { emoji: "💉", desc: "流血：被攻击时额外损失5%最大生命" },
        water: { emoji: "💧", desc: "水蚀：受到伤害增加20%，闪避降低" },
        stun: { emoji: "💫", desc: "眩晕：无法行动" },
        charm: { emoji: "😍", desc: "魅惑：无法攻击，暴击/闪避归0" },
        fear: { emoji: "😨", desc: "恐惧：攻击与防御降低30%" },
        shield: { emoji: "🛡️", desc: "护盾：优先吸收伤害" },
        regen: { emoji: "🌿", desc: "再生：每回合恢复生命" },
        mpRegen: { emoji: "🔵", desc: "回能：每回合恢复MP" },
        atkUp: { emoji: "⬆️", desc: "攻击提升" },
        defUp: { emoji: "🛡️", desc: "防御提升" },
        critUp: { emoji: "💥", desc: "暴击提升" },
        dodgeUp: { emoji: "🌀", desc: "闪避提升" },
        atkDown: { emoji: "⬇️", desc: "攻击降低" },
        defDown: { emoji: "🛡️", desc: "防御降低" },
        mresUp: { emoji: "🔮", desc: "法抗提升：受到的法术伤害按比例减少" },
        resDown: { emoji: "🔯", desc: "法抗降低：受到的法术伤害减少量下降" },
        critDown: { emoji: "💥", desc: "暴击降低" },
        dodgeDown: { emoji: "🌀", desc: "闪避降低" },
        reflect: { emoji: "🔄", desc: "反弹：把落在自己身上的伤害按比例弹回攻击者（护盾挡掉的不弹）" },
        damageReduce: { emoji: "🧱", desc: "减伤：受到伤害降低" },
        immune: { emoji: "✨", desc: "免疫：免疫负面状态" },
        invincible: { emoji: "🌟", desc: "无敌：免疫伤害" },
        mark: { emoji: "🎯", desc: "标记：受到攻击时额外受伤" },
        counter: { emoji: "↩️", desc: "反击：受击时概率反击" },
        flameField: { emoji: "🔥", desc: "火焰领域：每回合损失生命" },
        doubleAttack: { emoji: "⚔️", desc: "连攻：攻击次数增加" }
    };

    const STATUS_KEY_MAP = {
        burn: "burn", poison: "poison", bleed: "bleed", water: "water",
        stun: "stun", charm: "charm", fear: "fear", shield: "shield",
        dodgeup: "dodgeUp", dodgeuppercent: "dodgeUp", dodgedown: "dodgeDown",
        defup: "defUp", defuppercent: "defUp", defdown: "defDown", defdownpercent: "defDown",
        atkup: "atkUp", atkuppercent: "atkUp", atkupflat: "atkUpFlat", atkdown: "atkDown", atkdownpercent: "atkDown",
        critup: "critUp", crituppercent: "critUp", critdown: "critDown", critdownpercent: "critDown",
        mresup: "mresUp", mresuppercent: "mresUp", resdown: "resDown", resdownpoints: "resDown",
        dodgedownpercent: "dodgeDown", regen: "regen", regenpercent: "regen",
        mpregen: "mpRegen", mpregenpercent: "mpRegen", reflect: "reflect", reflectpercent: "reflect",
        damagereduce: "damageReduce", damagereducepercent: "damageReduce",
        mark: "mark", immune: "immune", immuneall: "immune",
        invincible: "invincible", invuln: "invincible",
        counter: "counter", doubleattack: "doubleAttack", flamefield: "flameField"
    };

    /* 小说模式：章节顺序（与剧情引擎的生肖顺序一致，zone = ceil(章/3)） */
    const CHAPTER_ORDER = ["rat", "ox", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig", "tiger", "dragon"];
    const CHAPTER_META = {
        rat:     { zh: "鼠", name: "子鼠", emoji: "🐭", zone: 1, num: "一" },
        ox:      { zh: "牛", name: "丑牛", emoji: "🐂", zone: 1, num: "二" },
        rabbit:  { zh: "兔", name: "卯兔", emoji: "🐇", zone: 1, num: "三" },
        snake:   { zh: "蛇", name: "巳蛇", emoji: "🐍", zone: 2, num: "四" },
        horse:   { zh: "马", name: "午马", emoji: "🐎", zone: 2, num: "五" },
        sheep:   { zh: "羊", name: "未羊", emoji: "🐑", zone: 2, num: "六" },
        monkey:  { zh: "猴", name: "申猴", emoji: "🐒", zone: 3, num: "七" },
        chicken: { zh: "鸡", name: "酉鸡", emoji: "🐓", zone: 3, num: "八" },
        dog:     { zh: "狗", name: "戌狗", emoji: "🐕", zone: 3, num: "九" },
        pig:     { zh: "猪", name: "亥猪", emoji: "🐖", zone: 4, num: "十" },
        tiger:   { zh: "虎", name: "寅虎", emoji: "🐯", zone: 4, num: "十一" },
        dragon:  { zh: "龙", name: "辰龙", emoji: "🐉", zone: 4, num: "十二" }
    };

    /* 全局可变状态 */
    const GAME = {
        data: null,
        player: null,
        enemies: [],
        selectedEnemyIndex: 0,
        lastEnemyDef: null,
        lastBattleOpts: null,
        hearRounds: 0,        // 🕯「听他说完」那一场的回合账（本场账，开战重定、不入存档）：站满它，过所王收招让路
        exileAskKey: null,    // 🚩 过所那一问的「本场已问过」凭据：运行时账、不入存档，播卡时按下、战斗真开起来时清
        unlockedCards: [],
        deployedCards: [],
        battleDeck: [],
        schoolCounts: {},      // 🎭 流派共鸣：本场各流派在部署牌库里的张数，开战算一次（运行时账，不入存档）
        discardPile: [],
        banishedCards: [],  // 本场被敌人偷走/封印的卡 id，抽牌与重建牌库都要跳过
        hand: [],
        turn: 0,
        phase: "idle", // idle / player / enemy / ended
        battleActive: false,
        busy: false,
        canRestart: false,   // 重开闸：只在战败结算尾部打开，开战时关上——胜利/逃跑没有「再来一次」
        playCardsLimit: 1,
        drawPerTurn: 2,
        handMax: 4,
        battleSpeed: 1,     // 战斗倍速（0.5/1/2）：缩放敌方回合等待时长；由设置面板记忆（独立于存档键）
        playedThisTurn: 0,
        extraPlaysThisTurn: 0,   // 本场临时+出的「本回合可出牌」额度，每次玩家回合开始时清零
        drawBonusPerTurn: 0,     // 「封牌换抽」换来的每回合额外抽牌，整场有效，开新战斗清零
        focusCard: null,         // 凝神必须钉在手牌对象引用上；同 id 副本与 splice 后的下标都不能当身份
        focusMarkedTurn: 0,
        focusDrawPenalty: 0,     // 已标记、尚未在下一玩家回合扣掉的那 1 张抽牌
        focusUsedThisTurn: false,
        comboType: null,         // 🔥 跨卡连段：连续打出的同牌型（attack/defense/skill），只做表现计数，不进存档
        comboCount: 0,
        selectedCardIndex: null,
        deadUniques: [],
        chapterIndex: null,   // 章节游标：掌柜复命才前进。null＝老档没这字段，首次读取按 deadUniques 反推一次
        wanderingKing: null,  // 过所王：上一界弃国追来的那位王（敌 id）；欠着它，掌柜不给开下一张路引
        revengeQueue: [],   // 复仇形态队列：逃跑敌人 50% 概率进入；地图上同种敌人头顶 💢；王子/公主无同种时直接刷复仇宿主
        defeatedNormal: [], // 曾被正常击败过的普通野怪 id（碾压秒杀的「打过一次」名册；随存档持久化）
        crushEnabled: false, // ⚡ 碾压秒杀开关：由设置面板记忆同步（同 battleSpeed 口径，不占存档键）
        mapMode: true,      // 地图探索开关；关闭后回到纯「点击开始战斗」流程
        mapState: {},       // { [zid]: { cleared: [], opened: [], bonus: [], roam: [], kills: 0, fog: "01串", gateOpen: 0|1, inv: { lamp: n, key: n, ferry: 0|1 }, shoe: 0|1 } }——一界一片山野，没有"第几片"这一维
        mapEncounter: null, // 本次战斗源自哪张地图的哪个格子
        runMode: true,       // 本界拾过 👟 跑鞋后的默认步态：真为奔跑、假为步行；按住 Shift 临时反过来（换界即重新清零，见 GameMap.shoeReady）
        stats: { wins: 0, losses: 0, escapes: 0, kills: 0, crits: 0, dodges: 0, dmgDealt: 0, dmgTaken: 0, codexRewards: 0, chapterUnlocksUntil: 0, packsCleared: 0 }, // 📊 生涯统计：随存档持久化（chapterUnlocksUntil＝「📖 章节发卡」已发到第几章；packsCleared＝🤝 破过的扎堆守藏圈数，图鉴「群居习性」认这一笔）
        rewardPity: 0,       // 战后三选一保底：连续未触发计数，满 5 场必出一次
        compass: false,      // 🧭 罗盘（小地图）：2026-10-28 起小地图是道具，不是常驻 UI——路上那位 🧭 罗盘匠
                             // 三局两胜赢下整场才到手，**整局永久**（跨章不掉）。旧档没这个键＝没有（不回补，
                             // 与「旧档全不用管」同一条口径）；读点全在 save.js 的载荷／读回与 gamemap 的画图闸。
        bag: { snack: 0, letter: 0 },   // 🎒 行囊（跨章背包）：路上拾起的 🍘 行路干粮与 📨 请战帖都收在这儿——还有一格就收，**不问这一枚用不用得上**（2026-10-17 改）；跨章不走丢、也随存档走。
                             // 它要还的那口气（mapState[zid].stam）仍旧是界内账，所以"在哪一界吃就还哪一界的力气"；
                             // 上限与文案都在 mapdata 的 SNACK_CAP／SNACK（别处不许再写一个数）
        shards: {}, // 💎 碎片（2026-10-21 起每张卡各一本账）：键是 **cardId**，值是这张卡自己的碎片枚数，
                             // A 的碎片永远合不出 B。随机发牌先 roll 稀有度、再挑该档一张没满 3 本的卡，落的是那张卡的碎片；
                             // 白卡不产碎片、照旧直落整卡。旧档的 blue/purple/orange 三键在 save.js 读档时一律丢弃。
                             // 与 bag／stats 同族——跟着整局走、随存档走，不进 mapState（那是一界一片山野）。
                             // 产出/价码两张表的唯一真源在 player.js 的 SHARD_YIELD／SHARD_COST，合成入口只有 craftCard() 一个
        runSalt: 0, // 🎲 本局配点摇动的种子（2026-10-21，D-1）：**0＝不摇**，件数与这一手落地前逐字相同。
                             // 真开一局才在 main.js 的 initGame 里 mint 一颗非零的；读档时由 save.js 换成存档里那一颗（老档没这个键＝照旧 0）。
                             // 不在这里 mint：纯核心环境与护栏直接 require 这一份，它们要的是可复现的那一档。
                             // 送进数据层只有一处调用（gamemap 的 build），见 mapdata 的 JITTER_KEYS。
        cardMap: {},
        cardsAll: [],
        _restore: null
    };

    const GameConst = { STORAGE_KEY, NEGATIVE_STATUS, CONTAGIOUS_STATUS, STATUS_INFO, STATUS_KEY_MAP, CHAPTER_ORDER, CHAPTER_META };
    root.GameConst = GameConst;
    root.GAME = GAME;
    if (typeof module !== "undefined" && module.exports) {
        module.exports = { GameConst, GAME };
    }
})(typeof globalThis !== "undefined" ? globalThis : window);
