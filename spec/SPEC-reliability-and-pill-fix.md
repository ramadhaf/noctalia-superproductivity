# Spec Delta: Reliability, Idle Pill Visibility & Connector Diagnostics

Status: implemented

## Objective
Eliminate recurring Luau `exceeded its CPU budget` errors in `service.luau` / `lib/day_view.luau`, make the Dynamic Island `idle_pill` layer visibly render right under the top bar on Hyprland, and upgrade `scripts/debug-connector.mjs` to auto-discover Super Productivity tokens and measure `/tasks` payload sizes.

**User:** Daily Super Productivity user on Noctalia v5 (`plugin_api = 56`, Hyprland).  
**Why now:** Live `noctalia.log` still shows CPU budget failures during `DayView` / `json.encode` on large task lists, `idle_pill` is mapped on Hyprland (`420×48`) but not visually appearing, and `debug-connector.mjs` returned `401` because the token lives outside the single default XDG path.

## Assumptions
1. `GET /tasks?includeDone=true` is large enough to push `DayView.buildTodayAndYesterday` + `noctalia.json.encode` over Noctalia's per-callback Luau CPU limit on repeated polls.
2. When raw `/tasks`, `/tags`, `activeTask`, `sortMode`, `connected`, `lastError`, and `todayDate` have not changed between idle polls, skipping `DayView` + `json.encode` preserves 100% UI accuracy while still running `evaluateIdleAlert(nowMs, cachedTodayView)` and `evaluateDueTimeAlerts(nowMs)` on every tick.
3. Stripping internal `_order` fields from published items and omitting nested `subtasks` arrays on `done` tasks shrinks `snapshot_json` without breaking any panel, widget, sticky note, or idle pill UI (panel drawer only needs subtasks on queued/expandable tasks — or if `done` tasks are expanded, they still show `subtaskDone/subtaskTotal` counts).
4. Wrapping `idle_pill.luau`'s root in `ui.column` (matching `desktop_widget.luau`'s proven visible card structure) with explicit `fill`, `border`, and `margins = { top = 8 }` (which sits right under Hyprland's bar exclusive zone) resolves the invisible layer issue.
5. `scripts/debug-connector.mjs` must never print raw API tokens or write any state/mutations.

## Current Behavior
- `service.luau` runs `DayView.buildTodayAndYesterday` + `noctalia.json.encode` inside `publishSnapshot()` on every single poll tick, even when nothing changed, and includes `_order` on every queued/done task item.
- `idle_pill.luau` uses a bare `ui.row` root with `margins = { top = 48 }` (`y=82` on Hyprland) and did not visually appear during live testing.
- `scripts/debug-connector.mjs` checks only `SP_API_TOKEN` and `$XDG_CONFIG_HOME/superProductivity/local-rest-api-token`.

## New Behavior

### 1. Smarter Read-Only Connector CLI (`scripts/debug-connector.mjs`)
- Search token sources in order (never printing token values, only source label + present/length):
  1. `SP_API_TOKEN` env var
  2. `$XDG_CONFIG_HOME/superProductivity/local-rest-api-token` (or `~/.config/...`)
  3. Flatpak path `~/.var/app/com.super_productivity.SuperProductivity/config/superProductivity/local-rest-api-token`
  4. Noctalia plugin setting `api_token` in `$XDG_STATE_HOME/noctalia/settings.toml` (or `~/.local/state/noctalia/settings.toml`)
- Probe both `GET /tasks` (open only) and `GET /tasks?includeDone=true` so the report compares byte sizes (`KB`) and task counts side-by-side.

### 2. Snapshot Payload Diet (`lib/day_view.luau`)
- Strip internal `_order` from every `queued` and `done` item after sorting (not needed in `snapshot_json`).
- Keep full `subtasks` on `queued` items (used by `panel.luau`'s expandable drawer), and set `subtasks = {}` on `done` items while preserving `subtaskTotal` and `subtaskDone` counts.
- Preserve 100% backward-compatibility for all existing `DayView` unit tests and UI consumers.

### 3. Fingerprint-Based Skip on Unchanged Polls (`service.luau`)
- Cache `lastSnapshotFingerprint` and `cachedTodayView` in `service.luau` state.
- Compute a lightweight O(1)/O(N-light) fingerprint from: `connected`, `todayDate`, `sortMode`, `lastError`, `#errorLog`, `quickAddSuccessSeq`, `activeTask` (`id`, `timeSpent`, `timeEstimate`, `startedAt`), raw `/tasks` byte length + task count + first/last task IDs & `isDone`/`timeSpent` sample (or raw response body string comparison via `Api.getTasks` returning/tracking raw hash/length), and `#tags` + `probe` state.
- When `publishSnapshot(force)` is called with `force ~= true` and the fingerprint matches `lastSnapshotFingerprint` AND `cachedTodayView ~= nil`:
  - Skip `DayView.buildTodayAndYesterday` and `noctalia.json.encode` completely.
  - Still run `evaluateIdleAlert(nowMs, state.cachedTodayView)` and `evaluateDueTimeAlerts(nowMs)` so idle pill and scheduled reminders always fire on time.
- Always force full rebuild (`force = true`) on mutations (`start`, `stop`, `set_done`, `defer`, `delete`, `quick_add`), `set_sort`, `clear_error_log`, `test_connection`, `onConfigChanged`, or any task/tag/active-task change.

### 4. Dynamic Island `idle_pill` Visual Fix (`idle_pill.luau`, `plugin.toml`)
- Match `desktop_widget.luau`'s proven visible Noctalia declarative card structure: wrap the pill content in a `ui.column` (or `ui.box`) root with `width = 420`, `paddingH = 14`, `paddingV = 8`, `radius = 24`, `fill = colors.surfaceCard`, `border = colors.outline`, `borderWidth = 1`, containing the inner `ui.row` (`gap = 8`, `align = "center"`).
- Set `margins = { top = 8 }` in `plugin.toml` so Hyprland places the overlay pill cleanly right under the top bar (`y ≈ 42–56`, not floating down at `y = 82`).
- Verify live via `noctalia msg config-reload` + `noctalia msg plugin superproductivity/widget:sync all test_pill` + `hyprctl layers`.

## Tech Stack
- Noctalia v5 Luau VM (`plugin_api = 56`, `--!nonstrict`, Lua 5.5 compatible subset)
- Node.js built-in test runner (`node:test`) + `scripts/debug-connector.mjs`
- `noctalia plugins lint .`

## Commands
- Full test & lint suite: `node --test`
- Official linter: `noctalia plugins lint .`
- Live connector diagnostics: `node scripts/debug-connector.mjs`
- Reload config: `noctalia msg config-reload`

## Project Structure
- `scripts/debug-connector.mjs` — Multi-path token discovery + `/tasks` vs `/tasks?includeDone=true` byte comparison
- `lib/day_view.luau` — Strip `_order` after sort; keep `done` items lean (`subtasks = {}`)
- `service.luau` — Poll fingerprint caching to skip unchanged `DayView` + `json.encode` while still running alert evaluators
- `idle_pill.luau` & `plugin.toml` — `ui.column` card root + `margins = { top = 8 }`
- `tests/noctalia-plugin.test.mjs` & `tests/idle-pill.test.mjs` — Unit/behavioral regression tests

## Code Style
```lua
--!nonstrict
-- Zero hardcoded hex colors, zero HTTP in UI, O(N) string handling, standard Lua/Luau subset.
```

## Testing Strategy
- **Unit tests:** `DayView` items omit `_order` and `done` items have empty `subtasks` while preserving `subtaskTotal`/`subtaskDone` and `queued` subtasks.
- **Behavioral tests:**
  - `service.luau`: unchanged consecutive polls do NOT re-encode/re-publish `snapshot_json` (verified via watcher call count), yet still trigger `evaluateIdleAlert` and `evaluateDueTimeAlerts`; any change to tasks, active task, sort mode, or error log immediately republishes.
  - `idle_pill.luau`: `onOpen` renders the `ui.column` capsule root with `Start` and `Dismiss` buttons over `layer_cmd_json`.
- **Live verification:** `node scripts/debug-connector.mjs` reports `PASS` on API + `0` recent CPU budget errors in `noctalia.log`, and `idle_pill` is visibly confirmed on Hyprland.

## Boundaries
- **Always:** Run `node --test` (includes `noctalia plugins lint .`), never print raw tokens in `debug-connector.mjs` or logs, keep `keyboard_focus = "none"` on `[[layer]]`.
- **Ask first:** Adding new `[[setting]]` keys or splitting `/tasks` into two separate polling cadences.
- **Never:** Skip alert evaluation (`evaluateIdleAlert` / `evaluateDueTimeAlerts`) when skipping unchanged `snapshot_json` rebuilds, or break active-task live ticking.

## Success Criteria
- [ ] `node scripts/debug-connector.mjs` discovers the token automatically (never printing raw token) and reports `/tasks` vs `/tasks?includeDone=true` sizes.
- [ ] `DayView` strips `_order` from published items and keeps `done` items lean without breaking any existing test or UI.
- [ ] `service.luau` skips redundant `DayView` + `json.encode` on unchanged polls while still firing idle pill and due-time alerts on time, reducing live `noctalia.log` CPU budget errors to 0.
- [ ] `idle_pill.luau` renders visibly right under the top bar (`margins = { top = 8 }`) with working **Start** and **Dismiss** buttons.
- [ ] `node --test` and `noctalia plugins lint .` pass with 0 errors and 0 warnings.

## Out of Scope (Deferred)
- Splitting `/tasks` (open) and `/tasks?includeDone=true` into dual polling intervals (revisit only if live testing still hits CPU limits on changed polls).
- Inline subtask/estimate editing, standup copy, `#tag` autocomplete, or custom pill position settings.

## Open Questions
- None — ready for approval.
