// The first task of the debian role upgrades every package. Ansible must stay out of it: when ansible-core is replaced while the play runs, the
// next task imports a new file against a module that the play loaded before, and fails (cannot import name VaultDecryptionContext).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEBIAN_TASKS, get, records, yamlOf } from './support.mts';

const tasks = records(yamlOf(DEBIAN_TASKS));
const named = (text: RegExp) => tasks.findIndex((task) => text.test(String(task.name)));

test('the packages of Ansible are held during the upgrade of all packages, and released after it', () => {
  const facts = named(/installed packages/i);
  const hold = named(/hold the packages of ansible/i);
  const upgrade = named(/update all packages/i);
  const release = named(/let the packages of ansible upgrade/i);
  assert.ok(facts >= 0 && hold >= 0 && upgrade >= 0 && release >= 0, 'a task is missing');
  assert.ok(facts < hold && hold < upgrade && upgrade < release, 'order: facts, hold, upgrade, release');
  assert.equal(get(tasks[facts], 'ansible.builtin.package_facts', 'manager'), 'apt');
  assert.deepEqual(tasks[hold]?.loop, ['ansible', 'ansible-core']);
  assert.equal(get(tasks[hold], 'ansible.builtin.dpkg_selections', 'selection'), 'hold');
  assert.match(String(tasks[hold]?.when), /item in ansible_facts\.packages/, 'a host with Ansible from pip has no such package');
  assert.equal(get(tasks[release], 'ansible.builtin.dpkg_selections', 'selection'), 'install');
  assert.match(
    String(tasks[release]?.loop),
    /selectattr\('before', 'ne', 'hold'\)/,
    'release only what this run held: the hold itself reports no change',
  );
});
