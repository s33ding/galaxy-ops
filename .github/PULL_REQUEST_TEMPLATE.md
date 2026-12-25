## What and why
<!-- One or two sentences. Link the issue: Closes #123 -->

## How it was tested
<!-- Commands run and on which device (PC, A9, A32). Paste the relevant output. -->
- [ ] `ruff check .` and `python -m pytest --cov` pass
- [ ] Tried on the phone / PC it runs on (or: not applicable because ...)

## Risk and rollback
<!-- What can break (phone services, Caddy, AWS). How to undo it: script with --uninstall, revert, backup file. -->

## Checklist
- [ ] No secrets, keys, passwords or tokens in the diff (CI runs gitleaks, but check)
- [ ] Docs updated: README / AGENTS.md / docs/ for changed commands, ports or paths
- [ ] CHANGELOG.md has a line under "Unreleased"
- [ ] IAM, firewall, Caddy or network scope changes are called out above
