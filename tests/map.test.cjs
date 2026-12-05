/* =========================================================
 * 地图数据层测试：地形连通性、生成确定性、章节布点完整性
 * 运行：node --test tests/core.test.cjs tests/map.test.cjs tests/map-save.test.cjs tests/map-engine.test.cjs tests/skilltext.test.cjs tests/codex.test.cjs tests/rules.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const fs = require("node:fs");
const { readManual } = require("./doc-source.cjs");

require(path.join(__dirname, "../js/core/state.js"));
const M = require(path.join(__dirname, "../js/map/mapdata.js"));

/* 敌人名册（data.json 是唯一真源）：地图摆的壳有没有数据支撑，判据只从这里取 */
const ENEMY_IDS = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, "../data.json"), "utf8")).enemies.map((e) => e.id));

const C = globalThis.GameConst;
const ZID = ["rat", "ox", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig", "tiger", "dragon"];

/* 图幅是「刚才那张图」的属性：mapdata 把 MAP_W/MAP_H 导出成 getter，generate() 按章切换。
   模块加载时快照一份宽度＝换章后拿上一界的幅面索引新图，几何静默错位（索引跑到别的格子上）。
   所以幅面一律在用的当口现取，并拿 grid 长度自证：不符立刻红，不许悄悄往下算 */
function dimsFor(grid) {
    const w = M.MAP_W, h = M.MAP_H;
    if (!grid || grid.length !== w * h) {
        throw new Error(`grid 长度 ${grid && grid.length} 与当前图幅 ${w}×${h} 不符：MAP_W 被当成常量快照了`);
    }
    return { w, h };
}

/* 🐉 搬运族只改坐标：红证要量的是「配点没跟上图幅」那一手，就得先把搬走的那几件放回原位再量，
   否则是拿后面那一步位置补偿去搭救一个该红的系数。
   live assert 一律不带这个还原——它们量的就是玩家真会看到的图 */
function unrelief(map) {
    (map.stat.reliefMoves || []).forEach((mv) => {
        const e = map.entities.find((x) => x.id === mv.id);
        if (e) { e.x = mv.from.x; e.y = mv.from.y; }
    });
    return map;
}

function reachable(grid, spawn) {
    const { w: W, h: H } = dimsFor(grid);
    const seen = new Set([spawn.y * W + spawn.x]);
    const stack = [[spawn.x, spawn.y]];
    while (stack.length) {
        const [x, y] = stack.pop();
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
            const i = ny * W + nx;
            if (seen.has(i) || !M.WALKABLE[grid[i]]) return;
            seen.add(i);
            stack.push([nx, ny]);
        });
    }
    return seen;
}

/* 🚚🌫 尾巴那几把尺（搬运族的触发闸、尖刺对撞、摇动档）共用的地基：
   每格到最近「能拿的／能打的」几步，两族各铺一遍再取小＝这一格有多荒，
   只数从出生点真走得到的格子——与实现里那道闸同一口径（dist 铺不到的角落不算，走不进去的空不算荒）。
   ⚠️ 名字故意不叫 isPrize/isMob：本文件后半段（🌀 一族）已有同名的模块级常量，重复声明当场炸 */
const prizeLike = (e) => e.kind === "chest" || e.kind === "shrine" || e.kind === "door" ||
    e.item === "lamp" || e.item === "shoe" || e.item === "prop";
const mobLike = (e) => e.kind === "enemy" && !e.unique && !e.pack;
function tailField(map, src) {
    const { w: W, h: H } = dimsFor(map.grid), g = map.grid;
    const d = new Int32Array(W * H).fill(-1), q = [];
    src.forEach((e) => {
        if (!M.WALKABLE[g[e.y * W + e.x]]) return;
        const i = e.y * W + e.x;
        if (d[i] >= 0) return;
        d[i] = 0; q.push(i);
    });
    for (let h = 0; h < q.length; h++) {
        const i = q[h], x = i % W, y = (i - x) / W;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
            const j = ny * W + nx;
            if (d[j] >= 0 || !M.WALKABLE[g[j]]) return;
            d[j] = d[i] + 1; q.push(j);
        });
    }
    return d;
}
/* 一片的尖刺：走得到的格子里「最远那一格」要几步 */
function spikeOf(map) {
    const p = tailField(map, map.entities.filter(prizeLike));
    const m = tailField(map, map.entities.filter(mobLike));
    const reach = reachable(map.grid, map.spawn);
    let mx = 0;
    for (const i of reach) {
        if (p[i] < 0 || m[i] < 0) continue;
        mx = Math.max(mx, Math.min(p[i], m[i]));
    }
    return mx;
}
/* 🌫 尾巴尺的四把读数（① 最远一格 / ② p99 / ③ 饿格千分比 / ④ 最荒那一格的满灯视野） */
function tailRead(zid, variant) {
    const map = M.generate(zid, variant);
    const { w: W } = dimsFor(map.grid);
    const p = tailField(map, map.entities.filter(prizeLike));
    const m = tailField(map, map.entities.filter(mobLike));
    const reach = reachable(map.grid, map.spawn);
    const vals = [];
    let worstV = -1, worstI = -1;
    for (const i of reach) {
        if (p[i] < 0 || m[i] < 0) continue;
        const v = Math.min(p[i], m[i]);
        vals.push(v);
        if (v > worstV) { worstV = v; worstI = i; }
    }
    assert.ok(vals.length > 0, `${zid}#${variant} 一个既走得到、又量得到的格子都没有：这片图废了`);
    const s = vals.slice().sort((a, b) => a - b);
    const r = M.lampRadiusCap(zid);
    assert.ok(r > 0, `${zid} 满灯半径是 0：④ 那把尺量不到东西`);
    const cx = worstI % W, cy = (worstI - cx) / W;
    let open = 0;
    for (const i of reach) {
        const x = i % W, y = (i - x) / W;
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r + 0.5) open++;
    }
    const starve = vals.filter((v) => v > 20).length;
    return {
        cells: s.length, reach: reach.size,
        max: s[s.length - 1],
        p99: s[Math.max(0, Math.ceil(s.length * 0.99) - 1)],
        pm: Math.round(starve * 1000 / s.length), starve,
        open, maxCell: `(${cx},${cy})`
    };
}

/* ✂️ 一族刻意站在不可走格上的实体：可锯的大树／可砸的巨石本身就蹲在障碍格里——
   它站在那儿就是为了挡你的路。所以下面几道护栏里它豁免「站在可达格上」，
   但账必须换成更硬的一条：**四正邻里至少一格可达**。
   approach 判定用的是搭话半径（障碍格踩不进去，只可能从邻格开口），
   邻格全封＝永远走近不了＝弹窗永远不开＝捷径等于没做，还往 st.opened 里白堆 id */
function assertCarveApproachable(map, reach, tag) {
    map.entities.filter((e) => e.kind === "carve").forEach((e) => {
        const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
            const nx = e.x + dx, ny = e.y + dy;
            return nx >= 0 && ny >= 0 && nx < map.width && ny < map.height && reach.has(ny * map.width + nx);
        });
        assert.ok(near, `${tag} ${e.id} 四正邻没有一格可达：永远走近不了它，砍不开也绕不回`);
        /* 反向也钉：它就该站在不可走的格上，否则「挡路的树」是个摆设 */
        assert.ok(!M.WALKABLE[map.grid[e.y * map.width + e.x]],
            `${tag} ${e.id} 站在可行走格上：这一族的成立前提就是它本身是障碍`);
    });
}

test("12 章地图：地形可走且所有实体从出生点可达", () => {
    ZID.forEach((zid) => {
        const map = M.generate(zid);
        assert.ok(map, `${zid} 生成失败`);
        /* 「可走区域过小」的线按幅面归一：300 格是给默认幅面定的绝对值（占 34.7%），
           图幅分档后直接拿它量子鼠（32×22）就是误报。
           折成占比再乘回本章幅面＝默认尺寸的章线值仍是 300，一格没松 */
        const minWalk = Math.round(300 * (map.width * map.height) / (M.DEFAULT_SIZE.w * M.DEFAULT_SIZE.h));
        const walkable = map.grid.filter((t) => M.WALKABLE[t]).length;
        assert.ok(walkable > minWalk, `${zid} 可走区域过小: ${walkable}（线 ${minWalk}）`);
        const reach = reachable(map.grid, map.spawn);
        const stranded = map.entities.filter((e) => e.kind !== "carve" && !reach.has(e.y * map.width + e.x));
        assert.deepStrictEqual(stranded.map((e) => e.id), [], `${zid} 存在不可达实体`);
        assertCarveApproachable(map, reach, zid);
    });
});

/* ---------- 软锁护栏（门禁方案的前置）----------
   上面那条只验第 0 片。将来任何「不拿道具过不去」的门禁，成立的前提都是
   **推进四件套在每一片山野上都必然存在且走得到**：委托村民（路引与铜钥的唯一来路）、
   妖洞、跑鞋、本界风物。一旦某片把村民刷成不可达，门禁当场变死局，
   而玩家看到的症状是「游戏坏了」——这是最贵的一类 bug，必须先钉住再谈门禁。
   ⚠️ 用例名里那串「NG+0/1/2」是历史遗留的叫法：它拧的是 setVariant 那三片（种子随片号换），
   与周目无关——产品路径永远第 0 片，NG+ 清进度但不换种子（2026-10-10 §1.57 回源查过）。 */
test("软锁护栏：12 章 × NG+0/1/2 共 36 张图，推进四件套全部存在且从出生点可达", () => {
    const KEY_PARTS = [
        [(e) => e.kind === "npc", "委托村民（路引与铜生肖钥的唯一来路）"],
        [(e) => e.kind === "door", "妖洞"],
        [(e) => e.item === "shoe", "👟 跑鞋"],
        [(e) => e.item === "prop", "本界风物"]
    ];
    ZID.forEach((zid) => {
        [0, 1, 2].forEach((cycle) => {
            const tag = `${zid} NG+${cycle}`;
            const map = M.generate(zid, cycle);
            const reach = reachable(map.grid, map.spawn);
            const stranded = map.entities.filter((e) => e.kind !== "carve" && !reach.has(e.y * map.width + e.x));
            assert.deepStrictEqual(stranded.map((e) => e.id), [], `${tag} 存在不可达实体（软锁温床）`);
            assertCarveApproachable(map, reach, tag);
            KEY_PARTS.forEach(([fn, label]) => {
                const hits = map.entities.filter(fn);
                assert.ok(hits.length >= 1, `${tag} 缺少${label}：门禁方案的前提是每轮都有来路`);
                assert.ok(hits.some((e) => reach.has(e.y * map.width + e.x)), `${tag} 的${label}不可达`);
            });
            /* 领袖四件套要**有数据支撑**才算数：mapdata 给每章都摆了 prince/princess 两只壳，
               辰龙的 princess 背后没有 dragon_princess 这条 def，由 `gamemap.js:602`「数据缺号直接跳过」。
               判据必须来自 data.json 的名册，不许写死章名（「两位领袖假设」的唯一正确解法是数据驱动） */
            const backed = (t) => map.entities.some((e) => e.tier === t && ENEMY_IDS.has(e.enemyId));
            assert.ok(backed("king"), `${tag} 王座没有数据支撑`);
            assert.ok(backed("prince"), `${tag} 王子没有数据支撑`);
            assert.strictEqual(backed("princess"), ENEMY_IDS.has(zid + "_princess"),
                `${tag} 郡主的可支撑性与 data.json 名册不一致：either 漏配该章郡主，either 空壳被当成了真领袖`);
        });
    });
});

/* ---------- ✂️ 砍砸点生成账 ----------
   这一族唯一的正当性就是「值得烧一把工具」：位置不靠骰子，靠当场 BFS 量出来的绕行步数，
   凑不足 CARVE_MIN_SAVE 步的压根不入册。落错材质格＝锯错脸；落在障带上＝把闸口作废；
   id 不带变体号＝两片山野共用一本 opened 账，读档把上一片的口子算到这一片头上。
   猪界（raftwood）按矮尺：它锯的是修筏的料不是捷径，尺子量「挡不挡路」而非「省几步」。 */
test("✂️ 砍砸点：只有名册三界有、落对材质、绝不落障带、捷径族省得够本、猪界按矮尺、id 带坐标与变体号", () => {
    ZID.forEach((zid) => {
        const mat = M.CARVE_CHAPTERS[zid];
        for (let variant = 0; variant < 4; variant++) {
            const map = M.generate(zid, variant);
            const tag = `${zid}#${variant}`;
            const carves = map.entities.filter((e) => e.kind === "carve");
            if (!mat) {
                assert.strictEqual(carves.length, 0, `${tag} 不在名册里却长出砍砸点：捷径不该由第二处硬编码决定`);
                return;
            }
            assert.ok(carves.length >= 1 && carves.length <= M.CARVE_MAX,
                `${tag} 砍砸点 ${carves.length} 处，落在 1~${M.CARVE_MAX} 之外`);
            assert.strictEqual(map.stat.carves, carves.length, `${tag} stat 自报的砍砸数与名册不符：这就是给存档看的账`);
            const tile = M.BAND_TILE[mat];
            const banned = map.river ? new Set(map.river.water) : new Set();
            carves.forEach((e) => {
                assert.strictEqual(e.material, mat, `${tag} ${e.id} 的材质外皮与本章不符`);
                assert.strictEqual(map.grid[e.y * map.width + e.x], tile, `${tag} ${e.id} 没落在 ${mat} 格上：锯挂在别的脸上`);
                assert.ok(!banned.has(e.y * map.width + e.x), `${tag} ${e.id} 落在障带上：锯穿带子等于把闸口作废`);
                /* 猴羊买的是捷径（8 步起），猪备的是修筏的料（挡路即配，矮尺） */
                const floor = mat === "raftwood" ? M.CARVE_RAFT_MIN_SAVE : M.CARVE_MIN_SAVE;
                assert.ok(e.detour - 2 >= floor, `${tag} ${e.id} 只省 ${e.detour - 2} 步：凑不足 ${floor} 就不配挂这张脸`);
                assert.strictEqual(e.id, "carve" + (variant ? "#" + variant : "") + "_" + e.x + "_" + e.y,
                    `${tag} id 与坐标或变体号对不上：opened 账会跨片错位`);
            });
            for (let i = 0; i < carves.length; i++) {
                for (let j = i + 1; j < carves.length; j++) {
                    assert.ok(Math.abs(carves[i].x - carves[j].x) + Math.abs(carves[i].y - carves[j].y) >= M.CARVE_SPACING,
                        `${tag} 两处砍砸点贴着脸：等于把一件东西切两半`);
                }
            }
            /* ⛏️ 锤凿／✂️ 短锯与各族砍点是一对：没有活可干就不发工具（空头支票由这条拦着） */
            const chisel = map.entities.filter((e) => e.item === "chisel");
            const saw = map.entities.filter((e) => e.item === "saw");
            if (mat === "rock") {
                assert.strictEqual(chisel.length, carves.length ? 1 : 0, `${tag} 锤凿与砍石点的配对断了：${chisel.length} 枚凿子、${carves.length} 处石`);
                chisel.forEach((e) => assert.strictEqual(e.id, "chisel" + (variant ? "#" + variant : ""), `${tag} 锤凿 id 不带变体号：旧档会把它吃掉`));
            } else {
                assert.strictEqual(chisel.length, 0, `${tag} 别的界撒出锤凿：几界几套工具混成一套账`);
            }
            if (mat === "raftwood") {
                assert.strictEqual(saw.length, carves.length ? 1 : 0, `${tag} 短锯与修筏木的配对断了：${saw.length} 把锯、${carves.length} 棵树——修筏人的门只能开在这把锯上`);
                saw.forEach((e) => assert.strictEqual(e.id, "saw" + (variant ? "#" + variant : ""), `${tag} 短锯 id 不带变体号：旧档会把它吃掉`));
                /* 作者口径「猪不掷骰子」：want 直接要满 CARVE_MAX——但满标不是恒成立，
                   矮尺下也有凑不齐的片，所以这里按实数对撞，不拿 CARVE_MAX 当恒等式 */
                assert.ok(carves.length <= M.CARVE_MAX && (carves.length ? saw.length === 1 : saw.length === 0),
                    `${tag} 修筏木与锯的账不配对：${carves.length} 棵树、${saw.length} 把锯`);
            } else {
                assert.strictEqual(saw.length, 0, `${tag} 猪界之外撒出短锯：破筏的账漏到了别界`);
            }
            /* 同一章同一变体连砍砸账一起完全确定 */
            assert.strictEqual(JSON.stringify(M.generate(zid, variant)), JSON.stringify(map), `${tag} 砍砸账不随种子复现`);
        }
    });
});

/* ---------- 🗺 图幅分档：尺寸是「这张图的属性」，不是全局常量 ----------
   分档的理由一条都不是"换个尺寸好看"：障带章（河／山／林）的门禁靠的是绕路的步数与掉血，
   图幅小就意味着「这不很近吗，绕一下就行」；子鼠是教学界，第一脚就该看见出口与第一只怪。 */
test("🗺 图幅分档：障带章与辰龙必须大于默认幅面、子鼠必须缩小、没登记的章一字不动", () => {
    const D = M.DEFAULT_SIZE, dArea = D.w * D.h;
    const areaOf = (zid) => { const s = M.sizeOf(zid); return s.w * s.h; };

    /* 登记名写错一个字母＝静默回落默认档：玩家看到的是"这一界没变大"，测试却一路全绿 */
    Object.keys(M.CHAPTER_SIZE).forEach((zid) =>
        assert.ok(ZID.includes(zid), `CHAPTER_SIZE 登记的 ${zid} 不是章节 id（打错的档等于没登记）`));

    /* 障带章的名单从数据表取，不写死章名 */
    Object.keys(M.CHAPTER_BARRIERS).forEach((zid) =>
        assert.ok(areaOf(zid) > dArea, `${zid} 有障带却不大过默认幅面：绕路的代价撑不起来`));
    assert.ok(areaOf("dragon") > dArea, "辰龙是终局界，幅面该压得住");
    ["sheep", "monkey"].forEach((zid) =>
        assert.strictEqual(M.sizeOf(zid), M.MAP_SIZES.GATE, `${zid} 该落在 GATE 档`));
    /* 终章独档：面积至少是 GATE 的两倍（作者 2026-10-02 拍板，配套的是那一界新开的龙迷宫） */
    assert.strictEqual(M.sizeOf("dragon"), M.MAP_SIZES.COLOSS, "辰龙该落在 COLOSS 档");
    assert.ok(M.MAP_SIZES.COLOSS.w * M.MAP_SIZES.COLOSS.h >= 2 * M.MAP_SIZES.GATE.w * M.MAP_SIZES.GATE.h,
        `COLOSS 不到 GATE 的两倍（${M.MAP_SIZES.COLOSS.w * M.MAP_SIZES.COLOSS.h} vs ${M.MAP_SIZES.GATE.w * M.MAP_SIZES.GATE.h}）：终章那句「至少两倍」没兑现`);
    ["ox", "chicken", "pig"].forEach((zid) =>
        assert.strictEqual(M.sizeOf(zid), M.MAP_SIZES.WIDE, `${zid} 该落在 WIDE 档`));
    assert.strictEqual(M.sizeOf("rat"), M.MAP_SIZES.SMALL, "子鼠该落在 SMALL 档");
    assert.ok(areaOf("rat") < dArea, "子鼠缩小没生效");

    /* 没登记的章必须逐字回到默认档——这是"那一界的几何与改动前相同"的前提。
       ⚠️ 这里只钉关系，不钉数字：默认幅面是 🌀 迷宫那条线正在调的量（2026-10 已从 36×24
       抬过一档，后面还要按实测格点阵再挪），写死 W/H 就等于把别人的调参变成一个"测试坏了"
       的假红灯。关系钉子有四条：未登记章＝默认档、默认档不与任何档并格、
       SMALL 面积 < 默认档 < WIDE 面积（缩小档真的小、放大档真的大）、各档面积两两不等
       （撞车＝分档塌成同一格，玩家看不出区别）。 */
    ZID.filter((zid) => !(zid in M.CHAPTER_SIZE)).forEach((zid) => {
        assert.strictEqual(M.sizeOf(zid), D, `${zid} 没登记却不在默认档`);
    });
    assert.ok(!Object.keys(M.MAP_SIZES).some((k) => M.MAP_SIZES[k] === D),
        "默认档被并进了某一档：改那一档会静默改掉所有未登记章的几何");
    const area = (s) => s.w * s.h;
    assert.ok(area(M.MAP_SIZES.SMALL) < area(D) && area(D) < area(M.MAP_SIZES.WIDE),
        `默认档必须夹在 SMALL 与 WIDE 之间（现 ${area(M.MAP_SIZES.SMALL)} / ${area(D)} / ${area(M.MAP_SIZES.WIDE)}）`);
    const tierAreas = Object.keys(M.MAP_SIZES).map((k) => area(M.MAP_SIZES[k]));
    assert.strictEqual(new Set(tierAreas).size, tierAreas.length, "档位面积撞车：分档塌成同一格");

    /* 生成器真的按档切了幅面，且实体都落在这一界自己的格子里（切晚了＝拿上一界的宽度打平索引） */
    ZID.forEach((zid) => {
        const map = M.generate(zid);
        const s = M.sizeOf(zid);
        assert.strictEqual(map.width, s.w, `${zid} 的 width 与 sizeOf 不一致`);
        assert.strictEqual(map.height, s.h, `${zid} 的 height 与 sizeOf 不一致`);
        assert.strictEqual(map.grid.length, s.w * s.h, `${zid} 的格子数组与幅面不符`);
        map.entities.forEach((e) => assert.ok(e.x >= 0 && e.x < map.width && e.y >= 0 && e.y < map.height,
            `${zid} 的实体 ${e.id} 落在 (${e.x},${e.y})，超出本界幅面 ${map.width}×${map.height}`));
    });
});

test("C1 固定洞图 15×11 全连通，切洞与回外层都同步图幅", () => {
    const outside = M.generate("dragon");
    const salt = M.runSaltOf();
    try {
        const cave = M.generateCave("dragon");
        assert.strictEqual(cave.width, 15, "洞图宽度不再是拍板的 15 格");
        assert.strictEqual(cave.height, 11, "洞图高度不再是拍板的 11 格");
        assert.strictEqual(M.MAP_W, cave.width, "生成洞图后模块宽度没切过去");
        assert.strictEqual(M.MAP_H, cave.height, "生成洞图后模块高度没切过去");
        assert.strictEqual(cave.grid.length, cave.width * cave.height, "洞图格子数组与幅面不符");
        assert.strictEqual(M.CAVE_LAYOUT.length, cave.height, "布局行数与洞图高度不符");
        M.CAVE_LAYOUT.forEach((row, y) => {
            assert.strictEqual(row.length, cave.width, `洞图第 ${y} 行宽度不符`);
            Array.from(row).forEach((cell, x) => {
                assert.strictEqual(cave.grid[y * cave.width + x], cell === "#" ? M.T.WALL : M.T.PATH,
                    `洞图布局第 ${y},${x} 格没按固定字符生成`);
            });
        });
        const walkable = cave.grid.filter((t) => M.WALKABLE[t]).length;
        assert.strictEqual(reachable(cave.grid, cave.spawn).size, walkable, "洞里有走不到的可行走格");
        assert.ok(M.canWalk(cave.grid, cave.spawn.x, cave.spawn.y), "玩家进洞落点是墙");
        assert.ok(M.canWalk(cave.grid, cave.exit.x, cave.exit.y), "洞外返回落点是墙");
        assert.deepStrictEqual(cave.exit, cave.spawn, "进洞与回外层的落点不再重合");
        assert.strictEqual(M.runSaltOf(), salt, "固定洞图不该改动外层随机盐");
        assert.deepStrictEqual(M.generateCave("rat").grid, cave.grid, "洞内布局不应随章节或随机种子改变");
    } finally {
        M.setMapSize(outside.width, outside.height);
    }
    const back = M.generate("dragon");
    assert.strictEqual(back.width, outside.width, "回外层后章节宽度没恢复");
    assert.strictEqual(back.height, outside.height, "回外层后章节高度没恢复");
});

test("同章节同轮次生成完全确定（存档只需记录已清理实体 id）", () => {
    const a = JSON.stringify(M.generate("tiger"));
    const b = JSON.stringify(M.generate("tiger"));
    assert.strictEqual(a, b);
    assert.notStrictEqual(JSON.stringify(M.generate("tiger", 1)), a, "cycle 应换一片地形");
});

test("每章都具备完整推进链与配点模板：领袖 → 王座，王座位于出口东侧", () => {
    ZID.forEach((zid) => {
        const map = M.generate(zid);
        const tiers = map.entities.map((e) => e.tier);
        const kinds = map.entities.map((e) => e.kind);
        const budget = M.budgetFor(zid);
        assert.ok(tiers.includes("king"), `${zid} 缺少王`);
        assert.ok(tiers.includes("prince"), `${zid} 缺少王子`);
        /* 推进链的四件套任何模板都不许裁掉：委托换钥、跑步解锁、妖洞、本界风物 */
        assert.ok(kinds.includes("npc"), `${zid} 缺少委托村民`);
        assert.ok(kinds.includes("door"), `${zid} 缺少妖洞`);
        assert.ok(kinds.includes("item") && map.entities.some((e) => e.item === "shoe"), `${zid} 缺少跑鞋`);
        assert.ok(map.entities.some((e) => e.item === "prop"), `${zid} 缺少本界风物`);
        assert.ok(kinds.includes("chest"), `${zid} 缺少宝箱`);
        const king = map.entities.find((e) => e.tier === "king");
        assert.ok(king.x > map.spawn.x + 10, `${zid} 王座离出口太近`);
        /* 配点必须真的按模板走（模板差异是这章新鲜感的来源，静默回落到旧口径等于没改） */
        const countOf = (fn) => map.entities.filter(fn).length;
        assert.strictEqual(countOf((e) => e.kind === "chest"), budget.chest, `${zid} 宝箱数偏离 ${M.CHAPTER_BUDGET[zid]} 模板`);
        assert.strictEqual(countOf((e) => e.kind === "shrine"), budget.shrine, `${zid} 篝火数偏离模板（sparse 档就是没有篝火）`);
        /* 灯单独查这一句是必须的：灯数就是本章的视野半径，地志写「10 盏」而地上只撒得出 5 盏，
           玩家那一侧是整界黑着走完——而宝箱/怪那两条 assert 一律看不见这件事 */
        assert.strictEqual(countOf((e) => e.item === "lamp"), budget.lamp,
            `${zid} 地志与 HUD 报的是 ${budget.lamp} 盏，地上真撒出 ${countOf((e) => e.item === "lamp")} 盏：能见度不能只对表不对地`);
        /* 🤝 守圈的成员不在这本预算账里：它们是本章性格的加菜（群居 2 群、可群可独约六成一群），
           不占 BUDGETS 三档——把加菜记进配点账，等于以后谁调扎堆档位就悄悄动了野怪预算 */
        assert.strictEqual(countOf((e) => e.kind === "enemy" && !e.unique && !e.pack), budget.normal + budget.demon + budget.captain, `${zid} 野怪数偏离模板`);
        assert.strictEqual(countOf((e) => e.item === "prop"), budget.prop, `${zid} 本界风物枚数偏离模板`);
    });
});

test("四种配点模板互不重复，且各有明确的取舍指向", () => {
    const B = M.BUDGETS;
    assert.strictEqual(Object.keys(B).length, 4);
    /* sparse：没篝火、宝箱少、怪更多 —— 资源紧张 */
    assert.strictEqual(B.sparse.shrine, 0, "资源稀疏档必须有篝火缺口");
    assert.ok(B.sparse.chest < B.standard.chest && B.sparse.normal > B.standard.normal);
    /* swarm：视野给满、野怪近两倍 —— 包围战 */
    assert.ok(B.swarm.lamp >= 10 && B.swarm.normal >= B.standard.normal * 2);
    /* throne：终章最暗——这一句在基准表里读得出，但放大之后它不再是"灯最少"而是"每盏灯摊到的地最多"
       （辰龙 10 盏摊 5130 格＝每盏 513，丑牛 7 盏摊 1998 格＝每盏 285）。两把尺都钉上，
       免得有人照旧口径把终章的灯删回 5 盏、却把"最暗"当成已经验过了 */
    assert.ok(B.throne.lamp < B.standard.lamp, "终章基准档该比常规档少灯");
    const darkOf = (zid) => { const s = M.sizeOf(zid); return (s.w * s.h) / M.budgetFor(zid).lamp; };
    const darkest = ZID.reduce((a, z) => (darkOf(z) > darkOf(a) ? z : a), ZID[0]);
    assert.strictEqual(darkest, "dragon", `全表最暗的该是辰龙，现读是 ${darkest}（每盏灯摊 ${Math.round(darkOf(darkest))} 格）`);
    /* 只增不减：查表这一手只许让大图变肥，一界都不许被压回比基准更穷 */
    ZID.forEach((zid) => {
        const b = M.BUDGETS[M.CHAPTER_BUDGET[zid]], g = M.budgetFor(zid);
        ["normal", "demon", "captain", "chest", "shrine", "lamp"].forEach((k) =>
            assert.ok(g[k] >= b[k], `${zid} 的 ${k} 被图幅系数压到 ${g[k]}，低于基准 ${b[k]}：这一手只许加不许减`));
        ["npc", "shoe", "door", "prop"].forEach((k) =>
            assert.strictEqual(g[k], 1, `${zid} 的 ${k} 不该跟着幅面走：那是「每章一次」的口径`));
    });
    /* 同档内幅面单调：稀疏档里大图的那界拿得比小图的多，系数真在乘 */
    assert.ok(M.budgetFor("sheep").lamp > M.budgetFor("ox").lamp, "GATE 的稀疏界该比 WIDE 的稀疏界多灯，否则系数没生效");
    assert.ok(M.budgetFor("dragon").chest > M.budgetFor("monkey").chest, "终章的宝箱该多于 GATE 的常规界");
    /* 12 章全部落在模板上，且同星域内不出现连续两章同档 */
    const names = Object.values(M.CHAPTER_BUDGET);
    assert.strictEqual(names.length, 12);
    assert.ok(C.CHAPTER_ORDER.every((zid) => !!B[M.CHAPTER_BUDGET[zid]]), "有章节的模板名不存在");
    assert.strictEqual(M.CHAPTER_BUDGET.rat, "standard", "第一章必须是常规档");
    assert.strictEqual(M.CHAPTER_BUDGET.dragon, "throne", "终章必须是王座档");
    for (let i = 1; i < C.CHAPTER_ORDER.length; i++) {
        assert.notStrictEqual(M.CHAPTER_BUDGET[C.CHAPTER_ORDER[i]], M.CHAPTER_BUDGET[C.CHAPTER_ORDER[i - 1]],
            `${C.CHAPTER_ORDER[i]} 与上一章同模板，读起来像同一章`);
    }
});

