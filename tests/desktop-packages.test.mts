// The apps of a Debian or Ubuntu host with a screen: where each one comes from, and the architectures that its publisher builds for.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  BASE_VARS,
  DEBIAN_TASKS,
  DEBIAN_VARS,
  FINALIZE,
  get,
  MACOS_TASKS,
  MACOS_VARS,
  README,
  records,
  strings,
  yamlOf,
} from './support.mts';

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
    ['awsvpnclient', 'claude-desktop', 'cursor', 'dbeaver-ce', 'google-chrome-stable', 'rustdesk', 'slack-desktop'],
  );
  const by = (name: string) => items.find((item) => item.name === name) ?? {};
  // Publishers that build for amd64 only.
  for (const name of ['awsvpnclient', 'slack-desktop']) assert.equal(by(name).only_architecture, 'x86_64', `${name} has no arm64 build`);
  for (const name of ['claude-desktop', 'cursor', 'dbeaver-ce', 'google-chrome-stable', 'rustdesk'])
    assert.equal(by(name).only_architecture, undefined, `${name} is built for every architecture`);
  // A package that has no apt repository is a .deb at a URL. RustDesk is pinned in tool_versions.
  assert.deepEqual(
    items.filter((item) => item.deb).map((item) => item.name),
    ['rustdesk'],
  );
  assert.match(
    String(by('rustdesk').deb),
    /^https:\/\/github\.com\/rustdesk\/rustdesk\/releases\/download\/\{\{ tool_versions\.rustdesk \}\}\/rustdesk-\{\{ tool_versions\.rustdesk \}\}-\{\{ rustdesk_arch \}\}\.deb$/,
  );
  for (const old of ['gui_packages', 'gui_packages_amd64']) assert.equal(get(vars, old), undefined, `${old} is part of desktop_packages`);
});

test('the publishers of the apps give the apt repositories and the keys', () => {
  const repo = (name: string) => records(get(vars, 'repositories')).find((item) => item.name === name) ?? {};
  assert.equal(repo('claude-desktop').uris, 'https://downloads.claude.ai/claude-desktop/apt/stable');
  assert.equal(repo('claude-desktop').signed_by, 'https://downloads.claude.ai/claude-desktop/key.asc');
  assert.equal(repo('cursor').uris, 'https://downloads.cursor.com/aptrepo');
  assert.equal(repo('cursor').signed_by, 'https://downloads.cursor.com/keys/anysphere.asc');
  assert.equal(repo('dbeaver').uris, 'https://dbeaver.io/debs/dbeaver-ce');
  assert.equal(repo('dbeaver').suites, '/');
  assert.equal(repo('dbeaver').signed_by, 'https://dbeaver.io/debs/dbeaver.gpg.key');
  assert.equal(repo('slack').uris, 'https://packagecloud.io/slacktechnologies/slack/debian/');
  assert.equal(repo('slack').signed_by, 'https://packagecloud.io/slacktechnologies/slack/gpgkey');
  assert.equal(repo('slack').only_architecture, 'x86_64', 'the Slack repository has amd64 packages only');
  for (const name of ['claude-desktop', 'cursor', 'dbeaver'])
    assert.equal(repo(name).only_architecture, undefined, `${name} is built for every architecture`);
});

test('RustDesk is pinned with a Renovate comment, and the Mac has the cask', () => {
  assert.match(String(get(vars, 'tool_versions', 'rustdesk')), /^\d+\.\d+\.\d+$/);
  assert.match(readFileSync(DEBIAN_VARS, 'utf8'), /# renovate: datasource=github-releases depName=rustdesk\/rustdesk\n\s+rustdesk:/);
  assert.equal(get(vars, 'rustdesk_arch'), "{{ 'x86_64' if ansible_facts['architecture'] == 'x86_64' else 'aarch64' }}");
  assert.ok(strings(get(yamlOf(MACOS_VARS), 'homebrew_cask')).includes('rustdesk'));
});

test('one task installs the list, item by item, with an apt name or a deb, only with the gui tag', () => {
  const install = tasks[named(/packages of a desktop/i)] ?? {};
  assert.deepEqual(install.tags, ['gui']);
  assert.equal(install.loop, '{{ desktop_packages }}');
  assert.equal(get(install, 'ansible.builtin.apt', 'name'), '{{ item.name if item.deb is not defined else omit }}');
  assert.equal(get(install, 'ansible.builtin.apt', 'deb'), '{{ item.deb | default(omit) }}');
  assert.match(String(install.when), /item\.only_architecture/);
  assert.equal(named(/install (google chrome|the aws client vpn client)/i), -1, 'no task installs one of them alone');
});

test('there is no xrdp left: it is gone from the tasks, the variables and the README', () => {
  for (const [what, text] of [
    ['tasks', readFileSync(DEBIAN_TASKS, 'utf8')],
    ['vars', readFileSync(DEBIAN_VARS, 'utf8')],
    ['README', readFileSync(README, 'utf8')],
  ] as const)
    assert.ok(!/xrdp|remote_desktop_sessions|remote_session_command|needs_xorg_desktop/.test(text), `${what} still names xrdp`);
});

test('the package does not add its own copy of the repository, on any architecture', () => {
  const defaults = named(/tell chrome/i);
  assert.ok(defaults >= 0 && defaults < named(/packages of a desktop/i), 'the defaults file must come before the install');
  assert.match(String(get(tasks[defaults], 'ansible.builtin.copy', 'content')), /repo_add_once="true"/);
  assert.deepEqual(tasks[defaults]?.tags, ['gui']);
  assert.equal(tasks[defaults]?.when, undefined, 'Chrome is installed on every architecture');
});

test('one task of finalize installs the Cursor extensions into the local app, on a Mac and on a host with a screen', () => {
  const base = yamlOf(BASE_VARS);
  assert.deepEqual(strings(get(base, 'vscode', 'extensions', 'client')), [
    'ms-vscode-remote.remote-containers',
    'ms-vscode-remote.remote-ssh',
  ]);
  const finalize = records(yamlOf(FINALIZE));
  const install = finalize.filter((task) => /cursor extensions of the desktop app/i.test(String(task.name)));
  assert.equal(install.length, 1);
  assert.deepEqual(install[0]?.tags, ['gui'], 'a headless run with --skip-tags gui has no local Cursor');
  assert.equal(install[0]?.['ansible.builtin.command'], 'cursor --install-extension {{ item }} --force');
  assert.equal(install[0]?.loop, '{{ vscode.extensions.common + vscode.extensions.client }}');
  assert.equal(install[0]?.when, undefined, 'the same task runs on macOS and on Debian');
  assert.equal(install[0]?.ignore_errors, undefined, 'a failure on Debian stops the run');
  assert.match(String(install[0]?.failed_when), /os_family == 'debian'/);
  for (const path of [DEBIAN_TASKS, MACOS_TASKS])
    assert.ok(!/--install-extension/.test(readFileSync(path, 'utf8')), `${path} installs extensions again`);
  assert.equal(get(yamlOf(MACOS_VARS), 'client_extensions'), undefined, 'the client extensions are one list in the base role');
});
