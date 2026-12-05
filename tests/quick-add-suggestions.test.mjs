import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { runNoctaliaLua } from "./helpers/run-noctalia-lua.mjs";

const NOCTALIA_DIR = path.resolve(process.cwd());

test("Quick-Add Time (Unit): QuickAdd.parse handles @HH:MM, @+<duration>, combined dates, rejects invalid times, and preserves existing syntax", () => {
  runNoctaliaLua(`
    local QuickAdd = require("./lib/quick_add.luau")

    local tags = {
      { id = "t-work", title = "Work" },
      { id = "t-urgent", title = "Urgent" },
    }
    local today = "2026-06-10"
    local nowSec = os.time({ year = 2026, month = 6, day = 10, hour = 18, min = 40, sec = 0 })
    local nowMs = nowSec * 1000

    -- 1. @HH:MM on today
    local res1 = QuickAdd.parse("Call Alex @19:30 ~30m #work", tags, today, nowMs)
    assert(res1.ok == true, "expected ok=true")
    assert(res1.hasExplicitTime == true, "expected hasExplicitTime=true")
    assert(res1.hasExplicitDate == false, "expected hasExplicitDate=false")
    assert(res1.taskPayload.title == "Call Alex", "got title: " .. tostring(res1.taskPayload.title))
    assert(res1.taskPayload.dueDay == "2026-06-10", "got dueDay: " .. tostring(res1.taskPayload.dueDay))
    assert(res1.taskPayload.timeEstimate == 1800000)
    assert(res1.taskPayload.tagIds[1] == "t-work")
    local expected1930 = os.time({ year = 2026, month = 6, day = 10, hour = 19, min = 30, sec = 0 }) * 1000
    assert(res1.taskPayload.dueWithTime == expected1930, "expected " .. tostring(expected1930) .. ", got " .. tostring(res1.taskPayload.dueWithTime))

    -- 2. Combined @tomorrow @09:00 and reversed @09:00 @tomorrow
    local expectedTmr0900 = os.time({ year = 2026, month = 6, day = 11, hour = 9, min = 0, sec = 0 }) * 1000
    local res2a = QuickAdd.parse("Morning standup @tomorrow @09:00", tags, today, nowMs)
    assert(res2a.ok == true)
    assert(res2a.hasExplicitDate == true)
    assert(res2a.hasExplicitTime == true)
    assert(res2a.taskPayload.dueDay == "2026-06-11")
    assert(res2a.taskPayload.dueWithTime == expectedTmr0900)
    assert(res2a.taskPayload.title == "Morning standup")

    local res2b = QuickAdd.parse("Morning standup @09:00 @tomorrow", tags, today, nowMs)
    assert(res2b.ok == true)
    assert(res2b.hasExplicitDate == true)
    assert(res2b.hasExplicitTime == true)
    assert(res2b.taskPayload.dueDay == "2026-06-11")
    assert(res2b.taskPayload.dueWithTime == expectedTmr0900)

    -- 3. Relative @+<duration> (@+15m, @+30m, @+1h, @+1h30m)
    local res3a = QuickAdd.parse("Check oven @+15m", tags, today, nowMs)
    assert(res3a.ok == true)
    assert(res3a.hasExplicitTime == true)
    assert(res3a.taskPayload.title == "Check oven")
    assert(res3a.taskPayload.dueWithTime == nowMs + 15 * 60000)
    assert(res3a.taskPayload.dueDay == "2026-06-10")

    local res3b = QuickAdd.parse("Stretch @+1h30m", tags, today, nowMs)
    assert(res3b.ok == true)
    assert(res3b.hasExplicitTime == true)
    assert(res3b.taskPayload.dueWithTime == nowMs + 90 * 60000)

    -- 4. Relative @+30m rolling past midnight updates dueDay
    local lateSec = os.time({ year = 2026, month = 6, day = 10, hour = 23, min = 45, sec = 0 })
    local resMidnight = QuickAdd.parse("Late deploy @+30m", tags, today, lateSec * 1000)
    assert(resMidnight.ok == true)
    assert(resMidnight.hasExplicitTime == true)
    assert(resMidnight.taskPayload.dueDay == "2026-06-11", "midnight rollover should update dueDay, got " .. tostring(resMidnight.taskPayload.dueDay))
    assert(resMidnight.taskPayload.dueWithTime == (lateSec + 1800) * 1000)

    -- 5. 24h cap on @+<duration>
    local resCapOk = QuickAdd.parse("Exact cap @+24h", tags, today, nowMs)
    assert(resCapOk.ok == true and resCapOk.hasExplicitTime == true)
    local resCapOver = QuickAdd.parse("Over cap @+25h", tags, today, nowMs)
    assert(resCapOver.ok == true)
    assert(resCapOver.hasExplicitTime == false, "@+25h must be rejected")
    assert(resCapOver.taskPayload.dueWithTime == nil)
    assert(resCapOver.taskPayload.title == "Over cap @+25h")

    -- 6. Reject invalid clock times (@25:99, @24:00, @12:60)
    for _, bad in ipairs({ "@25:99", "@24:00", "@12:60" }) do
      local r = QuickAdd.parse("Invalid " .. bad, tags, today, nowMs)
      assert(r.ok == true)
      assert(r.hasExplicitTime == false, bad .. " must not set hasExplicitTime")
      assert(r.taskPayload.dueWithTime == nil, bad .. " must not set dueWithTime")
      assert(r.taskPayload.title == "Invalid " .. bad, bad .. " must remain in title")
    end

    -- 7. Backward compatibility when nowMs is omitted
    local resLegacy = QuickAdd.parse("Ship PR #urgent 1.5h @2026-06-20", tags, today)
    assert(resLegacy.ok == true)
    assert(resLegacy.hasExplicitDate == true)
    assert(resLegacy.hasExplicitTime == false)
    assert(resLegacy.taskPayload.dueDay == "2026-06-20")
    assert(resLegacy.taskPayload.dueWithTime == nil)
    assert(resLegacy.taskPayload.timeEstimate == 5400000)
    assert(resLegacy.taskPayload.tagIds[1] == "t-urgent")
  `);
});

