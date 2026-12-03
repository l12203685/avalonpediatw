#!/usr/bin/env python3
"""第 96 回合：「極化」的動作（鐵咬、完全照派、連續硬排除同一家、外白／內黑）當成強訊號——真人牌譜 vs 機器人。

  python3 scripts/polar96.py --human h91.jsonl --bot NAME=b.jsonl ... [--json out.json] [--md out.md]

輸入格式同 `neihei95.py`（`realism91.ts --out` 的真人局、`keySpotStudy.ts --export-bot` 的機器人局；
props = [局, 第幾次, 隊長, 隊, 贊成的人, 強制, 出任務]；quests = [局, 隊, 失敗張數]；lakes = [局, 持湖, 被湖, 'o'/'x']）。

定義（座位 1–10；0家 = 10）：
  鐵咬：這一次提議之前「最近一次失敗的任務」T（f 張失敗，|T| − f ≥ 1），這一隊剛好留下 T 裡 |T| − f 人（拿掉的 E = T − 這一隊，|E| = f）。
        機會 = 隊伍人數 ≥ |T| − f 的提議（非強制；強制另列）。只看「上一局」失敗（新鮮的失敗）。
        「3＋1 續派」：留下的核心 K = 這一隊 ∩ T 剛好是更早一局成功任務的那一隊（站長的例子：159 成功、1590 一張失敗、之後 1 派 159＋?）。
  完全照派：`Round93.isExactCopy93`（自己不在上一隊上、上一個隊長在，這一隊 = 上一隊 − 上一個隊長 ＋ 自己；上一隊 = 同一局上一次提議）。
  連續硬排除：同一個隊長在第 2 局起自己連續兩次非強制提議都沒放 X，而這兩次之間別的隊長的提議有一半以上放了 X（大家都放、只有他不放）。
  外白／內黑：第 3 局起非強制提議；隊外贊成／隊上（不是隊長）反對。
量：
  (1) 每一種動作：P(動作 | 機會) 照隊長（投票的人）角色；概似比 LR = P(動作 | 藍) ÷ P(動作 | 紅)。
  (2) 鐵咬：被拿掉的 E 裡有紅的比例（照隊長角色），對照 = 同一個 T 裡隨機拿掉 f 人（不算隊長）有紅的比例。
      完全照派：被照的那幾個人（上一隊 − 上一個隊長）全藍的比例；連續硬排除：X 是紅的比例（對照：X 的底率）。
  (3) 看到之後：別人怎麼投（贊成率，照投票的人陣營；對照 = 同一個情境下不是鐵咬的提議）、下一個隊長（別人）還排除 E 的比例
      （對照 = 同一個 T 裡留下來的人被排除的比例）。
  (4) 鐵咬用來讀人的表（給 `biteRead96`）：每一個機會、每一個可能的 E（T 裡 f 人的組合）→ 這次提議是不是剛好拿掉這個 E，
      照「隊長陣營 × E 裡有沒有紅」分（與 3＋1 分開），舊 2/3（日期）擬合、新 1/3 驗證。
輸出只有合計數字（沒有名字、沒有單局紀錄）。
"""
import argparse, itertools, json, math, os, sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from realism91 import RED, NEED, load, wilson  # noqa: E402

ZH = {'loyal': '忠臣', 'percival': '派西', 'merlin': '梅林', 'assassin': '刺客', 'morgana': '莫甘娜', 'mordred': '莫德雷得', 'oberon': '奧伯倫',
      'blue': '藍方', 'red': '紅方'}


def is_exact_copy(team, me, prev_leader, prev_team):
    if me in prev_team or prev_leader not in prev_team or me not in team or len(team) != len(prev_team):
        return False
    rest = prev_team - {prev_leader}
    return all(x == me or x in rest for x in team)


def strong_of(g):
    return g.get('b') is not None and g.get('r') is not None and g['b'] >= 55 and g['r'] >= 55


