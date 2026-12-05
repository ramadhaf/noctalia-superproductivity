# Implementation Plan: Reliability, Idle Pill Visibility & Connector Diagnostics

Source spec: `spec/SPEC-reliability-and-pill-fix.md`

## Overview
Eliminate Luau CPU budget crashes in `service.luau` / `lib/day_view.luau`, fix Dynamic Island `idle_pill` visual rendering right under the top bar on Hyprland, and upgrade `scripts/debug-connector.mjs` to auto-discover Super Productivity tokens and measure `/tasks` payload sizes.

## Architecture Decisions
- **Evidence-first diagnostics (`scripts/debug-connector.mjs`):** Upgrade token discovery (env → XDG → Flatpak → Noctalia `settings.toml`, never printing raw tokens) and compare `/tasks` vs `/tasks?includeDone=true` byte sizes first so every optimization is measured against live data.
- **Lean `snapshot_json` (`lib/day_view.luau`):** Strip internal `_order` from all published items after sorting and set `subtasks = {}` on `done` items while preserving `subtaskTotal`/`subtaskDone` and full `queued` subtasks.
- **Fingerprint skip on unchanged polls (`service.luau`):** Compute a lightweight poll fingerprint (`connected`, `todayDate`, `sortMode`, `lastError`, `#errorLog`, `quickAddSuccessSeq`, active task fields, task/tag counts + sample) and skip `DayView` + `json.encode` when unchanged, while ALWAYS running `evaluateIdleAlert(nowMs, state.cachedTodayView)` and `evaluateDueTimeAlerts(nowMs)`. Always force rebuild (`force = true`) on mutations, `set_sort`, `clear_error_log`, `test_connection`, and `onConfigChanged`.
- **Proven visible card root (`idle_pill.luau`, `plugin.toml`):** Wrap the pill row inside a `ui.column` card root matching `desktop_widget.luau`'s working visible card structure and tighten `margins = { top = 8 }` so Hyprland places it cleanly right under the top bar.

## Task List

### Phase 1: Diagnostics & CPU Budget Fix
- [x] Task 1: Add multi-path token discovery and `/tasks` size comparison to `scripts/debug-connector.mjs`
- [x] Task 2: Strip `_order` and done-task `subtasks` in `lib/day_view.luau` with unit tests
- [x] Task 3: Add fingerprint-based skip for unchanged polls in `service.luau` with behavioral tests

### Checkpoint 1: Diagnostics & CPU Budget
- [x] `node --test` and `noctalia plugins lint .` pass cleanly
- [x] Unchanged polls skip `DayView` + `json.encode` while still firing idle & due-time alerts

### Phase 2: Dynamic Island Pill Visual Fix & Spec Status
- [x] Task 4: Switch `idle_pill.luau` to `ui.column` card root, set `margins = { top = 8 }`, update tests & mark spec `Status: implemented`

### Checkpoint 2: Complete & Live Verified
- [x] `node --test` passes 100% and `noctalia plugins lint .` reports 0 errors and 0 warnings
- [x] `node scripts/debug-connector.mjs` shows PASS on API + 0 new CPU budget errors after reload
- [x] `idle_pill` is visually confirmed under the top bar on Hyprland

## Risks and Mitigations
| Risk | Impact | Mitigation |
|------|--------|------------|
| Fingerprint misses a subtle task edit (e.g. title or estimate change on a middle task) | Med | Hash all task IDs + `isDone` + `timeSpent` + `timeEstimate` + `dueDay` + `dueWithTime` in a single fast O(N) pass (or compare raw JSON length/checksum), and always force rebuild on local mutations |
| `idle_pill` still invisible due to Noctalia `[[layer]]` rendering quirk | Med | Verify visually on live Hyprland right after Task 4; inspect `ui.column` vs `ui.box` if needed |
| Token in Noctalia `settings.toml` accidentally printed by `debug-connector.mjs` | High | Only output `tokenSource` and `tokenPresent` boolean — never print token value or file contents |

## Open Questions
- None.
