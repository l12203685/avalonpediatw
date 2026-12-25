/**
 * 2026-12-16 Edward 區間判斷法（`docs/ai/LOYAL_VIEW.md` §15、`docs/ai/PERCIVAL_CALIBRATION.md`〈2026-12-16 第七輪〉）：
 * 「149外白 如果多好(最多一壞) => 0偏壞 / 149外白 如果多壞(至少二壞) => 0偏好 / 149裡面要排陣營光譜的話 1>4>9 (好到壞, 不管裡面幾壞)
 * ……因此 最後 26 這個區間 不管走哪條路 都是最多一壞 => 必可以選至少一個」，以及同一天的補充
 * 「應該說 [149 多壞] "且" [23相認] = 12349 四壞了 / 只是 149 是哪兩壞 不確定 / 然後你認知的 2 不一定是壞人 => 沒錯 /
 * 因為 23 相認是從3的派法去反推 但不代表一定是這樣 (非鐵邏輯)」。
 *
 * 這裡測的是通用的方法（`belief/intervalView.ts`：S1 錨點、S2 分區間、S3 各區間推論、S4 光譜、S5 不變量、S7 區間份量、S8 選隊），
 * 不寫死任何一題：Spot 3 只是拿來驗收的局面。鐵邏輯（任務結果、紅方人數）是世界的硬限制；視角讀法（23 相認、3 跟 0 打對立）是權重。
 */
