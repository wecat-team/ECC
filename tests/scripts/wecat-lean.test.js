/**
 * Tests for scripts/wecat-lean.js
 *
 * Run with: node tests/scripts/wecat-lean.test.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { setHidden, setDescription, run } = require('../../scripts/wecat-lean');

function test(name, fn) {
  try {
    fn();
    console.log(`  \u2713 ${name}`);
    return true;
  } catch (err) {
    console.log(`  \u2717 ${name}`);
    console.log(`    Error: ${err.message}`);
    return false;
  }
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wecat-lean-'));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  for (const name of ['kept', 'extra', 'ecc-guide']) write(`skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: d\n---\n\nBody\n`);
  write('commands/go.md', '---\ndescription: d\n---\n\nBody\n');
  write('agents/a.md', '---\nname: a\ndescription: long\ntools: Read\n---\n\nBody\n');
  write('config/wecat-lean.json', JSON.stringify({
    keepSkills: ['kept', 'ecc-guide'], keepCommands: [], skillDescriptions: {}, agentDescriptions: { a: 'short $& text' }, topics: { Go: ['go'] }
  }));
  return { root, read: file => fs.readFileSync(path.join(root, file), 'utf8'), write };
}

function runTests() {
  console.log('\n=== Testing wecat-lean ===\n');
  const results = [
    test('setHidden adds the flag once and can take it back', () => {
      const text = '---\nname: x\n---\n\n---\nbody rule\n';
      const hidden = setHidden(text, true);
      assert.strictEqual(hidden, '---\nname: x\ndisable-model-invocation: true\n---\n\n---\nbody rule\n');
      assert.strictEqual(setHidden(hidden, true), hidden);
      assert.strictEqual(setHidden(hidden, false), text);
    }),
    test('setDescription leaves the body alone', () => {
      assert.strictEqual(setDescription('---\ndescription: a\n---\ndescription: b\n', 'c'), '---\ndescription: c\n---\ndescription: b\n');
    }),
    test('run hides what is not kept, indexes it, and is stable', () => {
      const { root, read } = fixture();
      try {
        assert.ok(run({ root, check: true }).changed.length > 0);
        assert.ok(!read('commands/go.md').includes('disable-model-invocation'), 'check must not write');
        run({ root });
        assert.ok(!read('skills/kept/SKILL.md').includes('disable-model-invocation'));
        assert.ok(read('skills/extra/SKILL.md').includes('disable-model-invocation: true'));
        assert.ok(read('commands/go.md').includes('disable-model-invocation: true'));
        assert.ok(read('agents/a.md').includes('description: short $& text\ntools: Read'));
        const index = read('skills/ecc-guide/references/muc-luc.md');
        assert.ok(index.includes('## Go\n\n`go`') && index.includes('`extra`') && !index.includes('`kept`'));
        assert.deepStrictEqual(run({ root, check: true }).changed, []);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    }),
    test('run rejects a kept name that no longer exists', () => {
      const { root } = fixture();
      try {
        fs.rmSync(path.join(root, 'skills', 'kept'), { recursive: true });
        assert.throws(() => run({ root }), /unknown skills: kept/);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    }),
    test('the committed files match config/wecat-lean.json', () => {
      assert.deepStrictEqual(run({ check: true }).changed, []);
    })
  ];
  const failed = results.filter(ok => !ok).length;
  console.log(`\nPassed: ${results.length - failed}\nFailed: ${failed}\n`);
  process.exit(failed ? 1 : 0);
}

runTests();
