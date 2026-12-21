// The settings files that the playbook writes: the values live in the vars of the base role, and one task file merges them into the JSON file.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { ANSIBLE, BASE_VARS, FINALIZE, get, read, tempDir, yamlOf } from './support.mts';

const JSON_MERGE = join(ANSIBLE, 'roles/base/tasks/json_merge.yml');
const hasAnsible = spawnSync('ansible-playbook', ['--version']).status === 0;
// The CI job that installs Ansible sets REQUIRE_ANSIBLE=1, so that a missing Ansible fails there and is skipped elsewhere.
const skip = !hasAnsible && process.env.REQUIRE_ANSIBLE !== '1' ? 'ansible-playbook is not installed' : false;

const base = yamlOf(BASE_VARS);

test('the Claude settings turn the agent signature off and set the permission mode', () => {
  assert.equal(get(base, 'claude_user_settings', 'includeCoAuthoredBy'), false);
  assert.equal(get(base, 'claude_user_settings', 'permissions', 'defaultMode'), 'bypassPermissions');
  assert.equal(get(base, 'claude_statusline', 'type'), 'command');
});

test('the Cursor CLI settings turn the agent signature off for commits and pull requests', () => {
  assert.equal(get(base, 'cursor_cli_settings', 'attribution', 'attributeCommitsToAgent'), false);
  assert.equal(get(base, 'cursor_cli_settings', 'attribution', 'attributePRsToAgent'), false);
});

test('finalize.yml writes each settings file through json_merge.yml, with the values from the vars', () => {
  const finalize = read(FINALIZE);
  const includes = [...finalize.matchAll(/include_tasks: json_merge\.yml\n(?:\s+.*\n)*?\s+merge_file: "\{\{ local_home \}\}\/(\S+)"/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(includes.sort(), ['.claude/settings.json', '.claude/settings.json', '.cursor/cli-config.json']);
  for (const value of ['includeCoAuthoredBy', 'attributeCommitsToAgent', 'attributePRsToAgent', 'bypassPermissions']) {
    assert.ok(!finalize.includes(value), `finalize.yml holds ${value}, which belongs to the vars`);
  }
  assert.ok(!finalize.includes('ansible.builtin.replace'), 'finalize.yml edits a settings file by pattern');
});

// Runs json_merge.yml on a file. `existing` is the text of the file before, and undefined for no file.
const merge = (t: TestContext, existing: string | undefined, values: unknown) => {
  const dir = tempDir(t, 'json-merge-');
  const file = join(dir, 'settings.json');
  if (existing !== undefined) writeFileSync(file, existing);
  const play = join(dir, 'play.yml');
  writeFileSync(
    play,
    `- hosts: localhost
  connection: local
  gather_facts: false
  tasks:
    - ansible.builtin.include_tasks: ${JSON_MERGE}
      vars:
        merge_file: ${file}
        merge_values: ${JSON.stringify(values)}
`,
  );
  const run = (): { status: number | null; changed: number } => {
    const result = spawnSync('ansible-playbook', ['-i', 'localhost,', play], { cwd: dir, encoding: 'utf8' });
    return { status: result.status, changed: Number(/changed=(\d+)/.exec(result.stdout)?.[1] ?? NaN) };
  };
  const content = (): unknown => JSON.parse(readFileSync(file, 'utf8'));
  return { file, run, content, mode: () => (statSync(file).mode & 0o777).toString(8) };
};

test('a missing file is created with the values, mode 0600', { skip }, (t) => {
  const settings = merge(t, undefined, { includeCoAuthoredBy: false, model: 'opusplan' });
  assert.equal(settings.run().status, 0);
  assert.deepEqual(settings.content(), { includeCoAuthoredBy: false, model: 'opusplan' });
  assert.equal(settings.mode(), '600');
});

test('an empty object and an empty file take the values', { skip }, (t) => {
  for (const before of ['{}', '', '  \n']) {
    const settings = merge(t, before, { a: false });
    assert.equal(settings.run().status, 0, `before: ${JSON.stringify(before)}`);
    assert.deepEqual(settings.content(), { a: false });
  }
});

test('a flag that is true turns false, and the other keys stay', { skip }, (t) => {
  const settings = merge(t, '{"includeCoAuthoredBy": true, "foo": 1}', { includeCoAuthoredBy: false });
  assert.equal(settings.run().status, 0);
  assert.deepEqual(settings.content(), { includeCoAuthoredBy: false, foo: 1 });
});

test('a nested mapping merges key by key', { skip }, (t) => {
  const settings = merge(t, '{"attribution": {"attributeCommitsToAgent": true, "other": 1}, "x": 2}', {
    attribution: { attributeCommitsToAgent: false, attributePRsToAgent: false },
  });
  assert.equal(settings.run().status, 0);
  assert.deepEqual(settings.content(), { attribution: { attributeCommitsToAgent: false, other: 1, attributePRsToAgent: false }, x: 2 });
});

test('a second run changes nothing', { skip }, (t) => {
  const settings = merge(t, '{"foo": 1}', { includeCoAuthoredBy: false });
  assert.ok(settings.run().changed > 0);
  assert.equal(settings.run().changed, 0);
});

test('a file that already holds the values keeps its text', { skip }, (t) => {
  const text = '{"includeCoAuthoredBy":false,   "foo": 1}';
  const settings = merge(t, text, { includeCoAuthoredBy: false });
  assert.equal(settings.run().changed, 0);
  assert.equal(readFileSync(settings.file, 'utf8'), text);
});

test('a file that is not JSON stops the merge and is not overwritten', { skip }, (t) => {
  const settings = merge(t, 'not json', { a: 1 });
  assert.notEqual(settings.run().status, 0);
  assert.ok(existsSync(settings.file));
  assert.equal(readFileSync(settings.file, 'utf8'), 'not json');
});
