#!/usr/bin/env python3
"""Wave 0（#433）交集比對：兩份「19 支全關回合檔」清單交集的 15 支，逐支列出讀取、設定／研究引用、動態引用與被匯入的符號。

只做比對，不刪檔。先跑 scripts/wave0_inventory.py 產生 inventory.json，再：
  python3 -I scripts/wave0_compare.py docs/ai/wave0
"""
import glob
import json
import os
import re
import sys

out_dir = sys.argv[1]
inv = json.load(open(os.path.join(out_dir, 'inventory.json')))
MINE = {os.path.basename(f)[:-3] for f in inv['cand19']}
GEMINI_ONLY = ['BlueRound30', 'Round53', 'Round89', 'RsiRedBlue']
MINE_ONLY = ['Round70', 'Round72', 'Round76', 'Round81']
GEMINI = (MINE - set(MINE_ONLY)) | set(GEMINI_ONLY)
BOTH = sorted(MINE & GEMINI)
KEEP38_EXTRA = ['lakeChain68Scope', 'neiHeiConsistency95', 'overFail98b', 'overFail98c', 'r2InnerBlack66Roles']
K33 = set(inv['keep33'])
K38 = K33 | set(KEEP38_EXTRA)
AI = 'packages/server/src/ai'


def strip(t):
    t = re.sub(r'/\*[\s\S]*?\*/', lambda m: '\n' * m.group(0).count('\n'), t)
    return re.sub(r'//[^\n]*', '', t)


def files(pats, tests=False):
    r = []
    for p in pats:
        r += [f for f in glob.glob(p, recursive=True) if 'node_modules' not in f and (tests or ('.test.' not in f and '__tests__' not in f))]
    # 一律用 / 當分隔（inventory.json 也是）：Windows 上 glob 給的是 \，不轉的話每個模組都對不到。
    return sorted({f.replace(os.sep, '/') for f in r})


SRC = {f: strip(open(f, encoding='utf8').read()) for f in files(['packages/server/src/**/*.ts', 'packages/shared/src/**/*.ts'])}
TESTS = {f: open(f, encoding='utf8').read() for f in files(['packages/server/src/**/*.test.ts'], tests=True) if '.test.' in f}
SCRIPTS = {f: strip(open(f, encoding='utf8').read()) for f in files(['packages/server/scripts/**/*.ts', 'scripts/**/*.ts'])}
DATA = {}
for f in files(['docs/ai/rsi/**/*.json', 'packages/server/src/arena/**/*.json', '.github/workflows/*.yml']):
    if os.path.getsize(f) < 5_000_000:
        DATA[f] = open(f, encoding='utf8', errors='ignore').read()
CONFIG = ['humanProfile.ts', 'HumanMimicTiers.ts', 'tableStrength.ts', 'exploiterProfiles.ts', 'knobs.ts', 'knights.ts', 'knightAgent.ts', 'styleKnights.ts']
rounds = {os.path.basename(r['file'])[:-3]: r for r in inv['rounds']}


def sites(word, pool, skip=()):
    rx = re.compile(r'\b' + re.escape(word) + r'\b')
    hit = []
    for f, t in pool.items():
        if f in skip:
            continue
        for i, line in enumerate(t.split('\n'), 1):
            if rx.search(line):
                hit.append(f'{f}:{i}')
    return hit


rows = []
for name in BOTH:
    r = rounds[name]
    path = r['file']
    if path not in SRC:
        # 盤點（inventory.json）是刪檔之前的快照；已經刪掉的模組（#473）沒有東西可比，略過。
        continue
    t = SRC[path]
    exports = sorted(set(re.findall(r'export\s+(?:async\s+)?(?:function|const|class|type|interface|enum)\s+([A-Za-z0-9_]+)', t)))
    ext = {}
    for sym in exports:
        s = sites(sym, SRC, skip=(path,))
        sc = sites(sym, SCRIPTS)
        if s or sc:
            ext[sym] = {'src': s, 'scripts': sc}
    keys = {}
    for k in r['own']:
        rd = [x for x in sites(k, SRC, skip=(path,)) if not x.split(':')[0].endswith('AgentTuning.ts') and not x.split(':')[0].endswith('consensusTuning.ts')]
        keys[k] = {
            'readsOutsideFile': [x for x in rd if os.path.basename(x.split(':')[0]) not in CONFIG],
            'config': [x for x in rd if os.path.basename(x.split(':')[0]) in CONFIG],
            'rsiOrData': sites(k, DATA),
            'scripts': sites(k, SCRIPTS),
            'tests': sorted({x.split(':')[0] for x in sites(k, TESTS)}),
            'dynamic': k in r['dynamic'],
            'keep38': k in K38,
        }
    # 外部用到的符號裡，哪些不是「讀了全關鍵就回 null／0」那種守門函式要人看；這裡只給事實
    blockers = []
    if any(v['config'] for v in keys.values()):
        blockers.append('設定檔用到鍵')
    if any(v['rsiOrData'] for v in keys.values()):
        blockers.append('RSI／資料檔用到鍵')
    if any(v['scripts'] for v in keys.values()) or any(v['scripts'] for v in ext.values()):
        blockers.append('研究腳本用到')
    if any(v['keep38'] for v in keys.values()):
        blockers.append('鍵在保留 38')
    if any(v['dynamic'] for v in keys.values()):
        blockers.append('動態組名')
    rows.append({'file': path, 'name': name, 'keys': keys, 'externalSymbols': ext, 'importers': r['importers'], 'needsEvidence': blockers})

