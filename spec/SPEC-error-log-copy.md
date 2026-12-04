# Spec Delta: Error Log & Copy Button

Status: implemented

> Delta to [SPEC-noctalia-cockpit-ui.md](./SPEC-noctalia-cockpit-ui.md). Inherits all base conventions, security boundaries, and architecture unless explicitly extended below.

## Objective

Add an **in-memory rolling error log** in `service.luau` (backed by a pure helper module `lib/error_log.luau`) and a **compact, toggleable error-log view with one-click Copy and Clear** in `panel.luau` (also accessible when disconnected).

- **User:** Plugin user debugging API, authentication, or mutation failures in `noctalia-superproductivity`.
- **Why now:** Errors currently truncate to a single 180-character line (`snapshot.lastError`) and get overwritten on the next poll cycle, making transient failures vanish before they can be inspected or pasted into an AI chat or bug report.
- **Goal:** Preserve the last 25 structured, token-redacted error entries in memory and let the user copy them to the system clipboard in one click—both from the expandable Error Log view and directly from the error banner / disconnected screen.

## Current Behavior

- `service.luau` stores only a single string `state.lastError`, overwritten on every poll or mutation and cleared on the next successful poll.
- `lib/api.luau` returns `{ status, message }` error tables without HTTP `method` or `endpoint` context.
- `panel.luau` renders `snapshot.lastError` truncated to 180 characters as a single-line `ui.label` in the disconnected screen (`panel.luau:234-250`) and the connected `error-strip` (`panel.luau:361-375`).
- There is no error history, no clipboard copy action, and no clear action.
- `plugin.toml` declares `plugin_api = 47`.

## New Behavior

### 1. Runtime API Level & Native Clipboard

- Bump `plugin_api` from `47` to `56` in `plugin.toml` (verified locally on Noctalia `v5.6.0`, which introduced `noctalia.copyToClipboard(text, mime)`).
- Copy actions in `panel.luau` call `noctalia.copyToClipboard(formattedText, "text/plain")` directly (guarded by `type(noctalia.copyToClipboard) == "function"`), requiring zero external clipboard binaries (`wl-copy`, `xclip`) and zero subprocess spawning.

### 2. Structured Error Log (`lib/error_log.luau`)

Introduce a pure, Lua 5.5 + Luau-compatible helper module `lib/error_log.luau`:

- **Capacity:** Cap at `25` entries (`MAX_ENTRIES = 25`), dropping the oldest entry when full.
- **Entry schema:**
  ```lua
  {
      id = 1,                           -- monotonic integer
      ts = "2026-12-04 16:51:05",       -- local timestamp (os.date("%Y-%m-%d %H:%M:%S"))
      lastTs = "2026-12-04 16:51:25",   -- updated when consecutive duplicates collapse
      count = 3,                        -- consecutive repeat count (>= 1)
      source = "health",                -- "health" | "poll:current" | "poll:tasks" | "poll:tags" | cmd.action
      method = "GET",                   -- HTTP method or ""
      endpoint = "/health",             -- API path only (never full URL with credentials) or ""
      status = 0,                       -- HTTP status integer or 0
      message = "Super Productivity unreachable", -- single-line sanitized & redacted, max 300 chars
  }
  ```
- **Consecutive deduplication:** If a new error has the same `(source, method, endpoint, status, message)` as the latest entry, increment `count` and update `lastTs` instead of adding a duplicate row—preventing offline polling from flooding all 25 slots.
- **Secret redaction (`redactSecrets(text, activeToken)`):**
  - Sanitize control characters using `TimeUtil.sanitizeSingleLineText`.
  - If `activeToken` is non-empty, replace literal occurrences of `activeToken` (plain string search, no Lua pattern injection) with `[REDACTED]`.
  - Redact `Bearer <token>` segments (case-insensitive `bearer`) with `Bearer [REDACTED]`.
