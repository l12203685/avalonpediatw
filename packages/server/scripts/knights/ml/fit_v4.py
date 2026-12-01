#!/usr/bin/env python3
"""
AI騎士 v4 擬合（離線、Python；上場是 TypeScript 讀純 JSON：`src/arena/imitation4.ts`）。

  python3 -I scripts/knights/ml/fit_v4.py --in DIR/extract3.json --out DIR --mode time|daily|full [--inner 3] [--threads 2]

抽出資料 = `scripts/knights/fidelityExtract.ts` 的 extract3.json（要有 v4 欄：x4、S4、X4、P 紀錄）。

全體那一層（所有入選玩家的全部決策點）：
  投票      梯度提升樹（LightGBM，二元），特徵 = v3 的投票欄 ＋ v4 多看的欄 ＋ 角色群組（紅／梅林／派西／忠臣 × 在不在隊上）。
  派隊      兩段：座位分數（梯度提升樹：這個座位會不會被他選進隊）→ 所有合法的隊一起排名（線性 listwise：Σ座位分數 ＋ 整隊欄）。
  湖中對象  梯度提升樹（每個候選一列，二元），取分數最高的候選。
  相認紅同隊的任務牌  任務層級的多類別邏輯迴歸：這一隊的相認紅出 0 張／1 張／全部失敗（兩個人看到的一樣，所以一致）。
每人那一層（往全體收縮）：投票 = 截距＋斜率＋「照引擎」三個數；派隊 = 第二段權重的偏移；湖中 = 幾個欄的偏移。
λ（收縮強度）用擬合部分裡「依局分份」的交叉驗證挑；每人那一層、第二段都用「沒看過那一局」的全體分數擬合（不會偷看）。
投票再挑每個群組的截距平移，讓「異常票」F1 最高（整體一致度最多掉 0.5 個百分點；同 v3）。

--mode time   time = 0 的局擬合 → DIR/v4_time.json（評估：fidelityFit.ts --mode time --v4 DIR/v4_time.json）
--mode daily  依局分 5 份，每份用另外 4 份擬合 → DIR/v4_fold{0..4}.json，再用全部 → DIR/v4_full.json
--mode full   全部 → DIR/v4_full.json（寫進騎士：fidelityFit.ts --write-knights --v4 …）
--team-train all|scope  派隊的擬合資料：all（預設）= 每一次派隊；scope = 只用評估範圍裡的派隊
              （第 3 局起的每一次，加上第 1、2 局的第 5 次；站長 2026-12-01，同 fidelityV3.ts 的 teamInScope）。

決定性：LightGBM deterministic、固定執行緒數與種子；同一份資料、同一台機器 → 同一份 JSON。
輸出含玩家 ID（每人那一層），只放在 repo 外的資料夾。
"""
import argparse, json, math, os, sys, time
import numpy as np
import lightgbm as lgb
from scipy.optimize import minimize

GOOD = {'merlin', 'percival', 'loyal'}
TEAM_GROUPS = ['red', 'merlin', 'percival', 'loyal']
VOTE_GROUPS = [f'{g}_{s}' for g in TEAM_GROUPS for s in ('on', 'off')]
T0 = time.time()


def log(msg):
    print(f'  [{time.time() - T0:5.0f}s] {msg}', file=sys.stderr, flush=True)


def tgroup(role):
    if role not in GOOD:
        return 0
    return {'merlin': 1, 'percival': 2}.get(role, 3)


# ── 樹 → 純 JSON（上場用同一份） ─────────────────────────────

def export_trees(booster):
    """LightGBM → [{f, t, l, r, v}]：內部節點 x[f] <= t 往 l，否則 r；葉子 = 負的 (~索引) 指到 v。"""
    out = []
    for info in booster.dump_model()['tree_info']:
        f, t, l, r, v = [], [], [], [], []

        def walk(node):
            if 'leaf_value' in node or 'split_feature' not in node:
                v.append(round(float(node.get('leaf_value', 0.0)), 6))
                return ~(len(v) - 1)
            assert node['decision_type'] == '<=', node['decision_type']
            assert node.get('missing_type', 'None') in ('None', 'NaN'), node.get('missing_type')
            i = len(f)
            f.append(int(node['split_feature'])); t.append(float(node['threshold'])); l.append(0); r.append(0)
            l[i] = walk(node['left_child'])
            r[i] = walk(node['right_child'])
            return i

        root = walk(info['tree_structure'])
        if root < 0:  # 只有一片葉子
            f, t, l, r = [0], [math.inf], [root], [root]
        out.append({'f': f, 't': [x if math.isfinite(x) else 1e300 for x in t], 'l': l, 'r': r, 'v': v})
    return out


