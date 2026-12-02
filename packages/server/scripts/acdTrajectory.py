#!/usr/bin/env python3
"""RWS 第 5 層：第一局 1-1、1-2、1-3 的派隊（實際走出來的）當事後分層的鍵（站長 2026-12-02：「配置 x 1-1 派隊 x 1-1 黑白球 x 1-2 派隊 …
這樣做出來的代表性夠嗎?」；之後：「投票不用考慮黑白球 … 純粹考慮派隊 那就是 ACD * 120^3」；docs/ai/rws.md 第 5 節）。

派隊是被測的策略自己做出來的，所以不能當成「先指定再抽」的層（那會變成 ACD 開局線那種「在這個開局之下」的問題，而且變體改了第一局打法時
A/B 會偏）。這裡只把它當事後分層／輔助變數：
  (1) 量：配置之外，第一局的派隊再多解釋多少結果的變異（機器人、真人；粗的 80 類 vs 精確的隊 120³，交叉驗證，不是樣本內）；
  (2) 有多少格真的出現過、多稀疏；
  (3) 兩種估計：(i) 照真人的派隊分布重新加權機器人的結果（「在像真人的開局下表現如何」）；
      (ii) A/B：用母體自己的派隊（共同亂數下是處理前的變數）當輔助變數；變體改了第一局打法時，若改用變體自己的派隊會偏多少；
  (4) 每一條開局分支：機器人桌 vs 真人桌。

  python3 scripts/acdTrajectory.py --acd 完整 ACD 分塊資料夾 [--traj 有 r1 的分塊資料夾] [--games games_cache.json]
                                   [--json ../../docs/ai/gap/rws-trajectory.json] [--md ../../docs/ai/gap/rws-trajectory.md]
隊伍用「相對隊長」的寫法：1-k 的隊每個座位減掉隊長的座位（k家）再 mod 10；同一個形狀（例如「自己＋下兩家」）在 1-1、1-2、1-3 寫法相同。
只輸出合計數字，沒有玩家名。
"""
import argparse
import glob
import json
import os
import sys
from collections import Counter, defaultdict

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import acdSubset as A  # noqa: E402
import acdRws as RW  # noqa: E402

C11 = ['自分散', '自相鄰', '自碰尾', '外灑']
C12 = ['延伸', '修正', '反邊', '新分支']
C13 = ['綜合', '跟1-1', '跟1-2', '交集', '第三分支']
SEED = 20261204
FOLDS = 5


# ── acdLines.ts 的分類（座位 1..10） ──────────────────────

def adjacent(a, b):
    d = (a - b) % 10
    return d in (1, 9)


def classify11(t1):
    if 1 not in t1:
        return 3
    picks = [s for s in t1 if s != 1]
    if 5 in picks or 10 in picks:
        return 2
    if 2 in picks or (len(picks) == 2 and adjacent(picks[0], picks[1])):
        return 1
    return 0


def opposite_side(members, picks):
    if not picks or len(picks) > len(members):
        return False
    used = set()

    def rec(i):
        if i == len(picks):
            return True
        for m in members:
            if m in used or not adjacent(picks[i], m):
                continue
            used.add(m)
            if rec(i + 1):
                return True
            used.discard(m)
        return False
    return rec(0)


def classify12(t1, t2):
    picks = [s for s in t2 if s != 2]
    k = sum(1 for s in picks if s in t1)
    if k >= 2:
        return 0
    if k == 1:
        return 1
    return 2 if opposite_side([s for s in t1 if s != 1], picks) else 3


def classify13(t1, t2, t3):
    a = b = c = 0
    for p in t3:
        if p == 3:
            continue
        i1, i2 = p in t1, p in t2
        if i1 and i2:
            c += 1
        elif i1:
            a += 1
        elif i2:
            b += 1
    if a and b:
        return 0
    if a:
        return 1
    if b:
        return 2
    if c:
        return 3
    return 4


def rel(team, leader):
    return tuple(sorted((s - leader) % 10 for s in team))


def mirror(r):
    m = tuple(sorted((-d) % 10 for d in r))
    return min(r, m)