- **Clipboard formatting (`formatForClipboard(entries, meta)`):**
  - Outputs a concise, self-contained plain-text report (newest first, capped at 16 KB) suitable for pasting into an AI chat or GitHub issue:
    ```text
    Super Productivity Plugin Error Log (connected=false, entries=2)
    [2026-12-04 16:51:05] (x3, last 16:51:25) [health] GET /health (HTTP 0): Super Productivity unreachable
    [2026-12-04 16:50:12] [quick_add] POST /tasks (HTTP 401): HTTP 401: Unauthorized
    ```
  - If `entries` is empty and a fallback `lastError` string is provided, formats that single error line instead.

### 3. Service & API Integration (`lib/api.luau`, `service.luau`)

- `lib/api.luau`: Attach `method` and `endpoint` fields to error tables returned by `request(...)` (additive and backward-compatible with existing `{ status, message }` consumers).
- `service.luau`:
  - Maintain `state.errorLog = {}` in memory (resets on service restart).
  - Push errors to `state.errorLog` (passing `state.token` for redaction) on:
    - Health check failures (`source = "health"`)
    - Poll endpoint failures (`source = "poll:current"`, `"poll:tasks"`, `"poll:tags"`)
    - Mutation failures (`source = cmd.action`: `"start"`, `"stop"`, `"set_done"`, `"defer"`, `"delete"`, `"quick_add"`)
    - `QuickAdd.parse` input validation failures (`source = "quick_add"`, `status = 0`)
  - Publish `errorLog = state.errorLog` inside `snapshot_json`.
  - Handle `action = "clear_error_log"` on `panel_cmd_json`: empties `state.errorLog`, resets `state.lastError = ""`, and publishes a fresh snapshot.

### 4. Panel UI (`panel.luau`)

- **Header Log Toggle (connected view):**
  - Compact button in the header row next to `Refresh` (glyph `"alert-triangle"` when errors exist or `"file-text"` when empty; shows count text e.g. `"3"` when `#errorLog > 0`; `variant = "ghost"` or `"primary"` when open; tooltip `"Error Log"`).
  - Keeps the default `480×600` task cockpit uncluttered when collapsed (`showErrorLog = false`).
- **Direct Copy on Error Strip (connected view):**
  - The existing `error-strip` row gains a compact `"Copy"` button (`controlSize = "sm"`) that copies the formatted error log (or current error) directly to the clipboard.
- **Disconnected Screen:**
  - Keeps the existing header (`Super Productivity` + `Retry`) and error message, and adds a compact `"Copy"` button plus a `"Log (N)"` toggle button (when `#errorLog > 0`) so full error history is inspectable and copyable while offline.
- **Inline Error Log View (`showErrorLog == true`):**
  - Replaces the task list area (or renders inline on the disconnected screen) with:
    - Toolbar row: `"Error Log (N)"` title + `"Copy"` button + `"Clear"` button (sends `clear_error_log` command) + `"Close"` button.
    - Scrollable list (`ui.scroll`) of entries newest-first, each showing timestamp (`ts`, plus `(xN)` if `count > 1`), source/method/endpoint/status metadata in muted color, and the sanitized message in `colors.error`.
    - Empty state label (`"No errors recorded in this session."`) when empty.
- **Copy Feedback:**
  - Clicking any `"Copy"` button updates button text to `"Copied"` for ~2 seconds (or `"Copy failed"` if `copyToClipboard` returns false/nil), resetting automatically via `panel.setWantsSecondTicks` / `update()` or on `onClose()`.
- **Unaffected surfaces:** `widget.luau` and `desktop_widget.luau` remain completely untouched.

## Commands

```bash
# Run all unit, contract, behavioral, and lint tests
node --test

# Run Noctalia manifest & Luau linter directly
noctalia plugins lint .
```

## Project Structure

Files added or modified:

