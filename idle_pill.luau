--!nonstrict
-- Declarative [[layer]] Dynamic Island scheduled-alert notification pill for Super Productivity.
-- Floats top-center under the bar without stealing keyboard focus, showing the triggered
-- scheduled task reminder (snapshot.pillAlert) on a single auto-height 420px capsule row with circular bell badge,
-- scheduled time chip, redacted title, queue count badge, and Start / Snooze / Mark Done / Dismiss.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Sources:
--   https://docs.noctalia.dev/development/plugins/declarative-ui (layer.render, ui.*, semantic color roles)
--   https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.state)

local ErrorLog = require("./lib/error_log.luau")
local TimeUtil = require("./lib/time_util.luau")
local UiShared = require("./lib/ui_shared.luau")

local PILL_WIDTH = 420
local PILL_INNER_WIDTH = PILL_WIDTH - 22
local PILL_RADIUS = 24
local MAX_TITLE_CHARS = 26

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

local function formatAlertTitle(alert)
	if type(alert) ~= "table" then
		return "No active reminder", ""
	end
	local clean = TimeUtil.sanitizeSingleLineText(alert.title, 200)
	local redacted = ErrorLog.redactSecrets(clean, nil, 0)
	local truncated = TimeUtil.truncateUtf8(redacted, MAX_TITLE_CHARS, "…")
	if truncated == "" then
		truncated = "Scheduled task"
	end
	local scheduledTime = TimeUtil.sanitizeSingleLineText(alert.scheduledTime, 16)
	return truncated, scheduledTime
end

local function renderPill()
	local colors = UiShared.themeColors()
	local alert = (type(snapshot) == "table" and type(snapshot.pillAlert) == "table") and snapshot.pillAlert or nil
	local rawId = (alert ~= nil and alert.id ~= nil) and tostring(alert.id) or ""
	local alertTaskId = (rawId ~= "") and rawId or nil
	local moreCount = (alert ~= nil) and math.max(0, math.floor(tonumber(alert.moreCount) or 0)) or 0
	local pillTitle, scheduledTime = formatAlertTitle(alert)

	local children = {
		ui.row({
			key = "pill-bell-badge",
			padding = 5,
			radius = 14,
			align = "center",
			fill = colors.primaryContainer,
		}, {
			ui.glyph({ name = "bell", size = 14, color = colors.primary }),
		}),
	}

	if scheduledTime ~= "" then
		table.insert(children, ui.row({
			key = "pill-time-chip",
			paddingH = 6,
			paddingV = 2,
			radius = 8,
			align = "center",
			fill = colors.surfaceHigh,
		}, {
			ui.label({
				key = "pill-time",
				text = scheduledTime,
				fontSize = 11,
				fontWeight = "bold",
				color = colors.primary,
			}),
		}))
	end

	local titleMaxWidth = PILL_INNER_WIDTH - 30 -- bell badge (24) + gap (6)
	if scheduledTime ~= "" then
		titleMaxWidth = titleMaxWidth - 50
	end
	if moreCount > 0 then
		titleMaxWidth = titleMaxWidth - 34
	end
	if alertTaskId ~= nil then
		titleMaxWidth = titleMaxWidth - 186
	else
		titleMaxWidth = titleMaxWidth - 36
	end
	titleMaxWidth = math.max(84, titleMaxWidth)

	table.insert(children, ui.row({
		key = "pill-text-wrap",
		flexGrow = 1,
		minWidth = 0,
		align = "center",
		clip = true,
	}, {
		ui.label({
			key = "pill-text",
			text = pillTitle,
			fontSize = 12,
			fontWeight = "bold",
			color = colors.onSurface,
			maxWidth = titleMaxWidth,
			maxLines = 1,
		}),
	}))

	if moreCount > 0 then
		table.insert(children, ui.row({
			key = "pill-more-badge",
			paddingH = 6,
			paddingV = 2,
			radius = 10,
			align = "center",
			fill = colors.primaryContainer,
		}, {
			ui.label({
				key = "pill-more",
				text = "+" .. tostring(moreCount),
				fontSize = 11,
				fontWeight = "bold",
				color = colors.onPrimaryContainer,
			}),
		}))
	end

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
		paddingH = 10,
		paddingV = 6,
		radius = PILL_RADIUS,
		fill = colors.surfaceCard,
		border = colors.outline,
		borderWidth = 1,
		clip = true,
	}, {
		ui.row({
			key = "idle-pill-row",
			gap = 6,
			align = "center",
			minWidth = 0,
			clip = true,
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
