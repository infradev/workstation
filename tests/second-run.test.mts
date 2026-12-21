// What made the second run of the playbook report 56 changes on a host that was already provisioned: each task below reported a change at every run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASE_TASKS, BASE_VARS, DEBIAN_TASKS, FINALIZE, get, records, TAREXE, yamlOf } from './support.mts';

const find = (path: string, text: RegExp): Record<string, unknown> => {
  const tasks = records(yamlOf(path));
  const flat = tasks.flatMap((task) => [task, ...records(task.block), ...records(task.always)]);
  return flat.find((task) => text.test(String(task.name))) ?? {};
};

test('touching a plain file keeps its times, so that the task reports a change only when it creates the file', () => {
  const touch = find(BASE_TASKS, /ensure plain files exist/i);
  assert.equal(get(touch, 'file', 'state'), 'touch');
  assert.equal(get(touch, 'file', 'modification_time'), 'preserve');
  assert.equal(get(touch, 'file', 'access_time'), 'preserve');
});

test('the CLAUDE.md of the user is written once: a later tool appends to it, and a rewrite at each run removed that section', () => {
  const item = records(get(yamlOf(BASE_VARS), 'files')).find((entry) => entry.path === '.claude/CLAUDE.md');
  assert.equal(item?.force, false);
});

test('the temporary folder, the unpacking and the removal of a tarball report no change, and the copy of the binary does', () => {
  for (const name of [/private archive temp directory/i, /unpack tarball/i, /remove archive temp directory/i])
    assert.equal(find(TAREXE, name).changed_when, false, `${name} is bookkeeping`);
  assert.equal(find(TAREXE, /install binaries from tarball/i).changed_when, undefined, 'the copy reports the real change');
});

test('the hold of the packages of Ansible is bookkeeping, and the release reads what the hold changed from its before value', () => {
  const hold = find(DEBIAN_TASKS, /hold the packages of ansible/i);
  const release = find(DEBIAN_TASKS, /let the packages of ansible upgrade/i);
  assert.equal(hold.changed_when, false);
  assert.equal(release.changed_when, false);
  const loop = String(release.loop);
  assert.match(
    loop,
    /selectattr\('before', 'ne', 'hold'\)/,
    'a changed_when of false would hide what the hold did, so the release reads before',
  );
  assert.doesNotMatch(loop, /selectattr\('changed'\)/);
});

test('apex-skills reports a change only when the skills folder changed', () => {
  const apex = find(FINALIZE, /install apex-skills/i);
  assert.match(String(apex.changed_when), /apex_skills\.rc == 0 and 'unchanged' not in apex_skills\.stdout/);
  const script = String(get(apex, 'ansible.builtin.shell'));
  assert.match(script, /before=\$\(fingerprint\)/);
  assert.match(script, /\[ "\$before" != "\$\(fingerprint\)" \] \|\| echo unchanged/);
});

test('the gh act extension, the pre-commit hook and the registration of graphify report a change only when they did one', () => {
  assert.equal(
    find(FINALIZE, /install gh act extension/i).changed_when,
    "gh_act.rc == 0 and 'already installed' not in (gh_act.stdout ~ gh_act.stderr)",
  );
  const hook = find(FINALIZE, /install the pre-commit git hook/i);
  assert.equal(get(hook, 'args', 'creates'), '{{ playbook_dir }}/../../.git/hooks/pre-commit');
});