def keys_of(teams):
    """teams = 實際的 1-1..1-3（最多 3 隊；照順序）。回傳各種粒度的鍵。"""
    t = [list(x) for x in teams]
    n = len(t)
    c = [classify11(t[0]) if n >= 1 else -1,
         classify12(t[0], t[1]) if n >= 2 else -1,
         classify13(t[0], t[1], t[2]) if n >= 3 else -1]
    r = [rel(t[k], k + 1) if k < n else () for k in range(3)]
    m = [mirror(x) if x else () for x in r]
    return {
        'G1': (c[0],), 'G2': (c[0], c[1]), 'G3': tuple(c),
        'E1': (r[0],), 'E1G': (r[0], c[1], c[2]), 'E2': (r[0], r[1]), 'E2G': (r[0], r[1], c[2]), 'E3': tuple(r),
        'M3': tuple(m),
        'R1': (r[0],), 'R2': (r[1],), 'R3': (r[2],),
    }


GRAN = [
    ('G1', '1-1 類（4）'),
    ('G2', '1-1 類 × 1-2 類（16）'),
    ('G3', '1-1 × 1-2 × 1-3 類（80）'),
    ('E1', '精確的 1-1 隊（120）'),
    ('E1G', '精確的 1-1 隊 × 1-2 類 × 1-3 類'),
    ('E2', '精確的 1-1 × 1-2 隊（120²）'),
    ('E2G', '精確的 1-1 × 1-2 隊 × 1-3 類'),
    ('E3', '精確的 1-1 × 1-2 × 1-3 隊（120³）'),
    ('M3', '同上，左右鏡像合併'),
    ('EA', '精確的 1-1、1-2、1-3 隊各自加上去（不交叉）'),
]


# ── 資料 ───────────────────────────────────────────────

def parse_r1(s):
    out = []
    for part in s.split('|'):
        if not part:
            continue
        team = part.split('.')[0]
        out.append([10 if ch == '0' else int(ch) for ch in team])
    return out


def load_blocks(dirs, want_r1):
    lines = defaultdict(dict)
    for d in dirs:
        for f in sorted(glob.glob(os.path.join(d, '**', '*.json'), recursive=True)):
            blk = json.load(open(f))
            if blk.get('format') != 'acd-block' or blk.get('seed') != 'acd-2026-12-01':
                continue
            for lid, col in blk['lines'].items():
                if want_r1 and not col.get('r1'):
                    continue
                for k, ch in enumerate(col['o']):
                    pos = blk['positions'][k] if blk.get('positions') else blk['start'] + k
                    rec = {'o': A.OUT_CODE[ch], 'cls': col['cls'][3 * k:3 * k + 3]}
                    if want_r1:
                        rec['r1'] = col['r1'][k]
                    lines[lid][pos] = rec
    return lines


def load_humans(path):
    d = json.load(open(path, encoding='utf-8'))
    F, V = d['fields'], d['vocab']
    ix = {f: i for i, f in enumerate(F)}
    seats = d['constants']['seats']
    order = d['constants']['configRoleOrder']
    pick = [order.index(w) for w in ['梅林', '派西維爾', '刺客', '莫甘娜', '莫德雷德', '奧伯倫']]
    S, Y, T, ST = [], [], [], []
    for g in d['games']:
        cat = V['category'][g[ix['cat']]]
        res = V['outcome'][g[ix['outcome']]]
        if cat not in ('線瓦', '面瓦') or res not in ('三紅', '三藍死', '三藍活'):
            continue
        cfg = str(g[ix['config']] or '')
        if len(cfg) != 6 or len(set(cfg)) != 6 or any(ch not in seats for ch in cfg):
            continue
        r1 = [v for v in (g[ix['votes']] or []) if v[0] == 1][:3]
        teams = []
        ok = True
        for k, v in enumerate(r1):
            tm = [10 if ch == '0' else int(ch) for ch in str(v[2])]
            if v[1] != k + 1 or len(tm) != 3 or len(set(tm)) != 3:
                ok = False
                break
            teams.append(tm)
        if not ok or not teams:
            continue
        lu = g[ix['lineup']]
        st = False
        if lu and isinstance(lu[2], list) and len(lu[2]) == 10:
            red = set(cfg[:4])
            bi = [k for k, ch in enumerate(seats) if ch not in red]
            ri = [k for k, ch in enumerate(seats) if ch in red]
            st = sum(lu[2][k] for k in bi) / 6 >= 55 and sum(lu[2][k] for k in ri) / 4 >= 55
        S.append([seats.index(cfg[j]) for j in pick])
        Y.append({'三紅': 0, '三藍死': 1, '三藍活': 2}[res])
        T.append(teams)
        ST.append(st)
    return np.array(S, dtype=np.int64), np.array(Y, dtype=np.int64), T, np.array(ST, dtype=bool)


