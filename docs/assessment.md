# Assessment against "Critérios de Avaliação de Repositórios no GitHub" (v1.1.0)

Reference: Gustavo Jardim Portella, *Critérios de Avaliação de Repositórios no GitHub*, version 1.1.0 (21/06/2026).
Scale (from the reference): 0 inexistente, 1 inicial/informal, 2 parcial, 3 satisfatório, 4 implementado e
monitorado, 5 institucionalizado. Percentage = Σ(peso × nota) / (5 × Σ peso). The reference's weights add up to 151.

- **Antes**: commit `1917f01` (2026-12-12), before this documentation work.
- **Agora**: this working tree (2026-12-14). CI items count as "3" because the workflows exist and pass locally;
  they become "4" (monitored) once they run on GitHub after the next push.

## Result
| Categoria | Peso | Antes | Agora |
|---|---|---|---|
| Governança | 11 | 11% | 65% |
| Documentação | 24 | 22% | 77% |
| Desenvolvimento | 13 | 18% | 48% |
| Qualidade | 17 | 0% | 28% |
| DevOps | 18 | 20% | 40% |
| Segurança | 40 | 4% | 32% |
| Operação | 13 | 26% | 66% |
| Conhecimento | 8 | 25% | 72% |
| Conformidade | 7 | 23% | 51% |
| **Total** | **151** | **13.8% (Crítico)** | **49.5% (Regular)** |

Classification (reference): 90-100% Excelente, 60-89% Bom, 30-59% Regular, below 30% Crítico.

## Criteria
| Categoria | Critério | Peso | Antes | Agora | Evidência / o que falta |
|---|---|---|---|---|---|
| Governança | README completo e atualizado | 3 | 2 | 4 | README.md: goal, architecture, install, use, tests, support, links. No LICENSE yet (owner must choose). |
| Governança | CHANGELOG atualizado | 2 | 0 | 3 | CHANGELOG.md (Keep a Changelog); no numbered releases yet. |
| Governança | CONTRIBUTING documentado | 2 | 0 | 3 | CONTRIBUTING.md: branches, Conventional Commits, checks, review, coverage. |
| Governança | CODEOWNERS definido | 2 | 0 | 3 | .github/CODEOWNERS with security-sensitive paths; one owner. |
| Governança | Política de segurança (SECURITY.md) | 2 | 0 | 3 | SECURITY.md: private advisory, scope, controls, dependency policy. |
| Documentação | Arquitetura documentada | 5 | 1 | 4 | docs/architecture/overview.md: Mermaid diagram, components, ports, flows. |
| Documentação | Regras de negócio documentadas | 4 | 1 | 3 | docs/business/requirements.md: roles, FR-01..12, NFR-01..07. |
| Documentação | Documentação de APIs | 4 | 1 | 4 | docs/integrations/drive-api.md (all 47 routes) + contract test; Lambda contract. No OpenAPI file. |
| Documentação | Documentação de banco de dados | 3 | 1 | 4 | docs/data/data-dictionary.md: every SQLite and DynamoDB table. |
| Documentação | Documentação operacional | 5 | 2 | 4 | docs/operations/runbooks.md: deploy/rollback per component, incidents. |
| Documentação | Registro de decisões arquiteturais (ADR) | 3 | 0 | 4 | docs/adr/0001-0005. |
| Desenvolvimento | Estrutura organizada do código-fonte | 4 | 3 | 3 | One folder per component and device (mapping in docs/development/guide.md); no src/ split. |
| Desenvolvimento | Padronização de código | 3 | 0 | 3 | ruff.toml, shellcheck, .editorconfig, .gitattributes; enforced in CI. |
| Desenvolvimento | Revisão obrigatória de código | 4 | 0 | 1 | PR template + CODEOWNERS. Not enforced: needs a ruleset on main (owner). |
| Desenvolvimento | Convenção de branches | 2 | 0 | 3 | CONTRIBUTING.md: feat/fix/docs/chore branches, no force push. |
| Qualidade | Testes unitários automatizados | 5 | 0 | 3 | 89 pytest tests, coverage gate 60% (62%) on security modules, in CI. |
| Qualidade | Testes de integração | 4 | 0 | 1 | Contract test only; phone integration is manual (needs devices). |
| Qualidade | Testes funcionais | 3 | 0 | 1 | Manual verify steps in runbooks; hello_phone DAG. |
| Qualidade | Testes ponta a ponta (E2E) | 3 | 0 | 0 | None automated. |
| Qualidade | Testes de desempenho | 2 | 0 | 1 | SQLite write test recorded in ADR 0001; no load tests. |
| DevOps | Pipeline CI implementado | 4 | 0 | 3 | ci.yml: lint, tests, gitleaks, pip-audit, SBOM, dependency review. Runs after the first push. |
| DevOps | Pipeline CD implementado | 4 | 1 | 1 | Deploys are documented commands, run by hand (phones are not reachable from GitHub). |
| DevOps | Infraestrutura como Código | 4 | 2 | 2 | Idempotent install scripts, IAM JSON + deploy.sh, systemd units. No Terraform/Ansible. |
| DevOps | Procedimento de rollback | 3 | 1 | 3 | Rollback column per component in runbooks; --uninstall flags; Caddy backups. |
| DevOps | Gestão de ambientes | 3 | 1 | 1 | One environment (home). Device settings in AGENTS.md; no config/ per environment. |
| Segurança | SAST implementado | 4 | 0 | 3 | CodeQL security-extended (Python, JS, Actions) + ruff S rules. |
| Segurança | DAST implementado | 4 | 0 | 0 | None (no public endpoint). Option: OWASP ZAP baseline against the LAN Drive. |
| Segurança | SCA implementado | 4 | 0 | 3 | pip-audit on 3 requirement files, weekly; dependency review on PRs. |
| Segurança | Verificação de segredos | 4 | 1 | 3 | gitleaks on full history in CI (clean today). GitHub secret scanning/push protection off (owner). |
| Segurança | Segurança de IaC | 3 | 0 | 0 | No IaC scanner (IAM JSON could be checked with checkov). |
| Segurança | Segurança de contêineres | 3 | 0 | 0 | No containers in the project (not applicable). |
| Segurança | Controle de dependências | 3 | 1 | 3 | Dependabot (pip + Actions), Actions pinned by SHA, dev deps pinned. |
| Segurança | Monitoramento de vulnerabilidades | 4 | 0 | 3 | Weekly CI with pip-audit (OSV/PyPI), Scorecard. Dependabot alerts off (owner). |
| Segurança | Gestão de licenças Open Source | 2 | 0 | 1 | Dependency review denies AGPL in PRs. No LICENSE for this repo. |
| Segurança | Geração de SBOM | 2 | 0 | 3 | SPDX JSON artifact on every CI run. |
| Segurança | Assinatura de commits | 2 | 0 | 0 | Commits unsigned. Steps in SECURITY.md. |
| Segurança | Proteção de branches | 3 | 0 | 0 | main not protected. Steps in SECURITY.md. |
| Segurança | MFA obrigatório | 2 | 0 | 0 | Not verifiable with the current token; owner must confirm 2FA. |
| Operação | Monitoramento documentado | 3 | 1 | 2 | docs/operations/monitoring.md: health checks, Telegram alerts; no dashboards. |
| Operação | Gestão de logs | 3 | 1 | 3 | Log locations, retention and logging rules documented. |
| Operação | Runbooks operacionais | 4 | 2 | 4 | Reboot, ARP, 502, lockout, Airflow, leaked secret, maintenance. |
| Operação | Backup e recuperação | 3 | 1 | 4 | docs/operations/backup-restore.md; backup + restore tested 2026-12-14. |
| Conhecimento | Material de treinamento | 3 | 0 | 3 | docs/training/onboarding.md with hands-on steps and glossary. |
| Conhecimento | Transferência de conhecimento | 5 | 2 | 4 | docs/ + AGENTS.md + component READMEs; owner-held secrets listed. |
| Conformidade | LGPD e requisitos regulatórios | 3 | 0 | 2 | Data handling section: personal data, scope (art. 4, I), retention. |
| Conformidade | Auditoria e rastreabilidade | 4 | 2 | 3 | Git + PRs, CI artifacts, alert history, Lambda logs. Unsigned commits. |


