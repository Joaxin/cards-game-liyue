# 待办

这里只收还没结的事。玩法规则看 [游戏说明](游戏说明.md)，系统结构看 [架构](架构.md)，改代码前读 [维护约定](../AGENTS.md)。

## 未做

- **【场景素材接线·已上线】六层美术已经画到地图上**（纯表现层，零玩法、零数值）。改这一层前先读清楚下面几条，别把已钉住的判据弄坏。
  - **已接的六层**：① `MapProps` 76 件陈设——`gamemap.js` 新增 `propsPlan()` + `cellHash()`，只在 `T.FLOOR` 上按格 hash 摆（约 7%，规则待定可改）、避开实体 1 格内、按图缓存（`PROPS_PLAN_MAP`），画在贴花循环之后、地段角标之前，`frame` 传 `zid/realm/tile/ox/oy/airOn/reduceMotion`；② `MapMarks` 界兽姿态变体——`beastFace()` 走 `MapMarks.drawSpeciesAt(ctx,key,x,y,r,v)`，**`r` 是半径**（老路 `drawSpecies` 的 `size` 是盘径，别混用），姿态号按实体 id 确定性取模（**不用 `M.hashSeed`**，护栏要求每颗选点种子都吃片号）；③ 天气与时辰——`scenery.drawAir(...)` 之后调 `drawWeather`，`sceneryFrame` 已补 `reduceMotion: reduceMotionOn()`（天气只认 `frame.reduceMotion`）；④ 偶发景象——实体循环之前遍历 `omensAt` → `drawOmen`，只画 `S.fov` 内的格子、洞内不画；⑤ 季节轮换——`scenery.drawWeather(...)` 之后、`drawCave(...)` 之前调 `drawSeason`（`gamemap.js` 那一行带 `typeof scenery.drawSeason === "function"` 守卫，所以 `tests/map-engine.test.cjs:1540` 那个 `MapScenery` 桩里没有 `drawSeason` 也不报错——去掉守卫就得同步补桩）；⑥ 深渊——`drawTile` 的 `T.WATER` 分支按 `frame.depth` 压 `paintAbyssTile` / `paintAbyssRim`。
  - **页面接线顺序（别挪）**：`index.html` 里 `scenery.js` → `props.js` → … → `mapdata.js` → `gamemap.js`，`tests/scenery.test.cjs` 与 `tests/props.test.cjs` 都钉了这段顺序与 `?v=` 指纹。`tests/map-engine.test.cjs` 里那个 `MapScenery` 桩原本只有 4 个 noop，接线时已补 `drawWeather: noop`——**再往 `MapScenery` 加导出就得同步补桩**。
  - **API 契约（照此调用，不要绕到底层）**：
    - `MapProps.draw(ctx, frame, kind, px, py, ts)`——`(px,py)` 传**该格左上角**像素坐标（同 gamemap 的 `x*TILE+ox`），尺寸读 `frame.tile`；变体 `v` 由 `draw` 内部按 `(px-ox)/tile` 反算，所以 `frame.ox/oy` 必须给对，否则镜头滚动会翻面。`MapProps.kindsOf(frame)` 按 `frame.zid || frame.realm` 返回该界可用陈设名数组（副本，未知界 `[]`）；`MapProps.enabled(frame)` 在 `uiOpts.scenery === "off"` 或 `frame.airOn === false` 时为 `false`。三者任一真源缺失（`GameMapData.sceneryStyleOf` / `MapScenery.presetOf` / `MapMarks.COLORS`）时 `draw` 安静返回 `false`，不抛异常。**别直接调 `KINDS[name]`。**
    - `MapMarks.speciesSvgAt(key, size, v)` / `drawSpeciesAt(ctx, key, x, y, r, v)`：`v` 取 `0..2` 三档姿态，`MapMarks.JUV`（`= -1`）取幼体，越界或非整数自动回落 `v=0`；`speciesSvg(key,size)` / `drawSpecies(...)` 保持等价 `v=0`。**不许改 `COLORS` 九个键名，不许改 `speciesSvg` / `drawSpecies` / `draw` / `seal` / `enabled` / `MARK` 的签名与返回类型**；变体颜色字段已用测试钉死（差异只在姿态，不许换色）。
    - `MapScenery.drawWeather(ctx, frame)` / `weatherOf(frame)` / `dayPartOf(frame)` / `WEATHER_*`：8 种天气（`clear` `drizzle` `downpour` `snow` `fog` `frost` `sand` `petals`）+ 4 个时辰色罩（晨 藤黄 0.12 / 昼 纸白 0.06 / 黄昏 朱砂 0.14 + 藤黄 0.07 / 夜 墨 0.3 + 石青 0.1），全由 `frame.zid` 经模块自有 hash 推，`frame.weather` / `frame.dayPart` 可显式覆盖、非法值回落推导；独立 `WEATHER_CAP = { light: 72, rich: 180 }`，`AIR_CAP` 与 `airParticles` 一粒子未动。**时辰目前按界定死（每界一个），不随时间流转**——要「时辰流动」得改成按 `frame.ts` 循环，待拍板。
    - `MapScenery.drawSeason(ctx, frame)` / `seasonOf(frame)` / `seasonIndexOf(frame)` / `seasonTurn(frame)` / `prevSeasonOf(frame)` / `SEASONS` / `SEASON_*`：四季 `spring` `summer` `autumn` `winter`，**一季 90 秒（`SEASON_SPAN = 90000`）、四季一轮 6 分钟、每季开头 6 秒（`SEASON_TURN = 6000`）是换季**。轮换只读 `frame.ts`；各界起跑相位按界名 hash 错开（同一时刻十二界不必同季）。`frame.season` 显式覆盖（非法值回落推导），没传 `frame.ts` 就落回「按界定死」的静态季；显式指定季节时**不换季**（`seasonTurn` 回 `-1`）。独立 `SEASON_CAP = { light: 48, rich: 120 }`，`AIR_CAP` / `WEATHER_CAP` 一粒子未动；`stats().seasonParticles` 单列。换季那 6 秒：色罩在新旧两季之间交叉淡入淡出（仍是平涂，只有 alpha 在动），粒子换成 `SEASON_TURN_PAINTERS` 的换季阵雨（春花雨 / 夏热浪 / 秋叶潮 / 冬初雪，同一张配额）。**季节是状态不是动效**：减动效（`frame.reduceMotion`）下定格粒子但仍照常换季——要不要连换季一起停，待拍板。季节目前**纯表现、不进存档、不影响任何数值**，玩法侧见下面「季节·玩法待定」一条。
    - `MapMarks.OMENS` / `OMEN_KINDS` / `OMEN_CAP` / `drawOmen(ctx, frame, kind, px, py, ts)` → boolean / `omensAt(frame, x, y, ts)` → kind 字符串数组（12 种：`fireflies` `meteor` `petals` `birds` `glint` `mist` `frost` `steam` `leaf` `web` `spore` `joss`）。每景固定时段 `slot = floor(ts/period)`、只活前 `life` 毫秒（生命周期 1.6–9 秒，周期 17–30 秒），哪一格轮到由 `hash(格, salt+slot*37) < density` 决定；`omenPlan` 按（视野, ts, cap）排队只留前 6（`frame.omenCap` 可覆盖），20×15 视野期望约 3.6 个。需 `frame.tile > 0`；未排到 / 被配额压掉 / 未知 kind / 停用一律回 `false` 且零绘制。**已知取舍**：配额按视野算，走动时若候选 > 6，被压掉的格会随视野进出而显隐（密度已调低，极少触发）。
  - **水**：`scenery.paintWaterTile`（`drawTile` 的 `T.WATER` 分支）——多级深浅（2/3/4 级三档石青）、岸影 + 随钟涨落的浅滩 + 两段横移明灭的泡沫线、墨线与淡白两族反向波纹、随钟明灭的反光点；`sceneryFrame` 补了 `depth`（水深表由调用方递进来，表现层不自己另算）。**水深读数已修**：`paintWaterTile` 原先写 `Array.isArray(frame.depth)`，而 `depthPass` 给的是 `Uint8Array`，所以深水那三档石青一直没生效；现在统一走 `depthAt(frame, x, y)`（普通数组与类型化数组都认）。**深渊三层**（门槛 `ABYSS_DEPTH = 4`，与 `gamemap.js` 的 `DEEP_SHADE` / `DIG_DEEP` 同一条尺）：① 深渊体 `paintAbyssTile`——水深 ≥4 的每格一块墨色深核 + 三圈向心收的墨环 + 两点上浮冷光 + 季节点缀；② 深渊缘 `paintAbyssRim`——水深 <4 但四邻有 ≥4 的浅水格，朝深水那条边压一道墨带 + 一道淡白水线（成片深水靠它读出「从这里开始往下陷」）；③ 深渊核——水深 ≥6 且八邻里没有更深的水，核压得更浓更大并加一道往里卷的涡线（平顶浅坑不算核，免得整片都卷涡）。深渊与季节点缀同样只用 `MapMarks.COLORS` 九色、笔触不出本格、不用随机数。

  - **妖洞内窟**：`scenery.drawCaveInterior`（`gamemap.js` 在 `inCave()` 时调用）——岩壁层理、矿光、顶沿钟乳石；地面贴墙暗带、碎石、裂缝、墙脚石笋、积水（一小汪 + 滴水下落 + 双圈涟漪）；洞内水域格走 `paintCaveWater`（暗水 + 收边 + 两道慢波纹）。**洞口与洞内都接了四季**（`seasonOf(frame)`，洞内帧已补 `zid: S.zid`）：洞口春藤叶 / 夏萤火 / 秋落叶 / 冬拱顶积雪，外接框与原来一致（±22 / -24..20），**一笔 `save` 都不加**（`tests/scenery-cave.test.cjs` 钉着「四扇门＝四次 save」）；洞内墙格冬挂冰凌、春长苔点、夏有萤光、秋落枯叶，地格同式压一道贴地霜线。**积水刻意只画一小汪、不铺满格**：洞里眼下没有水域格，铺满等于骗玩家「这格走不过去」。
  - **陈设落地影**：`props.js` 的 `draw` 新增一枚平涂墨椭圆。**起笔必须是路径**：完好态第一笔是 `beginPath`、破败态第一笔是 `globalAlpha < 1`（`tests/props.test.cjs` 的 `isWorn` 就看这个），所以破败时把影子的淡度提到最前面当第一笔；影子画在倾倒/旋转之前（东西歪了影子还在原地），几何留在格内（`BOX=32`，原点格心）。
  - **硬约束**：表现层不用 `Math.random`（一律格坐标确定性 hash，注释里也不许出现这个字面量）、不用 `shadowBlur`/`shadowColor`、不引二进制素材、不写 `localStorage`/`mapState`/`runSalt`、不碰 `checkContacts(`、不改 `TRIGGER_DIST =`；`gamemap.js` 里每一颗 `M.hashSeed(...)` 必须以 `+ "#" + map.variant))` 结尾（吃片号的选点种子）。`tests/interact.test.cjs` 钉死了「交互字形与靠近/悬停反馈 → 地图迷雾：视野内点亮」这段切片的上述禁令，并要求其中含 `root.MapMarks` 与 `MM.COLORS`。
  - **导出形状护栏**：`MapProps` 只能有 `KINDS / draw / kindsOf / enabled` 四个键（`tests/props.test.cjs` 钉死）；`MapScenery` 没有形状护栏（已安全新增 `drawCaveInterior`）。
  - **验证**：`node --test` 基线 **1317 通过 / 2 失败**（总 1319 条；那 2 条是预存的：`docs/todo.md` 的归档断链、`styles.css?v=20261212f` 指纹，不许变成第 3 条）；`tests/props.test.cjs` 23 条、`tests/scenery.test.cjs`、`tests/weather.test.cjs` 14 条、`tests/omen.test.cjs` 11 条、`tests/fauna.test.cjs` 27 条、`tests/season.test.cjs` 18 条都不能红。**改了源码记得 bump `index.html` 里对应的 `?v=` 指纹**（`tests/rules.test.cjs` 要求源码 mtime 日期 ≤ 指纹日期）。
