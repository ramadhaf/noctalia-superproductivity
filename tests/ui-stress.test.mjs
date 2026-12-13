import test from "node:test";
import assert from "node:assert/strict";
import { runNoctaliaLua } from "./helpers/run-noctalia-lua.mjs";

const TREE_AUDIT_LUA = `
local FLEX_CLIP_KINDS = { row = true, column = true, dragSource = true, dropZone = true }

local function hasControlChars(s)
  if type(s) ~= "string" then return false end
  for i = 1, #s do
    local b = string.byte(s, i)
    if b < 32 or b == 127 then
      return true
    end
  end
  return false
end

local function isFiniteNumber(n)
  return type(n) == "number" and n == n and n ~= math.huge and n ~= -math.huge
end

local function auditTree(node, surfaceName, path, issues)
  if type(node) ~= "table" then return end
  local kind = tostring(node.kind or "unknown")
  local props = type(node.props) == "table" and node.props or {}
  local keyTag = props.key and ("[" .. tostring(props.key) .. "]") or ""
  local curPath = path .. "/" .. kind .. keyTag

  -- 1. clip is only valid on Flex-backed containers (never ui.label, ui.scroll, etc.)
  if props.clip ~= nil and not FLEX_CLIP_KINDS[kind] then
    table.insert(issues, surfaceName .. ": invalid clip prop on " .. curPath)
  end

  -- 2. No hardcoded hex colors
  for _, colorProp in ipairs({ "color", "fill", "border", "track" }) do
    local v = props[colorProp]
    if v ~= nil and (type(v) ~= "string" or v:match("^#")) then
      table.insert(issues, surfaceName .. ": hex/non-semantic " .. colorProp .. "=" .. tostring(v) .. " at " .. curPath)
    end
  end

  -- 3. Finite numeric layout & progress bounds
  for _, numProp in ipairs({ "width", "height", "minWidth", "minHeight", "maxWidth", "maxLines", "fontSize", "gap", "padding", "paddingH", "paddingV", "radius", "borderWidth" }) do
    local v = props[numProp]
    if v ~= nil and (not isFiniteNumber(v) or v < 0) then
      table.insert(issues, surfaceName .. ": invalid " .. numProp .. "=" .. tostring(v) .. " at " .. curPath)
    end
  end
  if kind == "progress" then
    local p = props.progress
    if not isFiniteNumber(p) or p < 0 or p > 1 then
      table.insert(issues, surfaceName .. ": out-of-range progress=" .. tostring(p) .. " at " .. curPath)
    end
  end

  -- 4. Labels: no control chars, and long labels (> 45 bytes) must have bounded maxWidth + maxLines
  if kind == "label" then
    local txt = tostring(props.text or "")
    if hasControlChars(txt) then
      table.insert(issues, surfaceName .. ": control chars in label at " .. curPath)
    end
    if #txt > 45 then
      if not (type(props.maxWidth) == "number" and props.maxWidth > 0) then
        table.insert(issues, surfaceName .. ": unbounded long label (" .. tostring(#txt) .. "B) missing maxWidth at " .. curPath)
      end
      if not (type(props.maxLines) == "number" and props.maxLines >= 1) then
        table.insert(issues, surfaceName .. ": unbounded long label (" .. tostring(#txt) .. "B) missing maxLines at " .. curPath)
      end
    end
  end

  -- 5. Flex items with flexGrow=1 inside a horizontal row alongside siblings must have minWidth=0 & clip=true
  if kind == "row" and type(node.children) == "table" and #node.children > 1 then
    for _, ch in ipairs(node.children) do
      if type(ch) == "table" and (ch.kind == "row" or ch.kind == "column") then
        local cprops = type(ch.props) == "table" and ch.props or {}
        if cprops.flexGrow == 1 then
          local ckey = cprops.key and ("[" .. tostring(cprops.key) .. "]") or ""
          if cprops.minWidth ~= 0 then
            table.insert(issues, surfaceName .. ": flexGrow=1 container missing minWidth=0 at " .. curPath .. "/" .. ch.kind .. ckey)
          end
          if cprops.clip ~= true then
            table.insert(issues, surfaceName .. ": flexGrow=1 container missing clip=true at " .. curPath .. "/" .. ch.kind .. ckey)
          end
        end
      end
    end
  end

  for _, ch in ipairs(node.children or {}) do
    auditTree(ch, surfaceName, curPath, issues)
  end
end
`;

