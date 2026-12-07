const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const M = require(path.join(ROOT, "js/map/mapdata.js"));
globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
const Scenery = require(path.join(ROOT, "js/sprites/scenery.js"));

// 一期十七种草木；前十二个是各界主植物，后五个做副植物。
const FLORA_PHASE1 = ["sporeSac", "reed", "wildflower", "fern", "wheatEar", "usnea", "bambooShoot", "mugwort",
    "bramble", "waterWeed", "shrub", "coralBranch", "mossClump", "lotusLeaf", "dandelion", "mushroomCluster",
    "leafPile"];
// 二期补的十种：菖蒲、芦花、狗尾草、车前、荠菜、野葱、松果、藤花、浮萍、菌环。
const FLORA_PHASE2 = ["sweetflag", "reedPlume", "foxtail", "plantain", "shepherdPurse", "scallion", "pinecone",
    "vineFlower", "duckweed", "fairyRing"];
// 三期补的八种：菟丝子、卷柏、石韦、金线莲、鹿蹄草、酢浆草、紫云英、菱角。
const FLORA_PHASE3 = ["dodder", "spikemoss", "pyrrosia", "jewelOrchid", "pyrola", "oxalis", "astragalus",
    "waterChestnut"];
const FLORA = [...FLORA_PHASE1, ...FLORA_PHASE2, ...FLORA_PHASE3];
const OLD_DETAIL = ["mossStone", "rice", "blossom", "shell", "tussock", "clover", "vine", "grain", "paw",
    "mushroom", "clawMark", "crystal"];
// 二期按界放大的五界：子鼠最糊、戌狗荆棘偏细、蛇/猴/虎在 32px 里偏小。
const ZOOMED = ["rat", "dog", "snake", "monkey", "tiger"];
// 三期按界压密的四界：虎、羊眼验显满，猴、兔略挤。
const CROWDED = ["tiger", "sheep", "monkey", "rabbit"];

function fakeCtx() {
    const calls = [];
    const ctx = { calls, globalAlpha: 1, lineWidth: 1, lineCap: "butt" };
    ["save", "restore", "translate", "rotate", "scale", "beginPath", "closePath", "moveTo", "lineTo",
        "quadraticCurveTo", "fill", "stroke", "fillRect", "drawImage", "ellipse", "arc"].forEach((name) => {
        ctx[name] = (...args) => calls.push([name, ...args]);
    });
    ["fillStyle", "strokeStyle"].forEach((name) => {
        Object.defineProperty(ctx, name, {
            get: () => ctx["_" + name],
            set: (value) => { ctx["_" + name] = value; calls.push([name, value]); }
        });
    });
    return ctx;
}

function fakeDocument() {
    return { createElement() { return { width: 0, height: 0, getContext: () => fakeCtx() }; } };
}

function plantFrame(zid, extra) {
    const width = 16, height = 16;
    return Object.assign({
        zid, style: M.sceneryStyleOf(zid), motif: M.sceneryMotifOf(zid),
        grid: Array(width * height).fill(M.T.PLANT), width, height, tile: 32, T: M.T, walkable: M.WALKABLE,
        x0: 0, x1: width - 1, y0: 0, y1: height - 1, ox: 0, oy: 0, ts: 1000,
        fov: Array(width * height).fill(1), fogOn: true, airOn: true
    }, extra || {});
}

// painter 局部坐标里的落点，用来确认一笔都没画出 ±16（一个 tile 是 32）。
function localPoints(calls) {
    const pts = [];
    calls.forEach(([name, ...a]) => {
        if (name === "moveTo" || name === "lineTo" || name === "translate") pts.push([a[0], a[1]]);
        else if (name === "quadraticCurveTo") pts.push([a[0], a[1]], [a[2], a[3]]);
        else if (name === "ellipse") pts.push([a[0], a[1]], [a[0] + a[2], a[1] + a[3]], [a[0] - a[2], a[1] - a[3]]);
        else if (name === "fillRect") pts.push([a[0], a[1]], [a[0] + a[2], a[1] + a[3]]);
    });
    return pts;
}

