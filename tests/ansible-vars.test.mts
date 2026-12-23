// The lists and pins of the Ansible roles, and the rules that keep them in one place.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  ANSIBLE,
  ANSIBLE_YML,
  BASE_VARS,
  DEBIAN_TASKS,
  DEBIAN_VARS,
  extensionCommand,
  failures,
  filesUnder,
  get,
  ghExtensionRepos,
  isSorted,
  keysOf,
  MACOS_TASKS,
  MACOS_VARS,
  RENOVATE,
  ROOT,
  read,
  records,
  strings,
  TAREXE,
  yamlOf,
} from './support.mts';

const debian = yamlOf(DEBIAN_VARS);
const base = yamlOf(BASE_VARS);
const macos = yamlOf(MACOS_VARS);

const executables = records(get(debian, 'remote_executables')).map((item) => String(item.name));
const versions = keysOf(get(debian, 'tool_versions'));
const packages = strings(get(debian, 'packages'));
const homebrew = strings(get(macos, 'homebrew'));

test('a gh extension is not also installed as another tool', () => {
  const { fail, done } = failures();
  for (const repo of ghExtensionRepos()) {
    const command = extensionCommand(repo);
    if (homebrew.includes(command) || executables.includes(command) || versions.includes(command))
      fail(`${repo} is also installed as ${command}`);
  }
  done();
});

test('every list that the playbook reads is sorted', () => {
  const lists: Record<string, string[]> = {
    'tool_versions keys': versions,
    remote_executables: executables,
    packages,
    desktop_packages: records(get(debian, 'desktop_packages')).map((item) => String(item.name)),
    krew_plugins: strings(get(base, 'krew_plugins')),
    'ai.marketplaces': records(get(base, 'ai', 'marketplaces')).map((item) => String(item.repo)),
    'ai.plugins': strings(get(base, 'ai', 'plugins')),
    homebrew,
    repositories: records(get(debian, 'repositories')).map((item) => String(item.name)),
    'npx_versions keys': keysOf(get(base, 'npx_versions')),
  };
  const { fail, done } = failures();
  for (const [label, items] of Object.entries(lists)) if (!isSorted(items)) fail(`${label} is not sorted`);
  done();
});

test('the url of a binary uses only pins that tool_versions has', () => {
  const { fail, done } = failures();
  for (const item of records(get(debian, 'remote_executables'))) {
    for (const match of String(item.url).matchAll(/tool_versions\.([A-Za-z0-9_]+)/g)) {
      if (!versions.includes(match[1] ?? '')) fail(`${item.name} url uses missing tool_versions.${match[1]}`);
    }
  }
  done();
});

test('the apt repositories are one list that follows the release by the codename and not by a name', () => {
  const codenames = [...read(ANSIBLE_YML).matchAll(/'([a-z]+)': '[0-9]+'/g)].map((match) => match[1] ?? '');
  const { fail, done } = failures();
  for (const repository of records(get(debian, 'repositories'))) {
    const { name, uris, suites, signed_by: signedBy } = repository;
    if (!uris || !suites || !signedBy) fail(`repository ${name} has no uris, suites or signed_by`);
    if (codenames.includes(String(suites))) fail(`repository ${name} names the suite ${suites}: use {{ ubuntu_codename }}`);
  }
  for (const file of readdirSync(dirname(DEBIAN_VARS))) {
    if (/-.*\.yml$/.test(file)) fail(`${file} is a vars file for one architecture or release: the repositories belong in main.yml`);
  }
  done();
});

