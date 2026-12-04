--!nonstrict
-- Headless [[service]] entry owning Super Productivity polling, token discovery,
-- REST mutations, 429/503 exponential backoff, and shared noctalia.state publishing.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Sources:
--   https://docs.noctalia.dev/development/plugins/entry-scripts (update, onConfigChanged, onIpc)
--   https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.getConfig, noctalia.setUpdateInterval, noctalia.state)

local Api = require("./lib/api.luau")
local DayView = require("./lib/day_view.luau")
local ErrorLog = require("./lib/error_log.luau")
local QuickAdd = require("./lib/quick_add.luau")
local TimeUtil = require("./lib/time_util.luau")

local OFFLINE_BACKOFF_MS = 20000
local RATE_LIMIT_BASE_MS = 5000
local RATE_LIMIT_MAX_MS = 60000
local MAX_CMD_BYTES = 16384 -- 16 KB cap on state command payloads before json.decode

local state = {
	connected = false,
	lastError = "",
	errorLog = {},
	activeTask = nil,
	tasks = {},
	tags = {},
	token = "",
	tokenSource = "missing",
	authRetryDone = false,
	rateLimitBackoffMs = 0,
	pollIntervalMs = 4000,
	lastPollDurationMs = nil,
	lastMutationAction = "",
	lastMutationDurationMs = nil,
	pollGeneration = 0,
	pollInFlight = false,
	pendingRepoll = false,
	probeGeneration = 0,
	probe = nil,
	quickAddSuccessSeq = 0,
	lastCmdBySender = {},
}

local function getNowMs()
	if type(noctalia.nowMs) == "function" then
		local t = tonumber(noctalia.nowMs())
		if t then
			return t
		end
	end
	return os.time() * 1000
end

local function recordError(source, err, fallbackMessage)
	local errTbl = type(err) == "table" and err or {}
	local rawMessage = (errTbl.message ~= nil and tostring(errTbl.message) ~= "") and tostring(errTbl.message)
		or tostring(fallbackMessage or "Request failed")
	local entry = ErrorLog.push(state.errorLog, {
		source = source,
		method = errTbl.method or "",
		endpoint = errTbl.endpoint or "",
		status = errTbl.status or 0,
		message = rawMessage,
	}, state.token)
	return (entry and entry.message) or ErrorLog.redactSecrets(rawMessage, state.token, ErrorLog.MAX_MESSAGE_CHARS)
end

local function getConfigValues()
	local rawApiUrl = TimeUtil.trim(noctalia.getConfig("api_url"))
	local apiToken = TimeUtil.trim(noctalia.getConfig("api_token"))
	local activeSec = math.max(1, tonumber(noctalia.getConfig("poll_active_sec")) or 4)
	local idleSec = math.max(2, tonumber(noctalia.getConfig("poll_idle_sec")) or 10)
	return rawApiUrl, apiToken, activeSec, idleSec
end

local function refreshToken()
	local _, cfgToken = getConfigValues()
	state.token, state.tokenSource = Api.resolveTokenWithSource(cfgToken)
end

local function updatePollSchedule()
	local _, _, activeSec, idleSec = getConfigValues()
	local intervalMs
	if state.rateLimitBackoffMs > 0 then
		intervalMs = state.rateLimitBackoffMs
	elseif not state.connected then
		intervalMs = OFFLINE_BACKOFF_MS
	elseif state.activeTask ~= nil then
		intervalMs = activeSec * 1000
	else
		intervalMs = idleSec * 1000
	end
	state.pollIntervalMs = intervalMs
	noctalia.setUpdateInterval(intervalMs)
end

local function applyRateLimitIfNeeded(err)
	if type(err) == "table" and (err.status == 429 or err.status == 503) then
		if state.rateLimitBackoffMs <= 0 then
			state.rateLimitBackoffMs = RATE_LIMIT_BASE_MS
		else
			state.rateLimitBackoffMs = math.min(RATE_LIMIT_MAX_MS, state.rateLimitBackoffMs * 2)
		end
	end
end

