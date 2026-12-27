# 🎭 Avalon Pedia - Complete Game Platform

A modern, real-time Avalon (The Resistance) game platform with encyclopedia, social bot integration, and zero-lag gameplay experience.

**Status**: Live at <https://avalon-game-platform.web.app>

## 🚀 Quick Start

### Prerequisites
- Node.js >= 18
- pnpm >= 8.0
- Python >= 3.12 (only for regenerating game-data YAML — see [docs/parser.md](docs/parser.md))

### Installation

```bash
# Install dependencies
pnpm install

# Setup environment
cp packages/server/.env.example packages/server/.env
cp packages/web/.env.example packages/web/.env

# packages/server/.env: set JWT_SECRET (the server refuses to start without it)
# packages/web/.env: set VITE_SERVER_URL=http://localhost:3001 (the example points at production)
# Firebase values are optional; without them the site runs guest-only
```

### Development

```bash
# Build the shared package first
pnpm --filter @avalon/shared build

# The server does not read .env by itself: load it into the shell first
# (clear the placeholders you do not use, e.g. Discord / LINE tokens)
set -a; . packages/server/.env; set +a

# Start both frontend and backend in parallel
pnpm dev

# Frontend: http://localhost:5173
# Backend: http://localhost:3001
```

### Build & Deploy

```bash
# Build all packages
pnpm build

# Type checking
pnpm type-check

# Linting
pnpm lint
```

#### Deployment

合併進 `main` 就會自動部署：網站上 Firebase Hosting，伺服器由 GitHub Actions 建映像後交給 Render。流程、檢查與還原見 [`.github/README.md`](./.github/README.md) 和 [`docs/RENDER_FREE_DEPLOY.md`](./docs/RENDER_FREE_DEPLOY.md)。（以前的 Cloud Run、Vercel、Railway 流程都停用了。）

## 📦 Project Structure

```
avalon-game/
├── packages/
│   ├── shared/          # Shared types & constants
│   │   └── src/types/game.ts      # Core game interfaces
│   ├── server/          # Backend (Express + Socket.IO)
│   │   ├── src/
│   │   │   ├── index.ts           # Server entry point
│   │   │   ├── socket/            # WebSocket handlers
│   │   │   ├── game/              # Game logic
│   │   │   └── services/          # Firebase, auth
│   │   └── .env                   # Server config
│   └── web/             # Frontend (React + Vite)
│       ├── src/
│       │   ├── pages/             # Game pages
│       │   ├── components/        # Reusable components
│       │   ├── store/             # Zustand state
│       │   ├── services/          # Socket, API
│       │   └── index.css          # Tailwind styles
│       └── .env                   # Frontend config
├── pnpm-workspace.yaml
├── tsconfig.json
└── turbo.json
```

## 🎮 Game Features (Phase 1)

✅ **Core Mechanics**
- Role assignment (Merlin, Percival, Loyal, Assassin, Morgana, Mordred, Oberon)
- Voting phase with approval/rejection
- Quest phase with success/fail tracking
- Assassination phase (Merlin elimination)

✅ **UI Components**
- Home page (Create/Join game)
- Lobby (Player management)
- Game board (Real-time state sync)
- Voting & quest panels

✅ **Real-time Sync**
- WebSocket communication (Socket.IO)
- Optimistic updates (zero lag)
- Live player status updates

## 🔧 Technology Stack

| Layer | Tech | Why |
|-------|------|-----|
| **Frontend** | React 18 + TypeScript + Vite | Fast, modern, type-safe |
| **State** | Zustand | Lightweight, no boilerplate |
| **Styling** | Tailwind CSS | Rapid development |
| **Backend** | Express + Socket.IO | Lightweight, real-time ready |
| **Types** | Shared `@avalon/shared` package | Single source of truth |
| **Accounts & records** | GitHub repositories | See [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) |
| **Deployment** | Firebase Hosting (web) + Render (server) | Free tiers |

## 📋 Development Roadmap

