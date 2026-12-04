# Spec Delta: Diagnostics Bundle, Connection Probe & Poll Telemetry

Status: implemented

> Delta to [SPEC-error-log-copy.md](./SPEC-error-log-copy.md) and [SPEC-noctalia-cockpit-ui.md](./SPEC-noctalia-cockpit-ui.md). Inherits all base conventions, security boundaries, and architecture unless explicitly extended below.

## Objective

Extend the plugin's Error Log debugging experience with three tightly integrated capabilities backed by a single sanitized `diagnostics` block in `snapshot_json`:

1. **Copy Diagnostics Bundle:** Enrich the one-click **Copy** output with sanitized runtime state (sanitized endpoint host/port, token source, poll interval, backoff, latencies, task/tag counts, and latest probe results) above the rolling 25-entry error log.
2. **Connection & Health Probe ("Test" button):** Run a non-mutating 4-step diagnostic check (URL validation → token resolution → `GET /health` → authenticated `GET /task-control/current`) from the Error Log view or disconnected screen, displaying pass/fail and latency (ms) per step.
3. **Poll & Mutation Telemetry Strip:** Display live, compact status telemetry inside the Error Log view (`Last poll`, poll duration ms, interval, backoff, token source, and last mutation latency).

- **User:** Plugin user diagnosing why Super Productivity isn't connecting, why auth/mutations fail, or why polling slowed down.
- **Why now:** While the v1.2.0 Error Log preserves recent error messages, debugging still requires guessing whether the token came from config or file, whether 429/503 backoff is active, or which layer (URL, token, `/health`, or authenticated API) is failing.
- **Goal:** Give the user instant, zero-guesswork visibility into connection health and a single-click, secret-safe diagnostics dump ready to paste into an AI chat or GitHub issue.

## Current Behavior

- `service.luau` publishes `connected`, `lastError`, `errorLog`, `polledAtMs`, and task/tag views in `snapshot_json`, without exposing poll/mutation durations, current interval/backoff, token source, or a connection probe.
- `ErrorLog.formatForClipboard(entries, meta)` outputs a one-line header (`connected`, `entries`) followed by the newest-first error entries.
- `panel.luau` (783 lines) renders the Error Log inline with **Copy**, **Clear**, and **Close** buttons, but no telemetry strip and no **Test** connection probe.

## New Behavior

### 1. Sanitized Diagnostics & Latency Tracking (`service.luau`, `lib/api.luau`)

- **Millisecond clock helper:** Use Noctalia's `noctalia.nowMs()` (`plugin_api >= 12`, already covered by `56`) with fallback `os.time() * 1000` for measuring poll, mutation, and probe durations in milliseconds (`>= 0`).
- **Token source tracking (`lib/api.luau`):** Add `Api.resolveTokenWithSource(configuredToken)` returning `(token, source)` where `source` is `"config"`, `"file"`, or `"missing"` (keeping `Api.resolveToken(configuredToken)` backward-compatible).
- **Sanitized URL display (`lib/time_util.luau` or `lib/error_log.luau`):** Format `api_url` for diagnostics as `scheme://host[:port]` only—stripping any userinfo (`user:pass@`), path, query string, or fragment.
- **Diagnostics payload in `snapshot_json`:**
  ```lua
  diagnostics = {
      apiEndpoint = "http://127.0.0.1:3876", -- scheme://host[:port] only, or "invalid"
      tokenSource = "file",                  -- "config" | "file" | "missing"
      pollIntervalMs = 4000,                 -- active scheduled interval in ms
      rateLimitBackoffMs = 0,                -- current 429/503 backoff in ms
      pollInFlight = false,
      lastPollDurationMs = 42,               -- nil before first completed poll
      lastMutationAction = "quick_add",      -- "" if none yet
      lastMutationDurationMs = 35,           -- nil if none yet
      taskCount = 12,
      tagCount = 4,
      probe = nil,                           -- or latest probe result table (see §2)
  }
  ```

### 2. Connection & Health Probe (`service.luau`)

