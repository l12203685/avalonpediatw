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

const dockerfile = instructions(read('Dockerfile.server'));
const installIdx = dockerfile.findIndex((i) => i.op === 'RUN' && /\bpnpm install\b/.test(i.args));
const copySources = (i: Instr): string[] => {
  const parts = i.args.split(/\s+/).filter((p) => !p.startsWith('--'));
  return parts.slice(0, -1);
};

describe('Dockerfile.server layer order', () => {
  it('runs pnpm install once', () => {
    expect(installIdx).toBeGreaterThan(0);
    expect(dockerfile.filter((i) => i.op === 'RUN' && /\bpnpm install\b/.test(i.args))).toHaveLength(1);
  });

  it('copies only dependency manifests before pnpm install', () => {
    const before = dockerfile.slice(0, installIdx).filter((i) => i.op === 'COPY' || i.op === 'ADD');
    expect(before.length).toBeGreaterThan(0);
    for (const instr of before) {
      for (const src of copySources(instr)) {
        expect(src, `${instr.op} ${instr.args}`).toMatch(/(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc)$/);
        expect(fs.existsSync(path.join(REPO, src)), `${src} must exist`).toBe(true);
      }
    }
  });

  it('copies the source tree after pnpm install', () => {
    const fullCopy = dockerfile.findIndex((i) => i.op === 'COPY' && /^\.\s+\.$/.test(i.args));
    expect(fullCopy).toBeGreaterThan(installIdx);
  });

  it('copies the package.json of every workspace package that goes into the image before install', () => {
    const ignored = read('.dockerignore').split(/\r?\n/).map((l) => l.trim());
    const copied = new Set(dockerfile.slice(0, installIdx).filter((i) => i.op === 'COPY').flatMap(copySources));
    const pkgs = fs.readdirSync(path.join(REPO, 'packages'))
      .filter((d) => fs.existsSync(path.join(REPO, 'packages', d, 'package.json')))
      .filter((d) => !ignored.includes(`packages/${d}`));
    expect(pkgs).toEqual(expect.arrayContaining(['server', 'shared']));
    for (const d of pkgs) expect(copied.has(`packages/${d}/package.json`), `packages/${d}/package.json`).toBe(true);
    for (const f of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) expect(copied.has(f), f).toBe(true);
  });

  it('declares the per-commit BUILD_HASH only after install and build', () => {
    const argIdx = dockerfile.findIndex((i) => i.op === 'ARG' && /^BUILD_HASH\b/.test(i.args));
    const lastRun = dockerfile.map((i) => i.op).lastIndexOf('RUN');
    expect(argIdx).toBeGreaterThan(lastRun);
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
