#!/usr/bin/env python3
"""第 97 回合：反推「強的真人有多看重資訊」——條件 logit（McFadden）最大概似。

  python3 scripts/infoCore97Fit.py --feat f.jsonl [--feat g.jsonl ...] [--name NAME=bot.jsonl ...] [--json out.json] [--md out.md]

輸入 = `scripts/infoCore97.ts --part features` 的 jsonl：每一行一個藍方隊長的決策點（非強制、隊上有自己），x = 每一支候選隊（同樣人數、有自己）的
[pDirty, eReds, mapClean, cleanPub, eig, eigVotes, robust, copy, leak]，y = 實際選的那一隊。

模型：P(選第 i 隊) ∝ exp(θ · f_i)。f 的欄位：
  risk 兩項：pDirty（自己看法會失敗的機率）、eReds（期望紅人數）
  mapClean：最可能的那一個世界裡乾淨（對照：真人是 MAP 還是貝氏風險）
  eig：任務結果的期望資訊（位元）；eigVotes：票的期望資訊（位元）
  signal：公開聽者看到這一隊的意外程度（位元）= −log2 softmax(cleanPub / τ)；τ 用「只看 cleanPub」那個模型擬合（聽者 = 只看公開資訊的好人隊長，照真人校準）
  robust：共識最像好人的那一家是紅的世界裡會失敗的機率
  leak：梅林（刺客世界線看完之後「我是梅林」變大幾倍，log2）；其他角色 0
  copy：完全照派（只拿來看真人的偏好，引擎的分數不用它）
換成引擎的權重：除以 k = −(θ_pDirty + θ_eReds)（風險的單位 = 多一個紅）：w = −θ_pDirty/k、κ = −θ_eReds/k、α = θ_eig/k、β = θ_signal/k、ρ = −θ_robust/k、γ = −θ_leak/k。
輸出只有合計數字。
"""
import argparse, json, math
import numpy as np

COLS = ['pDirty', 'eReds', 'mapClean', 'cleanPub', 'eig', 'eigVotes', 'robust', 'copy', 'leak']


def load(paths):
    D = []
    for p in paths:
        for line in open(p):
            line = line.strip()
            if line:
                D.append(json.loads(line))
    return D


def design(D, feats, tau):
    out = []
    for d in D:
        X = np.array(d['x'], dtype=float)
        cols = []
        for f in feats:
            if f == 'signal':
                z = X[:, 3] / tau
                z = z - z.max()
                lp = z - math.log(np.exp(z).sum())
                cols.append(-lp / math.log(2))
            else:
                cols.append(X[:, COLS.index(f)])
        out.append((np.stack(cols, 1), d['y']))
    return out


def _grad(data, th, ridge):
    k = len(th)
    g = -ridge * th
    H = -ridge * np.eye(k)
    ll = -0.5 * ridge * float(th @ th)
    for X, y in data:
        u = X @ th
        u = u - u.max()
        p = np.exp(u)
        p /= p.sum()
        ll += math.log(max(p[y], 1e-300))
        m = p @ X
        g += X[y] - m
        H -= (X * p[:, None]).T @ X - np.outer(m, m)
    return ll, g, H


def fit(data, k, ridge=1e-3, iters=80):
    """Newton–Raphson with step halving (the penalised log-likelihood never decreases)."""
    th = np.zeros(k)
    ll, g, H = _grad(data, th, ridge)
    for _ in range(iters):
        try:
            step = np.linalg.solve(H, g)
        except np.linalg.LinAlgError:
            break
        t = 1.0
        while t > 1e-6:
            th2 = th - t * step
            ll2, g2, H2 = _grad(data, th2, ridge)
            if ll2 >= ll - 1e-10:
                break
            t /= 2
        if t <= 1e-6:
            break
        done = np.abs(th2 - th).max() < 1e-7
        th, ll, g, H = th2, ll2, g2, H2
        if done:
            break
    try:
        se = np.sqrt(np.maximum(np.diag(np.linalg.inv(-H)), 0))
    except np.linalg.LinAlgError:
        se = np.full(k, np.nan)
    return th, se, loglik(data, th)


