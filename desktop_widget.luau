--!nonstrict
-- Passive, read-only [[desktop_widget]] sticky note showing Today's active task
-- and queued task list on the desktop wallpaper, synced continuously in the
-- background from service.luau via noctalia.state("snapshot_json").
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Sources:
--   https://docs.noctalia.dev/development/plugins/declarative-ui (desktopWidget.render, setWantsSecondTicks, ui.*, semantic color roles)
--   https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.state)

local TimeUtil = require("./lib/time_util.luau")
local UiShared = require("./lib/ui_shared.luau")

local CARD_WIDTH = 280
local MAX_VISIBLE_TASKS = 8
local MAX_TASK_TITLE_CHARS = 32
local MAX_ACTIVE_TITLE_CHARS = 38
local MAX_ERROR_CHARS = 90

local snapshot = nil

local function buildHeader(colors, rightText, doneCount, totalCount)
	local pillChildren = {}
	if totalCount and totalCount > 0 then
		table.insert(pillChildren, ui.label({
			key = "header-completion",
			text = tostring(doneCount or 0) .. "/" .. tostring(totalCount),
			fontSize = 11,
			fontWeight = "bold",
			color = colors.onSurface,
		}))
		table.insert(pillChildren, ui.label({
			text = "·",
			fontSize = 11,
			color = colors.onSurfaceMuted,
		}))
	end
	table.insert(pillChildren, ui.label({
		key = "header-status",
		text = rightText,
		fontSize = 11,
		color = colors.onSurfaceMuted,
	}))

	return ui.row({ key = "header", gap = 6, align = "center" }, {
		ui.glyph({ name = "pin", size = 14, color = colors.primary }),
		ui.label({
			text = "Today",
			fontSize = 14,
			fontWeight = "bold",
			color = colors.onSurface,
		}),
		ui.spacer({}),
		ui.row({
			key = "header-status-pill",
			gap = 4,
			paddingH = 7,
			paddingV = 2,
			radius = 10,
			align = "center",
			fill = colors.surfaceHigh,
		}, pillChildren),
	})
end

local function buildActiveCallout(colors, active, deltaMs)
	local cleanTitle = TimeUtil.sanitizeSingleLineText(active.title, 200)
	local displayTitle = TimeUtil.truncateUtf8(cleanTitle, MAX_ACTIVE_TITLE_CHARS, "…")
	local liveElapsedMs = (tonumber(active.elapsedMs) or 0) + deltaMs
	local estMs = math.max(0, tonumber(active.timeEstimate) or 0)
	local isOver = (estMs > 0 and liveElapsedMs > estMs)
	local clockStr = TimeUtil.formatDurationClock(liveElapsedMs)
	if estMs > 0 then
		clockStr = clockStr .. " / " .. TimeUtil.formatCompactDuration(estMs)
	end

	local calloutChildren = {
		ui.row({ gap = 6, align = "center", justify = "space_between" }, {
			ui.row({ gap = 5, align = "center" }, {
				ui.glyph({ name = "player-play", size = 12, color = colors.onPrimaryContainer }),
				ui.label({
					text = "Active",
					fontSize = 11,
					fontWeight = "bold",
					color = colors.onPrimaryContainer,
				}),
			}),
			ui.label({
				key = "active-clock",
				text = clockStr,
				fontSize = 12,
				fontWeight = "bold",
				color = isOver and colors.error or colors.onPrimaryContainer,
			}),
		}),
		ui.label({
			text = displayTitle,
			fontSize = 12,
			fontWeight = "bold",
			color = colors.onPrimaryContainer,
			maxWidth = 232,
			maxLines = 2,
		}),
	}

	if estMs > 0 then
		table.insert(calloutChildren, ui.progress({
			key = "active-progress",
			progress = math.min(1, liveElapsedMs / estMs),
			height = 4,
			radius = 2,
			fill = isOver and colors.error or colors.primary,
			track = colors.surfaceHigh,
		}))
	end

	return ui.column({
		key = "active-callout",
		gap = 5,
		padding = 9,
		radius = 10,
		fill = colors.primaryContainer,
		border = colors.primary,
		borderWidth = 1,
		clip = true,
	}, calloutChildren)
