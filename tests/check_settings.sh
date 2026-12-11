#!/usr/bin/env bash
set -uo pipefail
# shellcheck source=tests/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
require_yq

dockerfile="${DEVCONTAINER}/Dockerfile"
devcontainer_json="${DEVCONTAINER}/devcontainer.json"
env_file="${DEVCONTAINER}/.env"
user="$(json_value "${devcontainer_json}" remoteUser)"
home="/home/${user}"

while IFS= read -r arg; do
  [[ -n "${arg}" ]] || continue
  [[ -n "$(env_value "${env_file}" "${arg}")" ]] || fail ".env missing ${arg}"
done < <(sed -nE 's/^ARG[[:space:]]+([A-Z0-9_]+).*/\1/p' "${dockerfile}")

while IFS= read -r key; do
  [[ -n "${key}" ]] || continue
  case "${key}" in
    *_VERSION|*TOKEN*|*SECRET*) fail ".env has version or secret key ${key}" ;;
  esac
done < <(sed -nE 's/^([A-Z0-9_]+)=.*/\1/p' "${env_file}")

grep -q "USER ${user}" "${dockerfile}" || fail "Dockerfile USER is not remoteUser ${user}"

copied=" "
while IFS= read -r dest; do
  [[ -n "${dest}" ]] || continue
  copied+="${dest##*/} "
done < <(sed -nE 's/^COPY[[:space:]]+[^[:space:]]+[[:space:]]+([^[:space:]]+).*/\1/p' "${dockerfile}")

for key in postCreateCommand postStartCommand; do
  command_name="$(json_value "${devcontainer_json}" "${key}")"
  [[ "${copied}" == *" ${command_name} "* ]] || fail "${key} ${command_name} is not installed by the Dockerfile"
done

while read -r name value; do
  [[ -n "${name}" ]] || continue
  value="${value%\"}"
  value="${value#\"}"
  value="${value%\'}"
  value="${value#\'}"
  case "${name}" in
    TENV_*|TF_*) ;;
    *) continue ;;
  esac
  expected="${value//\$HOME/${home}}"
  actual="$(json_value "${devcontainer_json}" "${name}")"
  [[ "${actual}" == "${expected}" ]] || fail "containerEnv ${name}=${actual}, ansible template has ${expected}"
done < <(linux_exports)

claude_path="$(yaml "${BASE_VARS}" '.files[] | select(.path | test("CLAUDE.md$")) | select(.os_family == null or .os_family == "Debian") | .path' | head -n 1)"
if [[ -n "${claude_path}" ]] && grep -q '"CLAUDE_CONFIG_DIR"' "${devcontainer_json}"; then
  expected="${home}/${claude_path%/*}"
  actual="$(json_value "${devcontainer_json}" CLAUDE_CONFIG_DIR)"
  [[ "${actual}" == "${expected}" ]] || fail "CLAUDE_CONFIG_DIR=${actual}"
fi

# The default Dev Container is not privileged: the project code in it must not have a path to the Docker host.
# The Docker-in-Docker feature marks a container privileged by itself, so it is not a default feature either.
# A project that needs Docker or kind inside opts in with compose.dind.yaml (see README.md).
compose="${DEVCONTAINER}/compose.yaml"
grep -qE '^[[:space:]]*privileged:[[:space:]]*true' "${compose}" && fail "compose.yaml makes the Dev Container privileged"
grep -q 'docker-in-docker' "${devcontainer_json}" && fail "devcontainer.json installs the Docker-in-Docker feature, which makes the container privileged"
[[ -f "${DEVCONTAINER}/compose.dind.yaml" ]] || fail "compose.dind.yaml, the opt-in for Docker inside the container, is missing"
grep -qE '^[[:space:]]*privileged:[[:space:]]*true' "${DEVCONTAINER}/compose.dind.yaml" || fail "compose.dind.yaml does not make the container privileged"

# The folder that holds the definition of the container is read-only inside it. The editor runs the lifecycle commands of
# devcontainer.json on the host, so code in the container must not be able to change that file.
grep -qE '^[[:space:]]*-[[:space:]]*\./:/workspaces/project/\.devcontainer:ro' "${compose}" || fail "compose.yaml does not mount .devcontainer read-only inside the container"

finish "devcontainer settings ok"
