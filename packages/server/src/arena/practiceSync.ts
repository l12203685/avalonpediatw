/**
 * 綁 GitHub 的 AI騎士 跟著網站更新（站長 2026-12-03：「網站之後的更新也要能更新到玩家綁 GitHub 的騎士，像綁定的資料夾」）。
 *
 * 玩家在網站上「用我的練習局更新」採用的練習層存在私人儲存（`playerKnightsStore.ts`），公開端點
 * `GET /api/knights/public` 只替綁了 GitHub 的騎士（伺服器映像裡的 `_owners.json`）放開關值、擬合時間和兩個數字。`scripts/knights/syncPracticeLayers.ts`（`knights-practice-sync.yml` 每天跑）
 * 讀那個端點，替 `community-bots/_owners.json` 裡有 GitHub 帳號的騎士，把練習層寫進 `community-bots/_knights/<id>/profile.json`
 * 的 `practice`，有改才自動開 PR。玩家關掉 → 端點沒有練習層 → 同步時拿掉。
 *
 * 純函式：一份 profile ＋ 端點上那位騎士 → 新的 profile（沒變 → null）。
 */
import { validateProfile, type BotProfile, type PracticeLayer } from './profile';

/** 公開端點上的一位騎士（只看會用到的欄位）。 */
export interface PublicKnightForSync {
  knightId: string | null;
  practice?: { fittedAt: string; games: number; decisions: number } & Pick<PracticeLayer, 'sides' | 'roles'>;
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

/**
 * 把端點上的練習層套進 profile。端點上有 → 寫成 `practice`；沒有 → 拿掉；檢查沒過（開關不在白名單等）→ 丟錯，不寫。
 * 回傳 null = 不用改。
 */
export function applyPracticeSync(profile: BotProfile, folderId: string, entry: PublicKnightForSync): BotProfile | null {
  const next: BotProfile = { ...profile };
  if (entry.practice) {
    const p = entry.practice;
    next.practice = {
      schema: 1,
      fittedAt: p.fittedAt,
      games: p.games,
      decisions: p.decisions,
      ...(p.sides ? { sides: p.sides } : {}),
      ...(p.roles ? { roles: p.roles } : {}),
    };
  } else {
    delete next.practice;
  }
  if (stable(next.practice ?? null) === stable(profile.practice ?? null)) return null;
  const v = validateProfile(next, folderId, { house: true });
  if (!v.ok || !v.profile) throw new Error(`${folderId}: ${v.errors.join('；')}`);
  return next;
}