test("📏 空旷尺：站任意一格走到最近一件能拿的东西不超 20 步、每千格不少于 6 件", () => {
    /* 这把尺量的是体验，不是表：表对得上而地上仍是四十格无人区，玩家读到的还是「空」。
       2026-10-03 辰龙 86×54 就是这么被量出来的——配点 14 件摊 3055 格，中位 25 步、角落 67 步。 */
    const isPrize = (e) => e.kind === "chest" || e.kind === "shrine" || e.kind === "door" ||
        e.item === "lamp" || e.item === "shoe" || e.item === "prop";
    const quantile = (arr, p) => {
        const s = arr.slice().sort((a, b) => a - b);
        return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0;
    };
    /* 多源 BFS：源＝本章地上真撒得出的那一件件补给 */
    function nearest(map) {
        const W = map.width, H = map.height, grid = map.grid;
        const dist = new Int32Array(W * H).fill(-1);
        const queue = [];
        map.entities.filter(isPrize).forEach((e) => {
            const i = e.y * W + e.x;
            if (M.WALKABLE[grid[i]]) { dist[i] = 0; queue.push(i); }
        });
        for (let head = 0; head < queue.length; head++) {
            const i = queue[head], x = i % W, y = (i - x) / W;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
                const j = ny * W + nx;
                if (dist[j] !== -1 || !M.WALKABLE[grid[j]]) return;
                dist[j] = dist[i] + 1; queue.push(j);
            });
        }
        const vals = [];
        for (let i = 0; i < W * H; i++) if (dist[i] >= 0) vals.push(dist[i]);
        return vals;
    }
    /* 🐉 搬运族的还原写在文件顶上（unrelief）：怪口尺那条红证要用同一个口径 */
    const CYC = 8;
    const ruler = (zid, pre) => {
        const all = [];
        let prizes = 0;
        for (let c = 0; c < CYC; c++) {
            const map = pre ? unrelief(M.generate(zid, c)) : M.generate(zid, c);
            all.push(...nearest(map));
            prizes += map.entities.filter(isPrize).length;
        }
        return { med: quantile(all, 0.5), p90: quantile(all, 0.9), perK: 1000 * prizes / all.length };
    };
    ZID.forEach((zid) => {
        const r = ruler(zid);
        assert.ok(r.med <= 20,
            `${zid} 平均走 ${r.med} 步才碰得到一件能拿的东西（p90 ${r.p90}、每千格 ${r.perK.toFixed(1)} 件）：配点没跟上这一界的图幅`);
        assert.ok(r.perK >= 6,
            `${zid} 每千可走格只有 ${r.perK.toFixed(1)} 件补给：幅面放大而配点没跟着放，这就是那句「空」`);
    });
    /* 红证：把终章系数按回 1（＝放大前那套配点摊在 90×57 上），尺必须当场量出空。
       这一刀是为了证明上面两条 assert 不是被现表喂出来的自证 */
    const saved = M.SIZE_SCALE.COLOSS;
    try {
        M.SIZE_SCALE.COLOSS = 1;
        const r = ruler("dragon", true);
        assert.ok(r.med > 20 && r.perK < 6,
            `红证没红：辰龙摘掉图幅系数后中位 ${r.med} 步、每千格 ${r.perK.toFixed(1)} 件，仍在尺内——这条量的是别的东西`);
    } finally {
        M.SIZE_SCALE.COLOSS = saved;
    }
});

test("🎯 怪口尺：站任意一格走十几步就该撞见一只野怪，大图界不许比常规界更稀", () => {
    /* 与上一条 📏 同一族、不是同一把尺：那条量「地上有没有东西可拿」，这条量「画面里有没有活物」。
       作者的口径是「有的地图太空旷，可以增加怪物的数量」——补给那一半 §1.38 接了，这一半靠野怪配点。
       判据为什么要有「不比常规界稀」那一句：SIZE_SCALE 是**边长尺度**，野怪跟着它放的结果是
       越大越稀（把大图那三档的野怪系数按回这把尺现读：辰龙 9.3 只/千格 vs 卯兔 11.6、午马 11.4），
       所以「按图幅放大」这件事本身
       在这条尺上是量不出来的——必须拿大图那一组的最稀一界去顶小图那一组的最稀一界。*/
    /* 领袖与王不算：那是主线，不是活物密度。
       🤝 扎堆成员也不算：MOB_SCALE 那把尺量的是配点摊密度，而扎堆是按生肖性格撒的加菜——
       把它算进来，两组的对比就同时在量两件事（群居章多在中小图那一侧），这把尺会拿扎堆的
       倾斜冒充 MOB_SCALE 的失衡（2026-10-08 实测：大图最稀 13.2 vs 小图最稀 13.3，差 0.1，纯倾斜）。
       扎堆自己的合法性另有用例盯着（圈数、成员数、落格），密度下限只会因它上浮，不会漏底 */
    const isMob = (e) => e.kind === "enemy" && !e.unique && !e.pack;
    const BIG = ["ox", "sheep", "monkey", "chicken", "pig", "dragon"];   /* WIDE／GATE／COLOSS 那 6 界 */
    const SMALLISH = ["rat", "rabbit", "snake", "horse", "dog", "tiger"]; /* SMALL／DEFAULT 那 6 界（系数 1，一个都没动） */
    const quantile = (arr, p) => {
        const s = arr.slice().sort((a, b) => a - b);
        return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0;
    };
    function nearestMob(map) {
        const W = map.width, H = map.height, grid = map.grid;
        const dist = new Int32Array(W * H).fill(-1);
        const queue = [];
        map.entities.filter(isMob).forEach((e) => {
            const i = e.y * W + e.x;
            if (M.WALKABLE[grid[i]]) { dist[i] = 0; queue.push(i); }
        });
        for (let head = 0; head < queue.length; head++) {
            const i = queue[head], x = i % W, y = (i - x) / W;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
                const j = ny * W + nx;
                if (dist[j] !== -1 || !M.WALKABLE[grid[j]]) return;
                dist[j] = dist[i] + 1; queue.push(j);
            });
        }
        const vals = [];
        for (let i = 0; i < W * H; i++) if (dist[i] >= 0) vals.push(dist[i]);
        return vals;
    }
    const CYC = 8;
    const ruler = (zid, pre) => {
        const all = [];
        let mobs = 0;
        for (let c = 0; c < CYC; c++) {
            const map = pre ? unrelief(M.generate(zid, c)) : M.generate(zid, c);
            all.push(...nearestMob(map));
            mobs += map.entities.filter(isMob).length;
        }
        return { med: quantile(all, 0.5), p90: quantile(all, 0.9), perK: 1000 * mobs / all.length, mobs };
    };
    const READ = {};
    ZID.forEach((zid) => { READ[zid] = ruler(zid); });
    ZID.forEach((zid) => {
        assert.ok(READ[zid].perK >= 11,
            `${zid} 每千可走格只有 ${READ[zid].perK.toFixed(1)} 只野怪（八片合计 ${READ[zid].mobs} 只）：这一界的活物密度回到了「走十几步没人」那一档`);
        assert.ok(READ[zid].med <= 14,
            `${zid} 平均走 ${READ[zid].med} 步才撞见一只野怪（p90 ${READ[zid].p90}）：配点跟着图幅放的那一手没落到野怪身上`);
    });
    const thinnestBig = Math.min.apply(null, BIG.map((z) => READ[z].perK));
    const thinnestSmall = Math.min.apply(null, SMALLISH.map((z) => READ[z].perK));
    assert.ok(thinnestBig >= thinnestSmall,
        `大图那一组最稀的 ${thinnestBig.toFixed(1)} 只/千格，小图那一组最稀的 ${thinnestSmall.toFixed(1)}：`
        + `野怪跟着边长尺度放，越大的界反而越空——MOB_SCALE 那把尺没生效`);
    /* 红证：把终章的野怪系数按回 SIZE_SCALE（＝放大前那一族读法），两把尺必须一起量出空。
       图幅抬到 5130 格之前只有密度那把会红（中位仍在线内）；地更大了、同一批怪摊得更远，
       现在连「走十几步撞见一只」那一句也一起破（实测 9.3 只/千格、中位 15 步）。 */
    const saved = M.MOB_SCALE.COLOSS;
    try {
        M.MOB_SCALE.COLOSS = M.SIZE_SCALE.COLOSS;
        const r = ruler("dragon", true);
        assert.ok(r.perK < 11 && r.med > 14,
            `红证没红：辰龙按边长尺度放野怪仍有 ${r.perK.toFixed(1)} 只/千格、中位 ${r.med} 步——这条量的是别的东西`);
        const back = Math.min.apply(null, BIG.map((z) => (z === "dragon" ? r.perK : READ[z].perK)));
        assert.ok(back < thinnestSmall, `红证没红：按回 1.9 倍后大图最稀仍 ${back.toFixed(1)} ≥ 小图最稀 ${thinnestSmall.toFixed(1)}，那句相对判据是空转`);
    } finally {
        M.MOB_SCALE.COLOSS = saved;
    }
});

/* ---------- 🚚 无人区搬运（不再只认终章） ----------
   两把密度尺量的是「平均走几步」，读不出那 60 步一格：辰龙配点摊满 5130 格后 med 只有 9 步，
   最远那一格却要 60 步——站在上面往回走，一路开不了箱也没人可打。这一族只做搬运（件数、编号、
   随机流一格不动），所以护栏的量法是先搬、再还原，拿同一张图两头对撞。
   2026-10-22 作者拍「为最荒那一格开新的一族改动」：这一族从此按**现读这一片的尖刺**决定进不进，
   不再按生肖白名单。尾巴尺十二界×八片实测：每界八片的中位只有 12~38 步，可最差那一片能到
   81 步（未羊#5）——「幅面小就不会荒」被量翻了，尖刺是墙把直线折成绕路折出来的，与幅面无关。
   所以这一族的护栏同时锁两头：过线的必须拉近（否则闸白设），没过线的一件不许动（否则老档漂位）。
   下面这些数不读实现里的常量：20 步那把尺与 📏 空旷尺同口径，2~5 步是「成对算一站」的承诺本身，
   触发线是本文件与实现共用的**唯一**一把（M.FAR_TRIGGER，写死数字＝改实现时护栏不红） */
test("🚚 无人区搬运：尖刺过线的片子都把最远那一格拉近，没过线的一件不新增也不挪", () => {
    const isPrize = (e) => e.kind === "chest" || e.kind === "shrine" || e.kind === "door" ||
        e.item === "lamp" || e.item === "shoe" || e.item === "prop";
    const isMob = (e) => e.kind === "enemy" && !e.unique && !e.pack;
    const l1 = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    /* 多源 BFS：每格到「最近的一件」几步；两族各算一遍，取小＝这一格有多荒 */
    const field = (map, src) => {
        const W = map.width, H = map.height, g = map.grid;
        const d = new Int32Array(W * H).fill(-1), q = [];
        src.forEach((e) => {
            if (!M.WALKABLE[g[e.y * W + e.x]]) return;
            const i = e.y * W + e.x;
            if (d[i] >= 0) return;
            d[i] = 0; q.push(i);
        });
        for (let h = 0; h < q.length; h++) {
            const i = q[h], x = i % W, y = (i - x) / W;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
                const j = ny * W + nx;
                if (d[j] >= 0 || !M.WALKABLE[g[j]]) return;
                d[j] = d[i] + 1; q.push(j);
            });
        }
        return d;
    };
    const statOf = (vals) => {
        const s = vals.slice().sort((a, b) => a - b);
        return { max: s[s.length - 1], med: s[Math.floor(s.length / 2)], starve: vals.filter((v) => v > 20).length };
    };
    const want = (map) => {
        const p = field(map, map.entities.filter(isPrize)), m = field(map, map.entities.filter(isMob));
        const pv = [], mv = [], wv = [];
        for (let i = 0; i < p.length; i++) {
            if (p[i] < 0 || m[i] < 0) continue;
            pv.push(p[i]); mv.push(m[i]); wv.push(Math.min(p[i], m[i]));
        }
        return { p, m, P: statOf(pv), M: statOf(mv), W: statOf(wv) };
    };
    /* 搬运前的尖刺：口径与 🌫 尾巴尺一致——只数「从出生点真走得到、且两族都铺得到」的格子。
       实现里那道闸读的是同一个口径（用出生点的 BFS 掩过一遍）：换一把尺，走不进去的角落能把
       本来不荒的图骗进这一族，那时「没过线一件不动」这条护栏就永远量不到那一刀 */
    const spikeOf = (map, f) => {
        const reach = reachable(map.grid, map.spawn);
        let mx = 0;
        for (const i of reach) {
            if (f.p[i] < 0 || f.m[i] < 0) continue;
            const v = Math.min(f.p[i], f.m[i]);
            if (v > mx) mx = v;
        }
        return mx;
    };
    const fired = [];
    const VARIANTS = [];
    ZID.forEach((zid) => { for (let c = 0; c < 8; c++) VARIANTS.push({ zid, c }); });
    for (const { zid, c } of VARIANTS) {
        const tag = `${zid}#${c}`;
        const map = M.generate(zid, c);
        const before = unrelief(M.generate(zid, c));
        const spike = spikeOf(before, want(before));
        const moves = map.stat.reliefMoves || [];
        /* 终章照旧无条件进（它搬运前八片 45~61 步，条条过线，免判＝保持现状）；
           其余十一界由现读的尖刺决定进不进——没到线的一张图都不该多走一步 */
        if (zid !== "dragon" && spike < M.FAR_TRIGGER) {
            assert.strictEqual(moves.length, 0,
                `${tag} 搬运前最远那一格 ${spike} 步，不到触发线 ${M.FAR_TRIGGER}，却搬了 ${moves.length} 件：闸漏了，老档的开箱位置会跟着漂`);
            continue;
        }
        fired.push(tag);
        assert.strictEqual(map.stat.relief, moves.length, `${tag} stat.relief 与流水条数不符`);
        assert.ok(moves.length >= 2, `${tag} 尖刺 ${spike} 步过了线，却一件都没搬：那片角落还是 ${spike} 步`);
        /* 搬过的两件不再搬第二轮：同一枚箱被挑回人堆＝白留一个空角落。
           这里只认「成对」这条流水形状（一轮＝一枚能拿的＋一位精英）；跑了几轮由下面那条加码用例钉 */
        assert.ok(moves.length % 2 === 0, `${tag} 流水是奇数：一轮该成对搬（一枚能拿的＋一位精英）`);
        /* 不掺骰子：同一片山野两次生成必须搬到同一格 */
        assert.deepStrictEqual(M.generate(zid, c).stat.reliefMoves, moves, `${tag} 两次生成搬到不同格：这一族不该碰随机流`);
        /* 件数、编号、身份一格不动——老档记的「已开／已清」全靠 id 的位置 */
        assert.deepStrictEqual(map.entities.map((e) => e.id), before.entities.map((e) => e.id),
            `${tag} 实体清单变了：搬运只该改坐标，不该增删一件`);
        map.entities.forEach((e) => {
            const old = before.entities.find((x) => x.id === e.id);
            assert.strictEqual(e.kind, old.kind, `${tag} 的 ${e.id} 身份被换了`);
        });
        const reach = reachable(map.grid, map.spawn);
        const A = want(map), B = want(before);
        /* 这一族存在的全部理由：最远那一格必须真缩短 */
        assert.ok(A.W.max < B.W.max, `${tag} 搬完最远那一格仍是 ${B.W.max} 步：搬的是个摆设`);
        assert.ok(A.W.med <= B.W.med + 1, `${tag} 「有多荒」的中位从 ${B.W.med} 涨到 ${A.W.med}：脚边那点路不该被搬运弄长`);
        /* 搬走一件不许在原地留新坑：两条尺各自的最大值与饿格数一格不让，中位数放一格浮动。
           这三句就是实现里那道「值不值」闸的每一条 limb，缺一条就量不到拆掉它的那一刀 */
        assert.ok(A.W.starve <= B.W.starve, `${tag} 饿着的格子（>20 步）从 ${B.W.starve} 涨到 ${A.W.starve}`);
        ["P", "M"].forEach((cal) => {
            assert.ok(A[cal].max <= B[cal].max,
                `${tag} 搬完之后${cal === "P" ? "补给" : "野怪"}那一族的最远一格从 ${B[cal].max} 步涨到 ${A[cal].max} 步：从人堆里抽走一件留下了新坑`);
            assert.ok(A[cal].starve <= B[cal].starve,
                `${tag} ${cal === "P" ? "补给" : "野怪"}那一族饿着的格数从 ${B[cal].starve} 涨到 ${A[cal].starve}：搬运不该把另一把尺挤爆`);
            assert.ok(A[cal].med <= B[cal].med + 1,
                `${tag} ${cal === "P" ? "补给" : "野怪"}那一族的中位从 ${B[cal].med} 涨到 ${A[cal].med}：多出的不止半步`);
        });
        for (let k = 0; k < moves.length; k += 2) {
            const pair = [moves[k], moves[k + 1]];
            const [prize, mob] = pair;
            assert.strictEqual(prize.role, "prize", `${tag} 第 ${k / 2 + 1} 轮先搬的不是「能拿的那一件」`);
            assert.strictEqual(mob.role, "mob", `${tag} 第 ${k / 2 + 1} 轮没配上看守的那一位`);
            const items = pair.map((mv) => {
                const e = map.entities.find((x) => x.id === mv.id);
                assert.ok(e, `${tag} 流水里的 ${mv.id} 不在图上`);
                assert.strictEqual(e.x, mv.to.x); assert.strictEqual(e.y, mv.to.y);
                return e;
            });
            /* 落点合法：走得到、连着出生点、不踩出生点脚边 */
            items.forEach((e) => {
                assert.ok(M.WALKABLE[map.grid[M.idx(e.x, e.y)]], `${tag} 的 ${e.id} 搬进了墙里`);
                assert.ok(reach.has(M.idx(e.x, e.y)), `${tag} 的 ${e.id} 搬进了走不到的一角：那是画上去的回报`);
                assert.ok(l1(e, map.spawn) >= 3, `${tag} 的 ${e.id} 搬到了出生点脚边`);
            });
            /* 成对那一站：挨得够近（绕进去既有的打又有的开），又不至于两件叠一格 */
            const gap = l1(items[0], items[1]);
            assert.ok(gap >= 2 && gap <= 5, `${tag} 第 ${k / 2 + 1} 轮那两件相距 ${gap} 步：不是「一站拿两样」`);
            /* 搬去的确实是「两头都荒」的那一角：还原后的图上，落点到最近一件补给与最近一只野怪都不下 20 步 */
            items.forEach((e) => {
                const i = M.idx(e.x, e.y);
                assert.ok(B.p[i] > 20 && B.m[i] > 20,
                    `${tag} 的 ${e.id} 搬去了 (${e.x},${e.y})——那地方还原后离最近补给 ${B.p[i]} 步、最近野怪 ${B.m[i]} 步：本来就不荒`);
            });
            /* 搬的是谁，钉死在这一族认领的那两张脸上：能拿的那件只从 🎁／🏮 里挑，看守只从精英里挑。
               （「从人堆里挑最冗余的那一件」只是候选排序用的粗尺，不是承诺：真正判它值不值的是
                 上面那一道「落点两头都荒、且搬完最远那一格缩短」的闸） */
            assert.ok(items[0].kind === "chest" || items[0].item === "lamp",
                `${tag} 搬走的是 ${items[0].id}（${items[0].kind}）：这一族不该动别的补给`);
            assert.strictEqual(items[1].tier, "captain", `${tag} 押去角落的不是精英，是 ${items[1].tier}`);
        }
    }
    /* 触发线不是摆设：2026-10-22 实测十二界×八片，非终章确有七片过线被接住
       （丑牛#4 47→19、未羊#1 43→31、#3 46→19、#5 81→35、申猴#4 44→27、#5 54→22、酉鸡#7 40→20）。
       一条都没有＝要么这一族被谁改回「只认终章」那道白名单，要么 FAR_TRIGGER 被抬到谁也够不着——
       两种都能躲过上面每一条逐片断言（它们现读同一个 M.FAR_TRIGGER），只有这条量的到 */
    const firedSmall = fired.filter((t) => !t.startsWith("dragon"));
    assert.ok(firedSmall.length > 0,
        `没有任何非终章的片子进过这一族（过线的一共 ${fired.length} 片，全是辰龙）：FAR_TRIGGER=${M.FAR_TRIGGER} 形同把这一族又关回终章，未羊#5 那 81 步再没人管`);
    /* 触发线本身也得对撞注释里那句推导：40＝饿格线（20 步）的两倍，「中位够得着、最差那一片才冒尖」这条
       分布账全靠这个倍数撑着。逐片断言现读的正是实现里那个数，所以把线调到 30（把「有点空」当荒，
       多数界一半的片子中招、白搬两件）在它们眼里完全合法——只有这条钉得住 */
    assert.strictEqual(M.FAR_TRIGGER, 2 * M.FAR_STARVE,
        `触发线 ${M.FAR_TRIGGER} 不再是饿格线 ${M.FAR_STARVE} 的两倍：上面注释里那句「定这么低会把有点空当荒」的推导作废，两侧都得重写`);
    assert.ok(M.FAR_TRIGGER >= 40,
        `触发线降到 ${M.FAR_TRIGGER}：十二界八片的中位就落在 12~38 步，这条线一旦低于 40 就开始管「有点空」而不是「荒」`);
    assert.ok(firedSmall.length <= 8,
        `非终章过线的片子多达 ${firedSmall.length} 片（${firedSmall.join("、")}）：这一族该治的是尖刺，不是节奏——回去查触发线是不是被谁调松了`);
});

/* ---------- 🚚 作者点名的那一格 ----------
   2026-10-22 他拍的就是「为最荒那一格开新的一族改动」，所以这一格单独钉：搬运前必须过线（闸吃得到），
   搬运后必须下线（真修紧了）。81 与 35 是当日实测，写进注释而不是断言——断言只认触发线这把公用的尺 */
test("🚚 未羊#5（搬运前 81 步＝全表最荒那一格）必须被拉回触发线以内", () => {
    /* 尖刺尺用的是文件顶部那把共用的 spikeOf：与实现里那道闸、与下面那条「加码那一轮」用例同一口径 */
    const after = spikeOf(M.generate("sheep", 5));
    const before = spikeOf(unrelief(M.generate("sheep", 5)));
    const moves = M.generate("sheep", 5).stat.reliefMoves || [];
    assert.ok(before >= M.FAR_TRIGGER,
        `未羊#5 搬运前尖刺只剩 ${before} 步（触发线 ${M.FAR_TRIGGER}）：那条 81 步的尾巴是被谁砍短的？若真是别处修好的，来把这条用例一起改了并回报作者`);
    assert.ok(after < M.FAR_TRIGGER,
        `未羊#5 搬运后尖刺仍是 ${after} 步：过了线、进了这一族，却没被拉回触发线以内（当日实测 81→35）`);
    assert.ok(moves.length >= 2, `未羊#5 一件都没搬：${before} 步的角落还是 ${before} 步`);
});

/* ---------- 🚚 加码那一轮：搬完仍过线才多跑，不多搬一件没理由的 ----------
   2026-10-22 作者拍「12 都做」的第二条：两轮用完最远那一格还站在线外的片子，再给一轮。
   实测十二界×八片（runSalt=0）：残留尖刺史 6 片 → 3 片，全表搬动 58 件 → 66 件（4 片各多搬一对）。
   为什么用条件而不是直接把 FAR_ROUNDS 写成 3：无脑跑三轮也是 6 → 3，却要搬到 78 件，
   多出来的那 12 件搬在**已经回到线内**的片子上——每多搬一件就是老档里又一格「已开的箱」挪窝。
   下面这四个数全写死、不读 M.FAR_ROUNDS / M.FAR_EXTRA：拿常量对撞常量的话，把轮数调大这一刀在
   护栏眼里完全合法（阈值自引用＝量不到）。改这些数=公开记账，得连着这段注释一起改。 */
test("🚚 加码那一轮只在搬完仍过线的那一片跑：每片至多三轮、全表 66 件、残留尖刺史 3 片", () => {
    const VARIANTS = [];
    ZID.forEach((zid) => { for (let c = 0; c < 8; c++) VARIANTS.push({ zid, c }); });
    let total = 0, hot = 0;
    const hotTags = [], extraTags = [];
    for (const { zid, c } of VARIANTS) {
        const tag = `${zid}#${c}`;
        const map = M.generate(zid, c);
        const moves = map.stat.reliefMoves || [];
        total += moves.length;
        assert.ok(moves.length <= 6,
            `${tag} 搬了 ${moves.length} 件：一轮成对两件，六件就是三轮封顶。多出来的轮数搬的是已经不需要搬的角落，` +
            `代价全落在老档的「已开箱」位置上`);
        /* 多搬的那一对必须有理由：流水按轮次排列，把最后那一轮那两件放回原位＝两轮用完的那张中间态。
           实现里那句加码读的就是这一张图的尖刺，所以这里量到的必须过线 */
        if (moves.length > 4) {
            const mid = M.generate(zid, c);
            (mid.stat.reliefMoves || []).slice(moves.length - 2).forEach((mv) => {
                const e = mid.entities.find((x) => x.id === mv.id);
                assert.ok(e, `${tag} 流水里的 ${mv.id} 不在图上`);
                e.x = mv.from.x; e.y = mv.from.y;
            });
            const spike = spikeOf(mid);
            assert.ok(spike >= M.FAR_TRIGGER,
                `${tag} 跑到第三轮时尖刺只有 ${spike} 步，早已回到触发线 ${M.FAR_TRIGGER} 以内：这一轮是多搬的，` +
                `不该跑（加码那句的条件被拆了？）`);
            extraTags.push(tag);
        }
        const after = spikeOf(map);
        if (after >= M.FAR_TRIGGER) { hot++; hotTags.push(`${tag} ${after} 步`); }
    }
    assert.ok(total <= 66,
        `十二界八片共搬 ${total} 件（实测 66＝两轮 58 件 + 过线那 4 片各加一对）：` +
        `无脑跑第三轮是 78 件。多出来的每一件都是老档里的一次挪窝，认下新数就连着这段注释一起改`);
    /* 这一族值不值：加码之后还剩几片站在外面。3 片是实测（辰龙 #0/#3/#5，47/42/42 步），
       拆掉加码那一轮就回到 6 片——这条就是那一刀的具名红 */
    assert.ok(hot <= 3,
        `搬完仍有 ${hot} 片站在线外（${hotTags.join("、")}，实测 3 片）：` +
        `加码那一轮没跑起来，或被谁拆回了两轮`);
    assert.ok(extraTags.length > 0,
        "没有一片跑到第三轮：FAR_EXTRA 形同不存在，上面那句「残留 3 片」是假的");
});

/* ---------- 🌫 尾巴尺（十二界 × 八片）----------
   前两把尺都读不出「尾巴」：📏 空旷尺量的是中位步数与每千格件数，🚚 搬运尺（2026-10-21 那一版）只管终章那四件。
   一片走到最近一件要 81 步的角落，照样能挂在中位 3 步、密度 20 件/千格的漂亮平均数底下
   （2026-10-21 实测：未羊#5 的 max=81 就是这么藏住的，而它既不是终章、也没被搬运族管过——
    第二天作者就是拿这一把量出来的数拍的「为最荒那一格开新的一族改动」）。
   这一把量四件事，全都量在**玩家真会看到的图**上（搬运之后），每界八片各算一遍：
     ① 步  最远那一格到最近「能拿的／能打的」要几步（口径与 🚚 搬运尺同一对 isPrize/isMob：
            量的是「这一段路有没有一手可做」，果树、NPC、门料这些不算一屏回报）
     ② p99 第一百位的格子——一条尾巴不是一个点，只数最远那一格会被一个尖刺骗过去
     ③ 千  超过 20 步的格子占可达格多少（20 步这条线与 📏 空旷尺同口径），用千分比避开小数比较
     ④ 眼  站在那最荒的一格上、满灯照得到的可达格数——封死的口袋会掉到个位数，这里锁它不许变小
   表里的数是**实测，不是愿望**（这一版是 2026-10-22 搬运族扩触发之后重跑的棘轮）：谁改幅面、配点、
   搬运族或选点顺序，把哪一界量得更荒了，那一界当场红。真把图修紧了，红的是「该把预算往下重定」那句提示，把数改小即可。
   ⚠️ 2026-10-21 同一个下午对拍过两条 remedy，都动不了 ①：缩幅面（90×57→64×40）max 反而从 47 跳到 55；
      配点×1.6（实体 82→117）只把 max 磨到 46。当时的结论「① 是几何不是密度，只能做棘轮」只对了一半——
      它说的两条是**摊密度**，密度确实治不了它；但把已经摆好的两件挪进那一角（搬运族）治得了。
   ✅ 2026-10-22 第三条 remedy 落地：搬运族不再只认终章，改按现读尖刺触发（M.FAR_TRIGGER）。
      ① 未羊 81→38、申猴 54→37、丑牛 47→39、酉鸡 40→39；③ 未羊 233‰→143‰、申猴 290‰→152‰、酉鸡 140‰→66‰。
      副作用要如实记：全表最荒那一格**回到辰龙（搬运后 47 步，搬运前 60~61）**——那是它自己的地板，
      下面最后一条断言锁的就是这个新事实，别再拿「终章最荒」当搬运前的旧账写进文案。 */
