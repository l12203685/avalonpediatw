#!/usr/bin/env python3
"""第 92 回合（第 1、2 局的資訊流；站長 2026-12-01）：公開視角的 210 個紅方世界、第 k 層派隊模型、資訊價值與極化／平滑。

輸入：`realism91.ts --out` 的真人局（座位 1..10、date、b／r 兩邊開打前 PR 平均）或 `keySpotStudy.ts --export-bot` 的機器人局。
只輸出合計數字（沒有玩家名）。

公開後驗（每一局、每一個時間點；所有世界一起更新，G2 教訓）：
  任務：P(失敗張數 f | 隊上紅的人數 k, 第 1–2 局／第 3 局起)（擬合那一半）。
  湖：藍方持湖照實（A0）；紅方持湖 P(宣告 | 目標是紅／藍)（擬合）。
  票（所有模型共用）：P(贊成 | 投票者陣營, 在不在隊上, 隊上有沒有紅, 第 1–2 局／第 3 局起)（擬合；「格子」讀法）。
  派隊（只算第 1、2 局非強制的提議；這是各模型不同的地方）：
    cells：P(隊 | W) = q_陣營(隊長以外的紅 k, 隊長在不在隊上) / 同樣 (k, 在不在) 的隊數（現行信念的派隊格子讀法）。
    L0：藍方隊長（忠臣／派西）照自己的先驗派：exp(s·自己在隊上) / Z（和 W 無關）；梅林 + γ·看得到的紅（≈ 3/4 × 隊上的紅）；
        紅方隊長 exp(s_r·自己 + a_r·隊上其他紅) / Z(W)。
    Lk（k ≥ 1）：同上，藍方再加 β·log P_乾淨(隊 | 第 k−1 層對這個提議之前的公開讀法, 隊長是藍)，紅方加 c·同一項（紅方裝藍）。
    也就是 {1-2} 用 read({1-1}) 讀、{1-3} 用 read({1-2} & {1-1}) 讀……（站長 12/01 的遞迴）。
參數：擬合那一半用真的角色做最大概似（藍方忠臣＋派西一組、梅林一組、紅方一組）。

  python3 scripts/infoFlow92.py --human h91.jsonl [--bot b.jsonl] [--json out.json] [--md out.md]
"""
import argparse
import itertools
import json
import math
import sys

import numpy as np
from scipy.optimize import minimize

RED = {'assassin', 'morgana', 'mordred', 'oberon'}
NEED = {1: 1, 2: 1, 3: 1, 4: 2, 5: 1}
SIZES = {1: 3, 2: 4, 3: 4, 4: 5, 5: 5}
SEATS = list(range(1, 11))
WORLDS = [frozenset(c) for c in itertools.combinations(SEATS, 4)]
NW = len(WORLDS)
WMASK = np.array([sum(1 << (s - 1) for s in w) for w in WORLDS], dtype=np.int64)
SEAT_IN_W = np.array([[1.0 if s in w else 0.0 for w in WORLDS] for s in SEATS])  # [10, 210]
TEAMS = {n: [frozenset(c) for c in itertools.combinations(SEATS, n)] for n in (3, 4, 5)}
TIDX = {n: {t: i for i, t in enumerate(TEAMS[n])} for n in TEAMS}
TMASK = {n: np.array([sum(1 << (s - 1) for s in t) for t in TEAMS[n]], dtype=np.int64) for n in TEAMS}


def popcount(a):
    a = a.copy()
    c = np.zeros_like(a)
    while np.any(a):
        c += a & 1
        a >>= 1
    return c


KRED = {n: popcount(TMASK[n][:, None] & WMASK[None, :]) for n in TEAMS}  # [teams, 210] reds on team
SELF = {n: np.array([[1.0 if s in t else 0.0 for s in SEATS] for t in TEAMS[n]]) for n in TEAMS}  # [teams, 10]
EPS = 1e-4


def is_red(roles, s):
    return roles[s - 1] in RED


def world_of(roles):
    return WORLDS.index(frozenset(s for s in SEATS if is_red(roles, s)))


def strong(g):
    return g.get('b') is not None and g.get('r') is not None and g['b'] >= 55 and g['r'] >= 55


# ---------------------------------------------------------------- fitting the shared cells (votes, missions, lakes, proposal cells)

