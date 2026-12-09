/**
 * Loop 113 — 聽牌局 (matchpoint) 策略 × 3 outcome (Edward 2026-04-25 re-cut of L90).
 *
 * Re-cut L90 (matchpoint endgame strategy) by 3 outcomes.
 * 聽牌定義：藍方或紅方 任務分數累計到 2/2（即任一方下一任務勝即整局勝）。
 *   - 藍 2-? 聽牌（藍方 2 任務勝）：紅方需要 fail 下一個 mission OR 改賭刺殺
 *   - 紅 2-? 聽牌（紅方 2 任務 fail）：藍方必須擋住下一個 mission
 *
 * 本 loop 拆「聽牌 round」(3/4/5) × 「誰聽牌」(藍/紅/雙聽 2-2) × 3 outcome。
 * 也看「聽牌 round 紅方在隊上 vote / off team approve」rate 跨 outcome 的 pattern。
 *
 * Output: features_study_matchpoint_3outcome_loop113.md
 *
 * Read-only / 不動 production / 不跑 self-play / 不通知 Edward.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   pnpm tsx scripts/analyze_matchpoint_3outcome_loop113.ts
 */
import * as fs from 'fs';
import {
  Outcome3,
  OUTCOME3_LABELS,
  OUTCOME3_ORDER,
  RoleLabel,
  ROLE_ZH,
  STAGING_DIR,
  bumpOutcome,
  campOf,
  deriveRoleLabel,
  frontmatter,
  getPlayerCount,
  initAdmin,
  isRealGame,
  loadAllGames,
  newOutcomeCounts,
  outcome3Of,
  pct,
  pctNum,
} from './_shared_3outcome';

const LOOP_ITER = 113;
const FEATURE = 'matchpoint_3outcome';
const SCRIPT_PATH = `/mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_matchpoint_3outcome_loop113.ts`;
const OUTPUT_PATH = `${STAGING_DIR}/features_study_${FEATURE}_loop${LOOP_ITER}.md`;

interface ComboCount {
  total: number;
  three_red: number;
  three_blue_alive: number;
  three_blue_dead: number;
}

function newComboCount(): ComboCount {
  return { total: 0, three_red: 0, three_blue_alive: 0, three_blue_dead: 0 };
}

function bumpCombo(c: ComboCount, o: Outcome3): void {
  c.total++;
  c[o]++;
}

type MatchpointState = 'blue_match' | 'red_match' | 'double_match' | 'no_match';

function classifyMatchpoint(blueWins: number, redWins: number): MatchpointState {
  if (blueWins >= 2 && redWins >= 2) return 'double_match';
  if (blueWins >= 2) return 'blue_match';
  if (redWins >= 2) return 'red_match';
  return 'no_match';
}