def trees_score(trees, X):
    """和 TypeScript 一樣的算法（評估、λ 選擇都用 JSON 這一份，和上場一模一樣）。"""
    X = np.asarray(X, dtype=np.float64)
    z = np.zeros(len(X))
    for tr in trees:
        f = np.array(tr['f']); t = np.array(tr['t']); l = np.array(tr['l']); r = np.array(tr['r']); v = np.array(tr['v'])
        node = np.zeros(len(X), dtype=np.int64)
        active = node >= 0
        while active.any():
            idx = np.where(active)[0]
            nd = node[idx]
            go = X[idx, f[nd]] <= t[nd]
            node[idx] = np.where(go, l[nd], r[nd])
            active = node >= 0
        z += v[~node]
    return z


def train_gbdt(X, y, params, rounds, threads):
    p = dict(objective='binary', learning_rate=0.05, num_leaves=31, min_data_in_leaf=50, feature_fraction=0.8,
             bagging_fraction=0.8, bagging_freq=1, lambda_l2=1.0, verbose=-1, num_threads=threads, deterministic=True,
             force_row_wise=True, seed=1)
    p.update(params)
    b = lgb.train(p, lgb.Dataset(np.asarray(X, dtype=np.float32), np.asarray(y)), num_boost_round=rounds)
    return export_trees(b)


# ── 資料 ───────────────────────────────────────────────────

class Data:
    def __init__(self, path):
        ex = json.load(open(path))
        self.players = [p['id'] for p in ex['players']]
        self.jobs = ex['jobs']
        meta = {}
        self.V, self.T, self.L, self.P = [], [], [], []
        for r in ex['records']:
            t = r['t']
            if t == 'M': meta[r['j']] = r
            elif t == 'V': self.V.append(r)
            elif t == 'T': self.T.append(r)
            elif t == 'L': self.L.append(r)
            elif t == 'P': self.P.append(r)
        self.meta = meta
        if not self.V or 'x4' not in self.V[0]:
            raise SystemExit('extract has no v4 fields (rerun fidelityExtract.ts)')
        self.role = lambda r: meta[r['j']]['role']
        self._vote(); self._team(); self._lake(); self._pair()
        log(f'data: V {len(self.V)} T {len(self.T)} L {len(self.L)} P {len(self.P)}')

    def jf(self, recs, key):
        return np.array([self.jobs[r['j']][key] for r in recs])

    def _vote(self):
        V = self.V
        g = np.array([tgroup(self.role(r)) * 2 + (0 if r['on'] else 1) for r in V])
        self.vg = g
        self.vX = np.hstack([np.array([r['x'] for r in V]), np.array([r['x4'] for r in V]), np.eye(8)[g]]).astype(np.float64)
        self.vy = np.array([r['h'] for r in V])
        self.vp = self.jf(V, 'p'); self.vtime = self.jf(V, 'time'); self.vfold = self.jf(V, 'fold')
        self.von = np.array([1 if (r['on'] or r['ld']) else 0 for r in V])
        self.veng = np.array([r['x'][1] for r in V])

    def _team(self):
        T = [r for r in self.T if 'S4' in r]
        self.T = T
        self.tp = self.jf(T, 'p'); self.ttime = self.jf(T, 'time'); self.tfold = self.jf(T, 'fold')
        self.tscope = np.array([r['r'] >= 3 or r['a'] >= 5 for r in T], dtype=bool)
        self.tg = np.array([tgroup(self.role(r)) for r in T])
        rows = []
        for r, g in zip(T, self.tg):
            rows.append(seat_rows(r, g))
        self.tS = np.stack(rows)  # spots × 10 × F
        self.cand = {}  # k -> (combos, M)
        self.tE = []
        self.ty = np.zeros(len(T), dtype=np.int64)
        for i, r in enumerate(T):
            C, M = combos(len(r['S']), r['sz'])
            E = team_extra(r, C, M)
            self.tE.append(E)
            key = tuple(s - 1 for s in r['h'])
            self.ty[i] = C_index(len(r['S']), r['sz']).get(key, -1)

    def _lake(self):
        L = [r for r in self.L if r['h'] in r['c'] and 'X4' in r]
        self.L = L
        self.lp = self.jf(L, 'p'); self.ltime = self.jf(L, 'time'); self.lfold = self.jf(L, 'fold')
        self.lrows = [lake_rows(r, tgroup(self.role(r))) for r in L]
        self.ly = np.array([r['c'].index(r['h']) for r in L])

    def _pair(self):
        # 任務層級：同一局同一個任務只留一筆（每個入選的紅各抽一次，內容一樣）。只學沒人聽牌的局面。
        seen = {}
        for r in self.P:
            if r['rf'] >= 2 or r['bw'] >= 2:
                continue
            key = (self.jobs[r['j']]['g'], r['r'])
            if key not in seen:
                seen[key] = r
        self.PP = list(seen.values())
        self.ptime = self.jf(self.PP, 'time'); self.pfold = self.jf(self.PP, 'fold')


