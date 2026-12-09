/** Hygiene rule tests. */
import assert from 'node:assert/strict';
import {
  checkEssentialFiles, checkTrackableFiles, checkSizes,
  checkSecretsInContent, checkPackagePaths, checkJsonValidity, audit, summarize,
} from '../lib/rules.js';

let n = 0;
const test = (name, fn) => {
  try { fn(); console.log(`ok   ${name}`); n++; }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1; }
};

const f = (path, extra = {}) => ({ path, size: 0, ...extra });

test('complete repo has no essential findings', () => {
  const files = [f('README.md'), f('LICENSE'), f('.gitignore')];
  assert.deepEqual(checkEssentialFiles(files), []);
});

test('flags missing README and LICENSE', () => {
  const findings = checkEssentialFiles([f('src/a.js')]);
  assert.ok(findings.some((x) => x.rule === 'missing-readme'));
  assert.ok(findings.some((x) => x.rule === 'missing-license'));
  assert.ok(findings.some((x) => x.rule === 'missing-gitignore'));
});

test('READ ME variants are accepted', () => {
  const findings = checkEssentialFiles([f('readme.txt'), f('license.txt')]);
  assert.ok(!findings.some((x) => x.rule === 'missing-readme' || x.rule === 'missing-license'));
});

test('flags tracked .env', () => {
  assert.ok(checkTrackableFiles([f('.env')]).some((x) => x.rule === 'secret-file'));
});

test('flags tracked credentials and keys', () => {
  assert.ok(checkTrackableFiles([f('config/credentials.json')]).some((x) => x.rule === 'secret-file'));
  assert.ok(checkTrackableFiles([f('certs/server.pem')]).some((x) => x.rule === 'secret-file'));
});

test('flags tracked node_modules', () => {
  assert.ok(checkTrackableFiles([f('node_modules/x/index.js')]).some((x) => x.rule === 'generated-file'));
});

test('flags tracked dist', () => {
  assert.ok(checkTrackableFiles([f('dist/bundle.js')]).some((x) => x.rule === 'generated-file'));
});

test('does not flag normal source', () => {
  assert.deepEqual(checkTrackableFiles([f('src/index.js'), f('README.md')]), []);
});

test('flags logs and backups as warnings', () => {
  const findings = checkTrackableFiles([f('app.log'), f('data.bak')]);
  assert.equal(findings.filter((x) => x.rule === 'temp-file').length, 2);
  assert.ok(findings.every((x) => x.severity === 'warning'));
});

test('flags oversized files', () => {
  const findings = checkSizes([f('big.mp4', { size: 8 * 1024 * 1024 })], { maxBytes: 5 * 1024 * 1024 });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].rule, 'large-file');
});

test('respects custom size threshold', () => {
  assert.equal(checkSizes([f('a', { size: 100 })], { maxBytes: 50 }).length, 1);
});

test('detects OpenAI-style key in content', () => {
  const findings = checkSecretsInContent([f('config.js', { content: 'const k = "sk-abcdefghijklmnopqrstuvwxyz";' })]);
  assert.ok(findings.some((x) => x.rule === 'secret-in-content' && /OpenAI/.test(x.message)));
});

test('detects GitHub token and private key block', () => {
  const files = [
    f('a.js', { content: 'token = "ghp_abcdefghijklmnopqrstuvwxyz1234567890"' }),
    f('notes.txt', { content: '-----BEGIN RSA PRIVATE KEY-----' }),
  ];
  const findings = checkSecretsInContent(files);
  assert.equal(findings.length, 2);
  assert.ok(findings.some((x) => /GitHub/.test(x.message)));
  assert.ok(findings.some((x) => /private key/i.test(x.message)));
});

test('does not scan binary content field', () => {
  assert.deepEqual(checkSecretsInContent([{ path: 'x.bin', content: null }]), []);
});

test('fake secrets in test fixtures are suppressed by default', () => {
  const files = [f('test/cli.test.mjs', { content: 'const k = "sk-abcdefghijklmnopqrstuvwxyz";' })];
  assert.deepEqual(checkSecretsInContent(files), []);
  assert.equal(checkSecretsInContent(files, { allowTestPaths: false }).length, 1);
});

test('package main path must exist', () => {
  const files = [
    f('package.json', { content: JSON.stringify({ main: './lib/index.js', license: 'MIT' }) }),
    f('lib/index.js'),
  ];
  assert.deepEqual(checkPackagePaths(files), []);
});

test('bad package main is reported', () => {
  const files = [f('package.json', { content: JSON.stringify({ main: './nope.js', license: 'MIT' }) })];
  assert.ok(checkPackagePaths(files).some((x) => x.rule === 'bad-package-path'));
});

test('exports subpaths are validated recursively', () => {
  const pkg = { exports: { '.': './a.js', './b': { import: './b.js' } }, license: 'MIT' };
  const good = [f('package.json', { content: JSON.stringify(pkg) }), f('a.js'), f('b.js')];
  assert.deepEqual(checkPackagePaths(good), []);
  const bad = [f('package.json', { content: JSON.stringify(pkg) }), f('a.js')];
  assert.ok(checkPackagePaths(bad).some((x) => /exports\.\.\/b/.test(x.message)));
});

test('bin paths are validated', () => {
  const pkg = { bin: { 'my-cli': './cli.js' }, license: 'MIT' };
  assert.deepEqual(checkPackagePaths([f('package.json', { content: JSON.stringify(pkg) }), f('cli.js')]), []);
  assert.equal(checkPackagePaths([f('package.json', { content: JSON.stringify(pkg) })]).length, 1);
});

test('missing license field is a warning', () => {
  const findings = checkPackagePaths([f('package.json', { content: '{}' })]);
  assert.ok(findings.some((x) => x.rule === 'missing-license-field' && x.severity === 'warning'));
});

test('invalid package.json is reported', () => {
  const findings = checkPackagePaths([f('package.json', { content: '{bad json' })]);
  assert.equal(findings[0].rule, 'invalid-package-json');
});

test('invalid JSON files are reported', () => {
  const findings = checkJsonValidity([f('config.json', { content: '{nope' }), f('ok.json', { content: '{"a":1}' })]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].path, 'config.json');
});

test('jsonc files are skipped', () => {
  assert.deepEqual(checkJsonValidity([f('notes.jsonc', { content: '{ /* c */ }' })]), []);
});

test('audit aggregates and sorts by severity', () => {
  const files = [f('.env'), f('big.bin', { size: 9 * 1024 * 1024 })];
  const findings = audit(files, { maxBytes: 1024 });
  assert.equal(findings[0].severity, 'error');
  assert.ok(findings.some((x) => x.rule === 'large-file'));
});

test('summarize counts severities', () => {
  const s = summarize([{ severity: 'error' }, { severity: 'warning' }, { severity: 'warning' }]);
  assert.deepEqual(s, { error: 1, warning: 2, info: 0 });
});

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`);
