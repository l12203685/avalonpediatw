#!/usr/bin/env python3
"""全覆蓋配置（ACD）的「代表性樣本組合」與配置特徵研究（站長 2026-12-02：「你有辦法順便研究一下 真人局不同配置 的遊戲結果分布情形嗎
代表哪些配置是對紅方天生有利/哪些是對藍方天生有利 哪些則是紅藍雙方均衡的 進而找出替代ACD的有效樣本組合(跟撲克軟體piosolver 一樣
他不會全跑 而是先以最有代表性的幾個flop 來衡量EV)」；docs/ai/acd_subset.md）。

  python3 scripts/acdSubset.py extract --in 資料夾[,資料夾…] [--out ../../docs/ai/gap/acd-outcomes.json]
      把 arena-acd.yml 的分塊檔（acd-block-*.json）縮成「每個位置一個字元」的結果檔（R 三紅／K 三藍刺中／B 三藍活），只留機器人局的結果。
  python3 scripts/acdSubset.py study [--outcomes ../../docs/ai/gap/acd-outcomes.json] [--games games_cache.json]
                                     [--state ../../arena/state.json] [--json ../../docs/ai/gap/acd-subset-study.json]
                                     [--md ../../docs/ai/gap/acd-subset-tables.md] [--subset scripts/arena/acd-subset.json] [--draws 200]
      1. 真人局：配置特徵（梅林坐哪、紅方有幾個在 1家～3家…）→ 三紅／三藍死／三藍活，全部與兩邊都強；排列檢定＋多重比較校正（BH、Holm）。
      2. 機器人 ACD（151,200 種發法，每種一局）：同樣的特徵，和真人比方向。
      3. 代表性樣本組合：用特徵模型＋對照局結果排序、系統抽樣、再校準權重；在 12 條沒用來挑樣本的開局線上驗證
         （誤差 vs 完整的線、vs 同樣局數的隨機抽樣、能不能保住 #266 的開局排名）。
      4. 寫出樣本組合檔（位置、配置編號、權重）與彙總表。全部確定（固定的亂數種子），只輸出合計數字、沒有玩家名。

座位 0..9 = 1家..0家（0家 = 第 10 位、第一個湖）。配置編號照 src/arena/fullCoverage.ts 的 decodeConfig；位置 → 配置 = 位置 × 7919 mod 151,200
（scripts/arena/acdStats.ts 的 configAt），所以任何一段連續位置都是均勻抽樣。
"""
import argparse
import glob
import json
import math
import os
import sys

import numpy as np

N = 151200
STRIDE = 7919
SPECIAL = ['merlin', 'percival', 'assassin', 'morgana', 'mordred', 'oberon']
RED_IDX = [2, 3, 4, 5]  # SPECIAL 裡的紅方
ROLE_ZH = {'merlin': '梅林', 'percival': '派西', 'loyal': '忠臣', 'assassin': '刺客', 'morgana': '莫甘娜', 'mordred': '莫德雷德', 'oberon': '奧伯倫'}
ROLES7 = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon']
OUT_CODE = {'R': 0, 'K': 1, 'B': 2}
SEED = 20261202
HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(SERVER))


def seat_label(i):
    return '0家' if i == 9 else f'{i + 1}家'


# ── 配置 ─────────────────────────────────────────────────

def decode_configs(cs):
    """配置編號 → (n, 6) 的座位（0..9），順序 = SPECIAL。和 fullCoverage.ts decodeConfig 相同。"""
    cs = np.asarray(cs, dtype=np.int64)
    n = len(cs)
    used = np.zeros((n, 10), dtype=bool)
    out = np.zeros((n, 6), dtype=np.int64)
    rest = cs.copy()
    for k in range(6):
        base = 10 - k
        d = rest % base
        rest //= base
        free = ~used
        cum = np.cumsum(free, axis=1) - 1
        hit = free & (cum == d[:, None])
        seat = hit.argmax(axis=1)
        out[:, k] = seat
        used[np.arange(n), seat] = True
    return out


def config_at(pos):
    return (np.asarray(pos, dtype=np.int64) * STRIDE) % N


def roles_by_seat(S):
    """(n, 6) 座位 → (n, 10) 角色代碼（ROLES7 的索引）。"""
    n = len(S)
    R = np.full((n, 10), 2, dtype=np.int64)  # loyal
    code = [0, 1, 3, 4, 5, 6]
    for k in range(6):
        R[np.arange(n), S[:, k]] = code[k]
    return R


# ── 特徵 ─────────────────────────────────────────────────

def circ_dist(a, b):
    d = np.abs(a - b) % 10
    return np.minimum(d, 10 - d)


PERMS = [(0, 1, 2), (0, 2, 1), (1, 0, 2), (1, 2, 0), (2, 0, 1), (2, 1, 0)]


def features(S):
    """配置特徵：名稱 → (代碼陣列, 標籤, 說明)。S = (n, 6) 座位。"""
    n = len(S)
    R = roles_by_seat(S)
    red = np.isin(R, [3, 4, 5, 6])
    f = {}
    seat_labels = [seat_label(i) for i in range(10)]
    for k, role in enumerate(SPECIAL):
        f[f'{role}_seat'] = (S[:, k], seat_labels, f'{ROLE_ZH[role]}坐幾家')
    f['red_lead13'] = (red[:, :3].sum(axis=1), ['0 個', '1 個', '2 個', '3 個'], '1家～3家（1-1～1-3 的隊長）裡有幾個紅方')
    f['red_lead15'] = (red[:, :5].sum(axis=1), ['0 個', '1 個', '2 個', '3 個', '4 個'], '1家～5家（第一局 5 位隊長）裡有幾個紅方')
    first_red = red.argmax(axis=1)
    f['first_red'] = (np.minimum(first_red, 4), ['1家', '2家', '3家', '4家', '5家以後'], '第一個紅方隊長坐幾家')
    f['lake0_role'] = (R[:, 9], [ROLE_ZH[r] for r in ROLES7], '0家（第一個湖）是誰')
    f['leader1_role'] = (R[:, 0], [ROLE_ZH[r] for r in ROLES7], '1家（第一位隊長）是誰')
    adj = (red & np.roll(red, -1, axis=1)).sum(axis=1)
    f['red_adj'] = (adj, ['0 對（全分開）', '1 對', '2 對', '3 對（4 紅連坐）'], '紅方相鄰的對數（環狀；越多 = 紅方越坐在一起）')
    m = S[:, 0]
    left = R[np.arange(n), (m - 1) % 10]
    right = R[np.arange(n), (m + 1) % 10]
    f['merlin_red_nb'] = (np.isin(left, [3, 4, 5, 6]).astype(int) + np.isin(right, [3, 4, 5, 6]).astype(int),
                          ['0 個', '1 個', '2 個'], '梅林左右兩邊有幾個紅方')
    order = np.argsort(np.stack([S[:, 1], S[:, 0], S[:, 3]], axis=1), axis=1)  # 派西、梅林、莫甘娜 誰先當隊長
    pcode = np.zeros(n, dtype=np.int64)
    names = ['派', '梅', '娜']
    for i, p in enumerate(PERMS):
        pcode[(order[:, 0] == p[0]) & (order[:, 1] == p[1]) & (order[:, 2] == p[2])] = i
    f['thumb_order'] = (pcode, ['→'.join(names[j] for j in p) for p in PERMS], '派西、梅林、莫甘娜誰先當隊長（照 1家→0家）')
    f['assassin_merlin'] = (circ_dist(S[:, 2], S[:, 0]) - 1, ['隔 1（相鄰）', '隔 2', '隔 3', '隔 4', '隔 5（對面）'], '刺客和梅林的距離（環狀）')
    lead = R[:, :3]
    grp = np.where((lead == 0).any(axis=1), 0, np.where((lead == 1).any(axis=1), 1, 2))
    f['leader_group'] = (grp, ['梅林在1-3家', '派西在1-3家', '其他'], '1家～3家坐了誰（#266 的分組）')
    seen = np.isin(R[:, :3], [3, 4, 6]).sum(axis=1)  # 梅林看得到的紅（刺客、莫甘娜、奧伯倫）
    f['seen_lead13'] = (seen, ['0 個', '1 個', '2 個', '3 個'], '1家～3家裡有幾個梅林看得到的紅（刺客、莫甘娜、奧伯倫）')
    return f


