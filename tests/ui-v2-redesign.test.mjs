import test from "node:test";
import assert from "node:assert/strict";
import { runNoctaliaLua } from "./helpers/run-noctalia-lua.mjs";

test("UI v2 Task 1 (UiShared & PanelRows): onPrimary role, exported buildTaskDrawer, left-side Done circle, tonal cards, and status pills", () => {
  runNoctaliaLua(`
    local UiShared = require("./lib/ui_shared.luau")
    local PanelRows = require("./lib/panel_rows.luau")

    local colors = UiShared.themeColors()
    assert(colors.onPrimary == "on_primary", "themeColors.onPrimary must be 'on_primary', got: " .. tostring(colors.onPrimary))
    assert(type(PanelRows.buildTaskDrawer) == "function", "PanelRows.buildTaskDrawer must be exported")

    local function findByKey(node, key)
      if type(node) ~= "table" then return nil end
      if type(node.props) == "table" and node.props.key == key then return node end
      for _, c in ipairs(node.children or {}) do
        local hit = findByKey(c, key)
        if hit then return hit end
      end
      return nil
    end

    local function assertNoHexColors(node)
      if type(node) ~= "table" then return end
      if type(node.props) == "table" then
        for _, propName in ipairs({ "color", "fill", "border", "track" }) do
          local v = node.props[propName]
          if v ~= nil then
            assert(type(v) == "string" and not v:match("^#"), "prop " .. propName .. " must not be hex: " .. tostring(v))
          end
        end
      end
      for _, c in ipairs(node.children or {}) do
        assertNoHexColors(c)
      end
    end

    local scheduledEpochMs = os.time({ year = 2026, month = 12, day = 9, hour = 14, min = 30, sec = 0 }) * 1000
    local sent = {}
    local rowCtx = {
      expandedTaskId = nil,
      pendingDeleteTaskId = nil,
      sendCommand = function(p) table.insert(sent, p) end,
      onToggleExpand = function() end,
      onDefer = function() end,
      onDeleteClick = function() end,
    }

    -- 1. Resting normal task: tonal borderless card (borderWidth == 0, radius == 10), left done-t1 before row-toggle-t1, scheduled pill
    local normalItem = {
      id = "t1",
      title = "Normal scheduled task",
      isDone = false,
      isActive = false,
      isOverdue = false,
      dueWithTime = scheduledEpochMs,
      timeSpent = 0,
      timeEstimate = 1800000,
      subtasks = { { id = "s1", title = "Sub A", isDone = true } },
      subtaskTotal = 1,
      subtaskDone = 1,
      tags = { { id = "w1", title = "Work" } },
    }
    local card1 = PanelRows.buildTaskRow(normalItem, 0, colors, "2026-12-10", rowCtx)
    assert(card1.props.radius == 10, "v2 task card must have radius = 10, got: " .. tostring(card1.props.radius))
    assert((card1.props.borderWidth or 0) == 0, "resting unexpanded non-overdue card must have borderWidth = 0")
    assertNoHexColors(card1)

    local headerRow = card1.children[1]
    local leftCluster = headerRow.children[1]
    assert(leftCluster.children[1].props.key == "done-t1", "done-t1 must be on the left before row-toggle-t1")
    assert(leftCluster.children[1].props.glyph == "circle", "incomplete task left button must use 'circle' glyph")
    assert(leftCluster.children[2].props.key == "row-toggle-t1", "row-toggle-t1 must follow done-t1")

    local rightCluster = headerRow.children[2]
    local hasTrackRight = false
    for _, ch in ipairs(rightCluster.children or {}) do
      if ch.props and ch.props.key == "track-t1" then hasTrackRight = true end
    end
    assert(hasTrackRight, "track-t1 must be on the right cluster")

    local schedPill = findByKey(card1, "scheduled-pill-t1")
    assert(schedPill ~= nil and schedPill.props.fill == "primary_container", "scheduled pill must use primary_container")
    local schedText = ""
    local hasBell = false
    for _, ch in ipairs(schedPill.children or {}) do
      if ch.kind == "glyph" and ch.props.name == "bell" then hasBell = true end
      if ch.kind == "label" then schedText = ch.props.text end
    end
    assert(hasBell and schedText == "@14:30", "scheduled pill must show bell glyph and @14:30, got: " .. schedText)

    local subPill = findByKey(card1, "subcount-pill-t1")
    assert(subPill ~= nil and subPill.props.fill == "surface_container_high", "subcount pill must use surface_container_high")

    -- 2. Overdue task gets borderWidth = 1 (error) and overdue-pill-t2 (error_container / on_error_container)
    local overdueItem = {
      id = "t2",
      title = "Late task",
      isDone = false,
      isActive = false,
      isOverdue = true,
      timeSpent = 0,
      timeEstimate = 0,
      subtasks = {},
      subtaskTotal = 0,
      subtaskDone = 0,
      tags = {},
    }
    local card2 = PanelRows.buildTaskRow(overdueItem, 0, colors, "2026-12-10", rowCtx)
    assert(card2.props.borderWidth == 1 and card2.props.border == "error", "overdue card must highlight border with error")
    local ovPill = findByKey(card2, "overdue-pill-t2")
    assert(ovPill ~= nil and ovPill.props.fill == "error_container", "overdue pill must use error_container")
    local ovLabel = findByKey(ovPill, "overdue-t2")
    assert(ovLabel ~= nil and ovLabel.props.color == "on_error_container", "overdue label must use on_error_container")

    -- 3. Standalone buildTaskDrawer renders drawer with subtask, defer, and two-click delete
    local drawer = PanelRows.buildTaskDrawer(normalItem, colors, "2026-12-10", rowCtx)
    assert(drawer.props.key == "drawer-t1", "buildTaskDrawer must return drawer-t1")
    assert(findByKey(drawer, "subtask-s1") ~= nil, "drawer must render subtask-s1")
    assert(findByKey(drawer, "defer-t1") ~= nil, "drawer must render defer-t1")
    assert(findByKey(drawer, "delete-t1") ~= nil, "drawer must render delete-t1")
  `);
});