test('the tools of the software-factory repository are in the lists', () => {
  const { fail, done } = failures();
  for (const name of ['gitleaks', 'osv-scanner', 'shellcheck', 'shfmt']) {
    if (!executables.includes(name)) fail(`${name} is not in remote_executables`);
    if (!homebrew.includes(name)) fail(`${name} is not in the homebrew list`);
  }
  // The sandbox of a run needs these two on Linux.
  for (const name of ['bubblewrap', 'socat']) if (!packages.includes(name)) fail(`${name} is not in packages`);
  for (const key of ['claude_code', 'gitleaks', 'node', 'osv_scanner', 'pnpm']) {
    if (!versions.includes(key)) fail(`tool_versions has no ${key}`);
  }
  // One pin of playwright-cli, for Linux and macOS.
  if (!/^\d+\.\d+\.\d+$/.test(String(get(yamlOf(BASE_VARS), 'playwright_cli', 'version')))) fail('playwright_cli.version is not a pin');
  if (!/# renovate: datasource=npm depName=@playwright\/cli\n\s+version: "/.test(read(BASE_VARS)))
    fail('playwright_cli.version has no Renovate comment');
  if (/@playwright\/cli|playwright_cli|install-browser/.test(read(DEBIAN_TASKS) + read(DEBIAN_VARS) + read(MACOS_TASKS) + read(MACOS_VARS)))
    fail('an OS role names playwright-cli again');
  // Claude Code is the one version that the factory tests, and apt holds it there.
  if (!packages.includes('claude-code={{ tool_versions.claude_code }}')) fail('claude-code is not pinned to tool_versions.claude_code');
  if (!read(DEBIAN_TASKS).includes('selection: hold')) fail('the debian role does not hold claude-code');
  done();
});

test('an archive is unpacked in a private directory', () => {
  const tarexe = read(TAREXE);
  assert.doesNotMatch(tarexe, /"?\/tmp\//, 'tarexe.yml uses a fixed path in /tmp');
  assert.match(tarexe, /ansible\.builtin\.tempfile/, 'tarexe.yml does not unpack in a directory of ansible.builtin.tempfile');
  assert.match(tarexe, /always:/, 'tarexe.yml does not remove its temp directory when a task fails');
});

test('a local act run never passes the token of the operator', () => {
  for (const file of [join(ROOT, 'README.md'), join(ROOT, '.github/workflows/workstation.yml')]) {
    assert.doesNotMatch(read(file), /gh auth token/, `${file} documents an act run with the token of gh auth token`);
  }
});

test('Renovate waits 3 days and keeps minor and major updates out of auto-merge', () => {
  const renovate: unknown = JSON.parse(read(RENOVATE));
  assert.equal(get(renovate, 'minimumReleaseAge'), '3 days', 'renovate.json has no minimumReleaseAge of 3 days');
  const holdsBack = records(get(renovate, 'packageRules')).filter((rule) => {
    const types = strings(rule.matchUpdateTypes);
    return types.includes('minor') && types.includes('major') && rule.automerge === false && rule.platformAutomerge === false;
  });
  assert.ok(holdsBack.length >= 1, 'renovate.json does not keep minor and major updates out of auto-merge');
});

test('an npm tool is pinned by version', () => {
  const { fail, done } = failures();
  for (const file of [DEBIAN_VARS, BASE_VARS]) {
    for (const line of read(file).split('\n')) {
      if (/\bp?npm\s+(install|i)\b.*(@latest|\s-g\s+[^@\s]+(\s|$))/.test(line))
        fail(`an npm tool is not pinned by version in ${file}: ${line.trim()}`);
    }
  }
  done();
});

test('an npx call names its package with an exact version', () => {
  const keys = keysOf(get(base, 'npx_versions'));
  const { fail, done } = failures();
  for (const key of keys) {
    const version = get(base, 'npx_versions', key);
    if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(String(version))) fail(`npx_versions.${key} is not an exact version: ${version}`);
  }
  const call = /(^|[^-\w])npx(\s+-\S+)*\s+["']?([$@A-Za-z0-9][^\s"']*)(\s*npx_versions\.(\w+))?/;
  for (const file of filesUnder(ANSIBLE)) {
    for (const line of read(file).split('\n')) {
      // A comment can name npx in prose.
      const match = call.exec(line.split('#')[0] ?? '');
      if (!match) continue;
      const pkg = match[3] ?? '';
      if (/[^@]@\{\{$/.test(pkg)) {
        if (!keys.includes(match[5] ?? '')) fail(`npx runs ${pkg.slice(0, -3)} with a version that is not in npx_versions in ${file}`);
      } else if (!/[^@]@[0-9]+\.[0-9]+\.[0-9]+$/.test(pkg)) fail(`npx runs ${pkg} with no exact version in ${file}`);
    }
  }
  done();
});

test('a Linux Mint host maps by the Ubuntu codename, and the map names the releases that the Debian role supports', () => {
  const ansibleYml = read(ANSIBLE_YML);
  assert.match(ansibleYml, /UBUNTU_CODENAME/, 'ansible.yml does not read UBUNTU_CODENAME for a Linux Mint host');
  const mapped = [...ansibleYml.matchAll(/'[a-z]+': '([0-9]+)'/g)].map((match) => match[1] ?? '').sort();
  const supported = strings(get(debian, 'supported_ubuntu_majors')).sort();
  assert.deepEqual(mapped, supported, `ansible.yml maps the Ubuntu releases ${mapped} and supported_ubuntu_majors is ${supported}`);
  assert.match(ansibleYml, /ubuntu_major_version/, 'ansible.yml does not map Linux Mint to its Ubuntu release');
  assert.match(read(DEBIAN_TASKS), /ubuntu_major_version/, 'the debian role does not use ubuntu_major_version');
});

test('a package with an exact version is pinned, and the task may move a newer host back', (t) => {
  // When the host has a newer version, apt stops with "Packages were downgraded" unless the task allows the downgrade.
  const pinned = packages.filter((item) => item.includes('='));
  if (pinned.length === 0) return t.skip('no package has an exact version');
  const task = records(yamlOf(DEBIAN_TASKS)).find((item) => item.name === 'Install packages');
  assert.equal(
    get(task, 'apt', 'allow_downgrade'),
    true,
    `the task Install packages has pinned packages (${pinned.join(' ')}) and no allow_downgrade: true`,
  );
});

test('every package with an exact version is held, so that apt upgrade keeps the pin', () => {
  const hold = records(yamlOf(DEBIAN_TASKS)).find(
    (item) => get(item, 'ansible.builtin.dpkg_selections', 'selection') === 'hold' && /packages/.test(String(item.loop)),
  );
  assert.ok(hold, 'a task must hold the pinned packages');
  assert.match(String(hold.loop), /packages \| select\('search', '\^\[a-z0-9\.\+-\]\+='\)/);
  assert.equal(get(hold, 'ansible.builtin.dpkg_selections', 'name'), "{{ item | regex_replace('=.*$', '') }}");
  const held = packages.filter((item) => /^[a-z0-9.+-]+=/.test(item)).map((item) => item.replace(/=.*$/, ''));
  assert.deepEqual(held, ['claude-code', 'tenv']);
});

test('the Node.js of the CI is the Node.js that the playbook installs', () => {
  assert.equal(read(join(ROOT, '.node-version')).trim(), String(get(debian, 'tool_versions', 'node')));
});

test('the playbook files that these checks read exist', () => {
  for (const file of [ANSIBLE_YML, DEBIAN_VARS, BASE_VARS, MACOS_VARS, DEBIAN_TASKS, TAREXE])
    assert.ok(existsSync(file), `${file} is missing`);
});
