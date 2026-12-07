import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { runNoctaliaLua } from "./helpers/run-noctalia-lua.mjs";

const NOCTALIA_DIR = path.resolve(process.cwd());
const MANIFEST_PATH = path.join(NOCTALIA_DIR, "plugin.toml");

test("Desktop Sticky Note (Contract): plugin.toml declares [[desktop_widget]] and desktop_widget.luau is passive, theme-native, and HTTP-free", () => {
  const manifest = fs.readFileSync(MANIFEST_PATH, "utf8");
  assert.match(manifest, /^\[\[desktop_widget\]\]/m, "plugin.toml must declare a [[desktop_widget]] entry");
  assert.match(
    manifest,
    /\[\[desktop_widget\]\][\s\S]*?id\s*=\s*"sticky_note"[\s\S]*?entry\s*=\s*"desktop_widget\.luau"/,
    "plugin.toml [[desktop_widget]] must declare id = sticky_note and entry = desktop_widget.luau"
  );

  const desktopSrc = fs.readFileSync(path.join(NOCTALIA_DIR, "desktop_widget.luau"), "utf8");
  assert.match(desktopSrc, /^--!nonstrict/m, "desktop_widget.luau must start with --!nonstrict");
  assert.doesNotMatch(desktopSrc, /#[0-9a-fA-F]{6}\b/, "desktop_widget.luau must not hardcode hex colors");
  assert.doesNotMatch(desktopSrc, /\bnoctalia\.http\b/, "desktop_widget.luau must not call noctalia.http directly");
  assert.doesNotMatch(desktopSrc, /\bui\.(?:button|input)\s*\(/, "desktop_widget.luau must remain read-only (no ui.button/ui.input)");
  assert.doesNotMatch(desktopSrc, /\bonClick\s*=/, "desktop_widget.luau must remain passive (no onClick handlers)");
});

test("Desktop Sticky Note (Behavior): renders all states, syncs background updates, deduplicates active task, caps at 8 + overflow, and ticks live clock & logged total", () => {
  runNoctaliaLua(`
    local function collectText(node, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if type(node.props) == "table" and type(node.props.text) == "string" then
        table.insert(out, node.props.text)
      end
      for _, child in ipairs(node.children or {}) do
        collectText(child, out)
      end
      return out
    end

    local function findByKey(node, key)
      if type(node) ~= "table" then return nil end
      if type(node.props) == "table" and node.props.key == key then return node end
      for _, child in ipairs(node.children or {}) do
        local found = findByKey(child, key)
        if found then return found end
      end
      return nil
    end

    local function hasText(tree, needle)
      for _, t in ipairs(collectText(tree)) do
        if t:find(needle, 1, true) then return true end
      end
      return false
    end

    -- Load desktop_widget.luau with no snapshot yet -> connecting state
    dofile(arg[1] .. "/desktop_widget.luau")
    assert(_test_host.desktopWidget.lastTree ~= nil, "initial render must produce a tree")
    assert(_test_host.desktopWidget.wantsSecondTicks == false, "connecting state must not request second ticks")
    assert(hasText(_test_host.desktopWidget.lastTree, "Today"), "header must show Today")
    assert(hasText(_test_host.desktopWidget.lastTree, "Connecting"), "connecting state must show connecting text")

    -- Background snapshot: offline with control chars in error
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = false,
      lastError = "Connection refused\\n\\t127.0.0.1:3876",
      polledAtMs = os.time() * 1000,
      today = { queued = {}, queuedCount = 0, loggedTotalMs = 0 },
    }))
    assert(_test_host.desktopWidget.wantsSecondTicks == false, "offline state must not request second ticks")
    assert(hasText(_test_host.desktopWidget.lastTree, "offline"), "offline state must show offline message")
    assert(hasText(_test_host.desktopWidget.lastTree, "Connection refused 127.0.0.1:3876"), "offline error must be sanitized single-line")

    -- Malformed or oversized (>512KB) snapshot_json must be ignored without losing prior state
    local beforeBadJsonCount = _test_host.desktopWidget.renderCount
    noctalia.state.set("snapshot_json", "{not valid json")
    noctalia.state.set("snapshot_json", string.rep(" ", 600000))
    assert(_test_host.desktopWidget.renderCount == beforeBadJsonCount, "malformed/oversized JSON must not re-render")
    assert(hasText(_test_host.desktopWidget.lastTree, "offline"), "malformed/oversized JSON must preserve last valid state")

    -- Background snapshot: connected, empty day
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      activeTask = nil,
      today = { queued = {}, queuedCount = 0, loggedTotalMs = 0 },
    }))
    assert(_test_host.desktopWidget.wantsSecondTicks == false, "empty state must not request second ticks")
    assert(hasText(_test_host.desktopWidget.lastTree, "All clear for today"), "empty day must show clear state")

    -- Background snapshot: idle with 10 queued tasks (1 overdue) -> cap at 8 + "+2 more"
    local tenTasks = {}
    for i = 1, 10 do
      table.insert(tenTasks, {
        id = "q" .. tostring(i),
        title = "Queued Task " .. tostring(i),
        isOverdue = (i == 2),
        isActive = false,
      })
    end
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      activeTask = nil,
      today = { queued = tenTasks, queuedCount = 10, loggedTotalMs = 5400000 },
    }))
    assert(_test_host.desktopWidget.wantsSecondTicks == false, "idle state must not request second ticks")
    assert(hasText(_test_host.desktopWidget.lastTree, "1h 30m"), "header must show Today logged total")
    assert(findByKey(_test_host.desktopWidget.lastTree, "row-q1") ~= nil, "first queued task must render")
    assert(findByKey(_test_host.desktopWidget.lastTree, "row-q8") ~= nil, "8th queued task must render")
    assert(findByKey(_test_host.desktopWidget.lastTree, "row-q9") == nil, "9th queued task must be capped")
    assert(hasText(_test_host.desktopWidget.lastTree, "OVERDUE"), "overdue task must show OVERDUE badge")
    assert(hasText(_test_host.desktopWidget.lastTree, "+2 more"), "overflow footer must show +2 more")

    -- Calling update() while idle must NOT needlessly re-render
    local idleRenderCount = _test_host.desktopWidget.renderCount
    update()
    assert(_test_host.desktopWidget.renderCount == idleRenderCount, "update() while idle must not re-render")

    -- Background snapshot: active task t1 (also present in today.queued) + queued t2
    local baseNowSec = os.time()
    local origTime = os.time
    local fakeNowSec = baseNowSec
    os.time = function(tbl)
      if tbl ~= nil then return origTime(tbl) end
      return fakeNowSec
    end

    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = baseNowSec * 1000,
      activeTask = { id = "t1", title = "Deep Work Focus", elapsedMs = 65000, timeEstimate = 1800000 },
      today = {
        queued = {
          { id = "t1", title = "Deep Work Focus", isActive = true, isOverdue = false },
          { id = "t2", title = "Write release notes", isActive = false, isOverdue = false },
        },
        queuedCount = 2,
        loggedTotalMs = 3600000,
      },
    }))
    assert(_test_host.desktopWidget.wantsSecondTicks == true, "active state must enable second ticks")
    assert(findByKey(_test_host.desktopWidget.lastTree, "active-callout") ~= nil, "active callout must render")
    assert(findByKey(_test_host.desktopWidget.lastTree, "header-status").props.text == "1h", "initial logged total must show 1h")
    assert(hasText(_test_host.desktopWidget.lastTree, "01:05"), "initial active clock must show 01:05")
    assert(findByKey(_test_host.desktopWidget.lastTree, "row-t1") == nil, "active task must not duplicate in queued rows")
    assert(findByKey(_test_host.desktopWidget.lastTree, "row-t2") ~= nil, "non-active queued task must render")

    -- Advance clock by 65 seconds and tick update() -> clock advances to 02:10 AND logged total advances to 1h 1m
    fakeNowSec = baseNowSec + 65
    local activeRenderCount = _test_host.desktopWidget.renderCount
    update()
    assert(_test_host.desktopWidget.renderCount == activeRenderCount + 1, "update() while active must re-render")
    assert(hasText(_test_host.desktopWidget.lastTree, "02:10"), "ticked active clock must show 02:10")
    assert(findByKey(_test_host.desktopWidget.lastTree, "header-status").props.text == "1h 1m", "ticked logged total must advance to 1h 1m")

    -- Background update stops timer and adds a new task t3 -> second ticks turn off & list updates immediately
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = fakeNowSec * 1000,
      activeTask = nil,
      today = {
        queued = {
          { id = "t2", title = "Write release notes", isActive = false, isOverdue = false },
          { id = "t3", title = "Ship sticky note", isActive = false, isOverdue = false },
        },
        queuedCount = 2,
        loggedTotalMs = 3670000,
      },
    }))
    os.time = origTime
    assert(_test_host.desktopWidget.wantsSecondTicks == false, "stopping timer must disable second ticks")
    assert(findByKey(_test_host.desktopWidget.lastTree, "active-callout") == nil, "active callout must disappear when stopped")
    assert(findByKey(_test_host.desktopWidget.lastTree, "row-t3") ~= nil, "background-added task t3 must appear immediately")
  `);
});

test("Desktop Sticky Note (Startup): renders immediately once when snapshot_json is already populated in noctalia.state", () => {
  runNoctaliaLua(`
    local function findByKey(node, key)
      if type(node) ~= "table" then return nil end
      if type(node.props) == "table" and node.props.key == key then return node end
      for _, child in ipairs(node.children or {}) do
        local found = findByKey(child, key)
        if found then return found end
      end
      return nil
    end

    -- Pre-populate state before loading desktop_widget.luau
    _test_host.stateStore.snapshot_json = noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      activeTask = { id = "pre1", title = "Already Running", elapsedMs = 120000, timeEstimate = 0 },
      today = {
        queued = {
          { id = "pre1", title = "Already Running", isActive = true },
          { title = "Missing Id Fallback", isActive = false },
        },
        queuedCount = 2,
        loggedTotalMs = 120000,
      },
    })

    dofile(arg[1] .. "/desktop_widget.luau")
    assert(_test_host.desktopWidget.renderCount == 1, "pre-populated startup must render exactly once")
    assert(_test_host.desktopWidget.wantsSecondTicks == true, "pre-populated active snapshot must enable second ticks")
    local root = _test_host.desktopWidget.lastTree
    assert(root.props.key == "sticky-note-card", "root must be sticky-note-card")
    assert(root.props.fill == "surface_container", "sticky-note-card fill must be semantic role surface_container")
    assert(root.props.border == "outline_variant", "sticky-note-card border must be semantic role outline_variant")
    assert(root.props.borderWidth == 1, "sticky-note-card must set borderWidth = 1")

    local callout = findByKey(root, "active-callout")
    assert(callout ~= nil, "active callout must render on startup")
    assert(callout.props.fill == "primary_container", "active-callout fill must be semantic role primary_container")
    for _, child in ipairs(callout.children or {}) do
      if child.kind == "glyph" or child.kind == "label" then
        assert(child.props.color == "on_primary_container", "active-callout foreground must use on_primary_container, got: " .. tostring(child.props.color))
      end
    end

    -- Walk entire rendered tree and verify zero frozen hex colors exist in any style prop
    local function assertNoHexColors(node)
      if type(node) ~= "table" then return end
      if type(node.props) == "table" then
        for _, propName in ipairs({ "color", "fill", "border", "track" }) do
          local v = node.props[propName]
          if v ~= nil then
            assert(type(v) == "string" and not v:match("^#"), "prop " .. propName .. " must be a semantic role name, got: " .. tostring(v))
          end
        end
      end
      for _, child in ipairs(node.children or {}) do
        assertNoHexColors(child)
      end
    end
    assertNoHexColors(root)

    assert(findByKey(root, "row-1") ~= nil, "missing item.id must fall back to row index key")
  `);
});
