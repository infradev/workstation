#!/usr/bin/env bash
set -uo pipefail
# shellcheck source=tests/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
require_yq

debian_dir="$(dirname "${DEBIAN_VARS}")"
executables=()
read_lines executables < <(yaml "${DEBIAN_VARS}" '.remote_executables[].name')
versions=()
read_lines versions < <(yaml "${DEBIAN_VARS}" '.tool_versions | keys | .[]')
packages=()
read_lines packages < <(yaml "${DEBIAN_VARS}" '.packages[]')
host_packages=()
read_lines host_packages < <(yaml "${DEBIAN_VARS}" '.host_packages[]')
krew_plugins=()
read_lines krew_plugins < <(yaml "${BASE_VARS}" '.krew_plugins[]')
manual_skills=()
read_lines manual_skills < <(yaml "${BASE_VARS}" '.ai.manual_skills[].name')
homebrew=()
read_lines homebrew < <(yaml "${MACOS_VARS}" '.homebrew[]')

while IFS= read -r repo; do
  [[ -n "${repo}" ]] || continue
  command_name="$(extension_command "${repo}")"
  if list_has "${command_name}" "${homebrew[@]}" \
    || list_has "${command_name}" "${executables[@]}" \
    || list_has "${command_name}" "${versions[@]}"; then
    fail "${repo} is also installed as ${command_name}"
  fi
done < <(gh_extension_repos)

assert_sorted "tool_versions keys" "${versions[@]}"
assert_sorted "remote_executables" "${executables[@]}"
assert_sorted "packages" "${packages[@]}"
assert_sorted "host_packages" "${host_packages[@]}"
assert_sorted "krew_plugins" "${krew_plugins[@]}"
assert_sorted "manual_skills" "${manual_skills[@]}"
assert_sorted "homebrew" "${homebrew[@]}"

while IFS=$'\t' read -r name url; do
  [[ -n "${name}" ]] || continue
  while [[ "${url}" =~ tool_versions\.([A-Za-z0-9_]+) ]]; do
    ref="${BASH_REMATCH[1]}"
    list_has "${ref}" "${versions[@]}" || fail "${name} url uses missing tool_versions.${ref}"
    url="${url#*tool_versions."${ref}"}"
  done
done < <(yaml "${DEBIAN_VARS}" '.remote_executables[] | [.name, .url] | @tsv')

