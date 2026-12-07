import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { runNoctaliaLua } from "./helpers/run-noctalia-lua.mjs";

const NOCTALIA_DIR = path.resolve(process.cwd());
const MANIFEST_PATH = path.join(NOCTALIA_DIR, "plugin.toml");
const IDLE_PILL_PATH = path.join(NOCTALIA_DIR, "idle_pill.luau");

test("Dynamic Island Idle Pill contract: plugin.toml declares [[layer]] idle_pill -> idle_pill.luau", () => {
  const toml = fs.readFileSync(MANIFEST_PATH, "utf8");
  const layerBlock = toml.match(/\[\[layer\]\][\s\S]*?(?=\n\[\[|$)/);
  assert.ok(layerBlock, "plugin.toml must declare a [[layer]] section");
  assert.match(layerBlock[0], /^id\s*=\s*"idle_pill"/m, "[[layer]] must declare id = \"idle_pill\"");
  assert.match(layerBlock[0], /^entry\s*=\s*"idle_pill\.luau"/m, "[[layer]] must declare entry = \"idle_pill.luau\"");
  assert.match(layerBlock[0], /^margins\s*=\s*\{\s*top\s*=\s*8\s*\}/m, "[[layer]] must declare margins = { top = 8 }");
  assert.ok(fs.existsSync(IDLE_PILL_PATH), "idle_pill.luau must exist");
});

test("Dynamic Island Idle Pill contract: idle_pill.luau uses theme colors only and zero noctalia.http calls", () => {
  assert.ok(fs.existsSync(IDLE_PILL_PATH), "idle_pill.luau must exist");
  const src = fs.readFileSync(IDLE_PILL_PATH, "utf8");
  assert.match(src, /^--!nonstrict/m, "idle_pill.luau must start with --!nonstrict");
  assert.doesNotMatch(
    src,
    /["']#[0-9a-fA-F]{3,8}["']/,
    "idle_pill.luau must not hardcode hex color literals"
  );
  assert.doesNotMatch(
    src,
    /\bnoctalia\.http\b/,
    "idle_pill.luau must never call noctalia.http"
  );
});

test("Dynamic Island Idle Pill behavioral: handles nil/empty snapshot_json safely, renders single-task sticky-note capsule with pin glyph & sanitized/redacted title, and dispatches Start, Mark Done & Dismiss over layer_cmd_json", () => {
  runNoctaliaLua(`
    local function findNodes(node, predicate, acc)
      acc = acc or {}
      if type(node) ~= "table" then return acc end
      if predicate(node) then table.insert(acc, node) end
      if type(node.children) == "table" then
        for _, child in ipairs(node.children) do
          findNodes(child, predicate, acc)
        end
      end
      return acc
    end

    local function findLabelTexts(tree)
      local labels = findNodes(tree, function(n) return n.kind == "label" end)
      local texts = {}
      for _, l in ipairs(labels) do
        table.insert(texts, tostring(l.props.text or ""))
      end
      return table.concat(texts, " | ")
    end

    -- 1. Load with nil snapshot_json: must render safely without crashing
    _G._test_host.stateStore["snapshot_json"] = nil
    require("./idle_pill.luau")
    assert(_G._test_host.layer.renderCount >= 1, "idle_pill must render on initial load even when snapshot_json is nil")
    assert(_G._test_host.layer.lastTree ~= nil, "layer.lastTree must be populated")
    assert(_G._test_host.layer.lastTree.props.radius == 24, "capsule root must have radius = 24")

    -- Empty string snapshot_json must also remain safe
    noctalia.state.set("snapshot_json", "")
    assert(_G._test_host.layer.lastTree ~= nil, "layer.lastTree must remain valid on empty snapshot_json")

    -- 2. Push snapshot with queued tasks including control chars, Bearer token, and long title
    local snap = {
      connected = true,
      today = {
        queuedCount = 3,
        queued = {
          { id = "task-top-42", title = "Deploy\\nBearer super-secret-tok\\twith extra long details that should be truncated cleanly" },
          { id = "task-2", title = "Second task" },
          { id = "task-3", title = "Third task" },
        },
      },
    }
    noctalia.state.set("snapshot_json", noctalia.json.encode(snap))

    local tree = _G._test_host.layer.lastTree
    assert(tree.kind == "column", "capsule root must be a ui.column card, got " .. tostring(tree.kind))
    assert(tree.props.key == "idle-pill-capsule", "capsule root must have key = 'idle-pill-capsule'")
    assert(tree.props.radius == 24, "pill capsule must have radius = 24")
    assert(type(tree.props.fill) == "string" and tree.props.fill ~= "", "capsule root must set fill color")
    assert(type(tree.props.border) == "string" and tree.props.border ~= "", "capsule root must set border color")
    assert(tree.props.borderWidth == 1, "capsule root must set borderWidth = 1")
    assert(type(tree.children) == "table" and #tree.children == 1, "capsule root must wrap a single inner row")
    local innerRow = tree.children[1]
    assert(innerRow.kind == "row", "capsule root child must be a ui.row, got " .. tostring(innerRow.kind))

    local pinGlyphs = findNodes(innerRow, function(n)
      return n.kind == "glyph" and n.props.name == "pin"
    end)
    assert(#pinGlyphs == 1, "expected leading 'pin' glyph for sticky-note feel")

    local pillTexts = findNodes(innerRow, function(n)
      return n.kind == "label" and n.props.key == "pill-text"
    end)
    assert(#pillTexts == 1, "expected pill-text label inside inner ui.row")

    local allText = findLabelTexts(innerRow)
    assert(allText:find("Idle", 1, true) == nil, "must not show 'Idle' prefix in sticky-note pill: " .. allText)
    assert(allText:find("queued", 1, true) == nil, "must not show queued count in sticky-note pill: " .. allText)
    assert(allText:find("Second task", 1, true) == nil and allText:find("Third task", 1, true) == nil, "must only show top 1 task: " .. allText)
    assert(allText:find("Deploy ", 1, true) == 1, "expected top task title directly in pill-text: " .. allText)
    assert(allText:find("super-secret-tok", 1, true) == nil, "Bearer secret must be redacted: " .. allText)
    assert(allText:find("Bearer [REDACTED]", 1, true) ~= nil, "expected Bearer [REDACTED] in: " .. allText)
    assert(allText:find("\\n", 1, true) == nil and allText:find("\\t", 1, true) == nil, "control chars must be sanitized")

    -- 3. Click Start, Mark Done (check), and Dismiss buttons inside inner row and verify layer_cmd_json payloads & incrementing seq
    local startBtns = findNodes(innerRow, function(n)
      return n.kind == "button" and n.props.key == "pill-start" and n.props.text == "Start" and n.props.glyph == "player-play"
    end)
    assert(#startBtns == 1, "expected exactly 1 Start button with text='Start' when a queued task exists")
    assert(type(startBtns[1].props.onClick) == "function", "Start button must have onClick")

    local doneBtns = findNodes(innerRow, function(n)
      return n.kind == "button" and n.props.key == "pill-done" and n.props.glyph == "check" and n.props.tooltip == "Mark done"
    end)
    assert(#doneBtns == 1, "expected exactly 1 Mark done button with glyph='check' when a queued task exists")
    assert(type(doneBtns[1].props.onClick) == "function", "Mark done button must have onClick")

    local dismissBtns = findNodes(innerRow, function(n)
      return n.kind == "button" and n.props.key == "pill-dismiss" and n.props.glyph == "x" and n.props.tooltip == "Dismiss"
    end)
    assert(#dismissBtns == 1, "expected exactly 1 Dismiss button with tooltip='Dismiss'")
    assert(type(dismissBtns[1].props.onClick) == "function", "Dismiss button must have onClick")

    -- onOpen(nil) must trigger a fresh render
    assert(type(onOpen) == "function", "idle_pill must define global onOpen")
    local rendersBeforeOpen = _G._test_host.layer.renderCount
    onOpen(nil)
    assert(_G._test_host.layer.renderCount == rendersBeforeOpen + 1, "onOpen(nil) must trigger a layer render")

    startBtns[1].props.onClick()
    local rawCmd1 = noctalia.state.get("layer_cmd_json")
    assert(type(rawCmd1) == "string" and rawCmd1 ~= "", "clicking Start must write layer_cmd_json")
    local cmd1 = noctalia.json.decode(rawCmd1)
    assert(cmd1.action == "start", "expected action == 'start', got " .. tostring(cmd1.action))
    assert(cmd1.taskId == "task-top-42", "expected taskId == 'task-top-42', got " .. tostring(cmd1.taskId))
    assert(type(cmd1.seq) == "number" and cmd1.seq > 0, "expected positive numeric seq")

    doneBtns[1].props.onClick()
    local rawCmd2 = noctalia.state.get("layer_cmd_json")
    assert(type(rawCmd2) == "string" and rawCmd2 ~= "", "clicking Mark done must write layer_cmd_json")
    local cmd2 = noctalia.json.decode(rawCmd2)
    assert(cmd2.action == "set_done", "expected action == 'set_done', got " .. tostring(cmd2.action))
    assert(cmd2.taskId == "task-top-42", "expected taskId == 'task-top-42', got " .. tostring(cmd2.taskId))
    assert(cmd2.isDone == true, "expected isDone == true, got " .. tostring(cmd2.isDone))
    assert(type(cmd2.seq) == "number" and cmd2.seq > cmd1.seq, "expected incrementing seq")

    dismissBtns[1].props.onClick()
    local rawCmd3 = noctalia.state.get("layer_cmd_json")
    assert(type(rawCmd3) == "string" and rawCmd3 ~= "", "clicking Dismiss must write layer_cmd_json")
    local cmd3 = noctalia.json.decode(rawCmd3)
    assert(cmd3.action == "dismiss_idle_pill", "expected action == 'dismiss_idle_pill', got " .. tostring(cmd3.action))
    assert(type(cmd3.seq) == "number" and cmd3.seq > cmd2.seq, "expected incrementing seq")

    -- 4. When queue is empty, Start & Mark done buttons are omitted while Dismiss remains available
    local emptySnap = {
      connected = true,
      today = { queuedCount = 0, queued = {} },
    }
    noctalia.state.set("snapshot_json", noctalia.json.encode(emptySnap))
    local emptyTree = _G._test_host.layer.lastTree
    local emptyText = findLabelTexts(emptyTree)
    assert(emptyText:find("No tasks queued", 1, true) ~= nil, "expected 'No tasks queued' when queue is empty, got: " .. emptyText)
    local emptyStartBtns = findNodes(emptyTree, function(n)
      return n.kind == "button" and (n.props.key == "pill-start" or n.props.text == "Start" or n.props.glyph == "player-play")
    end)
    assert(#emptyStartBtns == 0, "Start button must be omitted when no queued task exists")
    local emptyDoneBtns = findNodes(emptyTree, function(n)
      return n.kind == "button" and (n.props.key == "pill-done" or n.props.glyph == "check")
    end)
    assert(#emptyDoneBtns == 0, "Mark done button must be omitted when no queued task exists")
    local emptyDismissBtns = findNodes(emptyTree, function(n)
      return n.kind == "button" and n.props.key == "pill-dismiss" and n.props.glyph == "x"
    end)
    assert(#emptyDismissBtns == 1, "Dismiss button must remain available when queue is empty")
  `);
});

test("Dynamic Island Idle Pill behavioral: skips future-scheduled tasks (dueWithTime > now) and renders the first actionable task", () => {
  runNoctaliaLua(`
    local function findNodes(node, predicate, acc)
      acc = acc or {}
      if type(node) ~= "table" then return acc end
      if predicate(node) then table.insert(acc, node) end
      if type(node.children) == "table" then
        for _, child in ipairs(node.children) do
          findNodes(child, predicate, acc)
        end
      end
      return acc
    end

    local function findLabelTexts(tree)
      local labels = findNodes(tree, function(n) return n.kind == "label" end)
      local texts = {}
      for _, l in ipairs(labels) do
        table.insert(texts, tostring(l.props.text or ""))
      end
      return table.concat(texts, " | ")
    end

    local baseMs = 1700000000000
    _G._test_host.nowMs = baseMs
    require("./idle_pill.luau")

    -- 1. First task is scheduled 10 hours in the future; second task is unscheduled -> must pick second task
    local mixedSnap = {
      connected = true,
      polledAtMs = baseMs,
      today = {
        queuedCount = 2,
        queued = {
          { id = "task-future", title = "buat teh", dueWithTime = baseMs + 10 * 3600000 },
          { id = "task-now", title = "Write report" },
        },
      },
    }
    noctalia.state.set("snapshot_json", noctalia.json.encode(mixedSnap))
    local mixedTree = _G._test_host.layer.lastTree
    local mixedText = findLabelTexts(mixedTree)
    assert(mixedText:find("buat teh", 1, true) == nil, "must skip future-scheduled task: " .. mixedText)
    assert(mixedText:find("Write report", 1, true) ~= nil, "expected actionable fallback task 'Write report', got: " .. mixedText)
    local startBtns = findNodes(mixedTree, function(n) return n.kind == "button" and n.props.key == "pill-start" end)
    assert(#startBtns == 1, "expected Start button for actionable task")
    startBtns[1].props.onClick()
    local cmd = noctalia.json.decode(noctalia.state.get("layer_cmd_json"))
    assert(cmd.taskId == "task-now", "Start must target actionable task-now, got: " .. tostring(cmd.taskId))

    -- 2. All queued tasks are scheduled in the future -> renders 'No tasks queued' without Start/Done buttons
    local futureOnlySnap = {
      connected = true,
      polledAtMs = baseMs,
      today = {
        queuedCount = 1,
        queued = {
          { id = "task-future", title = "buat teh", dueWithTime = baseMs + 10 * 3600000 },
        },
      },
    }
    noctalia.state.set("snapshot_json", noctalia.json.encode(futureOnlySnap))
    local futureTree = _G._test_host.layer.lastTree
    local futureText = findLabelTexts(futureTree)
    assert(futureText:find("No tasks queued", 1, true) ~= nil, "expected 'No tasks queued' when all tasks are future-scheduled, got: " .. futureText)
    local futureStartBtns = findNodes(futureTree, function(n) return n.kind == "button" and n.props.key == "pill-start" end)
    assert(#futureStartBtns == 0, "Start button must be omitted when all queued tasks are future-scheduled")

    -- 3. Once nowMs reaches dueWithTime, task becomes actionable and appears in the pill
    _G._test_host.nowMs = baseMs + 10 * 3600000
    onOpen(nil)
    local dueTree = _G._test_host.layer.lastTree
    local dueText = findLabelTexts(dueTree)
    assert(dueText:find("buat teh", 1, true) ~= nil, "expected task once dueWithTime is reached, got: " .. dueText)

    -- 4. Malformed or non-positive dueWithTime values are treated as unscheduled (actionable)
    local badDueSnap = {
      connected = true,
      polledAtMs = baseMs,
      today = {
        queuedCount = 2,
        queued = {
          { id = "task-zero", title = "Zero due task", dueWithTime = 0 },
          { id = "task-bad", title = "Bad due task", dueWithTime = "not-a-number" },
        },
      },
    }
    noctalia.state.set("snapshot_json", noctalia.json.encode(badDueSnap))
    local badDueText = findLabelTexts(_G._test_host.layer.lastTree)
    assert(badDueText:find("Zero due task", 1, true) ~= nil, "non-positive dueWithTime must remain actionable, got: " .. badDueText)
  `);
});

test("Idle Pill (Service): suppresses idle_pill when all Today queued tasks are future-scheduled (dueWithTime > now) and fires once due", () => {
  runNoctaliaLua(`
    local todayStr = os.date("%Y-%m-%d")
    local y, m, d = todayStr:match("^(%d%d%d%d)%-(%d%d)%-(%d%d)$")
    local startOfTodayMs = os.time({ year = tonumber(y), month = tonumber(m), day = tonumber(d), hour = 7, min = 0, sec = 0 }) * 1000
    local tenHoursLaterMs = startOfTodayMs + 10 * 3600000

    _test_host.nowMs = startOfTodayMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-future-idle"
    _test_host.config.idle_alert_min = 15
    _test_host.config.idle_alert_repeat_min = 30

    local tasks = {
      { id = "t-tea", title = "buat teh", dueWithTime = tenHoursLaterMs, isDone = false },
    }

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = noctalia.json.encode(tasks) }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()

    -- Snapshot preserves dueWithTime on queued item
    local snap = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snap.today.queuedCount == 1, "future task today should still be in today.queued")
    assert(snap.today.queued[1].dueWithTime == tenHoursLaterMs, "queued item must preserve dueWithTime")

    -- Even after 2 hours idle while task is still 8 hours in the future, idle_pill must NOT show
    _test_host.nowMs = startOfTodayMs + 2 * 3600000
    update()
    assert(#_test_host.layerCalls.shown == 0, "must not show idle_pill when only future-scheduled tasks exist, got: " .. tostring(#_test_host.layerCalls.shown))

    -- At exact scheduled time (10h later), idle timer starts -> not shown yet
    _test_host.nowMs = tenHoursLaterMs
    update()
    assert(#_test_host.layerCalls.shown == 0, "must wait idle_alert_min after task becomes due")

    -- 15 minutes after scheduled time -> idle_pill shows!
    _test_host.nowMs = tenHoursLaterMs + 15 * 60000
    update()
    assert(#_test_host.layerCalls.shown == 1 and _test_host.layerCalls.shown[1] == "idle_pill", "must show idle_pill 15m after scheduled task becomes due")

    -- If another unscheduled task exists alongside a future-scheduled task, idle_pill DOES show after 15m
    tasks = {
      { id = "t-future2", title = "Late evening task", dueWithTime = tenHoursLaterMs + 3 * 3600000, isDone = false },
      { id = "t-unsched", title = "Do now", dueDay = todayStr, isDone = false },
    }
    _test_host.nowMs = tenHoursLaterMs + 50 * 60000
    update()
    assert(#_test_host.layerCalls.shown == 2, "must show idle_pill when an unscheduled task is queued alongside a future task")
  `);
});

test("Security Hardening: rejects non-finite dueWithTime (inf/1e500) and non-finite nowMs values", () => {
  runNoctaliaLua(`
    local DayView = require("./lib/day_view.luau")
    local TimeUtil = require("./lib/time_util.luau")

    local todayStr = os.date("%Y-%m-%d")
    local baseMs = 1700000000000

    assert(DayView.isFutureScheduled({ dueWithTime = "inf" }, baseMs) == false, "string 'inf' dueWithTime must not be treated as future-scheduled")
    assert(DayView.isFutureScheduled({ dueWithTime = math.huge }, baseMs) == false, "math.huge dueWithTime must not be treated as future-scheduled")
    assert(DayView.isFutureScheduled({ dueWithTime = baseMs + 60000 }, math.huge) == false, "math.huge nowMs must be rejected")

    local todayView = DayView.buildTodayAndYesterday({
      { id = "t-inf", title = "Inf task", dueDay = todayStr, dueWithTime = "inf", isDone = false },
      { id = "t-ovr", title = "Overflow task", dueDay = todayStr, dueWithTime = "1e500", isDone = false },
    }, nil, 0, todayStr, {}, "default")
    assert(#todayView.queued == 2, "expected 2 queued tasks")
    assert(todayView.queued[1].dueWithTime == nil, "string 'inf' dueWithTime must be normalized to nil, got: " .. tostring(todayView.queued[1].dueWithTime))
    assert(todayView.queued[2].dueWithTime == nil, "overflow '1e500' dueWithTime must be normalized to nil, got: " .. tostring(todayView.queued[2].dueWithTime))

    _test_host.nowMs = math.huge
    local fallbackNow = TimeUtil.nowMs()
    assert(fallbackNow > 0 and fallbackNow < math.huge, "TimeUtil.nowMs() must fall back to finite epoch ms when noctalia.nowMs returns math.huge")
  `);
});
