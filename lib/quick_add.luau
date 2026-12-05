--!nonstrict
-- Core quick-add token parser for Super Productivity tasks.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Mirrors contents/ui/QuickAddParser.js & TimeUtil.js token conventions.

local TimeUtil = require("./time_util.luau")

local M = {}

local MAX_TITLE_CHARS = 300
local MAX_RAW_INPUT_BYTES = 2048
local MAX_DURATION_MS = 86400000 -- 24h cap matching contents/ui/TimeUtil.js
local MAX_SUGGESTIONS = 5

local ESTIMATE_SUGGESTIONS = {
	{ token = "~15m", label = "15m estimate", kind = "estimate" },
	{ token = "~30m", label = "30m estimate", kind = "estimate" },
	{ token = "~45m", label = "45m estimate", kind = "estimate" },
	{ token = "~1h", label = "1h estimate", kind = "estimate" },
	{ token = "~1h30m", label = "1h 30m estimate", kind = "estimate" },
	{ token = "~2h", label = "2h estimate", kind = "estimate" },
}

local function isAsciiWhitespace(b)
	return b == 32 or (b >= 9 and b <= 13)
end

local function findLastWhitespaceByte(str)
	for i = #str, 1, -1 do
		if isAsciiWhitespace(string.byte(str, i)) then
			return i
		end
	end
	return 0
end

local function getEffectiveNowMs(nowMs)
	if type(nowMs) == "number" and nowMs > 0 and nowMs == nowMs then
		return nowMs
	end
	if type(noctalia) == "table" and type(noctalia.nowMs) == "function" then
		local ok, val = pcall(noctalia.nowMs)
		if ok and type(val) == "number" and val > 0 and val == val then
			return val
		end
	end
	return os.time() * 1000
end

local function normalizeSlug(raw)
	local s = TimeUtil.trim(raw):lower()
	s = s:gsub("[%s_%-]+", "-")
	s = s:gsub("^%-+", ""):gsub("%-+$", "")
	return s
end

local function parseDurationBody(body)
	if type(body) ~= "string" or body == "" then
		return nil
	end
	local lower = body:lower()
	local ms = nil

	local h, m = lower:match("^(%d+)h(%d+)m?$")
	if h and m then
		ms = (tonumber(h) * 60 + tonumber(m)) * 60000
	else
		local decH = lower:match("^(%d+%.%d+)h$") or lower:match("^(%d+)h$")
		if decH then
			ms = math.floor((tonumber(decH) * 3600000) + 0.5)
		else
			local mins = lower:match("^(%d+)m$")
			if mins then
				ms = tonumber(mins) * 60000
			end
		end
	end

	if not ms or ms <= 0 or ms > MAX_DURATION_MS then
		return nil
	end
	return ms
end

local function parseDurationToken(token)
	local body = token:match("^~?(.+)$")
	if not body then
		return nil
	end
	return parseDurationBody(body)
end

local function parseDateToken(token, todayDateStr)
	local body = token:match("^@(%S+)$")
	if not body then
		return nil
	end
	local lower = body:lower()
	if lower == "today" then
		return todayDateStr
	elseif lower == "tomorrow" or lower == "tmr" then
		return TimeUtil.nextLocalDateString(todayDateStr)
	elseif TimeUtil.isValidIsoDateString(lower) then
		return lower
	end
	return nil
end

local function parseClockTimeToken(token)
	local hStr, mStr = token:match("^@(%d%d?):(%d%d)$")
	if not hStr then
		return nil
	end
	local h = tonumber(hStr)
	local m = tonumber(mStr)
	if not h or not m or h < 0 or h > 23 or m < 0 or m > 59 then
		return nil
	end
	return { hour = h, min = m }
end

local function parseRelativeTimeToken(token)
	local body = token:match("^@%+(.+)$")
	if not body then
		return nil
	end
	return parseDurationBody(body)
end

local function localDateTimeToEpochMs(dateStr, hour, min)
	local y, m, d = dateStr:match("^(%d%d%d%d)%-(%d%d)%-(%d%d)$")
	if not y then
		return nil
	end
	local sec = os.time({
		year = tonumber(y),
		month = tonumber(m),
		day = tonumber(d),
		hour = hour,
		min = min,
		sec = 0,
	})
	if not sec then
		return nil
	end
	return sec * 1000
end

