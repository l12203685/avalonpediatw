import {
  CHAT_MOOD_ASPECTS,
  CHAT_MOOD_ASPECT_ZH,
  CHAT_MOOD_DIRECTIONS,
  CHAT_MOOD_DIRECTION_ZH,
  CHAT_MOOD_RANGES,
  DEFAULT_CHAT_MOOD,
  describeChatMood,
  type ChatMoodAspect,
  type ChatMoodConfig,
} from '@avalon/shared';

/**
 * 「我的騎士」頁的附加功能「發言狀態影響行為」（站長 2026-11-30）：預設關；開了才顯示參數。
 * `value` undefined = 沒寫（等於關）。
 */
export default function ChatMoodEditor({
  value,
  onChange,
}: {
  value: ChatMoodConfig | undefined;
  onChange: (next: ChatMoodConfig | undefined) => void;
}): JSX.Element {
  const cfg: ChatMoodConfig = value ?? { ...DEFAULT_CHAT_MOOD, aspects: [...DEFAULT_CHAT_MOOD.aspects] };
  const set = (patch: Partial<ChatMoodConfig>): void => onChange({ ...cfg, ...patch });
  const toggleAspect = (a: ChatMoodAspect): void => {
    const has = cfg.aspects.includes(a);
    set({ aspects: has ? cfg.aspects.filter((x) => x !== a) : CHAT_MOOD_ASPECTS.filter((x) => x === a || cfg.aspects.includes(x)) });
  };
  const line = describeChatMood(cfg);
  const slider = (key: 'sensitivity' | 'threshold' | 'recovery' | 'risk', label: string, hint: string, step: number): JSX.Element => (
    <label className="block space-y-0.5">
      <span className="flex items-center justify-between gap-2 text-zinc-200">
        <span>{label}</span>
        <span className="font-bold tabular-nums text-amber-200">{cfg[key]}</span>
      </span>
      <input
        type="range"
        min={CHAT_MOOD_RANGES[key].min}
        max={CHAT_MOOD_RANGES[key].max}
        step={step}
        value={cfg[key]}
        onChange={(e) => set({ [key]: Number(e.target.value) } as Partial<ChatMoodConfig>)}
        className="w-full accent-amber-400"
        data-testid={`chat-mood-${key}`}
      />
      <span className="block text-[11px] text-zinc-500">{hint}</span>
    </label>
  );
  return (
    <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950/60 p-2.5 text-xs" data-testid="chat-mood-editor">
      <label className="flex cursor-pointer items-center gap-2 font-semibold text-zinc-200">
        <input
          type="checkbox"
          checked={cfg.enabled}
          onChange={(e) => (e.target.checked ? set({ enabled: true }) : onChange(value ? { ...cfg, enabled: false } : undefined))}
          className="accent-amber-400"
          data-testid="chat-mood-enabled"
        />
        附加功能：發言狀態影響行為（選填，預設關）
      </label>
      <p className="text-[11px] leading-relaxed text-zinc-400">
        有些人被罵、被誇會影響打法，有些人完全不會。開了之後，你的騎士在練習台和房間裡會讀聊天室裡對它的話（點它的「N家」、名字，
        或桌上只有它一個 AI 時說「AI」），心情會影響它這一局怎麼打。藍方任務一定出成功、湖中照實說這類硬規則不會變；擂台沒有聊天，不受影響。
      </p>
      {cfg.enabled && (
        <div className="space-y-2.5 pt-1">
          <div className="space-y-1">
            <p className="text-zinc-200">被罵／被誇之後</p>
            <div className="flex flex-wrap gap-2">
              {CHAT_MOOD_DIRECTIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => set({ direction: d })}
                  className={`rounded-md px-2.5 py-1 text-xs ${
                    cfg.direction === d ? 'bg-amber-400 font-semibold text-black' : 'border border-zinc-700 bg-zinc-900 text-zinc-300'
                  }`}
                >
                  {CHAT_MOOD_DIRECTION_ZH[d]}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1">
            <p className="text-zinc-200">影響哪些地方（可多選）</p>
            <div className="flex flex-wrap gap-2">
              {CHAT_MOOD_ASPECTS.map((a) => {
                const checked = cfg.aspects.includes(a);
                return (
                  <label
                    key={a}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 ${
                      checked ? 'border-amber-400/60 bg-amber-950/40 text-amber-200' : 'border-zinc-700 bg-zinc-900 text-zinc-300'
                    }`}
                  >
                    <input type="checkbox" checked={checked} onChange={() => toggleAspect(a)} className="accent-amber-400" />
                    {CHAT_MOOD_ASPECT_ZH[a]}
                  </label>
                );
              })}
            </div>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {slider('sensitivity', '敏感度', '0 = 完全不受影響，2 = 很容易受影響', 0.1)}
            {slider('threshold', '抗壓門檻（句）', '累積幾句針對它的話才開始受影響；0 = 一句就有感', 0.5)}
            {slider('recovery', '恢復速度', '每進到下一個任務，心情退回平常的比例；1 = 每局重新開始', 0.05)}
            {cfg.aspects.includes('risk') && slider('risk', '心情亂時的冒險程度', '正 = 變得比較敢（多投贊成、紅方早出失敗），負 = 變得比較縮', 0.1)}
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-zinc-300">
            <input
              type="checkbox"
              checked={cfg.chatReaction}
              onChange={(e) => set({ chatReaction: e.target.checked })}
              className="accent-amber-400"
            />
            心情變了在聊天室回一句短的（「嗚…」「好！」；一個任務最多一次）
          </label>
          {line && <p className="rounded-md bg-black/30 px-2 py-1.5 text-[11px] text-amber-100" data-testid="chat-mood-line">{line}</p>}
        </div>
      )}
    </div>
  );
}
