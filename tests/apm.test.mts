// APM installs the skills, the MCP servers and the plugins without a hook. One file lists them, and no other list repeats them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APM_LOCK, APM_TASKS, APM_YML, BASE_VARS, FINALIZE, get, read, records, strings, yamlOf } from './support.mts';

const apm = yamlOf(APM_YML);
const tasks = records(yamlOf(APM_TASKS));
const dependencies = strings(get(apm, 'dependencies', 'apm'));
const ai = get(yamlOf(BASE_VARS), 'ai');

// The Composio plugin comes from the plugin repository and the Composio skill from the CLI repository. They are two things with one name.
const SAME_NAME_ON_PURPOSE = ['composio'];

const taskText = (task: Record<string, unknown>): string => JSON.stringify(task);
const indexOf = (pattern: RegExp): number => tasks.findIndex((task) => pattern.test(taskText(task)));

test('the APM version is pinned exactly, in the variables that Renovate reads', () => {
  assert.match(String(get(yamlOf(BASE_VARS), 'apm', 'version')), /^\d+\.\d+\.\d+$/);
});

test('the APM file has the executables key, and the playbook copies it before the first install, so that no hook deploys without a grant', () => {
  const executables = get(apm, 'executables');
  assert.ok(typeof executables === 'object' && executables !== null, 'apm.yml has no executables key');
  assert.deepEqual(
    Object.keys(executables).filter((key) => key !== 'allow'),
    [],
    'executables holds more than grants',
  );
  const copy = indexOf(/apm\.yml/);
  const install = indexOf(/apm install/);
  assert.ok(copy >= 0, 'no task writes apm.yml');
  assert.ok(install >= 0, 'no task runs apm install');
  assert.ok(copy < install, `the task that writes apm.yml (${copy}) runs after the first install (${install})`);
});

test('the lock file is committed and holds a commit for each dependency of the APM file', () => {
  const lock = records(get(yamlOf(APM_LOCK), 'dependencies'));
  const locked = new Set(lock.map((entry) => String(entry.repo_url).toLowerCase()));
  const declared = dependencies.map((dependency) => dependency.split('/').slice(0, 2).join('/').toLowerCase());
  assert.deepEqual(
    declared.filter((repo) => !locked.has(repo)),
    [],
    'a dependency has no entry in the lock file',
  );
  for (const entry of lock) assert.match(String(entry.resolved_commit), /^[0-9a-f]{40}$/, `${entry.repo_url} has no commit`);
});

test('each dependency of the APM file is listed once', () => {
  assert.deepEqual(
    dependencies.filter((name, i) => dependencies.indexOf(name) !== i),
    [],
  );
});

test('the ai variable holds only the Claude Code plugins, and each marketplace is pinned to a commit', () => {
  assert.deepEqual(Object.keys((ai ?? {}) as Record<string, unknown>).sort(), ['marketplaces', 'plugins']);
  for (const marketplace of records(get(ai, 'marketplaces')))
    assert.match(String(marketplace.ref), /^[0-9a-f]{40}$/, `${marketplace.repo} is not pinned to a commit`);
});

test('the lists that APM replaced are gone from finalize.yml', () => {
  const finalize = read(FINALIZE);
  for (const removed of ['manual_skills', 'cursor_mcp_servers', 'cursor-agent plugin marketplace add', 'Clone manual'])
    assert.ok(!finalize.includes(removed), `finalize.yml has ${removed}`);
});

test('a name is not both a Claude Code plugin and a dependency of the APM file', () => {
  const names = dependencies
    .map((dependency) => (dependency.split('/').pop() ?? '').toLowerCase())
    .filter((name) => !SAME_NAME_ON_PURPOSE.includes(name));
  const twice = strings(get(ai, 'plugins')).filter((plugin) => names.includes((plugin.split('@')[0] ?? '').toLowerCase()));
  assert.deepEqual(twice, []);
});

test('the first run removes the skill folders of the old clone tasks before APM installs', () => {
  const remove = indexOf(/state.*absent/);
  const install = indexOf(/apm install/);
  assert.ok(remove >= 0, 'no task removes the old skill folders');
  assert.ok(remove < install, 'the removal runs after the first install');
  assert.match(taskText(tasks[remove] ?? {}), /apm_lock_before/, 'the removal is not limited to the first run');
});

test('every apm install of the playbook is a frozen replay', () => {
  const installs = JSON.stringify(tasks).match(/apm install[^"]*/g) ?? [];
  assert.ok(installs.length > 0, 'no apm install task');
  assert.deepEqual(
    installs.filter((command) => !command.includes('--frozen')),
    [],
  );
});

test('the Renovate comment sits on the line above the APM version', () => {
  assert.match(read(BASE_VARS), /# renovate: datasource=pypi depName=apm-cli\n\s+version: "\d+\.\d+\.\d+"/);
});
