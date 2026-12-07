--!nonstrict
-- Declarative [[layer]] Dynamic Island scheduled-alert notification pill for Super Productivity.
-- Floats top-center under the bar without stealing keyboard focus, showing the triggered
-- scheduled task reminder (snapshot.pillAlert) with one-click Start, Mark Done, and Dismiss
-- actions over layer_cmd_json.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Sources:
--   https://docs.noctalia.dev/development/plugins/declarative-ui (layer.render, ui.*)
--   https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.state, noctalia.getColor >= plugin_api 31)

local ErrorLog = require("./lib/error_log.luau")
local TimeUtil = require("./lib/time_util.luau")
local UiShared = require("./lib/ui_shared.luau")

local PILL_WIDTH = 420
local PILL_RADIUS = 24
local MAX_TITLE_CHARS = 30

local snapshot = nil
local cmdSeq = os.time() * 1000

local function sendCommand(payload)
	cmdSeq = cmdSeq + 1
	payload.sender = "layer"
	payload.seq = cmdSeq
	local ok, encoded = pcall(noctalia.json.encode, payload)
	if ok and type(encoded) == "string" then
		noctalia.state.set("layer_cmd_json", encoded)
	end
end

local function formatAlertText(alert)
	if type(alert) ~= "table" then
		return "No active reminder"
	end
	local clean = TimeUtil.sanitizeSingleLineText(alert.title, 200)
	local redacted = ErrorLog.redactSecrets(clean, nil, 0)
	local truncated = TimeUtil.truncateUtf8(redacted, MAX_TITLE_CHARS, "…")
	if truncated == "" then
		truncated = "Scheduled task"
	end
	local scheduledTime = TimeUtil.sanitizeSingleLineText(alert.scheduledTime, 16)
	if scheduledTime ~= "" then
		return scheduledTime .. " · " .. truncated
	end
	return truncated
end

local function renderPill()
	local colors = UiShared.themeColors()
	local alert = (type(snapshot) == "table" and type(snapshot.pillAlert) == "table") and snapshot.pillAlert or nil
	local rawId = (alert ~= nil and alert.id ~= nil) and tostring(alert.id) or ""
	local alertTaskId = (rawId ~= "") and rawId or nil
	local moreCount = (alert ~= nil) and math.max(0, math.floor(tonumber(alert.moreCount) or 0)) or 0
	local pillText = formatAlertText(alert)

	local children = {
		ui.glyph({ name = "bell", size = 15, color = colors.primary }),
		ui.label({
			key = "pill-text",
			text = pillText,
			fontSize = 12,
			fontWeight = "bold",
			color = colors.onSurface,
		}),
	}

	if moreCount > 0 then
		table.insert(
			children,
			ui.label({
				key = "pill-more",
				text = "+" .. tostring(moreCount),
				fontSize = 11,
				fontWeight = "bold",
				color = colors.primary,
			})
		)
	end

	table.insert(children, ui.spacer({}))

	if alertTaskId ~= nil then
		table.insert(
			children,
			ui.button({
				key = "pill-start",
				glyph = "player-play",
				text = "Start",
				variant = "primary",
				controlSize = "sm",
				onClick = function()
					sendCommand({ action = "start", taskId = alertTaskId })
				end,
			})
		)
		table.insert(
			children,
			ui.button({
				key = "pill-snooze",
				glyph = "alarm-snooze",
				tooltip = "Snooze 10m",
				variant = "ghost",
				controlSize = "sm",
				onClick = function()
					sendCommand({ action = "snooze_idle_pill", taskId = alertTaskId })
				end,
			})
		)
		table.insert(
			children,
			ui.button({
				key = "pill-done",
				glyph = "check",
				tooltip = "Mark done",
				variant = "ghost",
				controlSize = "sm",
				onClick = function()
					sendCommand({ action = "set_done", taskId = alertTaskId, isDone = true })
				end,
			})
		)
	end

	table.insert(
		children,
		ui.button({
			key = "pill-dismiss",
			glyph = "x",
			tooltip = "Dismiss",
			variant = "ghost",
			controlSize = "sm",
			onClick = function()
				sendCommand({ action = "dismiss_idle_pill" })
			end,
		})
	)

	layer.render(ui.column({
		key = "idle-pill-capsule",
		width = PILL_WIDTH,
		paddingH = 14,
		paddingV = 8,
		radius = PILL_RADIUS,
		fill = colors.surfaceCard,
		border = colors.outline,
		borderWidth = 1,
	}, {
		ui.row({
			key = "idle-pill-row",
			gap = 8,
			align = "center",
		}, children),
	}))
end

local function applySnapshotRaw(raw)
	local decoded = UiShared.decodeSnapshot(raw)
	if decoded ~= nil then
		snapshot = decoded
	end
	renderPill()
end

noctalia.state.watch("snapshot_json", applySnapshotRaw)

function onOpen(_context)
	applySnapshotRaw(noctalia.state.get("snapshot_json"))
end

function onClose()
end

applySnapshotRaw(noctalia.state.get("snapshot_json"))
