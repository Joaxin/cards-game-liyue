/* =========================================================
 * cardimport.js — 「🧬 AI 导入自定义卡牌」契约层（无 DOM 依赖）
 *
 * 剪贴板闭环：复制提示词 → 用户粘给外部 AI → 粘回结果 → 逐块校验入库。
 * 工具本身永不调用 AI API（clipboard-ai-import 模式）。
 *
 * 单一事实源：下面的 SCHEMA 同时生成 Copy Prompt 的 [output format] 与
 * parseImport 的逐阶段校验——模板与校验器不可能漂移。
 *
 * 契约：#import-contract: liyue-cards/1，块格式：
 *   <<<BLOCK type="card" id=".." name=".." emoji=".." rarity=".."
 *        cardType=".." target=".." mp="N">>>
 *   <卡面描述（第一段）>
 *   <效果行 key=value>
 *   <<<END>>>
 * ========================================================= */
(function (root) {
    "use strict";

    const TOOL = "liyue-cards";
    const VERSION = 1;
    const CONTRACT = TOOL + "/" + VERSION;

    const RARITIES = ["white", "blue", "purple", "orange"];
    const RARITY_LABEL = { white: "普通", blue: "稀有", purple: "史诗", orange: "传说" };
    const CARD_TYPES = ["attack", "defense", "skill"];
    const CARD_TYPE_LABEL = { attack: "攻击", defense: "防御", skill: "技能" };
    const TARGETS = ["single", "all", "self"];
    const TARGET_LABEL = { single: "单体", all: "全体", self: "自身" };

    /* 数值档位：一律以「原生卡池在该稀有度真的用掉了多少」为上界，再留一点设计余量。
       导入卡能有多强由稀有度决定，而不是由 AI 的想象力决定——之前 percent 全局 500 既
       让白卡写出原生只有橙卡才有的倍率，又拦着橙卡达不到原生自己的 1500。 */
    const SHIELD_BANDS = { white: [30, 60], blue: [120, 260], purple: [280, 400], orange: null };
    const PERCENT_BANDS = { white: [1, 150], blue: [1, 220], purple: [1, 600], orange: [1, 1600] };
    /* 扁平伤害是原生白卡机制（全池最大 30，且只有白卡用）：往上给一点余量，橙档干脆不给，
       逼大额伤害走 percent 倍率——它跟着玩家攻击力成长，才不会变成「前期一击必杀」按钮。 */
    const DAMAGE_BANDS = { white: [1, 40], blue: [1, 80], purple: [1, 120], orange: null };
    /* 三张表同一套校验通路：code 各自独立（坏块报告里要指得出是哪条轴），alt 给越档时的出路 */
    const BAND_TABLES = {
        percent: { table: PERCENT_BANDS, code: "E_PERCENT_BAND", unit: "%", label: "伤害倍率", alt: "降到本档上限，或让 AI 换更高稀有度" },
        damage: { table: DAMAGE_BANDS, code: "E_DAMAGE_BAND", unit: " 点", label: "固定伤害", alt: "橙卡不用扁平伤害，改用 percent=倍率" },
        shield: { table: SHIELD_BANDS, code: "E_SHIELD_BAND", unit: " 点", label: "护盾", alt: "改用 shieldPercent=0~1（随最大生命走）" }
    };

    /* 状态词表（v1 只收语义清晰的键；mresUp/resDown 是 points 语义、flameField 是地形，
       都不进剪贴板词表，避免 AI 写出引擎读不懂的数值形状） */
    const BUFF_KEYS = {
        atkUp: "攻击提升", defUp: "防御提升", critUp: "暴击提升", dodgeUp: "闪避提升",
        invincible: "无敌（免伤）", immune: "免疫负面", doubleAttack: "连攻（攻击次数+1）"
    };
    const BUFF_NUMERIC = { atkUp: true, defUp: true, critUp: true, dodgeUp: true };
    const DEBUFF_KEYS = {
        burn: "燃烧（受伤+50%）", poison: "中毒（每回合掉5%血）", bleed: "流血（被击额外掉5%血）",
        water: "水蚀（受伤+20%）", stun: "眩晕（无法行动）", charm: "魅惑（无法攻击）",
        fear: "恐惧（攻防降低）", mark: "标记（受伤增加）",
        atkDown: "攻击降低", defDown: "防御降低", critDown: "暴击降低", dodgeDown: "闪避降低"
    };
    const DEBUFF_NUMERIC = { fear: true, mark: true, atkDown: true, defDown: true, critDown: true, dodgeDown: true };
    const PROC_KEYS = { burn: "燃烧", poison: "中毒", bleed: "流血", water: "水蚀", stun: "眩晕" };

    /* ---------- 效果键注册表：kind / 范围 / 适用卡型 / 引擎字段映射 ---------- */
    const EFFECT_KEYS = {
        percent:       { label: "攻击力倍率（%）", kind: "int", min: 1, max: 1600, band: "percent", types: ["attack", "skill"], map: { percent: "v" } },
        damage:        { label: "固定伤害（点）", kind: "int", min: 1, max: 120, band: "damage", types: ["attack", "skill"], map: { damage: "v" } },
        hits:          { label: "多段攻击段数", kind: "int", min: 1, max: 9, types: ["attack"], map: { hits: "v" } },
        area:          { label: "对全体敌人生效", kind: "bool", types: ["attack"], map: { area: "v" } },
        trueDamage:    { label: "真实伤害（穿防/法抗/闪避/盾）", kind: "bool", types: ["attack", "skill"], map: { trueDamage: "v" } },
        arts:          { label: "法术伤害（不吃防御、按法抗减免）", kind: "bool", types: ["attack", "skill"], map: { damageType: "arts" } },
        shield:        { label: "护盾（点，按稀有度分档）", kind: "int", min: 1, max: 999, band: "shield", types: ["defense", "skill"], map: { shield: "v" } },
        shieldPercent: { label: "护盾（最大生命的比例 0~1）", kind: "frac", max: 1, types: ["defense", "skill"], map: { shieldPercentOfMax: "v" } },
        reflect:       { label: "反弹伤害比例（0~1）", kind: "frac", max: 1, types: ["defense", "skill"], map: { reflect: "v" } },
        damageReduce:  { label: "减伤比例（0~1）", kind: "frac", max: 1, types: ["defense", "skill"], map: { damageReducePercent: "v" } },
        dur:           { label: "持续时间（回合，护盾/状态默认时长）", kind: "int", min: 1, max: 9, types: ["attack", "defense", "skill"], map: { dur: "v" } },
        /* 续航三轴对齐原生池实测上界：原生 heal 最大 300、healPercent 最大 0.6、mpRecover 最大 200 */
        heal:          { label: "回复生命（点）", kind: "int", min: 1, max: 400, types: ["defense", "skill"], map: { heal: "v" } },
        healPercent:   { label: "回复生命（最大生命比例 0~0.6）", kind: "frac", max: 0.6, types: ["defense", "skill"], map: { healPercent: "v" } },
        mpRecover:     { label: "回复灵力（点）", kind: "int", min: 1, max: 200, types: ["defense", "skill"], map: { mpRecover: "v" } },
        cleanseAll:    { label: "清除自身全部负面", kind: "bool", types: ["defense", "skill"], map: { cleanseAll: "v" } },
        draw:          { label: "抽 N 张牌", kind: "int", min: 1, max: 3, types: ["skill"], map: { draw: "v" } },
        recover:       { label: "从弃牌堆捞回 N 张", kind: "int", min: 1, max: 3, types: ["skill"], map: { recover: "v" } },
        banish:        { label: "封印牌库中 N 张", kind: "int", min: 1, max: 2, types: ["skill"], map: { banish: "v" } },
        extraPlays:    { label: "本回合可多打 N 张", kind: "int", min: 1, max: 2, types: ["skill"], map: { extraPlays: "v" } },
        drawPerTurnAdd:{ label: "本场每回合多抽 N 张", kind: "int", min: 1, max: 2, types: ["skill"], map: { drawPerTurnAdd: "v" } },
        drainMp:       { label: "抽走目标灵力比例（0~1）", kind: "frac", max: 1, types: ["skill"], map: { drainMpPercent: "v" } },
        skillCdAdd:    { label: "目标技能冷却 +N 回合", kind: "int", min: 1, max: 5, types: ["skill"], map: { skillCdAdd: "v" } },
        hpCost:        { label: "改付生命：最大生命比例（0~0.5）", kind: "frac", max: 0.5, types: ["attack", "defense", "skill"], map: { hpCostPercent: "v" } },
        maxUses:       { label: "永久卡整局生效次数", kind: "int", min: 1, max: 99, types: ["attack", "defense", "skill"], permOnly: true, map: { maxUses: "v" } },
        restoreFull:   { label: "永久生效时回满血蓝", kind: "bool", types: ["attack", "defense", "skill"], permOnly: true, map: { restoreOnApply: "v" } },
        permanent:     { label: "标记为永久成长卡", kind: "bool", types: ["attack", "defense", "skill"], map: { permanent: "v" } }
    };
    const PERM_EFFECTS = {
        permAtk:    { label: "永久攻击 +比例", key: "atkUpPercent", kind: "frac", max: 1 },
        permDef:    { label: "永久防御 +比例", key: "defUpPercent", kind: "frac", max: 1 },
        permCrit:   { label: "永久暴击 +比例", key: "critUpPercent", kind: "frac", max: 1 },
        permDodge:  { label: "永久闪避 +比例", key: "dodgeUpPercent", kind: "frac", max: 1 },
        permHpMult: { label: "永久生命上限 ×倍率", key: "hpMaxMultiplier", kind: "mult", max: 2 },
        permMpMult: { label: "永久灵力上限 ×倍率", key: "mpMaxMultiplier", kind: "mult", max: 2 }
    };
    const COMPOUND_KEYS = { buff: true, debuff: true, proc: true };
    const RESERVED_ID_PREFIX = ["liyue", "card_"];

    /* ---------- 工具 ---------- */
    function fail(index, code, message, fix, text) {
        return { index, code, message, fix: fix || "", text: text || "" };
    }
    function isIntStr(s) { return /^\d+$/.test(s); }
    function isNumStr(s) { return /^\d+(?:\.\d+)?$/.test(s); }
    function attrLine(attrs) {
        return Object.keys(attrs).map((k) => k + '="' + attrs[k] + '"').join(" ");
    }
    function statusEntry(kind, value, blockIndex, pushFail) {
        /* buff=键[:数值]:回合 / debuff 同形 → {key, dur[, percent]} */
        const parts = String(value).split(":").map((p) => p.trim());
        const vocab = kind === "buff" ? BUFF_KEYS : DEBUFF_KEYS;
        const numericVocab = kind === "buff" ? BUFF_NUMERIC : DEBUFF_NUMERIC;
        const key = parts[0];
        if (!vocab[key]) {
            pushFail(blockIndex, "E_STATUS_KEY",
                kind + " 状态键未知：" + key,
                "可用：" + Object.keys(vocab).join(" / "));
            return null;
        }
        let pct = null, dur = null;
        if (parts.length === 2) dur = parts[1];
        else if (parts.length === 3) { pct = parts[1]; dur = parts[2]; }
        else {
            pushFail(blockIndex, "E_STATUS_FORMAT",
                kind + " 行格式应为 " + kind + "=键:回合 或 " + kind + "=键:数值:回合",
                "示例：" + (kind === "buff" ? "buff=atkUp:0.3:3 / buff=invincible:1" : "debuff=mark:0.35:2 / debuff=stun:1"));
            return null;
        }
        if (!isIntStr(dur || "") || Number(dur) < 1 || Number(dur) > 9) {
            pushFail(blockIndex, "E_RANGE", kind + " 持续回合必须是 1~9 的整数", "dur ∈ 1~9");
            return null;
        }
        const entry = { key, dur: Number(dur) };
        if (pct !== null && pct !== "") {
            if (!numericVocab[key]) {
                pushFail(blockIndex, "E_STATUS_FORMAT",
                    kind + "=" + key + " 是布尔状态，不接数值（两段式 " + kind + "=" + key + ":" + dur + "）",
                    "去掉中间的数值段");
                return null;
            }
            if (!isNumStr(pct) || Number(pct) <= 0 || Number(pct) > 1) {
                pushFail(blockIndex, "E_RANGE", kind + "=" + key + " 的数值必须是 0~1 之间的小数", "示例 0.35 = 35%");
                return null;
            }
            entry.percent = Number(pct);
        } else if (numericVocab[key]) {
            pushFail(blockIndex, "E_STATUS_FORMAT",
                kind + "=" + key + " 需要数值（三段式 " + kind + "=" + key + ":0.3:3）",
                "数值是比例：0.3 = 30%");
            return null;
        }
        return entry;
    }
    function procEntry(value, blockIndex, pushFail) {
        /* proc=状态:概率[:回合] → {status, chance[, dur]} */
        const parts = String(value).split(":").map((p) => p.trim());
        const key = parts[0];
        if (!PROC_KEYS[key]) {
            pushFail(blockIndex, "E_STATUS_KEY", "proc 状态键未知：" + key,
                "可用：" + Object.keys(PROC_KEYS).join(" / "));
            return null;
        }
        if (parts.length < 2 || parts.length > 3 || !isNumStr(parts[1]) || Number(parts[1]) <= 0 || Number(parts[1]) > 1) {
            pushFail(blockIndex, "E_STATUS_FORMAT", "proc 行格式应为 proc=状态:概率[:回合]，概率 0~1",
                "示例：proc=stun:0.5:2");
            return null;
        }
        const entry = { status: key, chance: Number(parts[1]) };
        if (parts.length === 3) {
            if (!isIntStr(parts[2]) || Number(parts[2]) < 1 || Number(parts[2]) > 9) {
                pushFail(blockIndex, "E_RANGE", "proc 持续回合必须是 1~9 的整数", "dur ∈ 1~9");
                return null;
            }
            entry.dur = Number(parts[2]);
        }
        return entry;
    }

    /* ---------- 数值分档：一条轴一张表，提示词与报错读同一行文字 ---------- */
    const RARITY_SHORT = { white: "白", blue: "蓝", purple: "紫", orange: "橙" };
    function bandText(key) {
        const b = BAND_TABLES[key];
        return RARITIES.map((r) => {
            const band = b.table[r];
            return RARITY_SHORT[r] + (band ? "≤" + band[band.length - 1] + b.unit : "不给");
        }).join(" / ");
    }
    function bandCheck(key, value, rarity, blockIndex, pushFail) {
        const def = EFFECT_KEYS[key];
        const b = BAND_TABLES[def.band];
        const band = b.table[rarity];
        if (!band) {
            pushFail(blockIndex, b.code,
                RARITY_LABEL[rarity] + "（" + RARITY_SHORT[rarity] + "）卡不给扁平" + b.label + "：" + key + "=" + value, b.alt);
            return false;
        }
        const v = Number(value);
        if (v < band[0] || v > band[1]) {
            pushFail(blockIndex, b.code,
                RARITY_SHORT[rarity] + "卡的 " + key + " 须在 " + band[0] + "~" + band[1] + b.unit + "（收到：" + v + "）",
                b.label + "分档 " + bandText(key) + "；" + b.alt);
            return false;
        }
        return true;
    }

    /* ---------- 逐块解析与四阶段校验 ---------- */
    function splitBlocks(text) {
        /* 噪声剥离：只认 <<<BLOCK … >>> … <<<END>>> 对，块外一切文本忽略 */
        const lines = String(text).replace(/\r\n/g, "\n").split("\n");
        const blocks = [];
        let cur = null;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const open = line.match(/^<<<BLOCK\s+(.*")\s*>>>$/);
            if (open) {
                if (cur) blocks.push(Object.assign(cur, { terminated: false }));
                cur = { index: blocks.length + 1, header: open[1], body: [], terminated: true, line: i + 1 };
                continue;
            }
            if (line.trim() === "<<<END>>>") {
                if (cur) { blocks.push(cur); cur = null; }
                continue;
            }
            if (cur) cur.body.push(line);
        }
        if (cur) blocks.push(Object.assign(cur, { terminated: false }));
        return blocks;
    }

    function parseAttrs(header, blockIndex, pushFail) {
        const attrs = {};
        const re = /([a-zA-Z_]\w*)="([^"]*)"/g;
        let m, consumed = header;
        while ((m = re.exec(header))) {
            attrs[m[1]] = m[2];
            consumed = consumed.replace(m[0], "");
        }
        if (consumed.replace(/<<<BLOCK|\s*>>>|^\s+|\s+$|"/g, "") !== "") {
            pushFail(blockIndex, "E_ATTR_FORMAT", "块头部格式不对：属性必须写成 key=\"value\"，值里不能有引号", "示例：" + attrLine({ type: "card", id: "my_card", name: "示例" }));
            return null;
        }
        if (attrs.type !== "card") {
            pushFail(blockIndex, "E_ENUM", "块的 type 必须是 \"card\"（收到：" + (attrs.type || "空") + "）", "type=\"card\"");
            return null;
        }
        const required = { id: null, name: null, emoji: null, rarity: null, cardType: null, target: null, mp: null };
        for (const key of Object.keys(required)) {
            if (attrs[key] === undefined || String(attrs[key]).trim() === "") {
                pushFail(blockIndex, "E_ATTR_MISSING", "缺少必需属性 " + key, "头部补上 " + key + "=\"…\"");
                return null;
            }
        }
        Object.keys(attrs).forEach((key) => {
            if (!(key in required) && key !== "type") {
                pushFail(blockIndex, "E_ATTR_FORMAT", "未知属性 " + key, "只允许：type/id/name/emoji/rarity/cardType/target/mp");
            }
        });
        return attrs;
    }

    function validateAttrs(attrs, blockIndex, pushFail) {
        const id = String(attrs.id).trim();
        if (!/^[a-z][a-z0-9_]{2,31}$/.test(id)) {
            pushFail(blockIndex, "E_ATTR_FORMAT", "id 必须是 3~32 位小写字母/数字/下划线、字母开头（收到：" + id + "）", "示例 id：frost_lance");
            return;
        }
        if (RESERVED_ID_PREFIX.some((p) => id.startsWith(p))) {
            pushFail(blockIndex, "E_RESERVED_ID", "id 不能用保留前缀（" + RESERVED_ID_PREFIX.join(" / ") + "…）", "换一个不冲突的 id");
            return;
        }
        const name = String(attrs.name).trim();
        if (!name || name.length > 12) {
            pushFail(blockIndex, "E_RANGE", "卡名长度必须是 1~12 个字（收到 " + name.length + " 字）", "缩短卡名");
            return;
        }
        const emoji = String(attrs.emoji).trim();
        /* 表情白名单：堵住未闭合注释/样式块这类「8 单元内装得下」的破版式载荷 */
        if (!emoji || emoji.length > 8 || !/^[\p{Extended_Pictographic}\uFE0F\u200D]+$/u.test(emoji)) {
            pushFail(blockIndex, "E_RANGE", "emoji 需要 1~2 个表情符号", "示例：⚔️ 或 🌊🔥");
            return;
        }
        if (!RARITIES.includes(attrs.rarity)) {
            pushFail(blockIndex, "E_ENUM", "rarity 必须是 " + RARITIES.join(" / ") + "（收到：" + attrs.rarity + "）", RARITIES.map((r) => r + "=" + RARITY_LABEL[r]).join("，"));
            return;
        }
        if (!CARD_TYPES.includes(attrs.cardType)) {
            pushFail(blockIndex, "E_ENUM", "cardType 必须是 " + CARD_TYPES.join(" / ") + "（收到：" + attrs.cardType + "）", CARD_TYPES.map((t) => t + "=" + CARD_TYPE_LABEL[t]).join("，"));
            return;
        }
        if (!TARGETS.includes(attrs.target)) {
            pushFail(blockIndex, "E_ENUM", "target 必须是 " + TARGETS.join(" / ") + "（收到：" + attrs.target + "）", TARGETS.map((t) => t + "=" + TARGET_LABEL[t]).join("，"));
            return;
        }
        if (!isIntStr(attrs.mp) || Number(attrs.mp) < 0 || Number(attrs.mp) > 100) {
            pushFail(blockIndex, "E_RANGE", "mp 必须是 0~100 的整数（收到：" + attrs.mp + "）", "0 = 零费卡；原生最贵的卡是 100 费");
        }
    }

    function parseBody(bodyLines, cardType, blockIndex, pushFail) {
        /* 第一段非空行 = 卡面描述；之后只允许效果行（进入块后严格，不再宽容） */
        let desc = "";
        let descDone = false;
        const effects = {};   /* key → 原始 value 字符串（保序去重由 E_DUP_KEY 把关） */
        const order = [];
        const buffLines = [], debuffLines = [], procLines = [];
        for (const raw of bodyLines) {
            const line = raw.trim();
            if (!line) continue;
            const eff = line.match(/^([a-zA-Z_]\w*)\s*=\s*(.+)$/);
            if (!eff || (!EFFECT_KEYS[eff[1]] && !COMPOUND_KEYS[eff[1]] && !PERM_EFFECTS[eff[1]])) {
                if (!descDone) { desc += line; continue; }
                pushFail(blockIndex, "E_UNKNOWN_LINE",
                    "这一行既不是效果行也不是卡面描述：" + line.slice(0, 30),
                    "卡面描述只能是第一段；其余每行都得是 白名单键=值");
                return null;
            }
            descDone = true;
            const key = eff[1], value = eff[2].trim();
            if (key === "buff") buffLines.push(value);
            else if (key === "debuff") debuffLines.push(value);
            else if (key === "proc") procLines.push(value);
            else {
                if (effects[key] !== undefined) {
                    pushFail(blockIndex, "E_DUP_KEY", "效果键 " + key + " 重复出现", "合并成一行");
                    return null;
                }
                effects[key] = value;
                order.push(key);
            }
        }
        if (!desc) {
            pushFail(blockIndex, "E_DESC_MISSING", "缺少卡面描述（效果行之前的第一段文字）", "块体第一行写卡面描述，例如：对1名敌人造成200%攻击力伤害。");
            return null;
        }
        if (desc.length > 120) {
            pushFail(blockIndex, "E_DESC_TOO_LONG", "卡面描述 " + desc.length + " 字，超过 120 字上限", "精简描述，数值写进效果行");
            return null;
        }
        if (!buffLines.length && !debuffLines.length && !procLines.length && !order.length) {
            pushFail(blockIndex, "E_NO_EFFECT", "这张卡没有任何效果行", "至少写一行效果，例如 percent=180");
            return null;
        }
        return { desc, effects, order, buffLines, debuffLines, procLines };
    }

    function semanticChecks(parsed, attrs, blockIndex, pushFail) {
        const type = attrs.cardType;
        const rarity = attrs.rarity;
        /* 键 × 卡型 适用性 + 数值范围 */
        for (const key of parsed.order) {
            const def = EFFECT_KEYS[key];
            if (!def) {
                /* PERM_EFFECTS 键：只对永久卡有意义，倍率语义 (1, max] */
                if (parsed.effects.permanent !== "true") {
                    pushFail(blockIndex, "E_TYPE_CONFLICT", key + " 只对永久卡（permanent=true）有意义", "先写 permanent=true");
                    return false;
                }
                const p = PERM_EFFECTS[key];
                const pv = parsed.effects[key];
                const bad = p.kind === "mult"
                    ? (!isNumStr(pv) || Number(pv) <= 1 || Number(pv) > p.max)
                    : (!isNumStr(pv) || Number(pv) <= 0 || Number(pv) > p.max);
                if (bad) {
                    pushFail(blockIndex, "E_RANGE",
                        p.kind === "mult"
                            ? key + " 必须是 1（不含）~" + p.max + " 的倍数（收到：" + pv + "）"
                            : key + " 必须是 0（不含）~" + p.max + " 的小数（收到：" + pv + "）",
                        p.kind === "mult" ? "示例 " + key + "=1.3 = 130%" : "示例 " + key + "=0.3 = 30%");
                    return false;
                }
                continue;
            }
            if (!def.types.includes(type)) {
                pushFail(blockIndex, "E_TYPE_CONFLICT",
                    key + " 不适用于 " + CARD_TYPE_LABEL[type] + "卡（适用：" + def.types.map((t) => CARD_TYPE_LABEL[t]).join("/") + "）",
                    "换卡型或删掉这一行");
                return false;
            }
            const v = parsed.effects[key];
            if (def.permOnly && parsed.effects.permanent !== "true") {
                pushFail(blockIndex, "E_TYPE_CONFLICT", key + " 只对永久卡（permanent=true）有意义", "先写 permanent=true");
                return false;
            }
            if (def.kind === "int") {
                if (!isIntStr(v) || Number(v) < (def.min || 0) || Number(v) > def.max) {
                    pushFail(blockIndex, "E_RANGE", key + " 必须是 " + (def.min || 0) + "~" + def.max + " 的整数（收到：" + v + "）", def.band ? key + " 分档 " + bandText(key) : def.label);
                    return false;
                }
            } else if (def.kind === "frac") {
                if (!isNumStr(v) || Number(v) <= 0 || Number(v) > def.max) {
                    pushFail(blockIndex, "E_RANGE", key + " 必须是 0（不含）~" + def.max + " 的小数（收到：" + v + "）", "0.3 = 30%");
                    return false;
                }
            } else if (def.kind === "bool" && v !== "true" && v !== "false") {
                pushFail(blockIndex, "E_ATTR_FORMAT", key + " 只接受 true / false（收到：" + v + "）", key + "=true");
                return false;
            }
            /* 分档轴（伤害倍率 / 固定伤害 / 护盾）：包络之内还要看这一稀有度给不给这么多 */
            if (def.band && !bandCheck(key, v, rarity, blockIndex, pushFail)) return false;
        }
        /* 攻击卡必须有伤害载体 */
        if (type === "attack" && parsed.effects.percent === undefined && parsed.effects.damage === undefined) {
            pushFail(blockIndex, "E_NO_EFFECT", "攻击卡需要 percent= 或 damage= 作为伤害载体", "例如 percent=150");
            return false;
        }
        /* 多段攻击吃的是同一份倍率预算：原生池里 3 段只给 80%、8 段只给 40%，
           段数是倍率的代价而不是白送的乘数——否则每段都顶档 = 单档守卫拦不住的组合超模。 */
        if (parsed.effects.percent !== undefined && parsed.effects.hits !== undefined) {
            const cap = PERCENT_BANDS[rarity] ? PERCENT_BANDS[rarity][1] : 0;
            const hits = Number(parsed.effects.hits);
            const total = Number(parsed.effects.percent) * hits;
            if (total > cap) {
                pushFail(blockIndex, "E_PERCENT_BAND",
                    hits + " 段 × 每段 " + parsed.effects.percent + "% 合计 " + total + "%，超过 " + RARITY_SHORT[rarity] + "卡整张卡的 " + cap + "% 伤害预算",
                    "每段降到 " + Math.floor(cap / hits) + "% 以下（或减少段数）；" + EFFECT_KEYS.percent.label + " 分档 " + bandText("percent"));
                return false;
            }
        }
        /* 引擎路径约束：攻击卡没有自身增益通道（applyStatus 落在敌人身上） */
        if (type === "attack" && parsed.buffLines.length) {
            pushFail(blockIndex, "E_TYPE_CONFLICT", "攻击卡不支持 buff=（引擎里攻击附带的 applyStatus 落在敌人身上）", "自身增益放到 skill（target=self）或 defense 卡上");
            return false;
        }
        if (parsed.procLines.length && type !== "attack") {
            pushFail(blockIndex, "E_TYPE_CONFLICT", "proc= 只在攻击卡上生效（受击概率触发）", "放到 attack 卡，或改用 debuff=");
            return false;
        }
        /* skill 卡的 buff/debuff 走不同引擎分支：buff 要求 target=self，debuff 要求 target≠self */
        if (type === "skill") {
            const hasBuff = parsed.buffLines.length > 0;
            const hasDebuff = parsed.debuffLines.length > 0;
            if (hasBuff && hasDebuff) {
                pushFail(blockIndex, "E_TYPE_CONFLICT", "skill 卡不能同时带 buff= 与 debuff=（引擎里两者走的目标通道互斥）", "拆成两张卡，或把增益并入 defense 卡");
                return false;
            }
            if (hasBuff && attrs.target !== "self") {
                pushFail(blockIndex, "E_TYPE_CONFLICT", "带 buff= 的 skill 卡 target 必须是 self", "target=\"self\"");
                return false;
            }
            if (hasDebuff && attrs.target === "self") {
                pushFail(blockIndex, "E_TYPE_CONFLICT", "带 debuff= 的 skill 卡 target 不能是 self", "target=\"single\" 或 \"all\"");
                return false;
            }
        }
        /* buff/debuff/proc 行的键值在这里定案（进映射前必须全部合法） */
        parsed.buffEntries = [];
        for (const value of parsed.buffLines) {
            const e = statusEntry("buff", value, blockIndex, pushFail);
            if (!e) return false;
            parsed.buffEntries.push(e);
        }
        parsed.debuffEntries = [];
        for (const value of parsed.debuffLines) {
            const e = statusEntry("debuff", value, blockIndex, pushFail);
            if (!e) return false;
            parsed.debuffEntries.push(e);
        }
        parsed.procEntry = null;
        if (parsed.procLines.length) {
            parsed.procEntry = procEntry(parsed.procLines[0], blockIndex, pushFail);
            if (!parsed.procEntry) return false;
        }
        /* 永久卡：至少一项永久属性 */
        if (parsed.effects.permanent === "true") {
            const permCount = Object.keys(PERM_EFFECTS).filter((k) => parsed.effects[k] !== undefined).length;
            if (!permCount) {
                pushFail(blockIndex, "E_PERM_MISSING", "permanent=true 但没写任何 perm* 属性", "至少一项，如 permAtk=0.2");
                return false;
            }
        } else if (Object.keys(PERM_EFFECTS).some((k) => parsed.effects[k] !== undefined)) {
            pushFail(blockIndex, "E_TYPE_CONFLICT", "perm* 属性只对 permanent=true 的卡有意义", "先写 permanent=true");
            return false;
        }
        return true;
    }

    function mapToCard(attrs, parsed) {
        const card = {
            id: String(attrs.id).trim(),
            name: String(attrs.name).trim(),
            emoji: String(attrs.emoji).trim(),
            type: attrs.cardType,
            targetType: attrs.target,
            rarity: attrs.rarity,
            rarityName: RARITY_LABEL[attrs.rarity],
            desc: parsed.desc,
            mpCost: Number(attrs.mp),
            custom: true
        };
        card.cost = card.mpCost;
        /* 攻击卡 target=all → 引擎的全体载体是 area */
        if (card.type === "attack" && card.targetType === "all") card.area = true;

        for (const key of parsed.order) {
            const def = EFFECT_KEYS[key];
            if (!def) continue; /* PERM_EFFECTS 键由下方 permanent bundle 段落处理 */
            const v = parsed.effects[key];
            if (def.kind === "bool") {
                if (v !== "true") continue;
                const mk = Object.keys(def.map)[0];
                card[mk] = def.map[mk] === "v" ? true : def.map[mk];
            } else {
                const mk = Object.keys(def.map)[0];
                card[mk] = Number(v);
            }
        }

        /* 状态行 → 引擎字段：attack 的 debuff 落 applyStatus（命中附带，orange1 先例）；
           defense/skill 的 debuff 落 applyStatusEnemy；buff 落 applyStatus */
        const asArray = (entries) => entries.length === 1 ? entries[0] : entries;
        if (parsed.debuffEntries.length) {
            if (card.type === "attack") {
                card.applyStatus = card.applyStatus ? [].concat(card.applyStatus, parsed.debuffEntries) : asArray(parsed.debuffEntries);
            } else {
                card.applyStatusEnemy = asArray(parsed.debuffEntries);
            }
        }
        if (parsed.buffEntries.length) {
            card.applyStatus = card.applyStatus ? [].concat(card.applyStatus, parsed.buffEntries) : asArray(parsed.buffEntries);
        }
        if (parsed.procEntry) card.proc = parsed.procEntry;
        /* 永久 bundle */
        if (parsed.effects.permanent === "true") {
            card.permanent = true;
            const bundle = {};
            for (const k of Object.keys(PERM_EFFECTS)) {
                if (parsed.effects[k] === undefined) continue;
                bundle[PERM_EFFECTS[k].key] = Number(parsed.effects[k]);
            }
            card.effects = bundle;
        }
        return card;
    }

    function parseImport(rawText, opts) {
        opts = opts || {};
        const existing = new Set((opts.existingIds || []).map((s) => String(s).toLowerCase()));
        const text = String(rawText || "");

        /* 契约头：出现且版本不匹配 → 整体拒收（旧模板产出的结果不进新 schema） */
        const header = text.match(/^\s*#import-contract:\s*([\w-]+)\/(\d+)\s*$/m);
        if (header && (header[1] !== TOOL || Number(header[2]) !== VERSION)) {
            return {
                ok: [],
                fatal: true,
                failures: [fail(0, "E_CONTRACT_VERSION",
                    "契约版本不匹配：结果是 " + header[1] + "/" + header[2] + "，当前工具只认 " + CONTRACT,
                    "回到导入面板重新「复制 AI 提示词」，用新提示词让 AI 重新生成",
                    header[0])]
            };
        }

        const blocks = splitBlocks(text);
        const failures = [];
        const pushFail = (idx, code, message, fix) => { failures.push(fail(idx, code, message, fix)); };
        if (!blocks.length) {
            failures.push(fail(0, "E_NO_BLOCKS",
                "没有找到任何 <<<BLOCK …>>> 段——粘贴的可能不是 AI 按 Format 输出的结果",
                "重新复制提示词发给 AI，并把它的完整输出粘回来"));
            return { ok: [], failures, fatal: false };
        }

        const ok = [];
        const seenIds = new Set();
        for (const block of blocks) {
            const rawTextOf = '<<<BLOCK ' + block.header + '>>>\n' + block.body.join("\n") + (block.terminated ? "\n<<<END>>>" : "");
            if (!block.terminated) {
                failures.push(fail(block.index, "E_SYNTAX", "块没有以 <<<END>>> 结束", "在块体最后补一行 <<<END>>>", rawTextOf));
                continue;
            }
            let aborted = false;
            const localFail = (idx, code, message, fix) => {
                if (aborted) return;
                failures.push(fail(idx, code, message, fix, rawTextOf));
                aborted = true;
            };
            /* a. 语法 + b. 属性 */
            const attrs = parseAttrs(block.header, block.index, localFail);
            if (!attrs || aborted) continue;
            validateAttrs(attrs, block.index, localFail);
            if (aborted) continue;
            /* c. 语义（含 id 查重） */
            const idLower = attrs.id.toLowerCase();
            if (seenIds.has(idLower)) { localFail(block.index, "E_DUP_ID", "id 重复：" + attrs.id + "（本批结果里已出现过）", "给这张卡换一个 id"); continue; }
            if (existing.has(idLower)) { localFail(block.index, "E_ID_COLLISION", "id 撞车：" + attrs.id + " 已存在于游戏中", "换一个 id，例如 " + attrs.id + "_v2"); continue; }
            const parsed = parseBody(block.body, attrs.cardType, block.index, localFail);
            if (!parsed || aborted) continue;
            if (!semanticChecks(parsed, attrs, block.index, localFail)) continue;
            /* d. 映射：进原生卡对象，raw 永不落库 */
            ok.push(mapToCard(attrs, parsed));
            seenIds.add(idLower);
        }
        return { ok, failures, fatal: false };
    }

    /* ---------- 提示词生成（与校验器读同一份 SCHEMA） ---------- */
    function keyTableText() {
        const rows = Object.keys(EFFECT_KEYS).map((k) => {
            const d = EFFECT_KEYS[k];
            /* 分档轴印真档位，不印全局包络：AI 照包络写就会被逐档打回，等于白跑一轮修复 */
            const range = d.band ? bandText(k)
                : (d.kind === "bool" ? "true" : (d.kind === "frac" ? "0~" + d.max + " 小数" : (d.min || 0) + "~" + d.max));
            const scope = d.permOnly ? "（永久卡）" : "";
            return "  " + k + "=" + range + "　" + d.label + scope;
        });
        const compound = [
            "  buff=键:回合 或 buff=键:数值:回合　自身增益（键：" + Object.keys(BUFF_KEYS).join("/") + "；atkUp/defUp/critUp/dodgeUp 用 0~1 数值）",
            "  debuff=键:回合 或 debuff=键:数值:回合　给敌人上负面（键：" + Object.keys(DEBUFF_KEYS).join("/") + "；fear/mark/atkDown/defDown/critDown/dodgeDown 用 0~1 数值）",
            "  proc=状态:概率[:回合]　攻击卡命中概率触发（键：" + Object.keys(PROC_KEYS).join("/") + "）",
            "  permAtk=/permDef=/permCrit=/permDodge=0~1、permHpMult=/permMpMult=1~2　永久卡数值（须先 permanent=true）"
        ];
        return rows.concat(compound).join("\n");
    }

    const EXAMPLE_BLOCK = [
        '<<<BLOCK type="card" id="ember_wave" name="炎浪" emoji="🌊🔥" rarity="blue" cardType="attack" target="all" mp="12">>>',
        "对所有敌人造成180%攻击力伤害，并附带燃烧2回合。",
        "percent=180",
        "area=true",
        "debuff=burn:2",
        "dur=2",
        "<<<END>>>"
    ].join("\n");

    /* ---------- 起手模板：门槛错位是这功能最容易鸡肋的地方 ----------
       需求框原来是一片空白，而下面紧跟着 percent=180 / debuff=burn:2 的键白名单——
       等于要玩家先读懂引擎才许他许愿。这里给 8 个纯玩家语言的起手式：只说手感、费用与强弱，
       一个效果键都不出现，翻译交给 AI，档位由提示词里那张分档表兜住。 */
    const TEMPLATES = [
        { id: "burst", label: "⚡ 一锤定音", text: "一张很贵的单体大招：一发下去基本能决定这场仗，代价是费用高、平时舍不得出手。主题随便（雷、剑、星辰都行），卡名要有意境。" },
        { id: "combo", label: "🌀 千手连击", text: "一张连击卡：一次攻击打好几段，每段都有一定概率给敌人挂上流血或中毒。费用中等，单段伤害不高，赢在次数。" },
        { id: "aoe", label: "🔥 漫天花火", text: "一张打所有敌人的法术卡，走法术伤害那条路（不吃物理防御），并给全体挂上一个持续掉血的负面状态。费用偏高。" },
        { id: "bulwark", label: "🛡 铁壁回震", text: "一张防御卡：给自己罩一面能撑几个回合的盾，同时把受到伤害的一部分反弹回去。它的位置是保命牌，不是输出牌。" },
        { id: "sustain", label: "💧 泉涌回春", text: "一张续航卡：回复一些生命、清掉自己身上的负面状态，最好还能补一点灵力。费用便宜，赢在救命而不是打伤。" },
        { id: "engine", label: "🎴 牌桌引擎", text: "一张辅助卡：靠抽牌、从弃牌堆捞回用过的牌、或者本回合多打一张来赚。它自己不产生伤害，换的是手感与选择权，费用可以贵。" },
        { id: "control", label: "❄ 定身压制", text: "一张控制卡：伤害很低，但能让敌人动不了一个回合，或者让它的攻击与防御掉一截、并在此后更容易受伤。" },
        { id: "grow", label: "🌱 缓慢成长", text: "一张永久成长卡：用掉之后整局都往上加属性（攻击、防御、生命上限之类），但整局只能生效有限的几次，越早用越划算。" }
    ];

    function buildPrompt(request) {
        const want = String(request || "").trim();
        return [
            "#import-contract: " + CONTRACT,
            "[task]",
            "为卡牌 Roguelike《璃月生肖卡》设计自定义卡牌，按下面的格式输出供游戏导入。",
            "遵守游戏现有平衡口径：稀有度定价合理、卡面数字与效果行完全一致。卡的数量按 [需求] 决定（未说明则 1 张）。",
            "",
            "[output format]",
            "只输出下面的格式块，不要解释、不要代码围栏、不要首尾多余文字。",
            "<<<BLOCK type=\"card\" id=\"小写蛇形id\" name=\"卡名≤12字\" emoji=\"表情\" rarity=\"white|blue|purple|orange\" cardType=\"attack|defense|skill\" target=\"single|all|self\" mp=\"0~100\">>>",
            "卡面描述（第一段，≤120字，其中数字必须与效果行一致）",
            "效果行（每行一个，键只能用白名单）：",
            keyTableText(),
            "规则：卡面描述之后每行都必须是效果行；所有行不允许嵌套；结束行必须是单独一行的 <<<END>>>。",
            "约束：attack 卡必须带 percent 或 damage；attack 不支持 buff；带 buff 的 skill 卡 target=self 且不能同时带 debuff。",
            "平衡：percent / damage / shield 三行已在上面按稀有度印出档位，数值不得越档（越档会被逐块拒收，橙卡不给扁平伤害与扁平护盾）；percent 与 hits 算**同一份预算**——percent × hits 也不能越档，段数是倍率的代价；想要更猛就去抬稀有度，别在同档里堆数字；强效果配高 mp，别配 0 费。",
            "",
            "[example]",
            EXAMPLE_BLOCK,
            "",
            "[需求]",
            want || "（把这一行替换成你想要的卡，例如：一张和「月光」有关的紫色辅助卡）"
        ].join("\n");
    }

    /* ---------- 修复提示词：原始需求 + 坏块原文 + 机器可读原因（绝不链式修复） ---------- */
    function buildRepairPrompt(failures, request) {
        const list = (failures || []).filter((f) => f.code !== "E_NO_BLOCKS");
        const want = String(request || "").trim();
        const parts = [
            "#import-contract: " + CONTRACT,
            "[task]",
            "下面的导入块在《璃月生肖卡》自定义卡导入校验中失败，请按原因修复后重新输出。" +
                (want ? "原始需求：" + want : ""),
            "",
            "[broken block]"
        ];
        list.forEach((f) => {
            parts.push(f.text || "（原文缺失）");
            parts.push("原因：#" + f.index + " [" + f.code + "] " + f.message + (f.fix ? "（修复建议：" + f.fix + "）" : ""));
            parts.push("");
        });
        parts.push("[output format]");
        parts.push("只输出修好的块（可以只输出之前失败的那几块），遵守同一契约：");
        parts.push('<<<BLOCK type="card" id="…" name="…" emoji="…" rarity="…" cardType="…" target="…" mp="…">>>');
        parts.push("卡面描述");
        parts.push("效果行（键白名单同前）");
        parts.push("<<<END>>>");
        parts.push("不要任何解释文字。");
        return parts.join("\n");
    }

    const CardImport = {
        TOOL, VERSION, CONTRACT,
        EFFECT_KEYS, PERM_EFFECTS, BUFF_KEYS, DEBUFF_KEYS, PROC_KEYS,
        SHIELD_BANDS, PERCENT_BANDS, DAMAGE_BANDS, BAND_TABLES, RARITY_LABEL, RARITY_SHORT,
        CARD_TYPE_LABEL, TARGET_LABEL,
        EXAMPLE_BLOCK, TEMPLATES, keyTableText, bandText, buildPrompt, parseImport, buildRepairPrompt
    };
    root.CardImport = CardImport;
    if (typeof module !== "undefined" && module.exports) module.exports = CardImport;
})(typeof globalThis !== "undefined" ? globalThis : window);