test("三十五种草木都注册进贴花表，旧贴花一个没丢，且彼此不重名", () => {
    FLORA.forEach((name) => {
        assert.equal(typeof Scenery.DETAIL_PAINTERS[name], "function", `${name} 没注册进 DETAIL_PAINTERS`);
    });
    OLD_DETAIL.forEach((name) => {
        assert.equal(typeof Scenery.DETAIL_PAINTERS[name], "function", `旧贴花 ${name} 丢了`);
    });
    assert.equal(new Set([...FLORA, ...OLD_DETAIL]).size, FLORA.length + OLD_DETAIL.length, "新旧贴花重名");
    assert.equal(FLORA_PHASE2.length, 10, "二期补的植物数不对");
    assert.equal(FLORA_PHASE3.length, 8, "三期补的植物数不对");
    assert.equal(FLORA.length, 35, "植物总数不对");
});

test("每种新植物都能在调色板上落墨，且笔画不越出一个 tile", () => {
    Object.keys(Scenery.PRESETS).forEach((pid) => {
        const p = Scenery.PRESETS[pid];
        FLORA.forEach((name) => {
            const ctx = fakeCtx();
            Scenery.DETAIL_PAINTERS[name](ctx, p, 0.4);
            assert.ok(ctx.calls.some((c) => c[0] === "fill" || c[0] === "stroke" || c[0] === "fillRect"),
                `${name} 在 ${pid} 档没有落墨`);
            localPoints(ctx.calls).forEach(([x, y]) => {
                assert.ok(Math.abs(x) <= 16 && Math.abs(y) <= 16, `${name} 在 ${pid} 档越界：(${x},${y})`);
            });
        });
    });
});

test("十二界各配三种专属植物：组合唯一、主植物唯一、painter 都已注册且全部被用到", () => {
    const realms = Object.keys(M.HABITATS);
    assert.equal(realms.length, 12);
    assert.deepEqual(Object.keys(Scenery.REALM_FLORA).sort(), realms.slice().sort(), "植物表没覆盖十二界");
    const combos = new Set(), primaries = new Set(), used = new Set();
    realms.forEach((zid) => {
        const list = Scenery.REALM_FLORA[zid];
        assert.ok(Array.isArray(list) && list.length === 3, `${zid} 植物数不是三种`);
        assert.equal(new Set(list).size, 3, `${zid} 三种植物里有重复`);
        list.forEach((name) => {
            assert.equal(typeof Scenery.DETAIL_PAINTERS[name], "function", `${zid} 的 ${name} 没有 painter`);
            used.add(name);
        });
        combos.add(list.join("|"));
        primaries.add(list[0]);
    });
    assert.equal(combos.size, 12, "两界植物组合撞车");
    assert.equal(primaries.size, 12, "两界主植物撞车");
    assert.equal(used.size, FLORA.length, "有植物 painter 没被任何一界用到");
    FLORA_PHASE2.forEach((name) => assert.ok(used.has(name), `二期新植物 ${name} 没被任何一界用上`));
    FLORA_PHASE3.forEach((name) => assert.ok(used.has(name), `三期新植物 ${name} 没被任何一界用上`));
});

test("REALM_ART 一个字未改：仍是三层键、十二界组合唯一", () => {
    const realms = Object.keys(M.HABITATS);
    realms.forEach((zid) => {
        assert.deepEqual(Object.keys(Scenery.REALM_ART[zid]).sort(), ["air", "detail", "ground"]);
    });
    const combos = new Set(realms.map((zid) => {
        const art = Scenery.REALM_ART[zid];
        return `${art.ground}|${art.detail}|${art.air}`;
    }));
    assert.equal(combos.size, 12);
});