```text
plugin.toml                         # Bump plugin_api = 47 -> 56 (for noctalia.copyToClipboard)
lib/error_log.luau                  # New pure module: ring buffer, dedup, secret redaction, clipboard formatter
lib/api.luau                        # Include method & endpoint on returned error tables
service.luau                        # Maintain state.errorLog, publish in snapshot_json, handle clear_error_log
panel.luau                          # Header log toggle, inline Error Log view, Copy & Clear actions, disconnected copy
tests/helpers/run-noctalia-lua.mjs  # Shim noctalia.copyToClipboard(text, mime) in fake Noctalia host
tests/noctalia-plugin.test.mjs      # Unit, security (redaction), behavioral, and lint tests for error log & copy
AGENTS.md                           # Update plugin_api = 56 and add lib/error_log.luau to Project Map
```

## Testing Strategy

- **Unit tests (`lib/error_log.luau`):** Ring buffer cap (25), consecutive duplicate collapsing (`count` + `lastTs`), plain-text token redaction (including tokens with Lua magic chars like `%`, `-`, `.`), `Bearer <tok>` redaction, control-char sanitization, and clipboard output formatting/size cap.
- **Service behavioral tests (`service.luau`):** Poll failures, health failures, and mutation failures append structured entries to `snapshot.errorLog`; subsequent successful polls clear `lastError` while preserving `errorLog`; `clear_error_log` command clears both.
- **Panel behavioral tests (`panel.luau`):** Connected and disconnected screens expose Copy and Log controls; clicking Copy calls `noctalia.copyToClipboard(text, "text/plain")` with redacted formatted text; toggling Log renders entries newest-first; clicking Clear dispatches `clear_error_log` on `panel_cmd_json`.
- **Contract & lint tests:** `noctalia plugins lint .` passes with `plugin_api = 56`; no hardcoded hex colors; `panel.luau` never calls `noctalia.http`.

## Success Criteria

- [ ] `plugin.toml` declares `plugin_api = 56` and `noctalia plugins lint .` exits 0.
- [ ] Failing health checks, poll requests, and mutations record structured, timestamped entries in `snapshot.errorLog` (capped at 25, collapsing consecutive duplicates).
- [ ] A subsequent successful poll clears `snapshot.lastError` without erasing `snapshot.errorLog`.
- [ ] Active Bearer tokens and `Bearer <token>` substrings are always redacted to `[REDACTED]` in both `errorLog` entries and clipboard output.
- [ ] Clicking `Copy` (from the Error Log view, connected error strip, or disconnected screen) calls `noctalia.copyToClipboard(text, "text/plain")` with the formatted log and shows brief `"Copied"` feedback.
- [ ] Clicking `Clear` clears `state.errorLog` via `service.luau` and updates the panel.
- [ ] Normal connected task cockpit layout is unchanged when the Error Log view is collapsed.
- [ ] `widget.luau` and `desktop_widget.luau` remain unchanged and all `node --test` suites pass.

## Boundaries

- **Always:**
  - Keep all `.luau` files `--!nonstrict` and compatible with both Noctalia's Luau VM and Lua 5.5 tests.
  - Redact tokens/secrets before storing in `state.errorLog` and before formatting for clipboard.
  - Use `noctalia.getColor(role)` with nil-safe fallbacks (zero hardcoded hex colors).
  - Run `node --test` (including `noctalia plugins lint .`) before completing any task.
- **Ask first:**
  - Adding any new `[[setting]]` to `plugin.toml`.
  - Writing any log files to disk.
- **Never:**
  - Log or copy raw `api_token` values or `Authorization` headers.
  - Call `noctalia.http` from `panel.luau`.
  - Use backtracking Lua patterns on untrusted/large strings.
  - Modify `widget.luau` or `desktop_widget.luau`.

## Out of Scope (Deferred)

- **Disk persistence & log rotation:** Deferred; in-memory session history is sufficient for immediate debugging without filesystem management.
- **Per-entry copy buttons:** Deferred; single "Copy all" covers pasting into AI chats / bug reports with less UI clutter.
- **Bar widget / desktop sticky note error log UI:** Deferred; both stay minimal/passive.
- **Filtering or searching within the error log:** Deferred; 25 deduplicated entries are small enough to scan directly.

## Open Questions

- None — all scope, UX placement, redaction, and API-level (`plugin_api = 56` on Noctalia `v5.6.0`) details are resolved.
