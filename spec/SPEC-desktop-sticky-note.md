# Spec: Desktop Sticky Note Widget — V1

## Objective

Add a passive, read-only **"sticky note" desktop widget** (`desktop_widget.luau`) pinned directly on the desktop wallpaper inside `noctalia-superproductivity` (`plugin_api = 47`).

- **User:** Daily Super Productivity user on Noctalia v5.6.0 glancing at their desktop wallpaper between windows.
- **Why now:** The existing bar widget and `480×600` popup panel require clicking to see today's full task queue. An always-visible wallpaper sticky note keeps today's focus and queued tasks in sight without interrupting work.
- **Goal:** Render a clean, theme-matched sticky-note card showing Today's header + logged total, the active task highlighted at top with a live ticking elapsed clock (when running), and today's queued task titles (with overdue indicators and a compact `+N more` overflow footer), staying synced automatically in the background from `service.luau` even if the popup panel is never opened and the bar widget is not placed on the bar.

## Tech Stack

- **Runtime:** Noctalia v5 Luau VM (`plugin_api = 47`, verified on Noctalia v5.6.0).
- **Manifest entry:** `[[desktop_widget]]` in `plugin.toml` (`id = "sticky_note"`, `entry = "desktop_widget.luau"`).
- **Declarative UI API:** `desktopWidget.render(tree)` and `desktopWidget.setWantsSecondTicks(bool)` with shared `ui.*` nodes (`ui.column`, `ui.row`, `ui.label`, `ui.glyph`, `ui.separator`, `ui.spacer`).
- **State & Background Sync:** Consumes `snapshot_json` published by `service.luau` via `noctalia.state.watch("snapshot_json", ...)` and `noctalia.state.get("snapshot_json")`.
- **Theming:** `noctalia.getColor(role)` with nil-safe fallback chains (zero hardcoded hex colors).
- **Language:** Standard Lua/Luau-compatible subset (`--!nonstrict`) runnable in both Noctalia's Luau VM and Lua 5.5 behavioral tests.
- **Tests:** Node built-in test runner (`node:test`) via `tests/helpers/run-noctalia-lua.mjs`, plus `noctalia plugins lint .`.

## Commands

```bash
# Run all unit, contract, behavioral, and lint tests
node --test

# Run Noctalia manifest & Luau linter directly
noctalia plugins lint .
```

## Project Structure

Files added or modified for V1:

```text
plugin.toml                         # Add [[desktop_widget]] entry (id = "sticky_note", entry = "desktop_widget.luau")
desktop_widget.luau                 # New passive declarative desktop widget (sticky note UI + state watch + second ticks)
tests/helpers/run-noctalia-lua.mjs  # Extend fake Noctalia host with desktopWidget.render & desktopWidget.setWantsSecondTicks
tests/noctalia-plugin.test.mjs      # Add manifest, read-only/no-hex contract, and behavioral tests for desktop_widget.luau
README.md                           # Document the new Desktop Sticky Note widget
AGENTS.md                           # Add desktop_widget.luau to the Project Map
```

> `service.luau`, `widget.luau`, `panel.luau`, and `lib/*.luau` require no changes in V1 because `service.luau` already polls continuously in the background and publishes all required fields in `snapshot_json`.

## UI Architecture & Data Contract

### 1. Card Layout & States

The sticky note renders a compact vertical card (`width = 280`, `padding = 14`, `gap = 8`, `radius = 12`, `fill = surface_container`, `border = outline_variant`) using `noctalia.getColor(role)` with nil-safe fallbacks:

1. **Header Row** (always shown):
   - Left: pin/note glyph (`pin`) + `"Today"` bold title (`on_surface`).
   - Right: live Today logged total (e.g., `2h 15m`, `fontSize = 11`, `on_surface_variant`), or status label when connecting/offline.
2. **Divider** (`ui.separator`).
3. **Body (state-dependent):**
   - **Connecting (`snapshot == nil`):** Muted `"Connecting to Super Productivity…"` label.
   - **Offline (`not snapshot.connected`):** Muted offline glyph (`clock-off`) + `"Super Productivity offline"` (and sanitized `snapshot.lastError` if non-empty, truncated safely).
   - **Active Focus Callout** (shown when `snapshot.activeTask ~= nil`):
     - Highlighted surface row/column (`fill = primary_container`, `radius = 8`, `padding = 8`) with `player-play` glyph, sanitized active task title (truncated to fit cleanly), and live ticking `HH:MM:SS` elapsed clock (`elapsedMs + max(0, nowMs - polledAtMs)`).
   - **Queued Task List** (`snapshot.today.queued`):
     - Excludes the currently active task if already shown in the Active Focus Callout (no duplicate title).
     - Displays up to `MAX_VISIBLE_TASKS` (**8**) queued tasks, each as a compact single-line row:
       - Bullet/circle glyph (`circle`, `size = 11`, `on_surface_variant`)
       - Sanitized, UTF-8-truncated task title (`on_surface`)
       - Compact `"OVERDUE"` badge (`error` color) when `item.isOverdue == true`
     - If more queued tasks remain beyond `MAX_VISIBLE_TASKS`, shows a muted `"+N more"` footer line.
     - If no active task and no queued tasks exist, shows a muted `"All clear for today"` empty state.

### 2. Background Sync & Live Timer Efficiency

- On load: registers `noctalia.state.watch("snapshot_json", applySnapshotRaw)`, immediately reads `noctalia.state.get("snapshot_json")`, and renders.
- On every snapshot update: updates local `snapshot`, toggles `desktopWidget.setWantsSecondTicks(isActiveRunning)`, and calls `renderStickyNote()`.
- `update()`: re-renders **only** when `snapshot.connected and type(snapshot.activeTask) == "table"` so the active elapsed clock and today's logged total tick every second; when idle or offline, `setWantsSecondTicks(false)` keeps background CPU usage at zero.
- Works independently of `widget.luau` and `panel.luau` because `service.luau` runs as a headless `[[service]]` whenever the plugin is enabled.

