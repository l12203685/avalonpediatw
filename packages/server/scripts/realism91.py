#!/usr/bin/env python3
"""第 91 回合（像真人、不被摸出規律）：真人 vs 機器人的「打法規律」基準比例。

  python3 scripts/realism91.py --human h91.jsonl --bot NAME=b.jsonl ... [--replay NAME=r.jsonl ...] [--json out.json] [--md out.md]

輸入：
  --human  `realism91.ts --out` 的真人局（帶 date、b、r）。分：兩邊都強（藍方 6 座位、紅方 4 座位開打前 PR 平均都 ≥ 55）照日期前半／後半
           （時間切分：前半擬合、後半驗證），另列全部真人。
  --bot    `keySpotStudy.ts --export-bot` 的機器人局（自我對打，同一個格式）。
  --replay `keySpotStudy.ts --replay` 的真人局重播（機器人在真人的同一個決策點上的決定；只量得到單一決策的格）。

量的格（座位一律以 1-1 隊長為 1家；「公開確定」只用規則＋桌上慣例 A0／A1：
  A1 乾淨隊 = 紅方已兩勝時 0 張失敗的任務隊；公開的好人 = A1 乾淨隊的人＋公開好人持湖說「好」的人；
  公開的紅 = 公開好人持湖說「壞」的人、或出失敗的隊扣掉公開好人後剩下的人數 = 失敗張數）：
  1. 鐵咬：第 2 局起自己非強制的提議至少 2 次、而且都排除 X，X 在隊上的非強制提議自己每一票都反對（至少 1 票），
     X 從頭到尾「零公開證據」（沒坐過出失敗的任務、沒被湖說壞）。量「每個有資格的座位平均鐵咬幾個人」與「至少鐵咬一個人的比例」。
  2. 成功之後下一局的提議（非強制）：照派（包含整個上一隊）／只拆一個（留下 t−1 人）／拆兩個以上；「不照派的提議裡只拆一個」的比例。
  3. 同一局連續兩個隊長（第 2 局起、都非強制）的隊：平均 Jaccard、完全相同、「另一邊」（重疊 ≤ 一半）。
  4. 省時間：紅方已兩勝、第 3 局 0 張失敗（A1 乾淨隊）之後的第 4 局：提議包含整個第 3 局隊的比例、隊上的人內黑率、出任務前的提議數。
  5. 湖：持湖者「自己看得到」（紅方湖紅方隊友、梅林湖看得到的紅）、「公開已確定」（公開的好人／紅）的比例；
     紅方持湖者已經公開是紅、還把湖交給公開的好人。
  6. 照派：成功之後下一局第一個非強制提議包含整個上一隊，分隊長角色 × 隊長在不在上一隊。
  7. 外白：出任務的提議（非強制、第 3 局起）上，隊外贊成的人是紅的比例，分任務成功／失敗；對照隊外反對的人。
  8. 省時間（整體）：每局提議數、走到第 5 次（強制）的局數比例。
輸出只有合計數字（沒有名字、沒有單局紀錄）。
"""
import argparse, json, math, re, sys
from collections import defaultdict

RED = {'assassin', 'morgana', 'mordred', 'oberon'}
NEED = {1: 1, 2: 1, 3: 1, 4: 2, 5: 1}


def cls_of(role):
    if role in RED:
        return 'red'
    return role if role in ('merlin', 'percival') else 'loyal'


def wilson(k, n, z=1.96):
    if n == 0:
        return (float('nan'), float('nan'))
    p = k / n
    d = 1 + z * z / n
    c = p + z * z / (2 * n)
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return ((c - h) / d, (c + h) / d)


def load(path):
    out = []
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line:
                out.append(json.loads(line))
    return out


def sees(holder_role, target_role):
    """持湖者靠自己的視野就知道 target 的陣營（紅看紅隊友、梅林看紅）。"""
    if holder_role in RED and holder_role != 'oberon':
        return target_role in RED and target_role != 'oberon'
    if holder_role == 'merlin':
        return target_role in RED and target_role != 'mordred'
    return False


