/* =========================================================
 * 敌人十二生肖形象：调色板单一数据源 + 手绘全 6 档 + 妖档恶魔身份
 * 运行：node --test tests/enemy-visual.test.cjs
 * 背景：旧版 svg-templates(底/剪影色) 与 bossart(脸色) 两套色板各写各的，6/12 生肖对不上；
 *       手绘只覆盖王子/公主/王三档，普通/妖/队长全是 emoji。本测试盯住整改后的三条不变量。
 * ========================================================= */
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

test("敌人形象：调色板单一源(派生=SP) + 手绘全 6 档 + 妖档恶魔身份 + 开关默认关", () => {
    /* svg-templates.js 顶层写 window.SvgTemplates，node 下补一个 window 指向 globalThis；
       bossart.js 先加载（它才是脸色唯一源），svg-templates 次加载（从 window.BossArt.SP 派生） */
    globalThis.window = globalThis;
    require(path.join(__dirname, "../js/sprites/bossart.js"));
    require(path.join(__dirname, "../js/svg-templates.js"));
    const BossArt = globalThis.BossArt;
    const ST = globalThis.SvgTemplates;

    const ZID = { "鼠":"rat","牛":"ox","虎":"tiger","兔":"rabbit","龙":"dragon","蛇":"snake","马":"horse","羊":"sheep","猴":"monkey","鸡":"chicken","狗":"dog","猪":"pig" };
    const ALL_ZID = ["rat","ox","tiger","rabbit","snake","horse","sheep","monkey","chicken","dog","pig","dragon"];
    const TIERS = ["normal","demon","captain","prince","princess","king"];
    const darken = (hex, k) => {
        const n = parseInt(hex.slice(1), 16);
        const ch = (sh) => Math.max(0, Math.min(255, Math.round(((n >> sh) & 255) * k)));
        return "#" + [ch(16), ch(8), ch(0)].map((v) => v.toString(16).padStart(2, "0")).join("");
    };

    /* ① BossArt 导出 SP，作为脸色唯一数据源 */
    assert.ok(BossArt.SP && BossArt.SP.rat, "BossArt 应导出 SP 色板");

    /* ② svg-templates 的底/剪影色必须由 SP.fur 派生（脸与框同色系，消除 6/12 分裂） */
    for (const z in ZID) {
        const fur = BossArt.SP[ZID[z]].fur;
        assert.strictEqual(ST.ZODIAC[z].secondary, fur, `${z} 剪影品牌色应等于脸色 ${fur}（现 ${ST.ZODIAC[z].secondary}）`);
        assert.strictEqual(ST.ZODIAC[z].primary, darken(fur, 0.6), `${z} 剪影纵深色应是脸色压暗一档`);
    }

    /* ③ 手绘全 6 档都出 SVG（战斗/图鉴） */
    BossArt.setEnabled(true);
    for (const zid of ALL_ZID) {
        for (const tier of TIERS) {
            const s = BossArt.portrait(zid, tier);
            assert.ok(s && s.indexOf("<svg") === 0, `${zid}_${tier} 应出手绘立绘`);
        }
    }

    /* ④ 妖档恶魔身份：红瞳 + 头后红晕；且妖框色与队长框色分开 */
    const demon = BossArt.portrait("rat", "demon");
    assert.ok(/fill="#ef4444"/.test(demon), "妖应有红瞳（#ef4444）");
    assert.ok(/fill="#dc2626"/.test(demon), "妖应有头后妖气红晕");
    assert.strictEqual(ST.RANK_STYLE["妖"].border, "#DC2626", "妖档边框应为恶魔红");
    assert.notStrictEqual(ST.RANK_STYLE["妖"].border, ST.RANK_STYLE["队长"].border, "妖与队长边框不许再同色（旧版都偏蓝）");

    /* ⑤ 王/王子/公主三档的老特征不许被这次改动碰坏（威严度回归抽点） */
    const ratKing = BossArt.portrait("rat", "king");
    assert.ok(ratKing.indexOf("M4,101") > -1, "王仍要有肩线出框的大氅");
    assert.ok((ratKing.match(/fill="#0b1220" opacity="0\.9"/g) || []).length === 2, "王仍要两道眉骨投影");
    const ratPrince = BossArt.portrait("rat", "prince");
    assert.ok((ratPrince.match(/fill="#1f2937"/g) || []).length >= 2, "王子仍要圆眼+高光那套萌系眼");

    /* ⑥ 开关默认关：不开启时 portraitFor 一律 null（回 emoji 链） */
    BossArt.setEnabled(false);
    assert.strictEqual(BossArt.portraitFor({ id: "rat_prince" }), null, "默认关闭不该成立绘");
    assert.strictEqual(BossArt.portraitFor({ id: "rat_normal" }), null, "默认关闭时普通小妖也不出手绘");
});

