# Spec Delta: Dynamic Island Idle Reminder Pill (`[[layer]]`)

Status: implemented

## Objective
Replace the regular desktop notification toast (`noctalia.notify`) for idle reminders with a **Dynamic Island-style floating pill** rendered via Noctalia v5's native `[[layer]]` surface (`plugin_api >= 36`, verified on `plugin_api = 56`). The pill floats top-center right under the bar without stealing keyboard focus, displays the queued count and next task, and offers one-click **Start** and **Dismiss** actions.

**User:** Daily Super Productivity user on Noctalia v5.  
**Why now:** A regular corner notification toast feels like background noise; a Dynamic Island capsule anchored top-center under the bar gives an unmistakable, interactive, non-focus-stealing nudge when you forget to start a timer.

## Assumptions
1. `[[layer]]` in `plugin.toml` supports `id`, `entry`, `layer = "overlay"`, `anchors = ["top"]`, `keyboard_focus = "none"`, and `margins` (exact TOML keys will be validated against `noctalia plugins lint .`).
2. `noctalia.layer.show("idle_pill")` and `noctalia.layer.hide("idle_pill")` accept the `[[layer]]` entry `id` (or full `superproductivity/widget:idle_pill` if required by Noctalia v5.6.0 — verified live and guarded via `pcall`).
3. Clicking **Start** on the pill starts the top queued task (`today.queued[1]`, respecting the active sort mode) and immediately hides the pill.
4. Clicking **Dismiss** hides the pill immediately and respects `idle_alert_repeat_min` before showing again (or stays hidden for the rest of the idle stretch if `idle_alert_repeat_min == 0`).
5. Starting any task (from the panel, Super Productivity, or the pill), going offline, or emptying Today's queue automatically hides the pill.

## Current Behavior
- `service.luau` tracks `idleSinceMs` and `lastIdleAlertMs` using `idle_alert_min` (default `15`) and `idle_alert_repeat_min` (default `30`), and calls `noctalia.notify("No timer running", body)` when idle.
- `plugin.toml` declares `[[service]]`, `[[widget]]`, `[[panel]]`, and `[[desktop_widget]]`, with no `[[layer]]` entry.

## New Behavior

### 1. Manifest Declaration (`plugin.toml`)
- Add a `[[layer]]` entry:
  - `id = "idle_pill"`
  - `entry = "idle_pill.luau"`
  - `layer = "overlay"`
  - `anchors = ["top"]`
  - `width = 420`
  - `height = 48`
  - `keyboard_focus = "none"`
  - Top margin positioned right under the top bar (e.g. `margins = { top = 8 }`).

### 2. Dynamic Island Pill Entry (`idle_pill.luau`)
- Declarative `layer.render(tree)` UI styled as a rounded Dynamic Island capsule (`radius = 24`, theme-native colors from `UiShared.themeColors()` — zero hardcoded hex colors, zero `noctalia.http` calls):
  - Left: `"clock"` / `"alert-triangle"` glyph + concise single-line text: `"Idle · <N> queued · <truncated next task title>"` (sanitized via `TimeUtil.sanitizeSingleLineText`, redacted via `ErrorLog.redactSecrets`, truncated safely with `TimeUtil.truncateUtf8`).
  - Right: compact **"Start"** button (`glyph = "player-play"`, `variant = "primary"`) when a top queued task exists, and **"Dismiss"** button (`glyph = "x"`, `variant = "ghost"`).
- Subscribes to `snapshot_json` via `noctalia.state.watch("snapshot_json", ...)` so the pill stays live if tasks or sort order change while visible.
- Dispatches `{ action = "start", taskId = topTaskId }` or `{ action = "dismiss_idle_pill" }` over `layer_cmd_json` (sequenced with `cmdSeq`, matching `panel_cmd_json` / `widget_cmd_json`).

### 3. Service Lifecycle Control (`service.luau`)
- Watch `layer_cmd_json` alongside `panel_cmd_json` and `widget_cmd_json`.
- Track `idlePillVisible = false`.
- `showIdlePill()` calls `pcall(noctalia.layer.show, "idle_pill")` (guarded on `type(noctalia.layer) == "table" and type(noctalia.layer.show) == "function"`) and sets `state.idlePillVisible = true`.
- `hideIdlePill()` calls `pcall(noctalia.layer.hide, "idle_pill")` when `state.idlePillVisible == true` and sets `state.idlePillVisible = false`.
- `evaluateIdleAlert(nowMs, todayView)`:
  - When disconnected, `state.activeTask ~= nil`, or `todayView.queuedCount <= 0`: resets `idleSinceMs` / `lastIdleAlertMs` AND calls `hideIdlePill()`.
  - When idle threshold + repeat cooldown are satisfied: sets `state.lastIdleAlertMs = nowMs` and calls `showIdlePill()` (replaces `noctalia.notify`).