- **顺带三条同源问题**（都在 `gamemap.js`，与美术接线同源，仍未结）：① 草格 emoji（14px / α0.6）会压住新加的植物层，要么植物下移放大、要么让有植物的格子缩 emoji；② 埋物 `buried` 目前主动不给靠近光圈（给了等于把找物答案钉在图上），这是一处有意为之的判断，改之前先确认要不要保持；③ 实体字形在小尺寸下还有两处偏糊——`cache`（两只箱子叠得近，缩小后像"一只箱子斜了"）与 `carve` 默认大树 vs `grove` 只差"藤黄工具痕"和"朱砂果"，小图上痕偏细。字形绘制函数和渲染循环/摆放逻辑是两回事，改字形时别顺手碰触发链。
- **【互动玩法·逻辑待实现】让 76 件陈设「能碰」**（美术已上线：图上已经摆着这些陈设、带落地影与完好/破败两态；下面全是**玩法逻辑**，交给实现方写，表现层一行都不用改）。
  - **现状**：`propsPlan()` 摆下来的陈设是纯表现——不拦路、不给数值、不进存档，`MapProps.draw` 只管画。要让它可交互，得在 `gamemap.js` 的靠近/悬停反馈链上加一类新目标。
  - **触发**：玩家站在陈设格的四邻（切比雪夫距离 ≤ 1）时按 E（与界兽搭话同一条按键链），或直接点它。**不改 `TRIGGER_DIST` 的值**，只新增一类可交互目标；陈设不拦路、不进 `WALKABLE`。
  - **一次性**：交互键 `(x, y, kind)`，每局每格只结算一次，记在运行态 `Set`（与「界兽搭话 / 跟走」同类，**不进存档**）；重复碰只出一句「已经翻过了」。重进本章不恢复收益。
  - **破败态降级**：破败与否必须与表现层同一套判据——`hash(cx,cy,911) < WORN_RATIO(0.4)`（`props.js` 内部按 `(px-ox)/tile` 反算格坐标）。**实现时由 `props.js` 导出一个 `isWorn(px, py, frame)` 给逻辑层复用**，别在 `gamemap.js` 里另写一份 hash（两套账迟早分叉）。破败态下：补给类只出文案不给东西、磨砺类无效、线索类只给半句、机关类照样触发（破笼子照样跑东西）。
  - **六类收益口径**（全部走既有账，不新增数值上限；具体数值写进 `mapdata.js` 的常量表，UI 与逻辑同读一张表，不许另抄）：

    | 类 | 件数 | 陈设 | 结算 |
    | --- | --- | --- | --- |
    | A 补给 | 19 | `ratCocoBowl` `ratGranary` `ratOilJar` `oxGrainBasket` `rabbitBasket` `rabbitWineJar` `snakeMossWell` `horseTrough` `horseHaystack` `sheepMilkPail` `monkeyWineJar` `monkeyVineBasket` `chickenEggBasket` `chickenGranary` `dogFoodBowl` `dogBone` `pigSlopBucket` `pigSlopVat` `pigMushroomRack` | 往行囊里放一件补给道具（见下一条），行囊满了就走 `overflowHeal()` 那条既有兜底 |
    | B 照明 | 3 | `ratOilLamp` `snakeStoneLamp` `dragonCrystal` | 本界临时 +1 视野半径（读 `LAMP_RADIUS` 的加成口径，**不改 `st.inv.lamp` 盏数**），用掉即止 |
    | C 磨砺 | 15 | `oxWaterwheel` `oxPlow` `oxSharePile` `rabbitMortar` `rabbitPestle` `snakeHerbMortar` `horseWindmill` `horseSieve` `horseSaddleRack` `sheepShears` `monkeyTrellis` `chickenDuster` `tigerScratchLog` `tigerPeltStone` `dragonCenser` | 下一场战斗的首张攻击牌 +1 伤害（一次性、运行态、不进存档，与「封牌换力」的夹值口径一致） |
    | D 线索 | 9 | `sheepStele` `dogMarker` `monkeyChessboard` `monkeyBranch` `snakeShed` `tigerFangString` `tigerClawRock` `dragonScale` `dragonCloudDrum` | 点亮本片 2~3 格迷雾（走既有的 visionMask，别另写圆盘算法），或给一句埋物/界兽方位提示 |
    | E 机关 | 12 | `ratBambooCage` `oxBellRack` `snakeEggStone` `horseHitchPost` `sheepBell` `monkeyPits` `chickenCoop` `chickenBroodNest` `dogKennel` `dogWhistle` `pigMudPit` `pigScarecrow` | 放出一只本界低阶敌人（走既有遇敌结算，不改 `BUDGETS`），或掉一把碎晶（走 `dropReward`） |
    | F 摆设 | 18 | `ratHearth` `ratFirewood` `oxRidgeStone` `rabbitOsmanthus` `rabbitMoonGate` `snakeCrevice` `horseShoePile` `sheepFold` `sheepVine` `monkeyStoneStool` `chickenTray` `dogDoorStone` `pigSlopLadle` `tigerDeadwood` `tigerFrostStone` `dragonPillar` `dragonGate` `dragonCoilBase` | 只出一句环境文案（`GameLog.push`），不结算任何东西 |

  - **动效件优先**：会动的六件（`ratHearth` `oxWaterwheel` `horseWindmill` `dragonCrystal` `snakeMossWell` `chickenTray`）玩家的直觉就是「会动＝有东西可碰」，实现时先接这六件。
  - **观感红线**：陈设必须继续「看着不像能碰的宝箱」——`trap`/`buried` 那几条注释吵的就是这个。互动提示要轻（靠近时给一圈与界兽同款的淡圈），不要给陈设加宝箱脸。
  - **验证**：`node --test` 基线不变；新增交互要在 `tests/interact.test.cjs` 那段护栏之外补测试（**不许**把新逻辑塞进被切片钉死的那一段）；`tests/props.test.cjs` 23 条不能红。