# ── 交叉驗證的解釋變異 ─────────────────────────────────────

def codes_of(keys):
    m = {}
    return np.array([m.setdefault(k, len(m)) for k in keys], dtype=np.int64), len(m)


def shrunk_means(code, ncode, R, tr, kappa):
    """訓練集上每格殘差的平均，往 0 收縮（κ 個虛擬樣本）。R = (n, 3)。"""
    cnt = np.bincount(code[tr], minlength=ncode).astype(float)
    s = np.stack([np.bincount(code[tr], weights=R[tr, c], minlength=ncode) for c in range(R.shape[1])], axis=1)
    return s / (cnt + kappa)[:, None]


def cv_r2(Y3, layers, kappas=(2, 10, 50, 200, 1000, 1e9), folds=FOLDS, seed=SEED, base=None):
    """依序疊的事後分層：每一層 = 一組格子代碼，預測 = 上一層的預測 + 這一層格子殘差平均（收縮）。
    base = (n,3) 外部的起始預測（例如特徵模型），沒有 = 訓練集平均。回傳每一層疊上去之後的交叉驗證 R²（三種結局合起來）與每種結局的 R²。
    每層的 κ 從 kappas 挑交叉驗證最好的（會稍微樂觀）。"""
    n = len(Y3)
    rng = np.random.default_rng(seed)
    fold = rng.permutation(n) % folds
    sst = ((Y3 - Y3.mean(axis=0)) ** 2).sum(axis=0)
    pred = np.zeros_like(Y3) if base is None else base.copy()
    if base is None:
        for f in range(folds):
            te = fold == f
            pred[te] = Y3[~te].mean(axis=0)
    out = [{'r2': float(1 - ((Y3 - pred) ** 2).sum() / sst.sum()), 'r2c': (1 - ((Y3 - pred) ** 2).sum(axis=0) / sst).tolist(), 'kappa': None}]
    for code, ncode in layers:
        best = None
        for kappa in kappas:
            newp = pred.copy()
            for f in range(folds):
                te = fold == f
                tr = ~te
                mu = shrunk_means(code, ncode, Y3 - pred, tr, kappa)
                newp[te] = pred[te] + mu[code[te]]
            sse = ((Y3 - newp) ** 2).sum(axis=0)
            if best is None or sse.sum() < best[0].sum():
                best = (sse, kappa, newp)
        sse, kappa, pred = best
        out.append({'r2': float(1 - sse.sum() / sst.sum()), 'r2c': (1 - sse / sst).tolist(), 'kappa': kappa})
    return out


def sparsity(keys, strata=None):
    """格子數、單一局的格子占的局數比例、局數 ≥ 10 的格子裡的局數比例。"""
    k = list(keys) if strata is None else list(zip(strata.tolist(), keys))
    c = Counter(k)
    n = len(k)
    return {'cells': len(c), 'gamesInSingletons': sum(v for v in c.values() if v == 1) / n,
            'gamesInCells10': sum(v for v in c.values() if v >= 10) / n, 'medianCellGames': float(np.median([c[x] for x in k]))}


