# Spec: Scheduled-Alert Pill Notification Behaviors (v2)

- **Status:** implemented
- **Topic:** scheduled-alert-pill-v2
- **Date:** 2026-12-07
- **Extends:** `spec/SPEC-scheduled-alert-pill.md`

## Overview
Harden the scheduled-alert notification pill (`service.luau` + `idle_pill.luau`) with full notification lifecycle behaviors while keeping it silent and standalone:
1. Auto-clear alerts if the task is rescheduled or its `dueWithTime` is cleared in Super Productivity.
2. FIFO alert queue with a `+N` indicator so simultaneous or back-to-back scheduled tasks are never overwritten.
3. Compact **Snooze (+10m)** button on the pill (`alarm-snooze`) that re-alerts 10 minutes later and auto-cancels if the task is started, completed, deleted, or rescheduled first.
4. Silent and standalone (no `noctalia.notify` mirroring, no audio).
5. Widen the missed-alert catch-up window from 5 minutes to **30 minutes** (`1800000` ms) for short laptop sleeps/locks.

## Detailed Requirements

### 1. Reschedule / Clear-Time Auto-Dismiss (`service.luau`)
- Every queued alert records `dueWithTime` (finite epoch ms).
- On each `evaluateDueTimeAlerts(nowMs)` pass (when not in manual test mode), an alert remains valid only if:
  - Its `id` is not the currently active task (`activeId`), AND
  - The task still exists in `state.tasks` with `isDone ~= true`, AND
  - If the alert had a `dueWithTime`, the task's current `dueWithTime` is still finite, positive, and equal to the alert's `dueWithTime`.
- Invalidated alerts are removed from `state.pillAlertQueue` (and any matching entry in `state.snoozedAlerts` is canceled). If the queue becomes empty, `hideIdlePill()` is called.

### 2. FIFO Alert Queue & `+N` Indicator (`service.luau`, `idle_pill.luau`)
- Replace single `state.pillAlertTask` with `state.pillAlertQueue = {}` (bounded to `MAX_PILL_ALERT_QUEUE = 25`).
- Newly due tasks discovered in the same poll are sorted by `(dueMs ASC, original index ASC)` and appended in FIFO order without duplicating an already-queued `taskId`.
- `snapshot.pillAlert` publishes the front entry (`state.pillAlertQueue[1]`) plus `moreCount = math.max(0, #state.pillAlertQueue - 1)`.
- `computeSnapshotFingerprint` includes the front alert's `id`, `title`, `scheduledTime`, and `moreCount` so queue transitions always republish `snapshot_json`.
- When the user clicks **Start**, **Mark done**, **Snooze**, or **Dismiss** (or the front task is auto-cleared), the front alert is removed; if another alert remains in the queue, the pill stays open and immediately renders the next alert. When the queue empties, `hideIdlePill()` is called.
- In `idle_pill.luau`, when `alert.moreCount > 0`, render a compact `pill-more` badge (`"+" .. tostring(moreCount)`).

### 3. Snooze (+10m) (`service.luau`, `idle_pill.luau`)
- Add `SNOOZE_DURATION_MS = 600000` (10 minutes) and `state.snoozedAlerts = {}` keyed by `taskId` (`{ id, dueWithTime, wakeAtMs }`).
- In `idle_pill.luau`, when `alert.id` is non-empty, render a ghost button `key = "pill-snooze"`, `glyph = "alarm-snooze"`, `tooltip = "Snooze 10m"`, dispatching `{ action = "snooze_idle_pill", taskId = alertTaskId }` over `layer_cmd_json`.
- In `service.luau`, `snooze_idle_pill` removes the matching alert from `state.pillAlertQueue`, stores `{ id, dueWithTime, wakeAtMs = nowMs + 600000 }` in `state.snoozedAlerts`, hides the pill if the queue is now empty, and publishes `snapshot_json`.
- On subsequent polls:
  - If a snoozed task is started, completed, deleted, or rescheduled before `wakeAtMs`, its snooze entry is canceled without re-alerting.
  - Once `nowMs >= wakeAtMs` and the task still matches, the snooze entry is removed and the task is re-enqueued into `state.pillAlertQueue` and shown (without calling `noctalia.notify`).
- `onConfigChanged` clears both `state.pillAlertQueue` and `state.snoozedAlerts`.

### 4. Silent & Standalone + 30-Minute Catch-Up Window
- Never call `noctalia.notify` for scheduled task alerts (manual `test_due_toast` / `test_toast` diagnostic trigger remains untouched).
- Increase `DUE_ALERT_WINDOW_MS` from `300000` (5 minutes) to `1800000` (30 minutes), retaining one-shot deduplication via `state.firedDueAlerts`.

## Success Criteria
- Rescheduling or clearing `dueWithTime` on an alerted task auto-hides the pill (or advances to the next queued alert) on the next poll.
- Two tasks due simultaneously or back-to-back queue in FIFO order (earliest `dueWithTime` first), show `+1` on the pill, and advance to the second task upon Dismiss / Start / Mark Done / Snooze of the first.
- Clicking Snooze hides the pill (or advances queue), re-shows the task after 10 minutes, and cancels silently if the task is completed/started/deleted/rescheduled before 10 minutes elapse.
- Tasks up to 30 minutes past `dueWithTime` still fire once (catch-up after sleep), while tasks >30 minutes old are skipped.
- Zero `noctalia.notify` calls for scheduled alerts.
- `node --test` and `noctalia plugins lint .` pass with 0 errors and 0 warnings.

## Out of Scope
- Audio cues, `noctalia.notify` mirroring, Do-Not-Disturb queries.
- Configurable snooze duration or catch-up window settings in `plugin.toml`.
- Mutating Super Productivity's `dueWithTime` via HTTP `PATCH` when snoozing.
