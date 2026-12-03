#!/usr/bin/env python3
"""第 98 回合 C `neiHeiRepeat98` 的校準：同一個人贊成過的隊和他內黑的隊的差別（站長 12/03 更正）。

  python3 scripts/neihei98.py h91.jsonl [out.json]
  python3 scripts/neihei98.py --follow 真人=h91.jsonl 對照=b.jsonl 開=b2.jsonl   （之後的藍方隊長帶不帶 D 裡的人）

輸入格式同 `neihei95.py`（`realism91.ts --out` 的真人局；props = [局, 第幾次, 隊長, 隊, 贊成的人, 強制, 出任務]）。
每一次內黑（X 在隊 R 上、不是隊長、非強制、投反對）：A* = X 這一局之前贊成過的隊（非強制、在不在隊上都算）裡和 R 重疊最多的（同樣多取最近的），
D = R − X − A*（之前沒贊成過任何隊 → 不算）。對照 = X 在隊上投贊成，用同一個做法。
依 |D|（1、2、3 以上）分格 [X 是紅？][D 裡有紅？]：joint = 這一格在內黑裡的比例 ÷ 在對照裡的比例；
cond = 同一個 X 陣營裡「D 有紅／沒紅」的比例 ÷ 對照（寫進 `src/ai/belief/neiHeiRepeat98.ts`：X 自己像不像藍已經由信念的投票格子算過，這裡只加 D 的部分，不重算）。
只印總數，沒有座位以外的資料。"""
import json, sys
RED = {'assassin', 'morgana', 'mordred', 'oberon', 'minion'}
B = lambda d: '1' if d == 1 else '2' if d == 2 else '3+'
IS_FOLLOW = len(sys.argv) > 1 and sys.argv[1] == '--follow'
cnt = {k: {b: [[0, 0], [0, 0]] for b in ('1', '2', '3+')} for k in ('nh', 'ok')}
noA = {'nh': 0, 'ok': 0}
for line in ([] if IS_FOLLOW else open(sys.argv[1])):
    g = json.loads(line)
    roles = g['roles']
    if len(roles) != 10: continue
    red = lambda s: roles[s - 1] in RED
    approved = {}  # voter -> list of team sets approved so far
    for rnd, att, leader, team, appr, forced, ok in g['props']:
        if forced or appr is None: continue
        T = set(team)
        for x in team:
            if x == leader: continue
            kind = 'ok' if x in appr else 'nh'
            prev = approved.get(x, [])
            if prev:
                best = max(range(len(prev)), key=lambda i: (len(prev[i] & T), i))
                D = T - {x} - prev[best]
            else:
                noA[kind] += 1; continue
            if not D: continue
            cnt[kind][B(len(D))][1 if red(x) else 0][1 if any(red(s) for s in D) else 0] += 1
        for x in appr:
            approved.setdefault(x, []).append(T)
if not IS_FOLLOW:
    out = {}
    for b in ('1', '2', '3+'):
        a, c = cnt['nh'][b], cnt['ok'][b]
        na, nc = sum(map(sum, a)), sum(map(sum, c))
        r = [[(a[i][j] / na) / (c[i][j] / nc) if c[i][j] and na else None for j in (0, 1)] for i in (0, 1)]
        cond = [[(a[i][j] / sum(a[i])) / (c[i][j] / sum(c[i])) if c[i][j] and sum(a[i]) else None for j in (0, 1)] for i in (0, 1)]
        out[b] = {'joint': r, 'cond': cond}
        print(f"|D|={b}: 內黑 n={na} P(X red)={(a[1][0]+a[1][1])/na:.3f} P(D red|X blue)={a[0][1]/(a[0][0]+a[0][1]):.3f} P(D red|X red)={a[1][1]/max(1,a[1][0]+a[1][1]):.3f} | "
              f"對照 n={nc} P(X red)={(c[1][0]+c[1][1])/nc:.3f} P(D red|blue)={c[0][1]/(c[0][0]+c[0][1]):.3f} P(D red|red)={c[1][1]/max(1,c[1][0]+c[1][1]):.3f} | ratio {[[round(v,3) for v in row] for row in r]} | cond {[[round(v,3) for v in row] for row in cond]}")
    print('no earlier approval:', noA)
    json.dump(out, open(sys.argv[2], 'w')) if len(sys.argv) > 2 else None


def follow(path):
    """之後的藍方隊長（忠臣、派西；同一局剩下的提議＋下一局第 1 次，非強制，不是 X 自己）帶不帶 D 裡的人，分 |D| = 1／2 以上、D 裡真的有沒有紅。"""
    c = {}
    for line in open(path):
        g = json.loads(line)
        roles = g['roles']
        if len(roles) != 10: continue
        red = lambda s: roles[s - 1] in RED
        props = g['props']
        approved = {}
        for i, (rnd, att, leader, team, appr, forced, ok) in enumerate(props):
            if forced or appr is None: continue
            T = set(team)
            for x in team:
                if x == leader or x in appr: continue
                prev = approved.get(x, [])
                if not prev: continue
                best = max(range(len(prev)), key=lambda k: (len(prev[k] & T), k))
                D = T - {x} - prev[best]
                if not D: continue
                later = [p for p in props[i + 1:] if (p[0] == rnd or (p[0] == rnd + 1 and p[1] == 1)) and not p[5]]
                for p in later:
                    if p[2] == x or p[2] in D or roles[p[2] - 1] not in ('loyal', 'percival'): continue
                    k = ('1' if len(D) == 1 else '2+', 'red' if any(red(s) for s in D) else 'good')
                    a = c.setdefault(k, [0, 0]); a[0] += 1 if D & set(p[3]) else 0; a[1] += 1
            for x in appr:
                approved.setdefault(x, []).append(T)
    return c


if __name__ == '__main__' and len(sys.argv) > 2 and sys.argv[1] == '--follow':
    for spec in sys.argv[2:]:
        name, p = spec.split('=', 1)
        c = follow(p)
        print(name, ' '.join(f"|D|={k[0]} D{'有紅' if k[1] == 'red' else '全好'} {100 * v[0] / v[1]:.1f}%（{v[1]}）" for k, v in sorted(c.items())))
