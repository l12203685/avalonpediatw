/**
 * Server image layer order (2026-12-11, after #533's image failed to deploy twice).
 *
 * Render free pulls ghcr.io/l12203685/avalon-server:<sha>. ba79b34 (#533) only changed simulation
 * source, but Dockerfile.server ran `COPY . .` before `pnpm install`, so every commit produced a
 * brand-new ~127 MB node_modules layer (~155 MB of new layers in all). Render took 9 to >15 min to
 * pull it; ba79b34 hit Render's ~15 min deploy limit twice → update_failed with no log line from the
 * new instance (the same image passed /health in CI in ~6 s).
 *
 * These checks fail on the old Dockerfile and keep the dependency layer independent of source edits:
 * - only lockfile / workspace manifests are copied before `pnpm install`; `COPY . .` comes after it;
 * - every workspace package that goes into the image has its package.json copied before install;
 * - the per-commit BUILD_HASH arg stays after the build steps;
 * - CI builds with --cache-from the last :main and inline cache metadata, so the layer digest is reused.
 *
 * Two stages (2026-12-11, deploys still 13-15 min after the layer fix): Render free fetches the whole
 * image for every new sha. A redeploy of an image it already has is live in ~30 s, but a new sha whose
 * only new layers are ~20 MB still takes 13-15 min, the same as an image with ~155 MB of new layers.
 * So the deploy time follows the total image size (204 MB compressed, 127 MB of it node_modules with
 * all the dev tools). The final stage installs production dependencies only and takes the compiled
 * dist from the build stage; no typescript / vitest / eslint / turbo, no pnpm.
 */
import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

const REPO = path.resolve(__dirname, '..', '..', '..', '..');
const read = (rel: string): string => fs.readFileSync(path.join(REPO, rel), 'utf8');

interface Instr { op: string; args: string }

function instructions(dockerfile: string): Instr[] {
  return dockerfile
    .replace(/\\\r?\n/g, ' ')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const m = /^(\S+)\s*(.*)$/.exec(l)!;
      return { op: m[1].toUpperCase(), args: m[2].trim() };
    });
}

const all = instructions(read('Dockerfile.server'));
const fromAt = all.map((i, n) => (i.op === 'FROM' ? n : -1)).filter((n) => n >= 0);
const stages = fromAt.map((start, k) => all.slice(start, fromAt[k + 1] ?? all.length));
const buildStage = stages[0];
/** The image Render runs. */
const runtime = stages[stages.length - 1];
const isInstall = (i: Instr): boolean => i.op === 'RUN' && /\bpnpm install\b/.test(i.args);
const installAt = (stage: Instr[]): number => stage.findIndex(isInstall);
const copySources = (i: Instr): string[] => {
  const parts = i.args.split(/\s+/).filter((p) => !p.startsWith('--'));
  return parts.slice(0, -1);
};
const isFromBuild = (i: Instr): boolean => i.op === 'COPY' && /--from=build\b/.test(i.args);

