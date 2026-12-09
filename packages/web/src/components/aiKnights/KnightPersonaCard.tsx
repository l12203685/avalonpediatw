import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, MessageSquare, Trash2 } from 'lucide-react';
import { getStoredToken } from '../../services/socket';
import {
  removeKnightAvatar,
  saveKnightLines,
  uploadKnightAvatar,
  type KnightLineRules,
  type KnightLineSlot,
  type KnightLinesPayload,
  type MyKnightData,
} from '../../services/myKnight';
import { fileToAvatarJpegBase64, refreshKnightAvatars } from '../../services/knightAvatars';
import { AVATAR_ACCEPT_TYPES, AVATAR_SIZE } from '../../utils/knightAvatar';
import { avatarImageUrl } from '../../utils/knightAvatar';
import KnightAvatar from './KnightAvatar';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

const DEFAULT_RULES: KnightLineRules = {
  slots: [
    { id: 'greet', label: '入場打招呼' },
    { id: 'questSuccess', label: '我在隊上、任務成功' },
    { id: 'questFail', label: '我在隊上、任務失敗' },
    { id: 'win', label: '整局結束、我這邊贏了' },
    { id: 'lose', label: '整局結束、我這邊輸了' },
  ],
  perSlotMax: 3,
  maxChars: 40,
  avatarSize: AVATAR_SIZE,
};

type Draft = Record<KnightLineSlot, string[]>;

function toDraft(lines: KnightLinesPayload | undefined, rules: KnightLineRules): Draft {
  const d = {} as Draft;
  for (const s of rules.slots) {
    const list = lines?.[s.id] ?? [];
    d[s.id] = Array.from({ length: rules.perSlotMax }, (_, i) => list[i] ?? '');
  }
  return d;
}

function fromDraft(d: Draft): KnightLinesPayload {
  const out: KnightLinesPayload = {};
  for (const [slot, list] of Object.entries(d) as Array<[KnightLineSlot, string[]]>) {
    const kept = list.map((x) => x.trim()).filter(Boolean);
    if (kept.length > 0) out[slot] = kept;
  }
  return out;
}

/**
 * 我的騎士頁：頭貼與發言（站長 2026-12-09；只有自己的騎士）。
 * 頭貼：選 png／jpg／webp（≤ 1 MB），瀏覽器裁成正方形縮成 128×128 再上傳，伺服器再驗一次、去掉 EXIF。
 * 發言：五個固定時機各 0–3 句、每句最多 40 字；不寫就不說話。伺服器擋網址、聯絡方式、角色與陣營字眼、罵人字詞。
 */
