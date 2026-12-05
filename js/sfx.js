/* =========================================================
 * sfx.js — 8-bit 音效层（WebAudio 方波合成，零素材零依赖）
 * 订阅 GameFx.fx 总线（链式包裹 ui.js 的 onFx，特效名对 UI 无副作用）。
 * 开关：设置面板「🔊 8-bit 音效」→ GameSfx.setEnabled(false)
 * 浏览器自动播放策略：首个用户手势时惰性创建 AudioContext。
 * ========================================================= */
(function (root) {
    "use strict";
    const C = root.GameConst;

    let ctx = null, master = null;
    let enabled = true;
    const lastAt = {};

    function ensureCtx() {
        if (ctx) return ctx;
        const AC = root.AudioContext || root.webkitAudioContext;
        if (!AC) return null;
        try {
            ctx = new AC();
            master = ctx.createGain();
            master.gain.value = 0.14;
            master.connect(ctx.destination);
        } catch (e) { ctx = null; }
        return ctx;
    }
    function unlock() {
        ensureCtx();
        if (ctx && ctx.state === "suspended") ctx.resume().catch(function () {});
    }
    if (root.document) {
        ["pointerdown", "keydown"].forEach(function (ev) {
            document.addEventListener(ev, unlock, { once: true });
        });
    }

    /* 单次发声：freq→可选滑音，指数衰减包络，chiptune 标准短促感 */
    function tone(freq, at, dur, opts) {
        opts = opts || {};
        const t0 = ctx.currentTime + at / 1000;
        const d = dur / 1000;
        const osc = ctx.createOscillator();
        osc.type = opts.type || "square";
        osc.frequency.setValueAtTime(freq, t0);
        if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.slideTo), t0 + d);
        const g = ctx.createGain();
        g.gain.setValueAtTime(opts.vol || 0.8, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + d);
        osc.connect(g); g.connect(master);
        osc.start(t0); osc.stop(t0 + d + 0.02);
    }
    function noise(at, dur, freqLo) {
        const t0 = ctx.currentTime + at / 1000;
        const d = dur / 1000;
        const len = Math.max(1, Math.floor(ctx.sampleRate * d));
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const f = ctx.createBiquadFilter();
        f.type = "highpass"; f.frequency.value = freqLo || 800;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.5, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + d);
        src.connect(f); f.connect(g); g.connect(master);
        src.start(t0);
    }

    /* ---------- 音色配方（毫秒偏移表） ---------- */
    const VOICES = {
        hit:         function () { tone(120, 0, 45, { slideTo: 55, vol: 0.9 }); noise(0, 25, 1200); },
        card_attack: function () { tone(523, 0, 40); tone(784, 42, 55); },
        card_defense:function () { tone(330, 0, 60, { type: "triangle" }); tone(392, 62, 70, { type: "triangle" }); },
        card_skill:  function () { tone(440, 0, 40); tone(660, 42, 55); },
        crit:        function () { tone(1046, 0, 30); tone(1318, 32, 30); tone(1568, 64, 70); noise(0, 40, 2000); },
        shield:      function () { tone(880, 0, 45, { vol: 0.6 }); tone(880, 55, 30, { vol: 0.4 }); },
        heal:        function () { tone(523, 0, 60, { type: "triangle" }); tone(659, 60, 60, { type: "triangle" }); tone(784, 120, 90, { type: "triangle" }); },
        buff:        function () { tone(700, 0, 40); tone(940, 44, 60); },
        debuff:      function () { tone(280, 0, 90, { slideTo: 150, vol: 0.7 }); },
        stun:        function () { tone(520, 0, 160, { slideTo: 90, vol: 0.7 }); },
        death:       function () { tone(320, 0, 240, { slideTo: 60, vol: 0.7 }); noise(60, 120, 500); },
        summon:      function () { tone(392, 0, 50); tone(523, 52, 50); tone(659, 104, 70); },
        invincible:  function () { tone(1568, 0, 130, { type: "triangle" }); },
        immuneBlock: function () { tone(1244, 0, 40, { vol: 0.6 }); tone(1661, 44, 70, { vol: 0.6 }); },
        /* 闪避：一声擦过去的短风（高通噪声＋上滑的轻音），刻意比 hit 轻，免得躲开听起来像挨了打 */
        dodge:       function () { noise(0, 130, 1500); tone(760, 0, 90, { slideTo: 1180, vol: 0.26 }); },
        /* 破盾：玻璃裂的脆响——高频噪声＋下坠的裂音 */
        shieldBreak: function () { noise(0, 70, 2600); tone(1500, 0, 90, { slideTo: 380, vol: 0.45 }); tone(2300, 45, 60, { vol: 0.22 }); },
        /* 出牌稀有度的两记加彩：紫=两声上行，橙=三声上行加一片闪光噪声（白/蓝不加，牌型那声已经够） */
        card_rare:   function () { tone(660, 0, 45, { vol: 0.5 }); tone(990, 45, 70, { vol: 0.45 }); },
        card_epic:   function () { tone(523, 0, 55, { type: "triangle", vol: 0.6 }); tone(784, 55, 55, { type: "triangle", vol: 0.6 }); tone(1046, 110, 150, { type: "triangle", vol: 0.6 }); noise(110, 130, 2400); },
        victory:     function () { tone(784, 0, 110); tone(988, 115, 110); tone(1175, 230, 110); tone(1568, 345, 320); },
        defeat:      function () { tone(440, 0, 160, { type: "triangle" }); tone(349, 165, 160, { type: "triangle" }); tone(262, 330, 200, { type: "triangle" }); tone(220, 500, 420, { type: "triangle", slideTo: 160 }); },
        levelup:     function () { [523, 659, 784, 1046, 1318].forEach(function (f, i) { tone(f, i * 48, 60); }); },
        /* ---------- 地图探索声 ---------- */
        lamp:        function () { tone(659, 0, 60, { type: "triangle" }); tone(880, 60, 60, { type: "triangle" }); tone(1175, 120, 110, { type: "triangle" }); tone(1568, 190, 90, { vol: 0.35 }); },
        key:         function () { tone(1046, 0, 40, { vol: 0.6 }); tone(1318, 45, 65, { vol: 0.6 }); },
        pick:        function () { tone(784, 0, 45, { vol: 0.7 }); tone(1046, 48, 70, { vol: 0.7 }); },
        doorOpen:    function () { noise(0, 180, 300); tone(180, 0, 220, { slideTo: 90, vol: 0.8 }); tone(392, 170, 80); },
        locked:      function () { tone(196, 0, 110, { type: "sawtooth", vol: 0.5 }); tone(185, 130, 150, { type: "sawtooth", vol: 0.5 }); },
        encounter:   function () { tone(880, 0, 55); tone(880, 70, 55); tone(1175, 140, 95); },
        reveal:      function () { [784, 988, 1175, 1318, 1568].forEach(function (f, i) { tone(f, i * 55, 70, { type: "triangle" }); }); tone(2093, 300, 260, { vol: 0.35 }); },
        npc:         function () { tone(587, 0, 50, { type: "triangle", vol: 0.6 }); tone(740, 55, 65, { type: "triangle", vol: 0.6 }); },
        /* 🔥 放火：草面"哗"地扑起（高通噪声＝火舌舔草的沙沙，不是低频）＋ 下坠的闷焰 ＋ 一点高频火星。
           与战斗里 burn 状态的"debuff"下滑音刻意分开，免得玩家以为着自己着火了 */
        ignite:      function () { noise(0, 320, 1400); tone(200, 0, 260, { slideTo: 55, type: "sawtooth", vol: 0.5 }); tone(1760, 60, 70, { vol: 0.18 }); },
        /* ---------- 精选新增：回合 / 敌方 / 地图里程碑 ---------- */
        /* 你的回合：一声短上行，清脆不抢戏 */
        turn:       function () { tone(587, 0, 45, { vol: 0.4 }); tone(880, 50, 60, { vol: 0.34 }); },
        /* 敌方回合：低一头的双音，沉、带点压迫 */
        enemyTurn:  function () { tone(220, 0, 70, { type: "triangle", vol: 0.5 }); tone(165, 74, 90, { type: "triangle", vol: 0.42 }); },
        /* 敌人读条施法 ⚡：蓄力上滑的尖音＋释放那一记 */
        enemyCast:  function () { tone(300, 0, 90, { slideTo: 900, type: "sawtooth", vol: 0.4 }); tone(1200, 95, 70, { vol: 0.34 }); },
        /* 无效操作：两声下坠闷响（付不起/点错），明确但不刺耳 */
        deny:       function () { tone(200, 0, 90, { type: "sawtooth", vol: 0.4 }); tone(150, 70, 110, { type: "sawtooth", vol: 0.36 }); },
        /* 开箱：金属锁舌"咔哒"＋上扬的开盖惊喜 */
        chest:      function () { noise(0, 60, 1800); tone(523, 30, 60, { vol: 0.5 }); tone(784, 70, 90, { vol: 0.42 }); },
        /* 篝火歇脚：木质"啪"＋火苗腾起的缓慢上扬 */
        rest:       function () { noise(0, 140, 500); tone(262, 20, 160, { type: "triangle", slideTo: 392, vol: 0.4 }); },
        /* 钓到鱼：水面"啵"一声＋小小的得手二重音 */
        fish:       function () { tone(700, 0, 55, { slideTo: 1100, type: "sine", vol: 0.5 }); tone(1046, 60, 70, { vol: 0.34 }); },
        /* 委托复命/得钥：五声清亮上行（事情办成的仪式感） */
        quest:      function () { [659, 784, 988, 1175, 1318].forEach(function (f, i) { tone(f, i * 70, 80, { type: "triangle", vol: 0.42 }); }); },
        /* 解锁：两声干脆的金属上扣——旧版调了 unlock 却无此音，一直静音，这里补上 */
        unlock:     function () { tone(880, 0, 45, { vol: 0.5 }); tone(1175, 50, 70, { vol: 0.42 }); noise(45, 40, 2200); }
    };
    /* fx 总线上直接映射的特效名（其余名字按状态键归类，见 classify） */
    const DIRECT = {
        hit: "hit", crit: "crit", shield: "shield", heal: "heal", death: "death",
        summon: "summon", clone: "summon", invincible: "invincible", immuneBlock: "immuneBlock",
        victory: "victory", defeat: "defeat", levelup: "levelup",
        card_attack: "card_attack", card_defense: "card_defense", card_skill: "card_skill",
        card_rare: "card_rare", card_epic: "card_epic",
        dodge: "dodge", shieldBreak: "shieldBreak",
        /* atkUpFlat（蛮力号令）不在 STATUS_INFO 里，classify 的归类走不到它，这里直接点名归 buff */
        atkUpFlat: "buff",
        /* 这一刀被防住/减伤压到 0：钝响走 shield，别蹭 hit（挨打声）免得玩家以为自己掉血了。
           strike（敌方挥击）刻意不映射——它和随后那记 hit 同帧，占了 voice 会让 hits 声被 40ms 节流吃掉 */
        blocked: "shield",
        /* 净化：摘掉负面后的上扬双音，与加增益同一条声线（同帧两者并存时后者被节流，属可接受） */
        cleanse: "buff",
        stun: "stun",
        lamp: "lamp", key: "key", pick: "pick", doorOpen: "doorOpen",
        locked: "locked", encounter: "encounter", reveal: "reveal", npc: "npc",
        ignite: "ignite",
        turn: "turn", enemyTurn: "enemyTurn", enemyCast: "enemyCast", deny: "deny",
        chest: "chest", rest: "rest", fish: "fish", quest: "quest", unlock: "unlock"
    };
    function classify(name) {
        if (DIRECT[name]) return DIRECT[name];
        if (!C || !C.STATUS_INFO || !C.STATUS_INFO[name]) return null;   /* 非状态特效名静音 */
        if (C.NEGATIVE_STATUS && C.NEGATIVE_STATUS.indexOf(name) >= 0) return "debuff";
        return "buff";
    }

    function play(name) {
        if (!enabled) return;
        const voice = classify(name);
        if (!voice) return;
        if (!ensureCtx()) return;
        if (ctx.state === "suspended") { ctx.resume().catch(function () {}); return; }
        const now = Date.now();
        const gap = voice === "hit" ? 60 : 40;
        if (lastAt[voice] && now - lastAt[voice] < gap) return;
        lastAt[voice] = now;
        try { VOICES[voice](); } catch (e) { /* 音频异常绝不影响战斗 */ }
    }

    const GameSfx = {
        play: play,
        setEnabled: function (b) { enabled = !!b; },
        isEnabled: function () { return enabled; },
        /* 供 bgm.js 复用同一 AudioContext / 主增益 / 手势解锁，避免各建一个 context、两套自动播放策略 */
        bus: { ensure: ensureCtx, ctx: function () { return ctx; }, master: function () { return master; }, unlock: unlock }
    };
    root.GameSfx = GameSfx;

    /* 链式包裹 ui.js 的 onFx：先跑视觉特效，再按特效名发声。
       （ui.onFx 对未知名直接 return，新增音效事件名不影响视觉） */
    const GameFx = root.GameFx;
    if (GameFx) {
        const prevOnFx = GameFx.onFx;
        GameFx.onFx = function (name, anchor) {
            if (prevOnFx) { try { prevOnFx(name, anchor); } catch (e) { } }
            play(name);
        };
    }
})(typeof globalThis !== "undefined" ? globalThis : window);
