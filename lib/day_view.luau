--!nonstrict
-- Client-side Today/Yesterday partitioning and telemetry totals from GET /tasks?includeDone=true.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Mirrors contents/ui/DayView.js invariants (ADR 0001).
-- Source (relative require >= plugin_api 22): https://docs.noctalia.dev/development/plugins/entry-scripts

local TimeUtil = require("./time_util.luau")

local M = {}

local MAX_TITLE_CHARS = 300

M.SORT_MODES = { "default", "overdue", "shortest", "longest", "alpha" }

local VALID_SORT_MODES = {
	default = true,
	overdue = true,
	shortest = true,
	longest = true,
	alpha = true,
}

function M.normalizeSortMode(mode)
	if type(mode) == "string" and VALID_SORT_MODES[mode] then
		return mode
	end
	return "default"
end

local function compareQueued(a, b, sortMode)
	if a.isActive ~= b.isActive then
		return a.isActive
	end
	if sortMode == "overdue" then
		if a.isOverdue ~= b.isOverdue then
			return a.isOverdue == true
		end
	elseif sortMode == "shortest" or sortMode == "longest" then
		local aEst = tonumber(a.timeEstimate) or 0
		local bEst = tonumber(b.timeEstimate) or 0
		local aHas = aEst > 0
		local bHas = bEst > 0
		if aHas ~= bHas then
			return aHas
		end
		if aHas and aEst ~= bEst then
			if sortMode == "shortest" then
				return aEst < bEst
			end
			return aEst > bEst
		end
	elseif sortMode == "alpha" then
		local aTitle = tostring(a.title or ""):lower()
		local bTitle = tostring(b.title or ""):lower()
		if aTitle ~= bTitle then
			return aTitle < bTitle
		end
	end
	return a._order < b._order
end

local function dayEpochBoundsMs(dateStr)
	local y, m, d = dateStr:match("^(%d%d%d%d)%-(%d%d)%-(%d%d)$")
	if not y then
		return nil, nil
	end
	local yi, mi, di = tonumber(y), tonumber(m), tonumber(d)
	local startSec = os.time({ year = yi, month = mi, day = di, hour = 0, min = 0, sec = 0 })
	if not startSec then
		return nil, nil
	end
	local nextStr = TimeUtil.nextLocalDateString(dateStr)
	local ny, nm, nd = nextStr:match("^(%d%d%d%d)%-(%d%d)%-(%d%d)$")
	local endSec = ny and os.time({ year = tonumber(ny), month = tonumber(nm), day = tonumber(nd), hour = 0, min = 0, sec = 0 }) or (startSec + 86400)
	return startSec * 1000, endSec * 1000
end

local function isEpochInRange(rawValue, startMs, endMs)
	if not startMs or not endMs or type(rawValue) == "boolean" or rawValue == nil then
		return false
	end
	local num = tonumber(rawValue)
	if not num or num <= 0 or num ~= num then
		return false
	end
	return num >= startMs and num < endMs
end

local function isEpochBefore(rawValue, boundMs)
	if not boundMs or type(rawValue) == "boolean" or rawValue == nil then
		return false
	end
	local num = tonumber(rawValue)
	if not num or num <= 0 or num ~= num then
		return false
	end
	return num < boundMs
end

local function taskDueDate(task)
	if type(task) ~= "table" then
		return ""
	end
	if type(task.dueDay) == "string" and task.dueDay ~= "" then
		return task.dueDay
	end
	return TimeUtil.epochMsToLocalDate(task.dueWithTime)
end

local function isDoneOnDay(task, dateStr, startMs, endMs)
	if type(task) ~= "table" or not task.isDone or dateStr == "" then
		return false
	end
	if type(task.doneOn) == "string" then
		return task.doneOn == dateStr
	end
	if startMs and endMs then
		return isEpochInRange(task.doneOn, startMs, endMs)
	end
	return TimeUtil.epochMsToLocalDate(task.doneOn) == dateStr
end

local function timeSpentOnDayMs(task, dateStr)
	if type(task) ~= "table" or dateStr == "" then
		return 0, false
	end
	local byDay = task.timeSpentOnDay
	if type(byDay) ~= "table" then
		return 0, false
	end
	local val = tonumber(byDay[dateStr])
	if not val or val <= 0 then
		return 0, true
	end
	return val, true
end

local function isInboxProject(projectId)
	if not projectId or projectId == "" then
		return true
	end
	return TimeUtil.trim(tostring(projectId)):upper() == "INBOX_PROJECT"
end

