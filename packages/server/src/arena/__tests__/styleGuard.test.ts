/**
 * 騎士的風格只能在差不多好的選項裡挑（`styleNearEqual`，styleGuard.ts；#595、#678）。
 */
import { describe, expect, it } from 'vitest';
import type { AgentTuning } from '../../ai/AgentTuning';
import { bayesOptionsOf } from '../../ai/belief/BayesBelief';
import { lakeValueChoice, LAKE_SAME } from '../../ai/LakeValue';
import { teamsWithMe } from '../../ai/LoyalInterval';
import { merlinSeatLoyalObs } from '../../ai/MerlinLoyalBase';
import { safeChance } from '../../ai/R4MatchPoint';
import { observationOf } from '../../ai/scenarios/scenarioSuite';
import { ids, NAMES, ON_TEAM, randomSpot, spot, TABLES as DEFAULTS } from '../../ai/scenarios/testSpots';
import { nearRatio, recordView } from '../../ai/SelfCheck';
import { roundStake } from '../../ai/TeamFloor';
import type { PlayerObservation } from '../../ai/types';
import { guardedLakeTarget, residualBlueVote, residualTeam, type KnightPolicy } from '../knightAgent';
import { RESIDUAL_VERSION, ResidualPolicy } from '../residual';
import { styleVoteOpen } from '../styleGuard';

const SLOW = 300_000;
/** 三個位元都開，不看預設。 */
const TABLES: Record<string, AgentTuning> = Object.fromEntries(Object.entries(DEFAULTS).map(([k, t]) => [k, { ...t, styleNearEqual: 7 }]));
const key = (t: readonly string[]): string => [...t].sort().join(',');
/** 極端的風格：最喜歡帶最可疑的人；投票永遠和引擎相反。 */
const extreme = (tuning: AgentTuning): KnightPolicy => Object.assign(Object.create(new ResidualPolicy({ version: RESIDUAL_VERSION }, tuning)) as KnightPolicy, {
  rankTeams: (obs: PlayerObservation, engine: readonly string[], top = 3) => teamsWithMe(tuning, obs, engine.length)
    .map((team) => ({ team, p: 1 - (safeChance(obs, team, 1, bayesOptionsOf(tuning)) ?? 0) })).sort((a, b) => b.p - a.p).slice(0, top),
  vote: (_: PlayerObservation, engine: boolean) => !engine,
});
/** 照名次全部看（極端的風格喜歡的隊排在很後面才進範圍）。 */
const all = (p: KnightPolicy): KnightPolicy => Object.assign(Object.create(p) as KnightPolicy, { rankTeams: (o: PlayerObservation, e: readonly string[]) => p.rankTeams(o, e, 999) });
const merlinOf = (obs: PlayerObservation, evil: readonly string[]): PlayerObservation => ({ ...obs, myRole: 'merlin', knownEvils: [...evil], knownWizards: undefined });

describe('派隊', () => {
  it('極端的風格和沒有風格，派的隊一樣穩；不多帶拇指；梅林換的隊在公開視角也說得通', () => {
    let states = 0; let changed = 0;
    for (let seed = 1; states < 200 && seed < 20000; seed++) {
      const kind = seed % 3;
      const b = randomSpot(seed * 15485863, kind === 1, 1);
      if (!b) continue;
      states++;
      const tuning = TABLES[NAMES[states % 3]];
      let obs = observationOf(b);
      if (kind === 2) obs = merlinOf(obs, [...b.game.seatRoles.entries()].filter(([, r]) => ['assassin', 'morgana', 'oberon'].includes(r)).map(([s]) => `P${s + 1}`));
      const { need } = roundStake(obs);
      const p = (o: PlayerObservation, t: readonly string[]): number => safeChance(recordView(o), t, need, bayesOptionsOf(tuning)) ?? 0;
      const teams = teamsWithMe(tuning, obs, ON_TEAM[obs.currentRound - 1]);
      if (teams.length === 0) continue;
      const engine = teams.reduce((x, t) => (p(obs, t) > p(obs, x) ? t : x));
      const team = residualTeam(all(extreme(tuning)), tuning, obs, engine);
      if (key(team) !== key(engine)) changed++;
      expect(p(obs, team), `seed ${seed}`).toBeGreaterThanOrEqual(nearRatio(obs) * p(obs, engine) - 1e-9);
      const thumbs = obs.knownWizards ?? [];
      expect(thumbs.some((x) => team.includes(x) && !engine.includes(x)), `seed ${seed}`).toBe(false);
      if (obs.myRole === 'merlin' && key(team) !== key(engine)) {
        const seat = merlinSeatLoyalObs(obs);
        expect(p(seat, team), `seed ${seed}`).toBeGreaterThanOrEqual(Math.min(p(seat, engine), nearRatio(obs) * Math.max(...teamsWithMe(tuning, seat, team.length).map((t) => p(seat, t)))) - 1e-9);
      }
    }
    expect(states).toBe(200);
    expect(changed).toBeGreaterThan(10);
  }, SLOW);

  it('強制局照派剛成功的隊、自己確定全好的隊：風格不換', () => {
    const b = spot('672984', '147, 258, 369, 470, 345, ooo, 3456, 3457, 3458, 3459, 3450, oooo, 0>4 o, 1267, 2678, 3789, 4890', '5');
    const obs = observationOf(b);
    for (const t of NAMES) expect(key(residualTeam(all(extreme(TABLES[t])), TABLES[t], obs, ids('3450'))), t).toBe(key(ids('3450')));
  }, SLOW);
});