FEATURE_ORDER = ['merlin_seat', 'percival_seat', 'assassin_seat', 'morgana_seat', 'mordred_seat', 'oberon_seat',
                 'red_lead13', 'red_lead15', 'first_red', 'seen_lead13', 'lake0_role', 'leader1_role', 'red_adj',
                 'merlin_red_nb', 'thumb_order', 'assassin_merlin', 'leader_group']


# ── 統計 ─────────────────────────────────────────────────

def gammaincc(a, x):
    """正規化上不完全 gamma Q(a, x)（Numerical Recipes）。"""
    if x <= 0:
        return 1.0
    gln = math.lgamma(a)
    if x < a + 1:
        ap, s, d = a, 1.0 / a, 1.0 / a
        for _ in range(1000):
            ap += 1
            d *= x / ap
            s += d
            if abs(d) < abs(s) * 1e-14:
                break
        return max(0.0, 1.0 - s * math.exp(-x + a * math.log(x) - gln))
    b = x + 1 - a
    c = 1e300
    d = 1 / b
    h = d
    for i in range(1, 1000):
        an = -i * (i - a)
        b += 2
        d = an * d + b
        d = 1e-300 if abs(d) < 1e-300 else d
        c = b + an / c
        c = 1e-300 if abs(c) < 1e-300 else c
        d = 1 / d
        h *= d * c
        if abs(d * c - 1) < 1e-14:
            break
    return math.exp(-x + a * math.log(x) - gln) * h


def chi2_stat(codes, y, m):
    t = np.bincount(codes * 3 + y, minlength=m * 3).reshape(m, 3).astype(float)
    rs = t.sum(axis=1, keepdims=True)
    cs = t.sum(axis=0, keepdims=True)
    e = rs * cs / t.sum()
    ok = e > 0
    return float((((t - e) ** 2)[ok] / e[ok]).sum()), int((rs[:, 0] > 0).sum())


def perm_pvalue(codes, y, m, perms, rng):
    obs, _ = chi2_stat(codes, y, m)
    ge = 0
    for _ in range(perms):
        s, _ = chi2_stat(codes, rng.permutation(y), m)
        if s >= obs - 1e-9:
            ge += 1
    return (ge + 1) / (perms + 1), obs


def bh(ps):
    ps = np.asarray(ps, dtype=float)
    n = len(ps)
    o = np.argsort(ps)
    q = np.empty(n)
    prev = 1.0
    for rank in range(n - 1, -1, -1):
        i = o[rank]
        prev = min(prev, ps[i] * n / (rank + 1))
        q[i] = prev
    return q


def holm(ps):
    ps = np.asarray(ps, dtype=float)
    n = len(ps)
    o = np.argsort(ps)
    adj = np.empty(n)
    run = 0.0
    for rank, i in enumerate(o):
        run = max(run, min(1.0, ps[i] * (n - rank)))
        adj[i] = run
    return adj


def wilson(k, n, z=1.959964):
    if n == 0:
        return (0.0, 0.0, 0.0)
    p = k / n
    den = 1 + z * z / n
    c = (p + z * z / (2 * n)) / den
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return (p, c - h, c + h)


def norm_sf(z):
    return 0.5 * math.erfc(z / math.sqrt(2))


def level_table(codes, y, labels, z_bonf):
    """每個水準：局數、三紅／三藍死／三藍活、紅勝（三紅＋刺中）與 95% 區間、和其他水準比的差與是否顯著（同一特徵內 Bonferroni）。"""
    out = []
    n_all = len(y)
    red_all = int((y != 2).sum())
    for i, lab in enumerate(labels):
        sel = codes == i
        n = int(sel.sum())
        if n == 0:
            out.append({'level': lab, 'n': 0})
            continue
        yy = y[sel]
        r, k, b = (int((yy == j).sum()) for j in range(3))
        p, lo, hi = wilson(r + k, n)
        n2 = n_all - n
        rw2 = red_all - (r + k)
        sig = 0
        diff = 0.0
        if n2 > 0:
            p2 = rw2 / n2
            diff = p - p2
            se = math.sqrt(p * (1 - p) / n + p2 * (1 - p2) / n2) if 0 < p < 1 or 0 < p2 < 1 else 0
            if se > 0 and abs(diff) / se > z_bonf:
                sig = 1 if diff > 0 else -1
        out.append({'level': lab, 'n': n, 'R': r / n, 'K': k / n, 'B': b / n, 'redWin': p, 'redLo': lo, 'redHi': hi,
                    'diff': diff, 'sig': sig})
    return out


def z_for(alpha):
    lo, hi = 0.0, 10.0
    for _ in range(100):
        mid = (lo + hi) / 2
        if norm_sf(mid) * 2 > alpha:
            lo = mid
        else:
            hi = mid
    return hi


def eta2(codes, x, m):
    """x 在特徵水準之間的變異 ÷ 總變異。"""
    cnt = np.bincount(codes, minlength=m).astype(float)
    s = np.bincount(codes, weights=x, minlength=m)
    mu = x.mean()
    ok = cnt > 0
    between = float((cnt[ok] * (s[ok] / cnt[ok] - mu) ** 2).sum())
    total = float(((x - mu) ** 2).sum())
    return between / total if total > 0 else 0.0