local function hasTodayTag(task)
	if type(task) ~= "table" or type(task.tagIds) ~= "table" then
		return false
	end
	for _, tagId in ipairs(task.tagIds) do
		if tostring(tagId):upper() == "TODAY" then
			return true
		end
	end
	return false
end

function M.isTaskOverdue(task, todayDateStr, todayStartMs)
	if type(task) ~= "table" or task.isDone or todayDateStr == "" then
		return false
	end
	if type(task.dueDay) == "string" and task.dueDay ~= "" then
		return task.dueDay < todayDateStr
	end
	if todayStartMs then
		return isEpochBefore(task.dueWithTime, todayStartMs)
	end
	local due = taskDueDate(task)
	return due ~= "" and due < todayDateStr
end

function M.isFutureScheduled(task, nowMs)
	if type(task) ~= "table" then
		return false
	end
	local dueMs = tonumber(task.dueWithTime)
	if not dueMs or dueMs <= 0 or dueMs ~= dueMs or dueMs >= math.huge then
		return false
	end
	local now = tonumber(nowMs)
	if not now or now <= 0 or now ~= now or now >= math.huge then
		return false
	end
	return dueMs > now
end

function M.findNextActionableTask(queued, nowMs)
	if type(queued) ~= "table" then
		return nil
	end
	for _, task in ipairs(queued) do
		if type(task) == "table" and not M.isFutureScheduled(task, nowMs) then
			return task
		end
	end
	return nil
end

local function isTaskForToday(task, activeTaskId, todayDateStr, todayStartMs, todayEndMs)
	if type(task) ~= "table" or not task.id then
		return false
	end
	if activeTaskId and activeTaskId ~= "" and tostring(task.id) == tostring(activeTaskId) then
		return true
	end
	if isDoneOnDay(task, todayDateStr, todayStartMs, todayEndMs) then
		return true
	end
	if type(task.dueDay) == "string" and task.dueDay ~= "" then
		return task.dueDay == todayDateStr or ((not task.isDone) and task.dueDay < todayDateStr)
	end
	if task.dueWithTime ~= nil and todayStartMs and todayEndMs then
		if isEpochInRange(task.dueWithTime, todayStartMs, todayEndMs) then
			return true
		end
		if (not task.isDone) and isEpochBefore(task.dueWithTime, todayStartMs) then
			return true
		end
		return false
	end
	if hasTodayTag(task) then
		return true
	end
	if isInboxProject(task.projectId) and not task.parentId and not task.isDone then
		return true
	end
	return false
end

local function isTaskForYesterday(task, yesterdayDateStr, yestStartMs, yestEndMs)
	if type(task) ~= "table" or not task.id or yesterdayDateStr == "" then
		return false
	end
	if isDoneOnDay(task, yesterdayDateStr, yestStartMs, yestEndMs) then
		return true
	end
	local spentYest = timeSpentOnDayMs(task, yesterdayDateStr)
	if spentYest > 0 then
		return true
	end
	if type(task.dueDay) == "string" and task.dueDay == yesterdayDateStr then
		return true
	end
	if yestStartMs and yestEndMs then
		return isEpochInRange(task.dueWithTime, yestStartMs, yestEndMs)
	end
	return TimeUtil.epochMsToLocalDate(task.dueWithTime) == yesterdayDateStr
end

-- Deduplicate subtasks whose parent exists anywhere in allTasks, while preserving
-- an actively tracked subtask and preventing duplicate task IDs.
local function dedupTasks(matched, allTaskIds, activeTaskId)
	local seenIds = {}
	local out = {}
	for _, task in ipairs(matched) do
		local idStr = tostring(task.id)
		if not seenIds[idStr] then
			local parentId = task.parentId
			local isActiveSubtask = (activeTaskId ~= nil and activeTaskId ~= "" and idStr == tostring(activeTaskId))
			local hideAsSubtask = (parentId ~= nil and parentId ~= "" and allTaskIds[tostring(parentId)] == true and not isActiveSubtask)
			if not hideAsSubtask then
				seenIds[idStr] = true
				table.insert(out, task)
			end
		end
	end
	return out, seenIds
end

function M.computeActiveElapsedMs(task, nowMs)
	if type(task) ~= "table" then
		return 0
	end
	local baseSpent = math.max(0, tonumber(task.timeSpent) or 0)
	local startedAt = tonumber(task.startedAt) or tonumber(task.trackingStartedAt) or 0
	local now = nowMs or (os.time() * 1000)
	if startedAt > 0 and now > startedAt then
		return baseSpent + (now - startedAt)
	end
	return baseSpent
end

