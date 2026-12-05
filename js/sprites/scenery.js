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
    const cache = new Map();
    let bakes = 0, draws = 0, lastAirParticles = 0, lastCaveEffects = 0;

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
        const v = root.uiOpts && root.uiOpts.scenery;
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
            const h = hash(x, y, 31);
            ctx.save();
            ctx.globalAlpha = 0.5;
            ctx.strokeStyle = h > 0.5 ? p.leafLight : p.leaf;
            ctx.lineWidth = 1.4;
            for (let n = -1; n <= 1; n++) {
                ctx.beginPath();
                ctx.moveTo(cx + n * 3, cy + 8);
                ctx.quadraticCurveTo(cx + n * 5, cy - 2, cx + n * 7, cy - 7 - Math.abs(n) * 2);
                ctx.stroke();
            }
            ctx.restore();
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
    }

    root.MapScenery = {
        styleOf, motifOf, levelOf, drawGround, drawTile, drawAir, drawCave, draw, invalidate, AIR_CAP,
        PRESETS, REALM_ART, GROUND_PAINTERS, DETAIL_PAINTERS, AIR_PAINTERS, presetOf,
        stats: () => ({ bakes, draws, cacheSize: cache.size, airParticles: lastAirParticles, caveEffects: lastCaveEffects })
    };
    if (typeof module !== "undefined" && module.exports) module.exports = root.MapScenery;
})(typeof globalThis !== "undefined" ? globalThis : window);
