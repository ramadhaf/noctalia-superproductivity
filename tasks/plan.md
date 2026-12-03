# Implementation Plan: Desktop Sticky Note Widget (V1)

Source spec: `spec/SPEC-desktop-sticky-note.md`

## Overview

Add a passive, read-only "sticky note" Noctalia desktop widget (`desktop_widget.luau`) registered via `[[desktop_widget]]` in `plugin.toml`. It consumes `snapshot_json` published continuously in the background by `service.luau`, renders a theme-native (`noctalia.getColor`) sticky-note card of Today's active task + queued tasks, and enables `desktopWidget.setWantsSecondTicks(true)` only while a timer is actively running.

## Architecture Decisions

- **Zero backend/service changes:** `service.luau` already polls Super Productivity in the background as a headless `[[service]]` and publishes `snapshot_json` containing `connected`, `lastError`, `polledAtMs`, `activeTask`, and `today` (`queued`, `loggedTotalMs`, `queuedCount`). `desktop_widget.luau` simply subscribes with `noctalia.state.watch("snapshot_json", ...)` and reads initial state on startup.
- **Dynamic second ticks:** `desktopWidget.setWantsSecondTicks(isActiveRunning)` is toggled on every snapshot update so `update()` ticks the active task's `HH:MM:SS` clock and Today's logged total only while a timer is running, keeping idle/offline CPU usage at zero.
- **Fail-fast manifest lint:** Register `[[desktop_widget]]` and a minimal valid `desktop_widget.luau` stub (or full contract) early in Task 1 so `noctalia plugins lint .` validates the manifest schema immediately.
- **Strict passive boundary:** `desktop_widget.luau` never calls `noctalia.http`, never hardcodes hex colors, and never renders interactive controls (`ui.button`, `ui.input`, `onClick`).

## Dependency Graph

```text
Task 1: Harness desktopWidget mock + plugin.toml [[desktop_widget]] + contract tests
    │
    ▼
Task 2: desktop_widget.luau full implementation + behavioral tests
    │
    ▼
Checkpoint: Core Feature Verified (node --test + noctalia plugins lint .)
    │
    ▼
Task 3: Update README.md and AGENTS.md
    │
    ▼
Checkpoint: Complete
```

## Task List

### Phase 1: Foundation & Manifest Contract
- [ ] Task 1: Add `desktopWidget` mock to test harness, register `[[desktop_widget]]` in `plugin.toml`, and add contract tests (`tasks/todo.md`)

### Phase 2: Desktop Sticky Note Implementation
- [ ] Task 2: Implement `desktop_widget.luau` with all visual states, background `snapshot_json` watch, dynamic `setWantsSecondTicks`, and behavioral tests (`tasks/todo.md`)

### Checkpoint: Core Feature Verified
- [ ] `node --test` passes all existing + new tests
- [ ] `noctalia plugins lint .` reports 0 errors and 0 warnings

### Phase 3: Documentation
- [ ] Task 3: Document Desktop Sticky Note widget in `README.md` and `AGENTS.md` (`tasks/todo.md`)

### Checkpoint: Complete
- [ ] All acceptance criteria in `spec/SPEC-desktop-sticky-note.md` met
- [ ] Ready for human review

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| `noctalia plugins lint .` expects specific fields on `[[desktop_widget]]` (e.g., `name`, `description`) | Med | Validate manifest against `noctalia plugins lint .` in Task 1 before building UI |
| Duplicate active task row when `activeTask` is also first in `today.queued` | Low | Filter `today.queued` by `tostring(item.id) ~= activeId` and verify in behavioral test |
| Tabler glyph names (`pin`, `circle`, `player-play`, `clock-off`) differ on live Noctalia v5.6.0 | Low | Document in `README.md`'s live-verification list (matching existing widget practice) |
| Long task titles or error strings overflow the 280px sticky note | Low | Pass all strings through `TimeUtil.sanitizeSingleLineText` and `TimeUtil.truncateUtf8` |

## Open Questions

None — all spec assumptions (8-task cap, 280px width, no new settings in V1) were approved.