local function buildDayFromIndex(dayKey, targetDate, targetStartMs, matched, index, activeTaskId, activeTaskElapsedMs, today, sortMode)
	local allTaskIds = index.allTaskIds
	local taskById = index.taskById
	local childrenByParent = index.childrenByParent
	local tagTitleById = index.tagTitleById
	local function resolveTaskSubtasks(parentTask, parentIdStr, includeList)
		local out = {}
		local seen = {}
		local totalCount = 0
		local doneCount = 0

		local function pushSub(sub)
			if type(sub) ~= "table" or not sub.id then
				return
			end
			local sid = tostring(sub.id)
			if seen[sid] then
				return
			end
			seen[sid] = true
			totalCount = totalCount + 1
			local subDone = sub.isDone == true
			if subDone then
				doneCount = doneCount + 1
			end
			if not includeList then
				return
			end
			local subActive = (activeTaskId ~= nil and activeTaskId ~= "" and sid == tostring(activeTaskId))
			local subBase = math.max(0, tonumber(sub.timeSpent) or 0)
			local subSpent = subActive and math.max(subBase, tonumber(activeTaskElapsedMs) or subBase) or subBase
			table.insert(out, {
				id = sid,
				title = TimeUtil.sanitizeSingleLineText(sub.title, MAX_TITLE_CHARS),
				isDone = subDone,
				isActive = subActive,
				timeSpent = subSpent,
				timeEstimate = math.max(0, tonumber(sub.timeEstimate) or 0),
			})
		end

		if type(parentTask.subTaskIds) == "table" then
			for _, rawSid in ipairs(parentTask.subTaskIds) do
				local sub = taskById[tostring(rawSid)]
				if sub then
					pushSub(sub)
				end
			end
		end
		local byParent = childrenByParent[parentIdStr]
		if byParent then
			for _, sub in ipairs(byParent) do
				pushSub(sub)
			end
		end
		return out, totalCount, doneCount
	end

	local deduped, dedupedIds = dedupTasks(matched, allTaskIds, activeTaskId)
	local queued = {}
	local done = {}
	local loggedTotalMs = 0
	local remainingMs = 0
	local tagCounts = {}
	local tagOrder = {}

	for idx, task in ipairs(deduped) do
		local idStr = tostring(task.id)
		local isActive = (activeTaskId ~= nil and activeTaskId ~= "" and idStr == tostring(activeTaskId))
		local baseTotalSpent = math.max(0, tonumber(task.timeSpent) or 0)
		local spentMs = baseTotalSpent
		if isActive then
			spentMs = math.max(baseTotalSpent, tonumber(activeTaskElapsedMs) or baseTotalSpent)
		end
		local estMs = math.max(0, tonumber(task.timeEstimate) or 0)
		local progress = (estMs > 0) and math.min(1, spentMs / estMs) or 0
		local isOverEstimate = (estMs > 0) and (spentMs > estMs)

		local hasParentInView = (task.parentId ~= nil and task.parentId ~= "" and dedupedIds[tostring(task.parentId)] == true)
		if hasParentInView then
			if dayKey == "today" and isActive then
				loggedTotalMs = loggedTotalMs + math.max(0, spentMs - baseTotalSpent)
			end
		else
			local dayLogged, hasMap = timeSpentOnDayMs(task, targetDate)
			if dayKey == "today" then
				if not hasMap then
					dayLogged = spentMs
				elseif isActive then
					dayLogged = dayLogged + math.max(0, spentMs - baseTotalSpent)
				end
			end
			loggedTotalMs = loggedTotalMs + dayLogged
		end

		local taskTags = {}
		local taskTagIds = {}
		local seenTaskTag = {}
		if type(task.tagIds) == "table" then
			for _, rawTid in ipairs(task.tagIds) do
				local tid = tostring(rawTid)
				if tid ~= "" and tid:upper() ~= "TODAY" and not seenTaskTag[tid] then
					seenTaskTag[tid] = true
					table.insert(taskTagIds, tid)
					local tTitle = tagTitleById[tid] or tid
					if #taskTags < 4 then
						table.insert(taskTags, { id = tid, title = tTitle })
					end
					if not tagCounts[tid] then
						tagCounts[tid] = { id = tid, title = tTitle, count = 0 }
						table.insert(tagOrder, tagCounts[tid])
					end
					tagCounts[tid].count = tagCounts[tid].count + 1
				end
			end
		end

		local isDone = task.isDone == true
		local subtasks, subtaskTotal, subtaskDone = resolveTaskSubtasks(task, idStr, not isDone)
		local dueWithTime = tonumber(task.dueWithTime)
		if not dueWithTime or dueWithTime <= 0 or dueWithTime ~= dueWithTime or dueWithTime >= math.huge then
			dueWithTime = nil
		end

		local item = {
			id = idStr,
			title = TimeUtil.sanitizeSingleLineText(task.title, MAX_TITLE_CHARS),
			isDone = isDone,
			isActive = isActive,
			isOverdue = (dayKey == "today") and M.isTaskOverdue(task, today, targetStartMs) or false,
			dueDay = (type(task.dueDay) == "string" and task.dueDay ~= "") and task.dueDay or "",
			dueWithTime = dueWithTime,
			timeSpent = spentMs,
			timeEstimate = estMs,
			progress = progress,
			isOverEstimate = isOverEstimate,
			tags = taskTags,
			tagIds = taskTagIds,
			subtasks = isDone and {} or subtasks,
			subtaskTotal = subtaskTotal,
			subtaskDone = subtaskDone,
		}

		if item.isDone then
			table.insert(done, item)
		else
			item._order = idx
			table.insert(queued, item)
			if not hasParentInView and estMs > spentMs then
				remainingMs = remainingMs + (estMs - spentMs)
			end
		end
	end

	local effectiveSortMode = M.normalizeSortMode(sortMode)
	table.sort(queued, function(a, b)
		return compareQueued(a, b, effectiveSortMode)
	end)
	for _, item in ipairs(queued) do
		item._order = nil
	end

	table.sort(tagOrder, function(a, b)
		if a.count ~= b.count then
			return a.count > b.count
		end
		return a.title:lower() < b.title:lower()
	end)

	return {
		viewedDay = dayKey,
		targetDate = targetDate,
		queued = queued,
		done = done,
		queuedCount = #queued,
		doneCount = #done,
		loggedTotalMs = loggedTotalMs,
		remainingMs = remainingMs,
		availableTags = tagOrder,
	}
