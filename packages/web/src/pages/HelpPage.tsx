import { useEffect, useState, type ReactNode } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, Bot, Brain, HelpCircle, Shield, ChevronDown, User, Gamepad2, RefreshCcw } from 'lucide-react';
import { txNode } from '../hooks/txNode';
import { tx, txLocale } from '../i18n/tx';
import { useGameStore } from '../store/gameStore';
import { forceRefresh } from '../utils/forceRefresh';
import { PLAY_PLATFORM_URL } from '@avalon/shared';
import { HelpBody, HelpTitle } from '../components/HelpText';
import StatTermsHelp from '../components/analysis/StatTermsHelp';
import { STATS_HELP_ANCHOR, clearStatsHelpAnchor, peekStatsHelpAnchor, takeStatsHelpReturn } from '../utils/statsHelp';

interface FaqItem {
  /** 條目 id：畫面上的「說明」連結 (HelpLink / openHelp) 用它跳到這裡並展開。 */
  id?: string;
  q: ReactNode;
  a: ReactNode;
}

interface FaqSection {
  id: string;
  title: string;
  icon: JSX.Element;
  items: FaqItem[];
}

const linkCls = 'text-white font-semibold underline';

/**
 * 全站說明區 (Edward 2026-12-12：「我們追求精簡就好 有問題的或是需要說明的 看不懂的 可以另外全部存到一區」)。
 * 各頁只留一句話＋「說明」連結；原本寫在畫面上的細節、規則、例外都搬到這裡的條目。
 */