test("UI v2 Task 2 (Panel Cockpit): segmented header/status, expandable Focus Hero with deduplication, Day Pace card, and Quick-Add composer", () => {
  runNoctaliaLua(`
    local function findByKey(node, key)
      if type(node) ~= "table" then return nil end
      if type(node.props) == "table" and node.props.key == key then return node end
      for _, c in ipairs(node.children or {}) do
        local hit = findByKey(c, key)
        if hit then return hit end
      end
      return nil
    end

    local function collectText(node, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if type(node.props) == "table" and type(node.props.text) == "string" then
        table.insert(out, node.props.text)
      end
      for _, c in ipairs(node.children or {}) do
        collectText(c, out)
      end
      return out
    end

    local function assertNoHexColors(node)
      if type(node) ~= "table" then return end
      if type(node.props) == "table" then
        for _, propName in ipairs({ "color", "fill", "border", "track" }) do
          local v = node.props[propName]
          if v ~= nil then
            assert(type(v) == "string" and not v:match("^#"), "panel prop " .. propName .. " must not be hex: " .. tostring(v))
          end
        end
      end
      for _, c in ipairs(node.children or {}) do
        assertNoHexColors(c)
      end
    end

    assert(loadfile(arg[1] .. "/panel.luau"))()
    onOpen(nil)

    -- 1. Active state: Focus Hero is expandable in place, deduplicates active task from queue, and dispatches Done/Stop
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      todayDate = "2026-12-09",
      quickAddSuccessSeq = 0,
      activeTask = { id = "t1", title = "Deep Focus Work", elapsedMs = 900000, timeEstimate = 1800000 },
      tags = { { id = "w1", title = "Work" } },
      today = {
        queued = {
          {
            id = "t1",
            title = "Deep Focus Work",
            isDone = false,
            isActive = true,
            timeSpent = 900000,
            timeEstimate = 1800000,
            progress = 0.5,
            tags = { { id = "w1", title = "Work" } },
            tagIds = { "w1" },
            subtasks = {
              { id = "s1", title = "Active sub 1", isDone = false, isActive = false },
            },
            subtaskTotal = 1,
            subtaskDone = 0,
          },
          {
            id = "t2",
            title = "Queued next item",
            isDone = false,
            isActive = false,
            timeSpent = 0,
            timeEstimate = 600000,
            progress = 0,
            tags = {},
            tagIds = {},
            subtasks = {},
            subtaskTotal = 0,
            subtaskDone = 0,
          },
        },
        done = { { id = "d1", title = "Finished item", isDone = true } },
        queuedCount = 2,
        doneCount = 1,
        loggedTotalMs = 900000,
        remainingMs = 1500000,
        availableTags = { { id = "w1", title = "Work", count = 1 } },
      },
      yesterday = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0, availableTags = {} },
    }))

    local tree = _test_host.panel.lastTree
    assertNoHexColors(tree)

    local daySeg = findByKey(tree, "day-segmented")
    assert(daySeg ~= nil and daySeg.props.fill == "surface_container_high" and daySeg.props.radius == 10, "expected segmented day pill bar")
    local statusSeg = findByKey(tree, "status-segmented")
    assert(statusSeg ~= nil and statusSeg.props.fill == "surface_container_high" and statusSeg.props.radius == 10, "expected segmented status pill bar")
    local composer = findByKey(tree, "quick-add-composer")
    assert(composer ~= nil and composer.props.fill == "surface_container_high" and composer.props.radius == 10, "expected unified quick-add-composer")

    local hero = findByKey(tree, "active-focus-banner")
    assert(hero ~= nil and hero.props.radius == 12, "expected Focus Hero radius = 12")
    local focusBadge = findByKey(hero, "focus-badge")
    assert(focusBadge ~= nil and focusBadge.props.fill == "primary", "expected Focus pill badge with primary fill")
    assert(findByKey(hero, "focus-progress").props.height == 5, "expected Focus Hero progress bar height = 5")

    -- Active task must be deduplicated from the queued list below while t2 stays visible
    assert(findByKey(tree, "task-t1") == nil, "active task t1 must be deduplicated from queued list")
    assert(findByKey(tree, "task-t2") ~= nil, "non-active task t2 must remain in queued list")

    -- Clicking focus-hero-toggle expands drawer-t1 INSIDE active-focus-banner
    local heroToggle = findByKey(hero, "focus-hero-toggle")
    assert(heroToggle ~= nil and type(heroToggle.props.onClick) == "function", "Focus Hero must expose clickable focus-hero-toggle")
    heroToggle.props.onClick()
    local heroExpanded = findByKey(_test_host.panel.lastTree, "active-focus-banner")
    assert(findByKey(heroExpanded, "drawer-t1") ~= nil, "clicking focus-hero-toggle must expand drawer-t1 inside active-focus-banner")
    assert(findByKey(heroExpanded, "subtask-s1") ~= nil, "expanded Focus Hero drawer must show active task subtasks")
    assert(findByKey(heroExpanded, "defer-t1") ~= nil, "expanded Focus Hero drawer must show Defer -> Tomorrow")
    assert(findByKey(heroExpanded, "delete-t1") ~= nil, "expanded Focus Hero drawer must show Delete")

    -- Clicking focus-done dispatches set_done for active task
    local focusDone = findByKey(heroExpanded, "focus-done")
    assert(focusDone ~= nil and type(focusDone.props.onClick) == "function", "expected focus-done button on Focus Hero")
    focusDone.props.onClick()
    local doneCmd = noctalia.json.decode(_test_host.stateStore.panel_cmd_json)
    assert(doneCmd.action == "set_done" and doneCmd.taskId == "t1" and doneCmd.isDone == true, "focus-done must dispatch set_done for t1")

    -- 2. Idle state (no activeTask) renders Day Pace Summary Card instead of Focus Hero
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      todayDate = "2026-12-09",
      quickAddSuccessSeq = 0,
      activeTask = nil,
      tags = {},
      today = {
        queued = { { id = "t2", title = "Queued next item", isDone = false, isActive = false, tags = {}, tagIds = {}, subtasks = {} } },
        done = { { id = "d1", title = "Finished item", isDone = true } },
        queuedCount = 1,
        doneCount = 1,
        loggedTotalMs = 1800000,
        remainingMs = 600000,
        availableTags = {},
      },
      yesterday = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0, availableTags = {} },
    }))

    local idleTree = _test_host.panel.lastTree
    assert(findByKey(idleTree, "active-focus-banner") == nil, "idle state must hide active-focus-banner")
    local paceCard = findByKey(idleTree, "day-pace-card")
    assert(paceCard ~= nil, "idle state must render day-pace-card")
    assert(findByKey(paceCard, "day-pace-progress") ~= nil, "day-pace-card must render day-pace-progress")
    local paceText = table.concat(collectText(paceCard), " | ")
    assert(paceText:find("1/2 done", 1, true) ~= nil, "day-pace-card must show 1/2 done, got: " .. paceText)
    assertNoHexColors(idleTree)
  `);
});