- **【背包道具·逻辑待实现】行囊里再添几件能用的东西**（同样是纯逻辑；美术侧不需改动）。现行账：`GAME.bag = { snack, letter }` 是**跨章**行囊（`js/core/state.js`），`st.inv = { lamp, key, ferry, chisel, saw }` 是**本章**账，`bagView()` 负责把两者摆到 UI 上（每项 `scope / key / emoji / name / count / cap / hint`）。新道具一律挂在这两本账上，别开第三本。
  - **六件候选**（数值与文案都写进 `mapdata.js` 的常量表，形状照 `SNACK` / `LETTER` 那一套：`emoji / name / hint / carry / full / use / empty`）：

    | 道具 | 账 | 上限 | 用在哪 | 结算 |
    | --- | --- | --- | --- | --- |
    | 🩹 金创药 | 跨章 `GAME.bag` | 2 | 地图上点行囊 | 回气血（夹到 `hpMax`），不进战斗 |
    | 🧱 垫脚石 | 跨章 `GAME.bag` | 2 | 站在水格四邻时点行囊 | 把相邻那一格水变成可走（见「洞内水域格」一条的运行态口径） |
    | 🕯️ 引路灯芯 | 本章 `st.inv` | 1 | 地图上点行囊 | 本界临时 +1 视野半径，不改灯盏数 |
    | 🦴 兽骨哨 | 本章 `st.inv` | 1 | 地图上点行囊 | 本界最近的界兽朝玩家走 3 格（复用「跟兽走」那条链） |
    | 🧿 镇妖符 | 跨章 `GAME.bag` | 1 | 开战前点行囊 | 下一场战斗首回合敌人的蓄力延后一回合（表现层已有「敌人下一手预告」，逻辑只需延后） |
    | 🍵 醒神茶 | 跨章 `GAME.bag` | 2 | 地图上点行囊 | 回灵力（夹到 `mpMax`），与干粮回气力对称 |

  - **拾取与溢出**：与 🍘 / 📨 同一套口径——行囊还有一格就收（不问用不用得上）；塞满就地化作暖意（`overflowHeal()`）；满包又满状态才落兜底那句。**不许**因为「现在用不上」而拒收。
  - **存档归一**：读档时 `Math.min(cap, nonNeg(v))`，脏值归 0；跨章的跟 `GAME.bag` 走、本章的跟 `st.inv` 走，出界即灭（与照妖灯、跑鞋同口径）。
  - **UI**：`bagView()` 的 `items` 数组里加行即可（`scope` 标 `run` / `chapter`），点击使用走 HUD 那颗 🎒 的同一入口；别在别处另画一套背包。
  - **与陈设的接线**：上一条里 A 类（补给）陈设互动时掉的就是这里的道具——**互动负责给、背包负责用**，别让互动直接回血（那样背包永远是空的）。
  - **验证**：`node --test` 基线不变；`tests/map-save.test.cjs` 与 `tests/core.test.cjs` 要补旧档兼容（新字段缺省为 0）；`tests/mobile.test.cjs` 若钉了背包行数，一并更新。
