import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { QuestFailMark, QuestSuccessMark, ShieldIcon } from '../ScoresheetIcons';
import { RecordTextBlock, RecordTextLine } from './RecordTextLine';
import { useGameStore } from '../../store/gameStore';
import { useRecordsPrefs } from './recordsPrefs';
import { tx } from '../../i18n/tx';
import { txNode } from '../../hooks/txNode';
import {
  RECORDS_SEATS,
  approveCount,
  gameLeaders,
  gameSeats,
  isForcedProposal,
  lakeClaimLabel,
  lakeLine,
  missionFails,
  missionIsRed,
  proposalLine,
  proposalVotes,
  recordsText,
  seatRole,
  seatLabel,
  type RecordDisplayPrefs,
  type RecordGame,
  type RecordLineup,
  RESULT_TEXT,
  ROLE_TEXT,
} from '../../utils/records';

/**
 * 全站共用的牌譜圖（每日一題圖、牌譜紀錄同一套；站長 2026-12-13「系統要一致」）：
 * 欄位 隊長｜1～0（白格贊成、黑格反對、盾牌 = 上隊）｜票數／過／強制｜隊長｜文字紀錄；黃列任務、青列湖。
 * 牌譜紀錄頁（RecordsGameView）、練習局、AI 對局、出題、對局中的牌譜、百科文章裡的牌譜都用這裡的 RecordSheet／Scoresheet。
 * 各頁的資料先轉成 RecordGame（utils/recordAdapters.ts、utils/practiceReplayText.ts practiceRecordGame、utils/recordParse.ts）。
 */

/**
 * 每一列的鍵（`rowExtra` 用）：派隊 `p{輪}-{次}`、任務 `m{輪}`、湖 `l{第幾輪任務後}`（都從 1 起）。
 */
export function recordRowKey(row: { kind: 'proposal'; round: number; attempt: number } | { kind: 'mission'; round: number } | { kind: 'lake'; after: number }): string {
  if (row.kind === 'proposal') return `p${row.round}-${row.attempt}`;
  if (row.kind === 'mission') return `m${row.round}`;
  return `l${row.after}`;
}

/**
 * 某一列要多放的東西（選用；沒給 `rowExtra` 的頁面完全不變）。我的騎士頁用來在文字紀錄旁邊放回饋（站長 2026-12-13）。
 * - control：文字紀錄旁邊的小按鈕。
 * - panel：這一列下面整列展開的內容（null = 沒有）；panelHidden = 收著（還掛著，裡面打到一半的字不會不見）。
 * - focus：「先看這裡」——這一列框起來，`data-focus` 給捲動用。
 */
export interface RecordRowExtra {
  control?: ReactNode;
  panel?: ReactNode;
  panelHidden?: boolean;
  focus?: boolean;
}
export type RecordRowExtraFn = (key: string) => RecordRowExtra | null;

const MOBILE_ROW_PX = 20;
const MIN_ROW_PX = 14;
const MAX_ROW_PX = 28;
const HIDDEN_PREFS: RecordDisplayPrefs = { roles: false, names: false };

/** 寬度 ≥640px：矩陣右邊多放「結果」與第二個「隊長」欄（手機只留文字紀錄）。 */
function useWide(): boolean {
  const query = '(min-width: 640px)';
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = (): void => setWide(mq.matches);
    mq.addEventListener('change', update);
    return (): void => mq.removeEventListener('change', update);
  }, []);
  return wide;
}

function seatName(game: RecordGame, seat: string): string {
  return game.names[RECORDS_SEATS.indexOf(seat as (typeof RECORDS_SEATS)[number])] ?? '';
}

function roleClass(game: RecordGame, seat: string): string {
  const role = seatRole(game, seat);
  return role.red ? 'text-red-400' : role.name === '忠臣' ? 'text-sky-300' : 'text-blue-300';
}

