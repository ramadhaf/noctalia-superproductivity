# Changelog

All notable changes to the **Super Productivity Noctalia v5 Plugin** (`superproductivity/widget`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-01

### Added
- **Noctalia Shell v5 Plugin (`plugin_api = 47`):** Workday cockpit Luau plugin (Hyprland/Niri/Sway/Wayland compatible) with headless `service.luau` polling/mutations, `widget.luau` bar indicator, declarative `480×600` cockpit `panel.luau` (Today/Yesterday & Queued/Done views, highlighted active focus banner with `ui.progress`, live quick-add parsed preview chips, clickable tag filter bar, dense task rows with per-task progress bars & tag chips, and single-row expandable drawer with subtasks, `Defer → Tomorrow`, and two-click `Delete`), strict URL/Bearer-token/taskId security boundaries, and Lua behavioral tests (`tests/noctalia-plugin.test.mjs`) + `noctalia plugins lint` gate.

### Fixed
- **Luau CPU-budget & stuck-poll recovery:** O(N) byte-index trim in `lib/time_util.luau`, single-pass `buildTodayAndYesterday` with precomputed midnight epoch-ms bounds in `lib/day_view.luau`, O(1) `isArrayTable` in `lib/api.luau`, and `pollGeneration`/`pollInFlight` reset in `service.luau` `onConfigChanged()`.

### Security
- Marked `api_token` with `secret = true` (`plugin_api = 47`) so `noctalia config export --credentials omit` omits the token, added unified `validateTaskId` across all task mutations in `lib/api.luau`, and capped `QuickAdd.parse` input to 2048 bytes before sanitization.
