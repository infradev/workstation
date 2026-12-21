// Google Chrome on a Debian or Ubuntu host, for amd64 and arm64, and the one package that exists for amd64 only (the AWS VPN client).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEBIAN_TASKS, DEBIAN_VARS, get, records, strings, yamlOf } from './support.mts';

const vars = yamlOf(DEBIAN_VARS);
const repository = records(get(vars, 'repositories')).find((item) => item.name === 'google-chrome');
const tasks = records(yamlOf(DEBIAN_TASKS));
const named = (text: RegExp) => tasks.findIndex((task) => text.test(String(task.name)));

test('Google Chrome has its own repository, for the architecture of the host, with the key of Google', () => {
  assert.equal(repository?.uris, 'https://dl.google.com/linux/chrome/deb/');
  assert.equal(repository?.suites, 'stable');
  assert.equal(repository?.architectures, '{{ deb_arch }}');
  assert.equal(repository?.only_architecture, undefined, 'Google publishes google-chrome-stable for amd64 and for arm64');
  assert.equal(repository?.signed_by, 'https://dl.google.com/linux/linux_signing_key.pub');
});

test('the packages that need a screen are two lists: one for every architecture, and one for amd64 only', () => {
  assert.deepEqual(strings(get(vars, 'gui_packages')), ['google-chrome-stable']);
  assert.deepEqual(strings(get(vars, 'gui_packages_amd64')), ['awsvpnclient']);
  const every = tasks[named(/packages that need a screen\b(?! and exist)/i)] ?? {};
  assert.equal(get(every, 'ansible.builtin.apt', 'name'), '{{ gui_packages }}');
  assert.deepEqual(every.tags, ['gui']);
  assert.equal(every.when, undefined, 'a package for every architecture has no condition');
  const amd64 = tasks[named(/exist for amd64 only/i)] ?? {};
  assert.equal(get(amd64, 'ansible.builtin.apt', 'name'), '{{ gui_packages_amd64 }}');
  assert.deepEqual(amd64.tags, ['gui']);
  assert.match(String(amd64.when), /x86_64/);
  assert.equal(named(/install (google chrome|the aws client vpn client)/i), -1, 'no task installs one of them alone');
});

test('the package does not add its own copy of the repository, on any architecture', () => {
  const defaults = named(/tell chrome/i);
  assert.ok(
    defaults >= 0 && defaults < named(/packages that need a screen\b(?! and exist)/i),
    'the defaults file must come before the install',
  );
  assert.match(String(get(tasks[defaults], 'ansible.builtin.copy', 'content')), /repo_add_once="true"/);
  assert.deepEqual(tasks[defaults]?.tags, ['gui']);
  assert.equal(tasks[defaults]?.when, undefined, 'Chrome is installed on every architecture');
});