test("UI v2 Task 3 (PanelDiagnostics): 2x2 telemetry metric tiles and PASS/FAIL probe pill badges", () => {
  runNoctaliaLua(`
    local PanelDiagnostics = require("./lib/panel_diagnostics.luau")
    local UiShared = require("./lib/ui_shared.luau")
    local colors = UiShared.themeColors()

    local function findByKey(node, key)
      if type(node) ~= "table" then return nil end
      if type(node.props) == "table" and node.props.key == key then return node end
      for _, c in ipairs(node.children or {}) do
        local hit = findByKey(c, key)
        if hit then return hit end
      end
      return nil
    end

    local function collectText(node, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if type(node.props) == "table" and type(node.props.text) == "string" then
        table.insert(out, node.props.text)
      end
      for _, c in ipairs(node.children or {}) do
        collectText(c, out)
      end
      return out
    end

    local function assertNoHexColors(node)
      if type(node) ~= "table" then return end
      if type(node.props) == "table" then
        for _, propName in ipairs({ "color", "fill", "border", "track" }) do
          local v = node.props[propName]
          if v ~= nil then
            assert(type(v) == "string" and not v:match("^#"), "diagnostics prop " .. propName .. " must not be hex: " .. tostring(v))
          end
        end
      end
      for _, c in ipairs(node.children or {}) do
        assertNoHexColors(c)
      end
    end

    local snap = {
      polledAtMs = os.time() * 1000 - 3000,
      diagnostics = {
        tokenSource = "file",
        pollIntervalMs = 4000,
        rateLimitBackoffMs = 10000,
        lastPollDurationMs = 42,
        lastMutationAction = "quick_add",
        lastMutationDurationMs = 35,
        probe = {
          running = false,
          ranAt = "2026-12-09 09:30:00",
          ok = false,
          steps = {
            { id = "url", label = "API URL", ok = true, ms = 1, detail = "http://127.0.0.1:3876" },
            { id = "health", label = "GET /health", ok = false, ms = 12, detail = "Connection refused" },
          },
        },
      },
    }

    local view = PanelDiagnostics.buildErrorLogView(snap, {}, colors, "Copy")
    assertNoHexColors(view)

    local grid = findByKey(view, "diagnostics-telemetry-grid")
    assert(grid ~= nil and grid.kind == "column" and #grid.children == 2, "telemetry must render 2x2 grid")
    for _, keyName in ipairs({ "telemetry-tile-poll", "telemetry-tile-interval", "telemetry-tile-token", "telemetry-tile-action" }) do
      local tile = findByKey(grid, keyName)
      assert(tile ~= nil and tile.props.fill == "surface_container", "expected surface_container tile " .. keyName)
    end
    local gridText = table.concat(collectText(grid), " | ")
    assert(gridText:find("42ms", 1, true) ~= nil)
    assert(gridText:find("Interval: 4s", 1, true) ~= nil)
    assert(gridText:find("Backoff: 10s", 1, true) ~= nil)
    assert(gridText:find("Token: file", 1, true) ~= nil)
    assert(gridText:find("quick_add (35ms)", 1, true) ~= nil)

    local probeCard = findByKey(view, "connection-probe-card")
    assert(probeCard ~= nil and probeCard.props.radius == 10 and probeCard.props.borderWidth == 1, "probe card must have radius = 10 and borderWidth = 1")
    local passBadge = findByKey(probeCard, "probe-badge-url")
    assert(passBadge ~= nil and passBadge.props.fill == "primary_container", "PASS badge must use primary_container")
    local failBadge = findByKey(probeCard, "probe-badge-health")
    assert(failBadge ~= nil and failBadge.props.fill == "error_container", "FAIL badge must use error_container")
  `);
});

