// The SSH server of a Debian or Ubuntu host: X11 forwarding, keys only, and Tailscale SSH off.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEBIAN_TASKS, DEBIAN_VARS, get, read, records, SSH_SERVER_TASKS, SSHD_DROPIN, strings, yamlOf } from './support.mts';

const tasks = records(yamlOf(SSH_SERVER_TASKS));
const named = (text: RegExp) => tasks.findIndex((task) => text.test(String(task.name)));

test('the debian role runs the tasks of the SSH server', () => {
  const included = records(yamlOf(DEBIAN_TASKS)).map((task) => task.include_tasks);
  assert.ok(included.includes('ssh_server.yml'));
});

test('the drop-in turns X11 forwarding on and password login off', () => {
  const lines = read(SSHD_DROPIN).split('\n');
  assert.ok(lines.includes('X11Forwarding yes'));
  assert.ok(lines.includes('PasswordAuthentication no'));
});

test('a user with no authorized key is refused before password login goes off', () => {
  const check = named(/refuse .*password login/i);
  const write = named(/drop-in/i);
  assert.ok(check >= 0 && write >= 0, 'the refusal and the drop-in must each have a task');
  assert.ok(check < write, 'the refusal must come first');
  assert.ok(get(tasks[check], 'ansible.builtin.assert'), 'the refusal must be an assert');
});

test('the drop-in is checked with sshd and the service reloads only when it changed', () => {
  const copy = tasks[named(/write the drop-in/i)] ?? {};
  assert.match(String(get(copy, 'ansible.builtin.copy', 'validate')), /sshd -t -f %s/);
  const reload = tasks[named(/reload the ssh server/i)] ?? {};
  assert.match(String(reload.when), /\.changed/);
  assert.equal(reload['ansible.builtin.command'], 'systemctl try-reload-or-restart ssh.service');
});

test('the settings that sshd uses are checked after the drop-in', () => {
  const check = named(/no other file overrides/i);
  assert.ok(check > named(/write the drop-in/i), 'the check must come after the drop-in');
  const that = String(get(tasks[check], 'ansible.builtin.assert', 'that'));
  assert.match(that, /passwordauthentication no/);
  assert.match(that, /x11forwarding yes/);
});

test('Tailscale SSH is turned off only when it is on', () => {
  assert.ok(named(/read the settings of tailscale/i) < named(/turn tailscale ssh off/i), 'the read must come first');
  const off = tasks[named(/turn tailscale ssh off/i)] ?? {};
  assert.match(String(off.when), /rc == 0/);
  assert.equal(off['ansible.builtin.command'], 'tailscale set --ssh=false');
  assert.match(String(off.when), /RunSSH.*true/);
});

test('Tailscale comes from its own repository, for the codename of the host', () => {
  const vars = yamlOf(DEBIAN_VARS);
  const repository = records(get(vars, 'repositories')).find((item) => item.name === 'tailscale');
  assert.equal(repository?.uris, 'https://pkgs.tailscale.com/stable/ubuntu');
  assert.equal(repository?.suites, '{{ ubuntu_codename }}');
  assert.equal(repository?.signed_by, 'https://pkgs.tailscale.com/stable/ubuntu/{{ ubuntu_codename }}.noarmor.gpg');
  assert.ok(strings(get(vars, 'packages')).includes('tailscale'));
});
