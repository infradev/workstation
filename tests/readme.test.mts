// The README is the map of the repository: it names each folder and each list once, with its purpose, and it names nothing that is gone.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ANSIBLE, BASE_VARS, DEBIAN_VARS, keysOf, MACOS_VARS, README, ROOT, read, yamlOf } from './support.mts';

const readme = read(README);
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A name counts as one use when no letter, digit, underscore, dot or hyphen comes before it and no letter, digit, underscore or hyphen comes after it, so `.ansible-lint` is not a use of `ansible`.
const count = (text: string, needle: string): number =>
  (text.match(new RegExp(`(?<![\\w.-])${escapeRegExp(needle)}(?![\\w-])`, 'g')) ?? []).length;

// The fenced block that starts the section Layout.
// The section Lists, up to the next heading.
const lists = /## Lists\n([\s\S]*?)\n## /.exec(readme)?.[1] ?? '';
const layout = /## Layout\n+```[a-z]*\n([\s\S]*?)```/.exec(readme)?.[1] ?? '';

// A top-level entry that git tracks, and each folder of a role.
const topLevel = [
  ...new Set(
    execFileSync('git', ['-C', ROOT, 'ls-files'], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map((path) => path.split('/')[0] ?? ''),
  ),
];
const roles = readdirSync(join(ANSIBLE, 'roles')).map((name) => `roles/${name}/`);

// Keys that carry a value for the playbook and that nobody edits: the maps of a machine architecture and the plumbing of a download.
const PLUMBING = /_arch$|_target$|^(node_dir|node_links|command_env|commands|tenv_root|user_groups|pip)$/;
const listKeys = (path: string): string[] => keysOf(yamlOf(path)).filter((key) => !PLUMBING.test(key));

test('the layout names each tracked top-level entry and each role once', () => {
  assert.ok(layout.length > 0, 'the README has no fenced block under Layout');
  const wrong = [...topLevel, ...roles].filter((name) => count(layout, name) !== 1);
  assert.deepEqual(wrong, [], 'each of these is named zero times or more than once in the layout');
});

test('each list of the role variables is named once in the table of lists, in a code span', () => {
  assert.ok(lists.length > 0, 'the README has no section Lists');
  const keys = [BASE_VARS, DEBIAN_VARS, MACOS_VARS].flatMap(listKeys);
  const wrong = keys.filter((key) => (lists.match(new RegExp(`\`${key}(\\.[a-z_]+)?\``, 'g')) ?? []).length !== 1);
  assert.deepEqual(wrong, [], 'each of these keys is named zero times or more than once');
});

test('the APM file and its lock file are named once', () => {
  for (const name of ['files/apm.yml', 'files/apm.lock.yaml']) assert.equal(count(readme, name), 1, name);
});

test('the README holds none of the forbidden terms', () => {
  for (const gone of [
    'Dev Container',
    'devcontainer',
    'manual_skills',
    'cursor_mcp_servers',
    'cursor-agent plugin marketplace',
    'npx skills',
    'add-mcp',
  ])
    assert.equal(readme.includes(gone), false, gone);
});

test('the README is short', () => {
  // 145: the section of the steps that only a person can do is a table of the same rows as manual_steps.
  assert.ok(readme.split('\n').length <= 145, `${readme.split('\n').length} lines`);
});
