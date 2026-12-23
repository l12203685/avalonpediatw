import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import vm from 'vm';
import {
  DailyDispatcher, IMPORT_JOB, THREADS_JOB, findRunToday, isAutoRunTitle, taipeiHourIso, threadsStartMinute, type DailyFetchLike,
} from '../services/dailyDispatch';

const logger = { info: vi.fn(), warn: vi.fn() };
const tw = (day: number, h: number, m: number, s = 0) => Date.UTC(2026, 10, day, h - 8, m, s); // 台灣 11/day h:m

type Run = { display_title: string; conclusion: string | null; created_at: string; event?: string; head_branch?: string };
const autoTitle = 'Threads 每日發文 mode=auto date=today';

/**
 * 假的 GitHub：記下每一次呼叫；POST dispatches 成功時就多一筆 mode=auto 的執行（名稱是 title；跟 GitHub 一樣，
 * 之後再查就看得到）。多個 DailyDispatcher 共用同一個，模擬部署時新舊程序並存。
 */
function fakeGitHub(opts: { title?: string; runs?: Run[]; dispatch?: () => { ok: boolean; status: number }; list?: () => { ok: boolean; status: number } } = {}) {
  const runs: Run[] = [...(opts.runs ?? [])];
  const calls: { method: string; url: string; body?: string }[] = [];
  let clock = 0;
  const fetchFn: DailyFetchLike = async (url, init) => {
    calls.push({ method: init.method, url, body: init.body });
    if (init.method === 'GET') {
      const l = opts.list?.() ?? { ok: true, status: 200 };
      const q = new URL(url).searchParams;
      const since = q.get('created')?.replace(/^>=/, '') ?? '';
      const visible = runs.filter((r) => Date.parse(r.created_at) >= Date.parse(since) && (r.head_branch ?? 'main') === (q.get('branch') ?? r.head_branch ?? 'main'));
      return { ...l, json: async () => ({ total_count: visible.length, workflow_runs: visible }) };
    }
    const d = opts.dispatch?.() ?? { ok: true, status: 204 };
    if (d.ok) runs.push({ display_title: opts.title ?? autoTitle, conclusion: null, created_at: new Date(clock).toISOString(), event: 'workflow_dispatch' });
    return d;
  };
  return { fetchFn, calls, runs, setClock: (t: number) => { clock = t; }, posts: () => calls.filter((c) => c.method === 'POST') };
}

