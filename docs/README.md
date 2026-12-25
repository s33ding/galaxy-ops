# Documentation

Organised after the `docs/` structure of *Critérios de Avaliação de Repositórios no GitHub* v1.1.0
(score and mapping: [assessment.md](assessment.md)).

| Area (reference) | Contents |
|---|---|
| Arquitetura | [architecture/overview.md](architecture/overview.md): diagram, components, ports, flows, constraints |
| Negócio | [business/requirements.md](business/requirements.md): purpose, roles, functional and non-functional requirements |
| Desenvolvimento | [development/guide.md](development/guide.md): layout, internals, coding standards, tests |
| Operação | [operations/runbooks.md](operations/runbooks.md) (deploy, rollback, incidents), [backup-restore.md](operations/backup-restore.md), [monitoring.md](operations/monitoring.md) |
| Segurança | [security/architecture.md](security/architecture.md) (zones, layers, flow diagrams), [security/threat-model.md](security/threat-model.md), [../SECURITY.md](../SECURITY.md) |
| Integrações | [integrations/README.md](integrations/README.md) (external systems, Lambda contract), [drive-api.md](integrations/drive-api.md) |
| Dados | [data/data-dictionary.md](data/data-dictionary.md): every table, retention, LGPD |
| Governança | [governance/README.md](governance/README.md): roles, change management, approvals, audit |
| Treinamento | [training/onboarding.md](training/onboarding.md): take over in one afternoon, glossary |
| Decisões arquiteturais | [adr/](adr/README.md): ADR 0001-0006 |
| Apresentação | [presentation/galaxy-ops.pdf](presentation/galaxy-ops.pdf) (source `slides.html`, build `build.sh`) |

Component READMEs stay next to the code: [termux/](../termux/README.md), [home_server/drive/](../home_server/drive/README.md),
[home_server/galaxy_ops/](../home_server/galaxy_ops/README.md). [AGENTS.md](../AGENTS.md) is the short sheet of device facts and rules.
