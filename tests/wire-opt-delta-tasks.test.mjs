import test from "node:test";
import assert from "node:assert/strict";
import { runNoctaliaLua } from "./helpers/run-noctalia-lua.mjs";

test("Track C (Api.getTasks): defaults to /tasks?includeDone=true and uses /tasks when includeDone == false", () => {
  const out = runNoctaliaLua(`
    local Api = require("./lib/api.luau")
    _G._test_host.httpHandler = function(req)
      return { ok = true, status = 200, body = "[]" }
    end

    local okCount = 0
    Api.getTasks("http://127.0.0.1:3876", "tok", function(err, data)
      assert(err == nil and type(data) == "table")
      okCount = okCount + 1
    end)
    Api.getTasks("http://127.0.0.1:3876", "tok", function(err, data)
      assert(err == nil and type(data) == "table")
      okCount = okCount + 1
    end, true)
    Api.getTasks("http://127.0.0.1:3876", "tok", function(err, data)
      assert(err == nil and type(data) == "table")
      okCount = okCount + 1
    end, false)

    assert(okCount == 3, "all three calls must complete")
    assert(#_G._test_host.httpCalls == 3, "expected 3 HTTP calls")
    assert(_G._test_host.httpCalls[1].url == "http://127.0.0.1:3876/tasks?includeDone=true", "omitted includeDone must default to includeDone=true")
    assert(_G._test_host.httpCalls[2].url == "http://127.0.0.1:3876/tasks?includeDone=true", "true includeDone must request includeDone=true")
    assert(_G._test_host.httpCalls[3].url == "http://127.0.0.1:3876/tasks", "false includeDone must request /tasks")
    print("OK")
  `);
  assert.equal(out, "OK");
});

test("Track C (Service Delta Poll): first poll fetches full tasks; steady-state polls within 60s fetch open tasks and preserve cached done tasks & loggedTotalMs", () => {
  const out = runNoctaliaLua(`
    local TimeUtil = require("./lib/time_util.luau")
    local today = TimeUtil.getTodayDateString()
    local baseMs = 1700000000000

    _G._test_host.config.api_url = "http://127.0.0.1:3876"
    _G._test_host.config.api_token = "tok"
    _G._test_host.nowMs = baseMs

    local openTimeSpent = 600000 -- 10m
    local taskUrls = {}

    _G._test_host.httpHandler = function(req)
      if req.url:find("/health$") then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks%?includeDone=true$") then
        table.insert(taskUrls, "FULL")
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "t1", title = "Open Task", isDone = false, dueDay = today, timeSpent = openTimeSpent, timeSpentOnDay = { [today] = openTimeSpent } },
            { id = "d1", title = "Done Task", isDone = true, dueDay = today, timeSpent = 1200000, timeSpentOnDay = { [today] = 1200000 } },
          }),
        }
      elseif req.url:find("/tasks$") then
        table.insert(taskUrls, "OPEN")
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "t1", title = "Open Task", isDone = false, dueDay = today, timeSpent = openTimeSpent, timeSpentOnDay = { [today] = openTimeSpent } },
          }),
        }
      elseif req.url:find("/task%-control/current$") then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags$") then
        return { ok = true, status = 200, body = "[]" }
      end
      error("Unexpected URL: " .. tostring(req.url))
    end

    require("./service.luau")
    assert(#taskUrls == 1 and taskUrls[1] == "FULL", "first poll must request /tasks?includeDone=true")

    local snap1 = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(#snap1.today.queued == 1 and snap1.today.queued[1].id == "t1")
    assert(#snap1.today.done == 1 and snap1.today.done[1].id == "d1")
    assert(snap1.today.loggedTotalMs == 1800000, "loggedTotalMs should include open + done (10m + 20m = 30m)")

    -- Steady-state poll at +10s with updated timeSpent on open task
    _G._test_host.nowMs = baseMs + 10000
    openTimeSpent = 900000 -- 15m
    update()
    assert(#taskUrls == 2 and taskUrls[2] == "OPEN", "steady-state poll within 60s must request /tasks")

    local snap2 = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(#snap2.today.queued == 1 and snap2.today.queued[1].id == "t1")
    assert(#snap2.today.done == 1 and snap2.today.done[1].id == "d1", "cached done task must be preserved")
    assert(snap2.today.loggedTotalMs == 2100000, "loggedTotalMs must reflect updated open (15m) + cached done (20m) = 35m")

    -- Another steady-state poll at +59s (still < 60s)
    _G._test_host.nowMs = baseMs + 59000
    update()
    assert(#taskUrls == 3 and taskUrls[3] == "OPEN", "poll at 59s must still request /tasks")
    print("OK")
  `);
  assert.equal(out, "OK");
});