test("🌫 尾巴尺：十二界八片，最远一格／p99／饿格占比／满灯视野一律不许比实测棘轮更荒", () => {
    /* 四把读数用的是文件顶部那把共用的 tailRead（🌫 摇动档那条用例量的是同一对尺，
       两边各写一遍迟早分岔——分岔了这张表就量不到实现真造出来的那张图） */
    /* [最远一格, p99, 饿格千分比, 最荒那一格的满灯可见格数] —— 2026-10-22 八片最差实测棘轮（搬运后）
       上一版是 2026-10-21 搬运族还只认终章时跑的：那一版全表最荒在未羊#5（81 步，坐标 (55,8)），
       申猴#5 54 步次之，辰龙与丑牛并列 47。搬运族扩触发后这四界各自被拉近，四处 ① 一起降：
       未羊 81→38、申猴 54→37、丑牛 47→39、酉鸡 40→39，②③ 同向；其余八界一片不过线，一格没动。
       现在全表最荒那一格在辰龙#0（47 步，坐标 (88,18)）——那是它搬完之后的地板 */
    const LEDGER = {
        rat: [17, 16, 0, 62], ox: [39, 37, 109, 109], rabbit: [28, 25, 50, 69], snake: [31, 28, 87, 63],
        horse: [29, 27, 63, 65], sheep: [38, 34, 143, 100], monkey: [37, 34, 152, 72], chicken: [39, 34, 66, 107],
        dog: [30, 28, 123, 65], pig: [32, 28, 105, 103], tiger: [34, 32, 128, 50], dragon: [47, 43, 272, 175]
    };
    const all = [];
    const worstMax = {};
    ZID.forEach((zid) => {
        const cap = LEDGER[zid];
        if (!cap) { all.push(`${zid} 棘轮表里没有这一界：新加一界得同时把它的实测荒度记进来`); return; }
        for (let c = 0; c < 8; c++) {
            const g = tailRead(zid, c);
            worstMax[zid] = Math.max(worstMax[zid] || 0, g.max);
            if (g.max > cap[0]) all.push(`${zid}#${c} ① 最远一格 ${g.max} 步（棘轮 ${cap[0]}，尖刺在 ${g.maxCell}，可达 ${g.reach} 格）`);
            if (g.p99 > cap[1]) all.push(`${zid}#${c} ② p99 第 99 位是 ${g.p99} 步（棘轮 ${cap[1]}）：整条尾巴都长了，不是一个点`);
            if (g.pm > cap[2]) all.push(`${zid}#${c} ③ 超过 20 步的格子占 ${g.pm}‰（${g.starve}/${g.cells}，棘轮 ${cap[2]}‰）`);
            if (g.open < cap[3]) all.push(`${zid}#${c} ④ 最荒那一格 ${g.maxCell} 满灯只照得见 ${g.open} 格（棘轮 ${cap[3]}）：那地方快封死了`);
            /* ④ 的绝对下限（不靠棘轮也红）：满灯在最荒那一格只照到可达格的 5% 不到，说明那片
               已经不是「走半天没一手」，而是「走进去了连方向都看不见」。实测最低 5.9%，留一成余量 */
            if (g.open * 20 < g.reach) all.push(`${zid}#${c} ④ 满灯在最荒那一格只照见 ${g.open}/${g.reach} 可达格（不足 5%）：那是口袋，不是旷野`);
        }
    });
    assert.deepStrictEqual(all, [],
        `有界比 2026-10-22 的实测更荒（共 ${all.length} 条读数）：\n  ${all.join("\n  ")}\n` +
        `要么把那一界修回去，要么认下这个新荒度、把 LEDGER 里那一行改成实测值（改数=公开记账，不许悄悄抬高）`);
    /* 搬运族扩触发后的新事实（取代 2026-10-21 那条「终章不许是最荒」的负断言）：
       未羊#5 那条 81 步的尾巴已经被拉到 35 步，全表最荒那一格回到了辰龙——
       但那是它**搬完之后**的地板（搬运前 60~61 步，八片每片都进这一族）。
       所以这条锁的是「非终章任何一界都不该比辰龙的地板更荒」：真比它荒，说明那一界的尖刺过了线
       却没被拉近（闸或「值不值」那道闸坏了），或者有人把它的棘轮抬过了终章——两种都要回头重算，
       不是让文案改口。当年那句「终章最荒」指的是搬运前，别再原样写回文案 */
    const over = ZID.filter((z) => z !== "dragon" && worstMax[z] > worstMax.dragon)
        .map((z) => `${z} ${worstMax[z]} 步`);
    assert.deepStrictEqual(over, [],
        `搬运后非终章里冒出了比辰龙的地板（${worstMax.dragon} 步）更荒的界：${over.join("、")}。` +
        `要么那一过线的片子没被这一族拉近，要么它的棘轮被谁抬过了终章——两种都得回头重定这张表`);
});

/* ---------- 🌫 摇动档（同一把尾巴尺，跑在玩家真会摇到的那些骰子上）----------
   上面那张 LEDGER 量的是 runSalt=0 那一档＝老档与纯核心环境。D-1 之后新开档每局摇一颗骰子
   （js/main.js 起、js/core/state.js 存、js/save.js 读写、js/map/gamemap.js 每次建图前喂进去），
   JITTER_KEYS 那四样各 ±1 件，件数一变整片山野的落点跟着重排。2026-10-22 拿 15 颗骰子对拍过：
   1440 片取最差，11/12 界的尾巴比 LEDGER 更荒（卯兔 ① 36 步／③ 223‰，表里只有 28／50‰）——
   那句「只量玩家真会看到的那张图」当时只对老档成立。这一条把那句话补齐：骰域里的数单独记一册，
   默认档那 48 个数一字不动（往上调等于把既有承诺撤了，作者明令不许）。
   盐集固定且铺满整颗骰子的取值域（1…0xFFFFFE，js/main.js:93 那句的范围），不许随手换一颗：
   换骰子＝换一张表，红的时候没人说得清是图变荒了还是量法变了。
   ⚠️ 这是**抽样所得的最差**，不是全空间上界：四元组一共 3^4=81 种，15 颗盐每界只摇得出 12~15 种。
      它钉住的是「这 15 颗骰子里没有一界比记录的更荒」；摇出更荒的一档时把那一行改成实测值，
      同 LEDGER 一样算公开记账。 */
test("🌫 摇动档：十二界八片 × 15 颗骰子取最差，另一张棘轮表不许被悄悄抬高", () => {
    /* 骰域 1..0xFFFFFE 里固定取的 15 颗（js/main.js 那句 Math.floor(Math.random()*0xFFFFFE)+1 铺满取端点） */
    const SALTS = [1, 2, 3, 5, 8, 13, 34, 100, 777, 4242, 99991, 313337, 1048576, 8675309, 16777214];
    /* [最远一格, p99, 饿格千分比, 最荒那一格的满灯可见格数] —— 15 颗盐 × 八片取最差（搬运后）实测 2026-10-22。
       与默认档对照：卯兔 28→36 与 50‰→223‰、申猴 37→39 与 152‰→224‰、辰龙 47→52 与 272‰→303‰、
       丑牛 109‰→192‰、戌狗 123‰→140‰、子鼠 17→20 是摇动把配点挪走之后新露出来的尾巴；
       亥猪四读数与默认档一字不差（那一界摇不出更荒的一片） */
    const JITTER_LEDGER = {
        rat: [20, 18, 0, 62], ox: [39, 37, 192, 109], rabbit: [36, 34, 223, 69], snake: [32, 30, 95, 63],
        horse: [29, 27, 76, 65], sheep: [38, 34, 150, 81], monkey: [39, 35, 224, 72], chicken: [39, 34, 88, 79],
        dog: [32, 30, 140, 65], pig: [32, 28, 105, 103], tiger: [34, 32, 136, 50], dragon: [52, 44, 303, 175]
    };
    const all = [];
    const worstMax = {};
    const tuples = {};      /* 每界在这 15 颗盐下摇出的四元组集合：用来证明"摇动真在摇" */
    /* 这一段整块罩在 try 里：中途任何一句红（连"骰子只有一颗"这种覆盖度红）都必须先把种子按回 0 再抛——
       否则漏出去的摇动会把本文件后面每一条用例一起拖红，首因埋在连带红底下（刀 J5 量到的正是这个） */
    try {
        SALTS.forEach((s) => {
            M.setRunSalt(s);
            ZID.forEach((zid) => {
                tuples[zid] = tuples[zid] || new Set();
                tuples[zid].add(M.JITTER_KEYS.map((k) => M.jitterFor(zid, k)).join(","));
            });
        });
        /* 只有配点在摇、几何不动的那一界先测完才敢报数：摇动档的表与默认档必须出自同一套尺 */
        assert.ok(M.JITTER_KEYS.length > 0 && M.JITTER_SPAN > 0,
            "摇动的键表或跨度是空的：这一条量的就不是新开档那张图了，先去查 D-1 那一族还在不在");
        const flat = ZID.filter((z) => (tuples[z] || new Set()).size < 2)
            .map((z) => `${z} 只摇出 ${tuples[z].size} 种四元组`);
        assert.deepStrictEqual(flat, [],
            `这 15 颗骰子对某些界等于没摇（${flat.join("、")}）：jitterFor 被谁夹成常数了？摇动档就此退化成默认档`);
        ZID.forEach((zid) => {
            const cap = JITTER_LEDGER[zid];
            if (!cap) { all.push(`${zid} 摇动档表里没有这一界：新加一界得同时把它的实测荒度记进来`); return; }
            for (const s of SALTS) {
                M.setRunSalt(s);
                for (let c = 0; c < 8; c++) {
                    const g = tailRead(zid, c);
                    worstMax[zid] = Math.max(worstMax[zid] || 0, g.max);
                    if (g.max > cap[0]) all.push(`${zid}#${c} 盐 ${s} ① 最远一格 ${g.max} 步（摇动档 ${cap[0]}，尖刺在 ${g.maxCell}）`);
                    if (g.p99 > cap[1]) all.push(`${zid}#${c} 盐 ${s} ② p99 第 99 位是 ${g.p99} 步（摇动档 ${cap[1]}）`);
                    if (g.pm > cap[2]) all.push(`${zid}#${c} 盐 ${s} ③ 超过 20 步的格子占 ${g.pm}‰（${g.starve}/${g.cells}，摇动档 ${cap[2]}‰）`);
                    if (g.open < cap[3]) all.push(`${zid}#${c} 盐 ${s} ④ 最荒那一格 ${g.maxCell} 满灯只照得见 ${g.open} 格（摇动档 ${cap[3]}）`);
                    /* ④ 的绝对下限与默认档同一条：封死的口袋不靠棘轮也拦得住 */
                    if (g.open * 20 < g.reach) all.push(`${zid}#${c} 盐 ${s} ④ 满灯在最荒那一格只照见 ${g.open}/${g.reach} 可达格（不足 5%）：那是口袋，不是旷野`);
                }
            }
        });
    } finally {
        M.setRunSalt(0);   /* 摇动只归这一条用例：漏出去，同文件后面每一条都在量另一张图 */
    }
    /* 这一句量的是上一句有没有落回来：拆掉 finally 里那句复位，本文件后面每一条都在摇过的骰子上跑，
       红会红在别处（🌀 那几条比的是两次生成的字符串相等，摇没摇它们都看不出来） */
    assert.strictEqual(M.runSaltOf(), 0,
        "跑完摇动档，种子没有回到 0：后面每一条用例量的都是摇过的那张图");
    assert.deepStrictEqual(all, [],
        `有界在摇动档比记录的更荒（共 ${all.length} 条读数）：\n  ${all.join("\n  ")}\n` +
        `要么把那一界修回去，要么认下这个新荒度、把 JITTER_LEDGER 里那一行改成实测值（改数=公开记账，不许悄悄抬高）`);
    /* 摇动档同样锁一件事：非终章任何一界都不许比辰龙的地板更荒（与默认档最后那条同一个形状）。
       辰龙摇动后 52 步是它自己的地板，别的界一旦越过去，要么过线的片子没被拉近，要么有人把表抬过了终章 */
    const over = ZID.filter((z) => z !== "dragon" && worstMax[z] > worstMax.dragon)
        .map((z) => `${z} ${worstMax[z]} 步`);
    assert.deepStrictEqual(over, [],
        `摇动档里非终章冒出了比辰龙地板（${worstMax.dragon} 步）更荒的界：${over.join("、")}`);
});

test("实体间距与出生点缓冲：不会一进场就撞上敌人或踩到宝箱", () => {
    ZID.forEach((zid) => {
        const map = M.generate(zid);
        map.entities.forEach((e) => {
            const dist = Math.abs(e.x - map.spawn.x) + Math.abs(e.y - map.spawn.y);
            assert.ok(dist >= 3, `${zid} 实体 ${e.id} 距出生点过近`);
        });
        for (let i = 0; i < map.entities.length; i++) {
            for (let j = i + 1; j < map.entities.length; j++) {
                const a = map.entities[i], b = map.entities[j];
                assert.ok(Math.abs(a.x - b.x) + Math.abs(a.y - b.y) >= 2, `${zid} ${a.id}/${b.id} 重叠`);
            }
        }
    });
});

test("击杀档位只放大奖励系数，不会改写数值本身", () => {
    assert.strictEqual(M.rewardFactor(0), 1);
    assert.strictEqual(M.rewardFactor(1), 1.08);
    assert.ok(M.rewardFactor(20) > M.rewardFactor(10), "档位应随击杀递增");
    assert.strictEqual(M.rewardFactor(999), M.rewardFactor(20), "20 杀后应封档");
    [-5, "3", undefined, NaN].forEach((v) => {
        const f = M.rewardFactor(v);
        assert.ok(Number.isFinite(f) && f >= 1 && f <= M.rewardFactor(20), `脏 kills=${v} 应归入合法档位`);
    });
    const base = { healPercent: 0.35, junk: 7 };
    const scaled = M.scaleReward(base, 2);
    assert.strictEqual(scaled.healPercent, 0.6, "受cap的属性应被截断");
    assert.strictEqual(scaled.junk, 7, "无 cap 的键原样保留");
});

test("掉宝数值随击杀递增，但永远撞不破 REWARD_CAP", () => {
    const KEYS = ["healPercent", "manaPercent", "atkPercent", "defPercent", "critUpPercent", "dodgeUpPercent"];
    const CAP = { healPercent: 0.6, manaPercent: 0.9, atkPercent: 0.12, defPercent: 0.12, critUpPercent: 0.05, dodgeUpPercent: 0.05 };
    const realRandom = Math.random;
    [0, 0.5, 0.99].forEach((roll) => {
        Math.random = () => roll;
        ["chest", "shrine"].forEach((kind) => {
            let prev = null;
            for (let kills = 1; kills <= 40; kills++) {
                const r = M.dropReward(kills, kind);
                const keys = Object.keys(r);
                assert.ok(keys.length, `kills=${kills} ${kind} 掉出了空奖励`);
                keys.forEach((k) => {
                    assert.ok(KEYS.includes(k), `未知奖励键 ${k}`);
                    assert.ok(r[k] > 0 && r[k] <= CAP[k] + 1e-9, `${k}=${r[k]} 超出上限 ${CAP[k]}`);
                });
                const head = r[keys[0]];
                if (prev !== null) assert.ok(head >= prev - 1e-9, `同一档位回退：${prev} → ${head}`);
                prev = head;
            }
            /* 40 杀时应已顶到天花板，不再继续膨胀 */
            const top = M.dropReward(40, kind);
            const more = M.dropReward(200, kind);
            assert.deepStrictEqual(more, top, "封顶后同种掉落应完全一致");
        });
    });
    Math.random = realRandom;
});

test("地形宝箱/篝火各自持有奖励副本，改一只不会污染整章", () => {
    const map = M.generate("rat");
    const pickups = map.entities.filter((e) => e.kind === "chest" || e.kind === "shrine");
    assert.ok(pickups.length >= 4, "样本太少，测不出共享引用");
    pickups.forEach((e) => assert.ok(e.reward && Object.keys(e.reward).length, `${e.id} 缺少奖励`));
    const same = pickups.filter((e) => e.reward.healPercent !== undefined);
    assert.ok(same.length >= 2, "应存在同类奖励以供引用检查");
    assert.ok(new Set(same.map((e) => e.reward)).size === same.length, "多个实体共用了同一个奖励对象");
});

/* =========================================================
 * 地貌层：每章一座栖息地，障碍成团成带，收口后不留迷格
 * ========================================================= */
const HAB_FIELDS = ["name", "floor", "floorAlt", "path", "wall", "wallTop", "water", "decor", "tree", "rock", "cave", "density", "blockers", "shape"];

/* 需要绕路的格子占比：实际路程 > 直线距离 1.15 倍即算「被障碍逼着绕行」 */
function detourShare(grid, spawn) {
    const { w: W, h: H } = dimsFor(grid);
    const dist = new Map([[spawn.y * W + spawn.x, 0]]);
    const queue = [[spawn.x, spawn.y]];
    let total = 0, detoured = 0;
    while (queue.length) {
        const [x, y] = queue.shift();
        const d = dist.get(y * W + x);
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
            const i = ny * W + nx;
            if (dist.has(i) || !M.WALKABLE[grid[i]]) return;
            dist.set(i, d + 1);
            const straight = Math.abs(nx - spawn.x) + Math.abs(ny - spawn.y);
            if (straight > 4) { total++; if (d + 1 > straight * 1.15) detoured++; }
            queue.push([nx, ny]);
        });
    }
    return total ? detoured / total : 0;
}

/* 障碍占「障碍 + 可走」的比例；墙体类地貌对格子普查不可见，故用生成器自报的 stat */
function blockerDensity(map) {
    const walk = map.grid.filter((t) => M.WALKABLE[t]).length;
    return map.stat.blockers / (map.stat.blockers + walk);
}

function meanOver(zid, cycles, fn) {
    let sum = 0;
    for (let c = 0; c < cycles; c++) sum += fn(M.generate(zid, c), c);
    return sum / cycles;
}

test("12 章各有独立栖息地：字段齐全、名字与色板互不重复、障碍类型合法", () => {
    const names = new Set(), palettes = new Set();
    ZID.forEach((zid) => {
        const hab = M.HABITATS[zid];
        assert.ok(hab, `${zid} 没有栖息地定义`);
        HAB_FIELDS.forEach((k) => assert.ok(hab[k] !== undefined, `${zid} 缺地貌字段 ${k}`));
        const n0 = names.size; names.add(hab.name);
        assert.strictEqual(names.size, n0 + 1, `栖息地重名：${hab.name}`);
        const p0 = palettes.size;
        palettes.add([hab.name, hab.floor, hab.floorAlt, hab.path, hab.wall, hab.tree, hab.rock].join("|"));
        assert.strictEqual(palettes.size, p0 + 1, `${zid} 的色板与别的章完全相同`);
        const keys = Object.keys(hab.blockers);
        assert.ok(keys.length >= 2, `${zid} 只有一种障碍，谈不上地貌差异`);
        keys.forEach((k) => {
            assert.ok(M.T[k.toUpperCase()] !== undefined, `${zid} 未知障碍类型 ${k}`);
            assert.ok(hab.blockers[k] > 0 && hab.blockers[k] <= 1, `${zid} 障碍权重 ${k}=${hab.blockers[k]} 不在 (0,1]`);
        });
        /* floorRate 低于 0.6 会让细胞自动机碎裂，keepLargestRegion 一口吃掉大半张图 */
        assert.ok(hab.cave.floorRate >= 0.6 && hab.cave.floorRate <= 0.72, `${zid} floorRate=${hab.cave.floorRate} 越出可用区间`);
    });
});

test("地貌密度按栖息地分档：草原最疏、密林最密，且没有一章糊满或铺空", () => {
    ZID.forEach((zid) => {
        for (let c = 0; c < 8; c++) {
            const map = M.generate(zid, c);
            assert.ok(map.stat.blockers > 0, `${zid} #${c} 一格障碍都没铺，又变回空旷原野`);
            const d = blockerDensity(map);
            assert.ok(d >= 0.06 && d <= 0.34, `${zid} #${c} 障碍密度 ${(d * 100).toFixed(1)}% 越出设计区间`);
        }
    });
    const density = (zid) => meanOver(zid, 8, blockerDensity);
    const grass = density("horse"), grove = density("rabbit"), jungle = density("monkey");
    assert.ok(grass < grove && grove < jungle, `疏密次序应 草原(${(grass * 100).toFixed(1)}%) < 桂甸(${(grove * 100).toFixed(1)}%) < 密林(${(jungle * 100).toFixed(1)}%)`);
});

test("铺完地貌再收口：可行走格全部连通，没有走不到的迷格或被埋的实体", () => {
    ZID.forEach((zid) => {
        for (let c = 0; c < 8; c++) {
            const map = M.generate(zid, c);
            const walkable = map.grid.filter((t) => M.WALKABLE[t]).length;
            const reach = reachable(map.grid, map.spawn);
            assert.strictEqual(reach.size, walkable, `${zid} #${c} 有 ${walkable - reach.size} 个走不到的可行走格`);
            const buried = map.entities.filter((e) => e.kind !== "carve" && !reach.has(e.y * map.width + e.x));
            assert.deepStrictEqual(buried.map((e) => e.id), [], `${zid} #${c} 有实体被地貌埋住`);
            assertCarveApproachable(map, reach, `${zid} #${c}`);
        }
    });
});

test("障碍成团成带而非散点噪声：确实存在需要绕路的角落", () => {
    const share = (zid) => meanOver(zid, 8, (map) => detourShare(map.grid, map.spawn));
    ZID.forEach((zid) => {
        assert.ok(share(zid) >= 0.015, `${zid} 几乎没有格子需要绕行，地貌等于没有`);
    });
    /* 洞穴/地宫/密林/山岗/天堑靠长障碍逼你绕，开阔草原只铺稀树。
       🌀 参照必须按"没有迷宫的草原"来量：2026-10 起十界各有一座迷宫，草原界也算一界——
       拿有迷宫的草原(8.1%)当"开阔"的尺，巳蛇(14.9%)这条就永远够不着 2 倍，
       而这条判据要拦的从来不是"草原变挤了"，是"障碍散成噪声、谁也绕不着"。
       摘开关只走数据表：那一版几何与迷宫开张前一字不差（见 🌀 开关只走数据那一条）。 */
    const saved = Object.keys(M.CHAPTER_MAZES).map((k) => [k, M.CHAPTER_MAZES[k]]);
    let grassOpen;
    saved.forEach(([k]) => { delete M.CHAPTER_MAZES[k]; });
    try { grassOpen = share("horse"); } finally { saved.forEach(([k, v]) => { M.CHAPTER_MAZES[k] = v; }); }
    assert.ok(grassOpen < 0.03, `摘掉迷宫的草原绕行度 ${grassOpen.toFixed(3)}：这一界本身就是障碍带了，参照不成立`);
    ["snake", "monkey", "tiger", "dragon"].forEach((zid) => {
        assert.ok(share(zid) > grassOpen * 2,
            `${zid} 的绕行度(${(share(zid) * 100).toFixed(1)}%)没有明显高于开阔草原(${(grassOpen * 100).toFixed(1)}%)`);
    });
});

test("地貌进存档面：同一章同一轮次连 stat 一起完全确定", () => {
    const a = M.generate("dragon"), b = M.generate("dragon");
    assert.deepStrictEqual(a.stat, b.stat, "自报的地貌统计应随种子复现");
    assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
    assert.notDeepStrictEqual(M.generate("dragon", 1).grid, a.grid, "cycle 应换一片地形");
});

/* ---------- 🧺 本界风物：12 章各一枚、五种机制，数字全部写在那张表里 ---------- */
/* 手数从四加到五（驱瘴）：致命毒沼现在会横在通往王座的脊线上，那一界必须有一只当场见效的解药，
   而 🍶 雄黄酒的文案早就写着「专解这一界的毒」——文案兑现不了比少一只手更糟 */
test("🧺 风物表覆盖十二辰：机制只在五种之内，且每一章的那一手都写死对得上本章的短板", () => {
    const EFFECTS = ["light", "swift", "burn", "ward", "heal"];
    /* 逐章期望：不是「每手摊够两章」，而是「这一界的短板由这一只手来答」——
       看不清→light，走不动（泥泞／赶路）→swift，成片毒可烧→burn，会要命的毒沼→ward，缺续航→heal */
    const EXPECT = {
        rat: "light", ox: "swift", rabbit: "burn", snake: "ward",
        horse: "swift", sheep: "heal", monkey: "burn", chicken: "swift",
        dog: "light", pig: "swift", tiger: "burn", dragon: "light"
    };
    const rows = C.CHAPTER_ORDER.map((zid) => {
        const p = M.CHAPTER_PROPS[zid];
        assert.ok(p, `${zid} 没有本界风物：走到这一界就只剩一枚跑鞋`);
        assert.ok(EFFECTS.includes(p.effect), `${zid} 的风物效果「${p.effect}」不在五种机制之内`);
        assert.strictEqual(p.effect, EXPECT[zid], `${zid} 的那一手换人了：短板与手要对得上（期望 ${EXPECT[zid]}）`);
        assert.ok(typeof p.name === "string" && p.name.length >= 2, `${zid} 的风物没有名字`);
        assert.ok(typeof p.hint === "string" && p.hint.length > 0, `${zid} 的风物没写辨识要点`);
        assert.ok(typeof p.emoji === "string" && p.emoji.length > 0, `${zid} 的风物没有脸`);
        return p;
    });
    const used = EFFECTS.filter((e) => rows.some((p) => p.effect === e));
    assert.strictEqual(used.length, EFFECTS.length, `五只手里有没上场的：${used.join("/")}`);
});

test("🧺 风物的脸不与物产撞车：二十四个 emoji 互不重复", () => {
    const faces = C.CHAPTER_ORDER.map((zid) => M.propOf(zid).emoji)
        .concat(C.CHAPTER_ORDER.map((zid) => M.produceOf(zid).emoji));
    assert.strictEqual(new Set(faces).size, faces.length, "风物与物产（或彼此）共用了一张脸，玩家分不清采的还是拾的");
});

test("🧺 风物的数额写死在表里且不超过补给的天花板", () => {
    C.CHAPTER_ORDER.forEach((zid) => {
        const p = M.propOf(zid);
        if (p.effect === "swift") {
            assert.ok(p.ms >= 20000 && p.ms <= 60000, `${zid} 轻身 ${p.ms}ms 越出 20–60 秒的可用区间`);
            assert.ok(p.mult > 1 && p.mult <= 2, `${zid} 轻身倍率 ${p.mult} 要么等于没给，要么把图走穿`);
        } else if (p.effect === "ward") {
            assert.ok(p.ms >= 20000 && p.ms <= 60000, `${zid} 驱瘴 ${p.ms}ms 越出 20–60 秒的可用区间`);
            /* 这一枚存在的理由就是「比常规驱瘴管得久」：不超过药草/篝火那 15 秒就等于白捡 */
            assert.ok(p.ms > 15000, `${zid} 的驱瘴风物只有 ${p.ms}ms，比药草与篝火那 15 秒还不长`);
        } else if (p.effect === "light") {
            assert.ok(Number.isInteger(p.radius) && p.radius >= 5 && p.radius <= 10, `${zid} 开眼半径 ${p.radius} 越界（照妖灯封顶十盏）`);
        } else if (p.effect === "heal") {
            assert.ok(p.healPercent > 0 && p.healPercent <= M.REWARD_CAP.healPercent, `${zid} 回补气血 ${p.healPercent} 越出宝箱天花板`);
            assert.ok(p.manaPercent > 0 && p.manaPercent <= M.REWARD_CAP.manaPercent, `${zid} 回补灵力 ${p.manaPercent} 越出宝箱天花板`);
        }
    });
});

test("🧺 风物缺号走兜底而不是空按钮：旧档与将来的新界都要有一只手", () => {
    const fb = M.propOf("unicorn");
    assert.ok(fb && fb.effect === "heal", "缺号的风物应兜底成最通用的一手回补");
    assert.ok(fb.emoji && fb.name, "兜底的那一枚也得有脸有名");
});

test("🧺 场上的风物固定 id 且跟着表走：换 emoji 不用动存档，八片区域各一枚", () => {
    C.CHAPTER_ORDER.forEach((zid) => {
        for (let cycle = 0; cycle < 8; cycle++) {
            const map = M.generate(zid, cycle);
            const props = map.entities.filter((e) => e.item === "prop");
            assert.strictEqual(props.length, 1, `${zid} #${cycle} 场上有 ${props.length} 枚风物（每章一枚的口径破了）`);
            /* 固定 id 是这条链不新增任何存档字段的前提：「取走了」直接记进既有的 opened */
            assert.strictEqual(props[0].id, "prop", `${zid} #${cycle} 的风物 id 不是固定的 "prop"`);
            assert.strictEqual(props[0].glyph, M.propOf(zid).emoji, `${zid} #${cycle} 场上的脸与风物表不一致`);
        }
    });
});

/* ---------- 🏮 视野半径档位表（第六张进这个家族：半径＝盏数＋本档加成） ---------- */