class Public:
    """沿著一局往前走的公開確定（A0／A1 慣例）。"""

    def __init__(self):
        self.good = set()
        self.red = set()
        self.fails = 0
        self.succ = 0
        self.failed_teams = []
        self.lake_x = set()
        self.on_fail = set()

    def quest(self, rnd, team, fails):
        failed = fails >= NEED[rnd]
        if not failed and fails == 0 and self.fails == 2:
            self.good |= set(team)
        if failed:
            self.failed_teams.append((set(team), fails))
        if fails > 0:
            self.on_fail |= set(team)
        if failed:
            self.fails += 1
        else:
            self.succ += 1
        self._close()

    def lake(self, holder, target, claim):
        if claim == 'x':
            self.lake_x.add(target)
        if holder in self.good:
            if claim == 'o':
                self.good.add(target)
            elif claim == 'x':
                self.red.add(target)
        self._close()

    def _close(self):
        for team, f in self.failed_teams:
            rest = team - self.good
            if len(rest) == f:
                self.red |= rest


def events(g):
    """依時間排序的事件：('p', prop) / ('q', quest) / ('l', lake)。湖在那一局任務之後。"""
    ev = []
    qby = {q[0]: q for q in g['quests']}
    lby = defaultdict(list)
    for l in g['lakes']:
        lby[l[0]].append(l)
    for rnd in range(1, 6):
        ps = [p for p in g['props'] if p[0] == rnd]
        for p in ps:
            ev.append(('p', p))
        if rnd in qby:
            ev.append(('q', qby[rnd]))
            for l in lby.get(rnd, []):
                ev.append(('l', l))
    return ev