test("草格按 hash 选叶形/高度/朝向/开花：格子之间不同，同一格可重复", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const frame = plantFrame("monkey");
    const sigs = new Set(), tips = new Set();
    let strokeOnly = 0, filled = 0, bloomed = 0;
    for (let y = 0; y < 12; y++) {
        for (let x = 0; x < 12; x++) {
            const ctx = fakeCtx();
            assert.equal(Scenery.drawTile(ctx, frame, x, y, M.T.PLANT, 0, 0, 1000), false);
            const quad = ctx.calls.filter((c) => c[0] === "quadraticCurveTo");
            assert.ok(quad.length > 0, `(${x},${y}) 草格没画出手绘草叶`);
            sigs.add(JSON.stringify(ctx.calls));
            tips.add(Math.min(...quad.map((c) => c[4])).toFixed(1));
            if (ctx.calls.some((c) => c[0] === "fill")) filled++; else strokeOnly++;
            if (ctx.calls.some((c) => c[0] === "ellipse")) bloomed++;
        }
    }
    assert.ok(sigs.size >= 20, `草格变体太少：${sigs.size}`);
    assert.ok(tips.size >= 3, `草叶高度没随 hash 变化：${tips.size}`);
    assert.ok(strokeOnly > 0 && filled > 0, "叶形只有一种");
    assert.ok(bloomed > 0 && bloomed < 144, "开花与否没随 hash 变化");

    const a = fakeCtx(), b = fakeCtx();
    Scenery.drawTile(a, frame, 5, 5, M.T.PLANT, 0, 0, 1000);
    Scenery.drawTile(b, frame, 5, 5, M.T.PLANT, 0, 0, 1000);
    assert.deepEqual(a.calls, b.calls, "同一格两次绘制不一致");
});

test("十二界草格上的植物彼此可辨认，界内重复绘制一致", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const sigs = new Set();
    Object.keys(M.HABITATS).forEach((zid) => {
        const frame = plantFrame(zid);
        const once = fakeCtx(), twice = fakeCtx();
        for (let y = 0; y < 10; y++) {
            for (let x = 0; x < 10; x++) {
                Scenery.drawTile(once, frame, x, y, M.T.PLANT, 0, 0, 1000);
                Scenery.drawTile(twice, frame, x, y, M.T.PLANT, 0, 0, 1000);
            }
        }
        assert.ok(once.calls.length > 0, `${zid} 草格什么都没画`);
        assert.deepEqual(once.calls, twice.calls, `${zid} 草格绘制不确定`);
        sigs.add(JSON.stringify(once.calls));
    });
    assert.equal(sigs.size, 12, "有两界的植物层画出来一模一样");
});

test("植物贴花直接落墨、不烤精灵：草格不增缓存，树格仍只烤一张", () => {
    globalThis.uiOpts = { scenery: "light", reduceMotion: false };
    globalThis.document = fakeDocument();
    Scenery.invalidate();
    const frame = plantFrame("ox");
    const before = Scenery.stats().bakes;
    for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) Scenery.drawTile(fakeCtx(), frame, x, y, M.T.PLANT, 0, 0, 1000);
    }
    assert.equal(Scenery.stats().bakes, before, "草格植物不该进精灵缓存");
    const tree = fakeCtx();
    assert.equal(Scenery.drawTile(tree, frame, 2, 2, M.T.TREE, 0, 0, 1000), true);
    assert.equal(Scenery.drawTile(tree, frame, 2, 2, M.T.TREE, 0, 0, 1200), true);
    assert.equal(Scenery.stats().bakes, before + 1, "树格缓存被植物层打穿");
    delete globalThis.document;
});