test("UI Stress (Scenario A & B): extreme titles, CJK/emoji/control chars, badge explosion, and diagnostics overflow audit", () => {
  runNoctaliaLua(`
    ${TREE_AUDIT_LUA}

    local longUrl = "https://example.com/" .. string.rep("unbreakableSegment", 25)
    local cjkEmoji = string.rep("🔥進捗確認🚀", 35) .. "\\n\\r\\tsecret"
    local manyTags = {}
    for i = 1, 20 do
      table.insert(manyTags, { id = "tag-" .. tostring(i), title = "ExtremelyLongTagTitleNumber" .. tostring(i) .. "\\n" })
    end

    local scheduledMs = os.time({ year = 2026, month = 12, day = 11, hour = 15, min = 45, sec = 0 }) * 1000
    local stressTask = {
      id = "stress-1",
      title = longUrl,
      isDone = false,
      isActive = false,
      isOverdue = true,
      dueWithTime = scheduledMs,
      timeSpent = 999999999,
      timeEstimate = 1000,
      subtasks = {
        { id = "sub-1", title = longUrl, isDone = false, isActive = false },
        { id = "sub-2", title = cjkEmoji, isDone = true, isActive = false },
      },
      subtaskTotal = 99,
      subtaskDone = 42,
      tags = manyTags,
      tagIds = { "tag-1", "tag-2", "tag-3", "tag-4", "tag-5" },
    }

    local errorEntries = {}
    for i = 1, 25 do
      table.insert(errorEntries, {
        id = i,
        ts = "2026-12-11T09:00:00Z",
        count = i,
        source = "poll_tasks_long_source_name",
        method = "GET",
        endpoint = "/api/v1/tasks/with/a/very/long/endpoint/path/" .. tostring(i),
        status = 503,
        message = "Upstream failure Bearer super-secret-token-xyz " .. string.rep("detail ", 30),
      })
    end

    local snap = {
      connected = true,
      todayDate = "2026-12-11",
      polledAtMs = os.time() * 1000 - 2000,
      lastError = "Error: Bearer leaked-tok-999 " .. string.rep("connection refused ", 12),
      activeTask = {
        id = "active-stress",
        title = cjkEmoji,
        elapsedMs = 7200000,
        timeEstimate = 1800000,
      },
      tags = manyTags,
      errorLog = errorEntries,
      diagnostics = {
        lastPollDurationMs = 1234,
        pollIntervalMs = 10000,
        rateLimitBackoffMs = 30000,
        tokenSource = "config_file_token_source_long",
        lastMutationAction = "quick_add_very_long_action_name",
        lastMutationDurationMs = 456,
        probe = {
          running = false,
          ok = false,
          ranAt = "2026-12-11 09:10:00",
          steps = {
            { id = "health", label = "Health Check", ok = true, ms = 12, detail = "HTTP 200 OK " .. string.rep("info ", 25) },
            { id = "auth", label = "Auth Token", ok = false, ms = 99, detail = "401 Unauthorized Bearer secret-probe-123 " .. string.rep("err ", 25) },
          },
        },
      },
      today = {
        targetDate = "2026-12-11",
        loggedTotalMs = 7200000,
        remainingMs = 3600000,
        queued = { stressTask },
        done = {
          {
            id = "done-1",
            title = cjkEmoji,
            isDone = true,
            timeSpent = 600000,
            timeEstimate = 1200000,
            tags = manyTags,
          },
        },
        availableTags = manyTags,
      },
      yesterday = { targetDate = "2026-12-10", queued = {}, done = {}, availableTags = {} },
    }

    _test_host.stateStore.snapshot_json = noctalia.json.encode(snap)
    require("./panel.luau")
    onOpen({})

    local issues = {}
    -- 1. Connected cockpit view
    auditTree(_test_host.panel.lastTree, "panel-connected", "", issues)

    -- 2. Expanded task drawer view
    local function findByKey(node, key)
      if type(node) ~= "table" then return nil end
      if type(node.props) == "table" and node.props.key == key then return node end
      for _, c in ipairs(node.children or {}) do
        local hit = findByKey(c, key)
        if hit then return hit end
      end
      return nil
    end
    local toggle = findByKey(_test_host.panel.lastTree, "row-toggle-stress-1")
    assert(toggle ~= nil and type(toggle.props.onClick) == "function", "expected row-toggle-stress-1")
    toggle.props.onClick()
    auditTree(_test_host.panel.lastTree, "panel-expanded", "", issues)

    -- 3. Diagnostics / Error Log view
    onToggleErrorLog()
    auditTree(_test_host.panel.lastTree, "panel-diagnostics", "", issues)
    onCloseErrorLog()

    -- 4. Offline view with probe card
    snap.connected = false
    _test_host.stateStore.snapshot_json = noctalia.json.encode(snap)
    for _, cb in ipairs(_test_host.watchers.snapshot_json or {}) do
      cb(_test_host.stateStore.snapshot_json)
    end
    auditTree(_test_host.panel.lastTree, "panel-offline", "", issues)

    assert(#issues == 0, "Panel stress audit found " .. tostring(#issues) .. " issue(s):\\n  - " .. table.concat(issues, "\\n  - "))
  `);
});

