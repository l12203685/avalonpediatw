/**
 * 留給站長的騎士認領（有爭議，或關掉直接核准）→ 一則短訊息到 Discord 管理員頻道「大劍管理員」（2026-12-12）。
 *
 * 認領要站長逐筆核准，但以前站長不會知道有新的申請。玩家的認領存好以後，在 /意見、練習回報用的同一個
 * 管理員頻道（bots/feedback：resolveFeedbackChannelId()；FEEDBACK_DISCORD_CHANNEL_ID=off → 不貼）貼一行：
 *   【騎士認領】1 筆待審
 * 只有待審筆數——沒有玩家 ID、名字、帳號或補充說明（那些只在「我的騎士 → 站長審核介面」看得到）。
 * 不走 LINE（站長規則：不推 LINE）。
 *
 * 限流：兩則之間至少隔 KNIGHT_CLAIM_ALERT_MIN_INTERVAL_MS；期間內的新申請不另外貼（下一則的筆數會算進去，
 * 站長進審核介面也看得到全部）。每個結果都計數，/api/bots/status → feedback.knightClaimAlerts；
 * 待審筆數本身在 /api/bots/status → pendingKnightClaims。失敗只記固定原因，不拋錯、不擋玩家的回應。
 *
 * Env：KNIGHT_CLAIM_DISCORD=false / 0 / off / no 關掉（預設開；每次讀）。
 */
import {
  describeError,
  getFeedbackService,
  resolveFeedbackChannelId,
  type FeedbackDiscordForwarder,
} from '../bots/feedback';

/** 兩則提醒之間至少隔 10 分鐘。 */
export const KNIGHT_CLAIM_ALERT_MIN_INTERVAL_MS = 10 * 60 * 1000;

export type KnightClaimAlertOutcome = 'sent' | 'disabled' | 'skipped' | 'failed' | 'throttled';

/** /api/bots/status → feedback.knightClaimAlerts。只有數字和一個開關。 */
export interface KnightClaimAlertStats {
  enabled: boolean;
  sent: number;
  /** 沒貼：沒有頻道（FEEDBACK_DISCORD_CHANNEL_ID=off）或 Discord 還沒接上。 */
  skipped: number;
  /** 沒貼：頻道不能用或 Discord 拒絕／出錯。 */
  failed: number;
  /** 沒貼：離上一則不到 10 分鐘。 */
  throttled: number;
}

export interface KnightClaimAlert {
  /** 認領存好以後呼叫；pending＝現在全部待審筆數。永遠 resolve。 */
  notify(pending: number): Promise<KnightClaimAlertOutcome>;
}

const OFF = ['false', '0', 'off', 'no'];

export function isKnightClaimDiscordEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !OFF.includes((env.KNIGHT_CLAIM_DISCORD ?? '').trim().toLowerCase());
}

export function formatKnightClaimAlert(pending: number): string {
  const n = Number.isFinite(pending) && pending > 0 ? Math.floor(pending) : 1;
  return `【騎士認領】${n} 筆待審（網站 → AI騎士團 → 我的騎士 → 站長審核介面）`;
}

export interface KnightClaimAlertOptions {
  sender?: () => FeedbackDiscordForwarder | undefined;
  channelId?: () => string;
  enabled?: () => boolean;
  minIntervalMs?: number;
  now?: () => number;
  logger?: { warn: (msg: string) => void; error: (msg: string) => void };
}

export class KnightClaimDiscordAlert implements KnightClaimAlert {
  private readonly sender: () => FeedbackDiscordForwarder | undefined;
  private readonly channelId: () => string;
  private readonly enabled: () => boolean;
  private readonly minIntervalMs: number;
  private readonly now: () => number;
  private readonly logger: NonNullable<KnightClaimAlertOptions['logger']>;
  private readonly counts = { sent: 0, skipped: 0, failed: 0, throttled: 0 };
  /** 上一則（或正在送的那則）的時間；沒送成會還回去。 */
  private lastAt: number | null = null;

  constructor(opts: KnightClaimAlertOptions = {}) {
    this.sender = opts.sender ?? ((): FeedbackDiscordForwarder | undefined => getFeedbackService().getDiscordForwarder());
    this.channelId = opts.channelId ?? ((): string => resolveFeedbackChannelId());
    this.enabled = opts.enabled ?? ((): boolean => isKnightClaimDiscordEnabled());
    this.minIntervalMs = opts.minIntervalMs ?? KNIGHT_CLAIM_ALERT_MIN_INTERVAL_MS;
    this.now = opts.now ?? Date.now;
    this.logger = opts.logger ?? {
      warn: (m): void => console.warn(`[knight-claims] ${m}`),
      error: (m): void => console.error(`[knight-claims] ${m}`),
    };
  }

  async notify(pending: number): Promise<KnightClaimAlertOutcome> {
    try {
      return await this.post(pending);
    } catch (err) {
      this.counts.failed += 1;
      this.logger.error(`claim alert to Discord failed: ${describeError(err)}`);
      return 'failed';
    }
  }

  snapshot(): KnightClaimAlertStats {
    let enabled = false;
    try {
      enabled = this.enabled();
    } catch {
      enabled = false;
    }
    return { enabled, ...this.counts };
  }

  private async post(pending: number): Promise<KnightClaimAlertOutcome> {
    if (!this.enabled()) return 'disabled';
    const channelId = this.channelId();
    const sender = this.sender();
    if (!channelId || !sender) {
      this.counts.skipped += 1;
      this.logger.warn('claim saved but no Discord alert (no channel / sender)');
      return 'skipped';
    }
    const now = this.now();
    if (this.lastAt !== null && now - this.lastAt < this.minIntervalMs) {
      this.counts.throttled += 1;
      return 'throttled';
    }
    const previous = this.lastAt;
    this.lastAt = now;
    try {
      const ok = await sender.send(channelId, { content: formatKnightClaimAlert(pending), allowedMentions: { parse: [] } });
      if (!ok) {
        if (this.lastAt === now) this.lastAt = previous;
        this.counts.failed += 1;
        this.logger.warn('claim saved but no Discord alert: channel unavailable');
        return 'failed';
      }
      this.counts.sent += 1;
      return 'sent';
    } catch (err) {
      if (this.lastAt === now) this.lastAt = previous;
      this.counts.failed += 1;
      this.logger.error(`claim alert to Discord threw: ${describeError(err)}`);
      return 'failed';
    }
  }
}

let instance: KnightClaimDiscordAlert | null = null;

/** 全站一個（knights 路由送、/api/bots/status 讀次數）。 */
export function getKnightClaimAlert(): KnightClaimDiscordAlert {
  if (!instance) instance = new KnightClaimDiscordAlert();
  return instance;
}
