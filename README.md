# workstation

Ansible playbook that installs one infrastructure toolchain on a Mac and an Ubuntu host. The playbook is the list of tools. The setup documentation is in `docs/workstation.md` of the `software-factory` repository: the order on a new machine, the supported hosts, how each kind of AI part is installed, and the steps that stay manual. This repository holds the roles, the lists and the tests.

## Provision

The playbook runs on macOS (Apple silicon or Intel) and on Ubuntu. The account that runs it must be able to `sudo`. The first run has no passwordless sudo yet. Later runs find the drop-in in `/etc/sudoers.d` and do not ask for the password.

```sh
cd ansible/workstation
make install   # the community.general collection
make run       # ansible-playbook -i inventory ansible.yml
```

`make run` gathers facts, applies `base`, then `debian` or `macos` from `ansible_os_family`, then `roles/base/tasks/finalize.yml`. Finalize installs the Claude Code plugins, the skills and the MCP server of Cursor (APM), the `gh act` extension, pre-commit, graphify, the Krew plugins, playwright-cli at `playwright_cli.version` with its Chromium, and the Cursor extensions.

For a headless host run `make run EXTRA="--skip-tags gui -e export_github_token=false"`. `EXTRA` passes flags to `ansible-playbook`.

A cloud image usually accepts SSH as `ubuntu`. Create the workstation user before the playbook runs:

```sh
cd ansible/workstation
make bootstrap-user HOST=1.2.3.4
```

`REMOTE_USER` defaults to `ubuntu`. The command creates `alex` when that account is missing, copies `authorized_keys` from the user you SSH in as, locks the password with `passwd -l`, and writes a `NOPASSWD` sudoers drop-in. Connect with Cursor Remote SSH as `alex@HOST`, clone this repository under that home directory, then run `make install` and `make run` there.

## Steps that only a person can do

Each of these needs an account login or a secret, so the playbook cannot do it. It prints the steps of the system at the end of every run, from `manual_steps`, and this table has the same rows.

| Step | System | Command | Check | Why a person does it |
| --- | --- | --- | --- | --- |
| Tailscale login | Debian | `sudo tailscale up` | tailscale status | the login opens a link for the account of the owner |
| GitHub login | Debian | `gh auth login` | gh auth status | the gh extension `nektos/gh-act` needs a login, and the login is an account step |
| RustDesk permanent password | Debian | `sudo rustdesk --password <password>` | another machine connects with the password | the password is a secret |
| RustDesk direct IP access | Debian | turn on direct IP access in the RustDesk settings | another machine connects with the Tailscale address of the host | it is a setting of the app |
| Tailscale login | Darwin | open the Tailscale app and sign in | the menu bar icon shows that it is connected | the login opens a link for the account of the owner |
| GitHub login | Darwin | `gh auth login` | gh auth status | the gh extension `nektos/gh-act` needs a login, and the login is an account step |
| RustDesk permissions and password | Darwin | open RustDesk, grant the permissions that macOS asks for, and set the permanent password in its settings | another machine connects with the password | macOS asks the user for each permission, and the password is a secret |

The SSH key of the laptop must be in `~/.ssh/authorized_keys` of a Linux host before the first run, for example with `ssh-copy-id`. The playbook refuses to turn password login off without it.

## Layout

```text
ansible/workstation/     the playbook, the local inventory and the Makefile
  roles/base/            home layout, shell, git, editor, Claude Code, Cursor and APM
  roles/debian/          apt repositories, packages, GitHub binaries, tenv
  roles/macos/           Homebrew formulae and casks
.github/                 the workstation and lint workflows and the setup action
tests/                   TypeScript checks of the lists, the templates and this map
README.md                this map
package.json, pnpm-lock.yaml   the scripts and the lock of the pnpm packages
tsconfig.json, tsconfig.base.json, biome.json   the type check and the lint and format rules
renovate.json            Saturday version updates
requirements.yml         the Ansible collections
.pre-commit-config.yaml, .markdownlint.yaml, .yamllint.yaml, .ansible-lint, .editorconfig, .gitignore   lint hooks and editor settings
.actrc, .node-version    the runner image of act and the Node.js version
```

