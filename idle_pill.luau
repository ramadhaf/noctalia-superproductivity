--!nonstrict
-- Declarative [[layer]] Dynamic Island single-task sticky-note pill for Super Productivity.
-- Floats top-center under the bar without stealing keyboard focus, showing only the top queued
-- task title with one-click Start, Mark Done, and Dismiss actions over layer_cmd_json.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Sources:
--   https://docs.noctalia.dev/development/plugins/declarative-ui (layer.render, ui.*)
--   https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.state, noctalia.getColor >= plugin_api 31)

local DayView = require("./lib/day_view.luau")
local ErrorLog = require("./lib/error_log.luau")
local TimeUtil = require("./lib/time_util.luau")
local UiShared = require("./lib/ui_shared.luau")

local PILL_WIDTH = 420
local PILL_RADIUS = 24
local MAX_TITLE_CHARS = 36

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

local function formatNextTitle(rawTitle)
	local clean = TimeUtil.sanitizeSingleLineText(rawTitle, 200)
	local redacted = ErrorLog.redactSecrets(clean, nil, 0)
	local truncated = TimeUtil.truncateUtf8(redacted, MAX_TITLE_CHARS, "…")
	if truncated == "" then
		return "Next task"
	end
	return truncated
end

local function getNowMs()
	if type(noctalia) == "table" and type(noctalia.nowMs) == "function" then
		local t = tonumber(noctalia.nowMs())
		if t and t > 0 and t == t then
			return t
		end
	end
	return os.time() * 1000
end

local function renderPill()
	local colors = UiShared.themeColors()
	local today = (type(snapshot) == "table" and type(snapshot.today) == "table") and snapshot.today or {}
	local queued = type(today.queued) == "table" and today.queued or {}
	local topTask = DayView.findNextActionableTask(queued, getNowMs())
	local topTaskId = (topTask ~= nil and topTask.id ~= nil) and tostring(topTask.id) or nil

	local pillText = (topTask ~= nil) and formatNextTitle(topTask.title) or "No tasks queued"

	local children = {
		ui.glyph({ name = "pin", size = 15, color = colors.primary }),
		ui.label({
			key = "pill-text",
			text = pillText,
			fontSize = 12,
			fontWeight = "bold",
			color = colors.onSurface,
		}),
		ui.spacer({}),
	}

	if topTaskId ~= nil then
		table.insert(
			children,
			ui.button({
				key = "pill-start",
				glyph = "player-play",
				text = "Start",
				variant = "primary",
				controlSize = "sm",
				onClick = function()
					sendCommand({ action = "start", taskId = topTaskId })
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
					sendCommand({ action = "set_done", taskId = topTaskId, isDone = true })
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