### Phase 1: MVP ✅
- [x] Monorepo setup
- [x] Shared types
- [x] Backend infrastructure
- [x] Socket.IO setup
- [x] Game logic engine
- [x] Frontend UI
- [x] Accounts (stored in a private GitHub repository; Firebase is optional)
- [x] Automated tests

### Phase 2: Social Bots
- [x] Discord bot
- [x] Line bot
- [ ] Deep linking
- [ ] Notifications

### Phase 3: Advanced Features
- [x] Rankings (ELO system)
- [x] Game statistics
- [x] Avalon encyclopedia
- [ ] Game variants
- [x] Replay system

## 🎯 Current Implementation Status

### Completed ✅
1. **Monorepo Structure** - Turborepo + pnpm workspace
2. **Shared Type Definitions** - Complete Avalon game types
3. **Backend Server** - Express + Socket.IO
4. **Game Logic Engine** - Role assignment, voting, quests
5. **Socket.IO Handlers** - Real-time event system
6. **Frontend React App** - Site pages, game room, practice
7. **State Management** - Zustand store with game state
8. **Styling System** - Tailwind CSS with game theme

### Next Steps 🔄
See the open [GitHub Issues](https://github.com/l12203685/avalonpediatw/issues).

## 🚦 Running the Game

### Terminal 1 (Backend)
```bash
cd packages/server
set -a; . ./.env; set +a
pnpm dev
# Server runs on http://localhost:3001
```

### Terminal 2 (Frontend)
```bash
cd packages/web
pnpm dev
# App runs on http://localhost:5173
```

### Test Flow
1. Create a game (Host)
2. Join the same game (Client 1, Client 2, ...)
3. Host starts game when 5+ players join
4. Game begins → Voting phase
5. Vote → Quest → Results → Assassination (if good wins)

## 🔐 Environment Setup

### Firebase Configuration (optional)
Get your Firebase credentials from [Firebase Console](https://console.firebase.google.com)

**Backend (.env)**:
```
JWT_SECRET=xxx   # required
FIREBASE_API_KEY=xxx
FIREBASE_AUTH_DOMAIN=xxx.firebaseapp.com
FIREBASE_PROJECT_ID=xxx
...
```

**Frontend (.env)**:
```
VITE_SERVER_URL=http://localhost:3001
VITE_FIREBASE_API_KEY=xxx
...
```

## 🧪 Testing

```bash
# Unit tests (build shared first)
pnpm --filter @avalon/shared build
pnpm --filter @avalon/server test

# Web tests
node --import tsx --test packages/web/tests/*.test.mjs

# Type checking
pnpm type-check

# Linting
pnpm lint

# Format code
pnpm format
```

## 📊 Performance Targets

- ⚡ Zero lag voting response (<50ms)
- 📡 Real-time state sync (<100ms)
- 🎨 60 FPS game UI
- 📱 Mobile responsive (iOS/Android)
- 🌍 <3s initial load time

## 🛠️ Troubleshooting

### Connection Issues
```bash
# Check if server is running
curl http://localhost:3001/health

# Verify Socket.IO connection
# Open browser console and check WebSocket logs
```

### Firebase Errors
- Firebase is optional; if you use it, ensure .env files are properly set
- Check Firebase Security Rules
- Verify database is enabled in Firebase console

## 📚 Documentation

- 原則：[產品](./docs/PRODUCT.md)、[設計](./docs/DESIGN.md)、[安全](./docs/SECURITY.md) - 改任何東西之前先讀
- [Project Context](./PROJECT_CONTEXT.md) - 架構、建置順序、網址
- [Contributing](./CONTRIBUTING.md) - Development guide
- [外部 AI 協作](./docs/ai/EXTERNAL_AI_COLLABORATION.md) - 別人的 AI 如何透過 Issue／PR 參與

## 📄 License

Source code: [MIT](./LICENSE). The former platform's [asset license](./LICENSE-ASSETS)
and [asset credits](./ASSET_CREDITS.md) are preserved verbatim for its original
placeholders and project icons. Those historical notices do not establish a
license for replacement images in the current web package or for third-party artwork.

## 🤝 Contributing

Contributions welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) first.

---

**Made with ❤️ for Avalon players worldwide**

