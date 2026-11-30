/**
 * 測試共用的環境：每日思考題（simulation/dailyQuiz.ts，預設開）在測試裡預設關掉，免得鏡像群的回覆數跟著時鐘變；
 * DailyQuiz.test.ts 用自己的設定測。
 */
process.env.SIM_DAILY_QUIZ ??= 'off';
