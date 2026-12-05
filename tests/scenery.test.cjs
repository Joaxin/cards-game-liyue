const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const M = require(path.join(ROOT, "js/map/mapdata.js"));
globalThis.uiOpts = { scenery: "light", reduceMotion: false };
const Scenery = require(path.join(ROOT, "js/sprites/scenery.js"));

function fakeCtx() {
    const calls = [];
    const ctx = { calls, globalAlpha: 1 };
    ["save", "restore", "translate", "rotate", "scale", "beginPath", "closePath", "moveTo", "lineTo",
        "quadraticCurveTo", "fill", "stroke", "fillRect", "drawImage", "ellipse", "arc"].forEach((name) => {
        ctx[name] = (...args) => calls.push([name, ...args]);
    });
    return ctx;
}

function fakeDocument() {
    return {
        createElement() {
            return { width: 0, height: 0, getContext: () => fakeCtx() };
        }
    };
}

function makeFrame(extra) {
    const width = extra && extra.width || 24;
    const height = extra && extra.height || 18;
    const grid = Array(width * height).fill(0);
    return Object.assign({
        zid: "monkey", style: M.sceneryStyleOf("monkey"), motif: M.sceneryMotifOf("monkey"),
        grid, width, height, tile: 32, T: M.T, walkable: M.WALKABLE,
        x0: 0, x1: width - 1, y0: 0, y1: height - 1, ox: 0, oy: 0, ts: 1000,
        fov: Array(width * height).fill(1), fogOn: true, airOn: true
    }, extra || {});
}

function countCalls(ctx, name) {
    return ctx.calls.filter((call) => call[0] === name).length;
}

function realmFrame(zid, extra) {
    return makeFrame(Object.assign({ zid, drywoodId: M.DRYWOOD_ID, style: M.sceneryStyleOf(zid), motif: M.sceneryMotifOf(zid) }, extra || {}));
}

function renderRealm(zid, ts) {
    const width = 12, height = 12;
    const types = [M.T.FLOOR, M.T.PATH, M.T.PLANT, M.T.WATER, M.T.TREE, M.T.ROCK];
    const grid = Array.from({ length: width * height }, (_, i) => types[i % types.length]);
    const frame = realmFrame(zid, { width, height, grid, ts });
    const ctx = fakeCtx();
    Scenery.drawGround(ctx, frame);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            Scenery.drawTile(ctx, frame, x, y, grid[y * width + x], 0, 0, ts);
        }
    }
    Scenery.drawAir(ctx, frame);
    return ctx.calls;
}

test("十二章各有唯一主风格，A/B/C 都真正用到，子鼠不硬套森林", () => {
    const got = Object.fromEntries(Object.keys(M.HABITATS).map((zid) => [zid, M.sceneryStyleOf(zid)]));
    assert.deepEqual(got, {
        rat: null, ox: "C", rabbit: "B", snake: "B", horse: "C", sheep: "A",
        monkey: "A", chicken: "C", dog: "C", pig: "B", tiger: "A", dragon: "B"
    });
    assert.deepEqual(new Set(Object.values(got).filter(Boolean)), new Set(["A", "B", "C"]));
    assert.equal(M.sceneryStyleOf("missing"), null);
    assert.equal(M.sceneryMotifOf("missing"), "broadleaf");
});

test("场景氛围关闭时三层都不画，环境粒子读数归零", () => {
    globalThis.uiOpts = { scenery: "off", reduceMotion: false };
    Scenery.invalidate();
    const ctx = fakeCtx(), frame = makeFrame();
    const before = Scenery.stats().draws;
    Scenery.drawGround(ctx, frame);
    Scenery.drawTile(ctx, frame, 2, 2, M.T.TREE, 0, 0, 1000);
    Scenery.drawAir(ctx, frame);
    assert.equal(ctx.calls.length, 0);
    assert.equal(Scenery.stats().draws, before);
    assert.equal(Scenery.stats().airParticles, 0);
});

