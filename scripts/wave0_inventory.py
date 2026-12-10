#!/usr/bin/env python3
"""Wave 0（#433）候選清單：從程式碼重建「全關回合檔／關閉分支／必留開關」三張表。

這是**候選**，不是 Wave 0 原始的 19／85／33 清單（原清單在 repo、Issue、分支裡都找不到，見 docs/ai/wave0/README.md）。
每一列都附來源（檔案:行），定義寫在輸出檔開頭，任何人都能重跑核對。不據此刪除任何程式。

用法（repo 根目錄）：
  (cd packages/server && npx tsx scripts/wave0DumpTuning.ts) > /tmp/tuning.json
  python3 -I scripts/wave0_inventory.py /tmp/tuning.json docs/ai/wave0
"""
import glob
import json
import os
import re
import subprocess
import sys

tuning_json, out_dir = sys.argv[1], sys.argv[2]
rows = json.load(open(tuning_json))
D = {r['k']: r['d'] for r in rows}
KEYS = list(D)
OFF = {k for k in KEYS if D[k] in (0, False)}
ALT = '|'.join(sorted(KEYS, key=len, reverse=True))
ACC = re.compile(r'\.(' + ALT + r')\b')
WORD = re.compile(r'\b(' + ALT + r')\b')
# 動態組名：`vote40${...}${role}`、tuning[`vote40Tail${role}`]
DYN = re.compile(r'`([A-Za-z][A-Za-z0-9]*)\$\{')
COND = re.compile(r'(?:\bif\s*\(|\bwhile\s*\(|\?|&&|\|\|)[^;{\n]{0,100}?\.(' + ALT + r')\b|\.(' + ALT + r')\b\s*(?:\?(?!\.)|&&|\|\||[<>]=?|[!=]==?)')

AI = 'packages/server/src/ai'


def strip_comments(t: str) -> str:
    # 保留換行，行號才對得上
    t = re.sub(r'/\*[\s\S]*?\*/', lambda m: '\n' * m.group(0).count('\n'), t)
    return re.sub(r'//[^\n]*', '', t)


def src_files():
    fs = glob.glob('packages/server/src/**/*.ts', recursive=True) + glob.glob('packages/shared/src/**/*.ts', recursive=True)
    return sorted(f for f in fs if '.test.' not in f and '__tests__' not in f)


def git_sha():
    return subprocess.run(['git', 'rev-parse', 'HEAD'], capture_output=True, text=True).stdout.strip()


SRC = {f: strip_comments(open(f, encoding='utf8').read()) for f in src_files()}

# ── 留用來源（真人桌／個人騎士／競技場／條件／RSI／腳本）──
KEEP_GROUPS = {
    '真人桌': ['packages/server/src/ai/humanProfile.ts', 'packages/server/src/ai/HumanMimicTiers.ts', 'packages/server/src/ai/tableStrength.ts'],
    '個人騎士': ['packages/server/src/arena/knights.ts', 'packages/server/src/arena/knobs.ts', 'packages/server/src/arena/knightAgent.ts',
               'packages/server/src/arena/styleKnights.ts', 'packages/server/src/services/playerKnightsStore.ts',
               'packages/server/src/services/practiceKnightTraining.ts', 'packages/server/src/ai/invariants/knightSources.ts'],
    '競技場': ['packages/server/src/ai/league/exploiterProfiles.ts', 'packages/server/src/arena/registry.ts', 'packages/server/src/arena/daily.ts',
             'packages/server/src/arena/table.ts'],
    'RSI': ['packages/server/src/ai/RsiRedBlue.ts', 'packages/server/src/ai/RsiRedBlueR3.ts'],
}
KEEP_GLOBS = {
    '個人騎士': ['packages/server/src/arena/**/*.json', 'packages/server/data/**/*knight*.json'],
    'RSI': ['docs/ai/rsi/**/*.json', 'scripts/knights/**/*.ts'],
    '腳本': ['packages/server/scripts/**/*.ts', 'scripts/**/*.ts'],
}


