/* =========================================================
 * 十二界洞穴纯文案护栏
 * 运行：node --test tests/cavedata.test.cjs
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

require(path.join(__dirname, "../js/core/state.js"));
const { GameConst } = require(path.join(__dirname, "../js/core/state.js"));
const { CaveLore } = require(path.join(__dirname, "../js/core/cavedata.js"));
const order = GameConst.CHAPTER_ORDER;
const charCount = (text) => Array.from(text).length;

test("全局脚本与 CommonJS 暴露同一个 CaveLore，且只有 of/all 两个入口", () => {
    assert.strictEqual(globalThis.CaveLore, CaveLore);
    assert.deepEqual(Object.keys(CaveLore), ["of", "all"]);
});

test("all() 的键集合与 GameConst.CHAPTER_ORDER 完全一致", () => {
    const all = CaveLore.all();
    assert.deepEqual(Object.keys(all).sort(), [...order].sort());
    assert.deepEqual(Object.keys(all), order);
});

test("十二章均有 name/inscription/rumor，非空且三类文案各自不重复", () => {
    for (const field of ["name", "inscription", "rumor"]) {
        const values = order.map((zid) => CaveLore.of(zid)[field]);
        for (const value of values) {
            assert.equal(typeof value, "string");
            assert.ok(value.trim().length > 0, `${field} 不得为空`);
        }
        assert.equal(new Set(values).size, order.length, `${field} 不得重复`);
    }
    for (const zid of order) {
        assert.deepEqual(Object.keys(CaveLore.of(zid)), ["name", "inscription", "rumor"]);
    }
});

test("短铭文为八至十八字，守门传闻为二十五至五十字", () => {
    for (const zid of order) {
        const { inscription, rumor } = CaveLore.of(zid);
        assert.ok(charCount(inscription) >= 8 && charCount(inscription) <= 18,
            `${zid} 的铭文长度越界：${charCount(inscription)}`);
        assert.ok(charCount(rumor) >= 25 && charCount(rumor) <= 50,
            `${zid} 的传闻长度越界：${charCount(rumor)}`);
    }
});

test("戌狗明确封里无妖，只有老狗与一段旧话，且不提镇洞妖", () => {
    const { rumor } = CaveLore.of("dog");
    assert.match(rumor, /封里没有妖/);
    assert.match(rumor, /只有老狗/);
    assert.match(rumor, /那段[^；]*话/);
    assert.doesNotMatch(rumor, /镇洞妖/);
});

test("其余十一章的守门传闻都自然提到镇洞妖", () => {
    for (const zid of order.filter((id) => id !== "dog")) {
        assert.match(CaveLore.of(zid).rumor, /镇洞妖/, `${zid} 缺少镇洞妖传闻`);
    }
});

test("未知界及原型链键均返回 null", () => {
    for (const zid of ["unknown", "__proto__", "constructor", "toString", "", null, undefined]) {
        assert.strictEqual(CaveLore.of(zid), null, `${String(zid)} 不应命中洞穴`);
    }
});

test("all() 每次返回记录的浅拷贝，改副本不污染真源", () => {
    const before = CaveLore.all();
    const copy = CaveLore.all();
    assert.notStrictEqual(copy, before);
    for (const zid of order) {
        assert.notStrictEqual(copy[zid], before[zid], `${zid} 的记录不应与真源共用对象`);
    }

    copy.rat.name = "改过的洞名";
    copy.rat.inscription = "改过的铭文";
    copy.rat.rumor = "改过的传闻";
    copy.extra = { name: "多余的界", inscription: "多余", rumor: "多余" };
    delete copy.ox;

    assert.deepEqual(CaveLore.all(), before);
});

test("纯文案不写数值、关键道具、战斗规则或王子公主下落", () => {
    for (const zid of order) {
        const cave = CaveLore.of(zid);
        const text = `${cave.name}${cave.inscription}${cave.rumor}`;
        assert.doesNotMatch(text, /[0-9零〇一二三四五六七八九十百千万两几半]/, `${zid} 含数值`);
        assert.doesNotMatch(text, /王子|公主|钥匙|费用|伤害|生命|攻击|防御|回合|卡牌|战斗|规则/,
            `${zid} 含玩法或剧透信息`);
    }
});
