// The steps that only a person can do: each needs an account login or a secret. One list in the vars, a section and a table in the README,
// and a reminder at the end of a run. The three must say the same.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASE_VARS, FINALIZE, get, README, read, records, section, yamlOf } from './support.mts';

const steps = records(get(yamlOf(BASE_VARS), 'manual_steps'));
const readme = read(README);
const manual = section(readme, /## Steps that only a person can do[\s\S]*?(?=\n## )/);

test('the list names each step, for the systems where it applies', () => {
  assert.ok(steps.length > 0);
  for (const step of steps) {
    assert.match(String(step.os_family), /^(Debian|Darwin)$/, `${step.name}: os_family`);
    for (const key of ['name', 'command', 'check']) assert.ok(String(step[key] ?? '').length > 0, `${step.name}: ${key}`);
  }
  const by = (family: string) => steps.filter((step) => step.os_family === family).map((step) => step.name);
  assert.deepEqual(by('Debian'), ['Tailscale login', 'GitHub login', 'RustDesk permanent password', 'RustDesk direct IP access']);
  assert.deepEqual(by('Darwin'), ['Tailscale login', 'GitHub login', 'RustDesk permissions and password']);
});

test('the README has a section for them, and the table names each step with its command and its check', () => {
  assert.ok(manual.length > 0, 'the README has no section "Steps that only a person can do"');
  for (const step of steps) {
    const row = manual
      .split('\n')
      .find((line) => line.startsWith('|') && line.includes(String(step.name)) && line.includes(String(step.os_family)));
    assert.ok(row, `the table has no row for ${step.name} on ${step.os_family}`);
    assert.ok(row.includes(String(step.command)), `${step.name}: the row must hold the command`);
    assert.ok(row.includes(String(step.check)), `${step.name}: the row must hold the check`);
  }
});

test('a task at the end of a run prints the steps of the system', () => {
  const tasks = records(yamlOf(FINALIZE));
  const index = tasks.findIndex((task) => /steps that only a person can do/i.test(String(task.name)));
  assert.ok(index >= 0, 'finalize.yml has no task that prints the steps');
  assert.equal(index, tasks.length - 1, 'the reminder is the last task, so that it is the last thing that a run prints');
  const msg = String(get(tasks[index], 'ansible.builtin.debug', 'msg'));
  assert.match(msg, /manual_steps/);
  assert.match(msg, /os_family/);
});
