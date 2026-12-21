// An installer that ran by hand (the install script of Tailscale, the package of Chrome) leaves a one-line `<name>.list` file. The role adds the
// same repository as `<name>.sources` with the key of its own, and apt stops with "Conflicting values set for option Signed-By".
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEBIAN_TASKS, get, records, yamlOf } from './support.mts';

const tasks = records(yamlOf(DEBIAN_TASKS));
const named = (text: RegExp) => tasks.findIndex((task) => text.test(String(task.name)));

test('the one-line source file of each repository of the role is removed before the role adds the repository', () => {
  const remove = named(/one-line source files/i);
  const add = named(/add apt repositories/i);
  assert.ok(remove >= 0 && add >= 0, 'a task is missing');
  assert.ok(remove < add, 'the files go before the repositories are added');
  // After a run that stopped on the conflict, the repositories are already added: every task that reads the sources fails until the file is gone.
  for (const reader of [/installed packages/i, /update all packages/i, /update apt cache/i])
    assert.ok(remove < named(reader), `the files go before the task that matches ${reader}, which reads the sources`);
  const task = tasks[remove] ?? {};
  assert.equal(get(task, 'ansible.builtin.file', 'path'), '/etc/apt/sources.list.d/{{ item }}.list');
  assert.equal(get(task, 'ansible.builtin.file', 'state'), 'absent');
  assert.equal(task.loop, "{{ repositories | map(attribute='name') | list }}");
  assert.equal(task.become, true);
});
