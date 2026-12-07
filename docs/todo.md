# 待办

这里只收还没结的事。玩法规则看 [游戏说明](游戏说明.md)，系统结构看 [架构](架构.md)，改代码前读 [维护约定](../AGENTS.md)。

## 未做

- **【场景素材接线】`MapProps` 的 76 件陈设还没画到地图上**（`js/sprites/props.js` 已建好并自测通过，但没有任何调用点）。
  - **用途**：给 12 界各摆 5-7 件看得见的陈设，纯表现层，不给任何数值、不拦路、不进存档。原有 36 件（每界 3 件）：子鼠 土灶/柴堆/椰壳碗、丑牛 水车/犁/田埂石、卯兔 桂树/石臼/月洞门、巳蛇 石缝/青苔井/蜕皮、午马 风口风车/拴马桩/饮水槽、未羊 云纹石碑/牧栅/野葡藤、申猴 藤架/石凳/桃核堆、酉鸡 鸡舍/谷仓/晒谷匾、戌狗 狗屋/界碑/骨头、亥猪 泥塘/泔水桶/蘑菇架、寅虎 爪痕岩/枯木/霜石、辰龙 云纹石柱/水晶簇/龙门。三期新增 16 件：`ratGranary` 粮囤 / `ratOilLamp` 油灯 / `oxGrainBasket` 谷箩 / `rabbitBasket` 桂花笸箩 / `snakeStoneLamp` 石灯 / `horseSaddleRack` 马鞍架 / `horseHaystack` 草料堆 / `sheepMilkPail` 奶桶+牧杖 / `monkeyBranch` 桃枝挂 / `monkeyChessboard` 石棋盘 / `chickenEggBasket` 蛋筐 / `dogFoodBowl` 食盆 / `pigSlopVat` 潲水缸 / `tigerPeltStone` 虎皮石 / `dragonCoilBase` 蟠龙柱础 / `dragonCenser` 云纹香炉。四期新增 24 件（每界 2 件）：`ratBambooCage` 竹鼠笼 / `ratOilJar` 灯油罐 / `oxBellRack` 牛铃架 / `oxSharePile` 犁铧堆 / `rabbitPestle` 捣药杵 / `rabbitWineJar` 桂花酒坛 / `snakeEggStone` 蛇卵石 / `snakeHerbMortar` 药臼 / `horseShoePile` 蹄铁堆 / `horseSieve` 草料筛 / `sheepBell` 羊铃 / `sheepShears` 剪毛剪 / `monkeyWineJar` 猴儿酒罐 / `monkeyVineBasket` 藤编筐 / `chickenDuster` 鸡毛掸 / `chickenBroodNest` 孵化窝 / `dogWhistle` 猎哨 / `dogDoorStone` 看门石 / `pigSlopLadle` 潲瓢 / `pigScarecrow` 稻草人 / `tigerFangString` 虎牙串 / `tigerScratchLog` 磨爪木 / `dragonScale` 龙鳞片 / `dragonCloudDrum` 云纹鼓。**新件一律排在各界现有陈设之后，前三位下标与名字未动**，`kindsOf(frame)` 直接给全部可用名。
  - **完好 / 破败两态**：`draw` 内部按格坐标定死（`hash(cx,cy,911) < WORN_RATIO(0.4)`），**调用方零改动**，`kindsOf` 报的仍是同一批名字。破败态 = 褪色 + 歪倒 + 长草 + 各件自补的缺角（灶熄/囤空/灯灭/井梁塌/风叶折/水干/桃落/门柱断…）；动效陈设在破败态下强制熄火停转。状态**只跟格走、不跟 kind 走**（同一格上所有陈设同状态，已用测试钉住）。
  - **动效**：灶火/水车/风车/水晶/井水等会动，读 `frame.reduceMotion`（可选，默认 `false`）退化成静止——**这条已有测试钉住，别弄坏**。
  - **入口**：`index.html` 第 975 行已挂 `<script src="js/sprites/props.js?v=20261206a">`（顺序在 `scenery.js` 之后、`mapdata.js` 之前，别挪，`tests/scenery.test.cjs` 钉了这段顺序）。要接的调用点在 `js/map/gamemap.js` 的地图渲染循环里——目前只有 L434-438 一处带保护地引用 `MapProps`，且仅对 `carve/grove/gate` 生效，与陈设名对不上，所以走不到。
  - **API 契约**（照此调用，不要直接调 `KINDS[name]`）：`MapProps.draw(ctx, frame, kind, px, py, ts)`——`(px,py)` 传**该格左上角**像素坐标（同 gamemap 的 `x*TILE+ox`），尺寸读 `frame.tile`；`MapProps.kindsOf(frame)` 按 `frame.zid || frame.realm` 返回该界可用陈设名数组（副本，未知界 `[]`）；`MapProps.enabled(frame)` 在 `uiOpts.scenery === "off"` 或 `frame.airOn === false` 时为 `false`。三者任一真源缺失（`GameMapData.sceneryStyleOf` / `MapScenery.presetOf` / `MapMarks.COLORS`）时 `draw` 安静返回 `false`，不抛异常。
  - **摆放规则建议**（待定，可改）：只在 `T.FLOOR` 上按**格坐标确定性 hash** 稀疏摆放（约 6-8%），避开任何实体 1 格内。不用 `Math.random`——地图每帧重绘必须确定性。变体 `v` 由 `draw` 内部按 `(px-ox)/tile` 反算，所以必须传「格左上角像素 + 正确的 `frame.ox/oy`」，否则镜头滚动会翻面。
  - **硬约束**：不改 `TRIGGER_DIST`、不改任何触发/拾取/遇敌逻辑、不碰 `localStorage` / `mapState` 写路径、不引二进制素材、不用 `shadowBlur`/`shadowColor`。陈设必须"看着不像能碰"——`trap`/`buried` 那几条注释吵的就是这个：别让一口灶长得像宝箱。
  - **验证**：仓库根跑 `node --test`（基线 **1295 通过 / 2 失败**，那 2 条是预存的 `util.js` 指纹与归档文档断链，不许变成第 3 条）；`tests/props.test.cjs` 已有的 **23 条**不能红（含「原 52 件名单钉死且必须排最前」这条回归护栏）。
  - **顺带三条同源问题**（都在 `gamemap.js`，接线时一并看）：① 草格 emoji（14px / α0.6）会压住新加的植物层，要么植物下移放大、要么让有植物的格子缩 emoji；② 埋物 `buried` 目前主动不给靠近光圈（给了等于把找物答案钉在图上），这是一处有意为之的判断，改之前先确认要不要保持；③ 实体字形在小尺寸下还有两处偏糊——`cache`（两只箱子叠得近，缩小后像"一只箱子斜了"）与 `carve` 默认大树 vs `grove` 只差"藤黄工具痕"和"朱砂果"，小图上痕偏细。字形绘制函数和渲染循环/摆放逻辑是两回事，改字形时别顺手碰触发链。