test("树岩精灵按样式、母题、变体缓存；invalidate 后才重烤", () => {
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    globalThis.document = fakeDocument();
    Scenery.invalidate();
    const ctx = fakeCtx(), frame = makeFrame();
    const before = Scenery.stats().bakes;
    assert.equal(Scenery.drawTile(ctx, frame, 2, 2, M.T.TREE, 0, 0, 1000), true);
    assert.equal(Scenery.drawTile(ctx, frame, 2, 2, M.T.TREE, 0, 0, 1200), true);
    assert.equal(Scenery.stats().bakes, before + 1, "同一棵树每帧重烤＝移动端白烧性能");
    Scenery.invalidate();
    Scenery.drawTile(ctx, frame, 2, 2, M.T.TREE, 0, 0, 1400);
    assert.equal(Scenery.stats().bakes, before + 2);
    delete globalThis.document;
});

test("草丛只加手绘底草，仍把表情贴花交回原渲染链", () => {
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    const ctx = fakeCtx(), frame = makeFrame();
    assert.equal(Scenery.drawTile(ctx, frame, 3, 3, M.T.PLANT, 0, 0, 1000), false);
    assert.ok(ctx.calls.some((c) => c[0] === "quadraticCurveTo"), "草格没有画出手绘草叶");
});

test("空气层只画当前视野；弹窗压图时整层停画", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    Scenery.invalidate();
    const dark = makeFrame({ fov: Array(24 * 18).fill(0) });
    const ctx = fakeCtx();
    Scenery.drawAir(ctx, dark);
    assert.equal(ctx.calls.length, 0, "空气层透雾＝把黑地图上的萤火当探照灯");
    assert.equal(Scenery.stats().airParticles, 0);

    const covered = makeFrame({ airOn: false });
    Scenery.drawAir(ctx, covered);
    assert.equal(ctx.calls.length, 0, "设置或剧情压住地图时环境粒子仍在画");
    assert.equal(Scenery.stats().airParticles, 0);

    Scenery.drawAir(ctx, makeFrame({ fogOn: false, fov: Array(24 * 18).fill(0) }));
    assert.ok(ctx.calls.length > 0, "关闭迷雾后空气层也被错误裁掉");
});

test("轻/浓两档粒子有硬上限，视野再大也不无限堆", () => {
    const frame = makeFrame({ width: 80, height: 80 });
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    Scenery.drawAir(fakeCtx(), frame);
    assert.ok(Scenery.stats().airParticles > 0 && Scenery.stats().airParticles <= Scenery.AIR_CAP.light);
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    Scenery.drawAir(fakeCtx(), frame);
    assert.ok(Scenery.stats().airParticles > Scenery.AIR_CAP.light);
    assert.ok(Scenery.stats().airParticles <= Scenery.AIR_CAP.rich);
});

test("减弱动效保留静态景观，但飘叶、萤火与薄雾不再漂移", () => {
    const frame = makeFrame({ width: 40, height: 40 });
    globalThis.uiOpts = { scenery: "rich", reduceMotion: true };
    const a = fakeCtx(), b = fakeCtx();
    Scenery.drawAir(a, Object.assign({}, frame, { ts: 1000 }));
    Scenery.drawAir(b, Object.assign({}, frame, { ts: 9000 }));
    assert.deepEqual(a.calls, b.calls, "减弱动效下环境层仍随时钟漂移");

    globalThis.uiOpts.reduceMotion = false;
    const c = fakeCtx();
    Scenery.drawAir(c, Object.assign({}, frame, { ts: 9000 }));
    assert.notDeepEqual(a.calls, c.calls, "正常档没有环境运动，三套风格只剩静态贴图");
});

test("景观模块不引入随机数、逐粒子模糊、存档或玩法状态写入", () => {
    const src = fs.readFileSync(path.join(ROOT, "js/sprites/scenery.js"), "utf8");
    const bare = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.ok(!/Math\.random/.test(bare), "景观每帧随机会让同一地图每次刷新变样");
    assert.ok(!/\brng\b/.test(bare), "景观不得另接玩法随机数");
    assert.ok(!/shadow(Blur|Color)\s*=/.test(bare), "逐粒子 shadowBlur 会重演旧性能问题");
    assert.ok(!/localStorage|GAME\.|mapState|runSalt/.test(bare), "纯表现层碰了存档或玩法状态");
});

