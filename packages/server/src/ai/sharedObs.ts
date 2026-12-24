/**
 * 內容一樣的觀察共用同一份計算（只求快，數字不變）。
 *
 * 一個決定會把觀察複製幾十次（`{ ...obs, myRole: 'loyal', … }`），十個座位又各拿一份；拿「觀察物件」當鍵的快取幾乎每次都落空，
 * 同一個後驗一局要重算上百次。這裡照**內容**認觀察，回傳一個拿來當 `WeakMap` 鍵的物件，各模組把算好的東西掛在上面：
 *   - `publicFactsOf`：座位、紅的人數、任務、湖一樣 → 同一個（中間多幾次提議還是同一個）。鐵邏輯的世界。
 *   - `publicRecordOf`：再加上派票 → 同一個。只看公開紀錄的計算，十個座位共用。
 *   - `obsContentOf`：再加上誰在看、他知道什麼、現在走到哪（`gameId` 也算）→ 同一個。`table` = false：不管現場（輪到誰派、派了誰、第幾次），
 *     換一支隊來問還是同一個；`obs` 上這三個欄位是空的，只給用不到它們的計算。
 * 比的是整份內容，不是雜湊：差一點就是不同的物件，不同的局、座位、階段不會混在一起。
 * 掛上去的東西只能看那一層有的欄位，掛上去之後只能讀。
 *
 * 記憶體：全部的局合起來只留最近 `MAX_RECORDS` 個時刻，一個時刻最多 `MAX_CONTENTS` 份（同樣的人一直開新局又不打完，都是同一個開局），
 * 擠掉時掛在上面的東西一起放掉。放掉只是下次重算，不影響任何決定。
 */
import type { PlayerObservation, QuestRecord, VoteRecord } from './types';

/** 一局到目前為止的任務與湖。 */
export class PublicFacts {}

/** 一局走到某一刻的公開紀錄；`own` = 自己的一份陣列（正式機給的是房間裡還會變長的那一個）。 */
export class PublicRecord {
  readonly contents = new Map<string, ObsContent>();
  constructor(readonly own: RecordPart) {}
}

/**
 * 公開紀錄＋觀察者的整份內容。共用的東西都在 `obs` 上算：內容一樣的一份複本，欄位的順序固定
 * （每一份觀察的形狀都不同的話，V8 最佳化過的後驗會一直作廢重編，一次要幾百毫秒）。
 */
export class ObsContent {
  constructor(readonly obs: PlayerObservation) {}
}

export type FactsPart = Pick<PlayerObservation, 'allPlayerIds' | 'playerCount' | 'questHistory'> & Partial<Pick<PlayerObservation, 'evilCount' | 'lakeHistory'>>;
export type RecordPart = FactsPart & Pick<PlayerObservation, 'voteHistory'> & Partial<Pick<PlayerObservation, 'questResults'>>;

/** 公開紀錄以外的每一個欄位。`PlayerObservation` 多了欄位而這裡沒補，型別檢查就不會過。 */
const VIEWER_FIELDS: Readonly<Record<Exclude<keyof PlayerObservation, keyof RecordPart>, true>> = {
  myPlayerId: true, myRole: true, myTeam: true, knownEvils: true, knownWizards: true, questTeamSizes: true, allEvilIds: true, allEvilRoles: true,
  publicLoyalView: true, loyalVoteView: true, redLoyalView: true, seatTeam: true, goLikeOwnViewFc: true, currentRound: true, currentLeader: true, failCount: true,
  gamePhase: true, atLake: true, proposedTeam: true, myLakeResults: true, lobbyRoles: true, gameId: true, lakeStart: true,
};
const VIEWER_KEYS = Object.keys(VIEWER_FIELDS) as (keyof typeof VIEWER_FIELDS)[];
const TABLE_KEYS: ReadonlySet<string> = new Set<keyof PlayerObservation>(['currentLeader', 'proposedTeam', 'failCount']);

export const MAX_RECORDS = 64;
export const MAX_CONTENTS = 512;
const records = new Map<string, PublicRecord>();
const facts = new Map<string, PublicFacts>();

