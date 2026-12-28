import { useState, useEffect, useMemo } from 'react';
import { ArrowLeft, Loader, Sparkles, Search, Send, CheckCircle2, XCircle, Clock } from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import {
  fetchAutoMatchCandidates,
  searchManualRecords,
  submitClaim,
  fetchMyClaims,
  ClaimableRecord,
  ClaimRequestApi,
} from '../services/api';
import { getStoredToken } from '../services/socket';
import HelpLink from '../components/HelpLink';
import { LoadingHint, LoadError } from '../components/LoadState';
import { actionErrorText, loadErrorText } from '../utils/loadError';
import { tx, txLocale } from '../i18n/tx';
import { txNode } from '../hooks/txNode';

const ROLE_LABELS: Record<string, string> = {
  get merlin() { return tx('梅林'); },
  get percival() { return tx('派西維爾'); },
  get loyal() { return tx('忠臣'); },
  get assassin() { return tx('刺客'); },
  get morgana() { return tx('莫甘娜'); },
  get mordred() { return tx('莫德雷德'); },
  get oberon() { return tx('奧伯倫'); },
  get minion() { return tx('爪牙'); },
};

function formatDate(ts: number): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString(txLocale() === 'en' ? 'en' : 'zh-TW', { year: 'numeric', month: 'short', day: 'numeric' });
}

function roleLabel(role: string | null): string {
  if (!role) return tx('未知');
  return ROLE_LABELS[role] ?? role;
}

function statusPill(status: ClaimRequestApi['status']): { label: string; className: string; Icon: typeof Clock } {
  if (status === 'approved') return { label: tx('已核准'), className: 'bg-blue-900/60 text-blue-300 border-blue-600/50', Icon: CheckCircle2 };
  if (status === 'rejected') return { label: tx('已否決'), className: 'bg-red-900/60 text-red-300 border-red-600/50', Icon: XCircle };
  return { label: tx('審核中'), className: 'bg-yellow-900/60 text-yellow-300 border-yellow-600/50', Icon: Clock };
}

interface RecordRowProps {
  record: ClaimableRecord;
  checked: boolean;
  onToggle: () => void;
}

function RecordRow({ record, checked, onToggle }: RecordRowProps): JSX.Element {
  const teamColor = record.team === 'evil'
    ? 'text-red-300'
    : record.team === 'good'
      ? 'text-blue-300'
      : 'text-gray-400';
  const wonLabel = record.won ? tx('勝') : tx('敗');
  const wonColor = record.won ? 'bg-blue-900/60 text-blue-300' : 'bg-red-900/60 text-red-300';
  return (
    <label className={`flex items-center gap-3 py-2 px-3 border-b border-gray-700/50 last:border-0 cursor-pointer hover:bg-avalon-card/80 transition-colors ${
      checked ? 'bg-blue-900/20' : ''
    }`}>
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        className="w-4 h-4 accent-blue-500 flex-shrink-0"
      />
      <div className={`w-10 text-center text-xs font-bold py-0.5 rounded ${wonColor}`}>{wonLabel}</div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className={`text-sm font-semibold ${teamColor} truncate`}>{roleLabel(record.role)}</span>
          <span className="text-xs text-gray-500">{tx`${record.playerCount}人局`}</span>
          {record.matchScore !== undefined && (
            <span className="text-xs px-1.5 py-0.5 bg-amber-900/40 border border-amber-700/50 text-amber-300 rounded-full">
              {tx`相似度 ${record.matchScore.toFixed(0)}%`}
            </span>
          )}
        </div>
        <div className="text-xs text-gray-500 mt-0.5 truncate">
          {txNode`當時暱稱：${<span className="text-gray-300">{record.displayName}</span>}`}
        </div>
      </div>
      <div className="text-xs text-gray-500 w-20 text-right flex-shrink-0">{formatDate(record.createdAt)}</div>
    </label>
  );
}