test("页面接线：scenery 先于 mapdata/gamemap，氛围档有默认、记忆、change 与回填", () => {
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const ui = fs.readFileSync(path.join(ROOT, "js/ui.js"), "utf8");
    const map = fs.readFileSync(path.join(ROOT, "js/map/gamemap.js"), "utf8");
    const at = (src, needle) => src.indexOf(needle);
    assert.ok(at(html, "js/sprites/scenery.js") > at(html, "js/sprites/skin.js"));
    assert.ok(at(html, "js/sprites/scenery.js") < at(html, "js/map/mapdata.js"));
    assert.ok(at(html, "js/map/mapdata.js") < at(html, "js/map/gamemap.js"));
    assert.match(html, /name="scenery-level" value="light" checked/);
    assert.match(ui, /scenery:\s*"light"/);
    assert.match(ui, /o\.scenery === "off" \|\| o\.scenery === "light" \|\| o\.scenery === "rich"/);
    assert.match(ui, /\$\("input\[name='scenery-level'\]"\)\.on\("change"/);
    assert.match(ui, /input\[name='scenery-level'\]\[value='\$\{uiOpts\.scenery\}'\]/);
    assert.ok(at(map, "scenery.drawGround(ctx, sceneryFrame)") > at(map, "const x0 ="));
    assert.ok(at(map, "scenery.drawTile(ctx, sceneryFrame") > at(map, "scenery.drawGround(ctx, sceneryFrame)"));
    assert.ok(at(html, "js/core/cavedata.js") > at(html, "js/core/state.js"));
    assert.ok(at(html, "js/core/cavedata.js") < at(html, "story.js"));
    assert.ok(at(map, "scenery.drawAir(ctx, sceneryFrame)") > at(map, "迷雾覆盖层"));
    assert.ok(at(map, "doors: S.ents.filter") > at(map, "const sceneryFrame"));
    assert.ok(at(map, "scenery.drawCave(ctx, sceneryFrame)") > at(map, "scenery.drawAir(ctx, sceneryFrame)"));
    assert.ok(at(map, "scenery.drawCave(ctx, sceneryFrame)") < at(map, "烟柱：也画在迷雾之后"));
    assert.match(map, /root\.MapScenery\) root\.MapScenery\.invalidate\(\)/);
});

test("十二界三层景观键齐全合法，组合与每层形状都不是换色占位", () => {
    const realms = Object.keys(M.HABITATS);
    const layers = [["ground", Scenery.GROUND_PAINTERS], ["detail", Scenery.DETAIL_PAINTERS], ["air", Scenery.AIR_PAINTERS]];
    assert.equal(realms.length, 12);
    assert.deepEqual(Object.keys(Scenery.REALM_ART).sort(), realms.slice().sort());
    const combinations = new Set();
    layers.forEach(([layer, painters]) => {
        realms.forEach((zid) => {
            const key = Scenery.REALM_ART[zid][layer];
            assert.equal(typeof painters[key], "function", `${zid} 的 ${layer} 缺少 painter：${key}`);
        });
    });
    realms.forEach((zid) => {
        const art = Scenery.REALM_ART[zid];
        assert.deepEqual(Object.keys(art).sort(), ["air", "detail", "ground"]);
        combinations.add(`${art.ground}|${art.detail}|${art.air}`);
    });
    assert.equal(combinations.size, 12);
});

test("子鼠仅在 null 风格回落 D，灶洞树与尘光能画且不改风格真源", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const frame = realmFrame("rat");
    assert.equal(frame.style, null);
    assert.equal(Scenery.presetOf(frame), Scenery.PRESETS.D);
    assert.equal(Scenery.presetOf(Object.assign({}, frame, { style: "A" })), Scenery.PRESETS.A);
    assert.equal(Scenery.presetOf(realmFrame("missing")), null);
    const tree = fakeCtx();
    assert.equal(Scenery.drawTile(tree, frame, 2, 2, M.T.TREE, 0, 0, 1000), true);
    assert.ok(countCalls(tree, "arc") > 0, "子鼠树格没有灶洞轮廓");
    assert.ok(countCalls(tree, "ellipse") > 0, "子鼠树格没有苔石或余烬");
    const air = fakeCtx();
    Scenery.drawAir(air, Object.assign({}, frame, { width: 80, height: 80,
        grid: Array(80 * 80).fill(M.T.FLOOR), fov: Array(80 * 80).fill(1) }));
    assert.ok(Scenery.stats().airParticles > 0, "D 没有接入空气层");
    assert.equal(M.sceneryStyleOf("rat"), null);
});

