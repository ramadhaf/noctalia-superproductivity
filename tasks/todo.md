# Tasks: Dynamic Island Idle Pill & Quick-Add Time Autosuggestions

Source plan: `tasks/plan.md`  
Source specs: `spec/SPEC-dynamic-island-idle-pill.md`, `spec/SPEC-quick-add-time-suggestions.md`

## Task 1: Add `[[layer]]` manifest entry, test harness layer shims, and `idle_pill.luau` capsule UI

**Description:** Extend `tests/helpers/run-noctalia-lua.mjs` with `noctalia.layer.{show,hide,configure}` and `layer.render` shims. Declare `[[layer]]` (`id = "idle_pill"`, `entry = "idle_pill.luau"`, `layer = "overlay"`, `anchors = ["top"]`, `keyboard_focus = "none"`, `margins = { top = 8 }`) in `plugin.toml`. Create `idle_pill.luau` rendering a theme-native rounded capsule pill (`radius = 24`, zero hardcoded hex colors, zero `noctalia.http`) showing `"Idle · <N> queued · <truncated next task>"` with clickable **Start** and **Dismiss** buttons dispatching sequenced commands over `layer_cmd_json`. Add contract and behavioral tests in `tests/noctalia-plugin.test.mjs`.

**Acceptance criteria:**
- [x] `plugin.toml` declares `[[layer]]` pointing to `idle_pill.luau` and passes `noctalia plugins lint .` with 0 errors and 0 warnings.
- [x] `idle_pill.luau` renders sanitized, secret-redacted pill text using `UiShared.themeColors()` and dispatches `{ action = "start", taskId = ... }` and `{ action = "dismiss_idle_pill" }` over `layer_cmd_json`.
- [x] `idle_pill.luau` contains zero hardcoded hex colors and zero `noctalia.http` calls.

**Verification:**
- [x] Tests pass: `node --test --test-name-pattern="Dynamic Island"`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Confirm `idle_pill.luau` handles nil/empty `snapshot_json` safely without crashing.

**Dependencies:** None

**Files likely touched:**
- `tests/helpers/run-noctalia-lua.mjs`
- `plugin.toml`
- `idle_pill.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Medium (4 files)

---

## Task 2: Wire `layer_cmd_json` and `noctalia.layer.show/hide` idle-pill lifecycle in `service.luau`

**Description:** Update `service.luau` to watch `layer_cmd_json`, handle `action == "dismiss_idle_pill"`, replace `noctalia.notify` in `evaluateIdleAlert` with `showIdlePill()` (`pcall(noctalia.layer.show, "idle_pill")`), and automatically call `hideIdlePill()` (`pcall(noctalia.layer.hide, "idle_pill")`) on dismiss, starting a task, active task detection, going offline, emptying Today's queue, or `onConfigChanged()`. Update the existing Task 4 idle-alert behavioral test in `tests/noctalia-plugin.test.mjs` to verify `noctalia.layer.show`/`hide` lifecycle and zero `noctalia.notify` calls for idle reminders.

**Acceptance criteria:**
- [x] `service.luau` calls `noctalia.layer.show("idle_pill")` (and NOT `noctalia.notify`) when connected, idle >= `idle_alert_min`, and `today.queuedCount > 0`.
- [x] `service.luau` calls `noctalia.layer.hide("idle_pill")` on `dismiss_idle_pill`, active task start, offline, empty Today queue, or `onConfigChanged()`.
- [x] `idle_alert_repeat_min` cooldown and `idle_alert_min = 0` disable behavior continue working accurately.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Confirm starting a task from `layer_cmd_json` triggers `Api.startTask` and hides the pill.

**Dependencies:** Task 1

**Files likely touched:**
- `service.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Small (2 files)

---

## Checkpoint 1: Dynamic Island Idle Pill Verified
- [x] `node --test` passes all unit, contract, and behavioral tests
- [x] `noctalia plugins lint .` exits 0 with 0 errors and 0 warnings
- [x] Idle pill shows/hides cleanly via `noctalia.layer` with working Start & Dismiss commands

---

## Task 3: Add `@HH:MM` / `@+<duration>` parsing, `getSuggestions`, and `applySuggestion` to `lib/quick_add.luau`

**Description:** Extend `QuickAdd.parse(rawInput, availableTags, todayDateStr, nowMs)` in `lib/quick_add.luau` to parse `@HH:MM` (24h local clock time) and `@+<duration>` (relative offset capped at 24h) into `taskPayload.dueWithTime` (epoch ms) with aligned `dueDay` and `hasExplicitTime = true`, while rejecting invalid times (e.g. `@25:99`) and preserving all existing syntax. Add `QuickAdd.getSuggestions(rawInput, nowMs)` (returning up to 5 live-filtered estimate or date/time-alert suggestions for trailing `~` / `@` tokens, or `{}` when empty / ending with whitespace) and `QuickAdd.applySuggestion(rawInput, token)`. Add unit tests in `tests/noctalia-plugin.test.mjs`.

**Acceptance criteria:**
- [x] `QuickAdd.parse` resolves `@19:30`, `@tomorrow @09:00`, and `@+30m` into accurate `dueWithTime` epoch ms + aligned `dueDay` and ignores invalid times like `@25:99`.
- [x] `QuickAdd.getSuggestions` returns at most 5 filtered items for trailing `~` and `@` tokens and returns `{}` when empty or ending with whitespace.
- [x] `QuickAdd.applySuggestion` replaces only the trailing partial token with `token .. " "` while preserving preceding text.

