/* =========================================================
 * 剧情路由测试（无浏览器：jQuery/window 打桩，只验路由不验渲染）
 * 运行：node --test tests/story.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");

/* story.js 是浏览器模块，加载时会读 window.GameConst 并在末尾挂 window.StoryEngine */
global.window = global;
require(path.join(__dirname, "../js/core/util.js"));
require(path.join(__dirname, "../js/core/state.js"));
const { CaveLore } = require(path.join(__dirname, "../js/core/cavedata.js"));
/* 地志的 facts 要和真实地图数据对撞，所以这里把地貌两层也请进来（都是纯数据，无 DOM） */
const M = require(path.join(__dirname, "../js/map/mapdata.js"));
const TR = require(path.join(__dirname, "../js/core/terrain.js"));

function anyChain() {
    const f = function () {};
    const p = new Proxy(f, {
        get: (t, k) => (k === Symbol.toPrimitive ? () => "" : p),
        apply: () => p
    });
    return p;
}
global.jQuery = anyChain;
require(path.join(__dirname, "../story.js"));

const StoryEngine = global.StoryEngine;
StoryEngine.init();

/* 一屏一节拍之后，节点正文只是那一屏；凡断"这段话在不在玩家读的那一篇里"都要读整篇：
   被切过的节点把未切分的原文记在首屏 fullText 上（章节目录「📖 本章原文」读的是同一个字段） */
function fullTextOf(id) {
    const n = StoryEngine.nodes[id];
    return String((n && (n.fullText || n.text)) || "");
}

/* paginate 把 choices 与 next 都挪到最后一屏（story.js:835），所以要沿 next 走到末屏再读：
   只认首屏那个节点，量到的是"第一屏有几段"，玩家点的按钮根本不在那一屏上 */