def analyse(games):
    C = defaultdict(lambda: [0, 0])
    S = defaultdict(float)
    for g in games:
        roles = g['roles']
        role = lambda s: roles[s - 1]
        pub = Public()
        prev_mission = None  # (round, team set, passed)
        props_by_round = defaultdict(list)
        # iron-bite bookkeeping
        own = defaultdict(list)  # actor -> [excluded set per own non-forced proposal R2+]
        vote_rej = defaultdict(lambda: defaultdict(lambda: [0, 0]))  # actor -> X -> [rejects, votes] on teams containing X (R2+, non-forced)
        n_props = 0
        forced_any = False
        r3clean = None
        for kind, e in events(g):
            if kind == 'p':
                rnd, att, leader, team, appr, forced, went = e
                team = set(team)
                n_props += 1
                forced_any = forced_any or forced
                lc = cls_of(role(leader))
                camp = 'red' if lc == 'red' else 'blue'
                # 2 / 6: after a passed mission
                if prev_mission and prev_mission[0] == rnd - 1 and prev_mission[2] and not forced:
                    T = prev_mission[1]
                    keep = len(T & team)
                    t = len(T)
                    kindk = 'reuse' if keep == t else ('drop1' if keep == t - 1 else 'drop2')
                    for grp in (camp, 'all'):
                        C[('swap', grp, kindk)][0] += 1
                        for kk in ('reuse', 'drop1', 'drop2'):
                            C[('swap', grp, kk)][1] += 1
                        if kindk != 'reuse':
                            C[('swap1|nonreuse', grp)][1] += 1
                            if kindk == 'drop1':
                                C[('swap1|nonreuse', grp)][0] += 1
                    if att == 1:
                        on = 'on' if leader in T else 'off'
                        for grp in (lc, camp, 'all'):
                            for o in (on, 'any'):
                                C[('reuse1', grp, o)][1] += 1
                                if kindk == 'reuse':
                                    C[('reuse1', grp, o)][0] += 1
                        C[('reuse1seat', leader)][1] += 1
                        if kindk == 'reuse':
                            C[('reuse1seat', leader)][0] += 1
                # 3: diversity
                if rnd >= 2 and not forced and props_by_round[rnd]:
                    pr = props_by_round[rnd][-1]
                    if not pr[1]:
                        A = pr[0]
                        j = len(A & team) / len(A | team)
                        for grp in (camp, 'all'):
                            S[('jac', grp)] += j
                            C[('jacn', grp)][1] += 1
                            C[('same', grp)][1] += 1
                            C[('other', grp)][1] += 1
                            C[('repeat', grp)][1] += 1
                            if A == team:
                                C[('same', grp)][0] += 1
                            if len(A & team) <= len(team) // 2:
                                C[('other', grp)][0] += 1
                            if any(team == q[0] for q in props_by_round[rnd]):
                                C[('repeat', grp)][0] += 1
                props_by_round[rnd].append((team, forced))
                # 1: iron-bite bookkeeping (R2+, non-forced)
                if rnd >= 2 and not forced:
                    own[leader].append(set(range(1, 11)) - team)
                    if appr is not None:
                        ap = set(appr)
                        for actor in range(1, 11):
                            if actor == leader:
                                continue
                            for X in team:
                                if X == actor:
                                    continue
                                v = vote_rej[actor][X]
                                v[1] += 1
                                if actor not in ap:
                                    v[0] += 1
                # 4: R4 after A1-clean R3
                if rnd == 4 and r3clean is not None:
                    full = r3clean <= team
                    C[('r4full', 'all')][1] += 1 if att == 1 else 0
                    if att == 1 and full:
                        C[('r4full', 'all')][0] += 1
                    if full and not forced and appr is not None:
                        ap = set(appr)
                        for s in team:
                            sc = 'red' if role(s) in RED else 'blue'
                            for grp in (sc, 'all'):
                                C[('r4inner', grp)][1] += 1
                                if s not in ap:
                                    C[('r4inner', grp)][0] += 1
                        for s in set(range(1, 11)) - team:
                            sc = 'red' if role(s) in RED else 'blue'
                            for grp in (sc, 'all'):
                                C[('r4outrej', grp)][1] += 1
                                if s not in ap:
                                    C[('r4outrej', grp)][0] += 1
                    if went:
                        S[('r4att', 'all')] += att
                        C[('r4attn', 'all')][1] += 1
                # 7: outside approvals on missions (R3+, non-forced)
                if went and rnd >= 3 and not forced and appr is not None:
                    q = next((qq for qq in g['quests'] if qq[0] == rnd), None)
                    if q:
                        res = 'fail' if q[2] >= NEED[rnd] else 'pass'
                        ap = set(appr)
                        for s in set(range(1, 11)) - team:
                            v = 'appr' if s in ap else 'rej'
                            C[('offvote', v, res)][1] += 1
                            if role(s) in RED:
                                C[('offvote', v, res)][0] += 1
            elif kind == 'q':
                rnd, team, fails = e
                if rnd == 3 and pub.fails == 2 and fails == 0:
                    r3clean = set(team)
                passed = fails < NEED[rnd]
                pub.quest(rnd, team, fails)
                prev_mission = (rnd, set(team), passed)
            else:
                rnd, holder, target, claim = e
                if holder is None or target is None:
                    continue
                hc = cls_of(role(holder))
                grp = [hc, 'red' if hc == 'red' else 'blue', 'all']
                known_sight = sees(role(holder), role(target))
                known_pub = target in pub.good or target in pub.red
                for gg in grp:
                    for key, hit in (('lakeSight', known_sight), ('lakePub', known_pub), ('lakeKnown', known_sight or known_pub),
                                     ('lakeOnFail', target in pub.on_fail)):
                        C[(key, gg)][1] += 1
                        if hit:
                            C[(key, gg)][0] += 1
                if hc == 'red':
                    exposed = holder in pub.red or holder in pub.lake_x
                    if exposed:
                        C[('lakeRedExposedToGood', 'red')][1] += 1
                        if target in pub.good:
                            C[('lakeRedExposedToGood', 'red')][0] += 1
                pub.lake(holder, target, claim)
        # 1: iron-bite per actor
        for actor, exs in own.items():
            if len(exs) < 2:
                continue
            ac = cls_of(role(actor))
            camp = 'red' if ac == 'red' else 'blue'
            common = set.intersection(*exs) - {actor}
            bites = 0
            for X in common:
                if X in pub.on_fail or X in pub.lake_x:
                    continue
                v = vote_rej[actor].get(X)
                if not v or v[1] == 0 or v[0] < v[1]:
                    continue
                bites += 1
            for grp in (camp, 'all'):
                S[('bite', grp)] += bites
                C[('biteAny', grp)][1] += 1
                if bites:
                    C[('biteAny', grp)][0] += 1
        C[('forcedGame', 'all')][1] += 1
        if forced_any:
            C[('forcedGame', 'all')][0] += 1
        S[('props', 'all')] += n_props
    return C, S


def _seats(v):
    if isinstance(v, list):
        return set(int(x) for x in v)
    if isinstance(v, str) and re.fullmatch(r'[0-9]+(,[0-9]+)*', v):
        return set(int(x) for x in v.split(','))
    return None


