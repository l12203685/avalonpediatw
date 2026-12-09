/**
 * 測試共用的環境：每日思考題（simulation/dailyQuiz.ts，預設開）在測試裡預設關掉，免得鏡像群的回覆數跟著時鐘變；
 * DailyQuiz.test.ts 用自己的設定測。
 */
process.env.SIM_DAILY_QUIZ ??= 'off';
// 留言板（MESSAGE_BOARD）正式環境預設開；測試預設關，要測開著的用 vi.stubEnv('MESSAGE_BOARD', 'on') 或自己給 env。
process.env.MESSAGE_BOARD ??= 'off';