_COMBO = {}


def combos(n, k):
    key = (n, k)
    if key not in _COMBO:
        import itertools
        C = np.array(list(itertools.combinations(range(n), k)), dtype=np.int64)
        M = np.zeros((len(C), n))
        for c, t in enumerate(C):
            M[c, t] = 1
        _COMBO[key] = (C, M, {tuple(t): i for i, t in enumerate(C.tolist())})
    return _COMBO[key][0], _COMBO[key][1]


def C_index(n, k):
    combos(n, k)
    return _COMBO[(n, k)][2]


SEAT_CTX = 10


def seat_rows(r, g):
    """派隊座位分數的特徵：SEAT3 ＋ SEAT_EXTRA4 ＋ [k, 第幾局, 第幾次, 紅方失敗數, 藍方成功數, 群組 one-hot ×4, 紅機率名次]。"""
    S = np.array(r['S'], dtype=np.float64)
    S4 = np.array(r['S4'], dtype=np.float64)
    n = len(S)
    pr = S[:, 2]
    order = sorted(range(n), key=lambda i: (-pr[i], i))
    rank = np.zeros(n)
    for pos, i in enumerate(order):
        rank[i] = pos
    ctx = np.array([r['sz'], r['r'], min(r['a'], 5), r['rf'], r['bw']] + [1.0 if g == q else 0.0 for q in range(4)])
    return np.hstack([S, S4, np.repeat(ctx[None, :], n, 0), rank[:, None]])


def mask_of(xs):
    m = 0
    for i in xs:
        m |= 1 << i
    return m


