/* =========================================================
 * terrain.js — 地形效果层（纯数据 + 纯函数，无 DOM 依赖）
 *
 * 一句话：把「这一章长什么样」变成「踩上去会怎样」。
 * 栖息地差异早就画在图上了（mapdata 的 HABITATS），但草/树/水一直是纯装饰，
 * 于是换一章只等于换一层皮。这一层给可走的草丛加上语义，不再动碰撞与路径。
 *
 * 五条硬规矩（改这里之前先读完）：
 *  1) 效果只落在 T.PLANT 格，且草格一律可走——所以地段只收费、不封路。
 *     保护集分两级（见 mapdata 的 spreadTerrain）：硬障碍永远绕开「出生点→王座」那条脊线，
 *     路绝不会堵死；草丛在 plantOnSpine 的章（巳蛇／寅虎）可以铺上脊线，只有出生点与王座
 *     那一圈十字连草都不许铺。旧规矩「脊线永远干净、地形只能逼人绕路」已于 2026-09 拆除：
 *     它让毒沼永远在旁边，威胁落不到必经之路上。
 *     全项目唯一一道真封路的是 mapdata 的**障带族**（`CHAPTER_BARRIERS` + `layBarrier`；
 *     眼下开张的是五章三档材质：水带丑牛／酉鸡／亥猪，岩带未羊，林带申猴）：
 *     它由地貌层直接凿在脊线上，不走地段这一层，所以它既不给数值也不落在草格上——
 *     两族各管各的账（带管「过不去」，地段管「走过去什么价」），绝不叠在同一格上互相顶账。
 *     障带的闸口、缺口与四格引道一并进了 shield：那几格永远长不出草，也就永远带不上地段。
 *  2) 选格只用种子，烧过/采过的事后过滤。若把玩家进度混进选择过程，
 *     烧掉一格会让后面所有格的随机结果整体平移，重进图时剩下的毒草会整片换位置。
 *  3) 地段按「片」给，不按格掷骰：一片草地要么整片干净、要么整片成毒，只有最后补齐差额时才截一段
 *     还连着的短片。散成一格一格时 🔥（半径 2 的方框）平均只烧掉两三格、🧤 几十秒撑不过一个点，
 *     道具就没有出场的理由。总量照旧＝share ×（可行走草格 − 药草格），改的是分布不是总账。
 *     同一枚硬币的另一面：毒少的章（未羊全章才 21 格毒）拿满三把火能把整章一次烧穿，地段层就成了
 *     一个按钮的事——所以火种按本章分档（burnQuota：1～3 把，尺子有两把：烧之前的毒格数、毒分几片），
 *     额度永远点不到每一片草，清障于是永远是"先清哪一片"的选择题。
 *     药草先挑片（留得起就留整片，留不起只在毒格里摘一格落脚点），所以「先药后毒」这个顺序是承重的，别调。
 *  4) 绕不开的毒有上界：SPINE_TOLL_CAP＝3 格。护栏只认种子与图（含王座坐标），
 *     不看玩家进度——绕得开就随它收，那笔账由玩家自己选（付费穿过去还是多花几步绕）。
 *     ⚠️ 这句「随它收」在致命档不成立（2026-10-02 补）：8% 一格的短道一旦长过五格，玩家面前不是一张
 *     价签而是一张必死门票（实测巳蛇#1 收 14 格＝112% 最大生命，绕开只多 20 步——没人会先心算地图再决定踩不踩）。
 *     所以致命档**有净路时护栏照样出手**，只是上界抬到 LETHAL_TOLL_CAP＝5 格＝四成血：仍然付得起、
 *     仍然是「要不要省这二十步」的选择，只是不再可能一击致命。
 *     有河的章量的同一条尺子：地图本体永远是渡口闭合态，于是「最短路线」就是涉水那条，
 *     护栏替绕行把上限也压到 3 格（实测三章 × 12 片有 16 片绕不开地段，最狠 3 格）。
 *     这一族能这么收，是因为那三章恰好都是泥泞档：3 格泥只拖腿、不掉血——绕行的价码是湿鞋，不是门票。
 *  5) 地图侧的效果不进 GAME.player.statuses（战斗一结束就被清空五次），
 *     全部住在 chapterState / GameMap 的运行时状态里。只有开战那一下才把它翻译成战斗状态。
 * ========================================================= */
