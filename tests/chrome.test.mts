// Google Chrome on a Debian or Ubuntu host: an amd64-only repository, and the package on a host that has a screen.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEBIAN_TASKS, DEBIAN_VARS, get, records, strings, yamlOf } from './support.mts';

const repository = records(get(yamlOf(DEBIAN_VARS), 'repositories')).find((item) => item.name === 'google-chrome');
const tasks = records(yamlOf(DEBIAN_TASKS));
const named = (text: RegExp) => tasks.findIndex((task) => text.test(String(task.name)));

test('Google Chrome has its own repository, for amd64 only, with the key of Google', () => {
  assert.equal(repository?.uris, 'https://dl.google.com/linux/chrome/deb/');
  assert.equal(repository?.suites, 'stable');
  assert.equal(repository?.only_architecture, 'x86_64');
  assert.equal(repository?.signed_by, 'https://dl.google.com/linux/linux_signing_key.pub');
});

test('the packages that need a screen are one list, installed only on amd64 and only with the gui tag', () => {
  const list = strings(get(yamlOf(DEBIAN_VARS), 'gui_packages_amd64'));
  assert.deepEqual(list, ['awsvpnclient', 'google-chrome-stable']);
  const install = tasks[named(/packages that need a screen/i)] ?? {};
  assert.equal(get(install, 'ansible.builtin.apt', 'name'), '{{ gui_packages_amd64 }}');
  assert.deepEqual(install.tags, ['gui']);
  assert.match(String(install.when), /x86_64/);
  assert.equal(named(/install (google chrome|the aws client vpn client)/i), -1, 'no task installs one of them alone');
});

test('the package does not add its own copy of the repository', () => {
  const defaults = named(/tell chrome/i);
  assert.ok(defaults >= 0 && defaults < named(/packages that need a screen/i), 'the defaults file must come before the install');
  assert.match(String(get(tasks[defaults], 'ansible.builtin.copy', 'content')), /repo_add_once="true"/);
});
