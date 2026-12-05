--!nonstrict
-- Thin [[widget]] bar entry showing active Super Productivity task/timer or queued count.
-- Uses imperative barWidget.* presentation APIs (setGlyph/setText/setTooltip) and toggles
-- the declarative panel via noctalia.togglePanel("superproductivity/widget:panel").
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Sources:
--   https://docs.noctalia.dev/development/plugins/entry-scripts (update, onClick, onMiddleClick)
--   https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.state, noctalia.togglePanel)

local TimeUtil = require("./lib/time_util.luau")
local UiShared = require("./lib/ui_shared.luau")

local PANEL_ID = "superproductivity/widget:panel"
local MAX_BAR_TITLE_CHARS = 24

local snapshot = nil
local cmdSeq = os.time() * 1000

local function formatBarTitle(title)
	local clean = TimeUtil.sanitizeSingleLineText(title, 200)
	return TimeUtil.truncateUtf8(clean, MAX_BAR_TITLE_CHARS, "…")
end

local function renderBar()
	if type(snapshot) ~= "table" then
		barWidget.setGlyph("clock")
		barWidget.setText("SP …")
		barWidget.setTooltip("Super Productivity: connecting…")
		return
	end

	if not snapshot.connected then
		barWidget.setGlyph("clock-off")
		barWidget.setText("SP Offline")
		local cleanErr = TimeUtil.sanitizeSingleLineText(snapshot.lastError, 180)
		local errTip = (cleanErr ~= "" and cleanErr) or "Super Productivity is offline"
		barWidget.setTooltip(errTip)
		return
	end

	local active = snapshot.activeTask
	local today = snapshot.today or {}
	local queuedCount = tonumber(today.queuedCount) or 0

	if type(active) == "table" and active.id then
		local deltaMs = UiShared.computeLiveDeltaMs(snapshot)
		local liveElapsedMs = (tonumber(active.elapsedMs) or 0) + deltaMs
		local estMs = math.max(0, tonumber(active.timeEstimate) or 0)
		local isOverEstimate = (estMs > 0 and liveElapsedMs > estMs)
		local liveLoggedMs = (tonumber(today.loggedTotalMs) or 0) + deltaMs
		local clockStr = TimeUtil.formatDurationClock(liveElapsedMs)
		local loggedStr = TimeUtil.formatCompactDuration(liveLoggedMs)
		local cleanTitle = TimeUtil.sanitizeSingleLineText(active.title, 200)
		local barText = formatBarTitle(cleanTitle) .. " · " .. clockStr
		local overLine = ""
		if isOverEstimate then
			local overStr = TimeUtil.formatCompactDuration(liveElapsedMs - estMs)
			barText = barText .. " (+" .. overStr .. ")"
			overLine = "\nOver estimate: +" .. overStr
		end

		barWidget.setGlyph(isOverEstimate and "alert-triangle" or "player-play")
		barWidget.setText(barText)
		barWidget.setTooltip(
			cleanTitle
				.. "\nElapsed: "
				.. clockStr
				.. overLine
				.. "\nToday logged: "
				.. loggedStr
				.. " ("
				.. tostring(queuedCount)
				.. " queued)"
		)
	else
		local loggedStr = TimeUtil.formatCompactDuration(today.loggedTotalMs or 0)
		barWidget.setGlyph("checklist")
		barWidget.setText(tostring(queuedCount) .. " · " .. loggedStr)
		barWidget.setTooltip("Super Productivity\nQueued today: " .. tostring(queuedCount) .. "\nLogged today: " .. loggedStr)
	end
end

local function applySnapshotRaw(raw)
	local decoded = UiShared.decodeSnapshot(raw)
	if decoded ~= nil then
		snapshot = decoded
		renderBar()
	end
end

noctalia.state.watch("snapshot_json", applySnapshotRaw)

function update()
	if type(snapshot) == "table" and snapshot.connected and type(snapshot.activeTask) == "table" then
		renderBar()
	end
end

function onClick()
	-- Source: https://docs.noctalia.dev/development/plugins/runtime-api (noctalia.togglePanel)
	noctalia.togglePanel(PANEL_ID)
end

function onMiddleClick()
	cmdSeq = cmdSeq + 1
	local ok, encoded = pcall(noctalia.json.encode, {
		sender = "widget",
		seq = cmdSeq,
		action = "refresh",
	})
	if ok and type(encoded) == "string" then
		noctalia.state.set("widget_cmd_json", encoded)
	end
end

noctalia.setUpdateInterval(1000)
applySnapshotRaw(noctalia.state.get("snapshot_json"))
if type(snapshot) ~= "table" then
	renderBar()
end
