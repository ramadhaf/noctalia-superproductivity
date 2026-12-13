--!nonstrict
-- Super Productivity local REST API client over Noctalia v5's noctalia.http + noctalia.json.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Sources:
--   https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.http, noctalia.json, noctalia.getenv, noctalia.readFile)
--   contents/ui/SuperProductivityApi.js (endpoints & security boundaries)

local TimeUtil = require("./time_util.luau")

local M = {}

local DEFAULT_BASE_URL = "http://127.0.0.1:3876"
local MAX_TOKEN_CHARS = 512
local MAX_RESPONSE_BYTES = 4194304 -- 4 MB cap before json.decode

local function countKeys(tbl)
	local n = 0
	for _ in pairs(tbl) do
		n = n + 1
	end
	return n
end

local function isArrayTable(val)
	if type(val) ~= "table" then
		return false
	end
	local n = #val
	if n == 0 then
		return next(val) == nil
	end
	return val[1] ~= nil and val[n] ~= nil
end

local function unwrapData(payload)
	if type(payload) == "table" and not isArrayTable(payload) then
		if payload.data ~= nil and (payload.ok ~= nil or countKeys(payload) <= 2) then
			return payload.data
		end
		if isArrayTable(payload.tasks) then
			return payload.tasks
		end
		if isArrayTable(payload.tags) then
			return payload.tags
		end
	end
	return payload
end

local function isSafeTokenPath(p)
	if p == "" or p:sub(1, 1) ~= "/" or TimeUtil.hasControlChars(p) then
		return false
	end
	if p:find("/%.%./") or p:sub(-3) == "/.." or p:sub(1, 3) == "../" then
		return false
	end
	return true
end

function M.defaultTokenFilePath()
	local xdgConfig = noctalia.getenv("XDG_CONFIG_HOME")
	if type(xdgConfig) == "string" and xdgConfig ~= "" then
		local p = (xdgConfig:gsub("/+$", "")) .. "/superProductivity/local-rest-api-token"
		return isSafeTokenPath(p) and p or ""
	end
	local home = noctalia.getenv("HOME")
	if type(home) == "string" and home ~= "" then
		local p = (home:gsub("/+$", "")) .. "/.config/superProductivity/local-rest-api-token"
		return isSafeTokenPath(p) and p or ""
	end
	return ""
end

function M.resolveTokenWithSource(configuredToken)
	local cfg = TimeUtil.trim(configuredToken)
	if cfg ~= "" then
		return cfg, "config"
	end
	local tokenPath = M.defaultTokenFilePath()
	if tokenPath == "" then
		return "", "missing"
	end
	-- Source: https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.readFile)
	local ok, raw = pcall(noctalia.readFile, tokenPath)
	if not ok or type(raw) ~= "string" or raw == "" then
		return "", "missing"
	end
	local bounded = raw:sub(1, MAX_TOKEN_CHARS * 2)
	local firstLine = bounded:match("^%s*([^\r\n]+)")
	local resolved = TimeUtil.trim(firstLine):sub(1, MAX_TOKEN_CHARS)
	if resolved ~= "" then
		return resolved, "file"
	end
	return "", "missing"
end

function M.resolveToken(configuredToken)
	local token = M.resolveTokenWithSource(configuredToken)
	return token
end

