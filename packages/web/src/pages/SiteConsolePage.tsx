import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { BookOpen, ChevronDown, ChevronRight, ExternalLink, Gavel, Inbox, RotateCw, Search, Table2 } from 'lucide-react';
import SuggestBox from '../components/console/SuggestBox';
import { conceptsHash, type ConceptCard } from '../utils/concepts';
import {
  CONCEPT_FIELDS,
  REPO,
  changedConceptFields,
  conceptConflict,
  isRuling,
  sortDecisionCards,
  taipeiStamp,
  type ConceptText,
  type DecisionCard,
  type GhComment,
} from '../utils/siteConsole';
import {
  fetchDecisionIssues,
  fetchIssueComments,
  fetchSuggestions,
  type Suggestion,
  type SuggestionList,
} from '../services/siteConsole';
import crosstab from '../data/opening11Crosstab.json';

/**
 * 百科主控台（#console，公開、不用登入）。站長 2026-12-02：「百科網站能不能做成即看即改 就是把現行的artifact 放到網站上面」、
 * 「其實不用讓我登入啊 你就列在那邊 反正github 也大家都可以看到也可以送出修改或調整意見」。
 *
 * 分頁：待站長決定（GitHub「站長決定」Issue，即時讀）／1-1 派法交叉表（彙總數字）／觀念卡修改意見／收到的意見。
 * 有問題的局在「牌譜紀錄 → 有問題的局」。任何人都能送意見；意見不會直接改資料，也不算站長裁定
 * （只有決策秘書流程轉錄、第一行是 `站長裁定：` 的 Issue 留言才算，docs/CONSOLE.md〈0.〉）。
 */

type Tab = 'decide' | 'crosstab' | 'concepts' | 'inbox';
const TABS: { id: Tab; label: string; Icon: typeof Gavel }[] = [
  { id: 'decide', label: '待站長決定', Icon: Gavel },
  { id: 'crosstab', label: '1-1 派法交叉表', Icon: Table2 },
  { id: 'concepts', label: '觀念卡', Icon: BookOpen },
  { id: 'inbox', label: '收到的意見', Icon: Inbox },
];

const MD_COMPONENTS: Components = {
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-indigo-300 underline">{children}</a>,
  h1: ({ children }) => <h3 className="mt-3 text-sm font-bold text-white">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-3 text-sm font-bold text-white">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-2 text-sm font-semibold text-zinc-100">{children}</h4>,
  h4: ({ children }) => <h4 className="mt-2 text-xs font-semibold text-zinc-100">{children}</h4>,
  p: ({ children }) => <p className="my-1.5 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="my-1.5 list-disc space-y-0.5 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-1.5 list-decimal space-y-0.5 pl-5">{children}</ol>,
  blockquote: ({ children }) => <blockquote className="my-1.5 border-l-2 border-zinc-600 pl-2 text-zinc-400">{children}</blockquote>,
  pre: ({ children }) => <pre className="my-1.5 overflow-x-auto rounded bg-zinc-950 p-2 text-xs">{children}</pre>,
  code: ({ children }) => <code className="rounded bg-zinc-800 px-1 font-mono text-[0.85em]">{children}</code>,
  table: ({ children }) => <div className="my-1.5 overflow-x-auto"><table className="min-w-full border-collapse text-xs">{children}</table></div>,
  th: ({ children }) => <th className="border border-zinc-700 px-1.5 py-1 text-left font-semibold">{children}</th>,
  td: ({ children }) => <td className="border border-zinc-800 px-1.5 py-1 align-top">{children}</td>,
};

function Markdown({ text }: { text: string }): JSX.Element {
  // react-markdown 預設不渲染 HTML；連結開新分頁。
  return (
    <div className="min-w-0 break-words text-sm text-zinc-200">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={MD_COMPONENTS}>{text}</ReactMarkdown>
    </div>
  );
}

// ── 待站長決定 ──────────────────────────────────────────────

