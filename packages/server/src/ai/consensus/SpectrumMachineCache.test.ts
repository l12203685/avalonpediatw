/**
 * #435：五格狀態機的前綴快取要分局——同一局的結果不可以跟同一個程序先前跑過的局有關。
 *
 * 原因（見 `SpectrumMachine.ts` 的 `gameCaches`）：`step()` 的後驗會看 `gamePhase`（隊長選隊時用另一組讀法）、`currentLeader`、`failCount`，
 * 但快取鍵只有觀察者身分和事件前綴。所有局共用一份快取時，(1) 別的局先用同一把鍵填了別的階段算的狀態，或
 * (2) 快取在這一局中途被先前的局擠到上限、整個清空，之後重算的狀態是比較晚的階段算的——兩種都會改變這一局的決定。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING } from '../AgentTuning';
import { bayesOptionsOf, type BayesOptions } from '../belief/BayesBelief';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from '../scenarios/scenarioSuite';
import { releaseSpectrumGame, spectrumMachine, type MachineState } from './SpectrumMachine';
import type { PlayerObservation } from '../types';

// 0 刺客、7 莫甘娜、8 莫德雷德、6 奧伯倫、4 派西、3 梅林（和 ConsensusLayer.test.ts 同一局）
const ROLES = '078643';
const REC = ['134', '245', '356', '467', '159', 'ooo', '6789', '7890', '8901', '1590 23+', 'ooox', '0>4 o', '0123'];
function obsAt(record: string[], ask: ScenarioAsk): PlayerObservation {
  return observationOf(buildScenario({ id: 'sm-cache', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture));
}
const seatsOf = (m: MachineState): unknown => [...m.seats.values()].map((s) => [s.id, s.bin, s.red, s.blue, s.source, Math.round(s.pRed * 1e9)]);

describe('SpectrumMachine prefix cache is per game (#435)', () => {
  it('a state another game cached under the same key (computed in another phase) is not reused', () => {
    // 隊長選隊時後驗用另一組讀法（`leadVoteTemper`／`leadProposalTemper`），所以同一段紀錄在「選隊」和「投票」算出來的狀態不同。
    const opts: BayesOptions = { ...bayesOptionsOf(DEFAULT_AGENT_TUNING), leadVoteTemper: 0.2, leadProposalTemper: 0.2 };
    const base = obsAt(REC, { kind: 'team', seat: '1' });
    const voting = (gameId: string): PlayerObservation => ({ ...base, gamePhase: 'team_vote', gameId });
    const picking = (gameId: string): PlayerObservation => ({ ...base, gamePhase: 'team_select', gameId });
    // 前提：這兩個階段真的算出不同的狀態（否則這個測試什麼都沒驗）。`optsKey` 不同 = 各自一份全新的快取。
    const coldVote = seatsOf(spectrumMachine(voting('cold-vote'), opts, 'sm-cache-cold-vote'));
    const coldPick = seatsOf(spectrumMachine(picking('cold-pick'), opts, 'sm-cache-cold-pick'));
    expect(coldVote).not.toEqual(coldPick);
    // 同一個程序：另一局（同座位、同角色、公開紀錄剛好相同）先在選隊階段算過，再輪到這一局投票。
    spectrumMachine(picking('another-game'), opts, 'sm-cache-warm');
    const warmVote = seatsOf(spectrumMachine(voting('this-game'), opts, 'sm-cache-warm'));
    expect(warmVote).toEqual(coldVote);
  });

  it('earlier games filling the shared cap do not wipe this game\'s states mid-game', async () => {
    const opts: BayesOptions = { ...bayesOptionsOf(DEFAULT_AGENT_TUNING), leadVoteTemper: 0.2, leadProposalTemper: 0.2 };
    const plain = bayesOptionsOf(DEFAULT_AGENT_TUNING);
    const base = obsAt(REC, { kind: 'team', seat: '1' });
    const other = obsAt(REC, { kind: 'vote', seat: '2', team: '1234' });
    const earlier = obsAt(['134'], { kind: 'team' });
    // 全新的模組 = 全新程序的快取。先前的局各留下一筆（一個事件、各自的設定字串），再跑這一局：
    // 1 家（隊長）選隊時算一次，同一局的 2 家算一次，然後 1 家投票（紀錄沒有變）再問一次。
    async function play(earlierGames: (cap: number, events: number) => number): Promise<unknown> {
      vi.resetModules();
      const sm = await import('./SpectrumMachine');
      const events = sm.spectrumMachine({ ...base, gamePhase: 'team_select', gameId: 'count' }, opts, 'sm-cap-count').events;
      expect(events).toBeGreaterThan(1);
      vi.resetModules();
      const fresh = await import('./SpectrumMachine');
      const n = earlierGames(fresh.CACHE_MAX, events);
      for (let i = 0; i < n; i++) fresh.spectrumMachine({ ...earlier, gameId: `earlier-${i}` }, plain, `sm-cap-earlier-${i}`);
      fresh.spectrumMachine({ ...base, gamePhase: 'team_select', gameId: 'this-game' }, opts, 'sm-cap');
      fresh.spectrumMachine({ ...other, gameId: 'this-game' }, opts, 'sm-cap');
      return seatsOf(fresh.spectrumMachine({ ...base, gamePhase: 'team_vote', gameId: 'this-game' }, opts, 'sm-cap'));
    }
    // 冷啟動：投票時命中選隊時存的狀態。
    const cold = await play(() => 0);
    // 先前的局留下「上限 − 1 家這一次的筆數 − 1」筆：沒分局的快取會在 2 家那一次到上限、整個清空，1 家投票時整串重算（修正前因此不同）。
    const warm = await play((cap, events) => cap - events - 1);
    expect(warm).toEqual(cold);
  }, 120_000);

  it('一局打完放掉那一局的快取：之後同一把鍵重算（不是留著的那份），結果一樣', () => {
    const opts = bayesOptionsOf(DEFAULT_AGENT_TUNING);
    const obs = { ...obsAt(REC, { kind: 'team', seat: '1' }), gameId: 'release-me' };
    const a = spectrumMachine(obs, opts, 'sm-release');
    expect(spectrumMachine(obs, opts, 'sm-release')).toBe(a);
    releaseSpectrumGame('release-me');
    releaseSpectrumGame('never-seen');
    const b = spectrumMachine(obs, opts, 'sm-release');
    expect(b).not.toBe(a);
    expect(seatsOf(b)).toEqual(seatsOf(a));
  });
});
