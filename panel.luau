--!nonstrict
-- Declarative [[panel]] entry for Super Productivity:
--   - Segmented Today / Yesterday header + Diagnostics & Refresh controls
--   - Expandable Focus Hero card (direct Done/Stop + in-place drawer) or idle Day Pace summary
--   - Unified Quick-Add composer (#tag, ~30m / 1h30m, @today / @tomorrow / @YYYY-MM-DD / @HH:MM / @+15m)
--   - Segmented Queued / Done controls, Sort toggle, Tag filter bar, and scrollable v2 task cards
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Sources:
--   https://docs.noctalia.dev/development/plugins/declarative-ui (panel.render, ui.*, semantic color roles, uncontrolled ui.input, key prop)
--   https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.state)

local ErrorLog = require("./lib/error_log.luau")
local PanelDiagnostics = require("./lib/panel_diagnostics.luau")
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
local showErrorLog = false
local copyFeedbackText = nil
local copyFeedbackUntil = 0
local quickAddDraft = ""
local inputResetRev = 0
local lastQuickAddSuccessSeq = 0
local cmdSeq = os.time() * 1000

local SORT_MODES = { "default", "overdue", "shortest", "longest", "alpha" }
local SORT_LABELS = {
	default = "Default",
	overdue = "Overdue",
	shortest = "Shortest",
	longest = "Longest",
	alpha = "A–Z",
}

local function getCurrentSortMode()
	local raw = (type(snapshot) == "table" and type(snapshot.sortMode) == "string") and snapshot.sortMode or "default"
	return SORT_LABELS[raw] and raw or "default"
end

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

local function findActiveDayItem(activeTask)
	local activeId = tostring(activeTask.id)
	local todayQueued = (type(snapshot) == "table" and type(snapshot.today) == "table" and type(snapshot.today.queued) == "table")
		and snapshot.today.queued or {}
	for _, item in ipairs(todayQueued) do
		if type(item) == "table" and tostring(item.id) == activeId then
			return item
		end
	end
	return {
		id = activeId,
		title = activeTask.title,
		isDone = false,
		isActive = true,
		timeSpent = tonumber(activeTask.elapsedMs) or 0,
		timeEstimate = tonumber(activeTask.timeEstimate) or 0,
		subtasks = {},
		subtaskTotal = 0,
		subtaskDone = 0,
	}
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

local function getNowMs()
	if type(noctalia) == "table" and type(noctalia.nowMs) == "function" then
		local ok, val = pcall(noctalia.nowMs)
		if ok and type(val) == "number" and val > 0 and val == val then
			return val
		end
	end
	return os.time() * 1000
end

