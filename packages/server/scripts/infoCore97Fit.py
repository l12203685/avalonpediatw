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
  cascade（E8，第 10 欄；舊檔沒有這欄 = 不用）：瀑布中、有私有資訊時，核心裡自己最懷疑的那一家是紅的世界裡會失敗的機率
另外三個量測（新檔才有）：
  E2 可讀的空間：用藍方的擬合模型算每一次提議「忠臣／藍方會這樣派」的對數機率，紅方隊長（`--all-leaders`）也算；這個分數能分出隊長陣營多少位元。
  E8 瀑布：瀑布中的藍方隊長留住整個核心的比例（核心裡真的有紅／沒有紅、有沒有私有資訊）。
  E1 分解：現行信念和「公開 × 私有因子」的 KL（位元），按角色。
換成引擎的權重：除以 k = −(θ_pDirty + θ_eReds)（風險的單位 = 多一個紅）：w = −θ_pDirty/k、κ = −θ_eReds/k、α = θ_eig/k、β = θ_signal/k、ρ = −θ_robust/k、γ = −θ_leak/k。
輸出只有合計數字。
"""
import argparse, json, math
import numpy as np

COLS = ['pDirty', 'eReds', 'mapClean', 'cleanPub', 'eig', 'eigVotes', 'robust', 'copy', 'leak', 'cascade']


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
                i = COLS.index(f)
                cols.append(X[:, i] if i < X.shape[1] else np.zeros(len(X)))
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


def _mi_bits(xs, ys, bins=10):
    """I(分數分箱; 陣營)，位元／每一次提議（Miller–Madow 修正）。"""
    if not xs:
        return float('nan'), 0
    qs = np.quantile(xs, np.linspace(0, 1, bins + 1)[1:-1])
    b = np.searchsorted(qs, xs)
    n = len(xs)
    tab = np.zeros((bins, 2))
    for bi, y in zip(b, ys):
        tab[bi, y] += 1
    def H(c):
        c = c[c > 0]
        p = c / c.sum()
        return float(-(p * np.log2(p)).sum()) + (len(c) - 1) / (2 * c.sum() * math.log(2))
    hy = H(tab.sum(0))
    hyx = sum(tab[i].sum() / n * H(tab[i]) for i in range(bins) if tab[i].sum() > 0)
    return max(0.0, hy - hyx), n


def e2e8e1(ALL, bots_all, res, tau, reader=None):
    out = []
    srcs = {'真人（全部）': ALL, '真人（兩邊都強）': [d for d in ALL if d['s'] == 1]}
    for nm, D in bots_all.items():
        srcs[nm] = D
    # E2：用真人兩邊都強、藍方的 full 模型當「藍方隊長的打法」；讀者視角的檔（每一個隊長都用公開看法）才是讀的人算得到的
    f = res['fits'].get('h_strong|full')
    e2src = reader if reader else srcs
    if f and any(d.get('camp') == 'evil' for D in e2src.values() for d in D[:2000]):
        out += ['## E2 可讀的空間：「藍方會這樣派嗎」能分出隊長陣營多少', '',
                '分數 = 藍方模型（兩邊都強的真人局擬合）給實際那一隊的 log2 機率 − log2(1/候選數)。'
                + ('每一個隊長（藍、紅）都用「假設他是忠臣」的公開看法算（讀的人算得到的只有這個）。' if reader else '紅方隊長用「假設他是忠臣」的看法算；藍方用自己的看法（帶私有資訊，會高估）。'),
                '', '| 資料 | 提議數（紅方隊長） | 分數平均 藍／紅 | I(分數; 隊長陣營)（毫位元／提議） | 第 1 局 | 第 2 局起 |', '|---|---|---|---|---|---|']
        for nm, D in e2src.items():
            D = [d for d in D if 'camp' in d]
            if len(D) < 50:
                continue
            fs = f['feats']
            th = np.array(f['theta'])
            sc, ys, rr = [], [], []
            for d in D:
                X, _ = design([d], [x for x in fs], tau)[0]
                u = X @ th
                u = u - u.max()
                lp = u - math.log(np.exp(u).sum())
                sc.append((lp[d['y']] + math.log(len(u))) / math.log(2))
                ys.append(1 if d['camp'] == 'evil' else 0)
                rr.append(d['r'])
            sc, ys, rr = np.array(sc), np.array(ys), np.array(rr)
            mi, n = _mi_bits(list(sc), list(ys))
            m1, _ = _mi_bits(list(sc[rr == 1]), list(ys[rr == 1]))
            m2, _ = _mi_bits(list(sc[rr >= 2]), list(ys[rr >= 2]))
            out.append(f'| {nm} | {n}（{int(ys.sum())}） | {sc[ys == 0].mean():+.2f}／{sc[ys == 1].mean():+.2f} | {1000 * mi:.1f} | {1000 * m1:.1f} | {1000 * m2:.1f} |')
            res.setdefault('e2', {})[nm] = {'n': n, 'mi': mi, 'mi_r1': m1, 'mi_r2p': m2, 'blue': float(sc[ys == 0].mean()), 'red': float(sc[ys == 1].mean())}
        out.append('')
    # E8：瀑布中的藍方隊長
    if any('cas' in d for d in ALL):
        out += ['## E8 瀑布中的藍方隊長：留住整個核心的比例', '', '瀑布 = 最近兩次提議（不同隊長）共用同一個核心（至多差一人、至少兩人）。',
                '', '| 資料 | 瀑布中的提議 | 留住核心（核心乾淨） | 留住核心（核心有紅） | 有私有資訊：乾淨／有紅 | 沒有私有資訊：乾淨／有紅 |', '|---|---|---|---|---|---|']
        for nm, D in srcs.items():
            D = [d for d in D if d.get('camp', 'good') == 'good' and d.get('cas') == 1]
            if len(D) < 30:
                continue
            def rate(F):
                F = list(F)
                return f'{100 * sum(d["keep"] for d in F) / len(F):.0f}%（{len(F)}）' if F else '—'
            out.append(f'| {nm} | {len(D)} | {rate(d for d in D if not d["coreRed"])} | {rate(d for d in D if d["coreRed"])} | '
                       f'{rate(d for d in D if d["priv"] and not d["coreRed"])}／{rate(d for d in D if d["priv"] and d["coreRed"])} | '
                       f'{rate(d for d in D if not d["priv"] and not d["coreRed"])}／{rate(d for d in D if not d["priv"] and d["coreRed"])} |')
        out.append('')
    # 梅林與共同知識（站長 12/03）：共識最看好的隊（公開乾淨機率最高）照梅林的看法會失敗的機率 = 共識錯的程度
    fl = res['fits'].get('h_all_loyal|full')
    if fl:
        out += ['## 梅林與共同知識：共識對的時候梅林放了多少、共識錯的時候放了多少', '',
                '共識錯的程度 = 公開看法最看好的那一隊（候選裡公開乾淨機率最高）照梅林自己的看法會失敗的機率；對 = < 0.1、錯 = ≥ 0.5。',
                '「多曝光」= 梅林選的隊比共識那一隊，在刺客世界線模型裡「他是梅林」多幾位元；「不像忠臣」= 忠臣模型（全部真人忠臣擬合）給這一隊的 −log2 機率 − log2(候選數) 的負號（越大越不像忠臣會派的）。',
                '', '| 資料 | 共識對：決策點 | 多曝光（位元） | 不像忠臣（位元） | 選的隊會失敗（梅林看法） | 共識錯：決策點 | 多曝光 | 不像忠臣 | 選的隊會失敗 |', '|---|---|---|---|---|---|---|---|---|']
        th = np.array(fl['theta'])
        for nm, D in srcs.items():
            M = [d for d in D if d.get('role') == 'merlin' and d.get('camp', 'good') == 'good']
            if len(M) < 30:
                continue
            cells = []
            for lo, hi in ((0, 0.1), (0.5, 1.01)):
                xs, ss, dd = [], [], []
                for d in M:
                    X = np.array(d['x'], dtype=float)
                    fav = int(np.argmax(X[:, 3]))
                    ck = X[fav, 0]
                    if not (lo <= ck < hi):
                        continue
                    xs.append(X[d['y'], 8] - X[fav, 8])
                    Xl, _ = design([d], fl['feats'], tau)[0]
                    u = Xl @ th
                    u = u - u.max()
                    lp = u - math.log(np.exp(u).sum())
                    ss.append(-(lp[d['y']] + math.log(len(u))) / math.log(2))
                    dd.append(X[d['y'], 0])
                cells += [str(len(xs)), f'{np.mean(xs):+.2f}' if xs else '—', f'{np.mean(ss):+.2f}' if ss else '—', f'{np.mean(dd):.2f}' if dd else '—']
            out.append(f'| {nm} | ' + ' | '.join(cells) + ' |')
        out.append('')
    # 每個角色（站長 12/03 擴充）：共識對／錯（公開最看好的那一隊真的乾淨／有紅）時，選的隊「不像忠臣」幾位元；紅方超過忠臣門檻的比例
    if fl and any('favDirty' in d for d in ALL):
        th = np.array(fl['theta'])
        def bits_of(d):
            Xl, _ = design([d], fl['feats'], tau)[0]
            u = Xl @ th
            return float((u.max() - u[d['y']]) / math.log(2))
        hs = [bits_of(d) for d in ALL if d['s'] == 1 and d.get('role') == 'loyal' and 'favDirty' in d]
        thr = float(np.quantile(hs, 0.95)) if hs else float('nan')
        res['beyond_loyal_threshold'] = thr
        out += ['## 每個角色：共識對／錯時放了多少能力（「不像忠臣」的位元）', '',
                f'「不像忠臣」= 忠臣模型（全部真人忠臣擬合）裡，選的隊比忠臣最可能派的隊少幾位元的機率。門檻 = 兩邊都強的真人忠臣 95 百分位 = {thr:.2f} 位元；超過門檻 = 「做了忠臣做不到的事」。',
                '共識對 = 公開看法最看好的那一隊真的乾淨；共識錯 = 真的有紅。紅方隊長的看法用「假設他是忠臣」算。', '',
                '| 資料 | 角色 | 共識對：決策點 | 不像忠臣（平均位元） | 超過門檻 | 共識錯：決策點 | 不像忠臣 | 超過門檻 | 選的隊真的有紅（對／錯） |', '|---|---|---|---|---|---|---|---|---|']
        for nm, D in srcs.items():
            for role, rl in (('loyal', '忠臣'), ('percival', '派西維爾'), ('merlin', '梅林'), ('red', '紅方')):
                R = [d for d in D if 'favDirty' in d and (d.get('camp') == 'evil' if role == 'red' else (d.get('role') == role and d.get('camp', 'good') == 'good'))]
                if len(R) < 30:
                    continue
                cells = []
                dd = []
                for fd in (0, 1):
                    S = [d for d in R if d['favDirty'] == fd]
                    b = [bits_of(d) for d in S]
                    cells += [str(len(S)), f'{np.mean(b):.2f}' if b else '—', f'{100 * np.mean([x > thr for x in b]):.0f}%' if b else '—']
                    dd.append(f'{100 * np.mean([d["chDirty"] for d in S]):.0f}%' if S else '—')
                out.append(f'| {nm} | {rl} | ' + ' | '.join(cells) + f' | {dd[0]}／{dd[1]} |')
        out.append('')
        # 被看穿（站長 12/03 要量的：紅方多放能力時被看穿的比例）：超過門檻（做了忠臣做不到的事）vs 沒超過，這一隊沒過的比例、下一個藍方隊長把他拿掉的比例
        if any('rej' in d for d in ALL):
            out += ['## 放了能力會不會被看穿：超過「忠臣門檻」vs 沒超過', '',
                    '沒過 = 這一隊沒有出任務；拿掉 = 下一個提議的隊長是藍方時，他的隊裡沒有這個隊長。紅方這兩個比例在超過門檻時變高 = 紅方多放能力會被看穿；梅林、派西變高 = 放了資訊大家卻不跟（或刺客的線索）。', '',
                    '| 資料 | 角色 | 沒超過：決策點 | 沒過 | 拿掉 | 超過：決策點 | 沒過 | 拿掉 |', '|---|---|---|---|---|---|---|---|']
            for nm, D in srcs.items():
                for role, rl in (('percival', '派西維爾'), ('merlin', '梅林'), ('red', '紅方')):
                    R = [d for d in D if 'rej' in d and (d.get('camp') == 'evil' if role == 'red' else (d.get('role') == role and d.get('camp', 'good') == 'good'))]
                    if len(R) < 30:
                        continue
                    bb = [bits_of(d) > thr for d in R]
                    cells = []
                    for over in (False, True):
                        S = [d for d, o in zip(R, bb) if o == over]
                        nx = [d['nx'] for d in S if d.get('nb')]
                        cells += [str(len(S)), f'{100 * np.mean([d["rej"] for d in S]):.0f}%' if S else '—', f'{100 * np.mean(nx):.0f}%' if nx else '—']
                    out.append(f'| {nm} | {rl} | ' + ' | '.join(cells) + ' |')
            out.append('')
    # 紅方：共識對紅方對不對（公開看法給真正的紅的平均紅機率 ckRed）
    rsrc = reader if reader else srcs  # 紅方隊長兩種檔都是公開看法
    if fl and any('ckRed' in d for D in rsrc.values() for d in D[:2000]):
        out += ['## 紅方隊長：共識越對（真正的紅被公開看成紅），紅方放的能力越多嗎', '',
                'ckRed = 公開看法給真正的紅（隊長自己除外）的平均紅機率：< 0.4 = 共識錯（紅被看成好人）、≥ 0.5 = 共識對。「不像忠臣」與門檻同上一表。', '',
                '| 資料 | 共識錯：決策點 | 不像忠臣 | 超過門檻 | 共識對：決策點 | 不像忠臣 | 超過門檻 |', '|---|---|---|---|---|---|---|']
        for nm, D in rsrc.items():
            R = [d for d in D if d.get('camp') == 'evil' and 'ckRed' in d]
            if len(R) < 30:
                continue
            cells = []
            for lo, hi in ((0, 0.4), (0.5, 1.01)):
                b = [bits_of(d) for d in R if lo <= d['ckRed'] < hi]
                cells += [str(len(b)), f'{np.mean(b):.2f}' if b else '—', f'{100 * np.mean([x > thr for x in b]):.0f}%' if b else '—']
            out.append(f'| {nm} | ' + ' | '.join(cells) + ' |')
        out.append('')
    # E1：KL
    if any('kl' in d for d in ALL):
        out += ['## E1 公共信念＋私有因子：現行信念和分解後的看法差多少（KL，位元；藍方隊長派隊時）', '', '| 資料 | 忠臣 | 派西維爾 | 梅林 |', '|---|---|---|---|']
        for nm, D in srcs.items():
            cells = []
            for role in ('loyal', 'percival', 'merlin'):
                ks = [d['kl'] for d in D if d.get('role') == role and 'kl' in d]
                cells.append(f'{np.mean(ks):.3f}（{len(ks)}）' if ks else '—')
            out.append(f'| {nm} | ' + ' | '.join(cells) + ' |')
        out.append('')
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--feat', action='append', default=[])
    ap.add_argument('--name', action='append', default=[])
    ap.add_argument('--reader', action='append', default=[], help='E2：`--reader-view` 的真人檔')
    ap.add_argument('--reader-name', action='append', default=[], help='E2：NAME=`--reader-view` 的機器人檔')
    ap.add_argument('--json')
    ap.add_argument('--md')
    a = ap.parse_args()
    ALL = load(a.feat)
    H = [d for d in ALL if d.get('camp', 'good') == 'good']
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
    bots_all = {}
    for spec in a.name:
        nm, p = spec.split('=', 1)
        bots_all[nm] = load([p])
        groups[nm] = [d for d in bots_all[nm] if d.get('camp', 'good') == 'good']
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
    has_cas = any(len(d['x'][0]) > 9 for d in H)
    if has_cas:
        models['full+cascade'] = full + ['cascade']
    res = {'tau': tau, 'n': {g: len(v) for g, v in groups.items()}, 'fits': {}}
    for g, D in groups.items():
        if len(D) < 30:
            continue
        for mn, feats in models.items():
            anyleak = any(any(r[8] != 0 for r in d['x']) for d in D)
            anycas = any(len(d['x'][0]) > 9 and any(r[9] != 0 for r in d['x']) for d in D)
            fs = [f for f in feats if (f != 'leak' or anyleak) and (f != 'cascade' or anycas)]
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
    f = res['fits'].get('h_strong|full+cascade')
    if f and 'cascade' in f['feats']:
        th = dict(zip(f['feats'], f['theta']))
        se = dict(zip(f['feats'], f['se']))
        k = -(th['pDirty'] + th['eReds'])
        res['cascade_strong'] = {'rhoC': -th['cascade'] / k, 'se': se['cascade'] / k, 'theta': th['cascade']}
    f = res['fits'].get('h_all|full+cascade')
    if f and 'cascade' in f['feats']:
        th = dict(zip(f['feats'], f['theta']))
        k = -(th['pDirty'] + th['eReds'])
        res['cascade_all'] = {'rhoC': -th['cascade'] / k, 'theta': th['cascade']}
    reader = {}
    if a.reader:
        RD = load(a.reader)
        reader['真人（全部）'] = RD
        reader['真人（兩邊都強）'] = [d for d in RD if d['s'] == 1]
    for spec in a.reader_name:
        nm, p = spec.split('=', 1)
        reader[nm] = load([p])
    extra = e2e8e1(ALL, bots_all, res, tau, reader)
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
    for nm in ('cascade_strong', 'cascade_all'):
        if nm in res:
            lines.append(f'- 瀑布項（{nm}）：ρc = {res[nm]["rhoC"]:.3f}（係數 {res[nm]["theta"]:+.2f}）')
    lines += [''] + extra
    md = '\n'.join(lines) + '\n'
    if a.md:
        open(a.md, 'w').write(md)
    print(md)


if __name__ == '__main__':
    main()