- **【洞内水域格·玩法待实现】妖洞里放几格真水**（水美术已就位，缺的是地图数据）。
  - **现状**：`generateCave`（`mapdata.js:3092`）只映射 `T.WALL` / `T.PATH`，`CAVE_LAYOUT` 里一格水都没有；`CAVE_THEME` 的 `water/decor/tree/rock` 四个字段原本没有消费点，`water` 现在只用来画地面积水。`tests/map.test.cjs:350` 钉死了「洞内布局不随章节改变」。
  - **美术侧已就位**：`drawCaveInterior` 见到 `T.WATER` 会调 `paintCaveWater`（整格暗水 + 收边墨线 + 两道慢波纹），洞内水格与洞外水格是两套笔法——洞里的水更暗、更慢。
  - **要做的**：① 在 `CAVE_LAYOUT` 里放 1~2 格水，先跑连通验证（洞内只有 15×11，镇洞妖、洞内死战与出口必须仍然连通）；② `generateCave` 映射 `T.WATER`；③ 水格默认不可走（`WALKABLE` 不含 `WATER`）；若要做成「涉水可过但拖慢/掉气」，那要同时改 `canWalk` 与气力账，**单独立项**；④ 洞内实体（宝箱、敌人、镇洞妖）不得摆在水格上；⑤ 洞内是独立子图，闭合态照旧，不必为水格另开存档字段（若接「垫脚石」，照闸口那套：地图本体存闭合态、运行时按运行态补通路）。
  - **验证**：`tests/map.test.cjs` 那条「不随章节改变」要么保留（改 `CAVE_LAYOUT` 就同步改期望值），要么改成「水域格位置固定」；`tests/cavedata.test.cjs` 不能红。