class Cells:
    def __init__(self, games):
        mis = np.ones((2, 6, 6)) * 0.5  # [early/late, k, f]
        vote = np.ones((2, 2, 2, 2, 2)) * 1.0  # [camp red, on, hasRed, late, approve]
        lake = np.ones((2, 2)) * 1.0  # red holder: [target red, claim x]
        pc = {c: {} for c in (0, 1)}  # proposal cells: camp -> (round, k_other, self) -> count
        for g in games:
            roles = g['roles']
            for (r, team, f) in g['quests']:
                k = sum(1 for s in team if is_red(roles, s))
                mis[1 if r >= 3 else 0, k, min(f, 5)] += 1
            for (r, a, ld, team, appr, forced, went) in g['props']:
                hr = 1 if any(is_red(roles, s) for s in team) else 0
                if appr is not None and not forced:
                    ap = set(appr)
                    for v in SEATS:
                        vote[1 if is_red(roles, v) else 0, 1 if v in team else 0, hr, 1 if r >= 3 else 0, 1 if v in ap else 0] += 1
                if not forced and r <= 2:
                    c = 1 if is_red(roles, ld) else 0
                    k = sum(1 for s in team if s != ld and is_red(roles, s))
                    key = (r, k, 1 if ld in team else 0)
                    pc[c][key] = pc[c].get(key, 0) + 1
            for (r, h, t, cl) in g['lakes']:
                if cl and is_red(roles, h):
                    lake[1 if is_red(roles, t) else 0, 1 if cl == 'x' else 0] += 1
        self.mis = mis / mis.sum(axis=2, keepdims=True)
        self.vote = vote / vote.sum(axis=4, keepdims=True)
        self.lake = lake / lake.sum(axis=1, keepdims=True)
        self.pc = {}
        for c in (0, 1):
            for r in (1, 2):
                n = SIZES[r]
                tot = sum(v for (rr, k, sf), v in pc[c].items() if rr == r) + 0.5 * 2 * (n + 1)
                for k in range(0, n + 1):
                    for sf in (0, 1):
                        self.pc[(c, r, k, sf)] = (pc[c].get((r, k, sf), 0) + 0.5) / tot


def mission_log(cells, r, team, f):
    n = len(team)
    k = KRED[n][TIDX[n][frozenset(team)]]
    return np.log(np.maximum(cells.mis[1 if r >= 3 else 0, k, min(f, 5)], EPS))


def vote_log(cells, r, team, appr):
    n = len(team)
    hr = (KRED[n][TIDX[n][frozenset(team)]] > 0).astype(int)
    ap = set(appr)
    lw = np.zeros(NW)
    late = 1 if r >= 3 else 0
    for v in SEATS:
        on = 1 if v in team else 0
        a = 1 if v in ap else 0
        red = SEAT_IN_W[v - 1].astype(int)
        lw += np.log(np.maximum(cells.vote[red, on, hr, late, a], EPS))
    return lw


def lake_log(cells, h, t, cl):
    if not cl:
        return np.zeros(NW)
    hred = SEAT_IN_W[h - 1] > 0
    tred = SEAT_IN_W[t - 1] > 0
    x = cl == 'x'
    truthful = (tred == x)
    lw = np.where(hred, np.log(np.maximum(cells.lake[tred.astype(int), int(x)], EPS)), np.where(truthful, 0.0, math.log(1e-3)))
    return lw


def cells_prop_log(cells, r, ld, team):
    """現行信念的派隊格子：q(k_other, self) / 同樣 (k, self) 的隊數；紅方隊長的世界用紅方的格子。"""
    n = len(team)
    t = frozenset(team)
    ti = TIDX[n][t]
    sf = 1 if ld in t else 0
    lred = SEAT_IN_W[ld - 1] > 0
    k_other = KRED[n][ti] - (lred & (ld in t)).astype(int)
    # number of teams of size n with the same self flag and k_other reds among the non-leader seats, per world
    out = np.zeros(NW)
    for c in (0, 1):
        sel = lred if c == 1 else ~lred
        reds_avail = 4 - (1 if c == 1 else 0)
        goods_avail = 9 - reds_avail
        m = n - sf
        cnt = np.array([math.comb(reds_avail, int(k)) * math.comb(goods_avail, m - int(k)) if 0 <= m - int(k) else 0 for k in k_other])
        q = np.array([cells.pc[(c, r, int(k), sf)] for k in k_other])
        val = np.log(np.maximum(q / np.maximum(cnt, 1), 1e-12))
        out = np.where(sel, val, out)
    return out