def analyse(games, tag_of):
    """tag_of(g) -> list of bucket tags (e.g. ['all', 'strong', 'strongA'])."""
    C = defaultdict(lambda: [0, 0])

    def add(key, hit, w=1):
        C[key][0] += w if hit else 0
        C[key][1] += w

    for g in games:
        tags = tag_of(g)
        roles = g['roles']
        role = lambda s: roles[s - 1]  # noqa: E731
        reds = {s for s in range(1, 11) if role(s) in RED}
        camp = lambda s: 'red' if s in reds else 'blue'  # noqa: E731
        props = g['props']
        qby = {q[0]: q for q in g['quests']}
        winner_blue = g.get('out') in ('blueAlive', 'blueDead') if g.get('out') else None

        def failed_before(rnd):
            """最近一次失敗的任務（只看上一局）。"""
            q = qby.get(rnd - 1)
            if q and q[2] >= NEED[q[0]]:
                return set(q[1]), q[2]
            return None

        def passed_teams_before(rnd):
            return [set(qby[r][1]) for r in range(1, rnd) if r in qby and qby[r][2] < NEED[r]]

        own_hist = defaultdict(list)  # leader -> [(prop index, team set)] R2+ non-forced
        lake_seen = []  # (round, holder, target, claim)
        for l in g.get('lakes', []):
            if len(l) >= 4 and l[1] and l[2]:
                lake_seen.append((l[0], l[1], l[2], l[3]))
        for pi, p in enumerate(props):
            rnd, att, leader, team, appr, forced, went = p
            team = set(team)
            lr = role(leader)
            lc = camp(leader)
            ftag = 'forced' if forced else 'free'
            # ---------- 鐵咬 ----------
            fb = failed_before(rnd)
            if fb:
                T, f = fb
                keepn = len(T) - f
                if keepn >= 1 and len(team) >= keepn:
                    kept = team & T
                    bite = len(kept) == keepn
                    E = T - team
                    plus31 = bite and any(kept == pt for pt in passed_teams_before(rnd))
                    on = 'in' if leader in T else 'out'
                    for t in tags:
                        for who in (lr, lc, 'all'):
                            add((t, 'bite', ftag, who), bite)
                            add((t, 'bite', ftag, who, on), bite)
                            if bite:
                                add((t, 'bite31|bite', ftag, who), plus31)
                        if not forced:
                            # 讀人的表：每一個可能的 E（T 裡 f 人、不含隊長）
                            for Ec in itertools.combinations(sorted(T - {leader}), f):
                                Ec = set(Ec)
                                hit = bite and Ec == E
                                k31 = any((T - Ec) == pt for pt in passed_teams_before(rnd))
                                cell = (t, 'biteLik', lc, 'Ered' if Ec & reds else 'Eblue', '31' if k31 else 'plain')
                                add(cell, hit)
                                add((t, 'biteLik', lc, 'Ered' if Ec & reds else 'Eblue', 'any'), hit)
                                # 私有資訊：隊長自己在失敗的隊上（他知道自己的牌）
                                add((t, 'biteLikT', lc, 'Ered' if Ec & reds else 'Eblue', on), hit)
                                add((t, 'biteLikT', lc, 'Ered' if Ec & reds else 'Eblue', on, '31' if k31 else 'plain'), hit)
                    if bite and E - {leader}:
                        Er = bool(E & reds)
                        # 對照：同一個 T 裡（不算隊長）隨機拿掉 f 人有紅的機率
                        pool = sorted(T - {leader})
                        cs = list(itertools.combinations(pool, f)) if len(pool) >= f else []
                        base = sum(1 for c in cs if set(c) & reds) / len(cs) if cs else float('nan')
                        for t in tags:
                            for who in (lr, lc, 'all'):
                                add((t, 'biteRight', ftag, who), Er)
                                if cs:
                                    C[(t, 'biteBase', ftag, who)][0] += base
                                    C[(t, 'biteBase', ftag, who)][1] += 1
                                if plus31:
                                    add((t, 'biteRight31', ftag, who), Er)
                        # 看到之後：別人的票
                        if not forced and appr is not None:
                            ap = set(appr)
                            for v in range(1, 11):
                                if v == leader:
                                    continue
                                sub = 'Eseat' if v in E else ('team' if v in team else 'out')
                                for t in tags:
                                    add((t, 'biteVote', camp(v), sub), v in ap)
                        # 下一個隊長（別人）還排除 E 嗎（同一局之後）
                        for q in props[pi + 1:]:
                            if q[0] != rnd:
                                break
                            if q[2] == leader:
                                continue
                            qt = set(q[3])
                            for t in tags:
                                add((t, 'biteFollow', camp(q[2]), 'excludeE'), not (E & qt))
                                kept_others = [x for x in kept if x != leader]
                                if kept_others:
                                    C[(t, 'biteFollow', camp(q[2]), 'excludeK')][0] += sum(1 for x in kept_others if x not in qt) / len(kept_others)
                                    C[(t, 'biteFollow', camp(q[2]), 'excludeK')][1] += 1
                            break
                    elif not forced and appr is not None and len(team) >= keepn:
                        ap = set(appr)
                        for v in range(1, 11):
                            if v == leader:
                                continue
                            for t in tags:
                                add((t, 'nonBiteVote', camp(v), 'team' if v in team else 'out'), v in ap)
            # ---------- 持湖者之後的提議（私有資訊：他看到的真實結果） ----------
            if not forced:
                for (lr0, H, X, claim) in lake_seen:
                    if leader != H or rnd <= lr0 or X == H:
                        continue
                    inc = X in team
                    for t in tags:
                        cl = 'o' if claim == 'o' else ('x' if claim == 'x' else 'n')
                        add((t, 'lakeHolderInc', lc, 'Xred' if X in reds else 'Xblue', cl), inc)
                        add((t, 'lakeHolderInc', lc, 'Xred' if X in reds else 'Xblue', 'any'), inc)
                # 別的隊長：放了持湖者 H（宣告 X 好）之後，有沒有也放 X（湖的宣告是公開資訊；H、X 一起信或一起不信）
                for (lr0, H, X, claim) in lake_seen:
                    if claim != 'o' or rnd <= lr0 or leader in (H, X) or X == H or H not in team:
                        continue
                    for t in tags:
                        for who in (lc, lr):
                            add((t, 'lakePair', who, 'Hred' if H in reds else 'Hblue'), X in team)
                            add((t, 'lakePair', who, 'any'), X in team)
            # ---------- 完全照派 ----------
            prev = None
            for q in reversed(props[:pi]):
                if q[0] == rnd:
                    prev = q
                    break
                if q[0] < rnd:
                    break
            if prev is not None and not forced:
                pl, pt = prev[2], set(prev[3])
                if leader not in pt and pl in pt and len(team) == len(pt):
                    xc = is_exact_copy(team, leader, pl, pt)
                    rest = pt - {pl}
                    for t in tags:
                        for who in (lr, lc, 'all'):
                            add((t, 'copy', 'r1' if rnd == 1 else 'r2+', who), xc)
                            if xc:
                                add((t, 'copyClean', 'r1' if rnd == 1 else 'r2+', who), not (rest & reds))
                            add((t, 'copyCleanBase', 'r1' if rnd == 1 else 'r2+', who), not (rest & reds))
                    if xc and appr is not None:
                        ap = set(appr)
                        for v in range(1, 11):
                            if v != leader:
                                for t in tags:
                                    add((t, 'copyVote', camp(v), 'team' if v in team else 'out'), v in ap)
            # ---------- 連續硬排除 ----------
            if rnd >= 2 and not forced:
                hist = own_hist[leader]
                if hist:
                    pj, pteam = hist[-1]
                    between = [set(q[3]) for q in props[pj + 1:pi] if q[2] != leader]
                    if between:
                        for X in range(1, 11):
                            if X == leader:
                                continue
                            share = sum(1 for b in between if X in b) / len(between)
                            if share < 0.5:
                                continue
                            hard = X not in team and X not in pteam
                            for t in tags:
                                for who in (lr, lc, 'all'):
                                    add((t, 'hardEx', who), hard)
                                    if hard:
                                        add((t, 'hardExRed', who), X in reds)
                                    add((t, 'hardExBase', who), X in reds)
                hist.append((pi, team))
            # ---------- 外白／內黑（第 3 局起） ----------
            if rnd >= 3 and not forced and appr is not None:
                ap = set(appr)
                hasred = bool(team & reds)
                for v in range(1, 11):
                    if v == leader:
                        continue
                    vr = role(v)
                    for t in tags:
                        for who in (vr, camp(v), 'all'):
                            if v in team:
                                add((t, 'innerBlack', who), v not in ap)
                            else:
                                add((t, 'outerWhite', who), v in ap)
                        if v not in team and v in ap and v not in reds:
                            add((t, 'outerWhiteRight', vr), not hasred)
                        if v in team and v not in ap and v not in reds:
                            add((t, 'innerBlackRight', vr), bool((team - {v}) & reds))
    return C


