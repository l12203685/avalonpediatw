import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// 常讀的說明文件不能指到已經不在的檔案、指令：改檔名或刪檔時，這裡會說是哪份文件的哪一行。
// 只看大家照著做的那幾份；歷史紀錄、研究筆記不看。

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const DOCS = [
  'README.md', 'CONTRIBUTING.md', 'CLAUDE.md', 'AGENTS.md', 'GEMINI.md', 'PROJECT_CONTEXT.md',
  '.github/README.md', '.claude/skills/verify/SKILL.md', 'community-bots/README.md',
  'docs/PRODUCT.md', 'docs/DESIGN.md', 'docs/SECURITY.md', 'docs/HOW_TO_JOIN.md', 'docs/JOIN_PROMPT.md',
  'docs/BOTS.md', 'docs/CONSOLE.md', 'docs/CONCEPTS.md', 'docs/THREADS.md', 'docs/SIMULATION.md', 'docs/SIMULATION_QUICK.md',
  'docs/PRACTICE_MODE.md', 'docs/LINE_DISCORD_SYNC.md', 'docs/COMMUNITY_FEEDBACK.md', 'docs/DISCORD_RECORDS_IMPORT.md',
  'docs/RENDER_FREE_DEPLOY.md', 'docs/GITHUB_LOGIN_SETUP.md', 'docs/parser.md',
  'docs/ai/AI_COLLABORATION_OPERATING_MODEL.md', 'docs/ai/EXTERNAL_AI_COLLABORATION.md', 'docs/ai/MEASURE.md',
];

/** 本來就不在 repo 裡的：自己建的、跑了才產生的、有設定才有的，和教學裡的例子。 */
const NOT_IN_REPO = [
  /\/\.env$/, /\/dist(\/|$)/, /\/node_modules(\/|$)/,
  /^packages\/server\/(threads_drafts|threads_template\.json)/,
  /^community-bots\/fast-red/, /^docs\/short-description$/, /^data\/master\.xlsx$/, /YYYY/,
];

const TOP = '(?:packages|docs|scripts|apps|arena|content|data|agent|assets|supabase|ops|community-bots|\\.github|\\.claude)';
const PATH = new RegExp(`(?<![\\w/.:@<>-])(${TOP}/[\\w.@/-]+)(?![\\w*<{…\\u4e00-\\u9fff-])`, 'g');
const LINK = /\]\((?!https?:|mailto:|#)([^)\s#]+)/g;
const SCRIPT = /pnpm --filter (@avalon\/\w+) (?:run )?([a-z][\w:-]*)/g;
const PNPM = new Set(['add', 'exec', 'install', 'remove', 'update']);

const scripts = Object.fromEntries(['server', 'shared', 'web'].map((p) => [
  `@avalon/${p}`, JSON.parse(readFileSync(join(ROOT, 'packages', p, 'package.json'), 'utf8')).scripts,
]));

const lines = (doc) => readFileSync(join(ROOT, doc), 'utf8').split('\n').map((text, i) => ({ text, at: `${doc}:${i + 1}` }));
/** 講伺服器的文件常省略前面的 packages/server(/src)/，所以三個起點都找。 */
const BASES = ['', 'packages/server', 'packages/server/src'];
const missing = (path) => !NOT_IN_REPO.some((re) => re.test(path)) && !BASES.some((base) => existsSync(join(ROOT, base, path)));

test('說明文件寫到的檔案和資料夾都還在', () => {
  const dead = [];
  for (const doc of DOCS) for (const { text, at } of lines(doc)) {
    for (const [, raw] of text.matchAll(PATH)) {
      const path = raw.replace(/[./-]+$/, '');
      if (missing(path)) dead.push(`${at} ${path}`);
    }
    for (const [, href] of text.matchAll(LINK)) {
      const path = normalize(join(dirname(doc), decodeURI(href)));
      if (missing(path)) dead.push(`${at} ${href}`);
    }
  }
  assert.deepEqual(dead, [], '這些路徑不在了：改文件，或（本來就不進 repo 的）加進 NOT_IN_REPO');
});

test('說明文件寫到的 pnpm --filter 指令都還在', () => {
  const dead = [];
  for (const doc of DOCS) for (const { text, at } of lines(doc)) {
    for (const [cmd, pkg, name] of text.matchAll(SCRIPT)) {
      if (!PNPM.has(name) && !scripts[pkg]?.[name]) dead.push(`${at} ${cmd}`);
    }
  }
  assert.deepEqual(dead, []);
});
