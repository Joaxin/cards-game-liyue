const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const MANUAL_FILES = [
    "docs/游戏说明.md",
    "docs/战斗与卡牌.md",
    "docs/地图与探索.md",
    "docs/界兽与引路.md",
    "docs/设置与存档.md"
];

function readManualPage(file) {
    if (!MANUAL_FILES.includes(file)) throw new Error(`未知玩家说明页：${file}`);
    return fs.readFileSync(path.join(ROOT, file), "utf8");
}

function readManual(...files) {
    return (files.length ? files : MANUAL_FILES).map(readManualPage).join("\n\n");
}

module.exports = { ROOT, MANUAL_FILES, readManual, readManualPage };
