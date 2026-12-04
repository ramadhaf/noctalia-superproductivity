# Implementation Plan: Diagnostics Bundle, Connection Probe & Poll Telemetry

Source spec: [spec/SPEC-diagnostics-probe.md](../spec/SPEC-diagnostics-probe.md)

## Overview

Extend the plugin's Error Log debugging workflow with three tightly integrated capabilities backed by a single sanitized `diagnostics` object in `snapshot_json`: (1) an enriched one-click **Copy** diagnostics bundle (`[Diagnostics]` + `[Probe]` + newest-first errors, UTF-8-safe 16 KB cap), (2) a read-only 4-step **Test** connection probe (`API URL` → `API Token` → `GET /health` → `Auth /current`) runnable from both the Error Log view and the disconnected screen, and (3) a compact live poll/mutation telemetry strip inside the Error Log view, while extracting the Error Log/diagnostics UI out of `panel.luau` into `lib/panel_diagnostics.luau`.

## Architecture Decisions

- **No `plugin_api` bump required:** Latency measurement uses Noctalia's `noctalia.nowMs()` (`plugin_api >= 12`), already covered by `plugin_api = 56`, with a nil-safe fallback to `os.time() * 1000`.
- **Privacy-safe diagnostics contract:** `tokenSource` exposes only `"config" | "file" | "missing"` (no token value, no home-directory path), `apiEndpoint` strips userinfo/path/query/fragment to `scheme://host[:port]` only, and every probe error detail runs through `ErrorLog.redactSecrets`.
- **Unified Copy button:** All existing **Copy** buttons (`error-log-copy`, `error-strip-copy`, `offline-copy-error`) pass `snapshot.diagnostics` into `ErrorLog.formatForClipboard`, producing one complete support bundle without adding UI clutter.
- **Serialized read-only probe:** `service.luau` guards `test_connection` with a monotonic `state.probeGeneration` counter (reset on `onConfigChanged` or new probe start) so stale HTTP callbacks cannot overwrite newer probe results.
- **UI modularization (`lib/panel_diagnostics.luau`):** Extracting the Error Log, telemetry strip, and probe card out of `panel.luau` (783 lines) keeps `panel.luau` concise and mirrors the existing `lib/panel_rows.luau` boundary.

## Dependency Graph

```text
Task 1: lib/api.luau (resolveTokenWithSource) + lib/error_log.luau (sanitizeEndpoint, [Diagnostics]/[Probe] formatting) + unit tests
    │
    ▼
Task 2: tests/helpers/run-noctalia-lua.mjs (nowMs shim) + service.luau (diagnostics, latencies, test_connection probe) + service tests
    │
    ▼
Checkpoint 1: Diagnostics Capture & 4-Step Probe Verified
    │
    ▼
Task 3: lib/panel_diagnostics.luau (Error Log + telemetry + probe card) + panel.luau (delegation, Test button, diagnostics copy) + panel tests
    │
    ▼
Task 4: Update AGENTS.md, README.md, and mark spec/SPEC-diagnostics-probe.md implemented
    │
    ▼
Checkpoint 2: Feature Complete & Ready for Review
```

## Task List

### Phase 1: Foundation & Service Telemetry/Probe
- [x] Task 1: Add `resolveTokenWithSource` to `lib/api.luau` and `sanitizeEndpoint` + `[Diagnostics]`/`[Probe]` clipboard formatting to `lib/error_log.luau` (`tasks/todo.md`)
- [x] Task 2: Add `noctalia.nowMs()` test shim and implement `snapshot.diagnostics`, poll/mutation latency tracking, and 4-step `test_connection` probe in `service.luau` (`tasks/todo.md`)

### Checkpoint 1: Diagnostics Capture & 4-Step Probe Verified
- [x] `node --test` passes all existing + new unit, security, and service behavioral tests
- [x] `noctalia plugins lint .` exits 0 with 0 warnings

### Phase 2: Panel Diagnostics UI & Docs
- [x] Task 3: Extract `lib/panel_diagnostics.luau` (Error Log view, poll/mutation telemetry strip, probe result card) and wire **Test** + diagnostics **Copy** in `panel.luau` (`tasks/todo.md`)
- [x] Task 4: Update `AGENTS.md`, `README.md`, and `spec/SPEC-diagnostics-probe.md` status (`tasks/todo.md`)

### Checkpoint 2: Feature Complete & Ready for Review
- [x] All acceptance criteria in `spec/SPEC-diagnostics-probe.md` are satisfied
- [x] `node --test` and `noctalia plugins lint .` pass with 0 errors and 0 warnings
- [x] `widget.luau` and `desktop_widget.luau` remain untouched; ready for human review

## Parallelization Opportunities

- **Must be sequential:** Task 1 → Task 2 → Task 3 (panel UI and clipboard bundle depend on the `snapshot.diagnostics` schema and `ErrorLog` helpers).
- **Runs last:** Task 4 (docs & spec sync) after implementation and tests are green.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| `api_url` contains embedded credentials (`http://user:pass@127.0.0.1:3876/foo?bar=1`) and leaks into `snapshot.diagnostics` or clipboard | High | Implement `ErrorLog.sanitizeEndpoint(rawUrl)` stripping userinfo, path, query, and fragment to `scheme://host[:port]` only, and test explicitly with credentials in URL |
| Overlapping `test_connection` clicks or `onConfigChanged` cause stale probe callbacks to overwrite fresh probe state | Med | Gate all probe async callbacks on `myProbeGen == state.probeGeneration` and increment `probeGeneration` on every new probe and in `onConfigChanged` |
| `panel.luau` grows past ~850+ lines if new telemetry + probe UI is bolted inline | Med | Extract Error Log + telemetry + probe UI into `lib/panel_diagnostics.luau`, shrinking `panel.luau` instead of growing it |
| `snapshot.diagnostics.probe.steps` in untrusted `snapshot_json` has >4 entries or huge strings | Low | Bound step rendering/formatting to at most 8 steps and sanitize every label/detail with `TimeUtil.sanitizeSingleLineText` / `ErrorLog.redactSecrets` |

## Open Questions

- None — ready for human review and approval before starting Task 1.
