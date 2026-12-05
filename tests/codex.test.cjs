/* =========================================================
 * 图鉴「战斗中智能模式」「👾 敌人／🐾 界兽 分档」与卡面渲染口径测试（无浏览器：jQuery 打桩）
 * 运行：node --test tests/codex.test.cjs
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { readManual } = require("./doc-source.cjs");

/* ---------- 最小 jQuery 桩：只保证链式调用与 #enemy-list 的 append 可被读取 ---------- */
const nodes = {};
/* ui.js 有几种渲染是 $(html) 造元素再 $list.append($el)（卡池、手牌、战后三选一）——
   那种情况下列表节点里存的是 "[object Object]"，卡面内容只能从这道收集口读 */
const htmlSink = [];
function nodeFor(sel) {
    if (!nodes[sel]) nodes[sel] = { buf: [], val: "", classes: new Set(), props: {} };
    const n = nodes[sel];
    const api = {
        length: 1,
        on: () => api,
        off: () => api, one: () => api,
        append: (h) => { if (h !== undefined && h !== null && String(h).trim()) n.buf.push(String(h)); return api; },
        empty: () => { n.buf.length = 0; return api; },
        html: (h) => { if (h === undefined) return n.buf.join(""); n.buf.length = 0; n.buf.push(String(h)); return api; },
        text: (v) => { if (v === undefined) return n.text || ""; n.text = String(v); return api; },
        val: (v) => { if (v === undefined) return n.val; n.val = String(v); return api; },
        css: () => api,
        /* 记录式 prop：按钮闸的测试要从这里读回 disabled；无值参数按 jQuery 的 getter 语义返现值 */
        prop: (k, v) => { if (v === undefined) return n.props[k]; n.props[k] = v; return api; },
        attr: () => api, removeAttr: () => api, data: () => api,
        addClass: (c) => { n.classes.add(c); return api; },
        removeClass: (c) => { n.classes.delete(c); return api; },
        toggleClass: () => api,
        hasClass: (c) => n.classes.has(c),
        find: () => api, children: () => api, closest: () => api, remove: () => api,
        each: () => api, first: () => api, is: () => false, show: () => api, hide: () => api,
        scrollTop: () => 0
    };
    return api;
}
function $(sel) {
    if (typeof sel === "string" && sel.trim().charAt(0) === "<") htmlSink.push(sel);
    return nodeFor(typeof sel === "string" ? sel : "?");
}
$.fn = {};
globalThis.window = globalThis;
globalThis.jQuery = $;
globalThis.document = { getElementById: () => null, querySelector: () => null, hidden: false, visibilityState: "visible" };
globalThis.addEventListener = () => {};
globalThis.requestAnimationFrame = () => 0;

/* ---------- 依赖模块 ---------- */
[
    "../js/core/util.js",
    "../js/core/state.js",
    "../js/core/log.js",
    "../js/core/data.js",
    "../js/core/status.js",
    "../js/core/player.js",
    "../js/core/battle.js",
    "../js/core/skilltext.js",
    "../js/map/mapdata.js",
    "../js/svg-templates.js",
    "../js/ui.js"
].forEach((rel) => require(path.join(__dirname, rel)));

const GAME = globalThis.GAME;
const UI = globalThis.GameUI;
const U = globalThis.GameUtil;

