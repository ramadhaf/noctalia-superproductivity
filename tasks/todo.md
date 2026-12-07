# Tasks: Scheduled-Alert Pill Notification Behaviors (v2)

Source plan: `tasks/plan.md`  
Source spec: `spec/SPEC-scheduled-alert-pill-v2.md`

## Task 1: Add `+N` queue badge and Snooze (`alarm-snooze`) button to `idle_pill.luau`
- [x] **RED:** Extend `tests/idle-pill.test.mjs` for `pill-more` (`+N`) badge and `pill-snooze` (`alarm-snooze`, `"Snooze 10m"`) button dispatching `snooze_idle_pill`. Confirm failure.
- [x] **GREEN:** Implement `pill-more` and `pill-snooze` in `idle_pill.luau`. Confirm `tests/idle-pill.test.mjs` passes.
- [x] **REFACTOR:** Clean up layout spacing and re-run `node --test tests/idle-pill.test.mjs`.

## Task 2: Implement reschedule auto-hide, FIFO queue, 10m Snooze, and 30m catch-up in `service.luau`
- [x] **RED:** Add behavioral tests in `tests/noctalia-plugin.test.mjs` for reschedule auto-hide, FIFO queue + `+N` advancement, 10m Snooze + auto-cancel, and 30m catch-up window (update stale window test from 6m to 35m). Confirm failure.
- [x] **GREEN:** Implement FIFO queue, reschedule validation, 10m Snooze, and 30m catch-up window in `service.luau`. Confirm `node --test` passes.
- [x] **REFACTOR:** Clean up helpers in `service.luau` and re-run `node --test`.

## Task 3: Update docs & close spec
- [x] Update `README.md` with 30m window, FIFO queue, Snooze (`alarm-snooze`), and reschedule auto-hide.
- [x] Mark `spec/SPEC-scheduled-alert-pill-v2.md` `Status: implemented` and run full `node --test && noctalia plugins lint .`.
