--!nonstrict
-- Task row and expandable drawer (subtasks, defer, two-click delete) UI builders for panel.luau.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.

local TimeUtil = require("./time_util.luau")

local M = {}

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
		paddingH = 6,
		paddingV = 3,
		radius = 4,
		align = "center",
		justify = "space_between",
		fill = colors.surfaceHigh,
	}, {
		ui.row({ gap = 5, align = "center", flexGrow = 1 }, {
			ui.glyph({
				name = subDone and "circle-check" or "circle",
				size = 12,
				color = subDone and colors.primary or colors.onSurfaceMuted,
			}),
			ui.label({
				text = TimeUtil.sanitizeSingleLineText(sub.title, 200),
				fontSize = 12,
				fontWeight = subActive and "bold" or "normal",
				color = subActive and colors.primary or (subDone and colors.onSurfaceMuted or colors.onSurface),
			}),
		}),
		ui.row({ gap = 2, align = "center" }, btns),
	})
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
		table.insert(badgeNodes, ui.label({
			key = "overdue-" .. taskId,
			text = "OVERDUE",
			fontSize = 10,
			fontWeight = "bold",
			color = colors.error,
		}))
	end
	local subTotal = tonumber(item.subtaskTotal) or 0
	local subDone = tonumber(item.subtaskDone) or 0
	if subTotal > 0 then
		table.insert(badgeNodes, ui.label({
			key = "subcount-" .. taskId,
			text = tostring(subDone) .. "/" .. tostring(subTotal) .. " sub",
			fontSize = 10,
			color = colors.onSurfaceMuted,
		}))
	end
	if type(item.tags) == "table" then
		for idx, tag in ipairs(item.tags) do
			if idx <= 4 and type(tag) == "table" and tag.id then
				local tid = tostring(tag.id)
				table.insert(badgeNodes, ui.row({
					key = "tag-chip-" .. taskId .. "-" .. tid,
					paddingH = 5,
					paddingV = 1,
					radius = 8,
					fill = colors.surfaceHigh,
				}, {
					ui.label({
						text = "#" .. tostring(tag.title or tid),
						fontSize = 10,
						color = colors.onSurfaceMuted,
					}),
				}))
			end
		end
	end

	local titleColChildren = {
		ui.label({
			text = TimeUtil.sanitizeSingleLineText(item.title, 300),
			fontWeight = isActive and "bold" or "normal",
			color = isActive and colors.primary or (isDone and colors.onSurfaceMuted or colors.onSurface),
		}),
	}
	if #badgeNodes > 0 then
		table.insert(titleColChildren, ui.row({ gap = 4, align = "center" }, badgeNodes))
	end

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
	table.insert(actionButtons, ui.button({
		key = "done-" .. taskId,
		glyph = isDone and "rotate-clockwise" or "check",
		controlSize = "sm",
		variant = "ghost",
		tooltip = isDone and "Reopen" or "Done",
		onClick = function()
			sendCommand({ action = "set_done", taskId = taskId, isDone = not isDone })
		end,
	}))

	local cardChildren = {
		ui.row({ gap = 6, align = "center", justify = "space_between" }, {
			ui.row({
				key = "row-toggle-" .. taskId,
				gap = 6,
				align = "center",
				flexGrow = 1,
				onClick = function()
					rowCtx.onToggleExpand(taskId)
				end,
			}, {
				ui.glyph({
					name = isExpanded and "chevron-down" or "chevron-right",
					size = 13,
					color = colors.onSurfaceMuted,
				}),
				ui.column({ gap = 2, flexGrow = 1 }, titleColChildren),
			}),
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

		table.insert(cardChildren, ui.column({ key = "drawer-" .. taskId, gap = 6 }, drawerChildren))
	end

	return ui.column({
		key = "task-" .. taskId,
		gap = 5,
		paddingH = 8,
		paddingV = 6,
		radius = 6,
		fill = isActive and colors.primaryContainer or colors.surfaceCard,
		border = isActive and colors.primary or colors.outline,
		borderWidth = 1,
	}, cardChildren)
end

return M
