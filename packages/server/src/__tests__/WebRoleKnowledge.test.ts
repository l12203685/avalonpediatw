/**
 * 網站角色夜間情報工具（packages/web/src/utils/roleKnowledge.ts）的單元測試。
 * 測試資料全部使用虛構房間與「測試員N」代號。
 */
import { describe, expect, it } from 'vitest';
import type { Player, Role, Room } from '@avalon/shared';
import {
  ROLE_INFO,
  getKnowledgeEntries,
  getKnowledgeLabel,
  getKnowledgeList,
  seatLabel,
} from '../../../web/src/utils/roleKnowledge';

function makePlayer(id: string, overrides: Partial<Player> = {}): Player {
  return {
    id,
    name: `測試員_${id}`,
    isHost: false,
    isConnected: true,
    ...overrides,
  };
}

function makeRoom(playersList: Player[]): Room {
  const players: Record<string, Player> = {};
  for (const p of playersList) {
    players[p.id] = p;
  }
  return {
    id: 'ROOM-TEST-01',
    code: 'TEST01',
    hostId: playersList[0]?.id ?? 'p1',
    players,
    state: 'discussion',
    round: 1,
    leaderIndex: 0,
    proposedTeam: [],
    votes: {},
    questResults: [],
    currentQuestVotes: {},
    rejectedTeamsCount: 0,
    settings: {
      playerCount: playersList.length,
      roles: ['merlin', 'percival', 'loyal', 'assassin', 'morgana'],
      ladyOfTheLake: false,
    },
    createdAt: 1733100000000,
    updatedAt: 1733100000000,
  };
}

describe('ROLE_INFO 與 getKnowledgeLabel', () => {
  it('涵蓋全部 8 種角色且陣營分類正確', () => {
    const goodRoles: Role[] = ['merlin', 'percival', 'loyal'];
    const evilRoles: Role[] = ['assassin', 'morgana', 'oberon', 'mordred', 'minion'];

    expect(Object.keys(ROLE_INFO).sort()).toEqual([...goodRoles, ...evilRoles].sort());
    for (const r of goodRoles) {
      expect(ROLE_INFO[r].team).toBe('good');
      expect(ROLE_INFO[r].name.length).toBeGreaterThan(0);
    }
    for (const r of evilRoles) {
      expect(ROLE_INFO[r].team).toBe('evil');
      expect(ROLE_INFO[r].name.length).toBeGreaterThan(0);
    }
  });

  it('各角色對應正確的夜間情報標題（含未知角色 fallback）', () => {
    expect(getKnowledgeLabel('merlin')).toBe('你看到的壞人');
    expect(getKnowledgeLabel('percival')).toBe('梅林候選 (含莫甘娜)');
    expect(getKnowledgeLabel('assassin')).toBe('你的邪惡夥伴');
    expect(getKnowledgeLabel('morgana')).toBe('你的邪惡夥伴');
    expect(getKnowledgeLabel('mordred')).toBe('你的邪惡夥伴');
    expect(getKnowledgeLabel('minion')).toBe('你的邪惡夥伴');
    expect(getKnowledgeLabel('loyal')).toBe('夜間資訊');
    expect(getKnowledgeLabel('oberon')).toBe('夜間資訊');
    expect(getKnowledgeLabel('unknown' as Role)).toBe('夜間資訊');
  });
});

describe('seatLabel 座位數字顯示', () => {
  it('1 到 9 號顯示純數字，第 10 號顯示 0，找不到的玩家顯示 ?', () => {
    const players: Record<string, Player> = {};
    for (let i = 1; i <= 10; i++) {
      players[`p${i}`] = makePlayer(`p${i}`);
    }
    expect(seatLabel('p1', players)).toBe('1');
    expect(seatLabel('p9', players)).toBe('9');
    expect(seatLabel('p10', players)).toBe('0');
    expect(seatLabel('not-in-room', players)).toBe('?');
    expect(seatLabel('p1', {})).toBe('?');
  });
});