- **【动物变体接线】`MapMarks` 的姿态变体与幼体档还没用上**（`js/sprites/mapmarks.js` 已建好并自测通过，地图上现在仍全是 `v=0` 那一版脸）。
  - **用途**：`mapdata.js` 有 `gregarious` 群居规则（鼠 兔 羊 猴 鸡五界每片区域 2 群、每群 2~4 只），同一物种会连着出现好几只，现在长得一模一样像复制粘贴。接上变体后同群每只姿态不同（掉头/低头/展翅/缩头/鼓刺…），幼体档更小更淡。
  - **新增 API（纯增量，原函数签名与行为一字未动）**：`MapMarks.speciesSvgAt(key, size, v)` / `MapMarks.drawSpeciesAt(ctx, key, x, y, r, v)`；`v` 取 `0..2` 三档姿态，`MapMarks.JUV`（`= -1`）取幼体；越界或非整数自动回落 `v=0`。
  - **🔴 语义陷阱**：`drawSpeciesAt` 的 **`r` 是半径（盘径 = 2r）**，而现有 `drawSpecies` 的 `size` 是**盘径**——两者单位不同，**别混用**，否则图形会大一倍或小一半。
  - **接线建议**：按**实体 id 哈希取模**取 `v`（确定性，地图每帧重绘不能跳变）；群居物种里挑一只给 `JUV`。`speciesSvg(key,size)` / `drawSpecies(...)` 保持等价 `v=0`，所以不接线也照常工作。
  - **硬约束**：不许改 `COLORS` 九个键名、不许改 `speciesSvg` / `drawSpecies` / `draw` / `seal` / `enabled` / `MARK` 的签名与返回类型；变体颜色字段已用测试钉死（差异只在姿态，不许换色）。
  - **验证**：基线同上 1295 通过 / 2 失败；`tests/fauna.test.cjs` 现有 **27 条**不能红，其中「`v=0` 与 `speciesSvg` 输出逐字符相同」是最重要的回归护栏。
