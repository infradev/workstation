// The paths and helpers that the checks of this repository share.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { parse } from 'yaml';

export const ROOT = join(import.meta.dirname, '..');
export const ANSIBLE = join(ROOT, 'ansible/workstation');
export const ANSIBLE_YML = join(ANSIBLE, 'ansible.yml');
export const DEBIAN_VARS = join(ANSIBLE, 'roles/debian/vars/main.yml');
export const DEBIAN_TASKS = join(ANSIBLE, 'roles/debian/tasks/main.yml');
export const TAREXE = join(ANSIBLE, 'roles/debian/tasks/tarexe.yml');
export const SSH_SERVER_TASKS = join(ANSIBLE, 'roles/debian/tasks/ssh_server.yml');
export const SSHD_DROPIN = join(ANSIBLE, 'roles/debian/files/sshd-workstation.conf');
export const IP_FORWARD_TASKS = join(ANSIBLE, 'roles/debian/tasks/ip_forward.yml');
export const IP_FORWARD_CONF = join(ANSIBLE, 'roles/debian/files/99-docker-ip-forward.conf');
export const IP_FORWARD_GUARD = join(ANSIBLE, 'roles/debian/files/ip-forward-guard');
export const IP_FORWARD_UNIT = join(ANSIBLE, 'roles/debian/files/ip-forward-guard.service');
export const INOTIFY_TASKS = join(ANSIBLE, 'roles/debian/tasks/inotify.yml');
export const INOTIFY_CONF = join(ANSIBLE, 'roles/debian/files/60-inotify.conf');
export const BASE_VARS = join(ANSIBLE, 'roles/base/vars/main.yml');
export const BASE_TASKS = join(ANSIBLE, 'roles/base/tasks/main.yml');
export const FINALIZE = join(ANSIBLE, 'roles/base/tasks/finalize.yml');
export const APM_YML = join(ANSIBLE, 'roles/base/files/apm.yml');
export const APM_LOCK = join(ANSIBLE, 'roles/base/files/apm.lock.yaml');
export const APM_TASKS = join(ANSIBLE, 'roles/base/tasks/apm_install.yml');
export const README = join(ROOT, 'README.md');
export const VERIFY_PROVISION = join(ROOT, 'tests/verify-provision.mts');
export const MACOS_VARS = join(ANSIBLE, 'roles/macos/vars/main.yml');
export const MACOS_TASKS = join(ANSIBLE, 'roles/macos/tasks/main.yml');
export const BASH_PROFILE = join(ANSIBLE, 'roles/base/templates/bash_profile.j2');
export const DIRENVRC = join(ANSIBLE, 'roles/base/templates/direnvrc.j2');
export const RENOVATE = join(ROOT, 'renovate.json');

export const read = (path: string): string => readFileSync(path, 'utf8');
export const yamlOf = (path: string): unknown => parse(read(path));

// A value of a parsed YAML document, found by its keys. Anything that is not there is undefined.
export const get = (value: unknown, ...keys: string[]): unknown =>
  keys.reduce<unknown>(
    (found, key) => (typeof found === 'object' && found !== null ? (found as Record<string, unknown>)[key] : undefined),
    value,
  );
export const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item) => item !== null && item !== undefined).map((item) => String(item)) : [];
export const entries = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null) : [];
export const keysOf = (value: unknown): string[] => (typeof value === 'object' && value !== null ? Object.keys(value) : []);

// Collects every failure of a check, so that one run names all of them.
export const failures = (): { fail: (message: string) => void; done: () => void } => {
  const found: string[] = [];
  return { fail: (message) => void found.push(message), done: () => assert.deepEqual(found, []) };
};

// A list is sorted when each item is not before the one above it, by the code units of the lower-cased text. The order does not depend on the locale.
export const isSorted = (items: string[]): boolean =>
  items.every((item, index) => index === 0 || (items[index - 1] ?? '').toLowerCase() <= item.toLowerCase());

// A folder for one test, removed when the test ends.
export const tempDir = (t: TestContext, prefix: string, parent = tmpdir()): string => {
  const dir = mkdtempSync(join(parent, prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// The first part of a text that a pattern matches, or an empty text.
export const section = (text: string, pattern: RegExp): string => pattern.exec(text)?.[0] ?? '';

// The files under a folder, as paths, without the folders that tools fill.
export const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '.ansible' || entry.name === 'node_modules') return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });

// The text of a file with its Jinja values for a machine: the home folder, the architecture of node, and the pins of tool_versions.
export const render = (text: string, home: string): string => {
  const versions = get(yamlOf(DEBIAN_VARS), 'tool_versions');
  return text
    .replace(/\{\{\s*local_home\s*\}\}/g, home)
    .replace(/\{\{\s*node_arch\s*\}\}/g, process.arch === 'x64' ? 'x64' : 'arm64')
    .replace(/\{\{\s*tool_versions\.([A-Za-z0-9_]+)\s*\}\}/g, (_match, key: string) => String(get(versions, key)));
};

// The `gh extension install <owner>/<name>` calls of finalize.yml, and the command of an extension (the name without the prefix gh-).
export const ghExtensionRepos = (): string[] => [...read(FINALIZE).matchAll(/gh extension install (\S+)/g)].map((match) => match[1] ?? '');
export const extensionCommand = (repo: string): string => (repo.split('/').pop() ?? '').replace(/^gh-/, '');

// The exports of bash_profile.j2 for Linux: the block for Darwin is dropped, and its else branch is kept.
export const linuxExports = (): { name: string; value: string }[] => {
  const kept: string[] = [];
  let inDarwin = false;
  let keep = false;
  for (const line of read(BASH_PROFILE).split('\n')) {
    if (/\{%-?\s*if ansible_facts\[[^\]]*\] == "Darwin"/.test(line)) {
      inDarwin = true;
      keep = false;
    } else if (inDarwin && /\{%-?\s*else/.test(line)) keep = true;
    else if (inDarwin && /\{%-?\s*endif/.test(line)) {
      inDarwin = false;
      keep = false;
    } else if (!inDarwin || keep) kept.push(line);
  }
  return kept.flatMap((line) => {
    const match = /^export ([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    return match ? [{ name: match[1] ?? '', value: match[2] ?? '' }] : [];
  });
};
