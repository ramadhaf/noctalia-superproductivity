# Implementation Plan: Scheduled-Alert Pill Notification Behaviors (v2)

Source spec: `spec/SPEC-scheduled-alert-pill-v2.md`

## Overview
Add reschedule auto-dismiss, a FIFO alert queue with `+N` badge, a 10-minute Snooze button (`alarm-snooze`), and a 30-minute missed-alert catch-up window to `idle_pill.luau` and `service.luau`, while keeping the pill silent and standalone.

## Tasks

### Task 1: Add `+N` queue badge and Snooze (`alarm-snooze`) button to `idle_pill.luau`
- **Scope:** Small (`idle_pill.luau`, `tests/idle-pill.test.mjs`)
- **Verification:** `node --test tests/idle-pill.test.mjs`
- **Steps (TDD):**
  1. **RED:** Extend `tests/idle-pill.test.mjs` to assert:
     - `pill-more` (`+N`) badge renders when `pillAlert.moreCount > 0` and is omitted when `moreCount == 0` or nil.
     - `pill-snooze` (`alarm-snooze`, tooltip `"Snooze 10m"`) renders when `pillAlert.id` is present, dispatches `{ action = "snooze_idle_pill", taskId = ... }` over `layer_cmd_json`, and is omitted when `pillAlert` is nil or has no `id`.
     - Confirm failure.
  2. **GREEN:** Update `idle_pill.luau` with `pill-more` label, `pill-snooze` button, and `MAX_TITLE_CHARS = 30`. Confirm tests pass.
  3. **REFACTOR:** Keep `idle_pill.luau` concise and re-run `node --test tests/idle-pill.test.mjs`.

### Task 2: Implement reschedule auto-hide, FIFO queue, 10m Snooze, and 30m catch-up in `service.luau`
- **Scope:** Medium (`service.luau`, `tests/noctalia-plugin.test.mjs`)
- **Verification:** `node --test`
- **Steps (TDD):**
  1. **RED:** Add behavioral tests in `tests/noctalia-plugin.test.mjs` covering:
     - Rescheduled task (or cleared `dueWithTime`) auto-hides the pill on the next poll.
     - Simultaneous & back-to-back due tasks queue in FIFO order (earliest `dueWithTime` first), publish `moreCount = 1`, and advance to the next alert when the front alert is dismissed, started, marked done, or snoozed—only hiding the layer once the queue empties.
     - Snooze (`snooze_idle_pill`) hides the alert (or advances queue), re-surfaces the task after 10 minutes (`600000` ms) with zero `noctalia.notify` calls, and cancels silently if the task is started, completed, deleted, or rescheduled before 10 minutes elapse.
     - 30-minute catch-up window fires a task due 20 minutes ago once, while skipping a task due 35 minutes ago.
     - Confirm tests fail against current `service.luau`.
  2. **GREEN:** Implement `DUE_ALERT_WINDOW_MS = 1800000`, `SNOOZE_DURATION_MS = 600000`, `state.pillAlertQueue`, `state.snoozedAlerts`, `isTaskStillMatchingAlert`, FIFO sorting/advancement, and `snooze_idle_pill` in `service.luau`. Confirm `node --test` passes.
  3. **REFACTOR:** Review `service.luau` alert helpers for clarity and re-run `node --test`.

### Task 3: Update README & finalize spec
- **Scope:** Small (`README.md`, `spec/SPEC-scheduled-alert-pill-v2.md`)
- **Verification:** `node --test && noctalia plugins lint .`
- **Steps:**
  1. Update `README.md` to mention the 30-minute catch-up window, FIFO queue (`+N`), Snooze (`alarm-snooze`), and reschedule auto-hide.
  2. Mark `spec/SPEC-scheduled-alert-pill-v2.md` `Status: implemented`.
  3. Run full `node --test && noctalia plugins lint .`.