## How the reference's structure maps to this repository
| Reference | Here | Note |
|---|---|---|
| README, LICENSE, CHANGELOG, CONTRIBUTING, SECURITY, CODE_OF_CONDUCT | root | LICENSE missing: the owner must choose one |
| .gitignore, .editorconfig, .gitattributes | root | `.env.example` not used: config lives in `~/.config` on each device, never in the repo |
| docs/arquitetura | [docs/architecture/](architecture/overview.md) | |
| docs/negocio | [docs/business/](business/requirements.md) | |
| docs/desenvolvimento | [docs/development/](development/guide.md) | |
| docs/operacao | [docs/operations/](operations/runbooks.md) | runbooks, backup, monitoring |
| docs/seguranca | [docs/security/](security/threat-model.md) | |
| docs/integracoes, api/ | [docs/integrations/](integrations/README.md) | API contract kept in sync by a test |
| docs/dados, database/ | [docs/data/](data/data-dictionary.md) | schemas live in the code (`CREATE TABLE IF NOT EXISTS`) |
| docs/governanca | [docs/governance/](governance/README.md) | |
| docs/treinamento | [docs/training/](training/onboarding.md) | |
| docs/decisoes-arquiteturais | [docs/adr/](adr/README.md) | |
| src/ | `home_server/`, `termux/`, `tools/`, `iot/`, `aws/` | one folder per component and device; see the development guide |
| tests/ | [tests/unit/](../tests/unit/) | integration/e2e need the phones (not in CI) |
| scripts/, deploy/, infra/ | install scripts next to each component; `tools/aws/` (IAM + deploy) | |
| monitoring/ | [docs/operations/monitoring.md](operations/monitoring.md) | |
| .github/ | workflows (ci, codeql, scorecard), issue/PR templates, CODEOWNERS, dependabot | |

## Next steps, by gain
Owner-only GitHub settings (no code; listed in [SECURITY.md](../SECURITY.md)). Together they take the total to
about **55.6%**:
1. Ruleset on `main`: block force pushes, require PR + `ci` checks (review and branch protection).
2. Confirm account 2FA.
3. Turn on secret scanning, push protection, Dependabot alerts and security updates.
4. Sign commits with the SSH key (`gpg.format ssh`, `commit.gpgsign true`).
5. Choose a LICENSE (MIT or Apache-2.0 are common for this kind of project).

Code and process work, largest gaps first:
6. Integration tests for `server.py` (start the server on a temp root and call the API) and E2E for login → files.
7. DAST: OWASP ZAP baseline scan against a test Drive in CI.
8. IaC security: checkov on the IAM JSON policies and workflows.
9. CD: a pull-based deploy on the phones (TASKS.md Phase 6).
10. Ansible playbook to rebuild a phone from scratch (TASKS.md Phase 2).

Not applicable today: container scanning (no containers; Termux has no Docker without root).
