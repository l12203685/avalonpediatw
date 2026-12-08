/**
 * 留言板 strings (namespace `board`)。站長 2026-12-08：Q&A（提問、老手回答）和問題回饋做成同一個留言板，和 DC／LINE 連動。
 * 伺服器 MESSAGE_BOARD=on（預設關）時 GET /api/reports 回 board: true，「回報與修正」頁才用到這些字；關著時那頁照舊。
 */
import { registerNamespaceBundles } from './index';

export const BOARD_NS = 'board';

const zhTW = {
  title: '留言板',
  intro: '想問打瓦的問題、網站哪裡壞了、想要什麼功能，都可以在這裡留言。留言會同步貼到 LINE 群組和 DC 的「同步閒聊」，大家可以在那邊或這裡回覆。提問和回覆會顯示名字；回報問題和功能建議不顯示。',
  formTitle: '我要留言',
  typeQuestion: '提問',
  questionPlaceholder: '想問什麼？例如：第一輪被派上車的忠臣，要怎麼表態比較好',
  questionNote: '提問送出後馬上公開在這頁，也會貼到 LINE 群組和 DC，並顯示你登入的名字。',
  nameLoggedIn: '會用你登入的名字',
  askedBy: '{{name}} 提問',
  catAll: '全部',
  catQuestion: '提問',
  catProblem: '回報問題',
  catSuggestion: '功能建議',
  catLabel: '依分類篩選',
  replies: '回覆（{{count}}）',
  noReplies: '還沒有公開的回覆',
  replyFrom: '來自{{source}}',
  replyButton: '回覆這串',
  replyPlaceholder: '寫下你的回覆（最多 800 字）',
  replySend: '送出回覆',
  replyCancel: '取消',
  replySent: '已送出回覆',
  replyFailed: '送不出去，請稍後再試，或在 LINE／DC 打 /reply {{code}} 內容',
  replyTooFast: '送出太頻繁了，請過幾分鐘再試',
  replyGone: '找不到這一串（可能已經被拿掉）',
  replyHint: '在 LINE 或 DC 也可以回：/reply {{code}} 內容。回覆送出就公開，並顯示你登入的名字；請不要寫別人的名字或個人資料。',
  loginNeeded: '留言要先登入（訪客不能留言），留言會顯示你登入的名字。',
  loginGitHub: '用 GitHub 登入',
  loginOther: '其他登入方式',
  loginKeepsDraft: '已經打的內容會留在這個瀏覽器，登入完回到這裡繼續。',
  loginRequiredToast: '請先登入再送出',
  footer: '提問和回覆會顯示名字（LINE／DC 的顯示名稱，或網站登入的名字）；想拿掉自己的留言請跟管理者說。',
};

const en: typeof zhTW = {
  title: 'Message board',
  intro: 'Ask about the game, report something broken, or suggest a feature. Posts are mirrored to the LINE group and the Discord sync channel, and anyone can reply there or here. Questions and replies show a name; problem reports and suggestions do not.',
  formTitle: 'Post a message',
  typeQuestion: 'Question',
  questionPlaceholder: 'What would you like to ask?',
  questionNote: 'Questions appear here right away, are posted to LINE and Discord, and show your signed-in name.',
  nameLoggedIn: 'Your signed-in name will be used',
  askedBy: 'Asked by {{name}}',
  catAll: 'All',
  catQuestion: 'Questions',
  catProblem: 'Problems',
  catSuggestion: 'Suggestions',
  catLabel: 'Filter by category',
  replies: 'Replies ({{count}})',
  noReplies: 'No public replies yet',
  replyFrom: 'from {{source}}',
  replyButton: 'Reply',
  replyPlaceholder: 'Write your reply (up to 800 characters)',
  replySend: 'Send reply',
  replyCancel: 'Cancel',
  replySent: 'Reply sent.',
  replyFailed: 'Could not send. Try again later, or type /reply {{code}} your-reply on LINE / Discord.',
  replyTooFast: 'Too many replies. Please try again in a few minutes.',
  replyGone: 'This thread was not found (it may have been removed).',
  replyHint: 'You can also reply on LINE or Discord: /reply {{code}} your-reply. Replies are public right away and show your signed-in name. Please do not include other people\'s names or personal data.',
  loginNeeded: 'Please sign in to post (guests cannot post). Your signed-in name will be shown.',
  loginGitHub: 'Sign in with GitHub',
  loginOther: 'Other sign-in options',
  loginKeepsDraft: 'What you typed stays in this browser; you will come back here after signing in.',
  loginRequiredToast: 'Please sign in first',
  footer: 'Questions and replies show a name (your LINE / Discord display name, or your signed-in name on the site). Ask an admin to remove your own post.',
};

registerNamespaceBundles(BOARD_NS, zhTW, en);