- Handle new panel command `action = "test_connection"` on `panel_cmd_json`.
- Guard concurrent probes with a monotonic `state.probeGeneration` counter (ignoring stale callbacks if a new probe starts or config changes).
- Publish an immediate snapshot with `probe = { running = true, ranAt = <timestamp>, ok = false, steps = {} }`, then run 4 sequential, read-only steps:
  1. **`url` ("API URL"):** Validate `api_url` with `TimeUtil.validateHttpUrl` and (when a token is present) `TimeUtil.isSafeForBearerToken`.
  2. **`token` ("API Token"):** Resolve token via `Api.resolveTokenWithSource`; passes when `"config"` or `"file"`, fails with `"missing (no config token or token file)"` when `"missing"`. (Note: still proceeds to step 3 so `/health` reachability is diagnosed even if token is missing.)
  3. **`health` ("GET /health"):** Call `Api.checkHealth(apiUrl, ...)`, recording elapsed ms and `"HTTP 200 OK"` or redacted error message.
  4. **`auth` ("Auth /current"):** If step 3 passed, call `Api.getCurrentTask(apiUrl, token, ...)`, recording elapsed ms and `"HTTP 200 OK"` or redacted error message; if step 3 failed, mark `ok = false`, `ms = 0`, `detail = "Skipped (health failed)"`.
- Set `probe.running = false`, `probe.ok = (all 4 steps ok)`, and publish the updated `snapshot_json`.
- Never log raw tokens, raw `Authorization` headers, or full filesystem paths in probe step details (pass error details through `ErrorLog.redactSecrets`).

### 3. Enriched Clipboard Diagnostics Bundle (`lib/error_log.luau`)

- Extend `ErrorLog.formatForClipboard(entries, meta)` to accept optional `meta.diagnostics`:
  - When `meta.diagnostics` is present, insert a compact `[Diagnostics]` block immediately after the top header line:
    ```text
    Super Productivity Plugin Error Log (connected=false, entries=2)
    [Diagnostics] endpoint=http://127.0.0.1:3876 token=file interval=20s backoff=0s lastPoll=42ms tasks=0 tags=0
    [Probe 2026-12-04 17:25:00 ok=false]
      PASS API URL (0ms): http://127.0.0.1:3876
      PASS API Token (0ms): source=file
      FAIL GET /health (12ms): Super Productivity unreachable
      FAIL Auth /current (0ms): Skipped (health failed)
    [2026-12-04 17:24:55] (x3, last 17:25:15) [health] GET /health (HTTP 0): Super Productivity unreachable
    ```
  - Preserve all existing redaction (`activeToken`, `Bearer`, `Basic`), 25-entry cap, and UTF-8-safe 16 KB total output cap.
  - When `meta.diagnostics` is omitted/nil, output remains backward-compatible with v1.2.0.

### 4. Panel UI & Modularization (`lib/panel_diagnostics.luau`, `panel.luau`)

- **Extract `lib/panel_diagnostics.luau`:** Move the Error Log view builder out of `panel.luau` (currently 783 lines) into `lib/panel_diagnostics.luau` (following the `lib/panel_rows.luau` pattern) so `panel.luau` stays compact and focused.
- **Poll & Mutation Telemetry Strip:** Rendered at the top of the Error Log view:
  - Example: `Last poll: 4s ago (42ms) · Interval: 4s · Token: file` (appends `· Backoff: 10s` when `rateLimitBackoffMs > 0` and `· Last action: quick_add (35ms)` when present).
- **"Test" Connection Button & Inline Probe Results:**
  - Add a **"Test"** button (`key = "error-log-test"`, label `"Testing…"` while `probe.running == true`) in the Error Log toolbar AND on the disconnected screen (`key = "offline-test-connection"`).
  - Clicking dispatches `{ action = "test_connection" }` on `panel_cmd_json`.
  - When `snapshot.diagnostics.probe` exists, render a compact 4-row step card (`PASS`/`FAIL` colored with `colors.primary`/`colors.error`, step label, `Nms`, and sanitized detail) inside the Error Log view and on the disconnected screen.
