#!/usr/bin/env python3
"""有代表性的權重樣本（RWS，Representative Weighted Sample；站長 2026-12-02：「從這樣的結果分布 你覺得具代表性的特徵化有意義樣本
該怎麼做 從ACD => 有代表性的權重樣本 (Representive Weighted Sample = RWS)」；docs/ai/rws.md）。

四層降低誤差，每一層分開量：
  1. 分層＋精確權重：0家 是誰 × 1家～3家 幾個紅 × 其中幾個梅林看得到 × 梅林坐哪一區（5家／0家／1–4家／6–9家），
     太小的格子併到最像的鄰格；每層權重 = 這一層在 151,200 種配置裡的個數 ÷ 151,200（全部數過一遍，精確，沒有模擬）。
  2. Neyman 配置：每層打幾局 ∝ 層的大小 × 層內結果的分散程度（三種結局一起算：1 − Σp²，用完整 ACD 對照）；
     層內照其他角色的座位（或特徵模型的預測）排好，系統抽樣。
  3. 共同亂數：變體和母體打同一批配置、同一個 seed（每個決策的亂數由 seed、座位、局面決定，局面一樣就做一樣的事），比成對差。
  4. 迴歸估計（輔助變數）：同一個配置、同一個 seed 的完整 ACD 對照結果已知（docs/ai/gap/acd-outcomes.json），
     估計 = 樣本平均 − β ×（樣本的對照平均 − 完整 ACD 的對照平均），每層的對照平均都是精確的。

  python3 scripts/acdRws.py build    [--outcomes ../../docs/ai/gap/acd-outcomes.json] [--out scripts/arena/acd-rws.json]
      數層的大小、配置局數、挑配置，寫出 RWS 檔（位置、配置、層、權重、對照結果；seed 與每局的 seed 規則）。
  python3 scripts/acdRws.py validate [--draws 200] [--fresh 分塊資料夾[,…]] [--json ../../docs/ai/gap/rws-study.json] [--md ../../docs/ai/gap/rws-tables.md]
      在 12 條沒用來挑樣本的開局線（位置 0..25,199）上重抽驗證每一層的效果；有 --fresh 時另外用新跑的引擎變體
      （arena-acd.yml 的分塊：base、變體、另一個 seed 的 base）算成對差的誤差。全部確定（固定的亂數種子）、只有合計數字。
  python3 scripts/acdRws.py pack --in 分塊資料夾[,…] --out ../../docs/ai/gap/rws-fresh/名稱.json
      把分塊檔縮成一個檔（位置、結局、類別、第一局派隊），放進 repo，validate --fresh 與 acdTrajectory.py --traj 讀它（只有機器人局）。

座位 0..9 = 1家..0家。位置 → 配置 = 位置 × 7919 mod 151,200（scripts/arena/acdStats.ts configAt）。
"""
import argparse
import glob
import json
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import acdSubset as A  # noqa: E402  同一個資料夾：配置解碼、特徵、結果檔、特徵模型

N = A.N
SEED = 20261203
KS = [300, 1000, 3000]
BUILD_KS = [300, 1000, 3000, 20000]  # 20,000：要看 ±0.5 個百分點的成對差時（docs/ai/rws.md 第 3 節）
HERE = A.HERE
REPO = A.REPO
ROLE_ZH = A.ROLE_ZH
ROLES7 = A.ROLES7
MG_ZH = ['梅林5家', '梅林0家', '梅林1–4家', '梅林6–9家']
OUT_ZH = ['三紅', '三藍死', '三藍活']
Z95 = 1.959964


# ── 層 ─────────────────────────────────────────────────

def raw_cells(S):
    """原始格子：(0家角色, 1–3家紅方數, 其中梅林看得到的數, 梅林區)。"""
    R = A.roles_by_seat(S)
    red13 = np.isin(R[:, :3], [3, 4, 5, 6]).sum(axis=1)
    seen13 = np.isin(R[:, :3], [3, 4, 6]).sum(axis=1)
    lake0 = R[:, 9]
    m = S[:, 0]
    mg = np.where(m == 4, 0, np.where(m == 9, 1, np.where(m < 4, 2, 3)))
    return np.stack([lake0, red13, seen13, mg], axis=1)


def cell_label(c):
    lake0, red13, seen13, mg = (int(x) for x in c)
    return f'0家{ROLE_ZH[ROLES7[lake0]]}／1–3家{red13}紅（看得到{seen13}）／{MG_ZH[mg]}'


