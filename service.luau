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
local POLL_INFLIGHT_TIMEOUT_MS = 15000
local POLL_FORCE_TIMEOUT_MS = 5000
local TAGS_REFRESH_INTERVAL_MS = 60000
local MAX_CMD_BYTES = 16384 -- 16 KB cap on state command payloads before json.decode
local IDLE_PILL_LAYER_ID = "idle_pill"
local DUE_ALERT_WINDOW_MS = 1800000 -- 30-minute catch-up trigger window
local SNOOZE_DURATION_MS = 600000 -- 10-minute snooze
local MAX_PILL_ALERT_QUEUE = 25
local DUE_ALERT_PRUNE_AGE_MS = 86400000 -- 24 hours
local DUE_ALERT_PRUNE_THRESHOLD = 100
local FULL_TASKS_REFRESH_INTERVAL_MS = 60000 -- 60s full /tasks?includeDone=true sync interval

local state = {
	connected = false,
	lastError = "",
	errorLog = {},
	activeTask = nil,
	tasks = {},
	tags = {},
	tagsFetchedAtMs = 0,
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
	pollStartedMs = 0,
	pendingRepoll = false,
	probeGeneration = 0,
	probe = nil,
	quickAddSuccessSeq = 0,
	sortMode = DayView.normalizeSortMode(noctalia.state.get("task_sort_mode")),
	idlePillVisible = false,
	idlePillManualTest = false,
	pillAlertQueue = {},
	snoozedAlerts = {},
	firedDueAlerts = {},
	firedDueAlertsCount = 0,
	lastCmdBySender = {},
	lastSnapshotFingerprint = nil,
	cachedTodayView = nil,
	doneTasksCache = {},
	fullTasksFetchedAtMs = 0,
	lastFullSyncDate = "",
	lastOpenTaskIds = {},
}

local function resetTasksDeltaCache()
	state.doneTasksCache = {}
	state.fullTasksFetchedAtMs = 0
	state.lastFullSyncDate = ""
	state.lastOpenTaskIds = {}
end

local function applyFullTasks(tasks, fetchedAtMs, todayStr)
	state.tasks = tasks
	local doneCache = {}
	local openIds = {}
	for _, task in ipairs(tasks or {}) do
		if type(task) == "table" and task.id ~= nil then
			if task.isDone == true then
				table.insert(doneCache, task)
			else
				openIds[tostring(task.id)] = true
			end
		end
	end
	state.doneTasksCache = doneCache
	state.lastOpenTaskIds = openIds
	state.fullTasksFetchedAtMs = fetchedAtMs
	state.lastFullSyncDate = todayStr
end

local function mergeOpenTasksWithCache(openTasks)
	local currentOpenIds = {}
	for _, task in ipairs(openTasks or {}) do
		if type(task) == "table" and task.id ~= nil then
			currentOpenIds[tostring(task.id)] = true
		end
	end

	for prevId in pairs(state.lastOpenTaskIds or {}) do
		if not currentOpenIds[prevId] then
			return false
		end
	end

	local merged = {}
	for _, task in ipairs(openTasks or {}) do
		table.insert(merged, task)
	end
	local keptDone = {}
	for _, doneTask in ipairs(state.doneTasksCache or {}) do
		if type(doneTask) == "table" and doneTask.id ~= nil then
			if not currentOpenIds[tostring(doneTask.id)] then
				table.insert(merged, doneTask)
				table.insert(keptDone, doneTask)
			end
		end
	end

	state.doneTasksCache = keptDone
	state.lastOpenTaskIds = currentOpenIds
	state.tasks = merged
	return true
end

local getNowMs = TimeUtil.nowMs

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

local function showIdlePill()
	if type(noctalia.layer) ~= "table" or type(noctalia.layer.show) ~= "function" then
		return
	end
	local ok = pcall(noctalia.layer.show, IDLE_PILL_LAYER_ID)
	if ok then
		state.idlePillVisible = true
	end
