# Implementation Plan: Noctalia Super Productivity UI Redesign (v2)

Source spec: `spec/SPEC-ui-v2-redesign.md`

## Overview
Upgrade all four declarative Noctalia v5 UI surfaces (`panel.luau`, `lib/panel_rows.luau`, `lib/panel_diagnostics.luau`, `desktop_widget.luau`, and `idle_pill.luau`, plus `onPrimary` in `lib/ui_shared.luau`) to the v2 visual language using strict semantic Noctalia color roles while keeping `plugin.toml` untouched for instant `.luau` hot-reload.

## Architecture Decisions
- **Reusable Task Drawer (`PanelRows.buildTaskDrawer`):** Extract the expandable drawer from `buildTaskRow` so both queued/done rows and the `panel.luau` Focus Hero share one implementation of subtasks, `Defer → Tomorrow`, and two-click `Delete`.
- **Active-Task Deduplication with In-Place Expansion:** Hide `task-<activeId>` from Today's Queued list when `active-focus-banner` is shown, while making `active-focus-banner` expandable in place (`focus-hero-toggle`).
- **Tonal Cards + Semantic Pills:** Replace heavy resting borders with tonal `surface_container` cards (`borderWidth = 0` at rest) and `error_container`/`primary_container`/`surface_container_high` pill badges.
- **Single-Row `420×48` Dynamic Island Pill:** Keep `idle_pill.luau` strictly single-row to respect `plugin.toml` (`width = 420, height = 48`).

## Task List

### Phase 1: Task Cards & Cockpit Panel
- [x] Task 1: Semantic `onPrimary` role, reusable `buildTaskDrawer`, and v2 scannable task cards (`lib/ui_shared.luau`, `lib/panel_rows.luau`, `tests/ui-v2-redesign.test.mjs`)
- [x] Task 2: Cockpit Panel v2 — segmented controls, expandable Focus Hero + deduplication, Day Pace card, and unified Quick-Add composer (`panel.luau`, `tests/ui-v2-redesign.test.mjs`, `tests/noctalia-plugin.test.mjs`)

### Checkpoint 1
- [x] Focused tests (`tests/ui-v2-redesign.test.mjs`, `tests/quick-add-suggestions.test.mjs`) pass

### Phase 2: Diagnostics, Sticky Note & Dynamic Island Pill
- [x] Task 3: Diagnostics v2 — 2×2 telemetry metric tiles and `PASS`/`FAIL` probe badges (`lib/panel_diagnostics.luau`, `tests/ui-v2-redesign.test.mjs`)
- [x] Task 4: Desktop Sticky Note v2 — completion pill, daily progress bar, 2-line active callout, and remaining footer (`desktop_widget.luau`, `tests/ui-v2-redesign.test.mjs`)
- [x] Task 5: Dynamic Island Alert Pill v2 — accented single-row `420×48` capsule (`idle_pill.luau`, `tests/idle-pill.test.mjs`, `tests/ui-v2-redesign.test.mjs`)

### Checkpoint 2: Complete
- [x] Full test suite passes (`node --test` excluding pre-existing `plugin.toml` lint schema baseline; 0 `.luau` lint errors/warnings in `noctalia plugins lint .`)
- [x] Code review across 5 axes + mutation check passed
- [x] Clean local atomic commits landed
