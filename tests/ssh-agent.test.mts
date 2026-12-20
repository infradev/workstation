// The ssh-agent section of the login profile: one agent, keys for a limited time, and reuse by a second shell.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { BASH_PROFILE, read, section } from './support.mts';

// The part between the markers of bash_profile.j2 is run with a throwaway key and a short lifetime.
const snippet = section(read(BASH_PROFILE), /^# ssh-agent: begin[\s\S]*?^# ssh-agent: end/m);

// A short path: the socket of the agent lives under ~/.ssh/agent, and a unix socket path is limited to about 100 bytes.
let home = '';

before(() => {
  home = mkdtempSync('/tmp/sshagent.');
  mkdirSync(join(home, '.ssh'));
  chmodSync(join(home, '.ssh'), 0o700);
  const keygen = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(home, '.ssh/id_test')]);
  assert.equal(keygen.status, 0, 'ssh-keygen did not make the throwaway key');
});

after(() => rmSync(home, { recursive: true, force: true }));

const profile = (script: string, lifetime: string): string[] =>
  spawnSync('bash', ['-c', script, '_', snippet], {
    env: { HOME: home, PATH: process.env.PATH ?? '', SSH_KEY_LIFETIME: lifetime },
    encoding: 'utf8',
  })
    .stdout.trim()
    .split(' ');

test('the profile has an ssh-agent section', () => {
  assert.ok(snippet.length > 0, 'bash_profile.j2 has no ssh-agent section between its markers');
});

test('the key is loaded for its lifetime and then gone', () => {
  // Prints the number of identities at once, the socket, and the number of identities after 2 seconds.
  const [now, socket, later] = profile(
    `eval "$1"
now=$(ssh-add -l 2>/dev/null | grep -c "^[0-9]")
sleep 2
later=$(ssh-add -l 2>/dev/null | grep -c "^[0-9]")
echo "\${now} \${SSH_AUTH_SOCK} \${later}"
ssh-agent -k >/dev/null 2>&1`,
    '1',
  );
  assert.equal(now, '1', `the key was not loaded into the agent (identities: ${now})`);
  assert.ok(socket, 'no agent was started');
  assert.equal(later, '0', `the key remains in the agent after its lifetime (identities: ${later})`);
});

test('a shell that already has an agent reuses it', () => {
  const [first, second] = profile(
    `eval "$(ssh-agent -s)" >/dev/null
first="\${SSH_AUTH_SOCK}"
eval "$1"
echo "\${first} \${SSH_AUTH_SOCK}"
ssh-agent -k >/dev/null 2>&1`,
    '60',
  );
  assert.ok(first && first === second, 'a shell with an agent started another one');
});

test('the default key lifetime is 8h', () => {
  assert.match(read(BASH_PROFILE), /SSH_KEY_LIFETIME:-8h/);
});
