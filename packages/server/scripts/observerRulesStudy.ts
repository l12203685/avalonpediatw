/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 旁觀規則（`src/ai/ObserverRules.ts`；站長 2026-11-30）在真人局的基準比例：誰在破、破了之後有沒有被抓。
 *
 *   cd packages/server && npx tsx scripts/observerRulesStudy.ts [--json out.json] [--md out.md]
 *
 * 真人局 = games_cache.json 嚴格重播（`datasetReplay`，百科AI 局不算；10 人局；網站標成壞局／事故的不算）。
 * 兩邊都強 = 藍方 6 座位、紅方 4 座位開打前 PR 平均都 ≥ 55（第 1A 節的參考）。
 * 每一個非強制提議（隊長）與它的每一張贊成票（票可靠的提議）用公開確定層判斷破了哪一條；強制局另外列（站長說的尾家故意表壞）。
 * 「被抓」：破規則的人之後被別人（非強制）提議放上隊的比例 vs 同一局、同陣營沒破的人在同一個時間點之後的比例；
 * 之後被湖的比例；藍方破的人三藍之後被刺的比例。另列破規則的人真的是紅的比例（信念要不要當成強證據）。
 * 只輸出彙總。
 */
import * as fs from 'fs';
import * as path from 'path';
import { replayGamesFromDataset, type DatasetHeader, type DatasetTuple } from '../src/ai/benchmark/datasetReplay';
import { buildReplayObservation, seatId } from '../src/ai/benchmark/replayObservation';
import { campOf, type ReplayGame } from '../src/ai/benchmark/sheetsReplay';
import { buildPublicCertainty } from '../src/ai/belief/Certainty';
import { observerTeamBreach, observerVoteBreach, seriousHumanError } from '../src/ai/ObserverRules';
import { DEFAULT_AGENT_TUNING } from '../src/ai/AgentTuning';
import { bayesOptionsOf, bayesRedShare } from '../src/ai/belief/BayesBelief';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

const CLS = (role: string): string => (role === 'loyal' || role === 'percival' || role === 'merlin' ? role : role);
type Acc = Record<string, number>;
const inc = (a: Acc, k: string, n = 1): void => { a[k] = (a[k] ?? 0) + n; };

interface Viol { seat: number; rule: string; gi: number; at: number; strong: boolean }

function laterInclusion(game: ReplayGame, seat: number, after: number): [number, number] {
  let n = 0;
  let inn = 0;
  for (const p of game.proposals) {
    if (p.globalIndex <= after || p.forced || p.leaderSeat === seat) continue;
    n++;
    if (p.teamSeats.includes(seat)) inn++;
  }
  return [inn, n];
}