-- NOTE (source-driven-development):
--   noctalia.http(request, cb) is verified for url, method, headers (string array), body,
--   and cb(res) with res.ok, res.status, res.body.
--   UNVERIFIED: Whether noctalia.http accepts method = "PATCH" (used by setTaskDone) and
--   whether response headers (e.g., Retry-After) or custom timeouts are exposed.
local function request(baseUrl, token, method, endpoint, payload, callback, rawJsonBody)
	local function makeErr(status, message)
		return {
			status = status,
			message = message,
			method = method,
			endpoint = endpoint,
		}
	end

	local cleanBase = TimeUtil.validateHttpUrl(baseUrl, DEFAULT_BASE_URL)
	if cleanBase == "" then
		callback(makeErr(0, "Invalid API URL (must be http:// or https://)"), nil)
		return
	end

	local cleanToken = TimeUtil.trim(token)
	if cleanToken ~= "" and TimeUtil.hasControlChars(cleanToken) then
		callback(makeErr(0, "Invalid API token (contains control characters)"), nil)
		return
	end
	if cleanToken ~= "" and not TimeUtil.isSafeForBearerToken(cleanBase) then
		callback(makeErr(0, "Refused to send API token over non-loopback HTTP"), nil)
		return
	end

	local headers = {
		"Accept: application/json",
	}
	if cleanToken ~= "" then
		table.insert(headers, "Authorization: Bearer " .. cleanToken)
	end

	local bodyStr = rawJsonBody
	if bodyStr == nil and payload ~= nil then
		local encOk, encoded = pcall(noctalia.json.encode, payload)
		if not encOk or type(encoded) ~= "string" then
			callback(makeErr(0, "Failed to encode JSON request payload"), nil)
			return
		end
		bodyStr = encoded
	end
	if bodyStr ~= nil then
		table.insert(headers, "Content-Type: application/json")
	end

	local reqTable = {
		url = cleanBase .. endpoint,
		method = method,
		headers = headers,
	}
	if bodyStr ~= nil then
		reqTable.body = bodyStr
	end

	local completed = false
	local function finish(err, data)
		if completed then
			return
		end
		completed = true
		callback(err, data)
	end

	local callOk, accepted = pcall(noctalia.http, reqTable, function(res)
		if type(res) ~= "table" then
			finish(makeErr(0, "Empty HTTP response"), nil)
			return
		end
		local status = tonumber(res.status) or 0
		if status >= 200 and status < 300 then
			local rawBody = type(res.body) == "string" and res.body or ""
			if #rawBody > MAX_RESPONSE_BYTES then
				finish(makeErr(status, "HTTP response too large"), nil)
				return
			end
			if not rawBody:find("%S") then
				finish(nil, nil)
				return
			end
			local ok, decoded = pcall(noctalia.json.decode, rawBody)
			if ok then
				finish(nil, decoded)
			else
				finish(makeErr(status, "Invalid JSON response"), nil)
			end
		elseif status == 0 then
			finish(makeErr(0, "Super Productivity unreachable"), nil)
		else
			local snippet = TimeUtil.sanitizeErrorSnippet(res.body, 180)
			local msg = (snippet ~= "") and ("HTTP " .. tostring(status) .. ": " .. snippet) or ("HTTP " .. tostring(status))
			finish(makeErr(status, msg), nil)
		end
	end)

	if not callOk or not accepted then
		finish(makeErr(0, "Noctalia rejected HTTP request"), nil)
	end
end

function M.checkHealth(baseUrl, cb)
	request(baseUrl, "", "GET", "/health", nil, function(err, data)
		if err then
			cb(err, false)
			return
		end
		local healthy = type(data) == "table" and (data.ok == true or data.status == "ok")
		cb(nil, healthy)
	end)
end

function M.getTasks(baseUrl, token, cb, includeDone)
	local endpoint = (includeDone == false) and "/tasks" or "/tasks?includeDone=true"
	request(baseUrl, token, "GET", endpoint, nil, function(err, raw)
		if err then
			cb(err, {})
			return
		end
		local data = unwrapData(raw)
		cb(nil, isArrayTable(data) and data or {})
	end)
end

function M.getTags(baseUrl, token, cb)
	request(baseUrl, token, "GET", "/tags", nil, function(err, raw)
		if err then
			cb(err, {})
			return
		end
		local data = unwrapData(raw)
		cb(nil, isArrayTable(data) and data or {})
	end)
end

function M.getCurrentTask(baseUrl, token, cb)
	request(baseUrl, token, "GET", "/task-control/current", nil, function(err, raw)
		if err then
			cb(err, nil)
			return
		end
		local task = unwrapData(raw)
		if type(task) == "table" and task.id then
			cb(nil, task)
		else
			cb(nil, nil)
		end
	end)