/** names = false：這局沒有名稱（網站對局重播），不給「顯示名稱」；roles = false：沒寫六碼（牌譜轉圖），不給「顯示角色」。 */
export function Toggles({ prefs, onChange, names = true, roles = true }: {
  prefs: RecordDisplayPrefs; onChange: (key: keyof RecordDisplayPrefs, on: boolean) => void; names?: boolean; roles?: boolean;
}): JSX.Element {
  const items: { key: keyof RecordDisplayPrefs; label: string }[] = [
    ...(roles ? [{ key: 'roles' as const, label: tx('顯示角色') }] : []),
    ...(names ? [{ key: 'names' as const, label: tx('顯示名稱') }] : []),
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="records-toggles">
      {items.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          role="switch"
          aria-checked={prefs[key]}
          data-testid={`records-toggle-${key}`}
          onClick={() => onChange(key, !prefs[key])}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors ${
            prefs[key] ? 'border-amber-400 bg-amber-400/15 text-amber-200' : 'border-zinc-700 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <span className={`relative inline-block h-3 w-5 rounded-full transition-colors ${prefs[key] ? 'bg-amber-400' : 'bg-zinc-600'}`}>
            <span className={`absolute top-0.5 h-2 w-2 rounded-full bg-black transition-all ${prefs[key] ? 'left-2.5' : 'left-0.5'}`} />
          </span>
          {label}
        </button>
      ))}
    </div>
  );
}

