--!nonstrict
-- Stateless date, duration, UTF-8, and security boundary helpers for the Noctalia v5 plugin.
-- Uses standard Lua/Luau-compatible syntax so it runs identically in Noctalia's Luau VM and local Lua tests.
-- Mirrors contents/ui/TimeUtil.js security & date invariants.
-- Source (Luau module conventions): https://docs.noctalia.dev/development/plugins/entry-scripts

local M = {}

function M.trim(str)
	if type(str) ~= "string" then
		return ""
	end
	local first = str:find("%S")
	if not first then
		return ""
	end
	local last = #str
	while last > first do
		local b = string.byte(str, last)
		-- ASCII whitespace: space (32), \t (9), \n (10), \v (11), \f (12), \r (13)
		if b == 32 or (b >= 9 and b <= 13) then
			last = last - 1
		else
			break
		end
	end
	if first == 1 and last == #str then
		return str
	end
	return str:sub(first, last)
end

function M.hasControlChars(str)
	return str:find("[%z\1-\31\127]") ~= nil
end

function M.truncateUtf8(str, maxChars, suffix)
	if maxChars <= 0 then
		return ""
	end
	local len = utf8.len(str)
	if len == nil then
		if #str <= maxChars then
			return str
		end
		return str:sub(1, maxChars) .. (suffix or "")
	end
	if len <= maxChars then
		return str
	end
	local bytePos = utf8.offset(str, maxChars + 1)
	if not bytePos then
		return str
	end
	return str:sub(1, bytePos - 1) .. (suffix or "")
end

function M.sanitizeSingleLineText(rawText, maxChars)
	local text = tostring(rawText or "")
	text = text:gsub("[%z\1-\31\127]+", " ")
	text = M.trim((text:gsub("%s+", " ")))
	if maxChars and maxChars > 0 then
		return M.truncateUtf8(text, maxChars)
	end
	return text
end

function M.formatLocalDate(timestampSec)
	local t = timestampSec or os.time()
	return os.date("%Y-%m-%d", t)
end

function M.getTodayDateString()
	return M.formatLocalDate(os.time())
end

function M.isValidIsoDateString(dateStr)
	if type(dateStr) ~= "string" then
		return false
	end
	local yStr, mStr, dStr = dateStr:match("^(%d%d%d%d)%-(%d%d)%-(%d%d)$")
	if not yStr then
		return false
	end
	local y = tonumber(yStr)
	local m = tonumber(mStr)
	local d = tonumber(dStr)
	if y < 1970 or y > 2099 or m < 1 or m > 12 or d < 1 or d > 31 then
		return false
	end
	local noon = os.time({ year = y, month = m, day = d, hour = 12, min = 0, sec = 0 })
	if not noon then
		return false
	end
	return os.date("%Y-%m-%d", noon) == dateStr
end

-- Noon-anchored day arithmetic avoids DST 23h/25h boundary drift and validates input dates.
function M.shiftLocalDateString(dateStr, deltaDays)
	if not M.isValidIsoDateString(dateStr) then
		return M.getTodayDateString()
	end
	local y, m, d = dateStr:match("^(%d%d%d%d)%-(%d%d)%-(%d%d)$")
	local noon = os.time({
		year = tonumber(y),
		month = tonumber(m),
		day = tonumber(d),
		hour = 12,
		min = 0,
		sec = 0,
	})
	if not noon then
		return M.getTodayDateString()
	end
	return os.date("%Y-%m-%d", noon + (deltaDays * 86400))
end

function M.previousLocalDateString(dateStr)
	return M.shiftLocalDateString(dateStr, -1)
end

function M.nextLocalDateString(dateStr)
	return M.shiftLocalDateString(dateStr, 1)
end

function M.epochMsToLocalDate(rawValue)
	if type(rawValue) == "boolean" or rawValue == nil then
		return ""
	end
	local num = tonumber(rawValue)
	if not num or num <= 0 or num ~= num then
		return ""
	end
	local sec = math.floor(num / 1000)
	if sec <= 0 or sec > 4102444800 then
		return ""
	end
	return os.date("%Y-%m-%d", sec)
end

function M.formatDurationClock(ms)
	local totalSec = math.max(0, math.floor((tonumber(ms) or 0) / 1000))
	local h = math.floor(totalSec / 3600)
	local m = math.floor((totalSec % 3600) / 60)
	local s = totalSec % 60
	if h > 0 then
		return string.format("%d:%02d:%02d", h, m, s)
	end
	return string.format("%02d:%02d", m, s)
end

function M.formatCompactDuration(ms)
	local totalMin = math.max(0, math.floor(((tonumber(ms) or 0) + 30000) / 60000))
	if totalMin == 0 then
		return "0m"
	end
	local h = math.floor(totalMin / 60)
	local m = totalMin % 60
	if h > 0 and m > 0 then
		return string.format("%dh %dm", h, m)
	elseif h > 0 then
		return string.format("%dh", h)
	end
	return string.format("%dm", m)
end