async function main(): Promise<void> {
  initAdmin();

  const t0 = Date.now();
  const allGames = await loadAllGames();
  const realGames = allGames.filter(isRealGame);

  const outcomeCounts = newOutcomeCounts();

  // Aggregator: which round did matchpoint occur, by what side
  const matchpointFirstStats: Map<string, ComboCount> = new Map();
  // Per-mission: state going into mission (blue/red wins so far) × outcome
  const missionStateStats: Map<string, ComboCount> = new Map();
  // Did blue win the matchpoint defense / red?
  // For each match-point mission: "(state) → mission passed/failed"
  const matchpointMissionStats: Map<string, ComboCount> = new Map();
  // Vote rate at matchpoint (by camp × on/off team)
  const matchpointVoteStats: Map<string, ComboCount> = new Map();
  // Who proposed the matchpoint mission? (leader role)
  const matchpointLeaderStats: Map<string, ComboCount> = new Map();
  // Reach matchpoint at all (any side)
  const reachMatchpointStats: Map<string, ComboCount> = new Map();
  // Specific matchpoint scenarios (e.g. blue 2-0 / 2-1, red 0-2 / 1-2)
  const scoreboardStats: Map<string, ComboCount> = new Map();
  // Per role × matchpoint state when on team (matchpoint defense / offense)
  const roleMatchpointTeamStats: Map<string, ComboCount> = new Map();
  // Mission round × matchpoint state × passed/failed
  const roundMpStats: Map<string, ComboCount> = new Map();
  // Number of failed missions per mismatched outcome (red wins via three_red vs three_blue_dead)
  const failsPerGameStats: Map<string, ComboCount> = new Map();
  // Game length (final round reached)
  const gameLengthStats: Map<number, ComboCount> = new Map();
  // R5 reached?
  const reachR5Stats: Map<string, ComboCount> = new Map();
  // R5 reached + matchpoint state at R5 entry
  const r5MatchpointStats: Map<string, ComboCount> = new Map();

  let games10p = 0;
  let gamesAnalyzed = 0;

  for (const g of realGames) {
    const playerCount = getPlayerCount(g.playerSeats);
    const o = outcome3Of(g);
    bumpOutcome(outcomeCounts, o);
    if (playerCount === 10) games10p++;

    if (!g.missions || g.missions.length === 0) continue;
    gamesAnalyzed++;

    const roles = g.finalResult.roles;
    const seatRole: (RoleLabel | null)[] = new Array(11).fill(null);
    const seatCamp: ('blue' | 'red' | null)[] = new Array(11).fill(null);
    for (let seat = 1; seat <= 10; seat++) {
      const pid = g.playerSeats[seat - 1];
      if (!pid) continue;
      const r = deriveRoleLabel(seat, roles, playerCount);
      seatRole[seat] = r;
      const c = campOf(r);
      seatCamp[seat] = c === 'good' ? 'blue' : c === 'evil' ? 'red' : null;
    }

    // Walk missions in order; track score & first matchpoint round
    let blueWins = 0;
    let redWins = 0;
    let firstMatchpointRound: number | null = null;
    let firstMatchpointSide: MatchpointState | null = null;
    let lastRound = 0;
    let totalFails = 0;

    // Group missions by round → take last passed proposal of each round (the questResult one)
    const missionsByRound: Record<number, typeof g.missions> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
    for (const m of g.missions) {
      missionsByRound[m.round]?.push(m);
    }

    for (let round = 1; round <= 5; round++) {
      const missions = missionsByRound[round];
      if (!missions || missions.length === 0) continue;
      // Find the passed mission (with questResult)
      const passed = missions.find((m) => m.passed && m.questResult);

      // BEFORE this round → check matchpoint state
      const stateBefore = classifyMatchpoint(blueWins, redWins);
      if (firstMatchpointRound === null && stateBefore !== 'no_match') {
        firstMatchpointRound = round;
        firstMatchpointSide = stateBefore;
      }
      const scoreKey = `${blueWins}-${redWins}`;

      // Aggregate state-at-round-start × outcome
      const stateRoundKey = `${stateBefore}|R${round}`;
      let mss = missionStateStats.get(stateRoundKey);
      if (!mss) { mss = newComboCount(); missionStateStats.set(stateRoundKey, mss); }
      bumpCombo(mss, o);

      // Aggregate scoreboard × outcome (前 mission 進場 score)
      let sbs = scoreboardStats.get(scoreKey);
      if (!sbs) { sbs = newComboCount(); scoreboardStats.set(scoreKey, sbs); }
      bumpCombo(sbs, o);

      if (passed && passed.questResult) {
        lastRound = round;
        if (!passed.questResult.success) totalFails++;
        // round × matchpoint state × passed/failed
        const rmpKey = `R${round}|${stateBefore}|${passed.questResult.success ? 'passed' : 'failed'}`;
        let rmps = roundMpStats.get(rmpKey);
        if (!rmps) { rmps = newComboCount(); roundMpStats.set(rmpKey, rmps); }
        bumpCombo(rmps, o);

        // If this mission was matchpoint
        if (stateBefore !== 'no_match') {
          const passedKey = passed.questResult.success ? 'mission_passed' : 'mission_failed';
          const mpmKey = `${stateBefore}|${passedKey}`;
          let mpms = matchpointMissionStats.get(mpmKey);
          if (!mpms) { mpms = newComboCount(); matchpointMissionStats.set(mpmKey, mpms); }
          bumpCombo(mpms, o);

          // Leader of matchpoint mission
          const leaderRole = seatRole[passed.leaderSeat] ?? 'unknown';
          if (leaderRole !== 'unknown') {
            const lcamp = campOf(leaderRole);
            const lcs = lcamp === 'good' ? '藍' : lcamp === 'evil' ? '紅' : '?';
            const mlKey = `${stateBefore}|leader=${ROLE_ZH[leaderRole]}(${lcs})`;
            let mls = matchpointLeaderStats.get(mlKey);
            if (!mls) { mls = newComboCount(); matchpointLeaderStats.set(mlKey, mls); }
            bumpCombo(mls, o);
          }

          // Roles on team at matchpoint
          for (const seat of passed.teamSeats) {
            const r = seatRole[seat];
            if (!r || r === 'unknown') continue;
            const camp = campOf(r);
            const cs = camp === 'good' ? '藍' : camp === 'evil' ? '紅' : '?';
            const rmtKey = `${stateBefore}|${ROLE_ZH[r]}(${cs})|on_team`;
            let rmt = roleMatchpointTeamStats.get(rmtKey);
            if (!rmt) { rmt = newComboCount(); roleMatchpointTeamStats.set(rmtKey, rmt); }
            bumpCombo(rmt, o);
          }
        }

        if (passed.questResult.success) blueWins++;
        else redWins++;
      }

      // Vote behavior at matchpoint missions (any proposal in this round)
      if (stateBefore !== 'no_match') {
        for (const m of missions) {
          if (!m.votes) continue;
          const teamSet = new Set<number>(m.teamSeats);
          for (let seat = 1; seat <= 10; seat++) {
            const v = m.votes[seat - 1];
            if (v !== 'approve' && v !== 'reject') continue;
            const camp = seatCamp[seat];
            if (camp === null) continue;
            const onTeam = teamSet.has(seat);
            const stateOnLabel = `${stateBefore}|${camp}|${onTeam ? 'on' : 'off'}|${v}`;
            let mvs = matchpointVoteStats.get(stateOnLabel);
            if (!mvs) { mvs = newComboCount(); matchpointVoteStats.set(stateOnLabel, mvs); }
            bumpCombo(mvs, o);
          }
        }
      }
    }

    // First matchpoint occurrence
    if (firstMatchpointSide === null) {
      let nms = reachMatchpointStats.get('never');
      if (!nms) { nms = newComboCount(); reachMatchpointStats.set('never', nms); }
      bumpCombo(nms, o);
    } else {
      let nms = reachMatchpointStats.get(firstMatchpointSide);
      if (!nms) { nms = newComboCount(); reachMatchpointStats.set(firstMatchpointSide, nms); }
      bumpCombo(nms, o);

      const fmKey = `${firstMatchpointSide}@R${firstMatchpointRound}`;
      let fms = matchpointFirstStats.get(fmKey);
      if (!fms) { fms = newComboCount(); matchpointFirstStats.set(fmKey, fms); }
      bumpCombo(fms, o);
    }

    // Game length
    let gls = gameLengthStats.get(lastRound);
    if (!gls) { gls = newComboCount(); gameLengthStats.set(lastRound, gls); }
    bumpCombo(gls, o);

    // Total fails buckets
    const failBucket = totalFails === 0 ? '0' : totalFails === 1 ? '1' : totalFails === 2 ? '2' : totalFails >= 3 ? '3+' : 'NA';
    let fps = failsPerGameStats.get(failBucket);
    if (!fps) { fps = newComboCount(); failsPerGameStats.set(failBucket, fps); }
    bumpCombo(fps, o);

    // Reached R5?
    const reachedR5 = lastRound >= 5;
    const r5Key = reachedR5 ? 'reached_R5' : 'ended_before_R5';
    let r5s = reachR5Stats.get(r5Key);
    if (!r5s) { r5s = newComboCount(); reachR5Stats.set(r5Key, r5s); }
    bumpCombo(r5s, o);

    // R5 entry state
    if (reachedR5) {
      // State at R5 entry = state before R5 was played
      // We compute from final blueWins+redWins; but we want pre-R5. Easier: re-walk to R4.
      let bw = 0;
      let rw = 0;
      for (let r2 = 1; r2 <= 4; r2++) {
        const ms = missionsByRound[r2];
        if (!ms) continue;
        const p = ms.find((mm) => mm.passed && mm.questResult);
        if (p && p.questResult) {
          if (p.questResult.success) bw++;
          else rw++;
        }
      }
      const r5StateKey = classifyMatchpoint(bw, rw);
      let r5ms = r5MatchpointStats.get(r5StateKey);
      if (!r5ms) { r5ms = newComboCount(); r5MatchpointStats.set(r5StateKey, r5ms); }
      bumpCombo(r5ms, o);
    }
  }

  const t1 = Date.now();
  const dur = ((t1 - t0) / 1000).toFixed(1);

  const fm = frontmatter({
    loopIter: LOOP_ITER,
    feature: FEATURE,
    scriptPath: SCRIPT_PATH,
    scriptRunStartMs: t0,
    outcomeCounts,
    totalRealGamesLoaded: realGames.length,
  });

  const lines: string[] = [];
  lines.push(fm.trimEnd());
  lines.push('');
  lines.push(`# Feature Study (re-cut) — 聽牌局 matchpoint × 3 outcome (loop ${LOOP_ITER})`);
  lines.push('');

  lines.push('## 0. 對齊 Edward 2026-04-25 directive');
  lines.push('');
  lines.push('Re-cut L90 (matchpoint endgame strategy) by 3 outcomes.');
  lines.push('問題：');
  lines.push('1. 藍方 2-x 聽牌（即下一任務勝即三藍勝）→ 三藍活 vs 三藍死分布？(很多三藍死局是「藍方任務贏了 + 刺中梅林」場景)');
  lines.push('2. 紅方 x-2 聽牌 → 三紅率？vs baseline');
  lines.push('3. 雙聽 2-2 → 該局 outcome？');
  lines.push('4. 從未到聽牌（直接拼三紅或藍方一氣呵成）→ 哪個 outcome？');
  lines.push('5. 聽牌 mission 隊長角色 × outcome');
  lines.push('');

  lines.push('## 1. 數據來源');
  lines.push('');
  lines.push(`- Firestore \`games_v2\` (read-only)`);
  lines.push(`- Total real games: **${realGames.length}**`);
  lines.push(`- 含 mission 資料場數: ${gamesAnalyzed}`);
  lines.push(`- 10p: ${games10p}`);
  lines.push(`- 跑時間: ${dur} 秒`);
  lines.push('');
  lines.push('| Outcome | N | % |');
  lines.push('|---|---|---|');
  for (const o of OUTCOME3_ORDER) {
    lines.push(`| ${OUTCOME3_LABELS[o]} | ${outcomeCounts[o]} | ${pct(outcomeCounts[o], outcomeCounts.total)}% |`);
  }
  lines.push('');

  const baseRedPct = pctNum(outcomeCounts.three_red, outcomeCounts.total);
  const baseBlueAlivePct = pctNum(outcomeCounts.three_blue_alive, outcomeCounts.total);
  const baseBlueDeadPct = pctNum(outcomeCounts.three_blue_dead, outcomeCounts.total);

  lines.push(`Baseline: 三紅=${baseRedPct.toFixed(2)}% · 三藍活=${baseBlueAlivePct.toFixed(2)}% · 三藍死=${baseBlueDeadPct.toFixed(2)}%`);
  lines.push('');

  lines.push('## 2. 第一次到達聽牌的狀態 × 3 outcome');
  lines.push('');
  lines.push('| 第一次聽牌側 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  for (const k of ['blue_match', 'red_match', 'double_match', 'never']) {
    const c = reachMatchpointStats.get(k);
    if (!c) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 3. 第一次聽牌側 × Round × 3 outcome (sorted by N)');
  lines.push('');
  lines.push('| 聽牌側 / Round | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const fmSorted = [...matchpointFirstStats.entries()].sort((a, b) => b[1].total - a[1].total);
  for (const [k, c] of fmSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 4. Scoreboard (進場 mission 前的比分) × 3 outcome');
  lines.push('');
  lines.push('| Score (blue-red) | N (mission instances) | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const sbSorted = [...scoreboardStats.entries()].sort((a, b) => {
    const [ab, ar] = a[0].split('-').map(Number);
    const [bb, br] = b[0].split('-').map(Number);
    if (ab + ar !== bb + br) return ab + ar - (bb + br);
    return ab - bb;
  });
  for (const [k, c] of sbSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 5. 聽牌 mission 結果 × 3 outcome');
  lines.push('');
  lines.push('| 聽牌側 / mission | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const mpmSorted = [...matchpointMissionStats.entries()].sort((a, b) => b[1].total - a[1].total);
  for (const [k, c] of mpmSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 6. 聽牌 mission 隊長角色 × 3 outcome (top 30 by N)');
  lines.push('');
  lines.push('| 聽牌狀態 / 隊長 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const mlSorted = [...matchpointLeaderStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  for (const [k, c] of mlSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7. 聽牌局投票行為 × camp × on/off team × 3 outcome');
  lines.push('');
  lines.push('### 7.1 藍 2-x 聽牌：紅方 off-team approve（紅外白）');
  lines.push('');
  lines.push('| 投票 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  for (const v of ['approve', 'reject']) {
    const c = matchpointVoteStats.get(`blue_match|red|off|${v}`);
    if (!c) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| 紅方下隊 ${v} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 7.2 紅 x-2 聽牌：藍方 on-team reject（藍內黑）');
  lines.push('');
  lines.push('| 投票 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  for (const v of ['approve', 'reject']) {
    const c = matchpointVoteStats.get(`red_match|blue|on|${v}`);
    if (!c) continue;
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| 藍方上隊 ${v} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('### 7.3 雙聽 2-2 投票');
  lines.push('');
  lines.push('| 投票 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  for (const camp of ['blue', 'red']) {
    for (const onOff of ['on', 'off']) {
      for (const v of ['approve', 'reject']) {
        const c = matchpointVoteStats.get(`double_match|${camp}|${onOff}|${v}`);
        if (!c || c.total < 30) continue;
        const tr = pctNum(c.three_red, c.total);
        const tba = pctNum(c.three_blue_alive, c.total);
        const tbd = pctNum(c.three_blue_dead, c.total);
        lines.push(`| 雙聽 ${camp}/${onOff} ${v} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
      }
    }
  }
  lines.push('');

  lines.push('## 7.5 局終 round × 3 outcome（遊戲長度）');
  lines.push('');
  lines.push('| 結束 round | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const glSorted = [...gameLengthStats.entries()].sort((a, b) => a[0] - b[0]);
  for (const [k, c] of glSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| R${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7.6 全局 fail 任務數 × 3 outcome');
  lines.push('');
  lines.push('| Fail 任務數 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const fpSorted = [...failsPerGameStats.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  for (const [k, c] of fpSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7.7 是否到達 R5 × 3 outcome');
  lines.push('');
  lines.push('| 狀態 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  for (const [k, c] of reachR5Stats.entries()) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7.8 進 R5 時的 matchpoint 狀態 × 3 outcome');
  lines.push('');
  lines.push('| R5 進場狀態 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  for (const [k, c] of r5MatchpointStats.entries()) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7.9 Round × 聽牌狀態 × 任務 passed/failed × 3 outcome (top 30 by N)');
  lines.push('');
  lines.push('| Key | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const rmpSorted = [...roundMpStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  for (const [k, c] of rmpSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 7.10 聽牌 mission 上隊角色 × 3 outcome (top 30 by N)');
  lines.push('');
  lines.push('| 狀態 / 角色 / 上隊 | N | 三紅% | 三藍活% | 三藍死% |');
  lines.push('|---|---|---|---|---|');
  const rmtSorted = [...roleMatchpointTeamStats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  for (const [k, c] of rmtSorted) {
    const tr = pctNum(c.three_red, c.total);
    const tba = pctNum(c.three_blue_alive, c.total);
    const tbd = pctNum(c.three_blue_dead, c.total);
    lines.push(`| ${k} | ${c.total} | ${tr.toFixed(2)} | ${tba.toFixed(2)} | ${tbd.toFixed(2)} |`);
  }
  lines.push('');

  lines.push('## 8. 顯著模式');
  lines.push('');
  lines.push('### 8.1 藍方聽牌局：三藍活 vs 三藍死 ratio');
  lines.push('');
  const blueMatch = reachMatchpointStats.get('blue_match');
  if (blueMatch) {
    const blueDeadRate = pctNum(blueMatch.three_blue_dead, blueMatch.total);
    const blueAliveRate = pctNum(blueMatch.three_blue_alive, blueMatch.total);
    const blueRedRate = pctNum(blueMatch.three_red, blueMatch.total);
    lines.push(`藍方聽牌 (blue_match first) N=${blueMatch.total}:`);
    lines.push(`- 三紅率 (紅 fail 任務翻盤) = ${blueRedRate.toFixed(2)}% (Δ ${(blueRedRate - baseRedPct).toFixed(2)} vs baseline)`);
    lines.push(`- 三藍活率 = ${blueAliveRate.toFixed(2)}% (Δ ${(blueAliveRate - baseBlueAlivePct).toFixed(2)})`);
    lines.push(`- 三藍死率 = ${blueDeadRate.toFixed(2)}% (Δ ${(blueDeadRate - baseBlueDeadPct).toFixed(2)})`);
    lines.push(`- 在所有「藍方任務勝」中刺殺命中率 = ${pct(blueMatch.three_blue_dead, blueMatch.three_blue_dead + blueMatch.three_blue_alive)}%`);
    lines.push('');
  }

  lines.push('### 8.2 紅方聽牌局：三紅 vs 其他');
  lines.push('');
  const redMatch = reachMatchpointStats.get('red_match');
  if (redMatch) {
    const redRate = pctNum(redMatch.three_red, redMatch.total);
    const blueAliveRate = pctNum(redMatch.three_blue_alive, redMatch.total);
    const blueDeadRate = pctNum(redMatch.three_blue_dead, redMatch.total);
    lines.push(`紅方聽牌 (red_match first) N=${redMatch.total}:`);
    lines.push(`- 三紅率 = ${redRate.toFixed(2)}% (Δ ${(redRate - baseRedPct).toFixed(2)})`);
    lines.push(`- 三藍活率 = ${blueAliveRate.toFixed(2)}% (Δ ${(blueAliveRate - baseBlueAlivePct).toFixed(2)})`);
    lines.push(`- 三藍死率 = ${blueDeadRate.toFixed(2)}% (Δ ${(blueDeadRate - baseBlueDeadPct).toFixed(2)})`);
  }
  lines.push('');

  lines.push('## 9. AI prior schema');
  lines.push('');
  lines.push('```typescript');
  lines.push('// PriorMatchpoint_3outcome: P(outcome | matchpoint_state, round)');
  lines.push('// AI 是紅方 + 已 1 fail + R3 即將進入 R3 ?');
  lines.push('// AI 用「state=2-1 進 R4」的 P(三紅) 評估「拼這把 fail」vs 「保留刺殺」的 EV');
  lines.push('```');
  lines.push('');

  lines.push('## 10. Limitations');
  lines.push('');
  lines.push('- 「mission_passed/failed」是 questResult.success；少數場 questResult 缺失 → 跳過');
  lines.push('- scoreboard 的 N 為 mission instance 計數（一場可貢獻 5 instance）');
  lines.push('- vote 行為只在「該 mission 有 votes」時計入；歷史 Sheets votes 偶爾 null');
  lines.push('');

  lines.push('## 11. Invariant');
  lines.push('');
  lines.push('- [x] Read-only Firestore');
  lines.push('- [x] 不動 production code');
  lines.push('- [x] 3-outcome 拆分對齊 Edward directive');
  lines.push('');

  lines.push(`_Generated by ${SCRIPT_PATH}; loop ${LOOP_ITER}; ${dur}s runtime._`);
  lines.push('');

  fs.writeFileSync(OUTPUT_PATH, lines.join('\n'));
  console.log(`[loop ${LOOP_ITER}] wrote ${OUTPUT_PATH} — ${lines.length} lines, dur ${dur}s`);
  console.log(`outcome counts: red=${outcomeCounts.three_red} blueAlive=${outcomeCounts.three_blue_alive} blueDead=${outcomeCounts.three_blue_dead} total=${outcomeCounts.total}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
