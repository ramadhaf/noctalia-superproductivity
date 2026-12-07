# Changelog

All notable changes to the **Super Productivity Noctalia v5 Plugin** (`superproductivity/widget`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-12-07

### Changed
- **Scheduled-Alert Notification Pill (`service.luau`, `idle_pill.luau`):** Breaking behavior change — the floating top-center pill (`idle_pill`) no longer pops up on an idle timer. It now fires **only** when a non-done, non-active task's scheduled `dueWithTime` (`@HH:MM` / `@+<duration>`) arrives, replacing plain `noctalia.notify` due-time toasts with a silent, standalone notification capsule (`bell` glyph + `HH:MM · <title>`) that stays visible until acted on, dismissed, completed/started/deleted/rescheduled externally, or offline.
- **30-Minute Catch-Up Window (`service.luau`):** Widened the one-shot missed-alert trigger window from 5 minutes to 30 minutes so waking from a short sleep still surfaces recently missed reminders without flooding older tasks.

### Added
- **FIFO Alert Queue & `+N` Badge (`service.luau`, `idle_pill.luau`):** Simultaneous or back-to-back scheduled tasks now queue in FIFO order (earliest `dueWithTime` first, bounded to 25) with a `+N` indicator; acting on or dismissing the front alert immediately advances to the next waiting reminder without losing alerts.
- **10-Minute Snooze (`service.luau`, `idle_pill.luau`):** Added a compact **Snooze 10m** (`alarm-snooze`) button on the pill that hides the current alert (or advances the queue) and re-surfaces it 10 minutes later in-memory, auto-canceling silently if the task is started, completed, deleted, or rescheduled before waking.
- **Reschedule Auto-Dismiss (`service.luau`):** Automatically hides (or advances past) an open reminder pill if the task's `dueWithTime` is cleared or changed in Super Productivity.

### Removed
- **Idle-Timer Reminder Settings (`plugin.toml`, `translations/en.json`, `service.luau`):** Removed `idle_alert_min` and `idle_alert_repeat_min` settings and idle-timer alert tracking. *Migration:* reload Noctalia's configuration after upgrading so the removed settings drop from Settings → Plugins.

## [1.5.0] - 2026-12-07

### Added
- **Single-Task Sticky-Note Idle Pill (`idle_pill.luau`, `service.luau`):** Simplified the floating idle reminder pill to show only the top actionable task with a leading `pin` glyph, one-click **Start**, **Mark done** (`✓`), and **Dismiss** (`×`) actions. Clicking **Mark done** from the pill hides it immediately and respects the repeat cooldown.

### Fixed
- **Skip future-scheduled tasks in idle pill (`lib/day_view.luau`, `service.luau`, `idle_pill.luau`):** Preserved `dueWithTime` on Today's queued items and skipped tasks scheduled in the future (`dueWithTime > now`) so the idle pill no longer pops up early for tasks scheduled hours later; the pill automatically resumes once a task becomes due.
- **Stuck in-flight poll recovery (`service.luau`):** Added in-flight poll timeouts (`POLL_INFLIGHT_TIMEOUT_MS = 15s`, `POLL_FORCE_TIMEOUT_MS = 5s`) and chained `/tasks` → `/current` → `/tags` callbacks so an aborted HTTP callback can no longer deadlock polling or Play actions.

### Changed
- **Shared clock helper (`lib/time_util.luau`):** Centralized `TimeUtil.nowMs()` and removed duplicate `getNowMs` helpers across `service.luau`, `idle_pill.luau`, and `lib/quick_add.luau`.

### Security
- **Finite timestamp bounds (`lib/day_view.luau`, `lib/time_util.luau`):** Rejected non-finite `dueWithTime` (`"inf"`, `"1e500"`, `math.huge`) and non-finite `noctalia.nowMs()` values at the boundary to prevent JSON encoding failures on untrusted payloads.

## [1.4.0] - 2026-12-06

### Added
- **Dynamic Island Idle Reminder Pill (`[[layer]]`, `idle_pill.luau`, `service.luau`):** Floating top-center reminder capsule (`keyboard_focus = "none"`) with configurable `idle_alert_min` and `idle_alert_repeat_min` settings.
- **Quick-Add Time Scheduling & Autosuggestions (`lib/quick_add.luau`, `panel.luau`, `service.luau`):** Added `@HH:MM` and `@+<duration>` scheduling into `dueWithTime`, live `~`/`@` suggestion dropdown with bell preview pill, and one-shot scheduled due-time toast notifications.
- **Task Sort Modes & Quiet Over-Estimate Indicator (`lib/day_view.luau`, `panel.luau`, `widget.luau`, `desktop_widget.luau`):** Added persisted task sort modes (`default`, `overdue`, `shortest`, `longest`, `alpha`) and a quiet bar indicator when active elapsed time exceeds estimate.
- **Diagnostics Testing Strip (`lib/panel_diagnostics.luau`, `service.luau`):** Added **Test Pill** and **Test Toast** triggers in the panel and via IPC (`test_pill`, `test_toast`).

### Performance
- **Snapshot payload diet & fingerprint skip (`lib/day_view.luau`, `service.luau`):** Stripped internal `_order` fields, emptied completed task subtasks in snapshots, and skipped `snapshot_json` republishes on unchanged polls while still evaluating idle and due-time alerts.

## [1.3.0] - 2026-12-04

### Added
- **4-Step Read-Only Connection Probe (`service.luau`, `lib/panel_diagnostics.luau`, `panel.luau`):** Added a **Test** button in both the Error Log view and disconnected screen that runs `API URL` → `API Token` → `GET /health` → `Auth /current` with per-step PASS/FAIL verdicts and millisecond latencies (`noctalia.nowMs()`), skipping `Auth /current` when `/health` fails and guarding against stale overlapping callbacks (`probeGeneration`) and duplicate clicks while running.
- **Live Poll & Mutation Telemetry Strip (`service.luau`, `lib/panel_diagnostics.luau`):** Displays `Last poll` age & duration (ms), scheduled poll interval, active 429/503 backoff, token source (`config` | `file` | `missing`), and last mutation action & duration (ms) directly inside the Error Log view.
- **One-Click Diagnostics Bundle Copy (`lib/error_log.luau`, `panel.luau`):** Enriched `ErrorLog.formatForClipboard` so all **Copy** buttons include `[Diagnostics]` and `[Probe]` sections above the newest-first error entries (UTF-8-safe 16 KB cap).
- **Test coverage:** Added deterministic `noctalia.nowMs()` shim to `tests/helpers/run-noctalia-lua.mjs` and unit, security, service, and panel tests (32/32 passing).

### Changed
- **Panel UI modularization (`lib/panel_diagnostics.luau`, `panel.luau`):** Extracted Error Log, telemetry strip, and connection probe UI builders into `lib/panel_diagnostics.luau`, shrinking `panel.luau` from 783 to 705 lines.
- **Token source tracking (`lib/api.luau`):** Added `Api.resolveTokenWithSource` returning `(token, "config" | "file" | "missing")` while keeping `Api.resolveToken` backward-compatible.

### Security
- **Defense-in-depth diagnostics redaction & bounds (`lib/error_log.luau`, `service.luau`, `lib/panel_diagnostics.luau`):** Stripped URL paths/credentials via `ErrorLog.sanitizeEndpoint`, exposed only `tokenSource` (never token values or home paths), rejected control-character tokens in probe step 2, redacted `Bearer`/`Basic` credentials at both the service and panel UI boundaries, and bounded probe step rendering/formatting to `MAX_PROBE_STEPS` (8).

## [1.2.0] - 2026-12-04

### Added
- **In-memory rolling Error Log (`lib/error_log.luau`, `service.luau`):** Records the last 25 structured API, health, poll, mutation, and quick-add errors with timestamps, source, HTTP method/endpoint, and status, collapsing consecutive identical errors (`count` + `lastTs`) and preserving history across subsequent healthy polls.
- **Panel Error Log view & one-click Copy (`panel.luau`):** Added a compact header toggle button (with error count badge), an inline scrollable newest-first Error Log view with **Copy**, **Clear**, and **Close** actions, a direct **Copy** button on the connected error strip, and **Copy** + **Log (N)** controls on the disconnected screen with brief `"Copied"` / `"Copy failed"` feedback.
- **Test coverage:** Added `noctalia.copyToClipboard` shim to `tests/helpers/run-noctalia-lua.mjs` and unit, security, service, and panel behavioral tests in `tests/noctalia-plugin.test.mjs`.

### Changed
- **Manifest API level (`plugin.toml`):** Bumped `plugin_api` from `47` to `56` (Noctalia v5.6.0) to use native `noctalia.copyToClipboard(text, "text/plain")` with zero external CLI dependencies.
- **API error metadata (`lib/api.luau`):** Attached `method` and `endpoint` (path only) to returned error tables while keeping `{ status, message }` backward-compatible.

### Security
- **Secret redaction & bounded output (`lib/error_log.luau`, `service.luau`, `panel.luau`):** Redacted active API tokens (plain-string matching, safe against Lua pattern magic characters) and case-insensitive `Bearer` / `Basic` auth credentials to `[REDACTED]` before storing in `state.errorLog` or `state.lastError` and before copying to the clipboard; enforced a 25-entry render/format bound and UTF-8-safe 16 KB clipboard cap.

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
