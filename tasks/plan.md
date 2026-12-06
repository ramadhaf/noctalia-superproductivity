# Plan: Single-Task Sticky-Note Idle Pill

Source spec: `spec/SPEC-idle-pill-sticky-note.md`

## Overview
Convert the Dynamic Island idle pill (`idle_pill.luau`) from a multi-task count readout (`"Idle · N queued · <task>"`) into a focused 1-task sticky note (`<pin> <task title> [Start] [check] [×]`), and teach `service.luau` to hide the pill immediately when a task is marked done from the layer.

## Task Breakdown

### Task 1: Single-task sticky-note UI & `pill-done` action in `idle_pill.luau`
- **Scope:** Small (2 files: `idle_pill.luau`, `tests/idle-pill.test.mjs`)
- **TDD approach:**
  1. **RED:** Update `tests/idle-pill.test.mjs` to assert:
     - Leading glyph is `pin` (not `clock`).
     - `pill-text` shows only the sanitized & Bearer-redacted top task title (no `"Idle"`, no `"queued"` count, no second/third task titles).
     - `pill-done` button (`glyph = "check"`, `tooltip = "Mark done"`) exists alongside `pill-start` and `pill-dismiss` when a queued task exists, and clicking it writes `{ sender = "layer", seq, action = "set_done", taskId, isDone = true }` to `layer_cmd_json`.
     - Empty queue renders `"No tasks queued"` and omits both `pill-start` and `pill-done` while retaining `pill-dismiss`.
  2. **GREEN:** Update `idle_pill.luau` to match the spec (`pin` glyph, `MAX_TITLE_CHARS = 36`, single-task title / `"No tasks queued"`, `pill-done` button).
  3. **REFACTOR:** Keep helpers minimal and readable; verify `node --test tests/idle-pill.test.mjs`.

### Task 2: Hide `idle_pill` on layer `set_done` in `service.luau` & finalize spec
- **Scope:** Small (3 files: `service.luau`, `tests/noctalia-plugin.test.mjs`, `spec/SPEC-idle-pill-sticky-note.md`)
- **TDD approach:**
  1. **RED:** Add behavioral test assertions in `tests/noctalia-plugin.test.mjs` verifying that sending `{ sender = "layer", seq, action = "set_done", taskId, isDone = true }` over `layer_cmd_json` hides `idle_pill` immediately, sends `PATCH /tasks/<id>` with `isDone = true`, and does not re-show the pill on the immediate follow-up poll even when other queued tasks remain. Also verify `panel`-originated `set_done` does not unexpectedly hide a visible pill when other tasks remain queued.
  2. **GREEN:** In `service.luau`, call `hideIdlePill()` inside the `cmd.action == "set_done" and cmd.taskId` branch when `sender == "layer"`.
  3. **REFACTOR & CLOSE:** Mark `spec/SPEC-idle-pill-sticky-note.md` as `Status: implemented` and verify full `node --test` + `noctalia plugins lint .`.

## Verification Gates
- `node --test` (all unit, contract, behavioral, and `noctalia plugins lint .` tests pass)
- 5-axis code review + mutation check
- Atomic local git commits (no `git push`)
- Live Noctalia reload (`noctalia msg config-reload`)