def keep_use():
    use = {}
    files = {}
    for g, fl in KEEP_GROUPS.items():
        for f in fl:
            if os.path.exists(f):
                files.setdefault(f, g)
    for g, pats in KEEP_GLOBS.items():
        for p in pats:
            for f in glob.glob(p, recursive=True):
                if '.test.' in f or 'node_modules' in f or os.path.getsize(f) > 5_000_000:
                    continue
                files.setdefault(f, g)
    for f, g in sorted(files.items()):
        t = open(f, encoding='utf8', errors='ignore').read()
        if f.endswith('.ts'):
            t = strip_comments(t)
        for i, line in enumerate(t.split('\n'), 1):
            for k in set(WORD.findall(line)):
                use.setdefault(k, []).append((g, f'{f}:{i}'))
    return use


KEEP = keep_use()


def importers(mod_path: str):
    base = os.path.splitext(os.path.basename(mod_path))[0]
    rx = re.compile(r"from\s+['\"][^'\"]*/" + re.escape(base) + r"['\"]")
    return sorted(f for f, t in SRC.items() if f != mod_path and rx.search(t))


# ── 表 A：回合檔 ──
round_rows = []
for f in sorted(glob.glob(AI + '/**/*Round*.ts', recursive=True)):
    if '.test.' in f:
        continue
    t = SRC.get(f) or strip_comments(open(f, encoding='utf8').read())
    ks = sorted(set(ACC.findall(t)))
    dyn_prefixes = sorted(set(p for p in DYN.findall(t) if any(k.startswith(p) for k in KEYS)))
    dyn_keys = sorted(k for k in KEYS for p in dyn_prefixes if k.startswith(p))
    allk = sorted(set(ks) | set(dyn_keys))
    on = [k for k in allk if k not in OFF]
    kept = sorted({k for k in allk if k in OFF and KEEP.get(k)})
    imp = importers(f)
    round_rows.append({
        'file': f, 'keys': allk, 'dynamic': dyn_keys, 'on': on, 'kept': kept,
        'keptBy': {k: sorted({g for g, _ in KEEP[k]}) for k in kept},
        'importers': imp,
        'class': ('有開著的鍵' if on else ('沒有讀任何鍵' if not allk else ('全關、有留用' if kept else '全關、無留用'))),
    })

# ── 表 B：關閉分支（以預設關的鍵為條件的程式位置）──
branch_rows = []
for f, t in SRC.items():
    if f.endswith('AgentTuning.ts'):
        continue
    for i, line in enumerate(t.split('\n'), 1):
        hits = set()
        for m in COND.finditer(line):
            k = m.group(1) or m.group(2)
            if k in OFF:
                hits.add(k)
        for k in sorted(hits):
            branch_rows.append({'site': f'{f}:{i}', 'key': k, 'code': line.strip()[:140]})

# ── 表 C：必留候選（預設關、但真人桌／個人騎士／競技場／RSI 有用到）──
keep_rows = []
for k in sorted(OFF):
    if not KEEP.get(k):
        continue
    groups = sorted({g for g, _ in KEEP[k] if g != '腳本'})
    if not groups:
        continue
    keep_rows.append({'key': k, 'default': D[k], 'groups': groups, 'sources': [s for g, s in KEEP[k] if g != '腳本'][:6]})

# ── Wave 0 對照：必留 33 候選、全關回合檔 19 候選 ──
keep33 = [r for r in keep_rows if set(r['groups']) - {'RSI'}]
K33 = {r['key'] for r in keep33}
script_use = {k for k, v in KEEP.items() if any(g == '腳本' for g, _ in v)}
cand19 = []
for r in round_rows:
    base = os.path.basename(r['file'])
    m = re.search(r'Round(\d+)', base)
    n = m.group(1) if m else ''
    own = [k for k in r['keys'] if n and re.search(n + r'(?!\d)', k) and not re.search(r'\d' + n, k)] or r['keys']
    r['own'] = own
    if not own or any(k not in OFF for k in own):
        r['w0'] = '本回合的鍵有開著的'
    elif any(k in K33 for k in own):
        r['w0'] = '本回合的鍵在必留 33'
    elif any(k in script_use for k in own):
        r['w0'] = '本回合的鍵有研究腳本用到'
    else:
        r['w0'] = '候選 19'
        cand19.append(r)

