/** 請求裡的文字欄位：是字串就去掉頭尾空白，其他（數字、陣列、物件、沒給）一律當成沒填。 */
export function textField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