- **【界兽成群与幼体档·前提未成立】** 旧待办里「接上幼体档」这条的前提不成立，实现前先补数据。
  - **现状**：`mapdata.js:957 beastOf(zid)` 每界每物种只放一只，`CHAPTER_BEASTS` 没有重复键；旧条目引用的 `gregarious` 其实是 `PACK_TIER`（生肖敌人扎堆守箱笼，走 `ENT_SHAPES` / `bossart`，**不经 `SPECIES` 脸**）。`SPECIES` 每物种固定 3 档 `variants` + 1 档 `juvenile`（`mapmarks.js:821`）。
  - **已接线部分**：`beastFace()` 已按实体 id 确定性取模取姿态（`drawSpeciesAt(ctx,key,x,y,r,v)`，`r` 是半径），所以只要同物种出现第二只，姿态就不同——**这部分不用再改**。
  - **要做的**：① 让 `beastOf` 每界每物种能放 2~3 只（改 `BEAST_QUOTA` / `CHAPTER_BEASTS` 的数量口径），保证每只 id 唯一、id 哈希取模不撞姿态；② 幼体档 `MapMarks.JUV` 只给「同群第二只」，且幼体**不参与引路、不掉碎晶、不是可交互目标**（它只是更小更淡）；③ 群居与 `PACK_TIER` 是两套账，别混。
  - **验证**：`node --test` 基线不变；`tests/fauna.test.cjs` 27 条不能红（尤其「`v=0` 与 `speciesSvg` 输出逐字符相同」那条回归护栏）。
