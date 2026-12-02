#!/usr/bin/env python3
"""第 94 回合（練習局回饋 12/2：紅方協調、1-2 讀法、梅林坐 5家）：真人 vs 機器人的量測。

  python3 scripts/feedback94.py --human h91.jsonl --bot NAME=b.jsonl ... [--json out.json] [--md out.md]

輸入格式同 `feedback93.py`（`realism91.ts --out` 的真人局、`keySpotStudy.ts --export-bot` 的機器人局；座位 1 = 1-1 的隊長）。
真人分：兩邊都強（藍方、紅方平均 PR 都 ≥ 55）照日期前半／後半，另列全部真人。「紅方隊友」= 刺客、莫甘娜、莫德雷德（互相看得到）；奧伯倫看不到他們、他們也看不到奧伯倫。

量的格：
  (i)  紅方能不能推出奧伯倫：
       湖矛盾 = 持湖的人不是相認的紅、把相認的紅宣告成藍（只有奧伯倫會這樣做；真人裡持湖的人真的是奧伯倫的比例）。
       失敗張數 = 失敗的任務上，失敗張數比隊上相認的紅多 → 奧伯倫在隊上其他人裡（剩一個人時就確定）。
       事後：相認的紅當隊長（非強制）把確定的奧伯倫放進隊的比例；相認的紅隊外投票贊成「有奧伯倫、沒有相認的紅」的隊的比例。
  (ii) 公開乾淨的藍方核心：最近一個 0 張失敗的成功任務隊，而且隊上真的都是藍。之後的局（非強制）相認的紅當隊長時，
       隊包含整個核心（＝騎著核心）的比例；同一局有兩個以上相認的紅當隊長時，全部都騎著核心的比例；之後紅方贏的比例（只描述）。
  (iii) 1-2 和 1-1 完全相反（兩隊沒有共同的人）：照 1-2 隊長的角色；完全相反時 1-2 隊長是紅的比例；之後 1-3 的回應
       （留 1-1 的人幾個、留 1-2 的人幾個；1-3 是派西時另列）。
  (iv) 梅林坐 5家（1-5 的隊長＝第 1 局第 5 次的強制提議）：三藍局的刺中率（梅林在 5家 對 不在）、
       梅林那一次強制提議帶了幾個紅、和前面 1-1～1-4 的隊重疊幾人、第 1 局成功的比例；三藍局刺客刺 5家 的比例。
輸出只有合計數字（沒有名字、沒有單局紀錄）。
"""
import argparse, json, os, sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from realism91 import RED, NEED, cls_of, events, load  # noqa: E402
from feedback93 import split_human, fmt  # noqa: E402

KNOWN = {'assassin', 'morgana', 'mordred'}


