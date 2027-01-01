// The inotify limits for an editor and agents that watch files: the sysctl file, and a load of it only when a live value differs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEBIAN_TASKS, get, INOTIFY_CONF, INOTIFY_TASKS, read, records, yamlOf } from './support.mts';

const tasks = records(yamlOf(INOTIFY_TASKS));
const task = (text: RegExp) => tasks.find((item) => text.test(String(item.name))) ?? {};
const LIMITS = ['fs.inotify.max_user_watches = 524288', 'fs.inotify.max_user_instances = 1024'];

test('the debian role imports the tasks for every host, after the tasks of IPv4 forwarding', () => {
  const main = records(yamlOf(DEBIAN_TASKS));
  const forward = main.findIndex((item) => item['ansible.builtin.import_tasks'] === 'ip_forward.yml');
  const at = main.findIndex((item) => item['ansible.builtin.import_tasks'] === 'inotify.yml');
  assert.ok(forward >= 0 && at === forward + 1, 'the import must come right after the import of ip_forward.yml');
  assert.equal(main[at]?.tags, undefined);
  assert.equal(main[at]?.when, undefined);
});

test('every task runs as root', () => {
  assert.ok(tasks.length > 0);
  for (const item of tasks) assert.equal(item.become, true, String(item.name));
});

// A host that has the hand-made file of the same two lines reports it as ok, so the file holds nothing else.
test('the sysctl file holds the two limits and nothing else, and is written as root with mode 0644', () => {
  assert.equal(read(INOTIFY_CONF), `${LIMITS.join('\n')}\n`);
  const copy = get(task(/write the sysctl file/i), 'ansible.builtin.copy');
  assert.equal(get(copy, 'src'), '60-inotify.conf');
  assert.equal(get(copy, 'dest'), '/etc/sysctl.d/60-inotify.conf');
  assert.equal(get(copy, 'owner'), 'root');
  assert.equal(get(copy, 'group'), 'root');
  assert.equal(get(copy, 'mode'), '0644');
});

test('the playbook reads both live values, and loads the file only when one differs from the file', () => {
  const live = task(/read the live inotify limits/i);
  assert.equal(get(live, 'ansible.builtin.slurp', 'src'), '/proc/sys/fs/inotify/{{ item }}');
  assert.deepEqual(live.loop, ['max_user_watches', 'max_user_instances']);
  assert.equal(live.register, 'inotify_now');
  const load = task(/load the inotify limits now/i);
  assert.equal(load['ansible.builtin.command'], '/usr/sbin/sysctl -p /etc/sysctl.d/60-inotify.conf');
  const values = LIMITS.map((line) => `'${line.split(' = ')[1]}'`).join(', ');
  assert.equal(load.when, `(inotify_now.results | map(attribute='content') | map('b64decode') | map('trim') | list) != [${values}]`);
});

test('the tasks use built-in modules only', () => {
  for (const item of tasks) {
    const module = Object.keys(item).find((key) => key.includes('.'));
    assert.match(String(module), /^ansible\.builtin\./, String(item.name));
  }
});
