// layout_uv of the direnv library, and the prompt of the login profile.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { BASH_PROFILE, DIRENVRC, read, section, tempDir } from './support.mts';

// layout_uv puts the bin folder of ./.venv first on PATH. A .venv that a repository tracks, or that is a link, came from somebody else,
// and its programs would then run in place of the system ones. The function is read from the template and run with stubs of the direnv library.
const body = section(read(DIRENVRC), /^layout_uv\(\) \{[\s\S]*?^\}/m);

const harness = `
cd "$1" || exit 99
has() { command -v "$1" >/dev/null 2>&1; }
log_error() { echo "error: $*" >&2; }
log_status() { :; }
PATH_add() { PATH="$1:\${PATH}"; }
uv() { local dir="\${!#}"; mkdir -p "\${dir}/bin"; }
eval "$2"
layout_uv
status=$?
case ":\${PATH}:" in *":$1/.venv/bin:"*) echo on-path ;; *) echo not-on-path ;; esac
exit "$status"
`;

const git = (dir: string, ...args: string[]): void => void execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore' });

// Prints on-path or not-on-path for the .venv of the folder.
const layout = (dir: string): string => spawnSync('bash', ['-c', harness, '_', dir, body], { cwd: dir, encoding: 'utf8' }).stdout.trim();

test('layout_uv is in the template', () => {
  assert.ok(body.length > 0, `layout_uv is not in ${DIRENVRC}`);
});

test('layout_uv puts a new .venv of the user on PATH', (t) => {
  const fresh = join(tempDir(t, 'direnvrc-'), 'fresh');
  mkdirSync(fresh);
  git(fresh, 'init', '-q');
  assert.equal(layout(fresh), 'on-path');
});

test('layout_uv keeps a .venv that git tracks off PATH', (t) => {
  const tracked = join(tempDir(t, 'direnvrc-'), 'tracked');
  mkdirSync(join(tracked, '.venv/bin'), { recursive: true });
  git(tracked, 'init', '-q');
  writeFileSync(join(tracked, '.venv/bin/git'), 'echo planted\n');
  git(tracked, 'add', '.venv');
  assert.equal(layout(tracked), 'not-on-path');
});

test('layout_uv keeps a .venv that is a link off PATH', (t) => {
  const dir = tempDir(t, 'direnvrc-');
  const linked = join(dir, 'linked');
  mkdirSync(linked);
  mkdirSync(join(dir, 'elsewhere/bin'), { recursive: true });
  git(linked, 'init', '-q');
  symlinkSync(join(dir, 'elsewhere'), join(linked, '.venv'));
  assert.equal(layout(linked), 'not-on-path');
});

test('the prompt calls git by the system path', () => {
  assert.match(read(BASH_PROFILE), /command -p git/, 'the prompt in bash_profile.j2 does not call git by the system path (command -p git)');
});

// The factory section of the login profile puts the scripts folder of the release worktree on PATH, when the folder exists.
const factorySection = section(read(BASH_PROFILE), /^# software-factory: begin[\s\S]*?^# software-factory: end/m);
const FACTORY_SCRIPTS = 'projects/software-factory-release/plugins/software-factory/scripts';

// Prints the first entry of PATH after the section ran with the given home folder.
const firstOnPath = (home: string): string =>
  spawnSync('bash', ['-c', 'PATH=/usr/bin:/bin; eval "$1"; echo "${PATH%%:*}"', '_', factorySection], {
    env: { HOME: home, PATH: '/usr/bin:/bin' },
    encoding: 'utf8',
  }).stdout.trim();

test('the profile puts the scripts folder of the factory release first on PATH when it exists', (t) => {
  assert.ok(factorySection.length > 0, 'bash_profile.j2 has no software-factory section between its markers');
  const home = tempDir(t, 'factory-path ');
  mkdirSync(join(home, FACTORY_SCRIPTS), { recursive: true });
  assert.equal(firstOnPath(home), join(home, FACTORY_SCRIPTS));
});

test('the profile leaves PATH alone on a host with no factory release folder', (t) => {
  assert.equal(firstOnPath(tempDir(t, 'factory-path ')), '/usr/bin');
});
