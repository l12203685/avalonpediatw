/**
 * AI騎士 頭貼（站長 2026-12-09）：伺服器端的圖片檢查（尺寸、格式、去 EXIF、大小）、儲存與公開讀取、權限。
 * 圖片固定檔是用 Pillow 產生的 128×128／64×64 漸層 JPEG（A 帶 EXIF 與假的 GPS 備註、P 是 progressive、G 是灰階、S 是 64×64）。
 */
import express from 'express';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createKnightsRouter } from '../routes/knights';
import { GitHubJsonFile } from '../bots/conceptDaily/store';
import { AvatarStore, AVATAR_MAX_BYTES, canonicalizeAvatarJpeg, decodeAvatarBase64, GitHubAvatarBackend, MemoryAvatarBackend, type AvatarBackend } from '../services/knightAvatar';
import { MemoryPlayerKnightsBackend, PlayerKnightsStore } from '../services/playerKnightsStore';
import type { AccountRecord } from '../services/githubAuthAccounts';

const SECRET = 'test-knight-avatar-secret';
const FX = {
  A: '/9j/4AAQSkZJRgABAQAAAQABAAD/4QBORXhpZgAATU0AKgAAAAgAAgEOAAIAAAAXAAAAJgEQAAIAAAAIAAAAPgAAAABQUklWQVRFLUdQUy1OT1RFLTEyMzQ1AABUZXN0Q2FtAP/bAEMAEAsMDgwKEA4NDhIREBMYKBoYFhYYMSMlHSg6Mz08OTM4N0BIXE5ARFdFNzhQbVFXX2JnaGc+TXF5cGR4XGVnY//bAEMBERISGBUYLxoaL2NCOEJjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY//AABEIAIAAgAMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/AOJC08LTgtOC17bZnGQ0LTwtOC04LUNm8ZDQtOC08LTgtS2dEZDQtOC04LTwtQ2bxkNC04LTgtPC1DZ0RkMC08LTgtOC1LZvGQ0LTgtPC04LUNnRGQ0LTgtPC04LUtm8ZGAFpwWnBaeFrtbPhIyGhacFpwWnhahs6IyGBaeFpwWnBals3jIaFp4WnBacFqGzojIaFpwWnhacFqGzeMhoWnBacFp4WpbOiMhgWnhacFp4WobOiMhgWnhacFpwWpbN4yMALTwtOC04LXa2fCRkNC04LTwtOC1DZ0RkNC04LTgtPC1LZvGQ0LTgtOC08LUNnRGQwLTwtOC04LUNm8ZDQtOC08LTgtS2dEZDQtOC08LTgtQ2bxkNC04LTgtPC1LZ0RkYAWnBacFp4Wu1s+EjIYFp4WnBacFqGzeMhoWnhacFpwWpbOiMhoWnBaeFpwWobN4yGhacFpwWnhahs6IyGBaeFpwWnhals3jIYFp4WnBacFqGzojIaFpwWnhacFqWzojIwAtOC08LTgtdrZ8HGQ0LTgtOC08LUNnRGQ0LTgtOC08LUtm8ZDAtPC04LTgtQ2dEZDQtOC08LTgtQ2dEZDQtOC08LTgtS2bxkNC04LTgtPC1DZ0RkMC08LTgtPC1LZvGRz4WnhacFpwWu1s+EjIaFp4WnBacFqGzojIaFpwWnhacFqWzeMhoWnBacFp4WobOiMhgWnhacFp4WobN4yGBaeFpwWnBals6IyGhacFp4WnBahs3jIaFpwWnhacFqWzojIwAtOC04LTwtdrZ8JGQ0LTgtOC08LUNm8ZDAtPC04LTgtS2dEZDQtOC08LTgtQ2bxkNC04LTwtOC1DZ0RkNC04LTgtPC1LZvGQwLTwtOC08LUNnRGQwLTwtOC04LUtnRGRgBaeFpwWnBa7Wz4SMhoWnBaeFpwWobN4yGhacFpwWnhals6IyGBaeFpwWnhahs3jIYFp4WnBacFqWzojIaFpwWnhacFqGzeMhoWnBaeFpwWobOiMhoWnBacFp4WpbN4yP/9k=',
  P: '/9j/4AAQSkZJRgABAQAAAQABAAD/4QBORXhpZgAATU0AKgAAAAgAAgEOAAIAAAAXAAAAJgEQAAIAAAAIAAAAPgAAAABQUklWQVRFLUdQUy1OT1RFLTEyMzQ1AABUZXN0Q2FtAP/bAEMAEAsMDgwKEA4NDhIREBMYKBoYFhYYMSMlHSg6Mz08OTM4N0BIXE5ARFdFNzhQbVFXX2JnaGc+TXF5cGR4XGVnY//bAEMBERISGBUYLxoaL2NCOEJjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY//CABEIAIAAgAMBIgACEQEDEQH/xAAXAAEBAQEAAAAAAAAAAAAAAAABAgUE/8QAGAEBAQEBAQAAAAAAAAAAAAAAAwECBQT/2gAMAwEAAhADEAAAAcRX25KWbFYgtZQViCs2NOUFYnAq/BFrKTSxBWINOdisQWok0sTPpW4IrEFqIK5QVmxpiCuUFqJnrT8GaXKCsQaZsVygtRJpYgrE4FW4ItRBWbFcoNMQViC1lJpZvPpX4QrlBpmxWILWUmliCs2NMTPWm4QrNisQacoKxBam5pcoKxOBV+ENOdisQWok0sQVzsaYgrE//8QAFBABAAAAAAAAAAAAAAAAAAAAgP/aAAgBAQABBQIAf//EABURAQEAAAAAAAAAAAAAAAAAAAEA/9oACAEDAQE/ARhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhv/EABQRAQAAAAAAAAAAAAAAAAAAAGD/2gAIAQIBAT8BAf/EABQQAQAAAAAAAAAAAAAAAAAAAID/2gAIAQEABj8CAH//xAAVEAEBAAAAAAAAAAAAAAAAAAAAEf/aAAgBAQABPyGIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiP/aAAwDAQACAAMAAAAQehN6EdzOF7iczHZgjN4GdxO65iexHagMO4FfxM6ngezFaiNx6FdyM5nfczHYgPxE/8QAFBEBAAAAAAAAAAAAAAAAAAAAYP/aAAgBAwEBPxAAAAAAAAAAAAAAAAAAAAAAAf/EABURAQEAAAAAAAAAAAAAAAAAAAEA/9oACAECAQE/EFlllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllv/EABUQAQEAAAAAAAAAAAAAAAAAAAAB/9oACAEBAAE/EIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhCEIQhD/2Q==',
  S: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCABAAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDjFjqVY6lWOpVjr13MzpzIljqVY6lWOpFjrJzO+nMjWOpVjqRY6lWOsnM9CnMiWOpVjqVY6lWOsnM76czGWOpVjqVY6lWOtXM+EpzIljqVY6lWOpFjrJzPQpzI1jqVY6kWOpVjrJzO+nMiWOpVjqVY6lWOsnM76czGWOpVjqVY6lWOtXM+Fp1CJY6lWOpVjqRY6yczvpzI1jqVY6kWOpVjrJzO+nMiWOpVjqVY6lWOsXM76czGWOpVjqVY6lWOtnM+FpzIljqVY6kWOpVjrJzO+nMjWOpVjqRY6lWOsnM76cyJY6lWOpVjqVY6xcz0Kcz/2Q==',
  G: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCACAAIABAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/AOJC08LTgtPC04LTgtPC04LTwtOC04LTwtOC04LTwtOC1gBacFp4WnBaeFpwWnBaeFpwWnhacFpwWnhacFp4WnBawAtOC08LTgtOC08LTgtPC04LTgtPC04LTgtPC04LTwtc+Fp4WnBaeFpwWnBaeFpwWnhacFpwWnhacFp4WnBacFrAC08LTgtOC08LTgtPC04LTgtPC04LTgtPC04LTwtOC1gBacFp4WnBacFp4WnBaeFpwWnBaeFpwWnhacFpwWnhawAtOC04LTwtOC08LTgtOC08LTgtOC08LTgtPC04LTgtYAWnhacFpwWnhacFp4WnBacFp4WnBaeFpwWnBaeFpwWsALTgtPC04LTwtOC04LTwtOC04LTwtOC08LTgtOC08LWAFpwWnBaeFpwWnhacFpwWnhacFp4WnBacFp4WnBaeFrnwtPC04LTwtOC04LTwtOC04LTwtOC08LTgtOC08LTgtYAWnBaeFpwWnhacFpwWnhacFp4WnBacFp4WnBaeFpwWsALTgtPC04LTgtPC04LTgtPC04LTwtOC04LTwtOC08LXPhaeFpwWnhacFpwWnhacFp4WnBacFp4WnBaeFpwWnBawAtPC04LTgtPC04LTgtPC04LTwtOC04LTwtOC08LTgtYAWnBaeFpwWnBaeFpwWnhacFpwWnhacFp4WnBacFp4Wv/Z',
};
const buf = (k: keyof typeof FX): Buffer => Buffer.from(FX[k], 'base64');

