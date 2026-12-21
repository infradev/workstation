# workstation

Ansible playbook that installs one infrastructure toolchain on a Mac and an Ubuntu host. The playbook is the list of tools.

This repository has no Dev Container. A repository that took `.devcontainer` from it with `git subtree` holds its own copy.

## Contents

- [Requirements](#requirements)
- [Provision this machine](#provision-this-machine)
- [Provision a remote Ubuntu host](#provision-a-remote-ubuntu-host)
- [Layout](#layout)
- [What the playbook installs](#what-the-playbook-installs)
- [Shell, git, and editor](#shell-git-and-editor)
- [Claude Code plugins](#claude-code-plugins)
- [Checks](#checks)
- [Version updates](#version-updates)
- [Changing the toolchain](#changing-the-toolchain)

## Requirements

| Surface | Needs |
| --- | --- |
| macOS | Homebrew, then `brew install ansible`. Apple silicon and Intel are both supported. |
| Ubuntu host | 24.04 or 26.04, `x86_64` or `aarch64`, with `sudo apt-get install -y ansible-core`. The apt repositories are the list `repositories` in `ansible/workstation/roles/debian/vars/main.yml`. The role stops with a message on any other release or architecture. |

The account that runs the playbook must already be able to `sudo`. The first run has no passwordless sudo yet, so `make run` asks for the sudo password with `--ask-become-pass`. Later runs find the drop-in in `/etc/sudoers.d` and do not ask. Run `make run` in Terminal or iTerm. A window without a terminal cannot show the password prompt.

## Provision this machine

```sh
cd ansible/workstation
make install
make run
```

`make install` installs the `community.general` Ansible collection.

`make run` runs `ansible-playbook -i inventory ansible.yml` on localhost. The playbook gathers facts, applies `base`, then `debian` or `macos` from `ansible_os_family`, then `roles/base/tasks/finalize.yml`. Finalize installs Claude Code plugins, the `gh act` extension, Krew plugins, and on macOS the Cursor marketplaces.

## Provision a remote Ubuntu host

Cloud images usually accept SSH as `ubuntu`. Create the workstation user before the playbook runs:

```sh
cd ansible/workstation
make bootstrap-user HOST=1.2.3.4
```

`REMOTE_USER` defaults to `ubuntu`. The command creates `alex` when that account is missing, copies `authorized_keys` from the user you SSH in as, locks the password with `passwd -l`, and writes a `NOPASSWD` sudoers drop-in. Connect with Cursor Remote SSH as `alex@HOST`, clone this repo under that home directory, then run `make install` and `make run` there.

## Layout

```text
ansible/workstation/     playbook, local inventory, Makefile
  ansible.yml            base, then debian or macos, then finalize
  roles/base/            home layout, shell, git, editor, plugins
  roles/debian/          apt repos, packages, GitHub binaries, tenv
  roles/macos/           Homebrew formulae, casks, Cursor extensions
.github/workflows/       workstation and lint
.pre-commit-config.yaml  lint and fix hooks
renovate.json            Saturday version updates
tests/                   TypeScript tests (`*.test.mts`) and `verify-provision.mts`
package.json             type check, lint and test scripts (pnpm, Node.js of `.node-version`)
```

## What the playbook installs

Role vars are the lists. The playbook and `tests/verify-provision.mts` read them, so a pin changed only in the README would be wrong. Edit the file in this table.

| Concern | File |
| --- | --- |
| Home directories, shell templates, git repos to clone, editor settings, Claude marketplaces and plugins, Krew plugins | `ansible/workstation/roles/base/vars/main.yml` |
| Ubuntu packages, apt repositories, `.deb` downloads, GitHub release binaries, pipx packages, tenv installs, `tool_versions` | `ansible/workstation/roles/debian/vars/main.yml` |
| Homebrew formulae, casks, and macOS-only editor extensions | `ansible/workstation/roles/macos/vars/main.yml` |

On Ubuntu the Debian role installs the cloud CLIs (AWS, Azure, gcloud, GitHub, GitLab, Session Manager), Kubernetes tools (kubectl, Helm, helmfile, kind, k9s, Krew, kubectx, stern, Argo CD, aws-iam-authenticator), Terraform tools (tenv with pinned Terraform, Terragrunt, and Terramate; tflint plus the AWS, Azure, and GCP rulesets; terraform-docs, infracost, checkov, tfsec, terrascan, sops), and the shell utilities (direnv, nvm, uv, yq, hadolint, trivy, jq, tmux). tenv comes from the tofuutils Cloudsmith apt repo at the version in `tool_versions.tenv`. Finalize installs pre-commit with `uv` on macOS and Ubuntu, then runs `pre-commit install` when this repository still has a `.git` directory and `.git/hooks` is writable.

On macOS the Homebrew lists cover the same CLI surface, plus casks for Docker Desktop, Cursor, Claude, gcloud, and the desktop apps in `homebrew_cask`. Cursor extensions are `vscode.extensions.common` plus `client_extensions`. The Debian host does not run `cursor --install-extension`.

OpenSSH, certbot, Docker CE and its plugins are in `packages` of the Debian role.

Krew plugins (`ctx`, `get-all`, `ns`, `resource-capacity`) install in finalize, after the OS role.

## Shell, git, and editor

The `base` role writes these under `$HOME`:

- `.bash_profile` and `.bash_aliases`, both sourced from `.bashrc`
- `.config/direnv/direnvrc` and `projects/.envrc.example`
- `home.code-workspace`, with folders `.` and `projects` and the settings block for the current OS. Open that file in Cursor, locally or over Remote SSH, for one workspace over the home directory and `~/projects`.
- `.claude/CLAUDE.md` with `force: false`. A later tool may append to it; a second playbook run leaves the file in place.
- On macOS, `.cursor/rules/workstation.mdc` with `alwaysApply: true` and the same instructions. Cursor loads that file.

Git commits use `Alexandre Souza` / `alexandre@infradev.com.br`. The base role writes that into `~/.gitconfig`. The role also sets `core.editor` to `vim` and clones `https://github.com/infradev/workstation.git` into `~/projects/infradev/repos/workstation` (`update: no`, errors ignored). The playbook does not clone the private `software-factory` repo: make that one clone by hand after the GitHub login (`docs/workstation.md` of `software-factory`).

Finalize in the base role turns off agent signatures in the user config. `~/.claude/settings.json` gets `includeCoAuthoredBy` set to false. `~/.cursor/cli-config.json` gets `attributeCommitsToAgent` and `attributePRsToAgent` set to false. Other keys in those files stay.

The playbook cannot turn off attribution in the Cursor IDE. Open Cursor Settings, then Source Control, then Attribution. Turn off Commit Attribution and PR Attribution. Commit Attribution is the switch described as Mark Agent commits as 'Made with Cursor'. The playbook prints this reminder on the console.

These variables are set in `.bash_profile`:

| Variable | Value |
| --- | --- |
| `TENV_ROOT` | `~/.local/share/tenv` |
| `TENV_AUTO_INSTALL` | `true` |
| `TF_PLUGIN_CACHE_DIR` | `~/.terraform.d/plugin-cache` |
| `TENV_GITHUB_TOKEN` | Optional. The Debian role forwards it into `tenv` when it is set. An empty value leaves tenv on unauthenticated GitHub lookups. |

## Claude Code plugins

The full setup documentation for Cursor, Claude Code and their plugins, MCP servers, agents and skills lives in the `software-factory` repository, in `docs/workstation.md`. This repository holds the Ansible roles and the lists.

`roles/base/tasks/finalize.yml` registers every repo in `ai.marketplaces` and installs every id in `ai.plugins` (`roles/base/vars/main.yml`). It also adds or updates `anthropics/claude-plugins-official` before the official plugin installs. On macOS the same marketplace repos are registered with `cursor-agent`. Those tasks ignore errors, so a missing `claude` login does not fail the rest of the run.

Add a plugin by appending the marketplace repo (skip this for `claude-plugins-official`) and the `plugin@marketplace` id, then run the playbook again. The marketplace key is the `name` in that repo's `.claude-plugin/marketplace.json`, which can differ from the GitHub repo name.

After those installs, finalize copies `caveman-statusline.sh` into `~/.claude/hooks/` and `ponytail-statusline.sh` into `~/.claude/`. It sets `statusLine` in `~/.claude/settings.json` when both scripts exist. Other keys in that file stay.

Skills that ship as a `SKILL.md` directory, with no marketplace manifest, are `ai.manual_skills` in `roles/base/vars/main.yml`. Finalize clones each one into `~/.claude/skills/` (a sparse checkout when `subpath` is set), links that directory into `~/.cursor/skills/`, and runs `npx apex-skills` at the version in `npx_versions.apex_skills`. A skill directory that already exists is left in place.

## Checks

`.github/workflows/workstation.yml` runs on push, pull request, and `workflow_dispatch`. The two jobs start together.

| Job | What it runs |
| --- | --- |
| `ansible` | `ansible-playbook --syntax-check`, `--list-tasks`, and `tests/json-merge.test.mts` with Ansible required |
| `settings` | `pnpm run typecheck`, `pnpm run lint` (Biome), and `pnpm test` |

The tests are TypeScript that Node.js runs itself (`.mts`). Install the dependencies with `pnpm install`, then run all tests with `pnpm test`, or one file with `node --test tests/ansible-vars.test.mts`. `ansible-vars.test.mts` checks the lists, the pins and the Renovate rules, `aws-vpn-connect.test.mts` tests the wrapper with a stand-in client, `json-merge.test.mts` runs `json_merge.yml` on temporary files (it is skipped when Ansible is missing, and fails in CI), and `direnv-layout.test.mts` and `ssh-agent.test.mts` run the matching parts of the templates.

`pnpm run verify-provision` checks packages, pinned binaries, Krew plugins, and the tenv-managed tools on a provisioned machine. No job of the CI runs it. It needs the Node.js of the playbook on `PATH` (24.12 or later), and `gh extension list` needs a login, so run it with `GH_TOKEN` set.

`.github/workflows/lint.yml` runs on push, pull request, and `workflow_dispatch`. It runs the hooks in `.pre-commit-config.yaml`.

Run the same checks from this repository:

```sh
pre-commit run --all-files
```

Run one hook, or only the files you name:

```sh
pre-commit run shellcheck --all-files
pre-commit run --files path/to/file
```

`pre-commit install` wires those checks to `git commit`. Finalize does that when this repository still has a `.git` directory and `.git/hooks` is writable. If `pre-commit` is not on `PATH`, run `uv tool install pre-commit`.

Run the same workflow locally with [act](https://github.com/nektos/act). `.actrc` selects the runner image:

```sh
gh act
```

No job of the workflow uses a secret.

On GitHub the jobs check out the repo. Under act the workspace is already mounted, and those jobs skip `actions/checkout` (`env.ACT != 'true'`).

## Version updates

Renovate opens pull requests on Saturday. `renovate.json` covers GitHub Actions, the npm pins of `package.json`, `.node-version`, `tool_versions`, and `npx_versions`. The `# renovate:` comment above each pin names the release. Do not delete those comments. Renovate turns on GitHub auto-merge. The pull request merges after the required checks pass. Allow auto-merge in the repository settings, and mark the `workstation` and `lint` jobs as required checks. Install the Renovate GitHub App on this repository before that schedule does anything.

## Changing the toolchain

| Change | Edit |
| --- | --- |
| Ubuntu package or pinned binary | `roles/debian/vars/main.yml` (`packages`, `remote_executables`, `remote_packages`, `tool_versions`) |
| Apt repository | `roles/debian/vars/main.yml` (`repositories`) |
| A new Ubuntu release | `supported_ubuntu_majors` in `roles/debian/vars/main.yml` and the codename map in `ansible.yml` |
| macOS formula, cask, or client extension | `roles/macos/vars/main.yml` |
| Shared editor extension or setting | `roles/base/vars/main.yml` (`vscode`) |
| Claude marketplace or plugin | `roles/base/vars/main.yml` (`ai.marketplaces`, `ai.plugins`) |
| Manual-install skill | `roles/base/vars/main.yml` (`ai.manual_skills`) |
| Krew plugin | `roles/base/vars/main.yml` (`krew_plugins`) |
| npx tool | `roles/base/vars/main.yml` (`npx_versions`) |
| Git identity | the `git_config` tasks in `roles/base/tasks/main.yml` |
