/* =========================================================
 * 👑 手绘总开关（opt-boss-art / uiOpts.bossArt）的护栏
 * 关掉时，所有手绘层必须退回 emoji／原链，不能只关敌人脸而留着底板、
 * 卡面、地图符号或场景氛围。开回来时全部恢复，且 bossArt 仍是唯一入口。
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const load = (rel) => require(path.join(ROOT, rel));

test("手绘总开关：关掉后敌人脸/底板、卡面、地图符号、场景全部退回 emoji", () => {
    globalThis.window = globalThis;
    const bossart = load("js/sprites/bossart.js");
    const BossArt = globalThis.BossArt;
    const ST = load("js/svg-templates.js") && globalThis.SvgTemplates;
    const CardArt = (load("js/sprites/cardart.js"), globalThis.CardArt);
    const MapMarks = (load("js/sprites/mapmarks.js"), globalThis.MapMarks);
    const MapScenery = load("js/sprites/scenery.js");
    const MapProps = load("js/sprites/props.js");

    const card = { id: "c_atk", name: "拳", emoji: "👊", rarity: "white", school: "atk" };
    const frame = { zid: "rat", airOn: true };
    const ctx = {
        save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
        quadraticCurveTo() {}, bezierCurveTo() {}, arc() {}, ellipse() {}, rect() {},
        fill() {}, stroke() {}, fillText() {}, translate() {}, rotate() {}, scale() {},
        setTransform() {}, drawImage() {}, clearRect() {}, measureText: () => ({ width: 10 }),
        createRadialGradient: () => ({ addColorStop() {} }),
        createLinearGradient: () => ({ addColorStop() {} })
    };

    /* ① 开：各层都在（bossArt 默认开/未设也算开） */
    globalThis.uiOpts = { bossArt: true, scenery: "light", reduceMotion: false };
    BossArt.setEnabled(true);
    assert.strictEqual(CardArt.enabled(), true, "开启时卡面手绘应在");
    assert.ok(CardArt.face(card).includes("<svg"), "开启时卡面应出 SVG");
    assert.strictEqual(MapMarks.enabled(), true, "开启时地图符号应在");
    assert.strictEqual(MapScenery.levelOf(), 1, "开启时场景氛围保持 light");
    assert.strictEqual(MapProps.enabled(frame), true, "开启时陈设应在");
    assert.ok(ST.buildPortrait({ id: "rat_king", emoji: "🐭" }).includes("<svg"), "开启时底板应在");

    /* ② 关：每一层都要退，尤其底板和卡面——这正是原实现漏掉的两处 */
    globalThis.uiOpts.bossArt = false;
    assert.strictEqual(BossArt.portraitFor({ id: "rat_king" }), null, "关掉后敌人脸退 emoji");
    assert.strictEqual(CardArt.enabled(), false, "关掉后卡面手绘闸必须关");
    assert.strictEqual(CardArt.face(card), "", "关掉后卡面退回 emoji（空串＝调用方回 c.emoji）");
    assert.strictEqual(MapMarks.enabled(), false, "关掉后地图符号闸必须关");
    assert.strictEqual(MapMarks.draw(ctx, { kind: "npc" }, 0, 0, 24, "rat"), false, "关掉后地面符号画不出来");
    assert.strictEqual(MapMarks.seal("rat", 18), "", "关掉后生肖章也退 emoji");
    assert.strictEqual(MapScenery.levelOf(), 0, "关掉后场景氛围退到 off 档");
    assert.strictEqual(MapProps.enabled(frame), false, "关掉后陈设退到原链");
    const offHtml = ST.buildPortrait({ id: "rat_king", emoji: "🐭" });
    assert.ok(!offHtml.includes("<svg"), "关掉后底板 SVG 不许留（只剩 emoji）");
    assert.ok(offHtml.includes("🐭"), "关掉后应只剩 emoji");
    assert.ok(/--boss-scale:1/.test(offHtml), "关掉后倍率必须是 1，不许留空大的框");

    /* ③ 开回来：全部恢复，且不被 scenery=off 之外的状态粘住 */
    globalThis.uiOpts.bossArt = true;
    assert.strictEqual(CardArt.enabled(), true, "开回来卡面应恢复");
    assert.strictEqual(MapMarks.enabled(), true, "开回来地图符号应恢复");
    assert.strictEqual(MapScenery.levelOf(), 1, "开回来场景氛围应恢复 light");
    assert.strictEqual(MapProps.enabled(frame), true, "开回来陈设应恢复");
    assert.ok(ST.buildPortrait({ id: "rat_king", emoji: "🐭" }).includes("<svg"), "开回来底板应恢复");
});

test("手绘总开关：ENT_VIEW 手绘字形与卡面刷新接线都在源码中", () => {
    const map = fs.readFileSync(path.join(ROOT, "js/map/gamemap.js"), "utf8");
    assert.match(map, /function drawEntFace\(ctx, e, cx, cy, size, ts\) \{[\s\S]{0,300}?uiOpts\.bossArt === false\) return false/,
        "drawEntFace 没接总开关：关掉后宝箱/机关仍会顶着手绘脸");

    const ui = fs.readFileSync(path.join(ROOT, "js/ui.js"), "utf8");
    const handler = ui.slice(ui.indexOf('$("#opt-boss-art").on("change"'), ui.indexOf('$("#opt-boss-art").on("change"') + 500);
    assert.match(handler, /bossArt = this\.checked/, "开关没写回 uiOpts");
    assert.match(handler, /BossArt\.setEnabled\(this\.checked\)/, "开关没喂给 BossArt");
    assert.match(handler, /renderHand\(\)/, "开关没重画手牌：卡面会停在旧状态");
    assert.match(handler, /renderCollection\(/, "开关没重画卡池：卡牌管理里的卡面会停在旧状态");
});
