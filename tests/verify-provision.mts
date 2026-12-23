// Checks a provisioned Linux machine against the lists of the roles: packages, pinned binaries, archives, Krew plugins, pipx packages, gh
// extensions, files, folders, shell settings, the git identity and the groups of the user. Run it on a machine that `make run` provisioned:
//   pnpm run verify-provision
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, join } from 'node:path';
import {
  BASE_TASKS,
  BASE_VARS,
  DEBIAN_VARS,
  entries,
  extensionCommand,
  get,
  ghExtensionRepos,
  linuxExports,
  records,
  render,
  strings,
  yamlOf,
} from './support.mts';

const home = homedir();
const env: NodeJS.ProcessEnv = {
  ...process.env,
  PATH: `${home}/.local/bin:${home}/.krew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH ?? ''}`,
  TENV_ROOT: process.env.TENV_ROOT || `${home}/.local/share/tenv`,
  KREW_ROOT: process.env.KREW_ROOT || `${home}/.krew`,
};

const found: string[] = [];
const fail = (message: string): void => void found.push(message);

// What a command prints on stdout and stderr, and whether it exited with 0.
const run = (command: string, args: string[]): { out: string; ok: boolean } => {
  const result = spawnSync(command, args, { cwd: home, env, encoding: 'utf8', timeout: 20_000 });
  return { out: `${result.stdout ?? ''}${result.stderr ?? ''}`, ok: result.status === 0 };
};
const commandExists = (name: string): boolean => {
  const present = spawnSync('bash', ['-c', 'command -v "$1"', '_', name], { env, stdio: 'ignore' }).status === 0;
  if (!present) fail(`missing command ${name}`);
  return present;
};
const dpkgInstalled = (name: string): boolean => run('dpkg-query', ['-W', '-f', '${db:Status-Status}', name]).out === 'installed';
const packageInstalled = (name: string): boolean =>
  dpkgInstalled(name) || run('apt-get', ['-s', 'install', name]).out.includes('0 newly installed');
const reportsPin = (binary: string, pin: string): void => {
  if (!pin) {
    fail(`${binary} has no pin in the lists`);
    return;
  }
  const attempts = [['--version'], ['version', '--client', '--short'], ['version'], ['-v']];
  if (attempts.some((flags) => run(binary, flags).out.includes(pin))) return;
  fail(`${binary} did not report ${pin}`);
};
const exists = (path: string): boolean => existsSync(path);
const isDirectory = (path: string): boolean => exists(path) && statSync(path).isDirectory();
const isFile = (path: string): boolean => exists(path) && statSync(path).isFile();
const fileText = (path: string): string => (isFile(path) ? readFileSync(path, 'utf8') : '');

const debian = yamlOf(DEBIAN_VARS);
const base = yamlOf(BASE_VARS);
const pins = get(debian, 'tool_versions');
const pinOf = (name: string): string => {
  const pin = get(pins, name.replaceAll('-', '_'));
  return pin === undefined || pin === null ? '' : String(pin);
};

for (const item of strings(get(debian, 'packages'))) {
  const rendered = render(item, home);
  const [name = '', pin = ''] = rendered.split(/=(.*)/s);
  if (!packageInstalled(name)) fail(`package ${name} is not installed`);
  else if (pin) {
    const version = run('dpkg-query', ['-W', '-f', '${Version}', name]).out;
    if (!version.startsWith(pin)) fail(`package ${name} version is not ${pin}`);
  }
}

// Node.js is first on PATH, and the npm tools report their pins.
if (commandExists('node')) reportsPin('node', pinOf('node'));
if (commandExists('pnpm')) reportsPin('pnpm', pinOf('pnpm'));
if (commandExists('playwright-cli')) reportsPin('playwright-cli', String(get(base, 'playwright_cli', 'version') ?? ''));

for (const item of records(get(debian, 'remote_executables'))) {
  const name = String(item.name);
  const pin = pinOf(name);
  const binaries = records(item.binaries).map((binary) => String(binary.dest));
  for (const binary of binaries.length > 0 ? binaries : [name]) if (commandExists(binary) && pin) reportsPin(binary, pin);
}

for (const item of records(get(debian, 'commands'))) {
  const cmd = render(String(item.cmd), home);
  if (item.creates) {
    const creates = render(String(item.creates), home);
    if (!exists(creates)) fail(`missing ${creates}`);
  }
  const tenv = /tenv\s+(\S+)\s+install\s+(\S+)/.exec(cmd);
  if (tenv && commandExists(tenv[1] ?? '')) reportsPin(tenv[1] ?? '', tenv[2] ?? '');
  if (cmd.includes('aws/install')) commandExists('aws');
}

