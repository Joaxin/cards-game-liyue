/* =========================================================
 * log.js — GameLog（日志总线） + GameFx（UI 效果/刷新总线）
 *
 * 核心逻辑只依赖这两个无 DOM 的出口；浏览器里由 ui.js 订阅，
 * Node 单测环境里订阅者为空，因此核心逻辑可脱离浏览器测试。
 * ========================================================= */
(function (root) {
    "use strict";

    const LOG_CAP = 200;

    const GameLog = {
        entries: [],
        _subs: [],
        subscribe(fn) { if (typeof fn === "function") this._subs.push(fn); },
        /* opts.toast：这条必须跳出日志框显示（用于「点了没反应」的拒绝）。
           不能按 type==="warning" 一律弹——战斗事件（开战、破盾、反击、敌人逃走、战败扣经验）
           全是 warning 色调，一场战斗能刷出十几条，真该被看见的拒绝会被淹掉。 */
        push(msg, type = "info", opts) {
            const entry = { msg: String(msg), type, time: new Date().toLocaleTimeString("zh-CN", { hourCycle: "h23" }) };
            if (opts && opts.cat) entry.cat = opts.cat;
            if (opts && opts.toast) entry.toast = true;
            this.entries.push(entry);
            if (this.entries.length > LOG_CAP) this.entries.splice(0, this.entries.length - LOG_CAP);
            this._subs.forEach((fn) => { try { fn(entry); } catch (e) { /* 订阅者异常不影响核心逻辑 */ } });
            return entry;
        },
        /* 模块顶端一行把总线换成带归属的浅壳（const GameLog = root.GameLog.scoped("battle")），
           日志行左边的分类图标读的就是 entry.cat。这么挂是因为调用点有 231 处，
           一处一处写 cat 既写不完也必漏；归属由「这条日志从哪个文件发出」决定，一个文件一行。
           壳只代发 push——entries/subscribe 仍走真总线（ui.js 订阅的是 root.GameLog）。 */
        scoped(cat) {
            const bus = this;
            return { cat, push(msg, type, opts) { return bus.push(msg, type, Object.assign({ cat }, opts)); } };
        }
    };

    const GameFx = {
        /* 悬浮伤害/治疗文字；anchor 为 GAME.player 或某个敌人实例，由 ui.js 决定定位 */
        float(text, cls, anchor) {
            if (this.onFloat) { try { this.onFloat(text, cls, anchor); } catch (e) { } }
        },
        /* 技能/状态特效；name 为特效名（状态键或 crit/death 等），anchor 同上，由 ui.js 渲染 */
        fx(name, anchor) {
            if (this.onFx) { try { this.onFx(name, anchor); } catch (e) { } }
        },
        /* 表现拍点：每段伤害结算前调一次，ui 据此把「同一拍的飘字+特效」归组、后续拍错峰出画。
           只影响画面，结算仍完全同步；没有 ui 订阅者时是 no-op。 */
        unit() {
            this._unitSeq = (this._unitSeq || 0) + 1;
            if (this.onUnit) { try { this.onUnit(this._unitSeq); } catch (e) { } }
        },
        /* 一次行动（一张牌/一轮敌方回合）结束：下一次同步动作重新从“第一拍”立即出画 */
        unitEnd() {
            if (this.onUnitEnd) { try { this.onUnitEnd(); } catch (e) { } }
        },
        /* 声明某块 UI 变脏，合并后统一刷新（避免一段技能循环里重建上百次 DOM）。
           rAF + setTimeout 双通道：页面在后台/不可见时 rAF 不触发，setTimeout 兜底。 */
        dirty(what) {
            this._dirty.add(what);
            this._schedule();
        },
        _dirty: new Set(),
        _scheduled: false,
        _schedule() {
            if (this._scheduled) return;
            this._scheduled = true;
            let done = false;
            const flush = () => {
                if (done) return;
                done = true;
                this._scheduled = false;
                const todo = Array.from(this._dirty);
                this._dirty.clear();
                if (this.onFlush) { try { this.onFlush(todo); } catch (e) { } }
            };
            if (typeof requestAnimationFrame === "function") requestAnimationFrame(flush);
            setTimeout(flush, 60);
        },
        /* 便捷组合 */
        refreshAll() { this.dirty("player"); this.dirty("enemies"); this.dirty("hand"); this.dirty("deck"); this.dirty("buttons"); this.dirty("progress"); }
    };

    root.GameLog = GameLog;
    root.GameFx = GameFx;
    if (typeof module !== "undefined" && module.exports) module.exports = { GameLog, GameFx };
})(typeof globalThis !== "undefined" ? globalThis : window);
