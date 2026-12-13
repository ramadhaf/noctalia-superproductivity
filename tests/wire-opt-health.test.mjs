import test from "node:test";
import { runNoctaliaLua } from "./helpers/run-noctalia-lua.mjs";

test("Wire Opt (Track A): initial startup probes /health once; steady-state connected polls skip /health while test_connection still probes it", () => {
  runNoctaliaLua(`
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-track-a"
    _test_host.config.poll_active_sec = 4
    _test_host.config.poll_idle_sec = 10

    local counts = { health = 0, tasks = 0, current = 0, tags = 0 }
    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        counts.health = counts.health + 1
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        counts.tasks = counts.tasks + 1
        return { ok = true, status = 200, body = "[]" }
      elseif req.url:find("/task-control/current", 1, true) then
        counts.current = counts.current + 1
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags", 1, true) then
        counts.tags = counts.tags + 1
        return { ok = true, status = 200, body = "[]" }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    -- Startup poll (connected == false): must probe /health once
    assert(loadfile(arg[1] .. "/service.luau"))()
    local snap1 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snap1.connected == true, "expected connected after startup")
    assert(counts.health == 1, "startup must call /health once, got " .. tostring(counts.health))
    assert(counts.tasks == 1 and counts.current == 1 and counts.tags == 1, "startup must fetch tasks/current/tags once")

    -- 3 steady-state polls while connected: must make 0 /health calls
    update()
    update()
    update()
    assert(counts.health == 1, "steady-state connected polls must skip /health, got " .. tostring(counts.health))
    assert(counts.tasks == 4 and counts.current == 4, "steady-state polls must still fetch tasks/current")
    assert(counts.tags == 1, "steady-state polls within 60s TTL must reuse cached /tags")

    -- test_connection probe must still call /health
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 1, action = "test_connection" }))
    assert(counts.health == 2, "test_connection must still probe /health, got " .. tostring(counts.health))
    local snapProbe = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snapProbe.diagnostics and snapProbe.diagnostics.probe and snapProbe.diagnostics.probe.ok == true, "connection probe must pass")
  `);
});

