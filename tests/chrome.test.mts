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

test('the packages of a host with a screen are one list, and each item says where it applies', () => {
  const items = records(get(vars, 'desktop_packages'));
  assert.deepEqual(
    items.map((item) => item.name),
    ['awsvpnclient', 'google-chrome-stable', 'xrdp'],
  );
  const by = (name: string) => items.find((item) => item.name === name) ?? {};
  assert.equal(by('awsvpnclient').only_architecture, 'x86_64', 'the AWS VPN client has no arm64 build');
  assert.equal(by('google-chrome-stable').only_architecture, undefined, 'Chrome is for every architecture');
  assert.equal(by('xrdp').needs_xorg_desktop, true);
  for (const old of ['gui_packages', 'gui_packages_amd64']) assert.equal(get(vars, old), undefined, `${old} is part of desktop_packages`);
});

test('one task installs the list, with the condition of each item, and only with the gui tag', () => {
  const install = tasks[named(/packages of a desktop/i)] ?? {};
  assert.deepEqual(install.tags, ['gui']);
  assert.equal(install.loop, '{{ desktop_packages }}');
  assert.equal(get(install, 'ansible.builtin.apt', 'name'), '{{ item.name }}');
  const when = String(install.when);
  assert.match(when, /item\.only_architecture/);
  assert.match(when, /item\.needs_xorg_desktop/);
  assert.match(when, /remote_session_command \| length > 0/);
  assert.equal(named(/install (google chrome|the aws client vpn client)/i), -1, 'no task installs one of them alone');
  assert.ok(named(/pick the session/i) < named(/packages of a desktop/i), 'the desktop is known before the install');
});

test('the package does not add its own copy of the repository, on any architecture', () => {
  const defaults = named(/tell chrome/i);
  assert.ok(defaults >= 0 && defaults < named(/packages of a desktop/i), 'the defaults file must come before the install');
  assert.match(String(get(tasks[defaults], 'ansible.builtin.copy', 'content')), /repo_add_once="true"/);
  assert.deepEqual(tasks[defaults]?.tags, ['gui']);
  assert.equal(tasks[defaults]?.when, undefined, 'Chrome is installed on every architecture');
});
