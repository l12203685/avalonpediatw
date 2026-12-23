/**
 * 白話理由整段不講機率（#596 第二批；站長「AI 理由要像覆盤：純邏輯，不講誰偏壞幾%」）。
 *
 * - 自對局抽樣：十席都是預設的百科AI（和機器人桌同一套），照固定種子打；每一局照固定規則抽一部分決定（派隊、投票、任務牌、湖、宣告、刺殺），
 *   當場產生理由，檢查白話三段（它知道什麼／它怎麼看／所以）。
 * - 情境題庫（`ai/scenarios/fixtures.json`）每一題都讓同一位百科AI 出手、產生理由，同樣檢查。
 *
 * 檢查的是白話三段；`reason`／`rule`／`suspects`（網站收在「細節」）照設計留著數字，不在這裡。
 *
 * CI 跑小樣本（預設 8 局）。完整的 300 局在本機跑（可以分段）：
 *   EXPLAIN_LINT_GAMES=300 npx vitest run src/__tests__/ExplainNoProbability.test.ts
 *   EXPLAIN_LINT_GAMES=100 EXPLAIN_LINT_START=100 npx vitest run src/__tests__/ExplainNoProbability.test.ts
 * 只印彙總數字（機器人桌，沒有玩家資料）。
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import { HeuristicAgent } from '../ai/HeuristicAgent';
import { SelfPlayEngine } from '../ai/SelfPlayEngine';
import { getDefaultAgentTuning, type AgentTuning } from '../ai/AgentTuning';
import { seededRandom, withSeededRandom } from '../ai/benchmark/agreement';
import { deriveValidLakeTargets } from '../ai/LakePolicy';
import {
  explainAssassination, explainLakeClaim, explainLakeTarget, explainQuestCard, explainSnapshot, explainTeamProposal, explainTeamVote, type DecisionExplanation,
} from '../ai/explain';
import { buildScenario, observationOf, type ScenarioFile } from '../ai/scenarios/scenarioSuite';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../ai/types';

const GAMES = Math.max(1, Number.parseInt(process.env.EXPLAIN_LINT_GAMES ?? '8', 10) || 8);
const START = Math.max(0, Number.parseInt(process.env.EXPLAIN_LINT_START ?? '0', 10) || 0);
const SEED = 20261223;

/**
 * #596 列的字眼（%、機會、機率、估計、幾成、分數最高、排第），加上同一類的寫法：幾成的各種數字、分數／評分／打分、第幾名／第幾高、權重。
 * 「一成功」「兩成立」這種剛好相連的字不算。
 */
const PLAIN_BANNED = /[%％]|機率|機會|估計|幾成|[一二兩三四五六七八九十]成(?![功立為員])|分數|評分|打分|排第|第\s*[0-9一二三四五六七八九十]+\s*(名|高|可疑)|權重|bits/;
/** 內部的東西：玩家代號（P3）、三個以上連著的英文字母（規則原文）、小數；還有第一人稱（理由講的是那位 AI，一律用「它」）。 */
const PLAIN_INTERNAL = /P\d|[A-Za-z]{3,}|\d\.\d|我/;

/** 拿別人的正常票（在隊上贊成、不在隊上反對）當理由：正常票只反映在不在隊上，不是理由（講他自己這一票的「，正常票」不算）。 */
const BARE_NORMAL_VOTE = /投(?:贊成（內白|反對（外黑)(?!，正常票)[^（）]*）/;
/** 同一隊剛說過又說一次（「它派 3、4、5家（含自己）。派345：…」）。 */
const TEAM_TWICE = /^它派 [^（]*（[^）]*）。派[0-9、]+家?(?=[。：；]|$)/;
/** 兩根拇指互相當理由（6家 是莫甘娜因為 5家 是梅林、5家 是梅林因為 6家 是莫甘娜）。 */
const THUMB_CIRCLE = /另一根拇指[^；。]*是(梅林|莫甘娜)，.*另一根拇指[^；。]*是(?!\1)(?:梅林|莫甘娜)，/;

type Kind = 'propose' | 'vote' | 'card' | 'lake' | 'claim' | 'kill';
/** 每一種決定每隔幾個抽一個（湖、宣告、刺殺每一個都看）。 */
const EVERY: Record<Kind, number> = { propose: 4, vote: 29, card: 7, lake: 1, claim: 1, kill: 1 };

interface Sample { kind: Kind; role: string; round: number; ex: DecisionExplanation }

class RecAgent implements AvalonAgent {
  readonly agentType = 'heuristic' as const;
  readonly inner: HeuristicAgent;
  constructor(readonly agentId: string, tuning: AgentTuning, private readonly gameSeed: string, private readonly take: (kind: Kind) => boolean, private readonly out: Sample[]) {
    this.inner = new HeuristicAgent(agentId, undefined, undefined, tuning);
  }

