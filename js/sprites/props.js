/* =========================================================
 * props.js —— 十二界的「陈设」：每界六到七件一眼认得出的静物
 *
 * 为什么单独一个模块：地图上除了树、岩、水、草，还欠一层「人住过的痕迹」——
 * 土灶、水车、月洞门、鸡舍、龙门。scenery.js 管的是地貌三层（地/贴花/空气），
 * 这里管的是陈设：同一格画一件，尺寸不许出一个 tile。
 *
 * 零素材：全部 Canvas 2D 路径，不引任何外部文件。
 * 配色只读真源：风格字母走 GameMapData.sceneryStyleOf，调色板走 MapScenery.presetOf，
 * 墨色与点染走 MapMarks.COLORS——本文件一个色值都不另抄。
 * 降级：kind 未知 / 模块停用 / 配色源缺失 / 画不出来时安静返回 false，绝不抛异常。
 *
 * 确定性：同一格同一 ts 画出来必须一样。不用 Math.random，"随机"只来自下面的
 * 纯函数哈希（按格坐标取）。
 *
 * 动效：只有「本来就该动」的那几件用 ts（灶火、水车、风车、水晶、青苔井、晒谷匾），
 * 其余陈设照旧是静物——全都在动会吵。动效一律是 ts 的纯函数（sin / 取模），
 * 同一 ts 两次画出来一模一样；减动效（frame.reduceMotion === true）下时钟恒为 0，
 * 画出来的就是 ts=0 那一帧。调用方不传 reduceMotion 就是「照常动」，
 * 本文件不擅自去读全局开关。
 *
 * 完好 / 破败（三期）：同一件陈设按格坐标分两种样子——完好的照旧画；破败的褪色、歪倒、
 * 长草长苔，动效陈设一律熄火停转（不是照旧转）。状态由 draw() 内部按格坐标定死，
 * 调用方什么都不用传，kindsOf 报的还是同一批名字，同一个 kind 名两态都画得出。
 *
 * 四期：每界再添两件（十二界合计七十六件），一律排在各界原有陈设之后——
 * 原有五十二件的名字、下标与画法一个字不动。两态的规矩照旧：破败态仍由同一个
 * WORN_RATIO 按格坐标定死，各件在自己的画法里补「该件自补的缺角 / 裂纹 / 翻倒 / 空置」。
 * ========================================================= */