test("UI v2 Task 4 (Desktop Sticky Note): completion pill, daily progress bar, 2-line active callout, and remaining footer", () => {
  runNoctaliaLua(`
    local function findByKey(node, key)
      if type(node) ~= "table" then return nil end
      if type(node.props) == "table" and node.props.key == key then return node end
      for _, c in ipairs(node.children or {}) do
        local hit = findByKey(c, key)
        if hit then return hit end
      end
      return nil
    end

    local function collectText(node, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if type(node.props) == "table" and type(node.props.text) == "string" then
        table.insert(out, node.props.text)
      end
      for _, c in ipairs(node.children or {}) do
        collectText(c, out)
      end
      return out
    end

    local function assertNoHexColors(node)
      if type(node) ~= "table" then return end
      if type(node.props) == "table" then
        for _, propName in ipairs({ "color", "fill", "border", "track" }) do
          local v = node.props[propName]
          if v ~= nil then
            assert(type(v) == "string" and not v:match("^#"), "sticky prop " .. propName .. " must not be hex: " .. tostring(v))
          end
        end
      end
      for _, c in ipairs(node.children or {}) do
        assertNoHexColors(c)
      end
    end

    _test_host.stateStore.snapshot_json = noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      activeTask = { id = "t1", title = "Ship v2 sticky note design cleanly", elapsedMs = 600000, timeEstimate = 1800000 },
      today = {
        queued = {
          { id = "t1", title = "Ship v2 sticky note design cleanly", isActive = true, isOverdue = false, timeEstimate = 1800000 },
          { id = "t2", title = "Overdue review", isActive = false, isOverdue = true, timeEstimate = 900000 },
          { id = "t3", title = "Write tests", isActive = false, isOverdue = false, timeEstimate = 600000 },
        },
        done = { { id = "d1", title = "Done one", isDone = true } },
        queuedCount = 3,
        doneCount = 1,
        loggedTotalMs = 1800000,
        remainingMs = 2700000,
      },
    })

    dofile(arg[1] .. "/desktop_widget.luau")
    local tree = _test_host.desktopWidget.lastTree
    assertNoHexColors(tree)

    local comp = findByKey(tree, "header-completion")
    assert(comp ~= nil and comp.props.text == "1/4", "expected header-completion '1/4', got: " .. tostring(comp and comp.props.text))
    local dayProg = findByKey(tree, "day-progress")
    assert(dayProg ~= nil and dayProg.kind == "progress", "expected day-progress bar")

    local callout = findByKey(tree, "active-callout")
    assert(callout ~= nil and callout.kind == "column", "v2 active-callout must be a 2-line ui.column")
    assert(callout.props.borderWidth == 1 and callout.props.border == "primary", "active-callout must border with primary")
    assert(findByKey(callout, "active-progress") ~= nil, "active-callout with estimate must render active-progress")
    assert(findByKey(callout, "active-clock") ~= nil, "active-callout must render active-clock")

    local ovPill = findByKey(tree, "overdue-pill-t2")
    assert(ovPill ~= nil and ovPill.props.fill == "error_container", "overdue row must render error_container pill")
    local estLabel = findByKey(tree, "est-t3")
    assert(estLabel ~= nil and estLabel.props.text == "10m", "queued row with estimate must render est-t3 '10m'")

    local footer = findByKey(tree, "sticky-footer")
    assert(footer ~= nil, "expected sticky-footer with remaining workload")
    local footerText = table.concat(collectText(footer), " | ")
    assert(footerText:find("45m left", 1, true) ~= nil, "expected '45m left' in sticky-footer, got: " .. footerText)
  `);
});

