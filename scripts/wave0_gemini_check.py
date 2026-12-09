#!/usr/bin/env python3
"""Wave 0（#433）：把 Gemini 12/06 清冊（258 退役鍵／74 檔／38 保留／19 整檔）重對到現在的程式。

清冊固定在 commit 08786632b25267de9679ee23597d130574c2738a 的 docs/ai/wave0/gemini-exact-retirement-2026-12-06.md（不合併那個分支）：
  git fetch origin 08786632b25267de9679ee23597d130574c2738a
  git show 08786632b25267de9679ee23597d130574c2738a:docs/ai/wave0/gemini-exact-retirement-2026-12-06.md > /tmp/gemini.md
  (cd packages/server && npx tsx scripts/wave0DumpTuning.ts) > /tmp/tuning.json
  python3 -I scripts/wave0_gemini_check.py /tmp/gemini.md /tmp/tuning.json docs/ai/wave0

本批規則（站長 12/07）：38 保留全鎖住；任何正式設定、研究腳本、RSI、真人桌、個人騎士、擂台引用，或兩份清單的差集，一律保留。
不用清冊的舊行號；只用鍵名與檔名。
"""
import glob
import json
import os
import re
import subprocess
import sys

md_path, tuning_json, out_dir = sys.argv[1:4]
md = open(md_path, encoding='utf8').read()
rows = json.load(open(tuning_json))
D = {r['k']: r['d'] for r in rows}


def section(title_rx):
    m = re.search(title_rx, md)
    n = re.search(r'\n## ', md[m.end():])
    return md[m.end(): m.end() + (n.start() if n else len(md))]


s1, s2, s3, s4 = section(r'\n## 一、'), section(r'\n## 二、'), section(r'\n## 三、'), section(r'\n## 四、')
files19 = re.findall(r'^\| \d+ \| `([A-Za-z0-9]+)\.ts`', s1, re.M)
files74 = re.findall(r'^\| `([^`]+\.ts)` \| *\d+ \|', s2, re.M)
keep38 = re.findall(r'`([A-Za-z0-9_]+)`', s3.split('\n\n')[2] if len(s3.split('\n\n')) > 2 else s3)
keep38 = [k for k in dict.fromkeys(keep38) if k in D or True]
keys258 = re.findall(r'^\| `([A-Za-z0-9_]+)` \| `', s4, re.M)
keep38 = [k for k in keep38 if k not in ('DEFAULT_AGENT_TUNING',) and not k.endswith('.ts') and '/' not in k]


def strip(t):
    t = re.sub(r'/\*[\s\S]*?\*/', lambda m: '\n' * m.group(0).count('\n'), t)
    return re.sub(r'//[^\n]*', '', t)


def read(pats, strip_ts=True):
    out = {}
    for p in pats:
        for f in glob.glob(p, recursive=True):
            if 'node_modules' in f or '.test.' in f or '__tests__' in f or os.path.getsize(f) > 5_000_000:
                continue
            t = open(f, encoding='utf8', errors='ignore').read()
            out[f] = strip(t) if (strip_ts and f.endswith('.ts')) else t
    return out


AI = 'packages/server/src/ai/'
GROUPS = {
    '真人桌': read([AI + 'humanProfile.ts', AI + 'HumanMimicTiers.ts', AI + 'tableStrength.ts']),
    '個人騎士／擂台': read(['packages/server/src/arena/**/*.ts', 'packages/server/src/arena/**/*.json', AI + 'league/**/*.ts',
                      AI + 'invariants/knightSources.ts', 'packages/server/src/services/*night*.ts', 'packages/server/src/bots/**/*.ts',
                      'community-bots/**/*.json', 'community-bots/**/*.ts']),
    'RSI': read(['docs/ai/rsi/**/*.json', 'scripts/knights/**/*.ts', AI + 'Rsi*.ts', '.github/workflows/knight-rsi*.yml']),
    '研究腳本': read(['packages/server/scripts/**/*.ts', 'scripts/**/*.ts']),
}
mine = json.load(open(os.path.join(out_dir, 'inventory.json')))
MINE19 = {os.path.basename(f)[:-3] for f in mine['cand19']}
MINE33 = set(mine['keep33'])
head = subprocess.run(['git', 'rev-parse', 'HEAD'], capture_output=True, text=True).stdout.strip()

key_rows = []
for k in keys258:
    st = {'key': k, 'exists': k in D, 'default': D.get(k), 'off': D.get(k) in (0, False), 'refs': {}}
    rx = re.compile(r'\b' + re.escape(k) + r'\b')
    for g, pool in GROUPS.items():
        hit = [f for f, t in pool.items() if rx.search(t)]
        if hit:
            st['refs'][g] = sorted(hit)[:4]
    st['inKeep38'] = k in keep38
    reasons = []
    if not st['exists']:
        reasons.append('鍵已不存在')
    elif not st['off']:
        reasons.append('現在預設開')
    if st['inKeep38']:
        reasons.append('在保留 38')
    reasons += [f'{g}引用' for g in st['refs']]
    st['hold'] = reasons
    key_rows.append(st)

file_rows = []
for f in files74:
    path = AI + f
    file_rows.append({'file': f, 'exists': os.path.exists(path)})

