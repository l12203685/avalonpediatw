/**
 * 留言板 strings (namespace `board`)。站長 2026-12-08：Q&A（提問、老手回答）和問題回饋做成同一個留言板，和 DC／LINE 連動。
 * 伺服器 MESSAGE_BOARD=on（預設關）時 GET /api/reports 回 board: true，「回報與修正」頁才用到這些字；關著時那頁照舊。
 */
import { registerNamespaceBundles } from './index';

export const BOARD_NS = 'board';

const zhTW = {
  title: '留言板',
  intro: '想問打瓦的問題、網站哪裡壞了、想要什麼功能，都可以在這裡留言。留言會同步貼到 LINE 群組和 DC 的「同步閒聊」，大家可以在那邊或這裡回覆。網站上不顯示暱稱。',
  formTitle: '我要留言',
  typeQuestion: '提問',
  questionPlaceholder: '想問什麼？例如：第一輪被派上車的忠臣，要怎麼表態比較好',
  questionNote: '提問會先貼到 LINE 群組和 DC；管理者核可後才出現在這頁。',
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
  replyName: '暱稱（選填，只貼到 LINE／DC，網站上不顯示）',
  replySend: '送出回覆',
  replyCancel: '取消',
  replySent: '已送出回覆，管理者核可後會出現在這裡',
  replyFailed: '送不出去，請稍後再試，或在 LINE／DC 打 /reply {{code}} 內容',
  replyTooFast: '送出太頻繁了，請過幾分鐘再試',
  replyGone: '找不到這一串（可能已經被拿掉）',
  replyHint: '在 LINE 或 DC 也可以回：/reply {{code}} 內容。回覆要管理者核可後才會公開；請不要寫別人的名字或個人資料。',
  footer: '提問和每一則回覆都要管理者核可後才會公開在這頁。',
};

const en: typeof zhTW = {
  title: 'Message board',
  intro: 'Ask about the game, report something broken, or suggest a feature. Posts are mirrored to the LINE group and the Discord sync channel, and anyone can reply there or here. Nicknames are not shown on the site.',
  formTitle: 'Post a message',
  typeQuestion: 'Question',
  questionPlaceholder: 'What would you like to ask?',
  questionNote: 'Questions are posted to LINE and Discord first, and appear here once an admin approves them.',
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
  replyName: 'Nickname (optional, shown only on LINE / Discord)',
  replySend: 'Send reply',
  replyCancel: 'Cancel',
  replySent: 'Reply sent. It will appear here once an admin approves it.',
  replyFailed: 'Could not send. Try again later, or type /reply {{code}} your-reply on LINE / Discord.',
  replyTooFast: 'Too many replies. Please try again in a few minutes.',
  replyGone: 'This thread was not found (it may have been removed).',
  replyHint: 'You can also reply on LINE or Discord: /reply {{code}} your-reply. Replies become public after an admin approves them. Please do not include other people\'s names or personal data.',
  footer: 'Questions and every reply appear here only after an admin approves them.',
};

registerNamespaceBundles(BOARD_NS, zhTW, en);