**Verification:**
- [x] Tests pass: `node --test --test-name-pattern="Quick-Add Time"`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Confirm existing `QuickAdd` tests remain 100% green with zero regressions.

**Dependencies:** None

**Files likely touched:**
- `lib/quick_add.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Small (2 files)

---

## Task 4: Render Google-style suggestion dropdown and `"bell"` preview pill in `panel.luau`

**Description:** Update `panel.luau` to render a compact, theme-native dropdown directly under the Quick-Add `ui.input` row whenever `QuickAdd.getSuggestions(quickAddDraft, nowMs)` is non-empty (up to 5 clickable rows with `"clock"` / `"bell"` glyphs). Clicking a row replaces the trailing token via `QuickAdd.applySuggestion`, bumps `inputResetRev`, and re-renders. Extend `buildQuickAddPreview` to display a `"bell"` preview pill showing the formatted scheduled time (`HH:MM`) when `payload.dueWithTime` is present. Add behavioral tests in `tests/noctalia-plugin.test.mjs`.

**Acceptance criteria:**
- [x] Typing `~` or `@` in `panel.luau` renders up to 5 clickable suggestion buttons (`qa-suggest-1` .. `qa-suggest-5`) using theme colors only.
- [x] Clicking a suggestion updates `quickAddDraft`, increments `inputResetRev`, closes the dropdown, and renders the corresponding preview pill (including `"bell"` pill for `dueWithTime`).
- [x] `panel.luau` makes zero `noctalia.http` calls and has zero hardcoded hex colors.

**Verification:**
- [x] Tests pass: `node --test --test-name-pattern="Quick-Add Time"`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Verify dropdown stays compact inside `480×600` panel bounds.

**Dependencies:** Task 3

**Files likely touched:**
- `panel.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Small (2 files)

---

## Task 5: Wire `getNowMs()` into `service.luau` Quick-Add and add one-shot `evaluateDueTimeAlerts(nowMs)`

**Description:** Update `service.luau` to pass `getNowMs()` into `QuickAdd.parse(...)` on `quick_add` commands so `@+30m` and `@HH:MM` send `dueWithTime` in `POST /tasks`. Implement `evaluateDueTimeAlerts(nowMs)` inside `publishSnapshot()` with an in-memory `firedDueAlerts` map (keyed by `taskId .. ":" .. tostring(dueWithTime)`, pruned when >100 entries): fire a one-shot `noctalia.notify("Task reminder", sanitizedTitle .. " (scheduled " .. HH:MM .. ")")` via `pcall` when connected, `not task.isDone`, `dueWithTime <= nowMs`, and `(nowMs - dueWithTime) <= 300000`. Add deterministic behavioral tests in `tests/noctalia-plugin.test.mjs`.

**Acceptance criteria:**
- [x] `service.luau` sends `dueWithTime` in `POST /tasks` when Quick-Add includes `@HH:MM` or `@+<duration>`.
- [x] `service.luau` fires `noctalia.notify("Task reminder", ...)` once when a non-done task's `dueWithTime` is reached within the 5-minute window, with sanitized & secret-redacted title.
- [x] Completed tasks, offline state, and stale tasks (>5 minutes past `dueWithTime`) never trigger notifications.

**Verification:**
- [x] Tests pass: `node --test --test-name-pattern="Quick-Add Time"`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Confirm `firedDueAlerts` prunes old entries so memory never grows unbounded.

**Dependencies:** Task 3

**Files likely touched:**
- `service.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Small (2 files)

---

## Checkpoint 2: Quick-Add & Scheduled Alerts Verified
- [x] `node --test` passes all unit, contract, and behavioral tests
- [x] `noctalia plugins lint .` exits 0 with 0 errors and 0 warnings
- [x] Live dropdown, token insertion, `dueWithTime` creation, and scheduled task alerts work end-to-end

---

## Task 6: Update documentation and mark both specs implemented

**Description:** Update `README.md` and `AGENTS.md` to document `idle_pill.luau` (`[[layer]]` Dynamic Island idle pill), Quick-Add `@HH:MM` / `@+offset` syntax, live autosuggestion dropdown, scheduled task reminders, and live-verification notes (`[[layer]]`, `POST /tasks` `dueWithTime`, `"bell"` / `"x"` glyphs). Mark `spec/SPEC-dynamic-island-idle-pill.md` and `spec/SPEC-quick-add-time-suggestions.md` as `Status: implemented`.

**Acceptance criteria:**
- [x] `AGENTS.md` lists `idle_pill.luau` in the Project Map.
- [x] `README.md` documents the Dynamic Island idle pill, Quick-Add suggestion dropdown, `@HH:MM`/`@+30m` syntax, and live-verification notes.
- [x] Both specs have `Status: implemented`.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: `git status --short` matches expected files only.

**Dependencies:** Task 2, Task 4, Task 5

**Files likely touched:**
- `README.md`
- `AGENTS.md`
- `spec/SPEC-dynamic-island-idle-pill.md`
- `spec/SPEC-quick-add-time-suggestions.md`

**Estimated scope:** Medium (4 files)

---

## Checkpoint 3: Complete & Ready for Review
- [ ] All acceptance criteria across both specs are satisfied
- [ ] `node --test` passes 100% of tests and `noctalia plugins lint .` reports 0 errors, 0 warnings
- [ ] Ready for human review before committing