local function publishSnapshot()
	local nowMs = getNowMs()
	local activeId = nil
	local activeElapsed = 0
	local activePayload = nil
	if state.activeTask and state.activeTask.id then
		activeId = tostring(state.activeTask.id)
		activeElapsed = DayView.computeActiveElapsedMs(state.activeTask, nowMs)
		activePayload = {
			id = activeId,
			title = TimeUtil.sanitizeSingleLineText(state.activeTask.title, 300),
			elapsedMs = activeElapsed,
			timeEstimate = math.max(0, tonumber(state.activeTask.timeEstimate) or 0),
		}
	end
	local todayStr = TimeUtil.getTodayDateString()

	local todayView, yesterdayView = DayView.buildTodayAndYesterday(state.tasks, activeId, activeElapsed, todayStr, state.tags)

	local publicTags = {}
	for _, tag in ipairs(state.tags or {}) do
		if type(tag) == "table" and tag.id then
			local tid = tostring(tag.id)
			if tid:upper() ~= "TODAY" then
				local title = TimeUtil.sanitizeSingleLineText(tag.title or tid, 40)
				if title ~= "" then
					table.insert(publicTags, { id = tid, title = title })
				end
			end
		end
	end

	local apiUrl = getConfigValues()
	local payload = {
		connected = state.connected,
		lastError = state.lastError,
		errorLog = state.errorLog,
		polledAtMs = nowMs,
		todayDate = todayStr,
		quickAddSuccessSeq = state.quickAddSuccessSeq,
		activeTask = activePayload,
		tags = publicTags,
		today = todayView,
		yesterday = yesterdayView,
		diagnostics = {
			apiEndpoint = ErrorLog.sanitizeEndpoint(apiUrl),
			tokenSource = state.tokenSource,
			pollIntervalMs = state.pollIntervalMs,
			rateLimitBackoffMs = state.rateLimitBackoffMs,
			pollInFlight = state.pollInFlight,
			lastPollDurationMs = state.lastPollDurationMs,
			lastMutationAction = state.lastMutationAction,
			lastMutationDurationMs = state.lastMutationDurationMs,
			taskCount = #(state.tasks or {}),
			tagCount = #(state.tags or {}),
			probe = state.probe,
		},
	}

	local ok, encoded = pcall(noctalia.json.encode, payload)
	if ok and type(encoded) == "string" then
		noctalia.state.set("snapshot_json", encoded)
	end
end

local pollAll

local function handleAuthFailureIfNeeded(err)
	local _, cfgToken = getConfigValues()
	if cfgToken ~= "" then
		return false
	end
	if type(err) == "table" and (err.status == 401 or err.status == 403) and not state.authRetryDone then
		state.authRetryDone = true
		refreshToken()
		return true
	end
	return false
end

pollAll = function(force)
	if state.pollInFlight then
		if force then
			state.pendingRepoll = true
		end
		return
	end
	state.pollInFlight = true
	state.pendingRepoll = false
	state.pollGeneration = state.pollGeneration + 1
	local myGen = state.pollGeneration
	local pollStartedMs = getNowMs()

	local apiUrl = getConfigValues()
	if state.token == "" then
		refreshToken()
	end

	Api.checkHealth(apiUrl, function(healthErr, healthy)
		if myGen ~= state.pollGeneration then
			return
		end
		if healthErr or not healthy then
			state.connected = false
			state.activeTask = nil
			state.authRetryDone = false
			applyRateLimitIfNeeded(healthErr)
			state.lastError = recordError(
				"health",
				healthErr or { status = 0, method = "GET", endpoint = "/health", message = "Super Productivity is offline" },
				"Super Productivity is offline"
			)
			state.token = ""
			state.pollInFlight = false
			state.lastPollDurationMs = math.max(0, math.floor(getNowMs() - pollStartedMs))
			updatePollSchedule()
			publishSnapshot()
			if state.pendingRepoll then
				state.pendingRepoll = false
				pollAll(false)
			end
			return
		end

		state.connected = true
		local pending = 3
		local firstErr = nil
		local pollErrors = {}

		local function doneOne()
			if myGen ~= state.pollGeneration then
				return
			end
			pending = pending - 1
			if pending > 0 then
				return
			end
			state.pollInFlight = false
			state.lastPollDurationMs = math.max(0, math.floor(getNowMs() - pollStartedMs))
			if firstErr ~= nil then
				applyRateLimitIfNeeded(firstErr)
				if handleAuthFailureIfNeeded(firstErr) then
					pollAll(false)
					return
				end
				local firstMsg = nil
				for _, item in ipairs(pollErrors) do
					local msg = recordError(item.source, item.err, "Request failed")
					firstMsg = firstMsg or msg
				end
				state.lastError = firstMsg or recordError("poll", firstErr, "Request failed")
			else
				state.authRetryDone = false
				state.rateLimitBackoffMs = 0
				state.lastError = ""
			end
			updatePollSchedule()
			publishSnapshot()
			if state.pendingRepoll then
				state.pendingRepoll = false
				pollAll(false)
			end
		end

		Api.getCurrentTask(apiUrl, state.token, function(err, task)
			if myGen ~= state.pollGeneration then
				return
			end
			if err then
				firstErr = firstErr or err
				table.insert(pollErrors, { source = "poll:current", err = err })
			else
				state.activeTask = task
			end
			doneOne()
		end)

		Api.getTasks(apiUrl, state.token, function(err, tasks)
			if myGen ~= state.pollGeneration then
				return
			end
			if err then
				firstErr = firstErr or err
				table.insert(pollErrors, { source = "poll:tasks", err = err })
			else
				state.tasks = tasks
			end
			doneOne()
		end)

		Api.getTags(apiUrl, state.token, function(err, tags)
			if myGen ~= state.pollGeneration then
				return
			end
			if err then
				firstErr = firstErr or err
				table.insert(pollErrors, { source = "poll:tags", err = err })
			else
				state.tags = tags
			end
			doneOne()
		end)
	end)