## Lists

The role variables are the lists. The playbook and `tests/verify-provision.mts` read them, so a pin that changes only in this README would be wrong. Edit the file, not the README. `tests/readme.test.mts` fails when a list is missing here.

| Concern | Lists | File |
| --- | --- | --- |
| Home folders, files and templates, lines of `.bashrc`, repositories to clone | `directories`, `files`, `bashrc_includes`, `git_repos`, `repos` | `roles/base/vars/main.yml` |
| Editor settings and extensions for every OS, the pin of playwright-cli | `vscode`, `playwright_cli` | `roles/base/vars/main.yml` |
| User settings of Claude Code and Cursor | `claude_user_settings`, `claude_statusline`, `cursor_cli_settings` | `roles/base/vars/main.yml` |
| Claude Code plugins: marketplaces pinned to a commit (the official one follows `main`, because Claude Code cannot pin it), and plugin ids | `ai` | `roles/base/vars/main.yml` |
| The steps that only a person can do | `manual_steps` | `roles/base/vars/main.yml` |
| Skills and the Cursor MCP server: the APM version, and the replaced skill folders that the first run removes | `apm`, `replaced_skill_folders` | `roles/base/vars/main.yml` |
| The APM file and its lock file | the two files are the lists | `roles/base/files/apm.yml`, `roles/base/files/apm.lock.yaml` |
| Krew plugins and `npx` tools | `krew_plugins`, `npx_versions` | `roles/base/vars/main.yml` |
| Ubuntu releases and architectures that the role supports, apt repositories, packages, the packages for a host with a screen (apt packages and `.deb` files, with the architectures that their publisher builds for) | `supported_ubuntu_majors`, `supported_architectures`, `repositories`, `packages`, `desktop_packages` | `roles/debian/vars/main.yml` |
| Ubuntu downloads and installs: `.deb` files, GitHub release binaries and tarballs, npm and pipx packages, tflint rulesets, pinned versions | `remote_packages`, `remote_executables`, `archives`, `npm_packages`, `pipx_packages`, `tflint_plugins`, `tool_versions` | `roles/debian/vars/main.yml` |
| Homebrew formulae and casks | `homebrew`, `homebrew_cask` | `roles/macos/vars/main.yml` |

The files of the table are the places to edit. A new Ubuntu release needs its entry in the list of supported releases and in the codename map of `ansible/workstation/ansible.yml`. The git identity is in the `git_config` tasks of `roles/base/tasks/main.yml`.

