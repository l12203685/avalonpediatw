#!/usr/bin/env python3
"""
AI騎士 v5 擬合（自我改進第 1 層「專家迭代」的第 2 步；`docs/ai/rsi/README.md`）。

  python3 -I scripts/knights/ml/fit_v5.py --in DIR/extract3.json --search DIR/search-*.json --base src/arena/knightModel4.json \
      --out DIR --mode time|full [--search-weight 3.0] [--search-share 0.25] [--threads 2]

和 v4（`fit_v4.py`，這裡直接載入它的特徵、樹的匯出與打分函式）一樣的全體模型格式，只差在擬合資料：
  真人牌譜（extract3.json，`fidelityExtract.ts`）= 「像不像」的錨，權重 1；
  搜尋挑出來的動作（search-*.json，`scripts/knights/rsi/expertIter.ts`）= 「變強」的目標，只用有資訊的（dec = 1），
  每筆權重 = min(--search-weight, --search-share × 真人筆數 ÷ 搜尋筆數)（每個動作各算：搜尋最多佔真人的 share 倍）。
只重擬全體那一層的投票、派隊（座位樹、第二段、第三段重排）、湖中對象；相認紅同隊的任務牌、adopt 照 --base（v4）。
full 模式：--search-kinds 沒有的動作直接照 --base 那一份（只動有搜尋目標的動作）。
每人那一層不重擬：上場照舊用 profile 的 imitation4（v4 擬合時對 v4 的全體分數收縮的；換成 v5 之後會有一點點不配，README 有寫）。

--mode time  時間切分（同 fit_v4.py --mode time：time = 0 的真人局 ＋ 全部搜尋資料擬合），寫兩份：
             DIR/ref_time.json（同一套程式、沒有搜尋資料 = 對照組）、DIR/v5_time.json；
             評估：scripts/knights/rsi/fidelityCompare.ts 比兩份在 time = 1 的真人局上的一致度（成對、依局重抽樣）。
--mode full  全部真人 ＋ 全部搜尋 → DIR/v5_full.json（上場用：複製成 src/arena/knightModel5.json）。

輸出沒有玩家 ID（只有全體那一層），可以進 repo。決定性：LightGBM deterministic、固定執行緒數與種子。
"""
import argparse, importlib.util, json, math, os, sys
import numpy as np
import lightgbm as lgb
from scipy.optimize import minimize

