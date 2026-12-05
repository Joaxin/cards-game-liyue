/* =========================================================
 * mobile.js — 触屏输入适配层（纯输入/显示，不改任何玩法与数值）
 * 两件事：地图探索的虚拟摇杆、点地自动行走（一次 BFS 折线）。
 * 摇杆 DOM 由样式表在 (pointer: coarse) 时显示，鼠标端永远隐藏、
 * 事件永远不触发；两样最终都只写进 GameMap.state.keys 的
 * up/down/left/right，与键盘 WASD 完全同一条通道，不新增移动逻辑。
 * 墙/水/树那一本地形账只问 GameMap 的那一句可走性：输入层不抄地图。
 * ========================================================= */
(function (root) {
    "use strict";
    const doc = root.document;
    if (!doc) return;   /* node 测试环境无 DOM：直接退出 */

    /* 是否触屏只由样式表的 (pointer: coarse) 决定：鼠标端摇杆 display:none，
       指针事件永远落不到它身上；这里不再按 matchMedia 提前退场，
       否则仿真浏览器 / 外接触屏等 Primary pointer 判定边缘的设备会被误杀。 */

    const GAME = root.GAME;

    /* 与 gamemap.js 的 inputBlocked 同口径：战斗/剧情/NPC 对话/弹窗期间不抢输入 */
    function blocked() {
        if (!root.GameMap || !root.GameMap.isMapVisible()) return true;
        if (GAME && GAME.battleActive) return true;
        if (root.StoryState && root.StoryState.isPlaying) return true;
        if (root.GameNpcTalk && root.GameNpcTalk.isTalking()) return true;
        return !!doc.querySelector(".modal.show");
    }
    /* S.keys 会在 blur / 地图隐藏时被整体替换，所以每次都重新取当前对象 */
    function keys() {
        const s = root.GameMap && root.GameMap.state;
        return (s && s.keys) || null;
    }
    function clearKeys() {
        const k = keys();
        if (k) { k.up = false; k.down = false; k.left = false; k.right = false; }
    }

    const pad = doc.createElement("div");
    pad.className = "map-joy";
    pad.setAttribute("aria-hidden", "true");
    pad.innerHTML = '<div class="map-joy-knob"></div>';
    const knob = pad.firstChild;
    const mv = doc.getElementById("map-view");
    if (mv) mv.appendChild(pad);
    if (!mv) return;

    const RADIUS = 40;   /* 摇杆最大拖动半径（px） */
    const DEAD = 9;      /* 死区：小于这个位移不算操作 */
    const SECTOR = 0.5;  /* 单位向量阈值：±30° 扇区算单方向，斜推同时点亮两键 */
    const SOFT = 0.35;      /* 橡皮筋：超出 RADIUS 的部分只按 35% 折算成视觉位移，越推越沉 */
    const MAX_OVER = 8;     /* 旋钮视觉最远多走 8px（40→48 封顶），之后手指再动它也不动 */
    const HOME_MS = 360;    /* 松手回中时长：AUDIT 的 spring 0.5s 收一档，行程只有 48px */
    const HOME_EASE = "cubic-bezier(.2, 1.6, .4, 1)";   /* 与 styles.css :root 的 --ease-pop 同值字面抄一份：测试桩的 document 没有 getComputedStyle，模块顶层读变量会在 require 时炸，别"顺手"换成 var() */
    let pid = null, cx = 0, cy = 0, lastDx = 0, lastDy = 0, homeAnim = null;

    function cancelHome() { if (homeAnim) { try { homeAnim.cancel(); } catch (e) { } homeAnim = null; } }
    function springHome() {
        /* 桩里的假旋钮只有 style（tests/mobile.test.cjs:28）：守卫是硬要求，不是防御性冗余 */
        if (typeof knob.animate !== "function") return;
        if (Math.hypot(lastDx, lastDy) < 1) return;      /* 本来就在中心：不演一个看不见的动画 */
        cancelHome();
        homeAnim = knob.animate(
            [{ transform: "translate(" + lastDx + "px," + lastDy + "px)" },
             { transform: "translate(0, 0)" }],
            { duration: HOME_MS, easing: HOME_EASE, fill: "none" });
        homeAnim.onfinish = function () { homeAnim = null; };
    }
    function apply(dx, dy) {
        const k = keys();
        if (!k) return;
        const len = Math.hypot(dx, dy);
        if (len <= DEAD) { clearKeys(); return; }
        const nx = dx / len, ny = dy / len;
        k.left = nx < -SECTOR;
        k.right = nx > SECTOR;
        k.up = ny < -SECTOR;
        k.down = ny > SECTOR;
    }
    function track(e) {
        let dx = e.clientX - cx, dy = e.clientY - cy;
        const len = Math.hypot(dx, dy);
        if (len > RADIUS) {                       /* 橡皮筋：只折视觉长度，方向一个字不动 */
            const over = Math.min(MAX_OVER, (len - RADIUS) * SOFT);
            const k = (RADIUS + over) / len;
            dx *= k; dy *= k;
        }
        lastDx = dx; lastDy = dy;
        knob.style.transform = "translate(" + dx + "px," + dy + "px)";
        apply(dx, dy);
    }
    pad.addEventListener("pointerdown", (e) => {
        if (pid !== null || blocked()) return;
        cancelWalk();   /* 摇杆接管移动：立刻停掉点地自动行走 */
        pid = e.pointerId;
        try { pad.setPointerCapture(pid); } catch (err) { /* 不支持捕获时靠元素自身的事件流 */ }
        const r = pad.getBoundingClientRect();
        cx = r.left + r.width / 2;
        cy = r.top + r.height / 2;
        cancelHome();   /* 回中演到一半又被按住：动画让位给手指，不许先拽回原点再弹回来 */
        track(e);
        e.preventDefault();
    });
    pad.addEventListener("pointermove", (e) => {
        if (e.pointerId !== pid) return;
        track(e);
        e.preventDefault();
    });
    function release(e) {
        if (e.pointerId !== pid) return;
        pid = null;
        knob.style.transform = "translate(0, 0)";
        clearKeys();
        springHome();
    }
    pad.addEventListener("pointerup", release);
    pad.addEventListener("pointercancel", release);
    pad.addEventListener("contextmenu", (e) => e.preventDefault());

    /* ---------- 点地移动：点一下地图，角色沿一条 BFS 折线走过去 ----------
       与摇杆/键盘共用同一条 S.keys 方向通道：寻路只决定「下一个拐角朝哪儿按」，
       墙、水、遭遇、碰撞全由引擎在同一帧里裁决，输入层一条都不复制。
       旧法是朝着落点直冲：路上有一堵墙就顶着它空走，满 450ms 才放弃——
       那半秒读起来是"卡死"，而玩家其实只是点了一条过不去的路。
       现在落点先过一次广度优先：踩不过去的地方一步都不迈，踩得过去的地方走折线，
       绕到墙的另一边去。整张图 ≤5130 格，一次 BFS 在手机上远低于一帧。 */
    const M = root.GameMapData || {};
    const TILE = M.TILE || 32;
    const ARRIVE = TILE * 0.45;   /* 拐角"到位"半径：到圈内就换下一个角 */
    const NEIGH = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    /* 图幅按章分档了，这里绝不在模块加载时快照宽度（点地落点会按上一界的边界夹） */
    const MOVE_KEY_CODES = { ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1 };
    let walkPath = null, walkIdx = 0, walkRaf = 0, lastX = 0, lastY = 0, stuckMs = 0, lastTs = 0;

    function cancelWalk() {
        if (walkRaf) { root.cancelAnimationFrame(walkRaf); walkRaf = 0; }
        if (walkPath) { walkPath = null; walkIdx = 0; clearKeys(); }
        stuckMs = 0; lastTs = 0;
    }

    /* 一次 BFS：从脚下那一格把「踩得到的格子」整片铺开，再从落点倒着接出折线。
       斜角只在两条直角都通的时候才算邻居——从墙缝里挤过去是引擎不许的走法。
       落点本身踩不住（树、岩、水）时退到最近的那一格：点一棵树的意思是"走到树跟前"，
       不是"没有反应"；整片够不着（隔着一条没有道具的河）才真的不动。 */
    function routePath(sx, sy, tx, ty) {
        const ok = root.GameMap.walkableTile;
        const w = M.MAP_W || 36, h = M.MAP_H || 24;
        const total = w * h;
        const from = sy * w + sx;
        const prev = new Int32Array(total).fill(-1);
        const seen = new Uint8Array(total);
        const queue = new Int32Array(total);
        let head = 0, tail = 0;
        seen[from] = 1; queue[tail++] = from;
        while (head < tail) {
            const cur = queue[head++];
            const cx = cur % w, cy = (cur - cx) / w;
            for (let i = 0; i < 8; i++) {
                const nx = cx + NEIGH[i][0], ny = cy + NEIGH[i][1];
                if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
                const ni = ny * w + nx;
                if (seen[ni] || !ok(nx, ny)) continue;
                if (NEIGH[i][0] && NEIGH[i][1] && (!ok(nx, cy) || !ok(cx, ny))) continue;
                seen[ni] = 1; prev[ni] = cur; queue[tail++] = ni;
            }
        }
        let goal = ty * w + tx;
        if (!seen[goal]) {
            goal = -1;
            let bestD = Infinity;
            for (let i = 0; i < total; i++) {
                if (!seen[i]) continue;
                const ddx = (i % w) - tx, ddy = Math.floor(i / w) - ty;
                const d = ddx * ddx + ddy * ddy;
                if (d < bestD) { bestD = d; goal = i; }
            }
        }
        if (goal < 0 || goal === from) return null;
        const cells = [];
        for (let c = goal; c !== from && c >= 0; c = prev[c]) cells.push(c);
        cells.reverse();
        /* 折线化：把脚下那格接在链头，同方向的中间格全删掉，只留拐角——
           一条直路就只剩终点一个点，中途不许有多余的"减速弯" */
        const chain = [from].concat(cells);
        const pts = [];
        for (let i = 1; i < chain.length; i++) {
            const pv = chain[i - 1], cur = chain[i], nx = chain[i + 1];
            if (nx !== undefined) {
                const ax = (cur % w) - (pv % w), ay = Math.floor(cur / w) - Math.floor(pv / w);
                const bx = (nx % w) - (cur % w), by = Math.floor(nx / w) - Math.floor(cur / w);
                if (ax === bx && ay === by) continue;
            }
            pts.push({ x: (cur % w) * TILE + TILE / 2, y: Math.floor(cur / w) * TILE + TILE / 2 });
        }
        return pts.length ? pts : null;
    }

    function stepWalk(ts) {
        walkRaf = 0;
        if (!walkPath) return;
        if (blocked()) { cancelWalk(); return; }
        const s = root.GameMap && root.GameMap.state;
        const p = s && s.player;
        const k = keys();
        if (!p || !k) { walkPath = null; return; }
        /* 逐拐角推进：一帧跨进好几个短角也连着换，不回头补帧 */
        while (walkIdx < walkPath.length) {
            const wp = walkPath[walkIdx];
            if (Math.hypot(wp.x - p.x, wp.y - p.y) > ARRIVE) break;
            walkIdx++;
        }
        if (walkIdx >= walkPath.length) { cancelWalk(); return; }
        const target = walkPath[walkIdx];
        const dx = target.x - p.x, dy = target.y - p.y;
        const nx = dx / Math.hypot(dx, dy), ny = dy / Math.hypot(dx, dy);
        /* 0.4 扇形阈值：与摇杆同口径，斜推同时点亮两键（引擎按 0.7071 缩放斜走） */
        k.left = nx < -0.4; k.right = nx > 0.4;
        k.up = ny < -0.4; k.down = ny > 0.4;
        /* 兜底自检：寻路已经把墙算在外头，所以这一条只该在"被外力顶住"时触发
           （推挤、开局锁、读档瞬移），不再替直冲落点那一版擦屁股 */
        const dt = lastTs ? Math.min(100, ts - lastTs) : 16;
        lastTs = ts;
        if (Math.abs(p.x - lastX) + Math.abs(p.y - lastY) < 0.75) {
            stuckMs += dt;
            if (stuckMs > 450) { cancelWalk(); return; }
        } else stuckMs = 0;
        lastX = p.x; lastY = p.y;
        walkRaf = root.requestAnimationFrame(stepWalk);
    }
    function ping(mv, clientX, clientY) {
        const r = mv.getBoundingClientRect();
        const el = doc.createElement("div");
        el.className = "map-tap-ping";
        el.style.left = (clientX - r.left) + "px";
        el.style.top = (clientY - r.top) + "px";
        mv.appendChild(el);
        el.addEventListener("animationend", () => el.remove());
        setTimeout(() => { if (el.parentNode) el.remove(); }, 400);
    }
    const cv = doc.getElementById("map-canvas");
    if (cv) {
        let downX = 0, downY = 0, downT = 0;
        cv.addEventListener("pointerdown", (e) => {
            downX = e.clientX; downY = e.clientY; downT = performance.now();
            /* 新手势开始就交出旧的自动行走，避免两套方向互相打架 */
            if (walkPath) { walkPath = null; walkIdx = 0; clearKeys(); }
        });
        cv.addEventListener("pointerup", (e) => {
            if (e.button && e.button !== 0) return;
            if (pid !== null) return;                                        /* 摇杆正被拖着，让位 */
            if (Math.hypot(e.clientX - downX, e.clientY - downY) > 12) return; /* 拖动不是点按 */
            if (performance.now() - downT > 600) return;                     /* 长按不当作点地 */
            if (blocked()) return;
            const mv = doc.getElementById("map-view");
            const w = root.GameMap && root.GameMap.screenToWorld(e.clientX, e.clientY);
            const p = root.GameMap.state.player;
            if (!w || !mv) return;
            const cols = M.MAP_W || 36, rows = M.MAP_H || 24;
            const cell = (v, n) => Math.max(0, Math.min(n - 1, Math.floor(v / TILE)));
            const path = routePath(cell(p.x, cols), cell(p.y, rows), cell(w.x, cols), cell(w.y, rows));
            if (!path) return;    /* 这一脚迈不出去：不给假反馈 */
            walkPath = path; walkIdx = 0;
            lastX = p.x; lastY = p.y; stuckMs = 0; lastTs = 0;
            ping(mv, e.clientX, e.clientY);
            if (!walkRaf) walkRaf = root.requestAnimationFrame(stepWalk);
        });
    }
    /* 键盘方向键一按就交出控制权（与既有 keydown 监听互不干扰） */
    root.addEventListener("keydown", (e) => { if (MOVE_KEY_CODES[e.code]) cancelWalk(); });

    /* 切后台/锁屏时手指状态不可靠：清掉方向键，防止角色一直走 */
    doc.addEventListener("visibilitychange", () => {
        if (doc.hidden) { cancelHome(); pid = null; knob.style.transform = "translate(0, 0)"; clearKeys(); cancelWalk(); }
    });
})(typeof globalThis !== "undefined" ? globalThis : window);