- 动效还有三项等作者决定：普通挨打是否去掉轻震、王与精英是否加一次性亮、Canvas 光晕是否按稀有度分级。现状与改动范围见 [计划表](../plans/README.md)。
- 道具门禁还有三项：第二把钥匙换桥、横带、五章真机眼验。见 [门禁方案](方案-道具门禁.md)。
- 10 月 18 日后的十一批整改尚未归档：被引用的外交接档案已明确记为「没归档」（[外交接档案 §3.3](../../_archive/TODO-3-4级整改交接-20261126.md)），不再挂待核实；不把过程史搬回活跃文档。

- **【季节·玩法待定】季节要不要进玩法**（美术已上线：季节轮换是纯表现，零数值、零存档）。要进就得由实现方拍：
  - **口径先定三件事**：① 一季多长（表现层现在是 90 秒一季、6 分钟一轮，`SEASON_SPAN` 一个常量说得住）；② 十二界同季还是各季（现在是按界错相位的独立轮换）；③ 换季时刻要不要对齐「界内一钟」那本账（见 [架构](架构.md)），还是自成一钟。**没拍之前别去改 `scenery.js` 里的 `SEASON_SPAN`**——表现层那张配额与阵雨窗口都是按它调的。
  - **候选影响面**（全部只提口径，数值写进 `mapdata.js` 常量表，UI 与逻辑同读一张表）：春→植物出草率与采集量、夏→行军气力消耗与水源、秋→补给掉落、冬→水面结冰与视野。**结冰这条最重**：它要改 `WALKABLE` 与 `canWalk`，属地形闭合态那一族，照闸口那条的口径走（地图本体存态、运行时补通路），**单独立项**，不要顺手接。
  - **本轮美术侧已经画了哪几笔、还差哪几笔**（现状核对，2026-12-15）：
    - **冬季封渡：表现已上线，判定未接**。`gamemap.js` 的 `drawFerryWinter`（渲染循环里压在脸上那一趟）在季节推到「冬」时给**渡口栈桥**压一道积雪 + 两根桩的雪帽 + 一条朱砂封条，**造筏的湿柴**与**渡具**同式；已架开的渡口（`e.open`）刻意不画——桥面都通了还贴封条是骗人。但**判定侧此刻没有「冬季停渡」这回事**：`st.inv.ferry`、`st.gateOpen`、架渡口把水格改写成 `PATH` 那一族一个季节都不读，冬天照样能捡船、架渡口、过浅滩。**这张脸在停渡判定接上之前是会说谎的**——要么把判定接了再放行，要么先撤下，别就这么验收。
    - **水面结冰：没画，也不该先画**。现有冬季的「冰」只有洞穴那一族：洞内墙格挂的冰凌、洞口拱顶的积雪、深渊冬季那一圈淡白环——都不是水面封冻。结冰一画就等于宣称「这格能踩」，而 `WALKABLE`／`canWalk` 没动，与妖洞积水「刻意只画一小汪、不铺满格」是同一条口径。**先定玩法再补画**。
    - **两者方向相反，只能挑一条讲**：停渡是「冬天不许过水」，结冰是「冬天的水能走」。若两条都上，图上要同时表达「渡口封了」与「冰面可踩」，那是两套互斥的暗示——拍板时一起拍，别分头接。
  - **接线要点**：逻辑侧若要知道当前季节，读 `MapScenery.seasonOf(frame)` 的同一只钟（`frame.ts`），**不许另起 `Date.now()` 或另接 `runSalt`**——另起一只钟就会出现「画的是秋、算的是春」。表现层已保证同帧两次一致、减动效下粒子定格。
  - **验证**：`node --test` 基线不变；季节层**已有独立护栏** `tests/season.test.cjs`（18 条）：`SEASONS` 四键与 `SEASON_CAP` 两档、`seasonOf` 三种回落（非法值／缺 `ts` 落静态季／不改帧数据）、轮换（一轮走满四季且顺序成环、满一轮回原季）、十二界相位、`seasonTurn` 窗口、`prevSeasonOf`、四季各画一张且两两不同、氛围关闭／`airOn:false`／缺帧／缺 `MapMarks`／视口非有限数时零绘制、迷雾全暗零绘制、独立配额（不动 `airParticles`／`weatherParticles`）、逐格落点 ≤16、只用九色、换季交叉淡入淡出与阵雨差异、确定性与减动效定格、不烤精灵与签名不变、接线顺序与洞内帧 `zid`、季节切片的源码禁令。**两点留意**：① 禁令那条刻意只查「`const SEASONS = [` → `root.MapScenery = {`」这一段，整文件级会误红（树格缓存本来就 `createElement` + `getContext` + `drawImage`）；② `tests/map-engine.test.cjs` 里的 `MapScenery` 桩**没有** `drawSeason`，靠 `gamemap.js` 那行的 `typeof === "function"` 守卫放行——要拿掉守卫必须先补桩。