function main(): void {
  const root = path.resolve(__dirname, '..');
  const dataset = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8')) as DatasetHeader & { games: readonly DatasetTuple[] };
  const games = replayGamesFromDataset(dataset).games.filter((g) => g.game.playerCount === 10 && !g.noteTags.some((t) => t === 'flag:badGame' || t === 'flag:incident'));
  const A: Acc = {};
  const SHE_GAMES = new Set<number>();
  const SHE_STRONG = new Set<number>();
  const viols: Viol[] = [];
  games.forEach((d, gi) => {
    const g = d.game;
    const red = (s: number): boolean => campOf(g.seatRoles[s - 1]) === 'evil';
    let strong = false;
    if (d.prs) {
      const bs = d.prs.filter((_, i) => !red(i + 1));
      const rs = d.prs.filter((_, i) => red(i + 1));
      strong = bs.length === 6 && rs.length === 4 && bs.reduce((a, c) => a + c, 0) / 6 >= 55 && rs.reduce((a, c) => a + c, 0) / 4 >= 55;
    }
    const tiers = strong ? ['all', 'strong'] : ['all'];
    // 湖：公開確定的紅／好；還湖（上一湖說持湖者壞、目標公開確定好）；後面還有沒有湖。
    g.lakes.forEach((l, li) => {
      if (l.holderSeat == null || l.targetSeat == null) return;
      let obs;
      try { obs = buildReplayObservation(g, l.holderSeat, { kind: 'lake', lake: li }); } catch { return; }
      const pub = buildPublicCertainty(obs);
      if (pub.worlds('L1*').length === 0) return;
      const t = seatId(l.targetSeat);
      const role = CLS(g.seatRoles[l.holderSeat - 1]);
      const prev = g.lakes[li - 1];
      const accused = !!prev && prev.targetSeat === l.holderSeat && prev.claim === 'evil';
      const follows = l.round + 2 <= 5;
      const pubGood = pub.isCertGood(t);
      const pubRed = pub.isCertRed(t);
      if (pub.isCertRed(seatId(l.holderSeat))) {
        const tr = campOf(g.seatRoles[l.targetSeat - 1]) === 'evil';
        const cls = pubRed ? 'pubRed' : pubGood ? 'pubGood' : tr ? 'redMate' : 'otherBlue';
        for (const tt of tiers) { inc(A, `${tt}|exposed|lake|n`); inc(A, `${tt}|exposed|lake|${cls}`); if (accused) inc(A, `${tt}|exposed|lake|accused|${cls}`); }
        return;
      }
      const anyGoodValid = pub.certGood('L1*').some((id) => id !== seatId(l.holderSeat!) && !g.lakes.slice(0, li).some((x) => seatId(x.holderSeat!) === id || seatId(x.targetSeat!) === id));
      for (const tt of tiers) {
        inc(A, `${tt}|lake|${role}|n`);
        if (pubRed) inc(A, `${tt}|lake|${role}|pubRed`);
        if (pubGood) inc(A, `${tt}|lake|${role}|pubGood|${accused ? 'A2' : 'noA2'}|${follows ? 'next' : 'last'}`);
        if (accused && anyGoodValid) { inc(A, `${tt}|lake|${role}|A2spot|${follows ? 'next' : 'last'}`); if (pubGood) inc(A, `${tt}|lake|${role}|A2ret|${follows ? 'next' : 'last'}`); }
      }
      const at = g.proposals.find((p) => p.round === l.round && p.wentOnMission)?.globalIndex ?? 0;
      if (pubRed) viols.push({ seat: l.holderSeat, rule: 'OBS-LR', gi, at, strong });
      if (pubGood && !accused) viols.push({ seat: l.holderSeat, rule: 'OBS-LG', gi, at, strong });
    });
    g.proposals.forEach((p, i) => {
      const obs = buildReplayObservation(g, p.leaderSeat, { kind: 'team_select', proposal: i });
      const pub = buildPublicCertainty(obs);
      const team = p.teamSeats.map(seatId);
      const role = CLS(g.seatRoles[p.leaderSeat - 1]);
      const forced = p.forced;
      const tb0 = observerTeamBreach(obs, team, pub);
      const lExposed = pub.isCertRed(seatId(p.leaderSeat));
      if (lExposed) for (const t of tiers) { inc(A, `${t}|exposed|prop|${forced ? 'forced' : 'open'}|n`); if (tb0) inc(A, `${t}|exposed|prop|${forced ? 'forced' : 'open'}|${tb0}`); }
      const tb = lExposed ? null : tb0;
      for (const t of tiers) {
        inc(A, `${t}|prop|${forced ? 'forced' : 'open'}|${role}|n`);
        if (tb) inc(A, `${t}|prop|${forced ? 'forced' : 'open'}|${role}|${tb}`);
        if (tb && !forced) inc(A, `${t}|prop|open|${role}|R${p.round}A${p.attempt}|${tb}`);
      }
      if (tb && !forced) viols.push({ seat: p.leaderSeat, rule: tb, gi, at: p.globalIndex, strong });
      // 真人嚴重失誤（站長 11/30）：紅方已兩敗、非強制、公開必敗的隊、隊長還沒被公開證明是紅。
      if (seriousHumanError(obs, team, seatId(p.leaderSeat), pub)) {
        for (const t of tiers) {
          inc(A, `${t}|she|props`); inc(A, `${t}|she|leader|${role}`);
          if (p.wentOnMission) inc(A, `${t}|she|went`);
          if (p.votesReliable) for (let v = 1; v <= 10; v++) { const vr = CLS(g.seatRoles[v - 1]); inc(A, `${t}|she|votes|${vr}`); if (p.votes[v - 1]) inc(A, `${t}|she|appr|${vr}`); }
        }
        SHE_GAMES.add(gi);
        if (strong) SHE_STRONG.add(gi);
      }
      if (forced || !p.votesReliable) return;
      const vobs = buildReplayObservation(g, p.leaderSeat, { kind: 'team_vote', proposal: i });
      const mf = pub.provablyFailable(team, p.round);
      for (let v = 1; v <= 10; v++) {
        const vr = CLS(g.seatRoles[v - 1]);
        const on = p.teamSeats.includes(v) ? 'on' : 'off';
        const approve = p.votes[v - 1];
        const vExposed = pub.isCertRed(seatId(v));
        if (vExposed) for (const t of tiers) { if (mf) { inc(A, `${t}|exposed|vote|mf|n`); if (approve) inc(A, `${t}|exposed|vote|mf|appr`); } }
        const vb = vExposed ? null : observerVoteBreach(vobs, seatId(v), team, pub, { withKV: true });
        for (const t of tiers) {
          inc(A, `${t}|vote|${vr}|n`);
          if (mf) { inc(A, `${t}|vote|mustFail|${vr}|${on}|n`); if (approve) inc(A, `${t}|vote|mustFail|${vr}|${on}|appr`); }
          if (vb) { inc(A, `${t}|vote|spot|${vr}|${vb}|n`); if (approve) inc(A, `${t}|vote|${vr}|${vb}`); }
          if (vb && approve) inc(A, `${t}|vote|${vr}|R${p.round}|${vb}`);
        }
        if (vb && approve) viols.push({ seat: v, rule: vb, gi, at: p.globalIndex, strong });
        // 候選（還沒寫成規則）：OBS-RJ 反對公開確定不可能失敗的隊；OBS-AR 贊成帶了公開確定的紅、但不是必敗的隊（第 4 局要兩張）。
        {
          const goodSet = new Set(pub.certGood('L1*'));
          const passes = team.filter((id) => !goodSet.has(id)).length < pub.failsRequired(p.round);
          const fails = g.quests.filter((q) => q.round < p.round && q.failed).length;
          const wins = g.quests.filter((q) => q.round < p.round && !q.failed).length;
          const dm = fails >= 2 || wins >= 2 ? 'key' : 'open';
          const pubRedOn = team.some((id) => pub.isCertRed(id)) && !mf;
          for (const t of tiers) {
            if (passes) { inc(A, `${t}|cand|${vr}|OBS-RJ|${dm}|n`); if (!approve) inc(A, `${t}|cand|${vr}|OBS-RJ|${dm}`); }
            if (pubRedOn) { inc(A, `${t}|cand|${vr}|OBS-AR|${dm}|n`); if (approve) inc(A, `${t}|cand|${vr}|OBS-AR|${dm}`); }
          }
          if (passes && !approve) viols.push({ seat: v, rule: 'OBS-RJ', gi, at: p.globalIndex, strong });
          if (pubRedOn && approve) viols.push({ seat: v, rule: 'OBS-AR', gi, at: p.globalIndex, strong });
        }
      }
    });
  });
  // 被抓、真的是紅
  const C: Acc = {};
  const seen = new Set<string>();
  for (const x of viols) {
    const key = `${x.gi}|${x.seat}|${x.rule}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const g = games[x.gi].game;
    const isRed = campOf(g.seatRoles[x.seat - 1]) === 'evil';
    const tiers = x.strong ? ['all', 'strong'] : ['all'];
    const [inn, n] = laterInclusion(g, x.seat, x.at);
    // 同一局同陣營、沒破這一條的人，同一個時間點之後
    let cin = 0;
    let cn = 0;
    for (let s = 1; s <= 10; s++) {
      if (s === x.seat || (campOf(g.seatRoles[s - 1]) === 'evil') !== isRed) continue;
      if (viols.some((y) => y.gi === x.gi && y.seat === s)) continue;
      const [a, b] = laterInclusion(g, s, x.at);
      cin += a; cn += b;
    }
    // 信念：之後第一個非強制提議的投票點，其他忠臣座位對破規則的人說的紅機率（前：破規則那一刻）。
    let pb = 0; let pa = 0; let nb = 0;
    const next = g.proposals.find((p) => p.globalIndex > x.at && !p.forced);
    const here = g.proposals.find((p) => p.globalIndex === x.at);
    if (next && here && !here.forced) {
      for (let s = 1; s <= 10; s++) {
        if (s === x.seat || g.seatRoles[s - 1] !== 'loyal') continue;
        const opts = bayesOptionsOf(DEFAULT_AGENT_TUNING);
        const b = bayesRedShare(buildReplayObservation(g, s, { kind: 'team_vote', proposal: g.proposals.indexOf(here) }), opts).get(seatId(x.seat)) ?? 0.5;
        const a = bayesRedShare(buildReplayObservation(g, s, { kind: 'team_vote', proposal: g.proposals.indexOf(next) }), opts).get(seatId(x.seat)) ?? 0.5;
        pb += b; pa += a; nb++;
      }
    }
    const laked = g.lakes.some((l) => l.targetSeat === x.seat && g.proposals.find((p) => p.round === l.round && p.wentOnMission)!.globalIndex >= x.at);
    for (const t of tiers) {
      const r = x.rule;
      inc(C, `${t}|${r}|actors`); if (isRed) inc(C, `${t}|${r}|red`);
      inc(C, `${t}|${r}|${isRed ? 'red' : 'blue'}|laterIn`, inn); inc(C, `${t}|${r}|${isRed ? 'red' : 'blue'}|laterN`, n);
      inc(C, `${t}|${r}|${isRed ? 'red' : 'blue'}|ctrlIn`, cin); inc(C, `${t}|${r}|${isRed ? 'red' : 'blue'}|ctrlN`, cn);
      if (laked) inc(C, `${t}|${r}|${isRed ? 'red' : 'blue'}|laked`);
      if (!isRed && g.assassinTargetSeat !== undefined) { inc(C, `${t}|${r}|blue|killN`); if (g.assassinTargetSeat === x.seat) inc(C, `${t}|${r}|blue|killed`); }
      inc(C, `${t}|${r}|${isRed ? 'red' : 'blue'}|n`);
      if (nb) { inc(C, `${t}|${r}|pb`, pb / nb); inc(C, `${t}|${r}|pa`, pa / nb); inc(C, `${t}|${r}|pn`); if (isRed) inc(C, `${t}|${r}|py`); }
    }
  }
  const out = { games: games.length, A, C, seriousHumanErrorGames: SHE_GAMES.size, seriousHumanErrorStrongGames: SHE_STRONG.size };
  const j = arg('--json');
  if (j) fs.writeFileSync(j, JSON.stringify(out, null, 1));
  const roles = ['loyal', 'percival', 'merlin', 'assassin', 'morgana', 'mordred', 'oberon'];
  const lines: string[] = [];
  for (const t of ['strong', 'all']) {
    lines.push(`\n## ${t === 'strong' ? '兩邊都強' : '全部真人'}`);
    lines.push('| 動作 | ' + roles.join(' | ') + ' |');
    lines.push('|---|' + roles.map(() => '---|').join(''));
    for (const kind of ['open', 'forced']) {
      for (const r of ['OBS-T', 'OBS-K', 'OBS-PR']) {
        lines.push(`| 提議（${kind === 'open' ? '非強制' : '強制'}）${r} | ` + roles.map((ro) => `${A[`${t}|prop|${kind}|${ro}|${r}`] ?? 0}／${A[`${t}|prop|${kind}|${ro}|n`] ?? 0}`).join(' | ') + ' |');
      }
    }
    for (const r of ['OBS-V', 'OBS-KV', 'OBS-P3', 'OBS-L1']) {
      lines.push(`| 贊成 ${r}（贊成／遇到） | ` + roles.map((ro) => `${A[`${t}|vote|${ro}|${r}`] ?? 0}／${A[`${t}|vote|spot|${ro}|${r}|n`] ?? 0}`).join(' | ') + ' |');
    }
    for (const on of ['on', 'off']) {
      lines.push(`| 公開必敗的隊，${on === 'on' ? '隊上' : '隊外'}贊成 | ` + roles.map((ro) => `${A[`${t}|vote|mustFail|${ro}|${on}|appr`] ?? 0}／${A[`${t}|vote|mustFail|${ro}|${on}|n`] ?? 0}`).join(' | ') + ' |');
    }
    for (const r of ['OBS-RJ', 'OBS-AR']) for (const dm of ['key', 'open']) {
      lines.push(`| 候選 ${r}（${dm === 'key' ? '聽牌局' : '其他'}；做了／遇到） | ` + roles.map((ro) => `${A[`${t}|cand|${ro}|${r}|${dm}`] ?? 0}／${A[`${t}|cand|${ro}|${r}|${dm}|n`] ?? 0}`).join(' | ') + ' |');
    }
    lines.push('\n| 湖（持湖者） | ' + roles.join(' | ') + ' |');
    lines.push('|---|' + roles.map(() => '---|').join(''));
    lines.push('| 湖公開確定的紅 | ' + roles.map((ro) => `${A[`${t}|lake|${ro}|pubRed`] ?? 0}／${A[`${t}|lake|${ro}|n`] ?? 0}`).join(' | ') + ' |');
    for (const a2 of ['A2', 'noA2']) for (const f of ['next', 'last']) {
      lines.push(`| 湖公開確定的好（${a2 === 'A2' ? '上一湖說持湖者壞' : '其他'}、${f === 'next' ? '後面還有湖' : '最後一湖'}） | ` + roles.map((ro) => `${A[`${t}|lake|${ro}|pubGood|${a2}|${f}`] ?? 0}`).join(' | ') + ' |');
    }
    for (const f of ['next', 'last']) {
      lines.push(`| 還湖：上一湖說持湖者壞、有公開確定的好可湖（${f === 'next' ? '後面還有湖' : '最後一湖'}）：湖了好／遇到 | ` + roles.map((ro) => `${A[`${t}|lake|${ro}|A2ret|${f}`] ?? 0}／${A[`${t}|lake|${ro}|A2spot|${f}`] ?? 0}`).join(' | ') + ' |');
    }
    lines.push(`\n已經被公開證明是紅的座位：非強制提議 ${A[`${t}|exposed|prop|open|n`] ?? 0}（公開必敗 ${A[`${t}|exposed|prop|open|OBS-T`] ?? 0}、被支配 ${A[`${t}|exposed|prop|open|OBS-K`] ?? 0}、帶公開紅 ${A[`${t}|exposed|prop|open|OBS-PR`] ?? 0}）；`
      + `強制提議 ${A[`${t}|exposed|prop|forced|n`] ?? 0}（公開必敗 ${A[`${t}|exposed|prop|forced|OBS-T`] ?? 0}）；公開必敗的隊贊成 ${A[`${t}|exposed|vote|mf|appr`] ?? 0}／${A[`${t}|exposed|vote|mf|n`] ?? 0}；`
      + `湖 ${A[`${t}|exposed|lake|n`] ?? 0} 次：紅方隊友 ${A[`${t}|exposed|lake|redMate`] ?? 0}、公開確定的好 ${A[`${t}|exposed|lake|pubGood`] ?? 0}（其中被上一湖說壞 ${A[`${t}|exposed|lake|accused|pubGood`] ?? 0}）、公開確定的紅 ${A[`${t}|exposed|lake|pubRed`] ?? 0}、其他藍 ${A[`${t}|exposed|lake|otherBlue`] ?? 0}`);
    lines.push('\n| 規則 | 破的人 | 真的是紅 | 紅：之後被放上隊（對照） | 藍：之後被放上隊（對照） | 紅被湖 | 藍被湖 | 藍被刺 | 忠臣信念：破之前→之後（真的紅） |');
    lines.push('|---|---|---|---|---|---|---|---|---|');
    for (const r of ['OBS-T', 'OBS-K', 'OBS-PR', 'OBS-V', 'OBS-KV', 'OBS-P3', 'OBS-L1', 'OBS-LR', 'OBS-LG', 'OBS-RJ', 'OBS-AR']) {
      const g = (k: string): number => C[`${t}|${r}|${k}`] ?? 0;
      const pc = (a: number, b: number): string => (b ? `${((100 * a) / b).toFixed(1)}%` : '—');
      const bel = g('pn') ? `${(g('pb') / g('pn')).toFixed(2)}→${(g('pa') / g('pn')).toFixed(2)}（${(g('py') / g('pn')).toFixed(2)}）` : '—';
      lines.push(`| ${r} | ${g('actors')} | ${pc(g('red'), g('actors'))} | ${pc(g('red|laterIn'), g('red|laterN'))}（${pc(g('red|ctrlIn'), g('red|ctrlN'))}） | ${pc(g('blue|laterIn'), g('blue|laterN'))}（${pc(g('blue|ctrlIn'), g('blue|ctrlN'))}） | ${pc(g('red|laked'), g('red|n'))} | ${pc(g('blue|laked'), g('blue|n'))} | ${pc(g('blue|killed'), g('blue|killN'))} | ${bel} |`);
    }
  }
  for (const t of ['strong', 'all']) {
    lines.push(`\n真人嚴重失誤（${t === 'strong' ? '兩邊都強' : '全部真人'}；紅方已兩敗、非強制、公開必敗的隊、隊長還沒被證明是紅）：提議 ${A[`${t}|she|props`] ?? 0} 次（${t === 'strong' ? SHE_STRONG.size : SHE_GAMES.size} 局），通過出任務 ${A[`${t}|she|went`] ?? 0} 次；`
      + `隊長 ${roles.map((r) => `${r} ${A[`${t}|she|leader|${r}`] ?? 0}`).join('、')}；贊成／投票 ${roles.map((r) => `${r} ${A[`${t}|she|appr|${r}`] ?? 0}/${A[`${t}|she|votes|${r}`] ?? 0}`).join('、')}`);
  }
  const md = lines.join('\n') + '\n';
  console.log(md);
  const m = arg('--md');
  if (m) fs.writeFileSync(m, md);
}

main();
