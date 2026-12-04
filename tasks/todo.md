# Tasks: Diagnostics Bundle, Connection Probe & Poll Telemetry

Source plan: `tasks/plan.md`  
Source spec: `spec/SPEC-diagnostics-probe.md`

## Task 1: Add token-source resolution and diagnostics/probe clipboard formatting

**Description:** Add `Api.resolveTokenWithSource(configuredToken)` to `lib/api.luau` returning `(token, "config" | "file" | "missing")` while keeping `Api.resolveToken` backward-compatible. Add `ErrorLog.sanitizeEndpoint(rawUrl)` (returning `scheme://host[:port]` only, stripping userinfo/path/query/fragment) and extend `ErrorLog.formatForClipboard(entries, meta)` to emit sanitized `[Diagnostics]` and `[Probe]` sections when `meta.diagnostics` is provided, preserving redaction and the UTF-8-safe 16 KB cap. Add unit and security tests in `tests/noctalia-plugin.test.mjs`.

**Acceptance criteria:**
- [x] `Api.resolveTokenWithSource` returns `"config"`, `"file"`, or `"missing"` accurately and `Api.resolveToken` continues returning the token string unchanged.
- [x] `ErrorLog.sanitizeEndpoint` strips `user:pass@`, paths, queries, and fragments (e.g., `http://u:p@127.0.0.1:3876/a?k=v` → `http://127.0.0.1:3876`) and returns `"invalid"` for non-HTTP URLs.
- [x] `ErrorLog.formatForClipboard` formats `[Diagnostics]` and `[Probe]` sections when `meta.diagnostics` is present, redacts secrets in probe details, stays backward-compatible when `meta.diagnostics` is nil, and enforces the 16 KB UTF-8-safe cap.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Confirm no home-directory path or raw token can appear in formatted diagnostics output

**Dependencies:** None

**Files likely touched:**
- `lib/api.luau`
- `lib/error_log.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Small (3 files)

---

## Task 2: Track diagnostics/latencies and implement 4-step `test_connection` probe in `service.luau`

**Description:** Add a deterministic `noctalia.nowMs()` shim to `tests/helpers/run-noctalia-lua.mjs`. Update `service.luau` to measure poll and mutation durations via `noctalia.nowMs()`, track `tokenSource`, `pollIntervalMs`, `lastPollDurationMs`, `lastMutationAction`/`lastMutationDurationMs`, and publish `diagnostics` inside `snapshot_json`. Implement `action = "test_connection"` running the 4 sequential read-only steps (`url`, `token`, `health`, `auth`) with `probeGeneration` stale-callback guarding and secret redaction. Add service behavioral tests.

**Acceptance criteria:**
- [x] `snapshot.diagnostics` publishes `apiEndpoint` (host:port only), `tokenSource`, `pollIntervalMs`, `rateLimitBackoffMs`, `pollInFlight`, `lastPollDurationMs`, `lastMutationAction`/`lastMutationDurationMs`, `taskCount`, `tagCount`, and `probe`.
- [x] `test_connection` runs `url` → `token` → `health` → `auth`, skips `auth` with `"Skipped (health failed)"` when `/health` fails, and redacts any echoed secret token in step details.
- [x] Overlapping probes or `onConfigChanged` increment `probeGeneration` so stale callbacks are ignored.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Confirm `snapshot_json` never leaks raw tokens or URL credentials during probe failures

**Dependencies:** Task 1

**Files likely touched:**
- `tests/helpers/run-noctalia-lua.mjs`
- `service.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Medium (3 files)

---

## Checkpoint 1: Diagnostics Capture & 4-Step Probe Verified
- [x] `node --test` passes all unit, contract, and service behavioral tests
- [x] `noctalia plugins lint .` exits 0 with 0 errors and 0 warnings
- [x] Poll/mutation telemetry, sanitized diagnostics, and 4-step probe work end-to-end in `service.luau`

---

## Task 3: Extract `lib/panel_diagnostics.luau` and wire telemetry, Test probe & Copy bundle in `panel.luau`

**Description:** Create `lib/panel_diagnostics.luau` owning the Error Log view, compact poll/mutation telemetry strip, and 4-step PASS/FAIL probe card (zero hardcoded hex colors, zero `noctalia.http` calls, bounded step/entry rendering). Refactor `panel.luau` to delegate Error Log rendering to `lib/panel_diagnostics.luau`, add **Test** buttons (`error-log-test` and `offline-test-connection`) dispatching `test_connection`, render probe results on both connected Error Log and disconnected screens, and pass `snapshot.diagnostics` into `ErrorLog.formatForClipboard` on Copy. Add panel behavioral and contract tests.

**Acceptance criteria:**
- [x] Error Log view renders the live telemetry strip (`Last poll`, poll duration ms, interval, backoff when >0, token source, last action latency) and a **Test** button (`"Testing…"` while running).
- [x] Both the Error Log view and disconnected screen expose **Test** and render the 4-step PASS/FAIL probe card with ms latencies and sanitized details.
- [x] Clicking **Copy** copies the full `[Diagnostics]` + `[Probe]` + error log bundle via `noctalia.copyToClipboard(text, "text/plain")`, and `panel.luau` shrinks compared to its pre-extraction 783-line size.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: Verify `widget.luau` and `desktop_widget.luau` have zero diff

**Dependencies:** Task 2

**Files likely touched:**
- `lib/panel_diagnostics.luau`
- `panel.luau`
- `tests/noctalia-plugin.test.mjs`

**Estimated scope:** Medium (3 files)

---

## Task 4: Update project documentation and spec status

**Description:** Add `lib/panel_diagnostics.luau` to the Project Map in `AGENTS.md`, document the Diagnostics Bundle, Test Connection probe, and Poll Telemetry strip in `README.md`, and mark `spec/SPEC-diagnostics-probe.md` as `Status: implemented`.

**Acceptance criteria:**
- [x] `AGENTS.md` lists `lib/panel_diagnostics.luau` in the Project Map.
- [x] `README.md` documents the diagnostics bundle, connection probe, and telemetry strip.
- [x] `spec/SPEC-diagnostics-probe.md` has `Status: implemented`.

**Verification:**
- [x] Tests pass: `node --test`
- [x] Lint succeeds: `noctalia plugins lint .`
- [x] Manual check: `git status --short` and `git diff --stat` match expected files only

**Dependencies:** Task 3

**Files likely touched:**
- `AGENTS.md`
- `README.md`
- `spec/SPEC-diagnostics-probe.md`

**Estimated scope:** Small (3 files)

---

## Checkpoint 2: Feature Complete & Ready for Review
- [x] All acceptance criteria in `spec/SPEC-diagnostics-probe.md` are satisfied
- [x] `node --test` passes 100% of tests and `noctalia plugins lint .` reports 0 errors, 0 warnings
- [x] `widget.luau` and `desktop_widget.luau` remain unchanged
- [x] Review with human before committing
