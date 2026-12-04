# Tasks: Error Log & Copy Button

Source plan: `tasks/plan.md`  
Source spec: `spec/SPEC-error-log-copy.md`

## Task 1: Implement `lib/error_log.luau` and unit tests

**Description:** Create the pure Lua 5.5 + Luau-compatible helper module `lib/error_log.luau` implementing the 25-entry rolling error buffer (`push`), consecutive duplicate collapsing (`count` + `lastTs`), O(N) secret redaction (`redactSecrets` for both active tokens and `Bearer <token>` segments), and 16 KB-capped plain-text clipboard formatting (`formatForClipboard`). Add unit and security tests in `tests/noctalia-plugin.test.mjs`.

**Acceptance criteria:**
- [x] `ErrorLog.push(entries, item, activeToken)` caps `entries` at 25 (dropping oldest), collapses consecutive identical `(source, method, endpoint, status, message)` entries by incrementing `count` and updating `lastTs`, and sanitizes/redacts `message` (max 300 chars).
- [x] `ErrorLog.redactSecrets(text, activeToken)` redacts literal `activeToken` occurrences (including Lua pattern magic chars like `%`, `-`, `.`) and case-insensitive `Bearer <token>` substrings to `[REDACTED]`.
- [x] `ErrorLog.formatForClipboard(entries, meta)` formats entries newest-first with header metadata, falls back cleanly when `entries` is empty with `meta.lastError`, and caps total output at 16 KB.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Verify `lib/error_log.luau` starts with `--!nonstrict` and uses relative `require("./time_util.luau")`

**Dependencies:** None

**Files likely touched:**
- `lib/error_log.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Small (2 files)

---

## Task 2: Enrich API errors and integrate rolling error log in `service.luau`

**Description:** Attach `method` and `endpoint` fields to error tables returned by `lib/api.luau`'s `request(...)`, and wire `lib/error_log.luau` into `service.luau` to record health, poll (`poll:current`, `poll:tasks`, `poll:tags`), mutation, and `quick_add` parse errors into `state.errorLog`. Publish `errorLog` inside `snapshot_json` and handle `action = "clear_error_log"` on `panel_cmd_json`. Add service behavioral tests.

**Acceptance criteria:**
- [x] `lib/api.luau` error tables include `method` and `endpoint` (path only, never full URL/token) while preserving existing `status` and `message` fields.
- [x] `service.luau` appends structured, token-redacted entries to `state.errorLog` on health, poll, mutation, and quick-add errors, and publishes `errorLog` in `snapshot_json`.
- [x] A subsequent successful poll clears `state.lastError` while preserving `state.errorLog`; sending `clear_error_log` over `panel_cmd_json` clears both `state.errorLog` and `state.lastError` and publishes a fresh snapshot.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Confirm no raw Bearer token appears anywhere in `snapshot_json` even if an HTTP error body echoes the token

**Dependencies:** Task 1

**Files likely touched:**
- `lib/api.luau`
- `service.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Medium (3 files)

---

## Checkpoint 1: Core Error Capture & Redaction Verified
- [x] `node --test` passes all unit, contract, and service behavioral tests
- [x] `noctalia plugins lint .` exits 0 with 0 errors and 0 warnings
- [x] Error capture, deduplication, redaction, and `clear_error_log` work end-to-end in the service

---

## Task 3: Bump `plugin_api = 56` and build Error Log & Copy UI in `panel.luau`

**Description:** Bump `plugin_api = 56` in `plugin.toml` for native `noctalia.copyToClipboard(text, "text/plain")`, add a `noctalia.copyToClipboard` spy/shim to `tests/helpers/run-noctalia-lua.mjs`, and implement the compact header Error Log toggle (with count badge), inline scrollable Error Log view (**Copy**, **Clear**, **Close**), direct **Copy** button on the connected error strip, and **Copy** + **Log (N)** controls on the disconnected screen in `panel.luau` with brief `"Copied"` feedback. Add panel behavioral and contract tests.

**Acceptance criteria:**
- [x] `plugin.toml` declares `plugin_api = 56` and `panel.luau` uses `noctalia.copyToClipboard(text, "text/plain")` guarded by `type(...) == "function"` with zero hardcoded hex colors and zero `noctalia.http` calls.
- [x] Connected view keeps the default cockpit layout uncluttered when collapsed, exposes a header Error Log toggle (showing count when non-empty) and a direct **Copy** button on `error-strip`, and renders newest-first entries with **Copy** / **Clear** / **Close** when expanded.
- [x] Disconnected view exposes **Copy** and **Log (N)** controls; clicking **Copy** copies the formatted redacted log and displays brief `"Copied"` feedback; clicking **Clear** sends `clear_error_log` on `panel_cmd_json`.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Verify `widget.luau` and `desktop_widget.luau` have zero diff

**Dependencies:** Task 2

**Files likely touched:**
- `plugin.toml`
- `panel.luau`
- `tests/helpers/run-noctalia-lua.mjs`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Medium (4 files)

---

## Task 4: Update project docs and spec status

**Description:** Update `AGENTS.md` to reflect `plugin_api = 56` and add `lib/error_log.luau` to the Project Map, update `README.md` with the Error Log & Copy feature and live-verification notes, and mark `spec/SPEC-error-log-copy.md` as `Status: implemented`.

**Acceptance criteria:**
- [x] `AGENTS.md` documents `plugin_api = 56` (including `noctalia.copyToClipboard`) and lists `lib/error_log.luau` in the Project Map.
- [x] `README.md` documents the Error Log & Copy button and notes live-verification items for `noctalia.copyToClipboard` / new Tabler glyphs.
- [x] `spec/SPEC-error-log-copy.md` has `Status: implemented`.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: `git status --short` and `git diff --stat` match expected files only

**Dependencies:** Task 3

**Files likely touched:**
- `AGENTS.md`
- `README.md`
- `spec/SPEC-error-log-copy.md`

**Estimated scope:** Small (3 files)

---

## Checkpoint 2: Feature Complete & Ready for Review
- [x] All acceptance criteria in `spec/SPEC-error-log-copy.md` are satisfied
- [x] `node --test` passes 100% of tests and `noctalia plugins lint .` reports 0 errors, 0 warnings
- [x] `widget.luau` and `desktop_widget.luau` remain unchanged
- [x] Review with human before committing