(function (root) {
    "use strict";

    const TAU = Math.PI * 2;
    const BOX = 32;   /* 设计稿一格 32×32，原点在格心，四边留 1px 给描边 */

    /* 动效时钟（毫秒）：draw() 在调用画法前写入、画完清零。
       画法签名仍是 (g, pal, ink, v)——外部一律走 draw()，别直接调 KINDS。 */
    let MOTION = 0;

    /* 破败态：同样由 draw() 在调用画法前按格坐标定好、画完清回 false。
       画法签名不变——各件在自己的画法里读它，决定哪些东西该没了。 */
    let WORN = false;
    /* 约四成格子破败：太少看不出「这一界荒了」，太多又像没有一件好的 */
    const WORN_RATIO = 0.4;

    /* 把毫秒折成 0..1 的循环相位；负时间也归一，t=0 时恒为 0 */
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
        /* 👑 手绘总开关：关掉后陈设退回 emoji／原地图（与 scenery off 同一降级链） */
        if (o && (o.scenery === "off" || o.bossArt === false)) return false;
        return frame.airOn !== false;
    }

    function paletteOf(frame) {
        const M = root.GameMapData, S = root.MapScenery, C = root.MapMarks && root.MapMarks.COLORS;
        if (!M || typeof M.sceneryStyleOf !== "function") return null;
        if (!S || typeof S.presetOf !== "function") return null;
        if (!C || !C.INK || !C.PAPER) return null;
        const zid = realmOf(frame);
        /* 子鼠的 style 真源就是 null，presetOf 认「zid=rat 且 style=null」才回落 D；
           这里把界名归一成 zid，realm 写法也能吃到同一套调色板。 */
        const pal = S.presetOf(Object.assign({}, frame, { zid, style: M.sceneryStyleOf(zid) }));
        return pal ? { pal, ink: C } : null;
    }

    /* ---------- 画笔：墨线圆头、平涂、留白 ---------- */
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

    function box(g, x, y, w, h, r, fill, edge, lw) {
        const rr = Math.max(0, Math.min(r, w / 2, h / 2));
        g.beginPath();
        g.moveTo(x + rr, y);
        g.lineTo(x + w - rr, y); g.quadraticCurveTo(x + w, y, x + w, y + rr);
        g.lineTo(x + w, y + h - rr); g.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
        g.lineTo(x + rr, y + h); g.quadraticCurveTo(x, y + h, x, y + h - rr);
        g.lineTo(x, y + rr); g.quadraticCurveTo(x, y, x + rr, y);
        g.closePath();
        if (fill) { g.fillStyle = fill; g.fill(); }
        if (edge) { pen(g, edge, lw || 1.1); g.stroke(); }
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

    /* 拱形洞：灶膛、鸡舍门、狗屋门、月洞都从这一笔来 */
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

    /* 四角星：晶面微光用，r 是芒长 */
    function sparkle(g, x, y, r, fill) {
        const k = r * 0.3;
        shape(g, [[x, y - r], [x + k, y - k], [x + r, y], [x + k, y + k],
            [x, y + r], [x - k, y + k], [x - r, y], [x - k, y - k]], fill);
    }

    /* 桃核：一头尖一头圆，表面一道中缝两道沟。
       椭圆在 32px 下只读成「一堆坚果」，尖头 + 沟才读成「核」。 */
    function pit(g, x, y, s, rot, fill, edge, groove) {
        const cs = Math.cos(rot), sn = Math.sin(rot);
        const at = (u, w) => [x + u * cs - w * sn, y + u * sn + w * cs];
        const pts = [];
        for (let i = 0; i < 12; i++) {
            const a = i / 12 * TAU, cu = Math.cos(a), sw = Math.sin(a);
            pts.push(at(cu * s * 1.18, sw * s * 0.8 * (1 - 0.5 * Math.max(0, cu))));
        }
        shape(g, pts, fill, edge, 1);
        seg(g, [at(-s * 0.78, 0), at(s * 0.62, 0)], groove, 0.7);
        seg(g, [at(-s * 0.5, -s * 0.36), at(s * 0.1, -s * 0.42)], groove, 0.6);
        seg(g, [at(-s * 0.5, s * 0.36), at(s * 0.1, s * 0.42)], groove, 0.6);
    }

    /* ---------- 破败态的通用笔触（裂纹 / 杂草） ---------- */
    /* 一道折线裂纹：从 (x,y) 起往 dir 方向折三段。落点由各件自己给——
       只有它知道自己哪一块有料，通用层猜不准就不猜。 */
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

    /* 一丛杂草：贴地往上斜的三根，草色跟着本界调色板走 */
    function weed(g, x, y, h, p) {
        seg(g, [[x, y], [x - 1.5, y - h]], p.leaf, 1.1);
        seg(g, [[x + 1.4, y], [x + 2.8, y - h * 0.78]], p.leafLight, 1.1);
        seg(g, [[x + 0.5, y], [x + 0.3, y - h * 1.12]], p.leafDark, 0.9);
    }

    /* 立着的东西歪了才叫破败：石头、泥塘、摊在地上的笸箩不歪 */
    const TOPPLE = {
        ratHearth: 1, ratGranary: 1, ratOilLamp: 1, oxWaterwheel: 1, oxPlow: 1,
        rabbitOsmanthus: 1, rabbitMortar: 1, rabbitMoonGate: 1, snakeMossWell: 1, snakeStoneLamp: 1,
        horseWindmill: 1, horseHitchPost: 1, horseSaddleRack: 1, sheepStele: 1, sheepMilkPail: 1,
        monkeyTrellis: 1, monkeyStoneStool: 1, chickenCoop: 1, chickenGranary: 1,
        dogKennel: 1, dogMarker: 1, pigSlopBucket: 1, pigMushroomRack: 1, pigSlopVat: 1,
        tigerDeadwood: 1, dragonPillar: 1, dragonCoilBase: 1, dragonCenser: 1, dragonGate: 1,
        /* 四期新增：立着的歪，摊在地上的不歪 */
        ratBambooCage: 1, ratOilJar: 1, oxBellRack: 1, rabbitWineJar: 1, horseSieve: 1,
        sheepBell: 1, monkeyWineJar: 1, chickenDuster: 1, dogWhistle: 1, pigSlopLadle: 1,
        pigScarecrow: 1, tigerFangString: 1, dragonCloudDrum: 1
    };

    /* 破败态通用层：长草两丛 + 苔斑两块（贴地长，落在哪都不会悬空）。
       褪色与倾倒由 draw() 统一加；裂纹、缺角这类只有本件自己知道落点的，在各件画法里补。 */
    function wornOver(g, p, c, v) {
        weed(g, -10 + v * 5, 13.2, 4.6, p);
        weed(g, 6 + v * 5, 13.2, 3.8, p);
        fade(g, 0.8, () => {
            oval(g, -3 + v * 6, 12.8, 3.4, 1.5, p.leaf);
            oval(g, 2 - v * 4, 13.4, 2.6, 1.2, p.leafDark);
        });
    }

    /* =========================================================
     * 陈设：每件画在 32×32 的格心里，坐标一律限制在 ±15 以内。
     * 气质从界名与本界那枚果推出来（子鼠灶角椰宝、丑牛埂上沙梨、卯兔月宫寿桃…）。
     * 三期起每件都认 WORN：破败时在自己身上补裂纹、缺角，或熄火停转。
     * ========================================================= */
    const KINDS = {
        /* ---------- 子鼠：灶角一隅 ---------- */
        ratHearth(g, p, c) {
            /* 灶火：三簇火舌各按自己的周期跳（周期不同 → 不会齐步走），t=0 时就是原来那一帧 */
            const k1 = Math.sin(MOTION / 118) * 1.3, k2 = Math.sin(MOTION / 83),
                k3 = Math.sin(MOTION / 151) * 1.5;
            shape(g, [[-11, 12], [-11, 1], [-8.5, -2.5], [8.5, -2.5], [11, 1], [11, 12]], p.rock, c.INK, 1.2);
            oval(g, 0, -2.5, 10.5, 3, p.rockLight, c.INK, 1);
            arch(g, 0, 6.5, 5.5, 12, c.INK);
            if (WORN) {
                /* 破败：灶膛里只剩一摊冷灰，火舌没了；灶身裂一道 */
                oval(g, 0, 10.4, 3.8, 1.4, c.SLATE);
                crack(g, -7, 0.4, 2.4, 1.15, c.INK);
            } else {
                shape(g, [[-3.4, 11.6], [-1.4 + k1 * 0.3, 5.6 - k1], [0.2, 8.6 - k2],
                    [1.8 + k3 * 0.3, 4.6 - k3], [3.4, 11.6]], c.CINNABAR);
                shape(g, [[-1.5, 11.6], [k2 * 0.4, 7.6 - k2 * 0.9], [1.5, 11.6]], c.GAMBOGE);
            }
            oval(g, -1, -5.4, 6.2, 2.5, c.SLATE, c.INK, 1);
            dot(g, -1, -8.2, 1.2, c.INK);
            shape(g, [[6.4, -3.4], [6.4, -10.5], [9.8, -10.5], [9.8, -3.4]], p.rock, c.INK, 1.1);
            /* 烟：两团淡雾随动效时钟左右飘（破败态灶都熄了，自然没烟） */
            if (!WORN) {
                const s = Math.sin(MOTION / 640);
                fade(g, 0.6, () => { dot(g, 8.1 + s * 0.9, -12.4, 1.5, p.mist); dot(g, 6.2 - s * 1.1, -13.6, 1, p.mist); });
            }
        },
        ratFirewood(g, p, c) {
            [[-12, 6, 20, 6], [-10, 0, 20, 6], [-7, -6, 17, 6]].forEach(([x, y, w, h], i) => {
                if (WORN && i === 2) return;      /* 破败：最上头那根早烧没了 */
                box(g, x, y, w, h, 2.5, i % 2 ? p.trunk : p.rock, c.INK, 1.1);
                oval(g, x + w, y + h / 2, 2.2, h / 2, p.rockLight, c.INK, 0.9);
                dot(g, x + w, y + h / 2, 0.9, c.INK);
            });
            if (WORN) box(g, 3.6, 9.4, 9.4, 4.6, 2.2, p.trunk, c.INK, 1);   /* 滚落的一根 */
            const top = WORN ? -0.4 : -6.5;
            seg(g, [[-2, top], [-2, 12.5]], c.CINNABAR, 1.3);
            seg(g, [[1, top], [1, 12.5]], c.CINNABAR, 1.3);
        },
        ratCocoBowl(g, p, c) {
            oval(g, 0, 10.5, 8, 2.2, p.rockLight, c.INK, 1);
            g.beginPath();
            g.moveTo(-9, -1); g.lineTo(9, -1);
            g.quadraticCurveTo(8, 10, 0, 10); g.quadraticCurveTo(-8, 10, -9, -1);
            g.closePath();
            g.fillStyle = c.OCHRE; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            oval(g, 0, -1, 9, 2.8, c.PAPER, c.INK, 1.1);
            oval(g, 0, -0.6, 6.4, 1.7, WORN ? p.groundDark : p.air);   /* 破败：碗里的水早干了 */
            seg(g, [[-5, 3], [-3.4, 7]], c.INK, 0.7);
            seg(g, [[0, 3.4], [0, 8]], c.INK, 0.7);
            seg(g, [[5, 3], [3.4, 7]], c.INK, 0.7);
            if (WORN) crack(g, -4, 2.6, 2.2, 1.2, c.INK); else seg(g, [[3, -2], [8, -11]], c.GAMBOGE, 1.5);
        },

        /* ---------- 丑牛：水埂农具 ---------- */
        oxWaterwheel(g, p, c) {
            const rot = MOTION / 1500;      /* 轮辐转：t=0 时就是原来那一帧 */
            seg(g, [[-8, 13], [0, 1], [8, 13]], p.trunk, 2);
            seg(g, [[-5, 8], [5, 8]], p.trunk, 1.4);
            ring(g, 0, 0, 10.5, 10.5, c.INK, 1.4);
            ring(g, 0, 0, 6, 6, p.trunk, 1);
            for (let i = 0; i < 8; i++) {
                if (WORN && i === 2) continue;      /* 破败：断了一根轮辐，轮子也不再转 */
                const a = i * TAU / 8 + 0.2 + rot, ca = Math.cos(a), sa = Math.sin(a);
                seg(g, [[ca * 2, sa * 2], [ca * 10.5, sa * 10.5]], p.trunk, 1);
                seg(g, [[ca * 10.5, sa * 10.5], [ca * 12.6, sa * 12.6]], c.INK, 1.6);
            }
            oval(g, 0, 0, 2.2, 2.2, c.BRONZE, c.INK, 0.9);
            seg(g, [[-13, 13.4], [13, 13.4]], c.AZURITE, 1.2);
            /* 溅起的水花：两滴各按自己的周期起落（破败态水车停了，水花也就没了） */
            if (!WORN) {
                dot(g, 9, 11 - Math.abs(Math.sin(MOTION / 520)) * 2.6, 1.1, p.air);
                dot(g, -10, 11.5 - Math.abs(Math.sin(MOTION / 430)) * 2.4, 1, p.air);
            }
        },
        oxPlow(g, p, c) {
            /* 二期重画：原来全是细线，32px 下只读成「几根棍」。
               改成实心块面 + 墨边：铜铧（最大最亮的一块）+ 木犁底 + 曲辕 + 后仰的扶手。 */
            oval(g, 0, 12.8, 12.6, 1.8, p.groundDark);
            /* 犁箭：把辕顶在底上的那根立木（在铧后面） */
            shape(g, [[1.2, 10.6], [2.2, 1.4], [4.6, 2], [3.8, 10.8]], p.trunk, c.INK, 1);
            /* 犁铧：铜色楔形，尖朝前下——全件最大最亮的一块，32px 下靠它认出「犁」 */
            shape(g, [[13.6, 12.6], [3.8, 13], [1.8, 1.8]], c.BRONZE, c.INK, 1.2);
            seg(g, [[13.6, 12.6], [4.8, 8.2]], c.INK, 0.7);
            /* 犁底：粗木横梁，从扶手一路托到铧 */
            shape(g, [[-11, 10.2], [5.2, 10.8], [5.2, 13], [-11, 12.8]], p.trunk, c.INK, 1.1);
            /* 犁辕：从扶手弯到铧背的粗弧，墨边包木芯 */
            g.beginPath();
            g.moveTo(-10.6, -5.4); g.quadraticCurveTo(-2, -11, 2.6, 2.6);
            pen(g, c.INK, 4.4); g.stroke();
            pen(g, p.trunk, 2.4); g.stroke();
            /* 犁梢：后端立起、略向后仰的扶手，顶上一截横握把 */
            shape(g, [[-13.2, -10.4], [-9.8, -10.4], [-8.2, 12.8], [-11.4, 12.8]], p.trunk, c.INK, 1.1);
            seg(g, [[-13.8, -11.4], [-9, -11.4]], c.INK, 2.4);
            /* 翻起的土：铧后两道垄（破败态犁早歇了，土也没翻） */
            if (WORN) crack(g, 6.4, 5.6, 2, 0.95, c.INK);
            else [[-6, 13.4], [-2.6, 13.4]].forEach(([x, y], i) =>
                seg(g, [[x, y], [x + 1.6, y - (i ? 2.6 : 2.8)]], p.groundDark, 1.1));
        },
        oxRidgeStone(g, p, c) {
            shape(g, [[-11, 11], [-9, 1], [-2, -3], [6, -1], [10, 5], [11, 11]], p.rock, c.INK, 1.2);
            shape(g, [[-9, 1], [-2, -3], [1, 3], [-5, 8], [-11, 11]], p.rockLight);
            shape(g, [[8, 11], [9, 6], [13, 7], [13, 11]], p.rockLight, c.INK, 1);
            if (WORN) {
                /* 破败：枝头那枚梨早落到了地上 */
                oval(g, 4.4, 10.4, 2.6, 2.4, c.GAMBOGE, c.INK, 0.9);
                crack(g, -6, 2, 2.2, 1.2, c.INK);
            } else {
                oval(g, -1, -6.5, 3.2, 3.6, c.GAMBOGE, c.INK, 1);
                seg(g, [[-1, -10], [-0.4, -12]], p.trunk, 1);
            }
            seg(g, [[-12, 11], [-13, 6]], p.leaf, 1.1);
            seg(g, [[-10.5, 11], [-10, 5.5]], p.leafLight, 1.1);
            seg(g, [[4, 11], [5, 6.5]], p.leaf, 1.1);
        },

        /* ---------- 卯兔：月宫小景 ---------- */
        rabbitOsmanthus(g, p, c) {
            oval(g, 0, 13, 6, 1.6, p.rock, c.INK, 0.9);
            seg(g, [[0, 13], [0, 0]], p.trunk, 2.6);
            seg(g, [[0, 5], [-5, 0]], p.trunk, 1.5);
            seg(g, [[0, 3], [5, -1]], p.trunk, 1.5);
            oval(g, -6, -4.5, 6, 5.4, p.leaf, c.INK, 1.1);
            oval(g, 5.5, -5.5, 6.4, 5.6, p.leafLight, c.INK, 1.1);
            oval(g, 0, -8.4, 6, 4.6, p.leaf, c.INK, 1.1);
            [[-8, -4], [-3, -8], [3, -10], [8, -6], [0, -5], [-5, -1], [6, -1]].forEach(([x, y], i) => {
                if (WORN && i % 2) return;         /* 破败：花早落了一半 */
                dot(g, x, y, 1.1, c.GAMBOGE);
            });
            if (WORN) oval(g, 10.2, 10.6, 2.4, 2.2, c.CINNABAR, c.INK, 0.9);   /* 果也落了地 */
            else { oval(g, 9.5, 2, 2.6, 2.8, c.CINNABAR, c.INK, 0.9); dot(g, 8.8, 1.3, 0.8, c.PAPER); }
        },
        rabbitMortar(g, p, c) {
            oval(g, 0, 11, 8, 1.8, p.rock, c.INK, 1);
            shape(g, [[-9, -2], [9, -2], [6.5, 11], [-6.5, 11]], p.rockLight, c.INK, 1.2);
            seg(g, [[-7.6, 4], [7.6, 4]], c.INK, 0.7);
            oval(g, 0, -2, 9, 3, p.groundDark, c.INK, 1.1);
            seg(g, [[1, -1], [8.5, -12.5]], p.trunk, 2.6);
            dot(g, 8.5, -12.5, 1.8, p.trunk);
            if (WORN) crack(g, -3, 0.4, 2.4, 1.2, c.INK);      /* 破败：臼身裂了，臼里也空了 */
            else { dot(g, -2, -2, 1, c.GAMBOGE); dot(g, 1.5, -1.4, 0.9, c.GAMBOGE); }
        },
        rabbitMoonGate(g, p, c) {
            shape(g, [[-13, 12], [-13, -9], [13, -9], [13, 12]], p.rockLight, c.INK, 1.2);
            shape(g, [[-14, -9], [14, -9], [12, -12.5], [-12, -12.5]], c.SLATE, c.INK, 1);
            dot(g, 0, 2, 8.5, c.PAPER);
            ring(g, 0, 2, 8.5, 8.5, c.INK, 1.3);
            if (WORN) {
                /* 破败：门洞里那丛桂早枯了，墙皮掉了一角 */
                shape(g, [[13, -9], [13, -3.4], [9.4, -9]], p.rock, c.INK, 0.9);
                crack(g, 8, -1, 2.4, 1.25, c.INK);
            } else {
                seg(g, [[-5, 6], [-1, 1], [3, 4], [6, 0]], p.leafDark, 1);
                dot(g, -2, -1, 1.2, c.GAMBOGE);
                dot(g, 4, -1.5, 1.1, c.GAMBOGE);
            }
            seg(g, [[-13, 12.6], [13, 12.6]], c.INK, 1.2);
            oval(g, -10.5, 7, 1.6, 1, p.leaf);
        },

        /* ---------- 巳蛇：阴凉石缝 ---------- */
        snakeCrevice(g, p, c) {
            /* 二期重画：原来只有石缝 + 一截朱砂蛇信，读成「两块石头」。
               把缝拉宽、让一条石绿蛇从缝里盘出来（墨边包身、头顶蛇信），缝才读成「蛇的窝」。 */
            shape(g, [[-13, 11], [-12, -3], [-7, -11], [-2.6, -6.6], [-3.2, 11]], p.rock, c.INK, 1.2);
            shape(g, [[3.2, 11], [2.6, -4.6], [7, -11], [12, -5], [13, 11]], p.rockLight, c.INK, 1.2);
            shape(g, [[-3.2, 11], [-2.6, -6.6], [2.6, -4.6], [3.2, 11]], c.INK);
            /* 左岩上的裂纹 */
            seg(g, [[-10, -4], [-7.6, 0.6], [-9.4, 4.4]], c.INK, 0.7);
            /* 蛇身：墨边包石绿，从缝底盘上来，头探出缝口 */
            const body = [[0, 10.4], [0.2, 5], [-1.4, 0.6], [0.8, -3.4], [-0.6, -7.2]];
            seg(g, body, c.INK, 5);
            seg(g, body, c.MALACHITE, 3);
            oval(g, -0.6, -8.6, 3, 2.4, c.MALACHITE, c.INK, 1);
            dot(g, -1.7, -9, 0.9, c.PAPER);
            dot(g, -1.7, -9, 0.45, c.INK);
            seg(g, [[-0.6, -10.8], [-0.6, -12.6]], c.CINNABAR, 0.9);
            seg(g, [[-0.6, -12.6], [-2, -14]], c.CINNABAR, 0.8);
            seg(g, [[-0.6, -12.6], [0.8, -14]], c.CINNABAR, 0.8);
            /* 缝口两侧的苔 */
            [[-9.6, 6], [8.4, 5], [9.6, -1]].forEach(([x, y]) => oval(g, x, y, 2.2, 1.2, p.leaf));
            oval(g, 6, 8.6, 2.4, 1.3, p.leafLight);
            /* 破败：缝口叫苔封了一半，右岩也裂了（蛇还在——它是这缝的住户，不是陈设的装饰） */
            if (WORN) {
                oval(g, -5.6, 8.4, 3, 1.6, p.leaf);
                oval(g, 6.4, 8.8, 2.8, 1.5, p.leafLight);
                crack(g, 6.4, -2.4, 2.4, 1.2, c.INK);
            }
        },
        snakeMossWell(g, p, c) {
            const top = WORN ? -6.4 : -11;      /* 破败：右边那根支架折了，横梁跟着塌下来 */
            seg(g, [[-10, 1], [-10, -11]], p.trunk, 1.8);
            seg(g, [[10, 1], [10, top]], p.trunk, 1.8);
            seg(g, [[-11.5, -11], [WORN ? 5 : 11.5, top]], p.trunk, 2);
            g.beginPath();
            g.moveTo(-9, 0); g.lineTo(-9, 10); g.quadraticCurveTo(0, 13.6, 9, 10); g.lineTo(9, 0);
            g.closePath();
            g.fillStyle = p.rockLight; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            seg(g, [[-9, 5], [9, 5]], c.INK, 0.7);
            oval(g, 0, 0, 9, 3.4, p.rock, c.INK, 1.1);
            oval(g, 0, 0.2, 6.4, 2.2, c.INK);
            /* 水面涟漪：两圈各按 1600ms 一轮往外扩，扩到井口就淡掉（破败态井水是死的） */
            if (!WORN) {
                for (let k = 0; k < 2; k++) {
                    const ph = phaseOf(MOTION + k * 800, 1600);
                    fade(g, (1 - ph) * 0.8, () => ring(g, 0, 0.2, 1 + ph * 4.8, 0.4 + ph * 1.5, c.PAPER, 0.8));
                }
            }
            oval(g, -6, 7, 2.6, 1.5, p.leaf);
            oval(g, 5, 3, 2.2, 1.3, p.leafLight);
            oval(g, 2, 9, 2.8, 1.4, p.leaf);
            if (WORN) {
                /* 破败：吊桶掉在井沿上，绳子早断了 */
                shape(g, [[-2.5, -3.6], [2.5, -3.6], [2, 0.6], [-2, 0.6]], p.trunk, c.INK, 0.9);
                crack(g, -5.4, 5.6, 2.2, 1.2, c.INK);
            } else {
                seg(g, [[0, -11], [0, -5]], c.INK, 0.8);
                shape(g, [[-2.5, -5], [2.5, -5], [2, -1], [-2, -1]], p.trunk, c.INK, 0.9);
            }
        },
        snakeShed(g, p, c) {
            const pts = [];
            for (let i = 0; i <= 12; i++) {
                const t = i / 12;
                pts.push([-10 + t * 21, Math.sin(t * 5.2 + 0.4) * 5.5 - 1]);
            }
            oval(g, -10.5, pts[0][1], 3, 2.3, c.PAPER, c.INK, 0.9);
            dot(g, -11.4, pts[0][1] - 0.8, 0.7, c.INK);
            g.beginPath();
            pts.forEach(([x, y], i) => {
                const w = 2.6 * (1 - i / 16);
                if (i) g.lineTo(x, y - w); else g.moveTo(x, y - w);
            });
            for (let i = pts.length - 1; i >= 0; i--) {
                const w = 2.6 * (1 - i / 16);
                g.lineTo(pts[i][0], pts[i][1] + w);
            }
            g.closePath();
            fade(g, 0.8, () => { g.fillStyle = c.PAPER; g.fill(); });
            pen(g, c.INK, 0.9); g.stroke();
            pts.forEach(([x, y], i) => {
                if (i % 2 === 0 && i > 0) seg(g, [[x, y - 1.5], [x + 1, y], [x, y + 1.5]], p.leafDark, 0.6);
            });
        },

        /* ---------- 午马：风口牧地 ---------- */
        horseWindmill(g, p, c) {
            const rot = MOTION / 1300;      /* 叶片转：t=0 时就是原来那一帧 */
            shape(g, [[-4.5, 13], [-2, -2], [2, -2], [4.5, 13]], p.rockLight, c.INK, 1.2);
            shape(g, [[-1.6, 13], [-1.6, 8], [1.6, 8], [1.6, 13]], p.groundDark, c.INK, 0.9);
            for (let i = 0; i < 4; i++) {
                if (WORN && i === 1) continue;      /* 破败：折了一片叶，风车也不转了 */
                const a = Math.PI / 4 + i * Math.PI / 2 + rot, ca = Math.cos(a), sa = Math.sin(a);
                shape(g, [[ca * 2 - sa * 0.8, -3 + sa * 2 + ca * 0.8], [ca * 11 - sa * 2.2, -3 + sa * 11 + ca * 2.2],
                    [ca * 11 + sa * 2.2, -3 + sa * 11 - ca * 2.2], [ca * 2 + sa * 0.8, -3 + sa * 2 - ca * 0.8]], p.air, c.INK, 1);
            }
            oval(g, 0, -3, 1.8, 1.8, c.BRONZE, c.INK, 0.8);
            /* 风口那两缕风：随动效时钟轻轻起伏（破败态风车不转，风也吹不动了） */
            if (!WORN) {
                const w = Math.sin(MOTION / 420);
                seg(g, [[-13, -8 + w * 0.8], [-9, -9 + w * 0.8]], p.air, 1);
                seg(g, [[9, 5 - w * 0.8], [13, 4 - w * 0.8]], p.air, 1);
            }
            oval(g, -10, 11, 3, 2.6, c.GAMBOGE, c.INK, 0.9);
            seg(g, [[-11.5, 10.5], [-9, 11.5]], c.INK, 0.6);
        },
        horseHitchPost(g, p, c) {
            /* 二期重画：原来那道朱砂大弧读成「套索」。改成缠在桩上的两圈绳 + 一个结 + 两条垂下的绳头。 */
            oval(g, 0, 13, 6.5, 1.6, p.groundDark);
            /* 桩身加粗到 5px，32px 下才立得住 */
            shape(g, [[-2.6, 13], [-2.6, -5.4], [2.6, -5.4], [2.6, 13]], p.trunk, c.INK, 1.2);
            /* 桩头：石雕莲苞 */
            oval(g, 0, -8, 4.4, 3.6, p.rockLight, c.INK, 1.2);
            seg(g, [[-3.4, -8], [3.4, -8]], c.INK, 0.7);
            dot(g, 0, -12.2, 1.3, c.INK);
            /* 红绳：两圈缠桩 + 结 + 两条绳头（破败：绳早解走了，只剩光秃秃一根桩） */
            if (WORN) crack(g, -1, 3, 2.2, 1.2, c.INK);
            else {
                seg(g, [[-3.6, -1.4], [3.6, -1.4]], c.CINNABAR, 1.6);
                seg(g, [[-3.6, 1.2], [3.6, 1.2]], c.CINNABAR, 1.6);
                dot(g, 3.8, -0.1, 1.9, c.CINNABAR);
                seg(g, [[4.2, 1.2], [6.6, 6.2]], c.CINNABAR, 1.3);
                seg(g, [[3.4, 1.4], [2.6, 6.8]], c.CINNABAR, 1.3);
                dot(g, 6.8, 6.8, 1.1, c.CINNABAR);
                dot(g, 2.5, 7.4, 1.1, c.CINNABAR);
            }
            seg(g, [[-8, 13], [-9.5, 8]], p.leaf, 1.1);
            seg(g, [[-6.5, 13], [-6, 7.5]], p.leafLight, 1.1);
        },
        horseTrough(g, p, c) {
            seg(g, [[-9, 8], [-10, 13]], p.trunk, 2);
            seg(g, [[9, 8], [10, 13]], p.trunk, 2);
            shape(g, [[-12, -2], [12, -2], [10, 9], [-10, 9]], p.trunk, c.INK, 1.2);
            oval(g, 0, -2, 12, 3.2, WORN ? p.groundDark : c.AZURITE, c.INK, 1.1);   /* 破败：水早干了 */
            if (WORN) crack(g, -6, 3, 2.4, 1.2, c.INK);
            else {
                seg(g, [[-6, -2.4], [-1, -1.6]], c.PAPER, 0.8);
                seg(g, [[2, -2.8], [7, -2]], c.PAPER, 0.8);
            }
            seg(g, [[-11.2, 3], [11.2, 3]], c.INK, 0.7);
            seg(g, [[-4, 0.6], [-3.4, 9]], c.INK, 0.7);
            seg(g, [[4, 0.6], [3.4, 9]], c.INK, 0.7);
        },

        /* ---------- 未羊：云径石畔 ---------- */
        sheepStele(g, p, c) {
            shape(g, [[-9.5, 13], [-9.5, 10], [9.5, 10], [9.5, 13]], p.rock, c.INK, 1.1);
            g.beginPath();
            g.moveTo(-6, 10); g.lineTo(-6, -7); g.arc(0, -7, 6, Math.PI, 0); g.lineTo(6, 10);
            g.closePath();
            g.fillStyle = p.rockLight; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            if (WORN) crack(g, 1.4, -5.4, 2.6, 1.3, c.INK);      /* 破败：碑文早叫风雨磨平了，碑身裂一道 */
            else {
                spiral(g, 0, -5, 3.6, c.AZURITE, 0.9, 1.4);
                spiral(g, 0, 2, 3.2, c.AZURITE, 0.9, 1.3);
            }
            oval(g, -5, 8, 2, 1.1, p.leaf);
            oval(g, 5.5, 8.5, 1.6, 1, p.leafLight);
        },
        sheepFold(g, p, c, v) {
            if (WORN) {      /* 破败：上头那道横栏断成两截 */
                seg(g, [[-13, -3], [-3, -3]], p.trunk, 2);
                seg(g, [[1.6, -0.6], [13, -3]], p.trunk, 2);
            } else seg(g, [[-13, -3], [13, -3]], p.trunk, 2);
            seg(g, [[-13, 4], [13, 4]], p.trunk, 2);
            [[-11, 13], [-3.5, 13], [4, 13], [11.5, 13]].forEach(([x]) =>
                shape(g, [[x - 1.4, 13], [x - 1.4, -8], [x + 1.4, -8], [x + 1.4, 13]], p.trunk, c.INK, 1));
            const wx = v > 0.5 ? 0.5 : -0.5;
            oval(g, wx, -7.5, 3.2, 2.3, c.PAPER, c.INK, 0.9);
            oval(g, wx + 2.4, -6.2, 2, 1.8, c.PAPER, c.INK, 0.9);
            [[-8, 13], [-7, 12], [8, 13]].forEach(([x, y], i) =>
                seg(g, [[x, y], [x + (i % 2 ? 1.2 : -1.2), y - 4]], p.leaf, 1));
        },
        sheepVine(g, p, c) {
            seg(g, [[-2, 13], [-2, -9]], p.trunk, 2);
            g.beginPath();
            g.moveTo(-2, 10); g.bezierCurveTo(6, 6, -8, 0, 2, -6); g.bezierCurveTo(8, -10, 4, -13, 0, -12);
            pen(g, p.leafDark, 1.3); g.stroke();
            leaf(g, -6, 2, 3.4, 2, p.leafLight, p.leafDark);
            leaf(g, 6, -3, 3.2, 1.9, p.leaf, p.leafDark);
            [[4, 2], [6.6, 2.2], [5.2, 4.2], [4.2, 6.2], [6.2, 6.4], [5.2, 8.2]].forEach(([x, y], i) => {
                if (WORN && i % 2) return;         /* 破败：葡萄掉了一半 */
                oval(g, x, y, 1.5, 1.5, c.AZURITE, c.INK, 0.6);
            });
            seg(g, [[0, -12], [2.5, -13.5]], p.leafDark, 0.8);
        },

        /* ---------- 申猴：果木深处 ---------- */
        monkeyTrellis(g, p, c) {
            seg(g, [[-10, 13], [-10, -6]], p.trunk, 2);
            seg(g, [[10, 13], [10, WORN ? -1.4 : -6]], p.trunk, 2);
            seg(g, [[-12.5, -6], [WORN ? 9.4 : 12.5, WORN ? -4 : -6]], p.trunk, 2.2);
            [[-6, 5], [0, 8], [6, 4]].forEach(([x, len], i) => {
                if (WORN && i === 2) return;        /* 破败：右边那根藤枯了 */
                const ex = x + (i - 1) * 1.2;
                seg(g, [[x, -6], [ex, -6 + len]], p.leafDark, 1.2);
                leaf(g, ex, -6 + len, 3, 1.8, p.leafLight, p.leafDark);
            });
            if (WORN) crack(g, -10, 4, 2.2, 1.2, c.INK);      /* 破败：藤上那只葫芦也没了 */
            else { oval(g, 0, 4, 2.6, 3.4, c.GAMBOGE, c.INK, 0.9, 0.3); dot(g, 0.6, 0.4, 0.7, p.trunk); }
        },
        monkeyStoneStool(g, p, c) {
            oval(g, 0, 11, 7.5, 2, p.rockLight, c.INK, 1);
            g.beginPath();
            g.moveTo(-7, -2.5); g.quadraticCurveTo(-9.5, 5, -6.5, 11); g.lineTo(6.5, 11);
            g.quadraticCurveTo(9.5, 5, 7, -2.5); g.closePath();
            g.fillStyle = p.rock; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            [[-5, 3], [0, 4], [5, 3]].forEach(([x, y]) => dot(g, x, y, 0.9, c.INK));
            oval(g, 0, -3, 10, 3.2, p.rockLight, c.INK, 1.2);
            if (WORN) crack(g, -2.4, 0.6, 2.4, 1.2, c.INK);     /* 破败：凳上的果子没了，凳身裂了 */
            else { oval(g, -1, -6, 3, 3.6, c.GAMBOGE, c.INK, 0.9, -0.3); dot(g, -1, -10, 0.8, p.trunk); }
        },
        monkeyPits(g, p, c) {
            /* 二期重画：原来六枚椭圆读成「一堆坚果」。核改成尖头带沟的桃核，
               边上压一枚带梗带叶的鲜桃——「核」字靠这枚桃点出来。 */
            oval(g, -1, 12.6, 12.5, 1.8, p.groundDark);
            /* 鲜桃（破败：桃早烂没了，只剩一堆核） */
            if (!WORN) {
                oval(g, 8, 5.4, 5, 4.7, c.CINNABAR, c.INK, 1.2);
                g.beginPath();
                g.moveTo(8, 0.9); g.quadraticCurveTo(10.6, 5.2, 8, 10);
                pen(g, c.INK, 0.7); g.stroke();
                dot(g, 6.2, 3.8, 1.1, c.PAPER);
                seg(g, [[8, 1], [9.2, -1.8]], p.trunk, 1.1);
                leaf(g, 11.2, -2.2, 3, 1.7, p.leaf, p.leafDark);
            }
            /* 桃核堆 */
            pit(g, -8.6, 8.4, 3.5, -0.5, c.OCHRE, c.INK, c.INK);
            pit(g, -1.6, 9.8, 3.7, 0.15, c.OCHRE, c.INK, c.INK);
            pit(g, -5.2, 3, 3.5, 0.75, c.OCHRE, c.INK, c.INK);
            pit(g, 1.4, 2.6, 3.3, -0.35, c.OCHRE, c.INK, c.INK);
            if (WORN) pit(g, 7.6, 9.4, 3.3, 0.5, c.OCHRE, c.INK, c.INK);   /* 又多滚出来一枚 */
        },

        /* ---------- 酉鸡：篱边农家 ---------- */
        chickenCoop(g, p, c) {
            shape(g, [[-9, 12], [-9, -1], [9, -1], [9, 12]], p.rockLight, c.INK, 1.2);
            shape(g, [[-11.5, -1], [11.5, -1], [7.5, -9], [-7.5, -9]], c.OCHRE, c.INK, 1.2);
            seg(g, [[-9.5, -5], [9.5, -5]], c.INK, 0.7);
            arch(g, 0, 6.5, 3.5, 12, c.INK);
            if (WORN) crack(g, -5.4, 3, 2.4, 1.2, c.INK);      /* 破败：鸡早跑没了，窝也裂了 */
            else {
                seg(g, [[9, 3], [13, 3]], p.trunk, 1.6);
                oval(g, 11.6, 8, 1.8, 2.3, c.PAPER, c.INK, 0.8);
            }
            oval(g, -11.5, 9.5, 2.2, 2.2, c.CINNABAR, c.INK, 0.9);
            leaf(g, -11.5, 6.6, 2.4, 1.4, p.leaf, p.leafDark);
        },
        chickenGranary(g, p, c) {
            g.beginPath();
            g.moveTo(-7.5, -2); g.lineTo(-7.5, 11); g.quadraticCurveTo(0, 14, 7.5, 11); g.lineTo(7.5, -2);
            g.closePath();
            g.fillStyle = p.rockLight; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            seg(g, [[-7.5, 2], [7.5, 2]], c.INK, 0.8);
            seg(g, [[-7.5, 7], [7.5, 7]], c.INK, 0.8);
            shape(g, [[-10, -2], [10, -2], [0, -13]], c.GAMBOGE, c.INK, 1.2);
            seg(g, [[-4, -5], [-1, -11]], c.INK, 0.6);
            seg(g, [[4, -5], [1, -11]], c.INK, 0.6);
            if (WORN) crack(g, -3.6, 4, 2.4, 1.2, c.INK);      /* 破败：梯子塌了，仓里也没了谷 */
            else {
                seg(g, [[3, 12], [5, -1]], p.trunk, 1);
                seg(g, [[6, 12], [8, -1]], p.trunk, 1);
                [[3.4, 9], [3.9, 5.5], [4.4, 2]].forEach(([x, y]) => seg(g, [[x, y], [x + 3, y]], p.trunk, 0.8));
                dot(g, -3, 4.5, 1, c.GAMBOGE);
                dot(g, -1, 9.5, 1, c.GAMBOGE);
            }
        },
        chickenTray(g, p, c) {
            oval(g, -1, 2, 11.5, 7, p.rockLight, c.INK, 1.2);
            oval(g, -1, 2, 9.5, 5.4, c.GAMBOGE, c.INK, 0.7);
            if (WORN) {
                /* 破败：没人翻了，谷子撒了一地，匾也裂了 */
                [[-11, 11], [-8, 12.4], [-4.4, 12]].forEach(([x, y]) => dot(g, x, y, 1, c.GAMBOGE));
                crack(g, -3, -2, 2.2, 1.2, c.INK);
            } else {
                /* 晒着的谷粒：日头下各按自己的周期一明一暗（半径呼吸），t=0 时就是原来那一帧 */
                [[-6, 1], [-2, 3], [2, 0], [5, 3], [-4, 4.5], [0, -1], [3, 4.6], [-8, 3]].forEach(([x, y], i) =>
                    dot(g, x, y, 0.9 + 0.4 * Math.sin(MOTION / (210 + i * 37)), c.PAPER));
            }
            oval(g, 7, -6.5, 5.2, 3, p.rockLight, c.INK, 1, -0.5);
            oval(g, 7, -6.5, 3.8, 2, c.GAMBOGE, c.INK, 0.6, -0.5);
        },

        /* ---------- 戌狗：柴门旧物 ---------- */
        dogKennel(g, p, c) {
            shape(g, [[-9, 12], [-9, 0], [9, 0], [9, 12]], p.trunk, c.INK, 1.2);
            shape(g, [[-11.5, 0.5], [11.5, 0.5], [0, -11]], c.CINNABAR, c.INK, 1.2);
            arch(g, 0, 6.5, 4, 12, c.INK);
            if (WORN) crack(g, 5.4, 4, 2.4, 1.2, c.INK);        /* 破败：门口那根骨头早没了，狗屋也裂了 */
            else {
                seg(g, [[-13, 12.6], [-9.5, 12.6]], c.INK, 2.6);
                seg(g, [[-13, 12.6], [-9.5, 12.6]], c.PAPER, 1.4);
                dot(g, -13, 12.6, 1.3, c.PAPER);
                dot(g, -9.5, 12.6, 1.3, c.PAPER);
            }
            oval(g, 11, 9.5, 2.2, 2.2, c.GAMBOGE, c.INK, 0.9);
            leaf(g, 11, 6.6, 2.2, 1.3, p.leaf, p.leafDark);
        },
        dogMarker(g, p, c) {
            oval(g, 0, 13, 8, 1.8, p.rock, c.INK, 1);
            shape(g, [[-6, 13], [-5.5, -6], [-2, -11], [3, -11], [5.5, -6], [6, 13]], p.rockLight, c.INK, 1.2);
            shape(g, [[-5.5, -6], [-2, -11], [0, -8], [-1.5, 13], [-6, 13]], p.rock);
            oval(g, 0, 1.5, 2.6, 2.2, c.INK);
            [[-3, -1.6], [-1, -3.4], [1, -3.4], [3, -1.6]].forEach(([x, y]) => dot(g, x, y, 1.1, c.INK));
            if (WORN) crack(g, -3.4, 8.6, 2.2, 1.2, c.INK);      /* 破败：界碑上那道朱砂早褪了 */
            else seg(g, [[-5.7, 6.5], [5.7, 6.5]], c.CINNABAR, 1.4);
            oval(g, 9.5, 10.5, 2.2, 2.2, c.GAMBOGE, c.INK, 0.9);
        },
        dogBone(g, p, c) {
            oval(g, 0, 9, 12, 3.5, p.groundDark);
            seg(g, [[-6.5, 3], [6.5, -2]], c.INK, 6);
            seg(g, [[-6.5, 3], [6.5, -2]], c.PAPER, 4);
            [[-7.2, 1.1], [-5.8, 4.9], [7.2, -3.9], [5.8, -0.1]].forEach(([x, y]) => {
                dot(g, x, y, 2.7, c.INK);
                dot(g, x, y, 1.9, c.PAPER);
            });
            [[-11, 11], [-4, 12], [3, 12], [10, 11]].forEach(([x, y], i) =>
                seg(g, [[x, y], [x + (i % 2 ? 1.5 : -1.5), y - 5]], p.leaf, 1.1));
        },

        /* ---------- 亥猪：泽畔泥舍 ---------- */
        pigMudPit(g, p, c, v) {
            g.beginPath();
            g.moveTo(-12, 4); g.quadraticCurveTo(-11, -3, -3, -4); g.quadraticCurveTo(5, -6, 11, -1);
            g.quadraticCurveTo(13.5, 5, 7, 9); g.quadraticCurveTo(-2, 12, -9, 9);
            g.quadraticCurveTo(-13, 7, -12, 4); g.closePath();
            g.fillStyle = p.groundDark; g.fill(); pen(g, c.INK, 1.1); g.stroke();
            ring(g, -2, 3, 6, 2.6, p.air, 0.9);
            ring(g, 4, 5.5, 3, 1.4, p.air, 0.8);
            if (!WORN) {      /* 破败：泥早干裂了，不再冒泡 */
                ring(g, -6.5, 6.5, 1.6, 1.6, c.PAPER, 0.8);
                ring(g, 7.5, 0.5, 1.2, 1.2, c.PAPER, 0.8);
            } else crack(g, -4, 1, 2.4, 1.2, c.INK);
            const rx = v > 0.5 ? 10 : -10;
            seg(g, [[rx, -1], [rx * 1.12, -11]], p.leaf, 1.3);
            oval(g, rx * 1.12, -11.4, 1.2, 2.4, p.accent);
            seg(g, [[rx * 0.8, -2], [rx * 0.72, -9]], p.leafLight, 1.1);
            oval(g, -rx * 0.85, 9.5, 2.6, 1.7, c.OCHRE, c.INK, 0.8);
        },
        pigSlopBucket(g, p, c) {
            shape(g, [[-8, -2], [8, -2], [6.5, 12], [-6.5, 12]], p.trunk, c.INK, 1.2);
            seg(g, [[-7.6, 2], [7.6, 2]], c.INK, 0.9);
            seg(g, [[-7, 8], [7, 8]], c.INK, 0.9);
            oval(g, 0, -2, 8, 2.8, c.OCHRE, c.INK, 1.1);
            g.beginPath();
            g.moveTo(-8, -2); g.quadraticCurveTo(0, -14, 8, -2);
            pen(g, c.INK, 1.3); g.stroke();
            if (WORN) crack(g, -3, 4, 2.4, 1.2, c.INK);      /* 破败：勺子早不见了，桶板也裂了 */
            else {
                seg(g, [[2, -3], [10, -11]], p.rockLight, 1.6);
                oval(g, 1.4, -2.6, 2.2, 1.4, p.rockLight, c.INK, 0.8);
            }
        },
        pigMushroomRack(g, p, c) {
            seg(g, [[-11, 13], [-11, -9]], p.trunk, 1.8);
            seg(g, [[11, 13], [11, -9]], p.trunk, 1.8);
            seg(g, [[-12.5, 4], [12.5, 4]], p.trunk, 2);
            if (WORN) {      /* 破败：上头那层横木断了，蘑菇也烂得只剩两朵 */
                seg(g, [[-12.5, -5], [5.4, -5]], p.trunk, 2);
                seg(g, [[6.4, -5], [12.5, -1.4]], p.trunk, 2);
            } else seg(g, [[-12.5, -5], [12.5, -5]], p.trunk, 2);
            [[-6, 4, 3.6, c.CINNABAR], [0, 4, 4.2, p.leaf], [6, 4, 3.4, c.CINNABAR],
                [-4, -5, 3.4, p.leaf], [4, -5, 3.8, c.CINNABAR]].forEach(([x, y, r, col], i) => {
                if (WORN && i > 2) return;
                seg(g, [[x, y - 1], [x, y - 4.5]], c.PAPER, 2.2);
                g.beginPath();
                g.arc(x, y - 4.5, r, Math.PI, 0);
                g.closePath();
                g.fillStyle = col; g.fill(); pen(g, c.INK, 1); g.stroke();
                dot(g, x - r * 0.3, y - 5.6, 0.8, c.PAPER);
            });
        },

        /* ---------- 寅虎：山岗霜径 ---------- */
        tigerClawRock(g, p, c) {
            shape(g, [[-12, 11], [-11, -3], [-4, -11], [6, -10], [12, -2], [12, 11]], p.rock, c.INK, 1.2);
            shape(g, [[-11, -3], [-4, -11], [0, -4], [-5, 5], [-12, 11]], p.rockLight);
            if (WORN) crack(g, 2, -2, 2.6, 1.3, c.INK);      /* 破败：爪痕早叫霜风磨没了 */
            else [[-3, -7, -6, 7], [1, -8, -2, 7], [5, -6, 2, 7]].forEach(([x1, y1, x2, y2]) =>
                seg(g, [[x1, y1], [x2, y2]], c.CINNABAR, 1.5));
            dot(g, 8, 6, 1.6, c.AZURITE);
            dot(g, 10, 8.2, 1.5, c.AZURITE);
            dot(g, 7, 9, 1.4, c.AZURITE);
            dot(g, -7, -8, 1, c.PAPER);
            dot(g, 4, -9, 0.9, c.PAPER);
        },
        tigerDeadwood(g, p, c) {
            oval(g, 0, 13, 6, 1.6, p.groundDark);
            shape(g, [[-3.5, 13], [-2, 2], [-3, -6], [0, -13], [2.5, -6], [2, 2], [3.5, 13]], p.trunk, c.INK, 1.2);
            seg(g, [[-2, -2], [-9, -8]], p.trunk, 1.8);
            if (WORN) seg(g, [[-9, -8], [-12.6, -3.4]], p.trunk, 1.2);      /* 破败：左边那根枝断了 */
            else seg(g, [[-9, -8], [-12, -7]], p.trunk, 1.2);
            seg(g, [[2, -4], [9, -9]], p.trunk, 1.8);
            seg(g, [[9, -9], [11, -12.5]], p.trunk, 1.2);
            seg(g, [[-1, 4], [-7, 1]], p.trunk, 1.3);
            if (!WORN) [[-9, -8], [9, -9], [0, -13]].forEach(([x, y]) => dot(g, x, y, 1.1, c.PAPER));
        },
        tigerFrostStone(g, p, c) {
            shape(g, [[-11, 12], [-10, 0], [-3, -7], [5, -6], [11, 1], [11, 12]], p.rock, c.INK, 1.2);
            if (WORN) {
                /* 破败：霜早化了，只剩一块光秃秃的石头 */
                shape(g, [[-10, 0], [-3, -7], [5, -6], [11, 1], [6, -2], [-2, -3], [-7, 1]], p.rockLight);
                crack(g, -3, 3, 2.4, 1.2, c.INK);
            } else {
                shape(g, [[-10, 0], [-3, -7], [5, -6], [11, 1], [6, -2], [-2, -3], [-7, 1]], c.PAPER, c.INK, 0.8);
                [[-4, 6], [3, 8]].forEach(([x, y]) => {
                    for (let i = 0; i < 3; i++) {
                        const a = i * Math.PI / 3;
                        seg(g, [[x - Math.cos(a) * 2.2, y - Math.sin(a) * 2.2],
                            [x + Math.cos(a) * 2.2, y + Math.sin(a) * 2.2]], c.PAPER, 0.8);
                    }
                });
            }
            dot(g, 8, 9.5, 1.5, c.AZURITE);
            dot(g, 9.8, 7.4, 1.4, c.AZURITE);
            dot(g, -8, 9.5, 1.4, c.AZURITE);
        },

        /* ---------- 辰龙：云渊龙庭 ---------- */
        dragonPillar(g, p, c) {
            shape(g, [[-8, 12], [8, 12], [7, 9.5], [-7, 9.5]], p.rock, c.INK, 1.1);
            shape(g, [[-5, 9.5], [-5, -8], [5, -8], [5, 9.5]], p.rockLight, c.INK, 1.2);
            if (WORN) {
                /* 破败：柱头早塌了，云纹也磨没了 */
                shape(g, [[-5, -8], [5, -8], [3.4, -11], [-1, -9.4], [-5, -10.4]], p.rock, c.INK, 1.1);
                crack(g, 0.6, -4, 2.6, 1.3, c.INK);
            } else {
                shape(g, [[-7.5, -8], [7.5, -8], [6, -12], [-6, -12]], p.rock, c.INK, 1.1);
                spiral(g, 0, -3.5, 3, c.AZURITE, 1, 1.3);
                spiral(g, 0, 4, 3, c.AZURITE, 1, 1.3);
                dot(g, 0, -13.4, 1.2, c.CINNABAR);
            }
        },
        dragonCrystal(g, p, c) {
            /* 微光：主晶那两道高光随动效时钟明暗，两侧青晶上各有一颗四角星在呼吸 */
            const tw = 0.5 + 0.5 * Math.sin(MOTION / 300), tw2 = 0.5 + 0.5 * Math.sin(MOTION / 470);
            shape(g, [[-12, 12], [-10, 5], [0, 3], [10, 5], [12, 12]], p.rock, c.INK, 1.2);
            shape(g, [[-8, 6], [-10, -4], [-5, -6], [-3, 6]], c.AZURITE, c.INK, 1);
            shape(g, [[4, 6], [6, -7], [9, -5], [8, 6]], c.AZURITE, c.INK, 1);
            if (WORN) {
                /* 破败：主晶折了半截，微光也没了 */
                shape(g, [[-3, 6], [-2.4, -5.4], [0.4, -3.6], [2.6, -6.6], [3, 6]], p.air, c.INK, 1.1);
                crack(g, -5.4, 7.4, 2.2, 1.2, c.INK);
            } else {
                shape(g, [[-3, 6], [-2, -12], [2, -13], [3, 6]], p.air, c.INK, 1.1);
                fade(g, 0.4 + 0.6 * tw, () => {
                    seg(g, [[-1, -10.5], [-0.4, 2]], c.PAPER, 0.8);
                    seg(g, [[-7, -2], [-6.4, 4]], c.PAPER, 0.7);
                });
                sparkle(g, -6.4, -1.6, 0.9 + tw * 1.7, c.PAPER);
                sparkle(g, 6.8, -1.4, 0.7 + tw2 * 1.5, c.PAPER);
            }
            oval(g, 8.5, 9.5, 2.4, 1.8, c.MALACHITE, c.INK, 0.8);
        },
        dragonGate(g, p, c) {
            if (WORN) shape(g, [[-10, 12], [-10, 1.6], [-7, 3.4], [-7, 12]], c.CINNABAR, c.INK, 1.1);   /* 破败：左边那根门柱断了 */
            else shape(g, [[-10, 12], [-10, -6], [-7, -6], [-7, 12]], c.CINNABAR, c.INK, 1.1);
            shape(g, [[7, 12], [7, -6], [10, -6], [10, 12]], c.CINNABAR, c.INK, 1.1);
            shape(g, [[-12.5, -6], [12.5, -6], [12.5, -9], [-12.5, -9]], p.rockLight, c.INK, 1.1);
            shape(g, [[-13.5, -9], [13.5, -9], [10, -12.5], [-10, -12.5]], c.AZURITE, c.INK, 1.1);
            if (WORN) crack(g, 3, -8.4, 2.2, 1.25, c.INK);
            else oval(g, 0, 0, 2.4, 2.4, c.GAMBOGE, c.INK, 0.9);
            seg(g, [[-13, 12.4], [-9, 10.8], [-5, 12.4], [-1, 10.8], [3, 12.4], [7, 10.8], [11, 12.4], [13, 11.4]], p.air, 1.2);
        },

        /* =========================================================
         * 三期新增：每界再添一到两件，气质仍从界名与本界那枚果推出来。
         * 新增一律排在各界原有三件之后——原有那三件的名字与画法一个字不动。
         * ========================================================= */
        /* ---------- 子鼠：粮囤 / 油灯 ---------- */
        ratGranary(g, p, c) {
            /* 粮囤：竹编圆囤，囤口谷粒冒尖 */
            oval(g, 0, 13, 9.6, 1.8, p.groundDark);
            g.beginPath();
            g.moveTo(-9, -1); g.quadraticCurveTo(-11.4, 6, -8, 12.4); g.lineTo(8, 12.4);
            g.quadraticCurveTo(11.4, 6, 9, -1); g.closePath();
            g.fillStyle = c.OCHRE; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            seg(g, [[-9.8, 3.6], [9.8, 3.6]], c.INK, 0.7);
            seg(g, [[-9.6, 8.2], [9.6, 8.2]], c.INK, 0.7);
            seg(g, [[-3.4, -1], [-3.8, 12.4]], c.INK, 0.6);
            seg(g, [[3.4, -1], [3.8, 12.4]], c.INK, 0.6);
            if (WORN) {
                /* 破败：囤里的谷早叫鼠掏空了，只剩一个空囤 */
                oval(g, 0, -1, 9, 2.4, p.groundDark, c.INK, 1.1);
                crack(g, -4.4, 3.6, 2.4, 1.2, c.INK);
            } else {
                shape(g, [[-9, -1], [-5, -6.4], [0, -8], [5, -6.4], [9, -1]], c.GAMBOGE, c.INK, 1.1);
                [[-3, -3.4], [2.4, -4.6], [0, -1.8]].forEach(([x, y]) => dot(g, x, y, 0.9, c.PAPER));
                ring(g, 0, -1, 9.4, 2.4, c.INK, 1.1);
            }
        },
        ratOilLamp(g, p, c) {
            /* 油灯：石座木柱上一盏铜灯盘，灯芯一朵火苗 */
            oval(g, 0, 12.8, 7, 1.8, p.groundDark);
            shape(g, [[-5.6, 12.4], [-3.6, 8.4], [3.6, 8.4], [5.6, 12.4]], p.rock, c.INK, 1.1);
            shape(g, [[-1.6, 8.4], [-1.6, 0.6], [1.6, 0.6], [1.6, 8.4]], p.trunk, c.INK, 1.1);
            shape(g, [[-7, -1.6], [7, -1.6], [4.6, 1.6], [-4.6, 1.6]], c.BRONZE, c.INK, 1.1);
            oval(g, 0, -1.8, 7, 1.8, c.OCHRE, c.INK, 1);
            if (WORN) {
                /* 破败：灯早灭了，只剩一截焦芯 */
                seg(g, [[0, -2], [0.6, -4.6]], c.INK, 0.9);
                dot(g, 0.4, -5.8, 1, c.SLATE);
                crack(g, -1.4, 3, 2.2, 1.2, c.INK);
            } else {
                seg(g, [[0, -2], [0.6, -5]], c.INK, 0.9);
                shape(g, [[-2.2, -4.4], [0.2, -11.6], [2.4, -4.4]], c.CINNABAR);
                shape(g, [[-1, -4.6], [0.2, -8.6], [1.3, -4.6]], c.GAMBOGE);
            }
        },

        /* ---------- 丑牛：谷箩 ---------- */
        oxGrainBasket(g, p, c) {
            /* 谷箩：敞口深箩，谷上压着两枚埂上沙梨 */
            oval(g, 0, 12.8, 9.6, 1.8, p.groundDark);
            g.beginPath();
            g.moveTo(-9.4, -1); g.lineTo(9.4, -1);
            g.quadraticCurveTo(9, 9, 5.4, 12.4); g.lineTo(-5.4, 12.4);
            g.quadraticCurveTo(-9, 9, -9.4, -1); g.closePath();
            g.fillStyle = p.trunk; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            seg(g, [[-9.1, 3.6], [9.1, 3.6]], c.INK, 0.7);
            seg(g, [[-8, 8], [8, 8]], c.INK, 0.7);
            shape(g, [[-8.6, -1], [-4.6, -5.4], [0.4, -6.4], [5, -5.2], [8.6, -1]], c.GAMBOGE, c.INK, 1.1);
            if (WORN) crack(g, -3.4, 4.4, 2.4, 1.2, c.INK);      /* 破败：梨早没了，箩身也裂了 */
            else {
                oval(g, -3.4, -4.4, 2.6, 3, p.leafLight, c.INK, 1);
                seg(g, [[-3.4, -7.4], [-2.6, -9]], p.trunk, 0.9);
                oval(g, 3.6, -3.6, 2.6, 3, c.GAMBOGE, c.INK, 1);
                seg(g, [[3.6, -6.6], [4.4, -8.2]], p.trunk, 0.9);
            }
            seg(g, [[-9.4, 1.6], [-12.4, 3.6]], c.INK, 1.2);
            seg(g, [[9.4, 1.6], [12.4, 3.6]], c.INK, 1.2);
        },

        /* ---------- 卯兔：桂花笸箩 ---------- */
        rabbitBasket(g, p, c) {
            /* 桂花笸箩：提梁小篮，桂花堆里埋着一枚月宫寿桃 */
            oval(g, 0, 12.8, 9, 1.8, p.groundDark);
            g.beginPath();
            g.moveTo(-8.4, 1); g.quadraticCurveTo(0, -15, 8.4, 1);
            pen(g, c.INK, 2.6); g.stroke();
            pen(g, p.trunk, 1.2); g.stroke();
            shape(g, [[-9.6, 0.6], [9.6, 0.6], [7.4, 11.6], [-7.4, 11.6]], c.OCHRE, c.INK, 1.2);
            seg(g, [[-8.8, 4.6], [8.8, 4.6]], c.INK, 0.7);
            seg(g, [[-8, 8.4], [8, 8.4]], c.INK, 0.7);
            oval(g, 0, 0.6, 9, 2.6, c.GAMBOGE, c.INK, 1.1);
            [[-5, 0.2], [-1.4, 1.4], [2.6, 0.4], [5.4, 1], [-3.2, -0.8], [1, -1]].forEach(([x, y]) => dot(g, x, y, 1, c.PAPER));
            if (WORN) crack(g, -4, 4.4, 2.2, 1.2, c.INK);        /* 破败：桃没了，篮也裂了 */
            else {
                oval(g, 3.6, -3.4, 3.4, 3.2, c.CINNABAR, c.INK, 1.1);
                dot(g, 2.6, -4.4, 0.9, c.PAPER);
                leaf(g, 6.6, -5.8, 2.6, 1.5, p.leaf, p.leafDark);
            }
        },

        /* ---------- 巳蛇：石灯 ---------- */
        snakeStoneLamp(g, p, c) {
            /* 石灯：基座、灯柱、火窗、两角起翘的灯顶 */
            oval(g, 0, 13, 8, 1.8, p.groundDark);
            shape(g, [[-7, 12.6], [-5.4, 8.4], [5.4, 8.4], [7, 12.6]], p.rock, c.INK, 1.1);
            shape(g, [[-2.6, 8.4], [-2.6, 1.6], [2.6, 1.6], [2.6, 8.4]], p.rockLight, c.INK, 1.1);
            shape(g, [[-5.4, 1.6], [5.4, 1.6], [5.4, -4.6], [-5.4, -4.6]], p.rockLight, c.INK, 1.2);
            box(g, -2.8, -3.4, 5.6, 4.2, 1, WORN ? c.INK : c.MALACHITE, c.INK, 0.9);
            shape(g, [[-8.4, -4.6], [8.4, -4.6], [4.6, -9.4], [-4.6, -9.4]], p.rock, c.INK, 1.2);
            dot(g, 0, -11, 1.5, c.INK);
            oval(g, -5.6, 6, 2.2, 1.3, p.leaf);
            oval(g, 5, 9.6, 2.2, 1.3, p.leafLight);
            if (WORN) crack(g, -3.4, 3.6, 2.2, 1.2, c.INK);      /* 破败：灯早熄了 */
        },

        /* ---------- 午马：马鞍架 / 草料堆 ---------- */
        horseSaddleRack(g, p, c) {
            /* 马鞍架：叉腿木架上横着一副鞍鞯 */
            oval(g, 0, 13, 10, 1.8, p.groundDark);
            seg(g, [[-9, 13], [-3, -1]], p.trunk, 2.2);
            seg(g, [[9, 13], [3, -1]], p.trunk, 2.2);
            seg(g, [[-6.6, 7.4], [6.6, 7.4]], p.trunk, 1.6);
            seg(g, [[-10.4, -1.4], [10.4, -1.4]], c.INK, 3.4);
            seg(g, [[-10.4, -1.4], [10.4, -1.4]], p.trunk, 1.8);
            shape(g, [[-8, -1.4], [8, -1.4], [9, 4.6], [-9, 4.6]], c.CINNABAR, c.INK, 1.1);
            shape(g, [[-6.6, -1.4], [-5, -8], [-2.4, -6.4], [-3, -1.4]], p.trunk, c.INK, 1.1);
            shape(g, [[6.6, -1.4], [5, -8], [2.4, -6.4], [3, -1.4]], p.trunk, c.INK, 1.1);
            shape(g, [[-3.4, -1.4], [3.4, -1.4], [3, -5.6], [-3, -5.6]], c.OCHRE, c.INK, 1.1);
            if (WORN) crack(g, 3, 1.4, 2.2, 1.2, c.INK);         /* 破败：马镫早掉了，鞍垫也磨破了 */
            else {
                seg(g, [[-1, 4.6], [-1, 9]], c.INK, 0.9);
                oval(g, -1, 10.4, 2.2, 1.8, c.BRONZE, c.INK, 0.9);
            }
        },
        horseHaystack(g, p, c) {
            /* 草料堆：圆锥草垛，腰上一道绳，垛边插一把木叉 */
            oval(g, 0, 13, 11, 2, p.groundDark);
            g.beginPath();
            g.moveTo(-11, 12.4); g.quadraticCurveTo(-9, -2, -2.6, -9.4);
            g.quadraticCurveTo(0, -11.6, 2.6, -9.4); g.quadraticCurveTo(9, -2, 11, 12.4);
            g.closePath();
            g.fillStyle = c.GAMBOGE; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            [[-6, 10, -4.4, 2], [-1, 11, -0.4, 1], [4, 10.4, 3.4, 3], [7, 11, 5.6, 5], [-8.6, 11.6, -7, 6]].forEach(([x1, y1, x2, y2]) =>
                seg(g, [[x1, y1], [x2, y2]], c.INK, 0.7));
            seg(g, [[-9.4, 5.4], [9.4, 5.4]], c.CINNABAR, 1.2);
            if (WORN) {
                /* 破败：草垛叫风掏了个洞，木叉也不见了 */
                oval(g, -3.4, 6.6, 3, 2.2, p.groundDark, c.INK, 0.9);
                crack(g, 4, 8.4, 2.2, 1.2, c.INK);
            } else {
                seg(g, [[3, 12], [11.6, -8]], p.trunk, 1.6);
                seg(g, [[11.6, -8], [13.4, -11]], p.trunk, 1.2);
                seg(g, [[11.6, -8], [9.4, -11.4]], p.trunk, 1.2);
            }
        },

        /* ---------- 未羊：奶桶 ---------- */
        sheepMilkPail(g, p, c) {
            /* 奶桶：木桶里一汪白奶，桶边斜靠一根牧杖 */
            oval(g, 0, 13, 8.5, 1.8, p.groundDark);
            seg(g, [[6.4, 13], [10.6, -6]], p.trunk, 2);
            g.beginPath();
            g.moveTo(10.6, -6); g.quadraticCurveTo(11.4, -12.4, 6.6, -11.4); g.quadraticCurveTo(4.4, -10.6, 5, -8);
            pen(g, p.trunk, 2); g.stroke();
            shape(g, [[-6.6, -1], [4.4, -1], [3.6, 12.4], [-5.8, 12.4]], p.trunk, c.INK, 1.2);
            seg(g, [[-6.3, 3], [4.1, 3]], c.INK, 0.9);
            seg(g, [[-6, 8], [3.8, 8]], c.INK, 0.9);
            oval(g, -1.1, -1, 5.5, 2.2, WORN ? p.groundDark : c.PAPER, c.INK, 1.1);
            g.beginPath();
            g.moveTo(-6.6, -1); g.quadraticCurveTo(-1.1, -11, 4.4, -1);
            pen(g, c.INK, 1.2); g.stroke();
            if (WORN) crack(g, -3, 4.4, 2.2, 1.2, c.INK);        /* 破败：桶里的奶早干了 */
        },

        /* ---------- 申猴：桃枝挂 / 石棋盘 ---------- */
        monkeyBranch(g, p, c) {
            /* 桃枝挂：斜出的一根枝，枝上垂着三枚桃 */
            seg(g, [[-13, -8], [-2, -4]], p.trunk, 2.4);
            seg(g, [[-2, -4], [8, -6.4]], p.trunk, 2);
            seg(g, [[-2, -4], [2, 1.6]], p.trunk, 1.4);
            leaf(g, 8.6, -8, 3.4, 2, p.leaf, p.leafDark);
            leaf(g, -8, -11, 3.2, 1.9, p.leafLight, p.leafDark);
            leaf(g, 3.4, 3.4, 3, 1.8, p.leafLight, p.leafDark);
            [[-6.6, -5.4, 5.6], [1.6, -3.4, 7.4], [8, -6.2, 4.4]].forEach(([x, y, len], i) => {
                if (WORN && i > 0) return;        /* 破败：桃只剩一枚 */
                seg(g, [[x, y], [x, y + len]], c.INK, 0.7);
                oval(g, x, y + len + 2.6, 2.9, 2.7, c.CINNABAR, c.INK, 1);
                dot(g, x - 0.9, y + len + 1.8, 0.8, c.PAPER);
            });
            oval(g, -11, -6, 2, 1.2, p.leaf);
        },
        monkeyChessboard(g, p, c) {
            /* 石棋盘：石墩上一方斜摆的棋盘，黑白子各三枚 */
            oval(g, 0, 12.8, 11, 2, p.groundDark);
            shape(g, [[-6.4, 5], [6.4, 5], [7.6, 12.4], [-7.6, 12.4]], p.rock, c.INK, 1.2);
            shape(g, [[-11.6, 1.6], [-7.4, -6.4], [7.4, -6.4], [11.6, 1.6], [7.4, 5.4], [-7.4, 5.4]], p.rockLight, c.INK, 1.2);
            seg(g, [[-9.4, -2.4], [9.4, -2.4]], c.INK, 0.6);
            seg(g, [[-3.6, -6.4], [-5.4, 5.4]], c.INK, 0.6);
            seg(g, [[3.6, -6.4], [5.4, 5.4]], c.INK, 0.6);
            if (WORN) {
                /* 破败：棋局早散了，棋子滚到地上，棋盘也裂了 */
                crack(g, 2, -1, 2.2, 1.2, c.INK);
                dot(g, 9.6, 10.6, 1.4, c.INK);
                oval(g, -9.8, 10.6, 1.4, 1.4, c.PAPER, c.INK, 0.7);
            } else {
                dot(g, -6.4, -4.6, 1.4, c.INK);
                dot(g, 0.4, -0.4, 1.4, c.INK);
                dot(g, 6, 2.4, 1.4, c.INK);
                oval(g, -1.6, 3, 1.4, 1.4, c.PAPER, c.INK, 0.7);
                oval(g, 3.4, -4.4, 1.4, 1.4, c.PAPER, c.INK, 0.7);
                oval(g, -7.4, 1.4, 1.4, 1.4, c.PAPER, c.INK, 0.7);
            }
        },

        /* ---------- 酉鸡：蛋筐 ---------- */
        chickenEggBasket(g, p, c) {
            /* 蛋筐：垫草的浅筐里码着三枚蛋 */
            oval(g, 0, 12.8, 10, 2, p.groundDark);
            shape(g, [[-10.4, 2.6], [-6, -1.6], [0, -2.6], [6, -1.6], [10.4, 2.6]], c.GAMBOGE, c.INK, 1);
            [[-5.4, 0.4, 0.2], [0, -0.8, 0], [5.2, 0.6, -0.2]].forEach(([x, y, r], i) => {
                if (WORN && i === 0) {       /* 破败：碎了一枚，蛋清流到筐外 */
                    shape(g, [[-8, 1], [-5.6, -1.2], [-3.2, 1]], c.PAPER, c.INK, 0.9);
                    oval(g, -10.6, 9.4, 2.2, 1.4, c.PAPER, c.INK, 0.7);
                    return;
                }
                oval(g, x, y, 3.4, 4.1, c.PAPER, c.INK, 1.1, r);
            });
            g.beginPath();
            g.moveTo(-10.4, 2.4); g.lineTo(10.4, 2.4);
            g.quadraticCurveTo(9.4, 10.4, 6, 12.4); g.lineTo(-6, 12.4);
            g.quadraticCurveTo(-9.4, 10.4, -10.4, 2.4); g.closePath();
            g.fillStyle = c.OCHRE; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            seg(g, [[-9.8, 6], [9.8, 6]], c.INK, 0.7);
            seg(g, [[-8.6, 9.4], [8.6, 9.4]], c.INK, 0.7);
            seg(g, [[-10.4, 3.6], [-12.6, 5.6]], c.INK, 1.2);
            seg(g, [[10.4, 3.6], [12.6, 5.6]], c.INK, 1.2);
        },

        /* ---------- 戌狗：食盆 ---------- */
        dogFoodBowl(g, p, c) {
            /* 食盆：矮石盆里一盆食，盆边滚着一枚柴门柑橘 */
            oval(g, 0, 12.8, 10.5, 2, p.groundDark);
            shape(g, [[-9.4, 2.4], [9.4, 2.4], [7.4, 11.6], [-7.4, 11.6]], p.rockLight, c.INK, 1.2);
            oval(g, 0, 2.4, 9.4, 2.8, p.rock, c.INK, 1.1);
            oval(g, 0, 2.6, 6.6, 1.8, WORN ? p.groundDark : c.OCHRE);
            if (WORN) crack(g, -4, 6.4, 2.2, 1.2, c.INK);        /* 破败：盆里的食早被舔光了 */
            else [[-3, 2.2], [0.6, 2.8], [3.4, 2], [-1, 3.4]].forEach(([x, y]) => dot(g, x, y, 1, c.INK));
            oval(g, 9.4, 8.6, 3.4, 3.2, c.GAMBOGE, c.INK, 1.1);
            dot(g, 8.4, 7.6, 0.8, c.PAPER);
            leaf(g, 11.6, 5, 2.6, 1.5, p.leaf, p.leafDark);
        },

        /* ---------- 亥猪：潲水缸 ---------- */
        pigSlopVat(g, p, c) {
            /* 潲水缸：鼓腹大缸，半掩着一块木盖 */
            oval(g, 0, 13, 10.5, 2, p.groundDark);
            g.beginPath();
            g.moveTo(-7.6, -3.4); g.quadraticCurveTo(-12.6, 5, -7.4, 12.4); g.lineTo(7.4, 12.4);
            g.quadraticCurveTo(12.6, 5, 7.6, -3.4); g.closePath();
            g.fillStyle = c.SLATE; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            seg(g, [[-10.2, 4.4], [10.2, 4.4]], c.INK, 0.9);
            oval(g, 0, -3.4, 7.6, 2.4, p.groundDark, c.INK, 1.1);
            ring(g, 0, -3.4, 8.4, 2.8, c.INK, 1.1);
            if (WORN) crack(g, -4.4, 5, 2.6, 1.2, c.INK);        /* 破败：缸盖早没了，缸身也裂了 */
            else {
                shape(g, [[-1, -5.4], [9.4, -3.4], [8.4, -0.4], [-2, -2.2]], p.trunk, c.INK, 1.1);
                seg(g, [[-5.4, -1.4], [-5.8, 3.4]], c.OCHRE, 1.6);
            }
            oval(g, -6.6, 7.6, 2.4, 1.6, p.leaf);
        },

        /* ---------- 寅虎：虎皮石 ---------- */
        tigerPeltStone(g, p, c) {
            /* 虎皮石：石头上搭着一张虎皮 */
            oval(g, 0, 12.8, 11, 2, p.groundDark);
            shape(g, [[-11, 11.6], [-10, 1], [-3, -4.4], [5, -3.6], [10.6, 2], [11, 11.6]], p.rock, c.INK, 1.2);
            shape(g, [[-10, 1], [-3, -4.4], [1, 1.4], [-4, 6], [-11, 11.6]], p.rockLight);
            g.beginPath();
            g.moveTo(-6.4, -2.6); g.quadraticCurveTo(0, -8.4, 6.4, -2.6);
            g.quadraticCurveTo(8.6, 4, 5.4, 10.4); g.lineTo(1, 8.6); g.lineTo(-2.6, 10.8);
            g.quadraticCurveTo(-8.4, 5, -6.4, -2.6); g.closePath();
            g.fillStyle = c.GAMBOGE; g.fill(); pen(g, c.INK, 1.1); g.stroke();
            if (WORN) {
                /* 破败：皮上的纹早磨没了，还破了个洞 */
                oval(g, 1, 3, 2.6, 1.8, p.groundDark, c.INK, 0.8);
                crack(g, -4, 0.4, 2.2, 1.2, c.INK);
            } else [[-3.4, -2, -1.4, 1.4], [0.6, -3.4, 2.4, 0], [3.6, -1.6, 5, 1.6],
                [-4.4, 3, -2, 6.4], [0.6, 3.4, 2.4, 7], [4, 4, 5.4, 7.4]].forEach(([x1, y1, x2, y2]) =>
                seg(g, [[x1, y1], [x2, y2]], c.INK, 1.2));
            dot(g, -8.4, 8.6, 1.4, c.AZURITE);
            dot(g, -7, 10.4, 1.3, c.AZURITE);
        },

        /* ---------- 辰龙：蟠龙柱础 / 云纹香炉 ---------- */
        dragonCoilBase(g, p, c) {
            /* 蟠龙柱础：覆盆础石上盘着一条石绿小龙 */
            oval(g, 0, 13, 10, 2, p.groundDark);
            shape(g, [[-10.4, 12.4], [-9.4, 6.4], [9.4, 6.4], [10.4, 12.4]], p.rock, c.INK, 1.2);
            g.beginPath();
            g.moveTo(-8.6, 6.4); g.quadraticCurveTo(-10.6, -1, -6.4, -5.4);
            g.lineTo(6.4, -5.4); g.quadraticCurveTo(10.6, -1, 8.6, 6.4); g.closePath();
            g.fillStyle = p.rockLight; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            if (WORN) crack(g, -4, 0.6, 2.6, 1.2, c.INK);        /* 破败：盘龙早风化没了 */
            else {
                spiral(g, 0, 0.4, 5.4, c.MALACHITE, 1.6, 1.6);
                oval(g, 4.4, -3.4, 2.6, 2, c.MALACHITE, c.INK, 0.9);
                dot(g, 4.9, -3.8, 0.6, c.INK);
            }
            shape(g, [[-6.4, -5.4], [6.4, -5.4], [5, -9.4], [-5, -9.4]], p.rock, c.INK, 1.1);
            spiral(g, -4.4, 9.6, 2, c.AZURITE, 0.8, 1.2);
            spiral(g, 4.4, 9.6, 2, c.AZURITE, 0.8, 1.2);
        },
        dragonCenser(g, p, c) {
            /* 云纹香炉：三足铜炉，腹上两朵云纹，炉口一缕香烟 */
            oval(g, 0, 13, 9.5, 2, p.groundDark);
            seg(g, [[-5.4, 8.4], [-6.6, 12.6]], c.INK, 2.4);
            seg(g, [[5.4, 8.4], [6.6, 12.6]], c.INK, 2.4);
            seg(g, [[0, 9], [0, 12.6]], c.INK, 2.4);
            g.beginPath();
            g.moveTo(-8.4, -1); g.quadraticCurveTo(-10.4, 7, -5.4, 9.4); g.lineTo(5.4, 9.4);
            g.quadraticCurveTo(10.4, 7, 8.4, -1); g.closePath();
            g.fillStyle = c.BRONZE; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            spiral(g, -3.6, 3.6, 2.4, c.AZURITE, 0.9, 1.3);
            spiral(g, 3.6, 3.6, 2.4, c.AZURITE, 0.9, 1.3);
            oval(g, 0, -1, 8.4, 2.4, p.groundDark, c.INK, 1.1);
            shape(g, [[-10.4, -1], [-11.6, -5.4], [-8.6, -4.4]], c.BRONZE, c.INK, 1);
            shape(g, [[10.4, -1], [11.6, -5.4], [8.6, -4.4]], c.BRONZE, c.INK, 1);
            if (WORN) crack(g, 0.4, 5.4, 2.4, 1.2, c.INK);        /* 破败：香早烧完了，炉身也裂了 */
            else {
                seg(g, [[-1, -3.4], [-2.4, -7.4], [0.6, -9.4], [-0.8, -13]], p.mist, 1.4);
                seg(g, [[2.4, -3], [3.6, -6.4], [2, -8.6]], p.mist, 1.1);
            }
        },

        /* =========================================================
         * 四期新增：每界再添两件，合计七十六件。
         * 一律排在各界原有陈设之后——原有五十二件的名字与画法一个字不动。
         * 气质仍从界名与本界那枚果推出来（子鼠灶角椰宝、丑牛埂上沙梨、卯兔月宫寿桃…）。
         * 每件都认 WORN：破败时在自己身上补该件自补的缺角 / 裂纹 / 翻倒 / 空置。
         * ========================================================= */
        /* ---------- 子鼠：竹鼠笼 / 灯油罐 ---------- */
        ratBambooCage(g, p, c) {
            /* 竹鼠笼：竹篾编的拱顶笼，笼里卧着一只竹鼠 */
            oval(g, 0, 13, 10, 1.8, p.groundDark);
            g.beginPath();
            g.moveTo(-9, 12.4); g.lineTo(-9, 0); g.quadraticCurveTo(-9, -9.4, 0, -9.4);
            g.quadraticCurveTo(9, -9.4, 9, 0); g.lineTo(9, 12.4);
            g.closePath();
            g.fillStyle = c.OCHRE; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            /* 竹篾竖条 + 腰上一道箍 */
            [[-5.4, 12.4, -5.4, -6.4], [-1.8, 12.4, -1.8, -9], [1.8, 12.4, 1.8, -9], [5.4, 12.4, 5.4, -6.4]]
                .forEach(([x1, y1, x2, y2]) => seg(g, [[x1, y1], [x2, y2]], c.INK, 0.7));
            seg(g, [[-9, 5.4], [9, 5.4]], c.INK, 1);
            if (WORN) {
                /* 破败：笼门早开了，竹鼠跑了，笼里只剩一个空窝 */
                oval(g, 0, 8.6, 4.6, 2.2, p.groundDark, c.INK, 0.9);
                crack(g, 3, -3, 2.2, 1.2, c.INK);
            } else {
                oval(g, -0.6, 8.6, 4.6, 3, c.INK);
                dot(g, 3.4, 7, 1.3, c.INK);
                dot(g, 4, 6.4, 0.5, c.PAPER);
                seg(g, [[-5, 8.6], [-7.4, 6.4]], c.INK, 1);
                dot(g, -3, 6.6, 0.9, c.PAPER);
            }
            /* 笼顶的提梁 */
            seg(g, [[-4, -9.4], [0, -13], [4, -9.4]], c.INK, 1.2);
        },
        ratOilJar(g, p, c) {
            /* 灯油罐：矮胖陶罐，罐口塞着木塞，罐肩一道朱砂封条 */
            oval(g, 0, 13, 9, 1.8, p.groundDark);
            g.beginPath();
            g.moveTo(-4.4, -3.4); g.quadraticCurveTo(-11.4, 3, -6.4, 12.4); g.lineTo(6.4, 12.4);
            g.quadraticCurveTo(11.4, 3, 4.4, -3.4); g.closePath();
            g.fillStyle = c.SLATE; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            oval(g, 0, -3.4, 4.4, 1.6, p.rockLight, c.INK, 1);
            if (WORN) {
                /* 破败：木塞早掉了，油也漏了一地 */
                oval(g, 0, -3.4, 2.6, 0.9, c.INK);
                oval(g, 9.4, 11.4, 3.4, 1.4, p.groundDark, c.INK, 0.7);
                crack(g, -3.4, 2.4, 2.4, 1.2, c.INK);
            } else {
                shape(g, [[-2.6, -5.4], [2.6, -5.4], [2.2, -2.6], [-2.2, -2.6]], p.trunk, c.INK, 1);
                seg(g, [[-8.4, 2.4], [8.4, 2.4]], c.CINNABAR, 1.6);
            }
            seg(g, [[-5.6, 5.4], [-4.4, 9.4]], c.PAPER, 0.8);
        },

        /* ---------- 丑牛：牛铃架 / 犁铧堆 ---------- */
        oxBellRack(g, p, c) {
            /* 牛铃架：两根木柱一根横梁，梁上挂着三枚铜牛铃 */
            oval(g, 0, 13, 10.5, 1.8, p.groundDark);
            seg(g, [[-10, 13], [-10, -8]], p.trunk, 2.2);
            seg(g, [[10, 13], [10, -8]], p.trunk, 2.2);
            seg(g, [[-12.4, -8], [12.4, -8]], c.INK, 3.2);
            seg(g, [[-12.4, -8], [12.4, -8]], p.trunk, 1.6);
            [[-5.6], [0], [5.6]].forEach(([x], i) => {
                if (WORN && i === 1) return;      /* 破败：中间那枚铃早掉了 */
                seg(g, [[x, -8], [x, -5.4]], c.INK, 0.8);
                shape(g, [[x - 2.8, -5.4], [x + 2.8, -5.4], [x + 3.6, 0.6], [x - 3.6, 0.6]], c.BRONZE, c.INK, 1);
                dot(g, x, 1.4, 1, c.INK);
            });
            if (WORN) {
                /* 掉在地上的那枚 + 梁上一道裂 */
                shape(g, [[6, 9.4], [10.4, 9.4], [11.4, 12.6], [5, 12.6]], c.BRONZE, c.INK, 0.9);
                crack(g, -4, -8, 2, 1.2, c.INK);
            } else {
                seg(g, [[-12.4, -9.6], [-12.4, -6.4]], c.CINNABAR, 1.4);
                seg(g, [[12.4, -9.6], [12.4, -6.4]], c.CINNABAR, 1.4);
            }
        },
        oxSharePile(g, p, c) {
            /* 犁铧堆：三枚铜铧叠成一堆，边上靠着一把旧锄 */
            oval(g, 0, 13, 11.5, 1.8, p.groundDark);
            const rust = WORN ? p.rock : c.BRONZE;
            shape(g, [[-12.4, 12.6], [-1, 12.8], [-6.4, 1.4]], rust, c.INK, 1.2);
            shape(g, [[-3.4, 12.8], [8.4, 12.6], [3, 2.6]], rust, c.INK, 1.2);
            shape(g, [[-6.4, 6.4], [3.4, 6.6], [-1.4, -4.4]], WORN ? p.rockLight : c.OCHRE, c.INK, 1.2);
            seg(g, [[-6.4, 1.4], [-2, 8.6]], c.INK, 0.7);
            seg(g, [[3, 2.6], [0, 9.4]], c.INK, 0.7);
            if (WORN) {
                /* 破败：铧早锈了，最上那枚翻到一边，锄也断了 */
                shape(g, [[6.4, 12.8], [13, 11.4], [11.4, 7.4]], p.rockLight, c.INK, 1);
                crack(g, -4.4, 8.4, 2.2, 1.2, c.INK);
            } else {
                seg(g, [[9.4, 12.6], [11.6, -8]], p.trunk, 1.8);
                seg(g, [[8.4, -8.6], [13.4, -7]], c.INK, 2.6);
                seg(g, [[8.4, -8.6], [13.4, -7]], c.BRONZE, 1.4);
            }
        },

        /* ---------- 卯兔：捣药杵 / 桂花酒坛 ---------- */
        rabbitPestle(g, p, c) {
            /* 捣药杵：石台上横着一根玉杵，杵头沾着药粉，台边落着桂花 */
            oval(g, 0, 13, 11.5, 1.8, p.groundDark);
            shape(g, [[-11.4, 3.4], [11.4, 3.4], [10, 12.4], [-10, 12.4]], p.rock, c.INK, 1.2);
            shape(g, [[-11.4, 3.4], [11.4, 3.4], [10.6, 0.4], [-10.6, 0.4]], p.rockLight, c.INK, 1.1);
            if (WORN) {
                /* 破败：玉杵断成两截，药粉也撒了一台 */
                seg(g, [[-8.4, -1.4], [-2.4, -1.4]], c.INK, 4.6);
                seg(g, [[-8.4, -1.4], [-2.4, -1.4]], c.MALACHITE, 2.8);
                seg(g, [[1.4, -2.6], [8.4, -4.4]], c.INK, 4.6);
                seg(g, [[1.4, -2.6], [8.4, -4.4]], c.MALACHITE, 2.8);
                dot(g, 0, 1.4, 1.4, c.GAMBOGE);
                crack(g, -4, 6.4, 2.2, 1.2, c.INK);
            } else {
                /* 玉杵：墨边包石绿，一头粗一头细 */
                seg(g, [[-9.4, -1.4], [9.4, -1.4]], c.INK, 4.8);
                seg(g, [[-9.4, -1.4], [9.4, -1.4]], c.MALACHITE, 3);
                dot(g, 9.4, -1.4, 2.6, c.INK);
                dot(g, 9.4, -1.4, 1.6, c.MALACHITE);
                dot(g, -9.4, -1.4, 1.6, c.MALACHITE);
                dot(g, 6.4, -3.4, 1.1, c.GAMBOGE);
                dot(g, -3.4, 1.6, 1, c.GAMBOGE);
                dot(g, 0.4, 1.8, 0.9, c.GAMBOGE);
            }
        },
        rabbitWineJar(g, p, c) {
            /* 桂花酒坛：鼓腹陶坛，坛口扎着朱砂封布，坛身贴着藤黄酒签 */
            oval(g, 0, 13, 9.5, 2, p.groundDark);
            g.beginPath();
            g.moveTo(-5, -4.4); g.quadraticCurveTo(-12.4, 3, -6.6, 12.4); g.lineTo(6.6, 12.4);
            g.quadraticCurveTo(12.4, 3, 5, -4.4); g.closePath();
            g.fillStyle = c.OCHRE; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            seg(g, [[-9.4, 2.4], [9.4, 2.4]], c.INK, 0.8);
            oval(g, 0, -4.4, 5, 1.7, p.rockLight, c.INK, 1);
            if (WORN) {
                /* 破败：封布早烂了，坛口敞着，酒也见了底 */
                oval(g, 0, -4.4, 3, 1, c.INK);
                crack(g, 2.4, 5.4, 2.4, 1.2, c.INK);
                oval(g, -10.6, 10.6, 2.4, 1.2, p.groundDark, c.INK, 0.7);
            } else {
                shape(g, [[-6.6, -4.4], [6.6, -4.4], [5.4, -8.4], [-5.4, -8.4]], c.CINNABAR, c.INK, 1.1);
                seg(g, [[-6.6, -4.4], [-8.4, -1.4]], c.CINNABAR, 1.4);
                seg(g, [[6.6, -4.4], [8.4, -1.4]], c.CINNABAR, 1.4);
                box(g, -3, 4.4, 6, 5.4, 0.8, c.GAMBOGE, c.INK, 0.9);
                seg(g, [[-1.4, 6.4], [1.4, 6.4]], c.INK, 0.7);
                seg(g, [[-1.4, 8.2], [1.4, 8.2]], c.INK, 0.7);
            }
        },

        /* ---------- 巳蛇：蛇卵石 / 药臼 ---------- */
        snakeEggStone(g, p, c) {
            /* 蛇卵石：扁石上凹着一个苔窝，窝里挤着三枚蛇卵 */
            oval(g, 0, 13, 12, 1.9, p.groundDark);
            shape(g, [[-12, 11.6], [-11, 2.4], [-3.4, -3.4], [6.4, -2.6], [12, 3.4], [12, 11.6]], p.rock, c.INK, 1.2);
            shape(g, [[-11, 2.4], [-3.4, -3.4], [0.4, 2.4], [-5.4, 7.4], [-12, 11.6]], p.rockLight);
            oval(g, 0.6, 5.4, 7.4, 3.4, p.leaf, c.INK, 0.9);
            if (WORN) {
                /* 破败：卵早孵了，只剩两半空壳，窝也叫苔封死 */
                shape(g, [[-3.4, 5.4], [-1, 2.4], [1.4, 5.4]], c.PAPER, c.INK, 0.9);
                shape(g, [[2.4, 6.4], [4.4, 3.6], [6.4, 6.4]], c.PAPER, c.INK, 0.9);
                crack(g, -6.4, 0.4, 2.2, 1.2, c.INK);
            } else {
                oval(g, -2.4, 4.6, 2.6, 3.2, c.PAPER, c.INK, 1, 0.3);
                oval(g, 2.6, 4.2, 2.6, 3.2, c.PAPER, c.INK, 1, -0.3);
                oval(g, 0.2, 7, 2.6, 3, c.PAPER, c.INK, 1, 0.1);
                dot(g, -2.8, 3.8, 0.6, c.MALACHITE);
                dot(g, 2.2, 3.4, 0.6, c.MALACHITE);
            }
        },
        snakeHerbMortar(g, p, c) {
            /* 药臼：矮石臼里一臼青草药泥，臼边搁着两粒石缝青榄 */
            oval(g, 0, 13, 10.5, 1.9, p.groundDark);
            shape(g, [[-9.4, 0.4], [9.4, 0.4], [7, 12.4], [-7, 12.4]], p.rock, c.INK, 1.2);
            seg(g, [[-8.4, 6.4], [8.4, 6.4]], c.INK, 0.7);
            oval(g, 0, 0.4, 9.4, 3, p.rockLight, c.INK, 1.1);
            if (WORN) {
                /* 破败：药早干成了一坨，杵也断了 */
                oval(g, 0, 0.6, 6, 1.8, p.groundDark);
                seg(g, [[3, 0.4], [8.4, -6.4]], c.INK, 3.4);
                seg(g, [[3, 0.4], [8.4, -6.4]], p.trunk, 1.8);
                crack(g, -4, 5.4, 2.4, 1.2, c.INK);
            } else {
                oval(g, 0, 0.6, 6.4, 2, p.leaf);
                dot(g, -2.4, 0.4, 1.1, p.leafLight);
                dot(g, 1.6, 1, 1, p.leafLight);
                /* 短杵：墨边包木 */
                seg(g, [[2.4, 0], [9.4, -9.4]], c.INK, 4.2);
                seg(g, [[2.4, 0], [9.4, -9.4]], p.trunk, 2.4);
            }
            /* 臼边两粒青榄（破败：早干瘪了） */
            oval(g, -10.4, 10.6, 2.2, 2, WORN ? p.rock : c.MALACHITE, c.INK, 0.9);
            oval(g, -6.6, 12, 1.9, 1.8, WORN ? p.rock : c.MALACHITE, c.INK, 0.9);
        },

        /* ---------- 午马：蹄铁堆 / 草料筛 ---------- */
        horseShoePile(g, p, c) {
            /* 蹄铁堆：三只铁蹄铁叠在一起，边上横着一把钉锤 */
            oval(g, 0, 13, 11.5, 1.9, p.groundDark);
            const iron = WORN ? p.rock : c.SLATE;
            /* 一只蹄铁：开口朝上的 U 形，墨边包铁色 */
            const shoe = (x, y, r) => {
                g.beginPath();
                g.arc(x, y, r, 0.15, Math.PI - 0.15);
                pen(g, c.INK, 3.6); g.stroke();
                pen(g, iron, 1.8); g.stroke();
            };
            shoe(-3.4, 9.2, 5.2);
            shoe(4.4, 9.4, 5.2);
            if (WORN) {
                /* 破败：蹄铁早锈成一堆，最上那只翻在一边，钉锤也没了 */
                shoe(-9.4, 4.4, 4.6);
                dot(g, 8.4, 3.4, 1, c.INK);
                crack(g, 1.4, 6.4, 2, 1.2, c.INK);
            } else {
                shoe(0.4, 3.4, 5.2);
                seg(g, [[9.4, 12.4], [11.4, -6.4]], p.trunk, 1.8);
                box(g, 8.4, -9.4, 6, 4, 0.8, c.SLATE, c.INK, 1);
            }
        },
        horseSieve(g, p, c) {
            /* 草料筛：斜靠着的圆竹筛，筛里一层金黄草料 */
            oval(g, 0, 13, 11, 1.9, p.groundDark);
            oval(g, -0.6, 2.4, 10.4, 8.4, c.OCHRE, c.INK, 1.3, -0.35);
            oval(g, -0.6, 2.4, 8.4, 6.4, p.rockLight, c.INK, 0.9, -0.35);
            if (WORN) {
                /* 破败：筛底早破了个大洞，草料漏了一地 */
                oval(g, 1.4, 3.4, 3.6, 2.8, p.groundDark, c.INK, 0.9, -0.35);
                [[-9.4, 11.6], [-5.4, 12.6], [6.4, 11.8], [9.6, 12.4]].forEach(([x, y]) => dot(g, x, y, 1, c.GAMBOGE));
                crack(g, -4.4, -1.4, 2.2, 1.2, c.INK);
            } else {
                oval(g, -0.6, 2.6, 6.6, 4.6, c.GAMBOGE, c.INK, 0.7, -0.35);
                [[-3.4, 1.4], [1.4, 0.4], [2.4, 4.4], [-2.4, 4.6], [-0.4, 2.6]].forEach(([x, y]) => dot(g, x, y, 0.9, c.PAPER));
                seg(g, [[-9.4, -2.4], [-7.4, -5.4]], c.CINNABAR, 1.3);
            }
        },

        /* ---------- 未羊：羊铃 / 剪毛剪 ---------- */
        sheepBell(g, p, c) {
            /* 羊铃：木橛上挂着一只铜羊铃，铃下坠着朱砂流苏 */
            oval(g, 0, 13, 8.5, 1.8, p.groundDark);
            shape(g, [[-2.4, 13], [-2.4, -10.4], [2.4, -10.4], [2.4, 13]], p.trunk, c.INK, 1.2);
            seg(g, [[-2.4, -8.4], [-9.4, -8.4]], p.trunk, 2);
            if (WORN) {
                /* 破败：皮带早断了，铃掉在地上，流苏也散了 */
                shape(g, [[-11.4, 8.4], [-6.4, 8.4], [-5.4, 12.4], [-12.4, 12.4]], c.BRONZE, c.INK, 1);
                dot(g, -8.9, 12.8, 1, c.INK);
                crack(g, 0.6, 2.4, 2.2, 1.2, c.INK);
            } else {
                seg(g, [[-8.4, -8.4], [-8.4, -3.4]], c.CINNABAR, 1.4);
                shape(g, [[-11.4, -3.4], [-5.4, -3.4], [-4.4, 3.4], [-12.4, 3.4]], c.BRONZE, c.INK, 1.1);
                seg(g, [[-11.8, 0.4], [-5, 0.4]], c.INK, 0.7);
                dot(g, -8.4, 4.4, 1.1, c.INK);
                seg(g, [[-8.4, 5.4], [-8.4, 10.4]], c.CINNABAR, 1.6);
                seg(g, [[-9.6, 6.4], [-10.4, 9.4]], c.CINNABAR, 1.1);
                seg(g, [[-7.2, 6.4], [-6.4, 9.4]], c.CINNABAR, 1.1);
            }
        },
        sheepShears(g, p, c) {
            /* 剪毛剪：一把大铁剪斜搁在石头上，剪口夹着一撮羊毛 */
            oval(g, 0, 13, 11, 1.9, p.groundDark);
            shape(g, [[-11.4, 12.4], [-10, 4.4], [-1, 1.4], [9.4, 4.4], [11.4, 12.4]], p.rock, c.INK, 1.2);
            shape(g, [[-10, 4.4], [-1, 1.4], [1.4, 5.4], [-6, 9.4], [-11.4, 12.4]], p.rockLight);
            const iron = WORN ? p.rock : c.SLATE;
            if (WORN) {
                /* 破败：剪子早锈死了，一半刃断了，羊毛也早没了 */
                seg(g, [[-8.4, 2.4], [-1.4, 6.4]], c.INK, 3);
                seg(g, [[-8.4, 2.4], [-1.4, 6.4]], iron, 1.4);
                seg(g, [[-8.4, 8.4], [-3.4, 6.4]], c.INK, 3);
                seg(g, [[-8.4, 8.4], [-3.4, 6.4]], iron, 1.4);
                ring(g, -10.4, 5.4, 2.4, 2.4, c.INK, 1.4);
                crack(g, 3.4, 6.4, 2.2, 1.2, c.INK);
            } else {
                /* 两片刃交叉 + 两个环柄 */
                seg(g, [[-9.4, 1.4], [8.4, 6.4]], c.INK, 3.2);
                seg(g, [[-9.4, 1.4], [8.4, 6.4]], iron, 1.6);
                seg(g, [[-9.4, 8.4], [8.4, 2.4]], c.INK, 3.2);
                seg(g, [[-9.4, 8.4], [8.4, 2.4]], iron, 1.6);
                ring(g, -11.4, 1.4, 2.2, 2.2, c.INK, 1.4);
                ring(g, -11.4, 8.4, 2.2, 2.2, c.INK, 1.4);
                /* 剪口的羊毛 */
                oval(g, 8.4, 4.4, 3, 2.6, c.PAPER, c.INK, 0.9);
                dot(g, 6.4, 4.4, 1.4, c.PAPER);
            }
        },

        /* ---------- 申猴：猴儿酒罐 / 藤编筐 ---------- */
        monkeyWineJar(g, p, c) {
            /* 猴儿酒罐：藤绳扎口的葫芦罐，罐口盖着一片蕉叶 */
            oval(g, 0, 13, 9, 1.9, p.groundDark);
            oval(g, 0, 6.4, 8.4, 6.4, c.OCHRE, c.INK, 1.2);
            oval(g, 0, -3.4, 5.4, 4.4, c.OCHRE, c.INK, 1.2);
            seg(g, [[-4.4, -1.4], [4.4, -1.4]], c.INK, 0.9);
            if (WORN) {
                /* 破败：蕉叶早烂了，罐口敞着，罐身也裂了 */
                oval(g, 0, -7.4, 3.4, 1.2, c.INK);
                crack(g, 3.4, 4.4, 2.4, 1.2, c.INK);
                oval(g, 9.6, 11.4, 2.6, 1.2, p.groundDark, c.INK, 0.7);
            } else {
                leaf(g, 0, -8.4, 6.4, 2.6, p.leafLight, p.leafDark);
                seg(g, [[-5.4, -5.4], [5.4, -5.4]], c.CINNABAR, 1.4);
                dot(g, 0, -1.4, 1.2, c.CINNABAR);
                /* 罐腹一枚青芒印 */
                oval(g, 0, 6.4, 2.6, 2.2, c.MALACHITE, c.INK, 0.8);
            }
        },
        monkeyVineBasket(g, p, c) {
            /* 藤编筐：藤条编的深筐，筐里码着三只林间青芒 */
            oval(g, 0, 13, 10.5, 1.9, p.groundDark);
            if (WORN) {
                /* 破败：提梁断了一头 */
                seg(g, [[-8.4, 1.4], [-11.4, -6.4]], c.INK, 2.6);
                seg(g, [[-8.4, 1.4], [-11.4, -6.4]], p.trunk, 1.2);
            } else {
                g.beginPath();
                g.moveTo(-8.4, 1.4); g.quadraticCurveTo(0, -15, 8.4, 1.4);
                pen(g, c.INK, 2.6); g.stroke();
                pen(g, p.trunk, 1.2); g.stroke();
            }
            g.beginPath();
            g.moveTo(-10.4, 1.4); g.lineTo(10.4, 1.4);
            g.quadraticCurveTo(9.6, 10.4, 6, 12.4); g.lineTo(-6, 12.4);
            g.quadraticCurveTo(-9.6, 10.4, -10.4, 1.4); g.closePath();
            g.fillStyle = p.trunk; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            /* 藤编的斜纹 */
            [[-7.4, 4.4, -4.4, 11.4], [-1.4, 4.4, 1.6, 11.4], [4.4, 4.4, 7.4, 11.4]].forEach(([x1, y1, x2, y2]) =>
                seg(g, [[x1, y1], [x2, y2]], c.INK, 0.7));
            seg(g, [[-10, 5.4], [10, 5.4]], c.INK, 0.8);
            if (WORN) {
                /* 破败：青芒早没了，筐也破了个洞 */
                oval(g, 0, 1.4, 9.6, 2.6, p.groundDark, c.INK, 1);
                oval(g, 2.4, 8.4, 2.6, 2, p.groundDark, c.INK, 0.8);
            } else {
                oval(g, 0, 1.4, 9.6, 2.6, c.OCHRE, c.INK, 1);
                oval(g, -4.4, -0.6, 3.2, 2.6, c.MALACHITE, c.INK, 1);
                oval(g, 1.4, -1.4, 3.2, 2.6, c.MALACHITE, c.INK, 1);
                oval(g, 6.4, 0.4, 3, 2.4, c.MALACHITE, c.INK, 1);
                dot(g, -5.2, -1.4, 0.7, c.PAPER);
                dot(g, 0.6, -2.2, 0.7, c.PAPER);
            }
        },

        /* ---------- 酉鸡：鸡毛掸 / 孵化窝 ---------- */
        chickenDuster(g, p, c) {
            /* 鸡毛掸：斜靠着的木柄掸子，柄头一蓬鸡毛 */
            oval(g, 0, 13, 8.5, 1.8, p.groundDark);
            /* 掸柄 + 柄头的藤黄缠线 */
            seg(g, [[7.4, 12.4], [-2.4, -4.4]], c.INK, 3.2);
            seg(g, [[7.4, 12.4], [-2.4, -4.4]], p.trunk, 1.6);
            seg(g, [[-1.4, -2.4], [-3.4, -6.4]], c.GAMBOGE, 1.6);
            if (WORN) {
                /* 破败：鸡毛早秃得只剩两根，柄也裂了 */
                seg(g, [[-3.4, -6.4], [-9.4, -10.4]], c.PAPER, 1.6);
                seg(g, [[-3.4, -6.4], [-5.4, -12.4]], c.PAPER, 1.6);
                oval(g, 9.6, 11.6, 2.2, 1.2, c.PAPER, c.INK, 0.7);
                crack(g, 2.4, 4.4, 2.2, 1.2, c.INK);
            } else {
                /* 一蓬鸡毛：三片羽，根部朱砂扎紧 */
                [[-9.4, -10.4], [-4.4, -13.4], [-10.4, -5.4]].forEach(([x, y]) => {
                    seg(g, [[-3.4, -6.4], [x, y]], c.INK, 3.4);
                    seg(g, [[-3.4, -6.4], [x, y]], c.PAPER, 2);
                });
                dot(g, -3.6, -6.6, 1.8, c.CINNABAR);
                seg(g, [[-8.4, -10.4], [-9.6, -11.4]], c.CINNABAR, 1.2);
                seg(g, [[-9.4, -6.4], [-10.6, -6.4]], c.CINNABAR, 1.2);
            }
        },
        chickenBroodNest(g, p, c) {
            /* 孵化窝：草编的浅窝，窝里趴着一只抱窝的母鸡 */
            oval(g, 0, 13, 11.5, 1.9, p.groundDark);
            g.beginPath();
            g.moveTo(-11.4, 3.4); g.quadraticCurveTo(-12.4, 12.4, 0, 12.4);
            g.quadraticCurveTo(12.4, 12.4, 11.4, 3.4);
            g.quadraticCurveTo(0, 7.4, -11.4, 3.4); g.closePath();
            g.fillStyle = c.GAMBOGE; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            [[-8.4, 6.4, -7.4, 11.4], [-3.4, 8, -3, 12.4], [2.4, 8.4, 2.4, 12.4], [7.4, 6.4, 8.4, 11.4]].forEach(([x1, y1, x2, y2]) =>
                seg(g, [[x1, y1], [x2, y2]], c.INK, 0.7));
            if (WORN) {
                /* 破败：鸡早跑没了，窝里只剩两半空蛋壳 */
                oval(g, 0, 5.4, 9.4, 2.6, p.groundDark, c.INK, 0.9);
                shape(g, [[-4.4, 5.4], [-2.4, 2.4], [-0.4, 5.4]], c.PAPER, c.INK, 0.9);
                shape(g, [[1.4, 5.6], [3.4, 3], [5.4, 5.6]], c.PAPER, c.INK, 0.9);
                crack(g, -6.4, 8.4, 2.2, 1.2, c.INK);
            } else {
                /* 抱窝的母鸡 */
                oval(g, 0, 3.4, 8.4, 5.4, c.OCHRE, c.INK, 1.2);
                oval(g, 6.4, -1.4, 3.4, 3.2, c.OCHRE, c.INK, 1.1);
                seg(g, [[9.4, -1.4], [12.4, -0.4]], c.CINNABAR, 1.6);
                dot(g, 7.4, -2.4, 0.8, c.INK);
                dot(g, 5.4, -4.4, 1.4, c.CINNABAR);
                oval(g, -3.4, 2.4, 3.4, 2.6, c.PAPER, c.INK, 0.8, 0.2);
                seg(g, [[-8.4, 1.4], [-12.4, -1.4]], c.INK, 3.4);
                seg(g, [[-8.4, 1.4], [-12.4, -1.4]], c.OCHRE, 2);
            }
        },

        /* ---------- 戌狗：猎哨 / 看门石 ---------- */
        dogWhistle(g, p, c) {
            /* 猎哨：木桩上钉着一枚铜哨，哨尾拴着朱砂绳，绳上系一根羽毛 */
            oval(g, 0, 13, 9, 1.8, p.groundDark);
            shape(g, [[-3.4, 13], [-3.4, -11], [1.4, -11], [1.4, 13]], p.trunk, c.INK, 1.2);
            oval(g, -1, -11, 2.4, 1.2, p.rockLight, c.INK, 0.9);
            dot(g, -1, -5.4, 1, c.INK);
            if (WORN) {
                /* 破败：绳早断了，哨子掉在桩脚，羽毛也脏了 */
                shape(g, [[3.4, 8.4], [10.4, 9.4], [10.4, 11.6], [3.4, 11.4]], p.rock, c.INK, 1);
                seg(g, [[10.4, 10.4], [12.6, 12.4]], c.CINNABAR, 1.2);
                crack(g, -1.4, 2.4, 2.2, 1.2, c.INK);
            } else {
                seg(g, [[-1, -5.4], [4.4, -4.4]], c.CINNABAR, 1.6);
                /* 铜哨：一截粗横管，管上一道哨窗，管尾一个喇叭口 */
                shape(g, [[4.4, -4.4], [11.4, -5.4], [11.4, 1.4], [4.4, 0.4]], c.BRONZE, c.INK, 1.2);
                box(g, 6.4, -3.4, 2.6, 2.6, 0.4, c.INK);
                oval(g, 11.4, -2, 1.8, 3.6, c.BRONZE, c.INK, 1);
                /* 哨尾的羽毛 */
                seg(g, [[11.4, 1.6], [10.4, 5.4]], c.CINNABAR, 1.3);
                leaf(g, 8.4, 7.4, 3.6, 2.2, c.PAPER, c.INK);
            }
        },
        dogDoorStone(g, p, c) {
            /* 看门石：门前那方门墩石，石鼓上浮雕一只守门狮爪，石侧一道朱砂门框 */
            oval(g, 0, 13, 10.5, 1.9, p.groundDark);
            shape(g, [[6.4, 12.4], [6.4, -11.4], [10.4, -11.4], [10.4, 12.4]], c.CINNABAR, c.INK, 1.2);
            shape(g, [[-11.4, 12.4], [-11.4, 3.4], [6.4, 3.4], [6.4, 12.4]], p.rock, c.INK, 1.2);
            oval(g, -2.4, -1.4, 8.4, 6.4, p.rockLight, c.INK, 1.2);
            if (WORN) {
                /* 破败：鼓面上的浮雕早磨平了，石头也缺了一角 */
                crack(g, -4.4, -3.4, 2.4, 1.2, c.INK);
                shape(g, [[-11.4, 3.4], [-7.4, 3.4], [-11.4, 7.4]], p.groundDark, c.INK, 0.9);
                oval(g, -2.4, 8.4, 3.4, 1.6, p.leaf);
                oval(g, 3.4, 10.4, 2.4, 1.4, p.leafLight);
            } else {
                /* 狮爪浮雕：掌 + 三道爪（掌用石青灰压深，32px 下才读得出「爪」） */
                oval(g, -2.4, 0.6, 4.6, 3.6, c.SLATE, c.INK, 1);
                [[-5.6, -2.6], [-2.4, -3.8], [0.8, -2.6]].forEach(([x, y]) => oval(g, x, y, 1.3, 1.5, c.INK));
                ring(g, -2.4, -1.4, 6.4, 4.6, c.AZURITE, 0.8);
            }
        },

        /* ---------- 亥猪：潲瓢 / 稻草人 ---------- */
        pigSlopLadle(g, p, c) {
            /* 潲瓢：葫芦瓢绑在长竹柄上，斜靠在木架上，瓢里还剩半瓢潲水 */
            oval(g, 0, 13, 9.5, 1.8, p.groundDark);
            seg(g, [[-9.4, 13], [-9.4, -9.4]], p.trunk, 2.2);
            seg(g, [[-11.4, -7.4], [-6.4, -7.4]], p.trunk, 2);
            /* 竹柄：破败时折成两截 */
            const tip = WORN ? [-2.4, -1.4] : [6.4, 6.4];
            seg(g, [[-9.4, -7.4], tip], c.INK, 3);
            seg(g, [[-9.4, -7.4], tip], c.GAMBOGE, 1.4);
            if (WORN) {
                /* 破败：瓢早摔裂了，柄也折了 */
                seg(g, [[1.4, 0.4], [6.4, 6.4]], c.INK, 3);
                seg(g, [[1.4, 0.4], [6.4, 6.4]], c.GAMBOGE, 1.4);
                shape(g, [[2.4, 8.4], [8.4, 7.4], [10.4, 11.4], [3.4, 12.4]], c.OCHRE, c.INK, 1.1);
                crack(g, 5.4, 9.4, 1.8, 1.2, c.INK);
            } else {
                oval(g, 7.4, 8.4, 4.6, 4, c.OCHRE, c.INK, 1.2, -0.6);
                oval(g, 7.4, 8.4, 3, 2.6, p.groundDark, c.INK, 0.8, -0.6);
                seg(g, [[4.4, 4.4], [6.4, 8.4]], c.CINNABAR, 1.6);
            }
        },
        pigScarecrow(g, p, c) {
            /* 稻草人：十字木架上扎着一捆稻草，头上一顶破草帽，腰上一条朱砂布 */
            oval(g, 0, 13, 9, 1.8, p.groundDark);
            seg(g, [[0, 13], [0, -6.4]], p.trunk, 2.2);
            seg(g, [[-11.4, -1.4], [WORN ? 4.4 : 11.4, WORN ? 1.4 : -1.4]], p.trunk, 2);
            /* 稻草身 */
            shape(g, [[-5.4, -3.4], [5.4, -3.4], [7.4, 9.4], [-7.4, 9.4]], c.GAMBOGE, c.INK, 1.1);
            [[-3.4, -1.4, -4.4, 8.4], [0, -1.4, 0, 8.6], [3.4, -1.4, 4.4, 8.4]].forEach(([x1, y1, x2, y2]) =>
                seg(g, [[x1, y1], [x2, y2]], c.INK, 0.7));
            oval(g, 0, -6.4, 3.6, 3.4, c.PAPER, c.INK, 1.1);
            if (WORN) {
                /* 破败：草帽早掉了，稻草也散了一地 */
                shape(g, [[-12.4, 10.4], [-6.4, 9.4], [-5.4, 12.4], [-11.4, 12.8]], c.GAMBOGE, c.INK, 1);
                seg(g, [[6.4, 11.4], [11.4, 12.4]], c.GAMBOGE, 1.2);
                crack(g, 2.4, 2.4, 2.2, 1.2, c.INK);
            } else {
                shape(g, [[-7.4, -8.4], [7.4, -8.4], [3.4, -12.4], [-3.4, -12.4]], c.OCHRE, c.INK, 1.1);
                seg(g, [[-6.4, 3.4], [6.4, 3.4]], c.CINNABAR, 1.8);
                dot(g, -1.4, -6.4, 0.8, c.INK);
                dot(g, 1.4, -6.4, 0.8, c.INK);
            }
        },

        /* ---------- 寅虎：虎牙串 / 磨爪木 ---------- */
        tigerFangString(g, p, c) {
            /* 虎牙串：枯枝上悬着一串虎牙，牙尖朝下，串尾坠一颗朱砂珠 */
            oval(g, 0, 13, 9, 1.8, p.groundDark);
            seg(g, [[-12.4, -9.4], [11.4, -6.4]], c.INK, 3);
            seg(g, [[-12.4, -9.4], [11.4, -6.4]], p.trunk, 1.6);
            if (WORN) {
                /* 破败：串绳早断了，牙散在地上，枝也裂了 */
                [[-6.4, 10.4, 0.4], [1.4, 11.6, -0.5], [8.4, 10.4, 1.1]].forEach(([x, y, r]) =>
                    oval(g, x, y, 1.4, 3, c.PAPER, c.INK, 0.9, r));
                crack(g, -2.4, -8, 2.2, 1.2, c.INK);
            } else {
                seg(g, [[-6.4, -8.4], [-6.4, 3.4], [6.4, 5.4], [6.4, -7.4]], c.CINNABAR, 1);
                [[-6.4, -5.4], [-6.4, -0.4], [0, 1.4], [6.4, -4.4]].forEach(([x, y]) =>
                    shape(g, [[x - 1.8, y], [x + 1.8, y], [x, y + 4.4]], c.PAPER, c.INK, 0.9));
                dot(g, 6.4, 6.4, 1.6, c.CINNABAR);
            }
        },
        tigerScratchLog(g, p, c) {
            /* 磨爪木：横倒的一截枯木，木身上四道朱砂爪痕，桩头露着年轮 */
            oval(g, 0, 13, 12, 1.9, p.groundDark);
            shape(g, [[-11.4, 3.4], [9.4, 1.4], [10.4, 9.4], [-10.4, 11.4]], p.trunk, c.INK, 1.2);
            oval(g, -10.6, 7.4, 2.4, 4, p.rockLight, c.INK, 1.1);
            ring(g, -10.6, 7.4, 1.2, 2, c.INK, 0.7);
            /* 一截断枝 */
            seg(g, [[2.4, 2.4], [4.4, -3.4]], c.INK, 3);
            seg(g, [[2.4, 2.4], [4.4, -3.4]], p.trunk, 1.6);
            if (WORN) {
                /* 破败：爪痕早叫霜风磨平了，木头也裂了 */
                crack(g, -3.4, 4.4, 2.6, 1.3, c.INK);
                oval(g, 5.4, 11.4, 3.4, 1.6, p.leaf);
            } else {
                [[-6.4, 4.4, -5.4, 10.4], [-2.4, 4, -1.4, 10.4], [1.6, 3.6, 2.6, 10], [5.6, 3.4, 6.6, 9.6]].forEach(([x1, y1, x2, y2]) =>
                    seg(g, [[x1, y1], [x2, y2]], c.CINNABAR, 1.5));
                dot(g, 8.4, -1.4, 1.2, c.PAPER);
            }
        },

        /* ---------- 辰龙：龙鳞片 / 云纹鼓 ---------- */
        dragonScale(g, p, c) {
            /* 龙鳞片：一片石绿龙鳞斜卧在石上，鳞脊一道石青，鳞尖一点藤黄 */
            oval(g, 0, 13, 11, 1.9, p.groundDark);
            shape(g, [[-11.4, 12.4], [-10, 5.4], [-1, 3.4], [9.4, 5.4], [11.4, 12.4]], p.rock, c.INK, 1.2);
            g.beginPath();
            g.moveTo(0, -11.4);
            g.quadraticCurveTo(9.4, -2.4, 7.4, 5.4);
            g.quadraticCurveTo(0, 9.4, -7.4, 5.4);
            g.quadraticCurveTo(-9.4, -2.4, 0, -11.4);
            g.closePath();
            g.fillStyle = WORN ? p.rockLight : c.MALACHITE; g.fill(); pen(g, c.INK, 1.2); g.stroke();
            if (WORN) {
                /* 破败：鳞片早裂成两半，鳞脊也磨没了 */
                seg(g, [[0, -11.4], [-1.4, -3.4], [1.4, 2.4], [0, 8.4]], c.INK, 1);
                crack(g, -4.4, 0.4, 2.4, 1.2, c.INK);
            } else {
                seg(g, [[0, -9.4], [0, 6.4]], c.AZURITE, 1.6);
                seg(g, [[-5.4, -1.4], [0, 1.4], [5.4, -1.4]], c.INK, 0.8);
                seg(g, [[-6.4, 2.4], [0, 5.4], [6.4, 2.4]], c.INK, 0.8);
                dot(g, 0, -11.4, 1.4, c.GAMBOGE);
            }
        },
        dragonCloudDrum(g, p, c) {
            /* 云纹鼓：朱砂鼓身架在木架上，鼓面绷着白皮，鼓腰两朵石青云纹 */
            oval(g, 0, 13, 10, 1.9, p.groundDark);
            seg(g, [[-8.4, 13], [-5.4, 6.4]], p.trunk, 2);
            seg(g, [[8.4, 13], [5.4, 6.4]], p.trunk, 2);
            oval(g, 0, 0.4, 9.4, 7.4, c.CINNABAR, c.INK, 1.2);
            oval(g, 0, -3.4, 7.2, 3, WORN ? p.groundDark : c.PAPER, c.INK, 1.1);
            if (WORN) {
                /* 破败：鼓面早破了，鼓钉也掉了一排 */
                shape(g, [[-2.4, -4.4], [0.4, -6.4], [3.4, -3.4], [0.4, -1.4]], p.rock, c.INK, 0.9);
                crack(g, -3.4, 3.4, 2.4, 1.2, c.INK);
            } else {
                [[-5.4, 0.4], [-2.6, 1.2], [0.4, 1.4], [3.4, 1.2], [6.2, 0.4]].forEach(([x, y]) => dot(g, x, y, 0.8, c.GAMBOGE));
                spiral(g, -3.6, 4.4, 2.4, c.AZURITE, 0.9, 1.3);
                spiral(g, 3.6, 4.4, 2.4, c.AZURITE, 0.9, 1.3);
                /* 鼓槌 */
                seg(g, [[8.4, -8.4], [12.4, -1.4]], c.INK, 2.4);
                seg(g, [[8.4, -8.4], [12.4, -1.4]], p.trunk, 1.2);
                dot(g, 8.4, -8.4, 1.6, c.PAPER);
            }
        }
    };

    /* 每界六到七件：前三件是二期定下的（一件不许少、不许改名、不许换位置），
       接着是三期、四期新添的——气质都跟着界名与本界那枚果走（FRUIT 表在 mapdata.js） */
    const REALM_PROPS = {
        rat: ["ratHearth", "ratFirewood", "ratCocoBowl", "ratGranary", "ratOilLamp", "ratBambooCage", "ratOilJar"],
        ox: ["oxWaterwheel", "oxPlow", "oxRidgeStone", "oxGrainBasket", "oxBellRack", "oxSharePile"],
        rabbit: ["rabbitOsmanthus", "rabbitMortar", "rabbitMoonGate", "rabbitBasket", "rabbitPestle", "rabbitWineJar"],
        snake: ["snakeCrevice", "snakeMossWell", "snakeShed", "snakeStoneLamp", "snakeEggStone", "snakeHerbMortar"],
        horse: ["horseWindmill", "horseHitchPost", "horseTrough", "horseSaddleRack", "horseHaystack", "horseShoePile", "horseSieve"],
        sheep: ["sheepStele", "sheepFold", "sheepVine", "sheepMilkPail", "sheepBell", "sheepShears"],
        monkey: ["monkeyTrellis", "monkeyStoneStool", "monkeyPits", "monkeyBranch", "monkeyChessboard", "monkeyWineJar", "monkeyVineBasket"],
        chicken: ["chickenCoop", "chickenGranary", "chickenTray", "chickenEggBasket", "chickenDuster", "chickenBroodNest"],
        dog: ["dogKennel", "dogMarker", "dogBone", "dogFoodBowl", "dogWhistle", "dogDoorStone"],
        pig: ["pigMudPit", "pigSlopBucket", "pigMushroomRack", "pigSlopVat", "pigSlopLadle", "pigScarecrow"],
        tiger: ["tigerClawRock", "tigerDeadwood", "tigerFrostStone", "tigerPeltStone", "tigerFangString", "tigerScratchLog"],
        dragon: ["dragonPillar", "dragonCrystal", "dragonGate", "dragonCoilBase", "dragonCenser", "dragonScale", "dragonCloudDrum"]
    };

    function kindsOf(frame) {
        const list = REALM_PROPS[realmOf(frame)];
        return Array.isArray(list) ? list.slice() : [];
    }

    function draw(ctx, frame, kind, px, py, ts) {
        if (!ctx || !frame || !enabled(frame)) return false;
        const paint = typeof kind === "string" && Object.prototype.hasOwnProperty.call(KINDS, kind) ? KINDS[kind] : null;
        if (typeof paint !== "function") return false;
        const tile = Number(frame.tile);
        if (!(tile > 0) || !Number.isFinite(px) || !Number.isFinite(py)) return false;
        const src = paletteOf(frame);
        if (!src) return false;
        const ox = Number(frame.ox) || 0, oy = Number(frame.oy) || 0;
        const cx = Math.round((px - ox) / tile), cy = Math.round((py - oy) / tile);
        const v = hash(cx, cy, 211);
        /* 完好 / 破败：按格坐标定死，调用方什么都不用传；kindsOf 报的还是同一批名字。
           破败态下动效时钟恒为 0——灶火熄、水车停、风车不转，而不是照旧转。 */
        WORN = hash(cx, cy, 911) < WORN_RATIO;
        /* 动效时钟：减动效下恒为 0（画出来的就是 ts=0 那一帧）；
           调用方不传 frame.reduceMotion 就是「照常动」，本文件不擅自去读全局开关。 */
        MOTION = (frame.reduceMotion === true || WORN) ? 0 : (Number(ts) || 0);
        try {
            ctx.save();
            ctx.translate(px + tile / 2, py + tile / 2);
            ctx.scale(tile / BOX, tile / BOX);
            /* 落地影：一枚压扁的平涂墨椭圆，把陈设「按」在地上——平涂、不用 shadowBlur、不用渐变。
               画在任何旋转/倾倒之前：东西歪了，影子还在原地。四边都留出余量，绝不出这一格。
               起笔必须是路径（beginPath 在最前），完好态第一笔才不是透明度；破败态第一笔得是压淡，
               所以破败时把影子的淡度提到前面当第一笔。 */
            const shadowAlpha = WORN ? 0.16 : 0.2;
            if (WORN) ctx.globalAlpha = shadowAlpha;
            ctx.beginPath();
            ctx.globalAlpha = shadowAlpha;
            ctx.fillStyle = src.ink.INK;
            ctx.ellipse(0, 12.4, 9.6, 2.3, 0, 0, TAU);
            ctx.fill();
            ctx.globalAlpha = 1;
            if (WORN) {
                /* 破败三样：整件压淡（褪色）+ 立着的歪倒（倾倒）+ 贴地长草长苔；
                   裂纹与缺角落在各件自己的画法里——只有它知道自己哪一块有料。 */
                ctx.globalAlpha = 0.78;
                if (TOPPLE[kind] === 1) {
                    const lean = (hash(cx, cy, 733) < 0.5 ? -1 : 1) * (0.05 + hash(cx, cy, 577) * 0.04);
                    ctx.translate(0, 13); ctx.rotate(lean); ctx.scale(0.88, 0.88); ctx.translate(0, -13);
                }
                paint(ctx, src.pal, src.ink, v);
                ctx.globalAlpha = 1;
                wornOver(ctx, src.pal, src.ink, v);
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

    root.MapProps = { KINDS, draw, kindsOf, enabled };
    if (typeof module !== "undefined" && module.exports) module.exports = root.MapProps;
})(typeof globalThis !== "undefined" ? globalThis : window);
