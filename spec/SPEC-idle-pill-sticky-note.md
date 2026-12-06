# Spec: Single-Task Sticky-Note Idle Pill

**Status:** implemented  
**Type:** Delta specification (updates `spec/SPEC-dynamic-island-idle-pill.md`)  
**Plugin:** `superproductivity/widget` (`plugin_api = 56`)

## 1. Intent & Context
The Dynamic Island idle reminder pill (`idle_pill.luau`) currently renders `"Idle · N queued · <task title>"` with only `Start` and `Dismiss` (`×`) actions. Showing the total queued count makes the pill feel like a full task list instead of a calm single-task sticky note, and quick tasks without a time estimate lack a one-click way to be checked off directly from the pill.

This delta turns `idle_pill` into a focused single-task sticky note: it displays only the top queued task's title (never the queued count), uses a `pin` icon, and offers one-click `Start`, `Mark done` (`check`), and `Dismiss` (`×`) actions.

## 2. Requirements

### R1. Single-Task Sticky-Note Pill UI (`idle_pill.luau`)
- Preserve the compact single-row capsule card structure: `ui.column` root (`key = "idle-pill-capsule"`, `width = 420`, `paddingH = 14`, `paddingV = 8`, `radius = 24`, `fill = colors.surfaceCard`, `border = colors.outline`, `borderWidth = 1`) wrapping a single `ui.row` (`key = "idle-pill-row"`, `gap = 8`, `align = "center"`).
- Replace the leading `clock` glyph with `pin` (`size = 15`, `color = colors.primary`).
- Update `pill-text` label to display **only** the single top queued task's title:
  - When `topTask ~= nil`: show `formatNextTitle(topTask.title)` (sanitized single-line via `TimeUtil.sanitizeSingleLineText`, secret-redacted via `ErrorLog.redactSecrets`, UTF-8 truncated to `MAX_TITLE_CHARS = 36` with `"…"`). Do **not** include `"Idle · N queued"` or any queued-task count.
  - When `topTask == nil` (nil/empty snapshot or empty queue): show `"No tasks queued"`.
- Action buttons on the right of `ui.spacer({})`:
  - When `topTaskId ~= nil`:
    1. `Start` button (`key = "pill-start"`, `glyph = "player-play"`, `text = "Start"`, `variant = "primary"`, `controlSize = "sm"`): dispatches `{ action = "start", taskId = topTaskId }` over `layer_cmd_json`.
    2. `Mark done` button (`key = "pill-done"`, `glyph = "check"`, `tooltip = "Mark done"`, `variant = "ghost"`, `controlSize = "sm"`): dispatches `{ action = "set_done", taskId = topTaskId, isDone = true }` over `layer_cmd_json`.
  - Always (including when queue is empty):
    3. `Dismiss` button (`key = "pill-dismiss"`, `glyph = "x"`, `tooltip = "Dismiss"`, `variant = "ghost"`, `controlSize = "sm"`): dispatches `{ action = "dismiss_idle_pill" }` over `layer_cmd_json`.
- When `topTaskId == nil`, omit both `pill-start` and `pill-done`, keeping `pill-dismiss`.

### R2. Hide Pill on Layer Mark-Done (`service.luau`)
- When `handleCommand(cmd, defaultSender)` processes `cmd.action == "set_done"` with `cmd.taskId`:
  - If `sender == "layer"`, call `hideIdlePill()` immediately before calling `Api.setTaskDone(...)`, matching the existing behavior of `cmd.action == "start"`.
  - Keep `state.lastIdleAlertMs` intact so the pill does not immediately reappear on the next poll; it waits until the configured repeat interval or next idle cycle.
  - Do not alter `set_done` behavior when triggered from `"panel"`.

### R3. Security & Architecture Invariants
- Zero hardcoded hex colors in `idle_pill.luau` (theme tokens via `UiShared.themeColors()` only).
- Zero `noctalia.http` calls in `idle_pill.luau` (all REST mutations stay in `service.luau` via `layer_cmd_json`).
- Continue sanitizing control characters and redacting `Bearer` / secret tokens from displayed task titles.
- Maintain Lua 5.5 + Luau (`--!nonstrict`) compatibility.

## 3. Success Criteria
1. `idle_pill.luau` renders `<pin> <top task title> [Start] [check] [×]` with no `"Idle"` or `"queued"` count text when a queued task exists.
2. Clicking `[check]` (`pill-done`) writes `{ sender = "layer", seq = <n>, action = "set_done", taskId = <topTaskId>, isDone = true }` to `layer_cmd_json`.
3. `service.luau` hides `idle_pill` immediately on `layer`-originated `set_done` and sends `PATCH /tasks/<id>` with `{ isDone = true }`, without immediately re-showing the pill on the next poll.
4. When the queue is empty, `idle_pill.luau` renders `"No tasks queued"`, omits both `pill-start` and `pill-done`, and retains `pill-dismiss`.
5. `node --test` and `noctalia plugins lint .` pass with 0 failures, 0 errors, and 0 warnings.

## 4. Out of Scope
- Changes to `desktop_widget.luau` (wallpaper sticky note).
- Changes to task sorting or top-task selection logic in `lib/day_view.luau`.
- Multi-task cycling or pagination inside `idle_pill.luau`.
- Manifest (`plugin.toml`) or `translations/en.json` changes.