- **【天气/时辰接线】`scenery.drawWeather` 的 8 种天气 + 4 个时辰色罩还没画到地图上**（`js/sprites/scenery.js` 已建好并自测通过，无调用点）。
  - **用途**：给地图加整图一致、持续的天气粒子与时辰色调，纯表现层。8 种天气：`clear` 晴 / `drizzle` 细雨 / `downpour` 大雨 / `snow` 飘雪 / `fog` 浓雾 / `frost` 霜降 / `sand` 风沙 / `petals` 落英；4 个时辰色罩：晨（藤黄 0.12）/ 昼（纸白 0.06）/ 黄昏（朱砂 0.14 + 藤黄 0.07）/ 夜（墨 0.3 + 石青 0.1）。全部细墨线 / 淡白点平涂，无渐变无发光。
  - **新增 API**：`MapScenery.drawWeather(ctx, frame)` / `weatherOf(frame)` / `dayPartOf(frame)` / `WEATHER_*` 常量。`drawAir` / `drawGround` / `drawTile` 签名与返回类型一字未动，`REALM_ART` / `PRESETS` 逐字未动。
  - **接线点**：在 `scenery.drawAir(ctx, sceneryFrame)` **之后**加 `if (sceneryFrame) scenery.drawWeather(ctx, sceneryFrame)`。
  - **🔴 两个必须一起改的坑**：① 天气层只认 `frame.reduceMotion`（缺省 `false`），**刻意不读全局**——所以要在 `sceneryFrame` 里补 `reduceMotion: reduceMotionOn()`，否则全局减动效开着时天气仍会动；② `tests/map-engine.test.cjs:1540` 那个 `MapScenery` 桩只有 4 个 noop，接线时要补 `drawWeather`，否则那几条会挂。
  - **天气由什么决定**：全仓无 `weather`/`hour`/`dayNight` 信号，故由 `frame.zid` 经模块自有 `hash` 推（12 界覆盖全部 8 天气 + 4 时辰），`frame.weather` / `frame.dayPart` 可显式覆盖、非法值回落推导。**无 `Math.random`、不落盘。** 时辰目前按界定死（每界一个），不会随时间流转——要"时辰流动"需改成按 `frame.ts` 循环，待拍板。
  - **配额**：独立 `WEATHER_CAP = { light: 72, rich: 180 }`，`AIR_CAP` 与 `airParticles` 一粒子未动；`frame.airOn === false` / 氛围 off / 整屏迷雾时零绘制。
  - **验证**：基线同上；`tests/weather.test.cjs` 现有 **14 条**不能红。
