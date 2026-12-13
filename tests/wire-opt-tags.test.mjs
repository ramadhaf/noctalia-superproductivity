import test from "node:test";
import { runNoctaliaLua } from "./helpers/run-noctalia-lua.mjs";

test("Tags TTL Cache (Service): first poll fetches /tags, steady-state polls within 60s skip /tags while preserving snapshot.tags and CPU budget order", () => {
  runNoctaliaLua(`
    local todayStr = os.date("%Y-%m-%d")
    local baseMs = 1700000000000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-tags-ttl"

    local tagFetchCount = 0
    local pollOrder = {}
    local snapshotWrittenAtStep = nil

    local origStateSet = noctalia.state.set
    noctalia.state.set = function(k, v)
      if k == "snapshot_json" then
        snapshotWrittenAtStep = pollOrder[#pollOrder]
      end
      return origStateSet(k, v)
    end

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        table.insert(pollOrder, "health")
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        table.insert(pollOrder, "tasks")
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "t1", title = "Task 1", dueDay = todayStr, isDone = false, tagIds = { "tag-work" } },
          }),
        }
      elseif req.url:find("/task-control/current", 1, true) then
        table.insert(pollOrder, "current")
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags", 1, true) then
        tagFetchCount = tagFetchCount + 1
        table.insert(pollOrder, "tags")
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "TODAY", title = "Today" },
            { id = "tag-work", title = "Work" },
            { id = "tag-home", title = "Home" },
          }),
        }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    -- Startup poll (t = 0) must fetch /tags
    assert(loadfile(arg[1] .. "/service.luau"))()
    assert(tagFetchCount == 1, "expected 1 /tags fetch on startup, got " .. tostring(tagFetchCount))
    assert(snapshotWrittenAtStep == "tags", "initial snapshot must publish after /tags")

    local snap1 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snap1.connected == true, "expected connected=true")
    assert(#snap1.tags == 2, "expected 2 non-TODAY tags on startup, got " .. tostring(#snap1.tags))
    assert(snap1.tags[1].id == "tag-work" and snap1.tags[1].title == "Work")

    -- Steady-state polls within 60s (t = 10s, t = 59.999s) must skip /tags
    pollOrder = {}
    snapshotWrittenAtStep = nil
    _test_host.nowMs = baseMs + 10000
    update()
    assert(tagFetchCount == 1, "expected /tags skipped at +10s, got count " .. tostring(tagFetchCount))
    assert(#pollOrder == 3, "expected exactly 3 HTTP calls when /tags skipped, got " .. tostring(#pollOrder))
    assert(pollOrder[1] == "health" and pollOrder[2] == "tasks" and pollOrder[3] == "current",
      "expected health -> tasks -> current order when /tags skipped")

    -- Change task title so snapshot republishes while /tags is skipped, confirming publishSnapshot runs in /current callback
    _test_host.nowMs = baseMs + 59999
    pollOrder = {}
    snapshotWrittenAtStep = nil
    local origHandler = _test_host.httpHandler
    _test_host.httpHandler = function(req)
      if req.url:find("/tasks", 1, true) then
        table.insert(pollOrder, "tasks")
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "t1", title = "Task 1 Updated", dueDay = todayStr, isDone = false, tagIds = { "tag-work" } },
          }),
        }
      end
      return origHandler(req)
    end
    update()
    assert(tagFetchCount == 1, "expected /tags still skipped at +59999ms, got " .. tostring(tagFetchCount))
    assert(snapshotWrittenAtStep == "current", "snapshot must publish inside /current callback when /tags skipped, got " .. tostring(snapshotWrittenAtStep))

    local snap2 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(#snap2.tags == 2, "cached tags must be preserved in snapshot, got " .. tostring(#snap2.tags))
    assert(snap2.tags[1].title == "Work" and snap2.tags[2].title == "Home")
    assert(snap2.today.queued[1].title == "Task 1 Updated")
  `);
});

test("Tags TTL Cache (Service): poll after >= 60000ms re-fetches /tags and publishes updated tags", () => {
  runNoctaliaLua(`
    local baseMs = 1700000000000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-tags-expiry"

    local tagFetchCount = 0
    local tagsBody = noctalia.json.encode({ { id = "t-a", title = "Alpha" } })

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags", 1, true) then
        tagFetchCount = tagFetchCount + 1
        return { ok = true, status = 200, body = tagsBody }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()
    assert(tagFetchCount == 1, "expected initial /tags fetch")

    -- Server updates tags
    tagsBody = noctalia.json.encode({
      { id = "t-a", title = "Alpha" },
      { id = "t-b", title = "Beta" },
    })

    -- Poll at +59999ms: still within TTL
    _test_host.nowMs = baseMs + 59999
    update()
    assert(tagFetchCount == 1, "expected /tags skipped at +59999ms")

    -- Poll at +60000ms: TTL expired, must re-fetch /tags and publish updated tags
    _test_host.nowMs = baseMs + 60000
    update()
    assert(tagFetchCount == 2, "expected /tags re-fetched at +60000ms, got " .. tostring(tagFetchCount))

    local snap = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(#snap.tags == 2, "expected 2 updated tags in snapshot, got " .. tostring(#snap.tags))
    assert(snap.tags[2].id == "t-b" and snap.tags[2].title == "Beta")

    -- Next poll at +70000ms (10s after refresh): must skip /tags again
    _test_host.nowMs = baseMs + 70000
    update()
    assert(tagFetchCount == 2, "expected /tags skipped 10s after TTL refresh, got " .. tostring(tagFetchCount))
  `);
});