(function (root) {
    "use strict";
    const M = root.GameMapData;

    /* ---------- 效果档：一格一档，行为参数全在这里，gamemap 里不出现魔数 ---------- */
    const KINDS = {
        mire: {
            key: "mire", label: "泥泞", badge: "🥾",
            tint: "rgba(96,62,32,0.62)", minimap: "#7a5227", mark: "#d9a05b",
            share: 0.8,
            speedMul: 0.2, stepPercent: 0,
            lethal: false, wardable: false, burnable: true,
            battle: { status: "dodgeDown", percent: 0.18, dur: 3 },
            short: "移速 ×0.2",
            desc: "烂泥草甸：踩进去只剩五分之一的脚程（移速 ×0.2，比在泥里散步还慢），开打时脚下打滑（闪避 −18%，3 回合）。它不掉血，也不吃驱瘴——那是地的问题，不是你身上的伤。🔥 放火烧得动它：烧干的那一片走起来和正道一样利索。"
        },
        toxic: {
            key: "toxic", label: "瘴草", badge: "☠️",
            tint: "rgba(150,64,190,0.58)", minimap: "#9a4ec4", mark: "#c07ef0",
            share: 0.55,
            speedMul: 1, stepPercent: 0.06,
            lethal: false, wardable: true, burnable: true,
            battle: { status: "poison", percent: 0.05, dur: 2 },
            short: "每踏一格掉 6% 生命",
            desc: "瘴草荆棘：每踏进一格划开皮肉，掉 6% 最大生命。最低只掉到 1 点——它疼，但不负责把你走死。🏃 跑着踩进来的话，这一格按 1.5 倍收（6%→9%）：省下的那三分之一时间卖在这儿。"
        },
        venom: {
            key: "venom", label: "毒沼", badge: "🦠",
            tint: "rgba(46,190,132,0.60)", minimap: "#2ebf8a", mark: "#4be3a6",
            share: 0.7,
            speedMul: 1, stepPercent: 0.08,
            lethal: true, wardable: true, burnable: true,
            battle: { status: "poison", percent: 0.06, dur: 3 },
            short: "每踏一格掉 8% 生命，能致命",
            desc: "毒沼：每踏进一格掉 8% 最大生命，而且它不像瘴草那样给你留 1 点底——踩够了数就是真的死，按战败那一账收（烧一成经验、滑落一张卡、本章视野归零、退回安全点）。它整片整片地压在草甸上：横在去路时能绕就绕（干净的绕路通常只多花几步），实在绕不开的那几格最多三格（三格＝24%）——收的是过路费，不是门票。🔥 放火一把烧掉脚下一整片（这一界的火种按毒量与草片给，一到三把）、🧤 驱瘴撑得过一段路，🍃 抗瘴与 🍶 雄黄酒也都是这一界的解药。🏃 跑着踩进来按 1.5 倍收（8%→12%）：这一界最能省时间，也最贵。"
        }
    };

    /* ---------- 每章一档（对齐 HABITATS 的既有配方；null＝这一界干净，只有草可采） ----------
       致命档只给"灯撒得满、幅面却仍是常规那一档"的两章（snake / tiger 都是群妖档、每章撒 10 盏照妖灯）：
       看不见却能要命的地方不该存在。终章辰龙每一盏灯要摊开全场最远的一片地（现读 513 格／盏），
       所以给它的是疼而不杀人的瘴草。 */
    const CHAPTER_TERRAIN = {
        rat: null, ox: "mire", rabbit: "toxic", snake: "venom",
        horse: null, sheep: "toxic", monkey: "toxic", chicken: "mire",
        dog: null, pig: "mire", tiger: "venom", dragon: "toxic"
    };

    /* ---------- 采集与放火 ----------
       药草只数跟图幅档位走（与 mapdata 的 MOB_SCALE／BEAST_QUOTA 同族：查表不现算，读一张纸）。
       一把平 4 株在放大的那六界里就是「越走越薄」：5130 格的终章与 704 格的教学界报同一句「这一界有 4 株」，
       前者每株摊 1282 格、后者 176 格——实测站任意一格走到最近一株，辰龙中位 30 步（其余界 12~21），
       终章反而是全图最薄的一档。档位之间的差刻意比 SIZE_SCALE（边长尺度）温和：药草是"应急的解药"，
       不是"补给"，翻倍就变成白送的输出（9 株 × 12% 最大生命 = 108%，一整条命），所以只抬到 9。
       SMALL 与 DEFAULT 并格：教学界本来就小，多塞一株只会把它挤成动物园。
       ⚠️ 2026-10-05 图幅再放大那一手（宽界 1700→1998、终章 4644→5130，交接 §1.46）之后终章实测中位 21 步
          越线，COLOSS 8→9；WIDE 仍留 6——它实测还在 20 步内，且抬到 7 会和障带界并档（档位单调那条尺）。 */
    const HERB_QUOTA = { SMALL: 4, DEFAULT: 4, WIDE: 6, GATE: 7, COLOSS: 9 };
    const herbQuota = (zid) => HERB_QUOTA[(M.CHAPTER_SIZE || {})[zid] || "DEFAULT"];
    const HERB_RESERVE_SHARE = 0.18;   // 允许「整片留给药草」占掉可行走草格的上限，超出就只留一格落脚点
    const HERB_HEAL_PERCENT = 0.12;    // 一株回多少最大生命
    const WARD_MS = 15000;             // 驱瘴香时效：药草与篝火都给这一份（道具自带的更长秒数写在风物表里）
    /* 抗瘴（药草独有的第二档）：驱瘴那 15 秒过后，药效还在——地段伤害只吃三成，直到 40 秒耗尽。
       两档是接力不是并列：先「伤不了你」，再「疼但疼得少」，所以全程不必读两个计时器谁长谁短 */
    const RESIST_MS = 40000;           // 抗瘴总时效（含被驱瘴盖住的前 15 秒）
    const RESIST_MUL = 0.3;            // 这段时间的伤害乘数
    const BURN_QUOTA = 3;              // 火种的封顶（存档消毒按它夹），实际给几把由 burnQuota 按本章毒量与毒片算
    const BURN_RADIUS = 2;             // 一把火烧掉脚下几格半径内的草
    const DRYWOOD_REACH = 2;           // 离树根几格内能把枯枝添进火里
    const DRYWOOD_RADIUS = 3;          // 枯枝只把外圈再推远一格；仍占本章一把火额度
    const SMOKE_MS = 15000;
    const SMOKE_LAMP_BONUS_MS = 5000;
    const SMOKE_LAMP_RADIUS = 1;
    const SMOKE_MAX_RADIUS = 4;
    /* 🌾 灰肥：烧过的地段养肥本界此后的药草（每烧过一格 +0.5% 最大生命，封顶 +5%）。
       方向是刻意反过来的。药草与毒格本就不叠（先药后毒：整片草格先摘给草药，剩下的才铺地段），
       所以「火烧到药草」这种空间代价实测是空转（72 张图避草最优损 0 株、乱烧只损 1%）；
       而加火力去够着药草又会顶穿 A2（毒片 ≥2 时一把不许吃掉九成，实测虎 #3 会到 96%）。
       灰肥不碰火额度、不碰撒点、不毁补给，只把「清过障」记在玩家自己身上——
       读的是既有账 st.burned.length，不新增存档字段。 */
    const ASH_HEAL_PER_CELL = 0.005;
    const ASH_HEAL_CAP = 0.05;
    function ashHealBonus(burnedCells) {
        const n = Number.isFinite(burnedCells) && burnedCells > 0 ? Math.floor(burnedCells) : 0;
        return Math.min(ASH_HEAL_CAP, n * ASH_HEAL_PER_CELL);
    }

    /* 额度按「这一界有多少毒、毒分几片」分档，不是人手三把：地段成块之后 5×5 的火圈一下子盖得住整片了，
       实测 12 章 ×6 片图，三把火在未羊/辰龙/申猴能吃掉 98%~99% 的毒（那三章全章才 18~25 格毒）——
       等于花三个按钮把这一界的地段层整个关掉，"先清哪一片"这个决策根本没发生过。
       尺子一（毒格数）：46 格以上三把，26~45 两把，更少一把。
       尺子二（毒片数，夹在 max(1, 片数-1)）：只数格数会漏掉「毒挤成一两大坨」的图——申猴 #0 全章 34 格毒
       只分两片，按格数给的两把吃掉 97%（剩 1 格，名义没烧光、实际等于关了）。额度点不到每一片草，
       「先烧哪一片」才真的是一道选择。两把尺一起用之后实测最坏 85%（辰龙 #1：13 格毒本就挤成一片），
       54 张图没有一张能被自己的额度烧光。
       两把尺都读烧之前的数字（stat.rawHazard / stat.patches），否则烧掉一把就少一档，额度会自己往下滑。 */
    function burnQuota(cells, patches) {
        const n = Number.isFinite(cells) && cells > 0 ? Math.round(cells) : 0;
        let q = n >= 46 ? 3 : n >= 26 ? 2 : 1;
        const p = Number.isFinite(patches) && patches > 0 ? Math.round(patches) : 0;
        if (p >= 1) q = Math.min(q, Math.max(1, p - 1));
        return Math.max(1, Math.min(q, BURN_QUOTA));
    }

    /* 每界只挑一簇附近真有可用助燃位的树；排序代替随机，重建与平衡模型读同一把尺。 */
    function drywoodSpots(map, layer, occupied) {
        if (!map || !map.grid || !layer || !layer.hazard) return [];
        const pool = [];
        const taken = new Set((occupied || []).map((e) => Math.floor(e.y / M.TILE) * M.MAP_W + Math.floor(e.x / M.TILE)));
        for (let y = 1; y < M.MAP_H - 1; y++) {
            for (let x = 1; x < M.MAP_W - 1; x++) {
                if (map.grid[M.idx(x, y)] !== M.T.TREE || taken.has(M.idx(x, y))) continue;
                if (!M.canWalk(map.grid, x - 1, y) && !M.canWalk(map.grid, x + 1, y)
                    && !M.canWalk(map.grid, x, y - 1) && !M.canWalk(map.grid, x, y + 1)) continue;
                if (Math.abs(x - map.spawn.x) + Math.abs(y - map.spawn.y) < 3) continue;
                let score = 0;
                layer.hazard.forEach((i) => {
                    const hx = i % M.MAP_W, hy = Math.floor(i / M.MAP_W);
                    if (Math.max(Math.abs(hx - x), Math.abs(hy - y)) <= DRYWOOD_RADIUS) score++;
                });
                if (!score) continue;
                let best = 0;
                for (let cy = y - DRYWOOD_REACH; cy <= y + DRYWOOD_REACH; cy++) {
                    for (let cx = x - DRYWOOD_REACH; cx <= x + DRYWOOD_REACH; cx++) {
                        if (cx < 0 || cy < 0 || cx >= M.MAP_W || cy >= M.MAP_H || taken.has(M.idx(cx, cy))) continue;
                        if (!M.canWalk(map.grid, cx, cy)) continue;
                        let inner = 0, total = 0;
                        layer.hazard.forEach((i) => {
                            const hx = i % M.MAP_W, hy = Math.floor(i / M.MAP_W);
                            const d = Math.max(Math.abs(hx - cx), Math.abs(hy - cy));
                            if (d <= DRYWOOD_RADIUS) total++;
                            if (d <= BURN_RADIUS) inner++;
                        });
                        if (inner && total > inner) best = Math.max(best, total);
                    }
                }
                if (best) pool.push({ x, y, score: best });
            }
        }
        pool.sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x);
        return pool.length ? [{ x: pool[0].x, y: pool[0].y }] : [];
    }

    const T_PLANT = 5;
    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    const kindOf = (zid) => KINDS[CHAPTER_TERRAIN[zid]] || null;
    const isLethal = (kind) => !!(kind && kind.lethal);

    /* 把一组格子按 4 邻接切成真正的连通片（顺序沿第一次出现的种子）。
       药草的落脚格是从片里摘走的一格，摘在关节上就把这片草切成两半：
       地段要「整片整片」地给，就得重新认片，否则一次火烧完的“整片”其实是两块互不相见的碎地。 */
    function splitGroups(cells, byIndex, w, h) {
        const set = new Set(cells);
        const seen = new Set();
        const out = [];
        cells.forEach((seed) => {
            if (seen.has(seed)) return;
            const stack = [seed];
            const comp = [];
            seen.add(seed);
            while (stack.length) {
                const i = stack.pop();
                comp.push(i);
                const c = byIndex.get(i);
                DIRS.forEach(([dx, dy]) => {
                    const nx = c.x + dx, ny = c.y + dy;
                    if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
                    const ni = ny * w + nx;
                    if (!set.has(ni) || seen.has(ni)) return;
                    seen.add(ni);
                    stack.push(ni);
                });
            }
            comp.sort((a, b) => a - b);
            out.push(comp);
        });
        return out;
    }

    /* 咽喉要道不铺效果：可走邻格少于 3 个的格子是窄喉或死兜，压在那上面等于收过路费 */
    function openEnough(grid, x, y) {
        let n = 0;
        for (let i = 0; i < DIRS.length; i++) {
            if (M.canWalk(grid, x + DIRS[i][0], y + DIRS[i][1])) n++;
        }
        return n >= 3;
    }

    /* ---------- 脊线护栏：绕不开的毒，那一笔必须是过路费而不是门票 ----------
       草长成大片之后，一整片可以正压在「出生点→王座」的去路上：实测巳蛇/寅虎的最短路线
       要踏 9~10 格毒（按 8% 一格算＝72%~80% 最大生命），那不叫收费，叫买票进门。
       SPINE_TOLL_CAP 是那笔账的上界，护栏在图层生成末尾给最短路线留出浅滩。 */
    const SPINE_TOLL_CAP = 3;
    /* 致命档另开一道上界，专门管「有净路」那一支：绕得开时收费本该比绕不开时贵（那是玩家挑的路），
       但 8% 一格的账长过五格就不是价签了——四成血是「要不要省这二十步」，一格一格的百分比累加到
       112% 是「踩下去之前先心算一遍地图」。对折四次能覆盖到 80 格的路线，实测最狠的路线 14 格。 */
    const LETHAL_TOLL_CAP = 5;

    function walkableAt(grid, x, y) {
        return x >= 0 && y >= 0 && x < M.MAP_W && y < M.MAP_H && M.canWalk(grid, x, y);
    }

    /* 字典序 Dijkstra：先比步数，步数相同再比沿途踏了几格地段。
       代价编码成 steps*1000 + toll（1000 大于这张图可能出现的最大 toll，步数仍是第一键），
       松弛与 prev 同处更新——否则还原出来的路线和报出来的收费不是同一条，护栏会少留浅滩。 */
    function shortestRoute(grid, hazard, spawn, goal) {
        const w = M.MAP_W;
        const start = spawn.y * w + spawn.x;
        const end = goal.y * w + goal.x;
        const seen = new Set();
        const prev = new Map();
        const dist = new Map();
        const pq = [{ i: start, s: 0, t: hazard.has(start) ? 1 : 0 }];
        dist.set(start, hazard.has(start) ? 1 : 0);
        while (pq.length) {
            pq.sort((a, b) => (a.s - b.s) || (a.t - b.t));
            const cur = pq.shift();
            if (seen.has(cur.i)) continue;
            seen.add(cur.i);
            if (cur.i === end) {
                const cells = [];
                for (let c = cur.i; c !== undefined; c = prev.get(c)) {
                    cells.push(c);
                    if (c === start) break;
                }
                return { cells: cells.reverse(), toll: cur.t, steps: cur.s };
            }
            const x = cur.i % w, y = Math.floor(cur.i / w);
            DIRS.forEach(([dx, dy]) => {
                const nx = x + dx, ny = y + dy;
                if (!walkableAt(grid, nx, ny)) return;
                const ni = ny * w + nx;
                if (seen.has(ni)) return;
                const s = cur.s + 1;
                const t = cur.t + (hazard.has(ni) ? 1 : 0);
                const cost = s * 1000 + t;
                if (dist.has(ni) && dist.get(ni) <= cost) return;
                dist.set(ni, cost);
                prev.set(ni, cur.i);
                pq.push({ i: ni, s, t });
            });
        }
        return null;
    }

    /* 存在一条一格毒都不踏的路吗？有的话收费就是玩家自己的选择，护栏不出手 */
    function cleanRouteExists(grid, hazard, spawn, goal) {
        const w = M.MAP_W;
        const start = spawn.y * w + spawn.x;
        const end = goal.y * w + goal.x;
        if (start === end) return true;
        const seen = new Set([start]);
        let q = [start];
        while (q.length) {
            const next = [];
            for (let k = 0; k < q.length; k++) {
                const x = q[k] % w, y = Math.floor(q[k] / w);
                for (let d = 0; d < DIRS.length; d++) {
                    const nx = x + DIRS[d][0], ny = y + DIRS[d][1];
                    if (!walkableAt(grid, nx, ny)) continue;
                    const ni = ny * w + nx;
                    if (ni === end) return true;
                    if (seen.has(ni) || hazard.has(ni)) continue;
                    seen.add(ni);
                    next.push(ni);
                }
            }
            q = next;
        }
        return false;
    }

    /* 给最短路线留浅滩：每隔一格空一格，直到那一笔落回上界内。
       只吃路线上的格子，片子的其余部分照旧成整片——清障的爽点留给玩家自己的三把火。 */
    function capSpineToll(grid, hazard, spawn, goal, kind) {
        const lethal = isLethal(kind);
        for (let pass = 0; pass < 4; pass++) {
            const route = shortestRoute(grid, hazard, spawn, goal);
            if (!route || route.toll <= SPINE_TOLL_CAP) return;
            if (cleanRouteExists(grid, hazard, spawn, goal)) {
                /* 有净路：非致命档照旧收手（那笔账由玩家自己挑），致命档只把上界抬到五格再收 */
                if (!lethal || route.toll <= LETHAL_TOLL_CAP) return;
            }
            const onRoute = route.cells.filter((i) => hazard.has(i));
            for (let k = 1; k < onRoute.length; k += 2) hazard.delete(onRoute[k]);
        }
    }

    /* ---------- 图层生成：纯函数（grid + 种子 + 变体号）；玩家进度由调用方事后过滤 ---------- */
    function buildLayer(opts) {
        const o = opts || {};
        const grid = o.grid || [];
        const w = M.MAP_W, h = M.MAP_H;
        const kind = kindOf(o.zid);
        const rng = M.mulberry32(M.hashSeed("liyue-terrain:" + o.zid + "#" + (Number(o.variant) || 0)));

        const plants = [];
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const i = y * w + x;
                if (grid[i] !== T_PLANT) continue;
                if (!openEnough(grid, x, y)) continue;
                if (o.spawn && Math.abs(x - o.spawn.x) + Math.abs(y - o.spawn.y) < 4) continue;
                plants.push({ x, y, i });
            }
        }

        /* ---------- 草片：把可行走的草格按 4 邻接连通成块 ----------
           地段整片整片地给，不再逐格掷骰：散成一格一格时 🔥（半径 2 的方框）平均只烧掉两三格、
           🧤 驱瘴几十秒撑不过一个点，玩家会觉得道具没劲；连成片才是「清掉这一片」「走过这一段」。 */
        const byIndex = new Map(plants.map((c) => [c.i, c]));
        const patches = splitGroups(plants.map((c) => c.i), byIndex, w, h);

        /* 先分药草再分毒格：草丛少的章（未羊 31 格）若让 share 先抢，一株药都剩不下——这条顺序是承重的。
           药草优先占「整片小草地」：解药不该埋在一坨毒沼正中，那等于要你先付钱再领补偿。
           但留地要有预算——草本就少的章（辰龙只有 4 片）整片让给配额里那几株药，顺手就吃掉半界的毒，
           威胁无声消失。超预算的药草改为只在毒格里留一个干净的落脚点（把那一格从片里摘出来）。
           彼此至少隔 6 格，否则全堆在地图顶上那一条里 */
        const patchId = new Map();
        patches.forEach((comp, n) => comp.forEach((i) => patchId.set(i, n)));
        const quota = herbQuota(o.zid);
        const reserved = new Set();
        const rawHerbs = [];
        let reservedCells = 0;
        const reserveBudget = Math.round(plants.length * HERB_RESERVE_SHARE);
        const bySize = patches.slice().sort((a, b) => (a.length - b.length) || (a[0] - b[0]));
        const takeHerbFrom = (comp, gap) => {
            if (rawHerbs.length >= quota) return false;
            const start = Math.floor(rng() * comp.length);
            for (let k = 0; k < comp.length; k++) {
                const c = byIndex.get(comp[(start + k) % comp.length]);
                if (rawHerbs.some((h) => Math.abs(h.x - c.x) + Math.abs(h.y - c.y) < gap)) continue;
                rawHerbs.push(c);
                const n = patchId.get(c.i);
                if (!reserved.has(n)) {
                    /* 同一轮里第二株落在已留地上不另收费；留不起整片就只摘干净这一格 */
                    if (reservedCells + patches[n].length <= reserveBudget) {
                        reserved.add(n);
                        reservedCells += patches[n].length;
                    } else {
                        const at = patches[n].indexOf(c.i);
                        if (at !== -1) patches[n].splice(at, 1);
                    }
                }
                return true;
            }
            return false;
        };
        /* 第一轮一片最多一株，好让药草散到不同的草地；之后从大草片里补第二株。
           隔 6 格是「别挤成一坨」，不是硬指标：合格草地只有两片的章（子鼠 #0）四株怎么都排不开，
           而委托一要的三株是硬口径——宁可退到隔 4 格、隔 3 格，也不能少给。 */
        [6, 4, 3].forEach((gap) => {
            if (rawHerbs.length >= quota) return;
            if (gap === 6) bySize.forEach((comp) => { takeHerbFrom(comp, gap); });
            bySize.slice().reverse().forEach((comp) => { takeHerbFrom(comp, gap); });
        });
        /* 保底补株：三档走完仍缺株才进这一段（图幅小的章合格草地只剩两片，"一轮一片最多一株"排不满配额）。
           往已有草片里继续追加，间距仍钉死隔 3 格——宁可挤，不许贴成一坨，更不许少给。
           ⚠️ 凑满的章根本不进这里：rng 流一字不动，所以这一改动对默认尺寸的那几章是逐字零漂移
           ⚠️ 2026-10-02 对拍：现读**所有** 12 章 ×4 片都在第三档（gap 3）里就凑满了，一段都不进。
              删这一段、或把档表砍成 [6,4]、或只留 gap 6 而留着这一段，四株全都还在；
              只有"只剩一档 ＋ 删这一段"两把一起下去才掉株（rat#1 → 3 株）。
              ⇒ 这一段是第三档之上的**第二重保险**，terrain 那条「每章凑满配额株」钉的是结果不是这一段，
                别把它当成有覆盖的实现来读；要不要拆掉一重冗余由作者定（2026-10-04 已拍：不拆）。
           ⚠️ 2026-10-05 配额抬到 6/7/8 之后重量：那一趟 12 章 ×4 片同样一段都没进（0/8），
              抬配额没有把任何一界推进兜底里——草够多，只是原先没摘满。 */
        if (rawHerbs.length < quota) {
            let fitted = true;
            while (fitted && rawHerbs.length < quota) {
                fitted = bySize.some((comp) => takeHerbFrom(comp, 3));
            }
        }

        const hazard = new Set();
        if (kind) {
            const pool = [];
            patches.forEach((comp, n) => {
                if (reserved.has(n) || !comp.length) return;
                /* 落脚点摘掉的可能是这片草的关节格：摘完再认一次片，地段才真按整片给 */
                splitGroups(comp, byIndex, w, h).forEach((g) => pool.push(g));
            });
            /* 目标格数沿用旧掷骰的口径：share × （可行走草格 − 药草格）。
               池不够大时（草本就少），剩下的草整片皆毒，封顶在池内。 */
            let need = Math.round((plants.length - rawHerbs.length) * kind.share);
            const order = pool
                .map((comp) => ({ comp, key: comp.length * (0.7 + 0.6 * rng()) }))
                .sort((a, b) => (b.key - a.key) || (a.comp[0] - b.comp[0]));
            for (let p = 0; p < order.length && need >= 2; p++) {
                const comp = order[p].comp;
                if (comp.length <= need) {
                    comp.forEach((i) => hazard.add(i));
                    need -= comp.length;
                    continue;
                }
                /* 最后一片只补齐差额，且补出来的部分仍连着：从片内任一格做 BFS 前缀 */
                const rest = new Set(comp);
                const startCell = comp[Math.floor(rng() * comp.length)];
                const q = [startCell];
                rest.delete(startCell);
                hazard.add(startCell);
                let taken = 1;
                while (q.length && taken < need) {
                    const i = q.shift();
                    const c = byIndex.get(i);
                    DIRS.forEach(([dx, dy]) => {
                        if (taken >= need) return;   // 一次展开四个邻居会冲过差额，总量就不按 share 走了
                        const nx = c.x + dx, ny = c.y + dy;
                        if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
                        const ni = ny * w + nx;
                        if (!rest.has(ni)) return;
                        rest.delete(ni);
                        hazard.add(ni);
                        q.push(ni);
                        taken++;
                    });
                }
                need = 0;
            }
        }
        /* 脊线护栏：那一笔必须落回上界内（只认种子与图，不看玩家进度；档名一起传进去，致命档用上界 5） */
        if (kind && o.spawn && o.throne) capSpineToll(grid, hazard, o.spawn, o.throne, kind);

        /* 事后过滤：烧过的格子既没毒也没药；采过的药草 id 已在 opened 里 */
        const burned = new Set(o.burned || []);
        const opened = o.opened || [];
        const live = new Set();
        hazard.forEach((i) => { if (!burned.has(i)) live.add(i); });
        const herbs = rawHerbs
            .filter((c) => !burned.has(c.i))
            .map((c) => ({ id: "herb_" + c.x + "_" + c.y, x: c.x, y: c.y, i: c.i }))
            .filter((e) => opened.indexOf(e.id) === -1);

        /* 毒分几片：烧之前的口径（跟 rawHazard 同一条尺，烧一把不该把片数也改小） */
        const hazardPatches = hazard.size ? splitGroups(Array.from(hazard), byIndex, w, h).length : 0;

        return {
            zid: o.zid || null,
            kind: kind || null,
            hazard: live,
            herbs,
            stat: {
                plants: plants.length, hazard: live.size, rawHazard: hazard.size,
                patches: hazardPatches, herbs: herbs.length
            }
        };
    }

    const kindAt = (layer, i) => (layer && layer.kind && layer.hazard.has(i)) ? layer.kind : null;

    /* ---------- 数值换算：一律按百分比随 hpMax 走，不乘章节系数 ----------
       地段数值不是怪：怪的强弱靠 CHAPTER_SCALE_STEP 追玩家的成长，而百分比本来就跟着成长走。
       再乘一档就是双重收益，后期同一格瘴草会比前期更疼——那不是新意，是税。
       末尾那个 mul 是唯一的乘数口子，涨与降都只从这儿进：「刚采过本界物产」的抗瘴往里压（×0.3），
       🏃 奔跑的过路费往上抬（×1.5），两段在同一条链上相乘（0.3×1.5＝0.45）。
       上下两道闸都留着，越界一律回到 1：手滑传进来的天文数字不该把人一脚走死。
       1 点保底不受乘数影响——抗瘴是把疼压下去，奔跑抬的是疼，两头都不是取消保底。
       三档全部按「踏进新的一格」收账：没有秒账。按秒的账对移动中的玩家几乎不收（穿一串 5 格
       只需 1.1 秒，奔跑时不足一秒），威胁落不到玩法账上，所以 2026-09 起彻底取消。 */
    const orOne = (v) => (Number.isFinite(v) && v > 0 && v <= 2 ? v : 1);
    const stepDamage = (kind, p, mul) => {
        if (!kind || !kind.stepPercent || !p || !p.hpMax) return 0;
        return Math.max(1, Math.round(p.hpMax * kind.stepPercent * orOne(mul)));
    };
    const speedMul = (kind) => (kind && kind.speedMul ? kind.speedMul : 1);

    /* 致命地形把人打死时，HP 归零要由地图层自己收尾（applyDamage 里没有死亡结算） */
    const clampByKind = (kind, hp) => (kind && kind.lethal) ? hp : Math.max(1, hp);

    /* ---------- 战斗开场：把脚下的地翻译成一场战斗的状态 ----------
       乘数这一口只接折减（抗瘴 ×0.3）：🏃 奔跑那份 ×1.5 刻意不传进来——带出去的那一刀
       是站着不动的账，跟"跑得快"没有因果关系，涨价只落在踏进新格那一脚上。
       只用 STATUS_INFO 里已有的键——新增键会漏进 AI 导入的效果白名单，等于给玩家发一张作弊票 */
    function battleOpening(kind, mul) {
        if (!kind || !kind.battle) return null;
        return {
            status: kind.battle.status,
            percent: Math.round(kind.battle.percent * orOne(mul) * 1000) / 1000,
            dur: kind.battle.dur, label: kind.label
        };
    }

    /* HUD 读数只报两件事：脚下这一格是什么、驱瘴与抗瘴各还剩几秒。
       放火的余额归那颗按钮自己标（写两处就是重复，且改一处漏一处的经典起点）。
       抗瘴不重复报已被驱瘴盖住的那段：驱瘴在跑的时候，抗瘴那条读数直接隐身。 */
    function hudText(underFoot, wardLeft, resistLeft) {
        const parts = [];
        const w = Math.max(0, Number(wardLeft) || 0);
        const r = Math.max(0, Number(resistLeft) || 0);
        if (underFoot) parts.push(underFoot.badge + " " + underFoot.label + "·" + underFoot.short);
        if (w > 0) parts.push("🧤 驱瘴 " + Math.ceil(w / 1000) + "s");
        else if (r > 0) parts.push("🍃 抗瘴 " + Math.ceil(r / 1000) + "s（伤害 ×" + RESIST_MUL + "）");
        return parts.join("　");
    }

    const GameTerrain = {
        KINDS, CHAPTER_TERRAIN,
        HERB_QUOTA, herbQuota, HERB_RESERVE_SHARE, HERB_HEAL_PERCENT, WARD_MS, RESIST_MS, RESIST_MUL, BURN_QUOTA, BURN_RADIUS, burnQuota,
        DRYWOOD_REACH, DRYWOOD_RADIUS, drywoodSpots, SMOKE_MS, SMOKE_LAMP_BONUS_MS, SMOKE_LAMP_RADIUS, SMOKE_MAX_RADIUS,
        ASH_HEAL_PER_CELL, ASH_HEAL_CAP, ashHealBonus,
        kindOf, kindAt, isLethal, buildLayer, stepDamage, speedMul, clampByKind,
        battleOpening, hudText, openEnough
    };
    root.GameTerrain = GameTerrain;
    if (typeof module !== "undefined" && module.exports) module.exports = GameTerrain;
})(typeof globalThis !== "undefined" ? globalThis : window);