test("🏮 视野半径加成表：五档全登记、只增不减、教学界与常规界恰为 0，且表名只许在定义处裸用", () => {
    const R = M.LAMP_RADIUS;
    ["SMALL", "DEFAULT", "WIDE", "GATE", "COLOSS"].forEach((k) => {
        assert.ok(Number.isInteger(R[k]) && R[k] >= 0, `${k} 档没登记或成了负加成：负数会把大图那一界的半径缩到旧口径以下`);
    });
    assert.strictEqual(R.SMALL, 0, "教学界多照了一格：子鼠本来就只有一屏");
    assert.strictEqual(R.DEFAULT, 0, "常规界多照了：那六界的圆盘必须与改动前逐格相同");
    assert.ok(R.WIDE >= 1, "宽界没加成：这一族存在的唯一理由");
    assert.ok(R.COLOSS > R.WIDE, "终章的加成不比宽界大：5130 格那一界才是最该抬的");
    ZID.forEach((zid) => {
        const tier = M.CHAPTER_SIZE[zid] || "DEFAULT";
        assert.strictEqual(M.lampRadiusBonus(zid), R[tier], `${zid} 读的档位与 CHAPTER_SIZE 对不上：取数口没走表`);
        for (let held = 0; held <= 12; held++) {
            const r = M.visionRadius(zid, held);
            assert.ok(r >= Math.min(held, M.LAMP_CAP), `${zid} 持 ${held} 盏的半径 ${r} 比旧口径还小：这一族只加不减`);
            assert.ok(r <= M.lampRadiusCap(zid), `${zid} 持 ${held} 盏的半径 ${r} 越过了本档天花板：坏档会把整张图点穿`);
        }
        assert.strictEqual(M.visionRadius(zid, 0), 0, `${zid} 一盏没有却不该是圆形光域（无灯＝脚下十字）`);
        assert.strictEqual(M.visionRadius(zid, 999), M.lampRadiusCap(zid), `${zid} 几十个盏数不该堆到全图裸奔`);
    });
    assert.strictEqual(M.lampRadiusBonus("unicorn"), 0, "缺号章名的加成兜不回常规界那一档");
    const src = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const naked = src.split("\n").filter((l) => l.includes("LAMP_RADIUS[") &&
        !/const lampRadiusBonus = /.test(l));
    assert.strictEqual(naked.length, 0, `还有裸读表名的地方：${naked.join(" | ")}（加成是表，裸用会绕过 CHAPTER_SIZE 的兜底）`);
    /* 半径只有一个读点：这张表被引用的那几行之外，不该有第二处把盏数当半径算 */
    const users = fs.readdirSync(path.join(__dirname, "../js/map")).filter((f) => /\.js$/.test(f) && f !== "mapdata.js");
    users.forEach((f) => {
        const s = fs.readFileSync(path.join(__dirname, "../js/map", f), "utf8");
        assert.ok(!/LAMP_RADIUS\s*\[/.test(s), `${f} 里裸读了半径表——半径只能由 mapdata 的三个 reader 给`);
    });
});

test("🏮 满灯能看开多少地：每一界不低于全图的一成五，且没有一界亮过教学界", () => {
    /* 这把尺量体验不量表：加成表配得再对，若地上满灯仍只看得见不到一成半的地面，玩家读到的还是「太空旷」。
       与 map 的「📏 空旷尺」「🎯 怪口尺」、terrain 的「🌿 药草空旷尺」同族第四条——这一条量看得见。
       圆盘度量与 gamemap.visionMask 同一个（(r+0.5)² 容差），换了那边这里会红 */
    const disc = (r) => {
        if (r <= 0) return 5;
        const rr = (r + 0.5) * (r + 0.5);
        let n = 0;
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= rr) n++;
        return n;
    };
    const share = (zid) => {
        const s = M.sizeOf(zid);
        const held = M.budgetFor(zid).lamp;
        return disc(M.visionRadius(zid, held)) / (s.w * s.h);
    };
    const FLOOR = 0.15;
    ZID.forEach((zid) => {
        assert.ok(share(zid) >= FLOOR,
            `${zid} 满灯只看得开 ${(100 * share(zid)).toFixed(1)}% 的地面（线 ${FLOOR * 100}%）：这一界仍是"看不见"而不是"没有东西"`);
    });
    /* 教学界仍是全场看得最开的一界：大图界抬完加成不许反过来比子鼠还亮 */
    const open = share("rat");
    ZID.forEach((zid) => {
        assert.ok(share(zid) <= open + 1e-9, `${zid} 满灯看得比子鼠还开（${(100 * share(zid)).toFixed(1)}% > ${(100 * open).toFixed(1)}%）：迷雾这一层被抬过了头`);
    });
    /* 只增不减的实测面：十二界满灯半径都不得比"半径＝裸盏数"那一版更小 */
    ZID.forEach((zid) => {
        const held = M.budgetFor(zid).lamp;
        assert.ok(M.visionRadius(zid, held) >= Math.min(held, M.LAMP_CAP), `${zid} 满灯半径缩回了旧口径`);
    });
});

/* =========================================================
 * 🌊 河（方案-道具门禁.md 的 B 档）：唯一一道「不拿道具过不去」的门
 * ========================================================= */
/* 到王座的步数：门开与门关各量一次，两者的差就是这条船值多少步 */
function stepsTo(grid, from, to) {
    const { w: W, h: H } = dimsFor(grid);
    const dist = new Map([[from.y * W + from.x, 0]]);
    const q = [[from.x, from.y]];
    while (q.length) {
        const [x, y] = q.shift();
        const d = dist.get(y * W + x);
        if (x === to.x && y === to.y) return d;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
            const i = ny * W + nx;
            if (dist.has(i) || !M.WALKABLE[grid[i]]) return;
            dist.set(i, d + 1);
            q.push([nx, ny]);
        });
    }
    return -1;
}
const BARRIER_ZID = Object.keys(M.CHAPTER_BARRIERS);
const bandTileOf = (zid) => M.BAND_TILE[M.barrierOf(zid).tile];

test("🚧 开关只走数据：CHAPTER_BARRIERS 清空后，全十二章的输出与有开关时一字不差", () => {
    /* 「表里没有这一章＝一切照旧」是这一族唯一的零回归保证。它写在代码里读起来像注释，
       这里把它跑成事实：摘掉开关＝走回没有障带的旧路径，任何一字之差都说明有第二处入口在按章名分叉 */
    const before = ZID.map((zid) => JSON.stringify(M.generate(zid)));
    const saved = Object.keys(M.CHAPTER_BARRIERS).map((k) => [k, M.CHAPTER_BARRIERS[k]]);
    saved.forEach((k) => { delete M.CHAPTER_BARRIERS[k]; });
    let after;
    try {
        after = ZID.map((zid) => JSON.stringify(M.generate(zid)));
    } finally {
        saved.forEach(([k, v]) => { M.CHAPTER_BARRIERS[k] = v; });
    }
    assert.deepStrictEqual(after, before, "摘掉障带的开关后地图变了：说明除了 barrierOf 还有别处在决定谁家有带");
});

test("🚧 开关命中的章：五章三档材质、五张脸，且避开了新手界／脊线章／草原参照章／终章", () => {
    assert.deepStrictEqual(BARRIER_ZID.slice().sort(), ["chicken", "monkey", "ox", "pig", "sheep"],
        "这一族的覆盖面变了：多一章就多十章里的意外，少一章则方案 B 没有落地");
    ["rat", "snake", "tiger", "dragon", "horse"].forEach((zid) => {
        assert.ok(!M.barrierOf(zid), `${zid} 不该有障带：新手第一界、能要命的脊线章、绕行度的参照章与最暗的终章都在这条排除名单上`);
    });
    const faces = BARRIER_ZID.map((zid) => M.barrierOf(zid).emoji);
    assert.strictEqual(new Set(faces).size, faces.length, "几章共用一把钥匙的脸，玩家分不清哪一界要哪一件");
    BARRIER_ZID.forEach((zid) => {
        const f = M.barrierOf(zid);
        assert.ok(f.name && f.hint, `${zid} 的钥匙缺名字或辨识要点：拾取文案会念成半句话`);
        /* 外皮必须是有文案、且翻得出真格材质的材质。写错一个字的 tile 会静默退回水带的字句：
           山没有水，文案却说「涉水」——那是假承诺，比缺文案更坏 */
        assert.ok(M.BARRIER_PROSE[f.tile], `${zid} 的障带材质 ${f.tile} 没有文案：barrierOf 会退回水带的字句骗人`);
        assert.ok(f.tile in M.BAND_TILE, `${zid} 的障带材质 ${f.tile} 没登记格类型：生成器不知道往图上铺什么`);
        assert.strictEqual(M.WALKABLE[M.BAND_TILE[f.tile]], false,
            `${zid} 的障带格 ${f.tile} 竟然是可走的：这一族靠的是「过不去」，WALKABLE 那张表不许动`);
    });
    /* 十二辰其余章一律没有门：门禁只这几处，其余界面还是「地形只收费、不封路」 */
    ZID.filter((zid) => !M.barrierOf(zid)).forEach((zid) => {
        assert.strictEqual(M.barrierOf(zid), null, `${zid} 的 barrierOf 没返回 null：开关漏了`);
        const map = M.generate(zid);
        assert.strictEqual(map.river, null, `${zid} 没有开关却凿出了带`);
        assert.strictEqual(map.stat.river, 0, `${zid} 自报了带格数却没有带`);
        assert.ok(!map.entities.some((e) => e.kind === "gate" || e.item === "ferry"), `${zid} 摆出了闸口或钥匙：门禁漏到了别的章`);
    });
});

test("🚧 门禁几何：每章十二片都有带，闸口是真闸口，缺口永远走得通，钥匙就在这一侧", () => {
    BARRIER_ZID.forEach((zid) => {
        const TILE = bandTileOf(zid);
        for (let cycle = 0; cycle < 12; cycle++) {
            const tag = `${zid} NG+${cycle}`;
            const map = M.generate(zid, cycle);
            const river = map.river;
            assert.ok(river, `${tag} 八次重试都没凿成带：这一族的覆盖面在退，先量一次再改口径`);
            const king = map.entities.find((e) => e.id === "king");
            const goal = { x: king.x, y: king.y };
            /* 存档面永远是闭合态：门开着＝这张图自己就过了校验，测试将无法证明「过不去」 */
            river.gate.forEach((i) => assert.strictEqual(map.grid[i], TILE, `${tag} 地图本体就开着门：闭合态这个前提丢了`));
            const reach = reachable(map.grid, map.spawn);
            assert.ok(reach.has(M.idx(goal.x, goal.y)), `${tag} 闸口闭合时走不到王座：绕路这条道被自己封死了（死局）`);
            /* 真门：把缺口也填上，王座必须到不了——否则这道门只是装饰，玩家不需要那把钥匙 */
            const filled = map.grid.slice();
            river.ford.forEach((i) => { filled[i] = TILE; });
            assert.strictEqual(stepsTo(filled, map.spawn, goal), -1, `${tag} 填掉缺口仍能到王座：这道门是假的`);
            /* 钥匙值多少步：开门省下的路程必须是实打实的，否则拾它一手没有理由 */
            const open = map.grid.slice();
            river.gate.forEach((i) => { open[i] = M.T.PATH; });
            const byFord = stepsTo(map.grid, map.spawn, goal);
            const byGate = stepsTo(open, map.spawn, goal);
            assert.ok(byGate > 0 && byFord > byGate, `${tag} 架开闸口没有省时（门 ${byGate} 步／缺口 ${byFord} 步）：这把钥匙成了白捡`);
            assert.ok(byFord - byGate >= 8, `${tag} 绕行只比架门多 ${byFord - byGate} 步：缺口贴着脸开，这道门等于没收`);
            /* 钥匙与闸口：一个在西岸（玩家这一侧），一个压在脊线上 */
            const boat = map.entities.filter((e) => e.item === "ferry");
            assert.strictEqual(boat.length, 1, `${tag} 场上有 ${boat.length} 把钥匙：每片区域一把的口径破了`);
            assert.strictEqual(boat[0].id, "ferry" + (cycle ? "#" + cycle : ""), `${tag} 钥匙 id 没带轮次：换一片区域后读档会把新钥匙当成已拾取`);
            assert.strictEqual(boat[0].glyph, M.barrierOf(zid).emoji, `${tag} 场上的钥匙与障带表不是一张脸`);
            assert.ok(reach.has(M.idx(boat[0].x, boat[0].y)), `${tag} 钥匙不可达：这道门永远开不了，绕行成了唯一去路`);
            assert.ok(boat[0].x < river.x, `${tag} 钥匙被摆到了对岸：拿不到它的人连绕行的意义都说不清`);
            const gate = map.entities.filter((e) => e.kind === "gate");
            assert.strictEqual(gate.length, 1, `${tag} 闸口数量不对`);
            assert.strictEqual(gate[0].id, "gate", `${tag} 闸口 id 不固定：开没开靠的是 st.gateOpen，不是它的名册`);
            assert.strictEqual(gate[0].x, river.dock.x, `${tag} 闸口不在脊线上`);
            assert.ok(Math.abs(river.fordY - river.gateY) >= 6, `${tag} 缺口离闸口只有 ${Math.abs(river.fordY - river.gateY)} 行：贴着门开后门，带就白凿了`);
        }
    });
});

test("🚧 障带的自报进得了存档面：同章同轮次连带格数一起完全确定", () => {
    const a = M.generate("ox"), b = M.generate("ox");
    assert.strictEqual(JSON.stringify(a), JSON.stringify(b), "有障带的章也必须只认种子：开门状态不住在图里");
    assert.ok(a.stat.river > 0 && a.river.waterCells === a.stat.river, "带格数自报与本体不一致");
    assert.notDeepStrictEqual(M.generate("ox", 1).river.gate, a.river.gate, "换一片区域，闸口也该换个位置");
});

/* ---------- 🌀 迷宫区：一台机器、四种外皮，藏的是补给而不是新预算 ----------
   这一族的全部玩法账是「迷雾里多一片要绕的地方，里面有东西」。
   所以用例只钉三件事：① 开关外一章都不许被碰过（连随机流都不许多消耗一格）；
   ② 凿出来的迷宫走得到、退得出（不许有软锁）；③ 补给只是换了地方，数量与编号一枚都不许变。 */
const MAZE_ZID = Object.keys(M.CHAPTER_MAZES);
const isPrize = (e) => e.kind === "chest" || e.kind === "shrine" || e.kind === "door" ||
    e.item === "lamp" || e.item === "shoe" || e.item === "prop";
/* 只摘数据表：迷宫章回到"没有迷宫"的那一版几何，与 🚧 一族同一个口径 */
function withoutMaze(fn) {
    const saved = MAZE_ZID.map((k) => [k, M.CHAPTER_MAZES[k]]);
    saved.forEach(([k]) => { delete M.CHAPTER_MAZES[k]; });
    try { return fn(); } finally { saved.forEach(([k, v]) => { M.CHAPTER_MAZES[k] = v; }); }
}

test("🌀 开关只走数据：表外的章一字不差，表内的章摘掉开关只少一座迷宫、不少一件补给", () => {
    const on = {};
    const off = withoutMaze(() => {
        const plain = {};
        ZID.forEach((zid) => { plain[zid] = M.generate(zid); });
        return plain;
    });
    ZID.forEach((zid) => { on[zid] = M.generate(zid); });
    /* 表外章：连一格随机数都不许多摇——几何与这一族开张之前逐字相同 */
    ZID.filter((zid) => !M.CHAPTER_MAZES[zid]).forEach((zid) => {
        assert.strictEqual(JSON.stringify(on[zid]), JSON.stringify(off[zid]),
            `${zid} 不在名册里却变了：除了 mazeOf 还有第二处在决定谁家凿迷宫`);
    });
    /* 表内章：摘掉开关＝没有迷宫，但实体名册（含编号次序）必须一格不少——
       存档记的是 id，编号跟着实体数走；迷宫只许挪位置，不许改预算 */
    MAZE_ZID.forEach((zid) => {
        assert.strictEqual(off[zid].maze, null, `${zid} 摘了开关还凿出迷宫`);
        assert.strictEqual(off[zid].stat.maze, 0, `${zid} 没有迷宫却自报了走廊数`);
        assert.strictEqual(off[zid].stat.mazeWalls, 0, `${zid} 没有迷宫却自报了墙格数`);
        const ids = (map) => map.entities.map((e) => e.id).join(",");
        /* 🤝 环位号只说「箱笼第 i 面站着谁」：环上哪些面摆得下人跟着格子实况走，
           凿不凿迷宫会换一圈的空面——名册里剔掉 pack/pk 再对，其余编号次序仍须逐字相同。
           它们不可能指错账：id 不按 entities.length 编，cleared 里那条 pk0_2 永远只可能是箱笼 0 东面那位 */
        const packId = /^(pack\d+|pk\d+_\d+)$/;
        /* ✂️ 砍砸点与环位号走同一笔账：落点是拿格子几何现量的（BFS 量绕行步数），
           凿不凿迷宫换的是障碍布局——两版挑中的树/石不要求是同一批。
           老档最坏的后果只是「那棵树又站回来了」：carve id 自带坐标，
           读档按 id 找不着就照旧立着，指错账与死路都不可能发生。
           ⛏️ 锤凿的存在性跟着「这一界有没有可砸的」走，与迷宫开关同涨落，一并剔掉——
           它的配对账另有专条（有砍点才有锤凿，一枚不多）*/
        const carveId = /^(carve(#\d+)?_\d+_\d+|chisel(#\d+)?)$/;
        const idsNoPack = (map) => map.entities.map((e) => e.id).filter((x) => !packId.test(x) && !carveId.test(x)).join(",");
        assert.strictEqual(idsNoPack(on[zid]), idsNoPack(off[zid]),
            `${zid} 有迷宫和没迷宫的实体名册对不上：老档记的「已开/已清」会指到别的东西上`);
        assert.deepStrictEqual(on[zid].entities.map((e) => e.id).filter((x) => packId.test(x)).filter((x) => /^pack\d+$/.test(x)),
            off[zid].entities.map((e) => e.id).filter((x) => packId.test(x)).filter((x) => /^pack\d+$/.test(x)),
            `${zid} 的箱笼名册跟着迷宫开关漂：箱笼 id 是位置无关的，群数就该两边一致`);
        assert.notStrictEqual(JSON.stringify(on[zid].grid), JSON.stringify(off[zid].grid),
            `${zid} 的迷宫没有改地形：这座迷宫等于没有凿`);
    });
});

test("🌀 名册与外皮：十一界四种材质，围墙一律走不过去，只有新手界不在名单上", () => {
    assert.deepStrictEqual(MAZE_ZID.slice().sort(),
        ["chicken", "dog", "dragon", "horse", "monkey", "ox", "pig", "rabbit", "sheep", "snake", "tiger"],
        "覆盖面变了：多一章就多一处的意外，少一章则这一族没铺开");
    assert.strictEqual(M.mazeOf("rat"), null, "子鼠是新手第一界，那条走廊不该绕");
    /* 辰龙在 2026-10-02 之前也在排除名单上（那句「暗域里加迷宫＝新手墙放大十倍」），作者当晚改了口径：
       终章要一座明显大过其余各章的龙迷宫。这一条因此只剩子鼠。 */
    const rectArea = (zid) => { const c = M.mazeOf(zid).cells; return (2 * c[0] + 1) * (2 * c[1] + 1); };
    const biggestOther = Math.max(...MAZE_ZID.filter((z) => z !== "dragon").map(rectArea));
    assert.ok(rectArea("dragon") >= 2 * biggestOther,
        `龙迷宫只有别章最大那座的 ${(rectArea("dragon") / biggestOther).toFixed(2)} 倍：那句「放大到两倍」没兑现`);
    MAZE_ZID.forEach((zid) => {
        const spec = M.mazeOf(zid);
        assert.ok(spec.wall in M.MAZE_TILE, `${zid} 的外皮 ${spec.wall} 没登记格类型：生成器不知道往图上铺什么`);
        assert.strictEqual(M.WALKABLE[M.MAZE_TILE[spec.wall]], false,
            `${zid} 的迷宫围墙竟然是可走的：这一族靠的是「绕」，WALKABLE 那张表不许动`);
        /* 外皮要挑本章栖息地里本来就长的那一种：水田界凿水巷、山岗界凿岩栈，
           凭空在草原上立一排树篱，玩家读到的是贴图错乱 */
        if (spec.wall !== "wall") {
            assert.ok((M.HABITATS[zid].blockers || {})[spec.wall] > 0,
                `${zid} 的栖息地里不长 ${spec.wall}，迷宫却用它围：这一界的墙是外来的`);
        }
        assert.ok(spec.cells[0] >= 4 && spec.cells[1] >= 3, `${zid} 的格点阵太小，凿不出一座像样的迷宫`);
        assert.ok(spec.braid > 0 && spec.braid < 0.5, `${zid} 的编织档 ${spec.braid} 要么满图死路要么一张敞网`);
        assert.ok(spec.entries >= 2, `${zid} 只开一扇门：走进去就只能原路退出来`);
    });
});

/* 玩家可见那两处数字（《游戏说明》里的区幅面与门数）是抄表来的，抄就有漂的一天。
   2026-10-11 放大龙迷宫这一手，旧句正停在 29×23／四扇上——所以那两句钉成现读，而不是改完就完。 */
test("🌀 玩家可见的区幅面与门数＝现读：表一改那两句必须跟着改", () => {
    const man = readManual("docs/地图与探索.md");
    const CN = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
    const area = (zid) => { const c = M.mazeOf(zid).cells; return (2 * c[0] + 1) * (2 * c[1] + 1); };
    const rect = (zid) => { const c = M.mazeOf(zid).cells; return `${2 * c[0] + 1}×${2 * c[1] + 1}`; };
    /* 前置断言：名册空、辰龙那行掉了、那一段整块被删——三种情况下面每条都会空转永绿 */
    assert.ok(MAZE_ZID.length >= 10 && !!M.mazeOf("dragon"), "名册或辰龙那一行不见了：这条尺量不到任何东西");
    assert.ok(/🌀 迷宫区/.test(man), "《游戏说明》里那一段迷宫条整块不见了");
    /* ① 区幅面 */
    assert.ok(man.includes(`区幅面 ${rect("dragon")}`),
        `《游戏说明》没写「区幅面 ${rect("dragon")}」：表里 cells 是 ${M.mazeOf("dragon").cells.join("×")}，那句还停在旧幅面`);
    /* ② 那句「N 倍多」是区间而不是等号：改了 cells 没改这句，落不进同一档就红 */
    const others = MAZE_ZID.filter((z) => z !== "dragon");
    const ratio = area("dragon") / Math.max(...others.map(area));
    const m = man.match(/是别章最大那座的([零一二三四五六七八九十两])倍多/);
    assert.ok(m, "《游戏说明》那句「是别章最大那座的 N 倍多」不见了");
    const claimed = m[1] === "两" ? 2 : CN.indexOf(m[1]);
    assert.ok(ratio >= claimed && ratio < claimed + 1,
        `文案写「${claimed} 倍多」而现算是 ${ratio.toFixed(2)} 倍：cells 一动这句就漂`);
    /* ③ 门数：其余各章那一个区间与终章那一扇，两个数都从表里现拼 */
    const eOthers = others.map((z) => M.mazeOf(z).entries);
    const want = `每座开 ${Math.min(...eOthers)}~${Math.max(...eOthers)} 扇门（终章那一座${CN[M.mazeOf("dragon").entries]}扇`;
    assert.ok(man.includes(want), `《游戏说明》那句门数对不上表（应含：${want}）`);
    /* ④「占这一界图幅近四分之一」说的是 20~30% 这一档：现算掉出这一档，那句话与表得一起改 */
    const sz = M.sizeOf("dragon");
    const pct = 100 * area("dragon") / (sz.w * sz.h);
    assert.ok(pct >= 20 && pct < 30,
        `那句「近四分之一」现算是 ${pct.toFixed(1)}%，已不在 20~30% 这一档：文案与表必须一起改`);
});

test("🌀 迷宫几何：区在界内、门开在走得通那一侧、走廊一格都不许是走不到的迷格", () => {
    MAZE_ZID.forEach((zid) => {
        let made = 0;
        for (let cycle = 0; cycle < 8; cycle++) {
            const map = M.generate(zid, cycle);
            const tag = `${zid}#${cycle}`;
            if (!map.maze) continue;
            made++;
            const mz = map.maze, reach = reachable(map.grid, map.spawn);
            const king = map.entities.find((e) => e.id === "king");
            assert.ok(king, `${tag} 没有王座`);
            assert.ok(mz.x0 >= 1 && mz.y0 >= 1 && mz.x0 + mz.w <= map.width - 1 && mz.y0 + mz.h <= map.height - 1,
                `${tag} 迷宫区 (${mz.x0},${mz.y0})+${mz.w}×${mz.h} 越出本界幅面 ${map.width}×${map.height}`);
            /* 验收那一关就盯着这两条（走廊数与连通率），这里在成品图上再量一遍：
               收口（sealStranded）跑在迷宫之后，它填掉的是死口袋，不会留下走不到的迷格 */
            assert.ok(mz.corridors >= 24, `${tag} 走廊只有 ${mz.corridors} 格：这不是迷宫，是一间屋子`);
            let inRectWalk = 0, inRectReach = 0;
            for (let y = mz.y0; y < mz.y0 + mz.h; y++) {
                for (let x = mz.x0; x < mz.x0 + mz.w; x++) {
                    if (!M.WALKABLE[map.grid[M.idx(x, y)]]) continue;
                    inRectWalk++;
                    if (reach.has(M.idx(x, y))) inRectReach++;
                }
            }
            assert.strictEqual(inRectReach, inRectWalk, `${tag} 区里有 ${inRectWalk - inRectReach} 格走不到的迷格：软锁的苗子`);
            assert.ok(mz.entrances.length >= 1 && mz.entrances.length <= M.mazeOf(zid).entries,
                `${tag} 开了 ${mz.entrances.length} 扇门，档位是 ${M.mazeOf(zid).entries}`);
            mz.entrances.forEach((d) => {
                const i = M.idx(d.x, d.y);
                assert.ok(M.WALKABLE[map.grid[i]], `${tag} 门格 (${d.x},${d.y}) 自己走不进去`);
                assert.ok(reach.has(i), `${tag} 门 (${d.x},${d.y}) 开在走不到的一侧：这座迷宫等于封死`);
                assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
                    const j = M.idx(d.x + dx, d.y + dy);
                    return d.x + dx >= mz.x0 && d.y + dy >= mz.y0 && d.x + dx < mz.x0 + mz.w && d.y + dy < mz.y0 + mz.h &&
                        M.WALKABLE[map.grid[j]];
                }), `${tag} 门 (${d.x},${d.y}) 不挨着区里的走廊：那是给墙开的门`);
            });
            /* 藏宝处：死兜＋最深的拐弯格，全部要在区里、全部要走得到 */
            assert.ok(mz.deadEnds.length >= 1, `${tag} 一个死兜都没有：迷宫被编织拆成了一张敞网，没地方藏东西`);
            assert.ok(mz.prizes.length >= 8, `${tag} 藏处只有 ${mz.prizes.length} 处：摆不下一章的宝箱＋篝火＋灯`);
            mz.prizes.forEach((c) => {
                assert.ok(c.x >= mz.x0 && c.y >= mz.y0 && c.x < mz.x0 + mz.w && c.y < mz.y0 + mz.h,
                    `${tag} 藏处 (${c.x},${c.y}) 不在区里`);
                assert.ok(reach.has(M.idx(c.x, c.y)), `${tag} 藏处 (${c.x},${c.y}) 走不到：里面的宝箱是画上去的`);
            });
            assert.strictEqual(map.stat.maze, mz.corridors, `${tag} 自报走廊数与本体不符`);
            assert.strictEqual(map.stat.mazeWalls, mz.wallCells, `${tag} 自报墙格数与本体不符`);
        }
        /* 验收不过就整块抹回（规矩④）：退化只退成「这一片没有迷宫」，绝不退成半座迷宫。
           8 片里至少 6 片要凿成，否则这一族对玩家等于不存在 */
        assert.ok(made >= 6, `${zid} 八片区域只有 ${made} 片凿成迷宫：位置候选或验收太挑了`);
    });
});

test("🌀 补给真的藏在兜里：每片迷宫至少两枚补给在区内，且总量与编号一枚不变", () => {
    MAZE_ZID.forEach((zid) => {
        const plain = withoutMaze(() => M.generate(zid, 0));
        const map = M.generate(zid, 0);
        if (!map.maze) return;
        const inMaze = (e) => e.x >= map.maze.x0 && e.y >= map.maze.y0 &&
            e.x < map.maze.x0 + map.maze.w && e.y < map.maze.y0 + map.maze.h;
        const prizes = map.entities.filter((e) => isPrize(e) && inMaze(e));
        assert.ok(prizes.length >= 2, `${zid}#0 区内只有 ${prizes.length} 枚补给：迷宫里没有东西可拿，绕它做什么`);
        assert.strictEqual(map.entities.filter(isPrize).length, plain.entities.filter(isPrize).length,
            `${zid} 的补给总数变了：迷宫是「藏在哪儿」的事，不是「有几件」的事`);
        /* 藏在深处的东西不该在脚边：区内补给的最近一距必须明显大于出生点到区边的距离 */
        prizes.forEach((e) => assert.ok(Math.abs(e.x - map.spawn.x) + Math.abs(e.y - map.spawn.y) >= 3,
            `${zid} 的 ${e.id} 摆在了出生点脚边：藏处候选漏了这一手`));
    });
});

/* 兜底领袖的深度尺：从出生点做一次 BFS，全部深度从同一张距离场里读（别一格跑一趟） */
function depthField(map) {
    const { w: W, h: H } = dimsFor(map.grid);
    const d = new Array(W * H).fill(-1);
    const q = [map.spawn.y * W + map.spawn.x];
    d[q[0]] = 0;
    for (let h = 0; h < q.length; h++) {
        const i = q[h], x = i % W, y = (i - x) / W;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
            if (!M.canWalk(map.grid, nx, ny)) return;
            const j = ny * W + nx;
            if (d[j] >= 0) return;
            d[j] = d[i] + 1; q.push(j);
        });
    }
    return d;
}

/* 把这一片迷宫的围墙原地拆成地板：同一张图、同一个出生点、同一批兜，只少那些墙。
   只拆 maze.wallTile 那一族格子（连区内与本族无关的地貌障碍都不动），
   于是量出来的差恰好是「墙」的价钱，不会借到别人的光。 */
function flattenMaze(map) {
    const mz = map.maze;
    const { w: W } = dimsFor(map.grid);
    const flat = map.grid.slice();
    for (let y = mz.y0; y < mz.y0 + mz.h; y++) {
        for (let x = mz.x0; x < mz.x0 + mz.w; x++) {
            const i = y * W + x;
            if (flat[i] === mz.wallTile) flat[i] = M.T.FLOOR;
        }
    }
    return flat;
}