export default function KnightPersonaCard({ knight, rules: rulesIn, onChanged }: {
  knight: MyKnightData;
  rules?: KnightLineRules;
  onChanged?: () => void;
}): JSX.Element {
  const rules = rulesIn ?? DEFAULT_RULES;
  const [draft, setDraft] = useState<Draft>(() => toDraft(knight.lines, rules));
  const [avatarV, setAvatarV] = useState<string | null>(knight.avatar?.v ?? null);
  const [busy, setBusy] = useState<'avatar' | 'lines' | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setAvatarV(knight.avatar?.v ?? null); }, [knight.avatar?.v]);

  const inputCls = 'w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm text-white placeholder-zinc-500 focus:border-amber-400 focus:outline-none';

  const pickFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const token = getStoredToken();
    if (!token) return;
    setBusy('avatar');
    setMsg(null);
    try {
      const b64 = await fileToAvatarJpegBase64(file);
      const res = await uploadKnightAvatar(token, b64);
      setAvatarV(res.avatar.v);
      await refreshKnightAvatars();
      setMsg({ kind: 'ok', text: '頭貼已更新。' });
      onChanged?.();
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : '頭貼沒有上傳成功' });
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const removeAvatar = async (): Promise<void> => {
    const token = getStoredToken();
    if (!token) return;
    setBusy('avatar');
    setMsg(null);
    try {
      await removeKnightAvatar(token);
      setAvatarV(null);
      await refreshKnightAvatars();
      setMsg({ kind: 'ok', text: '頭貼已移除。' });
      onChanged?.();
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : '沒有移除成功' });
    } finally {
      setBusy(null);
    }
  };

  const saveLines = async (): Promise<void> => {
    const token = getStoredToken();
    if (!token) return;
    setBusy('lines');
    setMsg(null);
    try {
      const res = await saveKnightLines(token, fromDraft(draft));
      setDraft(toDraft(res.lines, rules));
      setMsg({ kind: 'ok', text: Object.keys(res.lines).length > 0 ? '發言已儲存。' : '發言已清空，你的騎士會像以前一樣不說話。' });
      onChanged?.();
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : '沒有儲存成功' });
    } finally {
      setBusy(null);
    }
  };

  const setLine = (slot: KnightLineSlot, i: number, value: string): void => {
    setDraft((d) => ({ ...d, [slot]: d[slot].map((x, j) => (j === i ? value : x)) }));
  };

  return (
    <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4" data-testid="knight-persona-card">
      <h2 className="flex items-center gap-1.5 text-sm font-bold text-amber-200">
        <MessageSquare size={16} aria-hidden="true" />頭貼與發言（只有你自己的騎士）
      </h2>

      {/* 頭貼 */}
      <div className="space-y-2">
        <p className="text-xs font-semibold text-zinc-300">頭貼</p>
        <div className="flex flex-wrap items-center gap-3">
          {avatarV ? (
            <img
              src={avatarImageUrl(SERVER_URL, knight.playerId, avatarV)}
              alt="目前的頭貼"
              width={64}
              height={64}
              className="h-16 w-16 rounded-full border border-zinc-600 object-cover"
              data-testid="knight-persona-avatar"
            />
          ) : (
            <KnightAvatar
              name={knight.displayName}
              size={64}
              fallback={<span className="flex h-16 w-16 items-center justify-center rounded-full border border-dashed border-zinc-600 text-[11px] text-zinc-500">未設定</span>}
            />
          )}
          <div className="space-y-1.5">
            <input
              ref={fileRef}
              type="file"
              accept={AVATAR_ACCEPT_TYPES.join(',')}
              className="hidden"
              data-testid="knight-persona-file"
              onChange={(e) => void pickFile(e.target.files?.[0])}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-black hover:bg-amber-300 disabled:opacity-50"
              >
                {busy === 'avatar' ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <ImagePlus size={14} aria-hidden="true" />}
                {avatarV ? '換一張' : '上傳頭貼'}
              </button>
              {avatarV && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void removeAvatar()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                >
                  <Trash2 size={14} aria-hidden="true" />移除
                </button>
              )}
            </div>
            <p className="text-[11px] leading-relaxed text-zinc-400">
              png、jpg、webp，1 MB 以下。會自動置中裁成正方形、縮成 {rules.avatarSize}×{rules.avatarSize}，並去掉照片裡的拍攝資訊（EXIF）。
              請用適合所有人看的圖；站長可以移除不適當的頭貼。
            </p>
          </div>
        </div>
      </div>

      {/* 發言 */}
      <div className="space-y-2">
        <p className="text-xs font-semibold text-zinc-300">發言（每個時機 0 到 {rules.perSlotMax} 句，每句最多 {rules.maxChars} 字）</p>
        <p className="text-[11px] leading-relaxed text-zinc-400">
          對局中到了那個時機，會從你寫的句子裡隨機挑一句說；同一局同一個時機最多說一次。沒寫就不說話。
          為了不洩漏身分，不能提到角色、陣營、刺殺或座位號，也不能放網址、聯絡方式或罵人的字。
          任務成功／失敗只看結果，好人壞人都說一樣的話；贏了／輸了要等整局結束才會說。
        </p>
        <div className="space-y-3">
          {rules.slots.map((slot) => (
            <fieldset key={slot.id} className="space-y-1.5" data-testid={`knight-lines-${slot.id}`}>
              <legend className="text-xs text-zinc-200">{slot.label}</legend>
              {draft[slot.id].map((value, i) => (
                <input
                  key={i}
                  value={value}
                  onChange={(e) => setLine(slot.id, i, e.target.value)}
                  maxLength={rules.maxChars}
                  placeholder={i === 0 ? '不寫就不說話' : '再一句（選填）'}
                  aria-label={`${slot.label} 第 ${i + 1} 句`}
                  className={inputCls}
                />
              ))}
            </fieldset>
          ))}
        </div>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void saveLines()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-1.5 text-xs font-bold text-black hover:bg-amber-300 disabled:opacity-50"
          data-testid="knight-lines-save"
        >
          {busy === 'lines' && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}儲存發言
        </button>
      </div>

      {msg && <p className={`text-xs ${msg.kind === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`} role="status">{msg.text}</p>}
    </section>
  );
}