describe('每天觸發 Threads 每日發文（伺服器自己觸發）', () => {
  it('台灣 07:07（一大早的備援，站長 2026-12-14）前不觸發；之後每天一次；23:00 後不補；隔天再一次', async () => {
    const gh = fakeGitHub();
    const d = new DailyDispatcher(THREADS_JOB, () => ({ GITHUB_DISPATCH_TOKEN: 't' }), gh.fetchFn, logger);
    expect(await d.tick(tw(18, 7, 6))).toBe(false);
    expect(gh.calls).toHaveLength(0);
    gh.setClock(tw(18, 7, 7));
    expect(await d.tick(tw(18, 7, 7))).toBe(true);
    expect(await d.tick(tw(18, 15, 0))).toBe(false);
    expect(gh.posts()).toHaveLength(1);
    expect(gh.posts()[0].url).toBe('https://api.github.com/repos/l12203685/avalonpediatw/actions/workflows/threads-publish.yml/dispatches');
    expect(JSON.parse(gh.posts()[0].body ?? '')).toEqual({ ref: 'main', inputs: { mode: 'auto', date: '' } });
    expect(await d.tick(tw(19, 23, 30))).toBe(false); // 隔天 23:00 後不補
    gh.setClock(tw(20, 7, 7));
    expect(await d.tick(tw(20, 7, 7))).toBe(true); // 前一天的執行不算今天
    expect(gh.posts()).toHaveLength(2);
  });

  it('THREADS_POST_HOUR 改開始時間；格式不對用 7', () => {
    expect(threadsStartMinute({})).toBe(7 * 60 + 7);
    expect(threadsStartMinute({ THREADS_POST_HOUR: '9' })).toBe(9 * 60 + 7);
    expect(threadsStartMinute({ THREADS_POST_HOUR: '09' })).toBe(9 * 60 + 7);
    expect(threadsStartMinute({ THREADS_POST_HOUR: '12' })).toBe(12 * 60 + 7);
    expect(threadsStartMinute({ THREADS_POST_HOUR: '23' })).toBe(7 * 60 + 7);
    expect(threadsStartMinute({ THREADS_POST_HOUR: 'noon' })).toBe(7 * 60 + 7);
  });

  it('伺服器的預設時間跟 workflow 的預設（THREADS_POST_HOUR 沒設＝7）一致', () => {
    const yml = readFileSync(path.join(__dirname, '..', '..', '..', '..', '.github', 'workflows', 'threads-publish.yml'), 'utf8');
    expect(yml).toContain('WANT=$((10#${POST_HOUR:-7}))');
    expect(threadsStartMinute({})).toBe(7 * 60 + 7);
  });

  it('失敗或沒回應的下一分鐘再試；沒有 token 或關閉時不打 API', async () => {
    let n = 0;
    const gh = fakeGitHub({
      dispatch: () => {
        n += 1;
        if (n === 1) throw Object.assign(new Error('x'), { name: 'TimeoutError' });
        return { ok: n > 2, status: n > 2 ? 204 : 500 };
      },
    });
    const d = new DailyDispatcher(THREADS_JOB, () => ({ GITHUB_DISPATCH_TOKEN: 't' }), gh.fetchFn, logger);
    expect(await d.tick(tw(18, 12, 10))).toBe(false);
    expect(d.state.lastError).toBe('TimeoutError');
    expect(await d.tick(tw(18, 12, 11))).toBe(false);
    expect(d.state.lastError).toBe('status=500');
    gh.setClock(tw(18, 12, 12));
    expect(await d.tick(tw(18, 12, 12))).toBe(true);
    const f = vi.fn();
    expect(await new DailyDispatcher(THREADS_JOB, () => ({}), f, logger).tick(tw(18, 13, 0))).toBe(false);
    expect(await new DailyDispatcher(THREADS_JOB, () => ({ GITHUB_DISPATCH_TOKEN: 't', THREADS_DISPATCH: 'off' }), f, logger).tick(tw(18, 13, 0))).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('一天只觸發一次：跨重啟、跨程序（2026-11-18 12:07 觸發兩次、12:16 部署後又一次）', () => {
  it('查今天的執行：workflow_dispatch、台北 00:00 以後（UTC 前一天 16:00）', async () => {
    expect(taipeiHourIso('2026-11-18', 0)).toBe('2026-11-17T16:00:00Z');
    expect(taipeiHourIso('2026-01-01', 0)).toBe('2025-12-31T16:00:00Z');
    const gh = fakeGitHub();
    await new DailyDispatcher(THREADS_JOB, () => ({ GITHUB_DISPATCH_TOKEN: 't' }), gh.fetchFn, logger).tick(tw(18, 12, 7));
    const get = gh.calls[0];
    expect(get.method).toBe('GET');
    const u = new URL(get.url);
    expect(u.pathname).toBe('/repos/l12203685/avalonpediatw/actions/workflows/threads-publish.yml/runs');
    expect(u.searchParams.get('event')).toBe('workflow_dispatch');
    expect(u.searchParams.get('created')).toBe('>=2026-11-17T16:00:00Z');
    expect(gh.calls.map((c) => c.method)).toEqual(['GET', 'POST']); // 先查再觸發
  });

  it('部署時新舊兩個程序並存（相隔 4 秒各看一次）：只觸發一次', async () => {
    const gh = fakeGitHub();
    const env = () => ({ GITHUB_DISPATCH_TOKEN: 't' });
    const oldProc = new DailyDispatcher(THREADS_JOB, env, gh.fetchFn, logger);
    const newProc = new DailyDispatcher(THREADS_JOB, env, gh.fetchFn, logger);
    gh.setClock(tw(18, 12, 7, 10));
    expect(await oldProc.tick(tw(18, 12, 7, 10))).toBe(true);
    expect(await newProc.tick(tw(18, 12, 7, 14))).toBe(false); // 新程序啟動時馬上看一次
    expect(newProc.state.doneDay).toBe('2026-11-18');
    expect(gh.posts()).toHaveLength(1);
  });

  it('重新部署（記憶體清空）後同一天不再觸發，也不會每分鐘一直查', async () => {
    const gh = fakeGitHub({ runs: [{ display_title: autoTitle, conclusion: 'success', created_at: '2026-11-18T04:07:10Z', event: 'workflow_dispatch' }] });
    const restarted = new DailyDispatcher(THREADS_JOB, () => ({ GITHUB_DISPATCH_TOKEN: 't' }), gh.fetchFn, logger);
    expect(await restarted.tick(tw(18, 12, 16))).toBe(false);
    expect(await restarted.tick(tw(18, 12, 17))).toBe(false);
    expect(gh.posts()).toHaveLength(0);
    expect(gh.calls).toHaveLength(1); // 查到一次就記住今天
  });

  it('只算 mode=auto、今天、沒被取消的；手動試跑、補記、排程、昨天的、取消的都不算', async () => {
    const day = '2026-11-18';
    expect(isAutoRunTitle('Threads 每日發文 mode=auto date=today', day)).toBe(true);
    expect(isAutoRunTitle('Threads 每日發文 mode=auto date=2026-11-18', day)).toBe(true);
    expect(isAutoRunTitle('Threads 每日發文 mode=auto date=2026-11-17', day)).toBe(false);
    expect(isAutoRunTitle('Threads 每日發文 mode=dry-run date=today', day)).toBe(false);
    expect(isAutoRunTitle('Threads 每日發文 mode=record-manual date=2026-11-18', day)).toBe(false);
    expect(isAutoRunTitle('Threads 每日發文 mode=schedule date=today', day)).toBe(false);
    expect(isAutoRunTitle('Threads 每日發文', day)).toBe(false);
    const runs: Run[] = [
      { display_title: 'Threads 每日發文 mode=dry-run date=today', conclusion: 'success', created_at: '2026-11-18T01:00:00Z' },
      { display_title: autoTitle, conclusion: 'cancelled', created_at: '2026-11-18T04:07:00Z' },
      { display_title: autoTitle, conclusion: 'success', created_at: '2026-11-17T04:07:00Z' }, // 昨天（API 沒濾掉也不算）
      { display_title: autoTitle, conclusion: 'success', created_at: '2026-11-18T04:06:00Z', head_branch: 'claude/x' }, // 別的分支（同上）
    ];
    const fetchFn: DailyFetchLike = async () => ({ ok: true, status: 200, json: async () => ({ workflow_runs: runs }) });
    expect(await findRunToday(THREADS_JOB, fetchFn, 't', 'o/r', day)).toEqual({ ok: true, found: false });
    runs.push({ display_title: autoTitle, conclusion: null, created_at: '2026-11-18T04:07:10Z' }); // 排隊中的也算
    expect(await findRunToday(THREADS_JOB, fetchFn, 't', 'o/r', day)).toEqual({ ok: true, found: true });
  });

  it('查不到今天的執行（狀態碼、沒回應、內容不對）就不觸發，下一分鐘再試', async () => {
    let listStatus = 403;
    const gh = fakeGitHub({ list: () => ({ ok: listStatus === 200, status: listStatus }) });
    const d = new DailyDispatcher(THREADS_JOB, () => ({ GITHUB_DISPATCH_TOKEN: 't' }), gh.fetchFn, logger);
    expect(await d.tick(tw(18, 12, 7))).toBe(false);
    expect(d.state.lastError).toBe('runs status=403');
    expect(gh.posts()).toHaveLength(0);
    listStatus = 200;
    expect(await d.tick(tw(18, 12, 8))).toBe(true);
    const thrower: DailyFetchLike = async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); };
    expect(await findRunToday(THREADS_JOB, thrower, 't', 'o/r', '2026-11-18')).toEqual({ ok: false, error: 'runs TimeoutError' });
    const bad: DailyFetchLike = async () => ({ ok: true, status: 200, json: async () => ({ message: 'x' }) });
    expect(await findRunToday(THREADS_JOB, bad, 't', 'o/r', '2026-11-18')).toEqual({ ok: false, error: 'runs bad-body' });
  });

  it('同一個程序上一次還沒跑完（API 很慢）時再看一次，不會再觸發', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const gh = fakeGitHub();
    const slow: DailyFetchLike = async (url, init) => { if (init.method === 'POST') await gate; return gh.fetchFn(url, init); };
    const d = new DailyDispatcher(THREADS_JOB, () => ({ GITHUB_DISPATCH_TOKEN: 't' }), slow, logger);
    gh.setClock(tw(18, 12, 7));
    const first = d.tick(tw(18, 12, 7));
    await new Promise((r) => setTimeout(r, 0));
    expect(await d.tick(tw(18, 12, 8))).toBe(false);
    release();
    expect(await first).toBe(true);
    expect(gh.posts()).toHaveLength(1);
  });
});

describe('workflow 的執行名稱跟伺服器查的格式一致', () => {
  it('伺服器觸發（mode=auto、date 空白）的執行名稱會被認成今天的 auto 執行；手動試跑、排程不會', () => {
    const yml = readFileSync(path.join(__dirname, '..', '..', '..', '..', '.github', 'workflows', 'threads-publish.yml'), 'utf8');
    const tpl = /\nrun-name: "(.*)"\n/.exec(yml)?.[1] ?? '';
    expect(tpl).not.toBe('');
    // 照 GitHub 的規則代入：inputs.mode || github.event_name、inputs.date || 'today'
    const render = (event: string, mode: string, date: string) =>
      tpl.replace(/\$\{\{ inputs\.mode \|\| github\.event_name \}\}/, mode || event).replace(/\$\{\{ inputs\.date \|\| 'today' \}\}/, date || 'today');
    expect(render('workflow_dispatch', 'auto', '')).not.toContain('${{');
    expect(isAutoRunTitle(render('workflow_dispatch', 'auto', ''), '2026-11-18')).toBe(true);
    expect(isAutoRunTitle(render('workflow_dispatch', 'dry-run', ''), '2026-11-18')).toBe(false);
    expect(isAutoRunTitle(render('schedule', '', ''), '2026-11-18')).toBe(false);
  });
});

describe('每晚 03:17 觸發匯入牌譜（#577：GitHub 的排程常晚到早上才跑）', () => {
  const env = () => ({ GITHUB_DISPATCH_TOKEN: 't' });
  const importTitle = 'Import Discord records mode=auto';
  const run = (created_at: string, over: Partial<Run> = {}): Run => ({ display_title: importTitle, conclusion: 'success', created_at, event: 'workflow_dispatch', ...over });
  const yml = (file = 'import-discord-records.yml'): string => readFileSync(path.join(__dirname, '..', '..', '..', '..', '.github', 'workflows', file), 'utf8').replace(/\r\n/g, '\n');

  it('台灣 03:17 前不觸發；之後一天一次、只帶 auto；隔天再一次', async () => {
    const gh = fakeGitHub({ title: importTitle });
    const d = new DailyDispatcher(IMPORT_JOB, env, gh.fetchFn, logger);
    expect(await d.tick(tw(18, 3, 16))).toBe(false);
    expect(gh.calls).toHaveLength(0);
    gh.setClock(tw(18, 3, 17));
    expect(await d.tick(tw(18, 3, 17))).toBe(true);
    expect(await d.tick(tw(18, 3, 18))).toBe(false);
    expect(await d.tick(tw(18, 22, 59))).toBe(false);
    expect(gh.posts()).toHaveLength(1);
    expect(gh.posts()[0].url).toBe('https://api.github.com/repos/l12203685/avalonpediatw/actions/workflows/import-discord-records.yml/dispatches');
    expect(JSON.parse(gh.posts()[0].body ?? '')).toEqual({ ref: 'main', inputs: { auto: 'true' } });
    gh.setClock(tw(19, 3, 17));
    expect(await d.tick(tw(19, 3, 17))).toBe(true);
    expect(gh.posts()).toHaveLength(2);
  });

  it('從台灣 03:00 起算今天、排程跑的也算：前一天的排程拖到 02:59 才跑，今天照樣觸發', async () => {
    const late = fakeGitHub({ title: importTitle, runs: [run('2026-11-17T18:59:00Z', { event: 'schedule' })] });
    expect(await new DailyDispatcher(IMPORT_JOB, env, late.fetchFn, logger).tick(tw(18, 3, 17))).toBe(true);
    const u = new URL(late.calls[0].url);
    expect(u.searchParams.get('created')).toBe('>=2026-11-17T19:00:00Z');
    expect(u.searchParams.has('event')).toBe(false);
    const onTime = fakeGitHub({ title: importTitle, runs: [run('2026-11-17T19:16:40Z', { event: 'schedule', conclusion: null })] });
    expect(await new DailyDispatcher(IMPORT_JOB, env, onTime.fetchFn, logger).tick(tw(18, 3, 17))).toBe(false);
    expect(onTime.posts()).toHaveLength(0);
  });

  it('匯入期間伺服器重啟、新舊程序並存都只觸發一次；失敗的也不重試（晚到的排程就是重試）', async () => {
    const gh = fakeGitHub({ title: importTitle });
    gh.setClock(tw(18, 3, 17, 5));
    expect(await new DailyDispatcher(IMPORT_JOB, env, gh.fetchFn, logger).tick(tw(18, 3, 17, 5))).toBe(true);
    expect(await new DailyDispatcher(IMPORT_JOB, env, gh.fetchFn, logger).tick(tw(18, 3, 17, 9))).toBe(false);
    expect(await new DailyDispatcher(IMPORT_JOB, env, gh.fetchFn, logger).tick(tw(18, 4, 5))).toBe(false); // 更新完重新部署
    expect(gh.posts()).toHaveLength(1);
    const failed = fakeGitHub({ runs: [run('2026-11-17T19:17:05Z', { conclusion: 'failure' })] });
    expect(await new DailyDispatcher(IMPORT_JOB, env, failed.fetchFn, logger).tick(tw(18, 4, 5))).toBe(false);
  });

  it('手動的匯入（寫入或 dry run）、被取消的、別的分支的都不算今天的；IMPORT_DISPATCH=off 不打 API', async () => {
    const gh = fakeGitHub({ title: importTitle, runs: [
      run('2026-11-17T19:05:00Z', { display_title: 'Import Discord records mode=write' }),
      run('2026-11-17T19:06:00Z', { display_title: 'Import Discord records mode=dry-run' }),
      run('2026-11-17T19:07:00Z', { conclusion: 'cancelled' }),
      run('2026-11-17T19:08:00Z', { head_branch: 'claude/x' }),
    ] });
    expect(await new DailyDispatcher(IMPORT_JOB, env, gh.fetchFn, logger).tick(tw(18, 3, 17))).toBe(true);
    const f = vi.fn();
    expect(await new DailyDispatcher(IMPORT_JOB, () => ({ GITHUB_DISPATCH_TOKEN: 't', IMPORT_DISPATCH: 'off' }), f, logger).tick(tw(18, 3, 17))).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it('時間、輸入與執行名稱跟 workflow 一致：自動的（伺服器、排程）才叫 mode=auto', () => {
    const [, m, h] = /- cron: '(\d+) (\d+) \* \* \*'/.exec(yml()) ?? [];
    expect(((Number(h) + 8) % 24) * 60 + Number(m)).toBe(IMPORT_JOB.startMinute({}));
    for (const input of Object.keys(IMPORT_JOB.inputs)) expect(yml()).toMatch(new RegExp(`\\n {6}${input}:\\n`));
    const expr = /\nrun-name: "Import Discord records mode=\$\{\{ (.*) \}\}"\n/.exec(yml())?.[1] ?? '';
    const title = (event_name: string, inputs: Record<string, boolean>): string => `Import Discord records mode=${String(vm.runInNewContext(expr, { github: { event_name }, inputs }))}`;
    const counts = (t: string): boolean => IMPORT_JOB.counts({ title: t, event: 'workflow_dispatch' }, '2026-11-18');
    expect(title('schedule', {})).toBe(importTitle);
    expect(title('workflow_dispatch', { auto: true, write: false })).toBe(importTitle);
    expect(counts(importTitle)).toBe(true);
    expect(title('workflow_dispatch', { auto: false, write: true })).toBe('Import Discord records mode=write');
    expect(title('workflow_dispatch', { auto: false, write: false })).toBe('Import Discord records mode=dry-run');
    for (const write of [true, false]) expect(counts(title('workflow_dispatch', { auto: false, write }))).toBe(false);
  });

  it('整併接在成功的自動匯入後面；手動、失敗、別的分支的匯入都帶不動它；排程與手動執行照舊', () => {
    const refresh = yml('refresh-analysis-cache.yml');
    const name = /^name: (.*)$/m.exec(yml())?.[1];
    expect(refresh).toContain(`  workflow_run:\n    workflows: ['${name}']\n    types: [completed]\n    branches: [main]\n`);
    const expr = /\n {2}refresh:\n(?: {4}.*\n)*? {4}if: (.*)\n/.exec(refresh)?.[1] ?? '';
    const runs = (event_name: string, workflow_run?: { conclusion: string; head_branch: string; display_title: string }): unknown =>
      vm.runInNewContext(expr, { github: { event_name, event: { workflow_run } }, endsWith: (a: string, b: string) => a.endsWith(b) });
    const ok = { conclusion: 'success', head_branch: 'main', display_title: importTitle };
    expect(runs('workflow_run', ok)).toBe(true);
    for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped']) expect(runs('workflow_run', { ...ok, conclusion })).toBe(false);
    expect(runs('workflow_run', { ...ok, head_branch: 'claude/x' })).toBe(false);
    for (const mode of ['write', 'dry-run']) expect(runs('workflow_run', { ...ok, display_title: `Import Discord records mode=${mode}` })).toBe(false);
    expect(runs('schedule')).toBe(true);
    expect(runs('workflow_dispatch')).toBe(true);
  });
});