/* =========================================================
 * 阶位色单一源：RANK_STYLE(svg-templates) 与 TIER_STYLE(gamemap) 逐档字节一致
 * 背景：地图上的 tier 光环(ring) 与战斗立绘的阶位框色(rank border) 是「同一个敌人同一档」的两种画法。
 *       两处各抄一份颜色＝改一处忘了另一处，同一个队长在图上与卡上是两个色。
 *       本用例把两份源码当文本读出来对撞，并钉死中国色的具体值（漂回 Tailwind 蓝紫粉金当场红）。
 * ========================================================= */
test("阶位色单一源：RANK_STYLE 与 TIER_STYLE 逐档同色，且为中国色（妖仍恶魔红）", () => {
    const fs = require("node:fs");
    const srcSvg = fs.readFileSync(path.join(__dirname, "../js/svg-templates.js"), "utf8");
    const srcMap = fs.readFileSync(path.join(__dirname, "../js/map/gamemap.js"), "utf8");

    const rankAt = srcSvg.indexOf("const RANK_STYLE");
    const tierAt = srcMap.indexOf("const TIER_STYLE");
    assert.ok(rankAt > 0 && tierAt > 0, "没找到 RANK_STYLE / TIER_STYLE，检查源码或改动了命名");
    const rankBlock = srcSvg.slice(rankAt, srcSvg.indexOf("};", rankAt));
    const tierBlock = srcMap.slice(tierAt, srcMap.indexOf("};", tierAt));

    /* 中文档名 → 地图 tier 键：同一个敌人的两种叫法 */
    const PAIRS = [["妖", "demon"], ["队长", "captain"], ["公主", "princess"], ["王子", "prince"], ["领袖", "prince"], ["王", "king"]];
    const rankBorder = (key) => {
        const m = rankBlock.match(new RegExp(`"${key}"\\s*:\\s*\\{[^}]*border:\\s*"(#[0-9A-Fa-f]{6})"`));
        return m && m[1];
    };
    const tierRing = (key) => {
        const m = tierBlock.match(new RegExp(`\\b${key}\\s*:\\s*\\{[^}]*ring:\\s*"(#[0-9A-Fa-f]{6})"`));
        return m && m[1];
    };

    /* ① 两处逐档字节一致（不分大小写） */
    for (const [rk, tk] of PAIRS) {
        const rb = rankBorder(rk), tr = tierRing(tk);
        assert.ok(rb, `RANK_STYLE["${rk}"] 没读到 border`);
        assert.ok(tr, `TIER_STYLE.${tk} 没读到 ring`);
        assert.strictEqual(rb.toLowerCase(), tr.toLowerCase(),
            `${rk}(${rb}) 与 ${tk}(${tr}) 不同色：同一个敌人图上与卡上是两个色`);
    }

    /* ② 钉死中国色（改动误漂回旧 Tailwind 色就红） */
    assert.strictEqual(rankBorder("妖").toUpperCase(), "#DC2626", "妖档仍应是恶魔红（测试另处也已钉死）");
    assert.strictEqual(rankBorder("队长").toLowerCase(), "#2e6b8a", "队长应石青 #2e6b8a");
    assert.strictEqual(rankBorder("公主").toLowerCase(), "#c2557a", "公主应藕荷 #c2557a");
    assert.strictEqual(rankBorder("王子").toLowerCase(), "#5b4b8a", "王子应黛 #5b4b8a");
    assert.strictEqual(rankBorder("王").toLowerCase(), "#b08a3e", "王应古铜金 #b08a3e");

    /* ③ 两份源码都不许再留旧 Tailwind 阶位色 */
    for (const hex of ["#3B82F6", "#A855F7", "#EC4899", "#EAB308"]) {
        assert.ok(!rankBlock.includes(hex) && !tierBlock.includes(hex),
            `阶位色还留着旧 Tailwind 色 ${hex}——改了一处漏了另一处，或压根没换`);
    }
});