test("Wire Opt (Track A): going offline while connected skips /current and /tags, enters 20s backoff, resumes /health probing, and prunes transient errors on recovery", () => {
  runNoctaliaLua(`
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-track-a-offline"
    _test_host.config.poll_active_sec = 4
    _test_host.config.poll_idle_sec = 10

    local online = true
    local activeTaskBody = '{"id":"t1","title":"Deep work","timeSpent":60000,"timeEstimate":1800000}'
    local log = {}
    local function resetLog() log = {} end

    _test_host.httpHandler = function(req)
      table.insert(log, req.method .. " " .. req.url)
      if not online then
        return { ok = false, status = 0, body = "" }
      end
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        if req.method == "POST" then
          return { ok = false, status = 400, body = "Bad task payload" }
        end
        return { ok = true, status = 200, body = '[{"id":"t1","title":"Deep work","isDone":false,"timeSpent":60000,"timeEstimate":1800000}]' }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = activeTaskBody }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()
    local snap0 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snap0.connected == true and snap0.activeTask ~= nil and snap0.activeTask.id == "t1", "expected active connected state")
    assert(_test_host.updateIntervalMs == 4000, "expected active poll interval 4000ms")

    -- Record an unrelated API error (quick_add 400) that must survive transient offline pruning
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 10, action = "quick_add", text = "Bad task" }))
    local snapWithApiErr = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(#snapWithApiErr.errorLog == 1 and snapWithApiErr.errorLog[1].source == "quick_add", "expected 1 quick_add error")

    -- Server goes offline while connected
    online = false
    resetLog()
    update()

    assert(#log == 1, "failed connected poll on /tasks status 0 must NOT call /current or /tags; got " .. tostring(#log) .. " calls")
    assert(log[1]:find("/tasks", 1, true) ~= nil, "expected single /tasks call on offline transition, got " .. tostring(log[1]))

    local snapOffline1 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snapOffline1.connected == false, "status 0 on /tasks must set connected = false")
    assert(snapOffline1.activeTask == nil, "status 0 on /tasks must clear activeTask")
    assert(_test_host.updateIntervalMs == 20000, "offline transition must switch interval to OFFLINE_BACKOFF_MS (20000ms), got " .. tostring(_test_host.updateIntervalMs))
    assert(snapOffline1.diagnostics and snapOffline1.diagnostics.pollIntervalMs == 20000, "diagnostics.pollIntervalMs must reflect 20000ms")
    assert(#snapOffline1.errorLog == 2, "offline transition must append errorLog entry, got " .. tostring(#snapOffline1.errorLog))

    -- Next poll while offline must probe /health ONLY (not /tasks)
    resetLog()
    update()
    assert(#log == 1 and log[1]:find("/health", 1, true) ~= nil, "offline retry must probe /health only, got " .. tostring(log[1]))
    assert(_test_host.updateIntervalMs == 20000, "must remain in 20000ms offline backoff")

    -- Server recovers (idle)
    online = true
    activeTaskBody = "null"
    resetLog()
    update()

    -- Recovery poll: /health -> /tasks -> /current -> /tags (4 calls)
    assert(#log == 4, "recovery poll must call /health, /tasks, /current, /tags; got " .. tostring(#log))
    assert(log[1]:find("/health", 1, true) ~= nil, "recovery poll must start with /health")
    assert(log[2]:find("/tasks", 1, true) ~= nil, "recovery poll 2nd call must be /tasks")
    assert(log[3]:find("/task-control/current", 1, true) ~= nil, "recovery poll 3rd call must be /current")
    assert(log[4]:find("/tags", 1, true) ~= nil, "recovery poll 4th call must be /tags")

    local snapRecovered = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snapRecovered.connected == true, "expected connected = true after recovery")
    assert(snapRecovered.lastError == "", "recovery must clear lastError")
    assert(_test_host.updateIntervalMs == 10000, "recovery while idle must restore 10000ms interval, got " .. tostring(_test_host.updateIntervalMs))
    assert(#snapRecovered.errorLog == 1, "recovery must prune all transient offline errors while preserving quick_add 400, got " .. tostring(#snapRecovered.errorLog))
    assert(snapRecovered.errorLog[1].source == "quick_add" and snapRecovered.errorLog[1].status == 400, "preserved error must be quick_add 400")

    -- Steady-state poll after recovery skips /health (and /tags within 60s TTL)
    resetLog()
    update()
    assert(#log == 2, "post-recovery steady-state poll must make 2 calls (/tasks + /current), got " .. tostring(#log))
    for _, entry in ipairs(log) do
      assert(entry:find("/health", 1, true) == nil, "post-recovery poll must skip /health, got " .. entry)
    end
  `);
});

test("Wire Opt (Track A): pendingRepoll triggers after offline /tasks transition and non-zero HTTP errors keep connected state", () => {
  runNoctaliaLua(`
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-track-a-edge"
    _test_host.config.poll_active_sec = 4
    _test_host.config.poll_idle_sec = 10

    local phase = "ok"
    _test_host.httpHandler = function(req)
      if phase == "server_500" and req.url:find("/tasks", 1, true) then
        return { ok = false, status = 500, body = "Internal error" }
      end
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()

    -- HTTP 500 on /tasks while connected must NOT drop connected or skip /current + /tags
    phase = "server_500"
    update()
    local snap500 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snap500.connected == true, "HTTP 500 on /tasks must not flip connected to false")
    assert(snap500.lastError:find("500", 1, true) ~= nil, "expected HTTP 500 in lastError")

    -- Deferred /tasks status-0 failure with a queued force repoll (pendingRepoll)
    local origHttp = noctalia.http
    local deferredTasksCb = nil
    local repollUrls = {}
    noctalia.http = function(req, cb)
      if deferredTasksCb == nil and req.url:find("/tasks", 1, true) then
        deferredTasksCb = cb
        return true
      end
      table.insert(repollUrls, req.url)
      cb({ ok = false, status = 0, body = "" })
      return true
    end

    update()
    assert(deferredTasksCb ~= nil, "expected in-flight /tasks callback to be captured")
    -- Queue a forced refresh while /tasks is in-flight
    onIpc("refresh")
    -- Complete the in-flight /tasks with status 0 (offline)
    deferredTasksCb({ ok = false, status = 0, body = "" })
    noctalia.http = origHttp

    assert(#repollUrls == 1 and repollUrls[1]:find("/health", 1, true) ~= nil, "pendingRepoll after offline /tasks must probe /health, got " .. tostring(repollUrls[1]))
  `);
});
