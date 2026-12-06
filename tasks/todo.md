# Tasks: Single-Task Sticky-Note Idle Pill

Source plan: `tasks/plan.md`  
Source spec: `spec/SPEC-idle-pill-sticky-note.md`

## Task 1: Update `idle_pill.luau` to single-task sticky-note layout with `pill-done`
- [x] **RED:** Update `tests/idle-pill.test.mjs` to expect `pin` glyph, single-task title without `"Idle · N queued"`, `pill-done` (`check`) button dispatching `set_done` (`isDone = true`), and empty-queue `"No tasks queued"` omitting `pill-start` and `pill-done`. Confirm test fails.
- [x] **GREEN:** Update `idle_pill.luau` with `pin` glyph, `MAX_TITLE_CHARS = 36`, single-task title readout, and `pill-done` button. Confirm `tests/idle-pill.test.mjs` passes.
- [x] **REFACTOR:** Clean up comments/formatting and re-run `node --test tests/idle-pill.test.mjs`.

## Task 2: Hide `idle_pill` on layer `set_done` in `service.luau` & finalize spec
- [x] **RED:** Add behavioral test in `tests/noctalia-plugin.test.mjs` asserting `layer_cmd_json` `set_done` hides `idle_pill` immediately, patches task done, and stays hidden on the follow-up poll while other tasks remain queued (and `panel_cmd_json` `set_done` does not hide the pill). Confirm test fails.
- [x] **GREEN:** Update `service.luau` `set_done` handler to call `hideIdlePill()` when `sender == "layer"`. Confirm test passes.
- [x] **REFACTOR & CLOSE:** Mark `spec/SPEC-idle-pill-sticky-note.md` `Status: implemented` and run full `node --test` + `noctalia plugins lint .`.
