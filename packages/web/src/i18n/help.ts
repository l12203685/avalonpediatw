/**
 * 說明區的長說明（namespace `help`）。站長 2026-12-12：「我們追求精簡就好 有問題的或是需要說明的 看不懂的 可以另外
 * 全部存到一區」（#553）：畫面上只留一句，算法、門檻、例外都寫在這裡。
 *
 * 每一條的 key 就是說明頁的錨點 id：InfoTip／StatTable 的 help、HelpLink 的 anchor 用它跳過來並展開。
 *  - topics：說明頁「統計名詞與算法」裡的條目（StatTermsHelp）；門檻數字從程式的常數帶進來，不寫死。
 *  - faq：說明頁上半部的問答（HelpPage）。
 */
import { registerNamespaceBundles } from './index';

export const HELP_NS = 'help';

const zhTW = {
  topicsTitle: '各張表和圖怎麼看',
  topics: {
    'help-outcomes': {
      title: '三種結局與刺殺結果的算法',
      body: [
        '一局有三種結局。三紅：三個任務失敗，紅方贏。三藍死：藍方做完三個任務，但梅林被刺中，紅方贏。三藍活：藍方做完三個任務，梅林也沒被刺中，藍方贏。',
        '任務結果＝三紅佔全部局的比例。刺殺結果＝打到三藍的局裡，梅林被刺中的比例；三紅的局沒有刺殺，不算。遊戲結果＝紅方最後贏的比例，也就是三紅加三藍死。',
        '表旁的 ⓘ 會寫從哪一方看。「從紅方看」的表，每一列都是紅方的比例，藍方＝100% 減同一格，樣本數一樣；湖中女神的持湖角色、被湖角色也是，梅林那一列一樣看紅方。「自己陣營的勝率」的表，紅方的格子看紅方贏，藍方的格子看藍方贏（任務結果看三藍，刺殺和遊戲結果看三藍活）。刺殺的座位表兩欄都是刺中率。',
        '樣本數就是分母：任務結果和遊戲結果是這一組的全部局，刺殺結果只有打到三藍的局。樣本不夠的格子會變淡，先當參考。',
      ],
    },
    'help-fourth-mission': {
      title: '第 4 個任務要兩張失敗票，表上怎麼算？',
      body: [
        '7 人以上的局，第 4 個任務要兩張失敗票才算失敗，其他任務一張就失敗。所以第 4 個任務只開出一張失敗票時，任務還是成功。',
        '隊上剛好一個紅方的第 4 局一定成功，所以投它贊成或反對都不算對錯，表上寫「中性」。只看「隊上有沒有紅方」的數字，例如「異常票」和「有紅方的隊反對率」，還是把這種隊算成有紅方。',
        '「任務結果 → 三種結局」那張表只分有沒有失敗票，所以第 4 個任務寫「0 張失敗票／有失敗票」，最上面那句結論也不算它。第 5 個任務的結果直接決定三紅或三藍，所以不列。',
      ],
    },
    'help-decisive': {
      title: '決定性票怎麼算？',
      body: [
        '把這一票翻過來，提議過不過就會不一樣：剛好 6 票贊成過關時的贊成，或剛好 5 票贊成沒過時的反對。大家同時翻牌，投的時候不會知道自己這票是不是決定性票。只算藍方在第 1～4 次提議的票；第 5 次強制出發，不算。',
        '投對＝放行全好的隊，或擋下會失敗的隊。全好＝沒有紅方（莫德雷德也算紅方）；會失敗＝第 4 局有兩個以上紅方，其他局有一個以上。第 4 局剛好一個紅方算中性，不列入正確率。',
        '八格＝在不在隊上 × 投贊成或反對 × 投對或投錯。場內黑（內黑）和場外白（外白）跟一般習慣相反，最能看出判斷，所以加了底色。「關鍵外白」「關鍵內黑」是另一種算法，看「異常票」那一條。',
        '範圍「兩紅之後」＝紅方剛好贏了兩個任務，這時每個人手上的資訊最多；「第 3～5 局」＝不管比分。第 1～2 局不排名：那時一律投反對就會比平均準。',
        '名次用調整後的正確率：票越少，越往全體平均靠（100 張時留下自己 {{keep100}}% 的差距，{{decisiveMin}} 張時 {{keepMin}}%）。沒有篩選時預設至少 {{decisiveMin}} 張、有篩選時 {{decisiveMinFiltered}} 張（中性票不算），是為了把大部分的票算進來，不是因為 {{decisiveMin}} 張就準。',
        '個人名次多半是運氣：把每個人的局隨機分成兩半互相比，{{decisiveMin}} 張以上的常客，兩半的正確率對不起來。分組表的「全部投票」把每一張藍方票都算進去，對錯的算法一樣，數字穩得多。',
        '有時候一律贊成、一律反對，或照習慣投（在隊上贊成、不在隊上反對），不一定比全體差。遇到這種範圍，ⓘ 裡會寫出來，名次要保守看。',
        '依角色看有三種：對率＝每個角色投對多少。份額＝每一格的票是誰投的；忠臣有四位，本來就佔三分之二的投票機會，要跟「投票機會」那一列比。每次機會＝一位藍方玩家在一次提議投出這種票的機率，人數不同的角色也能直接比。',
        '梅林看得到莫德雷德以外的紅方，所以比較準；隊上只有莫德雷德是紅方時，他也看不出來。投得太準，也可能讓刺客認出他。',
        '票數和結果對不上的提議是紀錄有錯，不算。沒寫名字的座位只算進全體和角色，不算個人。',
      ],
    },
    'help-groups': {
      title: '強者／新手、高端／歡樂怎麼分？',
      body: [
        'PR＝那一局開打前，他的 Elo 贏過百分之幾的老玩家（生涯滿 {{prGames}} 場的人）。每天用全部的局算好，不隨篩選改變。預設 {{prHi}} 以上是強者、不到 {{prLo}} 是新手，中間是一般人。',
        'S＝10 個座位開打前 PR 的平均；生涯未滿 {{prGames}} 場或沒寫名字的座位，最高只算 {{prCap}}。預設 {{sHi}} 以上是高端桌、不到 {{sLo}} 是歡樂桌，中間是普通桌，跟「陣容強度」用的分界一樣。',
        '九宮格的列是玩家、欄是桌。大字是比率，小字是樣本數和人數；同一個人在不同時期可能落在不同組。樣本不到 {{cellMin}} 的格子變淡；樣本數就是這個指標的分母，例如「外白率（全好的隊）」是全好的隊上的場外票數。',
        '底色跟右下角的全體比：偏黃＝比較高，偏藍＝比較低，差 {{shadeFull}} 個百分點以上最深。樣本少的格子先往全體拉近再比，才不會因為運氣就最深。',
        '「沒有 PR」是開打時生涯未滿 {{prGames}} 場、沒寫名字，或那一局沒評分的座位，只算在合計，不在格子裡。每個人的前 {{prGames}} 場都在這裡，不是另一群人。',
        '為什麼要合起來看？一位玩家在每一格常常只有幾次，合成一組數字才穩。不過 PR 有一部分來自勝負，所以這裡說的是「強的人這樣做」，不能證明這樣做會變強。',
        '四個切點都能改。改了只影響怎麼分組，不改任何人的數字；會記在這個瀏覽器裡，也會寫進分享連結。打開別人的連結時先用他的切點，只有這一次，不會蓋掉你的。',
      ],
    },
    'help-offteam': {
      title: '外白率、外黑率怎麼看？',
      body: [
        '只看藍方不在隊上時投的票，第 1～4 次提議。外白率＝投贊成的比例，外黑率＝投反對的比例，加起來是 100%。',
        '壞隊多的時候外白率自然就低，所以再照隊伍拆開：全好（沒有紅方）、會失敗（第 4 局兩個以上紅方，其他局一個以上）、第 4 局單紅（一張失敗票不會讓任務失敗，投哪邊都不算對錯）。',
        '外白對率＝投贊成的票裡，隊伍真的全好的比例。外黑對率＝投反對的票裡，隊伍真的會失敗的比例。兩個都不算第 4 局單紅，跟八格的「場外白」「場外黑」對率是同一個數字。',
        '選「決定性票」時只剩差一票的提議，外白率主要反映提議剛好過還是剛好沒過，不太是投票習慣；看習慣請選「全部投票」。',
      ],
    },
    'help-abnormal': {
      title: '異常票、關鍵外白、關鍵內黑怎麼算？',
      body: [
        '一般人在隊上會投贊成、不在隊上會投反對，反過來投的就是異常票：內黑＝在隊上卻投反對，外白＝不在隊上卻投贊成。只算藍方在第 1～4 次提議的票。',
        '內黑率＝內黑 ÷ 在隊上的票；內黑正確率＝內黑裡，隊上真的有紅方的比例。外白率＝外白 ÷ 不在隊上的票；外白正確率＝外白裡，隊伍真的全好的比例。',
        '關鍵外白（第六顆白）＝隊伍在第 1～4 次就出任務，而他在隊外投贊成；不管總共幾張贊成，每一張都算。例如 7 張贊成裡有 3 張來自隊外，一張是紅方、兩張是藍方，那兩張藍方的票都是關鍵外白。',
        '關鍵內黑（第五顆黑）＝剛好 5 張贊成、差一張就出任務，而他在隊上投反對；每一張都算。',
        '關鍵率的分母是機會：關鍵外白看「提前出任務的提議」裡不在隊上的藍方票，關鍵內黑看「剛好 5 張贊成的提議」裡在隊上的藍方票。',
        '對錯照賽後的真實身分算。隊上有一個紅方就是有紅：莫德雷德也算，第 4 局只有一個紅方也算。',
        '情境照提議當下的比分（藍:紅）分。兩紅之後＝第三局 0:2、第四局 1:2、第五局 2:2 合起來；第三局另外列 1:1。第三局 2:0 和第四局 2:1 不算。',
        '跟「決定性票」不一樣：決定性票是翻過來結果就會改變的票。隊伍拿 7 張贊成過關時，隊外的贊成是關鍵外白，但不是決定性票。',
        '票數和結果對不上的提議不算，例如剛好 5 張贊成卻出了任務；幾乎都是只記了隊上的票，隊外的沒記。',
        '玩家雷達上自己的數字，後面跟著對照組的同一個數字：對照組不含自己的票，每一張票照當局的 PR 分組；自己的分母不到 {{playerMin}} 張就變淡。分情境、分組和「關鍵」的版本在數據分析 › 派隊與投票 ›「決定性票／關鍵外白內黑」的「異常票（內黑／外白）」。',
      ],
    },
    'help-two-red': {
      title: '兩紅之後的派隊怎麼算？',
      body: [
        '只看紅方剛好贏了兩個任務時，藍方隊長（梅林、派西維爾、忠臣）派出的隊：第 3 局（前兩局都紅）、第 4 局（兩紅一藍）、第 5 局（二比二）。',
        '全好＝沒有紅方。拇指＝梅林看得到的紅方（刺客、莫甘娜、奧伯倫）。第 3、5 局分三類：全好、沒有拇指但派到莫德雷德、至少一根拇指。第 4 局兩張失敗才紅，所以分四類：全好、只有莫德雷德、只含一拇指、兩個以上紅方（莫德雷德也算）。每一列加起來是 100%，四捨五入可能差 1。',
        '列是那一局的第幾次提議，「尾派」是第 5 次、強制出發。大字是比率，小字是次數。次數不到 {{twoRedMin}} 的變淡：只有 4 次時，差一次就差 25 個百分點。',
        '玩家雷達那張表，格子下面的小字是對照組：同一組的其他隊長（不含自己），或全體。你屬於哪一組，看篩選範圍內最近一局開打前的 PR；每次提議照那一局的 PR 分組。',
        '推不出隊長、或提議紀錄有缺的局，整局不算。資料只有 10 人局。',
        '各組的完整數字在數據分析 › 派隊與投票 › 兩紅之後的派隊。',
      ],
    },
    'help-discovery': {
      title: '「自動發現」怎麼挑？',
      body: [
        '電腦用各種分法（座位、角色、年份、桌的強度、局勢……）把資料拆成兩組，再比每一個數字：結果、派隊、投票、任務、湖、失誤。數值的分法比最高和最低的三分之一；強者直接比新手，高端桌直接比歡樂桌；其他的比「這一類」和「其他」。',
        '每組至少要 {{findUnits}} 個樣本，所以篩選得越窄，列出來的越少。一次比的項目很多，光靠運氣也會冒出一些差距，所以標準訂得比較嚴：列出來的項目裡，大約最多 {{findFdr}}% 是碰巧。差得越明顯排越前面。',
        '規則和局勢本來就會造成的差距（例如第幾局、比分）預設不列，可以打開。定義上一定相關的不比，例如「隊長是紅方」和「隊上有紅方」。',
        '兩紅之後的派隊、決定性票和全部投票只看第 3～5 局。同一個人會投很多票，所以另外要求每組至少 {{findGames}} 局、{{findPlayers}} 位有寫名字的玩家。',
        '「可能的策略」只是假設，寫的是一組人，不是某一位玩家。差距不到 {{strategyMin}} 個百分點、在同一個角色裡比就沒差，或沒辦法在同一個角色裡比的，不會寫。',
        '這些都是相關，不是因果。強的玩家常常一起打，所以有些差距其實來自整桌的強度；卡片會標出哪些跟桌的強度高度相關。',
      ],
    },
    'help-trends': {
      title: 'Elo 走勢、理論勝率走勢怎麼看？',
      body: [
        'Elo 走勢：線＝每個出賽日結束時的 Elo，淺色帶＝估計誤差（±1σ），灰色虛線＝平均老手（{{eloBase}}）。最後一段虛線是他沒出賽的期間：別人的局也會讓他目前的 Elo 稍微移動。',
        '理論勝率走勢：每個出賽日的點只用到那天為止的局，算法跟排行榜一樣；場數不夠時用來補的全體勝率，也只算到那天。最後一段細虛線是他沒出賽的期間：別人的局會讓全體勝率變動，他目前的值也跟著移動。',
        '其他虛線＝場數還沒滿：角色理論要各角色近 {{special}} 場、忠臣近 {{loyal}} 場；位置理論要生涯 {{position}} 場；整體理論要生涯 {{overall}} 場，沒滿時排行榜不列。',
      ],
    },
    'help-strength-river': {
      title: '陣容強度的走勢圖怎麼看？',
      body: [
        '每一點把前後各 {{riverHalf}} 局合起來看（共 {{riverSpan}} 局），畫出那段時間典型的一桌：淺色帶是桌上最低到最高的人，深色帶是中間一半的座位，白線是中位數，黃虛線是平均。',
        '下面的細條是同一段時間三種結局的比例。',
        '選 PR 時，黃虛線就是 S（10 個座位的平均 PR）。生涯未滿 {{prGames}} 場的玩家，PR 最高只算 {{prCap}}。',
      ],
    },
    'help-strength-tables': {
      title: '陣容強度的表和圖怎麼看？',
      body: [
        'S＝桌上 10 人開打前 PR 的平均。PR 是在生涯滿 {{prGames}} 場的玩家裡排的百分等級；未滿的玩家最高只算 {{prCap}}。',
        '分層的表：三種結局各佔這一層的幾成；不到 {{tierMin}} 局的格子變淡。',
        '由弱到強的圖：依 S 由低到高把局分成 8 箱、每箱局數差不多。點是那一箱的比例，色帶是誤差範圍（95% 信賴區間，Wilson），虛線是全部局。色帶跟虛線重疊很多＝這個強度跟平均看不出差別。',
        '每半年的格子：每格先往全部局的比率拉 {{heatPrior}} 局的份量，局數少的格子會接近整體，不會因為幾局就很極端。顏色越深＝差越多而且局數越多；滑過看原始比率。',
        '分組比較的表：小字是跟「全部」的差，綠＝高、紅＝低，比率差 {{comparePp}} 個百分點以上才上色。n 是分母（局、提議、票或湖的次數），不到 {{compareMin}} 的格子變淡。沒有陣容強度、或需要的角色沒寫名字的局分不進任何一組，不算。滑過指標名稱看定義。',
      ],
    },
    'help-filter': {
      title: '篩選和合併計算會改變什麼？',
      body: [
        '合併最先算：合併之後，每個區塊都把這些人當成同一位玩家。條件裡打原本的名字，也找得到合併後的人。自己設定合併的人，不會再被併進散客。',
        '同一局裡有好幾位散客時，場數和勝率照座位算（一局兩位散客算兩場），默契每局只算一次。',
        '默契表收錄出賽最多的常客，五張都從同一份牌譜算。篩選時只列三結果配對；另外四張表（同隊贏、同隊輸、我贏時他也贏、默契淨值）算的是全部對局，不跟著篩選，所以先藏起來。',
        'Elo 照對局的先後順序算，不隨篩選改變。',
      ],
    },
    'help-period-rules': {
      title: '選了日期，上榜門檻怎麼變？',
      body: [
        '選一段日期時，排行只看那段期間，門檻自動放寬：不看近期有沒有出賽，也不要求每個角色都打滿。',
        '最低場數＝那段期間每人場數的中位數，不會比原本的門檻高。各角色的場數和刺殺次數大約是它的 {{periodRole}}%、忠臣 {{periodLoyal}}%，再少也要一次。只查一天時，大概就是那晚每人打的場數。',
        '按「調整」可以改成自己要的條件。',
      ],
    },
    'help-crosstab': {
      title: '1-1 派法交叉表怎麼看？',
      body: [
        '忠臣坐 1家，第 1 局第一次派 3 個人。列＝派不派自己、派了幾個 2～4家；欄＝派了幾個 6～9家；剩下的位子就是 5家和 0家。四張表分別是 5家、0家各是藍方或紅方。',
        '每一格從上到下：藍方做完三個任務的比例、藍方最後贏的比例（粗體）、局數。底色跟標題旁的「預設」比：藍底＝高 {{crosstabPp}} 個百分點以上，紅底＝低 {{crosstabPp}} 個百分點以上。淡色的格子不到 {{crosstabMin}} 局，不能比。',
        '自我對打：從 120 種三人隊隨機挑一種，跟同一手牌照原本派法打的那一局比。「對預設」是藍方最後贏的比例差多少（± 是 95% 誤差）；只量到差距，沒有推論原因。',
        '真人局：牌譜總庫裡可以用的局。每格的局數少，滑鼠移到格子上看 95% 區間。',
      ],
    },
    'help-playstyle': {
      title: '對戰風格怎麼算？',
      body: [
        '第 3 局後＝第 3～5 局。第 5 次提議強制出發、沒有投票，不算。每項至少 {{votingMin}} 票才顯示。',
        '標「忠臣」的那一項只算他當忠臣的局，不含梅林和派西維爾；標「紅方」的那一項只算他當紅方的局；看隊上有沒有紅方的那四項，他當每個角色的局都算。PR＝這項數字比百分之幾的玩家高。',
        '隊伍有沒有紅方用賽後的真實身分算，所以看的是投票習慣，不是他當時知道多少，也不是實力排名。',
        '同隊重提比＝輪到他當隊長時，把同一局前一次提議的隊原封不動再派一次的比例。這一項和刺客常刺的座位是較早算好的，不會每天更新。',
      ],
    },
    'help-knight-radar': {
      title: 'AI騎士的雷達怎麼算？',
      body: [
        '八項跟真人的雷達一樣，數字來自擂台排行榜，沒有另外跑模擬。算不出來或樣本不夠的不畫，也不會畫成零；每一列的小字是用了幾局。',
        '白線＝真人玩家全體，不算場數很少的散客。擂台是 1 位騎士加 9 位百科AI，不是真人局，所以只能大致比。',
        '擂台記了最後誰贏，還有騎士自己當刺客時有沒有刺中梅林；沒有記任務結果，也沒有記他當藍方時梅林有沒有被刺中，所以「藍方梅林存活率」和「任務勝率」還畫不出來。',
        '最終勝率＝當紅方和當藍方的局合起來算。角色理論＝七個角色在擂台的勝率，照 10 人局抽到的機率加起來（忠臣 4/10，其他各 1/10）。位置理論＝十個座位的勝率平均。刺中率只算他當刺客的局。經驗＝局數 ÷ 10，最多 100，不是勝率。',
      ],
    },
    'help-arena-snapshot': {
      title: '擂台的研究快照怎麼看？',
      body: [
        '這是 {{asOf}} 算好的一次研究，不會跟著擂台更新。10 位百科AI 把 {{botGames}} 種角色配置各打一局；真人的 {{humanGames}} 局是另一份樣本，只能對照，不能說明原因。',
        '梅林座位表：梅林坐在那個位子時，紅方最後贏的比例。真人每個座位只有兩百多局，誤差大約 ±6 個百分點。',
        '固定開局：第一局前 3 次派隊照固定的隊走，每一條跟原本的打法比 {{openingGames}} 種相同的配置。數字是藍方勝率差幾個百分點，負的代表藍方更難贏，誤差大約 ±0.8。只在機器人之間試過，真人不一定一樣。',
      ],
    },
  },
  faq: {
    'help-concept-cards': {
      title: '百科的觀念卡怎麼看？',
      body: [
        '每張卡把百科文章裡的一個觀念縮成三句：什麼情境、觀念是什麼、怎麼用。右上角是文章替這句話標的證據類型；按「讀這一節」看完整的文章。群組每天早上的「阿瓦隆百科小觀念」也是從這裡挑的。',
      ],
    },
    'help-ai-history': {
      title: 'AI騎士 優化歷程的數字怎麼看？',
      body: [
        '從 10/28 起一回合一回合改，藍方、紅方都有。每個改法先在機器人互打裡量，多半是勝率確定變好或判斷更像真人強者才改成預設，少數是修掉明顯不合理的打法；量過沒採用的不列，有採用的回合裡也有很多這種候選。',
        '各回合的勝率、任務三藍和差值都是全機器人局（10 人局，藍紅雙方都是當時的預設）。差值是「這個改法 − 當時的預設」：有 95% 區間的寫在方括號裡，只有各組種子點估計的寫成「+1.2／+0.8（2 組）」。',
        '真人列跟數據分析「陣容強度」同一份資料、同一個算法：AI騎士 局不算，只算有陣容強度 S 的局。S＝桌上 10 人開打前 PR 的平均；高端桌的切點跟著數據分析「分組」的 S 上切點，高強度的範圍寫在那一列。',
        '走勢圖：第 32、33 回合是刻意的取捨，讀人改照真人強者、投票照嚴格的貝氏準則，機器人互打的勝率先掉，換到判斷更準，之後從玩法上拿回來。第 26 回合的任務三藍衝到 70%，第 27 回合紅方改照強者比例藏牌後降到 58.1%。各回合的局數與種子不同。',
        '分角色：每個改動只算進主要改的那一格：單一角色、「讀法（藍方全體）」或「整包」。加總是各改動當時對當時預設量的點估計相加，對手也一直在變。',
      ],
    },
    'help-claims': {
      title: '三種認領差在哪？',
      body: [
        '我的騎士「這個 ID 是我」：把帳號連到你在牌譜上的玩家 ID，就能看自己的 AI騎士。要先登入，訪客不行；沒有爭議就立刻生效，有爭議的由站長確認。',
        '牌譜紀錄的「ID 認領」：你用過好幾個 ID，想把戰績併到同一個。不用登入；申請會公開貼到 LINE 和 DC，站長核准後，下一次每日更新生效。',
        '個人頁的「申請綁定舊戰績」：把這個網站以前的對局算到你現在的帳號。要先登入，站長審核後才生效，可能只核准一部分。',
      ],
    },
  },
};

