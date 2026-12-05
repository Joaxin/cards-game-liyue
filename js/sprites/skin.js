/* =========================================================
 * 璃月生肖卡 · 表情动画（一期：程序化动画，零素材文件）
 * 把 emoji 烘焙成带微扰（呼吸/摇摆/踏步）的离屏帧，按渲染循环的 ts 逐帧 blit。
 * 纯视觉层：碰撞、迷雾、数值一概不碰；本文件未加载或开关关闭时，
 * gamemap 走原 fillText 链（emoji→缺字再退矢量兜底），行为与从前完全一致。
 * ========================================================= */
(function (root) {
    "use strict";
    const F = 64;                 // 烘焙帧边长：32px 地块的 2 倍余量，缩放 blit 不糊
    const cache = new Map();      // "glyph|anim" -> { frames: [canvas], fps }

    /* p∈[0,1) 为帧进度；返回该帧的变换：s 缩放 / r 旋转(弧度) / y 纵向偏移 */
    const ANIMS = {
        breathe: { n: 4, fps: 5, at: (p) => ({ s: 1 + 0.06 * Math.sin(p * 6.283), r: 0, y: 0 }) },
        walk:    { n: 6, fps: 10, at: (p) => ({ s: 1, r: 0.09 * Math.sin(p * 6.283), y: -3 * Math.abs(Math.sin(p * 12.566)) }) },
        /* 跑步：同一套帧，节拍更快、前倾更大，一眼分得清走和跑 */
        run:     { n: 6, fps: 16, at: (p) => ({ s: 1, r: 0.15 * Math.sin(p * 6.283), y: -5.5 * Math.abs(Math.sin(p * 12.566)) }) },
        idle:    { n: 2, fps: 2,  at: (p) => ({ s: 1 + 0.03 * Math.sin(p * 6.283), r: 0, y: 0 }) }
    };

    function bake(glyph, anim) {
        const frames = [];
        for (let i = 0; i < anim.n; i++) {
            const c = document.createElement("canvas");
            c.width = c.height = F;
            const x = c.getContext("2d");
            const t = anim.at(i / anim.n);
            x.translate(F / 2, F / 2 + t.y);
            x.rotate(t.r);
            x.scale(t.s, t.s);
            x.font = Math.round(F * 0.75) + "px serif";
            x.textAlign = "center";
            x.textBaseline = "middle";
            x.fillStyle = "#f8fafc";
            x.fillText(glyph, 0, 0);
            frames.push(c);
        }
        return { frames, fps: anim.fps };
    }

    function get(glyph, name) {
        const key = glyph + "|" + name;
        let b = cache.get(key);
        if (!b) { b = bake(glyph, ANIMS[name]); cache.set(key, b); }
        return b;
    }

    /* ts 用渲染循环时钟（测试里是假时钟，纯函数选帧）；phase 让相邻地块错开呼吸节拍 */
    function draw(ctx, glyph, name, cx, cy, size, ts, phase) {
        const b = get(glyph, name);
        const i = (Math.floor((ts || 0) * b.fps / 1000) + (phase || 0)) % b.frames.length;
        ctx.drawImage(b.frames[i], cx - size / 2, cy - size / 2, size, size);
    }

    root.SpriteSkin = { draw, bakeCount: () => cache.size };
})(typeof window !== "undefined" ? window : globalThis);
