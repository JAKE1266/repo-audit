#!/usr/bin/env node
/**
 * repo-audit — 零依赖的发布前仓库体检工具。
 *
 * Reads the TRACKED files of a git checkout (no third-party deps) and checks
 * the things that bite right before a release: missing README/LICENSE, tracked
 * secrets or build output, oversized files, broken package.json paths, invalid
 * JSON, and secret-looking strings in source.
 */
import path from 'node:path';
import fs from 'node:fs';
import { readRepo, repoInfo } from './lib/git.js';
import { audit, summarize } from './lib/rules.js';

const VERSION = '0.1.0';

const HELP = `repo-audit ${VERSION} — 零依赖的发布前仓库体检

用法:
  repo-audit [目录] [选项]

选项:
      --json              JSON 输出
      --quiet             只输出 error/warning
      --max-size <MB>     大文件阈值(默认 5 MiB)
      --no-content        不扫描文件内容中的密钥(更快)
      --strict            warning 也导致退出 1
      --version / -h      版本 / 帮助

检查项:
  ✓ README / LICENSE / .gitignore 齐备
  ✓ 不跟踪 .env / 密钥 / node_modules / dist 等
  ✓ 大文件提示
  ✓ package.json 的 main / bin / exports 路径真实存在
  ✓ JSON 文件可解析
  ✓ 源码里无明文密钥

退出码: 0 通过 / 1 有问题 / 2 用法错误
`;

class UsageError extends Error {}

function parseArgs(argv) {
  const opts = { json: false, quiet: false, strict: false, noContent: false, maxBytes: 5 * 1024 * 1024, help: false, version: false };
  let dir = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '-v' || a === '--version') opts.version = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--quiet') opts.quiet = true;
    else if (a === '--strict') opts.strict = true;
    else if (a === '--no-content') opts.noContent = true;
    else if (a === '--max-size') {
      const mb = Number(argv[++i]);
      if (!Number.isFinite(mb) || mb <= 0) throw new UsageError('--max-size 需要正数(MB)');
      opts.maxBytes = mb * 1024 * 1024;
    } else if (a.startsWith('-')) throw new UsageError(`未知选项: ${a}`);
    else dir = a;
  }
  return { opts, dir };
}

async function main() {
  let parsed;
  try { parsed = parseArgs(process.argv.slice(2)); }
  catch (e) {
    if (e instanceof UsageError) { console.error(`错误: ${e.message}\n\n${HELP}`); process.exitCode = 2; return; }
    throw e;
  }
  const { opts, dir } = parsed;
  if (opts.version) { console.log(VERSION); return; }
  if (opts.help) { console.log(HELP); return; }

  const abs = path.resolve(dir);
  if (!fs.existsSync(path.join(abs, '.git'))) {
    console.error(`错误: ${dir} 不是 git 仓库(找不到 .git)`);
    process.exitCode = 2;
    return;
  }

  let files;
  try { files = readRepo(abs, { includeContent: !opts.noContent }); }
  catch (e) { console.error(`读取仓库失败: ${e.message}`); process.exitCode = 2; return; }

  const info = repoInfo(abs);
  const findings = audit(files, { maxBytes: opts.maxBytes });
  const counts = summarize(findings);
  const ok = counts.error === 0 && (!opts.strict || counts.warning === 0);

  if (opts.json) {
    console.log(JSON.stringify({
      ok, repo: abs, branch: info.branch, commits: info.commits,
      remote: info.remote, filesTracked: files.length, counts, findings,
    }, null, 2));
  } else {
    const shown = opts.quiet ? findings.filter((f) => f.severity !== 'info') : findings;
    const mark = { error: '✗', warning: '!', info: 'i' };
    for (const f of shown) {
      console.log(`${mark[f.severity]} [${f.rule}] ${f.path || '(仓库)'}`);
      console.log(`   ${f.message}`);
    }
    if (!opts.quiet || findings.length) {
      console.log(`\n${abs.split(/[\\/]/).pop()}: ${files.length} 个跟踪文件,` +
        `分支 ${info.branch}, ${info.commits} 次提交, remote ${info.remote || '无'}`);
      console.log(`${counts.error} 个错误, ${counts.warning} 个警告, ${counts.info} 条提示`);
    }
  }
  process.exitCode = ok ? 0 : 1;
}

await main();