function raw() {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "../data.json"), "utf8"));
}
function listHtml() { return nodes["#enemy-list"] ? nodes["#enemy-list"].buf.join("") : ""; }
function cards() { return (listHtml().match(/class="border rounded p-2 mb-2/g) || []).length; }
/* 🐾 界兽是图鉴的另一档，住在另一个容器里：卡面数不许和敌人数串味 */
function beastHtml() { return nodes["#beast-list"] ? nodes["#beast-list"].buf.join("") : ""; }
function beastCards() { return (beastHtml().match(/class="border rounded p-2 mb-2/g) || []).length; }
function bookHtml() { return nodes["#codex-book"] ? nodes["#codex-book"].buf.join("") : ""; }

/* 造一只在场敌人：走 normalizeEnemies，保证面板字段齐全 */
function foeOf(id, over) {
    const def = GAME.data.enemies.find((e) => e.id === id);
    return Object.assign({}, JSON.parse(JSON.stringify(def)), over || {}, { statuses: {} });
}

beforeEach(() => {
    GAME.data = globalThis.GameData.normalizeData(raw());
    GAME.cardsAll = GAME.data.cards.slice();
    GAME.cardMap = {};
    GAME.cardsAll.forEach((c) => { GAME.cardMap[c.id] = c; });
    GAME.player = globalThis.createNewPlayer();
    GAME.enemies = [];
    GAME.battleActive = false;
    GAME.selectedEnemyIndex = 0;
    GAME.deployedCards = GAME.cardsAll.slice(0, 5);
    /* 🐾 「见过才露」2026-10-20 起读的是 GAME.mapState 里每一界的 laidBeasts／metBeasts 两本册子：
       这是用例自己 seed 的「这一局真收据」，不逐条清干净，上一条的册子会伪装成下一条的判据 */
    GAME.mapState = {};
    nodes["#enemy-list"] = undefined;
    nodes["#enemy-filter"] = undefined;
    nodes["#beast-list"] = undefined;
    nodes["#codex-book"] = undefined;
    nodes["#modal-enemies"] = undefined;
    UI.setCodexBook("enemies");       /* 分类是模块级状态：不逐条复位，上一条留下的档位会伪装成下一条的判据 */
    UI.setCodexView("kind");          /* 排法同样是模块级状态：seed 过收据又切过「按界」的用例要是漏了这一行，视图态就漏给下一条（项目里踩过） */
});

test("非战斗状态：图鉴照常列全，不出现战斗开关", () => {
    UI.renderEnemyList();
    assert.strictEqual(nodes["#enemy-filter"].val, "");
    assert.ok(cards() > 30, "应列出全部敌人，实际 " + cards());
    assert.ok(!/只看正在战斗的敌人/.test(listHtml()), "没有敌人时不该给战斗开关");
    assert.ok(!/⚔️ 正在战斗/.test(listHtml()));
});

test("战斗中默认打开：只列正在打的怪，并给出实时状态", () => {
    GAME.battleActive = true;
    GAME.enemies = [foeOf("rat_demon", { hp: 42 }), foeOf("rat_king")];
    GAME.selectedEnemyIndex = 0;
    UI.openEnemyCodex();

    assert.strictEqual(cards(), 2, "只应渲染在场的两只敌人");
    assert.ok(listHtml().includes("鼠妖"), "在场敌人没被渲染");
    assert.ok(!/普通老鼠/.test(listHtml()), "没在打的杂兵不该出现在智能模式里");
    assert.ok(/✖ 显示全部图鉴/.test(listHtml()), "智能模式该有退出口");
    const live = listHtml().match(/⚔️ 正在战斗/g) || [];
    assert.strictEqual(live.length, 2);
    assert.ok(/HP 42\/\d+（\d+%）/.test(listHtml()), "没有当前血量：" + listHtml().slice(0, 400));
    assert.ok(/当前目标/.test(listHtml()), "没标出当前锁定的目标");
    assert.strictEqual((listHtml().match(/当前目标/g) || []).length, 1, "不该有多只被标成当前目标");
});

test("分身与多只同类逐条展示：各自有独立实时数值", () => {
    const princess = foeOf("monkey_princess");
    const cloneA = foeOf("monkey_princess", { name: "猴公主分身", hpMax: 270, hp: 120 });
    const cloneB = foeOf("monkey_princess", { name: "猴公主分身", hpMax: 270, hp: 270 });
    GAME.battleActive = true;
    GAME.enemies = [princess, cloneA, cloneB];
    GAME.selectedEnemyIndex = 1;
    UI.openEnemyCodex();

    const html = listHtml();
    assert.strictEqual(cards(), 3, "三个实例应各渲染一条，不能共用一套数值");
    assert.strictEqual((html.match(/⚔️ 正在战斗/g) || []).length, 3);
    assert.strictEqual((html.match(/当前目标/g) || []).length, 1, "只能有一条是当前目标");
    assert.ok((html.match(/猴公主分身/g) || []).length >= 2, "分身没用实时名字");
    assert.ok(/HP 120\/270（44%）/.test(html), "分身各自的血量没按实例显示");
    assert.ok(/⚔️ 只看正在战斗的敌人（3 只）|✖ 显示全部图鉴/.test(html));
});

test("退出智能模式后：战斗中的敌人置顶并保留完整图鉴", () => {
    GAME.battleActive = true;
    GAME.enemies = [foeOf("pig_captain"), foeOf("pig_king")];
    GAME.selectedEnemyIndex = 1;
    globalThis.jQuery("#enemy-filter").val("猪");   // 生肖下拉筛选
    UI.openEnemyCodex();                           // 先进入智能模式
    UI.renderEnemyList(false);                     // 再点「显示全部图鉴」

    const html = listHtml();
    assert.ok(/⚔️ 只看正在战斗的敌人（2 只）/.test(html), "缺少重新进入智能模式的开关");
    assert.ok(/战斗中的敌人已置顶/.test(html));
    assert.ok(html.includes("猪队长") && html.includes("猪王"), "猪章敌人没渲染出来");
    assert.ok(!html.includes("普通老鼠"), "生肖筛选没生效");
    const first = html.indexOf("猪队长");
    const second = html.indexOf("猪王");
    const bossAt = html.indexOf("⚔️ 战斗中");
    const lastAt = html.lastIndexOf("⚔️ 战斗中");
    assert.ok(bossAt > -1 && lastAt > bossAt, "在场的两只都该带战斗标记");
    assert.ok(first > -1 && first < bossAt, "战斗中的敌人没排在最前");
    assert.ok(second > -1 && second < lastAt, "战斗中的敌人没排在最前");
    assert.ok(cards() >= 6, "看全部时不该丢掉同生肖的其他敌人：" + cards());
});

test("图鉴实时行会用战斗层的换算数值", () => {
    const scared = foeOf("ox_demon", { atk: 100, def: 80 });
    scared.statuses = { fear: { dur: 2, percent: 0.3 }, shield: { dur: 1, value: 55 } };
    GAME.battleActive = true;
    GAME.enemies = [scared];
    GAME.selectedEnemyIndex = 0;
    UI.openEnemyCodex();

    const html = listHtml();
    assert.ok(/攻 70 \/ 防 56/.test(html), "恐惧减攻防没有算进实时行：" + (html.match(/攻 [\d]+ \/ 防 [\d]+/) || ["—"])[0]);
    assert.ok(/🛡️55（1回合）/.test(html), "护盾数值没显示");
    assert.ok(/基础面板/.test("") === false && /HP：\d+/.test(html), "缺少图鉴本体面板作对照");
});

test("图鉴开着时战斗事件会自动刷新实时行", () => {
    GAME.battleActive = true;
    GAME.enemies = [foeOf("rat_demon", { hp: 60 }), foeOf("rat_king", { hp: 300 })];
    GAME.selectedEnemyIndex = 0;
    globalThis.jQuery("#modal-enemies").addClass("show");   // Bootstrap 打开弹窗时加的类
    UI.openEnemyCodex();
    assert.ok(/HP 60\//.test(listHtml()), "首次渲染就没有实时行");

    GAME.enemies[0].hp = 12;
    UI.refreshEnemyUI();
    const html = listHtml();
    assert.ok(/HP 12\//.test(html), "受伤后图鉴没有跟着刷新");
    assert.ok(!/HP 60\//.test(html), "旧血量还留在页面上");
    assert.strictEqual(cards(), 2, "刷新后条目数变了");
});

/* ---------- 流派判定与图鉴「流派针对」（帮助「🃏 流派与配卡」的同一口径） ---------- */
const SCHOOLS = ["arts", "pierce", "truex", "payoff", "debuff", "guard", "sustain", "perm", "hand", "seal", "atk"];

test("流派判定：按卡面字段自动归类，不需要 data.json 里额外打标", () => {
    const cs = UI.cardSchool;
    const want = {
        spirit_bolt: "arts", star_rain: "arts",
        orange8: "truex",
        blue3: "pierce", pierce_armor: "pierce",
        follow_up: "payoff", white5: "payoff",
        hex_mark: "debuff", white12: "debuff", quake_confuse: "debuff",
        white27: "guard",
        white21: "sustain", moonlight_molt: "sustain",
        pickpocket: "hand", seal_for_draw: "hand",
        silence_hex: "seal", spirit_quell: "seal",
        white1: "atk"
    };
    Object.entries(want).forEach(([id, school]) => {
        const c = GAME.cardMap[id];
        assert.ok(c, "测试引用的卡牌不存在：" + id);
        assert.strictEqual(cs(c), school, `${id} 应判为 ${school}，实际 ${cs(c)}`);
    });
    GAME.cardsAll.forEach((c) => assert.ok(SCHOOLS.includes(cs(c)), `${c.id} 落到了未定义的流派 ${cs(c)}`));
});

test("🎭 卡池地板：薄的那四派各铺到 6 张，共鸣 6 档对它们真的可选", () => {
    /* 共鸣档位是「同一派铺满 6 格吃 ×1.10」（battle.js SCHOOL_TIERS），而部署区只有 6 格：
       卡池里凑不满 6 张的那一派，玩家无论怎么构筑都摸不到共鸣——图鉴上那枚标签就是装饰品。
       2026-10-03 一次性补到 seal/payoff/truex/hand 各 6 张，正是为了把这条从「画着」变成「可选」。 */
    assert.ok(GAME.cardsAll.length > 100, `前置：卡池只剩 ${GAME.cardsAll.length} 张，这里量的不是真数据`);
    const counts = {};
    GAME.cardsAll.forEach((c) => { const s = UI.cardSchool(c); counts[s] = (counts[s] || 0) + 1; });
    const thin = ["seal", "payoff", "truex", "hand"];
    thin.forEach((s) => assert.ok((counts[s] || 0) >= 6, `${s} 派在卡池里只有 ${counts[s] || 0} 张：6 张同派凑不出来，那一档共鸣就是画在图鉴上的`));
});

/* 卡面按 id 走账，但**玩家读的是名字**：两张同名卡在同屏出现时，「我用的是哪一张」只能靠稀有度猜。
   2026-10-03 那轮现查发现 `white14` 与 `blue7` 都叫「坚守阵地」，blue7 已改名，这条负责守着别再撞回来。 */
test("卡池里卡名不许重复：id 是账，名字是玩家读的那张脸", () => {
    const pool = raw().cards;
    assert.ok(pool.length > 100, `前置：真卡池只剩 ${pool.length} 张，这条量的不是 data.json`);
    const byName = {};
    pool.forEach((c) => { (byName[c.name] = byName[c.name] || []).push(c.id); });
    const dup = Object.keys(byName).filter((n) => byName[n].length > 1);
    assert.strictEqual(dup.length, 0, `重名卡：${dup.map((n) => n + "＝" + byName[n].join("／")).join("；")}——卡牌管理与图鉴按 id 走不会串账，但玩家看到的是同一个名字`);
});

test("图鉴「🎯 流派针对」：按你当前真实面板只给两派倍率，不印假想绝对值", () => {
    GAME.player.atk = 240;
    UI.renderEnemyList();
    const html = listHtml();
    const hits = (html.match(/🎯 流派针对/g) || []).length;
    assert.ok(hits >= cards(), `有敌人没配出流派针对行：${hits}/${cards()}`);
    assert.ok(/按你面板攻 240/.test(html), "没按玩家真实面板算：" + (html.match(/🎯 流派针对[^\n]{0,120}/) || ["—"])[0]);
    assert.ok(!/估一发 100% 伤害/.test(html), "不该再拿出现等级中位猜一套假想面板");
    assert.ok(!/物理 \d+ · 法术 \d+/.test(html), "不该再印「一发 100% 卡」的假想绝对伤害");
    assert.ok(!/×\d+\.\d\d/.test((html.match(/🎯 流派针对[^\n]*/g) || []).join("\n")), "比值不该装出两位小数的假精度");
    assert.ok(!/共鸣 🗡️\+/.test(html), "部署区一张卡都没到 6 张，不该凭空报出流派共鸣加成");
    assert.strictEqual((html.match(/×3\+/g) || []).length > 0, true, "物理被防到 5% 保底的怪该走封顶写法");

    GAME.battleActive = true;
    GAME.enemies = [foeOf("rat_king")];
    GAME.selectedEnemyIndex = 0;
    UI.openEnemyCodex();
    assert.ok(/物理 ×1\.2 更划算|🔮法术 ×|差不多/.test(listHtml()), "没有给出选牌结论");
});

test("流派针对口径①：闪避擦伤排在减防之前，整条链问 core 而不是「减完再乘系数」", () => {
    GAME.player.atk = 240;
    const hint = (id) => UI.enemySchoolHint(GAME.data.enemies.find((e) => e.id === id));
    /* 兔王 防72 抗45 闪60%：闪中那次擦伤（×5%~25%）之后再减防，必然撞 5% 保底，
       所以物理期望 ≈ 0.4×168 + 0.6×1.8 = 68.3；「先减防再乘 (1-0.875×闪)」的捷径给 79.8，高估 17%。
       （捷径用的还是错的均值：引擎是 0.05+rand×0.20 → 0.15，不是 0.125） */
    assert.match(hint("rabbit_king"), /🔮法术 ×1\.9 更划算/, "闪避没按擦伤→减防的顺序逐点算，或那条捷径系数被改回来了");
    assert.ok(!/物理期望只有/.test(hint("rabbit_king")), "同句里不该再出现第二个（口径不同的）物理期望值");
    assert.match(hint("rabbit_king"), /它闪避 60% 已折进上面的期望[^]*负面方无法闪避/, "丢了「挂负面就没闪避」这条引擎真规则");
    /* 高防怪撞到保底的比值是地板伪影：只说别硬碰，不报 ×15 */
    assert.match(hint("tiger_king"), /🔮法术 ×3\+ 更划算[^]*别硬碰/, "虎王该走封顶写法");
    assert.ok(!/它闪避/.test(hint("rat_normal")), "低闪避怪不该硬塞闪避提示");
    /* 战斗中带负面的实例：闪避当场失效，这一笔就不该再折（foeOf 会把 statuses 清空，要事后挂） */
    GAME.battleActive = true;
    const debuf = foeOf("rabbit_king");
    debuf.statuses = { poison: { dur: 2 } };
    GAME.enemies = [debuf];
    GAME.selectedEnemyIndex = 0;
    const live = UI.enemySchoolHint(GAME.data.enemies.find((e) => e.id === "rabbit_king"), GAME.enemies[0]);
    assert.ok(!/它闪避/.test(live), "它此刻带负面、引擎里闪不出，期望却还按 60% 折价");
    assert.match(live, /🔮法术 ×1\.2|差不多|物理 ×/, "免闪之后倍率该回到 132/168 那一档：" + live.replace(/<[^>]+>/g, ""));
});

test("流派针对口径②：倍率算流派共鸣，而共鸣读的是部署区不是上一场的快照", () => {
    GAME.player.atk = 240;
    const rabbit = GAME.data.enemies.find((e) => e.id === "rabbit_king");
    const atk10 = GAME.cardsAll.filter((c) => UI.cardSchool(c) === "atk").slice(0, 10);
    const arts6 = GAME.cardsAll.filter((c) => UI.cardSchool(c) === "arts").slice(0, 6);
    assert.ok(atk10.length === 10 && arts6.length === 6, "卡池供不出 10 直伤 + 6 法术，这条用例失去意义");
    GAME.unlockedCards = GAME.cardsAll.slice();
    GAME.deployedCards = atk10.concat(arts6);
    const on = UI.enemySchoolHint(rabbit);
    assert.match(on, /共鸣 🗡️\+25%｜🔮\+10%/, "没把两派各自的共鸣档位报给玩家：" + on.replace(/<[^>]+>/g, ""));
    assert.match(on, /🔮法术 ×1\.6 更划算/, "直伤 ×1.25 与法术 ×1.10 没进倍率（空部署时是 ×1.9）");
    /* 快照与部署区不一致时以部署区为准：图鉴多半开在战斗外，读快照会静默算成 ×1 */
    GAME.schoolCounts = { arts: 10 };
    assert.match(UI.enemySchoolHint(rabbit), /🔮法术 ×1\.6 更划算/, "跟着 GAME.schoolCounts 走：换副牌它就报错数");
    GAME.deployedCards = [];
    GAME.schoolCounts = {};
});

test("流派针对口径③：处方得做得到——卡池没有这类卡就不许喊「换这类卡打」", () => {
    GAME.player.atk = 240;
    const rabbit = GAME.data.enemies.find((e) => e.id === "rabbit_king");
    const artsKind = (c) => UI.cardSchool(c) === "arts" || !!c.trueDamage || !!c.ignoreDef || Number(c.ignoreDefPercent) > 0;
    GAME.deployedCards = [];
    GAME.unlockedCards = GAME.cardsAll.slice();
    assert.match(UI.enemySchoolHint(rabbit), /这类卡你有了但没部署，换上来才吃得到/, "有卡没部署，该指到部署区");
    GAME.unlockedCards = GAME.cardsAll.filter((c) => !artsKind(c));
    assert.ok(GAME.unlockedCards.length > 10, "过滤后卡池不该空掉");
    const hint = UI.enemySchoolHint(rabbit).replace(/<[^>]+>/g, "");
    assert.match(hint, /这类卡你卡池里还没有/, "一副法术卡都没有，还在喊「带法术的卡」：" + hint);
    GAME.unlockedCards = GAME.cardsAll.slice();
});

test("召唤标注：图鉴写明能召什么与上限，召唤实例挂 🔗 徽标", () => {
    UI.renderEnemyList(false);
    const all = listHtml();
    assert.ok(/🌀 召唤：[^<]*群狗冲锋[^<]*狗队长 ×3/.test(all), "狗王图鉴没写清召什么");
    assert.ok(/3 只同活 \/ 6 只封顶/.test(all), "没写明召唤上限口径");
    const SB = globalThis.GameBattle;
    const atkPct = Math.round(Number(SB.SUMMON_ATK_INHERIT) * 100);
    const hpPct = Math.round(Number(SB.SUMMON_HP_BONUS) * 100);
    const clonePct = Math.round(Number(SB.CLONE_HP_RATIO) * 100);
    assert.ok(all.includes(`援军继承召唤者 ${atkPct}% 攻击、生命 +${hpPct}%`), "图鉴没写援军强化口径");
    assert.ok(all.includes(`分身生命/灵力为本体 ${clonePct}%`), "图鉴没写分身强化口径");
    /* 条数从数据现读：图鉴多印或漏印一条都算漂移，但「该有几条」跟着 data 走，
       往队长身上再加一招召唤技时不必回来改这个数 */
    const nSummon = GAME.data.enemies.reduce((t, e) => t + (e.skills || []).filter((s) => {
        const f = String(s.effect || "").toLowerCase();
        return f.includes("summon") || f.includes("spawn");
    }).length, 0);
    assert.ok(nSummon >= 5, `数据层只有 ${nSummon} 个召技，这条对拍失去意义（至少该有狗王那 5 个）`);
    assert.strictEqual((all.match(/🌀 召唤：/g) || []).length, nSummon,
        `图鉴的召唤说明该有 ${nSummon} 条（数据里 ${nSummon} 个召技），一条不许多、一条不许少`);

    GAME.battleActive = true;
    GAME.enemies = [foeOf("rat_prince"), foeOf("rat_captain", { _summonedBy: "rat_prince", _summonId: "rat_prince" })];
    GAME.selectedEnemyIndex = 1;
    UI.openEnemyCodex();
    const html = listHtml();
    assert.strictEqual((html.match(/🔗 召唤物/g) || []).length, 1, "召唤实例徽标数量不对");
    assert.ok(/🔗 召唤物[^<]*出自 鼠王子/.test(html), "徽标没说清是谁召出来的");
});

/* ---------- 敌人「大招读条」：封口咒/声东击西/镇灵咒要能看得见效果 ---------- */
test("读条三态：没蓝条的杂兵只看冷却，王级同时看灵力与冷却", () => {
    const cast = UI.enemyCastState;
    assert.ok(/⚡可施法/.test(cast(foeOf("rat_normal"))), "有 0 费可用技却没标可施法");
    assert.ok(!/🔵/.test(cast(foeOf("rat_normal"))), "mp=0 的杂兵没有蓝条，不该印一条 0/0 假数值");

    const king = foeOf("rabbit_king");
    assert.strictEqual((king.skills || []).length, 2, "兔王该有两道读条");
    assert.match(cast(king), /🔵300\/300[^]*⚡可施法 ×2/);
    king.mp = 50;
    assert.match(cast(king), /💤灵力不够放招/, "蓝不够却还是可施法");
    king.mp = 300;
    king._skillCd = [2, 1];
    assert.match(cast(king), /⏳招式冷却 1回合/, "两道冷却该报最快能转出来的那道");
    assert.ok(!/可施法/.test(cast(king)), "全冷却中还标可施法，玩家就不会知道这回合安全");
    assert.strictEqual(cast({ name: "木桩", hp: 1, mpMax: 0, skills: [] }), "", "没有技能也占一行");
});

/* peekEnemyIntent / canRestartBattle 由 battle.js 落盘：测试自带打桩与复原，
   另一条线还没写完时本文件也能独立跑绿 */
function withGlobalFn(name, impl) {
    const had = Object.prototype.hasOwnProperty.call(globalThis, name);
    const saved = globalThis[name];
    globalThis[name] = impl;
    return () => {
        if (had) globalThis[name] = saved;
        else delete globalThis[name];
    };
}
function withoutGlobalFn(name, fn) {
    const had = Object.prototype.hasOwnProperty.call(globalThis, name);
    const saved = globalThis[name];
    delete globalThis[name];
    try { return fn(); } finally { if (had) globalThis[name] = saved; }
}

/* ---------- 敌人「下一手」意图：peek 存在时才追加第三段，旧三态保持原样 ---------- */
test("下一手意图：技能带触发率与伤害预览，拼在同一个读条 div 里", () => {
    const e = foeOf("rabbit_king");
    const restore = withGlobalFn("peekEnemyIntent", () => ({
        kind: "skill", name: "月华斩<em>", chance: 0.6, damagePercent: 120, hits: 1
    }));
    try {
        const html = UI.enemyCastState(e);
        assert.ok(html.includes('class="cast-intent"'), "意图没挂 cast-intent：样式表上那条颜色没人用");
        assert.ok(html.includes("月华斩"), "没报技能名");
        assert.ok(html.includes("月华斩&lt;em&gt;") && !html.includes("<em>"), "技能名没转义就拼进 HTML 了");
        assert.ok(html.includes("60%触发"), "chance 没折成百分比：0.6 该写 60%");
        assert.ok(html.includes("120%攻击"), "没给伤害预览");
        assert.strictEqual((html.match(/class="[^"]*enemy-cast/g) || []).length, 1,
            "意图该并进同一个 enemy-cast div，不许另起一条");
    } finally { restore(); }
});

test("下一手意图：普通攻击与无法行动各有自己的说法", () => {
    const e = foeOf("rat_normal");
    let restore = withGlobalFn("peekEnemyIntent", () => ({ kind: "attack", chance: 1 }));
    try { assert.match(UI.enemyCastState(e), /🎯下一手 普通攻击/); } finally { restore(); }
    restore = withGlobalFn("peekEnemyIntent", () => ({ kind: "skip", reason: "眩晕" }));
    try {
        const html = UI.enemyCastState(e);
        assert.match(html, /🚫无法行动（眩晕）/);
        assert.ok(!/🎯/.test(html), "跳过的回合不该再画一个「下一手」箭头");
    } finally { restore(); }
    restore = withGlobalFn("peekEnemyIntent", () => ({ kind: "skip", reason: "魅惑" }));
    try { assert.match(UI.enemyCastState(e), /🚫无法行动（魅惑）/); } finally { restore(); }
});

test("下一手意图：打断门槛摆在读条上，额度用尽后不再承诺可打断", () => {
    const e = foeOf("rabbit_king");
    let restore = withGlobalFn("peekEnemyIntent", () => ({
        kind: "skill", name: "月华斩", chance: 1, damagePercent: 120, hits: 1,
        interruptThreshold: 14, interruptUsed: false
    }));
    try {
        const html = UI.enemyCastState(e);
        assert.ok(html.includes("单段≥14%可打断"), "读条没把打断门槛报给玩家");
    } finally { restore(); }
    restore = withGlobalFn("peekEnemyIntent", () => ({
        kind: "skill", name: "月华斩", chance: 1, damagePercent: 120, hits: 1,
        interruptThreshold: 14, interruptUsed: true
    }));
    try {
        const html = UI.enemyCastState(e);
        assert.ok(html.includes("本场打断已用"), "额度用尽后没交代");
        assert.ok(!html.includes("单段≥"), "额度用尽后还在承诺可打断");
    } finally { restore(); }
    restore = withGlobalFn("peekEnemyIntent", () => ({ kind: "attack", chance: 1, interrupted: true }));
    try { assert.match(UI.enemyCastState(e), /🎯下一手 普通攻击（被打断）/); } finally { restore(); }
});

test("下一手意图：peek 缺席或返回 null 时，读条与旧三态逐字一致", () => {
    const e = foeOf("rabbit_king");
    const legacy = withoutGlobalFn("peekEnemyIntent", () => UI.enemyCastState(e));
    assert.ok(!/cast-intent/.test(legacy), "打桩撤掉后还留着意图段");
    assert.match(legacy, /🔵\d+\/\d+/);
    assert.match(legacy, /⚡可施法/);
    const restore = withGlobalFn("peekEnemyIntent", () => null);
    try {
        assert.strictEqual(UI.enemyCastState(e), legacy, "返回 null 时输出变了：等于把旧读条也赌在 peek 上");
    } finally { restore(); }
});

test("下一手意图：skills 为空仍然整行不印（早退在意图之前）", () => {
    const restore = withGlobalFn("peekEnemyIntent", () => ({ kind: "attack" }));
    try {
        assert.strictEqual(UI.enemyCastState({ name: "木桩", hp: 1, mpMax: 0, skills: [] }), "",
            "没有技能也占一行：早退被意图段撬开了");
    } finally { restore(); }
});

test("敌方读条：可施法数与执行层候选一致，召唤封顶不再冒充灵力不足", () => {
    const e = foeOf("sheep_captain", { mp: 300, mpMax: 300 });
    const restore = withGlobalFn("enemySkillCandidates", () => []);
    try {
        const html = UI.enemyCastState(e);
        assert.ok(!/可施法/.test(html), "候选为空却还亮着可施法");
        assert.ok(!/灵力不够/.test(html), "条件不满足被误报成缺蓝");
        assert.ok(html.includes("当前条件不满足"), "没有交代真正挡住技能的原因");
    } finally { restore(); }
});

test("敌方下一手：纯效果技能也印出持续回合与召唤数量", () => {
    const captain = foeOf("rabbit_captain");
    const effectSkill = captain.skills.find((s) => s.effect === "double_attack_next_two_turns");
    assert.ok(effectSkill, "兔队长没有加连攻技能，这条门取错了样本");
    const restore = withGlobalFn("peekEnemyIntent", () => ({
        kind: "skill", name: effectSkill.name, chance: 0.6,
        damagePercentMin: 110, damagePercentMax: 150, hits: 1,
        effect: effectSkill.effect, skill: effectSkill
    }));
    try {
        const html = UI.enemyCastState(captain);
        assert.ok(html.includes("此后 2 回合"), "加连攻的持续时间没印出来：" + html);
        assert.ok(html.includes("每次攻击都会多打一段"), "只报招式名，玩家仍不知道效果");
    } finally { restore(); }
    const sheep = foeOf("sheep_captain");
    const restoreSummon = withGlobalFn("peekEnemyIntent", () => ({
        kind: "skill", name: sheep.skills[0].name, chance: 1,
        damagePercent: 80, hits: 1, effect: sheep.skills[0].effect, skill: sheep.skills[0]
    }));
    try {
        const html = UI.enemyCastState(sheep);
        assert.ok(html.includes("召唤 2 个"), "召唤数量没有从真技能字段读出来");
        assert.ok(html.includes("眩晕") && html.includes("持续 1 回合"), "眩晕持续时间没有印出来：" + html);
    } finally { restoreSummon(); }
});

/* ---------- 重新挑战闸：只有战败结算后才开 ---------- */
test("重新挑战按钮：战斗中/未战败/无上场敌人一律禁用，只有战败结算后放行", () => {
    const savedDef = GAME.lastEnemyDef;
    const savedBusy = GAME.busy;
    const restartDisabled = () => {
        globalThis.GameUI.updateBattleButtons();
        return nodes["#btn-restart"].props.disabled;
    };
    GAME.lastEnemyDef = foeOf("rat_normal");
    GAME.busy = false;
    let restore = withGlobalFn("canRestartBattle", () => true);
    try {
        GAME.battleActive = true;
        assert.strictEqual(restartDisabled(), true, "战斗中放开了重新挑战：旧 enemyTurn 定时器会打进新战场");
        GAME.battleActive = false;
        assert.strictEqual(restartDisabled(), false, "战败结算后该允许重新挑战");
    } finally { restore(); }
    restore = withGlobalFn("canRestartBattle", () => false);
    try {
        assert.strictEqual(restartDisabled(), true, "还没战败就放开了重新挑战：胜利后能刷同一场");
    } finally { restore(); }
    /* canRestartBattle 未落盘：没有战败结算的口，一律禁用 */
    withoutGlobalFn("canRestartBattle", () => {
        assert.strictEqual(restartDisabled(), true, "canRestartBattle 缺席时该按禁用处理");
    });
    GAME.lastEnemyDef = null;
    restore = withGlobalFn("canRestartBattle", () => true);
    try {
        assert.strictEqual(restartDisabled(), true, "没有上场敌人也放开了重新挑战");
    } finally {
        restore();
        GAME.lastEnemyDef = savedDef;
        GAME.busy = savedBusy;
        GAME.battleActive = false;
    }
});

/* ---------- 图鉴正文的剧透门槛 ---------- */
test("图鉴别剧透：没走到的章节只印「身世尚未探明」，推进后 lore 自动放出", () => {
    const loreCount = () => (listHtml().match(/📜 (?!身世：)/g) || []).length;
    const lockedCount = () => (listHtml().match(/身世：尚未探明/g) || []).length;

    GAME.deadUniques = [];
    /* 游标是真源、只在没赋过值时按名册反推一次：两段断言各清一次，测的才是这条反推 */
    GAME.chapterIndex = null;
    UI.renderEnemyList(false);
    assert.strictEqual(loreCount(), 6, "第 1 章只该放出子鼠章 6 条 lore，实际 " + loreCount());
    assert.strictEqual(lockedCount(), 71 - 6, "其余章节的身世必须按住");
    assert.match(listHtml(), /推进到第十二章后解锁/, "锁住时要说清什么时候能看到（章序用中文数字，与章节面板同一口径）");

    /* currentChapterIndex 是「第一位王还活着的章序」，杀掉前三章的王即第 4 章进行中 */
    GAME.deadUniques = ["rat_king", "ox_king", "rabbit_king"];
    GAME.chapterIndex = null;
    UI.renderEnemyList(false);
    assert.strictEqual(loreCount(), 24, "第 4 章开局，前四章（含正在走的万毒沼泽）的 lore 都该放出");
    assert.strictEqual(lockedCount(), 71 - 24);
});

/* ---------- 📚 收集率 100% 档的可达性：抽卡要偏向没见过的卡 ---------- */
test("战后三选一有「新卡倾斜」：只缺一张白卡时它被反复抽中", () => {
    const whites = GAME.cardsAll.filter((c) => c.rarity === "white" && c.id !== "liyue_bless");
    const missing = whites[0];
    GAME.unlockedCards = GAME.cardsAll.filter((c) => c.id !== missing.id);
    let hit = 0;
    const draws = 400;
    for (let i = 0; i < draws; i++) {
        if (UI.pickRewardCards(false).some((c) => c.id === missing.id)) hit++;
    }
    /* 均匀分布下约 14/400（白卡权重 40% × 3 格 ÷ 34 张）；倾斜生效后大半（≈260/400）都会命中 */
    assert.ok(hit >= draws * 0.2, "新卡倾斜没生效，100% 收集档又是空头支票：命中 " + hit + "/" + draws);
    assert.ok(hit <= draws * 0.9, "全给新卡就把重复卡堵死了，堆卡组的人没活路：命中 " + hit + "/" + draws);
});

/* ---------- 章节面板的结局账（本局 flags + 跨周目 meta 双轨） ---------- */
test("章节面板：宽恕账写满 12，结局解锁同时认「本局 flags」与「跨周目 meta」", () => {
    const chapters = () => (nodes["#chapters-list"] ? nodes["#chapters-list"].buf.join("") : "");
    globalThis.StoryState = globalThis.StoryState || {};
    const savedStoryState = globalThis.StoryState;
    const savedGameSave = globalThis.GameSave;
    globalThis.StoryState = { flags: { mercy_count: 7, ending_b: true } };
    globalThis.GameSave = { endingSeen: (k) => k === "ending_c" };
    try {
        UI.renderChapters();
        const html = chapters();
        assert.match(html, /本局已宽恕 7\/12/, "宽恕账的分母必须是 12（含龙王本人）");
        assert.match(html, /历代收集 2\/3/, "本局的 ending_b + meta 里的 ending_c 都要算进跨周目收集");
        assert.ok(html.includes("⚔️ 弑神结局：破碎王座"), "本局看过的结局该直接揭示");
        assert.ok(html.includes("💧 悲剧结局：龙脉之殇"), "只记在 meta 键里的结局，重开一局也该保留揭示状态");
        assert.ok(!/真·结局/.test(html), "没见过的真结局不能剧透名字");
        assert.match(html, /12 位生肖王（含辰龙龙王本人）一律宽恕/, "未解锁提示要写清门槛");
    } finally {
        globalThis.StoryState = savedStoryState;
        globalThis.GameSave = savedGameSave;
    }
});

/* ---------- 敌人叙述不写死数值（2026-09-29 结案返工：一次性扫描转常驻护栏） ----------
   lore/desc 是「身世与性格」，数值只活在 maxHp/atk/def/res 字段里。
   文案一旦印出绝对数值（300 血、护盾可达 45），下次改 maxHp 就没人回头改文案——
   图鉴当场变成假数据，而这类漂移 grep 数值字段永远查不出来。
   百分比口径（15% 生命汲取、造成攻击力 60% 伤害）不吃这条：那是倍率，跟基础值不冲突。 */
test("敌人 lore/desc 与技能名不许出现绝对血量或盾值（数值只住字段，不住文案）", () => {
    const NUM_STATS = /(?:\d+(?:[^\d%]{0,4}(?:血量|生命值?|HP|护盾|盾值)|[^\d]{0,3}血(?![^\d]{0,4}(?:上涨|流失|线|脉|气|战|族|气值))))|(?:(?:血量|生命值?|HP|护盾|盾值)[^\d%]{0,4}\d+)/i;
    const offenders = [];
    raw().enemies.forEach((e) => {
        const fields = [["lore", e.lore], ["desc", e.desc], ...(e.skills || []).map((s, i) => [`skills[${i}].name`, s.name])];
        fields.forEach(([key, text]) => {
            if (typeof text === "string" && NUM_STATS.test(text)) offenders.push(`${e.id}.${key}：${text}`);
        });
    });
    assert.deepStrictEqual(offenders, [], "这些敌人文案把数值写死进了叙述，改字段它就撒谎：\n" + offenders.join("\n"));
    /* 反例自证：护栏本身要抓得住真漂移，别让正则空转 */
    assert.ok(NUM_STATS.test("它们只有 300 血"), "正则漏了「数字在前」的写法");
    assert.ok(NUM_STATS.test("血量1200"), "正则漏了「关键词在前」的写法");
    assert.ok(NUM_STATS.test("护盾可达 45"), "正则漏了「盾」这一族");
    assert.ok(NUM_STATS.test("盾值 300"), "正则漏了「盾值」这一族");
    ["造成攻击力 60% 伤害", "15% 生命汲取的代价", "无技能，数量极多，容易逃跑。", "第 12 章的守门人", "3 回合后苏醒", "它们的血量上涨"]
        .forEach((ok) => assert.ok(!NUM_STATS.test(ok), "正则误伤了合法文案：" + ok));
});

/* ---------- 敌人的 hp 字段（2026-10-03 作者口径：不删，把数值改成正确的） ----------
   `data.js:117` 一律 `enemy.maxHp || enemy.hpMax || enemy.hp` ⇒ 运行时真源从来是 maxHp，hp 只是残留。
   但它躺在同一份 JSON 里、紧挨着 maxHp，谁都可能把它当成「这只怪的血」——11 位王与牛王子原先是
   maxHp 的 1.818 倍（一口早已改道的旧血池）。一次删 71 处在无 git 的项目里代价高于收益，所以两头收：
   数值已经逐只对齐，这条护栏钉住「两个字段不许再各说各话」。 */
test("敌人的 hp 只是 maxHp 的影子：两个字段不许各说各话", () => {
    const list = raw().enemies;
    /* 前置断言：两边都得是正整数。否则「undefined === undefined」也算相等，护栏会在脏数据上空转 */
    list.forEach((e) => assert.ok(Number.isInteger(e.hp) && Number.isInteger(e.maxHp) && e.maxHp > 0,
        `${e.id} 的 hp/maxHp 不是一对正整数（hp=${e.hp}, maxHp=${e.maxHp}）：这条护栏在它身上没有读数`));
    const driftOf = (arr) => arr.filter((e) => e.hp !== e.maxHp).map((e) => e.id);
    assert.deepStrictEqual(driftOf(list), [], "这些敌人的 hp 与 maxHp 不等，照 hp 读就是假数据：\n" + driftOf(list).join("\n"));
    /* 反例自证：判据本身要抓得住真漂移（把一只改成 1.818 倍那口旧写法就该被点名） */
    assert.deepStrictEqual(driftOf([{ id: "x", hp: 12000, maxHp: 6600 }]), ["x"], "漂移检测在空转");
});

/* ---------- 卡面费用口径：0 费要印成「免费」，不许一处 0🔵、三处留白 ---------- */
test("0 费卡的价码：costMark 一处定口径，卡池渲染真的印出「免费」", () => {
    const free = UI.costMark({ mpCost: 0 });
    assert.ok(/免费/.test(free) && /cost-free/.test(free), "0 费该印成一枚「免费」：" + free);
    assert.ok(!/🔵/.test(free), "0 费不该再印 0🔵：" + free);
    assert.ok(/8🔵/.test(UI.costMark({ mpCost: 8 })) && !/免费/.test(UI.costMark({ mpCost: 8 })), "有价码的卡照旧印数字");
    assert.ok(/免费/.test(UI.costMark({})), "费用缺省＝0＝免费，宁可给字也不留白");
    assert.ok(/免费/.test(UI.costMark(null)), "脏数据不许把整枚价码吞掉");

    /* 渲染级：卡池里 0 费与 8 费各一张，两张都必须有可读的价码（旧版 0 费那张什么都不印） */
    const zero = GAME.cardsAll.find((c) => Number(c.mpCost) === 0);
    const paid = GAME.cardsAll.find((c) => Number(c.mpCost) >= 8);
    GAME.unlockedCards = [zero, paid];
    htmlSink.length = 0;
    UI.renderCollection();
    const html = htmlSink.join("");
    assert.ok(/免费/.test(html), `${zero.id} 在卡池里仍是一片空白`);
    assert.ok(html.includes(paid.mpCost + "🔵"), `有价码的那张该印 ${paid.mpCost}🔵`);
    assert.strictEqual((html.match(/免费/g) || []).length, 1, "「免费」只该出现在 0 费那张上");
});

test("敌人技能徽记：「被动」只发给真被动，0 费会出手的招改印「免费」", () => {
    /* 一只 0 费主动（吱吱乱咬：mpCost 0、无 effect、照样按 chance 打人）+ 一只真被动（反击本能：带 effect）
       旧口径只看 mpCost，会把前者也标成「被动」——玩家读到「被动」就会少算一下挨打 */
    GAME.battleActive = true;
    GAME.enemies = [foeOf("rat_normal"), foeOf("ox_demon")];
    UI.openEnemyCodex();
    const html = listHtml();
    assert.ok(/吱吱乱咬[\s\S]{0,260}?>免费</.test(html), "0 费主动技没被改标：" + html.slice(0, 300));
    assert.ok(!/吱吱乱咬[\s\S]{0,260}?>被动</.test(html), "会打人的招不许顶着「被动」这枚字");
    assert.ok(/反击本能[\s\S]{0,260}?>被动</.test(html), "真被动（mpCost 0 且带 effect）仍该读作被动");

    /* 全图鉴对拍：两枚徽记的条数各自等于数据层算出来的数，一条不许多、一条不许少 */
    const cnt = (passive) => GAME.data.enemies.reduce((t, e) => t + (e.skills || [])
        .filter((s) => !Number(s.mpCost || 0) && (passive ? !!s.effect : !s.effect)).length, 0);
    const nPassive = cnt(true), nFree = cnt(false);
    assert.ok(nPassive > 0 && nFree > 0, "数据层这两类技能都存在，这条对拍才有意义");
    GAME.battleActive = false;
    GAME.enemies = [];
    UI.renderEnemyList();
    const all = listHtml();
    assert.strictEqual(all.split(">被动<").length - 1, nPassive, `「被动」该有 ${nPassive} 枚（真被动条数）`);
    assert.strictEqual(all.split(">免费<").length - 1, nFree, `「免费」该有 ${nFree} 枚（0 费主动条数）`);
});

/* ---------- 🐾 图鉴「界兽」分类 ---------- */
function beastCard(k) {
    const h = beastHtml();
    const at = h.indexOf('data-beast="' + k + '"');
    assert.ok(at >= 0, `${k} 没有条目：界兽分类漏了这一枚脸`);
    const next = h.indexOf('data-beast="', at + 1);
    const card = h.slice(at, next < 0 ? h.length : next);
    assert.strictEqual(h.split('data-beast="' + k + '"').length - 1, 1, `${k} 的条目出现了不止一条：物种表上它只有一枚脸`);
    return card;
}
/* 测试自己从 beastOf 现读一份户口表：UI 那行「出没」必须逐字对得上，两处不许各说各话 */
function realmsByKey() {
    const M = globalThis.GameMapData;
    const C = globalThis.GameConst;
    const byKey = {};
    Object.keys(M.BEAST_KINDS).forEach((k) => { byKey[k] = []; });
    C.CHAPTER_ORDER.forEach((zid) => {
        M.beastOf(zid).forEach((b) => { if (byKey[b.key]) byKey[b.key].push(zid); });
    });
    return byKey;
}
/* 「见过才露」2026-10-20 换尺：不再按章号，读的是这一局的两本界级册子（都在 GAME.mapState[zid] 上）——
   laidBeasts＝这一次这一界真落过地的脸（撒点时写，分母），metBeasts＝挨到它、它开口答了一句的那几张（收据）。
   下面的 seed 就是往这两本册子里记账：名单一律现推自 beastOf(zid)（含枭追加与让位规则），不手抄。 */
function keysOfBook(zid) {
    return (globalThis.GameMapData.beastOf(zid) || []).map((b) => b.key);
}
/* plan ＝ { zid: "all" | "none" | { laid?: [...], met?: "all"|"none"|[...] } }；传 null 表示十二界全落全见。
   缺省 laid＝本界 beastOf 现读的脸、met＝laid（见全）；「走过却没挨到」「只挨到一半」这些档都要显式传。
   ⚠️ met 给数组时原样写入（可含 laid 之外的键）：那是故意的脏账用例，seed 不替渲染侧夹账 */
function seedBooks(plan) {
    const C = globalThis.GameConst;
    const ms = {};
    const build = (zid, spec) => {
        const laid = keysOfBook(zid);
        const one = { laidBeasts: laid.slice(), metBeasts: laid.slice() };
        const s = typeof spec === "string" ? { met: spec } : (spec || {});
        if (Array.isArray(s.laid)) one.laidBeasts = s.laid.slice();
        if (s.met === "none") one.metBeasts = [];
        else if (s.met === "all") one.metBeasts = one.laidBeasts.slice();
        else if (Array.isArray(s.met)) one.metBeasts = s.met.slice();
        return one;
    };
    if (!plan) (C.CHAPTER_ORDER || []).forEach((zid) => { ms[zid] = build(zid, "all"); });
    else Object.keys(plan).forEach((zid) => { ms[zid] = build(zid, plan[zid]); });
    GAME.mapState = ms;
    return ms;
}
/* 这一局真收据里「见着」的物种键并集：与 ui.js 的 metFacesThisRun 同源现推（读原始 metBeasts），
   按物种那一副的期望名单一律从这里长出来，不许手抄、也不许再按章号反推 */
function metUnionFromBooks() {
    const out = [];
    Object.keys(GAME.mapState || {}).forEach((zid) => {
        const book = (GAME.mapState[zid] || {}).metBeasts;
        (Array.isArray(book) ? book : []).forEach((k) => { if (out.indexOf(k) === -1) out.push(k); });
    });
    return out;
}

test("🐾 图鉴有界兽分类：物种逐一点名、出没界与户口表一致、一行战斗数值都不印", () => {
    const M = globalThis.GameMapData;
    assert.ok(M && typeof M.beastOf === "function", "harness 没挂上 mapdata：界兽分类这条根本没被测到");
    const C = globalThis.GameConst;
    const KEYS = Object.keys(M.BEAST_KINDS);
    assert.ok(KEYS.length >= 18, `物种表只剩 ${KEYS.length} 枚：点名没有落脚处`);
    seedBooks(null);                               /* 每一界都落过地、每一张都挨到过：全解锁靠真收据，章号那把尺已经换掉了 */
    UI.renderEnemyList(false);
    UI.setCodexBook("beasts");
    const byKey = realmsByKey();
    assert.strictEqual(beastCards(), KEYS.length, `界兽分类渲染了 ${beastCards()} 条，物种表有 ${KEYS.length} 枚`);
    KEYS.forEach((k) => {
        const b = M.BEAST_KINDS[k];
        const card = beastCard(k);
        assert.ok(card.includes(b.emoji), `${k} 的条目没印脸`);
        assert.ok(card.includes(">" + b.label + "<"), `${k} 的条目没印名字`);
        const want = byKey[k].map((zid) => C.CHAPTER_META[zid].name).join(" · ");
        assert.ok(card.includes("出没：" + want),
            `${b.label} 的出没行不是现读那张户口表（该是「${want || "空"}」）：图鉴在另写一份答案`);
        assert.ok(card.includes(String(b.lore).slice(0, 12)), `${b.label} 的身世没进条目`);
        if (!b.guide) assert.ok(!card.includes("引路"), `${b.label} 不认障带，条目却挂了引路牌：那是假指路`);
    });
    /* 零玩法账：界兽不打仗，印 HP/暴击那一行就是把它写成怪，玩家会守着一个不动手的草丛。
       ⚠️ 2026-10-20 起「不掉东西、不进账」那句旧话已不实：✊ 猜拳的碎晶与界级收据这两样真进账，
       头部那句换成实话，这里跟着逐字钉新串（文案再漂移就红，别再拿旧话当准） */
    assert.doesNotMatch(beastHtml(), /HP|MP|暴击|闪避|经验|攻击|防御/, "界兽档印了战斗数值");
    assert.ok(beastHtml().includes("它们不开战、不占野怪名额，也没有战斗数值；能拿走的是 ✊ 猜拳赢来的碎晶，和下方「这一界见过哪几张脸」的记录。"),
        "界兽档没说实话：头部那句还该逐字挂着「碎晶＋见过记录」这两样真拿得走的东西");
    /* 水栖那一张牌：它既不「蹲着不动」（它在水游），也不「会让开」（玩家踩不到水，那一步无从让）。
       两句话都是按 flee 现推的，所以这一族必须走自己那一档，否则 badge 说的与画面上的动法不同。 */
    const swim = KEYS.filter((k) => M.BEAST_KINDS[k].aquatic);
    assert.ok(swim.length >= 1, "物种表里没有水栖那一枚：下面这一圈根本没有对象");
    swim.forEach((k) => {
        const card = beastCard(k);
        assert.ok(card.includes("在水里游"), `${M.BEAST_KINDS[k].label} 是水栖，牌上却没写它怎么动：玩家会以为那是张贴图`);
        assert.ok(!card.includes("蹲着不动") && !card.includes("会让开"),
            `${M.BEAST_KINDS[k].label} 的牌还按陆兽那一档写：它既不在草上蹲着，也没法给一个下不了水的玩家让路`);
    });
    /* 对照组：陆上那只不让开的仍须是「蹲着不动」，否则上面那圈是放水放出来的绿 */
    KEYS.filter((k) => !M.BEAST_KINDS[k].aquatic && M.BEAST_KINDS[k].flee !== true).forEach((k) => {
        assert.ok(beastCard(k).includes("蹲着不动"), `${M.BEAST_KINDS[k].label} 蹲在草上不动，牌却改了口：水栖那一档串到陆兽身上来了`);
    });
    /* 水边那一族：2026-10-05 只有 🦀（会躲），2026-10-06 添了 🐢（不躲），牌面因此是**两维**的——
       「挨着水的那一格」由这一族自己说，「躲不躲人」那一档仍归 flee。实测那一圈能窄到零格
       （酉鸡八片里七片如此），所以会躲的那只必须带上「让开也只在这一圈」；不躲的那只反过来，
       若牌上挂着「让开也只……」，玩家就会照一条并不存在的走位线去堵它。 */
    const shore = KEYS.filter((k) => M.BEAST_KINDS[k].shore);
    assert.ok(shore.length >= 1, "物种表里没有水边那一枚：下面这一圈没有对象");
    shore.forEach((k) => {
        const b = M.BEAST_KINDS[k];
        const card = beastCard(k);
        assert.ok(/站在水边 · /.test(card),
            `${b.label} 是水边那一族，牌上没写它挑的那一格：玩家会绕着一张假告示找水`);
        assert.ok(!card.includes("在水里游"), `${b.label} 的牌串了水栖那一档：它明明站在草上`);
        if (b.flee) {
            assert.ok(card.includes("会让开"), `${b.label} 站在草上、flee=true，牌上却不认这一手`);
            assert.ok(card.includes("让开也只在这一圈"),
                `${b.label} 的让开只在那同一圈里，牌上没写：玩家会照着一条并不存在的走位线去堵它`);
            assert.ok(!card.includes("蹲着不动"), `${b.label} 会让开，牌上却写着蹲着不动`);
        } else {
            assert.ok(card.includes("蹲着不动"), `${b.label} 不躲人，movement 那一档却没归到蹲着的那一支`);
            assert.ok(card.includes("人来也不躲"), `${b.label} 是水边那一只不躲人的，牌上没把这一句说出口`);
            assert.ok(!card.includes("会让开") && !card.includes("让开也只"),
                `${b.label} flee=false，牌上却挂着让开那一档：那一步它压根不做`);
        }
    });
    /* 两种脾气都得有活体，否则上面那两条分支里有一条从没跑到过 */
    assert.ok(shore.some((k) => M.BEAST_KINDS[k].flee) && shore.some((k) => !M.BEAST_KINDS[k].flee),
        `水边那一族只剩一种脾气（${shore.join("/")}）：牌面那两分支成了没测到的死字`);
    KEYS.filter((k) => !M.BEAST_KINDS[k].shore).forEach((k) => assert.ok(!beastCard(k).includes("站在水边"),
        `${M.BEAST_KINDS[k].label} 不挑水边那一格，牌上却挂着它：玩家会绕着一张假告示找水`));
    /* 图鉴顶部那一行总账要认得到这一族，并且把它与 🐟 的分工说清（不挑水片大小） */
    assert.ok(/挨着水的那一格[\s\S]{0,120}两三格的水洼也认/.test(beastHtml()),
        "界兽档顶部那行没写水边那一族与 🐟 的分工：两张水面的脸在玩家眼里就成了同一句话");
    /* 那行里的**名单**必须是现算的，不是手抄的： species 表添一枚水脸而总账仍只念旧的那两三枚，
       玩家就会以为图上多出来的那只是 bug。所以逐枚点名（按脸）＋ 反护栏（陆上的名字不许混进来）。 */
    const at = beastHtml().indexOf("没有阶位");
    assert.ok(at >= 0, "界兽档顶部那行总账不见了：下面这一圈没有落脚处");
    const head = beastHtml().slice(at, beastHtml().indexOf("</div>", at));
    const name = (k) => M.BEAST_KINDS[k].emoji + " " + M.BEAST_KINDS[k].label;
    ["aquatic", "shore"].forEach((flag) => {
        const fam = KEYS.filter((k) => M.BEAST_KINDS[k][flag]);
        assert.ok(fam.length >= 1, `物种表里没有 ${flag} 那一族：总账点名的这一圈没有对象`);
        fam.forEach((k) => assert.ok(head.includes(M.BEAST_KINDS[k].emoji),
            `${name(k)} 是 ${flag} 那一族，总账那行却没点名它：名单是手抄的，加一枚脸就漏一枚`));
    });
    KEYS.filter((k) => !M.BEAST_KINDS[k].aquatic && !M.BEAST_KINDS[k].shore).forEach((k) => {
        assert.ok(!head.includes(M.BEAST_KINDS[k].label),
            `${M.BEAST_KINDS[k].label} 既不站水里也不挑水边那一格，总账那行却挂着它：玩家会去水线上找一只不认水的兽`);
    });
    /* 引路那三只各说自己那一档的门；别人家的一格都不许提 */
    ["duck", "badger", "fox"].forEach((k) => {
        const own = M.BARRIER_PROSE[M.BEAST_KINDS[k].band].gap;
        assert.ok(beastCard(k).includes("认得" + own), `${M.BEAST_KINDS[k].label} 的引路牌没写自己那一档的「${own}」`);
        Object.keys(M.BARRIER_PROSE).forEach((t) => {
            const g = M.BARRIER_PROSE[t].gap;
            if (t === M.BEAST_KINDS[k].band) return;
            assert.ok(!beastCard(k).includes("认得" + g), `${M.BEAST_KINDS[k].label} 说出了 ${t} 带的「${g}」`);
        });
    });
});

/* 「见过才露」2026-10-06 从「只遮身世那一行」升成整张牌都不印：脸、名字和「出没：某界」这三样
   本身就是剧透，遮一行等于把它们全摊在屏上。2026-10-20 换尺：从「走过它出没的第一界」（章号）改成
   「这一局挨到它、它开口答了一句」（GAME.mapState[zid].metBeasts 收据）——走过一界却一步没挨到，
   这一界的牌一张都不该亮。藏起来的那一批必须留下一行数并指回 🐞——没有这一行，玩家看到的是
   「图鉴少了十张」，只会以为它坏了。 */
test("🐾 见过才露：只认 metBeasts 那本收据，走过没挨到的牌一张不印，🐞 一勾就全摊", () => {
    const M = globalThis.GameMapData;
    const KEYS = Object.keys(M.BEAST_KINDS);
    /* 该露的名单从自己 seed 的收据册子现推（与渲染侧 metFacesThisRun 同一个读点），不在测试里另立一把尺 */
    const want = () => KEYS.filter((k) => metUnionFromBooks().indexOf(k) !== -1);
    const shown = () => { const h = beastHtml(); return KEYS.filter((k) => h.includes('data-beast="' + k + '"')); };
    const hint = () => (beastHtml().match(/还有 (\d+) 张脸没见过[\s\S]*/) || [""])[0];
    /* 头部那行家族总账：它按物种表现推名单，所以「见过才露」必须一路管到文案层——
       牌藏住了、头部把「🐠 潭鲈 · 🐡 滩鲀 · 🐢 渚龟」念出来，等于遮了个寂寞（2026-10-06 真机眼验抓到）。 */
    const head = () => {
        const h = beastHtml();
        const at = h.indexOf("没有阶位");
        return at < 0 ? "" : h.slice(at, h.indexOf("</div>", at));
    };
    const bookCount = () => {
        const h = bookHtml();
        const at = h.indexOf('data-book="beasts"');
        return Number((h.slice(at, h.indexOf("</button>", at)).match(/>(\d+)<\/span>/) || [])[1]);
    };
    const prevCheat = globalThis.GameCheat;
    globalThis.GameCheat = { isEnabled: () => false };
    try {
        seedBooks({ rat: { met: "all" } });       /* 第 1 界走过、这一界的脸全挨到过：收据齐了才亮牌 */
        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");
        const w = want();
        assert.ok(w.length >= 1, `第 1 界收据现推一枚都该露：这一条没有对象（物种表 ${KEYS.length} 枚全在后面的界）`);
        assert.ok(w.length < KEYS.length, `只记了第 1 界的收据就把 ${KEYS.length} 枚全摊开：那「藏」这一手是空话`);
        assert.deepStrictEqual(shown(), w, "摊出来的名单与收据册子现推的差一截：遮的尺与收据的尺不是同一把");
        assert.strictEqual(beastCards(), w.length, "界兽卡面数与见过的只数不符：整张藏没做到，只藏了半张");
        /* 藏起来的那一行：数对得上、不点名、且指得回 🐞，还要指得上 🗺 那本界级收据 */
        assert.ok(hint().includes(String(KEYS.length - w.length)),
            `末尾那一行没写还有 ${KEYS.length - w.length} 张：玩家只看见名册凭空短了一截`);
        KEYS.filter((k) => w.indexOf(k) === -1).forEach((k) => assert.ok(!hint().includes(M.BEAST_KINDS[k].label),
            `那一行把 ${M.BEAST_KINDS[k].label} 的名字念出来了：藏牌的意义就是别说出它叫什么`));
        assert.ok(/调试选项/.test(hint()) && /开启作弊/.test(hint()),
            "藏起来的那一行没指回 🐞：这条路玩家得自己猜，等于没做");
        assert.ok(/按界/.test(hint()), "末尾那一行没了指路到 🗺 按界那一面：玩家看不见每一界还差几张的那本账");
        assert.ok(!/尚未探明/.test(beastHtml()), "摊开的牌里还有「尚未探明」那一行：整张藏之后它就是死字");
        /* 头部总账：没见过的水脸一枚都不许点名，一族全没见过时也不许漏出 undefined */
        assert.ok(head().length > 20, "头部那行总账不见了：下面这一圈没有落脚处");
        KEYS.filter((k) => w.indexOf(k) === -1 && (M.BEAST_KINDS[k].aquatic || M.BEAST_KINDS[k].shore))
            .forEach((k) => assert.ok(!head().includes(M.BEAST_KINDS[k].emoji) && !head().includes(M.BEAST_KINDS[k].label),
                `${M.BEAST_KINDS[k].label} 还没见过，头部那行总账却把它点了名：牌藏住了、文案把它念了出来`));
        assert.ok(!/undefined/.test(head()), "头部那行渲染出 undefined：一族里一张都没见过时那句回退没接上");
        /* 分类条那枚仍数全册（8 张牌 + 还有 10 张 = 18，两处对得平） */
        assert.strictEqual(bookCount(), KEYS.length, "分类条那枚的数字跟着藏牌缩了：它数的是名册，不是这一屏");
        assert.strictEqual(shown().length + (KEYS.length - w.length), bookCount(), "见过的加上藏着的对不上分类条：两处有一处在撒谎");

        /* 这一局把每一界的脸都挨到了：一张都不该再藏着 */
        seedBooks(null);
        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");
        assert.strictEqual(shown().length, KEYS.length, "收据记满每一界还有牌没露：藏牌的尺漏了脸");
        assert.strictEqual(hint(), "", "全露之后那行「还有 N 张」还挂在末尾：数已经归零");

        /* 🐞 开着：收据册子里只记了第 1 界也全摊，连身世一起放（这一档是给看图的人的，不是给进度条的） */
        seedBooks({ rat: { met: "all" } });
        globalThis.GameCheat = { isEnabled: () => true };
        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");
        assert.strictEqual(shown().length, KEYS.length, "🐞 开着却还藏牌：那一句「调试就全显」成了假话");
        assert.strictEqual(hint(), "", "🐞 全显了末尾却还挂着「还有 N 张没见过」");
        KEYS.forEach((k) => assert.ok(beastCard(k).includes(String(M.BEAST_KINDS[k].lore).slice(0, 12)),
            `${M.BEAST_KINDS[k].label} 在 🐞 全显下还没摊出身世：全显只放了牌、扣了字`));
        /* 🐞 下头部那句要跟着全点名：它跟牌必须是同一把尺，否则「全显」放了牌、却把那行总账扣在半截 */
        KEYS.filter((k) => M.BEAST_KINDS[k].aquatic || M.BEAST_KINDS[k].shore).forEach((k) =>
            assert.ok(head().includes(M.BEAST_KINDS[k].emoji),
                `${M.BEAST_KINDS[k].label} 在 🐞 全显下仍没被头部点名：那句总账与牌不是同一把尺`));
    } finally {
        globalThis.GameCheat = prevCheat;
        GAME.mapState = {};
    }
});

/* ---------- 🗺 按界视图（2026-10-07；2026-10-20 换尺）：一屏从「一排脸」换成「一行一界」 ----------
   两副排法共用同一把「见过」的尺（这一局的 metBeasts 收据），所以这一条真正钉的是：换排法不许顺手换掉遮法
   ——按物种藏住的那几张脸，换成按界也不许从某一行的行嘴里漏出来。 */
test("🗺 按界视图：一行一界、整界遮、没走到的界不报名，两副排法点出来的脸一模一样", () => {
    const M = globalThis.GameMapData, C = globalThis.GameConst;
    const KEYS = Object.keys(M.BEAST_KINDS);
    const byKey = realmsByKey();
    const prevCheat = globalThis.GameCheat;
    const bar = () => { const h = beastHtml(); const at = h.indexOf('id="codex-beast-view"'); return at < 0 ? "" : h.slice(at, h.indexOf("</div>", at)); };
    const viewOf = (v) => new RegExp('data-view="' + v + '" class="btn btn-sm btn-primary"').test(bar());
    const rows = () => (beastHtml().match(/data-realm="/g) || []).length;
    const rowOf = (zid) => {
        const h = beastHtml();
        const at = h.indexOf('data-realm="' + zid + '"');
        if (at < 0) return null;
        let stop = h.indexOf('data-realm="', at + 13);
        if (stop < 0) {
            const bt = h.indexOf("border-top", at);
            stop = bt < 0 ? h.length : bt;
        }
        return h.slice(at, stop);
    };
    const named = () => {
        const h = beastHtml();
        return KEYS.filter((k) => h.includes('data-beast="' + k + '"')).sort();
    };
    /* 一行里点到的脸：脸与名字两个都算——「🐠 潭鲈」漏一个字就是漏一整张牌 */
    const inRow = (zid) => {
        const r = rowOf(zid) || "";
        return KEYS.filter((k) => r.includes(M.BEAST_KINDS[k].label) || r.includes(M.BEAST_KINDS[k].emoji)).sort();
    };
    globalThis.GameCheat = { isEnabled: () => false };
    try {
        const order = C.CHAPTER_ORDER;
        /* 「走过」的尺 2026-10-20 换成真收据：前 3 界落过地且张张挨到（见全），其余界一本账都没——
           与渲染侧同源（laidBeasts／metBeasts），不再按章号，也不在测试里另立一把 */
        const met = order.slice(0, 3);
        const plan = {};
        met.forEach((zid) => { plan[zid] = { met: "all" }; });
        seedBooks(plan);
        assert.ok(met.length >= 1 && met.length < order.length,
            `seed 走过 ${met.length}/${order.length} 界：既没有走过的行、也没有没走到的行，下面两半都没有对象`);

        /* ① 开关真的在屏上（新 UI 只钉源码正则＝全绿却看不见） */
        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");
        assert.ok(bar().length > 20, "两副排法那个开关没渲染出来：这一档仍然只有一排牌");
        assert.ok(/📇 按物种/.test(bar()) && /🗺 按界/.test(bar()), "开关上少了那一副排法：切过去的人找不到回来的路");
        assert.ok(viewOf("kind") && !viewOf("realm"), "默认不是按物种：这一屏的样子与改之前对不上（新排法该是加出来，不是换上去）");
        assert.ok(named().length > 0 && rows() === 0, "按物种那一副里已经混进了按界的行");
        /* 先在按物种那一副里把「这一屏真点名的脸」抓下来，切过去之后再与按界那副的并集对撞：
           两副排法各自渲染各自的名次，这才量的是同一把尺，而不是测试里另算的第三把 */
        const kindNamed = named();

        /* ② 切到按界：一行一界，全 12 界都在，脸一张不印 */
        UI.setCodexView("realm");
        assert.ok(viewOf("realm") && !viewOf("kind"), "切了视图而开关没跟着亮：玩家不知道自己在哪一副里");
        assert.strictEqual(rows(), order.length, `按界那一副有 ${rows()} 行，章序 ${order.length} 界：一行一界这条断了`);
        assert.strictEqual(named().length, 0, "按界那一副里还在印界兽卡面：两副排法叠成一屏，谁都读不出哪一副");
        met.forEach((zid) => assert.ok(/走过/.test(rowOf(zid) || ""), `${zid} 已经走过，那一行却标着没走到`));
        order.filter((z) => met.indexOf(z) === -1).forEach((zid) => {
            const r = rowOf(zid);
            assert.ok(r && /还没走到/.test(r), `${zid} 没走过，那一行却没标「还没走到」`);
            assert.deepStrictEqual(inRow(zid), [], `${zid} 还没走到，那一行却点出了脸（${inRow(zid).join("/")}）：整界遮漏在行里`);
            assert.ok(/谁住在哪一界现在不必知道/.test(r), `${zid} 藏了脸却没说一句为什么：玩家只会以为这一界没有兽`);
        });
        /* 走过的界把脸逐张点名，而且只点自己那一界的户口 */
        met.forEach((zid) => {
            const want = KEYS.filter((k) => (byKey[k] || []).indexOf(zid) !== -1).sort();
            assert.deepStrictEqual(inRow(zid), want,
                `${zid} 那一行点名的脸与户口表差一截（行内 ${inRow(zid).join("/") || "无"}，应点 ${want.join("/")}）：按界的账没跟名册走`);
        });
        /* ③ 两副排法点名的脸一模一样——这才是「同一把尺」的真身 */
        const realmNamed = [];
        order.forEach((zid) => inRow(zid).forEach((k) => { if (realmNamed.indexOf(k) === -1) realmNamed.push(k); }));
        assert.deepStrictEqual(realmNamed.slice().sort(), kindNamed,
            "两副排法露出来的脸不是同一批：按界那一副成了第二条剧透的口子（对撞的是两副各自真渲染出来的名次）");

        /* ④ 末尾那一行数得对，而且指得回 🐞 */
        const bh = beastHtml();
        const tailAt = bh.indexOf("border-top");
        assert.ok(tailAt >= 0, "末尾那一行整行不见了：藏起来的界没处知道还剩几个");
        const tail = bh.slice(tailAt);
        assert.ok(tail.includes(String(order.length - met.length)), `末尾没写还有 ${order.length - met.length} 个界没走到：玩家只见行数短了一截`);
        assert.ok(tail.includes(String(met.length)) && tail.includes(String(KEYS.length)),
            "末尾那句没报走过的行数或名册总枚数：两副排法对不上账时玩家没处核对");
        assert.ok(/调试选项/.test(tail) && /开启作弊/.test(tail), "按界那一副没留 🐞 那条路：藏起来的东西找不回来");

        /* ⑤ 🐞 一勾：12 行全摊（badge 换成「调试档全摊」那一档），脸全点名，末尾那行数归零 */
        globalThis.GameCheat = { isEnabled: () => true };
        UI.setCodexView("realm");
        order.forEach((zid) => {
            const r = rowOf(zid) || "";
            assert.ok(/调试档全摊/.test(r), `🐞 开着，${zid} 那一行仍按着脸：调试档没管到按界这一副（badge 该换成全摊那一档）`);
            assert.ok(!/还没走到/.test(r), `🐞 开着，${zid} 那一行却还标着「还没走到」`);
        });
        const allRows = [];
        order.forEach((zid) => inRow(zid).forEach((k) => { if (allRows.indexOf(k) === -1) allRows.push(k); }));
        assert.deepStrictEqual(allRows.sort(), KEYS.filter((k) => (byKey[k] || []).length).sort(),
            "🐞 全展开后按界各行点名的并集与名册不符：有一枚脸在任何一行都不存在（或一行多点了别界的脸）");
        assert.ok(!/border-top/.test(beastHtml()), "🐞 全展开了末尾还挂着「还有 N 个界没走到」");

        /* ⑥ 上面那栏下拉在两副排法里都管得住：筛「羊」筛的是那一界那一行 */
        globalThis.GameCheat = { isEnabled: () => false };
        const sheep = order.filter((z) => {
            const m = C.CHAPTER_META[z] || {};
            return (String(m.zh || "") + String(m.name || "") + z).includes("羊");
        });
        assert.ok(sheep.length >= 1 && sheep.length < order.length, `筛「羊」在章序里对到 ${sheep.length} 界：这一条没有对照组`);
        globalThis.jQuery("#enemy-filter").val("羊");
        UI.renderEnemyList(false);
        assert.strictEqual(rows(), sheep.length, `筛「羊」在按界那一副里给出 ${rows()} 行，户口是 ${sheep.join("/")}：那一栏换了副排法就失灵`);
        /* 切回按物种：这一屏回到改之前的样子，一行一界的东西一个字都不留（先清筛，seed 里「羊」那一界没记过收据） */
        globalThis.jQuery("#enemy-filter").val("");
        UI.setCodexView("kind");
        UI.renderEnemyList(false);
        assert.strictEqual(rows(), 0, "切回按物种却还留着按界的行：两副排法互相渗透");
        assert.ok(named().length >= 1, "切回按物种却一张牌都不印：这一副排法被另一副挤掉了");
        assert.ok(viewOf("kind"), "切回按物种，开关却没跟着亮回默认那一副");
    } finally {
        globalThis.GameCheat = prevCheat;
        GAME.mapState = {};
        UI.setCodexView("kind");
        UI.setCodexBook("enemies");
    }
});

/* ---------- 🐾 换尺的正身（2026-10-20）：走过≠见着，收据只认「挨到它、它开口」 ---------- */
test("🐾 走过一界却一张没挨到：那一界的牌一张都不亮，按界那行只报落过地几张、还差几张，不点任何一张脸的名", () => {
    const M = globalThis.GameMapData, C = globalThis.GameConst;
    const KEYS = Object.keys(M.BEAST_KINDS);
    const order = C.CHAPTER_ORDER;
    const rowOf = (zid) => {
        const h = beastHtml();
        const at = h.indexOf('data-realm="' + zid + '"');
        if (at < 0) return null;
        let stop = h.indexOf('data-realm="', at + 13);
        if (stop < 0) {
            const bt = h.indexOf("border-top", at);
            stop = bt < 0 ? h.length : bt;
        }
        return h.slice(at, stop);
    };
    const inRow = (zid) => {
        const r = rowOf(zid) || "";
        return KEYS.filter((k) => r.includes(M.BEAST_KINDS[k].label) || r.includes(M.BEAST_KINDS[k].emoji)).sort();
    };
    const prevCheat = globalThis.GameCheat;
    globalThis.GameCheat = { isEnabled: () => false };
    try {
        /* 挑暗界那一档的界（户口里带 🦉）：走过却没挨到时，「暗处那一格归谁」也必须换成不点名的那句 */
        const zid = order.filter((z) => keysOfBook(z).indexOf("owl") !== -1)[0];
        assert.ok(zid, `章序里没有一界落枭（${order.join("/")}）：「枭没见着就不归它」那一支没有对象`);
        const laid = keysOfBook(zid);
        seedBooks({ [zid]: { met: "none" } });        /* 落过地、一张都没挨到：分母记了，收据本子是空的 */
        assert.ok(metUnionFromBooks().length === 0 && laid.length >= 2,
            `seed 完 ${zid} 的收据并集还剩 ${metUnionFromBooks().length} 张：这一条测的就不是「一张没挨到」`);

        /* ① 按物种那一副：走过这界了，牌却一张都不该亮（旧章号尺在这里会整屏摊开——换尺换的就是这个） */
        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");
        assert.strictEqual(beastCards(), 0, `走过 ${zid} 却一张没挨到，按物种那一副还摊着 ${beastCards()} 张牌：遮的尺还按章号走`);
        KEYS.forEach((k) => assert.ok(!beastHtml().includes('data-beast="' + k + '"'), `${M.BEAST_KINDS[k].label} 没挨到过却亮了牌`));
        const hint = (beastHtml().match(/还有 (\d+) 张脸没见过[\s\S]*/) || [""])[0];
        assert.ok(hint.includes(String(KEYS.length)), `末尾那行没写还有 ${KEYS.length} 张：玩家只见名册整个空了`);
        KEYS.forEach((k) => assert.ok(!hint.includes(M.BEAST_KINDS[k].label), "末尾那行把藏着的脸点了名"));
        assert.ok(/挨到它开口答你一句话/.test(hint), "末尾那行没交代新尺「见着」的定义：玩家不知道该去干什么");

        /* ② 按界那一副：badge 报分母与收据两个数，脸一行都不点 */
        UI.setCodexView("realm");
        const r = rowOf(zid) || "";
        assert.ok(r.includes(`走过 · 落过地 ${laid.length} 张，见着 0 张`),
            `${zid} 那行的 badge 没按 seed 的账报数（应含「走过 · 落过地 ${laid.length} 张，见着 0 张」）：${r.slice(0, 200)}`);
        assert.ok(r.includes(`还差 ${laid.length} 张`), `${zid} 那行没报「还差 ${laid.length} 张」：走过没挨到的界缺了那句答案`);
        assert.ok(/这一界的脸都还没挨到/.test(r), `${zid} 那行走过却没挨到，没给「都还没挨到」那一句：玩家会以为这一界没有兽`);
        assert.ok(/名字先按住/.test(r), `${zid} 那行报了差几张却没说名字先按住：与藏牌的口径对不上`);
        assert.deepStrictEqual(inRow(zid), [], `${zid} 一张都没挨到，那一行却点出了脸（${inRow(zid).join("/")}）：遮法漏在行嘴里`);
        assert.ok(!/在水里游|站在水边|蹲在草上/.test(r),
            `${zid} 一张都没挨到，没见着的脸却带着脾气小字：那一枚小字本身就是点名`);
        /* ③ 🦉 那一格：枭没见着就不归它，暗度照报、名字按住 */
        assert.ok(/暗处那一格归谁还没见着/.test(r), `${zid} 是暗界而枭没见着，那一行却没给不点名的「归谁还没见着」`);
        assert.ok(r.includes(`每盏灯摊 ${M.darkPerLamp(zid)} 格的黑`), `${zid} 没挨到枭也该现读本界的暗度`);
        assert.ok(!/暗处那一格(?:归|住着) 🦉/.test(r) && !r.includes("夜枭"), `${zid} 枭没见着，那一行却把暗处那格点名分给了它`);
        /* ④ 其余界一本账都没：仍是「还没走到」，末尾那行按界数报得对 */
        order.filter((z) => z !== zid).forEach((z) => assert.ok(/还没走到/.test(rowOf(z) || ""), `${z} 没 seed 过账，那一行却不标「还没走到」`));
        const bh = beastHtml();
        const tail = bh.slice(bh.indexOf("border-top"));
        assert.ok(tail.includes(String(order.length - 1)), `末尾没写还有 ${order.length - 1} 个界没走到：界级的账对不上数`);
        assert.ok(/调试选项/.test(tail) && /开启作弊/.test(tail), "末尾那行没指回 🐞");
    } finally {
        globalThis.GameCheat = prevCheat;
        GAME.mapState = {};
        UI.setCodexView("kind");
        UI.setCodexBook("enemies");
    }
});

test("🐾 两副排法同一把尺（半截收据）：按物种摊开的脸集合＝按界各行点名脸的并集，一个不多一个不少", () => {
    const M = globalThis.GameMapData, C = globalThis.GameConst;
    const KEYS = Object.keys(M.BEAST_KINDS);
    const order = C.CHAPTER_ORDER;
    const rowOf = (zid) => {
        const h = beastHtml();
        const at = h.indexOf('data-realm="' + zid + '"');
        if (at < 0) return null;
        let stop = h.indexOf('data-realm="', at + 13);
        if (stop < 0) {
            const bt = h.indexOf("border-top", at);
            stop = bt < 0 ? h.length : bt;
        }
        return h.slice(at, stop);
    };
    const inRow = (zid) => {
        const r = rowOf(zid) || "";
        return KEYS.filter((k) => r.includes(M.BEAST_KINDS[k].label) || r.includes(M.BEAST_KINDS[k].emoji)).sort();
    };
    const prevCheat = globalThis.GameCheat;
    globalThis.GameCheat = { isEnabled: () => false };
    try {
        /* 三界三档：见全了 / 只挨到半截 / 一张没挨到——两副排法必须在这三档上都读同一本册子 */
        const a = order[0], b = order[1], c = order[2];
        const bKeys = keysOfBook(b);
        const half = bKeys.slice(0, bKeys.length - 1);
        assert.ok(half.length >= 1, `${b} 的户口只有 ${bKeys.length} 张：切不出「半截收据」这一档`);
        seedBooks({ [a]: { met: "all" }, [b]: { met: half }, [c]: { met: "none" } });
        const want = KEYS.filter((k) => metUnionFromBooks().indexOf(k) !== -1).sort();
        assert.ok(want.length >= 1 && want.length < KEYS.length, `半截收据现推 ${want.length}/${KEYS.length} 张：两档之间没有可对照的差集`);

        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");
        const kindShown = KEYS.filter((k) => beastHtml().includes('data-beast="' + k + '"')).sort();
        assert.deepStrictEqual(kindShown, want, "按物种那一副摊的脸与收据册子现推的差一截");
        const hidden = KEYS.length - want.length;
        assert.ok((beastHtml().match(/还有 (\d+) 张脸没见过/) || [])[1] === String(hidden),
            `末尾那行没写还有 ${hidden} 张：藏起来的数与收据对不平`);

        UI.setCodexView("realm");
        const realmNamed = [];
        order.forEach((zid) => inRow(zid).forEach((k) => { if (realmNamed.indexOf(k) === -1) realmNamed.push(k); }));
        assert.deepStrictEqual(realmNamed.sort(), kindShown,
            "seed 了半截收据之后，两副排法点名的脸不是同一批：换排法顺手换了遮法");
        /* 三档各自的行嘴：a 见全、b 报差、c 一张都不亮 */
        assert.ok(/见全了/.test(rowOf(a) || ""), `${a} 收据记满了那一行却不报「见全了」`);
        const rb = rowOf(b) || "";
        assert.ok(rb.includes(`落过地 ${bKeys.length} 张，见着 ${half.length} 张`) && rb.includes(`还差 ${bKeys.length - half.length} 张`),
            `${b} 挨到半截收据，那一行的两个数没按 seed 的账报：${rb.slice(0, 200)}`);
        bKeys.filter((k) => half.indexOf(k) === -1).forEach((k) => assert.ok(
            !rb.includes(M.BEAST_KINDS[k].label) && !rb.includes(M.BEAST_KINDS[k].emoji),
            `${b} 那一行点了没挨到的 ${k}（${M.BEAST_KINDS[k].label}）：半截收据漏了行嘴`));
        assert.deepStrictEqual(inRow(c), [], `${c} 一张没挨到那一行却点了名`);
    } finally {
        globalThis.GameCheat = prevCheat;
        GAME.mapState = {};
        UI.setCodexView("kind");
        UI.setCodexBook("enemies");
    }
});

test("🐾 脏收据：metBeasts 混进没落过地的物种键，按界那一行的两个数与点名都不算它", () => {
    const M = globalThis.GameMapData, C = globalThis.GameConst;
    const order = C.CHAPTER_ORDER;
    const rowOf = (zid) => {
        const h = beastHtml();
        const at = h.indexOf('data-realm="' + zid + '"');
        if (at < 0) return null;
        let stop = h.indexOf('data-realm="', at + 13);
        if (stop < 0) {
            const bt = h.indexOf("border-top", at);
            stop = bt < 0 ? h.length : bt;
        }
        return h.slice(at, stop);
    };
    const prevCheat = globalThis.GameCheat;
    globalThis.GameCheat = { isEnabled: () => false };
    try {
        /* 名册里有、这一界却没落脚的那一张（真跑撒点会有：宁缺毋滥那道闸放掉的脸）被塞进收据本子：
           badge 的分子必须夹在分母里（met ∩ laid），脏的那张既不许进数、也不许从行嘴里漏出名字 */
        const zid = order.filter((z) => keysOfBook(z).length >= 2)[0];
        const list = keysOfBook(zid);
        const laid = list.slice(0, 1);
        const dirty = list[1];
        assert.ok(zid && dirty, `章序里凑不出一界两张脸：这一条没有对象`);
        seedBooks({ [zid]: { laid: laid, met: laid.concat([dirty]) } });
        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");
        UI.setCodexView("realm");
        const r = rowOf(zid) || "";
        assert.ok(r.includes(`落过地 ${laid.length} 张，见着 ${laid.length} 张`),
            `${zid} 的 badge 把脏收据算进了分子（应「落过地 ${laid.length} 张，见着 ${laid.length} 张」）：${r.slice(0, 200)}`);
        assert.ok(/见全了/.test(r) && !/还差/.test(r), `${zid} 真落的那张已挨到，脏账却把「还差」挤出来了：分子没夹在分母里`);
        assert.ok(!r.includes(M.BEAST_KINDS[dirty].label) && !r.includes(M.BEAST_KINDS[dirty].emoji),
            `${zid} 那一行点名了没落过地的 ${dirty}（${M.BEAST_KINDS[dirty].label}）：脏收据从行嘴里漏了出去`);
        /* 同一本脏账换到按物种那一面：那张牌照旧不许印——界那一面自己夹了账不算数，
           物种那一面读的也是同一本收据，两副排法不许只在脏账下分家（那就是"一边露脸一边藏牌"） */
        UI.setCodexView("kind");
        const kind = beastHtml();
        assert.ok(!kind.includes(M.BEAST_KINDS[dirty].label),
            `${dirty}（${M.BEAST_KINDS[dirty].label}）在按物种那一面亮了牌：收据读点没过本界分母，那一面把没落过地的脸整屏摊开`);
        assert.ok(kind.includes(M.BEAST_KINDS[laid[0]].label),
            `${laid[0]} 真落过地、也真挨到了，按物种那一面却不印它：夹分母夹过头，把收据本身也一并夹掉了`);
    } finally {
        globalThis.GameCheat = prevCheat;
        GAME.mapState = {};
        UI.setCodexView("kind");
        UI.setCodexBook("enemies");
    }
});

/* ---------- 📐 按界那一行的名册账（2026-10-07）：新 UI 只钉源码正则＝全绿却看不见 ----------
   上面那条尺管的是"脸不许漏"，这一条管的是另一件事：那一行新加的幅面／额度／摊薄三个数
   必须真的印在屏上、且与 mapdata 现读一字不差（抄死的数改一处就红），🦉 那一档的字只在有枭那几界出现，
   没枭的那几界得说一句"这一界灯密"。名册超额那一支现读没有一界命中，所以临时往名册里多塞一张脸——
   与 map 用例钉 beastOf 让位那一支同一个办法：不许留一条没对象的话。 */
test("📐 名册账：三个数真印在每一行上、与 mapdata 现读一字不差，超额与让位那两支都有话且都不报名", () => {
    const M = globalThis.GameMapData, C = globalThis.GameConst;
    const order = C.CHAPTER_ORDER;
    const rowOf = (zid) => {
        const h = beastHtml();
        const at = h.indexOf('data-realm="' + zid + '"');
        if (at < 0) return null;
        let stop = h.indexOf('data-realm="', at + 13);
        if (stop < 0) {
            const bt = h.indexOf("border-top", at);
            stop = bt < 0 ? h.length : bt;
        }
        return h.slice(at, stop);
    };
    const KEYS = Object.keys(M.BEAST_KINDS);
    const prevCheat = globalThis.GameCheat;
    seedBooks(null);                       /* 十二界全落全挨：每一行都按「走过」那一档把名册账印出来 */
    globalThis.GameCheat = { isEnabled: () => false };
    const patch = { zid: null, len: 0 };
    try {
        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");
        UI.setCodexView("realm");
        const acct = (zid) => {
            const sz = M.sizeOf(zid), area = sz.w * sz.h, cap = M.beastQuota(zid);
            const list = M.beastOf(zid) || [];
            return { sz, area, cap, list, density: list.length ? Math.round(area / list.length) : area };
        };
        /* ① 每一行都真印出那三个数（数从 mapdata 现读，行里那一个字符都不能是抄死的） */
        order.forEach((zid) => {
            const r = rowOf(zid);
            assert.ok(r, `${zid} 那一行没渲染出来：名册账没处印`);
            const a = acct(zid);
            assert.ok(r.includes(`📐 ${a.sz.w}×${a.sz.h}＝${a.area} 格`),
                `${zid} 那行没有幅面与总面积（应含「📐 ${a.sz.w}×${a.sz.h}＝${a.area} 格」）：${r.slice(0, 140)}`);
            assert.ok(r.includes(`上限 ${a.cap} 只`), `${zid} 那行没有本界上限：应含「上限 ${a.cap} 只」`);
            assert.ok(r.includes(`每只约有 ${a.density} 格`),
                `${zid} 那行每只分到的地与现读的幅面／露脸数对不上：应含「每只约有 ${a.density} 格」`);
            assert.ok(r.includes(`按图上的 ${a.list.length} 只算`), `${zid} 那行没写清密度是按图上这几只算的`);
            assert.ok(/实际落在哪里，由草与水决定/.test(r), `${zid} 那行报了数却没说是估算：这三个数会被当成图上真落了几只`);
            /* ② 🦉 那一档：有枭的界报它自己的暗度，没枭的界得说一句灯密——两句不能同时出现，也不能替不存在的脸编户口 */
            if (a.list.some((b) => b.key === "owl")) {
                assert.ok(r.includes(`每盏灯摊 ${M.darkPerLamp(zid)} 格的黑`),
                    `${zid} 有枭落户，那一行却没报暗度（应含「每盏灯摊 ${M.darkPerLamp(zid)} 格的黑」）`);
                assert.ok(/暗处那一格住着/.test(r), `${zid} 报了暗度却没说是谁守的那一格`);
            } else {
                assert.ok(/这一界灯密，枭不落户/.test(r),
                    `${zid} 没枭（每盏灯摊 ${M.darkPerLamp(zid)} 格），那一行却没说这一界为什么不落户`);
                assert.ok(!/每盏灯摊/.test(r), `${zid} 没有枭，那一行还在报灯下的黑：给一张不存在的脸编了一句户口`);
            }
            /* ③ 被额度挤掉／让位的那几张：只报数不报名（一行里点了它＝按界的账没跟名册走） */
            const roster = M.CHAPTER_BEASTS[zid] || [];
            const off = roster.filter((k) => !a.list.some((b) => b.key === k));
            if (off.length) {
                assert.ok(r.includes(`${off.length} 张为暗处那只腾了地方，这一界不露面`), `${zid} 名单里有 ${off.length} 张不露面，那一行却没报这个数`);
                off.forEach((k) => assert.ok(!r.includes(M.BEAST_KINDS[k].label) && !r.includes(M.BEAST_KINDS[k].emoji),
                    `${zid} 那一行把不露脸的 ${k}（${M.BEAST_KINDS[k].emoji} ${M.BEAST_KINDS[k].label}）点了名：整界遮漏在账行里`));
            }
            assert.ok(roster.length <= a.cap || /超出上限的/.test(r), `${zid} 名单超过上限却没报多出几张`);
        });

        /* ④ 超额那一支现读没有一界命中：临时往名册里多塞一张脸，让那句话说出来再看它报名不报名 */
        const target = order.filter((z) => (M.CHAPTER_BEASTS[z] || []).length === M.beastQuota(z))[0];
        assert.ok(target, "名册里没有一界是「写满额度」的：超额那一支没有对照组");
        /* 别把 🦉 挑来当那一张：它会撞进户口那条追加规则里，量的就不是「超额」这一件事了 */
        const extra = KEYS.filter((k) => k !== "owl" && (M.CHAPTER_BEASTS[target] || []).indexOf(k) === -1)[0];
        assert.ok(extra, `${target} 的名册已经把物种表写满了：换不出一张多的脸`);
        M.CHAPTER_BEASTS[target] = (M.CHAPTER_BEASTS[target] || []).slice();
        patch.zid = target;
        patch.len = M.CHAPTER_BEASTS[target].length;
        M.CHAPTER_BEASTS[target].push(extra);
        UI.renderEnemyList(false);
        const r2 = rowOf(target) || "";
        const cap2 = M.beastQuota(target);
        assert.ok(r2.includes(`物种表列了 ${patch.len + 1} 张，超出上限的 ${patch.len + 1 - cap2} 张不在这行列里`),
            `${target} 名单被临时抬到 ${patch.len + 1} 张（上限 ${cap2}），那一行却没报多出几张：超额那一支永远没对象`);
        assert.ok(!r2.includes(M.BEAST_KINDS[extra].label) && !r2.includes(M.BEAST_KINDS[extra].emoji),
            `${target} 那一行点了超出上限的 ${extra}：名单账越界成了剧透`);
        M.CHAPTER_BEASTS[target].length = patch.len;

        /* ⑤ 没走到的界：账行照给（幅面／额度本来就不是剧透），但一张脸的名都不许漏，连"暗处归谁"那半句也不算。
           没走到的尺现在看的是这一界的账本——前三界记满收据，其余界一本账都没 seed 过 */
        const walked = order.slice(0, 3);
        const p2 = {};
        walked.forEach((zid) => { p2[zid] = { met: "all" }; });
        seedBooks(p2);
        UI.renderEnemyList(false);
        const met = walked;
        const unseen = order.filter((z) => met.indexOf(z) === -1);
        assert.ok(unseen.length >= 1, `seed 走过 ${met.length}/${order.length} 界：没有没走到的行，这一半没有对象`);
        unseen.forEach((zid) => {
            const r = rowOf(zid) || "";
            assert.ok(/📐/.test(r), `${zid} 没走过，那一行的名册账整个不见了：幅面与额度不是剧透，该照给`);
            assert.ok(!/暗处那一格(?:归|住着)/.test(r), `${zid} 没走过，那一行却把暗处那一格分给了某一张脸：整界遮漏在账行里`);
            KEYS.forEach((k) => assert.ok(!(r.includes(M.BEAST_KINDS[k].label) || r.includes(M.BEAST_KINDS[k].emoji)),
                `${zid} 没走过，账行里漏出了 ${k}（${M.BEAST_KINDS[k].emoji} ${M.BEAST_KINDS[k].label}）`));
        });
    } finally {
        if (patch.zid) M.CHAPTER_BEASTS[patch.zid].length = patch.len;
        GAME.mapState = {};                    /* 这本册子是本用例 seed 的：不清干净，视图态与收据一起漏给下一条 */
        globalThis.GameCheat = prevCheat;
        UI.setCodexView("kind");
        UI.setCodexBook("enemies");
    }
});

/* 分档的全部意义就是「别挂在每一屏下面」：两档各占整屏，谁也不许露出对方的一行 */
test("🐾 两档互斥：敌人档没有界兽一行，界兽档连敌人的阶位条和战斗开关都没有", () => {
    const M = globalThis.GameMapData;
    seedBooks(null);      /* 十二界的收据记满：界兽档该把名册全摊开（章号那把尺已换成真收据） */
    /* 敌人档：只有敌人 */
    UI.renderEnemyList(false);
    assert.strictEqual(beastHtml(), "", "敌人档里还撒着界兽名单：那一档就该只有敌人");
    assert.ok(cards() > 30, "敌人档的敌人没渲染全，这条就没有对照组");
    /* 界兽档：只有名册 */
    UI.setCodexBook("beasts");
    assert.strictEqual(beastCards(), Object.keys(M.BEAST_KINDS).length, "界兽档没把名册摊全");
    assert.strictEqual(cards(), 0, "界兽档里混进了敌人卡面");
    assert.ok(!/class="border rounded p-2 mb-2/.test(listHtml()), "敌人容器里还有东西：切档没清空");
    /* 界兽没有阶位、不参战，所以这两条控件在它那档里都是假指路 */
    assert.ok(!/只看正在战斗的敌人/.test(listHtml()), "界兽档挂着战斗聚焦开关：界兽不打仗");
    assert.ok(!/codex-rank-filter/.test(listHtml()), "界兽档挂着阶位筛选条：它没有阶位");
    /* 战斗里图鉴默认落在敌人档：按钮那句「只看正在战斗的敌人」现在由分档本身兑现，不再特例 */
    GAME.battleActive = true;
    GAME.enemies = [foeOf("rat_demon")];
    UI.openEnemyCodex();
    assert.strictEqual(beastHtml(), "", "聚焦模式下还在撒界兽名单");
    assert.strictEqual(cards(), 1, "聚焦没生效");
    /* 手动切到界兽档：聚焦不该吞掉名册——它没有「正在战斗」的，也就没有可收起的东西 */
    UI.setCodexBook("beasts");
    assert.ok(beastCards() >= 11, "战斗中切到界兽档，名册没照常摊开");
});

test("🐾 分类条两枚：数字一律现读，高亮跟着当前档走", () => {
    const M = globalThis.GameMapData;
    GAME.chapterIndex = 13;
    UI.renderEnemyList(false);
    const h = bookHtml();
    assert.ok(h, "分类条整个没渲染：图鉴又变回一屏到底了");
    assert.strictEqual((h.match(/data-book="/g) || []).length, 2, `分类条该有恰好两枚：${h}`);
    const chip = (tag) => {
        const at = h.indexOf('data-book="' + tag + '"');
        assert.ok(at >= 0, `分类条没有 ${tag} 这一档：${h}`);
        return h.slice(at, h.indexOf("</button>", at));
    };
    const on = (tag) => /class="btn btn-sm btn-primary"/.test(chip(tag));
    const count = (tag) => Number((chip(tag).match(/>(\d+)<\/span>/) || [])[1]);
    assert.strictEqual(count("enemies"), GAME.data.enemies.length, "敌人那枚的数字不是现读的全图鉴数");
    assert.strictEqual(count("beasts"), Object.keys(M.BEAST_KINDS).length, "界兽那枚的数字不是现读的物种表条数");
    assert.strictEqual(on("enemies"), true, "默认档没高亮在敌人上");
    assert.strictEqual(on("beasts"), false, "两枚同时高亮：分档筛选成了摆设");
    const h2 = (UI.setCodexBook("beasts"), bookHtml());
    const chip2 = (tag) => h2.slice(h2.indexOf('data-book="' + tag + '"'), h2.indexOf("</button>", h2.indexOf('data-book="' + tag + '"')));
    assert.strictEqual(/class="btn btn-sm btn-primary"/.test(chip2("beasts")), true, "切到界兽档后它没高亮");
    assert.strictEqual(/class="btn btn-sm btn-primary"/.test(chip2("enemies")), false, "切档后敌人那枚还留着高亮");
});

test("🐾 生肖筛选只管界兽档的户口：筛『羊』不会把整张名册全摊出来", () => {
    const M = globalThis.GameMapData;
    seedBooks(null);      /* 收据记满每一界：筛「羊」筛的是户口，不是遮挡——遮挡那把尺现在是 metBeasts */
    UI.renderEnemyList(false);
    UI.setCodexBook("beasts");
    const all = beastCards();
    globalThis.jQuery("#enemy-filter").val("羊");
    UI.renderEnemyList(false);
    assert.ok(all >= Object.keys(M.BEAST_KINDS).length, `基线就只有 ${all} 条界兽（物种表现读 ${Object.keys(M.BEAST_KINDS).length} 枚）：这条没有对照组`);
    assert.ok(beastCards() < all, "筛了生肖，界兽档却还是全量");
    assert.strictEqual(cards(), 0, "生肖筛选把敌人泄进了界兽档");
    const inSheep = realmsByKey();
    Object.keys(M.BEAST_KINDS).forEach((k) => {
        const hit = inSheep[k].indexOf("sheep") !== -1;
        assert.strictEqual(beastHtml().includes('data-beast="' + k + '"'), hit,
            `${M.BEAST_KINDS[k].label} ${hit ? "住在未羊却没出现" : "不在未羊却出现了"}：筛选和户口表脱钩`);
    });
});

/* ---------- ✊ 猜拳弹窗：写进节点、真的被 show、按钮与手势盘对得上 ---------- */
test("✊ 猜拳弹窗真的摆出来了：三处文字落进节点、弹窗真被 show、缺字段不念 undefined", () => {
    const shown = [];
    const origGet = globalThis.document.getElementById;
    const origBs = globalThis.bootstrap;
    globalThis.document.getElementById = (id) => (id === "modal-gamble" ? { id } : null);
    globalThis.bootstrap = { Modal: { getOrCreateInstance: () => ({ show: () => shown.push("modal-gamble"), hide: () => shown.push("-hide") }) } };
    try {
        UI.askGamble({
            title: "🐭 鼠队长 拦下了你：先来一手？",
            ask: "🐭 鼠队长抖出三颗骰子又收回去：「来一手。」",
            stake: "赌注：赢——这一战你开局多摸一张。"
        });
        assert.deepStrictEqual(shown, ["modal-gamble"], "弹窗没被 show：那这三处文字写进内存是给谁看的");
        assert.strictEqual(nodes["#gamble-title"].text, "🐭 鼠队长 拦下了你：先来一手？", "标题没落到 #gamble-title");
        assert.strictEqual(nodes["#gamble-ask"].text, "🐭 鼠队长抖出三颗骰子又收回去：「来一手。」", "台词没落到 #gamble-ask");
        assert.strictEqual(nodes["#gamble-stake"].text, "赌注：赢——这一战你开局多摸一张。", "赌注没落到 #gamble-stake");
        /* 调用方递了个空的：标题得有兜底、正文写空串，不许把 undefined 念给玩家。
           桩里 .text(undefined) 是「读」不是「写」（上面 nodeFor 那条 text: 的口径），
           不先把三处节点清掉，上一轮那串带「先来一手」的标题会冒充这一轮的兜底，这条尺就没牙 */
        shown.length = 0;
        ["#gamble-title", "#gamble-ask", "#gamble-stake"].forEach((k) => { delete nodes[k]; });
        UI.askGamble({});
        assert.strictEqual(shown.length, 1, "空请求也得摆出来：能不能答是弹窗的事，谁邀的是调用方的事");
        assert.ok(/先来一手/.test(nodes["#gamble-title"].text), `标题兜底没了：${nodes["#gamble-title"].text}`);
        assert.strictEqual(nodes["#gamble-ask"].text, "", `正文兜底漏了：${nodes["#gamble-ask"].text}`);
        assert.strictEqual(nodes["#gamble-stake"].text, "", `赌注行兜底漏了：${nodes["#gamble-stake"].text}`);
        assert.notStrictEqual(String(nodes["#gamble-ask"].text).indexOf("undefined"), 0, "弹窗里念出了 undefined");
    } finally {
        globalThis.document.getElementById = origGet;
        globalThis.bootstrap = origBs;
    }
});

test("✊ 签名出手那一句真摆进了弹窗：赌注行念得出那一式，没签名的那一手一个字都不多念", () => {
    /* 这一条量的是「玩家屏幕上到底有没有那句话」：那一式由 battle.js 拼、由 ui.js 写进 #gamble-stake。
       只在 mapdata 名册上写 tell、或只在 gamemap 里递 tell，都到不了这里——背不出来的规矩等于暗箱 */
    const shown = [];
    const origGet = globalThis.document.getElementById;
    const origBs = globalThis.bootstrap;
    globalThis.document.getElementById = (id) => (id === "modal-gamble" ? { id } : null);
    globalThis.bootstrap = { Modal: { getOrCreateInstance: () => ({ show: () => shown.push("modal-gamble"), hide: () => shown.push("-hide") }) } };
    const mkReq = (tell) => ({
        kind: "beast", label: "渚龟", bestOf: 3, tell,
        title: "先来一手？", ask: "把脖子从壳里伸出来一寸：「猜一手。」",
        stake: "赌注：三局两胜。", onAnswer: () => {}
    });
    try {
        assert.strictEqual(typeof globalThis.openGamble, "function", "openGamble 没递出模块：下面那几条成了空转");
        ["#gamble-title", "#gamble-ask", "#gamble-stake"].forEach((k) => { delete nodes[k]; });
        assert.strictEqual(globalThis.openGamble(mkReq("fist")), true, "弹窗没开起来：那句话有没有落到节点上根本量不到");
        assert.match(nodes["#gamble-stake"].text, /第一只伸出来的必是\s*✊拳/,
            `玩家看得见的赌注里没有那一式：${nodes["#gamble-stake"].text}`);
        assert.match(nodes["#gamble-stake"].text, /只有第一手/,
            `那句话让玩家以为整场都能背：${nodes["#gamble-stake"].text}`);
        /* 三把活尺：那句话里的两个数都从 battle.js 现读，不抄字面。
           封顶从 5 改到 6、或手势盘换名换形，这句话必须跟着变——写死 4 手与 ✊拳 的尺子会把旧账当新账放行 */
        const CAPN = globalThis.MATCH_CAP, RING = globalThis.GESTURES;
        assert.strictEqual(typeof CAPN, "number", "MATCH_CAP 没递出模块：往后那几手的账量不到");
        assert.ok(RING && RING.fist, "GESTURES 没递出模块：那一式的长相量不到");
        assert.ok(nodes["#gamble-stake"].text.includes(`往后 ${CAPN - 1} 手`),
            `那句「往后几手」报的不是封顶表里的数（MATCH_CAP=${CAPN}）：${nodes["#gamble-stake"].text}`);
        assert.ok(nodes["#gamble-stake"].text.includes(RING.fist.emoji + RING.fist.label),
            `念出来的那一式不是手势盘上的那一只（盘里 fist＝${RING.fist.emoji}${RING.fist.label}）：${nodes["#gamble-stake"].text}`);
        assert.ok(!/gambleStake|BEAST_GAMBLE/.test(nodes["#gamble-stake"].text),
            `弹窗把内部键名念给玩家听了：${nodes["#gamble-stake"].text}`);
        assert.ok(nodes["#gamble-stake"].text.startsWith("赌注：三局两胜。"),
            `签名那句把原本的彩头顶掉了（玩家点弹窗只为看彩头）：${nodes["#gamble-stake"].text}`);
        /* 伸一枚盘外的手把这一场作废，将盘交回：下一条才开得出来 */
        assert.strictEqual(globalThis.resolveGamble("rock"), false);
        assert.deepStrictEqual(shown, ["modal-gamble", "-hide"], "作废却不收窗：玩家被锁在一副没人应答的盘前");

        ["#gamble-title", "#gamble-ask", "#gamble-stake"].forEach((k) => { delete nodes[k]; });
        assert.strictEqual(globalThis.openGamble(mkReq(undefined)), true);
        assert.strictEqual(nodes["#gamble-stake"].text, "赌注：三局两胜。",
            `没声明签名的那一手也被加了话：野怪与守藏那句赌注照旧只写彩头（${nodes["#gamble-stake"].text}）`);
        globalThis.resolveGamble("rock");
    } finally {
        globalThis.document.getElementById = origGet;
        globalThis.bootstrap = origBs;
        globalThis.resolveGamble("flush");
    }
});

test("✊ 收盘那一句真把弹窗收掉：battle.js 喊 closeGamble 时 hide 落在 modal-gamble 上", () => {
    /* 三局两胜之后，「什么时候收盘」从按钮那一拍搬到了整场收口那一刻（core/battle.js 的 resolveGamble）。
       这条只量 UI 这一头：closeGamble 递出去了没有、按下去是不是真 hide 这一副弹窗。
       行为那一头（中场不许关、收口才关）量在 core.test「✊ 界兽那一手真的一局一局打」那条里。 */
    const shown = [];
    const origGet = globalThis.document.getElementById;
    const origBs = globalThis.bootstrap;
    globalThis.document.getElementById = (id) => (id === "modal-gamble" || id === "modal-carve" ? { id } : null);
    globalThis.bootstrap = { Modal: { getOrCreateInstance: (el) => ({
        show: () => shown.push("show:" + el.id), hide: () => shown.push("hide:" + el.id) }) } };
    try {
        assert.strictEqual(typeof UI.closeGamble, "function",
            "GameUI 没把 closeGamble 递出去：整场打完没人能收盘，这副 static 弹窗会一直压在屏上");
        UI.askGamble({ title: "t", ask: "a", stake: "s" });
        assert.deepStrictEqual(shown, ["show:modal-gamble"], "开盘只该 show 这一副");
        shown.length = 0;
        UI.closeGamble();
        assert.deepStrictEqual(shown, ["hide:modal-gamble"],
            "closeGamble 收的不是猜拳那一副（没 hide、或收错了弹窗）：喊了等于没喊，盘一直压在屏上");
        shown.length = 0;
        UI.askCarve({ title: "t", ask: "a" });
        assert.ok(!shown.some((s) => s.indexOf("hide") === 0),
            "开盘那一句顺手把谁收掉了：那玩家还没出牌，弹窗就先没了");
    } finally {
        globalThis.document.getElementById = origGet;
        globalThis.bootstrap = origBs;
    }
});

/* ---------- ✊ 三局两胜的文案与赔率互量（2026-10-22） ----------
   帮助与《游戏说明》里那三个数是抄来的还是算出来的，只有对撞才知道：
   这里现算一遍 243 条手序，再拿它去量两处文案里写的赢／输／平条数。 */
test("✊ 三局两胜那一句写在帮助里，报的赔率与穷举算出来的是同一本账", () => {
    const readSrc = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
    const J = globalThis.judgeMatch;
    assert.strictEqual(typeof J, "function", "judgeMatch 没递出模块：下面那条互量就成了空转");
    const three = [1, 0, -1];
    /* 两本账都现算：lead=0 是全员真随机那一本（3^5=243），lead=1 是第一手已被签名锁死那一本
       （第一手必中，剩下 3^4=81）。收口口径一改，这两本的数就跟着动，文案抄不住 */
    const book = (lead) => {
        const t = { win: 0, lose: 0, tie: 0 };
        const rest = lead ? 4 : 5;
        for (let n = 0; n < Math.pow(3, rest); n++) {
            const seq = lead ? [1] : [];
            for (let k = 0, x = n; k < rest; k++, x = Math.floor(x / 3)) seq.push(three[x % 3]);
            const v = J(seq).verdict;
            t[v > 0 ? "win" : v < 0 ? "lose" : "tie"]++;
        }
        return [t.win, t.lose, t.tie];
    };
    const plain = book(0), told = book(1);
    assert.deepStrictEqual(plain, [111, 111, 21], `243 那本现算成了 ${plain.join("／")}：界兽那一手的收口改了，帮助三处与那条「45.7%」都得跟着重算`);
    assert.deepStrictEqual(told, [59, 18, 4], `81 那本现算成了 ${told.join("／")}：签名出手那一本的赔率改了，帮助三处与那条「72.8%」都得跟着重算`);
    const docs = [["index.html 帮助", (/id="modal-help"[\s\S]*?\n<\/div>/.exec(readSrc("index.html")) || [""])[0]],
        ["玩家说明", readManual("docs/战斗与卡牌.md")], ["docs/架构.md", readSrc("docs/架构.md")]];
    docs.forEach(([name, text]) => {
        assert.ok(text.includes("三局两胜"), `${name} 没写界兽那一手是三局两胜：文案还停在「一局定」那一版`);
        assert.ok(/照旧一局定/.test(text), `${name} 只写了三局两胜、没写野怪与守藏照旧一局定：读者会以为全盘都改成了三局`);
        assert.ok(/只锁第一手/.test(text), `${name} 没写「只锁第一手」：读者会以为整场都能背，或以为两张脸一点规矩都没有`);
        /* 两种写法都得认：「111 赢／111 输／21 平」与「赢 111／输 111／平 21」是同一句话的两个顺序 */
        const found = [];
        [/(\d+)\s*赢[^0-9]{1,6}?(\d+)\s*输[^0-9]{1,6}?(\d+)\s*平/g, /赢\s*(\d+)[^0-9]{1,6}?输\s*(\d+)[^0-9]{1,6}?平\s*(\d+)/g]
            .forEach((re) => { [...text.matchAll(re)].forEach((m) => found.push([m.index, Number(m[1]), Number(m[2]), Number(m[3])])); });
        found.sort((a, b) => a[0] - b[0]);
        const books = found.map((f) => f.slice(1));
        assert.deepStrictEqual(books, [plain, told],
            `${name} 里那两本赔率账与现算的不是同一本（现算：243 那本 ${plain.join("／")}、81 那本 ${told.join("／")}，文内现为 ${books.map((b) => b.join("／")).join(" ｜ ")}）：`
            + "要么改了口径没重算，要么两本的先后顺序倒了——签名那一本必须写在全员随机那一本之后，倒过来等于拿旧账量新文案");
        /* 条数之外那三个百分数也量：文案的标题是「赢面约 X%」，只对条数就成了半把尺 */
        [plain, told].forEach((b, i) => {
            const pct = (b[0] / Math.pow(3, i ? 4 : 5) * 100).toFixed(1) + "%";
            assert.ok(text.includes(pct), `${name} 没写 ${pct}：那一条的条数与赢面只对上了一半（第 ${i + 1} 本，分母 ${i ? "81" : "243"}）`);
        });
    });
    /* 签名出手那一句得点名两张脸，还得说清水里那三尾没有这一式：只写「有规矩」等于没写 */
    docs.forEach(([name, text]) => {
        const noTell = /只能靠猜|水里那三尾没有|水栖.*(没有|不带)这一式/.test(text);
        assert.ok(noTell, `${name} 只说了第一手有规矩、没说水栖那一族没有：读者会以为上桌的几张脸都能背`);
    });
});

test("✊ 页面那几枚按钮与手势盘对撞：data-gesture 必须正好是盘上那三枚，且弹窗不给「没有答案」的出口", () => {
    const HTML = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    const at = HTML.indexOf('id="modal-gamble"');
    assert.ok(at > -1, "index.html 里没有 #modal-gamble 这副弹窗");
    const end = HTML.indexOf("<!-- 弹窗", at);
    const modal = HTML.slice(at, end === -1 ? at + 4000 : end);
    const hands = [...modal.matchAll(/data-gesture="(\w+)"/g)].map((m) => m[1]);
    assert.deepStrictEqual(hands.slice().sort(), Object.keys(globalThis.GESTURES).sort(),
        "按钮与手势盘对不上了：多出来那枚是点了没反应的哑按钮，少掉那一枚在盘上却永远伸不出手");
    ["gamble-title", "gamble-ask", "gamble-stake"].forEach((id) => {
        assert.ok(modal.includes('id="' + id + '"'), `弹窗里没有 #${id}：ui.js 往那一处写字是写给空气`);
    });
    /* 静态背景＋禁键盘：这一手只有「出哪只手」一个出口。能点黑就关掉，
       pending 会一直挂在开战链上，此后每一只邀猜的都只回你那句「眼前那一猜还没出手呢」 */
    assert.ok(/data-bs-backdrop="static"/.test(modal) && /data-bs-keyboard="false"/.test(modal),
        "这副弹窗能从外面关掉：那等于给玩家一个不作答的出口，把整条开战链卡死");
});

/* ---------- 🤝 图鉴「群居习性」一行（2026-10-08）：新 UI 必须断言"真渲染出来了" ----------
   静态护栏管源码里有没有那一只手，这条管玩家真打开图鉴时那一行出不出来：
   解锁闸吃生涯账（packsCleared>0 才给看）、名单闸吃档位表（独居脸不发）、unique 脸不发——
   判据全部现推自 GAME.data × GameMapData.packTierOf，不写死名单。 */
test("🤝 群居习性：破群前满图鉴一句没有，破群后只发给会扎堆的脸，独居与王后不沾", () => {
    const M = globalThis.GameMapData;
    GAME.stats.packsCleared = 0;
    UI.renderEnemyList(false);
    assert.ok(!/群居习性/.test(listHtml()), "生涯一群都没破过，那一行却已经挂出来了：解锁闸没看账");

    GAME.stats.packsCleared = 2;
    UI.renderEnemyList(false);
    const h = listHtml();
    const want = GAME.data.enemies.filter((e) => !e.unique &&
        M.packTierOf(String(e.id).split("_")[0]) !== "solitary").length;
    assert.ok(want >= 10, `夹具：现推的「会扎堆的脸」只剩 ${want} 张，档位表或名册出鬼了`);
    assert.strictEqual((h.match(/群居习性/g) || []).length, want,
        `破群后该行应恰好出现 ${want} 次（非 unique 且本族可成群），实际 ${(h.match(/群居习性/g) || []).length} 次：独居的发了、unique 的发了、或该发的没发`);
    assert.ok(/生涯已破 2 群/.test(h), "那句生涯数没读现账：玩家破到第 8 群图鉴还写着 0");
    assert.ok(/散伙不算击杀/.test(h), "那一行没交代散伙的三条不进账：图鉴教人去猜拳换「击杀」");
    /* 上面那条是「恰好 want 次」的双向尺：独居/unique 的脸多发一次就红、该发的少发一次也红，
       不需要再按卡面切段找老虎——名单顺序是渲染层的私事，不该被断言依赖 */
});


/* ---------- 💎 碎片：三选一的蓝/紫/橙槽落「某张卡自己的」，合成口只吃同名（2026-10-21） ----------
   口径：随机发牌的蓝/紫/橙三档改发**具体某一张卡**的碎片，别的卡替不了；白卡照旧直落整卡
   （真源＝player.js 的 SHARD_TIERS / SHARD_COST）。三选一是六个随机口里玩家真看得见的那一个，
   所以连"渲染出来的卡面"一起断言——卡面上得画得出那张卡、碎片脸、档位色与合成价码。 */
test("战后三选一：门槛过了紫/橙槽出某张卡自己的碎片，Lv.1 逐档折到蓝、落的也是蓝卡碎片", () => {
    const realWeighted = U.weightedPick;
    const shardSlots = (picked) => picked.filter((p) => p.shardCard);
    try {
        /* 妖洞档只抽紫/橙：Lv.20 两档全开，三个槽都该是某张紫卡自己的碎片 */
        GAME.player.level = 20;
        GAME.unlockedCards = [];
        GAME.shards = {};
        U.weightedPick = () => "purple";
        let picked = UI.pickRewardCards(true);
        assert.strictEqual(picked.length, 3, "妖洞档保底三份，不该空手");
        assert.strictEqual(shardSlots(picked).length, 3, "紫档全该落碎片槽");
        assert.ok(picked.every((p) => p.shardCard && p.tier === "purple" && p.shardCard.rarity === "purple"),
            "紫档碎片没落在一张紫卡自己头上");
        assert.ok(picked.every((p) => p.count === globalThis.SHARD_YIELD.purple),
            `一份紫碎片该是 ${globalThis.SHARD_YIELD.purple} 枚`);
        assert.strictEqual(new Set(picked.map((p) => p.shardCard.id)).size, 3,
            "三个槽摆了同一张卡的碎片：三选一变成三份同一张，挑哪格都一样");
        /* 普通档 + Lv.1：橙先逐档折到蓝（gateRarity 折的是档），落地的是某张蓝卡自己的碎片。
           core.test 的「Lv.1 的橙逐档折到蓝」是同一条口径，两处不许各说一套 */
        GAME.player.level = 1;
        GAME.unlockedCards = [];
        GAME.shards = {};
        U.weightedPick = () => "orange";
        picked = UI.pickRewardCards(false);
        assert.strictEqual(picked.length, 3);
        assert.ok(picked.every((p) => p.shardCard && p.tier === "blue" && p.shardCard.rarity === "blue"
            && p.count === globalThis.SHARD_YIELD.blue),
            `Lv.1 的橙逐档折到蓝，三个槽都该是某张蓝卡自己的碎片（一次 ${globalThis.SHARD_YIELD.blue} 枚）`);
        /* 白档是碎片表外唯一一档：门槛折到白时必须直落整卡，不许凭空长出"白碎片"。
           但普通战利品带蓝档保底：三张全白时最后一格换某张蓝卡的碎片——三张白卡等于白打一场 */
        GAME.player.level = 1;
        U.weightedPick = () => "white";
        picked = UI.pickRewardCards(false);
        assert.strictEqual(picked.length, 3, "保底不许把三格抽成两格");
        assert.strictEqual(picked.filter((p) => !p.shardCard && p.rarity === "white").length, 2,
            "普通战利品该是 2 张白色整卡 + 1 份蓝卡碎片");
        const boost = picked[2];
        assert.ok(boost.shardCard && boost.tier === "blue" && boost.count === globalThis.SHARD_YIELD.blue,
            `最后一格该换成某张蓝卡自己的碎片（一次 ${globalThis.SHARD_YIELD.blue} 枚）`);
        assert.strictEqual(boost.shardCard.rarity, "blue", "保底碎片落到了别的档的卡上");
        assert.ok(picked.every((p) => !p.shardCard || p.tier !== "white"), "白卡不走碎片：凭空长出了白碎片");
        /* 普通档 + Lv.16：橙档解禁，落地形态换成某张橙卡自己的碎片 */
        GAME.player.level = 16;
        GAME.unlockedCards = [];
        U.weightedPick = () => "orange";
        picked = UI.pickRewardCards(false);
        assert.ok(picked.every((p) => p.shardCard && p.tier === "orange" && p.shardCard.rarity === "orange"
            && p.count === globalThis.SHARD_YIELD.orange),
            `Lv.16 起橙档该出某张橙卡自己的碎片（一次 ${globalThis.SHARD_YIELD.orange} 枚）`);
    } finally { U.weightedPick = realWeighted; }
});

test("普通战利品蓝档保底：连抽 50 次全白，每一把都换出某张蓝卡自己的碎片", () => {
    const realWeighted = U.weightedPick;
    try {
        GAME.player.level = 1;
        GAME.unlockedCards = [];
        U.weightedPick = () => "white";
        for (let i = 0; i < 50; i++) {
            const picked = UI.pickRewardCards(false);
            assert.strictEqual(picked.length, 3, `第 ${i + 1} 次抽少了格：保底把奖励抽没了`);
            assert.ok(picked.some((p) => p.shardCard && p.tier === "blue"),
                `第 ${i + 1} 次全白没换出蓝卡碎片：三张白卡等于白打一场`);
            assert.ok(!picked.some((p) => p.shardCard && p.tier === "white"), `第 ${i + 1} 次长出了白碎片`);
        }
    } finally { U.weightedPick = realWeighted; }
});

test("普通战利品蓝档保底不叠：已经滚出蓝卡碎片就不再补一份", () => {
    const realWeighted = U.weightedPick;
    try {
        GAME.player.level = 1;
        GAME.unlockedCards = [];
        let n = 0;
        /* 蓝碎片落在第一格 */
        U.weightedPick = () => (n++ === 0 ? "blue" : "white");
        let picked = UI.pickRewardCards(false);
        assert.strictEqual(picked.length, 3, "第一格已是蓝碎片，保底却又塞了一份");
        assert.strictEqual(picked.filter((p) => p.shardCard && p.tier === "blue").length, 1, "蓝碎片该只有一份");
        /* 蓝碎片落在最后一格：任意碎片都算达标，不看位置 */
        n = 0;
        U.weightedPick = () => (n++ < 2 ? "white" : "blue");
        picked = UI.pickRewardCards(false);
        assert.strictEqual(picked.length, 3, "末格已是蓝碎片，保底却又塞了一份");
        assert.strictEqual(picked.filter((p) => p.shardCard && p.tier === "blue").length, 1, "蓝碎片该只有一份");
        assert.strictEqual(picked.filter((p) => !p.shardCard).length, 2, "两张白卡不该被保底挤掉");
    } finally { U.weightedPick = realWeighted; }
});

test("三选一白档封顶：整池白卡满 3 本后这一份不产，不折任何碎片", () => {
    const realWeighted = U.weightedPick;
    try {
        GAME.player.level = 1;
        GAME.shards = {};
        const whites = GAME.cardsAll.filter((c) => c.rarity === "white" && c.id !== "liyue_bless");
        GAME.unlockedCards = [];
        whites.forEach((c) => { for (let i = 0; i < 3; i++) GAME.unlockedCards.push(JSON.parse(JSON.stringify(c))); });
        const before = GAME.unlockedCards.length;
        U.weightedPick = () => "white";
        const picked = UI.pickRewardCards(false);
        assert.deepStrictEqual(picked, [], "整池白卡满 3 本时这一份三选一不产：不摆第 4 本，也不折碎片");
        assert.strictEqual(GAME.unlockedCards.length, before, "挑奖励不该顺手改持有");
        assert.deepStrictEqual(GAME.shards, {}, "白档封顶后折了别的档的碎片");
    } finally { U.weightedPick = realWeighted; }
});

test("三选一弹窗把碎片槽画出来：那张卡自己的脸切成块、档位 badge 与合成价码都在", () => {
    const realWeighted = U.weightedPick;
    try {
        GAME.player.level = 20;
        GAME.unlockedCards = [];
        GAME.shards = {};
        U.weightedPick = () => "purple";
        UI.offerCardReward(() => {}, { good: true });
        const slots = nodes["#card-choice-slots"] ? nodes["#card-choice-slots"].buf.join("") : "";
        assert.ok(slots.length > 0, "弹窗一个槽都没画：pickRewardCards 的结果没接到渲染上");
        assert.strictEqual((slots.match(/card-emoji/g) || []).length, 3, "三份奖励该画三张卡面");
        /* 2026-10-22 起碎片槽的脸是「这张卡脸切下来的块」，不再是一颗重复的 SVG 晶石：
           槽位数必须等于这一档的合成代价，缺的块镂空——块数对不上就是拼图与代价表分家了 */
        const purpleCost = globalThis.SHARD_COST.purple;
        assert.ok(/class="shard-puzzle sp-cut-\d+ sp-md/.test(slots), "碎片槽没画拼图脸：玩家又在看一颗重复的晶石");
        assert.strictEqual((slots.match(/class="sp-piece/g) || []).length, purpleCost * 3,
            `三格紫碎片各该切 ${purpleCost} 块，现读 ${(slots.match(/class="sp-piece/g) || []).length} 块：槽位数没跟着代价表走`);
        assert.ok(slots.includes("sp-soon"), "拼图没标出「这一枚会点亮哪块」：挑之前仍然看不见拿到的是哪一片");
        assert.ok(slots.includes("shard-card-face"), "碎片槽没把那张卡自己的卡面贴出来：玩家看不出攒的是谁的碎片");
        assert.ok(!/card-emoji">[^<]*[\u{1FA94}-\u{1FBFF}]/u.test(slots), "卡面上又贴了超池 emoji 当脸");
        assert.ok(slots.includes("rarity-purple"), "碎片槽没带档位色：三档在弹窗里分不出来");
        assert.ok(slots.includes("碎片 ×1"), "碎片槽没写清「这是碎片、几枚」");
        /* 2026-10-22 作者拍「成按实攒枚数」：这一格是零枚时不许说「可合成」。
           徽标那句改由 bg-success 承载（攒够才挂得出来），title 里的「攒够 N 枚可合成它」是价码陈述、不算徽标 */
        assert.ok(slots.includes(`攒集中 0/${purpleCost}`), "碎片槽没报实攒枚数：一枚没有也没写「攒集中 0/N」");
        assert.ok(!/badge bg-success">可合成/.test(slots), "0 枚的碎片槽还挂着「可合成」徽标：挑之前许了兑不了的诺");
        assert.ok(slots.includes(`已有 <strong>0</strong>/${globalThis.SHARD_COST.purple} 枚`),
            "弹窗里没写这张卡自己的进度：UI 上那颗按钮成了没解释的开关");
        assert.ok(slots.includes(`攒够 ${globalThis.SHARD_COST.purple} 枚`), "弹窗没写清合成价码");
        const sub = nodes["#card-choice-sub"] ? nodes["#card-choice-sub"].text : "";
        assert.ok(sub.includes("某一张卡自己的"), "副标题没交代碎片归哪张卡");
        assert.ok(sub.includes(`蓝 ${globalThis.SHARD_COST.blue} / 紫 ${globalThis.SHARD_COST.purple} / 橙 ${globalThis.SHARD_COST.orange}`),
            "副标题没写清三档合成价码");
        assert.ok(!sub.includes("碎片堆"), "副标题还在说旧口径「碎片堆」：每卡独立后不存在通用碎片堆");
        assert.ok(sub.includes("紫70% / 橙30%"), "妖洞档的赔率被普通档调平带跑了：好档该保持 70/30");
    } finally { U.weightedPick = realWeighted; }
});

/* 2026-10-22 作者拍「成按实攒枚数」：从前这一格无论攒了几枚都挂「可合成」，
   等于在玩家挑之前先许一笔兑不了的诺。徽标改读 cardShardTotal，与卡管那颗合成钮（craftBtn）同一条尺。 */
test("三选一碎片徽标按实攒枚数走：差一枚也不许说可合成，攒够那句换成余量", () => {
    const realWeighted = U.weightedPick;
    const cost = globalThis.SHARD_COST.purple;
    /* 同一枚数喂给两个读出口：三选一那格的徽标、卡管碎片区那颗合成钮。
       两处从前一个只看代价表、一个看实攒数，对撞才抓得到「槽上写着可合成、钮却是灰的」 */
    const craftBtns = () => {
        UI.renderCollection();
        const h = nodes["#collection-shard-list"] ? nodes["#collection-shard-list"].buf.join("") : "";
        const all = h.match(/<button[^>]*craft-btn[^>]*>/g) || [];
        return {
            total: all.length,
            live: all.filter((b) => !/\bdisabled\b/.test(b)).length,
            /* 2026-10-22 作者拍「按推荐①」：点不动的那颗必须换灰（btn-outline-secondary），
               不许只靠 disabled 那层 0.65 透明度——颜色本身就是「现在别点」 */
            grey: all.filter((b) => /btn-outline-secondary/.test(b)).length
        };
    };
    const paint = (have) => {
        GAME.player.level = 20;
        GAME.battleActive = false;
        GAME.unlockedCards = [];
        GAME.shards = {};
        /* 三格各摆一张不同的紫卡（同一次摇里 excludeIds 会避开已摆过的），
           所以整档每张卡都预置同一个枚数——不管摇到哪张，读数都该是同一句 */
        GAME.cardsAll.filter((c) => c.rarity === "purple").forEach((c) => { GAME.shards[c.id] = have; });
        U.weightedPick = () => "purple";
        UI.offerCardReward(() => {}, { good: true });
        return nodes["#card-choice-slots"] ? nodes["#card-choice-slots"].buf.join("") : "";
    };
    try {
        let slots = paint(0);
        assert.ok(slots.length > 0, "预置 0 枚时一个槽都没画");
        assert.ok(slots.includes(`攒集中 0/${cost}`), "0 枚没报「攒集中 0/N」");
        assert.ok(!/badge bg-success">可合成/.test(slots), "0 枚还挂着可合成徽标");
        assert.ok(/点亮第 \d+ 块/.test(slots), "没攒够时反而出不了「点亮第几块」：换句那道把正常路径一起吃了");

        slots = paint(cost - 1);
        assert.ok(slots.includes(`攒集中 ${cost - 1}/${cost}`), `差一枚（${cost - 1}/${cost}）没报实攒枚数`);
        assert.ok(!/badge bg-success">可合成/.test(slots), `差一枚仍挂着可合成徽标：闸读的不是 >= 代价`);
        let btn = craftBtns();
        assert.ok(btn.total > 0, "碎片区一颗合成钮都没画：两处对撞的尺子少了一头");
        assert.strictEqual(btn.live, 0, "槽上说攒集中、卡管那颗钮却能点：两处读的不是同一枚数");
        assert.strictEqual(btn.grey, btn.total, "枚数不够的合成钮还涂蓝：三颗摆一排只靠透明度分，看不出哪颗能按");

        slots = paint(cost);
        assert.ok(slots.includes(`可合成 ${cost}/${cost}`), "刚攒够反而不报可合成");
        assert.ok(/badge bg-success">可合成/.test(slots), "可合成那句没换成成功色徽标");
        assert.ok(!/攒集中/.test(slots), "已攒够还在报攒集中");
        assert.ok(slots.includes(`已有 ${cost}/${cost} 枚，这一枚落进余量`), "攒够后没换成余量那句");
        /* 负断言锁住被削掉的那半句：它和开头的「已有 N/N 枚」是同一个数，一张卡面上连说三遍 */
        assert.ok(!/已攒够 \d+ 枚，这一枚落进余量/.test(slots), "「已攒够 N 枚」又回来了：同一个枚数在卡面上重复报数");
        assert.ok(!/点亮第\s+块/.test(slots), "卡面上还挂着「点亮第  块」这种空读数");
        btn = craftBtns();
        assert.strictEqual(btn.live, btn.total, "槽上说可合成、卡管那颗钮却是灰的：两处读的不是同一枚数");
        assert.strictEqual(btn.grey, 0, "能点的合成钮被涂成灰了：灰＝点不动这条颜色口径破了");

        slots = paint(cost + 3);
        assert.ok(slots.includes(`可合成 ${cost + 3}/${cost}`), "攒超了徽标该报实数，不许封顶成整数的错觉");

        /* 文案与代码互量：帮助与说明里那句「攒集中 0/N」的 N 必须是代价表里的数——
           表一动，两处文案不改就红，不许留下一句写着旧价码的谎 */
        const readSrc = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
        const costs = new Set(Object.values(globalThis.SHARD_COST));
        [["index.html 帮助", readSrc("index.html")], ["玩家说明", readManual("docs/战斗与卡牌.md")]].forEach(([name, src]) => {
            const nums = (src.match(/攒集中 0\/(\d+)/g) || []).map((s) => Number(s.split("/")[1]));
            assert.ok(nums.length, `${name} 没写「攒集中 0/N」这句：代码换了口径，文案还在默许「可合成」`);
            nums.forEach((n) => assert.ok(costs.has(n), `${name} 写的「攒集中 0/${n}」不在代价表 {${[...costs]}} 里`));
        });
    } finally { U.weightedPick = realWeighted; }
});

/* 蓝档最容易被漏的就是渲染：档位映射写死橙/紫的话，
   蓝卡碎片槽会掉进 `|| "史诗"` 兜底——玩家看到「史诗」徽标挂在蓝卡碎片上。 */
test("三选一弹窗把蓝卡碎片槽也画对：rarity-blue、「稀有」徽标与 2 枚价码", () => {
    const realWeighted = U.weightedPick;
    try {
        GAME.player.level = 20;
        GAME.unlockedCards = [];
        GAME.shards = {};
        U.weightedPick = () => "blue";
        UI.offerCardReward(() => {}, { good: false });
        const slots = nodes["#card-choice-slots"] ? nodes["#card-choice-slots"].buf.join("") : "";
        assert.ok(slots.length > 0, "弹窗一个槽都没画");
        assert.ok(slots.includes("rarity-blue"), "蓝卡碎片槽没带 rarity-blue：掉进兜底档位色了");
        assert.ok(slots.includes("碎片 ×1"), "蓝卡碎片槽没写清名字与个数");
        assert.ok(slots.includes("稀有"), "蓝卡碎片槽没挂「稀有」徽标：档位名映射漏了蓝");
        assert.ok(slots.includes(`已有 <strong>0</strong>/${globalThis.SHARD_COST.blue} 枚`),
            `蓝卡碎片槽的价码该是 ${globalThis.SHARD_COST.blue} 枚`);
        assert.ok(!slots.includes("rarity-purple") && !slots.includes("rarity-orange"),
            "mock 死蓝档了还画出别的档：渲染读了第二套随机源");
        const sub = nodes["#card-choice-sub"] ? nodes["#card-choice-sub"].text : "";
        assert.ok(sub.includes("白40% / 蓝40% / 紫15% / 橙5%"), "普通档权重没调平：白卡还占着六成");
        assert.ok(sub.includes("普通战利品至少一份蓝档或更高"), "副标题没交代蓝档保底：玩家不知道三格不会再全白");
    } finally { U.weightedPick = realWeighted; }
});

test("💎 合成口：每张卡只吃自己的碎片，蓝 2 / 紫 5 / 橙 3 枚合一；白卡/剧情卡/满 3 本/余额不足都拒", () => {
    GAME.player.level = 20;
    GAME.battleActive = false;
    const purples = GAME.cardsAll.filter((c) => c.rarity === "purple" && c.id !== "liyue_bless");
    const purple = purples[0], otherPurple = purples[1];
    const blue = GAME.cardsAll.find((c) => c.rarity === "blue");
    const white = GAME.cardsAll.find((c) => c.rarity === "white");
    assert.ok(otherPurple, "真卡池至少两张紫卡，跨卡用例才成立");
    /* 余额不足：一个都不扣，一张都不发 */
    GAME.unlockedCards = [];
    GAME.shards = {};
    assert.strictEqual(globalThis.craftCard(purple.id), false, "碎片不够也让它合成了");
    assert.strictEqual(GAME.unlockedCards.length, 0, "拒绝路径不该顺手续一张卡");
    GAME.shards[purple.id] = globalThis.SHARD_COST.purple - 1;
    assert.strictEqual(globalThis.craftCard(purple.id), false, "差一个也不许合成");
    assert.strictEqual(globalThis.cardShardTotal(purple.id), globalThis.SHARD_COST.purple - 1, "拒绝路径不该扣账");
    /* 别的紫卡的碎片再多也替不了 */
    GAME.shards[otherPurple.id] = 99;
    assert.strictEqual(globalThis.craftCard(purple.id), false, "拿另一张紫卡的碎片替付：跨卡必须拒绝");
    assert.strictEqual(globalThis.cardShardTotal(otherPurple.id), 99, "跨卡拒绝路径扣了别人的账");
    delete GAME.shards[otherPurple.id];
    /* 刚好够：扣账、发卡、余额归零 */
    GAME.shards[purple.id] = globalThis.SHARD_COST.purple;
    assert.strictEqual(globalThis.craftCard(purple.id), true);
    assert.strictEqual(globalThis.cardShardTotal(purple.id), 0, "合成成功该把这张卡的碎片扣干净");
    assert.strictEqual(GAME.unlockedCards.filter((c) => c.id === purple.id).length, 1, "合成该落到一张真卡");
    /* 蓝档「两张合一」：掉率高所以便宜，2 枚换一张 */
    GAME.unlockedCards = [];
    GAME.shards = { [blue.id]: globalThis.SHARD_COST.blue };
    assert.strictEqual(globalThis.craftCard(blue.id), true, "蓝卡自己的碎片刚好 2 枚却不给合");
    assert.strictEqual(globalThis.cardShardTotal(blue.id), 0, "蓝合成成功该把碎片扣干净");
    assert.strictEqual(GAME.unlockedCards.filter((c) => c.id === blue.id).length, 1, "蓝合成该落到一张真卡");
    GAME.shards[blue.id] = globalThis.SHARD_COST.blue - 1;
    assert.strictEqual(globalThis.craftCard(blue.id), false, "蓝碎片差一个也不许合成");
    /* 橙价 3 枚：比紫的 5 枚少，是按掉率反推的，不是写反 */
    const orange = GAME.cardsAll.find((c) => c.rarity === "orange" && c.id !== "liyue_bless");
    GAME.unlockedCards = [];
    GAME.shards = { [orange.id]: globalThis.SHARD_COST.orange };
    assert.strictEqual(globalThis.craftCard(orange.id), true, "橙卡自己的 3 枚碎片却不给合");
    assert.strictEqual(globalThis.cardShardTotal(orange.id), 0, "橙合成成功该把碎片扣干净");
    /* 同名已有 3 本：UI 置灰之外，合成口自己也要拦——第 4 本上不了场、不进收集率，纯烧碎片 */
    GAME.unlockedCards = [];
    for (let i = 0; i < 3; i++) GAME.unlockedCards.push({ id: blue.id, count: 1 });
    GAME.shards = { [blue.id]: 99 };
    assert.strictEqual(globalThis.craftCard(blue.id), false, "同名 3 本还让它合：碎片会白烧");
    assert.strictEqual(globalThis.cardShardTotal(blue.id), 99, "同名 3 本的拒绝路径不该扣账");
    assert.strictEqual(GAME.unlockedCards.filter((c) => c.id === blue.id).length, 3, "拒绝路径不该多塞一本");
    /* 白卡不走合成：它们本来就会直接掉落 */
    GAME.unlockedCards = [];
    GAME.shards = {};
    assert.strictEqual(globalThis.craftCard(white.id), false, "白卡上了合成表");
    assert.strictEqual(GAME.unlockedCards.filter((c) => c.id === white.id).length, 0, "白卡合成拒绝了还续一张");
    /* 璃月祝福是剧情唯一卡：合成表里没有它 */
    assert.strictEqual(globalThis.craftCard("liyue_bless"), false, "剧情唯一卡被合出来了");
    assert.strictEqual(GAME.unlockedCards.filter((c) => c.id === "liyue_bless").length, 0);
});

test("💎 合成口两道新闸：战斗进行中拒合成、自定义卡拒合成", () => {
    GAME.player.level = 20;
    GAME.battleActive = false;
    const purple = GAME.cardsAll.find((c) => c.rarity === "purple" && c.id !== "liyue_bless");
    const blue = GAME.cardsAll.find((c) => c.rarity === "blue");
    /* 战斗中：碎片够也不许合，账和持有都不动（合成会立刻落盘，写出战斗中的残血面板） */
    GAME.unlockedCards = [];
    GAME.shards = { [purple.id]: globalThis.SHARD_COST.purple };
    GAME.battleActive = true;
    assert.strictEqual(globalThis.craftCard(purple.id), false, "战斗中也让它合成了");
    assert.strictEqual(globalThis.cardShardTotal(purple.id), globalThis.SHARD_COST.purple, "战斗中的拒绝路径扣了碎片");
    assert.strictEqual(GAME.unlockedCards.length, 0, "战斗中的拒绝路径发了卡");
    GAME.battleActive = false;
    assert.strictEqual(globalThis.craftCard(purple.id), true, "战斗结束后同一次合成仍该通");
    /* 自定义卡：导入即发到手里，不进收集经济 */
    GAME.unlockedCards = [];
    GAME.shards = { [blue.id]: 99 };
    const custom = { id: "custom_blue", name: "自制蓝卡", rarity: "blue", rarityName: "稀有", desc: "测试", custom: true };
    GAME.cardMap[custom.id] = custom;
    assert.strictEqual(globalThis.craftCard(custom.id), false, "自定义卡也能烧碎片合成");
    assert.strictEqual(GAME.unlockedCards.length, 0, "自定义卡的拒绝路径发了卡");
    assert.strictEqual(globalThis.cardShardTotal(blue.id), 99, "自定义卡的拒绝路径扣了真卡的账");
});

test("🃏 合成钮的两道新闸：战斗中显示「结束后可合成」、自定义卡不长按钮，碎片区连未拥有的卡也列", () => {
    const blue = GAME.cardsAll.find((c) => c.rarity === "blue");
    GAME.unlockedCards = [Object.assign({}, blue)];
    GAME.shards = { [blue.id]: 99 };
    GAME.battleActive = true;
    htmlSink.length = 0;
    UI.renderCollection();
    let html = htmlSink.join("");
    assert.ok(html.includes("⛔ 战斗结束后可合成"), "战斗中合成钮没给停留理由");
    assert.ok(html.includes("disabled"), "战斗中合成钮没置灰：点一下才被拒");
    GAME.battleActive = false;
    /* 橙价说明：3 枚比紫的 5 枚便宜是按掉率反推的，不是写反 */
    const orange = GAME.cardsAll.find((c) => c.rarity === "orange" && c.id !== "liyue_bless");
    GAME.unlockedCards = [Object.assign({}, orange)];
    GAME.shards = {};
    htmlSink.length = 0;
    UI.renderCollection();
    html = htmlSink.join("");
    assert.ok(html.includes("橙碎片掉率最低"), "橙合成钮没解释 3 枚为什么比紫的 5 枚便宜");
    assert.ok(html.includes("3 枚反而比紫的 5 枚便宜"), "橙价说明没写清「3 比 5 便宜」的理由");
    /* 碎片区要把「还没有整卡」的也列出来：卡池列表只画已解锁，未拥有的卡只能在这儿看见 */
    const stray = GAME.cardsAll.find((c) => c.rarity === "purple" && c.id !== "liyue_bless" && c.id !== orange.id);
    GAME.unlockedCards = [];
    GAME.shards = { [stray.id]: 3 };
    htmlSink.length = 0;
    UI.renderCollection();
    /* 碎片区走 $shardList.append(html)，不是 $("<div>")：内容落在自己的节点里，不在 htmlSink */
    const shardHtml = nodes["#collection-shard-list"] ? nodes["#collection-shard-list"].buf.join("") : "";
    assert.ok(shardHtml.includes("还没有整卡"), "碎片区没标出「还没有整卡」");
    assert.ok(new RegExp(`shard-stack[^>]*data-id="${stray.id}"`).test(shardHtml),
        "未拥有的卡没进碎片区：玩家不知道该攒哪张");
    assert.ok(shardHtml.includes(`3/${globalThis.SHARD_COST.purple}`), "碎片区没写清这张卡自己的进度");
    assert.ok(new RegExp(`craft-btn[^>]*data-id="${stray.id}"`).test(shardHtml),
        "未拥有的卡没有逐卡合成钮");
    assert.ok(shardHtml.includes(`合成【${stray.name}】`), "合成钮没点名它合成的是哪张卡");
    /* 自定义卡：渲染得出来，但不许出现合成钮 */
    const custom = {
        id: "custom_x", name: "自制卡", type: "attack", rarity: "blue", rarityName: "稀有",
        desc: "测试", emoji: "🧪", mpCost: 1, custom: true
    };
    GAME.unlockedCards = [custom];
    GAME.shards = { [blue.id]: 99 };
    htmlSink.length = 0;
    UI.renderCollection();
    html = htmlSink.join("");
    assert.ok(html.includes("自制卡"), "自定义卡没进渲染：这条用例失去意义");
    assert.ok(!/craft-btn[^>]*data-id="custom_x"/.test(html), "自定义卡长了合成钮");
});

/* 🧩 碎片改画成「这张卡脸切下来的块」之后，三件事必须同时成立：
   块数＝这一档的合成代价、亮着的块数＝手里枚数、缺的块数说得出口。
   割法写在 styles.css、槽位写在 js/ui.js，两头由这一条对撞——CSS 与渲染各自绿不等于接缝绿。 */
test("🧩 碎片是卡面切下来的块：几枚亮几块、顺序按卡定、缺哪几块说得出口", () => {
    const readSrc = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
    const css = readSrc("styles.css");
    const list = () => nodes["#collection-shard-list"].buf.join("");
    const pieces = (h) => (h.match(/class="sp-piece/g) || []).length;
    /* 「on」这一格后面可能还跟着 sp-pop/sp-soon，所以收尾不许钉在引号上 */
    const lit = (h) => (h.match(/class="sp-piece[^"]*\bon\b[^"]*"/g) || []).length;
    const blue = GAME.cardsAll.find((c) => c.rarity === "blue");
    const purples = GAME.cardsAll.filter((c) => c.rarity === "purple" && c.id !== "liyue_bless");
    GAME.battleActive = false;
    GAME.unlockedCards = [];

    /* ① 一枚只点亮一块 */
    GAME.shards = { [blue.id]: 1 };
    nodes["#collection-shard-list"].buf.length = 0;
    UI.renderCollection();
    let row = list();
    assert.ok(/class="shard-puzzle sp-cut-2 sp-sm"/.test(row), "蓝卡碎片区没画拼图：2 枚的代价切不出两块，就别贴这张脸");
    assert.strictEqual(pieces(row), globalThis.SHARD_COST.blue, "拼图槽位数没跟着这一档的代价走");
    assert.strictEqual(lit(row), 1, "手里一枚却亮了不止一块：拼图在替玩家吹");
    assert.ok(/aria-label="[^"]*已点亮第 \d+ 块/.test(row), "拼图没有可读标签：截图与读屏都读不出这是第几块");
    assert.ok(/还差第 [\d、]+ 块/.test(row), "悬停没交代还差第几块：拼图只剩「好看」这一件事");

    /* ② 满 cost 之后：全部点亮、描环、标题改口说齐了；再多攒也不许多亮一块 */
    GAME.shards = { [blue.id]: globalThis.SHARD_COST.blue + 4 };
    nodes["#collection-shard-list"].buf.length = 0;
    UI.renderCollection();
    row = list();
    assert.strictEqual(lit(row), globalThis.SHARD_COST.blue, "攒超了反而一块没亮满：min(have, cost) 那道口没夹紧");
    assert.ok(row.includes("sp-ready"), "拼齐后整块没描环：能不能合成只剩按钮上一句话");
    assert.ok(/齐了/.test(row), "拼齐后标题还在说「还差第几块」");

    /* ③ 顺序按卡 id 定，不是每张都从左往右填；同一张卡同一枚数必须逐块复现 */
    const firstLit = (card) => {
        GAME.shards = { [card.id]: 1 };
        nodes["#collection-shard-list"].buf.length = 0;
        UI.renderCollection();
        const hit = /class="sp-piece[^"]*\bon\b[^"]*"[^>]*data-piece="(\d+)/.exec(list());
        assert.ok(hit, `${card.id} 一枚都没点亮：spOrder 与渲染对不上口径`);
        return hit[1];
    };
    assert.ok(purples.length >= 2, "样本里没有两张紫卡：这条量不到「顺序按卡走」");
    assert.ok(new Set(purples.slice(0, 4).map(firstLit)).size > 1,
        "前几张紫卡的第一块都落在同一格：顺序没读卡 id，十二张卡的拼图会长成一回事");
    GAME.shards = { [purples[0].id]: 2 };
    nodes["#collection-shard-list"].buf.length = 0;
    UI.renderCollection();
    const a = list().replace(/ sp-pop/g, "");   /* 动画类只报「这一枚刚点上」，不属于亮的形状 */
    nodes["#collection-shard-list"].buf.length = 0;
    UI.renderCollection();
    assert.strictEqual(list().replace(/ sp-pop/g, ""), a, "同一张卡同一枚数两次渲染不一样：亮的块读到了渲染顺序这类场外状态");

    /* ④ 两头对账：代价表里每一档，CSS 都得割得出同样多的块。
       注释里写着「sp-sm」不算数——先剥掉注释，否则这条护栏会被自己的说明喂饱 */
    const cssRules = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const cuts = {};
    (cssRules.match(/\.sp-cut-(\d+) \.sp-piece:nth-child\(\d+\)\s*\{\s*clip-path:/g) || [])
        .forEach((m) => { const n = /sp-cut-(\d+)/.exec(m)[1]; cuts[n] = (cuts[n] || 0) + 1; });
    ["blue", "purple", "orange"].forEach((t) => {
        const c = globalThis.SHARD_COST[t];
        assert.strictEqual(cuts[c], c, `代价 ${c} 枚这一档在 styles.css 里割不出 ${c} 块（实数 ${cuts[c] || 0}）：那头会退回一颗晶石`);
    });
    ["shard-puzzle", "sp-piece", "sp-soon", "sp-pop", "sp-ready", "sp-md", "sp-sm"].forEach((cls) => {
        assert.ok(cssRules.includes("." + cls), `ui.js 会发 .${cls}，styles.css 里却没有这条规则：拼图只剩没有样式的空壳`);
    });

    /* ⑤ 文案与代码互量：帮助与《游戏说明》那句「切下来的块」得真指着渲染里的东西 */
    const helpBlock = /id="modal-help"[\s\S]*?\n<\/div>/.exec(readSrc("index.html"));
    assert.ok(helpBlock, "「规则与机制」弹窗不见了");
    assert.ok(helpBlock[0].includes("切下来的块"),
        "帮助没交代碎片脸是卡面切下来的块：画法改了，文案还在讲一颗没主的晶石");
    assert.ok(readManual("docs/战斗与卡牌.md").includes("切下来的块"),
        "《游戏说明》里碎片还是旧那张脸：两处口径分家，玩家按说明书找不到图上的东西");
});
/* ---------- 🐾 它说过的话（2026-10-24）：图鉴只印玩家真听过的那几句 ----------
   尺有两层：① 听过没听过（读 GAME.mapState[*].heardBeasts，跨界取并集）；
   ② 这一张脸开不开得了这个口（会躲的没有点灯、不引路的没有引路）。
   两层任何一层塌了，玩家看到的都是「它说过我没听过的话」——那比没有这一栏更坏。 */
test("🐾 「听过的话」：只印真听过的那几句、只印这张脸真开得了口的那几格，脏账一个字不印", () => {
    const M = globalThis.GameMapData;
    const prevCheat = globalThis.GameCheat;
    globalThis.GameCheat = { isEnabled: () => false };
    const card = (key) => {
        const h = beastHtml();
        const at = h.indexOf('data-beast="' + key + '"');
        if (at < 0) return "";
        const next = h.indexOf('data-beast="', at + 10);
        return next < 0 ? h.slice(at) : h.slice(at, next);
    };
    const row = (key) => (card(key).match(/🐾 它说过的话[\s\S]*/) || [""])[0];
    try {
        seedBooks({ rat: "all", ox: "all" });
        GAME.mapState.rat.heardBeasts = {
            toad: { lamp: "🐸 灯在西南那三步", chest: "🐸 箱子在北面那五步", scout: "🐸 脚下这一格一格毒都不沾", guide: "🐸 石蟾压根不引路", nope: "野槽里的一句" },
            notabeast: { lamp: "名册里没有这张脸" }
        };
        GAME.mapState.ox.heardBeasts = {
            duck: { spook: "🦆 我让开半步", guide: "🦆 缺口在东北", lamp: "🦆 它请不动去点灯", chest: "🦆 水里也指不了箱子" },
            toad: { gamble: "🐸 猜拳那一局它输了", lamp: "🐸 牛界这句该被鼠界那句压住" }
        };
        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");

        /* ① 听过才印 */
        assert.ok(row("toad").includes("灯在西南那三步"), "鼠界听过的那句点灯没印出来：这一栏成了摆设");
        assert.ok(row("toad").includes("🌫 点灯"), "印了句子却没说是哪一类时机：玩家分不清这句是点灯还是蹲看");
        assert.ok(row("toad").includes("脚下这一格一格毒都不沾"), "蹲看那句没印");
        /* ② 这张脸开不了口的槽不印（石蟾不引路、野鹜不在陆上指路） */
        assert.ok(!row("toad").includes("石蟾压根不引路"), "不引路的脸却印了🧭 引路那一格：玩家会去堵它带路");
        assert.ok(!row("duck").includes("它请不动去点灯"), "会躲的那只印了🌫 点灯：八格之内根本请不动它");
        assert.ok(!row("duck").includes("水里也指不了箱子"), "水里的那只印了 📦 指箱：它连岸都上不来");
        assert.ok(row("toad").includes("箱子在北面那五步") && row("toad").includes("📦 指箱"),
            "灯空改指箱子那一句没印出来，或没标成 📦 指箱：玩家会把箱子当成灯去找");
        assert.ok(row("duck").includes("我让开半步") && row("duck").includes("缺口在东北"), "野鹜听过的两句（惊散／引路）没印全");
        /* 野槽与不存在的脸：一个字都不许进这一屏 */
        assert.ok(!row("toad").includes("野槽里的一句"), "五槽之外的键也印了出来");
        assert.ok(!beastHtml().includes("名册里没有这张脸"), "名册外的物种键混进了图鉴");
        /* 并集与「先听到的那句留下」：两界各有一句点灯时印先听到的那一句，各占不同槽时两句都印 */
        assert.ok(!row("toad").includes("牛界这句该被"), "后听到的那句顶掉了先听到的：这一栏该留最初的收据");
        assert.ok(row("toad").includes("猜拳那一局它输了"), "另一界听到的槽没并进来：跨界的收据被当成没听过");
        /* 「第一声在第几界」按章序算：牌面那一行要让玩家想起"在哪一界第一次撞见它说话" */
        assert.ok(row("toad").indexOf("🐾 它说过的话 · 第一声在第 1 界 · 子鼠") !== -1,
            "石蟾最早在鼠界开过口，第一声却没报成「第 1 界 · 子鼠」");
        assert.ok(row("duck").indexOf("🐾 它说过的话 · 第一声在第 2 界 · 丑牛") !== -1,
            "野鹜只在牛界开过口，第一声报错了界：这一行是拿来让玩家认路的");
        /* 没听过一句的脸：整块不印，不留六条「还没听过」的噪音 */
        assert.strictEqual(row("cat"), "", "一句没听过的脸也挂了这一栏：空壳比没有更吵");
        assert.ok(card("cat").length > 20, "cat 的卡面本身不见了：这一条的判据没对象");

        /* 键序不等于章序：对象里先写牛、后写鼠，第一声仍报鼠界 */
        const ms = seedBooks({ ox: "all", rat: "all" });
        assert.deepStrictEqual(Object.keys(ms).slice(0, 2), ["ox", "rat"], "这一条的前提没建起来：需要对象键序把牛写在鼠前面");
        ms.rat.heardBeasts = { toad: { lamp: "鼠界那句" } };
        ms.ox.heardBeasts = { toad: { chest: "牛界那句" } };
        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");
        assert.ok(row("toad").indexOf("🐾 它说过的话 · 第一声在第 1 界 · 子鼠") !== -1,
            "对象键序一翻就把牛界当成了第一声：存档的写序冒充了「第几界」");

        /* 原文照印，但只当文字：台词里带标签不许变成卡面结构 */
        GAME.mapState.rat.heardBeasts = { toad: { lamp: "<script>alert(1)</script> 一句脏话" } };
        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");
        assert.ok(!/<script>/.test(beastHtml()), "听过的话没转义：台词里带尖括号就能往图鉴里塞脚本");
        assert.ok(row("toad").includes("&lt;script&gt;"), "转义转过头了？那句原文一个字都看不出来");

        /* 脏账（整本不是对象）不许炸渲染 */
        GAME.mapState.rat.heardBeasts = "这一本被写成了字符串";
        GAME.mapState.ox.heardBeasts = [{ lamp: "数组也不是" }];
        UI.renderEnemyList(false);
        UI.setCodexBook("beasts");
        assert.ok(beastHtml().length > 200, "脏账一喂整档就空了：图鉴读这一本时没设护栏");
    } finally {
        globalThis.GameCheat = prevCheat;
        GAME.mapState = {};
    }
});

/* =========================================================
 * 🧩 刻文认得兽话（todo #99）：弹窗里那一行是"多出来的一行"，
 *    没听过时连位置都不许多占——默认档必须与改动前逐字相同。
 * ========================================================= */
test("🧩 刻文那一行：听过才画出来，没听过连位置都不占，且不许挤掉旁边几行", () => {
    const prevGet = document.getElementById;
    document.getElementById = (id) => (id === "modal-carve" ? { id } : null);
    const info = {
        title: "✂️ 锯倒这一棵？",
        body: "这条路绕 37 步，锯开只剩三步。",
        cost: "果林短锯是一次性的：用完它就躺在这棵树脚下。",
        tool: "果林短锯", yes: "✂️ 锯开"
    };
    const cls = (sel) => nodes[sel].classes;
    const txt = (sel) => nodes[sel].text || "";
    const clean = () => ["#carve-title", "#carve-body", "#carve-echo", "#carve-cost", "#carve-yes"]
        .forEach((k) => { delete nodes[k]; });
    try {
        /* ① 没听过：那一行空、且带 d-none —— 空 div 留在原处会顶出一段空白，那就是"现状变了" */
        clean();
        assert.strictEqual(UI.askCarve(info), true, "弹窗没接住这一问（#carve-echo 那条链断了）");
        assert.strictEqual(txt("#carve-echo"), "", "没听过兽话却往刻文那一行写了字");
        assert.ok(cls("#carve-echo").has("d-none"), "刻文那一行没藏起来：默认档多出一段空白");
        assert.strictEqual(txt("#carve-body"), info.body, "话皮本体被顶掉了");
        assert.strictEqual(txt("#carve-cost"), info.cost, "账句被顶掉了");
        assert.strictEqual(txt("#carve-yes"), info.yes, "按钮字被顶掉了");

        /* ② 听过：原文照登、d-none 摘掉，其余几行一个字不许动 */
        clean();
        const echo = " 树皮上那圈刻痕认得：🦊 赤狐先前念的是「往北数第七格有一道缺口」。";
        assert.strictEqual(UI.askCarve(Object.assign({}, info, { echo })), true);
        assert.strictEqual(txt("#carve-echo"), echo, "echo 传进来了却没照原样登出（这里不许拼第二遍）");
        assert.ok(!cls("#carve-echo").has("d-none"), "听过兽话但那一行还藏着：玩家永远看不见");
        assert.strictEqual(txt("#carve-body"), info.body, "多出一行却改了话皮本体");
        assert.strictEqual(txt("#carve-cost"), info.cost, "多出一行却改了账句");

        /* ③ 同一个 DOM 节点先亮后灭（连续锯两棵、中间那只换了界）：闸必须两头都落 */
        UI.askCarve(info);
        assert.strictEqual(txt("#carve-echo"), "", "上一界的 echo 留在这一界的弹窗里");
        assert.ok(cls("#carve-echo").has("d-none"), "echo 空了却没重新藏起来");
    } finally {
        document.getElementById = prevGet;
        clean();
    }
});

/* =========================================================
 * 组5（2026-11-04）· 卡牌管理面板三处：⚔️ 门槛写在脸面上 / ↩ 撤销这次重排 / 💎 差几枚写在钮上
 * 三条都是"渲染出来才算"的尺：桩里 nodeFor(sel) 会凭空造节点，所以每条都先把那格清掉再渲染，
 * 否则量到的只是上一条留下的旧内容（本项目撞过的" getter 与 setter 同体"那一类）。
 * ========================================================= */
test("⚔️ 开战门槛写在面板脸上：数从引擎现读、差几张跟着部署走、一张没解锁时这行整条不画", () => {
    const clean = () => { nodes["#deployed-floor"] = undefined; };
    const floor = () => (nodes["#deployed-floor"] ? nodes["#deployed-floor"].buf.join("") : "");

    /* ① 解锁 4 张（门槛=min(15,4)=4）、只摆 1 张：差 3 张，且这句得带着警告色 */
    GAME.unlockedCards = GAME.cardsAll.slice(0, 4);
    GAME.deployedCards = [GAME.unlockedCards[0]];
    assert.strictEqual(globalThis.minDeckSizeRequired(), 4, "用例的前提散了：引擎那头的门槛不是 4");
    clean(); UI.renderDeployed();
    let h = floor();
    assert.ok(h.includes(`开战门槛 ${globalThis.minDeckSizeRequired()} 张`),
        `门槛没报引擎现读的那个数（4）：${h}`);
    assert.ok(/还差 3 张/.test(h) && /text-danger/.test(h),
        `差几张没算或没挂警告色——它跟「已够」挤在同一屏小字里，不上色分不出来：${h}`);
    assert.ok(h.includes(`跟着解锁的卡数走，攒够 ${globalThis.DECK_SIZE_CAP} 张才封顶`), "门槛没到封顶数时没交代这数从哪来");
    assert.ok(!/已够/.test(h), "还差 3 张却说已够：判据写反了");
    /* 那句补位的话得是真的：引擎补的是🌟 永久卡的重复份（js/core/player.js 的 autoFillDeployed） */
    assert.ok(/永久卡的重复份/.test(h) && /进不了战斗/.test(h), "没把「补什么、补不满会怎样」说出口：只剩一个吓人的数字");

    /* ② 解锁超过封顶数：门槛钉在 DECK_SIZE_CAP，那句「跟着解锁走」不该再出现 */
    const CAP = globalThis.DECK_SIZE_CAP;
    assert.ok(Number.isInteger(CAP) && CAP > 0, "读不到引擎的封顶数：这一档的前提散了");
    GAME.unlockedCards = GAME.cardsAll.slice(0, CAP + 5);
    GAME.deployedCards = GAME.unlockedCards.slice(0, CAP);
    clean(); UI.renderDeployed();
    h = floor();
    assert.ok(h.includes(`开战门槛 ${CAP} 张`) && /已够/.test(h), `够数时没换成「已够」：${h}`);
    assert.ok(!/还差/.test(h), "张数够了还报还差：判据没跟着部署区走");
    assert.ok(!/跟着解锁的卡数走/.test(h), `已经封顶到 ${CAP} 还在说「跟着解锁的卡数走」：那句只在门槛<封顶数时成立`);

    /* ③ 只差一张时也得报得出来（从前这一档整块是隐形的，要等到开战才知道） */
    GAME.deployedCards = GAME.unlockedCards.slice(0, CAP - 1);
    clean(); UI.renderDeployed();
    assert.ok(/还差 1 张/.test(floor()), "差一张报不出来：那一档正是从前最看不出来的");

    /* ④ 一张都没解锁：门槛是 0，这行整条不画（"开战门槛 0 张"是空读数） */
    GAME.unlockedCards = []; GAME.deployedCards = [];
    clean(); UI.renderDeployed();
    assert.strictEqual(floor(), "", "没有卡的时候还硬写一行门槛 0 张：读数该闭嘴的时候得闭嘴");
});

test("↩ 撤销这次重排：🤖 覆盖前那一份原样放得回来，之后动过部署区这颗钮就自己消失", () => {
    const cls = () => (nodes["#undo-deploy"] ? nodes["#undo-deploy"].classes : new Set());
    const txt = () => (nodes["#undo-deploy"] && nodes["#undo-deploy"].text) || "";
    const hidden = () => cls().has("d-none");
    GAME.unlockedCards = GAME.cardsAll.slice(0, 20);
    const mine = GAME.unlockedCards.slice(0, 3);
    GAME.deployedCards = mine;

    /* ① 还没按过 🤖：这颗必须藏着——没发生过的事不许许诺一个撤销 */
    nodes["#undo-deploy"] = undefined;
    UI.renderDeployed();
    assert.ok(hidden(), "一进场就亮着「撤销这次重排」：这一手根本没做过");

    /* ② 按下去：整片覆盖确实发生了，那颗跟着亮，且宾语带覆盖前的真张数 */
    assert.strictEqual(UI.smartDeployDeck(), true, "🤖 那一手没跑成：后面的断言全成了摆设");
    assert.notStrictEqual(GAME.deployedCards, mine, "🤖 没有整片换掉数组：这份快照量的是空气");
    assert.ok(!hidden(), "覆盖完了撤销那颗还藏着：#8/#10 那笔账又回到只能重摆");
    assert.ok(/放回 3 张/.test(txt()), `钮上没写放回几张（该是覆盖前那 3 张）：${txt()}`);

    /* ③ 放回的是同一批实例，不是按 id 另造的副本。
          这里用不着 deepStrictEqual——它按属性递归比，`Object.assign({}, c)` 造出来的副本照样过，
          那条断言就成了摆设（写的时候以为自己在量引用，其实量的是内容）。引用只认 ===。 */
    assert.strictEqual(UI.undoDeploy(), true, "撤销没接住");
    assert.strictEqual(GAME.deployedCards.length, 3, "放回的不是三张");
    GAME.deployedCards.forEach((c, i) => assert.strictEqual(c, mine[i],
        `第 ${i} 枚不是覆盖前那一个对象：按 id 重造会顶掉入场动画与"上一眼见过"那本账，deepStrictEqual 看不出张冠李戴`));
    assert.ok(hidden(), "撤完这颗还亮着：同一份快照能兑第二次");
    assert.strictEqual(UI.undoDeploy(), false, "已兑过的快照又兑了一次");

    /* ④ 撤销之后 🤖 再排一次，然后手动加一张：这颗必须自己消失，而不是等点了才说不接 */
    assert.strictEqual(UI.smartDeployDeck(), true);
    const after = GAME.deployedCards.slice();
    GAME.deployedCards.push(GAME.cardsAll[7]);
    UI.renderDeployed();
    assert.ok(hidden(), "🤖 之后玩家自己加过一张，撤销那颗还亮着：一键下去会连那张一起抹掉");
    assert.strictEqual(UI.undoDeploy(), false, "当场这副已经和快照对不上了还肯放回");
    assert.deepStrictEqual(GAME.deployedCards, after.concat([GAME.cardsAll[7]]), "拒接撤销却顺手改了部署区");

    /* ⑤ 闸在按钮上：这一族六个动作共用同一把尺（计数钉在 tests/smartdeck.test.cjs），
          这里只额外认"撤销这一手也走 deckLocked"——它是改部署区的，不闸就是老 bug 的侧门 */
    const src = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    assert.ok(/\$\("#undo-deploy"\)\.on\("click", \(\) => \{\s*if \(deckLocked\(\)\) return;/.test(src),
        "↩ 那颗没走只读闸：战斗与剧情里照样改得动、却不进存档");
    assert.ok(/只在这一趟页面上有效/.test(fs.readFileSync(path.join(__dirname, "../index.html"), "utf8")),
        "页面上没说这份快照只活在这一趟：刷新就没了这件事得写在钮的悬浮里");
});

test("💎 差几枚写在钮上，不只活在悬浮里：没攒够说差额、攒够说价码、满 3 本不许谎报差额", () => {
    const cost = globalThis.SHARD_COST.purple;
    const card = GAME.cardsAll.find((c) => c.rarity === "purple" && c.id !== "liyue_bless");
    assert.ok(card, "牌表里没有紫卡：这一条量不到东西");
    const label = () => {
        const h = htmlSink.join("");
        const a = h.indexOf(`craft-btn" data-id="${card.id}"`);
        if (a < 0) return null;
        const gt = h.indexOf(">", a);
        const end = h.indexOf("</button>", gt);
        return h.slice(gt + 1, end);
    };
    const paint = (have, copies) => {
        GAME.battleActive = false;
        GAME.shards = {};
        GAME.unlockedCards = [];
        for (let i = 0; i < copies; i++) GAME.unlockedCards.push(Object.assign({}, card));
        if (have) GAME.shards[card.id] = have;
        htmlSink.length = 0;
        UI.renderCollection();
        return label();
    };

    /* ① 一枚没攒：差额=价码本身，两个方向都不用玩家自己做减法 */
    let t = paint(0, 1);
    assert.ok(t, "卡池里那张紫卡没画合成钮：下面几条量的是空气");
    assert.ok(t.includes(`差 ${cost} 枚`), `一枚都没攒时钮上没写差几枚：${t}`);
    assert.ok(t.includes(`合成【${U.escapeHtml(card.name)}】`), "差额写上了却把「合成的是哪张」顶掉了：两处读点各留一半");

    /* ② 攒到一半：这句从前只活在悬浮里（触屏与不悬浮的场合等于不承认） */
    t = paint(2, 1);
    assert.ok(t.includes(`差 ${cost - 2} 枚`), `攒到 2 枚没换成差额：${t}`);
    assert.ok(!t.includes(`· ${cost} 枚`), `还写着整档价码：${t}`);

    /* ③ 刚好攒够：回到价码本身，且这句必须"差"字消失——不然玩家以为还缺 */
    t = paint(cost, 1);
    assert.ok(t.includes(`· ${cost} 枚`), `够了却不报价码：${t}`);
    assert.ok(!/差 \d+ 枚/.test(t), `能点了还写「差几枚」：${t}`);

    /* ④ 满 3 本：它差的不是枚数，不许用差额冒充 */
    t = paint(cost, 3);
    assert.ok(!/差 \d+ 枚/.test(t), `已经 3 本却报「差 N 枚」：那颗灰的原因不是枚数：${t}`);

    /* 悬浮那句没被搬走，只是不再独占：搬空它等于把"每张卡只吃自己的碎片"这条口径一起删了 */
    paint(2, 1);
    const title = (() => {
        const m = new RegExp(`craft-btn"[^>]*data-id="${card.id}"[^>]*title="([^"]*)"`).exec(htmlSink.join(""));
        return m ? m[1] : "";
    })();
    assert.ok(/还差 \d+ 枚/.test(title) && /每张卡只吃自己的碎片/.test(title),
        `悬浮那句少了或改口径了：${title}`);

    /* 断言的牙齿：label 是从 `<button …>` 的 > 之后切到 </button> 之前，
       拿整段 html 直接 test "差 N 枚" 会被 title 那一头替它答上（同一条判据两头各答一次＝没牙） */
    const raw = htmlSink.join("");
    assert.ok(/title="[^"]*还差 \d+ 枚/.test(raw), "桩自检：这一段里 title 确实带着「还差 N 枚」，所以 label 那条才算真分开了两头");
});