for (const item of records(get(debian, 'archives'))) {
  if (!item.creates) {
    fail(`the archive ${item.url} has no creates`);
    continue;
  }
  const creates = render(String(item.creates), home);
  if (!exists(creates)) fail(`missing ${creates}`);
  const name = basename(creates);
  if (name === 'nvm.sh') {
    if (!pinOf('nvm') || !run('bash', ['-c', `. "${creates}" && nvm --version`]).out.includes(pinOf('nvm')))
      fail(`nvm did not report ${pinOf('nvm')}`);
  }
  if (name === 'kubectl-krew' && commandExists('kubectl')) {
    if (!pinOf('krew') || !run('kubectl', ['krew', 'version']).out.includes(pinOf('krew'))) fail(`krew did not report ${pinOf('krew')}`);
  }
}

const krewList = run('kubectl', ['krew', 'list']).out;
for (const plugin of strings(get(base, 'krew_plugins'))) if (!krewList.includes(plugin)) fail(`krew plugin ${plugin} is not installed`);

for (const item of strings(get(debian, 'pipx_packages'))) {
  const spec = render(item, home);
  const [name = '', pin = ''] = spec.split(/==(.*)/s);
  if (commandExists(name) && pin) reportsPin(name, pin);
}

for (const item of strings(get(debian, 'remote_packages'))) {
  const url = render(item, home);
  const name = (url.split('/').pop() ?? '').split('_')[0]?.replace(/\.deb$/, '') ?? '';
  if (!commandExists(name)) continue;
  const pin = pinOf(name);
  if (pin && url.includes(pin)) reportsPin(name, pin);
}

for (const repo of ghExtensionRepos()) {
  const command = extensionCommand(repo);
  if (!run('gh', ['extension', 'list']).out.includes(repo)) fail(`gh extension ${repo} is not installed`);
  else if (!run('gh', [command, '--version']).ok) fail(`gh ${command} --version failed`);
}

const onDebian = (item: { os_family?: unknown }): boolean =>
  item.os_family === undefined || item.os_family === null || item.os_family === 'Debian';
for (const item of records(get(base, 'files'))) {
  if (onDebian(item) && !isFile(join(home, String(item.path)))) fail(`missing ${join(home, String(item.path))}`);
}
// A folder is a path, or a mapping with a path and an optional os_family.
const folders = (value: unknown): { path: string; os_family?: unknown }[] =>
  entries(value).flatMap((item) =>
    typeof item === 'string' ? [{ path: item }] : records([item]).map((entry) => ({ ...entry, path: String(entry.path) })),
  );
for (const entry of folders(get(base, 'directories'))) {
  if (onDebian(entry) && !isDirectory(join(home, entry.path))) fail(`missing directory ${entry.path}`);
}
for (const entry of folders(get(debian, 'directories'))) {
  const path = render(entry.path, home);
  if (!isDirectory(path)) fail(`missing directory ${path}`);
}

const bashrc = fileText(join(home, '.bashrc'));
for (const line of strings(get(base, 'bashrc_includes'))) if (!bashrc.includes(line)) fail(`.bashrc missing ${line}`);
const profile = fileText(join(home, '.bash_profile'));
for (const { name } of linuxExports()) if (name !== 'PATH' && !profile.includes(`${name}=`)) fail(`.bash_profile missing ${name}`);

const plugins = records(get(debian, 'tflint_plugins'));
if (plugins.length > 0) {
  const hcl = fileText(join(home, '.tflint.hcl'));
  if (!hcl) fail('missing .tflint.hcl');
  for (const plugin of plugins) if (!hcl.includes(`plugin "${plugin.plugin}"`)) fail(`.tflint.hcl missing ${plugin.plugin}`);
}

// The git identity is the one that the base role writes.
const gitTasks = records(yamlOf(BASE_TASKS)).filter((task) => typeof task['community.general.git_config'] === 'object');
const wanted = (key: string): string =>
  String(
    get(
      gitTasks.find((task) => get(task, 'community.general.git_config', 'name') === key),
      'community.general.git_config',
      'value',
    ),
  );
for (const [key, label] of [
  ['user.name', 'name'],
  ['user.email', 'email'],
] as const) {
  const actual = run('git', ['config', '--global', key]).out.trim();
  if (actual !== wanted(key)) fail(`git user.${label} is ${actual}, not ${wanted(key)}`);
}

const groups = run('id', ['-nG', userInfo().username]).out.trim().split(/\s+/);
for (const group of strings(get(debian, 'user_groups'))) if (!groups.includes(group)) fail(`user is not in group ${group}`);

if (found.length > 0) {
  console.error(`${found.length} provision check(s) failed:\n${found.join('\n')}`);
  process.exit(1);
}
console.log('provisioned tools and settings ok');
