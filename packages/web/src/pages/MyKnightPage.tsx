import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Loader2,
  LogIn,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  UserCheck,
  XCircle,
} from 'lucide-react';
import '../i18n/aiKnights';
import { AI_KNIGHTS_NS } from '../i18n/aiKnights';
import { openAiKnightsTab } from '../components/aiKnights/AiKnightsHub';
import JoinKnightBlock from '../components/aiKnights/JoinKnightBlock';
import KnightAvatar from '../components/aiKnights/KnightAvatar';
import KnightPersonaCard from '../components/aiKnights/KnightPersonaCard';
import PracticeTrainCard from '../components/aiKnights/PracticeTrainCard';
import MyKnightSelfGames from '../components/aiKnights/MyKnightSelfGames';
import MyKnightOwnPractice from '../components/aiKnights/MyKnightOwnPractice';
import { getStoredToken } from '../services/socket';
import { knightBlurb } from '../services/knights';
import { useGameStore } from '../store/gameStore';
import {
  fetchAdminKnightClaims,
  fetchMyKnight,
  KnightApiError,
  reviewAdminKnightClaim,
  revokeAdminKnightClaim,
  submitKnightClaim,
  type AdminKnightClaim,
  type MyKnightResponse,
} from '../services/myKnight';
import { ownPendingClaim, pendingClaimText } from '../utils/knightClaimView';
import { LoadingHint, LoadError } from '../components/LoadState';
import { actionErrorText, loadErrorText } from '../utils/loadError';
import { punct, tx, txLocale } from '../i18n/tx';
import { txNode } from '../hooks/txNode';

