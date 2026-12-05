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
        return !(root.uiOpts && root.uiOpts.mapMarks === false);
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

    /* ---------- 符号：每个都画在以 (cx,cy) 为心、s 为高的格子里 ---------- */
    const MARK = {
        /* 村民：交领长袍 + 发髻；袍上压一枚本界生肖剪影（Path2D 现读 svg-templates 的剪影），
           罗盘匠不压生肖、改压一枚罗盘——他不是这一界的村民 */
        npc(ctx, cx, cy, s, e, zid) {
            const w = s * 0.34;
            poly(ctx, [[cx - w * 0.62, cy - s * 0.02], [cx + w * 0.62, cy - s * 0.02],
                [cx + w, cy + s * 0.44], [cx - w, cy + s * 0.44]]);
            ctx.fillStyle = GAMBOGE; ctx.fill(); pen(ctx, s); ctx.stroke();
            /* 交领 + 腰带 */
            ctx.beginPath();
            ctx.moveTo(cx - w * 0.3, cy - s * 0.02); ctx.lineTo(cx, cy + s * 0.14);
            ctx.lineTo(cx + w * 0.3, cy - s * 0.02);
            pen(ctx, s, 0.04); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx - w * 0.86, cy + s * 0.2); ctx.lineTo(cx + w * 0.86, cy + s * 0.2);
            ctx.strokeStyle = CINNABAR; ctx.lineWidth = s * 0.06; ctx.stroke();
            /* 头 + 发髻 */
            dot(ctx, cx, cy - s * 0.24, s * 0.2, PAPER); pen(ctx, s); ctx.stroke();
            dot(ctx, cx, cy - s * 0.46, s * 0.085, INK);
            dot(ctx, cx - s * 0.07, cy - s * 0.25, s * 0.026, INK);
            dot(ctx, cx + s * 0.07, cy - s * 0.25, s * 0.026, INK);
            if (e && e.giver === "compass") {
                dot(ctx, cx, cy + s * 0.3, s * 0.1, PAPER); pen(ctx, s, 0.04); ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(cx, cy + s * 0.22); ctx.lineTo(cx, cy + s * 0.38);
                ctx.strokeStyle = AZURITE; ctx.lineWidth = s * 0.05; ctx.stroke();
            } else {
                const zd = zodiacData(zid);
                if (zd && zd.silhouette && typeof Path2D === "function") {
                    ctx.save();
                    ctx.translate(cx, cy + s * 0.3);
                    ctx.scale(s * 0.0052, s * 0.0052);
                    ctx.translate(-50, -27);
                    ctx.fillStyle = INK;
                    ctx.globalAlpha *= 0.72;
                    ctx.fill(new Path2D(zd.silhouette));
                    ctx.restore();
                }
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

    /* ---------- 界兽物种脸：18 枚，纸盘 + 墨线剪影，与敌人/卡面同一套笔法 ----------
       界兽的脸是物种（图鉴里一只只点名），所以这里不是"一个通用剪影"，
       而是**一物种一形**：獐有角、鹜有扁喙、鲀带刺、蟹举钳、枭有耳羽……认不出物种时回落到 emoji。 */
    const SPECIES = {
        deer: {
            fill: "M8.5 21 L8.5 13.5 Q8.5 9.5 12 9.5 Q15.5 9.5 15.5 13.5 L15.5 21 Z M8.5 11.5 L5.8 10 L8.5 13.2 Z M15.5 11.5 L18.2 10 L15.5 13.2 Z",
            line: "M10.5 9.5 L8.5 4.5 M10.5 9.5 L12 6 M8.8 6.8 L6.8 5.6 M13.5 9.5 L15.5 4.5 M13.5 9.5 L12 6 M15.2 6.8 L17.2 5.6",
            dot: "M11.1 13.6 a0.9 0.9 0 1 0 1.8 0 a0.9 0.9 0 1 0 -1.8 0 Z", dotColor: PAPER
        },
        duck: {
            fill: "M3.4 9.5 a2.6 2.6 0 1 0 5.2 0 a2.6 2.6 0 1 0 -5.2 0 Z M6.5 11.5 Q4 14 5 17 Q7 20 13 20 Q19 20 20.5 15.5 Q18 16.5 15 16.5 Q10 16.5 9 13 Z",
            acc: "M3.6 9.1 L1.2 10 L3.6 10.9 Z", accColor: GAMBOGE,
            dot: "M5 9 a0.6 0.6 0 1 0 1.2 0 a0.6 0.6 0 1 0 -1.2 0 Z", dotColor: PAPER
        },
        fish: {
            fill: "M3 12 Q7 7.5 13 8 Q17 8.5 19 12 Q17 15.5 13 16 Q7 16.5 3 12 Z M19 12 L22.5 8.5 L21.5 12 L22.5 15.5 Z",
            line: "M9 9.6 Q10 12 9 14.4",
            dot: "M5.6 11.2 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z", dotColor: PAPER
        },
        bass: {
            fill: "M3 12.5 Q7 8.5 13 9 Q17 9.5 19 12.5 Q17 15.5 13 16 Q7 16.5 3 12.5 Z M19 12.5 L22.5 9.5 L21.5 12.5 L22.5 15.5 Z M7 9.2 L8.5 6.5 L10 8.8 L11.5 6.8 L13 9 Z",
            accLine: "M10 10 L10.3 14.6 M12.2 9.6 L12.5 15 M14.4 10 L14.6 14.4", accLineColor: MALACHITE,
            dot: "M5.4 11.8 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z", dotColor: PAPER
        },
        puffer: {
            fill: "M6.5 12 a5.5 5.5 0 1 0 11 0 a5.5 5.5 0 1 0 -11 0 Z M17 12 L20.5 10 L20.5 14 Z",
            line: "M12 6.5 L12 4.6 M12 17.5 L12 19.4 M6.5 12 L4.6 12 M8.1 8.1 L6.7 6.7 M15.9 15.9 L17.3 17.3 M15.9 8.1 L17.3 6.7 M8.1 15.9 L6.7 17.3",
            dot: "M9.2 10.8 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z", dotColor: PAPER
        },
        crab: {
            fill: "M5 12 Q5 8.5 12 8.5 Q19 8.5 19 12 Q19 15.5 12 15.5 Q5 15.5 5 12 Z M5.5 9.5 L2.5 6.5 L4.5 5.5 L6.5 8 Z M18.5 9.5 L21.5 6.5 L19.5 5.5 L17.5 8 Z",
            line: "M7 15 L5.5 18.5 M9.5 15.6 L8.8 19.4 M14.5 15.6 L15.2 19.4 M17 15 L18.5 18.5",
            accLine: "M7.5 11 Q12 9.6 16.5 11", accLineColor: CINNABAR
        },
        turtle: {
            fill: "M4.5 13 Q5 7.5 12 7.5 Q19 7.5 19.5 13 Z M19.5 11.5 Q22.5 11 22.5 13 Q22.5 15 19.5 14.5 Z",
            line: "M7 13.5 L6.5 16.8 M10 13.8 L9.8 17.2 M14 13.8 L14.2 17.2 M17 13.5 L17.5 16.8",
            acc: "M9 12.2 L12 10.2 L15 12.2 L15 12.9 L9 12.9 Z", accColor: MALACHITE
        },
        badger: {
            fill: "M3 15 Q3 10 8 10 L15 10 Q19 10 19.5 13 L21 13.5 L21 15.5 L19 15.5 Q18.5 17.5 16 17.5 L6 17.5 Q3 17.5 3 15 Z",
            line: "M6 17.5 L6 19.5 M10 17.5 L10 19.5 M14 17.5 L14 19.5",
            accLine: "M16.2 10.8 L16.6 15.4 M18 11.2 L18.3 15", accLineColor: PAPER
        },
        fox: {
            fill: "M7 9 L9 5 L11.5 8.5 L12.5 8.5 L15 5 L17 9 Q17.5 14 12 17.5 Q6.5 14 7 9 Z",
            acc: "M15.5 16 Q20 15.5 21 10.5 Q18.5 12.5 16.5 13.5 Z", accColor: CINNABAR,
            dot: "M11.2 16 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z", dotColor: PAPER
        },
        toad: {
            fill: "M4 14 Q4 9 12 9 Q20 9 20 14 Q20 18 12 18 Q4 18 4 14 Z M5.2 9.5 a1.8 1.8 0 1 0 3.6 0 a1.8 1.8 0 1 0 -3.6 0 Z M15.2 9.5 a1.8 1.8 0 1 0 3.6 0 a1.8 1.8 0 1 0 -3.6 0 Z",
            line: "M7.5 14.5 Q12 16.5 16.5 14.5 M5 17.5 L3.5 19.5 M19 17.5 L20.5 19.5",
            dot: "M6.3 9.3 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z M16.3 9.3 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z", dotColor: PAPER
        },
        owl: {
            fill: "M6 8 L7.5 4.5 L10 7.2 Q12 6.8 14 7.2 L16.5 4.5 L18 8 Q19.5 12 18 16 Q16 19.5 12 19.5 Q8 19.5 6 16 Q4.5 12 6 8 Z",
            acc: "M7.3 11 a1.9 1.9 0 1 0 3.8 0 a1.9 1.9 0 1 0 -3.8 0 Z M12.9 11 a1.9 1.9 0 1 0 3.8 0 a1.9 1.9 0 1 0 -3.8 0 Z", accColor: PAPER,
            acc2: "M11.3 12.9 L12.7 12.9 L12 14.7 Z", acc2Color: GAMBOGE,
            dot: "M8.5 11 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z M14.1 11 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z"
        },
        eagle: {
            fill: "M5 16 Q4 9 10 7 Q15 5.5 18 9 L19.5 9.5 Q21 11 19.5 12.5 L18 12.5 Q18 16 14 18.5 Q9 20 5 16 Z",
            acc: "M18 9.3 Q21.5 10 20.2 13 L18.6 12.2 Q19.3 11 18 10.6 Z", accColor: GAMBOGE,
            line: "M7 12 Q10 13.5 13.5 12.5 M7.5 15 Q10.5 16.3 13.5 15.4",
            dot: "M13.4 9.6 a0.8 0.8 0 1 0 1.6 0 a0.8 0.8 0 1 0 -1.6 0 Z", dotColor: PAPER
        },
        cat: {
            fill: "M6 10 L6.5 5 L10 8 Q12 7.6 14 8 L17.5 5 L18 10 Q19 15 12 18 Q5 15 6 10 Z",
            line: "M7.5 13.5 L4 13 M7.5 15 L4.3 15.8 M16.5 13.5 L20 13 M16.5 15 L19.7 15.8",
            acc: "M8 11.6 a1 1 0 1 0 2 0 a1 1 0 1 0 -2 0 Z M14 11.6 a1 1 0 1 0 2 0 a1 1 0 1 0 -2 0 Z", accColor: MALACHITE,
            dot: "M8.5 11.6 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z M14.5 11.6 a0.5 0.5 0 1 0 1 0 a0.5 0.5 0 1 0 -1 0 Z"
        },
        parrot: {
            fill: "M7 12 Q7 7 12 7 Q16 7 16.5 10.5 L16.5 15 Q16 19 12.5 19.5 L11 22 L10 19 Q7 18 7 12 Z",
            line: "M10 7 L9 4 M12 6.8 L12.5 3.6 M14 7.2 L15.5 4.6",
            acc: "M9 11 Q12 10 13.5 13 Q12 16 9.5 15.5 Z", accColor: MALACHITE,
            acc2: "M16.3 9.5 Q19.5 10.5 18 13.5 L16.3 12.3 Z", acc2Color: GAMBOGE
        },
        hedgehog: {
            fill: "M4 15 Q4.5 9.5 11 9 Q17 8.5 19 12.5 L21.5 14.5 L19.5 15.5 Q17 18 11 18 Q4.5 18 4 15 Z",
            line: "M6 10 L5 7.5 M9 9.2 L8.6 6.4 M12 8.8 L12.4 6 M15 9.2 L16.2 6.8 M17.5 10.5 L19.2 8.8",
            dot: "M16.5 13.2 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z", dotColor: PAPER
        },
        scorpion: {
            fill: "M6 14.5 Q6 12 9 12 L14 12 Q16 12 16 14.5 Q16 17 13 17 L9 17 Q6 17 6 14.5 Z M6.5 12.5 L3.5 10 L5 8.5 L7.5 11 Z M6.5 15.5 L3.5 18 L5 19.5 L7.5 17 Z",
            line: "M16 14 Q19.5 14 19.5 10.5 Q19.5 8 17.5 8 Q16 8 16 9.5 L14.6 8.6 M8 17 L7.5 19.5 M10.5 17.2 L10.3 19.8 M13 17 L13.3 19.6",
            accLine: "M8.5 13.2 L14.5 13.2", accLineColor: CINNABAR
        },
        sparrow: {
            fill: "M6.5 13 Q6.5 8.5 11.5 8.5 Q16 8.5 16.5 12.5 Q17 16 13 17.5 Q8 18.5 6.5 13 Z M16.2 12.5 L20.5 10.5 L19.5 14 Z",
            acc: "M6.8 11.5 L4 12.3 L6.8 13.3 Z", accColor: GAMBOGE,
            line: "M10 12.5 Q12 14.5 14.5 13.5",
            dot: "M8.3 11 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z", dotColor: PAPER
        },
        squirrel: {
            fill: "M8 18 Q6.5 14 8.5 11 Q10 8.5 13 9 Q15.5 9.5 15.5 12.5 Q15.5 16 14 18 Z M10.5 9 L10 6 L12.5 8.2 Z",
            acc: "M14 17.5 Q20.5 18 20.5 11.5 Q20.5 7 16.5 7 Q14.5 7 14.5 9.5 Q17.5 9 17.8 11.8 Q18 15 14.5 15.5 Z", accColor: CINNABAR,
            dot: "M10.9 11.5 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0 Z", dotColor: PAPER
        }
    };

    /* 图鉴/名册里的物种脸（DOM）；开关关掉或认不出物种时返回空串，调用方回落 emoji */
    function speciesSvg(key, px) {
        if (!enabled()) return "";
        const sp = SPECIES[key];
        if (!sp) return "";
        const s = px || 28;
        return `<svg class="beast-face" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">`
            + `<circle cx="12" cy="12" r="11.2" fill="${PAPER}" stroke="${INK}" stroke-width="1.2"/>`
            + `<circle cx="12" cy="12" r="9.6" fill="none" stroke="${BRONZE}" stroke-width="0.6"/>`
            + (sp.fill ? `<path d="${sp.fill}" fill="${INK}"/>` : "")
            + (sp.line ? `<path d="${sp.line}" fill="none" stroke="${INK}" stroke-width="1.1" stroke-linecap="round"/>` : "")
            + (sp.acc ? `<path d="${sp.acc}" fill="${sp.accColor || PAPER}"/>` : "")
            + (sp.acc2 ? `<path d="${sp.acc2}" fill="${sp.acc2Color || PAPER}"/>` : "")
            + (sp.accLine ? `<path d="${sp.accLine}" fill="none" stroke="${sp.accLineColor || PAPER}" stroke-width="0.9" stroke-linecap="round"/>` : "")
            + (sp.dot ? `<path d="${sp.dot}" fill="${sp.dotColor || INK}"/>` : "")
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
            ctx.translate(cx - (24 * k) / 2, cy - (24 * k) / 2);
            ctx.scale(k, k);
            ctx.beginPath(); ctx.arc(12, 12, 11.2, 0, 6.283);
            ctx.fillStyle = PAPER; ctx.fill();
            ctx.lineWidth = 1.2; ctx.strokeStyle = INK; ctx.stroke();
            ctx.beginPath(); ctx.arc(12, 12, 9.6, 0, 6.283);
            ctx.lineWidth = 0.6; ctx.strokeStyle = BRONZE; ctx.stroke();
            if (sp.fill) { ctx.fillStyle = INK; ctx.fill(new Path2D(sp.fill)); }
            if (sp.line) { ctx.strokeStyle = INK; ctx.lineWidth = 1.1; ctx.lineCap = "round"; ctx.stroke(new Path2D(sp.line)); }
            if (sp.acc) { ctx.fillStyle = sp.accColor || PAPER; ctx.fill(new Path2D(sp.acc)); }
            if (sp.acc2) { ctx.fillStyle = sp.acc2Color || PAPER; ctx.fill(new Path2D(sp.acc2)); }
            if (sp.accLine) { ctx.strokeStyle = sp.accLineColor || PAPER; ctx.lineWidth = 0.9; ctx.lineCap = "round"; ctx.stroke(new Path2D(sp.accLine)); }
            if (sp.dot) { ctx.fillStyle = sp.dotColor || INK; ctx.fill(new Path2D(sp.dot)); }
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

    root.MapMarks = { draw, seal, speciesSvg, drawSpecies, enabled, MARK, SPECIES, COLORS: { INK, PAPER, CINNABAR, AZURITE, MALACHITE, GAMBOGE, BRONZE, OCHRE, SLATE } };
})(typeof window !== "undefined" ? window : globalThis);