def study_set(name, S, y, teams, strata, base_pred=None):
    Y3 = RW.onehot(y)
    keys = [keys_of(t) for t in teams]
    out = {'games': int(len(y)), 'split': [float((y == j).mean()) for j in range(3)], 'gran': {}}
    sc, nsc = codes_of(strata.tolist())
    for g, _ in GRAN:
        if g == 'EA':
            slots = [codes_of([k[f'R{j}'] for k in keys]) for j in (1, 2, 3)]
            kk = [k['E3'] for k in keys]
            add = cv_r2(Y3, [(sc, nsc)] + slots, base=base_pred)
            add = add[:2] + [add[-1]]
            crs = add
            tonly = cv_r2(Y3, slots)
            tonly = [tonly[0], tonly[-1]]
        else:
            kk = [k[g] for k in keys]
            tc, ntc = codes_of(kk)
            cross, ncross = codes_of(list(zip(strata.tolist(), kk)))
            add = cv_r2(Y3, [(sc, nsc), (tc, ntc)], base=base_pred)
            crs = cv_r2(Y3, [(sc, nsc), (cross, ncross)], base=base_pred)
            tonly = cv_r2(Y3, [(tc, ntc)])
        out['gran'][g] = {
            'traj': sparsity(kk), 'cross': sparsity(kk, strata),
            'r2Config': add[1]['r2'], 'r2ConfigTrajAdd': add[2]['r2'], 'r2ConfigTrajCross': crs[2]['r2'], 'r2TrajOnly': tonly[1]['r2'],
            'r2cConfigTrajAdd': add[2]['r2c'], 'r2cConfig': add[1]['r2c'],
            'base': add[0]['r2'],
        }
        print(f'{name} {g}: 配置 {add[1]["r2"]:.4f} → +派隊 {add[2]["r2"]:.4f}（交叉 {crs[2]["r2"]:.4f}）；派隊格 {out["gran"][g]["traj"]["cells"]}', file=sys.stderr)
    return out, keys


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--acd', required=True, help='完整 ACD（base，151,200 局）的分塊資料夾，逗號分開')
    ap.add_argument('--traj', default='', help='有 r1（第一局派隊）的分塊資料夾：base 與變體')
    ap.add_argument('--games', default=os.path.join(A.SERVER, 'games_cache.json'))
    ap.add_argument('--outcomes', default=os.path.join(A.REPO, 'docs/ai/gap/acd-outcomes.json'))
    ap.add_argument('--json', default=os.path.join(A.REPO, 'docs/ai/gap/rws-trajectory.json'))
    ap.add_argument('--md', default=os.path.join(A.REPO, 'docs/ai/gap/rws-trajectory.md'))
    args = ap.parse_args()

    seed, lines, b, S, cells = RW.base_setup(args.outcomes)
    h300, _ = RW.strata_for(cells, b, 300)
    h3000, _ = RW.strata_for(cells, b, 3000)
    res = {'schema': 1, 'folds': FOLDS}

    # 1. 機器人：完整 ACD（只有類別：分塊檔的 cls）
    acd = load_blocks(args.acd.split(','), False)['base']
    if len(acd) != A.N:
        raise SystemExit(f'完整 ACD 要 151,200 局，只有 {len(acd)}')
    yb = np.array([acd[p]['o'] for p in range(A.N)])
    if not np.array_equal(yb, b):
        raise SystemExit('分塊檔的結果和 acd-outcomes.json 不同')
    clsb = [acd[p]['cls'] for p in range(A.N)]
    Y3 = RW.onehot(b)
    sc, nsc = codes_of(h3000.tolist())
    ckeys = {'G1': [c[0] for c in clsb], 'G2': [c[:2] for c in clsb], 'G3': clsb}
    res['botAcd'] = {'games': A.N, 'gran': {}}
    for g in ('G1', 'G2', 'G3'):
        tc, ntc = codes_of(ckeys[g])
        cross, ncross = codes_of(list(zip(h3000.tolist(), ckeys[g])))
        add = cv_r2(Y3, [(sc, nsc), (tc, ntc)])
        crs = cv_r2(Y3, [(sc, nsc), (cross, ncross)])
        res['botAcd']['gran'][g] = {'traj': sparsity(ckeys[g]), 'cross': sparsity(ckeys[g], h3000),
                                    'r2Config': add[1]['r2'], 'r2ConfigTrajAdd': add[2]['r2'], 'r2ConfigTrajCross': crs[2]['r2'],
                                    'r2cConfig': add[1]['r2c'], 'r2cConfigTrajAdd': add[2]['r2c']}
        print(f'ACD {g}: 配置 {add[1]["r2"]:.4f} → +派隊 {add[2]["r2"]:.4f}（交叉 {crs[2]["r2"]:.4f}）', file=sys.stderr)
    # 每條分支（G3）的機器人結果
    bot_branch = defaultdict(lambda: np.zeros(3))
    for c, o in zip(clsb, b):
        bot_branch[c][o] += 1

    # 2. 真人
    HS, HY, HT, HST = load_humans(args.games)
    hcells = RW.raw_cells(HS)
    # 真人的層：用 K = 300 的層定義（每層在 ACD 裡 ≥ 1,008 種配置），配置 → 層
    key_to_h = {}
    for c, hh in zip(map(tuple, cells.tolist()), h300.tolist()):
        key_to_h.setdefault(c, hh)
    hstr = np.array([key_to_h[tuple(c)] for c in hcells.tolist()])
    hum, hkeys = study_set('真人', HS, HY, HT, hstr)
    res['humans'] = hum
    res['humans']['strongGames'] = int(HST.sum())

    # 3. 機器人：精確的隊（--traj 的 base）
    traj = load_blocks(args.traj.split(','), True) if args.traj else {}
    if 'base' in traj:
        pos = np.array(sorted(traj['base'].keys()))
        tb = [parse_r1(traj['base'][p]['r1']) for p in pos]
        yt = np.array([traj['base'][p]['o'] for p in pos])
        res['botTraj'] = {'sameAsAcd': float((yt == b[pos]).mean())}
        # 核對：用 r1 算出來的類別 = 分塊檔的 cls
        agree = np.mean([''.join(str(x) if x >= 0 else '-' for x in keys_of(t)['G3']) == traj['base'][p]['cls'] for t, p in zip(tb, pos)])
        res['botTraj']['classAgree'] = float(agree)
        bt, bkeys = study_set('機器人', S[pos], yt, tb, h300[pos])
        res['botTraj'].update(bt)
        # (ii) A/B：變體
        for v in [k for k in traj if k != 'base']:
            vpos = np.array([p for p in pos if p in traj[v]])
            vt = [parse_r1(traj[v][p]['r1']) for p in vpos]
            yv = np.array([traj[v][p]['o'] for p in vpos])
            ypar = np.array([traj['base'][p]['o'] for p in vpos])
            pk = [keys_of(parse_r1(traj['base'][p]['r1'])) for p in vpos]
            vk = [keys_of(t) for t in vt]
            res['botTraj'].setdefault('ab', {})[v] = ab_study(yv, ypar, pk, vk, h300[vpos])

        # (i) 照真人的派隊分布重新加權（類別：用完整 ACD；精確的 1-1 隊：用 --traj）
    res['humanLike'] = human_like(b, clsb, hkeys, HY, HST)
    res['branches'] = branches(bot_branch, hkeys, HY)
    with open(args.json, 'w') as f:
        json.dump(res, f, ensure_ascii=False, indent=1, default=float)
        f.write('\n')
    with open(args.md, 'w') as f:
        f.write(tables_md(res))
    print('完成', file=sys.stderr)


