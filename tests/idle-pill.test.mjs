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
  assert.match(layerBlock[0], /^width\s*=\s*0$/m, "[[layer]] must auto-size width = 0 to avoid clipping capsule borders");
  assert.match(layerBlock[0], /^height\s*=\s*0$/m, "[[layer]] must auto-size height = 0 to avoid clipping bottom border");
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

test("Dynamic Island Scheduled-Alert Pill behavioral: handles nil/empty snapshot_json safely, renders pillAlert with bell glyph, scheduledTime & sanitized/redacted title, and dispatches Start, Mark Done & Dismiss over layer_cmd_json", () => {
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

    -- 2. Push snapshot with pillAlert including control chars, Bearer token, scheduledTime, and long title
    local snap = {
      connected = true,
      pillAlert = {
        id = "task-due-42",
        title = "Deploy\\nBearer super-secret-tok\\twith extra long details that should be truncated cleanly",
        scheduledTime = "14:30",
        moreCount = 2,
      },
      today = {
        queuedCount = 2,
        queued = {
          { id = "task-other", title = "Unrelated top queued task" },
          { id = "task-due-42", title = "Deploy" },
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
    assert(tree.props.clip == true, "capsule root must set clip = true")
    assert(type(tree.children) == "table" and #tree.children == 1, "capsule root must wrap a single inner row")
    local innerRow = tree.children[1]
    assert(innerRow.kind == "row", "capsule root child must be a ui.row, got " .. tostring(innerRow.kind))
    assert(innerRow.props.clip == true and innerRow.props.minWidth == 0, "inner row must set minWidth = 0 and clip = true")

    local bellGlyphs = findNodes(innerRow, function(n)
      return n.kind == "glyph" and n.props.name == "bell"
    end)
    assert(#bellGlyphs == 1, "expected leading 'bell' glyph for scheduled alert notification")
    assert(tree.props.fill == "surface_container", "idle pill capsule fill must be semantic role surface_container")
    assert(tree.props.border == "outline_variant", "idle pill capsule border must be semantic role outline_variant")
    assert(tree.props.borderWidth == 1, "idle pill capsule must set borderWidth = 1")

    local function assertNoHexColors(node)
      if type(node) ~= "table" then return end
      if type(node.props) == "table" then
        for _, propName in ipairs({ "color", "fill", "border", "track" }) do
          local v = node.props[propName]
          if v ~= nil then
            assert(type(v) == "string" and not v:match("^#"), "idle pill prop " .. propName .. " must be a semantic role name, got: " .. tostring(v))
          end
        end
      end
      for _, child in ipairs(node.children or {}) do
        assertNoHexColors(child)
      end
    end
    assertNoHexColors(tree)

    local pillTexts = findNodes(innerRow, function(n)
      return n.kind == "label" and n.props.key == "pill-text"
    end)
    assert(#pillTexts == 1, "expected pill-text label inside inner ui.row")
    assert(type(pillTexts[1].props.maxWidth) == "number" and pillTexts[1].props.maxWidth > 0 and pillTexts[1].props.maxWidth <= 140, "pill-text must bound maxWidth inside 420px pill, got: " .. tostring(pillTexts[1].props.maxWidth))
    assert(pillTexts[1].props.maxLines == 1, "pill-text must set maxLines = 1")

    local moreBadges = findNodes(innerRow, function(n)
      return n.kind == "label" and n.props.key == "pill-more" and n.props.text == "+2"
    end)
    assert(#moreBadges == 1, "expected '+2' pill-more badge when moreCount == 2")

    local allText = findLabelTexts(innerRow)
    assert(allText:find("Unrelated top queued task", 1, true) == nil, "must render pillAlert task, not arbitrary queued task: " .. allText)
    assert(allText:find("14:30", 1, true) ~= nil, "expected scheduledTime 14:30 in pill: " .. allText)
    assert(allText:find("Deploy ", 1, true) ~= nil, "expected title in pill-text: " .. allText)
    assert(allText:find("super-secret-tok", 1, true) == nil, "Bearer secret must be redacted: " .. allText)
    assert(allText:find("Bearer [REDACTED]", 1, true) ~= nil, "expected Bearer [REDACTED] in: " .. allText)
    assert(allText:find("\\n", 1, true) == nil and allText:find("\\t", 1, true) == nil, "control chars must be sanitized")

    -- 3. Click Start, Mark Done (check), and Dismiss buttons inside inner row and verify layer_cmd_json payloads & incrementing seq
    local startBtns = findNodes(innerRow, function(n)
      return n.kind == "button" and n.props.key == "pill-start" and n.props.text == "Start" and n.props.glyph == "player-play"
    end)
    assert(#startBtns == 1, "expected exactly 1 Start button with text='Start' when pillAlert has an id")
    assert(type(startBtns[1].props.onClick) == "function", "Start button must have onClick")

    local doneBtns = findNodes(innerRow, function(n)
      return n.kind == "button" and n.props.key == "pill-done" and n.props.glyph == "check" and n.props.tooltip == "Mark done"
    end)
    assert(#doneBtns == 1, "expected exactly 1 Mark done button with glyph='check' when pillAlert has an id")
    assert(type(doneBtns[1].props.onClick) == "function", "Mark done button must have onClick")

    local snoozeBtns = findNodes(innerRow, function(n)
      return n.kind == "button" and n.props.key == "pill-snooze" and n.props.glyph == "alarm-snooze" and n.props.tooltip == "Snooze 10m"
    end)
    assert(#snoozeBtns == 1, "expected exactly 1 Snooze button with glyph='alarm-snooze' when pillAlert has an id")
    assert(type(snoozeBtns[1].props.onClick) == "function", "Snooze button must have onClick")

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
    assert(cmd1.taskId == "task-due-42", "expected taskId == 'task-due-42', got " .. tostring(cmd1.taskId))
    assert(type(cmd1.seq) == "number" and cmd1.seq > 0, "expected positive numeric seq")

    doneBtns[1].props.onClick()
    local rawCmd2 = noctalia.state.get("layer_cmd_json")
    assert(type(rawCmd2) == "string" and rawCmd2 ~= "", "clicking Mark done must write layer_cmd_json")
    local cmd2 = noctalia.json.decode(rawCmd2)
    assert(cmd2.action == "set_done", "expected action == 'set_done', got " .. tostring(cmd2.action))
    assert(cmd2.taskId == "task-due-42", "expected taskId == 'task-due-42', got " .. tostring(cmd2.taskId))
    assert(cmd2.isDone == true, "expected isDone == true, got " .. tostring(cmd2.isDone))
    assert(type(cmd2.seq) == "number" and cmd2.seq > cmd1.seq, "expected incrementing seq")

    dismissBtns[1].props.onClick()
    local rawCmd3 = noctalia.state.get("layer_cmd_json")
    assert(type(rawCmd3) == "string" and rawCmd3 ~= "", "clicking Dismiss must write layer_cmd_json")
    local cmd3 = noctalia.json.decode(rawCmd3)
    assert(cmd3.action == "dismiss_idle_pill", "expected action == 'dismiss_idle_pill', got " .. tostring(cmd3.action))
    assert(type(cmd3.seq) == "number" and cmd3.seq > cmd2.seq, "expected incrementing seq")

    snoozeBtns[1].props.onClick()
    local rawCmd4 = noctalia.state.get("layer_cmd_json")
    assert(type(rawCmd4) == "string" and rawCmd4 ~= "", "clicking Snooze must write layer_cmd_json")
    local cmd4 = noctalia.json.decode(rawCmd4)
    assert(cmd4.action == "snooze_idle_pill", "expected action == 'snooze_idle_pill', got " .. tostring(cmd4.action))
    assert(cmd4.taskId == "task-due-42", "expected snooze taskId == 'task-due-42', got " .. tostring(cmd4.taskId))
    assert(type(cmd4.seq) == "number" and cmd4.seq > cmd3.seq, "expected incrementing seq")

    -- 4. When pillAlert is nil, Start & Mark done buttons are omitted while Dismiss remains available
    local emptySnap = {
      connected = true,
      today = { queuedCount = 1, queued = { { id = "t1", title = "Queued task" } } },
    }
    noctalia.state.set("snapshot_json", noctalia.json.encode(emptySnap))
    local emptyTree = _G._test_host.layer.lastTree
    local emptyText = findLabelTexts(emptyTree)
    assert(emptyText:find("No active reminder", 1, true) ~= nil, "expected 'No active reminder' when pillAlert is nil, got: " .. emptyText)
    local emptyStartBtns = findNodes(emptyTree, function(n)
      return n.kind == "button" and (n.props.key == "pill-start" or n.props.text == "Start" or n.props.glyph == "player-play")
    end)
    assert(#emptyStartBtns == 0, "Start button must be omitted when pillAlert is nil")
    local emptyDoneBtns = findNodes(emptyTree, function(n)
      return n.kind == "button" and (n.props.key == "pill-done" or n.props.glyph == "check")
    end)
    assert(#emptyDoneBtns == 0, "Mark done button must be omitted when pillAlert is nil")
    local emptyDismissBtns = findNodes(emptyTree, function(n)
      return n.kind == "button" and n.props.key == "pill-dismiss" and n.props.glyph == "x"
    end)
    assert(#emptyDismissBtns == 1, "Dismiss button must remain available when pillAlert is nil")

    -- 5. When pillAlert has title but no id (e.g. manual test preview), renders title without Start/Done buttons
    local previewSnap = {
      connected = true,
      pillAlert = {
        title = "Test scheduled task",
        scheduledTime = "15:00",
      },
      today = { queuedCount = 0, queued = {} },
    }
    noctalia.state.set("snapshot_json", noctalia.json.encode(previewSnap))
    local previewTree = _G._test_host.layer.lastTree
    local previewText = findLabelTexts(previewTree)
    assert(previewText:find("15:00", 1, true) ~= nil and previewText:find("Test scheduled task", 1, true) ~= nil, "expected preview time and title, got: " .. previewText)
    assert(#findNodes(previewTree, function(n) return n.kind == "button" and n.props.key == "pill-start" end) == 0, "preview without id must omit Start")
    assert(#findNodes(previewTree, function(n) return n.kind == "button" and n.props.key == "pill-snooze" end) == 0, "preview without id must omit Snooze")
    assert(#findNodes(previewTree, function(n) return n.kind == "button" and n.props.key == "pill-done" end) == 0, "preview without id must omit Mark done")
    assert(#findNodes(previewTree, function(n) return n.kind == "label" and n.props.key == "pill-more" end) == 0, "pill-more badge must be omitted when moreCount is nil/0")
    assert(#findNodes(previewTree, function(n) return n.kind == "button" and n.props.key == "pill-dismiss" end) == 1, "preview without id must keep Dismiss")
  `);
});

test("Scheduled-Alert Pill (Service): never pops up when idle and fires immediately when dueWithTime arrives (even while another task is active)", () => {
  runNoctaliaLua(`
    local todayStr = os.date("%Y-%m-%d")
    local y, m, d = todayStr:match("^(%d%d%d%d)%-(%d%d)%-(%d%d)$")
    local startOfTodayMs = os.time({ year = tonumber(y), month = tonumber(m), day = tonumber(d), hour = 7, min = 0, sec = 0 }) * 1000
    local tenHoursLaterMs = startOfTodayMs + 10 * 3600000

    _test_host.nowMs = startOfTodayMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-future-idle"

    local currentBody = "null"
    local tasks = {
      { id = "t-unsched", title = "Do anytime", dueDay = todayStr, isDone = false },
      { id = "t-tea", title = "buat teh", dueWithTime = tenHoursLaterMs, isDone = false },
    }

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = currentBody }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = noctalia.json.encode(tasks) }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()

    -- Even after 2 hours idle with both unscheduled & future-scheduled tasks, idle_pill must NOT show
    _test_host.nowMs = startOfTodayMs + 2 * 3600000
    update()
    assert(#_test_host.layerCalls.shown == 0, "must never show idle_pill merely from being idle, got: " .. tostring(#_test_host.layerCalls.shown))
    assert(#_test_host.notifyCalls == 0, "must never call noctalia.notify")

    -- Even when another task is actively running, hitting t-tea's dueWithTime immediately shows idle_pill for t-tea
    currentBody = noctalia.json.encode({ id = "t-unsched", title = "Do anytime", timeSpent = 60000, timeEstimate = 0 })
    _test_host.nowMs = tenHoursLaterMs
    update()
    assert(#_test_host.layerCalls.shown == 1 and _test_host.layerCalls.shown[1] == "idle_pill", "must show idle_pill immediately when dueWithTime arrives")
    assert(#_test_host.notifyCalls == 0, "scheduled alert must use idle_pill, not noctalia.notify")

    local snap = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(type(snap.pillAlert) == "table", "snapshot must publish pillAlert")
    assert(snap.pillAlert.id == "t-tea", "pillAlert.id must be t-tea, got: " .. tostring(snap.pillAlert.id))
    assert(snap.pillAlert.title == "buat teh", "pillAlert.title must be 'buat teh', got: " .. tostring(snap.pillAlert.title))
    assert(snap.pillAlert.scheduledTime == os.date("%H:%M", math.floor(tenHoursLaterMs / 1000)), "pillAlert.scheduledTime mismatch")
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
