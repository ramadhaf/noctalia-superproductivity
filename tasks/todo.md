# Tasks: Desktop Sticky Note Widget (V1)

Source plan: `tasks/plan.md` | Source spec: `spec/SPEC-desktop-sticky-note.md`

## Task 1: Add `desktopWidget` test mock, register `[[desktop_widget]]` in `plugin.toml`, and add contract tests

**Description:** Extend `tests/helpers/run-noctalia-lua.mjs` with a deterministic `_G.desktopWidget` mock (`render`, `setWantsSecondTicks`, render counter), register `[[desktop_widget]]` (`id = "sticky_note"`, `entry = "desktop_widget.luau"`) in `plugin.toml` with a minimal valid `desktop_widget.luau` bootstrap, and add contract tests in `tests/noctalia-plugin.test.mjs` enforcing manifest validity, zero hardcoded hex colors, zero `noctalia.http` calls, and zero interactive controls.

**Acceptance criteria:**
- [x] `tests/helpers/run-noctalia-lua.mjs` exposes `_G.desktopWidget.render(tree)` and `_G.desktopWidget.setWantsSecondTicks(bool)` backed by `_G._test_host.desktopWidget`.
- [x] `plugin.toml` declares `[[desktop_widget]]` with `id = "sticky_note"`, `name`, `description`, and `entry = "desktop_widget.luau"`.
- [x] `tests/noctalia-plugin.test.mjs` asserts `[[desktop_widget]]` exists, entry script resolves, and `desktop_widget.luau` has no hardcoded hex colors, no `noctalia.http`, and no `onClick`/`ui.button`/`ui.input`.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .` (0 errors, 0 warnings)

**Dependencies:** None

**Files likely touched:**
- `tests/helpers/run-noctalia-lua.mjs`
- `plugin.toml`
- `desktop_widget.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Medium (4 files)

---

## Task 2: Implement `desktop_widget.luau` sticky note UI, background sync, and behavioral tests

**Description:** Implement the full passive sticky-note desktop widget in `desktop_widget.luau` using `noctalia.getColor` theme roles, `TimeUtil` formatting/sanitization, background `snapshot_json` state watching, and dynamic `desktopWidget.setWantsSecondTicks(bool)`. Add comprehensive behavioral tests in `tests/noctalia-plugin.test.mjs` covering all visual states, background list updates, active-task deduplication, overdue badges, `+N more` overflow truncation, and second-tick live clock updates.

**Acceptance criteria:**
- [x] Renders connecting, offline (with sanitized error), empty-day (`"All clear for today"`), idle queued list, and active+queued states without duplicating the active task in the queued list.
- [x] Displays up to 8 queued tasks with `OVERDUE` indicator when `item.isOverdue == true`, plus a `+N more` footer when more than 8 queued tasks exist.
- [x] Background updates to `noctalia.state.set("snapshot_json", ...)` immediately re-render the sticky note without any user interaction.
- [x] `desktopWidget.setWantsSecondTicks(true)` is enabled only when `snapshot.connected` and `snapshot.activeTask ~= nil`; `update()` advances the live `HH:MM:SS` clock and Today's logged total while active, and does not needlessly re-render when idle/offline.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .` (0 errors, 0 warnings)

**Dependencies:** Task 1

**Files likely touched:**
- `desktop_widget.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Small (2 files)

---

## Checkpoint: Core Feature Verified
- [x] `node --test` passes 100% of tests
- [x] `noctalia plugins lint .` reports 0 errors and 0 warnings
- [x] All functional acceptance criteria in `spec/SPEC-desktop-sticky-note.md` are verified by automated tests

---

## Task 3: Document Desktop Sticky Note widget in `README.md` and `AGENTS.md`

**Description:** Update `README.md` to document the new Desktop Sticky Note widget (including how to add it and live-verification glyph names `"pin"`, `"circle"`, `"player-play"`, `"clock-off"`) and update `AGENTS.md`'s Project Map and conventions to include `desktop_widget.luau` and `[[desktop_widget]]`.

**Acceptance criteria:**
- [x] `README.md` describes the Desktop Sticky Note widget in Features and lists its Tabler glyph names in the live-verification section.
- [x] `AGENTS.md` includes `desktop_widget.luau` in the Project Map and notes its passive, read-only `snapshot_json` consumer role.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`

**Dependencies:** Task 2

**Files likely touched:**
- `README.md`
- `AGENTS.md`

**Estimated scope:** Small (2 files)

---

## Checkpoint: Complete
- [x] All tasks checked off
- [x] `node --test` and `noctalia plugins lint .` pass with 0 errors and 0 warnings
- [x] Working tree diff reviewed and clean
