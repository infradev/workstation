// The wrapper aws-vpn-connect, run with a stand-in for aws-vpn-client.
import assert from 'node:assert/strict';
import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { ANSIBLE, tempDir } from './support.mts';

const script = join(ANSIBLE, 'roles/debian/files/aws-vpn-connect');

// STUB_MODE=sso opens the login URL through xdg-open and then reports Connected. STUB_MODE=never stays at NotConnected.
const stub = `#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const dir = process.env.STUB_DIR;
const state = dir + '/state';
appendFileSync(dir + '/calls', process.argv.slice(2).join(' ') + '\\n');
const [command] = process.argv.slice(2);
if (command === 'list-profiles') console.log(JSON.stringify([{ 'profile-name': 'known' }]));
else if (command === 'import-profile') console.log(JSON.stringify({ status: 'Success' }));
else if (command === 'connect' && process.env.STUB_MODE === 'sso') {
  spawnSync('xdg-open', ['https://login.example.test/saml?id=1']);
  spawnSync('sleep', ['1']);
  writeFileSync(state, 'Connected');
} else if (command === 'disconnect') writeFileSync(state, 'NotConnected');
else if (command === 'get-connection-status') {
  let current = 'NotConnected';
  try { current = readFileSync(state, 'utf8'); } catch {}
  console.log(JSON.stringify({ 'connection-status': current }));
}
`;

const machine = (t: TestContext) => {
  const work = tempDir(t, 'vpn-wrapper-');
  mkdirSync(join(work, 'bin'));
  mkdirSync(join(work, 'stub'));
  writeFileSync(join(work, 'bin/aws-vpn-client'), stub);
  chmodSync(join(work, 'bin/aws-vpn-client'), 0o755);
  const run = (args: string[], env: Record<string, string> = {}): SpawnSyncReturns<string> =>
    spawnSync(script, args, {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${join(work, 'bin')}:${process.env.PATH}`,
        STUB_DIR: join(work, 'stub'),
        STUB_MODE: 'sso',
        AWS_VPN_TIMEOUT: '20',
        ...env,
      },
    });
  const calls = (): string[] =>
    existsSync(join(work, 'stub/calls')) ? readFileSync(join(work, 'stub/calls'), 'utf8').trim().split('\n') : [];
  return { work, run, calls, state: join(work, 'stub/state') };
};

test('the wrapper is executable and jq is on PATH', () => {
  accessSync(script, constants.X_OK);
  assert.equal(spawnSync('jq', ['--version']).status, 0, 'jq is not on PATH');
});

test('connect prints the login URL, waits for Connected and ends with connected', (t) => {
  const { run } = machine(t);
  const result = run(['connect', 'known']);
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trim().split('\n');
  assert.ok(lines.includes('https://login.example.test/saml?id=1'), `no login URL: ${result.stdout}`);
  assert.equal(lines.at(-1), 'connected');
});

test('an open connection is not started again', (t) => {
  const { run, calls } = machine(t);
  assert.equal(run(['connect', 'known']).status, 0);
  const second = run(['connect', 'known']);
  assert.equal(second.status, 0);
  assert.equal(second.stdout.trim(), 'connected');
  assert.equal(calls().filter((call) => call.startsWith('connect')).length, 1);
});

test('an unknown profile is exit 2 with a message', (t) => {
  const { run } = machine(t);
  const result = run(['connect', 'unknown']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no profile named unknown/);
});

test('no connection within the time is exit 1 with a message', (t) => {
  const { run } = machine(t);
  const result = run(['connect', 'known'], { STUB_MODE: 'never', AWS_VPN_TIMEOUT: '3' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not connected after 3 s/);
});

test('disconnect ends the connection', (t) => {
  const { run, state } = machine(t);
  writeFileSync(state, 'Connected');
  assert.equal(run(['disconnect', 'known']).status, 0);
  assert.equal(run(['status', 'known']).stdout.trim(), 'NotConnected');
});

test('import passes the profile and the file to the client, and refuses a missing file', (t) => {
  const { run, calls, work } = machine(t);
  const file = join(work, 'file.ovpn');
  writeFileSync(file, 'client\n');
  assert.equal(run(['import', 'known', file]).status, 0);
  assert.ok(calls().includes(`import-profile --profile-name known --config-path ${file}`));
  assert.equal(run(['import', 'known', join(work, 'missing.ovpn')]).status, 2);
});

test('a wrong call is exit 2', (t) => {
  const { run } = machine(t);
  assert.equal(run([]).status, 2);
  assert.equal(run(['frobnicate', 'known']).status, 2);
});