/** 有就排到最後（最近用過），沒有就做一個；滿了丟最久沒用的。 */
function intern<T>(table: Map<string, T>, key: string, max: number, make: () => T): T {
  let x = table.get(key);
  if (x !== undefined) table.delete(key);
  else {
    x = make();
    if (table.size >= max) table.delete(table.keys().next().value!);
  }
  table.set(key, x);
  return x;
}

/**
 * 同一個任務（派票）陣列上次認到的結果：複製出來的觀察帶著同樣的陣列，不用再把整份紀錄變成字串。
 * 正式機給的是房間裡會變長的陣列，所以每次還是一筆一筆比（比的是物件，一筆紀錄放進去之後不會再改）。
 */
type List = readonly unknown[] | undefined;
const sameItems = (a: List, b: List): boolean => {
  if (a === undefined || b === undefined) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
interface Seen { items: List[]; players: number; evil: number | undefined }
const seenOf = (o: FactsPart, items: List[]): Seen => ({ items: items.map((x) => x && [...x]), players: o.playerCount, evil: o.evilCount });
const seenBefore = (s: Seen, o: FactsPart, items: List[]): boolean => s.players === o.playerCount && s.evil === o.evilCount && items.every((x, i) => sameItems(s.items[i], x));

let seenFacts = new WeakMap<readonly QuestRecord[], Seen & { facts: PublicFacts }>();
let seenRecords = new WeakMap<readonly VoteRecord[], Seen & { record: PublicRecord }>();

export function publicFactsOf(o: FactsPart): PublicFacts {
  const items = [o.questHistory, o.lakeHistory, o.allPlayerIds];
  const s = seenFacts.get(o.questHistory);
  if (s && seenBefore(s, o, items)) return s.facts;
  const found = intern(facts, JSON.stringify([o.playerCount, o.evilCount, ...items]), MAX_RECORDS, () => new PublicFacts());
  seenFacts.set(o.questHistory, { ...seenOf(o, items), facts: found });
  return found;
}

export function publicRecordOf(o: RecordPart): PublicRecord {
  const items = [o.voteHistory, o.questHistory, o.lakeHistory, o.questResults, o.allPlayerIds];
  const s = seenRecords.get(o.voteHistory);
  if (s && seenBefore(s, o, items)) return s.record;
  const record = intern(records, JSON.stringify([o.playerCount, o.evilCount, ...items]), MAX_RECORDS, () => new PublicRecord({
    playerCount: o.playerCount, evilCount: o.evilCount, allPlayerIds: [...o.allPlayerIds], voteHistory: [...o.voteHistory], questHistory: [...o.questHistory],
    lakeHistory: o.lakeHistory && [...o.lakeHistory], questResults: o.questResults && [...o.questResults],
  }));
  seenRecords.set(o.voteHistory, { ...seenOf(o, items), record });
  return record;
}

export function obsContentOf(obs: PlayerObservation, table = true): ObsContent {
  const record = publicRecordOf(obs);
  const values = VIEWER_KEYS.map((k): unknown => (table || !TABLE_KEYS.has(k) ? obs[k] : undefined));
  return intern(record.contents, JSON.stringify([table, ...values]), MAX_CONTENTS, () => {
    const own: Record<string, unknown> = { ...record.own };
    VIEWER_KEYS.forEach((k, i) => { const v = values[i]; own[k] = Array.isArray(v) ? [...v] : v; });
    return new ObsContent(own as unknown as PlayerObservation);
  });
}

/** 現在留著幾個時刻（測試、量記憶體用）。 */
export function sharedRecordCount(): number { return records.size; }

const tables: { clear(): void }[] = [];
/** 別的模組照內容認、自己有上限的表：一局打完跟著一起放掉。 */
export function dropWithGame<T extends { clear(): void }>(table: T): T { tables.push(table); return table; }

/** 一局打完：全部放掉（房間還拿著那幾個陣列，所以「陣列上次認到的」也要換新的）。別的房間還在打也沒關係，只是重算。 */
export function clearSharedRecords(): void {
  records.clear();
  facts.clear();
  seenFacts = new WeakMap();
  seenRecords = new WeakMap();
  for (const t of tables) t.clear();
}
