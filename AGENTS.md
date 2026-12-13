# Project: noctalia-superproductivity

Standalone Noctalia v5 Luau plugin (`id = "superproductivity/widget"`, `plugin_api = 56`, verified on Noctalia v5.6.0) for [Super Productivity](https://super-productivity.com/)'s local REST API (`http://127.0.0.1:3876`).

## Tech Stack
- **Runtime:** Noctalia v5 Luau VM (`plugin_api = 56`: relative `require()`, argv `runAsync`, `noctalia.getColor()`, `secret = true` settings, `noctalia.copyToClipboard()`)
- **Language:** Standard Lua/Luau-compatible subset (`--!nonstrict`) — code must run identically in Noctalia's Luau VM and local Lua 5.5 behavioral tests
- **Manifest & i18n:** `plugin.toml` + `translations/en.json`
- **Tests:** Node built-in test runner (`node:test`) driving Lua via `tests/helpers/run-noctalia-lua.mjs`, plus `noctalia plugins lint`

## Commands
- **Run all tests (unit, contract, behavioral, and lint):** `node --test`
- **Run Noctalia manifest & Luau linter directly:** `noctalia plugins lint .`
- **Live IPC (when symlinked into Noctalia):**
  - Toggle panel: `noctalia msg panel-toggle superproductivity/widget:panel`
  - Force refresh: `noctalia msg plugin superproductivity/widget:sync all refresh`
  - Stop active timer: `noctalia msg plugin superproductivity/widget:sync all stop`
  - Quick-add task: `noctalia msg plugin superproductivity/widget:sync all quick_add "Task ~30m @today"`

> Edits to `.luau` files hot-reload automatically in Noctalia; edits to `plugin.toml` require reloading Noctalia's configuration.

## Project Map
- `plugin.toml` — Plugin metadata, `plugin_api = 56`, `[[setting]]` definitions, and `[[service]]`/`[[widget]]`/`[[panel]]`/`[[desktop_widget]]`/`[[layer]]` entries (`480×600` panel, `sticky_note` desktop widget, `idle_pill` overlay layer).
- `service.luau` — Headless `[[service]]` owning polling, token discovery, REST mutations, 429/503 exponential backoff, IPC (`onIpc`), Dynamic Island idle-pill lifecycle (`noctalia.layer.show/hide`), one-shot scheduled due-time toast alerts, and publishing `snapshot_json` via `noctalia.state`. Watches `panel_cmd_json`, `widget_cmd_json`, and `layer_cmd_json`.
- `widget.luau` — Thin `[[widget]]` bar entry using imperative `barWidget.*` (`setGlyph`/`setText`/`setTooltip`) and `noctalia.togglePanel()`.
- `desktop_widget.luau` — Passive, read-only `[[desktop_widget]]` wallpaper sticky note (`desktopWidget.render`, dynamic `setWantsSecondTicks`) synced continuously in the background via `snapshot_json`.
- `idle_pill.luau` — Declarative `[[layer]]` Dynamic Island idle reminder pill (`layer.render`, `keyboard_focus = "none"`, `radius = 24`) anchored top-center under the bar with sanitized/redacted next task readout and clickable Start/Dismiss actions over `layer_cmd_json`.
- `panel.luau` — Declarative `[[panel]]` cockpit UI (`panel.render`, `ui.*`): active focus banner, Today/Yesterday & Queued/Done views, Quick-Add + live `~`/`@` autosuggestion dropdown + preview pills (including `"bell"` scheduled time pill), tag filter bar, dense task rows with progress bars, and single-row expandable drawer (subtasks, defer, two-click delete).
- `lib/api.luau` — REST client over `noctalia.http` + `noctalia.json`, token resolution (`$XDG_CONFIG_HOME/superProductivity/local-rest-api-token`), URL & Bearer-token guards, and stop-before-mutate safety.
- `lib/day_view.luau` — Single-pass Today/Yesterday partitioning, overdue rollover, subtask deduplication (prevents 2x logged time), tag/subtask resolution, and active-first sorting.
- `lib/error_log.luau` — In-memory 25-entry rolling error log with consecutive duplicate collapsing, O(N) token/Bearer/Basic secret redaction, and UTF-8-safe 16 KB plain-text clipboard formatter.
- `lib/quick_add.luau` — Quick-Add parser (`#tag`, `~30m`/`30m`/`1.5h`/`1h30m`, `@today`/`@tomorrow`/`@YYYY-MM-DD`, `@HH:MM`, `@+<duration>` into `dueWithTime`) plus O(N) `getSuggestions()` and `applySuggestion()` helpers with 24h duration cap and 2048-byte input cap.
- `lib/time_util.luau` — Stateless O(N) string trimming, UTF-8 truncation, control-char/URL/Bearer guards, and noon-anchored local date arithmetic (avoids DST drift).
- `lib/ui_shared.luau` — Shared UI helpers (`decodeSnapshot` with 512 KB cap, `themeColors`, `isActiveRunning`, `computeLiveDeltaMs`) reused by `panel.luau`, `widget.luau`, and `desktop_widget.luau`.
- `lib/panel_rows.luau` — Task row and expandable drawer UI builders (progress bars, tag chips, subtasks, defer, two-click delete) used by `panel.luau`.
- `lib/panel_diagnostics.luau` — Error Log view, live poll/mutation telemetry strip, and 4-step PASS/FAIL connection probe card UI builders used by `panel.luau`.
- `translations/en.json` — Localized `label_key` and `description_key` strings for every `[[setting]]` in `plugin.toml`.
- `tests/noctalia-plugin.test.mjs` — Contract, behavioral, security, and lint tests.
- `tests/helpers/run-noctalia-lua.mjs` — Fake Noctalia host (`noctalia`, `barWidget`, `panel`, `ui`, relative `require`) for executing real `*.luau` modules under Lua.
- `spec/SPEC-noctalia-cockpit-ui.md` — Original V1 cockpit UI spec (note: written before standalone extraction; root directory is now the plugin root and `plugin_api` is `47`).

## Code Conventions
- Start every `.luau` file with `--!nonstrict` and keep syntax compatible with both Luau and standard Lua 5.5 (no Luau-only type annotations or syntax that breaks `loadfile` in Lua).
- Use relative `require()` paths with explicit `.luau` extensions (e.g., `require("./lib/time_util.luau")` or `require("./time_util.luau")`).
- Structure `lib/*.luau` modules with `local M = {}` ... `return M`.
- **State & IPC flow:** `service.luau` is the sole owner of HTTP requests and publishes `snapshot_json` to `noctalia.state`. `panel.luau`, `widget.luau`, `desktop_widget.luau`, and `idle_pill.luau` never call `noctalia.http`; `panel.luau`, `widget.luau`, and `idle_pill.luau` send sequenced commands over `panel_cmd_json` / `widget_cmd_json` / `layer_cmd_json`, while `desktop_widget.luau` is strictly read-only.
- **Theming:** Never hardcode hex colors in UI code and never freeze colors via `noctalia.getColor()` in declarative UI trees. Always use semantic Noctalia v5 lowercase `snake_case` color role names via `UiShared.themeColors()` (`"surface_container"`, `"outline_variant"`, `"primary_container"`, `"on_primary_container"`, `"error_container"`, `"on_error_container"`, etc.) so retained declarative trees (`desktop_widget.luau`, `panel.luau`, `idle_pill.luau`) automatically follow live Noctalia theme and wallpaper changes.
- **Bar widget:** `widget.luau` uses imperative `barWidget.setGlyph`/`setText`/`setTooltip` exclusively — never mix with `barWidget.render()`.
- **Panel input:** Keep `ui.input` uncontrolled; preserve `quickAddDraft` across day switches and reset the input only via `key` bump (`inputResetRev`) when `snapshot.quickAddSuccessSeq` increments.
- **Declarative UI overflow & bounds:** Noctalia `ui.label` does not wrap or elide automatically (no `wrap`/`elide` props) and `ui.row`/`ui.column` flex items with `flexGrow = 1` default to `minWidth = auto`. Always set `maxWidth` + `maxLines` on dynamic `ui.label` text, set `minWidth = 0` alongside `flexGrow = 1` on shrinking containers next to fixed right-side controls, and set `clip = true` on Flex-backed containers (`ui.row`/`ui.column`, never on `ui.label` or `ui.scroll`) to prevent horizontal border overflow.
- **Performance:** Avoid backtracking Lua patterns on untrusted/large payloads (use O(N) helpers like `TimeUtil.trim`).

## Boundaries
- **Security invariants (enforced by tests):**
  - Never send `Authorization: Bearer` tokens over non-loopback `http://` (`TimeUtil.isSafeForBearerToken`).
  - Always validate base URLs (`TimeUtil.validateHttpUrl`), reject control characters (`TimeUtil.hasControlChars`), reject path traversal in token paths (`isSafeTokenPath`), sanitize single-line display text (`TimeUtil.sanitizeSingleLineText`), and bound user input sizes.
  - Mark sensitive settings with `secret = true` in `plugin.toml`; never commit real tokens or `.env` files.
- **Mutation safety:** When completing, deferring, or deleting the currently active task, stop the timer first and abort the mutation if stopping fails.
- **Manifest & i18n sync:** Every `[[setting]]` added to `plugin.toml` must have non-empty `label_key` and `description_key` entries in `translations/en.json`.
- **Verification:** Always run `node --test` (which includes `noctalia plugins lint .`) before finishing any change.
- **Live-verification caveats:** `PATCH` in `noctalia.http`, inline closures on dynamic `ui.button` `onClick`, and Tabler glyph names (`clock`, `clock-off`, `player-play`, `checklist`) are documented in `README.md` as items to verify on a live Noctalia instance when touched.

## Official Noctalia v5 Documentation
- **Overview & Architecture:** https://docs.noctalia.dev/development/plugins/
- **Manifest & Settings (`plugin.toml`, `[[setting]]`, `translations/en.json`):** https://docs.noctalia.dev/development/plugins/manifest-settings
- **API Versions (`plugin_api` feature gates):** https://docs.noctalia.dev/development/plugins/api-versions
- **Entry Scripts, Lifecycle Callbacks & Relative `require()` (`>= 22`):** https://docs.noctalia.dev/development/plugins/entry-scripts
- **Declarative UI (`panel.render`, `ui.*`, uncontrolled `ui.input`, `key` prop):** https://docs.noctalia.dev/development/plugins/declarative-ui
- **Runtime API (`noctalia.http`, `json`, `state`, `getenv`, `readFile`, `getColor >= 31`, `togglePanel`):** https://docs.noctalia.dev/development/plugins/runtime-api
- **Local Workflow & IPC (`noctalia msg`):** https://docs.noctalia.dev/development/plugins/workflow
- **Luau LSP Type Definitions (`noctalia.d.luau`, gitignored):** https://raw.githubusercontent.com/noctalia-dev/official-plugins/main/noctalia.d.luau

## Module Pattern Example
```lua
--!nonstrict
local TimeUtil = require("./time_util.luau")

local M = {}

function M.formatExample(rawTitle)
	local clean = TimeUtil.sanitizeSingleLineText(rawTitle, 200)
	if clean == "" then
		return nil
	end
	return clean
end

return M
```
