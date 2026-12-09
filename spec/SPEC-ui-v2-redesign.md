# Spec Delta: Noctalia Super Productivity UI Redesign — V2

Status: implemented  
References:
- `spec/SPEC-noctalia-cockpit-ui.md`
- `spec/SPEC-desktop-sticky-note.md`
- `spec/SPEC-diagnostics-probe.md`
- `spec/SPEC-scheduled-alert-pill-v2.md`
- `spec/SPEC-live-theme-color-roles.md`

## Objective
Upgrade all four declarative Noctalia v5 UI surfaces (`panel.luau`, `lib/panel_rows.luau`, `lib/panel_diagnostics.luau`, `desktop_widget.luau`, and `idle_pill.luau`) to the v2 visual hierarchy approved in the interview, while keeping `plugin.toml` untouched (`480×600` panel, `420×48` single-row `idle_pill`) so `.luau` edits hot-reload immediately.

## Commands
- Full test suite + lint check: `node --test`
- Focused v2 UI suite: `node --test tests/ui-v2-redesign.test.mjs`
- Direct manifest & Luau linter: `noctalia plugins lint .`

## Current vs. New Behavior

### 1. Semantic Color Roles (`lib/ui_shared.luau`)
- **Current:** Returns 12 semantic Noctalia v5 lowercase `snake_case` color roles (`primary`, `primaryContainer`, `onPrimaryContainer`, `surface`, `surfaceCard`, `surfaceHigh`, `outline`, `onSurface`, `onSurfaceMuted`, `error`, `errorContainer`, `onErrorContainer`).
- **New:** Adds `onPrimary = "on_primary"` for crisp foreground contrast on `primary`-filled focus badges while preserving all 12 existing roles. Zero hardcoded `#RRGGBB` hex literals.

### 2. Scannable Task Cards & Reusable Drawer (`lib/panel_rows.luau`)
- **Current:** Right-aligned Done + Start/Stop buttons, bordered resting cards, uppercase `OVERDUE` text, and drawer embedded inside `buildTaskRow`.
- **New:**
  - Exports `M.buildTaskDrawer(item, colors, tomorrowStr, rowCtx)` for reuse by both task rows and the panel Focus Hero card.
  - Left-aligned circular Done/Reopen toggle (`key = "done-<id>"`, `glyph = "circle"` / `"circle-check"`), separating completion from right-aligned Play (`track-<id>`).
  - Calm tonal resting cards (`radius = 10`, `borderWidth = 0`), adding `borderWidth = 1` only when active, expanded, or overdue.
  - Tonal status pills below the title: `overdue-pill-<id>` (`error_container` / `on_error_container`), `scheduled-pill-<id>` (`bell` + `@HH:MM` in `primary_container` / `on_primary_container` when `dueWithTime` is finite > 0), `subcount-pill-<id>` (`surface_container_high`), and up to 4 `#tag` chips.

### 3. Workday Cockpit Panel (`panel.luau`)
- **Current:** Flat header buttons, non-expandable Focus Banner with active task duplicated in the queued list below, no idle summary card, separate Quick-Add input + Add button, and crowded status/totals row.
- **New:**
  - Segmented `day-segmented` (`surface_container_high`, `radius = 10`) `Today | Yesterday` pill bar and compact date/logged subtitle in the header.
  - Expandable in-place Focus Hero (`active-focus-banner`, `radius = 12`): `"Focus"` badge (`primary`/`on_primary`), live clock + estimate, optional subtask count badge, `focus-done` & `focus-stop` actions, `focus-progress` (`height = 5`), and clickable `focus-hero-toggle` that expands `PanelRows.buildTaskDrawer` in place.
  - Active-task deduplication: when `viewedDay == "today"` and `statusTab == "queued"` and `activeTask` is shown in `active-focus-banner`, omit the duplicate `task-<activeId>` card from the queued list.
  - Idle `day-pace-card` + `day-pace-progress` showing daily completion count and logged/left totals when no timer is active.
  - Unified `quick-add-composer` (`surface_container_high`, `radius = 10`, `border = outline_variant`, `borderWidth = 1`) wrapping `quick-add-<rev>` and `Add`, keeping live `~`/`@` suggestions and preview pills intact.
  - Segmented `status-segmented` (`Queued · N` / `Done · N`) paired with `Left <rem>` and `sort-mode-toggle`.

