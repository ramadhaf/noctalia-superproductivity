#!/usr/bin/env node
/**
 * Deterministic HTTP/1.1 wire-byte benchmark for noctalia-superproductivity.
 *
 * Runs the real `service.luau` + `lib/*.luau` under Lua with a fake Noctalia host
 * and counts exact HTTP/1.1 request + response wire bytes across 4 realistic scenarios:
 *   1. active_5min       — 75 polls @ 4s (15 open tasks, 60 done tasks, 10 tags, 1 active)
 *   2. idle_5min         — 30 polls @ 10s (15 open tasks, 60 done tasks, 10 tags, idle)
 *   3. mutation_burst    — connect + start + quick_add + set_done + defer + stop + 25 polls
 *   4. compact_workspace — 30 active polls @ 4s (10 open tasks, 10 done tasks, 5 tags)
 *
 * Usage:
 *   node scripts/bench-wire-bytes.mjs [--json]
 */

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const LUA_BENCH_SCRIPT = `
local NOCTALIA_ROOT = arg[1]

local function dirname(p)
  return p:match("^(.*)/[^/]+$") or "."
end

local function normpath(p)
  local parts = {}
  local isAbs = p:sub(1, 1) == "/"
  for seg in p:gmatch("[^/]+") do
    if seg == ".." then
      if #parts > 0 then table.remove(parts) end
    elseif seg ~= "." and seg ~= "" then
      table.insert(parts, seg)
    end
  end
  return (isAbs and "/" or "") .. table.concat(parts, "/")
end

local json = {}
local function is_array(t)
  local n = 0
  for k in pairs(t) do
    if type(k) ~= "number" or k < 1 or math.floor(k) ~= k then return false end
    n = n + 1
  end
  return n == #t and n > 0
end

local function escape_str(s)
  return '"' .. s:gsub('[\\\\"\\b\\f\\n\\r\\t]', {
    ['\\\\'] = '\\\\\\\\', ['"'] = '\\\\"', ['\\b'] = '\\\\b',
    ['\\f'] = '\\\\f', ['\\n'] = '\\\\n', ['\\r'] = '\\\\r', ['\\t'] = '\\\\t',
  }) .. '"'
end

function json.encode(v)
  local tv = type(v)
  if v == nil then return "null"
  elseif tv == "boolean" then return v and "true" or "false"
  elseif tv == "number" then return tostring(v)
  elseif tv == "string" then return escape_str(v)
  elseif tv == "table" then
    if is_array(v) then
      local out = {}
      for i = 1, #v do out[i] = json.encode(v[i]) end
      return "[" .. table.concat(out, ",") .. "]"
    else
      local out = {}
      for k, val in pairs(v) do
        table.insert(out, escape_str(tostring(k)) .. ":" .. json.encode(val))
      end
      return "{" .. table.concat(out, ",") .. "}"
    end
  end
  error("unsupported json type: " .. tv)
end

function json.decode(str)
  local pos = 1
  local len = #str
  local function skip_ws()
    while pos <= len and str:sub(pos, pos):match("%s") do pos = pos + 1 end
  end
  local parse_val
  local function parse_str()
    pos = pos + 1
    local out = {}
    while pos <= len do
      local c = str:sub(pos, pos)
      if c == '"' then pos = pos + 1; return table.concat(out)
      elseif c == '\\\\' then
        pos = pos + 1
        local esc = str:sub(pos, pos)
        local map = { ['"']='"', ['\\\\']='\\\\', ['/']='/', b='\\b', f='\\f', n='\\n', r='\\r', t='\\t' }
        table.insert(out, map[esc] or esc)
        pos = pos + 1
      else
        table.insert(out, c)
        pos = pos + 1
      end
    end
    error("unterminated string")
  end
  local function parse_num()
    local s, e = str:find("^-?%d+%.?%d*[eE]?[+-]?%d*", pos)
    local num = tonumber(str:sub(s, e))
    pos = e + 1
    return num
  end
  local function parse_arr()
    pos = pos + 1
    local arr = {}
    skip_ws()
    if str:sub(pos, pos) == "]" then pos = pos + 1; return arr end
    while true do
      skip_ws()
      table.insert(arr, parse_val())
      skip_ws()
      local c = str:sub(pos, pos)
      if c == "]" then pos = pos + 1; return arr
      elseif c == "," then pos = pos + 1
      else error("expected , or ] at " .. pos) end
    end
  end
  local function parse_obj()
    pos = pos + 1
    local obj = {}
    skip_ws()
    if str:sub(pos, pos) == "}" then pos = pos + 1; return obj end
    while true do
      skip_ws()
      local k = parse_str()
      skip_ws()
      assert(str:sub(pos, pos) == ":", "expected : at " .. pos)
      pos = pos + 1
      skip_ws()
      obj[k] = parse_val()
      skip_ws()
      local c = str:sub(pos, pos)
      if c == "}" then pos = pos + 1; return obj
      elseif c == "," then pos = pos + 1
      else error("expected , or } at " .. pos) end
    end
  end
  parse_val = function()
    skip_ws()
    local c = str:sub(pos, pos)
    if c == '"' then return parse_str()
    elseif c == '{' then return parse_obj()
    elseif c == '[' then return parse_arr()
    elseif str:sub(pos, pos + 3) == "true" then pos = pos + 4; return true
    elseif str:sub(pos, pos + 4) == "false" then pos = pos + 5; return false
    elseif str:sub(pos, pos + 3) == "null" then pos = pos + 4; return nil
    else return parse_num() end
  end
  local res = parse_val()
  skip_ws()
  if pos <= len then error("trailing chars in json") end
  return res
end

local function make_dataset(openCount, doneCount, tagCount, todayStr)
  local tags = {}
  for i = 1, tagCount do
    table.insert(tags, {
      id = "tag_" .. tostring(i),
      title = "WorkspaceTag" .. tostring(i),
      color = "#3daee9",
      icon = "tag",
      created = 1760000000000 + i * 1000,
    })
  end

  local openTasks = {}
  local allTasks = {}
  for i = 1, openCount do
    local t = {
      id = "open_" .. tostring(i),
      title = "Implement feature module #" .. tostring(i) .. " and verify edge cases",
      isDone = false,
      dueDay = todayStr,
      timeSpent = (i % 4) * 600000,
      timeEstimate = 1800000,
      timeSpentOnDay = { [todayStr] = (i % 4) * 600000 },
      tagIds = { "tag_" .. tostring(((i - 1) % tagCount) + 1) },
      projectId = "INBOX_PROJECT",
      subTaskIds = {},
      notes = "Detailed implementation notes and checklist for task #" .. tostring(i) .. ".",
      created = 1760000000000 + i * 60000,
    }
    table.insert(openTasks, t)
    table.insert(allTasks, t)
  end

  for i = 1, doneCount do
    local isToday = i <= math.min(5, doneCount)
    local doneDate = isToday and todayStr or "2026-12-01"
    local t = {
      id = "done_" .. tostring(i),
      title = "Completed historical deliverable #" .. tostring(i) .. " with verification",
      isDone = true,
      doneOn = doneDate,
      dueDay = doneDate,
      timeSpent = 1200000,
      timeEstimate = 1200000,
      timeSpentOnDay = { [doneDate] = 1200000 },
      tagIds = { "tag_" .. tostring(((i - 1) % tagCount) + 1) },
      projectId = "INBOX_PROJECT",
      subTaskIds = {},
      notes = "Completed task notes and archived summary for deliverable #" .. tostring(i) .. ".",
      created = 1759000000000 + i * 60000,
    }
    table.insert(allTasks, t)
  end

  return {
    tags = tags,
    openTasks = openTasks,
    allTasks = allTasks,
  }
end

local function calcReqWireBytes(req)
  local method = tostring(req.method or "GET")
  local url = tostring(req.url or "")
  local host, pathAndQuery = url:match("^https?://([^/]+)(/.*)$")
  if not host then
    host = "127.0.0.1:3876"
    pathAndQuery = "/"
  end
  local lines = {
    method .. " " .. pathAndQuery .. " HTTP/1.1",
    "Host: " .. host,
  }
  if type(req.headers) == "table" then
    for _, h in ipairs(req.headers) do
      table.insert(lines, tostring(h))
    end
  end
  local body = type(req.body) == "string" and req.body or ""
  if #body > 0 then
    table.insert(lines, "Content-Length: " .. tostring(#body))
  end
  local headerStr = table.concat(lines, "\\r\\n") .. "\\r\\n\\r\\n"
  return #headerStr + #body
end

local function calcRespWireBytes(status, body)
  local b = type(body) == "string" and body or ""
  local statusText = (status >= 200 and status < 300) and "OK" or "ERR"
  local headerStr = "HTTP/1.1 " .. tostring(status) .. " " .. statusText .. "\\r\\n"
    .. "Content-Type: application/json; charset=utf-8\\r\\n"
    .. "Content-Length: " .. tostring(#b) .. "\\r\\n\\r\\n"
  return #headerStr + #b
end

local function endpointBucket(req)
  local url = tostring(req.url or "")
  local pathAndQuery = url:match("^https?://[^/]+(/.*)$") or url
  local method = tostring(req.method or "GET")
  if method ~= "GET" then
    return method .. " " .. pathAndQuery:gsub("/tasks/[^?]+", "/tasks/:id")
  end
  return "GET " .. pathAndQuery
end

local function runScenario(name, opts)
  local _loaded = {}
  local _current_dir = NOCTALIA_ROOT

  local function make_require(baseDir)
    return function(modPath)
      local resolved = normpath(baseDir .. "/" .. modPath)
      if _loaded[resolved] ~= nil then
        return _loaded[resolved]
      end
      local prevDir = _current_dir
      _current_dir = dirname(resolved)
      local chunk, err = loadfile(resolved)
      if not chunk then
        _current_dir = prevDir
        error("Failed to load " .. resolved .. ": " .. tostring(err))
      end
      local savedReq = _G.require
      _G.require = make_require(_current_dir)
      local ok, res = pcall(chunk)
      _G.require = savedReq
      _current_dir = prevDir
      if not ok then error(res) end
      _loaded[resolved] = res
      return res
    end
  end
  _G.require = make_require(NOCTALIA_ROOT)

  local todayStr = os.date("%Y-%m-%d")
  local nowMs = os.time() * 1000
  local ds = make_dataset(opts.openCount, opts.doneCount, opts.tagCount, todayStr)
  local activeTask = opts.startActive and ds.openTasks[1] or nil
  if activeTask then
    activeTask.startedAt = nowMs - 15000
  end

  local stateStore = {}
  local watchers = {}
  local metrics = {
    name = name,
    requests = 0,
    sentBytes = 0,
    receivedBytes = 0,
    totalBytes = 0,
    byEndpoint = {},
  }

  local function recordWire(req, status, respBody)
    local sent = calcReqWireBytes(req)
    local recv = calcRespWireBytes(status, respBody)
    metrics.requests = metrics.requests + 1
    metrics.sentBytes = metrics.sentBytes + sent
    metrics.receivedBytes = metrics.receivedBytes + recv
    metrics.totalBytes = metrics.totalBytes + sent + recv

    local key = endpointBucket(req)
    local b = metrics.byEndpoint[key]
    if not b then
      b = { requests = 0, sentBytes = 0, receivedBytes = 0, totalBytes = 0 }
      metrics.byEndpoint[key] = b
    end
    b.requests = b.requests + 1
    b.sentBytes = b.sentBytes + sent
    b.receivedBytes = b.receivedBytes + recv
    b.totalBytes = b.totalBytes + sent + recv
  end

  local function rebuildTaskBodies()
    local openOnly = {}
    for _, t in ipairs(ds.allTasks) do
      if not t.isDone then
        table.insert(openOnly, t)
      end
    end
    ds.openTasks = openOnly
  end

  _G.noctalia = {
    json = json,
    getConfig = function(k)
      if k == "api_url" then return "http://127.0.0.1:3876" end
      if k == "api_token" then return "bench_token_1234567890abcdef" end
      if k == "poll_active_sec" then return 4 end
      if k == "poll_idle_sec" then return 10 end
      return nil
    end,
    getenv = function() return "" end,
    readFile = function() return nil end,
    setUpdateInterval = function() end,
    nowMs = function() return nowMs end,
    notify = function() end,
    layer = { show = function() end, hide = function() end, configure = function() end },
    state = {
      set = function(k, v)
        stateStore[k] = v
        local list = watchers[k]
        if list then
          for _, fn in ipairs(list) do fn(v) end
        end
      end,
      get = function(k) return stateStore[k] end,
      watch = function(k, fn)
        watchers[k] = watchers[k] or {}
        table.insert(watchers[k], fn)
      end,
    },
    http = function(req, cb)
      local url = tostring(req.url or "")
      local method = tostring(req.method or "GET")
      local status = 200
      local respBody = "{}"

      if url:find("/health", 1, true) then
        respBody = '{"ok":true,"status":"ok"}'
      elseif method == "GET" and url:find("/tasks?includeDone=true", 1, true) then
        respBody = json.encode({ ok = true, data = ds.allTasks })
      elseif method == "GET" and url:find("/tasks", 1, true) then
        respBody = json.encode({ ok = true, data = ds.openTasks })
      elseif method == "GET" and url:find("/task-control/current", 1, true) then
        if activeTask then
          respBody = json.encode({ ok = true, data = activeTask })
        else
          respBody = '{"ok":true,"data":null}'
        end
      elseif method == "GET" and url:find("/tags", 1, true) then
        respBody = json.encode({ ok = true, data = ds.tags })
      elseif method == "POST" and url:find("/task-control/current", 1, true) then
        local decoded = json.decode(req.body or "{}")
        for _, t in ipairs(ds.allTasks) do
          if t.id == decoded.taskId then
            activeTask = t
            activeTask.startedAt = nowMs
            break
          end
        end
        respBody = json.encode({ ok = true, data = activeTask })
      elseif method == "POST" and url:find("/task-control/stop", 1, true) then
        activeTask = nil
        respBody = '{"ok":true}'
      elseif method == "POST" and url:find("/tasks", 1, true) then
        local decoded = json.decode(req.body or "{}")
        local newTask = {
          id = "new_" .. tostring(#ds.allTasks + 1),
          title = decoded.title or "New task",
          isDone = false,
          dueDay = decoded.dueDay or todayStr,
          timeSpent = 0,
          timeEstimate = decoded.timeEstimate or 0,
          tagIds = decoded.tagIds or {},
          projectId = "INBOX_PROJECT",
          subTaskIds = {},
        }
        table.insert(ds.allTasks, newTask)
        rebuildTaskBodies()
        respBody = json.encode({ ok = true, data = newTask })
      elseif method == "PATCH" and url:find("/tasks/", 1, true) then
        local tid = url:match("/tasks/([^?]+)$")
        local decoded = json.decode(req.body or "{}")
        for _, t in ipairs(ds.allTasks) do
          if t.id == tid then
            if decoded.isDone ~= nil then
              t.isDone = decoded.isDone == true
              if t.isDone then t.doneOn = todayStr end
            end
            if decoded.dueDay ~= nil then
              t.dueDay = decoded.dueDay
            end
            break
          end
        end
        rebuildTaskBodies()
        respBody = '{"ok":true}'
      elseif method == "DELETE" and url:find("/tasks/", 1, true) then
        local tid = url:match("/tasks/([^?]+)$")
        for i, t in ipairs(ds.allTasks) do
          if t.id == tid then
            table.remove(ds.allTasks, i)
            break
          end
        end
        rebuildTaskBodies()
        respBody = '{"ok":true}'
      end

      recordWire(req, status, respBody)
      cb({ ok = true, status = status, body = respBody })
      return true
    end,
  }

  local chunk, err = loadfile(NOCTALIA_ROOT .. "/service.luau")
  assert(chunk, "failed to load service.luau: " .. tostring(err))
  chunk()

  if opts.kind == "steady" then
    for i = 1, opts.polls do
      nowMs = nowMs + opts.stepMs
      if activeTask then
        activeTask.timeSpent = (activeTask.timeSpent or 0) + opts.stepMs
      end
      _G.update()
    end
  elseif opts.kind == "mutations" then
    local seq = 1
    local function sendCmd(tbl)
      tbl.seq = seq
      seq = seq + 1
      noctalia.state.set("panel_cmd_json", json.encode(tbl))
    end
    local function stepPolls(n, stepMs)
      for _ = 1, n do
        nowMs = nowMs + stepMs
        if activeTask then
          activeTask.timeSpent = (activeTask.timeSpent or 0) + stepMs
        end
        _G.update()
      end
    end

    nowMs = nowMs + 2000
    sendCmd({ action = "start", taskId = "open_1" })
    stepPolls(5, 4000)

    nowMs = nowMs + 2000
    sendCmd({ action = "quick_add", text = "Write wire benchmark ~30m @today" })
    stepPolls(5, 4000)

    nowMs = nowMs + 2000
    sendCmd({ action = "set_done", taskId = "open_2", isDone = true })
    stepPolls(5, 4000)

    nowMs = nowMs + 2000
    sendCmd({ action = "defer", taskId = "open_3", dueDay = "2026-12-20" })
    stepPolls(5, 4000)

    nowMs = nowMs + 2000
    sendCmd({ action = "stop" })
    stepPolls(5, 10000)
  end

  return metrics
end

local scenarios = {
  runScenario("active_5min", {
    kind = "steady",
    openCount = 15,
    doneCount = 60,
    tagCount = 10,
    startActive = true,
    polls = 75,
    stepMs = 4000,
  }),
  runScenario("idle_5min", {
    kind = "steady",
    openCount = 15,
    doneCount = 60,
    tagCount = 10,
    startActive = false,
    polls = 30,
    stepMs = 10000,
  }),
  runScenario("mutation_burst", {
    kind = "mutations",
    openCount = 15,
    doneCount = 60,
    tagCount = 10,
    startActive = false,
  }),
  runScenario("compact_workspace", {
    kind = "steady",
    openCount = 10,
    doneCount = 10,
    tagCount = 5,
    startActive = true,
    polls = 30,
    stepMs = 4000,
  }),
}

local totals = { requests = 0, sentBytes = 0, receivedBytes = 0, totalBytes = 0 }
for _, s in ipairs(scenarios) do
  totals.requests = totals.requests + s.requests
  totals.sentBytes = totals.sentBytes + s.sentBytes
  totals.receivedBytes = totals.receivedBytes + s.receivedBytes
  totals.totalBytes = totals.totalBytes + s.totalBytes
end

print(json.encode({ scenarios = scenarios, totals = totals }))
`;