local function resolveTagId(tagName, availableTags)
	local needle = normalizeSlug(tagName)
	if needle == "" or needle == "today" then
		return nil
	end
	for _, tag in ipairs(availableTags or {}) do
		if type(tag) == "table" and tag.id then
			local idStr = tostring(tag.id)
			if idStr:upper() ~= "TODAY" then
				if normalizeSlug(idStr) == needle or (type(tag.title) == "string" and normalizeSlug(tag.title) == needle) then
					return idStr
				end
			end
		end
	end
	return nil
end

function M.parse(rawInput, availableTags, todayDateStr, nowMs)
	local today = TimeUtil.isValidIsoDateString(todayDateStr) and todayDateStr or TimeUtil.getTodayDateString()
	local boundedRaw = type(rawInput) == "string" and rawInput or tostring(rawInput or "")
	if #boundedRaw > MAX_RAW_INPUT_BYTES then
		boundedRaw = boundedRaw:sub(1, MAX_RAW_INPUT_BYTES)
	end
	local cleanedInput = TimeUtil.sanitizeSingleLineText(boundedRaw)
	if cleanedInput == "" then
		return { ok = false, error = "Task title is empty" }
	end

	local titleParts = {}
	local tagIds = {}
	local seenTags = {}
	local dueDay = nil
	local clockTime = nil
	local relativeOffsetMs = nil
	local timeEstimate = nil

	for token in cleanedInput:gmatch("%S+") do
		local durMs = parseDurationToken(token)
		local parsedDate = nil
		if durMs == nil then
			parsedDate = parseDateToken(token, today)
		end
		local parsedClock = nil
		if durMs == nil and parsedDate == nil then
			parsedClock = parseClockTimeToken(token)
		end
		local parsedRelMs = nil
		if durMs == nil and parsedDate == nil and parsedClock == nil then
			parsedRelMs = parseRelativeTimeToken(token)
		end
		local tagName = nil
		if durMs == nil and parsedDate == nil and parsedClock == nil and parsedRelMs == nil then
			tagName = token:match("^#([%w%-%._]+)$")
		end

		if durMs ~= nil and timeEstimate == nil then
			timeEstimate = durMs
		elseif parsedDate ~= nil and dueDay == nil then
			dueDay = parsedDate
		elseif parsedClock ~= nil and clockTime == nil and relativeOffsetMs == nil then
			clockTime = parsedClock
		elseif parsedRelMs ~= nil and clockTime == nil and relativeOffsetMs == nil then
			relativeOffsetMs = parsedRelMs
		elseif tagName ~= nil then
			local matchedId = resolveTagId(tagName, availableTags)
			if matchedId then
				if not seenTags[matchedId] then
					seenTags[matchedId] = true
					table.insert(tagIds, matchedId)
				end
			else
				table.insert(titleParts, token)
			end
		else
			table.insert(titleParts, token)
		end
	end

	local title = TimeUtil.sanitizeSingleLineText(table.concat(titleParts, " "), MAX_TITLE_CHARS)
	if title == "" then
		return { ok = false, error = "Task title is empty" }
	end

	local resolvedDueDay = dueDay or today
	local dueWithTime = nil
	if relativeOffsetMs ~= nil then
		local effectiveNow = getEffectiveNowMs(nowMs)
		dueWithTime = math.floor(((effectiveNow + relativeOffsetMs) + 30000) / 60000) * 60000
		local relDate = TimeUtil.epochMsToLocalDate(dueWithTime)
		if relDate ~= "" then
			resolvedDueDay = relDate
		end
	elseif clockTime ~= nil then
		dueWithTime = localDateTimeToEpochMs(resolvedDueDay, clockTime.hour, clockTime.min)
	end

	local payload = {
		title = title,
		dueDay = resolvedDueDay,
	}
	if dueWithTime and dueWithTime > 0 then
		payload.dueWithTime = dueWithTime
	end
	if timeEstimate and timeEstimate > 0 then
		payload.timeEstimate = timeEstimate
	end
	if #tagIds > 0 then
		payload.tagIds = tagIds
	end

	return {
		ok = true,
		hasExplicitDate = dueDay ~= nil,
		hasExplicitTime = dueWithTime ~= nil,
		taskPayload = payload,
	}
end

