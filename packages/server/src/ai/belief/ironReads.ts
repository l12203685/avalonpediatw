/**
 * 鐵讀法進後驗（`AgentTuning.ironReadBelief`；#678，百科 wiki-38〈鐵邏輯〉、wiki-50）。
 *
 * 五格和動作閘門（`IronRead.ts`）讀到「他要是好人就不會這樣做」時，後驗原本只照派票表、投票表讀那個動作，和鐵讀法差很多，兩把尺會打架。
 * 這裡把同一個動作補到真人局的命中率：先看後驗照那張提議、那張票已經把他往紅推了多少（`paid`），只補到 `IRON_READ` 的差，不是再乘一次。
 * 純計算：不碰開關、不挑隊。鐵邏輯的閘門問的後驗（`referencePosterior.seatRedsTogether`）不讀這一層：那裡問的就是「還沒算這個讀法之前搭不搭得上」。
 */
import type { PlayerObservation } from '../types';
import { ironRead, viewerOptions } from '../IronRead';
import { buildCertainty } from './Certainty';

export const IRON_READ_BITS = { direct: 1, exposed: 4 } as const;

/**
 * 一個直接的鐵讀法，連後驗已經讀過的份，總共把他往紅推多少（自然對數）。真人 10 人局：這樣做的人 805 人次裡 89.1% 是紅的；補到 1.25 時後驗平均 89.5%。
 * 連坐推的讀法不補：真人 53.1% 是紅的，後驗本來就說 51.8%（`docs/ai/LOYAL_VIEW.md`）。
 */
export const IRON_READ = { direct: 1.25 } as const;

/** 後驗記動作的鍵：派隊、投票「第幾局-第幾次:座位」，湖「L第幾局:座位」（`BayesBelief` 的 `actCollect`）。 */
export const voteAct = (round: number, attempt: number, seat: string): string => `${round}-${attempt}:${seat}`;
export const lakeAct = (round: number, seat: string): string => `L${round}:${seat}`;

/** 一個讀法：`seat` 在 `act` 這個動作上，好人說不通。 */
export interface IronAct { seat: string; act: string }

/**
 * 這個座位讀到的直接的鐵讀法（派、外白、說得出是誰的內白、湖），一個動作一筆（隊長的隊和他自己那一票是同一個動作）。
 * 連坐推的、說不出誰是紅的隊內白不算（只是偏紅，真人局和沒讀一樣）；做的時候已經是鐵紅、被後來的事實推翻的也不算。
 */
export function ironActs(obs: PlayerObservation): IronAct[] {
  if (obs.voteHistory.length === 0) return [];
  // 不帶 `belief`：讓不讓位是鐵的那一邊的事；這裡就是後驗自己。
  const { belief: _own, ...facts } = viewerOptions(obs);
  const out = new Map<string, IronAct>();
  for (const v of ironRead(obs, facts).violations) {
    if (v.seat === obs.myPlayerId || v.status !== 'applied') continue;
    const act = v.kind === 'lake' ? lakeAct(v.round, v.seat) : voteAct(v.round, v.attempt ?? 0, v.seat);
    out.set(act, { seat: v.seat, act });
  }
  return [...out.values()];
}

/** 確定是紅的人之後做的一件事，和它推的人（`ids`）。 */
export interface ExposedAct { seat: string; act: string; ids: string[] }

/**
 * 公開紀錄（加上自己的湖）已經推得出他是紅的之後，他宣告是好人的湖、派的隊、贊成的隊：不能再拿來說裡面的人好。
 * `reds` = 現在確定是紅的人（只有他們才需要往回查是哪一局開始確定的）。
 */