def team_extra(r, C, M):
    """每組候選的整隊欄：TEAM_EXTRA3（13，同 imitation.ts 的 prepTeam）＋ TEAM_EXTRA4（7，同 imitation4Features.ts）。"""
    n = len(r['S']); k = r['sz']
    ix = lambda xs: [s - 1 for s in xs]
    eng, prev, last, mine = ix(r['k']), ix(r['pp']), ix(r['lm']), ix(r['ml'])
    pf = np.zeros((n, n)); ps = np.zeros((n, n))
    for a, b, c in r['pf']:
        pf[a, b] = c; pf[b, a] = c
    for a, b, c in r['ps']:
        ps[a, b] = c; ps[b, a] = c
    pairsK = max(1, k * (k - 1) / 2)
    E = np.zeros((len(C), 20))

    def ovv(xs):
        if len(xs) != k:
            return np.full(len(C), -1.0)
        v = np.zeros(n); v[xs] = 1
        return M @ v
    oe, op, ol, om = ovv(eng), ovv(prev), ovv(last), ovv(mine)
    E[:, 0] = oe == k; E[:, 1] = op == k; E[:, 2] = ol == k
    E[:, 3] = np.where(op >= 0, op / k, 0); E[:, 4] = op == k - 1; E[:, 5] = ol == k - 1
    E[:, 6] = om == k; E[:, 7] = om == k - 1; E[:, 8] = np.where(om >= 0, om / k, 0)
    PF = np.einsum('cn,nm,cm->c', M, pf, M) / 2; PS = np.einsum('cn,nm,cm->c', M, ps, M) / 2
    E[:, 9] = np.minimum(3, PF / pairsK * 3); E[:, 10] = np.minimum(3, PS / pairsK * 3)
    cons = (M * np.roll(M, -1, axis=1)).sum(1) / max(1, k - 1)
    E[:, 11] = np.minimum(1, cons); E[:, 12] = np.minimum(1, cons) if r['r'] == 1 else 0
    # TEAM_EXTRA4
    lm4 = ix(r['lm']); nL = len(lm4); pp4 = ix(r['pp']); nP = len(pp4)
    vL = np.zeros(n); vL[lm4] = 1; ovL = M @ vL
    vP = np.zeros(n); vP[pp4] = 1; ovP = M @ vP
    sup = ((nL > 0) & (nL < k)) * (ovL == nL)
    E[:, 13] = sup; E[:, 14] = sup * r['lms']
    E[:, 15] = np.round(ovL / nL, 3) if nL else 0
    E[:, 16] = np.round(ovP / nP, 3) if nP else 0
    rejm = {mask_of(t) for t in r['rej'] if len(t) == k}
    masks = [mask_of(t) for t in C.tolist()]
    E[:, 17] = [1.0 if m in rejm else 0.0 for m in masks]
    vU = np.zeros(n); vU[r['ru']] = 1
    vS = np.zeros(n); vS[r['ls']] = 1
    E[:, 18] = np.round((M @ vU) / max(1, k), 3)
    E[:, 19] = np.round((M @ vS) / max(1, k), 3)
    return E


LAKE_CTX = 9


def lake_rows(r, g):
    """湖中候選的特徵：SEAT3 ＋ SEAT_EXTRA4 ＋ [第幾局, 紅方失敗數, 藍方成功數, 群組 one-hot ×4, 候選人數, 紅方]。"""
    X = np.array(r['X'], dtype=np.float64); X4 = np.array(r['X4'], dtype=np.float64)
    ctx = np.array([r['r'], r['rf'], r['bw']] + [1.0 if g == q else 0.0 for q in range(4)] + [len(r['c']), 1.0 if g == 0 else 0.0])
    return np.hstack([X, X4, np.repeat(ctx[None, :], len(X), 0)])


# ── 投票 ───────────────────────────────────────────────────

VOTE_PARAMS = dict(num_leaves=31, min_data_in_leaf=50)
VOTE_ROUNDS = 300


def logistic_fit(Phi, y, off, lam, prior=None):
    d = Phi.shape[1]
    w0 = np.zeros(d) if prior is None else prior.copy()
    pr = np.zeros(d) if prior is None else prior

    def f(w):
        z = off + Phi @ w
        l = np.logaddexp(0, z) - y * z
        g = Phi.T @ (1 / (1 + np.exp(-z)) - y)
        return l.sum() + 0.5 * lam * ((w - pr) ** 2).sum(), g + lam * (w - pr)
    return minimize(f, w0, jac=True, method='L-BFGS-B', options={'maxiter': 200}).x


def vote_phi(D, idx, z):
    return np.stack([np.ones(len(idx)), z, D.veng[idx]], 1)


def abnormal_f1(y, pred, on):
    ha = (on == 1) & (y == 0) | (on == 0) & (y == 1)
    ka = (on == 1) & (pred == 0) | (on == 0) & (pred == 1)
    tp = (ha & ka).sum(); fp = (~ha & ka).sum(); fn = (ha & ~ka).sum()
    return 2 * tp / max(1, 2 * tp + fp + fn)


