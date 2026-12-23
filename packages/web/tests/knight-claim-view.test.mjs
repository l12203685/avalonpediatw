import assert from 'node:assert/strict';
import test from 'node:test';
import { knightClaimFailureText, ownPendingClaim, pendingClaimText } from '../src/utils/knightClaimView.ts';

// 騎士認領：玩家分得出「在等站長」和「沒送成」。資料都是編的。
const claims = [
  { status: 'rejected', createdAt: '2026-12-01T01:00:00.000Z', playerId: 'OLD' },
  { status: 'pending', createdAt: '2026-12-10T02:00:00.000Z', playerId: 'P1' },
  { status: 'pending', createdAt: '2026-12-11T03:00:00.000Z', playerId: 'P2' },
];

test('我的騎士：自己最新的待審那筆，顯示「等站長確認（送出於 …）」', () => {
  const c = ownPendingClaim(claims);
  assert.equal(c?.playerId, 'P2');
  assert.equal(pendingClaimText(c, (iso) => iso.slice(0, 10)), '等站長確認（送出於 2026-12-11）');
  assert.equal(ownPendingClaim([claims[0]]), null);
  assert.equal(ownPendingClaim([]), null);
});

test('ID 認領頁：沒登入／過期／400／409／503 各說清楚，並指去我的騎士', () => {
  const noToken = knightClaimFailureText({ kind: 'no_token' });
  assert.match(noToken, /還沒登入/);
  assert.match(noToken, /我的騎士/);
  assert.match(knightClaimFailureText({ kind: 'http', status: 401, message: 'x' }), /登入已過期.*我的騎士/);
  assert.match(knightClaimFailureText({ kind: 'http', status: 400, code: 'invalid_player_id', message: '玩家 ID 太長' }), /玩家 ID 太長/);
  const dup = knightClaimFailureText({ kind: 'http', status: 409, code: 'duplicate_pending', message: '這個玩家 ID 已有待審核的認領申請' });
  assert.match(dup, /已有待審核/);
  assert.match(dup, /審核進度/);
  assert.match(knightClaimFailureText({ kind: 'http', status: 409, code: 'already_claimed', message: '玩家 ID「X」已被其他帳號認領' }), /已被其他帳號認領/);
  assert.match(knightClaimFailureText({ kind: 'http', status: 503, code: 'persist_failed' }), /沒有存到.*我的騎士/);
  // 伺服器沒給原因時不把「API 400」給玩家看。
  assert.doesNotMatch(knightClaimFailureText({ kind: 'http', status: 400, message: 'API 400' }), /API 400/);
  assert.match(knightClaimFailureText({ kind: 'network' }), /連不到伺服器/);
  assert.match(knightClaimFailureText({ kind: 'http', status: 409, code: 'claim_in_flight', message: 'x' }), /還在送出.*我的騎士/);
  // 送出中的那筆可能是別的帳號的（同一個 ID）：不說「上一筆」，也不叫他去回報；沒綁上就再送。
  const inFlight = knightClaimFailureText({ kind: 'http', status: 409, code: 'claim_in_flight', message: '這個玩家 ID 有另一筆認領還在送出，請過幾秒再送一次' });
  assert.match(inFlight, /有一筆認領還在送出.*我的騎士.*再送一次/);
  assert.doesNotMatch(inFlight, /上一筆|回報/);
});
