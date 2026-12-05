/* =========================================================
 * bgm.js — 芯片音乐 BGM 层（WebAudio 程序化编曲，零素材零依赖）
 * 与 sfx.js 复用同一 AudioContext / 主增益（经 GameSfx.bus），惰性创建、首个手势解锁。
 * 一个 lookahead 音序器：16 分音符网格，主旋律(方波) + 贝斯(三角) + 噪声鼓点，循环。
 * 主题：menu(标题) / map(探索·五声音阶璃月味) / battle(战斗) / boss(首领)。
 * 开关：设置面板「🎵 BGM」→ GameBgm.setEnabled，默认关；开了就在当前情境自动起。
 * 无 AudioContext 环境（node 测试）下全部静默 no-op，绝不抛错。
 * ========================================================= */
(function (root) {
    "use strict";

    /* 音名→频率（A4=440，十二平均律；只认自然音与 #，不认 b，主题数据一律用 # 等音） */
    function hz(name) {
        const m = /^([A-G])(#?)(\d)$/.exec(String(name || ""));
        if (!m) return 0;
        const semi = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]] + (m[2] ? 1 : 0);
        const midi = 12 * (Number(m[3]) + 1) + semi;
        return 440 * Math.pow(2, (midi - 69) / 12);
    }

    /* 主题：lead/bass 每步一个音名或 null；drum 每步 null/'k'(底鼓)/'s'(军鼓)/'h'(hat)。
       地图/菜单走五声音阶（宫商角徵羽）讨一点璃月味；战斗/首领用更紧的小调音阶。 */
    const THEMES = {
        menu: {
            bpm: 74,
            lead: ["E5", null, "D5", null, "C5", null, null, null, "A4", null, "C5", null, "D5", null, null, null],
            bass: ["A2", null, null, null, "A2", null, null, null, "F2", null, null, null, "F2", null, null, null],
            drum: ["k", null, null, null, "s", null, null, null, "k", null, "h", null, "s", null, null, null]
        },
        map: {
            bpm: 96,
            lead: ["C5", null, "D5", "E5", "G5", null, "E5", null, "D5", null, "C5", null, "A4", null, null, null,
                   "C5", null, "D5", "E5", "G5", null, "E5", null, "A5", null, "G5", null, "E5", null, null, null],
            bass: ["C3", null, null, null, "G2", null, null, null, "A2", null, null, null, "F2", null, null, null,
                   "C3", null, null, null, "G2", null, null, null, "F2", null, null, null, "G2", null, null, null],
            drum: ["k", null, "h", null, "s", null, "h", null, "k", null, "h", null, "s", null, "h", "h",
                   "k", null, "h", null, "s", null, "h", null, "k", null, "h", null, "s", null, "h", null]
        },
        battle: {
            bpm: 132,
            lead: ["A4", "A4", "C5", "A4", "E5", null, "D5", null, "C5", "C5", "A4", "C5", "E5", null, null, null,
                   "A4", "A4", "C5", "A4", "G5", null, "E5", null, "D5", "D5", "C5", "D5", "E5", null, "D5", "C5"],
            bass: ["A2", "A2", "A2", "A2", "E2", "E2", "E2", "E2", "F2", "F2", "F2", "F2", "G2", "G2", "G2", "G2",
                   "A2", "A2", "A2", "A2", "E2", "E2", "E2", "E2", "F2", "F2", "F2", "F2", "E2", "E2", "E2", "E2"],
            drum: ["k", "h", "s", "h", "k", "h", "s", "h", "k", "h", "s", "h", "k", "h", "s", "h",
                   "k", "h", "s", "h", "k", "h", "s", "h", "k", "h", "s", "h", "k", "k", "s", "h"]
        },
        boss: {
            bpm: 150,
            lead: ["D5", "D5", "D5", "F5", "E5", null, "D5", null, "C5", "C5", "D5", "C5", "A4", null, null, null,
                   "D5", "D5", "D5", "F5", "E5", null, "G5", null, "F5", "F5", "E5", "F5", "E5", null, "D5", null],
            bass: ["D2", "D2", "D2", "D2", "A2", "A2", "A2", "A2", "F2", "F2", "F2", "F2", "E2", "E2", "E2", "E2",
                   "D2", "D2", "D2", "D2", "A2", "A2", "A2", "A2", "A#2", "A#2", "A#2", "A#2", "A2", "A2", "A2", "A2"],
            drum: ["k", "k", "s", "h", "k", "k", "s", "h", "k", "k", "s", "h", "k", "k", "s", "h",
                   "k", "k", "s", "h", "k", "k", "s", "h", "k", "k", "s", "h", "k", "k", "s", "h"]
        }
    };

    let ctx = null, musicGain = null, masterRef = null;
    let enabled = false;
    let timer = null, cur = null, step = 0, nextT = 0;
    const LOOKAHEAD = 0.12, TICK = 25;

    function ensure() {
        if (ctx) return ctx;
        const b = root.GameSfx && root.GameSfx.bus;
        if (!b || !b.ensure) return null;
        ctx = b.ensure();                       /* 复用 sfx 的 AudioContext（惰性创建＋自动播放策略同源） */
        if (!ctx) return null;
        masterRef = b.master();
        musicGain = ctx.createGain();
        musicGain.gain.value = 0.5;             /* 比音效安静一档，压在底下不抢 */
        if (masterRef) musicGain.connect(masterRef); else musicGain.connect(ctx.destination);
        return ctx;
    }
    function voice(type, freq, t, dur, vol) {
        if (!freq) return;
        const o = ctx.createOscillator();
        o.type = type; o.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(vol, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        o.connect(g); g.connect(musicGain);
        o.start(t); o.stop(t + dur + 0.02);
    }
    function perc(t, kind) {
        const d = kind === "k" ? 0.12 : 0.055;
        const len = Math.max(1, Math.floor(ctx.sampleRate * d));
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, kind === "k" ? 2 : 3);
        const src = ctx.createBufferSource(); src.buffer = buf;
        const f = ctx.createBiquadFilter();
        f.type = kind === "k" ? "lowpass" : "highpass";
        f.frequency.value = kind === "k" ? 200 : 6500;
        const g = ctx.createGain();
        g.gain.setValueAtTime(kind === "k" ? 0.5 : 0.2, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + d);
        src.connect(f); f.connect(g); g.connect(musicGain);
        src.start(t);
    }
    function schedule() {
        if (!enabled || !cur || !ctx) return;
        /* 自愈：挂起/切标签回来后 currentTime 跳过一大截，nextT 会远远落后——就地对齐，别补播一串 */
        if (nextT < ctx.currentTime - 0.2) nextT = ctx.currentTime + 0.05;
        const th = THEMES[cur];
        if (!th) return;
        const spb = 60 / th.bpm / 4;            /* 每个 16 分音的秒数 */
        const n = th.lead.length;
        while (nextT < ctx.currentTime + LOOKAHEAD) {
            const i = step % n;
            const ln = th.lead[i], bn = th.bass[i % th.bass.length], dr = th.drum[i % th.drum.length];
            if (ln) voice("square", hz(ln), nextT, spb * 1.6, 0.5);
            if (bn) voice("triangle", hz(bn), nextT, spb * 1.9, 0.7);
            if (dr) perc(nextT, dr);
            nextT += spb;
            step++;
        }
    }
    function start() {
        if (timer || !ctx) return;
        nextT = ctx.currentTime + 0.05;
        timer = setInterval(schedule, TICK);
    }
    function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

    function play(theme) {
        if (!enabled || !THEMES[theme]) return;
        if (cur === theme && timer) return;     /* 同一主题不重启，免得地图每次 show 都从头播放 */
        cur = theme; step = 0;
        if (!ensure()) return;
        if (ctx.state === "suspended") ctx.resume().catch(function () {});
        stopTimer(); start();
    }
    function stop() { cur = null; stopTimer(); }

    const GameBgm = {
        play: play,
        stop: stop,
        setEnabled: function (b) {
            const was = enabled;
            enabled = !!b;
            if (enabled && !was) {              /* 开开关：按当下情境自动起（战斗中进战斗曲，地图已开就探索曲，否则菜单曲） */
                play(root.GAME && root.GAME.battleActive ? "battle"
                    : (root.GameMap && root.GameMap.isMapVisible && root.GameMap.isMapVisible()) ? "map" : "menu");
            } else if (!enabled) {
                stop();
            }
        },
        isEnabled: function () { return enabled; },
        themes: function () { return Object.keys(THEMES); }
    };
    root.GameBgm = GameBgm;

    /* 首个用户手势：sfx 的 unlock 监听同事件先注册先执行、把 ctx 建好，这里把 setEnabled 时
       记住的情境曲起起来（浏览器自动播放策略：boot 时 enable 也拿不到 ctx，play 只记下 cur 就返回） */
    if (root.document) {
        const kick = function () {
            if (!enabled || !cur || timer) return;
            if (!ensure()) return;
            if (ctx.state === "suspended") ctx.resume().catch(function () {});
            start();
        };
        ["pointerdown", "keydown"].forEach(function (ev) {
            document.addEventListener(ev, kick, { once: true });
        });
    }

    /* 标签页隐藏时停表（省电），回来对齐时间再续——不补播挂起那一段 */
    if (root.document) {
        document.addEventListener("visibilitychange", function () {
            if (!enabled || !ctx) return;
            if (document.hidden) stopTimer();
            else if (cur) start();
        });
    }
})(typeof globalThis !== "undefined" ? globalThis : window);
