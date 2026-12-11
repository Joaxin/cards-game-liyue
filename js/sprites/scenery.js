(function (root) {
    "use strict";

    const TAU = Math.PI * 2;
    const AIR_CAP = { light: 8, rich: 24 };
    const CAVE_CAP = 4;
    const PRESETS = {
        A: {
            ground: "#8aa36b", groundDark: "#446b4d", leaf: "#3f7652", leafLight: "#84a864", leafDark: "#234b3a",
            trunk: "#604b35", rock: "#7d8c78", rockLight: "#aab59a", accent: "#d7d59a", air: "#dce7b0", mist: "#d8e6cf"
        },
        B: {
            ground: "#62858b", groundDark: "#315b67", leaf: "#2f6d73", leafLight: "#71aaa0", leafDark: "#193f4d",
            trunk: "#46545a", rock: "#647c86", rockLight: "#93adb2", accent: "#a9f2df", air: "#c4fff0", mist: "#a9c9d2"
        },
        C: {
            ground: "#b09b62", groundDark: "#71633d", leaf: "#708345", leafLight: "#b4bb62", leafDark: "#465b32",
            trunk: "#715033", rock: "#95866a", rockLight: "#c0ae82", accent: "#ffe1a0", air: "#fff0ba", mist: "#ead9ad"
        },
        // 子鼠的 style 仍由 mapdata 保持 null；只在本表现层补一盏灶、一簇苔石与尘光。
        D: {
            ground: "#705444", groundDark: "#35271f", leaf: "#66764c", leafLight: "#91a36b", leafDark: "#3c4934",
            trunk: "#49362b", rock: "#6d6255", rockLight: "#978773", accent: "#e0a65c", air: "#e8c889", mist: "#a89278"
        }
    };

    // 每界三层各用一种可辨认的形状；调色板仍只读 SCENERY_STYLE，不另抄地貌规则。
    const REALM_ART = {
        rat: { ground: "hearth", detail: "mossStone", air: "dust" },
        ox: { ground: "paddy", detail: "rice", air: "seed" },
        rabbit: { ground: "petal", detail: "blossom", air: "petal" },
        snake: { ground: "scale", detail: "shell", air: "scale" },
        horse: { ground: "grassRipple", detail: "tussock", air: "leaf" },
        sheep: { ground: "cloudMoss", detail: "clover", air: "fluff" },
        monkey: { ground: "leafLitter", detail: "vine", air: "leaf" },
        chicken: { ground: "furrow", detail: "grain", air: "chaff" },
        dog: { ground: "crackedEarth", detail: "paw", air: "chaff" },
        pig: { ground: "mudRipple", detail: "mushroom", air: "bubble" },
        tiger: { ground: "frostLeaf", detail: "clawMark", air: "frostNeedle" },
        dragon: { ground: "cloudRing", detail: "crystal", air: "cloudSwirl" }
    };
    // 植物单独立表：REALM_ART 被测试钉成「每界恰好三层」，植物只能另起一张。
    // 每界三种：排在最前的是主植物（十二界互不重复），后两种是伴生，组合也互不重复。
    const REALM_FLORA = {
        rat: ["sporeSac", "mossClump", "fairyRing"],
        ox: ["reed", "lotusLeaf", "sweetflag"],
        rabbit: ["wildflower", "dandelion", "oxalis"],
        snake: ["fern", "mushroomCluster", "spikemoss"],
        horse: ["wheatEar", "foxtail", "astragalus"],
        sheep: ["usnea", "pinecone", "pyrola"],
        monkey: ["bambooShoot", "leafPile", "dodder"],
        chicken: ["mugwort", "vineFlower", "scallion"],
        dog: ["bramble", "plantain", "shepherdPurse"],
        pig: ["waterWeed", "duckweed", "waterChestnut"],
        tiger: ["shrub", "jewelOrchid", "pyrrosia"],
        dragon: ["coralBranch", "reedPlume", "duckweed"]
    };
    // 可读性补偿只落在植物层：五界在 32px 格子里偏小/偏糊，按界放大并加浓。
    // 不动 PRESETS，也不影响地面纹、贴花与空气层。
    const FLORA_GAIN = { rat: 1.1, dog: 1.1, snake: 1.18, monkey: 1.16, tiger: 1.16 };
    const FLORA_INK = { rat: 1.22, dog: 1.12 };
    // 三期：密度按格子类型分三档——草格最密、地格中等、路格最稀（路是给人走的，不该长满）。
    const FLORA_DENSITY = {
        plant: { light: 0.44, rich: 0.66 },
        floor: { light: 0.06, rich: 0.13 },
        path: { light: 0.02, rich: 0.05 }
    };
    // 二期眼验：虎、羊两界略显满，猴、兔略挤；按界压一档，其余界不放大。
    const FLORA_CROWD = { tiger: 0.68, sheep: 0.72, monkey: 0.9, rabbit: 0.9 };
    // 硬上限：任何界、任何格子类型、任何氛围档的出草率都不超过六成二。
    const FLORA_CAP = 0.62;
    // 种类偏好：草格/地格三种都长，路格只留各界主植物，伴生种不上路。
    const FLORA_SPAN = { plant: 3, floor: 3, path: 1 };
    // 2×2 成片的破缺率：少数格按 hash 跳出自己那一小块，片缘不至于刀切一样齐。
    const FLORA_STRAY = 0.12;
    const cache = new Map();
    let bakes = 0, draws = 0, lastAirParticles = 0, lastCaveEffects = 0, lastWeatherParticles = 0;

    function hash(x, y, salt) {
        let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(salt | 0, 1442695041);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    function styleOf(zid) {
        return root.GameMapData && root.GameMapData.sceneryStyleOf ? root.GameMapData.sceneryStyleOf(zid) : null;
    }

    function motifOf(zid) {
        return root.GameMapData && root.GameMapData.sceneryMotifOf ? root.GameMapData.sceneryMotifOf(zid) : "broadleaf";
    }

    function presetId(frame) {
        return frame && frame.zid === "rat" && frame.style === null ? "D" : frame && frame.style;
    }

    function presetOf(frame) {
        return PRESETS[presetId(frame)] || null;
    }

    function realmOf(frame) {
        return frame && (frame.zid || frame.realm || "");
    }

    function artOf(frame) {
        return frame && (REALM_ART[frame.zid] || REALM_ART[frame.realm]) || null;
    }

    function cacheRealm(frame) {
        // 同风格的不同界有不同贴花；将来接入的 realm 也参与缓存身份。
        return String(realmOf(frame)) + "/" + String(frame && frame.realm || "");
    }

    function levelOf() {
        const o = root.uiOpts;
        /* 👑 手绘总开关：关掉后整层场景氛围退回原表情地图（与 scenery off 同一档） */
        if (o && o.bossArt === false) return 0;
        const v = o && o.scenery;
        return v === "off" ? 0 : v === "rich" ? 2 : 1;
    }

    function motionTime(ts) {
        return root.uiOpts && root.uiOpts.reduceMotion ? 0 : (Number(ts) || 0);
    }

    function ellipse(g, x, y, rx, ry, color) {
        g.fillStyle = color;
        g.beginPath();
        g.ellipse(x, y, rx, ry, 0, 0, TAU);
        g.fill();
    }

    function poly(g, points, color) {
        g.fillStyle = color;
        g.beginPath();
        points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
        g.closePath();
        g.fill();
    }

    function line(g, points, color, width) {
        g.strokeStyle = color;
        g.lineWidth = width || 1;
        g.lineCap = "round";
        g.beginPath();
        points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
        g.stroke();
    }

    function ring(g, x, y, rx, ry, color, width) {
        g.strokeStyle = color;
        g.lineWidth = width || 1;
        g.beginPath();
        g.ellipse(x, y, rx, ry, 0, 0, TAU);
        g.stroke();
    }

    function leaf(g, x, y, rx, ry, color, vein) {
        poly(g, [[x - rx, y], [x - rx * 0.35, y - ry], [x + rx * 0.55, y - ry * 0.8],
            [x + rx, y], [x + rx * 0.3, y + ry * 0.8], [x - rx * 0.55, y + ry * 0.55]], color);
        if (vein) line(g, [[x - rx * 0.65, y], [x + rx * 0.65, y - ry * 0.1]], vein, 0.7);
    }

    function petal(g, x, y, radius, color, rotation) {
        g.save();
        g.translate(x, y);
        g.rotate(rotation || 0);
        ellipse(g, radius * 0.6, 0, radius * 0.75, radius * 0.38, color);
        g.restore();
    }

    function grass(g, x, y, size, color, light, count) {
        for (let i = 0; i < (count || 5); i++) {
            const dx = (i - (count || 5) / 2) * size * 0.35;
            line(g, [[x + dx * 0.3, y], [x + dx, y - size * (0.65 + (i % 3) * 0.2)]],
                i % 2 ? light : color, Math.max(0.8, size * 0.09));
        }
    }

    function spiral(g, radius, color, width, turns) {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        const steps = Math.ceil((turns || 1.5) * 18);
        for (let i = 0; i <= steps; i++) {
            const a = i / steps * TAU * (turns || 1.5), r = radius * (1 - i / (steps + 2));
            const x = Math.cos(a) * r, y = Math.sin(a) * r * 0.65;
            if (i) g.lineTo(x, y); else g.moveTo(x, y);
        }
        g.stroke();
    }

    // 植物层自带的提亮手法：深底上先垫一层淡墨水晕，再给茎叶描一道浅边。
    // 只在植物自己的绘制里做，不动 PRESETS 的全界配色，也不影响别的元素。
    function pad(g, x, y, rx, ry, color, alpha) {
        g.save();
        g.globalAlpha *= alpha;
        ellipse(g, x, y, rx, ry, color);
        g.restore();
    }

    function rimLeaf(g, x, y, rx, ry, color, vein, rim) {
        leaf(g, x, y, rx + 0.9, ry + 0.9, rim);
        leaf(g, x, y, rx, ry, color, vein);
    }

    function rimBlob(g, x, y, rx, ry, color, rim) {
        ellipse(g, x, y, rx + 0.9, ry + 0.9, rim);
        ellipse(g, x, y, rx, ry, color);
    }

    // 同一道弧先画宽的浅色再画窄的深色：茎线在任何底色上都立得住。
    function stem(g, x0, y0, cx, cy, x1, y1, core, width, rim) {
        g.lineCap = "round";
        if (rim) {
            g.strokeStyle = rim;
            g.lineWidth = width + 1.5;
            g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1); g.stroke();
        }
        g.strokeStyle = core;
        g.lineWidth = width;
        g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1); g.stroke();
    }

    // 地面 painter 只接受一个格子的局部坐标，所有尺寸都限制在 tile 内。
    const GROUND_PAINTERS = {
        hearth(g, p, v) {
            for (let row = 0; row < 2; row++) {
                for (let col = 0; col < 3; col++) {
                    const x = -10 + col * 9 + (row ? 3 : 0), y = -5 + row * 7;
                    g.strokeStyle = row ? p.groundDark : p.rockLight;
                    g.lineWidth = 1.4;
                    g.beginPath(); g.arc(x, y, 5, 0.15, Math.PI - 0.15); g.stroke();
                }
            }
            ellipse(g, 5, 7, 2 + v, 1, p.accent);
            ellipse(g, -6, 8, 1.2, 0.7, p.rockLight);
        },
        paddy(g, p) {
            for (let i = -1; i <= 1; i++) {
                line(g, [[-13, i * 6], [-5, i * 6 - 2], [4, i * 6 + 1], [13, i * 6 - 1]],
                    i ? p.groundDark : p.air, 1.2);
            }
            ellipse(g, 8, -5, 2, 0.8, p.leafLight);
        },
        petal(g, p, v) {
            petal(g, -3, 1, 4, p.accent, -0.5 + v);
            petal(g, 4, -2, 3.5, p.air, 0.7);
            petal(g, 5, 5, 3, p.leafLight, 2.2);
            ellipse(g, 0, 0, 1.3, 1, p.accent);
        },
        scale(g, p) {
            for (let row = 0; row < 2; row++) {
                for (let col = 0; col < 3; col++) {
                    g.strokeStyle = row ? p.groundDark : p.rockLight;
                    g.lineWidth = 1.1;
                    g.beginPath(); g.arc(-9 + col * 9 + row * 3, -5 + row * 8, 5, 0, Math.PI); g.stroke();
                }
            }
        },
        grassRipple(g, p, v) {
            for (let i = 0; i < 3; i++) {
                g.strokeStyle = i === 1 ? p.leafLight : p.leaf;
                g.lineWidth = 1;
                g.beginPath(); g.arc(0, 4, 5 + i * 4 + v, Math.PI * 1.12, Math.PI * 1.88); g.stroke();
            }
        },
        cloudMoss(g, p) {
            ellipse(g, -5, 2, 7, 4, p.leaf);
            ellipse(g, 2, 0, 8, 5, p.leafLight);
            ellipse(g, 8, 4, 5, 3, p.leaf);
            [[-8, 4], [1, -3], [6, 5]].forEach(([x, y]) => ellipse(g, x, y, 1.2, 0.8, p.accent));
        },
        leafLitter(g, p, v) {
            leaf(g, -4, 1, 6, 3, p.leaf, p.leafLight);
            leaf(g, 7, -3, 4, 2.5, p.accent, p.groundDark);
            line(g, [[2, 7], [9 + v * 2, 5]], p.leafDark, 0.8);
        },
        furrow(g, p, v) {
            for (let i = -1; i <= 1; i++) {
                line(g, [[-12, i * 7 + 4], [0, i * 7 + 1 + v], [12, i * 7 + 4]], p.groundDark, 1.6);
                for (let j = -1; j <= 1; j++) ellipse(g, j * 7, i * 7 + 2, 1, 0.6, p.accent);
            }
        },
        crackedEarth(g, p, v) {
            line(g, [[-13, 7], [-6, 3], [-2, 4], [3 + v * 2, -4], [12, -8]], p.groundDark, 1.2);
            line(g, [[-3, 4], [-7, -3]], p.groundDark, 0.9);
            line(g, [[3, -3], [8, 1], [13, 2]], p.groundDark, 0.9);
        },
        mudRipple(g, p, v) {
            ring(g, 0, 1, 10 + v, 5, p.groundDark, 1.1);
            ring(g, 0, 1, 6, 2.8, p.air, 0.9);
            ellipse(g, 8, -6, 1.5, 0.8, p.rockLight);
        },
        frostLeaf(g, p, v) {
            leaf(g, 0, 1, 7, 4, p.leafDark, p.accent);
            for (let i = -1; i <= 1; i++) {
                line(g, [[i * 4, -5], [i * 4 + v, 5]], p.air, 0.75);
                line(g, [[i * 4 - 2, 0], [i * 4 + 2, 0]], p.air, 0.75);
            }
        },
        cloudRing(g, p, v) {
            ring(g, 0, 1, 12, 5, p.air, 1);
            spiral(g, 8 + v, p.rockLight, 1, 1.2);
            ellipse(g, -9, -5, 2, 1, p.accent);
        }
    };

    // 贴花 painter 在 Floor/Path/Plant 上稀疏出现，在树岩上只做小幅附件。
    const DETAIL_PAINTERS = {
        mossStone(g, p, v) {
            ellipse(g, -3, 3, 8, 5, p.rock);
            ellipse(g, -5, 1, 5, 3, p.rockLight);
            ellipse(g, 4, 5, 5, 3, p.rockLight);
            [[-7, 0], [0, -1], [5, 3], [-1, 5]].forEach(([x, y], i) =>
                ellipse(g, x, y, 1.4 + (i % 2) * v * 0.2, 0.9, p.leafLight));
        },
        rice(g, p, v) {
            for (let i = -1; i <= 1; i++) {
                const x = i * 6, top = -13 + Math.abs(i) * 3 + v;
                line(g, [[x, 11], [x + 2, top]], p.leaf, 1.2);
                for (let j = 0; j < 3; j++) ellipse(g, x + 2 + (j % 2 ? 2 : -1), top + j * 3, 1.5, 2.4, p.accent);
            }
        },
        blossom(g, p) {
            for (let i = 0; i < 5; i++) petal(g, 0, -2, 6, i % 2 ? p.air : p.accent, i * TAU / 5);
            ellipse(g, 0, -2, 2, 2, p.leafLight);
            line(g, [[0, 3], [2, 12]], p.leafDark, 1);
        },
        shell(g, p) {
            poly(g, [[-13, 7], [-12, -3], [-8, -9], [-4, -6], [0, -12], [4, -6], [8, -9], [12, -3], [13, 7]], p.rockLight);
            for (let i = -2; i <= 2; i++) line(g, [[0, 6], [i * 4.5, -7 + Math.abs(i) * 2]], p.groundDark, 0.9);
            ellipse(g, 0, 7, 10, 2.5, p.rock);
        },
        tussock(g, p, v) {
            grass(g, 0, 10, 19 + v * 2, p.leaf, p.leafLight, 7);
            ellipse(g, 0, 11, 8, 2, p.groundDark);
        },
        clover(g, p) {
            for (let i = 0; i < 3; i++) {
                const a = i * TAU / 3 - Math.PI / 2;
                leaf(g, Math.cos(a) * 5, Math.sin(a) * 5 - 2, 5, 3.5, i % 2 ? p.leafLight : p.leaf, p.air);
            }
            line(g, [[0, 3], [-2, 13]], p.leafDark, 1);
        },
        vine(g, p, v) {
            g.strokeStyle = p.leafDark;
            g.lineWidth = 1.5;
            g.beginPath(); g.moveTo(-9, 12); g.quadraticCurveTo(10, 4, -3, -9);
            g.quadraticCurveTo(-14, -17 + v, -8, -8); g.stroke();
            leaf(g, 5, 2, 5, 3, p.leafLight, p.leafDark);
            leaf(g, -7, -8, 4, 2.5, p.accent, p.leafDark);
        },
        grain(g, p, v) {
            g.save(); g.rotate(-0.25 + v * 0.08);
            ellipse(g, 0, -2, 4, 9, p.accent);
            for (let y = -8; y <= 5; y += 3) {
                line(g, [[-3, y], [3, y]], p.groundDark, 0.65);
                line(g, [[0, y - 2], [0, y + 1]], p.air, 0.6);
            }
            leaf(g, -6, 5, 7, 3, p.leaf, p.leafLight);
            leaf(g, 6, 6, 7, 3, p.leafLight, p.leaf);
            g.restore();
        },
        paw(g, p, v) {
            ellipse(g, 0, 5, 6, 4.5, p.accent);
            [[-6, -2, 2], [-2, -5, 2.1], [3, -5, 2], [7, -1, 1.8]].forEach(([x, y, r]) =>
                ellipse(g, x, y, r, r * 1.2, p.rockLight));
            line(g, [[-8 + v, 12], [8, 11]], p.groundDark, 0.8);
        },
        mushroom(g, p, v) {
            g.fillStyle = p.rockLight; g.fillRect(-2, 0, 4, 12);
            ellipse(g, 0, 0, 10 + v, 5, p.leaf);
            ellipse(g, -3, -2, 2, 1.2, p.accent);
            ellipse(g, 4, 1, 1.5, 1, p.air);
            ellipse(g, 8, 8, 4, 2, p.rockLight);
        },
        clawMark(g, p, v) {
            for (let i = -1; i <= 1; i++) {
                line(g, [[i * 5 - 2, -10], [i * 5 + 2 + v, 6]], i % 2 ? p.accent : p.air, 1.4);
            }
            leaf(g, 7, 9, 5, 2.5, p.leaf, p.accent);
        },
        crystal(g, p, v) {
            poly(g, [[-10, 9], [-7, -7 + v], [-2, 3], [1, -13], [5, 4], [9, -4 + v], [11, 9]], p.air);
            poly(g, [[-7, -6], [-2, 3], [-4, 9], [-10, 9]], p.rockLight);
            poly(g, [[1, -12], [5, 4], [1, 9], [-2, 3]], p.accent);
            line(g, [[9, -3], [5, 4], [11, 9]], p.groundDark, 0.8);
        },

        // —— 植物一路：十七种草木都挂贴花表，由 drawRealmFlora 在草格/地格上稀疏点到 ——
        wildflower(g, p, v) {
            [[-6, -4], [0, -10 + v * 2], [6, -2]].forEach(([x, top], i) => {
                g.strokeStyle = p.leafDark;
                g.lineWidth = 1.1;
                g.beginPath(); g.moveTo(x * 0.3, 11); g.quadraticCurveTo(x * 0.7, 3, x, top); g.stroke();
                for (let k = 0; k < 5; k++) petal(g, x, top, 3.2, i === 1 ? p.accent : p.air, k * TAU / 5 + v);
                ellipse(g, x, top, 1.2, 1.2, p.leafLight);
            });
            leaf(g, -4, 9, 5, 2, p.leaf, p.leafLight);
            leaf(g, 5, 10, 4, 1.8, p.leafLight, p.leaf);
        },
        // 虎界灌木：收窄两团深色冠、抬高主冠并描浅边，放大后仍不出格。
        shrub(g, p, v) {
            pad(g, 0, 6, 12, 4.6, p.air, 0.4);
            rimBlob(g, -5, 5, 6.2, 5.6, p.leafDark, p.air);
            rimBlob(g, 5, 5, 6.2, 5.6, p.leafDark, p.air);
            rimBlob(g, 0, -1, 8, 7, p.leaf, p.air);
            ellipse(g, -3.5, -3, 4.6, 3.8, p.leafLight);
            ellipse(g, 3.5, 1.5, 3.8, 3, p.leafLight);
            line(g, [[-10, 8.5], [-4, 11], [4, 11], [10, 8.5]], p.groundDark, 1);
            line(g, [[0, 11], [0, 4 + v * 2]], p.trunk, 1.4);
            [[-5, -1], [1, -5], [5, 2], [-2, 4]].forEach(([x, y], i) =>
                ellipse(g, x, y, 1.5, 1.2, i % 2 ? p.accent : p.air));
        },
        // 蕨在 32px 格子里偏小：羽片加宽加厚、主脉描浅边、叶尖点一枚朱砂。
        fern(g, p, v) {
            const top = -10.5 + v * 1.2;
            pad(g, 0, 8, 9.5, 3.4, p.air, 0.4);
            stem(g, 0, 12, 3, 0, 0, top, p.leafDark, 1.6, p.air);
            for (let i = 0; i < 6; i++) {
                const y = 6 - i * 2.8, len = 9.6 - i * 1.1;
                rimLeaf(g, -len * 0.6, y - 1.5, len * 0.62, 2.3, i % 2 ? p.leafLight : p.leaf, p.leafDark, p.air);
                rimLeaf(g, len * 0.6, y - 1.5, len * 0.62, 2.3, i % 2 ? p.leaf : p.leafLight, p.leafDark, p.air);
            }
            ellipse(g, 0, top, 1.7, 2.2, p.accent);
        },
        // 苔藓团在子鼠的深棕底上会被 hearth 地面纹吃掉：同样垫水晕 + 描浅边。
        // 三期眼验：水晕偏明显、像一圈浅晕，alpha 从 0.46 压到 0.32（去掉会让子鼠退回糊）。
        mossClump(g, p, v) {
            pad(g, 0, 6, 12.5, 4.6, p.air, 0.32);
            [[-6.5, 6, 5.6], [0, 3, 7.6], [6.5, 6, 5.6], [-3, 8, 4.6]].forEach(([x, y, r], i) =>
                rimBlob(g, x, y, r, r * 0.55, i % 2 ? p.leafLight : p.leaf, p.air));
            [[-8, 4], [-2, 0], [3, 1], [8, 4], [0, 6]].forEach(([x, y], i) =>
                ellipse(g, x, y, 1.3 + (i % 2) * v * 0.3, 1, p.accent));
            line(g, [[-12, 9], [-4, 11], [4, 11], [12, 9]], p.rockLight, 1);
        },
        // 蛇界的蘑菇簇跟着放大：菌柄加粗、菌盖描浅边，深底上才认得出是蘑菇。
        mushroomCluster(g, p, v) {
            pad(g, 0, 8, 12, 3.4, p.air, 0.36);
            [[-7, 3, 5.4], [0, -3, 7.4 + v], [7, 5, 4.4]].forEach(([x, y, r], i) => {
                g.fillStyle = p.rockLight;
                g.fillRect(x - 1.4, y, 2.8, 11 - y);
                rimBlob(g, x, y, r, r * 0.6, i === 1 ? p.accent : p.leaf, p.air);
                ellipse(g, x - r * 0.3, y - 1, r * 0.24, r * 0.15, p.air);
                line(g, [[x - r, y], [x, y - r * 0.6], [x + r, y]], p.groundDark, 0.9);
            });
        },
        reed(g, p, v) {
            for (let i = -1; i <= 1; i++) {
                const x = i * 5, top = -8 + Math.abs(i) * 3 + v * 2;
                g.strokeStyle = i ? p.leaf : p.leafLight;
                g.lineWidth = 1.1;
                g.beginPath(); g.moveTo(x, 12); g.quadraticCurveTo(x + 2, 2, x + i, top); g.stroke();
                ellipse(g, x + i, top - 1, 1.6, 3.4, p.accent);
                line(g, [[x + i, top - 4], [x + i + 1.5, top - 6]], p.leafDark, 0.7);
            }
            leaf(g, -5, 9, 6, 1.8, p.leaf, p.leafLight);
        },
        wheatEar(g, p, v) {
            g.strokeStyle = p.leafDark;
            g.lineWidth = 1.1;
            g.beginPath(); g.moveTo(-3, 12); g.quadraticCurveTo(-4, 0, 2, -6); g.stroke();
            for (let i = 0; i < 5; i++) {
                const t = i / 4, x = -3 + t * 5 + (i % 2 ? 0.6 : -0.6), y = 1 - t * 8;
                ellipse(g, x, y, 1.6, 2.4, i % 2 ? p.accent : p.air);
                line(g, [[x, y - 2], [x + 2.4, y - 5]], p.leafLight, 0.6);
            }
            leaf(g, -6, 9, 6, 2, p.leaf, p.leafLight);
        },
        bambooShoot(g, p, v) {
            pad(g, 0, 8, 11, 3.4, p.air, 0.38);
            [-4, 3].forEach((x, i) => {
                const top = -10 + i * 4 + v * 2;
                g.fillStyle = p.air;
                g.fillRect(x - 2.2, top - 0.8, 4.4, 12.8 - top);
                g.fillStyle = i ? p.leafLight : p.leaf;
                g.fillRect(x - 1.5, top, 3, 12 - top);
                g.fillStyle = p.leafDark;
                g.fillRect(x - 1.5, top + 6, 3, 1.2);
                g.fillRect(x - 1.5, top + 12, 3, 1.2);
                leaf(g, x + 4.5, top + 3, 4.5, 1.6, p.leafLight, p.leafDark);
            });
            poly(g, [[-10, 12], [-7.5, 4], [-5, 12]], p.accent);
            line(g, [[-9, 8], [-6, 8]], p.groundDark, 0.7);
        },
        usnea(g, p, v) {
            line(g, [[-11, -9], [0, -11], [11, -8]], p.trunk, 1.6);
            for (let i = -2; i <= 2; i++) {
                const x = i * 4.5, len = 10 + ((i + 2) % 3) * 3 + v * 2;
                g.strokeStyle = i % 2 ? p.leafLight : p.leaf;
                g.lineWidth = 1;
                g.beginPath(); g.moveTo(x, -10);
                g.quadraticCurveTo(x + 2, -10 + len * 0.5, x - 1, -10 + len); g.stroke();
                ellipse(g, x - 1, -10 + len, 1.1, 1.5, p.air);
            }
        },
        // 落叶堆在猴/虎两界偏小：每片叶先垫浅边再落墨，叶脉改浅色，堆形才不糊成一团。
        leafPile(g, p, v) {
            pad(g, 0, 6, 12.5, 4.8, p.air, 0.38);
            [[-6, 5, 6, p.leafDark], [-1, 2.5, 7, p.leaf], [6, 5, 6, p.leafLight], [-3.5, 6.5, 5, p.accent], [3.5, 6.5, 5, p.leaf]]
                .forEach(([x, y, r, c], i) => {
                    g.save();
                    g.translate(x, y);
                    g.rotate((i - 2) * 0.35 + v * 0.3);
                    rimLeaf(g, 0, 0, r, r * 0.5, c, p.air, p.air);
                    g.restore();
                });
        },
        dandelion(g, p, v) {
            g.strokeStyle = p.leafDark;
            g.lineWidth = 1;
            g.beginPath(); g.moveTo(0, 12); g.quadraticCurveTo(2, 2, 0, -5); g.stroke();
            for (let i = 0; i < 8; i++) {
                const a = i * TAU / 8 + v;
                line(g, [[0, -6], [Math.cos(a) * 5, -6 + Math.sin(a) * 5]], p.air, 0.7);
                ellipse(g, Math.cos(a) * 5.5, -6 + Math.sin(a) * 5.5, 0.9, 0.9, p.accent);
            }
            ellipse(g, 0, -6, 1.4, 1.4, p.rockLight);
            line(g, [[5, -10], [8, -12.5]], p.air, 0.6);
            ellipse(g, 8.5, -13, 1, 1, p.accent);
            leaf(g, -5, 10, 5, 2, p.leaf, p.leafLight);
        },
        waterWeed(g, p, v) {
            for (let i = -1; i <= 1; i++) {
                const x = i * 5;
                g.strokeStyle = i ? p.leaf : p.leafLight;
                g.lineWidth = 1.8;
                g.beginPath(); g.moveTo(x, 12);
                g.quadraticCurveTo(x + 4, 6, x, 0);
                g.quadraticCurveTo(x - 4, -5, x + 1, -9 + v * 2);
                g.stroke();
            }
            ellipse(g, -7, -5, 1.2, 1.2, p.air);
            ellipse(g, 7, -8, 0.9, 0.9, p.air);
            ring(g, 0, 11, 9, 2, p.groundDark, 0.8);
        },
        // 戌狗的荆棘刺原来太细、会被地图 emoji 盖住：茎加粗并描浅边，
        // 刺改成实心三角 + 浅色衬底，刺尖再加长。
        bramble(g, p, v) {
            pad(g, 0, 5, 12.5, 5, p.air, 0.42);
            stem(g, -11, 11, -4, -8, 6, 4, p.leafDark, 2.2, p.air);
            stem(g, -2, 11, 4, -6 + v * 3, 11, 6, p.leafDark, 2.2, p.air);
            [[-9, 4], [-4, -3], [3, -2], [9, 3], [-6, 9], [5, 9]].forEach(([x, y]) => {
                poly(g, [[x - 1.5, y + 1.5], [x + 3.6, y - 3.8], [x + 1.5, y + 2.6]], p.air);
                poly(g, [[x, y], [x + 3, y - 3], [x + 0.7, y + 1.9]], p.groundDark);
            });
            leaf(g, -6, 0, 4, 2, p.leaf, p.leafLight);
            leaf(g, 6, -1, 4, 2, p.leafLight, p.leaf);
        },
        coralBranch(g, p, v) {
            line(g, [[0, 12], [0, 2]], p.rockLight, 2.4);
            line(g, [[0, 2], [-8, -6]], p.accent, 2);
            line(g, [[0, 2], [8, -5]], p.accent, 2);
            line(g, [[-8, -6], [-10, -12]], p.accent, 1.6);
            line(g, [[-8, -6], [-4, -11]], p.accent, 1.4);
            line(g, [[8, -5], [10, -11 + v * 2]], p.accent, 1.6);
            line(g, [[8, -5], [4, -10]], p.accent, 1.4);
            [[-10, -12], [-4, -11], [10, -11], [4, -10], [0, -2]].forEach(([x, y]) =>
                ellipse(g, x, y, 1.3, 1.3, p.air));
        },
        // 子鼠的 D 档是深棕底 + 深叶色：孢子囊先垫一层淡墨水晕、囊体描浅边、茎改浅色，
        // 对比全部在植物自己的笔画里做，不动 PRESETS.D。三期把水晕 alpha 从 0.5 压到 0.34。
        sporeSac(g, p, v) {
            pad(g, 0, 5, 12.5, 5, p.air, 0.34);
            [[-7, 2, 4.4], [0, -3, 6], [7, 3, 4]].forEach(([x, y, r], i) => {
                line(g, [[x * 0.5, 12], [x, y]], p.rockLight, 1.7);
                rimBlob(g, x, y, r, r * 0.9, i === 1 ? p.leafLight : p.leaf, p.air);
                ellipse(g, x - r * 0.3, y - r * 0.3, r * 0.32, r * 0.26, p.air);
                ellipse(g, x + r * 0.28, y + r * 0.22, r * 0.18, r * 0.15, p.accent);
            });
            [[-11, -6], [-3, -11], [5, -9], [11, -5]].forEach(([x, y], i) =>
                ellipse(g, x, y, 1.3 + (i % 2) * v * 0.4, 1.3, p.accent));
        },
        mugwort(g, p, v) {
            [[-5, -0.2], [0, 0], [5, 0.2]].forEach(([x, lean], i) => {
                const top = -11 + i * 2 + v * 2;
                g.strokeStyle = p.leafDark;
                g.lineWidth = 1.1;
                g.beginPath(); g.moveTo(x, 12); g.quadraticCurveTo(x + lean * 8, 2, x + lean * 14, top); g.stroke();
                for (let k = 0; k < 3; k++) {
                    const t = 0.35 + k * 0.22, lx = x + lean * 14 * t, ly = 12 - (12 - top) * t;
                    leaf(g, lx - 3, ly, 3.2, 1.4, k % 2 ? p.leaf : p.leafLight, p.air);
                    leaf(g, lx + 3, ly, 3.2, 1.4, k % 2 ? p.leafLight : p.leaf, p.air);
                }
                ellipse(g, x + lean * 14, top, 1.4, 1.8, p.air);
            });
        },
        lotusLeaf(g, p, v) {
            ellipse(g, -3, 5, 10, 5.5, p.leaf);
            for (let i = 0; i < 6; i++) {
                const a = i * TAU / 6 + v * 0.4;
                line(g, [[-3, 5], [-3 + Math.cos(a) * 9, 5 + Math.sin(a) * 4.8]], p.leafLight, 0.7);
            }
            ellipse(g, -3, 5, 1.4, 1, p.leafDark);
            poly(g, [[-3, 5], [-12, 3], [-12, 6]], p.groundDark);
            line(g, [[7, 11], [8, -2]], p.leafDark, 1.1);
            poly(g, [[8, -10], [10.5, -3], [8, -1], [5.5, -3]], p.accent);
            ellipse(g, 8, -6, 1.2, 1.6, p.air);
        },

        // —— 植物二路：再补十种草木，笔法同前，尺寸都留在一个 tile 内 ——
        sweetflag(g, p, v) {
            pad(g, 0, 9, 10, 3, p.air, 0.34);
            [[-8, -8], [-3, -11 + v], [3, -10], [8, -7]].forEach(([x, top], i) => {
                stem(g, x * 0.25, 11, x * 0.8, 2, x, top, i % 2 ? p.leafLight : p.leaf, 2.2, p.air);
            });
            g.fillStyle = p.accent;
            g.fillRect(-1.6, -4, 3.2, 7);
            ellipse(g, 0, -4, 2.2, 2.2, p.accent);
            ellipse(g, -6, 9.5, 4, 1.8, p.leaf);
            ellipse(g, 6, 10, 4, 1.6, p.leafLight);
        },
        reedPlume(g, p, v) {
            pad(g, 0, 9, 9, 3, p.air, 0.34);
            [[-6, -6], [0, -9 + v], [6, -5]].forEach(([x, top], i) => {
                stem(g, x * 0.4, 12, x * 0.7, 2, x, top + 3, i % 2 ? p.leaf : p.leafLight, 1.4, p.air);
                for (let k = 0; k < 3; k++) {
                    ellipse(g, x + (k - 1) * 1.6, top + k * 2.2, 2.4 - k * 0.4, 3 - k * 0.4, k === 1 ? p.accent : p.air);
                }
                line(g, [[x, top - 1], [x + 2.4, top - 3.4]], p.leafLight, 0.8);
            });
            leaf(g, -6, 9, 5, 1.8, p.leaf, p.leafLight);
        },
        foxtail(g, p, v) {
            pad(g, 0, 9, 9, 3, p.air, 0.34);
            [[-6, 0], [0, -1], [6, 1]].forEach(([x, bend], i) => {
                stem(g, x * 0.5, 12, x * 0.9, 2, x + bend * 2.5, -4, p.leafDark, 1.2, p.air);
                g.save();
                g.translate(x + bend * 2.5, -4);
                g.rotate(bend * 0.4);
                ellipse(g, 0, -3.5, 2.4, 5.2, p.air);
                ellipse(g, 0, -3.5, 1.9, 4.7, i % 2 ? p.leafLight : p.leaf);
                ellipse(g, -0.5, -4.5, 0.9, 3, p.accent);
                g.restore();
            });
            leaf(g, -5, 10, 5, 1.8, p.leaf, p.leafLight);
            leaf(g, 5, 10, 5, 1.8, p.leafLight, p.leaf);
        },
        plantain(g, p, v) {
            pad(g, 0, 7, 12, 4, p.air, 0.34);
            [[-7.5, 6, -0.5], [-3.5, 2.5, -0.2], [3.5, 2.5, 0.2], [7.5, 6, 0.5]].forEach(([x, y, rot], i) => {
                g.save();
                g.translate(x, y);
                g.rotate(rot + (i % 2 ? v * 0.1 : -v * 0.1));
                rimLeaf(g, 0, 0, 5, 2.8, i % 2 ? p.leafLight : p.leaf, p.air, p.air);
                g.restore();
            });
            line(g, [[0, 11], [0, -6]], p.leafDark, 1.4);
            for (let k = 0; k < 4; k++) ellipse(g, 0, -6 - k * 1.5, 1.6, 1.2, k % 2 ? p.accent : p.air);
        },
        shepherdPurse(g, p, v) {
            pad(g, 0, 9, 9, 3, p.air, 0.32);
            [[-5, -2], [1, -7 + v], [6, -3]].forEach(([x, top], i) => {
                line(g, [[x * 0.3, 12], [x, top]], p.leafDark, 1.2);
                for (let k = 0; k < 4; k++) petal(g, x, top, 2.6, i === 1 ? p.accent : p.air, k * TAU / 4 + v);
                ellipse(g, x, top, 0.9, 0.9, p.leafLight);
            });
            [[-4, 5], [4, 4], [-1, 8]].forEach(([x, y]) => {
                poly(g, [[x, y - 2.4], [x + 2.2, y], [x, y + 2.4], [x - 2.2, y]], p.leafLight);
                line(g, [[x, y + 2.4], [x, y + 3.6]], p.leafDark, 0.8);
            });
            leaf(g, -7, 10, 4, 1.8, p.leaf, p.leafLight);
            leaf(g, 7, 10, 4, 1.8, p.leafLight, p.leaf);
        },
        scallion(g, p, v) {
            pad(g, 0, 9, 8, 2.8, p.air, 0.32);
            [[-6, -6], [-2, -10], [3, -9 + v], [7, -5]].forEach(([x, top], i) => {
                line(g, [[x * 0.35, 11], [x, top]], i % 2 ? p.leafLight : p.leaf, 1.6);
            });
            line(g, [[0, 11], [1, -6]], p.leafDark, 1.5);
            for (let k = 0; k < 6; k++) {
                const a = k * TAU / 6 + v;
                line(g, [[1, -6], [1 + Math.cos(a) * 4, -6 + Math.sin(a) * 4]], p.leafLight, 0.9);
                ellipse(g, 1 + Math.cos(a) * 4.4, -6 + Math.sin(a) * 4.4, 1.3, 1.3, k % 2 ? p.accent : p.air);
            }
            ellipse(g, 0, 10, 5, 1.5, p.rockLight);
        },
        pinecone(g, p, v) {
            pad(g, 0, 6, 10, 4.4, p.air, 0.4);
            ellipse(g, 0, 2, 9.2, 10.2, p.air);
            ellipse(g, 0, 2, 8.4, 9.4, p.trunk);
            for (let row = 0; row < 4; row++) {
                const y = -5 + row * 4, w = 3.2 + row * 0.8;
                for (let col = -1; col <= 1; col++) {
                    const x = col * (2.4 + row * 0.5);
                    ellipse(g, x, y, w, 2.4, row % 2 ? p.rockLight : p.accent);
                    line(g, [[x - w, y + 1], [x, y + 2.6], [x + w, y + 1]], p.groundDark, 0.7);
                }
            }
            line(g, [[0, -7], [0, -9.5 + v]], p.leafDark, 1.2);
            ellipse(g, 0, -9.5 + v, 1.4, 1.4, p.leafLight);
            ellipse(g, -9, 8, 4, 1.6, p.leaf);
        },
        vineFlower(g, p, v) {
            pad(g, 0, 8, 10, 3.4, p.air, 0.32);
            stem(g, -10, 11, -6, -6, 4, -8, p.leafDark, 1.6, p.air);
            stem(g, 4, -8, 11, -8 + v, 9, 0, p.leafDark, 1.6, p.air);
            [[-5, 2], [3, -4], [8, 2]].forEach(([x, y]) => {
                line(g, [[x, y], [x + 0.5, y + 3]], p.leaf, 1);
                for (let k = 0; k < 3; k++) petal(g, x + 0.5, y + 3.4 + k * 1.3, 2.2, k === 1 ? p.accent : p.air, k * 0.8 + v);
            });
            leaf(g, -7, -3, 4.5, 2.2, p.leafLight, p.leafDark);
            leaf(g, 6, -8, 4, 2, p.leaf, p.leafLight);
        },
        duckweed(g, p, v) {
            ring(g, 0, 3, 11.5, 5.4, p.air, 1);
            [[-6, 2, 4], [1, -1, 4.6], [7, 4, 3.4], [-2, 6, 3]].forEach(([x, y, r], i) => {
                ellipse(g, x, y, r, r * 0.6, i % 2 ? p.leafLight : p.leaf);
                line(g, [[x, y], [x + 0.6, y + r * 0.5]], p.air, 0.6);
                ellipse(g, x - r * 0.3, y - r * 0.2, r * 0.22, r * 0.14, p.accent);
            });
            [[-3, -5], [4, -6 + v], [10, 0]].forEach(([x, y]) => ellipse(g, x, y, 1, 1, p.accent));
        },
        fairyRing(g, p, v) {
            pad(g, 0, 4, 12, 6, p.air, 0.3);
            ring(g, 0, 4, 10.4, 4.6, p.rockLight, 1.1);
            for (let i = 0; i < 6; i++) {
                const a = i * TAU / 6 + v * 0.4, x = Math.cos(a) * 9.6, y = 4 + Math.sin(a) * 4.2;
                g.fillStyle = p.rockLight;
                g.fillRect(x - 1, y - 3.4, 2, 3.4);
                ellipse(g, x, y - 3.6, 2.8, 1.8, p.air);
                ellipse(g, x, y - 3.6, 2.1, 1.2, i % 2 ? p.accent : p.leafLight);
            }
            ellipse(g, 0, 4, 3, 1.4, p.leafLight);
        },

        // —— 植物三路：再补八种，笔法同前，尺寸都留在一个 tile 内 ——
        // 菟丝子：无叶的缠绕细茎 + 穗状小花球，藤黄点染。
        dodder(g, p, v) {
            pad(g, 0, 8, 10.5, 3.2, p.air, 0.3);
            stem(g, -10, 10, -5, -6, 2, 4, p.accent, 1.1, p.leafDark);
            stem(g, 2, 4, 6, -4, 10, 9, p.accent, 1.1, p.leafDark);
            stem(g, -9, -4, -2, -9, 8, -7, p.accent, 1, p.leafDark);
            [[-7, 2], [-1, -4 + v], [5, 1], [7, -7], [-5, -7]].forEach(([x, y], i) => {
                ellipse(g, x, y, 1.9, 1.6, i % 2 ? p.air : p.rockLight);
                ellipse(g, x, y, 1.1, 0.9, p.accent);
            });
            leaf(g, -6, 9.5, 4, 1.6, p.leaf, p.leafLight);
            leaf(g, 6, 10, 4, 1.6, p.leafLight, p.leaf);
        },
        // 卷柏：扁平放射的二叉分枝，像一小丛绿珊瑚，顶端结孢子叶穗。
        spikemoss(g, p, v) {
            pad(g, 0, 7, 11, 3.4, p.air, 0.3);
            for (let i = 0; i < 5; i++) {
                const a = -Math.PI / 2 + (i - 2) * 0.42, len = 12 - Math.abs(i - 2) * 1.8;
                const x = Math.cos(a) * len, y = 6 + Math.sin(a) * len * 0.9;
                stem(g, 0, 8, x * 0.5, 8 + (y - 8) * 0.6, x, y, i % 2 ? p.leafLight : p.leaf, 1.6, p.air);
                ellipse(g, x, y, 1.5, 1.1, i % 2 ? p.leaf : p.leafLight);
            }
            ellipse(g, 0, -4.6 + v, 1.5, 2.2, p.accent);
            ellipse(g, 0, 9, 5, 1.4, p.leafDark);
        },
        // 石韦：匍匐根状茎上竖起几片革质披针叶，叶背点锈色孢子囊群。
        pyrrosia(g, p, v) {
            pad(g, 0, 8, 10.5, 3.2, p.air, 0.3);
            line(g, [[-11, 10], [-4, 9], [4, 10], [11, 9]], p.trunk, 1.6);
            [[-7, -0.3], [0, 0], [7, 0.3]].forEach(([x, lean], i) => {
                const top = -9 + (i % 2) * 2 + v * 1.5, mid = (9 + top) / 2, tip = x + lean * 12;
                poly(g, [[x - 3.2, 9], [x - 1.9 + lean * 6, mid], [tip - 0.6, top - 0.9],
                    [tip + 0.9, top], [x + 1.9 + lean * 6, mid], [x + 3.2, 9]], p.air);
                poly(g, [[x - 2.4, 9], [x - 1.2 + lean * 6, mid], [tip - 0.3, top],
                    [tip + 0.3, top + 0.6], [x + 1.2 + lean * 6, mid], [x + 2.4, 9]],
                    i % 2 ? p.leafLight : p.leaf);
                line(g, [[x, 9], [x + lean * 6, mid], [tip, top + 0.8]], p.leafDark, 0.8);
            });
            [[-9, 3], [0, -3], [9, 3]].forEach(([x, y], i) =>
                ellipse(g, x, y, 1.3, 1, i % 2 ? p.accent : p.rockLight));
        },
        // 金线莲：深色绒叶上描金线叶脉，低矮莲座 + 一枝细花序。
        jewelOrchid(g, p, v) {
            pad(g, 0, 7, 11, 3.6, p.air, 0.32);
            [[-6, 4.5, 5, 3], [6, 4.5, 5, 3], [0, 1.5, 5.6, 3.4]].forEach(([x, y, rx, ry], i) =>
                rimLeaf(g, x, y, rx, ry, i === 2 ? p.leafDark : p.leaf, p.accent, p.air));
            [[-6, 4.5, 5], [6, 4.5, 5], [0, 1.5, 5.4]].forEach(([x, y, r]) => {
                line(g, [[x - r * 0.7, y], [x + r * 0.7, y - r * 0.1]], p.accent, 0.7);
                line(g, [[x - r * 0.3, y - r * 0.28], [x + r * 0.2, y + r * 0.3]], p.accent, 0.6);
            });
            stem(g, 0, 10, 1, 0, 0.5, -9 + v, p.leafLight, 1.1, p.air);
            for (let k = 0; k < 4; k++) {
                ellipse(g, 0.5 + (k % 2 ? 1.6 : -1.6), -5 - k * 1.2 + v, 1.2, 0.9, k % 2 ? p.air : p.rockLight);
            }
            ellipse(g, 0, 10.5, 5, 1.3, p.leafDark);
        },
        // 鹿蹄草：贴地的圆叶莲座 + 一枝直立花葶，小花钟状下垂。
        pyrola(g, p, v) {
            pad(g, 0, 8, 10.5, 3.2, p.air, 0.3);
            [[-6.5, 6, 4.2], [6.5, 6, 4.2], [0, 7.5, 4.6]].forEach(([x, y, r], i) => {
                rimBlob(g, x, y, r, r * 0.62, i % 2 ? p.leafLight : p.leaf, p.air);
                line(g, [[x - r * 0.6, y], [x + r * 0.6, y]], p.leafDark, 0.7);
            });
            stem(g, 0, 9, -1.5, -2, 0.5, -8 + v, p.leafDark, 1.3, p.air);
            for (let k = 0; k < 4; k++) {
                const y = -7.5 + k * 2.2 + v, side = k % 2 ? 1 : -1;
                line(g, [[0.5, y], [0.5 + side * 1.6, y + 0.4]], p.leafDark, 0.7);
                ellipse(g, 0.5 + side * 2.4, y + 0.8, 1.7, 1.2, k % 2 ? p.air : p.rockLight);
            }
        },
        // 酢浆草：三片倒心形小叶成掌，花小而五瓣。
        oxalis(g, p, v) {
            pad(g, 0, 8, 10, 3.2, p.air, 0.3);
            [[-5, 3], [5, 3], [0, -1]].forEach(([x, y], i) => {
                line(g, [[0, 10], [x * 0.6, y + 4], [x, y + 1.5]], p.leafDark, 1);
                for (let k = 0; k < 3; k++) {
                    const a = k * TAU / 3 - Math.PI / 2 + i;
                    rimLeaf(g, x + Math.cos(a) * 2.4, y + Math.sin(a) * 2.4, 2.6, 2.2,
                        i === 2 ? p.leafLight : p.leaf, p.air, p.air);
                }
            });
            line(g, [[-1, 3], [-6, -4 + v]], p.leafDark, 0.8);
            for (let k = 0; k < 5; k++) petal(g, -6, -6 + v, 2.2, k % 2 ? p.accent : p.air, k * TAU / 5);
            ellipse(g, -6, -6 + v, 0.9, 0.9, p.leafLight);
        },
        // 紫云英：匍匐茎上羽状小叶成对，顶端托起一把小球花。
        astragalus(g, p, v) {
            pad(g, 0, 8, 11, 3.2, p.air, 0.3);
            stem(g, -10, 10, -4, 2, 3, 6, p.leafDark, 1.4, p.air);
            stem(g, -3, 9, 2, 0, 9, 3, p.leafDark, 1.4, p.air);
            [[-6, 6.5], [0, 7.5], [5, 5.5]].forEach(([x, y], i) => {
                for (let k = -1; k <= 1; k++) {
                    rimLeaf(g, x + k * 2.2, y + Math.abs(k) * 0.6, 1.8, 1.2,
                        i % 2 ? p.leafLight : p.leaf, p.air, p.air);
                }
            });
            [[-8, 1], [2, -2 + v], [9, 0]].forEach(([x, y], i) => {
                line(g, [[x * 0.6, 6], [x, y + 1.5]], p.leaf, 1);
                for (let k = 0; k < 6; k++) {
                    const a = k * TAU / 6 + v;
                    ellipse(g, x + Math.cos(a) * 1.9, y + Math.sin(a) * 1.6, 1.3, 1,
                        i === 1 ? p.accent : p.air);
                }
                ellipse(g, x, y, 1.2, 1, p.leafLight);
            });
        },
        // 菱角：浮水的菱形叶盘，水下挂一枚两角上翘的果实。
        waterChestnut(g, p, v) {
            ring(g, 0, 4, 11.5, 5.2, p.air, 1);
            [[-6, 2, 4.2], [1, -1 + v, 4.8], [7, 4, 3.8]].forEach(([x, y, r], i) => {
                poly(g, [[x - r, y], [x, y - r * 0.55], [x + r, y], [x, y + r * 0.55]], p.air);
                poly(g, [[x - r + 0.8, y], [x, y - r * 0.55 + 0.7], [x + r - 0.8, y], [x, y + r * 0.55 - 0.7]],
                    i % 2 ? p.leafLight : p.leaf);
                line(g, [[x - r + 1.4, y], [x + r - 1.4, y]], p.leafDark, 0.7);
            });
            poly(g, [[-4, 6], [0, 8], [4, 6], [6.5, 2.5], [3, 5], [0, 4.6], [-3, 5], [-6.5, 2.5]], p.air);
            poly(g, [[-3.4, 6.2], [0, 7.4], [3.4, 6.2], [5.4, 3.6], [2.6, 5.4], [0, 5.2], [-2.6, 5.4], [-5.4, 3.6]], p.trunk);
            ellipse(g, 0, 6.4, 1.2, 0.8, p.accent);
            line(g, [[-1, 8.4], [-2.5, 10.5]], p.leafDark, 0.7);
            line(g, [[1, 8.4], [2.5, 10.5]], p.leafDark, 0.7);
        }
    };

    // 空气 painter 仍画在原来的一个粒子槽里，不增加粒子配额。
    const AIR_PAINTERS = {
        dust(g, p, v) {
            ellipse(g, 0, 0, 1.4 + v, 1.1, p.accent);
            line(g, [[-4, 2], [-2, 1]], p.air, 0.65);
        },
        seed(g, p) {
            ellipse(g, 0, 0, 2, 3.4, p.accent);
            for (let i = -1; i <= 1; i++) line(g, [[0, -2], [i * 3, -5]], p.air, 0.55);
        },
        petal(g, p, v) { petal(g, 0, 0, 4, p.accent, v * 2); },
        scale(g, p) {
            poly(g, [[0, -4], [3.5, -1], [2.5, 3], [0, 4.5], [-2.5, 3], [-3.5, -1]], p.air);
            line(g, [[-2.5, 2], [0, -2], [2.5, 2]], p.accent, 0.6);
        },
        leaf(g, p, v) {
            g.save(); g.rotate(v * 2); leaf(g, 0, 0, 4.5, 2.4, p.accent, p.leafDark); g.restore();
        },
        fluff(g, p) {
            ellipse(g, 0, 0, 2.4, 2.4, p.air);
            [[-2, -1], [1, -2], [2, 1], [0, 2]].forEach(([x, y]) => ellipse(g, x, y, 1.5, 1.5, p.air));
            ellipse(g, 0, 0, 1, 1, p.accent);
        },
        chaff(g, p, v) {
            poly(g, [[-3, 1], [2, -3 + v], [4, -1], [-1, 3]], p.accent);
            line(g, [[-3, 1], [4, -1]], p.air, 0.55);
        },
        bubble(g, p) {
            ring(g, 0, 0, 3.5, 3.5, p.air, 0.9);
            ellipse(g, -1, -1, 0.8, 0.8, p.accent);
        },
        frostNeedle(g, p, v) {
            for (let i = 0; i < 3; i++) {
                const a = i * Math.PI / 3 + v;
                line(g, [[-Math.cos(a) * 4, -Math.sin(a) * 4], [Math.cos(a) * 4, Math.sin(a) * 4]], p.air, 0.8);
            }
            ellipse(g, 0, 0, 1, 1, p.accent);
        },
        cloudSwirl(g, p, v) { spiral(g, 4 + v, p.air, 0.9, 1.25); }
    };

    function paintTree(g, p, motif, variant) {
        g.lineCap = "round";
        g.fillStyle = p.trunk;
        g.fillRect(-3, 2, 6, 29);
        g.strokeStyle = p.trunk;
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(0, 18); g.lineTo(-10, 29); g.moveTo(0, 20); g.lineTo(11, 29);
        g.stroke();

        if (motif === "pine") {
            poly(g, [[0, -38], [-24, 2], [24, 2]], p.leafDark);
            poly(g, [[0, -30], [-27, 10], [27, 10]], p.leaf);
            poly(g, [[0, -18], [-30, 22], [30, 22]], p.leafLight);
            poly(g, [[0, -30], [-8, -5], [4, -8]], p.leafLight);
        } else if (motif === "bamboo") {
            [-12, 0, 12].forEach((x, i) => {
                const top = -34 + i * 7 + variant * 2;
                g.fillStyle = i === 1 ? p.leafLight : p.leaf;
                g.fillRect(x - 2, top, 4, 58 - top);
                g.fillStyle = p.leafDark;
                g.fillRect(x - 2, top + 15, 4, 2);
                g.fillRect(x - 2, top + 30, 4, 2);
                ellipse(g, x - 6, top + 9, 8, 2.5, p.leafLight);
                ellipse(g, x + 6, top + 17, 8, 2.5, p.leaf);
            });
        } else if (motif === "mushroom") {
            [[-13, 4, 14], [10, 9, 11], [0, -5, 17]].forEach(([x, y, r], i) => {
                g.fillStyle = i === 1 ? p.rockLight : p.trunk;
                g.fillRect(x - 2, y, 4, 24 - y);
                ellipse(g, x, y, r, r * 0.55, i === 1 ? p.leafLight : p.leaf);
                ellipse(g, x - r * 0.25, y - 2, r * 0.22, r * 0.12, p.accent);
            });
        } else if (motif === "reed") {
            for (let i = 0; i < 7; i++) {
                const x = (i - 3) * 5 + variant;
                const top = -24 + (i % 3) * 7;
                g.strokeStyle = i % 2 ? p.leafLight : p.leaf;
                g.lineWidth = 2;
                g.beginPath(); g.moveTo(x, 28); g.quadraticCurveTo(x + 3, 4, x, top); g.stroke();
                ellipse(g, x, top, 2.2, 6, p.accent);
            }
        } else if (motif === "willow") {
            ellipse(g, 0, -12, 25, 18, p.leafDark);
            ellipse(g, -10, -19, 18, 14, p.leaf);
            ellipse(g, 12, -16, 17, 15, p.leafLight);
            g.strokeStyle = p.leafLight;
            g.lineWidth = 2;
            for (let i = -3; i <= 3; i++) {
                g.beginPath(); g.moveTo(i * 6, -19); g.quadraticCurveTo(i * 7, 2, i * 5, 23); g.stroke();
            }
        } else {
            ellipse(g, -13, -9, 17, 17, p.leafDark);
            ellipse(g, 12, -12, 18, 18, p.leafDark);
            ellipse(g, 0, -26, 17, 16, p.leafDark);
            ellipse(g, -12, -13, 14, 14, p.leaf);
            ellipse(g, 11, -16, 14, 15, p.leafLight);
            ellipse(g, 0, -28, 13, 13, motif === "blossom" ? p.accent : p.leafLight);
            if (motif === "blossom") {
                [[-15, -20], [8, -28], [16, -8], [-3, -8]].forEach(([x, y]) => ellipse(g, x, y, 2.2, 1.5, p.air));
            }
        }
    }

    function paintRock(g, p, variant) {
        const shift = variant % 2 ? 3 : -2;
        poly(g, [[-16 + shift, 13], [-13, -8], [-2, -16], [13, -10], [17, 8], [7, 16]], p.rock);
        poly(g, [[-13, -8], [-2, -16], [4, -4], [-4, 7], [-16 + shift, 13]], p.rockLight);
        g.strokeStyle = p.groundDark;
        g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(4, -4); g.lineTo(13, -10); g.lineTo(17, 8); g.stroke();
    }

    function paintRatTree(g, p, variant) {
        // 专用 D 不走 broadleaf/pine：土灶洞、苔石与余烬组成子鼠的树格剪影。
        ellipse(g, 0, 15, 25, 10, p.groundDark);
        ellipse(g, -7, 5, 19, 17, p.rock);
        ellipse(g, 7, 7, 18, 15, p.rockLight);
        poly(g, [[-19, 11], [-13, -8], [-2, -18 + variant], [12, -12], [20, 11]], p.rock);
        g.fillStyle = p.groundDark;
        g.beginPath(); g.moveTo(-10, 16); g.lineTo(-10, 2);
        g.arc(0, 2, 10, Math.PI, 0); g.lineTo(10, 16); g.closePath(); g.fill();
        g.fillStyle = "#1b1715";
        g.beginPath(); g.moveTo(-7, 16); g.lineTo(-7, 3);
        g.arc(0, 3, 7, Math.PI, 0); g.lineTo(7, 16); g.closePath(); g.fill();
        poly(g, [[-4, 13], [0, 6 + variant], [4, 13]], p.accent);
        poly(g, [[-2, 13], [1, 9], [3, 13]], p.air);
        [[-15, 5], [-7, -8], [5, -11], [14, 3], [9, 14]].forEach(([x, y], i) =>
            ellipse(g, x, y, 2.4 + (i % 2), 1.4, i % 2 ? p.leafLight : p.leaf));
        ellipse(g, -18, 16, 5, 3, p.rockLight);
        ellipse(g, 18, 15, 4, 2.5, p.rock);
    }

    function paintDrywood(ctx, x, y, p, variant) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate((variant - 1.5) * 0.08);
        line(ctx, [[-8, 4], [-2, 0], [3, -4], [8, -5]], p.trunk, 1.6);
        line(ctx, [[-2, 0], [-4, -5], [-7, -7]], p.trunk, 1.2);
        line(ctx, [[1, -2], [3, -8], [6, -10]], p.rockLight, 1.1);
        line(ctx, [[3, -3], [7, 0], [10, 1]], p.trunk, 1.1);
        line(ctx, [[-5, 2], [-8, -1]], p.rockLight, 0.9);
        ctx.restore();
    }

    function drawRealmDetail(ctx, frame, x, y, tileType, cx, cy, p, art, variant) {
        const paint = DETAIL_PAINTERS[art.detail];
        if (!paint) return;
        const T = frame.T, attachment = tileType === T.TREE || tileType === T.ROCK;
        if (!attachment && tileType !== T.FLOOR && tileType !== T.PATH && tileType !== T.PLANT) return;
        const h = hash(x, y, attachment ? 73 : 79), rich = levelOf() === 2;
        if (h >= (attachment ? (rich ? 0.72 : 0.42) : (rich ? 0.22 : 0.09))) return;
        ctx.save();
        ctx.globalAlpha = attachment ? 0.76 : 0.62;
        ctx.translate(cx + (hash(x, y, 83) - 0.5) * (attachment ? 15 : 12),
            cy + (attachment ? (tileType === T.TREE ? 18 : 11) : (hash(x, y, 89) - 0.5) * 10));
        ctx.rotate((hash(x, y, 97) - 0.5) * (attachment ? 0.8 : TAU));
        ctx.scale(attachment ? 0.42 : 0.56, attachment ? 0.42 : 0.56);
        paint(ctx, p, hash(x, y, 101));
        ctx.restore();
    }

    function floraOf(frame) {
        return (frame && (REALM_FLORA[frame.zid] || REALM_FLORA[frame.realm])) || null;
    }

    // 植物贴花：只落在草格/地格/路格上，直接落墨、不进精灵缓存（树格缓存计数另有测试钉着）。
    // 草木要立着长，所以只给小幅倾斜，不做贴花那种整圈旋转。
    function drawRealmFlora(ctx, frame, x, y, tileType, cx, cy, p) {
        const list = floraOf(frame), T = frame.T;
        if (!list || !list.length) return;
        const onPlant = tileType === T.PLANT;
        if (!onPlant && tileType !== T.FLOOR && tileType !== T.PATH) return;
        const realm = realmOf(frame), rich = levelOf() === 2;
        const kind = onPlant ? "plant" : (tileType === T.FLOOR ? "floor" : "path");
        const rate = Math.min(FLORA_CAP, FLORA_DENSITY[kind][rich ? "rich" : "light"] * (FLORA_CROWD[realm] || 1));
        if (hash(x, y, 107) >= rate) return;
        // 物种按 2×2 小块取，同种草木连成片；再让少数格按 hash 跳出自己那一小块，取同界另一种，
        // 片缘就不至于刀切一样齐，但主体仍按块连片。
        const span = Math.min(list.length, FLORA_SPAN[kind]);
        const patch = Math.floor(hash(x >> 1, y >> 1, 109) * span) % span;
        const pick = hash(x, y, 157) < FLORA_STRAY
            ? (patch + 1 + Math.floor(hash(x, y, 163) * (span - 1))) % span
            : patch;
        const paint = DETAIL_PAINTERS[list[pick]];
        if (!paint) return;
        const gain = FLORA_GAIN[realm] || 1;
        const base = onPlant ? 0.8 : 0.56;
        const size = base * (0.85 + hash(x, y, 137) * 0.2) * gain;
        ctx.save();
        ctx.globalAlpha = Math.min(1, (onPlant ? 0.78 : 0.5) * (FLORA_INK[realm] || 1));
        // 放大后往格心收一点，保证整株仍落在一个 tile 内。
        ctx.translate(cx + (hash(x, y, 113) - 0.5) * 6, cy + (onPlant ? 3 : 1.5) - (size - base) * 5 + (hash(x, y, 127) - 0.5) * 3);
        ctx.rotate((hash(x, y, 131) - 0.5) * 0.3);
        ctx.scale(size, size);
        paint(ctx, p, hash(x, y, 139));
        ctx.restore();
    }

    // 草格：叶形 / 高度 / 朝向 / 是否开花全按 hash 取，同一片草不再每格一个样。
    function paintGrassTile(ctx, p, x, y, cx, cy, ts) {
        const shape = Math.floor(hash(x, y, 131) * 3);
        const height = 9 + hash(x, y, 137) * 6;
        const lean = (hash(x, y, 139) - 0.5) * 0.9;
        const blades = 3 + Math.floor(hash(x, y, 143) * 3);
        const bloom = hash(x, y, 149) < 0.34;
        const sway = Math.sin(motionTime(ts) / 1400 + hash(x, y, 151) * TAU) * 0.06;
        ctx.save();
        ctx.globalAlpha = 0.62;
        ctx.lineCap = "round";
        ctx.translate(cx + lean * 2, cy + 9);
        ctx.rotate(lean * 0.3 + sway);
        for (let i = 0; i < blades; i++) {
            const n = i - (blades - 1) / 2;
            const bx = n * 3.2, tipX = bx + n * 2.4 + lean * 3, tipY = -height * (1 - Math.abs(n) * 0.16);
            const color = i % 2 ? p.leafLight : p.leaf;
            ctx.beginPath();
            if (shape === 0) {
                ctx.strokeStyle = color;
                ctx.lineWidth = 1.4;
                ctx.moveTo(bx, 0);
                ctx.quadraticCurveTo(bx + n * 1.5, tipY * 0.5, tipX, tipY);
                ctx.stroke();
            } else if (shape === 1) {
                ctx.fillStyle = color;
                ctx.moveTo(bx - 1.6, 0);
                ctx.quadraticCurveTo(bx - 1, tipY * 0.55, tipX, tipY);
                ctx.quadraticCurveTo(bx + 2.4, tipY * 0.5, bx + 1.6, 0);
                ctx.closePath();
                ctx.fill();
            } else {
                ctx.fillStyle = color;
                ctx.moveTo(bx - 2.2, 0);
                ctx.quadraticCurveTo(bx - 3, tipY * 0.6, tipX, tipY);
                ctx.quadraticCurveTo(bx + 3.4, tipY * 0.6, bx + 2.2, 0);
                ctx.closePath();
                ctx.fill();
                ctx.strokeStyle = p.leafDark;
                ctx.lineWidth = 0.6;
                ctx.beginPath();
                ctx.moveTo(bx, 0);
                ctx.quadraticCurveTo(bx + n, tipY * 0.5, tipX, tipY);
                ctx.stroke();
            }
            if (bloom && i % 2 === 0) {
                ctx.fillStyle = i % 4 ? p.accent : p.air;
                ctx.beginPath();
                ctx.ellipse(tipX, tipY, 1.5, 1.5, 0, 0, TAU);
                ctx.fill();
            }
        }
        ctx.restore();
    }

    function sprite(key, paint) {
        if (cache.has(key)) return cache.get(key);
        const doc = root.document;
        if (!doc || typeof doc.createElement !== "function") return null;
        try {
            const c = doc.createElement("canvas");
            c.width = c.height = 128;
            const g = c.getContext("2d");
            if (!g) return null;
            g.scale(128 / 96, 128 / 96);
            g.translate(48, 48);
            paint(g);
            if (cache.size >= 64) cache.delete(cache.keys().next().value);
            cache.set(key, c);
            bakes++;
            return c;
        } catch (e) {
            return null;
        }
    }

    function stamp(ctx, key, paint, x, y, size, rot) {
        const s = sprite(key, paint);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot || 0);
        if (s) {
            ctx.drawImage(s, -size / 2, -size / 2, size, size);
        } else {
            ctx.scale(size / 96, size / 96);
            paint(ctx);
        }
        ctx.restore();
        draws++;
    }

    function drawGround(ctx, frame) {
        const p = presetOf(frame), art = artOf(frame);
        if (!ctx || !frame || !frame.grid || !p) return;
        const level = levelOf();
        if (!level) return;
        const groundPaint = art && GROUND_PAINTERS[art.ground];
        const { x0, x1, y0, y1, tile, ox, oy, T, walkable, grid } = frame;
        const ts = motionTime(frame.ts);
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const i = y * frame.width + x, t = grid[i];
                if (t === T.WALL) continue;
                const px = x * tile + ox, py = y * tile + oy, h = hash(x, y, 17);
                if (t === T.TREE || t === T.ROCK) {
                    ctx.globalAlpha = 0.12;
                    ellipse(ctx, px + tile * 0.58, py + tile * 0.72, tile * 0.55, tile * 0.24, p.groundDark);
                    ctx.globalAlpha = 1;
                }
                if (walkable[t] && h < (level === 2 ? 0.82 : 0.46)) {
                    ctx.globalAlpha = level === 2 ? 0.2 : 0.12;
                    ellipse(ctx, px + tile * (0.2 + h), py + tile * (0.3 + hash(x, y, 19) * 0.45),
                        tile * (0.08 + h * 0.08), tile * 0.035, h > 0.5 ? p.ground : p.groundDark);
                    ctx.globalAlpha = 1;
                }
                const gh = hash(x, y, 61);
                if (groundPaint && (walkable[t] || t === T.WATER) && gh < (level === 2 ? 0.52 : 0.2)) {
                    ctx.save();
                    ctx.globalAlpha = level === 2 ? 0.3 : 0.2;
                    ctx.translate(px + tile * (0.3 + hash(x, y, 67) * 0.4),
                        py + tile * (0.38 + hash(x, y, 71) * 0.32));
                    ctx.rotate(Math.floor(hash(x, y, 73) * 4) * Math.PI / 2);
                    ctx.scale(tile / 32, tile / 32);
                    groundPaint(ctx, p, hash(x, y, 77) * 0.8);
                    ctx.restore();
                }
                if (t === T.WATER) {
                    const a = 0.12 + 0.08 * Math.sin(ts / 700 + x + y);
                    ctx.globalAlpha = a;
                    ctx.strokeStyle = p.air;
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.moveTo(px + 7, py + 17 + Math.sin(ts / 900 + x) * 2);
                    ctx.lineTo(px + 24, py + 17 + Math.sin(ts / 900 + x) * 2);
                    ctx.stroke();
                    ctx.globalAlpha = 1;
                }
            }
        }
    }

    function drawTile(ctx, frame, x, y, tileType, ox, oy, ts) {
        const p = presetOf(frame), art = artOf(frame);
        if (!ctx || !frame || !p || !levelOf()) return false;
        const T = frame.T, tile = frame.tile, style = presetId(frame);
        const cx = x * tile + tile / 2 + ox, cy = y * tile + tile / 2 + oy;
        const variant = Math.floor(hash(x, y, 23) * 4);
        if (tileType === T.TREE) {
            const sway = Math.sin(motionTime(ts) / 1500 + hash(x, y, 29) * TAU) * 0.018;
            stamp(ctx, "tree|" + style + "|" + cacheRealm(frame) + "|" + frame.motif + "|" + variant,
                (g) => style === "D" ? paintRatTree(g, p, variant) : paintTree(g, p, frame.motif, variant),
                cx, cy + 3, 42, sway + (variant - 1.5) * 0.012);
            if (art && Array.isArray(frame.drySpots) && frame.drySpots.some((spot) => spot && spot.x === x && spot.y === y) &&
                !(Array.isArray(frame.opened) && frame.opened.includes(frame.drywoodId))) {
                paintDrywood(ctx, cx, cy + 16, p, variant);
            }
            if (art) drawRealmDetail(ctx, frame, x, y, tileType, cx, cy, p, art, variant);
            return true;
        }
        if (tileType === T.ROCK) {
            stamp(ctx, "rock|" + style + "|" + cacheRealm(frame) + "|" + variant,
                (g) => paintRock(g, p, variant), cx, cy + 2, 31, (variant - 1.5) * 0.035);
            if (art) drawRealmDetail(ctx, frame, x, y, tileType, cx, cy, p, art, variant);
            return true;
        }
        if (tileType === T.PLANT) {
            paintGrassTile(ctx, p, x, y, cx, cy, ts);
            drawRealmFlora(ctx, frame, x, y, tileType, cx, cy, p);
        } else if (tileType === T.FLOOR || tileType === T.PATH) {
            drawRealmFlora(ctx, frame, x, y, tileType, cx, cy, p);
        }
        if (art) drawRealmDetail(ctx, frame, x, y, tileType, cx, cy, p, art, variant);
        return false;
    }

    function drawParticle(ctx, p, style, art, x, y, ts, h) {
        ctx.save();
        ctx.translate(x, y);
        const paint = art && AIR_PAINTERS[art.air];
        if (paint) {
            const speed = art.air === "frostNeedle" ? 2600 : art.air === "cloudSwirl" ? 1900 : 1500;
            ctx.rotate(ts / speed + h * TAU);
            ctx.globalAlpha = 0.62;
            paint(ctx, p, h);
        } else if (style === "A") {
            ctx.rotate(ts / 1700 + h * TAU);
            ctx.globalAlpha = 0.55;
            ellipse(ctx, 0, 0, 3.4, 1.5, p.accent);
            ctx.strokeStyle = p.leafDark;
            ctx.lineWidth = 0.7;
            ctx.beginPath(); ctx.moveTo(-2.5, 0); ctx.lineTo(2.5, 0); ctx.stroke();
        } else if (style === "B") {
            const pulse = 0.55 + 0.45 * Math.sin(ts / 520 + h * TAU);
            ctx.globalAlpha = 0.12 * pulse;
            ellipse(ctx, 0, 0, 5, 5, p.air);
            ctx.globalAlpha = 0.85 * pulse;
            ellipse(ctx, 0, 0, 1.6, 1.6, p.accent);
        } else {
            ctx.globalAlpha = 0.5 + 0.25 * Math.sin(ts / 800 + h * TAU);
            ellipse(ctx, 0, 0, 1.5, 1.5, p.accent);
            ctx.fillStyle = p.air;
            ctx.fillRect(-0.5, -3, 1, 1.5);
        }
        ctx.restore();
    }

    function drawAir(ctx, frame) {
        const p = presetOf(frame), art = artOf(frame);
        if (!ctx || !frame || !frame.grid || !p) { lastAirParticles = 0; return; }
        const level = levelOf();
        if (!level || frame.airOn === false) { lastAirParticles = 0; return; }
        const style = presetId(frame), cap = AIR_CAP[level === 2 ? "rich" : "light"];
        const density = level === 2 ? 0.052 : 0.02;
        const ts = motionTime(frame.ts);
        let particles = 0, wisps = 0;
        for (let y = frame.y0; y <= frame.y1; y++) {
            for (let x = frame.x0; x <= frame.x1; x++) {
                const i = y * frame.width + x;
                if (frame.fogOn && frame.fov && !frame.fov[i]) continue;
                if (frame.grid[i] === frame.T.WALL) continue;
                const h = hash(x, y, 37);
                if (particles < cap && h < density) {
                    const px = x * frame.tile + frame.ox + frame.tile * (0.2 + hash(x, y, 41) * 0.6);
                    const py = y * frame.tile + frame.oy + frame.tile * (0.2 + hash(x, y, 43) * 0.6);
                    const drift = Math.sin(ts / 1200 + h * TAU) * 5;
                    drawParticle(ctx, p, style, art, px + drift, py - (ts / 90 + h * 20) % 12, ts, h);
                    particles++;
                }
                if (wisps < (level === 2 ? 10 : 4) && h > 0.972) {
                    ctx.save();
                    ctx.globalAlpha = level === 2 ? 0.09 : 0.055;
                    ellipse(ctx, x * frame.tile + frame.ox + frame.tile / 2 + Math.sin(ts / 1800 + x) * 6,
                        y * frame.tile + frame.oy + frame.tile * 0.7, frame.tile * 0.75, frame.tile * 0.16, p.mist);
                    ctx.restore();
                    wisps++;
                }
            }
        }
        lastAirParticles = particles;
    }

    function caveInFov(frame, door) {
        if (!frame.fogOn) return true;
        if (!frame.fov) return false;
        const tile = Number(frame.tile), width = Number(frame.width), height = Number(frame.height);
        const ox = Number(frame.ox) || 0, oy = Number(frame.oy) || 0;
        if (!(tile > 0) || !(width > 0) || !(height > 0)) return false;
        const x = Math.floor((door.x - ox) / tile), y = Math.floor((door.y - oy) / tile);
        return x >= 0 && y >= 0 && x < width && y < height && !!frame.fov[y * width + x];
    }

    function paintCaveSeal(ctx, broken) {
        ctx.lineCap = "round";
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = "#9edce0";
        if (!broken) {
            ctx.globalAlpha = 0.62;
            ctx.beginPath();
            ctx.moveTo(-13, 5); ctx.lineTo(-13, -3);
            ctx.arc(0, -3, 13, Math.PI, 0);
            ctx.lineTo(13, 5); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(0, -15); ctx.lineTo(4, -8); ctx.lineTo(0, -1); ctx.lineTo(-4, -8);
            ctx.closePath(); ctx.stroke();
            ctx.globalAlpha = 0.38;
            ctx.beginPath();
            ctx.moveTo(-7, 4); ctx.lineTo(7, 4);
            ctx.moveTo(-5, 8); ctx.lineTo(5, 8); ctx.stroke();
            return;
        }
        ctx.globalAlpha = 0.26;
        ctx.strokeStyle = "#80b5bd";
        ctx.beginPath(); ctx.arc(0, -3, 13, Math.PI, Math.PI * 1.28); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -3, 13, Math.PI * 1.72, TAU); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-8, 2); ctx.lineTo(-5, -1); ctx.lineTo(-3, 3);
        ctx.moveTo(7, 4); ctx.lineTo(5, 0); ctx.lineTo(3, 4); ctx.stroke();
        ctx.fillStyle = "#6f929b";
        ctx.globalAlpha = 0.42;
        poly(ctx, [[-12, -6], [-9, -8], [-10, -3], [-13, -2]], ctx.fillStyle);
        poly(ctx, [[9, -4], [12, -1], [10, 2], [8, 0]], ctx.fillStyle);
        poly(ctx, [[2, 10], [4, 8], [6, 11], [4, 13]], ctx.fillStyle);
    }

    function paintCaveMotion(ctx, ts, h, rich) {
        const drips = rich ? 2 : 1;
        for (let i = 0; i < drips; i++) {
            const phase = (ts / (1500 + i * 370) + h + i * 0.43) % 1;
            ctx.globalAlpha = 0.22 + 0.35 * Math.sin(Math.PI * phase);
            ellipse(ctx, -8 + i * 13 + (h - 0.5) * 4, -9 + phase * 25,
                1.05, 2.2, "#9bdde4");
        }
        ctx.strokeStyle = "#82cbd3";
        ctx.lineWidth = 0.8;
        const echoes = rich ? 2 : 1;
        for (let i = 0; i < echoes; i++) {
            let phase = (ts / (2400 + i * 330) + h + i * 0.5) % 1;
            if (phase < 0) phase += 1;
            ctx.globalAlpha = (1 - phase) * 0.2;
            ctx.beginPath();
            ctx.ellipse(0, 3, 8 + phase * 14, 5 + phase * 9, 0, 0, TAU);
            ctx.stroke();
        }
    }

    function paintCave(ctx, door, tile, ts, rich) {
        const h = hash(door.x, door.y, 47);
        const scale = Math.max(0.75, Math.min(1.4, (Number(tile) || 32) / 32));
        ctx.save();
        ctx.translate(door.x, door.y);
        ctx.scale(scale, scale);
        ctx.fillStyle = "#142934";
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        ctx.moveTo(-22, 20); ctx.lineTo(-22, -2);
        ctx.arc(0, -2, 22, Math.PI, 0);
        ctx.lineTo(22, 20); ctx.lineTo(13, 20); ctx.lineTo(13, -1);
        ctx.arc(0, -1, 13, 0, Math.PI, true);
        ctx.lineTo(-13, 20); ctx.closePath(); ctx.fill("evenodd");
        ctx.fillStyle = "#06131d";
        ctx.globalAlpha = door.broken ? 0.08 : 0.16;
        ellipse(ctx, 0, 1, 13, 17, ctx.fillStyle);
        ctx.globalAlpha = 0.14;
        ellipse(ctx, 0, -3, 12, 14, "#71c7d1");
        ctx.globalAlpha = 0.78;
        [[-10, -13, 6], [0, -15, 8], [10, -12, 5]].forEach(([x, y, length], i) => {
            poly(ctx, [[x - 2.6, y], [x + 2.6, y], [x + (h - 0.5) * 2, y + length]],
                i === 1 ? "#294652" : "#1d3541");
        });
        paintCaveSeal(ctx, !!door.broken);
        paintCaveMotion(ctx, ts, h, rich);
        ctx.restore();
    }

    function drawCave(ctx, frame) {
        lastCaveEffects = 0;
        const level = levelOf();
        if (!ctx || !frame || !level || frame.airOn === false || !Array.isArray(frame.doors) || !frame.doors.length) return 0;
        const ts = motionTime(frame.ts), rich = level === 2;
        for (let i = 0; i < frame.doors.length && lastCaveEffects < CAVE_CAP; i++) {
            const door = frame.doors[i];
            if (!door || !Number.isFinite(door.x) || !Number.isFinite(door.y) || !caveInFov(frame, door)) continue;
            paintCave(ctx, door, frame.tile, ts, rich);
            lastCaveEffects++;
        }
        return lastCaveEffects;
    }

    function draw(ctx, frame, phase) {
        if (phase === "ground") drawGround(ctx, frame);
        else if (phase === "air") drawAir(ctx, frame);
        else if (phase === "tile") return drawTile(ctx, frame, frame.x, frame.y, frame.tileType, frame.ox, frame.oy, frame.ts);
        return false;
    }

    function invalidate() {
        cache.clear();
        lastAirParticles = 0;
        lastCaveEffects = 0;
        lastWeatherParticles = 0;
    }

    // ——— 四期：天气与时辰氛围层 ———
    // 整张图一致、持续存在的表现层：先按区域（frame.zid）推出一套天气与时辰，
    // 再叠一层低 alpha 平涂色罩、撒一层带独立硬上限的天气粒子。
    // 只读 frame：不改任何判定，不动 REALM_ART / PRESETS，也不占空气层那 8/24 的配额。
    // 调用方什么都不传也照常工作（由 zid 推）；显式传 frame.weather / frame.dayPart 就按传的来。
    const WEATHERS = ["clear", "drizzle", "downpour", "snow", "fog", "frost", "sand", "petals"];
    const DAY_PARTS = ["dawn", "noon", "dusk", "night"];
    // 天气粒子另开一张配额，空气层 AIR_CAP 一个粒子都不占。
    const WEATHER_CAP = { light: 72, rich: 180 };
    // 每种天气的出粒：base 是小窗口下的上限比例，share 是窗口大到要靠配额兜底时占配额的几成。
    // 实际密度取两者较小值，于是粒子既铺满整屏（不按扫描顺序堆在上半屏），又永远不破配额。
    const WEATHER_DENSITY = {
        clear: { base: 0, share: 0 },
        drizzle: { base: 0.26, share: 0.55 },
        downpour: { base: 0.7, share: 1 },
        snow: { base: 0.26, share: 0.55 },
        fog: { base: 0.34, share: 0.8 },
        frost: { base: 0.22, share: 0.5 },
        sand: { base: 0.28, share: 0.6 },
        petals: { base: 0.2, share: 0.45 }
    };
    // 时辰色罩：只用 MapMarks.COLORS 那九色，alpha 压在 0.06–0.3，平涂、不渐变、不发光。
    const DAY_TINTS = {
        dawn: [["GAMBOGE", 0.12]],
        noon: [["PAPER", 0.06]],
        dusk: [["CINNABAR", 0.14], ["GAMBOGE", 0.07]],
        night: [["INK", 0.3], ["AZURITE", 0.1]]
    };
    // 天气自带的整图色罩，与时辰色罩叠乘。
    const WEATHER_TINTS = {
        clear: [],
        drizzle: [["SLATE", 0.06]],
        downpour: [["INK", 0.12], ["SLATE", 0.08]],
        snow: [["PAPER", 0.1]],
        fog: [["PAPER", 0.18]],
        frost: [["AZURITE", 0.06], ["PAPER", 0.06]],
        sand: [["OCHRE", 0.14]],
        petals: []
    };
    // 天气粒子画法：坐标一律是「格心为原点、一格 32」 的局部坐标，笔笔不出 ±16。
    // 颜色只从 COLORS 九色取；雨雪用细墨线 / 淡白点，不做发光圆点。
    const WEATHER_PAINTERS = {
        // 细雨：两道又短又淡的细墨斜线。
        drizzle(g, p, C, seed, ts) {
            g.strokeStyle = C.INK;
            g.lineCap = "round";
            g.lineWidth = 0.85;
            for (let i = 0; i < 2; i++) {
                const a = hash(i, seed, 229), b = hash(i, seed, 233);
                const len = 8 + a * 4, travel = 30 - len;
                const x = -12 + b * 20, y = -15 + ((a * 40 + ts / 55) % travel);
                g.globalAlpha = 0.5;
                g.beginPath();
                g.moveTo(x, y);
                g.lineTo(x - 1.6, y + len);
                g.stroke();
            }
        },
        // 大雨：三道又长又浓的墨线，底下再添一道雨脚。
        downpour(g, p, C, seed, ts) {
            g.strokeStyle = C.INK;
            g.lineCap = "round";
            g.lineWidth = 1.25;
            for (let i = 0; i < 3; i++) {
                const a = hash(i, seed, 239), b = hash(i, seed, 241);
                const len = 11 + a * 3, travel = 30 - len;
                const x = -13 + b * 22, y = -15 + ((a * 37 + ts / 38) % travel);
                g.globalAlpha = 0.55;
                g.beginPath();
                g.moveTo(x, y);
                g.lineTo(x - 2.2, y + len);
                g.stroke();
            }
            const s = hash(7, seed, 251);
            g.globalAlpha = 0.4;
            g.lineWidth = 0.9;
            g.beginPath();
            g.moveTo(-9 + s * 12, 13.5);
            g.lineTo(-4 + s * 12, 13.5);
            g.stroke();
        },
        // 飘雪：两粒淡白点，慢慢落、微微横飘。
        snow(g, p, C, seed, ts) {
            for (let i = 0; i < 2; i++) {
                const a = hash(i, seed, 257), b = hash(i, seed, 263);
                const r = 1.1 + a * 0.7, travel = 30 - r * 2;
                const y = -15 + r + ((a * 41 + ts / 150) % travel);
                const x = -11 + b * 20 + Math.sin(ts / 900 + a * TAU) * 1.6;
                g.globalAlpha = 0.85;
                ellipse(g, x, y, r, r, C.PAPER);
            }
        },
        // 浓雾：两道压得很低的纸白横带，缓慢横移；高低按格取，不排成整齐的横条。
        fog(g, p, C, seed, ts) {
            for (let i = 0; i < 2; i++) {
                const a = hash(i, seed, 269), b = hash(i, seed, 271);
                const rx = 11 + a * 3, ry = 2.6 + b * 1.6;
                const x = Math.sin(ts / 1600 + a * TAU) * (14 - rx);
                const y = -10 + hash(i, seed, 273) * 20;
                g.globalAlpha = 0.2;
                ellipse(g, x, y, rx, ry, C.PAPER);
            }
        },
        // 霜降：一枚六角白针加一道贴地霜线，落在地上不飘，只微微闪。
        frost(g, p, C, seed, ts) {
            g.strokeStyle = C.PAPER;
            g.lineCap = "round";
            g.lineWidth = 0.75;
            const a = hash(0, seed, 277), b = hash(0, seed, 281);
            const x = -8 + a * 16, y = -8 + b * 12, r = 2.4 + a * 1.2;
            g.globalAlpha = 0.55 + 0.15 * Math.sin(ts / 1300 + a * TAU);
            for (let k = 0; k < 3; k++) {
                const ang = k * Math.PI / 3 + b * 1.5;
                g.beginPath();
                g.moveTo(x - Math.cos(ang) * r, y - Math.sin(ang) * r);
                g.lineTo(x + Math.cos(ang) * r, y + Math.sin(ang) * r);
                g.stroke();
            }
            const s = hash(5, seed, 283);
            g.globalAlpha = 0.5;
            g.beginPath();
            g.moveTo(-10 + s * 8, 11);
            g.lineTo(-2 + s * 8, 11);
            g.stroke();
        },
        // 风沙：两道横着疾走的赭/铜色风线，再带一粒沙。
        sand(g, p, C, seed, ts) {
            g.lineCap = "round";
            g.lineWidth = 0.9;
            for (let i = 0; i < 2; i++) {
                const a = hash(i, seed, 293), b = hash(i, seed, 307);
                const len = 9 + a * 4, travel = 30 - len;
                const x = -15 + ((b * 33 + ts / 42) % travel);
                const y = -10 + a * 16 + Math.sin(ts / 500 + b * TAU) * 1.2;
                g.globalAlpha = 0.5;
                g.strokeStyle = i ? C.BRONZE : C.OCHRE;
                g.beginPath();
                g.moveTo(x, y);
                g.lineTo(x + len, y - 0.8);
                g.stroke();
            }
            const s = hash(9, seed, 311);
            g.globalAlpha = 0.55;
            ellipse(g, -8 + s * 14, 9 + s * 3, 0.9, 0.9, C.OCHRE);
        },
        // 落英：两片打转的花瓣，朱砂与纸白各一。
        petals(g, p, C, seed, ts) {
            for (let i = 0; i < 2; i++) {
                const a = hash(i, seed, 313), b = hash(i, seed, 317);
                const y = -13 + ((a * 39 + ts / 110) % 26);
                const x = -9 + b * 16 + Math.sin(ts / 1000 + a * TAU) * 2.2;
                g.save();
                g.translate(x, y);
                g.rotate(a * TAU + ts / 1400);
                g.globalAlpha = i ? 0.62 : 0.8;
                ellipse(g, 0, 0, 2.6, 1.3, i ? C.PAPER : C.CINNABAR);
                g.restore();
            }
        }
    };

    // 天气时钟：只认 frame.reduceMotion（缺省 false），不擅自去读全局开关或系统偏好。
    function weatherClock(frame) {
        return frame && frame.reduceMotion === true ? 0 : (Number(frame && frame.ts) || 0);
    }

    // 区域种子：把界名折成一个整数，再交给全模块共用的那个 hash，保证同界同天气。
    function realmSeed(frame) {
        const name = String(realmOf(frame));
        let seed = 0;
        for (let i = 0; i < name.length; i++) seed = (Math.imul(seed, 31) + name.charCodeAt(i)) | 0;
        return seed;
    }

    function weatherOf(frame) {
        const key = frame && frame.weather;
        if (typeof key === "string" && WEATHERS.indexOf(key) >= 0) return key;
        return WEATHERS[Math.floor(hash(realmSeed(frame), 11, 213) * WEATHERS.length) % WEATHERS.length];
    }

    function dayPartOf(frame) {
        const key = frame && frame.dayPart;
        if (typeof key === "string" && DAY_PARTS.indexOf(key) >= 0) return key;
        return DAY_PARTS[Math.floor(hash(realmSeed(frame), 23, 224) * DAY_PARTS.length) % DAY_PARTS.length];
    }

    function tintsOf(frame) {
        const C = root.MapMarks && root.MapMarks.COLORS;
        if (!C) return [];
        const list = [];
        [DAY_TINTS[dayPartOf(frame)] || [], WEATHER_TINTS[weatherOf(frame)] || []].forEach((group) => {
            group.forEach(([name, alpha]) => { if (C[name]) list.push([C[name], alpha]); });
        });
        return list;
    }

    // 视野里一个亮格都没有（整屏迷雾）时整层停手：色罩也不许画到黑地图上。
    function anyVisible(frame) {
        if (!frame.fogOn || !frame.fov) return true;
        for (let y = frame.y0; y <= frame.y1; y++) {
            for (let x = frame.x0; x <= frame.x1; x++) {
                const i = y * frame.width + x;
                if (frame.fov[i] && frame.grid[i] !== frame.T.WALL) return true;
            }
        }
        return false;
    }

    function drawWeather(ctx, frame) {
        lastWeatherParticles = 0;
        const p = presetOf(frame);
        if (!ctx || !frame || !frame.grid || !p || !levelOf() || frame.airOn === false) return 0;
        const C = root.MapMarks && root.MapMarks.COLORS;
        if (!C || !C.INK || !C.PAPER) return 0;
        if (!anyVisible(frame)) return 0;
        const tile = Number(frame.tile) || 32, ox = Number(frame.ox) || 0, oy = Number(frame.oy) || 0;
        const x0 = frame.x0, x1 = frame.x1, y0 = frame.y0, y1 = frame.y1;
        tintsOf(frame).forEach(([color, alpha]) => {
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.fillStyle = color;
            ctx.fillRect(x0 * tile + ox, y0 * tile + oy, (x1 - x0 + 1) * tile, (y1 - y0 + 1) * tile);
            ctx.restore();
        });
        const weather = weatherOf(frame);
        const tier = levelOf() === 2 ? "rich" : "light";
        const cap = WEATHER_CAP[tier], mix = WEATHER_DENSITY[weather];
        const span = Math.max(1, (x1 - x0 + 1) * (y1 - y0 + 1));
        const density = Math.min(mix.base, mix.share * cap / span);
        const paint = WEATHER_PAINTERS[weather];
        const ts = weatherClock(frame);
        let particles = 0;
        if (paint && density > 0) {
            for (let y = y0; y <= y1 && particles < cap; y++) {
                for (let x = x0; x <= x1 && particles < cap; x++) {
                    const i = y * frame.width + x;
                    if (frame.fogOn && frame.fov && !frame.fov[i]) continue;
                    if (frame.grid[i] === frame.T.WALL) continue;
                    const h = hash(x, y, 211);
                    if (h >= density) continue;
                    ctx.save();
                    ctx.translate(x * tile + tile / 2 + ox, y * tile + tile / 2 + oy);
                    ctx.scale(tile / 32, tile / 32);
                    paint(ctx, p, C, Math.floor(h * 65536), ts);
                    ctx.restore();
                    particles++;
                }
            }
        }
        lastWeatherParticles = particles;
        return particles;
    }

    root.MapScenery = {
        styleOf, motifOf, levelOf, drawGround, drawTile, drawAir, drawCave, drawWeather, draw, invalidate,
        AIR_CAP, WEATHER_CAP, WEATHERS, DAY_PARTS, weatherOf, dayPartOf,
        PRESETS, REALM_ART, REALM_FLORA, GROUND_PAINTERS, DETAIL_PAINTERS, AIR_PAINTERS, WEATHER_PAINTERS, presetOf,
        stats: () => ({ bakes, draws, cacheSize: cache.size, airParticles: lastAirParticles, caveEffects: lastCaveEffects, weatherParticles: lastWeatherParticles })
    };
    if (typeof module !== "undefined" && module.exports) module.exports = root.MapScenery;
})(typeof globalThis !== "undefined" ? globalThis : window);