# ---------------------------------------------------------------- level-k proposal model

def lclean_all(w, ld, n):
    """log P(隊上除了隊長沒有紅 | 讀法 w, 隊長是藍) for every team of size n."""
    wb = w * (SEAT_IN_W[ld - 1] == 0)
    s = wb.sum()
    if s <= 0:
        return np.zeros(len(TEAMS[n]))
    clean = (KRED[n] == 0).astype(float) @ wb / s
    # team containing the leader: the leader is blue in these worlds, so KRED counts only the others
    return np.log(np.maximum(clean, 1e-9))


def lk_prop_log(P, r, ld, team, w_read):
    """第 k 層的派隊概似（所有 210 個世界）。P = 參數 dict；w_read = 這個提議之前的第 k−1 層讀法（None = 第 0 層）。"""
    n = len(team)
    ti = TIDX[n][frozenset(team)]
    selfv = SELF[n][:, ld - 1]
    lc = lclean_all(w_read, ld, n) if w_read is not None else np.zeros(len(TEAMS[n]))
    lred = SEAT_IN_W[ld - 1] > 0
    kr = KRED[n] - (lred[None, :] & (selfv[:, None] > 0)).astype(int)  # other reds on the team in each world
    # blue loyal/Percival: world-independent
    lb = P['sb'] * selfv + P['b'] * lc
    lb = lb - _lse(lb)
    pb = lb[ti]
    # Merlin: + gamma * 0.75 * reds on team (Mordred hidden)
    lm = (P['sm'] * selfv + P.get('bm', 0.0) * lc)[:, None] + P['g'] * 0.75 * kr
    lm = lm - _lse0(lm)
    pm = lm[ti]
    # red leader
    lr = (P['sr'] * selfv + P['c'] * lc)[:, None] + P['a'] * kr
    lr = lr - _lse0(lr)
    pr = lr[ti]
    blue = np.logaddexp(math.log(5 / 6) + pb, math.log(1 / 6) + pm)
    return np.where(lred, pr, blue)


def _lse(x):
    m = x.max()
    return m + math.log(np.exp(x - m).sum())


def _lse0(x):
    m = x.max(axis=0, keepdims=True)
    return m + np.log(np.exp(x - m).sum(axis=0, keepdims=True))


# ---------------------------------------------------------------- per-game event stream and reads

def events(g):
    """依時間順序：('prop', idx) 提議（含票）、('quest', r)、('lake', r)。"""
    ev = []
    qs = {q[0]: q for q in g['quests']}
    lk = {}
    for l in g['lakes']:
        lk.setdefault(l[0], []).append(l)
    last_r = 0
    for i, p in enumerate(g['props']):
        r = p[0]
        while last_r < r - 1:
            last_r += 1
            if last_r in qs:
                ev.append(('quest', qs[last_r]))
            for l in lk.get(last_r, []):
                ev.append(('lake', l))
        ev.append(('prop', i))
    while last_r < 5:
        last_r += 1
        if last_r in qs:
            ev.append(('quest', qs[last_r]))
        for l in lk.get(last_r, []):
            ev.append(('lake', l))
    return ev


def run_game(g, cells, model, P=None, prev_reads=None, upto_round=2):
    """跑一局；回傳 (每個事件之前的 log 權重, 每個第 1–2 局非強制提議之前的讀法)。
    model: 'none'（不讀派隊）| 'cells' | 'lk'。prev_reads: 第 k−1 層每個提議之前的讀法（第 k 層用；None = 第 0 層）。"""
    lw = np.zeros(NW)
    reads = {}
    snaps = []
    for kind, x in events(g):
        if kind == 'prop':
            i = x
            r, a, ld, team, appr, forced, went = g['props'][i]
            if r > upto_round + 1:
                break
            snaps.append(('prop', i, lw.copy()))
            if r <= upto_round and not forced:
                w = np.exp(lw - lw.max())
                reads[i] = w / w.sum()
                if model == 'cells':
                    lw = lw + cells_prop_log(cells, r, ld, team)
                elif model == 'lk':
                    lw = lw + lk_prop_log(P, r, ld, team, prev_reads[i] if prev_reads is not None else None)
            if appr is not None and not forced and r <= upto_round:
                lw = lw + vote_log(cells, r, team, appr)
        elif kind == 'quest':
            r, team, f = x
            if r > upto_round:
                snaps.append(('quest', r, lw.copy()))
                break
            snaps.append(('prequest', r, lw.copy()))
            lw = lw + mission_log(cells, r, team, f)
            snaps.append(('afterquest', r, lw.copy()))
        else:
            r, h, t, cl = x
            if r > upto_round:
                break
            lw = lw + lake_log(cells, h, t, cl)
    snaps.append(('end', 0, lw.copy()))
    return snaps, reads