def fit_vote(D, tr, folds, threads, lam_grid, fixed_lam=None):
    idx = np.where(tr)[0]
    oof = np.zeros(len(D.vy))
    for f in folds:
        a = idx[~np.isin(D.vfold[idx], f)]; b = idx[np.isin(D.vfold[idx], f)]
        trees = train_gbdt(D.vX[a], D.vy[a], VOTE_PARAMS, VOTE_ROUNDS, threads)
        oof[b] = trees_score(trees, D.vX[b])
    log('vote: inner OOF done')
    trees = train_gbdt(D.vX[idx], D.vy[idx], VOTE_PARAMS, VOTE_ROUNDS, threads)
    log('vote: pooled trees done')
    keys = {}
    for i in idx:
        keys.setdefault((D.vp[i], D.vg[i]), []).append(i)

    def fit_layers(lam, use):
        out = {}
        for key, li in keys.items():
            li = np.array([i for i in li if use[i]])
            if len(li) < 5:
                continue
            out[key] = logistic_fit(vote_phi(D, li, oof[li]), D.vy[li], oof[li], lam)
        return out

    def apply(layers, sel, z):
        z = z.copy()
        for n_, i in enumerate(sel):
            w = layers.get((D.vp[i], D.vg[i]))
            if w is not None:
                z[n_] += w[0] + w[1] * z[n_] + w[2] * D.veng[i]
        return z
    lam = fixed_lam
    if lam is None:
        score = []
        for lm in lam_grid:
            ll = 0.0
            for f in folds:
                use = np.zeros(len(D.vy), bool); use[idx[~np.isin(D.vfold[idx], f)]] = True
                layers = fit_layers(lm, use)
                b = idx[np.isin(D.vfold[idx], f)]
                z = apply(layers, b, oof[b])
                ll += -(np.logaddexp(0, z) - D.vy[b] * z).sum()
            score.append(ll)
        base = sum(-(np.logaddexp(0, oof[idx]) - D.vy[idx] * oof[idx]))
        lam = lam_grid[int(np.argmax(score))]
        log(f'vote: λ {lam} (loglik pooled {base:.0f}, per-player {max(score):.0f})')
    use = np.zeros(len(D.vy), bool); use[idx] = True
    layers = fit_layers(lam, use)
    # 截距平移（異常票 F1），用沒看過那一局的分數 ＋ 每人那一層。
    zz = apply(layers, idx, oof[idx])
    shift = {}
    for gi, gname in enumerate(VOTE_GROUPS):
        m = D.vg[idx] == gi
        if m.sum() < 50:
            continue
        y = D.vy[idx][m]; on = D.von[idx][m]; z = zz[m]
        base_acc = ((z >= 0) == y).mean()
        best, bestf = 0.0, abnormal_f1(y, (z >= 0).astype(int), on)
        for d in np.arange(-12, 13) * 0.25:
            pred = (z + d >= 0).astype(int)
            acc = (pred == y).mean(); f1 = abnormal_f1(y, pred, on)
            if acc >= base_acc - 0.005 and f1 > bestf + 1e-9:
                best, bestf = float(d), f1
        shift[gname] = best
    log(f'vote: shift {shift}')
    return dict(trees=trees, shift=shift, lam=lam), layers


# ── 派隊 ───────────────────────────────────────────────────

SEAT_PARAMS = dict(num_leaves=31, min_data_in_leaf=40)
SEAT_ROUNDS = 300


def seat_xy(D, sel):
    X = D.tS[sel].reshape(-1, D.tS.shape[2])
    Y = np.zeros((len(sel), 10))
    for n_, i in enumerate(sel):
        if D.ty[i] >= 0:
            Y[n_, [s - 1 for s in D.T[i]['h']]] = 1
    ok = np.repeat(D.ty[sel] >= 0, 10)
    return X[ok], Y.reshape(-1)[ok]


def stage2_feats(D, i, u):
    C, M = combos(len(D.T[i]['S']), D.T[i]['sz'])
    return np.hstack([(M @ u)[:, None], D.tE[i]])


def listwise_fit(items, d, lam, prior=None):
    """items = [(Z (C × d), y)]；softmax listwise，收縮到 prior。"""
    pr = np.zeros(d) if prior is None else prior
    w0 = pr.copy() if prior is not None else np.r_[1.0, np.zeros(d - 1)]

    def f(w):
        L = 0.0; G = np.zeros(d)
        for Z, y in items:
            z = Z @ w; z = z - z.max(); p = np.exp(z); p /= p.sum()
            L -= math.log(p[y] + 1e-300); G += p @ Z - Z[y]
        return L + 0.5 * lam * ((w - pr) ** 2).sum(), G + lam * (w - pr)
    return minimize(f, w0, jac=True, method='L-BFGS-B', options={'maxiter': 200}).x


