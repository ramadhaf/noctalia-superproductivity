import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { runNoctaliaLua } from "./helpers/run-noctalia-lua.mjs";

const NOCTALIA_DIR = path.resolve(process.cwd());
const MANIFEST_PATH = path.join(NOCTALIA_DIR, "plugin.toml");
const TRANSLATIONS_PATH = path.join(NOCTALIA_DIR, "translations/en.json");
const NOCTALIA_BIN = "/usr/bin/noctalia";

const IGNORED_DIRS = new Set([".git", "node_modules", "tests", "spec"]);

function listLuauFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      out.push(...listLuauFiles(path.join(dir, entry.name)));
    } else if (entry.name.endsWith(".luau") && !entry.name.endsWith(".d.luau")) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

test("Noctalia v5 plugin: plugin.toml declares required metadata, plugin_api >= 31, and valid entry files", () => {
  assert.ok(fs.existsSync(MANIFEST_PATH), "plugin.toml must exist");
  const toml = fs.readFileSync(MANIFEST_PATH, "utf8");

  assert.match(toml, /^id\s*=\s*"[^/]+\/[^"]+"/m, "plugin.toml must declare canonical author/plugin id");
  const apiMatch = toml.match(/^plugin_api\s*=\s*(\d+)/m);
  assert.ok(apiMatch, "plugin.toml must declare numeric plugin_api");
  assert.ok(Number(apiMatch[1]) >= 31, "plugin_api must be >= 31 for require(), argv runAsync, and getColor()");

  assert.match(toml, /^\[\[service\]\]/m, "plugin.toml must declare a [[service]] entry");
  assert.match(toml, /^\[\[widget\]\]/m, "plugin.toml must declare a [[widget]] entry");
  assert.match(toml, /^\[\[panel\]\]/m, "plugin.toml must declare a [[panel]] entry");

  const entryMatches = [...toml.matchAll(/^entry\s*=\s*"([^"]+)"/gm)];
  assert.ok(entryMatches.length >= 3, "plugin.toml must declare entry scripts for service, widget, and panel");
  for (const match of entryMatches) {
    const entryFile = path.join(NOCTALIA_DIR, match[1]);
    assert.ok(fs.existsSync(entryFile), `Declared entry "${match[1]}" must exist`);
  }
});

test("Noctalia v5 plugin: translations/en.json covers all setting label_key and description_key entries", () => {
  const toml = fs.readFileSync(MANIFEST_PATH, "utf8");
  const translations = JSON.parse(fs.readFileSync(TRANSLATIONS_PATH, "utf8"));

  const keyMatches = [...toml.matchAll(/^(?:label_key|description_key)\s*=\s*"([^"]+)"/gm)];
  assert.ok(keyMatches.length > 0, "plugin.toml must declare localized setting keys");
  for (const match of keyMatches) {
    assert.equal(
      typeof translations[match[1]],
      "string",
      `translations/en.json must define "${match[1]}"`
    );
    assert.ok(translations[match[1]].trim().length > 0, `translations/en.json["${match[1]}"] must be non-empty`);
  }
});

test("Noctalia v5 plugin: all Luau require() calls use relative .luau paths that resolve", () => {
  const luauFiles = listLuauFiles(NOCTALIA_DIR);
  assert.ok(luauFiles.length >= 7, "noctalia/ must contain entry scripts and lib modules");

  for (const filePath of luauFiles) {
    const src = fs.readFileSync(filePath, "utf8");
    for (const match of src.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g)) {
      const target = match[1];
      assert.match(
        target,
        /^\.\.?\/.+\.luau$/,
        `${path.relative(NOCTALIA_DIR, filePath)}: require("${target}") must be relative and end in .luau`
      );
      const resolved = path.resolve(path.dirname(filePath), target);
      assert.ok(
        fs.existsSync(resolved),
        `${path.relative(NOCTALIA_DIR, filePath)}: require("${target}") target must exist`
      );
    }
  }
});

