/**
 * 刺殺模型權重 — 由 `scripts/assassinModel.ts --write` 產生，請勿手改。
 * game_db（資料到 2026-12-05） 1240 games (train 858), λ=0.03
 * game_db.json 牌譜總庫（實戰、狀態 ok／warn、10 人、可重播）；可重播 2323 局
 * inputDigest f3f87e87143f64a297253c1954d58e2a8924949bf6932758d1a3c7ac0cd6c794
 * 執行期要 `AVALON_AI_TABLES=gamedb` 才會讀這個檔（`aiTableSource.ts`）；和現行權重的對照量測：`scripts/aiTablesCompare.ts`。
 */
import type { AssassinModelWeights } from './AssassinModel';

export const ASSASSIN_MODEL_WEIGHTS_GAMEDB: AssassinModelWeights = {
  version: "game_db（資料到 2026-12-05） 1240 games (train 858), λ=0.03",
  features: [
    "propRate",
    "succMissions",
    "failMissions",
    "cleanRecord",
    "lastSuccessTeam",
    "r1Mission",
    "onTeamWithEvilRate",
    "pickedByEvilRate",
    "offApproveRate",
    "onRejectRate",
    "rejectSelfTeamRate",
    "approveSelfTeamOff",
    "rejectAllyTeamRate",
    "approveAllyTeamOff",
    "approveCleanOffRate",
    "rejectCleanOnRate",
    "voteOutcomeAgreeRate",
    "agreeWithAssassinRate",
    "ledRate",
    "ledWithSelfRate",
    "ledWithAllyRate",
    "ledCleanCount",
    "ledApprovedRate",
    "lakedByEvilGood",
    "lakedByEvilEvil",
    "lakedByOtherGood",
    "lakedByOtherEvil",
    "heldLake",
    "lakeTargetEvil",
    "seat1",
    "seat2",
    "seat3",
    "seat4",
    "seat5",
    "seat6",
    "seat7",
    "seat8",
    "seat9",
    "seat10",
  ],
  weights: [
    -1.112796, // propRate
    0.089527, // succMissions
    0.052982, // failMissions
    -0.013098, // cleanRecord
    0.159523, // lastSuccessTeam
    -0.239326, // r1Mission
    -0.030521, // onTeamWithEvilRate
    0.490086, // pickedByEvilRate
    -0.495712, // offApproveRate
    1.392518, // onRejectRate
    -0.075614, // rejectSelfTeamRate
    -0.13368, // approveSelfTeamOff
    0.085882, // rejectAllyTeamRate
    0.003457, // approveAllyTeamOff
    0.040126, // approveCleanOffRate
    -0.838843, // rejectCleanOnRate
    0.196206, // voteOutcomeAgreeRate
    -0.862674, // agreeWithAssassinRate
    -3.716127, // ledRate
    -1.740947, // ledWithSelfRate
    -0.080098, // ledWithAllyRate
    0.464622, // ledCleanCount
    -0.138655, // ledApprovedRate
    0.037066, // lakedByEvilGood
    -0.420222, // lakedByEvilEvil
    -0.063386, // lakedByOtherGood
    -2.224305, // lakedByOtherEvil
    0.197923, // heldLake
    -0.268284, // lakeTargetEvil
    -0.085069, // seat1
    -0.031412, // seat2
    -0.01981, // seat3
    0.064024, // seat4
    0.360027, // seat5
    0.261018, // seat6
    -0.077896, // seat7
    -0.141844, // seat8
    0.030811, // seat9
    -0.368259, // seat10
  ],
};
