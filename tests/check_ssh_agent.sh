#!/usr/bin/env bash
set -uo pipefail
# shellcheck source=tests/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

# The login profile loads the keys of ~/.ssh into one agent for a limited time, and a second shell reuses that agent.
# The part between the markers of bash_profile.j2 is run here with a throwaway key and a one second lifetime.
snippet="$(sed -n '/^# ssh-agent: begin/,/^# ssh-agent: end/p' "${BASH_PROFILE}")"
[[ -n "${snippet}" ]] || { fail "bash_profile.j2 has no ssh-agent section between its markers"; finish "ssh agent check"; }

# A short path: the socket of the agent lives under ~/.ssh/agent and a unix socket path is limited to about 100 bytes.
work="$(mktemp -d /tmp/sshagent.XXXXXX)"
trap 'rm -rf "${work}"' EXIT
mkdir -p "${work}/.ssh" && chmod 700 "${work}/.ssh"
ssh-keygen -q -t ed25519 -N "" -f "${work}/.ssh/id_test" >/dev/null

run_profile() {
  # $1: the lifetime. Prints the number of identities at once, the socket, and the number of identities after 2 seconds.
  # The single quotes are intended: the inner shell expands the variables.
  # shellcheck disable=SC2016
  env -i HOME="${work}" PATH="${PATH}" SSH_KEY_LIFETIME="$1" bash -c '
    eval "$1"
    now=$(ssh-add -l 2>/dev/null | grep -c "^[0-9]")
    sleep 2
    later=$(ssh-add -l 2>/dev/null | grep -c "^[0-9]")
    echo "${now} ${SSH_AUTH_SOCK} ${later}"
    ssh-agent -k >/dev/null 2>&1
  ' _ "${snippet}"
}

read -r now socket later < <(run_profile 1)
[[ "${now}" == "1" ]] || fail "the key was not loaded into the agent (identities: ${now})"
[[ -n "${socket}" ]] || fail "no agent was started"
[[ "${later}" == "0" ]] || fail "the key is still in the agent after its lifetime (identities: ${later})"

# A shell that already has an agent reuses it and starts none.
# The single quotes are intended: the inner shell expands the variables.
# shellcheck disable=SC2016
reuse="$(env -i HOME="${work}" PATH="${PATH}" SSH_KEY_LIFETIME=60 bash -c '
  eval "$(ssh-agent -s)" >/dev/null
  first="${SSH_AUTH_SOCK}"
  eval "$1"
  echo "${first} ${SSH_AUTH_SOCK}"
  ssh-agent -k >/dev/null 2>&1
' _ "${snippet}")"
read -r first second <<<"${reuse}"
[[ -n "${first}" && "${first}" == "${second}" ]] || fail "a shell with an agent started another one"

grep -q 'SSH_KEY_LIFETIME:-8h' "${BASH_PROFILE}" || fail "the default key lifetime is not 8h"

finish "ssh agent ok"