On Ubuntu the Debian role installs the cloud CLIs (AWS, Azure, gcloud, GitHub, GitLab, Session Manager), Kubernetes tools (kubectl, from the Google Cloud CLI, whose package picks the kubectl that fits each cluster; Helm, helmfile, kind, k9s, Krew, kubectx, stern, Argo CD, aws-iam-authenticator), Terraform tools (tenv with pinned Terraform, Terragrunt and Terramate, tflint with the AWS, Azure and GCP rulesets, terraform-docs, infracost, checkov, tfsec, terrascan, sops) and the shell utilities (direnv, nvm, uv, yq, hadolint, trivy, jq, tmux). OpenSSH, certbot, Docker CE and its plugins are apt packages. On a host with the tag `gui` on `x86_64`, which gets the AWS VPN Client, `roles/debian/tasks/ip_forward.yml` keeps `net.ipv4.ip_forward` at 1 for Docker: `/etc/sysctl.d/99-docker-ip-forward.conf` sets it at boot, and the service `ip-forward-guard` sets it again within 2 seconds after the client or a person sets 0 (`systemctl stop ip-forward-guard` stops it until the next boot or playbook run). Docker sets the IPv4 `FORWARD` policy to `DROP` only when it turns forwarding on itself, so the guard keeps the policy at `DROP` from before `systemd-sysctl.service`, and turns forwarding off when it cannot set `DROP`. It also adds a `DOCKER-USER` rule that drops new connections that come in on `tun+`, so that a peer of the VPN cannot reach a published port of a container, and turns forwarding off when it cannot add the rule. On every Debian-family host, `roles/debian/tasks/inotify.yml` writes `/etc/sysctl.d/60-inotify.conf` with `fs.inotify.max_user_watches = 524288` and `fs.inotify.max_user_instances = 1024`, and loads it when a live value differs, so that the file watchers of an editor and a few agents do not stop with `ENOSPC`. tenv comes from the tofuutils Cloudsmith apt repository at its pinned version. On Ubuntu and on macOS, tenv installs Terraform at its pin in `roles/debian/vars/main.yml` and makes it the default, so that `terraform version` in a folder with no version file does not ask to install a version. The macOS role reads that one pin from the Debian vars. On macOS the Homebrew lists cover the same CLI surface, plus casks for Docker Desktop, Cursor, Claude, gcloud and the desktop apps. Finalize installs the Cursor extensions in one task with the tag `gui`: on macOS and on Ubuntu, `cursor --install-extension` installs the common and the client extensions (`vscode.extensions.common` and `vscode.extensions.client`) into the local Cursor app. A run with `--skip-tags gui` does not call it. On Ubuntu over SSH the common extensions install through the remote Cursor CLI once it exists, which the first Remote SSH connect creates. The client extensions (`anysphere.remote-ssh` and `anysphere.remote-containers`, the remote extensions of Cursor) go only to the local app. The `grok-build` command of the `cursor` package is the same app, with the same extensions.

On Ubuntu, the Debian role installs `tailscale` from the repository of Tailscale. The login is a step for a person (see Steps that only a person can do). The role also installs `openssh-server` and sets it up in `roles/debian/tasks/ssh_server.yml`: it turns password login off, turns X11 forwarding on for `ssh -X`, and turns Tailscale SSH off, because Tailscale SSH answers on port 22 of the Tailscale address and does not forward X11. It refuses to turn password login off when `~/.ssh/authorized_keys` has no key, and it checks with `sshd -T` that no other file overrides the two settings.

RustDesk reaches the desktop of a host from another machine. The Debian role installs the `.deb` of the pinned release, and the macOS role installs the cask. It shares the live desktop of the user, so the host needs a logged-in graphical session.

## What the playbook writes

The `base` role writes these under `$HOME`:

- `.bash_profile` and `.bash_aliases`, both sourced from `.bashrc`.
- `.config/direnv/direnvrc` and `projects/.envrc.example`.
- `home.code-workspace`, with the folders `.` and `projects` and the settings block of the current OS. Open it in Cursor, locally or over Remote SSH, for one workspace over the home folder and `~/projects`.
- `.claude/CLAUDE.md`, with `force: false`. A later tool may append to it, and a second run leaves the file in place.
- `.cursor/rules/workstation.mdc` with `alwaysApply: true` and the same instructions. The local Cursor app loads that file, on macOS and on an Ubuntu host with a screen.

Git commits use `Alexandre Souza` and `alexandre@infradev.com.br`, written into `~/.gitconfig`. The role also sets `core.editor` to `vim` and clones this repository into `~/projects/infradev/repos/workstation` (no update, errors ignored).

Finalize turns off agent signatures. `~/.claude/settings.json` gets `includeCoAuthoredBy` set to false, and `~/.cursor/cli-config.json` gets `attributeCommitsToAgent` and `attributePRsToAgent` set to false. Other keys in those files stay. The playbook cannot turn off attribution in the Cursor IDE: open Cursor Settings, then Source Control, then Attribution, and turn off Commit Attribution (the switch for "Mark Agent commits as 'Made with Cursor'") and PR Attribution. The playbook prints this reminder.

