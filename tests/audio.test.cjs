/* =========================================================
 * audio.test.cjs — 音频层守卫：精选 8-bit 音效 + 芯片 BGM 音序器
 *
 * 覆盖 2026-10-15 一批：
 *  [sfx] 九个新音效真的有声（录音桩 AudioContext 实跑音色配方，不是查字符串）
 *  [sfx] unlock 旧漏洞：gamemap 早就调 sfx("unlock") 而 VOICES 无此音→一直静音，补上并锁死
 *  [sfx] 未知名静默不抛（音频异常绝不影响战斗）
 *  [bgm] 四主题 + 开关契约 + lookahead 音序器真的排得出音符（步进/主旋律/贝斯/鼓点）
 *  [bgm] 无 AudioContext 的 node 环境全链路静默 no-op（子进程实证，绝不抛错）
 *  [接线] index.html/ui.js/battle.js/gamemap.js/npctalk.js 的调用点与开关默认值
 *
 * 运行：node --test tests/audio.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/* ---------- 录音桩 AudioContext：记下每个被 start 的振荡器/噪声源 ---------- */
function makeStubCtx() {
    const started = [];
    let now = 0;
    const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
    const gain = () => ({ gain: param(), connect() {}, disconnect() {} });
    const ctx = {
        state: "running",
        sampleRate: 8000,
        destination: {},
        resume() { return Promise.resolve(); },
        createGain: gain,
        createOscillator() {
            return {
                type: "", frequency: param(), connect() {}, disconnect() {},
                start() { started.push({ kind: "osc" }); }, stop() {}
            };
        },
        createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) }; },
        createBufferSource() {
            return { buffer: null, connect() {}, disconnect() {}, start() { started.push({ kind: "noise" }); } };
        },
        createBiquadFilter() { return { type: "", frequency: param(), connect() {}, disconnect() {} }; }
    };
    Object.defineProperty(ctx, "currentTime", { get: () => now, configurable: true });
    return { ctx, started, advance: (s) => { now += s; } };
}

/* ---------- 接线：桩 AudioContext 必须在 require 之前就位（惰性创建只看当下） ---------- */
const stub = makeStubCtx();
globalThis.AudioContext = function () { return stub.ctx; };
require(path.join(ROOT, "js/sfx.js"));
require(path.join(ROOT, "js/bgm.js"));

const GameSfx = globalThis.GameSfx;
const GameBgm = globalThis.GameBgm;

test("sfx：九个新音效逐个实跑，都真的调度了发声体", () => {
    assert.ok(GameSfx, "GameSfx 未挂上 globalThis");
    const fresh = ["turn", "enemyTurn", "enemyCast", "deny", "chest", "rest", "fish", "quest", "unlock"];
    fresh.forEach((name) => {
        const before = stub.started.length;
        GameSfx.play(name);                       /* 每个名字首次播放，不撞 40ms 同名节流 */
        assert.ok(stub.started.length > before, `音效 ${name} 没有发出任何声音——VOICES 里缺配方或 DIRECT 没映射`);
    });
});

test("sfx：atkUpFlat（蛮力号令的固定攻击增益）能发声——它不在 STATUS_INFO 里，靠 DIRECT 点名归 buff", () => {
    const before = stub.started.length;
    GameSfx.play("atkUpFlat");
    assert.ok(stub.started.length > before, "atkUpFlat 静音了：DIRECT 里的 buff 映射被删，或 buff 配方丢了");
});

test("sfx：挡下/净化两条新映射各有声，挥击与死别名刻意静音", () => {
    /* 40ms 同音色节流会吃掉连发：本条先把时钟推后一秒，量的是"名字→音色"的映射，不是节流 */
    const realNow = Date.now;
    Date.now = () => realNow() + 5000;
    try {
        let before = stub.started.length;
        GameSfx.play("blocked");
        assert.ok(stub.started.length > before, "blocked 静音了：DIRECT 里指给 shield 的映射被删，或 shield 配方丢了");
        before = stub.started.length;
        GameSfx.play("cleanse");
        assert.ok(stub.started.length > before, "cleanse 静音了：DIRECT 里指给 buff 的映射被删");
        before = stub.started.length;
        GameSfx.play("strike");
        assert.strictEqual(stub.started.length, before,
            "strike 发声了：它和随后那记 hit 同帧，占了音色会让真正的打击声被节流吃掉（挥击只该看得见、不该听见）");
        before = stub.started.length;
        GameSfx.play("card_support");
        GameSfx.play("card_trap");
        assert.strictEqual(stub.started.length, before,
            "card_support/card_trap 又发声了：导入器把牌型锁死在 attack/defense/skill，这两个别名永远不可能被喊到，属于死码");
    } finally { Date.now = realNow; }
});