def analyse_replay(rows, humans_by_gi):
    """真人局重播：機器人（agent）與真人（human）在同一個決策點上的提議／投票／湖。"""
    C = defaultdict(lambda: [0, 0])
    for r in rows:
        g = humans_by_gi.get(r['gi'])
        if not g:
            continue
        typ = r['type']
        roles = g['roles']
        rc = cls_of(r['role'])
        camp = 'red' if rc == 'red' else 'blue'
        rnd = r['round']
        att = r.get('attempt') or 1
        seat = r['seat']
        # public state just before this round
        pub = Public()
        for q in g['quests']:
            if q[0] >= rnd:
                break
            pub.quest(q[0], q[1], q[2])
            for l in g['lakes']:
                if l[0] == q[0] and l[1] is not None and l[2] is not None:
                    if typ == 'lakeTarget' and l[0] == rnd:
                        pass
                    pub.lake(l[1], l[2], l[3])
        if typ == 'team':
            if att >= 5:
                continue
            q = next((qq for qq in g['quests'] if qq[0] == rnd - 1), None)
            prevp = [p for p in g['props'] if p[0] == rnd and p[1] == att - 1]
            for who in ('bot', 'human'):
                tm = _seats(r['agent'] if who == 'bot' else r['human'])
                if tm is None:
                    continue
                if q and q[2] < NEED[rnd - 1]:
                    T = set(q[1])
                    keep = len(T & tm)
                    k = 'reuse' if keep == len(T) else ('drop1' if keep == len(T) - 1 else 'drop2')
                    for grp in (camp, 'all'):
                        for kk in ('reuse', 'drop1', 'drop2'):
                            C[(who, 'swap', grp, kk)][1] += 1
                        C[(who, 'swap', grp, k)][0] += 1
                        if k != 'reuse':
                            C[(who, 'swap1|nonreuse', grp)][1] += 1
                            if k == 'drop1':
                                C[(who, 'swap1|nonreuse', grp)][0] += 1
                    if att == 1:
                        for grp in (rc, camp, 'all'):
                            C[(who, 'reuse1', grp)][1] += 1
                            if k == 'reuse':
                                C[(who, 'reuse1', grp)][0] += 1
                if rnd >= 2 and prevp and not prevp[0][5]:
                    A = set(prevp[0][3])
                    for grp in (camp, 'all'):
                        C[(who, 'other', grp)][1] += 1
                        C[(who, 'same', grp)][1] += 1
                        if len(A & tm) <= len(tm) // 2:
                            C[(who, 'other', grp)][0] += 1
                        if A == tm:
                            C[(who, 'same', grp)][0] += 1
        elif typ == 'vote' and rnd == 4:
            q3 = next((qq for qq in g['quests'] if qq[0] == 3), None)
            fails_before = sum(1 for qq in g['quests'] if qq[0] < 3 and qq[2] >= NEED[qq[0]])
            if not q3 or fails_before != 2 or q3[2] != 0:
                continue
            p = next((pp for pp in g['props'] if pp[0] == 4 and pp[1] == att), None)
            if not p or p[5] or not set(q3[1]) <= set(p[3]):
                continue
            on = seat in p[3]
            for who in ('bot', 'human'):
                v = r['agent'] if who == 'bot' else r['human']
                key = 'r4inner' if on else 'r4outrej'
                for grp in (camp, 'all'):
                    C[(who, key, grp)][1] += 1
                    if v == 'reject':
                        C[(who, key, grp)][0] += 1
        elif typ == 'lakeTarget':
            for who in ('bot', 'human'):
                v = r['agent'] if who == 'bot' else r['human']
                try:
                    t = int(v)
                except (TypeError, ValueError):
                    continue
                if not (1 <= t <= 10):
                    continue
                ks = sees(r['role'], roles[t - 1])
                kp = t in pub.good or t in pub.red
                for grp in (rc, camp, 'all'):
                    for key, hit in (('lakeSight', ks), ('lakePub', kp), ('lakeKnown', ks or kp)):
                        C[(who, key, grp)][1] += 1
                        if hit:
                            C[(who, key, grp)][0] += 1
                if rc == 'red' and (seat in pub.red or seat in pub.lake_x):
                    C[(who, 'lakeRedExposedToGood', 'red')][1] += 1
                    if t in pub.good:
                        C[(who, 'lakeRedExposedToGood', 'red')][0] += 1
    return C


def pct(C, key):
    k, n = C.get(key, [0, 0])
    if n == 0:
        return {'p': None, 'n': 0}
    lo, hi = wilson(k, n)
    return {'p': 100 * k / n, 'lo': 100 * lo, 'hi': 100 * hi, 'n': n}


