const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ROOT, MANUAL_FILES, readManual } = require("./doc-source.cjs");

const EYE_FILES = [
    "docs/眼验/第001-035项.md",
    "docs/眼验/第036-070项.md",
    "docs/眼验/第071-100项.md",
    "docs/眼验/第101-122项.md"
];
const REF_FILES = [
    "docs/refs/状态存档.md",
    "docs/refs/地图实体.md",
    "docs/refs/战斗卡牌.md",
    "docs/refs/UI剧情输入.md",
    "docs/refs/验证设计边界.md"
];

function read(file) {
    return fs.readFileSync(path.join(ROOT, file), "utf8");
}

function section(text, title) {
    const start = text.indexOf(`## ${title}\n`);
    assert.ok(start >= 0, `找不到小节：${title}`);
    const rest = text.slice(start + title.length + 3);
    const end = rest.indexOf("\n## ");
    return end < 0 ? rest : rest.slice(0, end);
}

function bulletCount(text) {
    return text.split(/\r?\n/).filter((line) => line.startsWith("- ")).length;
}

function tableRows(text, header) {
    return text.split(/\r?\n/).filter((line) =>
        line.startsWith("| ") && !line.startsWith("| ---") && !line.startsWith(`| ${header} |`));
}

function walk(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return ["_archive", ".git", "node_modules"].includes(entry.name) ? [] : walk(full);
        return entry.isFile() && entry.name.endsWith(".md") ? [full] : [];
    });
}