end

local function buildQueuedRow(colors, item, index)
	local idStr = tostring(item.id or index)
	local cleanTitle = TimeUtil.sanitizeSingleLineText(item.title, 200)
	local displayTitle = TimeUtil.truncateUtf8(cleanTitle, MAX_TASK_TITLE_CHARS, "…")
	local estMs = math.max(0, tonumber(item.timeEstimate) or 0)

	local hasRightBadge = (item.isOverdue == true or estMs > 0)
	local rowChildren = {
		ui.glyph({
			name = "circle",
			size = 11,
			color = item.isOverdue and colors.error or colors.onSurfaceMuted,
		}),
		ui.label({
			text = displayTitle,
			fontSize = 12,
			color = colors.onSurface,
			maxWidth = hasRightBadge and 172 or 224,
			maxLines = 1,
		}),
	}

	if item.isOverdue == true then
		table.insert(rowChildren, ui.spacer({}))
		table.insert(
			rowChildren,
			ui.row({
				key = "overdue-pill-" .. idStr,
				paddingH = 5,
				paddingV = 1,
				radius = 6,
				fill = colors.errorContainer,
			}, {
				ui.label({
					key = "overdue-" .. idStr,
					text = "OVERDUE",
					fontSize = 10,
					fontWeight = "bold",
					color = colors.onErrorContainer,
				}),
			})
		)
	elseif estMs > 0 then
		table.insert(rowChildren, ui.spacer({}))
		table.insert(
			rowChildren,
			ui.label({
				key = "est-" .. idStr,
				text = TimeUtil.formatCompactDuration(estMs),
				fontSize = 11,
				color = colors.onSurfaceMuted,
			})
		)
	end

	return ui.row({
		key = "row-" .. idStr,
		gap = 6,
		align = "center",
		minWidth = 0,
		clip = true,
	}, rowChildren)
end

local function selectVisibleQueued(queued, activeId)
	local visible = {}
	local overflow = 0
	for _, item in ipairs(queued) do
		if type(item) == "table" then
			local itemId = item.id ~= nil and tostring(item.id) or ""
			if activeId == nil or itemId ~= activeId then
				if #visible < MAX_VISIBLE_TASKS then
					table.insert(visible, item)
				else
					overflow = overflow + 1
				end
			end
		end
	end
	return visible, overflow
end

local function appendOfflineBody(colors, children)
	table.insert(
		children,
		ui.row({ key = "state-offline", gap = 6, align = "center" }, {
			ui.glyph({ name = "clock-off", size = 13, color = colors.onSurfaceMuted }),
			ui.label({
				text = "Super Productivity offline",
				fontSize = 12,
				color = colors.onSurfaceMuted,
			}),
		})
	)
	local cleanErr = TimeUtil.sanitizeSingleLineText(snapshot.lastError, MAX_ERROR_CHARS)
	if cleanErr ~= "" then
		table.insert(
			children,
			ui.label({
				key = "offline-error",
				text = cleanErr,
				fontSize = 11,
				color = colors.error,
				maxWidth = 248,
				maxLines = 3,
			})
		)
	end
end