/* =========================================================
 * 🐉「龙的大小」倍率表：一张表同驱地图王脸／战斗卡／图鉴槽
 * 背景：他要求辰龙放大一倍，且点名要「同一张按生肖的倍率表」同时驱动三处——只放一处会
 *       出现地图上巨龙、进战斗缩回原形。表在 js/sprites/bossart.js 的 ART_SCALE，
 *       其余十一界必须与今天逐像素相同（没进表＝1）。
 * 口径：地图那一侧用假 canvas/假 Image 真跑 drawEntity（量的是画出来的宽高，不是源码字符串）；
 *       界面那一侧量 buildPortrait 真发出去的盒子宽高与 --boss-scale，再把 styles.css 的选择器
 *       对撞过来——JS 挂了变量而 CSS 没乘，屏幕上什么都没有，这类接缝只有两头都对才拦得住。
 * ========================================================= */
test("🐉 龙的大小：一张倍率表同驱地图脸／战斗卡／图鉴槽，其余十一界一像素不改", () => {
    const fs = require("node:fs");
    globalThis.window = globalThis;
    require(path.join(__dirname, "../js/sprites/bossart.js"));
    require(path.join(__dirname, "../js/svg-templates.js"));
    const BossArt = globalThis.BossArt;
    const ST = globalThis.SvgTemplates;
    const OTHERS = ["rat", "ox", "tiger", "rabbit", "snake", "horse", "sheep", "monkey", "chicken", "dog", "pig"];

    /* ① 表本身：只列辰龙，号就是 2；没进表的一律 1 */
    assert.deepStrictEqual(Object.keys(BossArt.ART_SCALE), ["dragon"],
        "倍率表此刻只该有 dragon 一行——别的生肖要放大得由人明确加行，不许顺手填");
    assert.strictEqual(BossArt.scaleFor("dragon"), 2, "辰龙＝两倍");
    for (const z of OTHERS) assert.strictEqual(BossArt.scaleFor(z), 1, `${z} 没进表就该是 1（今天的大小）`);
    assert.strictEqual(BossArt.scaleFor("nope"), 1, "认不出的生肖不许放大");
    assert.strictEqual(BossArt.scaleFor(undefined), 1, "兜底：取不到号＝1，不许把脸缩成 0");

    /* ② 地图：真的画成两倍，且烤图分辨率跟着升（128 烤 140＝拉伸糊成一团） */
    const drawn = [];
    globalThis.document = {
        createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => {} }) })
    };
    globalThis.Image = class { set src(_) { if (this.onload) this.onload(); } };
    const ctx = { drawImage: (img, x, y, w, h) => drawn.push({ w, h, baked: img.width }) };
    const OX = { kind: "enemy", enemyId: "ox_king" };
    const DK = { kind: "enemy", enemyId: "dragon_king" };
    BossArt.setEnabled(true);
    assert.strictEqual(BossArt.drawEntity(ctx, OX, 0, 0, 70), false, "首帧只发起烘焙，该退回 emoji 链");
    assert.strictEqual(BossArt.drawEntity(ctx, OX, 0, 0, 70), true, "烘焙就绪后地图上的王脸该走手绘");
    BossArt.drawEntity(ctx, DK, 0, 0, 70);
    assert.strictEqual(BossArt.drawEntity(ctx, DK, 0, 0, 70), true, "辰龙也一样走手绘");
    assert.deepStrictEqual(drawn.map((d) => d.w), [70, 140],
        "丑牛该仍是 70px，辰龙该画成 140px（现在：" + drawn.map((d) => d.w).join("/") + "）");
    assert.deepStrictEqual(drawn.map((d) => d.baked), [128, 256],
        "两倍的脸要连烤图一起升到 256；其余界仍按 128，不许为一只龙把十二界的烤图都翻倍");

    /* ③ 界面：buildPortrait 把盒子宽高与 --boss-scale 一起发出去 */
    const boxOf = (html) => Number((html.match(/position:relative;width:([\d.]+)px/) || [])[1]);
    const scaleOf = (html) => Number((html.match(/--boss-scale:([\d.]+)/) || [])[1]);
    const dkHtml = ST.buildPortrait({ id: "dragon_king", emoji: "🐲" });
    const oxHtml = ST.buildPortrait({ id: "ox_king", emoji: "🐮" });
    assert.strictEqual(scaleOf(dkHtml), 2, "辰龙立绘没把倍率挂进容器");
    assert.strictEqual(scaleOf(oxHtml), 1, "其余界挂 1：CSS 乘 1＝今天的像素");
    assert.strictEqual(boxOf(dkHtml), boxOf(oxHtml) * 2,
        "盒子宽高要跟着翻倍，否则脸大框小、名字与 HP 行被盖住");
    BossArt.setEnabled(false);
    assert.strictEqual(scaleOf(ST.buildPortrait({ id: "dragon_king", emoji: "🐲" })), 1,
        "关掉「Boss 矢量立绘」＝整块回到今天的大小，不该留一个空大的框");
    BossArt.setEnabled(true);

    /* ④ CSS 接缝：JS 把 --boss-scale 挂上之后，每一处该跟着长的宽高都得真写成 calc(px * var(--boss-scale, 1))。
       按「具体那一串 + 出现次数」逐处量：宽或高漏一处、某一档屏幕漏乘，计数立刻掉，红得指名道姓。
       （.enemy-card 的宽与下限写在同一行，纯 substring 会把 min-width 也算成 width，所以只数完整 calc 段） */
    const css = fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8");
    const count = (needle) => css.split(needle).length - 1;
    const CSS_SLOTS = [
        ["立绘本体 .boss-art-overlay 的宽＋高", "calc(74px * var(--boss-scale, 1))", 2],
        ["图鉴槽 .codex-portrait 的宽＋高", "calc(80px * var(--boss-scale, 1))", 2],
        ["战斗卡 .enemy-card 桌面档宽", "calc(140px * var(--boss-scale, 1))", 1],
        ["战斗卡 .enemy-card 桌面档宽下限", "calc(130px * var(--boss-scale, 1))", 1],
        ["战斗卡手机档（@media max-width: 991.98px）宽＋下限", "calc(110px * var(--boss-scale, 1))", 2],
        ["战斗卡平板档（@media 768~991.98px）宽＋下限", "calc(132px * var(--boss-scale, 1))", 2],
        ["战斗卡舞台档（body.stage-fs）宽", "calc(190px * var(--boss-scale, 1))", 1],
        ["战斗卡舞台档（body.stage-fs）宽下限", "calc(178px * var(--boss-scale, 1))", 1],
    ];
    for (const [who, needle, want] of CSS_SLOTS) {
        assert.strictEqual(count(needle), want,
            `${who} 该有 ${want} 处「${needle}」，实测 ${count(needle)} 处：JS 挂了 --boss-scale 而 CSS 没乘＝屏幕上什么都没变`);
    }

    /* ⑤ 类名两头对账：JS 发出去的名字 CSS 里必须有规则，CSS 引用的名字 JS 必须还在发 */
    const srcSvg = fs.readFileSync(path.join(__dirname, "../js/svg-templates.js"), "utf8");
    assert.ok(srcSvg.includes('class="boss-art-overlay"'),
        "svg-templates.js 不再发 .boss-art-overlay 这个名字：CSS 那侧的 calc 成了空规则");
    for (const sel of [".boss-art-overlay {", ".codex-portrait {", ".enemy-card {", "body.stage-fs .enemy-card {"]) {
        assert.ok(css.includes(sel), `styles.css 里找不到 ${sel}：改名只改一头的静默失效`);
    }

    /* ⑥ ui.js 两个容器把倍率挂进去（挂在容器上才传得进 CSS 的 calc） */
    const ui = fs.readFileSync(path.join(__dirname, "../js/ui.js"), "utf8");
    assert.ok(/class="enemy-card[^"]*"\s+data-idx="\$\{idx\}"\s+style="--boss-scale:\$\{artScale\}"/.test(ui),
        "战斗卡容器没挂 --boss-scale：卡片宽度不会跟着长");
    assert.ok(/class="codex-portrait" style="--boss-scale:\$\{codexScale\}"/.test(ui),
        "图鉴槽容器没挂 --boss-scale：80px 的槽会把两倍的脸裁成四分之一");

    /* ⑦ 唯一读点：倍率表只许 bossart.js 那一份，别处不许再抄一张（抄了就会两边不同号） */
    for (const rel of ["js/ui.js", "js/svg-templates.js", "js/map/gamemap.js"]) {
        assert.ok(!/ART_SCALE\s*=/.test(fs.readFileSync(path.join(__dirname, "..", rel), "utf8")),
            `${rel} 里又抄了一张 ART_SCALE：三处放大不同步就是这么来的`);
    }
});