describe('getKnowledgeList 與 getKnowledgeEntries 夜間情報推導', () => {
  it('梅林看到除自己以外的 team=evil 玩家，且不洩漏具體角色', () => {
    const p1 = makePlayer('p1', { role: 'merlin', team: 'good' });
    const p2 = makePlayer('p2', { team: 'good' });
    const p3 = makePlayer('p3', { team: 'evil' });
    const p10 = makePlayer('p10', { team: 'evil' });
    const fillers = Array.from({ length: 6 }, (_, i) => makePlayer(`p${i + 4}`));
    const room = makeRoom([p1, p2, p3, ...fillers, p10]);

    expect(getKnowledgeList('merlin', room, p1)).toEqual(['3 — 邪惡方', '0 — 邪惡方']);
    const entries = getKnowledgeEntries('merlin', room, p1);
    expect(entries).toEqual([
      { player: p3, hint: '邪惡方' },
      { player: p10, hint: '邪惡方' },
    ]);
    expect(entries.every((e) => e.knownRole === undefined)).toBe(true);
  });

  it('梅林房間內沒有可見邪惡方時回傳空提示與空陣列', () => {
    const p1 = makePlayer('p1', { role: 'merlin', team: 'good' });
    const p2 = makePlayer('p2', { team: 'good' });
    const room = makeRoom([p1, p2]);

    expect(getKnowledgeList('merlin', room, p1)).toEqual(['(無邪惡方玩家)']);
    expect(getKnowledgeEntries('merlin', room, p1)).toEqual([]);
  });

  it('派西維爾只列出 revealedCandidates 長度 >= 2 且非自己的玩家', () => {
    const p1 = makePlayer('p1', { role: 'percival', team: 'good', revealedCandidates: ['merlin', 'morgana'] });
    const p2 = makePlayer('p2', { revealedCandidates: ['merlin', 'morgana'] });
    const p3 = makePlayer('p3', { revealedCandidates: ['merlin'] }); // 長度不足 2，應忽略
    const p4 = makePlayer('p4', { revealedCandidates: ['merlin', 'morgana'] });
    const p5 = makePlayer('p5');
    const room = makeRoom([p1, p2, p3, p4, p5]);

    expect(getKnowledgeList('percival', room, p1)).toEqual([
      '2 — 可能是梅林或莫甘娜',
      '4 — 可能是梅林或莫甘娜',
    ]);
    const entries = getKnowledgeEntries('percival', room, p1);
    expect(entries).toEqual([
      { player: p2, hint: '可能是梅林或莫甘娜' },
      { player: p4, hint: '可能是梅林或莫甘娜' },
    ]);
    expect(entries.every((e) => e.knownRole === undefined)).toBe(true);
  });

  it('派西維爾沒有候選對象時回傳無法感知提示與空陣列', () => {
    const p1 = makePlayer('p1', { role: 'percival', team: 'good' });
    const p2 = makePlayer('p2');
    const room = makeRoom([p1, p2]);

    expect(getKnowledgeList('percival', room, p1)).toEqual(['(無法感知梅林)']);
    expect(getKnowledgeEntries('percival', room, p1)).toEqual([]);
  });

  it('刺客、莫甘娜、莫德雷德、爪牙皆看到除自己以外的邪惡隊友，無隊友時顯示 (無隊友)', () => {
    const evilRoles: Role[] = ['assassin', 'morgana', 'mordred', 'minion'];
    for (const r of evilRoles) {
      const me = makePlayer('p1', { role: r, team: 'evil' });
      const ally = makePlayer('p2', { team: 'evil' });
      const good = makePlayer('p3', { team: 'good' });
      const roomWithAlly = makeRoom([me, ally, good]);

      expect(getKnowledgeList(r, roomWithAlly, me)).toEqual(['2 — 邪惡隊友']);
      expect(getKnowledgeEntries(r, roomWithAlly, me)).toEqual([{ player: ally, hint: '邪惡隊友' }]);

      const soloRoom = makeRoom([me, good]);
      expect(getKnowledgeList(r, soloRoom, me)).toEqual(['(無隊友)']);
      expect(getKnowledgeEntries(r, soloRoom, me)).toEqual([]);
    }
  });

  it('忠臣、奧伯倫與未知角色不取得額外資訊', () => {
    const me = makePlayer('p1', { team: 'evil' });
    const other = makePlayer('p2', { team: 'evil', revealedCandidates: ['merlin', 'morgana'] });
    const room = makeRoom([me, other]);

    for (const r of ['loyal', 'oberon', 'unknown' as Role] as Role[]) {
      expect(getKnowledgeList(r, room, me)).toEqual(['你沒有特殊情報。']);
      expect(getKnowledgeEntries(r, room, me)).toEqual([]);
    }
  });
});