test("植物层不动树岩格：树格返回 true 且无植物笔画，岩格同样", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const frame = plantFrame("tiger");
    const tree = fakeCtx(), rock = fakeCtx();
    assert.equal(Scenery.drawTile(tree, frame, 3, 3, M.T.TREE, 0, 0, 1000), true);
    assert.equal(Scenery.drawTile(rock, frame, 3, 3, M.T.ROCK, 0, 0, 1000), true);
    ["translate", "rotate", "scale"].forEach((name) => {
        assert.ok(tree.calls.some((c) => c[0] === name), `树格缺 ${name}`);
    });
    const treeFloras = tree.calls.filter((c) => c[0] === "quadraticCurveTo");
    assert.equal(treeFloras.length, 0, "树格被画上了草叶");
});

test("减弱动效时草格不随时钟摆动，正常档仍随风", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: true };
    const frame = plantFrame("horse");
    const a = fakeCtx(), b = fakeCtx();
    Scenery.drawTile(a, frame, 4, 4, M.T.PLANT, 0, 0, 1000);
    Scenery.drawTile(b, frame, 4, 4, M.T.PLANT, 0, 0, 9000);
    assert.deepEqual(a.calls, b.calls, "减弱动效下草格仍随时钟摆动");
    globalThis.uiOpts.reduceMotion = false;
    const c = fakeCtx();
    Scenery.drawTile(c, frame, 4, 4, M.T.PLANT, 0, 0, 9000);
    assert.notDeepEqual(a.calls, c.calls, "正常档草格不动");
});

test("氛围关闭时植物层一并不画", () => {
    globalThis.uiOpts = { scenery: "off", reduceMotion: false };
    const ctx = fakeCtx(), frame = plantFrame("pig");
    Scenery.drawTile(ctx, frame, 2, 2, M.T.PLANT, 0, 0, 1000);
    Scenery.drawTile(ctx, frame, 2, 3, M.T.FLOOR, 0, 0, 1000);
    assert.equal(ctx.calls.length, 0, "关闭氛围仍在画植物");
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
});