const inMazeRect = (mz, c) => c.x >= mz.x0 && c.x < mz.x0 + mz.w && c.y >= mz.y0 && c.y < mz.y0 + mz.h;

/* 配对尺的读数（2026-10-05，图幅 1998/2204/5130 那一版）：每界八片全凿成或有候选兜，
   区内平均要跑 9~20 件东西；到这些东西的均程拆墙前后 1.25×（午马）～2.33×（辰龙），
   最差的那一片仍多绕 1.8 步（午马#4）。墙格每片 93~158 格、终章 350+。 */
test("🌀 迷宫确实逼人绕：同一张图拆掉围墙，兜里那些东西的路程条条缩短", () => {
    MAZE_ZID.forEach((zid) => {
        let sumA = 0, sumB = 0, landed = 0, worst = Infinity;
        for (let cycle = 0; cycle < 8; cycle++) {
            const map = M.generate(zid, cycle);
            if (!map.maze) continue;                                  /* 验收没过的那片：没有墙可拆，也不许拿它凑数 */
            const tag = `${zid}#${cycle}`;
            const { w: W } = dimsFor(map.grid);
            const flat = flattenMaze(map);
            const a = depthField(map), b = depthField({ grid: flat, spawn: map.spawn });
            /* 量的是玩家真会为之走一趟的那些格：区内的补给 + 押进最深兜里的那一位领袖 */
            const anchors = map.entities.filter((e) => inMazeRect(map.maze, e) && (isPrize(e) || e.pocket));
            assert.ok(anchors.length >= 3, `${tag} 区内只有 ${anchors.length} 件要绕进去拿的东西：量不出绕行的价码`);
            const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
            const extras = anchors.map((e) => {
                const i = e.y * W + e.x;
                /* 前提两条，红在这里说明控制组装错了，而不是迷宫没效果：
                   上一版就错过一次——把 theme.floor 那串颜色当格类型铺下去，控制组反而比原图更堵 */
                assert.ok(a[i] > 0 && b[i] > 0, `${tag} 的 ${e.id} 拆墙后反而走不到了：控制组建错`);
                assert.ok(a[i] >= b[i], `${tag} 的 ${e.id} 拆墙后路程长了（${b[i]}→${a[i]}）：拆的不是挡它的那堵墙`);
                return a[i] - b[i];
            });
            assert.ok(Math.max.apply(null, extras) > 0,
                `${tag} 这一片迷宫没把任何一趟路拉长：这座迷宫是贴图`);
            const mA = mean(anchors.map((e) => a[e.y * W + e.x])), mB = mean(anchors.map((e) => b[e.y * W + e.x]));
            sumA += mA; sumB += mB; landed++;
            worst = Math.min(worst, mA - mB);
            const walk = (g) => g.filter((t) => M.WALKABLE[t]).length;
            assert.ok(walk(map.grid) < walk(flat),
                `${tag} 的可走格一格没多（拆墙后 ${walk(flat)}）：迷宫的墙没落进图里`);
        }
        assert.ok(landed >= 6, `${zid} 八片里只有 ${landed} 片带迷宫可测：这一族对玩家等于不存在`);
        assert.ok(sumA >= 1.2 * sumB,
            `${zid} 兜里那些东西的均程只比拆墙多 ${(sumA / sumB).toFixed(2)} 倍（${(sumA / landed).toFixed(1)} vs ${(sumB / landed).toFixed(1)} 步）：围墙挡不住一趟路`);
        assert.ok(worst >= 1.5,
            `${zid} 最差那一片只多绕 ${worst.toFixed(1)} 步：玩家走进区里一眼就见底，绕不成一件事`);
    });
});

test("🌀 最深的那个兜里站着一位领袖：另一位留在区外，谁都不许被走死", () => {
    let pocketed = 0, regions = 0;
    MAZE_ZID.forEach((zid) => {
        for (let cycle = 0; cycle < 8; cycle++) {
            const map = M.generate(zid, cycle);
            if (!map.maze) continue;                                    /* 验收没过的那片：不该有半座迷宫，也不该有兜底领袖 */
            regions++;
            const tag = `${zid}#${cycle}`;
            const { w: W } = dimsFor(map.grid);
            const d = depthField(map);
            const inRect = (c) => c.x >= map.maze.x0 && c.x < map.maze.x0 + map.maze.w
                && c.y >= map.maze.y0 && c.y < map.maze.y0 + map.maze.h;
            const leaders = map.entities.filter((e) => e.tier === "prince" || e.tier === "princess");
            /* 一位都不许多、一位都不许少：结界要的是「本章在场的领袖全死」，少摆一位＝这一界永远开不了王座 */
            assert.strictEqual(leaders.length, 2, `${tag} 在场的领袖只有 ${leaders.length} 位：押进兜里不该让哪一位消失`);
            const ps = leaders.filter((e) => e.pocket);
            assert.ok(ps.length <= 1, `${tag} 有 ${ps.length} 枚兜底领袖：押两位等于把整章卡死在雾里——结界要的是两位都死`);
            const king = map.entities.find((e) => e.tier === "king");
            /* 候选尺与实现同一份口径：能走通、不在出生点脚边、也不占王座／渡口这些先落了子的格 */
            const taken = (c) => (c.x === king.x && c.y === king.y)
                || (!!map.river && c.x === map.river.dock.x && c.y === map.river.dock.y);
            const qual = map.maze.deadEnds.filter((c) => d[c.y * W + c.x] > 0
                && Math.abs(c.x - map.spawn.x) + Math.abs(c.y - map.spawn.y) >= 3 && !taken(c));
            if (!ps.length) {
                /* 没押人的那片只许是「这一片确实没有合格的兜」：候选条件现读一遍，漏挑就红 */
                assert.strictEqual(qual.length, 0, `${tag} 有 ${qual.length} 个合格死兜却没押领袖：挑格那一步在这片图没跑`);
                continue;
            }
            pocketed++;
            const e = ps[0];
            assert.ok(ENEMY_IDS.has(e.enemyId), `${tag} 押进去的是 ${e.tier}，可 data.json 里没有 ${e.enemyId}：那位上了图也是空壳，玩家打不到也就解不了结界`);
            assert.strictEqual(e.id, e.tier, `${tag} 的兜底领袖换了 id（${e.id}）：老档记着的「已清」会指到别的东西上`);
            assert.ok(inRect(e), `${tag} 的领袖标了兜底却站在迷宫区外`);
            assert.ok(d[e.y * W + e.x] > 0, `${tag} 的兜底领袖走不到：结界要杀他，走不到就是死锁`);
            /* 死兜＝只有一条来路的格子：走得进去也退得出来，这一句是"不构成软锁"的全部依据 */
            const deg = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => M.canWalk(map.grid, e.x + dx, e.y + dy)).length;
            assert.strictEqual(deg, 1, `${tag} 的兜底格有 ${deg} 条来路：不是死兜，那一句「退得出来」就不成立`);
            const same = map.entities.filter((x) => x !== e && x.x === e.x && x.y === e.y);
            assert.strictEqual(same.length, 0, `${tag} 的兜底格还站着 ${same.map((x) => x.id).join("/")}：两件东西一格，玩家只会当成一个`);
            /* 「最深」这条尺得当场复核：挑错深浅（比如改成挑最浅）就是要红的东西 */
            const deep = Math.max.apply(null, qual.map((c) => d[c.y * W + c.x]));
            assert.strictEqual(d[e.y * W + e.x], deep, `${tag} 押的是 ${d[e.y * W + e.x]} 步的兜，这一片最深那个是 ${deep} 步`);
            /* 另一位留明处：不许两位都藏进迷宫区（现图一片都没走到"区外摆不下"的那一步兜底） */
            const shown = leaders.filter((x) => !x.pocket);
            assert.strictEqual(shown.length, 1, `${tag} 明面上没有领袖`);
            assert.ok(!inRect(shown[0]), `${tag} 的另一位领袖也落在迷宫区里：那一句「另一位留明处」就没了`);
            /* 🎁 压箱底跟着**位置**走、不跟着身份走：押进兜里的那一位带着 POCKET_REWARD，留在明处的
               那一位一份都不带。那份礼买的是「绕进最深那条死路」这一段路，不是「多杀一位领袖」——
               哪天改成按身份发，明处那一杀就会白得一份，而绕路那头的终点仍旧什么都不是 */
            assert.ok(e.reward && Object.keys(e.reward).length, `${tag} 兜里那位没带压箱底：绕一整趟迷宫的终点是空的`);
            assert.deepStrictEqual(e.reward, M.POCKET_REWARD,
                `${tag} 兜里那位带的那份和表里的不是同一份（${JSON.stringify(e.reward)}）：表改了没跟着改，或是布点里硬写了另一份`);
            assert.strictEqual(shown[0].reward, undefined,
                `${tag} 明处那位也带上了压箱底：那份礼不该发给顺手一杀`);
        }
    });
    assert.strictEqual(pocketed, 87, `${pocketed} 片押了兜底领袖（现读 87＝有迷宫的每一片都押上了）：挑格那一步在别的片没跑`);
    assert.strictEqual(regions, 87, `${regions} 片带迷宫（现读 87：猴章有一片验收没过）：这一条的对照组换了`);
    /* 新手界一个都不许押：那一界没有迷宫，玩家第一趟就该在明处见着两位 */
    ZID.filter((zid) => !M.CHAPTER_MAZES[zid]).forEach((zid) => {
        for (let cycle = 0; cycle < 8; cycle++) {
            assert.strictEqual(M.generate(zid, cycle).entities.filter((e) => e.pocket).length, 0,
                `${zid}#${cycle} 没有迷宫却押了兜底领袖`);
        }
    });
});

/* ---------- 🎁 死兜那位的压箱底：一张表，四栏都落在既有的场面额度里 ----------
   价码不靠口味守着，靠 REWARD_CAP 那把现成的尺；而"这一份值不值得绕"靠两栏同时在场：
   当场回补的那一半还你走这一趟的消耗，永久的那一半留到下一章——少了任何一半，那句话就只剩一半成立。 */
test("🎁 压箱底那张表：既有当场回补也有永久留礼，且每一栏都在 REWARD_CAP 之内", () => {
    const p = M.POCKET_REWARD;
    assert.ok(p && Object.keys(p).length >= 2, "压箱底只剩一栏：那这一份和路边捡到的一箱没区别");
    Object.keys(p).forEach((k) => {
        assert.ok(Object.prototype.hasOwnProperty.call(M.REWARD_CAP, k),
            `压箱底里那一栏 ${k} 不在 REWARD_CAP 名下：将来谁把它接进 scaleReward，场面额度会被原样放行`);
        assert.ok(p[k] > 0 && p[k] <= M.REWARD_CAP[k],
            `${k} 写的是 ${p[k]}，越出 0～${M.REWARD_CAP[k]} 那一档：上限之上那一截会被 scaleReward 悄悄削平`);
    });
    const field = ["healPercent", "manaPercent", "heal", "mana"].filter((k) => p[k] > 0).length;
    const perm = ["atkPercent", "defPercent", "critUpPercent", "dodgeUpPercent"].filter((k) => p[k] > 0).length;
    assert.ok(field >= 1, "压箱底全是永久加成：绕完一整条死路还得带着半血走出去，这一趟照旧是罚站");
    assert.ok(perm >= 1, "压箱底全是当场消耗：首领的馈赠留不到下一章，跟一座篝火没区别");
});

/* 旧的那条尺（摘掉 CHAPTER_MAZES 整章重摇、比 detourShare 与可走率两个差）已经删掉，换成上面那条配对尺。
   它测的是「有迷宫的那一轮」减「没迷宫的那一轮」——两次生成连地貌骰子一起重摇，差里混着随机流。
   图幅从 1700 涨到 1998 格后围墙被摊薄，随机流那点差在十界里有五界直接翻负号，
   狗章量到 −0.6 个百分点。⚠️ 这是改测量方法让红的变绿，不是产品修好了——
   配对尺才回答"墙在不在"，反护栏在刀验批里：把 MAZE_TILE 全部外皮改成可走格，这一条必须红。 */

test("🦉 夜枭不写死在章表里：灯照不满的那几界才啼，满员时让位的是不引路的那只", () => {
    const has = (zid, k) => M.beastOf(zid).some((b) => b.key === k);
    /* 现图应有的枭籍：每盏灯摊不到 230 格以下的那四界。这里把结果钉死成字面量，
       不是「跟实现同式」的自证——用例的意义在于有人把规则改回章表时它得红 */
    const OWL_ON = ["ox", "sheep", "pig", "dragon"];
    ZID.forEach((zid) => {
        assert.strictEqual(has(zid, "owl"), OWL_ON.indexOf(zid) !== -1,
            `${zid} 有 ${M.budgetFor(zid).lamp} 盏灯，枭${has(zid, "owl") ? "来了" : "没来"}：按摊地它${OWL_ON.indexOf(zid) !== -1 ? "该来" : "不该来"}`);
        assert.ok((M.CHAPTER_BEASTS[zid] || []).indexOf("owl") === -1,
            `${zid} 的章表里又写死了 owl：出现条件只许由灯数规则给，别留第二处答案`);
    });
    /* 规则真的在「读摊地」而不是读章名：两头的杠杆都只动图幅，档位一字不改。
       丑牛按回默认那一档（1998→1320 格、七盏回到六盏，每盏灯从摊 285 格变成摊 220 格）枭就该走；
       午马按到终章那一档（1320→5130，八盏给到封顶十盏、每盏摊 513 格）枭就该来。
       只验一头等于这条尺还认着档位名——它得被「亮」和「暗」两边都刀过。 */
    const sizes = Object.assign({}, M.CHAPTER_SIZE);
    try {
        M.CHAPTER_SIZE.ox = "DEFAULT";
        assert.strictEqual(has("ox", "owl"), false,
            "把丑牛按回默认幅面（每盏灯摊 220 格）枭却没走：这条还认章名/档位名");
        M.CHAPTER_SIZE.horse = "COLOSS";
        assert.strictEqual(has("horse", "owl"), true,
            "把午马按到终章那一档（每盏灯摊 513 格）枭却没来：出现条件不是暗度");
    } finally {
        Object.keys(M.CHAPTER_SIZE).forEach((z) => { if (!(z in sizes)) delete M.CHAPTER_SIZE[z]; });
        Object.assign(M.CHAPTER_SIZE, sizes);
    }
    /* 额度（`BEAST_QUOTA`，跟图幅档位走）满员时让位的必须是本界自己的住客：🦆 背着浅滩的指向，
       不许被氛围挤掉。⚠️ 2026-10-04 额度抬起一档之后，现读名册**没有一界超额**，这一支成了没人路过的代码
       ——所以它拿「临时往名册塞两张脸」刀验：不刀一遍，哪天加脸时它失守也不会红。 */
    ["ox", "pig"].forEach((zid) => {
        const keys = M.beastOf(zid).map((b) => b.key);
        assert.strictEqual(keys.length, M.beastQuota(zid), `${zid} 该住满本章额度那 ${M.beastQuota(zid)} 只`);
        assert.ok(keys.indexOf("duck") !== -1, `${zid} 的引路那一支被枭挤掉了：水鸟没了，玩家就找不到浅滩`);
        assert.ok(keys.indexOf("owl") !== -1, `${zid} 摊地过线该啼，枭却没来`);
    });
    const roster = M.CHAPTER_BEASTS.ox.slice();
    try {
        M.CHAPTER_BEASTS.ox = roster.concat(["sparrow", "squirrel"]);
        const keys = M.beastOf("ox").map((b) => b.key);
        assert.strictEqual(keys.length, M.beastQuota("ox"), "名册超额之后还往外撒：额度不再是额度");
        assert.ok(keys.indexOf("duck") !== -1, "超额时让位让到引路那一只头上：水鸟没了，玩家就找不到浅滩");
        assert.ok(keys.indexOf("owl") !== -1, "超额时枭被挤掉：暗界不啼了");
        assert.ok(keys.indexOf("sparrow") === -1 && keys.indexOf("squirrel") === -1,
            `超额时该让位给最后一只不引路的住客，现在留下的是 ${keys.join("+")}`);
    } finally {
        M.CHAPTER_BEASTS.ox = roster;
    }
    assert.deepStrictEqual(M.beastOf("dragon").map((b) => b.key), ["eagle", "fish", "sparrow", "toad", "owl"],
        "终章现读该是五只：天上鹰、渊里鲤、晒场雀、石上蟾、暗处枭（旧口径「只许一只」已换成密度账，见下面那条名册用例；🐦 灰雀那格 2026-10-05 让给 🐟、2026-10-08 额度抬到四格后它自己回来了、2026-10-10 再抬一档由 🐸 补第五格——腾位与扩额是两件事）");
});

test("🐾 界兽名册：只数按本章图幅档位、引路那一支跟着障带走且认自己那档材质、脸不许和既有实体撞", () => {
    const KEYS = Object.keys(M.BEAST_KINDS);
    const FACES = ["🎁", "🔥", "🏮", "👟", "🕳️", "🌿", "💢", "🚩", "👑", "🤴", "👸", "🛡️", "👹", "👾", "🙂"]
        .concat(Object.keys(M.CHAPTER_PROPS).map((z) => M.CHAPTER_PROPS[z].emoji))
        .concat(Object.keys(M.PRODUCE).map((z) => M.PRODUCE[z].emoji))
        .concat(Object.keys(M.CHAPTER_BARRIERS).map((z) => M.CHAPTER_BARRIERS[z].emoji))
        /* 闸口的脸按外皮收，不硬写「⚓」：新增一档山/林外皮时它的闸口脸要自动进名册 */
        .concat(Object.keys(M.BARRIER_PROSE).map((t) => M.BARRIER_PROSE[t].gate));
    ZID.forEach((zid) => {
        const list = M.beastOf(zid);
        assert.strictEqual(list.length, M.beastQuota(zid),
            `${zid} 现读 ${list.length} 只，本章额度 ${M.beastQuota(zid)}：开着格子不配脸＝撒得出却没人住（2026-10-08 起名册按额度配满，暗界那一格归枭）`);
        /* 上面那条量的是**现读**，而 beastOf 开头就 slice(0, 额度)：名册多写的脸会被静悄悄切掉，
           于是「撒过头」在这一条上根本红不了（刀验过：往子鼠名册塞第四张，整表 48 条用例全绿）。
           所以这里再量一次**表**：轻界＝额度张，暗界＝额度减一（末格恒归 🦉，往里追加一张是白写）。 */
        const raw = M.CHAPTER_BEASTS[zid] || [];
        const dark = M.owlHere(zid);
        assert.strictEqual(raw.length, M.beastQuota(zid) - (dark ? 1 : 0),
            `${zid} 名册写了 ${raw.length} 张脸，本界额度 ${M.beastQuota(zid)}${dark ? "（暗界末格恒归 🦉）" : ""}：少写＝开着格子不配脸，多写＝被 slice 切掉的白写`);
        assert.strictEqual(new Set(list.map((b) => b.key)).size, list.length, `${zid} 同一物种撒了两只：两个信号就该隔着几步，不是一坨`);
        list.forEach((b) => {
            assert.ok(KEYS.indexOf(b.key) !== -1, `${zid} 的 ${b.key} 不在物种表里`);
            assert.ok(b.emoji && b.label, `${zid} 的 ${b.key} 缺脸或缺名`);
            assert.ok(FACES.indexOf(b.emoji) === -1, `${b.emoji} 已经是别的东西的脸（${zid}）：一张图上两个同名不同义，玩家只能猜`);
        });
        const guides = list.filter((b) => b.guide);
        /* 引路这一支跟着**障带**走，一材质一只：它说的是「它不肯走的那条路你空手走得通」，
           而那句话只有对本章那一档材质才是真话——水带是浅滩、岩带是山坳、林带是兽径。
           没有带的界一只都不许有引路的（那一界的缺口本来就没有，指过去是假提示） */
        const band = M.barrierOf(zid) ? M.barrierOf(zid).tile : null;
        assert.strictEqual(guides.length, band ? 1 : 0,
            `${zid} 有 ${guides.length} 只引路的，而它的障带是 ${band || "无"}：有带的那几界各一只，没带的一只都不许有`);
        guides.forEach((g) => assert.strictEqual(g.band, band,
            `${zid} 的引路那只是 ${g.band} 带的物种，可这一界的带是 ${band}：它会说出别一档材质的门`));
    });
    /* 终章那条旧口径「只许一只」换成了**密度账**：它现在按 COLOSS 额度住满四只，但 5130 格摊四只
       是每只 1282 格——仍是全场最稀的一界（次稀的丑牛／未羊 499／551，最密的子鼠 235）。「最空、最暗」
       从此由摊地兑现，不由只数兑现。这条尺留着是有方向的：哪天有人只抬 COLOSS、或者把别界的额度
       跟着抬上去，终章不再明显最稀，红的是这里，而不是等玩家报一句「龙那界不象终章了」。 */
    const spread = (z) => { const s = M.sizeOf(z); return (s.w * s.h) / M.beastOf(z).length; };
    const densest = ZID.filter((z) => z !== "dragon").reduce((a, b) => (spread(a) < spread(b) ? a : b));
    assert.strictEqual(M.beastOf("dragon").length, M.beastQuota("dragon"), "终章该住满它那一档额度");
    assert.ok(spread("dragon") > spread(densest) * 2,
        `终章每只摊 ${Math.round(spread("dragon"))} 格，比最稀的那一界（${Math.round(spread(densest))} 格）强不到两倍：「终章最空靠密度」这句话撑不住了`);
    /* 不许有任何一界把会打仗的生肖脸拿来当界兽——那是阶位语言，戴错脸等于发假信息 */
    const ZODIAC_FACES = ["🐀", "🐂", "🐅", "🐇", "🐉", "🐍", "🐎", "🐐", "🐑", "🐒", "🐓", "🐕", "🐖", "🐁", "🐏"];
    KEYS.forEach((k) => assert.ok(ZODIAC_FACES.indexOf(M.BEAST_KINDS[k].emoji) === -1, `${k} 借的是生肖的脸：界兽与生肖王必须一眼分得开`));
});

/* ---------- 🧱 贴框的假出口改成真去处 ----------
   可走格紧贴边框、框外那一格是墙＝玩家眼里一条笔直通到画面外的走廊，其实到墙就停。
   补救分两头：墙帽让边框读得出「到墙了」（gamemap，静态护栏在 rules 那一侧），
   这一头让「尽头那格真有个洞」——把这界本来就有的那枚 🕳 妖洞挪过去，它的里面正是镇洞妖那一架。
   量的口径按症状定：贴框的洞必须是走廊尽头（四邻里只有一条路）、必须在妖洞历来那口深度窗里、
   必须与别的实体不叠格。现读 12 章 × 8 片 = 96 片里 76 片摆得上（每章 4~8 片），
   所以下界收到每章 2 片／合计 60 片：真把这一步短路掉，两界都会立刻穿帮。 */
test("🧱 贴框的假出口改成真去处：每章都有几片把 🕳 摆在走廊尽头，且这种洞够深、不与人叠", () => {
    let total = 0;
    ZID.forEach((zid) => {
        let hit = 0;
        for (let c = 0; c < 8; c++) {
            const map = M.generate(zid, c);
            const { w: W, h: H } = dimsFor(map.grid);
            const wk = (x, y) => x >= 0 && y >= 0 && x < W && y < H && !!M.WALKABLE[map.grid[y * W + x]];
            const door = map.entities.find((e) => e.kind === "door");
            const king = map.entities.find((e) => e.tier === "king");
            /* 内圈那一层且朝框外走不通＝它正站在假出口上（边框那一圈永不可走，这句就够） */
            const atFrame = (door.x === 1 && !wk(0, door.y)) || (door.x === W - 2 && !wk(W - 1, door.y))
                || (door.y === 1 && !wk(door.x, 0)) || (door.y === H - 2 && !wk(door.x, H - 1));
            if (!atFrame) continue;
            hit++; total++;
            const tag = `${zid}#${c}`;
            const deg = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => wk(door.x + dx, door.y + dy)).length;
            assert.strictEqual(deg, 1, `${tag} 贴框的妖洞站在岔口上（${deg} 条邻路）：那是走廊中段，不是「尽头有个洞」`);
            const steps = stepsTo(map.grid, map.spawn, door);
            const scale = Math.max(8, stepsTo(map.grid, map.spawn, king));
            assert.ok(steps >= 0.72 * scale,
                `${tag} 贴框的妖洞只走到 ${(steps / scale).toFixed(2)} 倍王座路程：章节出口被挪到出生点脚边了（0 或走不到都算这条）`);
            const near = map.entities.filter((e) => e !== door)
                .map((e) => Math.abs(e.x - door.x) + Math.abs(e.y - door.y));
            assert.ok(Math.min.apply(null, near) >= 2,
                `${tag} 贴框的妖洞和别的实体叠在邻格（最近 ${Math.min.apply(null, near)}）：两个东西站一格，玩家只会当成一个`);
        }
        assert.ok(hit >= 2, `${zid} 八片区域只有 ${hit} 片把洞摆在贴框尽头：这一步在这界等于没跑（现读每章 4~8 片）`);
    });
    assert.ok(total >= 60, `12 章 × 8 片只有 ${total} 片把洞摆到贴框尽头（现读 76）：候选条件或深度窗收得太紧`);
});

test("📜 界兽身世：每一枚都写、彼此不重样、只说自己那一档的门、也不许把环境音写成怪", () => {
    const KEYS = Object.keys(M.BEAST_KINDS);
    assert.ok(KEYS.length >= 18, `物种表只剩 ${KEYS.length} 枚：这一条的点名没有落脚处（2026-10-06 起含 🐠 潭鲈／🐡 滩鲀／🐢 渚龟）`);
    /* 缺口词从障带文案里现读，不硬写「浅滩/山坳/兽径」：新增一档材质时它的门自动进这套尺 */
    const GAPS = Object.keys(M.BARRIER_PROSE).map((t) => M.BARRIER_PROSE[t].gap);
    assert.ok(GAPS.length >= 3, `障带文案只读出 ${GAPS.length} 个缺口词：尺子短了，跨档串门查不出来`);
    /* 界兽的 lore 只许是「它是谁、为什么在那儿」。一旦写进玩法账，玩家就会照着它准备一场并不存在的仗，
       或者守着一个不掉东西的草丛——这两句都比写错数字更贵 */
    const LEDGER = /掉落|会掉|爆|宝箱|经验|战斗|开战|应战|打架|打赢|打不过|出手|伤害|攻击|防御|生命上限/;
    /* 不让开的那只不许被写成会跑：「贴脸它让开」是玩家据此走位的话 */
    const MOVES = /让开|跑开|逃跑|惊散|溜|躲开/;
    const seen = {};
    KEYS.forEach((k) => {
        const b = M.BEAST_KINDS[k];
        const lore = String(b.lore || "");
        assert.ok(lore.length >= 30, `${k} 的身世缺失或只有一句占位（${lore.length} 字）：图鉴界兽那一档会是空白`);
        if (seen[lore]) assert.fail(`${k} 的身世与 ${seen[lore]} 逐字相同：一张脸配一段话，不是抄两遍`);
        seen[lore] = k;
        const own = b.band ? (M.BARRIER_PROSE[b.band] || {}).gap : null;
        GAPS.forEach((g) => {
            if (lore.indexOf(g) === -1) return;
            assert.strictEqual(g, own,
                `${k} 的身世里写了「${g}」，可它${b.band ? "是 " + b.band + " 带" : "不认任何一档障带"}：一只兽说出了别一档材质的门`);
        });
        if (own) assert.ok(lore.indexOf(own) !== -1, `${k} 是 ${b.band} 带的引路脸，身世却没提「${own}」：它唯一的一件差事没写进去`);
        assert.ok(!LEDGER.test(lore), `${k} 的身世里出现了玩法账（${(lore.match(LEDGER) || [])[0]}）：界兽不掉东西、不打仗，写了就是假承诺`);
        if (b.flee !== true) assert.ok(!MOVES.test(lore),
            `${k} 不让开（flee=${b.flee}），身世却写了「${(lore.match(MOVES) || [])[0]}」：玩家照着这句话走位就会被蹲着的那只顶住`);
        /* 水栖那一族：玩家踩不到水，所以「贴脸它让开」对它是假话；它也不背方位——
           水里有鱼不等于水带能走，缺口那一句仍然只归引路的那只。 */
        if (b.aquatic) {
            assert.ok(b.flee !== true, `${k} 是水栖却写了 flee=${b.flee}：那一步要它上岸才做得到，而它从不上埂`);
            assert.ok(!b.guide && !b.band, `${k} 是水栖却挂了引路（guide=${b.guide}／band=${b.band}）：它会指着浅滩说「走得通」，可玩家下水那一格从来不存在`);
            assert.ok(/水/.test(lore), `${k} 是水栖，身世却没提水：它站的那一格与别族不同，这一句得由身世说清`);
        }
        /* 水边那一族：2026-10-05 只有 🦀（惊得散），2026-10-06 添了 🐢（不惊）。
           于是「挨着水」与「会不会躲人」是两件事——旧的 `flee === true` 那条把两维压成了一维，
           现在要求的是 **flee 必须写死成布尔值**：这一族的落点天生只有一圈，躲与不躲玩家看得出来的，
           不许由缺省替它决定（缺省是 false，加一枚想让它躲人的脸就会一路绿着不上牌）。
           它也不许顶替引路那一只的位置，更不许背方位话。 */
        if (b.shore) {
            assert.strictEqual(typeof b.flee, "boolean",
                `${k} 是水边那一族却没写明 flee：躲不躲人是这一族自己的口径，不能落在缺省上`);
            assert.ok(!b.aquatic, `${k} 同时挂了 aquatic 与 shore：一族一格，水陆两册账不能记在同一张脸上`);
            assert.ok(!b.guide && !b.band, `${k} 是水边那一族却挂了引路（guide=${b.guide}／band=${b.band}）：挨着水不等于过得去，缺口那一句只归 🦆`);
            assert.ok(/水/.test(lore), `${k} 是水边那一族，身世却没提水：它多出来的那半句正是「一步就是水」`);
        }
    });
    const AQUATIC = KEYS.filter((k) => M.BEAST_KINDS[k].aquatic);
    assert.ok(AQUATIC.length >= 3, `水栖那一族只剩 ${AQUATIC.length} 枚（现有 ${KEYS.length} 枚）：2026-10-06 添的 🐠 🐡 不见了，上面的分支一路绿着没测到`);
    AQUATIC.forEach((k) => {
        const realms = ZID.filter((z) => M.beastOf(z).some((b) => b.key === k));
        assert.ok(realms.length >= 1, `${k} 在物种表里却哪一界都不住：这是一枚画面上永远不会出现的脸`);
    });
    /* 水边那一族 2026-10-05 开张。它与 🐟 的分工是这一条的全部意义：鱼挑水片（≥9 格才摆得出），
       蟹连两三格的水洼都认——所以它必须住在**养不活鱼**的界，否则这张脸只是鱼的下位复刻。
       午马实测八片区域全图无一片 ≥9 格的水（fishSpot 0/8），蟹却八片都撒得出：那句话有据。 */
    const SHORE = KEYS.filter((k) => M.BEAST_KINDS[k].shore);
    assert.ok(SHORE.length >= 2, `水边那一族只剩 ${SHORE.length} 枚（现有 ${KEYS.length} 枚）：2026-10-06 添的 🐢 渚龟不见了，下面的两分支没有对象`);
    /* 这一族现在有两种脾气：会躲的（🦀）与不躲的（🐢）。缺了哪一种，牌面那条分支就成了死字，
       而画面上少的是「这一格挨水、而且它会不会给你让开」这半句真话 */
    assert.ok(SHORE.some((k) => M.BEAST_KINDS[k].flee === true), "水边那一族没有一只会躲人：牌上那句「让开也只在这一圈」没有活体");
    assert.ok(SHORE.some((k) => M.BEAST_KINDS[k].flee === false), "水边那一族全都躲人：那句「人来也不躲」成了没测到的分支");
    SHORE.forEach((k) => {
        const realms = ZID.filter((z) => M.beastOf(z).some((b) => b.key === k));
        assert.ok(realms.length >= 1, `${k} 在物种表里却哪一界都不住：这是一枚画面上永远不会出现的脸`);
        assert.ok(realms.some((z) => !M.beastOf(z).some((b) => b.aquatic)),
            `${k} 只住在养得活鱼的那几界（${realms.join("/")}）：它多出来的那句话就成了冗余信号，水洼那一档没人说`);
    });
    /* HELP 里那句「每一界至少留一只会让开的」从此有了落脚处：水边那一族的让开只在那同一圈里，
       实测一圈可以窄到零格（酉鸡八片里有七片如此），所以它不算那一族的保底。
       2026-10-05 把 🦀 挂进巳蛇时红过一次：那一片的水边只剩一格，玩家贴脸追三十帧它一步没挪 */
    ZID.forEach((zid) => {
        const list = M.beastOf(zid);
        assert.ok(list.some((b) => b.flee === true && !b.shore && !b.aquatic),
            `${zid} 没有一只「放开脚步就能跑」的界兽（${list.map((b) => b.key).join("+")}）：HELP 那句每一界至少一只会让开的成了假话`);
    });
});

