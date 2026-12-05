# Tasks: Reliability, Idle Pill Visibility & Connector Diagnostics

Source plan: `tasks/plan.md`  
Source spec: `spec/SPEC-reliability-and-pill-fix.md`

## Task 1: Add multi-path token discovery and `/tasks` size comparison to `scripts/debug-connector.mjs`

**Description:** Extend `scripts/debug-connector.mjs` to discover Super Productivity's API token across `SP_API_TOKEN`, `$XDG_CONFIG_HOME/superProductivity/local-rest-api-token` (or `~/.config/...`), Flatpak (`~/.var/app/com.super_productivity.SuperProductivity/config/superProductivity/local-rest-api-token`), and Noctalia's `settings.toml` (`api_token` under `[plugin_settings."superproductivity/widget"]`), without ever printing raw token values. Probe both `GET /tasks` (open only) and `GET /tasks?includeDone=true` to report exact payload KB and task counts side-by-side.

**Acceptance criteria:**
- [x] `resolveToken()` checks env, XDG, Flatpak, and Noctalia `settings.toml` in order and reports only `source` and `tokenPresent` (never raw token).
- [x] Report displays both `GET /tasks` (open) and `GET /tasks?includeDone=true` byte sizes and task counts.
- [x] Remains strictly read-only and preserves loopback-HTTP / remote-HTTPS Bearer token safety.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Manual check: Run `node scripts/debug-connector.mjs` live and confirm zero raw secrets in output.

**Dependencies:** None

**Files likely touched:**
- `scripts/debug-connector.mjs`

**Estimated scope:** Small (1 file)

---

## Task 2: Strip `_order` and done-task `subtasks` in `lib/day_view.luau`

**Description:** After sorting `queued` in `lib/day_view.luau`, clear `_order = nil` on every `queued` and `done` item so internal sort keys are never serialized into `snapshot_json`. For `done` items, set `subtasks = {}` while keeping `subtaskTotal` and `subtaskDone` counts intact (preserving full `subtasks` arrays on `queued` items). Add unit assertions in `tests/noctalia-plugin.test.mjs`.

**Acceptance criteria:**
- [x] No item in `today.queued`, `today.done`, `yesterday.queued`, or `yesterday.done` carries `_order`.
- [x] `done` items have `subtasks = {}` with accurate `subtaskTotal` and `subtaskDone`; `queued` items retain full resolved `subtasks`.
- [x] All existing `DayView` and panel tests remain 100% green.

**Verification:**
- [x] Tests pass: `node --test --test-name-pattern="Payload Diet|DayView"`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Verify `panel.luau` Done tab still renders subtask counts cleanly.

**Dependencies:** None

**Files likely touched:**
- `lib/day_view.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Small (2 files)

---

## Task 3: Add fingerprint-based skip for unchanged polls in `service.luau`

**Description:** Update `service.luau` to cache `lastSnapshotFingerprint` and `cachedTodayView`. Compute a lightweight O(N) fingerprint over connection state, `todayDate`, `sortMode`, `lastError`, `#errorLog`, `quickAddSuccessSeq`, `activeTask` fields, `probe` state, `#tags`, and task summaries (`id`, `isDone`, `timeSpent`, `timeEstimate`, `dueDay`, `dueWithTime`). When `publishSnapshot(force)` is called with `force ~= true` and the fingerprint matches while `cachedTodayView ~= nil`, skip `DayView.buildTodayAndYesterday` and `noctalia.json.encode` while still running `evaluateIdleAlert(nowMs, state.cachedTodayView)` and `evaluateDueTimeAlerts(nowMs)`. Force rebuild on all mutations, `set_sort`, `clear_error_log`, `test_connection`, and `onConfigChanged`. Add behavioral tests in `tests/noctalia-plugin.test.mjs`.

**Acceptance criteria:**
- [x] Consecutive identical polls do NOT re-publish `snapshot_json` (verified by `snapshot_json` watcher count), yet still evaluate idle pill and scheduled due-time alerts on time.
- [x] Any change to tasks, active task, sort mode, error log, or local mutations immediately republishes `snapshot_json`.
- [x] All existing service behavioral tests pass with zero regressions.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Confirm `activeTask` live ticking in `widget.luau` / `panel.luau` / `desktop_widget.luau` is unaffected.

**Dependencies:** Task 2

**Files likely touched:**
- `service.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Small (2 files)

---

## Checkpoint 1: Diagnostics & CPU Budget Verified
- [x] `node --test` passes all unit, contract, and behavioral tests
- [x] `noctalia plugins lint .` exits 0 with 0 errors and 0 warnings
- [x] `service.luau` skips unchanged `DayView` + `json.encode` work while preserving alert timing

---

## Task 4: Fix `idle_pill.luau` card root layout, tighten top margin, and update spec status

**Description:** Update `idle_pill.luau` to wrap the inner capsule `ui.row` inside a `ui.column` card root (`width = 420`, `paddingH = 14`, `paddingV = 8`, `radius = 24`, `fill = colors.surfaceCard`, `border = colors.outline`, `borderWidth = 1`) matching `desktop_widget.luau`'s proven visible card structure. Set `margins = { top = 8 }` in `plugin.toml` so Hyprland positions the overlay pill right under the top bar. Update `tests/idle-pill.test.mjs` to assert `onOpen` + card structure and mark `spec/SPEC-reliability-and-pill-fix.md` as `Status: implemented`.

**Acceptance criteria:**
- [x] `idle_pill.luau` renders a `ui.column` card root containing the pill `ui.row`, with `onOpen` triggering render, zero hardcoded hex colors, and zero `noctalia.http` calls.
- [x] `plugin.toml` sets `margins = { top = 8 }` on `[[layer]]` `idle_pill` and passes `noctalia plugins lint .`.
- [x] `spec/SPEC-reliability-and-pill-fix.md` has `Status: implemented`.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Reload Noctalia (`noctalia msg config-reload`), trigger `test_pill`, and confirm via `hyprctl layers` + user visual check.

**Dependencies:** None

**Files likely touched:**
- `idle_pill.luau`
- `plugin.toml`
- `tests/idle-pill.test.mjs`
- `spec/SPEC-reliability-and-pill-fix.md`

**Estimated scope:** Medium (4 files)

---

## Checkpoint 2: Complete & Live Verified
- [x] All acceptance criteria in `spec/SPEC-reliability-and-pill-fix.md` are met
- [x] `node --test` passes 100% and `noctalia plugins lint .` reports 0 errors, 0 warnings
- [x] Live `node scripts/debug-connector.mjs` confirms API PASS and 0 new CPU budget errors
- [x] Ready for review