def rate(C, key):
    k, n = C.get(key, (0, 0))
    return (k / n if n else float('nan')), n


def fmt(C, key, pct=True):
    p, n = rate(C, key)
    if n == 0:
        return '—'
    return f'{100 * p:.1f}%（{n:.0f}）' if pct else f'{p:.3f}（{n:.0f}）'


def lr_str(C, t, cell, *rest):
    pb, nb = rate(C, (t, cell, *rest[:-1], 'blue') if rest else (t, cell, 'blue'))
    pr, nr = rate(C, (t, cell, *rest[:-1], 'red') if rest else (t, cell, 'red'))
    if nb == 0 or nr == 0 or pr == 0:
        return '—'
    return f'{pb / pr:.2f}'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--human', required=True)
    ap.add_argument('--bot', action='append', default=[])
    ap.add_argument('--json')
    ap.add_argument('--md')
    a = ap.parse_args()
    H = load(a.human)
    dated = sorted([g for g in H if g.get('date')], key=lambda g: g['date'])
    half = {id(g): ('A' if i < len(dated) // 2 else 'B') for i, g in enumerate(dated)}
    fit = {id(g): (i < (2 * len(dated)) // 3) for i, g in enumerate(dated)}

    def htags(g):
        t = ['h_all']
        if id(g) in half:
            t.append('h_all' + half[id(g)])
            t.append('h_fit' if fit[id(g)] else 'h_val')
        if strong_of(g):
            t.append('h_strong')
            if id(g) in half:
                t.append('h_strong' + half[id(g)])
        return t

    C = analyse(H, htags)
    cols = ['h_all', 'h_allA', 'h_allB', 'h_strong', 'h_strongA', 'h_strongB']
    for spec in a.bot:
        name, path = spec.split('=', 1)
        B = load(path)
        Cb = analyse(B, lambda g, n=name: [n])
        for k, v in Cb.items():
            C[k] = v
        cols.append(name)
    out = {'|'.join(map(str, k)): v for k, v in C.items()}
    if a.json:
        with open(a.json, 'w') as f:
            json.dump(out, f)
    head = '| 格 | ' + ' | '.join(cols) + ' |\n|---|' + '---|' * len(cols) + '\n'
    rows = []

    def row(label, keyf, pct=True):
        rows.append(f'| {label} | ' + ' | '.join(fmt(C, keyf(c), pct) for c in cols) + ' |')

    def lrrow(label, keyf):
        cells = []
        for c in cols:
            pb, nb = rate(C, keyf(c, 'blue'))
            pr, nr = rate(C, keyf(c, 'red'))
            cells.append(f'{pb / pr:.2f}' if nb and nr and pr > 0 else '—')
        rows.append(f'| {label} | ' + ' | '.join(cells) + ' |')

    rows.append('| **鐵咬**（上一局失敗、留下 \\|T\\|−f 人；非強制） | ' + ' | '.join('' for _ in cols) + ' |')
    for who in ('blue', 'red', 'loyal', 'percival', 'merlin', 'assassin', 'morgana', 'mordred', 'oberon'):
        row(f'　鐵咬率：{ZH[who]}', lambda c, w=who: (c, 'bite', 'free', w))
    row('　藍方，隊長在 T 裡', lambda c: (c, 'bite', 'free', 'blue', 'in'))
    row('　藍方，隊長不在 T 裡', lambda c: (c, 'bite', 'free', 'blue', 'out'))
    row('　紅方，隊長在 T 裡', lambda c: (c, 'bite', 'free', 'red', 'in'))
    row('　紅方，隊長不在 T 裡', lambda c: (c, 'bite', 'free', 'red', 'out'))
    lrrow('　概似比 LR = P(鐵咬｜藍) ÷ P(鐵咬｜紅)', lambda c, w: (c, 'bite', 'free', w))
    row('　鐵咬裡是「3＋1 續派」（留下的是更早成功的隊）：藍方', lambda c: (c, 'bite31|bite', 'free', 'blue'))
    row('　同上：紅方', lambda c: (c, 'bite31|bite', 'free', 'red'))
    for who in ('blue', 'loyal', 'percival', 'merlin', 'red'):
        row(f'　被咬的人真的是紅：{ZH[who]}隊長', lambda c, w=who: (c, 'biteRight', 'free', w))
    rows.append('| 　（對照）同一個 T 隨機拿掉 f 人有紅：藍方隊長 | ' + ' | '.join(
        (f'{100 * C[(c, "biteBase", "free", "blue")][0] / C[(c, "biteBase", "free", "blue")][1]:.1f}%' if C[(c, 'biteBase', 'free', 'blue')][1] else '—') for c in cols) + ' |')
    row('　3＋1 續派時被咬的人真的是紅：藍方隊長', lambda c: (c, 'biteRight31', 'free', 'blue'))
    row('　3＋1 續派時被咬的人真的是紅：紅方隊長', lambda c: (c, 'biteRight31', 'free', 'red'))
    row('　看到鐵咬：被咬的人（藍）贊成', lambda c: (c, 'biteVote', 'blue', 'Eseat'))
    row('　看到鐵咬：被咬的人（紅）贊成', lambda c: (c, 'biteVote', 'red', 'Eseat'))
    row('　看到鐵咬：隊外藍方贊成（對照：不是鐵咬的隊）', lambda c: (c, 'biteVote', 'blue', 'out'))
    row('　　對照：不是鐵咬的隊，隊外藍方贊成', lambda c: (c, 'nonBiteVote', 'blue', 'out'))
    row('　下一個藍方隊長還排除被咬的人', lambda c: (c, 'biteFollow', 'blue', 'excludeE'))
    rows.append('| 　　對照：留下來的人被下一個藍方隊長排除 | ' + ' | '.join(
        (f'{100 * C[(c, "biteFollow", "blue", "excludeK")][0] / C[(c, "biteFollow", "blue", "excludeK")][1]:.1f}%' if C[(c, 'biteFollow', 'blue', 'excludeK')][1] else '—') for c in cols) + ' |')
    row('　強制局的鐵咬率：藍方', lambda c: (c, 'bite', 'forced', 'blue'))
    row('　強制局的鐵咬率：紅方', lambda c: (c, 'bite', 'forced', 'red'))
    rows.append('| **讀人的表**（每一個機會 × 每一個可能被咬的 E：剛好咬這個 E 的比例） | ' + ' | '.join('' for _ in cols) + ' |')
    for lc in ('blue', 'red'):
        for e in ('Ered', 'Eblue'):
            for k in ('plain', '31'):
                row(f'　{ZH[lc]}隊長、E {"有紅" if e == "Ered" else "全藍"}、{"3＋1" if k == "31" else "一般"}', lambda c, lc=lc, e=e, k=k: (c, 'biteLik', lc, e, k))
    rows.append('| **讀人的表：隊長自己在不在失敗的隊上**（在 = 他知道自己的任務牌） | ' + ' | '.join('' for _ in cols) + ' |')
    for lc in ('blue', 'red'):
        for on in ('in', 'out'):
            for e in ('Ered', 'Eblue'):
                row(f'　{ZH[lc]}隊長、{"在" if on == "in" else "不在"}隊上、E {"有紅" if e == "Ered" else "全藍"}', lambda c, lc=lc, e=e, on=on: (c, 'biteLikT', lc, e, on))
    rows.append('| **持湖者之後自己的提議放不放被湖的人 X**（私有資訊：他看到的真實結果） | ' + ' | '.join('' for _ in cols) + ' |')
    for lc in ('blue', 'red'):
        for cl in ('o', 'x', 'any'):
            for xr in ('Xblue', 'Xred'):
                row(f'　{ZH[lc]}持湖者、宣告 {"好" if cl == "o" else ("壞" if cl == "x" else "任何")}、X {"藍" if xr == "Xblue" else "紅"}：放 X', lambda c, lc=lc, cl=cl, xr=xr: (c, 'lakeHolderInc', lc, xr, cl))
    rows.append('| **別的隊長放了持湖者 H（宣告 X 好）之後也放 X**（非強制、湖之後的局） | ' + ' | '.join('' for _ in cols) + ' |')
    for who in ('blue', 'loyal', 'percival', 'merlin', 'red'):
        for hc in ('any', 'Hblue', 'Hred'):
            row(f'　{ZH[who]}隊長、H {"任何" if hc == "any" else ("藍" if hc == "Hblue" else "紅")}：也放 X', lambda c, w=who, hc=hc: (c, 'lakePair', w, hc))
    rows.append('| **完全照派**（上一隊 − 上一個隊長 ＋ 自己） | ' + ' | '.join('' for _ in cols) + ' |')
    for rr in ('r1', 'r2+'):
        for who in ('blue', 'red', 'loyal', 'percival', 'merlin'):
            row(f'　{"第 1 局" if rr == "r1" else "第 2 局起"}：{ZH[who]}', lambda c, rr=rr, w=who: (c, 'copy', rr, w))
        lrrow(f'　{"第 1 局" if rr == "r1" else "第 2 局起"} LR（藍÷紅）', lambda c, w, rr=rr: (c, 'copy', rr, w))
        row(f'　{"第 1 局" if rr == "r1" else "第 2 局起"}：照派時被照的人全藍（藍方隊長）', lambda c, rr=rr: (c, 'copyClean', rr, 'blue'))
        row(f'　　對照：有機會時上一隊（扣上一個隊長）全藍', lambda c, rr=rr: (c, 'copyCleanBase', rr, 'blue'))
    rows.append('| **連續硬排除**（自己連續兩次都不放 X，別人一半以上放 X） | ' + ' | '.join('' for _ in cols) + ' |')
    for who in ('blue', 'red', 'loyal', 'percival', 'merlin'):
        row(f'　比例：{ZH[who]}', lambda c, w=who: (c, 'hardEx', w))
    lrrow('　LR（藍÷紅）', lambda c, w: (c, 'hardEx', w))
    for who in ('blue', 'loyal', 'percival', 'merlin', 'red'):
        row(f'　X 真的是紅：{ZH[who]}', lambda c, w=who: (c, 'hardExRed', w))
    row('　　對照：X 的底率（藍方隊長）', lambda c: (c, 'hardExBase', 'blue'))
    rows.append('| **外白／內黑**（第 3 局起、非強制） | ' + ' | '.join('' for _ in cols) + ' |')
    for who in ('blue', 'red', 'loyal', 'percival', 'merlin'):
        row(f'　外白率：{ZH[who]}', lambda c, w=who: (c, 'outerWhite', w))
    lrrow('　外白 LR（藍÷紅）', lambda c, w: (c, 'outerWhite', w))
    for who in ('blue', 'red', 'loyal', 'percival', 'merlin'):
        row(f'　內黑率：{ZH[who]}', lambda c, w=who: (c, 'innerBlack', w))
    lrrow('　內黑 LR（藍÷紅）', lambda c, w: (c, 'innerBlack', w))
    md = head + '\n'.join(rows) + '\n'
    if a.md:
        with open(a.md, 'w') as f:
            f.write(md)
    print(md)


if __name__ == '__main__':
    main()