def loglik(data, th):
    ll = 0.0
    for X, y in data:
        u = X @ th
        u = u - u.max()
        ll += u[y] - math.log(np.exp(u).sum())
    return ll


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--feat', action='append', default=[])
    ap.add_argument('--name', action='append', default=[])
    ap.add_argument('--json')
    ap.add_argument('--md')
    a = ap.parse_args()
    H = load(a.feat)
    groups = {
        'h_strong': [d for d in H if d['s'] == 1],
        'h_all': H,
        'h_allA': [d for d in H if d['hb'] == 'A'],
        'h_allB': [d for d in H if d['hb'] == 'B'],
        'h_strong_merlin': [d for d in H if d['s'] == 1 and d['role'] == 'merlin'],
        'h_all_merlin': [d for d in H if d['role'] == 'merlin'],
        'h_all_loyal': [d for d in H if d['role'] == 'loyal'],
        'h_all_percival': [d for d in H if d['role'] == 'percival'],
    }
    for spec in a.name:
        nm, p = spec.split('=', 1)
        groups[nm] = load([p])
    # 聽者的 τ：只用 cleanPub（同一個 θ 的倒數），用全部真人
    th_l, _, _ = fit(design(H, ['cleanPub'], 1.0), 1)
    tau = 1.0 / th_l[0] if th_l[0] > 0 else 0.1
    full = ['pDirty', 'eReds', 'eig', 'eigVotes', 'signal', 'robust', 'leak']
    models = {
        'risk': ['pDirty'],
        'risk+map': ['pDirty', 'mapClean'],
        'risk2': ['pDirty', 'eReds'],
        'full': full,
        'full+copy': full + ['copy'],
    }
    res = {'tau': tau, 'n': {g: len(v) for g, v in groups.items()}, 'fits': {}}
    for g, D in groups.items():
        if len(D) < 30:
            continue
        for mn, feats in models.items():
            anyleak = any(any(r[8] != 0 for r in d['x']) for d in D)
            fs = [f for f in feats if f != 'leak' or anyleak]
            data = design(D, fs, tau)
            th, se, ll = fit(data, len(fs))
            null = sum(-math.log(len(X)) for X, _ in data)
            res['fits'][f'{g}|{mn}'] = {'feats': fs, 'theta': th.tolist(), 'se': se.tolist(), 'll': ll, 'null': null, 'n': len(data),
                                        'r2': 1 - ll / null if null else float('nan')}
    # 前後兩半：A 擬合 → B 的對數概似（每個決策點），與只有風險的模型比
    for mn in ('risk', 'risk+map', 'risk2', 'full'):
        fs = models[mn]
        thA, _, _ = fit(design(groups['h_allA'], fs, tau), len(fs))
        dB = design(groups['h_allB'], fs, tau)
        res['fits'][f'A→B|{mn}'] = {'feats': fs, 'llB_per': loglik(dB, thA) / max(1, len(dB))}
    # 引擎的權重（兩邊都強、full）
    f = res['fits'].get('h_strong|full')
    if f:
        th = dict(zip(f['feats'], f['theta']))
        se = dict(zip(f['feats'], f['se']))
        k = -(th['pDirty'] + th['eReds'])
        res['weights_strong'] = {'dirty': -th['pDirty'] / k, 'kappa': -th['eReds'] / k, 'alpha': th['eig'] / k, 'alphaVotes': th['eigVotes'] / k, 'beta': th['signal'] / k,
                                 'rho': -th['robust'] / k, 'gamma': -th.get('leak', 0) / k, 'tau': tau, 'theta_pDirty': th['pDirty'],
                                 'se_over_k': {x: se[x] / k for x in se}}
    f = res['fits'].get('h_all|full')
    if f:
        th = dict(zip(f['feats'], f['theta']))
        k = -(th['pDirty'] + th['eReds'])
        res['weights_all'] = {'dirty': -th['pDirty'] / k, 'kappa': -th['eReds'] / k, 'alpha': th['eig'] / k, 'alphaVotes': th['eigVotes'] / k, 'beta': th['signal'] / k,
                              'rho': -th['robust'] / k, 'gamma': -th.get('leak', 0) / k}
    if a.json:
        json.dump(res, open(a.json, 'w'), indent=1)
    lines = [f'聽者的 τ = {tau:.4f}（只看公開乾淨機率的模型，全部真人）', '', '| 組 | 模型 | 決策點 | 欄位 = 係數 ± 標準誤 | 對數概似 | 擬合度（1 − LL/LL0） |', '|---|---|---|---|---|---|']
    for k2, v in res['fits'].items():
        if 'theta' not in v:
            continue
        g, mn = k2.split('|')
        cells = '；'.join(f'{f} {t:+.2f} ± {s:.2f}' for f, t, s in zip(v['feats'], v['theta'], v['se']))
        lines.append(f'| {g} | {mn} | {v["n"]} | {cells} | {v["ll"]:.0f} | {v["r2"]:.3f} |')
    lines.append('')
    for mn in ('risk', 'risk+map', 'risk2', 'full'):
        lines.append(f'- 前半擬合 → 後半每個決策點的對數概似（{mn}）：{res["fits"][f"A→B|{mn}"]["llB_per"]:.4f}')
    for nm in ('weights_strong', 'weights_all'):
        if nm in res:
            w = res[nm]
            lines.append(f'- 引擎權重（{nm}；風險的單位 = 多一個紅）：w = {w["dirty"]:.3f}、κ = {w["kappa"]:.3f}、α = {w["alpha"]:.3f}、αv = {w["alphaVotes"]:.3f}、β = {w["beta"]:.4f}、ρ = {w["rho"]:.3f}、γ = {w["gamma"]:.3f}')
    md = '\n'.join(lines) + '\n'
    if a.md:
        open(a.md, 'w').write(md)
    print(md)


if __name__ == '__main__':
    main()