export function MissionTrack({ game }: { game: RecordGame }): JSX.Element {
  const seats = game.seats ?? 10;
  return (
    <div className="grid grid-cols-5 gap-1" aria-label={tx('任務結果')} data-testid="records-mission-track">
      {[0, 1, 2, 3, 4].map((i) => {
        const round = game.rounds[i];
        const red = round?.mission ? missionIsRed(round.mission, i, seats) : null;
        return (
          <div
            key={i}
            className={`flex flex-col items-center rounded-md border px-1 py-0.5 leading-tight ${
              red === null ? 'border-zinc-700 text-zinc-500' : red ? 'border-red-500/60 bg-red-500/15 text-red-200' : 'border-blue-500/60 bg-blue-500/15 text-blue-200'
            }`}
          >
            <span className="text-[10px] text-zinc-400">{tx`第 ${i + 1} 局`}</span>
            <span className="font-mono text-sm font-bold tracking-wider">{round?.mission || '—'}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Scoresheet({ game, prefs = HIDDEN_PREFS, fit = false, lineup, highlightSeat, rowExtra, nameLinks = true }: {
  game: RecordGame;
  prefs?: RecordDisplayPrefs;
  /** 桌面版整頁不捲動（牌譜紀錄頁）：列高依可用高度壓縮。 */
  fit?: boolean;
  lineup?: RecordLineup;
  /** 「你」的座位（座位號標黃）。 */
  highlightSeat?: string;
  rowExtra?: RecordRowExtraFn;
  /** false：名字只是字，點了不去看戰績（牌譜轉圖，名字是觀眾自己打的）。 */
  nameLinks?: boolean;
}): JSX.Element {
  const openPlayerStats = useGameStore((s) => s.openPlayerStats);
  const boxRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLTableSectionElement>(null);
  const legendRef = useRef<HTMLDivElement>(null);
  const seats = gameSeats(game);
  const seatCount = game.seats ?? 10;
  const lakes = new Map(game.lakes.map((l) => [l.after, l]));
  const rowCount = game.rounds.reduce((n, r, i) => n + r.proposals.length + (r.mission ? 1 : 0) + (lakes.has(i + 1) ? 1 : 0), 0);
  const [fitRowPx, setRowPx] = useState(MOBILE_ROW_PX);
  const rowPx = fit ? fitRowPx : MOBILE_ROW_PX;

  // 桌面：可用高度 ÷ 列數 = 列高（14–28px），整張表不用捲動；其他固定 20px。
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!fit || !box) return undefined;
    const update = (): void => {
      const free = box.clientHeight - (headRef.current?.offsetHeight ?? 0) - (legendRef.current?.offsetHeight ?? 0) - 6;
      setRowPx(Math.max(MIN_ROW_PX, Math.min(MAX_ROW_PX, Math.floor(free / Math.max(rowCount, 1)))));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(box);
    return (): void => observer.disconnect();
  }, [fit, rowCount, prefs.names, prefs.roles, lineup]);

  const wide = useWide();
  const leaders = useMemo(() => gameLeaders(game), [game]);
  const known = !!game.leaders;
  // 試算表牌譜的第二個「隊長」欄（在文字紀錄前面）：寬螢幕、而且知道隊長時才放
  const lead2 = wide && leaders !== null;
  const rowStyle = { height: rowPx };
  const shield = Math.max(8, rowPx - 3);
  const text = rowPx < 18 ? 'text-[9px] sm:text-[10px]' : 'text-[9px] sm:text-[11px]';
  const rows: JSX.Element[] = [];
  const colCount = seats.length + 2 + (wide ? 1 : 0) + (lead2 ? 1 : 0);
  // rowExtra：文字紀錄旁邊的按鈕、下面展開的一列、「先看這裡」框線。
  const extraOf = (key: string): RecordRowExtra | null => rowExtra?.(key) ?? null;
  const focusCls = (x: RecordRowExtra | null): string => (x?.focus ? ' outline outline-2 -outline-offset-2 outline-amber-400' : '');
  const textWith = (x: RecordRowExtra | null, body: ReactNode): ReactNode => (x?.control
    ? <div className="flex min-w-0 items-center gap-0.5"><span className="min-w-0 flex-1 truncate">{body}</span>{x.control}</div>
    : body);
  const panelRow = (key: string, x: RecordRowExtra | null): void => {
    if (!x?.panel) return;
    rows.push(
      <tr key={`x-${key}`} className={`border-b border-zinc-800/60${x.panelHidden ? ' hidden' : ''}`} data-testid="records-row-panel" hidden={x.panelHidden || undefined}>
        <td colSpan={colCount} className="bg-zinc-950/80 p-1.5 font-sans text-xs">{x.panel}</td>
      </tr>,
    );
  };
  game.rounds.forEach((round, r) => {
    const last = round.proposals.length - 1;
    round.proposals.forEach((p, a) => {
      const votes = proposalVotes(p, a, seats);
      const forced = isForcedProposal(a, p);
      const approves = approveCount(p, a, seats);
      // 過：任務出了，或票數過半（隊伍已出發、任務還沒結果）
      const passed = a === last && (!!round.mission || (approves ?? 0) * 2 > seatCount);
      const leader = leaders?.[r]?.[a];
      const pKey = recordRowKey({ kind: 'proposal', round: r + 1, attempt: a + 1 });
      const px = extraOf(pKey);
      rows.push(
        <tr key={`p-${r}-${a}`} style={rowStyle} className={`border-b border-zinc-800/60${focusCls(px)}`} data-row={pKey} data-focus={px?.focus ? '1' : undefined}>
          <td
            title={tx`第 ${r + 1} 局第 ${a + 1} 次提議`}
            className={`bg-zinc-950 p-0 text-center font-mono leading-none ${leader ? 'font-bold text-yellow-400' : 'text-zinc-400'}`}
          >
            {leader ?? `${r + 1}-${a + 1}`}
          </td>
          {seats.map((seat) => {
            const vote = votes?.[seat];
            return (
              <td key={seat} className={`relative p-0 ${vote === 'approve' ? 'bg-white' : vote === 'reject' ? 'bg-black' : 'bg-zinc-900/60'}`}>
                {p.team.includes(seat) && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span style={{ height: shield, width: shield }} className="block">
                      <ShieldIcon className="h-full w-full text-yellow-400 drop-shadow-[0_0_1px_rgba(0,0,0,0.85)]" />
                    </span>
                  </div>
                )}
              </td>
            );
          })}
          {wide && (
            <td className={`whitespace-nowrap px-1 py-0 text-center leading-none ${forced ? 'text-amber-300' : passed ? 'text-emerald-300' : 'text-zinc-500'}`}>
              {forced ? tx('強制') : passed ? tx`${approves ?? '?'}票過` : tx`${approves ?? '?'}票`}
            </td>
          )}
          {lead2 && <td className="p-0 text-center font-mono font-bold leading-none text-yellow-400">{leader}</td>}
          <td className="max-w-0 truncate px-1 py-0 font-mono leading-none text-zinc-100" title={proposalLine(p, a)} data-testid="records-text-line">
            {textWith(px, <RecordTextLine line={proposalLine(p, a)} />)}
          </td>
        </tr>,
      );
      panelRow(pKey, px);
    });
    const red = missionIsRed(round.mission, r, seatCount);
    const fails = missionFails(round.mission);
    // 還沒出任務（模擬局最後一輪、出題停在這一輪）：沒有任務列
    const mKey = recordRowKey({ kind: 'mission', round: r + 1 });
    const mx = round.mission ? extraOf(mKey) : null;
    if (round.mission) rows.push(
      <tr key={`m-${r}`} style={rowStyle} className={`border-b border-yellow-900/50 bg-yellow-800/25${focusCls(mx)}`} data-row={mKey} data-focus={mx?.focus ? '1' : undefined}>
        <td title={tx`第 ${r + 1} 局任務`} className="bg-yellow-900/60 p-0 text-center font-bold leading-none text-yellow-200">{tx('任務')}</td>
        <td colSpan={seats.length} className="px-1 py-0">
          <div className="flex items-center justify-center gap-1.5 whitespace-nowrap leading-none text-yellow-100">
            <span className="font-bold">{tx`第 ${r + 1} 局任務`}</span>
            <span className="flex items-center gap-[2px]">
              {[...round.mission].map((c, i) => (c === 'x'
                ? <QuestFailMark key={i} className="h-2 w-2 text-red-500 sm:h-2.5 sm:w-2.5" />
                : <QuestSuccessMark key={i} className="h-2 w-2 text-blue-500 sm:h-2.5 sm:w-2.5" />))}
            </span>
            <span className={`font-bold ${red ? 'text-red-300' : 'text-blue-300'}`}>
              {red ? tx`失敗（${fails} 張）` : fails ? tx`成功（${fails} 張失敗）` : tx('成功')}
            </span>
          </div>
        </td>
        {wide && (
          <td className={`p-0 text-center font-mono font-bold leading-none text-white ${red ? 'bg-red-600/80' : 'bg-blue-600/80'}`}>
            {round.mission}
          </td>
        )}
        {lead2 && <td className="p-0" />}
        <td className={`${mx?.control ? 'max-w-0 ' : ''}px-1 py-0 font-mono font-bold leading-none ${red ? 'text-red-300' : 'text-blue-300'}`} data-testid="records-text-line">
          {textWith(mx, round.mission)}
        </td>
      </tr>,
    );
    panelRow(mKey, mx);
    const lake = lakes.get(r + 1);
    if (lake) {
      const lKey = recordRowKey({ kind: 'lake', after: r + 1 });
      const lx = extraOf(lKey);
      rows.push(
        <tr key={`l-${r}`} style={rowStyle} className={`border-b border-cyan-900/50 bg-cyan-800/25${focusCls(lx)}`} data-row={lKey} data-focus={lx?.focus ? '1' : undefined}>
          <td className="bg-cyan-900/60 p-0 text-center font-bold leading-none text-cyan-200">{tx('湖中')}</td>
          <td colSpan={seats.length} className="max-w-0 px-1 py-0">
            <div className="truncate text-center leading-none text-cyan-50" data-testid="records-lake">
              {txNode`${seatLabel(game, lake.holder, prefs)} 驗 ${seatLabel(game, lake.target, prefs)} → ${(
                <span className={lake.claim === 'o' ? 'font-bold text-blue-200' : lake.claim === 'x' ? 'font-bold text-red-300' : 'text-zinc-300'}>
                  {lakeClaimLabel(lake.claim)}
                </span>
              )}`}
            </div>
          </td>
          {wide && <td className="bg-cyan-600/70 p-0 text-center font-mono font-bold leading-none text-white">{lakeLine(lake)}</td>}
          {lead2 && <td className="p-0" />}
          <td className={`${lx?.control ? 'max-w-0 ' : ''}px-1 py-0 font-mono leading-none text-cyan-100`} data-testid="records-text-line">{textWith(lx, <RecordTextLine line={lakeLine(lake)} />)}</td>
        </tr>,
      );
      panelRow(lKey, lx);
    }
  });

  return (
    <div ref={boxRef} className={`flex min-h-0 w-full flex-col ${fit ? 'lg:h-full' : ''}`} data-testid="records-scoresheet">
      <div tabIndex={fit ? 0 : undefined} className={fit ? 'min-h-0 flex-1 overflow-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400' : ''}>
        <table className={`w-full table-fixed border-collapse ${text}`}>
          <colgroup>
            <col className="w-[24px] sm:w-[34px]" />
            {seats.map((seat) => <col key={seat} className="w-auto" />)}
            {wide && <col className="w-[52px] lg:w-[60px]" />}
            {lead2 && <col className="w-[30px]" />}
            <col className="w-[78px] sm:w-[104px] xl:w-[120px]" />
          </colgroup>
          <thead ref={headRef} className={`sticky ${fit ? 'top-0' : 'top-nav'} z-10 bg-zinc-950`}>
            <tr className="border-b border-zinc-700">
              <th
                scope="col"
                title={leaders ? (known ? tx('隊長') : tx('隊長（牌譜沒寫，依輪替推算）')) : tx('第幾局第幾次提議')}
                className="bg-zinc-950 px-0 py-0.5 text-center font-semibold text-zinc-500"
              >
                {leaders ? tx('隊長') : tx('次')}
              </th>
              {seats.map((seat) => (
                <th
                  key={seat}
                  scope="col"
                  title={prefs.names ? seatName(game, seat) : seat === highlightSeat ? tx('你') : undefined}
                  className={`max-w-0 bg-zinc-950 px-0 py-0.5 text-center font-semibold leading-tight ${seat === highlightSeat ? 'text-yellow-400' : 'text-zinc-300'}`}
                >
                  <div>{seat}</div>
                  {lineup && ((): JSX.Element => {
                    const i = RECORDS_SEATS.indexOf(seat as (typeof RECORDS_SEATS)[number]);
                    const pr = lineup.prs[i];
                    const prov = lineup.prov.includes(seat);
                    return (
                      <div
                        title={prov ? tx`開打前 PR ${pr}（暫定或對不到人，最高算 50）` : tx`開打前 PR ${pr}`}
                        data-testid="records-seat-pr"
                        className={`font-mono text-[8px] font-normal leading-tight sm:text-[9px] ${prov ? 'text-zinc-500' : pr >= 70 ? 'text-amber-300' : 'text-zinc-400'}`}
                      >
                        {pr}{prov ? '*' : ''}
                      </div>
                    );
                  })()}
                  {prefs.roles && <div className={`text-[9px] sm:text-[10px] ${roleClass(game, seat)}`}>{ROLE_TEXT[seatRole(game, seat).name].short}</div>}
                  {prefs.names && !nameLinks && seatName(game, seat) && (
                    <div className="w-full truncate px-px text-[8px] font-normal text-zinc-300 sm:text-[10px]" title={seatName(game, seat)}>{seatName(game, seat)}</div>
                  )}
                  {prefs.names && nameLinks && seatName(game, seat) && (
                    <button
                      type="button"
                      onClick={() => openPlayerStats(seatName(game, seat))}
                      title={tx`${seatName(game, seat)}：看這位玩家的戰績`}
                      className="block w-full truncate px-px text-[8px] font-normal text-zinc-300 hover:text-amber-300 sm:text-[10px]"
                    >
                      {seatName(game, seat)}
                    </button>
                  )}
                </th>
              ))}
              {wide && <th scope="col" className="bg-zinc-950 px-0 py-0.5 text-center font-semibold text-zinc-500">{tx('結果')}</th>}
              {lead2 && <th scope="col" className="bg-zinc-950 px-0 py-0.5 text-center font-semibold text-zinc-500">{tx('隊長')}</th>}
              <th scope="col" className="bg-zinc-950 px-1 py-0.5 text-left font-semibold text-zinc-500">{tx('文字紀錄')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={colCount} className="py-3 text-center text-zinc-500">{tx('還沒有派票')}</td></tr>
            )}
            {rows}
          </tbody>
        </table>
      </div>
      <div ref={legendRef} className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-zinc-400 sm:text-[11px]">
        <span className="inline-flex items-center gap-1"><ShieldIcon className="h-3 w-3 text-yellow-400" />{tx('上隊')}</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 border border-zinc-500 bg-white" />{tx('贊成')}</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 border border-zinc-500 bg-black" />{tx('反對')}</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 border border-zinc-700 bg-zinc-900" />{tx('強制局（不投票）')}</span>
        {leaders && !known && <span>{tx('隊長依輪替推算（牌譜沒寫隊長）')}</span>}
        {!leaders && <span>{tx('「次」＝第幾局第幾次提議')}</span>}
        {lineup && <span>{tx('座位號下的數字 = 開打前 PR（* 暫定）')}</span>}
      </div>
    </div>
  );
}

export function CopyText({ text }: { text: string }): JSX.Element {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        }).catch(() => undefined);
      }}
      className="inline-flex items-center gap-1 rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white"
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
      {copied ? tx('已複製') : tx('複製')}
    </button>
  );
}

