import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import './i18n';
import { useGameStore } from './store/gameStore';
import { isInGame } from './utils/pageHistory';
import { watchStaleBundle } from './utils/staleBundle';

watchStaleBundle(() => isInGame(useGameStore.getState().gameState));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
