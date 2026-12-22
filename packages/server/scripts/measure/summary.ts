/**
 * 騎士 AI 量測的彙總結果（summary.json 的形狀）與給人看的 Markdown（純函式）。欄位的意思見 docs/ai/MEASURE.md。
 */
import type { HumanPair, PairedRate, RatioDelta, SelfPlayPair } from './pair';

/** 這一次量測量的是什麼（工作流程帶進來；本機彙總可以不給）。 */
export interface MeasureMeta {
  label?: string;
  mode?: string;
  seed?: string;
  games?: number;
  shards?: number;
  players?: number;
  baseRef?: string;
  baseSha?: string;
  baseFlags?: string;
  candRef?: string;
  candSha?: string;
  candFlags?: string;
  runUrl?: string;
  node?: string;
}

/** 真人重播的一張表：`datasetSame`＝兩邊讀的是同一份真人資料集（雜湊相同；本機彙總沒給雜湊時是 null）。 */
export interface HumanTable extends HumanPair { datasetSame: boolean | null }

/** 一片回報自己實際跑的：檢出的 sha、帶給量測腳本的開關（工作流程每個 job 寫一份 `run_*.json`）。 */
export interface RunFact { kind: 'selfplay' | 'human'; arm: 'base' | 'cand'; sha: string; flags: string }

/**
 * 各片實際跑的版本與開關是不是這次量測宣告的那一組；回傳不一樣的地方（空＝全部一樣）。
 * 要量的每一種、每一邊至少要有一片回報。宣告的是「基準 vs 候選」，跑的卻是同一組（或別的版本），數字就沒有意義，所以彙總前先對。
 */
export function runProblems(meta: MeasureMeta, runs: readonly RunFact[], mode: 'selfplay' | 'human' | 'both'): string[] {
  const want = { base: { sha: meta.baseSha ?? '', flags: meta.baseFlags ?? '' }, cand: { sha: meta.candSha ?? '', flags: meta.candFlags ?? '' } };
  const out: string[] = [];
  for (const kind of ['selfplay', 'human'] as const) {
    if (mode !== 'both' && mode !== kind) continue;
    for (const arm of ['base', 'cand'] as const) {
      const mine = runs.filter((r) => r.kind === kind && r.arm === arm);
      if (mine.length === 0) out.push(`${kind} ${arm}：沒有任何一片回報實際跑的版本與開關`);
      for (const r of mine) {
        if (r.sha !== want[arm].sha || r.flags !== want[arm].flags) {
          out.push(`${kind} ${arm}：實際跑的是 ${r.sha.slice(0, 8) || '?'} [${r.flags}]，宣告的是 ${want[arm].sha.slice(0, 8) || '?'} [${want[arm].flags}]`);
        }
      }
    }
  }
  return [...new Set(out)];
}

export interface MeasureSummary {
  schema: 1;
  meta: MeasureMeta;
  /** 對過「實際跑的版本與開關＝宣告的」的片數；沒對（本機彙總沒給 --meta）是 null。 */
  runsChecked: number | null;
  selfplay: SelfPlayPair | null;
  /** bot＝每一桌同一組開關；tier＝照那一桌的強度層（`--tier-profile`）。 */
  human: { bot: HumanTable; tier: HumanTable } | null;
}

const pct = (x: number | null, d = 2): string => (x === null ? '—' : `${(x * 100).toFixed(d)}%`);
/** 百分點，帶正負號；四捨五入後是 0 的一律寫 +0.00（不出現 -0.00）。 */
const pp = (x: number): string => {
  const t = (x * 100).toFixed(2);
  return Number(t) === 0 ? '+0.00' : `${x > 0 ? '+' : ''}${t}`;
};
const ci = (delta: number | null, low: number | null, high: number | null): string =>
  (delta === null ? '—' : low === null || high === null ? pp(delta) : `${pp(delta)} [${pp(low)}, ${pp(high)}]`);
/** 區間整段在 0 以上＝升、整段在 0 以下＝降、其他＝含 0（看不出差別）。 */
const verdict = (low: number | null, high: number | null): string => (low === null || high === null ? '' : low > 0 ? '升' : high < 0 ? '降' : '含 0');
const short = (sha?: string): string => (sha ? sha.slice(0, 8) : '?');

function rateRow(name: string, r: PairedRate): string {
  return `| ${name} | ${pct(r.base)} | ${pct(r.cand)} | ${ci(r.delta, r.low, r.high)} | ${verdict(r.low, r.high)} |`;
}

function ratioCells(r: RatioDelta): string {
  return `${pct(r.base, 1)} → ${pct(r.cand, 1)} | ${ci(r.delta, r.low, r.high)}`;
}

