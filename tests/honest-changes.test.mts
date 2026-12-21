// A second run must report that it changed nothing. A task with `changed_when: true` reports a change at every run, so the check cannot say "nothing
// changed". The commands below print whether they did something, and the task reads it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEBIAN_TASKS, DEBIAN_VARS, FINALIZE, get, records, strings, yamlOf } from './support.mts';

const tasks = records(yamlOf(FINALIZE));
const by = (text: RegExp) => tasks.find((task) => text.test(String(task.name))) ?? {};

test('the installs of the plugins and the registrations of graphify report a change only when they did one', () => {
  assert.equal(by(/install claude code plugins/i).changed_when, "'Successfully installed' in claude_plugin_install.stdout");
  assert.equal(by(/register graphify with claude/i).changed_when, "'already registered' not in graphify_claude.stdout");
  assert.equal(by(/register graphify with cursor/i).changed_when, "'already configured' not in graphify_cursor.stdout");
});

test('the Krew steps report a change only when they did one', () => {
  assert.equal(by(/update krew plugin list/i).changed_when, false, 'updating the index of Krew changes nothing on the host');
  assert.equal(by(/install krew plugins/i).changed_when, "'it is already installed' not in (krew_install.stdout ~ krew_install.stderr)");
  assert.equal(by(/install krew plugins/i).register, 'krew_install');
});

test('only the task that moves a marketplace to a new pin may always report a change', () => {
  const always = tasks.filter((task) => task.changed_when === true).map((task) => String(task.name));
  assert.deepEqual(always, ['Remove a Claude Code plugin marketplace whose pinned commit changed']);
});

test('each command of the debian role either has a creates path or says unchanged, and the task reads it', () => {
  const run = records(yamlOf(DEBIAN_TASKS)).find((task) => task.name === 'Run commands') ?? {};
  assert.equal(run.register, 'run_command');
  assert.match(String(run.changed_when), /'unchanged' not in run_command\.stdout/);
  assert.match(String(run.changed_when), /'skipped, since' not in run_command\.stdout/);
  for (const item of records(get(yamlOf(DEBIAN_VARS), 'commands')))
    assert.ok(item.creates || String(item.cmd).includes('unchanged'), `${item.cmd} reports a change at every run`);
  assert.ok(strings(records(get(yamlOf(DEBIAN_VARS), 'commands')).map((item) => String(item.cmd))).length >= 7);
});