function token(uid: string): string {
  return sign({ sub: uid, displayName: uid, provider: 'email' }, SECRET, { expiresIn: '1h' });
}
function account(uid: string, email: string): AccountRecord {
  return { userId: uid, accountName: uid, primaryEmail: email, emails: [email], emailsVerified: [email], displayName: uid, photoUrl: null };
}

function setup(avatarBackend: AvatarBackend = new MemoryAvatarBackend()) {
  const store = new PlayerKnightsStore(new MemoryPlayerKnightsBackend(), undefined, { autoApprove: false });
  const avatarStore = new AvatarStore(avatarBackend);
  const accounts: Record<string, AccountRecord> = {
    'uid-admin': account('uid-admin', 'L12203685@gmail.com'),
    'uid-alice': account('uid-alice', 'alice@example.com'),
    'uid-bob': account('uid-bob', 'bob@example.com'),
    'uid-carol': account('uid-carol', 'carol@example.com'),
  };
  const app = express();
  app.use(express.json());
  app.use('/api/knights', createKnightsRouter({
    store,
    avatarStore,
    disableRateLimit: true,
    auth: { jwtSecret: SECRET, findAccountByUserId: async (uid) => accounts[uid] ?? null },
    findFidelity: () => null,
  }));
  return { app, store, avatarStore };
}