end

function M.buildTodayAndYesterday(allTasks, activeTaskId, activeTaskElapsedMs, todayDateStr, allTags, sortMode)
	local today = TimeUtil.isValidIsoDateString(todayDateStr) and todayDateStr or TimeUtil.getTodayDateString()
	local yesterday = TimeUtil.previousLocalDateString(today)
	local todayStartMs, todayEndMs = dayEpochBoundsMs(today)
	local yestStartMs, yestEndMs = dayEpochBoundsMs(yesterday)

	local tagTitleById = {}
	for _, tag in ipairs(allTags or {}) do
		if type(tag) == "table" and tag.id then
			local tid = tostring(tag.id)
			if tid:upper() ~= "TODAY" then
				local title = TimeUtil.sanitizeSingleLineText(tag.title or tid, 40)
				if title ~= "" then
					tagTitleById[tid] = title
				end
			end
		end
	end

	local allTaskIds = {}
	local taskById = {}
	local childrenByParent = {}
	local matchedToday = {}
	local matchedYesterday = {}

	for _, task in ipairs(allTasks or {}) do
		if type(task) == "table" and task.id then
			local idStr = tostring(task.id)
			allTaskIds[idStr] = true
			taskById[idStr] = task
			if task.parentId ~= nil and task.parentId ~= "" then
				local pid = tostring(task.parentId)
				local bucket = childrenByParent[pid]
				if not bucket then
					bucket = {}
					childrenByParent[pid] = bucket
				end
				table.insert(bucket, task)
			end
			if isTaskForToday(task, activeTaskId, today, todayStartMs, todayEndMs) then
				table.insert(matchedToday, task)
			end
			if isTaskForYesterday(task, yesterday, yestStartMs, yestEndMs) then
				table.insert(matchedYesterday, task)
			end
		end
	end

	local index = {
		allTaskIds = allTaskIds,
		taskById = taskById,
		childrenByParent = childrenByParent,
		tagTitleById = tagTitleById,
	}

	local todayView = buildDayFromIndex(
		"today",
		today,
		todayStartMs,
		matchedToday,
		index,
		activeTaskId,
		activeTaskElapsedMs,
		today,
		sortMode
	)
	local yesterdayView = buildDayFromIndex(
		"yesterday",
		yesterday,
		yestStartMs,
		matchedYesterday,
		index,
		activeTaskId,
		activeTaskElapsedMs,
		today,
		sortMode
	)
	return todayView, yesterdayView
end

function M.buildDaySnapshot(allTasks, activeTaskId, activeTaskElapsedMs, viewedDay, todayDateStr, allTags, sortMode)
	local todayView, yesterdayView = M.buildTodayAndYesterday(allTasks, activeTaskId, activeTaskElapsedMs, todayDateStr, allTags, sortMode)
	if viewedDay == "yesterday" then
		return yesterdayView
	end
	return todayView
end

return M