def feature_study(S, y, perms, rng, alpha_feature=0.10, exact=False):
    F = features(S)
    rows = []
    for name in FEATURE_ORDER:
        codes, labels, desc = F[name]
        m = len(labels)
        if exact:
            stat, nz = chi2_stat(codes, y, m)
            p = gammaincc((nz - 1) * 2 / 2.0, stat / 2.0)
        else:
            p, stat = perm_pvalue(codes, y, m, perms, rng)
        rows.append({'feature': name, 'desc': desc, 'chi2': stat, 'p': p, 'm': m,
                     'eta2Red': eta2(codes, (y != 2).astype(float), m), 'eta2Blue': eta2(codes, (y == 2).astype(float), m)})
    q = bh([r['p'] for r in rows])
    h = holm([r['p'] for r in rows])
    for r, qq, hh in zip(rows, q, h):
        r['q'] = float(qq)
        r['holm'] = float(hh)
        codes, labels, _ = F[r['feature']]
        zb = z_for(0.05 / r['m'])
        r['levels'] = level_table(codes, y, labels, zb)
        r['passes'] = bool(qq < alpha_feature)
        if not r['passes']:
            for lv in r['levels']:
                lv['sig'] = 0
    return rows


# ── 真人局 ───────────────────────────────────────────────

def load_humans(path):
    d = json.load(open(path, encoding='utf-8'))
    F = d['fields']
    V = d['vocab']
    ix = {f: i for i, f in enumerate(F)}
    seats = d['constants']['seats']  # '1'..'9','0'
    order = d['constants']['configRoleOrder']  # 刺客 莫甘娜 莫德雷德 奧伯倫 派西維爾 梅林
    want = ['梅林', '派西維爾', '刺客', '莫甘娜', '莫德雷德', '奧伯倫']
    pick = [order.index(w) for w in want]
    S, Y, strong = [], [], []
    for g in d['games']:
        cat = V['category'][g[ix['cat']]]
        res = V['outcome'][g[ix['outcome']]]
        if cat not in ('線瓦', '面瓦') or res not in ('三紅', '三藍死', '三藍活'):
            continue
        cfg = str(g[ix['config']] or '')
        if len(cfg) != 6 or len(set(cfg)) != 6 or any(ch not in seats for ch in cfg):
            continue
        s = [seats.index(cfg[j]) for j in pick]
        lu = g[ix['lineup']]
        st = False
        if lu and isinstance(lu[2], list) and len(lu[2]) == 10:
            red = set(cfg[:4])
            bi = [k for k, ch in enumerate(seats) if ch not in red]
            ri = [k for k, ch in enumerate(seats) if ch in red]
            st = sum(lu[2][k] for k in bi) / 6 >= 55 and sum(lu[2][k] for k in ri) / 4 >= 55
        S.append(s)
        Y.append({'三紅': 0, '三藍死': 1, '三藍活': 2}[res])
        strong.append(st)
    return np.array(S, dtype=np.int64), np.array(Y, dtype=np.int64), np.array(strong, dtype=bool)


# ── 機器人 ACD 結果 ───────────────────────────────────────

def extract(args):
    dirs = [x for x in args.inp.split(',') if x]
    files = []
    for d in dirs:
        files += glob.glob(os.path.join(d, '**', '*.json'), recursive=True)
    lines = {}
    seed = None
    for fp in sorted(files):
        try:
            d = json.load(open(fp))
        except (OSError, ValueError):
            continue
        if not isinstance(d, dict) or d.get('format') != 'acd-block':
            continue
        if seed is None:
            seed = d['seed']
        if d['seed'] != seed:
            print(f'略過 {fp}：seed {d["seed"]} 不是 {seed}', file=sys.stderr)
            continue
        for lid, col in d['lines'].items():
            L = lines.setdefault(lid, {})
            for i, ch in enumerate(col['o']):
                pos = d['start'] + i
                if pos in L:
                    raise SystemExit(f'{lid} 位置 {pos} 重複')
                L[pos] = ch
    out = {'schema': 1, 'format': 'acd-outcomes', 'seed': seed,
           'about': 'ACD 每個位置一局的結果（R 三紅／K 三藍刺中／B 三藍活）；位置 → 配置 = 位置 × 7919 mod 151200（acdStats.ts configAt）；'
                    '只有機器人局（10 位 AI騎士_百科），沒有玩家資料。來源：arena-acd.yml 的分塊檔。',
           'lines': {}}
    for lid in sorted(lines, key=lambda k: (k != 'base', k)):
        L = lines[lid]
        lo, hi = min(L), max(L) + 1
        if len(L) != hi - lo:
            raise SystemExit(f'{lid} 的位置不連續')
        out['lines'][lid] = {'from': lo, 'to': hi, 'o': ''.join(L[p] for p in range(lo, hi))}
        print(f'{lid}: 位置 {lo}..{hi - 1}（{hi - lo} 局）')
    with open(args.out, 'w') as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
        fh.write('\n')


def load_outcomes(path):
    d = json.load(open(path))
    lines = {}
    for lid, v in d['lines'].items():
        lines[lid] = (v['from'], np.array([OUT_CODE[c] for c in v['o']], dtype=np.int64))
    return d['seed'], lines


def mulberry(seed):
    h = 0x811c9dc5
    for ch in seed:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xffffffff
    a = h

    def nxt():
        nonlocal a
        a = (a + 0x6d2b79f5) & 0xffffffff
        t = a
        t = ((t ^ (t >> 15)) * (t | 1)) & 0xffffffff
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & 0xffffffff)) & 0xffffffff
        return ((t ^ (t >> 14)) & 0xffffffff) / 4294967296
    return nxt


def load_controls(path):
    """arena/state.json 的全百科對照（另一個 seed、當時的引擎）：配置 → 結果。fullCoverage.ts sampleConfigs。"""
    if not path or not os.path.exists(path):
        return None
    s = json.load(open(path))
    ctl = s.get('controls') or {}
    n = ctl.get('configs', 0)
    outs = ctl.get('outcomes', '')
    if not n or len(outs) != n:
        return None
    u = mulberry(f'arena-v-{s["engineHash"]}|sample')()
    cs = []
    seen = set()
    for j in range(n):
        c = min(N - 1, int(math.floor(((j + u) * N) / n)))
        if c not in seen:
            seen.add(c)
            cs.append(c)
    pairs = [(c, OUT_CODE[o]) for c, o in zip(cs, outs) if o in OUT_CODE]
    return {'engineHash': s['engineHash'], 'configs': np.array([p[0] for p in pairs]), 'y': np.array([p[1] for p in pairs])}


# ── 特徵模型（類別的嶺迴歸，稀疏正規方程） ────────────────────