test("Quick-Add Time (Unit): QuickAdd.getSuggestions filters ~ and @ tokens, caps at 5, and returns {} on empty or trailing whitespace", () => {
  runNoctaliaLua(`
    local QuickAdd = require("./lib/quick_add.luau")

    local nowSec = os.time({ year = 2026, month = 6, day = 10, hour = 18, min = 40, sec = 0 })
    local nowMs = nowSec * 1000

    -- Empty / whitespace / non-trigger inputs return {}
    assert(#QuickAdd.getSuggestions("", nowMs) == 0)
    assert(#QuickAdd.getSuggestions("   ", nowMs) == 0)
    assert(#QuickAdd.getSuggestions("Buy milk", nowMs) == 0)
    assert(#QuickAdd.getSuggestions("Buy milk ~30m ", nowMs) == 0, "trailing space must dismiss suggestions")
    assert(#QuickAdd.getSuggestions("Buy milk @ ", nowMs) == 0, "trailing space after @ must dismiss suggestions")

    -- Trailing ~ returns up to 5 estimate suggestions
    local estAll = QuickAdd.getSuggestions("Write docs ~", nowMs)
    assert(#estAll >= 1 and #estAll <= 5, "expected 1..5 estimate suggestions, got " .. tostring(#estAll))
    for _, item in ipairs(estAll) do
      assert(item.kind == "estimate", "expected kind=estimate")
      assert(item.token:sub(1, 1) == "~")
      assert(type(item.label) == "string" and #item.label > 0)
    end

    -- Prefix filtering on ~1 (case-insensitive)
    local estOne = QuickAdd.getSuggestions("Write docs ~1", nowMs)
    assert(#estOne == 3, "expected ~15m, ~1h, ~1h30m; got " .. tostring(#estOne))
    assert(estOne[1].token == "~15m")
    assert(estOne[2].token == "~1h")
    assert(estOne[3].token == "~1h30m")

    local estUpper = QuickAdd.getSuggestions("Write docs ~1H", nowMs)
    assert(#estUpper == 2, "case-insensitive ~1H should match ~1h and ~1h30m")

    -- Trailing @ returns up to 5 date/time-alert suggestions with upcoming clock slots
    local atAll = QuickAdd.getSuggestions("Standup @", nowMs)
    assert(#atAll >= 1 and #atAll <= 5, "expected 1..5 @ suggestions, got " .. tostring(#atAll))
    local foundUpcomingClock = false
    for _, item in ipairs(atAll) do
      assert(item.kind == "time_alert", "expected kind=time_alert")
      assert(item.token:sub(1, 1) == "@")
      assert(type(item.label) == "string" and #item.label > 0)
      if item.token == "@19:00" then
        foundUpcomingClock = true
      end
    end
    assert(foundUpcomingClock == true, "expected upcoming rounded slot @19:00 when now is 18:40")

    -- Filtering @+ returns relative offsets
    local atPlus = QuickAdd.getSuggestions("Standup @+", nowMs)
    assert(#atPlus >= 3 and #atPlus <= 5)
    local plusTokens = {}
    for _, item in ipairs(atPlus) do plusTokens[item.token] = true end
    assert(plusTokens["@+15m"] == true)
    assert(plusTokens["@+30m"] == true)
    assert(plusTokens["@+1h"] == true)

    -- Filtering @t returns @today and @tomorrow
    local atT = QuickAdd.getSuggestions("Standup @t", nowMs)
    assert(#atT == 2, "expected @today and @tomorrow, got " .. tostring(#atT))
    assert(atT[1].token == "@today")
    assert(atT[2].token == "@tomorrow")

    -- Filtering @19 matches upcoming 19:xx slots
    local at19 = QuickAdd.getSuggestions("Standup @19", nowMs)
    assert(#at19 >= 2, "expected @19:00 and @19:30")
    assert(at19[1].token == "@19:00")
    assert(at19[2].token == "@19:30")
  `);
});

