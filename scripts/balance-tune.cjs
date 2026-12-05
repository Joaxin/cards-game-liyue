/* =========================================================
 * data.json 历史调参规则对照（只读，绝不写盘）
 *
 * 为什么不再写盘：本脚本原先以 data.json.bak 为基准，而那个备份从来不存在，
 * 于是每次都拿当前值再乘一遍——经验 ×2、王 HP×0.55、≤40 护盾 ×1.6、white18 直给 300，
 * 且全文件没有一处同步 desc，留下 8 张卡「卡面写 25 点、实给 40 点」。
 * 那批偏差已经按数值改完文案，并由 tests/cardtext.test.cjs 钉住，不许再来一次。
 *
 * 用法：node scripts/balance-tune.cjs   （只打印，不改任何文件）
 * ========================================================= */
const fs = require("fs");
const path = require("path");

const file = path.join(__dirname, "../data.json");
const d = JSON.parse(fs.readFileSync(file, "utf8"));
const bak = path.join(__dirname, "../data.json.bak");

const plan = [];

d.enemies.forEach((e) => {
    const id = e.id;
    if (id.includes("_king")) {
        plan.push([id + ".maxHp", e.maxHp, Math.round(e.maxHp * 0.55), "HP×0.55"]);
        if (id === "dragon_king") {
            plan.push([id + ".atk", e.atk, 620, "脚本目标 620；现值更低＝后来手调压过，以现值为准"]);
            plan.push([id + ".def", e.def, 320, "同上"]);
            (e.skills || []).forEach((s, i) => {
                if (s.damagePercentMin === 600) plan.push([`${id}.skills[${i}]`, "600-900%", "380-520%", "呼风唤雨降档（已生效，重跑无变化）"]);
            });
        } else if (id === "tiger_king") {
            plan.push([id + ".atk", e.atk, 520, "脚本目标 520；现值更低＝后来手调压过"]);
        }
        return;
    }
    const bump = id.includes("_normal") ? 2 : id.includes("_demon") ? 1.5 : id.includes("_captain") ? 1.3 : 0;
    if (bump) plan.push([id + ".expReward", e.expReward, Math.round(e.expReward * bump), `经验×${bump}`]);
});

d.cards.forEach((c) => {
    if (c.type !== "defense" || !c.shield) return;
    const next = c.id === "white18" ? 300 : c.shield <= 40 ? Math.round(c.shield * 1.6) : c.shield;
    if (next !== c.shield) plan.push([c.id + ".shield", c.shield, next, "≤40 小盾 ×1.6（当年漏改 desc）"]);
});

const stale = plan.filter(([, , , note]) => String(note).includes("漏改"));
console.log(`基准文件 data.json.bak：${fs.existsSync(bak) ? "存在" : "不存在（所以旧版「以备份为基准」是假的）"}`);
console.log(`若再跑一次旧逻辑，将改写 ${plan.length} 个字段，其中 ${stale.length} 个会再次与卡面文案脱钩：\n`);
plan.forEach(([k, from, to, note]) => console.log(`  ${String(k).padEnd(26)} ${String(from).padStart(6)} → ${String(to).padStart(6)}  ${note}`));
console.log("\n本脚本只报告，不写盘。要动数值就直接改 data.json，然后跑 node --test tests/cardtext.test.cjs。");