test("Track C (Service External Completion): disappearing open task triggers immediate /tasks?includeDone=true within same poll", () => {
  const out = runNoctaliaLua(`
    local TimeUtil = require("./lib/time_util.luau")
    local today = TimeUtil.getTodayDateString()
    local baseMs = 1700000000000

    _G._test_host.config.api_url = "http://127.0.0.1:3876"
    _G._test_host.config.api_token = "tok"
    _G._test_host.nowMs = baseMs

    local t1Completed = false
    local pollTrace = {}

    _G._test_host.httpHandler = function(req)
      if req.url:find("/health$") then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks%?includeDone=true$") then
        table.insert(pollTrace, "FULL")
        local tasks = {
          { id = "t1", title = "Task One", isDone = t1Completed, dueDay = today, timeSpent = 600000, timeSpentOnDay = { [today] = 600000 } },
          { id = "t2", title = "Task Two", isDone = false, dueDay = today, timeSpent = 300000, timeSpentOnDay = { [today] = 300000 } },
          { id = "d1", title = "Initial Done", isDone = true, dueDay = today, timeSpent = 1200000, timeSpentOnDay = { [today] = 1200000 } },
        }
        return { ok = true, status = 200, body = noctalia.json.encode(tasks) }
      elseif req.url:find("/tasks$") then
        table.insert(pollTrace, "OPEN")
        local tasks = {}
        if not t1Completed then
          table.insert(tasks, { id = "t1", title = "Task One", isDone = false, dueDay = today, timeSpent = 600000, timeSpentOnDay = { [today] = 600000 } })
        end
        table.insert(tasks, { id = "t2", title = "Task Two", isDone = false, dueDay = today, timeSpent = 300000, timeSpentOnDay = { [today] = 300000 } })
        return { ok = true, status = 200, body = noctalia.json.encode(tasks) }
      elseif req.url:find("/task%-control/current$") then
        table.insert(pollTrace, "CURRENT")
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags$") then
        table.insert(pollTrace, "TAGS")
        return { ok = true, status = 200, body = "[]" }
      end
      error("Unexpected URL: " .. tostring(req.url))
    end

    require("./service.luau")
    pollTrace = {}

    -- Complete t1 externally inside Super Productivity
    t1Completed = true
    _G._test_host.nowMs = baseMs + 5000
    update()

    -- Must have requested OPEN -> immediately FULL -> CURRENT in the same poll (/tags cached within 60s)
    assert(table.concat(pollTrace, ",") == "OPEN,FULL,CURRENT", "unexpected poll trace: " .. table.concat(pollTrace, ","))

    local snap = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(#snap.today.queued == 1 and snap.today.queued[1].id == "t2", "t2 should remain queued")
    assert(#snap.today.done == 2, "both t1 and d1 should be in today.done")
    assert(snap.today.loggedTotalMs == 2100000, "loggedTotalMs must remain 2100000ms")

    -- Next steady-state poll within 60s should go back to OPEN only (t1 is no longer in lastOpenTaskIds)
    pollTrace = {}
    _G._test_host.nowMs = baseMs + 10000
    update()
    assert(table.concat(pollTrace, ",") == "OPEN,CURRENT", "subsequent poll should be OPEN only: " .. table.concat(pollTrace, ","))
    print("OK")
  `);
  assert.equal(out, "OK");
});

test("Track C (Service Re-opened Task): re-opened task in both open response and doneTasksCache is deduplicated", () => {
  const out = runNoctaliaLua(`
    local TimeUtil = require("./lib/time_util.luau")
    local today = TimeUtil.getTodayDateString()
    local baseMs = 1700000000000

    _G._test_host.config.api_url = "http://127.0.0.1:3876"
    _G._test_host.config.api_token = "tok"
    _G._test_host.nowMs = baseMs

    local d1Reopened = false
    local taskUrls = {}

    _G._test_host.httpHandler = function(req)
      if req.url:find("/health$") then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks%?includeDone=true$") then
        table.insert(taskUrls, "FULL")
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "t1", title = "Open Task", isDone = false, dueDay = today, timeSpent = 600000, timeSpentOnDay = { [today] = 600000 } },
            { id = "d1", title = "Was Done", isDone = not d1Reopened, dueDay = today, timeSpent = 1200000, timeSpentOnDay = { [today] = 1200000 } },
          }),
        }
      elseif req.url:find("/tasks$") then
        table.insert(taskUrls, "OPEN")
        local tasks = {
          { id = "t1", title = "Open Task", isDone = false, dueDay = today, timeSpent = 600000, timeSpentOnDay = { [today] = 600000 } },
        }
        if d1Reopened then
          table.insert(tasks, { id = "d1", title = "Was Done", isDone = false, dueDay = today, timeSpent = 1200000, timeSpentOnDay = { [today] = 1200000 } })
        end
        return { ok = true, status = 200, body = noctalia.json.encode(tasks) }
      elseif req.url:find("/task%-control/current$") then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags$") then
        return { ok = true, status = 200, body = "[]" }
      end
      error("Unexpected URL: " .. tostring(req.url))
    end

    require("./service.luau")
    assert(#taskUrls == 1 and taskUrls[1] == "FULL")

    -- Re-open d1 externally
    d1Reopened = true
    _G._test_host.nowMs = baseMs + 5000
    update()

    assert(#taskUrls == 2 and taskUrls[2] == "OPEN", "re-opening a task should not need a full sync")
    local snap = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(#snap.today.queued == 2, "both t1 and re-opened d1 should be queued")
    assert(#snap.today.done == 0, "d1 must not remain duplicated in today.done")
    assert(snap.diagnostics.taskCount == 2, "state.tasks must have 2 unique tasks, got " .. tostring(snap.diagnostics.taskCount))
    assert(snap.today.loggedTotalMs == 1800000, "loggedTotalMs must not double-count re-opened d1")
    print("OK")
  `);
  assert.equal(out, "OK");
});