unread = sorted(k for k in OFF if not any(re.search(r'\.' + k + r'\b', t) for f, t in SRC.items() if not f.endswith('AgentTuning.ts')))

summary = {
    'gitHead': git_sha(), 'keys': len(KEYS), 'defaultOff': len(OFF),
    'roundFiles': len(round_rows),
    'roundByClass': {c: sum(1 for r in round_rows if r['class'] == c) for c in sorted({r['class'] for r in round_rows})},
    'branchSites': len(branch_rows), 'branchKeys': len({b['key'] for b in branch_rows}),
    'branchFiles': len({b['site'].rsplit(':', 1)[0] for b in branch_rows}),
    'keepCandidates': len(keep_rows),
    'keepByGroup': {g: sum(1 for r in keep_rows if g in r['groups']) for g in ['真人桌', '個人騎士', '競技場', 'RSI']},
    'offKeysNotReadByProperty': unread,
    'keep33': len(keep33),
    'cand19': len(cand19),
}
os.makedirs(out_dir, exist_ok=True)
json.dump({'summary': summary, 'cand19': [r['file'] for r in cand19], 'keep33': sorted(K33), 'rounds': round_rows, 'branches': branch_rows, 'keep': keep_rows},
          open(os.path.join(out_dir, 'inventory.json'), 'w'), ensure_ascii=False, indent=1)