test("植物层不引入随机数、逐粒子模糊、存档、玩法状态或文字绘制", () => {
    const src = fs.readFileSync(path.join(ROOT, "js/sprites/scenery.js"), "utf8");
    const bare = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.ok(!/Math\.random/.test(bare), "植物每帧随机会让同一地图每次刷新变样");
    assert.ok(!/\brng\b/.test(bare), "植物层不得另接玩法随机数");
    assert.ok(!/shadow(Blur|Color)\s*=/.test(bare), "逐粒子 shadowBlur 会重演旧性能问题");
    assert.ok(!/localStorage|GAME\.|mapState|runSalt/.test(bare), "纯表现层碰了存档或玩法状态");
    assert.ok(!/(fillText|strokeText)\s*\(/.test(bare), "植物层不得写字");
    assert.match(bare, /const REALM_FLORA = \{/, "植物表不见了");
});

// —— 二期：可读性补偿与出格检查 ——

// 带矩阵栈的假 ctx：把每个落点换算回屏幕坐标，量整株植物真实占了多大。
function trackCtx() {
    const pts = [], scales = [];
    let m = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const mul = (a, b) => [
        a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]
    ];
    const ap = (x, y) => pts.push([m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const ctx = { globalAlpha: 1, lineWidth: 1, lineCap: "butt" };
    ctx.save = () => stack.push(m.slice());
    ctx.restore = () => { m = stack.pop() || m; };
    ctx.translate = (x, y) => { m = mul(m, [1, 0, 0, 1, x, y]); };
    ctx.rotate = (a) => { const c = Math.cos(a), s = Math.sin(a); m = mul(m, [c, s, -s, c, 0, 0]); };
    ctx.scale = (x, y) => { scales.push(x); m = mul(m, [x, 0, 0, y, 0, 0]); };
    ["beginPath", "closePath", "fill", "stroke", "drawImage"].forEach((n) => { ctx[n] = () => {}; });
    ctx.moveTo = (x, y) => ap(x, y);
    ctx.lineTo = (x, y) => ap(x, y);
    ctx.quadraticCurveTo = (a, b, c, d) => { ap(a, b); ap(c, d); };
    ctx.ellipse = (x, y, rx, ry) => { ap(x + rx, y); ap(x - rx, y); ap(x, y + ry); ap(x, y - ry); };
    ctx.arc = (x, y, r) => { ap(x + r, y); ap(x - r, y); ap(x, y + r); ap(x, y - r); };
    ctx.fillRect = (x, y, w, h) => { ap(x, y); ap(x + w, y + h); };
    Object.defineProperty(ctx, "fillStyle", { get: () => "#000", set: () => {} });
    Object.defineProperty(ctx, "strokeStyle", { get: () => "#000", set: () => {} });
    return { ctx, pts, scales };
}

// 把各界贴花 painter 临时桩成空函数，drawTile 里就只剩草格 + 植物层。
function stubDetail(realms) {
    const saved = {};
    realms.forEach((zid) => {
        const key = Scenery.REALM_ART[zid].detail;
        saved[key] = Scenery.DETAIL_PAINTERS[key];
        Scenery.DETAIL_PAINTERS[key] = () => {};
    });
    return () => Object.keys(saved).forEach((key) => { Scenery.DETAIL_PAINTERS[key] = saved[key]; });
}

function floraExtent(zid, tileType, size) {
    const n = size || 24, frame = plantFrame(zid, { width: n, height: n, grid: Array(n * n).fill(tileType) });
    const box = { minX: 1e9, maxX: -1e9, minY: 1e9, maxY: -1e9, scale: 0 };
    for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
            const { ctx, pts, scales } = trackCtx();
            const cx = x * frame.tile + frame.tile / 2, cy = y * frame.tile + frame.tile / 2;
            Scenery.drawTile(ctx, frame, x, y, tileType, 0, 0, 1000);
            scales.forEach((s) => { box.scale = Math.max(box.scale, s); });
            pts.forEach(([px, py]) => {
                box.minX = Math.min(box.minX, px - cx); box.maxX = Math.max(box.maxX, px - cx);
                box.minY = Math.min(box.minY, py - cy); box.maxY = Math.max(box.maxY, py - cy);
            });
        }
    }
    return box;
}

test("放大补偿只落在植物层：五界缩放明显大于其余七界，且 PRESETS 一个字没动", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const realms = Object.keys(M.HABITATS);
    const restore = stubDetail(realms);
    try {
        realms.forEach((zid) => {
            const box = floraExtent(zid, M.T.PLANT);
            if (ZOOMED.includes(zid)) {
                assert.ok(box.scale >= 0.9, `${zid} 的植物没有在植物层里放大：${box.scale.toFixed(3)}`);
            } else {
                assert.ok(box.scale <= 0.85, `${zid} 不该被放大：${box.scale.toFixed(3)}`);
            }
        });
    } finally { restore(); }

    // 全界配色真源钉死：可读性只能靠植物自己的笔画，不能改 PRESETS。
    assert.deepEqual(Object.keys(Scenery.PRESETS).sort(), ["A", "B", "C", "D"]);
    assert.deepEqual(Scenery.PRESETS.D, {
        ground: "#705444", groundDark: "#35271f", leaf: "#66764c", leafLight: "#91a36b", leafDark: "#3c4934",
        trunk: "#49362b", rock: "#6d6255", rockLight: "#978773", accent: "#e0a65c", air: "#e8c889", mist: "#a89278"
    });
});

test("五界植物自带局部提亮：笔画里用上了该档最浅的 air 色垫底/描边", () => {
    Object.keys(M.HABITATS).forEach((zid) => {
        if (!ZOOMED.includes(zid)) return;
        const p = Scenery.presetOf(plantFrame(zid));
        Scenery.REALM_FLORA[zid].forEach((name) => {
            const ctx = fakeCtx();
            Scenery.DETAIL_PAINTERS[name](ctx, p, 0.4);
            const colors = ctx.calls.filter((c) => c[0] === "fillStyle" || c[0] === "strokeStyle").map((c) => c[1]);
            assert.ok(colors.includes(p.air), `${zid}/${name} 没有浅色垫底或描边，深底上还是会被吃掉`);
        });
    });
});

