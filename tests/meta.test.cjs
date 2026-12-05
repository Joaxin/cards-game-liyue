/* =========================================================
 * 跨周目 meta 键测试（localStorage 打桩 + 真 save.js）
 * 覆盖：结局收集/已读进度活过 clearSave，脏数据不炸，写盘不重复
 * 运行：node --test tests/meta.test.cjs
 * ========================================================= */
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const store = new Map();
let writes = 0;
/* #19：把 setItem 打成「隐私模式/配额写满」，验旁路键的失败会不会像主存档那样把话说出口 */
let failWrites = false;
globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { if (failWrites) throw new Error("QuotaExceeded：测试桩"); writes++; store.set(k, String(v)); },
    removeItem: (k) => store.delete(k)
};

require(path.join(__dirname, "../js/core/state.js"));
const pushes = [];
globalThis.GameLog = { push: (msg, type, opts) => { pushes.push({ msg: String(msg), type, opts: opts || {} }); }, scoped() { return this } };
globalThis.GameFx = { dirty: () => {}, refreshAll: () => {} };
require(path.join(__dirname, "../js/save.js"));

const GameSave = globalThis.GameSave;
const C = globalThis.GameConst;
const GAME = globalThis.GAME;
const META = "liyue_meta";

beforeEach(() => {
    store.clear();
    writes = 0;
    GAME.player = { level: 1, hp: 10, hpMax: 10, mp: 0, mpMax: 0, perm: {}, statuses: {} };
    GAME.unlockedCards = []; GAME.deployedCards = [];
    GAME.stats = {}; GAME.mapState = {};
});

test("结局收集记在 meta 键，「再开一局」清空存档也抹不掉", () => {
    GameSave.markEnding("ending_a");
    assert.strictEqual(GameSave.seenEndingCount(), 1);
    GameSave.saveGame(true);
    GameSave.clearSave();
    assert.strictEqual(store.has(C.STORAGE_KEY), false, "存档键确实被清掉了");
    assert.strictEqual(GameSave.endingSeen("ending_a"), true, "结局收集不该跟着存档一起没了");
    GameSave.markEnding("ending_b");
    GameSave.markEnding("ending_c");
    assert.strictEqual(GameSave.seenEndingCount(), 3);
});

test("seenEndingCount 只数三种结局，脏 key 混进来也不虚增", () => {
    store.set(META, JSON.stringify({ endings: { ending_a: 1, ending_z: 1, nonsense: 1 } }));
    assert.strictEqual(GameSave.seenEndingCount(), 1);
    assert.strictEqual(GameSave.endingSeen("ending_a"), true);
});

test("meta 键是坏 JSON / 缺字段时按空处理，不抛异常", () => {
    store.set(META, "{这不是JSON");
    assert.strictEqual(GameSave.seenEndingCount(), 0);
    assert.strictEqual(GameSave.endingSeen("ending_a"), false);
    assert.strictEqual(GameSave.metaReadCount(), 0);
    store.set(META, JSON.stringify({ endings: "不是对象", readNodes: null }));
    assert.strictEqual(GameSave.seenEndingCount(), 0);
    assert.strictEqual(GameSave.metaReadCount(), 0);
});

test("已读进度只在出现新节点时写盘，重复推进不反复落盘", () => {
    GameSave.markNodesRead(["rat_chapter", "rat_defeat"]);
    const after = writes;
    assert.strictEqual(GameSave.metaReadCount(), 2);
    GameSave.markNodesRead(["rat_chapter"]);
    assert.strictEqual(writes, after, "全已知的节点再标记一次，不该多写一次盘");
    GameSave.markNodesRead(["rat_chapter", "ox_chapter"]);
    assert.strictEqual(writes, after + 1, "含新节点时写一次");
    assert.strictEqual(GameSave.metaReadCount(), 3);
    assert.strictEqual(GameSave.nodeRead("ox_chapter"), true);
    assert.strictEqual(GameSave.nodeRead("never_seen"), false);
});

