# Implementation Plan: Scheduled-Alert Notification Pill

Source spec: `spec/SPEC-scheduled-alert-pill.md`

## Overview
Repurpose `idle_pill` so it acts strictly as a scheduled task-reminder notification driven by `dueWithTime` alerts instead of idle timers, replacing `noctalia.notify` due-time toasts and removing unused idle-alert settings.

## Tasks

### Task 1: Render `snapshot.pillAlert` in `idle_pill.luau`
- **Scope:** Small (`idle_pill.luau`, `tests/idle-pill.test.mjs`)
- **Verification:** `node --test tests/idle-pill.test.mjs`
- **Steps (TDD):**
  1. **RED:** Update `tests/idle-pill.test.mjs` UI tests to verify `idle_pill.luau` renders `snapshot.pillAlert` with leading `"bell"` glyph, sanitized/redacted title + optional `scheduledTime` prefix, `pill-start`/`pill-done`/`pill-dismiss` targeting `pillAlert.id`, omits `pill-start`/`pill-done` when `pillAlert` is nil (`"No active reminder"`) or has no `id`, and handles nil/empty `snapshot_json` safely. Confirm failure.
  2. **GREEN:** Update `idle_pill.luau` to render from `snapshot.pillAlert` with `"bell"` glyph, defense-in-depth sanitization/redaction, and conditional action buttons. Confirm tests pass.
  3. **REFACTOR:** Clean up unused imports (`DayView`, `TimeUtil.nowMs` if unused) and re-run `node --test tests/idle-pill.test.mjs`.

### Task 2: Replace idle alerts & due toasts with scheduled-alert pill in `service.luau` and manifest
- **Scope:** Medium (`service.luau`, `plugin.toml`, `translations/en.json`, `tests/noctalia-plugin.test.mjs`, `tests/idle-pill.test.mjs`)
- **Verification:** `node --test`
- **Steps (TDD):**
  1. **RED:** Update service alert tests in `tests/noctalia-plugin.test.mjs` and `tests/idle-pill.test.mjs` to assert:
     - Being idle with queued tasks never shows `idle_pill` and never calls `noctalia.notify`.
     - When a non-done, non-active task's `dueWithTime` hits (within 5m window), `service.luau` publishes `snapshot.pillAlert` (sanitized/redacted title + `scheduledTime`) and shows `idle_pill` without calling `noctalia.notify`—even when another task is actively running, and even on fingerprint-skipped polls.
     - One-shot deduplication prevents re-firing the same `taskId:dueWithTime`; stale (>5m), done, future, non-finite, and active tasks do not fire.
     - Pill stays visible across polls until `dismiss_idle_pill`, layer `start`/`set_done`, matching-task `start`/`set_done`/`delete` from panel or external SP poll, `onConfigChanged`, or going offline.
     - `test_idle_pill` / IPC `test_pill` populates a preview `pillAlert` and shows `idle_pill`.
     - Confirm tests fail against current code.
  2. **GREEN:** Remove `evaluateIdleAlert` / `getIdleAlertConfig` / idle state fields from `service.luau`, remove `idle_alert_min` & `idle_alert_repeat_min` from `plugin.toml` and `translations/en.json`, and wire `evaluateDueTimeAlerts` + `state.pillAlertTask` + snapshot fingerprint + command handlers in `service.luau`.
  3. **REFACTOR:** Review `service.luau` for clarity and ensure `node --test` (including `noctalia plugins lint .`) passes cleanly.

### Task 3: Update documentation and close spec
- **Scope:** Small (`README.md`, `spec/SPEC-scheduled-alert-pill.md`)
- **Verification:** `node --test`
- **Steps:**
  1. Update `README.md` descriptions of `service.luau` and `idle_pill.luau` (and glyph list) to reflect scheduled-alert pill behavior.
  2. Mark `spec/SPEC-scheduled-alert-pill.md` `Status: implemented`.
  3. Run full `node --test` + `noctalia plugins lint .`.