const en: typeof zhTW = {
  topicsTitle: 'How to read each table and chart',
  topics: {
    'help-outcomes': {
      title: 'The three endings, and how assassination results are counted',
      body: [
        'A game ends in one of three ways. 3-Red: three missions fail and Red wins. 3-Blue, Merlin killed: Blue completes three missions but Merlin is assassinated, so Red wins. 3-Blue, Merlin alive: Blue completes three missions, Merlin survives and Blue wins.',
        'Mission result = share of all games that end 3-Red. Assassination result = how often Merlin is killed in games that reach 3-Blue; 3-Red games have no assassination and are left out. Game result = how often Red wins in the end, i.e. 3-Red plus 3-Blue with Merlin killed.',
        'The ⓘ next to each table says whose side it is read from. "From Red\'s side": every row is Red\'s share, and Blue = 100% minus the same cell, with the same sample. The Lady of the Lake tables by holder and by target role work this way too, including the Merlin row. "That side\'s own win rate": cells for Red show Red wins, cells for Blue show Blue wins (3-Blue for missions, Merlin alive for the assassination and the game). Both columns of the assassination seat table are hit rates.',
        'The sample size is the denominator: every game in the group for mission and game results, only 3-Blue games for assassination. Cells with too few games are dimmed; treat them as a hint.',
      ],
    },
    'help-fourth-mission': {
      title: 'Mission 4 needs two fail cards: how do the tables count it?',
      body: [
        'With 7 or more players, mission 4 fails only on two fail cards; every other mission fails on one. So a mission 4 with a single fail card still succeeds.',
        'A mission-4 team with exactly one Red always succeeds, so approving or rejecting it is neither right nor wrong and tables call it "neutral". Numbers that only ask whether the team has a Red, such as "Unusual votes" and the reject rate on teams with a Red, still count it as having one.',
        'The table "Mission result → three endings" only separates missions with and without fail cards. Mission 4 therefore reads "0 fail cards / some fail cards" and is left out of the one-line summary. Mission 5 is not listed because its result decides 3-Red or 3-Blue by itself.',
      ],
    },
    'help-decisive': {
      title: 'How are decisive votes counted?',
      body: [
        'Flip this one vote and the proposal would have gone the other way: an approval when it passed with exactly 6, or a rejection when it failed with exactly 5. Votes are revealed together, so nobody knows in advance that theirs is decisive. Only blue votes on proposals 1–4 count; the 5th is forced and is left out.',
        'Right = letting an all-good team go, or stopping a team that would fail. All-good = no Red (Mordred is a Red). Would fail = two or more Reds in mission 4, one or more in any other mission. A mission-4 team with exactly one Red is neutral and is left out of the accuracy.',
        'Eight cells = on or off the team × approve or reject × right or wrong. On-team rejects and off-team approves go against habit and show judgement best, so they are shaded. "Key outside approve" and "key inside reject" are counted differently; see "Unusual votes".',
        'The scope "After red\'s 2 wins" = Red has won exactly two missions, when everyone knows the most; "Missions 3–5" = any score. Missions 1–2 are not ranked: always rejecting beats the average there.',
        'Ranks use the adjusted accuracy: the fewer the votes, the closer it is pulled to everyone\'s average (100 votes keep {{keep100}}% of a player\'s own gap, {{decisiveMin}} votes {{keepMin}}%). The default minimum is {{decisiveMin}} votes without a filter and {{decisiveMinFiltered}} with one (neutral votes left out). It is set to include most of the votes, not because {{decisiveMin}} votes are reliable.',
        'Individual ranks are mostly luck: split each player\'s games into two random halves, and the two accuracies of regulars with {{decisiveMin}}+ votes do not agree. "All votes" in the group table counts every blue vote with the same right/wrong rule and is much steadier.',
        'Sometimes always approving, always rejecting or voting by habit (approve on the team, reject off it) does no worse than everyone. When that is the case for the current scope, the ⓘ says so; read the ranks with caution.',
        'By role there are three views. Accuracy = how often each role was right. Share = who cast each cell\'s votes; there are four Loyal Servants with two thirds of the voting chances, so compare with the "Voting chances" row. Per chance = how likely one blue player is to cast this vote on one proposal, comparable across roles.',
        'Merlin sees every Red except Mordred, so he is more accurate. When Mordred is the only Red on the team, he cannot tell either. Voting too accurately can also give Merlin away to the Assassin.',
        'Proposals whose votes contradict the result are recording errors and are not counted. Seats without a name count only in the totals and by role, not for individuals.',
      ],
    },
    'help-groups': {
      title: 'How are the groups split (strong / newer, high-end / casual)?',
      body: [
        'PR = the share of experienced players ({{prGames}}+ career games) whose Elo was below theirs just before that game. It is worked out daily on all games and does not change with the filter. By default {{prHi}} and up is strong, below {{prLo}} is newer, and regular is in between.',
        'S = the average pre-game PR of the 10 seats; a seat with under {{prGames}} career games or without a name counts at most {{prCap}}. By default {{sHi}} and up is a high-end table, below {{sLo}} is casual, and normal is in between: the same boundaries as Lineup strength.',
        'In the grid, rows are players and columns are tables. The large figure is the share; the small ones are the sample size and the number of players. One player can fall in different groups at different times. Cells with fewer than {{cellMin}} are dimmed; the sample size is the denominator of the chosen measure, e.g. for "Approve rate (all-good teams)" the off-team votes on all-good teams.',
        'The background compares each cell with everyone (bottom-right corner): yellow = higher, blue = lower, darkest at {{shadeFull}} or more percentage points. Small samples are first pulled toward the overall rate, so luck alone cannot make a cell darkest.',
        '"No PR" means the seat\'s player had under {{prGames}} career games at the time, the seat has no name, or the game is unrated. These only count in the totals, not in the grid. Everyone\'s first {{prGames}} games land here, so it is not a separate group of people.',
        'Why pool players? One player often has only a few per cell, while a group\'s numbers are steady. But PR partly comes from winning, so this shows what stronger players do; it does not prove that doing it makes you stronger.',
        'All four cut points can be changed. That only changes the grouping, never anyone\'s numbers. They are remembered in this browser and written into share links. Opening someone else\'s link uses their cut points for that visit only and keeps yours.',
      ],
    },
    'help-offteam': {
      title: 'How do I read off-team approve and reject rates?',
      body: [
        'Only blue votes cast from off the team, on proposals 1–4. Approve rate = share of approvals, reject rate = share of rejections; together they are 100%.',
        'Approvals are naturally rare when many teams are bad, so the rate is also split by team: all-good (no Red), failing (two or more Reds in mission 4, one or more in other missions) and mission 4 with one Red (a single fail card does not fail the mission, so neither vote is right or wrong).',
        'Approve accuracy = how often an approved team really was all-good. Reject accuracy = how often a rejected team really would fail. Mission-4 one-Red teams are left out of both; the numbers equal the off-team cells of the eight-cell view.',
        'With "Decisive votes" selected only proposals one vote away remain, so the approve rate mostly shows whether they just passed or just failed, not a habit. For habits, choose "All votes".',
      ],
    },
    'help-abnormal': {
      title: 'How are unusual votes and key votes counted?',
      body: [
        'People usually approve when on the team and reject when off it. Unusual votes do the opposite: inside reject = rejecting while on the team, outside approve = approving while off it. Only blue votes on proposals 1–4 count.',
        'Inside-reject rate = inside rejects ÷ on-team votes; its accuracy = how often the team really had a Red. Outside-approve rate = outside approves ÷ off-team votes; its accuracy = how often the team really was all-good.',
        'Key outside approve ("the sixth white") = the team went on proposals 1–4 and this player approved from off the team. Every one counts, however many approvals there were. Example: 7 approvals with 3 from off the team, one Red and two Blue; both blue votes are key outside approves.',
        'Key inside reject ("the fifth black") = exactly 5 approvals, one short of going, and this player rejected from on the team. Every one counts.',
        'Key rates are per chance: for key outside approves, the blue off-team votes on proposals that went early; for key inside rejects, the blue on-team votes on proposals with exactly 5 approvals.',
        'Right or wrong uses the real roles after the game. One Red is enough for "a team with a Red": Mordred counts, and so does a mission-4 team with only one Red.',
        'Situations use the score at the time of the proposal (blue:red). After red\'s 2 wins = mission 3 at 0:2, mission 4 at 1:2 and mission 5 at 2:2 together; mission 3 at 1:1 is listed separately. Mission 3 at 2:0 and mission 4 at 2:1 are not counted.',
        'This differs from decisive votes, where flipping the vote would change the result. When a team goes with 7 approvals, an off-team approval is a key outside approve but not a decisive vote.',
        'Proposals whose votes contradict the result are not counted, e.g. exactly 5 approvals yet the mission went. Almost always only the team\'s own votes were recorded.',
        'On the player radar, each of your numbers is followed by the comparison group\'s. The group leaves out your own votes and sorts every vote by the PR in that game; your number is dimmed when its denominator is under {{playerMin}} votes. The versions by situation, group and "key" are under Analysis › Teams & votes › "Decisive votes", view "Unusual votes".',
      ],
    },
    'help-two-red': {
      title: 'How are teams after two reds counted?',
      body: [
        'Only teams proposed by blue leaders (Merlin, Percival, Loyal Servant) while Red has won exactly two missions: mission 3 (both earlier missions red), mission 4 (two red, one blue) and mission 5 (2–2).',
        'All good = no Red. Thumb = a Red that Merlin can see (Assassin, Morgana, Oberon). Missions 3 and 5 have three categories: all good, no thumb but Mordred, at least one thumb. Mission 4 needs two fails, so it has four: all good, Mordred only, exactly one thumb, two or more Reds (Mordred counts). Each row adds up to 100%, give or take 1 for rounding.',
        'Rows are the proposal number within the mission; the last one is the 5th, which is forced. The large figure is the share and the small one the count. Counts under {{twoRedMin}} are dimmed: with only 4, a single proposal moves the share by 25 points.',
        'In the player radar\'s table, the small line under each cell is the comparison: other leaders in the same group (without this player), or everyone. The group comes from the pre-game PR of the latest game in the filter; each proposal is sorted by the PR in its own game.',
        'Games where the leader cannot be worked out, or whose proposals have gaps, are left out entirely. The data has 10-player games only.',
        'The full numbers by group are under Analysis › Teams & votes › Teams after two reds.',
      ],
    },
    'help-discovery': {
      title: 'How does "automatic findings" choose?',
      body: [
        'The computer splits the data in two in many ways (seat, role, year, table strength, situation…) and compares every number: results, teams, votes, missions, Lady of the Lake, mistakes. Numeric splits compare the top and bottom thirds; strong players are compared with newer ones, and high-end tables with casual ones; the others compare one kind with all the rest.',
        'Each group needs at least {{findUnits}} samples, so a narrower filter lists fewer items. With this many comparisons, luck alone would produce some gaps, so the bar is set higher: about {{findFdr}}% of the listed items at most are chance. Clearer gaps come first.',
        'Gaps that the rules or the situation create anyway (e.g. the mission or the score) are hidden by default; you can turn them on. Pairs related by definition are not compared, e.g. "Red leader" and "Red on the team".',
        'Teams after two reds, decisive votes and all votes only use missions 3–5. One person casts many votes, so each group also needs at least {{findGames}} games and {{findPlayers}} named players.',
        '"Possible strategy" is only a hypothesis about a group, never about one player. It is left out when the gap is under {{strategyMin}} points, disappears within the same role, or cannot be compared within a role.',
        'All of this is correlation, not cause. Strong players often play together, so some gaps really come from the strength of the whole table; cards mark the ones closely tied to it.',
      ],
    },
    'help-trends': {
      title: 'How do I read the Elo and theory win-rate trends?',
      body: [
        'Elo trend: line = Elo at the end of each day played, light band = estimation error (±1σ), grey dashes = the average veteran ({{eloBase}}). The last dashed part covers days the player sat out: other people\'s games also move their current Elo a little.',
        'Theory trend: each day\'s point uses only the games up to that day, worked out like the leaderboard. The overall win rates used to fill in missing games also stop at that day. The thin dashes at the end cover days the player sat out: other people\'s games change the overall win rates, and so the current value.',
        'Other dashes = not enough games yet: role theory needs the last {{special}} games in each role ({{loyal}} as Loyal Servant), position theory {{position}} career games, and overall theory {{overall}} career games (not listed on the leaderboard before that).',
      ],
    },
    'help-strength-river': {
      title: 'How do I read the lineup strength trend?',
      body: [
        'Each point pools {{riverHalf}} games before and after it ({{riverSpan}} in all) and shows a typical table of that time: light band = weakest to strongest player, dark band = the middle half of the seats, white line = median, yellow dashes = average.',
        'The thin strip below shows the share of the three endings over the same games.',
        'In the PR view the yellow dashes are S (the average PR of the 10 seats). Players with under {{prGames}} career games count at most PR {{prCap}}.',
      ],
    },
    'help-strength-tables': {
      title: 'How do I read the lineup strength tables and charts?',
      body: [
        'S = the average pre-game PR of the 10 seats. PR is a percentile rank among players with {{prGames}}+ career games; players below that count at most {{prCap}}.',
        'Tier table: the share of each of the three endings within the tier; cells with under {{tierMin}} games are faded.',
        'Weak-to-strong chart: games are sorted by S and split into 8 bins of about equal size. The dot is the share in that bin, the band is the margin of error (95% confidence interval, Wilson) and the dashes are all games. A band that mostly overlaps the dashes means that strength range cannot be clearly told apart from average.',
        'Half-year grid: each cell is first pulled toward the all-games rate by the weight of {{heatPrior}} games, so cells with few games stay close to the overall rate. Darker = a bigger gap backed by more games; hover for the raw rate.',
        'Group comparison table: the small number is the gap from "All" (green = higher, red = lower; rates are coloured only from {{comparePp}} percentage points). n is the denominator (games, proposals, votes or Lady of the Lake uses); cells under {{compareMin}} are faded. Games with no lineup strength, or where a needed role has no name, fit no group and are left out. Hover a metric name for its definition.',
      ],
    },
    'help-filter': {
      title: 'What do filters and merging change?',
      body: [
        'Merging comes first: every section then treats these people as one player. Typing an original name in a condition still finds the merged player. People you merge yourself are not pooled into the casual group as well.',
        'When several casual players sit in one game, games and win rates count each seat (two of them in one game = two games), while chemistry counts each game once.',
        'The chemistry tables list the most frequent players, and all five are counted from the same game records. With a filter on, only the three-ending pairs are listed: the other four (won together, lost together, when I win so do they, net chemistry) cover all games and do not follow the filter, so they are hidden.',
        'Elo depends on the order of games, so it does not change with the filter.',
      ],
    },
    'help-period-rules': {
      title: 'How do listing rules change when I pick dates?',
      body: [
        'With a date range, rankings use only that period and the rules relax by themselves: no recent-activity check, and roles need not have full windows.',
        'The minimum number of games = the median games per player in that period, never above the normal minimum. Each role and assassinations need about {{periodRole}}% of it, Loyal Servant {{periodLoyal}}%, but always at least one. For a single day it is roughly the games each person played that night.',
        'Press "Adjust" to set your own rules.',
      ],
    },
    'help-crosstab': {
      title: 'How do I read the 1-1 team crosstab?',
      body: [
        'A Loyal Servant in seat 1 proposes 3 people on the first try of mission 1. Rows = whether they pick themselves and how many of seats 2–4; columns = how many of seats 6–9; the rest are seats 5 and 0. The four tables are seats 5 and 0 each being Blue or Red.',
        'Each cell from top to bottom: how often Blue completes three missions, how often Blue wins in the end (bold), games. The background compares with the "預設" (default) line next to the title: blue = {{crosstabPp}} or more points higher, red = {{crosstabPp}} or more points lower. Faded cells have fewer than {{crosstabMin}} games and cannot be compared.',
        'Self-play: one of the 120 three-person teams is picked at random and compared with the same deal played the usual way. "對預設" (vs the default) is the gap in how often Blue wins (± is the 95% error); it is only a measured gap, with no reason inferred.',
        'Human games: the usable games in the record archive. Cells have few games; hover one for its 95% interval.',
      ],
    },
    'help-playstyle': {
      title: 'How is the playing style worked out?',
      body: [
        'From mission 3 = missions 3–5. The 5th proposal is forced and has no vote, so it is left out. Each item needs at least {{votingMin}} votes to be shown.',
        'The item marked "Loyal Servant" counts only games in that role, not Merlin or Percival; the one marked "Red" counts only games as Red; the four items about teams with or without a Red count the player\'s games in every role. PR = the share of players this number is higher than.',
        'Whether a team had a Red uses the real roles after the game, so it shows voting habits, not what they knew at the time or how strong they are.',
        'Same-team ratio = as leader, how often they propose exactly the previous team of that mission again. This and the assassin\'s favourite seats come from an earlier calculation and are not updated daily.',
      ],
    },
    'help-knight-radar': {
      title: 'How is an AI Knight\'s radar worked out?',
      body: [
        'The eight items match the human radar; the numbers come from the arena leaderboard, with no extra simulation. Items that cannot be worked out or have too few games are not drawn, and never shown as zero. The small text on each row is how many games were used.',
        'White line = all human players, without casual players who have very few games. The arena seats one knight with nine Encyclopedia AIs, not humans, so the comparison is rough.',
        'The arena records who won, and whether the knight hit Merlin when it was the Assassin itself. It does not record mission results, or whether Merlin was killed when the knight was Blue, so "Blue Merlin survival" and "Mission WR" cannot be drawn yet.',
        'Final WR = red and blue games counted together. Role theory = the arena win rates of the seven roles weighted by the odds in a 10-player game (Loyal Servant 4/10, others 1/10 each). Position theory = the average win rate of the ten seats. The hit rate only uses games as the Assassin. Experience = games ÷ 10, at most 100; not a win rate.',
      ],
    },
    'help-arena-snapshot': {
      title: 'How do I read the arena research snapshot?',
      body: [
        'This is a single study from {{asOf}} and does not follow the arena. Ten Encyclopedia AIs played each of the {{botGames}} role assignments once; the {{humanGames}} human games are a separate sample, useful for comparison but not for explaining causes.',
        'Merlin by seat: how often Red wins in the end when Merlin sits there. Humans have only a little over two hundred games per seat, so the error is about ±6 points.',
        'Fixed openings: the first 3 proposals of mission 1 follow fixed teams, and each line is compared with the usual play over the same {{openingGames}} role assignments. The number is the change in Blue\'s win rate in points; negative means Blue wins less. The error is about ±0.8. Only tried among bots; humans may differ.',
      ],
    },
  },
  faq: {
    'help-concept-cards': {
      title: 'How do I read the concept cards?',
      body: [
        'Each card boils one idea from an encyclopedia article down to three sentences: the situation, the idea, how to use it. The top-right corner is the kind of evidence the article gives for it; "Read this section" opens the full article. The daily concept posted in the groups each morning is also picked from here.',
      ],
    },
    'help-ai-history': {
      title: 'How do I read the AI Knight tuning history?',
      body: [
        'Since 10/28 we have tuned in rounds, covering both Blue and Red. Each change is first measured in bot-vs-bot games and usually becomes the default because the win rate clearly improves or its judgment gets closer to strong human players, and in a few cases because it fixes clearly unreasonable play; changes that were measured and dropped are not listed, and even rounds with an adopted change had many of those.',
        'The win rates, 3-Blue rates and differences for each round come from all-bot games (10 players, both sides on the default of the time). A difference is "this change − the default of the time": 95% intervals are in square brackets, and changes with only point estimates per seed set look like "+1.2／+0.8 (2 sets)".',
        'The human rows use the same data and method as "Lineup strength" in Analysis: no AI Knight games, only games with a lineup strength S. S = the average pre-game PR of the 10 seats; the high-end cut-off follows the high-end S set under "Group cut points" in Analysis, and the very strong range is shown on its row.',
        'Trend chart: rounds 32 and 33 were a deliberate trade-off. Reads now follow strong human players and votes follow a strict Bayesian rule, so the bot-vs-bot win rate fell first in exchange for better judgment, and later play changes won it back. The 3-Blue rate peaked at 70% in round 26, then fell to 58.1% in round 27 once Red hid fail cards as often as strong players do. Rounds differ in games and seeds.',
        'By role: each change counts only in the box it mainly changes: one role, "Reads (all of Blue)", or "several roles". A sum adds up the point estimates measured against the default of the time, and the opponents kept changing too.',
      ],
    },
    'help-claims': {
      title: 'What is the difference between the three kinds of claims?',
      body: [
        'My knight, "Claim this ID": links your account to your player ID in the game records, so you can see your own AI Knight. You need to log in (guests cannot); it takes effect at once unless someone disputes it, in which case the site owner confirms.',
        'Game records, "Claim your ID": you have used several IDs and want their records merged into one. No login needed; the request is posted publicly to LINE and Discord, and takes effect with the next daily update after the site owner approves it.',
        'Profile, "Claim old records": counts games you played earlier on this site toward your current account. You need to log in; it takes effect after the site owner reviews it, and only part of it may be approved.',
      ],
    },
  },
};

export type StatTopicId = keyof typeof zhTW.topics;
export type HelpFaqId = keyof typeof zhTW.faq;
export const STAT_TOPIC_IDS = Object.keys(zhTW.topics) as StatTopicId[];

registerNamespaceBundles(HELP_NS, zhTW, en);
