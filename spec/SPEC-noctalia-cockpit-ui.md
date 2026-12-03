# Spec: Noctalia Workday Cockpit Panel UI — V1

## Objective

Upgrade the Noctalia v5 popup panel (`noctalia/panel.luau` and its supporting `noctalia/service.luau` + `noctalia/lib/*.luau` modules) from a bare-bones MVP into a dense, scannable **"workday cockpit"** comparable in visual richness and daily task utility to the KDE Plasma widget (`PopupContent.qml`).

- **User:** Daily Super Productivity user running Noctalia v5.6.0.
- **Why now:** The Noctalia plugin is connected and syncing live, and the MVP panel feels empty and flat compared to the Plasma widget.
- **Goal:** Give an at-a-glance, compact cockpit (`480×600`) with a rich active-task focus header, logged/remaining totals, a tag filter bar, live quick-add parsed preview chips, and dense task rows with per-task progress bars, tag chips, and single-row expandable actions (subtasks, defer to tomorrow, delete).

## Tech Stack

- **Runtime:** Noctalia v5.2.0+ (verified on **v5.6.0**), `plugin_api = 31`, Luau VM.
- **Declarative UI primitives (verified in Noctalia v5 docs):**
  - Layout & surfaces: `ui.column`, `ui.row` (clickable via `onClick`, `plugin_api >= 29`), `ui.scroll`, `ui.box`, `ui.spacer`, `ui.separator`
  - Controls & indicators: `ui.label`, `ui.button` (`text`, `glyph`, `variant`, `controlSize`, `tooltip`, `onClick`), `ui.input`, `ui.glyph`, `ui.progress` (`progress`, `fill`, `track`, `radius`, `height`)
- **Theming:** `noctalia.getColor(role)` (`plugin_api >= 31`) with nil-safe fallback chains across semantic theme roles (zero hardcoded hex literals).
- **Backend:** Super Productivity local REST API (`http://127.0.0.1:3876`) over `noctalia.http` + `noctalia.json`.
- **Tests:** Node test runner (`node --test`) driving Lua 5.4 via `tests/helpers/run-noctalia-lua.mjs`, plus `noctalia plugins lint ./noctalia`.

## Commands

```bash
# Run Noctalia plugin unit, contract, and lint tests
node --test tests/noctalia-plugin.test.mjs

# Run official Noctalia manifest + Luau lint
noctalia plugins lint ./noctalia

# Run full repository test suite
node --test

# Trigger live refresh in running Noctalia instance (after hot-reload)
noctalia msg plugin superproductivity/widget:sync all refresh
```

## Project Structure

```text
noctalia/
├── plugin.toml              # Panel dimensions (480x600), plugin_api = 31, settings
├── service.luau             # Polling, tag/subtask snapshot enrichment, defer & delete commands
├── panel.luau               # Declarative cockpit UI (header, focus bar, quick-add + preview, tag filter, dense task rows + expandable drawer)
├── widget.luau              # Bar widget (unchanged in V1)
├── lib/
│   ├── api.luau             # Add deferTask (PATCH /tasks/:id) and deleteTask (DELETE /tasks/:id)
│   ├── day_view.luau        # Add tag resolution, subtask resolution, progress ratio, tag filter helpers
│   ├── quick_add.luau       # Expose parsed preview metadata (title, resolved tags, duration, dueDay)
│   └── time_util.luau       # O(N) string/date/duration/URL helpers
└── translations/
    └── en.json              # Setting labels (unchanged unless new settings added)

tests/
├── noctalia-plugin.test.mjs         # Contract, behavioral, and regression tests for Noctalia plugin
└── helpers/run-noctalia-lua.mjs     # Fake Noctalia host (extend ui.* mocks for glyph, progress, separator, box, spacer)
```

## UI Architecture & Data Contract

### 1. Panel Footprint & Visual Hierarchy (`480×600`)

The connected panel renders a tight vertical stack (`padding = 12`, `gap = 8`) using Noctalia surface roles (`surface_container`, `surface_container_high`, `outline_variant`, `primary`, `primary_container`, `on_surface`, `on_surface_variant`, `error`):

1. **Header Row**: App glyph (`checklist`) + `"Super Productivity"` title, Today / Yesterday segmented buttons (`controlSize = "sm"`), and icon-only Refresh button (`glyph = "refresh"`, `variant = "ghost"`).
2. **Active Focus Banner** (when a task is actively tracked): Highlighted card (`fill = primary_container` or bordered surface) showing live pulsing/clock indicator (`glyph = "player-play"` + `HH:MM:SS`), task title, per-task progress bar (`ui.progress`, when `timeEstimate > 0`), and compact Stop button (`glyph = "player-stop"`, `variant = "primary"`, `controlSize = "sm"`).
3. **Error Strip** (when `snapshot.lastError ~= ""`): Compact inline error banner with dismiss/retry context.
4. **Quick-Add + Live Preview Strip** (on `today` view):
   - Uncontrolled `ui.input` (`placeholder = "+ Add task (#tag ~30m @tomorrow)"`) + compact `"Add"` button (`glyph = "plus"`, `variant = "primary"`, `controlSize = "sm"`).
   - **Live preview row** (visible only while `quickAddDraft` contains at least one parsed token — `#tag`, `~duration`, or `@date`): small pill badges (`ui.row` with `radius = 10`, `paddingH = 6`, `paddingV = 2`) showing the resolved estimate (e.g. `~30m`), due date (e.g. `@tomorrow`), and matched tag titles so the user sees what will be created before pressing Enter.