test("UI v2 Task 5 (Dynamic Island Idle Pill): single-row 420x48 capsule with bell badge, time chip, redacted title, and queue badge", () => {
  runNoctaliaLua(`
    local function findByKey(node, key)
      if type(node) ~= "table" then return nil end
      if type(node.props) == "table" and node.props.key == key then return node end
      for _, c in ipairs(node.children or {}) do
        local hit = findByKey(c, key)
        if hit then return hit end
      end
      return nil
    end

    local function assertNoHexColors(node)
      if type(node) ~= "table" then return end
      if type(node.props) == "table" then
        for _, propName in ipairs({ "color", "fill", "border", "track" }) do
          local v = node.props[propName]
          if v ~= nil then
            assert(type(v) == "string" and not v:match("^#"), "pill prop " .. propName .. " must not be hex: " .. tostring(v))
          end
        end
      end
      for _, c in ipairs(node.children or {}) do
        assertNoHexColors(c)
      end
    end

    _test_host.stateStore.snapshot_json = noctalia.json.encode({
      connected = true,
      pillAlert = {
        id = "p1",
        title = "Review PR with Bearer secret-tok-999",
        scheduledTime = "14:30",
        moreCount = 2,
      },
      today = { queued = {}, queuedCount = 0 },
    })

    require("./idle_pill.luau")
    local tree = _test_host.layer.lastTree
    assertNoHexColors(tree)
    assert(tree.props.key == "idle-pill-capsule" and tree.props.width == 420 and tree.props.radius == 24, "capsule must remain 420x24 radius")
    assert(#tree.children == 1 and tree.children[1].props.key == "idle-pill-row", "capsule must wrap a single inner row")

    local bellBadge = findByKey(tree, "pill-bell-badge")
    assert(bellBadge ~= nil and bellBadge.props.fill == "primary_container" and bellBadge.props.radius == 14, "expected circular primary_container bell badge")
    local timeChip = findByKey(tree, "pill-time-chip")
    assert(timeChip ~= nil and timeChip.props.fill == "surface_container_high", "expected surface_container_high time chip")
    local timeLabel = findByKey(timeChip, "pill-time")
    assert(timeLabel ~= nil and timeLabel.props.text == "14:30" and timeLabel.props.color == "primary", "expected pill-time '14:30'")
    local titleLabel = findByKey(tree, "pill-text")
    assert(titleLabel ~= nil and titleLabel.props.text:find("secret-tok-999", 1, true) == nil, "title must redact secrets")
    local moreBadge = findByKey(tree, "pill-more-badge")
    assert(moreBadge ~= nil and moreBadge.props.fill == "primary_container", "expected primary_container queue badge")
    local moreLabel = findByKey(moreBadge, "pill-more")
    assert(moreLabel ~= nil and moreLabel.props.text == "+2" and moreLabel.props.color == "on_primary_container", "expected '+2' on_primary_container")
  `);
});