import { describe, expect, it, vi } from 'vitest';
import type { AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { withSeededRandom } from './benchmark/agreement';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { INTERVAL_BOUND_CONF, intervalPick, intervalSideText, intervalView, tiedGroups, type IntervalCandidate, type IntervalView } from './belief/intervalView';
import { percivalFlowPick, percivalFlowPlain } from './PercivalFlowLead';
import { LOYAL_FLOW_RED_OPPOSE, LOYAL_FLOW_VIEW, loyalFlowLogs, percivalConsistencyItems, type LoyalFlowItem } from './belief/loyalFlowView';
import { setIronProviderRB } from './consensus/ironInterface';
import { explainSnapshot, explainTeamVote } from './explain';
import { overridesForTable } from './humanProfile';
import { ironTeamBreach } from './IronGate';
import { ironViewNow } from './IronRead';
import {
  intervalBoldSide, intervalOverallClean, LOYAL_INTERVAL_BOLD, LOYAL_INTERVAL_VOTE_FAR, loyalIntervalKeeps, loyalIntervalPick, loyalIntervalPlain, loyalIntervalTeam, loyalIntervalVote, loyalIntervalVotePlain, loyalIntervalVoteRead, type LoyalIntervalVoteRead,
} from './LoyalInterval';
import { provenRedBar } from './ProvenRed';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';
import { PERCIVAL_STANCE_OFF } from './PercivalStance';

vi.setConfig({ testTimeout: 240_000 });

const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const P = (d: string): string => (d === '0' ? 'P10' : `P${d}`);
const ids = (digits: string): string[] => digits.split('').map(P);
const seats = (team: readonly string[]): string => team.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
const SPOT2 = ['137', '249', '359', '479'];
const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
const popc = (x: number): number => { let c = 0; for (let y = x; y; y &= y - 1) c++; return c; };

/** roles = 刺 娜 德 奧 派 梅 的座位（`scenarioSuite` 的記法）；ask = 誰的觀察。 */
function scenario(roles: string, record: string[], ask = '5'): PlayerObservation {
  const built = buildScenario({ id: 'interval', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: ask }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
/** 從 `from` 挑 `size` 個人的所有組合。 */
function combos(from: readonly string[], size: number): string[][] {
  if (size === 0) return [[]];
  return from.flatMap((id, i) => combos(from.slice(i + 1), size - 1).map((rest) => [id, ...rest]));
}
/** 同一種記法、問的是 `seat` 對 `team` 這一隊的票。 */
function voteScenario(roles: string, record: string[], seat: string, team: string): PlayerObservation {
  const built = buildScenario({ id: 'interval', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'vote', seat, team }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
const tuningOf = (extra: Partial<AgentTuning> = {}): AgentTuning =>
  (new HeuristicAgent('P5', undefined, undefined, { ...extra }) as unknown as { tuning: AgentTuning }).tuning;
/** 方法開著（派西位元 32、忠臣派隊）。 */
const METHOD: Partial<AgentTuning> = { percivalFlowLead: 63, loyalInterval: 1 };
/** 方法關著（第六輪的派西）。2026-12-16 起 `percivalFlowLead` 預設 63（方法開著）。 */
const OFF: Partial<AgentTuning> = { percivalFlowLead: 31 };

const S3 = (): PlayerObservation => ({ ...scenario('764953', SPOT3), currentLeader: 'P5' });
/** 同一個局面、5 家是忠臣（看不到任何人）。 */
const L3 = (): PlayerObservation => ({ ...S3(), myRole: 'loyal', knownWizards: [], knownEvils: [] });

describe('區間判斷法：忠臣視角（Spot 3 的 5 家當忠臣）', () => {
  const view = () => {
    const obs = L3();
    const post = bayesWorlds(obs, bayesOptionsOf(tuningOf(METHOD)));
    return { obs, post, v: intervalView(post, obs, { teams: [], need: 1 }) };
  };

  it('S1／S2：錨點是 378 至少一壞；4 派 378 自己不上、1、9 外白 → 149 綁在錨點上，切「最多一壞／至少二壞」兩條路', () => {
    const { obs, v } = view();
    expect(v.anchors.some((a) => a.kind === 'fail' && seats(a.team) === '378' && a.n === 1)).toBe(true);
    expect(tiedGroups(obs)[0]).toMatchObject({ kind: 'anchor', k: 1 });
    expect(seats(v.primary!.group.members)).toBe('149');
    expect(v.primary!.low.weight + v.primary!.high.weight).toBeCloseTo(1, 9);
  });

  it('S3：0 的偏向跟著 149 的區間翻（149 多好 → 0 偏壞；149 多壞 → 0 偏好）', () => {
    const { v } = view();
    const lo = v.primary!.low.red.get('P10')!;
    const hi = v.primary!.high.red.get('P10')!;
    expect(lo).toBeGreaterThan(hi + 0.2);
    expect(v.flips).toContainEqual({ seat: 'P10', low: 'bad', high: 'good' });
  });

  it('S5：26 最多一壞是不變量（兩條路都成立 → 至少一個一定可以選）', () => {
    const { obs, post, v } = view();
    expect(v.invariants.some((b) => b.dir === 'atMost' && b.n === 1 && b.seats.includes('P2') && b.seats.includes('P6'))).toBe(true);
    // 直接驗：兩條路上「2、6 都紅」都不太可能（不變量的信心 `INTERVAL_BOUND_CONF`）。
    const m = post.bitOf('P2') | post.bitOf('P6');
    const g = ['P1', 'P4', 'P9'].reduce((a, id) => a | post.bitOf(id), 0);
    for (const high of [false, true]) {
      let t = 0;
      let both = 0;
      post.worlds.forEach((w, i) => { if ((popc(w & g) >= 2) !== high) return; t += post.wts[i]; if (popc(w & m) === 2) both += post.wts[i]; });
      expect(both / t).toBeLessThan(1 - INTERVAL_BOUND_CONF);
    }
    expect(obs.myPlayerId).toBe('P5');
  });

  it('S4：光譜不寫死，照每一種紅數下的公開行為排；149 由好到壞 1 ＞ 4 ＞ 9（Edward 2026-12-16；LOYAL_VIEW.md §16）', () => {
    const { v } = view();
    expect(v.spectrum).not.toBeNull();
    // 派隊自己不上的隊長（4）比沒有根據、前後不一致的外白（9）合理（〈外灑相關討論〉範例一）。
    expect(v.spectrum).toEqual(['P1', 'P4', 'P9']);
  });

  it('S8：忠臣當隊長照比較重的那條路、守住不變量派；白話用錨點／區間／不變量，不寫機率', () => {
    const obs = L3();
    const tun = tuningOf(METHOD);
    const p = loyalIntervalPick(tun, obs)!;
    expect(p).not.toBeNull();
    expect(p.team).toContain('P5');
    expect(p.view.safe(p.team) || p.result.proposals.every((x) => x === null || !p.view.safe(x.team))).toBe(true);
    const plain = loyalIntervalPlain(obs, p);
    for (const w of ['錨點', '區間', '不變量']) expect(plain).toContain(w);
    expect(plain).not.toMatch(/%|機率|\d\.\d/);
    // Edward「149外白 如果多好(最多一壞) => 0偏壞 / 149外白 如果多壞(至少二壞) => 0偏好」：跟著區間翻的人全部寫（以前只寫前四個，0 被截掉）。
    expect(plain).toMatch(/最多一壞（多好）時，[^；]*0家比較可疑/);
    expect(plain).toMatch(/至少二壞（多壞）時，[^。]*0家比較可信/);
    // 光譜 1 ＞ 4 ＞ 9。
    expect(plain).toContain('1家 ＞ 4家 ＞ 9家');
    // 前面沒有列出不變量時，後面不提「守住不變量」。
    const bare = loyalIntervalPlain(obs, { ...p, bold: null, view: { ...p.view, invariants: [], invariantLeans: [] }, result: { ...p.result, because: 'likely' } });
    expect(bare).not.toContain('不變量');
    expect(bare).toContain('兩條路各自的隊（不把兩條路的人湊成一隊）');
    // act0 的掛勾：關著 = 同一個動作。
    const a = { type: 'team_select' as const, teamIds: ids('1234') };
    expect(loyalIntervalTeam({ ...tun, loyalInterval: 0 }, obs, a)).toBe(a);
    expect(loyalIntervalTeam(tun, obs, a)).toEqual({ ...a, teamIds: p.team });
    // 原本的隊照方法也說得通（守住不變量、在走的那條路上差不多乾淨）→ 不換（和投票同一條）。
    const others = ['P1', 'P2', 'P3', 'P4', 'P6', 'P7', 'P8', 'P9', 'P10'];
    const alts: string[][] = [];
    for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) for (let k = j + 1; k < others.length; k++) alts.push(['P5', others[i], others[j], others[k]]);
    const kept = alts.filter((t) => seats(t) !== seats(p.team) && loyalIntervalKeeps(p, t));
    for (const t of kept) {
      const b = { type: 'team_select' as const, teamIds: t };
      expect(loyalIntervalTeam(tun, obs, b)).toBe(b);
    }
    expect(loyalIntervalKeeps(p, ids('1459'))).toBe(false);
  });

  it('投票（位元 2）：同一套讀法；讀法說不清楚時照原本的票，白話不寫機率；第 1、2 局不改票（沒有異常票）', () => {
    // Spot 3 是第 2 局：讀法照算，但第 1、2 局不改票（Edward 2026-04-24「R1~R2 是不能有異常票的」）。換票的機制用同一份紀錄、當成第 3 局測。
    const base: PlayerObservation = { ...L3(), currentRound: 3 };
    const tun = tuningOf({ ...METHOD, loyalInterval: 3 });
    for (const t of ['1256', '2560']) {
      const r2: PlayerObservation = { ...L3(), gamePhase: 'team_vote', currentLeader: 'P6', proposedTeam: ids(t) };
      for (const v of [true, false]) { const a = { type: 'team_vote' as const, vote: v }; expect(loyalIntervalVote(tun, r2, a)).toBe(a); }
    }
    for (const t of ['5678', '1256', '2560', '1459']) {
      const obs: PlayerObservation = { ...base, gamePhase: 'team_vote', currentLeader: 'P6', proposedTeam: ids(t) };
      const r = loyalIntervalVoteRead(tun, obs)!;
      expect(r).not.toBeNull();
      for (const v of [true, false]) {
        const a = { type: 'team_vote' as const, vote: v };
        const out = loyalIntervalVote(tun, obs, a);
        expect(out).toEqual(r.vote === null ? a : { ...a, vote: r.vote });
        expect(loyalIntervalVote({ ...tun, loyalInterval: 1 }, obs, a)).toBe(a);
      }
      if (r.vote !== null) expect(loyalIntervalVotePlain(obs, r)).not.toMatch(/%|機率|\d\.\d/);
    }
    // 1459 帶了兩條路都偏壞的 4、9（149 至少二壞那條路上一定失敗）→ 讀法反對。
    const badObs: PlayerObservation = { ...base, gamePhase: 'team_vote', currentLeader: 'P6', proposedTeam: ids('1459') };
    const bad = loyalIntervalVoteRead(tun, badObs)!;
    expect(bad.vote).toBe(false);
    // 白話說出是哪一條路（#596），不只說「破了不變量」：149 至少二壞時，帶 1、4、9 的隊一定有壞人。
    expect(loyalIntervalVotePlain(badObs, bad)).toBe('忠臣照區間判斷投票：1、4、9家至少二壞（多壞）這條路比較可能；1、4、5、9家在這條路上一定有壞人，所以反對');
    // 其他的反對：帶了每條路都可疑的人、確定的紅、鐵邏輯不合、在哪一條路上失敗，各說各的。
    const why = (over: Partial<LoyalIntervalVoteRead>): string => loyalIntervalVotePlain(badObs, { ...bad, breach: false, proven: [], ...over });
    const avoid = (invariants: IntervalView['invariants']): Partial<LoyalIntervalVoteRead> => ({ view: { ...bad.view, invariants, clear: (t) => !t.includes('P4') && !t.includes('P9') } });
    const at = (heavy: number, light: number): Partial<LoyalIntervalVoteRead> => ({ view: { ...bad.view, clear: () => true, cleanIn: () => (bad.side === 'low' ? [heavy, light] : [light, heavy]) } });
    expect(why(avoid([]))).toContain('；隊上的4、9家不管走哪條路都比較可疑，這隊在比較重的那條路上也明顯比較髒，所以反對');
    expect(why(avoid([{ seats: ids('2349'), dir: 'atLeast', n: 2 }, { seats: ids('26'), dir: 'atMost', n: 1 }]))).toContain('隊上的4、9家不管走哪條路都比較可疑（2、3、4、9家至少二壞），這隊');
    expect(why({ breach: true, proven: ['P4'] })).toContain('1、4、5、9家帶了已經確定是壞人的4家');
    expect(why({ breach: true })).toContain('1、4、5、9家照鐵邏輯是好人不會派的隊');
    expect(why(at(0.05, 0.4))).toMatch(/1、4、5、9家在這條路上幾乎一定有壞人，所以反對$/);
    expect(why(at(0.05, 0))).toContain('1、4、5、9家在兩條路上幾乎一定有壞人');
    expect(why(at(0.3, 0))).toContain(`1、4、5、9家在${intervalSideText(badObs, bad.view.primary!.group, bad.side === 'low' ? 'high' : 'low')}時一定有壞人，這隊在比較重的那條路上也明顯比較髒`);
  });

  it('2026-12-17 起預設開（派隊＋投票 = 3），2026-12-24 補完（127）', () => {
    expect(tuningOf({}).loyalInterval).toBe(127);
  });

  it('投票（#619 第 4 點）：沒帶我的隊不會被讀法改成同意（不主動外白）；讀法說不清楚時白話照實寫；份量不到 `INTERVAL_PATH` 不說「比較可能」', () => {
    const base = L3();
    const tun = tuningOf({});
    const others = ['P1', 'P2', 'P3', 'P4', 'P6', 'P7', 'P8', 'P9', 'P10'];
    let offTeam = 0;
    let nulls = 0;
    for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) for (let k = j + 1; k < others.length; k++) for (let l = k + 1; l < others.length; l++) {
      const team = [others[i], others[j], others[k], others[l]];
      const obs: PlayerObservation = { ...base, gamePhase: 'team_vote', currentLeader: 'P6', proposedTeam: team };
      const r = loyalIntervalVoteRead(tun, obs);
      if (!r) continue;
      offTeam++;
      expect(r.vote).not.toBe(true);
      const txt = loyalIntervalVotePlain(obs, r);
      expect(txt).not.toMatch(/%|機率|\d\.\d/);
      expect(txt.includes('這條路比較可能')).toBe(r.weight >= 0.55);
      if (r.vote === null) { nulls++; expect(txt).toContain('照原本的想法投'); }
    }
    expect(offTeam).toBeGreaterThan(50);
    expect(nulls).toBeGreaterThan(0);
  });

  it('投票（#623）：提的隊帶到確定的紅、或違反鐵邏輯（`provenRedBar`／`ironTeamBreach`）→ `breach`：不算守得住、讀法不會同意', () => {
    // Spot 3 的紀錄接到第 3 局：第 2 局 1258 全成功，0 家（忠臣）拿湖；第 3 局 9 家當隊長，問 0 家的票。
    const R = [...SPOT3, '1235', '1256', '1270', '1258 03+', 'oooo'];
    const tun = tuningOf();
    const read = (lake: string, team: string) => {
      const obs = voteScenario('764953', [...R, lake], '0', team);
      return { obs, team: obs.proposedTeam!, r: loyalIntervalVoteRead(tun, obs)! };
    };
    // (1) 0 家湖到 6 是紅：帶 6 的隊帶到確定的紅 → 反對，在不在隊上都一樣。
    for (const team of ['9156', '9160']) {
      const red = read('0>6 x', team);
      expect(provenRedBar(tun, red.obs)).toEqual(['P6']);
      expect(red.r.onTeam).toBe(team === '9160');
      expect(red.r.breach).toBe(true);
      expect(red.r.proven).toEqual(['P6']);
      expect(red.r.safe).toBe(false);
      expect(red.r.approvable).toBe(false);
      expect(red.r.vote).toBe(false);
    }
    // (2) 0 家湖到 2 是藍：1580 帶了持湖的 0、沒帶他驗好的 2（鐵邏輯：鐵藍必選）。只看區間這隊守得住兩條路、和最好的隊差不多，
    // 沒有 `breach` 這道門就會同意；有了就不算守得住、不同意（讀法不給票，照原本的票）。
    const iron = read('0>2 o', '1580');
    expect(provenRedBar(tun, iron.obs)).toEqual([]);
    expect(ironTeamBreach(iron.obs, iron.team).length).toBeGreaterThan(0);
    expect(iron.r.view.safe(iron.team)).toBe(true);
    expect(iron.r.clean).toBeGreaterThanOrEqual(iron.r.best * 0.85);
    expect(iron.r.onTeam).toBe(true);
    expect(iron.r.breach).toBe(true);
    expect(iron.r.proven).toEqual([]);
    expect(iron.r.safe).toBe(false);
    expect(iron.r.approvable).toBe(false);
    expect(iron.r.vote).toBeNull();
    // 對照：同一個湖的結果、帶了 2 的 1280 沒有違反 → 守得住、同意。
    const ok = read('0>2 o', '1280');
    expect(ironTeamBreach(ok.obs, ok.team)).toEqual([]);
    expect(ok.r.breach).toBe(false);
    expect(ok.r.safe).toBe(true);
    expect(ok.r.vote).toBe(true);
  });
  it('投票（#623 第 2 點）：沒有守得住的隊時退回的基準，只看不違反鐵邏輯的隊；違規的隊看起來再乾淨也不拿來比', () => {
    // 第 1 局 569 全成功、第 2 局 1370 一張失敗，0 家湖 5 說是好人；第 3 局第 4 次 4 家派 4369，問 3 家（忠臣）的票。
    // （閘門改成連坐只算偏紅之後，原本那一題有守得住又不違反的隊了，換成一題還是沒有的。）
    const obs = voteScenario('059167', ['136', '139 2+', '237 1+', '458', '569', 'ooo', '2569', '2378', '1237 8+', '5690', '1370', 'ooox', '0>5 o', '1378', '2569', '1378'], '3', '4369');
    const r = loyalIntervalVoteRead(tuningOf(), obs)!;
    const iron = ironViewNow(obs);
    const all = combos(obs.allPlayerIds, 4);
    const legal = all.filter((t) => ironTeamBreach(obs, t, iron).length === 0);
    expect(provenRedBar(tuningOf(), obs)).toEqual([]);
    expect(legal.length).toBeGreaterThan(0);
    expect(legal.length).toBeLessThan(all.length);
    expect(legal.some((t) => r.view.safe(t))).toBe(false);
    // 基準 = 比較重的那條路上最乾淨的隊（有守得住的隊時只看守得住的）。
    const baseline = (teams: readonly string[][]): number => {
      const safe = teams.filter((t) => r.view.safe(t));
      return Math.max(0, ...(safe.length > 0 ? safe : teams).map((t) => r.view.cleanIn(t)[r.side === 'low' ? 0 : 1]));
    };
    expect(baseline(legal)).toBeGreaterThan(0);
    expect(r.best).toBeCloseTo(baseline(legal), 9);
    // 所有的隊一起算的話，基準會高很多（有違規的隊看起來守得住兩條路）。
    expect(baseline(all)).toBeGreaterThan(baseline(legal) * 1.2);
    // 4369 自己違反鐵邏輯：不會同意；和最好的合規隊比也沒有差到一半 → 不給票，照原本的票。
    expect(r.breach).toBe(true);
    expect(r.clean).toBeGreaterThanOrEqual(r.best * LOYAL_INTERVAL_VOTE_FAR);
    expect(r.vote).toBeNull();
  });
});

describe('區間判斷法：派西＝同一套方法＋拇指的兩個世界（Spot 3，拇指 3、6）', () => {
  it('6 梅的世界：照比較重的那條路派那條路的隊 → 56 ＋ 7／8 ＋ 0 或 156 ＋ 7／8（2026-12-18 跨層只算一次之後「149 最多一壞」稍微重 → 156 ＋ 7）', () => {
    const tun = tuningOf({ ...METHOD, ...PERCIVAL_STANCE_OFF });
    const q = withSeededRandom('pick', () => percivalFlowPick(tun, S3(), { params: { commit: 1 } }))!;
    expect(['5670', '5680', '1567', '1568']).toContain(seats(q.team));
    const pv = q.interval!.views[1]!.primary!;
    expect(q.interval?.result?.side).toBe(pv.low.weight >= pv.high.weight ? 'low' : 'high');
    expect(q.interval?.result?.side).toBe('low');
    expect(['1567', '1568']).toContain(seats(q.team));
    // 兩條路各自的隊就是 Edward 的兩條路：[149 最多一] 15 ＋ 7／8 ＋ 6、[149 至少二] 56 ＋ 7／8 ＋ 0。
    const [lo, hi] = q.interval!.result!.proposals;
    expect(['1567', '1568']).toContain(seats(lo!.team));
    expect(['5670', '5680']).toContain(seats(hi!.team));
    // 149 多好那條路 0 照樣偏壞（「3 跟 0 打對立」只給區間份量，S7），多壞那條路 0 偏好。
    const v = q.interval!.views[1]!;
    expect(v.primary!.low.red.get('P10')!).toBeGreaterThan(v.primary!.high.red.get('P10')! + 0.2);
    const plain = percivalFlowPlain(S3(), q).plain;
    for (const w of ['錨點', '區間', '不變量']) expect(plain).toContain(w);
    expect(plain).not.toMatch(/%|\d\.\d/);
  });

  it('「3 跟 0 打對立」（redOppose）只在方法開著時讀，而且只給區間份量：149 至少二壞那條路變重', () => {
    const obs = S3();
    expect(percivalConsistencyItems(obs, 2).filter((x) => x.term === 'redOppose')).toEqual([]);
    const ro = percivalConsistencyItems(obs, 2, { redOppose: true }).filter((x) => x.term === 'redOppose');
    expect(ro.map((x) => ch(x.a))).toEqual(['0']);
    expect(ro[0].offIfRed).toEqual(['P6']);
    expect((bayesOptionsOf(tuningOf(OFF)).loyalFlow!.phases & LOYAL_FLOW_RED_OPPOSE)).toBe(0);
    expect((bayesOptionsOf(tuningOf(METHOD)).loyalFlow!.phases & LOYAL_FLOW_RED_OPPOSE)).not.toBe(0);
    // 方法關著時世界的份量和 main 一樣（redOppose 只在 6 梅的世界裡重新分配）。
    const w0 = withSeededRandom('pick', () => percivalFlowPick(tuningOf(OFF), obs))!.worlds.weight;
    const w1 = withSeededRandom('pick', () => percivalFlowPick(tuningOf(METHOD), obs))!.worlds.weight;
    expect(w1[0]).toBeCloseTo(w0[0], 9);
    const high = (t: Partial<AgentTuning>): number => withSeededRandom('pick', () => percivalFlowPick(tuningOf(t), obs, { params: { commit: 1 } }))!.interval?.views[1]?.primary?.high.weight ?? 0;
    const post = bayesWorlds(obs, bayesOptionsOf(tuningOf(OFF)));
    const g = ['P1', 'P4', 'P9'].reduce((a, id) => a | post.bitOf(id), 0);
    let t = 0;
    let h = 0;
    post.worlds.forEach((w, i) => { if ((w & post.bitOf('P3')) === 0 || (w & post.bitOf('P6')) !== 0) return; t += post.wts[i]; if (popc(w & g) >= 2) h += post.wts[i]; });
    expect(high(METHOD)).toBeGreaterThan(h / t + 0.05);
  });

  it('3 梅的世界：1235（兩條路都可能乾淨；1350 只在 249 多壞那條路乾淨）', () => {
    const tun = tuningOf(METHOD);
    const q = withSeededRandom('pick', () => percivalFlowPick(tun, S3(), { params: { commit: 0 } }))!;
    expect(seats(q.team)).toBe('1235');
  });

  it('「23 相認」是讀法不是鐵邏輯：6 梅＋149 至少二壞時 2 不一定紅；2 紅時紅方人數就滿了（0、7、8 一定好）', () => {
    const obs = S3();
    const post = bayesWorlds(obs, bayesOptionsOf(tuningOf(METHOD)));
    const b = (d: string): number => post.bitOf(P(d));
    const g = b('1') | b('4') | b('9');
    let hi = 0;
    let two = 0;
    let twoAnd780 = 0;
    post.worlds.forEach((w, i) => {
      if ((w & b('3')) === 0 || (w & b('6')) !== 0 || popc(w & g) < 2) return;
      hi += post.wts[i];
      if (w & b('2')) { two += post.wts[i]; if (w & (b('7') | b('8') | b('0'))) twoAnd780 += post.wts[i]; }
    });
    expect(two / hi).toBeGreaterThan(0.1);
    expect(two / hi).toBeLessThan(0.9);
    expect(twoAnd780).toBe(0);
  });

  it('7 vs 8（2 不紅的那一支）：照證據 7 比 8 乾淨——8 外白過 135，在 6 梅的世界那隊帶著紅的 3', () => {
    const obs = S3();
    const post = bayesWorlds(obs, bayesOptionsOf(tuningOf(METHOD)));
    const b = (d: string): number => post.bitOf(P(d));
    const g = b('1') | b('4') | b('9');
    let t = 0;
    let r7 = 0;
    let r8 = 0;
    post.worlds.forEach((w, i) => {
      if ((w & b('3')) === 0 || (w & b('6')) !== 0 || popc(w & g) < 2 || (w & b('2')) !== 0) return;
      t += post.wts[i];
      if (w & b('7')) r7 += post.wts[i];
      if (w & b('8')) r8 += post.wts[i];
    });
    expect(t).toBeGreaterThan(0);
    expect(r8).toBeGreaterThan(r7);
  });

  it('Spot 2 仍是 579；Spot 3 預設選 3 梅 → 1235', () => {
    const tun = tuningOf(METHOD);
    const S2 = { ...scenario('324059', SPOT2), currentLeader: 'P5' };
    expect(seats(withSeededRandom('pick', () => percivalFlowPick(tun, S2))!.team)).toBe('579');
    const p = withSeededRandom('pick', () => percivalFlowPick(tun, S3()))!;
    expect(seats(p.team)).toBe('1235');
  });
});

describe('現在的預設（percivalFlowLead=255）與練習房：Spot 2、Spot 3 的答案', () => {
  const PRACTICE = overridesForTable('avgHuman', { practice: true }) as Partial<AgentTuning>;
  for (const [name, ov] of [['default', {}], ['practice', PRACTICE]] as const) {
    // 指定 6 梅：2026-12-18 跨層只算一次之後預設、練習房都是「149 最多一壞」稍微重 → 1567（另一條路 5670）；兩邊都不到 0.55（兩條路差不多可能）。
    // 兩隊都是 Edward 6 梅的合法路徑（「156 ＋ 7／8／0 選一，或 15 ＋ 7／8 選一 ＋ 0」；PERCIVAL_CALIBRATION.md）。
    it(`${name}: Spot 2 579；Spot 3 1235；指定 3 梅 1235；指定 6 梅 1567（另一條路 5670）`, () => {
      const tun = tuningOf(ov);
      expect(tun.percivalFlowLead).toBe(255);
      const S2 = { ...scenario('324059', SPOT2), currentLeader: 'P5' };
      expect(seats(withSeededRandom('pick', () => percivalFlowPick(tun, S2))!.team)).toBe('579');
      expect(seats(withSeededRandom('pick', () => percivalFlowPick(tun, S3()))!.team)).toBe('1235');
      expect(seats(withSeededRandom('pick', () => percivalFlowPick(tun, S3(), { params: { commit: 0 } }))!.team)).toBe('1235');
      // 站邊之後在 6 梅的世界多讀其他人的派隊、外白（#678），兩條路還是差不多可能；派的隊仍在站長 6 梅的合法路徑裡
      // （156 ＋ 7／8／0 選一、15 ＋ 7／8 選一 ＋ 0、56 ＋ 7／8 ＋ 0）。
      const now = withSeededRandom('pick', () => percivalFlowPick(tun, S3(), { params: { commit: 1 } }))!;
      expect(['1567', '1568', '1560', '1570', '1580', '5670', '5680']).toContain(seats(now.team));
      const before = tuningOf({ ...ov, ...PERCIVAL_STANCE_OFF });
      const q = withSeededRandom('pick', () => percivalFlowPick(before, S3(), { params: { commit: 1 } }))!;
      const [main, alt, side] = ['1567', '5670', 'low'];
      expect(seats(q.team)).toBe(main);
      expect(q.interval?.result?.side).toBe(side);
      expect(q.interval!.result!.proposals.map((x) => seats(x!.team)).sort()).toEqual([alt, main].sort());
      // 份量不到 0.55：白話說「兩條路差不多可能」；到了才說「比較可能」。
      const w = q.interval!.views[1]!.primary!.low.weight;
      expect(percivalFlowPlain(S3(), q).plain).toContain(w >= 0.55 ? '這條路比較可能' : '兩條路差不多可能');
      expect(w >= 0.55).toBe(false);
      // 6 梅的不變量照 Edward：「2349 至少二壞」（不是 234），也不把世界的定義（6 好、3 壞）寫成不變量。
      const plain = percivalFlowPlain(S3(), q).plain;
      expect(plain).toContain('2、3、4、9家至少二壞');
      expect(plain).not.toMatch(/不變量）：[^。]*6家比較可信/);
      expect(plain).not.toMatch(/不變量）：[^。]*(2、6家|6、0家)最多/);
      // 3 梅：不寫「3家偏好、6家偏壞」（世界的定義）。
      const p3 = withSeededRandom('pick', () => percivalFlowPick(tun, S3(), { params: { commit: 0 } }))!;
      expect(percivalFlowPlain(S3(), p3).plain).not.toMatch(/不變量）：[^。]*(3家比較可信|6家比較可疑)/);
      // 「最多幾壞」常常有好幾組重疊的：只寫人最多的兩組，括號裡那句只寫一次（#596，理由要短）。
      for (const t of [plain, percivalFlowPlain(S3(), p3).plain]) {
        const inv = /不變量）：([^。]*)。/.exec(t)?.[1] ?? '';
        expect(inv.match(/家最多/g)?.length ?? 0).toBeLessThanOrEqual(2);
        expect(inv.match(/一定可以選/g)?.length ?? 0).toBeLessThanOrEqual(1);
      }
    });
  }
});

describe('S7 份量照實說：一部分來自同一個動作被讀好幾次時，白話不說「比較可能」（#618 第二位審查）', () => {
  it('S7once（位元 32 關，2026-12-17 以前的預設 19）: 指定 6 梅，149 至少二壞那條路比較重，但每個動作只算一次（跨層）時不到 0.55 → 白話照實寫', () => {
    const tun = tuningOf({ loyalFlowView: 19 });
    const q = withSeededRandom('pick', () => percivalFlowPick(tun, S3(), { params: { commit: 1 } }))!;
    expect(seats(q.team)).toBe('5670');
    expect(q.interval!.once).not.toBeNull();
    // 每個動作只算一次的份量不到 `INTERVAL_PATH`：不說「比較可能」。2026-12-18 跨層只算一次之後低於一半（另一條路稍微重）。
    expect(q.interval!.once!).toBeLessThan(0.55);
    expect(q.interval!.once!).toBeGreaterThan(0.4);
    const plain = percivalFlowPlain(S3(), q).plain;
    expect(plain).not.toContain('這條路比較可能');
    expect(plain).toContain('每個動作只算一次');
    expect(plain).not.toMatch(/%|\d\.\d/);
  });

  it('只算一次的份量在 [0.5, 0.55)（#619）：走的那條路比較重，但只算一次時兩條路差不多可能——白話照實寫，不說「比較可能」', () => {
    // 2026-12-18 跨層只算一次之後 S7once 的份量低於一半，這一格自己釘住（Gemini 第 4 輪）。
    const tun = tuningOf({ loyalFlowView: 19 });
    const q = withSeededRandom('pick', () => percivalFlowPick(tun, S3(), { params: { commit: 1 } }))!;
    const v = q.interval!.views[1]!;
    const w = q.interval!.result!.side === 'low' ? v.primary!.low.weight : v.primary!.high.weight;
    expect(w).toBeGreaterThanOrEqual(0.55);
    const once = q.interval!.result!.side === 'high' ? 0.52 : 0.48;
    const plain = percivalFlowPlain(S3(), { ...q, interval: { ...q.interval!, once } }).plain;
    expect(plain).toContain('每個動作只算一次時，兩條路差不多可能');
    expect(plain).not.toContain('這條路比較可能');
    expect(plain).not.toContain('另一條路還稍微重一點');
    // 不到一半：另一條路到 `INTERVAL_PATH` 就說它比較重，不到才說「稍微重一點」（#619）。
    const at = (walked: number): string => percivalFlowPlain(S3(), { ...q, interval: { ...q.interval!, once: q.interval!.result!.side === 'high' ? walked : 1 - walked } }).plain;
    expect(at(0.48)).toContain('每個動作只算一次時，另一條路還稍微重一點');
    expect(at(0.4)).toContain('每個動作只算一次時，另一條路反而比較重');
  });

  it('走「最多 k 壞」那條路時（#619）：`once` 是「至少 k＋1 壞」那條路的份量，要反過來看——兩個方向對稱', () => {
    // 白話看的是「走的那條路」每個動作只算一次的份量：還夠重 = 和沒有重複讀時同一句；不到一半 = 要照實寫。這裡不釘句子，只釘方向。
    const plainOf = (tun: AgentTuning, once: number | null): { side: 'low' | 'high'; plain: string } => {
      const q = withSeededRandom('pick', () => percivalFlowPick(tun, S3(), { params: { commit: 1 } }))!;
      return { side: q.interval!.result!.side, plain: percivalFlowPlain(S3(), { ...q, interval: { ...q.interval!, once } }).plain };
    };
    const sides: string[] = [];
    // 預設（51）指定 6 梅走「149 最多一壞」，舊的讀法（19）走「149 至少二壞」：兩個方向各一個。
    for (const tun of [tuningOf(PERCIVAL_STANCE_OFF), tuningOf({ ...PERCIVAL_STANCE_OFF, loyalFlowView: 19 })]) {
      const none = plainOf(tun, null);
      sides.push(none.side);
      const walkedStillHeavy = none.side === 'high' ? 0.8 : 0.2;
      expect(plainOf(tun, walkedStillHeavy).plain).toBe(none.plain);
      expect(plainOf(tun, 1 - walkedStillHeavy).plain).not.toBe(none.plain);
    }
    expect(sides).toEqual(['low', 'high']);
  });

  it('S7once 預設（51，2026-12-17 起）: 已經每個動作只算一次時不另外算、白話不提重複；份量不到一半以上很多時不說「比較可能」', () => {
    const tun = tuningOf({});
    expect(tun.loyalFlowView).toBe(51);
    const q = withSeededRandom('pick', () => percivalFlowPick(tun, S3(), { params: { commit: 1 } }))!;
    expect(q.interval!.once).toBeNull();
    const plain = percivalFlowPlain(S3(), q).plain;
    expect(plain).not.toContain('只算一次');
    const v = q.interval!.views[1]!;
    const w = q.interval!.result!.side === 'low' ? v.primary!.low.weight : v.primary!.high.weight;
    expect(plain.includes('這條路比較可能')).toBe(w >= 0.55);
  });
});

describe('S2 的錨點：強制的第 5 次提議', () => {
  it('第 5 次提議的同意不是自己選的外白：錨點只剩隊長，1、9 不會綁進來', () => {
    const obs = S3();
    const g0 = tiedGroups(obs).find((g) => g.kind === 'anchor');
    expect(g0 && seats(g0.members)).toBe('149');
    const forced: PlayerObservation = { ...obs, voteHistory: obs.voteHistory.map((v) => (seats(v.team ?? []) === '378' ? { ...v, attempt: 5 } : v)) };
    expect(tiedGroups(forced).some((g) => g.kind === 'anchor' && g.members.includes('P1'))).toBe(false);
  });
});

describe('loyalFlowView 位元 32：同一個動作只算一次', () => {
  it('同一個動作的幾種讀法在每個世界只取最強的一種；不同動作照樣相加', () => {
    const it2 = (term: LoyalFlowItem['term'], a: string, why: string): LoyalFlowItem => ({ term, a, w: 1, why, act: why.split(' ').slice(0, 2).join(':') } as LoyalFlowItem);
    const items = [it2('leaderOff', 'P4', '4-1 P4 派 378 自己不上'), it2('quick', 'P4', '4-1 P4 很快'), it2('leaderOff', 'P9', '3-1 P9 派 135')];
    const bitOf = (id: string): number => (id === 'P4' ? 1 : id === 'P9' ? 2 : 0);
    const worlds = [0, 1, 2, 3];
    const sum = loyalFlowLogs(items, worlds, bitOf)!;
    const one = loyalFlowLogs(items, worlds, bitOf, LOYAL_FLOW_VIEW, { dedupe: true })!;
    const k = (t: LoyalFlowItem['term']): number => LOYAL_FLOW_VIEW[t];
    expect(sum[1]).toBeCloseTo(k('leaderOff') + k('quick'), 9);
    expect(one[1]).toBeCloseTo(Math.max(k('leaderOff'), k('quick')), 9);
    expect(one[3]).toBeCloseTo(Math.max(k('leaderOff'), k('quick')) + k('leaderOff'), 9);
    expect(one[0]).toBe(0);
  });
});

describe('intervalPick（S8）', () => {
  const view = (wl: number) => ({
    spectrum: null,
    primary: { low: { weight: wl }, high: { weight: 1 - wl } } as never,
  });
  const c = (team: string, lo: number, hi: number): IntervalCandidate => ({ team: ids(team), byPath: [lo, hi] });
  const better = (a: IntervalCandidate, b: IntervalCandidate): boolean => seats(a.team) < seats(b.team);

  it('照比較重的那條路派那條路最好的隊，不湊兩條路', () => {
    const pool = [c('123', 0.9, 0.1), c('456', 0.1, 0.9), c('789', 0.5, 0.5)];
    expect(seats(intervalPick(view(0.3), pool, better)!.pick.team)).toBe('456');
    expect(seats(intervalPick(view(0.7), pool, better)!.pick.team)).toBe('123');
  });

  it('兩條路差不多可能時，那條路上差不多（15% 內）的隊換成兩條路都不差的隊（容錯）', () => {
    const pool = [c('123', 0.9, 0.0), c('124', 0.8, 0.6)];
    const r = intervalPick(view(0.52), pool, better)!;
    expect(seats(r.pick.team)).toBe('124');
    expect(r.why).toBe('robust');
    // 0.55 以上（例：練習房的 6 梅 .57）就照那條路走。
    expect(seats(intervalPick(view(0.57), pool, better)!.pick.team)).toBe('123');
  });

  it('一條路比較可能（份量 ≥ 0.55）時照那條路走，不為了容錯換成湊兩條路的隊', () => {
    const pool = [c('123', 0.9, 0.0), c('124', 0.8, 0.6)];
    const r = intervalPick(view(0.7), pool, better)!;
    expect(seats(r.pick.team)).toBe('123');
    expect(r.why).toBeNull();
  });

  it('光譜（S4）只拿來換成光譜裡比較好的人，不會把光譜裡的人換成光譜外的人', () => {
    const sv = { spectrum: ['P1', 'P4', 'P9'], primary: { low: { weight: 0.3 }, high: { weight: 0.7 } } as never };
    // 4567 在那條路上最好；1567（換成光譜裡比較好的 1）在光譜容差內 → 換；2567（光譜外的人）不比。
    const pool = [c('4567', 0.0, 0.9), c('1567', 0.0, 0.89), c('2567', 0.0, 0.89)];
    const r = intervalPick(sv as never, pool, better)!;
    expect(seats(r.pick.team)).toBe('1567');
    expect(r.why).toBe('spectrum');
    const r2 = intervalPick(sv as never, [c('1567', 0.0, 0.9), c('2567', 0.0, 0.9)], better)!;
    expect(seats(r2.pick.team)).toBe('1567');
    expect(r2.why).toBeNull();
    const r3 = intervalPick(sv as never, [c('2567', 0.0, 0.9), c('1567', 0.0, 0.89)], better)!;
    expect(seats(r3.pick.team)).toBe('2567');
  });

  it('只在一條路上乾淨的隊不算守住不變量：有守住的隊時從守住的隊挑', () => {
    const pool = [c('123', 0.9, 0.0), c('124', 0.6, 0.6)];
    const r = intervalPick(view(0.7), pool, better, { safe: (t) => seats(t) !== '123' })!;
    expect(seats(r.pick.team)).toBe('124');
  });
});

describe('容錯的例外：只在一條路上沒守住（一定或幾乎一定有壞人）、兩條路一起看可靠得多的隊（LOYAL_INTERVAL_BOLD，2026-12-17）', () => {
  // 第 1 局 578 全成功；第 2 局第 1 次是 6 家（忠臣）派 4 人。1 家派過 1-1 的 157，照「157 有幾壞」分兩條路：
  // 5678 只在「157 至少二壞」那條路上一定有壞人；守住兩條路的 6780 要帶 0（比 5 可疑得多；2026-12-18 跨層只算一次之前是 6789、帶 9）。
  const R2 = ['175', '216', '316', '469', '578', 'ooo'];
  const L = (): PlayerObservation => scenario('501832', R2, '6');
  /** 帶自己、守得住兩條路的 4 人隊。 */
  const safeTeams = (p: { view: IntervalView }, obs: PlayerObservation): string[][] =>
    combos(obs.allPlayerIds.filter((id) => id !== obs.myPlayerId), 3).map((t) => [obs.myPlayerId, ...t]).filter((t) => p.view.safe(t));
  it('忠臣留著成功的隊（5678），不拆成 6780；白話寫出守住兩條路的隊和為什麼不派它', () => {
    const obs = L();
    expect(obs.myRole).toBe('loyal');
    // 2026-12-24 起預設先照「578 全好還是有人藏」分路，一樣留 5678；這條例外釘在「157 有幾壞」的分法（位元 1、2）。
    expect(seats(loyalIntervalPick(tuningOf(), obs)!.team)).toBe('5678');
    const p = loyalIntervalPick(tuningOf({ loyalInterval: 3 }), obs)!;
    expect(seats(p.team)).toBe('5678');
    expect(p.bold).toBeDefined();
    expect(seats(p.result.pick.team)).toBe('6780');
    const txt = loyalIntervalPlain(obs, p);
    expect(txt).toContain('守住兩條路的隊是6、7、8、0家，要帶0家');
    expect(txt).toContain('派5、6、7、8家');
    expect(txt).not.toMatch(/[%％]|機率|偏壞|偏好|門檻|估計/);
    // 原本的隊照方法也說得通就不換（兩條路一起看差不多可靠、不帶要避開的人）。
    expect(loyalIntervalKeeps(p, ids('5678'))).toBe(true);
    expect(loyalIntervalKeeps(p, ids('6780'))).toBe(false);
    // 守得住兩條路的隊裡兩條路一起看最可靠的那一隊，也不到 5678 的一半（`LOYAL_INTERVAL_BOLD` 註解的例子）。
    const safeBest = Math.max(...safeTeams(p, obs).map((t) => intervalOverallClean(p.view, t)));
    expect(safeBest).toBeGreaterThan(0);
    expect(safeBest).toBeLessThan(0.5 * intervalOverallClean(p.view, p.team));
  });
  it('例外的基準是守得住兩條路的隊裡最可靠的那一隊，不是方法挑的那一隊（#623 第 1 點）', () => {
    // 5 家（忠臣）在 2-1 當隊長：方法挑 5678（守得住）；守得住的隊裡兩條路一起看最可靠的是 1258。
    // 1578 只在一條路上沒守住：比 5678 可靠 1.5 倍以上，但比 1258 不到 1.5 倍 → 不用例外，照方法派 5678。
    const obs = scenario('796380', ['107 52+', '281 60+', '325 0+', '439 026+', 'oox'], '5');
    expect(obs.myRole).toBe('loyal');
    const p = loyalIntervalPick(tuningOf(), obs)!;
    const overall = (d: string): number => intervalOverallClean(p.view, ids(d));
    const safe = safeTeams(p, obs);
    expect(seats(p.result.pick.team)).toBe('5678');
    expect(seats(safe.reduce((m, t) => (intervalOverallClean(p.view, t) > intervalOverallClean(p.view, m) ? t : m)))).toBe('1258');
    expect(intervalBoldSide(p.view, ids('1578'))).not.toBeNull();
    expect(overall('1578')).toBeGreaterThan(LOYAL_INTERVAL_BOLD * overall('5678'));
    expect(overall('1578')).toBeLessThan(LOYAL_INTERVAL_BOLD * overall('1258'));
    expect(p.bold).toBeUndefined();
    expect(seats(p.team)).toBe('5678');
  });
  it('投票和當隊長同一條（Gemini 審查 2026-12-18）：6 家自己派的 5678 輪到投票時同意，不會被「沒守住」反對；白話寫一定有壞人的那條路', () => {
    const obs = { ...L(), proposedTeam: ids('5678'), currentLeader: 'P6' };
    const r = loyalIntervalVoteRead(tuningOf(), obs)!;
    expect(r.safe).toBe(false);
    expect(r.bold).toEqual({ side: 'high', certain: true });
    expect(r.approvable).toBe(true);
    expect(r.vote).toBe(true);
    const txt = loyalIntervalVotePlain(obs, r);
    expect(txt).toContain('5、6、7、8家只有在1、5、7家至少二壞（多壞）時一定有壞人');
    expect(txt).not.toMatch(/[%％]|機率|偏壞|偏好|門檻|估計/);
  });
  it('夠不夠格（Gemini 審查第二輪）：只在一條路上沒守住才算；那條路乾淨 0 = 一定有壞人，不到 τ = 幾乎一定；兩條路都好的隊不會因為不是 0 被排除', () => {
    const mk = (c: [number, number]): IntervalView => ({ primary: { low: { weight: 0.5 }, high: { weight: 0.5 } }, safe: () => c[0] >= 0.1 && c[1] >= 0.1, clear: () => true, cleanIn: () => c } as unknown as IntervalView);
    expect(intervalBoldSide(mk([0, 0.8]), [])).toEqual({ side: 'low', certain: true });
    expect(intervalBoldSide(mk([0.04, 0.9]), [])).toEqual({ side: 'low', certain: false });
    expect(intervalBoldSide(mk([0.9, 0]), [])).toEqual({ side: 'high', certain: true });
    expect(intervalBoldSide(mk([0.5, 0.5]), [])).toBeNull();
    expect(intervalBoldSide(mk([0.05, 0.05]), [])).toBeNull();
  });
  it('Spot 3 的 5 家（忠臣）照舊派 Edward 的隊：例外只在差很多時才用', () => {
    const p = loyalIntervalPick(tuningOf(), L3())!;
    expect(p.bold).toBeUndefined();
  });
});

describe('區間判斷換掉的票：給人看的理由說的就是這一步（#596）', () => {
  const others = ['P1', 'P2', 'P3', 'P4', 'P6', 'P7', 'P8', 'P9', 'P10'];
  const teams: string[][] = [];
  for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) for (let k = j + 1; k < others.length; k++) teams.push(['P5', others[i], others[j], others[k]]);
  /** 同一份紀錄當成第 3 局；每一隊自己的 `gameId`（共識層的五格一局一份快取）。 */
  const voteOn = (team: string[], tag: string): PlayerObservation =>
    ({ ...L3(), currentRound: 3, gamePhase: 'team_vote', currentLeader: 'P6', proposedTeam: team, gameId: `${tag}-${seats(team)}` });
  const said = (obs: PlayerObservation, agent: HeuristicAgent, vote: boolean): string => explainTeamVote(explainSnapshot(obs, agent)!, vote, agent).plain!.choice;

  it('不接原本那條路徑讀的證據（那是另一個方向的決定讀的）', () => {
    // 1459 帶了兩條路都偏壞的 4、9：讀法反對。把留下的軌跡改成「照後驗贊成」、共識層關著：換票的就是區間判斷。
    const obs = voteOn(ids('1459'), 'flip');
    const agent = new HeuristicAgent('P5', undefined, undefined, { consensusLayerRB: 0 });
    expect(agent.act(obs)).toEqual({ type: 'team_vote', vote: false });
    const forward = agent.lastForward!.forward;
    const made = forward.last!;
    forward.last = {
      ...made, action: { type: 'team_vote', vote: true },
      reasoningTrace: { ...made.reasoningTrace, summary: '', chosen: { ...made.reasoningTrace.chosen, description: 'good Bayesian vote criteria (good)' } },
    };
    const c = said(obs, agent, false);
    expect(c).toMatch(/忠臣照區間判斷投票.*所以反對/);
    expect(c).not.toMatch(/少了這件事|最可能是|【經驗】/);
  });

  it('共識層要反對、區間判斷又換回同意：說的是區間判斷，不是原本那條規則', () => {
    let back = 0;
    for (const team of teams) {
      const obs = voteOn(team, 'back');
      if (loyalIntervalVoteRead(tuningOf({}), obs)?.vote !== true) continue;
      setIronProviderRB(() => [{ id: team[1], state: 'ironRed', reason: '測試' }]);
      try {
        const agent = new HeuristicAgent('P5');
        const a = agent.act(obs);
        const traced = agent.lastForward!.forward.last!.action;
        if (a.type !== 'team_vote' || !a.vote || traced.type !== 'team_vote' || !traced.vote) continue;
        back++;
        const c = said(obs, agent, true);
        expect(c, seats(team)).toMatch(/忠臣照區間判斷投票.*所以同意/);
        expect(c, seats(team)).not.toMatch(/少了這件事|最可能是|【經驗】/);
      } finally {
        setIronProviderRB(undefined);
      }
      if (back >= 2) break;
    }
    expect(back).toBeGreaterThan(0);
  });
});

describe('#623 第 3 點：夠格當例外、但沒守住的正是比較重的那條路 → 白話不寫「說不上明顯好或明顯壞」', () => {
  it('讀法不改票（null）時三種寫法各自照實寫', () => {
    const base = L3();
    const tun = tuningOf({});
    const obs: PlayerObservation = { ...base, gamePhase: 'team_vote', currentLeader: 'P6', proposedTeam: ids('5678') };
    const r = loyalIntervalVoteRead(tun, obs)!;
    expect(r).not.toBeNull();
    const other = r.side === 'low' ? 'high' : 'low';
    // 沒守住的是比較重的那條路：這條路上一定／幾乎一定有壞人，另一條路成立時才乾淨。
    const heavy = loyalIntervalVotePlain(obs, { ...r, vote: null, onTeam: true, bold: { side: r.side, certain: true } });
    expect(heavy).toContain('在這條路上一定有壞人，另一條路成立時才乾淨');
    expect(heavy).toContain('讀法不反對，但還有明顯更好的隊，也不主動同意，照原本的想法投');
    expect(heavy).not.toContain('說不上明顯好或明顯壞');
    expect(loyalIntervalVotePlain(obs, { ...r, vote: null, onTeam: true, bold: { side: r.side, certain: false } })).toContain('在這條路上幾乎一定有壞人');
    // 沒守住的是比較輕的那條路、或不夠格當例外：照舊。
    expect(loyalIntervalVotePlain(obs, { ...r, vote: null, onTeam: true, bold: { side: other, certain: true } })).toContain('在這條路上說不上明顯好或明顯壞，照原本的想法投');
    expect(loyalIntervalVotePlain(obs, { ...r, vote: null, onTeam: true, bold: null })).toContain('在這條路上說不上明顯好或明顯壞，照原本的想法投');
    // 不在隊上、隊說得通：照舊先說不主動外白。
    expect(loyalIntervalVotePlain(obs, { ...r, vote: null, onTeam: false, approvable: true, bold: { side: r.side, certain: true } })).toContain('它不在隊上，不主動開外白');
    for (const t of [heavy]) expect(t).not.toMatch(/%|機率|\d\.\d/);
  });
});