def analyse(games):
    C = defaultdict(lambda: [0, 0])
    S = defaultdict(lambda: [0.0, 0])

    def add(key, hit):
        C[key][0] += 1 if hit else 0
        C[key][1] += 1

    def avg(key, v):
        S[key][0] += v
        S[key][1] += 1

    for g in games:
        roles = g['roles']
        role = lambda s: roles[s - 1]  # noqa: E731
        known = {s for s in range(1, 11) if role(s) in KNOWN}
        reds = {s for s in range(1, 11) if role(s) in RED}
        oberon = next((s for s in range(1, 11) if role(s) == 'oberon'), None)
        out = g.get('out')
        redwin = out == 'red3' or out == 'blueDead'
        three_blue = out in ('blueAlive', 'blueDead')
        merlin = next((s for s in range(1, 11) if role(s) == 'merlin'), None)
        ob_known = None       # 紅方確定的奧伯倫（座位）
        ob_round = 99
        core = None           # 最近一個 0 張失敗的成功任務隊（真的都是藍）
        core_any = None       # 最近一個 0 張失敗的成功任務隊（不管真的）
        r1 = {}
        succ = 0
        red_lead_round = defaultdict(list)  # round -> [rides?]
        for kind, ev in events(g):
            if kind == 'p':
                rnd, att, leader, team, appr, forced, went = ev
                team = set(team)
                lr = role(leader)
                if rnd == 1 and not forced:
                    r1[att] = (leader, team)
                if rnd == 1 and forced and att == 5:
                    r1[5] = (leader, team)
                # (i) 事後行為
                if ob_known is not None and rnd >= ob_round and not forced:
                    if leader in known:
                        add('ob:lead_incl', ob_known in team)
                    if appr is not None and ob_known in team and not (team & known):
                        for x in known:
                            if x not in team:
                                add('ob:vote_appr', x in appr)
                    if appr is not None and not (team & (known | {oberon})):
                        for x in known:
                            if x not in team:
                                add('ob:vote_appr_blue', x in appr)
                # (ii) 騎著核心
                if core is not None and rnd >= 2 and not forced and leader in known:
                    rides = core <= team
                    add(f'core:ride:R{min(rnd, 4)}', rides)
                    add('core:ride', rides)
                    red_lead_round[rnd].append(rides)
                if core is not None and rnd >= 2 and not forced and appr is not None and core <= team and not (team & (known | {oberon})):
                    for x in known:
                        if x not in team:
                            add('core:vote_appr_core_blue', x in appr)
                # 藍方聽牌（藍方已兩勝）：相認的紅對「沒有相認的紅」的隊投贊成（這一隊過了、成功＝藍方三勝）
                if succ == 2 and not forced and appr is not None and not (team & known):
                    for x in known:
                        add('mp:red_appr_noknown', x in appr)
                        add('mp:red_appr_noknown|ob' if oberon in team else 'mp:red_appr_noknown|noob', x in appr)
                # 5家 的強制提議（第 1、3、5 局的第 5 次）
                if forced and leader == 5 and rnd in (1, 3):
                    c5 = cls_of(role(5))
                    seen = {s for s in range(1, 11) if role(s) in RED and role(s) != 'mordred'}
                    add(f'f5:R{rnd}:noreds:{c5}', len(team & reds) == 0)
                    if c5 == 'merlin':
                        add(f'f5:R{rnd}:seen:merlin', len(team & seen) > 0)
                if core_any is not None and rnd >= 2 and not forced and leader in known:
                    add('coreany:ride', core_any <= team)
            elif kind == 'q':
                rnd, team, fails = ev
                team = set(team)
                failed = fails >= NEED[rnd]
                if not failed:
                    succ += 1
                if not failed and fails == 0:
                    core_any = team
                    core = team if not (team & reds) else None
                kin = len(team & known)
                if fails > kin and ob_known is None:
                    cand = team - known
                    add('ob:failcount_event', True)
                    if len(cand) == 1:
                        ob_known = next(iter(cand))
                        ob_round = rnd + 1
                        add('ob:failcount_certain', True)
            elif kind == 'l':
                rnd, holder, target, claim = ev[0], ev[1], ev[2], ev[3]
                if holder not in known and target in known and claim == 'o':
                    add('ob:lake_event_holder_oberon', holder == oberon)
                    if ob_known is None:
                        ob_known = holder
                        ob_round = rnd + 1
                if holder not in known and target in known:
                    add('ob:lake_on_known_lie', claim == 'o')
        add('ob:any_certain', ob_known is not None)
        if ob_known is not None:
            add('ob:certain_redwin', redwin)
        # (ii) 同一局全部騎著核心
        for rnd, rs in red_lead_round.items():
            if len(rs) >= 2:
                allr = all(rs)
                add('core:all_ride', allr)
                add('core:redwin|all_ride' if allr else 'core:redwin|broke', redwin)
        # (iii) 1-2 和 1-1
        if 1 in r1 and 2 in r1:
            (l1, t1), (l2, t2) = r1[1], r1[2]
            k = len(t1 & t2)
            c2 = cls_of(role(l2))
            opp = k == 0
            add(f'r12:opp:{c2}', opp)
            add('r12:opp:all', opp)
            if c2 != 'red':
                add('r12:opp:blue', opp)
            add('r12:red|opp' if opp else 'r12:red|notopp', c2 == 'red')
            add('r12:multired|opp' if opp else 'r12:multired|notopp', len(t2 & reds) >= 2)
            if c2 != 'red':
                add('r12:t1red|blueopp' if opp else 'r12:t1red|bluenotopp', len(t1 & reds) >= 1)
            if 3 in r1:
                l3, t3 = r1[3]
                c3 = cls_of(role(l3))
                k1 = len((t3 - {l3}) & t1)
                k2 = len((t3 - {l3}) & t2)
                tag = 'opp' if opp else 'notopp'
                add(f'r13:third:{tag}', k1 == 0 and k2 == 0)
                avg(f'r13:k1:{tag}', k1)
                avg(f'r13:k2:{tag}', k2)
                if c3 == 'percival':
                    add(f'r13p:third:{tag}', k1 == 0 and k2 == 0)
                    avg(f'r13p:k1:{tag}', k1)
                    avg(f'r13p:k2:{tag}', k2)
                add(f'r13:redwin:{tag}', redwin)
        # (iv) 梅林坐 5家
        m5 = merlin == 5
        tag = 'm5' if m5 else 'mx'
        if three_blue:
            add(f'm5:hit:{tag}', out == 'blueDead')
            if not m5 and g.get('at') is not None:
                add('m5:kill5|notm5', g['at'] == 5)
        add(f'm5:redwin:{tag}', redwin)
        if m5 and 5 in r1:
            l5, t5 = r1[5]
            avg('m5:forced_reds', len(t5 & reds))
            add('m5:forced_noreds', len(t5 & reds) == 0)
            seen = {s for s in range(1, 11) if role(s) in RED and role(s) != 'mordred'}
            add('m5:forced_noseen', len(t5 & seen) == 0)
            prev = set().union(*[r1[a][1] for a in (1, 2, 3, 4) if a in r1])
            avg('m5:forced_new', len((t5 - {5}) - prev))
            add('m5:forced_self', 5 in t5)
        if (not m5) and 5 in r1 and role(5) != 'merlin':
            l5, t5 = r1[5]
            c5 = cls_of(role(5))
            avg(f'm5x:forced_reds:{c5}', len(t5 & reds))
            add(f'm5x:forced_noreds:{c5}', len(t5 & reds) == 0)

    res = {}
    for k, (h, n) in C.items():
        res[k] = {'p': h / n if n else None, 'n': n}
    for k, (s, n) in S.items():
        res[k] = {'mean': s / n if n else None, 'n': n}
    return res


