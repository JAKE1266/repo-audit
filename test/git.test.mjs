/** Git adapter tests against a real temporary git repository. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readRepo, repoInfo } from '../lib/git.js';

let n = 0;
const test = (name, fn) => {
  try { fn(); console.log(`ok   ${name}`); n++; }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1; }
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-audit-git-'));
const git = (...args) => {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

git('init', '-q');
git('config', 'user.name', 'Test');
git('config', 'user.email', 'test@example.com');
fs.writeFileSync(path.join(dir, 'README.md'), '# Test\n');
fs.writeFileSync(path.join(dir, 'LICENSE'), 'MIT\n');
fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n');
fs.mkdirSync(path.join(dir, 'src'));
fs.writeFileSync(path.join(dir, 'src/a.js'), 'export const a = 1;\n');
git('add', 'README.md', 'LICENSE', '.gitignore', 'src/a.js');
git('commit', '-qm', 'init');
fs.writeFileSync(path.join(dir, 'untracked.txt'), 'not committed\n');

test('readRepo lists only tracked files', () => {
  const files = readRepo(dir);
  const paths = files.map((f) => f.path);
  assert.ok(paths.includes('README.md'));
  assert.ok(paths.includes('src/a.js'));
  assert.ok(!paths.includes('untracked.txt'));
});

test('readRepo reports real sizes', () => {
  const files = readRepo(dir);
  assert.ok(files.find((f) => f.path === 'README.md').size > 0);
});

test('readRepo loads content for text files', () => {
  const files = readRepo(dir);
  assert.match(files.find((f) => f.path === 'README.md').content, /# Test/);
});

test('readRepo does not load content for unknown binary', () => {
  const files = readRepo(dir);
  assert.equal(files.find((f) => f.path === 'LICENSE').content, undefined);
});

test('repoInfo reports branch and commit count', () => {
  const info = repoInfo(dir);
  assert.equal(info.commits, 1);
  assert.ok(info.branch);
});

test('repoInfo reports no remote', () => {
  assert.equal(repoInfo(dir).remote, null);
});

test('new tracked file appears after add', () => {
  fs.writeFileSync(path.join(dir, 'new.txt'), 'new\n');
  git('add', 'new.txt');
  const paths = readRepo(dir, { includeContent: false }).map((f) => f.path);
  assert.ok(paths.includes('new.txt'));
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`);
