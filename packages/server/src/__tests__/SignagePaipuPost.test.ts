import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  REVIEW_NOTE, UNVERIFIED_PREFIX, buildPaipuPost, dayIndex, discordBody, gameToPaipu, gameToPaipuLoose,
  unverifiedThreadName, withReviewNote, type RecordedGame,
} from '../../scripts/signagePaipu';

// 虛構的 10 人局（暱稱都是編的）：配置 936758（刺 9、娜 3、德 6、奧 7、派 5、梅 8），三藍、梅林被刺。
const ROLES: Record<number, string> = { 9: '刺客', 3: '莫甘娜', 6: '莫德雷德', 7: '奧伯倫', 5: '派西維爾', 8: '梅林' };
const users = (robot = false, n = 10) => Array.from({ length: n }, (_, i) => ({
  set: i + 1, name: `測試${i + 1}`, role: ROLES[i + 1] ?? '雜魚', ...(robot && i === 1 ? { is_robot: true } : {}),
}));
const rounds: [number[], boolean[], number][] = [
  [[1, 4, 7], [true, true, true], 1],
  [[5, 6, 8, 10], [true, true, true, false], 2],
  [[1, 3, 6, 9], [true, true, true, true], 3],
  [[1, 4, 5, 8, 10], [true, true, true, true, true], 4],
];
const end = (robot = false, n = 10) => ({
  users: users(robot, n),
  meetings: rounds.map(([team, , cap]) => ({ ticks_set: team, white_ball_set: team, captain_set: cap })),
  missionHistorys: rounds.map(([team, result, cap]) => ({ member: team, result, crown_set: cap })),
  lake: [{ from: 10, to: 8, result: true }, { from: 8, to: 4, result: true }],
  logs: [{ msg: '刺客背刺 8家 梅林' }, { msg: '壞人獲勝' }],
});
const game = (extra: Record<string, unknown> = {}): RecordedGame => ({
  room: 'Room-1417', startedAt: '2026-11-03T12:00:00.000Z', endedAt: '2026-11-03T12:40:00.000Z', end: end(), ...extra,
}) as unknown as RecordedGame;
const RESULT_TAGS = ['三紅', '三藍被刀', '三藍躲刺'];