test("Quick-Add Time (Unit): QuickAdd.applySuggestion replaces only trailing partial token with trailing space", () => {
  runNoctaliaLua(`
    local QuickAdd = require("./lib/quick_add.luau")

    assert(QuickAdd.applySuggestion("Buy milk ~1", "~15m") == "Buy milk ~15m ")
    assert(QuickAdd.applySuggestion("Call mom @tomorrow @19", "@19:30") == "Call mom @tomorrow @19:30 ")
    assert(QuickAdd.applySuggestion("~", "~30m") == "~30m ")
    assert(QuickAdd.applySuggestion("", "@+30m") == "@+30m ")
    assert(QuickAdd.applySuggestion("Buy milk ", "~30m") == "Buy milk ~30m ")
  `);
});

test("Quick-Add Time (Behavioral): panel.luau renders suggestion dropdown on ~/@, applies click, bumps inputResetRev, and shows bell preview pill", () => {
  const panelSrc = fs.readFileSync(path.join(NOCTALIA_DIR, "panel.luau"), "utf8");
  assert.doesNotMatch(panelSrc, /noctalia\.http/, "panel.luau must never call noctalia.http");
  assert.doesNotMatch(panelSrc, /["']#[0-9a-fA-F]{3,8}["']/, "panel.luau must not hardcode hex colors");

  runNoctaliaLua(`
    local nowSec = os.time({ year = 2026, month = 6, day = 10, hour = 18, min = 40, sec = 0 })
    _G._test_host.nowMs = nowSec * 1000

    local snap = {
      connected = true,
      todayDate = "2026-06-10",
      yesterdayDate = "2026-06-09",
      polledAtMs = _G._test_host.nowMs,
      tags = { { id = "t1", title = "Work" } },
      today = { queued = {}, done = {}, availableTags = {}, loggedTotalMs = 0, remainingMs = 0 },
      yesterday = { queued = {}, done = {}, availableTags = {}, loggedTotalMs = 0, remainingMs = 0 },
    }
    noctalia.state.set("snapshot_json", noctalia.json.encode(snap))

    dofile(arg[1] .. "/panel.luau")
    onOpen({})

    local function findByKey(node, targetKey)
      if type(node) ~= "table" then return nil end
      if type(node.props) == "table" and node.props.key == targetKey then
        return node
      end
      if type(node.children) == "table" then
        for _, child in ipairs(node.children) do
          local hit = findByKey(child, targetKey)
          if hit then return hit end
        end
      end
      return nil
    end

    local function findByKeyPrefix(node, prefix, out)
      out = out or {}
      if type(node) ~= "table" then return out end
      if type(node.props) == "table" and type(node.props.key) == "string" and node.props.key:sub(1, #prefix) == prefix then
        table.insert(out, node)
      end
      if type(node.children) == "table" then
        for _, child in ipairs(node.children) do
          findByKeyPrefix(child, prefix, out)
        end
      end
      return out
    end

    -- Initially no dropdown
    assert(#findByKeyPrefix(_G._test_host.panel.lastTree, "qa-suggest-") == 0)

    -- Typing ~ renders up to 5 estimate suggestion buttons with clock glyph
    onQuickAddChanged("Write spec ~")
    local estBtns = findByKeyPrefix(_G._test_host.panel.lastTree, "qa-suggest-")
    assert(#estBtns >= 1 and #estBtns <= 5, "expected 1..5 suggestion buttons, got " .. tostring(#estBtns))
    assert(estBtns[1].props.key == "qa-suggest-1")
    assert(estBtns[1].props.glyph == "clock", "estimate suggestion should use clock glyph")
    assert(type(estBtns[1].props.onClick) == "function")

    -- Clicking first estimate suggestion (~15m) replaces trailing token, bumps inputResetRev, closes dropdown, shows clock preview pill
    estBtns[1].props.onClick()
    assert(#findByKeyPrefix(_G._test_host.panel.lastTree, "qa-suggest-") == 0, "dropdown must close after click")
    local inputAfterEst = findByKey(_G._test_host.panel.lastTree, "quick-add-1")
    assert(inputAfterEst ~= nil, "inputResetRev must bump to 1")
    assert(inputAfterEst.props.value == "Write spec ~15m ", "got value: " .. tostring(inputAfterEst.props.value))
    assert(findByKey(_G._test_host.panel.lastTree, "preview-est") ~= nil, "estimate preview pill must render")

    -- Typing @ renders up to 5 time-alert suggestion buttons with bell glyph
    onQuickAddChanged("Write spec ~15m @19")
    local atBtns = findByKeyPrefix(_G._test_host.panel.lastTree, "qa-suggest-")
    assert(#atBtns >= 1 and #atBtns <= 5, "expected @19 suggestions, got " .. tostring(#atBtns))
    assert(atBtns[1].props.key == "qa-suggest-1")
    assert(atBtns[1].props.glyph == "bell", "time alert suggestion should use bell glyph")

    -- Clicking @19:00 replaces only @19, bumps inputResetRev to 2, closes dropdown, and renders bell preview pill
    atBtns[1].props.onClick()
    assert(#findByKeyPrefix(_G._test_host.panel.lastTree, "qa-suggest-") == 0, "dropdown must close after click")
    local inputAfterTime = findByKey(_G._test_host.panel.lastTree, "quick-add-2")
    assert(inputAfterTime ~= nil, "inputResetRev must bump to 2")
    assert(inputAfterTime.props.value == "Write spec ~15m @19:00 ", "got value: " .. tostring(inputAfterTime.props.value))

    local bellPill = findByKey(_G._test_host.panel.lastTree, "preview-time")
    assert(bellPill ~= nil, "expected bell preview pill (key=preview-time)")
    local foundBellGlyph = false
    local foundTimeLabel = false
    for _, ch in ipairs(bellPill.children or {}) do
      if ch.kind == "glyph" and ch.props.name == "bell" then foundBellGlyph = true end
      if ch.kind == "label" and ch.props.text == "@19:00" then foundTimeLabel = true end
    end
    assert(foundBellGlyph == true, "preview-time pill must include bell glyph")
    assert(foundTimeLabel == true, "preview-time pill must display @19:00")
    assert(#_G._test_host.httpCalls == 0, "panel.luau must make zero HTTP calls")
  `);
});
