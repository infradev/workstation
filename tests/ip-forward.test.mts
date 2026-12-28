// IPv4 forwarding for Docker on a host with the AWS VPN Client: the sysctl file, the guard and its unit, and the FORWARD policy DROP.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { accessSync, chmodSync, constants, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  DEBIAN_TASKS,
  get,
  IP_FORWARD_CONF,
  IP_FORWARD_GUARD,
  IP_FORWARD_TASKS,
  IP_FORWARD_UNIT,
  README,
  read,
  records,
  tempDir,
  yamlOf,
} from './support.mts';

const tasks = records(yamlOf(IP_FORWARD_TASKS));
const named = (text: RegExp) => tasks.findIndex((task) => text.test(String(task.name)));
const task = (text: RegExp) => tasks[named(text)] ?? {};
const lines = (path: string) => read(path).split('\n');

test('the debian role imports the tasks after the SSH server, for a host with a screen on x86_64', () => {
  const main = records(yamlOf(DEBIAN_TASKS));
  const ssh = main.findIndex((item) => item.include_tasks === 'ssh_server.yml');
  const at = main.findIndex((item) => item['ansible.builtin.import_tasks'] === 'ip_forward.yml');
  assert.ok(ssh >= 0 && at === ssh + 1, 'the import must come right after the include of ssh_server.yml');
  assert.deepEqual(main[at]?.tags, ['gui']);
  assert.equal(main[at]?.when, "ansible_facts['architecture'] == 'x86_64'");
});

test('every task runs as root', () => {
  assert.ok(tasks.length > 0);
  for (const item of tasks) assert.equal(item.become, true, String(item.name));
});

test('the FORWARD policy is set to DROP before forwarding is turned on, and only when it is not DROP', () => {
  const policy = named(/set the forward policy to drop/i);
  assert.ok(named(/read the forward policy/i) < policy, 'the read must come first');
  assert.ok(policy < named(/turn ipv4 forwarding on now/i), 'the policy must come before forwarding');
  assert.equal(task(/read the forward policy/i).changed_when, false);
  assert.equal(task(/set the forward policy to drop/i).when, "forward_policy.stdout_lines[0] != '-P FORWARD DROP'");
});

test('no task restarts Docker, and systemd reloads only when the unit changed', () => {
  assert.doesNotMatch(read(IP_FORWARD_TASKS), /docker\.service|restart docker/);
  assert.equal(task(/reload systemd/i).when, 'ip_forward_unit.changed');
});

test('the sysctl file holds the value, and the playbook loads it only when the live value is not 1', () => {
  assert.ok(lines(IP_FORWARD_CONF).includes('net.ipv4.ip_forward = 1'));
  assert.equal(get(task(/write the sysctl file/i), 'ansible.builtin.copy', 'dest'), '/etc/sysctl.d/99-docker-ip-forward.conf');
  assert.equal(get(task(/read the live value/i), 'ansible.builtin.slurp', 'src'), '/proc/sys/net/ipv4/ip_forward');
  const apply = task(/turn ipv4 forwarding on now/i);
  assert.equal(apply['ansible.builtin.command'], '/usr/sbin/sysctl -p /etc/sysctl.d/99-docker-ip-forward.conf');
  assert.equal(apply.when, "(ip_forward_now.content | b64decode | trim) != '1'");
});

test('the guard sets DROP before systemd-sysctl at boot, restarts after a failure, and restarts when its script or unit changed', () => {
  const unit = lines(IP_FORWARD_UNIT);
  for (const line of [
    'DefaultDependencies=no',
    'Before=systemd-sysctl.service network-pre.target shutdown.target',
    'ExecStartPre=-/usr/sbin/iptables -w -P FORWARD DROP',
    'ExecStart=/usr/local/sbin/ip-forward-guard',
    'Restart=always',
    'RestartSec=5',
    'WantedBy=sysinit.target',
  ])
    assert.ok(unit.includes(line), line);
  const run = get(task(/run the guard/i), 'ansible.builtin.systemd_service');
  assert.equal(get(run, 'enabled'), true);
  assert.match(String(get(run, 'state')), /'restarted' if ip_forward_guard\.changed or ip_forward_unit\.changed else 'started'/);
});

test('the README names the guard and how to stop it', () => {
  const readme = read(README);
  assert.ok(readme.includes('`ip-forward-guard`'));
  assert.ok(readme.includes('`systemctl stop ip-forward-guard`'));
});

const TUN_RULE = '-i tun+ -m conntrack --ctstate NEW -j DROP';
// The guard runs these reads in each pass, so the checks look at the calls that change something.
const READS = ['iptables -w -S FORWARD', `iptables -w -C DOCKER-USER ${TUN_RULE}`, 'iptables -w -S DOCKER-USER'];