def fit_team(D, tr, folds, threads, lam_grid, fixed_lam=None):
    idx = np.where(tr & (D.ty >= 0))[0]
    oofU = np.zeros((len(D.T), 10))
    for f in folds:
        a = idx[~np.isin(D.tfold[idx], f)]; b = idx[np.isin(D.tfold[idx], f)]
        X, y = seat_xy(D, a)
        trees = train_gbdt(X, y, SEAT_PARAMS, SEAT_ROUNDS, threads)
        oofU[b] = trees_score(trees, D.tS[b].reshape(-1, D.tS.shape[2])).reshape(len(b), 10)
    log('team: inner OOF done')
    X, y = seat_xy(D, idx)
    trees = train_gbdt(X, y, SEAT_PARAMS, SEAT_ROUNDS, threads)
    log('team: seat trees done')
    Z = {i: stage2_feats(D, i, oofU[i]) for i in idx}
    d = Z[idx[0]].shape[1]
    pooled = {}
    for gi, gname in enumerate(TEAM_GROUPS):
        items = [(Z[i], D.ty[i]) for i in idx if D.tg[i] == gi]
        pooled[gname] = listwise_fit(items, d, 1.0)
    keys = {}
    for i in idx:
        keys.setdefault((D.tp[i], D.tg[i]), []).append(i)

    def fit_layers(lam, use):
        out = {}
        for (p, gi), li in keys.items():
            li = [i for i in li if use[i]]
            if len(li) < 3:
                continue
            out[(p, gi)] = listwise_fit([(Z[i], D.ty[i]) for i in li], d, lam, pooled[TEAM_GROUPS[gi]])
        return out
    lam = fixed_lam
    if lam is None:
        score = []
        for lm in lam_grid:
            ll = 0.0
            for f in folds:
                use = np.zeros(len(D.T), bool); use[idx[~np.isin(D.tfold[idx], f)]] = True
                layers = fit_layers(lm, use)
                for i in idx[np.isin(D.tfold[idx], f)]:
                    w = layers.get((D.tp[i], D.tg[i]), pooled[TEAM_GROUPS[D.tg[i]]])
                    z = Z[i] @ w; z = z - z.max()
                    ll += z[D.ty[i]] - math.log(np.exp(z).sum())
            score.append(ll)
        lam = lam_grid[int(np.argmax(score))]
        log(f'team: λ {lam} (scores {[round(s) for s in score]})')
    use = np.zeros(len(D.T), bool); use[idx] = True
    layers = fit_layers(lam, use)
    # 第三段：第二段的前 K 名再用樹重排（LightGBM lambdarank；全體）。特徵用沒看過那一局的座位分數、全體的第二段權重。
    rows, ys, gs = [], [], []
    for i in idx:
        r_, o = rerank_rows(D, i, oofU[i], pooled[TEAM_GROUPS[D.tg[i]]])
        rows.append(r_); ys.append((o == D.ty[i]).astype(int)); gs.append(len(o))
    p = dict(objective='lambdarank', learning_rate=0.05, num_leaves=31, min_data_in_leaf=50, feature_fraction=0.8, bagging_fraction=0.8,
             bagging_freq=1, verbose=-1, num_threads=threads, deterministic=True, force_row_wise=True, seed=1, eval_at=[1], lambdarank_truncation_level=10)
    rb = lgb.train(p, lgb.Dataset(np.vstack(rows).astype(np.float32), np.concatenate(ys), group=gs), num_boost_round=RERANK_ROUNDS)
    log('team: rerank trees done')
    return dict(trees=trees, stage2={k: [round(float(x), 5) for x in v] for k, v in pooled.items()}, lam=lam,
                rerank={'trees': export_trees(rb), 'k': RERANK_K}), layers


RERANK_K = 40
RERANK_ROUNDS = 300