def merge_cells(cells, y, min_n):
    """把太小的格子併到最像的鄰格（確定的）：先找同一個 0家角色、同一個 1–3家紅方數的格子，再放寬到同一個 0家角色、再到全部；
    「最像」= 對照（完整 ACD）的三種結局比例最接近，平手取個數小的、再取編號小的。回傳（每個配置的層編號, 層的原始格子清單）。"""
    keys, inv = np.unique(cells, axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    G = len(keys)
    cnt = np.bincount(inv, minlength=G).astype(float)
    sums = np.stack([np.bincount(inv, weights=(y == j).astype(float), minlength=G) for j in range(3)], axis=1)
    groups = {g: [g] for g in range(G)}
    alive = set(range(G))
    while True:
        small = [g for g in alive if cnt[g] < min_n]
        if not small:
            break
        g = min(small, key=lambda x: (cnt[x], x))
        share = sums[g] / cnt[g]
        best = None
        for level in (2, 1, 0):
            cands = [h for h in alive if h != g and all(keys[groups[h][0]][i] == keys[g][i] for i in range(level))]
            if cands:
                best = min(cands, key=lambda h: (float(np.abs(sums[h] / cnt[h] - share).sum()), cnt[h], h))
                break
        groups[best].extend(groups[g])
        cnt[best] += cnt[g]
        sums[best] += sums[g]
        cnt[g] = 0
        alive.discard(g)
        del groups[g]
    order = sorted(alive, key=lambda g: tuple(int(v) for v in keys[min(groups[g])]))
    sid = np.full(G, -1, dtype=np.int64)
    members = []
    for i, g in enumerate(order):
        for m in groups[g]:
            sid[m] = i
        members.append(sorted(groups[g]))
    return sid[inv], [[keys[m] for m in mem] for mem in members]


def strata_for(cells, y, K):
    """K 對應的層：每層至少 2N/K 個配置（Neyman 配置每層至少 2 局，才算得出層內變異）。"""
    return merge_cells(cells, y, int(math.ceil(2 * N / K)))


def gini(y, h, H):
    """每層的 1 − Σp²（三種結局一起的變異 = 三個指標變異的和）。"""
    cnt = np.bincount(h, minlength=H).astype(float)
    p = np.stack([np.bincount(h, weights=(y == j).astype(float), minlength=H) for j in range(3)], axis=1) / np.maximum(cnt, 1)[:, None]
    return 1 - (p ** 2).sum(axis=1), p


def allocate(Nh, sigma, K, min_n=2):
    """Neyman：n_h ∝ N_h σ_h，每層至少 min_n、最多 N_h；最大餘數法湊成 K。"""
    Nh = np.asarray(Nh, dtype=float)
    a = Nh * np.maximum(sigma, 1e-9)
    n = np.minimum(np.maximum(min_n, np.floor(K * a / a.sum())), Nh).astype(np.int64)
    while n.sum() != K:
        free = n < Nh
        if n.sum() < K:
            gap = K * a / a.sum() - n
            gap[~free] = -np.inf
            n[int(np.argmax(gap))] += 1
        else:
            gap = n - K * a / a.sum()
            gap[n <= min_n] = -np.inf
            n[int(np.argmax(gap))] -= 1
    return n


def proportional(Nh, K, min_n=2):
    return allocate(Nh, np.ones(len(Nh)), K, min_n)


# ── 層內排序（次要特徵） ───────────────────────────────────

def serpentine_key(S):
    """其他角色座位的蛇形字典序：刺客 → 派西 → 莫甘娜 → 奧伯倫 → 莫德雷德 → 梅林；前一位是奇數時下一位倒過來排（相鄰的配置只差一個座位）。"""
    key = np.zeros(len(S), dtype=np.int64)
    for k in (2, 1, 3, 5, 4, 0):
        d = S[:, k]
        key = key * 10 + np.where(key % 2 == 0, d, 9 - d)
    return key


def pred_key(pR, pB, h, nh_alloc):
    """特徵模型的預測（#287 的嶺迴歸）：每層照預測三紅分 √n_h 段、段內照預測三藍活蛇形排列。"""
    key = np.zeros(len(pR))
    for s in np.unique(h):
        idx = np.where(h == s)[0]
        nb = max(1, int(round(math.sqrt(nh_alloc[s]))))
        q = np.argsort(np.argsort(pR[idx], kind='stable'), kind='stable') * nb // len(idx)
        key[idx] = q * 10 + np.where(q % 2 == 0, pB[idx], -pB[idx])
    return key


def systematic_in_strata(h, key, nh, u, rng=None):
    """每層照 key 排好，系統抽樣 n_h 個（起點 u；u=None 時每層各自亂數起點）。回傳樣本索引（照層、再照 key）。"""
    out = []
    order = np.lexsort((key, h))
    hs = h[order]
    starts = np.searchsorted(hs, np.arange(len(nh)))
    ends = np.searchsorted(hs, np.arange(len(nh)), side='right')
    for s in range(len(nh)):
        m = ends[s] - starts[s]
        if nh[s] == 0 or m == 0:
            continue
        uu = rng.random() if u is None else u
        idx = np.floor((uu + np.arange(nh[s])) * m / nh[s]).astype(np.int64)
        out.append(order[starts[s] + np.minimum(idx, m - 1)])
    return np.concatenate(out)


def random_in_strata(h, nh, rng):
    out = []
    for s in range(len(nh)):
        idx = np.where(h == s)[0]
        if nh[s] and len(idx):
            out.append(rng.choice(idx, size=min(nh[s], len(idx)), replace=False))
    return np.concatenate(out)


# ── 估計（和 scripts/arena/acdRws.ts estimateRws 同一套公式） ─────────────

def onehot(y):
    return np.stack([(y == j).astype(float) for j in range(3)], axis=-1)


def estimate(Y, x, h, W, Xbar, reg=True, separate=False):
    """Y = (L, n, 3) 目標（結局指標或成對差）；x = (n,) 對照結果代碼；h = (n,) 層；W = 層權重（只算有樣本的層再正規化）；
    Xbar = (H, 3) 每層完整 ACD 的對照比例。回傳 (L, 3) 估計。
    迴歸：y = a_h + βᵀ(x_R, x_B)；合併 β（層內離差、權重 W_h/n_h）或每層各自的 β（separate；層內樣本 < 6 時用合併的）。"""
    H = len(W)
    nh = np.bincount(h, minlength=H).astype(float)
    live = nh > 0
    Wn = np.where(live, W, 0)
    Wn = Wn / Wn.sum()
    X = onehot(x)[:, [0, 2]]
    ybar = np.stack([np.stack([np.bincount(h, weights=Y[l, :, c], minlength=H) for c in range(3)], axis=1) for l in range(Y.shape[0])]) / np.maximum(nh, 1)[None, :, None]
    xbar = np.stack([np.bincount(h, weights=X[:, c], minlength=H) for c in range(2)], axis=1) / np.maximum(nh, 1)[:, None]
    strat = (Wn[None, :, None] * ybar).sum(axis=1)
    if not reg:
        return strat
    Xc = X - xbar[h]
    Yc = Y - ybar[:, h, :]
    w = (Wn / np.maximum(nh, 1))[h]
    Sxx = (Xc * w[:, None]).T @ Xc
    Sxy = np.einsum('n,na,lnc->lac', w, Xc, Yc)
    if abs(np.linalg.det(Sxx)) < 1e-12:
        return strat
    beta = np.einsum('ab,lbc->lac', np.linalg.inv(Sxx), Sxy)  # (L, 2, 3)
    dx = xbar - Xbar[:, [0, 2]]  # (H, 2)
    if not separate:
        adj = np.einsum('h,ha,lac->lc', Wn, dx, beta)
        return strat - adj
    adj = np.zeros_like(strat)
    for s in range(H):
        if not live[s]:
            continue
        b = beta
        if nh[s] >= 6:
            m = h == s
            Ss = Xc[m].T @ Xc[m]
            if abs(np.linalg.det(Ss)) > 1e-9:
                b = np.einsum('ab,lbc->lac', np.linalg.inv(Ss), np.einsum('na,lnc->lac', Xc[m], Yc[:, m, :]))
        adj += Wn[s] * np.einsum('a,lac->lc', dx[s], b)
    return strat - adj


# ── build ───────────────────────────────────────────────

def load_base(path):
    seed, lines = A.load_outcomes(path)
    if 'base' not in lines or lines['base'][0] != 0 or len(lines['base'][1]) != N:
        raise SystemExit('結果檔裡要有完整的對照（base，151,200 局）')
    return seed, lines


def base_setup(outcomes):
    seed, lines = load_base(outcomes)
    b = lines['base'][1]
    pos = np.arange(N)
    S = A.decode_configs(A.config_at(pos))
    return seed, lines, b, S, raw_cells(S)


def design_strata(cells, b, K):
    h, members = strata_for(cells, b, K)
    H = len(members)
    Nh = np.bincount(h, minlength=H)
    sig2, p = gini(b, h, H)
    return h, members, Nh, np.sqrt(sig2), p


def build(args):
    seed, _, b, S, cells = base_setup(args.outcomes)
    key = serpentine_key(S)
    cfg = A.config_at(np.arange(N))
    out = {
        'schema': 1, 'format': 'acd-rws', 'seed': seed, 'gameSeed': '{seed}|c{config}', 'population': N,
        'about': ('有代表性的權重樣本（docs/ai/rws.md）。層 = 0家 是誰 × 1家～3家 幾個紅 × 其中幾個梅林看得到 × 梅林坐哪一區（小格併到最像的鄰格）；'
                  'N = 這一層在 151,200 種配置裡的個數（精確）、ctrl = 這一層完整 ACD 對照（seed 同上、10 位 AI騎士_百科）的三紅／三藍死／三藍活比例；'
                  '每層局數照 Neyman（N × √(1 − Σctrl²)）、層內照其他角色座位的蛇形順序系統抽樣（起點 0.5）；weights = 層權重 ÷ 層內局數；'
                  'control = 這個配置的 ACD 對照結果（R／K／B）。每局的 seed = gameSeed（和 arena:acd 一樣），同一個 seed 打變體與母體 = 共同亂數。'),
        'controlSplit': [float((b == j).mean()) for j in range(3)],
        'designs': {},
    }
    for K in BUILD_KS:
        h, members, Nh, sig, p = design_strata(cells, b, K)
        nh = allocate(Nh, sig, K)
        sel = systematic_in_strata(h, key, nh, 0.5)
        o = np.lexsort((sel, h[sel]))
        sel = sel[o]
        W = Nh / N
        out['designs'][str(K)] = {
            'strata': [{'label': '；'.join(cell_label(c) for c in mem), 'N': int(Nh[s]), 'n': int(nh[s]),
                        'ctrl': [round(float(v), 6) for v in p[s]]} for s, mem in enumerate(members)],
            'positions': [int(x) for x in sel],
            'configs': [int(cfg[x]) for x in sel],
            'stratum': [int(h[x]) for x in sel],
            'control': ''.join('RKB'[b[x]] for x in sel),
            'weights': [float(W[h[x]] / nh[h[x]]) for x in sel],
        }
        print(f'K = {K}：{len(members)} 層（最小 {Nh.min()} 個配置），每層 {nh.min()}–{nh.max()} 局', file=sys.stderr)
    with open(args.out, 'w') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
        f.write('\n')
    print(f'→ {args.out}', file=sys.stderr)


# ── validate ────────────────────────────────────────────

def ridge_preds(S, b, P):
    """#287 的特徵模型（嶺迴歸、只用位置 P.. 訓練），給「層內照預測排序」與 #287 的抽法用。"""
    fac = A.model_factors(S, with_pairs=True)
    tr = np.arange(P, N)
    co = A.fit_ridge(fac, tr, [(b == 0).astype(float), (b == 2).astype(float)], 100)
    return A.predict(fac, co[0]), A.predict(fac, co[1])


DESIGNS = [
    ('srs', '隨機抽樣'),
    ('srs-reg', '隨機＋迴歸（第 4 層）'),
    ('prop', '分層、比例配置、層內隨機（第 1 層）'),
    ('ney', '分層、Neyman、層內隨機（第 1＋2 層）'),
    ('ney-sys', '分層、Neyman、層內座位系統抽樣（第 1＋2 層）'),
    ('ney-sysp', '分層、Neyman、層內照特徵模型系統抽樣'),
    ('ney-sys-reg', 'RWS：分層＋Neyman＋座位系統＋迴歸（第 1＋2＋4 層）'),
    ('ney-sys-sreg', '同上，每層各自的 β'),
    ('ney-sysp-reg', '分層＋Neyman＋特徵模型系統＋迴歸'),
    ('acd287', '#287 的抽法（特徵排序＋對照校準）'),
]


def pool_design(h_pool, b_pool, K):
    """池子裡的設計：層權重 = 池子裡各層的比例（對應完整 ACD 的精確權重），Neyman 用池子裡的對照變異。"""
    H = int(h_pool.max()) + 1
    Nh = np.bincount(h_pool, minlength=H)
    keep = Nh > 0
    remap = np.cumsum(keep) - 1
    h = remap[h_pool]
    Nh = Nh[keep]
    sig2, p = gini(b_pool, h, len(Nh))
    return h, Nh, np.sqrt(sig2), p


def draw_sample(design, K, ctx, rng):
    """一次抽樣（池子的索引）與它用的層編號、層權重。"""
    P = ctx['P']
    hK, NhK, sigK, pK = ctx['strata'][K]
    W = NhK / NhK.sum()
    if design.startswith('srs'):
        sel = rng.choice(P, size=K, replace=False)
        return sel, np.zeros(K, dtype=np.int64), np.ones(1), ctx['ctrl_all'][None, :]
    if design == 'acd287':
        sel, w = A.draw('sys-fc', K, ctx['pR'], ctx['pB'], ctx['b'], ctx['ctrl_all'], rng)
        return sel, w, None, None
    nh = proportional(NhK, K) if design == 'prop' else allocate(NhK, sigK, K)
    if design in ('prop', 'ney'):
        sel = random_in_strata(hK, nh, rng)
    elif design.startswith('ney-sysp'):
        sel = systematic_in_strata(hK, ctx['pkey'][K], nh, None, rng)
    else:
        sel = systematic_in_strata(hK, ctx['skey'], nh, None, rng)
    return sel, hK[sel], W, pK


def run_estimate(design, sel, hs, W, Xbar, Yall, ctx):
    if design == 'acd287':
        w = hs  # 權重
        Ys = onehot(Yall[:, sel])
        return np.einsum('k,lkc->lc', w, Ys)
    Ys = onehot(Yall[:, sel])
    reg = design.endswith('reg')
    return estimate(Ys, ctx['b'][sel], hs, W, Xbar, reg=reg, separate=design.endswith('sreg'))


def emulate(ctx, Yall, draws, rng, designs):
    """每種抽法、每個 K：draws 次。回傳 MSE（L, 3）。誤差 = 估計 − 池子的完整值。"""
    truth = np.stack([[(y == j).mean() for j in range(3)] for y in Yall])
    res = {}
    for K in KS:
        for d, _ in designs:
            errs = np.zeros((draws,) + truth.shape)
            for t in range(draws):
                sel, hs, W, Xbar = draw_sample(d, K, ctx, rng)
                errs[t] = run_estimate(d, sel, hs, W, Xbar, Yall, ctx) - truth
            res[(d, K)] = errs
    return truth, res


def make_ctx(S_pool, b_pool, cells_full, b_full, P, pR=None, pB=None):
    ctx = {'P': P, 'b': b_pool, 'skey': serpentine_key(S_pool), 'strata': {}, 'pkey': {},
           'ctrl_all': np.array([(b_pool == j).mean() for j in range(3)]), 'pR': pR, 'pB': pB}
    for K in KS:
        h_full, _ = strata_for(cells_full, b_full, K)
        ctx['strata'][K] = pool_design(h_full[:P], b_pool, K)
        if pR is not None:
            hK, NhK, sigK, _ = ctx['strata'][K]
            ctx['pkey'][K] = pred_key(pR, pB, hK, allocate(NhK, sigK, K))
    return ctx


def summarize_lines(truth, res, P, line_ids, base_idx=None):
    """把 MSE 換成「無限母體」的標準誤：每格 MSE ÷ (1 − K/P)（有限母體校正），再開根號。
    回傳 {design: {K: {abs: [三種結局的 SE（12 條線平均的 MSE 再開根號）], pairBase: 成對差（線 − 對照）, pairLines: 線兩兩成對差}}}。"""
    out = {}
    for (d, K), errs in res.items():
        fpc = 1 - K / P
        mse = (errs ** 2).mean(axis=0) / fpc  # (L, 3)
        idx = [i for i in range(len(line_ids)) if i != base_idx]
        ent = {'abs': np.sqrt(mse[idx].mean(axis=0)).tolist()}
        # 線兩兩成對差（同一批配置、同一個 seed）：誤差 = 誤差_a − 誤差_b
        pe = []
        for i in range(len(idx)):
            for j in range(i + 1, len(idx)):
                pe.append(((errs[:, idx[i], :] - errs[:, idx[j], :]) ** 2).mean(axis=0) / fpc)
        ent['pairLines'] = np.sqrt(np.mean(pe, axis=0)).tolist() if pe else None
        out.setdefault(d, {})[K] = ent
    return out


def var_components(Y, b_pool, ctx, K):
    """解析的每局變異（無限母體），給新跑的引擎變體用：
    srs = 整體變異；prop = Σ W_h S_h²；ney = Σ W_h² S_h² / (n_h/K)；reg = 同上但 S_h² 換成迴歸殘差的層內變異；srsreg = 整體迴歸殘差。
    Y = (n, 3) 每個配置的目標（結局指標或成對差）。回傳每種 (3,) 的「K × 變異」。"""
    hK, NhK, sigK, _ = ctx['strata'][K]
    H = len(NhK)
    W = NhK / NhK.sum()
    nh = allocate(NhK, sigK, K)
    X = onehot(b_pool)[:, [0, 2]]

    def within(Z, h):
        cnt = np.bincount(h, minlength=H).astype(float)
        mu = np.stack([np.bincount(h, weights=Z[:, c], minlength=H) for c in range(Z.shape[1])], axis=1) / np.maximum(cnt, 1)[:, None]
        ss = np.stack([np.bincount(h, weights=(Z[:, c] - mu[h, c]) ** 2, minlength=H) for c in range(Z.shape[1])], axis=1)
        s2 = ss / np.maximum(cnt - 1, 1)[:, None]
        pooled = ss.sum(axis=0) / max(1.0, (cnt - 1).clip(min=0).sum())
        s2[cnt < 2] = pooled
        return s2

    def resid(Z, h):
        cnt = np.bincount(h, minlength=H).astype(float)
        xm = np.stack([np.bincount(h, weights=X[:, c], minlength=H) for c in range(2)], axis=1) / np.maximum(cnt, 1)[:, None]
        zm = np.stack([np.bincount(h, weights=Z[:, c], minlength=H) for c in range(3)], axis=1) / np.maximum(cnt, 1)[:, None]
        Xc = X - xm[h]
        Zc = Z - zm[h]
        beta = np.linalg.lstsq(Xc, Zc, rcond=None)[0]
        return Z - X @ beta

    var_all = Y.var(axis=0, ddof=1)
    one = np.zeros(len(Y), dtype=np.int64)
    Xc = X - X.mean(axis=0)
    beta = np.linalg.lstsq(Xc, Y - Y.mean(axis=0), rcond=None)[0]
    srsreg = (Y - X @ beta).var(axis=0, ddof=1)
    s2 = within(Y, hK)
    r2 = within(resid(Y, hK), hK)
    del one
    return {
        'srs': var_all, 'srsreg': srsreg,
        'prop': (W[:, None] * s2).sum(axis=0),
        'ney': ((W ** 2)[:, None] * s2 / (nh / K)[:, None]).sum(axis=0),
        'reg': ((W ** 2)[:, None] * r2 / (nh / K)[:, None]).sum(axis=0),
    }


def load_fresh(dirs):
    files = []
    for d in dirs:
        files += sorted(glob.glob(os.path.join(d, '**', '*.json'), recursive=True))
    lines = {}
    seed = None
    variants = {}
    for f in files:
        blk = json.load(open(f))
        if blk.get('format') != 'acd-block':
            continue
        seed = seed or blk['seed']
        variants.update(blk.get('variants') or {})
        for lid, col in blk['lines'].items():
            m = lines.setdefault(lid, {})
            for k, ch in enumerate(col['o']):
                pos = blk['positions'][k] if blk.get('positions') else blk['start'] + k
                m[pos] = A.OUT_CODE[ch]
    return seed, variants, lines


def validate(args):
    rng = np.random.default_rng(SEED)
    seed, lines, b, S, cells = base_setup(args.outcomes)
    res = {'schema': 1, 'seed': seed, 'draws': args.draws, 'designs': dict(DESIGNS)}
    # 層的描述（每個 K）
    res['strata'] = {}
    for K in KS:
        h, members, Nh, sig, p = design_strata(cells, b, K)
        nh = allocate(Nh, sig, K)
        eta = []
        for j in range(3):
            x = (b == j).astype(float)
            mu = np.bincount(h, weights=x) / Nh
            eta.append(float(((mu[h] - x.mean()) ** 2).mean() / x.var()))
        res['strata'][K] = {'count': len(members), 'minN': int(Nh.min()), 'maxN': int(Nh.max()), 'minN_h': int(nh.min()), 'maxN_h': int(nh.max()),
                            'eta2Base': eta, 'sigmaRange': [float(sig.min()), float(sig.max())],
                            'neymanVsProp': float((((Nh / N) * sig).sum()) ** 2 / ((Nh / N) * sig ** 2).sum())}
    # 1. 12 條開局線（位置 0..P−1）
    ids = [k for k in A.LINE_ORDER if k in lines and lines[k][0] == 0]
    P = min(len(lines[k][1]) for k in ids)
    Yall = np.stack([lines[k][1][:P] for k in ids] + [b[:P]])
    print('特徵模型…', file=sys.stderr)
    pR, pB = ridge_preds(S, b, P)
    ctx = make_ctx(S[:P], b[:P], cells, b, P, pR[:P], pB[:P])
    print(f'12 條線 × {args.draws} 次…', file=sys.stderr)
    truth, em = emulate(ctx, Yall, args.draws, rng, DESIGNS)
    res['lines'] = {'ids': ids, 'pool': P, 'byDesign': summarize_lines(truth, em, P, ids + ['base'], base_idx=len(ids))}
    # 成對差（線 − 對照）：對照的完整 ACD 已知（母體不用重打），誤差 = 這條線的誤差 − 對照的誤差（迴歸時對照的估計 = 精確值）
    pb = {}
    for (d, K), errs in em.items():
        fpc = 1 - K / P
        e = errs[:, :len(ids), :] - errs[:, len(ids):len(ids) + 1, :]
        pb.setdefault(d, {})[K] = np.sqrt(((e ** 2).mean(axis=0) / fpc).mean(axis=0)).tolist()
    res['lines']['pairBase'] = pb
    # 不成對（兩邊各自隨機抽 K 個配置、各自的局）：Var(線)/K + Var(對照)/K
    unp = {}
    for K in KS:
        v = np.array([[(y == j).var() for j in range(3)] for y in Yall[:len(ids)]]).mean(axis=0) + np.array([(b[:P] == j).var() for j in range(3)])
        unp[K] = np.sqrt(v / K).tolist()
    res['lines']['unpaired'] = unp
    # 2. 新跑的引擎變體
    if args.fresh:
        res['fresh'] = fresh_study(args, b, S, cells, pR, pB, rng)
    if args.json:
        with open(args.json, 'w') as f:
            json.dump(res, f, ensure_ascii=False, indent=1, default=float)
            f.write('\n')
    if args.md:
        with open(args.md, 'w') as f:
            f.write(tables_md(res))
    print('完成', file=sys.stderr)


def fresh_study(args, b, S, cells, pR, pB, rng):
    fseed, variants, fl = load_fresh(args.fresh.split(','))
    pos = sorted(set.intersection(*[set(v.keys()) for v in fl.values()]))
    pos = np.array(pos, dtype=np.int64)
    P = len(pos)
    if not np.array_equal(pos, np.arange(P)):
        raise SystemExit('新跑的池子要是連續的位置 0..P−1')
    Y = {k: np.array([v[p] for p in pos]) for k, v in fl.items()}
    out = {'seed': fseed, 'variants': variants, 'pool': P, 'lines': sorted(Y.keys())}
    same = {}
    if 'base' in Y:
        same['baseVsAcd'] = float((Y['base'] == b[:P]).mean())
    for k in Y:
        same[k] = {j: float((Y[k] == Y[j]).mean()) for j in Y}
    out['sameOutcome'] = same
    out['split'] = {k: [float((y == j).mean()) for j in range(3)] for k, y in Y.items()}
    ctx = make_ctx(S[:P], b[:P], cells, b, P, pR[:P], pB[:P])
    bp = b[:P]
    oh = {k: onehot(y) for k, y in Y.items()}
    X = onehot(bp)
    targets = {}
    for k in Y:
        if k != 'base':
            targets[f'abs:{k}'] = oh[k]
    vlist = [k for k in Y if k not in ('base', 'S2')]
    for v in vlist:
        targets[f'crn:{v}-base'] = oh[v] - X  # 母體 = ACD 對照（同一個 seed、引擎相同；不用重打）
        if 'S2' in Y:
            targets[f'seed:{v}-S2'] = oh[v] - oh['S2']  # 同一批配置、不同 seed（沒有共同亂數）
    for i, v in enumerate(vlist):
        for w in vlist[i + 1:]:
            targets[f'crn:{v}-{w}'] = oh[v] - oh[w]  # 兩個都和 ACD 不同的引擎（母體也要重打）
    comp = {}
    for name, T in targets.items():
        comp[name] = {K: {k: v.tolist() for k, v in var_components(T, bp, ctx, K).items()} for K in KS}
    out['varPerGame'] = comp
    # 不成對：變體、母體各自獨立抽配置（各 K 局）
    unp = {}
    for v in vlist:
        unp[f'{v}-base'] = (oh[v].var(axis=0, ddof=1) + X.var(axis=0, ddof=1)).tolist()
    out['unpairedVarPerGame'] = unp
    # 實測（重抽）核對解析式：K = 300、1000（有限母體校正）
    emu = {}
    Yall = np.stack([Y[k] for k in sorted(Y)])
    keys = sorted(Y)
    truth, em = emulate(ctx, Yall, args.draws, rng, [d for d in DESIGNS if d[0] in ('srs', 'srs-reg', 'ney-sys', 'ney-sys-reg', 'acd287')])
    for (d, K), errs in em.items():
        fpc = 1 - K / P
        ent = {}
        for i, k in enumerate(keys):
            ent[f'abs:{k}'] = np.sqrt((errs[:, i, :] ** 2).mean(axis=0) / fpc).tolist()
            if k != 'base' and 'base' in keys:
                e = errs[:, i, :] - errs[:, keys.index('base'), :]
                ent[f'crn:{k}-base(rerun)'] = np.sqrt((e ** 2).mean(axis=0) / fpc).tolist()
        emu.setdefault(d, {})[K] = ent
    out['emulated'] = emu
    return out


# ── 表格 ───────────────────────────────────────────────

def pp(x, d=2):
    return f'{x * 100:.{d}f}'


def tables_md(res):
    o = ['# RWS 的驗證表（scripts/acdRws.py validate 產生；docs/ai/rws.md 有說明）', '']
    o.append('標準誤（SE）都是「無限母體」的值（重抽的 MSE 除掉有限母體校正 1 − K/池子大小），單位：百分點。95% 區間 ≈ ±1.96 SE。')
    o.append('')
    o.append('## 層')
    o.append('')
    o.append('| K | 層數 | 每層配置數 | 每層局數 | 層解釋的對照變異（三紅／三藍死／三藍活） | Neyman 比比例配置省 |')
    o.append('|---|---|---|---|---|---|')
    for K, s in res['strata'].items():
        o.append(f"| {K} | {s['count']} | {s['minN']:,}–{s['maxN']:,} | {s['minN_h']}–{s['maxN_h']} | "
                 f"{'／'.join(pp(e, 1) + '%' for e in s['eta2Base'])} | {(1 - s['neymanVsProp']) * 100:.1f}% |")
    L = res['lines']
    o.append('')
    o.append(f"## 12 條開局線（位置 0..{L['pool'] - 1:,}，每條 {L['pool']:,} 局；沒有用來挑樣本；每格重抽 {res['draws']} 次）")
    o.append('')
    o.append('### 結局本身（三種結局的 SE，12 條線平均）')
    o.append('')
    o.append('| 抽法 | ' + ' | '.join(f'K = {K}' for K in KS) + ' | 倍數（K = 1000，隨機的變異 ÷ 這個） |')
    o.append('|---|' + '---|' * (len(KS) + 1))
    srs = L['byDesign']['srs']
    for d, name in DESIGNS:
        if d not in L['byDesign']:
            continue
        row = L['byDesign'][d]
        cells = ['／'.join(pp(x) for x in row[K]['abs']) for K in KS]
        f = '／'.join(f"{(a / b) ** 2:.2f}" for a, b in zip(srs[1000]['abs'], row[1000]['abs']))
        o.append(f'| {name} | ' + ' | '.join(cells) + f' | {f} |')
    o.append('')
    o.append('### 成對差（線 − 對照；對照 = 同一個 seed 的完整 ACD，母體不用重打）')
    o.append('')
    o.append('| 抽法 | ' + ' | '.join(f'K = {K}' for K in KS) + ' |')
    o.append('|---|' + '---|' * len(KS))
    o.append('| 不成對（兩邊各自隨機抽、各自的局） | ' + ' | '.join('／'.join(pp(x) for x in L['unpaired'][K]) for K in KS) + ' |')
    for d, name in DESIGNS:
        if d not in L['pairBase']:
            continue
        o.append(f'| {name}（同一批配置、同一個 seed） | ' + ' | '.join('／'.join(pp(x) for x in L['pairBase'][d][K]) for K in KS) + ' |')
    o.append('')
    o.append('### 成對差（線 − 線，66 對平均；兩邊都要打，對照只當輔助變數）')
    o.append('')
    o.append('| 抽法 | ' + ' | '.join(f'K = {K}' for K in KS) + ' |')
    o.append('|---|' + '---|' * len(KS))
    for d, name in DESIGNS:
        row = L['byDesign'].get(d)
        if row and row[KS[0]]['pairLines']:
            o.append(f'| {name} | ' + ' | '.join('／'.join(pp(x) for x in row[K]['pairLines']) for K in KS) + ' |')
    F = res.get('fresh')
    if F:
        o.append('')
        o.append(f"## 新跑的引擎變體（seed `{F['seed']}`，位置 0..{F['pool'] - 1:,}）")
        o.append('')
        o.append('變體：' + '、'.join(f'`{v}`' for v in F['variants'].values()) + '。base 和 ACD 同一局的比例：'
                 + (pp(F['sameOutcome'].get('baseVsAcd', float('nan')), 1) + '%' if 'baseVsAcd' in F['sameOutcome'] else '—') + '。')
        o.append('')
        o.append('| 線 | 三紅／三藍死／三藍活 | 和 base 同結局 |')
        o.append('|---|---|---|')
        for k, sp in F['split'].items():
            o.append(f"| {k} | {'／'.join(pp(x, 1) for x in sp)} | {pp(F['sameOutcome'][k].get('base', 0), 1)}% |")
        o.append('')
        o.append('每局變異（K × SE²，三紅／三藍死／三藍活，×10⁴）；SE = √(這個 ÷ K)。K = 1000 的層。')
        o.append('')
        o.append('| 目標 | 不成對 | 隨機 | 隨機＋迴歸 | 分層比例 | 分層 Neyman | RWS（＋迴歸） |')
        o.append('|---|---|---|---|---|---|---|')
        for name, comp in F['varPerGame'].items():
            c = comp[1000]
            un = '—'
            if name.startswith('crn:') and name.endswith('-base'):
                un = '／'.join(f'{x * 1e4:.0f}' for x in F['unpairedVarPerGame'][name[4:]])
            fmt = lambda v: '／'.join(f'{x * 1e4:.0f}' for x in v)  # noqa: E731
            o.append(f"| {name} | {un} | {fmt(c['srs'])} | {fmt(c['srsreg'])} | {fmt(c['prop'])} | {fmt(c['ney'])} | {fmt(c['reg'])} |")
    o.append('')
    return '\n'.join(o)


def pack(args):
    """把 arena-acd.yml 的分塊檔縮成一個檔（只留位置、結局、類別、第一局派隊；沒有資訊量欄位），給 validate --fresh 與 acdTrajectory.py --traj 用。"""
    files = []
    for d in args.inp.split(','):
        files += sorted(glob.glob(os.path.join(d, '**', '*.json'), recursive=True))
    seed = None
    variants = {}
    lines = {}
    for f in files:
        blk = json.load(open(f))
        if blk.get('format') != 'acd-block':
            continue
        if seed and blk['seed'] != seed:
            raise SystemExit('分塊的 seed 不同')
        seed = blk['seed']
        variants.update(blk.get('variants') or {})
        for lid, col in blk['lines'].items():
            m = lines.setdefault(lid, {})
            for k, ch in enumerate(col['o']):
                pos = blk['positions'][k] if blk.get('positions') else blk['start'] + k
                m[pos] = (ch, col['cls'][3 * k:3 * k + 3], (col.get('r1') or [None] * len(col['o']))[k])
    allpos = sorted(set().union(*[set(m) for m in lines.values()]))
    out = {'schema': 1, 'format': 'acd-block', 'packed': True, 'seed': seed, 'variants': variants, 'start': 0, 'positions': allpos, 'lines': {}}
    for lid, m in lines.items():
        if set(m) != set(allpos):
            raise SystemExit(f'{lid} 的位置和其他線不同')
        col = {'o': ''.join(m[p][0] for p in allpos), 'cls': ''.join(m[p][1] for p in allpos)}
        if all(m[p][2] is not None for p in allpos):
            col['r1'] = [m[p][2] for p in allpos]
        out['lines'][lid] = col
    with open(args.out, 'w') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
        f.write('\n')
    print(f'{len(allpos)} 個位置 × {len(lines)} 條線 → {args.out}', file=sys.stderr)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('build')
    p.add_argument('--outcomes', default=os.path.join(REPO, 'docs/ai/gap/acd-outcomes.json'))
    p.add_argument('--out', default=os.path.join(HERE, 'arena/acd-rws.json'))
    p = sub.add_parser('validate')
    p.add_argument('--outcomes', default=os.path.join(REPO, 'docs/ai/gap/acd-outcomes.json'))
    p.add_argument('--draws', type=int, default=1000)
    p.add_argument('--fresh', default='')
    p.add_argument('--json', default=os.path.join(REPO, 'docs/ai/gap/rws-study.json'))
    p.add_argument('--md', default=os.path.join(REPO, 'docs/ai/gap/rws-tables.md'))
    p = sub.add_parser('pack')
    p.add_argument('--in', dest='inp', required=True)
    p.add_argument('--out', required=True)
    args = ap.parse_args()
    if args.cmd == 'build':
        build(args)
    elif args.cmd == 'pack':
        pack(args)
    else:
        validate(args)


if __name__ == '__main__':
    main()
