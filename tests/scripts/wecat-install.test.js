/**
 * Tests for scripts/wecat-install.sh, run against stub CLIs in a temporary HOME.
 *
 * Run with: node tests/scripts/wecat-install.test.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'wecat-install.sh');

// One stub plays claude, codex, npm and git: it logs the call and keeps just enough state.
const STUB = `#!${process.execPath}
const fs = require('fs'), path = require('path');
const name = path.basename(process.argv[1]), args = process.argv.slice(2), line = args.join(' '), home = process.env.HOME;
fs.appendFileSync(path.join(home, 'calls.log'), name + ' ' + line + '\\n');
const write = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const plugins = path.join(home, '.claude/plugins'), known = path.join(plugins, 'known_marketplaces.json');
const cache = path.join(plugins, 'cache/ecc'), toml = path.join(home, '.codex/config.toml');
if (name === 'git') process.exit(line.endsWith('refs/heads/missing') ? 2 : 0);
if (name === 'npm') { if (process.env.NPM_FAIL) process.exit(1); write('node_modules/js-yaml/package.json', '{}'); }
if (name === 'claude') {
  if (line === 'plugin marketplace list' && fs.existsSync(known)) console.log('  \\u276f ecc\\n    Source: GitHub (' + JSON.parse(fs.readFileSync(known)).ecc.source.repo + ')');
  if (line.startsWith('plugin marketplace add')) { const [repo, ref] = args[3].split('@'); write(known, JSON.stringify({ ecc: { source: { source: 'github', repo, ref } } })); }
  if (line === 'plugin marketplace remove ecc') fs.rmSync(known);
  if (line.startsWith('plugin uninstall')) fs.rmSync(cache, { recursive: true, force: true });
  if (line.startsWith('plugin install')) {
    write(path.join(cache, 'package.json'), '{"dependencies":{"js-yaml":"4.3.2"}}');
    write(path.join(cache, 'package-lock.json'), '{}');
    write(path.join(plugins, 'installed_plugins.json'), JSON.stringify({ plugins: { 'ecc@ecc': [{ scope: 'user', installPath: cache }] } }));
  }
}
if (name === 'codex') {
  if (line === 'plugin marketplace list' && fs.existsSync(toml)) console.log('ecc  /somewhere');
  if (line.startsWith('plugin marketplace add')) write(toml, '[marketplaces.ecc]\\nsource = "https://github.com/' + args[3] + '.git"\\nref = "' + args[5] + '"\\n');
  if (line === 'plugin marketplace remove ecc') fs.rmSync(toml);
}
`;

function withHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wecat-install-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  for (const name of ['claude', 'codex', 'npm', 'git']) fs.writeFileSync(path.join(bin, name), STUB, { mode: 0o755 });
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  const file = name => path.join(home, name);
  const read = name => fs.readFileSync(file(name), 'utf8');
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), text);
  };
  const run = (args = [], env = {}) => {
    fs.rmSync(file('calls.log'), { force: true });
    const result = spawnSync('bash', [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, ...env }
    });
    return { ...result, calls: fs.existsSync(file('calls.log')) ? read('calls.log') : '' };
  };
  const refs = () => ({
    claude: JSON.parse(read('.claude/plugins/known_marketplaces.json')).ecc.source.ref,
    settings: JSON.parse(read('.claude/settings.json')).extraKnownMarketplaces.ecc.source.ref,
    codex: read('.codex/config.toml').match(/ref = "(.*)"/)[1]
  });
  write('.claude/settings.json', '{"env":{"KEEP":"1"}}');
  try {
    fn({ run, read, write, refs });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

function test(name, fn) {
  try {
    withHome(fn);
    console.log(`  \u2713 ${name}`);
    return true;
  } catch (err) {
    console.log(`  \u2717 ${name}`);
    console.log(`    Error: ${err.message}`);
    return false;
  }
}

const ok = result => assert.strictEqual(result.status, 0, result.stderr);

function runTests() {
  console.log('\n=== Testing wecat-install.sh ===\n');
  if (process.platform === 'win32') {
    console.log('  - skipped on Windows (bash script)\n\nPassed: 0\nFailed: 0\n');
    return;
  }
  const results = [
    test('a new machine gets vi-lean, hook packages and the language rule', ({ run, read, refs }) => {
      ok(run());
      assert.deepStrictEqual(refs(), { claude: 'vi-lean', settings: 'vi-lean', codex: 'vi-lean' });
      assert.ok(fs.existsSync(path.join(JSON.parse(read('.claude/plugins/installed_plugins.json')).plugins['ecc@ecc'][0].installPath, 'node_modules/js-yaml')));
      assert.ok(read('.claude/CLAUDE.md').includes('wecat-ecc:vi-rule:begin') && read('.codex/AGENTS.md').includes('wecat-ecc:vi-rule:begin'));
      assert.strictEqual(JSON.parse(read('.claude/settings.json')).env.KEEP, '1');
    }),
    test('--update keeps each tool on its own branch and reinstalls hook packages', ({ run, refs }) => {
      ok(run(['--claude-only']));
      ok(run(['--codex-only'], { ECC_REF: 'vi' }));
      const update = run(['--update']);
      ok(update);
      assert.deepStrictEqual(refs(), { claude: 'vi-lean', settings: 'vi-lean', codex: 'vi' });
      assert.ok(update.calls.includes('claude plugin marketplace update ecc') && update.calls.includes('npm ci --omit=dev --ignore-scripts'));
      assert.ok(!update.calls.includes('marketplace remove'));
    }),
    test('ECC_REF switches branches', ({ run, refs }) => {
      ok(run([], { ECC_REF: 'vi' }));
      ok(run(['--update'], { ECC_REF: 'vi-lean' }));
      assert.deepStrictEqual(refs(), { claude: 'vi-lean', settings: 'vi-lean', codex: 'vi-lean' });
    }),
    test('a branch that does not exist leaves the install alone', ({ run, refs }) => {
      ok(run());
      const result = run([], { ECC_REF: 'missing' });
      assert.notStrictEqual(result.status, 0);
      assert.ok(!result.calls.includes('uninstall') && !result.calls.includes('remove'));
      assert.strictEqual(refs().claude, 'vi-lean');
    }),
    test('a marketplace without a ref stays on the fork default branch', ({ run, write, refs }) => {
      write('.claude/plugins/known_marketplaces.json', JSON.stringify({ ecc: { source: { source: 'github', repo: 'wecat-team/ECC' } } }));
      ok(run(['--claude-only']));
      write('.codex/config.toml', '[marketplaces.ecc]\nref = "vi"\n');
      assert.strictEqual(refs().settings, 'vi');
    }),
    test('an install from another source is replaced', ({ run, write, refs }) => {
      write('.claude/plugins/known_marketplaces.json', JSON.stringify({ ecc: { source: { source: 'github', repo: 'affaan-m/ECC', ref: 'main' } } }));
      write('.codex/config.toml', '[marketplaces.ecc]\nsource = "https://github.com/affaan-m/ECC.git"\nref = "main"\n');
      ok(run());
      assert.deepStrictEqual(refs(), { claude: 'vi-lean', settings: 'vi-lean', codex: 'vi-lean' });
    }),
    test('an edited language rule and the rest of CLAUDE.md are not touched', ({ run, read, write }) => {
      const mine = '<!-- wecat-ecc:vi-rule:begin -->\nmy wording\n<!-- wecat-ecc:vi-rule:end -->\n\n# Mine\n';
      write('.claude/CLAUDE.md', mine);
      write('.codex/AGENTS.md', '# Only mine\n');
      ok(run());
      ok(run(['--update']));
      assert.strictEqual(read('.claude/CLAUDE.md'), mine);
      assert.ok(read('.codex/AGENTS.md').startsWith('# Only mine\n\n<!-- wecat-ecc:vi-rule:begin -->'));
      assert.strictEqual(read('.codex/AGENTS.md').split('vi-rule:begin').length, 2);
    }),
    test('packages already in place are not reinstalled, and an npm failure only warns', ({ run }) => {
      const failed = run(['--claude-only'], { NPM_FAIL: '1' });
      ok(failed);
      assert.ok(failed.stderr.includes('npm ci --omit=dev --ignore-scripts'));
      assert.ok(run(['--claude-only']).calls.includes('npm ci'), 'the next run retries');
      const again = run(['--claude-only']);
      ok(again);
      assert.ok(!again.calls.includes('npm ci'));
    })
  ];
  const failed = results.filter(passed => !passed).length;
  console.log(`\nPassed: ${results.length - failed}\nFailed: ${failed}\n`);
  process.exit(failed ? 1 : 0);
}

runTests();
