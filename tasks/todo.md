# Tasks: Scheduled-Alert Notification Pill

Source plan: `tasks/plan.md`  
Source spec: `spec/SPEC-scheduled-alert-pill.md`

## Task 1: Render `snapshot.pillAlert` in `idle_pill.luau`
- [x] **RED:** Update `tests/idle-pill.test.mjs` UI tests for `snapshot.pillAlert` rendering (`bell` glyph, sanitized/redacted title + `scheduledTime`, Start/Done/Dismiss buttons, nil/`id == nil` fallback). Confirm failure.
- [x] **GREEN:** Implement `snapshot.pillAlert` rendering in `idle_pill.luau`. Confirm `tests/idle-pill.test.mjs` UI tests pass.
- [x] **REFACTOR:** Clean up unused imports and re-run `node --test tests/idle-pill.test.mjs`.

## Task 2: Drive `idle_pill` from due-time alerts in `service.luau` & remove idle settings
- [x] **RED:** Update service alert tests in `tests/noctalia-plugin.test.mjs` and `tests/idle-pill.test.mjs` for scheduled-alert pill behavior (no idle popups, no `noctalia.notify` for due alerts, `pillAlert` publication, active-other-task support, dismissal & external completion/start/delete auto-hide, `test_pill` preview). Confirm failure.
- [x] **GREEN:** Update `service.luau`, `plugin.toml`, and `translations/en.json` to implement scheduled-alert pill lifecycle and remove idle-alert settings. Confirm `node --test` passes.
- [x] **REFACTOR:** Clean up dead code/comments and re-run `node --test`.

## Task 3: Update docs & close spec
- [x] Update `README.md` to document scheduled-alert pill behavior and `"bell"` glyph.
- [x] Mark `spec/SPEC-scheduled-alert-pill.md` `Status: implemented` and run full `node --test`.