describe('記錄員發文（Edward 2026-12-21）', () => {
  it('通過檢查：正式標題、結果標籤、最後一行備註', () => {
    const p = buildPaipuPost(game(), 2);
    if (!p) throw new Error('預期產生貼文');
    expect(p.verified).toBe(true);
    expect(p.name).toBe('20261103_第2局_936758');
    expect(p.tags).toEqual(['三藍被刀', '線瓦']);
    expect(p.content).toBe(`${gameToPaipu(game())}\n${REVIEW_NOTE}`);
    expect(p.content.split('\n')).toContain('刺客刺殺:8');
  });

  it('沒通過：標題【待檢視】、不掛結果標籤、內文寫原因＋盡量轉出的牌譜', () => {
    const p = buildPaipuPost(game({ end: end(true) }), 3);
    if (!p) throw new Error('預期產生貼文');
    expect(p.verified).toBe(false);
    expect(p.name).toBe(`${UNVERIFIED_PREFIX}20261103_2000_Room-1417_936758`); // 台灣時間 20:00 開局，不寫第幾局
    expect(p.tags).toEqual(['線瓦']);
    const lines = p.content.split('\n');
    expect(lines[0]).toBe('待檢視原因：有機器人');
    expect(lines.at(-1)).toBe(REVIEW_NOTE);
    expect(lines).toContain('147');
    expect(lines).toContain('936758');
    expect(lines).toContain('2.測試2');
  });

  it('各種原因都照貼、都不掛結果標籤', () => {
    const cases: [RecordedGame, string][] = [
      [game({ joinedMidGame: true }), '中途加入'],
      [game({ end: { ...end(), missionHistorys: end().missionHistorys.slice(0, 2) } }), '牌譜不完整（沒打完或提議／任務人數不對）'],
    ];
    for (const [g, reason] of cases) {
      const p = buildPaipuPost(g, 1);
      if (!p) throw new Error('預期產生貼文');
      expect(p.verified).toBe(false);
      expect(p.name.startsWith(UNVERIFIED_PREFIX)).toBe(true);
      expect(p.name).not.toMatch(/第\d+局/);
      expect(p.tags.filter((t) => RESULT_TAGS.includes(t))).toEqual([]);
      expect(p.content.split('\n')[0]).toBe(`待檢視原因：${reason}`);
      expect(p.content.endsWith(`\n${REVIEW_NOTE}`)).toBe(true);
    }
  });

  it('沒有局末快照或非 10 人局不產生貼文', () => {
    for (const snapshot of [null, undefined, end(false, 5), end(false, 11)]) {
      expect(buildPaipuPost(game({ end: snapshot }))).toBeNull();
    }
  });

  it('配置不齊時標題不接六碼', () => {
    const noRoles = { ...end(false, 7), users: users(false, 7).map((u) => ({ ...u, role: '雜魚' })) };
    expect(unverifiedThreadName(game({ end: noRoles }))).toBe(`${UNVERIFIED_PREFIX}20261103_2000_Room-1417`);
    expect(unverifiedThreadName({ room: '' } as RecordedGame)).toBe(`${UNVERIFIED_PREFIX}未知局`);
  });

  it('殘缺的資料不丟錯', () => {
    const broken = game({ end: { users: [null, { set: 1, name: '測試1' }], meetings: [{}, null], missionHistorys: [null, {}], lake: [null] } });
    expect(() => gameToPaipuLoose(broken)).not.toThrow();
    expect(buildPaipuPost(broken)).toBeNull();
    expect(gameToPaipuLoose(game({ end: undefined }))).toBe('');
  });

  it('太長時截內文、備註一定留著', () => {
    const text = withReviewNote('o'.repeat(5000));
    expect(text.length).toBeLessThanOrEqual(1990);
    expect(text.endsWith(`\n${REVIEW_NOTE}`)).toBe(true);
    expect(withReviewNote('')).toBe(REVIEW_NOTE);
  });

  it('第幾局只數通過檢查的局', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paipu-'));
    try {
      const write = (name: string, g: RecordedGame) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(g)); return f; };
      write('a.json', game({ endedAt: '2026-11-03T12:40:00.000Z' }));
      write('b.json', game({ endedAt: '2026-11-03T13:00:00.000Z', end: end(true) })); // 有機器人：待檢視
      write('c.json', game({ endedAt: '2026-11-03T13:10:00.000Z', joinedMidGame: true })); // 中途加入：待檢視
      const d = write('d.json', game({ endedAt: '2026-11-03T13:30:00.000Z' }));
      expect(dayIndex(d)).toBe(2);
      expect(buildPaipuPost(JSON.parse(fs.readFileSync(d, 'utf-8')), dayIndex(d))?.name).toBe('20261103_第2局_936758');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Discord 送出內容', () => {
  it('沒有圖：JSON', () => {
    const { body, json } = discordBody({ name: 't', message: { content: 'x' } }, [], 'message');
    expect(json).toBe(true);
    expect(JSON.parse(body as string)).toEqual({ name: 't', message: { content: 'x' } });
  });

  it('有圖：multipart，論壇討論串的 attachments 在 message 裡', async () => {
    const images = [
      { filename: 'board.jpg', data: new Uint8Array([1, 2, 3]), contentType: 'image/jpeg' },
      { filename: 'stats.jpg', data: new Uint8Array([4, 5]), contentType: 'image/jpeg' },
    ];
    const { body, json } = discordBody({ name: 't', applied_tags: [], message: { content: 'x' } }, images, 'message');
    expect(json).toBe(false);
    const form = body as FormData;
    expect(JSON.parse(form.get('payload_json') as string)).toEqual({
      name: 't', applied_tags: [],
      message: { content: 'x', attachments: [{ id: 0, filename: 'board.jpg' }, { id: 1, filename: 'stats.jpg' }] },
    });
    const f0 = form.get('files[0]') as File;
    expect(f0.name).toBe('board.jpg');
    expect(f0.type).toBe('image/jpeg');
    expect([...new Uint8Array(await f0.arrayBuffer())]).toEqual([1, 2, 3]);
    expect((form.get('files[1]') as File).name).toBe('stats.jpg');
  });

  it('webhook：attachments 在最外層', () => {
    const images = [{ filename: 'board.jpg', data: new Uint8Array([1]), contentType: 'image/jpeg' }];
    const { body } = discordBody({ content: 'x', thread_name: 't' }, images);
    expect(JSON.parse((body as FormData).get('payload_json') as string)).toEqual({
      content: 'x', thread_name: 't', attachments: [{ id: 0, filename: 'board.jpg' }],
    });
  });
});

describe('同一局兩位玩家同名：名字後面加座位（站長 2026-12-08 方案 a）', () => {
  // 虛構暱稱。3 家與 0 家同名（只差大小寫／全形也算同名，跟每日匯入認人的規則一樣）。
  const sameName = (a: string, b: string): RecordedGame => {
    const e = end();
    e.users[2].name = a;
    e.users[9].name = b;
    return game({ end: e });
  };
  const nameLines = (g: RecordedGame): string[] => (gameToPaipu(g) ?? '').split('\n').filter((l) => /^[0-9]\./.test(l));

  it('撞名的兩家都加「（N家）」，10 號位寫 0家；其他人不變', () => {
    const lines = nameLines(sameName('路人甲', '路人甲'));
    expect(lines).toContain('3.路人甲（3家）');
    expect(lines).toContain('0.路人甲（0家）');
    expect(lines).toContain('1.測試1');
    expect(lines.filter((l) => l.includes('家）'))).toHaveLength(2);
  });

  it('只差大小寫、全形半形、空白、零寬字元也算同名', () => {
    expect(nameLines(sameName('Nova', 'ｎｏｖａ'))).toEqual(expect.arrayContaining(['3.Nova（3家）', '0.ｎｏｖａ（0家）']));
    expect(nameLines(sameName('Nova', ' no\u200bva '))).toEqual(expect.arrayContaining(['3.Nova（3家）']));
  });

  it('沒撞名：名單跟原本一模一樣', () => {
    expect(nameLines(game())).toEqual(['1.測試1', '2.測試2', '3.測試3', '4.測試4', '5.測試5', '6.測試6', '7.測試7', '8.測試8', '9.測試9', '0.測試10']);
  });

  it('照樣是通過檢查的正式貼文', () => {
    const p = buildPaipuPost(sameName('路人甲', '路人甲'), 1);
    if (!p) throw new Error('預期產生貼文');
    expect(p.verified).toBe(true);
    expect(p.content.split('\n')).toContain('3.路人甲（3家）');
  });
});
