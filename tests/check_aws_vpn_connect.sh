#!/usr/bin/env bash
set -uo pipefail
# shellcheck source=tests/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

script="${ANSIBLE}/roles/debian/files/aws-vpn-connect"
command_exists jq || true
[[ -x "${script}" ]] || fail "${script} is not executable"

# A stand-in for aws-vpn-client. STUB_MODE=sso calls xdg-open with the login URL and then reports Connected, never stays at NotConnected.
work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT
mkdir "${work}/bin"
cat >"${work}/bin/aws-vpn-client" <<'STUB'
#!/usr/bin/env bash
state="${STUB_DIR}/state"
echo "$*" >>"${STUB_DIR}/calls"
case "$1" in
  list-profiles) echo '[{"profile-name": "known"}]' ;;
  import-profile) echo '{"status": "Success"}' ;;
  connect)
    if [[ "${STUB_MODE}" == sso ]]; then
      xdg-open "https://login.example.test/saml?id=1"
      sleep 1
      echo Connected >"${state}"
    fi
    ;;
  disconnect) echo NotConnected >"${state}" ;;
  get-connection-status) printf '{"connection-status": "%s"}\n' "$(cat "${state}" 2>/dev/null || echo NotConnected)" ;;
esac
STUB
chmod +x "${work}/bin/aws-vpn-client"

# Runs the script with the stand-in. STUB_DIR is fresh for each call unless the caller sets STATE.
run() {
  STUB_DIR="${work}/stub" STUB_MODE="${STUB_MODE:-sso}" PATH="${work}/bin:${PATH}" AWS_VPN_TIMEOUT="${AWS_VPN_TIMEOUT:-20}" \
    "${script}" "$@" 2>"${work}/err"
}
fresh() {
  rm -rf "${work}/stub"
  mkdir "${work}/stub"
}

fresh
out="$(run connect known)"
rc=$?
[[ "${rc}" -eq 0 ]] || fail "connect: exit ${rc}, not 0"
grep -qx 'https://login.example.test/saml?id=1' <<<"${out}" || fail "connect did not print the login URL: ${out}"
[[ "$(tail -n 1 <<<"${out}")" == connected ]] || fail "connect did not end with connected: ${out}"

# Already connected: no second connect call.
out="$(run connect known)"
rc=$?
[[ "${rc}" -eq 0 && "${out}" == connected ]] || fail "an open connection gave exit ${rc}: ${out}"
[[ "$(grep -c '^connect' "${work}/stub/calls")" -eq 1 ]] || fail "an open connection started another connect"

fresh
run connect unknown >/dev/null
rc=$?
[[ "${rc}" -eq 2 ]] || fail "an unknown profile gave exit ${rc}, not 2"
grep -q 'no profile named unknown' "${work}/err" || fail "an unknown profile gave no message"

fresh
STUB_MODE=never AWS_VPN_TIMEOUT=3 run connect known >/dev/null
rc=$?
[[ "${rc}" -eq 1 ]] || fail "no connection gave exit ${rc}, not 1"
grep -q 'not connected after 3 s' "${work}/err" || fail "no connection gave no message"

fresh
echo Connected >"${work}/stub/state"
run disconnect known >/dev/null
[[ "$(run status known)" == NotConnected ]] || fail "disconnect did not disconnect"

fresh
printf 'client\n' >"${work}/file.ovpn"
run import known "${work}/file.ovpn" >/dev/null
grep -q "^import-profile --profile-name known --config-path ${work}/file.ovpn\$" "${work}/stub/calls" || fail "import passed the wrong arguments"
run import known "${work}/missing.ovpn" >/dev/null
[[ $? -eq 2 ]] || fail "import of a missing file did not exit 2"

run >/dev/null
[[ $? -eq 2 ]] || fail "no arguments did not exit 2"
run frobnicate known >/dev/null
[[ $? -eq 2 ]] || fail "an unknown action did not exit 2"

finish "aws-vpn-connect ok"
