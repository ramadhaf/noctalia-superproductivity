# Tasks: Live Noctalia Theme Color Roles

Source plan: `tasks/plan.md`  
Source spec: `spec/SPEC-live-theme-color-roles.md`

## Task 1: Semantic Noctalia role palette in `lib/ui_shared.luau`
- [x] **RED:** Update `tests/noctalia-plugin.test.mjs` to assert `UiShared.themeColors()` returns all 12 semantic Noctalia v5 role names, returns a fresh table per call, works when `noctalia.getColor` returns `nil`, and asserts `progress-t1` `fill == "error"`. Confirm failure.
- [x] **GREEN:** Implement semantic role table in `lib/ui_shared.luau`. Confirm `node --test tests/noctalia-plugin.test.mjs` passes.
- [x] **REFACTOR:** Review `lib/ui_shared.luau` for clarity and re-run `node --test tests/noctalia-plugin.test.mjs`.

## Task 2: Desktop sticky note, panel error strip, and idle pill live-role polish
- [x] **RED:** Add behavioral assertions in `tests/desktop-sticky-note.test.mjs` (card `fill`/`border`/`borderWidth`, `active-callout` `on_primary_container`, zero hex strings in tree), `tests/idle-pill.test.mjs` (semantic role props, zero hex strings in tree), and `tests/noctalia-plugin.test.mjs` (`error-strip` `on_error_container`, zero hex strings in panel tree). Confirm failure.
- [x] **GREEN:** Update `desktop_widget.luau` (`borderWidth = 1`, `onPrimaryContainer` on `active-callout`) and `panel.luau` (`onErrorContainer` on `error-strip`). Confirm `node --test` passes.
- [x] **REFACTOR:** Verify clean style across touched UI files and re-run `node --test`.

## Task 3: Docs sync & spec closure
- [x] Update `AGENTS.md` and header comments in `desktop_widget.luau`, `idle_pill.luau`, `panel.luau`, `lib/ui_shared.luau`.
- [x] Mark `spec/SPEC-live-theme-color-roles.md` `Status: implemented` and run full `node --test && noctalia plugins lint .`.