describe('Dockerfile.server stages', () => {
  it('has a build stage and a final runtime stage', () => {
    expect(stages).toHaveLength(2);
    expect(buildStage[0].args).toMatch(/\bAS\s+build$/i);
  });

  it('the runtime stage installs production dependencies only, once', () => {
    const installs = runtime.filter(isInstall);
    expect(installs).toHaveLength(1);
    // `--prod` as its own flag: `--prod=false` / `--dev` would put the dev tools back.
    expect(installs[0].args).toMatch(/\bpnpm install --prod(\s|$)/);
    expect(installs[0].args).not.toMatch(/--prod=|--dev\b|--production=false/);
  });

  it('the runtime stage removes pnpm and its store in the same RUN as the install', () => {
    const run = runtime[installAt(runtime)].args;
    const store = /--store-dir\s+(\S+)/.exec(run)?.[1];
    expect(store, 'install with an explicit --store-dir').toBeTruthy();
    expect(run).toContain(`rm -rf ${store}`);
    expect(run).toMatch(/npm uninstall -g pnpm\b/);
  });

  it('the runtime stage compiles nothing and takes dist from the build stage after the source copy', () => {
    expect(runtime.some((i) => i.op === 'RUN' && /\b(build|tsc)\b/.test(i.args))).toBe(false);
    const fromBuild = runtime.filter(isFromBuild).map((i) => i.args);
    expect(fromBuild).toEqual(expect.arrayContaining([
      expect.stringMatching(/\/app\/packages\/shared\/dist\s+packages\/shared\/dist$/),
      expect.stringMatching(/\/app\/packages\/server\/dist\s+packages\/server\/dist$/),
    ]));
    const fullCopy = runtime.findIndex((i) => i.op === 'COPY' && /^\.\s+\.$/.test(i.args));
    runtime.forEach((i, n) => {
      if (isFromBuild(i)) expect(n, i.args).toBeGreaterThan(fullCopy);
    });
  });

  it('the build stage installs everything and builds shared before server', () => {
    const installs = buildStage.filter(isInstall);
    expect(installs).toHaveLength(1);
    expect(installs[0].args).not.toMatch(/--prod\b/);
    const shared = buildStage.findIndex((i) => i.op === 'RUN' && /@avalon\/shared build/.test(i.args));
    const server = buildStage.findIndex((i) => i.op === 'RUN' && /packages\/server build/.test(i.args));
    expect(shared).toBeGreaterThan(installAt(buildStage));
    expect(server).toBeGreaterThan(shared);
  });

  it('runs node directly (pnpm is not in the runtime image)', () => {
    const cmd = runtime.filter((i) => i.op === 'CMD').pop()?.args ?? '';
    expect(cmd).toMatch(/^\["node",/);
    expect(cmd).toContain('packages/server/dist/index.js');
  });
});

describe('Dockerfile.server layer order (both stages)', () => {
  it('copies only dependency manifests before pnpm install', () => {
    for (const stage of [buildStage, runtime]) {
      const at = installAt(stage);
      expect(at).toBeGreaterThan(0);
      const before = stage.slice(0, at).filter((i) => i.op === 'COPY' || i.op === 'ADD');
      expect(before.length).toBeGreaterThan(0);
      for (const instr of before) {
        for (const src of copySources(instr)) {
          expect(src, `${instr.op} ${instr.args}`).toMatch(/(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc)$/);
          expect(fs.existsSync(path.join(REPO, src)), `${src} must exist`).toBe(true);
        }
      }
    }
  });

  it('copies the source tree after pnpm install', () => {
    for (const stage of [buildStage, runtime]) {
      const fullCopy = stage.findIndex((i) => i.op === 'COPY' && /^\.\s+\.$/.test(i.args));
      expect(fullCopy).toBeGreaterThan(installAt(stage));
    }
  });

  it('copies the package.json of every workspace package that goes into the image before install', () => {
    const ignored = read('.dockerignore').split(/\r?\n/).map((l) => l.trim());
    const pkgs = fs.readdirSync(path.join(REPO, 'packages'))
      .filter((d) => fs.existsSync(path.join(REPO, 'packages', d, 'package.json')))
      .filter((d) => !ignored.includes(`packages/${d}`));
    expect(pkgs).toEqual(expect.arrayContaining(['server', 'shared']));
    for (const stage of [buildStage, runtime]) {
      const copied = new Set(stage.slice(0, installAt(stage)).filter((i) => i.op === 'COPY').flatMap(copySources));
      for (const d of pkgs) expect(copied.has(`packages/${d}/package.json`), `packages/${d}/package.json`).toBe(true);
      for (const f of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) expect(copied.has(f), f).toBe(true);
    }
  });

  it('declares the per-commit BUILD_HASH only in the runtime stage, after every RUN and COPY', () => {
    expect(buildStage.some((i) => i.op === 'ARG' && /^BUILD_HASH\b/.test(i.args))).toBe(false);
    const argIdx = runtime.findIndex((i) => i.op === 'ARG' && /^BUILD_HASH\b/.test(i.args));
    const lastLayer = Math.max(...runtime.map((i, n) => (i.op === 'RUN' || i.op === 'COPY' ? n : -1)));
    expect(argIdx).toBeGreaterThan(lastLayer);
  });
});

describe('build-server-image.yml layer reuse', () => {
  const wf = read('.github/workflows/build-server-image.yml');
  const build = /docker build -f Dockerfile\.server([\s\S]*?)\n\s*\n/.exec(wf)?.[1] ?? '';

  it('builds with the last :main as cache and writes inline cache metadata', () => {
    expect(build).toContain('--cache-from "$IMAGE:main"');
    expect(build).toContain('--build-arg BUILDKIT_INLINE_CACHE=1');
  });
});
