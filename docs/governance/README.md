# Governance

## Roles
| Role | Holder | Responsibilities |
|---|---|---|
| Maintainer / owner | Roberto Moreira Diniz ([@s33ding](https://github.com/s33ding)) | Approves merges, owns AWS accounts, rotates keys, decides ADRs |
| Code owner | same ([CODEOWNERS](../../.github/CODEOWNERS)) | Reviews changes per path |
| AI agent | Kiro / Claude | Works through [AGENTS.md](../../AGENTS.md); never pushes, grants permissions or exposes ports without asking |

## Change management
1. Issue (template) for anything larger than a small fix.
2. Branch + pull request with the template: what, how tested, risk and rollback.
3. CI green (lint, tests + coverage gate, gitleaks, pip-audit, CodeQL).
4. Review by the code owner; security-sensitive paths answer "what can a LAN attacker do now?".
5. Merge to `main`, deploy with the runbook, line in [CHANGELOG.md](../../CHANGELOG.md).
Details: [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Approvals that always need the owner
- `git push` to the public repository.
- Opening a port, router port forwarding, binding a service to `0.0.0.0`, widening the scanner scope.
- Creating or changing IAM users, roles, policies or access keys.
- Uninstalling apps on a phone, deleting data, migrations.

## Traceability and audit
- Git history (signed commits once enabled) and PRs record who changed what and why.
- CI artifacts per run: coverage report, SBOM (SPDX), scan results in Security > Code scanning.
- Runtime audit: Telegram alert history (DynamoDB, 90 days), Lambda CloudWatch logs (30 days),
  `drive-cipher-history` table (pattern changes, no hashes).