## Code Style

```lua
--!nonstrict
local TimeUtil = require("./lib/time_util.luau")

local MAX_VISIBLE_TASKS = 8
local MAX_TASK_TITLE_CHARS = 34

local function themeColors()
	local surface = noctalia.getColor("surface")
	local onSurface = noctalia.getColor("on_surface")
	return {
		primary = noctalia.getColor("primary"),
		primaryContainer = noctalia.getColor("primary_container") or surface,
		onPrimaryContainer = noctalia.getColor("on_primary_container") or onSurface,
		surfaceCard = noctalia.getColor("surface_container") or surface,
		outline = noctalia.getColor("outline_variant") or onSurface,
		onSurface = onSurface,
		onSurfaceMuted = noctalia.getColor("on_surface_variant") or onSurface,
		error = noctalia.getColor("error"),
	}
end
```

- Start with `--!nonstrict`; maintain full Lua 5.5 + Luau compatibility.
- Use relative `require("./lib/time_util.luau")`.
- Sanitize all task/error strings with `TimeUtil.sanitizeSingleLineText` and `TimeUtil.truncateUtf8`.

## Testing Strategy

- **Harness (`tests/helpers/run-noctalia-lua.mjs`):** Add a deterministic `desktopWidget` global mock capturing `render(tree)` calls and `setWantsSecondTicks(bool)` state.
- **Contract tests (`tests/noctalia-plugin.test.mjs`):**
  - `plugin.toml` declares `[[desktop_widget]]` with a valid existing `entry` script.
  - `desktop_widget.luau` contains zero hardcoded hex colors, zero `noctalia.http` calls, zero `onClick` handlers, and zero `ui.button`/`ui.input` controls.
  - `noctalia plugins lint .` passes with 0 errors and 0 warnings.
- **Behavioral tests (`tests/noctalia-plugin.test.mjs`):**
  - Renders connecting, offline (with sanitized error), empty-day, idle-queued, active+queued (no duplicate active row), overdue badge, and `+N more` overflow truncation states.
  - Background `snapshot_json` state updates immediately re-render the list without any user action.
  - `desktopWidget.setWantsSecondTicks(true)` is enabled only while an active task timer is running, and `update()` advances the live elapsed clock and today's logged total.

## Boundaries

- **Always:**
  - Run `node --test` (which includes `noctalia plugins lint .`) before finishing any change.
  - Sanitize and UTF-8-truncate all external text from Super Productivity before rendering.
  - Resolve all colors via `noctalia.getColor(role)` with nil-safe fallback chains.
- **Ask first:**
  - Adding any new `[[setting]]` to `plugin.toml` (e.g., configurable max task count or width) or bumping `plugin_api` above `47`.
  - Modifying `service.luau` polling behavior or `snapshot_json` schema.
- **Never:**
  - Call `noctalia.http` from `desktop_widget.luau`.
  - Hardcode hex colors in UI code.
  - Add interactive controls (`ui.button`, `ui.input`, `onClick`) to the V1 passive sticky note.
  - Remove or weaken existing tests or security invariants.

## Success Criteria

1. `plugin.toml` declares `[[desktop_widget]]` (`id = "sticky_note"`, `entry = "desktop_widget.luau"`) and passes `noctalia plugins lint .` with 0 errors and 0 warnings.
2. When `service.luau` publishes updated `snapshot_json` payloads in the background, `desktop_widget.luau` automatically updates its rendered task list without requiring the panel to be opened or the bar widget to be present.
3. Active task appears once at the top in a highlighted callout with a live ticking `HH:MM:SS` clock (`setWantsSecondTicks(true)`); when no task is active, `setWantsSecondTicks(false)` is set.
4. Queued tasks render cleanly with overdue indicators, capped at 8 visible rows with a `+N more` overflow indicator when more tasks exist.
5. Connecting, offline, and empty-day states render clean, readable fallback copy.
6. Zero hardcoded hex colors, zero HTTP calls, and zero interactive handlers exist in `desktop_widget.luau`.
7. `node --test` passes 100% of existing and new tests.

## Out of Scope (Deferred)

- **Always-on-top floating window:** Deferred — Noctalia desktop widgets live on the wallpaper layer by design.
- **Click-to-open cockpit panel:** Deferred — user explicitly wants a purely passive wallpaper widget in V1.
- **Inline task actions (Start/Stop, Done/Reopen, Defer, Delete) & Quick-Add:** Deferred — full controls remain in `panel.luau`.
- **Yesterday / Done tabs, tag chips, progress bars, and subtask drawers:** Deferred — keeps the sticky note ultra-minimal and scannable.
- **Configurable sticky-note settings (max visible tasks, custom width, opacity):** Deferred to V2 unless requested before build.

## Assumptions & Open Questions

- **Assumptions made (correct if needed):**
  1. Default visible queued task cap is **8** rows (plus `+N more` when exceeded) and card width is **280px**.
  2. Tabler glyph names `"pin"`, `"circle"`, `"player-play"`, and `"clock-off"` are available in Noctalia's Tabler icon set (to be verified live on Noctalia v5.6.0, alongside `README.md`'s existing live-verify list).
  3. No new `[[setting]]` entries are added to `plugin.toml` in V1 (keeping `translations/en.json` unchanged).
- **Open questions:** None blocking — confirm the assumptions above (especially the 8-task cap and 280px width) to proceed to Phase 2 (Plan).
