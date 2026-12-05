# Spec Delta: Quick-Add Time Autosuggestions & Scheduled Time Alerts

Status: implemented

## Objective
Add a Google-style live autosuggestion dropdown under the Quick-Add input in `panel.luau` for **estimate time** (`~`) and **scheduled time alerts / dates** (`@`), extend `lib/quick_add.luau` to parse clock and relative time tokens into `dueWithTime` (epoch ms), and fire a one-shot Noctalia toast alert from `service.luau` when a scheduled task's time arrives.

**User:** Daily Super Productivity user managing tasks from the Noctalia v5 panel.  
**Why now:** Remembering `~duration` / `@date` / `@time` syntax slows down quick capture, and scheduled task reminders are easy to miss when Super Productivity is minimized.

## Assumptions
1. Quick-Add suggestions are triggered when the **last non-space token** in `quickAddDraft` starts with `~` (estimates) or `@` (dates & clock/relative time alerts) and there is no trailing space after that token.
2. Clock times (`@HH:MM`, 24-hour format) default to `todayDate` (or the explicit `@YYYY-MM-DD` / `@tomorrow` if also present); if `@HH:MM` on today has already passed, it still resolves to today's timestamp unless `@tomorrow` is specified, while dynamic suggestions only propose **upcoming** clock times.
3. Relative time alerts (`@+15m`, `@+30m`, `@+1h`, `@+2h`) resolve to `nowMs + offsetMs` (rounded to the nearest minute, capped at 24h) and set `dueWithTime` (plus matching `dueDay`).
4. Super Productivity's `POST /tasks` accepts `dueWithTime` (epoch milliseconds) alongside `dueDay` (we'll mark `POST /tasks` with `dueWithTime` in `README.md` live-verification items to confirm against the user's Super Productivity version).
5. Because Noctalia v5 `ui.input` is uncontrolled, clicking a suggestion replaces the trailing partial token in `quickAddDraft` (appending a trailing space so the dropdown closes immediately) and increments `inputResetRev` to sync the input text.

## Current Behavior
- `lib/quick_add.luau` parses `#tag`, `~duration`, and `@today` / `@tomorrow` / `@YYYY-MM-DD` (producing `dueDay` only; no `dueWithTime` or clock/relative time parsing).
- `panel.luau` renders static parsed preview pills below `ui.input` once a complete token is typed, with no interactive autosuggestion dropdown.
- `service.luau` fires idle reminders via `noctalia.notify`, but does not monitor task `dueWithTime` timestamps for scheduled alerts.

## New Behavior

### 1. Quick-Add Time Parsing & Suggestion Engine (`lib/quick_add.luau`)
- **Clock & relative time parsing (`QuickAdd.parse(rawInput, availableTags, todayDateStr, nowMs)`):**
  - `@HH:MM` (00:00–23:59): sets `taskPayload.dueWithTime` to local epoch ms on the resolved due date (`dueDay or todayDateStr`), and keeps `dueDay` aligned.
  - `@+<duration>` (e.g. `@+15m`, `@+30m`, `@+1h`, `@+1h30m`, capped at 24h): sets `taskPayload.dueWithTime = nowMs + offsetMs` and `dueDay` to the resulting local date.
  - Existing `@today`, `@tomorrow`, `@tmr`, `@YYYY-MM-DD`, `#tag`, and `~duration` remain 100% backward-compatible.
  - `QuickAdd.parse` returns `hasExplicitTime = (dueWithTime ~= nil)` alongside `hasExplicitDate`.
- **Suggestion helper (`QuickAdd.getSuggestions(rawInput, nowMs)`):**
  - Inspects `rawInput` (bounded to `MAX_RAW_INPUT_BYTES`). If `rawInput` ends with whitespace or is empty, returns `{}`.
  - Extracts the trailing token after the last space:
    - If it starts with `~`: returns up to 5 matching estimate presets from `{ "~15m", "~30m", "~45m", "~1h", "~1h30m", "~2h" }` filtered by prefix match (case-insensitive).
    - If it starts with `@`: returns up to 5 matching date & time alert suggestions from dynamic upcoming clock slots (next rounded 30-min/hourly marks like `@19:00`, `@19:30`, `@20:00`), relative offsets (`@+15m`, `@+30m`, `@+1h`), and dates (`@today`, `@tomorrow`), filtered by substring/prefix match.
  - Each suggestion item has `{ token = "~30m", label = "30m estimate", kind = "estimate" | "time_alert" }`.
- **Token replacement helper (`QuickAdd.applySuggestion(rawInput, token)`):**
  - Replaces only the trailing partial token with `token .. " "` while preserving all preceding text.

### 2. Google-Style Suggestion Dropdown (`panel.luau`)
- Positioned directly beneath the Quick-Add `ui.input` row (above the parsed preview pills).
- Appears only when `QuickAdd.getSuggestions(quickAddDraft, nowMs)` is non-empty (max 5 rows).
- Rendered as a themed container (`fill = colors.surfaceContainer`, `radius = 8`, `padding = 4`) containing clickable full-width suggestion rows (`ui.button` with `key = "qa-suggest-" .. idx`, glyph `"clock"` for estimates or `"bell"` for time alerts, token + muted label).
- Clicking a row updates `quickAddDraft = QuickAdd.applySuggestion(quickAddDraft, item.token)`, increments `inputResetRev`, and re-renders (closing the dropdown and showing the updated parsed preview pill, including a clock/bell pill when `dueWithTime` is set).