function lastPageOf(id) {
    let node = StoryEngine.nodes[id];
    while (node && /#\d+$/.test(String(node.next))) node = StoryEngine.nodes[node.next];
    return node;
}
function askChoicesOf(id) {
    const last = lastPageOf(id);
    return (last && last.choices) || [];
}

/* 把播放换成记录器：测试只关心"下一步播哪个节点"，不关心打字机与 DOM */
function recordPlay(fn) {
    const played = [];
    const orig = StoryEngine.play;
    StoryEngine.play = (id) => { played.push(id); return true; };
    try { fn(played); } finally { StoryEngine.play = orig; }
    return played;
}

test("终章与其余十一章共用战败对话链：不再直跳结局，三段终章文本可达", () => {
    const played = recordPlay(() => StoryEngine.onBattleEnd("dragon_king", true));
    assert.deepStrictEqual(played, ["dragon_defeat"], "龙王战罢必须先播战败对话与宽恕/斩杀抉择");

    const defeat = StoryEngine.nodes.dragon_defeat;
    assert.ok(defeat && Array.isArray(defeat.choices) && defeat.choices.length === 2, "终章抉择必须两项都在");
    const targets = defeat.choices.map((c) => c.target);
    assert.deepStrictEqual(targets, ["dragon", "dragon"], "终章抉择指向龙王自身");
    assert.strictEqual(defeat.choices[0].next, "dragon_mercy");
    assert.strictEqual(defeat.choices[1].next, "dragon_kill");
    assert.ok(StoryEngine.nodes.dragon_mercy.text.length > 0 && StoryEngine.nodes.dragon_kill.text.length > 0);
});

test("终章链尾回到 battle_end：战斗收束后才有干净的存档点", () => {
    /* 终章也要过一张完结卡（和其余十一章同一条链），所以断言沿 next 走到控制字，而不是写死一跳 */
    assert.strictEqual(StoryEngine.nodes.dragon_liyue.next, "dragon_chapter_end", "终章璃月传音后没有完结卡");
    assert.ok(fullTextOf("dragon_chapter_end").includes("第十二"), "终章完结卡正文不对");
    assert.strictEqual(StoryEngine.nodes.dragon_chapter_end.next, "battle_end");
    /* battle_end 只收束战斗，结局由 resolveDragonEnding 收尾——此处若改回 end_game 会重新跳过结算 */
    assert.notStrictEqual(StoryEngine.nodes.dragon_defeat.next, "end_game");
});

test("12 章首末卡各有自己的正文：不许再出现共用模板或一句话敷衍", () => {
    const order = global.GameConst.CHAPTER_ORDER;
    const opens = order.map((zid) => fullTextOf(zid + "_chapter"));
    const closes = order.map((zid) => fullTextOf(zid + "_chapter_end"));
    assert.strictEqual(new Set(closes).size, 12, "章末卡存在重复文本（共用模板 = 打完看不出差别）");
    assert.strictEqual(new Set(opens).size, 12, "章首卡存在重复文本");
    /* 星门槛（128 字）不现实，但「一句话占位」也不行：最短的一章至少要有两句、四十个字 */
    opens.forEach((t, i) => assert.ok(t.length >= 40, `${order[i]} 章首卡只有 ${t.length} 字：${t}`));
    closes.forEach((t, i) => assert.ok(t.length >= 40, `${order[i]} 章末卡只有 ${t.length} 字`));
    /* 章末写的是环境反应，不能提前判定王的下场（宽恕/斩杀在 _defeat 才分流） */
    closes.forEach((t, i) => assert.ok(!/宽恕|斩杀/.test(t), `${order[i]} 章末卡剧透了王之死`));
});

test("十二章「本章原文」接入洞穴真源：洞名、铭文与传闻都能回看", () => {
    global.GameConst.CHAPTER_ORDER.forEach((zid) => {
        const cave = CaveLore.of(zid);
        const text = fullTextOf(zid + "_chapter");
        assert.ok(cave, `${zid} 缺少洞穴文案`);
        assert.ok(text.includes(cave.name), `${zid} 本章原文漏了洞名`);
        assert.ok(text.includes(cave.inscription), `${zid} 本章原文漏了铭文`);
        assert.ok(text.includes(cave.rumor), `${zid} 本章原文漏了守门传闻`);
    });
});

test("真结局门槛与终章台词对齐：12 枚信物（含龙王本人）全宽恕才走结局 A", () => {
    const flags = global.StoryState.flags;
    const save = { mercy_count: flags.mercy_count, mercy_dragon: flags.mercy_dragon };
    try {
        /* 11 位生肖王全宽恕，但斩杀了龙王 —— 他那一枚永远拿不到 */
        flags.mercy_count = 11; delete flags.mercy_dragon;
        assert.deepStrictEqual(recordPlay(() => StoryEngine.resolveDragonEnding()), ["ending_b"],
            "旧门槛 mercy_count>=11 会让「杀龙王」也误发真结局");
        /* 12 枚齐全（11 王 + 龙王本人）*/
        flags.mercy_count = 12; flags.mercy_dragon = true;
        assert.deepStrictEqual(recordPlay(() => StoryEngine.resolveDragonEnding()), ["ending_a"]);
        /* 宽恕了龙王但前面漏了好几位，同样不够 */
        flags.mercy_count = 5;
        assert.deepStrictEqual(recordPlay(() => StoryEngine.resolveDragonEnding()), ["ending_b"]);
    } finally {
        flags.mercy_count = save.mercy_count;
        if (save.mercy_dragon) flags.mercy_dragon = true; else delete flags.mercy_dragon;
    }
});

test("一位王只认第一次抉择：复仇形态重打、回看剧情都不再刷计数", () => {
    const flags = global.StoryState.flags;
    const m0 = flags.mercy_count || 0, k0 = flags.kill_count || 0;
    try {
        recordPlay(() => {
            StoryEngine.handleChoice({ action: "mercy", target: "dup", next: "rat_mercy" });
            StoryEngine.handleChoice({ action: "kill", target: "dup", next: "rat_kill" });
            StoryEngine.handleChoice({ action: "mercy", target: "dup", next: "rat_mercy" });
        });
        assert.strictEqual(flags.mercy_count, m0 + 1, "只有第一次宽恕算数");
        assert.strictEqual(flags.kill_count, k0, "改判斩杀不该刷第二笔，也不该给结局凑数");
        assert.strictEqual(flags.kill_dup, undefined, "先到先得，后面不能翻案");
    } finally {
        flags.mercy_count = m0; flags.kill_count = k0; delete flags.mercy_dup;
    }
});

test("抉择计数即时生效：宽恕与斩杀各记一笔", () => {
    const flags = global.StoryState.flags;
    const m0 = flags.mercy_count || 0, k0 = flags.kill_count || 0;
    recordPlay(() => {
        StoryEngine.handleChoice({ action: "mercy", target: "test_m", next: "ending_b" });
        StoryEngine.handleChoice({ action: "kill", target: "test_k", next: "ending_b" });
    });
    assert.strictEqual(flags.mercy_count, m0 + 1);
    assert.strictEqual(flags.kill_count, k0 + 1);
    flags.mercy_count = m0; flags.kill_count = k0;
    delete flags.test_m; delete flags.test_k;
    delete flags.mercy_test_m; delete flags.kill_test_k;
});

/* ---------- ⏭ 跳过已读：只跳文字，不跳流程 ---------- */
function withSkipRead(readSet, fn) {
    const savedSave = global.GameSave, savedHooks = global.GameHooks, savedTw = StoryEngine.typewriter;
    const savedFlags = global.StoryState.flags;
    const routed = [];
    global.GameSave = {
        nodeRead: (id) => readSet.has(id),
        markNodesRead: () => {}, markEnding: () => {}
    };
    global.GameHooks = {
        startBattle: () => routed.push("startBattle"),
        endBattle: () => routed.push("endBattle"),
        saveQuiet: () => {}, showEnding: (id) => routed.push("showEnding:" + id)
    };
    StoryEngine.typewriter = (t, el, s, cb) => { if (cb) cb(); };   // 别把打字机定时器带出用例
    global.StoryState.skipRead = true;
    try { fn(routed); } finally {
        global.StoryState.skipRead = false;
        global.StoryState.flags = savedFlags;
        StoryEngine.typewriter = savedTw;
        global.GameSave = savedSave; global.GameHooks = savedHooks;
    }
}

test("⏭ 已读的对话链一路快进，但 battle_end 收束照常执行", () => {
    withSkipRead(new Set(["rat_mercy", "rat_liyue", "rat_chapter_end"]), (routed) => {
        StoryEngine.play("rat_mercy");
        assert.deepStrictEqual(routed, ["endBattle"], "跳的是文字，不是战斗结算");
        assert.notStrictEqual(global.StoryState.currentNode, "rat_mercy", "确认真的走完了整条链");
    });
});

test("⏭ 有抉择的节点与结局正文永远不跳", () => {
    withSkipRead(new Set(["rat_defeat", "ending_b"]), (routed) => {
        StoryEngine.play("rat_defeat");
        assert.deepStrictEqual(global.StoryState.currentNode, "rat_defeat", "王之战的宽恕/斩杀必须重选");
        assert.deepStrictEqual(routed, []);
        global.StoryState.flags = { mercy_count: 0, kill_count: 0 };
        StoryEngine.play("ending_b");
        assert.strictEqual(global.StoryState.flags.ending_b, true, "结局节点被跳过就等于白看一次结算");
        assert.deepStrictEqual(routed, [], "结局正文没跳，也就还没走到结算");
    });
});

test("⏭ 开关关掉时，读过的节点照原样重演", () => {
    const savedSave = global.GameSave, savedTw = StoryEngine.typewriter;
    global.GameSave = { nodeRead: () => true, markNodesRead: () => {}, markEnding: () => {} };
    StoryEngine.typewriter = (t, el, s, cb) => { if (cb) cb(); };
    try {
        StoryEngine.play("rat_liyue");
        assert.strictEqual(global.StoryState.currentNode, "rat_liyue");
    } finally {
        StoryEngine.typewriter = savedTw;
        global.GameSave = savedSave;
        global.StoryState.skipRead = false;
    }
});

test("推进（advance）才记账：节点一显示不算读完", () => {
    const savedSave = global.GameSave, savedHooks = global.GameHooks, savedTw = StoryEngine.typewriter;
    const marked = [];
    global.GameSave = { nodeRead: () => false, markNodesRead: (ids) => marked.push(...ids), markEnding: () => {} };
    global.GameHooks = { saveQuiet: () => {}, endBattle: () => {} };
    StoryEngine.typewriter = (t, el, s, cb) => { if (cb) cb(); };
    /* 造一个只用来验证「抉择节点不记账」的节点：带 choices，next 指向战斗收束 */
    StoryEngine.nodes.zz_choice = { choices: [], text: "测试", next: "battle_end" };
    try {
        StoryEngine.play("ox_mercy");
        assert.deepStrictEqual(marked, [], "只是显示出来，玩家还没读完");
        global.StoryState.currentNode = "ox_mercy";
        StoryEngine.advance();
        assert.deepStrictEqual(marked, ["ox_mercy"]);
        global.StoryState.currentNode = "zz_choice";
        StoryEngine.advance();
        assert.deepStrictEqual(marked, ["ox_mercy"], "抉择节点的账不记：它本来就永不跳过");
    } finally {
        delete StoryEngine.nodes.zz_choice;
        StoryEngine.typewriter = savedTw;
        global.GameSave = savedSave;
        global.GameHooks = savedHooks;
    }
});

test("过所正文：十一章各有自己的易路引与拦路一幕，终章没有下一界故不写", () => {
    const withKing = ["rat", "ox", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig", "tiger"];
    assert.strictEqual(withKing.length, global.GameConst.CHAPTER_ORDER.length - 1, "只有前十一章有下一界可押");

    const escorts = [], ambushes = [], heard = [];
    withKing.forEach((zid) => {
        const a = StoryEngine.nodes[`${zid}_exile`], b = StoryEngine.nodes[`${zid}_exile_enc`];
        assert.ok(a && a.text, zid + " 缺易路引那一幕");
        assert.ok(b && b.text, zid + " 缺路上拦路那一幕");
        /* 幕名与正文一起进指纹：共用模板的两次「换皮」也能被识破 */
        escorts.push(`${a.title}\n${a.text}`);
        ambushes.push(`${b.title}\n${b.text}`);
        assert.ok(a.text.length > 60, zid + " 的易路引正文太短，等于没写剧情：" + a.text);
        assert.ok(b.text.length > 60, zid + " 的拦路正文太短：" + b.text);
        assert.strictEqual(a.next, "game_start", "易路引那一幕只收 overlay，不许碰战斗流程");
        assert.strictEqual(b.next, "battle_start", "拦路那一幕要接回开战");
        /* 🕯 那一幕底下必须压着两枚按钮：只有一条路的"活路"等于没有 */
        const heardNode = StoryEngine.nodes[`${zid}_exile_heard`];
        assert.ok(heardNode && heardNode.text && heardNode.text.length > 60, zid + " 缺让路那一幕（听完的酬劳就是这段话）");
        assert.strictEqual(lastPageOf(`${zid}_exile_heard`).next, "game_start", "让路一幕只收 overlay：账已经在 endBattle 里结清了");
        heard.push(`${heardNode.title}\n${heardNode.text}`);
        const ask = askChoicesOf(`${zid}_exile_enc`);
        assert.strictEqual(ask.length, 2, zid + " 的拦路卡该有「踏过去」与「听他说完」两枚按钮");
        assert.deepStrictEqual(ask.map((c) => c.action), ["fight", "hear"], zid + " 按钮顺序或 action 名漂移");
        assert.strictEqual(ask[0].next, "battle_start", "「踏过去」＝今天原样：直接接回开战");
        assert.strictEqual(ask[1].next, "battle_start", "「听他说完」也要接回开战，只是带上一份回合账");
        assert.ok(ask[1].rounds >= StoryEngine.HEAR_ROUNDS_MIN && ask[1].rounds <= StoryEngine.HEAR_ROUNDS_MAX,
            zid + " 按钮上的回合数越界：" + ask[1].rounds);
        /* 文案与代码互相量：按钮里那句数字必须就是 hearRoundsOf 现算出来的那个 */
        assert.ok(ask[1].text.includes(`站足 ${StoryEngine.hearRoundsOf(zid)} 个回合`),
            zid + " 按钮上的回合数与现读的那把尺分家了：" + ask[1].text);
        /* 后果不许藏在按钮背后：信物与真结局那一枚都要写在字面上 */
        ["信物", "图鉴", "真结局"].forEach((word) =>
            assert.ok(ask[1].text.includes(word), `「听他说完」的按钮少了那句劝退：${word}`));
    });
    assert.strictEqual(new Set(escorts).size, withKing.length, "易路引正文存在重复（共用模板 = 十一界读起来一个字）");
    assert.strictEqual(new Set(ambushes).size, withKing.length, "拦路正文存在重复");
    assert.strictEqual(new Set(heard).size, withKing.length, "让路正文存在重复——十一位王说的不该是同一句话");
    assert.strictEqual(new Set(escorts.concat(ambushes, heard)).size, withKing.length * 3, "三幕之间也不许互抄");
    assert.ok(!StoryEngine.nodes.dragon_exile, "辰龙是终章：他被押去的那一界不存在");
    assert.ok(!StoryEngine.nodes.dragon_exile_heard, "终章同理：没有下一界的道可让");
});

/* 🕯 回合数那把尺：读的是让路正文的段数，幕名那一行不算他说的话 */
test("「听他说完」的回合数＝让路正文的段数，十一界现读、不许第二处写死", () => {
    const withKing = ["rat", "ox", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig", "tiger"];
    withKing.forEach((zid) => {
        /* 用整篇（fullText）而不是首屏：正文超过 180 字会被 paginate 切开，
           拿 .text 数段数量的是一屏有几段，不是他一共说了几段 */
        const text = fullTextOf(`${zid}_exile_heard`);
        const spoken = text.split("\n").filter((line, i) => !(i === 0 && line.indexOf("【") === 0));
        const want = Math.min(StoryEngine.HEAR_ROUNDS_MAX, Math.max(StoryEngine.HEAR_ROUNDS_MIN, spoken.length));
        assert.strictEqual(StoryEngine.hearRoundsOf(zid), want, zid + " 的回合数与正文段数对不上");
        assert.ok(spoken.length >= 2, zid + " 的让路正文去掉幕名就没话说了：" + text);
    });
    /* 十一界的代价不许一模一样：那位话少的王站 2 回合、话多的站 5 回合才有区别，
       全相等说明"段数现读"这把尺根本没被数据喂到（写死的 3 也能全绿） */
    assert.ok(new Set(withKing.map((zid) => StoryEngine.hearRoundsOf(zid))).size > 1,
        "十一界要站的回合数全相等：现读段数等于白读");
    /* 夹取的上下限要能被直接喂进去验：真稿永远落在带子里时，删掉那两道 Math 也不会红。
       这三条排在"辰龙兜底"之前——兜底那条同样会被拆掉的夹取撞红，排在后面就抢走了报错的位置 */
    assert.strictEqual(StoryEngine.spokenRounds("【过所·让路】\n他只说了一句。"), StoryEngine.HEAR_ROUNDS_MIN, "一句独白被夹到下限");
    assert.strictEqual(StoryEngine.spokenRounds("【过所·让路】\n" + Array(9).fill("说个没完。").join("\n")), StoryEngine.HEAR_ROUNDS_MAX, "长篇独白被夹到上限");
    assert.strictEqual(StoryEngine.spokenRounds(""), StoryEngine.HEAR_ROUNDS_MIN, "空正文不该漏进战斗变成 0 回合");
    /* 表里没有的界（辰龙）走下限，不许 NaN 漏进战斗 */
    assert.strictEqual(StoryEngine.hearRoundsOf("dragon"), StoryEngine.HEAR_ROUNDS_MIN);
    const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../story.js"), "utf8");
    const literals = (src.match(/rounds:\s*\d/g) || []).length;
    assert.strictEqual(literals, 0, "按钮上的回合数被写成了常数：与段数那把尺分家");
});

test("本界地志：facts 与真实地图数据逐章对撞，正文里的数字与档位也要跟着对上", () => {
    const ORDER = global.GameConst.CHAPTER_ORDER;
    const lore = StoryEngine.terrainLore;
    assert.strictEqual(Object.keys(lore).length, ORDER.length, "地志条目数与章数不符");
    const LABELS = { mire: "泥泞", toxic: "瘴草", venom: "毒沼" };

    ORDER.forEach((zid) => {
        const L = lore[zid];
        assert.ok(L && L.text && L.facts, zid + " 缺本界地志");
        const budgetName = M.CHAPTER_BUDGET[zid] || "standard";
        /* 对撞的是玩家实际遇到的那个数（档位基准 × 本章图幅系数），不是模板表里那一格：
           地志写「8 盏」的意义是"地上真撒得出 8 盏"，模板表自己改没改它管不着 */
        const budget = M.budgetFor(zid);
        const f = L.facts;
        const barrier = M.CHAPTER_BARRIERS[zid] || null;
        const prose = barrier ? M.BARRIER_PROSE[barrier.tile] : null;

        /* 第一层：表对表。改了生成表而没改这里（或反过来）在这里红，而不是等玩家读出一张假地图 */
        assert.strictEqual(f.budget, budgetName, `${zid} 档位名对不上 CHAPTER_BUDGET`);
        assert.strictEqual(f.lamp, budget.lamp, `${zid} 灯数对不上配点模板`);
        assert.strictEqual(f.chest, budget.chest, `${zid} 箱笼数对不上配点模板`);
        assert.strictEqual(f.campfire, budget.shrine, `${zid} 篝火数对不上配点模板（sparse 档就是没有）`);
        assert.strictEqual(f.hazard, TR.CHAPTER_TERRAIN[zid] || null, `${zid} 地段档对不上 CHAPTER_TERRAIN`);
        assert.strictEqual(f.river, barrier ? barrier.emoji : null, `${zid} 有没有障带、钥匙是哪一件，对不上 CHAPTER_BARRIERS`);
        assert.strictEqual(f.prop, M.propOf(zid).effect, `${zid} 本界风物那一手对不上 CHAPTER_PROPS`);
        assert.strictEqual(f.produce, M.PRODUCE[zid].emoji, `${zid} 物产对不上 PRODUCE`);
        /* 障带的承重前提（通用一条）：任何一档材质都不许压在致命地段上——绕行的价码必须是「慢/疼」，
           不能是命。水带更进一步：它靠泥泞「只拖腿不掉血」才让绕行成为一条真去路 */
        if (barrier) {
            if (barrier.tile === "water") {
                assert.strictEqual(f.hazard, "mire", `${zid} 有水带却不是泥泞档：绕行那条道会变成要命的那条`);
            }
            assert.ok(!TR.isLethal(TR.kindOf(zid)), `${zid} 的${prose.gateName}压在致命地段上：门开不了要送命，绕过去也要送命`);
        }

        /* 第二层：正文真把这些数写出来了。只在表里对齐而文案含糊，玩家照样读不出这一界的账 */
        assert.ok(L.text.includes(f.lamp + " 盏"), `${zid} 正文没写本章灯数 ${f.lamp}`);
        assert.ok(L.text.includes("箱笼 " + f.chest + " 具"), `${zid} 正文没写本章箱笼 ${f.chest}`);
        assert.ok(f.campfire ? L.text.includes("篝火 " + f.campfire + " 处") : L.text.includes("无篝火"),
            `${zid} 正文没交代篝火（本章 ${f.campfire} 处）`);
        assert.ok(L.text.includes(M.propOf(zid).emoji), `${zid} 正文没提本界风物 ${M.propOf(zid).emoji}`);
        assert.ok(L.text.includes(f.produce), `${zid} 正文没提本界物产 ${f.produce}`);
        Object.keys(LABELS).forEach((k) => {
            const named = L.text.includes(LABELS[k]);
            assert.strictEqual(named, f.hazard === k,
                `${zid} 地段档是 ${f.hazard || "无"}，正文里「${LABELS[k]}」${named ? "不该出现" : "该出现却没出现"}`);
        });
        /* 第三层：光验「写了哪一档」不够，还得验「写了多少」。上一轮地段调价时九条正文
           静默留在旧价签上而全套绿灯——档位名对得上、数字对不上，正是没人测得到的那类漂移 */
        if (f.hazard) {
            const kind = TR.KINDS[f.hazard];
            const price = kind.stepPercent
                ? "掉 " + Math.round(kind.stepPercent * 100) + "% 最大生命"
                : "×" + kind.speedMul;
            assert.ok(L.text.includes(price), `${zid} 正文的地段价签不是现在的 ${price}`);
        }
        if (barrier) {
            assert.ok(L.text.includes(prose.mark) && L.text.includes(barrier.emoji),
                `${zid} 有${prose.gateName}，正文却没说这道${barrier.tile}带与那一把${barrier.emoji}`);
            assert.ok(L.text.includes(prose.gateName) && L.text.includes(prose.gap),
                `${zid} 写了障带却没交代「${prose.gateName}／${prose.gap}」——门禁的口径是「允许绕」，绕行的口必须写在正文里`);
        } else {
            /* 没有障带的界不许借这一族任何一档的脸说话：三档的外皮词全查，
               以后新增山带/林带时这里自动跟着变严，不会漏出一句假承诺 */
            Object.keys(M.BARRIER_PROSE).forEach((t) => {
                const p = M.BARRIER_PROSE[t];
                [p.mark, p.gateName, p.gap].forEach((w) => {
                    assert.ok(!L.text.includes(w), `${zid} 这一界没有障带，地志不能许诺「${w}」（那是 ${t} 带的话）`);
                });
            });
        }
        /* 地志不许剧透王的下场（宽恕/斩杀在 _defeat 才分流），也不许写别章的账 */
        assert.ok(!/宽恕|斩杀/.test(L.text), `${zid} 地志剧透了王之死`);
        ORDER.filter((o) => o !== zid).forEach((o) => {
            const other = M.CHAPTER_BARRIERS[o] && !M.CHAPTER_BARRIERS[zid];
            if (other) assert.ok(!L.text.includes(M.CHAPTER_BARRIERS[o].emoji), `${zid} 地志写了 ${o} 界的钥匙`);
        });
    });

    assert.strictEqual(new Set(ORDER.map((zid) => lore[zid].text)).size, ORDER.length, "地志正文存在重复");
    /* 🚣 猪界地志与破筏链互量。木料数**不许写死**：200 片实测有 11 片标不满 CARVE_MAX
       （1 棵 9 片、0 棵 2 片），一句「锯倒 2 根」就是每 18 片里 1 片的假承诺——引擎全按活数
       （{trees} 现读 boatTotal，0 棵时筏不烂、链静默），地志也必须只说机制、不报恒数。
       链还挂在名册上地志才许提，哪天 CARVE_CHAPTERS 摘了亥猪，地志这段也得跟着撤——不许留一句假承诺 */
    if (M.CARVE_CHAPTERS.pig === "raftwood") {
        assert.ok(!/锯倒[^，。]{0,8}\d+\s*根|锯够[^，。]{0,8}\d+\s*根/.test(lore.pig.text),
            "猪界地志把木料数写死了：这一片标几根由生成器现场定，写死的数字必有对不上的一天");
        assert.ok(/破的/.test(lore.pig.text) && /亥厨子/.test(lore.pig.text) && lore.pig.text.includes("✂️"),
            "猪界地志还在许诺「筏子泊在岸边、载你过河」——破筏、短锯与修筏人这段没写进去");
        assert.ok(/当场替你数|现场替你数/.test(lore.pig.text),
            "猪界地志没把「数几根由修筏人当场数」这句机制写出来——活数的口径要由正文自己说");
        /* 与生成器同界：地志既然不提恒数，那 200 片里就不许有任何一片标出它没提过的账——
           木料数封顶 CARVE_MAX、0 棵的片筏不烂（引擎已验），这里只钉「生成器不会长出地志讲不了的数」 */
        const seen = [];
        for (let c = 0; c < 40; c++) {
            const carves = M.generate("pig", c).entities.filter((e) => e.kind === "carve").length;
            assert.ok(carves <= M.CARVE_MAX, `pig#${c} 标了 ${carves} 棵：超出 CARVE_MAX=${M.CARVE_MAX}，地志连「数几根」都不敢报了`);
            seen.push(carves);
        }
        assert.ok(seen.some((v) => v === M.CARVE_MAX), "40 片竟无一棵棵标满：满标是常态话术，全不满说明生成器回退了");
    } else {
        assert.ok(!/亥厨子|破的/.test(lore.pig.text), "CARVE_CHAPTERS 已摘掉亥猪，地志却还替破筏链作保");
    }
    /* 写进表不等于玩家看得见：地志必须真的接进了进章卡（📖 章节目录的「引言」现读的就是它） */
    ORDER.forEach((zid) => {
        const card = fullTextOf(zid + "_chapter");
        assert.ok(card.includes(lore[zid].text), `${zid} 地志没进章节卡`);
        assert.ok(card.includes(lore[zid].facts.produce), `${zid} 章节卡丢了物产`);
    });
});

test("十二卷敕令残卷：按章绑定、连读是一道完整的令，且一句令文一行批注都要在正文里", () => {
    const ORDER = global.GameConst.CHAPTER_ORDER;
    const E = StoryEngine.edictScrolls;
    assert.strictEqual(E.length, ORDER.length, "残卷卷数与章数不符");
    E.forEach((ev, i) => {
        const meta = global.GameConst.CHAPTER_META[ev.chapter];
        assert.ok(meta, "残卷绑到了不存在的章：" + ev.chapter);
        assert.strictEqual(ev.chapter, ORDER[i], `第${i + 1}卷该属于 ${ORDER[i]}，实际写着 ${ev.chapter}`);
        assert.strictEqual(ev.part, i + 1, `${ev.chapter} 卷序与数组顺序不一致`);
        assert.ok(ev.clause.startsWith("敕第" + meta.num + "界："), `${ev.chapter} 令文开头不是「敕第${meta.num}界」`);
        assert.ok(ev.text.includes(ev.clause), `${ev.chapter} 正文没逐字含令文：${ev.clause}`);
        assert.ok(ev.text.includes(ev.defied), `${ev.chapter} 正文没逐字含批注：${ev.defied}`);
        assert.deepStrictEqual(ev.reward, {}, `${ev.chapter} 卷：读令不给力气，奖励该是空的`);
        const node = StoryEngine.nodes["loot_" + ev.id];
        assert.ok(node && node.part === ev.part && node.chapter === ev.chapter, `${ev.chapter} 卷节点没接线`);
    });
    assert.strictEqual(new Set(E.map((e) => e.clause)).size, E.length, "十二段令文存在重复");
    assert.strictEqual(new Set(E.map((e) => e.defied)).size, E.length, "十二行批注存在重复");
    assert.strictEqual(Object.keys(StoryEngine.edictByChapter).length, ORDER.length, "有一章没有对应的残卷");
    /* 连读：按章序拼起来，界序恰好一到十二，中途不缺卷也不跳号 */
    const joined = E.map((e) => e.clause).join("");
    ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"].forEach((cn, i) => {
        const at = joined.indexOf("敕第" + cn + "界：");
        const next = joined.indexOf("敕第" + (i + 1 < 12 ? ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"][i + 1] : "①") + "界：");
        assert.ok(at >= 0, `连读缺「敕第${cn}界」`);
        assert.ok(i === 11 || next > at, `界序倒了：第${cn}界排在了下一界之后`);
    });
    /* 终章那一卷没有第二种笔迹：批注必须是龙王自己的话，别在文案上留一个空洞 */
    const last = E[E.length - 1];
    assert.strictEqual(last.chapter, "dragon");
    assert.ok(last.defied.includes("守的不是门"), "终章卷的落点该是龙王的亲笔，不是第十二个抗令者");
});

test("📜 连读成令：十二卷恒按卷序摊开，没读到的那卷一个字都不带出、断口仍指着它该在的界", () => {
    const ORDER = global.GameConst.CHAPTER_ORDER;
    const E = StoryEngine.edictScrolls;
    const rowsOf = (seen, label) => {
        const rows = StoryEngine.edictLitany(seen);
        assert.strictEqual(rows.length, E.length, `${label}：行数不等于十二卷（缺的卷被悄悄补平了）`);
        rows.forEach((r, i) => {
            assert.strictEqual(r.part, i + 1, `${label}：第 ${i + 1} 行不是第 ${i + 1} 卷（界序倒了）`);
            assert.strictEqual(r.chapter, ORDER[i], `${label}：第 ${r.part} 卷的界名对不上`);
            assert.deepStrictEqual(Object.keys(r).sort(), ["chapter", "clause", "defied", "part", "read"],
                `${label}：第 ${r.part} 行多了别的字段（整段正文一进这页就不叫连读了）`);
        });
        return rows;
    };
    /* ① 一卷没读：十二行全在，一行字都不带，断口知道该去哪个界翻 */
    rowsOf({}, "空册子").forEach((r) => {
        assert.strictEqual(r.read, false, `空册子里第${r.part}卷被当成读过了`);
        assert.strictEqual(r.clause, "", `空册子里第${r.part}卷把令文泄出来了`);
        assert.strictEqual(r.defied, "", `空册子里第${r.part}卷把纸尾小字泄出来了`);
        assert.ok(global.GameConst.CHAPTER_META[r.chapter], `断口指着一界不存在：${r.chapter}`);
    });
    /* ② 只读第三卷：那一行给的是正文里那两句，别处仍是断口 */
    const only3 = rowsOf({ [E[2].id]: true }, "只读第三卷");
    assert.strictEqual(only3[2].read, true, "读过的那一卷没标成读过");
    assert.strictEqual(only3[2].clause, E[2].clause, "读过的卷给的不是正文那句令文");
    assert.strictEqual(only3[2].defied, E[2].defied, "读过的卷给的不是正文那句小字");
    only3.forEach((r) => { if (r.part !== 3) assert.strictEqual(r.clause, "", `第${r.part}卷没读却跟着出了字`); });
    /* ③ 全读：十二行都带字，与十二卷原文逐条一致、不串卷 */
    const allSeen = {};
    E.forEach((e) => { allSeen[e.id] = true; });
    rowsOf(allSeen, "全读").forEach((r, i) => {
        assert.strictEqual(r.read, true, `全读里第${r.part}卷还是断口`);
        assert.strictEqual(r.clause, E[i].clause, `全读第${r.part}卷令文串了卷`);
        assert.strictEqual(r.defied, E[i].defied, `全读第${r.part}卷小字串了卷`);
    });
    /* ④ 不传册子也不许抛：面板在没有 flags.loot_seen 的老档上照样要画得出十二行 */
    assert.strictEqual(StoryEngine.edictLitany().length, E.length, "不传册子就画不出十二行：目录会空一块");
    assert.strictEqual(StoryEngine.edictLitany(null).filter((r) => r.read).length, 0, "空册子被当成了全读");
});

test("奇遇选池认章：本章残卷优先、别章的条子掷不到、残卷每档只发一次", () => {
    const savedFlags = global.StoryState.flags;
    const savedIdx = global.currentChapterIndex;
    const savedRandom = Math.random;
    const savedPlay = StoryEngine.play;
    const savedLast = global.GAME.lastEnemyDef;
    const played = [];
    try {
        /* Math.random 钉在 0.1：45% 闸门必过、取池必是第一个未读条目，于是整串抽取完全可复现 */
        Math.random = () => 0.1;
        StoryEngine.play = (id) => { played.push(id); return true; };
        const drain = (zid) => {
            global.StoryState.flags = { loot_seen: {} };
            global.currentChapterIndex = () => global.GameConst.CHAPTER_ORDER.indexOf(zid) + 1;
            global.GAME.lastEnemyDef = { id: zid + "_normal" };
            const before = played.length;
            for (let i = 0; i < 400; i++) StoryEngine.onBattleWon();
            return played.slice(before).map((id) => id.replace("loot_", ""));
        };
        ["rat", "pig", "dragon"].forEach((zid) => {
            const got = drain(zid);
            assert.ok(got.length > 40, `${zid} 界只抽出 ${got.length} 手：池子像是空的`);
            assert.strictEqual(got[0], "edict_" + zid, `${zid} 界：第一手该给本章那一卷残卷`);
            assert.strictEqual(got.filter((x) => x.startsWith("edict_")).length, 1,
                `${zid} 界：残卷每档只该读一次，池子自重置也不许重发`);
            got.forEach((id) => {
                const owner = StoryEngine.nodes["loot_" + id].chapter;
                assert.ok(!owner || owner === zid, `${id} 是 ${owner} 界的条目，却在 ${zid} 界捡到`);
            });
        });
        /* 王战与冷却照常挡在前面：残卷不许把这条链挤掉 */
        global.StoryState.flags = { loot_seen: {} };
        global.GAME.lastEnemyDef = { id: "pig_king" };
        assert.strictEqual(StoryEngine.onBattleWon(), false, "王战有自己的剧情链，不该发奇遇");
    } finally {
        global.StoryState.flags = savedFlags;
        global.currentChapterIndex = savedIdx;
        Math.random = savedRandom;
        StoryEngine.play = savedPlay;
        global.GAME.lastEnemyDef = savedLast;
    }
});

test("过所王站在半道：欠账未清就每一场都问，账一清才回到他自己的王座正文", () => {
    const savedDead = global.GAME.deadUniques;
    const savedWander = global.GAME.wanderingKing;
    const savedFlags = Object.assign({}, global.StoryState.flags);
    const savedIdx = global.currentChapterIndex;
    try {
        /* 第 2 章进行中（子鼠王被掌柜押去了这条道），章首卡已读过，才不会盖掉这一幕 */
        global.GAME.deadUniques = [];
        global.GAME.wanderingKing = "rat_king";
        global.currentChapterIndex = () => 2;
        global.StoryState.flags.lastChapterShown = "ox";
        delete global.StoryState.flags.met_rat_king;
        let played = recordPlay(() => StoryEngine.onBattleStart("rat_king"));
        assert.deepStrictEqual(played, ["rat_exile_enc"], "过所王该走路上那一幕");
        /* 同一场里回炉重进（卡上按钮的 next 就是 battle_start）不许把这张卡再播一遍：
           2026-10-23 实测两枚按钮都栽在这里，卡重播、战斗永远开不起来。
           落下来的是哪一张不管（这个夹具故意删了 met_rat_king，所以是王座正文；
           真档里见过他，直接就让到开战）——唯一不许的是这里再过所 */
        played = recordPlay(() => StoryEngine.onBattleStart("rat_king"));
        assert.ok(!played.includes("rat_exile_enc"), "同一场里回炉重进又播了一遍过所卡，战斗会被自己的拦截挡住");
        /* 模拟"这一场真的开打了"：钥匙由 startBattleWithEnemy 在开战那一刻收回
           （那一跳在 tests/exile-seam.test.cjs 里是拿真战斗函数跑的），这里只验问不问 */
        global.GAME.exileAskKey = null;
        /* 旧口径"同一幕只播一次"把活路做成了一次性：第一场打输之后，「听他说完」那枚按钮
           就永远不再出现，只剩「踏过去」可点。现在判据是欠账本身——账没清就一直问 */
        played = recordPlay(() => StoryEngine.onBattleStart("rat_king"));
        assert.deepStrictEqual(played, ["rat_exile_enc"], "打输一场再撞上去，那一问必须还在");

        /* 章首卡不许盖掉这一问：过所是这条道上唯一欠着账的门，被它盖住就等于少一次机会，
           而章首卡不写 lastChapterShown，下一场战斗照常补 */
        global.StoryState.flags.lastChapterShown = "rat";
        global.GAME.exileAskKey = null;
        played = recordPlay(() => StoryEngine.onBattleStart("rat_king"));
        assert.deepStrictEqual(played, ["rat_exile_enc"], "章首卡在场也不许顶掉过所那一问");

        /* 回自己的宫（没过所）仍走原来的王座正文 */
        /* 上一项验的是"过所不被章首卡顶掉"，故意留着未读的章首卡；这里要读的是王座正文，
           得先把章游标拨回已读，否则顶上来的是 ox_chapter 而不是 rat_pre */
        global.StoryState.flags.lastChapterShown = "ox";
        global.GAME.wanderingKing = null;
        delete global.StoryState.flags.met_rat_king;
        played = recordPlay(() => StoryEngine.onBattleStart("rat_king"));
        assert.deepStrictEqual(played, ["rat_pre"], "本界的王该播宫里的正文");
    } finally {
        global.GAME.deadUniques = savedDead;
        global.GAME.wanderingKing = savedWander;
        global.StoryState.flags = savedFlags;
        global.currentChapterIndex = savedIdx;
    }
});

/* 阶位判定若拿 includes，"_princess" 里就含着 "_prince"：公主那一幕见过一次之后再遇公主，
   当场落到王子那一条分支——演错人是一层，把 met_{界}_prince 记成已见是更贵的一层，
   因为真王子到场的开场从此再也不会播。2026-10-06 改成整段比 id 的第二段，这一条钉的就是那一步。 */
test("再遇公主不许顶掉王子的首遇：阶位按 id 第二段整段比", () => {
    const ORDER = global.GameConst.CHAPTER_ORDER;
    const saved = {
        dead: global.GAME.deadUniques, wander: global.GAME.wanderingKing,
        flags: Object.assign({}, global.StoryState.flags), idx: global.currentChapterIndex
    };
    /* 两幕齐备的界逐界跑：辰龙没有公主（实测 11 界），只测一界就成了「那条分支碰巧没红」 */
    const both = ORDER.filter((z) => StoryEngine.nodes[z + "_princess_enc"] && StoryEngine.nodes[z + "_prince_enc"]);
    try {
        assert.ok(both.length >= 10, `两幕齐备的界只有 ${both.length} 界：这条的对照面太窄`);
        global.GAME.deadUniques = [];
        global.GAME.wanderingKing = null;
        global.currentChapterIndex = () => 6;
        both.forEach((z) => {
            global.StoryState.flags = Object.assign({}, saved.flags);
            global.StoryState.flags.lastChapterShown = ORDER[5];  /* 章首卡那一支先绕开：这里测的是阶位路由 */
            delete global.StoryState.flags[`met_${z}_princess`];
            delete global.StoryState.flags[`met_${z}_prince`];
            let played = recordPlay(() => StoryEngine.onBattleStart(z + "_princess"));
            assert.deepStrictEqual(played, [z + "_princess_enc"], `${z} 头一回见公主没播公主那一幕`);
            played = recordPlay(() => StoryEngine.onBattleStart(z + "_princess"));
            assert.deepStrictEqual(played, [], `${z} 第二次见公主又演了一幕：那是把 _princess 认成了 _prince`);
            assert.notStrictEqual(global.StoryState.flags[`met_${z}_prince`], true,
                `${z} 的王子首遇被第二次见公主顶掉了：这一界从此再没有王子的开场`);
            played = recordPlay(() => StoryEngine.onBattleStart(z + "_prince"));
            assert.deepStrictEqual(played, [z + "_prince_enc"], `${z} 真王子到场没有自己的开场`);
            played = recordPlay(() => StoryEngine.onBattleStart(z + "_prince"));
            assert.strictEqual(played.indexOf(z + "_princess_enc"), -1, `${z} 王子回头把公主那一幕又演了一遍`);
            assert.strictEqual(global.StoryState.flags[`met_${z}_princess`], true, `${z} 公主那笔账被王子改掉了`);
        });
    } finally {
        global.GAME.deadUniques = saved.dead;
        global.GAME.wanderingKing = saved.wander;
        global.StoryState.flags = saved.flags;
        global.currentChapterIndex = saved.idx;
    }
});

/* 整段比不能比过头：其余阶位各自还得进自己那一幕，且同一幕不重播 */
test("整段比之后其余阶位各回各幕：captain／demon／normal／king 一个都没被筛掉", () => {
    const ORDER = global.GameConst.CHAPTER_ORDER;
    const saved = {
        dead: global.GAME.deadUniques, wander: global.GAME.wanderingKing,
        flags: Object.assign({}, global.StoryState.flags), idx: global.currentChapterIndex
    };
    try {
        global.GAME.deadUniques = [];
        global.GAME.wanderingKing = null;
        global.currentChapterIndex = () => 6;
        const z = ORDER[0];
        global.StoryState.flags = Object.assign({}, saved.flags);
        global.StoryState.flags.lastChapterShown = ORDER[5];
        ["captain", "demon", "normal"].forEach((tier) => {
            delete global.StoryState.flags[`met_${z}_${tier}`];
            const played = recordPlay(() => StoryEngine.onBattleStart(`${z}_${tier}`));
            assert.deepStrictEqual(played, [`${z}_${tier}_enc`], `${tier} 没落到自己那一幕：整段比把别的阶位也筛掉了`);
            assert.strictEqual(recordPlay(() => StoryEngine.onBattleStart(`${z}_${tier}`)).length, 0,
                `${tier} 同一幕播了第二遍`);
        });
        delete global.StoryState.flags[`met_${z}_king`];
        assert.deepStrictEqual(recordPlay(() => StoryEngine.onBattleStart(`${z}_king`)), [`${z}_pre`],
            "整段比之后 king 不进王座正文");
    } finally {
        global.GAME.deadUniques = saved.dead;
        global.GAME.wanderingKing = saved.wander;
        global.StoryState.flags = saved.flags;
        global.currentChapterIndex = saved.idx;
    }
});

/* ---------- 2026-10-19 一屏一节拍：长正文自动分页 ----------
   作者报"这一屏字数太多，它本来就是分段的"：章首卡把星域引言＋本章引言＋本界地志拼在一张卡上，
   子鼠那一屏实测 434 字（正文框 clientHeight 421 / scrollHeight 503，字溢出一截），
   敕令残卷最长那卷 440 字。修法只切屏、不改字，所以这条尺量的正是"一个字都没丢"。 */
test("📄 分页：没有任何一屏超上限，链拼回去与切分前逐字相同，抉择只落在最后一屏", () => {
    const CAP = 180;
    const ids = Object.keys(StoryEngine.nodes);
    const lens = ids.map((id) => [id, [...String(StoryEngine.nodes[id].text || "")].length]);
    lens.forEach(([id, n]) => assert.ok(n <= CAP,
        `${id} 这一屏 ${n} 字，超过上限 ${CAP}：拼装出来的章首卡又会长回一整屏`));

    const splitIds = ids.filter((id) => StoryEngine.nodes[id].screens > 1);
    /* 12 张章首卡＋两位话多的过所王的让路正文
       （子鼠 4 段、亥猪 5 段：回合数现读段数，正文长了才会多站两回合）：一条都不许漏切 */
    assert.strictEqual(splitIds.length, 14,
        `被切的节点 ${splitIds.length} 条（应为 14）：${splitIds.join()}`);

    const flat = (s) => String(s).replace(/\s+/g, "");
    /* 按 next 走，与玩家点▸是同一条路：只认 id 命名的话，中间那环接错也照样"拼得回去" */
    const chainOf = (id) => {
        const head = StoryEngine.nodes[id];
        const texts = [];
        let cur = head, last = head, broken = false;
        while (cur && texts.length < head.screens) {
            texts.push(String(cur.text || ""));
            last = cur;
            if (texts.length >= head.screens) break;
            cur = StoryEngine.nodes[cur.next];
            if (!cur) broken = id + " 的某一屏 next「" + last.next + "」接不到下一个节点";
        }
        return { texts, last, broken };
    };
    splitIds.forEach((id) => {
        const node = StoryEngine.nodes[id];
        const { texts, last, broken } = chainOf(id);
        assert.ok(!broken, String(broken));
        assert.strictEqual(texts.length, node.screens,
            `${id} 自称 ${node.screens} 屏，沿 next 只走到 ${texts.length} 屏：有一屏挂在半路没人接，玩家永远读不到后半篇`);
        const back = texts.join("\n\n");
        assert.strictEqual(flat(back), flat(node.fullText),
            `${id} 切完少了字（整篇 ${[...flat(node.fullText)].length} → 各屏合计 ${[...flat(back)].length}）：分页只许挪屏，不许动作者写的任何一个字`);
        assert.ok(last.choices
            || /^(battle_start|battle_end|game_start|end_game)$/.test(String(last.next))
            || StoryEngine.nodes[last.next],
            `${id} 链尾 next「${last.next}」既不是控制字也不是真节点：切完把玩家丢进空气`);
        for (let i = 1; i < texts.length; i++) {
            const mid = StoryEngine.nodes[id + "#" + (i + 1)];
            assert.ok(mid && !mid.choices, `${id}#${i + 1} 中间那一屏带抉择：话还没说完就被要求选`);
            assert.ok(!mid.flag, `${id}#${i + 1} 中间那一屏还带 flag：结局记账会重复落一次`);
        }
    });

    /* 上面那 13 条拼装卡一个都没有抉择，所以"抉择只落最后一屏"那一句在此刻是空转的尺。
       这一节自己造一条超长且带抉择的节点（就是下一章王座正文可能变成的样子），
       再跑一遍 paginate()：逼它切开，再看抉择与 next 到底落在哪一屏。 */
    const KID = "__seg_knife", LONG = "第一段。".repeat(30) + "\n\n" + "第二段。".repeat(30) + "\n\n" + "第三段。".repeat(30);
    assert.ok([...LONG].length > 180 * 2, "夹具不够长，切不出多屏");
    const savedChoices = [{ text: "【宽恕】", action: "mercy", next: "rat_mercy" }, { text: "【斩杀】", action: "kill", next: "rat_kill" }];
    StoryEngine.nodes[KID] = { speaker: "narrator", text: LONG, next: "battle_start", choices: savedChoices, flag: "seg_flag" };
    try {
        StoryEngine.paginate();
        const head = StoryEngine.nodes[KID];
        assert.ok(head.screens > 1, `${KID} 这条 ${[...LONG].length} 字的正文压根没被切开：上限那道闸形同虚设`);
        const walked = chainOf(KID);
        assert.ok(!walked.broken, String(walked.broken));
        assert.strictEqual(walked.texts.length, head.screens, `${KID} 沿 next 走不满 ${head.screens} 屏`);
        assert.strictEqual(flat(walked.texts.join("\n\n")), flat(head.fullText), `${KID} 切完掉字了`);
        assert.ok(!head.choices, `${KID} 首屏就带抉择：玩家只读到第一段就得决定王的死活`);
        const flagged = [];
        for (let i = 1; i <= head.screens; i++) {
            const n = StoryEngine.nodes[i === 1 ? KID : `${KID}#${i}`];
            if (n && n.flag) flagged.push(i);
        }
        assert.deepStrictEqual(flagged, [1], `${KID} 的 flag 落在了第 ${flagged.join("/") || "无"} 屏：结局记账既不能整条链落好几遍，也不能一屏都不落`);
        assert.deepStrictEqual(walked.last.choices, savedChoices, `${KID} 读完整篇也没把抉择还回来`);
        assert.strictEqual(walked.last.next, "battle_start", `${KID} 链尾没接回原来那个 next`);
        assert.ok(!StoryEngine.nodes[KID + "#2"].flag && !StoryEngine.nodes[KID + "#2"].choices,
            `${KID}#2 中间屏带着 flag：同一段结局记账会落好几遍`);
        /* 切开不许改变首屏之外的其它字段（emoji/title/type 都得跟着每一屏） */
        assert.strictEqual(walked.last.speaker, "narrator", `${KID} 链尾把说话人弄丢了`);
    } finally {
        for (let i = 1; i <= 30; i++) delete StoryEngine.nodes[i === 1 ? KID : `${KID}#${i}`];
    }

    /* 分屏不许把 boss 脸切成没脸：#N 后缀要认回原来那一阶位（同一套 SVG 模板，不画第二套） */
    const savedTpl = global.SvgTemplates;
    global.SvgTemplates = { buildPortrait: (o) => `<svg data-id="${o.id}"></svg>` };
    try {
        assert.strictEqual(StoryEngine.portraitHtml("rat_pre#2", StoryEngine.nodes.rat_pre),
            StoryEngine.portraitHtml("rat_pre", StoryEngine.nodes.rat_pre),
            "第二屏丢了立绘：#N 那截后缀没剥掉，王的话说到第二屏就退回成 emoji 了");
        assert.strictEqual(StoryEngine.portraitHtml("rat_chapter#2", StoryEngine.nodes.rat_chapter), null,
            "章首卡本来就没有生肖脸，剥完缀不该凭空造出一张");
    } finally { global.SvgTemplates = savedTpl; }
});


/* 把 play() 里那三行折说话人的口径抄过来：护栏必须与渲染用同一把尺 */
function foldSpeaker(node) {
    let s = node && node.speaker;
    if (s === 'narrator') return '';
    if (s === 'player') return '勇士';
    if (s === 'liyue') return '璃月';
    return s || '';
}

test("🗡️ 旁白屏不许兜出一枚发光的匕首（作者报了三次的那个「圆圈」就是它）", () => {
    const savedTpl = global.SvgTemplates;
    delete global.SvgTemplates;            /* 没有 SVG 板＝只走 emoji/none 这两档，正是要验的那条路径 */
    try {
        const P = (id, name) => StoryEngine.portraitFor(id, StoryEngine.nodes[id], name);
        assert.deepStrictEqual(P('prologue_1', ''), { mode: 'none', value: '' },
            "序章旁白屏还在挂兜底脸：那一屏没有说话人，什么都不该画");
        assert.strictEqual(P('prologue_1', '璃月').value, "🐉", "璃月那一份专属脸被一起砍了");
        assert.strictEqual(P('prologue_1', '勇士').value, "🗡️", "勇士屏的剑是有意给的，不许顺手清掉");
        /* 专属 emoji 优先于"有没有说话人"：那一屏自己带了东西就画那个东西 */
        assert.deepStrictEqual(StoryEngine.portraitFor('x', { emoji: '🏮' }, ''), { mode: 'emoji', value: '🏮' });

        /* 全图扫：折叠后没有说话人的屏（旁白／章首章末／奇遇那类），除非它自己带了专属 emoji，
           否则一律不许从兜底那一档拿脸——兜底是 🗡️，而它带光晕还上下浮动，就是作者报的那个"圆圈" */
        const offenders = Object.keys(StoryEngine.nodes).filter((id) => {
            const n = StoryEngine.nodes[id];
            const name = foldSpeaker(n);
            if (name || n.emoji) return false;
            return StoryEngine.portraitFor(id, n, name).mode !== 'none';
        });
        assert.deepStrictEqual(offenders, [],
            `旁白屏仍挂着兜底脸：${offenders.slice(0, 6).join()}`);
        /* 反向：真有人发言的屏仍要有东西可看（不许把整格兜底焊死成 none） */
        const spoken = Object.keys(StoryEngine.nodes).filter((id) => {
            const name = foldSpeaker(StoryEngine.nodes[id]);
            return name && StoryEngine.portraitFor(id, StoryEngine.nodes[id], name).mode === 'emoji';
        });
        assert.ok(spoken.length > 0, "所有有说话人的屏都不挂脸了：兜底那一档被整格砍掉");
    } finally { global.SvgTemplates = savedTpl; }
});

/* ========================================================
 * 📖 章末那一行回头账（2026-10-24）：完结卡多念一句"你这一界还欠着几件"，
 * 但节点正文与章节目录那一篇「本章原文」不许因此被改写。
 * ======================================================== */
test("📖 完结卡的回头账只加在这一遍要念的文本上：node.text 一个字不动", () => {
    const endIds = Object.keys(StoryEngine.nodes).filter((id) => /_chapter_end$/.test(id));
    assert.ok(endIds.length >= 11, `章末卡只有 ${endIds.length} 张：这一行的宿主没了`);
    const seen = [];
    const savedTw = StoryEngine.typewriter;
    const savedHooks = global.GameHooks;
    const savedSkip = global.StoryState.skipRead;
    global.StoryState.skipRead = false;
    /* 打字机换成记录器：这一手要量的是"念出去的那一篇"，不是渲染 */
    StoryEngine.typewriter = (text) => { seen.push(String(text)); };
    try {
        const id = endIds[0];
        const zid = id.slice(0, -"_chapter_end".length);
        const before = StoryEngine.nodes[id].text;
        global.GameHooks = { chapterMissedLine: (z) => "📖 回头账：这一界还剩 2 只箱子没开（" + z + "）" };
        StoryEngine.play(id);
        assert.ok(seen.length, "play 没走到打字机：那一行无处可加");
        const said = seen[seen.length - 1];
        assert.ok(said.indexOf("回头账") !== -1, "完结卡没念那一行回头账");
        assert.ok(said.indexOf(zid) !== -1, `回头账问错了界：要 ${zid}`);
        assert.ok(said.startsWith(before), "那一行拼到了原文前面：先说欠账再讲故事");
        assert.strictEqual(StoryEngine.nodes[id].text, before, "node.text 被动了：「本章原文」会混进玩家的欠账");

        /* 空账不补行：玩家不在这一界的图上时那句是空串，正文后面不该多出两个换行 */
        global.GameHooks = { chapterMissedLine: () => "" };
        seen.length = 0;
        StoryEngine.play(id);
        assert.strictEqual(seen[seen.length - 1], before, "回头账是空串也照样拼了一段空白");

        /* 别的卡不拼：这一行只属于章末那一张 */
        global.GameHooks = { chapterMissedLine: () => "📖 回头账：冒牌货" };
        const other = Object.keys(StoryEngine.nodes).find((k) => !/_chapter_end$/.test(k) && !StoryEngine.nodes[k].flag);
        seen.length = 0;
        StoryEngine.play(other);
        assert.ok(seen.length, "非章末卡没走到打字机（用例前提不成立）");
        assert.strictEqual(seen[seen.length - 1], StoryEngine.nodes[other].text, "非章末卡也被拼上了回头账");
    } finally {
        StoryEngine.typewriter = savedTw;
        global.GameHooks = savedHooks;
        global.StoryState.skipRead = savedSkip;
    }
});

/* =========================================================
 * 🚩 过所开口那句「图上的账」（todo #3）：拦路那一幕念的是脚下这一界的现读数。
 *   三个数只在 GameMap.mapTally 那一处读，story 侧不抄第二本账；走亮那一笔跟着雾闭嘴。
 *   与上面 📖 回头账同一条口径：只改这一遍念出去的文本，node.text 一个字不动。
 * ======================================================== */
test("🚩 过所那句「图上的账」：三个数现读自脚下这一界，雾关着那一截整段消失，node.text 一个字不动", () => {
    const savedTw = StoryEngine.typewriter;
    const savedMap = global.GameMap;
    const savedHooks = global.GameHooks;
    const savedSkip = global.StoryState.skipRead;
    const seen = [];
    global.StoryState.skipRead = false;
    StoryEngine.typewriter = (text) => { seen.push(String(text)); };
    const id = "rat_exile_enc";
    const before = StoryEngine.nodes[id].text;
    try {
        /* ① 三笔都在：数字是真读的，不是写死的（换个读数就换个念法） */
        global.GameMap = { mapTally: () => ({ zid: "ox", kills: 7, cleared: 3, lit: 42 }) };
        StoryEngine.play(id);
        assert.ok(seen.length, "play 没走到打字机：那一句无处可加");
        let said = seen[seen.length - 1];
        assert.ok(said.indexOf("图上的账") !== -1, "拦路那一幕没念那句账");
        assert.ok(said.includes("斩 7 只") && said.includes("清 3 处"), "念的不是现读的那两个数：" + said);
        assert.ok(said.includes("42%"), "走亮那一笔没进来：" + said);
        assert.ok(said.startsWith(before), "那一行拼到了拦路正文前面：话还没说完先报账");
        assert.strictEqual(StoryEngine.nodes[id].text, before, "node.text 被动了：分页与「本章原文」量的就是这一份原文");
        /* 红线①：「三笔账」那三个字已经被换界那一拍（🏮 灯／🏃 气力／🌫 雾）占走了 */
        assert.ok(said.indexOf("三笔账") === -1, "新句子挪用了「三笔账」：两本账会在玩家那儿并成一本");

        /* 现读的第二把锁：改读数就得改念法，写死的那一版每界都念"斩 0 只" */
        seen.length = 0;
        global.GameMap = { mapTally: () => ({ zid: "snake", kills: 0, cleared: 12, lit: 99 }) };
        StoryEngine.play(id);
        said = seen[seen.length - 1];
        assert.ok(said.includes("斩 0 只") && said.includes("清 12 处") && said.includes("99%"),
            "读数换了、念出去的还是上一遍：那一句是抄的第二本账：" + said);

        /* ② 雾关着：litPercent 返回 null ⇒ 那一截整句不出现，绝不写 0% 与"还没走过" */
        seen.length = 0;
        global.GameMap = { mapTally: () => ({ zid: "ox", kills: 5, cleared: 2, lit: null }) };
        StoryEngine.play(id);
        said = seen[seen.length - 1];
        assert.ok(said.indexOf("走亮") === -1, "雾关着还要报走亮比例");
        assert.ok(said.indexOf("0%") === -1 && !/没走过|还没走/.test(said), "取不到比例就编了一句谎话凑数：" + said);
        assert.ok(said.includes("斩 5 只") && said.includes("清 2 处"), "少了一笔就把整句都缩掉了：另两笔是真读数");

        /* ③ 不在图上／地图层没加载：一个字都不说，正文后面不许多出空行 */
        global.GameMap = { mapTally: () => null };
        seen.length = 0;
        StoryEngine.play(id);
        assert.strictEqual(seen[seen.length - 1], before, "取不到读数也照样拼了一段空白");
        delete global.GameMap;
        seen.length = 0;
        StoryEngine.play(id);
        assert.strictEqual(seen[seen.length - 1], before, "地图层不在了，story 侧自己抄了一本账");

        /* ④ 只有拦路那一幕念账：易路引、让路、王座正文、章首卡一张都不许沾 */
        global.GameMap = { mapTally: () => ({ zid: "ox", kills: 9, cleared: 9, lit: 50 }) };
        global.GameHooks = {};      /* 章末那句回头账也别掺进来：这一节量的只有「图上的账」认不认卡 */
        ["rat_exile", "rat_exile_heard", "rat_pre", "ox_chapter"].forEach((k) => {
            seen.length = 0;
            StoryEngine.play(k);
            assert.ok(seen.length, k + " 没走到打字机（用例前提不成立）");
            /* 被分页切过的卡，念出去的就是首屏那一份：拿 fullText 比会把"没多念"验成"少念了" */
            assert.strictEqual(seen[seen.length - 1], StoryEngine.nodes[k].text, k + " 也被拼上了图上的账");
        });

        /* ⑤ 零新增拦截：念完还是那两枚按钮，next 照旧接回开战 */
        const ask = askChoicesOf(id);
        assert.strictEqual(ask.length, 2, "过所那一问的两枚按钮少了一枚");
        assert.deepStrictEqual(ask.map((c) => c.action), ["fight", "hear"]);
        assert.strictEqual(StoryEngine.nodes[id].next, "battle_start");
    } finally {
        StoryEngine.typewriter = savedTw;
        if (savedMap) global.GameMap = savedMap; else delete global.GameMap;
        if (savedHooks) global.GameHooks = savedHooks; else delete global.GameHooks;
        global.StoryState.skipRead = savedSkip;
    }
});

/* =========================================================
 * 🐕 戌狗那一界的石封后面是一段话（todo #15）：剧情侧只欠一条节点。
 *   gamemap 的 doorTaleOf 认的就是这条 id——id 必须带界名（readNodes 是全档单键、跨槽共享），
 *   不许带 choices（带了就不进 markNodesRead，而且抉择会被分页挪到最后一屏）。
 * ======================================================== */
test("🐕 戌狗的石封节点：只此一界、id 带界名、无按钮、推进才进 readNodes", () => {
    const ORDER = global.GameConst.CHAPTER_ORDER;
    const node = StoryEngine.nodes.dog_door;
    assert.ok(node && node.text, "缺 dog_door：gamemap 的 doorTaleOf 会播空气");
    assert.ok(!node.choices, "带了抉择：advance 就不给它记「已读」，而且按钮会被分页挪到最后一屏");
    assert.strictEqual(node.next, "game_start", "石封那段话只关窗：它不碰战斗流程");
    assert.ok(node.speaker, "那段话没有说话人：玩家不知道是谁在洞里开口");
    const chars = [...node.text].length;
    assert.ok(chars > 40 && chars <= 180, `那段话 ${chars} 字：太短等于没写，超过一屏就会被切成两屏`);

    /* id 带界名的两把锁：别的界不许有同名节点，也不许留一条光秃秃的 "door" */
    const doorIds = Object.keys(StoryEngine.nodes).filter((id) => /_door$/.test(id) || id === "door");
    assert.deepStrictEqual(doorIds, ["dog_door"], "石封那段话的节点不止戌狗一条（或有一条不带界名的）");
    ORDER.filter((z) => z !== "dog").forEach((z) =>
        assert.ok(!StoryEngine.nodes[`${z}_door`], `${z} 不该有石封那段话：那一界的封里仍是一场仗`));

    /* 记账是行为，不是 grep：推进一次，readNodes 才收到这一条 */
    const savedSave = global.GameSave, savedHooks = global.GameHooks, savedTw = StoryEngine.typewriter;
    const savedSkip = global.StoryState.skipRead;
    const marked = [];
    global.StoryState.skipRead = false;
    global.GameSave = { nodeRead: () => false, markNodesRead: (ids) => marked.push(...ids), markEnding: () => {} };
    global.GameHooks = { saveQuiet: () => {}, endBattle: () => {} };
    StoryEngine.typewriter = (t, el, s, cb) => { if (cb) cb(); };
    try {
        StoryEngine.play("dog_door");
        assert.deepStrictEqual(marked, [], "只是显示出来，玩家还没读完");
        global.StoryState.currentNode = "dog_door";
        StoryEngine.advance();
        assert.deepStrictEqual(marked, ["dog_door"], "读完那段话没进 readNodes：下一次破封还会重演一遍");
    } finally {
        StoryEngine.typewriter = savedTw;
        global.GameSave = savedSave;
        global.GameHooks = savedHooks;
        global.StoryState.skipRead = savedSkip;
    }
});

/* =========================================================
 * Product Audit：输入控制权与回放弹窗背后的自动推进
 * ========================================================= */

/* main.js 的 IIFE 会立刻绑 keydown；这里加载真实源码，只替换 jQuery/document，
   不复制处理器。ready 回调不执行，因而不会加载数据或启动任何浏览器 API。 */
const MAIN_SOURCE = fs.readFileSync(path.join(__dirname, "../js/main.js"), "utf8");
function loadMainKeydown({ storyPlaying = true, phase = "map", battleActive = false } = {}) {
    let keydown = null;
    let storyAdvances = 0, endedTurns = 0, saves = 0;
    const warnings = [];
    const document = {
        querySelector(selector) {
            assert.strictEqual(selector, ".modal.show");
            return null;
        }
    };
    const context = {
        GAME: { phase, battleActive },
        GameLog: { scoped: () => ({ push: (...args) => warnings.push(args) }) },
        StoryEngine: { skipOrAdvance: () => { storyAdvances++; } },
        StoryState: { isPlaying: storyPlaying },
        endPlayerTurn: () => { endedTurns++; },
        saveGame: () => { saves++; },
        location: { search: "" },
        document,
        console
    };
    context.window = context;
    const jq = {
        on(event, handler) { if (event === "keydown") keydown = handler; return jq; },
        ready() { return jq; }
    };
    context.jQuery = () => jq;
    vm.runInNewContext(MAIN_SOURCE, context, { filename: "js/main.js" });
    assert.strictEqual(typeof keydown, "function", "main.js 没有注册真实 keydown 处理器");

    return {
        warnings,
        counts: () => ({ storyAdvances, endedTurns, saves }),
        dispatch(target, code, extra = {}) {
            const event = Object.assign({
                target, code,
                key: code === "Space" ? " " : code === "Enter" ? "Enter" : "",
                ctrlKey: false, metaKey: false, defaultPrevented: false,
                preventDefault() { this.defaultPrevented = true; }
            }, extra);
            keydown(event);
            return event;
        }
    };
}

/* 最小元素桩：closest 按本用例涉及的标签/属性选择器上溯，供真实处理器判断焦点。 */
function fakeTarget(tagName, attrs = {}, parent = null) {
    const has = (name) => Object.prototype.hasOwnProperty.call(attrs, name);
    const target = {
        tagName: tagName.toUpperCase(), parentElement: parent, attrs,
        hasAttribute: has,
        getAttribute(name) { return has(name) ? String(attrs[name]) : null; }
    };
    function matches(node, selector) {
        const s = selector.trim();
        if (/^\[contenteditable\](?::not\(\[contenteditable=(["'])false\1\]\))?$/.test(s)) {
            const value = node.getAttribute("contenteditable");
            return value !== null && value !== "false";
        }
        const role = s.match(/^\[role=(["'])(.*?)\1\]$/);
        if (role) return node.getAttribute("role") === role[2];
        if (/^\[[\w-]+\]$/.test(s)) return node.hasAttribute(s.slice(1, -1));
        const tagged = s.match(/^([a-z][\w-]*)(?:\[([\w-]+)\])?$/i);
        return !!tagged && node.tagName === tagged[1].toUpperCase()
            && (!tagged[2] || node.hasAttribute(tagged[2]));
    }
    target.closest = (selector) => {
        for (let node = target; node; node = node.parentElement) {
            if (selector.split(",").some((part) => matches(node, part))) return node;
        }
        return null;
    };
    return target;
}

test("Product Audit 输入控制权：焦点交互控件时剧情与战斗都不接管 Space/Enter", () => {
    const button = fakeTarget("button");
    const controls = [
        ["BUTTON", button],
        ["A", fakeTarget("a", { href: "#" })],
        ["INPUT", fakeTarget("input")],
        ["TEXTAREA", fakeTarget("textarea")],
        ["SELECT", fakeTarget("select")],
        ["contenteditable", fakeTarget("div", { contenteditable: "" })],
        ["role=button", fakeTarget("div", { role: "button" })],
        ["按钮内嵌元素", fakeTarget("span", {}, button)],
        ["SUMMARY", fakeTarget("summary")],
        ["TABINDEX", fakeTarget("div", { tabindex: "0" })],
        ["ROLE=checkbox", fakeTarget("div", { role: "checkbox" })]
    ];
    [{ name: "剧情", storyPlaying: true, phase: "map" },
     { name: "战斗", storyPlaying: false, phase: "player" }].forEach((mode) => {
        const h = loadMainKeydown(mode);
        controls.forEach(([name, target]) => {
            ["Space", "Enter"].forEach((code) => {
                const event = h.dispatch(target, code);
                assert.strictEqual(event.defaultPrevented, false,
                    `${mode.name}中焦点 ${name} 的 ${code} 被全局快捷键 preventDefault`);
            });
        });
        assert.deepStrictEqual(h.counts(), { storyAdvances: 0, endedTurns: 0, saves: 0 },
            `${mode.name}中焦点交互控件仍触发了剧情/回合动作`);
    });
});

test("Product Audit 输入控制权：焦点正文时 Space/Enter 快捷键仍接管", () => {
    const body = fakeTarget("body");
    const story = loadMainKeydown({ storyPlaying: true, phase: "map" });
    ["Space", "Enter"].forEach((code) => {
        assert.strictEqual(story.dispatch(body, code).defaultPrevented, true, `正文 ${code} 没有阻止默认行为`);
    });
    assert.deepStrictEqual(story.counts(), { storyAdvances: 2, endedTurns: 0, saves: 0 },
        "正文快捷键被交互控件闸一起关掉了");

    const battle = loadMainKeydown({ storyPlaying: false, phase: "player" });
    assert.strictEqual(battle.dispatch(body, "Space").defaultPrevented, true, "正文 Space 不再结束回合");
    assert.strictEqual(battle.dispatch(body, "Enter").defaultPrevented, false, "战斗 Enter 不应伪装成剧情推进");
    assert.deepStrictEqual(battle.counts(), { storyAdvances: 0, endedTurns: 1, saves: 0 });

    /* contenteditable=false 不是输入控件，不能把 exclusion 写成“所有带该属性的元素”。 */
    const inert = loadMainKeydown({ storyPlaying: true, phase: "map" });
    inert.dispatch(fakeTarget("div", { contenteditable: "false" }), "Space");
    assert.strictEqual(inert.counts().storyAdvances, 1, "contenteditable=false 被误判为可交互控件");
});

test("Product Audit 输入控制权：Ctrl/Cmd+S 优先保存，战斗中仍拒绝", () => {
    const input = fakeTarget("input");
    const normal = loadMainKeydown({ storyPlaying: true, phase: "player" });
    ["ctrlKey", "metaKey"].forEach((modifier) => {
        const event = normal.dispatch(input, "KeyS", { key: "s", [modifier]: true });
        assert.strictEqual(event.defaultPrevented, true, `${modifier}+S 没有阻止浏览器另存为`);
    });
    assert.deepStrictEqual(normal.counts(), { storyAdvances: 0, endedTurns: 0, saves: 2 },
        "Ctrl/Cmd+S 没有优先于输入控件与剧情快捷键");

    const battle = loadMainKeydown({ storyPlaying: true, phase: "player", battleActive: true });
    ["ctrlKey", "metaKey"].forEach((modifier) => {
        const event = battle.dispatch(input, "KeyS", { key: "s", [modifier]: true });
        assert.strictEqual(event.defaultPrevented, true, `${modifier}+S 战斗中仍应拦截`);
    });
    assert.deepStrictEqual(battle.counts(), { storyAdvances: 0, endedTurns: 0, saves: 0 },
        "战斗中 Ctrl/Cmd+S 写出了存档");
    assert.strictEqual(battle.warnings.length, 2, "战斗中拒绝保存没有给出提示");
});

/* 自动播放夹具：document 是真处理器会查询的桩，定时器交给 Node 虚拟时钟。
   advanceTo 只记路由，避免把 hide/GameViews 等浏览器渲染带进这条路由闸测试。 */
function withAutoFixture(options, fn) {
    const state = global.StoryState;
    StoryEngine.cancelAutoTimer();
    const saved = {
        currentNode: state.currentNode,
        isPlaying: state.isPlaying,
        isTyping: state.isTyping,
        isShowingChoices: state.isShowingChoices,
        auto: state.auto,
        autoTimer: state.autoTimer
    };
    const hadDocument = Object.prototype.hasOwnProperty.call(global, "document");
    const savedDocument = global.document;
    const savedSave = global.GameSave;
    const savedAdvanceTo = StoryEngine.advanceTo;
    const marked = [], routed = [];
    const modal = { open: !!options.modalOpen };
    global.document = {
        querySelector(selector) {
            assert.strictEqual(selector, ".modal.show", "弹窗闸查询了别的选择器");
            return modal.open ? {} : null;
        }
    };
    global.GameSave = { markNodesRead: (ids) => marked.push(...ids) };
    StoryEngine.advanceTo = (target) => routed.push(target);
    Object.assign(state, {
        currentNode: "prologue_1",
        isPlaying: options.isPlaying !== false,
        isTyping: !!options.isTyping,
        isShowingChoices: !!options.isShowingChoices,
        auto: options.auto !== false,
        autoTimer: null
    });
    try {
        return fn({
            state, marked, routed, modal,
            setModalOpen(open) { modal.open = !!open; }
        });
    } finally {
        StoryEngine.cancelAutoTimer();
        Object.assign(state, saved);
        StoryEngine.advanceTo = savedAdvanceTo;
        global.GameSave = savedSave;
        if (hadDocument) global.document = savedDocument;
        else delete global.document;
    }
}

function useAutoClock(t) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
}

test("Product Audit 弹窗闸：已打开 .modal.show 时不排自动定时器，超时也不推进/记账", (t) => {
    useAutoClock(t);
    withAutoFixture({ modalOpen: true }, ({ state, marked, routed }) => {
        StoryEngine.scheduleAuto();
        const scheduled = state.autoTimer !== null;
        t.mock.timers.tick(9000); // 原自动延迟上限为 8000ms
        assert.strictEqual(scheduled, false, "回放弹窗打开时仍安排了自动推进");
        assert.deepStrictEqual(marked, [], "弹窗背后把剧情标成了已读");
        assert.deepStrictEqual(routed, [], "弹窗背后仍执行了剧情路由");
        assert.strictEqual(state.currentNode, "prologue_1");
        assert.strictEqual(state.autoTimer, null);
    });
});

test("Product Audit 弹窗闸：直接 advance 也被已打开弹窗拦住", (t) => {
    useAutoClock(t);
    withAutoFixture({ modalOpen: true }, ({ state, marked, routed }) => {
        StoryEngine.advance();
        assert.deepStrictEqual(marked, [], "直接 advance 在弹窗背后标记了已读");
        assert.deepStrictEqual(routed, [], "直接 advance 在弹窗背后执行了路由");
        assert.strictEqual(state.currentNode, "prologue_1", "弹窗背后 currentNode 被改写");
    });
});

test("Product Audit 弹窗闸：onModalVisibilityChange(true) 取消已排定的自动推进", (t) => {
    useAutoClock(t);
    withAutoFixture({}, ({ state, marked, routed, setModalOpen }) => {
        StoryEngine.scheduleAuto();
        assert.notStrictEqual(state.autoTimer, null, "夹具没能先安排自动推进");
        setModalOpen(true);
        StoryEngine.onModalVisibilityChange(true);
        assert.strictEqual(state.autoTimer, null, "弹窗打开后自动定时器没有被取消");
        t.mock.timers.tick(9000);
        assert.deepStrictEqual(marked, []);
        assert.deepStrictEqual(routed, []);
    });
});

test("Product Audit 弹窗闸：关闭弹窗后恢复符合条件的自动播放", (t) => {
    useAutoClock(t);
    withAutoFixture({ modalOpen: true }, ({ state, marked, routed, setModalOpen }) => {
        StoryEngine.scheduleAuto();
        assert.strictEqual(state.autoTimer, null);
        setModalOpen(false);
        StoryEngine.onModalVisibilityChange(false);
        assert.notStrictEqual(state.autoTimer, null, "弹窗关闭后没有恢复自动调度");
        t.mock.timers.tick(9000);
        assert.deepStrictEqual(marked, ["prologue_1"], "恢复调度后没有正常推进/记账");
        assert.deepStrictEqual(routed, ["prologue_2"], "恢复调度后没有走原剧情路由");
    });
});

test("Product Audit 弹窗闸：关闭通知不会误启动 auto 关闭、未播放、typing、choices 或仍有弹窗的剧情", (t) => {
    useAutoClock(t);
    [
        { name: "auto关闭", auto: false },
        { name: "剧情未播放", isPlaying: false },
        { name: "typing", isTyping: true },
        { name: "choices", isShowingChoices: true },
        { name: "弹窗仍打开", modalOpen: true }
    ].forEach((options) => {
        withAutoFixture(options, ({ state, marked, routed }) => {
            StoryEngine.onModalVisibilityChange(false);
            assert.strictEqual(state.autoTimer, null, `${options.name} 时关闭通知错误安排了自动推进`);
            t.mock.timers.tick(9000);
            assert.deepStrictEqual(marked, [], `${options.name} 时弹窗关闭通知仍推进/记账`);
            assert.deepStrictEqual(routed, [], `${options.name} 时弹窗关闭通知仍执行路由`);
        });
    });
});