test("drySpots 只在树根添枯枝，opened 含 drywood 后关闭且不改帧数据", () => {
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    const frame = realmFrame("horse", { drySpots: [{ x: 3, y: 3 }] });
    frame.grid[3 * frame.width + 3] = M.T.TREE;
    const before = JSON.stringify(frame);
    const plain = fakeCtx(), dry = fakeCtx(), opened = fakeCtx();
    const bare = Object.assign({}, frame, { drySpots: [] });
    assert.equal(Scenery.drawTile(plain, bare, 3, 3, M.T.TREE, 0, 0, 1000), true);
    assert.equal(Scenery.drawTile(dry, frame, 3, 3, M.T.TREE, 0, 0, 1000), true);
    assert.equal(Scenery.drawTile(opened, Object.assign({}, bare, { opened: [M.DRYWOOD_ID] }), 3, 3, M.T.TREE, 0, 0, 1000), true);
    assert.ok(countCalls(dry, "lineTo") > countCalls(plain, "lineTo"), "干树根没有画出手绘枯枝");
    assert.deepEqual(opened.calls, plain.calls, "drywood 已拾取时仍重复画");
    assert.equal(JSON.stringify(frame), before, "景观层改写了 drySpots/opened/网格");

    const rock = fakeCtx(), floor = fakeCtx(), rockBare = fakeCtx(), floorBare = fakeCtx();
    Scenery.drawTile(rockBare, bare, 3, 3, M.T.ROCK, 0, 0, 1000);
    Scenery.drawTile(rock, frame, 3, 3, M.T.ROCK, 0, 0, 1000);
    Scenery.drawTile(floorBare, bare, 3, 3, M.T.FLOOR, 0, 0, 1000);
    Scenery.drawTile(floor, frame, 3, 3, M.T.FLOOR, 0, 0, 1000);
    assert.deepEqual(rock.calls, rockBare.calls, "枯枝错画到岩格");
    assert.deepEqual(floor.calls, floorBare.calls, "枯枝错画到地面格");
});

test("枯枝贴花接真地图状态：选点走 terrain，渲染收到 drySpots/opened 与唯一 id", () => {
    const map = fs.readFileSync(path.join(ROOT, "js/map/gamemap.js"), "utf8");
    assert.match(map, /map\.drySpots = TR\.drywoodSpots\(map, layer, ents\)/, "建图没走 terrain 的枯枝选点真源");
    const frame = map.match(/const sceneryFrame[\s\S]*?doors:/);
    assert.ok(frame, "找不到景观帧装配处");
    assert.match(frame[0], /drywoodId: M\.DRYWOOD_ID/, "景观帧没收枯枝 id");
    assert.match(frame[0], /drySpots: S\.map\.drySpots/, "景观帧没收地图上的枯枝坐标");
    assert.match(frame[0], /opened: chapterState\(S\.zid\)\.opened/, "景观帧没收本章已开记录");
    assert.strictEqual(M.DRYWOOD_ID, "drywood");
    assert.strictEqual(Scenery.DRYWOOD_ID, undefined, "景观层又抄了一份枯枝 id 真源");
});