### 4. Diagnostics & Connection Probe (`lib/panel_diagnostics.luau`)
- **Current:** Single-line middot-separated telemetry strip and plain-text PASS/FAIL lines.
- **New:**
  - `diagnostics-telemetry-grid`: 2×2 metric tiles (`telemetry-tile-poll`, `telemetry-tile-interval`, `telemetry-tile-token`, `telemetry-tile-action`) using `surface_container` (`radius = 8`), preserving all telemetry values (`42ms`, `Interval: 4s`, `Backoff: 10s`, `Token: file`, `quick_add (35ms)`).
  - `connection-probe-card` (`radius = 10`, `border = outline_variant`, `borderWidth = 1`) with `PASS` (`primary_container` / `on_primary_container`) and `FAIL` (`error_container` / `on_error_container`) pill badges and right-aligned step latency.

### 5. Desktop Sticky Note (`desktop_widget.luau`)
- **Current:** Plain header logged text, single-line active row, basic queued rows, `+N more` overflow only.
- **New:**
  - Header `header-completion` (`done/total`) alongside `header-status` pill (`surface_container_high`, `radius = 10`) and slim `day-progress` bar (`height = 4`).
  - Two-line `active-callout` `ui.column` (`radius = 10`, `fill = primary_container`, `border = primary`, `borderWidth = 1`) with `on_primary_container` text/glyphs, full readable title (`MAX_ACTIVE_TITLE_CHARS = 38`), live `active-clock`, and `active-progress` bar when `timeEstimate > 0`.
  - Queued rows show `error_container`/`on_error_container` `OVERDUE` pills or compact estimate readouts, plus `sticky-footer` showing `overflow-footer` (`+N more`) and remaining workload (`X left`).
  - Remains strictly passive/read-only (zero `ui.button`, `ui.input`, `onClick`, or `noctalia.http`).

### 6. Dynamic Island Scheduled-Alert Pill (`idle_pill.luau`)
- **Current:** Flat row with bare `"bell"` glyph, `"14:30 · Title"` string, and unbadged `+N` label.
- **New:**
  - Single-row `420×48` capsule (`idle-pill-capsule`, `width = 420`, `radius = 24`, `fill = surface_container`, `border = outline_variant`, `borderWidth = 1`).
  - Circular `pill-bell-badge` (`fill = primary_container`, `radius = 14`, `"bell"` glyph in `primary`), separate `pill-time-chip` (`fill = surface_container_high`, `radius = 8`, `pill-time` in `primary`), sanitized/redacted title in `pill-text`, and `pill-more-badge` (`fill = primary_container`, `radius = 10`, `pill-more` in `on_primary_container`), alongside `pill-start`, `pill-snooze`, `pill-done`, `pill-dismiss`.

## Success Criteria
1. All existing behavioral, contract, security, and quick-add tests pass (with only `Cockpit Task 3` and `idle-pill.test.mjs` updated for intentional v2 layout deltas).
2. `tests/ui-v2-redesign.test.mjs` verifies every v2 layout element, interactive drawer expansion inside Focus Hero, active-task deduplication, semantic role usage, and zero hex literals across all rendered trees.
3. `noctalia plugins lint .` reports 0 errors and 0 warnings across all `.luau` files.

## Boundaries
- **Always:** Start every `.luau` file with `--!nonstrict`; use Lua 5.5 + Luau-compatible syntax; use semantic color roles only; sanitize display strings and redact secrets.
- **Ask first:** Modifying `plugin.toml` dimensions or adding new settings/REST calls.
- **Never:** Edit `plugin.toml`, modify `widget.luau`, hardcode hex colors, call `noctalia.http` from UI scripts, or `git push`.

## Out of Scope
- `plugin.toml` changes, `widget.luau` changes, `service.luau` REST changes, or remote pushes.
