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

# The apt repositories are one list in main.yml. A repository that follows the release names {{ ubuntu_codename }}, never a codename of
# ansible.yml, and no vars file exists for one architecture or release.
repository_names=()
read_lines repository_names < <(yaml "${DEBIAN_VARS}" '.repositories[].name')
assert_sorted "repositories" "${repository_names[@]}"
codenames=()
read_lines codenames < <(grep -oE "'[a-z]+': '[0-9]+'" "${ANSIBLE}/ansible.yml" | cut -d"'" -f2)
while IFS=$'\t' read -r name uris suites signed_by; do
  [[ -n "${uris}" && -n "${suites}" && -n "${signed_by}" ]] || fail "repository ${name} has no uris, suites or signed_by"
  ! list_has "${suites}" "${codenames[@]}" || fail "repository ${name} names the suite ${suites}: use {{ ubuntu_codename }}"
done < <(yaml "${DEBIAN_VARS}" '.repositories[] | [.name, .uris, .suites, .signed_by] | @tsv')
for extra in "${debian_dir}"/*-*.yml; do
  [[ ! -e "${extra}" ]] || fail "$(basename "${extra}") is a vars file for one architecture or release: the repositories belong in main.yml"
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
done < <(grep -rnE "${npx_call}" "${ROOT}/ansible")

# A Mint host maps by the Ubuntu codename of its os-release, and the releases that map names are the releases that the Debian role supports.
grep -q "UBUNTU_CODENAME" "${ANSIBLE}/ansible.yml" || fail "ansible.yml does not read UBUNTU_CODENAME for a Linux Mint host"
mapped_majors="$(grep -oE "'[a-z]+': '[0-9]+'" "${ANSIBLE}/ansible.yml" | cut -d"'" -f4 | sort | paste -sd, -)"
supported_majors="$(yaml "${DEBIAN_VARS}" '.supported_ubuntu_majors | sort | join(",")')"
[[ "${mapped_majors}" == "${supported_majors}" ]] || fail "ansible.yml maps the Ubuntu releases ${mapped_majors} and supported_ubuntu_majors is ${supported_majors}"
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
