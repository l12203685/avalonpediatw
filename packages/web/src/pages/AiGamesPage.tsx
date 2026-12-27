import { useEffect, useState } from 'react';
import { ArrowLeft, Bot, ChevronRight } from 'lucide-react';
import AiGameReviewPanel from '../components/aiGames/AiGameReviewPanel';
import SeatFillerCard from '../components/aiGames/SeatFillerCard';
import { closeAiGame, openAiGame, useOpenAiGame } from '../components/aiGames/aiGamesLink';
import { aiGamesErrorText, fetchAiGame, fetchAiGames } from '../services/aiGames';
import { parseAiGameName, type AiGameListItem, type AiGameTrace } from '../utils/aiGames';
import HelpLink from '../components/HelpLink';
import { LoadingHint, LoadError } from '../components/LoadState';
import { txNode } from '../hooks/txNode';
import { tx } from '../i18n/tx';

/**
 * 百科AI 對局（Edward 2026-11-05：「剛剛玩的那場模擬局有紀錄嗎? 我想對百科AI的一些行動跟投票作回饋 像這樣回饋的功能可不可以寫在網站上
 * 或是只要有百科AI參與的牌局就自動記錄在網站&DC上 我們可以直接針對AI的動作作反饋?」）。
 *
 * 百科AI 在遊玩頁打的每一局，打完後自動貼到 DC 論壇 #牌譜紀錄與覆盤（一局一篇，2026-11-09 起；舊的 #百科問題回報 已刪除）；這頁從伺服器讀那些貼文：
 * 清單 → 點一局 → 回顧（每個百科AI 決定附理由，每一步可以按「這步怪怪的」，回饋貼成那篇 DC 討論串的回覆）。不用登入。
 * 網址：#ai-games（清單）、#ai-games=<DC 討論串 id>（直接打開那一局；DC 貼文最後一則附這個網址）。
 * 清單上面是「叫百科AI 補位」表單（components/aiGames/SeatFillerCard.tsx；#seat-filler 也開這頁）。
 */

/** DC 論壇 #牌譜紀錄與覆盤。 */
const PAIPU_FORUM_URL = 'https://discord.com/channels/1132682489840812113/1132683080134578276';

type ListState = { state: 'loading' } | { state: 'ready'; games: AiGameListItem[]; stale: boolean } | { state: 'failed'; error: string };
type GameState = { state: 'loading' } | { state: 'ready'; trace: AiGameTrace; url: string } | { state: 'failed'; error: string };

export default function AiGamesPage(): JSX.Element {
  const openId = useOpenAiGame();
  // 直接從連結打開一局時先不讀清單，回到清單才讀
  const [listSeen, setListSeen] = useState(!openId);
  if (!openId && !listSeen) setListSeen(true);
  return (
    <div className="relative z-10 mx-auto max-w-4xl px-3 py-4 sm:px-4 text-white">
      {/* 看一局的時候清單只是藏起來：關掉就回到原本那份，不會整個清空重讀 */}
      {listSeen && <div hidden={openId !== null}><ListView visible={openId === null} /></div>}
      {/* key：換一局時狀態重來 */}
      {openId && <GameView key={openId} id={openId} />}
    </div>
  );
}

function ListView({ visible }: { visible: boolean }): JSX.Element {
  const [list, setList] = useState<ListState>({ state: 'loading' });
  const [reload, setReload] = useState(0);
  // 從一局回來時在背景更新：讀到新的才換，讀不到就留著手上那份
  useEffect(() => {
    if (!visible) return undefined;
    let cancelled = false;
    fetchAiGames()
      .then((r) => { if (!cancelled) setList({ state: 'ready', games: r.games, stale: r.stale }); })
      .catch((err: unknown) => { if (!cancelled) setList((cur) => (cur.state === 'ready' ? cur : { state: 'failed', error: aiGamesErrorText(err) })); });
    return (): void => { cancelled = true; };
  }, [reload, visible]);

  return (
    <div className="space-y-3">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-lg font-bold"><Bot size={20} className="text-amber-300" />{tx('AI騎士 對局')}</h1>
        <p className="text-xs leading-relaxed text-zinc-300">
          {txNode`AI騎士 打過的局（也同步到 DC${
            <a href={PAIPU_FORUM_URL} target="_blank" rel="noopener noreferrer" className="mx-1 text-emerald-300 underline underline-offset-2">{/* 不翻：DC 頻道的名字 */ '#牌譜紀錄與覆盤'}</a>
          }）。點一局看理由，覺得怪就按「這步怪怪的」。`} <HelpLink anchor="help-ai-games" />
        </p>
      </header>
      {/* 叫百科AI 補位（站長 2026-11-19：不在 LINE／DC 群組的人也能叫） */}
      <SeatFillerCard />
      {list.state === 'loading' && (
        <LoadingHint label={tx('讀取中…')} className="inline-flex items-center gap-2 py-8 text-sm text-zinc-300" iconSize={16} />
      )}
      {list.state === 'failed' && (
        <LoadError message={list.error} onRetry={() => { setList({ state: 'loading' }); setReload((n) => n + 1); }} className="py-6" align="start" />
      )}
      {list.state === 'ready' && (
        <>
          {list.stale && <p className="text-[11px] text-amber-300/90">{tx('DC 暫時讀不到，顯示的是稍早的清單')}</p>}
          {list.games.length === 0 ? (
            <p className="py-8 text-center text-sm text-zinc-400">{tx('還沒有AI騎士 對局')}</p>
          ) : (
            <ul data-testid="ai-games-list" className="divide-y divide-zinc-800 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/70">
              {list.games.map((g) => {
                const { when, where } = parseAiGameName(g.name);
                return (
                  <li key={g.id}>
                    <button
                      type="button"
                      onClick={() => { openAiGame(g.id); window.scrollTo({ top: 0 }); }}
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-zinc-800/70"
                    >
                      <span className="w-[7.5rem] flex-shrink-0 font-mono text-[12px] text-zinc-400">{when || g.createdAt.slice(0, 10)}</span>
                      <span className="min-w-0 flex-1 truncate text-sm text-zinc-100">{where || g.name}</span>
                      <ChevronRight size={16} className="flex-shrink-0 text-zinc-500" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function GameView({ id }: { id: string }): JSX.Element {
  const [game, setGame] = useState<GameState>({ state: 'loading' });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchAiGame(id)
      .then((r) => { if (!cancelled) setGame({ state: 'ready', trace: r.trace, url: r.thread.url }); })
      .catch((err: unknown) => { if (!cancelled) setGame({ state: 'failed', error: aiGamesErrorText(err) }); });
    return (): void => { cancelled = true; };
  }, [id, reload]);

  return (
    <div className="space-y-3">
      <button type="button" onClick={closeAiGame} className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-800">
        <ArrowLeft size={14} />{tx('AI騎士 對局清單')}
      </button>
      {game.state === 'loading' && (
        <LoadingHint label={tx('讀取中…')} className="inline-flex items-center gap-2 py-8 text-sm text-zinc-300" iconSize={16} />
      )}
      {game.state === 'failed' && (
        <LoadError message={game.error} onRetry={() => { setGame({ state: 'loading' }); setReload((n) => n + 1); }} className="py-6" align="start" />
      )}
      {game.state === 'ready' && <AiGameReviewPanel threadId={id} trace={game.trace} discordUrl={game.url} />}
    </div>
  );
}