async function claim(app: express.Express, uid: string, playerId: string, approve: boolean): Promise<void> {
  const c = await request(app).post('/api/knights/claim').set('Authorization', `Bearer ${token(uid)}`).send({ playerId });
  expect(c.status).toBe(201);
  if (approve) {
    const r = await request(app).post(`/api/knights/admin/claims/${c.body.claim.id}/review`).set('Authorization', `Bearer ${token('uid-admin')}`).send({ decision: 'approved' });
    expect(r.status).toBe(200);
  }
}
const auth = (uid: string): [string, string] => ['Authorization', `Bearer ${token(uid)}`];
const b64 = (k: keyof typeof FX): string => FX[k];

describe('canonicalizeAvatarJpeg', () => {
  it('accepts a 128x128 JPEG and strips EXIF (and the fake GPS note), keeping a valid JPEG', () => {
    const src = buf('A');
    expect(src.includes(Buffer.from('PRIVATE-GPS'))).toBe(true);
    const res = canonicalizeAvatarJpeg(src);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.jpeg.includes(Buffer.from('PRIVATE-GPS'))).toBe(false);
    expect(res.jpeg.includes(Buffer.from('Exif'))).toBe(false);
    expect(res.jpeg.includes(Buffer.from('TestCam'))).toBe(false);
    expect([res.jpeg[0], res.jpeg[1]]).toEqual([0xff, 0xd8]);
    expect([res.jpeg[res.jpeg.length - 2], res.jpeg[res.jpeg.length - 1]]).toEqual([0xff, 0xd9]);
    // 再處理一次結果不變（已經是乾淨的）。
    const again = canonicalizeAvatarJpeg(res.jpeg);
    expect(again.ok && again.jpeg.equals(res.jpeg)).toBe(true);
  });

  it('accepts progressive and grayscale JPEGs', () => {
    expect(canonicalizeAvatarJpeg(buf('P')).ok).toBe(true);
    expect(canonicalizeAvatarJpeg(buf('G')).ok).toBe(true);
  });

  it('rejects the wrong size, non-JPEG bytes, a PNG, truncated data and trailing-less files', () => {
    const small = canonicalizeAvatarJpeg(buf('S'));
    expect(small.ok).toBe(false);
    expect(!small.ok && small.error).toContain('128×128');
    expect(canonicalizeAvatarJpeg(Buffer.from('hello world')).ok).toBe(false);
    expect(canonicalizeAvatarJpeg(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])).ok).toBe(false);
    const a = buf('A');
    expect(canonicalizeAvatarJpeg(a.subarray(0, a.length - 40)).ok).toBe(false);
    expect(canonicalizeAvatarJpeg(a.subarray(0, 30)).ok).toBe(false);
    expect(canonicalizeAvatarJpeg(Buffer.alloc(0)).ok).toBe(false);
  });

  it('rejects an image whose cleaned size is over the limit', () => {
    const a = buf('A');
    // 在掃描資料（SOS 之後）塞很多位元組：解析器不解碼畫素，只看大小。
    const sosAt = a.indexOf(Buffer.from([0xff, 0xda]));
    const len = a.readUInt16BE(sosAt + 2);
    const head = a.subarray(0, sosAt + 2 + len);
    const big = Buffer.concat([head, Buffer.alloc(AVATAR_MAX_BYTES + 100, 0x11), Buffer.from([0xff, 0xd9])]);
    const res = canonicalizeAvatarJpeg(big);
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain('KB');
  });

  it('decodes base64 and data URLs, refuses junk', () => {
    expect(decodeAvatarBase64(b64('A'))?.equals(buf('A'))).toBe(true);
    expect(decodeAvatarBase64(`data:image/jpeg;base64,${b64('A')}`)?.equals(buf('A'))).toBe(true);
    expect(decodeAvatarBase64('not base64 !!')).toBeNull();
    expect(decodeAvatarBase64(123)).toBeNull();
    expect(decodeAvatarBase64('A'.repeat(70_000))).toBeNull();
  });
});

