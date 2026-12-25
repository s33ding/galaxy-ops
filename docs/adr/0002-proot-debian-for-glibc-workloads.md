# 0002: proot Debian for Airflow and crewai

- Status: Accepted (2026-12)
- Area: runtime

## Context
Termux ships Python 3.14 built for Android (bionic libc). Airflow and crewai depend on wheels that exist only for
glibc Linux (`google-re2`, `pydantic-core`, `onnxruntime`, `tiktoken`). Building them on the phone needs Rust,
abseil and hours of CPU, and breaks on every update. Root is not available, so no containers.

## Decision
Run those workloads in Debian through `proot-distro` (no root): `/opt/airflow` and `/opt/crewai` venvs, Debian's
Python 3.13, official Airflow constraints file. Wrappers `airflow-run` and `crewai-run` share the Termux home,
`/storage/emulated/0` and `~/.aws`. Native Termux Python stays for the Drive (stdlib only).

## Consequences
- Installs in minutes from prebuilt aarch64 wheels.
- proot adds syscall overhead: each `airflow` CLI command takes 15-30 s.
- proot does not forward SIGTERM: the `airflow` service has a `control/t` script that stops the child first.
- proot-distro changed flags and paths between versions (5.11: no `--kill-on-exit`, new rootfs folder); the install
  script asks proot-distro instead of testing paths.
