/* =========================================================
 * cavedata.js — 十二界洞穴的纯文案数据（无 DOM、无玩法依赖）
 * 只提供洞名、短铭文与守门传闻；章节顺序仍以 GameConst 为真源。
 * ========================================================= */
(function (root) {
    "use strict";

    const CAVE_LORE = {
        rat: {
            name: "灶眼藏星洞",
            inscription: "灰里埋星火，鼠也惜微光",
            rumor: "镇上的人说灶眼洞闹鼠，灶下老妇却每日多留饭；镇洞妖来吃时，总把碗底舔得干干净净。"
        },
        ox: {
            name: "稻浪听铎洞",
            inscription: "牛铃沉水底，稻穗记归人",
            rumor: "渡口船工说，镇洞妖借走老牛就别想叫回来；洞口木牌写着：借牛可以，别再加货。"
        },
        rabbit: {
            name: "桂影捣霜洞",
            inscription: "月落桂无声，杵声惊旧梦",
            rumor: "桂香最重的夜里，镇洞妖会在洞口捣药；有人想讨药，先得挨它揍，听声“睡你的觉”。"
        },
        snake: {
            name: "苔寒蜕梦洞",
            inscription: "蛇蜕留旧字，苔深掩新声",
            rumor: "守墓人最怕蛇蜕上的旧字。镇洞妖盘在碑后，见了来客就把蜕掀起来：“名字还你，故事留下。”"
        },
        horse: {
            name: "逐风踏燕洞",
            inscription: "风过无蹄印，草低见故人",
            rumor: "马贩子追进逐风洞，马却赖着不走。镇洞妖坐在坡上啃草：“它认路，比你认钱快。”"
        },
        sheep: {
            name: "云阶牧笛洞",
            inscription: "云深失牧笛，石上卧绵羊",
            rumor: "牧笛响时，镇洞妖就学羊叫，学得比真羊还像。牧童找了许久，最后抱着它走回村，笛子也不知丢哪儿了。"
        },
        monkey: {
            name: "果香叠影洞",
            inscription: "猴偷枝头月，人笑瓮中空",
            rumor: "镇洞妖在果香洞管着偷果子的猴。谁家的筐空了，就在洞口留只空碗，隔天准能换回果子。"
        },
        chicken: {
            name: "篱暖闻鸡洞",
            inscription: "篱落鸡鸣早，灶灰笑语迟",
            rumor: "雷雨夜，镇洞妖蹲在鸡窝里替小鸡挡雨。老婆婆找了整夜，最后站在洞口骂它，连自己的毛都淋湿了。"
        },
        dog: {
            name: "柴门守岁洞",
            inscription: "门留旧犬吠，灯等未归人",
            rumor: "封里没有妖，只有老狗，还有墙上那段没人认领的话；生人靠近，它就抬头，听见脚步远去，又趴回去。"
        },
        pig: {
            name: "泥深鼾响洞",
            inscription: "泥深留醉步，春暖醒贪眠",
            rumor: "醉汉在泥洞睡醒，锅里有热汤，鞋也摆正了。他咬到硬币，镇洞妖在旁边笑得直打嗝。"
        },
        tiger: {
            name: "霜林听啸洞",
            inscription: "虎啸惊霜叶，山深落故衣",
            rumor: "猎人的弓挂在洞口，箭袋却是空的。镇洞妖坐在幼虎旁边舔爪子：“射中的，自己治；治好了，再来。”"
        },
        dragon: {
            name: "雷渊衔珠洞",
            inscription: "雷落渊无声，云开见远帆",
            rumor: "船公的烟斗在云渊边丢了，镇洞妖拿它逗小龙。烟斗找回来时，上头还沾着龙涎，呛得他连连打喷嚏。"
        }
    };

    const hasCave = (zid) => Object.prototype.hasOwnProperty.call(CAVE_LORE, zid);
    const copyCave = (cave) => ({
        name: cave.name,
        inscription: cave.inscription,
        rumor: cave.rumor
    });

    const CaveLore = Object.freeze({
        of(zid) {
            return hasCave(zid) ? copyCave(CAVE_LORE[zid]) : null;
        },
        all() {
            const copy = {};
            Object.keys(CAVE_LORE).forEach((zid) => {
                copy[zid] = copyCave(CAVE_LORE[zid]);
            });
            return copy;
        }
    });

    root.CaveLore = CaveLore;
    if (typeof module !== "undefined" && module.exports) {
        module.exports = { CaveLore };
    }
})(typeof globalThis !== "undefined" ? globalThis : window);
