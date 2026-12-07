# Spec: Scheduled-Alert Notification Pill (`idle_pill`)

- **Status:** implemented
- **Topic:** scheduled-alert-pill
- **Date:** 2026-12-07
- **Supersedes:** Idle-timer triggering in `spec/SPEC-dynamic-island-idle-pill.md` and `spec/SPEC-idle-pill-sticky-note.md`

## Overview
Repurpose the floating top-center `idle_pill` overlay (`[[layer]]`) so it behaves like a real task-reminder notification: it **never** pops up just because the user is idle, and instead pops up **only** when a task's scheduled reminder time (`dueWithTime`, e.g. `@HH:MM` / `@+30m`) arrives—replacing the plain `noctalia.notify` due-time toast.

## Goals
1. Eliminate idle-timer popups (`evaluateIdleAlert`, `idle_alert_min`, `idle_alert_repeat_min`).
2. Fire the `idle_pill` layer when a non-done, non-active task's `dueWithTime` arrives within the 5-minute trigger window (`DUE_ALERT_WINDOW_MS = 300000`), even if another task's timer is currently running.
3. Display the specific due task (with sanitized/redacted title and scheduled `HH:MM` time) and one-click **Start**, **Mark Done**, and **Dismiss** actions over `layer_cmd_json`.
4. Keep the pill visible until the user clicks **Start**, **Mark Done**, or **Dismiss**, or until the alerted task is started, completed, or deleted in Super Productivity (or the service goes offline).
5. Preserve manual `test_idle_pill` / IPC `test_pill` testing and all existing security invariants.

## Detailed Requirements

### 1. Manifest & Translations (`plugin.toml`, `translations/en.json`)
- Remove `idle_alert_min` and `idle_alert_repeat_min` from `plugin.toml` and their corresponding keys from `translations/en.json`.
- Keep `[[layer]]` with `id = "idle_pill"`, `entry = "idle_pill.luau"`, `layer = "overlay"`, `anchors = ["top"]`, `width = 420`, `height = 48`, `keyboard_focus = "none"`, `margins = { top = 8 }`.

### 2. Service Alert Lifecycle (`service.luau`)
- Remove `getIdleAlertConfig`, `evaluateIdleAlert`, `state.idleSinceMs`, and `state.lastIdleAlertMs`.
- Add `state.pillAlertTask = nil` (shape: `{ id = <string|nil>, title = <string>, dueWithTime = <number|nil>, scheduledTime = <string|nil> }`).
- Include `pillAlert = state.pillAlertTask` in the published `snapshot_json` payload and include its fingerprint in `computeSnapshotFingerprint` so alert changes always publish `snapshot_json` immediately, while unchanged polls still skip republishing.
- Run `evaluateDueTimeAlerts(nowMs)` inside `publishSnapshot` before the fingerprint skip check:
  - If `not state.connected`: when `not state.idlePillManualTest`, clear `state.pillAlertTask` and call `hideIdlePill()`; return without firing new alerts.
  - If `state.pillAlertTask ~= nil` and `not state.idlePillManualTest`: check whether the alerted task was started (`activeId == pillAlertTask.id`), marked done (`task.isDone == true`), or deleted (absent from `state.tasks`). If so, clear `state.pillAlertTask` and call `hideIdlePill()`.
  - Iterate `state.tasks`: for each non-done task whose `id` is not `activeId` and whose finite `dueWithTime` satisfies `dueMs > 0 and dueMs <= nowMs and (nowMs - dueMs) <= DUE_ALERT_WINDOW_MS`:
    - Deduplicate one-shot per `tostring(task.id) .. ":" .. tostring(dueMs)` in `state.firedDueAlerts` (with 24h pruning).
    - Sanitize and redact the title (`TimeUtil.sanitizeSingleLineText` + `ErrorLog.redactSecrets` with `state.token`).
    - Set `state.pillAlertTask = { id = tostring(task.id), title = cleanTitle, dueWithTime = dueMs, scheduledTime = os.date("%H:%M", math.floor(dueMs / 1000)) }`, set `state.idlePillManualTest = false`, and call `showIdlePill()`.
    - Do **not** call `noctalia.notify` for scheduled task alerts.
- Layer & task commands:
  - `dismiss_idle_pill`: clears `state.pillAlertTask`, calls `hideIdlePill()`, publishes snapshot.
  - `start`: if `sender == "layer"` or `tostring(cmd.taskId)` matches `state.pillAlertTask.id`, clears `state.pillAlertTask` and calls `hideIdlePill()`.
  - `set_done`: if `sender == "layer"` or (`cmd.isDone == true` and `tostring(cmd.taskId)` matches `state.pillAlertTask.id`), clears `state.pillAlertTask` and calls `hideIdlePill()`.
  - `delete`: if `tostring(cmd.taskId)` matches `state.pillAlertTask.id`, clears `state.pillAlertTask` and calls `hideIdlePill()`.
  - `test_idle_pill` (and IPC `test_pill`): sets `state.idlePillManualTest = true`, populates `state.pillAlertTask` with a test preview (using the first actionable queued task if present, otherwise `{ id = nil, title = "Test scheduled task", scheduledTime = <current HH:MM> }`), publishes snapshot, and calls `showIdlePill()`.
  - `onConfigChanged`: clears `state.pillAlertTask` and calls `hideIdlePill()`.

### 3. Pill Layer UI (`idle_pill.luau`)
- Render from `snapshot.pillAlert` (never `noctalia.http`, theme colors only via `UiShared.themeColors()`).
- Leading glyph: `"bell"` (`size = 15`, `color = colors.primary`).
- Label (`key = "pill-text"`):
  - When `pillAlert` is a table: sanitize & redact `pillAlert.title` (defense-in-depth), truncate to `MAX_TITLE_CHARS` (36), and prefix with sanitized `pillAlert.scheduledTime .. " · "` when present.
  - When `pillAlert` is nil: render `"No active reminder"`.
- Buttons:
  - When `pillAlert` has a non-empty `id`: render `pill-start` (`Start`, `player-play`), `pill-done` (`check`, `Mark done`), and `pill-dismiss` (`x`, `Dismiss`) dispatching over `layer_cmd_json`.
  - When `pillAlert` is nil or has no `id`: omit `pill-start` and `pill-done`, keep `pill-dismiss`.

## Success Criteria
- Zero pill popups when idle for any duration (15m, 60m, etc.) with unscheduled or future-scheduled tasks.
- Pill pops up immediately when a non-done, non-active task's `dueWithTime` arrives within the 5-minute window, even while another task is actively running, and `noctalia.notify` is not called.
- Pill displays the specific due task's title (sanitized & secret-redacted) and scheduled `HH:MM`, and its Start / Mark Done buttons target that exact `taskId`.
- Pill stays visible across polls until Start, Mark Done, Dismiss, external completion/start/deletion of that task, or going offline.
- Manual `test_idle_pill` / IPC `test_pill` still displays the pill.
- `node --test` (including `noctalia plugins lint .`) passes with 0 errors and 0 warnings.

## Out of Scope
- Auto-hiding timeout on the pill.
- Restyling or moving the pill to a corner notification card.
- Multi-pill notification stacking/queuing.
- New alert types (e.g. estimate-overtime popups).