new_off = sorted(k for k, v in D.items() if v in (0, False) and k not in keys258 and k not in keep38)
lock_fail = [k for k in keep38 if k not in D]
G19 = set(files19)
summary = {
    'gitHead': head, 'geminiCommit': '08786632b25267de9679ee23597d130574c2738a',
    'keys258': len(keys258), 'keys258Unique': len(set(keys258)), 'files74': len(files74), 'keep38': len(keep38), 'files19': len(files19),
    'keysMissing': [r['key'] for r in key_rows if not r['exists']],
    'keysNowOn': [r['key'] for r in key_rows if r['exists'] and not r['off']],
    'keysHeld': sum(1 for r in key_rows if r['hold']),
    'keysFree': sum(1 for r in key_rows if not r['hold']),
    'heldBy': {g: sum(1 for r in key_rows if g in r['refs']) for g in GROUPS},
    'files74Missing': [r['file'] for r in file_rows if not r['exists']],
    'keep38Missing': lock_fail,
    'keep38NotInMine33': sorted(set(keep38) - MINE33), 'mine33NotInKeep38': sorted(MINE33 - set(keep38)),
    'keep38In258': sorted(set(keep38) & set(keys258)),
    'files19Both': sorted(G19 & MINE19), 'files19GeminiOnly': sorted(G19 - MINE19), 'files19MineOnly': sorted(MINE19 - G19),
    'defaultOffNotInBlueprint': new_off,
}
json.dump({'summary': summary, 'keys': key_rows, 'files74': file_rows, 'keep38': keep38, 'files19': files19},
          open(os.path.join(out_dir, 'gemini_check.json'), 'w'), ensure_ascii=False, indent=1)

L = ['# Gemini 12/06 清冊重對現行程式（自動產生，請勿手改）\n',
     f"> 程式 `{head}`；清冊 `{summary['geminiCommit']}`。由 `scripts/wave0_gemini_check.py` 產生。只比對，不刪檔；不用清冊的舊行號。\n",
     '| 項目 | 結果 |\n|---|---|',
     f"| 清冊解析 | 退役鍵 {summary['keys258']}（不重複 {summary['keys258Unique']}）、核心／混合檔 {summary['files74']}、保留 {summary['keep38']}、整檔 {summary['files19']} |",
     f"| 258 鍵：已不存在 | {len(summary['keysMissing'])} {'：' + '、'.join('`'+k+'`' for k in summary['keysMissing']) if summary['keysMissing'] else ''} |",
     f"| 258 鍵：現在預設開 | {len(summary['keysNowOn'])} {'：' + '、'.join('`'+k+'`' for k in summary['keysNowOn']) if summary['keysNowOn'] else ''} |",
     f"| 258 鍵：本批要保留（有任何引用） | {summary['keysHeld']}（" + '、'.join(f'{g} {n}' for g, n in summary['heldBy'].items()) + '；一個鍵可能算在多組） |',
     f"| 258 鍵：沒有任何引用（後續候選） | {summary['keysFree']} |",
     f"| 258 與保留 38 重疊 | {len(summary['keep38In258'])} |",
     f"| 74 檔：已不存在 | {len(summary['files74Missing'])} {'：' + '、'.join(summary['files74Missing']) if summary['files74Missing'] else ''} |",
     f"| 保留 38：鍵不存在 | {len(lock_fail)} |",
     f"| 保留 38 不在重建 33 | {'、'.join('`'+k+'`' for k in summary['keep38NotInMine33']) or '無'} |",
     f"| 重建 33 不在保留 38 | {'、'.join('`'+k+'`' for k in summary['mine33NotInKeep38']) or '無'} |",
     f"| 整檔 19：交集 | {len(summary['files19Both'])}：{'、'.join(summary['files19Both'])} |",
     f"| 整檔 19：只在清冊 | {'、'.join(summary['files19GeminiOnly']) or '無'} |",
     f"| 整檔 19：只在重建 | {'、'.join(summary['files19MineOnly']) or '無'} |",
     f"| 預設關、清冊沒列（新鍵或漏列，一律保留） | {len(new_off)} |\n",
     '## 258 鍵裡本批要保留的\n', '| 鍵 | 原因 | 引用（最多 4 處） |\n|---|---|---|']
for r in key_rows:
    if r['hold']:
        refs = '<br>'.join(f"{g}：" + ', '.join(f'`{os.path.basename(x)}`' for x in v) for g, v in r['refs'].items()) or '—'
        L.append(f"| `{r['key']}` | {'、'.join(r['hold'])} | {refs} |")
L += ['\n## 258 鍵裡沒有任何引用的（後續候選；本批不動）\n', '、'.join(f"`{r['key']}`" for r in key_rows if not r['hold']), '',
      '\n## 預設關、清冊沒列的鍵\n', '、'.join(f'`{k}`' for k in new_off) or '無', '']
open(os.path.join(out_dir, 'gemini_check.md'), 'w').write('\n'.join(L) + '\n')
print(json.dumps({k: v for k, v in summary.items() if not isinstance(v, list) or len(v) < 12}, ensure_ascii=False, indent=1))
