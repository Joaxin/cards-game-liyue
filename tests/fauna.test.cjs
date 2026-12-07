/* 界兽物种脸（js/sprites/mapmarks.js 的 SPECIES / speciesSvg / drawSpecies）的护栏：
   18 枚脸一物种一形、分层手绘（淡彩铺底 + 墨线勾边 + 点染），颜色只用 COLORS 那九色，
   认不出的物种键照旧回空串 / false，调用方回落 emoji。 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const MapData = require(path.join(ROOT, "js/map/mapdata.js"));
require(path.join(ROOT, "js/sprites/mapmarks.js"));
const MapMarks = globalThis.MapMarks;

const KEYS = Object.keys(MapData.BEAST_KINDS);
const NINE = ["INK", "PAPER", "CINNABAR", "AZURITE", "MALACHITE", "GAMBOGE", "BRONZE", "OCHRE", "SLATE"];
const EMOJI = /\p{Extended_Pictographic}/u;
const COLOR_KEYS = ["bodyColor", "washColor", "accColor", "acc2Color", "accLineColor", "dabColor", "dotColor"];

/* 走一遍本文件用到的路径子集（M/L/Q/C/Z + 相对半圆弧 a），取墨线外沿的包围盒 */
function pathBounds(d) {
    const tok = d.match(/[A-Za-z]|-?\d*\.?\d+/g) || [];
    let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const grow = (px, py, r) => {
        minX = Math.min(minX, px - r); maxX = Math.max(maxX, px + r);
        minY = Math.min(minY, py - r); maxY = Math.max(maxY, py + r);
    };
    const num = () => parseFloat(tok[i++]);
    while (i < tok.length) {
        if (/[A-Za-z]/.test(tok[i])) {
            cmd = tok[i++];
            if (cmd === "Z") { x = sx; y = sy; continue; }
        }
        if (cmd === "M") { x = num(); y = num(); sx = x; sy = y; grow(x, y, 0); cmd = "L"; }
        else if (cmd === "L") { x = num(); y = num(); grow(x, y, 0); }
        else if (cmd === "Q") { const cx = num(), cy = num(); x = num(); y = num(); grow(cx, cy, 0); grow(x, y, 0); }
        else if (cmd === "C") {
            const ax = num(), ay = num(), bx = num(), by = num(); x = num(); y = num();
            grow(ax, ay, 0); grow(bx, by, 0); grow(x, y, 0);
        } else if (cmd === "a") {
            const rx = num(), ry = num(); num(); num(); num();
            const nx = x + num(), ny = y + num();
            grow((x + nx) / 2, (y + ny) / 2, Math.max(rx, ry));
            x = nx; y = ny;
        } else throw new Error("未识别的路径指令：" + cmd + " @ " + d);
    }
    return { minX, minY, maxX, maxY };
}

function fakeCtx() {
    const calls = [];
    const ctx = { calls, globalAlpha: 1 };
    ["save", "restore", "translate", "scale", "beginPath", "arc", "fill", "stroke"].forEach((name) => {
        ctx[name] = (...args) => calls.push([name, ...args]);
    });
    return ctx;
}
class FakePath2D {
    constructor(d) { this.d = d; }
}

test("物种键与 mapdata 的 BEAST_KINDS 一一对应，一只都不漏", () => {
    assert.equal(KEYS.length, 18);
    assert.deepEqual(Object.keys(MapMarks.SPECIES).sort(), KEYS.slice().sort());
});

test("18 个物种都有非空 SVG，且不含 emoji 字符", () => {
    KEYS.forEach((key) => {
        const svg = MapMarks.speciesSvg(key, 46);
        assert.ok(svg.length > 0, key + " 应有 SVG");
        assert.ok(svg.startsWith("<svg ") && svg.endsWith("</svg>"), key + " 应是一整段 SVG");
        assert.equal(EMOJI.test(svg), false, key + " 的 SVG 里不许混进 emoji");
        assert.ok(svg.includes('class="beast-face"'), key + " 应保留 beast-face 类名");
    });
});