end

local function runConnectionProbe()
	state.probeGeneration = state.probeGeneration + 1
	local myProbeGen = state.probeGeneration
	local apiUrl, cfgToken = getConfigValues()
	local ranAt = os.date("%Y-%m-%d %H:%M:%S")
	state.probe = {
		running = true,
		ranAt = ranAt,
		ok = false,
		steps = {},
	}
	publishSnapshot()

	local resolvedToken, resolvedSource = Api.resolveTokenWithSource(cfgToken)
	local validUrl = TimeUtil.validateHttpUrl(apiUrl, "http://127.0.0.1:3876")
	local safeEndpoint = ErrorLog.sanitizeEndpoint(apiUrl)
	local urlOk = validUrl ~= ""
	local urlDetail = safeEndpoint
	if not urlOk then
		urlDetail = "Invalid API URL (must be http:// or https://)"
	elseif resolvedToken ~= "" and not TimeUtil.isSafeForBearerToken(validUrl) then
		urlOk = false
		urlDetail = "Refused Bearer token over non-loopback HTTP"
	end

	local tokenOk = resolvedToken ~= "" and not TimeUtil.hasControlChars(resolvedToken)
	local tokenDetail
	if resolvedToken == "" then
		tokenDetail = "missing (no config token or token file)"
	elseif TimeUtil.hasControlChars(resolvedToken) then
		tokenDetail = "Invalid API token (contains control characters)"
	else
		tokenDetail = "source=" .. resolvedSource
	end

	local steps = {
		{
			id = "url",
			label = "API URL",
			ok = urlOk,
			ms = 0,
			detail = urlDetail,
		},
		{
			id = "token",
			label = "API Token",
			ok = tokenOk,
			ms = 0,
			detail = tokenDetail,
		},
	}

	local function finishProbe()
		if myProbeGen ~= state.probeGeneration then
			return
		end
		local allOk = true
		for _, step in ipairs(steps) do
			if step.ok ~= true then
				allOk = false
				break
			end
		end
		state.probe = {
			running = false,
			ranAt = ranAt,
			ok = allOk,
			steps = steps,
		}
		publishSnapshot()
	end

	if not urlOk then
		table.insert(steps, { id = "health", label = "GET /health", ok = false, ms = 0, detail = "Skipped (invalid URL)" })
		table.insert(steps, { id = "auth", label = "Auth /current", ok = false, ms = 0, detail = "Skipped (invalid URL)" })
		finishProbe()
		return
	end

	local healthStartMs = getNowMs()
	Api.checkHealth(apiUrl, function(healthErr, healthy)
		if myProbeGen ~= state.probeGeneration then
			return
		end
		local healthMs = math.max(0, math.floor(getNowMs() - healthStartMs))
		local healthOk = (healthErr == nil and healthy == true)
		local healthDetail = "HTTP 200 OK"
		if not healthOk then
			local rawMsg = (type(healthErr) == "table" and healthErr.message) or "Super Productivity is offline"
			healthDetail = ErrorLog.redactSecrets(rawMsg, resolvedToken, 180)
		end
		table.insert(steps, {
			id = "health",
			label = "GET /health",
			ok = healthOk,
			ms = healthMs,
			detail = healthDetail,
		})

		if not healthOk then
			table.insert(steps, {
				id = "auth",
				label = "Auth /current",
				ok = false,
				ms = 0,
				detail = "Skipped (health failed)",
			})
			finishProbe()
			return
		end

		local authStartMs = getNowMs()
		Api.getCurrentTask(apiUrl, resolvedToken, function(authErr)
			if myProbeGen ~= state.probeGeneration then
				return
			end
			local authMs = math.max(0, math.floor(getNowMs() - authStartMs))
			local authOk = (authErr == nil)
			local authDetail = "HTTP 200 OK"
			if not authOk then
				local rawMsg = (type(authErr) == "table" and authErr.message) or "Auth check failed"
				authDetail = ErrorLog.redactSecrets(rawMsg, resolvedToken, 180)
			end
			table.insert(steps, {
				id = "auth",
				label = "Auth /current",
				ok = authOk,
				ms = authMs,
				detail = authDetail,
			})
			finishProbe()
		end)
	end)