json.dump({'gitHead': inv['summary']['gitHead'], 'both': BOTH, 'geminiOnly': GEMINI_ONLY, 'mineOnly': MINE_ONLY, 'keep38Extra': KEEP38_EXTRA, 'rows': rows},
          open(os.path.join(out_dir, 'compare15.json'), 'w'), ensure_ascii=False, indent=1)

L = ['# Wave 0 交集 15 支比對（自動產生，請勿手改）\n',
     f"> 產生自 `{inv['summary']['gitHead']}`，由 `scripts/wave0_compare.py` 產生。只做比對，不刪檔。\n",
     f"- 交集 {len(BOTH)} 支：" + '、'.join(BOTH),
     '- 只在 Gemini 清冊（先保留）：' + '、'.join(GEMINI_ONLY),
     '- 只在本分支重建清單（先保留）：' + '、'.join(MINE_ONLY),
     '- 保留 38 = 重建的 33 + ' + '、'.join(f'`{k}`' for k in KEEP38_EXTRA) + '\n',
     '## 總表\n',
     '| 回合檔 | 本回合的鍵 | 檔外讀取（處） | 外部用到的符號 | 匯入它的檔 | 設定檔 | RSI／資料 | 研究腳本 | 動態 | 還需要證據 |',
     '|---|---|---|---|---|---|---|---|---|---|']
for x in rows:
    k = x['keys']
    n = lambda f: sum(len(v[f]) for v in k.values())
    L.append(f"| `{x['name']}` | {len(k)} | {n('readsOutsideFile')} | {len(x['externalSymbols'])} | {len(x['importers'])} | {n('config')} | {n('rsiOrData')} | {n('scripts') + sum(len(v['scripts']) for v in x['externalSymbols'].values())} | {'是' if any(v['dynamic'] for v in k.values()) else '—'} | {'、'.join(x['needsEvidence']) or '無（只剩拆呼叫點）'} |")
L.append('')
for x in rows:
    L.append(f"## {x['name']}\n")
    L.append('| 鍵 | 檔外讀取 | 設定檔 | RSI／資料 | 研究腳本 | 測試檔 | 動態 | 保留 38 |\n|---|---|---|---|---|---|---|---|')
    fmt = lambda a: '<br>'.join(f'`{s.replace("packages/server/", "")}`' for s in a[:5]) + (f'<br>…共 {len(a)}' if len(a) > 5 else '') or '—'
    for kk, v in x['keys'].items():
        L.append(f"| `{kk}` | {fmt(v['readsOutsideFile'])} | {fmt(v['config'])} | {fmt(v['rsiOrData'])} | {fmt(v['scripts'])} | {len(v['tests'])} | {'是' if v['dynamic'] else '—'} | {'是' if v['keep38'] else '—'} |")
    L.append('\n外部用到的符號（刪檔前每一處都要處理）：\n')
    if x['externalSymbols']:
        L.append('| 符號 | 正式程式 | 研究腳本 |\n|---|---|---|')
        for s, v in x['externalSymbols'].items():
            L.append(f"| `{s}` | {fmt(v['src'])} | {fmt(v['scripts'])} |")
    else:
        L.append('沒有。')
    L.append('')
open(os.path.join(out_dir, 'compare15.md'), 'w').write('\n'.join(L) + '\n')
for x in rows:
    print(x['name'], len(x['keys']), 'ext', len(x['externalSymbols']), x['needsEvidence'])