function DecisionItem({ card }: { card: DecisionCard }): JSX.Element {
  const [open, setOpen] = useState(false);
  const [comments, setComments] = useState<GhComment[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open || comments || card.comments === 0) return;
    fetchIssueComments(card.number).then(setComments).catch((e: unknown) => setErr(e instanceof Error ? e.message : '讀不到留言'));
  }, [open, comments, card.number, card.comments]);
  const kindLabel = card.kind === 'instruction' ? '站長指示' : card.kind === 'index' ? '索引' : '待決定';
  return (
    <article className="rounded-lg border border-zinc-800 bg-zinc-900/80 p-3" data-testid="decision-item">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-start gap-2 text-left">
        {open ? <ChevronDown size={16} className="mt-0.5 shrink-0 text-amber-300" /> : <ChevronRight size={16} className="mt-0.5 shrink-0 text-amber-300" />}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-zinc-100">{card.shortTitle}</span>
          <span className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-zinc-400">
            <span>#{card.number}</span>
            <span className="text-amber-300">{kindLabel}</span>
            {card.total > 0 && <span>完成 {card.checked}/{card.total}</span>}
            <span>{card.comments} 則留言</span>
            <span>更新 {taipeiStamp(card.updatedAt)}</span>
          </span>
        </span>
      </button>
      {open && (
        <div className="mt-3 space-y-3 border-t border-zinc-800 pt-3">
          <Markdown text={card.body} />
          <a href={card.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-indigo-300 underline">
            在 GitHub 看這張<ExternalLink size={11} />
          </a>
          {card.comments > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-zinc-300">留言</h4>
              {err && <p className="text-xs text-rose-300">{err}</p>}
              {!comments && !err && <p className="text-xs text-zinc-500">讀取中…</p>}
              {comments?.map((c) => (
                <div key={c.id} className={`rounded-md border p-2 ${isRuling(c.body) ? 'border-emerald-500/60 bg-emerald-500/5' : 'border-zinc-800 bg-zinc-950'}`}>
                  <div className="mb-1 flex flex-wrap gap-2 text-[11px] text-zinc-400">
                    {isRuling(c.body) && <span className="font-semibold text-emerald-300">站長裁定</span>}
                    <span>{c.user?.login ?? ''}</span>
                    <span>{taipeiStamp(c.created_at)}</span>
                  </div>
                  <Markdown text={c.body ?? ''} />
                </div>
              ))}
            </div>
          )}
          <div>
            <h4 className="mb-1 text-xs font-semibold text-zinc-300">送意見</h4>
            <SuggestBox draftKey={`issue:${card.number}`} githubUrl={card.url} target={() => ({ kind: 'issue', issue: card.number })} />
          </div>
        </div>
      )}
    </article>
  );
}