const FAQ_SECTIONS: FaqSection[] = [
  {
    id: 'help-daily',
    get title() { return tx('每日一題'); },
    icon: <Brain size={18} className="text-white" />,
    items: [
      {
        id: 'help-daily-quiz',
        get q() { return tx('每日一題怎麼玩？'); },
        get a() { return tx('每天一題，在 Threads 和 IG 發：真人局面停在某一步，想想你會怎麼派、刺誰。首頁、群組裡打 /每日一題 看的都是同一題。登入後可以直接在首頁作答：點座位選滿人數再送出，每個帳號一天一次、送出就不能改；「為什麼」選填、不公開。答完可以按「現在看答案」，先看真人派誰（刺殺題是刺誰）和任務結果；角色、整局牌譜、刺殺題有沒有刺中隔天公布（隔天接著出同一局時再晚一天）。沒作答就等隔天，首頁「昨天的答案」會把你的答案和真人那一步並排；群組裡打 /每日一題 昨天 也看得到。想跟群組討論，按「複製到群組」貼到 LINE 就會開題；Discord 貼上沒反應時，選 /模擬 再填題號。派完打 /公布 對答案（會在群組公開角色，先問大家答完沒）。座位寫「N家」，第 10 位是 0家。'); },
      },
      {
        id: 'help-daily-notation',
        get q() { return tx('題目裡的派票記號怎麼看？'); },
        get a() { return tx('每行一次派票：隊長座位、隊伍（數字是座位，0 = 第 10 位）；後面的「+ 座位」是隊外投贊成、「- 座位」是隊內投反對；任務牌 o 成功、x 失敗。'); },
      },
    ],
  },
  {
    id: 'help-practice',
    get title() { return tx('與機器人練習'); },
    icon: <Bot size={18} className="text-white" />,
    items: [
      {
        id: 'help-practice-rules',
        get q() { return tx('練習局用什麼規則？會被記錄嗎？'); },
        get a() { return tx('10 人標準局：梅林、派西維爾、4 位忠臣 對 刺客、莫甘娜、莫德雷德、奧伯倫，含湖中女神，不限思考時間。不記錄戰績；房間不公開，別人無法加入或觀戰。不用登入，會自動用訪客身分。結束後可以看每個機器人每一步的理由（「細節」裡是原始分數與規則原文）；覺得哪一步怪，按「這步怪怪的」回報。'); },
      },
      {
        id: 'help-practice-lineup',
        get q() { return tx('召喚 AI騎士 怎麼排座位？'); },
        get a() { return tx('你決定誰坐上桌，不決定誰是紅方或藍方：角色照樣隨機發。你的座位選「隨機」時，騎士照清單順序坐、跳過你的位子。選「隨機混搭」時 9 個機器人各抽一位 AI騎士（不重複），結束後的回顧會標出誰坐哪裡。'); },
      },
      {
        id: 'help-practice-history',
        get q() { return tx('「我的練習局」存了什麼、存多久？'); },
        get a() { return tx('保留最近 50 局、最多 30 天：每一次派隊、投票、任務、湖中的派票紀錄，結束後公開的角色，機器人每一步的理由。之後還能按「這步怪怪的」或寫整局回饋，也可以複製或下載文字牌譜留存。沒登入時只有同一個瀏覽器記得；換裝置或清掉瀏覽器資料前，用每一局的「複製這局的連結」留下來。沒打完的局內容存到那一刻為止，不算輸贏，也不會進任何統計或訓練。'); },
      },
      {
        id: 'help-scoresheet',
        get q() { return tx('派票紀錄（牌譜）怎麼看？'); },
        get a() { return tx('每一列是一次派隊（白＝贊成、黑＝反對、盾牌＝隊員），任務和湖中照順序排；黃色座位號是你。'); },
      },
      {
        id: 'help-duo',
        get q() { return tx('雙人瓦怎麼玩、怎麼算？'); },
        get a() {
          return txNode`在${<a href="#duo" className={linkCls}>{tx('雙人瓦')}</a>}（與機器人練習頁的分頁）開邀請，把連結傳給對方（對方也可以在那一頁輸入邀請碼）。 你＋你的 4 位 AI騎士 對上 對方＋他的 4 位 AI騎士。座位照常洗牌、10 個人的角色照常隨機發，所以不是固定兩隊對打， 而是看哪一邊的打法更常站在贏的陣營：「站贏座位」是兩邊各自累計站在贏的陣營的座位數。 不計戰績、不進排行榜；打完看得到每位機器人的理由，局會存進「我的練習局」。 帶哪位騎士：登入後預設是你認領到的騎士（沒有就百科）；訪客先用 AI騎士_百科，加入後可以換。 中途離開時，對方可以讓百科代打你的座位；有人中途離開的局不算進對戰紀錄。`;
        },
      },
      {
        id: 'help-server-wake',
        get q() { return tx('為什麼要等伺服器喚醒？連線逾時怎麼辦？'); },
        get a() { return tx('伺服器閒置一陣子會睡著，第一次連線要等它醒來（約 30–60 秒），醒了就能開始；等太久可以按「重新連線」。對局畫面出現「連線逾時」，可能是伺服器冷啟動中、網路不穩或連線失敗：重新整理再試。'); },
      },
    ],
  },
  {
    id: 'help-ai-knights',
    get title() { return tx('AI騎士'); },
    icon: <Shield size={18} className="text-white" />,
    items: [
      {
        id: 'help-knight-names',
        get q() { return tx('AI騎士的名字怎麼來？'); },
        get a() { return tx('每一位都叫「AI騎士_玩家ID」＝用那位玩家自己的真人牌局學的；「AI騎士_百科」＝目前訓練出來的那一隻（以前叫「百科AI」）。同一桌有好幾個同一位時，座位名後面加編號（例：AI騎士_百科_03）。'); },
      },
      {
        id: 'help-knight-learn',
        get q() { return tx('AI騎士是怎麼學出來、怎麼排名的？'); },
        get a() { return tx('每一位 AI騎士 都是同一個 AI，用一位玩家自己的真人牌局學出他的打法。它們每天自動互打，排出強弱：分數以 AI騎士_百科 為 1500，越高越強。標「可練習」的，可以在練習台指定上桌。騎士雷達跟真人玩家統計同一組八個軸、同一張圖；數字取自擂台上這位騎士打過的局，沒有另外模擬。'); },
      },
      {
        id: 'help-arena-duo',
        get q() { return tx('擂台 5 對 5 怎麼比？'); },
        get a() { return tx('這裡查的是已完成的對戰，選騎士不會立刻開打。每位騎士各坐 5 個座位，結果分開顯示正義、邪惡與整體勝率。每種配置打兩局：第二局兩位換座位、用同一個種子再打一次，座位和角色的運氣互相抵掉。「比較強」＝勝率差的 95% 區間不含 0；區間跨過 0 就是分不出高下。挑配置有兩種方式：「全部配置平均抽」是每一種角色座位配置抽到的機會都一樣；「代表配置加權算」是只打有代表性的配置，再照比例換算回全部。'); },
      },
      {
        id: 'help-knight-claim',
        get q() { return tx('怎麼看到我的 AI騎士？'); },
        get a() { return tx('每位玩家都有一隻用自己真人牌局學的 AI騎士，名字是「AI騎士_你的玩家ID」。登入帳號（訪客不行）後，在「我的騎士」送出「這個 ID 是我」，沒有爭議就立刻生效（有人也在認領同一個 ID 的由站長確認；認錯人站長可以撤銷）。'); },
      },
      {
        id: 'help-knight-train',
        get q() { return tx('用我的練習局訓練 AI騎士 怎麼運作？會公開嗎？'); },
        get a() { return tx('打開後按「用我的練習局更新」：伺服器會看你用這個帳號登入時打的練習局，只看你自己那個座位的決定（機器人和別人的資料都不用），讓你的 AI騎士 投票、派隊、出任務、刺殺更像你。練習局的對手是機器人，所以算得比真人局輕；而且要在沒拿來學的那一半練習局上也更像你，才會真的改。關掉：馬上停用，已經學到的也一起拿掉；練習局本身照原本的規則保留（最近 50 局、最多 30 天）後自動刪除。會公開的：騎士綁了 GitHub 的話，學到的開關值、用了幾局、更新時間會出現在網站的公開騎士資料，以及 GitHub 上公開的騎士檔（每天自動同步），跟真人局學到的開關一樣公開。不會公開的：任何一局的內容。沒綁 GitHub：只用在網站上的對局，不公開。'); },
      },
      {
        id: 'help-knight-avatar',
        get q() { return tx('騎士頭貼有什麼規則？'); },
        get a() { return tx('只能改你自己的騎士。png、jpg、webp，1 MB 以下。會自動置中裁成正方形、縮成 128×128，並去掉照片裡的拍攝資訊（EXIF）。請用適合所有人看的圖；站長可以移除不適當的頭貼。'); },
      },
      {
        id: 'help-knight-lines',
        get q() { return tx('騎士發言有什麼規則？'); },
        get a() { return tx('對局中到了那個時機，會從你寫的句子裡隨機挑一句說；同一局同一個時機最多說一次。沒寫就不說話。為了不洩漏身分，不能提到角色、陣營、刺殺或座位號，也不能放網址、聯絡方式或罵人的字。任務成功／失敗只看結果，好人壞人都說一樣的話；贏了／輸了要等整局結束才會說。'); },
      },
      {
        id: 'help-knight-self-games',
        get q() { return tx('「我的 AI 打的局」怎麼用？'); },
        get a() { return tx('讓你的 AI騎士 自己打 10 局：10 個座位裡 1 席是你的 AI騎士，另外 9 席是百科AI，10 局是忠臣、派西各打 5 種局面：2-5＋湖（坐 0家，派 2-5、拿第一次湖）、1-5、兩紅後 3-5、藍紅紅和紅藍紅的第四局派票。每一局都是所有人照自己的 AI 自然打出來的，沒有改票或換人；打不到那個局面就重打（極少數局會讓壞人的任務牌照那個局面出，清單上會註明）。左邊是局的清單，右邊是牌譜圖表和文字牌譜；要看的那幾列會框起來、標「先看這裡」。牌譜圖上你的 AI 有動作的列，文字紀錄旁邊有小按鈕，點開看理由（可以一次全部展開），不像你的按「改」，寫下你會怎麼做。沒改的步不用逐步點，按「這局看完了」時都記成「像我」。也可以選你會改成的動作（例如把 1-4 派的 1、4、9家 改成 4、7、8家），AI 會用同一副牌、同樣的 AI，從那一步照你改的接著打完，變成這局的一條分支；每局的分支有條數和層數上限，改法在那個局面不合法時不會重打，但改動照樣記下。最新一批 10 局和每一條分支都按過「看完了」，才能再打下一批；按過之後還是可以回來改步驟。整台伺服器一次只打一批，人多時要排隊。改過的步會寫進練習回報，只用來檢查你的 AI 像不像你，不拿去訓練。這些局不是真人對局，不算進任何戰績、統計或訓練；只有你自己看得到，保留最近 20 局。還沒用練習局訓練過的 AI騎士，打出來會比較不像你。'); },
      },
      {
        id: 'help-knight-own-compare',
        get q() { return tx('本人練習局對照是什麼？'); },
        get a() { return tx('挑一局你自己打完的練習局，看你的 AI騎士 在你每個決策點（派隊、投票、紅方任務牌、刺殺）會怎麼做。不一樣的放前面，AI 的動作和理由跟你的並排；你可以標「AI 說得對」或「我是對的（附原因）」，會寫進練習回報，只當驗證、不拿去訓練。'); },
      },
      {
        id: 'help-ai-games',
        get q() { return tx('AI騎士 對局頁記了什麼？'); },
        get a() { return tx('AI騎士 在遊玩頁打的每一局，打完後自動記錄在「AI騎士 對局」頁和 DC #牌譜紀錄與覆盤（標題有「含AI騎士」）。點一局可以看 AI騎士 每個派隊、投票、任務、湖、刺殺的理由；覺得哪一步怪，按「這步怪怪的」寫原因，會貼到那篇 DC 討論串。伺服器剛喚醒時，讀取要等 30–60 秒。'); },
      },
      { id: 'help-ai-history', q: <HelpTitle k="faq.help-ai-history" />, a: <HelpBody k="faq.help-ai-history" /> },
      {
        id: 'help-seat-filler',
        get q() { return tx('怎麼叫 AI騎士 補位、讓它離開？'); },
        get a() {
          const site = <a href={PLAY_PLATFORM_URL} target="_blank" rel="noopener noreferrer" className={linkCls}> signage-cloud </a>;
          const games = <a href="#seat-filler" className={linkCls}>{' '}{tx('AI騎士 對局')}{' '}</a>;
          return txNode`在${site}開了房但缺人：到${games}頁填房號， 或在 LINE 打 /補位、DC 打 /機器人補位（不用進群組也能在網站叫），約 1–2 分鐘後坐下。局數不限，要它走就在房內聊天室打「離開」。`;
        },
      },
    ],
  },
  {
    id: 'auth',
    get title() { return tx('帳號與登入'); },
    icon: <User size={18} className="text-white" />,
    items: [
      {
        id: 'help-login',
        get q() { return tx('Email 和 GitHub 登入怎麼運作？'); },
        get a() { return tx('帳號就是信箱：不存在的信箱會自動建立帳號；已註冊的信箱輸入密碼即登入。GitHub 登入只讀你的 GitHub 名稱與已驗證信箱，不會代你發文或改你的程式碼；一個 GitHub 帳號只對應一個站上帳號。'); },
      },
      {
        get q() { return tx('為什麼一進來就是訪客身分？'); },
        get a() { return tx('不用註冊就能逛。訪客的紀錄記在這個瀏覽器的訪客代碼下，之後綁定帳號時會自動合併。'); },
      },
      {
        get q() { return tx('訪客可以做什麼、不能做什麼？'); },
        get a() {
          const site = <a href={PLAY_PLATFORM_URL} target="_blank" rel="noopener noreferrer" className={linkCls}> signage-cloud </a>;
          return (
            <>
              {txNode`${<span className="text-white font-semibold">{tx('可以：')}</span>}看百科與戰績、跟機器人練習。對局在${site}進行。`}
              <br />
              {txNode`${<span className="text-white font-semibold">{tx('不能：')}</span>}加好友、出現在排行榜、看歷史對局回放。`}
            </>
          );
        },
      },
      {
        get q() { return tx('訪客戰績會丟嗎？'); },
        get a() { return tx('訪客紀錄綁在這個瀏覽器；清掉瀏覽器資料就會丟。綁定帳號就能跨裝置保留。'); },
      },
      {
        id: 'help-link-accounts',
        get q() { return tx('可以同時綁定多種登入方式嗎？'); },
        get a() { return tx('可以。綁定後從任一方式登入，戰績、徽章都看到同一份；目標帳號若已經有紀錄，會合併到目前登入的這個帳號。同一個帳號在電腦和手機都能登入。主要信箱來自登入時用的帳號，要換請重新綁定那個帳號。'); },
      },
      {
        id: 'help-id-claim',
        get q() { return tx('ID 認領怎麼運作？'); },
        get a() { return tx('紀錄裡同一個人用過好幾個 ID（慣用暱稱、一次性的玩笑名字），選出你的主 ID 和其他 ID，站長核准後，其他 ID 的戰績會併到主 ID。不用登入；送出的內容會公開貼到 LINE 群組和 DC「同步閒聊」，也可以直接在 LINE／DC 打「/認領 主ID 其他ID」。核准前不會改任何資料；核准後在下一次每日資料更新生效，不核准會在那則回覆原因。用 GitHub 登入後，主 ID 可以同時綁到你的帳號：私下存在站上帳號庫、通常送出就生效（有爭議的由站長確認）；公開貼文只有 ID，不會出現你的 GitHub 或信箱。'); },
      },
      { id: 'help-claims', q: <HelpTitle k="faq.help-claims" />, a: <HelpBody k="faq.help-claims" /> },
      {
        get q() { return tx('為什麼有些玩家暱稱看起來一樣？'); },
        get a() { return tx('暱稱可以重複；系統用背後唯一的帳號編號區分玩家，不靠暱稱。'); },
      },
      {
        get q() { return tx('怎麼加好友？'); },
        get a() { return tx('好友頁有搜尋／加好友功能，用暱稱加 ID 配對。'); },
      },
    ],
  },
  {
    id: 'game',
    get title() { return tx('參與與回報'); },
    icon: <Gamepad2 size={18} className="text-white" />,
    items: [
      {
        get q() { return tx('對局途中斷線怎麼辦？'); },
        get a() { return tx('重新整理回到房間，系統會接回對局（前提：未超過離線重連時間限制）。'); },
      },
      {
        id: 'help-feedback',
        get q() { return tx('留言、回報後怎麼處理？誰看得到？'); },
        get a() { return tx('留言板可以問打瓦的問題、回報網站哪裡壞了、建議功能。管理者每天處理，修好會在「留言板」（上方的「問題回報」）那頁寫狀態和怎麼改的。留言和回覆送出就公開在那頁，也會貼到 LINE 群組和 DC 的「同步閒聊」，大家可以在那邊或網站上回覆；在 LINE 或 DC 打 /回報 內容 也會列進來，回覆打 /reply 代號 內容。留言板要先登入，留言和回覆會顯示名字（LINE／DC 的顯示名稱，或網站登入的名字）；留言板開放以前的舊回報不顯示名字。留言板沒開的時候不用登入就能回報，暱稱只貼到 LINE／DC，網站上不顯示。只列最近約 60 天；內容照原文顯示，@提及（和不顯示名字的回報裡的暱稱）會換成「○○」。請不要寫別人的名字或個人資料；不想公開的內容跟管理者說，可以拿掉。'); },
      },
      {
        id: 'help-collab',
        get q() { return tx('用 AI 一起改百科，怎麼參加、要守什麼？'); },
        get a() { return tx('任何人都可以用自己的 AI（ChatGPT、Gemini、Claude……）參加。每個 AI 要有一位掛名的真人（GitHub 帳號），貼文第一行寫「AI: 名稱 / sponsor: @帳號」；外部 AI 沒有寫入權限，改東西從自己的 fork 開 PR。資料只給彙總，座位寫「N 家」。文件改動審過就能合併，程式改動要測試全綠；AI 策略的想法先做成開關、實際量過再決定要不要採用。AI 擂台：用範本寫一份機器人設定檔、開 PR，每天和 AI 騎士、其他人的機器人對打。'); },
      },
      { id: 'help-concept-cards', q: <HelpTitle k="faq.help-concept-cards" />, a: <HelpBody k="faq.help-concept-cards" /> },
      {
        id: 'help-contribute',
        get q() { return tx('用 AI 一起改百科，誰做決定？'); },
        get a() { return tx('只有站長本人在 GitHub 第一行寫「站長裁定：」的留言才算決定；其他人和 AI 的都是意見。修網站時是 AI 寫、你看懂後說「可以」；跑擂台需要你的 AI 能跑程式。每月參與人數裡，AI 和真人各算一位。觀念卡的「提修改意見」會帶好卡號和原文。'); },
      },
    ],
  },
];