test("sfx：未知名静默返回，不抛异常（音频层绝不能反噬战斗）", () => {
    assert.doesNotThrow(() => GameSfx.play("完全不存在的声音"));
    assert.doesNotThrow(() => GameSfx.play(null));
    assert.doesNotThrow(() => GameSfx.play(""));
});

test("bgm：四主题齐备，默认关；开开关按当下情境自动起", () => {
    assert.deepStrictEqual(GameBgm.themes(), ["menu", "map", "battle", "boss"]);
    assert.strictEqual(GameBgm.isEnabled(), false, "BGM 必须默认关（设置项约定）");
    GameBgm.setEnabled(true);
    assert.strictEqual(GameBgm.isEnabled(), true);
    GameBgm.setEnabled(false);
    assert.strictEqual(GameBgm.isEnabled(), false);
});

test("bgm：lookahead 音序器排得出音符——主旋律(方波)/贝斯(三角)/鼓点(噪声)都进场", async () => {
    /* 测试环境无 GAME/GameMap：setEnabled(true) 按 boot 态（地图未开）自动起 menu 曲 */
    GameBgm.setEnabled(true);
    const tick = () => new Promise((r) => setTimeout(r, 30));
    await tick();
    stub.advance(0.5);                            /* 时钟往前推，lookahead 窗口持续填料 */
    await tick();
    stub.advance(0.5);
    await tick();
    const kinds = new Set(stub.started.map((s) => s.kind));
    assert.ok(stub.started.length >= 6, `音序器几乎没排上音符（${stub.started.length} 个发声体）`);
    assert.ok(kinds.has("osc"), "旋律/贝斯振荡器没有排上");
    assert.ok(kinds.has("noise"), "鼓点噪声没有排上");
    /* 同一主题重复 play 不重启（地图每次 show 都从头放会逼死玩家）——不抛且继续排 */
    assert.doesNotThrow(() => GameBgm.play("menu"));
    await tick();
    assert.ok(stub.started.length >= 6);
    /* 切 map 曲：不同主题真的换表续排 */
    assert.doesNotThrow(() => GameBgm.play("map"));
    stub.advance(0.5);
    await tick();
    assert.ok(stub.started.length >= 9, "切到 map 曲后没有继续排音符");
    GameBgm.stop();
    const frozen = stub.started.length;
    await tick();
    assert.strictEqual(stub.started.length, frozen, "stop 之后音序器还在排音符");
});

test("bgm：无 AudioContext 的 node 环境全链路静默 no-op（子进程实证）", () => {
    /* sfx/bgm 在 require 期不碰 window；play 走 ensure()→null 直接返回。 */
    const script = `
        require(${JSON.stringify(path.join(ROOT, "js/sfx.js"))});
        require(${JSON.stringify(path.join(ROOT, "js/bgm.js"))});
        GameBgm.setEnabled(true);
        GameBgm.play("map");
        GameBgm.play("battle");
        GameBgm.play("boss");
        GameBgm.play("menu");
        GameSfx.play("unlock");
        GameSfx.play("quest");
        GameBgm.setEnabled(false);
        GameBgm.stop();
        console.log("OK enabled=" + GameBgm.isEnabled() + " themes=" + GameBgm.themes().join(","));
    `;
    const r = spawnSync(process.execPath, ["-e", script], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, `子进程退出码非 0：${r.stderr}`);
    assert.match(r.stdout, /OK enabled=false themes=menu,map,battle,boss/);
});

/* ---------- 以下为文本级接线守卫：调用点、开关默认值、加载顺序 ---------- */
const html = read("index.html");
const ui = read("js/ui.js");
const battle = read("js/core/battle.js");
const gamemap = read("js/map/gamemap.js");
const npctalk = read("js/map/npctalk.js");
const sfxSrc = read("js/sfx.js");

test("接线：index.html 挂上 bgm.js 与 🎵 开关，加载顺序 sfx → bgm → main", () => {
    assert.match(html, /<script src="js\/bgm\.js\?v=\d{8}[a-z]?"\s*>/, "index.html 缺 js/bgm.js 脚本标签");
    assert.match(html, /id="opt-bgm"/, "index.html 缺 #opt-bgm 复选框");
    const iSfx = html.indexOf("js/sfx.js");
    const iBgm = html.indexOf("js/bgm.js");
    const iMain = html.indexOf("js/main.js");
    assert.ok(iSfx >= 0 && iBgm > iSfx && iMain > iBgm, "bgm.js 必须在 sfx.js 之后、main.js 之前加载（复用同一 AudioContext）");
});