test("十二界新景观可重复绘制，三层调用随界改变而非只随调色板改变", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const realms = Object.keys(M.HABITATS);
    const all = new Set(), grounds = new Set(), details = new Set(), air = new Set();
    realms.forEach((zid) => {
        const a = renderRealm(zid, 1000), b = renderRealm(zid, 9000);
        assert.deepEqual(renderRealm(zid, 1000), a, `${zid} 同帧绘制不确定`);
        assert.ok(a.length > 0, `${zid} 三层没有实际绘制调用`);
        all.add(JSON.stringify(a));

        const frame = realmFrame(zid, { width: 20, height: 20 });
        const ground = fakeCtx();
        Scenery.drawGround(ground, frame);
        grounds.add(JSON.stringify(ground.calls));
        const detail = fakeCtx();
        for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
            Scenery.drawTile(detail, frame, x, y, [M.T.TREE, M.T.ROCK, M.T.PLANT, M.T.FLOOR, M.T.PATH][(x + y) % 5], 0, 0, 1000);
        }
        details.add(JSON.stringify(detail.calls));
        const particles = fakeCtx();
        Scenery.drawAir(particles, frame);
        air.add(JSON.stringify(particles.calls));
    });
    assert.equal(all.size, 12);
    assert.equal(grounds.size, 12, "地面形状跨界塌缩");
    assert.equal(details.size, 12, "贴花形状跨界塌缩");
    assert.ok(air.size >= 10, "空气形状过少；叶与糠壳允许按界复用");
});

test("减弱动效冻结地面水纹、树摇与新空气形状；正常档仍运动", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: true };
    const a = renderRealm("horse", 1000), b = renderRealm("horse", 9000);
    assert.deepEqual(a, b, "新景观没有统一走 motionTime");
    globalThis.uiOpts.reduceMotion = false;
    assert.notDeepEqual(renderRealm("horse", 1000), renderRealm("horse", 9000));
});

test("氛围关闭时十二界三层全停；airOn=false 也保持零粒子", () => {
    globalThis.uiOpts = { scenery: "off", reduceMotion: false };
    Object.keys(M.HABITATS).forEach((zid) => {
        const frame = realmFrame(zid), ctx = fakeCtx();
        Scenery.drawGround(ctx, frame);
        Scenery.drawTile(ctx, frame, 1, 1, M.T.TREE, 0, 0, 1000);
        Scenery.drawTile(ctx, frame, 2, 2, M.T.PLANT, 0, 0, 1000);
        Scenery.drawAir(ctx, frame);
        assert.equal(ctx.calls.length, 0, `${zid} 关闭氛围仍在画`);
        assert.equal(Scenery.stats().airParticles, 0);
    });
    globalThis.uiOpts.scenery = "rich";
    const ctx = fakeCtx();
    Scenery.drawAir(ctx, realmFrame("rat", { airOn: false }));
    assert.equal(ctx.calls.length, 0);
    assert.equal(Scenery.stats().airParticles, 0);
});

test("十二界空气粒子共用原硬上限，轻浓档配额不放大", () => {
    assert.deepEqual(Scenery.AIR_CAP, { light: 8, rich: 24 });
    const frame = realmFrame("dragon", { width: 80, height: 80 });
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    Object.keys(M.HABITATS).forEach((zid) => {
        Scenery.drawAir(fakeCtx(), Object.assign({}, frame, { zid }));
        assert.ok(Scenery.stats().airParticles > 0 && Scenery.stats().airParticles <= 8);
    });
    globalThis.uiOpts.scenery = "rich";
    Object.keys(M.HABITATS).forEach((zid) => {
        Scenery.drawAir(fakeCtx(), Object.assign({}, frame, { zid }));
        assert.ok(Scenery.stats().airParticles > 8 && Scenery.stats().airParticles <= 24);
    });
});

test("同风格同母题的树按 realm 分缓存，invalidate 仍清空重烤", () => {
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    globalThis.document = fakeDocument();
    Scenery.invalidate();
    const monkey = realmFrame("monkey");
    const tiger = realmFrame("tiger", { motif: "broadleaf" });
    const before = Scenery.stats().bakes;
    Scenery.drawTile(fakeCtx(), monkey, 2, 2, M.T.TREE, 0, 0, 1000);
    Scenery.drawTile(fakeCtx(), tiger, 2, 2, M.T.TREE, 0, 0, 1000);
    Scenery.drawTile(fakeCtx(), monkey, 2, 2, M.T.TREE, 0, 0, 1200);
    assert.equal(Scenery.stats().bakes, before + 2, "同 A 风格跨界复用了错误树精灵");
    Scenery.invalidate();
    Scenery.drawTile(fakeCtx(), monkey, 2, 2, M.T.TREE, 0, 0, 1400);
    assert.equal(Scenery.stats().bakes, before + 3);
    delete globalThis.document;
});