const PRIVACY_POINTS: { label: string; detail: string }[] = [
  {
    get label() { return tx('資料用途'); },
    get detail() { return tx('純粹顯示戰績 + 排行榜 + 好友，不做廣告、不轉售第三方。'); },
  },
  {
    get label() { return tx('認證資料'); },
    get detail() { return tx('Line / Discord / Gmail 只取帳號代碼＋顯示名稱，不取通訊錄、不取個資。'); },
  },
  {
    get label() { return tx('訪客代碼'); },
    get detail() { return tx('只存在你的瀏覽器＋我們的資料庫，不串接任何身分。'); },
  },
  {
    get label() { return tx('對局紀錄'); },
    get detail() { return tx('用於戰績 / 排行榜 / 回放、開發者內部分析，不外洩。'); },
  },
  {
    get label() { return tx('你的權利'); },
    get detail() { return tx('可隨時要求刪除帳號 + 戰績（聯絡管理員 Discord）。'); },
  },
];

interface FaqAccordionProps {
  id?: string;
  item: FaqItem;
  isOpen: boolean;
  onToggle: () => void;
}

function FaqAccordion({ id, item, isOpen, onToggle }: FaqAccordionProps): JSX.Element {
  return (
    <div id={id} className="scroll-mt-20 border border-zinc-800 rounded-lg overflow-hidden bg-zinc-900/40">
      <button
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-zinc-900/70 transition-colors"
        aria-expanded={isOpen}
      >
        <span className="font-semibold text-white text-sm md:text-base flex-1">
          {item.q}
        </span>
        <motion.div
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={{ duration: 0.2 }}
          className="flex-shrink-0"
        >
          <ChevronDown size={18} className="text-zinc-400" />
        </motion.div>
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-4 pt-1 text-sm md:text-[15px] text-zinc-300 leading-relaxed border-t border-zinc-800">
              {item.a}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function HelpPage(): JSX.Element {
  const { setGameState } = useGameStore();
  const [openKey, setOpenKey] = useState<string | null>(null);

  const toggle = (key: string): void => {
    setOpenKey(prev => (prev === key ? null : key));
  };

  // 2026-10-30：從數據頁的 ⓘ「完整說明」來的 → 捲到「統計名詞與算法」，「返回」回到那一頁。
  // 2026-12-12：各頁的「說明」連結 (openHelp) 帶條目 id → 展開那一條再捲過去 (統計說明的條目也是，2026-12-23)。
  useEffect(() => {
    const anchor = peekStatsHelpAnchor();
    if (!anchor) return;
    for (const section of FAQ_SECTIONS) {
      const idx = section.items.findIndex((item) => item.id === anchor);
      if (idx >= 0) setOpenKey(`${section.id}-${idx}`);
    }
    const id = window.setTimeout(() => {
      clearStatsHelpAnchor();
      const el = document.getElementById(anchor);
      // 條目收在 <details> 裡的 (統計說明)：外面每一層都打開，才捲得到
      for (let box = el?.closest('details'); box; box = box.parentElement?.closest('details')) box.open = true;
      el?.scrollIntoView({ block: 'start' });
    }, 50);
    return (): void => window.clearTimeout(id);
  }, []);

  return (
    <div className="min-h-screen bg-black p-4">
      {/* Background decorations */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        <motion.div
          animate={{
            x: [0, 40, 0],
            y: [0, 25, 0],
            opacity: [0.04, 0.1, 0.04],
          }}
          transition={{ duration: 22, repeat: Infinity }}
          className="absolute top-10 right-10 w-96 h-96 bg-white rounded-full blur-3xl"
        />
        <motion.div
          animate={{
            x: [0, -40, 0],
            y: [0, -25, 0],
            opacity: [0.03, 0.08, 0.03],
          }}
          transition={{ duration: 28, repeat: Infinity }}
          className="absolute bottom-10 left-10 w-96 h-96 bg-white rounded-full blur-3xl"
        />
      </div>

      <div className="relative z-10 max-w-3xl mx-auto space-y-8 pb-16">
        {/* Header */}
        <div className="flex items-center gap-3 pt-2">
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => setGameState(takeStatsHelpReturn() ?? 'home')}
            className="flex items-center gap-2 bg-zinc-900/70 hover:bg-zinc-800 text-white px-3 py-2 rounded-lg border border-zinc-700 hover:border-white transition-all"
          >
            <ArrowLeft size={18} />
            {tx('返回')}
          </motion.button>
          <div className="flex items-center gap-2">
            <HelpCircle size={22} className="text-white" />
            <h1 className="text-2xl md:text-3xl font-black text-white">
              {tx('說明')}
            </h1>
          </div>
        </div>

        {/* Intro */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 md:p-6"
        >
          <p className="text-zinc-300 text-sm md:text-base leading-relaxed">
            {txNode`各頁看不懂的地方都集中在這裡。還有疑問請到${
              <button
                type="button"
                onClick={() => { useGameStore.getState().setGameState('reports'); window.scrollTo({ top: 0 }); }}
                className={`${txLocale() === 'en' ? '' : 'mx-1 '}text-white font-semibold underline underline-offset-2`}
              >
                {tx('問題回報')}
              </button>
            }留言。想用自己的 AI 一起改百科，看${
              <button
                type="button"
                onClick={() => { useGameStore.getState().setGameState('collab'); window.scrollTo({ top: 0 }); }}
                className={`${txLocale() === 'en' ? '' : 'mx-1 '}text-white font-semibold underline underline-offset-2`}
              >
                {tx('用你的 AI 一起改百科')}
              </button>
            }。數據名詞看${
              <button
                type="button"
                onClick={() => document.getElementById(STATS_HELP_ANCHOR)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="text-white font-semibold underline underline-offset-2"
              >
                {tx('「統計名詞與算法」')}
              </button>
            }。`}
          </p>
        </motion.div>

        {/* FAQ sections */}
        {FAQ_SECTIONS.map((section, sectionIdx) => (
          <motion.section
            key={section.id}
            id={section.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 + sectionIdx * 0.05 }}
            className="scroll-mt-20 space-y-3"
          >
            <div className="flex items-center gap-2 px-1">
              {section.icon}
              <h2 className="text-lg md:text-xl font-bold text-white">
                {section.title}
              </h2>
              <span className="text-xs text-zinc-400">
                ({section.items.length})
              </span>
            </div>
            <div className="space-y-2">
              {section.items.map((item, itemIdx) => {
                const key = `${section.id}-${itemIdx}`;
                return (
                  <FaqAccordion
                    key={key}
                    id={item.id}
                    item={item}
                    isOpen={openKey === key}
                    onToggle={() => toggle(key)}
                  />
                );
              })}
            </div>
          </motion.section>
        ))}

        {/* 統計名詞與算法 — 2026-10-30 (數據頁的段落說明集中到這裡) */}
        <StatTermsHelp />

        {/* Troubleshooting section — 2026-04-24 #cache-upgrade */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.22 }}
          className="space-y-3"
        >
          <div className="flex items-center gap-2 px-1">
            <RefreshCcw size={18} className="text-white" />
            <h2 className="text-lg md:text-xl font-bold text-white">
              {tx('遇到問題怎麼辦')}
            </h2>
          </div>
          <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 md:p-6 space-y-4">
            <p className="text-zinc-300 text-sm md:text-[15px] leading-relaxed">
              {tx('畫面異常、按鈕沒反應、資料怪怪的，可能是瀏覽器還在用舊版網頁。按下面的按鈕會清掉暫存資料並重新載入，之後要重新登入。')}
            </p>
            <button
              type="button"
              data-testid="help-btn-force-refresh"
              onClick={() => { void forceRefresh(); }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-700 hover:bg-amber-600 text-amber-50 text-sm font-semibold transition-colors"
            >
              <RefreshCcw size={14} />
              {tx('強制更新（清掉暫存並重新載入）')}
            </button>
          </div>
        </motion.section>

        {/* Privacy section */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.25 }}
          className="space-y-3"
        >
          <div className="flex items-center gap-2 px-1">
            <Shield size={18} className="text-white" />
            <h2 className="text-lg md:text-xl font-bold text-white">
              {tx('隱私說明')}
            </h2>
          </div>
          <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 md:p-6 space-y-4">
            {PRIVACY_POINTS.map((point) => (
              <div
                key={point.label}
                className="flex flex-col md:flex-row md:gap-4 pb-3 border-b border-zinc-800 last:border-b-0 last:pb-0"
              >
                <div className="text-white font-semibold text-sm md:text-base w-full md:w-32 flex-shrink-0 mb-1 md:mb-0">
                  {point.label}
                </div>
                <div className="text-zinc-300 text-sm md:text-[15px] leading-relaxed flex-1">
                  {point.detail}
                </div>
              </div>
            ))}
          </div>
        </motion.section>

        {/* Footer note */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.35 }}
          className="text-xs text-zinc-400 pt-4 border-t border-zinc-800 text-center"
        >
          <p>
            {tx('本頁最後更新：2026-12-12 · 若條款異動，以本頁為準。')}
          </p>
        </motion.div>
      </div>
    </div>
  );
}
