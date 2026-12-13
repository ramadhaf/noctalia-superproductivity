import test from "node:test";
import assert from "node:assert/strict";
import { runWireBenchmark } from "../scripts/bench-wire-bytes.mjs";
import { runNoctaliaLua } from "./helpers/run-noctalia-lua.mjs";

// Recorded baseline before wire-byte optimizations (PR #1 at commit a291cfb)
const BASELINE_TOTAL_BYTES = {
  active_5min: 2312704,
  idle_5min: 931020,
  mutation_burst: 947404,
  compact_workspace: 280473,
  total: 4471601,
};

test("Wire-Byte Benchmark: achieves >= 20% total wire-byte reduction across all scenarios vs baseline", () => {
  const report = runWireBenchmark();
  assert.ok(Array.isArray(report.scenarios) && report.scenarios.length === 4, "expected 4 benchmark scenarios");

  const names = report.scenarios.map((s) => s.name);
  assert.deepEqual(names, ["active_5min", "idle_5min", "mutation_burst", "compact_workspace"]);

  for (const s of report.scenarios) {
    assert.ok(s.requests > 0, `${s.name}: expected >0 requests`);
    assert.ok(s.sentBytes > 0, `${s.name}: expected >0 sentBytes`);
    assert.ok(s.receivedBytes > 0, `${s.name}: expected >0 receivedBytes`);
    assert.equal(s.totalBytes, s.sentBytes + s.receivedBytes, `${s.name}: totalBytes must equal sent + received`);

    const baseline = BASELINE_TOTAL_BYTES[s.name];
    const reduction = 1 - s.totalBytes / baseline;
    assert.ok(
      reduction >= 0.2,
      `${s.name}: expected >= 20% wire-byte reduction vs baseline (${baseline} B), got ${(reduction * 100).toFixed(1)}% (${s.totalBytes} B)`
    );
  }

  const totalReduction = 1 - report.totals.totalBytes / BASELINE_TOTAL_BYTES.total;
  assert.ok(
    totalReduction >= 0.2,
    `TOTAL: expected >= 20% wire-byte reduction vs baseline (${BASELINE_TOTAL_BYTES.total} B), got ${(totalReduction * 100).toFixed(1)}% (${report.totals.totalBytes} B)`
  );
});

test("Wire Opt (Track D): targeted post-mutation sync skips /tags and /tasks?includeDone=true on start/stop/defer/quick_add, refreshes full tasks on set_done/delete", () => {
  runNoctaliaLua(`
    local TimeUtil = require("./lib/time_util.luau")
    local today = TimeUtil.getTodayDateString()
    local baseMs = 1700000000000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-track-d"

    local gets = {}
    local function resetGets() gets = {} end

    _test_host.httpHandler = function(req)
      if req.method == "GET" then
        local p = req.url:match("^https?://[^/]+(/.*)$") or req.url
        table.insert(gets, p)
      end
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.method == "GET" and req.url:find("/tasks?includeDone=true", 1, true) then
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "t1", title = "Open 1", isDone = false, dueDay = today },
            { id = "t2", title = "Open 2", isDone = false, dueDay = today },
            { id = "d1", title = "Done 1", isDone = true, doneOn = today, dueDay = today },
          }),
        }
      elseif req.method == "GET" and req.url:find("/tasks", 1, true) then
        return {
          ok = true,
          status = 200,
          body = noctalia.json.encode({
            { id = "t1", title = "Open 1", isDone = false, dueDay = today },
            { id = "t2", title = "Open 2", isDone = false, dueDay = today },
          }),
        }
      elseif req.method == "GET" and req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      elseif req.method == "GET" and req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = '[{"id":"tag1","title":"Work"}]' }
      end
      return { ok = true, status = 200, body = '{"ok":true}' }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()

    local function hasGet(path)
      for _, g in ipairs(gets) do
        if g == path then return true end
      end
      return false
    end

    -- start: must fetch /tasks (open) + /task-control/current only (no /health, /tags, or includeDone)
    resetGets()
    _test_host.nowMs = baseMs + 2000
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 1, action = "start", taskId = "t1" }))
    assert(hasGet("/tasks") and not hasGet("/tasks?includeDone=true"), "start should use open-only /tasks")
    assert(hasGet("/task-control/current"), "start should fetch /task-control/current")
    assert(not hasGet("/tags") and not hasGet("/health"), "start should skip /tags and /health")

    -- quick_add: open-only /tasks + /current, no /tags or /health
    resetGets()
    _test_host.nowMs = baseMs + 4000
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 2, action = "quick_add", text = "New task @today" }))
    assert(hasGet("/tasks") and not hasGet("/tasks?includeDone=true"), "quick_add should use open-only /tasks")
    assert(not hasGet("/tags") and not hasGet("/health"), "quick_add should skip /tags and /health")

    -- set_done: MUST fetch /tasks?includeDone=true, still skips /tags and /health
    resetGets()
    _test_host.nowMs = baseMs + 6000
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 3, action = "set_done", taskId = "t2", isDone = true }))
    assert(hasGet("/tasks?includeDone=true"), "set_done must fetch /tasks?includeDone=true")
    assert(not hasGet("/tags") and not hasGet("/health"), "set_done should skip /tags and /health")

    -- manual refresh: MUST still force both /tasks?includeDone=true and /tags
    resetGets()
    _test_host.nowMs = baseMs + 8000
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 4, action = "refresh" }))
    assert(hasGet("/tasks?includeDone=true"), "manual refresh must force /tasks?includeDone=true")
    assert(hasGet("/tags"), "manual refresh must force /tags")
  `);
});