/* ---------- 👀 蹲看 ＋ 🌺 同框的两副话皮（2026-10-07）：静态表尺 ----------
   真跑那一条在 map-engine 里（它撞的是数，数由引擎现读）。这一条只管话皮本身：
   族齐不齐、占位符喂不喂得齐、有没有拿台词冒充行为。占位符这一项是**跨文件**量的——
   2026-10-07 实测就漏过一次：aquatic 那行写了 岸数 占位符，gamemap 却没填，整句被
   fillProse 判废，界兽从此一句不说而表看起来完全正常。 */
test("👀 蹲看的话皮：三族各说本族那一维，占位符必须在 gamemap 里填得到，而且不许自带数字", () => {
    const T = M.BEAST_SCOUT_PROSE;
    assert.deepStrictEqual(Object.keys(T).sort(), ["aquatic", "land", "shore"],
        "蹲看话皮的族名册与 beastFam 那三档不一致：加一档族要连着加一条，删一族这边也得删");
    const ph = (t) => (String(t).match(/\{\w+\}/g) || []).map((s) => s.slice(1, -1));
    /* 跨文件尺：gamemap 里 scoutProse 往 v 上挂过哪些键。分支不同（land 挂 dir、shore 也挂 dir）
       这里量的是**并集**，所以它只兜「这个键根本没人填」——每族各自填得对不对，归 map-engine 真跑那条 */
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const at = src.indexOf("function scoutProse");
    const end = src.indexOf("function watchBeast", at);
    assert.ok(at > 0 && end > at, "找不到 scoutProse 的函数体：这条尺会一路空转成绿");
    /* v 是「对象字面量起头 + 分支里逐条挂」两种写法混用的，只量一种会漏掉 label 那一枚 */
    const filled = new Set([...src.slice(at, end).matchAll(/\bv\.(\w+)\s*=|const v = \{\s*(\w+)\s*:/g)].map((m) => m[1] || m[2]));
    assert.ok(filled.size >= 6, `scoutProse 只挂了 ${filled.size} 个值（${[...filled].join("/")}）：读点改名了，上面的并集尺已经量不到`);
    const seen = {};
    Object.keys(T).forEach((fam) => {
        const t = T[fam];
        const need = ph(t);
        assert.ok(need.indexOf("label") !== -1, `${fam} 那条没挂 label：话皮是每张脸通用的那一层，写死一张脸就成了点名`);
        need.forEach((k) => assert.ok(filled.has(k),
            `${fam} 的话皮要用 ${k}，可 gamemap 的 scoutProse 从来没往 v 上挂过它：fillProse 会把整句判废，界兽从此一句不说`));
        assert.ok(!/\d/.test(t), `${fam} 的话皮里写死了数字：那一个数必须由引擎现读，写进表里就成了不会更新的假账`);
        assert.ok(!/[{}]/.test(t.replace(/\{\w+\}/g, "")), `${fam} 的话皮里有半截占位符`);
        if (seen[t]) assert.fail(`${fam} 与 ${seen[t]} 共用同一条：三族说的是三件事，抄一遍等于少一档`);
        seen[t] = fam;
    });
    /* 各说本族那一维：水里的那条不许指方向（玩家没有下水那一步），草上的那条不许提水（那是水边那一族的差事） */
    assert.ok(ph(T.aquatic).indexOf("dir") === -1, "水栖那条挂了 dir：它站的那一格本来就是水，指方向等于承诺一个不存在的动作");
    assert.ok(T.land.indexOf("水") === -1, "草上那条提了水：一步就是水是 shore 那一族的全部内容，两条同讲就分不出谁守哪儿");
    assert.ok(ph(T.shore).indexOf("dir") !== -1 && ph(T.shore).indexOf("size") !== -1,
        "水边那条没同时挂 dir 与 size：它多出来的那半句就是「往这一步走就是水，那片水有这么大」");
    /* 喂齐必出句、缺一个必整句作废——「宁可少说也不念花括号」这条规则本身也得有护栏 */
    const ALL = { label: "🐟 泽鲤", dir: "东", size: 12, shore: 5, depth: 3, haz: 0, next: "x", fish: "y" };
    Object.keys(T).forEach((fam) => {
        assert.ok(M.scoutLine(fam, ALL), `${fam} 全喂齐却出不了句：占位符与上面那条并集尺对不上`);
        ph(T[fam]).forEach((k) => {
            const partial = Object.assign({}, ALL);
            delete partial[k];
            assert.strictEqual(M.scoutLine(fam, partial), null,
                `${fam} 少了 ${k} 还照样出声：那一句会把 {${k}} 念给玩家听`);
        });
    });
    assert.strictEqual(M.scoutLine("whale", ALL), null, "没这一族也照样填出一句：族名册那条 deepStrictEqual 就成了摆设");
});

test("🌺 同框的三行小表：三对齐全、两族都点名，而且不许有一个字替演出改了走位", () => {
    const E = M.BEAST_ECO_PROSE;
    assert.deepStrictEqual(Object.keys(E).sort(), ["aquatic+land", "aquatic+shore", "land+shore"],
        "同框那三对不齐：三族两两只有三行，多一行是没对象的死字，少一行是那一对永远不演");
    const V = { a: "🐟 泽鲤", b: "🦀 石蟹" };
    const seen = {};
    Object.keys(E).forEach((pair) => {
        const got = E[pair];
        assert.ok(got && got.line, `${pair} 那一行没有话皮`);
        assert.ok(/\{a\}/.test(got.line) && /\{b\}/.test(got.line), `${pair} 那条没同时点到两族的名：只说一句旁白，玩家不知道演的到底是谁和谁`);
        assert.ok(!/\d/.test(got.line), `${pair} 那条里有数字：这一段是氛围，不报账`);
        /* 「它往那边挪了半步」这类话是拿演出冒充行为：挪不挪由 beastSteps 说了算，这段只有一句话和一圈涟漪 */
        const moves = got.line.match(/让开|跑开|逃跑|惊散|溜走|躲开|挪|凑近一步/);
        assert.ok(!moves, `${pair} 那条写了「${moves && moves[0]}」：同框那一段不改走位，玩家照着这句话让位就落空了`);
        assert.ok(/^#[0-9a-f]{6}$/.test(String(got.fx)), `${pair} 的涟漪色不是 #rrggbb：${got.fx}`);
        if (seen[got.line]) assert.fail(`${pair} 与 ${seen[got.line]} 逐字相同`);
        seen[got.line] = pair;
    });
    /* ecoLine 认的是**排好序**的那一对：调用方传 (shore, aquatic) 与 (aquatic, shore) 必须同一行 */
    const one = M.ecoLine("shore", "aquatic", V), two = M.ecoLine("aquatic", "shore", V);
    assert.ok(one && two && one.line === two.line, "族对调了个顺序就查不到那一行：同框会在凑近的那一帧随机演不出来");
    assert.strictEqual(M.ecoLine("land", "land", V), null, "同族也有一行：两枚草兽凑近就成了「凑近」的唯一信号，那一屏没人看得出差别");
    assert.strictEqual(M.ecoLine("land", "whale", V), null, "不存在的族对也填得出一句");
    assert.strictEqual(M.ecoLine("land", "shore", {}), null, "没喂两族的名字还出声：那一句会把花括号念给玩家听");
});

/* ---------- 🐾 跟一段路的话皮（2026-10-21，候选三）：四槽各管一头 ----------
   起步／到边／走满／跟丢。真跑在 map-engine（它量的是坐标、日志与视野），这一条只管
   表形状与接线：少填一个占位符，fillProse 就整句判废——玩家只看见它默默跟上、默默停下，
   而表看起来完全正常。 */
test("🐾 跟一段路的四句话：起步／到边／走满／跟丢各一句，占位符填得齐，而且只有引路那一族会被请动", () => {
    const T = M.BEAST_FOLLOW_PROSE;
    assert.deepStrictEqual(Object.keys(T).sort(), ["done", "edge", "lost", "start"],
        "跟一段路的话皮四槽不齐：少一槽就有一头是沉默的");
    const ph = (t) => (String(t).match(/\{\w+\}/g) || []).map((s) => s.slice(1, -1));
    assert.deepStrictEqual(ph(T.start).sort(), ["label"], "起步那句的占位符不是只有 label：起步时还没有 why／steps 可填");
    assert.deepStrictEqual(ph(T.edge).sort(), ["label", "why"], "到边那句没同时挂 label 与 why：玩家不知道前方是什么拦住了它");
    assert.deepStrictEqual(ph(T.done).sort(), ["label", "steps"], "走满那句没同时挂 label 与 steps：收脚时不报真步数就等于没走");
    assert.deepStrictEqual(ph(T.lost).sort(), ["label"], "跟丢那句的占位符不是只有 label：那一刻没有 why／steps 可填");
    Object.keys(T).forEach((slot) => {
        assert.ok(!/\d/.test(T[slot]), `${slot} 那句里写死了数字：步数必须由 followEnd 现读`);
        assert.ok(!/[{}]/.test(T[slot].replace(/\{\w+\}/g, "")), `${slot} 那句里有半截占位符`);
    });
    assert.strictEqual(M.followLine("no_such_slot", { label: "🦆 野鹜" }), null, "不存在的槽也填得出一句");
    assert.strictEqual(M.followLine("edge", { label: "🦆 野鹜" }), null, "缺 why 还照样出声：玩家会看见 {why}");
    assert.strictEqual(M.followLine("done", { label: "🦆 野鹜" }), null, "缺 steps 还照样出声：玩家会看见 {steps}");
    assert.ok(M.followLine("start", { label: "🦆 野鹜" }), "喂齐了却出不了句：fillProse 与表对不上");
    /* 接线：起步只在 e.guide 那一支被请动；跟随那一支必须排在踱步之前，否则它会一边跟一边自己拐 */
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const guideCalls = src.match(/if \(e\.guide\) beginFollow\(e\);/g) || [];
    assert.strictEqual(guideCalls.length, 2,
        `beginFollow 有 ${guideCalls.length} 个调用点不是两处：多一处是不看族籍就请人，少一处有一条路跟不起来`);
    assert.ok(/if \(e\.following\) \{ stepFollow\(e, dt\); beastRest\(e, ts\); return; \}/.test(src),
        "moveBeasts 没在踱步之前把跟随那一支分出去（或 🐾 借一步的歇脚检查不在跟随这一支上）：它会一边跟一边自己拐");
    assert.ok(/stampCircle\(S\.fov, bx, by, BEAST_FOLLOW_VISION\)/.test(src)
        && /stampCircle\(S\.fog, bx, by, BEAST_FOLLOW_VISION\)/.test(src),
        "跟随之眼没同时写当前可见层与记忆层：借来的眼睛只亮一瞬");
    assert.ok(/M\.followLine\("start", \{ label: e\.emoji \+ " " \+ e\.label \}\)/.test(src),
        "起步那句没走 followLine：表里那一槽没人念");
    assert.ok(/M\.followLine\("edge", \{ label: e\.emoji \+ " " \+ e\.label, why: followEdgeWord\(e\) \}\)/.test(src),
        "到边那句没走 followLine（或没喂 why）：停下的原因会缺一半");
    assert.ok(/M\.followLine\(why, \{ label: e\.emoji \+ " " \+ e\.label, steps \}\)/.test(src),
        "收尾那三句没走 followLine（或没喂 steps）：走满那句会缺步数");
    /* 与猜拳那两张表同一条口径：表只在 mapdata 的定义／读点／导出三类行里出现，引擎只许问读点 */
    const MD = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const ALLOW = [/const BEAST_FOLLOW_PROSE = \{/, /const followLine = /, /followLine, BEAST_FOLLOW_PROSE,/];
    const naked = MD.split(/\r?\n/).filter((l) => /\bBEAST_FOLLOW_PROSE\b/.test(l))
        .filter((l) => !ALLOW.some((re) => re.test(l)));
    assert.strictEqual(naked.length, 0,
        `跟随的话皮表被绕过读点裸用：${naked.map((l) => l.trim().slice(0, 60)).join(" ／ ")}`);
    fs.readdirSync(path.join(__dirname, "../js/map")).filter((f) => /\.js$/.test(f) && f !== "mapdata.js").forEach((f) => {
        assert.ok(!/\bBEAST_FOLLOW_PROSE\b/.test(fs.readFileSync(path.join(__dirname, "../js/map", f), "utf8")),
            `${f} 里裸读了跟随话皮表——那一句只能由 mapdata 的 followLine 给`);
    });
});

/* ---------- ✊ 界兽猜拳的话皮表尺（2026-10-07）----------
   名单住在 mapdata（BEAST_GAMBLE，键是物种），填话皮的手住在 gamemap（inviteGamble 只挂 label，
   answerBeastGamble 多挂一枚 cells）。两头的契约都在这两条里对撞：真跑归 map-engine，
   这里只管**表形状**——谁准上榜、四槽齐不齐、占位符喂不喂得齐。 */

test("✊ 界兽猜拳的点名册：只许点不会躲人的界兽，会躲的那几只连邀请都发不出去", () => {
    const G = M.BEAST_GAMBLE;
    assert.ok(G && Object.keys(G).length >= 1, "BEAST_GAMBLE 是空的：下面的尺全空转成绿，🐢 那一手在表里没有名字");
    /* 名单尺与物种表的接线：beastGamble 是唯一读点，问表与问读点必须拿到同一行 */
    assert.strictEqual(typeof M.beastGamble, "function", "beastGamble 没导出：gamemap 的邀请只能裸读表名");
    Object.keys(G).forEach((k) => {
        const b = M.BEAST_KINDS[k];
        assert.ok(b, `BEAST_GAMBLE 点了 ${k}：物种表里没有这张脸，场上永远不会站着它`);
        /* 为什么会躲人的物种永远邀不动：这一手不走新按键、不走新时机，开场白是 watchBeast 一站定
           三秒后顺手递的，而那道的第一条闸就是 e.flee——你一站近它就跑，那个时机轮不到它。
           🦀 石蟹的钳子再贴题也开不了这个口，所以表里是 🐢 渚龟（flee:false、同属水边那一族）而不是它 */
        assert.ok(!b.flee, `${k}（${b.emoji} ${b.label}）的 flee=${b.flee}：会躲人的界兽走不到蹲看那一站，`
            + `邀请这一手的时机永远轮不到它——表里留着它是一行发不出声的死字`);
        assert.strictEqual(M.beastGamble(k), G[k], `${k} 在表里、beastGamble 却问不到同一行：读点与表分了家`);
    });
    assert.strictEqual(M.beastGamble("no_such_beast"), null, "没这张脸也返回点东西：inviteGamble 的判空就成了摆设");
    /* 反护栏：躲人的物种一位都不许上榜（名单从物种表现推，不点名写死 🦀——加一枚会躲的新脸也拦得住） */
    const FLEEING = Object.keys(M.BEAST_KINDS).filter((k) => M.BEAST_KINDS[k].flee);
    assert.ok(FLEEING.length >= 1, "物种表里没有一只会躲人的：上面那条反护栏成了空转");
    FLEEING.forEach((k) => assert.ok(!(k in G),
        `${k} 会躲人（flee:true）却挂进了 BEAST_GAMBLE：邀请发不出去，玩家赢了也听不到下文，输了一样听不到`));
    /* ---------- 🌊 族那一行（2026-10-20 两级上桌）：一张族行＝把该族所有不躲人的脸都请上桌 ----------
       所以这一级的尺比逐枚那一层更严：族名得是真的、族里每一枚脸都不许会躲人（会躲的那几只虽然被
       watchBeast 的 e.flee 挡在门外，可名册一旦按族发牌，"表里有它"就成了一句假话——要留就得逐枚点名）。 */
    const F = M.BEAST_GAMBLE_BY_FAM;
    assert.ok(F && typeof F === "object", "族那一行整张表不见了：水栖那三尾在名册上没有名字");
    const FAMS = ["aquatic", "shore", "land"];
    Object.keys(F).forEach((fam) => {
        assert.ok(FAMS.indexOf(fam) !== -1, `${fam} 不是三族之一：beastFam 永远问不到这一行，它是一行念不出来的死字`);
        const members = Object.keys(M.BEAST_KINDS).filter((k) => M.beastFam(M.BEAST_KINDS[k]) === fam);
        assert.ok(members.length >= 1, `${fam} 那一行没有一枚脸认它：族表里连一个成员都没有`);
        members.filter((k) => M.BEAST_KINDS[k].flee).forEach((k) => assert.fail(
            `${fam} 挂了族行，可同族的 ${k}（${M.BEAST_KINDS[k].label}）会躲人：那一枚脸永远走不到蹲看那一站，`
            + "族行等于替一张开不了口的脸发了请帖——这一族要收口，就回到逐枚点名那一层"));
        /* 接线：族行必须能从物种键问出来（引擎只认物种键，它不知道有这张表） */
        const via = members.filter((k) => !M.BEAST_KINDS[k].flee)[0];
        assert.ok(via, `${fam} 那一行没有一尾真能开口：整族都会躲人`);
        assert.strictEqual(M.beastGamble(via), F[fam],
            `${via} 问不到 ${fam} 那一行：两级查找的回退断了，水栖那三尾邀不了局`);
        assert.ok(!(via in G), `${via} 既有逐枚那一行又有族那一行：查表先撞逐枚，族行成了没人读的那一份`);
    });
    /* 逐枚那一层优先：🐢 与 🐸 各报自己那一笔账（水边／草上），不许被族行盖掉 */
    Object.keys(G).forEach((k) => assert.strictEqual(M.beastGamble(k), G[k],
        `${k} 的逐枚那一行被族行盖住了：它报的彩头会换成别人那一笔账`));
    /* 族行不许抄逐枚那一层的句子（四槽各说一手，抄一遍等于少一个反馈） */
    const famTexts = new Set(Object.keys(F).reduce((a, f) => a.concat(Object.values(F[f]).filter((v) => typeof v === "string")), []));
    Object.keys(G).forEach((k) => Object.keys(G[k]).forEach((slot) => assert.ok(!famTexts.has(G[k][slot]),
        `${k} 的 ${slot} 与族那一行逐字相同：两级分了个寂寞`)));
    /* 接线反护栏：发邀请那条链的第一道闸必须还拿 e.flee 拦人——名单尺管表，这道闸管引擎；
       闸拆了表尺就成了唯一的护栏，而护栏不该只长在测试里（2026-10-07 同框那条同口径）。
       2026-10-21 引路那一族多了一条窄门：站在惊散半径之外、蹲看半径之内时看得住它，
       后面才有「跟一段路」那一手；其余会躲人的脸照旧一个都进不来——窄门只开给 e.guide。 */
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    assert.ok(/if \(e\.scouted \|\| \(e\.flee && \(!e\.guide \|\| near < BEAST_SPOOK\)\) \|\| GAME\.battleActive/.test(src),
        "watchBeast 的 e.flee 闸门被拆开了：会躲人的那几只（除引路那一族的窄门）又能被蹲看了");
    /* 一张表一个读点（与本文件 🏮 LAMP_RADIUS、rules 的 🎯 ROAM_QUOTA 同族口径）：
       两张赌局表（逐枚那一层与族那一行）都只许在 mapdata 的定义／读点／导出三类行里裸用，
       别的文件一次都不许提——谁赌这一手只能由 beastGamble 那一个口给 */
    const MD = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const ALLOW = [/const BEAST_GAMBLE = \{/, /const BEAST_GAMBLE_BY_FAM = \{/,
        /const beastGamble = /, /const beastGambleByFam = /, /BEAST_GAMBLE, beastGamble, gambleLine,/];
    const naked = MD.split(/\r?\n/).filter((l) => /\bBEAST_GAMBLE(_BY_FAM)?\b/.test(l))
        .filter((l) => !ALLOW.some((re) => re.test(l)));
    assert.strictEqual(naked.length, 0, `界兽赌局表被绕过读点裸用：${naked.map((l) => l.trim().slice(0, 60)).join(" ／ ")}`);
    fs.readdirSync(path.join(__dirname, "../js/map")).filter((f) => /\.js$/.test(f) && f !== "mapdata.js").forEach((f) => {
        assert.ok(!/\bBEAST_GAMBLE(_BY_FAM)?\b/.test(fs.readFileSync(path.join(__dirname, "../js/map", f), "utf8")),
            `${f} 里裸读了界兽赌局表——谁赌这一手只能由 mapdata 的 beastGamble 给`);
    });
});

/* 两级的名单摊平成一排（2026-10-20 族级上桌）：逐枚那一层按物种键，族那一行借该族一枚真能开口的脸——
   引擎问的从来都是物种键，族行只有被物种键问到才算活着。话皮尺与彩头尺共用这一份，别各写各的 */
const gambleRows = () => {
    const G = M.BEAST_GAMBLE, F = M.BEAST_GAMBLE_BY_FAM || {};
    return Object.keys(G).map((k) => ({ k, via: k, row: G[k] })).concat(
        Object.keys(F).map((fam) => {
            const via = Object.keys(M.BEAST_KINDS).filter((key) =>
                M.beastFam(M.BEAST_KINDS[key]) === fam && !M.BEAST_KINDS[key].flee)[0];
            assert.ok(via, `${fam} 那一行没有一枚不躲人的脸可借：这一行在引擎里永远问不到`);
            return { k: "族:" + fam, via, row: F[fam] };
        }));
};

/* ---------- ✊ 签名出手（2026-10-23 作者拍「只锁第一手」）----------
   这一手是那条「它出手走 Math.random，不走种子」的纪律上**唯一的例外**，所以这条尺量的就是
   「例外有没有长出第三枚」与「没例外的那几行，它自己那句『只能靠猜』还在不在」。 */
test("✊ 签名出手只落在 🐢 与 🐸 那两行：其余每一手照旧真随机", () => {
    assert.strictEqual(typeof M.gambleTell, "function", "gambleTell 没导出：gamemap 只能裸读表里的 tell 字段，读点与表分了家");
    /* 手势盘的唯一真源在 battle.js：三枚名字从源码现读，测试里不抄第二份名单 */
    const bsrc = fs.readFileSync(path.join(__dirname, "../js/core/battle.js"), "utf8");
    const at = bsrc.indexOf("const GESTURES = {");
    assert.ok(at > -1, "battle.js 里找不到 GESTURES 那副盘：下面那条「tell 在不在盘上」的尺成了空转");
    const ring = [...bsrc.slice(at, bsrc.indexOf("const judgeGesture", at)).matchAll(/^\s+(\w+):\s*\{ emoji/gm)].map((m) => m[1]);
    assert.deepStrictEqual(ring.slice().sort(), ["claw", "fist", "palm"],
        `手势盘那三枚现读成了 ${ring.join(" / ")}：盘改了形状，签名这一手得跟着重新对账`);
    const G = M.BEAST_GAMBLE;
    const told = Object.keys(G).filter((k) => G[k].tell);
    assert.strictEqual(told.length, 2, `声明了第一手签名的脸有 ${told.length} 枚（${told.join(" / ")}）：作者按名字拍的只有 🐢 与 🐸，多一枚就是有人替第三张脸也拍了`);
    assert.strictEqual(M.gambleTell("turtle"), "fist", "🐢 问不出「拳」这一式：它那句「我出手慢」和帮助里那本 81 条序的账一起没了出处");
    assert.strictEqual(M.gambleTell("toad"), "palm", "🐸 问不出「掌」这一式：「这一蹲是替地气守阵脚」与掌心贴地那一只对不上了");
    assert.notStrictEqual(G.turtle.tell, G.toad.tell, "两张脸声明了同一式：一沉一平那句就成了复读，两张牌背的是同一本账");
    told.forEach((k) => assert.ok(ring.indexOf(G[k].tell) !== -1,
        `${k} 的 tell="${G[k].tell}" 不在手势盘上：这一式永远伸不出来，battle.js 会当它没声明——名册上却写着它有`));
    /* 签名是从这张脸自己的台词里长出来的：台词一改这条就红，不许换个身世还留着「必出」 */
    assert.match(G.turtle.ask, /出手慢/, "🐢 那句邀局不再写「我出手慢」：tell:\"fist\" 没了出处，帮助那段解释就成了凭空");
    assert.match(G.toad.ask, /守阵脚/, "🐸 那句邀局不再写「守阵脚」：tell:\"palm\" 没了出处");
    /* 族那一行一律不许声明：三尾共用一张话皮，那句明写着「只能靠猜」 */
    const F = M.BEAST_GAMBLE_BY_FAM;
    Object.keys(F).forEach((fam) => assert.ok(!F[fam].tell,
        `${fam} 那一行挂上了 tell="${F[fam].tell}"：一族共用一个签名，等于把这一族每张脸都变成背得下来的`));
    const AQUA = Object.keys(M.BEAST_KINDS).filter((k) => M.BEAST_KINDS[k].aquatic);
    assert.ok(AQUA.length >= 3, `水栖那一族现读只有 ${AQUA.length} 枚：下面那条「只能靠猜」的尺成了空转`);
    AQUA.forEach((k) => assert.strictEqual(M.gambleTell(k), null,
        `${k} 是水栖那一族却问得出签名：那句「你踩不到我这一片，那就只能靠猜」成了谎话`));
    assert.match(F.aquatic.ask, /只能靠猜/, "水栖那句邀局里的「只能靠猜」被改掉了：这一族到底有没有签名，话皮与名册各说各话");
    /* 没上桌的脸一律问不到签名；上桌的两种问法（逐枚／族回退）都只许读表里那一栏 */
    assert.strictEqual(M.gambleTell("no_such_beast"), null, "查无此脸也返回点东西：inviteGamble 那一处的判空成了摆设");
    Object.keys(G).forEach((k) => assert.strictEqual(M.gambleTell(k), G[k].tell || null,
        `${k} 的 gambleTell 与表里那一行对不上：读点自己改了值`));
    Object.keys(F).forEach((fam) => {
        const via = Object.keys(M.BEAST_KINDS).filter((key) =>
            M.beastFam(M.BEAST_KINDS[key]) === fam && !M.BEAST_KINDS[key].flee)[0];
        if (via) assert.strictEqual(M.gambleTell(via), F[fam].tell || null,
            `${via} 走族行问出的 tell 与族行那一栏不一致：两级查找为签名另开了一份账`);
    });
});

test("✊ 界兽猜拳的四槽话皮：ask/win/lose/draw 全齐，占位符只许用 gamemap 那两个调用方填得到的键", () => {
    const G = M.BEAST_GAMBLE;
    const SLOTS = ["ask", "win", "lose", "draw"];
    const ph = (t) => (String(t).match(/\{\w+\}/g) || []).map((s) => s.slice(1, -1));
    /* 跨文件尺：两个调用方各往第三个实参上挂了什么键，从 gamemap 源码现读（同 👀 蹲看那条的口径），
       不把 {label}/{cells} 抄成第二份——抄的那份改了没人红，正是要拦的事 */
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    const at = src.indexOf("function inviteGamble");
    const mid = src.indexOf("function answerBeastGamble", at);
    const end = src.indexOf("function ecoScene", mid);
    assert.ok(at > 0 && mid > at && end > mid, "inviteGamble / answerBeastGamble 的函数体找不齐：这条尺会一路空转成绿");
    const argKeys = (body, name) => {
        const m = /M\.gambleLine\([\s\S]*?\{\s*([^{}]*?)\s*\}\s*\)/.exec(body);
        assert.ok(m, `${name} 里读不到 M.gambleLine 的填充对象：调用方换了写法，这里量不到它填的键`);
        return new Set(m[1].split(",").map((p) => p.split(":")[0].trim()).filter(Boolean));
    };
    const INVITE = argKeys(src.slice(at, mid), "inviteGamble");
    const ANSWER = argKeys(src.slice(mid, end), "answerBeastGamble");
    assert.ok(INVITE.size >= 1 && ANSWER.size >= 1, `两个调用方挂的键是空的（${INVITE.size}/${ANSWER.size}）：读法失效，下面的尺已量不到`);
    const seen = {};
    const ROWS = gambleRows();
    const famRows = ROWS.filter((r) => r.k.indexOf("族:") === 0).length;
    assert.ok(famRows >= 1,
        `族那一行一张都没有：两级上桌已退化成逐枚点名，水栖那三尾邀不了局`);
    ROWS.forEach(({ k, via, row }) => {
        SLOTS.forEach((slot) => {
            const t = row[slot];
            assert.ok(typeof t === "string" && t.trim().length > 1, `${k} 的 ${slot} 槽缺失或空着：猜完那一手玩家听不到下文`);
            assert.ok(/\{label\}/.test(t), `${k} 的 ${slot} 句没挂 {label}：话皮是每张脸通用的那一层，写死一张脸就成了点名`);
            const need = ph(t);
            need.forEach((p) => assert.ok((slot === "ask" ? INVITE : ANSWER).has(p),
                `${k} 的 ${slot} 句要用 {${p}}，可 gamemap 的 ${slot === "ask" ? "inviteGamble" : "answerBeastGamble"} 从来没挂过它：`
                + "fillProse 不崩，它把整句判废——玩家猜完那一手是一片沉默，而表看起来完全正常"));
            assert.ok(!/[{}]/.test(t.replace(/\{\w+\}/g, "")), `${k} 的 ${slot} 句里有半截占位符`);
            if (seen[t]) assert.fail(`${k} 的 ${slot} 与 ${seen[t]} 逐字相同：四槽各说一手的结果，抄一遍等于少一个反馈`);
            seen[t] = `${k}/${slot}`;
        });
        /* 真填一轮：喂齐必出句、缺任一键必整句作废——「宁可少说不念花括号」这条本身也要有护栏 */
        const V = { label: M.BEAST_KINDS[via].emoji + " " + M.BEAST_KINDS[via].label, cells: 9 };
        SLOTS.forEach((slot) => {
            assert.ok(M.gambleLine(via, slot, V), `${k} 的 ${slot} 全喂齐却出不了句：占位符与调用方的键对不上`);
            ph(row[slot]).forEach((p) => {
                const partial = Object.assign({}, V);
                delete partial[p];
                assert.strictEqual(M.gambleLine(via, slot, partial), null,
                    `${k} 的 ${slot} 少了 ${p} 还照样出声：那一句会把 {${p}} 念给玩家听`);
            });
        });
    });
    /* 读点侧的三扇闲门：没这一槽／没这一兽／没这手赌局，都该安静 */
    const only = Object.keys(G)[0];
    assert.strictEqual(M.gambleLine(only, "peek", { label: "x", cells: 1 }), null, "没那一槽也填得出一句：四槽的槽名册就成了摆设");
    assert.strictEqual(M.gambleLine("crab", "ask", { label: "x", cells: 1 }), null, "不在名单里的物种也答得出邀请");
    assert.strictEqual(M.gambleLine(only, "win", { label: "x" }), null, "win 句没喂 cells 还出声：那一处「{cells}」会直接念给玩家听");
});

/* ---------- 📇 逐枚点名那一级（2026-10-07）：三张小表的静态尺 ----------
   两级查找（物种优先、族回退）落在三处：蹲看（BEAST_SCOUT_BY_KIND）、惊散（BEAST_SPOOK_BY_KIND）、
   同框（BEAST_ECO_BY_PAIR）。族那三张表已由上面几条钉死，这里只管新添的这一级：
   ① 表里不许有一行死字（这一枚脸根本走不到那句／哪一界都不住／那一对永远不同框）；
   ② 只改说法、不加事实（占位符仍须在引擎真挂的那些里，一个数字都不许写死，三个缺口词一律不进）；
   ③ 回退必须保住那一笔账——作废的是那句更细的措辞，不是引擎算好的数。
   真跑（那句到底出不出声、数撞不撞得上）归 map-engine。 */

const PH = (t) => (String(t).match(/\{\w+\}/g) || []).map((s) => s.slice(1, -1));
const GAP_WORDS = Object.keys(M.BARRIER_PROSE).map((t) => M.BARRIER_PROSE[t].gap);
const GM_SRC = () => fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
/* 跨文件尺（与上面 👀 蹲看那条同口径）：scoutProse 往 v 上挂过哪些键——并集，只兜「这个键根本没人填」 */
const SCOUT_FILLED = () => {
    const src = GM_SRC();
    const at = src.indexOf("function scoutProse");
    const end = src.indexOf("function watchBeast", at);
    assert.ok(at > 0 && end > at, "找不到 scoutProse 的函数体：这条尺会一路空转成绿");
    return new Set([...src.slice(at, end).matchAll(/\bv\.(\w+)\s*=|const v = \{\s*(\w+)\s*:/g)].map((m) => m[1] || m[2]));
};
const realmsof = (k) => ZID.filter((z) => M.beastOf(z).some((b) => b.key === k));

test("📇 蹲看的逐枚点名：只改说法不加事实，会躲人的那几只与不注水的物种都不许占一行", () => {
    const K = M.BEAST_SCOUT_BY_KIND;
    assert.ok(K && Object.keys(K).length >= 3,
        `蹲看这一级只有 ${Object.keys(K).length} 行：这一层是给同族的几张脸各换一副说法的，一行都没有就等于没做`);
    assert.strictEqual(typeof M.scoutLineFor, "function", "scoutLineFor 没导出：gamemap 只能裸读表名，两级查找也就没有回退这一说");
    const filled = SCOUT_FILLED();
    const seen = {};
    Object.keys(K).forEach((k) => {
        const b = M.BEAST_KINDS[k];
        assert.ok(b, `${k} 不在物种表里却挂了逐枚点名那一行：这是一张场上永远不会出现的脸`);
        const fam = M.beastFam(b);
        /* 死字尺一：蹲看的第一道闸就是 e.flee——会躲人的那几只一站近就跑，这一行永远念不到 */
        assert.ok(!b.flee, `${k}（${b.label}）flee=${b.flee}：蹲看那道闸先把它拦在外面，逐枚点名的这一行是念不出来的死字`);
        /* 死字尺二：得有哪一界真住着它 */
        assert.ok(realmsof(k).length, `${k} 哪一界都不住：这一行没有对象`);
        const t = K[k];
        assert.notStrictEqual(t, M.BEAST_SCOUT_PROSE[fam],
            `${k} 这一行与 ${fam} 那一行逐字相同：抄一遍不是点名，那一枚脸的说法仍然归族`);
        if (seen[t]) assert.fail(`${k} 与 ${seen[t]} 共用同一行：逐枚点名要的是各说各的，两张脸念同一句就白分了这一级`);
        seen[t] = k;
        const need = PH(t);
        assert.ok(need.indexOf("label") !== -1, `${k} 这一行没挂 label：连是谁在说都没了`);
        need.forEach((p) => assert.ok(filled.has(p),
            `${k} 这一行要用 ${p}，可 scoutProse 从来没往 v 上挂过它：整句被 fillProse 判废，这一级当场退回族`));
        assert.ok(!/\d/.test(t), `${k} 这一行写死了数字：那一个数必须由引擎现读`);
        assert.ok(!/[{}]/.test(t.replace(/\{\w+\}/g, "")), `${k} 这一行里有半截占位符`);
        GAP_WORDS.forEach((g) => assert.ok(t.indexOf(g) === -1,
            `${k} 这一行提了「${g}」：门那句话只归引路的那几只，氛围这一级不替别档材质指路`));
        /* 各说本族那一维（与族那三行同一条尺）：水里的不承诺一步上岸，草上的不提水 */
        if (fam === "aquatic") {
            ["dir", "pdir", "psteps"].forEach((p) => assert.ok(need.indexOf(p) === -1,
                `${k} 是水栖却挂了 ${p}：玩家踩不到水那一步，指方向等于承诺一个不存在的动作`));
        }
        if (fam === "land") assert.ok(t.indexOf("水") === -1, `${k} 是草上那一族却提了水：那一步就是水是 shore 那张脸的差事`);
        if (fam === "shore") assert.ok(need.indexOf("dir") !== -1 || need.indexOf("pdir") !== -1,
            `${k} 是水边那一族却没说往哪一步走：它这张脸的全部内容就是那一步水`);
    });

    /* 回退语义（这一条才是两级查找的正文）： Species 那一行独有的键缺了 → 族那一行照说；
       与族共用的键缺了 → 两级都填不齐，整句作废（不许把花括号念给玩家听） */
    const FULL = { label: "🐢 渚龟", dir: "东", size: 12, shore: 5, depth: 3, haz: 0, next: "n", fish: "f", pdir: "南", psteps: 33, pcells: 10 };
    /* 至少一行得多挂一枚只属于自己的键（现读：只有 🐢 那一行有 pdir/psteps/pcells）——
       一行都没有的话，下面那条「缺自己那行的键必回退族」的尺就没有对象，两级查找退化成一级 */
    const ownKeys = (k) => PH(K[k]).filter((p) => PH(M.BEAST_SCOUT_PROSE[M.beastFam(M.BEAST_KINDS[k])]).indexOf(p) === -1);
    assert.ok(Object.keys(K).some(ownKeys),
        "逐枚点名这一级一行都没多出自己独有的键：那就只是换个说法，回退那条链在测里没对象（至少要有一枚界兽报的是族那一行没有的那笔账）");
    Object.keys(K).forEach((k) => {
        const fam = M.beastFam(M.BEAST_KINDS[k]);
        const famNeed = PH(M.BEAST_SCOUT_PROSE[fam]);
        const own = ownKeys(k);
        const shared = PH(K[k]).filter((p) => famNeed.indexOf(p) !== -1);
        own.forEach((p) => {
            const partial = Object.assign({}, FULL);
            delete partial[p];
            const got = M.scoutLineFor(k, fam, partial);
            assert.ok(got && got === M.scoutLine(fam, partial),
                `${k} 缺了自己那行独有的 ${p} 之后${got ? "回退到的不是族那一行" : "整段闭嘴了"}：作废的该是那句更细的说法，不是引擎算好的那笔账（${fam} 那一行并不缺 ${p}）`);
        });
        shared.forEach((p) => {
            const partial = Object.assign({}, FULL);
            delete partial[p];
            assert.strictEqual(M.scoutLineFor(k, fam, partial), null,
                `${k} 与族那两行都缺 ${p} 还照样出声：那一句会把 {${p}} 念给玩家听`);
        });
        assert.notStrictEqual(M.scoutLineFor(k, fam, FULL), M.scoutLine(fam, FULL),
            `${k} 全喂齐却仍念族那一行：逐枚点名这一级被读点旁路了`);
    });
    /* 没点名的物种走族那一行；族那一行也喂不齐时两级都得闭嘴 */
    const landFam = PH(M.BEAST_SCOUT_PROSE.land);
    const unlabeled = Object.assign({}, FULL);
    delete unlabeled[landFam[0]];
    assert.strictEqual(M.scoutLineFor("sparrow", "land", unlabeled), null, "族那一行缺了键还出声：回退不是念花括号的另一条路");
    assert.strictEqual(M.scoutLineFor("no_such_beast", "shore", FULL), M.scoutLine("shore", FULL),
        "没点名的物种连族那一行都读不到：三级之外不该有第四种脾气");
});

test("📇 惊散那一句的逐枚点名：只许点会躲人的那几只，嘴里那个数就是它自己的户口账", () => {
    const S = M.BEAST_SPOOK_BY_KIND;
    assert.ok(S && Object.keys(S).length >= 1, "惊散这一级是空的：🦉 那句灯数在表里没有名字");
    assert.strictEqual(typeof M.spookLine, "function", "spookLine 没导出：gamemap 只能裸读表名");
    /* 跨文件尺：speakBeast 往第三个实参上挂了哪些键（与猜拳那两个调用方同口径） */
    const src = GM_SRC();
    const m = /M\.spookLine\([\s\S]*?\{\s*([^{}]*?)\s*\}\s*\)/.exec(src);
    assert.ok(m, "speakBeast 里读不到 M.spookLine 的填充对象：调用方换了写法，下面的尺已经量不到");
    const filled = new Set(m[1].split(",").map((p) => p.split(":")[0].trim()).filter(Boolean));
    assert.ok(filled.size >= 1, "spookLine 的填充对象是空的：这一级永远填不齐");
    Object.keys(S).forEach((k) => {
        const b = M.BEAST_KINDS[k];
        assert.ok(b, `${k} 不在物种表里：这一行没有对象`);
        /* 与蹲看那一级正好相反：惊散这句只有会躲人的那几只走得到（不让开的那只永远听不到这一句） */
        assert.strictEqual(b.flee, true,
            `${k}（${b.label}）flee=${b.flee}：它不让开，玩家贴脸也走不到惊散那一句，这一行是念不出来的死字`);
        assert.ok(realmsof(k).length, `${k} 哪一界都不住：这一行没有对象`);
        const t = S[k];
        const need = PH(t);
        assert.ok(need.length, `${k} 这一行没有占位符：逐枚点名那一级多出来的必须是一个引擎现读的数，不是又一句通用台词`);
        need.forEach((p) => assert.ok(filled.has(p),
            `${k} 这一行要用 ${p}，可 speakBeast 从来没挂过它：fillProse 把整句判废，那句兜底的通用话会一直盖着它`));
        assert.ok(!/\d/.test(t), `${k} 这一行写死了数字：那一个数必须由引擎现读`);
        GAP_WORDS.forEach((g) => assert.ok(t.indexOf(g) === -1, `${k} 这一行提了「${g}」：惊散那一句不替别档材质指门`));
    });
    /* 不让开的那几只一律不许上榜（从物种表现推，不点名写死谁） */
    const CALM = Object.keys(M.BEAST_KINDS).filter((k) => !M.BEAST_KINDS[k].flee);
    assert.ok(CALM.length >= 1, "物种表里没有一只不让开的：上面那条反护栏成了空转");
    CALM.forEach((k) => assert.ok(!(k in S), `${k}（${M.BEAST_KINDS[k].label}）不让开却挂了惊散那句：玩家永远走不到这一句`));
    /* 兜底那半句必须还在源码里：数拿不到时这句要接得住，否则 🦉 从「不收费」那一整句里消失 */
    assert.ok(/它一直站的那一格不收费/.test(src),
        "speakBeast 里的兜底那半句没了：spookLine 判废时这一格连一句「不收费」都听不到");
    /* 没点名的物种、以及没数可报时，都该安静（由调用方回退通用那半句） */
    const n = M.darkPerLamp("ox");
    assert.ok(M.spookLine("owl", { cells: n }).indexOf(String(n)) !== -1,
        "把 darkPerLamp 喂进去了，那一句里却没有这个数：嘴里报的与户口算的不是同一笔");
    assert.strictEqual(M.spookLine("owl", { cells: null }), null, "灯数为 0 的那一界也照样出声：那句「摊得到 null 格的黑」是编出来的账");
    assert.strictEqual(M.spookLine("cat", { cells: n }), null, "没点名的物种也念得出这一句：逐枚点名那一级成了通用台词");
});

test("🌺 同框的逐对点名：每一对都得真能在同一界凑出来，补的正是族那三行漏下的同族档", () => {
    const P = M.BEAST_ECO_BY_PAIR;
    assert.ok(P && Object.keys(P).length >= 9,
        `同框这一级只有 ${Object.keys(P).length} 行：族那三行管跨族，同族那一档全靠这一级补；而 2026-10-08 作者拍的那 4~6 对「有戏的」也在这儿，退到八行以下就是被删回去了`);
    /* 这里量的是"行数有没有被人删没"；「有没有死行」（同界同住、却 96 片一片都凑不进）不归这一条——
       那张尺量的是名册，量不到落点，判据在 map-engine「🌺 同框不是摆设」末尾那一手。 */
    assert.strictEqual(typeof M.ecoPairLine, "function", "ecoPairLine 没导出：gamemap 只能裸读表名");
    const V = { a: "🦌 獐", b: "🐸 石蟾" };
    const seen = {};
    Object.keys(P).forEach((pair) => {
        const parts = pair.split("+");
        assert.strictEqual(parts.length, 2, `${pair} 不是两个物种键的一对：读点排序后永远查不到`);
        assert.strictEqual(parts.slice().sort().join("+"), pair,
            `${pair} 的键没按物种键排好序：ecoPairLine 把传进来的一对排完序再去查，这一行就成了查不到的死字`);
        const [ka, kb] = parts;
        [ka, kb].forEach((k) => assert.ok(M.BEAST_KINDS[k], `${pair} 里的 ${k} 不在物种表：这张脸场上不会出现`));
        /* 这一级只补同族那一档：跨族那三对族表里本来就有，挂在这儿等于把族那一行遮掉 */
        assert.strictEqual(M.beastFam(M.BEAST_KINDS[ka]), M.beastFam(M.BEAST_KINDS[kb]),
            `${pair} 跨了两族：跨族那三行族表本来就管，这一级补的是同族凑近那一段——挂在这儿会遮掉族那一行`);
        /* 死字尺：这一对必须在同一界同住过。2026-10-07 实测抓到过两对（灰雀在未羊／辰龙被额度让给夜枭）
           永远不同框——名册账从这一行查是查不出来的，只有拿 beastOf 现算才露形 */
        const together = ZID.filter((z) => {
            const ks = M.beastOf(z).map((b) => b.key);
            return ks.indexOf(ka) !== -1 && ks.indexOf(kb) !== -1;
        });
        assert.ok(together.length >= 1,
            `${ka}+${kb} 在十二界里凑不出一对（各自住的界：${realmsof(ka).join("/") || "无"} 与 ${realmsof(kb).join("/") || "无"}）：这是一段永远演不出来的演出`);
        const row = P[pair];
        assert.ok(row && row.line, `${pair} 那一行没有话皮`);
        assert.ok(/\{a\}/.test(row.line) && /\{b\}/.test(row.line), `${pair} 那条没同时点到两枚脸的名：只说一句旁白，玩家不知道演的到底是谁和谁`);
        assert.ok(!/\d/.test(row.line), `${pair} 那条里有数字：这一段是氛围，不报账`);
        const moves = row.line.match(/让开|跑开|逃跑|惊散|溜走|躲开|挪|凑近一步/);
        assert.ok(!moves, `${pair} 那条写了「${moves && moves[0]}」：同框那一段不改走位，玩家照着这句话让位就落空了`);
        GAP_WORDS.forEach((g) => assert.ok(row.line.indexOf(g) === -1, `${pair} 那条提了「${g}」：氛围那一段不替谁指门`));
        assert.ok(/^#[0-9a-f]{6}$/.test(String(row.fx)), `${pair} 的涟漪色不是 #rrggbb：${row.fx}`);
        if (seen[row.line]) assert.fail(`${pair} 与 ${seen[row.line]} 逐字相同`);
        seen[row.line] = pair;
        Object.keys(M.BEAST_ECO_PROSE).forEach((fp) => assert.notStrictEqual(row.line, M.BEAST_ECO_PROSE[fp].line,
            `${pair} 与族那一行 ${fp} 逐字相同：这一级是来点名两张脸的，抄一句就算没补`));
    });
    /* 读点语义：两个方向查到同一行；没这一对／没喂名字都该安静，由调用方回退族对 */
    const one = M.ecoPairLine("toad", "deer", V), two = M.ecoPairLine("deer", "toad", V);
    assert.ok(one && two && one.line === two.line, "物种对调了个顺序就查不到那一行：调用方排好序再问，读点这一头必须同样认");
    assert.ok(/🦌 獐/.test(one.line) && /🐸 石蟾/.test(one.line), `${one.line}：{a}{b} 没落在排好序的那两张脸上`);
    assert.strictEqual(M.ecoPairLine("cat", "owl", V), null, "表里没有的这一对也填得出一句：回退族对那一步就成了摆设");
    assert.strictEqual(M.ecoPairLine("deer", "toad", {}), null, "没喂两枚脸的名字还出声：那一句会把花括号念给玩家听");
    assert.strictEqual(M.ecoLine("land", "land", V), null,
        "族那三行被这一级顺手补上了 land+land：作者钉的那句「同族凑近不是信号」改口了，而这一档本该只逐枚点名");
});

test("✊ 彩头改由各行自己声明：prize 指着 layBeasts 真算出来的那个字段，stake 是不经填话皮的原话", () => {
    assert.strictEqual(typeof M.gamblePrize, "function", "gamblePrize 没导出：邀局那道闸只能硬读某一个字段，第二枚一上榜就成了别人的账");
    assert.strictEqual(typeof M.gambleStake, "function", "gambleStake 没导出：弹窗里那句彩头说明只能写死在 gamemap");
    const src = GM_SRC();
    const ROWS = gambleRows();
    const fields = new Set();
    ROWS.forEach(({ k, via, row }) => {
        const f = row.prize;
        assert.ok(typeof f === "string" && /^\w+$/.test(f), `${k} 没声明 prize，或声明的不像一个字段名（${f}）：这一手的彩头没有出处`);
        assert.ok(new RegExp("map\\." + f + "\\s*(=|\\+\\+)").test(src),
            `${k} 声明的彩头字段 ${f} 在 gamemap 里从来没被赋过值：beastPrize 只会拿到 undefined，邀局那道闸从此永远不开口，而表看起来完全正常`);
        fields.add(f);
        assert.strictEqual(M.gamblePrize(via), f, `${k} 声明的 prize 与读点问到的不是同一个：读点另有一份账`);
        /* stake 是直接拼进弹窗文案的原话，不经过 fillProse：花括号与数字都会原样念出来 */
        const s = row.stake;
        assert.ok(typeof s === "string" && s.length >= 8, `${k} 的 stake 缺失或只有一句占位：玩家不知道赢的那一句报的是哪一本账`);
        assert.ok(!/[{}]/.test(s), `${k} 的 stake 里有花括号：这一句不经 fillProse，直接拼进弹窗，玩家会看见 {cells}`);
        assert.ok(!/\d/.test(s), `${k} 的 stake 里写死了数字：彩头那一个数必须由引擎现读`);
        assert.strictEqual(M.gambleStake(via), s, `${k} 的 stake 与读点问到的不是同一句`);
    });
    assert.strictEqual(fields.size, ROWS.length,
        "两行赌局的彩头指向同一个字段：那一句「这一界的……总账」有一行是借来的，玩家照着另一本账去数就落空");
    const stakes = ROWS.map((r) => r.row.stake);
    assert.strictEqual(new Set(stakes).size, stakes.length, "各家的彩头说明逐字相同：各家各话这一条没落地");
    assert.strictEqual(M.gamblePrize("no_such_beast"), null, "没这一手赌局的物种也返回了字段名：判空那道闸成了摆设");
    assert.strictEqual(M.gambleStake("no_such_beast"), null, "同上，stake 这一头也得判空");
    /* 引擎这一层不许认识字段名：几个彩头字段只许出现在建图时的赋值处，读的一路一律走 gamblePrize。
       先把注释剥掉——注释里提字段名是给下一个读代码的人看的，不是代码在硬读。
       字段名从表里现读，不写死 seats 那一种后缀：水栖那一行报的是 fishPonds，认后缀就漏了它 */
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const hits = code.split(/\r?\n/).filter((l) => [...fields].some((f) => l.includes("map." + f)));
    assert.ok(hits.length >= fields.size, `gamemap 里只剩 ${hits.length} 行代码提到彩头字段：赋值那几行不见了，上面的 prize 尺就成了空转`);
    hits.forEach((l) => assert.ok(/^\s*map\.\w+\s*(=[^=]|\+\+)/.test(l.trim()),
        `gamemap 里出现了读彩头字段的代码（${l.trim().slice(0, 60)}）：闸门这一层只许问 gamblePrize，硬读字段名就是给下一枚界兽埋坑`));
    const bp = src.slice(src.indexOf("function beastPrize"), src.indexOf("function inviteGamble"));
    assert.ok(/M\.gamblePrize/.test(bp) && /S\.map\[/.test(bp),
        `beastPrize 没走「声明→按名取值」这一圈（${bp.trim().slice(0, 80)}）：彩头字段又变成硬读的了`);
});

test("📐 每盏灯摊到的黑：测试按幅面÷盏数独立重算一遍，有枭那几界与没枭那几界被同一条线分开", () => {
    /* 逐界独立重算：🦉 嘴里报的那一个数与 owlHere 判的那一个数，两头都撞测试自己算的这把尺 */
    ZID.forEach((zid) => {
        const s = M.sizeOf(zid), lamp = M.budgetFor(zid).lamp;
        const want = lamp > 0 ? Math.floor(s.w * s.h / lamp) : 0;
        assert.strictEqual(M.darkPerLamp(zid), want,
            `${zid} 的暗度：现读幅面 ${s.w}×${s.h}、灯 ${lamp} 盏算出来是 ${want}，M.darkPerLamp 却给 ${M.darkPerLamp(zid)}：那句「摊得到几格的黑」成了另立的一本账`);
    });
    const WITH = ZID.filter((zid) => M.beastOf(zid).some((b) => b.key === "owl"));
    const WITHOUT = ZID.filter((zid) => WITH.indexOf(zid) === -1);
    assert.ok(WITH.length >= 1 && WITHOUT.length >= 1,
        `有枭 ${WITH.length} 界／没枭 ${WITHOUT.length} 界：两侧缺一侧，下面那条分界线就没有对象`);
    const lo = Math.min.apply(null, WITH.map((z) => M.darkPerLamp(z)));
    const hi = Math.max.apply(null, WITHOUT.map((z) => M.darkPerLamp(z)));
    assert.ok(lo > hi,
        `每盏灯摊到的黑分不开两侧：有枭那几界最少 ${lo}，没枭的最多 ${hi}。🦉 报给玩家的数与它自己的户口判据必须同一条线，否则它嘴里那句「灯照不满我才啼」在这一界是假的`);
    /* 这一枚脸只在暗的那几界落户——名册里那位枭不许被写进亮界的行嘴里 */
    WITHOUT.forEach((zid) => assert.ok(!M.beastOf(zid).some((b) => b.key === "owl"),
        `${zid} 摊到 ${M.darkPerLamp(zid)} 格的黑（线 ${hi} 以下）却让 🦉 落了户：那句「灯照不满我才啼」当场是假的`));
});


/* =========================================================
 * 🤝 扎堆守藏：社会性档位户口册 + 生成合法性
 * ========================================================= */
test("🤝 社会性三档对作者的裁定：鸡在群居侧，虎龙独居", () => {
    const greg = ["rat", "rabbit", "sheep", "monkey", "chicken"];
    const flex = ["ox", "snake", "horse", "dog", "pig"];
    const solit = ["tiger", "dragon"];
    greg.forEach((z) => assert.strictEqual(M.packTierOf(z), "gregarious", `${z} 是群居档（作者亲裁：鸡也是群居的）`));
    flex.forEach((z) => assert.strictEqual(M.packTierOf(z), "flexible", `${z} 是可群可独档`));
    solit.forEach((z) => assert.strictEqual(M.packTierOf(z), "solitary", `${z} 独居：永不随机扎堆`));
    assert.strictEqual(Object.keys(M.PACK_TIER).length, 12, "户口册漏了章：漏名等于默认独居，加群会静默失效");
    assert.strictEqual(M.packTierOf("wyrm"), "solitary", "没在册的生肖默认独居：新界加群是点头的动作，不是漏配表的默认收益");
});

test("🤝 环位几何与价码：箱笼居中四正位各隔两格，奖励四栏在封顶之内、不带灯", () => {
    M.PACK_RING.forEach(([dx, dy]) => {
        assert.strictEqual(Math.abs(dx) + Math.abs(dy), 2, "环位不在四正位两格：对角走近会先踩上箱笼而不是守卫");
        assert.ok(dx === 0 || dy === 0, "环位站到了斜角：圈会挤成半圆");
    });
    const r = M.PACK_REWARD, cap = M.REWARD_CAP;
    assert.strictEqual(r.healPercent, 0.5);
    assert.strictEqual(r.manaPercent, 0.5);
    assert.strictEqual(r.atkPercent, 0.08);
    assert.strictEqual(r.defPercent, 0.08);
    assert.ok(!Object.keys(r).some((k) => /^lamp/i.test(k)), "灯栏混进守藏奖励：LAMP_CAP、🏮 文案与视野半径三本账都会跟着假");
    Object.keys(cap).forEach((k) => {
        if (r[k] !== undefined && typeof cap[k] === "number" && /Percent$/.test(k)) {
            assert.ok(r[k] <= cap[k], `${k}=${r[k]} 顶穿 REWARD_CAP(${cap[k]})：scaleReward 会悄悄削掉这一栏，帮助文案上的数就成了假的`);
        }
    });
});

test("🤝 生成合法性矩阵：档定群数、圈数封顶、成员是共享模板号的非唯一壳", () => {
    const CYC = 8;
    ZID.forEach((zid) => {
        const habit = M.packTierOf(zid);
        for (let c = 0; c < CYC; c++) {
            const m = M.generate(zid, c);
            const caches = m.entities.filter((e) => e.kind === "cache");
            const members = m.entities.filter((e) => e.kind === "enemy" && e.pack !== undefined);
            assert.strictEqual(m.stat.packs, caches.length, `${zid}#${c} stat.packs 与实摆群数对不上`);
            if (habit === "solitary" && zid !== "dragon") {
                assert.strictEqual(caches.length, 0, `${zid} 独居档却扎了堆：那一句「山岗上没人替他守藏」成了假话`);
                continue;
            }
            if (zid === "dragon") assert.strictEqual(caches.length, 1, "终章的环宫守环固定一环：不摇骰子，也不许摇出两环");
            if (habit === "gregarious") assert.strictEqual(caches.length, 2, `${zid} 群居档每片区域摆 2 群`);
            assert.ok(caches.length <= 2, `${zid}#${c} 群数越了封顶`);
            caches.forEach((ca) => {
                assert.ok(typeof ca.pack === "string" && ca.pack !== "", `箱笼 ${ca.id} 的圈号必须是字符串：数字 0 在引擎里是假的「没有圈号」`);
                assert.ok(M.canWalk(m.grid, ca.x, ca.y), `${zid}#${c} 箱笼落在走不过去的格上`);
                assert.ok(Math.abs(ca.x - m.spawn.x) + Math.abs(ca.y - m.spawn.y) >= 5, "一圈五件东西站在出生点脚边：那不叫扎堆，叫堵门");
                assert.deepStrictEqual(Object.keys(ca.reward).sort(), Object.keys(M.PACK_REWARD).sort(), `箱笼 ${ca.id} 的奖励栏与 PACK_REWARD 不同源`);
                const mem = members.filter((e) => e.pack === ca.pack);
                const hi = habit === "gregarious" ? M.PACK_SIZES.gregarious[1] : habit === "flexible" ? M.PACK_SIZES.flexible[1] : M.PACK_SIZES.throne[1];
                assert.ok(mem.length >= 2 && mem.length <= hi, `${zid}#${c} 一圈 ${mem.length} 只，越出 2~${hi}`);
                if (zid === "dragon") assert.ok(mem.length >= 3, "环宫守环至少三只：宫门口的仪仗稀稀拉拉两站不成环");
                assert.strictEqual(mem.filter((e) => e.packLead).length, 1, `箱笼 ${ca.id} 的领头必须恰好一位：搭话那三秒点名只认这一位`);
                mem.forEach((mm, i) => {
                    assert.ok(M.canWalk(m.grid, mm.x, mm.y), `${mm.id} 落在走不过去的格上`);
                    assert.ok(Math.abs(mm.x - m.spawn.x) + Math.abs(mm.y - m.spawn.y) >= 3, `${mm.id} 贴着出生点`);
                    assert.strictEqual(Math.abs(mm.x - ca.x) + Math.abs(mm.y - ca.y), 2, `${mm.id} 不在箱笼的四正位两格上`);
                    assert.strictEqual(mm.enemyId, zid + "_" + mm.tier, "成员壳号必须走 zid_档 共享模板：挂独立号等于给 data.json 凭空加脸");
                    assert.ok(!mm.unique, `${mm.id} 是 unique：第一只阵亡会把整圈同族从 deadUniques 里一起判死`);
                    assert.ok(ENEMY_IDS.has(mm.enemyId), `${mm.enemyId} 在 data.json 里没有这张脸`);
                    assert.strictEqual(mm.packLead, i === mem.findIndex((x) => x.packLead), "领头判定与点名次序脱节");
                    if (zid === "dragon") assert.strictEqual(mm.tier, "demon", "宫门前站的是妖档：杂兵撑不起终章的仪仗");
                });
            });
            const ids = m.entities.map((e) => e.id);
            assert.strictEqual(new Set(ids).size, ids.length, "id 撞了：cleared/opened 账会指到别的东西上");
        }
    });
});

test("🤝 独立骰子与确定性：扎堆不碰主流 rng，同界同轮两次生成逐字相同", () => {
    ["rat", "ox", "dragon"].forEach((zid) => {
        for (let c = 0; c < 3; c++) {
            assert.strictEqual(JSON.stringify(M.generate(zid, c)), JSON.stringify(M.generate(zid, c)),
                `${zid}#${c} 两次生成不一致：主流骰子或独立 prng 里混进了时基`);
        }
    });
    /* 群与圈成员都排在全部既有布点之后入列：既有实体的 id 序列不许因为扎堆后移 */
    const m = M.generate("rat");
    const base = m.entities.filter((e) => e.kind !== "cache" && e.pack === undefined);
    base.forEach((e, i) => assert.ok(!/^(pack\d+|pk\d+_\d+)$/.test(e.id),
        `既有实体 ${e.id} 位上站着扎堆的东西：布点次序被插队了`));
});

test("🤝 台词表：三档五句齐全，占位符只有 label/ring/follow 三枚且替换后不带花括号", () => {
    const keys = ["talk", "ask", "win", "lose", "draw"];
    const vars = { label: "普通老鼠", ring: 3, follow: 2 };
    ["gregarious", "flexible", "throne"].forEach((habit) => {
        keys.forEach((k) => {
            assert.ok((M.PACK_LINES[habit] || {})[k], `${habit}.${k} 缺行`);
            const s = M.packLine(habit, k, vars);
            assert.ok(!/[{}]/.test(s), `${habit}.${k} 替换后仍剩花括号：弹窗/日志里玩家会看见半截 {…}`);
            assert.ok(s.length > 4, `${habit}.${k} 空转`);
        });
    });
    const t = M.packLine("gregarious", "talk", vars);
    assert.ok(t.includes("普通老鼠") && t.includes("3"), "占位符没被真的换上");
});

test("🕸️ 诱饵伏击：后半场六界各一枚固定 id，不压任何实体且可复现", () => {
    const WITH_TRAP = ["monkey", "chicken", "dog", "pig", "tiger", "dragon"];
    assert.deepStrictEqual(Object.keys(M.TRAP_CHAPTERS), WITH_TRAP, "诱饵只在后半场六界，且按章序入表");
    WITH_TRAP.forEach((zid) => {
        const cfg = M.trapOf(zid);
        assert.ok(cfg && cfg.name && cfg.glyph && cfg.line, `${zid} 的饵缺脸或缺那句踩响的话`);
        assert.ok(cfg.line.length > 30, `${zid} 的踩响文案太短，读起来不像一个桥段`);
    });
    assert.strictEqual(new Set(WITH_TRAP.map((zid) => M.trapOf(zid).line)).size, WITH_TRAP.length, "六界的饵共用一句话：换皮不算桥段");
    assert.strictEqual(new Set(WITH_TRAP.map((zid) => M.trapOf(zid).name)).size, WITH_TRAP.length, "六界的饵共用一个名字");
    assert.strictEqual(M.trapOf("rat"), null, "前半场不该有诱饵");

    ZID.forEach((zid) => {
        for (let c = 0; c < 3; c++) {
            const m = M.generate(zid, c);
            const traps = m.entities.filter((e) => e.kind === "trap");
            if (!WITH_TRAP.includes(zid)) {
                assert.strictEqual(traps.length, 0, `${zid}#${c} 不该有诱饵`);
                continue;
            }
            assert.strictEqual(traps.length, 1, `${zid}#${c} 应有且只有一枚诱饵`);
            const t = traps[0];
            assert.strictEqual(t.id, "trap", "诱饵 id 必须固定：去重走既有 cleared 账，不许新增存档字段");
            assert.strictEqual(t.enemyId, zid + "_normal", "围击的底子必须是本章真实存在的模板号");
            assert.strictEqual(t.glyph, M.trapOf(zid).glyph);
            assert.deepStrictEqual(t.reward, M.TRAP_REWARD, "诱饵奖励与表不同源");
            assert.ok(M.canWalk(m.grid, t.x, t.y), `${zid}#${c} 的诱饵落在走不过去的格上`);
            assert.ok(Math.abs(t.x - m.spawn.x) + Math.abs(t.y - m.spawn.y) >= 5, `${zid}#${c} 的诱饵贴着出生点`);
            const near = Math.min(...m.entities
                .filter((e) => e !== t && Number.isFinite(e.x))
                .map((e) => Math.abs(e.x - t.x) + Math.abs(e.y - t.y)));
            assert.ok(near >= 2, `${zid}#${c} 的诱饵与别的实体同格或贴脸（最近 ${near} 格）`);
            assert.strictEqual(m.entities[m.entities.length - 1], t, `${zid}#${c} 的诱饵不是最后入列：既有 id 序列会漂`);
            assert.strictEqual(JSON.stringify(M.generate(zid, c)), JSON.stringify(m),
                `${zid}#${c} 两次生成不一致：诱饵混进了时基或主流骰子`);
        }
    });
});
/* ---------- 🧭 罗盘匠：小地图那件道具唯一的来路（2026-10-28）----------
   他借用村民的 kind:"npc"（同一套搭话圈、沉默与 💬 牌），却挂自己的 id 与 giver 栏：
   罗盘到手之前每界都在路上，到手之后整段跳过——同一张图逐格退回没有他的样子。
   这里只锁生成器这一侧：件数、可达、不贴脸、确定性、以及「到手之后他真的不再上路」。 */
test("🧭 罗盘匠：到手前每界都会上路且可达、不贴脸；到手后不再出现、同界生成逐字相同", () => {
    const givers = (m) => m.entities.filter((e) => e.kind === "npc" && e.giver === "compass");
    try {
        M.setCompassOwned(false);
        ZID.forEach((zid) => {
            for (let c = 0; c < 3; c++) {
                const m = M.generate(zid, c);
                const gs = givers(m);
                /* 恰好一位：小地图是道具，「初始不获得」的另一半是「每一界都遇得上」——
                   某一界一片遇不上，玩家会以为这功能坏了而不是还没赢 */
                assert.strictEqual(gs.length, 1, `${zid}#${c} 路上该恰好一位罗盘匠`);
                const reach = reachable(m.grid, m.spawn);
                gs.forEach((g) => {
                    assert.strictEqual(g.id, "compassman", "罗盘匠的 id 必须固定：他要靠这一句在 entView 里换脸");
                    assert.ok(reach.has(g.y * m.width + g.x), `${zid}#${c} 罗盘匠落在走不到的格上`);
                    assert.ok(Math.abs(g.x - m.spawn.x) + Math.abs(g.y - m.spawn.y) >= 3, `${zid}#${c} 罗盘匠贴着出生点`);
                });
                assert.strictEqual(JSON.stringify(M.generate(zid, c)), JSON.stringify(m),
                    `${zid}#${c} 两次生成不一致：罗盘匠混进了时基或主流骰子`);
            }
        });
        /* 到手之后：同一界再生成，他一个都不许有（地图逐格回到今天的样子），且两次生成仍逐字相同 */
        M.setCompassOwned(true);
        ZID.forEach((zid) => {
            const m = M.generate(zid, 0);
            assert.strictEqual(givers(m).length, 0, `${zid} 罗盘到手了，罗盘匠还上路摆盘`);
            assert.strictEqual(JSON.stringify(M.generate(zid, 0)), JSON.stringify(m),
                `${zid} 到手态两次生成不一致`);
        });
    } finally {
        M.setCompassOwned(false);   /* 生成器是全局状态：漏出去，后面每一条都在「已到手」的图上跑 */
    }
});
/* ---------- 🌫 替人指路那一句的话皮（2026-10-24 点灯；2026-10-25 补指箱）----------
   与 🐾 跟一段路那四句同一条尺：表只管形状与接线，真跑（坐标、方位、步数、回来）在 map-engine。
   少喂一件占位符，fillProse 就整句判废——玩家只看见一只蟾蜍跑到脚边又走开，一个字没听到。 */
test("🌫 指路那两句：label／dir／steps 三件喂齐才出声，灯与箱子各一槽、方位与步数都由引擎现读", () => {
    const T = M.BEAST_LAMP_PROSE;
    assert.ok(T && typeof T === "object", "BEAST_LAMP_PROSE 没导出：这一句无处可取");
    assert.deepStrictEqual(Object.keys(T).sort(), ["ask", "chest"],
        "指路的话皮只有两槽（没灯报灯／灯捡完报箱）：多一槽就是多一个没人念的死字");
    const ph = (t) => (String(t).match(/\{\w+\}/g) || []).map((s) => s.slice(1, -1));
    const V = { label: "🐸 石蟾", dir: "西南", steps: 3 };
    ["ask", "chest"].forEach((slot) => {
        assert.deepStrictEqual(ph(T[slot]).sort(), ["dir", "label", "steps"],
            `${slot} 那句的占位符不是 label／dir／steps 这三件：少一件就是引擎喂不出来的那一件`);
        assert.ok(!/\d/.test(T[slot]), `${slot} 那句里写死了数字：步数必须由 sayLampWord 现读曼哈顿距离`);
        assert.ok(!/[{}]/.test(T[slot].replace(/\{\w+\}/g, "")), `${slot} 那句里有半截占位符`);
        const said = M.lampLine(slot, V);
        assert.ok(said, `${slot} 三件喂齐却出不了句：fillProse 与表对不上`);
        assert.ok(said.indexOf("石蟾") !== -1 && said.indexOf("西南") !== -1 && said.indexOf("3") !== -1,
            `${slot} 那句没把谁、往哪、几步都念出来：` + said);
        assert.strictEqual(M.lampLine(slot, { label: "🐸 石蟾", dir: "西南" }), null, `${slot} 缺 steps 还照样出声`);
        assert.strictEqual(M.lampLine(slot, { label: "🐸 石蟾", steps: 3 }), null, `${slot} 缺 dir 还照样出声`);
        assert.strictEqual(M.lampLine(slot, { dir: "西南", steps: 3 }), null, `${slot} 缺 label 还照样出声：那句不知道是谁在说话`);
    });
    assert.ok(T.chest.indexOf("箱子") !== -1, "指箱那一槽没提箱子：玩家会照着去捡一盏并不存在的灯");
    assert.strictEqual(M.lampLine("no_such_slot", V), null, "不存在的槽也填得出一句");

    /* 接线：两句都只由 sayLampWord 念，目标先灯后箱，三件全从现读的真值来（方位=dirWord，步数=曼哈顿） */
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    assert.ok(/const lamp = nearestLamp\(\), chest = lamp \? null : nearestChest\(\);/.test(src),
        "目标不是「先灯后箱」：灯还亮着却去报箱子，或者灯捡完了不肯改报箱子");
    assert.ok(/const target = lamp \|\| chest;[\s\S]{0,120}if \(!target\) return;/.test(src),
        "场上没有灯也没有箱子还往下算：指一样不存在的东西比沉默更坏");
    assert.ok(/const slot = lamp \? "ask" : "chest";/.test(src), "槽名没按目标分开：图鉴会把指箱记成点灯");
    assert.ok(/M\.lampLine\(slot, \{ label: e\.emoji \+ " " \+ e\.label, dir: dirWord\(tx - ptx, ty - pty\), steps \}\)/.test(src),
        "指路那句没走 lampLine（或三件喂法不对）：表里那一槽没人念／方位与步数会变成手抄的");
    assert.ok(/const steps = Math\.abs\(tx - ptx\) \+ Math\.abs\(ty - pty\);/.test(src),
        "步数不是曼哈顿距离：小地图上的格数与那句报的对不上");
    assert.ok(/if \(!steps\) return;/.test(src), "目标就在脚下那一格也照样报方位：那句话说的是废话");
    assert.ok(/recordBeastHeard\(e, lamp \? "lamp" : "chest", line\);/.test(src),
        "收据没按目标分槽：指箱那句会写进点灯那一格");
    /* 八方位的口径只有一处：屏幕的下方是南（与 👀 蹲看那四个方向同一套） */
    assert.ok(/const COMPASS = \["东", "东南", "南", "西南", "西", "西北", "北", "东北"\];/.test(src),
        "方位表被换了顺序或漏了一档：那句「往西北」就成了掷骰子");

    /* 表只在 mapdata 的定义／读点／导出三类行里出现，别处只许问 lampLine */
    const MD = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const ALLOW = [/const BEAST_LAMP_PROSE = \{/, /const lampLine = /, /lampLine, BEAST_LAMP_PROSE,/];
    const naked = MD.split(/\r?\n/).filter((l) => /\bBEAST_LAMP_PROSE\b/.test(l))
        .filter((l) => !ALLOW.some((re) => re.test(l)));
    assert.strictEqual(naked.length, 0,
        `点灯的话皮表被绕过读点裸用：${naked.map((l) => l.trim().slice(0, 60)).join(" ／ ")}`);
    fs.readdirSync(path.join(__dirname, "../js/map")).filter((f) => /\.js$/.test(f) && f !== "mapdata.js").forEach((f) => {
        assert.ok(!/\bBEAST_LAMP_PROSE\b/.test(fs.readFileSync(path.join(__dirname, "../js/map", f), "utf8")),
            `${f} 里裸读了点灯话皮表——那一句只能由 mapdata 的 lampLine 给`);
    });
});

/* ---------- ✊ 赌一句情报（2026-10-25）----------
   赢下整场之后挂的那一句尾巴：三槽各指一样真东西，只有 dir／steps 两个占位符
   （不吃 label：前一句刚点过它的脸）。表只管形状与接线，真跑（谁近、配额、册子那份原句）在 map-engine。 */
test("✊ 赌一句情报那三句：dir／steps 喂齐才出声，表只许由 gambleIntelLine 给", () => {
    const T = M.BEAST_INTEL_PROSE;
    assert.ok(T && typeof T === "object", "BEAST_INTEL_PROSE 没导出：这一句无处可取");
    assert.deepStrictEqual(Object.keys(T).sort(), ["chest", "fruit", "spring"],
        "情报的话皮只有三槽（箱子／泉／果树）：多一槽就是多一个没人念的死字");
    const ph = (t) => (String(t).match(/\{\w+\}/g) || []).map((s) => s.slice(1, -1));
    const V = { dir: "西南", steps: 3 };
    ["chest", "spring", "fruit"].forEach((slot) => {
        assert.deepStrictEqual(ph(T[slot]).sort(), ["dir", "steps"],
            `${slot} 那句的占位符不是 dir／steps：它不吃 label，前一句刚点过它的脸`);
        assert.ok(!/\d/.test(T[slot]), `${slot} 那句里写死了数字：步数必须由 gambleIntel 现读曼哈顿距离`);
        assert.ok(!/[{}]/.test(T[slot].replace(/\{\w+\}/g, "")), `${slot} 那句里有半截占位符`);
        const said = M.gambleIntelLine(slot, V);
        assert.ok(said && said.indexOf("西南") !== -1 && said.indexOf("3") !== -1,
            `${slot} 两句喂齐却没念出方位与步数：` + said);
        assert.strictEqual(M.gambleIntelLine(slot, { dir: "西南" }), null, `${slot} 缺 steps 还照样出声`);
        assert.strictEqual(M.gambleIntelLine(slot, { steps: 3 }), null, `${slot} 缺 dir 还照样出声`);
    });
    assert.ok(T.chest.indexOf("箱子") !== -1 && T.spring.indexOf("泉") !== -1 && T.fruit.indexOf("果") !== -1,
        "三槽指的东西没各归各的名字：玩家会把泉当成箱子去找");
    assert.strictEqual(M.gambleIntelLine("no_such_slot", V), null, "不存在的槽也填得出一句");

    /* 接线：只在赢下整场时算（verdict > 0），三样真欠账进池，量法与 🌫 指箱同一条 */
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    assert.ok(/const intel = verdict > 0 \? gambleIntel\(\) : null;/.test(src),
        "情报没挂在「赢下整场」这一支上：输/平也报方位就成了白送");
    assert.ok(/if \(\(st\.springs \|\| 0\) < M\.SPRING_QUOTA\)/.test(src), "泉配额满了还进池子：报一眼喝不到的泉");
    assert.ok(/if \(\(st\.groves \|\| 0\) < M\.GROVE_QUOTA\)/.test(src), "果树配额摇满了还进池子：报一棵摇不动的树");
    assert.ok(/st\.shaken\.indexOf\(M\.idx\(s\.x, s\.y\)\) === -1/.test(src), "摇过的那棵没被滤掉：它指过去只能摇起一手空风");
    assert.ok(/if \(!best \|\| steps < best\.steps\)/.test(src), "不是取最近的那样：池子里的先后成了报哪一样的规矩");
    assert.ok(/if \(!steps\) return;/.test(src), "最近那样就在脚下也照样报：那句话说的是废话");
    assert.ok(/const word = intel && M\.gambleIntelLine \? M\.gambleIntelLine\(intel\.slot, intel\) : null;/.test(src),
        "那一句没走 gambleIntelLine（或槽名没跟着目标走）：表里三槽没人念");
    assert.ok(/const said = line \+ tail \+ \(word \? " " \+ word : ""\);/.test(src),
        "情报没拼进同一句：日志与册子会各说一半");
    assert.ok(/recordBeastHeard\(e, "gamble", said\);/.test(src),
        "册子存的不是念出去的那一整句：图鉴会印半句它没说过的话");

    /* 表只在 mapdata 的定义／读点／导出三类行里出现，别处只许问 gambleIntelLine */
    const MD = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const ALLOW = [/const BEAST_INTEL_PROSE = \{/, /const gambleIntelLine = /, /gambleIntelLine, BEAST_INTEL_PROSE,/];
    const naked = MD.split(/\r?\n/).filter((l) => /\bBEAST_INTEL_PROSE\b/.test(l))
        .filter((l) => !ALLOW.some((re) => re.test(l)));
    assert.strictEqual(naked.length, 0,
        `情报话皮表被绕过读点裸用：${naked.map((l) => l.trim().slice(0, 60)).join(" ／ ")}`);
    fs.readdirSync(path.join(__dirname, "../js/map")).filter((f) => /\.js$/.test(f) && f !== "mapdata.js").forEach((f) => {
        assert.ok(!/\bBEAST_INTEL_PROSE\b/.test(fs.readFileSync(path.join(__dirname, "../js/map", f), "utf8")),
            `${f} 里裸读了情报话皮表——那一句只能由 mapdata 的 gambleIntelLine 给`);
    });
});

/* ---------- 💢 烧过那片灰它记着（2026-10-25）----------
   与 🌫 那一句同一条尺：表只管形状与接线，真跑（烧过 n 格那句话说不说得出来）在 map-engine。
   只有草上与水边两档：水底下没有草可烧，给它一行就是让它说一件没发生的事。 */
test("💢 火账那一句尾巴：只有草上与水边两档，唯一的数是引擎现读的烧痕格数", () => {
    const T = M.BEAST_ASH_PROSE;
    assert.ok(T && typeof T === "object", "BEAST_ASH_PROSE 没导出：这一句无处可取");
    assert.deepStrictEqual(Object.keys(T).sort(), ["land", "shore"],
        "火账话皮的档位变了：水栖那一档本来就不该有（水里没有草可烧）");
    const ph = (t) => (String(t).match(/\{\w+\}/g) || []).map((s) => s.slice(1, -1));
    Object.keys(T).forEach((fam) => {
        assert.deepStrictEqual(ph(T[fam]), ["cells"], `${fam} 那一行的占位符不是只有 {cells}`);
        assert.ok(!/\d/.test(T[fam]), `${fam} 那一行里写死了数字：烧痕格数必须由 gamemap 现读`);
        assert.strictEqual(T[fam].indexOf("{label}"), -1,
            `${fam} 那一行自己又点了一次脸：它接在刚点过名的那句后面，同一句话说两遍`);
    });
    assert.ok(M.ashLine("land", { cells: 7 }).indexOf("7") !== -1, "喂齐了却没把格数念出来");
    assert.strictEqual(M.ashLine("land", {}), null, "缺 cells 还照样出声：玩家会看见 {cells}");
    assert.strictEqual(M.ashLine("aquatic", { cells: 7 }), null, "水栖那一档念出了火账：它脚下没有草可烧");

    /* 接线：尾巴只挂在惊散与原地那两句上，读的是 chapterState 那本 burned 册子；
       引路那一支自带闸口方位，再挂一句就是两件事抢同一个重点 */
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    assert.ok(/const cells = chapterState\(S\.zid\)\.burned\.length;/.test(src),
        "火账的格数不是现读 burned 那本册子：话皮里的数会跟存档对不上");
    assert.strictEqual((src.match(/\+\s*ashTail\(e\)/g) || []).length, 2,
        "ashTail 的挂点不是恰好两处（惊散＋原地）：多挂一处就有一句自带重点的话被挂上尾巴");
    assert.ok(/recordBeastHeard\(e, "spook", said\)/.test(src), "惊散那句不进册子：🐾 那一栏会少一条");
    /* 那张表只许在定义／读点／导出三类行里出现，别处裸用＝绕过 fillProse（{cells} 会原样念给玩家） */
    const MD = fs.readFileSync(path.join(__dirname, "../js/map/mapdata.js"), "utf8");
    const ALLOW = [/const BEAST_ASH_PROSE = \{/, /const ashLine = /, /ashLine, BEAST_ASH_PROSE,/];
    const naked = MD.split(/\r?\n/).filter((l) => /\bBEAST_ASH_PROSE\b/.test(l))
        .filter((l) => !ALLOW.some((re) => re.test(l)));
    assert.strictEqual(naked.length, 0,
        `火账话皮表被绕过读点裸用：${naked.map((l) => l.trim().slice(0, 60)).join(" ／ ")}`);
});

/* ---------- 🐾 它说过的话：那本册子的尺（2026-10-24）----------
   六个槽＝六类时机（引路／惊散／猜拳／蹲看／点灯／指箱），不是六种新玩法。脏存档、别处的野槽、
   名册里不存在的脸都不许进得来；夹多长只有一处真源，写入与清洗读同一个数。 */
test("🐾 听过的话那本册子：六槽封口、只认名册里的脸、脏值一个字进不来", () => {
    assert.deepStrictEqual(M.BEAST_HEARD_SLOTS.slice(), ["guide", "spook", "gamble", "scout", "lamp", "chest"],
        "槽序变了：图鉴那一栏的排法、存档里的旧账与这句名单会各说一套");
    assert.strictEqual(typeof M.BEAST_HEARD_MAX, "number", "BEAST_HEARD_MAX 没导出：夹多长有了两处真源");
    assert.ok(M.BEAST_HEARD_MAX >= 40, "一句原文的额度小得连半句都装不下");

    const clean = M.sanitizeHeardBeasts({ toad: { lamp: "🐸 真听过的一句" } });
    assert.deepStrictEqual(clean, { toad: { lamp: "🐸 真听过的一句" } }, "干净的册子被清洗改了字");

    const dirty = {
        toad: {
            lamp: "  两头有空格的一句  ",       /* 存进去该是 trim 过的 */
            guide: "   ",                       /* 全空白＝没听过 */
            nope: "野槽：六槽之外的键",             /* 名单之外 */
            spook: 42,                          /* 数字不是话 */
            scout: null,                        /* null 不是话 */
            gamble: "长".repeat(M.BEAST_HEARD_MAX + 60)   /* 超额度：夹回额度，不整句作废 */
        },
        notabeast: { lamp: "名册里没有这张脸" },
        duck: ["数组不是册子"],
        owl: "字符串更不是",
        eagle: null
    };
    const out = M.sanitizeHeardBeasts(dirty);
    assert.deepStrictEqual(Object.keys(out), ["toad"], "不存在的脸／形状不对的记录没被整条丢掉");
    assert.deepStrictEqual(Object.keys(out.toad).sort(), ["gamble", "lamp"],
        "野槽、全空白、数字与 null 混进了册子：图鉴会印一句「undefined」");
    assert.strictEqual(out.toad.lamp, "两头有空格的一句", "存进去的原文没 trim：图鉴那一栏两头挂空格");
    assert.strictEqual(out.toad.gamble.length, M.BEAST_HEARD_MAX, "超长那句没夹到额度");

    [undefined, null, 0, "x", [], ["toad"]].forEach((v) =>
        assert.deepStrictEqual(M.sanitizeHeardBeasts(v), {}, `${JSON.stringify(v)} 也该回一本空册子`));
    /* 空记录不留空键：图鉴判「有没有听过」读的是键，留着空壳就多印一栏 */
    assert.deepStrictEqual(M.sanitizeHeardBeasts({ toad: {} }), {});
    assert.deepStrictEqual(M.sanitizeHeardBeasts({ toad: { lamp: "" } }), {});

    /* 同一个数只有一处真源：gamemap 写入那一手不许再抄 200 */
    const src = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");
    assert.ok(/String\(text\)\.trim\(\)\.slice\(0, M\.BEAST_HEARD_MAX\)/.test(src),
        "recordBeastHeard 没走 trim＋BEAST_HEARD_MAX：存的与印的会是两把尺");
    const rbAt = src.indexOf("function recordBeastHeard(");
    assert.ok(rbAt > -1, "gamemap.js 里没有 recordBeastHeard：那本册子没人写");
    assert.ok(!/\bslice\(0, 200\)/.test(src.slice(rbAt, rbAt + 600)),
        "recordBeastHeard 里还手抄着 200：额度改一处就漏另一处");
    assert.ok(/st\.heardBeasts = M\.sanitizeHeardBeasts\(st\.heardBeasts\);/.test(src),
        "chapterState 没自愈这一本：脏存档读出来直接喂给图鉴");

    /* 图鉴那一栏的标签与六个槽同名同数：多一栏少一栏都是「听过却看不见」 */
    const UI = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    const at = UI.indexOf("const BEAST_HEARD_LABEL = {");
    assert.ok(at > -1, "ui.js 里没有 BEAST_HEARD_LABEL：那一栏的标题没处取");
    const body = UI.slice(at, UI.indexOf("};", at));
    const labelKeys = (body.match(/(\w+):/g) || []).map((s) => s.slice(0, -1));
    assert.deepStrictEqual(labelKeys.sort(), M.BEAST_HEARD_SLOTS.slice().sort(),
        `图鉴标签是 ${labelKeys.join("/")}，册子的槽是 ${M.BEAST_HEARD_SLOTS.join("/")}：两头名单不一致`);
    assert.ok(/🐾 它说过的话/.test(UI), "图鉴那一栏没有标题行：玩家不知道这几句从哪来");
    assert.ok(/heardBeasts: MD && MD\.sanitizeHeardBeasts \? MD\.sanitizeHeardBeasts\(e\.heardBeasts\) : \{\}/
        .test(fs.readFileSync(path.join(__dirname, "../js/save.js"), "utf8")),
        "save.js 的白名单没走同一句清洗：读档与 chapterState 各有一把尺");
});