end

local function hideIdlePill()
	state.idlePillManualTest = false
	state.pillAlertQueue = {}
	if not state.idlePillVisible then
		return
	end
	state.idlePillVisible = false
	if type(noctalia.layer) == "table" and type(noctalia.layer.hide) == "function" then
		pcall(noctalia.layer.hide, IDLE_PILL_LAYER_ID)
	end
end

local function isFinitePositive(n)
	return type(n) == "number" and n > 0 and n == n and n < math.huge
end

local function buildAlertEntry(task, taskId, dueMs)
	local cleanTitle = ErrorLog.redactSecrets(
		TimeUtil.sanitizeSingleLineText(task.title, 80),
		state.token,
		80
	)
	if cleanTitle == "" then
		cleanTitle = "Scheduled task"
	end
	return {
		id = taskId,
		title = cleanTitle,
		dueWithTime = dueMs,
		scheduledTime = os.date("%H:%M", math.floor(dueMs / 1000)),
	}
end

local function isAlertQueued(taskId)
	for _, entry in ipairs(state.pillAlertQueue) do
		if entry.id == taskId then
			return true
		end
	end
	return false
end

local function enqueueAlert(entry)
	if entry.id ~= nil and isAlertQueued(entry.id) then
		return false
	end
	if #state.pillAlertQueue >= MAX_PILL_ALERT_QUEUE then
		return false
	end
	table.insert(state.pillAlertQueue, entry)
	return true
end

local function removeAlertFromQueue(taskId)
	if taskId == nil then
		return
	end
	state.snoozedAlerts[taskId] = nil
	local kept = {}
	for _, entry in ipairs(state.pillAlertQueue) do
		if entry.id ~= taskId then
			table.insert(kept, entry)
		end
	end
	state.pillAlertQueue = kept
	if #state.pillAlertQueue == 0 then
		hideIdlePill()
	end
end

local function dismissFrontAlert()
	if state.idlePillManualTest then
		hideIdlePill()
		return
	end
	if #state.pillAlertQueue > 0 then
		table.remove(state.pillAlertQueue, 1)
	end
	if #state.pillAlertQueue == 0 then
		hideIdlePill()
	end
end

local function isTaskStillMatchingAlert(taskById, activeId, alertId, alertDueMs)
	if alertId == nil then
		return false
	end
	if activeId ~= nil and activeId == alertId then
		return false
	end
	local task = taskById[alertId]
	if type(task) ~= "table" or task.isDone == true then
		return false
	end
	if alertDueMs ~= nil then
		local curDue = tonumber(task.dueWithTime)
		if not isFinitePositive(curDue) or curDue ~= alertDueMs then
			return false
		end
	end
	return true
end

local function pruneFiredDueAlerts(nowMs)
	if state.firedDueAlertsCount <= DUE_ALERT_PRUNE_THRESHOLD then
		return
	end
	local cutoff = nowMs - DUE_ALERT_PRUNE_AGE_MS
	local remaining = 0
	for key, firedAtMs in pairs(state.firedDueAlerts) do
		if type(firedAtMs) ~= "number" or firedAtMs < cutoff then
			state.firedDueAlerts[key] = nil
		else
			remaining = remaining + 1
		end
	end
	state.firedDueAlertsCount = remaining
end