function headingSlugs(text) {
    const used = new Map();
    return text.split(/\r?\n/).filter((line) => /^#{1,6}\s+/.test(line)).map((line) => {
        const base = line.replace(/^#{1,6}\s+/, "")
            .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
            .replace(/[`*_~]/g, "")
            .trim().toLowerCase()
            .replace(/[^\p{L}\p{N}\s-]/gu, "")
            .replace(/\s+/g, "-");
        const count = used.get(base) || 0;
        used.set(base, count + 1);
        return count ? `${base}-${count}` : base;
    });
}

test("玩家说明按主题路由，聚合读取覆盖全部五页", () => {
    assert.deepEqual(MANUAL_FILES, [
        "docs/游戏说明.md",
        "docs/战斗与卡牌.md",
        "docs/地图与探索.md",
        "docs/界兽与引路.md",
        "docs/设置与存档.md"
    ]);
    const entry = read("docs/游戏说明.md");
    const manual = readManual();
    for (const file of MANUAL_FILES) {
        const text = read(file);
        assert.ok(text.trim().length > 0, `${file} 是空页`);
        assert.ok(manual.includes(text), `聚合读取漏掉 ${file}`);
        if (file !== "docs/游戏说明.md") {
            assert.ok(entry.includes(`](${path.basename(file)})`), `入口页没有链接 ${file}`);
        }
    }
});

test("玩家说明可按责任页读取，未知页名直接失败", () => {
    const combat = readManual("docs/战斗与卡牌.md");
    assert.ok(combat.includes("# 璃月生肖卡 — 战斗与卡牌"));
    assert.ok(!combat.includes("# 璃月生肖卡 — 地图与探索"));
    assert.throws(() => readManual("docs/不存在.md"), /未知玩家说明页/);
});

test("维护约定只留路由，专题条目与实现索引数量完整", () => {
    const agents = read("AGENTS.md");
    for (const file of REF_FILES) assert.ok(agents.includes(`](${file})`), `维护约定没有链接 ${file}`);
    assert.ok(!agents.includes("`GAME` 顶层字段保持稳定"), "详细状态不变量又复制回了 AGENTS.md");
    assert.ok(!agents.includes("`chapterScale` 不封顶"), "已定案表又复制回了 AGENTS.md");

    assert.equal(bulletCount(section(read(REF_FILES[0]), "状态与存档")), 10);
    assert.equal(bulletCount(section(read(REF_FILES[1]), "地图")), 16);
    assert.equal(bulletCount(section(read(REF_FILES[2]), "战斗与卡牌")), 16);
    assert.equal(bulletCount(section(read(REF_FILES[3]), "UI、剧情与输入")), 7);
    assert.equal(tableRows(section(read(REF_FILES[4]), "已定案，不重开"), "事项").length, 12);
    assert.equal(tableRows(section(read("docs/架构.md"), "10. 实现索引"), "主题").length, 21);
});

test("眼验清单四页合计 119 条，编号、缺口与顺序不变", () => {
    const counts = EYE_FILES.map((file) => tableRows(read(file), "#").length);
    assert.deepEqual(counts, [35, 34, 28, 22]);
    const labels = EYE_FILES.flatMap((file) => tableRows(read(file), "#").map((row) => row.split("|")[1].trim()));
    const circled = [
        ...Array.from({ length: 20 }, (_, i) => String.fromCodePoint(0x2460 + i)),
        ...Array.from({ length: 15 }, (_, i) => String.fromCodePoint(0x3251 + i)),
        ...Array.from({ length: 15 }, (_, i) => String.fromCodePoint(0x32B1 + i))
    ].filter((label) => label !== "㊹");
    const numbered = Array.from({ length: 72 }, (_, i) => String(i + 51))
        .filter((label) => label !== "83" && label !== "84");
    assert.deepEqual(labels, [...circled, ...numbered]);

    const index = read("docs/todo-眼验.md");
    for (const file of EYE_FILES) {
        const relative = path.relative("docs", file).split(path.sep).join("/");
        assert.ok(index.includes(`](${relative})`), `眼验索引没有链接 ${file}`);
    }
    assert.ok(index.includes("119 条"), "眼验索引没有声明总条数");
});

function inspectLinks(file, text) {
    let linkCount = 0;
    const broken = [];
    for (const match of text.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
        const raw = match[1].trim();
        if (/^(?:https?:|mailto:)/.test(raw)) continue;
        const target = raw.startsWith("<") ? raw.slice(1, raw.indexOf(">")) : raw.split(/\s+/)[0];
        const hashAt = target.indexOf("#");
        const relative = hashAt < 0 ? target : target.slice(0, hashAt);
        const fragment = hashAt < 0 ? "" : decodeURIComponent(target.slice(hashAt + 1));
        const decodedRelative = decodeURIComponent(relative);
        const resolved = decodedRelative ? path.resolve(path.dirname(file), decodedRelative) : file;
        linkCount++;
        if (!fs.existsSync(resolved)) {
            broken.push(`${path.relative(ROOT, file)} -> ${target}（文件不存在）`);
            continue;
        }
        if (fragment && resolved.toLowerCase().endsWith(".md")) {
            const slugs = headingSlugs(fs.readFileSync(resolved, "utf8"));
            if (!slugs.includes(fragment)) broken.push(`${path.relative(ROOT, file)} -> ${target}（锚点不存在）`);
        }
    }
    return { linkCount, broken };
}

test("活跃 Markdown 的本地链接与标题锚点都能落到实际文件", () => {
    const files = [
        path.join(ROOT, "README.md"),
        path.join(ROOT, "AGENTS.md"),
        path.join(ROOT, "plans/README.md"),
        ...walk(path.join(ROOT, "docs"))
    ];
    let linkCount = 0;
    const broken = [];
    for (const file of files) {
        const result = inspectLinks(file, fs.readFileSync(file, "utf8"));
        linkCount += result.linkCount;
        broken.push(...result.broken);
    }
    assert.ok(linkCount > 30, `只解析到 ${linkCount} 个链接，检查器可能失效`);
    assert.deepEqual(broken, []);
});

test("同页锚点按当前文件解析，坏标题不会假绿", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cards-doc-anchor-"));
    const file = path.join(dir, "sample.md");
    try {
        fs.writeFileSync(file, "# 真标题\n\n[坏](#没有这个标题)\n");
        const bad = inspectLinks(file, fs.readFileSync(file, "utf8"));
        assert.equal(bad.linkCount, 1);
        assert.match(bad.broken[0], /锚点不存在/);

        fs.writeFileSync(file, "# 真标题\n\n[好](#真标题)\n");
        assert.deepEqual(inspectLinks(file, fs.readFileSync(file, "utf8")).broken, []);
    } finally {
        fs.rmSync(dir, { recursive: true });
    }
});
