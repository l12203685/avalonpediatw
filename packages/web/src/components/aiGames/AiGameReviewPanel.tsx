/**
 * 百科AI 對局的回顧（Edward 2026-11-05），照「與機器人練習」的賽後回顧（practice/PracticeReviewPanel.tsx）做：
 * 開牌後每一家的角色、整局牌譜圖（全站共用的 RecordSheet）、依局分段的公開紀錄（同一套文字牌譜）與每一個 AI騎士 的決定附理由，
 * 可以依百科AI 座位、決定種類篩選；每一步有「這步怪怪的」按鈕，寫原因（暱稱選填）送出 → 伺服器貼成那篇 DC 討論串的回覆。
 * 網站上不顯示真人暱稱（只有座位與角色）。
 */
import { FilterChip, SeatChip as ReviewSeatChip } from '../ReviewChips';
import { useMemo, useState } from 'react';
import { RecordSheet } from '../records/RecordSheet';
import { RecordTextLine } from '../records/RecordTextLine';
import { aiGameRecordGame } from '../../utils/recordAdapters';
import { AI_DECISION_KINDS, AI_DECISION_KIND_LABEL, decisionWhere, type AiDecisionKind } from '@avalon/shared';
import { ExternalLink } from 'lucide-react';
import DecisionCard from '../practice/DecisionCard';
import {
  resultText, reviewSections, roleZh, seatText, type AiDecision, type AiGameSeat, type AiGameTrace,
} from '../../utils/aiGames';
import { aiGamesErrorText, flagAiDecision } from '../../services/aiGames';
import { displayRoleName } from '../../utils/roleSlang';

const NAME_KEY = 'avalon.aiGames.name';
const NAME_MAX = 32;

function readName(): string {
  try { return localStorage.getItem(NAME_KEY) ?? ''; } catch { return ''; }
}
function saveName(name: string): void {
  try { localStorage.setItem(NAME_KEY, name); } catch { /* 無痕／封鎖儲存：只是不記住 */ }
}

interface Props {
  threadId: string;
  trace: AiGameTrace;
  discordUrl?: string;
}