test("Noctalia v5 plugin: widget does not mix barWidget.render with imperative setText/setGlyph", () => {
  const widgetSrc = fs.readFileSync(path.join(NOCTALIA_DIR, "widget.luau"), "utf8");
  const usesDeclarative = /\bbarWidget\.render\s*\(/.test(widgetSrc);
  const usesImperative = /\bbarWidget\.(?:setText|setGlyph)\s*\(/.test(widgetSrc);
  assert.notEqual(
    usesDeclarative && usesImperative,
    true,
    "widget.luau must not mix barWidget.render() with imperative barWidget.setText/setGlyph"
  );
});

test("Noctalia v5 plugin: API client enforces URL & Bearer-token guards and UI avoids hardcoded hex colors", () => {
  const apiSrc = fs.readFileSync(path.join(NOCTALIA_DIR, "lib/api.luau"), "utf8");
  assert.match(apiSrc, /TimeUtil\.validateHttpUrl\(/, "api.luau must validate base URLs via TimeUtil.validateHttpUrl");
  assert.match(
    apiSrc,
    /TimeUtil\.isSafeForBearerToken\(/,
    "api.luau must enforce TimeUtil.isSafeForBearerToken before sending Authorization header"
  );
  assert.match(apiSrc, /pcall\(noctalia\.http\b/, "api.luau must wrap noctalia.http in pcall");
  assert.match(
    apiSrc,
    /"\/task-control\/stop"[\s\S]*?"\{\}"/,
    "stopTracking must pass raw '{}' JSON string to avoid Lua empty-table array ambiguity"
  );

  const timeUtilSrc = fs.readFileSync(path.join(NOCTALIA_DIR, "lib/time_util.luau"), "utf8");
  assert.match(timeUtilSrc, /\[\?#\]/, "validateHttpUrl must reject query strings and fragments");
  assert.match(timeUtilSrc, /0:0:0:0:0:0:0:1/, "isSafeForBearerToken must support expanded IPv6 loopback");

  const serviceSrc = fs.readFileSync(path.join(NOCTALIA_DIR, "service.luau"), "utf8");
  assert.match(serviceSrc, /panel_cmd_json/, "service.luau must watch dedicated panel_cmd_json channel");
  assert.match(serviceSrc, /widget_cmd_json/, "service.luau must watch dedicated widget_cmd_json channel");

  for (const filePath of listLuauFiles(NOCTALIA_DIR)) {
    const src = fs.readFileSync(filePath, "utf8");
    assert.doesNotMatch(src, /===|!==/, `${path.relative(NOCTALIA_DIR, filePath)} must not contain JS === or !== operators`);
  }

  for (const uiFile of ["panel.luau", "widget.luau"]) {
    const src = fs.readFileSync(path.join(NOCTALIA_DIR, uiFile), "utf8");
    assert.doesNotMatch(
      src,
      /["']#[0-9a-fA-F]{3,8}["']/,
      `${uiFile} must use noctalia.getColor(...) instead of hardcoded hex color literals`
    );
  }
});

test("Noctalia v5 plugin: official noctalia plugins lint reports 0 errors and 0 warnings", { skip: !fs.existsSync(NOCTALIA_BIN) }, () => {
  const res = spawnSync(NOCTALIA_BIN, ["plugins", "lint", NOCTALIA_DIR], { encoding: "utf8" });
  assert.equal(res.status, 0, `noctalia plugins lint failed:\n${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout, /0 errors, 0 warnings/);
});

test("Slice 1 (TimeUtil): validates URLs, blocks Bearer token spoofing, validates dates, and truncates UTF-8 safely", () => {
  runNoctaliaLua(`
    local TimeUtil = require("./lib/time_util.luau")

    -- URL validation
    assert(TimeUtil.validateHttpUrl("HTTP://127.0.0.1:3876///", "") == "http://127.0.0.1:3876")
    assert(TimeUtil.validateHttpUrl("https://sp.example.com/api/", "") == "https://sp.example.com/api")
    assert(TimeUtil.validateHttpUrl("http://127.0.0.1:3876?x=1", "") == "")
    assert(TimeUtil.validateHttpUrl("http://127.0.0.1:3876#frag", "") == "")
    assert(TimeUtil.validateHttpUrl("http://127.0.0.1:3876/api?x=1", "") == "")
    assert(TimeUtil.validateHttpUrl("http://127.0.0.1:3876/api#frag", "") == "")
    assert(TimeUtil.validateHttpUrl("http://user@127.0.0.1:3876", "") == "")
    assert(TimeUtil.validateHttpUrl("http://[::1].evil.com", "") == "")
    assert(TimeUtil.validateHttpUrl("http://127.0.0.1:evil.com", "") == "")
    assert(TimeUtil.validateHttpUrl("http://127.0.0.1:99999", "") == "")
    assert(TimeUtil.validateHttpUrl("file:///etc/passwd", "http://127.0.0.1:3876") == "")
    assert(TimeUtil.validateHttpUrl("", "http://127.0.0.1:3876/") == "http://127.0.0.1:3876")

    -- Bearer token safety
    assert(TimeUtil.isSafeForBearerToken("http://127.0.0.1:3876") == true)
    assert(TimeUtil.isSafeForBearerToken("http://localhost:3876") == true)
    assert(TimeUtil.isSafeForBearerToken("http://[::1]:3876") == true)
    assert(TimeUtil.isSafeForBearerToken("http://[0:0:0:0:0:0:0:1]:3876") == true)
    assert(TimeUtil.isSafeForBearerToken("https://sp.example.com") == true)
    assert(TimeUtil.isSafeForBearerToken("http://[::1].evil.com") == false)
    assert(TimeUtil.isSafeForBearerToken("http://127.0.0.1:evil.com") == false)
    assert(TimeUtil.isSafeForBearerToken("http://192.168.1.50:3876") == false)

    -- Calendar date validation
    assert(TimeUtil.isValidIsoDateString("2026-02-28") == true)
    assert(TimeUtil.isValidIsoDateString("2026-02-31") == false)
    assert(TimeUtil.isValidIsoDateString("0000-01-01") == false)
    assert(TimeUtil.nextLocalDateString("2026-02-28") == "2026-03-01")
    assert(TimeUtil.previousLocalDateString("2026-03-01") == "2026-02-28")

    -- UTF-8 safe truncation & Bearer redaction
    local truncated = TimeUtil.truncateUtf8("hello 🚀 world", 7, "…")
    assert(truncated == "hello 🚀…", "got: " .. truncated)
    assert(utf8.len(truncated) ~= nil, "truncated string must remain valid UTF-8")
    local redacted = TimeUtil.sanitizeErrorSnippet("Authorization: Bearer secret_tok.123\\nline2", 60)
    assert(not redacted:find("secret_tok", 1, true))
    assert(redacted:find("Bearer [REDACTED]", 1, true) ~= nil)
  `);
});

test("Slice 2 (DayView): partitions Today/Yesterday, prevents 2x subtask logging, preserves active subtask, and sorts active first", () => {
  runNoctaliaLua(`
    local DayView = require("./lib/day_view.luau")

    local tasks = {
      {
        id = "p1",
        title = "Parent\\nTask",
        dueDay = "2026-06-10",
        isDone = false,
        timeSpent = 1800000,
        timeEstimate = 3600000,
        timeSpentOnDay = { ["2026-06-10"] = 1800000 },
      },
      {
        id = "s1",
        parentId = "p1",
        title = "Subtask 1",
        dueDay = "2026-06-10",
        isDone = false,
        timeSpent = 1800000,
        timeEstimate = 1800000,
        timeSpentOnDay = { ["2026-06-10"] = 1800000 },
      },
      {
        id = "overdue1",
        title = "Overdue item",
        dueDay = "2026-06-08",
        isDone = false,
        timeSpent = 0,
        timeEstimate = 600000,
      },
      {
        id = "doneToday",
        title = "Finished",
        dueDay = "2026-06-09",
        isDone = true,
        doneOn = "2026-06-10",
        timeSpent = 900000,
        timeSpentOnDay = { ["2026-06-10"] = 900000, ["2026-06-09"] = 300000 },
      },
    }

    -- When parent is not active, subtask s1 is deduped and NOT double-counted in loggedTotalMs
    local snap = DayView.buildDaySnapshot(tasks, "overdue1", 120000, "today", "2026-06-10")
    assert(snap.queuedCount == 2, "expected 2 queued, got " .. tostring(snap.queuedCount))
    assert(snap.queued[1].id == "overdue1", "active task must sort first")
    assert(snap.queued[1].isOverdue == true)
    assert(snap.queued[2].title == "Parent Task", "newlines must be sanitized")
    assert(snap.doneCount == 1)
    -- loggedTotalMs: p1 (1800000) + overdue1 fallback (120000) + doneToday (900000) = 2820000 (no 2x s1!)
    assert(snap.loggedTotalMs == 2820000, "expected 2820000, got " .. tostring(snap.loggedTotalMs))

    -- When subtask s1 IS active, it must be preserved in queued
    local activeSubSnap = DayView.buildDaySnapshot(tasks, "s1", 1900000, "today", "2026-06-10")
    assert(activeSubSnap.queued[1].id == "s1", "active subtask must be preserved and sorted first")
    -- loggedTotalMs must NOT double-count s1's base 1800000 already aggregated on p1:
    -- p1 (1800000) + s1 live delta (100000) + doneToday (900000) = 2800000
    assert(activeSubSnap.loggedTotalMs == 2800000, "expected 2800000 without subtask double-count, got " .. tostring(activeSubSnap.loggedTotalMs))

    -- When active subtask's parent is NOT in Today, its own logged time & remaining time count normally
    local orphanSubTasks = {
      {
        id = "p-future",
        title = "Future Parent",
        dueDay = "2026-06-20",
        isDone = false,
        timeSpent = 600000,
        timeEstimate = 1200000,
        timeSpentOnDay = { ["2026-06-10"] = 600000 },
      },
      {
        id = "s-active",
        parentId = "p-future",
        title = "Active Subtask of Future Parent",
        isDone = false,
        timeSpent = 600000,
        timeEstimate = 1200000,
        timeSpentOnDay = { ["2026-06-10"] = 600000 },
      },
    }
    local orphanSnap = DayView.buildDaySnapshot(orphanSubTasks, "s-active", 660000, "today", "2026-06-10")
    assert(orphanSnap.loggedTotalMs == 660000, "expected 660000 for active subtask whose parent is not in Today, got " .. tostring(orphanSnap.loggedTotalMs))
    assert(orphanSnap.remainingMs == 540000, "expected 540000 remaining for active subtask whose parent is not in Today, got " .. tostring(orphanSnap.remainingMs))

    -- Yesterday includes tasks with timeSpentOnDay or dueDay on yesterday
    local yest = DayView.buildDaySnapshot(tasks, nil, 0, "yesterday", "2026-06-10")
    assert(yest.doneCount == 1 and yest.done[1].id == "doneToday")
    assert(yest.loggedTotalMs == 300000, "expected 300000, got " .. tostring(yest.loggedTotalMs))
  `);
});

test("Slice 2 (QuickAdd): parses ~duration, preserves unmatched #tokens, matches multi-word slugs, excludes TODAY, and validates dates", () => {
  runNoctaliaLua(`
    local QuickAdd = require("./lib/quick_add.luau")
    local tags = {
      { id = "TODAY", title = "Today" },
      { id = "t-deep", title = "Deep Work" },
      { id = "t-ops", title = "Ops" },
    }

    local r1 = QuickAdd.parse("Fix PR #123 #deep-work ~1h30m @tomorrow", tags, "2026-06-10")
    assert(r1.ok == true)
    assert(r1.taskPayload.title == "Fix PR #123", "unmatched #123 must stay in title, got: " .. r1.taskPayload.title)
    assert(r1.taskPayload.dueDay == "2026-06-11")
    assert(r1.taskPayload.timeEstimate == 5400000)
    assert(#r1.taskPayload.tagIds == 1 and r1.taskPayload.tagIds[1] == "t-deep")

    -- TODAY tag excluded; 0m rejected and kept in title; invalid date kept in title
    local r2 = QuickAdd.parse("Check #today 0m @2026-02-31 1.5h", tags, "2026-06-10")
    assert(r2.ok == true)
    assert(r2.taskPayload.tagIds == nil, "TODAY tag must never be attached")
    assert(r2.taskPayload.dueDay == "2026-06-10", "invalid date must fall back to today")
    assert(r2.taskPayload.timeEstimate == 5400000)
    assert(r2.taskPayload.title == "Check #today 0m @2026-02-31", "got: " .. r2.taskPayload.title)
  `);
});

test("Slice 3 (Api): fails closed on invalid URL / non-loopback Bearer, sends raw '{}' on stop, and aborts PATCH if stop fails", () => {
  runNoctaliaLua(`
    local Api = require("./lib/api.luau")

    -- Invalid URL fails closed without making an HTTP call
    local err1 = nil
    Api.getTasks("ftp://bad", "tok", function(e) err1 = e end)
    assert(err1 ~= nil and #_test_host.httpCalls == 0)

    -- Non-loopback HTTP refuses Bearer token
    local err2 = nil
    Api.getTasks("http://evil.example:3876", "secret", function(e) err2 = e end)
    assert(err2 ~= nil and #_test_host.httpCalls == 0)

    -- stopTracking sends literal "{}" body
    Api.stopTracking("http://127.0.0.1:3876", "tok", function() end)
    assert(#_test_host.httpCalls == 1)
    assert(_test_host.httpCalls[1].body == "{}", "expected '{}', got: " .. tostring(_test_host.httpCalls[1].body))

    -- setTaskDone aborts PATCH when stopTracking fails
    _test_host.httpCalls = {}
    _test_host.httpHandler = function(req)
      if req.url:find("/task-control/stop", 1, true) then
        return { ok = false, status = 500, body = "stop failed" }
      end
      return { ok = true, status = 200, body = "{}" }
    end
    local doneErr = nil
    Api.setTaskDone("http://127.0.0.1:3876", "tok", "t1", true, "t1", function(e) doneErr = e end)
    assert(doneErr ~= nil and doneErr.status == 500)
    assert(#_test_host.httpCalls == 1, "PATCH must not be sent when stopTracking fails")
  `);
});

test("Slice 3 (Service): invalid api_url fails closed, 401 reloads token file, 429 backs off, and panel_cmd_json quick_add updates quickAddSuccessSeq", () => {
  runNoctaliaLua(`
    _test_host.env.XDG_CONFIG_HOME = "/fake/config"
    _test_host.files["/fake/config/superProductivity/local-rest-api-token"] = "tok-v1\\n"
    _test_host.config.api_url = "ftp://invalid-host"
    _test_host.config.api_token = ""
    _test_host.config.poll_active_sec = 4
    _test_host.config.poll_idle_sec = 10

    -- Load service with invalid api_url: must fail closed with 0 HTTP calls
    assert(loadfile(arg[1] .. "/service.luau"))()
    assert(#_test_host.httpCalls == 0, "invalid api_url must not fall back to localhost")
    local snap0 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snap0.connected == false)

    -- Switch to valid URL; simulate 401 with rotated token file -> auto-reload succeeds
    _test_host.config.api_url = "http://127.0.0.1:3876"
    local authAttempt = 0
    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) and req.method == "POST" then
        return { ok = true, status = 200, body = '{"id":"new-1","title":"Ship"}' }
      else
        local hasV2 = false
        for _, h in ipairs(req.headers or {}) do
          if h == "Authorization: Bearer tok-v2" then hasV2 = true end
        end
        if not hasV2 then
          authAttempt = authAttempt + 1
          _test_host.files["/fake/config/superProductivity/local-rest-api-token"] = "tok-v2\\n"
          return { ok = false, status = 401, body = "Unauthorized" }
        end
        if req.url:find("/task-control/current", 1, true) then
          return { ok = true, status = 200, body = '{}' }
        end
        return { ok = true, status = 200, body = '[]' }
      end
    end

    onConfigChanged()
    local snap1 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(authAttempt >= 1, "expected at least one 401 before token reload")
    assert(snap1.connected == true and snap1.lastError == "", "expected recovery after 401 token reload, got: " .. tostring(snap1.lastError))

    -- Dispatch quick_add via panel_cmd_json -> increments quickAddSuccessSeq
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({
      sender = "panel",
      seq = 1,
      action = "quick_add",
      text = "Ship ~30m",
    }))
    local snap2 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snap2.quickAddSuccessSeq == 1, "expected quickAddSuccessSeq == 1")

    -- Simulate 429 rate-limit -> backoff 5000ms then 10000ms
    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      end
      return { ok = false, status = 429, body = "Too Many Requests" }
    end
    update()
    assert(_test_host.updateIntervalMs == 5000, "expected 5000ms backoff, got " .. tostring(_test_host.updateIntervalMs))
    update()
    assert(_test_host.updateIntervalMs == 10000, "expected 10000ms backoff, got " .. tostring(_test_host.updateIntervalMs))
  `);
});

test("Slice 4 (Widget): renders offline/idle/active UTF-8 bar states, toggles panel on click, and refreshes on middle click", () => {
  runNoctaliaLua(`
    assert(loadfile(arg[1] .. "/widget.luau"))()
    assert(_test_host.bar.glyph == "clock")

    -- Push offline snapshot
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = false,
      lastError = "Offline",
    }))
    assert(_test_host.bar.glyph == "clock-off")
    assert(_test_host.bar.text == "SP Offline")

    -- Push active task with emoji title (>24 chars) to verify UTF-8 safe truncation
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      activeTask = { id = "t1", title = "Ship Noctalia 🚀🚀🚀 super fast release", elapsedMs = 65000 },
      today = { queuedCount = 3, loggedTotalMs = 1800000 },
    }))
    assert(_test_host.bar.glyph == "player-play")
    assert(utf8.len(_test_host.bar.text) ~= nil, "bar text must remain valid UTF-8")
    assert(_test_host.bar.text:find("01:05", 1, true) ~= nil)

    onClick()
    assert(#_test_host.toggledPanels == 1 and _test_host.toggledPanels[1] == "superproductivity/widget:panel")

    onMiddleClick()
    local cmd = noctalia.json.decode(_test_host.stateStore.widget_cmd_json)
    assert(cmd.sender == "widget" and cmd.action == "refresh")
  `);
});

test("Slice 4 (Panel): preserves quickAddDraft across day switch and clears ui.input only after quickAddSuccessSeq increments", () => {
  runNoctaliaLua(`
    local function findInput(node)
      if type(node) ~= "table" then return nil end
      if node.kind == "input" then return node end
      for _, child in ipairs(node.children or {}) do
        local found = findInput(child)
        if found then return found end
      end
      return nil
    end

    assert(loadfile(arg[1] .. "/panel.luau"))()
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      quickAddSuccessSeq = 0,
      today = { queued = { { id = "t1", title = "Task A", isDone = false, isActive = false, timeSpent = 0, timeEstimate = 600000 } }, done = {}, queuedCount = 1, doneCount = 0, loggedTotalMs = 0, remainingMs = 600000 },
      yesterday = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0 },
    }))

    onOpen(nil)
    assert(_test_host.panel.wantsSecondTicks == false, "idle panel must not request second ticks")
    local inp0 = findInput(_test_host.panel.lastTree)
    assert(inp0 ~= nil and inp0.props.key == "quick-add-0")

    -- Type draft, switch to yesterday and back -> draft must still be seeded into ui.input
    onQuickAddChanged("Draft task ~15m")
    onSelectYesterday()
    assert(findInput(_test_host.panel.lastTree) == nil)
    onSelectToday()
    local inp1 = findInput(_test_host.panel.lastTree)
    assert(inp1 ~= nil and inp1.props.value == "Draft task ~15m")

    -- Submit sends command on panel_cmd_json without immediately wiping draft
    onQuickAddSubmit()
    local cmd = noctalia.json.decode(_test_host.stateStore.panel_cmd_json)
    assert(cmd.sender == "panel" and cmd.action == "quick_add" and cmd.text == "Draft task ~15m")
    assert(findInput(_test_host.panel.lastTree).props.key == "quick-add-0")

    -- Once service increments quickAddSuccessSeq, panel clears draft and rotates ui.input key
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      quickAddSuccessSeq = 1,
      today = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0 },
      yesterday = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0 },
    }))
    local inp2 = findInput(_test_host.panel.lastTree)
    assert(inp2 ~= nil and inp2.props.key == "quick-add-1" and inp2.props.value == "")

    onClose()
    assert(_test_host.panel.wantsSecondTicks == false)
  `);
});

test("Regression: TimeUtil.trim handles 80KB JSON payloads in O(N) without pattern backtracking and onConfigChanged recovers from stuck in-flight polls", () => {
  runNoctaliaLua(`
    local TimeUtil = require("./lib/time_util.luau")

    -- 80KB JSON-like payload (mirrors real /tasks?includeDone=true response)
    local largeJson = '{"ok":true,"data":[' .. string.rep('{"id":"t","title":"Task item"},', 2600) .. '{"id":"last"}]}'
    local t0 = os.clock()
    local trimmed = TimeUtil.trim("  " .. largeJson .. "  \\n")
    local elapsed = os.clock() - t0
    assert(trimmed == largeJson, "TimeUtil.trim must preserve large payload")
    assert(elapsed < 0.05, "TimeUtil.trim took too long on 80KB string: " .. tostring(elapsed) .. "s")

    -- Verify onConfigChanged() recovers even if a previous poll was stuck in-flight
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = ""
    _test_host.config.poll_active_sec = 4
    _test_host.config.poll_idle_sec = 10

    -- First load: /health succeeds, /tasks hangs (callback never invoked, simulating aborted callback)
    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      end
      return { ok = false, status = 401, body = "Unauthorized" }
    end
    assert(loadfile(arg[1] .. "/service.luau"))()
    local snapBefore = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snapBefore.lastError:find("401", 1, true) ~= nil, "expected initial 401")

    -- Now simulate a hung /tasks request (leaving pollInFlight = true)
    local origHttp = noctalia.http
    noctalia.http = function(req, cb)
      if req.url:find("/health", 1, true) then
        cb({ ok = true, status = 200, body = '{"ok":true}' })
        return true
      end
      -- Drop callback to simulate an uncaught error / aborted async HTTP callback
      return true
    end
    update()

    -- Restore HTTP handler with valid token check, then change api_token via onConfigChanged()
    noctalia.http = origHttp
    _test_host.config.api_token = "valid-token-123"
    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      end
      local hasAuth = false
      for _, h in ipairs(req.headers or {}) do
        if h == "Authorization: Bearer valid-token-123" then hasAuth = true end
      end
      if not hasAuth then
        return { ok = false, status = 401, body = "Unauthorized" }
      end
      if req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true,"data":null}' }
      end
      return { ok = true, status = 200, body = '{"ok":true,"data":[]}' }
    end

    onConfigChanged()
    local snapAfter = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snapAfter.connected == true, "expected connected after onConfigChanged")
    assert(snapAfter.lastError == "", "expected cleared error after onConfigChanged, got: " .. tostring(snapAfter.lastError))
  `);
});

test("Cockpit Task 1 (DayView): resolves non-TODAY tags, ordered subtasks, progress/overEstimate, and availableTags", () => {
  runNoctaliaLua(`
    local DayView = require("./lib/day_view.luau")
    local allTags = {
      { id = "TODAY", title = "Today" },
      { id = "t-work", title = "Work" },
      { id = "t-urgent", title = "Urgent" },
      { id = "t-ops", title = "Ops" },
      { id = "t-extra1", title = "Extra1" },
      { id = "t-extra2", title = "Extra2" },
    }
    local allTasks = {
      {
        id = "p1",
        title = "Ship cockpit",
        dueDay = "2026-05-02",
        isDone = false,
        timeSpent = 45 * 60000,
        timeEstimate = 30 * 60000,
        tagIds = { "TODAY", "t-work", "t-urgent", "t-ops", "t-extra1", "t-extra2" },
        subTaskIds = { "s2", "s1" },
      },
      { id = "s1", parentId = "p1", title = "First by array, second by subTaskIds", isDone = true, timeSpent = 10 * 60000, timeEstimate = 15 * 60000 },
      { id = "s2", parentId = "p1", title = "First by subTaskIds", isDone = false, timeSpent = 5 * 60000, timeEstimate = 15 * 60000 },
      {
        id = "p2",
        title = "Halfway task",
        dueDay = "2026-05-02",
        isDone = false,
        timeSpent = 15 * 60000,
        timeEstimate = 30 * 60000,
        tagIds = { "t-work" },
      },
    }

    local snap = DayView.buildDaySnapshot(allTasks, nil, 0, "today", "2026-05-02", allTags)
    assert(snap.queuedCount == 2, "expected 2 top-level queued tasks")

    local p1 = snap.queued[1]
    assert(p1.id == "p1")
    assert(type(p1.tags) == "table" and #p1.tags == 4, "tags must exclude TODAY and cap at 4, got " .. tostring(type(p1.tags) == "table" and #p1.tags or nil))
    assert(p1.tags[1].id == "t-work" and p1.tags[1].title == "Work")
    assert(p1.subtaskTotal == 2 and p1.subtaskDone == 1, "expected subtask counts 1/2")
    assert(type(p1.subtasks) == "table" and #p1.subtasks == 2)
    assert(p1.subtasks[1].id == "s2" and p1.subtasks[2].id == "s1", "subtasks must honor subTaskIds order")
    assert(p1.progress == 1, "over-estimate progress must clamp to 1")
    assert(p1.isOverEstimate == true, "expected isOverEstimate == true")

    local p2 = snap.queued[2]
    assert(math.abs(p2.progress - 0.5) < 0.001, "expected progress ~0.5")
    assert(p2.isOverEstimate == false)

    assert(type(snap.availableTags) == "table" and #snap.availableTags >= 2, "expected availableTags")
    local workEntry = nil
    for _, t in ipairs(snap.availableTags) do
      assert(t.id:upper() ~= "TODAY", "availableTags must exclude TODAY")
      if t.id == "t-work" then workEntry = t end
    end
    assert(workEntry ~= nil and workEntry.count == 2, "expected Work tag count == 2")
  `);
});

test("Cockpit Task 2 (Api & Service): deferTask/deleteTask stop active task before mutating, abort if stop fails, and service publishes tags", () => {
  runNoctaliaLua(`
    local Api = require("./lib/api.luau")

    -- Reject invalid dueDay and empty taskId before any HTTP call
    local badErr = nil
    Api.deferTask("http://127.0.0.1:3876", "tok", "t1", "not-a-date", nil, function(err) badErr = err end)
    assert(badErr ~= nil and #_test_host.httpCalls == 0, "deferTask must reject invalid dueDay")

    local emptyDeferErr = nil
    Api.deferTask("http://127.0.0.1:3876", "tok", "  ", "2026-05-03", nil, function(err) emptyDeferErr = err end)
    assert(emptyDeferErr ~= nil and #_test_host.httpCalls == 0, "deferTask must reject empty taskId")

    local emptyDelErr = nil
    Api.deleteTask("http://127.0.0.1:3876", "tok", "", nil, function(err) emptyDelErr = err end)
    assert(emptyDelErr ~= nil and #_test_host.httpCalls == 0, "deleteTask must reject empty taskId")

    -- Deferring/deleting active task aborts mutation if stop fails
    _test_host.httpHandler = function(req)
      if req.url:find("/task-control/stop", 1, true) then
        return { ok = false, status = 500, body = "stop failed" }
      end
      return { ok = true, status = 200, body = "{}" }
    end
    local deferFail = nil
    Api.deferTask("http://127.0.0.1:3876", "tok", "t1", "2026-05-03", "t1", function(err) deferFail = err end)
    assert(deferFail ~= nil and deferFail.status == 500)
    assert(#_test_host.httpCalls == 1, "deferTask must abort PATCH if stop fails")

    _test_host.httpCalls = {}
    local delFail = nil
    Api.deleteTask("http://127.0.0.1:3876", "tok", "t1", "t1", function(err) delFail = err end)
    assert(delFail ~= nil and delFail.status == 500)
    assert(#_test_host.httpCalls == 1, "deleteTask must abort DELETE if stop fails")

    -- Deleting active task stops first then sends DELETE
    _test_host.httpCalls = {}
    _test_host.httpHandler = function(req)
      return { ok = true, status = 200, body = "{}" }
    end
    local delErr = "unset"
    Api.deleteTask("http://127.0.0.1:3876", "tok", "t1", "t1", function(err) delErr = err end)
    assert(delErr == nil)
    assert(#_test_host.httpCalls == 2)
    assert(_test_host.httpCalls[1].url:find("/task-control/stop", 1, true) ~= nil)
    assert(_test_host.httpCalls[2].method == "DELETE" and _test_host.httpCalls[2].url:find("/tasks/t1", 1, true) ~= nil)

    -- Service publishes simplified non-TODAY tags and handles defer & delete commands
    _test_host.httpCalls = {}
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok"
    _test_host.config.poll_active_sec = 4
    _test_host.config.poll_idle_sec = 10
    local seenPatch, seenDelete = false, false
    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = '{}' }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = '[{"id":"TODAY","title":"Today"},{"id":"w1","title":"Work"}]' }
      elseif req.url:find("/tasks?includeDone=true", 1, true) then
        return { ok = true, status = 200, body = '[{"id":"t1","title":"Task 1","tagIds":["TODAY","w1"],"isDone":false,"timeSpent":0,"timeEstimate":1800000}]' }
      elseif req.method == "PATCH" and req.url:find("/tasks/t1", 1, true) then
        seenPatch = true
        return { ok = true, status = 200, body = '{}' }
      elseif req.method == "DELETE" and req.url:find("/tasks/t1", 1, true) then
        seenDelete = true
        return { ok = true, status = 200, body = '{}' }
      end
      return { ok = true, status = 200, body = '{}' }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()
    local snap = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(type(snap.tags) == "table" and #snap.tags == 1 and snap.tags[1].id == "w1" and snap.tags[1].title == "Work", "service must publish non-TODAY tags")
    assert(#snap.today.queued == 1 and #snap.today.queued[1].tags == 1 and snap.today.queued[1].tags[1].title == "Work")

    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 1, action = "defer", taskId = "t1", dueDay = "2026-05-03" }))
    assert(seenPatch == true, "service must dispatch PATCH on defer command")

    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 2, action = "delete", taskId = "t1" }))
    assert(seenDelete == true, "service must dispatch DELETE on delete command")
  `);
});

test("Cockpit Task 3 (Panel Chrome): 480x600 footprint, active focus progress bar, live quick-add preview chips, and tag filter bar", () => {
  const manifest = fs.readFileSync(MANIFEST_PATH, "utf8");
  assert.match(manifest, /width\s*=\s*480/, "plugin.toml panel width must be 480");
  assert.match(manifest, /height\s*=\s*600/, "plugin.toml panel height must be 600");

  runNoctaliaLua(`
    local function collectNodes(node, pred, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if pred(node) then table.insert(out, node) end
      for _, child in ipairs(node.children or {}) do
        collectNodes(child, pred, out)
      end
      return out
    end

    assert(loadfile(arg[1] .. "/panel.luau"))()
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      todayDate = "2026-05-02",
      quickAddSuccessSeq = 0,
      activeTask = { id = "t1", title = "Focus task", elapsedMs = 900000, timeEstimate = 1800000 },
      tags = { { id = "w1", title = "Work" }, { id = "p1", title = "Personal" } },
      today = {
        queued = {
          { id = "t1", title = "Focus task", isDone = false, isActive = true, timeSpent = 900000, timeEstimate = 1800000, progress = 0.5, isOverEstimate = false, tags = { { id = "w1", title = "Work" } }, tagIds = { "w1" }, subtasks = {}, subtaskTotal = 0, subtaskDone = 0 },
          { id = "t2", title = "Home errand", isDone = false, isActive = false, timeSpent = 0, timeEstimate = 0, progress = 0, isOverEstimate = false, tags = { { id = "p1", title = "Personal" } }, tagIds = { "p1" }, subtasks = {}, subtaskTotal = 0, subtaskDone = 0 },
          { id = "t3", title = "Work backlog", isDone = false, isActive = false, timeSpent = 0, timeEstimate = 0, progress = 0, isOverEstimate = false, tags = { { id = "w1", title = "Work" } }, tagIds = { "w1" }, subtasks = {}, subtaskTotal = 0, subtaskDone = 0 },
        },
        done = {},
        queuedCount = 3,
        doneCount = 0,
        loggedTotalMs = 900000,
        remainingMs = 900000,
        availableTags = { { id = "w1", title = "Work", count = 2 }, { id = "p1", title = "Personal", count = 1 } },
      },
      yesterday = {
        queued = {},
        done = {},
        queuedCount = 0,
        doneCount = 0,
        loggedTotalMs = 0,
        remainingMs = 0,
        availableTags = {},
      },
    }))

    onOpen(nil)

    -- Active focus banner has a ui.progress node
    local focusProgress = collectNodes(_test_host.panel.lastTree, function(n)
      return n.kind == "progress" and n.props.key == "focus-progress"
    end)
    assert(#focusProgress == 1, "expected focus-progress ui.progress bar")

    -- Typing metadata into quick-add shows live preview chips
    local previewBefore = collectNodes(_test_host.panel.lastTree, function(n)
      return n.props and n.props.key == "quick-add-preview"
    end)
    assert(#previewBefore == 0, "preview row must be hidden when draft has no metadata")

    onQuickAddChanged("Deploy fix #work ~30m @tomorrow")
    local previewAfter = collectNodes(_test_host.panel.lastTree, function(n)
      return n.props and n.props.key == "quick-add-preview"
    end)
    assert(#previewAfter == 1, "preview row must appear when draft has parsed tokens")
    local previewLabels = collectNodes(previewAfter[1], function(n) return n.kind == "label" end)
    local joined = ""
    for _, lbl in ipairs(previewLabels) do joined = joined .. " " .. tostring(lbl.props.text or "") end
    assert(joined:find("30m", 1, true) ~= nil, "preview must show duration, got: " .. joined)
    assert(joined:find("2026-05-03", 1, true) ~= nil, "preview must show resolved due date, got: " .. joined)
    assert(joined:find("Work", 1, true) ~= nil, "preview must show matched tag title, got: " .. joined)

    -- Tag filter bar filters visible task rows client-side
    local workFilterBtns = collectNodes(_test_host.panel.lastTree, function(n)
      return n.kind == "button" and n.props.key == "tag-filter-w1"
    end)
    assert(#workFilterBtns == 1, "expected Work tag filter button")
    workFilterBtns[1].props.onClick()

    local visibleRows = collectNodes(_test_host.panel.lastTree, function(n)
      return n.props and type(n.props.key) == "string" and n.props.key:sub(1, 5) == "task-"
    end)
    assert(#visibleRows == 1 and visibleRows[1].props.key == "task-t3", "expected only non-active Work task t3 visible after filtering (active t1 is in Focus Hero)")

    -- Switching to Yesterday (where w1 tag is absent) resets selectedTagId; returning to Today shows both non-active tasks (t2, t3)
    onSelectYesterday()
    onSelectToday()
    local restoredRows = collectNodes(_test_host.panel.lastTree, function(n)
      return n.props and type(n.props.key) == "string" and n.props.key:sub(1, 5) == "task-"
    end)
    assert(#restoredRows == 2, "expected stale tag filter cleared after day switch (t2 & t3), got " .. tostring(#restoredRows))
  `);
});

test("Cockpit Task 4 (Task Rows & Drawer): progress bars, tag chips, single-row expansion, subtasks, defer, and two-click delete", () => {
  runNoctaliaLua(`
    local function findByKey(node, targetKey)
      if type(node) ~= "table" then return nil end
      if node.props and node.props.key == targetKey then return node end
      for _, child in ipairs(node.children or {}) do
        local hit = findByKey(child, targetKey)
        if hit then return hit end
      end
      return nil
    end

    assert(loadfile(arg[1] .. "/panel.luau"))()
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      todayDate = "2026-05-02",
      quickAddSuccessSeq = 0,
      tags = { { id = "w1", title = "Work" } },
      today = {
        queued = {
          {
            id = "t1",
            title = "Overrun task",
            isDone = false,
            isActive = false,
            timeSpent = 45 * 60000,
            timeEstimate = 30 * 60000,
            progress = 1,
            isOverEstimate = true,
            tags = { { id = "w1", title = "Work" } },
            tagIds = { "w1" },
            subtasks = {
              { id = "s1", title = "Subtask 1", isDone = false, isActive = false, timeSpent = 0, timeEstimate = 600000 },
            },
            subtaskTotal = 1,
            subtaskDone = 0,
          },
          {
            id = "t2",
            title = "Second task",
            isDone = false,
            isActive = false,
            timeSpent = 0,
            timeEstimate = 0,
            progress = 0,
            isOverEstimate = false,
            tags = {},
            tagIds = {},
            subtasks = {},
            subtaskTotal = 0,
            subtaskDone = 0,
          },
        },
        done = {},
        queuedCount = 2,
        doneCount = 0,
        loggedTotalMs = 45 * 60000,
        remainingMs = 0,
        availableTags = { { id = "w1", title = "Work", count = 1 } },
      },
      yesterday = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0, availableTags = {} },
    }))

    onOpen(nil)

    -- Progress bar uses error color when over-estimate, and tag chip renders
    local prog = findByKey(_test_host.panel.lastTree, "progress-t1")
    assert(prog ~= nil and prog.kind == "progress", "expected per-task progress bar for t1")
    assert(prog.props.fill == "error", "over-estimate progress bar must use semantic error role")
    assert(prog.props.track == "surface_container_high", "progress bar track must use semantic surface_container_high role")
    assert(findByKey(_test_host.panel.lastTree, "tag-chip-t1-w1") ~= nil, "expected inline tag chip for t1")

    -- Expand t1 -> drawer appears with subtask, defer, and delete
    local toggle1 = findByKey(_test_host.panel.lastTree, "row-toggle-t1")
    assert(toggle1 ~= nil and type(toggle1.props.onClick) == "function", "expected clickable row-toggle-t1")
    toggle1.props.onClick()
    assert(findByKey(_test_host.panel.lastTree, "drawer-t1") ~= nil, "expected drawer-t1 after expanding t1")
    assert(findByKey(_test_host.panel.lastTree, "subtask-s1") ~= nil, "expected subtask-s1 inside drawer-t1")

    -- Defer button dispatches defer command to tomorrow (2026-05-03) and collapses drawer
    local deferBtn = findByKey(_test_host.panel.lastTree, "defer-t1")
    assert(deferBtn ~= nil)
    deferBtn.props.onClick()
    local deferCmd = noctalia.json.decode(_test_host.stateStore.panel_cmd_json)
    assert(deferCmd.action == "defer" and deferCmd.taskId == "t1" and deferCmd.dueDay == "2026-05-03")
    assert(findByKey(_test_host.panel.lastTree, "drawer-t1") == nil, "deferring collapses drawer")

    -- Re-expand t1; first click on Delete arms confirmation without dispatching delete
    findByKey(_test_host.panel.lastTree, "row-toggle-t1").props.onClick()
    local delBtn1 = findByKey(_test_host.panel.lastTree, "delete-t1")
    assert(delBtn1 ~= nil)
    delBtn1.props.onClick()
    local afterArm = noctalia.json.decode(_test_host.stateStore.panel_cmd_json)
    assert(afterArm.action == "defer", "first click on Delete must not dispatch delete")
    local delBtnArmed = findByKey(_test_host.panel.lastTree, "delete-t1")
    assert(delBtnArmed ~= nil and delBtnArmed.props.text:find("Confirm", 1, true) ~= nil, "armed delete button must ask for confirmation")

    -- Expanding t2 collapses t1 and disarms delete; re-expanding t1 starts disarmed
    findByKey(_test_host.panel.lastTree, "row-toggle-t2").props.onClick()
    assert(findByKey(_test_host.panel.lastTree, "drawer-t1") == nil, "expanding t2 must collapse t1")
    assert(findByKey(_test_host.panel.lastTree, "drawer-t2") ~= nil, "expected drawer-t2")

    -- Re-expand t1 and double-click delete -> dispatches delete
    findByKey(_test_host.panel.lastTree, "row-toggle-t1").props.onClick()
    findByKey(_test_host.panel.lastTree, "delete-t1").props.onClick()
    findByKey(_test_host.panel.lastTree, "delete-t1").props.onClick()
    local delCmd = noctalia.json.decode(_test_host.stateStore.panel_cmd_json)
    assert(delCmd.action == "delete" and delCmd.taskId == "t1", "second click on Delete must dispatch delete")
  `);
});

test("Security Hardening: api_token marked secret (plugin_api >= 47), unified taskId validation, and QuickAdd input size cap", () => {
  const manifest = fs.readFileSync(MANIFEST_PATH, "utf8");
  const apiMatch = manifest.match(/plugin_api\s*=\s*(\d+)/);
  assert.ok(apiMatch && Number(apiMatch[1]) >= 47, "plugin_api must be >= 47 for secret = true");
  assert.match(manifest, /key\s*=\s*"api_token"[\s\S]*?secret\s*=\s*true/, "api_token setting must declare secret = true");

  runNoctaliaLua(`
    local Api = require("./lib/api.luau")
    local QuickAdd = require("./lib/quick_add.luau")

    -- startTask and setTaskDone reject empty, control-char, and oversized taskIds with 0 HTTP calls
    local badIds = { "", "   ", "bad\\nid", string.rep("a", 129) }
    for _, badId in ipairs(badIds) do
      local e1, e2, e3, e4 = nil, nil, nil, nil
      Api.startTask("http://127.0.0.1:3876", "tok", badId, function(err) e1 = err end)
      Api.setTaskDone("http://127.0.0.1:3876", "tok", badId, true, nil, function(err) e2 = err end)
      Api.deferTask("http://127.0.0.1:3876", "tok", badId, "2026-05-03", nil, function(err) e3 = err end)
      Api.deleteTask("http://127.0.0.1:3876", "tok", badId, nil, function(err) e4 = err end)
      assert(e1 ~= nil and e2 ~= nil and e3 ~= nil and e4 ~= nil, "all task mutations must reject invalid taskId")
    end
    assert(#_test_host.httpCalls == 0, "invalid taskId must make 0 HTTP calls")

    -- QuickAdd.parse caps huge input (>2048 bytes) safely before sanitization
    local huge = "Ship fix " .. string.rep("x", 50000) .. " ~30m"
    local t0 = os.clock()
    local res = QuickAdd.parse(huge, {}, "2026-05-02")
    local elapsed = os.clock() - t0
    assert(res.ok == true, "oversized quick-add input must degrade safely")
    assert(#res.taskPayload.title <= 300, "title must still respect MAX_TITLE_CHARS")
    assert(res.taskPayload.timeEstimate == nil, "tokens past 2048-byte cap must be ignored")
    assert(elapsed < 0.05, "oversized quick-add must complete quickly")

    -- Tokens with control characters (CRLF header injection / NUL) are rejected with 0 HTTP calls
    _test_host.httpCalls = {}
    local badTokens = { "tok\\r\\nX-Injected: 1", "tok\\nline2", "tok\\0nul" }
    for _, badTok in ipairs(badTokens) do
      local getErr, mutErr = nil, nil
      Api.getTasks("http://127.0.0.1:3876", badTok, function(err) getErr = err end)
      Api.startTask("http://127.0.0.1:3876", badTok, "t1", function(err) mutErr = err end)
      assert(getErr ~= nil and mutErr ~= nil, "control-char token must fail closed")
    end
    assert(#_test_host.httpCalls == 0, "control-char tokens must make 0 HTTP calls")

    -- defaultTokenFilePath rejects path traversal (..) and control characters in XDG_CONFIG_HOME / HOME
    _test_host.env.XDG_CONFIG_HOME = "/home/user/../etc"
    _test_host.env.HOME = "/home/user"
    assert(Api.defaultTokenFilePath() == "", "XDG_CONFIG_HOME with ../ must be rejected")

    _test_host.env.XDG_CONFIG_HOME = "../relative"
    assert(Api.defaultTokenFilePath() == "", "relative ../ XDG_CONFIG_HOME must be rejected")

    _test_host.env.XDG_CONFIG_HOME = "relative/config"
    assert(Api.defaultTokenFilePath() == "", "non-absolute XDG_CONFIG_HOME must be rejected")

    _test_host.env.XDG_CONFIG_HOME = "/home/user/bad\\npath"
    assert(Api.defaultTokenFilePath() == "", "XDG_CONFIG_HOME with control chars must be rejected")

    _test_host.env.XDG_CONFIG_HOME = ""
    _test_host.env.HOME = "/home/user/.."
    assert(Api.defaultTokenFilePath() == "", "HOME ending in /.. must be rejected")

    _test_host.env.HOME = "relative/home"
    assert(Api.defaultTokenFilePath() == "", "non-absolute HOME must be rejected")

    _test_host.env.HOME = "/home/user"
    assert(Api.defaultTokenFilePath() == "/home/user/.config/superProductivity/local-rest-api-token")

    -- Oversized HTTP response (>4MB) fails closed before json.decode
    _test_host.httpHandler = function()
      return { ok = true, status = 200, body = "[" .. string.rep(" ", 4200000) .. "]" }
    end
    local hugeErr = nil
    Api.getTasks("http://127.0.0.1:3876", "tok", function(err) hugeErr = err end)
    assert(hugeErr ~= nil and hugeErr.message:find("too large", 1, true) ~= nil, "oversized HTTP response must fail closed")
  `);
});

test("Regression (Service): non-quick-add mutations do not increment quickAddSuccessSeq", () => {
  runNoctaliaLua(`
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok"
    _test_host.config.poll_active_sec = 4
    _test_host.config.poll_idle_sec = 10
    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/task-control/current", 1, true) and req.method == "GET" then
        return { ok = true, status = 200, body = '{}' }
      elseif req.url:find("/tasks?includeDone=true", 1, true) then
        return { ok = true, status = 200, body = '[{"id":"t1","title":"Task 1","isDone":false}]' }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = '[]' }
      else
        return { ok = true, status = 200, body = '{"ok":true,"data":{"id":"t1"}}' }
      end
    end

    assert(loadfile(arg[1] .. "/service.luau"))()

    local nonQuickAdd = {
      { sender = "panel", seq = 1, action = "start", taskId = "t1" },
      { sender = "panel", seq = 2, action = "stop" },
      { sender = "panel", seq = 3, action = "set_done", taskId = "t1", isDone = true },
      { sender = "panel", seq = 4, action = "defer", taskId = "t1", dueDay = "2026-06-15" },
      { sender = "panel", seq = 5, action = "delete", taskId = "t1" },
    }
    for _, cmd in ipairs(nonQuickAdd) do
      noctalia.state.set("panel_cmd_json", noctalia.json.encode(cmd))
      local snap = noctalia.json.decode(_test_host.stateStore.snapshot_json)
      assert(
        snap.quickAddSuccessSeq == 0,
        "action " .. cmd.action .. " must not increment quickAddSuccessSeq, got " .. tostring(snap.quickAddSuccessSeq)
      )
    end

    noctalia.state.set("panel_cmd_json", noctalia.json.encode({
      sender = "panel",
      seq = 6,
      action = "quick_add",
      text = "Real quick add ~15m",
    }))
    local snapAfter = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snapAfter.quickAddSuccessSeq == 1, "quick_add must increment quickAddSuccessSeq to 1")

    -- Oversized (>16KB) command payload on panel_cmd_json is ignored before json.decode
    local callsBeforeHuge = #_test_host.httpCalls
    noctalia.state.set("panel_cmd_json", '{"sender":"panel","seq":7,"action":"quick_add","text":"' .. string.rep("a", 20000) .. '"}')
    assert(#_test_host.httpCalls == callsBeforeHuge, "oversized panel_cmd_json must be dropped without HTTP calls")

    -- Spoofing cmd.sender on panel_cmd_json still deduplicates against the canonical channel sender ("panel")
    local callsBeforeDup = #_test_host.httpCalls
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({
      sender = "spoofed-sender-999",
      seq = 6,
      action = "quick_add",
      text = "Duplicate seq with spoofed sender",
    }))
    assert(#_test_host.httpCalls == callsBeforeDup, "spoofed cmd.sender must not bypass channel seq dedup")
  `);
});

test("Shared UI (UiShared, Panel, Widget): enforces 512KB snapshot cap and sanitizes lastError across all UI consumers", () => {
  runNoctaliaLua(`
    local UiShared = require("./lib/ui_shared.luau")

    -- decodeSnapshot rejects empty, malformed, and oversized (>512KB) payloads
    assert(UiShared.decodeSnapshot("") == nil)
    assert(UiShared.decodeSnapshot("{bad") == nil)
    assert(UiShared.decodeSnapshot(string.rep(" ", 524289)) == nil)
    local okSnap = UiShared.decodeSnapshot('{"connected":true}')
    assert(type(okSnap) == "table" and okSnap.connected == true)

    -- themeColors provides live semantic Noctalia v5 role names (never frozen #RRGGBB hex strings)
    local origGetColor = noctalia.getColor
    noctalia.getColor = function() return nil end
    local colors = UiShared.themeColors()
    local colors2 = UiShared.themeColors()
    noctalia.getColor = origGetColor
    assert(colors ~= colors2, "themeColors must return a fresh table per call")
    local expectedRoles = {
      primary = "primary",
      primaryContainer = "primary_container",
      onPrimaryContainer = "on_primary_container",
      surface = "surface",
      surfaceCard = "surface_container",
      surfaceHigh = "surface_container_high",
      outline = "outline_variant",
      onSurface = "on_surface",
      onSurfaceMuted = "on_surface_variant",
      error = "error",
      errorContainer = "error_container",
      onErrorContainer = "on_error_container",
    }
    for k, expectedRole in pairs(expectedRoles) do
      assert(colors[k] == expectedRole, "themeColors." .. k .. " must be semantic role '" .. expectedRole .. "', got: " .. tostring(colors[k]))
      assert(not tostring(colors[k]):match("^#"), "themeColors." .. k .. " must not be a frozen hex color")
    end

    -- computeLiveDeltaMs returns 0 when disconnected or no activeTask
    assert(UiShared.computeLiveDeltaMs({ connected = false, activeTask = { id = "t1" }, polledAtMs = 0 }) == 0)
    assert(UiShared.computeLiveDeltaMs({ connected = true, activeTask = nil, polledAtMs = 0 }) == 0)
    local nowMs = os.time() * 1000
    assert(UiShared.computeLiveDeltaMs({ connected = true, activeTask = { id = "t1" }, polledAtMs = nowMs - 5000 }) >= 4000)

    -- widget.luau sanitizes multiline lastError and ignores oversized snapshot_json
    assert(loadfile(arg[1] .. "/widget.luau"))()
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = false,
      lastError = "Connection refused\\n\\t127.0.0.1:3876",
    }))
    assert(_test_host.bar.tooltip == "Connection refused 127.0.0.1:3876", "widget tooltip must sanitize lastError, got: " .. tostring(_test_host.bar.tooltip))
    noctalia.state.set("snapshot_json", string.rep(" ", 530000))
    assert(_test_host.bar.tooltip == "Connection refused 127.0.0.1:3876", "widget must ignore oversized snapshot_json")

    -- panel.luau sanitizes multiline lastError and ignores oversized snapshot_json
    local function collectText(node, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if type(node.props) == "table" and type(node.props.text) == "string" then
        table.insert(out, node.props.text)
      end
      for _, child in ipairs(node.children or {}) do
        collectText(child, out)
      end
      return out
    end

    assert(loadfile(arg[1] .. "/panel.luau"))()
    onOpen(nil)
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = false,
      lastError = "API error\\n\\tline2",
    }))
    local texts = table.concat(collectText(_test_host.panel.lastTree), " | ")
    assert(texts:find("API error line2", 1, true) ~= nil, "panel offline error must be sanitized single-line, got: " .. texts)
    assert(texts:find("\\n", 1, true) == nil, "panel offline error must not contain raw newlines")

    noctalia.state.set("snapshot_json", string.rep(" ", 530000))
    local textsAfterOversize = table.concat(collectText(_test_host.panel.lastTree), " | ")
    assert(textsAfterOversize:find("API error line2", 1, true) ~= nil, "panel must preserve prior state on oversized snapshot_json")

    -- Connected panel with lastError must render error-strip with semantic roles and zero frozen hex colors
    local function findByKey(node, key)
      if type(node) ~= "table" then return nil end
      if type(node.props) == "table" and node.props.key == key then return node end
      for _, child in ipairs(node.children or {}) do
        local found = findByKey(child, key)
        if found then return found end
      end
      return nil
    end
    local function assertNoHexColors(node)
      if type(node) ~= "table" then return end
      if type(node.props) == "table" then
        for _, propName in ipairs({ "color", "fill", "border", "track" }) do
          local v = node.props[propName]
          if v ~= nil then
            assert(type(v) == "string" and not v:match("^#"), "panel prop " .. propName .. " must be a semantic role name, got: " .. tostring(v))
          end
        end
      end
      for _, child in ipairs(node.children or {}) do
        assertNoHexColors(child)
      end
    end

    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "Transient warning",
      polledAtMs = os.time() * 1000,
      today = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0, availableTags = {} },
      yesterday = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0, availableTags = {} },
    }))
    local errStrip = findByKey(_test_host.panel.lastTree, "error-strip")
    assert(errStrip ~= nil, "expected error-strip when connected with lastError")
    assert(errStrip.props.fill == "error_container", "error-strip fill must be error_container")
    assert(errStrip.children[1].props.color == "on_error_container", "error-strip label must use on_error_container, got: " .. tostring(errStrip.children[1].props.color))
    assertNoHexColors(_test_host.panel.lastTree)
  `);
});

test("Lifecycle & Reload Safety (Panel, Widget): single render on open/startup, dynamic panel ticks, and non-zero cmdSeq", () => {
  runNoctaliaLua(`
    local baseSnap = {
      connected = true,
      lastError = "",
      polledAtMs = os.time() * 1000,
      quickAddSuccessSeq = 0,
      today = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0 },
      yesterday = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0 },
    }
    _test_host.stateStore.snapshot_json = noctalia.json.encode(baseSnap)

    -- widget.luau renders exactly once on startup with pre-populated snapshot and seeds cmdSeq > 1000
    assert(loadfile(arg[1] .. "/widget.luau"))()
    assert(_test_host.bar.renderCount == 1, "widget startup with snapshot must render once, got " .. tostring(_test_host.bar.renderCount))
    onMiddleClick()
    local wCmd = noctalia.json.decode(_test_host.stateStore.widget_cmd_json)
    assert(tonumber(wCmd.seq) > 1000, "widget cmdSeq must be time-seeded (>1000), got " .. tostring(wCmd.seq))

    -- panel.luau renders exactly once on onOpen with pre-populated snapshot, toggles second ticks dynamically, and seeds cmdSeq > 1000
    assert(loadfile(arg[1] .. "/panel.luau"))()
    onOpen(nil)
    assert(_test_host.panel.renderCount == 1, "panel onOpen with snapshot must render once, got " .. tostring(_test_host.panel.renderCount))
    assert(_test_host.panel.wantsSecondTicks == false, "idle panel must disable second ticks")

    baseSnap.activeTask = { id = "t1", title = "Active", elapsedMs = 1000, timeEstimate = 0 }
    noctalia.state.set("snapshot_json", noctalia.json.encode(baseSnap))
    assert(_test_host.panel.wantsSecondTicks == true, "active task while open must enable second ticks")

    baseSnap.activeTask = nil
    noctalia.state.set("snapshot_json", noctalia.json.encode(baseSnap))
    assert(_test_host.panel.wantsSecondTicks == false, "stopping timer while open must disable second ticks")

    onRefreshClicked()
    local pCmd = noctalia.json.decode(_test_host.stateStore.panel_cmd_json)
    assert(tonumber(pCmd.seq) > 1000, "panel cmdSeq must be time-seeded (>1000), got " .. tostring(pCmd.seq))

    onClose()
    assert(_test_host.panel.wantsSecondTicks == false)
  `);
});

test("ErrorLog (Task 1): ring buffer cap, consecutive dedup, magic-char/Bearer redaction, and 16KB clipboard formatting", () => {
  runNoctaliaLua(`
    local ErrorLog = require("./lib/error_log.luau")

    -- 1. Secret redaction: literal token with Lua magic chars + case-insensitive Bearer tokens + control chars
    local magicTok = "sp_tok%s-1.2+3[a]$^"
    local rawMsg = "Auth failed for " .. magicTok .. "\\nHeader: authorization: bearer abc.def_123-xyz\\t!"
    local redacted = ErrorLog.redactSecrets(rawMsg, magicTok)
    assert(redacted:find(magicTok, 1, true) == nil, "must redact literal active token with magic chars, got: " .. redacted)
    assert(redacted:find("abc.def_123-xyz", 1, true) == nil, "must redact Bearer token case-insensitively, got: " .. redacted)
    assert(redacted:find("[REDACTED]", 1, true) ~= nil, "must insert [REDACTED] marker, got: " .. redacted)
    assert(redacted:find("\\n", 1, true) == nil and redacted:find("\\t", 1, true) == nil, "must sanitize control chars")

    -- 2. Consecutive duplicate collapsing + non-consecutive preservation
    local log = {}
    ErrorLog.push(log, { source = "health", method = "GET", endpoint = "/health", status = 0, message = "Super Productivity unreachable", ts = "2026-12-04 16:00:00" }, magicTok)
    ErrorLog.push(log, { source = "health", method = "GET", endpoint = "/health", status = 0, message = "Super Productivity unreachable", ts = "2026-12-04 16:00:20" }, magicTok)
    assert(#log == 1, "consecutive identical errors must collapse into 1 entry, got " .. tostring(#log))
    assert(log[1].count == 2, "collapsed entry count must be 2, got " .. tostring(log[1].count))
    assert(log[1].ts == "2026-12-04 16:00:00" and log[1].lastTs == "2026-12-04 16:00:20", "must preserve first ts and update lastTs")

    ErrorLog.push(log, { source = "quick_add", method = "POST", endpoint = "/tasks", status = 401, message = "HTTP 401: bad " .. magicTok, ts = "2026-12-04 16:01:00" }, magicTok)
    ErrorLog.push(log, { source = "health", method = "GET", endpoint = "/health", status = 0, message = "Super Productivity unreachable", ts = "2026-12-04 16:01:10" }, magicTok)
    assert(#log == 3, "non-consecutive identical errors must not collapse, got " .. tostring(#log))
    assert(log[2].message:find(magicTok, 1, true) == nil, "stored log entry must redact active token")
    assert(log[3].id > log[2].id and log[2].id > log[1].id, "entry ids must increase monotonically")

    -- 3. Ring buffer cap at 25 (drops oldest)
    local ring = {}
    for i = 1, 30 do
      ErrorLog.push(ring, { source = "poll:tasks", method = "GET", endpoint = "/tasks", status = 500, message = "Err #" .. tostring(i), ts = "2026-12-04 16:02:" .. string.format("%02d", i) }, "")
    end
    assert(#ring == 25, "ring buffer must cap at 25 entries, got " .. tostring(#ring))
    assert(ring[1].message == "Err #6", "oldest 5 entries must be dropped, got first: " .. tostring(ring[1].message))
    assert(ring[25].message == "Err #30", "newest entry must be retained at end, got last: " .. tostring(ring[25].message))

    -- 4. Clipboard formatting: newest first, includes repeat count, fallback when empty, 16KB cap
    local text = ErrorLog.formatForClipboard(log, { connected = false })
    assert(text:find("connected=false", 1, true) ~= nil, "clipboard header must include connected status")
    assert(text:find("entries=3", 1, true) ~= nil, "clipboard header must include entry count")
    local idxNewest = text:find("16:01:10", 1, true)
    local idxMiddle = text:find("16:01:00", 1, true)
    local idxOldest = text:find("(x2, last 2026-12-04 16:00:20)", 1, true) or text:find("(x2", 1, true)
    assert(idxNewest and idxMiddle and idxOldest and idxNewest < idxMiddle and idxMiddle < idxOldest, "clipboard must be ordered newest-first with repeat count: " .. text)
    assert(text:find(magicTok, 1, true) == nil, "clipboard text must never contain raw token")

    local fallbackText = ErrorLog.formatForClipboard({}, { connected = false, lastError = "Offline Bearer secret123" })
    assert(fallbackText:find("Offline Bearer [REDACTED]", 1, true) ~= nil, "empty log fallback must format and redact lastError, got: " .. fallbackText)

    local huge = {}
    for i = 1, 25 do
      table.insert(huge, { id = i, ts = "2026-12-04 16:00:00", count = 1, source = "poll", method = "GET", endpoint = "/tasks", status = 500, message = string.rep("X", 2000) })
    end
    local capped = ErrorLog.formatForClipboard(huge, { connected = true })
    assert(#capped <= 16384, "clipboard output must be capped at 16384 bytes, got " .. tostring(#capped))

    -- 5. Security hardening: Basic auth redaction, UTF-8-safe truncation, and >25 untrusted entry cap
    local basicRedacted = ErrorLog.redactSecrets("Header: Authorization: basic dXNlcjpwYXNz", "")
    assert(basicRedacted:find("dXNlcjpwYXNz", 1, true) == nil and basicRedacted:find("Basic [REDACTED]", 1, true) ~= nil, "must redact Basic auth credentials, got: " .. basicRedacted)

    local utf8Huge = {}
    for i = 1, 25 do
      table.insert(utf8Huge, { id = i, ts = "2026-12-04 16:00:00", count = 1, source = "poll", method = "GET", endpoint = "/tasks", status = 500, message = string.rep("é", 600) })
    end
    local utf8Capped = ErrorLog.formatForClipboard(utf8Huge, { connected = true })
    assert(#utf8Capped <= 16384, "UTF-8 clipboard output must stay <= 16384 bytes")
    assert(utf8.len(utf8Capped) ~= nil, "UTF-8 clipboard truncation must not produce invalid UTF-8")

    local bloated = {}
    for i = 1, 80 do
      table.insert(bloated, { id = i, ts = "2026-12-04 16:00:00", count = 1, source = "poll", method = "GET", endpoint = "/tasks", status = 500, message = "Item #" .. tostring(i) })
    end
    local boundedOut = ErrorLog.formatForClipboard(bloated, { connected = true })
    assert(boundedOut:find("Item #80", 1, true) ~= nil, "must include newest entry #80")
    assert(boundedOut:find("Item #56", 1, true) ~= nil, "must include 25th newest entry #56")
    assert(boundedOut:find("Item #55", 1, true) == nil, "must cap formatted entries at MAX_ENTRIES (25)")
  `);
});

test("Service & Api (Task 2): records structured redacted errorLog across health/poll/mutations, prunes transient offline health errors on recovery while preserving API errors, and clears on clear_error_log", () => {
  runNoctaliaLua(`
    local secretTok = "super-secret-token-xyz-987"
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = secretTok

    local phase = "offline"
    _test_host.httpHandler = function(req)
      if phase == "offline" then
        return { ok = false, status = 0, body = "" }
      elseif phase == "poll_fail" then
        if req.url:find("/health", 1, true) then
          return { ok = true, status = 200, body = '{"ok":true}' }
        elseif req.url:find("/tasks", 1, true) then
          return { ok = false, status = 500, body = "Server exploded with token " .. secretTok }
        elseif req.url:find("/tags", 1, true) then
          return { ok = true, status = 200, body = "[]" }
        elseif req.url:find("/task-control/current", 1, true) then
          return { ok = true, status = 200, body = "null" }
        end
      elseif phase == "healthy" then
        if req.url:find("/health", 1, true) then
          return { ok = true, status = 200, body = '{"ok":true}' }
        elseif req.url:find("/tasks", 1, true) then
          if req.method == "POST" then
            return { ok = false, status = 400, body = "Bad task payload" }
          end
          return { ok = true, status = 200, body = "[]" }
        elseif req.url:find("/tags", 1, true) then
          return { ok = true, status = 200, body = "[]" }
        elseif req.url:find("/task-control/current", 1, true) then
          return { ok = true, status = 200, body = "null" }
        end
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()
    -- Trigger a second offline poll to test consecutive dedup
    update()

    local snap1 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(type(snap1.errorLog) == "table" and #snap1.errorLog == 1, "two identical offline polls must collapse to 1 errorLog entry, got " .. tostring(snap1.errorLog and #snap1.errorLog))
    assert(snap1.errorLog[1].source == "health" and snap1.errorLog[1].method == "GET" and snap1.errorLog[1].endpoint == "/health" and snap1.errorLog[1].count == 2)

    -- Now poll fails on /tasks with echoed secret token
    phase = "poll_fail"
    update()
    local rawSnap2 = _test_host.stateStore.snapshot_json
    assert(rawSnap2:find(secretTok, 1, true) == nil, "snapshot_json must never leak active token in lastError or errorLog")
    local snap2 = noctalia.json.decode(rawSnap2)
    assert(#snap2.errorLog == 2, "poll failure must append second entry, got " .. tostring(#snap2.errorLog))
    assert(snap2.errorLog[2].source == "poll:tasks" and snap2.errorLog[2].method == "GET" and snap2.errorLog[2].endpoint == "/tasks?includeDone=true" and snap2.errorLog[2].status == 500)
    assert(snap2.errorLog[2].message:find("[REDACTED]", 1, true) ~= nil, "poll failure entry must contain [REDACTED]")

    -- Recovery poll clears lastError and prunes transient offline health (HTTP 0) errors while preserving real API errors
    phase = "healthy"
    update()
    local snap3 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snap3.connected == true and snap3.lastError == "", "healthy poll must clear lastError")
    assert(#snap3.errorLog == 1, "healthy poll must prune transient health HTTP 0 error and preserve poll error, got " .. tostring(#snap3.errorLog))
    assert(snap3.errorLog[1].source == "poll:tasks" and snap3.errorLog[1].status == 500, "preserved entry must be the poll:tasks HTTP 500 error")

    -- Mutation failure appends entry with source = quick_add
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 5001, action = "quick_add", text = "Test task" }))
    local snap4 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(#snap4.errorLog == 2, "mutation failure must append to errorLog, got " .. tostring(#snap4.errorLog))
    assert(snap4.errorLog[2].source == "quick_add" and snap4.errorLog[2].method == "POST" and snap4.errorLog[2].endpoint == "/tasks" and snap4.errorLog[2].status == 400)

    -- clear_error_log command clears both errorLog and lastError
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 5002, action = "clear_error_log" }))
    local snap5 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(type(snap5.errorLog) == "table" and #snap5.errorLog == 0, "clear_error_log must empty errorLog")
    assert(snap5.lastError == "", "clear_error_log must clear lastError")
  `);
});

test("ErrorLog.pruneTransientHealthErrors: removes only health HTTP 0 entries and preserves other errors", () => {
  runNoctaliaLua(`
    local ErrorLog = require("./lib/error_log.luau")

    -- Nil/empty inputs are safe no-ops
    assert(ErrorLog.pruneTransientHealthErrors(nil) == 0, "nil input should return 0")
    local empty = {}
    assert(ErrorLog.pruneTransientHealthErrors(empty) == 0, "empty table should return 0")

    local entries = {}
    ErrorLog.push(entries, { source = "health", method = "GET", endpoint = "/health", status = 0, message = "Super Productivity unreachable" })
    ErrorLog.push(entries, { source = "health", method = "GET", endpoint = "/health", status = 503, message = "HTTP 503: Service Unavailable" })
    ErrorLog.push(entries, { source = "poll:tasks", method = "GET", endpoint = "/tasks?includeDone=true", status = 500, message = "HTTP 500" })
    ErrorLog.push(entries, { source = "quick_add", method = "", endpoint = "", status = 0, message = "Invalid task input" })
    ErrorLog.push(entries, { source = "health", method = "GET", endpoint = "/health", status = 0, message = "Super Productivity is offline" })

    local removed = ErrorLog.pruneTransientHealthErrors(entries)
    assert(removed == 2, "expected 2 transient health HTTP 0 entries removed, got " .. tostring(removed))
    assert(#entries == 3, "expected 3 remaining entries, got " .. tostring(#entries))
    assert(entries[1].source == "health" and entries[1].status == 503, "health HTTP 503 must be preserved")
    assert(entries[2].source == "poll:tasks" and entries[2].status == 500, "poll:tasks HTTP 500 must be preserved")
    assert(entries[3].source == "quick_add" and entries[3].status == 0, "quick_add HTTP 0 must be preserved")
  `);
});

test("Panel Error Log & Copy (Task 3): plugin_api >= 56, connected/disconnected Copy & Log view, Clear command, and copy feedback", () => {
  const toml = fs.readFileSync(MANIFEST_PATH, "utf8");
  const apiMatch = toml.match(/^plugin_api\s*=\s*(\d+)/m);
  assert.ok(apiMatch && Number(apiMatch[1]) >= 56, "plugin.toml must declare plugin_api >= 56 for noctalia.copyToClipboard");

  runNoctaliaLua(`
    local function findNodes(node, pred, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if pred(node) then table.insert(out, node) end
      for _, c in ipairs(node.children or {}) do findNodes(c, pred, out) end
      return out
    end
    local function collectText(node, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if type(node.props) == "table" and type(node.props.text) == "string" then
        table.insert(out, node.props.text)
      end
      for _, c in ipairs(node.children or {}) do collectText(c, out) end
      return out
    end
    local function triggerButton(btn)
      assert(btn ~= nil, "expected button to exist")
      local fn = btn.props.onClick
      if type(fn) == "string" then
        assert(type(_G[fn]) == "function", "missing global handler: " .. fn)
        _G[fn]()
      elseif type(fn) == "function" then
        fn()
      else
        error("button has no clickable onClick handler")
      end
    end

    local sampleErrors = {
      { id = 1, ts = "2026-12-04 16:00:00", lastTs = "2026-12-04 16:00:20", count = 2, source = "health", method = "GET", endpoint = "/health", status = 0, message = "Super Productivity unreachable" },
      { id = 2, ts = "2026-12-04 16:01:00", lastTs = "2026-12-04 16:01:00", count = 1, source = "quick_add", method = "POST", endpoint = "/tasks", status = 401, message = "HTTP 401: Unauthorized" },
    }

    assert(loadfile(arg[1] .. "/panel.luau"))()
    onOpen(nil)

    -- 1. Connected screen with lastError + errorLog
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "HTTP 401: Unauthorized",
      errorLog = sampleErrors,
      polledAtMs = os.time() * 1000,
      todayDate = "2026-12-04",
      quickAddSuccessSeq = 0,
      tags = {},
      today = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0, availableTags = {} },
      yesterday = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0, availableTags = {} },
    }))

    -- Direct Copy button in error-strip
    local stripCopy = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "error-strip-copy" end)[1]
    assert(stripCopy ~= nil, "connected error-strip must include error-strip-copy button")
    triggerButton(stripCopy)
    assert(#_test_host.clipboardCalls == 1, "clicking error-strip Copy must call copyToClipboard once")
    assert(_test_host.clipboardCalls[1].mime == "text/plain", "copyToClipboard must use text/plain MIME")
    assert(_test_host.clipboardCalls[1].text:find("HTTP 401: Unauthorized", 1, true) ~= nil, "copied text must include latest error")
    assert(_test_host.clipboardCalls[1].text:find("(x2", 1, true) ~= nil, "copied text must include collapsed repeat count")
    local stripCopyAfter = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "error-strip-copy" end)[1]
    assert(stripCopyAfter.props.text == "Copied", "copy button must show Copied feedback, got: " .. tostring(stripCopyAfter.props.text))
    assert(_test_host.panel.wantsSecondTicks == true, "active Copied feedback must enable second ticks to auto-reset")

    -- Toggle Error Log view from header button
    local toggleBtn = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "toggle-error-log" end)[1]
    assert(toggleBtn ~= nil and toggleBtn.props.text == "2", "header toggle-error-log button must display count '2'")
    triggerButton(toggleBtn)
    local logTexts = table.concat(collectText(_test_host.panel.lastTree), " | ")
    assert(logTexts:find("Error Log (2)", 1, true) ~= nil, "expanded error log must show title 'Error Log (2)', got: " .. logTexts)
    local posNewest = logTexts:find("HTTP 401: Unauthorized", 1, true)
    local posOldest = logTexts:find("Super Productivity unreachable", 1, true)
    assert(posNewest and posOldest and posNewest < posOldest, "error log view must render entries newest-first")

    -- Clear button sends clear_error_log command
    local clearBtn = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "error-log-clear" end)[1]
    triggerButton(clearBtn)
    local clearCmd = noctalia.json.decode(_test_host.stateStore.panel_cmd_json)
    assert(clearCmd.action == "clear_error_log", "Clear button must send clear_error_log command")

    -- Close button collapses back to cockpit
    local closeBtn = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "error-log-close" end)[1]
    triggerButton(closeBtn)
    local collapsedTexts = table.concat(collectText(_test_host.panel.lastTree), " | ")
    assert(collapsedTexts:find("Error Log (2)", 1, true) == nil, "Close button must collapse Error Log view")

    -- 2. Disconnected screen exposes Copy and Log (N) + Copy failure handling
    _test_host.clipboardOk = false
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = false,
      lastError = "Super Productivity unreachable",
      errorLog = sampleErrors,
    }))
    local offlineCopy = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "offline-copy-error" end)[1]
    assert(offlineCopy ~= nil, "disconnected screen must include offline-copy-error button")
    triggerButton(offlineCopy)
    assert(#_test_host.clipboardCalls == 2, "disconnected Copy must call copyToClipboard")
    local offlineCopyAfter = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "offline-copy-error" end)[1]
    assert(offlineCopyAfter.props.text == "Copy failed", "failed clipboard copy must show 'Copy failed', got: " .. tostring(offlineCopyAfter.props.text))

    local offlineToggle = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "offline-toggle-log" end)[1]
    assert(offlineToggle ~= nil, "disconnected screen must include offline-toggle-log button when errors exist")
    triggerButton(offlineToggle)
    local offlineLogTexts = table.concat(collectText(_test_host.panel.lastTree), " | ")
    assert(offlineLogTexts:find("HTTP 401: Unauthorized", 1, true) ~= nil, "disconnected log toggle must display error history")

    onClose()
    assert(_test_host.panel.wantsSecondTicks == false, "onClose must disable second ticks")
  `);
});

test("Diagnostics & Probe (Task 1): resolveTokenWithSource, sanitizeEndpoint, and [Diagnostics]/[Probe] clipboard bundle", () => {
  runNoctaliaLua(`
    local Api = require("./lib/api.luau")
    local ErrorLog = require("./lib/error_log.luau")

    -- 1. Api.resolveTokenWithSource distinguishes config, file, and missing
    local tokCfg, srcCfg = Api.resolveTokenWithSource("  my-cfg-token  ")
    assert(tokCfg == "my-cfg-token" and srcCfg == "config", "expected config token source, got " .. tostring(srcCfg))

    _test_host.env.XDG_CONFIG_HOME = "/tmp/xdg-diag-test"
    _test_host.files["/tmp/xdg-diag-test/superProductivity/local-rest-api-token"] = "file-tok-123\\n"
    local tokFile, srcFile = Api.resolveTokenWithSource("")
    assert(tokFile == "file-tok-123" and srcFile == "file", "expected file token source, got " .. tostring(srcFile))
    assert(Api.resolveToken("") == "file-tok-123", "resolveToken must remain backward-compatible")

    _test_host.files["/tmp/xdg-diag-test/superProductivity/local-rest-api-token"] = nil
    local tokMiss, srcMiss = Api.resolveTokenWithSource("")
    assert(tokMiss == "" and srcMiss == "missing", "expected missing token source, got " .. tostring(srcMiss))

    -- 2. ErrorLog.sanitizeEndpoint rejects URLs with userinfo/query/fragment and strips path to scheme://host[:port]
    assert(ErrorLog.sanitizeEndpoint("http://user:secret@127.0.0.1:3876/tasks?token=abc#frag") == "invalid")
    assert(ErrorLog.sanitizeEndpoint("https://sp.example.com:8443/api/v1") == "https://sp.example.com:8443")
    assert(ErrorLog.sanitizeEndpoint("ftp://127.0.0.1:21") == "invalid")
    assert(ErrorLog.sanitizeEndpoint("") == "http://127.0.0.1:3876")

    -- 3. formatForClipboard includes [Diagnostics] + [Probe] and redacts secrets inside probe details
    local secret = "tok-secret-999"
    local bundle = ErrorLog.formatForClipboard({
      { id = 1, ts = "2026-12-04 17:20:00", lastTs = "2026-12-04 17:20:00", count = 1, source = "health", method = "GET", endpoint = "/health", status = 0, message = "Unreachable" },
    }, {
      connected = false,
      activeToken = secret,
      diagnostics = {
        apiEndpoint = "http://127.0.0.1:3876/ignored/path",
        tokenSource = "file",
        pollIntervalMs = 20000,
        rateLimitBackoffMs = 5000,
        lastPollDurationMs = 42,
        lastMutationAction = "quick_add",
        lastMutationDurationMs = 35,
        taskCount = 7,
        tagCount = 3,
        probe = {
          running = false,
          ranAt = "2026-12-04 17:25:00",
          ok = false,
          steps = {
            { id = "url", label = "API URL", ok = true, ms = 0, detail = "http://127.0.0.1:3876" },
            { id = "token", label = "API Token", ok = true, ms = 0, detail = "source=file" },
            { id = "health", label = "GET /health", ok = false, ms = 12, detail = "Err echoing " .. secret .. " Bearer rawtok" },
            { id = "auth", label = "Auth /current", ok = false, ms = 0, detail = "Skipped (health failed)" },
          },
        },
      },
    })
    assert(bundle:find("[Diagnostics] endpoint=http://127.0.0.1:3876 token=file interval=20s backoff=5s lastPoll=42ms", 1, true) ~= nil, "missing diagnostics header: " .. bundle)
    assert(bundle:find("lastAction=quick_add(35ms)", 1, true) ~= nil, "missing lastAction telemetry: " .. bundle)
    assert(bundle:find("tasks=7 tags=3", 1, true) ~= nil, "missing task/tag counts: " .. bundle)
    assert(bundle:find("[Probe 2026-12-04 17:25:00 ok=false]", 1, true) ~= nil, "missing probe header: " .. bundle)
    assert(bundle:find("PASS API URL (0ms): http://127.0.0.1:3876", 1, true) ~= nil, "missing PASS step: " .. bundle)
    assert(bundle:find("FAIL GET /health (12ms):", 1, true) ~= nil, "missing FAIL step: " .. bundle)
    assert(bundle:find(secret, 1, true) == nil, "bundle must redact active token in probe details")
    assert(bundle:find("rawtok", 1, true) == nil, "bundle must redact Bearer token in probe details")
    assert(bundle:find("/ignored/path", 1, true) == nil, "bundle must strip URL path to host[:port]")
    assert(#bundle <= 16384 and utf8.len(bundle) ~= nil, "bundle must stay <= 16KB and valid UTF-8")
  `);
});

test("Service Diagnostics & Probe (Task 2): tracks latencies/tokenSource, runs 4-step test_connection probe, redacts secrets, and ignores stale callbacks", () => {
  runNoctaliaLua(`
    local secretTok = "probe-secret-777"
    _test_host.config.api_url = "http://127.0.0.1:3876/ignored"
    _test_host.config.api_token = secretTok
    _test_host.nowMs = 1000000

    local mode = "healthy"
    _test_host.httpHandler = function(req)
      _test_host.nowMs = _test_host.nowMs + 15
      if mode == "offline" then
        return { ok = false, status = 502, body = "Bad gateway echoing " .. secretTok }
      end
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        if req.method == "POST" then
          return { ok = true, status = 200, body = '{"id":"new1"}' }
        end
        return { ok = true, status = 200, body = '[{"id":"t1","title":"One","isDone":false}]' }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = '[{"id":"g1","title":"Work"}]' }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()

    -- 1. Poll diagnostics populated with sanitized endpoint, tokenSource, interval, latency, counts
    local snap1 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(type(snap1.diagnostics) == "table", "snapshot must include diagnostics table")
    assert(snap1.diagnostics.apiEndpoint == "http://127.0.0.1:3876", "diagnostics.apiEndpoint must strip path, got: " .. tostring(snap1.diagnostics.apiEndpoint))
    assert(snap1.diagnostics.tokenSource == "config", "diagnostics.tokenSource must be 'config'")
    assert(snap1.diagnostics.pollIntervalMs == 10000, "idle pollIntervalMs must be 10000, got: " .. tostring(snap1.diagnostics.pollIntervalMs))
    assert(type(snap1.diagnostics.lastPollDurationMs) == "number" and snap1.diagnostics.lastPollDurationMs >= 15, "must record positive lastPollDurationMs")
    assert(snap1.diagnostics.taskCount == 1 and snap1.diagnostics.tagCount == 1, "must record task and tag counts")

    -- 2. Mutation latency tracked
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 7001, action = "quick_add", text = "Ship diagnostics" }))
    local snap2 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snap2.diagnostics.lastMutationAction == "quick_add", "must record lastMutationAction")
    assert(type(snap2.diagnostics.lastMutationDurationMs) == "number" and snap2.diagnostics.lastMutationDurationMs >= 15, "must record lastMutationDurationMs")

    -- 3. 4-step test_connection probe passes when healthy
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 7002, action = "test_connection" }))
    local snap3 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    local probe = snap3.diagnostics.probe
    assert(type(probe) == "table" and probe.running == false and probe.ok == true, "healthy test_connection must pass")
    assert(type(probe.steps) == "table" and #probe.steps == 4, "probe must contain 4 steps")
    assert(probe.steps[1].id == "url" and probe.steps[1].ok == true)
    assert(probe.steps[2].id == "token" and probe.steps[2].ok == true and probe.steps[2].detail == "source=config")
    assert(probe.steps[3].id == "health" and probe.steps[3].ok == true and probe.steps[3].ms >= 15)
    assert(probe.steps[4].id == "auth" and probe.steps[4].ok == true and probe.steps[4].ms >= 15)

    -- 4. test_connection when /health fails skips auth and redacts echoed secret token
    mode = "offline"
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 7003, action = "test_connection" }))
    local rawSnap4 = _test_host.stateStore.snapshot_json
    assert(rawSnap4:find(secretTok, 1, true) == nil, "probe failure snapshot must never leak secret token")
    local snap4 = noctalia.json.decode(rawSnap4)
    local probeFail = snap4.diagnostics.probe
    assert(probeFail.running == false and probeFail.ok == false, "offline probe must report ok=false")
    assert(probeFail.steps[3].id == "health" and probeFail.steps[3].ok == false and probeFail.steps[3].detail:find("[REDACTED]", 1, true) ~= nil)
    assert(probeFail.steps[4].id == "auth" and probeFail.steps[4].ok == false and probeFail.steps[4].detail == "Skipped (health failed)")
  `);
});

test("Panel Diagnostics & Probe UI (Task 3): telemetry strip, Test button, PASS/FAIL probe card, and enriched Copy bundle", () => {
  const diagModPath = path.join(NOCTALIA_DIR, "lib/panel_diagnostics.luau");
  assert.ok(fs.existsSync(diagModPath), "lib/panel_diagnostics.luau must exist");
  const diagSrc = fs.readFileSync(diagModPath, "utf8");
  assert.doesNotMatch(diagSrc, /\bnoctalia\.http\b/, "lib/panel_diagnostics.luau must never call noctalia.http");
  assert.doesNotMatch(diagSrc, /#[0-9a-fA-F]{6}\b/, "lib/panel_diagnostics.luau must not hardcode hex colors");

  runNoctaliaLua(`
    local function findNodes(node, pred, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if pred(node) then table.insert(out, node) end
      for _, c in ipairs(node.children or {}) do findNodes(c, pred, out) end
      return out
    end
    local function collectText(node, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if type(node.props) == "table" and type(node.props.text) == "string" then
        table.insert(out, node.props.text)
      end
      for _, c in ipairs(node.children or {}) do collectText(c, out) end
      return out
    end
    local function triggerButton(btn)
      assert(btn ~= nil, "expected button to exist")
      local fn = btn.props.onClick
      if type(fn) == "string" then
        _G[fn]()
      elseif type(fn) == "function" then
        fn()
      else
        error("button has no clickable onClick handler")
      end
    end

    local sampleProbe = {
      running = false,
      ranAt = "2026-12-04 17:25:00",
      ok = false,
      steps = {
        { id = "url", label = "API URL", ok = true, ms = 0, detail = "http://127.0.0.1:3876" },
        { id = "token", label = "API Token", ok = true, ms = 0, detail = "source=file" },
        { id = "health", label = "GET /health", ok = false, ms = 12, detail = "Super Productivity unreachable" },
        { id = "auth", label = "Auth /current", ok = false, ms = 0, detail = "Skipped (health failed)" },
      },
    }
    local sampleDiag = {
      apiEndpoint = "http://127.0.0.1:3876",
      tokenSource = "file",
      pollIntervalMs = 4000,
      rateLimitBackoffMs = 10000,
      pollInFlight = false,
      lastPollDurationMs = 42,
      lastMutationAction = "quick_add",
      lastMutationDurationMs = 35,
      taskCount = 5,
      tagCount = 2,
      probe = sampleProbe,
    }

    assert(loadfile(arg[1] .. "/panel.luau"))()
    onOpen(nil)

    -- 1. Connected view -> open Error Log -> verify telemetry strip, Test button, probe card, and enriched Copy
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      lastError = "",
      errorLog = {},
      polledAtMs = os.time() * 1000 - 3000,
      todayDate = "2026-12-04",
      quickAddSuccessSeq = 0,
      tags = {},
      today = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0, availableTags = {} },
      yesterday = { queued = {}, done = {}, queuedCount = 0, doneCount = 0, loggedTotalMs = 0, remainingMs = 0, availableTags = {} },
      diagnostics = sampleDiag,
    }))

    local toggleBtn = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "toggle-error-log" end)[1]
    triggerButton(toggleBtn)

    local logTexts = table.concat(collectText(_test_host.panel.lastTree), " | ")
    assert(logTexts:find("42ms", 1, true) ~= nil, "telemetry strip must show poll duration 42ms, got: " .. logTexts)
    assert(logTexts:find("Interval: 4s", 1, true) ~= nil, "telemetry strip must show poll interval, got: " .. logTexts)
    assert(logTexts:find("Backoff: 10s", 1, true) ~= nil, "telemetry strip must show backoff when > 0, got: " .. logTexts)
    assert(logTexts:find("Token: file", 1, true) ~= nil, "telemetry strip must show token source, got: " .. logTexts)
    assert(logTexts:find("quick_add (35ms)", 1, true) ~= nil, "telemetry strip must show last action latency, got: " .. logTexts)
    assert(logTexts:find("PASS", 1, true) ~= nil and logTexts:find("FAIL", 1, true) ~= nil, "probe card must show PASS and FAIL steps")

    local testBtn = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "error-log-test" end)[1]
    triggerButton(testBtn)
    local testCmd = noctalia.json.decode(_test_host.stateStore.panel_cmd_json)
    assert(testCmd.action == "test_connection", "Test button must dispatch test_connection command")

    local copyBtn = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "error-log-copy" end)[1]
    triggerButton(copyBtn)
    assert(#_test_host.clipboardCalls == 1, "Copy must call copyToClipboard")
    assert(_test_host.clipboardCalls[1].text:find("[Diagnostics]", 1, true) ~= nil, "copied bundle must include [Diagnostics]")
    assert(_test_host.clipboardCalls[1].text:find("[Probe", 1, true) ~= nil, "copied bundle must include [Probe]")

    -- 2. Disconnected view exposes offline-test-connection and renders probe card even when log is collapsed
    onCloseErrorLog()
    sampleDiag.probe.running = true
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = false,
      lastError = "Super Productivity unreachable",
      errorLog = {},
      diagnostics = sampleDiag,
    }))
    local offlineTest = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "offline-test-connection" end)[1]
    assert(offlineTest ~= nil and offlineTest.props.text == "Testing…", "disconnected Test button must show 'Testing…' while probe is running")
    local offlineTexts = table.concat(collectText(_test_host.panel.lastTree), " | ")
    assert(offlineTexts:find("Connection Test", 1, true) ~= nil, "disconnected view must render probe status card")

    onClose()
  `);
});

test("Code Review & Security Audit Fixes: stale probe guard, control-char token probe fail, double-click guard, and UI Bearer redaction", () => {
  runNoctaliaLua(`
    -- 1. Service: control-char token fails Step 2 ("token") in test_connection, and stale probe callback is ignored after onConfigChanged()
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "bad\\ntoken"
    local deferredCb = nil
    local origHttp = noctalia.http
    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      end
      return { ok = true, status = 200, body = "[]" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()

    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 8001, action = "test_connection" }))
    local snapCtrl = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snapCtrl.diagnostics.probe.steps[2].id == "token" and snapCtrl.diagnostics.probe.steps[2].ok == false, "control-char token must fail probe step 2")
    assert(snapCtrl.diagnostics.probe.steps[2].detail:find("control characters", 1, true) ~= nil, "step 2 detail must explain control-char rejection")

    -- Defer the next /health call to prove stale probe callback is ignored after onConfigChanged()
    _test_host.config.api_token = "valid-token-123"
    noctalia.http = function(req, cb)
      if req.url:find("/health", 1, true) and deferredCb == nil then
        deferredCb = cb
        return true
      end
      return origHttp(req, cb)
    end
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 8002, action = "test_connection" }))
    assert(deferredCb ~= nil, "expected probe /health callback to be captured")
    local snapRunning = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snapRunning.diagnostics.probe.running == true, "probe should be running before callback fires")

    -- Config change invalidates probeGeneration and clears state.probe
    noctalia.http = origHttp
    onConfigChanged()
    local snapReset = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snapReset.diagnostics.probe == nil, "onConfigChanged must clear prior probe")

    -- Firing the stale callback must NOT resurrect or overwrite state.probe
    deferredCb({ ok = true, status = 200, body = '{"ok":true}' })
    local snapAfterStale = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snapAfterStale.diagnostics.probe == nil, "stale probe callback must be ignored after onConfigChanged")

    -- 2. Panel: double-clicking Test while probe.running == true is a no-op, and UI redacts Bearer/Basic in untrusted snapshot_json
    local function collectText(node, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if type(node.props) == "table" and type(node.props.text) == "string" then
        table.insert(out, node.props.text)
      end
      for _, c in ipairs(node.children or {}) do collectText(c, out) end
      return out
    end

    assert(loadfile(arg[1] .. "/panel.luau"))()
    onOpen(nil)
    _test_host.stateStore.panel_cmd_json = nil
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = false,
      lastError = "Offline",
      errorLog = {
        { id = 1, ts = "2026-12-04 17:30:00", count = 1, source = "auth", method = "GET", endpoint = "/tasks", status = 401, message = "Leaked Bearer raw_jwt_999" },
      },
      diagnostics = {
        apiEndpoint = "http://127.0.0.1:3876",
        tokenSource = "config",
        pollIntervalMs = 20000,
        rateLimitBackoffMs = 0,
        probe = {
          running = true,
          ranAt = "2026-12-04 17:30:00",
          ok = false,
          steps = {
            { id = "auth", label = "Auth /current", ok = false, ms = 5, detail = "Header Basic c2VjcmV0" },
          },
        },
      },
    }))

    -- Clicking Test while probe is already running must not dispatch a duplicate command
    onTestConnectionClicked()
    assert(_test_host.stateStore.panel_cmd_json == nil, "clicking Test while probe is running must be a no-op")

    -- UI must redact Bearer/Basic credentials even from untrusted snapshot_json
    onToggleErrorLog()
    local rendered = table.concat(collectText(_test_host.panel.lastTree), " | ")
    assert(rendered:find("raw_jwt_999", 1, true) == nil, "panel error log must redact Bearer tokens from untrusted snapshots")
    assert(rendered:find("c2VjcmV0", 1, true) == nil, "panel probe card must redact Basic creds from untrusted snapshots")
    assert(rendered:find("[REDACTED]", 1, true) ~= nil, "panel must show [REDACTED] marker")
  `);
});

test("Task Sort (Task 1 — DayView): normalizes sort modes and sorts queued tasks deterministically with active pinned first", () => {
  runNoctaliaLua(`
    local DayView = require("./lib/day_view.luau")

    assert(DayView.normalizeSortMode(nil) == "default", "nil sortMode must normalize to default")
    assert(DayView.normalizeSortMode("unknown") == "default", "unknown sortMode must normalize to default")
    assert(DayView.normalizeSortMode("overdue") == "overdue", "overdue must be accepted")
    assert(DayView.normalizeSortMode("shortest") == "shortest", "shortest must be accepted")
    assert(DayView.normalizeSortMode("longest") == "longest", "longest must be accepted")
    assert(DayView.normalizeSortMode("alpha") == "alpha", "alpha must be accepted")

    local tasks = {
      { id = "t1", title = "Zebra unestimated", dueDay = "2026-12-05", timeEstimate = 0 },
      { id = "t2", title = "beta long", dueDay = "2026-12-05", timeEstimate = 3600000 },
      { id = "t3", title = "Alpha overdue", dueDay = "2026-12-03", timeEstimate = 1800000 },
      { id = "t4", title = "gamma short", dueDay = "2026-12-05", timeEstimate = 600000 },
      { id = "t5", title = "Active task", dueDay = "2026-12-05", timeEstimate = 7200000 },
    }

    local function idsOf(view)
      local out = {}
      for _, item in ipairs(view.queued) do
        table.insert(out, item.id)
      end
      return table.concat(out, ",")
    end

    local defToday = DayView.buildTodayAndYesterday(tasks, "t5", 1000, "2026-12-05", {}, "default")
    assert(idsOf(defToday) == "t5,t1,t2,t3,t4", "default sort failed: " .. idsOf(defToday))

    local overdueToday = DayView.buildTodayAndYesterday(tasks, "t5", 1000, "2026-12-05", {}, "overdue")
    assert(idsOf(overdueToday) == "t5,t3,t1,t2,t4", "overdue sort failed: " .. idsOf(overdueToday))

    local shortestToday = DayView.buildTodayAndYesterday(tasks, "t5", 1000, "2026-12-05", {}, "shortest")
    assert(idsOf(shortestToday) == "t5,t4,t3,t2,t1", "shortest sort failed: " .. idsOf(shortestToday))

    local longestToday = DayView.buildTodayAndYesterday(tasks, "t5", 1000, "2026-12-05", {}, "longest")
    assert(idsOf(longestToday) == "t5,t2,t3,t4,t1", "longest sort failed: " .. idsOf(longestToday))

    local alphaToday = DayView.buildTodayAndYesterday(tasks, "t5", 1000, "2026-12-05", {}, "alpha")
    assert(idsOf(alphaToday) == "t5,t3,t2,t4,t1", "alpha sort failed: " .. idsOf(alphaToday))

    -- Backward compatibility when sortMode is omitted
    local legacySnap = DayView.buildDaySnapshot(tasks, "t5", 1000, "today", "2026-12-05", {})
    assert(idsOf(legacySnap) == "t5,t1,t2,t3,t4", "legacy buildDaySnapshot without sortMode must match default")
  `);
});

test("Task Sort (Task 2 — Service, Panel & Sticky Note): persists sortMode, cycles via panel, and orders sticky note identically", () => {
  runNoctaliaLua(`
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-sort"
    local todayStr = os.date("%Y-%m-%d")
    local tasksJson = noctalia.json.encode({
      { id = "t1", title = "Zeta task", dueDay = todayStr, timeEstimate = 3600000 },
      { id = "t2", title = "Alpha task", dueDay = todayStr, timeEstimate = 600000 },
      { id = "t3", title = "Old overdue", dueDay = "2020-01-01", timeEstimate = 1800000 },
    })
    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = tasksJson }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    -- Pre-seed persisted sort mode before service startup
    _test_host.stateStore.task_sort_mode = "shortest"
    assert(loadfile(arg[1] .. "/service.luau"))()

    local snap1 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snap1.sortMode == "shortest", "service must restore persisted task_sort_mode: " .. tostring(snap1.sortMode))
    assert(snap1.today.queued[1].id == "t2" and snap1.today.queued[2].id == "t3" and snap1.today.queued[3].id == "t1", "service must publish shortest-sorted queued tasks")

    -- Load desktop_widget.luau and verify it renders in the exact same sorted order
    assert(loadfile(arg[1] .. "/desktop_widget.luau"))()
    local function collectRowKeys(node, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if type(node.props) == "table" and type(node.props.key) == "string" and node.props.key:sub(1, 4) == "row-" then
        table.insert(out, node.props.key)
      end
      for _, c in ipairs(node.children or {}) do collectRowKeys(c, out) end
      return out
    end
    local stickyOrder1 = table.concat(collectRowKeys(_test_host.desktopWidget.lastTree), ",")
    assert(stickyOrder1 == "row-t2,row-t3,row-t1", "sticky note must render sorted order: " .. stickyOrder1)

    -- Dispatch set_sort = "alpha" via panel_cmd_json and verify persistence + sticky note live update
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 9001, action = "set_sort", mode = "alpha" }))
    assert(_test_host.stateStore.task_sort_mode == "alpha", "service must persist task_sort_mode")
    local snap2 = noctalia.json.decode(_test_host.stateStore.snapshot_json)
    assert(snap2.sortMode == "alpha", "snapshot must reflect alpha sortMode")
    assert(snap2.today.queued[1].id == "t2" and snap2.today.queued[2].id == "t3" and snap2.today.queued[3].id == "t1", "alpha sort order: Alpha, Old, Zeta")
    local stickyOrder2 = table.concat(collectRowKeys(_test_host.desktopWidget.lastTree), ",")
    assert(stickyOrder2 == "row-t2,row-t3,row-t1", "sticky note must update to alpha order")

    -- Dispatch set_sort = "overdue"
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 9002, action = "set_sort", mode = "overdue" }))
    local stickyOrder3 = table.concat(collectRowKeys(_test_host.desktopWidget.lastTree), ",")
    assert(stickyOrder3 == "row-t3,row-t1,row-t2", "sticky note must update to overdue-first order: " .. stickyOrder3)

    -- Invalid sort mode falls back to "default"
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({ sender = "panel", seq = 9003, action = "set_sort", mode = "bogus" }))
    assert(_test_host.stateStore.task_sort_mode == "default", "invalid sort mode must normalize to default")

    -- Load panel.luau and verify sort-mode-toggle button + cycling
    local function findNodes(node, pred, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if pred(node) then table.insert(out, node) end
      for _, c in ipairs(node.children or {}) do findNodes(c, pred, out) end
      return out
    end
    assert(loadfile(arg[1] .. "/panel.luau"))()
    onOpen(nil)
    local sortBtn = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "sort-mode-toggle" end)[1]
    assert(sortBtn ~= nil and sortBtn.props.text == "Default", "panel must show sort-mode-toggle button with 'Default'")

    onCycleSortMode()
    local sentCmd = noctalia.json.decode(_test_host.stateStore.panel_cmd_json)
    assert(sentCmd.action == "set_sort" and sentCmd.mode == "overdue", "cycling from default must send overdue, got: " .. tostring(sentCmd.mode))

    local sortBtnAfter = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "sort-mode-toggle" end)[1]
    assert(sortBtnAfter ~= nil and sortBtnAfter.props.text == "Overdue", "panel sort button must update to 'Overdue'")
    onClose()
  `);
});

test("Workday Alerts (Task 3 — Widget): shows quiet over-estimate bar text and glyph without firing pop-ups", () => {
  runNoctaliaLua(`
    assert(loadfile(arg[1] .. "/widget.luau"))()

    -- Within estimate: unchanged player-play glyph and standard text
    local nowMs = os.time() * 1000
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      polledAtMs = nowMs,
      activeTask = { id = "t1", title = "Ship v1", elapsedMs = 1500000, timeEstimate = 1800000 },
      today = { queuedCount = 2, loggedTotalMs = 1500000 },
    }))
    assert(_test_host.bar.glyph == "player-play", "within-estimate task must keep player-play glyph, got: " .. tostring(_test_host.bar.glyph))
    assert(_test_host.bar.text:find("(+", 1, true) == nil, "within-estimate task must not show over-estimate suffix: " .. tostring(_test_host.bar.text))

    -- Over estimate by 5 minutes (2100s elapsed vs 1800s estimate): switches glyph & appends (+5m)
    noctalia.state.set("snapshot_json", noctalia.json.encode({
      connected = true,
      polledAtMs = nowMs,
      activeTask = { id = "t1", title = "Ship v1", elapsedMs = 2100000, timeEstimate = 1800000 },
      today = { queuedCount = 2, loggedTotalMs = 2100000 },
    }))
    assert(_test_host.bar.glyph == "alert-triangle", "over-estimate task must switch glyph to alert-triangle, got: " .. tostring(_test_host.bar.glyph))
    assert(_test_host.bar.text:find("(+5m)", 1, true) ~= nil, "over-estimate bar text must append (+5m), got: " .. tostring(_test_host.bar.text))
    assert(_test_host.bar.tooltip:find("Over estimate: +5m", 1, true) ~= nil, "over-estimate tooltip must show Over estimate: +5m, got: " .. tostring(_test_host.bar.tooltip))
    assert(#_test_host.toggledPanels == 0, "over-estimate must never toggle panels")
  `);
});

test("Scheduled Alert Pill (Service): never fires on idle, shows idle_pill on dueWithTime, and hides on dismiss/start/external completion/offline/config change", () => {
  runNoctaliaLua(`
    local todayStr = os.date("%Y-%m-%d")
    local baseMs = 1700000000000
    local due1Ms = baseMs + 60 * 60000
    local due2Ms = baseMs + 90 * 60000
    local due3Ms = baseMs + 120 * 60000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-sched"

    local healthy = true
    local currentBody = "null"
    local startedTaskIds = {}
    local tasks = {
      { id = "t-unsched", title = "Unscheduled task", dueDay = todayStr, timeEstimate = 1800000, isDone = false },
      { id = "t1", title = "Standup\\nline2", dueDay = todayStr, dueWithTime = due1Ms, isDone = false },
      { id = "t2", title = "Review PR", dueDay = todayStr, dueWithTime = due2Ms, isDone = false },
      { id = "t3", title = "Deploy prod", dueDay = todayStr, dueWithTime = due3Ms, isDone = false },
    }

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        if not healthy then
          return { ok = false, status = 0, body = "" }
        end
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.method == "POST" and req.url:find("/task-control/current", 1, true) then
        local body = noctalia.json.decode(req.body or "{}")
        table.insert(startedTaskIds, body.taskId)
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
    assert(#_test_host.layerCalls.shown == 0, "must not show idle_pill on startup")
    assert(#_test_host.notifyCalls == 0, "must not call noctalia.notify")

    -- 45 minutes idle with unscheduled task: still 0 popups
    _test_host.nowMs = baseMs + 45 * 60000
    update()
    assert(#_test_host.layerCalls.shown == 0, "must never show idle_pill from being idle")

    -- t1 reaches dueWithTime: shows idle_pill once with pillAlert
    _test_host.nowMs = due1Ms
    update()
    assert(#_test_host.layerCalls.shown == 1 and _test_host.layerCalls.shown[1] == "idle_pill", "must show idle_pill when t1 is due")
    assert(#_test_host.notifyCalls == 0, "must not call noctalia.notify for due-time alert")
    local snap1 = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snap1.pillAlert ~= nil and snap1.pillAlert.id == "t1", "snapshot.pillAlert must target t1")

    -- Stays open across subsequent polls without re-firing
    _test_host.nowMs = due1Ms + 60000
    update()
    assert(#_test_host.layerCalls.shown == 1 and #_test_host.layerCalls.hidden == 0, "pill must stay open until dismissed/acted on")

    -- Dismiss via layer_cmd_json hides pill immediately and clears pillAlert
    noctalia.state.set("layer_cmd_json", noctalia.json.encode({ sender = "layer", seq = 1, action = "dismiss_idle_pill" }))
    assert(#_test_host.layerCalls.hidden == 1 and _test_host.layerCalls.hidden[1] == "idle_pill", "dismiss_idle_pill must hide idle_pill")
    local snapAfterDismiss = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snapAfterDismiss.pillAlert == nil, "dismiss_idle_pill must clear snapshot.pillAlert")

    -- t2 reaches dueWithTime while t-unsched is active -> still pops up!
    currentBody = noctalia.json.encode({ id = "t-unsched", title = "Unscheduled task", timeSpent = 0 })
    _test_host.nowMs = due2Ms
    update()
    assert(#_test_host.layerCalls.shown == 2, "scheduled task must pop up even when another task is active")

    -- Starting t2 via layer_cmd_json invokes Api.startTask AND hides pill immediately
    noctalia.state.set("layer_cmd_json", noctalia.json.encode({ sender = "layer", seq = 2, action = "start", taskId = "t2" }))
    assert(#startedTaskIds == 1 and startedTaskIds[1] == "t2", "layer_cmd_json start must call Api.startTask for t2")
    assert(#_test_host.layerCalls.hidden == 2, "starting task from pill must hide idle_pill immediately")

    -- t3 reaches dueWithTime -> shows pill; going offline hides visible pill
    currentBody = "null"
    _test_host.nowMs = due3Ms
    update()
    assert(#_test_host.layerCalls.shown == 3, "must show idle_pill for t3")

    healthy = false
    _test_host.nowMs = due3Ms + 30000
    update()
    assert(#_test_host.layerCalls.hidden == 3, "going offline must hide visible idle_pill")

    -- External completion or starting of alerted task auto-hides pill
    healthy = true
    local due4Ms = baseMs + 150 * 60000
    table.insert(tasks, { id = "t4", title = "Ship release", dueDay = todayStr, dueWithTime = due4Ms, isDone = false })
    _test_host.nowMs = due4Ms
    update()
    assert(#_test_host.layerCalls.shown == 4, "must show idle_pill for t4")
    tasks[5].isDone = true
    _test_host.nowMs = due4Ms + 10000
    update()
    assert(#_test_host.layerCalls.hidden == 4, "completing alerted task externally must auto-hide idle_pill")

    -- onConfigChanged hides visible pill
    local due5Ms = baseMs + 180 * 60000
    table.insert(tasks, { id = "t5", title = "Config test", dueDay = todayStr, dueWithTime = due5Ms, isDone = false })
    _test_host.nowMs = due5Ms
    update()
    assert(#_test_host.layerCalls.shown == 5, "must show idle_pill for t5")
    onConfigChanged()
    assert(#_test_host.layerCalls.hidden == 5, "onConfigChanged must hide visible idle_pill")
    assert(#_test_host.notifyCalls == 0, "scheduled alerts must never call noctalia.notify")
  `);
});

test("Scheduled Alert Pill (Service): layer set_done hides idle_pill immediately while unrelated panel set_done leaves pill open", () => {
  runNoctaliaLua(`
    local todayStr = os.date("%Y-%m-%d")
    local baseMs = 1700000000000
    local dueMs = baseMs + 5 * 60000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-pill-done"

    local patched = {}
    local tasks = {
      { id = "t1", title = "Scheduled task", dueDay = todayStr, dueWithTime = dueMs, isDone = false },
      { id = "t2", title = "Other task", dueDay = todayStr, isDone = false },
    }

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      elseif req.method == "PATCH" and req.url:find("/tasks/", 1, true) then
        local taskId = req.url:match("/tasks/([^/?]+)")
        local body = noctalia.json.decode(req.body or "{}")
        table.insert(patched, { taskId = taskId, isDone = body.isDone })
        for _, t in ipairs(tasks) do
          if t.id == taskId then
            t.isDone = body.isDone == true
          end
        end
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = noctalia.json.encode(tasks) }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()

    -- Advance to dueMs -> pill pops up for t1
    _test_host.nowMs = dueMs
    update()
    assert(#_test_host.layerCalls.shown == 1, "expected idle_pill shown at dueMs")

    -- Completing unrelated t2 from panel_cmd_json must NOT hide the visible pill for t1
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({
      sender = "panel",
      seq = 1,
      action = "set_done",
      taskId = "t2",
      isDone = true,
    }))
    assert(#patched == 1 and patched[1].taskId == "t2" and patched[1].isDone == true, "expected PATCH /tasks/t2 isDone=true")
    assert(#_test_host.layerCalls.hidden == 0, "panel set_done on unrelated task must not hide idle_pill")

    -- Click Mark Done from the pill (layer_cmd_json) for t1 -> hides pill immediately and patches t1 done
    noctalia.state.set("layer_cmd_json", noctalia.json.encode({
      sender = "layer",
      seq = 1,
      action = "set_done",
      taskId = "t1",
      isDone = true,
    }))
    assert(#patched == 2 and patched[2].taskId == "t1" and patched[2].isDone == true, "expected PATCH /tasks/t1 isDone=true")
    assert(#_test_host.layerCalls.hidden == 1 and _test_host.layerCalls.hidden[1] == "idle_pill", "layer set_done must hide idle_pill immediately")
    assert(#_test_host.layerCalls.shown == 1, "follow-up poll after layer set_done must not re-show pill")
  `);
});

test("Quick-Add Time (Task 5 — Service): passes nowMs to QuickAdd.parse for dueWithTime and fires one-shot due-time pill alerts with redaction", () => {
  runNoctaliaLua(`
    local baseMs = 1700000000000
    local dueAtMs = baseMs + 60000
    local staleDueMs = baseMs - 35 * 60000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-due-secret"

    local healthy = true
    local createdPayloads = {}
    local currentTasks = {
      { id = "t-due", title = "Deploy\\nBearer super-secret-999", isDone = false, dueWithTime = dueAtMs },
      { id = "t-done", title = "Completed task", isDone = true, dueWithTime = dueAtMs },
      { id = "t-stale", title = "Old overdue task", isDone = false, dueWithTime = staleDueMs },
    }

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        if not healthy then return { ok = false, status = 0, body = "" } end
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.method == "POST" and req.url:find("/tasks", 1, true) then
        table.insert(createdPayloads, noctalia.json.decode(req.body or "{}"))
        return { ok = true, status = 200, body = '{"id":"new-1"}' }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = noctalia.json.encode(currentTasks) }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()
    -- At baseMs: t-due is 1m in the future, t-stale is 35m past (>30m window), t-done is done -> 0 pills, 0 notifications
    assert(#_test_host.layerCalls.shown == 0, "must not fire before dueWithTime or for stale/done tasks, got: " .. tostring(#_test_host.layerCalls.shown))
    assert(#_test_host.notifyCalls == 0, "must never fire noctalia.notify for due alerts")

    -- Quick-add with relative @+30m passes getNowMs() and sends dueWithTime in POST /tasks
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({
      sender = "panel",
      seq = 10,
      action = "quick_add",
      text = "Call dentist @+30m",
    }))
    assert(#createdPayloads == 1, "expected 1 POST /tasks payload")
    assert(createdPayloads[1].title == "Call dentist", "expected clean title, got: " .. tostring(createdPayloads[1].title))
    local expectedDue = math.floor(((baseMs + 30 * 60000) + 30000) / 60000) * 60000
    assert(createdPayloads[1].dueWithTime == expectedDue, "expected dueWithTime=" .. tostring(expectedDue) .. ", got: " .. tostring(createdPayloads[1].dueWithTime))

    -- Advance nowMs to dueAtMs: fires one-shot pill alert for t-due only, sanitized & secret-redacted
    _test_host.nowMs = dueAtMs
    update()
    assert(#_test_host.layerCalls.shown == 1 and _test_host.layerCalls.shown[1] == "idle_pill", "expected exactly 1 due-time pill alert, got: " .. tostring(#_test_host.layerCalls.shown))
    assert(#_test_host.notifyCalls == 0, "must not call noctalia.notify for due-time alert")
    local snap = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(type(snap.pillAlert) == "table" and snap.pillAlert.id == "t-due", "pillAlert must target t-due")
    local expectedHHMM = os.date("%H:%M", math.floor(dueAtMs / 1000))
    assert(snap.pillAlert.title:find("Deploy Bearer [REDACTED]", 1, true) ~= nil, "pillAlert.title must sanitize and redact Bearer token: " .. tostring(snap.pillAlert.title))
    assert(snap.pillAlert.title:find("super-secret-999", 1, true) == nil, "raw secret must not leak: " .. tostring(snap.pillAlert.title))
    assert(snap.pillAlert.scheduledTime == expectedHHMM, "pillAlert.scheduledTime must match HH:MM: " .. tostring(snap.pillAlert.scheduledTime))

    -- Subsequent poll 1 minute later must NOT re-fire t-due
    _test_host.nowMs = dueAtMs + 60000
    update()
    assert(#_test_host.layerCalls.shown == 1, "due-time pill alert must be one-shot")

    -- Offline state must not fire newly due tasks
    local offlineDueMs = dueAtMs + 120000
    table.insert(currentTasks, { id = "t-offline", title = "Offline task", isDone = false, dueWithTime = offlineDueMs })
    healthy = false
    _test_host.nowMs = offlineDueMs
    update()
    assert(#_test_host.layerCalls.shown == 1, "must not fire due-time alerts while offline")
  `);
});

test("Regression (Service CPU Budget): pollAll finishes /tasks in its own callback before fetching /current and /tags to publish snapshot", () => {
  runNoctaliaLua(`
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-budget"
    local order = {}
    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        table.insert(order, "health")
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        table.insert(order, "tasks")
        return { ok = true, status = 200, body = "[]" }
      elseif req.url:find("/task-control/current", 1, true) then
        table.insert(order, "current")
        return { ok = true, status = 200, body = "null" }
      elseif req.url:find("/tags", 1, true) then
        table.insert(order, "tags")
        return { ok = true, status = 200, body = "[]" }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()
    -- /tasks must be requested and completed BEFORE /current and /tags so publishSnapshot
    -- runs in a fresh tiny callback budget instead of the heavy /tasks json.decode callback
    assert(order[1] == "health", "step 1 must be health, got: " .. tostring(order[1]))
    assert(order[2] == "tasks", "step 2 must be tasks, got: " .. tostring(order[2]))
    assert(order[3] == "current" or order[3] == "tags", "step 3 must be current or tags, got: " .. tostring(order[3]))
    assert(order[4] == "current" or order[4] == "tags", "step 4 must be current or tags, got: " .. tostring(order[4]))
  `);
});

test("Regression (Stuck Poll Deadlock): Play button and periodic update recover automatically when an earlier /tasks HTTP callback aborts mid-flight", () => {
  runNoctaliaLua(`
    local todayStr = os.date("%Y-%m-%d")
    local baseMs = 1700000000000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-recover"

    local dropTasksOnce = false
    local activeBody = "null"
    local startedIds = {}

    local origHttp = noctalia.http
    noctalia.http = function(req, cb)
      if dropTasksOnce and req.url:find("/tasks", 1, true) then
        -- Simulate an async HTTP callback that aborts (e.g. Luau CPU budget exceeded)
        -- without invoking its completion handler.
        dropTasksOnce = false
        return true
      end
      return origHttp(req, cb)
    end

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.method == "POST" and req.url:find("/task-control/current", 1, true) then
        local body = noctalia.json.decode(req.body or "{}")
        table.insert(startedIds, body.taskId)
        activeBody = noctalia.json.encode({ id = body.taskId, title = "Started Task", timeSpent = 0, timeEstimate = 600000 })
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = activeBody }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = noctalia.json.encode({
          { id = "t1", title = "Started Task", dueDay = todayStr, isDone = false },
        }) }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = "[]" }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()

    -- 1. Trigger a poll whose /tasks callback aborts, leaving pollInFlight stuck true
    dropTasksOnce = true
    _test_host.nowMs = baseMs + 10000
    update()

    -- 2. 6 seconds later, user clicks Play -> must start task AND recover from stuck pollInFlight to publish activeTask
    _test_host.nowMs = baseMs + 16000
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({
      sender = "panel",
      seq = 1,
      action = "start",
      taskId = "t1",
    }))
    assert(#startedIds == 1 and startedIds[1] == "t1", "expected Play to POST /task-control/current for t1")
    local snap1 = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snap1.activeTask ~= nil and snap1.activeTask.id == "t1", "expected snapshot_json to recover and reflect activeTask t1 after Play")

    -- 3. Trigger another aborted poll; periodic update() after 16s must also self-heal
    dropTasksOnce = true
    _test_host.nowMs = baseMs + 30000
    update()
    activeBody = "null"
    _test_host.nowMs = baseMs + 46000
    update()
    local snap2 = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snap2.activeTask == nil, "expected periodic update() to recover from stuck pollInFlight after timeout")
  `);
});

test("Diagnostics Testing Menu: renders Test Pill and Test Toast buttons and triggers layer/notify via service and IPC", () => {
  runNoctaliaLua(`
    local function findNodes(node, pred, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if pred(node) then table.insert(out, node) end
      for _, c in ipairs(node.children or {}) do findNodes(c, pred, out) end
      return out
    end

    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-diag-test"
    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/task-control/current", 1, true) then
        return { ok = true, status = 200, body = "null" }
      end
      return { ok = true, status = 200, body = "[]" }
    end

    assert(loadfile(arg[1] .. "/service.luau"))()
    assert(loadfile(arg[1] .. "/panel.luau"))()
    onOpen(nil)
    onToggleErrorLog()

    local pillBtn = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "diag-test-pill" end)[1]
    local toastBtn = findNodes(_test_host.panel.lastTree, function(n) return n.kind == "button" and n.props.key == "diag-test-toast" end)[1]
    assert(pillBtn ~= nil and pillBtn.props.text == "Test Pill", "diagnostics view must render Test Pill button")
    assert(toastBtn ~= nil and toastBtn.props.text == "Test Toast", "diagnostics view must render Test Toast button")

    onTestIdlePillClicked()
    assert(#_test_host.layerCalls.shown == 1 and _test_host.layerCalls.shown[1] == "idle_pill", "Test Pill must show idle_pill layer")

    onTestDueToastClicked()
    assert(#_test_host.notifyCalls == 1 and _test_host.notifyCalls[1].title == "Task reminder", "Test Toast must fire Task reminder toast")

    -- IPC triggers work too
    onIpc("test_pill", nil)
    assert(#_test_host.layerCalls.shown == 2, "IPC test_pill must show idle_pill layer")
    onIpc("test_toast", nil)
    assert(#_test_host.notifyCalls == 2, "IPC test_toast must fire Task reminder toast")
    onClose()
  `);
});

test("Payload Diet (DayView): strips _order from all items and empties done subtasks while preserving counts and queued subtasks", () => {
  runNoctaliaLua(`
    local DayView = require("./lib/day_view.luau")
    local tasks = {
      -- Today queued parent with 2 subtasks
      { id = "tq1", title = "Today queued", isDone = false, dueDay = "2026-04-12", subTaskIds = { "tqs1", "tqs2" } },
      { id = "tqs1", title = "Queued sub 1", isDone = true, parentId = "tq1" },
      { id = "tqs2", title = "Queued sub 2", isDone = false, parentId = "tq1" },
      -- Today done parent with 2 subtasks
      { id = "td1", title = "Today done", isDone = true, doneOn = "2026-04-12", subTaskIds = { "tds1", "tds2" } },
      { id = "tds1", title = "Done sub 1", isDone = true, parentId = "td1" },
      { id = "tds2", title = "Done sub 2", isDone = false, parentId = "td1" },
      -- Yesterday queued parent with 1 subtask
      { id = "yq1", title = "Yesterday queued", isDone = false, dueDay = "2026-04-11", subTaskIds = { "yqs1" } },
      { id = "yqs1", title = "Yest queued sub", isDone = false, parentId = "yq1" },
      -- Yesterday done parent with 2 subtasks
      { id = "yd1", title = "Yesterday done", isDone = true, doneOn = "2026-04-11", subTaskIds = { "yds1", "yds2" } },
      { id = "yds1", title = "Yest done sub 1", isDone = true, parentId = "yd1" },
      { id = "yds2", title = "Yest done sub 2", isDone = true, parentId = "yd1" },
    }

    local todayView, yestView = DayView.buildTodayAndYesterday(tasks, nil, 0, "2026-04-12", {}, "default")
    assert(#todayView.queued == 2, "expected 2 today queued (tq1 + overdue yq1)")
    assert(#todayView.done == 1, "expected 1 today done")
    assert(#yestView.queued == 1, "expected 1 yesterday queued")
    assert(#yestView.done == 1, "expected 1 yesterday done")

    for _, bucket in ipairs({ todayView.queued, todayView.done, yestView.queued, yestView.done }) do
      for _, item in ipairs(bucket) do
        assert(item._order == nil, "item " .. tostring(item.id) .. " must not carry _order")
      end
    end

    -- Queued items retain full subtasks
    local tq1 = nil
    for _, item in ipairs(todayView.queued) do
      if item.id == "tq1" then tq1 = item end
    end
    assert(tq1 ~= nil, "tq1 must be present")
    assert(type(tq1.subtasks) == "table" and #tq1.subtasks == 2, "queued item must retain full subtasks")
    assert(tq1.subtaskTotal == 2 and tq1.subtaskDone == 1, "queued subtask counts must be preserved")
    assert(type(yestView.queued[1].subtasks) == "table" and #yestView.queued[1].subtasks == 1, "yesterday queued item must retain full subtasks")

    -- Done items have empty subtasks table while preserving subtaskTotal/subtaskDone
    local td1 = todayView.done[1]
    assert(type(td1.subtasks) == "table" and #td1.subtasks == 0, "today done item must have empty subtasks")
    assert(td1.subtaskTotal == 2 and td1.subtaskDone == 1, "today done item must preserve subtaskTotal/subtaskDone")

    local yd1 = yestView.done[1]
    assert(type(yd1.subtasks) == "table" and #yd1.subtasks == 0, "yesterday done item must have empty subtasks")
    assert(yd1.subtaskTotal == 2 and yd1.subtaskDone == 2, "yesterday done item must preserve subtaskTotal/subtaskDone")
  `);
});

test("Fingerprint Skip (Service): skips unchanged snapshot_json republish while still firing due-time pill alerts and republishes on any change", () => {
  runNoctaliaLua(`
    local baseMs = 1700000000000
    local dueAtMs = baseMs + 5 * 60000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-fp-test"

    local todayStr = os.date("%Y-%m-%d")
    local tasks = {
      { id = "t1", title = "Focus task", isDone = false, dueDay = todayStr, dueWithTime = dueAtMs, timeSpent = 0, timeEstimate = 1800000 },
    }
    local currentTask = nil
    local tags = { { id = "tag-1", title = "Work" } }
    local healthy = true

    _test_host.httpHandler = function(req)
      if req.url:find("/health", 1, true) then
        if not healthy then return { ok = false, status = 0, body = "" } end
        return { ok = true, status = 200, body = '{"ok":true}' }
      elseif req.url:find("/tasks", 1, true) then
        return { ok = true, status = 200, body = noctalia.json.encode(tasks) }
      elseif req.url:find("/task-control/current", 1, true) then
        if currentTask == nil then
          return { ok = true, status = 200, body = "null" }
        end
        return { ok = true, status = 200, body = noctalia.json.encode(currentTask) }
      elseif req.url:find("/tags", 1, true) then
        return { ok = true, status = 200, body = noctalia.json.encode(tags) }
      end
      return { ok = true, status = 200, body = "{}" }
    end

    local publishCount = 0
    noctalia.state.watch("snapshot_json", function()
      publishCount = publishCount + 1
    end)

    assert(loadfile(arg[1] .. "/service.luau"))()
    assert(publishCount == 1, "initial poll must publish snapshot_json once, got: " .. tostring(publishCount))

    -- Consecutive identical poll 1 minute later (before dueAtMs): must NOT republish snapshot_json
    _test_host.nowMs = baseMs + 60000
    update()
    assert(publishCount == 1, "identical poll before dueAtMs must skip snapshot_json republish, got: " .. tostring(publishCount))

    -- Consecutive identical poll at dueAtMs: fires due-time pill alert AND republishes snapshot_json with pillAlert
    _test_host.nowMs = dueAtMs
    update()
    assert(#_test_host.layerCalls.shown == 1 and _test_host.layerCalls.shown[1] == "idle_pill", "due-time pill alert must fire at dueAtMs")
    assert(#_test_host.notifyCalls == 0, "due-time alert must not call noctalia.notify")
    assert(publishCount == 2, "firing pillAlert must republish snapshot_json, got: " .. tostring(publishCount))

    -- Subsequent unchanged poll while pill stays open: skips snapshot_json republish
    _test_host.nowMs = dueAtMs + 60000
    update()
    assert(publishCount == 2, "unchanged poll while pill stays open must skip snapshot_json republish, got: " .. tostring(publishCount))

    -- Task change (timeSpent changes) immediately republishes
    tasks[1].timeSpent = 60000
    _test_host.nowMs = dueAtMs + 11 * 60000
    update()
    assert(publishCount == 3, "task change must immediately republish snapshot_json, got: " .. tostring(publishCount))

    -- Active task change immediately republishes (and auto-hides pill since t1 started)
    currentTask = { id = "t1", title = "Focus task", timeSpent = 60000, timeEstimate = 1800000 }
    _test_host.nowMs = dueAtMs + 12 * 60000
    update()
    assert(publishCount == 4, "activeTask change must immediately republish snapshot_json, got: " .. tostring(publishCount))

    -- Sort mode change immediately republishes
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({
      sender = "panel",
      seq = 1,
      action = "set_sort",
      mode = "alpha",
    }))
    assert(publishCount == 5, "set_sort must immediately republish snapshot_json, got: " .. tostring(publishCount))

    -- Going offline (error log + connected change) immediately republishes
    healthy = false
    _test_host.nowMs = dueAtMs + 13 * 60000
    update()
    assert(publishCount == 6, "offline error must immediately republish snapshot_json, got: " .. tostring(publishCount))

    -- clear_error_log forces republish
    noctalia.state.set("panel_cmd_json", noctalia.json.encode({
      sender = "panel",
      seq = 2,
      action = "clear_error_log",
    }))
    assert(publishCount == 7, "clear_error_log must immediately republish snapshot_json, got: " .. tostring(publishCount))

    -- onConfigChanged forces republish even if state is otherwise identical
    healthy = true
    onConfigChanged()
    assert(publishCount == 8, "onConfigChanged must force republish, got: " .. tostring(publishCount))
    local countBeforeSecondConfig = publishCount
    onConfigChanged()
    assert(publishCount == countBeforeSecondConfig + 1, "onConfigChanged must force republish even on identical data, got: " .. tostring(publishCount))
  `);
});

test("Scheduled Alert Pill v2 (Service): reschedule auto-hide, FIFO queue with moreCount advancement, 10m snooze with auto-cancel, and 30m catch-up window", () => {
  runNoctaliaLua(`
    local todayStr = os.date("%Y-%m-%d")
    local baseMs = 1700000000000
    _test_host.nowMs = baseMs
    _test_host.config.api_url = "http://127.0.0.1:3876"
    _test_host.config.api_token = "tok-pill-v2"

    local tasks = {
      -- 35m old: outside 30m catch-up window -> must NOT fire
      { id = "t-too-old", title = "Ancient task", dueDay = todayStr, dueWithTime = baseMs - 35 * 60000, isDone = false },
      -- 20m old: inside 30m catch-up window -> must fire once on startup
      { id = "t-catchup", title = "Missed after sleep", dueDay = todayStr, dueWithTime = baseMs - 20 * 60000, isDone = false },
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

    -- 1. 30m catch-up window fired t-catchup (20m old) and skipped t-too-old (35m old)
    assert(#_test_host.layerCalls.shown == 1, "expected 1 catch-up alert on startup, got: " .. tostring(#_test_host.layerCalls.shown))
    assert(#_test_host.notifyCalls == 0, "must stay silent (zero noctalia.notify calls)")
    local snap0 = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snap0.pillAlert ~= nil and snap0.pillAlert.id == "t-catchup", "expected t-catchup in pillAlert")
    assert(snap0.pillAlert.moreCount == 0, "expected moreCount == 0, got: " .. tostring(snap0.pillAlert.moreCount))

    -- 2. Rescheduling t-catchup externally to a future time auto-hides the pill immediately on next poll
    tasks[2].dueWithTime = baseMs + 120 * 60000
    _test_host.nowMs = baseMs + 10000
    update()
    assert(#_test_host.layerCalls.hidden == 1, "rescheduling alerted task must auto-hide pill")
    local snapAfterResched = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snapAfterResched.pillAlert == nil, "rescheduled task must clear snapshot.pillAlert")

    -- 3. FIFO queue: two tasks become due together (listed out of due order -> earliest dueWithTime first)
    local dueEarlier = baseMs + 5 * 60000
    local dueLater = baseMs + 6 * 60000
    table.insert(tasks, { id = "t-second", title = "Second due", dueDay = todayStr, dueWithTime = dueLater, isDone = false })
    table.insert(tasks, { id = "t-first", title = "First due", dueDay = todayStr, dueWithTime = dueEarlier, isDone = false })
    _test_host.nowMs = dueLater
    update()
    local snapQ1 = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snapQ1.pillAlert ~= nil and snapQ1.pillAlert.id == "t-first", "FIFO queue must show earliest dueWithTime first, got: " .. tostring(snapQ1.pillAlert and snapQ1.pillAlert.id))
    assert(snapQ1.pillAlert.moreCount == 1, "expected moreCount == 1 when 2 tasks queued, got: " .. tostring(snapQ1.pillAlert.moreCount))

    -- Dismissing front alert advances to t-second WITHOUT hiding the pill layer
    local hiddenBeforeAdvance = #_test_host.layerCalls.hidden
    noctalia.state.set("layer_cmd_json", noctalia.json.encode({ sender = "layer", seq = 1, action = "dismiss_idle_pill" }))
    assert(#_test_host.layerCalls.hidden == hiddenBeforeAdvance, "dismissing front alert while another is queued must keep pill open")
    local snapQ2 = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snapQ2.pillAlert ~= nil and snapQ2.pillAlert.id == "t-second", "queue must advance to t-second, got: " .. tostring(snapQ2.pillAlert and snapQ2.pillAlert.id))
    assert(snapQ2.pillAlert.moreCount == 0, "expected moreCount == 0 after advancing, got: " .. tostring(snapQ2.pillAlert.moreCount))

    -- 4. Snoozing t-second hides pill (queue empty), stays silent at +9m, and re-surfaces at +10m
    noctalia.state.set("layer_cmd_json", noctalia.json.encode({ sender = "layer", seq = 2, action = "snooze_idle_pill", taskId = "t-second" }))
    assert(#_test_host.layerCalls.hidden == hiddenBeforeAdvance + 1, "snoozing last queued alert must hide pill")
    local snapSnoozed = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snapSnoozed.pillAlert == nil, "snoozing last alert must clear pillAlert")

    local shownBeforeWake = #_test_host.layerCalls.shown
    _test_host.nowMs = dueLater + 9 * 60000
    update()
    assert(#_test_host.layerCalls.shown == shownBeforeWake, "snoozed alert must not wake before 10m")

    _test_host.nowMs = dueLater + 10 * 60000
    update()
    assert(#_test_host.layerCalls.shown == shownBeforeWake + 1, "snoozed alert must wake at +10m")
    local snapWoke = noctalia.json.decode(noctalia.state.get("snapshot_json"))
    assert(snapWoke.pillAlert ~= nil and snapWoke.pillAlert.id == "t-second", "woken snooze must show t-second again")

    -- 5. Snoozing t-second again and marking it done before +10m auto-cancels snooze
    noctalia.state.set("layer_cmd_json", noctalia.json.encode({ sender = "layer", seq = 3, action = "snooze_idle_pill", taskId = "t-second" }))
    local shownAfterSecondSnooze = #_test_host.layerCalls.shown
    tasks[3].isDone = true
    _test_host.nowMs = dueLater + 15 * 60000
    update()
    _test_host.nowMs = dueLater + 21 * 60000
    update()
    assert(#_test_host.layerCalls.shown == shownAfterSecondSnooze, "completing a snoozed task before wake must cancel snooze")
    assert(#_test_host.notifyCalls == 0, "must remain completely silent (zero noctalia.notify calls)")
  `);
});

test("Security Hardening (NSP-04): TimeUtil.sanitizeErrorSnippet and ErrorLog.redactSecrets redact Basic, X-API-Key, Cookie, Set-Cookie, and token/api_key query params", () => {
  runNoctaliaLua(`
    local TimeUtil = require("./lib/time_util.luau")
    local ErrorLog = require("./lib/error_log.luau")

    local sample = "Basic dXNlcjpwYXNz | X-API-Key: key_secret_999 | Cookie: sid=cook_secret_1; session=cook_secret_2 | Set-Cookie: auth=set_secret_2; HttpOnly | https://host/api?token=qtok_secret_3&api_key=qkey_secret_4"

    local snippet = TimeUtil.sanitizeErrorSnippet(sample, 400)
    assert(snippet:find("dXNlcjpwYXNz", 1, true) == nil, "sanitizeErrorSnippet must redact Basic: " .. snippet)
    assert(snippet:find("key_secret_999", 1, true) == nil, "sanitizeErrorSnippet must redact X-API-Key: " .. snippet)
    assert(snippet:find("cook_secret_1", 1, true) == nil, "sanitizeErrorSnippet must redact Cookie: " .. snippet)
    assert(snippet:find("cook_secret_2", 1, true) == nil, "sanitizeErrorSnippet must redact subsequent Cookie values: " .. snippet)
    assert(snippet:find("set_secret_2", 1, true) == nil, "sanitizeErrorSnippet must redact Set-Cookie: " .. snippet)
    assert(snippet:find("qtok_secret_3", 1, true) == nil, "sanitizeErrorSnippet must redact token= param: " .. snippet)
    assert(snippet:find("qkey_secret_4", 1, true) == nil, "sanitizeErrorSnippet must redact api_key= param: " .. snippet)

    local redacted = ErrorLog.redactSecrets(sample, "", 400)
    assert(redacted:find("dXNlcjpwYXNz", 1, true) == nil, "ErrorLog.redactSecrets must redact Basic: " .. redacted)
    assert(redacted:find("key_secret_999", 1, true) == nil, "ErrorLog.redactSecrets must redact X-API-Key: " .. redacted)
    assert(redacted:find("cook_secret_1", 1, true) == nil, "ErrorLog.redactSecrets must redact Cookie: " .. redacted)
    assert(redacted:find("cook_secret_2", 1, true) == nil, "ErrorLog.redactSecrets must redact subsequent Cookie values: " .. redacted)
    assert(redacted:find("set_secret_2", 1, true) == nil, "ErrorLog.redactSecrets must redact Set-Cookie: " .. redacted)
    assert(redacted:find("qtok_secret_3", 1, true) == nil, "ErrorLog.redactSecrets must redact token= param: " .. redacted)
    assert(redacted:find("qkey_secret_4", 1, true) == nil, "ErrorLog.redactSecrets must redact api_key= param: " .. redacted)
  `);
});