def model_factors(S, with_pairs=True):
    """因子（代碼, 水準數）：截距、6 張特殊角色 × 座位、兩兩角色的座位組合（15 × 100）、紅方結構特徵。"""
    n = len(S)
    fac = [(np.zeros(n, dtype=np.int64), 1)]
    for k in range(6):
        fac.append((S[:, k], 10))
    if with_pairs:
        for i in range(6):
            for j in range(i + 1, 6):
                fac.append((S[:, i] * 10 + S[:, j], 100))
    F = features(S)
    for name in ('red_lead13', 'red_lead15', 'red_adj', 'merlin_red_nb', 'thumb_order', 'first_red', 'seen_lead13'):
        codes, labels, _ = F[name]
        fac.append((codes, len(labels)))
    return fac


def gram(fac, rows):
    """類別因子的 X'X（稀疏：每一對因子一個 bincount）。"""
    offs = np.cumsum([0] + [m for _, m in fac])
    P = int(offs[-1])
    G = np.zeros((P, P))
    for a, (ca, ma) in enumerate(fac):
        xa = ca[rows]
        for b in range(a, len(fac)):
            cb, mb = fac[b]
            blk = np.bincount(xa * mb + cb[rows], minlength=ma * mb).reshape(ma, mb).astype(float)
            G[offs[a]:offs[a + 1], offs[b]:offs[b + 1]] = blk
            if b != a:
                G[offs[b]:offs[b + 1], offs[a]:offs[a + 1]] = blk.T
    return G


def fit_ridge(fac, rows, ys, lam, G=None):
    """嶺迴歸（截距不懲罰）；回傳每個目標的係數（串接所有因子）。"""
    if G is None:
        G = gram(fac, rows)
    reg = np.full(G.shape[0], float(lam))
    reg[0] = 0.0
    A = G + np.diag(reg)
    coefs = []
    for y in ys:
        rhs = np.concatenate([np.bincount(c[rows], weights=y[rows], minlength=m) for c, m in fac])
        coefs.append(np.linalg.solve(A, rhs))
    return coefs


def predict(fac, coef):
    offs = np.cumsum([0] + [m for _, m in fac])
    out = np.zeros(len(fac[0][0]))
    for a, (c, m) in enumerate(fac):
        out += coef[offs[a]:offs[a + 1]][c]
    return out


def corr(a, b):
    a = np.asarray(a, dtype=float)
    b = np.asarray(b, dtype=float)
    if a.std() == 0 or b.std() == 0:
        return 0.0
    return float(np.corrcoef(a, b)[0, 1])


# ── 代表性樣本組合 ─────────────────────────────────────────

KS = [100, 300, 1000, 3000]
LINE_ORDER = ['S-F-1', 'S-F-2', 'S-F-3', 'S-N-1', 'S-N-2', 'S-F-I', 'S-O-1', 'S-E-2', 'A-N-2', 'T-N-2', 'X-F-1', 'R-R-R']


def sort_order(pR, pB, base_o, K, rng, by_outcome):
    """排序：（可選）先按對照局結果分三群，群內按預測三紅分 ≈√K 段、段內按預測三藍活蛇形排列；加一點亂數打散平手。"""
    n = len(pR)
    jit = rng.random(n) * 1e-9
    bins = max(1, int(round(math.sqrt(K))))
    qR = np.argsort(np.argsort(pR + jit)) * bins // n
    key_b = np.where(qR % 2 == 0, pB, -pB) + jit
    grp = base_o if by_outcome else np.zeros(n, dtype=np.int64)
    return np.lexsort((key_b, qR, grp))


def systematic(order, K, u):
    n = len(order)
    idx = np.floor((u + np.arange(K)) * n / K).astype(np.int64)
    return order[np.minimum(idx, n - 1)]


def rake(cells_list, targets_list, iters=50):
    """類別邊際的反覆比例調整：cells_list[j] = 每個樣本的類別代碼，targets_list[j] = 該類別的母體比例。權重和 = 1。"""
    n = len(cells_list[0])
    w = np.full(n, 1.0 / n)
    for _ in range(iters):
        for cells, tgt in zip(cells_list, targets_list):
            cur = np.bincount(cells, weights=w, minlength=len(tgt))
            fac = np.where(cur > 0, tgt / np.where(cur > 0, cur, 1), 1.0)
            w = w * fac[cells]
        w = w / w.sum()
    return w


def spearman(a, b):
    ra = np.argsort(np.argsort(a)).astype(float)
    rb = np.argsort(np.argsort(b)).astype(float)
    return corr(ra, rb)


def estimate(sel, w, ys):
    return np.array([[float((w * (y[sel] == j)).sum()) for j in range(3)] for y in ys])


DESIGNS = ['srs', 'srs-c', 'sys-f', 'sys-fc', 'sys-fo']


def draw(design, K, pR, pB, base_o, shares, rng):
    """一次抽樣：回傳（樣本索引, 權重）。"""
    n = len(pR)
    if design.startswith('srs'):
        sel = rng.choice(n, size=K, replace=False)
    else:
        order = sort_order(pR, pB, base_o, K, rng, by_outcome=(design == 'sys-fo'))
        sel = systematic(order, K, rng.random())
    if design in ('srs-c', 'sys-fc', 'sys-fo'):
        w = rake([base_o[sel]], [shares])
    else:
        w = np.full(K, 1.0 / K)
    return sel, w


def design_eval(design, K, pR, pB, base_o, ys, rng, draws, rank=False):
    """一種抽法、一個 K：draws 次抽樣。誤差 = 估計 − 這個池子的完整值（每條線、每種結局）。
    成對差 = Σw(這條線 − 對照) − 完整的差（對照也在樣本上重打時用；對照的完整 ACD 已知時，差的誤差就是這條線本身的誤差）。"""
    L = len(ys)
    truth = np.array([[float((y == j).mean()) for j in range(3)] for y in ys])
    shares = np.array([float((base_o == j).mean()) for j in range(3)])
    tdiff = truth - shares[None, :]
    errs = np.zeros((draws, L, 3))
    derrs = np.zeros((draws, L))
    rho_b, rho_r, xworst, basebest = [], [], 0, 0
    for d in range(draws):
        sel, w = draw(design, K, pR, pB, base_o, shares, rng)
        est = estimate(sel, w, ys)
        eb = np.array([float((w * (base_o[sel] == j)).sum()) for j in range(3)])
        errs[d] = est - truth
        derrs[d] = (est[:, 2] - eb[2]) - tdiff[:, 2]
        if rank:
            bd = est[:, 2] - shares[2]
            rho_b.append(spearman(bd, tdiff[:, 2]))
            rho_r.append(spearman(est[:, 0], truth[:, 0]))
            xworst += int(np.argmax(est[:, 0]) == np.argmax(truth[:, 0]))
            basebest += int((bd < 0).all())
    rmse = np.sqrt((errs ** 2).mean(axis=0))
    out = {'design': design, 'K': K, 'draws': draws, 'rmse': rmse.mean(axis=0).tolist(),
           'diffRmse': float(np.sqrt((derrs ** 2).mean()))}
    if rank:
        out.update({'spearmanBlueDiff': float(np.mean(rho_b)), 'spearmanThreeRed': float(np.mean(rho_r)),
                    'worstThreeRedFound': xworst / draws, 'baseBeatsAll': basebest / draws})
    return out


