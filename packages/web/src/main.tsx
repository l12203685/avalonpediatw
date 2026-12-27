import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { firstTextReady } from './i18n';
import { useGameStore, type GameState } from './store/gameStore';
import { isInGame } from './utils/pageHistory';
import { takeReloadPage, watchStaleBundle } from './utils/staleBundle';
import { PUBLIC_STATS_STATES } from './utils/statsLinks';

watchStaleBundle(() => isInGame(useGameStore.getState().gameState), () => useGameStore.getState().gameState);

// 換到新版而自動重整：回到剛剛要打開的那一頁（不用登入的頁面；網址有 # 連結就照連結）
const reloaded = takeReloadPage() as GameState | null;
if (reloaded && PUBLIC_STATS_STATES.has(reloaded) && !window.location.hash) useGameStore.setState({ gameState: reloaded });

void firstTextReady.then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
});
