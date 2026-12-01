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


def fit_ridge(fac, rows, ys, lam):
    """回傳每個目標的係數（串接所有因子）。"""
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
    reg = np.full(P, lam)
    reg[0] = 0.0
    G += np.diag(reg)
    coefs = []
    for y in ys:
        rhs = np.concatenate([np.bincount(c[rows], weights=y[rows], minlength=m) for c, m in fac])
        coefs.append(np.linalg.solve(G, rhs))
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