def select_subset(K, pR, pB, base_o, target_shares):
    """正式的樣本組合（確定的：固定亂數、起點 0.5）：按特徵模型的預測蛇形排序、系統抽樣（= 很細的分層），
    再把權重校準到完整 ACD 對照（base）的三紅／三藍死／三藍活比例（同一個 seed 的對照結果當輔助變數）。"""
    rng = np.random.default_rng([SEED, K])
    order = sort_order(pR, pB, base_o, K, rng, by_outcome=False)
    sel = systematic(order, K, 0.5)
    w = rake([base_o[sel]], [target_shares])
    o = np.argsort(sel)
    return sel[o], w[o]


def study(args):
    rng = np.random.default_rng(SEED)
    seed, lines = load_outcomes(args.outcomes)
    if 'base' not in lines or lines['base'][0] != 0 or len(lines['base'][1]) != N:
        raise SystemExit('結果檔裡要有完整的對照（base，151,200 局）')
    b = lines['base'][1]
    pos = np.arange(N)
    cfg = config_at(pos)
    S = decode_configs(cfg)
    res = {'schema': 1, 'seed': seed, 'humans': {}, 'bots': {}, 'model': {}, 'subset': {}}

    # 1. 真人局
    HS, HY, HST = load_humans(args.games)
    res['humans']['games'] = int(len(HY))
    res['humans']['strongGames'] = int(HST.sum())
    res['humans']['split'] = [float((HY == j).mean()) for j in range(3)]
    res['humans']['strongSplit'] = [float((HY[HST] == j).mean()) for j in range(3)]
    res['humans']['all'] = feature_study(HS, HY, args.perms, rng)
    res['humans']['strong'] = feature_study(HS[HST], HY[HST], args.perms, rng)
    print(f'真人局 {len(HY)}（兩邊都強 {HST.sum()}）', file=sys.stderr)

    # 2. 機器人 ACD（完整對照）
    res['bots']['games'] = N
    res['bots']['split'] = [float((b == j).mean()) for j in range(3)]
    res['bots']['base'] = feature_study(S, b, 0, rng, exact=True)
    # 同一個配置、不同開局線之間的相關（= 配置本身決定結果的程度的上限）
    pool_ids = [k for k in LINE_ORDER if k in lines and lines[k][0] == 0]
    P = min(len(lines[k][1]) for k in pool_ids)
    line_y = [lines[k][1][:P] for k in pool_ids]
    base_pool = b[:P]
    cross = {}
    for name, f in (('threeRed', lambda y: y == 0), ('merlinKilled', lambda y: y == 1), ('threeBlue', lambda y: y == 2), ('redWin', lambda y: y != 2)):
        M = np.array([f(y) for y in line_y], dtype=float)
        C = np.corrcoef(M)
        Lc = len(M)
        cross[name] = {'linesMean': float((C.sum() - Lc) / (Lc * (Lc - 1))), 'withBase': float(np.mean([corr(f(base_pool), m) for m in M]))}
    res['bots']['sameConfigCorr'] = cross
    # 人機方向：每個特徵各水準「紅勝 − 全體」的加權相關
    for key in ('all', 'strong'):
        hrows = res['humans'][key]
        hsplit = res['humans']['split' if key == 'all' else 'strongSplit']
        for hr, br in zip(hrows, res['bots']['base']):
            hx, bx, wts = [], [], []
            for hl, bl in zip(hr['levels'], br['levels']):
                if hl.get('n', 0) > 0 and bl.get('n', 0) > 0:
                    hx.append(hl['redWin'] - (1 - hsplit[2]))
                    bx.append(bl['redWin'] - (1 - res['bots']['split'][2]))
                    wts.append(hl['n'])
            hx, bx, wts = np.array(hx), np.array(bx), np.array(wts, dtype=float)
            if len(hx) > 2:
                mh = (wts * hx).sum() / wts.sum()
                mb = (wts * bx).sum() / wts.sum()
                cov = (wts * (hx - mh) * (bx - mb)).sum()
                den = math.sqrt((wts * (hx - mh) ** 2).sum() * (wts * (bx - mb) ** 2).sum())
                hr['botCorr'] = float(cov / den) if den > 0 else 0.0
            else:
                hr['botCorr'] = None

    # 3. 特徵模型：只用對照局位置 P..151,199 訓練（12 條開局線與對照的位置 0..P−1 都沒用到）
    fac = model_factors(S, with_pairs=True)
    tr = np.arange(P, N)
    G = gram(fac, tr)
    targets = [(b == 0).astype(float), (b == 2).astype(float)]
    best = None
    lam_rows = []
    for lam in (10, 30, 100, 300, 1000):
        co = fit_ridge(fac, tr, targets, lam, G)
        pr = [predict(fac, c) for c in co]
        score = (corr(pr[0][:P], targets[0][:P]) + corr(pr[1][:P], targets[1][:P])) / 2
        lam_rows.append({'lambda': lam, 'heldoutBaseCorr': score})
        if best is None or score > best[0]:
            best = (score, lam, pr, co)
    _, lam, (pR_all, pB_all), best_co = best
    # 機器人模型套到真人局的配置：機器人認為越對藍有利的配置，真人是不是也越常三藍活？（五等分，切點用完整 ACD 的預測）
    hfac = model_factors(HS, with_pairs=True)
    hpB = predict(hfac, best_co[1])
    cuts = np.quantile(pB_all, [0.2, 0.4, 0.6, 0.8])
    hq = np.searchsorted(cuts, hpB)
    byq = []
    for qi in range(5):
        lo_hi = [float(np.quantile(pB_all, qi * 0.2)), float(np.quantile(pB_all, (qi + 1) * 0.2))]
        row = {'quintile': qi + 1, 'botPredBlue': lo_hi, 'botMeanBlue': float(pB_all[np.searchsorted(cuts, pB_all) == qi].mean())}
        for key, sel in (('all', np.ones(len(HY), dtype=bool)), ('strong', HST)):
            m = sel & (hq == qi)
            yy = HY[m]
            row[key] = {'n': int(m.sum()), 'split': [float((yy == j).mean()) if len(yy) else 0.0 for j in range(3)],
                        'blueCi': list(wilson(int((yy == 2).sum()), int(len(yy)))[1:])}
        byq.append(row)
    res['humans']['byBotPred'] = byq
    res['humans']['botPredCorr'] = {'all': corr(hpB, HY == 2), 'strong': corr(hpB[HST], HY[HST] == 2)}
    res['model'] = {'lambda': lam, 'grid': lam_rows, 'factors': len(fac), 'columns': int(G.shape[0]),
                    'trainPositions': [P, N],
                    'corrLines': {'threeRed': float(np.mean([corr(pR_all[:P], y == 0) for y in line_y])),
                                  'threeBlue': float(np.mean([corr(pB_all[:P], y == 2) for y in line_y]))},
                    'corrBasePool': {'threeRed': corr(pR_all[:P], base_pool == 0), 'threeBlue': corr(pB_all[:P], base_pool == 2)},
                    'sdPred': {'threeRed': float(pR_all.std()), 'threeBlue': float(pB_all.std())}}
    ctl = load_controls(args.state)
    if ctl is not None:
        pc = np.argsort(cfg)  # 配置 → 位置
        cpos = pc[ctl['configs']]
        yc = ctl['y']
        res['model']['controls'] = {
            'engineHash': ctl['engineHash'], 'games': int(len(yc)),
            'split': [float((yc == j).mean()) for j in range(3)],
            'corrModel': {'threeRed': corr(pR_all[cpos], yc == 0), 'threeBlue': corr(pB_all[cpos], yc == 2)},
            'corrBaseSameConfig': {'threeRed': corr(b[cpos] == 0, yc == 0), 'threeBlue': corr(b[cpos] == 2, yc == 2)},
        }
    print(f'特徵模型 λ={lam}：和開局線的相關 三紅 {res["model"]["corrLines"]["threeRed"]:.3f}、三藍活 {res["model"]["corrLines"]["threeBlue"]:.3f}', file=sys.stderr)

    # 4. 驗證：在 12 條開局線（沒用來挑樣本）上比較抽法
    pR, pB = pR_all[:P], pB_all[:P]
    base_shares_pool = np.array([float((base_pool == j).mean()) for j in range(3)])
    evals = []
    for K in KS:
        for design in DESIGNS:
            r = design_eval(design, K, pR, pB, base_pool, line_y, np.random.default_rng([SEED, K, DESIGNS.index(design)]), args.draws, rank=True)
            evals.append(r)
            print(f'K={K} {design}: RMSE 三紅 {r["rmse"][0] * 100:.2f} 三藍死 {r["rmse"][1] * 100:.2f} 三藍活 {r["rmse"][2] * 100:.2f}；'
                  f'成對差 {r["diffRmse"] * 100:.2f}；外灑 {r["worstThreeRedFound"]:.2f} 對照贏 {r["baseBeatsAll"]:.2f}', file=sys.stderr)
    # 第二組驗證：另一個 seed、現在的引擎（arena/state.json 的全百科對照），池子 = 那些配置
    if ctl is not None:
        cev = []
        cpR, cpB, cb = pR_all[cpos], pB_all[cpos], b[cpos]
        for K in (100, 300):
            for design in DESIGNS:
                r = design_eval(design, K, cpR, cpB, cb, [yc], np.random.default_rng([SEED, 7, K, DESIGNS.index(design)]), args.draws * 5)
                cev.append(r)
                print(f'對照池 K={K} {design}: RMSE {r["rmse"][0] * 100:.2f}／{r["rmse"][1] * 100:.2f}／{r["rmse"][2] * 100:.2f}；成對差 {r["diffRmse"] * 100:.2f}', file=sys.stderr)
        res['subset']['controlEvals'] = cev
    res['subset']['evals'] = evals
    res['subset']['pool'] = P
    res['subset']['lines'] = pool_ids
    # 排名的上限：池子本身（25,200）分兩半的排名一致程度
    half = [np.arange(0, P // 2), np.arange(P // 2, P)]  # 位置是雜湊排列：前後兩半都是均勻抽樣（奇偶位置不行：奇偶 = 梅林座位的奇偶）
    hb = []
    hr3 = []
    for h in half:
        est = np.array([[float((y[h] == j).mean()) for j in range(3)] for y in line_y])
        eb = np.array([float((base_pool[h] == j).mean()) for j in range(3)])
        hb.append(est[:, 2] - eb[2])
        hr3.append(est[:, 0])
    res['subset']['poolHalfSpearman'] = {'blueDiff': spearman(hb[0], hb[1]), 'threeRed': spearman(hr3[0], hr3[1])}
    truth = {k: [float((y == j).mean()) for j in range(3)] for k, y in zip(pool_ids, line_y)}
    res['subset']['truth'] = truth
    res['subset']['basePool'] = base_shares_pool.tolist()

    # 5. 正式的樣本組合（每個 K 一組；權重校準到完整 ACD 的對照結果比例）
    full_shares = np.array(res['bots']['split'])
    subsets = {}
    actual = []
    for K in KS:
        sel, w = select_subset(K, pR, pB, base_pool, full_shares)
        subsets[K] = (sel, w)
        est = estimate(sel, w, line_y)
        eb = np.array([float((w * (base_pool[sel] == j)).sum()) for j in range(3)])
        tr_ = np.array([truth[k] for k in pool_ids])
        bd = est[:, 2] - eb[2]
        tbd = tr_[:, 2] - base_shares_pool[2]
        actual.append({'K': K, 'baseEst': eb.tolist(), 'maxAbsErr': float(np.abs(est - tr_).max()), 'rmse': np.sqrt(((est - tr_) ** 2).mean(axis=0)).tolist(),
                       'lineEst': {k: est[i].tolist() for i, k in enumerate(pool_ids)},
                       'spearmanBlueDiff': spearman(bd, tbd), 'spearmanThreeRed': spearman(est[:, 0], tr_[:, 0]),
                       'weightRange': [float(w.min() * K), float(w.max() * K)]})
    res['subset']['actual'] = actual

    out = {'schema': 1, 'format': 'acd-subset', 'seed': seed,
           'about': 'ACD 代表性樣本組合（docs/ai/acd_subset.md）：每組 = 位置（acdStats.ts configAt：配置 = 位置 × 7919 mod 151200）、配置編號、權重（和 = 1）。'
                    '用同一個 seed 打這些配置，加權平均 ≈ 完整 151,200 局的結果；權重已校準到完整 ACD 對照（base）的三紅／三藍死／三藍活比例。'
                    '對照引擎改了以後權重仍可用（樣本是按配置特徵挑的），只是對照結果那一層的校準要用新的對照重算。',
           'fullBaseSplit': full_shares.tolist(), 'subsets': {}}
    for K, (sel, w) in subsets.items():
        out['subsets'][str(K)] = {'positions': sel.tolist(), 'configs': cfg[sel].tolist(), 'weights': [round(float(x), 9) for x in w]}
    with open(args.subset, 'w') as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
        fh.write('\n')
    with open(args.json, 'w') as fh:
        json.dump(res, fh, ensure_ascii=False, indent=1)
        fh.write('\n')
    md = tables_md(res)
    with open(args.md, 'w') as fh:
        fh.write(md)
    print(md)


# ── 表格 ─────────────────────────────────────────────────

def pc(x, d=1):
    return f'{x * 100:.{d}f}'


def pval(p):
    if p < 0.001:
        return '<0.001'
    return f'{p:.3f}'


DESIGN_ZH = {'srs': '隨機抽樣', 'srs-c': '隨機＋對照校準', 'sys-f': '特徵排序', 'sys-fc': '特徵排序＋對照校準', 'sys-fo': '對照分群＋特徵排序＋校準'}


def tables_md(res):
    H = res['humans']
    B = res['bots']
    out = []
    out.append(f'<!-- 由 packages/server/scripts/acdSubset.py study 產生；不要手改 -->')
    out.append('')
    out.append(f'### A. 整體（三紅／三藍死／三藍活）')
    out.append('')
    out.append('| 資料 | 局數 | 三紅 | 三藍死 | 三藍活 | 紅勝（三紅＋刺中） |')
    out.append('|---|---|---|---|---|---|')
    for name, n, sp in (('真人（線瓦／面瓦）', H['games'], H['split']), ('真人兩邊都強', H['strongGames'], H['strongSplit']),
                        ('機器人 ACD 對照', B['games'], B['split'])):
        out.append(f'| {name} | {n} | {pc(sp[0])}% | {pc(sp[1])}% | {pc(sp[2])}% | {pc(sp[0] + sp[1])}% |')
    out.append('')
    out.append('### B. 哪些配置特徵和結果有關（每個特徵一個檢定）')
    out.append('')
    out.append('p = 排列檢定（真人；4,000 次）或卡方（機器人）；q = Benjamini–Hochberg 校正（17 個特徵一起）；Holm = 更嚴的校正。'
               '機器人 η² = 這個特徵解釋了「紅勝」多少比例的變異（一局一個配置）。人機相關 = 各水準紅勝偏離整體的方向，真人（全部）和機器人的加權相關。')
    out.append('')
    out.append('| 特徵 | 真人全部 p／q／Holm | 兩邊都強 p／q | 機器人 p | 機器人 η²（紅勝） | 人機相關 |')
    out.append('|---|---|---|---|---|---|')
    for ha, hs, bb in zip(H['all'], H['strong'], B['base']):
        mark = ' **✓**' if ha['q'] < 0.10 else ''
        mark2 = ' **✓**' if hs['q'] < 0.10 else ''
        bc = '—' if ha.get('botCorr') is None else f'{ha["botCorr"]:+.2f}'
        out.append(f'| {ha["desc"]} | {pval(ha["p"])}／{pval(ha["q"])}／{pval(ha["holm"])}{mark} | {pval(hs["p"])}／{pval(hs["q"])}{mark2} | '
                   f'{pval(bb["p"])} | {bb["eta2Red"] * 100:.2f}% | {bc} |')
    out.append('')
    out.append('### C. 各水準：紅勝（三紅＋刺中）%')
    out.append('')
    out.append('格子 = 局數：紅勝% [95% 區間]；▲ = 對紅有利、▼ = 對藍有利（和其他水準比，同一特徵內 Bonferroni 校正，而且整個特徵要先過 q < 0.10）。機器人每格約 1.5 萬局，±0.8 個百分點。')
    for ha, hs, bb in zip(H['all'], H['strong'], B['base']):
        out.append('')
        out.append(f'**{ha["desc"]}**')
        out.append('')
        out.append('| 水準 | 真人全部 | 兩邊都強 | 機器人 ACD | 機器人 三紅／三藍死／三藍活 |')
        out.append('|---|---|---|---|---|')
        for la, ls, lb in zip(ha['levels'], hs['levels'], bb['levels']):
            def cell(lv):
                if not lv.get('n'):
                    return '—'
                arrow = ' ▲' if lv['sig'] > 0 else (' ▼' if lv['sig'] < 0 else '')
                return f'{lv["n"]}：{pc(lv["redWin"], 0)}% [{pc(lv["redLo"], 0)}, {pc(lv["redHi"], 0)}]{arrow}'
            barrow = ' ▲' if lb.get('sig', 0) > 0 else (' ▼' if lb.get('sig', 0) < 0 else '')
            bcell = f'{pc(lb["redWin"])}%{barrow}' if lb.get('n') else '—'
            bsplit = f'{pc(lb["R"])}／{pc(lb["K"])}／{pc(lb["B"])}' if lb.get('n') else '—'
            out.append(f'| {la["level"]} | {cell(la)} | {cell(ls)} | {bcell} | {bsplit} |')
    bq = res['humans'].get('byBotPred')
    if bq:
        out.append('')
        out.append('### C2. 機器人認為的先天優劣，真人局也一樣嗎（整個配置一起看）')
        out.append('')
        bc = res['humans']['botPredCorr']
        out.append(f'把機器人的特徵模型（第 D 節）套到真人局的配置，照「機器人預測的三藍活」分五等分（切點用完整 ACD）。'
                   f'真人每一局的三藍活和機器人預測的相關：全部 {bc["all"]:+.3f}、兩邊都強 {bc["strong"]:+.3f}。')
        out.append('')
        out.append('| 五等分 | 機器人預測三藍活 | 真人全部：局數、三紅／三藍死／三藍活 [三藍活 95%] | 兩邊都強 |')
        out.append('|---|---|---|---|')
        for r in bq:
            def hc(x):
                if not x['n']:
                    return '—'
                sp = x['split']
                return f'{x["n"]}：{pc(sp[0], 0)}／{pc(sp[1], 0)}／{pc(sp[2], 0)} [{pc(x["blueCi"][0], 0)}, {pc(x["blueCi"][1], 0)}]'
            name = ['最對紅有利', '偏紅', '中間', '偏藍', '最對藍有利'][r['quintile'] - 1]
            out.append(f'| {r["quintile"]}（{name}） | {pc(r["botMeanBlue"])}% | {hc(r["all"])} | {hc(r["strong"])} |')
    M = res['model']
    out.append('')
    out.append('### D. 配置本身決定多少結果（機器人）')
    out.append('')
    cc = B['sameConfigCorr']
    out.append(f'同一個配置、同一個 seed、不同開局線（12 條，位置 0..{res["subset"]["pool"] - 1}）兩局結果的相關：'
               f'三紅 {cc["threeRed"]["linesMean"]:.3f}、三藍死 {cc["merlinKilled"]["linesMean"]:.3f}、三藍活 {cc["threeBlue"]["linesMean"]:.3f}、紅勝 {cc["redWin"]["linesMean"]:.3f}'
               f'（和對照比：{cc["threeRed"]["withBase"]:.3f}／{cc["merlinKilled"]["withBase"]:.3f}／{cc["threeBlue"]["withBase"]:.3f}／{cc["redWin"]["withBase"]:.3f}）。')
    out.append(f'特徵模型（{M["factors"]} 組類別、{M["columns"]} 欄，嶺迴歸 λ = {M["lambda"]}，只用對照的位置 {M["trainPositions"][0]}..{M["trainPositions"][1] - 1} 訓練）'
               f'和 12 條開局線的相關：三紅 {M["corrLines"]["threeRed"]:.3f}、三藍活 {M["corrLines"]["threeBlue"]:.3f}。')
    if 'controls' in M:
        c = M['controls']
        out.append(f'另一個 seed、較新的引擎（arena/state.json 的全百科對照 {c["games"]} 局，引擎 {c["engineHash"]}）：特徵模型的相關 三紅 {c["corrModel"]["threeRed"]:.3f}、'
                   f'三藍活 {c["corrModel"]["threeBlue"]:.3f}；同一配置的 ACD 對照局結果的相關 三紅 {c["corrBaseSameConfig"]["threeRed"]:.3f}、三藍活 {c["corrBaseSameConfig"]["threeBlue"]:.3f}。')
    out.append('')
    ev = res['subset']['evals']
    out.append(f'### E. 樣本組合的誤差：12 條開局線（沒用來挑樣本；每格重抽 {ev[0]["draws"]} 次）')
    out.append('')
    out.append('RMSE = 估計值和「這條線完整 25,200 局」的差（百分點，12 條線平均）；倍數 = 隨機抽樣的變異 ÷ 這種抽法的變異（= 同樣的誤差少跑幾倍的局）；'
               '成對差 = 對照也在樣本上重打時，「三藍活差 vs 對照」的 RMSE；外灑認出 = 三紅最高的線（X-F-1）排第一的比例；對照贏全部 = 12 條線的三藍活都估得比對照低的比例（完整結果：是）。')
    out.append('')
    out.append('| K | 抽法 | RMSE 三紅／三藍死／三藍活 | 倍數 三紅／三藍死／三藍活 | 成對差 RMSE | 外灑認出 | 對照贏全部 |')
    out.append('|---|---|---|---|---|---|---|')

    def vrf_row(r, rows):
        srs = next(x for x in rows if x['K'] == r['K'] and x['design'] == 'srs')
        return [(srs['rmse'][j] / r['rmse'][j]) ** 2 for j in range(3)]
    for r in ev:
        v = vrf_row(r, ev)
        out.append(f'| {r["K"]} | {DESIGN_ZH[r["design"]]} | {pc(r["rmse"][0], 2)}／{pc(r["rmse"][1], 2)}／{pc(r["rmse"][2], 2)} | '
                   f'{v[0]:.2f}／{v[1]:.2f}／{v[2]:.2f} | {pc(r["diffRmse"], 2)} | {pc(r["worstThreeRedFound"], 0)}% | {pc(r["baseBeatsAll"], 0)}% |')
    cev = res['subset'].get('controlEvals')
    if cev:
        c = res['model']['controls']
        out.append('')
        out.append(f'**另一個 seed、現在的引擎**（arena/state.json 的全百科對照 {c["games"]} 局；池子 = 這 {c["games"]} 個配置；只有一條「線」，所以重抽次數 × 5）：')
        out.append('')
        out.append('| K | 抽法 | RMSE 三紅／三藍死／三藍活 | 倍數 三紅／三藍死／三藍活 | 成對差 RMSE |')
        out.append('|---|---|---|---|---|')
        for r in cev:
            v = vrf_row(r, cev)
            out.append(f'| {r["K"]} | {DESIGN_ZH[r["design"]]} | {pc(r["rmse"][0], 2)}／{pc(r["rmse"][1], 2)}／{pc(r["rmse"][2], 2)} | '
                       f'{v[0]:.2f}／{v[1]:.2f}／{v[2]:.2f} | {pc(r["diffRmse"], 2)} |')
    hs = res['subset']['poolHalfSpearman']
    out.append('')
    out.append(f'上限：完整的 25,200 局分兩半（各 12,600 局），兩半的排名相關 三藍活差 {hs["blueDiff"]:.2f}、三紅 {hs["threeRed"]:.2f}。')
    out.append('')
    out.append('### F. 正式樣本組合（scripts/arena/acd-subset.json）在 12 條線上的實際誤差')
    out.append('')
    out.append('| K | 對照估計 三紅／三藍死／三藍活 | 12 條線 RMSE 三紅／三藍死／三藍活 | 最大誤差 | 排名 三藍活差／三紅 | 權重範圍（× 1/K） |')
    out.append('|---|---|---|---|---|---|')
    for a in res['subset']['actual']:
        out.append(f'| {a["K"]} | {pc(a["baseEst"][0])}／{pc(a["baseEst"][1])}／{pc(a["baseEst"][2])} | {pc(a["rmse"][0], 2)}／{pc(a["rmse"][1], 2)}／{pc(a["rmse"][2], 2)} | '
                   f'{pc(a["maxAbsErr"], 2)} | {a["spearmanBlueDiff"]:.2f}／{a["spearmanThreeRed"]:.2f} | {a["weightRange"][0]:.2f}–{a["weightRange"][1]:.2f} |')
    out.append('')
    return '\n'.join(out)


# ── 主程式 ───────────────────────────────────────────────

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    e = sub.add_parser('extract')
    e.add_argument('--in', dest='inp', required=True)
    e.add_argument('--out', default=os.path.join(REPO, 'docs', 'ai', 'gap', 'acd-outcomes.json'))
    s = sub.add_parser('study')
    s.add_argument('--outcomes', default=os.path.join(REPO, 'docs', 'ai', 'gap', 'acd-outcomes.json'))
    s.add_argument('--games', default=os.path.join(SERVER, 'games_cache.json'))
    s.add_argument('--state', default=os.path.join(REPO, 'arena', 'state.json'))
    s.add_argument('--json', default=os.path.join(REPO, 'docs', 'ai', 'gap', 'acd-subset-study.json'))
    s.add_argument('--md', default=os.path.join(REPO, 'docs', 'ai', 'gap', 'acd-subset-tables.md'))
    s.add_argument('--subset', default=os.path.join(HERE, 'arena', 'acd-subset.json'))
    s.add_argument('--draws', type=int, default=200)
    s.add_argument('--perms', type=int, default=4000)
    a = ap.parse_args()
    if a.cmd == 'extract':
        extract(a)
    else:
        study(a)


if __name__ == '__main__':
    main()
