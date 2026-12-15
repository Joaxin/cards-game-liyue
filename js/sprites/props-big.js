/* =========================================================
 * props-big.js —— 十二界的「大件陈设」：占两格、四格与九格的镇界之物
 *
 * 为什么再开一册：props.js 那七十六件每件只占一格（坐标 ±15 以内），它的导出形状
 * 被 tests/props.test.cjs 钉死——一件不许多、一件不许少、名字与顺序都不许动。
 * 大件另起一册：既不去碰那一格陈设的账，也让地图上真有几样跨过格线的东西。
 *
 * 占位：FOOTPRINT[kind] = [cols, rows]（格数）。draw 收到的 (px, py) 是占位左上角的
 * 画布坐标，画法内部把原点放在整块占位的中心，设计稿每格 32×32：
 *   2×1 → x ∈ [-31,31]、y ∈ [-15,15]；1×2 → x ∈ [-15,15]、y ∈ [-31,31]；
 *   2×2 → ±31；3×3 → ±47。每一笔都落在占位内，四边各留一个设计单位以上的余量。
 *
 * 零素材：全部 Canvas 2D 路径，不引任何外部文件，不新建画布，也不拿文字冒充造型。
 * 配色只读真源：风格字母走 GameMapData.sceneryStyleOf，调色板走 MapScenery.presetOf，
 * 墨色与点染走 MapMarks.COLORS——本文件一个色值都不另抄。
 * 降级：kind 未知 / 模块停用 / 配色源缺失 / 画不出来时安静返回 false，一笔都不画。
 *
 * 确定性：同一格同一 ts 画出来必须一样。不许用随机数，"随机"只来自下面这个
 * 按格坐标取值的纯函数哈希（与 props.js 同一把尺，同一张地图两册陈设坏在同一处）。
 *
 * 动效：只有两件「本来就该动」——巳蛇的石灯杆（灯室里的火苗跳）与
 * 寅虎的石磨坊（上盘跟着推杆转），其余十三件一律静物。
 * 动效时钟只认 frame.reduceMotion === true，本文件不去读全局开关，也不读系统偏好。
 * ========================================================= */
