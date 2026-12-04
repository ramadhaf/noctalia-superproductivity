# Implementation Plan: Error Log & Copy Button

Source spec: [spec/SPEC-error-log-copy.md](../spec/SPEC-error-log-copy.md)

## Overview

Add an in-memory rolling error log (last 25 entries, with consecutive duplicate collapsing and Bearer/token redaction) in `service.luau` backed by a new pure helper module `lib/error_log.luau`, and expose a compact, toggleable Error Log view with one-click **Copy** and **Clear** actions in `panel.luau` (including direct Copy and Log access on the disconnected screen) using Noctalia v5.6.0's native `noctalia.copyToClipboard(text, "text/plain")` (`plugin_api = 56`).

## Architecture Decisions

- **Bump `plugin_api` from `47` to `56` (`plugin.toml`):** Enables native `noctalia.copyToClipboard(text, "text/plain")` directly in `panel.luau` (verified on local `noctalia v5.6.0`), avoiding external clipboard binaries (`wl-copy`/`xclip`) and subprocess spawning.
- **Pure helper module (`lib/error_log.luau`):** Isolates ring-buffer capping (25 entries), consecutive duplicate collapsing (`count` + `lastTs`), O(N) plain-string secret redaction, and 16 KB-capped plain-text clipboard formatting so it is independently unit-testable and reusable by both `service.luau` and `panel.luau`.
- **Additive API error metadata (`lib/api.luau`):** Attach `method` and `endpoint` (path only, never full URL with credentials) to error tables returned by `request(...)`, preserving backward compatibility with existing `{ status, message }` callers.
- **Service owns log state, Panel owns view state:** `service.luau` records errors into `state.errorLog`, publishes `errorLog` in `snapshot_json`, and handles `action = "clear_error_log"` over `panel_cmd_json`. `panel.luau` owns `showErrorLog` and brief `"Copied"` feedback state (`copiedFeedbackUntil`), keeping `widget.luau` and `desktop_widget.luau` untouched.
- **Log survives successful polls:** A subsequent successful poll clears `state.lastError` (hiding the connected error strip) while preserving `state.errorLog` until the user clicks **Clear** or Noctalia restarts.

## Dependency Graph

```text
Task 1: lib/error_log.luau (ring buffer, dedup, redaction, clipboard formatter) + unit tests
    │
    ▼
Task 2: lib/api.luau (method/endpoint metadata) + service.luau (state.errorLog, snapshot, clear_error_log) + tests
    │
    ▼
Checkpoint 1: Core Error Capture & Redaction Verified
    │
    ▼
Task 3: plugin.toml (plugin_api = 56) + test host clipboard shim + panel.luau (Error Log UI, Copy & Clear) + tests
    │
    ▼
Task 4: Update AGENTS.md, README.md, and mark spec/SPEC-error-log-copy.md implemented
    │
    ▼
Checkpoint 2: Feature Complete & Ready for Review
```

## Task List

### Phase 1: Foundation & Service Capture
- [x] Task 1: Implement `lib/error_log.luau` (ring buffer, deduplication, secret redaction, clipboard formatter) and unit tests (`tasks/todo.md`)
- [x] Task 2: Enrich `lib/api.luau` errors with `method`/`endpoint` and integrate `state.errorLog` + `clear_error_log` in `service.luau` (`tasks/todo.md`)

### Checkpoint 1: Core Error Capture & Redaction Verified
- [x] `node --test` passes all existing + new `error_log` and `service` tests
- [x] `noctalia plugins lint .` exits 0 with 0 warnings

### Phase 2: Panel UI, Clipboard & Docs
- [x] Task 3: Bump `plugin_api = 56`, shim `noctalia.copyToClipboard` in test harness, and build Error Log + Copy/Clear UI in `panel.luau` (`tasks/todo.md`)
- [x] Task 4: Update `AGENTS.md`, `README.md`, and `spec/SPEC-error-log-copy.md` status (`tasks/todo.md`)

### Checkpoint 2: Feature Complete & Ready for Review
- [x] All acceptance criteria from `spec/SPEC-error-log-copy.md` met
- [x] `node --test` and `noctalia plugins lint .` pass with 0 errors and 0 warnings
- [x] `widget.luau` and `desktop_widget.luau` untouched; ready for human review

## Parallelization Opportunities

- **Must be sequential:** Task 1 → Task 2 → Task 3 (each layer depends on the module/snapshot contract from the previous task).
- **Safe to combine or run last:** Task 4 (documentation & spec status) runs once implementation and tests are green.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Active API token contains Lua pattern magic characters (`%`, `-`, `.`, `+`) causing broken or partial redaction | High | Use plain-string `string.find(s, token, init, true)` loop in `redactSecrets` (zero pattern interpretation) and test tokens containing magic characters |
| Offline polling floods all 25 log slots with identical unreachable errors, pushing out earlier root-cause errors | Med | Collapse consecutive identical `(source, method, endpoint, status, message)` entries by incrementing `count` and updating `lastTs` |
| `panel.luau` `"Copied"` feedback stays stuck when no active task timer is ticking | Low | Enable `panel.setWantsSecondTicks(true)` while `copiedFeedbackUntil > os.time()` (in addition to `UiShared.isActiveRunning(snapshot)`), and clear feedback on `onClose()` |
| Tabler glyph names (`alert-triangle`, `file-text`, `copy`, `trash`) or `copyToClipboard` behavior differ on live Noctalia | Low | Guard `noctalia.copyToClipboard` with a `type(...) == "function"` check, verify `noctalia plugins lint .`, and note live-verification check in `README.md` |

## Open Questions

- None — ready for human review and approval before starting Task 1.
