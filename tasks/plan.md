# Implementation Plan: Dynamic Island Idle Pill & Quick-Add Time Autosuggestions

Source specs:
- `spec/SPEC-dynamic-island-idle-pill.md`
- `spec/SPEC-quick-add-time-suggestions.md`

## Overview
Deliver two cohesive UX upgrades in one ordered plan:
1. **Dynamic Island Idle Reminder Pill (`[[layer]]`):** Replace the corner notification toast for idle reminders with a native Noctalia v5 `[[layer]]` floating capsule anchored top-center under the bar (`keyboard_focus = "none"`), with one-click **Start** and **Dismiss** buttons.
2. **Quick-Add Time Autosuggestions & Scheduled Time Alerts:** Add a Google-style live dropdown under the panel's Quick-Add input triggered by `~` (estimate presets) and `@` (upcoming clock times, relative offsets, dates), parse `@HH:MM` / `@+<duration>` into `dueWithTime`, and fire one-shot Noctalia toast alerts when a scheduled task's time arrives.

## Architecture Decisions
- **Native `[[layer]]` for Dynamic Island pill (`idle_pill.luau`):** Uses `layer.render(tree)` + `noctalia.layer.show/hide` (`plugin_api >= 36`, we target `56`), `keyboard_focus = "none"` (never steals focus), zero hardcoded hex colors, zero `noctalia.http` calls, and sequenced commands over `layer_cmd_json`.
- **Single-owner service lifecycle (`service.luau`):** `service.luau` owns both idle-pill visibility (`showIdlePill` / `hideIdlePill`) and scheduled due-time alerts (`evaluateDueTimeAlerts(nowMs)` with 5-minute window + bounded `firedDueAlerts` dedup map).
- **Pure Quick-Add engine (`lib/quick_add.luau`):** `parse`, `getSuggestions`, and `applySuggestion` are stateless and accept `nowMs` for deterministic testing and O(N) performance.
- **Uncontrolled `ui.input` sync (`panel.luau`):** Clicking a suggestion replaces the trailing partial token with `token .. " "` (closing the dropdown) and bumps `inputResetRev`.

## Task List

### Phase 1: Dynamic Island Idle Pill (`[[layer]]`)
- [x] Task 1: Add `[[layer]]` manifest entry, test harness layer shims, and `idle_pill.luau` capsule UI
- [x] Task 2: Wire `layer_cmd_json` and `noctalia.layer.show/hide` idle-pill lifecycle in `service.luau`

### Checkpoint 1: Dynamic Island Idle Pill
- [x] `node --test` and `noctalia plugins lint .` pass cleanly
- [x] Idle pill shows on idle threshold, hides on Dismiss/Start/active/offline/empty

### Phase 2: Quick-Add Autosuggestions & Scheduled Time Alerts
- [x] Task 3: Add `@HH:MM` / `@+<duration>` parsing, `getSuggestions`, and `applySuggestion` to `lib/quick_add.luau`
- [x] Task 4: Render Google-style suggestion dropdown and `"bell"` preview pill in `panel.luau`
- [x] Task 5: Wire `getNowMs()` into `service.luau` Quick-Add and add one-shot `evaluateDueTimeAlerts(nowMs)`

### Checkpoint 2: Quick-Add & Scheduled Alerts
- [x] `node --test` and `noctalia plugins lint .` pass cleanly
- [x] Dropdown filters live, clicking inserts tokens cleanly, and due-time alerts fire once within the 5-minute window

### Phase 3: Polish & Docs
- [x] Task 6: Update `README.md`, `AGENTS.md`, and mark both specs `Status: implemented`

### Checkpoint 3: Complete
- [ ] All acceptance criteria across both specs are satisfied (pending final verifier check)
- [ ] `node --test` passes 100% and `noctalia plugins lint .` reports 0 errors and 0 warnings
- [ ] Ready for human review

## Risks and Mitigations
| Risk | Impact | Mitigation |
|------|--------|------------|
| Exact `[[layer]]` manifest keys or `noctalia.layer.show` ID format (`"idle_pill"` vs `"superproductivity/widget:idle_pill"`) | Med | Validate `plugin.toml` immediately with `noctalia plugins lint .` in Task 1 and verify live with `noctalia msg config-reload` |
| Super Productivity `POST /tasks` schema for `dueWithTime` | Med | Send `dueWithTime` (epoch ms) alongside aligned `dueDay`; document live check in `README.md` |
| Unbounded `firedDueAlerts` map over multi-day uptime | Low | Prune entries older than 24h whenever the table exceeds 100 entries |
| Luau CPU budget inside HTTP callbacks | Low | Keep `/tasks` isolated in its own HTTP callback (already fixed) and keep `evaluateDueTimeAlerts` O(N) |

## Open Questions
- None.