def summarize(C, S):
    out = {}
    for grp in ('blue', 'red', 'all'):
        n = C[('biteAny', grp)][1]
        out[f'bite_mean_{grp}'] = S[('bite', grp)] / n if n else None
        out[f'bite_any_{grp}'] = pct(C, ('biteAny', grp))
        for kk in ('reuse', 'drop1', 'drop2'):
            out[f'swap_{kk}_{grp}'] = pct(C, ('swap', grp, kk))
        out[f'swap1_nonreuse_{grp}'] = pct(C, ('swap1|nonreuse', grp))
        n = C[('jacn', grp)][1]
        out[f'jac_{grp}'] = S[('jac', grp)] / n if n else None
        out[f'jac_n_{grp}'] = n
        out[f'same_{grp}'] = pct(C, ('same', grp))
        out[f'other_{grp}'] = pct(C, ('other', grp))
        out[f'repeat_{grp}'] = pct(C, ('repeat', grp))
        out[f'r4inner_{grp}'] = pct(C, ('r4inner', grp))
        out[f'r4outrej_{grp}'] = pct(C, ('r4outrej', grp))
    out['r4full'] = pct(C, ('r4full', 'all'))
    n = C[('r4attn', 'all')][1]
    out['r4att'] = S[('r4att', 'all')] / n if n else None
    out['r4att_n'] = n
    for hc in ('loyal', 'percival', 'merlin', 'red', 'blue', 'all'):
        for key in ('lakeSight', 'lakePub', 'lakeKnown', 'lakeOnFail'):
            out[f'{key}_{hc}'] = pct(C, (key, hc))
    out['lakeRedExposedToGood'] = pct(C, ('lakeRedExposedToGood', 'red'))
    for grp in ('loyal', 'percival', 'merlin', 'red', 'blue', 'all'):
        for o in ('on', 'off', 'any'):
            out[f'reuse1_{grp}_{o}'] = pct(C, ('reuse1', grp, o))
    for s in range(1, 11):
        out[f'reuse1_seat{s % 10}'] = pct(C, ('reuse1seat', s))
    for v in ('appr', 'rej'):
        for res in ('pass', 'fail'):
            out[f'offvote_{v}_{res}'] = pct(C, ('offvote', v, res))
    out['forcedGame'] = pct(C, ('forcedGame', 'all'))
    n = C[('forcedGame', 'all')][1]
    out['props_per_game'] = S[('props', 'all')] / n if n else None
    out['games'] = n
    return out


def summarize_replay(C):
    out = {}
    for who in ('bot', 'human'):
        for grp in ('blue', 'red', 'all'):
            for kk in ('reuse', 'drop1', 'drop2'):
                out[f'{who}_swap_{kk}_{grp}'] = pct(C, (who, 'swap', grp, kk))
            out[f'{who}_swap1_nonreuse_{grp}'] = pct(C, (who, 'swap1|nonreuse', grp))
            out[f'{who}_other_{grp}'] = pct(C, (who, 'other', grp))
            out[f'{who}_same_{grp}'] = pct(C, (who, 'same', grp))
            out[f'{who}_r4inner_{grp}'] = pct(C, (who, 'r4inner', grp))
            out[f'{who}_r4outrej_{grp}'] = pct(C, (who, 'r4outrej', grp))
        for grp in ('loyal', 'percival', 'merlin', 'red', 'blue', 'all'):
            out[f'{who}_reuse1_{grp}'] = pct(C, (who, 'reuse1', grp))
            for key in ('lakeSight', 'lakePub', 'lakeKnown'):
                out[f'{who}_{key}_{grp}'] = pct(C, (who, key, grp))
        out[f'{who}_lakeRedExposedToGood'] = pct(C, (who, 'lakeRedExposedToGood', 'red'))
    return out


