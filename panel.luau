--!nonstrict
-- Declarative [[panel]] entry for Super Productivity:
--   - Active task banner with live clock & Stop button
--   - Today / Yesterday & Queued / Done view toggles + live telemetry totals
--   - Quick-Add input (#tag, ~30m / 30m / 1.5h, @today / @tomorrow / @YYYY-MM-DD)
--   - Scrollable task list with Start/Stop and Complete/Reopen actions
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Sources:
--   https://docs.noctalia.dev/development/plugins/declarative-ui (panel.render, ui.*, uncontrolled ui.input, key prop)
--   https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.state, noctalia.getColor >= plugin_api 31)

local PanelRows = require("./lib/panel_rows.luau")
local QuickAdd = require("./lib/quick_add.luau")
local TimeUtil = require("./lib/time_util.luau")
local UiShared = require("./lib/ui_shared.luau")

local snapshot = nil
local isOpen = false
local viewedDay = "today"
local statusTab = "queued"
local selectedTagId = nil
local expandedTaskId = nil
local pendingDeleteTaskId = nil
local quickAddDraft = ""
local inputResetRev = 0
local lastQuickAddSuccessSeq = 0
local cmdSeq = os.time() * 1000

local function sendCommand(payload)
	cmdSeq = cmdSeq + 1
	payload.sender = "panel"
	payload.seq = cmdSeq
	local ok, encoded = pcall(noctalia.json.encode, payload)
	if ok and type(encoded) == "string" then
		noctalia.state.set("panel_cmd_json", encoded)
	end
end

local function tagExistsInDay(dayData, tagId)
	if not tagId or type(dayData) ~= "table" or type(dayData.availableTags) ~= "table" then
		return false
	end
	for _, t in ipairs(dayData.availableTags) do
		if tostring(t.id) == tostring(tagId) then
			return true
		end
	end
	return false
end

local function taskMatchesTag(item, tagId)
	if not tagId then
		return true
	end
	if type(item.tagIds) == "table" then
		for _, tid in ipairs(item.tagIds) do
			if tostring(tid) == tostring(tagId) then
				return true
			end
		end
		return false
	end
	if type(item.tags) == "table" then
		for _, t in ipairs(item.tags) do
			if type(t) == "table" and tostring(t.id) == tostring(tagId) then
				return true
			end
		end
	end
	return false
end

local function buildPreviewPill(key, glyphName, text, bgColor, fgColor)
	local pillChildren = {}
	if glyphName then
		table.insert(pillChildren, ui.glyph({ name = glyphName, size = 11, color = fgColor }))
	end
	table.insert(pillChildren, ui.label({ text = text, fontSize = 11, color = fgColor }))
	return ui.row({
		key = key,
		gap = 4,
		paddingH = 6,
		paddingV = 2,
		radius = 10,
		align = "center",
		fill = bgColor,
	}, pillChildren)
end

local function buildQuickAddPreview(colors)
	if TimeUtil.trim(quickAddDraft) == "" then
		return nil
	end
	local todayStr = (type(snapshot) == "table" and type(snapshot.todayDate) == "string" and snapshot.todayDate ~= "")
			and snapshot.todayDate
		or TimeUtil.getTodayDateString()
	local availableTags = (type(snapshot) == "table" and type(snapshot.tags) == "table") and snapshot.tags or {}
	local parsed = QuickAdd.parse(quickAddDraft, availableTags, todayStr)
	if not parsed or not parsed.ok or type(parsed.taskPayload) ~= "table" then
		return nil
	end

	local payload = parsed.taskPayload
	local pills = {}
	if payload.timeEstimate and payload.timeEstimate > 0 then
		table.insert(
			pills,
			buildPreviewPill(
				"preview-est",
				"clock",
				"~" .. TimeUtil.formatCompactDuration(payload.timeEstimate),
				colors.surfaceHigh,
				colors.primary
			)
		)
	end
	if parsed.hasExplicitDate and type(payload.dueDay) == "string" and payload.dueDay ~= "" then
		table.insert(
			pills,
			buildPreviewPill("preview-due", "calendar", "@" .. payload.dueDay, colors.surfaceHigh, colors.onSurface)
		)
	end
	if type(payload.tagIds) == "table" and #payload.tagIds > 0 then
		local titleById = {}
		for _, t in ipairs(availableTags) do
			if type(t) == "table" and t.id then
				titleById[tostring(t.id)] = tostring(t.title or t.id)
			end
		end
		for idx, tid in ipairs(payload.tagIds) do
			if idx <= 4 then
				local title = titleById[tostring(tid)] or tostring(tid)
				table.insert(
					pills,
					buildPreviewPill(
						"preview-tag-" .. tostring(tid),
						"tag",
						"#" .. title,
						colors.primaryContainer,
						colors.onPrimaryContainer
					)
				)
			end
		end
	end

	if #pills == 0 then
		return nil
	end
	return ui.row({ key = "quick-add-preview", gap = 6, align = "center" }, pills)