def md_rows():
    L = []
    L.append('# Wave 0 候選清單（自動產生，請勿手改）\n')
    L.append(f"> 產生自 `{summary['gitHead']}`，由 `scripts/wave0_inventory.py` 產生。**這是候選，不是原始 19／85／33 清單**；不據此刪除任何程式。\n")
    L.append('## 定義\n')
    L.append('- **回合檔**：`packages/server/src/ai/**/*Round*.ts`（不含測試）。「讀的鍵」＝去掉註解後以 `.鍵名` 讀到的 AgentTuning 鍵，加上用樣板字串動態組名讀到的鍵（例如 `vote40${…}${role}`）。')
    L.append('- **全關**：讀的鍵在正式預設（`DEFAULT_AGENT_TUNING`）全部是 0／false。「有留用」＝其中至少一個鍵被真人桌、個人騎士、競技場或 RSI 的設定用到。')
    L.append('- **關閉分支**：一行程式裡，預設關的鍵出現在 `if (`、`?`、`&&`、`||`、比較運算旁邊（以行為單位、一行一鍵算一處）。')
    L.append('- **必留候選**：預設關、但真人桌（humanProfile／HumanMimicTiers／tableStrength）、個人騎士（arena knights／knobs／styleKnights／玩家騎士）、競技場（exploiterProfiles／arena）或 RSI 狀態檔用到的鍵。只有研究腳本用到的不算。\n')
    s = summary
    L.append('## 總數\n')
    L.append('| 項目 | 數量 |\n|---|---|')
    L.append(f"| AgentTuning 鍵 | {s['keys']} |\n| 預設關 | {s['defaultOff']} |\n| 回合檔 | {s['roundFiles']} |")
    for c, n in s['roundByClass'].items():
        L.append(f'| 回合檔：{c} | {n} |')
    L.append(f"| 關閉分支（位置） | {s['branchSites']}（{s['branchKeys']} 個鍵、{s['branchFiles']} 個檔） |")
    L.append(f"| 必留候選 | {s['keepCandidates']}（" + '、'.join(f'{g} {n}' for g, n in s['keepByGroup'].items()) + '） |')
    L.append(f"| 預設關、沒有用 `.鍵名` 讀到 | {len(s['offKeysNotReadByProperty'])}（動態組名：{', '.join(s['offKeysNotReadByProperty'][:6])}…） |\n")
    L.append('## 對照 Wave 0 的三個數字\n')
    L.append(f"- **必留開關**：預設關、而且真人桌／個人騎士／競技場至少一處用到（只有 RSI 狀態檔或研究腳本用到的不算）→ **{len(keep33)} 個**。")
    L.append(f"- **全關回合檔**：回合檔「本回合的鍵」（鍵名帶這個回合編號；沒有帶編號的就算檔內讀的全部鍵）在正式預設全關，不在必留 33 裡，研究腳本也沒用到 → **{len(cand19)} 支**。最後一個條件是本清單自己加的假設。")
    L.append(f"- **關閉分支**：沒有一個自然的定義剛好是 85。以預設關的鍵為條件的程式位置有 {s['branchSites']} 處，分在 {s['branchFiles']} 個檔；包含 RSI 的必留候選有 {s['keepCandidates']} 個。兩個 85 都只是數量相同，對不上「分支」的意思。\n")
    L.append('### 候選 19 支全關回合檔\n')
    L.append('| 回合檔 | 本回合的鍵 | 被誰 import（刪檔前要先處理） |\n|---|---|---|')
    for r in cand19:
        L.append(f"| `{r['file'].replace(AI + '/', '')}` | " + ', '.join(f'`{k}`' + ('（動態）' if k in r['dynamic'] else '') for k in r['own']) + ' | ' + (', '.join(f"`{x.replace('packages/server/src/', '')}`" for x in r['importers']) or '—') + ' |')
    L.append('\n### 候選 33 個必留開關\n')
    L.append('| 鍵 | 用到的地方 | 來源 |\n|---|---|---|')
    for r in keep33:
        L.append(f"| `{r['key']}` | {'、'.join(g for g in r['groups'])} | " + '<br>'.join(f'`{x}`' for x in r['sources'][:3]) + ' |')
    L.append('')
    L.append('## 表 A：回合檔\n')
    L.append('| 回合檔 | 分類 | Wave 0 判定 | 讀的鍵（預設） | 留用 | 被誰 import |\n|---|---|---|---|---|---|')
    order = {'全關、無留用': 0, '全關、有留用': 1, '沒有讀任何鍵': 2, '有開著的鍵': 3}
    for r in sorted(round_rows, key=lambda r: (order[r['class']], r['file'])):
        ks = ', '.join(f"`{k}`={json.dumps(D[k])}" + ('（動態）' if k in r['dynamic'] else '') for k in r['keys'][:8]) + ('…' if len(r['keys']) > 8 else '')
        kept = '；'.join(f"`{k}`：{'、'.join(v)}" for k, v in r['keptBy'].items()) or '—'
        imp = ', '.join(os.path.basename(x) for x in r['importers'][:6]) + ('…' if len(r['importers']) > 6 else '') or '—'
        L.append(f"| `{r['file'].replace(AI + '/', '')}` | {r['class']} | {r['w0']} | {ks or '—'} | {kept} | {imp} |")
    L.append('\n## 表 B：關閉分支\n')
    L.append('| 位置 | 鍵 | 程式 |\n|---|---|---|')
    for b in sorted(branch_rows, key=lambda b: (b['key'], b['site'])):
        code = b['code'].replace('|', '\\|')
        L.append(f"| `{b['site']}` | `{b['key']}` | `{code}` |")
    L.append('\n## 表 C：必留候選\n')
    L.append('| 鍵 | 預設 | 用到的地方 | 來源 |\n|---|---|---|---|')
    for r in keep_rows:
        L.append(f"| `{r['key']}` | {json.dumps(r['default'])} | {'、'.join(r['groups'])} | " + '<br>'.join(f'`{x}`' for x in r['sources'][:4]) + ' |')
    return '\n'.join(L) + '\n'


open(os.path.join(out_dir, 'inventory.md'), 'w').write(md_rows())
print(json.dumps(summary, ensure_ascii=False, indent=1))