### 3. Scheduled Task Due-Time Alerts (`service.luau`)
- Track `firedDueAlerts` (in-memory map keyed by `taskId .. ":" .. tostring(dueWithTime)` with bounded cleanup so memory never grows unbounded).
- On each connected snapshot publish (`evaluateDueTimeAlerts(nowMs)`):
  - Scan non-done tasks in `state.tasks` that have a valid numeric `dueWithTime > 0`.
  - If `dueWithTime <= nowMs` and `(nowMs - dueWithTime) <= 300000` (5-minute trigger window so old overdue tasks from yesterday/hours ago don't spam on startup):
    - If not already in `firedDueAlerts`, mark as fired and call `noctalia.notify("Task reminder", sanitizedTitle .. " (scheduled " .. HH:MM .. ")")` via `pcall`.
- Never fire for tasks with `isDone == true` or when disconnected.

## Tech Stack
- Noctalia v5 Luau VM (`plugin_api = 56`, `--!nonstrict`, Lua 5.5 compatible subset)
- Node built-in test runner (`node:test`) + `tests/helpers/run-noctalia-lua.mjs`
- `noctalia plugins lint .`

## Commands
- Full test & lint suite: `node --test`
- Focused test run: `node --test --test-name-pattern="Quick-Add"`
- Official linter: `noctalia plugins lint .`
- Reload config on live Noctalia: `noctalia msg config-reload`

## Project Structure
- `lib/quick_add.luau` — `@HH:MM` / `@+offset` parsing, `getSuggestions()`, `applySuggestion()`
- `panel.luau` — Live suggestion dropdown under Quick-Add + `dueWithTime` preview pill
- `service.luau` — Passes `getNowMs()` into `QuickAdd.parse` + one-shot `evaluateDueTimeAlerts(nowMs)`
- `tests/noctalia-plugin.test.mjs` — Unit & behavioral tests for parser, dropdown UI, and due-time notifications
- `README.md` — Document new Quick-Add syntax, dropdown, and live-verification note for `dueWithTime` / `"bell"` glyph

## Code Style
```lua
--!nonstrict
-- Keep all Lua/Luau modules O(N), zero hardcoded hex colors, zero HTTP in UI.
local suggestions = QuickAdd.getSuggestions(quickAddDraft, getNowMs())
```

## Testing Strategy
- **Unit tests (small):** `QuickAdd.parse` (`@HH:MM`, `@+30m`, combined `@tomorrow @09:00`, invalid times like `@25:99`), `QuickAdd.getSuggestions` (prefix filtering, max 5 cap, trailing-space dismissal), `QuickAdd.applySuggestion`.
- **Behavioral tests (medium):**
  - `panel.luau`: typing `~` / `@` renders dropdown, clicking a suggestion replaces only the trailing token, bumps `inputResetRev`, closes dropdown, and renders the parsed preview pill.
  - `service.luau`: fires `noctalia.notify` once when `nowMs` crosses `dueWithTime`, skips completed tasks, skips stale overdue tasks (>5m past), and redacts secrets.
- **Lint:** `noctalia plugins lint .` exits 0 with 0 errors and 0 warnings.

## Boundaries
- **Always:** Run `node --test` (includes `noctalia plugins lint .`), sanitize & redact task titles before `noctalia.notify`, bound input lengths (`MAX_RAW_INPUT_BYTES`), use `noctalia.getColor(...)` for dropdown theming.
- **Ask first:** Changing `plugin.toml` settings or adding new `[[panel]]` entries.
- **Never:** Call `noctalia.http` from `panel.luau`, hardcode hex colors, fire alerts for completed tasks, or spam alerts for old overdue tasks on startup.

## Success Criteria
- [ ] `QuickAdd.parse` accurately parses `@HH:MM` and `@+<duration>` into `dueWithTime` (epoch ms) + aligned `dueDay`, while preserving all existing syntax.
- [ ] `QuickAdd.getSuggestions` returns at most 5 filtered suggestions for trailing `~` and `@` tokens and returns `{}` when input is empty or ends with whitespace.
- [ ] `panel.luau` renders the live suggestion dropdown under Quick-Add, and clicking a suggestion replaces only the partial token, bumps `inputResetRev`, and updates the preview pills.
- [ ] `service.luau` sends `dueWithTime` in `POST /tasks` and fires a one-shot `noctalia.notify` toast when a non-done task's `dueWithTime` arrives within the 5-minute window.
- [ ] `node --test` and `noctalia plugins lint .` pass with 0 errors and 0 warnings.

## Out of Scope (Deferred)
- Arrow-key keyboard navigation inside the suggestion dropdown (Noctalia `ui.input` does not expose keydown events).
- `#tag` autocomplete in the dropdown (V2 candidate).
- Editing `dueWithTime` reminders on already-existing tasks from the task drawer (V2 candidate).
- Recurring task reminders (V2 candidate).

## Open Questions
- None — all scope and behavioral choices were confirmed during intent extraction.