end

local renderPanel

function onRefreshClicked()
	sendCommand({ action = "refresh" })
end

function onStopTrackingClicked()
	sendCommand({ action = "stop" })
end

function onSelectToday()
	viewedDay = "today"
	expandedTaskId = nil
	pendingDeleteTaskId = nil
	renderPanel()
end

function onSelectYesterday()
	viewedDay = "yesterday"
	expandedTaskId = nil
	pendingDeleteTaskId = nil
	renderPanel()
end

function onSelectQueued()
	statusTab = "queued"
	renderPanel()
end

function onSelectDone()
	statusTab = "done"
	renderPanel()
end

function onQuickAddChanged(text)
	quickAddDraft = tostring(text or "")
	renderPanel()
end

function onQuickAddSubmit()
	local trimmed = TimeUtil.trim(quickAddDraft)
	if trimmed == "" then
		return
	end
	sendCommand({ action = "quick_add", text = trimmed })
end

local function handleToggleExpand(taskId)
	if expandedTaskId == taskId then
		expandedTaskId = nil
	else
		expandedTaskId = taskId
	end
	pendingDeleteTaskId = nil
	renderPanel()
end

local function handleDeferTask(taskId, tomorrowStr)
	pendingDeleteTaskId = nil
	expandedTaskId = nil
	sendCommand({ action = "defer", taskId = taskId, dueDay = tomorrowStr })
	renderPanel()
end

local function handleDeleteClick(taskId)
	if pendingDeleteTaskId == taskId then
		pendingDeleteTaskId = nil
		expandedTaskId = nil
		sendCommand({ action = "delete", taskId = taskId })
	else
		pendingDeleteTaskId = taskId
		renderPanel()
	end
end