def fit_level(games, cells, prev):
    """最大概似擬合第 k 層參數（prev = 每局第 k−1 層讀法 dict 或 None）；每一類一個條件 logit（解析梯度）。"""
    with_read = prev is not None
    feats = {'b': [], 'm': [], 'r': []}
    for gi, g in enumerate(games):
        roles = g['roles']
        wi = world_of(roles)
        for i, p in enumerate(g['props']):
            r, a, ld, team, appr, forced, went = p
            if r > 2 or forced:
                continue
            cls = 'r' if is_red(roles, ld) else ('m' if roles[ld - 1] == 'merlin' else 'b')
            n = len(team)
            ti = TIDX[n][frozenset(team)]
            selfv = SELF[n][:, ld - 1]
            rd = prev[gi].get(i) if with_read else None
            lc = lclean_all(rd, ld, n) if rd is not None else np.zeros(len(TEAMS[n]))
            kr = KRED[n][:, wi] - (selfv > 0).astype(int) * (1 if ld in WORLDS[wi] else 0)
            cols = [selfv]
            if cls != 'b':
                cols.append((0.75 if cls == 'm' else 1.0) * kr)
            if with_read:
                cols.append(lc)
            feats[cls].append((np.stack(cols, axis=1), ti))
    P = {'sb': 0.0, 'b': 0.0, 'sm': 0.0, 'g': 0.0, 'bm': 0.0, 'sr': 0.0, 'a': 0.0, 'c': 0.0}
    for cls, rows in feats.items():
        if not rows:
            continue
        k = rows[0][0].shape[1]

        def f(th):
            tot = 0.0
            gr = np.zeros(k)
            for F, ti in rows:
                x = F @ th
                m = x.max()
                e = np.exp(x - m)
                z = e.sum()
                tot -= x[ti] - (m + math.log(z))
                gr -= F[ti] - (e / z) @ F
            return tot, gr
        res = minimize(f, np.zeros(k), jac=True, method='BFGS')
        th = list(res.x)
        if cls == 'b':
            P['sb'] = th[0]
            P['b'] = th[1] if with_read else 0.0
        elif cls == 'm':
            P['sm'], P['g'] = th[0], th[1]
            P['bm'] = th[2] if with_read else 0.0
        else:
            P['sr'], P['a'] = th[0], th[1]
            P['c'] = th[2] if with_read else 0.0
    return P


# ---------------------------------------------------------------- evaluation

def seat_red(lw, exclude=None):
    w = np.exp(lw - lw.max())
    if exclude is not None:
        w = w * (SEAT_IN_W[exclude - 1] == 0)
    w = w / w.sum()
    return SEAT_IN_W @ w, w


def entropy(w):
    w = w[w > 0]
    return float(-(w * np.log2(w)).sum())


def score_games(games, cells, model, P=None, prevs=None, upto_round=2):
    """「誰是紅」在第 3 局第 1 個提議前（第 2 局任務＋湖之後）的 Brier／對數損失；公開視角（所有座位都不確定）。"""
    br = ll = 0.0
    n = 0
    for gi, g in enumerate(games):
        snaps, _ = run_game(g, cells, model, P, prevs[gi] if prevs is not None else None, upto_round)
        lw = snaps[-1][2]
        pr, _ = seat_red(lw)
        y = np.array([1.0 if is_red(g['roles'], s) else 0.0 for s in SEATS])
        br += float(((pr - y) ** 2).sum())
        ll += float(-(y * np.log(np.maximum(pr, 1e-6)) + (1 - y) * np.log(np.maximum(1 - pr, 1e-6))).sum())
        n += 10
    return br / n, ll / n


