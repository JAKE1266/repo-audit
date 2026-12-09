/**
 * Repo hygiene rules — zero dependencies.
 *
 * Pure functions over a virtual file list, so the same rules work on a local
 * checkout, a tree from the GitHub API, or a test fixture. No git required.
 *
 * A "file" is { path, size?, mode?, content? }. Paths use forward slashes.
 */

/** Files that should never be committed. */
const SECRET_FILES = [
  /^\.env$/i,
  /^\.env\.[^/]+$/i,
  /\.pem$/i, /\.key$/i, /\.p12$/i, /\.pfx$/i,
  /(^|\/)id_rsa($|\.)/i,
  /(^|\/)credentials(\.json)?$/i,
  /(^|\/)service[_-]?account.*\.json$/i,
  /\.npmrc$/i, /\.pypirc$/i, /\.netrc$/i,
];

/** Build/dependency dirs that should be gitignored, not tracked. */
const GENERATED_DIRS = ['node_modules/', 'dist/', 'build/', '.next/', '__pycache__/', '.venv/', 'venv/', 'target/'];

/** Secret-looking value patterns, applied only to text content we are given. */
const SECRET_VALUES = [
  { name: 'OpenAI-style API key', re: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { name: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'Generic api_key assignment', re: /\b(?:api[_-]?key|secret|password|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{24,}["']/i },
];

/** Report that a repo ships neither README nor LICENSE. */
export function checkEssentialFiles(files) {
  const paths = new Set(files.map((f) => String(f.path).replace(/\\/g, '/')));
  const findings = [];
  if (![...paths].some((p) => /^readme(\.md|\.txt)?$/i.test(p))) {
    findings.push({ rule: 'missing-readme', severity: 'error', message: '缺少 README' });
  }
  if (![...paths].some((p) => /^license(\.md|\.txt)?$/i.test(p))) {
    findings.push({ rule: 'missing-license', severity: 'error', message: '缺少 LICENSE' });
  }
  if (!paths.has('.gitignore')) {
    findings.push({ rule: 'missing-gitignore', severity: 'warning', message: '缺少 .gitignore' });
  }
  return findings;
}

/** Flag tracked secret files and generated directories. */
export function checkTrackableFiles(files) {
  const findings = [];
  for (const f of files) {
    const p = String(f.path).replace(/\\/g, '/');
    if (SECRET_FILES.some((re) => re.test(p))) {
      findings.push({ rule: 'secret-file', severity: 'error', path: p, message: `疑似敏感文件被跟踪: ${p}` });
    }
    for (const dir of GENERATED_DIRS) {
      if (p.startsWith(dir) || p.includes('/' + dir)) {
        findings.push({ rule: 'generated-file', severity: 'error', path: p, message: `构建/依赖产物被跟踪: ${p} (应加入 .gitignore)` });
        break;
      }
    }
    if (/\.log$/i.test(p) || p.endsWith('.tmp') || p.endsWith('.bak')) {
      findings.push({ rule: 'temp-file', severity: 'warning', path: p, message: `临时/日志文件被跟踪: ${p}` });
    }
  }
  return findings;
}

/** Flag oversized files (default 5 MiB). */
export function checkSizes(files, { maxBytes = 5 * 1024 * 1024 } = {}) {
  const findings = [];
  for (const f of files) {
    const size = Number(f.size ?? 0);
    if (size > maxBytes) {
      const mb = (size / 1024 / 1024).toFixed(2);
      findings.push({
        rule: 'large-file', severity: 'warning', path: f.path,
        message: `大文件 ${mb} MiB: ${f.path} (考虑 Git LFS 或外链)`,
      });
    }
  }
  return findings;
}

/** Paths where fake secrets in test fixtures are expected. */
const TEST_PATH = /(^|\/)(test|tests|spec|__tests__)(\/|$)/i;

/** Scan provided file contents for secret-looking strings. */
export function checkSecretsInContent(files, { allowTestPaths = true } = {}) {
  const findings = [];
  for (const f of files) {
    if (typeof f.content !== 'string') continue;
    const p = String(f.path).replace(/\\/g, '/');
    // Fake keys in tests/docs are intentional; a pre-publish audit that flags
    // them is noise and trains people to ignore real findings.
    if (allowTestPaths && TEST_PATH.test(p)) continue;
    const seen = new Set();
    for (const { name, re } of SECRET_VALUES) {
      const m = re.exec(f.content);
      if (!m) continue;
      // One line can match both a specific pattern (GitHub token) and the
      // generic `token = "..."` rule. Their match ranges overlap; report once,
      // keeping the first (most specific) match, so an audit is not noisy.
      const start = m.index;
      const end = start + m[0].length;
      const overlaps = [...seen].some(([a, b]) => start < b && a < end);
      if (overlaps) continue;
      seen.add([start, end]);
      findings.push({
        rule: 'secret-in-content', severity: 'error', path: p,
        message: `${name} 出现在 ${p}: ${m[0].slice(0, 18)}…`,
      });
    }
  }
  return findings;
}

/** Validate package.json path declarations point at real files. */
export function checkPackagePaths(files, { allowTestPaths = false } = {}) {
  const findings = [];
  const pkgFile = files.find((f) => String(f.path).replace(/\\/g, '/') === 'package.json');
  if (!pkgFile || typeof pkgFile.content !== 'string') return findings;

  let pkg;
  try { pkg = JSON.parse(pkgFile.content); }
  catch (e) {
    return [{ rule: 'invalid-package-json', severity: 'error', path: 'package.json', message: `package.json 解析失败: ${e.message}` }];
  }
  const paths = new Set(files.map((f) => String(f.path).replace(/\\/g, '/').replace(/^\.\//, '')));
  const check = (label, value) => {
    if (!value || typeof value !== 'string' || !value.startsWith('.')) return;
    const p = value.replace(/^\.\//, '');
    if (!paths.has(p)) {
      findings.push({
        rule: 'bad-package-path', severity: 'error', path: 'package.json',
        message: `${label} 指向不存在的 ${value}`,
      });
    }
  };
  check('main', pkg.main);
  if (pkg.bin) {
    for (const [name, value] of Object.entries(pkg.bin)) check(`bin.${name}`, value);
  }
  if (pkg.exports && typeof pkg.exports === 'object') {
    const walk = (obj, prefix = 'exports') => {
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string') check(`${prefix}.${k}`, v);
        else if (v && typeof v === 'object') walk(v, `${prefix}.${k}`);
      }
    };
    walk(pkg.exports);
  }
  if (!pkg.license) {
    findings.push({ rule: 'missing-license-field', severity: 'warning', path: 'package.json', message: 'package.json 缺少 license 字段' });
  }
  if (allowTestPaths) {
    // Caller opts in to ignoring test fixtures that intentionally contain
    // fake secrets — nothing to do here, documented for symmetry.
  }
  return findings;
}

/** Check that common config files are parseable JSON. */
export function checkJsonValidity(files) {
  const findings = [];
  for (const f of files) {
    const p = String(f.path).replace(/\\/g, '/');
    if (!/\.json$/i.test(p) || typeof f.content !== 'string') continue;
    // .jsonc files are intentionally commented; skip if named so.
    if (/\.jsonc$/i.test(p)) continue;
    try { JSON.parse(f.content); }
    catch (e) {
      findings.push({ rule: 'invalid-json', severity: 'error', path: p, message: `${p} 不是合法 JSON: ${e.message.slice(0, 60)}` });
    }
  }
  return findings;
}

/** Run every rule and return a flat, sorted finding list. */
export function audit(files, opts = {}) {
  const findings = [
    ...checkEssentialFiles(files),
    ...checkTrackableFiles(files),
    ...checkSizes(files, opts),
    ...checkSecretsInContent(files, opts),
    ...checkPackagePaths(files, opts),
    ...checkJsonValidity(files),
  ];
  const order = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => (order[a.severity] - order[b.severity]) || String(a.path || '').localeCompare(String(b.path || '')));
  return findings;
}

/** Summarise findings by severity. */
export function summarize(findings) {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  return counts;
}