local function buildTimeAlertCandidates(nowMs)
	local effectiveNow = getEffectiveNowMs(nowMs)
	local nowSec = math.floor(effectiveNow / 1000)
	local todayStr = os.date("%Y-%m-%d", nowSec)
	local t = os.date("*t", nowSec)

	local clockSlots = {}
	if type(t) == "table" then
		local nextSlotSec = os.time({
			year = t.year,
			month = t.month,
			day = t.day,
			hour = t.hour,
			min = (t.min < 30) and 30 or 0,
			sec = 0,
		})
		if nextSlotSec then
			if t.min >= 30 then
				nextSlotSec = nextSlotSec + 3600
			end
			for i = 0, 3 do
				local slotSec = nextSlotSec + (i * 1800)
				if os.date("%Y-%m-%d", slotSec) == todayStr then
					local hhmm = os.date("%H:%M", slotSec)
					table.insert(clockSlots, {
						token = "@" .. hhmm,
						label = "Alert at " .. hhmm,
						kind = "time_alert",
					})
				end
			end
		end
	end

	local candidates = {}
	for i = 1, math.min(2, #clockSlots) do
		table.insert(candidates, clockSlots[i])
	end
	table.insert(candidates, { token = "@+15m", label = "In 15 minutes", kind = "time_alert" })
	table.insert(candidates, { token = "@+30m", label = "In 30 minutes", kind = "time_alert" })
	table.insert(candidates, { token = "@+1h", label = "In 1 hour", kind = "time_alert" })
	table.insert(candidates, { token = "@today", label = "Due today", kind = "time_alert" })
	table.insert(candidates, { token = "@tomorrow", label = "Due tomorrow", kind = "time_alert" })
	table.insert(candidates, { token = "@+2h", label = "In 2 hours", kind = "time_alert" })
	for i = 3, #clockSlots do
		table.insert(candidates, clockSlots[i])
	end
	return candidates
end

function M.getSuggestions(rawInput, nowMs)
	if type(rawInput) ~= "string" or rawInput == "" then
		return {}
	end
	local bounded = (#rawInput > MAX_RAW_INPUT_BYTES) and rawInput:sub(1, MAX_RAW_INPUT_BYTES) or rawInput
	if isAsciiWhitespace(string.byte(bounded, #bounded)) then
		return {}
	end

	local lastWs = findLastWhitespaceByte(bounded)
	local trailing = bounded:sub(lastWs + 1)
	if trailing == "" or TimeUtil.hasControlChars(trailing) then
		return {}
	end

	local prefix = trailing:sub(1, 1)
	local needle = trailing:lower()
	local results = {}

	if prefix == "~" then
		for _, item in ipairs(ESTIMATE_SUGGESTIONS) do
			if item.token:lower():sub(1, #needle) == needle then
				table.insert(results, { token = item.token, label = item.label, kind = item.kind })
				if #results >= MAX_SUGGESTIONS then
					break
				end
			end
		end
		return results
	elseif prefix == "@" then
		local candidates = buildTimeAlertCandidates(nowMs)
		local added = {}
		local subNeedle = needle:sub(2)

		-- Pass 1: prefix matches (matches all when needle == "@")
		for idx, item in ipairs(candidates) do
			if item.token:lower():sub(1, #needle) == needle then
				added[idx] = true
				table.insert(results, item)
				if #results >= MAX_SUGGESTIONS then
					return results
				end
			end
		end

		-- Pass 2: substring matches on token body (e.g. "@30" matches "@19:30", "@+30m")
		if subNeedle ~= "" then
			for idx, item in ipairs(candidates) do
				if not added[idx] and item.token:lower():find(subNeedle, 1, true) ~= nil then
					added[idx] = true
					table.insert(results, item)
					if #results >= MAX_SUGGESTIONS then
						return results
					end
				end
			end
		end
		return results
	end

	return {}
end

function M.applySuggestion(rawInput, token)
	local tok = type(token) == "string" and TimeUtil.trim(token) or ""
	if tok == "" then
		return type(rawInput) == "string" and rawInput or ""
	end
	local raw = type(rawInput) == "string" and rawInput or ""
	if #raw > MAX_RAW_INPUT_BYTES then
		raw = raw:sub(1, MAX_RAW_INPUT_BYTES)
	end
	if raw == "" then
		return tok .. " "
	end
	local lastWs = findLastWhitespaceByte(raw)
	if lastWs == 0 then
		return tok .. " "
	end
	return raw:sub(1, lastWs) .. tok .. " "
end

return M