export function exposedActs(obs: PlayerObservation, reds: readonly string[]): ExposedAct[] {
  if (reds.length === 0) return [];
  const lakes = obs.lakeHistory ?? [];
  const seen = new Map<string, ReturnType<typeof buildCertainty>>();
  /** 第 `quests` 局的任務、第 `lake` 局的湖出來之後，他是不是已經確定是紅的。 */
  const known = (id: string, quests: number, lake: number): boolean => {
    const key = `${quests}|${lake}`;
    let c = seen.get(key);
    if (!c) {
      const cut = lakes.filter((l) => l.round <= lake);
      c = buildCertainty({
        ...obs, myRole: 'loyal', knownEvils: [], knownWizards: undefined, allEvilIds: undefined,
        questHistory: obs.questHistory.filter((q) => q.round <= quests), questResults: obs.questResults.slice(0, quests), lakeHistory: cut,
        myLakeResults: (obs.myLakeResults ?? []).filter((r) => r.round <= lake),
      });
      seen.set(key, c);
    }
    return c.isCertRed(id, 'L1*');
  };
  const out: ExposedAct[] = [];
  const others = (ids: readonly string[], id: string): string[] => ids.filter((x) => x !== id && x !== obs.myPlayerId);
  for (const id of reds) {
    for (const v of obs.voteHistory) {
      if (v.leader !== id && v.votes[id] !== true) continue;
      if (known(id, v.round - 1, v.round - 1)) out.push({ seat: id, act: voteAct(v.round, v.attempt, id), ids: others(v.team, id) });
    }
    for (const l of lakes) if (l.holderId === id && l.declaredClaim === 'good' && known(id, l.round, l.round - 1)) out.push({ seat: id, act: lakeAct(l.round, id), ids: others([l.targetId], id) });
  }
  return out.filter((x) => x.ids.length > 0);
}

/**
 * 每個世界加多少（都對照原本的權重算，和先後順序無關）；沒有東西要改 → null。
 * `paid(act)` = 後驗已經照這個動作乘進每個世界的對數權重（提議表、投票表、忠臣視角的資訊流）。
 *  - 鐵讀法：把他是紅的那邊補到總共 `IRON_READ.direct`，已經超過就不動。
 *  - 確定是紅的人後來做的事：那個動作要是讓他推的人變乾淨，整個拿掉。
 */
export function ironReadLogs(
  acts: readonly IronAct[], exposed: readonly ExposedAct[],
  post: { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number },
  paid: (act: string) => readonly number[] | null,
): number[] | null {
  const { worlds, wts, bitOf } = post;
  const out = new Array<number>(worlds.length).fill(0);
  let any = false;
  for (const r of acts) {
    const a = bitOf(r.seat);
    const had = paid(r.act);
    let red = 0; let blue = 0; let red0 = 0; let blue0 = 0;
    worlds.forEach((w, i) => {
      if (!(wts[i] > 0)) return;
      const before = wts[i] * Math.exp(-(had?.[i] ?? 0));
      if ((w & a) !== 0) { red += wts[i]; red0 += before; } else { blue += wts[i]; blue0 += before; }
    });
    if (!(red > 0) || !(blue > 0) || !(red0 > 0) || !(blue0 > 0)) continue;
    const add = IRON_READ.direct - (Math.log(red / blue) - Math.log(red0 / blue0));
    if (!(add > 1e-9) || !Number.isFinite(add)) continue;
    worlds.forEach((w, i) => { if ((w & a) !== 0) out[i] += add; });
    any = true;
  }
  for (const x of exposed) {
    const had = paid(x.act);
    if (!had) continue;
    const bits = x.ids.map(bitOf);
    let now = 0; let was = 0; let redNow = 0; let redWas = 0;
    worlds.forEach((w, i) => {
      if (!(wts[i] > 0)) return;
      const before = wts[i] * Math.exp(-had[i]);
      const n = bits.filter((b) => (w & b) !== 0).length;
      now += wts[i]; was += before; redNow += wts[i] * n; redWas += before * n;
    });
    if (!(was > 0) || !Number.isFinite(was) || redNow / now >= redWas / was - 1e-9) continue;
    for (let i = 0; i < out.length; i++) out[i] -= had[i];
    any = true;
  }
  return any ? out : null;
}