test("植物层整株仍落在一个 tile 内：地格纯植物层与草格都不越界", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const realms = Object.keys(M.HABITATS);
    const restore = stubDetail(realms);
    try {
        realms.forEach((zid) => {
            const floor = floraExtent(zid, M.T.FLOOR);
            ["minX", "maxX", "minY", "maxY"].forEach((k) => {
                assert.ok(Math.abs(floor[k]) <= 16, `${zid} 地格植物层越界 ${k}=${floor[k].toFixed(1)}`);
            });
            // 草格上还有手绘底草（本来就能到 ±16.3），植物层放大后不许再往外推。
            const plant = floraExtent(zid, M.T.PLANT);
            assert.ok(plant.minX >= -16.5 && plant.maxX <= 16.5, `${zid} 草格植物层横向越界`);
            assert.ok(plant.minY >= -16.5 && plant.maxY <= 16.5, `${zid} 草格植物层纵向越界`);
        });
    } finally { restore(); }
});

test("同种草木按 2×2 小块连成片，且带确定性破缺：主体仍按块，少数格跳出自己那块", () => {
    globalThis.uiOpts = { scenery: "rich", reduceMotion: false };
    const frame = plantFrame("ox", { width: 32, height: 32, grid: Array(32 * 32).fill(M.T.PLANT) });
    const restore = stubDetail(["ox"]);
    // 给三种草木各套一层记录壳，直接看每格落到哪一种上。
    const hits = new Map();
    const orig = {};
    Scenery.REALM_FLORA.ox.forEach((name) => {
        orig[name] = Scenery.DETAIL_PAINTERS[name];
        Scenery.DETAIL_PAINTERS[name] = (g, p, v) => { hits.set(`${g.__x},${g.__y}`, name); return orig[name](g, p, v); };
    });
    try {
        for (let y = 0; y < 32; y++) {
            for (let x = 0; x < 32; x++) {
                const ctx = fakeCtx();
                ctx.__x = x; ctx.__y = y;
                Scenery.drawTile(ctx, frame, x, y, M.T.PLANT, 0, 0, 1000);
            }
        }
    } finally {
        Object.keys(orig).forEach((name) => { Scenery.DETAIL_PAINTERS[name] = orig[name]; });
        restore();
    }
    const blocks = new Map();
    hits.forEach((name, key) => {
        const [x, y] = key.split(",").map(Number);
        const id = `${x >> 1},${y >> 1}`;
        if (!blocks.has(id)) blocks.set(id, new Map());
        const tally = blocks.get(id);
        tally.set(name, (tally.get(name) || 0) + 1);
    });
    assert.ok(blocks.size >= 20, `样本太少，测不出成片：${blocks.size}`);
    const mixed = [...blocks.values()].filter((tally) => tally.size > 1).length;
    assert.ok(mixed > 0, "一个破缺都没有，2×2 成片仍刀切一样齐");
    assert.ok(mixed <= blocks.size * 0.5, `破缺过头（${mixed}/${blocks.size}），退回逐格取种了`);
    // 每块里的大多数格仍是自己那一种：破缺只能是个别格，不能把整块打散。
    let faithful = 0;
    blocks.forEach((tally) => {
        const top = Math.max(...tally.values());
        faithful += top;
    });
    assert.ok(faithful / hits.size >= 0.85, `按块成片的比例太低：${(faithful / hits.size).toFixed(3)}`);
    assert.equal(new Set(hits.values()).size, 3, "三种植被没有都出现");
    // 破缺必须来自 hash：同一批格子再画一遍，落到的种不能变。
    const again = new Map();
    const orig2 = {};
    Scenery.REALM_FLORA.ox.forEach((name) => {
        orig2[name] = Scenery.DETAIL_PAINTERS[name];
        Scenery.DETAIL_PAINTERS[name] = (g, p, v) => { again.set(`${g.__x},${g.__y}`, name); };
    });
    try {
        for (let y = 0; y < 32; y++) {
            for (let x = 0; x < 32; x++) {
                const ctx = fakeCtx();
                ctx.__x = x; ctx.__y = y;
                Scenery.drawTile(ctx, frame, x, y, M.T.PLANT, 0, 0, 1000);
            }
        }
    } finally {
        Object.keys(orig2).forEach((name) => { Scenery.DETAIL_PAINTERS[name] = orig2[name]; });
    }
    assert.deepEqual([...again.entries()].sort(), [...hits.entries()].sort(), "破缺不是确定性的");
});

