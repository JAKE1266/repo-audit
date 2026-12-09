/** CLI end-to-end tests against a real git repo fixture. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'cli.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-audit-cli-'));

let n = 0;
const test = (name, fn) => {
  try { fn(); console.log(`ok   ${name}`); n++; }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1; }
};

const git = (...args) => {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
};
const run = (...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
};

git('init', '-q');
git('config', 'user.name', 'Test');
git('config', 'user.email', 'test@example.com');

test('a missing README/LICENSE reports errors', () => {
  fs.writeFileSync(path.join(dir, 'a.js'), 'export const a = 1;\n');
  git('add', 'a.js');
  git('commit', '-qm', 'init');
  const r = run(dir);
  assert.equal(r.code, 1);
  assert.match(r.out, /missing-readme/);
  assert.match(r.out, /missing-license/);
});

test('completing essential files clears those errors', () => {
  fs.writeFileSync(path.join(dir, 'README.md'), '# T\n');
  fs.writeFileSync(path.join(dir, 'LICENSE'), 'MIT\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n');
  git('add', '-A');
  git('commit', '-qm', 'docs');
  const r = run(dir);
  assert.equal(r.code, 0, r.out);
});

test('tracked .env is flagged', () => {
  fs.writeFileSync(path.join(dir, '.env'), 'A=1\n');
  git('add', '.env');
  git('commit', '-qm', 'env');
  const r = run(dir);
  assert.equal(r.code, 1);
  assert.match(r.out, /secret-file/);
});

test('--json output is parseable', () => {
  const r = run(dir, '--json');
  const j = JSON.parse(r.out);
  assert.equal(j.ok, false);
  assert.ok(j.counts.error >= 1);
  assert.equal(j.branch, 'master');
  assert.equal(j.commits, 3);
});

test('bad package path is reported', () => {
  const git2Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-audit-pkg-'));
  const g = (...args) => spawnSync('git', args, { cwd: git2Dir, encoding: 'utf8' });
  g('init', '-q'); g('config', 'user.name', 'T'); g('config', 'user.email', 't@e.com');
  fs.writeFileSync(path.join(git2Dir, 'README.md'), '#\n');
  fs.writeFileSync(path.join(git2Dir, 'LICENSE'), 'MIT\n');
  fs.writeFileSync(path.join(git2Dir, '.gitignore'), '');
  fs.writeFileSync(path.join(git2Dir, 'package.json'), JSON.stringify({ main: './nope.js', license: 'MIT' }));
  g('add', '-A'); g('commit', '-qm', 'init');
  const r = run(git2Dir);
  assert.match(r.out, /bad-package-path/);
  fs.rmSync(git2Dir, { recursive: true, force: true });
});

test('--no-content skips secret scanning', () => {
  const r = run(dir, '--no-content');
  assert.equal(r.code, 1); // .env still flagged by path
  assert.doesNotMatch(r.out, /secret-in-content/);
});

test('--strict promotes warnings to failure', () => {
  const git2Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-audit-strict-'));
  const g = (...args) => spawnSync('git', args, { cwd: git2Dir, encoding: 'utf8' });
  g('init', '-q'); g('config', 'user.name', 'T'); g('config', 'user.email', 't@e.com');
  fs.writeFileSync(path.join(git2Dir, 'README.md'), '#\n');
  fs.writeFileSync(path.join(git2Dir, 'LICENSE'), 'MIT\n');
  // Deliberately NO .gitignore — this is the warning --strict should promote.
  g('add', '-A'); g('commit', '-qm', 'init');
  assert.equal(run(git2Dir).code, 0);
  assert.equal(run(git2Dir, '--strict').code, 1, 'missing-gitignore warning should fail --strict');
  fs.rmSync(git2Dir, { recursive: true, force: true });
});

test('non-git directory exits 2', () => {
  const r = run(os.tmpdir());
  assert.equal(r.code, 2);
  assert.match(r.err, /不是 git 仓库/);
});

test('--version and --help', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(run('--version').out.trim(), pkg.version);
  assert.equal(run('--help').code, 0);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`);
