# Spec: Live Noctalia Theme Color Roles

- **Status:** implemented
- **Target runtime:** Noctalia v5 (`plugin_api = 56`, verified on Noctalia v5.6.0; container roles require `plugin_api >= 43`)
- **Affected modules:** `lib/ui_shared.luau`, `desktop_widget.luau`, `panel.luau`, `idle_pill.luau`, `lib/panel_rows.luau`, `lib/panel_diagnostics.luau`, `AGENTS.md`, `tests/*`

## Problem Statement

`UiShared.themeColors()` currently resolves colors by calling `noctalia.getColor(role)` at render time and passing the resulting static `#RRGGBB` hex strings into declarative `ui.*` props (`fill`, `border`, `color`, `track`).

This causes two user-visible defects — especially noticeable on the always-on **desktop sticky note** (`desktop_widget.luau`):

1. **Frozen colors on theme/wallpaper switches:** Noctalia's declarative UI engine (`desktopWidget.render`, `panel.render`, `layer.render`) treats `#RRGGBB` strings as fixed, non-theme-aware overrides. When the user changes Noctalia's color scheme, dark/light mode, or wallpaper-derived palette, the retained widget tree keeps the stale `#RRGGBB` values until the script happens to re-render (which never happens while idle on the desktop sticky note).
2. **Initial palette & contrast mismatches:** Any `nil` return from `noctalia.getColor(role)` falls back to `surface` or `on_surface`, flattening card backgrounds (`surface` on `surface`) or painting harsh borders (`on_surface`). Additionally, `desktop_widget.luau` omits `borderWidth = 1` on its card container and uses `colors.primary` instead of `colors.onPrimaryContainer` for foreground content inside its `primary_container` active callout.

## Confirmed Intent

- **Outcome:** Make the desktop sticky note (and the shared theme palette used by the panel and idle pill) accurately follow Noctalia's active color scheme on initial render and automatically adapt whenever Noctalia's theme or wallpaper changes.
- **Constraint:** Zero hardcoded hex colors, zero manual color settings in `plugin.toml`, compatible with Noctalia v5 (`plugin_api = 56`) and local Lua 5.5 tests (`node --test`).
- **Out of scope:** Custom color-picker settings, manual theme overrides, bar widget layout changes, or Super Productivity REST API changes.

## Design & Requirements

### R1 — Semantic Role Names in `UiShared.themeColors()`
`UiShared.themeColors()` MUST return a fresh table mapping semantic UI keys to Noctalia v5 lowercase `snake_case` color role names (NOT resolved `#RRGGBB` hex strings and NOT calling `noctalia.getColor()`):

| Key | Noctalia Role Name |
| --- | --- |
| `primary` | `"primary"` |
| `primaryContainer` | `"primary_container"` |
| `onPrimaryContainer` | `"on_primary_container"` |
| `surface` | `"surface"` |
| `surfaceCard` | `"surface_container"` |
| `surfaceHigh` | `"surface_container_high"` |
| `outline` | `"outline_variant"` |
| `onSurface` | `"on_surface"` |
| `onSurfaceMuted` | `"on_surface_variant"` |
| `error` | `"error"` |
| `errorContainer` | `"error_container"` |
| `onErrorContainer` | `"on_error_container"` |

Per [Noctalia Declarative UI docs](https://docs.noctalia.dev/development/plugins/declarative-ui), passing semantic color role names to `fill`, `border`, `color`, and `track` allows Noctalia's declarative UI runtime to resolve them against the active palette on initial render **and** automatically re-paint retained trees whenever the theme or wallpaper palette changes.

### R2 — Desktop Sticky Note Card & Contrast Polish (`desktop_widget.luau`)
- The root card `ui.column` (`key = "sticky-note-card"`) MUST set `fill = colors.surfaceCard` (`"surface_container"`), `border = colors.outline` (`"outline_variant"`), and `borderWidth = 1`.
- The active task callout (`key = "active-callout"`) MUST use `fill = colors.primaryContainer` (`"primary_container"`) and `colors.onPrimaryContainer` (`"on_primary_container"`) for its play glyph, title, and live clock so contrast remains legible across all light, dark, and wallpaper-generated palettes.
- Every `color`, `fill`, and `border` prop in the rendered tree MUST be a semantic role name (never a `#RRGGBB` hex string).

### R3 — Shared Surface Consistency (`panel.luau`, `idle_pill.luau`, `lib/panel_rows.luau`, `lib/panel_diagnostics.luau`)
- All declarative surfaces consume `UiShared.themeColors()`, automatically inheriting live semantic role names across every `fill`, `border`, `color`, and `track` prop.
- In `panel.luau`, the error strip (`fill = colors.errorContainer`) MUST use `colors.onErrorContainer` (`"on_error_container"`) for its label color so error text stays legible on `error_container`.
- Zero `#RRGGBB` hex literals exist anywhere in `lib/ui_shared.luau`, `desktop_widget.luau`, `panel.luau`, `idle_pill.luau`, `lib/panel_rows.luau`, or `lib/panel_diagnostics.luau`.

### R4 — Immutability & Backward-Safe Contract
- `UiShared.themeColors()` returns a fresh table on each call so callers cannot mutate shared module state.
- `desktop_widget.luau` remains strictly passive and read-only (no `noctalia.http`, no `ui.button`, no `ui.input`, no `onClick`).

## Success Criteria (Testable)

1. `UiShared.themeColors()` returns all 12 expected Noctalia v5 semantic role names (`"primary"`, `"surface_container"`, `"outline_variant"`, etc.), returns a fresh table per call, and never returns `#RRGGBB` hex strings (even if `noctalia.getColor` returns `nil` or changes).
2. `desktop_widget.luau` renders `sticky-note-card` with `fill == "surface_container"`, `border == "outline_variant"`, `borderWidth == 1`, and `active-callout` with `fill == "primary_container"` and `on_primary_container` foreground colors, with zero `#RRGGBB` strings anywhere in the rendered UI tree.
3. `panel.luau` renders progress bars (`fill == "error"` when over-estimate, `track == "surface_container_high"`), `error-strip` (`fill == "error_container"`, label `color == "on_error_container"`), and cards using semantic role names with zero `#RRGGBB` strings in the rendered UI tree.
4. `idle_pill.luau` renders its capsule (`fill == "surface_container"`, `border == "outline_variant"`, `borderWidth == 1`) with semantic role names and zero `#RRGGBB` strings in the rendered UI tree.
5. `node --test` and `noctalia plugins lint .` pass with 0 errors and 0 warnings.
