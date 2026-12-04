# Changelog

All notable changes to the **Super Productivity Noctalia v5 Plugin** (`superproductivity/widget`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.1] - 2026-12-04

### Fixed
- **Quick-Add draft preservation (`service.luau`):** Wrapped non-quick-add `Api.*` callbacks with `onMutationDone` and enforced `isQuickAdd == true` so `start`, `stop`, `set_done`, `defer`, and `delete` no longer bump `quickAddSuccessSeq` and clear unsaved Quick-Add drafts in `panel.luau`.
- **Active subtask telemetry (`lib/day_view.luau`):** Prevented 2× double-counting of `loggedTotalMs` and `remainingMs` when an actively tracked subtask is promoted into `queued` alongside its parent task (counting only the live elapsed delta above the parent's snapshot).
- **Double-render & hot-reload safety (`panel.luau`, `widget.luau`):** Eliminated redundant double-renders on panel `onOpen` and bar widget startup when `snapshot_json` is already populated, toggled `panel.setWantsSecondTicks` dynamically based on active timer state, and seeded `cmdSeq` from `os.time() * 1000` to avoid sequence collisions after hot-reload.

### Changed
- **UI modularization:** Extracted shared snapshot decoding, theme color resolution, and live delta helpers into `lib/ui_shared.luau` and task-row/drawer builders into `lib/panel_rows.luau` (reducing `panel.luau` from 804 to 553 lines). Removed unused `state.polledAtMs` and `targetEndMs`.

### Security
- **Unified snapshot & error boundaries:** Enforced the 512 KB `MAX_SNAPSHOT_BYTES` cap before `json.decode` and sanitized `snapshot.lastError` with `TimeUtil.sanitizeSingleLineText` consistently across `panel.luau`, `widget.luau`, and `desktop_widget.luau`.
- **Token path, response & command bounds:** Required absolute paths in `isSafeTokenPath` (`lib/api.luau`), added a 4 MB HTTP response cap (`MAX_RESPONSE_BYTES`) before `json.decode`, added a 16 KB command payload cap (`MAX_CMD_BYTES`) in `service.luau`, and keyed `lastCmdBySender` strictly by canonical channel sender.
- **Security test coverage:** Added behavioral tests for Bearer token control-character rejection, `XDG_CONFIG_HOME`/`HOME` path-traversal & relative-path rejection, oversized HTTP responses, oversized command payloads, and sender-spoof deduplication.

## [1.1.0] - 2026-12-04

### Added
- **Desktop Sticky Note Widget (`[[desktop_widget]]`, `id = "sticky_note"`):** Passive, read-only wallpaper sticky note (`desktop_widget.luau`) synced continuously in the background via `service.luau` (`snapshot_json`), displaying Today's header + live logged total, a highlighted active-task callout with dynamic 1-second timer ticking (`desktopWidget.setWantsSecondTicks`), up to 8 deduplicated queued tasks with `OVERDUE` indicators and `+N more` overflow, and connecting/offline/empty states using Noctalia theme roles (`noctalia.getColor`).
- **Desktop widget test coverage:** Added `desktopWidget` mock to `tests/helpers/run-noctalia-lua.mjs` and contract, behavioral, startup, and abuse-case tests in `tests/desktop-sticky-note.test.mjs`.

### Security
- Bounded untrusted `snapshot_json` payload decoding in `desktop_widget.luau` (`MAX_SNAPSHOT_BYTES = 524288`) and capped per-tick queued row allocation to prevent memory spikes during 1-second timer updates.

## [1.0.0] - 2026-12-01

### Added
- **Noctalia Shell v5 Plugin (`plugin_api = 47`):** Workday cockpit Luau plugin (Hyprland/Niri/Sway/Wayland compatible) with headless `service.luau` polling/mutations, `widget.luau` bar indicator, declarative `480×600` cockpit `panel.luau` (Today/Yesterday & Queued/Done views, highlighted active focus banner with `ui.progress`, live quick-add parsed preview chips, clickable tag filter bar, dense task rows with per-task progress bars & tag chips, and single-row expandable drawer with subtasks, `Defer → Tomorrow`, and two-click `Delete`), strict URL/Bearer-token/taskId security boundaries, and Lua behavioral tests (`tests/noctalia-plugin.test.mjs`) + `noctalia plugins lint` gate.

### Fixed
- **Luau CPU-budget & stuck-poll recovery:** O(N) byte-index trim in `lib/time_util.luau`, single-pass `buildTodayAndYesterday` with precomputed midnight epoch-ms bounds in `lib/day_view.luau`, O(1) `isArrayTable` in `lib/api.luau`, and `pollGeneration`/`pollInFlight` reset in `service.luau` `onConfigChanged()`.

### Security
- Marked `api_token` with `secret = true` (`plugin_api = 47`) so `noctalia config export --credentials omit` omits the token, added unified `validateTaskId` across all task mutations in `lib/api.luau`, and capped `QuickAdd.parse` input to 2048 bytes before sanitization.