- **【深渊·玩法待定】深渊要不要成为可去的地方**（美术已上线：深水那一片已经读得出「往下陷」）。现状与缺口：
  - **深渊就是深水**：表现层门槛是水深 ≥4，与 `gamemap.js` 的 `DIG_DEEP` / `DEEP_SHADE` 与 `abyss` 草族（见 [架构](架构.md) 的 `DIG_FAMS`）同一条尺；眼下「深渊」没有独立地形、没有独立场景，只有 `story.js` 里亥猪宫那句「混沌深渊」。
  - **实测深渊格极少**（`M.generate` 十二界 × 四片号，跑 `depthPass` 数出来的）：猪界约 20 格/图（最深 9）、虎界 1.5、羊／猴／鸡／龙 0.3–0.5、鼠／牛／兔／蛇／马／狗 **0**。所以这套美术目前基本只在猪界成片可见。**要让别的界也有深渊，得改建图**（下面「三张别的图」有逐图数字），属玩法侧。
  - **先更正一条旧口径**：「猪界约 20 格/图」是四片号 **14 / 52 / 14 / 0** 摊出来的平均——**猪界自己也有一片号整张没深渊**（`pig#3` 水深只到 3）。别拿「进猪界就有深渊」写文案或做验收。
  - **那条尺的真实形状**（本轮补测，别按「水多＝深渊」推断）：`depthPass` 是从「**人站得住的岸**」多源 BFS 数过来的，而 `WALKABLE` 只放开 `FLOOR`／`PLANT`／`PATH`——**`WALL`／`ROCK`／`TREE` 都不算岸**。所以水深跟水的**面积**没关系，只跟「离可走岸几步」有关系：一条被岩壁夹住的一格宽水渠能数到 8，一片 700 格的河网却只到 4。
  - **三张别的图**（逐图实测，2026-12-15，`M.generate(zid, v)` → 现算 `depthPass`，格式「水格／最深／水深 ≥4 的格数／≥6 的格数」）：
    - **龙界 `dragon#1`**：**705／4／1／0**（90×57 的大图）。水最多的一界反而最没有深渊——705 格里 **697 格水深只到 1**，因为龙界的水是 1 格宽的河道缠成的网，处处贴岸。
    - **牛界 `ox#0`**：**320／3／0／0**。已经是成片浅塘，可四片号**一个深渊格都没有**，塘心最厚只到水深 3，**差一档**。
    - **虎界 `tiger#0`**：**15／8／5／3**。深渊**已经有了**，但画出来是**一条竖着的一格宽水渠**（两岸是 `WALL`，水深 1→8 排成一列），不成片，一眼看不出「往下陷的一方潭」。要成片得把渠侧摊成塘。
  - **要让别的图有深渊，两条路都量过了**（都是建图侧，表现层一行都不用改）：
    - **摊水**：把「挨到 ≥2 格水的可走格」当场转成水。产出（深渊格 / 可走格总数）——`dragon#1` 1→**326**（可走 3124→2590）、`ox#0` 0→**100**（1239→1096）、`pig#3` 0→**94**（1183→1017）、`pig#1` 52→**143**。**代价**：直接吞通行面积（龙界那张要吞 534 格），还会挪 `deepestCells` 的鱼位与 `DIG` 草族的落点。
    - **换岩岸**：把「挨到 ≥2 格水的可走岸」改成 `ROCK`。产出 `dragon#1` 1→**304**、`ox#0` 0→**82**、`pig#3` 0→**79**、`pig#1` 52→**145**，吞掉的可走格与摊水同量。**两个坑**：① 门槛取 1（凡挨水就换岩）会把整片水的岸全封死，于是**一个 rim 种子都没有 → `depthPass` 全表 0 → 深渊美术反而一笔不画**、`deepestCells` 一起退化，这条尺必须留口子；② `tiger#0`／`chicken#1` 这类「细河」形状摊圈与换岸**都不动**（虎界恒 5 格、鸡界恒 1 格），它们的缺口在拓扑不在厚度。
  - **顺带一条会咬玩法的数学后果**：按定义，**水深 ≥2 的水格永远不挨着可走格**（一挨可走就是 1 档）。所以 ① 深渊那圈墨环落在**水深 3 的那一圈**，玩家站不进去，只能远看；② `gamemap.js` 里 `abyss` 草族那条 `digCandidates` 分支（要求可走格的 4 邻是 `WATER` 且 `dep >= DIG_DEEP`，即 4）**十二界 × 四片号实测恒不成立**（48 张图里「挨着深渊的可走格」都是 **0**）——**深渊垂钓／深渊采集若照这条接，一次都不会触发**。要么把判据改成「离深渊 ≤N 步的可走岸」，要么让 `depthPass` 认「渡口／桥」这类后加的可走格为岸，两种都属玩法侧，交给实现方拍。
  - **候选玩法**（只提口径）：① 深渊垂钓（鱼位已按 `deepestCells` 取最深那几格，接得上）；② 深渊采集（`abyss` 草族想挨的正是 `depthPass ≥ 4` 那片深水，但**这条判据现在恒不成立**，见上一条——采集接法得先把「站得住的深渊边」造出来）；③ 深渊作为通往某处的通路——这条要新地形与新场景，**单独立项**，别和①②混。
  - **观感红线**：水深 ≥4 **既不表示不可走也不表示有特殊物**，玩家看不出区别是刻意的。真要在图上「报」深渊，只能走地段角标那一趟的规矩（画在迷雾之前、未探开的格子连牌一起遮住），**不要**给深水格另加会动的提示。
  - **验证**：`node --test` 基线不变；`tests/terrain.test.cjs` 与 `tests/map-engine.test.cjs` 里凡是数水格／数 `abyss` 草族的断言都要跟着建图改动走。**复现上面这些数字的口径**：`M.generate(zid, v)` 之后**现读** `M.MAP_W`／`M.MAP_H`（两个 getter，`generate` 会按章改尺寸；模块加载时快照一份旧宽度就会把索引算歪、水深全错，见 `js/map/mapdata.js` 头上那条警告）再跑 `depthPass`，数「`≥4` 的水格」「`≥6` 的深渊核」「挨着 `≥4` 水的可走格」三项。至于深渊那三层美术（核／体／缘）：**仓库里一条断言都没有**（`grep -rn "abyss\|ABYSS\|depthAt" tests/` 全空），本轮只用仓库外的临时脚本量过落点不出格、只取九色、确定性与减动效定格——照 `tests/season.test.cjs` 的路子补一份 `tests/abyss.test.cjs`（钉 `ABYSS_DEPTH = 4`、`depth ≥ 4` 才压 `paintAbyssTile`、只有贴着 `≥4` 的浅水才压缘、核要 `≥ 6` 且八邻不更深）属表现层，随时可做，不必等建图。