export default function AiGameReviewPanel({ threadId, trace, discordUrl }: Props): JSX.Element {
  const [aiSeat, setAiSeat] = useState<number | null>(null);
  const [kind, setKind] = useState<AiDecisionKind | null>(null);
  const [name, setName] = useState(readName);
  const [flagged, setFlagged] = useState<Set<number>>(() => new Set());
  const aiSeats = trace.seats.filter((s) => s.ai);
  const filtering = aiSeat !== null || kind !== null;
  const sections = useMemo(
    () => reviewSections(trace, (d) => (aiSeat === null || d.seat === aiSeat) && (kind === null || d.kind === kind), filtering),
    [trace, aiSeat, kind, filtering],
  );
  const record = useMemo(() => aiGameRecordGame(trace), [trace]);
  const knowledge = aiSeats.map((s) => ({ seat: s, text: trace.decisions.find((d) => d.seat === s.seat && d.knowledge)?.knowledge }))
    .filter((k) => k.text);

  return (
    <div data-testid="ai-game-review" className="space-y-3 pb-6 text-left">
      <div className="rounded-lg border border-zinc-700 bg-zinc-900/80 p-3 space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base sm:text-lg font-bold text-white">{[trace.title, trace.room].filter(Boolean).join('／')}</h2>
          <span className={`text-sm font-semibold ${trace.winner === 'evil' ? 'text-rose-300' : 'text-sky-300'}`}>{resultText(trace)}</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {trace.seats.map((s) => <SeatChip key={s.seat} seat={s} />)}
        </div>
        {knowledge.length > 0 && (
          <div className="space-y-0.5 text-[11px] text-zinc-300">
            {knowledge.map((k) => <p key={k.seat.seat}><span className="text-zinc-400">{seatText(k.seat.seat)} 夜晚資訊：</span>{k.text}</p>)}
          </div>
        )}
        <p className="text-[11px] text-zinc-400">
          AI騎士 決定 {trace.decisions.length} 個 · 理由和網站「與機器人練習」的賽後回顧是同一套說明
          {trace.notes.map((n) => <span key={n} className="block text-amber-300/90">註：{n}</span>)}
        </p>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-300">
          <label htmlFor="ai-game-name" className="text-zinc-400">回饋暱稱（選填）</label>
          <input
            id="ai-game-name"
            value={name}
            maxLength={NAME_MAX}
            onChange={(e) => { setName(e.target.value.slice(0, NAME_MAX)); saveName(e.target.value.slice(0, NAME_MAX)); }}
            placeholder="不填＝匿名"
            className="w-32 rounded border border-zinc-700 bg-black/70 px-2 py-0.5 text-[12px] text-white placeholder-zinc-500 focus:outline-none focus:border-zinc-400"
          />
          {discordUrl && (
            <a href={discordUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200">
              到 DC 討論串看回覆 <ExternalLink size={12} />
            </a>
          )}
        </div>
      </div>

      <RecordSheet game={record} toggles text />

      <div className="space-y-1.5">
        <div className="flex gap-1.5 overflow-x-auto pb-1" aria-label="依AI騎士 座位篩選">
          <FilterChip active={aiSeat === null} onClick={() => setAiSeat(null)}>全部AI騎士</FilterChip>
          {aiSeats.map((s) => (
            <FilterChip key={s.seat} active={aiSeat === s.seat} onClick={() => setAiSeat(aiSeat === s.seat ? null : s.seat)} team={s.team}>
              {seatText(s.seat)} {displayRoleName(s.role)}
            </FilterChip>
          ))}
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1" aria-label="依決定種類篩選">
          <FilterChip active={kind === null} onClick={() => setKind(null)}>全部動作</FilterChip>
          {AI_DECISION_KINDS.filter((k) => trace.decisions.some((d) => d.kind === k)).map((k) => (
            <FilterChip key={k} active={kind === k} onClick={() => setKind(kind === k ? null : k)}>{AI_DECISION_KIND_LABEL[k]}</FilterChip>
          ))}
        </div>
      </div>

      {sections.length === 0 && <p className="text-sm text-zinc-400 py-6 text-center">沒有符合的決定</p>}

      {sections.map((section) => (
        <section key={section.key} className="space-y-2">
          <h3 className="bg-black/60 py-1 text-sm font-bold text-amber-200 border-b border-zinc-800">{section.title}</h3>
          {section.blocks.map((block) => (
            <div key={block.key} className="space-y-1.5">
              <p className="text-[11px] font-semibold text-zinc-400">
                {block.title}
                {block.facts.map((f) => (
                  <span key={`${f.lead}|${f.line}`} className="ml-1.5 font-normal text-zinc-400" data-testid="ai-game-fact">
                    {f.lead}
                    {f.line && <span className="ml-1 font-mono"><RecordTextLine line={f.line} roundIndex={f.roundIndex} seats={record.seats} /></span>}
                  </span>
                ))}
              </p>
              {block.decisions.map((d) => (
                <AiDecisionCard
                  key={d.id}
                  threadId={threadId}
                  decision={d}
                  name={name}
                  flagged={flagged.has(d.id)}
                  onFlagged={() => setFlagged((prev) => new Set(prev).add(d.id))}
                />
              ))}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

function SeatChip({ seat }: { seat: AiGameSeat }): JSX.Element {
  return (
    <ReviewSeatChip seat={seat.seat} team={seat.team} marked={seat.ai}>
      <span>{displayRoleName(seat.role) || '?'}</span>
      {seat.ai && <span className="font-semibold text-amber-300">AI騎士</span>}
    </ReviewSeatChip>
  );
}

interface CardProps {
  threadId: string;
  decision: AiDecision;
  name: string;
  flagged: boolean;
  onFlagged: () => void;
}

/** 卡片跟練習局局後回顧同一個（DecisionCard）；夜晚資訊已經寫在最上面，卡片裡不重複。 */
function AiDecisionCard({ threadId, decision: d, name, flagged, onFlagged }: CardProps): JSX.Element {
  const send = async (note: string): Promise<{ ok: boolean; text: string }> => {
    try {
      await flagAiDecision(threadId, d.id, note, name.trim());
      onFlagged();
      return { ok: true, text: '已貼到 DC 討論串，謝謝！' };
    } catch (err) {
      return { ok: false, text: `沒送出：${aiGamesErrorText(err)}` };
    }
  };
  return (
    <DecisionCard
      testId="ai-game-decision"
      team={d.team}
      tag={`#${d.id} ${AI_DECISION_KIND_LABEL[d.kind]}`}
      who={`${seatText(d.seat)} ${roleZh(d.role)}`}
      action={d.action}
      badges={d.source === 'fallback' ? <span className="rounded bg-amber-900/60 px-1.5 py-0.5 text-[10px] text-amber-200">預設動作</span> : undefined}
      where={decisionWhere(d)}
      reason={{ ...d, knowledge: undefined, suspectsLabel: d.suspectsLabel ?? '嫌疑' }}
      flag={{
        flagged,
        buttonTestId: 'ai-game-flag-button',
        labels: { button: '這步怪怪的', flagged: '已回饋', placeholder: '為什麼怪？（例：隊上明明沒有可疑的人，不該反對）', send: '送出（貼到 DC 討論串）', sending: '送出中…', cancel: '取消' },
        hint: `以「${name.trim() || '匿名'}」送出；DC 群組的人都看得到`,
        onSend: send,
      }}
    />
  );
}