def tv(p, q):
    keys = set(p) | set(q)
    return 0.5 * sum(abs(p.get(k, 0) - q.get(k, 0)) for k in keys)


def dist(keys):
    c = Counter(keys)
    n = len(keys)
    return {k: v / n for k, v in c.items()}


def ab_study(yv, ypar, pk, vk, strata):
    """成對差 d = 變體 − 母體（同一批配置、同一個 seed）。輔助變數：母體結果（第 4 層）、母體的派隊（第 5 層）。
    每局變異（解析，K × SE²）：只成對；＋母體結果迴歸；＋層；＋母體派隊（G3／E1）事後分層。偏差：改用變體自己的派隊、用母體的派隊分布加權時的偏差。"""
    d = RW.onehot(yv) - RW.onehot(ypar)
    X = RW.onehot(ypar)[:, [0, 2]]
    n = len(d)
    out = {'pairs': int(n), 'diff': d.mean(axis=0).tolist(), 'sameOutcome': float((yv == ypar).mean())}

    def resid_var(Z, groups):
        """層內（groups 的每一格）減掉平均、再對 X 做合併迴歸之後的殘差變異（每局）。groups = None → 只迴歸。"""
        if groups is None:
            g = np.zeros(n, dtype=np.int64)
        else:
            g, _ = codes_of(groups)
        G = g.max() + 1
        cnt = np.bincount(g, minlength=G).astype(float)
        zm = np.stack([np.bincount(g, weights=Z[:, c], minlength=G) for c in range(3)], axis=1) / cnt[:, None]
        xm = np.stack([np.bincount(g, weights=X[:, c], minlength=G) for c in range(2)], axis=1) / cnt[:, None]
        Zc = Z - zm[g]
        Xc = X - xm[g]
        beta = np.linalg.lstsq(Xc, Zc, rcond=None)[0]
        r = Zc - Xc @ beta
        dof = n - G - 2
        return ((r ** 2).sum(axis=0) / max(dof, 1)).tolist(), int(G)

    out['varPaired'] = d.var(axis=0, ddof=1).tolist()
    out['varReg'], _ = resid_var(d, None)
    out['varRegStrata'], _ = resid_var(d, strata.tolist())
    for g in ('G3', 'E1', 'E2'):
        v, G = resid_var(d, [(s, k[g]) for s, k in zip(strata.tolist(), pk)])
        out[f'varRegStrataTraj{g}'] = v
        out[f'cells{g}'] = G
    # 第一局打法的改變
    out['shift'] = {g: tv(dist([k[g] for k in pk]), dist([k[g] for k in vk])) for g in ('G1', 'G3', 'E1', 'E3')}
    out['sameR1'] = float(np.mean([a['E3'] == c['E3'] for a, c in zip(pk, vk)]))
    # 偏差：用變體自己的派隊當鍵、權重 = 母體的派隊分布（等於「把變體放到母體的開局分布下」）
    for g in ('G3', 'E1'):
        pw = dist([k[g] for k in pk])
        cell = defaultdict(list)
        for k, y in zip(vk, yv):
            cell[k[g]].append(y)
        est = np.zeros(3)
        cov = 0.0
        for k, w in pw.items():
            if k in cell:
                est += w * np.mean(RW.onehot(np.array(cell[k])), axis=0)
                cov += w
        est /= max(cov, 1e-12)
        out[f'biasVariantKey{g}'] = (est - RW.onehot(yv).mean(axis=0)).tolist()
        out[f'biasCoverage{g}'] = cov
    return out