def level_reads(games, cells, P, prevs):
    out = []
    for gi, g in enumerate(games):
        _, reads = run_game(g, cells, 'lk', P, prevs[gi] if prevs is not None else None)
        out.append(reads)
    return out


def mission_eig(cells, r, team, w):
    """任務結果（失敗張數）對 210 個世界的期望資訊（bits）、各種結果的機率。"""
    n = len(team)
    k = KRED[n][TIDX[n][frozenset(team)]]
    pf = cells.mis[1 if r >= 3 else 0][k]  # [210, 6]
    h0 = entropy(w)
    eig = 0.0
    for f in range(6):
        joint = w * pf[:, f]
        p = joint.sum()
        if p <= 1e-12:
            continue
        eig += p * (h0 - entropy(joint / p))
    return eig


def team_scores(cells, r, ld, n, w):
    """這個隊長所有 n 人隊的 P(乾淨 | 隊長是藍) 和任務的期望資訊。"""
    lc = np.exp(lclean_all(w, ld, n))
    wb = w * (SEAT_IN_W[ld - 1] == 0)
    wb = wb / wb.sum()
    pf = cells.mis[1 if r >= 3 else 0]  # [k, f]
    h0 = entropy(wb)
    eig = np.zeros(len(TEAMS[n]))
    for f in range(6):
        joint = wb[None, :] * pf[KRED[n], f]  # [teams, 210]
        p = joint.sum(axis=1)
        q = joint / np.maximum(p[:, None], 1e-300)
        hq = -(np.where(q > 0, q * np.log2(np.maximum(q, 1e-300)), 0)).sum(axis=1)
        eig += p * (h0 - hq)
    return lc, eig


def all_level_reads(games, cells, Ps):
    prevs = None
    for P in Ps:
        prevs = level_reads(games, cells, P, prevs)
    return prevs


