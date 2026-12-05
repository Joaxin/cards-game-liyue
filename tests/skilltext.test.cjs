/* =========================================================
 * 技能文案测试：用真实 data.json 全量跑一遍，保证不再有任何英文标识符露出
 * 运行：node --test tests/skilltext.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

require(path.join(__dirname, "../js/core/state.js"));
globalThis.GAME.data = JSON.parse(fs.readFileSync(path.join(__dirname, "../data.json"), "utf8"));
const T = require(path.join(__dirname, "../js/core/skilltext.js"));

const DATA = globalThis.GAME.data;
const allSkills = DATA.enemies.flatMap((e) => (e.skills || []).map((s) => Object.assign({ _enemy: e.name }, s)));
const effects = [...new Set(allSkills.map((s) => s.effect).filter(Boolean))];
const conditions = [...new Set(allSkills.map((s) => s.condition).filter(Boolean))];
const procs = [...new Set(allSkills.map((s) => s.proc && s.proc.status).filter(Boolean))];

test("data.json 里每个 effect key 都有专属中文文案", () => {
    const missing = effects.filter((k) => !T.EFFECT_TEXT[String(k).toLowerCase()]);
    assert.deepStrictEqual(missing, [], "以下效果未收录文案：" + missing.join(", "));
});

test("所有技能描述都是纯中文句子，不含英文标识符/原始 key/占位符", () => {
    assert.ok(allSkills.length > 30, "夹具太小，没扫到全部技能");
    allSkills.forEach((s) => {
        const text = T.describeSkill(s).text;
        assert.ok(text && text.length > 4, s._enemy + " 的技能「" + s.name + "」没有描述");
        assert.ok(!/_/.test(text), "残留下划线标识符：" + s._enemy + " · " + s.name + " → " + text);
        assert.ok(!/[a-zA-Z]{4,}/.test(text.replace(/MP/g, "")), "残留英文单词：" + s._enemy + " · " + s.name + " → " + text);
        if (s.effect) assert.ok(!text.toLowerCase().includes(String(s.effect).toLowerCase()), "回显了 effect 原始 key：" + text);
    });
});

test("触发条件与附加状态同样中文化", () => {
    conditions.forEach((c) => {
        const label = T.describeCondition(c);
        assert.ok(!/_/.test(label), "条件 key 未被翻译：" + c);
        assert.ok(!/[a-zA-Z]/.test(label), "条件里残留英文：" + c + " → " + label);
    });
    procs.forEach((p) => {
        const one = allSkills.find((s) => s.proc && s.proc.status === p);
        const text = T.describeSkill(one).text;
        assert.ok(!new RegExp(String(p).toLowerCase()).test(text.toLowerCase()), "附加状态露出原始 key：" + p);
    });
    assert.ok(T.describeSkill({ proc: { status: "stun", dur: 1 } }).text.includes("眩晕"));
});

test("数值会被写进句子而不是丢给玩家去换算", () => {
    const find = (name) => allSkills.find((s) => s.name === name);
    assert.match(T.describeSkill(find("地动山摇")).text, /连续 3 段.*120%.*无视你的防御/);
    assert.match(T.describeSkill(find("蛇蜕重生")).text, /首次跌破 20%.*回复全部生命/);
    assert.match(T.describeSkill(find("暴食之欲")).text, /回复自身 30% 最大生命.*攻击提升 20%/);
    assert.match(T.describeSkill(find("忠诚守护")).text, /永久提升 10% 攻击、10% 防御/);
    /* 这条只咬「伤害数字确实被写进了句子」：具体倍率是平衡参数，别钉死，改数值时不用再改测试 */
    const an = find("暗影突袭");
    assert.match(T.describeSkill(an).text, new RegExp(an.damagePercent + "%.*流血"));
    const wool = find("羊毛结界");
    assert.match(T.describeSkill(wool).text, new RegExp(`降低 ${Math.round(wool.reducePercent * 100)}%.*反弹 ${Math.round(wool.reflectPercent * 100)}%`));
    const aura = T.describeSkill(find("徒手接刃"));
    assert.ok(/反弹 \d+% 所受伤害到你身上/.test(aura.text), aura.text);
    assert.ok(!/受到伤害降低/.test(aura.text), "纯反伤光环不许顺手写出减伤");
    assert.match(T.describeSkill(find("七十二变")).text, /分裂出 2 个分身/);
    assert.match(T.describeSkill({ name: "踏火冲锋", damagePercent: 80, ignoreDef: true }).text, /80%.*无视你的防御/);
});

test("效果自带血量门槛时不再重复条件前缀", () => {
    const find = (name) => allSkills.find((s) => s.name === name);
    ["蛇蜕重生", "虎魄觉醒", "真龙形态"].forEach((n) => {
        assert.ok(!/^当自身/.test(T.describeSkill(find(n)).text), n + " 的条件前缀重复了");
    });
    assert.match(T.describeSkill(find("群鼠召唤")).text, /^当自身生命低于 50% 时，/);
    assert.match(T.describeSkill(find("月光治愈")).text, /^当自身残血时，/);
});

test("未知效果/状态走兜底描述，绝不回显原始 key", () => {
    const text = T.describeSkill({ effect: "mystery_dragon_power", proc: { status: "unknown_curse", dur: 2 } }).text;
    assert.ok(!/_/.test(text), text);
    assert.ok(!/mystery|dragon|unknown/.test(text), text);
    assert.ok(T.describeEffect("brand_newspell", {}).length === 1);
});