def human_like(b, clsb, hkeys, HY, HST):
    """(i) 機器人的結果照真人的派隊分布（G2、G3 類別）重新加權：Σ_t P_真人(t) × 機器人在 t 的平均。"""
    out = {'bot': [float((b == j).mean()) for j in range(3)], 'human': [float((HY == j).mean()) for j in range(3)]}
    for g in ('G1', 'G2', 'G3'):
        bk = [tuple(int(x) if x != '-' else -1 for x in c[:{'G1': 1, 'G2': 2, 'G3': 3}[g]]) for c in clsb]
        cell = defaultdict(lambda: np.zeros(3))
        for k, o in zip(bk, b):
            cell[k][o] += 1
        hk = [k[g] for k in hkeys]
        hw = dist(hk)
        est = np.zeros(3)
        cov = 0.0
        thin = 0.0
        for k, w in hw.items():
            c = cell.get(k)
            if c is not None and c.sum() >= 20:
                est += w * c / c.sum()
                cov += w
            else:
                thin += w
        out[g] = {'est': (est / max(cov, 1e-12)).tolist(), 'coverage': cov,
                  'tvBotVsHuman': tv(dist(bk), hw)}
    return out


def branches(bot_branch, hkeys, HY):
    """(iv) 每一條 G3 分支：真人局數 ≥ 30 的分支，真人 vs 機器人（完整 ACD）的三種結局與紅勝差。"""
    hc = defaultdict(lambda: np.zeros(3))
    for k, y in zip(hkeys, HY):
        hc[k['G3']][y] += 1
    nb = sum(v.sum() for v in bot_branch.values())
    nh = len(HY)
    rows = []
    for k, hv in hc.items():
        if hv.sum() < 30:
            continue
        bk = ''.join(str(x) if x >= 0 else '-' for x in k)
        bv = bot_branch.get(bk, np.zeros(3))
        name = '→'.join([C11[k[0]] if k[0] >= 0 else '—', C12[k[1]] if k[1] >= 0 else '—', C13[k[2]] if k[2] >= 0 else '—'])
        rows.append({'branch': name, 'human': int(hv.sum()), 'humanShare': float(hv.sum() / nh), 'humanSplit': (hv / hv.sum()).tolist(),
                     'bot': int(bv.sum()), 'botShare': float(bv.sum() / nb), 'botSplit': (bv / bv.sum()).tolist() if bv.sum() else None})
    rows.sort(key=lambda r: -r['human'])
    return rows


