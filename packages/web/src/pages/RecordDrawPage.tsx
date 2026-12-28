import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Download, Image as ImageIcon, Info, Link2, Loader, Share2, Trash2 } from 'lucide-react';
import { tx } from '../i18n/tx';
import { useTx } from '../hooks/useTx';
import RecordsTabs from '../components/records/RecordsTabs';
import { MissionTrack, Scoresheet, Toggles } from '../components/records/RecordSheet';
import { RESULT_TEXT, colon, zhTx, type RecordDisplayPrefs, type RecordGame } from '../utils/records';
import {
  RECORD_INPUT_EXAMPLE,
  RECORD_INPUT_MAX,
  RECORD_INPUT_SAMPLE,
  drawHash,
  hasNames,
  hasRoles,
  inputResultText,
  parseDrawHash,
  parseRecordInput,
  type RecordInputIssue,
} from '../utils/recordInput';
import { recordSheetSvg } from '../utils/recordSheetSvg';
import { blobToDataUrl, recordSvgToPng } from '../utils/svgToPng';
import { copyTextToClipboard } from '../utils/clipboard';
import { pageOnlyState } from '../utils/pageHistory';

/**
 * 牌譜轉圖（2026-12-24 觀眾回饋：「希望有個地方可以輸入牌譜轉圖像化（像網站的排版）」）：牌譜紀錄的分頁，網址 #draw，不用登入。
 * 貼上文字牌譜，旁邊馬上畫出跟牌譜紀錄同一套的牌譜圖（components/records/RecordSheet.tsx）；看不懂的行指出是第幾行。
 * 讀文字在 utils/recordInput.ts。全部在瀏覽器裡做，牌譜不送到伺服器；草稿只記在這個分頁（sessionStorage）。
 */

const DRAFT_KEY = 'avalon.recordDraw.text';
const SEAT_CHOICES = [10, 9, 8, 7, 6, 5] as const;
const IMAGE_NAME = 'avalon-record.png';

const btn = 'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50';
const btnMain = `${btn} border-amber-400 bg-amber-400 text-black hover:bg-amber-300`;
const btnSub = `${btn} border-zinc-600 text-zinc-100 hover:bg-zinc-800`;

function linkedText(): string | null {
  return parseDrawHash(window.location.hash)?.text ?? null;
}

function readDraft(): string {
  try { return window.sessionStorage.getItem(DRAFT_KEY) ?? ''; } catch { return ''; }
}

/** 網址只留 #draw：帶進來的牌譜改過以後，網址就不是同一局了；要分享按「複製連結」。 */
function setDrawHash(hash: string): void {
  try {
    window.history.replaceState(pageOnlyState(window.history.state), '', `${window.location.pathname}${window.location.search}${hash}`);
  } catch { /* 換不了網址不影響使用 */ }
}

function shareFile(blob: Blob): File | null {
  try {
    const file = new File([blob], IMAGE_NAME, { type: 'image/png' });
    return navigator.canShare?.({ files: [file] }) ? file : null;
  } catch {
    return null;
  }
}