def rerank_rows(D, i, u, w):
    """第三段的候選（第二段分數的前 K 名，同分照候選順序）與特徵：[第二段特徵 21, Σ SEAT3, Σ SEAT_EXTRA4, 第二段分數, 第幾局, 第幾次, 紅方失敗數, 藍方成功數, 群組, 隊伍人數]。"""
    r = D.T[i]
    C, M = combos(len(r['S']), r['sz'])
    Z2 = stage2_feats(D, i, u)
    z = Z2 @ w
    o = np.array(sorted(range(len(z)), key=lambda c: (-z[c], c))[:RERANK_K])
    S = np.array(r['S'], dtype=np.float64); S4 = np.array(r['S4'], dtype=np.float64)
    ctx = np.array([r['r'], min(r['a'], 5), r['rf'], r['bw'], D.tg[i], r['sz']], dtype=np.float64)
    rows = np.hstack([Z2[o], M[o] @ S, M[o] @ S4, z[o][:, None], np.repeat(ctx[None, :], len(o), 0)])
    return rows, o


# ── 湖中對象 ───────────────────────────────────────────────

LAKE_PARAMS = dict(num_leaves=15, min_data_in_leaf=30, learning_rate=0.03)
LAKE_ROUNDS = 250
LAKE_PHI = [1, 2, 13, 8, 5]  # eng, pRed, adjacent, lastMission, failOn（SEAT3 的索引）


def fit_lake(D, tr, folds, threads, lam_grid, fixed_lam=None):
    idx = np.where(tr)[0]

    def xy(sel):
        X = np.vstack([D.lrows[i] for i in sel])
        y = np.concatenate([(np.arange(len(D.lrows[i])) == D.ly[i]).astype(float) for i in sel])
        return X, y
    oof = {}
    for f in folds:
        a = idx[~np.isin(D.lfold[idx], f)]; b = idx[np.isin(D.lfold[idx], f)]
        trees = train_gbdt(*xy(a), LAKE_PARAMS, LAKE_ROUNDS, threads)
        for i in b:
            oof[i] = trees_score(trees, D.lrows[i])
    trees = train_gbdt(*xy(idx), LAKE_PARAMS, LAKE_ROUNDS, threads)
    log('lake: trees done')

    def phi(i):
        return np.hstack([oof[i][:, None], D.lrows[i][:, LAKE_PHI]])
    d = 1 + len(LAKE_PHI)
    prior = np.r_[1.0, np.zeros(d - 1)]
    keys = {}
    for i in idx:
        keys.setdefault(D.lp[i], []).append(i)

    def fit_layers(lam, use):
        return {p: listwise_fit([(phi(i), D.ly[i]) for i in li if use[i]], d, lam, prior) for p, li in keys.items() if sum(use[i] for i in li) >= 3}
    lam = fixed_lam
    if lam is None:
        score = []
        for lm in lam_grid:
            ll = 0.0
            for f in folds:
                use = np.zeros(len(D.L), bool); use[idx[~np.isin(D.lfold[idx], f)]] = True
                layers = fit_layers(lm, use)
                for i in idx[np.isin(D.lfold[idx], f)]:
                    w = layers.get(D.lp[i], prior)
                    z = phi(i) @ w; z = z - z.max()
                    ll += z[D.ly[i]] - math.log(np.exp(z).sum())
            score.append(ll)
        lam = lam_grid[int(np.argmax(score))]
        log(f'lake: λ {lam} (scores {[round(s) for s in score]})')
    use = np.zeros(len(D.L), bool); use[idx] = True
    layers = fit_layers(lam, use)
    return dict(trees=trees, phi=LAKE_PHI, lam=lam), layers


# ── 相認紅同隊的任務牌（任務層級） ─────────────────────────────

def pair_class(r):
    """0 = 沒人出失敗、1 = 剛好一張、2 = 認得的紅全部出失敗（含更多）。只看隊上的紅都互相認得的任務（奧伯倫的牌看不出來）。"""
    if r['nr'] != r['kn']:
        return -1
    if r['fc'] == 0:
        return 0
    if r['fc'] >= r['kn']:
        return 2
    return 1 if r['fc'] == 1 else -1


