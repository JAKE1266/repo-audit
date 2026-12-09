/**
 * Local git adapter — turn a checkout into the virtual file list that
 * lib/rules.js expects. Zero dependencies: shells out to `git`.
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

/** Run git in `cwd`, returning stdout. */
function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/**
 * List TRACKED files with sizes, plus content for the small text files the
 * rules need to inspect. Untracked files are intentionally excluded — this is
 * a pre-publish audit of what would actually be committed.
 */
export function readRepo(repoDir, { includeContent = true, maxContentBytes = 2 * 1024 * 1024 } = {}) {
  const abs = path.resolve(repoDir);
  // -z keeps paths with spaces/newlines intact.
  const out = git(abs, 'ls-files', '-z');
  const paths = out.split('\0').filter(Boolean);

  const files = paths.map((p) => {
    let size = 0;
    try { size = fs.statSync(path.join(abs, p)).size; } catch { /* deleted in worktree */ }
    return { path: p.replace(/\\/g, '/'), size };
  });

  if (includeContent) {
    const wanted = new Set([
      'package.json', 'package-lock.json', 'pnpm-lock.yaml',
    ]);
    // Also scan small source/config files for inline secrets.
    const TEXT = /\.(js|mjs|cjs|ts|tsx|jsx|json|jsonc|ya?ml|toml|ini|cfg|conf|env|py|sh|ps1|md|txt|html|xml)$/i;
    for (const f of files) {
      const base = path.basename(f.path);
      if (!wanted.has(base) && !TEXT.test(f.path)) continue;
      if (f.size > maxContentBytes) continue;
      try {
        f.content = fs.readFileSync(path.join(abs, f.path), 'utf8');
      } catch { /* unreadable */ }
    }
  }
  return files;
}

/** Basic repo info: branch, whether it has a remote, commit count. */
export function repoInfo(repoDir) {
  const abs = path.resolve(repoDir);
  let branch = '(unknown)';
  let commits = 0;
  let remote = null;
  try { branch = git(abs, 'branch', '--show-current').trim() || '(detached)'; } catch {}
  try { commits = Number(git(abs, 'rev-list', '--count', 'HEAD').trim()); } catch {}
  try { remote = git(abs, 'remote', 'get-url', 'origin').trim(); } catch {}
  return { branch, commits, remote: remote || null };
}
