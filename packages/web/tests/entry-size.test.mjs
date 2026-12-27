/** 進站第一次載入的程式要小：從 src/main.tsx 沿著靜態 import 走，走得到的都會進主程式。只讀原始碼，不用 build。 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { rememberReloadPage, takeReloadPage, watchStaleBundle } from '../src/utils/staleBundle.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SRC = join(ROOT, 'packages/web/src');
const SHARED = join(ROOT, 'packages/shared/src');

const isFile = (p) => existsSync(p) && statSync(p).isFile();
/** import 的字串 → 檔案；npm 套件回傳 null。同 vite.config.ts 的 alias。 */
function fileOf(from, spec) {
  const base = spec.startsWith('.') ? join(dirname(from), spec)
    : spec.startsWith('@/') ? join(SRC, spec.slice(2))
      : /^@(avalon\/)?shared(\/|$)/.test(spec) ? join(SHARED, spec.replace(/^@(avalon\/)?shared/, ''))
        : null;
  if (!base) return null;
  const hit = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((ext) => base + ext).find(isFile);
  assert.ok(hit, `${relative(ROOT, from)} 的 ${spec} 找不到檔案`);
  return hit;
}

/** 會留在執行時的靜態 import；只有型別的不算。 */
function staticImports(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  return [...code.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:([^;'"]*?)\s*from\s*)?['"]([^'"]+)['"]/gm)]
    .filter(([, names]) => !/^\{\s*(?:type\s[^,}]+,?\s*)+\}$/.test(names ?? ''))
    .map(([, , spec]) => spec);
}

function reachable(entry) {
  const cameFrom = new Map([[entry, null]]);
  const packages = new Map();
  for (const file of cameFrom.keys()) {
    if (!/\.tsx?$/.test(file)) continue;
    for (const spec of staticImports(readFileSync(file, 'utf8'))) {
      const next = fileOf(file, spec);
      if (!next) packages.set(spec, packages.get(spec) ?? file);
      else if (!cameFrom.has(next)) cameFrom.set(next, file);
    }
  }
  return { cameFrom, packages };
}

const { cameFrom, packages } = reachable(join(SRC, 'main.tsx'));
const rel = (file) => relative(SRC, file).replaceAll('\\', '/');
/** main.tsx → … → 這個檔：看得出是誰把它帶進來的。 */
const chain = (file) => { const path = []; for (let f = file; f; f = cameFrom.get(f)) path.unshift(rel(f)); return path.join(' → '); };
const chains = (test) => [...cameFrom.keys()].filter((f) => test(rel(f))).map(chain);

test('走得到首頁（確認這個測試真的有在走）', () => {
  for (const f of ['App.tsx', 'pages/StartPage.tsx', 'components/SiteNav.tsx']) assert.ok(cameFrom.has(join(SRC, f)), f);
});

test('主程式只帶首頁和登入頁，其他頁用 lazyPage 打開才載入', () => {
  const first = new Set(['StartPage', 'PlayPage', 'ContributePage', 'LoginPage'].map((p) => `pages/${p}.tsx`));
  assert.deepEqual(chains((f) => f.startsWith('pages/') && !first.has(f)), []);
});

test('主程式不帶大的資料：JSON 只有中文介面文字，說明頁的長文也不在裡面', () => {
  assert.deepEqual(chains((f) => (f.endsWith('.json') && !f.startsWith('i18n/locales/zh-TW/')) || f === 'i18n/help.ts'), []);
});

test('主程式只用這幾個套件；圖表、Markdown、登入、簡繁轉換要用到才載入', () => {
  const allowed = new Set([
    'react', 'react-dom', 'react-dom/client', 'zustand', 'framer-motion', 'lucide-react', 'socket.io-client',
    'i18next', 'react-i18next', 'i18next-browser-languagedetector',
  ]);
  assert.deepEqual([...packages].filter(([name]) => !allowed.has(name)).map(([name, file]) => `${chain(file)} → ${name}`), []);
});

test('載不到新版的程式檔：自動重整一次，記住剛剛要打開的頁面，讀過就清掉', () => {
  const saved = new Map();
  let reloads = 0;
  const target = new EventTarget();
  const before = globalThis.window;
  globalThis.window = Object.assign(target, {
    sessionStorage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) },
    location: { reload: () => { reloads += 1; } },
  });
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  try {
    watchStaleBundle(() => false, () => 'reports');
    target.dispatchEvent(new Event('vite:preloadError'));
    target.dispatchEvent(new Event('vite:preloadError'));
    assert.equal(reloads, 1);
    assert.equal(takeReloadPage(), 'reports');
    assert.equal(takeReloadPage(), null);
    rememberReloadPage('arena');
    assert.equal(takeReloadPage(), 'arena');
  } finally {
    globalThis.window = before;
    if (nav) Object.defineProperty(globalThis, 'navigator', nav); else delete globalThis.navigator;
  }
});