test("UI Stress (Scenario C & E): 200 tasks + 50 subtasks + 60 live ticks + rapid state churn performance & stability", () => {
  runNoctaliaLua(`
    local queued = {}
    local done = {}
    for i = 1, 200 do
      local subs = {}
      if i == 1 then
        for s = 1, 50 do
          table.insert(subs, { id = "s-" .. tostring(s), title = "Subtask " .. tostring(s) .. " " .. string.rep("x", 60), isDone = (s % 2 == 0) })
        end
      end
      table.insert(queued, {
        id = "q-" .. tostring(i),
        title = "Queued Task #" .. tostring(i) .. " — " .. string.rep("word ", 15),
        isDone = false,
        isActive = (i == 1),
        isOverdue = (i % 5 == 0),
        timeSpent = i * 60000,
        timeEstimate = 3600000,
        subtasks = subs,
        subtaskTotal = #subs,
        subtaskDone = (i == 1) and 25 or 0,
        tags = { { id = "t1", title = "Work" }, { id = "t2", title = "Urgent" } },
      })
    end
    for i = 1, 100 do
      table.insert(done, {
        id = "d-" .. tostring(i),
        title = "Completed Task #" .. tostring(i),
        isDone = true,
        timeSpent = 900000,
        timeEstimate = 900000,
      })
    end

    _test_host.stateStore.snapshot_json = noctalia.json.encode({
      connected = true,
      todayDate = "2026-12-11",
      polledAtMs = os.time() * 1000,
      activeTask = { id = "q-1", title = queued[1].title, elapsedMs = 60000, timeEstimate = 3600000 },
      tags = { { id = "t1", title = "Work" }, { id = "t2", title = "Urgent" } },
      today = {
        targetDate = "2026-12-11",
        loggedTotalMs = 3600000,
        remainingMs = 7200000,
        queued = queued,
        done = done,
        availableTags = { { id = "t1", title = "Work" }, { id = "t2", title = "Urgent" } },
      },
      yesterday = { targetDate = "2026-12-10", queued = {}, done = done, availableTags = {} },
    })

    local t0 = os.clock()
    require("./panel.luau")
    onOpen({})
    for _ = 1, 60 do
      update()
    end
    onSelectDone()
    onSelectYesterday()
    onSelectToday()
    onSelectQueued()
    for _ = 1, 5 do
      onCycleSortMode()
    end
    onQuickAddChanged("Ship stress test ~45m @16:00 #work")
    onSelectYesterday()
    onSelectToday()
    local elapsedMs = (os.clock() - t0) * 1000
    assert(_test_host.panel.lastTree ~= nil, "panel must still render after stress burst")
    assert(elapsedMs < 1500, "200-task + 60-tick stress burst took too long: " .. tostring(elapsedMs) .. "ms")
  `);
});

