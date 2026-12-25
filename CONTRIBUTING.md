# Contributing

## Before you start
- Read [README.md](README.md) and [docs/architecture/overview.md](docs/architecture/overview.md). [AGENTS.md](AGENTS.md) lists the
  devices, ports and rules for working on the phones (also for AI agents).
- Open an issue first for anything larger than a small fix, and for every change that opens a port, widens the
  network scope, changes IAM permissions or adds a dependency.

## Branches
- `main` is the only long-lived branch and is what the phones run. Never force-push it.
- Work on a short branch: `feat/<topic>`, `fix/<topic>`, `docs/<topic>`, `chore/<topic>`. Merge with a pull request.
- Delete the branch after the merge.

## Commits
[Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary` in the imperative, at most
72 characters. Types: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `ci`, `security`.
Scopes: `drive`, `galaxy-ops`, `airflow`, `termux`, `keepalive`, `aws`, `iot`, `android-tools`.
Example: `fix(drive): keep the session cookie after a backend restart`.
Sign commits (see [SECURITY.md](SECURITY.md)). One logical change per commit.

## Checks (run before pushing; CI runs the same)
```bash
uv venv .venv-dev && . .venv-dev/bin/activate && uv pip install -r requirements-dev.txt ruff==0.17.7 shellcheck-py==0.11.0.1
ruff check .                                   # lint + security rules (ruff.toml)
git ls-files '*.sh' | xargs shellcheck --severity=error
python -m pytest --cov                         # unit tests + coverage gate (.coveragerc)
```
Tests must not touch the network, the phones or AWS: use `tmp_path` and fakes (see `tests/conftest.py`).

## Review and approval
- Every PR uses the template and needs CI green.
- Code owners ([.github/CODEOWNERS](.github/CODEOWNERS)) review their paths. With one maintainer, the author
  reviews the diff on GitHub before merging and lists what was tested on which device.
- Changes to login, lockout, access list, vault, scanner, IAM, Caddy or workflows also need: what could an
  attacker on the LAN do now that they could not before? Write the answer in the PR.

## Coverage
The gate in `.coveragerc` (now 60%) covers the security-critical modules. New code in those modules comes with
tests. Raise `fail_under` when coverage goes up; never lower it without a reason in the PR.

## Deploying
Deploy steps per component are in [docs/operations/runbooks.md](docs/operations/runbooks.md). Every deploy step has
a rollback there. Add a line to [CHANGELOG.md](CHANGELOG.md) under "Unreleased".

## Secrets
Never commit keys, passwords, tokens, `.pem`/`.key` files or `~/.aws` content. If one leaks: rotate it first
(runbook "Leaked secret"), then remove it from history.
