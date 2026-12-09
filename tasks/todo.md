# Tasks: Noctalia Super Productivity UI Redesign (v2)

Source plan: `tasks/plan.md`  
Source spec: `spec/SPEC-ui-v2-redesign.md`

## Task 1: Semantic `onPrimary` role, reusable drawer & v2 task cards
- [x] **RED:** Create `tests/ui-v2-redesign.test.mjs` testing `UiShared.themeColors().onPrimary`, `PanelRows.buildTaskDrawer`, left-side `done-<id>` circle toggle, tonal resting card (`borderWidth = 0`), `overdue-pill-<id>`, `scheduled-pill-<id>`, and `subcount-pill-<id>`. Confirm failure.
- [x] **GREEN:** Update `lib/ui_shared.luau` and `lib/panel_rows.luau`. Confirm `node --test tests/ui-v2-redesign.test.mjs` passes.
- [x] **REFACTOR:** Review `lib/panel_rows.luau` for clarity and zero hex colors; re-run focused tests.

## Task 2: Cockpit Panel v2 — segmented controls, expandable Focus Hero + dedup, Day Pace & composer
- [x] **RED:** Add failing v2 panel tests in `tests/ui-v2-redesign.test.mjs` (`day-segmented`, `focus-hero-toggle` in-place drawer, active-task deduplication, `focus-done`/`focus-stop`, `day-pace-card`, `quick-add-composer`, `status-segmented`, zero hex colors) and update `Cockpit Task 3` in `tests/noctalia-plugin.test.mjs`. Confirm failure.
- [x] **GREEN:** Implement v2 cockpit layout in `panel.luau`. Confirm `node --test tests/ui-v2-redesign.test.mjs tests/quick-add-suggestions.test.mjs` pass.
- [x] **REFACTOR:** Extract `buildFocusHero` / `buildDayPaceCard` helpers cleanly; re-run focused tests.

## Checkpoint 1
- [x] `node --test tests/ui-v2-redesign.test.mjs tests/quick-add-suggestions.test.mjs` green.

## Task 3: Diagnostics v2 — 2×2 telemetry metric tiles & probe pill badges
- [x] **RED:** Add failing diagnostics grid & probe badge tests to `tests/ui-v2-redesign.test.mjs`. Confirm failure.
- [x] **GREEN:** Update `lib/panel_diagnostics.luau` (`diagnostics-telemetry-grid` 2×2 tiles + `PASS`/`FAIL` pill badges). Confirm `node --test tests/ui-v2-redesign.test.mjs` passes.
- [x] **REFACTOR:** Clean up `buildMetricTile` helper; re-run focused tests.

## Task 4: Desktop Sticky Note v2 — completion pill, progress bar, 2-line active callout & footer
- [x] **RED:** Add failing Sticky Note v2 assertions to `tests/ui-v2-redesign.test.mjs`. Confirm failure.
- [x] **GREEN:** Update `desktop_widget.luau` while preserving all existing `tests/desktop-sticky-note.test.mjs` contracts. Confirm `node --test tests/desktop-sticky-note.test.mjs tests/ui-v2-redesign.test.mjs` pass.
- [x] **REFACTOR:** Verify passive/read-only invariants and zero hex colors.

## Task 5: Dynamic Island Alert Pill v2 — accented single-row `420×48` capsule
- [x] **RED:** Update `tests/idle-pill.test.mjs` and add v2 pill assertions in `tests/ui-v2-redesign.test.mjs` (`pill-bell-badge`, `pill-time-chip`, `pill-time`, `pill-text`, `pill-more-badge`). Confirm failure.
- [x] **GREEN:** Update `idle_pill.luau`. Confirm `node --test tests/idle-pill.test.mjs tests/ui-v2-redesign.test.mjs` pass.
- [x] **REFACTOR:** Verify `MAX_TITLE_CHARS`, secret redaction, and zero hex colors.

## Checkpoint 2 & Closure
- [x] Mark `spec/SPEC-ui-v2-redesign.md` `Status: implemented`.
- [x] Run full `node --test` and `noctalia plugins lint .` (0 `.luau` errors/warnings).
- [x] Run 5-axis code review + mutation check + clean local atomic git commits.