describe('avatar routes: permission', () => {
  it('rejects anonymous, unclaimed, pending and non-owner users; only the approved owner can upload', async () => {
    const { app, avatarStore } = setup();
    await claim(app, 'uid-alice', 'ED', true);
    await claim(app, 'uid-bob', 'Bobby', false); // 待審

    const anon = await request(app).put('/api/knights/me/avatar').send({ image: b64('A') });
    expect(anon.status).toBe(401);
    const none = await request(app).put('/api/knights/me/avatar').set(...auth('uid-carol')).send({ image: b64('A') });
    expect(none.status).toBe(403);
    const pending = await request(app).put('/api/knights/me/avatar').set(...auth('uid-bob')).send({ image: b64('A') });
    expect(pending.status).toBe(403);
    expect(avatarStore.list()).toHaveLength(0);

    // 就算在請求裡指定別人的玩家 ID，也只會改到自己的（伺服器從登入帳號查，不看請求裡的 ID）。
    const own = await request(app).put('/api/knights/me/avatar').set(...auth('uid-alice')).send({ image: b64('A'), playerId: 'Bobby' });
    expect(own.status).toBe(200);
    expect(avatarStore.list().map((x) => x.entry.playerId)).toEqual(['ED']);
    const del = await request(app).delete('/api/knights/me/avatar').set(...auth('uid-carol'));
    expect(del.status).toBe(403);
    expect(avatarStore.get('ED')).not.toBeNull();
  });

  it('invalid images are refused with 400 and nothing is stored', async () => {
    const { app, avatarStore } = setup();
    await claim(app, 'uid-alice', 'ED', true);
    for (const image of [b64('S'), 'AAAA', 123, undefined]) {
      const res = await request(app).put('/api/knights/me/avatar').set(...auth('uid-alice')).send({ image });
      expect(res.status).toBe(400);
    }
    expect(avatarStore.list()).toHaveLength(0);
  });
});