renderPanel = function()
	if not isOpen then
		return
	end
	local colors = UiShared.themeColors()

	if type(snapshot) ~= "table" or not snapshot.connected then
		local errMsg = "Waiting for Super Productivity local REST API…"
		if type(snapshot) == "table" then
			local cleanErr = TimeUtil.sanitizeSingleLineText(snapshot.lastError, 180)
			if cleanErr ~= "" then
				errMsg = cleanErr
			end
		end
		panel.render(ui.column({ gap = 12, padding = 16 }, {
			ui.row({ justify = "space_between", align = "center" }, {
				ui.label({ text = "Super Productivity", fontWeight = "bold", fontSize = 16 }),
				ui.button({ text = "Retry", variant = "primary", onClick = "onRefreshClicked" }),
			}),
			ui.label({ text = errMsg, color = colors.error }),
		}))
		return
	end

	local liveDeltaMs = UiShared.computeLiveDeltaMs(snapshot)
	local dayData = (viewedDay == "yesterday") and (snapshot.yesterday or {}) or (snapshot.today or {})
	if selectedTagId ~= nil and not tagExistsInDay(dayData, selectedTagId) then
		selectedTagId = nil
	end
	local queuedList = (type(dayData.queued) == "table") and dayData.queued or {}
	local doneList = (type(dayData.done) == "table") and dayData.done or {}
	local rawVisibleList = (statusTab == "done") and doneList or queuedList
	local visibleList = {}
	for _, item in ipairs(rawVisibleList) do
		if taskMatchesTag(item, selectedTagId) then
			table.insert(visibleList, item)
		end
	end

	local children = {}

	-- Header row
	table.insert(children, ui.row({ justify = "space_between", align = "center", gap = 8 }, {
		ui.row({ gap = 6, align = "center" }, {
			ui.glyph({ name = "checklist", size = 16, color = colors.primary }),
			ui.label({ text = "Super Productivity", fontWeight = "bold", fontSize = 15, color = colors.onSurface }),
		}),
		ui.row({ gap = 4, align = "center" }, {
			ui.button({
				text = "Today",
				controlSize = "sm",
				variant = (viewedDay == "today") and "primary" or "ghost",
				onClick = "onSelectToday",
			}),
			ui.button({
				text = "Yesterday",
				controlSize = "sm",
				variant = (viewedDay == "yesterday") and "primary" or "ghost",
				onClick = "onSelectYesterday",
			}),
			ui.button({
				glyph = "refresh",
				controlSize = "sm",
				variant = "ghost",
				tooltip = "Refresh",
				onClick = "onRefreshClicked",
			}),
		}),
	}))

	-- Active focus banner
	if type(snapshot.activeTask) == "table" and snapshot.activeTask.id then
		local liveElapsedMs = (tonumber(snapshot.activeTask.elapsedMs) or 0) + liveDeltaMs
		local activeEstMs = tonumber(snapshot.activeTask.timeEstimate) or 0
		local clockStr = TimeUtil.formatDurationClock(liveElapsedMs)
		local timeMeta = "TRACKING · " .. clockStr
		if activeEstMs > 0 then
			timeMeta = timeMeta .. " / " .. TimeUtil.formatCompactDuration(activeEstMs)
		end

		local focusBody = {
			ui.row({ gap = 8, align = "center", justify = "space_between" }, {
				ui.column({ gap = 2, flexGrow = 1 }, {
					ui.row({ gap = 5, align = "center" }, {
						ui.glyph({ name = "player-play", size = 12, color = colors.primary }),
						ui.label({
							text = timeMeta,
							fontSize = 11,
							fontWeight = "bold",
							color = colors.primary,
						}),
					}),
					ui.label({
						text = TimeUtil.sanitizeSingleLineText(snapshot.activeTask.title, 300),
						fontWeight = "bold",
						color = colors.onPrimaryContainer,
					}),
				}),
				ui.button({
					glyph = "player-stop",
					text = "Stop",
					controlSize = "sm",
					variant = "primary",
					onClick = "onStopTrackingClicked",
				}),
			}),
		}

		if activeEstMs > 0 then
			local focusRatio = math.min(1, liveElapsedMs / activeEstMs)
			local focusOver = liveElapsedMs > activeEstMs
			table.insert(focusBody, ui.progress({
				key = "focus-progress",
				progress = focusRatio,
				height = 4,
				radius = 2,
				fill = focusOver and colors.error or colors.primary,
				track = colors.surfaceHigh,
			}))
		end

		table.insert(children, ui.column({
			key = "active-focus-banner",
			gap = 6,
			paddingH = 10,
			paddingV = 8,
			radius = 8,
			fill = colors.primaryContainer,
			border = colors.primary,
			borderWidth = 1,
		}, focusBody))
	end

	-- Error strip
	local cleanLastError = TimeUtil.sanitizeSingleLineText(snapshot.lastError, 180)
	if cleanLastError ~= "" then
		table.insert(children, ui.row({
			key = "error-strip",
			gap = 6,
			paddingH = 8,
			paddingV = 5,
			radius = 6,
			align = "center",
			fill = colors.errorContainer,
		}, {
			ui.label({ text = cleanLastError, color = colors.error, fontSize = 12, flexGrow = 1 }),
		}))
	end

	-- Quick-Add + live parsed preview chips
	if viewedDay == "today" then
		table.insert(children, ui.row({ gap = 6, align = "center" }, {
			ui.input({
				key = "quick-add-" .. tostring(inputResetRev),
				placeholder = "+ Add task (#tag ~30m @tomorrow)",
				value = quickAddDraft,
				flexGrow = 1,
				onChange = "onQuickAddChanged",
				onSubmit = "onQuickAddSubmit",
			}),
			ui.button({
				glyph = "plus",
				text = "Add",
				controlSize = "sm",
				variant = "primary",
				onClick = "onQuickAddSubmit",
			}),
		}))
		local previewNode = buildQuickAddPreview(colors)
		if previewNode ~= nil then
			table.insert(children, previewNode)
		end
	end

	-- Totals & Queued/Done status strip
	local loggedTotalMs = tonumber(dayData.loggedTotalMs) or 0
	local remainingMs = tonumber(dayData.remainingMs) or 0
	if viewedDay == "today" and liveDeltaMs > 0 then
		loggedTotalMs = loggedTotalMs + liveDeltaMs
		for _, item in ipairs(queuedList) do
			if item.isActive == true then
				local baseRem = math.max(0, (tonumber(item.timeEstimate) or 0) - (tonumber(item.timeSpent) or 0))
				local consumed = math.min(baseRem, liveDeltaMs)
				remainingMs = math.max(0, remainingMs - consumed)
				break
			end
		end
	end
	local loggedStr = TimeUtil.formatCompactDuration(loggedTotalMs)
	local remStr = TimeUtil.formatCompactDuration(remainingMs)

	table.insert(children, ui.row({ justify = "space_between", align = "center", gap = 8 }, {
		ui.row({ gap = 4, align = "center" }, {
			ui.button({
				text = "Queued (" .. tostring(#queuedList) .. ")",
				controlSize = "sm",
				variant = (statusTab == "queued") and "primary" or "ghost",
				onClick = "onSelectQueued",
			}),
			ui.button({
				text = "Done (" .. tostring(#doneList) .. ")",
				controlSize = "sm",
				variant = (statusTab == "done") and "primary" or "ghost",
				onClick = "onSelectDone",
			}),
		}),
		ui.label({
			text = "Logged " .. loggedStr .. " · Left " .. remStr,
			fontSize = 11,
			color = colors.onSurfaceMuted,
		}),
	}))

	-- Tag filter bar
	local availableTags = (type(dayData.availableTags) == "table") and dayData.availableTags or {}
	if #availableTags > 0 then
		local filterBtns = {
			ui.button({
				key = "tag-filter-all",
				text = "All",
				controlSize = "sm",
				variant = (selectedTagId == nil) and "primary" or "ghost",
				onClick = function()
					selectedTagId = nil
					renderPanel()
				end,
			}),
		}
		for idx, tag in ipairs(availableTags) do
			if idx <= 6 then
				local tid = tostring(tag.id)
				local isSelected = (selectedTagId ~= nil and tostring(selectedTagId) == tid)
				table.insert(filterBtns, ui.button({
					key = "tag-filter-" .. tid,
					text = "#" .. tostring(tag.title or tid),
					controlSize = "sm",
					variant = isSelected and "primary" or "outline",
					onClick = function()
						if isSelected then
							selectedTagId = nil
						else
							selectedTagId = tid
						end
						renderPanel()
					end,
				}))
			end
		end
		table.insert(children, ui.row({ key = "tag-filter-bar", gap = 4, align = "center" }, filterBtns))
	end

	table.insert(children, ui.separator({ thickness = 1, color = colors.outline }))

	local rowNodes = {}
	if #visibleList == 0 then
		table.insert(rowNodes, ui.label({
			key = "empty-state",
			text = selectedTagId and "No matching tasks for this tag."
				or ((statusTab == "done") and "No completed tasks." or "No queued tasks."),
			color = colors.onSurfaceMuted,
		}))
	else
		local todayStr = (type(snapshot.todayDate) == "string" and snapshot.todayDate ~= "") and snapshot.todayDate
			or TimeUtil.getTodayDateString()
		local tomorrowStr = TimeUtil.nextLocalDateString(todayStr)
		local rowDelta = (viewedDay == "today") and liveDeltaMs or 0
		local rowCtx = {
			expandedTaskId = expandedTaskId,
			pendingDeleteTaskId = pendingDeleteTaskId,
			sendCommand = sendCommand,
			onToggleExpand = handleToggleExpand,
			onDefer = handleDeferTask,
			onDeleteClick = handleDeleteClick,
		}
		for _, item in ipairs(visibleList) do
			table.insert(rowNodes, PanelRows.buildTaskRow(item, rowDelta, colors, tomorrowStr, rowCtx))
		end
	end

	table.insert(children, ui.scroll({ gap = 6, flexGrow = 1 }, rowNodes))

	panel.render(ui.column({ gap = 8, padding = 12 }, children))
end

local function applySnapshotRaw(raw)
	local decoded = UiShared.decodeSnapshot(raw)
	if decoded ~= nil then
		snapshot = decoded
		local successSeq = tonumber(decoded.quickAddSuccessSeq) or 0
		if successSeq > lastQuickAddSuccessSeq then
			lastQuickAddSuccessSeq = successSeq
			if quickAddDraft ~= "" then
				quickAddDraft = ""
				inputResetRev = inputResetRev + 1
			end
		end
		if isOpen then
			panel.setWantsSecondTicks(UiShared.isActiveRunning(snapshot))
			renderPanel()
		end
		return true
	end
	return false
end

noctalia.state.watch("snapshot_json", applySnapshotRaw)

function onOpen(_context)
	isOpen = true
	if not applySnapshotRaw(noctalia.state.get("snapshot_json")) then
		panel.setWantsSecondTicks(UiShared.isActiveRunning(snapshot))
		renderPanel()
	end
end

function onClose()
	isOpen = false
	pendingDeleteTaskId = nil
	panel.setWantsSecondTicks(false)
end

function update()
	if isOpen and UiShared.isActiveRunning(snapshot) then
		renderPanel()
	end
end
