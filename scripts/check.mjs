#!/usr/bin/env node
/**
 * Fail-at-end local & CI quality gate for the Git Tools umbrella suite.
 *
 *   node scripts/check.mjs                       # run all gates
 *   node scripts/check.mjs --only untangle:test  # subset
 *   node scripts/check.mjs --skip gitscope:test  # skip specific gate(s)
 *   node scripts/check.mjs --fail-fast           # stop on first failure
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const untangleDir = path.join(root, 'git-untangle');
const pgitDir = path.join(root, 'pgit');
const gitscopeDir = path.join(root, 'gitscope');
const watcherDir = path.join(root, 'git-fs-watcher');

const hasUntangle = existsSync(path.join(untangleDir, 'Cargo.toml'));
const hasPgit = existsSync(path.join(pgitDir, 'Cargo.toml'));
const hasGitscopeModules = existsSync(path.join(gitscopeDir, 'node_modules'));
const hasGitscopeRust = existsSync(path.join(gitscopeDir, 'Cargo.toml'));
const hasWatcher = existsSync(path.join(watcherDir, 'Cargo.toml'));
const isLinux = process.platform === 'linux';

const { values: args } = parseArgs({
  options: {
    only: { type: 'string' },
    skip: { type: 'string' },
    'fail-fast': { type: 'boolean', default: false },
  },
});

const ALL_STEPS = [
  {
    name: 'untangle:fmt',
    cwd: untangleDir,
    cmd: hasUntangle ? 'cargo fmt --all -- --check' : null,
    fix: 'cargo fmt --all',
    skipReason: hasUntangle ? null : 'git-untangle submodule not initialized',
  },
  {
    name: 'untangle:clippy',
    cwd: untangleDir,
    cmd: hasUntangle ? 'cargo clippy --all-targets -- -D warnings' : null,
    skipReason: hasUntangle ? null : 'git-untangle submodule not initialized',
  },
  {
    name: 'untangle:test',
    cwd: untangleDir,
    cmd: hasUntangle ? 'cargo test --workspace' : null,
    skipReason: hasUntangle ? null : 'git-untangle submodule not initialized',
  },
  {
    name: 'pgit:fmt',
    cwd: pgitDir,
    cmd: hasPgit ? 'cargo fmt --all -- --check' : null,
    fix: 'cargo fmt --all',
    skipReason: hasPgit ? null : 'pgit submodule not initialized',
  },
  {
    name: 'pgit:clippy',
    cwd: pgitDir,
    cmd: hasPgit ? 'cargo clippy --all-targets -- -D warnings' : null,
    skipReason: hasPgit ? null : 'pgit submodule not initialized',
  },
  {
    name: 'pgit:test',
    cwd: pgitDir,
    cmd: hasPgit ? 'cargo test --workspace' : null,
    skipReason: hasPgit ? null : 'pgit submodule not initialized',
  },
  {
    name: 'gitscope:typecheck',
    cwd: gitscopeDir,
    cmd: hasGitscopeModules ? 'npm run typecheck' : null,
    skipReason: hasGitscopeModules ? null : 'gitscope/node_modules not installed',
  },
  {
    name: 'gitscope:test',
    cwd: gitscopeDir,
    cmd: hasGitscopeModules ? 'npm test' : null,
    skipReason: hasGitscopeModules ? null : 'gitscope/node_modules not installed',
  },
  {
    name: 'gitscope:rust:fmt',
    cwd: gitscopeDir,
    cmd: hasGitscopeRust ? 'cargo fmt --all -- --check' : null,
    fix: 'cargo fmt --all',
    skipReason: hasGitscopeRust ? null : 'gitscope/Cargo.toml not present',
  },
  {
    name: 'gitscope:rust:clippy',
    cwd: gitscopeDir,
    cmd: hasGitscopeRust ? 'cargo clippy --all-targets -- -D warnings' : null,
    skipReason: hasGitscopeRust ? null : 'gitscope/Cargo.toml not present',
  },
  {
    name: 'gitscope:rust:test',
    cwd: gitscopeDir,
    cmd: hasGitscopeRust ? 'cargo test' : null,
    skipReason: hasGitscopeRust ? null : 'gitscope/Cargo.toml not present',
  },
  {
    name: 'watcher:test',
    cwd: watcherDir,
    cmd: isLinux && hasWatcher ? 'cargo test --workspace --locked' : null,
    skipReason: !isLinux
      ? 'git-fs-watcher is Linux-only'
      : hasWatcher
        ? null
        : 'git-fs-watcher submodule not initialized',
  },
];

const parseList = (val) =>
  val
    ? val
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

const only = parseList(args.only);
const skip = parseList(args.skip);
const steps = ALL_STEPS.filter(
  (s) => (only.length === 0 || only.includes(s.name)) && !skip.includes(s.name)
);

function runStep(step) {
  if (!step.cmd) {
    console.log(`  SKIP: ${step.skipReason ?? 'not applicable'}`);
    return Promise.resolve({
      name: step.name,
      cmd: null,
      fix: step.fix ?? null,
      status: 'skip',
      reason: step.skipReason ?? null,
      code: 0,
      durationMs: 0,
    });
  }
  return new Promise((resolve) => {
    const start = performance.now();
    const child = spawn(step.cmd, {
      cwd: step.cwd ?? root,
      shell: true,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (buf) => process.stdout.write(buf));
    child.stderr.on('data', (buf) => process.stderr.write(buf));
    child.on('close', (code) => {
      resolve({
        name: step.name,
        cmd: step.cmd,
        fix: step.fix ?? null,
        status: code === 0 ? 'pass' : 'fail',
        code: code ?? 1,
        durationMs: Math.round(performance.now() - start),
      });
    });
  });
}

const results = [];
for (const step of steps) {
  console.log(`\n==> [${step.name}] ${step.cmd ?? `(skipped: ${step.skipReason})`}`);
  const res = await runStep(step);
  results.push(res);
  if (args['fail-fast'] && res.status === 'fail') break;
}

const reportsDir = path.join(root, 'reports');
mkdirSync(reportsDir, { recursive: true });
writeFileSync(
  path.join(reportsDir, 'check-summary.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2) + '\n',
  'utf8'
);

console.log('\n=== Check Summary ===');
for (const r of results) {
  const badge = r.status === 'pass' ? 'PASS' : r.status === 'skip' ? 'SKIP' : 'FAIL';
  const sec = (r.durationMs / 1000).toFixed(2);
  console.log(`  ${badge.padEnd(5)} ${r.name.padEnd(22)} (${sec}s)`);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [
    '## Git Tools Quality Gate',
    '',
    '| Gate | Status | Duration |',
    '| :--- | :---: | ---: |',
    ...results.map(
      (r) =>
        `| \`${r.name}\` | ${r.status.toUpperCase()} | ${(r.durationMs / 1000).toFixed(2)}s |`
    ),
    '',
  ];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'), 'utf8');
}

const failed = results.filter((r) => r.status === 'fail');
if (failed.length > 0) {
  if (process.env.GITHUB_ACTIONS === 'true') {
    for (const f of failed) {
      console.log(`::error::Quality gate "${f.name}" failed (exit ${f.code})`);
    }
  }
  process.exit(1);
}
