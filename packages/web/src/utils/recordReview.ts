import type { RecordPost } from './records';

/** 不翻：機器人紀錄員貼文標題的記號（同 discord_records_import.py 的 TITLE_UNVERIFIED）。 */
const REVIEW_MARK = '待檢視';

/**
 * 機器人紀錄員自動貼、還沒人檢視的局：多半是人數不到 10 人，照規則不進戰績。
 * 牌譜格式沒有錯，不要跟「格式待修正」混在一起。
 */
export function isAwaitingReview(post: Pick<RecordPost, 'title' | 'game'>): boolean {
  return !post.game && post.title.includes(REVIEW_MARK);
}