-- Strict authority parser matching contents/ui/TimeUtil.js (_parseHttpAuthority):
-- rejects userinfo (@), trailing garbage after IPv6 brackets, invalid ports, and invalid hostnames.
local function parseHttpAuthority(authority)
	if authority == "" or authority:find("@", 1, true) then
		return nil, nil
	end
	local host = nil
	local portStr = nil

	if authority:sub(1, 1) == "[" then
		local v6, rest = authority:match("^%[([0-9a-fA-F:]+)%](.*)$")
		if not v6 or not v6:find(":", 1, true) then
			return nil, nil
		end
		if rest == "" then
			host = v6
		else
			local p = rest:match("^:(%d+)$")
			if not p then
				return nil, nil
			end
			host = v6
			portStr = p
		end
	else
		local h, p = authority:match("^([^:]+):(%d+)$")
		if h and p then
			host = h
			portStr = p
		elseif not authority:find(":", 1, true) then
			host = authority
		else
			return nil, nil
		end
		if not host or not host:match("^[A-Za-z0-9%.%-]+$") or host:sub(1, 1) == "." or host:sub(-1) == "." or host:find("..", 1, true) then
			return nil, nil
		end
	end

	local port = nil
	if portStr then
		local n = tonumber(portStr)
		if not n or n < 1 or n > 65535 then
			return nil, nil
		end
		port = n
	end
	return host, port
end

-- Allows http:// and https:// base URLs without query (?), fragment (#), userinfo (@), or control chars.
function M.validateHttpUrl(rawUrl, fallbackUrl)
	local raw = M.trim(rawUrl)
	if raw == "" then
		if fallbackUrl and fallbackUrl ~= "" then
			return M.validateHttpUrl(fallbackUrl, "")
		end
		return ""
	end
	if M.hasControlChars(raw) or raw:find("%s") or raw:find("[?#]") then
		return ""
	end
	local scheme, rest = raw:match("^([Hh][Tt][Tt][Pp][Ss]?)://(.+)$")
	if not scheme or not rest then
		return ""
	end
	local authority, pathPart = rest:match("^([^/]+)(/?.*)$")
	if not authority then
		return ""
	end
	local host = parseHttpAuthority(authority)
	if not host then
		return ""
	end
	local normalized = scheme:lower() .. "://" .. authority .. (pathPart or "")
	return (normalized:gsub("/+$", ""))
end

-- Permits Bearer tokens only over loopback HTTP (127.0.0.1, localhost, ::1, 0:0:0:0:0:0:0:1) or remote HTTPS.
function M.isSafeForBearerToken(rawUrl)
	local clean = M.validateHttpUrl(rawUrl, "")
	if clean == "" then
		return false
	end
	if clean:sub(1, 8) == "https://" then
		return true
	end
	local authority = clean:match("^http://([^/]+)")
	if not authority then
		return false
	end
	local host = parseHttpAuthority(authority)
	if not host then
		return false
	end
	local lower = host:lower()
	return lower == "127.0.0.1" or lower == "localhost" or lower == "::1" or lower == "0:0:0:0:0:0:0:1"
end

function M.redactCredentialPatterns(text)
	if type(text) ~= "string" or text == "" then
		return ""
	end
	-- Linear-time Lua patterns (no nested quantifiers) redacting common auth headers and query secrets
	local out = text:gsub("[Bb][Ee][Aa][Rr][Ee][Rr]%s+%S+", "Bearer [REDACTED]")
	out = out:gsub("[Bb][Aa][Ss][Ii][Cc]%s+%S+", "Basic [REDACTED]")
	out = out:gsub("[Xx]%-[Aa][Pp][Ii]%-[Kk][Ee][Yy]%s*:%s*%S+", "X-API-Key: [REDACTED]")
	out = out:gsub("[Ss][Ee][Tt]%-[Cc][Oo][Oo][Kk][Ii][Ee]%s*:%s*[^\r\n|]+", "Set-Cookie: [REDACTED]")
	out = out:gsub("[Cc][Oo][Oo][Kk][Ii][Ee]%s*:%s*[^\r\n|]+", "Cookie: [REDACTED]")
	out = out:gsub("([%?&][Tt][Oo][Kk][Ee][Nn]=)[^&%s#]+", "%1[REDACTED]")
	out = out:gsub("([%?&][Aa][Pp][Ii]_?[Kk][Ee][Yy]=)[^&%s#]+", "%1[REDACTED]")
	return out
end

function M.sanitizeErrorSnippet(rawText, maxLen)
	local limit = maxLen or 180
	local raw = tostring(rawText or "")
	local cap = math.min(4096, math.max(limit * 8, 512))
	if #raw > cap then
		raw = raw:sub(1, cap)
	end
	local text = M.trim(raw)
	if text == "" then
		return ""
	end
	text = M.redactCredentialPatterns(text)
	text = text:gsub("[%z\1-\31\127]+", " ")
	text = M.trim((text:gsub("%s+", " ")))
	return M.truncateUtf8(text, limit, "…")
end

function M.nowMs()
	if type(noctalia) == "table" and type(noctalia.nowMs) == "function" then
		local ok, val = pcall(noctalia.nowMs)
		local n = ok and tonumber(val) or nil
		if n and n > 0 and n == n and n < math.huge then
			return n
		end
	end
	return os.time() * 1000
end

function M.urlEncode(str)
	local s = tostring(str or "")
	return (s:gsub("([^%w%-%._~])", function(c)
		return string.format("%%%02X", string.byte(c))
	end))
end

return M