- **【美术待定项·村民与剪影】三件已经量出来、等作者拍板**（都不动玩法）：
  - 其余十一枚生肖剪影在**敌人底板**（`svg-templates.js` 的 `buildSvg`，不带变换）上仍戳出宣纸盘：牛 47.2 / 虎 49.2 / 马 51.4 / 羊 45.3 / 猴 46.0 / 鸡 50.6 / 狗 52.8 / 猪 45.7，盘半径 46、色环内沿 44.8（印章走 `seal` 的变换，最大 37.7，没问题）。兔已重画收进盘内（44.0 / 章内 31.9）。要不要把其余十一枚也收进盘里，等定夺。
  - 虎／马／狗／牛四枚用的是同一种「三叉冠」写法，缩小后读不出耳朵，重画与上一条是同一件事。
  - 搭话弹层的头像仍走 `npcEmoji`（emoji），与地图上已重做的十二生肖村民形象不是一套；要不要换成 `MapMarks.MARK.npc` 的同一套脸，等定夺。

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
- 六层美术已接线上线（陈设 76 件 + 落地影、界兽姿态变体、天气与时辰、偶发景象、季节轮换、深渊），水格与妖洞内窟的表现层也已补齐（含洞口与洞内的四季点缀）；十二生肖村民形象与兔剪影已重做，大格陈设另起一套 `js/sprites/props-big.js`（15 件）；接线点、硬约束与 API 契约见「未做」第一条。玩法侧（陈设互动、背包新道具、洞内水域格、界兽成群与幼体档）只写了规格，未实现。

## 核实入口

- 外交接原件：`../../_archive/TODO-3-4级整改交接-20261126.md`
- 旧待办原文：`../../_archive/todo-原文-20261126.md`
- 产品审计原件：`../../_archive/PRODUCT-AUDIT-2026-11-25.md`
- 全集验证在仓库根运行 `node --test` 和 `node scripts/balance-sim.cjs`；不要用 `node --test tests/` 代替，那个目录参数会给出假失败。
