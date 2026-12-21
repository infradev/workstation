// The marketplace and plugin installs use ignore_errors, because one failed plugin must not stop a run. A run that ended "ok" after 33 failed
// installs hid a real problem, so a task near the end lists what failed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FINALIZE, get, records, yamlOf } from './support.mts';

const tasks = records(yamlOf(FINALIZE));
const named = (text: RegExp) => tasks.findIndex((task) => text.test(String(task.name)));

test('the install of the plugins registers its results, and a task lists the failures just before the last task', () => {
  const add = named(/add the claude code plugin marketplaces/i);
  const install = named(/install claude code plugins/i);
  const summary = named(/claude code plugin steps that failed/i);
  assert.ok(add >= 0 && install > add && summary > install, 'order: marketplaces, plugins, then the summary');
  assert.equal(summary, tasks.length - 2, 'the summary is the task before the steps that only a person can do, so that a run ends with it');
  assert.equal(tasks[add]?.register, 'claude_marketplace_add');
  assert.equal(tasks[install]?.register, 'claude_plugin_install');
  const text = JSON.stringify(tasks[summary]);
  assert.match(text, /claude_marketplace_add\.results/);
  assert.match(text, /claude_plugin_install\.results/);
  assert.match(String(get(tasks[summary], 'ansible.builtin.debug', 'msg')), /ignore_errors/);
  assert.match(String(tasks[summary]?.when), /> 0$/, 'a run with no failure prints nothing');
});