// —— 三期：密度分级、种类偏好、子鼠水晕收敛 ——

// 量一界在某种格子上真实落草的比例：把该界三种草木都换成计数器，贴花层先桩空。
function floraRate(zid, tileType, level) {
    globalThis.uiOpts = { scenery: level, reduceMotion: false };
    const n = 48;
    const frame = plantFrame(zid, { width: n, height: n, grid: Array(n * n).fill(tileType) });
    const restore = stubDetail([zid]);
    const orig = {};
    const seen = new Map();
    Scenery.REALM_FLORA[zid].forEach((name) => {
        orig[name] = Scenery.DETAIL_PAINTERS[name];
        Scenery.DETAIL_PAINTERS[name] = () => { seen.set(name, (seen.get(name) || 0) + 1); };
    });
    try {
        for (let y = 0; y < n; y++) {
            for (let x = 0; x < n; x++) {
                Scenery.drawTile(fakeCtx(), frame, x, y, tileType, 0, 0, 1000);
            }
        }
    } finally {
        Object.keys(orig).forEach((name) => { Scenery.DETAIL_PAINTERS[name] = orig[name]; });
        restore();
    }
    let hits = 0;
    seen.forEach((count) => { hits += count; });
    return { rate: hits / (n * n), species: [...seen.keys()].sort() };
}

test("密度按格子类型分级：十二界两档都是草格 > 地格 > 路格，且路格真的长草", () => {
    const realms = Object.keys(M.HABITATS);
    ["light", "rich"].forEach((level) => {
        realms.forEach((zid) => {
            const plant = floraRate(zid, M.T.PLANT, level).rate;
            const floor = floraRate(zid, M.T.FLOOR, level).rate;
            const path = floraRate(zid, M.T.PATH, level).rate;
            assert.ok(plant > floor, `${zid}/${level} 草格(${plant.toFixed(3)}) 没比地格(${floor.toFixed(3)}) 密`);
            assert.ok(floor > path, `${zid}/${level} 地格(${floor.toFixed(3)}) 没比路格(${path.toFixed(3)}) 密`);
            assert.ok(path > 0, `${zid}/${level} 路格一株都没长`);
        });
    });
});

test("密度有硬上限，且虎、羊两界明显降下来：不再比其余界满", () => {
    const realms = Object.keys(M.HABITATS);
    const rich = Object.fromEntries(realms.map((zid) => [zid, floraRate(zid, M.T.PLANT, "rich").rate]));
    const light = Object.fromEntries(realms.map((zid) => [zid, floraRate(zid, M.T.PLANT, "light").rate]));
    realms.forEach((zid) => {
        assert.ok(rich[zid] <= 0.66, `${zid} 浓档草格出草率 ${rich[zid].toFixed(3)} 冲破上限`);
        assert.ok(light[zid] <= 0.48, `${zid} 轻档草格出草率 ${light[zid].toFixed(3)} 冲破上限`);
    });
    const calm = realms.filter((zid) => !CROWDED.includes(zid));
    ["tiger", "sheep"].forEach((zid) => {
        calm.forEach((other) => {
            assert.ok(rich[zid] < rich[other] - 0.05,
                `${zid} 浓档(${rich[zid].toFixed(3)}) 没比 ${other}(${rich[other].toFixed(3)}) 松`);
            assert.ok(light[zid] < light[other] - 0.05,
                `${zid} 轻档(${light[zid].toFixed(3)}) 没比 ${other}(${light[other].toFixed(3)}) 松`);
        });
    });
    // 二期基线是草格浓档 0.62：这一轮虎、羊要真的降下来，不是换个说法。
    assert.ok(rich.tiger < 0.62 - 0.1, `虎界浓档只降到 ${rich.tiger.toFixed(3)}`);
    assert.ok(rich.sheep < 0.62 - 0.1, `羊界浓档只降到 ${rich.sheep.toFixed(3)}`);
});