describe('avatar routes: store, serve, remove', () => {
  it('stores a cleaned JPEG, lists it publicly (no account data), serves it, and the owner can remove it', async () => {
    const { app } = setup();
    await claim(app, 'uid-alice', 'ED', true);
    const up = await request(app).put('/api/knights/me/avatar').set(...auth('uid-alice')).send({ image: `data:image/jpeg;base64,${b64('A')}` });
    expect(up.status).toBe(200);
    expect(typeof up.body.avatar.v).toBe('string');

    const list = await request(app).get('/api/knights/avatars');
    expect(list.status).toBe(200);
    expect(list.body.avatars).toEqual([{ playerId: 'ED', v: up.body.avatar.v }]);
    expect(JSON.stringify(list.body)).not.toContain('uid-alice');

    const img = await request(app).get('/api/knights/avatar/ed').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
    expect((img.body as Buffer).includes(Buffer.from('PRIVATE-GPS'))).toBe(false);
    expect((img.body as Buffer).subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))).toBe(true);

    const me = await request(app).get('/api/knights/me').set(...auth('uid-alice'));
    expect(me.body.knight.avatar).toEqual({ v: up.body.avatar.v });

    const del = await request(app).delete('/api/knights/me/avatar').set(...auth('uid-alice'));
    expect(del.status).toBe(200);
    expect((await request(app).get('/api/knights/avatar/ED')).status).toBe(404);
    expect((await request(app).get('/api/knights/avatars')).body.avatars).toEqual([]);
  });

  it('a non-admin cannot remove someone else\'s avatar; the admin can; a missing avatar is 404', async () => {
    const { app } = setup();
    await claim(app, 'uid-alice', 'ED', true);
    await request(app).put('/api/knights/me/avatar').set(...auth('uid-alice')).send({ image: b64('G') });
    expect((await request(app).delete('/api/knights/admin/avatar/ED').set(...auth('uid-bob'))).status).toBe(403);
    expect((await request(app).get('/api/knights/avatar/ED')).status).toBe(200);
    expect((await request(app).delete('/api/knights/admin/avatar/ED').set(...auth('uid-admin'))).status).toBe(200);
    expect((await request(app).get('/api/knights/avatar/ED')).status).toBe(404);
    expect((await request(app).delete('/api/knights/admin/avatar/ED').set(...auth('uid-admin'))).status).toBe(404);
    expect((await request(app).get('/api/knights/avatar/nobody')).status).toBe(404);
  });

  it('an avatar does not follow the knight to a different owner', async () => {
    const { app, store, avatarStore } = setup();
    await claim(app, 'uid-alice', 'ED', true);
    await avatarStore.set('ED', 'uid-someone-else', canonicalizeOk());
    expect(store.getKnightByPlayerId('ED')?.ownerUid).toBe('uid-alice');
    expect((await request(app).get('/api/knights/avatar/ED')).status).toBe(404);
    expect((await request(app).get('/api/knights/avatars')).body.avatars).toEqual([]);
    const me = await request(app).get('/api/knights/me').set(...auth('uid-alice'));
    expect(me.body.knight.avatar).toBeNull();
  });

  it('revoking a claim removes the revoked account\'s avatar and leaves other avatars alone', async () => {
    const { app, store, avatarStore } = setup();
    await claim(app, 'uid-alice', 'ED', true);
    expect((await request(app).put('/api/knights/me/avatar').set(...auth('uid-alice')).send({ image: b64('A') })).status).toBe(200);
    expect(avatarStore.get('ED')?.ownerUid).toBe('uid-alice');
    const claimId = store.getClaimsByUid('uid-alice')[0].id;
    const revoke = await request(app).post(`/api/knights/admin/claims/${claimId}/revoke`).set(...auth('uid-admin')).send({});
    expect(revoke.status).toBe(200);
    expect(avatarStore.get('ED')).toBeNull();
    // A revoke whose account has no avatar on the ID leaves the current avatar alone.
    await claim(app, 'uid-bob', 'ED', true);
    await avatarStore.set('ED', 'uid-carol', canonicalizeOk());
    const bobClaim = store.getClaimsByUid('uid-bob')[0].id;
    expect((await request(app).post(`/api/knights/admin/claims/${bobClaim}/revoke`).set(...auth('uid-admin')).send({})).status).toBe(200);
    expect(avatarStore.get('ED')?.ownerUid).toBe('uid-carol');
  });

  it('頭貼檔還讀不到時：撤銷、移除都回 503、什麼都不動（以前會撤銷成功、頭貼留著）；讀到以後撤銷連頭貼一起拿掉', async () => {
    const backend = new MemoryAvatarBackend();
    await new AvatarStore(backend).set('ED', 'uid-alice', canonicalizeOk());
    const load = backend.load.bind(backend);
    let offline = true;
    backend.load = async () => { if (offline) throw new Error('state GET 503'); return load(); };
    const { app, store, avatarStore } = setup(backend);
    await claim(app, 'uid-alice', 'ED', true);
    const claimId = store.getClaimsByUid('uid-alice')[0].id;
    const revoke = () => request(app).post(`/api/knights/admin/claims/${claimId}/revoke`).set(...auth('uid-admin')).send({});
    for (const res of [
      await revoke(),
      await request(app).delete('/api/knights/admin/avatar/ED').set(...auth('uid-admin')),
      await request(app).delete('/api/knights/me/avatar').set(...auth('uid-alice')),
      await request(app).put('/api/knights/me/avatar').set(...auth('uid-alice')).send({ image: b64('A') }),
      await request(app).get('/api/knights/avatars'),
      await request(app).get('/api/knights/avatar/ED'),
    ]) expect([res.status, res.body.code]).toEqual([503, 'unavailable']);
    expect(store.getKnightByPlayerId('ED')?.ownerUid).toBe('uid-alice');
    offline = false;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31_000); // 離上次失敗滿 30 秒才再讀
    try {
      expect((await revoke()).status).toBe(200);
    } finally {
      clock.mockRestore();
    }
    expect(avatarStore.get('ED')).toBeNull();
    const reloaded = new AvatarStore(backend);
    await reloaded.ready();
    expect(reloaded.get('ED')).toBeNull();
  });

  it('頭貼檔超過 1 MB（#679）：GitHub 不給內容時改讀原始內容，舊頭貼都在；撤銷照常、寫回去的檔案沒有少別人的', async () => {
    const gh = fakeGitHub();
    const backend = new GitHubAvatarBackend(GH_CFG, gh.fetch);
    // 40 張各 30 KB 的頭貼（base64 後約 40 KB）：整份約 1.6 MB。
    const big = Buffer.alloc(AVATAR_MAX_BYTES, 7);
    const now = '2026-12-01T00:00:00.000Z';
    const avatars: Record<string, unknown> = {};
    for (let i = 0; i < 40; i += 1) avatars[`p${i}`] = { playerId: `P${i}`, ownerUid: `uid-${i}`, updatedAt: now, jpegBase64: big.toString('base64') };
    avatars.ed = { playerId: 'ED', ownerUid: 'uid-alice', updatedAt: now, jpegBase64: canonicalizeOk().toString('base64') };
    gh.put(`${JSON.stringify({ version: 1, updatedAt: now, avatars })}\n`);
    expect(gh.size()).toBeGreaterThan(GH_INLINE_LIMIT);

    const { app, store, avatarStore } = setup(backend);
    await claim(app, 'uid-alice', 'ED', true);
    // 公開清單只列現在有主人的騎士（這裡只有 ED）；檔案裡的 41 張都讀進來了。
    expect((await request(app).get('/api/knights/avatars')).body.avatars.map((a: { playerId: string }) => a.playerId)).toEqual(['ED']);
    expect(avatarStore.list()).toHaveLength(41);
    expect(avatarStore.get('P39')?.jpegBase64).toBe(big.toString('base64'));
    expect(gh.rawReads).toBe(1);

    const claimId = store.getClaimsByUid('uid-alice')[0].id;
    const revoke = await request(app).post(`/api/knights/admin/claims/${claimId}/revoke`).set(...auth('uid-admin')).send({});
    expect(revoke.status).toBe(200);
    expect(avatarStore.get('ED')).toBeNull();

    // 重啟後再讀：ED 的頭貼拿掉了，其他 40 張一張沒少，檔案還是超過 1 MB。
    expect(gh.size()).toBeGreaterThan(GH_INLINE_LIMIT);
    const reloaded = new AvatarStore(new GitHubAvatarBackend(GH_CFG, gh.fetch));
    expect(await reloaded.ready()).toBe(true);
    expect(reloaded.get('ED')).toBeNull();
    expect(reloaded.list()).toHaveLength(40);
    expect(reloaded.get('P0')?.ownerUid).toBe('uid-0');
  });

  it('GitHubJsonFile：小檔只讀一次；大檔多讀一次原始內容、sha 用第一次的；原始內容讀不到是讀取失敗，不是空檔', async () => {
    const gh = fakeGitHub();
    const file = new GitHubJsonFile(GH_CFG, gh.fetch);
    expect(await file.read()).toBeNull();
    gh.put('{"a":1}');
    expect(await file.read()).toEqual({ json: { a: 1 }, sha: 'sha-1' });
    expect([gh.reads, gh.rawReads]).toEqual([1, 0]);

    const pad = '好'.repeat(400_000); // 中文 3 bytes：1.2 MB，順便確認不會亂碼
    gh.put(JSON.stringify({ pad }));
    const got = await file.read();
    expect(got?.sha).toBe('sha-2');
    expect((got?.json as { pad: string }).pad).toBe(pad);
    expect(gh.rawReads).toBe(1);
    expect(gh.rawAccept).toBe('application/vnd.github.raw+json');

    // 帶第一次讀到的 sha 寫得回去；檔案在兩次讀之間被改過（sha 舊了）→ conflict，由上層重讀合併。
    expect(await file.write(JSON.stringify({ pad, b: 2 }), 'test', 'sha-2')).toEqual({ ok: true, sha: 'sha-3' });
    expect(await file.write('{}', 'test', 'sha-2')).toEqual({ ok: false, conflict: true });
    expect(gh.size()).toBeGreaterThan(GH_INLINE_LIMIT);

    gh.rawStatus = 502;
    await expect(file.read()).rejects.toThrow('state GET raw 502');
    const store = new AvatarStore(new GitHubAvatarBackend(GH_CFG, gh.fetch), { warn: () => undefined });
    expect(await store.ready()).toBe(false);
  });

  it('the avatar file is private-repo JSON and merges concurrent writes (newer wins, removal sticks)', async () => {
    const backend = new MemoryAvatarBackend();
    const a = new AvatarStore(backend);
    const b = new AvatarStore(backend);
    await a.ready();
    await b.ready();
    await a.set('ED', 'u1', canonicalizeOk());
    await b.set('小花', 'u2', canonicalizeOk());
    const c = new AvatarStore(backend);
    await c.ready();
    expect(c.list().map((x) => x.entry.playerId).sort()).toEqual(['ED', '小花'].sort());
    await c.remove('ED', 'u1');
    const d = new AvatarStore(backend);
    await d.ready();
    expect(d.get('ED')).toBeNull();
    expect(d.get('小花')).not.toBeNull();
  });

  it('player IDs such as __proto__ and constructor keep their avatar across reloads', async () => {
    const backend = new MemoryAvatarBackend();
    const a = new AvatarStore(backend);
    for (const id of ['__proto__', 'constructor']) await a.set(id, `owner-${id}`, canonicalizeOk());
    expect(a.list().map((x) => x.entry.playerId).sort()).toEqual(['__proto__', 'constructor']);
    const b = new AvatarStore(backend);
    await b.ready();
    expect(b.get('__proto__')?.ownerUid).toBe('owner-__proto__');
    expect(b.get('constructor')?.ownerUid).toBe('owner-constructor');
    expect(b.get('toString')).toBeNull();
  });
});

