#!/usr/bin/env bash
set -uo pipefail
# shellcheck source=tests/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

# layout_uv puts the bin folder of ./.venv first on PATH. A .venv that a repository tracks, or that is a link, came from
# somebody else, and its programs would then run in place of the system ones. The prompt calls git by the system path
# for the same reason. The function is read from the template and run with stubs of the direnv library.
direnvrc="${ANSIBLE}/roles/base/templates/direnvrc.j2"
body="$(sed -n '/^layout_uv() {/,/^}/p' "${direnvrc}")"
[[ -n "${body}" ]] || fail "layout_uv is not in ${direnvrc}"

work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT

# Prints on-path or not-on-path for the .venv of the folder, and exits with the status of layout_uv.
run_layout() {
  (
    cd "$1" || exit 99
    # The stubs are called by layout_uv, which the eval below defines.
    # shellcheck disable=SC2329
    has() { command -v "$1" >/dev/null 2>&1; }
    # shellcheck disable=SC2329
    log_error() { echo "error: $*" >&2; }
    # shellcheck disable=SC2329
    log_status() { :; }
    # shellcheck disable=SC2329
    PATH_add() { PATH="$1:${PATH}"; }
    # shellcheck disable=SC2329
    uv() {
      local dir="${!#}"
      mkdir -p "${dir}/bin"
    }
    eval "${body}"
    layout_uv
    status=$?
    case ":${PATH}:" in *":$1/.venv/bin:"*) echo on-path ;; *) echo not-on-path ;; esac
    exit "${status}"
  ) 2>/dev/null
}

fresh="${work}/fresh"
mkdir -p "${fresh}" && git -C "${fresh}" init -q
[[ "$(run_layout "${fresh}")" == "on-path" ]] || fail "layout_uv does not put a new .venv of the user on PATH"

tracked="${work}/tracked"
mkdir -p "${tracked}/.venv/bin" && git -C "${tracked}" init -q
echo 'echo planted' > "${tracked}/.venv/bin/git" && git -C "${tracked}" add .venv
out="$(run_layout "${tracked}")"; status=$?
[[ "${out}" == "not-on-path" ]] || fail "layout_uv puts a .venv that git tracks on PATH"

linked="${work}/linked"
mkdir -p "${linked}" "${work}/elsewhere/bin" && git -C "${linked}" init -q
ln -s "${work}/elsewhere" "${linked}/.venv"
[[ "$(run_layout "${linked}")" == "not-on-path" ]] || fail "layout_uv puts a .venv that is a link on PATH"

grep -q 'command -p git' "${BASH_PROFILE}" || fail "the prompt in bash_profile.j2 does not call git by the system path (command -p git)"

finish "direnvrc ok"