5. **Totals & Status Strip**:
   - Left: `Queued (N)` and `Done (M)` compact toggle buttons (`controlSize = "sm"`).
   - Right: `Logged Xh Ym · Left Xh Ym` muted summary (`fontSize = 11`, `on_surface_variant`).
6. **Tag Filter Bar** (visible when at least one non-`TODAY` tag exists on the current day's tasks):
   - Compact row of clickable filter pills: `All` + one pill per relevant tag present in the viewed day (`variant = "primary"` when selected, `"ghost"`/`"outline"` when unselected, `controlSize = "sm"`).
   - Selecting a tag filters the visible Queued/Done list client-side in `panel.luau`; switching days resets the filter if the selected tag is no longer present.
7. **Dense Task List (`ui.scroll`)**:
   - Each task row is a compact surface card (`paddingH = 8`, `paddingV = 6`, `radius = 6`, subtle `fill` + active `border = primary` when tracked):
     - **Top line (clickable `ui.row` to toggle single-row expansion)**:
       - Left: expand chevron glyph (`chevron-down` / `chevron-right`), task title (bold + `primary` when active), inline metadata badges (`OVERDUE` in `error`, subtask count e.g. `2/3`, tag chips for non-`TODAY` tags).
       - Right: compact time readout (`spent / est` or `spent`), icon-only Start/Stop button (`player-play` / `player-stop`), and icon-only Done/Reopen button (`check` / `rotate-clockwise`).
     - **Progress bar** (when `timeEstimate > 0`): thin `ui.progress` (`height = 3`, `radius = 2`) clamped to `[0, 1]`, filled with `error` when over-estimate (`spent > est`) and `primary` otherwise.
     - **Expanded Action Drawer** (at most **one** row expanded at a time — `expandedTaskId`):
       - **Subtasks list** (if task has subtasks): indented rows showing each subtask's completion state, title, and compact Start/Stop + Done/Reopen buttons.
       - **Quick action bar** (`ui.row` with `ui.separator` above):
         - `Defer → Tomorrow` button (`glyph = "calendar-plus"`, `controlSize = "sm"`): stops tracking if active, then `PATCH /tasks/:id` with `{ dueDay = tomorrow }`.
         - `Delete` button (`glyph = "trash"`, `variant = "destructive"`, `controlSize = "sm"`): two-click inline confirm (`Delete` → `Confirm delete?`) to prevent accidental deletion, then stops tracking if active and sends `DELETE /tasks/:id`.

### 2. Snapshot & Command Contract Extensions

- **`DayView.buildDaySnapshot(allTasks, activeTaskId, activeTaskElapsedMs, viewedDay, todayDateStr, allTags)`**:
  - Adds per-item fields:
    - `tags`: array of `{ id, title }` for non-`TODAY` tags resolved from `allTags` (preserving order, capped at 4 chips for display)
    - `subtasks`: array of `{ id, title, isDone, isActive, timeSpent, timeEstimate }` for child tasks whose `parentId == item.id` (ordered by `subTaskIds` when present, else appearance order)
    - `subtaskTotal`, `subtaskDone`: integer counts
    - `progress`: number in `[0, 1]` (`0` when `timeEstimate <= 0`)
    - `isOverEstimate`: boolean (`timeEstimate > 0 and timeSpent > timeEstimate`)
  - Adds day-level field:
    - `availableTags`: deduplicated array of `{ id, title, count }` for non-`TODAY` tags appearing on that day's tasks.
- **`service.luau` snapshot**:
  - Includes `tags` (simplified `{ id, title }` array of non-`TODAY` tags) so `panel.luau` can run `QuickAdd.parse(...)` locally for live preview chips without extra IPC round-trips.
- **`service.luau` commands** (`panel_cmd_json`):
  - `{ action = "defer", taskId = "...", dueDay = "YYYY-MM-DD" }` → `Api.deferTask(...)`
  - `{ action = "delete", taskId = "..." }` → `Api.deleteTask(...)`
  - Existing `start`, `stop`, `set_done` already work for subtask IDs as well as top-level task IDs.
- **`Api` (`noctalia/lib/api.luau`)**:
  - `M.deferTask(baseUrl, token, taskId, dueDay, activeTaskId, cb)` — stops tracking first if `taskId == activeTaskId`, then `PATCH /tasks/:id` with `{ dueDay = dueDay }`.
  - `M.deleteTask(baseUrl, token, taskId, activeTaskId, cb)` — stops tracking first if `taskId == activeTaskId`, then `DELETE /tasks/:id`.

## Code Style

All Noctalia scripts use Luau/Lua 5.4 compatible syntax (`--!nonstrict`, 1-indexed arrays, relative `require("./lib/...")`, zero hardcoded hex colors):

```lua
local function themeColors()
	local primary = noctalia.getColor("primary")
	local surface = noctalia.getColor("surface")
	local onSurface = noctalia.getColor("on_surface")
	local errorCol = noctalia.getColor("error")
	return {
		primary = primary,
		primaryContainer = noctalia.getColor("primary_container") or surface,
		surface = surface,
		surfaceCard = noctalia.getColor("surface_container") or surface,
		surfaceHigh = noctalia.getColor("surface_container_high") or surface,
		outline = noctalia.getColor("outline_variant") or onSurface,
		onSurface = onSurface,
		onSurfaceMuted = noctalia.getColor("on_surface_variant") or onSurface,
		error = errorCol,
	}
end
```

## Testing Strategy

- **Unit & Behavioral Tests (`tests/noctalia-plugin.test.mjs`)**:
  - Extend `tests/helpers/run-noctalia-lua.mjs` with `ui.glyph`, `ui.progress`, `ui.separator`, `ui.spacer`, `ui.box`, and theme role lookup in `noctalia.getColor`.
  - Test `DayView` tag resolution, subtask attachment/counts, progress ratio clamping, and `availableTags` collection.
  - Test `Api.deferTask` and `Api.deleteTask` (including stop-before-mutate when targeting the active task, and aborting if stop fails).
  - Test `service.luau` `defer` and `delete` command handling and `tags` snapshot publishing.
  - Test `panel.luau` UI tree: active focus progress bar, live quick-add preview chips, tag filter bar filtering, single-row expansion (expanding row B collapses row A), subtask rendering, and two-click delete confirmation.
- **Static & Manifest Lint**:
  - `noctalia plugins lint ./noctalia` must report **0 errors, 0 warnings**.
  - Existing static guard in `tests/noctalia-plugin.test.mjs` asserts zero hardcoded `#RRGGBB` hex literals in `panel.luau` and `widget.luau`.
- **Live Verification**:
  - Verify hot-reload in running Noctalia v5.6.0 with zero `[ERR]` / `[WRN]` entries in `~/.cache/noctalia/noctalia.log` and confirm `PATCH` / `DELETE` endpoints work live.

## Boundaries

- **Always:**
  - Keep `noctalia/**/*.luau` compatible with both Noctalia's Luau VM and Lua 5.4 tests.
  - Use `noctalia.getColor(...)` for all colors (never hex or named color literals).
  - Keep all string/list operations $O(N)$ and bounded to stay well within Luau's per-callback CPU budget.
  - Stop active tracking before deferring or deleting the active task.
  - Run `node --test` and `noctalia plugins lint ./noctalia` before declaring any slice done.
- **Ask first:**
  - Bumping `plugin_api` above `31` (e.g., to `47` for `secret = true`).
  - Adding new `[[setting]]` entries to `noctalia/plugin.toml`.
  - Modifying Plasma QML files (`contents/ui/*`).
- **Never:**
  - Hardcode hex colors or secrets in `.luau` files.
  - Log Bearer tokens or unredacted error bodies.
  - Mix `barWidget.render` with imperative `barWidget.setText/setGlyph`.

## Success Criteria

1. Opening the Noctalia panel (`480×600`) renders the full cockpit hierarchy: header with icon refresh, active focus banner with live clock & progress bar, quick-add with live parsed preview chips, totals + Queued/Done toggles, tag filter bar, and dense task rows with progress bars and tag chips.
2. Clicking a task row expands its detail drawer (and collapses any previously expanded row), showing its subtasks (with individual Start/Stop and Done/Reopen controls), a `Defer → Tomorrow` action, and a two-click `Delete` action.
3. Filtering by a tag updates the visible list immediately without network calls; clearing or switching days handles missing tags gracefully.
4. `node --test` (all tests) and `noctalia plugins lint ./noctalia` pass with 0 errors and 0 warnings.
5. Live Noctalia v5.6.0 hot-reloads the panel and service with zero Luau errors or CPU-budget warnings in `~/.cache/noctalia/noctalia.log`.

## Out of Scope (Deferred)

- **AI quick-add & task breakdown (`llama-server`)** — Deferred to a future V2 spec; adds a separate HTTP client, settings, and prompt pipeline.
- **Daily anchors & daily streak** — Deferred to V2; requires persistent local state storage and extra header chrome.
- **Bar widget (`noctalia/widget.luau`) redesign** — Deferred; user confirmed bar widget is fine for now.
- **Inline task notes & estimate editor inside the drawer** — Deferred to V2 to keep V1 drawer dense and focused on subtasks, defer, and delete.

## Open Questions

1. **Panel dimensions (`480×600`)**: Does `480×600` feel right for your monitor, or would you prefer slightly narrower/wider? (Note: changing `width`/`height` in `plugin.toml` requires a Noctalia config reload.)
2. **Delete confirmation**: Is a two-click inline confirmation (`Delete` → `Confirm?`) good, or would you prefer no delete button in the panel at all?
3. **Subtask creation**: V1 shows and toggles/starts existing subtasks inside the expanded row. Do you want a quick "add subtask" input inside the drawer in V1, or is viewing/toggling existing subtasks enough for V1?
