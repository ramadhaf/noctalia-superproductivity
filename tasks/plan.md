# Implementation Plan: Release v1.1.1 (Bug Fixes, Security Hardening & UI Refactor)

## Overview

Package the completed `v1.1.0` code-review remediation and security-hardening work into clean, verifiable atomic commits, update release documentation (`CHANGELOG.md` and `README.md`), bump `plugin.toml` to `1.1.1`, and tag `v1.1.1` following the project's SemVer and Keep a Changelog conventions.

## Architecture & Release Decisions

- **Patch version bump (`1.1.0` → `1.1.1`):** All changes are backwards-compatible bug fixes, security hardening, and internal module refactoring with zero breaking manifest/API/IPC changes.
- **Atomic commits that stay green:** Split the uncommitted working tree into logical commits (`fix:` / `security:` vs `refactor:`) rather than a single monolithic commit, verifying `node --test` passes before finalizing.
- **Dedicated release commit:** Match `v1.1.0` (`e63e8ba`) by keeping `plugin.toml`, `CHANGELOG.md`, and `README.md` release prep in a standalone `chore(release): prepare v1.1.1` commit tagged with annotated tag `v1.1.1`.
- **No unrequested push:** Do not push commits or tags to `origin` until explicitly approved by the human.

## Dependency Graph

```text
Task 1: Split working tree into clean atomic commits (fix/security + refactor/docs)
    │
    ▼
Checkpoint 1: Working Tree Clean & All Tests Pass
    │
    ▼
Task 2: Update README.md and add [1.1.1] entry to CHANGELOG.md
    │
    ▼
Task 3: Bump plugin.toml to 1.1.1, commit chore(release), and tag v1.1.1
    │
    ▼
Checkpoint 2: Release v1.1.1 Verified & Ready to Push
```

## Task List

### Phase 1: Atomic Commits
- [x] Task 1: Split current working tree changes into clean atomic commits (`tasks/todo.md`)

### Checkpoint 1: Commits Verified
- [x] `git status --short` is clean
- [x] `node --test` passes 25/25 tests and `noctalia plugins lint .` reports 0 errors, 0 warnings

### Phase 2: Release Preparation
- [x] Task 2: Update `README.md` (`lib/panel_rows.luau` reference) and add `## [1.1.1]` section to `CHANGELOG.md` (`tasks/todo.md`)
- [x] Task 3: Bump `version = "1.1.1"` in `plugin.toml`, create `chore(release): prepare v1.1.1` commit, and create annotated tag `v1.1.1` (`tasks/todo.md`)

### Checkpoint 2: Release Ready
- [x] `node --test` and `noctalia plugins lint .` pass on the tagged `v1.1.1` commit
- [x] `git log -n 5 --oneline` and `git show --stat v1.1.1` reviewed and clean
- [x] Awaiting human confirmation before `git push origin main --follow-tags`

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Splitting `tests/noctalia-plugin.test.mjs` across commits breaks an intermediate commit | Med | Keep tightly coupled test + code changes together in each commit, or run `node --test` against staged state before committing |
| Accidentally committing untracked scratch/temp files | Low | Inspect `git status --short` and `git diff --cached --stat` before every `git commit` |
| `plugin.toml` version bump introduces lint warning | Low | Run `node --test` (which executes `noctalia plugins lint .`) after editing `plugin.toml` and before tagging |

## Open Questions

- After `v1.1.1` is committed and tagged locally, would you also like me to push `main` and the `v1.1.1` tag to `origin`?