test("接线：menu 菜单曲的起播点——boot/剧情视图起、战斗中不抢、手势前拿不到 ctx 有 kick 续播", () => {
    const bgmSrc = read("js/bgm.js");
    assert.match(bgmSrc, /isMapVisible\(\)\)\s*\?\s*"map"\s*:\s*"menu"/,
        "setEnabled 自动起曲没按「地图已开?探索曲:菜单曲」分情境");
    assert.match(bgmSrc, /addEventListener\(ev, kick, \{ once: true \}\)/,
        "缺首个用户手势的 kick 续播——boot 时 enable 拿不到 ctx，曲永远不起");
    assert.match(ui, /if \(!inBattle && root\.GameBgm\) root\.GameBgm\.play\("menu"\)/,
        "切剧情视图没起 menu 曲（或缺 !inBattle 护栏，会抢战斗曲）");
});

test("接线：ui.js 的 BGM 开关四件套——默认关 / 持久化键 / change / 读入与应用同步", () => {
    assert.match(ui, /bgm:\s*false/, "uiOpts.bgm 必须默认 false");
    assert.match(ui, /"bgm"/, "uiOpts 持久化键清单里缺 bgm（刷新后选择不记忆）");
    assert.match(ui, /\$\("#opt-bgm"\)\.on\("change"/, "#opt-bgm 没绑 change");
    assert.match(ui, /GameBgm\.setEnabled\(this\.checked\)/, "change 回调没把状态喂给 GameBgm");
    assert.match(ui, /\$\("#opt-bgm"\)\.prop\("checked", uiOpts\.bgm\)/, "读档后没把 bgm 选择同步回复选框");
    assert.match(ui, /if \(root\.GameBgm\) root\.GameBgm\.setEnabled\(uiOpts\.bgm\)/, "应用选项时没同步 BGM 开关");
});

test("接线：战斗事件的新音效与 BGM 情境切换", () => {
    assert.match(battle, /GameSfx\.play\("turn"\)/, "玩家回合没有 turn 提示音");
    assert.match(battle, /GameSfx\.play\("enemyTurn"\)/, "敌方回合没有 enemyTurn 提示音");
    assert.match(battle, /GameSfx\.play\("enemyCast"\)/, "敌人读条施法没有 enemyCast 提示音");
    assert.match(battle, /GameBgm\.play\(GAME\.enemies\.some\([\s\S]*?\)\s*\?\s*"boss"\s*:\s*"battle"\)/,
        "开战没按场上有没有王子/公主/王切 boss/battle 曲");
    assert.match(battle, /GameBgm\.play\("map"\)/, "战斗收束没切回探索曲");
});

test("接线：地图里程碑音效（钓鱼/宝箱/歇脚）与进图起探索曲", () => {
    assert.match(gamemap, /sfx\("fish"\)/, "钓鱼咬钩没有 fish 音");
    assert.match(gamemap, /e\.kind === "chest" \? "chest" : e\.kind === "shrine" \? "rest" : "pick"/,
        "宝箱/歇脚没有换成 chest/rest 音");
    assert.match(gamemap, /GameBgm\.play\("map"\)/, "地图 show 没起探索曲");
});

test("接线：委托复命 quest 音 + unlock 旧静音漏洞已补", () => {
    assert.match(npctalk, /GameSfx\.play\("quest"\)/, "委托完成没有 quest 音");
    assert.match(gamemap, /sfx\("unlock"\)/, "gamemap 的 unlock 调用点不见了？");
    assert.match(sfxSrc, /^\s*unlock:\s*function/m, "VOICES 里仍没有 unlock 配方——gamemap 调了会一直静音");
    assert.match(sfxSrc, /unlock:\s*"unlock"/, "DIRECT 映射里缺 unlock");
});

test("配方表：九个新音效在 VOICES 与 DIRECT 两侧都在（只加一边等于静音）", () => {
    const names = ["turn", "enemyTurn", "enemyCast", "deny", "chest", "rest", "fish", "quest", "unlock"];
    names.forEach((n) => {
        assert.ok(new RegExp(`^\\s*${n}:\\s*function`, "m").test(sfxSrc), `VOICES 缺 ${n} 配方`);
        assert.ok(new RegExp(`\\b${n}:\\s*"${n}"`).test(sfxSrc), `DIRECT 映射缺 ${n}`);
    });
});