local function evaluateDueTimeAlerts(nowMs)
	if not state.connected then
		if not state.idlePillManualTest then
			hideIdlePill()
		end
		return false
	end

	local activeId = (state.activeTask and state.activeTask.id) and tostring(state.activeTask.id) or nil
	local taskById = {}
	for _, task in ipairs(state.tasks or {}) do
		if type(task) == "table" and task.id ~= nil then
			taskById[tostring(task.id)] = task
		end
	end

	-- 1. Prune invalidated alerts from queue (completed, started, deleted, or rescheduled)
	if #state.pillAlertQueue > 0 and not state.idlePillManualTest then
		local kept = {}
		for _, entry in ipairs(state.pillAlertQueue) do
			if isTaskStillMatchingAlert(taskById, activeId, entry.id, entry.dueWithTime) then
				table.insert(kept, entry)
			end
		end
		state.pillAlertQueue = kept
		if #state.pillAlertQueue == 0 then
			hideIdlePill()
		end
	end

	local triggered = false

	-- 2. Evaluate snoozed alerts (auto-cancel if acted on/rescheduled; re-queue on wake)
	local wakingSnoozes = {}
	for taskId, snooze in pairs(state.snoozedAlerts) do
		if not isTaskStillMatchingAlert(taskById, activeId, taskId, snooze.dueWithTime) then
			state.snoozedAlerts[taskId] = nil
		elseif nowMs >= snooze.wakeAtMs then
			table.insert(wakingSnoozes, snooze)
		end
	end
	if #wakingSnoozes > 1 then
		table.sort(wakingSnoozes, function(a, b)
			if a.wakeAtMs ~= b.wakeAtMs then
				return a.wakeAtMs < b.wakeAtMs
			end
			return tostring(a.id) < tostring(b.id)
		end)
	end
	for _, snooze in ipairs(wakingSnoozes) do
		state.snoozedAlerts[snooze.id] = nil
		local task = taskById[snooze.id]
		if task ~= nil then
			local dueMs = tonumber(task.dueWithTime) or snooze.dueWithTime or nowMs
			if enqueueAlert(buildAlertEntry(task, snooze.id, dueMs)) then
				state.idlePillManualTest = false
				triggered = true
			end
		end
	end

	-- 3. Evaluate newly due tasks within the 30-minute catch-up window (sorted earliest dueWithTime first)
	pruneFiredDueAlerts(nowMs)
	local newlyDue = {}
	for idx, task in ipairs(state.tasks or {}) do
		if type(task) == "table" and task.id ~= nil and task.isDone ~= true then
			local taskId = tostring(task.id)
			if taskId ~= activeId then
				local dueMs = tonumber(task.dueWithTime)
				if isFinitePositive(dueMs) and dueMs <= nowMs and (nowMs - dueMs) <= DUE_ALERT_WINDOW_MS then
					local alertKey = taskId .. ":" .. tostring(dueMs)
					if not state.firedDueAlerts[alertKey] then
						table.insert(newlyDue, {
							idx = idx,
							task = task,
							taskId = taskId,
							dueMs = dueMs,
							alertKey = alertKey,
						})
					end
				end
			end
		end
	end
	if #newlyDue > 1 then
		table.sort(newlyDue, function(a, b)
			if a.dueMs ~= b.dueMs then
				return a.dueMs < b.dueMs
			end
			return a.idx < b.idx
		end)
	end
	for _, item in ipairs(newlyDue) do
		state.firedDueAlerts[item.alertKey] = nowMs
		state.firedDueAlertsCount = state.firedDueAlertsCount + 1
		if enqueueAlert(buildAlertEntry(item.task, item.taskId, item.dueMs)) then
			state.idlePillManualTest = false
			triggered = true
		end
	end

	return triggered
end