def describe(games, cells, Ps, label):
    """第 1、2 局：提議離「最乾淨」多遠、開紅換到什麼、極化／平滑。公開讀法 = 最後一層 Lk。"""
    prev = all_level_reads(games, cells, Ps[:-1]) if len(Ps) > 1 else None
    P = Ps[-1]
    acc = {}

    def add(key, v):
        a = acc.setdefault(key, [0, 0.0, 0.0])
        a[0] += 1
        a[1] += v
        a[2] += v * v
    for gi, g in enumerate(games):
        roles = g['roles']
        snaps, reads = run_game(g, cells, 'lk', P, prev[gi] if prev is not None else None)
        blue_win = 1 if g['out'] == 'blueAlive' else 0
        three = 1 if g['out'] != 'red3' else 0
        hit = (1 if g['out'] == 'blueDead' else 0) if three else None
        endw = seat_red(snaps[-1][2])
        y = np.array([1.0 if is_red(roles, s) else 0.0 for s in SEATS])
        brier3 = float(((endw[0] - y) ** 2).mean())
        h_end = entropy(endw[1])
        # proposals
        for i, p in enumerate(g['props']):
            r, a_, ld, team, appr, forced, went = p
            if r > 2 or forced or i not in reads:
                continue
            w = reads[i]
            n = len(team)
            lc, eig = team_scores(cells, r, ld, n, w)
            ti = TIDX[n][frozenset(team)]
            ratio = lc[ti] / lc.max()
            camp = 'red' if is_red(roles, ld) else ('merlin' if roles[ld - 1] == 'merlin' else 'blue')
            withself = SELF[n][:, ld - 1] > 0
            # EIG percentile among teams with the leader and Pclean >= 0.7 max (the leader's reasonable set)
            cand = withself & (lc >= 0.7 * lc.max())
            if cand.sum() >= 2:
                pr_eig = float((eig[cand] < eig[ti]).mean())
            else:
                pr_eig = None
            haspred = any(is_red(roles, s) for s in team)
            for grp in (camp, 'all'):
                add(f'prop|R{r}|{grp}|ratio', ratio)
                add(f'prop|R{r}|{grp}|open', 1.0 if ratio < 0.7 else 0.0)
                add(f'prop|R{r}|{grp}|redOnTeam', 1.0 if haspred else 0.0)
                add(f'prop|R{r}|{grp}|eig', eig[ti])
                add(f'prop|R{r}|{grp}|eigGreedy', eig[np.argmax(np.where(withself, lc, -1))])
                if pr_eig is not None:
                    add(f'prop|R{r}|{grp}|eigPct', pr_eig)
            # blue off-team votes on low-ratio teams
            if appr is not None:
                ap = set(appr)
                for v in SEATS:
                    if v in team or is_red(roles, v):
                        continue
                    lcv, _ = team_scores(cells, r, v, n, w)
                    rv = lcv[ti] / lcv.max()
                    b = 'lo' if rv < 0.7 else ('mid' if rv < 0.9 else 'hi')
                    add(f'vote|R{r}|blueOff|{b}|approve', 1.0 if v in ap else 0.0)
        # missions R1/R2: pre-mission read, EIG, ratio, outcome
        pre = {x[1]: x[2] for x in snaps if x[0] == 'prequest'}
        post = {x[1]: x[2] for x in snaps if x[0] == 'afterquest'}
        for (r, team, f) in g['quests']:
            if r > 2 or r not in pre:
                continue
            went = [p for p in g['props'] if p[0] == r and p[6]]
            if not went:
                continue
            p = went[-1]
            ld = p[2]
            camp = 'red' if is_red(roles, ld) else ('merlin' if roles[ld - 1] == 'merlin' else 'blue')
            # proposal-time read (before its own proposal) for the ratio; pre-mission read for the EIG
            idx = g['props'].index(p)
            w0 = reads.get(idx)
            if w0 is None:  # forced 5th
                wtmp = np.exp(pre[r] - pre[r].max())
                w0 = wtmp / wtmp.sum()
            n = len(team)
            lc, eig = team_scores(cells, r, ld, n, w0)
            ti = TIDX[n][frozenset(team)]
            ratio = lc[ti] / lc.max()
            wpre = np.exp(pre[r] - pre[r].max())
            wpre /= wpre.sum()
            wpost = np.exp(post[r] - post[r].max())
            wpost /= wpost.sum()
            e = mission_eig(cells, r, team, wpre)
            drop = entropy(wpre) - entropy(wpost)
            kind = 'greedy' if ratio >= 0.9 else ('open' if ratio < 0.7 else 'mid')
            failed = 1 if f >= NEED[r] else 0
            for grp in (camp, 'anyLeader'):
                for k2 in (kind, 'all'):
                    base = f'mis|R{r}|{grp}|{k2}'
                    add(base + '|n', 1.0)
                    add(base + '|eig', e)
                    add(base + '|drop', drop)
                    add(base + '|failed', failed)
                    add(base + '|blueWin', blue_win)
                    add(base + '|three', three)
                    if hit is not None:
                        add(base + '|hit', hit)
                    add(base + '|brier3', brier3)
                    add(base + '|hEnd', h_end)
            # 極化／平滑（藍方隊長出任務的隊）：期望資訊在隊長「合理的隊」（含自己、乾淨機率 ≥ 0.7 × 最乾淨）裡的百分位
            if camp == 'blue':
                withself = SELF[n][:, ld - 1] > 0
                cand = withself & (lc >= 0.7 * lc.max())
                if cand.sum() >= 3:
                    pr = float((eig[cand] < eig[ti]).mean())
                    style = 'pol' if pr >= 0.67 else ('smo' if pr <= 0.33 else 'mid')
                    l1 = g.get('l1') or 1
                    rel = (ld - l1) % 10 + 1
                    states = ['all', 'att' + ('Early' if p[1] <= 3 else 'Late'), 'seat' + ('Early' if rel <= 5 else 'Late')]
                    if r == 2:
                        q1 = [q for q in g['quests'] if q[0] == 1]
                        states.append('r1' + ('Fail' if q1 and q1[0][2] >= 1 else 'Ok'))
                    for st in states:
                        base = f'br|R{r}|{style}|{st}'
                        add(base + '|n', 1.0)
                        add(base + '|failed', failed)
                        add(base + '|blueWin', blue_win)
                        add(base + '|three', three)
                        if hit is not None:
                            add(base + '|hit', hit)
                        add(base + '|brier3', brier3)
            # EIG tercile (blue leaders) -> outcomes
            if camp == 'blue':
                t = 'eigLo' if e < 0.35 else ('eigHi' if e >= 0.6 else 'eigMid')
                base = f'eigT|R{r}|{t}'
                add(base + '|n', 1.0)
                add(base + '|eig', e)
                add(base + '|blueWin', blue_win)
                add(base + '|three', three)
                if hit is not None:
                    add(base + '|hit', hit)
                add(base + '|brier3', brier3)
                add(base + '|failed', failed)
    out = {}
    for k, (n, s, s2) in acc.items():
        m = s / n
        sd = math.sqrt(max(s2 / n - m * m, 0) / max(n - 1, 1))
        out[k] = [n, round(m, 4), round(sd, 4)]
    return out


