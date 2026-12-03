--!nonstrict
-- Passive, read-only [[desktop_widget]] sticky note showing Today's active task
-- and queued task list on the desktop wallpaper, synced continuously in the
-- background from service.luau via noctalia.state("snapshot_json").
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Sources:
--   https://docs.noctalia.dev/development/plugins/declarative-ui (desktopWidget.render, setWantsSecondTicks, ui.*)
--   https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.state, noctalia.getColor >= plugin_api 31)

local TimeUtil = require("./lib/time_util.luau")

local CARD_WIDTH = 280
local MAX_VISIBLE_TASKS = 8
local MAX_TASK_TITLE_CHARS = 34
local MAX_ACTIVE_TITLE_CHARS = 28
local MAX_ERROR_CHARS = 90
local MAX_SNAPSHOT_BYTES = 524288 -- 512 KB safety cap on untrusted snapshot_json payloads

local snapshot = nil

local function themeColors()
	local primary = noctalia.getColor("primary")
	local surface = noctalia.getColor("surface")
	local onSurface = noctalia.getColor("on_surface")
	local errorCol = noctalia.getColor("error")
	return {
		primary = primary,
		primaryContainer = noctalia.getColor("primary_container") or surface,
		onPrimaryContainer = noctalia.getColor("on_primary_container") or onSurface,
		surfaceCard = noctalia.getColor("surface_container") or surface,
		outline = noctalia.getColor("outline_variant") or onSurface,
		onSurface = onSurface,
		onSurfaceMuted = noctalia.getColor("on_surface_variant") or onSurface,
		error = errorCol,
	}
end

local function isActiveRunning()
	return type(snapshot) == "table"
		and snapshot.connected == true
		and type(snapshot.activeTask) == "table"
		and snapshot.activeTask.id ~= nil
end

local function computeLiveDeltaMs()
	if not isActiveRunning() then
		return 0
	end
	local nowMs = os.time() * 1000
	local polledAt = tonumber(snapshot.polledAtMs) or nowMs
	return math.max(0, nowMs - polledAt)
end

local function buildHeader(colors, rightText)
	return ui.row({ key = "header", gap = 6, align = "center" }, {
		ui.glyph({ name = "pin", size = 14, color = colors.primary }),
		ui.label({
			text = "Today",
			fontSize = 14,
			fontWeight = "bold",
			color = colors.onSurface,
		}),
		ui.spacer({}),
		ui.label({
			key = "header-status",
			text = rightText,
			fontSize = 11,
			color = colors.onSurfaceMuted,
		}),
	})
end

local function buildActiveCallout(colors, active, deltaMs)
	local cleanTitle = TimeUtil.sanitizeSingleLineText(active.title, 200)
	local displayTitle = TimeUtil.truncateUtf8(cleanTitle, MAX_ACTIVE_TITLE_CHARS, "…")
	local liveElapsedMs = (tonumber(active.elapsedMs) or 0) + deltaMs
	local clockStr = TimeUtil.formatDurationClock(liveElapsedMs)

	return ui.row({
		key = "active-callout",
		gap = 6,
		padding = 8,
		radius = 8,
		align = "center",
		fill = colors.primaryContainer,
	}, {
		ui.glyph({ name = "player-play", size = 13, color = colors.primary }),
		ui.label({
			text = displayTitle,
			fontSize = 12,
			fontWeight = "bold",
			color = colors.onPrimaryContainer,
		}),
		ui.spacer({}),
		ui.label({
			key = "active-clock",
			text = clockStr,
			fontSize = 12,
			fontWeight = "bold",
			color = colors.primary,
		}),
	})
end

local function buildQueuedRow(colors, item, index)
	local idStr = tostring(item.id or index)
	local cleanTitle = TimeUtil.sanitizeSingleLineText(item.title, 200)
	local displayTitle = TimeUtil.truncateUtf8(cleanTitle, MAX_TASK_TITLE_CHARS, "…")

	local rowChildren = {
		ui.glyph({ name = "circle", size = 11, color = colors.onSurfaceMuted }),
		ui.label({
			text = displayTitle,
			fontSize = 12,
			color = colors.onSurface,
		}),
	}

	if item.isOverdue == true then
		table.insert(rowChildren, ui.spacer({}))
		table.insert(
			rowChildren,
			ui.label({
				key = "overdue-" .. idStr,
				text = "OVERDUE",
				fontSize = 10,
				fontWeight = "bold",
				color = colors.error,
			})
		)
	end

	return ui.row({
		key = "row-" .. idStr,
		gap = 6,
		align = "center",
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
			})
		)
	end
end

local function appendConnectedBody(colors, children, today, deltaMs)
	local active = isActiveRunning() and snapshot.activeTask or nil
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
	if overflow > 0 then
		table.insert(
			children,
			ui.label({
				key = "overflow-footer",
				text = "+" .. tostring(overflow) .. " more",
				fontSize = 11,
				color = colors.onSurfaceMuted,
			})
		)
	end
end

local function renderStickyNote()
	local colors = themeColors()
	local statusText = "…"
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
		local deltaMs = computeLiveDeltaMs()
		local today = type(snapshot.today) == "table" and snapshot.today or {}
		local liveLoggedMs = (tonumber(today.loggedTotalMs) or 0) + deltaMs
		statusText = TimeUtil.formatCompactDuration(liveLoggedMs)
		appendConnectedBody(colors, body, today, deltaMs)
	end

	local children = {
		buildHeader(colors, statusText),
		ui.separator({ color = colors.outline }),
	}
	for i = 1, #body do
		table.insert(children, body[i])
	end

	desktopWidget.render(ui.column({
		key = "sticky-note-card",
		width = CARD_WIDTH,
		padding = 14,
		gap = 8,
		radius = 12,
		fill = colors.surfaceCard,
		border = colors.outline,
	}, children))
end

local function applySnapshotRaw(raw)
	if type(raw) ~= "string" or raw == "" or #raw > MAX_SNAPSHOT_BYTES then
		return
	end
	local ok, decoded = pcall(noctalia.json.decode, raw)
	if ok and type(decoded) == "table" then
		snapshot = decoded
		desktopWidget.setWantsSecondTicks(isActiveRunning())
		renderStickyNote()
	end
end

noctalia.state.watch("snapshot_json", applySnapshotRaw)

function update()
	if isActiveRunning() then
		renderStickyNote()
	end
end

applySnapshotRaw(noctalia.state.get("snapshot_json"))
if type(snapshot) ~= "table" then
	desktopWidget.setWantsSecondTicks(false)
	renderStickyNote()
end