def fit_pair(D, tr):
    sel = [i for i in np.where(tr)[0] if pair_class(D.PP[i]) >= 0]
    X = np.array([D.PP[i]['x'] for i in sel], dtype=np.float64)
    y = np.array([pair_class(D.PP[i]) for i in sel])
    d = X.shape[1]

    def f(w):
        W = np.vstack([np.zeros(d), w.reshape(2, d)])
        Z = X @ W.T; Z = Z - Z.max(1, keepdims=True); P = np.exp(Z); P /= P.sum(1, keepdims=True)
        L = -np.log(P[np.arange(len(y)), y] + 1e-300).sum()
        Y = np.eye(3)[y]
        G = ((P - Y).T @ X)[1:]
        return L + 0.5 * (w ** 2).sum(), G.reshape(-1) + w
    w = minimize(f, np.zeros(2 * d), jac=True, method='L-BFGS-B').x
    log(f'pair: {len(sel)} missions, classes {np.bincount(y, minlength=3).tolist()}')
    return dict(w=[[round(float(x), 5) for x in row] for row in w.reshape(2, d)])


# ── 主程式 ─────────────────────────────────────────────────

def fit_all(D, tr_v, tr_t, tr_l, tr_p, folds, threads, lams=None):
    lams = lams or {}
    grid = [1, 4, 16, 64, 256]
    vote, vl = fit_vote(D, tr_v, folds, threads, grid, lams.get('vote'))
    team, tl = fit_team(D, tr_t, folds, threads, grid, lams.get('team'))
    lake, ll = fit_lake(D, tr_l, folds, threads, grid, lams.get('lake'))
    pair = fit_pair(D, tr_p)
    players = {}
    for pi, pid in enumerate(D.players):
        layer = {}
        v = {VOTE_GROUPS[g]: [round(float(x), 5) for x in w] for (p, g), w in vl.items() if p == pi}
        if v: layer['vote'] = v
        t = {TEAM_GROUPS[g]: [round(float(x), 5) for x in w] for (p, g), w in tl.items() if p == pi}
        if t: layer['team'] = t
        if pi in ll: layer['lake'] = [round(float(x), 5) for x in ll[pi]]
        if layer: players[pid] = layer
    return dict(version=4, vote=vote, team=team, lake=lake, pair=pair, players=players)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--in', dest='inp', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--mode', choices=['time', 'daily', 'full'], default='time')
    ap.add_argument('--inner', type=int, default=3)
    ap.add_argument('--threads', type=int, default=2)
    ap.add_argument('--team-train', choices=['all', 'scope'], default='all')
    ap.add_argument('--lambdas', help='JSON {vote, team, lake}：固定 λ（每天的評估沿用時間切分挑的）')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    D = Data(a.inp)
    lams = json.loads(a.lambdas) if a.lambdas else None
    tsel = D.tscope if a.team_train == 'scope' else np.ones(len(D.T), bool)

    def inner_folds(exclude=None):
        # 擬合部分再依局分 inner 份（每份是幾個 0..4 的 fold），每個決策點都有「沒看過那一局」的全體分數。
        fs = [f for f in range(5) if f != exclude]
        k = max(2, min(a.inner, len(fs)))
        return [fs[i::k] for i in range(k)]

    def write(name, model):
        with open(os.path.join(a.out, name), 'w') as fh:
            json.dump(model, fh, separators=(',', ':'))
        log(f'wrote {name}')
    if a.mode == 'time':
        m = fit_all(D, D.vtime == 0, (D.ttime == 0) & tsel, D.ltime == 0, D.ptime == 0, inner_folds(), a.threads, lams)
        write('v4_time.json', m)
    elif a.mode == 'daily':
        for f in range(5):
            m = fit_all(D, D.vfold != f, (D.tfold != f) & tsel, D.lfold != f, D.pfold != f, inner_folds(f), a.threads, lams)
            lams = lams or {'vote': m['vote']['lam'], 'team': m['team']['lam'], 'lake': m['lake']['lam']}
            write(f'v4_fold{f}.json', m)
        m = fit_all(D, np.ones(len(D.vy), bool), tsel.copy(), np.ones(len(D.L), bool), np.ones(len(D.PP), bool), inner_folds(), a.threads, lams)
        write('v4_full.json', m)
    else:
        m = fit_all(D, np.ones(len(D.vy), bool), tsel.copy(), np.ones(len(D.L), bool), np.ones(len(D.PP), bool), inner_folds(), a.threads, lams)
        write('v4_full.json', m)


if __name__ == '__main__':
    main()