_spec = importlib.util.spec_from_file_location('fit_v4', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fit_v4.py'))
v4 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(v4)
log = v4.log


# ── 資料：真人 ＋ 搜尋合在一起（搜尋的 jobs 在後面、p = 假玩家） ─────────────────

def merge(human, searches, use_search, kinds='TVL'):
    players = list(human['players'])
    jobs = list(human['jobs'])
    records = list(human['records'])
    nh = len(jobs)
    stats = []
    if use_search:
        sp = len(players)
        players.append({'id': '__search__'})
        for s in searches:
            stats.append(s.get('search', {}))
            base = len(jobs)
            keep = {}
            for r in s['records']:
                if r['t'] != 'M' and r['t'] in kinds and r.get('dec') == 1:
                    keep.setdefault(r['j'], []).append(r)
            for j, recs in keep.items():
                job = dict(s['jobs'][j]); job['p'] = sp; job['time'] = 0; job['search'] = 1
                jj = len(jobs)
                jobs.append(job)
                meta = next(r for r in s['records'] if r['t'] == 'M' and r['j'] == j)
                records.append(dict(meta, j=jj))
                for r in recs:
                    records.append(dict(r, j=jj))
            log(f'search file: {len(jobs) - base} seats with decisive records')
    return {'players': players, 'jobs': jobs, 'records': records}, nh, stats


class Data(v4.Data):
    def __init__(self, ex):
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
        self.role = lambda r: meta[r['j']]['role']
        self._vote(); self._team(); self._lake(); self._pair()
        self.vs = np.array([1 if self.jobs[r['j']].get('search') else 0 for r in self.V])
        self.ts = np.array([1 if self.jobs[r['j']].get('search') else 0 for r in self.T])
        self.ls = np.array([1 if self.jobs[r['j']].get('search') else 0 for r in self.L])
        log(f'data: V {len(self.V)} (search {self.vs.sum()}) T {len(self.T)} (search {self.ts.sum()}) L {len(self.L)} (search {self.ls.sum()})')


def weights(is_search, tr, w_max, share):
    """真人 1；搜尋 = min(w_max, share × 擬合裡的真人筆數 ÷ 搜尋筆數)。"""
    nh = int((tr & (is_search == 0)).sum()); ns = int((tr & (is_search == 1)).sum())
    ws = 0.0 if ns == 0 else min(w_max, share * nh / ns)
    return np.where(is_search == 1, ws, 1.0), ws


def train_w(X, y, w, params, rounds, threads):
    p = dict(objective='binary', learning_rate=0.05, num_leaves=31, min_data_in_leaf=50, feature_fraction=0.8,
             bagging_fraction=0.8, bagging_freq=1, lambda_l2=1.0, verbose=-1, num_threads=threads, deterministic=True,
             force_row_wise=True, seed=1)
    p.update(params)
    b = lgb.train(p, lgb.Dataset(np.asarray(X, dtype=np.float32), np.asarray(y), weight=np.asarray(w, dtype=np.float64)), num_boost_round=rounds)
    return v4.export_trees(b)


def inner_folds(exclude=None, k=3):
    fs = [f for f in range(5) if f != exclude]
    k = max(2, min(k, len(fs)))
    return [fs[i::k] for i in range(k)]


# ── 投票（全體樹 ＋ 每個群組的截距平移；平移只看真人） ─────────────────────────

def fit_vote(D, tr, W, folds, threads):
    idx = np.where(tr)[0]
    oof = np.zeros(len(D.vy))
    for f in folds:
        a = idx[~np.isin(D.vfold[idx], f)]; b = idx[np.isin(D.vfold[idx], f)]
        trees = train_w(D.vX[a], D.vy[a], W[a], v4.VOTE_PARAMS, v4.VOTE_ROUNDS, threads)
        oof[b] = v4.trees_score(trees, D.vX[b])
    trees = train_w(D.vX[idx], D.vy[idx], W[idx], v4.VOTE_PARAMS, v4.VOTE_ROUNDS, threads)
    hum = idx[D.vs[idx] == 0]
    shift = {}
    for gi, gname in enumerate(v4.VOTE_GROUPS):
        m = D.vg[hum] == gi
        if m.sum() < 50:
            continue
        y = D.vy[hum][m]; on = D.von[hum][m]; z = oof[hum][m]
        base_acc = ((z >= 0) == y).mean()
        best, bestf = 0.0, v4.abnormal_f1(y, (z >= 0).astype(int), on)
        for d in np.arange(-12, 13) * 0.25:
            pred = (z + d >= 0).astype(int)
            acc = (pred == y).mean(); f1 = v4.abnormal_f1(y, pred, on)
            if acc >= base_acc - 0.005 and f1 > bestf + 1e-9:
                best, bestf = float(d), f1
        shift[gname] = best
    log(f'vote: shift {shift}')
    return dict(trees=trees, shift=shift)


# ── 派隊 ───────────────────────────────────────────────────

def listwise_fit_w(items, d, lam):
    """items = [(Z, y, w)]；加權 softmax listwise（同 fit_v4.listwise_fit，收縮到 0、從 [1, 0, …] 起跑）。"""
    w0 = np.r_[1.0, np.zeros(d - 1)]

    def f(w):
        L = 0.0; G = np.zeros(d)
        for Z, y, wt in items:
            z = Z @ w; z = z - z.max(); p = np.exp(z); p /= p.sum()
            L -= wt * math.log(p[y] + 1e-300); G += wt * (p @ Z - Z[y])
        return L + 0.5 * lam * (w ** 2).sum(), G + lam * w
    return minimize(f, w0, jac=True, method='L-BFGS-B', options={'maxiter': 200}).x


def fit_team(D, tr, W, folds, threads):
    idx = np.where(tr & (D.ty >= 0))[0]
    oofU = np.zeros((len(D.T), 10))
    for f in folds:
        a = idx[~np.isin(D.tfold[idx], f)]; b = idx[np.isin(D.tfold[idx], f)]
        X, y = v4.seat_xy(D, a)
        trees = train_w(X, y, seat_w(D, a, W), v4.SEAT_PARAMS, v4.SEAT_ROUNDS, threads)
        oofU[b] = v4.trees_score(trees, D.tS[b].reshape(-1, D.tS.shape[2])).reshape(len(b), 10)
    X, y = v4.seat_xy(D, idx)
    trees = train_w(X, y, seat_w(D, idx, W), v4.SEAT_PARAMS, v4.SEAT_ROUNDS, threads)
    log('team: seat trees done')
    Z = {i: v4.stage2_feats(D, i, oofU[i]) for i in idx}
    d = Z[idx[0]].shape[1]
    pooled = {}
    for gi, gname in enumerate(v4.TEAM_GROUPS):
        items = [(Z[i], D.ty[i], W[i]) for i in idx if D.tg[i] == gi]
        pooled[gname] = listwise_fit_w(items, d, 1.0)
    rows, ys, gs, gw = [], [], [], []
    for i in idx:
        r_, o = v4.rerank_rows(D, i, oofU[i], pooled[v4.TEAM_GROUPS[D.tg[i]]])
        rows.append(r_); ys.append((o == D.ty[i]).astype(int)); gs.append(len(o)); gw.append(W[i])
    p = dict(objective='lambdarank', learning_rate=0.05, num_leaves=31, min_data_in_leaf=50, feature_fraction=0.8, bagging_fraction=0.8,
             bagging_freq=1, verbose=-1, num_threads=threads, deterministic=True, force_row_wise=True, seed=1, eval_at=[1], lambdarank_truncation_level=10)
    # LightGBM 要每一列一個權重（同一組的列一樣）。
    rb = lgb.train(p, lgb.Dataset(np.vstack(rows).astype(np.float32), np.concatenate(ys), group=gs, weight=np.repeat(np.asarray(gw, dtype=np.float64), gs)),
                   num_boost_round=v4.RERANK_ROUNDS)
    log('team: rerank trees done')
    D._oofU, D._stage2 = oofU, pooled  # 每人那一層要用（full 模式）
    return dict(trees=trees, stage2={k: [round(float(x), 5) for x in v] for k, v in pooled.items()}, rerank={'trees': v4.export_trees(rb), 'k': v4.RERANK_K})


def seat_w(D, sel, W):
    ok = D.ty[sel] >= 0
    return np.repeat(W[sel][ok], 10)


# ── 湖中對象 ───────────────────────────────────────────────

def fit_lake(D, tr, W, threads, folds=None):
    idx = np.where(tr)[0]
    if folds is not None:
        # 沒看過那一局的湖中分數（每人那一層要用）。
        D._oofL = {}
        for f in folds:
            a_ = idx[~np.isin(D.lfold[idx], f)]; b_ = idx[np.isin(D.lfold[idx], f)]
            Xa = np.vstack([D.lrows[i] for i in a_])
            ya = np.concatenate([(np.arange(len(D.lrows[i])) == D.ly[i]).astype(float) for i in a_])
            wa = np.concatenate([np.full(len(D.lrows[i]), W[i]) for i in a_])
            tr_ = train_w(Xa, ya, wa, v4.LAKE_PARAMS, v4.LAKE_ROUNDS, threads)
            for i in b_:
                D._oofL[i] = v4.trees_score(tr_, D.lrows[i])
    X = np.vstack([D.lrows[i] for i in idx])
    y = np.concatenate([(np.arange(len(D.lrows[i])) == D.ly[i]).astype(float) for i in idx])
    w = np.concatenate([np.full(len(D.lrows[i]), W[i]) for i in idx])
    trees = train_w(X, y, w, v4.LAKE_PARAMS, v4.LAKE_ROUNDS, threads)
    log('lake: trees done')
    return dict(trees=trees, phi=v4.LAKE_PHI)


LAM_GRID = [1, 4, 16, 64, 256]


def pick_lambda(keys, fold_of, fit_layers, score_one, folds, n):
    """同 fit_v4：依局分份的交叉驗證挑 λ（每人那一層往全體收縮的強度）。"""
    allidx = np.array(sorted(i for li in keys.values() for i in li))
    best, best_s = LAM_GRID[0], -math.inf
    for lam in LAM_GRID:
        ll = 0.0
        for f in folds:
            use = np.zeros(n, bool); use[allidx[~np.isin(fold_of[allidx], f)]] = True
            layers = fit_layers(lam, use)
            for i in allidx[np.isin(fold_of[allidx], f)]:
                ll += score_one(layers, i)
        if ll > best_s:
            best, best_s = lam, ll
    return best


def player_layers(D, tt, tl, kinds, folds):
    """對新的全體模型重擬每人那一層（派隊：第二段權重；湖中：樹分數倍數＋phi 偏移），只用真人的決策點。key = 玩家 ID（只留在 runner）。"""
    out = {}
    if 'T' in kinds:
        idx = [i for i in np.where(tt & (D.ty >= 0) & (D.ts == 0))[0]]
        Z = {i: v4.stage2_feats(D, i, D._oofU[i]) for i in idx}
        d = Z[idx[0]].shape[1]
        keys = {}
        for i in idx:
            keys.setdefault((D.tp[i], D.tg[i]), []).append(i)

        def fit_t(lam, use):
            r = {}
            for (pp, gi), li in keys.items():
                li = [i for i in li if use[i]]
                if len(li) >= 3:
                    r[(pp, gi)] = v4.listwise_fit([(Z[i], D.ty[i]) for i in li], d, lam, D._stage2[v4.TEAM_GROUPS[gi]])
            return r

        def score_t(layers, i):
            w = layers.get((D.tp[i], D.tg[i]), D._stage2[v4.TEAM_GROUPS[D.tg[i]]])
            z = Z[i] @ w; z = z - z.max()
            return z[D.ty[i]] - math.log(np.exp(z).sum())
        lam = pick_lambda(keys, D.tfold, fit_t, score_t, folds, len(D.T))
        log(f'layers team: λ {lam}')
        for (pp, gi), w in fit_t(lam, np.ones(len(D.T), bool)).items():
            out.setdefault(D.players[pp], {}).setdefault('team', {})[v4.TEAM_GROUPS[gi]] = [round(float(x), 5) for x in w]
    if 'L' in kinds:
        idx = [i for i in np.where(tl & (D.ls == 0))[0] if i in D._oofL]
        phi = lambda i: np.hstack([D._oofL[i][:, None], D.lrows[i][:, v4.LAKE_PHI]])
        dd = 1 + len(v4.LAKE_PHI)
        prior = np.r_[1.0, np.zeros(dd - 1)]
        keys = {}
        for i in idx:
            keys.setdefault(D.lp[i], []).append(i)

        def fit_l(lam, use):
            return {pp: v4.listwise_fit([(phi(i), D.ly[i]) for i in li if use[i]], dd, lam, prior) for pp, li in keys.items() if sum(use[i] for i in li) >= 3}

        def score_l(layers, i):
            w = layers.get(D.lp[i], prior)
            z = phi(i) @ w; z = z - z.max()
            return z[D.ly[i]] - math.log(np.exp(z).sum())
        lam = pick_lambda(keys, D.lfold, fit_l, score_l, folds, len(D.L))
        log(f'layers lake: λ {lam}')
        for pp, w in fit_l(lam, np.ones(len(D.L), bool)).items():
            out.setdefault(D.players[pp], {})['lake'] = [round(float(x), 5) for x in w]
    return out


def fit_pooled(D, tv, tt, tl, base, a, folds, tag):
    Wv, wv = weights(D.vs, tv, a.search_weight, a.search_share)
    Wt, wt = weights(D.ts, tt, a.search_weight, a.search_share)
    Wl, wl = weights(D.ls, tl, a.search_weight, a.search_share)
    log(f'{tag}: search weight per record vote {wv:.3f} team {wt:.3f} lake {wl:.3f}')
    vote = fit_vote(D, tv, Wv, folds, a.threads)
    team = fit_team(D, tt, Wt, folds, a.threads)
    lake = fit_lake(D, tl, Wl, a.threads, folds if a.mode == 'full' and a.layers_out else None)
    n = lambda s, tr: {'human': int((tr & (s == 0)).sum()), 'search': int((tr & (s == 1)).sum())}
    meta = {'searchWeight': {'vote': round(wv, 4), 'team': round(wt, 4), 'lake': round(wl, 4)},
            'records': {'vote': n(D.vs, tv), 'team': n(D.ts, tt & (D.ty >= 0)), 'lake': n(D.ls, tl)}}
    return dict(version=5, adopt=base['adopt'], vote=vote, team=team, lake=lake, pair=base['pair'], rsi=meta)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--in', dest='inp', required=True)
    ap.add_argument('--search', nargs='*', default=[])
    ap.add_argument('--base', required=True, help='v4 的全體那一份（pair、adopt 照抄）')
    ap.add_argument('--out', required=True)
    ap.add_argument('--mode', choices=['time', 'full'], default='time')
    ap.add_argument('--search-weight', type=float, default=3.0)
    ap.add_argument('--search-share', type=float, default=0.25)
    ap.add_argument('--threads', type=int, default=2)
    ap.add_argument('--label', default='')
    ap.add_argument('--search-kinds', default='team,vote,lake', help='用哪幾種搜尋目標（第 2 代起 team,lake：投票照真人）')
    ap.add_argument('--layers-out', default='', help='full 模式：對新的全體模型重擬每人那一層（只有搜尋過的動作），寫到這個檔（含玩家 ID，只能放 repo 外）')
    ap.add_argument('--shares', default='', help='time 模式：試好幾個 --search-share（逗號分隔），各寫一份 v5_time_s<share>.json')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    human = json.load(open(a.inp))
    searches = [json.load(open(p)) for p in a.search]
    base = json.load(open(a.base))

    def write(name, model):
        with open(os.path.join(a.out, name), 'w') as fh:
            json.dump(model, fh, separators=(',', ':'))
        log(f'wrote {name}')

    kinds = ''.join({'team': 'T', 'vote': 'V', 'lake': 'L'}[k.strip()] for k in a.search_kinds.split(',') if k.strip())
    shares = [float(x) for x in a.shares.split(',') if x.strip()] if (a.mode == 'time' and a.shares) else [a.search_share]
    variants = [('ref', False), ('v5', True)] if a.mode == 'time' else [('v5', True)]
    for tag, use in variants:
        ex, _, stats = merge(human, searches, use, kinds)
        D = Data(ex)
        if a.mode == 'time':
            tv = (D.vtime == 0); tt = (D.ttime == 0); tl = (D.ltime == 0)
        else:
            tv = np.ones(len(D.vy), bool); tt = np.ones(len(D.T), bool); tl = np.ones(len(D.L), bool)
        for share in (shares if use else [a.search_share]):
            a.search_share = share
            m = fit_pooled(D, tv, tt, tl, base, a, inner_folds(), tag)
            if use and a.mode == 'full':
                # 沒有搜尋資料的動作照先驗那一份（上場的每人那一層是對它擬合的；只重擬有搜尋目標的動作）。
                # time 模式不這樣做：先驗看過測試局，樣本外比較會不公平；沒有搜尋資料時重擬的結果本來就和對照組一樣。
                for act, letter in (('vote', 'V'), ('team', 'T'), ('lake', 'L')):
                    if letter not in kinds:
                        m[act] = base[act]
                m['rsi']['keptFromBase'] = [act for act, letter in (('vote', 'V'), ('team', 'T'), ('lake', 'L')) if letter not in kinds]
            m['rsi'].update({'label': a.label, 'mode': a.mode, 'variant': tag, 'searchKinds': a.search_kinds, 'searchShare': share,
                             'search': stats if use else []})
            name = f'{tag}_{a.mode}.json' if (not use or not a.shares or a.mode != 'time') else f'{tag}_{a.mode}_s{share:g}.json'
            write(name, m)
            if use and a.mode == 'full' and a.layers_out:
                L = player_layers(D, tt, tl, kinds, inner_folds())
                with open(a.layers_out, 'w') as fh:
                    json.dump(L, fh, separators=(',', ':'))
                log(f'wrote per-player layers for {len(L)} players')
        del D, ex


if __name__ == '__main__':
    main()