test("viewBox 合法，宽高与 px 一致", () => {
    KEYS.forEach((key) => {
        [28, 46, 96].forEach((px) => {
            const svg = MapMarks.speciesSvg(key, px);
            const vb = /viewBox="([^"]+)"/.exec(svg);
            assert.ok(vb, key + " 应带 viewBox");
            const nums = vb[1].trim().split(/[\s,]+/).map(Number);
            assert.equal(nums.length, 4, key + " 的 viewBox 应是四个数");
            nums.forEach((n) => assert.ok(Number.isFinite(n), key + " 的 viewBox 应全是数字"));
            assert.deepEqual(nums, [0, 0, 24, 24]);
            assert.ok(svg.includes(`width="${px}"`) && svg.includes(`height="${px}"`), key + " 的宽高应跟 px 走");
        });
    });
});

test("COLORS 仍是那九色，一个键不多一个键不少", () => {
    assert.deepEqual(Object.keys(MapMarks.COLORS), NINE);
    NINE.forEach((name) => assert.match(MapMarks.COLORS[name], /^#[0-9a-f]{6}$/i, name + " 应是十六进制色值"));
});

test("分层结构：每只都有淡彩铺底 body 与墨线勾边 line，颜色只取自那九色", () => {
    const palette = NINE.map((n) => MapMarks.COLORS[n].toLowerCase());
    KEYS.forEach((key) => {
        const sp = MapMarks.SPECIES[key];
        assert.ok(sp.body, key + " 缺淡彩铺底 body");
        assert.ok(sp.line, key + " 缺墨线勾边 line");
        COLOR_KEYS.forEach((ck) => {
            if (sp[ck] === undefined) return;
            assert.ok(palette.includes(String(sp[ck]).toLowerCase()), key + " 的 " + ck + " 用了九色之外的颜色");
        });
        assert.ok(sp.bodyOp === undefined || (sp.bodyOp > 0 && sp.bodyOp <= 1), key + " 的 bodyOp 应在 (0,1]");
        assert.ok(sp.washOp === undefined || (sp.washOp > 0 && sp.washOp <= 1), key + " 的 washOp 应在 (0,1]");
    });
});

test("认种特征不许挤出 viewBox（角、耳、羽冠、尾都收在纸盘里）", () => {
    const LAYERS = ["body", "wash", "acc", "acc2", "line", "thin", "accLine", "dab", "dot"];
    KEYS.forEach((key) => {
        const sp = MapMarks.SPECIES[key];
        LAYERS.forEach((L) => {
            if (!sp[L]) return;
            const b = pathBounds(sp[L]);
            ["minX", "minY"].forEach((k) => assert.ok(b[k] >= 0.5, key + "/" + L + " 的 " + k + "=" + b[k] + " 挤出了 viewBox"));
            ["maxX", "maxY"].forEach((k) => assert.ok(b[k] <= 23.5, key + "/" + L + " 的 " + k + "=" + b[k] + " 挤出了 viewBox"));
        });
    });
});

test("未知物种键安全回退：SVG 回空串、Canvas 回 false", () => {
    assert.equal(MapMarks.speciesSvg("__nope__"), "");
    assert.equal(MapMarks.speciesSvg(""), "");
    assert.equal(MapMarks.speciesSvg(undefined), "");
    assert.equal(MapMarks.speciesSvg("deer", 0).length > 0, true, "px 为 0 时照旧按 28 画");
    assert.match(MapMarks.speciesSvg("deer", 0), /width="28"/);

    const saved = globalThis.Path2D;
    globalThis.Path2D = FakePath2D;
    try {
        assert.equal(MapMarks.drawSpecies(fakeCtx(), 10, 10, 40, "__nope__"), false);
        assert.equal(MapMarks.drawSpecies(fakeCtx(), 10, 10, 40, "deer"), true);
        assert.equal(MapMarks.drawSpecies(null, 10, 10, 40, "deer"), false);
    } finally {
        globalThis.Path2D = saved;
    }
    /* 缺 Path2D 时一律回 false，调用方回落 emoji */
    assert.equal(MapMarks.drawSpecies(fakeCtx(), 10, 10, 40, "deer"), false);
});

test("Canvas 通道把每一层都画出来，且不改动调用方的 globalAlpha", () => {
    const saved = globalThis.Path2D;
    globalThis.Path2D = FakePath2D;
    try {
        KEYS.forEach((key) => {
            const ctx = fakeCtx();
            ctx.globalAlpha = 0.5;
            assert.equal(MapMarks.drawSpecies(ctx, 20, 20, 48, key), true, key + " 应画得出来");
            const sp = MapMarks.SPECIES[key];
            const drawn = ctx.calls.filter((c) => c[0] === "fill" || c[0] === "stroke")
                .map((c) => (c[1] && c[1].d) || "").filter(Boolean);
            ["body", "line"].forEach((L) => assert.ok(drawn.includes(sp[L]), key + " 的 " + L + " 层没画出来"));
            assert.equal(ctx.globalAlpha, 0.5, key + " 画完应把 globalAlpha 还回去");
        });
    } finally {
        globalThis.Path2D = saved;
    }
});

test("开关关掉时 speciesSvg / drawSpecies 照旧回空串 / false", () => {
    const saved = globalThis.uiOpts;
    globalThis.uiOpts = { mapMarks: false };
    try {
        assert.equal(MapMarks.enabled(), false);
        assert.equal(MapMarks.speciesSvg("deer", 46), "");
        assert.equal(MapMarks.drawSpecies(fakeCtx(), 10, 10, 40, "deer"), false);
    } finally {
        if (saved === undefined) delete globalThis.uiOpts; else globalThis.uiOpts = saved;
    }
    assert.equal(MapMarks.enabled(), true);
});

/* ---------- 二期：4 只重画物种的认种特征不许退化 ----------
   28px 下装不下细节，全靠轮廓：灰雀的翘尾、岩獾的长身与两道黑带、苍鹰的方头与钩喙、
   翠羽的冠与长尾。下面每一条都钉在「轮廓」上，不钉具体坐标，改笔法不会误伤。 */
const LAYERS = ["body", "wash", "acc", "acc2", "line", "thin", "accLine", "dab", "dot"];

function unionBounds(sp) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    LAYERS.forEach((k) => {
        if (!sp[k]) return;
        const b = pathBounds(sp[k]);
        minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY);
        maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
    });
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

/* 头顶有没有一条压平的直边（方头的标志；圆头/尖耳头的顶上没有这种 L 段） */
function hasFlatTop(d, span) {
    const tok = d.match(/[A-Za-z]|-?\d*\.?\d+/g) || [];
    let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = null, minY = Infinity;
    const segs = [];
    const num = () => parseFloat(tok[i++]);
    while (i < tok.length) {
        if (/[A-Za-z]/.test(tok[i])) {
            cmd = tok[i++];
            if (cmd === "Z") { x = sx; y = sy; continue; }
        }
        if (cmd === "M") { x = num(); y = num(); sx = x; sy = y; minY = Math.min(minY, y); cmd = "L"; }
        else if (cmd === "L") {
            const nx = num(), ny = num();
            segs.push([x, y, nx, ny]);
            x = nx; y = ny; minY = Math.min(minY, y);
        } else if (cmd === "Q") { num(); num(); x = num(); y = num(); minY = Math.min(minY, y); }
        else if (cmd === "C") { num(); num(); num(); num(); x = num(); y = num(); minY = Math.min(minY, y); }
        else if (cmd === "a") {
            const ry = num(); num(); num(); num(); num();
            const nx = x + num(), ny = y + num();
            minY = Math.min(minY, y - ry, ny - ry);
            x = nx; y = ny;
        } else throw new Error("未识别的路径指令：" + cmd + " @ " + d);
    }
    return segs.some((s) => s[1] === s[3] && s[1] === minY && Math.abs(s[2] - s[0]) >= span);
}

test("灰雀：翘尾 + 黑颊斑 + 小锥喙，身子是最小最圆的那只", () => {
    const sp = MapMarks.SPECIES.sparrow;
    const tail = pathBounds(sp.wash);
    assert.ok(tail.maxX >= 19.5, "翘尾要甩到盘子右侧（wash 层 maxX=" + tail.maxX + "）");
    assert.ok(tail.minY <= 8.5, "尾尖要翘到头顶高度（wash 层 minY=" + tail.minY + "）");
    assert.equal(sp.acc2Color, MapMarks.COLORS.INK, "黑颊斑得是墨色");
    const cheek = pathBounds(sp.acc2);
    assert.ok(cheek.maxX - cheek.minX <= 4.5 && cheek.maxY - cheek.minY <= 4.5,
        "颊斑是脸上的一块，不是整颗头（" + (cheek.maxX - cheek.minX).toFixed(1) + "×" + (cheek.maxY - cheek.minY).toFixed(1) + "）");
    const body = pathBounds(sp.body);
    const ratio = (body.maxX - body.minX) / (body.maxY - body.minY);
    assert.ok(ratio > 0.75 && ratio < 1.3, "灰雀的身子得是圆的（宽高比 " + ratio.toFixed(2) + "）");
    const beak = pathBounds(sp.acc);
    assert.ok(beak.maxX - beak.minX <= 3.2, "灰雀是小锥喙，不是鹰钩（喙宽 " + (beak.maxX - beak.minX).toFixed(1) + "）");
    assert.equal(sp.accColor, MapMarks.COLORS.GAMBOGE, "锥喙是藤黄");
});

test("岩獾：白头 + 两道过眼黑纵纹 + 低矮长身短腿（不许再读成一张面具）", () => {
    const sp = MapMarks.SPECIES.badger;
    assert.equal(sp.bodyColor, MapMarks.COLORS.PAPER, "头得是白的");
    const body = pathBounds(sp.body);
    const ratio = (body.maxX - body.minX) / (body.maxY - body.minY);
    assert.ok(ratio >= 1.5, "岩獾得是低矮长身（宽高比 " + ratio.toFixed(2) + "）");
    assert.ok((sp.acc.match(/M/g) || []).length >= 2, "两道过眼黑纵纹得各自成段");
    assert.equal(sp.accColor, MapMarks.COLORS.INK, "纵纹是墨色");
    const legs = pathBounds(sp.acc2);
    assert.ok(legs.maxY - body.maxY >= 1, "短腿要伸出身子下沿（腿 maxY=" + legs.maxY + "，身 maxY=" + body.maxY + "）");
    assert.ok(legs.maxY - legs.minY <= 4, "腿是短的，不是长腿动物");
});

test("苍鹰：平顶方头 + 压眉脊 + 下钩喙（头不许再是扁椭圆）", () => {
    const sp = MapMarks.SPECIES.eagle;
    assert.ok(hasFlatTop(sp.body, 4), "头顶得压平一条直边——方头才压得住人");
    const body = pathBounds(sp.body);
    const beak = pathBounds(sp.acc);
    assert.ok(beak.maxX - body.maxX >= 3.5, "钩喙要探出脑袋一大截（" + (beak.maxX - body.maxX).toFixed(1) + "）");
    assert.ok(beak.maxY - beak.minY >= 6, "喙要往下钩（喙高 " + (beak.maxY - beak.minY).toFixed(1) + "）");
    assert.ok(beak.maxY > body.minY + (body.maxY - body.minY) * 0.5, "喙尖要钩到下半张脸以下");
    assert.equal(sp.acc2Color, MapMarks.COLORS.INK, "压眉脊得是墨色");
    const brow = pathBounds(sp.acc2);
    assert.ok(brow.maxY <= body.minY + 4.5, "眉脊压在头顶，不许掉到胸口");
    assert.equal(sp.dotColor, MapMarks.COLORS.INK, "锐目要有墨瞳");
});

test("翠羽：羽冠 + 长尾两个轮廓特征要压过颜色", () => {
    const sp = MapMarks.SPECIES.parrot;
    const all = unionBounds(sp);
    assert.ok(all.minY <= 3.5, "羽冠要顶到盘顶（minY=" + all.minY + "）");
    assert.ok(all.maxY >= 20.5, "长尾要拖到盘底（maxY=" + all.maxY + "）");
    assert.ok(all.h >= 17, "整只是竖长的（高 " + all.h.toFixed(1) + "）");
    const crest = pathBounds(sp.acc2);
    assert.ok(crest.minY <= 3.5 && crest.maxY >= 20.5, "冠与尾都得是实色块——细线在 28px 下看不见");
    assert.equal(sp.dabColor, MapMarks.COLORS.CINNABAR, "翅斑是朱砂");
});

test("18 个物种的 SVG 都是纯内联：没有 href / url() / <image>", () => {
    KEYS.forEach((key) => {
        const svg = MapMarks.speciesSvg(key, 46);
        assert.equal(/href=|url\(|<image|<foreignObject/.test(svg), false, key + " 的 SVG 引了外部东西");
    });
});

test("零素材 + 确定性：源码里不许有随机数、图片或外部请求", () => {
    const src = fs.readFileSync(path.join(ROOT, "js/sprites/mapmarks.js"), "utf8");
    assert.equal(/Math\.random/.test(src), false, "地图每帧重绘必须确定性，不许用 Math.random");
    assert.equal(/["'`][^"'`]*\.(png|jpe?g|gif|webp|svg)["'`]/i.test(src), false, "不许引外部图片素材");
    assert.equal(/<image|data:|xlink:href|new Image|fetch\(/.test(src), false, "不许引二进制素材或外部资源");
});

/* ---------- 三期：姿态变体 + 幼体档 ----------
   同一物种在地图上会连着出现好几只（群居的界每片摆 2~4 只），全用同一张脸就成了复制粘贴。
   这一节钉住五件事：① 每物种 3 个变体且互不相同；② v=0 与二期那张脸逐字符相同（回归护栏）；
   ③ 越界 / 非整数的 v 一律回落到 v=0；④ 幼体档可取、确实更小更淡；⑤ 全程确定性。 */
const VS = [0, 1, 2];
const JUV = MapMarks.JUV;

test("18 个物种都有 3 个姿态变体，且三个互不相同", () => {
    KEYS.forEach((key) => {
        const sp = MapMarks.SPECIES[key];
        assert.ok(Array.isArray(sp.variants), key + " 应有 variants 数组");
        assert.equal(sp.variants.length, 3, key + " 应有 3 个变体");
        const svgs = VS.map((v) => MapMarks.speciesSvgAt(key, 46, v));
        assert.equal(new Set(svgs).size, 3, key + " 的三个变体画出来必须互不相同");
        assert.equal(new Set(sp.variants.map((L) => L.body + "|" + L.line)).size, 3, key + " 的三个变体图层数据必须互不相同");
        assert.equal(new Set(svgs.concat([MapMarks.speciesSvgAt(key, 46, JUV)])).size, 4, key + " 的幼体应与三个变体都不同");
    });
});

test("变体是同一套分层结构，差异只落在姿态上——颜色一个字节都不许换", () => {
    KEYS.forEach((key) => {
        const sp = MapMarks.SPECIES[key];
        sp.variants.concat([sp.juvenile]).forEach((L, i) => {
            ["body", "line"].forEach((k) => assert.ok(L[k], key + " 变体" + i + " 缺 " + k));
            COLOR_KEYS.forEach((ck) => {
                if (L[ck] === undefined) return;
                assert.equal(L[ck], sp[ck], key + " 变体" + i + " 的 " + ck + " 不许换色（变体不是换皮）");
            });
            LAYERS.forEach((k) => {
                if (L[k] === undefined) return;
                assert.ok(/^[MLCQZ]/.test(L[k]), key + " 变体" + i + "/" + k + " 应是烘焙好的绝对坐标路径");
            });
        });
    });
});

test("v=0 与二期那张脸逐字符相同（speciesSvg / drawSpecies 的回归护栏）", () => {
    KEYS.forEach((key) => {
        [28, 46, 96].forEach((px) => {
            assert.equal(MapMarks.speciesSvgAt(key, px, 0), MapMarks.speciesSvg(key, px),
                key + " 的 v=0 应与 speciesSvg 逐字符相同");
        });
        const sp = MapMarks.SPECIES[key];
        LAYERS.forEach((k) => assert.equal(sp.variants[0][k], sp[k], key + " 的 variants[0]." + k + " 应与二期图层一字不差"));
    });
});

test("越界 / 非整数的 v 一律回落到 v=0", () => {
    KEYS.forEach((key) => {
        const v0 = MapMarks.speciesSvgAt(key, 46, 0);
        [3, 4, 99, -2, 1.5, NaN, undefined, null, "1", true, {}].forEach((v) => {
            assert.equal(MapMarks.speciesSvgAt(key, 46, v), v0, key + " 的 v=" + String(v) + " 应回落到 v=0");
        });
    });
});

test("幼体档可取：整体更小、淡彩更淡、且仍认得出是同一物种", () => {
    KEYS.forEach((key) => {
        const sp = MapMarks.SPECIES[key];
        assert.ok(sp.juvenile, key + " 应有 juvenile 标记");
        const juv = MapMarks.speciesSvgAt(key, 46, JUV);
        assert.ok(juv.length > 0 && juv !== MapMarks.speciesSvgAt(key, 46, 0), key + " 的幼体应取得到且不同于成体");
        const a = unionBounds(sp), b = unionBounds(sp.juvenile);
        assert.ok(b.w * b.h < a.w * a.h, key + " 的幼体应整体更小（" + (b.w * b.h).toFixed(1) + " vs " + (a.w * a.h).toFixed(1) + "）");
        assert.ok(sp.juvenile.tone > 0 && sp.juvenile.tone < 1, key + " 的幼体淡彩应压得更淡");
        assert.ok(juv.includes("fill-opacity="), key + " 的幼体应带淡彩档位");
        /* 幼体不许比成体更靠边：缩小是往里收的 */
        assert.ok(b.minX >= a.minX - 0.01 && b.maxX <= a.maxX + 0.01, key + " 的幼体不该横向溢出成体");
    });
});

test("确定性：同一个 v 两次画出来一模一样", () => {
    KEYS.forEach((key) => {
        VS.concat([JUV]).forEach((v) => {
            assert.equal(MapMarks.speciesSvgAt(key, 46, v), MapMarks.speciesSvgAt(key, 46, v),
                key + " 的 v=" + v + " 两次输出应一致");
        });
    });
});

test("变体与幼体的 SVG 同样合法：viewBox 正确、不含 emoji、不引外部资源", () => {
    KEYS.forEach((key) => {
        VS.concat([JUV]).forEach((v) => {
            const svg = MapMarks.speciesSvgAt(key, 46, v);
            assert.ok(svg.startsWith("<svg ") && svg.endsWith("</svg>"), key + " v=" + v + " 应是一整段 SVG");
            assert.ok(svg.includes('class="beast-face"'), key + " v=" + v + " 应保留 beast-face 类名");
            const vb = /viewBox="([^"]+)"/.exec(svg);
            assert.ok(vb, key + " v=" + v + " 应带 viewBox");
            assert.deepEqual(vb[1].trim().split(/[\s,]+/).map(Number), [0, 0, 24, 24]);
            assert.ok(svg.includes('width="46"') && svg.includes('height="46"'), key + " v=" + v + " 的宽高应跟 px 走");
            assert.equal(EMOJI.test(svg), false, key + " v=" + v + " 的 SVG 里不许混进 emoji");
            assert.equal(/href=|url\(|<image|data:|<foreignObject/.test(svg), false, key + " v=" + v + " 引了外部东西");
        });
    });
});

test("变体与幼体不许把认种特征挤出 viewBox（角、耳、羽冠、尾都收在纸盘里）", () => {
    KEYS.forEach((key) => {
        const sp = MapMarks.SPECIES[key];
        sp.variants.concat([sp.juvenile]).forEach((L, i) => {
            LAYERS.forEach((k) => {
                if (!L[k]) return;
                const b = pathBounds(L[k]);
                assert.ok(b.minX >= 0.5 && b.minY >= 0.5 && b.maxX <= 23.5 && b.maxY <= 23.5,
                    key + " 变体" + i + "/" + k + " 挤出了 viewBox（"
                    + [b.minX, b.minY, b.maxX, b.maxY].map((n) => n.toFixed(2)).join(",") + "）");
            });
        });
    });
});

test("未知物种键安全回退：speciesSvgAt 回空串、drawSpeciesAt 回 false", () => {
    assert.equal(MapMarks.speciesSvgAt("__nope__", 46, 0), "");
    assert.equal(MapMarks.speciesSvgAt("", 46, 1), "");
    assert.equal(MapMarks.speciesSvgAt(undefined, 46, JUV), "");
    assert.match(MapMarks.speciesSvgAt("deer", 0, 1), /width="28"/);

    const saved = globalThis.Path2D;
    globalThis.Path2D = FakePath2D;
    try {
        assert.equal(MapMarks.drawSpeciesAt(fakeCtx(), "__nope__", 10, 10, 20, 0), false);
        assert.equal(MapMarks.drawSpeciesAt(null, "deer", 10, 10, 20, 0), false);
    } finally {
        globalThis.Path2D = saved;
    }
    assert.equal(MapMarks.drawSpeciesAt(fakeCtx(), "deer", 10, 10, 20, 0), false, "缺 Path2D 时一律回 false");
});

test("Canvas 通道：变体与幼体画的确实是各自那一套图层，且不改动调用方的 globalAlpha", () => {
    const saved = globalThis.Path2D;
    globalThis.Path2D = FakePath2D;
    try {
        KEYS.forEach((key) => {
            const sp = MapMarks.SPECIES[key];
            VS.concat([JUV]).forEach((v) => {
                const ctx = fakeCtx();
                ctx.globalAlpha = 0.5;
                assert.equal(MapMarks.drawSpeciesAt(ctx, key, 20, 20, 24, v), true, key + " v=" + v + " 应画得出来");
                const drawn = ctx.calls.filter((c) => c[0] === "fill" || c[0] === "stroke")
                    .map((c) => (c[1] && c[1].d) || "").filter(Boolean);
                const L = v === JUV ? sp.juvenile : sp.variants[v];
                ["body", "line"].forEach((k) => assert.ok(drawn.includes(L[k]), key + " v=" + v + " 的 " + k + " 层没画出来"));
                assert.equal(ctx.globalAlpha, 0.5, key + " v=" + v + " 画完应把 globalAlpha 还回去");
            });
        });
    } finally {
        globalThis.Path2D = saved;
    }
});

test("drawSpeciesAt 的 r 是半径：盘径 2r，与 drawSpecies 的 size（盘径）不是一回事", () => {
    const saved = globalThis.Path2D;
    globalThis.Path2D = FakePath2D;
    try {
        const a = fakeCtx();
        assert.equal(MapMarks.drawSpeciesAt(a, "deer", 100, 100, 24, 0), true);
        assert.deepEqual(a.calls.filter((c) => c[0] === "scale").pop(), ["scale", 2, 2], "r=24 → 盘径 48 → 2 倍");
        const b = fakeCtx();
        assert.equal(MapMarks.drawSpecies(b, 100, 100, 48, "deer"), true);
        assert.deepEqual(b.calls.filter((c) => c[0] === "scale").pop(), ["scale", 2, 2], "size=48 时同样是 2 倍");
    } finally {
        globalThis.Path2D = saved;
    }
});

test("开关关掉时 speciesSvgAt / drawSpeciesAt 照旧回空串 / false", () => {
    const saved = globalThis.uiOpts;
    globalThis.uiOpts = { mapMarks: false };
    try {
        assert.equal(MapMarks.speciesSvgAt("deer", 46, 0), "");
        assert.equal(MapMarks.speciesSvgAt("deer", 46, JUV), "");
        assert.equal(MapMarks.drawSpeciesAt(fakeCtx(), "deer", 10, 10, 20, 1), false);
    } finally {
        if (saved === undefined) delete globalThis.uiOpts; else globalThis.uiOpts = saved;
    }
    assert.equal(MapMarks.enabled(), true);
});