  private seedFor(obs: PlayerObservation, extra = ''): string {
    return [
      this.gameSeed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`,
      `V${obs.voteHistory.length}`, `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`,
      obs.proposedTeam.join(','), extra,
    ].join('|');
  }

  /** 理由在決定之後照線上的做法產生：拿出手當下的複本（`explainSnapshot`）、用自己的亂數，不動到這一局的亂數。 */
  private explain(kind: Kind, obs: PlayerObservation, run: (view: PlayerObservation) => DecisionExplanation): void {
    if (!this.take(kind)) return;
    const ex = withSeededRandom(this.seedFor(obs, `explain-${kind}`), () => run(explainSnapshot(obs, this.inner)!));
    this.out.push({ kind, role: obs.myRole, round: obs.currentRound ?? 0, ex });
  }

  onGameStart(obs: PlayerObservation): void { this.inner.onGameStart(obs); }

  act(obs: PlayerObservation): AgentAction {
    const action = withSeededRandom(this.seedFor(obs), () => this.inner.act(obs));
    if (action.type === 'team_select') this.explain('propose', obs, (o) => explainTeamProposal(o, action.teamIds, this.inner));
    else if (action.type === 'team_vote') this.explain('vote', obs, (o) => explainTeamVote(o, action.vote, this.inner));
    else if (action.type === 'quest_vote') this.explain('card', obs, (o) => explainQuestCard(o, action.vote, this.inner));
    else if (action.type === 'assassinate') this.explain('kill', obs, (o) => explainAssassination(o, action.targetId, this.inner));
    return action;
  }

  pickLakeTarget(obs: PlayerObservation, validTargets?: readonly string[]): string {
    const target = withSeededRandom(this.seedFor(obs, 'lake'), () => this.inner.pickLakeTarget(obs, validTargets));
    this.explain('lake', obs, (o) => explainLakeTarget(o, target, validTargets ?? deriveValidLakeTargets(o), this.inner.tuning));
    return target;
  }

  declareLake(obs: PlayerObservation, targetId: string, trueFaction: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    const claim = withSeededRandom(this.seedFor(obs, `claim-${targetId}`), () => this.inner.declareLake(obs, targetId, trueFaction));
    this.explain('claim', obs, (o) => explainLakeClaim(o, targetId, trueFaction, claim, this.inner.tuning));
    return claim;
  }

  onGameEnd(obs: PlayerObservation, won: boolean): void { this.inner.onGameEnd(obs, won); }
}

/** 一則理由的白話三段裡不該出現的東西（空 = 乾淨）。 */
function problems(where: string, ex: DecisionExplanation): string[] {
  const p = ex.plain;
  if (!p) return [`${where}: 沒有白話`];
  const out: string[] = [];
  for (const [name, text] of [['知道', p.know], ['怎麼看', p.read], ['所以', p.choice]] as const) {
    if (text.trim().length <= 4) out.push(`${where} ${name}: 太短「${text}」`);
    // 「它知道什麼」是照列紀錄，不是理由。
    for (const re of name === '知道' ? [PLAIN_BANNED, PLAIN_INTERNAL] : [PLAIN_BANNED, PLAIN_INTERNAL, BARE_NORMAL_VOTE, TEAM_TWICE, THUMB_CIRCLE]) {
      const m = re.exec(text);
      if (m) out.push(`${where} ${name}: 「${text.slice(Math.max(0, m.index - 24), m.index + 24)}」`);
    }
  }
  return out;
}

/**
 * 說的理由跟實際的動作相反（站長 2026-12-10：「它投反對…所以它贊成」）：最後一個「所以贊成／反對」跟投的票不同、說它在（不在）隊上但其實不是、
 * 異常票卻說「在隊上贊成、不在隊上反對」；任務牌同理。
 */
function contradictions(where: string, ex: DecisionExplanation): string[] {
  const c = ex.plain?.choice ?? '';
  const out: string[] = [];
  const say = (text: string): void => { out.push(`${where} 理由跟動作相反（${text}）：「${c.slice(0, 160)}」`); };
  const vote = /它投(贊成|反對)（(內|外)[白黑]，(正常|異常)票）/.exec(c);
  if (vote) {
    const rest = c.slice(vote.index + vote[0].length);
    const said = [...rest.matchAll(/(?:所以|照樣|一律|直接)(?:它)?(?:也|照正常票)?(贊成|反對|外白|內白|內黑|外黑)|(贊成|反對)比較有利/g)].pop();
    const word = said ? said[1] ?? said[2] : null;
    if (word && (/[贊白]/.test(word) ? '贊成' : '反對') !== vote[1]) say(word);
    if (vote[3] === '異常' && /在隊上贊成、不在隊上反對|照正常票/.test(rest)) say('正常票');
    if (vote[2] === '外' && /它在隊上/.test(rest)) say('在隊上');
    if (vote[2] === '內' && /它不在隊上/.test(rest)) say('不在隊上');
  }
  const card = /它出(失敗|成功)/.exec(c);
  if (card) {
    const said = [...c.slice(card.index + card[0].length).matchAll(/(?:所以|這次它)(?:自己)?出(失敗|成功)/g)].pop();
    if (said && said[1] !== card[1]) say(said[0]);
  }
  return out;
}

/** 說不出理由的（「……不適用，所以不列」：對不上當時的決定；湖人的「不一定就是這個原因」）。百科AI 的每一手都留著當時的軌跡，不應該有。 */
const noReason = (ex: DecisionExplanation): boolean => /所以不列|不一定就是這個原因/.test(ex.plain?.choice ?? '');

/** 白話翻不出來的規則（「規則原文在細節裡」）：規則原文收在 `rule`。 */
function untranslated(ex: DecisionExplanation): string[] {
  if (noReason(ex) || !ex.plain?.choice.includes('規則原文在細節裡')) return [];
  const m = /規則原文：(.*)$/.exec(ex.rule ?? '');
  return [m ? m[1].replace(/\d+(\.\d+)?/g, 'N').slice(0, 80) : '（沒有原文）'];
}

describe('白話理由：整段不講機率（#596）', () => {
  it('字眼表：抓得到幾成、分數、名次，不誤抓「一成功」', () => {
    for (const bad of ['七成', '不到一成', '機率', '有機會', '估計', '分數最高', '排第 2', '第 2 高', '第二名', '30%', '權重 0.4', '照評分挑']) expect(bad).toMatch(PLAIN_BANNED);
    for (const ok of ['第 1 局任務一成功就照派', '兩種讀法都不成立', '贊成', '換成', '第 2 局', '第 3 次提議', '最像梅林的是 3家']) expect(ok).not.toMatch(PLAIN_BANNED);
  });

  it('拿正常票當理由、同一隊說兩次的抓得到', () => {
    const at = (choice: string): string[] => problems('x', { reason: '', suspects: [], plain: { know: '它是忠臣（好人）', read: '還沒有任何紀錄，先保留。', choice } });
    expect(at('它投反對（內黑，異常票）。讓它不放心這隊的主要是：7家 在 2-1 對 2家派的 2347 投贊成（內白，這隊後來第 2 局任務失敗）；少了這件事，它會比較放心這隊。')).toHaveLength(1);
    expect(at('它投反對（外黑，正常票）。讓它不放心這隊的主要是：7家 在 2-1 對 2家派的 2347 投贊成（內白）——外白過 1家、又上了反對 1家 的隊。')).toHaveLength(1);
    expect(at('它投反對（外黑，正常票）。讓它不放心這隊的主要是：7家 在 2-1 對 2家派的 2345 投贊成（外白）；少了這件事，它會比較放心這隊。')).toEqual([]);
    expect(at('它派 3、4、5家（含自己）。派345：不帶出過失敗任務的人。')).toHaveLength(1);
    expect(at('它派 3、4、5家（含自己）。不帶出過失敗任務的人。')).toEqual([]);
  });

  it('理由跟動作相反的抓得到', () => {
    const at = (choice: string): string[] => contradictions('x', { reason: '', suspects: [], plain: { know: '', read: '', choice } });
    expect(at('它投反對（內黑，異常票）。沒有特別的理由就投正常票（在隊上贊成、不在隊上反對），不代表它對這隊的看法。')).toHaveLength(1);
    expect(at('它投反對（外黑，正常票）。這是它自己派的隊（它外灑、沒派自己），隊長照樣贊成自己的隊。')).toHaveLength(1);
    expect(at('它投贊成（外白，異常票）。這隊一定會失敗，所以反對。')).toHaveLength(1);
    expect(at('它投贊成（外白，異常票）。它在隊上，所以贊成。')).toHaveLength(1);
    expect(at('它出成功。紅方已經拿兩局，所以出失敗。')).toHaveLength(1);
    expect(at('它投反對（內黑，異常票）。只看公開紀錄的忠臣會贊成；但第 2 局它在隊上，這隊有紅方，所以內黑。')).toEqual([]);
    expect(at('它出成功。隊上有兩位互相認得的紅方，照約定只由一位出（這次它出成功）。')).toEqual([]);
  });

  it(`自對局抽樣（種子 ${SEED}，第 ${START}–${START + GAMES - 1} 局）：每一則抽到的理由三段都沒有機率、分數、內部代號`, async () => {
    const tuning = getDefaultAgentTuning();
    const engine = new SelfPlayEngine();
    const samples: Sample[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const originalRandom = Math.random;
    try {
      for (let i = START; i < START + GAMES; i++) {
        const gameSeed = `${SEED}|${i}`;
        const seen: Record<Kind, number> = { propose: 0, vote: 0, card: 0, lake: 0, claim: 0, kill: 0 };
        // 每一局從不同的位置開始數，抽到的座位、局數才會輪到。
        const take = (kind: Kind): boolean => (seen[kind]++ + i) % EVERY[kind] === 0;
        const agents = Array.from({ length: 10 }, (_, k) => new RecAgent(`P${k + 1}`, tuning, gameSeed, take, samples));
        Math.random = seededRandom(`${gameSeed}|setup`);
        try {
          await engine.runGame(agents, false);
        } finally {
          Math.random = originalRandom;
        }
      }
    } finally {
      log.mockRestore();
    }
    const bad = samples.flatMap((s) => [...problems(`${s.kind} ${s.role} 第${s.round}局`, s.ex), ...contradictions(`${s.kind} ${s.role} 第${s.round}局`, s.ex)]);
    const raw = samples.flatMap((s) => untranslated(s.ex));
    const blank = samples.filter((s) => noReason(s.ex)).map((s) => `${s.kind} ${s.role} 第${s.round}局`);
    const byKind = (k: Kind): number => samples.filter((s) => s.kind === k).length;
    const kinds = (['propose', 'vote', 'card', 'lake', 'claim', 'kill'] as const).map((k) => `${k} ${byKind(k)}`).join('、');
    process.stdout.write(`白話理由抽樣：${GAMES} 局、${samples.length} 則（${kinds}）；有問題 ${bad.length} 則；說不出理由 ${blank.length} 則${blank.length > 0 ? `：${blank.join('、')}` : ''}；白話翻不出來的規則 ${raw.length} 則${raw.length > 0 ? `：${[...new Set(raw)].join(' ｜ ')}` : ''}\n`);
    expect(bad.slice(0, 20)).toEqual([]);
    expect(blank).toEqual([]);
    // 每一種決定都抽到了。
    for (const k of ['propose', 'vote', 'card', 'lake', 'kill'] as const) expect(byKind(k), k).toBeGreaterThan(0);
    // 白話翻不出來的規則（只剩「這步由一條特定規則決定」）要很少：新的規則要在 explainPlain.ts 補白話。
    expect(raw.length / samples.length).toBeLessThanOrEqual(0.02);
  }, 300_000 + GAMES * 20_000);

  it('情境題庫每一題百科AI 的決定：理由三段都沒有機率、分數、內部代號，也都說得出理由', () => {
    const file = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'ai', 'scenarios', 'fixtures.json'), 'utf8')) as ScenarioFile;
    const tuning = getDefaultAgentTuning();
    const RED = new Set(['assassin', 'morgana', 'mordred', 'oberon', 'minion']);
    const bad: string[] = [];
    const blank: string[] = [];
    let n = 0;
    for (const fx of file.scenarios.filter((x) => !x.bank)) {
      const built = buildScenario(fx);
      const obs = observationOf(built);
      const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, { ...tuning });
      const ex = withSeededRandom(fx.id, (): DecisionExplanation => {
        if (built.point.kind === 'lake') {
          const seat = built.game.lakes[built.point.lake].targetSeat;
          if (seat === 0) {
            const valid = deriveValidLakeTargets(obs);
            return explainLakeTarget(obs, agent.pickLakeTarget(obs, valid), valid, tuning);
          }
          const target = obs.allPlayerIds[seat - 1];
          const truth = RED.has(built.game.seatRoles[seat - 1]) ? 'evil' : 'good';
          return explainLakeClaim(obs, target, truth, agent.declareLake(obs, target, truth), tuning);
        }
        const a = agent.act(obs);
        const view = explainSnapshot(obs, agent)!;
        switch (a.type) {
          case 'team_select': return explainTeamProposal(view, a.teamIds, agent);
          case 'team_vote': return explainTeamVote(view, a.vote, agent);
          case 'quest_vote': return explainQuestCard(view, a.vote, agent);
          case 'assassinate': return explainAssassination(view, a.targetId, agent);
        }
      });
      n++;
      bad.push(...problems(fx.id, ex), ...contradictions(fx.id, ex));
      if (noReason(ex)) blank.push(fx.id);
    }
    process.stdout.write(`情境題庫 ${n} 題；說不出理由 ${blank.length} 題${blank.length > 0 ? `：${blank.join('、')}` : ''}\n`);
    expect(n).toBeGreaterThan(80);
    expect(bad.slice(0, 20)).toEqual([]);
    expect(blank).toEqual([]);
  }, 300_000);
});
