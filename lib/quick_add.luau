--!nonstrict
-- Core quick-add token parser for Super Productivity tasks.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Mirrors contents/ui/QuickAddParser.js & TimeUtil.js token conventions.

local TimeUtil = require("./time_util.luau")

local M = {}

local MAX_TITLE_CHARS = 300
local MAX_RAW_INPUT_BYTES = 2048
local MAX_DURATION_MS = 86400000 -- 24h cap matching contents/ui/TimeUtil.js

local function normalizeSlug(raw)
	local s = TimeUtil.trim(raw):lower()
	s = s:gsub("[%s_%-]+", "-")
	s = s:gsub("^%-+", ""):gsub("%-+$", "")
	return s
end

local function parseDurationToken(token)
	local body = token:match("^~?(.+)$")
	if not body then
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

function M.parse(rawInput, availableTags, todayDateStr)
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
	local timeEstimate = nil

	for token in cleanedInput:gmatch("%S+") do
		local durMs = parseDurationToken(token)
		local parsedDate = nil
		if durMs == nil then
			parsedDate = parseDateToken(token, today)
		end
		local tagName = nil
		if durMs == nil and parsedDate == nil then
			tagName = token:match("^#([%w%-%._]+)$")
		end

		if durMs ~= nil and timeEstimate == nil then
			timeEstimate = durMs
		elseif parsedDate ~= nil and dueDay == nil then
			dueDay = parsedDate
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

	local payload = {
		title = title,
		dueDay = dueDay or today,
	}
	if timeEstimate and timeEstimate > 0 then
		payload.timeEstimate = timeEstimate
	end
	if #tagIds > 0 then
		payload.tagIds = tagIds
	end

	return {
		ok = true,
		hasExplicitDate = dueDay ~= nil,
		taskPayload = payload,
	}
end

return M