test("UI Stress (Scenario D): hostile/corrupted/boundary values and >512KB snapshot cap never crash UI", () => {
  runNoctaliaLua(`
    local hostileSnap = {
      connected = true,
      todayDate = "",
      lastError = 12345,
      activeTask = {
        id = "bad-1",
        title = nil,
        elapsedMs = -999999,
        timeEstimate = -500,
      },
      today = {
        queued = {
          { id = "b1", title = nil, timeSpent = -10, timeEstimate = -20, dueWithTime = -5, subtaskTotal = -3, subtaskDone = -1, tags = "not-a-table" },
          { id = "b2", title = "", timeSpent = 1e20, timeEstimate = 0, progress = 999, isOverdue = true },
        },
        done = {},
        availableTags = { { id = "x", title = nil } },
      },
      yesterday = nil,
    }

    _test_host.stateStore.snapshot_json = noctalia.json.encode(hostileSnap)
    require("./panel.luau")
    onOpen({})
    assert(_test_host.panel.lastTree ~= nil, "panel must survive hostile snapshot")

    -- Oversized >512KB snapshot must be rejected safely without crashing
    local huge = string.rep("a", 530 * 1024)
    for _, cb in ipairs(_test_host.watchers.snapshot_json or {}) do
      cb(huge)
    end
    assert(_test_host.panel.lastTree ~= nil, "panel must survive >512KB snapshot")
  `);
});

test("UI Stress (Scenario F): Desktop Sticky Note (280px) & Dynamic Island Pill (420x48) overflow & safety audit", () => {
  runNoctaliaLua(`
    ${TREE_AUDIT_LUA}
    local issues = {}

    local longTitle = "https://example.com/" .. string.rep("LongUnbreakableTitle", 10) .. "\\n\\t"
    local snap = {
      connected = true,
      todayDate = "2026-12-11",
      polledAtMs = os.time() * 1000,
      lastError = "Error: " .. string.rep("very long offline error message ", 8),
      activeTask = { id = "a1", title = longTitle, elapsedMs = 1200000, timeEstimate = 600000 },
      pillAlert = {
        id = "p1",
        title = "Bearer secret-pill-tok " .. longTitle,
        scheduledTime = "14:30",
        moreCount = 99,
      },
      today = {
        loggedTotalMs = 1200000,
        remainingMs = 3600000,
        queuedCount = 12,
        doneCount = 3,
        queued = {
          { id = "q1", title = longTitle, isOverdue = true, timeEstimate = 3600000 },
          { id = "q2", title = string.rep("WWWW", 20), isOverdue = false, timeEstimate = 7200000 },
        },
      },
    }

    _test_host.stateStore.snapshot_json = noctalia.json.encode(snap)
    require("./desktop_widget.luau")
    auditTree(_test_host.desktopWidget.lastTree, "desktop-connected", "", issues)

    -- Also test desktop widget offline with long error
    snap.connected = false
    _test_host.stateStore.snapshot_json = noctalia.json.encode(snap)
    for _, cb in ipairs(_test_host.watchers.snapshot_json or {}) do
      cb(_test_host.stateStore.snapshot_json)
    end
    auditTree(_test_host.desktopWidget.lastTree, "desktop-offline", "", issues)

    -- Test idle pill
    snap.connected = true
    _test_host.stateStore.snapshot_json = noctalia.json.encode(snap)
    require("./idle_pill.luau")
    auditTree(_test_host.layer.lastTree, "idle-pill", "", issues)

    assert(#issues == 0, "Desktop/Pill stress audit found " .. tostring(#issues) .. " issue(s):\\n  - " .. table.concat(issues, "\\n  - "))
  `);
});