- Handle `action == "dismiss_idle_pill"` in `handleCommand`: calls `hideIdlePill()` (leaving `lastIdleAlertMs` intact so `idle_alert_repeat_min` governs any future repeat).
- On `onConfigChanged()`: hides the pill if `idle_alert_min == 0` or config resets idle state.

## Tech Stack
- Noctalia v5 Luau VM (`plugin_api = 56`, `--!nonstrict`, Lua 5.5 compatible subset)
- Node built-in test runner (`node:test`) + `tests/helpers/run-noctalia-lua.mjs` (extended with `noctalia.layer` + `layer.render` shims)
- `noctalia plugins lint .`

## Commands
- Full test & lint suite: `node --test`
- Focused test run: `node --test --test-name-pattern="Dynamic Island"`
- Official linter: `noctalia plugins lint .`
- Reload config on live Noctalia: `noctalia msg config-reload`

## Project Structure
- `plugin.toml` — Declares `[[layer]]` (`id = "idle_pill"`, `entry = "idle_pill.luau"`)
- `idle_pill.luau` — Declarative Dynamic Island capsule UI (`layer.render`, `ui.*`, `layer_cmd_json`)
- `service.luau` — Watches `layer_cmd_json`, controls `noctalia.layer.show` / `hide` in `evaluateIdleAlert` & `dismiss_idle_pill`
- `tests/helpers/run-noctalia-lua.mjs` — Adds `noctalia.layer.{show,hide,configure}` and `layer.render` shims
- `tests/noctalia-plugin.test.mjs` — Contract, security, and behavioral tests for `idle_pill.luau` and `service.luau`
- `README.md` / `AGENTS.md` — Document `idle_pill.luau` and live-verification notes

## Code Style
```lua
--!nonstrict
local TimeUtil = require("./lib/time_util.luau")
local UiShared = require("./lib/ui_shared.luau")
-- Zero hardcoded hex colors, zero noctalia.http calls, standard Lua/Luau subset.
```

## Testing Strategy
- **Contract tests:** `plugin.toml` declares `[[layer]]` pointing to `idle_pill.luau`; `idle_pill.luau` has zero hardcoded hex colors and zero `noctalia.http` calls; `noctalia plugins lint .` passes with 0 errors and 0 warnings.
- **Behavioral tests:**
  - `service.luau` calls `noctalia.layer.show("idle_pill")` when idle threshold is reached (never `noctalia.notify`), calls `noctalia.layer.hide("idle_pill")` on `dismiss_idle_pill`, active task start, offline, or empty Today queue, and respects `idle_alert_repeat_min` and `idle_alert_min = 0`.
  - `idle_pill.luau` renders sanitized, secret-redacted pill text and dispatches `start` (with top queued task ID) and `dismiss_idle_pill` over `layer_cmd_json`.

## Boundaries
- **Always:** Run `node --test` (includes `noctalia plugins lint .`), keep `keyboard_focus = "none"` so the pill never steals focus, sanitize and redact task titles, use theme colors via `noctalia.getColor(...)`.
- **Ask first:** Changing `idle_alert_min` defaults or adding new `[[setting]]` keys.
- **Never:** Call `noctalia.http` from `idle_pill.luau`, hardcode hex colors, show the pill while a task timer is running, or leave the pill stuck visible after starting a task or going offline.

## Success Criteria
- [ ] `plugin.toml` declares `[[layer]]` (`idle_pill.luau`) and passes `noctalia plugins lint .` with 0 errors and 0 warnings.
- [ ] `service.luau` shows the `idle_pill` layer when connected, idle >= `idle_alert_min`, and Today has queued tasks, and hides it automatically on Dismiss, Start, active task detection, offline, or empty queue.
- [ ] `idle_pill.luau` renders a rounded capsule pill with queued count, sanitized next task title, **Start** button, and **Dismiss** button, dispatching sequenced commands over `layer_cmd_json`.
- [ ] `node --test` passes 100% of existing and new tests.

## Out of Scope (Deferred)
- Smooth CSS/spring expansion animations (controlled by Noctalia's layer compositor).
- Snooze duration picker on the pill (V2 candidate).
- Showing the pill while a task is actively running (explicitly out of scope — active over-estimate uses quiet bar text only).

## Open Questions
- None — ready to review and approve.
