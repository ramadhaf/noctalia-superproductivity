# Super Productivity — Noctalia v5 Plugin

Workday cockpit Noctalia v5 Luau plugin (`plugin_api = 56`, verified on Noctalia v5.6.0) for [Super Productivity](https://super-productivity.com/)'s local REST API (`http://127.0.0.1:3876`).

## Features

- **Headless Sync Service (`service.luau`)**: Polls `/health`, `/task-control/current`, `/tasks?includeDone=true`, and `/tags`, auto-reads `$XDG_CONFIG_HOME/superProductivity/local-rest-api-token` (or uses `secret = true` `api_token` setting), enforces loopback-HTTP / remote-HTTPS Bearer token safety, persists task sort mode, drives the silent Dynamic Island scheduled-alert pill (`noctalia.layer.show/hide`) with a 30-minute catch-up window, FIFO alert queue, 10-minute in-memory snooze, and auto-dismiss on external completion/start/delete/reschedule, and publishes single-pass Today/Yesterday snapshots (including `pillAlert`) over `noctalia.state`.
- **Dynamic Island Scheduled-Alert Pill (`idle_pill.luau`, `[[layer]]`)**: Silent, theme-native floating notification capsule (`id = "idle_pill"`, `layer = "overlay"`, `anchors = ["top"]`, `keyboard_focus = "none"`, `radius = 24`) that pops up only when a scheduled task reminder (`dueWithTime`) fires. Displays a `"bell"` glyph, scheduled `HH:MM`, sanitized/redacted task title, optional `+N` queue badge, and one-click **Start**, **Snooze 10m** (`alarm-snooze`), **Mark done**, and **Dismiss** buttons over `layer_cmd_json`, advancing through queued alerts until empty, acted on, rescheduled, or offline.
- **Bar Widget (`widget.luau`)**: Shows the active task title + live elapsed clock (or today's queued count and logged total), quietly switching to an `"alert-triangle"` glyph and `(+Xm)` over-estimate readout when an active task exceeds its estimate (no pop-up interruption). Left-click toggles the panel; middle-click refreshes.
- **Desktop Sticky Note (`desktop_widget.luau`)**: Passive, read-only wallpaper widget (`[[desktop_widget]]`, `id = "sticky_note"`) showing Today's header + logged total, highlighted active task with live ticking clock, and up to 8 queued tasks in the active sort order (with `OVERDUE` indicators and `+N more` overflow), synced continuously in the background via `service.luau`.
- **Workday Cockpit Panel (`panel.luau`, `480×600`)**:
  - Highlighted Active Focus Banner with live clock, estimate readout, `ui.progress` bar, and compact Stop button.
  - Today/Yesterday & Queued/Done views (overdue rollover, subtask deduplication, active-first sorting) with a shared **Sort** toggle (`Default`, `Overdue`, `Shortest`, `Longest`, `A–Z`) and live Logged/Left totals.
  - Quick-Add input (`#tag`, `~30m` / `30m` / `1.5h` / `1h30m`, `@today` / `@tomorrow` / `@YYYY-MM-DD`, `@HH:MM` 24h clock, `@+15m` / `@+30m` / `@+1h` relative alert offsets) with a Google-style live `~`/`@` autosuggestion dropdown (up to 5 clickable rows) and live parsed preview pill chips (including a `"bell"` scheduled time pill for `dueWithTime`).
  - Clickable Tag Filter Bar (`All` + day's non-`TODAY` tags).
  - Dense task rows with per-task `ui.progress` bars (turns `error` color when over-estimate), inline tag chips, icon-only Start/Stop & Done/Reopen buttons, and a single-row expandable drawer with subtasks (Start/Stop + Done/Reopen), `Defer → Tomorrow`, and two-click `Delete` confirmation.
  - **Diagnostics Bundle, Connection Probe & Error Log**: Compact header toggle (with error count badge) opening an inline Error Log view with live poll/mutation telemetry (`Last poll`, interval, backoff, token source, last action latency), a 4-step read-only **Test** connection probe (`API URL` → `API Token` → `GET /health` → `Auth /current`), the last 25 structured token-redacted errors (with consecutive duplicate collapsing), and one-click **Copy** (full diagnostics + probe + error log via `noctalia.copyToClipboard`) and **Clear** controls in the log view, connected error strip, and disconnected screen.

## Local Install & Development

Symlink (or copy) this directory into your Noctalia plugins folder:

```bash
mkdir -p "${XDG_DATA_HOME:-$HOME/.local/share}/noctalia/plugins"
ln -s "$(pwd)" "${XDG_DATA_HOME:-$HOME/.local/share}/noctalia/plugins/superproductivity"
```

- Edits to `.luau` files **hot-reload automatically**.
- Edits to `plugin.toml` require reloading Noctalia's configuration.
- Enable **Super Productivity** in **Settings → Plugins** and add its bar widget to your bar.

### IPC Commands

```bash
# Toggle the task panel
noctalia msg panel-toggle superproductivity/widget:panel

# Force refresh, stop active timer, or quick-add a task
noctalia msg plugin superproductivity/widget:sync all refresh
noctalia msg plugin superproductivity/widget:sync all stop
noctalia msg plugin superproductivity/widget:sync all quick_add "Ship v1 ~30m @today"
```

### Optional `luau-lsp` Type Definitions

```bash
curl -o noctalia.d.luau \
  https://raw.githubusercontent.com/noctalia-dev/official-plugins/main/noctalia.d.luau
```

## Testing & Linting

```bash
# Run unit, contract, and behavioral tests (includes `noctalia plugins lint`)
node --test

# Run official Noctalia manifest + Luau lint directly
noctalia plugins lint .
```

## Official Documentation Sources

- Plugin overview & architecture: https://docs.noctalia.dev/development/plugins/
- Manifest & settings (`plugin.toml`, `[[setting]]`, `translations/en.json`): https://docs.noctalia.dev/development/plugins/manifest-settings
- Entry scripts, lifecycle callbacks, and relative `require()` (`plugin_api >= 22`): https://docs.noctalia.dev/development/plugins/entry-scripts
- Declarative UI (`panel.render`, `ui.*`, uncontrolled `ui.input`, `key` prop, static `width`/`height`): https://docs.noctalia.dev/development/plugins/declarative-ui
- Runtime API (`noctalia.http`, `noctalia.json`, `noctalia.state`, `noctalia.getenv`, `noctalia.readFile`, `noctalia.getColor` `>= 31`, `noctalia.togglePanel`): https://docs.noctalia.dev/development/plugins/runtime-api
- Local workflow & IPC (`noctalia msg`): https://docs.noctalia.dev/development/plugins/workflow

## Items to Verify Live on Noctalia v5.6.0 (`UNVERIFIED` in Docs)

1. **`PATCH` support in `noctalia.http`**: `lib/api.luau` uses `method = "PATCH"` for `PATCH /tasks/:id` (`setTaskDone`). Verify toggling Done/Reopen works against Super Productivity.
2. **Inline function callbacks on `ui.button`**: `lib/panel_rows.luau` passes closures to `onClick` on dynamic task-row buttons (`buildTaskRow`). Official docs confirm `onClick` accepts a callback function or global function name; verify closures survive re-renders on v5.6.0.
3. **Bar widget, panel, desktop sticky note & alert pill glyph names**: `widget.luau` uses Tabler glyph names `"clock"`, `"clock-off"`, `"player-play"`, `"alert-triangle"`, and `"checklist"`; `desktop_widget.luau` uses `"pin"`, `"circle"`, `"player-play"`, and `"clock-off"`; `idle_pill.luau` uses `"bell"`, `"player-play"`, `"alarm-snooze"`, `"check"`, and `"x"`; `panel.luau` / `lib/panel_diagnostics.luau` controls use `"arrows-sort"`, `"alert-triangle"`, `"file-text"`, `"copy"`, `"trash"`, `"plug"`, and `"bell"` (`/usr/share/noctalia/assets/fonts/tabler.json`).
4. **Native clipboard (`noctalia.copyToClipboard`)**: `panel.luau` calls `noctalia.copyToClipboard(text, "text/plain")` (`plugin_api = 56`, Noctalia v5.6.0) with a guarded fallback showing `"Copy failed"` if unavailable; verify pasting copied error logs on a live Wayland session.
5. **Dynamic Island `[[layer]]` (`noctalia.layer.show/hide`)**: `service.luau` controls `idle_pill.luau` via `noctalia.layer.show("idle_pill")` and `noctalia.layer.hide("idle_pill")` (`keyboard_focus = "none"`). Verify top-center overlay positioning under the bar and click-through/dismiss behavior on a live Noctalia v5.6.0 session.
6. **Scheduled `dueWithTime` in `POST /tasks` & alert pill**: `service.luau` sends `dueWithTime` (epoch ms) alongside `dueDay` on `POST /tasks` for `@HH:MM` / `@+<duration>` Quick-Add tasks and pops up `idle_pill` when `dueWithTime` arrives within the 30-minute catch-up window; verify Super Productivity accepts `dueWithTime` on `POST /tasks` and pill alert appearance on a live session.