ROWS = [
    ('(i) 湖矛盾（不是相認的紅把相認的紅宣告成藍）：持湖的人真的是奧伯倫', 'ob:lake_event_holder_oberon'),
    ('　不是相認的紅湖到相認的紅：宣告成藍的比例', 'ob:lake_on_known_lie'),
    ('　失敗張數比隊上相認的紅多（事件數）', 'ob:failcount_event'),
    ('　其中只剩一個人＝確定是奧伯倫', 'ob:failcount_certain'),
    ('　一局裡紅方能確定奧伯倫是誰', 'ob:any_certain'),
    ('　確定之後：相認的紅當隊長、隊上放奧伯倫', 'ob:lead_incl'),
    ('　確定之後：相認的紅隊外贊成「有奧伯倫、沒有相認的紅」的隊', 'ob:vote_appr'),
    ('　確定之後：相認的紅隊外贊成「全藍」的隊', 'ob:vote_appr_blue'),
    ('　確定的局：紅方勝', 'ob:certain_redwin'),
    ('(ii) 相認的紅當隊長（第 2 局起、非強制）：隊包含整個「真的全藍、0 張失敗」的成功隊', 'core:ride'),
    ('　第 2 局', 'core:ride:R2'),
    ('　第 3 局', 'core:ride:R3'),
    ('　第 4 局以後', 'core:ride:R4'),
    ('　（對照）不管核心真的是不是全藍', 'coreany:ride'),
    ('　同一局兩個以上相認的紅當隊長：全部騎著核心', 'core:all_ride'),
    ('　　全部騎著 → 紅方勝', 'core:redwin|all_ride'),
    ('　　至少一個沒騎 → 紅方勝', 'core:redwin|broke'),
    ('　相認的紅隊外贊成「核心＋藍」的隊', 'core:vote_appr_core_blue'),
    ('藍方聽牌：相認的紅贊成「沒有相認的紅」的隊（非強制）', 'mp:red_appr_noknown'),
    ('　隊上真的有奧伯倫', 'mp:red_appr_noknown|ob'),
    ('　隊上沒有奧伯倫（全藍）', 'mp:red_appr_noknown|noob'),
    ('(iii) 1-2 和 1-1 完全相反（沒有共同的人）：全部', 'r12:opp:all'),
    ('　1-2 是忠臣', 'r12:opp:loyal'),
    ('　1-2 是派西', 'r12:opp:percival'),
    ('　1-2 是梅林', 'r12:opp:merlin'),
    ('　1-2 是紅方', 'r12:opp:red'),
    ('　完全相反 → 1-2 隊長是紅', 'r12:red|opp'),
    ('　不是完全相反 → 1-2 隊長是紅', 'r12:red|notopp'),
    ('　完全相反 → 1-2 的隊有 2 個以上的紅', 'r12:multired|opp'),
    ('　不是完全相反 → 1-2 的隊有 2 個以上的紅', 'r12:multired|notopp'),
    ('　藍方 1-2 完全相反時，1-1 的隊真的有紅', 'r12:t1red|blueopp'),
    ('　藍方 1-2 不是完全相反時，1-1 的隊真的有紅', 'r12:t1red|bluenotopp'),
    ('　完全相反之後 1-3 走第三條路（1-1、1-2 的人都不留）', 'r13:third:opp'),
    ('　不是完全相反之後 1-3 走第三條路', 'r13:third:notopp'),
    ('　完全相反之後 1-3 留 1-1 的人（平均）', 'r13:k1:opp'),
    ('　完全相反之後 1-3 留 1-2 的人（平均）', 'r13:k2:opp'),
    ('　1-3 是派西：完全相反之後走第三條路', 'r13p:third:opp'),
    ('　1-3 是派西：不是完全相反之後走第三條路', 'r13p:third:notopp'),
    ('　完全相反的局 → 紅方勝', 'r13:redwin:opp'),
    ('　不是完全相反的局 → 紅方勝', 'r13:redwin:notopp'),
    ('(iv) 三藍局刺中梅林：梅林坐 5家', 'm5:hit:m5'),
    ('　梅林不在 5家', 'm5:hit:mx'),
    ('　紅方勝：梅林坐 5家', 'm5:redwin:m5'),
    ('　紅方勝：梅林不在 5家', 'm5:redwin:mx'),
    ('　梅林不在 5家 的三藍局：刺客刺 5家', 'm5:kill5|notm5'),
    ('　梅林坐 5家：第 1 局強制提議帶的紅（平均）', 'm5:forced_reds'),
    ('　　一個紅都沒帶', 'm5:forced_noreds'),
    ('　　沒帶他看得到的紅', 'm5:forced_noseen'),
    ('　　帶了前面 1-1～1-4 都沒放過的人（平均）', 'm5:forced_new'),
    ('　　自己在隊上', 'm5:forced_self'),
    ('　（對照）忠臣坐 5家：強制提議一個紅都沒帶', 'm5x:forced_noreds:loyal'),
    ('　第 3 局 5家 的強制提議沒有紅：梅林', 'f5:R3:noreds:merlin'),
    ('　　忠臣', 'f5:R3:noreds:loyal'),
    ('　　派西', 'f5:R3:noreds:percival'),
    ('　　紅方', 'f5:R3:noreds:red'),
    ('　第 3 局 5家 梅林的強制提議帶他看得到的紅', 'f5:R3:seen:merlin'),
    ('　第 1 局 5家 的強制提議沒有紅：忠臣', 'f5:R1:noreds:loyal'),
    ('　（對照）派西坐 5家：強制提議一個紅都沒帶', 'm5x:forced_noreds:percival'),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--human')
    ap.add_argument('--bot', action='append', default=[])
    ap.add_argument('--json')
    ap.add_argument('--md')
    a = ap.parse_args()
    res = {}
    if a.human:
        for k, gs in split_human(load(a.human)).items():
            res['human_' + k] = analyse(gs)
            res['human_' + k]['_games'] = {'mean': len(gs), 'n': len(gs)}
    for spec in a.bot:
        name, path = spec.split('=', 1)
        gs = load(path)
        res[name] = analyse(gs)
        res[name]['_games'] = {'mean': len(gs), 'n': len(gs)}
    if a.json:
        with open(a.json, 'w') as f:
            json.dump(res, f, ensure_ascii=False, indent=1)
    cols = list(res.keys())
    lines = ['| 格 | ' + ' | '.join(cols) + ' |', '|' + '---|' * (len(cols) + 1)]
    for label, key in ROWS:
        lines.append(f'| {label} | ' + ' | '.join(fmt(res[c].get(key)) for c in cols) + ' |')
    txt = '\n'.join(lines)
    print(txt)
    if a.md:
        with open(a.md, 'w') as f:
            f.write(txt + '\n')


if __name__ == '__main__':
    main()