test("Tags TTL Cache (Service): forced refresh immediately re-fetches /tags within 60s TTL window", () => {
  runNoctaliaLua(`
    local baseMs = 1700000000000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-tags-force"

    local tagFetchCount = 0
    local tagsBody = noctalia.json.encode({ { id = "t-1", title = "Initial" } })

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags", 1, true) then
        tagFetchCount = tagFetchCount + 1
        return { ok = true, status = 200, body = tagsBody }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()
    assert(tagFetchCount == 1, "expected initial /tags fetch")

    tagsBody = noctalia.json.encode({ { id = "t-1", title = "Refreshed" } })

    -- Force refresh via panel_cmd_json only 5s later
    _test_host.nowMs = baseMs + 5000
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ seq = 1, action = "refresh" }))
    assert(tagFetchCount == 2, "expected forced refresh to re-fetch /tags within TTL, got " .. tostring(tagFetchCount))

    local snap = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(#snap.tags == 1 and snap.tags[1].title == "Refreshed", "expected refreshed tag title")

    -- Regular poll 5s later (baseMs + 10000) should use the fresh TTL from baseMs + 5000
    _test_host.nowMs = baseMs + 10000
    update()
    assert(tagFetchCount == 2, "expected regular poll after forced refresh to skip /tags, got " .. tostring(tagFetchCount))

    -- IPC refresh also forces /tags fetch
    _test_host.nowMs = baseMs + 15000
    onIpc("refresh", "")
    assert(tagFetchCount == 3, "expected IPC refresh to re-fetch /tags, got " .. tostring(tagFetchCount))
  `);
});

test("Tags TTL Cache (Service): offline -> reconnect and onConfigChanged reset TTL and re-fetch /tags", () => {
  runNoctaliaLua(`
    local baseMs = 1700000000000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-tags-offline"

    local healthy = true
    local tagFetchCount = 0
    local tagsBody = noctalia.json.encode({ { id = "t-1", title = "BeforeOffline" } })

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        if not healthy then
          return { ok = false, status = 0, error = "connection refused" }
        end
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags", 1, true) then
        tagFetchCount = tagFetchCount + 1
        return { ok = true, status = 200, body = tagsBody }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()
    assert(tagFetchCount == 1, "expected initial /tags fetch")

    -- Go offline 5s later
    healthy = false
    _test_host.nowMs = baseMs + 5000
    update()
    local offlineSnap = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(offlineSnap.connected == false, "expected offline state")
    assert(tagFetchCount == 1, "must not fetch /tags while offline")

    -- Reconnect 10s later (still well within original 60s window) -> must re-fetch /tags
    healthy = true
    tagsBody = noctalia.json.encode({ { id = "t-2", title = "AfterReconnect" } })
    _test_host.nowMs = baseMs + 15000
    update()
    assert(tagFetchCount == 2, "expected /tags re-fetched on reconnect, got " .. tostring(tagFetchCount))

    local recoveredSnap = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(recoveredSnap.connected == true, "expected reconnected state")
    assert(#recoveredSnap.tags == 1 and recoveredSnap.tags[1].title == "AfterReconnect")

    -- onConfigChanged resets TTL and re-fetches /tags immediately
    tagsBody = noctalia.json.encode({ { id = "t-3", title = "AfterConfigChange" } })
    _test_host.nowMs = baseMs + 20000
    onConfigChanged()
    assert(tagFetchCount == 3, "expected /tags re-fetched on onConfigChanged, got " .. tostring(tagFetchCount))
    local cfgSnap = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(#cfgSnap.tags == 1 and cfgSnap.tags[1].title == "AfterConfigChange")
  `);
});

test("Tags TTL Cache (Service): failed /tags fetch does not poison TTL cache and retries on next poll", () => {
  runNoctaliaLua(`
    local baseMs = 1700000000000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-tags-fail"

    local failTags = true
    local tagFetchCount = 0

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags", 1, true) then
        tagFetchCount = tagFetchCount + 1
        if failTags then
          return { ok = false, status = 500, body = "internal server error" }
        end
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({ { id = "t-ok", title = "Recovered" } }),
        }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    -- Startup poll: /tags fails with 500 -> TTL must NOT be set
    assert(loadfile(arg[1] .. "/service.luau"))()
    assert(tagFetchCount == 1, "expected 1st /tags attempt on startup")

    -- Next poll 5s later: must retry /tags (and still fails)
    _test_host.nowMs = baseMs + 5000
    update()
    assert(tagFetchCount == 2, "expected 2nd /tags attempt after prior failure, got " .. tostring(tagFetchCount))

    -- Now /tags succeeds at +10s
    failTags = false
    _test_host.nowMs = baseMs + 10000
    update()
    assert(tagFetchCount == 3, "expected 3rd /tags attempt to succeed, got " .. tostring(tagFetchCount))

    local snap = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(#snap.tags == 1 and snap.tags[1].title == "Recovered", "expected recovered tags in snapshot")

    -- Subsequent poll 5s later (+15s): TTL is now populated, so /tags must be skipped
    _test_host.nowMs = baseMs + 15000
    update()
    assert(tagFetchCount == 3, "expected /tags skipped once fetch succeeded, got " .. tostring(tagFetchCount))

    -- Also verify that a failed forced refresh after an expired TTL does not poison TTL
    failTags = true
    _test_host.nowMs = baseMs + 10000 + 60000
    update()
    assert(tagFetchCount == 4, "expected expired TTL to retry /tags")

    -- Since that fetch failed, next poll 5s later must retry again (not wait another 60s)
    failTags = false
    _test_host.nowMs = baseMs + 10000 + 65000
    update()
    assert(tagFetchCount == 5, "expected retry 5s after failed TTL refresh, got " .. tostring(tagFetchCount))
  `);
});