function fmtTime(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(txLocale() === 'en' ? 'en' : 'zh-TW', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function StatusBadge({ status }: { status: 'pending' | 'approved' | 'rejected' }): JSX.Element {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/50 bg-emerald-950/60 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
        <CheckCircle2 size={12} aria-hidden="true" />{tx('已核准')}
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/50 bg-rose-950/60 px-2 py-0.5 text-[11px] font-semibold text-rose-200">
        <XCircle size={12} aria-hidden="true" />{tx('已退回')}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/50 bg-amber-950/60 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
      <Clock size={12} aria-hidden="true" />{tx('待站長審核')}
    </span>
  );
}

/**
 * 我的騎士（AI騎士團的分頁，#my-knight）。
 *
 * 站長 2026-12-02 收攏：「現在的AI騎士頁有點太過複雜的 收攏精簡一點 不用給太多細項參數 反正想訓練/建立/創造自己AI騎士的
 * 就直接透過自己的 github & AI 來進行就好」。頁面只留：
 *   1. 登入後送出「這個 ID 是我」認領（站長 2026-12-12：沒有衝突就直接核准；有人也在認領同一個 ID 的才等站長）。
 *   2. 站長審核介面（後端透過帳號庫 email 比對 SEED_ADMIN_EMAILS 驗證；只有站長看得到）。
 *   3. 已核准後顯示自己的騎士：名字＋一句打法＋去練習；下面是「用我的練習局訓練我的 AI騎士」（預設關，PracticeTrainCard）。
 *   4. 想調整或做一隻自己的：一段話貼給你的 AI（JoinKnightBlock）。
 * 第 2 層開關表、滑桿、殘差停用、發言狀態、JSON 貼回、精準度表、出題學思考都不放在頁面上了；伺服器的
 * /api/knights/me/adjust、spot-quiz 等端點與資料照舊（services/myKnight.ts、components/aiKnights/ChatMoodEditor.tsx、
 * components/knights/SpotQuizPanel.tsx、components/aiKnights/KnightFidelity.tsx 留著，要放回來時再接上）。
 */
export default function MyKnightPage(): JSX.Element {
  const { t } = useTranslation(AI_KNIGHTS_NS);
  const setGameState = useGameStore((s) => s.setGameState);

  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<MyKnightResponse | null>(null);

  // 認領表單
  const [claimPlayerId, setClaimPlayerId] = useState('');
  const [claimNote, setClaimNote] = useState('');
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimMsg, setClaimMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // 站長審核
  const [adminClaims, setAdminClaims] = useState<AdminKnightClaim[]>([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminShowAll, setAdminShowAll] = useState(false);
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);
  const [adminMsg, setAdminMsg] = useState<string | null>(null);

  const loadAdminClaims = useCallback(async (token: string) => {
    setAdminLoading(true);
    try {
      const res = await fetchAdminKnightClaims(token);
      setAdminClaims(res.claims);
    } catch {
      // ignore if not admin
    } finally {
      setAdminLoading(false);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const token = getStoredToken();
    if (!token) {
      setAuthRequired(true);
      setData(null);
      setLoading(false);
      return;
    }
    try {
      const res = await fetchMyKnight(token);
      setAuthRequired(false);
      setData(res);
      if (res.user.isAdmin) {
        void loadAdminClaims(token);
      }
    } catch (err) {
      if (err instanceof KnightApiError && err.status === 401) {
        setAuthRequired(true);
        setData(null);
      } else {
        setError(loadErrorText(err));
      }
    } finally {
      setLoading(false);
    }
  }, [loadAdminClaims]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleClaimSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const token = getStoredToken();
    if (!token) { setAuthRequired(true); return; }
    setClaimBusy(true);
    setClaimMsg(null);
    try {
      const { claim } = await submitKnightClaim(token, claimPlayerId, claimNote);
      setClaimPlayerId('');
      setClaimNote('');
      // 站長 2026-12-12：大部分先直接核准；有人也在認領同一個 ID 的才留給站長看。
      setClaimMsg(claim.status === 'approved'
        ? { kind: 'ok', text: tx`認領成功！玩家 ID「${claim.playerId}」已經綁到你的帳號，現在就可以訓練你的 AI騎士。` }
        : { kind: 'ok', text: tx('已送出認領申請，站長確認後生效。') });
      await load();
    } catch (err) {
      setClaimMsg({ kind: 'err', text: actionErrorText(err, tx('送出失敗')) });
    } finally {
      setClaimBusy(false);
    }
  };

  const handleAdminRevoke = async (claimId: string): Promise<void> => {
    const token = getStoredToken();
    if (!token) return;
    if (!window.confirm(tx('撤銷這筆認領？騎士會解除綁定，對方的調整、練習層、發言會一起清掉。'))) return;
    setReviewBusyId(claimId);
    setAdminMsg(null);
    try {
      await revokeAdminKnightClaim(token, claimId);
      setAdminMsg(tx('已撤銷該筆認領。'));
      await load();
    } catch (err) {
      setAdminMsg(actionErrorText(err, tx('撤銷失敗')));
    } finally {
      setReviewBusyId(null);
    }
  };

  const handleAdminReview = async (claimId: string, decision: 'approved' | 'rejected'): Promise<void> => {
    const token = getStoredToken();
    if (!token) return;
    setReviewBusyId(claimId);
    setAdminMsg(null);
    try {
      await reviewAdminKnightClaim(token, claimId, decision, reviewReasons[claimId]);
      setAdminMsg(decision === 'approved' ? tx('已核准該筆認領申請。') : tx('已退回該筆認領申請。'));
      await load();
    } catch (err) {
      setAdminMsg(actionErrorText(err, tx('審核失敗')));
    } finally {
      setReviewBusyId(null);
    }
  };

  const cardCls = 'space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4';
  const linkCls = 'flex w-full items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-left text-sm text-zinc-100 hover:bg-zinc-800';
  const inputCls = 'w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder-zinc-500 focus:border-amber-400 focus:outline-none';

  const visibleAdminClaims = useMemo(
    () => (adminShowAll ? adminClaims : adminClaims.filter((c) => c.status === 'pending')),
    [adminClaims, adminShowAll],
  );
  const pendingAdminCount = useMemo(
    () => adminClaims.filter((c) => c.status === 'pending').length,
    [adminClaims],
  );

  const knightStyle = data?.knight?.layer1?.style ? knightBlurb(data.knight.layer1.style) : '';
  const myPending = data && !data.knight ? ownPendingClaim(data.claims) : null;

  return (
    <div className="relative z-10 mx-auto max-w-4xl space-y-4 overflow-x-hidden px-3 py-4 text-white sm:px-4" data-testid="my-knight-page">
      {/* 頁首 */}
      <section className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="flex flex-wrap items-center gap-2 text-lg font-bold">
            <Shield size={20} aria-hidden="true" className="text-amber-300" />
            {t('mine.title')}
            {data?.user.isAdmin && (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/50 bg-sky-950/60 px-2 py-0.5 text-[11px] font-semibold text-sky-200">
                <ShieldCheck size={12} aria-hidden="true" />{tx('站長')}
              </span>
            )}
          </h1>
          {!authRequired && (
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white"
            >
              <RefreshCw size={12} aria-hidden="true" className={loading ? 'animate-spin' : ''} />{tx('重新整理')}
            </button>
          )}
        </div>
        <p className="text-xs leading-relaxed text-zinc-300">{t('mine.intro')}</p>
      </section>

      {loading && (
        <LoadingHint label={tx('載入我的騎士資料中…')} className={`${cardCls} flex items-center gap-2 text-sm text-zinc-300`} iconSize={16} iconClassName="text-amber-300" />
      )}

      {error && (
        <LoadError message={error} onRetry={() => void load()} className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3" align="start" />
      )}

      {/* 未登入或訪客 */}
      {!loading && authRequired && (
        <section className={cardCls} data-testid="my-knight-login-required">
          <h2 className="flex items-center gap-2 text-sm font-bold text-amber-200">
            <LogIn size={16} aria-hidden="true" />{t('mine.loginTitle')}
          </h2>
          <p className="text-xs leading-relaxed text-zinc-300">{t('mine.loginBody')}</p>
          <button
            type="button"
            onClick={() => setGameState('settings')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-black hover:bg-amber-300"
            data-testid="my-knight-go-login"
          >
            <LogIn size={15} aria-hidden="true" />{t('mine.loginGo')}
          </button>
        </section>
      )}

      {/* 已登入主內容 */}
      {!loading && !authRequired && data && (
        <>
          {/* 已核准：你的騎士（名字＋一句打法） */}
          {data.knight && (
            <section className={cardCls} data-testid="my-knight-card">
              <h2 className="flex flex-wrap items-center gap-2 break-all text-sm font-bold text-amber-200">
                <KnightAvatar name={data.knight.displayName} size={28} fallback={<Shield size={16} aria-hidden="true" className="flex-shrink-0" />} />
                {data.knight.displayName}
              </h2>
              {knightStyle && <p className="text-xs leading-relaxed text-zinc-300">{knightStyle}</p>}
              <p className="text-xs text-zinc-400">{t('mine.practiceHint')}</p>
            </section>
          )}

          {/* 頭貼與個性化發言（站長 2026-12-09；只有自己的騎士） */}
          {data.knight && <KnightPersonaCard knight={data.knight} rules={data.lineRules} />}

          {/* 用我的練習局訓練我的 AI騎士（預設關；站長 2026-12-03） */}
          {data.knight?.practice && <PracticeTrainCard initial={data.knight.practice} />}

          {/* 讓我的 AI 打 10 局＋我的 AI 打過的局（站長 2026-12-09；沒有騎士時卡片上說明要先認領、訓練） */}
          <MyKnightSelfGames />

          {/* 本人練習局對照：我的 AI 在我自己的練習局每個決策點會怎麼做（站長 2026-12-09；不算進看完門檻） */}
          <MyKnightOwnPractice />

          {/* 1. 帳號 ↔ 玩家 ID 認領 */}
          <section className={cardCls} data-testid="my-knight-claim-section">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-bold text-zinc-100">
                <UserCheck size={16} aria-hidden="true" className="text-amber-300" />{tx('帳號 ↔ 玩家 ID 認領（「這個 ID 是我」）')}
              </h2>
              <span className="text-xs text-zinc-400">{tx`登入帳號：${data.user.displayName}`}</span>
            </div>

            {data.knight ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-700/50 bg-emerald-950/30 px-3 py-2 text-xs">
                <div>
                  {txNode`已綁定玩家 ID：${<strong className="text-emerald-200">{data.knight.playerId}</strong>}`}
                  <span className="ml-2 text-zinc-400">{punct('（')}{data.knight.displayName}{punct('）')}</span>
                </div>
                <StatusBadge status="approved" />
              </div>
            ) : (
              <>
              {myPending && (
                <div
                  role="status"
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-600/60 bg-amber-950/40 px-3 py-2 text-xs text-amber-100"
                  data-testid="my-knight-pending-claim"
                >
                  <Clock size={14} aria-hidden="true" className="text-amber-300" />
                  <span>
                    {txNode`玩家 ID ${<strong className="text-amber-200">{myPending.playerId}</strong>}：${pendingClaimText(myPending, fmtTime)}`}
                  </span>
                </div>
              )}
              <form onSubmit={(e) => void handleClaimSubmit(e)} className="space-y-2.5">
                <p className="text-xs text-zinc-400">
                  {tx('輸入你在牌譜裡使用的玩家 ID（或從下方既有 AI騎士 名冊選取），送出後通常立刻綁到你的帳號（有爭議的由站長確認）。')}
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-zinc-300" htmlFor="claim-player-id">{tx('玩家 ID')}</label>
                    <input
                      id="claim-player-id"
                      list="official-knight-player-ids"
                      value={claimPlayerId}
                      onChange={(e) => setClaimPlayerId(e.target.value)}
                      placeholder={tx('例如：ED、豬羊、小花')}
                      className={inputCls}
                      maxLength={32}
                      required
                    />
                    <datalist id="official-knight-player-ids">
                      {data.officialKnights.map((k) => (
                        <option key={k.id} value={k.playerId}>{k.name}</option>
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-zinc-300" htmlFor="claim-note">{tx('補充說明（選填，僅站長可見）')}</label>
                    <input
                      id="claim-note"
                      value={claimNote}
                      onChange={(e) => setClaimNote(e.target.value)}
                      placeholder={tx('例如：Discord 暱稱或常玩時段，方便站長確認')}
                      className={inputCls}
                      maxLength={200}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={claimBusy || !claimPlayerId.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-1.5 text-xs font-bold text-black hover:bg-amber-300 disabled:opacity-50"
                  data-testid="my-knight-claim-submit"
                >
                  {claimBusy ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <UserCheck size={14} aria-hidden="true" />}
                  {tx('送出「這個 ID 是我」')}
                </button>
                {claimMsg && (
                  <p className={`text-xs ${claimMsg.kind === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {claimMsg.text}
                  </p>
                )}
              </form>
              </>
            )}

            {data.claims.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <p className="text-xs font-semibold text-zinc-400">{tx('我的認領紀錄')}</p>
                <ul className="space-y-1.5">
                  {data.claims.map((c) => (
                    <li
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-zinc-100">{c.playerId}</span>
                          <StatusBadge status={c.status} />
                          <span className="text-zinc-500">{fmtTime(c.createdAt)}</span>
                        </div>
                        {c.note && <p className="text-zinc-400">{tx`說明：${c.note}`}</p>}
                        {c.reviewReason && <p className="text-zinc-300">{tx`站長備註：${c.reviewReason}`}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* 2. 站長審核介面（僅站長可見） */}
          {data.user.isAdmin && (
            <section className="space-y-3 rounded-xl border border-sky-700/50 bg-sky-950/20 p-3 sm:p-4" data-testid="my-knight-admin-panel">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-sm font-bold text-sky-200">
                  <ShieldCheck size={16} aria-hidden="true" />{tx`站長審核介面（待審核 ${pendingAdminCount} 筆）`}
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setGameState('replayQuiz');
                      window.scrollTo({ top: 0 });
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-500/60 bg-amber-950/50 px-2.5 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-900/50"
                    data-testid="my-knight-replay-quiz-link"
                  >
                    <Sparkles size={12} aria-hidden="true" />{tx('站長重玩測驗')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdminShowAll((v) => !v)}
                    className="rounded-md border border-sky-700/60 bg-zinc-900 px-2.5 py-1 text-xs text-sky-200 hover:bg-zinc-800"
                  >
                    {adminShowAll ? tx('只看待審核') : tx`顯示全部 (${adminClaims.length})`}
                  </button>
                </div>
              </div>
              {adminMsg && <p className="text-xs text-emerald-300">{adminMsg}</p>}
              {adminLoading ? (
                <LoadingHint label={tx('讀取認領申請中…')} className="flex items-center gap-2 text-xs text-zinc-400" iconSize={14} />
              ) : visibleAdminClaims.length === 0 ? (
                <p className="text-xs text-zinc-400">{adminShowAll ? tx('目前沒有認領申請。') : tx('目前沒有待審核的認領申請。')}</p>
              ) : (
                <ul className="space-y-2">
                  {visibleAdminClaims.map((c) => (
                    <li
                      key={c.id}
                      className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950/80 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-amber-200">{c.playerId}</span>
                          <span className="text-zinc-300">{tx`申請人：${c.displayName}`}</span>
                          <StatusBadge status={c.status} />
                        </div>
                        <span className="text-zinc-500">{fmtTime(c.createdAt)}</span>
                      </div>
                      {c.note && <p className="text-zinc-300">{tx`申請補充：${c.note}`}</p>}
                      {c.status === 'pending' ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            value={reviewReasons[c.id] ?? ''}
                            onChange={(e) => setReviewReasons((prev) => ({ ...prev, [c.id]: e.target.value }))}
                            placeholder={tx('審核備註（選填）')}
                            aria-label={tx('審核備註（選填）')}
                            className="min-w-[180px] flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-white placeholder-zinc-500"
                            maxLength={200}
                          />
                          <button
                            type="button"
                            disabled={reviewBusyId === c.id}
                            onClick={() => void handleAdminReview(c.id, 'approved')}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-3 py-1 text-xs font-bold text-black hover:bg-emerald-400 disabled:opacity-50"
                          >
                            <Check size={13} aria-hidden="true" />{tx('核准')}
                          </button>
                          <button
                            type="button"
                            disabled={reviewBusyId === c.id}
                            onClick={() => void handleAdminReview(c.id, 'rejected')}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-500/60 bg-rose-950/60 px-3 py-1 text-xs font-bold text-rose-200 hover:bg-rose-900/60 disabled:opacity-50"
                          >
                            <XCircle size={13} aria-hidden="true" />{tx('退回')}
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-zinc-500">
                            {tx`審核時間：${fmtTime(c.reviewedAt)}${c.reviewedBy === 'auto' ? tx('（自動核准）') : ''}${c.reviewReason ? tx`｜備註：${c.reviewReason}` : ''}`}
                          </p>
                          {c.status === 'approved' && (
                            <button
                              type="button"
                              disabled={reviewBusyId === c.id}
                              onClick={() => void handleAdminRevoke(c.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-500/60 bg-rose-950/60 px-2.5 py-0.5 text-xs font-bold text-rose-200 hover:bg-rose-900/60 disabled:opacity-50"
                            >
                              <XCircle size={12} aria-hidden="true" />{tx('撤銷')}
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

        </>
      )}

      <JoinKnightBlock />

      <button type="button" className={linkCls} onClick={() => openAiKnightsTab('practice')} data-testid="my-knight-practice">
        <Bot size={16} aria-hidden="true" className="flex-shrink-0 text-sky-300" />
        <span className="min-w-0 flex-1">{t('mine.practiceGo')}</span>
        <ChevronRight size={16} aria-hidden="true" className="flex-shrink-0 text-zinc-500" />
      </button>
    </div>
  );
}
