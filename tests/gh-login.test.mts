// The gh extension nektos/gh-act needs a GitHub login. A host that has none gets a message and the rest of the run, not a failed run.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FINALIZE, get, records, VERIFY_PROVISION, yamlOf } from './support.mts';

const tasks = records(yamlOf(FINALIZE));
const named = (text: RegExp) => tasks.findIndex((task) => text.test(String(task.name)));

test('the gh act extension is installed only after a check of the GitHub login, and a host with no login gets a message', () => {
  const check = named(/check the github login/i);
  const install = named(/install gh act extension/i);
  const say = named(/github login is missing/i);
  assert.ok(check >= 0 && install > check && say > check, 'order: the check, then the install and the message');
  assert.equal(get(tasks[check], 'ansible.builtin.command'), 'gh auth status');
  assert.equal(tasks[check]?.failed_when, false);
  assert.match(String(tasks[install]?.when), /gh_auth\.rc == 0/);
  assert.match(String(tasks[say]?.when), /gh_auth\.rc != 0/);
  assert.match(String(get(tasks[say], 'ansible.builtin.debug', 'msg')), /gh auth login/);
});

test('verify-provision runs the version commands outside any repository', () => {
  // A repository that pins packageManager makes pnpm switch to that version, so pnpm --version inside this repository never reports the pin of the playbook.
  assert.match(readFileSync(VERIFY_PROVISION, 'utf8'), /spawnSync\(command, args, \{ cwd: home,/);
});
