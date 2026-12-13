--!nonstrict
-- Task row and reusable expandable drawer (subtasks, defer, two-click delete) UI builders for panel.luau.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.

local TimeUtil = require("./time_util.luau")

local M = {}

local MAX_TAG_CHIP_CHARS = 12
local MAX_VISIBLE_TAG_CHIPS = 3
local SUBTASK_TITLE_MAX_WIDTH = 240
local TASK_TITLE_BASE_MAX_WIDTH = 316
local TRACK_BTN_RESERVE = 38
local TIME_READOUT_RESERVE = 96

local function buildSubtaskRow(sub, colors, sendCommand)
	local subId = tostring(sub.id)
	local subActive = sub.isActive == true
	local subDone = sub.isDone == true
	local btns = {}
	if not subDone then
		table.insert(btns, ui.button({
			key = "sub-track-" .. subId,
			glyph = subActive and "player-stop" or "player-play",
			controlSize = "sm",
			variant = subActive and "primary" or "ghost",
			tooltip = subActive and "Stop" or "Start",
			onClick = function()
				if subActive then
					sendCommand({ action = "stop" })
				else
					sendCommand({ action = "start", taskId = subId })
				end
			end,
		}))
	end
	table.insert(btns, ui.button({
		key = "sub-done-" .. subId,
		glyph = subDone and "rotate-clockwise" or "check",
		controlSize = "sm",
		variant = "ghost",
		tooltip = subDone and "Reopen" or "Done",
		onClick = function()
			sendCommand({ action = "set_done", taskId = subId, isDone = not subDone })
		end,
	}))

	return ui.row({
		key = "subtask-" .. subId,
		gap = 6,
		paddingH = 8,
		paddingV = 4,
		radius = 6,
		align = "center",
		justify = "space_between",
		fill = colors.surfaceHigh,
		minWidth = 0,
		clip = true,
	}, {
		ui.row({ gap = 6, align = "center", flexGrow = 1, minWidth = 0, clip = true }, {
			ui.glyph({
				name = subDone and "circle-check" or "circle",
				size = 13,
				color = subDone and colors.primary or colors.onSurfaceMuted,
			}),
			ui.label({
				text = TimeUtil.sanitizeSingleLineText(sub.title, 200),
				fontSize = 12,
				fontWeight = subActive and "bold" or "normal",
				color = subActive and colors.primary or (subDone and colors.onSurfaceMuted or colors.onSurface),
				maxWidth = SUBTASK_TITLE_MAX_WIDTH,
				maxLines = 2,
			}),
		}),
		ui.row({ gap = 2, align = "center" }, btns),
	})
end

local function buildBadgePill(key, glyphName, text, bgColor, fgColor, textKey)
	local children = {}
	if glyphName then
		table.insert(children, ui.glyph({ name = glyphName, size = 11, color = fgColor }))
	end
	table.insert(children, ui.label({
		key = textKey,
		text = text,
		fontSize = 11,
		fontWeight = glyphName and "normal" or "bold",
		color = fgColor,
	}))
	return ui.row({
		key = key,
		gap = 4,
		paddingH = 6,
		paddingV = 2,
		radius = 6,
		align = "center",
		fill = bgColor,
	}, children)
end

function M.buildTaskDrawer(item, colors, tomorrowStr, rowCtx)
	local taskId = tostring(item.id)
	local isDone = item.isDone == true
	local sendCommand = rowCtx.sendCommand
	local drawerChildren = {
		ui.separator({ thickness = 1, color = colors.outline }),
	}
	if type(item.subtasks) == "table" and #item.subtasks > 0 then
		for _, sub in ipairs(item.subtasks) do
			table.insert(drawerChildren, buildSubtaskRow(sub, colors, sendCommand))
		end
	end

	local isArmedDelete = (rowCtx.pendingDeleteTaskId == taskId)
	local drawerActionLeft = {}
	if not isDone then
		table.insert(drawerActionLeft, ui.button({
			key = "defer-" .. taskId,
			glyph = "calendar-plus",
			text = "Defer → Tomorrow",
			controlSize = "sm",
			variant = "outline",
			onClick = function()
				rowCtx.onDefer(taskId, tomorrowStr)
			end,
		}))
	end
	table.insert(drawerChildren, ui.row({ gap = 6, align = "center", justify = "space_between" }, {
		ui.row({ gap = 4, align = "center" }, drawerActionLeft),
		ui.button({
			key = "delete-" .. taskId,
			glyph = "trash",
			text = isArmedDelete and "Confirm delete?" or "Delete",
			controlSize = "sm",
			variant = isArmedDelete and "destructive" or "ghost",
			onClick = function()
				rowCtx.onDeleteClick(taskId)
			end,
		}),
	}))

	return ui.column({ key = "drawer-" .. taskId, gap = 6 }, drawerChildren)
end

