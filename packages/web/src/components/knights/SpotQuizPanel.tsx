import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  CheckCircle2,
  Eye,
  Loader2,
  RefreshCw,
  Sparkles,
  Tag,
  XCircle,
} from 'lucide-react';
import { getStoredToken } from '../../services/socket';
import {
  ACTION_LABELS,
  fetchMySpotQuizStats,
  fetchNextSpotQuiz,
  REPLAY_QUIZ_ACTIONS,
  ROLE_LABELS,
  seatLabel,
  SpotQuizApiError,
  submitSpotQuizAnswer,
  type ReplayQuizAction,
  type ReplayQuizAnswerValue,
  type ReplayQuizQuestion,
  type SpotQuizAnswerResponse,
  type SpotQuizPersonalStats,
  type SpotQuizPriorityKind,
  type SpotQuizRecentItem,
} from '../../services/spotQuiz';

const cardCls = 'space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4';
const inputCls =
  'w-full rounded-lg border border-zinc-700 bg-zinc-950/80 px-3 py-2 text-sm text-white placeholder-zinc-500 focus:border-amber-400 focus:outline-none';

function fmtPct(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

function priorityBadgeClass(kind: SpotQuizPriorityKind | null): string {
  if (kind === 'disagreement') {
    return 'border-amber-400/60 bg-amber-950/60 text-amber-200';
  }
  if (kind === 'critical') {
    return 'border-rose-400/60 bg-rose-950/60 text-rose-200';
  }
  if (kind === 'own_replay') {
    return 'border-sky-400/60 bg-sky-950/60 text-sky-200';
  }
  return 'border-zinc-700 bg-zinc-900 text-zinc-300';
}

export interface SpotQuizPanelProps {
  knightDisplayName: string;
}

/**
 * 出題學思考：每個人的「為什麼」（第 4.6 節），整合於「我的騎士」分頁。
 *
 * - 顯示全匿名歷史局面（1家～9家、0家）與當時角色視野
 * - 互動選擇決策（派隊／投票／選湖／湖中宣告／刺殺）＋勾選思考標籤＋選填開放式理由
 * - 送出後顯示「我的騎士怎麼選」對比＋個人累積題數與高頻思考標籤
 */
export default function SpotQuizPanel({ knightDisplayName }: SpotQuizPanelProps): JSX.Element {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState<ReplayQuizAction | 'all'>('all');

  const [poolSize, setPoolSize] = useState(0);
  const [remainingCount, setRemainingCount] = useState(0);
  const [question, setQuestion] = useState<ReplayQuizQuestion | null>(null);
  const [priorityKind, setPriorityKind] = useState<SpotQuizPriorityKind | null>(null);
  const [priorityLabel, setPriorityLabel] = useState<string | null>(null);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [stats, setStats] = useState<SpotQuizPersonalStats | null>(null);
  const [recent, setRecent] = useState<SpotQuizRecentItem[]>([]);

  // 作答輸入
  const [selectedTeam, setSelectedTeam] = useState<number[]>([]);
  const [selectedVote, setSelectedVote] = useState<boolean | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<number | null>(null);
  const [selectedClaim, setSelectedClaim] = useState<'good' | 'evil' | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<SpotQuizAnswerResponse | null>(null);

  const resetInputs = useCallback(() => {
    setSelectedTeam([]);
    setSelectedVote(null);
    setSelectedTarget(null);
    setSelectedClaim(null);
    setSelectedTags([]);
    setReason('');
    setSubmitError(null);
    setFeedback(null);
  }, []);

  const loadNext = useCallback(
    async (filter: ReplayQuizAction | 'all') => {
      setLoading(true);
      setError(null);
      resetInputs();

      const token = getStoredToken();
      if (!token) {
        setError('請先登入正式帳號');
        setLoading(false);
        return;
      }

      try {
        const [nextRes, statsRes] = await Promise.all([
          fetchNextSpotQuiz(token, { action: filter === 'all' ? undefined : filter }),
          fetchMySpotQuizStats(token, { limit: 10 }),
        ]);
        setPoolSize(nextRes.poolSize);
        setRemainingCount(nextRes.remainingCount);
        setQuestion(nextRes.question);
        setPriorityKind(nextRes.priorityKind);
        setPriorityLabel(nextRes.priorityLabel);
        setAvailableTags(nextRes.availableTags);
        setStats(nextRes.stats);
        setRecent(statsRes.recent);
      } catch (err) {
        if (err instanceof SpotQuizApiError) {
          setError(err.message);
        } else {
          setError(err instanceof Error ? err.message : '無法讀取題目，請稍後再試');
        }
      } finally {
        setLoading(false);
      }
    },
    [resetInputs],
  );

  useEffect(() => {
    void loadNext(actionFilter);
  }, [actionFilter, loadNext]);

  const toggleTeamSeat = (seat: number): void => {
    if (!question || feedback) return;
    const max = question.requiredTeamSize ?? 0;
    setSelectedTeam((prev) => {
      if (prev.includes(seat)) return prev.filter((s) => s !== seat);
      if (prev.length >= max) return prev;
      return [...prev, seat].sort((a, b) => a - b);
    });
  };

  const toggleTag = (tag: string): void => {
    if (feedback) return;
    setSelectedTags((prev) => {
      if (prev.includes(tag)) return prev.filter((t) => t !== tag);
      if (prev.length >= 5) return prev;
      return [...prev, tag];
    });
  };

  const canSubmit = ((): boolean => {
    if (!question || submitting || feedback) return false;
    switch (question.action) {
      case 'team':
        return selectedTeam.length === (question.requiredTeamSize ?? 0);
      case 'vote':
        return selectedVote !== null;
      case 'lakeTarget':
      case 'assassinate':
        return selectedTarget !== null;
      case 'lakeClaim':
        return selectedClaim !== null;
    }
  })();

  const handleSubmit = async (): Promise<void> => {
    if (!question || !canSubmit) return;
    const token = getStoredToken();
    if (!token) {
      setSubmitError('請先重新登入');
      return;
    }

    let answer: ReplayQuizAnswerValue;
    switch (question.action) {
      case 'team':
        answer = selectedTeam;
        break;
      case 'vote':
        answer = selectedVote as boolean;
        break;
      case 'lakeTarget':
      case 'assassinate':
        answer = selectedTarget as number;
        break;
      case 'lakeClaim':
        answer = selectedClaim as 'good' | 'evil';
        break;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await submitSpotQuizAnswer(token, {
        questionId: question.questionId,
        answer,
        tags: selectedTags,
        reason: reason.trim() || undefined,
      });
      setFeedback(res);
      setStats(res.stats);
      setRemainingCount((c) => Math.max(0, c - 1));
      const updated = await fetchMySpotQuizStats(token, { limit: 10 });
      setRecent(updated.recent);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '送出作答失敗');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="spot-quiz-panel">
      {/* 總覽與思考標籤統計 */}
      <section className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-amber-200">
            <Brain size={16} />出題學思考：教 {knightDisplayName} 你的「為什麼」
          </h2>
          <button
            type="button"
            onClick={() => void loadNext(actionFilter)}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-50"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />換一題
          </button>
        </div>

        <p className="text-xs leading-relaxed text-zinc-300">
          系統會優先挑出你的騎士與百科 AI 意見分歧、或關鍵洗尾／湖中／刺殺的匿名局面（名字一律換成 1家～9家、0家）。你的「為什麼」原文只存私人紀錄；去個資後的決策與思考標籤會進入學習語料，讓騎士越來越像你的思考方式。
        </p>

        {stats && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 p-2.5 text-center">
              <div className="text-[11px] text-amber-200">已累積題數</div>
              <div className="mt-0.5 text-lg font-bold text-white" data-testid="spot-quiz-total">
                {stats.totalAnswered}
              </div>
              <div className="text-[11px] text-zinc-400">剩餘 {remainingCount} / {poolSize}</div>
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-2.5 text-center">
              <div className="text-[11px] text-zinc-300">與我的騎士一致</div>
              <div className="mt-0.5 text-lg font-bold text-white">{fmtPct(stats.knightAgreementRate)}</div>
              <div className="text-[11px] text-zinc-400">
                {stats.knightAgreed} / {stats.knightCompared}
              </div>
            </div>
            <div className="col-span-2 rounded-lg border border-zinc-800 bg-zinc-950/60 p-2.5">
              <div className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-zinc-300">
                <Tag size={12} className="text-amber-300" />你最常看重的思考線索
              </div>
              {stats.topTags.length === 0 ? (
                <p className="text-xs text-zinc-500">作答並勾選標籤後，這裡會累積你的高頻思考線索。</p>
              ) : (
                <div className="flex flex-wrap gap-1.5" data-testid="spot-quiz-top-tags">
                  {stats.topTags.slice(0, 6).map((t) => (
                    <span
                      key={t.tag}
                      className="rounded-full border border-amber-500/40 bg-amber-950/40 px-2 py-0.5 text-[11px] font-semibold text-amber-200"
                    >
                      {t.tag} ×{t.count}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 動作篩選 */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-xs text-zinc-400">題型篩選：</span>
          {(['all', ...REPLAY_QUIZ_ACTIONS] as const).map((key) => {
            const active = actionFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActionFilter(key)}
                className={`rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-amber-400 text-black'
                    : 'border border-zinc-700 bg-zinc-950 text-zinc-300 hover:bg-zinc-800'
                }`}
              >
                {key === 'all' ? '主動學習推薦' : ACTION_LABELS[key]}
              </button>
            );
          })}
        </div>
      </section>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-700/60 bg-rose-950/30 p-3 text-xs text-rose-200">
          <AlertTriangle size={16} className="flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && (
        <div className={`${cardCls} flex items-center gap-2 text-sm text-zinc-300`}>
          <Loader2 size={16} className="animate-spin text-amber-300" />
          正在為 {knightDisplayName} 挑選高價值匿名局面…
        </div>
      )}

      {!loading && !question && !error && (
        <section className={cardCls}>
          <p className="text-sm font-semibold text-amber-200">目前篩選條件下的題目已全部作答完畢！</p>
          <p className="text-xs text-zinc-400">可以切換上方的題型篩選，繼續訓練其他決策環節。</p>
        </section>
      )}

      {/* 匿名局面與角色視野 */}
      {!loading && question && (
        <>
          <section className={cardCls} data-testid="spot-quiz-question">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-amber-400/20 px-2 py-0.5 text-xs font-bold text-amber-200">
                  {ACTION_LABELS[question.action]}
                </span>
                {priorityLabel && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${priorityBadgeClass(priorityKind)}`}
                  >
                    <Sparkles size={11} />{priorityLabel}
                  </span>
                )}
                <span className="text-sm font-bold text-white">
                  第 {question.currentRound} 輪
                  {question.currentAttempt ? `・第 ${question.currentAttempt} 次派隊` : ''}
                </span>
                <span className="text-xs text-zinc-400">隊長：{question.currentLeaderLabel}</span>
              </div>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                  question.myTeam === 'good'
                    ? 'border-sky-500/50 bg-sky-950/60 text-sky-200'
                    : 'border-rose-500/50 bg-rose-950/60 text-rose-200'
                }`}
              >
                你是 {question.mySeatLabel}・{roleLabel(question.myRole)}（{question.myTeam === 'good' ? '藍方' : '紅方'}）
              </span>
            </div>

            {/* 角色視野 */}
            <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-amber-200">
                <Eye size={14} />當時你的角色視野
              </div>
              {question.vision.knownEvils.length > 0 && (
                <p className="text-zinc-200">
                  看到的紅方座位：
                  <span className="font-bold text-rose-300">
                    {question.vision.knownEvils.map(seatLabel).join('、')}
                  </span>
                </p>
              )}
              {question.vision.knownWizards && question.vision.knownWizards.length > 0 && (
                <p className="text-zinc-200">
                  看到的法師座位（梅林／莫甘娜）：
                  <span className="font-bold text-sky-300">
                    {question.vision.knownWizards.map(seatLabel).join('、')}
                  </span>
                </p>
              )}
              {question.vision.allEvilSeats && question.vision.allEvilSeats.length > 0 && (
                <p className="text-zinc-200">
                  刺殺階段紅方全開牌：
                  <span className="font-bold text-rose-300">
                    {question.vision.allEvilSeats
                      .map((s) => `${seatLabel(s)}(${roleLabel(question.vision.allEvilRoles?.[s] ?? '')})`)
                      .join('、')}
                  </span>
                </p>
              )}
              {question.vision.knownEvils.length === 0 &&
                (!question.vision.knownWizards || question.vision.knownWizards.length === 0) &&
                (!question.vision.allEvilSeats || question.vision.allEvilSeats.length === 0) && (
                  <p className="text-zinc-400">無額外開眼資訊（本局共 {question.evilCount} 位紅方）。</p>
                )}
              {question.vision.myLakeResults.length > 0 && (
                <div className="pt-1 text-zinc-200">
                  你驗過的湖中結果：
                  {question.vision.myLakeResults.map((r) => (
                    <span
                      key={`${r.round}-${r.targetSeat}`}
                      className={`ml-1.5 inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                        r.result === 'good'
                          ? 'bg-sky-950/80 text-sky-200'
                          : 'bg-rose-950/80 text-rose-200'
                      }`}
                    >
                      R{r.round} {r.targetLabel} = {r.result === 'good' ? '藍' : '紅'}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* 任務紀錄 */}
            <div className="space-y-1.5">
              <h3 className="text-xs font-bold text-zinc-300">任務紀錄</h3>
              {question.questHistory.length === 0 ? (
                <p className="text-xs text-zinc-500">尚未完成任何任務（第 1 輪進行中）。</p>
              ) : (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {question.questHistory.map((q) => (
                    <div
                      key={q.round}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs ${
                        q.result === 'success'
                          ? 'border-sky-700/50 bg-sky-950/30 text-sky-100'
                          : 'border-rose-700/50 bg-rose-950/30 text-rose-100'
                      }`}
                    >
                      <span className="font-bold">
                        R{q.round}：{q.teamSeats.map(seatLabel).join('、')}
                      </span>
                      <span className="font-semibold">
                        {q.result === 'success' ? '藍方成功' : `紅方失敗（${q.failCount} 壞）`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 湖中紀錄 */}
            {question.lakeHistory.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-bold text-zinc-300">公開湖中紀錄</h3>
                <div className="flex flex-wrap gap-1.5">
                  {question.lakeHistory.map((l) => (
                    <span
                      key={`${l.round}-${l.holderSeat}-${l.targetSeat}`}
                      className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
                    >
                      R{l.round}：{l.holderLabel} 驗 {l.targetLabel} → 宣告{' '}
                      <strong
                        className={
                          l.declaredClaim === 'good'
                            ? 'text-sky-300'
                            : l.declaredClaim === 'evil'
                              ? 'text-rose-300'
                              : 'text-zinc-400'
                        }
                      >
                        {l.declaredClaim === 'good' ? '藍' : l.declaredClaim === 'evil' ? '紅' : '未宣告'}
                      </strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* 投票紀錄 */}
            <div className="space-y-1.5">
              <h3 className="text-xs font-bold text-zinc-300">
                公開投票紀錄（共 {question.voteHistory.length} 次）
              </h3>
              {question.voteHistory.length === 0 ? (
                <p className="text-xs text-zinc-500">目前還沒有先前的投票紀錄。</p>
              ) : (
                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {question.voteHistory.map((v) => (
                    <div
                      key={`${v.round}-${v.attempt}`}
                      className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span>
                          <strong className="text-amber-200">R{v.round}-{v.attempt}</strong> 隊長 {v.leaderLabel} 派{' '}
                          <strong className="text-white">{v.teamSeats.map(seatLabel).join('、')}</strong>
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                            v.forced
                              ? 'bg-amber-950/70 text-amber-200'
                              : v.approved
                                ? 'bg-emerald-950/70 text-emerald-200'
                                : 'bg-zinc-800 text-zinc-300'
                          }`}
                        >
                          {v.forced ? '第 5 次強制出任務' : v.approved ? '通過' : '否決'}
                        </span>
                      </div>
                      {!v.forced && (
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-zinc-400">
                          <span>贊成（{v.approveSeats.length}）：<span className="text-zinc-200">{v.approveSeats.map(seatLabel).join('、') || '無'}</span></span>
                          <span>反對（{v.rejectSeats.length}）：<span>{v.rejectSeats.map(seatLabel).join('、') || '無'}</span></span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* 作答＋標籤＋理由 */}
          <section className={cardCls} data-testid="spot-quiz-answer-box">
            <h3 className="text-sm font-bold text-amber-200">
              你的決定：
              {question.action === 'team' && `請選出本輪要派出的 ${question.requiredTeamSize} 位隊員`}
              {question.action === 'vote' &&
                `${question.currentLeaderLabel} 派 ${(question.proposedTeamSeats ?? []).map(seatLabel).join('、')}，你要投贊成還是反對？`}
              {question.action === 'lakeTarget' && '你是持湖人，你要驗哪一個座位？'}
              {question.action === 'lakeClaim' &&
                `你驗了 ${question.inspectedTargetLabel}（實際：${question.inspectedResult === 'good' ? '藍方好人' : '紅方壞人'}），你要公開宣告什麼？`}
              {question.action === 'assassinate' && '藍方三藍達成，你要刺殺哪一個座位？'}
            </h3>

            {question.action === 'team' && (
              <div className="space-y-2">
                <div className="grid grid-cols-5 gap-2">
                  {question.seats.map((s) => {
                    const picked = selectedTeam.includes(s.seat);
                    const isMe = s.seat === question.mySeat;
                    return (
                      <button
                        key={s.seat}
                        type="button"
                        disabled={Boolean(feedback)}
                        onClick={() => toggleTeamSeat(s.seat)}
                        className={`rounded-lg border px-2 py-2 text-xs font-bold transition-colors ${
                          picked
                            ? 'border-amber-400 bg-amber-400 text-black'
                            : 'border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-800'
                        } disabled:opacity-60`}
                      >
                        {s.label}{isMe ? ' (你)' : ''}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-zinc-400">
                  已選 {selectedTeam.length} / {question.requiredTeamSize} 人：
                  <span className="text-white">
                    {selectedTeam.length > 0 ? selectedTeam.map(seatLabel).join('、') : '尚未選擇'}
                  </span>
                </p>
              </div>
            )}

            {question.action === 'vote' && (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={Boolean(feedback)}
                  onClick={() => setSelectedVote(true)}
                  className={`rounded-lg border px-4 py-3 text-sm font-bold transition-colors ${
                    selectedVote === true
                      ? 'border-emerald-400 bg-emerald-400 text-black'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-800'
                  } disabled:opacity-60`}
                >
                  贊成（白票）
                </button>
                <button
                  type="button"
                  disabled={Boolean(feedback)}
                  onClick={() => setSelectedVote(false)}
                  className={`rounded-lg border px-4 py-3 text-sm font-bold transition-colors ${
                    selectedVote === false
                      ? 'border-rose-400 bg-rose-400 text-black'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-800'
                  } disabled:opacity-60`}
                >
                  反對（黑票）
                </button>
              </div>
            )}

            {(question.action === 'lakeTarget' || question.action === 'assassinate') && (
              <div className="grid grid-cols-5 gap-2">
                {(question.validTargetSeats ?? []).map((seat) => {
                  const picked = selectedTarget === seat;
                  return (
                    <button
                      key={seat}
                      type="button"
                      disabled={Boolean(feedback)}
                      onClick={() => setSelectedTarget(seat)}
                      className={`rounded-lg border px-2 py-2 text-xs font-bold transition-colors ${
                        picked
                          ? 'border-amber-400 bg-amber-400 text-black'
                          : 'border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-800'
                      } disabled:opacity-60`}
                    >
                      {seatLabel(seat)}
                    </button>
                  );
                })}
              </div>
            )}

            {question.action === 'lakeClaim' && (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={Boolean(feedback)}
                  onClick={() => setSelectedClaim('good')}
                  className={`rounded-lg border px-4 py-3 text-sm font-bold transition-colors ${
                    selectedClaim === 'good'
                      ? 'border-sky-400 bg-sky-400 text-black'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-800'
                  } disabled:opacity-60`}
                >
                  宣告藍方（好人）
                </button>
                <button
                  type="button"
                  disabled={Boolean(feedback)}
                  onClick={() => setSelectedClaim('evil')}
                  className={`rounded-lg border px-4 py-3 text-sm font-bold transition-colors ${
                    selectedClaim === 'evil'
                      ? 'border-rose-400 bg-rose-400 text-black'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-800'
                  } disabled:opacity-60`}
                >
                  宣告紅方（壞人）
                </button>
              </div>
            )}

            {/* 思考標籤勾選 */}
            {availableTags.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <p className="text-xs font-semibold text-zinc-300">
                  這次看重的線索標籤（選填，最多 5 個；去個資後會納入公開統計與學習語料）
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {availableTags.map((tag) => {
                    const active = selectedTags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        disabled={Boolean(feedback)}
                        onClick={() => toggleTag(tag)}
                        className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${
                          active
                            ? 'border-amber-400 bg-amber-400 text-black'
                            : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:bg-zinc-800'
                        } disabled:opacity-60`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 選填「為什麼」開放式文字 */}
            <div className="space-y-1">
              <label htmlFor="spot-quiz-reason" className="block text-xs font-semibold text-zinc-300">
                為什麼當下會這樣選？（選填；原文僅存私人儲存，絕不公開顯示）
              </label>
              <textarea
                id="spot-quiz-reason"
                rows={2}
                maxLength={500}
                disabled={Boolean(feedback)}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="例如：兩紅聽牌一定要保外白，這隊有可疑座位不能放行…"
                className={inputCls}
              />
            </div>

            {submitError && (
              <p className="flex items-center gap-1.5 text-xs text-rose-300">
                <AlertTriangle size={14} />{submitError}
              </p>
            )}

            {!feedback ? (
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => void handleSubmit()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-5 py-2 text-xs font-bold text-black hover:bg-amber-300 disabled:opacity-40"
                data-testid="spot-quiz-submit"
              >
                {submitting ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                送出決策並看看我的騎士怎麼選
              </button>
            ) : (
              <div
                className={`space-y-2 rounded-lg border p-3 text-xs ${
                  feedback.matchedKnight === true
                    ? 'border-emerald-500/60 bg-emerald-950/40 text-emerald-100'
                    : 'border-amber-500/60 bg-amber-950/30 text-amber-100'
                }`}
                data-testid="spot-quiz-feedback"
              >
                <div className="flex items-center gap-2 text-sm font-bold">
                  {feedback.matchedKnight === true ? (
                    <>
                      <CheckCircle2 size={16} className="text-emerald-300" />
                      {feedback.knightDisplayName} 和你的選擇完全一致！
                    </>
                  ) : (
                    <>
                      <XCircle size={16} className="text-amber-300" />
                      {feedback.knightDisplayName} 和你想的不太一樣（已記下這筆學習樣本）
                    </>
                  )}
                </div>
                <div className="space-y-0.5 text-zinc-200">
                  <p>你的選擇：<strong>{feedback.userAnswerLabel}</strong></p>
                  {feedback.knightAnswerLabel && (
                    <p>{feedback.knightDisplayName} 的選擇：<strong>{feedback.knightAnswerLabel}</strong></p>
                  )}
                  {feedback.baikeAnswerLabel && feedback.baikeAnswerLabel !== feedback.knightAnswerLabel && (
                    <p className="text-zinc-400">百科 AI 預設選擇：{feedback.baikeAnswerLabel}</p>
                  )}
                  {feedback.tags.length > 0 && (
                    <p className="pt-1">
                      已記錄線索標籤：{feedback.tags.join('、')}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void loadNext(actionFilter)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-1.5 text-xs font-bold text-black hover:bg-zinc-200"
                >
                  下一題 <ArrowRight size={13} />
                </button>
              </div>
            )}
          </section>
        </>
      )}

      {/* 最近作答紀錄（私人） */}
      {recent.length > 0 && (
        <section className={cardCls}>
          <h3 className="text-xs font-bold text-zinc-300">最近出題紀錄（僅本人可見，最新 {recent.length} 筆）</h3>
          <ul className="space-y-1.5">
            {recent.map((r) => (
              <li
                key={r.id}
                className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-semibold text-zinc-100">
                    {ACTION_LABELS[r.action]} · {r.seatLabel} {roleLabel(r.role)}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                      r.matchedKnight
                        ? 'bg-emerald-950/70 text-emerald-200'
                        : 'bg-amber-950/70 text-amber-200'
                    }`}
                  >
                    {r.matchedKnight ? '與騎士一致' : '與騎士不同'}
                  </span>
                </div>
                <p className="mt-0.5 text-zinc-300">
                  你選：{r.userAnswerLabel}
                  {r.knightAnswerLabel ? ` ｜ 騎士選：${r.knightAnswerLabel}` : ''}
                </p>
                {r.tags.length > 0 && (
                  <p className="mt-0.5 text-[11px] text-amber-200/90">標籤：{r.tags.join('、')}</p>
                )}
                {r.reason && <p className="mt-0.5 text-[11px] text-zinc-400">私人理由：{r.reason}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