(function (root) {
    "use strict";

    const TAU = Math.PI * 2;
    const UNIT = 32;   /* 设计稿一格 32×32；原点在整块占位的中心 */

    /* 占位表：[列数, 行数]。画法里的坐标一律照这张表算可用范围。 */
    const FOOTPRINT = {
        ratLongTable: [2, 1],
        oxStoneTrough: [2, 1],
        chickenGrainTray: [2, 1],
        monkeyVineFence: [2, 1],
        snakeLampPost: [1, 2],
        horseBanner: [1, 2],
        dogBoundaryStone: [1, 2],
        pigStiltGranary: [1, 2],
        rabbitMoonWell: [2, 2],
        tigerStoneMill: [2, 2],
        sheepFoldYard: [2, 2],
        dogRuinAltar: [2, 2],
        dragonGateTower: [3, 3],
        sheepCloudAltar: [3, 3],
        tigerBeastDen: [3, 3]
    };

    /* 落地影：[cx, cy, rx, ry]（设计单位）。影子画在任何歪倒之前，
       东西歪了影子还在原地；四边都收在占位里，绝不越出去。 */
    const SHADOW = {
        ratLongTable: [0, 13, 26, 2],
        oxStoneTrough: [0, 13, 27, 2],
        chickenGrainTray: [0, 13, 28, 2],
        monkeyVineFence: [0, 13, 29, 2],
        snakeLampPost: [0, 28.2, 11.6, 2.2],
        horseBanner: [0, 28.6, 11, 2.2],
        dogBoundaryStone: [0, 28.6, 13, 2.2],
        pigStiltGranary: [0, 28.4, 13, 2.2],
        rabbitMoonWell: [0, 26.6, 26, 4],
        tigerStoneMill: [0, 26.6, 27, 4],
        sheepFoldYard: [0, 26, 28, 4],
        dogRuinAltar: [0, 24, 25, 3.6],
        dragonGateTower: [0, 42, 42, 4.2],
        sheepCloudAltar: [0, 41.6, 43, 4.4],
        tigerBeastDen: [0, 41, 42, 4.2]
    };

    /* 动效时钟（毫秒）：draw() 在调用画法前写入、画完清零。
       画法签名仍是 (g, pal, ink, v)——外部一律走 draw()，别直接调 KINDS。 */
    let MOTION = 0;

    /* 破败态：由 draw() 按格坐标定好、画完清回 false。 */
    let WORN = false;
    /* 约四成格子破败：与 props.js 同一口径 */
    const WORN_RATIO = 0.4;

    /* 歪倒表：只有「立着的」才歪。横躺的长案、长槽、长匾、篱笆不歪——
       它们本来就贴着地，歪了反而读成画歪了。 */
    const TOPPLE = {
        snakeLampPost: 1, horseBanner: 1, dogBoundaryStone: 1, pigStiltGranary: 1, dogRuinAltar: 1
    };

    function phaseOf(ms, period) {
        const p = (ms % period) / period;
        return p < 0 ? p + 1 : p;
    }

    function hash(x, y, salt) {
        let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(salt | 0, 1442695041);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    function realmOf(frame) {
        return (frame && (frame.zid || frame.realm)) || "";
    }

    function enabled(frame) {
        if (!frame) return false;
        const o = root.uiOpts;
        /* 手绘总开关：与 props.js 同一条降级链，关掉就退回 emoji／原地图 */
        if (o && (o.scenery === "off" || o.bossArt === false)) return false;
        return frame.airOn !== false;
    }

    function paletteOf(frame) {
        const M = root.GameMapData, S = root.MapScenery, C = root.MapMarks && root.MapMarks.COLORS;
        if (!M || typeof M.sceneryStyleOf !== "function") return null;
        if (!S || typeof S.presetOf !== "function") return null;
        if (!C || !C.INK || !C.PAPER) return null;
        const zid = realmOf(frame);
        const pal = S.presetOf(Object.assign({}, frame, { zid, style: M.sceneryStyleOf(zid) }));
        return pal ? { pal, ink: C } : null;
    }

    /* ---------- 画笔：与 props.js 同一套工具，同一手感 ---------- */
    function pen(g, color, w) {
        g.strokeStyle = color;
        g.lineWidth = w;
        g.lineCap = "round";
        g.lineJoin = "round";
    }

    function trace(g, pts) {
        g.beginPath();
        for (let i = 0; i < pts.length; i++) {
            if (i) g.lineTo(pts[i][0], pts[i][1]); else g.moveTo(pts[i][0], pts[i][1]);
        }
    }

    function shape(g, pts, fill, edge, w) {
        trace(g, pts);
        g.closePath();
        if (fill) { g.fillStyle = fill; g.fill(); }
        if (edge) { pen(g, edge, w || 1.1); g.stroke(); }
    }

    function oval(g, x, y, rx, ry, fill, edge, w, rot) {
        g.beginPath();
        g.ellipse(x, y, rx, ry, rot || 0, 0, TAU);
        if (fill) { g.fillStyle = fill; g.fill(); }
        if (edge) { pen(g, edge, w || 1); g.stroke(); }
    }

    function dot(g, x, y, r, fill) { oval(g, x, y, r, r, fill); }

    function ring(g, x, y, rx, ry, color, w) { oval(g, x, y, rx, ry, null, color, w); }

    function seg(g, pts, color, w) {
        trace(g, pts);
        pen(g, color, w || 1);
        g.stroke();
    }

    function spiral(g, x, y, r, color, w, turns) {
        const n = Math.ceil((turns || 1.4) * 16);
        g.beginPath();
        for (let i = 0; i <= n; i++) {
            const a = i / n * TAU * (turns || 1.4), rr = r * (1 - i / (n + 3));
            const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr * 0.72;
            if (i) g.lineTo(px, py); else g.moveTo(px, py);
        }
        pen(g, color, w || 1);
        g.stroke();
    }

    function leaf(g, x, y, rx, ry, fill, vein) {
        shape(g, [[x - rx, y], [x - rx * 0.35, y - ry], [x + rx * 0.55, y - ry * 0.8],
            [x + rx, y], [x + rx * 0.3, y + ry * 0.8], [x - rx * 0.55, y + ry * 0.55]], fill);
        if (vein) seg(g, [[x - rx * 0.6, y], [x + rx * 0.6, y - ry * 0.1]], vein, 0.7);
    }

    /* 压淡：与外层已有的透明度相乘（破败态整件先压一道，这里的淡才叠得上去） */
    function fade(g, a, fn) {
        const prev = g.globalAlpha;
        g.globalAlpha = prev * a;
        fn();
        g.globalAlpha = prev;
    }

    /* 拱形洞：灶门、井口、窟口、壁龛都从这一笔来 */
    function arch(g, cx, top, half, bottom, fill) {
        g.beginPath();
        g.moveTo(cx - half, bottom);
        g.lineTo(cx - half, top);
        g.arc(cx, top, half, Math.PI, 0);
        g.lineTo(cx + half, bottom);
        g.closePath();
        g.fillStyle = fill;
        g.fill();
    }

    /* 飞檐：牌楼与棚顶的翼角，从檐口往斜上方挑出去再落回 */
    function eave(g, x, y, dir, len, fill, edge) {
        shape(g, [[x, y + 1.6], [x, y - 1.4], [x + dir * len, y - len * 0.62],
            [x + dir * len * 0.72, y + 1.2]], fill, edge, 1.1);
    }

    /* ---------- 破败态的通用笔触 ---------- */
    function crack(g, x, y, len, dir, color) {
        const pts = [[x, y]];
        let px = x, py = y, d = dir;
        for (let i = 0; i < 3; i++) {
            px += Math.cos(d) * len; py += Math.sin(d) * len;
            pts.push([px, py]);
            d += i % 2 ? -0.95 : 0.95;
        }
        seg(g, pts, color, 0.8);
    }

    function weed(g, x, y, h, p) {
        seg(g, [[x, y], [x - 1.6, y - h]], p.leaf, 1.2);
        seg(g, [[x + 1.5, y], [x + 3, y - h * 0.76]], p.leafLight, 1.2);
        seg(g, [[x + 0.5, y], [x + 0.3, y - h * 1.14]], p.leafDark, 0.9);
    }

    /* 破败态通用层：贴地长三丛草、压两块苔。落点跟着占位宽走，
       两格宽的长物与九格宽的地标都各长各的一片，不会全挤在中轴上。 */
    function wornOver(g, p, c, v, hw, hh) {
        const y = hh - 3.6;
        weed(g, -hw + 7 + v * 5, y, 5.4, p);
        weed(g, hw - 9 - v * 5, y, 4.8, p);
        weed(g, -3 + v * 9, y - 0.8, 4.2, p);
        fade(g, 0.8, () => {
            oval(g, -hw * 0.42 + v * 6, y - 0.5, 4.4, 1.7, p.leaf);
            oval(g, hw * 0.36 - v * 5, y + 0.3, 3.6, 1.4, p.leafDark);
        });
    }

    /* =========================================================
     * 十五件大件：气质仍从界名推（子鼠灶角、丑牛水埂、卯兔月宫、巳蛇阴湿、
     * 午马草场、未羊云坡、申猴藤架、酉鸡田舍、戌狗荒原、亥猪泥塘、寅虎霜岩、辰龙云阙）。
     * 每件都认 WORN：破败时在自己身上补裂纹、缺角、空位，该停的停。
     * ========================================================= */
    const KINDS = {
        /* ---------- 横向两格 2×1：x ∈ [-31,31]，y ∈ [-15,15] ---------- */

        /* 子鼠灶角：一条靠灶的长木案，案上陶罐封着布、两只粗碗、一侧垂朱砂围布 */
        ratLongTable(g, p, c, v) {
            /* 案足：四只粗木腿，先落腿再压案面，接地处才不悬空 */
            [[-24, 5.4], [-9, 4.4], [9, 4.4], [24, 5.4]].forEach(([x, w], i) => {
                if (WORN && i === 3) return;      /* 破败：靠灶那头的腿叫火燎朽了 */
                const hw = w / 2;
                shape(g, [[x - hw, 2.6], [x + hw, 2.6], [x + hw - 0.8, 13], [x - hw + 0.8, 13]], p.trunk, c.INK, 1.1);
            });
            /* 横撑：把四只腿串成一副案架（破败：右半边整段没了） */
            if (WORN) seg(g, [[-27, 6.6], [9, 6.6]], p.trunk, 1.7);
            else seg(g, [[-27, 6.6], [27, 6.6]], p.trunk, 1.9);
            /* 案面：一长条厚板，前沿压一道高光，板上三道木纹 */
            shape(g, [[-30, -1.6], [30, -1.6], [28, 2.6], [-28, 2.6]], p.rock, c.INK, 1.3);
            seg(g, [[-28.4, -0.6], [28.4, -0.6]], p.rockLight, 1);
            [[-19, 1.4], [-3, 1.8], [13, 1.2]].forEach(([x, y]) => seg(g, [[x, y], [x + 9, y - 0.5]], c.INK, 0.6));
            /* 案头的陶罐：直直立着一只，罐口压一块封布 */
            if (WORN) {
                /* 破败：罐倒了口，撒出一线存粮 */
                shape(g, [[-27, -1.6], [-19, -1.6], [-18.4, -5.4], [-26.4, -5.4]], c.OCHRE, c.INK, 1.1);
                [[-16, -2.6], [-13.4, -1.8], [-11, -2.8]].forEach(([x, y]) => dot(g, x, y, 0.9, c.GAMBOGE));
                crack(g, 2, 7.6, 2.2, 1.2, c.INK);
            } else {
                shape(g, [[-25.6, -9.2], [-18.4, -9.2], [-17.4, -1.6], [-26.6, -1.6]], c.OCHRE, c.INK, 1.2);
                shape(g, [[-24, -11.4], [-20, -11.4], [-19.6, -9], [-24.4, -9]], p.trunk, c.INK, 1);
                seg(g, [[-26, -6.4], [-18, -6.4]], c.INK, 0.7);
            }
            /* 两只粗碗 + 一束长筷 */
            oval(g, -5.6, -2.8, 4.4, 1.9, c.PAPER, c.INK, 1);
            oval(g, -5.6, -3.2, 3, 1.1, WORN ? p.groundDark : p.accent);
            oval(g, 2.4, -2.6, 4, 1.7, c.PAPER, c.INK, 1);
            if (!WORN) seg(g, [[6.4, -1.8], [10.4, -8.4]], c.GAMBOGE, 1);
            /* 朱砂围布：垂在案前右侧（破败：只剩半幅，边上撕成齿） */
            if (WORN) shape(g, [[13, 2.6], [19, 2.6], [18.4, 7.4], [15.6, 6], [13.4, 7.6]], c.CINNABAR, c.INK, 1);
            else shape(g, [[12.4, 2.6], [20.4, 2.6], [19.6, 11.4], [13.2, 11.4]], c.CINNABAR, c.INK, 1.1);
            /* 案下的一只小木凳（破败：凳面塌了，只剩两条腿） */
            if (WORN) {
                seg(g, [[-14, 12.8], [-14, 7.4]], p.trunk, 1.4);
                seg(g, [[-8, 12.8], [-8, 7.4]], p.trunk, 1.4);
            } else {
                shape(g, [[-15.4, 6.4], [-6.6, 6.4], [-7.4, 8.4], [-14.6, 8.4]], p.trunk, c.INK, 1);
                seg(g, [[-13.8, 8.4], [-13.8, 12.8]], p.trunk, 1.4);
                seg(g, [[-8.2, 8.4], [-8.2, 12.8]], p.trunk, 1.4);
            }
        },

        /* 丑牛水埂：一整条凿空的长石槽，埂上牛低头喝水的地方 */
        oxStoneTrough(g, p, c, v) {
            /* 槽身：上宽下窄的一整块石，底下压一道落地棱 */
            shape(g, [[-30, 0], [30, 0], [25.6, 12.6], [-25.6, 12.6]], p.rock, c.INK, 1.3);
            /* 沿口：凿出来的一圈石棱，石色提亮才读得出「凿空」 */
            shape(g, [[-28.4, 0], [28.4, 0], [25, 5.2], [-25, 5.2]], p.rockLight, c.INK, 1.1);
            /* 槽里的水 / 破败：底上一道干裂的白印 */
            shape(g, [[-25.8, 1.2], [25.8, 1.2], [23, 4.6], [-23, 4.6]], WORN ? p.groundDark : c.AZURITE, c.INK, 0.8);
            if (WORN) {
                seg(g, [[-18, 2.8], [16, 2.4]], p.ground, 1);
                crack(g, -11, 6.4, 2.8, 1.15, c.INK);
                crack(g, 17, 3.4, 2.4, 1.35, c.INK);
            } else {
                seg(g, [[-20, 2.4], [-9, 2]], c.PAPER, 0.9);
                seg(g, [[4, 2.6], [16, 2.2]], c.PAPER, 0.9);
                [[-15, 3.4], [-2, 3.6], [12, 3.2]].forEach(([x, y], i) =>
                    oval(g, x, y, 2 - i * 0.3, 0.9, p.leaf));
            }
            /* 槽壁的凿痕与石缝 */
            [[-19, 7.6], [-4, 8.6], [11, 7.8]].forEach(([x, y]) => seg(g, [[x, y], [x + 6, y - 0.7]], c.INK, 0.7));
            seg(g, [[-24, 4.4], [-22.4, 12.4]], c.INK, 0.8);
            seg(g, [[24, 4.4], [22.4, 12.4]], c.INK, 0.8);
            /* 一头搭着的粗木勺 / 破败：勺掉进沟里，槽边只剩一摊青苔 */
            if (WORN) {
                oval(g, -21, 10.4, 3.4, 1.5, p.leaf);
                oval(g, 20.4, 11, 3, 1.4, p.leafLight);
            } else {
                seg(g, [[22, 1], [28, -8]], p.trunk, 1.8);
                oval(g, 21.4, 1.6, 3.2, 1.9, p.trunk, c.INK, 0.9);
            }
            /* 槽前被牛踩出的蹄印地 */
            [[-16, 13.2], [-6, 13.4], [7, 13.2], [17, 13]].forEach(([x, y]) => oval(g, x, y, 1.9, 0.9, p.groundDark));
        },

        /* 酉鸡田舍：两只架在矮脚上的晒谷长匾，谷面压着耙痕 */
        chickenGrainTray(g, p, c, v) {
            /* 矮脚：四只，先把匾托起来再画匾沿 */
            [[-24, 5], [-6, 4.4], [6, 4.4], [24, 5]].forEach(([x, w], i) => {
                if (WORN && i === 1) return;      /* 破败：左匾脚断了一只，匾沿塌向地面 */
                const hw = w / 2;
                shape(g, [[x - hw, 5.4], [x + hw, 5.4], [x + hw - 0.6, 12.8], [x - hw + 0.6, 12.8]], p.trunk, c.INK, 1);
            });
            /* 两只长匾：扁椭圆才读得出「匾」，圆椭圆会读成「筐」 */
            oval(g, -14.6, WORN ? 3.4 : 0.8, 14.6, 6, p.rockLight, c.INK, 1.2);
            oval(g, 14.6, 0.8, 14.6, 6, p.rockLight, c.INK, 1.2);
            /* 谷面 / 破败：左匾的谷早收了，只剩匾底一层灰壳 */
            oval(g, -14.6, WORN ? 3.8 : 1.4, 12.2, 4.4, WORN ? p.groundDark : c.GAMBOGE, c.INK, 0.7);
            oval(g, 14.6, 1.4, 12.2, 4.4, WORN ? p.groundDark : c.GAMBOGE, c.INK, 0.7);
            if (WORN) {
                /* 破败：匾裂一道，谷粒撒了一地，鸡爪印盖过去 */
                crack(g, 12, 0.4, 2.4, 1.25, c.INK);
                [[-20, 8.6], [-15, 10.4], [-9, 8.4], [10, 8.8], [18, 9.6]].forEach(([x, y]) => dot(g, x, y, 1, c.GAMBOGE));
                [[-4, 12.6], [2, 13.2]].forEach(([x, y]) =>
                    seg(g, [[x, y], [x + 1.2, y - 1.6], [x + 2.4, y]], p.leafDark, 0.7));
            } else {
                /* 耙痕：每匾三道，斜着压过去才像翻过晒 */
                [-14.6, 14.6].forEach((cx0) => {
                    for (let i = 0; i < 3; i++) seg(g, [[cx0 - 9.4, -2.4 + i * 2.4], [cx0 + 9.4, -3.2 + i * 2.4]], c.OCHRE, 0.8);
                });
                /* 横在匾沿上的木耙 */
                seg(g, [[-6, 4.6], [13, -9.6]], p.trunk, 1.7);
                seg(g, [[13, -9.6], [16.4, -7.4]], p.trunk, 1.2);
                seg(g, [[13, -9.6], [16.8, -11.8]], p.trunk, 1.2);
                /* 抢谷的鸡：一枚脚印 + 一撮毛 */
                leaf(g, -22, 12, 2.8, 1.6, p.leafLight, p.leafDark);
            }
            /* 匾后一道田埂线，把两件东西钉在同一块地上 */
            seg(g, [[-29, 14.2], [29, 14.2]], p.groundDark, 1.1);
        },

        /* 申猴藤架：一道编着藤条的长篱，篱上挂着葫芦与卷须 */
        monkeyVineFence(g, p, c, v) {
            /* 立桩：五根一头削尖的木桩（破败：当中那根烂断了，篱上豁一个洞） */
            [[-28, 0], [-14, 1.6], [0, 0], [14, 1.6], [28, 0]].forEach(([x, dy], i) => {
                if (WORN && i === 2) {
                    shape(g, [[x - 1.9, 13], [x - 1.9, 7.4], [x + 1.9, 6.2], [x + 1.9, 13]], p.trunk, c.INK, 1.1);
                    return;
                }
                shape(g, [[x - 1.9, 13], [x - 1.9, -7.6 + dy], [x, -11.6 + dy], [x + 1.9, -7.6 + dy], [x + 1.9, 13]], p.trunk, c.INK, 1.1);
            });
            /* 两道横篱（破败：上篱从断桩那儿断开） */
            if (WORN) {
                seg(g, [[-29.4, -3.6], [-4.4, -2.4]], p.leafDark, 1.8);
                seg(g, [[4.4, -2.2], [29.4, -3.6]], p.leafDark, 1.8);
            } else seg(g, [[-29.4, -3.6], [29.4, -3.6]], p.leafDark, 1.8);
            seg(g, [[-29.4, 4.4], [29.4, 4.4]], p.leafDark, 1.8);
            /* 藤编的斜纹：一道压一道 */
            for (let i = 0; i < 8; i++) {
                const x = -26 + i * 6.6;
                if (WORN && i === 4) continue;        /* 破败：断桩那格的藤条全散了 */
                seg(g, [[x, -3.4], [x + 3.4, 4.4]], p.trunk, 1.1);
            }
            /* 缠上来的藤：叶、卷须（破败：叶枯成一片壳色） */
            leaf(g, -21, -7, 3.4, 2, WORN ? p.groundDark : p.leafLight, p.leafDark);
            leaf(g, 22, -6.2, 3.2, 1.9, WORN ? p.groundDark : p.leaf, p.leafDark);
            if (!WORN) {
                g.beginPath();
                g.moveTo(7, -3.6); g.bezierCurveTo(11, -9.4, 15, -2.4, 19, -8.4);
                pen(g, p.leafDark, 1.1); g.stroke();
                leaf(g, 4, -8.6, 3, 1.8, p.leaf, p.leafDark);
            }
            /* 挂在篱上的一只葫芦 / 破败：只剩一截断绳 */
            if (WORN) {
                seg(g, [[11, 4.4], [11, 7.6]], c.INK, 0.8);
                crack(g, -16, 8.4, 2.4, 1.2, c.INK);
                oval(g, -1, 12.6, 3.4, 1.4, p.groundDark);
            } else {
                seg(g, [[11, 4.4], [11, 8]], c.INK, 0.8);
                oval(g, 11, 10.6, 2.6, 2.6, c.GAMBOGE, c.INK, 0.9);
                dot(g, 11, 8.4, 0.8, p.trunk);
            }
        },

        /* ---------- 竖向两格 1×2：x ∈ [-15,15]，y ∈ [-31,31] ---------- */

        /* 巳蛇阴湿：一根青石灯杆，灯室里一簇火苗（本界最阴的地方才点它） */
        snakeLampPost(g, p, c, v) {
            /* 灯座：一块踏平的青石，四角叫水气浸圆了 */
            shape(g, [[-11.4, 28], [11.4, 28], [9.4, 21.6], [-9.4, 21.6]], p.rock, c.INK, 1.2);
            seg(g, [[-10.4, 24.6], [10.4, 24.6]], c.INK, 0.8);
            /* 杆身 */
            shape(g, [[-3.4, 21.6], [3.4, 21.6], [2.6, -15.6], [-2.6, -15.6]], p.rockLight, c.INK, 1.2);
            seg(g, [[-3.1, 8], [3.1, 8]], c.INK, 0.8);
            seg(g, [[-2.9, -2], [2.9, -2]], c.INK, 0.8);
            /* 缠杆一圈的石绿蛇纹：巳蛇的记号 */
            g.beginPath();
            g.moveTo(-3.2, 14); g.quadraticCurveTo(5, 10, -3.2, 6);
            pen(g, c.MALACHITE, 1.4); g.stroke();
            g.beginPath();
            g.moveTo(-3, 2); g.quadraticCurveTo(4.4, -1.6, -3, -5);
            pen(g, c.MALACHITE, 1.2); g.stroke();
            /* 灯盘、灯室、灯顶 */
            shape(g, [[-8.4, -15.6], [8.4, -15.6], [6.4, -18.4], [-6.4, -18.4]], p.rock, c.INK, 1.1);
            shape(g, [[-6.2, -18.4], [6.2, -18.4], [5.6, -23.4], [-5.6, -23.4]], p.rockLight, c.INK, 1.2);
            arch(g, 0, -20.6, 3.2, -18.4, c.INK);
            shape(g, [[-9.6, -23.4], [9.6, -23.4], [6, -27.8], [-6, -27.8]], c.SLATE, c.INK, 1.2);
            seg(g, [[-10.4, -23.4], [10.4, -23.4]], c.INK, 1.1);
            dot(g, 0, -28.9, 1.3, c.BRONZE);
            /* 火苗：两簇各按自己的周期跳，外圈一朵光晕（破败：熄了，只剩一坨冷灰） */
            if (WORN) {
                oval(g, 0, -18.8, 2.6, 0.9, c.SLATE);
                crack(g, 1.6, 16, 2.8, 1.15, c.INK);
                /* 破败：顶石滑了一半，露出断口 */
                shape(g, [[3.4, -23.4], [9.6, -23.4], [6.6, -25.6]], p.rock, c.INK, 0.9);
            } else {
                const fl = Math.sin(MOTION / 97) * 0.8, fl2 = Math.sin(MOTION / 61) * 0.45;
                shape(g, [[-1.7, -18.6], [-0.4 + fl2 * 0.3, -22.2 - fl], [1.5, -18.6]], c.CINNABAR);
                shape(g, [[-0.8, -18.6], [0.1 + fl2 * 0.2, -20.4 - fl2], [0.9, -18.6]], c.GAMBOGE);
                fade(g, 0.42 + 0.16 * fl, () => ring(g, 0, -20.4, 5.2, 4.6, c.GAMBOGE, 0.8));
                /* 灯下石缝渗水：一条垂痕 + 两滴水 */
                seg(g, [[3.6, -13], [4, -3]], p.air, 1);
                dot(g, 4.2, 1.6 - Math.abs(Math.sin(MOTION / 470)) * 3, 0.9, p.air);
            }
            /* 阴湿处必长的苔：座石两侧各一片 */
            oval(g, -8.6, 26.6, 3.2, 1.5, p.leaf);
            oval(g, 7.8, 27.4, 2.8, 1.3, p.leafLight);
            oval(g, -1, 29, 2.4, 1.1, p.leafDark);
            /* 座石脚边一枚蛇蛋 / 破败：蛋壳碎了 */
            if (WORN) {
                shape(g, [[-13.4, 29], [-10.4, 29], [-11.4, 26.6], [-13.8, 27.4]], c.PAPER, c.INK, 0.8);
                crack(g, -12.6, 26.2, 0.9, 1.1, c.INK);
            } else oval(g, -12, 27.6, 1.9, 2.3, c.PAPER, c.INK, 0.8);
        },

        /* 午马草场：一根挑着旗幡的长杆，旗下坠穗，杆顶铁枪头 */
        horseBanner(g, p, c, v) {
            /* 杆身：墨边包木芯 */
            seg(g, [[-7, 28.6], [-7, -24.4]], c.INK, 4);
            seg(g, [[-7, 28.6], [-7, -24.4]], p.trunk, 2.4);
            /* 杆顶的枪头与一环皮绳 */
            shape(g, [[-7, -29.6], [-4.8, -25], [-9.2, -25]], c.BRONZE, c.INK, 0.9);
            seg(g, [[-9.6, -21], [-4.4, -21]], c.INK, 1.2);
            /* 挑出的横木 */
            seg(g, [[-7, -19.6], [8.6, -18]], p.trunk, 1.9);
            /* 旗面：一块垂布（破败：褪成壳色，还撕开一个大口子） */
            shape(g, [[-6.4, -19.6], [8, -18], [7.4, -4.4], [-6, -6]], WORN ? p.groundDark : c.CINNABAR, c.INK, 1.2);
            if (WORN) {
                /* 破败：口子从右边咬进来，露出口子后头的空 */
                shape(g, [[8, -18], [1.4, -12], [7.4, -9.4]], p.air, c.INK, 0.9);
                crack(g, -3, -7, 2.6, 1.2, c.INK);
                seg(g, [[-6.4, -12], [0.4, -11]], c.INK, 0.7);
            } else {
                /* 旗上的白纹：三段折线读得出马背与四腿 */
                seg(g, [[-4, -9.4], [-1.4, -13.4], [2.6, -10.4], [5.4, -13.6]], c.PAPER, 1.3);
                seg(g, [[-1.4, -13.4], [-2, -8]], c.PAPER, 1);
                seg(g, [[2.6, -10.4], [3.2, -6.4]], c.PAPER, 1);
                spiral(g, -3.4, -16.4, 2, c.GAMBOGE, 0.9, 1.2);
            }
            /* 下摆的三道穗 */
            [[-4.6, -6], [0.4, -5.4], [5.2, -4.8]].forEach(([x, y]) => seg(g, [[x, y], [x + 0.7, y + 3.6]], c.GAMBOGE, 1.1));
            /* 拉索与地桩 */
            seg(g, [[-7, -15], [7.4, 12]], c.INK, 0.8);
            seg(g, [[-7, -15], [-11.6, 13.4]], c.INK, 0.8);
            oval(g, 7.8, 13.4, 3, 1.5, p.rock, c.INK, 1);
            oval(g, -11.8, 14.8, 2.6, 1.3, p.rock, c.INK, 1);
            /* 系在杆上的马缰结 / 破败：缰早解走了 */
            if (!WORN) {
                seg(g, [[-7, 2], [-2.4, 6.4]], c.CINNABAR, 1.4);
                dot(g, -1.8, 7.4, 1.7, c.CINNABAR);
                seg(g, [[-1.4, 8.4], [-3.4, 13.4]], c.CINNABAR, 1.2);
            }
            /* 草场几根草 */
            [[-12.4, 28.6], [-3.4, 29.2], [9.4, 28.4], [13, 27]].forEach(([x, y], i) =>
                seg(g, [[x, y], [x + (i % 2 ? 1.8 : -1.6), y - 7.4]], p.leaf, 1.2));
            oval(g, 2, 29.4, 4.4, 1.2, p.groundDark);
        },

        /* 戌狗荒原：一块圆首界碑，碑心刻界环，腰上一道朱砂 */
        dogBoundaryStone(g, p, c, v) {
            /* 基座：荒原上垫的一圈碎石 */
            oval(g, 0, 27.4, 13.2, 3.2, p.rock, c.INK, 1.1);
            /* 碑身 */
            if (WORN) {
                /* 破败：碑首叫风啃掉一块，断口参差 */
                shape(g, [[-7.4, 27.4], [-6.6, -11], [-3, -17.6], [0.4, -13.4], [3.4, -18.4], [6.4, -10.4], [7.6, 27.4]],
                    p.rockLight, c.INK, 1.3);
                shape(g, [[-7.4, 27.4], [-6.6, -11], [-3.6, -6], [-4.4, 27.4]], p.rock);
                crack(g, -1.4, 4, 3.4, 1.15, c.INK);
                crack(g, 3.6, 15, 2.6, 1.5, c.INK);
            } else {
                g.beginPath();
                g.moveTo(-7.4, 27.4); g.lineTo(-7.4, -14); g.arc(0, -14, 7.4, Math.PI, 0); g.lineTo(7.4, 27.4);
                g.closePath();
                g.fillStyle = p.rockLight; g.fill(); pen(g, c.INK, 1.3); g.stroke();
                shape(g, [[-7.4, -14], [-3.6, -20.6], [-0.4, -18.6], [-1.4, 27.4], [-7.4, 27.4]], p.rock);
                /* 碑心的界环与涡纹 */
                ring(g, 0, -2, 4.4, 5, c.INK, 1.1);
                spiral(g, 0, -2, 2.6, c.AZURITE, 0.9, 1.3);
                /* 腰上那道朱砂：界是画出来的，不是猜的 */
                seg(g, [[-7.1, 7.4], [7.1, 7.4]], c.CINNABAR, 2);
                /* 爪印：荒原那条狗留下的 */
                [[-2.8, 14], [0, 12.4], [2.8, 14]].forEach(([x, y]) => dot(g, x, y, 1.2, c.INK));
                oval(g, 0, 17.2, 2.8, 2.2, c.INK);
            }
            /* 石面的凿痕 */
            seg(g, [[-5.4, 22.4], [5.4, 21.6]], c.INK, 0.7);
            seg(g, [[-4.6, -22.4], [3.4, -23]], c.INK, 0.6);
            /* 根脚的草与碎石 */
            oval(g, 10.4, 25.6, 2.8, 1.4, p.leaf);
            oval(g, -11.4, 26.4, 2.4, 1.2, p.leafLight);
            dot(g, 12, 28.6, 1.4, p.rockLight);
            dot(g, -12.6, 29, 1.3, p.rockLight);
        },

        /* 亥猪泥塘：一座把谷离地架起来的高脚仓，四只泥脚、两坡茅顶 */
        pigStiltGranary(g, p, c, v) {
            /* 泥面：溅上一圈稀泥 */
            oval(g, 0, 28.4, 13.2, 2.2, p.groundDark);
            /* 四只高脚（破败：右边那只陷进泥里，只剩半截） */
            [[-11, 27.4], [-4.4, 28.8], [4.4, 28.8], [11, 27.4]].forEach(([x, y], i) => {
                const top = 6.4, bottom = WORN && i === 3 ? 20.4 : y;
                shape(g, [[x - 1.8, bottom], [x + 1.8, bottom], [x + 1.4, top], [x - 1.4, top]], p.trunk, c.INK, 1.1);
            });
            /* 承板的托木 */
            shape(g, [[-13.6, 6.4], [13.6, 6.4], [12, 2], [-12, 2]], p.trunk, c.INK, 1.2);
            /* 仓身：竹篾编的圆肚，三道竖编 */
            shape(g, [[-11.4, 2], [11.4, 2], [9.8, -13.4], [-9.8, -13.4]], c.OCHRE, c.INK, 1.2);
            seg(g, [[-10.8, -3.4], [10.8, -3.4]], c.INK, 0.8);
            seg(g, [[-10.4, -8.6], [10.4, -8.6]], c.INK, 0.8);
            [[-6.2, -13], [0, -13.4], [6.2, -13]].forEach(([x, y]) => seg(g, [[x, 1.6], [x * 0.86, y]], c.INK, 0.6));
            /* 茅顶：两坡，脊上压一根横木（破败：右坡塌下来一截） */
            if (WORN) {
                shape(g, [[-12.6, -13.4], [-1.4, -25.6], [2.4, -20.8], [12.6, -16.8]], p.leafDark, c.INK, 1.2);
                seg(g, [[-10, -15.6], [-2.4, -23.4]], p.leaf, 1);
                seg(g, [[-5.6, -13.6], [1, -20.4]], p.leaf, 0.9);
            } else {
                shape(g, [[-14, -13.4], [0, -26.6], [14, -13.4]], p.leafDark, c.INK, 1.2);
                seg(g, [[-10, -15.4], [0, -24]], p.leaf, 1.1);
                seg(g, [[10, -15.4], [0, -24]], p.leaf, 1.1);
                seg(g, [[-2.2, -26], [2.2, -26]], p.trunk, 2.4);
            }
            /* 取谷的小门 */
            arch(g, 0, -3.4, 3.4, 1.4, c.INK);
            if (WORN) {
                /* 破败：仓里早空了，梯子倒在泥里，门上一道裂 */
                seg(g, [[-13.4, 27.8], [-2.4, 22.6]], p.trunk, 1.6);
                seg(g, [[-12.4, 28.6], [-1.4, 23.6]], p.trunk, 1.6);
                [[-10.4, 27.4], [-6.4, 26], [-8.4, 29]].forEach(([x, y]) => seg(g, [[x, y], [x + 2.6, y - 0.6]], p.trunk, 0.9));
                crack(g, -4.4, -8, 2.8, 1.2, c.INK);
            } else {
                oval(g, 0, -5.4, 2.2, 1.3, c.GAMBOGE);
                /* 靠着的木梯 */
                seg(g, [[8.6, 27.6], [5.6, 1]], p.trunk, 1.5);
                seg(g, [[12.6, 27.6], [9.6, 1]], p.trunk, 1.5);
                [[6.2, 22], [6.9, 16], [7.6, 10], [8.3, 4]].forEach(([x, y]) => seg(g, [[x, y], [x + 3.7, y - 0.5]], p.trunk, 1));
                /* 栏在脚边拱泥的两头猪的食槽 */
                oval(g, -11.2, 24.2, 3.2, 1.6, p.rockLight, c.INK, 0.9);
            }
            /* 塘里翻上的几个泥泡 */
            [[-3.4, 29], [3.6, 28.6], [9.6, 28]].forEach(([x, y]) => dot(g, x, y, 1.1, p.ground));
        },

        /* ---------- 四格 2×2：x, y ∈ [-31,31] ---------- */

        /* 卯兔月宫：一方井台，石盘圈着井口，梁上滑车吊着一只木桶 */
        rabbitMoonWell(g, p, c, v) {
            /* 石盘台基：前低后高的一块 */
            shape(g, [[-28, 14], [28, 14], [24, 27.6], [-24, 27.6]], p.rock, c.INK, 1.3);
            [[-18, 15.4, -16, 26.8], [2, 15, 2.4, 27], [18, 15.4, 16.4, 26.8]].forEach(([x1, y1, x2, y2]) =>
                seg(g, [[x1, y1], [x2, y2]], c.INK, 0.7));
            seg(g, [[-26.6, 20.6], [26.6, 20.6]], c.INK, 0.7);
            /* 井圈：一整块圆石凿空 */
            oval(g, 0, 10.4, 16, 6.6, p.rockLight, c.INK, 1.3);
            oval(g, 0, 9.8, 11.8, 4.6, WORN ? p.groundDark : c.INK, c.INK, 1);
            if (!WORN) {
                oval(g, 0, 10.2, 9.8, 3.4, c.AZURITE);
                seg(g, [[-6, 9.4], [2, 10.4]], c.PAPER, 0.9);
                seg(g, [[3, 11.6], [8, 10.8]], c.PAPER, 0.8);
            }
            /* 两根立柱架一道横梁（破败：右柱齐腰折断，梁一头垂下来） */
            if (WORN) {
                shape(g, [[-19.4, 12], [-15, 12], [-15.4, -25], [-19, -25]], p.trunk, c.INK, 1.2);
                shape(g, [[15, 12], [19.4, 12], [19.4, -3.4], [15, -3.4]], p.trunk, c.INK, 1.2);
                shape(g, [[-22, -25], [8, -20], [8, -15.6], [-22, -20.6]], p.trunk, c.INK, 1.2);
                crack(g, -17, -8, 3, 1.2, c.INK);
            } else {
                shape(g, [[-19.4, 12], [-15, 12], [-15.4, -25], [-19, -25]], p.trunk, c.INK, 1.2);
                shape(g, [[15, 12], [19.4, 12], [19.4, -25], [15, -25]], p.trunk, c.INK, 1.2);
                shape(g, [[-24, -25], [24, -25], [24, -20], [-24, -20]], p.trunk, c.INK, 1.3);
                /* 梁上的小瓦顶：挡霜挡雨 */
                shape(g, [[-27, -25], [27, -25], [21, -29.6], [-21, -29.6]], c.SLATE, c.INK, 1.2);
                for (let i = 0; i < 6; i++) seg(g, [[-21 + i * 8.4, -25.4], [-23.4 + i * 8.4, -29.2]], c.INK, 0.7);
                /* 滑车与绳 */
                ring(g, 0, -17.6, 3, 3, c.INK, 1.2);
                dot(g, 0, -17.6, 1.1, c.BRONZE);
                seg(g, [[0, -14.6], [0, -2.4]], c.INK, 0.9);
                /* 吊着的木桶 */
                shape(g, [[-4.4, -2.4], [4.4, -2.4], [3.4, 5.6], [-3.4, 5.6]], p.trunk, c.INK, 1.1);
                oval(g, 0, -2.4, 4.4, 1.6, c.AZURITE, c.INK, 0.9);
                g.beginPath();
                g.moveTo(-4.4, -2.4); g.quadraticCurveTo(0, -9, 4.4, -2.4);
                pen(g, c.INK, 1.1); g.stroke();
            }
            /* 井沿的桂枝与苔（破败：枝枯了，苔爬满半个井圈） */
            if (WORN) {
                seg(g, [[-11, 6.6], [-15.4, 1.4]], p.groundDark, 1.3);
                oval(g, -9, 7.4, 4, 1.8, p.leaf);
                oval(g, 8.4, 8.4, 4.2, 1.9, p.leafLight);
                oval(g, 1, 12.4, 4, 1.6, p.leaf);
            } else {
                seg(g, [[-12, 6.6], [-17.4, -1.4]], p.trunk, 1.4);
                leaf(g, -18.6, -3.4, 3.2, 1.9, p.leaf, p.leafDark);
                leaf(g, -14.4, -5.4, 3, 1.8, p.leafLight, p.leafDark);
                dot(g, -19, -6.6, 1, c.GAMBOGE);
                dot(g, -13.4, -8, 0.9, c.GAMBOGE);
            }
            /* 台前沿落下的一圈水渍 */
            if (!WORN) fade(g, 0.6, () => {
                oval(g, -8, 25.6, 5.4, 1.6, p.air);
                oval(g, 10, 24.4, 4.4, 1.4, p.air);
            });
        },

        /* 寅虎霜岩：霜岩下的一座石磨坊，两根立柱架一片瓦顶，上盘在转 */
        tigerStoneMill(g, p, c, v) {
            /* 石台 */
            shape(g, [[-27, 20], [27, 20], [24, 28], [-24, 28]], p.rock, c.INK, 1.3);
            seg(g, [[-25.4, 24], [25.4, 24]], c.INK, 0.7);
            /* 两根立柱 + 斜瓦顶（破败：左柱裂了，顶脊塌下一角） */
            shape(g, [[-26, 20], [-21, 20], [-21, -18], [-26, -18]], p.trunk, c.INK, 1.2);
            if (WORN) {
                shape(g, [[21, 20], [26, 20], [26, 4], [21, 4]], p.trunk, c.INK, 1.2);
                shape(g, [[21, 4], [26, 4], [26, -2.4], [21, -2.4]], p.trunk, c.INK, 1);
                shape(g, [[-30, -18], [18, -20.6], [24, -28.6], [-24, -28.6]], c.SLATE, c.INK, 1.3);
                crack(g, -23.4, 12, 3, 1.2, c.INK);
            } else {
                shape(g, [[21, 20], [26, 20], [26, -18], [21, -18]], p.trunk, c.INK, 1.2);
                shape(g, [[-30, -18], [30, -18], [24, -28.6], [-24, -28.6]], c.SLATE, c.INK, 1.3);
                for (let i = 0; i < 6; i++) seg(g, [[-25 + i * 10.2, -18.6], [-21.4 + i * 9.6, -28]], c.INK, 0.8);
                seg(g, [[-4, -29], [4, -29]], p.rockLight, 2.4);
            }
            /* 下盘：一整块圆石 */
            oval(g, 0, 15.4, 24, 7.4, p.rock, c.INK, 1.3);
            oval(g, 0, 12, 24, 7.4, p.rockLight, c.INK, 1.2);
            /* 上盘：压在石面上的一块 */
            oval(g, 0, 6.6, 17.6, 6, p.rock, c.INK, 1.2);
            /* 磨脐 */
            dot(g, 0, 6.6, 2.2, p.rockLight);
            if (WORN) {
                /* 破败：上盘裂成两半、缺一大口，推杆卸了，磨眼里塞满灰壳 */
                shape(g, [[1.6, 6.6], [17.6, 6.6], [15, 10.4], [2.4, 11]], p.rockLight, c.INK, 1);
                crack(g, -2, 4, 3.4, 1.1, c.INK);
                crack(g, -8, 8.4, 2.8, 1.6, c.INK);
                oval(g, -9.4, 5, 4.4, 2.2, p.groundDark, c.INK, 0.8);
                seg(g, [[-14, 2.4], [-6, 1.6]], p.leaf, 1.1);
            } else {
                /* 虎纹：盘面上三道弧，跟着推杆一起转 */
                const rot = MOTION / 2400;
                for (let i = 0; i < 3; i++) {
                    const a = rot + i * TAU / 3;
                    const x0 = Math.cos(a) * 5.4, y0 = 6.6 + Math.sin(a) * 1.9;
                    const x1 = Math.cos(a + 0.8) * 14.4, y1 = 6.6 + Math.sin(a + 0.8) * 4.9;
                    seg(g, [[x0, y0], [(x0 + x1) * 0.5 + 1.2, (y0 + y1) * 0.5], [x1, y1]], c.INK, 1.2);
                }
                /* 推杆：一圈一圈推着走 */
                const hx = Math.cos(rot) * 13.4, hy = 6.6 + Math.sin(rot) * 4.4;
                seg(g, [[0, 6.6], [hx, hy]], c.INK, 2.6);
                seg(g, [[0, 6.6], [hx, hy]], p.trunk, 1.5);
                dot(g, hx, hy, 2.2, p.trunk);
                /* 磨嘴淌出的粉：一堆 + 三粒还在落 */
                oval(g, -18, 20.4, 7.4, 3, c.PAPER, c.INK, 0.9);
                [[-13, 14], [-11.4, 17], [-15, 17.6]].forEach(([x, y]) => dot(g, x, y, 0.9, c.PAPER));
                /* 盘沿漏下的谷粒 */
                [[13.4, 12.4], [16, 14.6]].forEach(([x, y]) => dot(g, x, y, 1, c.GAMBOGE));
            }
            /* 棚角挂的一串干椒 / 破败：只剩两根枯柄 */
            if (WORN) {
                seg(g, [[-23.6, -16], [-23, -9]], p.groundDark, 1.1);
                seg(g, [[-20.6, -16], [-21.2, -10.4]], p.groundDark, 1.1);
            } else {
                seg(g, [[-24, -17], [-18, -17]], p.trunk, 1.2);
                [[-22.6, -13.4], [-20.8, -11.6], [-22, -8.6]].forEach(([x, y]) =>
                    seg(g, [[x, y], [x + 1.4, y + 4.4]], c.CINNABAR, 1.6));
            }
        },

        /* 未羊云坡：一圈依山势扎的羊栏，当中一扇栅门，栏角堆着草垛 */
        sheepFoldYard(g, p, c, v) {
            /* 后栏（远、窄） */
            if (WORN) {
                seg(g, [[-18, -17], [-3, -16]], p.trunk, 2);
                seg(g, [[6, -15], [18, -17]], p.trunk, 2);
            } else {
                seg(g, [[-18, -17], [18, -17]], p.trunk, 2);
                seg(g, [[-18, -11], [18, -11]], p.trunk, 2);
            }
            [-18, -6, 6, 18].forEach((x, i) => {
                if (WORN && i === 2) return;      /* 破败：后栏断了一根桩 */
                shape(g, [[x - 1.5, -19.4], [x + 1.5, -19.4], [x + 1.5, -6], [x - 1.5, -6]], p.trunk, c.INK, 1);
            });
            /* 两侧斜出的栏（近、宽，圈成一个院） */
            seg(g, [[-18, -17], [-28, 10]], p.trunk, 1.9);
            seg(g, [[18, -17], [28, 10]], p.trunk, 1.9);
            /* 前栏 + 当中的栅门（破败：前栏断成两截，栅门歪倒在地） */
            if (WORN) {
                seg(g, [[-28, 10], [-13, 10.6]], p.trunk, 2.4);
                seg(g, [[12, 10.4], [28, 10]], p.trunk, 2.4);
                [-28, 26, -21, 21].forEach((x) =>
                    shape(g, [[x - 1.8, 22], [x + 1.8, 22], [x + 1.6, 4], [x - 1.6, 4]], p.trunk, c.INK, 1));
                seg(g, [[-9, 21], [7, 15.4]], p.trunk, 1.6);
                for (let i = 0; i < 4; i++) {
                    const x = -7.4 + i * 3.6, y = 20.4 - i * 1.5;
                    seg(g, [[x, y], [x + 1.2, y - 7.4]], p.trunk, 1.1);
                }
            } else {
                seg(g, [[-28, 10], [-7, 10]], p.trunk, 2.4);
                seg(g, [[7, 10], [28, 10]], p.trunk, 2.4);
                seg(g, [[-28, 3], [-7, 3]], p.trunk, 2);
                seg(g, [[7, 3], [28, 3]], p.trunk, 2);
                [-28, -21, 21, 28].forEach((x) =>
                    shape(g, [[x - 1.9, 22], [x + 1.9, 22], [x + 1.7, 0], [x - 1.7, 0]], p.trunk, c.INK, 1.1));
                for (let i = 0; i < 5; i++) {
                    const x = -5 + i * 2.5;
                    seg(g, [[x, -2], [x, 16]], p.trunk, 1.2);
                }
                seg(g, [[-5.8, 0], [5.4, 0]], p.trunk, 1.5);
                seg(g, [[-5.8, 13], [5.4, 13]], p.trunk, 1.5);
            }
            /* 栏里一只羊：白绒一团、黑脸、四根细腿（破败：羊早散了） */
            if (!WORN) {
                oval(g, -14, 3.4, 8.4, 5.4, c.PAPER, c.INK, 1.2);
                [[-19.4, 0.4], [-15.4, -1.4], [-11, 0.2]].forEach(([x, y]) => dot(g, x, y, 2.8, c.PAPER));
                oval(g, -6.4, 0.4, 3, 2.8, c.INK, c.INK, 0.8);
                seg(g, [[-5.4, -2], [-4.4, -4.4]], c.INK, 1.1);
                dot(g, -7.4, -0.2, 0.7, c.PAPER);
                [[-18.4, 8.4], [-15, 9], [-11.4, 8.6], [-8.6, 7.6]].forEach(([x, y]) =>
                    seg(g, [[x, y], [x, y + 6.4]], c.INK, 1.2));
            }
            /* 栏角的草垛（破败：烂成一摊黑壳，长出菇） */
            if (WORN) {
                oval(g, 17, 18, 8.4, 3.4, p.groundDark, c.INK, 1);
                dot(g, 14, 16.4, 1.6, c.CINNABAR);
                dot(g, 19.6, 17.4, 1.4, c.PAPER);
                crack(g, 17, 4, 3, 1.2, c.INK);
            } else {
                shape(g, [[10, 20], [25, 20], [23, 8], [12, 8]], c.GAMBOGE, c.INK, 1.2);
                seg(g, [[11, 14], [24, 14]], c.OCHRE, 1);
                seg(g, [[12, 10.6], [23, 10.6]], c.OCHRE, 0.9);
                seg(g, [[17.4, 8], [17.4, 20]], c.INK, 0.7);
            }
            /* 云坡漫上来的一缕雾（破败：雾散了，只剩栏边的枯草） */
            if (WORN) {
                [[-24, 24], [-16, 25.4], [6, 25]].forEach(([x, y], i) =>
                    seg(g, [[x, y], [x + (i % 2 ? 1.8 : -1.6), y - 6]], p.groundDark, 1.1));
            } else fade(g, 0.5, () => {
                oval(g, -20, 26, 9, 2, p.mist);
                oval(g, 6, 27.4, 11, 2.2, p.mist);
            });
        },

        /* 戌狗荒原：荒祠里那张石祭案，案上一只铜炉两碗供 */
        dogRuinAltar(g, p, c, v) {
            /* 祠墙：案后一面石墙，当中一个壁龛 */
            if (WORN) {
                /* 破败：墙头叫风剥成锯齿，龛里也空了 */
                shape(g, [[-26, 2], [-26, -20], [-18, -24], [-10, -19], [-2, -25], [6, -20], [16, -24.6], [24, -20], [24, 2]],
                    p.rock, c.INK, 1.3);
                arch(g, 0, -8, 7.4, 2, c.INK);
                crack(g, -14, -8, 3.2, 1.15, c.INK);
                crack(g, 16, 4, 2.8, 1.4, c.INK);
            } else {
                shape(g, [[-26, 2], [-26, -22], [26, -22], [26, 2]], p.rock, c.INK, 1.3);
                shape(g, [[-29, -22], [29, -22], [26, -28], [-26, -28]], c.SLATE, c.INK, 1.2);
                arch(g, 0, -8, 7.4, 2, c.INK);
                oval(g, 0, -12.4, 4.2, 4.6, c.CINNABAR, c.INK, 1);
                spiral(g, 0, -12.4, 2.4, c.GAMBOGE, 0.9, 1.3);
                [[-18, -14], [18, -14]].forEach(([x, y]) => dot(g, x, y, 2.4, c.AZURITE));
            }
            /* 案身：一整块石板压两只石腿 */
            shape(g, [[-23, 2], [23, 2], [21, 8], [-21, 8]], c.SLATE, c.INK, 1.3);
            shape(g, [[-17, 8], [-11, 8], [-12, 22], [-17, 22]], p.rockLight, c.INK, 1.2);
            shape(g, [[11, 8], [17, 8], [17, 22], [12, 22]], p.rockLight, c.INK, 1.2);
            seg(g, [[-16, 14], [-12, 14]], c.INK, 0.7);
            seg(g, [[12, 14], [16, 14]], c.INK, 0.7);
            seg(g, [[-21, 24.4], [21, 24.4]], p.groundDark, 2);
            /* 案上的供：当中铜炉，两侧一碗（破败：供早没人上了，炉也倒扣） */
            if (WORN) {
                shape(g, [[-6.4, 2], [-1.4, 2], [-2.4, -4.4], [-5.4, -4.4]], c.BRONZE, c.INK, 1);
                oval(g, -3.9, -4.4, 2.6, 1.1, p.groundDark, c.INK, 0.8);
                oval(g, 9.4, 0.4, 4.4, 1.8, p.rock, c.INK, 1);
                seg(g, [[3, -1], [7.4, -3.4]], c.INK, 0.8);
            } else {
                shape(g, [[-5.4, 2], [5.4, 2], [4, -5], [-4, -5]], c.BRONZE, c.INK, 1.2);
                oval(g, 0, -5, 4.2, 1.5, c.OCHRE, c.INK, 0.9);
                seg(g, [[-6.8, -3], [-5.4, -3]], c.BRONZE, 1.6);
                seg(g, [[5.4, -3], [6.8, -3]], c.BRONZE, 1.6);
                [[-2.4, -5], [0, -5], [2.4, -5]].forEach(([x, y]) => seg(g, [[x, y], [x, y - 6.4]], c.INK, 0.8));
                [[-2.4, -12], [0, -12.6], [2.4, -12]].forEach(([x, y], i) => dot(g, x, y, 0.9, i % 2 ? c.CINNABAR : c.GAMBOGE));
                oval(g, 13, 0.6, 4.6, 1.9, c.PAPER, c.INK, 1);
                oval(g, 13, -0.4, 3.2, 1.2, c.GAMBOGE);
                oval(g, -13, 0.6, 4.6, 1.9, c.PAPER, c.INK, 1);
                oval(g, -13, -0.4, 3.2, 1.2, c.MALACHITE);
            }
            /* 案前地上：完好时两枚蒲团，破败时只剩墙角的蛛网与灰 */
            if (WORN) {
                fade(g, 0.7, () => {
                    seg(g, [[-26, -20], [-18, -14]], c.PAPER, 0.6);
                    seg(g, [[-26, -20], [-22, -11]], c.PAPER, 0.6);
                    seg(g, [[-26, -20], [-26, -12]], c.PAPER, 0.6);
                    seg(g, [[26, -20], [19, -13]], c.PAPER, 0.6);
                    seg(g, [[26, -20], [24, -11]], c.PAPER, 0.6);
                });
                dot(g, 4, 26.4, 1.6, p.groundDark);
            } else {
                oval(g, -10, 26, 6, 2.4, c.CINNABAR, c.INK, 1);
                oval(g, 10, 26.4, 6, 2.4, c.CINNABAR, c.INK, 1);
            }
        },

        /* ---------- 九格 3×3 地标：x, y ∈ [-47,47] ---------- */

        /* 辰龙云阙：一座山门牌楼，四柱三层檐，当中一块龙纹匾 */
        dragonGateTower(g, p, c, v) {
            /* 台基与三级台阶 */
            shape(g, [[-44, 32], [44, 32], [42, 38], [-42, 38]], p.rock, c.INK, 1.3);
            shape(g, [[-22, 38], [22, 38], [26, 45], [-26, 45]], p.rockLight, c.INK, 1.2);
            seg(g, [[-20, 40.4], [20, 40.4]], c.INK, 0.9);
            seg(g, [[-23, 42.8], [23, 42.8]], c.INK, 0.9);
            /* 四根柱：中间两根顶到主檐，两侧只顶到次檐（破败：左外柱齐腰折了） */
            if (WORN) {
                shape(g, [[-43.4, 32], [-38.6, 32], [-38.6, 8], [-43.4, 8]], c.CINNABAR, c.INK, 1.2);
                shape(g, [[-43.4, 8], [-39, 6], [-40.4, 2], [-43, 4]], p.rock, c.INK, 1);
            } else {
                shape(g, [[-43.4, 32], [-38.6, 32], [-38.6, -4], [-43.4, -4]], c.CINNABAR, c.INK, 1.2);
            }
            shape(g, [[38.6, 32], [43.4, 32], [43.4, -4], [38.6, -4]], c.CINNABAR, c.INK, 1.2);
            [[-27, -14], [27, -14]].forEach(([x]) => {
                shape(g, [[x - 3.2, 32], [x + 3.2, 32], [x + 2.6, -14], [x - 2.6, -14]], c.CINNABAR, c.INK, 1.2);
                /* 柱础：抱鼓石 */
                oval(g, x, 31, 5.4, 2.6, p.rockLight, c.INK, 1);
                ring(g, x, 27, 3.4, 3.4, p.rock, 1.1);
            });
            /* 次层横梁（两侧柱顶）与主层横梁（中柱顶） */
            if (WORN) shape(g, [[6, -4], [44.4, -4], [44.4, 0.4], [6, 0.4]], p.rockLight, c.INK, 1.2);
            else shape(g, [[-44.4, -4], [44.4, -4], [44.4, 0.4], [-44.4, 0.4]], p.rockLight, c.INK, 1.2);
            shape(g, [[-34, -14], [34, -14], [34, -9], [-34, -9]], p.rockLight, c.INK, 1.3);
            for (let i = 0; i < 7; i++) seg(g, [[-28 + i * 8.6, -13.6], [-28 + i * 8.6, -9.4]], c.INK, 0.7);
            /* 主檐：一片宽瓦顶，两头挑出飞檐 */
            shape(g, [[-38, -19], [38, -19], [30, -29], [-30, -29]], c.AZURITE, c.INK, 1.3);
            for (let i = 0; i < 8; i++) seg(g, [[-31 + i * 8.6, -19.4], [-26.4 + i * 7.6, -28.6]], c.INK, 0.8);
            eave(g, -38, -19, -1, 7.2, c.AZURITE, c.INK);
            eave(g, 38, -19, 1, 7.2, c.AZURITE, c.INK);
            seg(g, [[-8, -29.6], [8, -29.6]], p.rockLight, 2.6);
            /* 匾：主檐下的一块石匾，当中一道云涡 */
            shape(g, [[-12, -29], [12, -29], [12, -38], [-12, -38]], WORN ? p.rock : c.PAPER, c.INK, 1.3);
            if (WORN) {
                /* 破败：匾裂成两半，字口早叫云气磨平 */
                crack(g, -1, -30, 3.2, 1.15, c.INK);
                crack(g, 4, -36, 2.8, 1.5, c.INK);
            } else {
                spiral(g, -4, -33.6, 3.2, c.AZURITE, 1, 1.4);
                spiral(g, 4, -33.6, 3.2, c.MALACHITE, 1, 1.4);
                dot(g, 0, -30.4, 1.2, c.CINNABAR);
            }
            /* 顶层小檐与脊上两枚鸱吻 */
            shape(g, [[-19, -40], [19, -40], [13, -45.4], [-13, -45.4]], c.AZURITE, c.INK, 1.2);
            eave(g, -19, -40, -1, 6.4, c.AZURITE, c.INK);
            eave(g, 19, -40, 1, 6.4, c.AZURITE, c.INK);
            if (WORN) {
                seg(g, [[-6, -44.8], [4, -43.6]], p.rock, 2.2);
                dot(g, 13.4, -44.4, 1.8, p.rock);
            } else {
                seg(g, [[-9, -45], [9, -45]], p.rockLight, 2.4);
                dot(g, -9.4, -44.4, 2, c.BRONZE);
                dot(g, 9.4, -44.4, 2, c.BRONZE);
                dot(g, 0, -44.2, 1.8, c.CINNABAR);
            }
            /* 阙下两朵云：压淡的平涂弧 */
            if (WORN) {
                /* 破败：云也没了，只剩门洞前一层灰 */
                fade(g, 0.55, () => oval(g, -14, 44, 10, 1.8, p.mist));
            } else fade(g, 0.7, () => {
                oval(g, -30, 22, 11, 2.6, p.mist);
                oval(g, 30, 16, 12, 2.8, p.mist);
                seg(g, [[-40, 25], [-33, 23], [-26, 25.6]], p.air, 1.2);
                seg(g, [[24, 19], [31, 17], [39, 19.4]], p.air, 1.2);
            });
            /* 门洞内的暗与门槛 */
            shape(g, [[-24, 32], [24, 32], [22, 26], [-22, 26]], p.groundDark);
            seg(g, [[-24, 32.4], [24, 32.4]], c.INK, 1.4);
        },

        /* 未羊云坡：三层石台的云坡祭坛，台心一对羊角涡，前头一段石阶 */
        sheepCloudAltar(g, p, c, v) {
            /* 第一层：最外一圈石台 */
            shape(g, [[-43, 28], [43, 28], [40, 38], [-40, 38]], p.rock, c.INK, 1.3);
            oval(g, 0, 28, 43, 8.4, p.rockLight, c.INK, 1.3);
            for (let i = 0; i < 7; i++) {
                const a = -Math.PI + i * Math.PI / 6 + 0.26;
                seg(g, [[Math.cos(a) * 41, 28 + Math.sin(a) * 8], [Math.cos(a) * 39, 37 + Math.sin(a) * 1.6]], c.INK, 0.8);
            }
            /* 第二层 */
            shape(g, [[-33, 16], [33, 16], [31, 25], [-31, 25]], p.rock, c.INK, 1.2);
            oval(g, 0, 16, 33, 6.6, p.rockLight, c.INK, 1.2);
            /* 第三层：祭台心 */
            if (WORN) {
                /* 破败：顶层裂开、缺一大口，露出里头填的碎石 */
                shape(g, [[-23, 5], [12, 5], [10, 14], [-23, 14]], p.rock, c.INK, 1.2);
                shape(g, [[-23, 5], [4, 5], [6, 10.4], [-21, 10.4]], p.rockLight);
                crack(g, 12, 8, 3.4, 1.1, c.INK);
                crack(g, -14, 20, 3.2, 1.25, c.INK);
                crack(g, 22, 32, 3.4, 1.35, c.INK);
            } else {
                shape(g, [[-23, 5], [23, 5], [21, 14], [-21, 14]], p.rock, c.INK, 1.2);
                oval(g, 0, 5, 23, 5, p.rockLight, c.INK, 1.2);
            }
            /* 台心的羊角涡：左右各一只，当中一枚供碗 */
            if (WORN) {
                shape(g, [[-10, 3], [-3, -1.4], [-6.4, 4.4]], p.groundDark, c.INK, 1);
                seg(g, [[4, 2.4], [11, 0]], p.groundDark, 1.4);
                oval(g, 0, 5.4, 4.6, 1.8, p.rock, c.INK, 1);
            } else {
                spiral(g, -8, 1.4, 5, c.BRONZE, 1.5, 1.5);
                spiral(g, 8, 1.4, 5, c.BRONZE, 1.5, 1.5);
                shape(g, [[-4.4, 4], [4.4, 4], [3, -1], [-3, -1]], c.OCHRE, c.INK, 1.1);
                [[-1.8, -1.6], [0.4, -2], [2.4, -1.4]].forEach(([x, y]) => dot(g, x, y, 1, c.GAMBOGE));
            }
            /* 一圈立石（破败：少了两枚，一枚躺倒在地上） */
            [[-38, 20], [-30, 8], [30, 8], [38, 20]].forEach(([x, y], i) => {
                if (WORN && i % 2) return;
                shape(g, [[x - 2.6, y + 8], [x + 2.6, y + 8], [x + 2, y - 6], [x - 2, y - 6]], p.rock, c.INK, 1.1);
            });
            if (WORN) shape(g, [[-42, 40], [-31, 40], [-31, 43.4], [-42, 43.4]], p.rock, c.INK, 1);
            /* 前头的石阶：三段往下 */
            shape(g, [[-13, 38], [13, 38], [14.4, 41], [-14.4, 41]], p.rockLight, c.INK, 1.1);
            shape(g, [[-15, 41], [15, 41], [16.4, 44], [-16.4, 44]], p.rockLight, c.INK, 1.1);
            seg(g, [[-11, 39.6], [11, 39.6]], c.INK, 0.8);
            /* 坡上漫来的云：两缕淡雾绕着台脚（破败：云气断了） */
            if (!WORN) fade(g, 0.62, () => {
                oval(g, -32, 44.4, 13, 2.4, p.mist);
                oval(g, 29, 44.2, 13.6, 2.2, p.mist);
                seg(g, [[-46, 42], [-38, 40.6], [-30, 42.4]], p.air, 1.2);
                seg(g, [[28, 43], [36, 41.6], [45, 43.4]], p.air, 1.2);
            });
            /* 台缝里钻出的一把香 / 破败：只剩一把枯梗 */
            [[-6, 14], [-2, 14], [2, 14]].forEach(([x, y], i) => {
                if (WORN) { seg(g, [[x, y], [x + 0.8, y - 3.4]], p.groundDark, 0.9); return; }
                seg(g, [[x, y], [x + 0.6, y - 6 - i]], c.INK, 0.8);
                dot(g, x + 0.6, y - 6.6 - i, 0.8, c.CINNABAR);
            });
        },

        /* 寅虎霜岩：界兽的巢台，岩里一个黑窟口，台前立着獠牙柱与利爪石 */
        tigerBeastDen(g, p, c, v) {
            /* 巢台主体：一整块霜岩，顶上压一道雪线 */
            shape(g, [[-46, 40], [-46, 6], [-36, -12], [-18, -20], [8, -22], [28, -14], [44, 2], [46, 40]],
                p.rock, c.INK, 1.4);
            shape(g, [[-46, 6], [-36, -12], [-14, -18], [-8, -2], [-26, 14], [-44, 24]], p.rockLight);
            if (WORN) {
                /* 破败：顶脊塌了一大块，断口露白 */
                shape(g, [[-18, -20], [-6, -16], [4, -21.4], [16, -17], [8, -22], [-8, -22.6]], p.rockLight, c.INK, 1.1);
                crack(g, 26, 6, 3.6, 1.2, c.INK);
                crack(g, -34, 18, 3.4, 1.35, c.INK);
            } else {
                shape(g, [[-34, -11], [-18, -19.4], [6, -21.4], [26, -15], [12, -12], [-10, -10]], c.PAPER, c.INK, 0.8);
                seg(g, [[-28, -14], [-16, -8], [-2, -12], [12, -6], [22, -12]], c.PAPER, 1.1);
            }
            /* 窟口：一个黑拱洞（破败：洞叫塌下来的碎石埋了半截） */
            arch(g, 2, 12, 15, 38, c.INK);
            ring(g, 2, 12, 15, 15, p.rockLight, 2);
            seg(g, [[-13, 38], [17, 38]], c.INK, 1.4);
            if (WORN) {
                shape(g, [[-11, 38], [-1, 38], [-4, 27], [-12, 30]], p.rock, c.INK, 1.1);
                shape(g, [[6, 38], [16, 38], [14, 29], [7, 32]], p.rockLight, c.INK, 1.1);
                dot(g, 0, 30, 2.2, p.rock);
            } else {
                /* 洞里的眼睛：两枚青点，从黑处看出去 */
                dot(g, -2.4, 24, 1.9, c.AZURITE);
                dot(g, 6.4, 24, 1.9, c.AZURITE);
                dot(g, -2.4, 24, 0.8, c.INK);
                dot(g, 6.4, 24, 0.8, c.INK);
                /* 洞口铺的枯枝窝 */
                [[-9, 38, 12, 35], [-6, 39.6, 14, 38.4], [0, 37, 16, 40]].forEach(([x1, y1, x2, y2]) =>
                    seg(g, [[x1, y1], [x2, y2]], p.trunk, 1.3));
            }
            /* 两根獠牙柱：柱头绑着兽牙（破败：柱子拔倒在地，牙也滚了） */
            if (WORN) {
                shape(g, [[-40, 38], [-26, 34], [-25.4, 38], [-40, 41.4]], p.trunk, c.INK, 1.2);
                shape(g, [[-38, 37.4], [-35, 33.4], [-33, 37.6]], c.PAPER, c.INK, 0.9);
                crack(g, 30, 10, 3.4, 1.1, c.INK);
                seg(g, [[30, 40], [30, 26]], p.trunk, 3);
            } else {
                [[-36, 38, 4], [34, 38, -4]].forEach(([x, y, lean]) => {
                    shape(g, [[x - 2.6, y], [x + 2.6, y], [x + 2.6 + lean, -6], [x - 2.6 + lean, -6]], p.trunk, c.INK, 1.2);
                    shape(g, [[x - 2 + lean, -6], [x + 2 + lean, -6], [x + lean, -15]], c.PAPER, c.INK, 1);
                    seg(g, [[x - 3 + lean * 0.4, -4], [x + 3 + lean * 0.4, -4]], c.CINNABAR, 1.6);
                });
            }
            /* 利爪石：台前三道爪痕（破败：爪痕叫霜风磨没了） */
            if (!WORN) {
                shape(g, [[-24, 34], [-10, 34], [-12, 22], [-22, 22]], p.rockLight, c.INK, 1.2);
                [[-20.6, 24, -21.4, 33], [-17.4, 23.4, -17.4, 33.2], [-14.2, 24.2, -13.4, 33]].forEach(([x1, y1, x2, y2]) =>
                    seg(g, [[x1, y1], [x2, y2]], c.CINNABAR, 1.7));
            } else {
                shape(g, [[-24, 34], [-10, 34], [-12, 24], [-22, 24]], p.rock, c.INK, 1.2);
                seg(g, [[-20, 27], [-14, 30]], c.INK, 0.7);
            }
            /* 台前的骨堆：一枚大头骨 + 两根肋 */
            if (WORN) {
                [[-2, 42.6, 6], [6, 43.8, -4], [-12, 43.9, 3]].forEach(([x, y, w]) =>
                    seg(g, [[x, y], [x + w, y - 2]], c.PAPER, 2.2));
                oval(g, 22, 42.8, 3.4, 2.8, c.PAPER, c.INK, 1);
            } else {
                oval(g, -24, 42.6, 5.4, 4.2, c.PAPER, c.INK, 1.2);
                seg(g, [[-26.4, 44.6], [-21.6, 44.6]], c.INK, 1);
                dot(g, -25.8, 41.8, 1.1, c.INK);
                dot(g, -22.2, 41.8, 1.1, c.INK);
                seg(g, [[-15, 43.6], [-6, 41.6]], c.PAPER, 2.4);
                seg(g, [[-15, 45.2], [-7, 43.8]], c.PAPER, 2);
            }
            /* 岩脚两丛霜草 */
            [[40, 44], [44, 40], [-44, 40]].forEach(([x, y], i) =>
                seg(g, [[x, y], [x + (i % 2 ? 2.4 : -2.2), y - 9]], p.leaf, 1.3));
        }
    };

    /* 每界一到两件大件：十二界各有一样镇界之物，虎、羊、狗三界各两件。
       名字一律「界名 + 驼峰」，与 props.js 那七十六件互不相干。 */
    const REALM_BIG = {
        rat: ["ratLongTable"],
        ox: ["oxStoneTrough"],
        rabbit: ["rabbitMoonWell"],
        snake: ["snakeLampPost"],
        horse: ["horseBanner"],
        sheep: ["sheepFoldYard", "sheepCloudAltar"],
        monkey: ["monkeyVineFence"],
        chicken: ["chickenGrainTray"],
        dog: ["dogBoundaryStone", "dogRuinAltar"],
        pig: ["pigStiltGranary"],
        tiger: ["tigerStoneMill", "tigerBeastDen"],
        dragon: ["dragonGateTower"]
    };

    function kindsOf(frame) {
        const list = Object.prototype.hasOwnProperty.call(REALM_BIG, realmOf(frame)) ? REALM_BIG[realmOf(frame)] : null;
        return Array.isArray(list) ? list.slice() : [];
    }

    function draw(ctx, frame, kind, px, py, ts) {
        if (!ctx || !frame || !enabled(frame)) return false;
        const paint = typeof kind === "string" && Object.prototype.hasOwnProperty.call(KINDS, kind) ? KINDS[kind] : null;
        if (typeof paint !== "function") return false;
        const span = Object.prototype.hasOwnProperty.call(FOOTPRINT, kind) ? FOOTPRINT[kind] : null;
        if (!Array.isArray(span)) return false;
        const cols = span[0], rows = span[1];
        const tile = Number(frame.tile);
        if (!(tile > 0) || !Number.isFinite(px) || !Number.isFinite(py)) return false;
        const src = paletteOf(frame);
        if (!src) return false;
        const shadow = SHADOW[kind];
        if (!Array.isArray(shadow)) return false;
        /* 占位的半宽半高（设计单位）：落点余量、通用长草都按这个收 */
        const hw = cols * UNIT / 2, hh = rows * UNIT / 2;
        const ox = Number(frame.ox) || 0, oy = Number(frame.oy) || 0;
        const cx = Math.round((px - ox) / tile), cy = Math.round((py - oy) / tile);
        const v = hash(cx, cy, 317);
        /* 完好 / 破败：与 props.js 同一个 hash、同一个盐、同一个比例——
           两册陈设坏在同一片格子上，地图才不至于「小件荒了、大件崭新」。 */
        WORN = hash(cx, cy, 911) < WORN_RATIO;
        /* 动效时钟：减动效或破败一律归零（灯熄、磨停）。只认 frame.reduceMotion。 */
        MOTION = (frame.reduceMotion === true || WORN) ? 0 : (Number(ts) || 0);
        try {
            ctx.save();
            ctx.translate(px + cols * tile / 2, py + rows * tile / 2);
            ctx.scale(tile / UNIT, tile / UNIT);
            /* 落地影：一枚压扁的平涂墨椭圆，把整件「按」在地上。
               画在任何歪倒之前，四边都收在占位里。
               起笔必须是路径（beginPath 在最前），完好态第一笔才不是透明度；
               破败态第一笔得是压淡，所以破败时把影子的淡度提到前面当第一笔。 */
            const shadowAlpha = WORN ? 0.14 : 0.19;
            if (WORN) ctx.globalAlpha = shadowAlpha;
            ctx.beginPath();
            ctx.globalAlpha = shadowAlpha;
            ctx.fillStyle = src.ink.INK;
            ctx.ellipse(shadow[0], shadow[1], shadow[2], shadow[3], 0, 0, TAU);
            ctx.fill();
            ctx.globalAlpha = 1;
            if (WORN) {
                /* 破败三样：整件压淡 + 立着的歪倒 + 贴地长草长苔；
                   裂纹、缺角、空位这些只有本件自己知道落点的，在各件画法里补。 */
                ctx.globalAlpha = 0.78;
                if (TOPPLE[kind] === 1) {
                    /* 大件比一格陈设重，歪得比小件收敛：最多三度出头，且略收一号 */
                    const lean = (hash(cx, cy, 733) < 0.5 ? -1 : 1) * (0.03 + hash(cx, cy, 577) * 0.025);
                    ctx.translate(0, hh - 4); ctx.rotate(lean); ctx.scale(0.95, 0.95); ctx.translate(0, -(hh - 4));
                }
                paint(ctx, src.pal, src.ink, v);
                ctx.globalAlpha = 1;
                wornOver(ctx, src.pal, src.ink, v, hw, hh);
            } else {
                paint(ctx, src.pal, src.ink, v);
            }
            ctx.restore();
        } catch (e) {
            try { ctx.restore(); } catch (e2) { /* 画布已不可用 */ }
            return false;
        } finally {
            MOTION = 0;
            WORN = false;
        }
        return true;
    }

    root.MapPropsBig = { KINDS, FOOTPRINT, draw, kindsOf, enabled };
    if (typeof module !== "undefined" && module.exports) module.exports = root.MapPropsBig;
})(typeof globalThis !== "undefined" ? globalThis : window);
