/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 綁 GitHub 的 AI騎士：把網站上「用我的練習局更新」採用的練習層同步進 profile.json（`src/arena/practiceSync.ts`）。
 *
 *   cd packages/server && npx tsx scripts/knights/syncPracticeLayers.ts [--url https://伺服器] [--from-file public.json] [--dry-run]
 *
 * 只動 `community-bots/_owners.json` 裡有 GitHub 帳號的騎士（玩家在網站上同意公開綁定的）；端點上找不到那位騎士 → 不動。
 * 讀的是公開端點 `GET /api/knights/public`（只有開關值、擬合時間和兩個數字，沒有帳號、沒有任何一局的內容）。
 * 有改 → 印出改了哪幾個資料夾；之後要跑 `pnpm --filter @avalon/server knights:generate`（workflow 會跑）。
 * 端點連不上 → exit 2，什麼都不改（不會因為伺服器在睡覺就把練習層拿掉）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { applyPracticeSync, type PublicKnightForSync } from '../../src/arena/practiceSync';
import { loadOwnersFile } from '../../src/arena/registry';
import { formatKnightProfile } from '../../src/arena/styleKnights';
import type { BotProfile } from '../../src/arena/profile';

const REPO = path.resolve(__dirname, '..', '..', '..', '..');
const COMMUNITY = path.join(REPO, 'community-bots');
const KNIGHTS_DIR = path.join(COMMUNITY, '_knights');
const DEFAULT_URL = 'https://avalon-server-z6c0-cs0s.onrender.com';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function fetchPublic(base: string): Promise<{ knights: PublicKnightForSync[] }> {
  let lastErr: unknown = null;
  // Render 免費方案會睡：第一次可能要等它醒來。
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${base.replace(/\/+$/, '')}/api/knights/public`, { signal: AbortSignal.timeout(90_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { knights?: unknown };
      if (!Array.isArray(body.knights)) throw new Error('沒有 knights 陣列');
      return { knights: body.knights as PublicKnightForSync[] };
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('fetch failed');
}

async function main(): Promise<number> {
  const fromFile = arg('--from-file');
  const url = arg('--url') ?? (process.env.PUBLIC_SERVER_URL || DEFAULT_URL);
  const dry = process.argv.includes('--dry-run');
  let payload: { knights: PublicKnightForSync[] };
  try {
    payload = fromFile ? JSON.parse(fs.readFileSync(fromFile, 'utf8')) as { knights: PublicKnightForSync[] } : await fetchPublic(url);
  } catch (err) {
    console.log(`✗ 讀不到公開端點（${err instanceof Error ? err.message : 'unknown'}）：這次不同步，什麼都不改。`);
    return 2;
  }
  const owners = loadOwnersFile(COMMUNITY);
  const byId = new Map(payload.knights.filter((k) => typeof k.knightId === 'string').map((k) => [k.knightId as string, k]));
  const changed: string[] = [];
  for (const folder of Object.keys(owners).sort()) {
    const file = path.join(KNIGHTS_DIR, folder, 'profile.json');
    const entry = byId.get(folder);
    if (!entry || !fs.existsSync(file)) continue;
    const profile = JSON.parse(fs.readFileSync(file, 'utf8')) as BotProfile;
    const next = applyPracticeSync(profile, folder, entry);
    if (!next) continue;
    changed.push(`${folder}（${next.practice ? `練習層 ${next.practice.games} 局` : '拿掉練習層'}）`);
    if (!dry) fs.writeFileSync(file, formatKnightProfile(next));
  }
  console.log(changed.length ? `✓ ${dry ? '會改' : '改了'} ${changed.length} 位：${changed.join('、')}` : '✓ 沒有要同步的練習層');
  return 0;
}

main().then((code) => process.exit(code)).catch((err) => { console.error(err); process.exit(1); });
