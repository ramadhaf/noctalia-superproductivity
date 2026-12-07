# Plan: Live Noctalia Theme Color Roles

Source spec: `spec/SPEC-live-theme-color-roles.md`

## Overview

Replace static `noctalia.getColor(...)` hex lookups in `UiShared.themeColors()` with Noctalia v5 declarative UI semantic color role names (`"surface_container"`, `"primary_container"`, `"outline_variant"`, etc.) so Noctalia's declarative UI engine automatically resolves and live-updates colors across the desktop sticky note, popup panel, and idle pill whenever the user changes Noctalia's color scheme, dark/light mode, or wallpaper.

## Tasks

### Task 1: Semantic Noctalia role palette in `lib/ui_shared.luau`
- **Files:** `lib/ui_shared.luau`, `tests/noctalia-plugin.test.mjs`
- **Acceptance criteria:**
  - `UiShared.themeColors()` returns all 12 Noctalia v5 lowercase `snake_case` role names (including `onErrorContainer = "on_error_container"`), never calls `noctalia.getColor()`, never returns `#RRGGBB` strings, and returns a fresh table on each call.
  - Existing `panel.luau` over-estimate progress bar test asserts `fill == "error"` instead of a hex string.
- **Verification:** `node --test tests/noctalia-plugin.test.mjs`

### Task 2: Desktop sticky note, panel error strip, and idle pill live-role polish
- **Files:** `desktop_widget.luau`, `panel.luau`, `tests/desktop-sticky-note.test.mjs`, `tests/idle-pill.test.mjs`, `tests/noctalia-plugin.test.mjs`
- **Acceptance criteria:**
  - `desktop_widget.luau` sets `borderWidth = 1` on `sticky-note-card`, uses `colors.onPrimaryContainer` for the `active-callout` glyph/title/clock, and emits zero `#RRGGBB` strings anywhere in its rendered tree.
  - `panel.luau` uses `colors.onErrorContainer` for the `error-strip` label on `error_container`, and emits zero `#RRGGBB` strings anywhere in its rendered tree.
  - `idle_pill.luau` emits semantic role names (`"surface_container"`, `"outline_variant"`, `"primary"`, `"on_surface"`) and zero `#RRGGBB` strings anywhere in its rendered tree.
- **Verification:** `node --test`

### Task 3: Docs sync & spec closure
- **Files:** `AGENTS.md`, `desktop_widget.luau`, `idle_pill.luau`, `panel.luau`, `spec/SPEC-live-theme-color-roles.md`
- **Acceptance criteria:**
  - Update `AGENTS.md` theming convention to document semantic Noctalia color role names via `UiShared.themeColors()`.
  - Update stale header comments referencing `noctalia.getColor` in declarative UI files.
  - Mark `spec/SPEC-live-theme-color-roles.md` `Status: implemented`.
  - Full `node --test` and `noctalia plugins lint .` pass with 0 errors and 0 warnings.
- **Verification:** `node --test && noctalia plugins lint .`