- **One-Click Copy Diagnostics:** All existing Copy buttons (`error-log-copy`, `error-strip-copy`, `offline-copy-error`) pass `diagnostics = snapshot.diagnostics` to `ErrorLog.formatForClipboard`, automatically copying the full diagnostics bundle + error log.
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
lib/panel_diagnostics.luau          # New UI module: Error Log view, telemetry strip, and connection probe card
lib/error_log.luau                  # Add URL host-only sanitizer and [Diagnostics]/[Probe] clipboard sections
lib/api.luau                        # Add resolveTokenWithSource() returning (token, "config"|"file"|"missing")
service.luau                        # Track poll/mutation latency & tokenSource, handle test_connection, publish diagnostics
panel.luau                          # Delegate Error Log UI to lib/panel_diagnostics.luau, wire Test button & diagnostics copy
tests/helpers/run-noctalia-lua.mjs  # Add deterministic noctalia.nowMs() shim to fake Noctalia host
tests/noctalia-plugin.test.mjs      # Unit, security, service, and panel tests for diagnostics, probe, and telemetry
AGENTS.md / README.md / CHANGELOG.md # Update Project Map, feature docs, and release notes
```

## Testing Strategy

- **Unit tests (`lib/error_log.luau`, `lib/api.luau`):** Sanitized endpoint stripping (userinfo/path/query removed), `resolveTokenWithSource` (`config` vs `file` vs `missing`), `[Diagnostics]` + `[Probe]` clipboard formatting, redaction of secrets inside probe details, and 16 KB UTF-8-safe cap.
- **Service behavioral tests (`service.luau`):** `snapshot.diagnostics` tracks poll/mutation latencies, interval, backoff, and token source; `test_connection` executes all 4 steps (both all-pass and health-fail/skip-auth paths), redacts tokens in probe errors, and ignores stale probe generations.
- **Panel behavioral tests (`panel.luau`, `lib/panel_diagnostics.luau`):** Telemetry strip renders poll/interval/backoff/token state; clicking **Test** (connected & disconnected) sends `test_connection` and renders step-by-step PASS/FAIL results; clicking **Copy** includes `[Diagnostics]` and `[Probe]` sections in `noctalia.copyToClipboard`.
- **Contract & lint tests:** `noctalia plugins lint .` passes with 0 errors and 0 warnings; zero hardcoded hex colors; `panel.luau` and `lib/panel_diagnostics.luau` never call `noctalia.http`.

## Success Criteria

- [ ] `snapshot.diagnostics` publishes sanitized `apiEndpoint`, `tokenSource`, `pollIntervalMs`, `rateLimitBackoffMs`, `pollInFlight`, `lastPollDurationMs`, `lastMutationAction`/`lastMutationDurationMs`, `taskCount`/`tagCount`, and `probe`.
- [ ] Sending `test_connection` runs the 4-step read-only probe (`url`, `token`, `health`, `auth`), skips `auth` when `health` fails, guards against stale overlapping probes, and redacts any secret in step details.
- [ ] Error Log view displays the live poll/mutation telemetry strip and renders probe results cleanly; disconnected screen also exposes **Test** and probe results.
- [ ] Clicking **Copy** copies the full `[Diagnostics]` + `[Probe]` + newest-first error log bundle (UTF-8-safe, <= 16 KB, zero leaked tokens/credentials/file paths).
- [ ] Error Log & diagnostics UI is cleanly modularized in `lib/panel_diagnostics.luau`, keeping `panel.luau` concise.
- [ ] `widget.luau` and `desktop_widget.luau` remain unchanged and `node --test` + `noctalia plugins lint .` pass 100%.

## Boundaries

- **Always:**
  - Keep all `.luau` files `--!nonstrict` and compatible with both Noctalia's Luau VM and Lua 5.5 tests.
  - Strip URL credentials/paths/queries before putting `apiEndpoint` into `snapshot.diagnostics` or clipboard output.
  - Redact active tokens, `Bearer`, and `Basic` credentials from all probe details and diagnostics strings.
  - Use `noctalia.getColor(role)` with nil-safe fallbacks (zero hardcoded hex colors).
- **Ask first:**
  - Adding any new `[[setting]]` to `plugin.toml` or bumping `plugin_api` above `56`.
  - Adding mutating actions to the connection probe (probe must stay strictly read-only).
- **Never:**
  - Include raw `api_token` values, `Authorization` headers, or local filesystem paths in `snapshot.diagnostics` or clipboard bundles.
  - Call `noctalia.http` from `panel.luau` or `lib/panel_diagnostics.luau`.
  - Modify `widget.luau` or `desktop_widget.luau`.

## Out of Scope (Deferred)

- **IPC debug commands (`onIpc` `clear_errors` / `reload_token` / `dump_status`):** Deferred (item #4 from brainstorming).
- **Verbose "log all mutations" debug mode:** Deferred (item #5 from brainstorming).
- **Historical latency charts / sparklines:** Deferred; latest poll + latest mutation ms is sufficient for debugging.

## Open Questions

- None — all API primitives (`noctalia.nowMs()` >= `plugin_api 12`, `noctalia.copyToClipboard()` >= `plugin_api 56`), security bounds, and UI placements are verified.