local function computeSnapshotFingerprint(todayStr)
	local parts = {
		state.connected and "1" or "0",
		todayStr or "",
		state.sortMode or "default",
		state.lastError or "",
		tostring(#(state.errorLog or {})),
		tostring((state.errorLog and state.errorLog[1] and state.errorLog[1].count) or 0),
		tostring(state.quickAddSuccessSeq or 0),
		tostring(state.rateLimitBackoffMs or 0),
		tostring(state.tokenSource or ""),
	}

	local active = state.activeTask
	if type(active) == "table" and active.id ~= nil then
		table.insert(parts, "A:" .. tostring(active.id) .. ":" .. tostring(active.title or "") .. ":" .. tostring(active.timeSpent or 0) .. ":" .. tostring(active.timeEstimate or 0) .. ":" .. tostring(active.startedAt or active.trackingStartedAt or 0))
	else
		table.insert(parts, "A:none")
	end

	local pillAlert = state.pillAlertQueue[1]
	if type(pillAlert) == "table" then
		table.insert(parts, "L:" .. tostring(pillAlert.id or "") .. ":" .. tostring(pillAlert.title or "") .. ":" .. tostring(pillAlert.scheduledTime or "") .. ":" .. tostring(math.max(0, #state.pillAlertQueue - 1)))
	else
		table.insert(parts, "L:none")
	end

	local probe = state.probe
	if type(probe) == "table" then
		table.insert(parts, "P:" .. (probe.running and "1" or "0") .. ":" .. (probe.ok and "1" or "0") .. ":" .. tostring(#(probe.steps or {})) .. ":" .. tostring(probe.ranAt or ""))
	else
		table.insert(parts, "P:none")
	end

	local tags = state.tags or {}
	table.insert(parts, "G:" .. tostring(#tags))
	for _, tag in ipairs(tags) do
		if type(tag) == "table" and tag.id ~= nil then
			table.insert(parts, tostring(tag.id) .. "=" .. tostring(tag.title or ""))
		end
	end

	local tasks = state.tasks or {}
	table.insert(parts, "T:" .. tostring(#tasks))
	for _, task in ipairs(tasks) do
		if type(task) == "table" and task.id ~= nil then
			table.insert(parts,
				tostring(task.id)
				.. "\31" .. tostring(task.title or "")
				.. "\31" .. (task.isDone == true and "1" or "0")
				.. "\31" .. tostring(task.timeSpent or 0)
				.. "\31" .. tostring(task.timeEstimate or 0)
				.. "\31" .. tostring(task.dueDay or "")
				.. "\31" .. tostring(task.dueWithTime or "")
				.. "\31" .. tostring(task.parentId or "")
			)
		end
	end

	return table.concat(parts, "\30")
end

local function publishSnapshot(force)
	local nowMs = getNowMs()
	local todayStr = TimeUtil.getTodayDateString()
	local shouldShowPill = evaluateDueTimeAlerts(nowMs)
	local fingerprint = computeSnapshotFingerprint(todayStr)
	if force ~= true and state.cachedTodayView ~= nil and state.lastSnapshotFingerprint == fingerprint then
		if shouldShowPill then
			showIdlePill()
		end
		return
	end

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

	local todayView, yesterdayView = DayView.buildTodayAndYesterday(state.tasks, activeId, activeElapsed, todayStr, state.tags, state.sortMode)
	state.cachedTodayView = todayView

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

	local pillAlertPayload = nil
	local frontAlert = state.pillAlertQueue[1]
	if type(frontAlert) == "table" then
		pillAlertPayload = {
			id = frontAlert.id,
			title = frontAlert.title,
			dueWithTime = frontAlert.dueWithTime,
			scheduledTime = frontAlert.scheduledTime,
			moreCount = math.max(0, #state.pillAlertQueue - 1),
		}
	end

	local apiUrl = getConfigValues()
	local payload = {
		connected = state.connected,
		lastError = state.lastError,
		errorLog = state.errorLog,
		polledAtMs = nowMs,
		todayDate = todayStr,
		quickAddSuccessSeq = state.quickAddSuccessSeq,
		sortMode = state.sortMode,
		activeTask = activePayload,
		pillAlert = pillAlertPayload,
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
		state.lastSnapshotFingerprint = fingerprint
		noctalia.state.set("snapshot_json", encoded)
	end
	if shouldShowPill and not state.idlePillVisible then
		showIdlePill()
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

pollAll = function(force, opts)
	local pollOpts = type(opts) == "table" and opts or nil
	local pollStartedMs = getNowMs()
	if state.pollInFlight then
		local elapsedMs = pollStartedMs - (state.pollStartedMs or 0)
		local timeoutMs = force and POLL_FORCE_TIMEOUT_MS or POLL_INFLIGHT_TIMEOUT_MS
		if elapsedMs < timeoutMs then
			if force then
				state.pendingRepoll = true
			end
			return
		end
		-- Recover automatically if a prior async HTTP callback hung or aborted (e.g. CPU budget limit).
		state.pollInFlight = false
		state.pendingRepoll = false
	end
	state.pollInFlight = true
	state.pollStartedMs = pollStartedMs
	state.pendingRepoll = false
	state.pollGeneration = state.pollGeneration + 1
	local myGen = state.pollGeneration

	local apiUrl = getConfigValues()
	if state.token == "" then
		refreshToken()
	end

	local function handleOffline(err, fallbackMsg)
		state.connected = false
		state.activeTask = nil
		state.authRetryDone = false
		state.tagsFetchedAtMs = 0
		resetTasksDeltaCache()
		applyRateLimitIfNeeded(err)
		state.lastError = recordError(
			"health",
			err or { status = 0, method = "GET", endpoint = "/health", message = fallbackMsg or "Super Productivity is offline" },
			fallbackMsg or "Super Productivity is offline"
		)
		state.token = ""
		state.pollInFlight = false
		state.lastPollDurationMs = math.max(0, math.floor(getNowMs() - pollStartedMs))
		updatePollSchedule()
		publishSnapshot(force == true)
		if state.pendingRepoll then
			state.pendingRepoll = false
			pollAll(true)
		end
	end

	local function runDataPoll()
		state.connected = true
		local firstErr = nil
		local pollErrors = {}

		local function finishPoll()
			if myGen ~= state.pollGeneration then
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
				ErrorLog.pruneTransientHealthErrors(state.errorLog)
			end
			updatePollSchedule()
			publishSnapshot(force == true)
			if state.pendingRepoll then
				state.pendingRepoll = false
				pollAll(true)
			end
		end

		local forceFetchTags = (force == true)
		if pollOpts and pollOpts.fetchTags ~= nil then
			forceFetchTags = (pollOpts.fetchTags == true)
		end
		local shouldFetchTags = forceFetchTags
			or (state.tagsFetchedAtMs == 0)
			or ((pollStartedMs - state.tagsFetchedAtMs) >= TAGS_REFRESH_INTERVAL_MS)

		-- Chain /tasks -> /current (-> /tags when TTL expired or forced) so heavy /tasks JSON decoding
		-- stays minimal inside its own HTTP callback and finishPoll() runs in a tiny callback.
		local function continueAfterTasks()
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

				if shouldFetchTags then
					Api.getTags(apiUrl, state.token, function(tagsErr, tags)
						if myGen ~= state.pollGeneration then
							return
						end
						if tagsErr then
							firstErr = firstErr or tagsErr
							table.insert(pollErrors, { source = "poll:tags", err = tagsErr })
						else
							state.tags = tags
							state.tagsFetchedAtMs = pollStartedMs
						end
						finishPoll()
					end)
				else
					finishPoll()
				end
			end)
		end

		local todayStr = TimeUtil.getTodayDateString()
		local forceFullTasks = (force == true)
		if pollOpts and pollOpts.fullTasks ~= nil then
			forceFullTasks = (pollOpts.fullTasks == true)
		end
		local needFullTasks = forceFullTasks
			or (state.fullTasksFetchedAtMs == 0)
			or (todayStr ~= state.lastFullSyncDate)
			or ((pollStartedMs - state.fullTasksFetchedAtMs) >= FULL_TASKS_REFRESH_INTERVAL_MS)

		Api.getTasks(apiUrl, state.token, function(tasksErr, tasks)
			if myGen ~= state.pollGeneration then
				return
			end
			if tasksErr then
				if (tonumber(tasksErr.status) or 0) == 0 then
					handleOffline(tasksErr, "Super Productivity is offline")
					return
				end
				firstErr = firstErr or tasksErr
				table.insert(pollErrors, { source = "poll:tasks", err = tasksErr })
				continueAfterTasks()
				return
			end

			if needFullTasks then
				applyFullTasks(tasks, pollStartedMs, todayStr)
				continueAfterTasks()
				return
			end

			if mergeOpenTasksWithCache(tasks) then
				continueAfterTasks()
				return
			end

			-- An open task disappeared externally (completed or deleted): immediately run
			-- a full /tasks?includeDone=true sync within this poll so Done & loggedTotalMs stay accurate.
			Api.getTasks(apiUrl, state.token, function(fullErr, fullTasks)
				if myGen ~= state.pollGeneration then
					return
				end
				if fullErr then
					if (tonumber(fullErr.status) or 0) == 0 then
						handleOffline(fullErr, "Super Productivity is offline")
						return
					end
					firstErr = firstErr or fullErr
					table.insert(pollErrors, { source = "poll:tasks", err = fullErr })
				else
					applyFullTasks(fullTasks, pollStartedMs, todayStr)
				end
				continueAfterTasks()
			end, true)
		end, needFullTasks)
	end

	-- Skip redundant GET /health probes while already connected; offline backoff
	-- still probes /health first so unreachable retries hit only the tiny endpoint.
	if state.connected then
		runDataPoll()
		return
	end

	Api.checkHealth(apiUrl, function(healthErr, healthy)
		if myGen ~= state.pollGeneration then
			return
		end
		if healthErr or not healthy then
			handleOffline(healthErr, "Super Productivity is offline")
			return
		end
		runDataPoll()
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
	publishSnapshot(true)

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
		publishSnapshot(true)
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
			publishSnapshot(true)
			return
		end
		state.lastError = ""
		if isQuickAdd == true then
			state.quickAddSuccessSeq = state.quickAddSuccessSeq + 1
		end
		-- Targeted post-mutation sync: start/stop/defer/quick_add do not alter completed tasks or tags;
		-- set_done/delete refresh completed tasks while still honoring the /tags TTL cache.
		local affectsDone = (actionName == "set_done" or actionName == "delete")
		pollAll(true, { fullTasks = affectsDone, fetchTags = false })
	end

	local function onMutationDone(err)
		afterMutation(err, false)
	end

	if cmd.action == "refresh" then
		pollAll(true)
	elseif cmd.action == "clear_error_log" then
		state.errorLog = {}
		state.lastError = ""
		publishSnapshot(true)
	elseif cmd.action == "set_sort" then
		state.sortMode = DayView.normalizeSortMode(cmd.mode)
		noctalia.state.set("task_sort_mode", state.sortMode)
		publishSnapshot(true)
	elseif cmd.action == "test_connection" then
		runConnectionProbe()
	elseif cmd.action == "test_idle_pill" then
		state.idlePillManualTest = true
		local nowMs = getNowMs()
		local queued = (type(state.cachedTodayView) == "table" and type(state.cachedTodayView.queued) == "table")
			and state.cachedTodayView.queued or {}
		local sample = DayView.findNextActionableTask(queued, nowMs)
		local preview
		if sample ~= nil and sample.id ~= nil then
			local cleanTitle = ErrorLog.redactSecrets(
				TimeUtil.sanitizeSingleLineText(sample.title, 80),
				state.token,
				80
			)
			preview = {
				id = tostring(sample.id),
				title = (cleanTitle ~= "") and cleanTitle or "Test scheduled task",
				scheduledTime = os.date("%H:%M", math.floor(nowMs / 1000)),
			}
		else
			preview = {
				id = nil,
				title = "Test scheduled task",
				scheduledTime = os.date("%H:%M", math.floor(nowMs / 1000)),
			}
		end
		state.pillAlertQueue = { preview }
		publishSnapshot(true)
		showIdlePill()
	elseif cmd.action == "test_due_toast" then
		if type(noctalia.notify) == "function" then
			local scheduledStr = os.date("%H:%M", math.floor(getNowMs() / 1000))
			pcall(noctalia.notify, "Task reminder", "Test scheduled task (scheduled " .. scheduledStr .. ")")
		end
	elseif cmd.action == "dismiss_idle_pill" then
		dismissFrontAlert()
		publishSnapshot(true)
	elseif cmd.action == "snooze_idle_pill" then
		local targetId = (cmd.taskId ~= nil) and tostring(cmd.taskId) or nil
		local targetIdx = nil
		for i, entry in ipairs(state.pillAlertQueue) do
			if (targetId ~= nil and entry.id == targetId) or (targetId == nil and i == 1) then
				targetIdx = i
				break
			end
		end
		if targetIdx ~= nil then
			local entry = table.remove(state.pillAlertQueue, targetIdx)
			if entry.id ~= nil and not state.idlePillManualTest then
				state.snoozedAlerts[entry.id] = {
					id = entry.id,
					dueWithTime = entry.dueWithTime,
					wakeAtMs = getNowMs() + SNOOZE_DURATION_MS,
				}
			end
			if #state.pillAlertQueue == 0 then
				hideIdlePill()
			end
			publishSnapshot(true)
		elseif state.idlePillManualTest then
			hideIdlePill()
			publishSnapshot(true)
		end
	elseif cmd.action == "start" and cmd.taskId then
		local targetId = tostring(cmd.taskId)
		if sender == "layer" and state.idlePillManualTest then
			hideIdlePill()
		else
			removeAlertFromQueue(targetId)
		end
		Api.startTask(apiUrl, state.token, targetId, onMutationDone)
	elseif cmd.action == "stop" then
		Api.stopTracking(apiUrl, state.token, onMutationDone)
	elseif cmd.action == "set_done" and cmd.taskId then
		local targetId = tostring(cmd.taskId)
		if sender == "layer" and state.idlePillManualTest then
			hideIdlePill()
		elseif sender == "layer" or cmd.isDone == true then
			removeAlertFromQueue(targetId)
		end
		Api.setTaskDone(apiUrl, state.token, targetId, cmd.isDone == true, activeId, onMutationDone)
	elseif cmd.action == "defer" and cmd.taskId and type(cmd.dueDay) == "string" then
		local targetId = tostring(cmd.taskId)
		removeAlertFromQueue(targetId)
		Api.deferTask(apiUrl, state.token, targetId, cmd.dueDay, activeId, onMutationDone)
	elseif cmd.action == "delete" and cmd.taskId then
		local targetId = tostring(cmd.taskId)
		removeAlertFromQueue(targetId)
		Api.deleteTask(apiUrl, state.token, targetId, activeId, onMutationDone)
	elseif cmd.action == "quick_add" and type(cmd.text) == "string" then
		local parsed = QuickAdd.parse(cmd.text, state.tags, TimeUtil.getTodayDateString(), getNowMs())
		if not parsed.ok then
			state.lastError = recordError("quick_add", { status = 0, message = parsed.error or "Invalid task input" }, "Invalid task input")
			publishSnapshot(true)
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
watchCommandChannel("layer_cmd_json", "layer")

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
	state.lastSnapshotFingerprint = nil
	state.cachedTodayView = nil
	state.tagsFetchedAtMs = 0
	resetTasksDeltaCache()
	state.snoozedAlerts = {}
	hideIdlePill()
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
	elseif event == "test_pill" then
		handleCommand({ action = "test_idle_pill" }, "ipc")
	elseif event == "test_toast" then
		handleCommand({ action = "test_due_toast" }, "ipc")
	end
end

refreshToken()
noctalia.setUpdateInterval(4000)
pollAll(false)