function Issues({ issues, onPick }: { issues: readonly RecordInputIssue[]; onPick: (line: number) => void }): JSX.Element | null {
  if (issues.length === 0) return null;
  return (
    <ul className="max-h-60 space-y-1 overflow-y-auto" data-testid="record-draw-issues">
      {issues.map((issue, i) => {
        const error = issue.level === 'error';
        const Icon = error ? AlertTriangle : Info;
        return (
          <li key={i}>
            <button
              type="button"
              onClick={() => onPick(issue.line)}
              data-testid={`record-draw-${issue.level}`}
              className={`flex w-full items-start gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs leading-relaxed ${
                error ? 'border-red-500/60 bg-red-950 text-red-100 hover:bg-red-900' : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              <Icon size={14} aria-hidden="true" className={`mt-0.5 flex-shrink-0 ${error ? 'text-red-300' : 'text-amber-300'}`} />
              <span className="min-w-0 break-words">
                <b>{tx`第 ${issue.line} 行`}</b> <code className="font-mono">{issue.text.length > 30 ? `${issue.text.slice(0, 30)}…` : issue.text}</code>{colon()}{issue.message}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function FormatHelp(): JSX.Element {
  const rows: [string, string][] = [
    ['257 7- 1+', tx('派隊：座位連著寫（第十個座位寫 0）。隊上反對的加 -，隊外贊成的加 +，其他人不用寫')],
    ['oox', tx('任務結果：o 成功、x 失敗，出幾個人就寫幾個')],
    ['0>3 x', tx('湖：0 家驗 3 家，宣告紅寫 x、宣告藍寫 o')],
    ['379528', tx('六碼（可不寫）：刺客、莫甘娜、莫德雷德、奧伯倫、派西維爾、梅林的座位，沒有的角色寫 ?')],
    [/* 不翻：牌譜格式的字，要照打 */ '刺客刺殺:2', tx('刺殺（可不寫）')],
    [tx('1.名字'), tx('名字（可不寫），一行一個，第十個座位寫 0.')],
  ];
  return (
    <details className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2" data-testid="record-draw-help">
      <summary className="cursor-pointer text-sm font-semibold text-zinc-200">{tx('牌譜怎麼寫？一行一件事，照順序')}</summary>
      <dl className="mt-2 space-y-1.5 text-xs leading-relaxed">
        {rows.map(([code, what]) => (
          <div key={code} className="flex gap-2">
            <dt className="w-24 flex-shrink-0 font-mono text-amber-200">{code}</dt>
            <dd className="min-w-0 text-zinc-300">{what}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-zinc-400">{tx('DC「牌譜紀錄與覆盤」的貼文、練習局複製的牌譜，都可以直接貼。')}</p>
    </details>
  );
}

function Result({ game, prefs }: { game: RecordGame; prefs: RecordDisplayPrefs }): JSX.Element {
  return (
    <p className="text-sm text-zinc-200" data-testid="record-draw-result">
      {game.outcome && <b className={game.outcome === '三藍活' ? 'text-blue-300' : 'text-red-300'}>{RESULT_TEXT[game.outcome]}</b>}
      {game.outcome ? colon() : ''}{inputResultText(game, prefs)}
    </p>
  );
}

type Shot = { url: string; file: File | null };

export default function RecordDrawPage(): JSX.Element {
  const tx = useTx();
  const [text, setText] = useState<string>(() => linkedText() ?? readDraft());
  const [seats, setSeats] = useState<number | null>(null);
  const [prefs, setPrefs] = useState<RecordDisplayPrefs>({ roles: true, names: true });
  const [shot, setShot] = useState<Shot | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: () => string } | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const shotRef = useRef<HTMLDivElement>(null);
  /** 每改一次就 +1：圖還在做的時候又改了牌譜，那張舊圖不要放上來。 */
  const versionRef = useRef(0);

  const { game, seats: shownSeats, issues } = useMemo(() => parseRecordInput(text, { seats: seats ?? undefined, tx }), [text, seats, tx]);
  const roles = !!game && hasRoles(game);
  const names = !!game && hasNames(game);
  const shown: RecordDisplayPrefs = { roles: roles && prefs.roles, names: names && prefs.names };

  /** 內容或顯示方式一變，之前做好的圖就不是這一局了。 */
  const reset = useCallback((): void => {
    versionRef.current++;
    setShot(null);
    setNote(null);
  }, []);
  const change = useCallback((next: string): void => {
    setText(next.slice(0, RECORD_INPUT_MAX));
    reset();
  }, [reset]);

  useEffect(() => {
    try { window.sessionStorage.setItem(DRAFT_KEY, text); } catch { /* 無痕／封鎖儲存：只是不記住 */ }
  }, [text]);

  useEffect(() => {
    setDrawHash(drawHash());
    // 這頁開著時又點了別人分享的連結
    const onHash = (): void => {
      const linked = linkedText();
      if (linked === null) return;
      setSeats(null);
      change(linked);
      setDrawHash(drawHash());
    };
    window.addEventListener('hashchange', onHash);
    return (): void => {
      window.removeEventListener('hashchange', onHash);
      // 換到別的分頁：網址不要還留著 #draw
      if (parseDrawHash(window.location.hash)) setDrawHash('');
    };
  }, [change]);

  const pickLine = (line: number): void => {
    const area = areaRef.current;
    if (!area) return;
    const lines = area.value.split('\n');
    const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    area.focus();
    area.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
    const rowPx = area.scrollHeight / Math.max(1, lines.length);
    area.scrollTop = Math.max(0, rowPx * (line - 3));
  };

  const saveImage = async (): Promise<void> => {
    if (!game) return;
    const version = versionRef.current;
    setBusy(true);
    setNote(null);
    try {
      const blob = await recordSvgToPng(recordSheetSvg(game, { ...shown, result: inputResultText(game, shown, zhTx) }));
      const url = await blobToDataUrl(blob);
      if (version !== versionRef.current) return;
      setShot({ url, file: shareFile(blob) });
      // 電腦直接下載；手機（尤其 LINE、IG 裡打開的網頁）常常擋下載，改成長按圖片或用分享
      if (window.matchMedia('(pointer: fine)').matches) {
        const a = document.createElement('a');
        a.href = url;
        a.download = IMAGE_NAME;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setNote({ ok: true, text: () => tx('圖片已下載。沒看到的話，在下面的圖上按右鍵另存。') });
      } else {
        setNote({ ok: true, text: () => tx('圖片做好了，長按下面的圖就能存。') });
      }
      window.requestAnimationFrame(() => shotRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    } catch {
      if (version === versionRef.current) setNote({ ok: false, text: () => tx('這個瀏覽器做不出圖片，請直接截圖。') });
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async (): Promise<void> => {
    const url = `${window.location.origin}${window.location.pathname}${drawHash(text.trim())}`;
    const ok = await copyTextToClipboard(url);
    setNote(ok
      ? { ok: true, text: () => tx('連結已複製，打開就是這一局（牌譜和名字都在連結裡）。') }
      : { ok: false, text: () => tx('複製不了連結，請改用存成圖片。') });
  };

  const share = (file: File): void => {
    // 取消分享也會丟錯，不用說什麼
    void navigator.share({ files: [file] }).catch(() => undefined);
  };

  const errors = issues.filter((i) => i.level === 'error').length;

  return (
    <div className="mx-auto max-w-6xl px-3 pb-16 pt-3 sm:px-4" data-testid="record-draw-page">
      <div className="mx-auto max-w-4xl"><RecordsTabs active="draw" /></div>
      <h1 className="flex items-center gap-2 text-lg font-bold text-white">
        <ImageIcon size={20} className="text-amber-300" aria-hidden="true" />{tx('牌譜轉圖')}
      </h1>
      <p className="mb-3 mt-1 text-sm text-zinc-300">{tx('貼上文字牌譜，就會畫成牌譜紀錄那樣的圖。不用登入，牌譜不會傳到伺服器。')}</p>

      <div className="grid gap-4 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)]">
        <section className="min-w-0 space-y-2">
          <textarea
            ref={areaRef}
            value={text}
            onChange={(e) => change(e.target.value)}
            maxLength={RECORD_INPUT_MAX}
            rows={12}
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            aria-label={tx('文字牌譜')}
            placeholder={tx`把牌譜貼在這裡，例如：\n${RECORD_INPUT_SAMPLE}`}
            data-testid="record-draw-input"
            className="block w-full resize-y rounded-lg border border-zinc-600 bg-zinc-950 px-3 py-2 font-mono text-base leading-6 text-white placeholder-zinc-500 focus:border-amber-400 focus:outline-none lg:min-h-[24rem]"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => { setSeats(null); change(RECORD_INPUT_EXAMPLE); }} data-testid="record-draw-example" className={btnSub}>{tx('看範例')}</button>
            <button type="button" disabled={!text} onClick={() => { setSeats(null); change(''); areaRef.current?.focus(); }} data-testid="record-draw-clear" className={btnSub}>
              <Trash2 size={15} aria-hidden="true" />{tx('清除')}
            </button>
            <label className="ml-auto inline-flex items-center gap-1.5 text-sm text-zinc-300">
              {tx('人數')}
              <select
                value={seats ?? ''}
                onChange={(e) => { setSeats(e.target.value ? Number(e.target.value) : null); reset(); }}
                data-testid="record-draw-seats"
                className="min-h-[40px] rounded-lg border border-zinc-600 bg-zinc-950 px-2 text-base text-white focus:border-amber-400 focus:outline-none sm:text-sm"
              >
                <option value="">{game && seats === null ? tx`自動（${shownSeats} 人）` : tx('自動')}</option>
                {SEAT_CHOICES.map((n) => <option key={n} value={n}>{tx`${n} 人`}</option>)}
              </select>
            </label>
          </div>
          <p className="sr-only" aria-live="polite">{errors > 0 ? tx`有 ${errors} 個地方看不懂` : ''}</p>
          <Issues issues={issues} onPick={pickLine} />
          <FormatHelp />
        </section>

        <section className="min-w-0 space-y-2" data-testid="record-draw-output">
          {game ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => { void saveImage(); }} disabled={busy} data-testid="record-draw-save" className={btnMain}>
                  {busy ? <Loader size={16} className="animate-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}{tx('存成圖片')}
                </button>
                <button type="button" onClick={() => { void copyLink(); }} data-testid="record-draw-link" className={btnSub}>
                  <Link2 size={16} aria-hidden="true" />{tx('複製連結')}
                </button>
                {(roles || names) && (
                  <Toggles
                    prefs={shown}
                    roles={roles}
                    names={names}
                    onChange={(key, on) => { setPrefs((p) => ({ ...p, [key]: on })); reset(); }}
                  />
                )}
              </div>
              {note && (
                <p role="status" className={`flex items-start gap-1.5 text-sm ${note.ok ? 'text-emerald-300' : 'text-red-300'}`} data-testid="record-draw-note">
                  {note.ok ? <Check size={16} aria-hidden="true" className="mt-0.5 flex-shrink-0" /> : <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 flex-shrink-0" />}
                  {note.text()}
                </p>
              )}
              {errors > 0 && <p className="text-sm text-red-300">{tx`有 ${errors} 個地方看不懂或對不上，先畫讀得懂的部分。`}</p>}
              <Result game={game} prefs={shown} />
              <MissionTrack game={game} />
              <div className="rounded-lg border border-zinc-800 bg-black p-1 sm:p-1.5">
                <Scoresheet game={game} prefs={shown} nameLinks={false} />
              </div>
              {shot && (
                <div ref={shotRef} className="space-y-2 rounded-lg border border-zinc-700 bg-zinc-950 p-2" data-testid="record-draw-shot">
                  {shot.file && (
                    <button type="button" onClick={() => { if (shot.file) share(shot.file); }} data-testid="record-draw-share" className={btnSub}>
                      <Share2 size={16} aria-hidden="true" />{tx('分享圖片')}
                    </button>
                  )}
                  <img src={shot.url} alt={tx('牌譜圖')} className="mx-auto block w-full max-w-xl rounded" />
                </div>
              )}
            </>
          ) : (
            <div className="rounded-lg border border-dashed border-zinc-700 bg-zinc-950 px-4 py-10 text-center text-sm text-zinc-300" data-testid="record-draw-empty">
              {tx('圖會出現在這裡。先按「看範例」看看長什麼樣子也可以。')}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
