--!nonstrict
-- In-memory rolling error log, secret redaction, and clipboard formatter for Noctalia v5.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.

local TimeUtil = require("./time_util.luau")

local M = {}

M.MAX_ENTRIES = 25
M.MAX_MESSAGE_CHARS = 300
M.MAX_CLIPBOARD_BYTES = 16384

local nextEntryId = 0

local function replacePlain(text, needle, replacement)
	if type(text) ~= "string" or type(needle) ~= "string" or needle == "" then
		return text
	end
	local out = {}
	local startPos = 1
	local needleLen = #needle
	while true do
		local foundStart = text:find(needle, startPos, true)
		if not foundStart then
			table.insert(out, text:sub(startPos))
			break
		end
		table.insert(out, text:sub(startPos, foundStart - 1))
		table.insert(out, replacement)
		startPos = foundStart + needleLen
	end
	return table.concat(out)
end

local function redactAuthSchemes(text)
	if type(text) ~= "string" or text == "" then
		return ""
	end
	-- Linear-time Lua patterns (no nested quantifiers) redacting case-insensitive Bearer/Basic credentials
	local out = text:gsub("[Bb][Ee][Aa][Rr][Ee][Rr]%s+%S+", "Bearer [REDACTED]")
	out = out:gsub("[Bb][Aa][Ss][Ii][Cc]%s+%S+", "Basic [REDACTED]")
	return out
end

function M.redactSecrets(rawText, activeToken, maxChars)
	local clean = TimeUtil.sanitizeSingleLineText(rawText)
	if clean == "" then
		return ""
	end
	local token = TimeUtil.trim(activeToken)
	if token ~= "" then
		clean = replacePlain(clean, token, "[REDACTED]")
	end
	clean = redactAuthSchemes(clean)
	if maxChars and maxChars > 0 then
		return TimeUtil.truncateUtf8(clean, maxChars)
	end
	return clean
end

local function sanitizeField(rawText, maxChars, activeToken)
	return M.redactSecrets(rawText, activeToken, maxChars)
end

function M.push(entries, item, activeToken)
	if type(entries) ~= "table" or type(item) ~= "table" then
		return nil
	end
	local ts = TimeUtil.sanitizeSingleLineText(item.ts, 32)
	if ts == "" then
		ts = os.date("%Y-%m-%d %H:%M:%S")
	end
	local source = sanitizeField(item.source or "unknown", 40, activeToken)
	if source == "" then
		source = "unknown"
	end
	local method = sanitizeField(item.method or "", 16, activeToken)
	local endpoint = sanitizeField(item.endpoint or "", 120, activeToken)
	local status = math.max(0, math.floor(tonumber(item.status) or 0))
	local message = M.redactSecrets(item.message or "Unknown error", activeToken, M.MAX_MESSAGE_CHARS)
	if message == "" then
		message = "Unknown error"
	end

	local prev = entries[#entries]
	if
		type(prev) == "table"
		and prev.source == source
		and prev.method == method
		and prev.endpoint == endpoint
		and prev.status == status
		and prev.message == message
	then
		prev.count = (tonumber(prev.count) or 1) + 1
		prev.lastTs = ts
		return prev
	end

	nextEntryId = nextEntryId + 1
	local entry = {
		id = nextEntryId,
		ts = ts,
		lastTs = ts,
		count = 1,
		source = source,
		method = method,
		endpoint = endpoint,
		status = status,
		message = message,
	}
	table.insert(entries, entry)
	while #entries > M.MAX_ENTRIES do
		table.remove(entries, 1)
	end
	return entry
end

function M.formatEntryLine(entry, activeToken)
	if type(entry) ~= "table" then
		return ""
	end
	local ts = TimeUtil.sanitizeSingleLineText(entry.ts, 32)
	local count = math.max(1, math.floor(tonumber(entry.count) or 1))
	local lastTs = TimeUtil.sanitizeSingleLineText(entry.lastTs, 32)
	local source = sanitizeField(entry.source or "unknown", 40, activeToken)
	local method = sanitizeField(entry.method or "", 16, activeToken)
	local endpoint = sanitizeField(entry.endpoint or "", 120, activeToken)
	local status = math.max(0, math.floor(tonumber(entry.status) or 0))
	local message = M.redactSecrets(entry.message or "", activeToken, M.MAX_MESSAGE_CHARS)

	local parts = {}
	if ts ~= "" then
		table.insert(parts, "[" .. ts .. "]")
	end
	if count > 1 then
		if lastTs ~= "" and lastTs ~= ts then
			table.insert(parts, "(x" .. tostring(count) .. ", last " .. lastTs .. ")")
		else
			table.insert(parts, "(x" .. tostring(count) .. ")")
		end
	end
	if source ~= "" then
		table.insert(parts, "[" .. source .. "]")
	end
	if method ~= "" and endpoint ~= "" then
		table.insert(parts, method .. " " .. endpoint)
	elseif endpoint ~= "" then
		table.insert(parts, endpoint)
	elseif method ~= "" then
		table.insert(parts, method)
	end
	table.insert(parts, "(HTTP " .. tostring(status) .. "):")
	table.insert(parts, message)
	return table.concat(parts, " ")
end

local function truncateUtf8Bytes(str, maxBytes)
	if #str <= maxBytes then
		return str
	end
	local cut = maxBytes
	-- Back up past any UTF-8 continuation bytes (0x80..0xBF) so we never split a multi-byte sequence
	while cut > 0 do
		local nextByte = string.byte(str, cut + 1)
		if nextByte and nextByte >= 128 and nextByte < 192 then
			cut = cut - 1
		else
			break
		end
	end
	return str:sub(1, cut)
end

function M.formatForClipboard(entries, meta)
	local list = type(entries) == "table" and entries or {}
	local info = type(meta) == "table" and meta or {}
	local connectedStr = (info.connected == true) and "true" or "false"
	local activeToken = info.activeToken
	local startIdx = math.max(1, #list - M.MAX_ENTRIES + 1)
	local visibleCount = (#list > 0) and (#list - startIdx + 1) or 0
	local lines = {
		"Super Productivity Plugin Error Log (connected=" .. connectedStr .. ", entries=" .. tostring(visibleCount) .. ")",
	}

	if #list == 0 then
		local fallback = M.redactSecrets(info.lastError or "", activeToken, M.MAX_MESSAGE_CHARS)
		if fallback ~= "" then
			table.insert(lines, fallback)
		else
			table.insert(lines, "(no errors recorded)")
		end
	else
		for i = #list, startIdx, -1 do
			local line = M.formatEntryLine(list[i], activeToken)
			if line ~= "" then
				table.insert(lines, line)
			end
		end
	end

	local joined = table.concat(lines, "\n")
	if #joined > M.MAX_CLIPBOARD_BYTES then
		local suffix = "\n...(truncated)"
		joined = truncateUtf8Bytes(joined, M.MAX_CLIPBOARD_BYTES - #suffix) .. suffix
	end
	return joined
end

return M