test("Track C (Service TTL & Forced Refresh): 60s TTL expiry and action='refresh' request /tasks?includeDone=true", () => {
  const out = runNoctaliaLua(`
    local TimeUtil = require("./lib/time_util.luau")
    local today = TimeUtil.getTodayDateString()
    local baseMs = 1700000000000

    _G._test_host.config.api_url = "http://127.0.0.1:3876"
    _G._test_host.config.api_token = "tok"
    _G._test_host.nowMs = baseMs

    local taskUrls = {}

    _G._test_host.httpHandler = function(req)
      if req.url:find("/health$") then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks%?includeDone=true$") then
        table.insert(taskUrls, "FULL")
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "t1", title = "Open Task", isDone = false, dueDay = today },
          }),
        }
      elseif req.url:find("/tasks$") then
        table.insert(taskUrls, "OPEN")
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "t1", title = "Open Task", isDone = false, dueDay = today },
          }),
        }
      elseif req.url:find("/task%-control/current$") then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags$") then
        return { ok = true, status = 200, body = "[]" }
      end
      error("Unexpected URL: " .. tostring(req.url))
    end

    require("./service.luau")
    assert(taskUrls[1] == "FULL")

    -- At +10s: steady-state OPEN
    _G._test_host.nowMs = baseMs + 10000
    update()
    assert(taskUrls[2] == "OPEN")

    -- At +60s: TTL expired -> FULL
    _G._test_host.nowMs = baseMs + 60000
    update()
    assert(taskUrls[3] == "FULL", "60s TTL expiry must trigger /tasks?includeDone=true")

    -- At +65s: steady-state OPEN again
    _G._test_host.nowMs = baseMs + 65000
    update()
    assert(taskUrls[4] == "OPEN")

    -- At +70s: forced refresh via panel_cmd_json -> FULL
    _G._test_host.nowMs = baseMs + 70000
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ action = "refresh", seq = 1 }))
    assert(taskUrls[5] == "FULL", "forced refresh must trigger /tasks?includeDone=true")
    print("OK")
  `);
  assert.equal(out, "OK");
});

test("Track C (Service Offline & Config Reset): offline->reconnect and onConfigChanged reset delta cache and request /tasks?includeDone=true", () => {
  const out = runNoctaliaLua(`
    local TimeUtil = require("./lib/time_util.luau")
    local today = TimeUtil.getTodayDateString()
    local baseMs = 1700000000000

    _G._test_host.config.api_url = "http://127.0.0.1:3876"
    _G._test_host.config.api_token = "tok"
    _G._test_host.nowMs = baseMs

    local online = true
    local taskUrls = {}

    _G._test_host.httpHandler = function(req)
      if not online then
        return { ok = false, status = 0, body = "" }
      end
      if req.url:find("/health$") then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks%?includeDone=true$") then
        table.insert(taskUrls, "FULL")
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "t1", title = "Open Task", isDone = false, dueDay = today },
            { id = "d1", title = "Done Task", isDone = true, dueDay = today },
          }),
        }
      elseif req.url:find("/tasks$") then
        table.insert(taskUrls, "OPEN")
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "t1", title = "Open Task", isDone = false, dueDay = today },
          }),
        }
      elseif req.url:find("/task%-control/current$") then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags$") then
        return { ok = true, status = 200, body = "[]" }
      end
      error("Unexpected URL: " .. tostring(req.url))
    end

    require("./service.luau")
    assert(taskUrls[1] == "FULL")

    -- Go offline at +5s
    online = false
    _G._test_host.nowMs = baseMs + 5000
    update()
    local snapOffline = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snapOffline.connected == false)

    -- Reconnect at +10s (well within 60s) -> must request FULL because cache was reset on offline
    online = true
    _G._test_host.nowMs = baseMs + 10000
    update()
    assert(taskUrls[2] == "FULL", "reconnect after offline must request /tasks?includeDone=true")

    -- Steady-state poll at +15s -> OPEN
    _G._test_host.nowMs = baseMs + 15000
    update()
    assert(taskUrls[3] == "OPEN")

    -- onConfigChanged at +20s -> resets cache and requests FULL
    _G._test_host.nowMs = baseMs + 20000
    onConfigChanged()
    assert(taskUrls[4] == "FULL", "onConfigChanged must request /tasks?includeDone=true")
    print("OK")
  `);
  assert.equal(out, "OK");
});
