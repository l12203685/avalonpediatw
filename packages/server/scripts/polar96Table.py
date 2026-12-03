#!/usr/bin/env python3
"""第 96 回合：把 `polar96.ts` 的 JSON（--part read／lead）整理成 Markdown 表（只有合計數字）。

  python3 scripts/polar96Table.py --read NAME=a.json,b.json ... --lead NAME=x.json ... [--md out.md]
"""
import argparse, json, math
from collections import defaultdict


def merge(paths):
    out = defaultdict(lambda: [0.0, 0.0])
    for p in paths.split(','):
        for k, (x, n) in json.load(open(p)).items():
            out[k][0] += x
            out[k][1] += n
    return out


def mean(C, k):
    x, n = C.get(k, (0, 0))
    return x / n if n else float('nan'), n


ZH = {'loyal': '忠臣', 'percival': '派西', 'merlin': '梅林', 'blue': '藍方合計'}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--read', action='append', default=[])
    ap.add_argument('--lead', action='append', default=[])
    ap.add_argument('--md')
    a = ap.parse_args()
    lines = []
    for spec in a.read:
        name, paths = spec.split('=', 1)
        C = merge(paths)
        cands = sorted({k.split('|')[1] for k in C if k.startswith('read|')}, key=lambda c: (c != 'base', c))
        lines.append(f'\n#### 讀人（{name}）：有鐵咬之後的投票點，忠臣／派西對其他不確定座位的對數損失（Brier）\n')
        cols = ['all|fit', 'all|val', 'all|hA', 'all|hB', 'strong|fit', 'strong|val', 'strong|hA', 'strong|hB']
        lines.append('| 讀法 | ' + ' | '.join(c.replace('all|', '全部 ').replace('strong|', '兩邊都強 ').replace('fit', '舊 2/3').replace('val', '新 1/3').replace('hA', '前半').replace('hB', '後半') for c in cols) + ' |')
        lines.append('|---|' + '---|' * len(cols))
        for c in cands:
            cells = []
            for col in cols:
                ll, n = mean(C, f'read|{c}|{col}|ll')
                br, _ = mean(C, f'read|{c}|{col}|br')
                if c != 'base':
                    b0, _ = mean(C, f'read|base|{col}|ll')
                    cells.append(f'{ll:.4f}（{ll - b0:+.4f}）')
                else:
                    cells.append(f'{ll:.4f}（n={n:.0f}，Brier {br:.4f}）')
            lines.append(f'| {c} | ' + ' | '.join(cells) + ' |')
    if a.lead:
        sets = [(s.split('=', 1)[0], merge(s.split('=', 1)[1])) for s in a.lead]
        cols = []
        for name, C in sets:
            tags = sorted({k.split('|')[1] for k in C if k.startswith('lead|')})
            for t in tags:
                cols.append((name, t, C))
        lines.append('\n#### 派隊（藍方隊長、第 2 局起、非強制）：自己的看法（公開＋私有）／只看公開資訊／期望紅人數最少\n')
        lines.append('| 格 | ' + ' | '.join(f'{t}' for _, t, _ in cols) + ' |')
        lines.append('|---|' + '---|' * len(cols))
        rowsdef = [
            ('提議數', 'n', 'n'), ('實際的隊 = 自己看法最乾淨的隊', 'isOwn', 'pct'), ('實際的隊 = 只看公開資訊最乾淨的隊', 'isCk', 'pct'),
            ('實際的隊 = 期望紅人數最少的隊', 'isEr', 'pct'), ('自己看法：最乾淨 − 實際（乾淨機率）', 'dOwn', 'f3'),
            ('只看公開：最乾淨 − 實際', 'dCk', 'f3'), ('期望紅人數：實際 − 最少', 'dEr', 'f3'),
            ('實際的隊真的含紅', 'redActual', 'pct'), ('「自己看法最乾淨」的隊真的含紅', 'redOwnBest', 'pct'),
            ('「只看公開最乾淨」的隊真的含紅', 'redCkBest', 'pct'), ('「期望紅人數最少」的隊真的含紅', 'redErBest', 'pct'),
            ('自己看法和只看公開的最佳隊相同', 'ownCkSame', 'pct'), ('自己看法 vs 只看公開：每一家紅機率平均差', 'gap', 'f3'),
            ('　有自己湖到的結果時', 'gapLake1', 'f3'), ('　沒有時', 'gapLake0', 'f3'),
            ('實際的隊沒有紅 → 藍方贏', 'blueWon|red0', 'pct'), ('實際的隊有紅 → 藍方贏', 'blueWon|red1', 'pct'),
            ('派法＝自己看法最乾淨：真的含紅', 'red|styleown', 'pct'), ('派法＝只看公開最乾淨（不是自己最乾淨）：真的含紅', 'red|styleck', 'pct'),
            ('派法＝其他：真的含紅', 'red|styleother', 'pct'),
        ]
        for role in ('blue', 'loyal', 'percival', 'merlin'):
            lines.append(f'| **{ZH[role]}** | ' + ' | '.join('' for _ in cols) + ' |')
            for label, key, f in rowsdef:
                cells = []
                for _, t, C in cols:
                    v, n = mean(C, f'lead|{t}|{role}|{key}')
                    if n == 0 or (key == 'n' and v != v):
                        cells.append('—')
                    elif f == 'n':
                        cells.append(f'{n:.0f}')
                    elif f == 'pct':
                        cells.append(f'{100 * v:.1f}%（{n:.0f}）' if key.startswith(('blueWon', 'red|')) else f'{100 * v:.1f}%')
                    else:
                        cells.append(f'{v:.3f}')
                lines.append(f'| 　{label} | ' + ' | '.join(cells) + ' |')
        lines.append('\n#### 跟風：只看公開資訊最像好人的那一家其實是梅林看得到的紅——之後藍方隊長把他拿掉的比例\n')
        lines.append('| 隊長 | ' + ' | '.join(f'{t}' for _, t, _ in cols) + ' |')
        lines.append('|---|' + '---|' * len(cols))
        for role in ('loyal', 'percival', 'merlin', 'blue'):
            cells = []
            for _, t, C in cols:
                v, n = mean(C, f'herd|{t}|{role}|excludeF')
                d, _ = mean(C, f'herd|{t}|{role}|ownSaysF')
                cells.append('—' if n == 0 else f'{100 * v:.1f}%（{n:.0f}；自己看法比公開高 {d:+.2f}）')
            lines.append(f'| {ZH[role]} | ' + ' | '.join(cells) + ' |')
    md = '\n'.join(lines) + '\n'
    if a.md:
        open(a.md, 'w').write(md)
    print(md)


if __name__ == '__main__':
    main()
