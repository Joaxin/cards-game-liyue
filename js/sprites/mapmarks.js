/* =========================================================
 * mapmarks.js —— 地图上的「非敌人」符号：村民、宝箱、道具、机关、界兽
 *
 * 为什么单独一个模块：敌人已经有 bossart.js 那套剪纸造型，地图上剩下的
 * NPC / 宝箱 / 道具 / 机关过去全是 emoji——同一张图里两套画风。
 * 这里把它们统一到同一套笔法：墨线 #1b1815 + 平涂中国色 + 留白，
 * 与卡面（cardart.js）、敌人（bossart.js）、底板（svg-templates.js）同源。
 *
 * 零素材：全部 Canvas 路径 / 内联 SVG，不引任何外部文件。
 * 降级：模块缺席、开关关掉、或画不出来时返回 false，调用方回落到原来的 emoji 链。
 * ========================================================= */
(function (root) {
    "use strict";

    /* 中国色板：与 styles.css 顶部变量、bossart/cardart 同一套 */
    const INK = "#1b1815", PAPER = "#f5efe1", CINNABAR = "#c1272d", AZURITE = "#2e6b8a",
        MALACHITE = "#3f7d5c", GAMBOGE = "#c9a227", BRONZE = "#b08a3e", OCHRE = "#8a5a3c",
        SLATE = "#6f7f8a", NIGHT = "#14110f";

    function enabled() {
        const o = root.uiOpts;
        /* 👑 手绘总开关：关掉后地图符号（宝箱/村民/道具/界兽/生肖章/景象）全部退回 emoji */
        if (o && o.bossArt === false) return false;
        return !(o && o.mapMarks === false);
    }

    /* ---------- 画笔：墨线圆头、三档线宽（与 bossart 同一规范） ---------- */
    function pen(ctx, s, w) {
        ctx.strokeStyle = INK;
        ctx.lineWidth = Math.max(0.8, s * (w || 0.055));
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
    }
    function poly(ctx, pts) {
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.closePath();
    }
    function box(ctx, x, y, w, h, r) {
        const rr = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + rr, y);
        ctx.lineTo(x + w - rr, y); ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
        ctx.lineTo(x + w, y + h - rr); ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
        ctx.lineTo(x + rr, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
        ctx.lineTo(x, y + rr); ctx.quadraticCurveTo(x, y, x + rr, y);
        ctx.closePath();
    }
    function dot(ctx, x, y, r, fill) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 6.283);
        ctx.fillStyle = fill;
        ctx.fill();
    }

    /* ---------- 十二生肖村民：一界一位，各有各的脸 ----------
       地图上每位村民只占一格（s ≈ 28px），这个尺寸下读得出的是「头上那对耳/角」和「手里那件家伙」：
       头负责「这是哪一界」（兔是两只长耳、牛是一对弯角、鸡是三瓣冠……），袍色与道具负责「他是干哪一行的」。
       袍上那枚生肖剪影撤了——它只有十来个像素，缩到这份上只是一团墨；生肖改由头顶承担。
       罗盘匠不是这一界的村民，仍按老样子在胸口压一枚罗盘。 */
    const VIL = { headY: -0.13, headR: 0.175, shY: 0.05, hemY: 0.47, shW: 0.19, hemW: 0.30, beltY: 0.25 };

    function villagerRobe(ctx, cx, cy, s, robe, belt) {
        const V = VIL;
        poly(ctx, [[cx - V.shW * s, cy + V.shY * s], [cx + V.shW * s, cy + V.shY * s],
            [cx + V.hemW * s, cy + V.hemY * s], [cx - V.hemW * s, cy + V.hemY * s]]);
        ctx.fillStyle = robe; ctx.fill(); pen(ctx, s); ctx.stroke();
        /* 交领 */
        ctx.beginPath();
        ctx.moveTo(cx - V.shW * 0.7 * s, cy + V.shY * s);
        ctx.lineTo(cx, cy + (V.shY + 0.12) * s);
        ctx.lineTo(cx + V.shW * 0.7 * s, cy + V.shY * s);
        pen(ctx, s, 0.04); ctx.stroke();
        /* 腰带：两头收在这一高度的袍宽里 */
        const bw = (V.shW + (V.hemW - V.shW) * (V.beltY - V.shY) / (V.hemY - V.shY)) * 0.97 * s;
        ctx.beginPath();
        ctx.moveTo(cx - bw, cy + V.beltY * s); ctx.lineTo(cx + bw, cy + V.beltY * s);
        ctx.strokeStyle = belt; ctx.lineWidth = s * 0.06; ctx.stroke();
    }

    function villagerHead(ctx, cx, cy, s) {
        const V = VIL;
        dot(ctx, cx, cy + V.headY * s, V.headR * s, PAPER); pen(ctx, s); ctx.stroke();
        dot(ctx, cx - s * 0.065, cy + (V.headY - 0.02) * s, s * 0.024, INK);
        dot(ctx, cx + s * 0.065, cy + (V.headY - 0.02) * s, s * 0.024, INK);
    }

    /* ears 画在袍与头之前（让头盖住耳根），face 画在头之后（脸上的零件），prop 最后画（手里的家伙） */
    const VILLAGER = {
        /* 鼠掌柜：两只圆耳 + 算盘 */
        rat: {
            robe: OCHRE, belt: CINNABAR,
            ears(ctx, cx, cy, s) {
                [-1, 1].forEach((d) => {
                    dot(ctx, cx + d * s * 0.135, cy - s * 0.30, s * 0.075, PAPER);
                    pen(ctx, s, 0.045); ctx.stroke();
                });
            },
            prop(ctx, cx, cy, s) {
                box(ctx, cx + s * 0.20, cy + s * 0.15, s * 0.24, s * 0.16, s * 0.03);
                ctx.fillStyle = PAPER; ctx.fill(); pen(ctx, s, 0.04); ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(cx + s * 0.20, cy + s * 0.23); ctx.lineTo(cx + s * 0.44, cy + s * 0.23);
                ctx.moveTo(cx + s * 0.28, cy + s * 0.15); ctx.lineTo(cx + s * 0.28, cy + s * 0.31);
                ctx.moveTo(cx + s * 0.36, cy + s * 0.15); ctx.lineTo(cx + s * 0.36, cy + s * 0.31);
                pen(ctx, s, 0.03); ctx.stroke();
            }
        },
        /* 牛樵夫：一对弯角 + 斧 */
        ox: {
            robe: SLATE, belt: GAMBOGE,
            ears(ctx, cx, cy, s) {
                [-1, 1].forEach((d) => {
                    ctx.beginPath();
                    ctx.moveTo(cx + d * s * 0.12, cy - s * 0.27);
                    ctx.quadraticCurveTo(cx + d * s * 0.27, cy - s * 0.29, cx + d * s * 0.28, cy - s * 0.45);
                    ctx.quadraticCurveTo(cx + d * s * 0.17, cy - s * 0.36, cx + d * s * 0.09, cy - s * 0.17);
                    ctx.closePath();
                    ctx.fillStyle = PAPER; ctx.fill(); pen(ctx, s, 0.045); ctx.stroke();
                });
            },
            prop(ctx, cx, cy, s) {
                ctx.beginPath();
                ctx.moveTo(cx + s * 0.29, cy + s * 0.43); ctx.lineTo(cx + s * 0.35, cy);
                pen(ctx, s, 0.05); ctx.stroke();
                poly(ctx, [[cx + s * 0.345, cy - s * 0.03], [cx + s * 0.46, cy - s * 0.10],
                    [cx + s * 0.47, cy + s * 0.07], [cx + s * 0.35, cy + s * 0.05]]);
                ctx.fillStyle = PAPER; ctx.fill(); pen(ctx, s, 0.04); ctx.stroke();
            }
        },
        /* 虎猎户：两只圆耳 + 背上的弓 */
        tiger: {
            robe: GAMBOGE, belt: INK,
            ears(ctx, cx, cy, s) {
                [-1, 1].forEach((d) => {
                    dot(ctx, cx + d * s * 0.15, cy - s * 0.29, s * 0.085, PAPER);
                    pen(ctx, s, 0.045); ctx.stroke();
                });
            },
            prop(ctx, cx, cy, s) {
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.33, cy - s * 0.05);
                ctx.quadraticCurveTo(cx - s * 0.48, cy + s * 0.19, cx - s * 0.33, cy + s * 0.43);
                pen(ctx, s, 0.05); ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.33, cy - s * 0.05); ctx.lineTo(cx - s * 0.33, cy + s * 0.43);
                pen(ctx, s, 0.025); ctx.stroke();
            }
        },
        /* 兔药娘：两只长耳 + 药筐 */
        rabbit: {
            robe: MALACHITE, belt: CINNABAR,
            ears(ctx, cx, cy, s) {
                [-1, 1].forEach((d) => {
                    ctx.beginPath();
                    ctx.moveTo(cx + d * s * 0.115, cy - s * 0.24);
                    ctx.quadraticCurveTo(cx + d * s * 0.225, cy - s * 0.41, cx + d * s * 0.135, cy - s * 0.55);
                    ctx.quadraticCurveTo(cx + d * s * 0.03, cy - s * 0.41, cx + d * s * 0.035, cy - s * 0.25);
                    ctx.closePath();
                    ctx.fillStyle = PAPER; ctx.fill(); pen(ctx, s, 0.045); ctx.stroke();
                });
            },
            prop(ctx, cx, cy, s) {
                /* 筐里两片药叶先画，筐身压住叶柄 */
                [[-0.045, -0.35], [0.05, 0.35]].forEach(([dx, rot]) => {
                    ctx.save();
                    ctx.translate(cx + s * (0.33 + dx), cy + s * 0.17);
                    ctx.rotate(rot);
                    ctx.beginPath();
                    ctx.moveTo(0, s * 0.06);
                    ctx.quadraticCurveTo(s * 0.06, 0, 0, -s * 0.12);
                    ctx.quadraticCurveTo(-s * 0.06, 0, 0, s * 0.06);
                    ctx.fillStyle = MALACHITE; ctx.fill(); pen(ctx, s, 0.035); ctx.stroke();
                    ctx.restore();
                });
                poly(ctx, [[cx + s * 0.22, cy + s * 0.20], [cx + s * 0.44, cy + s * 0.20],
                    [cx + s * 0.40, cy + s * 0.43], [cx + s * 0.26, cy + s * 0.43]]);
                ctx.fillStyle = OCHRE; ctx.fill(); pen(ctx, s, 0.04); ctx.stroke();
            }
        },
        /* 辰里正：一对鹿角 + 卷轴 */
        dragon: {
            robe: AZURITE, belt: GAMBOGE,
            ears(ctx, cx, cy, s) {
                [-1, 1].forEach((d) => {
                    ctx.beginPath();
                    ctx.moveTo(cx + d * s * 0.10, cy - s * 0.25);
                    ctx.lineTo(cx + d * s * 0.17, cy - s * 0.43);
                    ctx.lineTo(cx + d * s * 0.27, cy - s * 0.52);
                    ctx.moveTo(cx + d * s * 0.17, cy - s * 0.43);
                    ctx.lineTo(cx + d * s * 0.11, cy - s * 0.54);
                    pen(ctx, s, 0.05); ctx.stroke();
                });
            },
            prop(ctx, cx, cy, s) {
                box(ctx, cx + s * 0.20, cy + s * 0.16, s * 0.24, s * 0.15, s * 0.03);
                ctx.fillStyle = PAPER; ctx.fill(); pen(ctx, s, 0.04); ctx.stroke();
                dot(ctx, cx + s * 0.20, cy + s * 0.235, s * 0.035, INK);
                dot(ctx, cx + s * 0.44, cy + s * 0.235, s * 0.035, INK);
            }
        },
        /* 蛇绣娘：肩上盘着一条蛇 + 绣绷 */
        snake: {
            robe: CINNABAR, belt: GAMBOGE,
            ears(ctx, cx, cy, s) {
                /* 蛇身：墨线打底 + 石绿芯，蛇头朝上立在肩头 */
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.22, cy + s * 0.09);
                ctx.bezierCurveTo(cx - s * 0.44, cy - s * 0.02, cx - s * 0.18, cy - s * 0.14, cx - s * 0.31, cy - s * 0.30);
                ctx.strokeStyle = INK; ctx.lineWidth = s * 0.085;
                ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke();
                ctx.strokeStyle = MALACHITE; ctx.lineWidth = s * 0.04; ctx.stroke();
                dot(ctx, cx - s * 0.31, cy - s * 0.31, s * 0.045, MALACHITE); pen(ctx, s, 0.03); ctx.stroke();
            },
            prop(ctx, cx, cy, s) {
                dot(ctx, cx + s * 0.34, cy + s * 0.24, s * 0.12, PAPER); pen(ctx, s, 0.04); ctx.stroke();
                dot(ctx, cx + s * 0.34, cy + s * 0.24, s * 0.045, CINNABAR);
                ctx.beginPath();
                ctx.moveTo(cx + s * 0.25, cy + s * 0.11); ctx.lineTo(cx + s * 0.44, cy + s * 0.36);
                pen(ctx, s, 0.025); ctx.stroke();
            }
        },
        /* 马总管：两只尖耳 + 马鞭 */
        horse: {
            robe: BRONZE, belt: CINNABAR,
            ears(ctx, cx, cy, s) {
                [-1, 1].forEach((d) => {
                    poly(ctx, [[cx + d * s * 0.05, cy - s * 0.28], [cx + d * s * 0.115, cy - s * 0.47],
                        [cx + d * s * 0.165, cy - s * 0.26]]);
                    ctx.fillStyle = PAPER; ctx.fill(); pen(ctx, s, 0.045); ctx.stroke();
                });
            },
            prop(ctx, cx, cy, s) {
                ctx.beginPath();
                ctx.moveTo(cx + s * 0.25, cy + s * 0.43); ctx.lineTo(cx + s * 0.41, cy + s * 0.05);
                pen(ctx, s, 0.05); ctx.stroke();
                dot(ctx, cx + s * 0.42, cy + s * 0.03, s * 0.05, CINNABAR);
            }
        },
        /* 羊婆婆：两只卷角 + 拐杖 */
        sheep: {
            robe: PAPER, belt: OCHRE,
            ears(ctx, cx, cy, s) {
                [-1, 1].forEach((d) => {
                    dot(ctx, cx + d * s * 0.19, cy - s * 0.255, s * 0.088, PAPER);
                    pen(ctx, s, 0.045); ctx.stroke();
                    dot(ctx, cx + d * s * 0.19, cy - s * 0.255, s * 0.036, OCHRE);
                });
            },
            prop(ctx, cx, cy, s) {
                ctx.beginPath();
                ctx.moveTo(cx + s * 0.34, cy + s * 0.44); ctx.lineTo(cx + s * 0.34, cy + s * 0.03);
                ctx.quadraticCurveTo(cx + s * 0.34, cy - s * 0.07, cx + s * 0.43, cy - s * 0.04);
                pen(ctx, s, 0.055); ctx.stroke();
            }
        },
        /* 猴货郎：两只招风耳 + 货担 */
        monkey: {
            robe: OCHRE, belt: AZURITE,
            ears(ctx, cx, cy, s) {
                [-1, 1].forEach((d) => {
                    dot(ctx, cx + d * s * 0.195, cy - s * 0.14, s * 0.072, PAPER);
                    pen(ctx, s, 0.045); ctx.stroke();
                    dot(ctx, cx + d * s * 0.195, cy - s * 0.14, s * 0.03, OCHRE);
                });
            },
            prop(ctx, cx, cy, s) {
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.45, cy + s * 0.10); ctx.lineTo(cx + s * 0.45, cy + s * 0.10);
                pen(ctx, s, 0.045); ctx.stroke();
                [-1, 1].forEach((d) => {
                    box(ctx, cx + d * s * 0.38 - s * 0.075, cy + s * 0.13, s * 0.15, s * 0.15, s * 0.02);
                    ctx.fillStyle = OCHRE; ctx.fill(); pen(ctx, s, 0.04); ctx.stroke();
                });
            }
        },
        /* 酉司晨：头顶三瓣冠 + 铜锣 */
        chicken: {
            robe: GAMBOGE, belt: CINNABAR,
            ears(ctx, cx, cy, s) {
                [[-0.08, -0.325], [0, -0.355], [0.08, -0.325]].forEach(([dx, dy]) => {
                    dot(ctx, cx + dx * s, cy + dy * s, s * 0.052, CINNABAR);
                });
            },
            prop(ctx, cx, cy, s) {
                dot(ctx, cx + s * 0.34, cy + s * 0.26, s * 0.12, BRONZE); pen(ctx, s, 0.045); ctx.stroke();
                dot(ctx, cx + s * 0.34, cy + s * 0.26, s * 0.04, INK);
            }
        },
        /* 戌门房：两只垂耳 + 灯笼 */
        dog: {
            robe: SLATE, belt: CINNABAR,
            ears(ctx, cx, cy, s) {
                [-1, 1].forEach((d) => {
                    poly(ctx, [[cx + d * s * 0.13, cy - s * 0.28], [cx + d * s * 0.285, cy - s * 0.21],
                        [cx + d * s * 0.275, cy + s * 0.01], [cx + d * s * 0.15, cy - s * 0.10]]);
                    ctx.fillStyle = OCHRE; ctx.fill(); pen(ctx, s, 0.045); ctx.stroke();
                });
            },
            prop(ctx, cx, cy, s) { MARK.lantern(ctx, cx + s * 0.32, cy + s * 0.22, s * 0.38); }
        },
        /* 亥厨子：两只三角耳 + 圆鼻 + 勺 */
        pig: {
            robe: PAPER, belt: CINNABAR,
            ears(ctx, cx, cy, s) {
                [-1, 1].forEach((d) => {
                    poly(ctx, [[cx + d * s * 0.07, cy - s * 0.29], [cx + d * s * 0.235, cy - s * 0.42],
                        [cx + d * s * 0.215, cy - s * 0.17]]);
                    ctx.fillStyle = PAPER; ctx.fill(); pen(ctx, s, 0.045); ctx.stroke();
                });
            },
            face(ctx, cx, cy, s) {
                dot(ctx, cx, cy - s * 0.055, s * 0.058, PAPER); pen(ctx, s, 0.035); ctx.stroke();
                dot(ctx, cx - s * 0.022, cy - s * 0.055, s * 0.014, INK);
                dot(ctx, cx + s * 0.022, cy - s * 0.055, s * 0.014, INK);
            },
            prop(ctx, cx, cy, s) {
                ctx.beginPath();
                ctx.moveTo(cx + s * 0.26, cy + s * 0.43); ctx.lineTo(cx + s * 0.38, cy + s * 0.13);
                pen(ctx, s, 0.05); ctx.stroke();
                dot(ctx, cx + s * 0.40, cy + s * 0.09, s * 0.07, PAPER); pen(ctx, s, 0.04); ctx.stroke();
            }
        }
    };

    /* ---------- 符号：每个都画在以 (cx,cy) 为心、s 为高的格子里 ---------- */
    const MARK = {
        /* 村民：按本界生肖取一张脸（十二位各有各的头、袍色与道具）；
           罗盘匠与认不出的界走老样子——交领长袍 + 发髻，罗盘匠胸口压一枚罗盘 */
        npc(ctx, cx, cy, s, e, zid) {
            const compass = !!(e && e.giver === "compass");
            const zd = compass ? null : zodiacData(zid);
            const v = compass ? null : (VILLAGER[zid] || (zd && VILLAGER[zd.icon]) || null);
            if (v) {
                v.ears(ctx, cx, cy, s);
                villagerRobe(ctx, cx, cy, s, v.robe, v.belt);
                villagerHead(ctx, cx, cy, s);
                if (v.face) v.face(ctx, cx, cy, s);
                v.prop(ctx, cx, cy, s);
                return;
            }
            villagerRobe(ctx, cx, cy, s, GAMBOGE, CINNABAR);
            villagerHead(ctx, cx, cy, s);
            dot(ctx, cx, cy - s * 0.33, s * 0.07, INK);
            if (compass) {
                dot(ctx, cx, cy + s * 0.36, s * 0.085, PAPER); pen(ctx, s, 0.04); ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(cx, cy + s * 0.29); ctx.lineTo(cx, cy + s * 0.43);
                ctx.strokeStyle = AZURITE; ctx.lineWidth = s * 0.045; ctx.stroke();
            }
        },
        /* 篝火：石座 + 双层火舌 */
        shrine(ctx, cx, cy, s) {
            poly(ctx, [[cx - s * 0.4, cy + s * 0.42], [cx + s * 0.4, cy + s * 0.42],
                [cx + s * 0.26, cy + s * 0.18], [cx - s * 0.26, cy + s * 0.18]]);
            ctx.fillStyle = OCHRE; ctx.fill(); pen(ctx, s); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx, cy - s * 0.46);
            ctx.bezierCurveTo(cx + s * 0.3, cy - s * 0.16, cx + s * 0.24, cy + s * 0.16, cx, cy + s * 0.2);
            ctx.bezierCurveTo(cx - s * 0.24, cy + s * 0.16, cx - s * 0.3, cy - s * 0.16, cx, cy - s * 0.46);
            ctx.fillStyle = CINNABAR; ctx.fill(); pen(ctx, s); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx, cy - s * 0.18);
            ctx.bezierCurveTo(cx + s * 0.13, cy - s * 0.02, cx + s * 0.1, cy + s * 0.12, cx, cy + s * 0.15);
            ctx.bezierCurveTo(cx - s * 0.1, cy + s * 0.12, cx - s * 0.13, cy - s * 0.02, cx, cy - s * 0.18);
            ctx.fillStyle = GAMBOGE; ctx.fill();
        },
        /* 宝箱：古铜金箱体 + 朱砂箍 + 铜扣 */
        chest(ctx, cx, cy, s) {
            box(ctx, cx - s * 0.38, cy - s * 0.1, s * 0.76, s * 0.5, s * 0.06);
            ctx.fillStyle = BRONZE; ctx.fill(); pen(ctx, s); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.38, cy - s * 0.1);
            ctx.quadraticCurveTo(cx, cy - s * 0.44, cx + s * 0.38, cy - s * 0.1);
            ctx.closePath();
            ctx.fillStyle = OCHRE; ctx.fill(); pen(ctx, s); ctx.stroke();
            ctx.fillStyle = CINNABAR;
            ctx.fillRect(cx - s * 0.05, cy - s * 0.16, s * 0.1, s * 0.56);
            dot(ctx, cx, cy + s * 0.08, s * 0.075, PAPER); pen(ctx, s, 0.04); ctx.stroke();
        },
        /* 扎堆箱笼：两只错落的箱子 */
        cache(ctx, cx, cy, s) {
            MARK.chest(ctx, cx - s * 0.16, cy + s * 0.08, s * 0.78);
            MARK.chest(ctx, cx + s * 0.2, cy - s * 0.14, s * 0.62);
        },
        /* 妖洞石封：石拱 + 墨洞 + 朱砂封条 */
        door(ctx, cx, cy, s) {
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.4, cy + s * 0.44);
            ctx.lineTo(cx - s * 0.4, cy - s * 0.1);
            ctx.quadraticCurveTo(cx, cy - s * 0.6, cx + s * 0.4, cy - s * 0.1);
            ctx.lineTo(cx + s * 0.4, cy + s * 0.44);
            ctx.closePath();
            ctx.fillStyle = SLATE; ctx.fill(); pen(ctx, s); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.22, cy + s * 0.44);
            ctx.lineTo(cx - s * 0.22, cy - s * 0.04);
            ctx.quadraticCurveTo(cx, cy - s * 0.34, cx + s * 0.22, cy - s * 0.04);
            ctx.lineTo(cx + s * 0.22, cy + s * 0.44);
            ctx.closePath();
            ctx.fillStyle = NIGHT; ctx.fill();
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.3, cy + s * 0.12); ctx.lineTo(cx + s * 0.3, cy - s * 0.1);
            ctx.strokeStyle = CINNABAR; ctx.lineWidth = s * 0.08; ctx.stroke();
        },
        /* 药草：三叶石绿 */
        herb(ctx, cx, cy, s) {
            ctx.beginPath();
            ctx.moveTo(cx, cy + s * 0.42); ctx.lineTo(cx, cy - s * 0.02);
            pen(ctx, s, 0.05); ctx.stroke();
            [[-0.26, -0.06, -0.5], [0.26, -0.06, 0.5], [0, -0.34, 0]].forEach(([dx, dy, rot]) => {
                ctx.save();
                ctx.translate(cx + dx * s, cy + dy * s);
                ctx.rotate(rot);
                ctx.beginPath();
                ctx.moveTo(0, s * 0.2);
                ctx.quadraticCurveTo(s * 0.2, 0, 0, -s * 0.22);
                ctx.quadraticCurveTo(-s * 0.2, 0, 0, s * 0.2);
                ctx.fillStyle = MALACHITE; ctx.fill(); pen(ctx, s, 0.045); ctx.stroke();
                ctx.restore();
            });
        },
        /* 渡口：栈桥 + 双桩 + 水纹 */
        gate(ctx, cx, cy, s) {
            ctx.fillStyle = OCHRE;
            ctx.fillRect(cx - s * 0.42, cy - s * 0.06, s * 0.84, s * 0.14);
            pen(ctx, s, 0.045); ctx.strokeRect(cx - s * 0.42, cy - s * 0.06, s * 0.84, s * 0.14);
            [-0.3, 0.3].forEach((dx) => {
                ctx.fillStyle = OCHRE;
                ctx.fillRect(cx + dx * s - s * 0.05, cy - s * 0.3, s * 0.1, s * 0.62);
                pen(ctx, s, 0.045); ctx.strokeRect(cx + dx * s - s * 0.05, cy - s * 0.3, s * 0.1, s * 0.62);
            });
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.36, cy + s * 0.4);
            ctx.quadraticCurveTo(cx - s * 0.18, cy + s * 0.32, cx, cy + s * 0.4);
            ctx.quadraticCurveTo(cx + s * 0.18, cy + s * 0.48, cx + s * 0.36, cy + s * 0.4);
            ctx.strokeStyle = AZURITE; ctx.lineWidth = s * 0.06; ctx.stroke();
        },
        /* 果树：赭枝 + 石绿冠 + 朱砂果 */
        grove(ctx, cx, cy, s) {
            ctx.fillStyle = OCHRE;
            ctx.fillRect(cx - s * 0.07, cy + s * 0.1, s * 0.14, s * 0.34);
            pen(ctx, s, 0.045); ctx.strokeRect(cx - s * 0.07, cy + s * 0.1, s * 0.14, s * 0.34);
            dot(ctx, cx, cy - s * 0.12, s * 0.32, MALACHITE); pen(ctx, s); ctx.stroke();
            dot(ctx, cx - s * 0.14, cy - s * 0.18, s * 0.06, CINNABAR);
            dot(ctx, cx + s * 0.12, cy - s * 0.04, s * 0.06, CINNABAR);
            dot(ctx, cx + s * 0.02, cy - s * 0.3, s * 0.055, CINNABAR);
        },
        /* 砍砸格：巨石 / 湿柴 / 大树，脸就是那件工具的活儿 */
        carve(ctx, cx, cy, s, e) {
            const m = (e && e.material) || "";
            if (m === "rock") {
                poly(ctx, [[cx - s * 0.42, cy + s * 0.4], [cx - s * 0.34, cy - s * 0.12], [cx - s * 0.06, cy - s * 0.38],
                    [cx + s * 0.3, cy - s * 0.2], [cx + s * 0.42, cy + s * 0.4]]);
                ctx.fillStyle = SLATE; ctx.fill(); pen(ctx, s); ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.12, cy - s * 0.12); ctx.lineTo(cx + s * 0.04, cy + s * 0.06);
                ctx.lineTo(cx - s * 0.04, cy + s * 0.2);
                pen(ctx, s, 0.04); ctx.stroke();
            } else if (m === "raftwood") {
                [-0.14, 0.14].forEach((dy, i) => {
                    box(ctx, cx - s * 0.4 + i * s * 0.06, cy + dy * s - s * 0.1, s * 0.76, s * 0.2, s * 0.09);
                    ctx.fillStyle = OCHRE; ctx.fill(); pen(ctx, s, 0.045); ctx.stroke();
                });
            } else {
                MARK.grove(ctx, cx, cy, s);
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.2, cy + s * 0.22); ctx.lineTo(cx - s * 0.08, cy + s * 0.3);
                ctx.lineTo(cx - s * 0.2, cy + s * 0.36);
                pen(ctx, s, 0.04); ctx.stroke();
            }
        },
        /* 诱饵：箱笼 + 一抹妖气（不许画成"点一下就有东西"的宝箱脸） */
        trap(ctx, cx, cy, s) {
            box(ctx, cx - s * 0.36, cy - s * 0.06, s * 0.72, s * 0.46, s * 0.06);
            ctx.fillStyle = "#7a6a58"; ctx.fill(); pen(ctx, s); ctx.stroke();
            ctx.setLineDash([s * 0.09, s * 0.07]);
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.44, cy - s * 0.12);
            ctx.quadraticCurveTo(cx, cy - s * 0.5, cx + s * 0.44, cy - s * 0.12);
            ctx.strokeStyle = CINNABAR; ctx.lineWidth = s * 0.05; ctx.stroke();
            ctx.setLineDash([]);
            dot(ctx, cx - s * 0.1, cy + s * 0.12, s * 0.05, CINNABAR);
            dot(ctx, cx + s * 0.1, cy + s * 0.12, s * 0.05, CINNABAR);
        },
        /* 道具：按 e.item 分脸 */
        item(ctx, cx, cy, s, e) {
            const k = (e && e.item) || "";
            if (k === "shoe") {
                poly(ctx, [[cx - s * 0.4, cy + s * 0.3], [cx - s * 0.34, cy - s * 0.2], [cx - s * 0.08, cy - s * 0.2],
                    [cx + s * 0.06, cy + s * 0.06], [cx + s * 0.4, cy + s * 0.14], [cx + s * 0.4, cy + s * 0.3]]);
                ctx.fillStyle = GAMBOGE; ctx.fill(); pen(ctx, s); ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.3, cy - s * 0.08); ctx.lineTo(cx - s * 0.1, cy - s * 0.08);
                pen(ctx, s, 0.04); ctx.stroke();
            } else if (k === "snack") {
                dot(ctx, cx, cy, s * 0.34, GAMBOGE); pen(ctx, s); ctx.stroke();
                dot(ctx, cx - s * 0.1, cy - s * 0.06, s * 0.045, OCHRE);
                dot(ctx, cx + s * 0.1, cy + s * 0.08, s * 0.045, OCHRE);
                dot(ctx, cx + s * 0.04, cy - s * 0.14, s * 0.035, OCHRE);
            } else if (k === "letter") {
                box(ctx, cx - s * 0.36, cy - s * 0.26, s * 0.72, s * 0.52, s * 0.05);
                ctx.fillStyle = PAPER; ctx.fill(); pen(ctx, s); ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(cx - s * 0.34, cy - s * 0.24); ctx.lineTo(cx, cy + s * 0.04); ctx.lineTo(cx + s * 0.34, cy - s * 0.24);
                pen(ctx, s, 0.04); ctx.stroke();
                dot(ctx, cx, cy + s * 0.1, s * 0.08, CINNABAR);
            } else if (k === "ferry") {
                box(ctx, cx - s * 0.42, cy + s * 0.1, s * 0.84, s * 0.16, s * 0.05);
                ctx.fillStyle = OCHRE; ctx.fill(); pen(ctx, s, 0.045); ctx.stroke();
                poly(ctx, [[cx, cy - s * 0.42], [cx + s * 0.26, cy + s * 0.08], [cx - s * 0.2, cy + s * 0.08]]);
                ctx.fillStyle = PAPER; ctx.fill(); pen(ctx, s, 0.045); ctx.stroke();
            } else if (k === "chisel") {
                ctx.fillStyle = OCHRE;
                ctx.fillRect(cx - s * 0.05, cy - s * 0.1, s * 0.1, s * 0.5);
                pen(ctx, s, 0.045); ctx.strokeRect(cx - s * 0.05, cy - s * 0.1, s * 0.1, s * 0.5);
                box(ctx, cx - s * 0.3, cy - s * 0.36, s * 0.6, s * 0.26, s * 0.05);
                ctx.fillStyle = SLATE; ctx.fill(); pen(ctx, s); ctx.stroke();
            } else if (k === "saw") {
                poly(ctx, [[cx - s * 0.4, cy - s * 0.1], [cx + s * 0.36, cy - s * 0.22], [cx + s * 0.4, cy + s * 0.06],
                    [cx + s * 0.26, cy + s * 0.2], [cx + s * 0.14, cy + s * 0.06], [cx + s * 0.02, cy + s * 0.22],
                    [cx - s * 0.1, cy + s * 0.08], [cx - s * 0.22, cy + s * 0.24], [cx - s * 0.4, cy + s * 0.1]]);
                ctx.fillStyle = SLATE; ctx.fill(); pen(ctx, s, 0.045); ctx.stroke();
                box(ctx, cx - s * 0.46, cy - s * 0.16, s * 0.18, s * 0.32, s * 0.05);
                ctx.fillStyle = OCHRE; ctx.fill(); pen(ctx, s, 0.045); ctx.stroke();
            } else {
                MARK.lantern(ctx, cx, cy, s);
            }
        },
        /* 灯笼：照妖灯 / 本界风物的通用脸 */
        lantern(ctx, cx, cy, s) {
            ctx.beginPath();
            ctx.moveTo(cx, cy - s * 0.42);
            ctx.bezierCurveTo(cx + s * 0.42, cy - s * 0.2, cx + s * 0.42, cy + s * 0.2, cx, cy + s * 0.34);
            ctx.bezierCurveTo(cx - s * 0.42, cy + s * 0.2, cx - s * 0.42, cy - s * 0.2, cx, cy - s * 0.42);
            ctx.fillStyle = CINNABAR; ctx.fill(); pen(ctx, s); ctx.stroke();
            ctx.fillStyle = BRONZE;
            ctx.fillRect(cx - s * 0.16, cy - s * 0.48, s * 0.32, s * 0.09);
            ctx.fillRect(cx - s * 0.16, cy + s * 0.32, s * 0.32, s * 0.09);
            pen(ctx, s, 0.04);
            ctx.strokeRect(cx - s * 0.16, cy - s * 0.48, s * 0.32, s * 0.09);
            ctx.strokeRect(cx - s * 0.16, cy + s * 0.32, s * 0.32, s * 0.09);
            dot(ctx, cx, cy - s * 0.02, s * 0.13, GAMBOGE);
        }
    };

    /* ---------- 界兽物种脸：18 枚，分层手绘，与敌人/卡面同一套笔法 ----------
       界兽的脸是物种（图鉴里一只只点名），所以这里不是"一个通用剪影"，
       而是**一物种一形**：獐有角、鹜有扁喙、鲀带刺、蟹举钳、枭有耳羽……认不出物种时回落到 emoji。

       笔法分三层，顺序即下笔顺序：
         ① 淡彩铺底 body（压淡的中国色）+ 深一档的 wash（背脊 / 翅 / 腹，交代体块）
         ② 点睛色块 acc / acc2（喙、角、尾、眼斑），实色
         ③ 墨线勾边 line + 细墨线 thin（羽纹 / 鳞 / 须 / 爪）+ 点染 dab + 眼鼻 dot
       颜色只从 COLORS 那九色里取，浅色一律靠 fill-opacity 压淡，不另起色值。
       头顶空间紧张（bossart 那条「鹿角/牛角/长耳会和王冠抢头顶」的经验在这里同样成立）：
       角、耳、羽冠都收在纸盘内环 r=9.6 以内，不许挤出 viewBox。 */
    const SPECIES = {
        /* 獐：分叉的角 + 两侧的耳 + 尖吻黑鼻 */
        deer: {
            body: "M12 9.3 C9.2 9.3 7.7 11.4 7.9 13.7 C8.1 16 10.1 18.3 12 19.3 C13.9 18.3 15.9 16 16.1 13.7 C16.3 11.4 14.8 9.3 12 9.3 Z M7.8 11.4 C6.2 10.4 4.7 10.1 3.9 10.8 C4.5 12.4 6 13.2 7.7 13.2 Z M16.2 11.4 C17.8 10.4 19.3 10.1 20.1 10.8 C19.5 12.4 18 13.2 16.3 13.2 Z",
            bodyColor: OCHRE, bodyOp: 0.38,
            wash: "M9.3 11.4 C9.9 9.9 11 9.3 12 9.3 C13 9.3 14.1 9.9 14.7 11.4 C13.5 12.5 10.5 12.5 9.3 11.4 Z", washColor: OCHRE, washOp: 0.62,
            acc: "M9.6 15.4 Q12 14.4 14.4 15.4 Q13.6 18.6 12 19.3 Q10.4 18.6 9.6 15.4 Z", accColor: PAPER,
            line: "M12 9.3 C9.2 9.3 7.7 11.4 7.9 13.7 C8.1 16 10.1 18.3 12 19.3 C13.9 18.3 15.9 16 16.1 13.7 C16.3 11.4 14.8 9.3 12 9.3 Z M7.8 11.4 C6.2 10.4 4.7 10.1 3.9 10.8 C4.5 12.4 6 13.2 7.7 13.2 Z M16.2 11.4 C17.8 10.4 19.3 10.1 20.1 10.8 C19.5 12.4 18 13.2 16.3 13.2 Z M10.5 9.5 C9.7 7.5 8.8 5.7 8.4 3.7 M9.4 6.7 C8.2 6.1 7 5.7 6 5.9 M9.1 5.1 C9.8 4.3 10.4 3.7 11 3.5 M13.5 9.5 C14.3 7.5 15.2 5.7 15.6 3.7 M14.6 6.7 C15.8 6.1 17 5.7 18 5.9 M14.9 5.1 C14.2 4.3 13.6 3.7 13 3.5",
            dab: "M10.6 12.6 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z M12.5 12.2 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z", dabColor: PAPER,
            dot: "M9.3 13.4 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z M13.3 13.4 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z M11.1 17.3 a0.9 0.9 0 1 0 1.8 0 a0.9 0.9 0 1 0 -1.8 0 Z", dotColor: INK
        },
        /* 野鹜：扁喙 + 圆头 + 上翘的尾 */
        duck: {
            body: "M5.6 9.6 a2.7 2.7 0 1 0 5.4 0 a2.7 2.7 0 1 0 -5.4 0 Z M6.6 11.4 C5.4 13.4 4.8 15.2 5.2 16.8 C5.8 19.2 9.4 20.4 13.2 20.2 C17.4 20 20.6 17.2 21.2 10.6 C19.8 12.6 17.6 14.4 15 15.4 C12.6 16.2 10.8 15 10.6 12.6 C10.6 11.8 10.5 11.2 10.2 10.8 Z",
            bodyColor: OCHRE, bodyOp: 0.36,
            wash: "M11.2 15.2 C13.4 14.2 16.6 14.5 18.6 15.8 C17.4 18.2 14.4 19.4 11.8 18.8 C10.9 17.8 10.8 16.4 11.2 15.2 Z", washColor: SLATE, washOp: 0.5,
            acc: "M5.6 9.6 a2.7 2.7 0 1 0 5.4 0 a2.7 2.7 0 1 0 -5.4 0 Z", accColor: MALACHITE,
            acc2: "M6 8.9 C4.6 8.7 3.4 9.2 2.8 10 C3.4 10.9 4.8 11.2 6.1 10.9 Z", acc2Color: GAMBOGE,
            line: "M5.6 9.6 a2.7 2.7 0 1 0 5.4 0 a2.7 2.7 0 1 0 -5.4 0 Z M6.6 11.4 C5.4 13.4 4.8 15.2 5.2 16.8 C5.8 19.2 9.4 20.4 13.2 20.2 C17.4 20 20.6 17.2 21.2 10.6 C19.8 12.6 17.6 14.4 15 15.4 C12.6 16.2 10.8 15 10.6 12.6 C10.6 11.8 10.5 11.2 10.2 10.8 M6 8.9 C4.6 8.7 3.4 9.2 2.8 10 C3.4 10.9 4.8 11.2 6.1 10.9",
            thin: "M11.6 16.4 C13.4 15.8 15.8 16 17.4 16.8 M18.6 13.4 C19.4 12.6 20 11.8 20.4 11.2",
            dot: "M7.2 8.9 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z", dotColor: PAPER
        },
        /* 泽鲤：叉尾 + 背鳍 + 鳞 + 两根须 */
        fish: {
            body: "M3.6 12 C5.8 9 9.4 8 13 8.4 C15.8 8.7 17.8 10.1 18.6 12 C17.8 13.9 15.8 15.3 13 15.6 C9.4 16 5.8 15 3.6 12 Z M18.4 12 L21.4 9 L20.2 12 L21.4 15 Z M9 8.6 C10.6 6.4 13.2 6 15 7.2 C13.8 8 12.4 8.4 11 8.6 Z",
            bodyColor: GAMBOGE, bodyOp: 0.42,
            wash: "M4.8 11.4 C6.8 9.2 9.8 8.4 13 8.6 C15.4 8.8 17.2 9.8 18.2 11.4 C15.6 12.4 8.2 12.6 4.8 11.4 Z", washColor: CINNABAR, washOp: 0.42,
            acc: "M18.4 12 L21.4 9 L20.2 12 L21.4 15 Z M9 8.6 C10.6 6.4 13.2 6 15 7.2 C13.8 8 12.4 8.4 11 8.6 Z", accColor: CINNABAR,
            line: "M3.6 12 C5.8 9 9.4 8 13 8.4 C15.8 8.7 17.8 10.1 18.6 12 C17.8 13.9 15.8 15.3 13 15.6 C9.4 16 5.8 15 3.6 12 Z M18.4 12 L21.4 9 L20.2 12 L21.4 15 Z M9 8.6 C10.6 6.4 13.2 6 15 7.2 C13.8 8 12.4 8.4 11 8.6 Z M3.8 12.2 L2.6 13.2 M4.2 13 L3.4 14.6",
            thin: "M8.6 9.6 C9.6 11.2 9.6 12.8 8.6 14.4 M11 9.6 C12 11.2 12 12.8 11 14.4 M13.4 9.8 C14.4 11.2 14.4 12.8 13.4 14.2",
            dot: "M5.4 11.4 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z", dotColor: INK
        },
        /* 潭鲈：锯齿状的硬棘背鳍 + 深色竖纹 + 大口（无须，与鲤分开） */
        bass: {
            body: "M3.6 12.8 C5.6 9.4 9.4 8.4 13.2 8.7 C15.8 9 17.8 10.5 18.6 12.8 C17.8 14.9 15.8 16.3 13.2 16.6 C9.4 17 5.6 16 3.6 12.8 Z M18.4 12.8 L21.2 10 L20 12.8 L21.2 15.6 Z M7 9.4 L8.2 6.4 L9.6 8.6 L11 6 L12.4 8.4 L13.8 6.4 L15.2 8.8 Z",
            bodyColor: SLATE, bodyOp: 0.4,
            wash: "M4.8 12.2 C6.6 9.8 9.6 8.8 13.2 9 C15.4 9.2 17.2 10.4 18.2 12.2 C15.4 13.2 8.2 13.4 4.8 12.2 Z", washColor: MALACHITE, washOp: 0.45,
            acc: "M18.4 12.8 L21.2 10 L20 12.8 L21.2 15.6 Z M7 9.4 L8.2 6.4 L9.6 8.6 L11 6 L12.4 8.4 L13.8 6.4 L15.2 8.8 Z", accColor: MALACHITE,
            line: "M3.6 12.8 C5.6 9.4 9.4 8.4 13.2 8.7 C15.8 9 17.8 10.5 18.6 12.8 C17.8 14.9 15.8 16.3 13.2 16.6 C9.4 17 5.6 16 3.6 12.8 Z M18.4 12.8 L21.2 10 L20 12.8 L21.2 15.6 Z M7 9.4 L8.2 6.4 L9.6 8.6 L11 6 L12.4 8.4 L13.8 6.4 L15.2 8.8 Z",
            thin: "M3.6 12.8 L6.6 12.8 M5.4 11.8 C6 12.6 6 13.4 5.4 14.2",
            accLine: "M9.8 10 L10.1 15.2 M12.2 9.6 L12.5 15.8 M14.6 10.2 L14.8 15", accLineColor: INK,
            dot: "M5.6 12 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z", dotColor: INK
        },
        /* 滩鲀：圆球身 + 满身短刺 + 小尾 */
        puffer: {
            body: "M5.8 12 a5.6 5.6 0 1 0 11.2 0 a5.6 5.6 0 1 0 -11.2 0 Z M16.8 12 L20.6 9.8 L20.6 14.2 Z",
            bodyColor: GAMBOGE, bodyOp: 0.42,
            wash: "M6.6 13.4 C8 16.6 14.8 16.6 16.2 13.4 C14.4 15.6 8.4 15.6 6.6 13.4 Z", washColor: PAPER, washOp: 0.9,
            acc: "M16.8 12 L20.6 9.8 L20.6 14.2 Z", accColor: CINNABAR,
            line: "M5.8 12 a5.6 5.6 0 1 0 11.2 0 a5.6 5.6 0 1 0 -11.2 0 Z M16.8 12 L20.6 9.8 L20.6 14.2 Z M11.4 6.4 L11.4 4.6 M11.4 17.6 L11.4 19.4 M5.8 12 L4 12 M7.4 8 L6 6.6 M15.4 8 L16.8 6.6 M7.4 16 L6 17.4 M15.4 16 L16.8 17.4 M9.2 6.8 L8.6 5.2 M13.6 6.8 L14.2 5.2 M9.2 17.2 L8.6 18.8 M13.6 17.2 L14.2 18.8",
            thin: "M13.4 12.6 L15.4 13.4 M13.4 11.4 L15.4 10.6",
            dab: "M9 9.6 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z M12.6 9 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z M10.4 11.6 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z", dabColor: OCHRE,
            dot: "M7.6 10.6 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z", dotColor: INK
        },
        /* 石蟹：两只举起的螯 + 八条步足 + 宽甲 */
        crab: {
            body: "M5.4 12.6 C5.4 9.4 8.4 8.4 12 8.4 C15.6 8.4 18.6 9.4 18.6 12.6 C18.6 15.4 15.6 16.6 12 16.6 C8.4 16.6 5.4 15.4 5.4 12.6 Z M7.6 9.6 C5.6 9.2 4.2 7.6 4.8 5.6 C5.2 7 6.2 7.8 7.4 7.8 C7.6 7.2 8 6.8 8.6 6.8 C8.9 7.9 8.6 9 7.6 9.6 Z M16.4 9.6 C18.4 9.2 19.8 7.6 19.2 5.6 C18.8 7 17.8 7.8 16.6 7.8 C16.4 7.2 16 6.8 15.4 6.8 C15.1 7.9 15.4 9 16.4 9.6 Z",
            bodyColor: CINNABAR, bodyOp: 0.4,
            wash: "M6.6 13.4 C7.6 15.6 9.6 16.4 12 16.4 C14.4 16.4 16.4 15.6 17.4 13.4 C15 14.6 9 14.6 6.6 13.4 Z", washColor: PAPER, washOp: 0.85,
            acc: "M7.6 9.6 C5.6 9.2 4.2 7.6 4.8 5.6 C5.2 7 6.2 7.8 7.4 7.8 C7.6 7.2 8 6.8 8.6 6.8 C8.9 7.9 8.6 9 7.6 9.6 Z M16.4 9.6 C18.4 9.2 19.8 7.6 19.2 5.6 C18.8 7 17.8 7.8 16.6 7.8 C16.4 7.2 16 6.8 15.4 6.8 C15.1 7.9 15.4 9 16.4 9.6 Z", accColor: CINNABAR,
            line: "M5.4 12.6 C5.4 9.4 8.4 8.4 12 8.4 C15.6 8.4 18.6 9.4 18.6 12.6 C18.6 15.4 15.6 16.6 12 16.6 C8.4 16.6 5.4 15.4 5.4 12.6 Z M7.6 9.6 C5.6 9.2 4.2 7.6 4.8 5.6 C5.2 7 6.2 7.8 7.4 7.8 C7.6 7.2 8 6.8 8.6 6.8 C8.9 7.9 8.6 9 7.6 9.6 Z M16.4 9.6 C18.4 9.2 19.8 7.6 19.2 5.6 C18.8 7 17.8 7.8 16.6 7.8 C16.4 7.2 16 6.8 15.4 6.8 C15.1 7.9 15.4 9 16.4 9.6 Z",
            thin: "M6.4 14.8 L4.6 17.6 M7.8 15.8 L6.6 19 M9.4 16.4 L8.8 19.4 M14.6 16.4 L15.2 19.4 M16.2 15.8 L17.4 19 M17.6 14.8 L19.4 17.6 M9.6 8.8 L9.6 6.8 M14.4 8.8 L14.4 6.8",
            accLine: "M7.6 11.4 Q12 10 16.4 11.4", accLineColor: CINNABAR,
            dot: "M9 6.4 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z M13.6 6.4 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z", dotColor: INK
        },
        /* 渚龟：穹壳 + 甲片纹 + 伸出的头 + 四足短尾 */
        turtle: {
            body: "M4.8 13.6 C4.8 9.4 8 7.6 12 7.6 C16 7.6 19.2 9.4 19.2 13.6 Z M18.8 11.6 C20.2 10.6 21.8 11 21.8 12.8 C21.8 14.4 20.2 14.8 18.9 14.2 Z",
            bodyColor: MALACHITE, bodyOp: 0.4,
            wash: "M5.6 13.6 C6.4 11.4 8.8 10.2 12 10.2 C15.2 10.2 17.6 11.4 18.4 13.6 Z", washColor: OCHRE, washOp: 0.45,
            acc: "M8.8 12.8 L10.8 10.8 L13.2 10.8 L15.2 12.8 L13.2 13.2 L10.8 13.2 Z", accColor: MALACHITE,
            line: "M4.8 13.6 C4.8 9.4 8 7.6 12 7.6 C16 7.6 19.2 9.4 19.2 13.6 Z M18.8 11.6 C20.2 10.6 21.8 11 21.8 12.8 C21.8 14.4 20.2 14.8 18.9 14.2 Z M7.2 13.8 L6.6 17.2 M10.2 14 L9.9 17.6 M14 14 L14.3 17.6 M16.8 13.8 L17.4 17.2",
            thin: "M10.8 10.8 L10.8 7.9 M13.2 10.8 L13.2 7.9 M8.8 12.8 L6.6 11.6 M15.2 12.8 L17.4 11.6 M4.8 13.6 L3.6 13.2",
            dot: "M20 12.2 a0.6 0.6 0 1 0 1.2 0 a0.6 0.6 0 1 0 -1.2 0 Z", dotColor: INK
        },
        /* 岩獾：低矮长身 + 四条短黑腿 + 白头上两道过眼的黑纵纹 + 黑鼻 + 黑耳白尖。
           28px 下靠「横长的身 + 白头两道黑带」认，不是一张圆脸（那样只会读成面具） */
        badger: {
            body: "M3.8 13.8 C3.6 12.4 4.6 11.2 6.4 10.4 C8 9.6 9.6 9 11.2 8.6 C13.6 8 16.4 7.6 18.4 8.4 C20.4 9.2 21 11.2 21 13.4 C21 16 19.6 17.8 17.6 17.8 L9.2 18 C6.6 18 4 16.6 3.8 13.8 Z",
            bodyColor: PAPER, bodyOp: 1,
            wash: "M11.6 8.6 C14 8 16.6 7.7 18.4 8.5 C20.2 9.3 20.8 11.2 20.8 13.4 C20.8 15.8 19.5 17.6 17.6 17.6 L12.4 17.7 C13 14.6 12.8 11.2 11.6 8.6 Z", washColor: SLATE, washOp: 0.5,
            acc: "M4.4 12 Q8.4 10.2 12.8 9.4 L13.1 11 Q8.8 11.6 5 13.4 Z M5 14.6 Q8.6 13.6 12.6 13.4 L12.8 15 Q8.8 15.4 5.6 16.1 Z M9.5 8.2 a1.3 1.3 0 1 0 2.6 0 a1.3 1.3 0 1 0 -2.6 0 Z M3.6 13.6 a0.9 0.9 0 1 0 1.8 0 a0.9 0.9 0 1 0 -1.8 0 Z", accColor: INK,
            acc2: "M6.6 17.2 L8.4 17.2 L8.2 19.8 L6.4 19.8 Z M9.6 17.6 L11.2 17.6 L11 19.8 L9.4 19.8 Z M13.6 17.6 L15.2 17.6 L15.4 19.8 L13.8 19.8 Z M16.2 17.4 L17.8 17.4 L17.6 19.8 L16 19.8 Z", acc2Color: INK,
            line: "M3.8 13.8 C3.6 12.4 4.6 11.2 6.4 10.4 C8 9.6 9.6 9 11.2 8.6 C13.6 8 16.4 7.6 18.4 8.4 C20.4 9.2 21 11.2 21 13.4 C21 16 19.6 17.8 17.6 17.8 L9.2 18 C6.6 18 4 16.6 3.8 13.8 Z",
            thin: "M14.6 10.6 C15.6 11.8 16 13.8 15.6 15.6 M17.6 10.2 C18.6 11.6 18.8 13.6 18.4 15.2",
            dab: "M10.15 8 a0.65 0.65 0 1 0 1.3 0 a0.65 0.65 0 1 0 -1.3 0 Z", dabColor: PAPER,
            dot: "M8.05 11.1 a0.55 0.55 0 1 0 1.1 0 a0.55 0.55 0 1 0 -1.1 0 Z", dotColor: PAPER
        },
        /* 赤狐：两只大尖耳 + 尖吻 + 白颊 + 黑鼻 */
        fox: {
            body: "M6.8 9.6 L8.6 4.8 L11.4 8.4 L12.6 8.4 L15.4 4.8 L17.2 9.6 C17.8 14.6 14.8 17.8 12 19.2 C9.2 17.8 6.2 14.6 6.8 9.6 Z",
            bodyColor: CINNABAR, bodyOp: 0.42,
            wash: "M7.4 9.6 L8.6 5.6 L11.2 8.8 L12.8 8.8 L15.4 5.6 L16.6 9.6 C15 12.6 9 12.6 7.4 9.6 Z", washColor: CINNABAR, washOp: 0.5,
            acc: "M7.3 12.8 C8.6 13.8 10.4 14.6 12 14.6 C13.6 14.6 15.4 13.8 16.7 12.8 C16.2 15.8 14.2 18 12 19.2 C9.8 18 7.8 15.8 7.3 12.8 Z", accColor: PAPER,
            acc2: "M8.9 6.8 L9.9 8.6 L8.3 8.8 Z M15.1 6.8 L14.1 8.6 L15.7 8.8 Z", acc2Color: PAPER,
            line: "M6.8 9.6 L8.6 4.8 L11.4 8.4 L12.6 8.4 L15.4 4.8 L17.2 9.6 C17.8 14.6 14.8 17.8 12 19.2 C9.2 17.8 6.2 14.6 6.8 9.6 Z",
            thin: "M12 14.6 L12 16.4",
            dot: "M9.2 11.6 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z M13.4 11.6 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z M11 17.6 a1 1 0 1 0 2 0 a1 1 0 1 0 -2 0 Z", dotColor: INK
        },
        /* 石蟾：头顶一对鼓眼 + 阔嘴 + 蹲伏的身子 + 前肢 */
        toad: {
            body: "M4.4 14.6 C4.4 10.8 7.6 9.4 12 9.4 C16.4 9.4 19.6 10.8 19.6 14.6 C19.6 17.8 16.4 19.4 12 19.4 C7.6 19.4 4.4 17.8 4.4 14.6 Z M5.4 9.8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z M14.6 9.8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z",
            bodyColor: MALACHITE, bodyOp: 0.4,
            wash: "M6 15.6 C7.4 18 9.4 19 12 19 C14.6 19 16.6 18 18 15.6 C15.4 16.8 8.6 16.8 6 15.6 Z", washColor: PAPER, washOp: 0.8,
            line: "M4.4 14.6 C4.4 10.8 7.6 9.4 12 9.4 C16.4 9.4 19.6 10.8 19.6 14.6 C19.6 17.8 16.4 19.4 12 19.4 C7.6 19.4 4.4 17.8 4.4 14.6 Z M5.4 9.8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z M14.6 9.8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z M6.4 14.8 Q12 16.8 17.6 14.8 M6 17.8 L5.4 19.2 M18 17.8 L18.6 19.2",
            thin: "M9.6 12.2 L9.6 13.4 M12 12 L12 13.4 M14.4 12.2 L14.4 13.4",
            dab: "M8 12 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z M15 12.4 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z M11.4 11.6 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z", dabColor: OCHRE,
            dot: "M6.6 9.6 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z M15.8 9.6 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z", dotColor: INK
        },
        /* 夜枭：耳羽 + 两个大面盘 + 钩喙 + 胸口横纹 */
        owl: {
            body: "M6 8.6 L7.4 4.8 L10.2 7.4 Q12 7 13.8 7.4 L16.6 4.8 L18 8.6 C19.6 12.4 18.4 16.6 16 18.8 C14.6 20 9.4 20 8 18.8 C5.6 16.6 4.4 12.4 6 8.6 Z",
            bodyColor: OCHRE, bodyOp: 0.42,
            wash: "M6.4 12.4 C7 15.4 8.4 17.6 10.4 18.8 C11.4 19.2 12.6 19.2 13.6 18.8 C15.6 17.6 17 15.4 17.6 12.4 C15 14 9 14 6.4 12.4 Z", washColor: PAPER, washOp: 0.75,
            acc: "M7.1 10.9 a2.1 2.1 0 1 0 4.2 0 a2.1 2.1 0 1 0 -4.2 0 Z M12.7 10.9 a2.1 2.1 0 1 0 4.2 0 a2.1 2.1 0 1 0 -4.2 0 Z", accColor: PAPER,
            acc2: "M11.3 12.8 L12.7 12.8 L12 14.8 Z", acc2Color: GAMBOGE,
            line: "M6 8.6 L7.4 4.8 L10.2 7.4 Q12 7 13.8 7.4 L16.6 4.8 L18 8.6 C19.6 12.4 18.4 16.6 16 18.8 C14.6 20 9.4 20 8 18.8 C5.6 16.6 4.4 12.4 6 8.6 Z M7.1 10.9 a2.1 2.1 0 1 0 4.2 0 a2.1 2.1 0 1 0 -4.2 0 Z M12.7 10.9 a2.1 2.1 0 1 0 4.2 0 a2.1 2.1 0 1 0 -4.2 0 Z",
            thin: "M8.6 15.4 Q9.6 16.4 10.6 15.4 M11.4 16.4 Q12 17.2 12.6 16.4 M13.4 15.4 Q14.4 16.4 15.4 15.4 M9.6 17.4 Q10.6 18.2 11.6 17.4 M12.4 17.4 Q13.4 18.2 14.4 17.4",
            dot: "M8.4 10.9 a0.9 0.9 0 1 0 1.8 0 a0.9 0.9 0 1 0 -1.8 0 Z M13.8 10.9 a0.9 0.9 0 1 0 1.8 0 a0.9 0.9 0 1 0 -1.8 0 Z", dotColor: INK
        },
        /* 苍鹰：平顶方头 + 压住眼睛的眉脊 + 锐目 + 大下钩喙 + 外扩的胸。
           28px 下靠「方头 + 金钩喙」认，头顶压平、后脑切角，别再是颗椭圆 */
        eagle: {
            body: "M5.6 10.4 L7.4 7.4 L14.2 7.4 C15.2 8.4 15.8 9.6 15.8 10.8 C15.8 12.2 15 13.4 14.2 14.2 C15 15.8 15.8 17.4 16.2 19 Q10.9 20.3 5.6 19 C5.2 16 5.2 12.6 5.6 10.4 Z",
            bodyColor: SLATE, bodyOp: 0.45,
            wash: "M5.8 10.6 L7.5 7.6 L14 7.6 L13.2 9.6 C10.6 9.4 8.4 10.6 7.6 12.8 C7.2 14.6 7.2 16.6 7.4 18.8 L5.8 18.8 C5.4 15.8 5.4 12.8 5.8 10.6 Z", washColor: OCHRE, washOp: 0.55,
            acc: "M15 8 C18.4 8 20.6 9.8 20.4 12.6 C20.3 13.8 19.8 14.8 19.2 15.4 C19.2 13.6 18.4 12.4 16.6 12 C16 11.9 15.4 11.8 14.8 11.8 Z", accColor: GAMBOGE,
            acc2: "M10.2 9.2 L15.2 8.5 L15.2 10.8 L11.4 10.2 Z", acc2Color: INK,
            line: "M5.6 10.4 L7.4 7.4 L14.2 7.4 C15.2 8.4 15.8 9.6 15.8 10.8 C15.8 12.2 15 13.4 14.2 14.2 C15 15.8 15.8 17.4 16.2 19 Q10.9 20.3 5.6 19 C5.2 16 5.2 12.6 5.6 10.4 Z M15 8 C18.4 8 20.6 9.8 20.4 12.6 C20.3 13.8 19.8 14.8 19.2 15.4 C19.2 13.6 18.4 12.4 16.6 12 C16 11.9 15.4 11.8 14.8 11.8",
            thin: "M8 15.4 Q10.4 16.6 13 15.6 M7.6 17.6 Q10.4 18.6 13.6 17.8",
            dab: "M12.3 11.9 a1.1 1.1 0 1 0 2.2 0 a1.1 1.1 0 1 0 -2.2 0 Z", dabColor: PAPER,
            dot: "M13.35 11.9 a0.55 0.55 0 1 0 1.1 0 a0.55 0.55 0 1 0 -1.1 0 Z", dotColor: INK
        },
        /* 家猫：两只尖耳 + 圆脸 + 胡须 + 竖瞳 + 粉鼻 */
        cat: {
            body: "M6 10.6 L6.6 5.2 L10 8.4 Q12 8 14 8.4 L17.4 5.2 L18 10.6 C19 15.2 15.4 18.6 12 18.8 C8.6 18.6 5 15.2 6 10.6 Z",
            bodyColor: SLATE, bodyOp: 0.4,
            wash: "M7.6 12.8 C8.6 13.8 10.2 14.4 12 14.4 C13.8 14.4 15.4 13.8 16.4 12.8 C16 15.6 14.2 18 12 18.6 C9.8 18 8 15.6 7.6 12.8 Z", washColor: PAPER, washOp: 0.8,
            acc: "M7.5 7.2 L7.7 9.6 L9.3 8.8 Z M16.5 7.2 L16.3 9.6 L14.7 8.8 Z", accColor: PAPER,
            acc2: "M8 11.8 a1.1 1.1 0 1 0 2.2 0 a1.1 1.1 0 1 0 -2.2 0 Z M13.8 11.8 a1.1 1.1 0 1 0 2.2 0 a1.1 1.1 0 1 0 -2.2 0 Z", acc2Color: GAMBOGE,
            line: "M6 10.6 L6.6 5.2 L10 8.4 Q12 8 14 8.4 L17.4 5.2 L18 10.6 C19 15.2 15.4 18.6 12 18.8 C8.6 18.6 5 15.2 6 10.6 Z",
            thin: "M7.6 13.8 L4.2 13.2 M7.6 15.4 L4.4 16.2 M16.4 13.8 L19.8 13.2 M16.4 15.4 L19.6 16.2 M12 15.1 L12 16.4 M12 16.4 Q10.8 17.2 10 16.4 M12 16.4 Q13.2 17.2 14 16.4 M12 8.4 L12 10.4 M10.6 8.6 L10.8 10.2 M13.4 8.6 L13.2 10.2",
            dab: "M11.4 14.2 L12.6 14.2 L12 15.1 Z", dabColor: CINNABAR,
            dot: "M8.6 11.8 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z M14.4 11.8 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z", dotColor: INK
        },
        /* 翠羽：两叉羽冠 + 钩喙 + 长尾 + 朱砂翅斑。
           28px 下靠「头顶的冠 + 拖到盘底的长尾」这两个轮廓认，颜色只做辅助 */
        parrot: {
            body: "M8.4 8.2 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 Z M8.4 13 a3 3.5 0 1 0 6 0 a3 3.5 0 1 0 -6 0 Z",
            bodyColor: MALACHITE, bodyOp: 0.45,
            wash: "M8.8 13 C9.4 10.8 12.8 10.6 14.2 12.6 C13.8 15.2 12.4 16.6 10.8 16.4 C9.4 16 8.8 14.6 8.8 13 Z", washColor: AZURITE, washOp: 0.55,
            acc: "M14.2 7 C17 7 18.6 8.8 18.2 11 C18.1 11.7 17.6 11.9 17.4 11.4 C17.4 10 16.6 9.2 14.4 9.2 Z", accColor: GAMBOGE,
            acc2: "M8.8 7.4 L6.4 4.8 L9.2 5.4 L9.6 3 L12.6 5.8 Z M10.2 15.8 L11.8 21.4 L13 21 L12.8 15.8 Z", acc2Color: MALACHITE,
            line: "M8.4 8.2 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 Z M8.4 13 a3 3.5 0 1 0 6 0 a3 3.5 0 1 0 -6 0 Z M8.8 7.4 L6.4 4.8 L9.2 5.4 L9.6 3 L12.6 5.8 M10.2 15.8 L11.8 21.4 L13 21 L12.8 15.8 M14.2 7 C17 7 18.6 8.8 18.2 11 C18.1 11.7 17.6 11.9 17.4 11.4 C17.4 10 16.6 9.2 14.4 9.2",
            thin: "M9.6 12.4 C10.8 11.6 12.6 12 13.4 13.4 M10 14.4 C11 13.8 12.4 14.2 13 15.2",
            dab: "M9.3 12.8 a1.3 1.3 0 1 0 2.6 0 a1.3 1.3 0 1 0 -2.6 0 Z", dabColor: CINNABAR,
            dot: "M12.2 7.6 a0.6 0.6 0 1 0 1.2 0 a0.6 0.6 0 1 0 -1.2 0 Z", dotColor: INK
        },
        /* 石猬：满背短刺 + 尖吻 + 小耳 + 短足 */
        hedgehog: {
            body: "M4.2 15.6 C4.6 10.4 8.6 8.6 12.4 8.8 C16.2 9 18.8 10.8 19.6 13 L21.4 14.8 L19.8 16 C17.6 18.4 13.6 18.8 10.4 18.8 C6.4 18.8 4 17.8 4.2 15.6 Z",
            bodyColor: OCHRE, bodyOp: 0.4,
            wash: "M4.6 14.6 C5.2 10.8 8.8 9 12.4 9.2 C15.8 9.4 18.2 10.8 19 12.6 C15.4 13.8 8.6 14.4 4.6 14.6 Z", washColor: SLATE, washOp: 0.55,
            line: "M4.2 15.6 C4.6 10.4 8.6 8.6 12.4 8.8 C16.2 9 18.8 10.8 19.6 13 L21.4 14.8 L19.8 16 C17.6 18.4 13.6 18.8 10.4 18.8 C6.4 18.8 4 17.8 4.2 15.6 Z M6 10.6 L5 7.8 M8.6 9.4 L8.2 6.6 M11.4 8.8 L11.6 6 M14.2 9 L15.2 6.4 M16.8 10 L18.4 7.8 M18.6 11.4 L20.4 10",
            thin: "M7.4 12.2 L6.6 10.6 M10.4 11.6 L10 9.8 M13.4 11.6 L13.8 9.8 M16.2 12.2 L17 10.6 M8.6 18.8 L8.2 20.2 M12.6 18.8 L12.8 20.2",
            dot: "M16.6 13.4 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z M20.4 14.6 a0.6 0.6 0 1 0 1.2 0 a0.6 0.6 0 1 0 -1.2 0 Z", dotColor: INK
        },
        /* 岩蝎：一对螯钳 + 高举的弯尾与毒针 + 分节的身子 */
        scorpion: {
            body: "M6.2 14.8 C6.2 12.6 7.6 11.8 9.4 11.8 L14.2 11.8 C16 11.8 16.8 12.8 16.8 14.8 C16.8 17 15.6 17.8 13.4 17.8 L9.4 17.8 C7.4 17.8 6.2 16.8 6.2 14.8 Z M6.6 12.8 L4 10.4 L5.4 9 L7.6 11.4 Z M6.6 16 L4.6 17.8 L5.8 19.2 L7.6 17.4 Z",
            bodyColor: OCHRE, bodyOp: 0.45,
            wash: "M7.4 13.4 C8.4 12.4 10 12.2 12 12.2 C14 12.2 15.6 12.4 16.4 13.4 C15 14.4 9 14.4 7.4 13.4 Z", washColor: CINNABAR, washOp: 0.4,
            acc: "M6.6 12.8 L4 10.4 L5.4 9 L7.6 11.4 Z M6.6 16 L4.6 17.8 L5.8 19.2 L7.6 17.4 Z", accColor: CINNABAR,
            line: "M6.2 14.8 C6.2 12.6 7.6 11.8 9.4 11.8 L14.2 11.8 C16 11.8 16.8 12.8 16.8 14.8 C16.8 17 15.6 17.8 13.4 17.8 L9.4 17.8 C7.4 17.8 6.2 16.8 6.2 14.8 Z M6.6 12.8 L4 10.4 L5.4 9 L7.6 11.4 Z M6.6 16 L4.6 17.8 L5.8 19.2 L7.6 17.4 Z M16.6 14.2 C19.6 14.2 20 10.8 19.6 9.2 C19.2 7.8 17.6 7.4 16.8 8.6 C16.4 9.4 16.8 10.2 17.4 10.4 M16.8 8.6 L15.2 7.6 L16.2 9.6 Z M8.2 17.6 L7.6 19.8 M10.6 17.8 L10.4 20.2 M13 17.8 L13.2 20.2 M15.2 17.4 L15.8 19.6",
            accLine: "M9.6 12.2 L9.6 17.4 M12 12 L12 17.6 M14.2 12.4 L14.2 17.2", accLineColor: CINNABAR,
            dot: "M7.4 12.4 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z M7.4 16.4 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z", dotColor: INK
        },
        /* 灰雀：最小最圆的那只 —— 小圆身 + 高高翘起的尾 + 黑颊斑 + 小锥喙。
           28px 下靠「小球身 + 上翘的长尾」认，个头刻意比夜枭/苍鹰/翠羽小一圈 */
        sparrow: {
            body: "M5.2 10.8 a3.3 3.3 0 1 0 6.6 0 a3.3 3.3 0 1 0 -6.6 0 Z M6.2 14.8 a4.3 4.3 0 1 0 8.6 0 a4.3 4.3 0 1 0 -8.6 0 Z",
            bodyColor: SLATE, bodyOp: 0.45,
            wash: "M5.6 10 C6.2 8.2 7.4 7.5 8.5 7.5 C9.6 7.5 10.8 8.2 11.4 10 C9.6 9.2 7.4 9.2 5.6 10 Z M13 12.8 L19.4 8.2 L20.2 10 L14.4 15.4 Z", washColor: OCHRE, washOp: 0.6,
            acc: "M5.6 10.1 L2.8 11.3 L5.7 12.3 Z", accColor: GAMBOGE,
            acc2: "M7.3 11.4 a1.7 1.7 0 1 0 3.4 0 a1.7 1.7 0 1 0 -3.4 0 Z", acc2Color: INK,
            line: "M5.2 10.8 a3.3 3.3 0 1 0 6.6 0 a3.3 3.3 0 1 0 -6.6 0 Z M6.2 14.8 a4.3 4.3 0 1 0 8.6 0 a4.3 4.3 0 1 0 -8.6 0 Z M13 12.8 L19.4 8.2 L20.2 10 L14.4 15.4 M5.6 10.1 L2.8 11.3 L5.7 12.3 M9.6 18.9 L9.2 20.6 M12.2 18.9 L12.6 20.6",
            thin: "M8.8 15.8 C10.6 14.6 13 14.8 14.4 16.2 M9.4 17.4 C10.8 16.6 12.6 16.8 13.6 17.8",
            dot: "M7.6 10.8 a0.6 0.6 0 1 0 1.2 0 a0.6 0.6 0 1 0 -1.2 0 Z", dotColor: PAPER
        },
        /* 栗鼠：卷起的大蓬尾 + 耳簇 + 抱着坚果 */
        squirrel: {
            body: "M9.6 10 C9.2 7.8 10.8 6.4 12.8 6.4 C14.8 6.4 16.2 7.8 16 9.8 C15.8 11.4 14.4 12.4 12.8 12.2 C11 12 9.8 11.2 9.6 10 Z M9.4 12.2 C7.8 14.4 7.6 17 8.8 19 C10.2 19.6 13.4 19.6 14.6 18.6 C15.8 16.6 15.6 13.6 14.4 12.2 Z",
            bodyColor: OCHRE, bodyOp: 0.42,
            wash: "M14.2 18.4 C18.8 19.2 21.2 15.4 20.8 11.6 C20.4 8.2 17.8 6.6 15.6 7.6 C14.6 8 14.4 9.2 15.2 9.8 C16.8 9 18.2 10.2 18.4 12.2 C18.6 14.8 16.8 16.4 14.6 16.2 Z", washColor: OCHRE, washOp: 0.85,
            acc: "M8.2 15.4 a1.4 1.4 0 1 0 2.8 0 a1.4 1.4 0 1 0 -2.8 0 Z", accColor: GAMBOGE,
            acc2: "M11.2 7.2 L10.8 4.8 L12.8 6.6 Z", acc2Color: CINNABAR,
            line: "M9.6 10 C9.2 7.8 10.8 6.4 12.8 6.4 C14.8 6.4 16.2 7.8 16 9.8 C15.8 11.4 14.4 12.4 12.8 12.2 C11 12 9.8 11.2 9.6 10 Z M9.4 12.2 C7.8 14.4 7.6 17 8.8 19 C10.2 19.6 13.4 19.6 14.6 18.6 C15.8 16.6 15.6 13.6 14.4 12.2 Z M14.2 18.4 C18.8 19.2 21.2 15.4 20.8 11.6 C20.4 8.2 17.8 6.6 15.6 7.6 C14.6 8 14.4 9.2 15.2 9.8 C16.8 9 18.2 10.2 18.4 12.2 C18.6 14.8 16.8 16.4 14.6 16.2 Z M11.2 7.2 L10.8 4.8 L12.8 6.6 Z",
            thin: "M16 8.4 C17.6 8.2 19 9.6 19.2 11.6 M15.8 10.6 C17.2 10.8 17.8 12 17.8 13.4 M9.2 19 L8.8 20.4 M13.6 18.8 L13.8 20.4",
            dot: "M13.4 9 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z", dotColor: INK
        }
    };

    /* 分层顺序即下笔顺序；两层淡彩用 fill-opacity 压淡，不另起色值 */
    const LAYER = [
        { key: "body", fill: true, color: "bodyColor", dflt: INK, op: "bodyOp", opDflt: 0.34 },
        { key: "wash", fill: true, color: "washColor", dflt: INK, op: "washOp", opDflt: 0.5 },
        { key: "acc", fill: true, color: "accColor", dflt: PAPER },
        { key: "acc2", fill: true, color: "acc2Color", dflt: PAPER },
        { key: "line", fill: false, w: 1.1 },
        { key: "thin", fill: false, w: 0.7 },
        { key: "accLine", fill: false, color: "accLineColor", dflt: PAPER, w: 0.9 },
        { key: "dab", fill: true, color: "dabColor", dflt: INK },
        { key: "dot", fill: true, color: "dotColor", dflt: INK }
    ];

    /* ---------- 三期：同一物种的三种姿态 + 幼体档 ----------
       地图上同一物种会连着出现好几只（群居的界每片摆 2~4 只），全用同一张脸就成了复制粘贴。
       这里不重画物种，只加「姿态」：variants[0] 就是二期那张脸（逐字符不变），
       variants[1] / variants[2] 由 POSES 里的姿态参数把 base 图层整体烘焙出来——
       镜像（朝向）、俯仰（低头 / 抬头 / 俯冲）、收放（蜷伏 / 鼓气）、分件位移（缩头 / 低头啄水），
       外加少量手写补笔（展翅）。全是纯算术，没有随机数：同一个 v 两次画出来一模一样。

       variants / juvenile 存的是**烘焙好的同一套分层结构**（body/wash/acc/... 那九个键），
       渲染侧不必知道姿态是怎么来的；tone 是唯一多出来的字段——幼体档把淡彩压得更淡。 */
    const JUV = -1;   /* speciesSvgAt / drawSpeciesAt 取幼体档的专用值 */

    const PATH_KEYS = LAYER.map((L) => L.key);
    const ARGC = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, A: 7 };

    function num2(v) { return Math.round(v * 100) / 100; }

    /* 椭圆弧 → 三次贝塞尔：弧的旋转/扫掠标志没法跟着任意仿射走，先换成贝塞尔再整体变换 */
    function arcToCubics(x1, y1, rx, ry, rotDeg, large, sweep, x2, y2) {
        if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
        rx = Math.abs(rx); ry = Math.abs(ry);
        const phi = rotDeg * Math.PI / 180, cosP = Math.cos(phi), sinP = Math.sin(phi);
        const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
        const x1p = cosP * dx + sinP * dy, y1p = cosP * dy - sinP * dx;
        const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
        if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
        const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
        const co = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / den));
        const cxp = co * rx * y1p / ry, cyp = -co * ry * x1p / rx;
        const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
        const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;
        const ang = (ux, uy, vx, vy) => {
            const d = (ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1);
            const a = Math.acos(Math.max(-1, Math.min(1, d)));
            return ux * vy - uy * vx < 0 ? -a : a;
        };
        const th1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
        let dth = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
        if (!sweep && dth > 0) dth -= 2 * Math.PI;
        if (sweep && dth < 0) dth += 2 * Math.PI;
        const n = Math.max(1, Math.ceil(Math.abs(dth) / (Math.PI / 2)));
        const dt = dth / n, k = 4 / 3 * Math.tan(dt / 4);
        const at = (px, py) => [cosP * rx * px - sinP * ry * py + cx, sinP * rx * px + cosP * ry * py + cy];
        const out = [];
        for (let i = 0; i < n; i++) {
            const a1 = th1 + i * dt, a2 = a1 + dt;
            const c1 = at(Math.cos(a1) - k * Math.sin(a1), Math.sin(a1) + k * Math.cos(a1));
            const c2 = at(Math.cos(a2) + k * Math.sin(a2), Math.sin(a2) - k * Math.cos(a2));
            const p = at(Math.cos(a2), Math.sin(a2));
            out.push([c1[0], c1[1], c2[0], c2[1], p[0], p[1]]);
        }
        return out;
    }

    /* 解析一段路径 → 绝对坐标指令序列（物种脸里只有 M/L/H/V/C/Q/A/Z 这几种） */
    function parsePath(d) {
        const tk = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
        if (!tk) throw new Error("空路径");
        const out = [];
        let i = 0, cmd = "", x = 0, y = 0, sx = 0, sy = 0;
        while (i < tk.length) {
            if (/^[A-Za-z]$/.test(tk[i])) {
                cmd = tk[i++];
                if (cmd === "Z" || cmd === "z") { out.push({ c: "Z" }); x = sx; y = sy; continue; }
            } else if (!cmd) throw new Error("路径缺指令");
            const up = cmd.toUpperCase(), rel = cmd !== up, n = ARGC[up];
            if (n === undefined) throw new Error("不支持的路径指令 " + cmd);
            if (i + n > tk.length) throw new Error("路径参数不足 " + cmd);
            const a = [];
            for (let j = 0; j < n; j++) a.push(parseFloat(tk[i + j]));
            i += n;
            const px = rel ? x : 0, py = rel ? y : 0;
            if (up === "M") {
                x = px + a[0]; y = py + a[1]; sx = x; sy = y;
                out.push({ c: "M", a: [x, y] });
                cmd = rel ? "l" : "L";
            } else if (up === "L" || up === "H" || up === "V") {
                if (up === "L") { x = px + a[0]; y = py + a[1]; }
                else if (up === "H") x = px + a[0];
                else y = py + a[0];
                out.push({ c: "L", a: [x, y] });
            } else if (up === "C") {
                out.push({ c: "C", a: [px + a[0], py + a[1], px + a[2], py + a[3], px + a[4], py + a[5]] });
                x = px + a[4]; y = py + a[5];
            } else if (up === "Q") {
                out.push({ c: "Q", a: [px + a[0], py + a[1], px + a[2], py + a[3]] });
                x = px + a[2]; y = py + a[3];
            } else {
                const ex = px + a[5], ey = py + a[6];
                arcToCubics(x, y, a[0], a[1], a[2], a[3], a[4], ex, ey).forEach((c) => out.push({ c: "C", a: c }));
                x = ex; y = ey;
            }
        }
        return out;
    }

    function boundsOf(cmds) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        cmds.forEach((c) => {
            if (!c.a) return;
            for (let j = 0; j < c.a.length; j += 2) {
                minX = Math.min(minX, c.a[j]); maxX = Math.max(maxX, c.a[j]);
                minY = Math.min(minY, c.a[j + 1]); maxY = Math.max(maxY, c.a[j + 1]);
            }
        });
        return { minX, minY, maxX, maxY };
    }

    function mapCmds(cmds, f) {
        return cmds.map((c) => {
            if (!c.a) return c;
            const a = [];
            for (let j = 0; j < c.a.length; j += 2) { const p = f(c.a[j], c.a[j + 1]); a.push(p[0], p[1]); }
            return { c: c.c, a };
        });
    }

    function dumpCmds(cmds) {
        return cmds.map((c) => (c.a ? c.c + c.a.map(num2).join(" ") : c.c)).join(" ");
    }

    /* 姿态 → 逐点映射，顺序固定：头身比放大（幼体）→ 左右镜像 → 绕轴收放 → 绕轴俯仰 → 平移 */
    function poseMap(pose) {
        const flip = !!pose.flip, rot = (pose.rot || 0) * Math.PI / 180;
        const sx = pose.sx === undefined ? 1 : pose.sx, sy = pose.sy === undefined ? 1 : pose.sy;
        const pv = pose.pivot || [12, 12];
        const dx = pose.shift ? pose.shift[0] : 0, dy = pose.shift ? pose.shift[1] : 0;
        const cos = Math.cos(rot), sin = Math.sin(rot);
        const head = pose.head || null;
        return (x, y) => {
            let u = x, v = y;
            if (head) {
                /* 幼体的「头身比更大」：头周围一圈绕头心放大，出了这一圈平滑收回（身子、腿、尾不动） */
                const soft = head.soft || 2.6;
                let w = (head.r + soft - Math.hypot(u - head.c[0], v - head.c[1])) / soft;
                w = w < 0 ? 0 : w > 1 ? 1 : w;
                w = w * w * (3 - 2 * w);
                const k = 1 + (head.k - 1) * w;
                u = head.c[0] + (u - head.c[0]) * k;
                v = head.c[1] + (v - head.c[1]) * k;
            }
            if (flip) u = 24 - u;
            u = pv[0] + (u - pv[0]) * sx;
            v = pv[1] + (v - pv[1]) * sy;
            return [pv[0] + (u - pv[0]) * cos - (v - pv[1]) * sin + dx,
                pv[1] + (u - pv[0]) * sin + (v - pv[1]) * cos + dy];
        };
    }

    /* 把 base 的那套图层按姿态烘焙成同一套分层结构：
         over  —— 换掉/补上某一层的笔迹（写在 base 坐标里，跟着姿态一起变换）
         sub   —— 分件位移：命中开头的那几段单独走一个姿态（缩头、低头啄水）
         grow  —— 逐个子路径绕自己的中心放大（幼体的大眼睛） */
    function bake(base, pose) {
        const g = poseMap(pose);
        const subs = (pose.sub || []).map((s) => ({ pre: s.startsWith, f: poseMap(s) }));
        const grow = pose.grow || null;
        const out = {};
        PATH_KEYS.forEach((key) => {
            const src = pose.over && pose.over[key] !== undefined ? pose.over[key] : base[key];
            if (src === undefined) return;
            const parts = String(src).match(/[Mm][^Mm]*/g) || [];
            out[key] = parts.map((part) => {
                let cmds = parsePath(part);
                const gs = grow && grow[key];
                if (gs) {
                    const b = boundsOf(cmds);
                    const bx = (b.minX + b.maxX) / 2, by = (b.minY + b.maxY) / 2;
                    cmds = mapCmds(cmds, (x, y) => [bx + (x - bx) * gs, by + (y - by) * gs]);
                }
                const sf = subs.find((s) => part.trim().indexOf(s.pre) === 0);
                const f = sf ? (x, y) => { const p = sf.f(x, y); return g(p[0], p[1]); } : g;
                return dumpCmds(mapCmds(cmds, f));
            }).join(" ");
        });
        Object.keys(base).forEach((k) => {
            if (PATH_KEYS.indexOf(k) < 0 && k !== "variants" && k !== "juvenile") out[k] = base[k];
        });
        if (pose.tone) out.tone = pose.tone;
        return out;
    }

    /* 姿态表：每物种两项（variants[1] / variants[2]），差异只落在姿态上——朝向、身姿、肢体，
       颜色一个字节都不改（变体不许靠换色充数）。 */
    const POSES = {
        /* 獐：一张正面脸，姿态只能落在头的俯仰上 */
        deer: [
            { rot: 10, pivot: [12, 19.3], sy: 0.9 },                            /* 低头啃草 */
            { rot: -7, pivot: [12, 19.3], sx: 0.96 }                            /* 抬头警觉 */
        ],
        /* 野鹜：头是单独一段，绕脖子转下去就是「低头啄水」 */
        duck: [
            { flip: true, sub: [
                { startsWith: "M5.6 9.6", rot: -58, pivot: [10.4, 11.6] },
                { startsWith: "M6 8.9", rot: -58, pivot: [10.4, 11.6] },
                { startsWith: "M7.2 8.9", rot: -58, pivot: [10.4, 11.6] }
            ] },                                                                /* 掉头 + 低头啄水 */
            { rot: -6, pivot: [14, 19], shift: [0.8, 0], over: {
                wash: "M10.8 14 C11.2 10 13.6 7.2 17.6 6.4 C17.8 9.6 16 12.8 12.4 15.2 Z",
                thin: "M11.6 16.4 C13.4 15.8 15.8 16 17.4 16.8 M18.6 13.4 C19.4 12.6 20 11.8 20.4 11.2 M12.4 12.2 C13.6 10.4 15.2 8.8 16.8 8"
            } }                                                                 /* 展翅 */
        ],
        fish: [
            { flip: true },                                                      /* 掉头朝右 */
            { rot: -15, pivot: [12, 12], shift: [0, 0.4] }                       /* 摆尾上游 */
        ],
        bass: [
            { flip: true },                                                      /* 掉头朝右 */
            { rot: 15, pivot: [12, 12.8], shift: [0, -0.4] }                     /* 俯冲下游 */
        ],
        puffer: [
            { flip: true },                                                      /* 掉头朝右 */
            { sx: 1.12, sy: 1.12, pivot: [11.4, 12], rot: -8 }                   /* 受惊鼓刺 */
        ],
        crab: [
            { rot: -12, pivot: [12, 13.4], shift: [-0.3, 0.4] },                 /* 横着走：身子歪一边 */
            { sx: 1.08, sy: 0.86, pivot: [12, 19.4] }                            /* 伏低收钳 */
        ],
        /* 渚龟：头是单独一段，往壳里收就是「缩头」 */
        turtle: [
            { flip: true },                                                      /* 掉头朝左 */
            { sy: 0.96, pivot: [12, 17.6], sub: [
                { startsWith: "M18.8 11.6", shift: [-2.3, 0.3], sx: 0.85, sy: 0.85, pivot: [18.8, 12.8] },
                { startsWith: "M20 12.2", shift: [-2.3, 0.3], sx: 0.85, sy: 0.85, pivot: [18.8, 12.8] }
            ] }                                                                 /* 缩头 */
        ],
        badger: [
            { flip: true },                                                      /* 掉头朝右 */
            { rot: 11, pivot: [16, 19], shift: [-0.6, -0.4] }                    /* 抬头张望 */
        ],
        fox: [
            { rot: -15, pivot: [12, 18.6] },                                     /* 歪头 */
            { sx: 1.08, sy: 0.85, pivot: [12, 19.2] }                            /* 伏低 */
        ],
        toad: [
            { sx: 1.08, sy: 1.06, pivot: [12, 19.4] },                           /* 鼓气 */
            { sx: 1.08, sy: 0.86, pivot: [12, 19.4] }                            /* 蹲伏 */
        ],
        owl: [
            { rot: -15, pivot: [12, 19] },                                       /* 歪头 */
            { sx: 1.12, sy: 0.84, pivot: [12, 19.8], shift: [0, 0.4] }            /* 蓬羽蹲伏 */
        ],
        eagle: [
            { flip: true },                                                      /* 掉头朝左 */
            { rot: 18, pivot: [11, 15], shift: [-0.6, -0.4] }                    /* 俯冲 */
        ],
        cat: [
            { rot: -13, pivot: [12, 18.8] },                                     /* 歪头 */
            { sx: 1.1, sy: 0.84, pivot: [12, 18.8] }                             /* 趴伏 */
        ],
        parrot: [
            { flip: true },                                                      /* 掉头朝左 */
            { rot: -5, pivot: [12, 20], over: {
                wash: "M9.4 12.4 C7.6 9.8 5.2 8.8 3.8 9.2 C4.4 11.8 6.2 14.2 9.2 15.4 Z",
                dab: "M6.8 11.6 a1.3 1.3 0 1 0 2.6 0 a1.3 1.3 0 1 0 -2.6 0 Z"
            } }                                                                 /* 展翅 */
        ],
        hedgehog: [
            { flip: true },                                                      /* 掉头朝左 */
            { rot: 12, pivot: [14, 19], shift: [-1.6, 0] }                       /* 低头嗅 */
        ],
        scorpion: [
            { flip: true },                                                      /* 掉头朝右 */
            { rot: -14, pivot: [12, 14.8], sy: 0.94 }                            /* 侧身伏低 */
        ],
        sparrow: [
            { flip: true },                                                      /* 掉头朝右 */
            { rot: -16, pivot: [15, 19], shift: [1.2, -0.8] }                    /* 俯身啄食 */
        ],
        squirrel: [
            { flip: true },                                                      /* 掉头朝左 */
            { rot: -10, pivot: [12, 19.4], sx: 0.94, sy: 1.06 }                  /* 竖身探头 */
        ]
    };

    /* 幼体：整体缩小（锚在脚下，不腾空）+ 头身比更大（头周围一圈绕头心放大）+ 淡彩压淡 + 眼睛放大。
       只有一张脸的物种（獐、狐、猫、枭、蟾、蟹、鲀、蝎）没有身子可缩，就只留大眼睛这一条幼态。 */
    const JUV_BASE = { sx: 0.78, sy: 0.78, pivot: [12, 19.6], tone: 0.72, grow: { dot: 1.3 } };
    const JUVENILE = {
        deer: { grow: { dot: 1.42 } },
        duck: { head: { c: [8.3, 9.6], r: 3, k: 1.24 } },
        fish: { head: { c: [6, 12], r: 3.2, k: 1.2 } },
        bass: { head: { c: [6, 12.8], r: 3.2, k: 1.2 } },
        puffer: { grow: { dot: 1.42 } },
        crab: { grow: { dot: 1.42 } },
        turtle: { head: { c: [20.2, 12.8], r: 2.4, soft: 2.2, k: 1.38 } },
        badger: { head: { c: [5.5, 13], r: 3.4, k: 1.22 } },
        fox: { grow: { dot: 1.42 } },
        toad: { grow: { dot: 1.42 } },
        owl: { grow: { dot: 1.42 } },
        eagle: { head: { c: [11, 9], r: 4.2, k: 1.16 } },
        cat: { grow: { dot: 1.42 } },
        parrot: { head: { c: [11.4, 8.2], r: 3.4, k: 1.22 } },
        hedgehog: { head: { c: [19.4, 14.4], r: 2.6, soft: 2.4, k: 1.26 } },
        scorpion: { grow: { dot: 1.42 } },
        sparrow: { head: { c: [8.5, 10.8], r: 3.4, k: 1.22 } },
        squirrel: { head: { c: [12.8, 9.4], r: 3.2, k: 1.22 } }
    };

    Object.keys(SPECIES).forEach((key) => {
        const base = SPECIES[key];
        const plain = {};
        Object.keys(base).forEach((k) => { plain[k] = base[k]; });
        const ps = POSES[key] || [{}, {}];
        base.variants = [plain, bake(base, ps[0]), bake(base, ps[1])];
        base.juvenile = bake(base, Object.assign({}, JUV_BASE, JUVENILE[key]));
    });

    function layersSvg(sp, tone) {
        let s = "";
        LAYER.forEach((L) => {
            const d = sp[L.key];
            if (!d) return;
            if (L.fill) {
                const op = L.op ? sp[L.op] || L.opDflt : 1;
                /* tone（幼体档）只压淡彩，不动点睛的 dot——28px 下眼睛一淡就认不出是谁 */
                const t = tone && L.key !== "dot" ? num2(op * tone) : op;
                const attr = L.op || tone ? ` fill-opacity="${t}"` : "";
                s += `<path d="${d}" fill="${sp[L.color] || L.dflt}"${attr}/>`;
            } else {
                s += `<path d="${d}" fill="none" stroke="${L.color ? sp[L.color] || L.dflt : INK}" stroke-width="${L.w}" stroke-linecap="round" stroke-linejoin="round"/>`;
            }
        });
        return s;
    }

    /* 纸盘的体积感：右下压一道极淡的墨（背光）、左上描一道铜色弧（受光）。
       纯装饰，画在物种图层之下；SVG 与 Canvas 两条通道各画一遍，笔画一一对应。 */
    const DISC_SHADE_SVG = `<path d="M12 12 L23.2 12 A11.2 11.2 0 0 1 12 23.2 Z" fill="${INK}" fill-opacity="0.07"/>`;
    const DISC_LIGHT_SVG = `<path d="M4.3 9.3 A8.5 8.5 0 0 1 9.3 4.3" fill="none" stroke="${BRONZE}" stroke-opacity="0.42" stroke-width="0.8" stroke-linecap="round"/>`;

    /* 眼神光：把 dot 层（眼与鼻）每一段的圆心与半径量出来，在左上角点一枚纸白小点——
       眼睛有了高光才像活的。纯算术（parsePath + boundsOf），量不出来就整层不点，不影响任何一层。 */
    function glintsOf(sp) {
        const d = sp && sp.dot;
        if (!d) return [];
        const out = [];
        try {
            (String(d).match(/[Mm][^Mm]*/g) || []).forEach((part) => {
                const b = boundsOf(parsePath(part));
                const r = Math.min(b.maxX - b.minX, b.maxY - b.minY) / 2;
                if (!(r > 0.15) || !Number.isFinite(r)) return;
                out.push([(b.minX + b.maxX) / 2 - r * 0.3, (b.minY + b.maxY) / 2 - r * 0.34, r * 0.34]);
            });
        } catch (err) { return []; }
        return out;
    }

    function glintsSvg(sp) {
        let s = "";
        glintsOf(sp).forEach(([x, y, r]) => {
            s += `<circle cx="${num2(x)}" cy="${num2(y)}" r="${num2(r)}" fill="${PAPER}"/>`;
        });
        return s;
    }

    /* Canvas 侧只许用 save/restore/translate/scale/beginPath/arc/fill/stroke 这八个动作（护栏钉死），
       所以体积感用「扇形 fill」与「弧 stroke」来画，不碰 moveTo / ellipse / closePath。 */
    function discCanvas(ctx, a0) {
        ctx.globalAlpha = a0;
        ctx.fillStyle = PAPER;
        ctx.beginPath(); ctx.arc(12, 12, 11.2, 0, 6.283); ctx.fill();
        ctx.globalAlpha = a0 * 0.07;
        ctx.fillStyle = INK;
        ctx.beginPath(); ctx.arc(12, 12, 11.2, 0, Math.PI / 2); ctx.fill();
        ctx.globalAlpha = a0;
        ctx.lineWidth = 1.2; ctx.strokeStyle = INK;
        ctx.beginPath(); ctx.arc(12, 12, 11.2, 0, 6.283); ctx.stroke();
        ctx.lineWidth = 0.6; ctx.strokeStyle = BRONZE;
        ctx.beginPath(); ctx.arc(12, 12, 9.6, 0, 6.283); ctx.stroke();
        ctx.globalAlpha = a0 * 0.42;
        ctx.lineWidth = 0.8; ctx.strokeStyle = BRONZE;
        ctx.beginPath(); ctx.arc(12, 12, 8.5, Math.PI * 1.05, Math.PI * 1.45); ctx.stroke();
        ctx.globalAlpha = a0;
    }

    function glintsCanvas(ctx, sp, a0) {
        glintsOf(sp).forEach(([x, y, r]) => {
            ctx.globalAlpha = a0;
            ctx.fillStyle = PAPER;
            ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
        });
        ctx.globalAlpha = a0;
    }

    function layersCanvas(ctx, sp, a0, tone) {
        LAYER.forEach((L) => {
            const d = sp[L.key];
            if (!d) return;
            const p = new Path2D(d);
            if (L.fill) {
                ctx.globalAlpha = a0 * (L.op ? sp[L.op] || L.opDflt : 1) * (tone && L.key !== "dot" ? tone : 1);
                ctx.fillStyle = sp[L.color] || L.dflt;
                ctx.fill(p);
            } else {
                ctx.globalAlpha = a0;
                ctx.strokeStyle = L.color ? sp[L.color] || L.dflt : INK;
                ctx.lineWidth = L.w;
                ctx.lineCap = "round";
                ctx.lineJoin = "round";
                ctx.stroke(p);
            }
        });
        ctx.globalAlpha = a0;
    }

    /* 图鉴/名册里的物种脸（DOM）；开关关掉或认不出物种时返回空串，调用方回落 emoji */
    function speciesSvg(key, px) {
        if (!enabled()) return "";
        const sp = SPECIES[key];
        if (!sp) return "";
        const s = px || 28;
        return `<svg class="beast-face" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">`
            + `<circle cx="12" cy="12" r="11.2" fill="${PAPER}" stroke="${INK}" stroke-width="1.2"/>`
            + DISC_SHADE_SVG
            + `<circle cx="12" cy="12" r="9.6" fill="none" stroke="${BRONZE}" stroke-width="0.6"/>`
            + DISC_LIGHT_SVG
            + layersSvg(sp)
            + glintsSvg(sp)
            + `</svg>`;
    }

    /* 地图上的物种脸（Canvas）；缺 Path2D 或画失败一律回 false，调用方回落 emoji */
    function drawSpecies(ctx, cx, cy, size, key) {
        if (!enabled() || !ctx || typeof Path2D !== "function") return false;
        const sp = SPECIES[key];
        if (!sp) return false;
        try {
            const k = Math.max(12, size) / 24;
            ctx.save();
            const a0 = typeof ctx.globalAlpha === "number" ? ctx.globalAlpha : 1;
            ctx.translate(cx - (24 * k) / 2, cy - (24 * k) / 2);
            ctx.scale(k, k);
            discCanvas(ctx, a0);
            layersCanvas(ctx, sp, a0);
            glintsCanvas(ctx, sp, a0);
            ctx.restore();
            return true;
        } catch (err) {
            try { ctx.restore(); } catch (e2) { /* 画布已不可用 */ }
            return false;
        }
    }

    /* 取某一姿态的图层：v 是变体序号（0~2），越界/非整数一律回落到 0；v === JUV 取幼体档 */
    function layersAt(sp, v) {
        if (v === JUV && sp.juvenile) return sp.juvenile;
        const arr = sp.variants;
        if (!arr || !arr.length) return sp;
        return arr[Number.isInteger(v) && v >= 0 && v < arr.length ? v : 0];
    }

    /* 带姿态的物种脸（DOM）；v=0 时与 speciesSvg 逐字符相同 */
    function speciesSvgAt(key, px, v) {
        if (!enabled()) return "";
        const sp = SPECIES[key];
        if (!sp) return "";
        const s = px || 28;
        const L = layersAt(sp, v);
        return `<svg class="beast-face" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">`
            + `<circle cx="12" cy="12" r="11.2" fill="${PAPER}" stroke="${INK}" stroke-width="1.2"/>`
            + DISC_SHADE_SVG
            + `<circle cx="12" cy="12" r="9.6" fill="none" stroke="${BRONZE}" stroke-width="0.6"/>`
            + DISC_LIGHT_SVG
            + layersSvg(L, L.tone)
            + glintsSvg(L)
            + `</svg>`;
    }

    /* 带姿态的物种脸（Canvas）：r 是**半径**（盘径 2r），与 drawSpecies 的 size（盘径）不是一回事；
       缺 Path2D 或画失败一律回 false，调用方回落 emoji */
    function drawSpeciesAt(ctx, key, x, y, r, v) {
        if (!enabled() || !ctx || typeof Path2D !== "function") return false;
        const sp = SPECIES[key];
        if (!sp) return false;
        try {
            const L = layersAt(sp, v);
            const k = Math.max(12, r * 2) / 24;
            ctx.save();
            const a0 = typeof ctx.globalAlpha === "number" ? ctx.globalAlpha : 1;
            ctx.translate(x - (24 * k) / 2, y - (24 * k) / 2);
            ctx.scale(k, k);
            discCanvas(ctx, a0);
            layersCanvas(ctx, L, a0, L.tone);
            glintsCanvas(ctx, L, a0);
            ctx.restore();
            return true;
        } catch (err) {
            try { ctx.restore(); } catch (e2) { /* 画布已不可用 */ }
            return false;
        }
    }

    /* 实体 → 符号；认不出的 kind 一律回落到 emoji 链。
       界兽（beast）走 drawSpecies：一物种一形，认不出物种键时同样回落 emoji。 */
    function pick(e) {
        if (!e || e.kind === "enemy" || e.kind === "buried" || e.kind === "beast") return null;
        if (e.kind === "npc") return MARK.npc;
        if (e.kind === "item") return MARK.item;
        if (e.kind === "carve") return MARK.carve;
        return MARK[e.kind] || null;
    }

    /* 画一个符号；成功返回 true，画不了返回 false（调用方回落 emoji） */
    function draw(ctx, e, cx, cy, size, zid) {
        if (!enabled() || !ctx) return false;
        if (e && e.kind === "beast") return drawSpecies(ctx, cx, cy, Math.max(16, size * 1.45), e.beast || e.key);
        const fn = pick(e);
        if (!fn) return false;
        try {
            ctx.save();
            fn(ctx, cx, cy, Math.max(12, size * 1.15), e, zid);
            ctx.restore();
            return true;
        } catch (err) {
            try { ctx.restore(); } catch (e2) { /* 画布已不可用 */ }
            return false;
        }
    }

    /* ---------- 生肖印章：图鉴/章节/名册里顶替 emoji 的小圆章 ---------- */
    let ICON_INDEX = null;
    function zodiacData(zid) {
        const Z = (root.SvgTemplates && root.SvgTemplates.ZODIAC) || null;
        if (!Z) return null;
        if (!ICON_INDEX) {
            ICON_INDEX = {};
            Object.keys(Z).forEach((ch) => { if (Z[ch] && Z[ch].icon) ICON_INDEX[Z[ch].icon] = Z[ch]; });
        }
        return ICON_INDEX[zid] || Z[zid] || (zid === "chicken" ? Z["鸡"] : null) || null;
    }

    function seal(zid, px) {
        if (!enabled()) return "";
        const zd = zodiacData(zid);
        if (!zd || !zd.silhouette) return "";
        const s = px || 18;
        return `<svg class="zodiac-seal" width="${s}" height="${s}" viewBox="0 0 100 100" aria-hidden="true" focusable="false">`
            + `<circle cx="50" cy="50" r="45" fill="${PAPER}" stroke="${INK}" stroke-width="5"/>`
            + `<circle cx="50" cy="50" r="38" fill="none" stroke="${BRONZE}" stroke-width="2.4"/>`
            + `<path d="${zd.silhouette}" fill="${INK}" opacity="0.86" transform="translate(50 54) scale(1.12) translate(-50 -27)"/>`
            + `</svg>`;
    }

    /* =========================================================
     * 四期：偶发景象（OMENS）
     *
     * 天气（scenery.drawWeather）是整张地图一致、持续的一层；这里是**局部、偶发、短时**的
     * 景象：出现在某几格附近，有生命周期（出现 → 盛 → 消散），几秒后自己没了。
     *
     * 确定性：哪里出现、什么时候出现、画成什么样，全是 (格坐标, ts) 的纯函数——同一 (格, ts)
     * 两次画出来一模一样。不用随机数、不落盘、不读存档、不碰玩法判定。
     * 排期用「每景一个固定时段」：slot = floor(ts / period)，只在时段的前 life 毫秒里活着；
     * 哪一格轮到由 hash(格, salt + slot) < density 决定，于是同一格不同时段换景、
     * 同一时段换一批格。跨格漂移（飞鸟、流星、纸钱）的位置也只是 (格, ts) 的函数。
     *
     * 配额：同一屏同时最多 OMEN_CAP 个（按 hash 名次取前几名），别刷屏；frame.omenCap 可覆盖。
     *
     * 减动效：只认 frame.reduceMotion（缺省 false），不擅自读全局开关或系统偏好。为 true 时
     * 生命周期照旧按 ts 起落，但每一帧都定格在生命周期 0.45 那一格（不漂移、不闪烁、不淡入淡出）
     * ——画的是「定格的一帧」，不是「什么都没有」。
     *
     * 层次：整层压淡（≤ 0.82）+ 细墨线，调用方应把它画在实体下层，别盖住字形与地形。
     * ========================================================= */

    const OMEN_CAP = 6;                          /* 同屏上限 */
    const OMEN_BOX = 24;                         /* 一格 = 24 个单位，与 props 的 BOX 同一口径 */
    const OMEN_ALPHA = 0.82;                     /* 整层压淡：景象不许盖住实体字形与地形 */
    const OMEN_STILL = 0.45;                     /* 减动效定格在生命周期的哪一格 */
    const OMEN_VIEW_W = 20, OMEN_VIEW_H = 15;    /* frame 没给视野矩形时的兜底分屏 */

    /* 确定性哈希：与 scenery.js / props.js 同一口径（x、y、salt 三个整数进，0..1 出） */
    function hash(x, y, salt) {
        let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(salt | 0, 1442695041);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    /* 细墨线：圆头圆角，线宽以「格内单位」计 */
    function omenInk(ctx, w) {
        ctx.strokeStyle = INK;
        ctx.lineWidth = w;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
    }
    /* 压淡：调用方的 globalAlpha × 生命周期包络 × 画法自己的深浅 */
    function omenFade(ctx, e, k) {
        ctx.globalAlpha = e.base * e.a * k;
    }
    /* 生命周期包络：出现（fin）→ 盛（1）→ 消散（fout） */
    function omenEnvelope(u, fin, fout) {
        if (!(u > 0) || !(u < 1)) return 0;
        if (u < fin) { const k = u / fin; return k * k * (3 - 2 * k); }
        if (u > 1 - fout) { const k = (1 - u) / fout; return k * k * (3 - 2 * k); }
        return 1;
    }

    /* ---------- 12 种偶发景象 ----------
       period 时段长（毫秒）、life 活多久（毫秒，< period）、density 这一格里轮到它的概率、
       salt 参与排期哈希、fin / fout 出现与消散各占多少、reach 漂移多远（格）。
       画法签名统一是 paint(ctx, e)：e.u 生命周期进度 0..1、e.t 出现后经过的毫秒、
       e.v / e.v2 / e.v3 这一格的三个哈希、e.a 包络、e.base 调用方的 globalAlpha。
       坐标以格心为原点、一格 24 个单位；颜色只取 COLORS 那九色，浅色靠 globalAlpha 压淡。 */
    const OMENS = {
        /* 萤火群：几点淡藤黄 + 一根细墨线当翅——是纸上点出来的，不是发光 */
        fireflies: {
            label: "萤火群", period: 24000, life: 6000, density: 0.004, salt: 1101, fin: 0.25, fout: 0.35, reach: 1.1,
            paint(ctx, e) {
                for (let i = 0; i < 6; i++) {
                    const h1 = hash(i, e.cx, 3001), h2 = hash(i, e.cy, 3002);
                    const ang = h1 * 6.283 + e.t / (900 + h2 * 700);
                    const rad = 3 + h2 * 6.5;
                    const x = Math.cos(ang) * rad;
                    const y = Math.sin(ang * 1.3) * rad * 0.72 - 1.5;
                    /* 一只只先后亮起来 */
                    const show = Math.max(0, Math.min(1, (e.u - i * 0.05) / 0.15));
                    if (show <= 0) continue;
                    omenFade(ctx, e, show * (0.55 + 0.3 * (0.5 + 0.5 * Math.sin(e.t / 420 + i * 1.9))));
                    dot(ctx, x, y, 1.25, GAMBOGE);
                    omenFade(ctx, e, show * 0.5);
                    omenInk(ctx, 0.45);
                    ctx.beginPath();
                    ctx.moveTo(x - 2, y - 1.9); ctx.lineTo(x + 0.4, y - 0.5);
                    ctx.stroke();
                }
            }
        },
        /* 流星划过：三道由长到短的细墨线当尾，石青小点当头，一路斜着划过 */
        meteor: {
            label: "流星划过", period: 21000, life: 1600, density: 0.012, salt: 1102, fin: 0.08, fout: 0.3, reach: 1.8,
            paint(ctx, e) {
                const dir = e.v < 0.5 ? 1 : -1;
                const x = dir * (-13 + 26 * e.u), y = -9 + 15 * e.u;
                const len = 9 + 4 * e.v2;
                const dx = dir * len * 0.86, dy = len * 0.5;
                omenFade(ctx, e, 0.7); omenInk(ctx, 0.55);
                ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - dx, y - dy); ctx.stroke();
                omenFade(ctx, e, 0.42); omenInk(ctx, 0.38);
                ctx.beginPath();
                ctx.moveTo(x - dx * 0.2, y - dy * 0.2 + 1.3); ctx.lineTo(x - dx * 0.72, y - dy * 0.72 + 1.3);
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(x - dx * 0.2, y - dy * 0.2 - 1.3); ctx.lineTo(x - dx * 0.55, y - dy * 0.55 - 1.3);
                ctx.stroke();
                omenFade(ctx, e, 0.8);
                dot(ctx, x, y, 1.15, AZURITE);
                omenFade(ctx, e, 0.7);
                dot(ctx, x + dir * 0.35, y - 0.2, 0.5, PAPER);
            }
        },
        /* 落花旋：五瓣朱砂小花绕着圈往外旋 */
        petals: {
            label: "落花旋", period: 26000, life: 7000, density: 0.004, salt: 1103, fin: 0.2, fout: 0.35, reach: 1.2,
            paint(ctx, e) {
                for (let i = 0; i < 5; i++) {
                    const a0 = i / 5 * 6.283 + e.t / 700;
                    const rad = 2.5 + 6.5 * e.u + (i % 2) * 1.2;
                    const x = Math.cos(a0) * rad;
                    const y = Math.sin(a0) * rad * 0.7 + (e.u - 0.5) * 5;
                    ctx.save();
                    ctx.translate(x, y);
                    ctx.rotate(a0 + e.t / 500);
                    omenFade(ctx, e, 0.62);
                    ctx.beginPath();
                    ctx.moveTo(0, -1.9);
                    ctx.quadraticCurveTo(1.5, 0, 0, 1.9);
                    ctx.quadraticCurveTo(-1.5, 0, 0, -1.9);
                    ctx.fillStyle = CINNABAR; ctx.fill();
                    omenFade(ctx, e, 0.5); omenInk(ctx, 0.36); ctx.stroke();
                    ctx.restore();
                }
            }
        },
        /* 飞鸟掠过：三只「人」字小鸟排成一线横着飞过，翅上下扇 */
        birds: {
            label: "飞鸟掠过", period: 19000, life: 2600, density: 0.007, salt: 1104, fin: 0.12, fout: 0.25, reach: 2.2,
            paint(ctx, e) {
                const dir = e.v < 0.5 ? 1 : -1;
                const span = 30;
                const bx = dir * (-span / 2 + span * e.u);
                const by = -3 + Math.sin(e.t / 520) * 1.1;
                [[0, 0, 1], [-4.4, -2.5, 0.82], [-4.4, 2.7, 0.82]].forEach((b, i) => {
                    const x = bx + dir * b[0], y = by + b[1], k = b[2];
                    const flap = Math.sin(e.t / 210 + i * 1.3);
                    const wing = 2.7 * k, lift = flap * 1.2 * k;
                    omenFade(ctx, e, 0.85);
                    omenInk(ctx, 0.5 * k);
                    ctx.beginPath();
                    ctx.moveTo(x - wing, y - lift);
                    ctx.quadraticCurveTo(x - wing * 0.4, y - 1.1 * k - lift * 0.4, x, y);
                    ctx.quadraticCurveTo(x + wing * 0.4, y - 1.1 * k - lift * 0.4, x + wing, y - lift);
                    ctx.stroke();
                });
            }
        },
        /* 灵光乍现：四长四短的墨线芒 + 一点石青——是笔锋扫出来的，不是光晕 */
        glint: {
            label: "灵光乍现", period: 17000, life: 2200, density: 0.008, salt: 1105, fin: 0.15, fout: 0.4, reach: 0.6,
            paint(ctx, e) {
                const grow = Math.min(1, e.u / 0.35);
                const r1 = 1.2 + 4.6 * grow, r0 = 0.9 + 1.2 * grow;
                omenFade(ctx, e, 0.8); omenInk(ctx, 0.5);
                for (let i = 0; i < 4; i++) {
                    const a = i * 1.5708, c = Math.cos(a), s = Math.sin(a);
                    ctx.beginPath(); ctx.moveTo(c * r0, s * r0); ctx.lineTo(c * r1, s * r1); ctx.stroke();
                }
                omenFade(ctx, e, 0.5); omenInk(ctx, 0.36);
                for (let i = 0; i < 4; i++) {
                    const a = i * 1.5708 + 0.7854, c = Math.cos(a), s = Math.sin(a);
                    ctx.beginPath(); ctx.moveTo(c * r0 * 0.8, s * r0 * 0.8); ctx.lineTo(c * r1 * 0.55, s * r1 * 0.55); ctx.stroke();
                }
                omenFade(ctx, e, 0.75);
                dot(ctx, 0, 0, 0.9, AZURITE);
            }
        },
        /* 雾涌：三道淡石青的雾带鼓起来又慢慢散，各压一道底边——留白在宣纸上看不见，雾得用淡墨青 */
        mist: {
            label: "雾涌", period: 30000, life: 9000, density: 0.003, salt: 1106, fin: 0.3, fout: 0.4, reach: 1.2,
            paint(ctx, e) {
                const swell = Math.sin(Math.min(1, e.u / 0.6) * 1.5708);
                [[-3, -2.5, 9.5, 2.4], [2.5, 0.6, 8.5, 2.1], [-1.5, 3.4, 7.5, 1.8]].forEach((b, i) => {
                    const drift = Math.sin(e.t / (1500 + i * 400) + i) * 1.6;
                    const cx = b[0] + drift, y = b[1], rx = b[2], ry = b[3];
                    omenFade(ctx, e, 0.2 + 0.07 * i);
                    ctx.fillStyle = SLATE;
                    ctx.beginPath();
                    ctx.ellipse(cx, y, Math.max(0.5, rx * (0.55 + 0.45 * swell)), Math.max(0.5, ry * (0.6 + 0.4 * swell)), 0, 0, 6.283);
                    ctx.fill();
                    omenFade(ctx, e, 0.42);
                    omenInk(ctx, 0.34);
                    ctx.beginPath();
                    ctx.moveTo(cx - rx * 0.5, y + ry * 0.75);
                    ctx.quadraticCurveTo(cx, y + ry * 1.25, cx + rx * 0.5, y + ry * 0.75);
                    ctx.strokeStyle = SLATE;
                    ctx.stroke();
                });
            }
        },
        /* 霜花绽：六臂石青细线带着倒刺往外长，长足了就淡掉 */
        frost: {
            label: "霜花绽", period: 25000, life: 5000, density: 0.005, salt: 1107, fin: 0.12, fout: 0.45, reach: 0.7,
            paint(ctx, e) {
                const grow = Math.min(1, e.u / 0.5);
                const R = 1.5 + 6.5 * grow;
                omenFade(ctx, e, 0.75);
                ctx.strokeStyle = AZURITE; ctx.lineWidth = 0.45; ctx.lineCap = "round"; ctx.lineJoin = "round";
                for (let i = 0; i < 6; i++) {
                    const a = i * 1.0472 + 0.26, c = Math.cos(a), s = Math.sin(a);
                    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(c * R, s * R); ctx.stroke();
                    [0.45, 0.75].forEach((k) => {
                        const bx = c * R * k, by = s * R * k, bl = R * 0.22;
                        ctx.beginPath();
                        ctx.moveTo(bx + Math.cos(a + 1.0) * bl, by + Math.sin(a + 1.0) * bl);
                        ctx.lineTo(bx, by);
                        ctx.lineTo(bx + Math.cos(a - 1.0) * bl, by + Math.sin(a - 1.0) * bl);
                        ctx.stroke();
                    });
                }
                omenFade(ctx, e, 0.7);
                dot(ctx, 0, 0, 0.8, INK);
            }
        },
        /* 水汽升腾：三道石青的竖向波纹往上长，顶上顶一点留白 */
        steam: {
            label: "水汽升腾", period: 20000, life: 4200, density: 0.005, salt: 1108, fin: 0.25, fout: 0.4, reach: 0.9,
            paint(ctx, e) {
                const rise = Math.min(1, e.u / 0.7);
                [-4.2, 0, 4.2].forEach((x0, i) => {
                    const h = (6 + i * 1.5) * (0.35 + 0.65 * rise);
                    const y0 = 6.5 - i * 0.6;
                    omenFade(ctx, e, 0.55);
                    ctx.strokeStyle = SLATE; ctx.lineWidth = 0.5; ctx.lineCap = "round"; ctx.lineJoin = "round";
                    ctx.beginPath();
                    ctx.moveTo(x0, y0);
                    for (let k = 1; k <= 6; k++) {
                        const f = k / 6;
                        ctx.lineTo(x0 + Math.sin(f * 3.6 + e.t / 380 + i * 1.7) * 1.5 * f, y0 - h * f);
                    }
                    ctx.stroke();
                    omenFade(ctx, e, 0.4);
                    dot(ctx, x0 + Math.sin(3.6 + e.t / 380 + i * 1.7) * 1.5, y0 - h - 0.8, 0.7, SLATE);
                });
            }
        },
        /* 落叶卷：三片赭叶石绿叶打着滚被风卷过去 */
        leaf: {
            label: "落叶卷", period: 23000, life: 5200, density: 0.0045, salt: 1109, fin: 0.15, fout: 0.3, reach: 1.4,
            paint(ctx, e) {
                for (let i = 0; i < 3; i++) {
                    const h = hash(i, e.cx, 3101);
                    const ph = e.u * 6.283 * (0.8 + h * 0.6) + h * 6.283;
                    const x = -7 + 14 * e.u + (i - 1) * 2.6 + Math.sin(ph) * 1.4;
                    const y = -5 + 9 * e.u + Math.cos(ph * 0.7) * 1.6 - i * 1.2;
                    ctx.save();
                    ctx.translate(x, y);
                    ctx.rotate(ph);
                    omenFade(ctx, e, 0.7);
                    ctx.beginPath();
                    ctx.moveTo(-2.6, 0);
                    ctx.quadraticCurveTo(0, -2.1, 2.6, 0);
                    ctx.quadraticCurveTo(0, 2.1, -2.6, 0);
                    ctx.fillStyle = i === 1 ? MALACHITE : OCHRE; ctx.fill();
                    omenFade(ctx, e, 0.6); omenInk(ctx, 0.36); ctx.stroke();
                    ctx.beginPath(); ctx.moveTo(-2.3, 0); ctx.lineTo(2.3, 0); ctx.stroke();
                    ctx.restore();
                }
            }
        },
        /* 蛛网颤：结在格角的四辐三环墨线网，被风吹得微微发颤，网上一枚墨点 */
        web: {
            label: "蛛网颤", period: 27000, life: 4800, density: 0.006, salt: 1110, fin: 0.2, fout: 0.3, reach: 0.9,
            paint(ctx, e) {
                const ox = -8, oy = -8, R = 9.5;
                const trem = Math.sin(e.t / 160) * 0.35;
                const angs = [0.12, 0.72, 1.32, 1.92];
                const at = (i) => angs[i] + trem * (i % 2 ? 0.4 : -0.4);
                omenFade(ctx, e, 0.62); omenInk(ctx, 0.34);
                for (let i = 0; i < angs.length; i++) {
                    ctx.beginPath(); ctx.moveTo(ox, oy);
                    ctx.lineTo(ox + Math.cos(at(i)) * R, oy + Math.sin(at(i)) * R);
                    ctx.stroke();
                }
                [0.35, 0.62, 0.9].forEach((k) => {
                    ctx.beginPath();
                    for (let i = 0; i < angs.length; i++) {
                        const px = ox + Math.cos(at(i)) * R * k, py = oy + Math.sin(at(i)) * R * k;
                        if (i === 0) { ctx.moveTo(px, py); continue; }
                        const qx = ox + Math.cos(at(i - 1)) * R * k, qy = oy + Math.sin(at(i - 1)) * R * k;
                        ctx.quadraticCurveTo((px + qx) / 2 + (ox - (px + qx) / 2) * 0.22,
                            (py + qy) / 2 + (oy - (py + qy) / 2) * 0.22, px, py);
                    }
                    ctx.stroke();
                });
                omenFade(ctx, e, 0.8);
                dot(ctx, ox + 3.4 + trem, oy + 3.4, 0.85, INK);
            }
        },
        /* 孢子飘散：一把石绿赭色的小点从中心往外散，各拖一根细墨线 */
        spore: {
            label: "孢子飘散", period: 22000, life: 5600, density: 0.004, salt: 1111, fin: 0.15, fout: 0.45, reach: 1.2,
            paint(ctx, e) {
                for (let i = 0; i < 9; i++) {
                    const h = hash(i, e.cx, 3201), h2 = hash(i, e.cy, 3202);
                    const a = h * 6.283;
                    const rad = (1.5 + 7.5 * e.u) * (0.55 + 0.6 * h2);
                    const x = Math.cos(a) * rad, y = Math.sin(a) * rad * 0.8 - 2 * e.u;
                    omenFade(ctx, e, 0.7);
                    dot(ctx, x, y, 0.62 + h2 * 0.4, i % 3 === 0 ? OCHRE : MALACHITE);
                    omenFade(ctx, e, 0.45); omenInk(ctx, 0.3);
                    ctx.beginPath(); ctx.moveTo(x, y);
                    ctx.lineTo(x - Math.cos(a) * 1.5, y - Math.sin(a) * 1.2);
                    ctx.stroke();
                }
            }
        },
        /* 纸钱飞：三枚圆钱方孔的纸钱打着转往下飘 */
        joss: {
            label: "纸钱飞", period: 28000, life: 6200, density: 0.005, salt: 1112, fin: 0.15, fout: 0.35, reach: 1.5,
            paint(ctx, e) {
                for (let i = 0; i < 3; i++) {
                    const h = hash(i, e.cx, 3301);
                    const x = -6 + 12 * e.u * (0.6 + 0.4 * h) + (i - 1) * 3.2 + Math.sin(e.t / 420 + i * 2) * 1.2;
                    const y = -7 + 13 * e.u + Math.cos(e.t / 510 + i) * 1.1;
                    ctx.save();
                    ctx.translate(x, y);
                    ctx.rotate(e.t / 600 + i * 1.1);
                    omenFade(ctx, e, 0.78);
                    ctx.beginPath(); ctx.arc(0, 0, 2.5, 0, 6.283);
                    ctx.fillStyle = PAPER; ctx.fill();
                    omenFade(ctx, e, 0.75); omenInk(ctx, 0.4); ctx.stroke();
                    /* 方孔：纸钱就是「圆钱方孔」 */
                    omenFade(ctx, e, 0.6);
                    ctx.beginPath(); ctx.rect(-0.8, -0.8, 1.6, 1.6);
                    ctx.fillStyle = INK; ctx.fill();
                    ctx.restore();
                }
            }
        }
    };

    const OMEN_KINDS = Object.keys(OMENS);

    /* 这一格此刻有没有这一景：有就给出生命周期进度，没有回 null（纯函数，不看 frame） */
    function omenAt(kind, x, y, ts) {
        const o = OMENS[kind];
        if (!o) return null;
        const t = Number(ts) || 0;
        const slot = Math.floor(t / o.period);
        const lt = t - slot * o.period;
        if (!(lt >= 0) || !(lt < o.life)) return null;
        if (!(hash(x, y, o.salt + slot * 37) < o.density)) return null;
        return { u: lt / o.life, t: lt, life: o.life };
    }

    /* 视野矩形：frame 给了就用它（那是真画布），没给就按 20×15 的固定分屏兜底 */
    function omenSpan(frame, x, y) {
        const f = frame || {};
        const x0 = Number(f.x0), x1 = Number(f.x1), y0 = Number(f.y0), y1 = Number(f.y1);
        if (Number.isFinite(x0) && Number.isFinite(x1) && Number.isFinite(y0) && Number.isFinite(y1) && x1 >= x0 && y1 >= y0) {
            return { x0: Math.floor(x0), y0: Math.floor(y0), x1: Math.floor(x1), y1: Math.floor(y1), view: true };
        }
        const bx = Math.floor(x / OMEN_VIEW_W), by = Math.floor(y / OMEN_VIEW_H);
        return {
            x0: bx * OMEN_VIEW_W, y0: by * OMEN_VIEW_H,
            x1: bx * OMEN_VIEW_W + OMEN_VIEW_W - 1, y1: by * OMEN_VIEW_H + OMEN_VIEW_H - 1,
            view: false
        };
    }

    function omenCap(frame) {
        const n = Number(frame && frame.omenCap);
        return n > 0 && Number.isFinite(n) ? Math.floor(n) : OMEN_CAP;
    }

    /* 同屏配额：把视野里此刻所有候选按 hash 名次排队，只留前 cap 个。
       结果按 (视野, ts, cap) 缓存一份——同一帧里每一格都要问一遍。 */
    let OMEN_PLAN = null;
    function omenPlan(frame, x, y, ts) {
        const span = omenSpan(frame, x, y);
        const cap = omenCap(frame);
        const t = Number(ts) || 0;
        const key = [span.x0, span.y0, span.x1, span.y1, cap, t].join(",");
        if (OMEN_PLAN && OMEN_PLAN.key === key) return OMEN_PLAN;
        const all = [];
        for (let cy = span.y0; cy <= span.y1; cy++) {
            for (let cx = span.x0; cx <= span.x1; cx++) {
                for (let i = 0; i < OMEN_KINDS.length; i++) {
                    const kind = OMEN_KINDS[i];
                    const st = omenAt(kind, cx, cy, t);
                    if (!st) continue;
                    all.push({ kind: kind, x: cx, y: cy, u: st.u, t: st.t, life: st.life, rank: hash(cx, cy, 977 + i) });
                }
            }
        }
        all.sort((a, b) => (a.rank - b.rank) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || (a.y - b.y) || (a.x - b.x));
        const kept = all.length > cap ? all.slice(0, cap) : all;
        const index = new Map();
        kept.forEach((o) => {
            const k = o.x + "," + o.y;
            if (!index.has(k)) index.set(k, []);
            index.get(k).push(o);
        });
        OMEN_PLAN = { key: key, span: span, list: kept, index: index };
        return OMEN_PLAN;
    }

    /* 这一格此刻该画哪些景象（调用方遍历即可）；关掉开关回空数组 */
    function omensAt(frame, x, y, ts) {
        if (!enabled() || !frame || typeof frame !== "object") return [];
        const cx = Math.round(Number(x)), cy = Math.round(Number(y));
        if (!Number.isFinite(cx) || !Number.isFinite(cy)) return [];
        const hit = omenPlan(frame, cx, cy, ts).index.get(cx + "," + cy);
        return hit ? hit.map((o) => o.kind) : [];
    }

    /* 画单个景象。kind 未知、开关关掉、frame 没给格子尺寸、这一格此刻没排到这一景、
       或被同屏配额压掉——一律回 false，一笔不画。px / py 是这一格左上角的画布坐标。 */
    function drawOmen(ctx, frame, kind, px, py, ts) {
        if (!ctx || !frame || !enabled()) return false;
        if (typeof kind !== "string" || !Object.prototype.hasOwnProperty.call(OMENS, kind)) return false;
        const tile = Number(frame.tile);
        if (!(tile > 0) || !Number.isFinite(px) || !Number.isFinite(py)) return false;
        const ox = Number(frame.ox) || 0, oy = Number(frame.oy) || 0;
        const cx = Math.round((px - ox) / tile), cy = Math.round((py - oy) / tile);
        const plan = omenPlan(frame, cx, cy, ts);
        const hit = plan.index.get(cx + "," + cy);
        const entry = hit && hit.filter((o) => o.kind === kind)[0];
        if (!entry) return false;
        const o = OMENS[kind];
        /* 减动效：生命周期照旧起落，但每一帧都定格在 0.45 那一格——不漂移、不闪烁、不淡入淡出 */
        const still = frame.reduceMotion === true;
        try {
            ctx.save();
            const a0 = typeof ctx.globalAlpha === "number" ? ctx.globalAlpha : 1;
            if (plan.span.view) {
                /* 景象可以跨格漂移，但不许越出画布 */
                ctx.beginPath();
                ctx.rect(plan.span.x0 * tile + ox, plan.span.y0 * tile + oy,
                    (plan.span.x1 - plan.span.x0 + 1) * tile, (plan.span.y1 - plan.span.y0 + 1) * tile);
                ctx.clip();
            }
            ctx.translate(px + tile / 2, py + tile / 2);
            ctx.scale(tile / OMEN_BOX, tile / OMEN_BOX);
            o.paint(ctx, {
                kind: kind, cx: cx, cy: cy,
                u: still ? OMEN_STILL : entry.u,
                t: still ? entry.life * OMEN_STILL : entry.t,
                life: entry.life,
                a: (still ? 1 : omenEnvelope(entry.u, o.fin, o.fout)) * OMEN_ALPHA,
                base: a0,
                v: hash(cx, cy, o.salt + 11), v2: hash(cx, cy, o.salt + 23), v3: hash(cx, cy, o.salt + 37)
            });
            ctx.restore();
            return true;
        } catch (err) {
            try { ctx.restore(); } catch (e2) { /* 画布已不可用 */ }
            return false;
        }
    }

    root.MapMarks = { draw, seal, speciesSvg, drawSpecies, enabled, MARK, SPECIES, JUV, speciesSvgAt, drawSpeciesAt, COLORS: { INK, PAPER, CINNABAR, AZURITE, MALACHITE, GAMBOGE, BRONZE, OCHRE, SLATE }, OMENS, OMEN_KINDS, OMEN_CAP, drawOmen, omensAt };
})(typeof window !== "undefined" ? window : globalThis);