local function buildQuickAddPreview(colors)
	if TimeUtil.trim(quickAddDraft) == "" then
		return nil
	end
	local todayStr = (type(snapshot) == "table" and type(snapshot.todayDate) == "string" and snapshot.todayDate ~= "")
			and snapshot.todayDate
		or TimeUtil.getTodayDateString()
	local availableTags = (type(snapshot) == "table" and type(snapshot.tags) == "table") and snapshot.tags or {}
	local parsed = QuickAdd.parse(quickAddDraft, availableTags, todayStr, getNowMs())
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
	if parsed.hasExplicitTime and type(payload.dueWithTime) == "number" and payload.dueWithTime > 0 then
		local timeStr = os.date("%H:%M", math.floor(payload.dueWithTime / 1000))
		table.insert(
			pills,
			buildPreviewPill(
				"preview-time",
				"bell",
				"@" .. timeStr,
				colors.primaryContainer,
				colors.onPrimaryContainer
			)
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
	return ui.row({ key = "quick-add-preview", gap = 6, align = "center", clip = true }, pills)
end

local renderPanel

local function buildQuickAddSuggestions(colors)
	local suggestions = QuickAdd.getSuggestions(quickAddDraft, getNowMs())
	if type(suggestions) ~= "table" or #suggestions == 0 then
		return nil
	end
	local rows = {}
	for idx, item in ipairs(suggestions) do
		if idx <= 5 then
			local token = item.token
			table.insert(rows, ui.button({
				key = "qa-suggest-" .. tostring(idx),
				glyph = (item.kind == "estimate") and "clock" or "bell",
				text = token .. " · " .. tostring(item.label or ""),
				controlSize = "sm",
				variant = "ghost",
				onClick = function()
					quickAddDraft = QuickAdd.applySuggestion(quickAddDraft, token)
					inputResetRev = inputResetRev + 1
					renderPanel()
				end,
			}))
		end
	end
	if #rows == 0 then
		return nil
	end
	return ui.column({
		key = "quick-add-suggestions",
		gap = 2,
		padding = 4,
		radius = 8,
		fill = colors.surfaceCard,
		border = colors.outline,
		borderWidth = 1,
	}, rows)
end

local function buildFocusHero(activeTask, liveDeltaMs, colors, tomorrowStr, rowCtx)
	local activeId = tostring(activeTask.id)
	local activeItem = findActiveDayItem(activeTask)
	local liveElapsedMs = (tonumber(activeTask.elapsedMs) or 0) + liveDeltaMs
	local activeEstMs = tonumber(activeTask.timeEstimate) or 0
	local isOver = activeEstMs > 0 and liveElapsedMs > activeEstMs
	local clockStr = TimeUtil.formatDurationClock(liveElapsedMs)
	local clockMeta = clockStr
	if activeEstMs > 0 then
		clockMeta = clockMeta .. " / " .. TimeUtil.formatCompactDuration(activeEstMs)
	end

	local isHeroExpanded = (expandedTaskId == activeId)
	local subTotal = tonumber(activeItem.subtaskTotal) or 0
	local subDone = tonumber(activeItem.subtaskDone) or 0

	local metaRowChildren = {
		ui.row({
			key = "focus-badge",
			gap = 4,
			paddingH = 7,
			paddingV = 2,
			radius = 10,
			align = "center",
			fill = colors.primary,
		}, {
			ui.glyph({ name = "player-play", size = 11, color = colors.onPrimary }),
			ui.label({ text = "Focus", fontSize = 11, fontWeight = "bold", color = colors.onPrimary }),
		}),
		ui.label({
			key = "focus-clock",
			text = clockMeta,
			fontSize = 13,
			fontWeight = "bold",
			color = isOver and colors.error or colors.onPrimaryContainer,
		}),
	}
	if subTotal > 0 then
		table.insert(metaRowChildren, ui.row({
			key = "focus-subcount",
			paddingH = 6,
			paddingV = 2,
			radius = 6,
			fill = colors.surfaceHigh,
		}, {
			ui.label({
				text = tostring(subDone) .. "/" .. tostring(subTotal) .. " sub",
				fontSize = 11,
				color = colors.onSurface,
			}),
		}))
	end

	local focusBody = {
		ui.row({ gap = 8, align = "center", justify = "space_between", clip = true }, {
			ui.column({
				key = "focus-hero-toggle",
				gap = 4,
				flexGrow = 1,
				minWidth = 0,
				clip = true,
				onClick = function()
					rowCtx.onToggleExpand(activeId)
				end,
			}, {
				ui.row({ gap = 6, align = "center", clip = true }, metaRowChildren),
				ui.row({ gap = 5, align = "center", clip = true }, {
					ui.glyph({
						name = isHeroExpanded and "chevron-down" or "chevron-right",
						size = 13,
						color = colors.primary,
					}),
					ui.label({
						text = TimeUtil.sanitizeSingleLineText(activeTask.title, 300),
						fontWeight = "bold",
						color = colors.onPrimaryContainer,
						flexGrow = 1,
						maxWidth = 285,
						maxLines = 2,
					}),
				}),
			}),
			ui.row({ gap = 4, align = "center" }, {
				ui.button({
					key = "focus-done",
					glyph = "check",
					controlSize = "sm",
					variant = "outline",
					tooltip = "Complete active task",
					onClick = function()
						sendCommand({ action = "set_done", taskId = activeId, isDone = true })
					end,
				}),
				ui.button({
					key = "focus-stop",
					glyph = "player-stop",
					text = "Stop",
					controlSize = "sm",
					variant = "primary",
					onClick = "onStopTrackingClicked",
				}),
			}),
		}),
	}

	if activeEstMs > 0 then
		local focusRatio = math.min(1, liveElapsedMs / activeEstMs)
		table.insert(focusBody, ui.progress({
			key = "focus-progress",
			progress = focusRatio,
			height = 5,
			radius = 3,
			fill = isOver and colors.error or colors.primary,
			track = colors.surfaceHigh,
		}))
	end

	if isHeroExpanded then
		table.insert(focusBody, PanelRows.buildTaskDrawer(activeItem, colors, tomorrowStr, rowCtx))
	end

	return ui.column({
		key = "active-focus-banner",
		gap = 8,
		paddingH = 12,
		paddingV = 10,
		radius = 12,
		fill = colors.primaryContainer,
		border = colors.primary,
		borderWidth = 1,
		clip = true,
	}, focusBody)
end

local function buildDayPaceCard(dayData, loggedStr, remStr, colors)
	local queuedList = (type(dayData.queued) == "table") and dayData.queued or {}
	local doneList = (type(dayData.done) == "table") and dayData.done or {}
	local totalTasks = #queuedList + #doneList
	local ratio = (totalTasks > 0) and (#doneList / totalTasks) or 0
	local heading = (viewedDay == "yesterday") and "Yesterday Summary" or "Today's Pace"

	return ui.column({
		key = "day-pace-card",
		gap = 6,
		paddingH = 12,
		paddingV = 9,
		radius = 10,
		fill = colors.surfaceCard,
	}, {
		ui.row({ justify = "space_between", align = "center", gap = 8 }, {
			ui.label({
				text = heading,
				fontSize = 12,
				fontWeight = "bold",
				color = colors.onSurface,
			}),
			ui.label({
				key = "day-pace-meta",
				text = tostring(#doneList) .. "/" .. tostring(totalTasks) .. " done · " .. loggedStr .. " logged · " .. remStr .. " left",
				fontSize = 11,
				color = colors.onSurfaceMuted,
			}),
		}),
		ui.progress({
			key = "day-pace-progress",
			progress = ratio,
			height = 5,
			radius = 3,
			fill = colors.primary,
			track = colors.surfaceHigh,
		}),
	})
end

local function getErrorLogList()
	if type(snapshot) == "table" and type(snapshot.errorLog) == "table" then
		return snapshot.errorLog
	end
	return {}
end

local function hasActiveCopyFeedback()
	return copyFeedbackUntil > os.time()
end

local function wantsSecondTicks()
	return UiShared.isActiveRunning(snapshot) or hasActiveCopyFeedback()
end

local function getCopyButtonText()
	if copyFeedbackText ~= nil and hasActiveCopyFeedback() then
		return copyFeedbackText
	end
	return "Copy"
end

function onRefreshClicked()
	sendCommand({ action = "refresh" })
end

function onToggleErrorLog()
	showErrorLog = not showErrorLog
	renderPanel()
end

function onCloseErrorLog()
	showErrorLog = false
	renderPanel()
end

function onClearErrorLogClicked()
	sendCommand({ action = "clear_error_log" })
end

function onTestConnectionClicked()
	local diag = (type(snapshot) == "table" and type(snapshot.diagnostics) == "table") and snapshot.diagnostics or nil
	if PanelDiagnostics.isProbeRunning(diag) then
		return
	end
	sendCommand({ action = "test_connection" })
end

function onTestIdlePillClicked()
	sendCommand({ action = "test_idle_pill" })
end

function onTestDueToastClicked()
	sendCommand({ action = "test_due_toast" })
end

function onCopyErrorLogClicked()
	local entries = getErrorLogList()
	local formatted = ErrorLog.formatForClipboard(entries, {
		connected = (type(snapshot) == "table" and snapshot.connected == true),
		lastError = (type(snapshot) == "table" and snapshot.lastError) or "",
		diagnostics = (type(snapshot) == "table" and snapshot.diagnostics) or nil,
	})
	local copied = false
	if type(noctalia.copyToClipboard) == "function" then
		local ok, res = pcall(noctalia.copyToClipboard, formatted, "text/plain")
		copied = ok and (res == true)
	end
	copyFeedbackText = copied and "Copied" or "Copy failed"
	copyFeedbackUntil = os.time() + 2
	if isOpen then
		panel.setWantsSecondTicks(wantsSecondTicks())
		renderPanel()
	end
end

function onStopTrackingClicked()
	sendCommand({ action = "stop" })
end

function onCycleSortMode()
	local current = getCurrentSortMode()
	local nextIdx = 1
	for i, mode in ipairs(SORT_MODES) do
		if mode == current then
			nextIdx = (i % #SORT_MODES) + 1
			break
		end
	end
	sendCommand({ action = "set_sort", mode = SORT_MODES[nextIdx] })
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
	local errorLog = getErrorLogList()

	if type(snapshot) ~= "table" or not snapshot.connected then
		local errMsg = "Waiting for Super Productivity local REST API…"
		if type(snapshot) == "table" then
			local cleanErr = TimeUtil.sanitizeSingleLineText(snapshot.lastError, 180)
			if cleanErr ~= "" then
				errMsg = cleanErr
			end
		end
		local diag = (type(snapshot) == "table" and type(snapshot.diagnostics) == "table") and snapshot.diagnostics or nil
		local probeRunning = PanelDiagnostics.isProbeRunning(diag)
		local offlineActions = {
			ui.button({
				key = "offline-test-connection",
				glyph = "plug",
				text = probeRunning and "Testing…" or "Test",
				controlSize = "sm",
				variant = "ghost",
				tooltip = "Test Super Productivity connection",
				onClick = "onTestConnectionClicked",
			}),
			ui.button({
				key = "offline-copy-error",
				glyph = "copy",
				text = getCopyButtonText(),
				controlSize = "sm",
				variant = "ghost",
				tooltip = "Copy diagnostics & error log",
				onClick = "onCopyErrorLogClicked",
			}),
		}
		if #errorLog > 0 then
			table.insert(offlineActions, ui.button({
				key = "offline-toggle-log",
				glyph = "alert-triangle",
				text = "Log (" .. tostring(#errorLog) .. ")",
				controlSize = "sm",
				variant = showErrorLog and "primary" or "ghost",
				tooltip = "Toggle error log",
				onClick = "onToggleErrorLog",
			}))
		end
		table.insert(offlineActions, ui.button({ text = "Retry", controlSize = "sm", variant = "primary", onClick = "onRefreshClicked" }))

		local offlineChildren = {
			ui.row({ justify = "space_between", align = "center", gap = 8 }, {
				ui.label({ text = "Super Productivity", fontWeight = "bold", fontSize = 16, color = colors.onSurface }),
				ui.row({ gap = 4, align = "center" }, offlineActions),
			}),
			ui.row({
				key = "offline-error-banner",
				gap = 8,
				paddingH = 10,
				paddingV = 8,
				radius = 10,
				align = "center",
				fill = colors.errorContainer,
				border = colors.error,
				borderWidth = 1,
				clip = true,
			}, {
				ui.glyph({ name = "clock-off", size = 15, color = colors.onErrorContainer }),
				ui.label({
					text = errMsg,
					color = colors.onErrorContainer,
					fontSize = 12,
					flexGrow = 1,
					maxWidth = 400,
					maxLines = 3,
				}),
			}),
		}
		if showErrorLog and #errorLog > 0 then
			table.insert(offlineChildren, PanelDiagnostics.buildErrorLogView(snapshot, errorLog, colors, getCopyButtonText()))
		elseif diag ~= nil and diag.probe ~= nil then
			local probeNode = PanelDiagnostics.buildProbeCard(diag.probe, colors)
			if probeNode ~= nil then
				table.insert(offlineChildren, probeNode)
			end
		end
		panel.render(ui.column({ gap = 12, padding = 16, flexGrow = 1, minHeight = 0, clip = true }, offlineChildren))
		return
	end

	local liveDeltaMs = UiShared.computeLiveDeltaMs(snapshot)
	local dayData = (viewedDay == "yesterday") and (snapshot.yesterday or {}) or (snapshot.today or {})
	if selectedTagId ~= nil and not tagExistsInDay(dayData, selectedTagId) then
		selectedTagId = nil
	end
	local queuedList = (type(dayData.queued) == "table") and dayData.queued or {}
	local doneList = (type(dayData.done) == "table") and dayData.done or {}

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

	local todayStr = (type(snapshot.todayDate) == "string" and snapshot.todayDate ~= "") and snapshot.todayDate
		or TimeUtil.getTodayDateString()
	local tomorrowStr = TimeUtil.nextLocalDateString(todayStr)
	local rowCtx = {
		expandedTaskId = expandedTaskId,
		pendingDeleteTaskId = pendingDeleteTaskId,
		sendCommand = sendCommand,
		onToggleExpand = handleToggleExpand,
		onDefer = handleDeferTask,
		onDeleteClick = handleDeleteClick,
	}

	local activeRunning = UiShared.isActiveRunning(snapshot)
	local activeIdStr = activeRunning and tostring(snapshot.activeTask.id) or nil
	local rawVisibleList = (statusTab == "done") and doneList or queuedList
	local visibleList = {}
	for _, item in ipairs(rawVisibleList) do
		local isDedupedActive = (
			viewedDay == "today"
			and statusTab == "queued"
			and activeIdStr ~= nil
			and tostring(item.id) == activeIdStr
		)
		if not isDedupedActive and taskMatchesTag(item, selectedTagId) then
			table.insert(visibleList, item)
		end
	end

	local children = {}
	local subtitleStr = ((type(dayData.targetDate) == "string" and dayData.targetDate ~= "") and dayData.targetDate or todayStr)
		.. " · " .. loggedStr .. " logged"

	-- Header row with brand badge + segmented Today/Yesterday control
	table.insert(children, ui.row({ justify = "space_between", align = "center", gap = 8 }, {
		ui.row({ gap = 8, align = "center" }, {
			ui.row({
				key = "brand-icon-badge",
				padding = 6,
				radius = 8,
				align = "center",
				fill = colors.primaryContainer,
			}, {
				ui.glyph({ name = "checklist", size = 15, color = colors.primary }),
			}),
			ui.column({ gap = 1 }, {
				ui.label({ text = "Super Productivity", fontWeight = "bold", fontSize = 14, color = colors.onSurface }),
				ui.label({ text = subtitleStr, fontSize = 11, color = colors.onSurfaceMuted }),
			}),
		}),
		ui.row({ gap = 4, align = "center" }, {
			ui.row({
				key = "day-segmented",
				gap = 2,
				padding = 2,
				radius = 10,
				align = "center",
				fill = colors.surfaceHigh,
			}, {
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
			}),
			ui.button({
				key = "toggle-error-log",
				glyph = (#errorLog > 0) and "alert-triangle" or "file-text",
				text = (#errorLog > 0) and tostring(#errorLog) or nil,
				controlSize = "sm",
				variant = showErrorLog and "primary" or "ghost",
				tooltip = "Error Log",
				onClick = "onToggleErrorLog",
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

	-- Expandable Focus Hero or Day Pace Summary
	if activeRunning then
		table.insert(children, buildFocusHero(snapshot.activeTask, liveDeltaMs, colors, tomorrowStr, rowCtx))
	else
		table.insert(children, buildDayPaceCard(dayData, loggedStr, remStr, colors))
	end

	-- Error strip
	local cleanLastError = TimeUtil.sanitizeSingleLineText(snapshot.lastError, 180)
	if cleanLastError ~= "" then
		table.insert(children, ui.row({
			key = "error-strip",
			gap = 6,
			paddingH = 8,
			paddingV = 5,
			radius = 8,
			align = "center",
			fill = colors.errorContainer,
			clip = true,
		}, {
			ui.label({
				text = cleanLastError,
				color = colors.onErrorContainer,
				fontSize = 12,
				flexGrow = 1,
				maxWidth = 340,
				maxLines = 2,
			}),
			ui.button({
				key = "error-strip-copy",
				glyph = "copy",
				text = getCopyButtonText(),
				controlSize = "sm",
				variant = "ghost",
				tooltip = "Copy error log",
				onClick = "onCopyErrorLogClicked",
			}),
		}))
	end

	if showErrorLog then
		table.insert(children, PanelDiagnostics.buildErrorLogView(snapshot, errorLog, colors, getCopyButtonText()))
		panel.render(ui.column({ gap = 8, padding = 12, flexGrow = 1, minHeight = 0, clip = true }, children))
		return
	end

	-- Unified Quick-Add composer + live suggestions & preview chips
	if viewedDay == "today" then
		table.insert(children, ui.row({
			key = "quick-add-composer",
			gap = 6,
			paddingH = 8,
			paddingV = 4,
			radius = 10,
			align = "center",
			fill = colors.surfaceHigh,
			border = colors.outline,
			borderWidth = 1,
		}, {
			ui.glyph({ name = "plus", size = 14, color = colors.primary }),
			ui.input({
				key = "quick-add-" .. tostring(inputResetRev),
				placeholder = "Quick add task… (#tag ~30m @tomorrow @15:00)",
				value = quickAddDraft,
				flexGrow = 1,
				onChange = "onQuickAddChanged",
				onSubmit = "onQuickAddSubmit",
			}),
			ui.button({
				text = "Add",
				controlSize = "sm",
				variant = "primary",
				onClick = "onQuickAddSubmit",
			}),
		}))
		local suggestionsNode = buildQuickAddSuggestions(colors)
		if suggestionsNode ~= nil then
			table.insert(children, suggestionsNode)
		end
		local previewNode = buildQuickAddPreview(colors)
		if previewNode ~= nil then
			table.insert(children, previewNode)
		end
	end

	-- Segmented Queued/Done control + Left readout & Sort toggle
	local sortMode = getCurrentSortMode()
	table.insert(children, ui.row({ justify = "space_between", align = "center", gap = 8 }, {
		ui.row({
			key = "status-segmented",
			gap = 2,
			padding = 2,
			radius = 10,
			align = "center",
			fill = colors.surfaceHigh,
		}, {
			ui.button({
				text = "Queued · " .. tostring(#queuedList),
				controlSize = "sm",
				variant = (statusTab == "queued") and "primary" or "ghost",
				onClick = "onSelectQueued",
			}),
			ui.button({
				text = "Done · " .. tostring(#doneList),
				controlSize = "sm",
				variant = (statusTab == "done") and "primary" or "ghost",
				onClick = "onSelectDone",
			}),
		}),
		ui.row({ gap = 6, align = "center" }, {
			ui.label({
				text = "Left " .. remStr,
				fontSize = 11,
				color = colors.onSurfaceMuted,
			}),
			ui.button({
				key = "sort-mode-toggle",
				glyph = "arrows-sort",
				text = SORT_LABELS[sortMode],
				controlSize = "sm",
				variant = (sortMode ~= "default") and "primary" or "outline",
				tooltip = "Sort tasks (" .. SORT_LABELS[sortMode] .. ")",
				onClick = "onCycleSortMode",
			}),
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
				local cleanTag = TimeUtil.truncateUtf8(
					TimeUtil.sanitizeSingleLineText(tag.title or tid, 60),
					16,
					"…"
				)
				table.insert(filterBtns, ui.button({
					key = "tag-filter-" .. tid,
					text = "#" .. cleanTag,
					controlSize = "sm",
					variant = isSelected and "primary" or "ghost",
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
		table.insert(children, ui.row({ key = "tag-filter-bar", gap = 4, align = "center", clip = true }, filterBtns))
	end

	local rowNodes = {}
	if #visibleList == 0 then
		local emptyMsg = "No queued tasks."
		if selectedTagId then
			emptyMsg = "No matching tasks for this tag."
		elseif statusTab == "done" then
			emptyMsg = "No completed tasks."
		elseif viewedDay == "today" and activeRunning then
			emptyMsg = "All other queued tasks completed — nice focus!"
		end
		table.insert(rowNodes, ui.label({
			key = "empty-state",
			text = emptyMsg,
			color = colors.onSurfaceMuted,
		}))
	else
		local rowDelta = (viewedDay == "today") and liveDeltaMs or 0
		for _, item in ipairs(visibleList) do
			table.insert(rowNodes, PanelRows.buildTaskRow(item, rowDelta, colors, tomorrowStr, rowCtx))
		end
	end

	table.insert(children, ui.scroll({ gap = 6, flexGrow = 1, minHeight = 0 }, rowNodes))

	panel.render(ui.column({ gap = 10, padding = 12, flexGrow = 1, minHeight = 0, clip = true }, children))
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
			panel.setWantsSecondTicks(wantsSecondTicks())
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
		panel.setWantsSecondTicks(wantsSecondTicks())
		renderPanel()
	end
end

function onClose()
	isOpen = false
	pendingDeleteTaskId = nil
	copyFeedbackText = nil
	copyFeedbackUntil = 0
	panel.setWantsSecondTicks(false)
end

function update()
	if not isOpen then
		return
	end
	local feedbackExpired = (copyFeedbackUntil > 0 and os.time() >= copyFeedbackUntil)
	if feedbackExpired then
		copyFeedbackText = nil
		copyFeedbackUntil = 0
		panel.setWantsSecondTicks(wantsSecondTicks())
		renderPanel()
		return
	end
	if UiShared.isActiveRunning(snapshot) then
		renderPanel()
	end
end