- **【偶发景象接线】`MapMarks` 的 12 种偶发景象还没画到地图上**（`js/sprites/mapmarks.js` 已建好并自测通过，无调用点）。
  - **用途**：局部、偶发、短时、有生命周期的景象，纯表现层，与上面的持续天气**不重叠**（那个是整图一致的）。12 种：`fireflies` 萤火群 / `meteor` 流星划过 / `petals` 落花旋 / `birds` 飞鸟掠过 / `glint` 灵光乍现 / `mist` 雾涌 / `frost` 霜花绽 / `steam` 水汽升腾 / `leaf` 落叶卷 / `web` 蛛网颤 / `spore` 孢子飘散 / `joss` 纸钱飞。生命周期 1.6–9 秒，周期 17–30 秒。
  - **新增 API**（原 11 个导出键一字未动）：`MapMarks.OMENS` / `OMEN_KINDS` / `OMEN_CAP` / `drawOmen(ctx, frame, kind, px, py, ts)` → boolean / `omensAt(frame, x, y, ts)` → kind 字符串数组。需 `frame.tile > 0`；未排到 / 被配额压掉 / 未知 kind / 停用一律回 `false` 且零绘制。
  - **接线点**：**在实体下层**遍历 `omensAt` → `drawOmen`（景象不得盖住宝箱/敌人/界兽的字形与地形）。`frame` 要传 `tile` / `ox` / `oy` / `x0..y1` / `reduceMotion`。
  - **排期与配额**：每景固定时段 `slot = floor(ts/period)`，只活前 `life` 毫秒；哪一格轮到由 `hash(格, salt+slot*37) < density` 决定。`omenPlan` 按 (视野, ts, cap) 把候选按 hash 名次排队只留前 6（`frame.omenCap` 可覆盖），20×15 视野期望约 3.6 个。
  - **减弱动效**：只认 `frame.reduceMotion`（缺省 `false`），为 true 时生命周期照旧按 `ts` 起落但 `u`/`t` 定格在 0.45、包络恒为 1 → 出现期间逐帧完全相同；**不读** `uiOpts` / `matchMedia` / `classList`（有测试钉住）。
  - **已知取舍**：配额按视野算，走动时若候选 > 6，被压掉的格会随视野进出而显隐（密度已调低，极少触发）。
  - **验证**：基线同上；`tests/omen.test.cjs` 现有 **11 条**不能红。
- 动效还有三项等作者决定：普通挨打是否去掉轻震、王与精英是否加一次性亮、Canvas 光晕是否按稀有度分级。现状与改动范围见 [计划表](../plans/README.md)。
- 道具门禁还有三项：第二把钥匙换桥、横带、五章真机眼验。见 [门禁方案](方案-道具门禁.md)。
- 10 月 18 日后的十一批整改尚未归档：被引用的外交接档案已明确记为「没归档」（[外交接档案 §3.3](../../_archive/TODO-3-4级整改交接-20261126.md)），不再挂待核实；不把过程史搬回活跃文档。

## 待核实

- [眼验清单](todo-眼验.md) 共 119 项，代码与结构已有证据，但都还没经作者亲眼验收。机器全绿不代表观感通过。
- 埋物与寻兽的十条变异红证没有找到逐刀记录；现行测试只证明护栏存在。下次动这条链时，在系统 TEMP 补做正对照与十条 mutant，并按原字节和 mtime 恢复。原件见外交接档案 §3.2。
- 历史浏览器探针有一次「🎲 点击后没有开战」原因未定。现行过所开战接缝已有回归，但不等同于复现过那次点击；没有新症状前不按缺陷改代码。原件见外交接档案 §1.39。

## 已完成

- 产品审计发现的十五项代码问题已修复并做过回归与变异红证。
- 三槽存档的失败反馈、两步切槽保护和重读当前槽已完成。
- 凝神玩法、提示、存档隔离和双击回归已完成。
- 文档已与现行实现对齐，历史过程账移到仓库外，查阅表条目没有删减。
- 妖洞内部子图（C1）已完成：独立 15×11 场景、外层快照恢复、洞内死战与章节账隔离均已贯通。
- 战斗表现候选 4「敌人下一手预告」已随打断读条落地：读条印出下一手招式与触发率／倍率，出手前按当前灵力与冷却重验，玩家说明已同步。
- 战斗表现候选 6「跨卡连段」已落地：同牌型连续累计，第 3 张起报一句，只做表现计数、不改伤害、不进存档。
- 战斗表现候选 7「封牌换力」已落地：主动封牌每张本周目攻击 +1（至多 +10），进存档并按 0~10 夹值。
- 界兽主动按键搭话（E）、玩家跟兽走（G）、跟走掉落碎晶已落地：都只是场上实体与运行态，不进存档。

## 核实入口

- 外交接原件：`../../_archive/TODO-3-4级整改交接-20261126.md`
- 旧待办原文：`../../_archive/todo-原文-20261126.md`
- 产品审计原件：`../../_archive/PRODUCT-AUDIT-2026-11-25.md`
- 全集验证在仓库根运行 `node --test` 和 `node scripts/balance-sim.cjs`；不要用 `node --test tests/` 代替，那个目录参数会给出假失败。
