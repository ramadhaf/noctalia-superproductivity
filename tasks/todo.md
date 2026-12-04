# Tasks: Release v1.1.1

Source plan: `tasks/plan.md`

## Task 1: Split working tree into clean atomic commits

**Description:** Organize the current uncommitted remediation and hardening changes into clean, self-contained atomic commits: (1) bug fixes and security hardening (`service.luau`, `lib/day_view.luau`, `lib/api.luau`, and their corresponding tests), and (2) UI refactoring, lifecycle/performance fixes, and project-map docs (`lib/ui_shared.luau`, `lib/panel_rows.luau`, `panel.luau`, `widget.luau`, `desktop_widget.luau`, `AGENTS.md`, test harness/UI tests, and `tasks/`).

**Acceptance criteria:**
- [x] Each commit has a clear conventional commit message (`fix:` / `refactor:`) describing *what* changed and *why*.
- [x] `git status --short` is completely clean after committing.
- [x] Every commit leaves `node --test` passing.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .` (0 errors, 0 warnings)
- [x] Git check: `git log -n 4 --stat`

**Dependencies:** None

**Files likely touched:**
- `service.luau`, `lib/day_view.luau`, `lib/api.luau`
- `lib/ui_shared.luau`, `lib/panel_rows.luau`, `panel.luau`, `widget.luau`, `desktop_widget.luau`
- `tests/noctalia-plugin.test.mjs`, `tests/helpers/run-noctalia-lua.mjs`, `AGENTS.md`

**Estimated scope:** Medium (staging/committing existing working tree)

---

## Checkpoint 1: Commits Verified
- [x] `git status --short` is empty
- [x] `node --test` passes 100% of tests (25/25)
- [x] `noctalia plugins lint .` reports 0 errors and 0 warnings

---

## Task 2: Update `README.md` and `CHANGELOG.md` for `v1.1.1`

**Description:** Update `README.md`'s live-verification note to reference `lib/panel_rows.luau` (`buildTaskRow`) where task-row button closures now live, and add a `## [1.1.1] - 2026-12-04` section to `CHANGELOG.md` following Keep a Changelog (`Fixed`, `Changed`, `Security`).

**Acceptance criteria:**
- [x] `README.md` accurately references `lib/panel_rows.luau` for `buildTaskRow`.
- [x] `CHANGELOG.md` has a `## [1.1.1] - 2026-12-04` section summarizing the bug fixes (`quickAddSuccessSeq` leak, active subtask double-count), refactors (`lib/ui_shared.luau`, `lib/panel_rows.luau`, single-render startup/open, dynamic panel second ticks, `cmdSeq` seeding), and security hardening (absolute token paths, 4 MB HTTP response cap, 16 KB command cap, canonical sender dedup, 512 KB snapshot cap across all UIs).

**Verification:**
- [x] Manual check: `git diff README.md CHANGELOG.md` matches Keep a Changelog format

**Dependencies:** Task 1

**Files likely touched:**
- `README.md`
- `CHANGELOG.md`

**Estimated scope:** Small (2 files)

---

## Task 3: Bump `plugin.toml` to `1.1.1`, commit release, and tag `v1.1.1`

**Description:** Bump `version = "1.1.1"` in `plugin.toml`, run full tests and `noctalia plugins lint .`, commit `plugin.toml`, `CHANGELOG.md`, `README.md` (and updated `tasks/`), as `chore(release): prepare v1.1.1`, and create annotated git tag `v1.1.1`.

**Acceptance criteria:**
- [x] `plugin.toml` declares `version = "1.1.1"`.
- [x] Release commit `chore(release): prepare v1.1.1` is created with clean working tree.
- [x] Annotated tag `v1.1.1` points to the release commit.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .` (0 errors, 0 warnings)
- [x] Git check: `git show --stat v1.1.1` and `git status --short`

**Dependencies:** Task 2

**Files likely touched:**
- `plugin.toml`
- `CHANGELOG.md`
- `README.md`

**Estimated scope:** Small (3 files)

---

## Checkpoint 2: Release v1.1.1 Complete
- [x] All tasks checked off
- [x] `node --test` and `noctalia plugins lint .` pass on tag `v1.1.1`
- [x] Ready for human approval to push `main` and `v1.1.1` to `origin`