def fit_levels(fit, cells, levels):
    Ps = []
    prev = None
    for k in range(levels):
        P = fit_level(fit, cells, prev)
        Ps.append(P)
        prev = level_reads(fit, cells, P, prev)
    return Ps


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--human', required=True)
    ap.add_argument('--bot')
    ap.add_argument('--json')
    ap.add_argument('--levels', type=int, default=3)
    ap.add_argument('--part', default='levels')
    ap.add_argument('--bot-only', action='store_true')
    a = ap.parse_args()
    H = [json.loads(l) for l in open(a.human)]
    H = [g for g in H if g['out']]
    H.sort(key=lambda g: g.get('date') or '0000')
    half = len(H) // 2
    splits = {'A': (H[:half], H[half:]), 'B': (H[half:], H[:half])}
    result = {}
    if a.part == 'fit':
        # 全部真人局擬合 → `src/ai/belief/levelK92.ts` 的 LEVEL_K_92（任務格子、第 1–2 局的票格子、第 0..levels−1 層參數）
        cells = Cells(H)
        Ps = fit_levels(H, cells, a.levels)
        out = {'mis': [[[round(float(x), 5) for x in row] for row in tab] for tab in cells.mis],
               'vote': [round(float(x), 5) for x in cells.vote.reshape(-1)],
               'L': [{k: round(float(v), 4) for k, v in P.items()} for P in Ps]}
        print(json.dumps(out))
        return
    if a.part == 'describe':
        for sp, (fit, test) in ({} if a.bot_only else splits).items():
            cells = Cells(fit)
            Ps = fit_levels(fit, cells, a.levels)
            result[f'human|{sp}'] = describe(test, cells, Ps, 'human')
            result[f'humanStrong|{sp}'] = describe([g for g in test if strong(g)], cells, Ps, 'strong')
            print('done', sp, file=sys.stderr)
        if a.bot:
            B = [json.loads(l) for l in open(a.bot)]
            B = [g for g in B if g['out']]
            bh = len(B) // 2
            for sp, (fit, test) in {'A': (B[:bh], B[bh:]), 'B': (B[bh:], B[:bh])}.items():
                cells = Cells(fit)
                Ps = fit_levels(fit, cells, a.levels)
                result[f'bot|{sp}'] = describe(test, cells, Ps, 'bot')
                result[f'bot|{sp}|params'] = Ps
                print('done bot', sp, file=sys.stderr)
        if a.json:
            json.dump(result, open(a.json, 'w'), indent=0)
        return
    for sp, (fit, test) in splits.items():
        cells = Cells(fit)
        res = {}
        res['none'] = score_games(test, cells, 'none')
        res['cells'] = score_games(test, cells, 'cells')
        prev_fit = prev_test = None
        for k in range(a.levels):
            P = fit_level(fit, cells, prev_fit)
            res[f'L{k}'] = score_games(test, cells, 'lk', P, prev_test)
            res[f'L{k}_params'] = {kk: round(float(v), 3) for kk, v in P.items()}
            prev_fit = level_reads(fit, cells, P, prev_fit)
            prev_test = level_reads(test, cells, P, prev_test)
            print(sp, k, res[f'L{k}'], res[f'L{k}_params'], file=sys.stderr)
        result[sp] = res
        print(sp, json.dumps(res), file=sys.stderr)
    if a.json:
        json.dump(result, open(a.json, 'w'), indent=1)
    print(json.dumps(result, indent=1))


if __name__ == '__main__':
    main()