function DecideTab(): JSX.Element {
  const [cards, setCards] = useState<DecisionCard[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fetchCards = (): void => {
    fetchDecisionIssues().then((i) => { setErr(null); setCards(sortDecisionCards(i)); }).catch((e: unknown) => setErr(e instanceof Error ? e.message : '讀不到'));
  };
  const load = (): void => { setErr(null); fetchCards(); };
  useEffect(fetchCards, []);
  return (
    <div className="space-y-2">
      <p className="text-xs leading-relaxed text-zinc-400">
        等站長決定的事都開在 GitHub（標籤「站長決定」），這裡即時列出來。任何人都可以看、送意見；站長的裁定由他的決策秘書 AI 轉錄成
        第一行是「站長裁定：」的留言（綠框），例行同步只照那種做。
      </p>
      {err && (
        <p className="text-sm text-rose-300">{err} <button type="button" onClick={load} className="ml-1 inline-flex items-center gap-1 text-amber-300 underline"><RotateCw size={12} />再試一次</button></p>
      )}
      {!cards && !err && <p className="py-6 text-center text-sm text-zinc-400">讀取中…</p>}
      {cards?.length === 0 && <p className="py-6 text-center text-sm text-zinc-400">目前沒有待決定的事。</p>}
      {cards?.map((c) => <DecisionItem key={c.number} card={c} />)}
    </div>
  );
}

// ── 1-1 派法交叉表 ──────────────────────────────────────────

type CtRow = { self: string; a: number; b: number; n: number; n50?: number; missionRate?: number; winRate?: number; winDiffVsDefault?: number; winDiffCI95?: number; winCI?: number[]; small?: boolean };
type CtDefault = { n: number; missionRate: number; winRate: number };
type CtSource = 'selfplay' | 'real' | 'realLoyal1';
const CT = crosstab as unknown as Record<CtSource, Record<string, CtRow[]>> & { defaults: Record<CtSource, Record<string, CtDefault>>; sources: Record<CtSource, string> };
const CT_CELLS: { key: string; a: string; b: string }[] = [
  { key: '5藍0藍', a: '5藍', b: '0藍' }, { key: '5藍0紅', a: '5藍', b: '0紅' }, { key: '5紅0藍', a: '5紅', b: '0藍' }, { key: '5紅0紅', a: '5紅', b: '0紅' },
];
const CT_ROWS: [string, number][] = [['派自己', 0], ['派自己', 1], ['派自己', 2], ['外灑', 0], ['外灑', 1], ['外灑', 2], ['外灑', 3]];
const pct = (v?: number): string => (v == null ? '—' : `${v.toFixed(1)}%`);
const camp = (t: string): string => (t.endsWith('藍') ? 'text-sky-300' : 'text-rose-300');

function CrosstabTab(): JSX.Element {
  const [src, setSrc] = useState<CtSource>('selfplay');
  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-zinc-400">
        忠臣 1家 第 1 局第一次派 3 人。列＝派自己／外灑 × 派了幾個 2～4家；欄＝派了幾個 6～9家（剩下的位子是 5家、0家）。
        每格：上＝任務三藍率、粗體＝三藍活率、下＝局數。藍底／紅底＝三藍活率比預設高／低 3 個百分點以上；淡色＝少於 30 局，不能比。
      </p>
      <div className="flex flex-wrap gap-1" role="group" aria-label="資料來源">
        {(Object.keys(CT.sources) as CtSource[]).map((k) => (
          <button key={k} type="button" aria-pressed={src === k} onClick={() => setSrc(k)}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold ${src === k ? 'bg-amber-400 text-black' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'}`}>
            {CT.sources[k]}
          </button>
        ))}
      </div>
      {CT_CELLS.map((cell) => {
        const rows = CT[src][cell.key] ?? [];
        const def = CT.defaults[src][cell.key];
        return (
          <section key={cell.key} className="rounded-lg border border-zinc-800 bg-zinc-900/80 p-3" data-testid="crosstab-table">
            <h3 className="mb-1 flex flex-wrap items-baseline gap-2 text-sm font-bold">
              <span><span className={camp(cell.a)}>{cell.a}</span> <span className={camp(cell.b)}>{cell.b}</span></span>
              {def && <span className="font-mono text-[11px] font-normal text-zinc-400">預設：任務三藍 {pct(def.missionRate)}・三藍活 {pct(def.winRate)}・{def.n.toLocaleString()} 局</span>}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-center font-mono text-xs tabular-nums">
                <thead>
                  <tr className="text-[11px] text-zinc-400">
                    <th className="px-2 py-1 text-left font-normal">1-1 隊 ／ 6～9家</th>
                    {[0, 1, 2, 3].map((b) => <th key={b} className="px-2 py-1 font-normal">{b} 人</th>)}
                  </tr>
                </thead>
                <tbody>
                  {CT_ROWS.map(([self, a]) => (
                    <tr key={`${self}${a}`} className="border-t border-zinc-800">
                      <th className="whitespace-nowrap px-2 py-1.5 text-left font-sans text-xs font-normal text-zinc-200">{self}・2～4家 {a} 人</th>
                      {[0, 1, 2, 3].map((b) => {
                        const r = rows.find((x) => x.self === self && x.a === a && x.b === b);
                        if (!r || !r.n) return <td key={b} className="px-2 py-1.5 text-zinc-600">·</td>;
                        const diff = def && r.winRate != null ? r.winRate - def.winRate : 0;
                        const cls = r.small ? 'opacity-50' : diff >= 3 ? 'bg-sky-500/15' : diff <= -3 ? 'bg-rose-500/15' : '';
                        return (
                          <td key={b} className={`px-2 py-1.5 ${cls}`} title={r.winCI ? `三藍活 95%：${r.winCI[0]}–${r.winCI[1]}%` : undefined}>
                            <span className="block text-zinc-300">{pct(r.missionRate)}</span>
                            <span className="block font-semibold text-white">{pct(r.winRate)}</span>
                            <span className="block text-[10px] text-zinc-500">n={r.n.toLocaleString()}</span>
                            {r.winDiffVsDefault != null && <span className="block text-[10px] text-zinc-500">對預設 {r.winDiffVsDefault > 0 ? '+' : ''}{r.winDiffVsDefault.toFixed(1)} ±{r.winDiffCI95?.toFixed(1)}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      <p className="text-[11px] leading-relaxed text-zinc-500">
        {src === 'selfplay'
          ? '自我對打：忠臣 1家，1-1 從 120 種隊隨機挑一種，和同一手牌的預設逐局配對；「對預設」是三藍活率的配對差（百分點 ±95%）。只是量到的差，沒有推論原因。'
          : `真人局：這一組共 ${Object.values(CT.defaults[src]).reduce((n, d) => n + d.n, 0).toLocaleString()} 局（牌譜總庫，狀態 ok／warn；四張表加總）。滑過格子看三藍活率 95% 區間。`}
        {' '}分析的來龍去脈見 docs/ai/optimization_loop.md〈第 44c 回合〉。
      </p>
    </div>
  );
}

// ── 觀念卡修改意見 ──────────────────────────────────────────

const textOf = (c: ConceptCard): ConceptText => ({ 情境: c.情境, 觀念: c.觀念, 應用: c.應用 });

function ConceptEditor({ card }: { card: ConceptCard }): JSX.Element {
  const [base] = useState<ConceptText>(() => textOf(card));
  const [next, setNext] = useState<ConceptText>(() => textOf(card));
  const changed = changedConceptFields(base, next);
  const conflict = conceptConflict(base, textOf(card));
  return (
    <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5">
      {CONCEPT_FIELDS.map((f) => (
        <label key={f} className="block text-xs text-zinc-300">
          {f}
          <textarea
            value={next[f]}
            onChange={(e) => setNext({ ...next, [f]: e.target.value })}
            rows={2}
            maxLength={300}
            className="mt-0.5 w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none"
          />
        </label>
      ))}
      {conflict.length > 0 && <p className="text-xs text-rose-300">卡庫在你開始改之後被改過（{conflict.join('、')}），請重新整理再改。</p>}
      <SuggestBox
        draftKey={`concept:${card.id}`}
        canSend={changed.length > 0 && conflict.length === 0}
        extraText={changed.length ? `改：${changed.join('、')}` : ''}
        placeholder="為什麼這樣改（選填）"
        sendLabel="送出修改意見"
        target={() => ({ kind: 'concept', conceptId: card.id, base, next })}
      />
    </div>
  );
}

function ConceptsTab(): JSX.Element {
  const [cards, setCards] = useState<ConceptCard[] | null>(null);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    // 即時讀 repo main 的卡庫；讀不到用網站打包的那一份。
    fetch(`https://raw.githubusercontent.com/${REPO}/main/packages/server/src/bots/threads/concepts.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((b: { concepts: ConceptCard[] }) => { if (!cancelled) setCards(b.concepts); })
      .catch(() => import('@concepts-bundle').then((m) => { if (!cancelled) setCards(m.default.concepts); }));
    return (): void => { cancelled = true; };
  }, []);
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (cards ?? []).filter((c) => !k || `${c.id} ${c.情境} ${c.觀念} ${c.應用} ${c.article.title}`.toLowerCase().includes(k)).slice(0, 40);
  }, [cards, q]);
  return (
    <div className="space-y-2">
      <p className="text-xs leading-relaxed text-zinc-400">
        觀念卡本身在百科攻略的<a href={conceptsHash()} className="mx-0.5 text-amber-300 underline">觀念卡</a>檢視（可以搜尋、照階段和角色篩選）。
        這裡可以對某一張送修改意見：改完三句按送出，站長裁定後由例行同步用 concepts:apply 寫進卡庫。
      </p>
      <div className="relative">
        <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋觀念卡（例如 尾家、拇指、刺客）"
          className="w-full rounded-lg border border-zinc-700 bg-zinc-900 py-2 pl-8 pr-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-amber-400 focus:outline-none" />
      </div>
      {!cards && <p className="py-6 text-center text-sm text-zinc-400">讀取中…</p>}
      {cards && <p className="text-[11px] text-zinc-500">共 {cards.length} 張{shown.length < cards.length ? `，顯示 ${shown.length} 張` : ''}</p>}
      {shown.map((c) => (
        <article key={c.id} className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 p-3" data-testid="concept-item">
          {CONCEPT_FIELDS.map((f) => (
            <p key={f} className="text-sm text-zinc-200"><span className="mr-1.5 text-xs text-zinc-500">{f}</span>{c[f]}</p>
          ))}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-zinc-500">{c.article.title}</span>
            <a href={conceptsHash(c.id)} className="text-amber-300 underline">看卡</a>
            <button type="button" onClick={() => setEditing(editing === c.id ? null : c.id)} className="text-amber-300 underline">
              {editing === c.id ? '收起' : '我要改'}
            </button>
          </div>
          {editing === c.id && <ConceptEditor card={c} />}
        </article>
      ))}
    </div>
  );
}

// ── 收到的意見 ──────────────────────────────────────────────

const STATUS_LABEL: Record<Suggestion['status'], string> = { queued: '待處理', posted: '已留言到 GitHub', applied: '已套用', rejected: '不採用' };

function targetLabel(s: Suggestion): string {
  const t = s.target;
  switch (t.kind) {
    case 'issue': return `站長決定 #${t.issue}`;
    case 'game': return `牌譜 ${t.gameId}`;
    case 'concept': return `觀念卡 ${t.conceptId}`;
    default: return '一般意見';
  }
}

function InboxTab(): JSX.Element {
  const [data, setData] = useState<SuggestionList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    fetchSuggestions().then(setData).catch((e: unknown) => setErr(e instanceof Error ? e.message : '讀不到'));
  }, []);
  return (
    <div className="space-y-2">
      <p className="text-xs leading-relaxed text-zinc-400">網站上送出的意見（新的在上面）。例行同步每天讀這裡，整理後交給站長裁定。</p>
      {err && <p className="text-sm text-rose-300">{err}</p>}
      {data && data.store === 'memory' && <p className="text-xs text-amber-300">提醒：伺服器目前沒有長期儲存，伺服器重啟前還沒處理的意見會不見。</p>}
      {data?.suggestions.length === 0 && <p className="py-6 text-center text-sm text-zinc-400">還沒有人送意見。</p>}
      <SuggestBox draftKey="general" target={() => ({ kind: 'general' })} placeholder="其他意見（對網站、百科、百科AI 的都可以）" />
      <ul className="space-y-1.5">
        {data?.suggestions.map((s) => (
          <li key={s.id} className="rounded-md border border-zinc-800 bg-zinc-900/80 p-2 text-xs">
            <div className="mb-0.5 flex flex-wrap gap-2 text-[11px] text-zinc-400">
              <span className="text-zinc-200">{targetLabel(s)}</span>
              <span>{STATUS_LABEL[s.status]}</span>
              <span>{taipeiStamp(s.createdAt)}</span>
              {s.commentUrl && <a href={s.commentUrl} target="_blank" rel="noopener noreferrer" className="text-indigo-300 underline">GitHub</a>}
            </div>
            <p className="whitespace-pre-wrap break-words text-zinc-200">{s.text}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function SiteConsolePage(): JSX.Element {
  const [tab, setTab] = useState<Tab>('decide');
  return (
    <div className="mx-auto max-w-4xl overflow-x-hidden px-3 pb-10 pt-3 sm:px-4" data-testid="site-console">
      <h2 className="mb-1 text-lg font-bold text-white">百科主控台</h2>
      <p className="mb-3 text-xs leading-relaxed text-zinc-400">
        站長要決定的事、分析表和觀念卡都公開在這裡，大家都能看、都能送意見。有問題的牌譜在
        <a href="#records" className="mx-0.5 text-amber-300 underline">牌譜紀錄</a>按「有問題的局」。
      </p>
      <div className="mb-3 flex flex-wrap gap-1" role="tablist">
        {TABS.map(({ id, label, Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold ${tab === id ? 'bg-amber-400 text-black' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'}`}>
            <Icon size={13} />{label}
          </button>
        ))}
      </div>
      {tab === 'decide' && <DecideTab />}
      {tab === 'crosstab' && <CrosstabTab />}
      {tab === 'concepts' && <ConceptsTab />}
      {tab === 'inbox' && <InboxTab />}
    </div>
  );
}