/** 文字牌譜（DC 格式，上色、可複製），預設收合。 */
export function RecordTextDetails({ text, seats, open, label = tx('文字牌譜') }: { text: string; seats?: number; open?: boolean; label?: string }): JSX.Element {
  return (
    <details open={open} className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-1.5" data-testid="records-text">
      <summary className="cursor-pointer text-xs font-semibold text-zinc-300">{label}</summary>
      <div className="mt-1 flex justify-end"><CopyText text={text} /></div>
      <pre tabIndex={0} className="mt-1 max-h-48 overflow-auto whitespace-pre font-mono text-xs leading-5 text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"><RecordTextBlock text={text} seats={seats} /></pre>
    </details>
  );
}

/**
 * 一局的牌譜（任務列＋牌譜圖＋文字牌譜），嵌在其他頁面裡用。
 * - toggles：結束的局可以開「顯示角色」「顯示名稱」（跟牌譜紀錄頁同一組開關）；沒給 = 角色、名稱都不顯示（進行中、出題）。
 * - text：文字牌譜的內容；true = 照這局重組（recordsText）；沒給 = 不放（牌譜圖右邊本來就有每一列的文字）。
 */
export function RecordSheet({ game, toggles = false, result = false, highlightSeat, text, textOpen, textLabel, className = '', rowExtra }: {
  game: RecordGame;
  toggles?: boolean;
  /** 顯示結果與刺殺（頁面上沒有別的地方寫結果時用）。 */
  result?: boolean;
  highlightSeat?: string;
  text?: string | true;
  textOpen?: boolean;
  textLabel?: string;
  className?: string;
  /** 選用：每一列文字紀錄旁邊的按鈕／展開內容／「先看這裡」（見 RecordRowExtra）。 */
  rowExtra?: RecordRowExtraFn;
}): JSX.Element {
  const [stored, setPref] = useRecordsPrefs();
  const prefs = toggles ? stored : HIDDEN_PREFS;
  const body = text === true ? recordsText(game) : text;
  return (
    <div className={`min-w-0 space-y-2 ${className}`} data-testid="record-sheet">
      <MissionTrack game={game} />
      {result && (game.outcome || game.assassination) && (
        <p className="text-xs text-zinc-300" data-testid="record-sheet-result">
          {[game.outcome && RESULT_TEXT[game.outcome], game.assassination && tx`刺 ${game.assassination}家`].filter(Boolean).join('・')}
        </p>
      )}
      {toggles && <Toggles prefs={prefs} onChange={setPref} names={game.names.some(Boolean)} />}
      <div className="rounded-lg border border-zinc-800 bg-black/50 p-1 sm:p-1.5">
        <Scoresheet game={game} prefs={prefs} highlightSeat={highlightSeat} rowExtra={rowExtra} />
      </div>
      {body && <RecordTextDetails text={body} seats={game.seats} open={textOpen} label={textLabel} />}
    </div>
  );
}