// The guard runs with a value file, a policy file and stand-ins for iptables and sysctl. Each stand-in appends its name and arguments to a
// calls file. The iptables stand-in prints the policy for -S, and for -P exits with `setExit` and, on success, stores the policy. For the
// DOCKER-USER chain it keeps `dockerUser`: `rule` (the chain holds the rule), `empty` (the chain has no rule) or `none` (no chain), and -I exits with `insertExit`. The sysctl
// stand-in writes 0 for `-w net.ipv4.ip_forward=0` and 1 for `-p`. The test stops the guard after `wait` milliseconds.
type Start = { value: string; policy: string; setExit?: number; dockerUser?: 'rule' | 'empty' | 'none'; insertExit?: number };
const guard = async (t: TestContext, start: Start, wait = 2500) => {
  accessSync(IP_FORWARD_GUARD, constants.X_OK);
  const work = tempDir(t, 'ip-forward-');
  const file = join(work, 'ip_forward');
  const policy = join(work, 'policy');
  const calls = join(work, 'calls');
  const user = join(work, 'docker-user');
  writeFileSync(file, `${start.value}\n`);
  writeFileSync(policy, `${start.policy}\n`);
  writeFileSync(user, `${start.dockerUser ?? 'rule'}\n`);
  writeFileSync(
    join(work, 'iptables'),
    `#!/bin/sh
echo "iptables $*" >>'${calls}'
case "$*" in
  "-w -S FORWARD") echo "-P FORWARD $(cat '${policy}')" ;;
  "-w -P FORWARD DROP") [ ${start.setExit ?? 0} = 0 ] || exit ${start.setExit}; echo DROP >'${policy}' ;;
  "-w -C DOCKER-USER ${TUN_RULE}") [ "$(cat '${user}')" = rule ] ;;
  "-w -S DOCKER-USER") [ "$(cat '${user}')" != none ] ;;
  "-w -I DOCKER-USER ${TUN_RULE}") [ "$(cat '${user}')" != none ] && [ ${start.insertExit ?? 0} = 0 ] || exit 1; echo rule >'${user}' ;;
esac
`,
  );
  writeFileSync(
    join(work, 'sysctl'),
    `#!/bin/sh
echo "sysctl $*" >>'${calls}'
case "$*" in *ip_forward=0) echo 0 >'${file}' ;; *) echo 1 >'${file}' ;; esac
`,
  );
  for (const name of ['iptables', 'sysctl']) {
    chmodSync(join(work, name), 0o755);
    // A temp folder on a noexec mount cannot run the stand-ins. Set TMPDIR to a folder that can.
    accessSync(join(work, name), constants.X_OK);
  }
  const env = {
    ...process.env,
    IP_FORWARD_FILE: file,
    IP_FORWARD_IPTABLES: join(work, 'iptables'),
    IP_FORWARD_SYSCTL: join(work, 'sysctl'),
  };
  const child = spawn(IP_FORWARD_GUARD, [], { env });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  t.after(() => child.kill('SIGKILL'));
  await sleep(wait);
  child.kill('SIGTERM');
  await exited;
  const changes = (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []).filter((call) => !READS.includes(call));
  return { stdout, stderr, changes, value: readFileSync(file, 'utf8').trim() };
};

test('the guard loads the sysctl file once when the value is 0 and the policy is DROP, and prints one line', async (t) => {
  const { stdout, changes, value } = await guard(t, { value: '0', policy: 'DROP' });
  assert.deepEqual(changes, ['sysctl -q -p /etc/sysctl.d/99-docker-ip-forward.conf']);
  assert.equal(stdout, 'ip-forward-guard: net.ipv4.ip_forward was 0, set it to 1\n');
  assert.equal(value, '1');
});

test('the guard does nothing when the value is 1 and the policy is DROP', async (t) => {
  const { stdout, changes } = await guard(t, { value: '1', policy: 'DROP' }, 1000);
  assert.deepEqual(changes, []);
  assert.equal(stdout, '');
});

test('the guard sets the policy to DROP before it turns forwarding on', async (t) => {
  const { changes, value } = await guard(t, { value: '0', policy: 'ACCEPT' });
  assert.deepEqual(changes, ['iptables -w -P FORWARD DROP', 'sysctl -q -p /etc/sysctl.d/99-docker-ip-forward.conf']);
  assert.equal(value, '1');
});

test('the guard turns forwarding off when the policy is ACCEPT and it cannot set DROP', async (t) => {
  const { stdout, stderr, changes, value } = await guard(t, { value: '1', policy: 'ACCEPT', setExit: 1 }, 1000);
  assert.deepEqual(changes, ['iptables -w -P FORWARD DROP', 'sysctl -q -w net.ipv4.ip_forward=0']);
  assert.equal(value, '0');
  assert.equal(stdout, '');
  assert.match(stderr, /FORWARD DROP failed, so net\.ipv4\.ip_forward stays 0/);
});

test('the guard does not call sysctl when it cannot set DROP and forwarding is already off', async (t) => {
  const { changes, value } = await guard(t, { value: '0', policy: 'ACCEPT', setExit: 1 }, 1000);
  assert.ok(changes.length > 0 && changes.every((call) => call === 'iptables -w -P FORWARD DROP'), changes.join(', '));
  assert.equal(value, '0');
});

test('the guard adds the DOCKER-USER rule once when the chain has no rule', async (t) => {
  const { stdout, changes } = await guard(t, { value: '1', policy: 'DROP', dockerUser: 'empty' });
  assert.deepEqual(changes, [`iptables -w -I DOCKER-USER ${TUN_RULE}`]);
  assert.equal(stdout, 'ip-forward-guard: added the DOCKER-USER rule that drops new connections from tun+\n');
});

test('the guard waits without a message while Docker has not made the DOCKER-USER chain', async (t) => {
  const { stdout, stderr, changes } = await guard(t, { value: '1', policy: 'DROP', dockerUser: 'none' }, 1000);
  assert.deepEqual(changes, []);
  assert.equal(stdout, '');
  assert.equal(stderr, '');
});

test('the guard turns forwarding off and does not turn it on when it cannot add the DOCKER-USER rule', async (t) => {
  const { stderr, changes, value } = await guard(t, { value: '1', policy: 'DROP', dockerUser: 'empty', insertExit: 1 }, 1000);
  assert.deepEqual(changes, [`iptables -w -I DOCKER-USER ${TUN_RULE}`, 'sysctl -q -w net.ipv4.ip_forward=0']);
  assert.equal(value, '0');
  assert.match(stderr, /DOCKER-USER .* failed, so net\.ipv4\.ip_forward is turned off/);
});