test("种类偏好按格子类型分：草格/地格三种都长，路格只留各界主植物", () => {
    const realms = Object.keys(M.HABITATS);
    realms.forEach((zid) => {
        const list = Scenery.REALM_FLORA[zid];
        const plant = floraRate(zid, M.T.PLANT, "rich");
        const floor = floraRate(zid, M.T.FLOOR, "rich");
        const path = floraRate(zid, M.T.PATH, "rich");
        assert.deepEqual(plant.species, list.slice().sort(), `${zid} 草格没长全三种`);
        assert.deepEqual(floor.species, list.slice().sort(), `${zid} 地格没长全三种`);
        assert.deepEqual(path.species, [list[0]], `${zid} 路格长出了伴生种：${path.species.join(",")}`);
    });
});

// 只记 ellipse 调用时的 globalAlpha：pad 垫底会临时压低透明度，别的笔画不会。
function alphaCtx() {
    const calls = [];
    const ctx = { calls, globalAlpha: 1, lineWidth: 1, lineCap: "butt" };
    ["save", "restore", "translate", "rotate", "scale", "beginPath", "closePath", "moveTo", "lineTo",
        "quadraticCurveTo", "fill", "stroke", "fillRect", "drawImage", "arc"].forEach((name) => {
        ctx[name] = (...args) => calls.push([name, ...args]);
    });
    ctx.ellipse = (...args) => calls.push(["ellipse", ...args, ctx.globalAlpha]);
    ["fillStyle", "strokeStyle"].forEach((name) => {
        Object.defineProperty(ctx, name, { get: () => ctx["_" + name], set: (value) => { ctx["_" + name] = value; } });
    });
    return ctx;
}

function padAlphas(name, p) {
    const ctx = alphaCtx();
    Scenery.DETAIL_PAINTERS[name](ctx, p, 0.4);
    return ctx.calls.filter((c) => c[0] === "ellipse" && c[c.length - 1] < 1).map((c) => c[c.length - 1]);
}

test("子鼠的淡墨水晕 alpha 已压一档：垫底仍在，但不再是明显的一圈浅晕", () => {
    const p = Scenery.PRESETS.D;
    const ratFlora = Scenery.REALM_FLORA.rat;
    const alphas = [];
    ratFlora.forEach((name) => {
        const got = padAlphas(name, p);
        assert.ok(got.length > 0, `${name} 的水晕垫底被整个去掉了，子鼠会退回糊`);
        alphas.push(...got);
    });
    const peak = Math.max(...alphas);
    // 二期这三种的水晕分别是 0.5 / 0.46 / 0.44，压一档后一律不超过 0.36。
    assert.ok(peak <= 0.36, `子鼠水晕 alpha 还停在 ${peak}`);
    assert.ok(peak >= 0.2, `子鼠水晕压过头（${peak}），深棕底上又要糊`);
    // 其余界的水晕不跟着一起塌：虎界灌木仍是二期那一档。
    assert.ok(padAlphas("shrub", Scenery.PRESETS.A).some((a) => a > 0.36), "别界的水晕被误压");
});