describe('投票', () => {
  const vote = (o: PlayerObservation, team: string): PlayerObservation => ({ ...o, gamePhase: 'team_vote', proposedTeam: ids(team), currentLeader: ids(team[0])[0] });
  it('第 1、2 局不把正常票改成異常票，可以改回正常票', () => {
    const o = observationOf(spot('672984', '147', '2'));
    const at = { ...o, myPlayerId: ids('5')[0], myRole: 'loyal' as const, myTeam: 'good' as const, seatTeam: 'good' as const };
    const t = TABLES.bot;
    expect(residualBlueVote(extreme(t), t, vote(at, '258'), true)).toBe(true);
    expect(residualBlueVote(extreme(t), t, vote(at, '267'), false)).toBe(false);
    expect(styleVoteOpen(t, vote(at, '267'), true)).toBe(true);
  }, SLOW);

  it('第 3 局起忠臣離門檻遠的票不改；派西、梅林離得遠時只准改成那位忠臣的票，一紅就輸時不准', () => {
    let open = 0; let shut = 0;
    for (let seed = 1; open + shut < 60 && seed < 9000; seed++) {
      const b = randomSpot(seed * 32452843, false, 3);
      if (!b || b.point.kind !== 'team_select') continue;
      const o = observationOf(b);
      if (o.failCount >= 4) continue;
      const tuning = TABLES[NAMES[seed % 3]];
      const others = o.allPlayerIds.filter((id) => id !== o.myPlayerId);
      const lead = others[seed % others.length];
      const team = [lead, ...others.filter((id) => id !== lead)].slice(0, ON_TEAM[o.currentRound - 1] - (seed % 2)).concat(seed % 2 ? [o.myPlayerId] : []);
      const v: PlayerObservation = { ...o, gamePhase: 'team_vote', proposedTeam: team, currentLeader: lead };
      const roles: PlayerObservation[] = [v, { ...v, myRole: 'percival', knownWizards: others.slice(0, 2) }, { ...v, myRole: 'merlin', knownEvils: [] }];
      const both = (r: PlayerObservation): number => [true, false].filter((e) => styleVoteOpen(tuning, r, e)).length;
      const near = both(v);
      expect([0, 2], `seed ${seed}`).toContain(near);
      if (near) open++; else shut++;
      for (const r of roles.slice(1)) {
        // 派西兩個拇指都在隊上：隊上一定有紅，會失敗的隊不照「差不多」算。
        const thumbs = r.knownWizards ?? [];
        const sure = thumbs.length === 2 && thumbs.every((id) => team.includes(id)) && roundStake(v).need === 1;
        if (near && !sure) expect(both(r), `seed ${seed}`).toBe(2);
        else expect(both(r), `seed ${seed}`).toBeLessThanOrEqual(roundStake(v).key ? 0 : 1);
      }
      if (!near) for (const e of [true, false]) expect(styleVoteOpen(tuning, v, e)).toBe(false);
    }
    expect(shut).toBeGreaterThan(open);
  }, SLOW);

  it('紅方不管', () => {
    const o = observationOf(spot('672984', '147', '2'));
    expect(styleVoteOpen(TABLES.bot, { ...o, myRole: 'assassin', myTeam: 'evil', seatTeam: 'evil' }, true)).toBe(true);
  });
});

describe('湖', () => {
  it('換成的人對下一隊至少差不多有用', () => {
    const t = TABLES.bot;
    let kept = 0;
    for (const record of ['147, 258, 369, 470, 345, ooo, 3456, 3457, 3458, 3459, 3450, oooo', '147, 258, 369, 470, 267, oxx, 1345 26+, oooo']) {
    const b = spot('672984', record);
    const obs: PlayerObservation = { ...observationOf(b), myPlayerId: ids('0')[0], currentLeader: ids('0')[0], myRole: 'loyal', myTeam: 'good', seatTeam: 'good', knownEvils: [], knownWizards: undefined };
    for (const a of ids('123456789')) for (const r of ids('123456789')) {
      if (a === r) continue;
      const got = guardedLakeTarget(t, obs, a, r);
      const seats = lakeValueChoice(t, obs, [a, r])!.seats;
      const score = (id: string): number => seats.find((s) => s.id === id)!.score;
      if (got === r) expect(score(r)).toBeGreaterThanOrEqual(score(a) - LAKE_SAME);
      else kept++;
    }
    }
    expect(kept).toBeGreaterThan(0);
  }, SLOW);
});
