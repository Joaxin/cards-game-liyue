const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const UI = fs.readFileSync(path.join(ROOT, "js/ui.js"), "utf8");
const HTML = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const CSS = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
const HINT_KEY = "liyue_first_run_hints_v1";
const UI_OPTS_KEY = "liyue_ui_opts";
const FOCUS_HINT_KEY = "liyue_focus_hint_v1";
const start = UI.indexOf("    const uiOpts =");
const end = UI.indexOf("    const est =", start);
assert.ok(start >= 0 && end > start, "取不到提示状态机真源码");
const HINT_SOURCE = UI.slice(start, end);
const optionLines = UI.split("\n").filter((line) => line.includes('$("#opt-first-run-hints").on("change"'));
assert.strictEqual(optionLines.length, 1, "首次提示总开关必须恰好有一个 change 接线");

function storage(initial) {
    const data = new Map(Object.entries(initial || {}));
    return {
        getItem: (key) => (data.has(key) ? data.get(key) : null),
        setItem: (key, value) => data.set(key, String(value)),
        removeItem: (key) => data.delete(key),
        json: (key) => JSON.parse(data.get(key)),
        has: (key) => data.has(key)
    };
}

function hintWorld(options) {
    const opts = options || {};
    const store = opts.storage || storage();
    const nodes = {};
    for (const id of ["first-run-hint", "first-run-title", "first-run-text", "first-run-close", "opt-first-run-hints"]) {
        nodes[id] = {
            id,
            classes: new Set(id === "first-run-hint" ? ["d-none"] : []),
            attrs: {},
            textContent: "",
            listeners: {},
            addEventListener(type, fn) { this.listeners[type] = fn; }
        };
    }
    function $(selector) {
        const id = String(selector).replace(/^#/, "");
        const node = nodes[id];
        if (!node) return { length: 0, on() { return this; } };
        const api = {
            length: 1,
            on: (type, fn) => { node.listeners[type] = fn; return api; },
            addClass: (name) => { node.classes.add(name); return api; },
            removeClass: (name) => { node.classes.delete(name); return api; },
            attr: (key, value) => {
                if (value === undefined) return node.attrs[key];
                node.attrs[key] = value;
                return api;
            },
            removeAttr: (key) => { delete node.attrs[key]; return api; },
            text: (value) => {
                if (value === undefined) return node.textContent;
                node.textContent = String(value);
                return api;
            }
        };
        return api;
    }
    const modal = { open: false };
    const document = {
        querySelector: (selector) => (selector === ".modal.show" && modal.open ? {} : null),
        getElementById: (id) => nodes[id] || null
    };
    const GAME = {
        player: { level: 1, exp: 0 },
        stats: { wins: 0, losses: 0, kills: 0, escapes: 0, packsCleared: 0 },
        mapState: {}, bag: {}, shards: {}, deadUniques: [], chapterProgress: 0,
        chapterIndex: 1, rewardPity: 0, battleActive: false, phase: "map", playedThisTurn: 0, busy: false, turn: 1
    };
    const root = {
        currentChapterIndex: () => GAME.chapterIndex,
        GameSave: { readNg: () => opts.ng || 0 },
        GameMap: { enabled: () => opts.mapEnabled !== false, isMapVisible: () => opts.mapVisible !== false },
        hasFocusableCard: () => opts.focusable !== false,
        StoryState: { isPlaying: false }
    };
    const run = new Function("GAME", "root", "document", "localStorage", "$",
        `${HINT_SOURCE}\nreturn { hints: root.GameHints, uiOpts, saveUiOpts, syncHints, dismissFocusHint };`);
    const controller = run(GAME, root, document, store, $);
    if (!opts.deferStart) controller.hints.start();
    return { GAME, root, uiOpts: controller.uiOpts, controller, store, nodes, modal, document, $, dismissFocusHint: controller.dismissFocusHint };
}

function visible(world) {
    return !world.nodes["first-run-hint"].classes.has("d-none");
}

function currentHint(world) {
    return world.nodes["first-run-hint"].attrs["data-hint"] || null;
}

function setOption(world, checked) {
    const apply = new Function("uiOpts", "saveUiOpts", "syncHints", "$",
        `return function () { ${optionLines[0]} };`)(world.uiOpts, world.controller.saveUiOpts, world.controller.syncHints, world.$);
    apply.call({ checked });
    const handler = world.nodes["opt-first-run-hints"].listeners.change;
    assert.strictEqual(typeof handler, "function", "总开关没有真正绑定 change 回调");
    handler.call({ checked });
}

function clickClose(world) {
    let prevented = false;
    let stopped = false;
    world.nodes["first-run-close"].listeners.click({
        preventDefault() { prevented = true; },
        stopPropagation() { stopped = true; }
    });
    return { prevented, stopped };
}

test("首次提示走完移动→选牌→结束回合，× 关闭整组且不拦截事件", () => {
    const world = hintWorld();
    world.controller.syncHints();
    assert.strictEqual(visible(world), true);
    assert.strictEqual(currentHint(world), "move");

    world.controller.hints.onMapMoved();
    world.controller.syncHints();
    assert.strictEqual(visible(world), false, "移动后不该继续挡在地图上");
    assert.deepStrictEqual(world.store.json(HINT_KEY), { step: 1, done: false });

    world.GAME.battleActive = true;
    world.GAME.phase = "player";
    world.controller.syncHints();
    assert.strictEqual(currentHint(world), "card");

    world.GAME.playedThisTurn = 1;
    world.controller.syncHints();
    assert.strictEqual(currentHint(world), "turn");
    assert.deepStrictEqual(world.store.json(HINT_KEY), { step: 2, done: false });

    const event = clickClose(world);
    assert.deepStrictEqual(event, { prevented: true, stopped: true });
    assert.strictEqual(visible(world), false);
    assert.deepStrictEqual(world.store.json(HINT_KEY), { step: 3, done: true });
    world.controller.syncHints();
    assert.strictEqual(visible(world), false, "关闭整组后同一条提示又回来了");
    world.GAME.turn = 2;
    world.controller.syncHints();
    assert.strictEqual(currentHint(world), "focus", "下一回合仍不告诉玩家有凝神入口");
});

test("第一张牌直接清场也会记下进度，下一场出牌前不抢播结束回合", () => {
    const world = hintWorld();
    world.controller.hints.onMapMoved();
    world.GAME.battleActive = true;
    world.GAME.phase = "player";
    world.controller.syncHints();
    assert.strictEqual(currentHint(world), "card");

    world.GAME.playedThisTurn = 1;
    world.GAME.battleActive = false;
    world.GAME.phase = "victory";
    world.controller.syncHints();
    assert.strictEqual(visible(world), false);
    assert.deepStrictEqual(world.store.json(HINT_KEY), { step: 2, done: false });

    world.GAME.battleActive = true;
    world.GAME.phase = "player";
    world.GAME.playedThisTurn = 0;
    world.controller.syncHints();
    assert.strictEqual(visible(world), false, "新一场还没出牌就催结束回合");
    world.GAME.playedThisTurn = 1;
    world.controller.syncHints();
    assert.strictEqual(currentHint(world), "turn");
});

test("总开关真接线：关闭即隐藏并持久化，重载仍保持关闭", () => {
    const world = hintWorld();
    world.controller.syncHints();
    assert.strictEqual(visible(world), true);
    setOption(world, false);
    assert.strictEqual(world.uiOpts.firstRunHints, false);
    assert.strictEqual(visible(world), false);
    assert.strictEqual(world.store.json(UI_OPTS_KEY).firstRunHints, false);

    const reloaded = hintWorld({ storage: world.store });
    reloaded.controller.syncHints();
    assert.strictEqual(reloaded.uiOpts.firstRunHints, false);
    assert.strictEqual(visible(reloaded), false);
    setOption(reloaded, true);
    reloaded.controller.syncHints();
    assert.strictEqual(visible(reloaded), true);
});

test("剧情与弹窗只暂时收起提示，关闭后恢复当前那一条", () => {
    const world = hintWorld();
    world.controller.syncHints();
    world.modal.open = true;
    world.controller.syncHints();
    assert.strictEqual(visible(world), false);
    world.modal.open = false;
    world.controller.syncHints();
    assert.strictEqual(currentHint(world), "move");
    world.root.StoryState.isPlaying = true;
    world.controller.syncHints();
    assert.strictEqual(visible(world), false);
    world.root.StoryState.isPlaying = false;
    world.controller.syncHints();
    assert.strictEqual(currentHint(world), "move");

    world.controller.hints.onMapMoved();
    world.GAME.battleActive = true;
    world.GAME.phase = "player";
    world.controller.syncHints();
    assert.strictEqual(currentHint(world), "card");
    world.modal.open = true;
    world.controller.syncHints();
    assert.strictEqual(visible(world), false, "弹窗打开时选牌提示仍盖在战斗上");
    world.modal.open = false;
    world.root.StoryState.isPlaying = true;
    world.controller.syncHints();
    assert.strictEqual(visible(world), false, "剧情播放时选牌提示仍盖在战斗上");
    world.root.StoryState.isPlaying = false;
    world.controller.syncHints();
    assert.strictEqual(currentHint(world), "card");
});

test("有进度、跨章或 NG+ 的老玩家不再补播旧三步提示", () => {
    const cases = [
        (w) => { w.GAME.stats.wins = 1; },
        (w) => { w.GAME.stats.losses = 1; },
        (w) => { w.GAME.player.exp = 1; },
        (w) => { w.GAME.chapterIndex = 2; },
        (w) => { w.GAME.mapState.rat = { kills: 1 }; },
        (w) => { w.GAME.mapState.rat = { cleared: ["rat_normal_1"] }; },
        (w) => { w.GAME.bag.herb = 1; },
        (w) => { w.GAME.shards.blue = 1; },
        (w) => { w.GAME.deadUniques = ["rat_prince"]; },
        (w) => { w.GAME.rewardPity = 1; }
    ];
    for (const mutate of cases) {
        const world = hintWorld({ deferStart: true });
        mutate(world);
        world.controller.hints.start();
        world.controller.syncHints();
        assert.strictEqual(visible(world), false, "老玩家场景仍补播旧三步提示");
    }
    const ng = hintWorld({ ng: 1, deferStart: true });
    ng.controller.syncHints();
    assert.strictEqual(visible(ng), false, "NG+ 仍补播旧三步提示");

    const veteran = hintWorld({ deferStart: true });
    veteran.GAME.stats.wins = 1;
    veteran.GAME.battleActive = true;
    veteran.GAME.phase = "player";
    veteran.controller.hints.start();
    veteran.controller.syncHints();
    assert.strictEqual(currentHint(veteran), "focus", "老玩家战斗中仍应看到独立的一行凝神提示");
});

test("提示进度独立持久化：中途离开从选牌继续，完成后重载不再出现", () => {
    const mid = storage({ [HINT_KEY]: JSON.stringify({ step: 1, done: false }) });
    const world = hintWorld({ storage: mid });
    world.GAME.battleActive = true;
    world.GAME.phase = "player";
    world.controller.syncHints();
    assert.strictEqual(currentHint(world), "card");

    world.controller.hints.dismiss();
    const done = hintWorld({ storage: mid });
    done.controller.syncHints();
    assert.strictEqual(visible(done), false);
    assert.strictEqual(mid.json(HINT_KEY).done, true);
});

test("结束回合按钮先收掉提示，再走真实回合入口", () => {
    const world = hintWorld();
    world.controller.hints.onMapMoved();
    world.GAME.battleActive = true;
    world.GAME.phase = "player";
    world.controller.syncHints();
    const start = UI.indexOf('$("#btn-end-turn").on("click"');
    const end = UI.indexOf("        });", start);
    assert.ok(start >= 0 && end > start, "取不到真实结束回合按钮接线");
    let handler = null;
    let ended = 0;
    const $ = (selector) => {
        assert.strictEqual(selector, "#btn-end-turn");
        return { on(event, fn) { assert.strictEqual(event, "click"); handler = fn; } };
    };
    const root = { GameHints: world.controller.hints, endPlayerTurn() { ended++; } };
    new Function("$", "root", UI.slice(start, end + "        });".length))($, root);
    assert.strictEqual(typeof handler, "function");
    handler();
    assert.strictEqual(ended, 1);
    assert.strictEqual(visible(world), false);
    assert.strictEqual(world.store.json(HINT_KEY).done, true);
});

test("凝神只播一行可关闭提示：独立持久化，关闭不重写旧三步进度", () => {
    const store = storage({ [HINT_KEY]: JSON.stringify({ step: 3, done: true }) });
    const world = hintWorld({ storage: store });
    world.GAME.battleActive = true;
    world.GAME.phase = "player";
    world.controller.syncHints();
    assert.strictEqual(visible(world), true);
    assert.strictEqual(currentHint(world), "focus");
    assert.strictEqual(world.nodes["first-run-title"].textContent, "留一张后手");
    assert.match(world.nodes["first-run-text"].textContent, /本回合先不用，下回合少摸 1 张，这张牌首次打出少 1 费/);

    clickClose(world);
    assert.strictEqual(visible(world), false);
    assert.strictEqual(store.getItem(FOCUS_HINT_KEY), "1");
    assert.deepStrictEqual(store.json(HINT_KEY), { step: 3, done: true }, "关闭凝神提示改写了旧教程账");
    world.controller.syncHints();
    assert.strictEqual(visible(world), false, "同一次战斗又催了一遍凝神");

    const reloaded = hintWorld({ storage: store });
    reloaded.GAME.battleActive = true;
    reloaded.GAME.phase = "player";
    reloaded.controller.syncHints();
    assert.strictEqual(visible(reloaded), false, "重载后凝神提示又回来了");
});

test("凝神提示服从总开关、无可用牌与结算状态，不抢播尚未完成的三步提示", () => {
    const store = storage({ [HINT_KEY]: JSON.stringify({ step: 3, done: true }) });
    const world = hintWorld({ storage: store });
    world.GAME.battleActive = true;
    world.GAME.phase = "player";
    world.controller.syncHints();
    assert.strictEqual(currentHint(world), "focus");
    setOption(world, false);
    assert.strictEqual(visible(world), false);
    setOption(world, true);
    assert.strictEqual(currentHint(world), "focus");
    world.GAME.busy = true;
    world.controller.syncHints();
    assert.strictEqual(visible(world), false, "结算中仍盖着战斗界面");
    world.GAME.busy = false;
    world.root.hasFocusableCard = () => false;
    world.controller.syncHints();
    assert.strictEqual(visible(world), false, "没有可凝神的牌仍催玩家凝神");

    const learning = hintWorld();
    learning.GAME.battleActive = true;
    learning.GAME.phase = "player";
    learning.controller.syncHints();
    assert.strictEqual(currentHint(learning), "card", "旧三步提示未完成就被凝神提示顶掉");
});

test("提示入口、总开关回灌和非阻塞样式都落在真实页面资产上", () => {
    assert.match(HTML, /id="first-run-hint"[^>]*class="first-run-hint d-none"[^>]*role="status"/);
    assert.match(HTML, /id="first-run-close"[^>]*aria-label="关闭首次操作提示"/);
    assert.match(HTML, /id="opt-first-run-hints"\s+checked/);
    assert.ok(UI.includes('$("#opt-first-run-hints").prop("checked", uiOpts.firstRunHints);'), "设置没有回灌总开关");
    assert.ok(UI.includes("if (root.GameHints) root.GameHints.start();"), "初始化没有判定新玩家");
    const panel = CSS.match(/\.first-run-hint\s*\{[^}]*\}/);
    const close = CSS.match(/#first-run-close\s*\{[^}]*\}/);
    assert.ok(panel && /pointer-events:\s*none/.test(panel[0]), "提示层会挡住移动或出牌");
    assert.ok(close && /pointer-events:\s*auto/.test(close[0]), "关闭按钮也被提示层禁止点击");
});