x86_repo_names=""
arm_repo_names=""
for arch_file in "${debian_dir}"/*-*.yml; do
  base="$(basename "${arch_file}")"
  names="$(yaml "${arch_file}" '.repositories[].name')"
  # shellcheck disable=SC2086
  assert_sorted "${base} repositories" ${names}
  if [[ "${base}" == aarch64-* ]]; then
    if [[ -z "${arm_repo_names}" ]]; then
      arm_repo_names="${names}"
    elif [[ "${names}" != "${arm_repo_names}" ]]; then
      fail "${base} repository names differ"
    fi
  elif [[ -z "${x86_repo_names}" ]]; then
    x86_repo_names="${names}"
  elif [[ "${names}" != "${x86_repo_names}" ]]; then
    fail "${base} repository names differ"
  fi
done

# The tools of the software-factory repository (plugins/software-factory/tools/core.yaml and its bars).
for name in gitleaks osv-scanner shellcheck shfmt; do
  list_has "${name}" "${executables[@]}" || fail "${name} is not in remote_executables"
  list_has "${name}" "${homebrew[@]}" || fail "${name} is not in the homebrew list"
done
# The sandbox of a run needs these two on Linux.
for name in bubblewrap socat; do
  list_has "${name}" "${packages[@]}" || fail "${name} is not in packages"
done
for key in claude_code gitleaks node osv_scanner playwright_cli pnpm; do
  list_has "${key}" "${versions[@]}" || fail "tool_versions has no ${key}"
done
# The macOS pin of playwright-cli is the pin of the debian role.
[[ "$(yaml "${MACOS_VARS}" '.macos_tool_versions.playwright_cli')" == "$(yaml "${DEBIAN_VARS}" '.tool_versions.playwright_cli')" ]] || fail "the macOS pin of playwright-cli differs from tool_versions.playwright_cli"
# Claude Code is the one version that the factory tests, and apt holds it there.
list_has "claude-code={{ tool_versions.claude_code }}" "${packages[@]}" || fail "claude-code is not pinned to tool_versions.claude_code"
grep -q 'selection: hold' "${ANSIBLE}/roles/debian/tasks/main.yml" || fail "the debian role does not hold claude-code"

# An archive is unpacked in a private directory that ansible.builtin.tempfile makes, never in a fixed name of the shared /tmp.
TAREXE="${ANSIBLE}/roles/debian/tasks/tarexe.yml"
if grep -nE '"?/tmp/' "${TAREXE}" >/dev/null 2>&1; then
  fail "tarexe.yml uses a fixed path in /tmp"
fi
grep -q 'ansible.builtin.tempfile' "${TAREXE}" || fail "tarexe.yml does not unpack in a directory of ansible.builtin.tempfile"
grep -q 'always:' "${TAREXE}" || fail "tarexe.yml does not remove its temp directory when a task fails"

# A local act run never passes the token of the operator: the workflow runs the code of the branch in a container.
if grep -nE 'gh auth token' "${ROOT:-$(dirname "${ANSIBLE}")}/README.md" "${ROOT:-$(dirname "${ANSIBLE}")}/.github/workflows/workstation.yml" >/dev/null 2>&1; then
  fail "README.md or workstation.yml documents an act run with the token of gh auth token"
fi

# Renovate waits 3 days after a release, and only a patch update merges on its own.
renovate="${ROOT}/renovate.json"
[[ "$(yaml "${renovate}" '.minimumReleaseAge')" == "3 days" ]] || fail "renovate.json has no minimumReleaseAge of 3 days"
[[ "$(yaml "${renovate}" '[.packageRules[] | select(.matchUpdateTypes != null) | select((.matchUpdateTypes | contains(["minor","major"])) and .automerge == false and .platformAutomerge == false)] | length')" -ge 1 ]] || fail "renovate.json does not keep minor and major updates out of auto-merge"

# An npm tool is pinned by version, and the install goes through the node of the playbook.
if grep -nE '(npm (install|i) ).*(@latest|[[:space:]]-g[[:space:]][^@[:space:]]+([[:space:]]|$))' "${DEBIAN_VARS}" "${BASE_VARS}" >/dev/null 2>&1; then
  fail "an npm tool is not pinned by version"
fi
# An npx call names its package with an exact version: <package>@<x.y.z> or <package>@{{ npx_versions.<key> }}.
npx_keys=()
read_lines npx_keys < <(yaml "${BASE_VARS}" '.npx_versions | keys | .[]')
assert_sorted "npx_versions keys" "${npx_keys[@]}"
while IFS=$'\t' read -r key version; do
  [[ "${version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "npx_versions.${key} is not an exact version: ${version}"
done < <(yaml "${BASE_VARS}" '.npx_versions | to_entries | .[] | [.key, .value] | @tsv')
npx_call='(^|[^-[:alnum:]_])npx([[:space:]]+-[^[:space:]]+)*[[:space:]]+["'\'']?([$@[:alnum:]][^[:space:]"'\'']*)([[:space:]]*npx_versions\.([[:alnum:]_]+))?'
while IFS= read -r hit; do
  # A comment can name npx in prose.
  code="${hit#*:*:}"
  code="${code%%#*}"
  [[ "${code}" =~ ${npx_call} ]] || continue
  package="${BASH_REMATCH[3]}"
  key="${BASH_REMATCH[5]}"
  if [[ "${package}" == *[^@]@\{\{ ]]; then
    list_has "${key}" "${npx_keys[@]}" || fail "npx runs ${package%@*} with a version that is not in npx_versions in ${hit%%:*}"
  elif [[ ! "${package}" =~ [^@]@[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    fail "npx runs ${package} with no exact version in ${hit%%:*}"
  fi
done < <(grep -rnE --exclude-dir=.creds "${npx_call}" "${ROOT}/ansible" "${DEVCONTAINER}")

# Linux Mint is based on Ubuntu, so it uses the vars files of its Ubuntu release and has none of its own.
for mint_file in "${debian_dir}"/*-22.yml "${debian_dir}"/*-23.yml "${debian_dir}"/*-27.yml; do
  [[ ! -e "${mint_file}" ]] || fail "$(basename "${mint_file}") is a Linux Mint vars file: map Mint to its Ubuntu release"
done
# A Mint host maps by the Ubuntu codename of its os-release (noble is Ubuntu 24.04, resolute is Ubuntu 26.04), and each target has its vars files.
grep -q "UBUNTU_CODENAME" "${ANSIBLE}/ansible.yml" || fail "ansible.yml does not read UBUNTU_CODENAME for a Linux Mint host"
grep -qF "{'noble': '24', 'resolute': '26'}" "${ANSIBLE}/ansible.yml" || fail "ansible.yml does not map the Ubuntu codenames noble and resolute to 24 and 26"
for arch_file in x86_64-24 aarch64-24 x86_64-26 aarch64-26; do
  [[ -e "${debian_dir}/${arch_file}.yml" ]] || fail "${arch_file}.yml is missing, and a Linux Mint release maps to it"
done
grep -q 'ubuntu_major_version' "${ANSIBLE}/ansible.yml" || fail "ansible.yml does not map Linux Mint to its Ubuntu release"
grep -q 'ubuntu_major_version' "${ANSIBLE}/roles/debian/tasks/main.yml" || fail "the debian role does not use ubuntu_major_version"

# A package of `packages` with an exact version (`name=version`) is a pin. When the host has a newer one, apt stops with "Packages were
# downgraded" unless the task allows the downgrade, so `make run` would fail on every host that is ahead of its pin.
pinned=()
read_lines pinned < <(yaml "${DEBIAN_VARS}" '.packages[] | select(test("="))')
if [[ "${#pinned[@]}" -gt 0 ]]; then
  [[ "$(yaml "${ANSIBLE}/roles/debian/tasks/main.yml" '.[] | select(.name == "Install packages") | .apt.allow_downgrade')" == "true" ]] \
    || fail "the task Install packages has pinned packages (${pinned[*]}) and no allow_downgrade: true"
fi

finish "ansible vars ok"
