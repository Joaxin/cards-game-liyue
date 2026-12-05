/* =========================================================
 * npctalk.js — 生肖村民近身对话（轻量弹层，不走剧情引擎）
 * 每章地图固定一位本章生肖的村民，走进约 1 格即开谈：
 * 会话池随机抽一段逐句推进（点击 / Space / Enter / E）；读完最后一句才落账，
 * 中途 Esc 只收起（不接单、不交钥、不换路引）。
 * 数据源：GameNpcTalk.NPCS（改台词只动这里）。
 * ========================================================= */
(function (root) {
    "use strict";
    /* 日志左栏那张分类图标读的是 entry.cat；归属由这一行给，本文件的调用点不用各写一遍 */
    const GameLog = root.GameLog.scoped("story");

    const NPCS = {
        rat: { name: "鼠掌柜", talks: [
            [["npc", "哎哟，贵客！柜台后头坐坐——店里伙计全叫放出去搬粮了，就我一把老骨头守着铺子。"], ["me", "妖怪闹成这样，铺子还开得下去？"], ["npc", "开呀！妖也买账，赊的。倒是你，眼睛可得放亮：雾里看不清路的时候，先寻灯。"]],
            [["npc", "小老儿打小听老人讲：咱们十二个镇着这座山，一界一属相。如今山雾反常，怕是有哪一位坐不稳喽。"], ["me", "坐不稳的是哪一位？"], ["npc", "嘘——前头走走自会见分晓。记着，见了那对王子女儿别硬撑，他们的口气比个子大。"]]
        ], pass: [
            [["npc", "贵客，下一界的路引押在我柜上。不是老朽刁难——上头的规矩：这一界的两位不到，我这张纸就是废纸一张。"], ["me", "那位王不肯放行？"], ["npc", "嘘，小声些。他是不肯认输。等你把两位都送走了，他自个儿就得摘了王冠跟我走——我拿他抵账，才敢替你开这条道。"]]
        ], report: [
            [["npc", "哎哟……两位真都没了？那没话说，路引老朽当场给你换了。"], ["me", "那位王？"], ["npc", "锁链已套上了，往丑牛界那条道去了。他会坐在界碑上等你——账不清，你别想从我手上拿第二张纸。"]]
        ] },
        ox: { name: "牛樵夫", talks: [
            [["npc", "哞……叫俺牛大哥就行。柴已经劈到第三堆了，路嘛，一寸没挪。"], ["me", "你的斧子缺了口。"], ["npc", "缺口的斧子劈得开柴，劈不开洞口那道石封。想借铜生肖钥？先替俺办件事——斩满三只妖来复命，俺亲手交你，再帮你把钥匙磨亮。"]],
            [["npc", "俺不信怪力乱神，俺信手上的茧。山再大，一担一担总挑得完。"], ["npc", "你们外乡人就爱瞎跑。听俺一句：路走稳，别学那猴子的步子。"]]
        ], pass: [
            [["npc", "钥匙的事俺管，开路的道也归俺管——俺是樵夫，柴道就是路。这界的两位不落，下一界的口子劈不开。"], ["me", "牛王拦我？"], ["npc", "他拦的是他自己。等那两位倒了，他得跟着差役走，去卯兔界的坡上替你站一班岗。"]],
            [["npc", "俺劈了半辈子柴，认得一种木头：站着不肯倒的。那位就是。"], ["me", "那我得让他倒第二次。"], ["npc", "倒不倒由你。俺只把路劈开，剩下的一斧子，你自己迎着他走。"]]
        ], report: [
            [["npc", "（斧子往地上一顿）都倒了？……成。路引俺给你签，柴道让开了。"], ["me", "牛王——"], ["npc", "他随你走。俺们扛惯东西的，换副担子不碍事。卯兔界的坡上你会撞见他，别绕，绕不过去。"]]
        ] },
        rabbit: { name: "兔药娘", talks: [
            [["npc", "别踩药筐！……啊，是人啊，吓俺一跳。三瓣嘴笑起来有点抖，莫怪。"], ["me", "筐里都些什么药？"], ["npc", "止血的、安神的、解火毒的。你要学最便宜的一条：路过火堆记得坐下歇会儿，伤口才不会烂。"]],
            [["npc", "山上的草尖全凝着雾水，白蒙蒙一片，好看是好看，药性全冲淡了。"], ["npc", "雾里有些东西见你靠近会先咬人——那是胆小的。有的会装睡——那是要你命的。分得清吗？分不清就都当要命的那种。"]]
        ], pass: [
            [["npc", "路引要盖印，俺这药炉上头正好有一枚官印。可印只落一次：这界的两位不到，落了也算白落。"], ["me", "为什么不早说？"], ["npc", "说了你也得先活到那天呀。来，伤先敷上，下界的路比这界的更费人。"]],
            [["npc", "三瓣嘴说实话：那位王坐在宫里头，比谁都怕你们俩碰面。"], ["me", "怕什么？"], ["npc", "怕他自个儿心软。等他押去巳蛇界，你在路上见着他，别急着拔剑——他大概先开口。"]]
        ], report: [
            [["npc", "（她把炉印按在纸上，哈了口气）成了。两位都没了……俺这心里头反倒空落落的。"], ["me", "兔王呢？"], ["npc", "跟着差役走了，一路都在念「快了快了」。他在巳蛇界的枯枝上等你，眼睛望的是你背后——你别当他会算，他只是病着。"]]
        ] },
        snake: { name: "蛇绣娘", talks: [
            [["npc", "嘶——坐，针线活不停，话照说。这山里的丝一沾雾就脆，只有妖缎还韧得很。"], ["me", "妖缎？"], ["npc", "亏你想得出来。绣到半夜，窗外就没影子陪我了。"]],
            [["npc", "你身上有生肖的血统，他们怕这个。山雾再浓，也吹不灭心里那点属相火。"], ["npc", "前面那位巳字辈的贵人出手可不好看——缠上就往死里缠。护体、反伤，提前备一样。"]]
        ], pass: [
            [["npc", "下一界的路引是绣出来的，一针一线都得有名字。绣娘的手艺只给死人或活领袖——这界的两位还在，纸就没法落针。"], ["me", "王不算？"], ["npc", "嘶……王要算，我就不用押他抵账了。等两位倒下，他会自己走上午马界的沸泉边，替你把那一程路堵住。"]]
        ], report: [
            [["npc", "（她咬断线头，把纸推过来）针脚落完了。你身上这条缎子，是我拿他的名字换的。"], ["me", "他在哪儿？"], ["npc", "午马界的沸泉边，盘在一截浮木上。他说话难听，却听过龙王撒谎。去那儿，问那句谎。"]]
        ] },
        horse: { name: "马总管", talks: [
            [["npc", "抱歉，说话快些——缰绳在手上，闲不住。马厩一夜少了七匹，料却剩着，你说怪不怪？"], ["me", "妖还会喂马？"], ["npc", "妖不喂马。所以少了的七匹，都在山里替谁驮东西呢。"]],
            [["npc", "俺们当差讲究一站一岗：镇在这段深处的那两位，一个王孙一个郡主，谁也请不动谁。"], ["npc", "任你纵横——但俺劝你先挑一位斩了。他们任一陨落，这界的雾就散了大半，你且试试看。"]]
        ], pass: [
            [["npc", "驿券在我手里，一站一券，缺验不放。这一界的两位不落，下一站的券我不能填。"], ["me", "午马王肯让路？"], ["npc", "他不肯。所以他被填进押运单里，一路奔未羊界——他那身业火正好替你把夜路照亮，也正好挡你的路。"]],
            [["npc", "俺当差三十年，头一回给一位王写解文。"], ["me", "怎么写？"], ["npc", "「自愿前往」。他的刀比谁都快，就是不躲。"]]
        ], report: [
            [["npc", "（笔走如飞，两行写完）都倒了？好。券给你，马也不拴你了。"], ["me", "那位——"], ["npc", "烧着火往未羊界去了。你见着那道赤红的草门就是他。俺只提一句：他今天不劝你回头，他要你跑给他看。"]]
        ] },
        sheep: { name: "羊婆婆", talks: [
            [["npc", "孩子，帮婆婆数数羊……一、二、三……啧，数到七十就乱，索性不数了。"], ["npc", "前头石头后头有路。别直着闯，绕过去，鞋能少破一只。"]],
            [["npc", "前头小山坡上那簇火，是赶脚人留下的。羊跪乳、鸦反哺，人家留火、我们添柴，天经地义。"], ["npc", "你也去烤烤手吧。"]]
        ], pass: [
            [["npc", "祠里的香火印能开路引。可婆婆这一印要压上两桩事：这界的两位，和一个自愿押着的王。"], ["me", "王会跟你们走？"], ["npc", "他不吵不闹，坐上去就走。这回没绕路，押他的车一直往巳蛇去了。"]]
        ], report: [
            [["npc", "（她把香灰按在纸上，印成一个淡淡的圆）成了。孩子，前头的路更静，你脚步也放轻些。"], ["me", "羊王？"], ["npc", "申猴界外的枯藤那儿。他会劝你回头。你偏不听，他就自己先笑起来。"]]
        ] },
        monkey: { name: "猴货郎", talks: [
            [["npc", "瞧一瞧看一看！箱里没有老婆，只有宝卡——开出来算你手气！"], ["me", "你自己怎么不去开？"], ["npc", "嘿嘿，上回俺手气好，开出一只紫毛大虫，追了俺两座山。"]],
            [["npc", "这山叫寅虎山，可山里偏没有虎，只剩一个「寅」字占王座，你说妙不妙？"], ["me", "或许是虎搬走了。"], ["npc", "吱……那它留王座给谁看家？你莫要一个人去瞧，啊？"]]
        ], pass: [
            [["npc", "过所抄本俺箱里有一整套，十二界通行！可纸是死的，章是活的——这界的两位不到，章就盖不上。"], ["me", "那王怎么办？"], ["npc", "吱！他被套上锁链还一路抓耳挠腮，说要换个地方等——他是真这么嚷嚷着走的。"]],
            [["npc", "俺挑货走四山，空箱好挑，押人的箱子可不敢碰。"], ["me", "你哪一种是路引？"], ["npc", "嘿嘿，现在两种都是。给你一张纸，押一位王——这买卖俺不敢算账。"]]
        ], report: [
            [["npc", "（箱子哐当一响，抄本抽出来了）倒了两位？成，章俺盖了！"], ["me", "他在前面？"], ["npc", "酉鸡界的半山石梁上，倒挂着呢。俺劝你听一句：他把洞丢了，就为把那道梁留给你——先吃他一棒，他才肯让。"]]
        ] },
        chicken: { name: "酉司晨", talks: [
            [["npc", "咯咯——俺报晓三十年，这片山头哪天不是俺叫醒的？如今雾把白天当夜过，俺只能跟你说：天还是会亮的。"], ["npc", "石封那种死物，倒比许多活物守信。你带着钥匙它才开；钥匙没焐热，撞断脖子也白搭。"]],
            [["npc", "俺认得全山所有的锁，只有三把不认。石封是第四把。"], ["me", "那你去问问它？"], ["npc", "去去去，俺是鸡，又不是钥匙。闻闻你兜里，倒真有一把在发烫。"]]
        ], pass: [
            [["npc", "过所之制：天明才放行。这一界的两位不落，天就不亮，俺这张纸压着也是压着。"], ["me", "王呢？"], ["npc", "他不服，可他不躲。戌狗界的土坡上他会站着——羽毛里全是静电，雷是他自己引下来的。"]],
            [["npc", "俺报晓三十年，头一回要把一位王从王座上叫下来。"], ["me", "他应了吗？"], ["npc", "咯咯……他站起来了。这就够了。"]]
        ], report: [
            [["npc", "（云层裂开一条缝）两位都倒了？天亮了。拿纸，走路。"], ["me", "那位王——"], ["npc", "独立在戌狗界的土坡上等你，一声不吭。他守了半辈子门，见你来了，把翅膀张开。"]]
        ] },
        dog: { name: "戌门房", talks: [
            [["npc", "汪！……恕俺无礼，守了三十年门，头一回是门里的东西全跑了出来。"], ["npc", "记住一条狗规：若哪天俺打不过谁、逃了——第二天那位的兄弟会加倍找回来。见着带火的印子，绕着走。"]],
            [["me", "你脖子上这圈铜铃，是给守夜壮胆的？"], ["npc", "壮胆？这是报信的。妖雾压顶，鸡鸣狗盗各安其命——鸡负责天亮，俺们负责你睡着时还活着。"]]
        ], pass: [
            [["npc", "汪！门房验引，天经地义。可这道门今天不是替你拦人的——是拦你的：两位不落，引不出。"], ["me", "亥猪界的门也归你管？"], ["npc", "不归。所以俺把那位王押过去，让他替俺管。他问了一句「他还好吗」，没人答，他自己站起来走了。"]],
            [["npc", "守门人的规矩：主上错了，门还是门。"], ["me", "你也守了他三十年？"], ["npc", "汪……所以俺最清楚他会被押成什么样子。你去了，别学他跪着说话。"]]
        ], report: [
            [["npc", "（他鼻子贴着纸闻了一遍，才点头）都倒了。引给你——下一道门，你自己开。"], ["me", "狗王？"], ["npc", "通往亥猪界的泥道上。他喉咙里的咆哮震碎了两块石头，然后跟你说「拔剑吧」。说完，他还等着你拔剑。"]]
        ] },
        pig: { name: "亥厨子", talks: [
            [["npc", "吃饭吃饭！天大的事，锅开了就得先顾锅。灶在，人心就散不了。"], ["me", "这山里还有心吃猪食？"], ["npc", "哧，谁说是猪食？俺自己就是猪！"], ["npc", "打赢了别客气，俺炖了三人份；打输了更别客气——那锅就是给逃回来的人留的。"]],
            [["npc", "都说亥猪最懒。懒有懒的福分：能躺着绝不让腰受罪，能省一步绝不多走一步。"], ["npc", "你这身汗，是绕远路绕的吧？"]]
        ], pass: [
            [["npc", "火签在俺灶上烤着呢，一人一路，糊了就没了。可这签要配两位领袖才算齐——不齐，你别提。"], ["me", "寅虎界的路也归你发签？"], ["npc", "哧，俺管的是饭。前头那位饿了几百年，俺得让他路上有口吃的——他坐着等你的时候，比谁都凶。"]],
            [["npc", "能省一步绝不多走一步，这是俺的福分。"], ["me", "那你还肯押王？"], ["npc", "这不是走路，这是抬人。抬一位王去下一界，比挑三担水省劲多了——他一身的混沌散尽，轻得很。"]]
        ], report: [
            [["npc", "（火签从灶膛里夹出来，还烫手）倒了两位？齐了。拿着，别烫。"], ["me", "那位？"], ["npc", "寅虎杀阵外围的雾里站着呢，肚子叫得比杀气还响。他会先说「把一切都给我」，再说「你先出手」。说完这句，他肚子又叫了一声。"]]
        ] },
        tiger: { name: "虎猎户", talks: [
            [["npc", "嘘。虎行带风——如今风停了，你猜是虎不在了，还是虎在憋着什么？"], ["npc", "王座上那位有结界罩着，硬闯是送死。先斩了王子郡主那两颗心腹，界自破。"], ["me", "你怎的知道？"], ["npc", "全山都在赌这个。赌注：俺的弓，你的刀。"]]
        ], pass: [
            [["npc", "嘘——路单俺画，山道俺熟。可这单的凭据是两颗心腹：王子郡主不到，辰龙宫的石阶就不给你画上去。"], ["me", "虎王肯？"], ["npc", "他不用押。锁链没缠上他，他自己踩着杀气走过去了，一路只留一句：「我去验一验他的本事。」"]],
            [["npc", "俺的弓押在柜上，你的刀押在路上。"], ["me", "那路引呢？"], ["npc", "嘘。过了辰龙宫就没有下一界了——那张纸不归俺画，也不归任何一位村民画。你脚下这条路，尽头是星阵。"]]
        ], report: [
            [["npc", "（他把路单推过来，纸上只画了一级一级往上走的石阶）两颗心腹都倒了？那这道界不拦你了。"], ["me", "虎王——"], ["npc", "嘘。他站在辰龙宫外最后一段石阶上，爪子一直没收回去。你上去，他就迎。"]],
            [["npc", "路单一画到底，前头就只剩雾了。"], ["me", "雾里是什么？"], ["npc", "星阵，和被囚着她的那一位。至于路上那一枚过所——你把虎王的账结清，剩下的路，不归账管。"]]
        ] },
        dragon: { name: "辰里正", talks: [
            [["npc", "龙潜于渊。不是龙懒，是时候未到。"], ["me", "里正也懂《易》？"], ["npc", "老夫当年就是忘了本，才会在此地当一个里正。"]],
            [["npc", "十二生肖轮值镇山，这一界姓辰——但老夫这村的香火，分给了每一界。"], ["npc", "前面雾深得能拧出水。走稳些；等你借的灯快照不过来的时候，回头寻老夫，老头子别的没有，别的不敢夸口——灯，管够。"]]
        ], pass: [
            [["npc", "户籍路引，老夫掌了十二界。可这一界不发出路引——因为你脚下这条道，尽头是星阵，不是另一界。"], ["me", "那上一界押来的虎王？"], ["npc", "账还是要结的。他站在老夫这界的石阶上，是把最后一枚信物交给你，还是从他身上踏过去，你自己选。"]]
        ] }
    };

    let box = null, elText = null, elHint = null, elName = null, elAvatar = null;
    let st = null, timer = 0;

    function ensureBox() {
        if (box) return;
        box = document.createElement("div");
        box.id = "npc-dialog";
        box.innerHTML =
            '<div class="npc-head"><span class="npc-avatar"></span><span class="npc-name"></span></div>' +
            '<div class="npc-text"></div>' +
            '<div class="npc-hint">点击 / Space 继续 ▸</div>';
        (document.body || document.documentElement).appendChild(box);
        elText = box.querySelector(".npc-text");
        elHint = box.querySelector(".npc-hint");
        elName = box.querySelector(".npc-name");
        elAvatar = box.querySelector(".npc-avatar");
        box.addEventListener("click", () => advance());
        box.addEventListener("keydown", (e) => { e.stopPropagation(); });
    }

    function stopTimer() { if (timer) { clearInterval(timer); timer = 0; } }

    function place() {
        if (!box || !box.getBoundingClientRect) return;
        const hand = document.getElementById("hand-box");
        let bottom = 24;
        if (hand && hand.getBoundingClientRect) {
            const hb = hand.getBoundingClientRect();
            const vh = root.innerHeight || 0;
            if (hb.height && vh) bottom = Math.max(24, Math.round(vh - hb.top + 12));
        }
        box.style.bottom = bottom + "px";
    }

    function showLine() {
        const line = st.lines[st.i];
        const mine = line[0] === "me";
        box.classList.toggle("npc-mine", mine);
        elName.textContent = mine ? "我" : st.npcName;
        elAvatar.textContent = mine ? "🦸" : st.npcEmoji;
        const full = line[1];
        let n = 0;
        stopTimer();
        /* 末句把「继续」换成「结束」：这一下才落账，别让收尾读起来和翻页一模一样 */
        elHint.textContent = st.i === st.lines.length - 1 ? "点击 / Space 结束 ▸" : "点击 / Space 继续 ▸";
        elText.textContent = "";
        timer = setInterval(() => {
            n += 2;
            elText.textContent = full.slice(0, n);
            if (n >= full.length) {
                stopTimer();
                elHint.style.visibility = "visible";
            }
        }, 18);
        elHint.style.visibility = "hidden";
    }

    function advance() {
        if (!st) return;
        if (timer) { stopTimer(); elText.textContent = st.lines[st.i][1]; elHint.style.visibility = "visible"; return; }
        st.i++;
        if (st.i >= st.lines.length) close(true);
        else showLine();
    }

    /* 读完最后一句才落账（commit=true）；Esc 只收起，不接单、不交钥、不换路引。
       复命这类只播一次的话在落账时收进日志，手快跳过的人还能翻回来看 */
    function close(commit) {
        stopTimer();
        const s = st;
        const done = s && s.onEnd;
        const after = s && s.onClose;
        st = null;
        if (box) box.classList.remove("show");
        /* 冷却从「对话结束」起算：在 open 时计时会让十几秒的长对话一关闭就立刻重新触发 */
        if (after) { try { after(); } catch (err) { console.error("[NPC 对话]", err); } }
        if (commit && s && s.logTalk) logDialogue(s.npcName, s.lines);
        if (commit && done) done();
    }

    /* 按出场顺序把整段话拼成一条日志（NPC 与「我」都记，免得答句丢了上文）。
       日志不进存档：回看只保这一局，与其余日志同一条口径。 */
    function logDialogue(name, lines) {
        const said = (lines || []).map((l) => (l[0] === "me" ? "我：" : "「" + name + "」：") + l[1]);
        if (said.length && root.GameLog) GameLog.push("📜 " + said.join(" ／ "), "info");
    }

    /* ---------- 委托换钥：小妖弄丢的铜生肖钥都押在村民手里，替他们斩妖复命才相授 ---------- */
    const QUEST_NEED = 3;
    /* 💎 复命谢礼（2026-10-18 作者拍「NPC 也能掉碎片」）：每章委托复命时村民顺手塞的碎晶。
       蓝 2 紫 1 是口味不是平衡支点——随机通道的账在 estimator 与 rules 护栏里，这只是零头；
       紫不给橙（橙保持最紧）。2026-10-21 起碎片是每张卡自己的：蓝 2 落同一张蓝卡的 2 枚，
       紫 1 落一张紫卡的 1 枚，具体是谁由 grantRandomShard 挑（优先还没有整卡的）。 */
    const NPC_GIFT = { blue: 2, purple: 1 };
    const questAccept = () => [
        ["npc", "贵客留步！俺这儿正压着一件东西——「铜生肖钥」。看守妖洞的小妖跑路时弄丢了它，捡着的辗转押到了俺手上。"],
        ["me", "正是开妖洞石封要的那把！"],
        ["npc", "急什么。妖雾这么重，钥匙给没本事的人也是白送。替俺在这界斩满 " + QUEST_NEED + " 只妖怪，回来复命，俺亲手交你。"]
    ];
    const questProgress = (left) => [
        ["npc", "还差 " + left + " 只。刀别懒，雾可不会自己散。"]
    ];
    const questReward = () => [
        ["npc", "好身手！数目俺数过了，一分不差。钥匙焐热了，拿去——石封那死物只认它。"],
        ["npc", "记着：出了这界地，香火散、钥匙也化，今儿拿到就今儿用。"]
    ];

    /* ---------- 委托一的采药变体：不想拔剑就跑腿。接单当场定形态（五五开，且本章须有 ≥3 株可采物产），
       之后只数接单后亲手采下的株数（gamemap 的 consume 记账），与斩妖变体等价换钥。
       物产名与本界量词取自 mapdata 的 PRODUCE：换一章就该换一样东西采，不是处处都叫「药草」 ---------- */
    const produce = (zid) => (root.GameMapData && root.GameMapData.produceOf(zid)) ||
        { emoji: "🌿", name: "药草", unit: "株", hint: "绿叶子边上一圈白霜的就是" };
    const herbAccept = (zid) => {
        const p = produce(zid);
        return [
            ["npc", "贵客留步！俺这儿正压着一件东西——「铜生肖钥」。看守妖洞的小妖跑路时弄丢了它，捡着的辗转押到了俺手上。"],
            ["me", "正是开妖洞石封要的那把！"],
            ["npc", "急什么。妖雾这么重，钥匙给没本事的人也是白送。俺这界山头上还散着几" + p.unit + p.name + "，替俺采满 " + QUEST_NEED + " " + p.unit + "回来复命——刀懒着不用也行，腿可得勤快。"]
        ];
    };
    const herbProgress = (zid, left) => {
        const p = produce(zid);
        return [["npc", "还差 " + left + " " + p.unit + "。低头找：" + p.hint + "。"]];
    };
    const herbReward = (zid) => {
        const p = produce(zid);
        return [
            ["npc", "好眼力！" + p.name + "俺验过了，一" + p.unit + "不缺。钥匙焐热了，拿去——石封那死物只认它。"],
            ["npc", "记着：出了这界地，香火散、钥匙也化，今儿拿到就今儿用。"]
        ];
    };

    /* 本图尚能采到的物产：实体还在场上＝没进过谁的背包 */
    function availableHerbs(zid) {
        const gm = root.GameMap;
        if (!gm || !gm.state || gm.state.zid !== zid || !gm.state.ents) return 0;
        return gm.state.ents.filter((x) => x.kind === "herb").length;
    }
    /* ---------- 🏺 委托一·埋物变体：村民只给地形，那一格要玩家自己算 ----------
       三样读数（地形那一族的话、这样的草共有几处、离村口几步）全部来自 gamemap 现算的那一枚答案格：
       这里重算一次，村民说的和地上埋的就会分家。
       题面里没有一个方位词——它给的是地形特征加实距，玩家算的是"哪一格最远"，不是"往哪边走" */
    const frame = (name) => (root.GameMapData && root.GameMapData[name]) || {};
    const fill = (tpl, vars) => String(tpl == null ? "" : tpl)
        .replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? "" : vars[k]));
    /* 步数那半句单独成段：靶会带着人走，读不到实距时整半句收掉，不留"离村口  步"这种断句 */
    const stepsClause = (info) => (info && info.steps == null ? "" : fill(frame("BEAST_ERRAND").steps, info));

    const digAccept = (info) => [
        ["npc", "贵客留步！俺这儿正压着一件东西——「铜生肖钥」。看守妖洞的小妖跑路时弄丢了它，捡着的辗转押到了俺手上。"],
        ["me", "正是开妖洞石封要的那把！"],
        ["npc", fill(frame("DIG_FRAME").ask, info)]
    ];
    const digProgress = (info) => [["npc", info ? fill(frame("DIG_FRAME").need, info)
        : "俺说的那一处还埋着：把地形再想一遍，走到跟前看土色——新得刺眼的那一格才是。"]];
    const digReward = () => [
        ["npc", "（他接过罐子掂了掂）罐耳上还挂着埋它时的草屑，就是这一只。钥匙焐热了，拿去，石封那死物只认它。"],
        ["npc", "记着：出了这界地，香火散、钥匙也化，今儿拿到就今儿用。"]
    ];

    /* ---------- 🐾 委托一·寻兽变体：村民点的是"那一只"，不是"那一种" ----------
       时机借界兽现成的蹲看（挨着站住三秒），这一支不新开按键、也不新开一套规矩；
       它只把"哪一只"钉死，交的是那一只开口的那一句 */
    const beastAccept = (info) => [
        ["npc", "贵客留步！俺这儿正压着一件东西——「铜生肖钥」。看守妖洞的小妖跑路时弄丢了它，捡着的辗转押到了俺手上。"],
        ["me", "正是开妖洞石封要的那把！"],
        ["npc", fill(frame("BEAST_ERRAND").ask, { label: info && info.label, steps: stepsClause(info) })]
    ];
    const beastProgress = (info) => [["npc", info
        ? fill(frame("BEAST_ERRAND").need, { label: info.label, steps: stepsClause(info) })
        : "俺说的那只还在这界上站着。挨着它站住别动，三秒——它开口那一句，就是你复命的凭据。"]];
    const beastReward = () => [
        ["npc", "（他把耳朵凑过来，听你复述了半句就点头）就是这一只。钥匙焐热了，拿去，石封那死物只认它。"],
        ["npc", "记着：出了这界地，香火散、钥匙也化，今儿拿到就今儿用。"]
    ];

    /* 接单那一刻定形态。四副面孔分三段硬币，两枚边界一直有人钉着用例：
       0~0.5 跑腿那一支（有草可采才落采药，否则回落斩妖）；
       0.5~0.8 寻物那一支（🏺 埋物／🐾 寻兽——谁在这一片山野里真解得开，谁才进候选池）；
       0.8 以上斩妖。
       三段都留回落：候选池空着就回斩妖，绝不开一张"没地方交"的单 */
    function pickQuestKind(zid) {
        const roll = Math.random();
        if (roll >= 0.5) {
            if (roll >= 0.8) return "kills";
            /* 寻物这一支里再分两副面孔：拿这一段的硬币值去点数候选池——
               同一片山野、同一枚硬币值必得同一个形态，用例才钉得住"哪一段硬币落哪一副" */
            const cands = findReady();
            return cands.length ? cands[Math.floor((roll - 0.5) / 0.3 * cands.length)] : "kills";
        }
        return availableHerbs(zid) >= QUEST_NEED ? "herb" : "kills";
    }
    /* 这一片山野此刻解得开哪几副：可解性全由 gamemap 那两枚闸门说了算（它们读的是真数据） */
    function findReady() {
        const gm = root.GameMap;
        const cands = [];
        if (gm && gm.digReady && gm.digReady()) cands.push("dig");
        if (gm && gm.quarryReady && gm.quarryReady()) cands.push("beast");
        return cands;
    }
    /* 交的一样东西各有自己的账本：刀数／株数／挖没挖／蹲没蹲。
       读数只许有这一处——HUD、❗ 牌子、村民开口都问这两句，别处再算一遍就是第二把尺 */
    function questNeed(ms) {
        const k = ms && ms.questKind;
        return (k === "dig" || k === "beast") ? 1 : QUEST_NEED;
    }
    function questDone(ms) {
        const k = ms && ms.questKind;
        if (k === "herb") return (ms.herbQuest || 0);
        if (k === "dig" || k === "beast") return ms.errand ? 1 : 0;
        return (ms.kills || 0);
    }

    function giveKeyReward(zid, npcName) {
        const ms = root.GAME && root.GAME.mapState && root.GAME.mapState[zid];
        if (!ms || ms.keyQuest !== 1) return;
        ms.keyQuest = 2;
        if (!ms.inv) ms.inv = { lamp: 0, key: 0 };
        ms.inv.key++;
        if (root.GameLog) GameLog.push("🗝️ 从「" + npcName + "」手中接过「铜生肖钥」：妖洞的石封只认这一口。（当前 " + ms.inv.key + " 把）", "purple", { toast: true });
        /* 💎 复命谢礼（2026-10-18「NPC 也能掉碎片」）：钥匙日志之后堆谢礼日志，先接钥匙再接碎晶。
           2026-10-21 起每张卡各一本账：日志按实得的那张卡写名，别让玩家以为蓝碎片是通用的 */
        const gifts = [];
        if (root.grantRandomShard) {
            const blue = root.grantRandomShard("blue", NPC_GIFT.blue);
            const purple = root.grantRandomShard("purple", NPC_GIFT.purple);
            if (blue) gifts.push(`【${blue.card.name}】碎片 ×${blue.count}`);
            if (purple) gifts.push(`【${purple.card.name}】碎片 ×${purple.count}`);
        }
        if (root.GameLog) GameLog.push("🧧 谢礼：「" + npcName + "」还往你手里塞了两把碎晶——"
            + (gifts.length ? gifts.join("、") : "碎片账都满了，这一份没处落") + "。", "success", { toast: true });
        if (root.GameSfx) root.GameSfx.play("quest");
        if (root.GameMap && root.GameMap.updateHud) root.GameMap.updateHud(true);
        if (root.saveGame) root.saveGame(true);
    }

    /* ---------- 委托二（路引）：领袖陨落 → 复命易路引；王被押去下一界当过所，账不清不开路 ---------- */
    const LAST_CHAPTER = 12;
    function missingLeaders(zid) {
        const enemies = (root.GAME && root.GAME.data && root.GAME.data.enemies) || [];
        const dead = (root.GAME && root.GAME.deadUniques) || [];
        return ["prince", "princess"]
            .filter((t) => enemies.some((e) => e.id === zid + "_" + t) && dead.indexOf(zid + "_" + t) === -1)
            .map((t) => (t === "prince" ? "王子" : "公主"));
    }
    const passWait = (zid) => {
        const left = missingLeaders(zid);
        return [["npc", "路引还压着：这一界的" + (left.join("与") || "领袖") + "还在位子上。先把那两位送走，再来寻我。"]];
    };
    const passDebt = (kingName) => [
        ["npc", "两位都倒了，可这张纸我不能换——上一界的" + kingName + "还押在前头的路上。你得先应付他。"],
        ["me", "他拦路？"],
        ["npc", "他等的是你。打发了他，你回来，路引当场给你。"]
    ];

    function kingNameOf(kid) {
        const enemies = (root.GAME && root.GAME.data && root.GAME.data.enemies) || [];
        const def = enemies.find((e) => e.id === kid);
        return def ? def.name : "那位王";
    }

    /* ---------- 委托一·五（亥猪修筏）：筏是破的，修筏人不看脸、只看被拆格的账 ----------
       标了几根现读 map.boatTotal（生成器摆的 raftwood 砍砸格），锯了几根数 opened 里的 carve id——
       木头不落成新物品，他收的就是锯倒那几棵树的账。修讫就是 boatQuest=2，
       与 gamemap 的 boatBroken 读同一个数，不另存一本「修没修」（本机没有区域轮次那一维）。
       这一片一棵树都没标时整条链不成立：不开空头委托。 */
    function boatLedger(zid, ms) {
        if (zid !== "pig") return null;
        const S = root.GameMap && root.GameMap.state;
        if (!S || S.zid !== "pig" || !S.map || !S.map.river || !(S.map.boatTotal > 0)) return null;
        if (ms.boatQuest === 2) return null;            /* 筏已修讫：修筏这张嘴让给路引 */
        /* id 后缀带变体号（只有护栏用例拧得动它）：拿裸 "carve" 打头去数，别片的旧账会把这一片的新筏当场「修好」 */
        const pref = "carve" + ((S.map.variant || 0) ? "#" + S.map.variant : "") + "_";
        const sawn = Math.min(S.map.boatTotal, (ms.opened || [])
            .filter((id) => typeof id === "string" && id.indexOf(pref) === 0).length);
        return { need: S.map.boatTotal, sawn };
    }
    function pickBoatTalk(zid, ms) {
        const led = boatLedger(zid, ms);
        const B = root.GameMapData && root.GameMapData.BOAT;
        if (!led || !B) return null;
        const fill = (pairs) => pairs.map((p) => [p[0], String(p[1])
            .replace("{trees}", led.need).replace("{sawn}", led.sawn)]);
        if (led.sawn >= led.need) {
            return { lines: fill([["npc", B.done]]), logTalk: true, onEnd: () => {
                ms.boatQuest = 2;
                if (root.GameMap && root.GameMap.addFx) {
                    const state = root.GameMap.state;
                    root.GameMap.addFx(state.player.x, state.player.y, "#7dd3fc",
                        (root.GameMapData.TILE || 32) * 2.4, 1000, 3);
                }
                if (root.GameSfx && root.GameSfx.play) root.GameSfx.play("fish");
                if (root.GameMap && root.GameMap.updateHud) root.GameMap.updateHud(true);
                if (root.saveGame) root.saveGame(true);
            } };
        }
        if (!ms.boatQuest) {
            return { lines: fill([["npc", B.ask]]), onEnd: () => {
                ms.boatQuest = 1; if (root.saveGame) root.saveGame(true);
            } };
        }
        return { lines: fill([["npc", B.need]]) };
    }

    /* 委托二的状态机：0 未接 → 1 已知会 → 2 已复命。终章没有下一界，只播一次「为何不再发路引」 */
    function pickPassTalk(zid, ms, def) {
        const idx = root.currentChapterIndex ? root.currentChapterIndex() : 1;
        if (idx > LAST_CHAPTER) return null;
        if (ms.passQuest === 2 || !def.pass) return null;
        if (idx === LAST_CHAPTER) {
            if (ms.passQuest) return null;
            return {
                lines: def.pass[Math.floor(Math.random() * def.pass.length)],
                logTalk: true,
                onEnd: () => { ms.passQuest = 2; if (root.saveGame) root.saveGame(true); }
            };
        }
        const wander = root.GAME && root.GAME.wanderingKing;
        if (!missingLeaders(zid).length) {
            if (wander) return { lines: passDebt(kingNameOf(wander)) };
            if (!def.report) return null;
            return {
                lines: def.report[Math.floor(Math.random() * def.report.length)],
                logTalk: true,
                onEnd: () => {
                    const to = root.GameMap && root.GameMap.advanceChapter && root.GameMap.advanceChapter();
                    if (!to) {
                        ms.passQuest = 1;
                        if (root.GameLog) GameLog.push("📜 掌柜把路引又收回去了：条件没齐。", "info", { toast: true });
                        return;
                    }
                    if (root.saveGame) root.saveGame(true);
                }
            };
        }
        if (!ms.passQuest) {
            return {
                lines: def.pass[Math.floor(Math.random() * def.pass.length)],
                onEnd: () => { ms.passQuest = 1; if (root.saveGame) root.saveGame(true); }
            };
        }
        return { lines: passWait(zid).concat(def.talks[Math.floor(Math.random() * def.talks.length)]) };
    }

    /* ---------- 🧭 罗盘匠：小地图变成道具之后唯一的来路（2026-10-28 作者拍） ----------
       他不是十二生肖村民里的任何一位：每界都在路上摆着（生成器见 mapdata 的 liyue-compass 一流），
       走近照村民那套开口，话头读完就摆一盘三局两胜的猜拳——赢了这枚罗盘整局带着、跨界不掉；
       输了／打平都不取一文，走出搭话圈再回来就能重开（沉默由 tryTalkNpc 的talkHush 那一套管）。
       罗盘到手之后他不再上路；刚赢的那一张图上他还站着，那就只闲聊，不再摆盘。 */
    const GIVER = { emoji: "🧭", name: "罗盘匠" };
    const giverView = () => ({ emoji: GIVER.emoji, name: GIVER.name });
    const compassOwned = () => !!(root.GAME && root.GAME.compass === true);
    const giverIntro = () => [
        ["npc", "留步——你脚上这双鞋，走过的路一转身就看不见了，对吧？"],
        ["me", "山雾压得这么低，不散才怪。"],
        ["npc", "正常。我这一枚罗盘专治这个：走过的路、见着的水，全记在角上那一小张图上，雾散雾聚都不丢。"],
        ["me", "怎么卖？"],
        ["npc", "这山里钱不值钱。老规矩——猜拳，三局两胜。你赢了，罗盘归你，整局带着、跨界也不掉；输了不取你一文，走出三步再回来，我还摆着盘。"]
    ];
    const giverRetry = () => [
        ["npc", "回来啦？盘我还摆着——三局两胜，赢了罗盘就是你的。"],
        ["me", "这回手气该转了。"],
        ["npc", "嘴硬的人手气一般不差。来。"]
    ];
    const giverOwned = () => [
        ["npc", "怎么，罗盘用着不顺手？"],
        ["me", "顺手得很，就是路过看看你。"],
        ["npc", "那就好。角上会画出你走过的路、见着的水。想去哪儿，还是得你抬脚。"]
    ];
    /* 这一盘由 battle.js 的 openGamble 摆（全项目只有那一副弹窗）：三局两胜、平局不记分。
       赢＝落 GAME.compass 并当场存档；输／平只进日志——不扣东西，也不许在心里记成「白来一趟」 */
    function inviteCompassGamble() {
        if (!root.openGamble) return;
        const ok = root.openGamble({
            kind: "giver",
            title: "🧭 罗盘匠：三局两胜，罗盘归赢家",
            ask: "🧭 罗盘匠把罗盘倒扣在棋盘边上：「石头、剪刀、布，三局两胜。赢了我双手奉上。」",
            stake: "赌注：赢——这枚 🧭 罗盘归你，整局带着，跨界也不掉；输——分文不取，走出三步再回来就能重开。平局不记分。",
            bestOf: 3,
            onAnswer: answerCompassGamble
        });
        if (!ok && root.GameLog) GameLog.push("🧭 罗盘匠把罗盘又揣了回去——这一手改日再猜。", "info");
    }
    function answerCompassGamble(verdict) {
        if (verdict > 0) {
            if (root.GAME) root.GAME.compass = true;
            if (root.GameMap && root.GameMap.updateHud) root.GameMap.updateHud(true);
            if (root.saveGame) root.saveGame(true);
            if (root.GameSfx) root.GameSfx.play("quest");
            if (root.GameLog) GameLog.push("🧭 三局两胜，你赢了。罗盘匠把罗盘塞进你手里：「收着。往后角上那张图，就是你自己走过的路了。」", "info", { toast: true });
            return;
        }
        if (root.GameLog) GameLog.push(verdict < 0
            ? "🧭 罗盘匠收起罗盘，笑得眼角全是褶子：「手气差了点。走出三步再回来，我这盘还摆着。」"
            : "🧭 五手打平，罗盘匠把盘一推：「平局不作数。你再来，我还陪你。」", "info", { toast: true });
    }
    function openCompass(e, onClose) {
        if (st) return false;
        const owned = compassOwned();
        const lines = owned ? giverOwned() : (e && e.giverSeen) ? giverRetry() : giverIntro();
        if (!owned && e) e.giverSeen = true;
        ensureBox();
        st = {
            lines, i: 0, onClose,
            onEnd: owned ? null : inviteCompassGamble,
            npcName: GIVER.name, npcEmoji: (e && e.emoji) || GIVER.emoji, logTalk: false
        };
        box.classList.add("show");
        place();
        showLine();
        return true;
    }

    function open(e, onClose) {
        if (st) return false;
        if (e && e.giver === "compass") return openCompass(e, onClose);
        const zid = (root.GameMap && root.GameMap.state && root.GameMap.state.zid) || (e && e.zid);
        const def = NPCS[zid];
        if (!def) return false;
        let lines = def.talks[Math.floor(Math.random() * def.talks.length)];
        let onEnd = null, logTalk = false;
        const ms = root.GAME && root.GAME.mapState && root.GAME.mapState[zid];
        if (ms) {
            const gm = root.GameMap;
            const q = ms.keyQuest || 0;
            if (!q) {
                const kind = pickQuestKind(zid);
                /* 那句话的读数必须在落笔之前取：埋物要读的是"还没埋时现算的那一枚"，
                   先钉后读会读到刚钉上的自己（同一枚答案，但用例钉不住"村民说的是哪一格"） */
                const info = kind === "dig" && gm.buriedInfo ? gm.buriedInfo()
                    : kind === "beast" && gm.quarryInfo ? gm.quarryInfo() : null;
                lines = kind === "herb" ? herbAccept(zid)
                    : kind === "dig" ? digAccept(info)
                    : kind === "beast" ? beastAccept(info) : questAccept();
                onEnd = () => {
                    ms.keyQuest = 1; ms.questKind = kind;
                    /* 话一出口就钉死：🏺 把答案格写进存档那本 bonus 账，🐾 把靶钉在那只兽身上。
                       此后放火烧草、架船开路、重进本界都不许让村民改口 */
                    if (kind === "dig" && gm.placeBuried) gm.placeBuried();
                    if (kind === "beast" && gm.markQuarry) gm.markQuarry();
                    if (root.saveGame) root.saveGame(true);
                };
            } else if (q === 1 && questDone(ms) >= questNeed(ms)) {
                lines = ms.questKind === "herb" ? herbReward(zid)
                    : ms.questKind === "dig" ? digReward()
                    : ms.questKind === "beast" ? beastReward() : questReward();
                logTalk = true;
                onEnd = () => giveKeyReward(zid, def.name);
            } else if (q === 1) {
                const need = questNeed(ms);
                const left = need - Math.min(questDone(ms), need);
                const k = ms.questKind;
                lines = (k === "herb" ? herbProgress(zid, left)
                    : k === "dig" ? digProgress(gm && gm.buriedInfo ? gm.buriedInfo() : null)
                    : k === "beast" ? beastProgress(gm && gm.quarryInfo ? gm.quarryInfo() : null)
                    : questProgress(left)).concat(lines);
            } else {
                /* 委托一结清之后：猪界先排修筏（这一界独有的账），再轮到路引——
                   一个村民一次只压一件事，玩家才不会分不清该找谁 */
                const boat = pickBoatTalk(zid, ms);
                if (boat) { lines = boat.lines; onEnd = boat.onEnd; logTalk = !!boat.logTalk; }
                else {
                    const pass = pickPassTalk(zid, ms, def);
                    if (pass) { lines = pass.lines; onEnd = pass.onEnd; logTalk = !!pass.logTalk; }
                }
            }
        }
        ensureBox();
        st = { lines, i: 0, onEnd, onClose, npcName: def.name, npcEmoji: (e && e.emoji) || "🙂", logTalk };
        box.classList.add("show");
        place();
        showLine();
        return true;
    }

    function isTalking() { return !!st; }

    root.addEventListener("keydown", (e) => {
        if (!st) return;
        if (e.code === "Space" || e.code === "Enter" || e.code === "KeyE") {
            e.preventDefault(); e.stopPropagation();
            advance();
        } else if (e.code === "Escape") {
            stopTimer(); close(false);
        }
    }, true);

    root.GameNpcTalk = {
        NPCS,
        QUEST_NEED,
        /* 四副面孔共用的两枚读数：HUD 与 ❗ 牌子只许问这两句，别处再算一遍就是第二把尺 */
        questNeed, questDone,
        nameOf: (zid) => (NPCS[zid] ? NPCS[zid].name : "生肖村民"),
        /* 🧭 罗盘匠的脸与名：gamemap 的 entView 只许问这一句，别处再抄一份就是第二套名字 */
        giverView,
        open, isTalking
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