local function appendConnectedBody(colors, children, today, deltaMs, doneCount, totalCount)
	if totalCount > 0 then
		table.insert(children, ui.progress({
			key = "day-progress",
			progress = math.min(1, doneCount / totalCount),
			height = 4,
			radius = 2,
			fill = colors.primary,
			track = colors.surfaceHigh,
		}))
	end

	local active = UiShared.isActiveRunning(snapshot) and snapshot.activeTask or nil
	local activeId = active and tostring(active.id) or nil
	if active then
		table.insert(children, buildActiveCallout(colors, active, deltaMs))
	end

	local queued = type(today.queued) == "table" and today.queued or {}
	local visibleQueued, overflow = selectVisibleQueued(queued, activeId)

	if not active and #visibleQueued == 0 then
		table.insert(
			children,
			ui.label({
				key = "state-empty",
				text = "All clear for today",
				fontSize = 12,
				color = colors.onSurfaceMuted,
			})
		)
		return
	end

	for i = 1, #visibleQueued do
		table.insert(children, buildQueuedRow(colors, visibleQueued[i], i))
	end

	local remainingMs = math.max(0, tonumber(today.remainingMs) or 0)
	if overflow > 0 or remainingMs > 0 then
		local footerChildren = {}
		if overflow > 0 then
			table.insert(footerChildren, ui.label({
				key = "overflow-footer",
				text = "+" .. tostring(overflow) .. " more",
				fontSize = 11,
				color = colors.onSurfaceMuted,
			}))
		else
			table.insert(footerChildren, ui.label({
				text = "All queued shown",
				fontSize = 11,
				color = colors.onSurfaceMuted,
			}))
		end
		table.insert(footerChildren, ui.spacer({}))
		if remainingMs > 0 then
			table.insert(footerChildren, ui.label({
				key = "remaining-footer",
				text = TimeUtil.formatCompactDuration(remainingMs) .. " left",
				fontSize = 11,
				color = colors.onSurfaceMuted,
			}))
		end
		table.insert(children, ui.separator({ color = colors.outline }))
		table.insert(children, ui.row({ key = "sticky-footer", gap = 6, align = "center" }, footerChildren))
	end
end

local function renderStickyNote()
	local colors = UiShared.themeColors()
	local statusText = "…"
	local doneCount = 0
	local totalCount = 0
	local body = {}

	if type(snapshot) ~= "table" then
		table.insert(
			body,
			ui.label({
				key = "state-connecting",
				text = "Connecting to Super Productivity…",
				fontSize = 12,
				color = colors.onSurfaceMuted,
			})
		)
	elseif not snapshot.connected then
		statusText = "Offline"
		appendOfflineBody(colors, body)
	else
		local deltaMs = UiShared.computeLiveDeltaMs(snapshot)
		local today = type(snapshot.today) == "table" and snapshot.today or {}
		local liveLoggedMs = (tonumber(today.loggedTotalMs) or 0) + deltaMs
		statusText = TimeUtil.formatCompactDuration(liveLoggedMs)
		local queuedCount = tonumber(today.queuedCount) or (type(today.queued) == "table" and #today.queued or 0)
		doneCount = tonumber(today.doneCount) or (type(today.done) == "table" and #today.done or 0)
		totalCount = queuedCount + doneCount
		appendConnectedBody(colors, body, today, deltaMs, doneCount, totalCount)
	end

	local children = {
		buildHeader(colors, statusText, doneCount, totalCount),
	}
	if totalCount == 0 then
		table.insert(children, ui.separator({ color = colors.outline }))
	end
	for i = 1, #body do
		table.insert(children, body[i])
	end

	desktopWidget.render(ui.column({
		key = "sticky-note-card",
		width = CARD_WIDTH,
		padding = 14,
		gap = 8,
		radius = 14,
		fill = colors.surfaceCard,
		border = colors.outline,
		borderWidth = 1,
		clip = true,
	}, children))
end

local function applySnapshotRaw(raw)
	local decoded = UiShared.decodeSnapshot(raw)
	if decoded ~= nil then
		snapshot = decoded
		desktopWidget.setWantsSecondTicks(UiShared.isActiveRunning(snapshot))
		renderStickyNote()
	end
end

noctalia.state.watch("snapshot_json", applySnapshotRaw)

function update()
	if UiShared.isActiveRunning(snapshot) then
		renderStickyNote()
	end
end

applySnapshotRaw(noctalia.state.get("snapshot_json"))
if type(snapshot) ~= "table" then
	desktopWidget.setWantsSecondTicks(false)
	renderStickyNote()
end