end

local function handleCommand(cmd, defaultSender)
	if type(cmd) ~= "table" then
		return
	end
	local sender = defaultSender
	local seq = tonumber(cmd.seq)
	if seq ~= nil then
		if state.lastCmdBySender[sender] == seq then
			return
		end
		state.lastCmdBySender[sender] = seq
	end

	local apiUrl, cfgToken = getConfigValues()
	if state.token == "" then
		refreshToken()
	end
	local activeId = (state.activeTask and state.activeTask.id) and tostring(state.activeTask.id) or nil

	local actionName = tostring(cmd.action or "action")
	local mutationStartedMs = getNowMs()

	local function afterMutation(err, isQuickAdd)
		state.lastMutationAction = actionName
		state.lastMutationDurationMs = math.max(0, math.floor(getNowMs() - mutationStartedMs))
		if err then
			applyRateLimitIfNeeded(err)
			state.lastError = recordError(actionName, err, "Action failed")
			if type(err) == "table" and (err.status == 401 or err.status == 403) and cfgToken == "" then
				state.token = ""
				state.authRetryDone = false
			end
			updatePollSchedule()
			publishSnapshot()
			return
		end
		state.lastError = ""
		if isQuickAdd == true then
			state.quickAddSuccessSeq = state.quickAddSuccessSeq + 1
		end
		pollAll(true)
	end

	local function onMutationDone(err)
		afterMutation(err, false)
	end

	if cmd.action == "refresh" then
		pollAll(true)
	elseif cmd.action == "clear_error_log" then
		state.errorLog = {}
		state.lastError = ""
		publishSnapshot()
	elseif cmd.action == "test_connection" then
		runConnectionProbe()
	elseif cmd.action == "start" and cmd.taskId then
		Api.startTask(apiUrl, state.token, tostring(cmd.taskId), onMutationDone)
	elseif cmd.action == "stop" then
		Api.stopTracking(apiUrl, state.token, onMutationDone)
	elseif cmd.action == "set_done" and cmd.taskId then
		Api.setTaskDone(apiUrl, state.token, tostring(cmd.taskId), cmd.isDone == true, activeId, onMutationDone)
	elseif cmd.action == "defer" and cmd.taskId and type(cmd.dueDay) == "string" then
		Api.deferTask(apiUrl, state.token, tostring(cmd.taskId), cmd.dueDay, activeId, onMutationDone)
	elseif cmd.action == "delete" and cmd.taskId then
		Api.deleteTask(apiUrl, state.token, tostring(cmd.taskId), activeId, onMutationDone)
	elseif cmd.action == "quick_add" and type(cmd.text) == "string" then
		local parsed = QuickAdd.parse(cmd.text, state.tags, TimeUtil.getTodayDateString())
		if not parsed.ok then
			state.lastError = recordError("quick_add", { status = 0, message = parsed.error or "Invalid task input" }, "Invalid task input")
			publishSnapshot()
			return
		end
		Api.createTask(apiUrl, state.token, parsed.taskPayload, function(err)
			afterMutation(err, true)
		end)
	end
end

local function watchCommandChannel(keyName, senderName)
	noctalia.state.watch(keyName, function(raw)
		if type(raw) ~= "string" or raw == "" or #raw > MAX_CMD_BYTES then
			return
		end
		local ok, cmd = pcall(noctalia.json.decode, raw)
		if ok and type(cmd) == "table" then
			handleCommand(cmd, senderName)
		end
	end)
end

watchCommandChannel("panel_cmd_json", "panel")
watchCommandChannel("widget_cmd_json", "widget")

function update()
	pollAll(false)
end

function onConfigChanged()
	state.pollGeneration = state.pollGeneration + 1
	state.pollInFlight = false
	state.pendingRepoll = false
	state.probeGeneration = state.probeGeneration + 1
	state.probe = nil
	state.authRetryDone = false
	state.rateLimitBackoffMs = 0
	state.token = ""
	refreshToken()
	pollAll(true)
end

function onIpc(event, payload)
	if event == "refresh" then
		pollAll(true)
	elseif event == "stop" then
		handleCommand({ action = "stop" }, "ipc")
	elseif event == "quick_add" and type(payload) == "string" and payload ~= "" then
		handleCommand({ action = "quick_add", text = payload }, "ipc")
	end
end

refreshToken()
noctalia.setUpdateInterval(4000)
pollAll(false)