test("空入参与空 store：只读不记，一律返回 0 而不抛异常", () => {
    /* HAS_LS 在 load 时就定死了，这里测的是「无数据」而非「无 localStorage」 */
    store.clear();
    GameSave.markNodesRead([]);
    GameSave.markNodesRead(null);
    GameSave.markEnding("");
    assert.strictEqual(GameSave.seenEndingCount(), 0);
    assert.strictEqual(GameSave.metaReadCount(), 0);
});

test("通关计数与结局收集各存各的键，互不覆盖", () => {
    GameSave.markEnding("ending_a");
    const n = GameSave.bumpNg();
    assert.strictEqual(n, 1);
    assert.strictEqual(GameSave.readNg(), 1);
    assert.strictEqual(GameSave.seenEndingCount(), 1);
    store.set("liyue_ng", "{坏档");
    assert.strictEqual(GameSave.readNg(), 0, "NG 键读坏了按 0 次算");
    assert.strictEqual(GameSave.seenEndingCount(), 1, "但不能连累结局记录");
});

/* ---------- #19：旁路键写失败要说出口 ----------
   从前 meta（结局/已读）与传承（NG+ 计数）写挂时 catch 里一句 /* ignore *／ 全吞：
   隐私模式或配额满，主存档会喊「保存失败」，这两本跨周目的账却死得无声无息。
   口径对齐全家：「保存失败：…」danger + toast；每类一页只报一次（markNodesRead 随剧情反复敲盘）。 */
test("#19 meta/传承写挂：同一口径把话说出口，每类只报一次，且绝不抛给调用方", () => {
    pushes.length = 0;
    failWrites = true;
    assert.doesNotThrow(() => GameSave.markNodesRead(["rat_chapter"]));
    assert.doesNotThrow(() => GameSave.markNodesRead(["ox_chapter"]));     // 又一段新剧情：同类不许再轰一次
    assert.doesNotThrow(() => GameSave.markEnding("ending_a"));           // 结局与已读同走 writeMeta：同一类
    assert.doesNotThrow(() => GameSave.bumpNg());
    assert.doesNotThrow(() => GameSave.bumpNg());                         // 传承自己也只报一次
    failWrites = false;
    const fails = pushes.filter((p) => /^保存失败：/.test(p.msg));
    assert.strictEqual(fails.length, 2, "该正好两类各一句：" + JSON.stringify(fails.map((p) => p.msg)));
    assert.ok(fails.some((p) => /meta/.test(p.msg) && /结局|已读/.test(p.msg)),
        "meta 那句没报清丢的是哪本账（结局收集/已读剧情）：" + JSON.stringify(fails.map((p) => p.msg)));
    assert.ok(fails.some((p) => /传承|通关计数/.test(p.msg)),
        "传承那句没报清丢的是 NG+ 通关计数：" + JSON.stringify(fails.map((p) => p.msg)));
    fails.forEach((p) => {
        assert.strictEqual(p.type, "danger", "必须被看见的拒绝按主存档同族用 danger");
        assert.strictEqual(p.opts.toast, true, "静默失败只有进了日志框还是没人看见：要 toast");
        assert.ok(/QuotaExceeded/.test(p.msg), "要把底层原因带出来，别让玩家猜");
    });
    /* 失败的写不改内存、不污染账：盘上没落进去，读出来就不该装作落了 */
    assert.strictEqual(GameSave.metaReadCount(), 0, "写挂的已读进度被记进了内存账：下次读盘会露馅");
    assert.strictEqual(GameSave.readNg(), 0, "写挂的传承不该凭空+1");
    /* 恢复后一切照旧：失败不锁死后续写盘 */
    GameSave.markNodesRead(["rat_chapter"]);
    assert.strictEqual(GameSave.metaReadCount(), 1, "setItem 恢复后 meta 写不回去了：sideFail 不该吃掉行为");
});