test("Regression (Horizontal Overflow): panel task cards, subtasks, focus hero, and error/tag bars bound label widths and clip overflow", () => {
  runNoctaliaLua(`
    local UiShared = require("./lib/ui_shared.luau")
    local PanelRows = require("./lib/panel_rows.luau")
    local colors = UiShared.themeColors()

    local function findByKey(node, key)
      if type(node) ~= "table" then return nil end
      if type(node.props) == "table" and node.props.key == key then return node end
      for _, c in ipairs(node.children or {}) do
        local hit = findByKey(c, key)
        if hit then return hit end
      end
      return nil
    end

    local function findFirstLabel(node)
      if type(node) ~= "table" then return nil end
      if node.kind == "label" then return node end
      for _, c in ipairs(node.children or {}) do
        local hit = findFirstLabel(c)
        if hit then return hit end
      end
      return nil
    end

    local longTitle = string.rep("VeryLongTaskTitleSegment ", 10)
    local longSubTitle = string.rep("VeryLongSubtaskSegment ", 8)
    local rowCtx = {
      expandedTaskId = "t-long",
      pendingDeleteTaskId = nil,
      sendCommand = function() end,
      onToggleExpand = function() end,
      onDefer = function() end,
      onDeleteClick = function() end,
    }
    local longItem = {
      id = "t-long",
      title = longTitle,
      isDone = false,
      isActive = false,
      isOverdue = true,
      timeSpent = 1800000,
      timeEstimate = 3600000,
      subtasks = { { id = "s-long", title = longSubTitle, isDone = false } },
      subtaskTotal = 1,
      subtaskDone = 0,
      tags = {
        { id = "tg1", title = "ExtremelyLongTagNameOne" },
        { id = "tg2", title = "ExtremelyLongTagNameTwo" },
        { id = "tg3", title = "ExtremelyLongTagNameThree" },
        { id = "tg4", title = "ExtremelyLongTagNameFour" },
      },
    }

    local card = PanelRows.buildTaskRow(longItem, 0, colors, "2026-12-10", rowCtx)
    assert(card.props.clip == true and card.props.minWidth == 0, "task card must set minWidth = 0 and clip = true to prevent border overflow")
    local headerRow = card.children[1]
    local leftClusterRow = headerRow.children[1]
    assert(leftClusterRow.props.minWidth == 0 and leftClusterRow.props.clip == true, "leftCluster row must set minWidth = 0 and clip = true")

    local toggleRow = findByKey(card, "row-toggle-t-long")
    assert(toggleRow ~= nil and toggleRow.props.clip == true and toggleRow.props.minWidth == 0, "row-toggle must set minWidth = 0 and clip = true")
    assert(toggleRow.children[1].props.minWidth == 0 and toggleRow.children[1].props.clip == true, "title column must set minWidth = 0 and clip = true")
    local titleLabel = findFirstLabel(toggleRow)
    assert(titleLabel ~= nil, "expected task title label")
    assert(
      type(titleLabel.props.maxWidth) == "number" and titleLabel.props.maxWidth > 0 and titleLabel.props.maxWidth <= 200,
      "task title label with timeReadout+track must have bounded maxWidth <= 200, got: " .. tostring(titleLabel.props.maxWidth)
    )
    assert(
      type(titleLabel.props.maxLines) == "number" and titleLabel.props.maxLines >= 1 and titleLabel.props.maxLines <= 3,
      "task title label must bound maxLines, got: " .. tostring(titleLabel.props.maxLines)
    )

    local tagChip = findByKey(card, "tag-chip-t-long-tg1")
    assert(tagChip ~= nil, "expected tag chip")
    local tagLabel = findFirstLabel(tagChip)
    assert(tagLabel ~= nil and #tagLabel.props.text <= 16, "tag chip text must be truncated, got: " .. tostring(tagLabel and tagLabel.props.text))
    assert(findByKey(card, "tag-chip-t-long-tg4") == nil, "task card must cap visible tag chips to 3 to avoid badge row overflow")

    local subRow = findByKey(card, "subtask-s-long")
    assert(subRow ~= nil and subRow.props.clip == true, "subtask row must set clip = true")
    assert(subRow.children[1].props.minWidth == 0 and subRow.children[1].props.clip == true, "subtask left row must set minWidth = 0 and clip = true")
    local subLabel = findFirstLabel(subRow)
    assert(
      subLabel ~= nil and type(subLabel.props.maxWidth) == "number" and subLabel.props.maxWidth > 0 and subLabel.props.maxWidth <= 330,
      "subtask title label must have bounded maxWidth <= 330, got: " .. tostring(subLabel and subLabel.props.maxWidth)
    )
    assert(
      type(subLabel.props.maxLines) == "number" and subLabel.props.maxLines >= 1 and subLabel.props.maxLines <= 3,
      "subtask title label must bound maxLines, got: " .. tostring(subLabel.props.maxLines)
    )

    -- Verify panel.luau Focus Hero, error strip, and tag filter bar also bound width and clip overflow
    _test_host.stateStore.snapshot_json = noctalia.json.encode({
      connected = true,
      todayDate = "2026-12-09",
      lastError = string.rep("LongErrorMessage ", 10),
      activeTask = {
        id = "a-long",
        title = longTitle,
        elapsedMs = 600000,
        timeEstimate = 1800000,
      },
      tags = longItem.tags,
      today = {
        targetDate = "2026-12-09",
        loggedTotalMs = 600000,
        remainingMs = 1200000,
        queued = { longItem },
        done = {},
        availableTags = longItem.tags,
      },
      yesterday = { targetDate = "2026-12-08", queued = {}, done = {}, availableTags = {} },
    })

    require("./panel.luau")
    onOpen({})
    local tree = _test_host.panel.lastTree
    assert(tree ~= nil, "panel must render")
    assert(
      tree.props.flexGrow == 1 and tree.props.minHeight == 0 and tree.props.clip == true,
      "panel root column must set flexGrow = 1, minHeight = 0, and clip = true so ui.scroll stays inside bottom border"
    )
    local scrollNode = nil
    for _, ch in ipairs(tree.children or {}) do
      if ch.kind == "scroll" then
        scrollNode = ch
        break
      end
    end
    assert(
      scrollNode ~= nil and scrollNode.props.flexGrow == 1 and scrollNode.props.minHeight == 0,
      "panel task list ui.scroll must set flexGrow = 1 and minHeight = 0 to prevent bottom-border overflow"
    )

    local hero = findByKey(tree, "active-focus-banner")
    assert(hero ~= nil and hero.props.clip == true, "active-focus-banner must set clip = true")
    local heroToggle = findByKey(hero, "focus-hero-toggle")
    assert(heroToggle ~= nil and heroToggle.props.clip == true and heroToggle.props.minWidth == 0, "focus-hero-toggle must set minWidth = 0 and clip = true")
    local heroTitleRow = heroToggle.children[2]
    local heroTitleLabel = findFirstLabel(heroTitleRow)
    assert(
      heroTitleLabel ~= nil and type(heroTitleLabel.props.maxWidth) == "number" and heroTitleLabel.props.maxWidth > 0 and heroTitleLabel.props.maxWidth <= 320,
      "focus hero title must have bounded maxWidth <= 320, got: " .. tostring(heroTitleLabel and heroTitleLabel.props.maxWidth)
    )
    assert(
      type(heroTitleLabel.props.maxLines) == "number" and heroTitleLabel.props.maxLines >= 1 and heroTitleLabel.props.maxLines <= 3,
      "focus hero title must bound maxLines, got: " .. tostring(heroTitleLabel.props.maxLines)
    )

    local errStrip = findByKey(tree, "error-strip")
    assert(errStrip ~= nil and errStrip.props.clip == true, "error-strip must set clip = true")
    local errLabel = findFirstLabel(errStrip)
    assert(
      errLabel ~= nil and type(errLabel.props.maxWidth) == "number" and errLabel.props.maxWidth > 0 and errLabel.props.maxWidth <= 360,
      "error-strip label must have bounded maxWidth <= 360, got: " .. tostring(errLabel and errLabel.props.maxWidth)
    )

    local tagBar = findByKey(tree, "tag-filter-bar")
    assert(tagBar ~= nil and tagBar.props.clip == true, "tag-filter-bar must set clip = true")
  `);
});