export default function ClaimsNewPage(): JSX.Element {
  const { setGameState, addToast, currentPlayer } = useGameStore();

  const [autoRecords, setAutoRecords] = useState<ClaimableRecord[]>([]);
  const [autoLoading, setAutoLoading] = useState(true);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [autoReload, setAutoReload] = useState(0);

  const [manualQuery, setManualQuery] = useState('');
  const [manualRecords, setManualRecords] = useState<ClaimableRecord[]>([]);
  const [manualLoading, setManualLoading] = useState(false);
  const [manualSince, setManualSince] = useState('');
  const [manualUntil, setManualUntil] = useState('');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [evidenceNote, setEvidenceNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [myClaims, setMyClaims] = useState<ClaimRequestApi[]>([]);
  const [myClaimsLoading, setMyClaimsLoading] = useState(true);
  const [myClaimsError, setMyClaimsError] = useState<string | null>(null);
  const [myClaimsReload, setMyClaimsReload] = useState(0);

  const token = getStoredToken();

  // Build a unified map of records seen so we can display selection regardless
  // of which section (auto / manual) the record came from.
  const recordPool = useMemo(() => {
    const map = new Map<string, ClaimableRecord>();
    for (const r of autoRecords) map.set(r.recordId, r);
    for (const r of manualRecords) map.set(r.recordId, r);
    return map;
  }, [autoRecords, manualRecords]);

  useEffect(() => {
    if (!token) { setAutoLoading(false); return undefined; }
    let cancelled = false;
    setAutoLoading(true);
    setAutoError(null);
    fetchAutoMatchCandidates(token)
      .then(records => { if (!cancelled) setAutoRecords(records); })
      .catch((err: unknown) => { if (!cancelled) setAutoError(loadErrorText(err)); })
      .finally(() => { if (!cancelled) setAutoLoading(false); });
    return (): void => { cancelled = true; };
  }, [token, autoReload]);

  useEffect(() => {
    if (!token) { setMyClaimsLoading(false); return undefined; }
    let cancelled = false;
    setMyClaimsLoading(true);
    setMyClaimsError(null);
    fetchMyClaims(token)
      .then(list => { if (!cancelled) setMyClaims(list); })
      .catch((err: unknown) => { if (!cancelled) setMyClaimsError(loadErrorText(err)); })
      .finally(() => { if (!cancelled) setMyClaimsLoading(false); });
    return (): void => { cancelled = true; };
  }, [token, myClaimsReload]);

  const refreshMyClaims = async (): Promise<void> => {
    if (!token) return;
    try {
      const data = await fetchMyClaims(token);
      setMyClaims(data);
      setMyClaimsError(null);
    } catch {
      // ignore
    }
  };

  const handleManualSearch = async (): Promise<void> => {
    if (!token) return;
    const q = manualQuery.trim();
    if (!q) {
      addToast(tx('請輸入舊暱稱'), 'info');
      return;
    }
    setManualLoading(true);
    try {
      const since = manualSince ? new Date(manualSince).getTime() : undefined;
      const until = manualUntil ? new Date(manualUntil).getTime() + 86_399_000 : undefined;
      const records = await searchManualRecords(token, { oldNickname: q, since, until });
      setManualRecords(records);
      if (records.length === 0) {
        addToast(tx('找不到匹配的戰績'), 'info');
      }
    } catch (err) {
      const msg = actionErrorText(err, tx('搜尋失敗'));
      addToast(msg, 'error');
    } finally {
      setManualLoading(false);
    }
  };

  const toggle = (id: string): void => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllAuto = (): void => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      const allSelected = autoRecords.every(r => next.has(r.recordId));
      if (allSelected) {
        for (const r of autoRecords) next.delete(r.recordId);
      } else {
        for (const r of autoRecords) next.add(r.recordId);
      }
      return next;
    });
  };

  const selectedRecords = useMemo(() => {
    return Array.from(selectedIds)
      .map(id => recordPool.get(id))
      .filter((r): r is ClaimableRecord => r !== undefined);
  }, [selectedIds, recordPool]);

  const handleSubmit = async (): Promise<void> => {
    if (!token) {
      addToast(tx('請先登入'), 'error');
      return;
    }
    if (selectedIds.size === 0) {
      addToast(tx('請至少勾選一場戰績'), 'info');
      return;
    }
    setSubmitting(true);
    try {
      const autoIds = new Set(autoRecords.map(r => r.recordId));
      const allAuto = Array.from(selectedIds).every(id => autoIds.has(id));
      await submitClaim(token, {
        targetRecordIds: Array.from(selectedIds),
        evidenceNote,
        autoMatched: allAuto,
      });
      addToast(tx('申請已送出，等待審核'), 'success');
      setSelectedIds(new Set());
      setEvidenceNote('');
      await refreshMyClaims();
    } catch (err) {
      const msg = actionErrorText(err, tx('送出失敗'));
      addToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const autoAllSelected = autoRecords.length > 0 && autoRecords.every(r => selectedIds.has(r.recordId));

  return (
    <div className="min-h-screen p-4">
      <div className="max-w-2xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setGameState('profile')}
            className="p-2 rounded-lg text-gray-400 hover:text-white hover:bg-avalon-card/50 transition-all"
          >
            <ArrowLeft size={20} />
          </button>
          <div>
            <h1 className="text-2xl font-black text-white">{tx('申請綁定舊戰績')}</h1>
            <p className="text-xs text-gray-500 mt-0.5">
              {currentPlayer?.name ? tx`把這個網站以前的對局算到你的帳號（${currentPlayer.name}）` : tx('把這個網站以前的對局算到你的帳號')} <HelpLink anchor="help-claims" text={tx('三種認領差在哪？')} />
            </p>
          </div>
        </div>

        {/* Status card — my recent claims */}
        <section className="bg-avalon-card/40 border border-gray-700 rounded-xl p-4">
          <h2 className="text-sm font-bold text-gray-300 mb-3 flex items-center gap-2">
            <Clock size={16} /> {tx('我的申請狀態')}
          </h2>
          {myClaimsLoading ? (
            <LoadingHint className="flex items-center justify-center gap-2 py-4 text-sm text-gray-400" iconClassName="text-blue-400" />
          ) : myClaimsError ? (
            <LoadError message={myClaimsError} onRetry={() => setMyClaimsReload(n => n + 1)} className="py-2" />
          ) : myClaims.length === 0 ? (
            <p className="text-sm text-gray-500 text-center py-2">{tx('尚無申請記錄')}</p>
          ) : (
            <div className="space-y-2">
              {myClaims.slice(0, 10).map(claim => {
                const pill = statusPill(claim.status);
                const Icon = pill.Icon;
                return (
                  <div key={claim.id} className="flex items-start gap-3 p-3 bg-gray-800/40 border border-gray-700 rounded-lg">
                    <div className={`text-xs px-2 py-1 rounded-full border flex items-center gap-1 ${pill.className} flex-shrink-0`}>
                      <Icon size={12} />
                      {pill.label}
                    </div>
                    <div className="flex-1 min-w-0 text-xs text-gray-400">
                      <p>
                        {tx`送出於 ${formatDate(claim.submittedAt)} · 申請 ${claim.targetRecordIds.length} 場`}
                        {claim.status === 'approved' && claim.approvedRecordIds && (
                          <> · {txNode`核准 ${<span className="text-blue-400 font-semibold">{claim.approvedRecordIds.length}</span>} 場`}</>
                        )}
                      </p>
                      {claim.status === 'rejected' && claim.rejectReason && (
                        <p className="text-red-300 mt-1">{tx`否決理由：${claim.rejectReason}`}</p>
                      )}
                      {claim.evidenceNote && (
                        <p className="text-gray-500 mt-1 truncate">{tx`備註：${claim.evidenceNote}`}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Auto-match */}
        <section className="bg-avalon-card/40 border border-gray-700 rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-gray-300 flex items-center gap-2">
              <Sparkles size={16} className="text-amber-400" /> {tx('系統自動比對')}
            </h2>
            {autoRecords.length > 0 && (
              <button
                onClick={toggleAllAuto}
                className="text-xs text-blue-400 hover:text-blue-300"
              >
                {autoAllSelected ? tx('取消全選') : tx('全選')}
              </button>
            )}
          </div>
          {autoLoading ? (
            <LoadingHint className="flex items-center justify-center gap-2 py-8 text-sm text-gray-400" iconSize={24} iconClassName="text-blue-400" />
          ) : autoError ? (
            <LoadError message={autoError} onRetry={() => setAutoReload(n => n + 1)} className="py-6" />
          ) : autoRecords.length === 0 ? (
            <p className="text-sm text-gray-500 text-center py-6">
              {tx('系統未找到像是你的舊戰績 — 你可以用下方手動搜尋。')}
            </p>
          ) : (
            <>
              <p className="text-xs text-gray-500 mb-2">{tx`系統根據你的暱稱比對，找到 ${autoRecords.length} 場可能是你的戰績：`}</p>
              <div className="bg-gray-900/30 rounded-lg max-h-96 overflow-y-auto">
                {autoRecords.map(r => (
                  <RecordRow
                    key={r.recordId}
                    record={r}
                    checked={selectedIds.has(r.recordId)}
                    onToggle={() => toggle(r.recordId)}
                  />
                ))}
              </div>
            </>
          )}
        </section>

        {/* Manual search */}
        <section className="bg-avalon-card/40 border border-gray-700 rounded-xl p-4">
          <h2 className="text-sm font-bold text-gray-300 mb-3 flex items-center gap-2">
            <Search size={16} className="text-blue-400" /> {tx('手動搜尋（輸入舊暱稱）')}
          </h2>
          <div className="space-y-2">
            <input
              type="text"
              value={manualQuery}
              onChange={e => setManualQuery(e.target.value)}
              placeholder={tx('舊暱稱 / 遊戲內名稱')}
              className="w-full bg-gray-800 border border-gray-700 focus:border-blue-500 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-500 outline-none"
              onKeyDown={e => { if (e.key === 'Enter') void handleManualSearch(); }}
            />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs text-gray-500 block mb-1">{tx('起始日期（選填）')}</label>
                <input
                  type="date"
                  value={manualSince}
                  onChange={e => setManualSince(e.target.value)}
                  className="w-full bg-gray-800 border border-gray-700 focus:border-blue-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
                />
              </div>
              <div>
                <label className="text-xs text-gray-500 block mb-1">{tx('結束日期（選填）')}</label>
                <input
                  type="date"
                  value={manualUntil}
                  onChange={e => setManualUntil(e.target.value)}
                  className="w-full bg-gray-800 border border-gray-700 focus:border-blue-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
                />
              </div>
            </div>
            <button
              onClick={() => void handleManualSearch()}
              disabled={manualLoading}
              className="w-full bg-blue-700 hover:bg-blue-600 disabled:bg-gray-700 disabled:cursor-not-allowed text-white text-sm font-semibold py-2 rounded-lg transition-colors flex items-center justify-center gap-2"
            >
              {manualLoading ? <Loader size={16} className="animate-spin" /> : <Search size={16} />}
              {tx('搜尋')}
            </button>
          </div>
          {manualRecords.length > 0 && (
            <div className="mt-3">
              <p className="text-xs text-gray-500 mb-2">{tx`找到 ${manualRecords.length} 場相似戰績：`}</p>
              <div className="bg-gray-900/30 rounded-lg max-h-96 overflow-y-auto">
                {manualRecords.map(r => (
                  <RecordRow
                    key={r.recordId}
                    record={r}
                    checked={selectedIds.has(r.recordId)}
                    onToggle={() => toggle(r.recordId)}
                  />
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Evidence note + submit */}
        {selectedIds.size > 0 && (
          <section className="bg-avalon-card/60 border border-blue-700/60 rounded-xl p-4 space-y-3 sticky bottom-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">
                {txNode`已選 ${<span className="text-blue-400">{selectedIds.size}</span>} 場`}
              </h2>
              <button
                onClick={() => setSelectedIds(new Set())}
                className="text-xs text-gray-400 hover:text-white"
              >
                {tx('清空選擇')}
              </button>
            </div>
            <div className="text-xs text-gray-400 max-h-24 overflow-y-auto space-y-0.5">
              {selectedRecords.slice(0, 5).map(r => (
                <p key={r.recordId} className="truncate">
                  {r.won
                    ? tx`• ${formatDate(r.createdAt)} ${roleLabel(r.role)} 勝（${r.displayName}）`
                    : tx`• ${formatDate(r.createdAt)} ${roleLabel(r.role)} 敗（${r.displayName}）`}
                </p>
              ))}
              {selectedRecords.length > 5 && <p>{tx`… 另外 ${selectedRecords.length - 5} 場`}</p>}
            </div>
            <textarea
              value={evidenceNote}
              onChange={e => setEvidenceNote(e.target.value)}
              placeholder={tx('備註給站長（例：我就是 XXX 當年的號，5/12 那場跟阿 X 一起玩）')}
              className="w-full bg-gray-800 border border-gray-700 focus:border-blue-500 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-500 outline-none resize-none"
              rows={3}
              maxLength={2000}
            />
            <button
              onClick={() => void handleSubmit()}
              disabled={submitting}
              className="w-full bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 disabled:from-gray-700 disabled:to-gray-700 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-lg transition-colors flex items-center justify-center gap-2"
            >
              {submitting ? <Loader size={16} className="animate-spin" /> : <Send size={16} />}
              {tx('送出申請')}
            </button>
          </section>
        )}
      </div>
    </div>
  );
}
