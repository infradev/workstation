// xrdp on a host that has a desktop on Xorg: the package, its access to the certificate key, the session of the desktop, and the service.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEBIAN_TASKS, DEBIAN_VARS, get, records, strings, yamlOf } from './support.mts';

const vars = yamlOf(DEBIAN_VARS);
const tasks = records(yamlOf(DEBIAN_TASKS));
const named = (text: RegExp) => tasks.findIndex((task) => text.test(String(task.name)));
const KNOWN_DESKTOP = /remote_session_command \| length > 0/;
const XRDP_TASKS = [/certificate key/i, /session of the desktop/i, /xrdp at boot/i, /restart xrdp/i];

test('xrdp is in the list desktop_packages, and in no other list', () => {
  assert.deepEqual(strings(get(vars, 'desktop_packages')), ['xrdp']);
  for (const list of ['packages', 'gui_packages_amd64'])
    assert.ok(!strings(get(vars, list)).includes('xrdp'), `${list} must not hold xrdp`);
});

test('the role knows the desktops on Xorg by their session binary, and picks the first one that is installed', () => {
  const sessions = records(get(vars, 'remote_desktop_sessions'));
  assert.deepEqual(
    sessions.map((item) => item.command),
    ['cinnamon-session', 'mate-session', 'startxfce4'],
  );
  for (const item of sessions) assert.match(String(item.binary), /^\/usr\/bin\//);
  const detect = tasks[named(/look for the desktops/i)] ?? {};
  assert.equal(get(detect, 'ansible.builtin.stat', 'path'), '{{ item.binary }}');
  assert.deepEqual(detect.tags, ['gui']);
  const pick = tasks[named(/pick the session/i)] ?? {};
  assert.match(String(get(pick, 'ansible.builtin.set_fact', 'remote_session_command')), /selectattr\('stat\.exists'\)/);
  assert.deepEqual(pick.tags, ['gui']);
});

test('the packages of a desktop are installed only where a known desktop on Xorg is installed, and only with the gui tag', () => {
  const install = tasks[named(/packages of a desktop/i)] ?? {};
  assert.equal(get(install, 'ansible.builtin.apt', 'name'), '{{ desktop_packages }}');
  assert.deepEqual(install.tags, ['gui']);
  assert.match(String(install.when), KNOWN_DESKTOP);
  assert.ok(named(/pick the session/i) < named(/packages of a desktop/i), 'the desktop is known before the install');
});

test('a host with a desktop that xrdp cannot serve gets a message, and no xrdp', () => {
  const note = tasks[named(/no desktop on xorg/i)] ?? {};
  assert.match(String(get(note, 'ansible.builtin.debug', 'msg')), /gnome-remote-desktop/);
  assert.match(String(note.when), /remote_session_command \| length == 0/);
  assert.deepEqual(note.tags, ['gui']);
});

test('every xrdp task runs only with a known desktop and with the gui tag', () => {
  for (const pattern of XRDP_TASKS) {
    const task = tasks[named(pattern)] ?? {};
    assert.ok(task.name, `no task matches ${pattern}`);
    assert.deepEqual(task.tags, ['gui'], `${task.name}: tags`);
    assert.match(String(task.when), KNOWN_DESKTOP, `${task.name}: when`);
  }
});

test('xrdp joins ssl-cert after the install, and the service restarts only when it joined', () => {
  const install = named(/packages of a desktop/i);
  const group = named(/certificate key/i);
  assert.ok(install >= 0 && group > install, 'the group task must follow the install');
  const task = tasks[group] ?? {};
  assert.equal(get(task, 'ansible.builtin.user', 'name'), 'xrdp');
  assert.equal(get(task, 'ansible.builtin.user', 'groups'), 'ssl-cert');
  assert.equal(get(task, 'ansible.builtin.user', 'append'), true);
  const restart = tasks[named(/restart xrdp/i)] ?? {};
  assert.match(String(restart.when), /xrdp_group\.changed/);
});

test('the remote session starts the desktop that the role found, and keeps a file that the user changed', () => {
  const file = tasks[named(/session of the desktop/i)] ?? {};
  assert.equal(get(file, 'ansible.builtin.copy', 'dest'), '{{ local_home }}/.xsession');
  assert.match(String(get(file, 'ansible.builtin.copy', 'content')), /\{\{ remote_session_command \}\}/);
  assert.equal(get(file, 'ansible.builtin.copy', 'force'), false);
});

test('xrdp keeps its default address and port, with no forward and no address setting', () => {
  const text = JSON.stringify(tasks);
  for (const gone of ['xrdp.ini', 'tailscale serve', 'xrdp_tailnet_forward', 'xrdp_address'])
    assert.ok(!text.includes(gone), `${gone} must not be in the tasks`);
  assert.equal(get(vars, 'xrdp_tailnet_forward'), undefined);
});