function M.buildTaskRow(item, liveDeltaMs, colors, tomorrowStr, rowCtx)
	local taskId = tostring(item.id)
	local isActive = item.isActive == true
	local isDone = item.isDone == true
	local isExpanded = (rowCtx.expandedTaskId == taskId)
	local sendCommand = rowCtx.sendCommand
	local spentMs = (tonumber(item.timeSpent) or 0) + (isActive and liveDeltaMs or 0)
	local estMs = tonumber(item.timeEstimate) or 0
	local isOver = (estMs > 0 and spentMs > estMs) or (item.isOverEstimate == true)
	local progressRatio = (estMs > 0) and math.min(1, spentMs / estMs) or (tonumber(item.progress) or 0)

	local timeReadout = ""
	if spentMs > 0 and estMs > 0 then
		timeReadout = TimeUtil.formatCompactDuration(spentMs) .. " / " .. TimeUtil.formatCompactDuration(estMs)
	elseif spentMs > 0 then
		timeReadout = TimeUtil.formatCompactDuration(spentMs)
	elseif estMs > 0 then
		timeReadout = "~" .. TimeUtil.formatCompactDuration(estMs)
	end

	local badgeNodes = {}
	if item.isOverdue then
		table.insert(
			badgeNodes,
			buildBadgePill("overdue-pill-" .. taskId, nil, "Overdue", colors.errorContainer, colors.onErrorContainer, "overdue-" .. taskId)
		)
	end

	local dueMs = tonumber(item.dueWithTime)
	if dueMs and dueMs > 0 and dueMs == dueMs and dueMs < math.huge then
		local timeStr = os.date("%H:%M", math.floor(dueMs / 1000))
		table.insert(
			badgeNodes,
			buildBadgePill("scheduled-pill-" .. taskId, "bell", "@" .. tostring(timeStr), colors.primaryContainer, colors.onPrimaryContainer)
		)
	end

	local subTotal = tonumber(item.subtaskTotal) or 0
	local subDone = tonumber(item.subtaskDone) or 0
	if subTotal > 0 then
		table.insert(
			badgeNodes,
			buildBadgePill(
				"subcount-pill-" .. taskId,
				nil,
				tostring(subDone) .. "/" .. tostring(subTotal) .. " sub",
				colors.surfaceHigh,
				colors.onSurfaceMuted,
				"subcount-" .. taskId
			)
		)
	end

	if type(item.tags) == "table" then
		for idx, tag in ipairs(item.tags) do
			if idx <= MAX_VISIBLE_TAG_CHIPS and type(tag) == "table" and tag.id then
				local tid = tostring(tag.id)
				local cleanTag = TimeUtil.truncateUtf8(
					TimeUtil.sanitizeSingleLineText(tag.title or tid, 60),
					MAX_TAG_CHIP_CHARS,
					"…"
				)
				table.insert(
					badgeNodes,
					buildBadgePill(
						"tag-chip-" .. taskId .. "-" .. tid,
						nil,
						"#" .. cleanTag,
						colors.surfaceHigh,
						colors.onSurfaceMuted
					)
				)
			end
		end
	end

	local titleMaxWidth = TASK_TITLE_BASE_MAX_WIDTH
	if not isDone then
		titleMaxWidth = titleMaxWidth - TRACK_BTN_RESERVE
	end
	if timeReadout ~= "" then
		titleMaxWidth = titleMaxWidth - TIME_READOUT_RESERVE
	end

	local titleColChildren = {
		ui.label({
			text = TimeUtil.sanitizeSingleLineText(item.title, 300),
			fontWeight = isActive and "bold" or "normal",
			color = isActive and colors.primary or (isDone and colors.onSurfaceMuted or colors.onSurface),
			maxWidth = titleMaxWidth,
			maxLines = 2,
		}),
	}
	if #badgeNodes > 0 then
		table.insert(titleColChildren, ui.row({ gap = 4, align = "center", minWidth = 0, clip = true }, badgeNodes))
	end

	local leftCluster = {
		ui.button({
			key = "done-" .. taskId,
			glyph = isDone and "circle-check" or "circle",
			controlSize = "sm",
			variant = "ghost",
			tooltip = isDone and "Reopen" or "Done",
			onClick = function()
				sendCommand({ action = "set_done", taskId = taskId, isDone = not isDone })
			end,
		}),
		ui.row({
			key = "row-toggle-" .. taskId,
			gap = 4,
			align = "center",
			flexGrow = 1,
			minWidth = 0,
			clip = true,
			onClick = function()
				rowCtx.onToggleExpand(taskId)
			end,
		}, {
			ui.column({ gap = 3, flexGrow = 1, minWidth = 0, clip = true }, titleColChildren),
		}),
	}

	local actionButtons = {}
	if timeReadout ~= "" then
		table.insert(actionButtons, ui.label({
			text = timeReadout,
			fontSize = 11,
			color = isOver and colors.error or colors.onSurfaceMuted,
		}))
	end
	if not isDone then
		table.insert(actionButtons, ui.button({
			key = "track-" .. taskId,
			glyph = isActive and "player-stop" or "player-play",
			controlSize = "sm",
			variant = isActive and "primary" or "ghost",
			tooltip = isActive and "Stop" or "Start",
			onClick = function()
				if isActive then
					sendCommand({ action = "stop" })
				else
					sendCommand({ action = "start", taskId = taskId })
				end
			end,
		}))
	end

	local cardChildren = {
		ui.row({ gap = 6, align = "center", justify = "space_between", minWidth = 0, clip = true }, {
			ui.row({ gap = 6, align = "center", flexGrow = 1, minWidth = 0, clip = true }, leftCluster),
			ui.row({ gap = 4, align = "center" }, actionButtons),
		}),
	}

	if estMs > 0 then
		table.insert(cardChildren, ui.progress({
			key = "progress-" .. taskId,
			progress = progressRatio,
			height = 3,
			radius = 2,
			fill = isOver and colors.error or colors.primary,
			track = colors.surfaceHigh,
		}))
	end

	if isExpanded then
		table.insert(cardChildren, M.buildTaskDrawer(item, colors, tomorrowStr, rowCtx))
	end

	local cardProps = {
		key = "task-" .. taskId,
		gap = 6,
		paddingH = 10,
		paddingV = 8,
		radius = 10,
		fill = isActive and colors.primaryContainer or colors.surfaceCard,
		minWidth = 0,
		clip = true,
	}
	if isActive or isExpanded or item.isOverdue == true then
		cardProps.border = (isActive or isExpanded) and colors.primary or colors.error
		cardProps.borderWidth = 1
	else
		cardProps.borderWidth = 0
	end

	return ui.column(cardProps, cardChildren)
end

return M