MD_ROWS = [
    ('鐵咬：每個有資格的座位平均鐵咬幾人（藍方隊長）', 'bite_mean_blue'), ('　至少鐵咬一人（藍方）', 'bite_any_blue'),
    ('　平均鐵咬幾人（紅方）', 'bite_mean_red'), ('　至少鐵咬一人（紅方）', 'bite_any_red'),
    ('成功之後下一局（藍方隊長）：照派', 'swap_reuse_blue'), ('　只拆一個', 'swap_drop1_blue'), ('　拆兩個以上', 'swap_drop2_blue'),
    ('　不照派的提議裡只拆一個', 'swap1_nonreuse_blue'),
    ('成功之後下一局（紅方隊長）：照派', 'swap_reuse_red'), ('　不照派的提議裡只拆一個', 'swap1_nonreuse_red'),
    ('同一局連續兩個隊長（藍方）：平均 Jaccard', 'jac_blue'), ('　完全相同', 'same_blue'), ('　試另一邊（重疊 ≤ 一半）', 'other_blue'),
    ('同一局連續兩個隊長（紅方）：平均 Jaccard', 'jac_red'), ('　試另一邊', 'other_red'),
    ('第 3 局 A1 乾淨隊之後第 4 局：第 1 個提議包含整隊', 'r4full'), ('　出任務前的提議數', 'r4att'),
    ('　含整隊的提議，隊上藍方內黑', 'r4inner_blue'), ('　隊外藍方反對', 'r4outrej_blue'), ('　隊外紅方反對', 'r4outrej_red'),
    ('湖：紅方湖自己看得到的隊友', 'lakeSight_red'), ('　紅方湖公開已確定的人', 'lakePub_red'),
    ('　已經公開是紅的紅方把湖交給公開確定的好人', 'lakeRedExposedToGood'),
    ('　藍方湖公開已確定的人', 'lakePub_blue'), ('　梅林湖自己看得到的紅', 'lakeSight_merlin'),
    ('成功之後第 1 個提議照派：忠臣', 'reuse1_loyal_any'), ('　派西', 'reuse1_percival_any'), ('　梅林', 'reuse1_merlin_any'), ('　紅方', 'reuse1_red_any'),
    ('外白：成功的任務（第 3 局起）隊外贊成的人是紅', 'offvote_appr_pass'), ('　隊外反對的人是紅（隊乾淨時隊外的基準 4/6 = 66.7%）', 'offvote_rej_pass'),
    ('每局提議數', 'props_per_game'),
]


def md_table(res):
    names = list(res.keys())
    zh = {'humanAll': '全部真人', 'strong': '兩邊都強', 'strongFit': '兩邊都強（前半）', 'strongVal': '兩邊都強（後半）'}
    out = ['| 格 | ' + ' | '.join(zh.get(n, n) for n in names) + ' |', '|---|' + '---|' * len(names)]
    for label, k in MD_ROWS:
        cells = []
        for n in names:
            v = res[n].get(k)
            if v is None:
                cells.append('—')
            elif isinstance(v, dict):
                cells.append('—' if v.get('p') is None else f"{v['p']:.1f}%（{v['n']}）")
            else:
                cells.append(f'{v:.2f}')
        out.append(f'| {label} | ' + ' | '.join(cells) + ' |')
    return '\n'.join(out) + '\n'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--human', required=True)
    ap.add_argument('--bot', action='append', default=[])
    ap.add_argument('--replay', action='append', default=[])
    ap.add_argument('--json')
    ap.add_argument('--md')
    ap.add_argument('--from-json', action='append', default=[], help='NAME=file.json：直接讀之前 --json 存下的某一欄')
    ap.add_argument('--strong', type=float, default=55.0)
    a = ap.parse_args()
    H = load(a.human)
    strong = sorted([g for g in H if g.get('b') is not None and g['b'] >= a.strong and g['r'] >= a.strong], key=lambda g: (g['date'], g['gi']))
    half = len(strong) // 2
    sets = {'humanAll': H, 'strong': strong, 'strongFit': strong[:half], 'strongVal': strong[half:]}
    res = {}
    for name, gs in sets.items():
        res[name] = summarize(*analyse(gs))
    for spec in a.bot:
        name, path = spec.split('=', 1)
        res[name] = summarize(*analyse(load(path)))
    byg = {g['gi']: g for g in H}
    for spec in a.replay:
        name, path = spec.split('=', 1)
        res[name] = summarize_replay(analyse_replay(load(path), byg))
    for spec in a.from_json:
        name, path = spec.split('=', 1)
        j = json.load(open(path))
        res[name] = j[name] if name in j else j[next(k for k in j if k not in sets)]
    if a.json:
        json.dump(res, open(a.json, 'w'), ensure_ascii=False, indent=1)
    if a.md:
        open(a.md, 'w').write(md_table(res))
    # compact print
    keys = [k for k in res[next(iter(res))].keys()]
    names = list(res.keys())
    def fmt(v):
        if v is None:
            return '—'
        if isinstance(v, dict):
            return '—' if v.get('p') is None else f"{v['p']:.1f}({v['n']})"
        if isinstance(v, float):
            return f'{v:.3f}'
        return str(v)
    print('key\t' + '\t'.join(names))
    allkeys = []
    for n in names:
        for k in res[n]:
            if k not in allkeys:
                allkeys.append(k)
    for k in allkeys:
        print(k + '\t' + '\t'.join(fmt(res[n].get(k)) for n in names))


if __name__ == '__main__':
    main()