After it registers each marketplace at its commit and installs each plugin, finalize copies `caveman-statusline.sh` into `~/.claude/hooks/` and `ponytail-statusline.sh` into `~/.claude/`, and sets `statusLine` in `~/.claude/settings.json` when both scripts exist. It runs `npx apex-skills` at its pinned version. Those tasks ignore errors, so a missing `claude` login does not fail the rest of the run.

`.bash_profile` sets these variables:

| Variable | Value |
| --- | --- |
| `TENV_ROOT` | `~/.local/share/tenv` |
| `TENV_AUTO_INSTALL` | `true` |
| `TF_PLUGIN_CACHE_DIR` | `~/.terraform.d/plugin-cache` |
| `TENV_GITHUB_TOKEN` | Optional. The Debian role forwards it into `tenv` when it is set. An empty value leaves tenv on unauthenticated GitHub lookups. |

## Checks

`.github/workflows/workstation.yml` runs on push, pull request and `workflow_dispatch`. Its two jobs start together.

| Job | What it runs |
| --- | --- |
| `ansible` | `ansible-playbook --syntax-check`, `--list-tasks`, and `tests/json-merge.test.mts` with Ansible required |
| `settings` | `pnpm run typecheck`, `pnpm run lint` (Biome) and `pnpm test` |

The tests are TypeScript that Node.js runs itself. Install the dependencies with `pnpm install`, then run all tests with `pnpm test`, or one file with `node --test tests/ansible-vars.test.mts`. `ansible-vars.test.mts` checks the lists, the pins and the Renovate rules. `apm.test.mts` checks the APM file, its lock file and the tasks that run it. `readme.test.mts` checks this README. `aws-vpn-connect.test.mts` tests the wrapper with a stand-in client. `json-merge.test.mts` runs `json_merge.yml` on temporary files (it is skipped when Ansible is missing, and fails in CI). `direnv-layout.test.mts` and `ssh-agent.test.mts` run the matching parts of the templates.

`pnpm run verify-provision` checks packages, pinned binaries, Krew plugins and the tenv-managed tools on a provisioned machine. No job of the CI runs it. It needs the Node.js of the playbook on `PATH` (24.12 or later), and `gh extension list` needs a login, so run it with `GH_TOKEN` set.

`.github/workflows/lint.yml` runs on push, pull request and `workflow_dispatch`, and runs the hooks of `.pre-commit-config.yaml`. The `ansible-lint` hook takes `community.general` from the `ansible` package of PyPI and runs offline, so a down Ansible Galaxy does not fail it. The `ansible` job of the `workstation` workflow installs the collection from Galaxy and tries again on a failure. Run the hooks from this repository:

```sh
pre-commit run --all-files
pre-commit run shellcheck --all-files      # one hook
pre-commit run --files path/to/file        # the files that you name
```

`pre-commit install` wires the hooks to `git commit`. Finalize does that when this repository has a `.git` folder and `.git/hooks` is writable. If `pre-commit` is not on `PATH`, run `uv tool install pre-commit`.

Run the same workflows locally with [act](https://github.com/nektos/act). `.actrc` selects the runner image. No job uses a secret. On GitHub the jobs check out the repository. Under act the workspace is already mounted, and those jobs skip `actions/checkout` (`env.ACT != 'true'`).

```sh
gh act
```

## Version updates

Renovate opens pull requests on Saturday. `renovate.json` covers GitHub Actions, the npm pins of `package.json`, `.node-version`, the pinned tool versions, the `npx` versions and the APM version. The `# renovate:` comment above each pin names the release. Do not delete those comments. A person reviews each npm and pypi bump and each minor or major bump. A patch bump of the others merges on its own after the required checks pass. Allow auto-merge in the repository settings, mark the jobs of the `workstation` and `lint` workflows as required checks, and install the Renovate GitHub App on this repository before that schedule does anything.
