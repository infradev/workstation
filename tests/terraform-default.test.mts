// A default Terraform version for the tenv proxy, so that `terraform version` in a folder with no version file does not ask to install one.
// The one pin is tool_versions.terraform of the debian role, and the macOS role reads it from there.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEBIAN_TASKS, DEBIAN_VARS, get, MACOS_TASKS, records, yamlOf } from './support.mts';

const pin = String(get(yamlOf(DEBIAN_VARS), 'tool_versions', 'terraform'));
const root = '{{ local_home }}/.local/share/tenv/Terraform';
const macos = records(yamlOf(MACOS_TASKS));
const at = (text: RegExp) => macos.findIndex((task) => text.test(String(task.name)));
const task = (text: RegExp) => macos[at(text)] ?? {};

test('the pin is an exact version', () => {
  assert.match(pin, /^\d+\.\d+\.\d+$/);
});

test('the debian role installs the pinned Terraform and makes it the default, as the user', () => {
  const commands = records(get(yamlOf(DEBIAN_VARS), 'commands')).map((item) => ({ cmd: String(item.cmd), creates: item.creates }));
  const install = commands.findIndex((item) => item.cmd === 'tenv terraform install {{ tool_versions.terraform }}');
  assert.ok(install >= 0, 'no install of tool_versions.terraform');
  assert.equal(commands[install]?.creates, `${root}/{{ tool_versions.terraform }}`);
  assert.equal(
    commands[install + 1]?.cmd,
    `grep -qx {{ tool_versions.terraform }} ${root}/version 2>/dev/null && echo unchanged || tenv terraform use {{ tool_versions.terraform }}`,
  );
  const run = records(yamlOf(DEBIAN_TASKS)).find((item) => item.name === 'Run commands') ?? {};
  assert.equal(run.become, undefined, 'tenv runs as the user');
  const main = records(yamlOf(DEBIAN_TASKS)).map((item) => String(item.name));
  assert.ok(main.indexOf('Install packages') < main.indexOf('Run commands'), 'tenv is installed before the commands run');
});

test('the macOS role reads the pin of the debian role under one name, after Homebrew installs tenv', () => {
  const load = task(/read the terraform pin/i);
  assert.equal(get(load, 'ansible.builtin.include_vars', 'file'), '{{ role_path }}/../debian/vars/main.yml');
  assert.equal(get(load, 'ansible.builtin.include_vars', 'name'), 'debian_vars');
  assert.ok(at(/install brew packages/i) < at(/read the terraform pin/i));
});

test('the macOS role installs the pinned Terraform and makes it the default, as the user, with a change only when it did one', () => {
  const version = '{{ debian_vars.tool_versions.terraform }}';
  const install = task(/install the pinned terraform/i);
  assert.equal(install['ansible.builtin.command'], `tenv terraform install ${version}`);
  assert.equal(get(install, 'args', 'creates'), `${root}/${version}`);
  const use = task(/make the pinned terraform the default/i);
  assert.equal(
    use['ansible.builtin.shell'],
    `grep -qx ${version} ${root}/version 2>/dev/null && echo unchanged || tenv terraform use ${version}`,
  );
  assert.equal(use.changed_when, "'unchanged' not in tenv_use.stdout");
  assert.ok(at(/read the terraform pin/i) < at(/install the pinned terraform/i));
  assert.ok(at(/install the pinned terraform/i) < at(/make the pinned terraform the default/i));
  for (const item of [install, use]) {
    assert.equal(item.become, undefined, String(item.name));
    assert.equal(get(item, 'environment', 'TENV_ROOT'), '{{ local_home }}/.local/share/tenv', String(item.name));
  }
});