def pp(x, d=1):
    return f'{x * 100:.{d}f}'


def tables_md(res):
    o = ['# RWS 第 5 層：第一局派隊當事後分層（scripts/acdTrajectory.py 產生；docs/ai/rws.md 第 5 節有說明）', '']
    o.append('解釋變異 = 5 折交叉驗證的 R²（三紅、三藍死、三藍活三個指標合起來；不是樣本內）。「配置」= RWS 的層；「＋派隊（加）」= 配置之後再加派隊格子的殘差平均（收縮）；'
             '「＋派隊（交叉）」= 配置 × 派隊的每一格（收縮到配置）。格子數 = 實際出現過的格子。單位：%。')
    o.append('')
    A_ = res['botAcd']
    o.append(f"## 機器人：完整 ACD（{A_['games']:,} 局，類別）")
    o.append('')
    o.append('| 派隊粒度 | 派隊格子 | 配置×派隊格子 | 只有 1 局的格子占的局數 | 配置 | ＋派隊（加） | ＋派隊（交叉） |')
    o.append('|---|---|---|---|---|---|---|')
    for g, name in GRAN[:3]:
        r = A_['gran'][g]
        o.append(f"| {name} | {r['traj']['cells']:,} | {r['cross']['cells']:,} | {pp(r['cross']['gamesInSingletons'])}% | {pp(r['r2Config'], 2)} | {pp(r['r2ConfigTrajAdd'], 2)} | {pp(r['r2ConfigTrajCross'], 2)} |")
    for key, title in (('botTraj', '機器人：精確的隊（base，位置 0..12,599）'), ('humans', '真人（線瓦／面瓦）')):
        if key not in res:
            continue
        R = res[key]
        o.append('')
        o.append(f"## {title}：{R['games']:,} 局")
        if key == 'botTraj':
            o.append('')
            o.append(f"和 ACD 同結局 {pp(R['sameAsAcd'])}%；r1 算出來的類別和分塊檔的類別一致 {pp(R['classAgree'])}%。")
        o.append('')
        o.append('| 派隊粒度 | 派隊格子 | 只有 1 局的格子占的局數 | 配置×派隊格子 | 只有 1 局（配置×派隊） | 只看派隊（比全體平均多的） | 配置 | ＋派隊（加） | ＋派隊（交叉） |')
        o.append('|---|---|---|---|---|---|---|---|---|')
        for g, name in GRAN:
            r = R['gran'][g]
            o.append(f"| {name} | {r['traj']['cells']:,} | {pp(r['traj']['gamesInSingletons'])}% | {r['cross']['cells']:,} | {pp(r['cross']['gamesInSingletons'])}% | "
                     f"{pp(r['r2TrajOnly'] - r['base'], 2)} | {pp(r['r2Config'], 2)} | {pp(r['r2ConfigTrajAdd'], 2)} | {pp(r['r2ConfigTrajCross'], 2)} |")
    if 'botTraj' in res and res['botTraj'].get('ab'):
        o.append('')
        o.append('## A/B：成對差（變體 − 母體）的每局變異（×10⁴，三紅／三藍死／三藍活）')
        o.append('')
        o.append('| 變體 | 配對 | 同結局 | 只成對 | ＋母體結果迴歸 | ＋層 | ＋母體派隊 G3 | ＋母體派隊 E1 | ＋母體派隊 E2 | 第一局打法改變（TV：G3／E1／E3） | 第一局完全一樣 |')
        o.append('|---|---|---|---|---|---|---|---|---|---|---|')
        f = lambda v: '／'.join(f'{x * 1e4:.0f}' for x in v)  # noqa: E731
        for v, r in res['botTraj']['ab'].items():
            o.append(f"| {v} | {r['pairs']:,} | {pp(r['sameOutcome'])}% | {f(r['varPaired'])} | {f(r['varReg'])} | {f(r['varRegStrata'])} | {f(r['varRegStrataTrajG3'])} | "
                     f"{f(r['varRegStrataTrajE1'])} | {f(r['varRegStrataTrajE2'])} | {pp(r['shift']['G3'])}／{pp(r['shift']['E1'])}／{pp(r['shift']['E3'])}% | {pp(r['sameR1'])}% |")
        o.append('')
        o.append('用變體自己的派隊當鍵、照母體的派隊分布加權（錯的做法）會偏多少（百分點，三紅／三藍死／三藍活）：')
        o.append('')
        for v, r in res['botTraj']['ab'].items():
            o.append(f"- {v}：G3 {'／'.join(pp(x, 2) for x in r['biasVariantKeyG3'])}；E1 {'／'.join(pp(x, 2) for x in r['biasVariantKeyE1'])}（覆蓋 {pp(r['biasCoverageE1'])}%）")
    H = res['humanLike']
    o.append('')
    o.append('## 照真人的派隊分布重新加權的機器人結果（三紅／三藍死／三藍活）')
    o.append('')
    o.append(f"機器人原本 {'／'.join(pp(x) for x in H['bot'])}；真人 {'／'.join(pp(x) for x in H['human'])}。")
    o.append('')
    o.append('| 粒度 | 加權後的機器人 | 真人的派隊有機器人樣本（≥ 20 局）的比例 | 機器人 vs 真人派隊分布的差（TV） |')
    o.append('|---|---|---|---|')
    for g, name in GRAN[:3]:
        r = H[g]
        o.append(f"| {name} | {'／'.join(pp(x) for x in r['est'])} | {pp(r['coverage'])}% | {pp(r['tvBotVsHuman'])}% |")
    o.append('')
    o.append('## 每條開局分支：真人桌 vs 機器人桌（真人 ≥ 30 局的分支）')
    o.append('')
    o.append('紅勝 = 三紅＋三藍死。真人每條分支只有 30–180 局，紅勝的 95% 區間約 ±7～±17 個百分點；差距超過區間的標 *（26 條一起看，偶然出現 1–2 個是正常的）。')
    o.append('')
    o.append('| 1-1 → 1-2 → 1-3 | 真人局數（占比） | 真人 三紅／三藍死／三藍活 | 機器人局數（占比） | 機器人 三紅／三藍死／三藍活 | 紅勝差（機器人 − 真人） |')
    o.append('|---|---|---|---|---|---|')
    for r in res['branches']:
        hs = r['humanSplit']
        bs = r['botSplit']
        gap = (1 - bs[2]) - (1 - hs[2]) if bs else None
        half = 1.96 * ((1 - hs[2]) * hs[2] / r['human']) ** 0.5
        star = '*' if gap is not None and abs(gap) > half else ''
        o.append(f"| {r['branch']} | {r['human']}（{pp(r['humanShare'])}%） | {'／'.join(pp(x, 0) for x in hs)} | {r['bot']:,}（{pp(r['botShare'])}%） | "
                 f"{'／'.join(pp(x, 0) for x in bs) if bs else '—'} | {('+' if gap >= 0 else '') + pp(gap) + star if gap is not None else '—'} |")
    o.append('')
    return '\n'.join(o)


if __name__ == '__main__':
    main()
