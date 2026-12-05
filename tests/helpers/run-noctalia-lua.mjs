import { spawnSync } from "node:child_process";
import path from "node:path";

const NOCTALIA_DIR = path.resolve(process.cwd());

// Minimal Lua 5.5 test harness that shims Noctalia v5's relative `require("./...")`
// and provides a deterministic fake `noctalia`, `barWidget`, `panel`, `ui` host
// so tests execute the real plugin `*.luau` files directly.
const LUA_HARNESS_PRELUDE = `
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

local _loaded = {}
local _current_dir = NOCTALIA_ROOT

local function make_require(baseDir)
  return function(modPath)
    if type(modPath) ~= "string" or not (modPath:sub(1, 2) == "./" or modPath:sub(1, 3) == "../") or not modPath:match("%.luau$") then
      error("require path must be relative and end in .luau: " .. tostring(modPath))
    end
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
    if not ok then
      error(res)
    end
    _loaded[resolved] = res
    return res
  end
end

_G.require = make_require(NOCTALIA_ROOT)

-- Minimal JSON encoder/decoder for behavioral tests (supports objects, arrays, strings, numbers, bools, nil)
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

_G._test_host = {
  config = {},
  env = {},
  files = {},
  stateStore = {},
  watchers = {},
  httpCalls = {},
  httpHandler = nil,
  updateIntervalMs = nil,
  nowMs = nil,
  toggledPanels = {},
  notifyCalls = {},
  clipboardCalls = {},
  clipboardOk = true,
  layerCalls = { shown = {}, hidden = {}, configured = {} },
  bar = { glyph = nil, text = nil, tooltip = nil, renderCount = 0 },
  panel = { lastTree = nil, wantsSecondTicks = false, renderCount = 0 },
  desktopWidget = { lastTree = nil, wantsSecondTicks = false, renderCount = 0 },
  layer = { lastTree = nil, renderCount = 0 },
}

_G.noctalia = {
  json = json,
  getConfig = function(k) return _G._test_host.config[k] end,
  getenv = function(k) return _G._test_host.env[k] end,
  readFile = function(p) return _G._test_host.files[p] end,
  setUpdateInterval = function(ms) _G._test_host.updateIntervalMs = ms end,
  nowMs = function()
    if type(_G._test_host.nowMs) == "number" then
      return _G._test_host.nowMs
    end
    return os.time() * 1000
  end,
  togglePanel = function(id) table.insert(_G._test_host.toggledPanels, id) end,
  notify = function(title, body, options)
    table.insert(_G._test_host.notifyCalls, { title = title, body = body, options = options })
  end,
  copyToClipboard = function(text, mime)
    table.insert(_G._test_host.clipboardCalls, { text = text, mime = mime })
    return _G._test_host.clipboardOk == true
  end,
  getColor = function(role)
    local palette = {
      primary = "#3daee9",
      on_primary = "#11111b",
      primary_container = "#1e3a5f",
      on_primary_container = "#cde5ff",
      surface = "#1e1e2e",
      surface_container = "#262637",
      surface_container_high = "#313244",
      surface_variant = "#45475a",
      on_surface = "#cdd6f4",
      on_surface_variant = "#a6adc8",
      outline = "#6c7086",
      outline_variant = "#45475a",
      secondary = "#89b4fa",
      secondary_container = "#313244",
      on_secondary_container = "#cdd6f4",
      error = "#f38ba8",
      error_container = "#4c1d2b",
      on_error_container = "#f38ba8",
    }
    return palette[role]
  end,
  http = function(req, cb)
    table.insert(_G._test_host.httpCalls, req)
    if _G._test_host.httpHandler then
      local res = _G._test_host.httpHandler(req)
      if res == false then return false end
      if res ~= nil then cb(res) end
      return true
    end
    cb({ ok = true, status = 200, body = "{}" })
    return true
  end,
  state = {
    set = function(k, v)
      _G._test_host.stateStore[k] = v
      local list = _G._test_host.watchers[k]
      if list then
        for _, fn in ipairs(list) do fn(v) end
      end
    end,
    get = function(k) return _G._test_host.stateStore[k] end,
    watch = function(k, fn)
      _G._test_host.watchers[k] = _G._test_host.watchers[k] or {}
      table.insert(_G._test_host.watchers[k], fn)
    end,
  },
  layer = {
    show = function(id)
      table.insert(_G._test_host.layerCalls.shown, id)
    end,
    hide = function(id)
      table.insert(_G._test_host.layerCalls.hidden, id)
    end,
    configure = function(id, opts)
      table.insert(_G._test_host.layerCalls.configured, { id = id, opts = opts })
    end,
  },
}

_G.barWidget = {
  setGlyph = function(g) _G._test_host.bar.glyph = g end,
  setText = function(t)
    _G._test_host.bar.text = t
    _G._test_host.bar.renderCount = _G._test_host.bar.renderCount + 1
  end,
  setTooltip = function(tt) _G._test_host.bar.tooltip = tt end,
}

_G.panel = {
  render = function(tree)
    _G._test_host.panel.lastTree = tree
    _G._test_host.panel.renderCount = _G._test_host.panel.renderCount + 1
  end,
  setWantsSecondTicks = function(b) _G._test_host.panel.wantsSecondTicks = b end,
  close = function() _G._test_host.panel.closed = true end,
}

_G.desktopWidget = {
  render = function(tree)
    _G._test_host.desktopWidget.lastTree = tree
    _G._test_host.desktopWidget.renderCount = _G._test_host.desktopWidget.renderCount + 1
  end,
  setWantsSecondTicks = function(b) _G._test_host.desktopWidget.wantsSecondTicks = b end,
}

_G.layer = {
  render = function(tree)
    _G._test_host.layer.lastTree = tree
    _G._test_host.layer.renderCount = _G._test_host.layer.renderCount + 1
  end,
}

local function mkNode(kind)
  return function(props, children)
    return { kind = kind, props = props or {}, children = children or {} }
  end
end

_G.ui = {
  column = mkNode("column"),
  row = mkNode("row"),
  box = mkNode("box"),
  scroll = mkNode("scroll"),
  label = mkNode("label"),
  button = mkNode("button"),
  input = mkNode("input"),
  glyph = mkNode("glyph"),
  progress = mkNode("progress"),
  separator = mkNode("separator"),
  spacer = mkNode("spacer"),
}
`;

export function runNoctaliaLua(scriptBody) {
  const fullScript = `${LUA_HARNESS_PRELUDE}\n${scriptBody}\n`;
  const result = spawnSync("/usr/bin/lua", ["-", NOCTALIA_DIR], {
    input: fullScript,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(
      `Lua test failed (exit ${result.status}):\nSTDOUT:\n${result.stdout || ""}\nSTDERR:\n${result.stderr || ""}`
    );
  }
  return (result.stdout || "").trim();
}