function humanSection(title: string, t: HumanTable): string[] {
  const out = [`#### ${title}`, ''];
  if (t.datasetSame === false) out.push('> 兩邊讀到的真人資料集不同（`games_cache.json`），下面的配對不能用。', '');
  if (t.rows.base !== t.rows.paired || t.rows.cand !== t.rows.paired) {
    out.push(`> 兩邊的決策數不同（基準 ${t.rows.base}、候選 ${t.rows.cand}、配得上 ${t.rows.paired}），只比配得上的。`, '');
  }
  out.push('| 角色 | 決策 | 決策數 | 改到 | 改到的決策：優勢差 pp [95% 區間] | | 和真人相同 |', '|---|---|---:|---:|---|---|---|');
  // 派隊與投票一定列；其他種類（湖、任務牌、刺殺）有改到才列。
  for (const c of t.cells.filter((x) => x.type === 'team' || x.type === 'vote' || x.changed > 0)) {
    out.push(`| ${c.role} | ${c.type} | ${c.n} | ${c.changed}（${pct(c.n ? c.changed / c.n : 0, 1)}） | ${ci(c.deltaOnChanged, c.low, c.high)} | ${verdict(c.low, c.high)} | ${pct(c.agreeBase, 1)} → ${pct(c.agreeCand, 1)} |`);
  }
  out.push('', `決策雜湊：基準 \`${t.digest.base.slice(0, 16)}\`、候選 \`${t.digest.cand.slice(0, 16)}\`。`, '');
  return out;
}

export function renderMarkdown(s: MeasureSummary): string {
  const m = s.meta;
  const out: string[] = [`## 騎士 AI 量測${m.label ? `：${m.label}` : ''}`, ''];
  out.push('| | 版本 | 開關 |', '|---|---|---|');
  out.push(`| 基準 | \`${m.baseRef ?? '?'}\` @ \`${short(m.baseSha)}\` | ${m.baseFlags ? `\`${m.baseFlags}\`` : '（無）'} |`);
  out.push(`| 候選 | \`${m.candRef ?? '?'}\` @ \`${short(m.candSha)}\` | ${m.candFlags ? `\`${m.candFlags}\`` : '（無）'} |`, '');
  if (s.runsChecked !== null) out.push(`各片回報實際跑的版本與開關都和上表相同（${s.runsChecked} 片）。`, '');
  out.push('差＝候選 − 基準。最右欄：區間整段在 0 以上「升」、整段在 0 以下「降」、其他「含 0」（看不出差別）。', '');

  if (s.selfplay) {
    const p = s.selfplay;
    out.push(`### 自我對打（${m.players ?? 10} 人局，種子 ${m.seed ?? '?'}，同種子成對 ${p.n} 局）`, '');
    out.push('| 指標 | 基準 | 候選 | 差 pp [95% 區間] | |', '|---|---:|---:|---|---|');
    out.push(rateRow('藍方勝（三藍活）', p.blueWin), rateRow('任務三藍', p.threeBlue), rateRow('三藍死（梅林被刺中）', p.threeBlueKilled));
    const k = p.killedGivenThreeBlue;
    out.push(`| 刺中率（三藍死 ÷ 任務三藍） | ${pct(k.base)} | ${pct(k.cand)} | ${ci(k.delta, k.low, k.high)} | ${verdict(k.low, k.high)} |`, '');
    out.push(`勝負不同 ${p.outcomeDiffers} 局；內容不同 ${p.gamesChanged} 局。對局雜湊：基準 \`${p.digest.base.slice(0, 16)}\`、候選 \`${p.digest.cand.slice(0, 16)}\`。`, '');
    if (p.proposals) {
      out.push('派隊（隊長的角色：real＝正式的提議，doomed＝第 1、2 局前四次、注定被否決的提議；`loyal:R3`＝忠臣第 3 局，F＝第五次強制局；拇指＝梅林看得到的紅方）：', '');
      out.push('| 隊長 | 派隊次數 | 隊上有紅 | 差 pp | 隊上有拇指 | 差 pp | 兩個以上拇指 | 差 pp |', '|---|---:|---|---|---|---|---|---|');
      for (const r of p.proposals) {
        out.push(`| ${r.key} | ${r.anyRed.baseN} → ${r.anyRed.candN} | ${ratioCells(r.anyRed)} | ${ratioCells(r.thumb)} | ${ratioCells(r.twoThumbs)} |`);
      }
      out.push('');
    }
  }

  if (s.human) {
    out.push('### 真人重播（忠臣與梅林的座位換成機器人，`--roles loyal,merlin --workers 2 --boot 0`）', '');
    out.push(...humanSection('bot 表（每一桌同一組開關）', s.human.bot), ...humanSection('tier 表（照那一桌的強度層，`--tier-profile`）', s.human.tier));
  }

  if (m.runUrl) out.push(`執行紀錄：${m.runUrl}${m.node ? `（Node ${m.node}）` : ''}`, '');
  return out.join('\n');
}