function canonicalizeOk(): Buffer {
  const r = canonicalizeAvatarJpeg(buf('A'));
  if (!r.ok) throw new Error('fixture');
  return r.jpeg;
}

const GH_CFG = { token: 'tok', repo: 'owner/private-repo', branch: 'main', path: 'bot-state/knight-avatars.json', api: 'https://api.github.test' };
const GH_INLINE_LIMIT = 1024 * 1024;

/** 假的 GitHub Contents API（一個檔案）：超過 1 MB 不給內容（encoding = none），帶 raw 的 Accept 才給原文；寫入要帶對的 sha。 */
function fakeGitHub() {
  let text: string | null = null;
  let n = 0;
  const gh = {
    reads: 0,
    rawReads: 0,
    rawAccept: '',
    rawStatus: 200,
    put(t: string): void { text = t; n += 1; },
    size: (): number => Buffer.byteLength(text ?? '', 'utf8'),
    fetch: (async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { content: string; sha?: string };
        if (text !== null && body.sha !== `sha-${n}`) return new Response('{}', { status: 409 });
        gh.put(Buffer.from(body.content, 'base64').toString('utf8'));
        return new Response(JSON.stringify({ content: { sha: `sha-${n}` } }), { status: 200 });
      }
      if (text === null) return new Response('{}', { status: 404 });
      if (headers.Accept.includes('raw')) {
        gh.rawReads += 1;
        gh.rawAccept = headers.Accept;
        return gh.rawStatus === 200 ? new Response(text, { status: 200 }) : new Response('{}', { status: gh.rawStatus });
      }
      gh.reads += 1;
      const sha = `sha-${n}`;
      if (gh.size() > GH_INLINE_LIMIT) return new Response(JSON.stringify({ sha, size: gh.size(), content: '', encoding: 'none' }), { status: 200 });
      return new Response(JSON.stringify({ sha, size: gh.size(), content: Buffer.from(text, 'utf8').toString('base64'), encoding: 'base64' }), { status: 200 });
    }) as unknown as typeof fetch,
  };
  return gh;
}