end

local MAX_TASK_ID_CHARS = 128

local function validateTaskId(taskId)
	local tid = TimeUtil.trim(tostring(taskId or ""))
	if tid == "" then
		return nil, { status = 0, message = "Missing task id" }
	end
	if #tid > MAX_TASK_ID_CHARS or TimeUtil.hasControlChars(tid) then
		return nil, { status = 0, message = "Invalid task id" }
	end
	return tid, nil
end

function M.startTask(baseUrl, token, taskId, cb)
	local tid, idErr = validateTaskId(taskId)
	if idErr then
		cb(idErr, nil)
		return
	end
	request(baseUrl, token, "POST", "/task-control/current", { taskId = tid }, function(err, raw)
		if err then
			cb(err, nil)
		else
			cb(nil, unwrapData(raw))
		end
	end)
end

function M.stopTracking(baseUrl, token, cb)
	-- Pass explicit "{}" raw JSON body so Lua empty-table ambiguity never sends "[]".
	request(baseUrl, token, "POST", "/task-control/stop", nil, function(err, raw)
		if err then
			cb(err, nil)
		else
			cb(nil, unwrapData(raw))
		end
	end, "{}")
end

local function stopIfActiveThen(baseUrl, token, taskId, activeTaskId, cb, nextFn)
	if activeTaskId and tostring(taskId) == tostring(activeTaskId) then
		M.stopTracking(baseUrl, token, function(stopErr)
			if stopErr then
				cb(stopErr, nil)
				return
			end
			nextFn()
		end)
		return
	end
	nextFn()
end

function M.setTaskDone(baseUrl, token, taskId, isDone, activeTaskId, cb)
	local tid, idErr = validateTaskId(taskId)
	if idErr then
		cb(idErr, nil)
		return
	end
	local safeId = TimeUtil.urlEncode(tid)
	local function sendPatch()
		request(baseUrl, token, "PATCH", "/tasks/" .. safeId, { isDone = isDone == true }, function(err, raw)
			if err then
				cb(err, nil)
			else
				cb(nil, unwrapData(raw))
			end
		end)
	end

	if isDone then
		stopIfActiveThen(baseUrl, token, tid, activeTaskId, cb, sendPatch)
		return
	end
	sendPatch()
end

function M.deferTask(baseUrl, token, taskId, dueDay, activeTaskId, cb)
	local tid, idErr = validateTaskId(taskId)
	if idErr then
		cb(idErr, nil)
		return
	end
	local cleanDue = TimeUtil.trim(tostring(dueDay or ""))
	if not TimeUtil.isValidIsoDateString(cleanDue) then
		cb({ status = 0, message = "Invalid due date (expected YYYY-MM-DD)" }, nil)
		return
	end
	local safeId = TimeUtil.urlEncode(tid)
	stopIfActiveThen(baseUrl, token, tid, activeTaskId, cb, function()
		request(baseUrl, token, "PATCH", "/tasks/" .. safeId, { dueDay = cleanDue }, function(err, raw)
			if err then
				cb(err, nil)
			else
				cb(nil, unwrapData(raw))
			end
		end)
	end)
end

function M.deleteTask(baseUrl, token, taskId, activeTaskId, cb)
	local tid, idErr = validateTaskId(taskId)
	if idErr then
		cb(idErr, nil)
		return
	end
	local safeId = TimeUtil.urlEncode(tid)
	stopIfActiveThen(baseUrl, token, tid, activeTaskId, cb, function()
		request(baseUrl, token, "DELETE", "/tasks/" .. safeId, nil, function(err, raw)
			if err then
				cb(err, nil)
			else
				cb(nil, unwrapData(raw))
			end
		end)
	end)
end

function M.createTask(baseUrl, token, taskPayload, cb)
	request(baseUrl, token, "POST", "/tasks", taskPayload, function(err, raw)
		if err then
			cb(err, nil)
		else
			cb(nil, unwrapData(raw))
		end
	end)
end

return M
