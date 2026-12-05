/* 散盐档对拍探针。原为仓库外一次性脚本 _ab/_probe_scatter.cjs（2026-10-01，「跑完按原名删」），
   2026-11-12 抽进 scripts/ 并改指 ../js，_ab 整目录曾打包 ../_archive/pkg-ab-2026-10-01.zip，该包已于 2026-11-29 处置删除（见 ../../../_archive/README.md）。

   最后一次在 2026-10-01 那份散盐档代码上跑出的读数（当时的全局最坏值，未逐字入档，故记在这里）：
     最大片最小 4 格 · 孤格/格数最高 43% · 孤格/片数最高 81% · 最坏一手 monkey#0 毒片[10,5,2,1,1,1,1,1]
   判决已入 tests/terrain.test.cjs（散盐段）与 docs/TODO-3-4级整改交接.md：验收尺按「格数」不按「片数」。

   注意：现在这份指的就是当前生产代码，跑出来是「成块档」的数，不是上面那组散盐档基线。
    基线不能再复现：上面那个 zip 已于 2026-11-29 删除，本文件第 5 行的读数就是唯一留档。
   node scripts/probe_scatter.cjs */
const path = require("node:path");
require(path.join(__dirname, "../js/core/state.js"));
const M = require(path.join(__dirname, "../js/map/mapdata.js"));
const TR = require(path.join(__dirname, "../js/core/terrain.js"));
const C = globalThis.GameConst;
const W = M.MAP_W, H = M.MAP_H;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
function compSizes(set) {
    const seen = new Set(), out = [];
    set.forEach((start) => {
        if (seen.has(start)) return;
        const stack = [start]; seen.add(start);
        let size = 0;
        while (stack.length) {
            const i = stack.pop(); size++;
            const x = i % W, y = Math.floor(i / W);
            DIRS.forEach(([dx, dy]) => {
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
                const j = ny * W + nx;
                if (seen.has(j) || !set.has(j)) return;
                seen.add(j); stack.push(j);
            });
        }
        out.push(size);
    });
    return out.sort((a, b) => b - a);
}
let worstByCells = 0, worstByPatches = 0, worstMax = 999, sample = "";
C.CHAPTER_ORDER.forEach((zid) => {
    const kind = TR.kindOf(zid);
    if (!kind) return;
    for (let cycle = 0; cycle < 6; cycle++) {
        const map = M.generate(zid, cycle);
        const king = map.entities.find((e) => e.id === "king");
        const layer = TR.buildLayer({ zid, cycle, grid: map.grid, spawn: map.spawn, throne: king ? { x: king.x, y: king.y } : null });
        const sizes = compSizes(layer.hazard);
        const soloCells = sizes.filter((n) => n === 1).length;
        const byCells = soloCells / layer.hazard.size;
        const byPatches = soloCells / sizes.length;
        if (byCells > worstByCells) { worstByCells = byCells; sample = `${zid}#${cycle} 毒片[${sizes.slice(0, 8).join(",")}]`; }
        worstByPatches = Math.max(worstByPatches, byPatches);
        worstMax = Math.min(worstMax, sizes[0]);
    }
});
console.log(`散盐档：最大片最小 ${worstMax} 格 · 孤格/格数最高 ${(worstByCells * 100).toFixed(0)}% · 孤格/片数最高 ${(worstByPatches * 100).toFixed(0)}%`);
console.log(`最坏那一手：${sample}`);
