/**
 * 留言板 strings (namespace `board`)。站長 2026-12-08：Q&A（提問、老手回答）和問題回饋做成同一個留言板，和 DC／LINE 連動。
 * 伺服器 MESSAGE_BOARD 開著（預設開）時 GET /api/reports 回 board: true，「回報與修正」頁才用到這些字；關著時那頁照舊。
 */
import { registerNamespaceBundles } from './index';

export const BOARD_NS = 'board';

const zhTW = {
  title: '留言板',
  intro: '提問、回報問題、建議功能都可以留言；會公開並顯示名字，同步到 LINE／DC。',
  formTitle: '我要留言',
  typeQuestion: '提問',
  questionPlaceholder: '想問什麼？例如：第 1 局被派上車的忠臣，要怎麼表態比較好',
  nameLoggedIn: '會用你登入的名字',
  askedBy: '{{name}} 提問',
  postedBy: '{{name}} 留言',
  formNote: '送出就公開在這頁和 LINE／DC，並顯示你登入的名字；請不要寫別人的名字或個人資料。',
  listNote: '最近約 60 天的留言；想拿掉請跟管理者說。',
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
  replyHint: '送出就公開並顯示你登入的名字，請不要寫別人的名字或個人資料；LINE／DC 也可以回：/reply {{code}} 內容',
  loginNeeded: '留言要先登入（訪客不能留言），留言會顯示你登入的名字。',
  loginGitHub: '用 GitHub 登入',
  loginOther: '其他登入方式',
  loginKeepsDraft: '已經打的內容會留在這個瀏覽器，登入完回到這裡繼續。',
  loginRequiredToast: '請先登入再送出',
};

const en: typeof zhTW = {
  title: 'Message board',
  intro: 'Ask, report a problem, or suggest a feature. Posts are public with your name and mirrored to LINE / Discord.',
  formTitle: 'Post a message',
  typeQuestion: 'Question',
  questionPlaceholder: 'What would you like to ask?',
  nameLoggedIn: 'Your signed-in name will be used',
  askedBy: 'Asked by {{name}}',
  postedBy: 'Posted by {{name}}',
  formNote: 'Public right away here and on LINE / Discord, with your signed-in name. Please do not include other people\'s names or personal data.',
  listNote: 'Posts from roughly the last 60 days. Ask an admin to take something down.',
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
  replyHint: 'Public right away with your signed-in name; no names or personal data of others. On LINE / Discord: /reply {{code}} your-reply',
  loginNeeded: 'Please sign in to post (guests cannot post). Your signed-in name will be shown.',
  loginGitHub: 'Sign in with GitHub',
  loginOther: 'Other sign-in options',
  loginKeepsDraft: 'What you typed stays in this browser; you will come back here after signing in.',
  loginRequiredToast: 'Please sign in first',
};

registerNamespaceBundles(BOARD_NS, zhTW, en);