export function runWireBenchmark(repoRoot = REPO_ROOT) {
  const res = spawnSync("/usr/bin/lua", ["-", repoRoot], {
    input: LUA_BENCH_SCRIPT,
    encoding: "utf8",
  });
  if (res.status !== 0) {
    throw new Error(`Wire benchmark failed:\n${res.stdout || ""}\n${res.stderr || ""}`);
  }
  return JSON.parse((res.stdout || "").trim());
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const asJson = process.argv.includes("--json");
  const report = runWireBenchmark();
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const fmtKb = (b) => `${(b / 1024).toFixed(1)} KB`;
    console.log("=== HTTP Wire-Byte Benchmark (noctalia-superproductivity) ===");
    for (const s of report.scenarios) {
      console.log(
        `${s.name.padEnd(20)} reqs=${String(s.requests).padStart(4)}  sent=${fmtKb(s.sentBytes).padStart(9)}  recv=${fmtKb(s.receivedBytes).padStart(10)}  total=${fmtKb(s.totalBytes).padStart(10)}`
      );
    }
    console.log("-".repeat(76));
    console.log(
      `${"TOTAL".padEnd(20)} reqs=${String(report.totals.requests).padStart(4)}  sent=${fmtKb(report.totals.sentBytes).padStart(9)}  recv=${fmtKb(report.totals.receivedBytes).padStart(10)}  total=${fmtKb(report.totals.totalBytes).padStart(10)}`
    );
  }
}
